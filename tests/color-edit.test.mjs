import test from 'node:test'
import assert from 'node:assert/strict'
import {colorRequest,recolor,recolorSelection,targetedColor} from '../lib/color-edit.mjs'

const reference={description:'清晨湖边的橙色帐篷',width:2048,height:1152}
const request=(description,ref=reference)=>colorRequest(ref,{description,outputWidth:2048,outputHeight:1152})

test('只有明确的同尺寸换色可走局部处理',()=>{
  assert.deepEqual(request('把刚才那张图里的帐篷改成蓝色，雪山、湖泊和构图保持不变'),{from:28,to:218,name:'blue'})
  assert.equal(request('改成蓝色',{...reference,width:1024}),null)
  assert.equal(request('把天空改成蓝色'),null)
  assert.equal(request('把帐篷改成蓝色，再加一只猫'),null)
  assert.equal(request('改成蓝色',{...reference,description:'红色和橙色帐篷'}),null)
  assert.equal(request('换成黑色',{...reference,description:'帐篷'}),null)
})

function sample(){
  const width=100,height=40,data=new Uint8ClampedArray(width*height*4)
  for(let i=0;i<width*height;i++){
    const x=i%width
    data.set(x<25?[255,120,20,255]:x<30?[240,240,240,255]:[85,45,18,255],4*i)
  }
  return {width,height,data}
}
test('换色优先选取鲜明色块，保留同色暗影背景以及透明度',()=>{
  const image=sample(),original=image.data.slice()
  assert.ok(recolor(image,request('把帐篷改成蓝色')))
  assert.ok(image.data[2]>image.data[0])
  for(let i=0;i<image.width*image.height;i++){
    assert.equal(image.data[i*4+3],255)
    if(i%image.width>=25)assert.deepEqual(image.data.subarray(i*4,i*4+4),original.subarray(i*4,i*4+4))
  }
  assert.ok(recolor(image,request('再换成绿色',{...reference,description:'把帐篷改成蓝色'})))
  assert.ok(image.data[1]>image.data[2])
})
test('没有可靠匹配或多块等大同色物体时，保持输入原样交给图生图',()=>{
  const image=sample(),replace=request('把帐篷改成蓝色')
  assert.equal(recolor(image,{...replace,from:110}),false)
  for(let y=0;y<40;y++)image.data.copyWithin((y*100+75)*4,y*400,y*400+100)
  const original=image.data.slice()
  assert.equal(recolor(image,replace),false)
  assert.deepEqual(image.data,original)
})

test('附件中的对象按局部像素换色，框外同色区域不被连带修改',()=>{
  const edit=targetedColor('把刚才图片里的帐篷改成蓝色，保留背景')
  assert.equal(edit.subject,'帐篷')
  assert.equal(targetedColor('改成蓝色'),undefined)
  assert.equal(targetedColor('改成蓝色',true).name,'blue')
  assert.equal(targetedColor('把湖面改成蓝色，再加一只船'),undefined)
  const image=sample()
  assert.equal(recolorSelection(image,{x:.05,y:.1,w:.1,h:.6},edit),true)
  const rgb=(x,y)=>image.data.slice((y*image.width+x)*4,(y*image.width+x)*4+3)
  assert.ok(rgb(10,10)[2]>rgb(10,10)[0])
  assert.deepEqual(Array.from(rgb(16,10)),[255,120,20])
})
