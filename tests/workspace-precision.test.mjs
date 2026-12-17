import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { apiTools, apiOperations, workspaceOperation } from '../lib/agent-tools.mjs'
import { runCommand } from '../lib/command.mjs'
import { runProjectTool } from '../lib/project-tools.mjs'
import { write } from '../lib/workspace.mjs'

async function fixture(t) {
  const base = await realpath(tmpdir())
  const folder = await mkdtemp(path.join(base, 'glm-precision-'))
  const root = path.join(folder, 'Example Workspace', '交付成果')
  t.after(async () => {
    assert.equal(await realpath(folder), folder)
    assert.equal(path.dirname(folder), base)
    assert.match(path.basename(folder), /^glm-precision-\w+$/)
    await rm(folder, { recursive: true, force: true, maxRetries: 3 })
  })
  await mkdir(root, { recursive: true })
  const run = (call, options) => runProjectTool(root, 'write', call, options)
  return { root, run }
}

test('按行替换保留重复行、换行、BOM、草稿与原始版本，允许空串删除', async t => {
  const { root, run } = await fixture(t)
  const file = '项目 索引.txt'
  const original = '\uFEFF表格\r\n截图\r\n截图\r\n说明\r\n结束'
  await writeFile(path.join(root, file), original)
  const edit = (args, changes) => run({ tool: 'edit', file, ...args }, changes)
  const first = await edit({ startLine: 3, endLine: 4, newString: '图 2\n$&' })
  assert.equal(first.changes[0].content, '\uFEFF表格\r\n截图\r\n图 2\r\n$&\r\n结束')
  const second = await edit({ startLine: 1, endLine: 2, newString: '' }, first)
  assert.equal(second.changes[0].content, '\uFEFF图 2\r\n$&\r\n结束')
  const third = await edit({ startLine: 3, endLine: 3, newString: '末行' }, second)
  assert.equal(third.changes[0].content, '\uFEFF图 2\r\n$&\r\n末行')
  assert.equal(third.changes[0].revision, first.changes[0].revision)
  assert.equal(await readFile(path.join(root, file), 'utf8'), original)
  await write(root, third.changes[0], 'write')
  assert.equal(await readFile(path.join(root, file), 'utf8'), third.changes[0].content)
  await assert.rejects(edit({ startLine: 1, endLine: 1, newString: '' }, second), /已变化/)
})

test('拒绝混用编辑模式、缺失与越界行号，行尾换行不计为空行', async t => {
  const { root, run } = await fixture(t)
  const file = 'readme.txt'
  await writeFile(path.join(root, file), 'a\nb\n')
  const edit = fields => run({ tool: 'edit', file, startLine: 1, endLine: 2, newString: '', ...fields })
  for (const args of [{ startLine: 0 }, { endLine: 3 }, { endLine: 1.2 }, { startLine: 2, endLine: 1 },
    { endLine: undefined }, { oldString: 'b' }, { replaceAll: false }, { newString: undefined }])
    await assert.rejects(edit(args))
  assert.equal((await edit({})).changes[0].content, '')
  assert.equal((await edit({ newString: 'a\n' })).changes[0].content, 'a\n')
  await assert.rejects(edit({ newString: 'A'.repeat(1024 * 1024) }), /超过/)
})

test('模板与忽略文件支持写入、默认检索，私有配置和越界路径拒绝并无副作用', async t => {
  const { root, run } = await fixture(t)
  const names = ['.env.example', '.gitignore', '子 目录/.env.template']
  for (const file of names) {
    const draft = await run({ tool: 'write', file, content: 'PLACEHOLDER' })
    await write(root, draft.changes[0], 'write')
    assert.match((await run({ tool: 'read', file })).text, /PLACEHOLDER/)
  }
  for (const file of ['.env', '.env.local', '.ENV.PRODUCTION', '.env.example.bak']) {
    await writeFile(path.join(root, file), 'PRIVATE')
    await assert.rejects(run({ tool: 'read', file }), /受保护.*\.env\.example/)
    await assert.rejects(run({ tool: 'write', file, content: 'x' }), /受保护/)
  }
  assert.deepEqual((await run({ tool: 'glob', pattern: '**/*' })).files, names)
  assert.deepEqual((await run({ tool: 'grep', pattern: 'PLACEHOLDER' })).files, names)
  assert.equal((await run({ tool: 'grep', pattern: 'PRIVATE', include: '**/.*' })).total, 0)
  const before = await readdir(root)
  for (const file of ['../bad', '无效 名/../../x', 'D:bad', 'D:/Example Workspace/test', '//网络/共享', '无效/.env.example/child'])
    await assert.rejects(write(root, { file, revision: null, content: 'x' }, 'write'), /路径|保护/)
  assert.deepEqual(await readdir(root), before)
})

