import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {runInNewContext} from 'node:vm'

test('点阵游戏从等待进入移动，可以吃到食物、转弯和暂停',async()=>{
  let Wait
  // HTMLElement.dir is a reflected string, not a place to store a vector.
  const html=class {
    set dir(s){this.textDirection=String(s)}
    get dir(){return this.textDirection}
  }
  runInNewContext(await readFile(new URL('../web/art-wait.mjs',import.meta.url),'utf8'),{
    HTMLElement:html,customElements:{define:(_,k)=>{Wait=k}},performance:{now:()=>0}
  })
  const el=new Wait()
  Object.assign(el,{board:{focus(){},setAttribute(){}},dataset:{},grid:true,cols:39,rows:27,reduce:true,paint(){}})
  el.state('loading')
  el.enter()
  assert.equal(el.mode,'ready')
  el.turn([1,0])
  for(let k=0;k<5;k++)el.tick()
  assert.equal(el.mode,'play')
  assert.equal(el.body.length,8)
  assert.equal(el.score,undefined)
  assert.ok(el.body.flat().every(Number.isFinite))
  el.turn([-1,0])
  assert.equal(el.upcoming.length,0)
  el.turn([0,-1])
  el.tick()
  assert.equal(el.body[0][1],12)
  el.pause()
  assert.equal(el.mode,'paused')
})

test('入场时蛇和食物从同一中心逐渐显现，游戏不渲染提示或分数',async()=>{
  let Wait
  const source=await readFile(new URL('../web/art-wait.mjs',import.meta.url),'utf8')
  assert.doesNotMatch(source,/aw-(?:hint|score)/)
  runInNewContext(source,{
    HTMLElement:class {},customElements:{define:(_,k)=>{Wait=k}},performance:{now:()=>0},
    document:{documentElement:{dataset:{}}}
  })
  const el=new Wait(),circles=[]
  Object.assign(el,{board:{focus(){},setAttribute(){}},dataset:{},grid:true,cols:19,rows:19,w:178,h:178,
    step:9,reduce:false,waves(){},ctx:{clearRect(){},fill(){},beginPath(){},moveTo(){},lineTo(){},
      stroke(){},arc(x,y,r){circles.push([x,y,r])}}})
  el.state('loading')
  el.enter()
  assert.ok(circles.length>=9&&circles.slice(0,9).every(([x,y])=>x===89&&y===89))
  circles.length=0
  el.paint(220)
  assert.equal(circles[0][0],89+5*9/2)
  assert.equal(circles[8][1],89-3*9/2)
  circles.length=0
  el.paint(440)
  assert.equal(circles[0][0],89+5*9)
  assert.equal(circles[8][1],89-3*9)
})

test('点击加载中的点阵过渡为静止蛇，操作后才移动，生成结束时停帧且不再响应按键',async()=>{
  let Wait,queued
  runInNewContext(await readFile(new URL('../web/art-wait.mjs',import.meta.url),'utf8'),{
    HTMLElement:class {},customElements:{define:(_,k)=>{Wait=k}},performance:{now:()=>0},
    requestAnimationFrame(callback){queued=callback;return 1},
    cancelAnimationFrame(){queued=null}
  })
  const el=new Wait()
  const frame=now=>{const cb=queued;queued=null;cb(now)}
  Object.assign(el,{isConnected:true,board:{focus(){},setAttribute(){}},meter:{},
    dataset:{},grid:true,cols:35,rows:27,reduce:false,paint(){}})
  el.state('loading')
  frame(50)
  el.enter()
  assert.equal(el.mode,'enter')
  const x=el.body[0][0]
  frame(230)
  assert.equal(el.mode,'enter')
  frame(500)
  assert.equal(el.mode,'ready')
  assert.equal(queued,null)
  assert.equal(el.body[0][0],x)
  el.turn([1,0])
  frame(700)
  assert.equal(el.body[0][0],x+1)
  el.update({progress:.999,status:'高清化'})
  assert.equal(el.meter.textContent,'99%')
  el.update({progress:1})
  assert.equal(el.dataset.phase,'complete')
  assert.equal(el.board.hidden,true)
  assert.equal(queued,null)
  el.key({key:'ArrowRight'})
  el.update({progress:.6})
  assert.equal(el.mode,'complete')
  assert.equal(el.meter.textContent,'100%')
})
