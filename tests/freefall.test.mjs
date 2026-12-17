import test from 'node:test'
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {operateComputer,decideComputer} from '../lib/computer.mjs'
import {computerPlanner,computerCapabilities} from '../lib/computer-plan.mjs'

const model='gateway/mock'
const image='data:image/jpeg;base64,YWJjZA=='
function setup(mode='act',vision=false){
  const ops=[],events=[],records=[],requests=[],replies=[],controller=new AbortController()
  const state={window:{id:'target-551',app:'calculator',title:'计算器'},controls:[
    {id:'ignore',password:true,title:'密文',value:'PW-RAW'},
    {id:'hidden',title:'密码',value:'PW-RAW'},
    {id:'widget-771',type:'Button',title:'一',actions:['click','highlight','unknown']},
    {id:'widget-772',type:'Text',title:'token=TOP_SECRET',actions:[]}
  ]}
  const args={model,mode:'code',target:state.window.id,signal:controller.signal,permission:'write',prompt:'完成我刚刚说的计算',
    options:{model,share:true,mode,vision},capabilities:{vision:true,remote:true},
    infer:async (messages,options)=>{
      assert.doesNotMatch(JSON.stringify(messages),/target-551|PW-RAW|widget-77|TOP_SECRET|unknown/)
      requests.push({...messages.at(-1),body:JSON.parse(messages.at(-1).content),allowed:options.actions})
      const next=replies.shift()
      if(next instanceof Error)throw next
      assert.ok(next,'不应多次调用模型')
      return JSON.stringify(next)
    },
    emit:e=>events.push(e),record:r=>records.push(r),
    bridge:async op=>{
      ops.push(op)
      assert.equal(op.window,'target-551')
      if(op.action==='inspect')return state
      if(op.action==='snapshot')return {...state,image,width:800,height:600}
      return {ok:true}
    }}
  return {args,requests,replies,state,events,records,controller,ops}
}
const click={action:'click',control:1}
const done={action:'done',answer:'已查看窗口。'}

test('电脑操作的 API 授权限定到当前模型，图片还受模型能力和用户选项限制',async()=>{
  const info={provider:{id:'mock',modelVision:{mock:'direct'}},model:'mock'}
  assert.equal(computerCapabilities(model,info).vision,true)
  assert.equal(computerCapabilities(model,info,{apiWorkspaceImages:'local'}).vision,false)
  assert.equal(computerCapabilities('local',{}).vision,false)
  assert.equal(computerCapabilities('luna',{}).vision,false)
  for(const overrides of [{model:'other/mock'},{options:{model,mode:'observe'}},{capabilities:{vision:false}},{permission:'read'}]){
    const s=setup('act',true)
    await assert.rejects(operateComputer({...s.args,...overrides}))
    assert.deepEqual(s.ops,[])
  }
})
test('只看、指路、预演严格分离，模型无法给只读观察越权下达点击',async()=>{
  for(const mode of ['observe','guide','preview']){
    const s=setup(mode)
    s.args.permission='read'
    s.replies.push(mode==='observe'?done:mode==='guide'?{...click,action:'highlight'}:click)
    const result=await operateComputer(s.args)
    assert.match(result,/已查看窗口|指示|预演/)
    assert.deepEqual(s.ops.map(o=>o.action),mode==='guide'?['inspect','highlight']:['inspect'])
    assert.equal(s.requests[0].images,undefined)
    if(mode==='observe')assert.deepEqual(s.requests[0].allowed,['done'])
  }
  for(const op of [click,{action:'command',text:'test'},{...click,window:'wrong'}]){
    const s=setup('observe')
    s.replies.push(op)
    await assert.rejects(operateComputer(s.args))
    assert.equal(s.ops.length,1)
  }
})
test('仅对有变化的画面发送图片和预览，核对操作走新一轮观察，不把窗口原文写入执行记录',async()=>{
  const s=setup('act',true)
  s.replies.push(click,done)
  assert.match(await operateComputer(s.args),/已执行 1 步/)
  assert.deepEqual(s.ops.map(o=>o.action),['snapshot','click','snapshot'])
  assert.deepEqual(s.requests.map(r=>!!r.images),[true,false])
  assert.equal(s.requests[0].images[0].url,image)
  assert.equal(s.events.filter(e=>e.computerFrame).length,1)
  assert.equal(s.requests[1].body.completed.length,1)
  assert.doesNotMatch(JSON.stringify(s.records),/base64|target-551|计算器|widget-771/)
})
test('预演和指路不转述模型误报的执行结果，含否定或前置条件的输入不走快捷写入',async()=>{
  for(const mode of ['preview','guide']){
    const s=setup(mode)
    s.replies.push({action:mode==='preview'?'click':'highlight',control:1,answer:'已点击一，结果是 8。'})
    assert.doesNotMatch(await operateComputer(s.args),/已点击|结果是 8/)
    assert.equal(s.ops.some(op=>op.action==='click'),false)
  }
  const s=setup()
  s.state.window.app='notepad'
  s.state.controls=[{id:'foo',value:'',title:'文档',type:'Edit',actions:['set_text']}]
  s.args.prompt='不要输入“测试”'
  s.replies.push(done)
  await operateComputer(s.args)
  assert.equal(s.requests.length,1)
  assert.equal(s.ops.length,1)
})
test('明确拒绝图像才切换到控件文字，网络和鉴权故障不重试，禁止跨窗',async()=>{
  const s=setup('observe',true)
  s.replies.push(Object.assign(Error('image_url not supported'),{httpStatus:400}),done)
  await operateComputer(s.args)
  assert.deepEqual(s.requests.map(x=>!!x.images),[true,false])
  assert.ok(s.events.some(e=>e.warning))
  const denied=setup('observe',true)
  denied.replies.push(Object.assign(Error('image_url not supported'),{httpStatus:401}))
  await assert.rejects(operateComputer(denied.args),/image_url/)
  assert.equal(denied.requests.length,1)
  const stale=setup('act',true)
  stale.state.window.id='other'
  await assert.rejects(operateComputer(stale.args),/身份已变化/)
  assert.equal(stale.requests.length,0)
})
test('快捷指令只对精确目标生效，敏感操作在完全访问下也能拒绝，重复调用只执行一次',async()=>{
  const s=setup()
  s.args.prompt='/freefall 点击一'
  await operateComputer(s.args)
  assert.equal(s.requests.length,0)
  assert.deepEqual(s.ops.map(o=>o.action),['inspect','click','inspect'])
  const danger=setup()
  danger.state.controls[2].title='提交申请'
  danger.replies.push(click)
  danger.args.emit=e=>{if(e.computerApproval)decideComputer({id:e.computerApproval.id,allow:false})}
  assert.match(await operateComputer(danger.args),/取消/)
  assert.equal(danger.ops.length,1)
  const again=setup()
  again.replies.push(click,click)
  assert.match(await operateComputer(again.args),/停止重复操作/)
  assert.equal(again.records.length,1)
})
test('模型在等待或返回前被终止时，不会执行任何动作',async()=>{
  for(const reply of [click,{action:'wait'}]){
    const s=setup()
    s.args.infer=async()=>{s.controller.abort();return JSON.stringify(reply)}
    await assert.rejects(operateComputer(s.args),{name:'AbortError'})
    assert.equal(s.ops.length,1)
  }
})