test('搜索按匹配行计总数，分页没有重复或缺失，读取提示长行与下一页', async t => {
  const { root, run } = await fixture(t)
  const file = '条目.txt'
  await writeFile(path.join(root, file), 'abc abc\n'.repeat(137))
  const call = { tool: 'grep', pattern: 'abc' }
  const first = await run(call)
  assert.deepEqual([first.total, first.totalExact, first.shown, first.truncated, first.nextOffset], [137, true, 100, true, 101])
  assert.match(first.text, /共 137 .*本页显示 100 .*结果已截断.*offset=101/)
  const last = await run({ ...call, offset: first.nextOffset })
  assert.deepEqual([last.shown, last.truncated, last.nextOffset], [37, false, undefined])
  assert.match(last.text, /条目.txt:101: abc abc/)
  assert.match(last.text, /条目.txt:137: abc abc/)
  await writeFile(path.join(root, 'length.txt'), 'abc'.repeat(1000) + '\nend')
  const read = await run({ tool: 'read', file: 'length.txt', limit: 1 })
  assert.deepEqual([read.total, read.shown, read.truncated, read.nextOffset], [2, 1, true, 2])
  assert.match(read.text, /行过长/)
  const search = await run({ tool: 'glob', pattern: '**/*.txt', limit: 1 })
  assert.deepEqual([search.total, search.shown, search.nextOffset], [2, 1, 2])
  const deep = path.join(root, 'a/b/c/d/e/f/g')
  await mkdir(deep, { recursive: true })
  await writeFile(path.join(deep, 'hidden.txt'), 'abc')
  const partial = await run(call)
  assert.deepEqual([partial.total, partial.totalExact, partial.truncated], [138, false, true])
  assert.match(partial.text, /至少 138 .*下限/)
})

test('API 原生调用可按路径检索、翻页并按行编辑，拒绝拆分路径和越界', async t => {
  const { root, run } = await fixture(t)
  const specs = apiTools({ enableFiles: true, permission: 'write' })
  const resolve = (name, args) => workspaceOperation(root, apiOperations([{ name, arguments: args }], specs)[0])
  const file = path.join(root, '文档 索引.md')
  await writeFile(file, 'item\nitem\nitem')
  const [glob, grep] = await Promise.all([
    run(resolve('glob', { pattern: path.join(root, '*.md'), offset: 1 })),
    run(resolve('grep', { pattern: 'item', path: file, offset: '2', limit: '1' }))
  ])
  assert.deepEqual(glob.files, ['文档 索引.md'])
  assert.match(grep.text, /文档 索引\.md:2: item/)
  assert.equal(grep.nextOffset, 3)
  const args = { path: file, start_line: '2', end_line: 2, new_string: '' }
  const draft = await run(resolve('edit', args))
  assert.equal(draft.changes[0].content, 'item\nitem')
  for (const invalid of [{ path: root.split(' ')[0] }, { path: path.resolve(root, '..', '外部.md') },
    { oldString: 'item' }, { replaceAll: true }, { end_line: 0 }, { end_line: undefined }])
    assert.throws(() => resolve('edit', { ...args, ...invalid }))
})

const windows = { skip: process.platform !== 'win32', timeout: 15000 }
test('命令执行前拒绝因空格拆开的工作区路径，忽略注释和加引号的路径', windows, async t => {
  const { root } = await fixture(t)
  const run = command => runCommand({ folder: root, command })
  const bad = await run('Write-Output started\nWrite-Output --out=' + root.replaceAll('\\', '/') + '/数据')
  assert.equal(bad.exitCode, 1)
  assert.equal(bad.stdout, '')
  assert.match(bad.stderr, /路径含空格.*引号/)
  const good = await run('# ' + root + '\nWrite-Output "' + root + '"')
  assert.equal(good.exitCode, 0)
  assert.equal(good.stdout.trim(), root)
})

test('PowerShell 常用写入和重定向的字面目标在第一条语句前核对边界',windows,async t=>{
  const {root}=await fixture(t)
  const outside=path.join(path.dirname(root),'错误位置')
  for(const op of ["New-Item -ItemType Directory -Path '"+outside+"'","'x' > '../错误位置'","Set-Content -LiteralPath '../错误位置' -Value 'x'"]){
    const result=await runCommand({folder:root,command:"Write-Output '不应运行'\n"+op})
    assert.equal(result.exitCode,1)
    assert.equal(result.stdout,'')
    assert.match(result.stderr,/超出工作区/)
  }
  assert.deepEqual(await readdir(path.dirname(root)),[path.basename(root)])
  const valid=await runCommand({folder:root,command:"Set-Content -LiteralPath '"+root+"\\数据 01.txt' -Value '../只是正文'\nGet-Content -LiteralPath '数据 01.txt'"})
  assert.equal(valid.exitCode,0,valid.stderr)
  assert.equal(valid.stdout.trim(),'../只是正文')
})

test('stdout 用尽预算后仍保留至多 400 字符的 stderr 首段用于恢复', windows, async t => {
  const { root } = await fixture(t)
  const result = await runCommand({ folder: root, command:
    '[Console]::WriteLine("x" * 15000)\nStart-Sleep -Milliseconds 70\n[Console]::Error.WriteLine("诊断" * 300)\nexit 4' })
  assert.equal(result.exitCode, 4)
  assert.equal(result.truncated, true)
  assert.equal(result.stderrHead, '诊断'.repeat(200))
  assert.equal(result.stdout.length + result.stderr.length, 12000)
})
