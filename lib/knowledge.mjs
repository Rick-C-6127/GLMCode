import { lstat, open, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'

const DEFAULT_ROOT = path.resolve(import.meta.dirname, '../knowledge')
const MiB = 1024 * 1024
const sensitiveName = /^\.[^/]*|(?:^|[._ -])(?:auth|credentials?|secrets?|private|passwords?|passwd|keys?|api[_-]?keys?|access[_-]?tokens?|tokens?|id_rsa|id_ed25519|cookies?|node_modules)(?:[._ -]|$)|密钥|口令|密码|私钥|凭据|令牌|机密|隐私/i
const sensitiveText = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-[\w-]{16,}|gh[pousr]_[a-zA-Z0-9]{16,}|AKIA[A-Z0-9]{16})\b|\bBearer\s+\S{10,}|(?:api[ _-]?key|(?:access|refresh)[ _-]?token|token|secret|private[ _-]?key|password|passwd|密码|密钥|令牌)["']?\s*[:=：]\s*["']?\S+/i
const stop = new Set('how why when which what whose where can could should please about explain give tell show with are was were been have has and for but the this that from into me my is it to do of in on an as by if or be 请问 帮我 如何 怎么 怎样 什么 哪些 是否 为何 可以 能否 一个 这个 这些 关于 介绍 解释 告诉 查询 资料 知识 文档 我 你 他 她 的 了 吗 呢 是 在 和 及'.split(' '))
const normalize = s => s.normalize('NFKC').toLowerCase()
const words = /[\p{Script=Han}]+|[\p{Script=Latin}\p{N}]+[+#]{0,2}/gu
const chinese = /^\p{Script=Han}/u

export function keywords(query) {
  const terms = new Set()
  for (const word of query.match(words) ?? []) {
    if (chinese.test(word)) {
      const chars = Array.from(word)
      if (chars.length === 1 && !stop.has(word)) terms.add(word)
      for (let i = 1; i < chars.length; i++) {
        const pair = chars[i - 1] + chars[i]
        if (!stop.has(pair)) terms.add(pair)
      }
    } else if (!stop.has(word) && word.length <= 80) terms.add(word)
    if (terms.size >= 64) break
  }
  return [...terms].slice(0, 64)
}

// Scan bounded, local UTF-8 documents on demand. Avoid stale answers after a
// file is replaced, and keep document text out of persistent search indexes.
async function* documents(folder) {
  const root = path.resolve(folder)
  const canonical = await realpath(root).catch(() => null)
  if (!canonical || path.relative(root, canonical)) return
  const queue = ['']
  let files = 0, bytes = 0
  for (const relative of queue) {
    const dir = path.join(root, relative)
    const stat = await lstat(dir).catch(() => null)
    if (!stat?.isDirectory() || stat.isSymbolicLink()) continue
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink() || sensitiveName.test(entry.name)) continue
      const file = relative + entry.name
      if (entry.isDirectory() && queue.length < 256 && file.split('/').length < 7) queue.push(file + '/')
      if (!entry.isFile() || !/\.(md|txt|jsonl)$/i.test(file)) continue
      if (files >= 256 || bytes >= 16 * MiB) return
      const filename = path.join(root, file)
      let handle
      try {
        const meta = await lstat(filename)
        if (!meta.isFile() || meta.nlink !== 1 || meta.size > 2 * MiB || !meta.size || bytes + meta.size > 16 * MiB) continue
        if (path.relative(filename, await realpath(filename))) continue
        handle = await open(filename, 'r')
        const current = await handle.stat()
        if (current.ino !== meta.ino || current.nlink !== 1 || current.size !== meta.size) continue
        files++
        bytes += current.size
        const buffer = Buffer.alloc(current.size)
        const { bytesRead } = await handle.read(buffer)
        if (bytesRead !== current.size) continue
        const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) || sensitiveText.test(text)) continue
        yield { file, text }
      } catch {
        // Unreadable, malformed, or removed while scanning. Continue with other documents.
      } finally {
        await handle?.close().catch(() => {})
      }
    }
  }
}

