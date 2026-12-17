import test from 'node:test'
import assert from 'node:assert/strict'
import {continueLocalReply} from '../lib/local-reply.mjs'
import {tokens} from '../lib/context.mjs'

const system={role:'system',content:'保持叙事口吻。'}
const question={role:'user',content:'讲一个小猫的故事。'}
const original='在很久以前，白猫爬上屋顶。'
const options={messages:[system,question],model:'local-9b',localEngine:true,fast:false,effort:'ultra'}
const ended=()=>Object.assign(Error('截断'),{code:'OUTPUT_LIMIT'})

test('本地续写保留系统和原请求，去除跨分片的重叠，合并多个窗口直到自然结束',async()=>{
  const sent=[],deltas=[]
  const onTokenUsage=()=>{}
  const ask={...options,context:8192,toolTurn:{},tools:[{name:'write'}],onTokenUsage,onToolCalls:()=>assert.fail(),
    messages:[system,question,{role:'assistant',content:'{"tool":"read"}'},{role:'user',content:'旧工具说明'}]}
  await continueLocalReply({options:ask,original,limit:4096,onDelta:d=>deltas.push(d),infer:async input=>{
    const {messages,fast,effort,onDelta}=input
    sent.push(input)
    assert.deepEqual(messages.slice(0,2),[system,question])
    assert.equal(messages.at(-2).role,'assistant')
    assert.equal(messages.at(-1).role,'user')
    assert.equal(fast,true)
    assert.equal(effort,'low')
    assert.equal(input.context,8192)
    assert.equal(input.onTokenUsage,onTokenUsage)
    assert.ok(!input.tools&&!input.onToolCalls&&!input.toolTurn)
    assert.doesNotMatch(JSON.stringify(messages),/旧工具说明/)
    if(sent.length===1){
      onDelta('白猫');onDelta('爬上屋顶。');onDelta('城里亮起了')
      throw ended()
    }
    if(sent.length===2){
      assert.ok(messages.at(-2).content.endsWith('城里亮起了'))
      onDelta('亮起了');onDelta('一盏灯。')
      throw ended()
    }
    return '一盏灯。它跳了下来。'
  }})
  assert.equal(sent.length,3)
  assert.equal(deltas.join(''),'城里亮起了一盏灯。它跳了下来。')
  assert.equal(ask.messages.length,4)
})

test('没有固定续写次数，长消息尾部原样保留，每次均给输出留出实际空间',async()=>{
  const prompt={role:'user',content:'故事风格'+'风'.repeat(3000)+'结尾约束'}
  let index=0,text=''
  await continueLocalReply({options:{...options,messages:[system,prompt]},original:'🌙'.repeat(2800)+'故事尾部',limit:2048,
    onDelta:d=>{assert.ok(d.isWellFormed());text+=d},
    infer:async({messages,maxTokens,context,onDelta})=>{
      assert.equal(context,2048)
      assert.ok(maxTokens>128)
      assert.ok(messages.reduce((n,m)=>n+tokens(m.content)+9,32)+maxTokens<=2048)
      assert.match(messages[1].content,/^故事风格.*结尾约束$/u)
      assert.ok(messages[2].content.endsWith(index?'第'+index+'章结束。':'故事尾部'))
      const chunk='第'+(++index)+'章开始。'+'🌙'.repeat(120)+'第'+index+'章结束。'
      onDelta(chunk)
      assert.ok(text.includes('第'+index+'章开始。'))
      if(index<26)throw ended()
      return chunk
    }})
  assert.equal((text.match(/章结束/g)||[]).length,26)
})

test('原地重复、循环和空续写均及时停止',async()=>{
  const long='甲'.repeat(1000)+'第一段。'
  for(const list of [[''],[original],['城里亮了。','城里亮了。'],['甲段。','乙段。','甲段。'],[long,'乙'.repeat(1000)+'第二段。',long]]){
    let calls=0,text=''
    await assert.rejects(continueLocalReply({options,original,limit:2048,onDelta:d=>{text+=d},infer:async({onDelta})=>{
      assert.ok(calls<list.length)
      onDelta(list[calls++])
      throw ended()
    }}),{code:'OUTPUT_LIMIT'})
    assert.equal(text,list.slice(0,-1).join(''))
  }
})

test('续写不输出工具调用或文件提案，即使标记被拆成多段',async()=>{
  for(const pieces of [['{','"too','l":"wri'],['<｜','｜DSML｜｜calls>'],['\x60\x60','\x60file:danger.js\nmalicious()\n\x60\x60\x60'],['~~~fi','le:a\nb\n~~~']]){
    const deltas=[]
    await assert.rejects(continueLocalReply({options,original,limit:2048,onDelta:d=>deltas.push(d),infer:async({onDelta})=>{
      for(const piece of pieces)onDelta(piece)
    }}),{code:'OUTPUT_LIMIT'})
    assert.deepEqual(deltas,[])
  }
})

test('中途中止不会再次请求，服务故障按原错误返回',async()=>{
  const stop=new AbortController()
  let calls=0
  await assert.rejects(continueLocalReply({options,original,limit:2048,signal:stop.signal,onDelta:()=>assert.fail(),
    infer:async({signal,onDelta})=>{
      calls++
      assert.equal(signal,stop.signal)
      onDelta('尚未确认的尾段。')
      stop.abort()
      throw ended()
    }}),{name:'AbortError'})
  assert.equal(calls,1)
  await assert.rejects(continueLocalReply({options,original,limit:2048,onDelta:()=>assert.fail(),
    infer:async()=>{throw Error('引擎离线')}}),/引擎离线/)
})
