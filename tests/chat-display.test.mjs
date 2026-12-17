import test from 'node:test'
import assert from 'node:assert/strict'
import {viewedHTML,followViewed} from '../web/viewed.mjs'
import {childReplies,childProgress} from '../web/children-reply.mjs'
import {taskProcess} from '../web/task-process.mjs'

const esc=text=>String(text).replaceAll('<','&lt;').replaceAll('"','&quot;')
const icon=name=>'<i>'+name+'</i>'
const ui={esc,icon,markdown:text=>text.replace(/\*\*(.+?)\*\*/g,'<strong>$1</strong>')}
const photo={name:'提交物/首页.png',source:'workspace',url:'data:image/png;base64,YWJj'}

test('查看图像立即贴图，待查看、已查看和直接发给 API 的工作区图像合并显示',()=>{
  const viewed=['pending','vision','sent'].map(mode=>({...photo,mode}))
  const task={id:'t1',viewed}
  const html=viewedHTML(task,null,ui)
  assert.match(html,/正在查看 3 张图像/)
  assert.match(html,/data-step="t1:view-vision" open/)
  assert.equal(html.match(/data-act="viewed"/g).length,3)
  assert.equal(html.match(/aria-busy="true"/g).length,1)
  assert.doesNotMatch(html.split('</summary>')[0],/首页.png/)
  viewed[0].mode='vision'
  const finished=viewedHTML(task,null,ui)
  assert.match(finished,/已查看 3 张图像/)
  assert.doesNotMatch(finished,/aria-busy|正在查看/)
  const rendered=taskProcess({...task,content:'完成'},{
    ...ui,answer:finished+'完成',activity:()=>'<div>工具记录</div>',changes:'',chevron:''
  })
  assert.match(rendered,/<\/details><section class="activity view-activity">/)
  assert.equal(rendered.match(/已查看 3 张图像/g).length,1)
})

test('查看失败保留可放大的预览，不隐藏用户附件和 OCR 结果，过滤外部链接和标签',()=>{
  const viewed=[{...photo,mode:'failed',name:'"><标签>'},{mode:'sent',source:'attachment',index:0},
    {...photo,mode:'ocr'},{...photo,mode:'vision',url:'https://example.test/remote.png'}]
  const html=viewedHTML({viewed},{id:'user',images:[photo]},ui)
  assert.match(html,/未能查看 1 张图像/)
  assert.match(html,/已发送 1 张图像/)
  assert.match(html,/已从 1 张图像中提取文字/)
  assert.equal(html.match(/data-act="viewed"/g).length,3)
  assert.doesNotMatch(html,/https:|<标签>|aria-busy/)
})

test('宽图解码改变预览宽度时跟随最新图，用户回看前图后不再抢滚动位置',()=>{
  const loads=[]
  const strip={scrollLeft:0,scrollWidth:300,querySelectorAll:()=>[1,2].map(()=>({
    complete:false,addEventListener:(name,fn)=>loads.push(fn)
  }))}
  followViewed({querySelectorAll:()=>[strip]})
  assert.equal(strip.scrollLeft,300)
  strip.scrollWidth=380
  loads[0]()
  assert.equal(strip.scrollLeft,380)
  strip.scrollLeft=25
  strip.scrollWidth=430
  loads[1]()
  assert.equal(strip.scrollLeft,25)
})

test('子智能体和侧边聊天在流式阶段同步步骤、失败原因和图像，响应正文使用 Markdown',()=>{
  const task={id:'c1',status:'running',answer:'',steps:[],viewed:[]}
  const replies=childReplies(ui)
  const actions={dataset:{progress:childProgress(task)},querySelectorAll:()=>[]}
  const answer={},pulse={}
  const el={querySelector:sel=>({'.child-steps':actions,'.child-answer':answer,'.cp-pulse':pulse}[sel])}
  task.steps=[{name:'检查语法失败',text:'README.md',error:'不支持 <Markdown>'}]
  task.viewed=[{...photo,mode:'pending'}]
  replies.update(el,task)
  assert.match(actions.innerHTML,/检查语法失败 · README.md/)
  assert.match(actions.innerHTML,/不支持 &lt;Markdown>/)
  assert.match(actions.innerHTML,/正在查看 1 张图像/)
  task.viewed[0].mode='sent'
  replies.update(el,task)
  assert.match(actions.innerHTML,/已查看 1 张图像/)
  task.answer='**检查结果**'
  replies.update(el,task)
  assert.equal(answer.innerHTML,'<strong>检查结果</strong>')
  assert.equal(pulse.textContent,'正在回复')
  const finished=replies.render({...task,status:'done'})
  assert.match(finished,/child-answer markdown"><strong>检查结果<\/strong>/)
  assert.doesNotMatch(finished,/cp-pulse|正在回复/)
})
