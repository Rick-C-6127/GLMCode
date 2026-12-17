import {createRequire} from 'node:module'
import {fork} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import path from 'node:path'

const require=createRequire(import.meta.url)
const root=path.resolve(import.meta.dirname,'../models/kokoro')
export const voices={
  zf_001:'云栖 · 女声',zf_002:'知夏 · 女声',zf_003:'星遥 · 女声',zf_004:'若宁 · 女声',
  zm_009:'临川 · 男声',zm_010:'远山 · 男声',zm_011:'南风 · 男声',zm_012:'书白 · 男声'
}
export const voiceDefaults={voice:'zf_001',voiceBlend:'',voiceWeight:30}
export function voiceSettings(s,base=voiceDefaults){
  const value={...voiceDefaults}
  for(const key of Object.keys(value)){
    const v=Object.hasOwn(s,key)?s[key]:base[key]
    if(key==='voiceWeight'){
      if(!Number.isFinite(v)||v<0||v>100)throw Error('混合权重需要在 0% 到 100% 之间。')
      value[key]=Math.round(v)
    }else if(typeof v==='string'&&(Object.hasOwn(voices,v)||key==='voiceBlend'&&v===''||key==='voice'&&v==='system'))value[key]=v
    else throw Error('请选择列表中的音色。')
  }
  return value
}

// Kokoro 1.1 Chinese uses a single vocabulary symbol for each Mandarin
// initial/final. Keep tone numbers and separate words with a slash.
const initials={b:'ㄅ',p:'ㄆ',m:'ㄇ',f:'ㄈ',d:'ㄉ',t:'ㄊ',n:'ㄋ',l:'ㄌ',g:'ㄍ',k:'ㄎ',h:'ㄏ',j:'ㄐ',q:'ㄑ',x:'ㄒ',zh:'ㄓ',ch:'ㄔ',sh:'ㄕ',r:'ㄖ',z:'ㄗ',c:'ㄘ',s:'ㄙ'}
const finals={a:'ㄚ',o:'ㄛ',e:'ㄜ',ie:'ㄝ',ai:'ㄞ',ei:'ㄟ',ao:'ㄠ',ou:'ㄡ',an:'ㄢ',en:'ㄣ',ang:'ㄤ',eng:'ㄥ',er:'ㄦ',i:'ㄧ',u:'ㄨ',v:'ㄩ',ve:'月',ia:'压',ian:'言',iang:'阳',iao:'要',in:'阴',ing:'应',iong:'用',iu:'又',ong:'中',ua:'穵',uai:'外',uan:'万',uang:'王',ui:'为',un:'文',ueng:'瓮',uo:'我',van:'元',vn:'云'}
const glides={yi:'i',ya:'ia',yo:'o',ye:'ie',yao:'iao',you:'iu',yan:'ian',yin:'in',yang:'iang',ying:'ing',yong:'iong',yu:'v',yue:'ve',yuan:'van',yun:'vn',wu:'u',wa:'ua',wo:'uo',wai:'uai',wei:'ui',wan:'uan',wen:'un',wang:'uang',weng:'ueng'}
const letters='A bi si di i ɛf ʤi Aʧ I ʤA kA ɛl ɛm ɛn O pi kju ɑɹ ɛs ti ju vi dʌbəlju ɛks wI zi'.split(' ')
const segmenter=new Intl.Segmenter('zh',{granularity:'word'})
function pronounce(part,next){
  const tone=part.endsWith('0')?'5':part.endsWith('3')&&next?.endsWith('3')?'2':part.at(-1)
  const syl=part.slice(0,-1)
  const c=syl.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcs])/)?.[0]||''
  let f=glides[syl]||syl.slice(c.length)
  if(['j','q','x'].includes(c))f=f.replace(/^u/,'v')
  if(f==='i'&&/^(zh|ch|sh|r)$/.test(c))return initials[c]+'十'+tone
  if(f==='i'&&/^[zcs]$/.test(c))return initials[c]+'ㄭ'+tone
  return finals[f]?(initials[c]||'')+finals[f]+tone:''
}
const punct={'，':',','、':',','！':'!','。':'.','？':'?','；':';','：':':','（':'(','）':')','\n':'.'}
export function phonemes(text){
  const {pinyin}=require('../runtime/pinyin-pro.cjs')
  const words=[]
  const normalized=text.normalize('NFKC').replace(/(\d+(?:\.\d+)?)%/g,'百分之$1')
    .replace(/(?<=\d)\.(?=\d)/g,'点').replace(/\d/g,d=>'零一二三四五六七八九'[d])
  for(const {segment} of segmenter.segment(normalized)){
    const pieces=pinyin(segment,{type:'array',toneType:'num',v:true})
    let word=''
    for(const [i,p] of pieces.entries()){
      if(/^[a-z]+[0-5]$/.test(p))word+=pronounce(p,pieces[i+1])
      else if(/^[a-z]$/i.test(p))word+=letters[p.toUpperCase().charCodeAt(0)-65]+' '
      else if(punct[p]||/^[,.:;!?…()]$/.test(p))word+=punct[p]||p
    }
    if(word)words.push(word.trim())
  }
  return words.join('/').replace(/\/?([,.:;!?…()])\/?/g,'$1 ').trim()
}

