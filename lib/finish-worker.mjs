import {recolor} from './color-edit.mjs'
import {parentPort,workerData} from 'node:worker_threads'
import {decode,encode} from './art-png.mjs'
import {features,cpuConvolve,combine} from '../web/upscale.mjs'
import layers from '../web/assets/anime4k.mjs'

const {outW,outH,protect,color}=workerData
const progress=f=>parentPort.postMessage({progress:f})
let image=decode(Buffer.from(workerData.bytes))
progress(.05)
if(color&&!recolor(image,color)){
  parentPort.postMessage({skip:true})
}else{
for(let pass=1;Math.max(image.width,image.height)<2048;pass*=2){
  const {data,width,height}=image
  const result=cpuConvolve(features(image),width,height,layers)
  progress(Math.max(width,height)===1024?.60:.17)
  image=combine(data,result,width,height,protect,pass)
}
progress(.78)
const bytes=encode(image,outW,outH)
parentPort.postMessage({bytes})
}
