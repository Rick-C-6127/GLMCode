import test from 'node:test'
import assert from 'node:assert/strict'
import {drawingPlan,drawingRoute,lastDrawing,referenceIntent,referencePlan} from '../lib/drawing.mjs'

const picture={kind:'generation',model:'Animagine XL 4.0',prompt:'a silver fox in a yellow scarf by a river',
  negativePrompt:'text, letters, people, low quality, blurry, watermark, distorted, jpeg artifacts, lowres, bad anatomy, bad hands, extra fingers, missing fingers, low score, signature',
  width:2048,height:1152,seed:8008,id:'new'}

test('中间有问答、放大、失败记录时只取同会话上一次成功生成的图片',()=>{
  const messages=[
    {role:'assistant',image:{...picture,id:'older'}},
    {role:'assistant',image:picture},
    {role:'user',content:'为什么是黄色？'},
    {role:'assistant',content:'因为围巾是黄色的。'},
    {role:'assistant',image:{id:'scale',scale:2}},
    {role:'assistant',error:'图片未完成',image:{...picture,id:'failed'}},
    {role:'user',content:'改成红色'}
  ]
  assert.equal(lastDrawing({messages}),picture)
  assert.equal(lastDrawing({messages:messages.slice(2)}),null)
  assert.equal(lastDrawing({messages:[]}),null)
  assert.equal(drawingRoute('改成红色',{previous:true,attachment:true}),'chat')
  assert.equal(drawingRoute('把刚才生成的图片改成红色',{previous:true,attachment:true}),'revise')
})

test('省略图片名称、自然语言改图、改画幅、增删主体和中英追问',()=>{
  const edits=[
    '上张图片里的围巾改成蓝色','小猫眼睛换成绿色，其他保持不变','把文字去掉','那张图加一颗星星','再亮一点',
    '暖一点','蓝色','亮一些','换季节','冬天','改成横图','来个竖版','16:9','画幅改成 4:3','比例 3:2',
    '沿用刚才的构图，加一只猫','再来一张','换个背景','去掉背景里的路人','把行人去掉','把这张图裁成正方形',
    '刚刚那张不要字了','换成水墨风','帮我修改一下这张图','不要改变人物，背景换成白色','衣服变绿色',
    '不动背景，人物居中','可以把图片里的花换成红色吗？','把它变成横版','请参考这张图，重绘成水彩',
    '不要修改主体，把背景改成深蓝色','换背景','把这张图的标题去掉','将横版改成竖版','把16:9改成4:3',
    'Can you make it a little brighter?','Add a cat to the left','Change her eyes to blue',
    'Use the same image but make it dusk.','edit the last image','Winter','another version','make the sky blue'
  ]
  for(const prompt of edits){
    assert.equal(drawingRoute(prompt,{previous:true}),'revise',prompt)
    assert.notEqual(drawingRoute(prompt),'revise',prompt)
  }
})

test('明确要求另画新图不会继承原图',()=>{
  for(const prompt of [
    '/draw 一个新角色','重新生成一张新的图片','另画一张沙漠风景','从头画一张新的海报',
    '不要参考上一张，重新画一只熊猫','请画一幅全新的风景图','帮我生成一张秋天的风景照',
    '请画一张穿上红色连衣裙的女孩','生成一张戴着围巾的猫，不要文字','draw a new picture of a frog'
  ])assert.equal(drawingRoute(prompt,{previous:true}),'draw',prompt)
})

test('讲解、看图、高清化和文本或程序修改都不重绘',()=>{
  for(const prompt of [
    '这张图是什么颜色？','这张照片有几只猫？','看看刚刚生成的图片','上张图好看吗','图片中有几个人？',
    '把这张图片放大两倍','帮我做成高清版','把图片变清晰','帮我让图清晰','增强细节','把它变成8倍高清图',
    '这张图要怎么改成冬天？','不要修改图片','请不要生成图片，告诉我怎么换背景','把上一段改成英文',
    '改成 markdown','换个话题','再加 2','加个定时任务','加一段 Python 代码','帮我在 app.js 里添加一个按钮',
    '帮我写生成图片的提示词','加油','你觉得改成红色怎么样','有没有必要换成竖图','如何更换成冬季',
    'how to change the image?','what is in this picture?'
  ])assert.equal(drawingRoute(prompt,{previous:true}),'chat',prompt)
})

