import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { streamChat } from '../lib/providers.mjs'
import { toolReader } from '../lib/provider-tools.mjs'

const tool = { name: 'glob', description: '查找文件', parameters: {
  type: 'object', properties: { pattern: { type: 'string' } }, required: ['pattern'], additionalProperties: false
} }
const args = { pattern: '提交物/*' }, raw = JSON.stringify(args)
const messages = [{ role: 'user', content: '查找文件' }]
const call = { id: 'c1', name: tool.name, arguments: args }
const chatCall = { id: 'c1', type: 'function', function: { name: 'glob', arguments: raw } }
const chatFull = { choices: [{ message: { content: null, reasoning_content: '本轮推理', tool_calls: [chatCall] }, finish_reason: 'tool_calls' }] }
const chatDelta = (delta, finish_reason) => ({ choices: [{ delta, finish_reason }] })
const respCall = { type: 'function_call', call_id: 'c1', name: 'glob', arguments: raw }
const respThought = { type: 'reasoning', encrypted_content: 'opaque', summary: [] }
const respFull = { status: 'completed', output: [respThought, { ...respCall, id: 'fc_1' }] }
const claudeCall = { type: 'tool_use', id: 'c1', name: 'glob', input: args }
const claudeThought = { type: 'thinking', thinking: '本轮推理', signature: 'sig' }
const geminiPart = { functionCall: { name: 'glob', args }, thoughtSignature: 'sig' }
const geminiFull = { candidates: [{ content: { role: 'model', parts: [geminiPart] }, finishReason: 'STOP' }] }

test('写入参数异常后才为原生 OpenAI 接口关闭并行调用，兼容网关不增加未知请求字段',()=>{
  for (const protocol of ['chat','responses']) {
    for (const baseUrl of ['https://api.openai.com/v1','https://api.deepseek.com','https://example.invalid/v1']) {
      for (const singleWrite of [true,false]) {
        const data={}
        toolReader({provider:{protocol,baseUrl},tools:[{...tool,name:'write'}],singleWrite},data)
        assert.equal(data.parallel_tool_calls,singleWrite&&baseUrl.includes('api.openai.com')?false:undefined)
      }
    }
  }
})

// Exercise the fetch + SSE path, including proxies returning JSON despite stream=true.
async function fixture(t, protocol, ...replies) {
  const requests = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const reply = replies[requests.length]
    requests.push(JSON.parse(body))
    res.setHeader('Content-Type', Array.isArray(reply) ? 'text/event-stream' : 'application/json')
    if (Array.isArray(reply)) for (const packet of reply) res.write('data: ' + (packet === null ? '[DONE]' : JSON.stringify(packet)) + '\n\n')
    else res.write(JSON.stringify(reply ?? {}))
    if (reply?.keepOpen) return
    res.end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => { server.close(); server.closeAllConnections() })
  const provider = { protocol, baseUrl: 'http://127.0.0.1:' + server.address().port }
  return { input: { provider, messages, model: 'test-model', tools: [tool] }, requests }
}

const cases = {
  chat: {
    full: chatFull,
    stream: [
      chatDelta({ reasoning_content: '本轮' }),
      chatDelta({ reasoning_content: '推理', tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'glob', arguments: raw.slice(0, 5) } }] }),
      chatDelta({ tool_calls: [{ index: 0, function: { arguments: raw.slice(5) } }] }), chatDelta({}, 'tool_calls'), null
    ],
    schema: [{ type: 'function', function: tool }],
    history: [{ role: 'assistant', content: null, reasoning_content: '本轮推理', tool_calls: [chatCall] },
      { role: 'tool', tool_call_id: 'c1', content: '文件名' }],
    answer: { choices: [{ message: { content: '完成' } }] }
  },
  responses: {
    full: respFull,
    stream: [
      { type: 'response.output_item.added', output_index: 1, item: { ...respCall, arguments: '', id: 'fc_1' } },
      { type: 'response.function_call_arguments.delta', output_index: 1, delta: raw },
      { type: 'response.function_call_arguments.done', output_index: 1, arguments: raw },
      { type: 'response.output_item.done', output_index: 1, item: respCall },
      { type: 'response.completed', response: respFull }
    ],
    schema: [{ type: 'function', ...tool, strict: false }],
    history: [respThought, respCall, { type: 'function_call_output', call_id: 'c1', output: '文件名' }],
    answer: { output_text: '完成' }
  },
  anthropic: {
    full: { content: [claudeThought, claudeCall], stop_reason: 'tool_use' },
    stream: [
      { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '本轮推理' } },
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig' } },
      { type: 'content_block_start', index: 1, content_block: { ...claudeCall, input: {} } },
      ...[raw.slice(0, 4), raw.slice(4)].map(partial_json => ({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json } })),
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } }, { type: 'message_stop' }
    ],
    schema: [{ name: 'glob', description: tool.description, input_schema: tool.parameters }],
    history: [{ role: 'assistant', content: [claudeThought, claudeCall] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '文件名' }] }],
    answer: { content: [{ type: 'text', text: '完成' }] }
  },
  gemini: {
    full: geminiFull,
    stream: [geminiFull],
    schema: [{ functionDeclarations: [{ name: 'glob', description: tool.description, parametersJsonSchema: tool.parameters }] }],
    history: [{ role: 'model', parts: [geminiPart] },
      { role: 'user', parts: [{ functionResponse: { name: 'glob', response: { output: '文件名' } } }] }],
    answer: { candidates: [{ content: { parts: [{ text: '完成' }] } }] }
  }
}

