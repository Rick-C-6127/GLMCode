import test from 'node:test'
import assert from 'node:assert/strict'
import { validBox, readBox, chooseDrawing, patchJob } from '../lib/region.mjs'
import { artSource,selectedRemoval } from '../lib/art-source.mjs'

test('明确框选擦除可以跳过定位，添加和替换不可误走擦除',()=>{
  const mask={box:{x:.12,y:.16,w:.2,h:.3}}
  const reference={width:2048,height:1152}
  for(const text of ['擦掉这里','删除','把图里的车去掉','消除选中区域']){
    assert.equal(selectedRemoval(mask,text,reference,{}).localEdit.action,'remove')
    assert.equal(selectedRemoval({},text,reference,{}),undefined)
  }
  for(const text of ['不要去掉这辆车','替换成松树','在湖面添加一只船','把灯塔改成红色'])
    assert.equal(selectedRemoval(mask,text,reference,{}),undefined)
})
import { encode, decode } from '../lib/art-png.mjs'

const box={x:.25,y:.25,w:.5,h:.5}
const signal=()=>new AbortController().signal

test('手动框选只接受范围内的有限数值，并限制最小边长和最大面积',()=>{
  assert.ok(validBox(box))
  assert.ok(validBox({x:0,y:0,w:1,h:.8}))
  assert.ok(validBox({x:.98,y:.98,w:.02,h:.02}))
  for(const candidate of [null,undefined,{},[],{...box,x:'0.1'},{...box,y:NaN},
    {...box,w:Infinity},{...box,h:-.1},{...box,x:-.01},{...box,y:-.01},
    {...box,w:.019},{...box,h:.019},{...box,x:.51},{...box,y:.51},{x:0,y:0,w:.9,h:.9}])
    assert.equal(validBox(candidate),false,JSON.stringify(candidate))
})

function closeBox(actual,expected){
  assert.ok(validBox(actual))
  for(const key of ['x','y','w','h'])assert.ok(Math.abs(actual[key]-expected[key])<1e-9,key+' = '+actual[key])
}
test('视觉框从千分坐标换算，擦除留出更多边距，触边时裁到画幅内',()=>{
  const text='模型结果\n{"bbox_2d": [100,300,500,500]}'
  closeBox(readBox(text,'remove'),{x:.062,y:.281,w:.476,h:.238})
  closeBox(readBox(text,'add'),{x:.084,y:.291,w:.432,h:.218})
  closeBox(readBox('{"bbox_2d":[0,0,100,150]}','add'),{x:0,y:0,w:.109,h:.159})
  closeBox(readBox('{"bbox_2d":[900,850,1000,1000]}','add'),{x:.891,y:.841,w:.109,h:.159})
  const large='{"bbox_2d":[200,200,800,800]}'
  assert.ok(validBox(readBox(large,'remove')))
  assert.equal(readBox(large,'add'),null)
})
test('缺失、格式错误、顺序颠倒、面积过大和过小的模型框不参与修图',()=>{
  for(const coords of [null,[],[1,2,3],[0,0,1,2,3],[1,'2',100,200],[.5,0,300,250],
    [-1,0,300,250],[5,30,1001,400],[200,300,500,300],[700,0,200,300],
    [100,100,110,400],[100,100,500,105],[0,0,1000,1000]])
    assert.equal(readBox(JSON.stringify({bbox_2d:coords}),'remove'),null)
  for(const text of ['','null','{"box":[10,20,30,40]}','{"bbox_2d":[0,0,400,???]}'])
    assert.equal(readBox(text,'add'),null)
})

const generated=(id,extra={})=>({role:'assistant',image:{kind:'generation',id},...extra})
const attachment=name=>({name,url:'data:image/png;base64,AA=='})
test('选区只绑定本对话中成功生成的指定图片，即使后续已有更新的图片',()=>{
  const first=generated('first')
  const thread={messages:[first,generated('second'),generated('failed',{error:'失败'}),
    generated('cancelled',{cancelled:true}),generated('canceled',{canceled:true}),
    generated('fake',{role:'user'}),{role:'assistant',image:{id:'enhanced'}}]}
  assert.equal(chooseDrawing(thread,{id:'first',box}),first.image)
  assert.deepEqual(artSource(thread,'替换这一块',[],{id:'first',box}),{intent:'revise',item:first.image,box})
  for(const id of ['unrelated','failed','cancelled','canceled','fake','enhanced'])
    assert.throws(()=>chooseDrawing(thread,{id,box}),/当前对话/)
  for(const selection of [null,{id:'first'},{id:1,box},{id:'first',box:{...box,h:0}}])
    assert.throws(()=>chooseDrawing(thread,selection),/框选/)
})