test('改色仅给 2B 正向旧图说明和当前要求，不传旧排除项、文件和图片字节',async()=>{
  const previous={...picture,negativePrompt:'secret-exclusion, '+picture.negativePrompt,inline:'very-private-image-data'}
  const seen=[]
  const plan=await drawingPlan('把图里狐狸的围巾改成蓝色，其他都不变',{
    previous,planner:async({messages})=>{
      seen.push(messages.at(-1).content)
      return 'a silver fox in a blue scarf by a river'
    }
  })
  assert.equal(seen.length,1)
  assert.match(seen[0],/Original: a silver fox/)
  assert.match(seen[0],/Change: .*蓝色/)
  assert.doesNotMatch(seen[0],/secret-exclusion|very-private-image-data|watermark/)
  assert.equal(plan.prompt,'a silver fox in a blue scarf by a river')
  assert.equal(plan.negativePrompt,previous.negativePrompt)
  assert.equal(plan.seed,picture.seed)
  assert.deepEqual([plan.outputWidth,plan.outputHeight],[2048,1152])
  assert.ok(plan.strength>=.4&&plan.strength<=.55)
})

test('移除元素时用正向终稿改图，下一轮明确恢复元素后解除对应排除项',async()=>{
  const seen=[]
  const revision=await drawingPlan('把图片中的文字去掉，加一个人',{
    previous:picture,planner:async({messages})=>{
      seen.push(messages[0].content)
      return 'a person holding a silver fox next to a river'
    }
  })
  assert.match(seen.at(-1),/Remove: text, letters/)
  assert.match(revision.negativePrompt,/text, letters/)
  assert.doesNotMatch(revision.negativePrompt,/people/)
  const again=await drawingPlan('Add text to the poster',{previous:revision,planner:async()=> 'a fox and a poster with red lettering'})
  assert.doesNotMatch(again.negativePrompt,/text|letters|people/)
  assert.equal((again.negativePrompt.match(/watermark/g)||[]).length,1)
})

test('模型误抄了要求去掉的配饰时，过滤新图正向描述中的配饰',async()=>{
  const old='A white rabbit with a red scarf sits next to a tiny wooden house in a summer garden.'
  const next=await drawingPlan('把围巾去掉，保持夏日花园。',{
    previous:{...picture,prompt:old},planner:async({messages})=>{
      assert.doesNotMatch(messages[0].content.split('Change:')[0],/scarf/)
      return old
    }
  })
  assert.equal(next.prompt,'A white rabbit sits next to a tiny wooden house in a summer garden.')
  assert.match(next.negativePrompt,/\bscarf\b/)
  assert.doesNotMatch(next.negativePrompt,/garden|rabbit|wooden/)
})

test('变更比例、轻微修改、风格变换和变体选用不同强度和种子策略',async()=>{
  const plan=text=>drawingPlan(text,{previous:picture,planner:async()=>picture.prompt})
  const small=await plan('稍微亮一点'),style=await plan('换成水墨风格'),tall=await plan('改成9:16')
  assert.ok(.4<=small.strength&&small.strength<style.strength&&style.strength<=.8)
  assert.equal(small.seed,picture.seed)
  assert.deepEqual([tall.outputWidth,tall.outputHeight],[1152,2048])
  assert.equal((await plan('把16:9改成4:3')).outputHeight,1536)
  assert.equal((await plan('把原本的竖版改成横版')).aspect,'landscape')
  assert.equal((await plan('改成手机壁纸')).outputWidth,1152)
  assert.equal(tall.seed,undefined)
  assert.equal((await plan('再来一张')).seed,undefined)
  assert.equal((await plan('改成正方形，保持种子')).seed,picture.seed)
  const fresh=await drawingPlan('landscape of a river')
  assert.equal(fresh.seed,undefined)
  assert.equal(fresh.strength,undefined)
})