for (const [protocol, sample] of Object.entries(cases)) for (const format of ['stream', 'full']) {
  test(protocol + ' ' + format + ' 原生调用只交付一次，回传结果和本轮协议数据', async t => {
    const { input, requests } = await fixture(t, protocol, sample[format], sample.answer)
    const batches = [], deltas = []
    assert.equal(await streamChat({ ...input, stream: format === 'stream',
      onToolCalls: calls => batches.push(calls), onDelta: text => deltas.push(text) }), '')
    assert.deepEqual(requests[0].tools, sample.schema)
    assert.deepEqual(deltas, [])
    const id = protocol === 'gemini' ? 'call_0' : call.id
    assert.deepEqual(batches, [[{ ...call, id }]])
    const chain = [...messages, { role: 'assistant', content: '', toolCalls: batches[0] },
      { role: 'tool', toolCallId: id, name: 'glob', content: '文件名' }]
    assert.doesNotMatch(JSON.stringify(chain), /本轮推理|opaque|signature/i)
    assert.equal(await streamChat({ ...input, messages: chain }), '完成')
    const body = requests[1]
    assert.deepEqual((body.messages || body.contents || body.input).slice(1), sample.history)
    await assert.rejects(streamChat({ ...input, messages: chain, model: 'another-model' }), /未执行/)
    assert.equal(requests.length, 2)
  })
}

test('DeepSeek 分片并发调用按 ID 对应，普通历史不发送过往思考内容', async t => {
  const { input, requests } = await fixture(t, 'chat', [
    chatDelta({ content: '先检查。', tool_calls: [{ ...chatCall, index: 1, id: 'c2', function: { name: 'glob', arguments: '{"pattern":' } }] }),
    chatDelta({ tool_calls: [{ ...chatCall, index: 0 }] }),
    chatDelta({ tool_calls: [{ index: 1, function: { arguments: '"*"}' } }] }, 'tool_calls')
  ])
  const history = [...messages, { role: 'assistant', content: '之前答复', thoughtText: '旧思考' }, ...messages]
  const batches = []
  assert.equal(await streamChat({ ...input, messages: history, model: 'deepseek-v4-flash', onToolCalls: calls => batches.push(calls) }), '先检查。')
  assert.deepEqual(batches, [[call, { id: 'c2', name: 'glob', arguments: { pattern: '*' } }]])
  assert.deepEqual(requests[0].messages[1], { role: 'assistant', content: '之前答复', reasoning_content: '' })
})

test('兼容网关同 ID 对象分片合并且空正文保留，重复终包只交付一次', async t => {
  const part = (id, value, index) => ({ id, index, type: 'function', function: { name: 'write', arguments: value } })
  const a = { file: 'services/__init__.py', content: '' }
  const b = { file: 'main.py', content: 'print(1)' }
  const { input, requests } = await fixture(t, 'chat', [
    chatDelta({ tool_calls: [part('a', { file: a.file }, 0), part('b', { file: b.file }, 1)] }),
    chatDelta({ tool_calls: [part('b', { content: b.content }), part('a', { content: '' })] }, 'tool_calls')
  ], [
    chatDelta({ tool_calls: [part('a', { file: a.file }, 0)] }),
    chatDelta({ tool_calls: [part('a', a, 0)] }),
    { choices: [{ message: { tool_calls: [part('a', a)] }, finish_reason: 'tool_calls' }] }
  ], [
    chatDelta({ tool_calls: [part('a', '{"file":"services/__init__.py",', 0)] }),
    chatDelta({ tool_calls: [part('a', '"content":""}', 0)] }),
    { choices: [{ message: { tool_calls: [part('a', JSON.stringify(a))] }, finish_reason: 'tool_calls' }] }
  ])
  const write = { name: 'write', description: '写草稿', parameters: {
    type: 'object', properties: { file: { type: 'string' }, content: { type: 'string' } }, required: ['file', 'content']
  } }
  const first = { id: 'a', name: 'write', arguments: a }
  const second = { id: 'b', name: 'write', arguments: b }
  const batches = []
  for (let i = 0; i < 3; i++)
    await streamChat({ ...input, tools: [write], onToolCalls: calls => batches.push(calls) })
  assert.deepEqual(batches, [[first, second], [first], [first]])
  assert.equal(requests.length, 3)
})

