import test from 'node:test'
import assert from 'node:assert/strict'
import {applyDraft,draftLabel,draftRecovery,reviewNeeded,toolFailure} from '../web/draft-review.mjs'
import {fileChanges,changeSummary} from '../web/file-diff.mjs'
import {latestFiles,appliedChanges,changeTotals,progressPill} from '../web/change-progress.mjs'

const opts={mode:'code',permission:'write'}
const ui={opts,editable:true,esc:String,icon:()=>'',spacer:'',
  btn:(act,title,text,cls,id)=>'<button data-act="'+act+'" data-val="'+id+'">'+text+'</button>'}
const failure='工具缺少必要参数，未执行。'
test('旧版混批中断可主动重试，原提问已删除或已有工具运行时不提供快捷重试',()=>{
  const m={id:'stopped',error:'请将不同类别的工具分开调用。'}
  assert.match(toolFailure(m),/这一批没有执行/)
  assert.match(draftRecovery(m,ui),/data-act="retry".*重新尝试/)
  assert.equal(draftRecovery({...m,questionDeleted:true},ui),'')
  assert.equal(draftRecovery({...m,tools:[{tool:'command'}]},ui),'')
  assert.equal(draftRecovery(m,{...ui,editable:false}),'')
})
const draft=(file='a.js')=>({file,content:'let a=2',revision:null,diff:{added:1,removed:0,rows:[]}})
const interrupted=()=>({id:'m1',error:failure,draftsRetained:true,changes:[draft(),draft('b.js')],
  tools:[{tool:'write'},{tool:'repair',name:'已请求修正工具参数'},{name:'调用失败'}]})

test('缺少路径提示区分失败的批次和已落盘的文件，兼容旧版 file 字段',()=>{
  for(const key of ['file','path']){
    const m={error:'第 2 项 write 缺少必填字段 '+key+'。本批未执行。',changes:[draft(),draft('b.js')]}
    assert.match(toolFailure(m),/第 2 项写入.*文件路径.*未执行。$/)
    m.changes[0].applied=true
    assert.match(toolFailure(m),/已有 1 个文件写入/)
    m.changes[0].undone=true
    assert.doesNotMatch(toolFailure(m),/已有/)
  }
  assert.equal(toolFailure({error:'生成已停止'}),'生成已停止')
})

test('请求批准模式中断后能逐份查看差异和确认，已应用或只读的更改不能写入',async()=>{
  const m=interrupted()
  const ask={...opts,permission:'ask'},requestUI={...ui,opts:ask}
  assert.equal(draftLabel(m,ask),'2 份草稿待确认')
  assert.equal(changeSummary(m,ui),'')
  const html=fileChanges(m,requestUI)
  assert.match(html,/data-file-index="0".*data-act="apply" data-val="m1:0">查看并确认/)
  assert.doesNotMatch(html,/已编辑/)
  assert.match(draftRecovery(m,requestUI),/2 份草稿待确认，尚未写入工作区/)
  let dialog,writes=0
  const confirm=(title,contents,submit)=>{dialog={title,contents,submit}}
  const write=async()=>{writes++;m.changes[0].applied=true}
  assert.equal(reviewNeeded(m,ask),true)
  applyDraft(m,0,ask,confirm,write)
  assert.equal(writes,0)
  assert.match(dialog.title,/新建文件.*a\.js/)
  assert.match(dialog.contents,/let a=2/)
  await dialog.submit()
  assert.equal(writes,1)
  assert.match(draftRecovery(m,requestUI),/1 份草稿待确认/)
  assert.match(changeSummary(m,ui),/已编辑 1 个文件/)
  assert.doesNotMatch(changeSummary(m,ui),/b\.js/)
  assert.throws(()=>applyDraft(m,0,ask,confirm,write),/不可用/)
  assert.throws(()=>applyDraft(m,1,{...opts,permission:'read'},confirm,write),/权限/)
  assert.doesNotMatch(fileChanges(m,{...ui,allowApply:false}),/data-act="apply"/)
  m.changes[1].applied=true
  assert.equal(draftRecovery(m,requestUI),'')
})

test('完全访问显示历史草稿但不自动补写，点击直接写入不再二次确认',async()=>{
  const m=interrupted()
  const html=fileChanges(m,ui)
  assert.match(html,/data-file-index="0".*data-act="apply" data-val="m1:0">直接写入/)
  assert.match(draftRecovery(m,ui),/2 份历史草稿尚未写入/)
  assert.doesNotMatch(html+draftRecovery(m,ui)+draftLabel(m,opts),/确认/)
  assert.equal(reviewNeeded(m,opts),false)
  assert.ok(m.changes.every(c=>!c.applied))
  let writes=0
  await applyDraft(m,1,opts,assert.fail,async()=>{writes++;m.changes[1].applied=true})
  assert.equal(writes,1)
  assert.equal(m.changes[0].applied,undefined)
  assert.match(draftRecovery(m,ui),/1 份历史草稿尚未写入/)
  assert.throws(()=>applyDraft(m,0,{...opts,mode:'chat'},assert.fail,assert.fail),/权限/)
  assert.equal(reviewNeeded(m,{...opts,permission:'auto'}),true)
  await applyDraft({changes:[draft()]},0,opts,assert.fail,async()=>{writes++})
  assert.equal(writes,2)
})

