import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:net'
import { availableParallelism } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { streamChat } from './providers.mjs'
import { contextLimit } from './context.mjs'

const root = path.resolve(import.meta.dirname, '..')
const file = path.join(root, 'models', 'Qwen3.5-2B-Q4_K_M.gguf')
const executable = path.join(root, 'runtime', 'llama-b13335', 'llama-server.exe')
// Same local CPU package as the main server. GPU components are optional.
const runtimeFiles = ['llama-server.exe','llama-server-impl.dll','llama-common.dll','llama.dll',
  'ggml.dll','ggml-base.dll','ggml-cpu-x64.dll','libomp.dll','mtmd.dll']
  .map(name => path.join(path.dirname(executable), name))
const bytes = 1280835840
const sha256 = 'aaf42c8b7c3cab2bf3d69c355048d4a0ee9973d48f16c731c0520ee914699223'
const idleMs = 45_000
const assistantContext = 8192
let verified

// Cheap enough for the sidebar. Verify the content separately before loading it.
export function childInstalled() {
  try {
    return statSync(file).size === bytes && runtimeFiles.every(item => statSync(item).isFile())
  } catch { return false }
}
async function verifyWeights(signal) {
  if (!childInstalled()) throw Error('请从离线安装包补齐 GLM-3.5 Luna 权重和 runtime/llama-b13335 推理组件。')
  const stat = statSync(file, { bigint: true })
  const fingerprint = [stat.ino, stat.mtimeNs, stat.ctimeNs].join(':')
  if (verified === fingerprint) return
  const hash = createHash('sha256')
  for await (const block of createReadStream(file, { signal, highWaterMark: 1024 * 1024 })) hash.update(block)
  if (hash.digest('hex') !== sha256) throw Error('GLM-3.5 Luna 权重校验失败，请检查模型文件。')
  verified = fingerprint
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address()
      probe.close(error => error ? reject(error) : resolve(port))
    })
  })
}

// Separate on-demand CPU processes keep the side chat independent even when
// Luna is selected as the main model. Each slot owns its queue and idle timer.
function createSlot() {
let instance, idle
let queue = Promise.resolve()
let lifetime = new AbortController()

// Only stop the process spawned by this slot. Never signal the 9B server.
async function unload() {
  clearTimeout(idle)
  const engine = instance
  if (!engine) return
  instance = null
  if (engine.proc.exitCode == null && !engine.proc.killed) engine.proc.kill()
  await engine.closed
}

async function engineFor(signal,contextSize) {
  if (instance && instance.proc.exitCode == null && instance.contextSize === contextSize) return instance
  // The slot queue has finished its previous request, so resizing cannot
  // interrupt a live turn or unload the independent side-chat model.
  if (instance) await unload()
  await verifyWeights(signal)
  const port = await freePort()
  signal.throwIfAborted()
  const baseUrl = 'http://127.0.0.1:' + port + '/v1'
  const apiKey = randomBytes(32).toString('hex')
  const alias = 'child-2b-' + randomBytes(8).toString('hex')
  const threads = String(Math.max(1, Math.min(3, Math.floor(availableParallelism() / 2))))
  const args = [
    '--model', file, '--alias', alias, '--host', '127.0.0.1', '--port', String(port),
    '--offline', '--no-ui', '--no-agent', '--no-slots', '--no-mmproj',
    '--device', 'none', '--n-gpu-layers', '0', '--no-op-offload',
    '--threads', threads, '--threads-batch', threads, '--parallel', '1',
    '--batch-size', '256', '--ubatch-size', '128', '--ctx-size', String(contextSize),
    '--flash-attn', 'on', '--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0',
    '--no-context-shift', '--cache-ram', '0', '--no-cache-prompt', '--no-warmup',
    '--sleep-idle-seconds', '60', '--jinja', '--reasoning', 'off'
  ]
  const proc = spawn(executable, args, {
    cwd: path.dirname(executable), windowsHide: true, stdio: 'ignore',
    env: { SystemRoot: process.env.SystemRoot, Path: process.env.Path, TEMP: process.env.TEMP,
      TMP: process.env.TMP, LLAMA_API_KEY: apiKey, LLAMA_CACHE: path.join(root, 'runtime', 'cache') }
  })
  const provider = { id: 'local', protocol: 'chat', baseUrl, apiKey }
  const engine = { proc, alias, provider, contextSize }
  instance = engine
  proc.once('error', () => { engine.failed = true })
  engine.closed = new Promise(done => proc.once('close', () => {
    if (instance === engine) instance = null
    done()
  }))
  try {
    const deadline = Date.now() + 120_000
    while (Date.now() < deadline) {
      signal.throwIfAborted()
      if (engine.failed || instance !== engine || proc.exitCode != null) throw Error('GLM-3.5 Luna 启动失败。请检查可用内存和本地推理程序。')
      // Require this invocation's random model alias before sending any text.
      const ready = await fetch(baseUrl + '/models', {
        headers: { Authorization: 'Bearer ' + apiKey }, redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(1500)])
      }).then(async response => {
        const result = await response.json()
        return response.ok && result.data?.some(model => model.id === alias)
      }).catch(() => false)
      if (ready && instance === engine) return engine
      await delay(175, undefined, { signal })
    }
    throw Error('GLM-3.5 Luna 加载超时。')
  } catch (error) {
    await unload()
    signal.throwIfAborted()
    throw error
  }
}