const lake={...picture,prompt:'A red tent beside a blue lake with snowy mountains.',negativePrompt:'boats, text, letters, low quality, blurry, watermark, distorted, jpeg artifacts'}
const localPlan=(text,planner=async()=> 'A blue lake with snowy mountains.')=>drawingPlan(text,{previous:lake,planner})

test('单一局部操作提供物品、英文词组与位置，保留子句不并入排除项',async()=>{
  for(const [text,action,subject,english,location] of [
    ['去掉刚才图里的帐篷并保留雪山湖面','remove','帐篷','tent',''],
    ['在湖面上添加一条红色小船','add','红色小船','small red boat','湖面'],
    ['右上角加一只飞鸟','add','飞鸟','flying bird','右上角'],
    ['去掉帐篷','remove','帐篷','tent',''],
    ['树旁再放一只猫','add','猫','cat','树旁'],
    ['把一只猫放在树旁','add','猫','cat','树旁'],
    ['清除上一张图中右下角的那顶帐篷','remove','帐篷','tent','右下角'],
    ['把右下角的蓝色帐篷移除，其他保持不变','remove','蓝色帐篷','blue tent','右下角'],
    ['保留雪山和湖面，只去掉帐篷','remove','帐篷','tent',''],
    ['在原图左侧放置一顶橙色帐篷','add','橙色帐篷','orange tent','左侧'],
    ['Please remove the tent from the previous image and keep the lake and mountains unchanged.','remove','tent','tent',''],
    ['Remove the red tent on the left.','remove','red tent','red tent','left'],
    ['Add a small red boat on the lake.','add','small red boat','small red boat','lake'],
    ['Put a cat next to the tree.','add','cat','cat','next to the tree'],
    ['Place a flying bird in the upper right corner.','add','flying bird','flying bird','upper right corner'],
    ['In the upper right corner, add a bird.','add','bird','bird','upper right corner'],
    ['Erase the tent in the foreground.','remove','tent','tent','foreground']
  ]){
    assert.equal(drawingRoute(text,{previous:true}),'revise',text)
    const plan=await localPlan(text)
    assert.deepEqual(plan.localEdit,{action,subject,english,location},text)
    assert.equal(plan.seed,lake.seed)
    assert.deepEqual([plan.outputWidth,plan.outputHeight],[lake.width,lake.height])
    assert.doesNotMatch(plan.negativePrompt,/lake|mountain|snow|preserve|keep|unchanged/)
    if(action==='remove')assert.match(plan.negativePrompt,/tent/)
    if(english.endsWith('boat')){
      assert.doesNotMatch(plan.negativePrompt,/boats?/)
      assert.match(plan.prompt,/boat/)
    }
  }
})

test('口语化消除命令正确识别前置、后置宾语，去掉画面指代和动词补语',async()=>{
  for(const [text,subject,english] of [
    ['帮我把画中的鸟消除掉','鸟','bird'],['人物消除','人物','person'],
    ['把图里的路人消除掉','路人','pedestrian'],['消去图中的小鸟','小鸟','small bird'],
    ['擦除掉画里的帐篷','帐篷','tent'],['把画中的小鸟擦除掉','小鸟','small bird'],['删去帐篷','帐篷','tent']
  ]){
    assert.equal(referenceIntent(text),'revise',text)
    const plan=await localPlan(text)
    assert.deepEqual(plan.localEdit,{action:'remove',subject,english,location:''},text)
    assert.ok(plan.negativePrompt.split(', ').includes(english),text)
  }
  const add='在图中的湖面加上一只小船'
  assert.equal(referenceIntent(add),'revise')
  assert.deepEqual((await localPlan(add)).localEdit,{action:'add',subject:'小船',english:'small boat',location:'湖面'})
})

