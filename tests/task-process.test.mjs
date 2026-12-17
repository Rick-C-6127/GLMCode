import test from 'node:test'
import assert from 'node:assert/strict'
import {taskProcess,taskProgress,toolDetail,visibleReply} from '../web/task-process.mjs'
import {bindDiff,changeSummary,fileChanges,groupedFileChanges,editRow} from '../web/file-diff.mjs'

const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')
const ui={esc,icon:()=>'',spacer:'',btn:a=>'<button data-act="'+a+'"></button>'}
const edit={file:'demo.js',diff:{added:2,removed:1,rows:[]},applied:true}
const reply={id:'reply-1',content:'最终答复',duration:8300,tools:[{tool:'read'}],thoughtText:'思考记录'}

test('已写入的文件始终归入对应工具组，暂停和失败时只保留待处理草稿在外面',()=>{
  const tools=[{tool:'command',name:'检查环境'},{tool:'write',name:'写入草案 ./src\\demo.js'},
    {tool:'command',name:'运行测试'},{tool:'edit',file:'second.js'}]
  const changes=[{...edit,file:'src/demo.js'},{...edit,file:'second.js'},{...edit,applied:false,file:'pending.js'}]
  const m={...reply,tools,changes,progressNotes:['进度'],progressToolOffsets:[2]}
  const group=list=>'<details class="tool-step">'+list.map(t=>t[editRow]||t.name).join('')+'</details>'
  for(const extra of [{},{error:'生成已停止'},{cancelled:true},{truncated:true},{tools:[...tools,{name:'调用失败'}]}]){
    const {message,outside}=groupedFileChanges({...m,...extra},ui)
    const html=taskProcess(message,{activity:()=>'',answer:'结论',markdown:esc,esc,group,changes:outside,chevron:''})
    assert.match(html,/tool-step">检查环境.*demo.js.*进度.*tool-step">运行测试.*second.js.*结论.*pending.js.*data-act="apply"/)
    assert.doesNotMatch(outside,/demo.js|second.js/)
    assert.equal(html.match(/data-file-index=/g).length,3)
  }
  assert.equal(tools[1][editRow],undefined)
})

test('历史文件块与重复写入只展示一次最终差异，延迟渲染的代码按原索引加载',()=>{
  const diff={added:1,removed:0,rows:[{type:'add',text:'sensitiveText'}]}
  const m={...reply,tools:[{tool:'write',file:'demo.js'},{tool:'edit',file:'DEMO.JS'}],
    changes:[edit,{...edit,diff},{...edit,file:'old.py'}]}
  const {message,outside}=groupedFileChanges(m,{...ui,deferRows:true})
  assert.equal(outside,'')
  assert.equal(message.tools[0][editRow],undefined)
  assert.match(message.tools[1][editRow],/data-file-index="1".*data-diff-id="reply-1"/)
  assert.doesNotMatch(message.tools[1][editRow],/sensitiveText/)
  assert.match(message.tools[2][editRow],/data-file-index="2".*old.py/)
})
function render(m,legacy=false){
  const activity=diffs=>'<section class="activity">'+esc(m.thoughtText||'')+'工具记录'+diffs+'</section>'
  const answer='<div class="markdown">'+esc(m.content)+'</div>'
  return taskProcess(m,{activity,answer,changes:fileChanges(m,ui),legacy,esc,chevron:'<i></i>',markdown:esc})+
    changeSummary(m,ui)
}

test('成功回复将工具、思考、阶段说明和差异收起，最终正文和汇总卡始终在外面',()=>{
  const m={...reply,progressNotes:['先核实','<script>'],changes:[edit]}
  const html=render(m)
  assert.match(html,/^<details class="task-process" data-step="reply-1:process"><summary><span>工作了 8 秒<\/span><i>/)
  assert.match(html,/思考记录工具记录.*data-file-index="0".*先核实.*&lt;script>/)
  assert.doesNotMatch(html,/<script>/)
  assert.match(html,/<\/details><div class="markdown">最终答复<\/div><section class="change-summary"/)
  assert.equal(html.match(/data-file-index=/g).length,1)
  assert.equal(html.match(/最终答复/g).length,1)
})

test('单纯聊天、压缩提示或偏好不触发任务折叠，旧任务保留完整正文',()=>{
  const ordinary={...reply,tools:undefined,autoCompression:true,memory:{likes:2}}
  assert.doesNotMatch(render(ordinary),/task-process/)
  for(const key of ['pages','sources','viewed','readFiles','childTasks']){
    const legacy=render({...ordinary,[key]:['记录'],duration:undefined,content:'旧的进度和结论同在一条消息'})
    assert.match(legacy,/任务过程/)
    assert.match(legacy,/<\/details><div class="markdown">旧的进度和结论同在一条消息/)
  }
  const html=render({...ordinary,changes:[edit],duration:65300})
  assert.match(html,/工作了 1 分钟 5 秒/)
  assert.match(html,/data-file-index="0".*<\/details><div class="markdown">最终答复/)
})

