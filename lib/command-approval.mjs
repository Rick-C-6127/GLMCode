import {randomUUID} from 'node:crypto'

// Only the client that received this single-use id can answer. No field
// from a model call or from a previous turn can stand in for that decision.
const pending=new Map()
export function decideCommand({id,allow}){
  if(typeof allow!=='boolean'||!pending.has(id))throw Error('命令确认已失效。')
  pending.get(id)(allow)
  return {ok:true}
}
export function approveCommand({folder,command,timeoutMs,files},emit,signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const id=randomUUID(),expiresAt=Date.now()+120000
    const abort=()=>finish(false)
    const timer=setTimeout(abort,120000)
    function finish(allow){
      pending.delete(id)
      signal.removeEventListener('abort',abort)
      clearTimeout(timer)
      resolve(allow&&Date.now()<expiresAt)
    }
    pending.set(id,finish)
    signal.addEventListener('abort',abort,{once:true})
    try{emit({commandApproval:{id,folder,command,timeoutMs,files,expiresAt}})}
    catch(error){reject(error);finish(false)}
  })
}
