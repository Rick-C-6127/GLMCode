import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {lstat,open,realpath,unlink} from 'node:fs/promises'
import path from 'node:path'
import {inspectPNG} from './gallery.mjs'
import {screenshotIntent} from './screenshot-intent.mjs'
import {imageSample} from './view-image.mjs'
import {resolveFile,serializeWrite,workspaceIdentity} from './workspace.mjs'

const maxBytes=64*1024*1024
const script=path.join(import.meta.dirname,'../scripts/screenshot.ps1')
const collision='目标文件已经存在，未覆盖。请改用其他文件名。'

// The subprocess gets no prompt, path or other variable arguments. It returns
// one PNG through stdout, without putting the screen on the clipboard or disk.
async function capturePrimary(signal){
  if(process.platform!=='win32')throw Error('本机截图需要 Windows。')
  const exe=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
  return new Promise((resolve,reject)=>{
    execFile(exe,['-NoProfile','-NonInteractive','-STA','-ExecutionPolicy','Bypass','-File',script],
      {signal,timeout:20000,maxBuffer:maxBytes,encoding:'buffer',windowsHide:true},(err,bytes)=>{
        if(signal?.aborted)return reject(signal.reason)
        if(!err)return resolve(bytes)
        if(err.code===22||err.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER')return reject(Error('主屏截图过大，无法保存。'))
        reject(Error('无法截取主屏，请检查本机桌面是否可用。'))
      })
  })
}

function defaultFile(root){
  const now=new Date()
  const stamp=new Date(+now-now.getTimezoneOffset()*60000).toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','-')
  return (root?'':'screenshots/')+'截图-'+stamp+'-'+randomUUID().slice(0,8)+'.png'
}

// Recheck the workspace after capture and never replace an existing file.
async function createPNG(folder,identity,file,bytes,signal){
  signal?.throwIfAborted()
  if(await workspaceIdentity(folder)!==identity)throw Error('工作区已变化，未保存截图。')
  const target=await resolveFile(folder,file,true,maxBytes)
  const handle=await open(target,'wx',0o600).catch(error=>{
    if(error.code==='EEXIST')throw Error(collision)
    throw error
  })
  let own,complete=false
  try{
    own=await handle.stat()
    const actual=await realpath(target)
    const canonical=process.platform==='win32'?actual.toLowerCase()===target.toLowerCase():actual===target
    if(!own.isFile()||own.nlink!==1||!canonical||await workspaceIdentity(folder)!==identity)
      throw Error('截图目标已变化，未保存。')
    signal?.throwIfAborted()
    await handle.writeFile(bytes,{signal})
    complete=true
  }finally{
    await handle.close()
    if(!complete&&own){
      const current=await lstat(target).catch(()=>null)
      if(current?.dev===own.dev&&current.ino===own.ino)await unlink(target).catch(()=>{})
    }
  }
}

export async function saveScreenshot({prompt,folder,mode,permission,approved,signal},
  {capture=capturePrimary,sample=imageSample}={}){
  const intent=screenshotIntent(prompt)
  if(!intent)throw Error('请明确指定截图，例如“截屏并保存到工作区”。')
  if(mode!=='code'||!folder||!['ask','auto','write'].includes(permission))
    throw Error('截图需要 Codex 模式和可写的工作区。')
  if(permission!=='write'&&approved!==true)throw Error('需要确认后才可截取主屏并保存截图。')
  if(/^[\\/]{2}/.test(folder))throw Error('请将截图保存到本机工作区。')
  const file=intent.file||defaultFile(intent.root)
  if(file.length>240||/[\u202a-\u202e\u2066-\u2069]/.test(file)||!/(?:^|\/)[^/]+\.png$/i.test(file))
    throw Error('请指定工作区内以 .png 结尾的相对路径。')
  signal?.throwIfAborted()
  const identity=await workspaceIdentity(folder)
  const target=await resolveFile(folder,file,false,maxBytes)
  if(await lstat(target).catch(error=>{if(error.code!=='ENOENT')throw error}))throw Error(collision)
  signal?.throwIfAborted()
  const bytes=await capture(signal)
  signal?.throwIfAborted()
  const {width,height}=await inspectPNG(bytes)
  const url=await sample(bytes,signal)
  await serializeWrite(()=>createPNG(folder,identity,file,bytes,signal))
  return {file,width,height,viewed:{name:file,url,source:'workspace',mode:'screenshot'}}
}
