import * as ort from './assets/ort/ort.webgpu.min.mjs'
ort.env.wasm.wasmPaths=new URL('./assets/ort/',import.meta.url).href
ort.env.wasm.numThreads=1
ort.env.wasm.proxy=false
const TILE=128,PAD=12,STEP=TILE-2*PAD,N=TILE*TILE,SIDE=TILE*4
const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v))
function tensorAt(source,x,y){
  const w=source.canvas.width,h=source.canvas.height
  const left=Math.max(0,x-PAD),top=Math.max(0,y-PAD)
  const tile=source.getImageData(left,top,Math.min(TILE,w-left),Math.min(TILE,h-top))
  const rgb=new Float32Array(N*3)
  for(let j=0;j<TILE;j++)for(let i=0;i<TILE;i++){
    const a=clamp(x+i-PAD-left,0,tile.width-1)
    const b=clamp(y+j-PAD-top,0,tile.height-1)
    const k=(b*tile.width+a)*4,z=j*TILE+i
    for(let c=0;c<3;c++)rgb[z+c*N]=tile.data[k+c]/255
  }
  return new ort.Tensor('float32',rgb,[1,3,TILE,TILE])
}
// Blend the network's high-frequency information with the source at 4x.
// Anchor low-frequency colour to the original and carry its alpha independently.
function combine(patch,prediction,preserveDetails){
  const p=patch.data,n=SIDE*SIDE
  if(!preserveDetails){
    for(let i=0;i<n;i++)for(let c=0;c<3;c++)p[i*4+c]=255*prediction[c*n+i]
    return
  }
  for(let y=0;y<SIDE;y+=4)for(let x=0;x<SIDE;x+=4){
    for(let c=0;c<3;c++){
      let total=0
      for(let j=0;j<4;j++)for(let i=0;i<4;i++){
        const q=(y+j)*SIDE+x+i
        total+=prediction[c*n+q]*255-p[q*4+c]
      }
      const offset=total/16
      for(let j=0;j<4;j++)for(let i=0;i<4;i++){
        const q=(y+j)*SIDE+x+i,k=q*4+c
        const correction=prediction[c*n+q]*255-p[k]-.76*offset
        p[k]+=Math.min(1,p[q*4+3]/224)*.87*clamp(correction,-64,64)
      }
    }
  }
}
async function run({bitmap,quality,scale,preserveDetails}){
  const model=quality==='fast'?'realesr-animevideov3_fp32.onnx':'RealESRGAN_x4plus_anime_6B_fp32.onnx'
  const response=await fetch('/assets/sr/'+model,{redirect:'error'})
  if(!response.ok)throw Error('请补齐本机权重文件 '+model)
  const bytes=new Uint8Array(await response.arrayBuffer())
  const {width:w,height:h}=bitmap
  const src=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true})
  src.drawImage(bitmap,0,0);bitmap.close()
  const output=new OffscreenCanvas(w*scale,h*scale)
  const dst=output.getContext('2d')
  dst.imageSmoothingEnabled=true;dst.imageSmoothingQuality='high'
  const part=new OffscreenCanvas(SIDE,SIDE).getContext('2d',{willReadFrequently:true})
  const count=Math.ceil(w/STEP)*Math.ceil(h/STEP)
  let session,engine='WebGPU',done=0
  const start=backend=>ort.InferenceSession.create(bytes,{executionProviders:[backend],graphOptimizationLevel:'all'})
  const cpu=async()=>{
    engine='CPU'
    if(session)await session.release().catch(()=>{})
    session=await start('wasm')
  }
  try{
    if(navigator.gpu){
      try{session=await start('webgpu')}catch{await cpu()}
    }else await cpu()
    const invoke=t=>session.run({[session.inputNames[0]]:t})
    for(let y=0;y<h;y+=STEP)for(let x=0;x<w;x+=STEP){
      const input=tensorAt(src,x,y)
      let result
      try{result=await invoke(input)}catch(e){
        if(engine==='CPU')throw e
        await cpu()
        result=await invoke(input)
      }finally{input.dispose()}
      const tensor=result[session.outputNames[0]]
      if(tensor.data.length!==SIDE*SIDE*3)throw Error('模型输出尺寸不匹配。')
      part.clearRect(0,0,SIDE,SIDE)
      part.drawImage(src.canvas,x-PAD,y-PAD,TILE,TILE,0,0,SIDE,SIDE)
      const patch=part.getImageData(0,0,SIDE,SIDE)
      combine(patch,tensor.data,preserveDetails)
      tensor.dispose()
      part.putImageData(patch,0,0)
      // Discard the convolution border while retaining a full halo for resampling.
      dst.save()
      dst.beginPath()
      dst.rect(x*scale,y*scale,Math.min(w-x,STEP)*scale,Math.min(h-y,STEP)*scale)
      dst.clip()
      dst.drawImage(part.canvas,(x-PAD)*scale,(y-PAD)*scale,TILE*scale,TILE*scale)
      dst.restore()
      postMessage({progress:++done/count*.98,engine})
    }
    const png=await output.convertToBlob({type:'image/png'})
    postMessage({png,progress:1,engine})
  }finally{await session?.release()}
}
self.onmessage=({data})=>run(data).catch(e=>postMessage({error:'Real-ESRGAN 处理失败。'+e.message.slice(0,400)}))