test('仅将少见物体词组交给本地小模型翻译，定位词与地点单独保留',async()=>{
  const calls=[]
  const result=await localPlan('在树下添加一辆复古自行车，保留湖面和雪山',async({messages})=>{
    const text=messages.at(-1).content
    calls.push(text)
    return text.includes('Original:')?'A vintage bicycle under a tree.':'a vintage bicycle'
  })
  assert.equal(calls.length,2)
  assert.match(calls[0],/复古自行车/)
  assert.doesNotMatch(calls[0],/湖面|雪山|树下/)
  assert.deepEqual(result.localEdit,{action:'add',subject:'复古自行车',english:'vintage bicycle',location:'树下'})
})

test('全图修改、画幅、组合动作、多个主体和否定命令不会套用单一局部蒙版',async()=>{
  for(const text of [
    '增加光线','加上一点薄雾','去掉雪花','加个滤镜','把画面改成春天','改成16:9','改为水彩风格',
    '去掉帐篷并改成冬天','添加一只小猫，再加一只狗','在湖面加一条船和一只鸭子','在左上角加两只鸟',
    '增加一台自行车和一只猫','不要添加一只猫','去掉帐篷和汽车','去掉文字，加个人','加一只猫，横版 16:9',
    'remove the tent and add a dog','add light','add two tents to the left','remove all boats','add birds',
    'erase the tent and change to winter','remove the tent and the boat','add a boat, crop to 1:1'
  ])assert.equal((await localPlan(text)).localEdit,undefined,text)
  const newArt=await drawingPlan('add a boat to the river',{planner:async()=> 'landscape'})
  assert.equal(newArt.localEdit,undefined)
})

test('上传或历史图片可作为画风、构图参考或直接编辑，问答与独立绘图保持原路由',()=>{
  const examples={
    style:['模仿这张图的画风，画一只蓝色小鸟','用这个画风画一只猫','照着这张图的画风来一张秋天的森林',
      '画一只猫，参考刚才这张图的画风','沿用这个画风，换成一只狐狸','参考画风，不要照搬内容，画一座灯塔',
      '根据这张图的画风生成一只狐狸','请把我上传的图作为画风参考，画一座桥','把这张图片的画风迁移到一只狐狸上',
      'Use the style of the attached photo to draw a rabbit','Draw a fox in the style of this image','Same style, but a fox'],
    reference:['参考这张图生成一张类似的','参照构图画一张风景图','按照图片生成一张新图','再来一张差不多的',
      '图生图','用参考图的构图画一张新的，16:9','参考这张图的风格和构图生成一个角色',
      'Generate a variation of this photo','Draw a new picture based on the reference image'],
    revise:['把这张图的天空改成蓝色','把这张图的风格换成油画','参考这个图，去掉里面的帐篷','改成纵版',
      '在上传的图里加一只小猫','保持原来的画风，只去掉图中的帐篷','把图里的猫换成一只狗，保持画风',
      'Edit the uploaded image','Make the scarf blue','Render this photo as a watercolor illustration']
  }
  for(const [intent,texts] of Object.entries(examples))
    for(const text of texts)assert.equal(referenceIntent(text),intent,text)
  for(const text of [
    '帮我分析图片的构图','帮我生成这张图的提示词','这张图是什么画风','能否模仿这张图片的风格？',
    '请对上传图进行 8 倍高清化','把原图变清晰','别参考原图，直接生成一张熊猫图','再画一张新的风景图',
    '参考这张图生成一个故事','按这个图改网页','把上一段话改成中文','/upscale 4','/help',
    '用水彩风格画一只猫','帮我画张像素风格的头像','draw a fox in a sitting pose','create an image in a comic style',
    'What is the style of this image?','Do not use the reference. Create a new poster.',
    'How do I make a similar image?','make the image sharper','Create an image of a wolf'
  ])assert.equal(referenceIntent(text),null,text)
})

