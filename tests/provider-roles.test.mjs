import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { streamChat } from '../lib/providers.mjs'

// Only a loopback fixture is used. Check each emitted delta, not just the
// final text, since the client can speak text as soon as it is received.
async function request(t, protocol, data, options={}) {
  const sse=Array.isArray(data)
  const server=createServer((req,res)=>{
    req.resume()
    res.setHeader('Content-Type',sse?'text/event-stream':'application/json')
    if(sse){
      for(const p of data)res.write('data: '+JSON.stringify(p)+'\n\n')
      res.end('data: [DONE]\n\n')
    }else res.end(JSON.stringify(data))
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>{server.close();server.closeAllConnections()})
  const provider={protocol,baseUrl:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'fake'}
  const messages=[{role:'system',content:'不可复读的设定'},{role:'user',content:'在吗'}]
  const deltas=[],thoughts=[]
  const answer=await streamChat({provider,messages,model:'mock',maxTokens:256,...options,
    onDelta:s=>deltas.push(s),onThoughtDelta:s=>thoughts.push(s)})
  assert.equal(deltas.join(''),answer)
  return {answer,thought:thoughts.join('')}
}
const chat=(delta,finish_reason)=>({choices:[{delta,finish_reason}]})
const message=(role,text)=>({type:'message',role,content:[{type:'output_text',text}]})

test('Chat SSE 只在助手发言时显示正文、思考和工具，分片沿用声明的角色',async t=>{
  const calls=[]
  const tool=id=>[{index:0,id,type:'function',function:{name:'glob',arguments:'{"pattern":"*"}'}}]
  const result=await request(t,'chat',[
    chat({role:'system'}),chat({content:'不可复读的'}),chat({role:'',content:'设定',reasoning_content:'不显示',tool_calls:tool('wrong')}),
    chat({role:'user',content:'在吗'}),chat({role:'assistant'}),
    chat({reasoning_content:'可显示'}),chat({content:'在呢'}),chat({tool_calls:tool('valid')},'tool_calls')
  ],{tools:[{name:'glob',parameters:{type:'object'}}],onToolCalls:items=>calls.push(...items)})
  assert.deepEqual(result,{answer:'在呢',thought:'可显示'})
  assert.deepEqual(calls.map(c=>c.id),['valid'])
})

test('Chat 整包的非助手消息不能降级显示为正文，缺省角色正常响应',async t=>{
  for(const role of ['user','system','developer','tool']){
    await assert.rejects(request(t,'chat',{choices:[{message:{role,content:'错误的来源'},text:'错误的来源'}]}),/未返回可显示/)
  }
  assert.equal((await request(t,'chat',{choices:[{message:{content:'正常'}}]})).answer,'正常')
  assert.equal((await request(t,'chat',[chat({content:'省略角色'}),chat({content:'也可用'},'stop')])).answer,'省略角色也可用')
})

test('Responses 完整快照同时含有聚合文本和多种角色时只读助手消息',async t=>{
  const {answer}=await request(t,'responses',{
    output_text:'提示原文在吗在呢。',output:[message('system','提示原文'),message('user','在吗'),message('assistant','在呢'),message(undefined,'。')]
  })
  assert.equal(answer,'在呢。')
})

test('Responses 按输出索引或消息 ID 隔离交错分片，不从结束快照恢复已丢弃的文本',async t=>{
  const packets=[
    {type:'response.output_item.added',output_index:0,item:{type:'message',id:'bad',role:'developer'}},
    {type:'response.output_item.added',output_index:1,item:{type:'message',id:'ok',role:'assistant'}},
    {type:'response.output_text.delta',item_id:'bad',delta:'错误来源'},
    {type:'response.output_text.done',output_index:0,text:'错误来源'},
    {type:'response.completed',response:{output_text:'错误来源可以',output:[{...message(undefined,'错误来源'),id:'bad'},message('assistant','可以')]}}
  ]
  assert.equal((await request(t,'responses',packets)).answer,'可以')
  packets.splice(3,0,{type:'response.output_text.delta',item_id:'ok',delta:'可以'})
  assert.equal((await request(t,'responses',packets)).answer,'可以')
})

test('Gemini 和 Anthropic 遵循流中的角色，模型与助手正文不受影响',async t=>{
  const block=(role,text)=>({candidates:[{content:{role,parts:[{text}]}}]})
  assert.equal((await request(t,'gemini',[block('user','问题'),block('model','我在'),block(undefined,'。')])).answer,'我在。')
  const start=role=>({type:'message_start',message:{role}})
  const part=text=>({type:'content_block_delta',delta:{type:'text_delta',text}})
  assert.equal((await request(t,'anthropic',[start('system'),part('人设'),start('assistant'),part('回答'),{type:'message_stop'}])).answer,'回答')
})
