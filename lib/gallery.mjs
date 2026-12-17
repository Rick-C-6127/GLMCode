import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { crc32, createInflate } from 'node:zlib'
import { artModel, imageSteps } from './art-model.mjs'

const data = path.resolve(import.meta.dirname, '..', 'data')
const folder = path.join(data, 'images')
const maxBytes = 64 * 1024 * 1024
const signature = Buffer.from('89504e470d0a1a0a', 'hex')
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const validScale = n => Number.isInteger(n) && n >= 2 && n <= 8
const fits = (w, h) => Number.isInteger(w) && Number.isInteger(h) && w > 0 && h > 0 &&
  Math.max(w, h) <= 16384 && w * h <= 67_108_864

function requirePNG(ok) {
  if (!ok) throw Error('PNG 数据无效或不完整。')
}

// Validate zlib, scanline lengths and filter bytes without buffering decoded pixels.
// Adam7 interlaced images contain seven smaller, independently filtered passes.
async function verifyPixels(parts, width, height, bits, interlace) {
  const passes = interlace ? [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]] : [[0,0,1,1]]
  const rows = []
  for (const [x, y, dx, dy] of passes) {
    const w = Math.ceil((width - x) / dx)
    if (w > 0) for (let i = y; i < height; i += dy) rows.push(Math.ceil(w * bits / 8))
  }
  const decoder = Readable.from(parts).pipe(createInflate({ chunkSize: 64 * 1024 }))
  let row = 0, remaining = 0
  try {
    for await (const chunk of decoder) {
      let at = 0
      while (at < chunk.length) {
        if (!remaining) {
          requirePNG(row < rows.length && chunk[at++] <= 4)
          remaining = rows[row++]
        }
        const n = Math.min(remaining, chunk.length - at)
        remaining -= n
        at += n
      }
    }
    requirePNG(!remaining && row === rows.length && decoder.bytesWritten === parts.reduce((n, p) => n + p.length, 0))
  } catch { throw Error('PNG 像素数据损坏或尺寸不符。') }
}

export async function inspectPNG(bytes) {
  requirePNG(Buffer.isBuffer(bytes))
  if (bytes.length > maxBytes) throw Error('PNG 文件不能超过 64 MiB。')
  requirePNG(bytes.subarray(0, 8).equals(signature))
  let width, height, depth, color, interlace, palette = false, ended = false, chunks = 0
  const parts = []
  for (let at = 8; at + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(at), end = at + 8 + size
    requirePNG(++chunks <= 65_536 && end + 4 <= bytes.length)
    const type = bytes.toString('latin1', at + 4, at + 8)
    requirePNG(/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(type))
    requirePNG(bytes.readUInt32BE(end) === crc32(bytes.subarray(at + 4, end)))
    if (at === 8) {
      requirePNG(type === 'IHDR' && size === 13)
      width = bytes.readUInt32BE(16)
      height = bytes.readUInt32BE(20)
      if (!fits(width, height)) throw Error('PNG 超出允许的输出尺寸。')
      depth = bytes[24]
      color = bytes[25]
      interlace = bytes[28]
      const depths = { 0:[1,2,4,8,16], 2:[8,16], 3:[1,2,4,8], 4:[8,16], 6:[8,16] }
      requirePNG(depths[color]?.includes(depth) && !bytes[26] && !bytes[27] && interlace <= 1)
    } else if (type === 'PLTE') {
      requirePNG(!palette && !parts.length && color !== 0 && color !== 4 && size > 0 &&
        size % 3 === 0 && size <= 768 && (color !== 3 || size / 3 <= 2 ** depth))
      palette = true
    } else if (type === 'IDAT') {
      requirePNG(!ended && (color !== 3 || palette))
      parts.push(bytes.subarray(at + 8, end))
    } else if (type === 'IEND') {
      requirePNG(size === 0 && end + 4 === bytes.length && parts.length)
      const channels = { 0:1, 2:3, 3:1, 4:2, 6:4 }
      await verifyPixels(parts, width, height, depth * channels[color], interlace)
      return { width, height }
    } else {
      // No unknown critical chunks, animated images or extra frames.
      requirePNG(/^[a-z]/.test(type) && !['acTL', 'fcTL', 'fdAT'].includes(type))
      if (parts.length) ended = true
    }
    at = end + 4
  }
  throw Error('缺少 PNG 结束标记。')
}

