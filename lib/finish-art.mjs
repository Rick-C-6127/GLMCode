import {Worker} from 'node:worker_threads'
import {inspectPNG} from './gallery.mjs'

// The base render never enters the gallery, conversation or HTTP event stream.
export async function finishArt(bytes,plan,signal,onProgress,color=null){
  signal.throwIfAborted()
  const {width,height}=await inspectPNG(bytes)
  if(color?width!==plan.outputWidth||height!==plan.outputHeight:width!==plan.width||height!==plan.height||Math.max(width,height)>1024)throw Error('原始图像尺寸与任务不一致。')
  const outW=plan.outputWidth,outH=plan.outputHeight
  if(![outW,outH].every(n=>Number.isInteger(n)&&n>=512&&n<=2048)||Math.max(outW,outH)!==2048)
    throw Error('高清化目标尺寸无效。')
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const worker=new Worker(new URL('./finish-worker.mjs',import.meta.url),{
      workerData:{bytes,outW,outH,color,protect:plan.preserveDetails!==false}
    })
    const stop=()=>{void worker.terminate();reject(signal.reason)}
    signal.addEventListener('abort',stop,{once:true})
    worker.on('message',e=>{
      if(e.skip)resolve(null)
      else if(e.bytes)resolve(Buffer.from(e.bytes))
      else onProgress(e.progress)
    })
    worker.on('error',reject)
    worker.once('exit',()=>{
      signal.removeEventListener('abort',stop)
      reject(Error('高清化工作进程已退出。'))
    })
  })
}
