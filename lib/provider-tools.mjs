// Keep protocol-specific continuations on the live calls only. They don't
// belong in stored messages or in the next turn (possibly another provider).
const continuations = new WeakMap()
const scope = ({ provider, model }) => JSON.stringify([provider.protocol, provider.baseUrl, provider.id, model])
const enabled = opts => !opts.localEngine && Array.isArray(opts.tools) && opts.tools.length > 0
const malformed = () => { throw Object.assign(new Error('API 返回的工具调用不完整或无效，未执行。'), { code: 'TOOL_PROTOCOL' }) }

function declarations(protocol, tools) {
  if (protocol === 'gemini') return [{
    functionDeclarations: tools.map(({ name, description, parameters }) =>
      ({ name, description, parametersJsonSchema: parameters }))
  }]
  return tools.map(({ name, description, parameters }) => {
    if (protocol === 'anthropic') return { name, description, input_schema: parameters }
    if (protocol === 'responses') return { type: 'function', name, description, parameters, strict: false }
    return { type: 'function', function: { name, description, parameters } }
  })
}

function replay(protocol, { content, toolCalls }, results, metadata, deepseek) {
  const blocks = metadata?.blocks ?? []
  if (protocol === 'anthropic') return [
    { role: 'assistant', content: [...blocks, ...(content ? [{ type: 'text', text: content }] : []),
      ...toolCalls.map(c => ({ type: 'tool_use', id: c.id, name: c.name, input: c.arguments }))] },
    { role: 'user', content: results.map(m => ({ type: 'tool_result', tool_use_id: m.toolCallId, content: m.content })) }
  ]
  if (protocol === 'gemini') return [
    { role: 'model', parts: [...(content ? [{text: content}] : []), ...toolCalls.map((c, i) => ({
      functionCall: { id: blocks[i]?.id, name: c.name, args: c.arguments }, thoughtSignature: blocks[i]?.thoughtSignature
    }))] },
    { role: 'user', parts: results.map((m, i) => ({
      functionResponse: { id: blocks[i]?.id, name: toolCalls[i].name, response: { output: m.content } }
    })) }
  ]
  if (protocol === 'responses') return [
    ...blocks, ...(content ? [{ role: 'assistant', content }] : []),
    ...toolCalls.map(c => ({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.arguments) })),
    ...results.map(m => ({ type: 'function_call_output', call_id: m.toolCallId, output: m.content }))
  ]
  const assistant = { role: 'assistant', content: content || null, tool_calls: toolCalls.map(c => ({
    id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments) }
  })) }
  if (deepseek || metadata?.reasoning) assistant.reasoning_content = metadata?.reasoning || ''
  return [assistant, ...results.map(m => ({ role: 'tool', tool_call_id: m.toolCallId, content: m.content }))]
}

export function providerTurns(opts, turn) {
  const { provider, messages, model } = opts
  const { protocol } = provider
  const deepseek = !opts.localEngine && protocol === 'chat' &&
    (enabled(opts) || messages.some(m => m.toolCalls?.length)) &&
    [provider.vendor, provider.id, provider.baseUrl, model].some(value => /deepseek/i.test(value))
  const turns = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (m.role === 'system') continue
    if (m.role === 'tool') malformed()
    if (m.role === 'assistant' && m.toolCalls?.length) {
      const metadata = continuations.get(m.toolCalls[0])
      if (opts.localEngine || (metadata && metadata.scope !== scope(opts))) malformed()
      const results = m.toolCalls.map(call => {
        const result = messages[++i]
        if (result?.role !== 'tool' || result.toolCallId !== call.id) malformed()
        return result
      })
      turns.push(...replay(protocol, m, results, metadata, deepseek))
    } else {
      const message = turn(protocol, m)
      // Previous turns can come from different models. Never forward their
      // displayed thoughts to satisfy a required protocol field.
      if (deepseek && m.role === 'assistant') message.reasoning_content = ''
      turns.push(message)
    }
  }
  return turns
}

// Standard streams split a JSON string by index. Some gateways instead
// send objects. Merge their fields only when both fragments identify the same
// call. A final message is a snapshot and must not discard earlier arguments.
function collectArguments(call, args, id, snapshot) {
  const prior = call.args
  if (args == null) {
    if (snapshot && prior != null) malformed()
    return
  }
  if (typeof args !== 'string' && (typeof args !== 'object' || Array.isArray(args))) malformed()
  if (prior == null || prior === '') {
    call.args = args
    call.objectId = typeof args === 'object' ? id : undefined
    return
  }
  if (typeof prior === 'string' && typeof args === 'string') {
    if (snapshot && !args.startsWith(prior)) malformed()
    call.args = snapshot ? args : prior + args
    return
  }
  if (typeof prior === 'string' || typeof args === 'string' || !id || id !== call.objectId) malformed()
  for (const [key, value] of Object.entries(prior)) {
    if (Object.hasOwn(args, key) ? JSON.stringify(args[key]) !== JSON.stringify(value) : snapshot) malformed()
  }
  call.args = { ...prior, ...args }
}

