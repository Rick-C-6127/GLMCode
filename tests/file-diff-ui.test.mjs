import test from 'node:test'
import assert from 'node:assert/strict'
import { fileChanges,changeSummary } from '../web/file-diff.mjs'
import { recoverDraftText } from '../web/draft-review.mjs'

const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const helpers={
  esc, canUndo:true, spacer:'', icon:()=>'',
  btn:(act,title,text,cls,val)=>'<button data-act="'+act+'" data-val="'+esc(val)+'">'+text+'</button>'
}
const edit=(file,added=2,removed=1)=>({file,applied:true,canUndo:true,diff:{added,removed,rows:[]}})

test('旧版和新版本的冲突都可生成重读指令，不渲染强制覆盖，不暴露待写原文',()=>{
  for(const error of ['文件或工作区在上次写入后已变化，已保留现有内容。','文件已变化，保留磁盘内容。请使用 read 重新读取后再编辑。']){
    const change={file:'_work/q_stage_files.py',content:'OLD_UNSAVED',error}
    const m={id:'reply',changes:[edit('正常.py'),change]}
    const html=fileChanges(m,helpers)
    assert.match(html,/data-act="recoverDraft" data-val="reply:1"/)
    assert.doesNotMatch(html,/data-act="apply"|OLD_UNSAVED/)
    assert.doesNotMatch(fileChanges(m,{...helpers,allowApply:false}),/recoverDraft/)
    assert.match(recoverDraftText(change),/read.*q_stage_files\.py.*UTF-8/)
    assert.doesNotMatch(recoverDraftText(change),/OLD_UNSAVED/)
  }
  assert.throws(()=>recoverDraftText({file:'foo',error:'语法错误'}))
})

test('每轮只汇总写入成功的文件，三行后折叠，保留原始下标和撤销目标',()=>{
  const changes=[
    {...edit('draft'),applied:false},edit('web/power.mjs',206,14),
    {...edit('failed'),error:'失败'},edit('web/app.mjs',84,42),
    {...edit('undone'),undone:true},edit('lib/memory.mjs',1,1),
    ...Array.from({length:11},(_,i)=>edit('web/n'+i+'.js'))
  ]
  const html=changeSummary({id:'m1',changes},helpers)
  assert.match(html,/已编辑 14 个文件/)
  assert.match(html,/\+313<.*?-68</)
  assert.match(html,/再显示 11 个文件/)
  assert.match(html,/data-act="undoChanges" data-val="m1"/)
  assert.doesNotMatch(html,/draft|failed|undone/)
  const [visible,extra]=html.split('<details')
  assert.deepEqual([...visible.matchAll(/data-review="(\d+)"/g)].map(m=>m[1]),['1','3','5'])
  assert.equal(extra.match(/data-review="/g).length,11)
})

test('旧记录不补造差异，缺失快照或无权限时隐藏撤销操作，正确转义文件名',()=>{
  const legacy={file:'old.js',applied:true}
  const message={id:'m2',changes:[legacy,edit('web/<img src="x">.js')]}
  const html=changeSummary(message,helpers)
  assert.doesNotMatch(html,/<img|undoChanges|\+0</)
  assert.match(html,/未记录差异/)
  assert.doesNotMatch(html.split('</header>')[0],/diff-counts/)
  assert.doesNotMatch(changeSummary({changes:[legacy]},helpers),/查看更改/)
  assert.doesNotMatch(changeSummary({changes:[edit('x')]},{...helpers,canUndo:false}),/undoChanges/)
})

test('撤销后历史仍可查看，不再计入已写入数量或重新提示批准',()=>{
  const m={id:'m3',changes:[{...edit('greet.js'),undone:true}]}
  assert.equal(changeSummary(m,helpers),'')
  assert.equal(changeSummary({changes:[]},helpers),'')
  const history=fileChanges(m,helpers)
  assert.match(history,/已撤销的修改/)
  assert.doesNotMatch(history,/data-act="apply"/)
})

test('提前停止仍汇总实际写入，忽略无改动、未批准和失败项，保留原文件下标',()=>{
  const m={id:'m4',error:'生成已停止',changes:[
    edit('Dir/a.js',78,35),{...edit('pending.js'),applied:false},
    edit('same.js',0,0),{...edit('failed.js'),error:'失败'},
    edit('dir\\a.js',3,1),{...edit('new.txt',0,0),revision:null}
  ]}
  const summary=changeSummary(m,helpers)
  assert.match(summary,/已编辑 2 个文件/)
  assert.match(summary,/\+3<.*?-1</)
  assert.doesNotMatch(summary,/same\.js|pending\.js|failed\.js/)
  assert.deepEqual([...summary.matchAll(/data-review="(\d+)"/g)].map(m=>m[1]),['4','5'])
  const detail=fileChanges(m,helpers)
  assert.match(detail,/data-act="apply" data-val="m4:1"/)
  assert.doesNotMatch(detail,/same\.js|data-file-index="0"/)
  assert.match(detail,/failed\.js/)
})
