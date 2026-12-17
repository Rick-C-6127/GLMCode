import {spawn} from 'node:child_process'
import path from 'node:path'

function start(script,args=[]){
  if(process.platform!=='win32')throw Error('电脑操作需要 Windows。')
  const exe=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
  const file=path.resolve(import.meta.dirname,'../scripts',script)
  // Only constant script paths and locally generated flags reach the command line.
  return spawn(exe,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',file,...args],
    {windowsHide:true,stdio:['pipe','pipe','ignore']})
}

// One in-flight request per session. Compile the UIA bridge once, then keep it
// alive just for this turn. Never replay an action after an ambiguous timeout.
export function windowSession(signal){
  signal?.throwIfAborted()
  const proc=start('computer.ps1',['-Session'])
  let closed=false,buffer='',pending
  function dispose(error){
    if(closed)return
    closed=true
    signal?.removeEventListener('abort',cancel)
    if(pending){
      clearTimeout(pending.timer)
      pending.reject(error||Error('窗口操作已停止。'))
      pending=null
    }
    proc.stdin.destroy()
    if(proc.exitCode===null)proc.kill()
  }
  const cancel=()=>dispose(signal.reason)
  const lost=()=>dispose(Error('窗口操作组件已退出，请重新选择窗口。'))
  signal?.addEventListener('abort',cancel,{once:true})
  proc.on('error',lost)
  proc.on('close',lost)
  proc.stdin.on('error',lost)
  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data',part=>{
    if(closed)return
    buffer+=part
    if(!pending||buffer.length>pending.max)return dispose(Error('窗口返回的数据超出限制，已停止。'))
    if(!buffer.includes('\n'))return
    let reply
    try{
      reply=JSON.parse(buffer.trim())
      if(!reply||typeof reply!=='object')throw Error()
    }catch{return dispose(Error('无法解析窗口状态，已停止。'))}
    buffer=''
    const {resolve,reject,timer}=pending
    pending=null
    clearTimeout(timer)
    if(reply.error)reject(Error(String(reply.error).replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').slice(0,300)))
    else resolve(reply)
  })
  const bridge=payload=>new Promise((resolve,reject)=>{
    signal?.throwIfAborted()
    if(closed||pending)throw Error('窗口操作会话不可用。')
    const timer=setTimeout(()=>dispose(Error('窗口响应超时，已停止操作。')),24000)
    pending={resolve,reject,timer,max:(payload.action==='snapshot'?4:2)*1024*1024}
    proc.stdin.write(JSON.stringify(payload)+'\n','utf8')
  })
  return {bridge,dispose}
}

// No global shortcut registration or keyboard log. The watcher has no access
// to the selected window, user prompt, API key, or screen data.
export function watchEscape(stop){
  const watcher=start('computer-stop.ps1',['-Owner',String(process.pid)])
  let closed=false,buffer=''
  watcher.stdin.end()
  const finish=()=>{
    closed=true
    if(watcher.exitCode===null)watcher.kill()
  }
  watcher.stdout.setEncoding('utf8')
  watcher.stdout.on('data',part=>{
    buffer+=part
    if(!closed&&buffer.trim()==='stop'){stop();finish()}
  })
  watcher.on('error',()=>{if(!closed)stop()})
  watcher.on('close',()=>{if(!closed)stop()})
  return finish
}