test('画风模仿只带入英文画风和新主体，用户画幅优先，不复用旧图片、排除项或随机种子',async()=>{
  const previous={...picture,inline:'private-png-data'}
  const caption='Visual style: fine ink outlines, muted pastel colors'
  const seen=[]
  const planner=async({messages})=>{seen.push(messages[0].content);return 'a small blue bird'}
  const text='模仿这张图的画风和配色，画一只蓝色小鸟，不要字，9:16'
  const plan=await referencePlan(text,{previous,caption,planner,settings:{requestAspect:'square'}})
  assert.equal(plan.prompt,'a small blue bird, fine ink outlines, muted pastel colors')
  assert.equal(plan.description,text)
  assert.match(plan.negativePrompt,/\btext\b/)
  assert.doesNotMatch(plan.negativePrompt,/people/)
  assert.deepEqual([plan.outputWidth,plan.outputHeight],[1152,2048])
  for(const key of ['strength','seed','localEdit'])assert.equal(plan[key],undefined)
  assert.equal(seen.length,1)
  assert.match(seen[0],/蓝色小鸟/)
  assert.doesNotMatch(seen[0],/模仿|画风|配色|fox|scarf|people|private-png-data/)
  const english=await referencePlan('Use this image as a style reference to draw a lighthouse',{previous,caption,planner})
  assert.equal(english.prompt,'a lighthouse, fine ink outlines, muted pastel colors')
  assert.equal(seen.length,1)
})

test('参考构图走轻度图生图，上传图片说明优先，参考图仅继承比例',async()=>{
  const previous={...picture,aspect:'landscape',inline:'private-png'}
  const seen=[]
  const planner=async({messages})=>{seen.push(messages[0].content);return 'a deer standing by a green pond, close-up'}
  const plan=await referencePlan('参考这张图的构图，主角换成一只鹿，生成一张类似的',{
    previous,caption:'A rabbit by a green pond, close-up.',planner
  })
  assert.equal(seen.length,1)
  assert.match(seen[0],/Original: A rabbit by a green pond/)
  assert.match(seen[0],/Change: .*一只鹿/)
  assert.doesNotMatch(seen[0],/fox|scarf|private-png/)
  assert.equal(plan.seed,undefined)
  assert.equal(plan.localEdit,undefined)
  assert.doesNotMatch(plan.negativePrompt,/people/)
  assert.ok(plan.strength>=.4&&plan.strength<=.6)
  assert.deepEqual([plan.outputWidth,plan.outputHeight],[2048,1152])
  const square=await referencePlan('按照原图生成一张新图',{previous,planner,settings:{requestAspect:'square'}})
  assert.equal(square.aspect,'square')
  assert.match(seen.at(-1),/Original: a silver fox/)
})

test('上传图片的局部编辑保留原始画幅，解析失败时不得将原主体当画风或启动绘图',async()=>{
  const previous={...lake,aspect:'landscape'}
  const planner=async()=> 'A silver lake with snowy mountains.'
  const edit=await referencePlan('去掉帐篷',{previous,planner})
  assert.deepEqual(edit.localEdit,{action:'remove',subject:'帐篷',english:'tent',location:''})
  assert.equal(edit.seed,lake.seed)
  assert.match(edit.negativePrompt,/tent/)
  assert.deepEqual([edit.outputWidth,edit.outputHeight],[2048,1152])
  const unused=async()=>assert.fail('不应调用子模型')
  await assert.rejects(referencePlan('参考画风画一盏灯',{previous,planner:unused}),/识别参考图的画风/)
  await assert.rejects(referencePlan('图生图',{planner:unused}),/识别参考图的内容/)
  await assert.rejects(referencePlan('模仿这张图的画风',{caption:'ink lines',planner:unused}),/补充/)
  assert.equal(await referencePlan('这张图里有什么？',{previous,planner:unused}),null)
})