const base={settings:{},fast:true,effort:'low',localEngine:false,status(){}}
const messages=[{role:'user',content:'观察计算器'}], options={signal:new AbortController().signal,actions:['done']}
test('网关明确拒绝工具时本轮只回退一次，禁止多动作或错误工具名，Luna 走独立槽位',async()=>{
  const native=[]
  const infer=computerPlanner({...base,stream:async opts=>{
    native.push(!!opts.tools)
    if(opts.tools)throw Object.assign(Error('tools unsupported'),{httpStatus:400})
    return JSON.stringify(done)
  }})
  for(let i=0;i<2;i++)assert.deepEqual(JSON.parse(await infer(messages,options)),done)
  assert.deepEqual(native,[true,false,false])
  for(const calls of [[{name:'write'}],[{name:'computer_action'},{name:'computer_action'}]]){
    const plan=computerPlanner({...base,stream:async opts=>opts.onToolCalls(calls)})
    await assert.rejects(plan(messages,options),/每次只能/)
  }
  let runs=0
  const luna=computerPlanner({...base,luna:true,localEngine:true,runLuna:async o=>{runs++;return o.messages}})
  assert.deepEqual(await luna(messages,options),messages)
  assert.equal(runs,1)
})

const name='computer_action',raw=JSON.stringify(done)
for(const [protocol,response] of Object.entries({
  chat:{choices:[{message:{tool_calls:[{id:'c1',type:'function',function:{name,arguments:raw}}]},finish_reason:'tool_calls'}]},
  responses:{status:'completed',output:[{id:'fc_1',type:'function_call',call_id:'c1',name,arguments:raw}]},
  gemini:{candidates:[{content:{role:'model',parts:[{functionCall:{name,args:done}}]},finishReason:'STOP'}]},
  anthropic:{content:[{type:'tool_use',id:'c1',name,input:done}],stop_reason:'tool_use'}
})){
  test('电脑操作的 '+protocol+' 原生工具声明和调用可通过完整 HTTP 通路',async t=>{
    let request,usage=0
    const server=createServer(async(req,res)=>{
      let body=''
      for await(const chunk of req)body+=chunk
      request=JSON.parse(body)
      res.setHeader('content-type','application/json')
      res.end(JSON.stringify(response))
    })
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    t.after(()=>{server.close();server.closeAllConnections()})
    const provider={protocol,baseUrl:'http://127.0.0.1:'+server.address().port}
    const infer=computerPlanner({...base,info:{provider,model:'test-model'},charge:n=>{usage+=n}})
    assert.deepEqual(JSON.parse(await infer(messages,options)),done)
    assert.ok(usage>0)
    assert.match(JSON.stringify(request.tools),/computer_action/)
    assert.doesNotMatch(JSON.stringify(request.tools),/command|workspace|set_text.*enum/)
  })
}
