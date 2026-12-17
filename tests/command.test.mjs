import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { runCommand } from '../lib/command.mjs'

const win = { skip: process.platform !== 'win32', timeout: 20000 }
const node = "'" + process.execPath.replaceAll("'", "''") + "'"

async function fixture(t) {
  const base = await realpath(tmpdir())
  const folder = await mkdtemp(path.join(base, 'GLM 命令-'))
  t.after(async () => {
    assert.equal(path.dirname(folder), base)
    assert.match(path.basename(folder), /^GLM 命令-\w+$/)
    await rm(folder, { recursive: true, force: true, maxRetries: 3 })
  })
  const run = (command, options) => runCommand({ folder, command, ...options })
  return { folder, run }
}

test('PowerShell 使用工作区，读取多行 UTF-8 命令，不传递服务密钥或调用方 cwd', win, async t => {
  const { folder, run } = await fixture(t)
  const other = path.join(folder, 'other')
  await mkdir(other)
  const key = 'GLM_TEST_' + process.pid + '_TOKEN'
  process.env[key] = 'host-only'
  t.after(() => { delete process.env[key] })
  const command = [
    '# ' + '长'.repeat(34000),
    'if ($env:' + key + ') { throw "密钥泄漏" }',
    '$text = @\'',
    '多行文字 🐈',
    '"引号" 和 $符号',
    "'@",
    '[Console]::WriteLine((Get-Location).Path)',
    'Write-Output $text',
    '[Console]::Error.WriteLine("中文警告")'
  ].join('\n')
  const result = await run(command, { cwd: other })
  assert.equal(result.stdout.replaceAll('\r\n', '\n'), folder + '\n多行文字 🐈\n"引号" 和 $符号\n')
  assert.equal(result.stderr.trim(), '中文警告')
  assert.equal(result.exitCode, 0)
  assert.equal(result.timedOut, false)
  assert.equal(result.truncated, false)
})

test('PowerShell 失败、显式退出及原生程序保留退出码和标准错误流', win, async t => {
  const { run } = await fixture(t)
  const thrown = await run('throw "执行失败"')
  assert.equal(thrown.exitCode, 1)
  assert.match(thrown.stderr, /执行失败/)
  const explicit = await run('exit 23')
  assert.equal(explicit.exitCode, 23)
  const native = await run('& ' + node + " -e 'console.log(123);console.error(456);process.exit(17)'")
  assert.equal(native.stdout.trim(), '123')
  assert.equal(native.stderr.trim(), '456')
  assert.equal(native.exitCode, 17)
})

test('标准输出和错误输出共享 12000 字符预算，超限仍然读完命令', win, async t => {
  const { run } = await fixture(t)
  const result = await run('[Console]::Write("汉" * 9000); [Console]::Error.Write("字" * 300000); exit 13')
  assert.equal(result.exitCode, 13)
  assert.equal(result.truncated, true)
  assert.equal(result.stdout.length + result.stderr.length, 12000)
  assert.match(result.stdout, /^汉*$/)
  assert.match(result.stderr, /^字*$/)
})

test('参数无效或已取消时不启动 PowerShell', win, async t => {
  const { run } = await fixture(t)
  await assert.rejects(run('  '), /命令/)
  await assert.rejects(run('exit 0', { folder: '' }), /工作区/)
  await assert.rejects(run('exit 0', { timeoutMs: -1 }), /超时/)
  await assert.rejects(run('exit 0', { signal: AbortSignal.abort() }), { name: 'AbortError' })
})

test('命令超时后及时返回已有输出，退出码为空', win, async t => {
  const { run } = await fixture(t)
  const result = await run('Write-Output "已开始"; Start-Sleep -Seconds 60', { timeoutMs: 3000 })
  assert.equal(result.timedOut, true)
  assert.equal(result.exitCode, null)
  assert.equal(result.stdout.trim(), '已开始')
})

test('主动取消仅停止本次 PowerShell 及等待中的原生程序', win, async t => {
  const { folder, run } = await fixture(t)
  const controller = new AbortController()
  const pidFile = path.join(folder, 'child.pid')
  await writeFile(path.join(folder, 'child.cjs'),
    "require('node:fs').writeFileSync('child.pid',String(process.pid));setTimeout(()=>{},10000)")
  const task = run('& ' + node + ' .\\child.cjs', { signal: controller.signal, timeoutMs: 14000 })
  let pid
  for (let i = 0; i < 100 && !pid; i++) {
    await delay(50)
    pid = Number(await readFile(pidFile, 'utf8').catch(() => ''))
  }
  controller.abort()
  await assert.rejects(task, { name: 'AbortError' })
  assert.ok(pid > 0)
  // Signal 0 only probes liveness. Never terminate a PID from a file.
  for (let i = 0; i < 40; i++) {
    try { process.kill(pid, 0) } catch (e) { assert.equal(e.code, 'ESRCH'); return }
    await delay(50)
  }
  assert.fail('子进程仍在运行')
})
