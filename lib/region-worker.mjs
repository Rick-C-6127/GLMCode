import {parentPort,workerData} from 'node:worker_threads'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {decode,encode} from './art-png.mjs'
import {validBox} from './region.mjs'
import {recolorSelection} from './color-edit.mjs'

const {action,box,rendered,side=512}=workerData
const bytes=Buffer.from(workerData.bytes)
if(bytes.length<33||Math.max(bytes.readUInt32BE(16),bytes.readUInt32BE(20))>2048)throw Error('局部处理图片尺寸无效。')
const image=decode(bytes)
const {width:W,height:H}=image
if(action==='sample'){
  const x=W>=H?448:Math.max(32,Math.round(14*W/H)*32)
  const y=H>=W?448:Math.max(32,Math.round(14*H/W)*32)
  parentPort.postMessage({url:'data:image/png;base64,'+encode(image,x,y).toString('base64')})
}else{
  if(!validBox(box))throw Error('局部编辑选区无效。')
  await edit()
}

function sample(im,x,y,out,i){
  const {data,width,height}=im
  const sx=Math.max(0,Math.min(width-1,x)),sy=Math.max(0,Math.min(height-1,y))
  const l=Math.floor(sx),t=Math.floor(sy),dx=sx-l,dy=sy-t
  const a=4*(t*width+l),b=l===width-1?a:a+4
  const c=t===height-1?a:a+4*width,d=c+b-a
  for(let k=0;k<3;k++)out[i+k]=(1-dy)*((1-dx)*data[a+k]+dx*data[b+k])+dy*((1-dx)*data[c+k]+dx*data[d+k])
  out[i+3]=255
}

async function edit(){
  if(action==='color'){
    const success=recolorSelection(image,box,workerData.change)
    parentPort.postMessage(success?{bytes:encode(image,W,H)}:{skip:true})
    return
  }
  const x0=Math.round(box.x*W),y0=Math.round(box.y*H)
  const x1=Math.round((box.x+box.w)*W),y1=Math.round((box.y+box.h)*H)
  const w=x1-x0,h=y1-y0
  if(action==='add'){
    await insertObject(decode(Buffer.from(rendered)),x0,y0,w,h)
    parentPort.postMessage({bytes:encode(image,W,H)})
    return
  }
  const span=Math.max(256,Math.max(w,h)*1.85)
  const cw=Math.min(span,W),ch=Math.min(span,H)
  const left=Math.min(W-cw,Math.max(0,(x0+x1-cw)/2))
  const top=Math.min(H-ch,Math.max(0,(y0+y1-ch)/2))
  let patch
  if(action==='merge')patch=decode(Buffer.from(rendered))
  else{
    const data=new Uint8ClampedArray(side*side*4),alpha=new Uint8ClampedArray(data.length)
    for(let y=0,k=0;y<side;y++){
      const sy=top+(y+.5)*ch/side
      for(let x=0;x<side;x++,k+=4){
        const sx=left+(x+.5)*cw/side
        sample(image,sx-.5,sy-.5,data,k)
        const p=sx>=x0&&sx<x1&&sy>=y0&&sy<y1?255:0
        alpha[k]=alpha[k+1]=alpha[k+2]=p;alpha[k+3]=255
      }
    }
    if(action==='prepare'){
      const png=pixels=>encode({width:side,height:side,data:pixels},side,side)
      parentPort.postMessage({input:png(data),mask:png(alpha)})
      return
    }
    if(action!=='remove'||side!==512)throw Error('局部处理操作无效。')
    patch=await erase(data,alpha)
  }
  // Blend strictly inside the requested rectangle. Keep all original pixels
  // outside the rectangle, even if the sampler altered its unmasked latents.
  const fade=Math.max(2,Math.min(w,h)*(action==='remove'?.075:.145))
  const rgb=new Uint8ClampedArray(4)
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const depth=Math.min(x0?x-x0+.5:Infinity,x1<W?x1-x-.5:Infinity,y0?y-y0+.5:Infinity,y1<H?y1-y-.5:Infinity)
    const u=Math.min(1,depth/fade),f=u*u*(3-2*u)
    sample(patch,(x+.5-left)*patch.width/cw-.5,(y+.5-top)*patch.height/ch-.5,rgb,0)
    const i=4*(y*W+x)
    for(let k=0;k<3;k++)image.data[i+k]+=f*(rgb[k]-image.data[i+k])
  }
  parentPort.postMessage({bytes:encode(image,W,H)})
}

