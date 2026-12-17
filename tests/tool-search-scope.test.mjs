import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, realpath, rm, writeFile, link } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { apiOperations, apiTools } from '../lib/agent-tools.mjs'
import { runProjectTool } from '../lib/project-tools.mjs'

const specs = apiTools({ enableFiles: true, permission: 'read' })
const call = (name, args) => ({ name, arguments: args })

async function fixture(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'glm-search-')))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(path.join(root, 'lib'))
  await writeFile(path.join(root, 'lib/one.js'), 'first\nneedle one')
  await writeFile(path.join(root, 'lib/two.js'), 'needle two')
  const search = (args, options) => {
    const [action] = apiOperations([call('grep', { pattern: 'needle', ...args })], specs)
    return runProjectTool(root, 'read', action, options)
  }
  return { root, search }
}

test('grep 的 path 支持具体文件，不会扩展到同级文件', async t => {
  const { search } = await fixture(t)
  const result = await search({ path: '.\\lib\\one.js', include: '*.js' })
  assert.deepEqual(result.files, ['lib/one.js'])
  assert.match(result.text, /one\.js:2: needle one/)
  assert.doesNotMatch(result.text, /needle two/)
  assert.deepEqual((await search({ path: 'lib/one.js', include: '*.ts' })).files, [])
  assert.deepEqual((await search({ path: 'lib/missing.js' })).files, [])
  assert.deepEqual((await search({ path: 'lib' })).files, ['lib/one.js', 'lib/two.js'])
})

test('单文件和目录检索都能看到未落盘的草稿，已有文件用当前草稿', async t => {
  const { root, search } = await fixture(t)
  const draft = file => runProjectTool(root, 'ask', { tool: 'write', file, content: 'needle draft' })
  const changed = await draft('lib/one.js')
  const added = await draft('new/first.js')
  const options = { changes: [...changed.changes, ...added.changes] }
  const result = await search({ path: 'lib/one.js' }, options)
  assert.match(result.text, /needle draft/)
  assert.doesNotMatch(result.text, /needle one/)
  for (const scope of ['new/first.js', 'new']) {
    assert.deepEqual((await search({ path: scope }, options)).files, ['new/first.js'])
  }
})

test('单文件检索继续校验受保护文件、链接、二进制及越界路径', async t => {
  const { root, search } = await fixture(t)
  await writeFile(path.join(root, '.env'), 'needle private')
  await writeFile(path.join(root, 'binary'), Buffer.from([0, 1, 2]))
  await link(path.join(root, '.env'), path.join(root, 'alias'))
  for (const scope of ['.env', 'alias', '../lib/one.js', 'binary', 'lib/one.js/child']) {
    await assert.rejects(search({ path: scope }), /保护|链接|二进制|上级路径/)
  }
})

test('API 批量检索只收窄过大的结果数量，保留其他请求并校验非法值', () => {
  const calls = [
    call('grep', { pattern: 'needle', limit: 101 }),
    call('glob', { pattern: '**/*.js', limit: '1000' }),
    call('grep', { pattern: 'needle', limit: 7 }),
    call('read', { path: 'lib/one.js', limit: 101 })
  ]
  const before = structuredClone(calls)
  assert.deepEqual(apiOperations(calls, structuredClone(specs)).map(op => op.limit), [100, 100, 7, 101])
  assert.deepEqual(calls, before)
  for (const name of ['grep', 'glob']) {
    for (const limit of [-1, 0, 1.1, true, '1e9', Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => apiOperations([call(name, { pattern: 'x', limit })], specs), /limit/)
    }
  }
})

test('API 与本地检索都最多返回 100 条，并提示结果已截断', async t => {
  const { root, search } = await fixture(t)
  await writeFile(path.join(root, 'many.txt'), 'needle\n'.repeat(105))
  const api = await search({ path: 'many.txt', limit: 500 })
  const local = await runProjectTool(root, 'read', { tool: 'grep', path: 'many.txt', pattern: 'needle', limit: 500 })
  assert.deepEqual(local, api)
  assert.equal(api.text.match(/needle/g)?.length, 100)
  assert.match(api.text, /结果已截断/)
})