async function execute(messages, signal, maxTokens, onDelta, sampling, contextSize) {
  signal.throwIfAborted()
  clearTimeout(idle)
  try {
    const { provider, alias } = await engineFor(signal,contextSize)
    signal.throwIfAborted()
    return await streamChat({ ...sampling, provider, model: alias, localEngine: true,
      messages, signal, maxTokens, onDelta })
  } catch (error) {
    if (signal.aborted || error.code === 'IDLE') await unload()
    signal.throwIfAborted()
    throw error
  } finally {
    if (instance) idle = setTimeout(() => unload().catch(() => {}), idleMs)
  }
}

// One CPU slot. Queued calls can be cancelled without interrupting another call.
// Only plain messages supplied by the caller reach the model, never the database.
async function queueText({ messages, signal, maxTokens = 512, onDelta, onTokenUsage }, sampling, cap, contextSize = assistantContext) {
  if (!Array.isArray(messages) || !messages.length || messages.some(m =>
    !['system', 'user', 'assistant'].includes(m?.role) || typeof m.content !== 'string')) {
    throw Error('GLM-3.5 Luna 只接受文本消息。')
  }
  const input = messages.map(({ role, content }) => ({ role, content }))
  const limit = Number.isFinite(maxTokens) ? Math.min(cap, Math.max(1, Math.floor(maxTokens))) : 512
  const combined = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal
  combined.throwIfAborted()
  const waiting = queue
  const task = waiting.then(() => execute(input, combined, limit, onDelta, {...sampling,onTokenUsage}, contextSize))
  queue = task.catch(() => {})
  let cancel
  const abort = new Promise((_, reject) => {
    cancel = () => reject(combined.reason)
    combined.addEventListener('abort', cancel, { once: true })
  })
  try { return await Promise.race([task, abort]) }
  finally { combined.removeEventListener('abort', cancel) }
}

async function stop() {
  lifetime.abort()
  lifetime = new AbortController()
  const stopped = queue.then(unload)
  queue = stopped.catch(() => {})
  await stopped
}
process.once('exit', () => { if (instance) instance.proc.kill() })
return {queueText,stop}
}
const primary=createSlot(), assistant=createSlot()

// Only the direct chat can adjust sampling and reasoning.
export function runLuna(input) {
  const {effort,fast,temperature,topP,topK,repeatPenalty,onReasoning,onDirect,onThoughtDelta,onReconnect,onReconnected}=input
  const contextSize = contextLimit('luna',input)
  return primary.queueText(input,{effort,fast,temperature,topP,topK,repeatPenalty,onReasoning,onDirect,onThoughtDelta,onReconnect,onReconnected},contextSize,contextSize)
}
export function runChild(input) {
  return assistant.queueText(input,{effort:'low',fast:true,temperature:.35,topP:.9,topK:32,repeatPenalty:1.05},2048)
}

export async function stopChild() {
  await Promise.all([primary.stop(),assistant.stop()])
}
