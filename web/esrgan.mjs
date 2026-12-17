// Local Real-ESRGAN ONNX inference. Keep one dedicated worker per request so
// cancellation releases the GPU context and buffers even during a long tile.
export async function esrganImage(file,scale,{signal,onProgress,preserveDetails=true,quality='best'}={}){
  signal?.throwIfAborted()
  const bitmap=await createImageBitmap(file)
  const w=bitmap.width*scale,h=bitmap.height*scale
  if(!Number.isInteger(scale)||scale<2||scale>8||Math.max(w,h)>16384||w*h>67108864){
    bitmap.close()
    throw Error('请选择 2 到 8 倍且输出不超过 6710 万像素，最长边不超过 16384。')
  }
  let worker,abort
  try{
    signal?.throwIfAborted()
    worker=new Worker('/esrgan-worker.mjs',{type:'module'})
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason)
      signal?.addEventListener('abort',abort,{once:true})
      worker.onerror=e=>reject(Error(e.message||'无法加载本机 Real-ESRGAN 组件。'))
      worker.onmessage=({data})=>{
        if(data.error)return reject(Error(data.error))
        onProgress?.(data.progress,data.engine)
        if(data.png)resolve(data.png)
      }
      worker.postMessage({bitmap,scale,quality,preserveDetails},[bitmap])
    })
  }finally{
    if(abort)signal?.removeEventListener('abort',abort)
    worker?.terminate()
    bitmap.close()
  }
}
