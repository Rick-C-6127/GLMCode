import { read } from './workspace.mjs'

const maxBytes = 1024 * 1024
const maxRows = 240, maxText = 24000, maxLine = 1200

function lines(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > maxBytes) throw Error('文件过大或内容无效')
  text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  if (!text) return []
  if (text.endsWith('\n')) text = text.slice(0, -1)
  return text.split('\n')
}

// Pair equal occurrences, then keep the longest ordered chain of pairs.
// A single moved line must not consume the entire matching range.
function orderedRows(a, b, start, n, m) {
  const size = m - start, last = new Map()
  const link = new Uint32Array(size), row = new Uint32Array(size), tails = new Uint32Array(size)
  let repeated = false
  for (let j = start; j < m; j++) {
    link[j - start] = last.get(b[j]) ?? m
    if (link[j - start] !== m) repeated = true
    last.set(b[j], j)
  }
  // Build the chain in reverse so its links can be followed in display order.
  let length = 0
  for (let i = n - 1; i >= start; i--) {
    const j = last.get(a[i])
    if (j === undefined) continue
    if (j === m) { repeated = true; continue }
    last.set(a[i], link[j - start])
    let lo = 0, hi = length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (tails[mid] > j) lo = mid + 1
      else hi = mid
    }
    // Each position is consumed once, so reuse its slot as a successor.
    row[j - start] = i
    link[j - start] = lo ? tails[lo - 1] : m
    tails[lo] = j
    if (lo === length) length++
  }
  const head = length ? tails[length - 1] : m
  // One-based row numbers leave zero available for unmatched positions.
  const ordered = tails.fill(0)
  for (let j = head; j < m; j = link[j - start]) ordered[j - start] = row[j - start] + 1
  if (!repeated || !length || length === size) return ordered

  // Appending a second copy can divert every backward match. Compare with
  // a forward scan, reusing the same index and arrays instead of expanding
  // all pairs of identical lines.
  const first = last, forward = row.fill(0)
  first.clear()
  for (let j = m - 1; j >= start; j--) {
    link[j - start] = first.get(b[j]) ?? m
    first.set(b[j], j)
  }
  let next = start, count = 0
  for (let i = start; i < n && next < m; i++) {
    let j = first.get(a[i])
    if (j === undefined) continue
    while (j < next) j = link[j - start]
    first.set(a[i], j)
    if (j === m) continue
    forward[j - start] = i + 1
    next = j + 1
    count++
  }
  return count > length ? forward : ordered
}

// Index only the shorter side and stream hunks so clipping never changes counts.
function* coarseBlocks(a, b, start, n, m) {
  if (start === n || start === m || Math.min(n, m) - start > 60000) {
    yield { x: start, y: start, endX: n, endY: m }
    return
  }
  if (m > n) {
    for (const { x, y, endX, endY } of coarseBlocks(b, a, start, m, n))
      yield { x: y, y: x, endX: endY, endY: endX }
    return
  }
  const rows = orderedRows(a, b, start, n, m)
  let x = start, y = start
  for (let j = start; j <= m; j++) {
    if (j < m && !rows[j - start]) continue
    const i = j === m ? n : rows[j - start] - 1
    let endX = i, endY = j
    // A repeated line may pair with a different occurrence after insertion.
    while (x < endX && y < endY && a[x] === b[y]) { x++; y++ }
    while (x < endX && y < endY && a[endX - 1] === b[endY - 1]) { endX--; endY-- }
    if (x < endX || y < endY) yield { x, y, endX, endY }
    if (j === m) return
    x = i + 1; y = j + 1
  }
}

// Bounded Myers search. Keep a linked edit trail per diagonal, not a full
// line-by-line matrix.
function blocks(a, b) {
  let start = 0, n = a.length, m = b.length
  while (start < n && start < m && a[start] === b[start]) start++
  if (start === n && start === m) return []
  while (n > start && m > start && a[n - 1] === b[m - 1]) { n--; m-- }
  const fallback = () => coarseBlocks(a, b, start, n, m)
  if (start === n || start === m || Math.abs(n - m) > 256) return fallback()
  const frontier = new Map([[0, { x: start, trail: null }]])
  let budget = 1200000
  for (let distance = 1; distance <= 256; distance++) {
    for (let k = -distance; k <= distance; k += 2) {
      const left = frontier.get(k - 1), right = frontier.get(k + 1)
      const add = !left || (right && right.x > left.x)
      const prev = add ? right : left
      let x = prev.x + (add ? 0 : 1), y = x - k
      const trail = { x: prev.x, y: y - (add ? 1 : 0), endX: x, endY: y, prev: prev.trail }
      while (x < n && y < m && a[x] === b[y]) {
        if (--budget < 0) return fallback()
        x++; y++
      }
      if (x === n && y === m) {
        const result = []
        for (let step = trail; step; step = step.prev) {
          const next = result.at(-1)
          if (next && step.endX === next.x && step.endY === next.y) {
            next.x = step.x; next.y = step.y
          } else result.push({ x: step.x, y: step.y, endX: step.endX, endY: step.endY })
        }
        return result.reverse()
      }
      frontier.set(k, { x, trail })
    }
  }
  return fallback()
}

export function lineDiff(before, after) {
  const a = lines(before), b = lines(after), rows = []
  let added = 0, removed = 0, remaining = maxText, clipped = false
  function emit(type, old, index, text) {
    if (clipped) return
    if (rows.length >= maxRows - 1 || remaining <= 0) {
      rows.push({ type: 'gap', old: null, new: null, text: '其余内容已折叠' })
      clipped = true
      return
    }
    const limit = Math.min(maxLine, remaining)
    if (text.length > limit) text = text.slice(0, limit - 1).toWellFormed() + '…'
    remaining -= text.length
    rows.push({ type, old, new: index, text })
  }
  let prevX = 0, prevY = 0
  function context(end, following) {
    const left = prevX > 0 || prevY > 0 ? Math.min(end, prevX + 2) : prevX
    const right = following ? Math.max(left, end - 2) : end
    for (let i = prevX; i < left; i++) emit('context', i + 1, prevY + i - prevX + 1, a[i])
    if (right > left) emit('gap', null, null, '…')
    for (let i = right; i < end; i++) emit('context', i + 1, prevY + i - prevX + 1, a[i])
  }
  for (const { x, y, endX, endY } of blocks(a, b)) {
    context(x, true)
    removed += endX - x
    added += endY - y
    // Leave room for both sides of a large replacement.
    const reserveRows = Math.min(endY - y, Math.floor((maxRows - rows.length) / 2))
    const reserveText = Math.min((endY - y) * maxLine, Math.floor(remaining / 2))
    for (let i = x; !clipped && i < endX; i++) {
      if (endY > y && i > x && (rows.length + reserveRows + 2 >= maxRows || remaining <= reserveText)) {
        emit('gap', null, null, '其余删除行已折叠')
        break
      }
      emit('remove', i + 1, null, a[i])
    }
    for (let i = y; !clipped && i < endY; i++) emit('add', null, i + 1, b[i])
    prevX = endX; prevY = endY
  }
  if (added || removed) context(a.length, false)
  return { added, removed, rows }
}

export async function changeDiff(root, permission, change) {
  if (!['ask', 'auto', 'write'].includes(permission)) throw Error('当前权限不允许修改文件。')
  const original = await read(root, change.file, change)
  return lineDiff(original.content, change.content)
}
