import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {appendFile,cp,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {setTimeout as wait} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'

// The fixture gets a new store. Never import the real workspace database.
async function fixture(t){
  const root=await realpath(tmpdir())
  const dir=await mkdtemp(path.join(root,'glm-child-'))
  const lib=path.join(dir,'lib')
  let db
  t.after(async()=>{
    db?.fixtureClose()
    const target=await realpath(dir)
    assert.equal(path.dirname(target),root)
    assert.match(path.basename(target),/^glm-child-[\w-]+$/)
    await rm(target,{recursive:true,force:true,maxRetries:4})
  })
  await cp(path.resolve(import.meta.dirname,'../lib'),lib,{recursive:true})
  await appendFile(path.join(lib,'store.mjs'),'\nexport const fixtureClose=()=>db.close()\n')
  await writeFile(path.join(lib,'child-engine.mjs'),[
    "import {setTimeout as wait} from 'node:timers/promises'",
    "export const childInstalled=()=>true,stopChild=async()=>{}",
    "export async function runChild({messages,signal,onDelta}){",
    "  if(messages.at(-1).content.includes('等待'))await wait(30000,null,{signal})",
    "  const text=JSON.stringify(messages);onDelta(text);return text",
    "}"
  ].join('\n'))
  const load=file=>import(pathToFileURL(path.join(lib,file)).href)
  db=await load('store.mjs')
  const schedule=await load('children.mjs'),config=await load('child-config.mjs')
  for(const id of ['A','B','Luna'])db.save({id,model:id==='Luna'?'luna':'heretic',mode:'code',
    project:'main',updated:Date.now(),messages:[{role:'user',content:'仅主对话可见'}]})
  const signal=AbortSignal.timeout(10000)
  const run=(prompt,options={},manual=false)=>schedule.startChild(
    {id:'A',name:'资料核对',prompt,...options},signal,undefined,manual)
  return {db,run,load,signal,...schedule,...config,settings:s=>db.set('settings',db.validate(s))}
}

async function service(t,reply){
  const requests=[],pending=[]
  const server=createServer(async(req,res)=>{
    let body=''
    for await(const part of req)body+=part
    const data=JSON.parse(body),prompt=data.messages.at(-1).content
    requests.push({...data,url:req.url})
    if(prompt==='凭据失效'||data.model==='missing'){
      res.writeHead(401,{'Content-Type':'application/json'})
      return res.end(JSON.stringify({error:{message:'测试授权失败'}}))
    }
    const finish=()=>{
      res.writeHead(200,{'Content-Type':'text/event-stream'})
      const text=prompt==='请只回复 OK。'?'OK':reply?.(data)||'答复 '+prompt
      const choice=typeof text==='string'?{delta:{content:text}}:text
      res.end('data: '+JSON.stringify({choices:[choice]})+'\n\ndata: [DONE]\n\n')
    }
    if(typeof prompt==='string'&&prompt.startsWith('等待'))pending.push({prompt,finish})
    else finish()
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const baseUrl='http://127.0.0.1:'+server.address().port
  return {requests,pending,baseUrl}
}

test('本机只占一个子任务位，跨会话限流，主模型委派必须提供昵称',async t=>{
  const env=await fixture(t)
  assert.equal(env.childCapacity(),1)
  assert.throws(()=>env.settings({childMode:'other'}),/Luna/)
  assert.throws(()=>env.settings({childModels:['','','','']}),/最多/)
  assert.throws(()=>env.settings({childModels:['unknown']}),/移除/)
  for(const name of [undefined,'','\n','\u202E','名'.repeat(33)])
    await assert.rejects(env.run('独立任务',{name}),/昵称/)
  await assert.rejects(env.run('禁止递归',{id:'Luna'}),/不支持委派/)
  const running=env.run('等待'),[task]=env.listChildren('A')
  assert.equal(task.name,'资料核对')
  assert.equal(task.modelId,'luna')
  assert.equal(task.modelLabel,'GLM-3.5 Luna')
  assert.equal(env.childCapacity(),0)
  await assert.rejects(env.run('其他任务',{id:'B'}),/只能运行 1 个/)
  assert.ok(env.cancelChild(task.id))
  assert.equal((await running).status,'cancelled')
  assert.equal(env.childCapacity(),1)
  assert.equal((await env.run('继续')).status,'done')
})

test('三路 API 验证后真正并行，占满时拒绝第四路，单独取消后复用空位',async t=>{
  const env=await fixture(t)
  const {db,signal}=env
  const {requests,pending,baseUrl}=await service(t)
  const saved=[]
  for(let i=1;i<=3;i++){
    const config={name:'接口'+i,protocol:'chat',vendor:'custom',apiKey:'',baseUrl:baseUrl+'/'+i,
      models:['org/text'],modelAliases:{'org/text':'蓝星'+i},modelThinking:{'org/text':'enable_thinking'}}
    const {id}=(await db.setup(config,true)).at(-1)
    saved.push({...config,id})
  }
  const models=saved.map(p=>p.id+'/org/text')
  env.settings({childMode:'api',childModels:models,customPrompt:'私密指令',preset:'custom'})
  assert.equal(env.childCapacity(),0)
  await assert.rejects(env.run('不可泄露'),/测试 API/)
  assert.equal(requests.length,0)
  await Promise.all(models.map(id=>env.testChildModel(id,signal)))
  assert.deepEqual(env.verifiedChildModels(),models)
  assert.equal(env.childCapacity(),3)
  for(const req of requests){
    assert.deepEqual(req.messages,[{role:'user',content:'请只回复 OK。'}])
    assert.equal(req.model,'org/text')
    assert.equal(req.enable_thinking,false)
  }
  const jobs=[1,2,3].map(i=>env.run('等待'+i,{name:'计划'+i}))
  assert.equal(env.childCapacity(),0)
  assert.equal(env.childCapacity(true),0)
  await assert.rejects(env.run('第四项',{id:'B'}),/最多同时/)
  const tasks=env.listChildren('A')
  assert.equal(new Set(tasks.map(task=>task.avatar)).size,3)
  for(const task of tasks){
    const n=task.question.at(-1)
    assert.ok(Number.isInteger(task.avatar)&&task.avatar>=0&&task.avatar<8)
    assert.equal(task.name,'计划'+n)
    assert.equal(task.modelId,models[n-1])
    assert.equal(task.modelLabel,'接口'+n+' · 蓝星'+n)
    assert.match(task.feedbackKey,/^child:api:/)
    assert.equal(task.status,'running')
  }
  while(pending.length<3)await wait(5,null,{signal})
  for(const req of requests.slice(3)){
    assert.match(req.messages[0].content,/私密指令/)
    assert.doesNotMatch(JSON.stringify(req),/仅主对话可见/)
    assert.equal(req.url,'/'+req.messages.at(-1).content.at(-1)+'/chat/completions')
  }
  assert.ok(env.cancelChild(tasks.find(task=>task.name==='计划2').id))
  assert.equal((await jobs[1]).status,'cancelled')
  assert.equal(env.childCapacity(),1)
  const next=await env.run('替补')
  assert.equal(next.modelId,models[1])
  assert.equal(next.answer,'答复 替补')
  for(const job of pending)job.finish()
  assert.deepEqual((await Promise.all(jobs)).map(task=>task.status),['done','cancelled','done'])
  assert.equal(env.childCapacity(),3)
  assert.equal(env.listChildren('A').length,4)
  env.changeChild({id:'A',task:next.id,vote:-1})
  db.deleteThread('A')
  const [retained]=db.feedbackItems()
  assert.equal(retained.feedbackKey,next.feedbackKey)
  assert.equal(retained.model,next.modelId)
  assert.equal(retained.vote,-1)
  assert.equal(retained.answer,'')
})

test('侧聊和 @2b 始终留在本机，API 仅复用验证过的目标，改名不失效',async t=>{
  const env=await fixture(t)
  const {db,signal}=env
  const {requests,baseUrl}=await service(t)
  const config={name:'模型服务',protocol:'chat',vendor:'custom',apiKey:'',baseUrl,models:['one','missing']}
  const [{id}]=await db.setup(config,true)
  const model=id+'/one'
  env.settings({childMode:'api',childModels:[model,model,id+'/missing']})
  await assert.rejects(env.testChildModel('luna',signal),/保存/)
  await assert.rejects(env.testChildModel(id+'/missing',signal),/401/)
  assert.equal(env.childCapacity(),0)
  assert.equal(env.childCapacity(true),1)
  await env.testChildModel(model,signal)
  assert.equal(env.childCapacity(),2)
  const side=randomUUID()
  const first=await env.run('问候',{side},true)
  assert.equal(first.modelId,'luna')
  assert.equal((await env.run('继续',{side},true)).avatar,first.avatar)
  assert.equal((await env.run('本机任务',{localOnly:true})).modelId,'luna')
  assert.equal(requests.length,2)
  const alias={...config,id,modelAliases:{one:'新昵称'}}
  await db.setup(alias,true)
  assert.equal((await env.run('改名')).modelLabel,'模型服务 · 新昵称')
  await db.setup({...alias,baseUrl:baseUrl+'/new'},true)
  assert.equal(env.childCapacity(),0)
  await env.testChildModel(model,signal)
  assert.equal(env.childCapacity(),2)
  const before=requests.length
  const changed=env.run('接口切换期间不应发送')
  env.settings({childMode:'luna'})
  assert.equal((await changed).status,'error')
  assert.equal(requests.length,before)
  env.settings({childMode:'api'})
  assert.equal((await env.run('凭据失效')).status,'error')
  assert.equal(env.childCapacity(),0)
  db.removeProfile(id)
  assert.deepEqual(env.verifiedChildModels(),[])
})

test('独立委派可读取真实项目文件并向所属主代理询问，始终不能写入或运行命令',async t=>{
  const env=await fixture(t)
  const file=path.join(env.db.project('main').path,'README.md')
  const marker=randomUUID()
  await writeFile(file,marker)
  let packet
  const {baseUrl,requests}=await service(t,({model,messages})=>{
    const prompt=messages.at(-1).content
    if(model==='main')return '以登记版本为准'
    if(prompt.includes('以登记版本为准'))return '已核对登记版本。'
    if(!prompt.includes(marker))return JSON.stringify({tool:'read',file:'README.md'})
    return JSON.stringify(packet)
  })
  const [{id}]=await env.db.setup({name:'模拟服务',protocol:'chat',vendor:'custom',apiKey:'',
    baseUrl,models:['main','worker']},true)
  const model=id+'/worker'
  await env.testChildModel(model,env.signal)
  env.settings({childMode:'api',childModels:[model]})
  env.db.save({...env.db.thread('A'),model:id+'/main',permission:'write'})
  await assert.rejects(env.run('检查项目文件',{id:'Luna'}),/不支持委派/)
  assert.equal(requests.length,1)

  packet={tool:'ask_main',message:'应该按哪个版本核对？'}
  const task=await env.run('请检查项目中的版本说明。')
  assert.equal(task.status,'done',task.error)
  assert.equal(task.answer,'已核对登记版本。')
  assert.deepEqual(task.steps.map(s=>s.name),['已读取','联系智能体'])
  assert.equal(task.steps[0].text,'README.md')
  const main=requests.find(r=>r.model==='main')
  assert.ok(main.messages.at(-1).content.includes(packet.message))
  assert.match(main.messages.at(-1).content,/子智能体 资料核对/)
  assert.doesNotMatch(JSON.stringify(requests.filter(r=>r.model==='worker')),/仅主对话可见/)

  for(packet of [
    {tool:'write',file:'README.md',content:'unwanted'},
    {tool:'edit',file:'README.md',oldString:marker,newString:'unwanted'},
    {tool:'command',command:'Write-Output unexpected'}
  ]){
    const blocked=await env.run('请读取 README.md 核对版本。')
    assert.equal(blocked.status,'done',blocked.error)
    assert.deepEqual(blocked.steps,[{name:'已读取',text:'README.md'}])
    assert.match(blocked.answer,/只能读取/)
    assert.equal(await readFile(file,'utf8'),marker)
  }
})

test('API 子智能体原生批量只读、保留调用 ID 和精确结果，混入越权请求整批拒绝',async t=>{
  const env=await fixture(t)
  const root=env.db.project('main').path
  const marker=randomUUID()
  await writeFile(path.join(root,'README.md'),marker)
  const batch=(...pairs)=>({finish_reason:'tool_calls',delta:{tool_calls:pairs.map(([name,args],index)=>({
    id:'request-'+index,index,type:'function',function:{name,arguments:JSON.stringify(args)}
  }))}})
  let extra=['grep',{pattern:marker}]
  const {baseUrl,requests}=await service(t,({messages})=>{
    if(messages.at(-1).role==='tool')return '已核对内容。'
    return batch(['read',{path:'README.md'}],extra)
  })
  const [{id}]=await env.db.setup({name:'模拟服务',protocol:'chat',vendor:'custom',apiKey:'',
    baseUrl,models:['main','worker']},true)
  const model=id+'/worker'
  await env.testChildModel(model,env.signal)
  env.settings({childMode:'api',childModels:[model]})
  env.db.save({...env.db.thread('A'),model:id+'/main',permission:'write'})
  const task=await env.run('请审计项目，跳过 .venv。')
  assert.equal(task.status,'done',task.error)
  assert.equal(task.answer,'已核对内容。')
  assert.deepEqual(task.steps.map(s=>s.name),['已读取','已搜索'])
  assert.ok(task.tokenUsage>0)
  assert.equal(env.listChildren('A')[0].tokenUsage,task.tokenUsage)
  assert.deepEqual(requests[1].tools.map(t=>t.function.name).sort(),['check','glob','grep','read','view_image'])
  const [assistant,read,grep]=requests[2].messages.slice(-3)
  assert.equal(assistant.tool_calls.length,2)
  assert.deepEqual([read.tool_call_id,grep.tool_call_id],['request-0','request-1'])
  assert.ok(read.content.includes(marker))
  assert.ok(grep.content.includes('README.md:1: '+marker))
  extra=['command',{command:'Get-Date'}]
  const blocked=await env.run('检查项目。')
  assert.match(blocked.answer,/只能读取/)
  assert.equal(blocked.steps,undefined)
  assert.equal(requests.length,4)
})

test('面板手动创建的 API 子任务用自己的视觉能力，发送原图并持久化预览', {skip:process.platform!=='win32'},async t=>{
  const env=await fixture(t)
  const file='预览.png'
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  await cp(path.resolve(import.meta.dirname,'../scripts/view-image.ps1'),path.join(env.db.root,'scripts','view-image.ps1'))
  await writeFile(path.join(env.db.project('main').path,file),Buffer.from(png,'base64'))
  const {baseUrl,requests}=await service(t,()=> '看到了图片。')
  const [{id}]=await env.db.setup({name:'模拟服务',protocol:'chat',vendor:'custom',apiKey:'',
    baseUrl,models:['worker'],modelVision:{worker:'direct'}},true)
  const model=id+'/worker'
  await env.testChildModel(model,env.signal)
  env.settings({childMode:'api',childModels:[model]})
  env.db.save({...env.db.thread('A'),permission:'read'})
  const task=await env.run('请查看 '+file,{},true)
  assert.equal(task.status,'done',task.error)
  assert.equal(task.answer,'看到了图片。')
  assert.equal(requests.length,2)
  const parts=requests[1].messages.at(-1).content
  assert.ok(Array.isArray(parts))
  assert.match(parts.find(p=>p.type==='image_url').image_url.url,/^data:image\/png;base64,/)
  const [preview]=env.listChildren('A')[0].viewed
  assert.equal(preview.mode,'sent')
  assert.equal(preview.name,file)
  assert.match(preview.url,/^data:image\/jpeg;base64,/)
})

test('默认 Luna 作为子模型串行处理三个任务，作为主模型时拒绝委派',async t=>{
  const env=await fixture(t)
  const {chat}=await env.load('agent.mjs')
  const jobs=[1,2,3].map(i=>({name:'核对员'+i,prompt:'核对章节'+i}))
  let planned=false
  const {baseUrl,requests}=await service(t,({messages})=>{
    if(!planned){
      planned=true
      return JSON.stringify({delegate:jobs})
    }
    return jobs.every(job=>JSON.stringify(messages).includes(job.prompt))?'核对完成':'未收到核对结果'
  })
  const [{id}]=await env.db.setup({name:'模拟服务',protocol:'chat',vendor:'custom',apiKey:'',
    baseUrl,models:['main']},true)
  const turn=async model=>{
    let thread
    await chat({prompt:'请开三个子智能体核对文档',model,mode:'code',project:'main',permission:'ask'},
      env.signal,event=>{if(event.done)thread=event.done})
    return thread
  }
  const blocked=await turn('luna')
  assert.match(blocked.messages.at(-1).content,/不支持委派/)
  assert.deepEqual(env.listChildren(blocked.id),[])
  assert.equal(requests.length,0)
  const thread=await turn(id+'/main')
  const tasks=env.listChildren(thread.id).reverse()
  assert.deepEqual(tasks.map(t=>t.name),jobs.map(j=>j.name))
  assert.ok(tasks.every(t=>t.modelId==='luna'&&t.status==='done'))
  assert.ok(tasks.slice(1).every((task,i)=>task.started>=tasks[i].finished))
  assert.equal(thread.messages.at(-1).content,'核对完成')
})

for(const slots of [1,3])test('主模型按用户要求或主动分派三个有昵称的子任务，并综合独立结果 · '+slots+' 个 API 并发位',async t=>{
  const env=await fixture(t)
  const {chat}=await env.load('agent.mjs')
  const jobs=[1,2,3].map(i=>({name:'核对员'+i,prompt:'检查第'+i+'章'}))
  let planned=false
  const {baseUrl,requests}=await service(t,({model,messages})=>{
    if(model!=='main')return
    if(!planned){
      planned=true
      return JSON.stringify({delegate:jobs})
    }
    return jobs.every(job=>JSON.stringify(messages).includes('答复 '+job.prompt))?'三个结果已汇总':'尚待子任务'
  })
  const [{id}]=await env.db.setup({name:'模拟服务',protocol:'chat',vendor:'custom',apiKey:'',
    baseUrl,models:['main','worker']},true)
  const model=id+'/worker'
  await env.testChildModel(model,env.signal)
  env.settings({childMode:'api',childModels:Array(slots).fill(model)})
  for(const prompt of ['请开三个子智能体检查章节内容','检查章节内容，并行核对']){
    planned=false
    let thread
    await chat({prompt,model:id+'/main',mode:'code',project:'main',permission:'ask'},env.signal,
      event=>{if(event.done)thread=event.done})
    const answer=thread.messages.at(-1)
    assert.equal(answer.error,undefined)
    assert.equal(answer.content,'三个结果已汇总')
    const tasks=env.listChildren(thread.id)
    assert.deepEqual(tasks.map(task=>task.name).sort(),jobs.map(job=>job.name))
    assert.deepEqual(tasks.map(task=>task.id).sort(),answer.childTasks.slice().sort())
    assert.ok(tasks.every(task=>task.status==='done'))
  }
  assert.equal(requests.filter(r=>r.model==='worker').length,7)
})
