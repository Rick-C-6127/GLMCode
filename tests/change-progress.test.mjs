import test from 'node:test'
import assert from 'node:assert/strict'
import {turnProgress,appliedChanges,changeTotals} from '../web/change-progress.mjs'

test('输入框只跟随当前任务，完成、切换对话和下一轮开始时不从消息恢复气泡',()=>{
  const message={role:'assistant',changes:[{file:'first.txt',applied:true,diff:{added:4,removed:1}}]}
  const thread={id:'a',messages:[message]}
  const job={thread,fileProgress:[{file:'first.txt',applied:true,added:4,removed:1}]}
  assert.deepEqual(changeTotals(turnProgress(job,thread)),{count:1,added:4,removed:1})
  assert.deepEqual(turnProgress(job,{id:'b'}),[])
  assert.deepEqual(turnProgress(job,{...thread}),job.fileProgress)
  job.fileProgress=[]
  assert.deepEqual(turnProgress(job,thread),[])
  assert.deepEqual(turnProgress(null,thread),[])
  assert.deepEqual(turnProgress({thread},thread),[])
  assert.deepEqual(appliedChanges(message).map(c=>c.change.file),['first.txt'])
  const next={thread,fileProgress:[{file:'second.js',applied:true,added:2,removed:0}]}
  assert.deepEqual(changeTotals(turnProgress(next,thread)),{count:1,added:2,removed:0})
  assert.deepEqual(turnProgress(null,structuredClone(thread)),[])
})

test('回复中的汇总卡只保留已写入的有效文件，撤销时清空',()=>{
  const row=(file,added,removed,flags={})=>({file,diff:{added,removed},...flags})
  const m={changes:[
    row('a.js',4,1,{applied:true}),row('b.css',1,0),row('c',0,0),
    row('bad',2,3,{error:'冲突'}),row('old',5,6,{applied:true,undone:true})
  ]}
  assert.deepEqual(appliedChanges(m).map(c=>c.change.file),['a.js'])
  m.changes[1].applied=true
  assert.deepEqual(appliedChanges(m).map(c=>c.change.file),['a.js','b.css'])
  m.changes[0].undone=m.changes[1].undone=true
  assert.deepEqual(appliedChanges(m),[])
  assert.deepEqual(appliedChanges({role:'user',content:'继续'}),[])
  assert.deepEqual(appliedChanges(),[])
})

test('编辑计数只在写入后按快照更新，每次重新计算增删行',()=>{
  const draft={file:'a',added:12,removed:3,needsApproval:false}
  assert.deepEqual(changeTotals([draft]),{count:0,added:0,removed:0})
  draft.applied=true
  assert.deepEqual(changeTotals([draft]),{count:1,added:12,removed:3})
  draft.added=5
  assert.deepEqual(changeTotals([draft]),{count:1,added:5,removed:3})
})
