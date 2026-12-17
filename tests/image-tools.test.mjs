import test from 'node:test'
import assert from 'node:assert/strict'
import {imageIntent, imageInstruction, imageSource, imagePlan, readScale} from '../lib/image-tools.mjs'
import {finishImage,requestImage} from '../lib/image-jobs.mjs'

test('高清化意图、明确倍率和当前聊天的图片序号',()=>{
  for(const request of ['让这张图片变清晰','修复这张糊图','帮我放大到8倍','帮我把这张图片弄清楚一点','增强图片细节','变高清','upscale this','sharpen my picture','/upscale 5x']){
    assert.equal(imageIntent(request),'run',request)
  }
  for(const text of ['如何让图片更清晰？','先不要放大','请描述图片','写一个图片放大程序','这张图片清晰吗？'])assert.notEqual(imageIntent(text),'run')
  const t={messages:[{id:'a',role:'user',images:[{}]},{id:'b',role:'user',images:[{},{}]},{role:'assistant',content:'ok'}]}
  const source=imageSource(t)
  assert.match(imageInstruction(source),/upscale/)
  assert.deepEqual(imagePlan(source,'请放大第二张图到八倍'),{index:1,sourceId:'b',algorithm:'detail',scale:8})
  assert.equal(imagePlan(source,'用原网站算法高清化').algorithm,'best')
  assert.equal(imagePlan(source,'原站快速模式').algorithm,'fast')
  assert.equal(imagePlan(source,'让照片更清晰').scale,2)
  assert.equal(imagePlan(source,'请处理',{scale:4,image:2}).index,1)
  assert.equal(imageSource({messages:[]}),null)
  assert.throws(()=>imagePlan(source,'请处理第六张'),/序号/)
  for(let n=2;n<=8;n++)for(const text of [n+' 倍',n+'x',n+'×','×'+n,'x'+n])assert.equal(readScale(text),n)
  for(const text of ['9倍','16x','0倍','1.5倍'])assert.throws(()=>readScale(text),/2 到 8/)
})
test('高清化任务等待实际图像完成，失败和取消会结束等待',async()=>{
  const controller=new AbortController()
  let job
  const start=()=>requestImage({sourceId:'a',index:0,scale:2},controller.signal,event=>{job=event.imageJob})
  const success=start()
  const result={id:'image',width:128,height:256}
  assert.equal(finishImage({id:'other',result}),false)
  assert.equal(finishImage({id:job.id,result}),true)
  assert.deepEqual(await success,result)
  assert.equal(finishImage({id:job.id,result}),false)
  const failure=start()
  finishImage({id:job.id,error:'尺寸过大'})
  await assert.rejects(failure,/尺寸过大/)
  const cancel=start()
  controller.abort()
  await assert.rejects(cancel,/停止/)
  assert.equal(finishImage({id:job.id,result}),false)
})