test('旧版缺参错误只在确有未保存草稿时提示，编辑按钮只恢复输入',()=>{
  const m={id:'old',tools:[{tool:'write',name:'写入草案 a.js'}],error:failure}
  const recovery=draftRecovery(m,ui)
  assert.match(recovery,/未保存本轮修改草稿.*没有写入工作区.*data-act="editLimit" data-val="old"/)
  assert.doesNotMatch(recovery,/retry|apply/)
  assert.doesNotMatch(draftRecovery({...m,questionDeleted:true},ui),/editLimit/)
  assert.doesNotMatch(draftRecovery(m,{...ui,editable:false}),/editLimit/)
  for(const extra of [{tools:[{tool:'read'}]},{error:'其他错误'},{changes:[draft()]}]){
    assert.equal(draftRecovery({...m,...extra},ui),'')
  }
})

test('胶囊只采用最新落盘快照，排除草稿、失败、撤销、未改变的文件',()=>{
  const files=[
    {file:'Dir\\a.js',added:1052,removed:0},
    {file:'./dir/a.js',added:8,removed:2,applied:true,needsApproval:true},
    {file:'b.js',added:18,removed:9},
    {file:'c.js',added:14,removed:1,needsApproval:true},
    {file:'empty.txt',added:0,removed:0,created:true,applied:true},
    {file:'same.txt',added:10,removed:2,applied:true},
    {file:'same.txt',added:0,removed:0,applied:true},
    {file:'error.txt',added:1,removed:1,applied:true,error:'失败'},
    {file:'undo.txt',added:1,removed:1,applied:true,undone:true},
    {file:'invalid.txt',added:1,removed:1,applied:'false'}
  ]
  assert.deepEqual(latestFiles(files),[files[1],files[4]])
  assert.deepEqual(changeTotals(files),{count:2,added:8,removed:2})
  const empty={file:'new.txt',content:'',revision:null,diff:{added:0,removed:0}}
  const m={draftsRetained:true,changes:[empty]}
  assert.deepEqual(appliedChanges(m),[])
  empty.applied=true
  assert.deepEqual(changeTotals(appliedChanges(m).map(({change})=>change)),{count:1,added:0,removed:0})
  empty.undone=true
  assert.deepEqual(appliedChanges(m),[])
})

test('实时计数保持滚动动画，切换状态和结束时同步悬浮列表数据',t=>{
  let animated=0,updates=0
  for(const key of ['document','matchMedia']){
    const initial=Object.getOwnPropertyDescriptor(globalThis,key)
    t.after(()=>{if(initial)Object.defineProperty(globalThis,key,initial);else delete globalThis[key]})
  }
  globalThis.matchMedia=()=>({matches:false})
  globalThis.document={createElement:()=>({
    setAttribute(){},animate(){animated++;return {}}
  })}
  const digits=Array.from({length:3},()=>({replaceChildren(digit){this.firstElementChild=digit},append(){}}))
  const button=Object.assign(new EventTarget(),{hidden:true,querySelectorAll:()=>digits,
    setAttribute(key,value){this[key]=value},removeAttribute(key){delete this[key]}})
  button.addEventListener('progresschange',()=>updates++)
  const update=progressPill(button)
  const files=Array.from({length:10},(_,i)=>({file:'f'+i,added:i?100:152,removed:0}))
  update(files)
  assert.equal(button.hidden,true)
  assert.deepEqual(button.progressFiles,[])
  const written=files.map((f,i)=>({...f,applied:true,added:i?33:34,removed:i?3:1}))
  update(written)
  assert.match(button['aria-label'],/10 个文件已更改，新增 331 行，删除 28 行/)
  assert.doesNotMatch(button.innerHTML,/草稿|待确认/)
  assert.deepEqual(digits.map(el=>el.firstElementChild.textContent),[10,331,28])
  update([...written,{file:'f0',added:100,removed:2,applied:true}])
  assert.equal(button.progressFiles.length,10)
  assert.ok(animated>0)
  assert.match(button['aria-label'],/新增 397 行，删除 29 行/)
  update([])
  assert.equal(button.hidden,true)
  assert.ok(digits.every(slot=>!slot.firstElementChild))
  assert.equal(button['aria-label'],undefined)
  assert.deepEqual(button.progressFiles,[])
  const animations=animated
  update([{file:'new.txt',added:1,removed:0,applied:true}])
  assert.equal(animated,animations)
  assert.deepEqual(button.progressFiles.map(f=>f.file),['new.txt'])
  update([])
  assert.equal(button.hidden,true)
  assert.deepEqual(button.progressFiles,[])
  assert.equal(updates,6)
})