test('网关混用调用身份、覆盖参数、终包删参或无归属对象分片时整批拒绝，不重试', async t => {
  const part = (id, value, index = 0) => ({ id, index, function: { name: 'glob', arguments: value } })
  const delta = (...tool_calls) => chatDelta({ tool_calls })
  const full = (...tool_calls) => ({ choices: [{ message: { tool_calls }, finish_reason: 'tool_calls' }] })
  const ok = part('c1', args)
  const cases = [
    [delta(null)],
    [chatDelta({ tool_calls: {} })],
    [delta(part('c1', '{"pattern":')), delta(part('c2', '"*"}'))],
    [delta(ok), delta(part('c2', args))],
    [delta(ok), delta(part('c1', args, 1))],
    [delta(ok, part('c2', args))],
    [delta(ok), delta(part('c1', { pattern: '*' }))],
    [delta(ok), delta(part(undefined, {}))],
    [delta(part(undefined, {})), delta(ok)],
    [delta(ok), delta(part('c1', raw))],
    [delta(ok), full(part('c1', {}))],
    [delta(part('c1', raw)), full(part('c1', '{}'))],
    [delta(ok, part('c2', args, 1)), full(ok)],
    [delta(ok, part('c2', args, 1)), delta({ function: { arguments: '{}' } })]
  ]
  const { input, requests } = await fixture(t, 'chat', ...cases.map(stream => [...stream, null]))
  let dispatched = 0
  for (const _ of cases)
    await assert.rejects(streamChat({ ...input, onToolCalls: () => dispatched++ }), { code: 'TOOL_PROTOCOL', message: /未执行/ })
  assert.equal(dispatched, 0)
  assert.equal(requests.length, cases.length)
})

test('残缺、无权、被拒绝、ID 重复或达到上限时整批不执行，付费请求不重发', async t => {
  const choice = (tool_calls, finish_reason) => ({ choices: [{ message: { tool_calls }, finish_reason }] })
  const bad = [
    [chatDelta({ tool_calls: [chatCall] })], choice([chatCall, chatCall]), choice([chatCall], 'length'),
    choice([chatCall], 'content_filter'), choice([{ ...chatCall, function: { name: 'glob', arguments: '{' } }]),
    choice([{ ...chatCall, function: { name: 'write', arguments: '{}' } }])
  ]
  const { input, requests } = await fixture(t, 'chat', ...bad)
  let dispatched = 0
  for (const _ of bad) await assert.rejects(streamChat({ ...input, onToolCalls: () => dispatched++ }), /未执行|上限/)
  assert.equal(dispatched, 0)
  assert.equal(requests.length, bad.length)
})

test('普通对话和内置模型都不发送 API 工具定义', async t => {
  const { input, requests } = await fixture(t, 'chat', cases.chat.answer, cases.chat.answer)
  await streamChat({ ...input, tools: undefined })
  await streamChat({ ...input, localEngine: true })
  assert.ok(requests.every(body => !('tools' in body)))
})

test('Gemini 在流式请求降级到完整 JSON 时接受无结束原因的结果，保留真实 ID', async t => {
  const part = { ...geminiPart, functionCall: { ...geminiPart.functionCall, id: 'c1' } }
  const { input, requests } = await fixture(t, 'gemini',
    { candidates: [{ content: { role: 'model', parts: [part] } }] }, cases.gemini.answer)
  let toolCalls
  await streamChat({ ...input, onToolCalls: calls => { toolCalls = calls } })
  assert.deepEqual(toolCalls, [call])
  await streamChat({ ...input, messages: [...messages, { role: 'assistant', content: '', toolCalls },
    { role: 'tool', toolCallId: 'c1', name: 'glob', content: '文件名' }] })
  assert.deepEqual(requests[1].contents[1].parts, [part])
  assert.equal(requests[1].contents[2].parts[0].functionResponse.id, 'c1')
})

