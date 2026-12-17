import {randomUUID} from 'node:crypto'

const active=new Map()
// Only the next request for this thread may recover transient draft overlays.
let pendingTurn
function keepForNext(data){
  clearTimeout(pendingTurn?.expiry)
  const expiry=setTimeout(()=>{if(pendingTurn?.expiry===expiry)pendingTurn=null},120000)
  expiry.unref()
  pendingTurn={...data,expiry}
}
export const activeThread=()=>active.keys().next().value||null
export function startsWork(b){
  if(b.imageGeneration||b.computerWindow)return true
  if(b.web||b.files?.length||/^(@2b|\/(draw|image|imagine|生图|upscale|子任务))(?=\s|$)/i.test(b.prompt))return true
  return /(?:开发|编程|重构|写代码|编译|调试|打包|部署|修复|运行测试|执行命令|代码审查)|(?:改|写|读|查找|打开|遍历|检查|创建|实现|删除|生成|优化|运行|做).{0,20}(文件|项目|脚本|代码|网页|组件|接口|函数|样式|页面|功能|游戏|软件|程序|应用|\.[cm]?[jt]sx?\b|\.py\b)|\b(?:refactor|implement|build|debug|compile|deploy|run tests|fix the bug|write code)\b/i.test(b.prompt)
}
export function steerTurn({id,turn,interrupt,stop,effort,model,fast},validate){
  const job=active.get(id)
  if(!job||job.turn!==turn)return {status:'finished'}
  if(stop===true){
    job.stopped=true
    job.controller.abort()
    return {status:'stopping'}
  }
  if(effort||model||typeof fast==='boolean'){
    const next=validate({effort,model,fast})
    if(effort)job.next.effort=next.effort
    if(typeof fast==='boolean')job.next.fast=next.fast
    if(model)job.next.model=next.model
  }
  if(job.stopped)return {status:'stopping'}
  // Busy controls progress display, never the right to interrupt work.
  if(interrupt===true)job.controller.abort()
  return {status:job.controller.signal.aborted?'interrupted':job.busy?'waiting':'running'}
}
export async function runTurn(b,signal,emit,chat){
  // Windows of the desktop app share one primary engine. Child requests
  // use their own CPU slot and do not enter this main-turn queue.
  if(active.size)throw Error('模型正在被其他对话占用，请等该对话结束后再发送。')
  const job={turn:randomUUID(),controller:new AbortController(),busy:startsWork(b),next:{}}
  const previous=pendingTurn&&pendingTurn.thread===b.id?pendingTurn:null
  clearTimeout(pendingTurn?.expiry)
  pendingTurn=null
  let id
  function protect(){
    job.controller.signal.throwIfAborted()
    if(!job.busy){job.busy=true;if(id)emit({working:true})}
  }
  const forward=event=>{
    if(event.thread){
      id=event.thread.id
      active.set(id,job)
      event.turn=job.turn
      event.working=job.busy
    }
    emit(event)
  }
  try{
    return await chat(b,AbortSignal.any([signal,job.controller.signal]),forward,{
      protect,next:job.next,interrupted:()=>job.controller.signal.aborted&&!job.stopped,
      previous,keepForNext
    })
  }finally{if(active.get(id)===job)active.delete(id)}
}
