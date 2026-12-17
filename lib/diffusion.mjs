import { spawn } from 'node:child_process'
import { createHash, randomInt } from 'node:crypto'
import { createReadStream, lstatSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {artModel, baseSide, defaultSteps, imageSteps} from './art-model.mjs'

const root = path.resolve(import.meta.dirname, '..')
const data = path.join(root, 'data')
const runtime = path.join(root, 'runtime', 'sd')
const cli = path.join(runtime, 'sd-cli.exe')
const model = path.join(root, 'models', 'animagine-xl-4.0.safetensors')
const modelSize = 6938434056
const expected = '1d5b43ff75b6ab598502d4c779d2fbfa3dceca51c60c3b609640a60772333916'
const dependencies = ['sd-cli.exe','stable-diffusion.dll','ggml.dll','ggml-base.dll','ggml-cpu-x64.dll',
  'libwebp.dll','libwebpdemux.dll','libwebpmux.dll','libsharpyuv.dll','webm.dll']
let verified, busy = false, child

export function diffusionInstalled(name=artModel) {
  if(name!==artModel)return false
  try {
    const weights = lstatSync(model)
    return weights.isFile() && weights.size === modelSize &&
      dependencies.every(name => lstatSync(path.join(runtime, name)).isFile())
  } catch { return false }
}

async function verifyWeights(signal,name) {
  if (!diffusionInstalled(name)) throw Error('请补齐本机 models 下的 '+name+' 权重和 runtime/sd 生图引擎。')
  const stat = await lstat(model, { bigint:true })
  const key = [name,stat.ino,stat.ctimeNs,stat.mtimeNs].join(':')
  if (verified === key) return
  const hash = createHash('sha256')
  for await (const block of createReadStream(model, { signal, highWaterMark: 1024*1024 })) hash.update(block)
  if (hash.digest('hex') !== expected) throw Error(name+' 权重校验失败，请替换为完整的本机模型。')
  verified = key
}

function text(value,required=false) {
  if (typeof value !== 'string' || required && !value.trim() || value.length > 1200 || value.includes('\0'))
    throw Error('图像提示词应为有效的文本，最多 1200 个字符。')
  // The CLI understands LoRA and embedding directives. Never let a prompt select external files.
  if (/<\s*(?:lora|lyco|embedding|hypernet|model)\s*:|\bembedding\s*:/i.test(value))
    throw Error('请用普通文字描述图片，不要在提示词里引用模型文件。')
  return value.trim()
}

function execute(args, folder, signal, update) {
  signal.throwIfAborted()
  return new Promise((resolve,reject) => {
    const proc = spawn(cli,args,{
      windowsHide:true, cwd:runtime, stdio:['ignore','pipe','pipe'],
      env:{SystemRoot:process.env.SystemRoot, WINDIR:process.env.WINDIR, TEMP:folder, TMP:folder,
        Path:runtime+path.delimiter+path.join(process.env.SystemRoot,'System32')}
    })
    child=proc
    const stop=()=>{ if(proc.exitCode===null && !proc.killed)proc.kill() }
    signal.addEventListener('abort',stop,{once:true})
    let output='',error
    const handle=chunk=>{
      output=(output+chunk).slice(-16_384)
      if(update)try { update(output) } catch(e){error=e;stop()}
    }
    proc.stdout.on('data',handle)
    proc.stderr.on('data',handle)
    proc.on('error',()=>{error=Error('无法启动本地生图引擎，请检查 runtime/sd。')})
    proc.once('close',code=>{
      signal.removeEventListener('abort',stop)
      child=null
      if(signal.aborted)return reject(signal.reason)
      if(error)return reject(error)
      if(code!==0){
        const oom=/out of (?:device |host )?memory|failed to allocate|VK_ERROR_OUT_OF/i.test(output)
        return reject(Error(oom?'生图显存或内存不足，请先卸载其他模型。':'本地生图引擎退出，代码 '+code+'。请检查模型文件和显卡驱动。'))
      }
      resolve(output)
    })
  })
}

// The integrated GPU often appears first on Windows laptops.
function chooseDevice(output) {
  const devices=Array.from(output.matchAll(/^(Vulkan\d+)\s+([^\r\n]+)/gmi))
  const pick=devices.find(d=>/NVIDIA.*RTX 2060/i.test(d[2])) || devices.find(d=>/NVIDIA|Radeon/i.test(d[2]))
  return pick?.[1].toLowerCase() || 'cpu'
}

async function generate(opts, signal) {
  const {width=baseSide,height=baseSide,steps=defaultSteps,seed=randomInt(0x80000000),onProgress}=opts
  const prompt=text(opts.prompt,true),negative=text(opts.negativePrompt??'')
  const name=opts.model??artModel
  if(name!==artModel)throw Error('未知本机绘图模型。')
  if(![width,height].every(n=>Number.isInteger(n)&&n>=baseSide/4&&n%8===0)||
     Math.max(width,height)!==baseSide)
    throw Error('绘图尺寸不支持。')
  if(steps!==imageSteps(steps))throw Error('采样步数超出此模型的范围。')
  if (!Number.isInteger(seed)||seed<0||seed>0x7fffffff)throw Error('随机种子需为 0 到 2147483647 的整数。')
  const {initImage,maskImage,strength=.6}=opts
  if(maskImage!==undefined&&(!initImage||!Buffer.isBuffer(maskImage)||maskImage.length<33||
    maskImage.length>4*1024*1024||maskImage.toString('hex',0,8)!=='89504e470d0a1a0a'||
    maskImage.readUInt32BE(16)!==width||maskImage.readUInt32BE(20)!==height))
    throw Error('局部编辑遮罩尺寸无效。')
  if(initImage!==undefined&&(!Buffer.isBuffer(initImage)||initImage.length<33||initImage.length>64*1024*1024||
    initImage.toString('hex',0,8)!=='89504e470d0a1a0a'||!Number.isFinite(strength)||strength<.2||strength>.95))
    throw Error('无效的原图或图像修改强度。')
  let progress=-1
  const notify=value=>{
    if(value>progress){progress=value;onProgress?.(value)}
  }
  signal.throwIfAborted()
  notify(0)
  await verifyWeights(signal,name)
  signal.throwIfAborted()
  await mkdir(data).catch(e=>{if(e.code!=='EEXIST')throw e})
  const parent=await lstat(data)
  if(!parent.isDirectory()||parent.isSymbolicLink())throw Error('本机数据目录无效。')
  const folder=await mkdtemp(path.join(data,'sd-job-'))
  const input=path.join(folder,'base.png')
  const mask=path.join(folder,'mask.png')
  const source=path.join(folder,'prompt.txt'),avoid=path.join(folder,'negative.txt'),output=path.join(folder,'result.png')
  try {
    // No user text on the process command line, in the PNG metadata, or in a log.
    if(initImage)await writeFile(input,initImage,{flag:'wx',signal})
    if(maskImage)await writeFile(mask,maskImage,{flag:'wx',signal})
    // Apply model-specific tags only at inference, so edits don't accumulate
    // them in captions and a user's requested subjects always come first.
    const tags=new Set(prompt.toLowerCase().split(/,\s*/))
    const quality=['masterpiece','high score','great score','absurdres'].filter(tag=>!tags.has(tag))
    await writeFile(source,[prompt,...quality].join(', '),{flag:'wx',signal})
    if(negative)await writeFile(avoid,negative,{flag:'wx',signal})
    notify(.04)
    const device=chooseDevice(await execute(['--list-devices'],folder,signal))
    const args=[
      '--mode','img_gen','--model',model,'--output',output,'--prompt-file',source,
      '--backend',device,'--threads','4','--mmap','--disable-image-metadata',
      '--seed',String(seed),'--steps',String(steps),'--width',String(width),'--height',String(height),
      '--sampling-method','euler_a','--scheduler','discrete','--cfg-scale','5',
      '--vae-tiling','--vae-tile-size','512x512','--vae-tile-overlap','0.125'
    ]
    if(initImage)args.push('--init-img',input,'--strength',String(strength))
    if(maskImage)args.push('--mask',mask)
    if(negative)args.push('--negative-prompt-file',avoid)
    if(device!=='cpu')args.push('--flash-attn','on','--max-vram','4.35','--auto-fit','on','--batched-cfg','off')
    notify(.07)
    await execute(args,folder,signal,tail=>{
      if(tail.includes('loading tensors completed'))notify(.13)
      for(const m of tail.matchAll(/\|\s*(\d+)\/(\d+)\s*-[^\r\n]*?(?:it\/s|s\/it)/g)){
        if((+m[2]===steps||initImage&&+m[2]<=steps&&tail.includes('sampling started'))&&+m[1]<=+m[2])notify(.14+.77*Number(m[1])/Number(m[2]))
      }
      if(tail.includes('vae_decode completed'))notify(.97)
    })
    const stat=await lstat(output).catch(()=>null)
    if(!stat?.isFile()||stat.nlink!==1||stat.size<33||stat.size>4*1024*1024)throw Error('生图引擎未生成可用的文件。')
    const bytes=await readFile(output,{signal})
    if(bytes.toString('hex',0,8)!=='89504e470d0a1a0a'||bytes.readUInt32BE(16)!==width||bytes.readUInt32BE(20)!==height)
      throw Error('生图结果的格式或尺寸不正确。')
    notify(1)
    return {bytes,seed}
  } finally {
    // Only remove the files this request owns. Do not recursively delete unexpected content.
    await Promise.all([source,avoid,input,mask,output].map(p=>unlink(p).catch(e=>{if(e.code!=='ENOENT')throw e})))
    await rmdir(folder)
  }
}

export async function generateImage(opts={}) {
  if(busy)throw Error('本机正在生成另一张图片，请稍后重试。')
  const deadline=AbortSignal.timeout(1800_000)
  const signal=opts.signal?AbortSignal.any([opts.signal,deadline]):deadline
  busy=true
  try{return await generate(opts,signal)}
  finally{busy=false}
}

process.once('exit',()=>child?.kill())