test('上传图选区按消息和下标取回原图，拒绝无效选区和伪造来源',()=>{
  const images=[attachment('a'),attachment('b')]
  const t={messages:[{role:'user',id:'q',images},{role:'assistant',id:'a',images}]}
  const selection={messageId:'q',index:1,box}
  assert.deepEqual(artSource(t,'局部编辑',[],selection),{intent:'revise',file:images[1],index:-1,box})
  for(const invalid of [{messageId:'elsewhere'},{messageId:'a'},{index:2},{index:-1},{index:'1'},{box:{...box,w:0}}])
    assert.throws(()=>artSource(t,'局部编辑',[],{...selection,...invalid}),/重新选择/)
})

test('参考图优先使用本轮附件，指定上传图时跳过后来生成的图，普通提问不触发编辑',()=>{
  const older=[attachment('a'),attachment('b')],fresh=[attachment('c'),attachment('d')]
  const last=generated('last')
  const t={messages:[{role:'user',images:older},last,generated('bad',{error:'失败'}),{role:'user'}]}
  const style='参考这张图的画风，画一只白兔'
  assert.deepEqual(artSource(t,style,[]),{intent:'style',item:last.image})
  assert.deepEqual(artSource(t,'参考我上传的第二张图的画风，画一只白兔',[]),
    {intent:'style',file:older[1],index:-1})
  assert.deepEqual(artSource(t,'参考第2张图的画风，画一只白兔',fresh),
    {intent:'style',file:fresh[1],index:1})
  assert.throws(()=>artSource(t,'参考第三张图的画风，画一只白兔',fresh),/图片序号/)
  assert.equal(artSource(t,'这张图是什么画风？',fresh),null)
  assert.equal(artSource({messages:[{role:'user'}]},style,[]),null)
})

// Synthetic opaque RGB images. Only the worker's pure PNG and blend paths
// run here. No model weights, network requests or persistent files are used.
function png(w,h,at){
  const data=new Uint8ClampedArray(w*h*4)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++)data.set([...at(x,y),255],4*(y*w+x))
  return encode({width:w,height:h,data},w,h)
}
function pixel(image,x,y){
  const offset=4*(y*image.width+x)
  return Array.from(image.data.subarray(offset,offset+4))
}
const bytes=png(96,64,(x,y)=>[0,(x*7+y*3)%256,(x+y*11)%256])
const rendered=png(32,32,()=>[240,10,15])
const merge={action:'merge',bytes,box,rendered}

test('局部合成在选区内改变像素，四周逐渐羽化，框外每个像素完全保持原样',async()=>{
  const before=decode(bytes)
  const result=await patchJob(merge,signal())
  const after=decode(Buffer.from(result.bytes))
  assert.deepEqual([after.width,after.height],[96,64])
  let outside=0
  for(let y=0;y<64;y++)for(let x=0;x<96;x++){
    if(x>=24&&x<72&&y>=16&&y<48)continue
    assert.deepEqual(pixel(after,x,y),pixel(before,x,y),'原图边界外 '+x+','+y)
    outside++
  }
  assert.equal(outside,96*64-48*32)
  assert.deepEqual(pixel(after,48,32),[240,10,15,255])
  for(const [x,y,dx,dy] of [[24,32,1,0],[71,32,-1,0],[48,16,0,1],[48,47,0,-1]]){
    const edge=pixel(after,x,y)[0],inner=pixel(after,x+2*dx,y+2*dy)[0]
    assert.ok(0<edge&&edge<inner&&inner<240,'羽化边缘 '+x+','+y)
  }
})
test('选区贴合画布时不在外沿留下原图色边，非法选区被拒绝',async()=>{
  const result=await patchJob({...merge,box:{...box,x:0,y:0}},signal())
  const image=decode(Buffer.from(result.bytes))
  assert.deepEqual(pixel(image,0,0),[240,10,15,255])
  assert.deepEqual(pixel(image,48,0),pixel(decode(bytes),48,0))
  await assert.rejects(patchJob({...merge,box:{...box,x:-1}},signal()),/选区无效/)
})
test('准备局部重绘时生成与参考图同尺寸的黑白遮罩',async()=>{
  const result=await patchJob({action:'prepare',bytes,box,side:48},signal())
  const input=decode(Buffer.from(result.input)),mask=decode(Buffer.from(result.mask))
  assert.deepEqual([input.width,input.height,mask.width,mask.height],[48,48,48,48])
  for(let y=0;y<48;y++)for(let x=0;x<48;x++){
    const v=x>=12&&x<36&&y>=12&&y<36?255:0
    assert.deepEqual(pixel(mask,x,y),[v,v,v,255])
  }
})
test('局部编辑在创建前或运行中取消时均抛出中止原因',async()=>{
  const stopped=new AbortController()
  stopped.abort()
  assert.throws(()=>patchJob(merge,stopped.signal),{name:'AbortError'})
  const controller=new AbortController()
  const pending=patchJob(merge,controller.signal)
  controller.abort()
  await assert.rejects(pending,{name:'AbortError'})
})