test('失败、截断、取消、警告和待确认变更不会被隐藏，审批入口在工具分组外',()=>{
  for(const extra of [{error:'任务失败'},{cancelled:true},{canceled:true},{truncated:true},{content:''},
    {outputNotice:'已到上限'},{executionWarning:'没有写入'},{tools:[{name:'调用失败'}]},
    {changes:[{...edit,error:'未写入'}]},{changes:[{...edit,undone:true}]}]){
    assert.doesNotMatch(render({...reply,...extra}),/task-process/)
  }
  assert.doesNotMatch(render(reply,true),/task-process/)
  const pending=render({...reply,changes:[edit,{...edit,applied:false,file:'new.js'}],progressNotes:['进行中']})
  assert.match(pending,/task-process.*进行中.*<\/details><div class="markdown">最终答复.*data-act="apply".*已编辑 1 个文件/)
  assert.equal(pending.match(/data-act="apply"/g).length,1)
  const failed=render({...reply,changes:[{...edit,error:'只读目录'}],progressNotes:['阶段']})
  assert.doesNotMatch(failed,/task-process/)
  assert.match(failed,/阶段.*最终答复.*只读目录/)
})

test('从汇总卡查看指定文件或全部文件会展开所有外层折叠并定位差异',async()=>{
  let listener
  bindDiff({addEventListener:(_,callback)=>{listener=callback}})
  const process={open:false}
  const tools={open:false,parentElement:{closest:()=>process}}
  const focused=[],scrolled=[]
  const files=['0','1'].map(fileIndex=>({
    open:false,dataset:{fileIndex},parentElement:{closest:()=>tools},
    querySelector:()=>({
      focus(){assert.ok(process.open&&tools.open);focused.push(fileIndex)},
      scrollIntoView(){scrolled.push(fileIndex)}
    })
  }))
  const summary={closest:()=>({querySelectorAll:()=>files}),querySelectorAll:()=>['0','1'].map(review=>({dataset:{review}}))}
  async function review(value){
    const button={dataset:{review:value},closest:()=>summary}
    await listener({target:{closest:selector=>selector.includes('[data-review]')?button:null}})
  }
  await review('1')
  assert.deepEqual(files.map(f=>f.open),[false,true])
  process.open=tools.open=false
  await review('all')
  assert.ok(files.every(f=>f.open))
  assert.deepEqual(focused,['1','0'])
  assert.deepEqual(scrolled,focused)
})

test('普通回答保留每个增量，工具执行时保留完整段落直到阶段或完成事件',()=>{
  assert.equal(visibleReply('这段仍在输',false),'这段仍在输')
  assert.equal(visibleReply('这段仍在输',true),'')
  assert.equal(visibleReply('已读取。\n处理第二行。\n\n准备改',true),'已读取。\n处理第二行。')
  assert.equal(visibleReply('已读取。\r\n\r\n已验证。\r\n\r\n后',true),'已读取。\r\n\r\n已验证。')
})

test('实时与最终折叠记录按工具位置插入进度段，差异只出现一次，结束总结独立',()=>{
  const m={...reply,progressNotes:['读取前','修改前','验证前'],progressToolOffsets:[0,2,3],
    tools:['glob','read','write','command'].map(tool=>({tool})),changes:[edit]}
  const group=(tools,start,changes)=>'['+start+' '+tools.map(t=>t.tool).join(',')+changes+']'
  const options={activity:()=>'',group,answer:'最终答复',changes:'写入差异',esc,chevron:'',markdown:esc}
  const live=taskProgress(m,{group,markdown:esc})
  assert.match(live,/读取前.*\[0 glob,read\].*修改前.*\[2 write\].*验证前.*\[3 command\]/)
  const html=taskProcess(m,options)
  assert.match(html,/读取前.*\[0 glob,read\].*修改前.*\[2 write写入差异\].*验证前.*\[3 command\].*<\/details>最终答复$/)
  assert.equal(html.split('写入差异').length,2)
  for(const extra of [{cancelled:true},{error:'连接中断'}]){
    const visible=taskProcess({...m,...extra,content:''},{...options,answer:''})
    assert.equal(visible,live+'写入差异')
  }
})

test('同一位置连续进度与旧记录都不会重复或丢失工具',()=>{
  const tools=Array.from({length:3},(_,i)=>({name:'工具'+i}))
  const group=rows=>rows.map(r=>r.name).join('')
  const m={progressNotes:['检查','计划','','执行'],tools}
  assert.match(taskProgress(m,{group,markdown:esc}),/工具0工具1工具2.*检查.*计划.*执行/)
  m.progressToolOffsets=[1,1,2,99]
  assert.match(taskProgress(m,{group,markdown:esc}),/^工具0.*检查.*计划.*工具1工具2.*执行/)
})

test('命令摘要显示退出状态，完整命令和输出都按文本转义',()=>{
  const t={tool:'command',command:'echo "<svg> " \n echo ok',text:'退出码 1\n<script>bad()',exitCode:1}
  const options={key:'mid:tool:4',icon:'',esc}
  const html=toolDetail(t,options)
  assert.match(html,/已运行 echo .*退出码 1/)
  assert.match(html,/command-input.*&lt;svg>/)
  assert.match(html,/tool-result[^>]*>退出码 1\n&lt;script>/)
  assert.doesNotMatch(html,/<svg>|<script>/)
  assert.match(toolDetail({...t,timedOut:true},options),/command-code failed">已超时/)
  assert.match(toolDetail({...t,exitCode:0},options),/command-code">退出码 0/)
  assert.doesNotMatch(toolDetail({tool:'read',name:'读取'},options),/command-code/)
})