export function blendStyle(a,b,weight){
  const mixed=new Float32Array(256)
  for(let i=0;i<256;i++)mixed[i]=(a[i]*(100-weight)+b[i]*weight)/100
  return mixed
}
async function embedding(id,index){
  const bytes=await readFile(path.join(root,id+'.bin'))
  if(bytes.length!==510*1024)throw Error('音色文件不完整。')
  return new Float32Array(bytes.buffer,bytes.byteOffset+index*1024,256)
}
let engine
async function open(){
  const ort=require('../runtime/ort/node_modules/onnxruntime-node')
  const {model:{vocab}}=JSON.parse(await readFile(path.join(root,'tokenizer.json'),'utf8'))
  const session=await ort.InferenceSession.create(path.join(root,'model_quantized.onnx'),
    {executionProviders:['cpu'],intraOpNumThreads:4,interOpNumThreads:1})
  return {session,ort,vocab}
}
export async function renderVoice(input){
  const {voice,voiceBlend,voiceWeight}=voiceSettings(input)
  if(voice==='system')throw Error('请在桌面端使用系统音色。')
  if(typeof input.text!=='string'||!input.text.trim()||input.text.length>120)throw Error('请每次朗读 1 至 120 个字。')
  try{
    const phones=phonemes(input.text)
    if(!phones||!/[ㄅ-ㄭ1-5A-Za-zɛɑʤɹ]/u.test(phones))return {pcm:'',rate:24000}
    const {session,ort,vocab}=await (engine??=open().catch(e=>{engine=null;throw e}))
    const ids=Array.from(phones,f=>vocab[f]).filter(Number.isInteger)
    if(ids.length>510)throw Error('请缩短当前语音片段。')
    const index=Math.max(0,ids.length-1)
    let style=await embedding(voice,index)
    if(voiceBlend&&voiceBlend!==voice&&voiceWeight)style=blendStyle(style,await embedding(voiceBlend,index),voiceWeight)
    const result=await session.run({
      input_ids:new ort.Tensor('int64',BigInt64Array.from([0,...ids,0],BigInt),[1,ids.length+2]),
      style:new ort.Tensor('float32',style,[1,256]),
      speed:new ort.Tensor('float32',Float32Array.of(1),[1])
    })
    // Keep the loaded model warm, but discard each generated waveform as
    // soon as its response has been encoded for the local player.
    let audio
    try{
      audio=Int16Array.from(result.waveform.data,v=>Math.round(Math.max(-1,Math.min(1,v))*32767))
      return {pcm:Buffer.from(audio.buffer).toString('base64'),rate:24000}
    }finally{
      audio?.fill(0)
      result.waveform.data.fill(0)
      for(const tensor of Object.values(result))tensor.dispose()
    }
  }catch(e){
    if(e.code==='ENOENT'||e.code==='MODULE_NOT_FOUND')throw Error('本机语音组件不完整，请在设置中选择系统音色。')
    throw e
  }
}

// onnxruntime-node 1.22 performs inference synchronously inside setImmediate.
// The desktop HTTP server must remain responsive, including for voice stops.
let worker,release,seq=0
const tasks=new Map()
function retire(child){
  if(worker!==child)return
  worker=null
  clearTimeout(release)
  child.kill()
  for(const task of tasks.values())task(Error('语音组件已停止，请重新试听。'))
}
function launch(){
  const child=fork(new URL('./voice-worker.mjs',import.meta.url),[],{
    windowsHide:true,stdio:['ignore','ignore','ignore','ipc'],execArgv:[]
  })
  child.on('error',()=>retire(child))
  child.on('exit',()=>retire(child))
  child.on('message',({id,error,result})=>tasks.get(id)?.(error?Error(error):null,result))
  return child
}
export async function synthesize(input,signal){
  const options=voiceSettings(input)
  if(typeof input.text!=='string'||!input.text.trim()||input.text.length>120)throw Error('请每次朗读 1 至 120 个字。')
  if(tasks.size>=3)throw Error('语音合成繁忙，请稍后重试。')
  signal?.throwIfAborted()
  clearTimeout(release)
  const child=worker??=launch()
  child.ref()
  child.channel?.ref()
  const id=++seq
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{finish(Error('语音合成超时，请重试。'));retire(child)},90000)
    const cancel=()=>{finish(signal.reason);if(!tasks.size)retire(child)}
    function finish(error,result){
      if(!tasks.delete(id))return
      signal?.removeEventListener('abort',cancel)
      clearTimeout(timer)
      if(error)reject(error)
      else resolve(result)
      if(!tasks.size&&worker===child){
        child.unref()
        child.channel?.unref()
        release=setTimeout(()=>retire(child),45000).unref()
      }
    }
    tasks.set(id,finish)
    signal?.addEventListener('abort',cancel,{once:true})
    child.send({id,input:{...options,text:input.text}},error=>{if(error)retire(child)})
  })
}
