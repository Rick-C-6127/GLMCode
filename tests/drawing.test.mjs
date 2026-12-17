import test from 'node:test'
import assert from 'node:assert/strict'
import {drawingRoute,drawingPlan,dimensions} from '../lib/drawing.mjs'
import {imageIntent} from '../lib/image-tools.mjs'

test('询问和文本任务不会因涉及图片或上一轮生图而重画',()=>{
  for(const s of ['帮我分析这张图片','这张图画了什么？','帮我生成一段 Python 代码','帮我生成一个笑话','帮我生成图片的提示词','给我生成一篇小说','如何生成海报？','这张照片有几只猫？','帮我生成一张表格','不要画图，只写描述'])
    assert.equal(drawingRoute(s,{previous:true}),'chat',s)
  assert.equal(imageIntent('请解释高清是什么意思'),'skip')
})
test('确定、含糊和追问分别交给工具、模型和原图描述',()=>{
  for(const s of ['帮我生成一张小说封面','给我画一只熊猫','/draw a dog','帮我生成一张图片，画面中不要有文字标题'])
    assert.equal(drawingRoute(s),'draw',s)
  assert.equal(drawingRoute('帮我生成“春日湖边的小狐狸”'),'classify')
  assert.equal(drawingRoute('想象一下月光下的森林'),'offer')
  assert.equal(drawingRoute('改成下雪的冬天',{previous:true}),'revise')
  assert.equal(imageIntent('帮我把这张图变清晰，放大两倍'),'run')
})
test('续画默认保留排除项，明确要求加上文字时恢复文字',async()=>{
  const planner=async()=> 'a cabin in the snow'
  const previous=await drawingPlan('帮我生成一张竖版雪地小屋，不要加文字',{planner})
  const next=await drawingPlan('改成夜晚',{planner,previous})
  assert.equal(next.negativePrompt,previous.negativePrompt)
  assert.match(next.negativePrompt,/text, letters/)
  const changed=await drawingPlan('加上文字',{planner,previous})
  assert.doesNotMatch(changed.negativePrompt,/text|letters/)
  assert.equal(changed.aspect,'portrait')
})

test('明确给定比例优先，未指定时按主体或模型自行构图',async()=>{
  for(const [text,w,h] of [['手机壁纸，16:9',2048,1152],['3：4',1536,2048],['9比16',1152,2048],['1:1',2048,2048],['横版，3:2',2048,1365]]){
    const d=dimensions(text,'square')
    assert.equal(Math.max(d.width,d.height),1024)
    assert.deepEqual([d.outputWidth,d.outputHeight],[w,h])
  }
  const planner=async()=> 'LANDSCAPE'
  const wide=await drawingPlan('a river',{planner,settings:{imageAspect:'portrait'}})
  assert.equal(wide.aspect,'landscape')
  const tall=await drawingPlan('book cover',{planner})
  assert.equal(tall.aspect,'portrait')
  const square=await drawingPlan('a logo',{planner})
  assert.equal(square.aspect,'square')
  const follow=await drawingPlan('改成下雪',{previous:{...wide,width:2048,height:1152},planner})
  assert.equal(follow.outputHeight,1152)
})

test('旧图库图片保留原构图和明确排除项，改图始终由当前模型执行',async()=>{
  for(const model of ['RealVisXL 5 Lightning','DreamShaper 8']){
    const previous={width:2048,height:1152,seed:456,model,prompt:'an old tree',negativePrompt:'cars'}
    const plan=await drawingPlan('改为秋天',{previous,settings:{imageModel:'realvis',xlSteps:4},planner:async()=> 'an old tree in autumn'})
    assert.equal(plan.model,'Animagine XL 4.0')
    assert.equal(plan.steps,28)
    assert.equal(plan.seed,undefined)
    assert.deepEqual([plan.width,plan.height],[1024,576])
    assert.match(plan.negativePrompt,/cars/)
  }
})