async function openModel(file,sha){
  const model=await readFile(fileURLToPath(new URL('../models/'+file,import.meta.url)))
    .catch(()=>{throw Error('缺少本机局部编辑权重 '+file)})
  if(createHash('sha256').update(model).digest('hex')!==sha)throw Error('本机权重校验失败 '+file)
  const ort=createRequire(import.meta.url)('../runtime/ort/node_modules/onnxruntime-node')
  const session=await ort.InferenceSession.create(model,{executionProviders:['cpu'],intraOpNumThreads:4,interOpNumThreads:1})
  return {session,ort}
}

async function insertObject(fg,x,y,w,h){
  const {session,ort}=await openModel('isnet-general-use.onnx','60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a')
  const size=1024,n=size*size,input=new Float32Array(n*3)
  const rgb=new Uint8ClampedArray(4)
  for(let i=0;i<n;i++){
    sample(fg,(i%size+.5)*fg.width/size-.5,(Math.floor(i/size)+.5)*fg.height/size-.5,rgb,0)
    for(let k=0;k<3;k++)input[n*k+i]=rgb[k]/255-.5
  }
  let matte
  try{
    const output=await session.run({input_image:new ort.Tensor('float32',input,[1,3,size,size])},['output_image'])
    matte=output.output_image.data.slice()
  }finally{await session.release()}
  let l=size,r=0,t=size,b=0,area=0,lo=Infinity,hi=-Infinity
  for(let i=0;i<n;i++){lo=Math.min(lo,matte[i]);hi=Math.max(hi,matte[i])}
  if(!(hi-lo>.15))throw Error('未能分离新增物体，请补充主体特征后重试。')
  for(let i=0;i<n;i++){
    matte[i]=Math.min(1,Math.max(0,((matte[i]-lo)/(hi-lo)-.06)/.88))
    if(matte[i]<.4)continue
    const px=i%size,py=Math.floor(i/size)
    l=Math.min(l,px);r=Math.max(r,px);t=Math.min(t,py);b=Math.max(b,py);area++
  }
  if(area<.005*n||area>.9*n)throw Error('未能确定新增物体的轮廓，请重新生成。')
  const scale=.96*Math.min(w/(r-l+1),h/(b-t+1))
  const ox=x+w/2,oy=y+h/2
  for(let py=y;py<y+h;py++)for(let px=x;px<x+w;px++){
    const sx=(px+.5-ox)/scale+(l+r)/2,sy=(py+.5-oy)/scale+(t+b)/2
    if(sx<0||sx>=size-1||sy<0||sy>=size-1)continue
    const a=Math.floor(sx),c=Math.floor(sy),i=c*size+a,u=sx-a,v=sy-c
    const opacity=(1-v)*((1-u)*matte[i]+u*matte[i+1])+v*((1-u)*matte[i+size]+u*matte[i+size+1])
    if(!opacity)continue
    sample(fg,(sx+.5)*fg.width/size-.5,(sy+.5)*fg.height/size-.5,rgb,0)
    const p=(py*W+px)*4
    for(let k=0;k<3;k++)image.data[p+k]+=opacity*(rgb[k]-image.data[p+k])
  }
}

async function erase(data,alpha){
  const {session,ort}=await openModel('lama_fp32.onnx','1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6')
  const n=512*512,input=new Float32Array(3*n),mask=new Float32Array(n)
  for(let i=0;i<n;i++){
    mask[i]=alpha[4*i]/255
    for(let k=0;k<3;k++)input[k*n+i]=data[4*i+k]/255
  }
  try{
    const {output}=await session.run({image:new ort.Tensor('float32',input,[1,3,512,512]),mask:new ort.Tensor('float32',mask,[1,1,512,512])})
    const pixels=output.data
    if(pixels.length!==n*3)throw Error('背景修复结果尺寸错误。')
    for(let i=0;i<n;i++)for(let k=0;k<3;k++)data[4*i+k]=pixels[k*n+i]
    return {data,width:512,height:512}
  }finally{await session.release()}
}