async function ensureFolder() {
  // Check each parent before creating the next, including Windows junctions.
  for (const dir of [data, folder]) {
    await mkdir(dir).catch(e => { if (e.code !== 'EEXIST') throw e })
    const stat = await lstat(dir)
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('图库目录不可用或指向链接。')
  }
}
function files(id) {
  if (typeof id !== 'string' || !uuid.test(id)) throw Error('图片编号无效。')
  return { png: path.join(folder, id + '.png'), json: path.join(folder, id + '.json') }
}
function displayName(value) {
  const basename = path.win32.basename(typeof value === 'string' ? value : '')
  const clean = basename.replace(/[<>:"|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, '').trim()
  const name = Array.from(clean).slice(0, 160).join('').trim()
  return !name || /^\.+$/.test(name) ? 'image.png' : name
}
async function checkedFile(file, max) {
  const stat = await lstat(file)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size <= 0 || stat.size > max)
    throw Error('图片文件无效，已拒绝访问。')
  return stat
}
async function createExclusive(file, bytes) {
  const handle = await open(file, 'wx', 0o600)
  try {
    try { await handle.writeFile(bytes) } finally { await handle.close() }
  } catch (error) {
    await unlink(file).catch(() => {})
    throw error
  }
}
async function load(file, max) {
  const before = await checkedFile(file, max)
  const handle = await open(file, 'r')
  try {
    const stat = await handle.stat()
    if (stat.ino !== before.ino || stat.dev !== before.dev || stat.nlink !== 1 || stat.size !== before.size)
      throw Error('图片已更改。')
    return await handle.readFile()
  } finally { await handle.close() }
}
function generationInfo({description,prompt,negativePrompt,seed,steps,aspect,model='DreamShaper 8',baseWidth,baseHeight,parentId,strength,edit}){
  if(typeof description!=='string'||!description||description.length>190||
      typeof prompt!=='string'||!prompt||prompt.length>1200||typeof negativePrompt!=='string'||negativePrompt.length>1200||
      !Number.isInteger(seed)||seed<0||seed>2147483647||!Number.isInteger(steps)||![artModel,'RealVisXL 5 Lightning','DreamShaper 8'].includes(model)||steps<4||steps>40||
      !['landscape','portrait','square'].includes(aspect))throw Error('生成参数不完整。')
  return {kind:'generation',model,description,prompt,negativePrompt,aspect,seed,steps,
    ...(fits(baseWidth,baseHeight)?{baseWidth,baseHeight}:{}),
    ...(['color','remove','add','patch','style','reference'].includes(edit)?{edit}:{}),
    ...(uuid.test(parentId)&&Number.isFinite(strength)?{parentId,strength}:{})}
}
async function metadata(id) {
  const { json, png } = files(id)
  const record = JSON.parse((await load(json, 16384)).toString('utf8'))
  const { name, scale, width, height, created, sha256, size } = record
  const generated=record.kind==='generation'&&scale===1
  if (record.id !== id || name !== displayName(name) || (!generated&&!validScale(scale)) || !fits(width, height) ||
    !Number.isSafeInteger(created) || !/^[a-f0-9]{64}$/.test(sha256) || (await checkedFile(png, maxBytes)).size !== size)
    throw Error('缺少有效的图库记录。')
  return { meta: { id, name, scale, width, height, created, ...(generated?generationInfo(record):{}) }, sha256 }
}

export async function saveImage({ name, scale, bytes }) {
  if (!validScale(scale)) throw Error('请选择 2 至 8 的整数放大倍数。')
  return storePNG(bytes,{name:displayName(name),scale})
}

export async function storeGeneration({bytes,plan,seed,temporary=false}){
  if((plan.model??artModel)!==artModel||imageSteps(plan.steps)!==plan.steps)throw Error('绘图模型或采样步数无效。')
  const info=generationInfo({...plan,model:artModel,seed})
  const name=displayName(plan.description.replace(/[<>:"|?*\\/]/g,'').slice(0,32)+'.png')
  return storePNG(bytes,{...info,name,scale:1},temporary,plan)
}

async function storePNG(bytes,info,temporary=false,expected){
  const {width,height}=await inspectPNG(bytes)
  if(expected&&(width!==expected.width||height!==expected.height))throw Error('生成图像尺寸与请求不一致。')
  if(temporary)return {...info,id:randomUUID(),width,height,created:Date.now(),inline:bytes.toString('base64')}
  await ensureFolder()
  const id = randomUUID(), { png, json } = files(id)
  const meta = { id, ...info, width, height, created: Date.now() }
  const record = JSON.stringify({ ...meta, size: bytes.length, sha256: hash(bytes) })
  // A record becomes visible only after the entire image has been written.
  await createExclusive(png, bytes)
  try { await createExclusive(json, record) }
  catch (error) { await unlink(png).catch(() => {}); throw error }
  return meta
}

export async function listImages() {
  await ensureFolder()
  const images = []
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const id = entry.name.slice(0, -5)
    if (!uuid.test(id)) continue
    try { images.push((await metadata(id)).meta) }
    catch { /* A deleted or incomplete item must not hide the rest of the gallery. */ }
  }
  return images.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id))
}

export async function readImage(id) {
  const { png } = files(id)
  await ensureFolder()
  const { sha256 } = await metadata(id)
  const bytes = await load(png, maxBytes)
  if (hash(bytes) !== sha256) throw Error('图片已更改，无法验证原始记录。')
  return bytes
}

export async function removeImage(id) {
  // Require an intact, owned pair. Never derive any path from the uploaded name.
  await readImage(id)
  const { png, json } = files(id)
  await unlink(png)
  await unlink(json)
  return true
}
