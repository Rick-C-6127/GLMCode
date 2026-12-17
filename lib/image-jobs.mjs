import {randomUUID} from 'node:crypto'
const pending=new Map()

// The renderer owns WebGPU. Once a job is accepted, hold the chat stream open
// until the PNG has been produced, the user cancels or the window disconnects.
export function requestImage(plan,signal,emit){
  const id=randomUUID()
  const until=AbortSignal.any([signal,AbortSignal.timeout(600000)])
  until.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(Error('图像处理已停止或超时。'))
    until.addEventListener('abort',abort,{once:true})
    pending.set(id,{resolve,reject,cleanup:()=>until.removeEventListener('abort',abort)})
    emit({imageJob:{id,...plan}})
  }).finally(()=>{
    pending.get(id)?.cleanup()
    pending.delete(id)
  })
}
export function finishImage({id,result,error}){
  const job=pending.get(id)
  if(!job)return false
  if(error)job.reject(Error(String(error).slice(0,300)))
  else if(!result?.id||!Number.isInteger(result.width)||!Number.isInteger(result.height))
    job.reject(Error('图像未生成，请重试。'))
  else job.resolve({id:String(result.id).slice(0,64),width:result.width,height:result.height})
  return true
}