function* sections(file, text) {
  if (!/\.jsonl$/i.test(file)) {
    yield text.replace(/\r\n?/g, '\n')
    return
  }
  // JSONL records are independent. Never splice the answer from one record into another.
  for (const [line] of text.matchAll(/[^\n]+/g)) {
    if (!/^\s*["[{]/.test(line)) continue
    try {
      const value = JSON.parse(line)
      if (typeof value === 'string') yield value
      else if (value && typeof value === 'object') {
        const fields = Object.entries(value).filter(([, v]) => typeof v === 'string')
        if (fields.some(([key]) => sensitiveName.test(key))) continue
        yield fields.map(([key, v]) => key + '　' + v).join('\n')
      }
    } catch { /* skip only the malformed row */ }
  }
}

/** Use the same scanner and record checks as retrieval, not a raw directory count. */
export async function knowledgeCount(folder = DEFAULT_ROOT) {
  let count = 0
  for await (const { file, text } of documents(folder)) {
    for (const section of sections(file, text)) {
      if (section.trim() && !sensitiveText.test(section)) { count++; break }
    }
  }
  return count
}

export function hasCredential(text) {
  return sensitiveText.test(text)
}

function* chunks(text) {
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 400, text.length)
    if (end < text.length) {
      const part = text.slice(start, end)
      const boundary = Math.max(...['\n', '。', '！', '？', '. ', ' '].map(c => part.lastIndexOf(c)))
      if (boundary > 260) end = start + boundary + 1
      if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
    }
    const excerpt = text.slice(start, end).trim()
    if (excerpt) yield excerpt
    if (end === text.length) break
    start = end - 48
    if (/[\uDC00-\uDFFF]/.test(text[start])) start++
  }
}

function matches(terms, text) {
  const latin = new Set(text.match(/[\p{Script=Latin}\p{N}]+[+#]{0,2}/gu))
  return terms.filter(term => chinese.test(term) ? text.includes(term) : latin.has(term))
}

function duplicate(a, b) {
  if (a.includes(b) || b.includes(a)) return true
  if (Math.min(a.length, b.length) < 32) return false
  let shared = 0
  for (let i = 0; i < a.length - 3; i += 4) if (b.includes(a.slice(i, i + 4))) shared++
  return shared * 4 > a.length * 0.85
}

/** Return up to three untrusted, source-labelled excerpts for this turn. */
export async function retrieve(query, folder = DEFAULT_ROOT) {
  const phrase = normalize(String(query ?? '').slice(0, 2048)).trim().replace(/[?？。!]+$/, '')
  const terms = keywords(phrase)
  if (!terms.length) return []
  const candidates = [], counts = new Map()
  let total = 0
  scan: for await (const { file, text } of documents(folder)) {
    const titleHits = matches(terms, normalize(file.replace(/\.[^.]+$/, ''))).length
    let first = true
    for (const section of sections(file, text)) {
      if (!section.trim() || sensitiveText.test(section)) continue
      for (const excerpt of chunks(section)) {
        if (total >= 32768) break scan
        total++
        const normalized = normalize(excerpt)
        const hits = matches(terms, normalized)
        if (hits.length || (first && titleHits)) {
          for (const term of hits) counts.set(term, (counts.get(term) ?? 0) + 1)
          const bonus = Math.min(2, titleHits * 0.4) + (normalized.includes(phrase) ? 2 : 0)
          candidates.push({ file, excerpt, hits, bonus })
        }
        first = false
      }
    }
  }
  // Prefer broad query coverage and matches of terms uncommon in this corpus.
  for (const c of candidates) {
    c.score = c.hits.reduce((s, term) => s + 1 + Math.log((total + 1) / (counts.get(term) + 1)), c.bonus)
  }
  candidates.sort((a, b) => b.score - a.score)
  const found = [], seen = []
  for (const { file, excerpt } of candidates) {
    const key = normalize(excerpt).replace(/[\p{P}\s]/gu, '')
    if (!key || seen.some(other => duplicate(key, other))) continue
    seen.push(key)
    found.push({ file, excerpt })
    if (found.length === 3) break
  }
  return found
}
