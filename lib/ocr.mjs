import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('../scripts/ocr.ps1', import.meta.url))
const errors = {
  10: '当前 Windows 系统无法调用本地 OCR 服务。',
  11: '未找到可用的中英文 OCR 语言包，请在 Windows 语言设置中安装文字识别组件。',
  12: '图片解码失败，请将截图保存为 PNG 或 JPEG 后重试。',
  13: '截图分辨率过大，请裁剪至所需文字区域后重试。',
  14: 'Windows 文字识别失败，请换一张清晰的截图。'
}

function readBytes(url) {
  const bad = '请提供有效的 PNG、JPEG 或 WebP 截图。'
  if (typeof url !== 'string' || url.length > 8 * 1024 * 1024) throw Error(bad)
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(url)
  if (!match || match[2].length % 4 === 1) throw Error(bad)
  const bytes = Buffer.from(match[2], 'base64')
  const format = bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'png'
    : bytes.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpeg'
    : bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null
  if (format !== match[1]) throw Error(bad)
  return bytes
}

function runOcr(bytes, signal) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const exe = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
    const proc = execFile(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, signal, timeout: 45000, maxBuffer: 1024 * 1024, encoding: 'utf8' },
      (err, text) => {
        if (signal?.aborted) return reject(signal.reason)
        if (err?.killed) return reject(Error('图片文字识别超时，请尝试裁剪截图。'))
        if (err) return reject(Error(errors[err.code] || '无法调用 Windows 文字识别，请检查 PowerShell 与 OCR 组件。'))
        // WinRT inserts word separators between single Han characters.
        const value = text.trim().replace(/(\p{Script=Han}) +(?=\p{Script=Han})/gu, '$1')
        if (!value) return reject(Error('未识别到文字。本地模型只能读取截图文字，分析画面请切换到支持图片的模型。'))
        resolve(value)
      })
    // The child can exit before consuming stdin when OCR is not installed.
    proc.stdin?.on('error', () => {}).end(bytes)
  })
}

// One native decoder at a time keeps multiple 4K attachments from exhausting RAM.
let queue = Promise.resolve()
export async function recognize(url, signal) {
  signal?.throwIfAborted()
  if (process.platform !== 'win32') throw Error(errors[10])
  const bytes = readBytes(url)
  const pending = queue.then(() => runOcr(bytes, signal))
  queue = pending.catch(() => {})
  return pending
}