test('网关报告结束后保持 SSE 连接，不阻塞工具执行或后续回答', async t => {
  for (const [protocol, stream, answer] of [
    ['chat', cases.chat.stream.slice(0, -1), chatDelta({content: '完成'}, 'stop')],
    ['gemini', cases.gemini.stream, {candidates: [{content: {parts: [{text:'完成'}]}, finishReason:'STOP'}]}],
    ['anthropic', cases.anthropic.stream.slice(0, -1), {content:[{type:'text',text:'完成'}], stop_reason:'end_turn'}],
    ['responses', cases.responses.stream, {type:'response.completed',response:{output_text:'完成'}}]
  ]) {
    const keep = packets => Object.assign([...packets], {keepOpen: true})
    const { input, requests } = await fixture(t, protocol, keep(stream), keep([answer]))
    const progress = [], calls = []
    const opts = {...input, signal: AbortSignal.timeout(2500),
      onToolProgress: step => progress.push(step), onToolCalls: batch => calls.push(batch)}
    assert.equal(await streamChat(opts), '')
    assert.equal(calls.length, 1)
    assert.deepEqual(calls[0][0].arguments, args)
    assert.deepEqual(progress.map(step => step.name), ['glob'])
    assert.equal(await streamChat(opts), '完成')
    assert.equal(requests.length, 2)
  }
})

test('工具收取时每次调用只通报已声明的名称和序号，参数不进入进度，残缺时不交付', async t => {
  const first = { ...chatCall, index: 0 }
  const second = { ...chatCall, index: 1, id:'c2', function:{name:'glob',arguments:'{"pattern":'} }
  const { input, requests } = await fixture(t, 'chat', Object.assign([
    chatDelta({reasoning_content:'同一分片内的推理',tool_calls:[first, second]}),
    chatDelta({tool_calls:[{index:1, function:{arguments:'"unfinished'}}]}, 'tool_calls')
  ], {keepOpen:true}))
  const seen = []
  await assert.rejects(streamChat({...input, signal:AbortSignal.timeout(2500),
    onToolProgress: event => seen.push(event), onReasoning: () => seen.push('思考中'),
    onToolCalls: () => assert.fail('残缺的工具请求不应执行')}),
    {code:'TOOL_PROTOCOL'})
  assert.deepEqual(seen, [{name:'glob',index:0}, {name:'glob',index:1}])
  assert.equal(requests.length, 1)
})

test('工具参数到达后，空增量、心跳和重复元数据不会刷新空闲计时', () => {
  const steps = []
  const reader = toolReader({provider:{ protocol:'chat' }, tools:[tool], onToolProgress:step => steps.push(step)}, {})
  const frame = value => chatDelta({tool_calls:[{...chatCall, index:0, function:{name:'glob',arguments:value}}]})
  assert.equal(reader.feed(frame('{"pattern":')), true)
  assert.equal(reader.feed(chatDelta({})), false)
  assert.equal(reader.feed({choices:[]}), false)
  assert.equal(reader.feed(frame('')), false)
  assert.equal(reader.feed(frame('"*"}')), true)
  assert.equal(reader.feed(chatDelta({}, 'tool_calls')), false)
  assert.deepEqual(steps, [{name:'glob',index:0}])
})

test('Responses 终包核对已收到的调用，不能悄悄漏掉文件名、改写参数或丢掉整项', async t => {
  const data = {filePath:'main.js', content:'export const n = 1'}
  const write = { ...respCall, name:'write', arguments:JSON.stringify(data) }
  const start = [
    {type:'response.output_item.added',output_index:1,item:{...write,id:'item_1',arguments:''}},
    {type:'response.function_call_arguments.delta',item_id:'item_1',delta:write.arguments}
  ]
  const finish = (...output) => ({type:'response.completed',response:{status:'completed',output}})
  const missing = {...write, arguments:JSON.stringify({content:data.content})}
  const {input,requests} = await fixture(t,'responses',
    [...start,finish(missing)],
    [...start,{type:'response.function_call_arguments.done',output_index:1,arguments:missing.arguments},finish(missing)],
    [...start,{type:'response.output_item.done',output_index:1,item:missing},finish(missing)],
    [...start,finish({...write,call_id:'new'})],
    [...start,finish()],
    [...start,finish({...write,arguments:undefined})])
  const received = []
  const opts = {...input,tools:[{name:'write',parameters:{type:'object'}}],onToolCalls:batch => received.push(batch)}
  for (let i = 0; i < 5; i++) await assert.rejects(streamChat(opts), {code:'TOOL_PROTOCOL'})
  assert.deepEqual(received, [])
  await streamChat(opts)
  assert.deepEqual(received, [[{name:'write',id:write.call_id,arguments:data}]])
  assert.equal(requests.length, 6)
})