// Collect a complete batch, including interleaved argument fragments. Nothing
// is handed to the agent until the entire reply has completed successfully.
export function toolReader(opts, data) {
  if (!enabled(opts)) return
  const { protocol } = opts.provider
  data.tools = declarations(protocol, opts.tools)
  // Some compatible endpoints ignore or reject this option. Limit it to
  // OpenAI itself and give other providers the same instruction in the prompt.
  if (opts.singleWrite && (protocol === 'chat' || protocol === 'responses') &&
      URL.parse(opts.provider.baseUrl)?.hostname === 'api.openai.com' &&
      opts.tools.some(t => t.name === 'write' || t.name === 'edit')) data.parallel_tool_calls = false
  const calls = new Map(), blocks = new Map(), chatIndices = new Map()
  let reasoning = '', complete = false, incomplete = false
  const receipts = new Map()
  let progressed

  // A write can take thousands of deltas. Only report the declared tool name
  // once, never its arguments. Empty deltas after a call are not progress.
  function collect(key, call) {
    calls.set(key, call)
    const identity = protocol === 'responses' ? call.id ?? key : key
    const prior = receipts.get(identity)
    const size = typeof call.args === 'string' ? call.args.length : Object.keys(call.args ?? {}).length
    if (!prior || size > prior.size || call.name !== prior.name) progressed = true
    const notice = prior ?? { index: Number.isSafeInteger(key) ? key : receipts.size }
    notice.size = Math.max(notice.size ?? 0, size)
    notice.name = call.name
    if (!notice.shown && opts.tools.some(t => t.name === call.name)) {
      notice.shown = true
      opts.onToolProgress?.({ name: call.name, index: notice.index })
    }
    receipts.set(identity, notice)
  }

  function chat(choice) {
    const message = choice?.delta ?? choice?.message
    if (!message) return
    const snapshot = !choice.delta
    if (snapshot) complete = true
    if (!snapshot && choice.message?.tool_calls?.length) malformed()
    if (typeof message.reasoning_content === 'string') reasoning += message.reasoning_content
    if (!snapshot && message.tool_calls == null) return
    const fragments = message.tool_calls ?? []
    if (!Array.isArray(fragments)) malformed()
    const seen = new Set()
    fragments.forEach((fragment, i) => {
      if (!fragment || typeof fragment !== 'object' || Array.isArray(fragment)) malformed()
      const { index, id, type, function: fn } = fragment
      if (type && type !== 'function') malformed()
      if (id != null && typeof id !== 'string') malformed()
      if (fn?.name != null && typeof fn.name !== 'string') malformed()
      if (index != null && (!Number.isSafeInteger(index) || index < 0)) malformed()
      if (index == null && !id && calls.size > 1) malformed()
      const known = chatIndices.get(id)
      const key = index ?? known ?? i
      if (seen.has(key) || (known != null && known !== key)) malformed()
      seen.add(key)
      const call = calls.get(key) || {}
      if (id) {
        if (call.id && call.id !== id) malformed()
        call.id = id
        chatIndices.set(id, key)
      }
      if (snapshot && (!id || (call.name && call.name !== fn?.name))) malformed()
      if (fn?.name && fn.name !== call.name) call.name = (call.name || '') + fn.name
      collectArguments(call, fn?.arguments, id, snapshot)
      collect(key, call)
    })
    if (snapshot && seen.size !== calls.size) malformed()
  }

  const itemIndices = new Map()
  function responses(p) {
    function item(value, key) {
      if (value.type === 'reasoning' && value.encrypted_content) {
        blocks.set(key, { type: 'reasoning', encrypted_content: value.encrypted_content, summary: value.summary ?? [] })
      }
      if (value.type !== 'function_call') return
      if (value.status === 'incomplete' || value.status === 'failed') incomplete = true
      const call = calls.get(key) || {}
      if (call.id && value.call_id && value.call_id !== call.id) malformed()
      if (call.name && value.name && value.name !== call.name) malformed()
      call.id = value.call_id ?? call.id
      call.name = value.name ?? call.name
      if (value.arguments !== undefined) collectArguments(call, value.arguments, call.id, true)
      collect(key, call)
    }
    const ref = p.item_id ?? p.item?.id
    const key = p.output_index ?? itemIndices.get(ref) ?? ref ?? 0
    if (ref) {
      if (itemIndices.has(ref) && itemIndices.get(ref) !== key) malformed()
      itemIndices.set(ref, key)
    }
    if (p.item) item(p.item, key)
    if (p.type === 'response.function_call_arguments.delta' || p.type === 'response.function_call_arguments.done') {
      const call = calls.get(key) || {}
      if (p.arguments !== undefined) collectArguments(call, p.arguments, call.id, true)
      else if (p.delta !== undefined) collectArguments(call, p.delta, call.id, false)
      collect(key, call)
    }
    const result = p.response ?? p
    if (p.type === 'response.incomplete' || ['incomplete', 'cancelled'].includes(result.status)) incomplete = true
    if (p.type === 'response.completed' || (p.output && (!p.status || p.status === 'completed'))) {
      complete = true
      // A gateway may omit repeated argument bodies, but an explicit final
      // output list must still account for every call already received.
      if (Array.isArray(result.output) && (calls.size || result.output.some(o => o.type === 'function_call'))) {
        const pending = new Map(calls)
        const byId = new Map()
        for (const [index, call] of pending) if (call.id) byId.set(call.id, index)
        calls.clear()
        blocks.clear()
        result.output.forEach((value, index) => {
          if (value.type === 'function_call') {
            if (!value.call_id) malformed()
            const position = byId.get(value.call_id) ?? (pending.has(value.id) ? value.id : index)
            if (pending.has(position)) {
              calls.set(index, pending.get(position))
              pending.delete(position)
            }
          }
          item(value, index)
        })
        if (pending.size) malformed()
      }
    }
  }

  function anthropic(p) {
    function block(b, index) {
      if (b.type === 'tool_use') collect(index, { id: b.id, name: b.name, args: b.input })
      if (b.type === 'thinking') blocks.set(index, { type: b.type, thinking: b.thinking || '', signature: b.signature || '' })
      if (b.type === 'redacted_thinking') blocks.set(index, { type: b.type, data: b.data })
    }
    if (Array.isArray(p.content)) { complete = true; p.content.forEach(block) }
    if (p.type === 'message_stop') complete = true
    const index = p.index ?? 0
    if (p.type === 'content_block_start') block(p.content_block, index)
    if (p.type !== 'content_block_delta') return
    const b = blocks.get(index)
    if (b && p.delta.type === 'thinking_delta') b.thinking += p.delta.thinking
    if (b && p.delta.type === 'signature_delta') b.signature += p.delta.signature
    if (p.delta.type === 'input_json_delta') {
      const call = calls.get(index)
      if (!call) malformed()
      call.args = (typeof call.args === 'string' ? call.args : '') + p.delta.partial_json
      collect(index, call)
    }
  }

  function gemini(candidate) {
    for (const part of candidate?.content?.parts ?? []) {
      const fn = part.functionCall
      if (!fn || part.thought === true) continue
      if (fn.willContinue || fn.partialArgs) malformed()
      const key = calls.size
      blocks.set(key, { id: fn.id, thoughtSignature: part.thoughtSignature })
      collect(key, { id: fn.id ?? 'call_' + key, name: fn.name, args: fn.args ?? {} })
    }
  }

  return {
    feed(packet) {
      progressed = false
      if (protocol === 'chat') chat(packet.choices?.[0])
      if (protocol === 'responses') responses(packet)
      if (protocol === 'anthropic') anthropic(packet)
      if (protocol === 'gemini') gemini(packet.candidates?.[0])
      return progressed
    },
    async finish(reason, done, json) {
      if (!calls.size) return false
      if (incomplete || (!complete && !reason && !done && !(json && protocol === 'gemini')) ||
          (reason && !['tool_calls', 'stop', 'tool_use', 'end_turn', 'STOP'].includes(reason))) malformed()
      const ids = new Set()
      // A parallel call may receive its first fragment before an earlier one.
      // Replay in protocol order so dependent workspace operations stay ordered.
      const keys = [...calls.keys()]
      if (keys.every(Number.isSafeInteger)) keys.sort((a, b) => a - b)
      const batch = keys.map(key => {
        const { id, name } = calls.get(key)
        let { args } = calls.get(key)
        if (typeof id !== 'string' || !id || ids.has(id)) malformed()
        ids.add(id)
        if (typeof name !== 'string' || !/^[\w.-]{1,128}$/.test(name)) malformed()
        if (typeof args === 'string') {
          try { args = JSON.parse(args) } catch { malformed() }
        }
        if (!args || Array.isArray(args) || typeof args !== 'object') malformed()
        return { id, name, arguments: args }
      })
      // An unsupported function invalidates the entire batch. Only a client
      // with a rejection handler may return errors against the original IDs.
      const invalid=batch.some(call=>!opts.tools.some(t=>t.name===call.name))
      if (invalid&&!opts.onRejectedCalls) throw new Error('API 请求了本轮未提供的工具，未执行。')
      if (!opts.onToolCalls) throw new Error('当前请求没有工具处理程序，未执行。')
      continuations.set(batch[0], { scope: scope(opts), reasoning,
        blocks: Array.from(blocks.values()).filter(b => b.type !== 'thinking' || b.signature) })
      if(invalid)await opts.onRejectedCalls(batch)
      else await opts.onToolCalls(batch)
      return true
    }
  }
}
