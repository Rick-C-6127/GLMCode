import test from 'node:test'
import assert from 'node:assert/strict'
import { lineDiff, changeDiff } from '../lib/file-diff.mjs'

test('差异标记新增、删除、双侧行号、跳行及空文本',()=>{
  const before='a\nb\nc\nd\ne\nf\ng\nh\ni\nj\nk\nl'
  const after='a\nb\nc\nx\ny\nd\ne\nf\ng\nh\ni\nj\nl'
  const diff=lineDiff(before,after)
  assert.deepEqual([diff.added,diff.removed],[2,1])
  assert.deepEqual(diff.rows.map(r=>[r.type,r.old,r.new,r.text]),[
    ['gap',null,null,'…'],['context',2,2,'b'],['context',3,3,'c'],
    ['add',null,4,'x'],['add',null,5,'y'],['context',4,6,'d'],['context',5,7,'e'],
    ['gap',null,null,'…'],['context',9,11,'i'],['context',10,12,'j'],
    ['remove',11,null,'k'],['context',12,13,'l']
  ])
  assert.deepEqual(lineDiff('\uFEFFa\r\nb\r\n','a\nb\n'),{added:0,removed:0,rows:[]})
  assert.equal(lineDiff('x\n\n','').removed,2)
  assert.equal(lineDiff('','').rows.length,0)
})

test('大文件限制行数、单行长度、文本总量，仍保留整文件的增删计数',()=>{
  const diff=lineDiff('a\n'.repeat(100000),'b\n'.repeat(100000))
  assert.deepEqual([diff.added,diff.removed],[100000,100000])
  assert.ok(diff.rows.length<=240)
  assert.equal(diff.rows.at(-1).type,'gap')
  assert.ok(diff.rows.some(row=>row.type==='remove'))
  assert.ok(diff.rows.some(row=>row.type==='add'))
  const partial=lineDiff('a\n'.repeat(200)+'keep\nold','b\n'.repeat(200)+'keep\nnew')
  assert.deepEqual([partial.added,partial.removed],[201,201])
  const long=lineDiff('',('x'.repeat(5000)+'\n').repeat(200))
  assert.ok(long.rows.every(r=>r.text.length<=1200))
  assert.ok(long.rows.map(r=>r.text).join('').length<24100)
  assert.throws(()=>lineDiff('','x'.repeat(1048577)),/过大/)
})

test('大段新增时移动的首行不会遮掉中间保留的 1000 行，反向比较也一致',()=>{
  const extra=Array.from({length:300},(_,i)=>'新增 '+i)
  for(const kept of [Array.from({length:1000},(_,i)=>'保留 '+i),Array(1000).fill('重复')]){
    const before=['marker',...kept,'end a'].join('\n')
    const after=['start',...kept,'marker',...extra].join('\n')
    const forward=lineDiff(before,after)
    assert.deepEqual([forward.added,forward.removed],[302,2])
    assert.deepEqual(forward.rows.filter(r=>r.type==='remove').map(r=>r.text),['marker','end a'])
    assert.ok(forward.rows.some(r=>r.type==='context'&&r.old===1001&&r.new===1001))
    const reverse=lineDiff(after,before)
    assert.deepEqual([reverse.added,reverse.removed],[2,302])
    assert.ok(reverse.rows.length<=240)
  }
})

test('10 个新文件共 1052 行，1000 行原文件只改一行时增删各计一行',()=>{
  const files=Array.from({length:10},(_,i)=>'内容\r\n'.repeat(i===9?152:100))
  const diffs=files.map(file=>lineDiff('',file))
  assert.equal(diffs.reduce((sum,d)=>sum+d.added,0),1052)
  assert.ok(diffs.every(d=>!d.removed))
  const before=Array.from({length:1000},(_,i)=>'句子 '+i)
  const diff=lineDiff(before.join('\n'),before.with(503,'修改').join('\n'))
  assert.deepEqual([diff.added,diff.removed],[1,1])
  assert.deepEqual(diff.rows.filter(r=>['add','remove'].includes(r.type)).map(r=>r.old??r.new),[504,504])
})

test('附加倒序副本时优先保留原先连续出现的行',()=>{
  const kept=Array.from({length:1000},(_,i)=>'行 '+i)
  const before=['marker',...kept,'end'].join('\n')
  const after=['start',...kept,...kept.toReversed(),'marker'].join('\n')
  const diff=lineDiff(before,after)
  assert.deepEqual([diff.added,diff.removed],[1002,2])
})

test('预览已折叠或超过 2000 个分散的变更位置仍统计所有保留行',()=>{
  const before=[],after=[]
  for(let i=0;i<2500;i++){
    before.push('旧 '+i,'保留 '+i)
    after.push('新 '+i,'保留 '+i)
  }
  const diff=lineDiff(before.join('\n'),after.join('\n'))
  assert.deepEqual([diff.added,diff.removed],[2500,2500])
  assert.equal(diff.rows.length,240)
  assert.equal(diff.rows.at(-1).type,'gap')
})

test('无写入权限、受保护路径和已变化的原文件均不返回预览',async()=>{
  const change={file:'file-diff.test.mjs',revision:null,content:'x'}
  for(const permission of ['read','off',undefined])
    await assert.rejects(changeDiff(import.meta.dirname,permission,change),/权限/)
  for(const file of ['.env','../server.mjs','secret.pem'])
    await assert.rejects(changeDiff(import.meta.dirname,'write',{...change,file}),/路径/)
  await assert.rejects(changeDiff(import.meta.dirname,'ask',change),/文件已变化/)
})
