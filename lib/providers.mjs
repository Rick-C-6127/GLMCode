import {apiThinking} from './api-thinking.mjs'
import {providerTurns,toolReader} from './provider-tools.mjs'

// These are editable starting points. The account's /models response takes
// precedence over example names, which can change as services retire models.
export const PROVIDERS = [
  ['local', '本地模型 · llama.cpp', 'chat', 'http://127.0.0.1:18281/v1', ['local-9b']],
  ['openai', 'OpenAI · Responses', 'responses', 'https://api.openai.com/v1', ['gpt-5.5', 'gpt-6.2-sol']],
  ['openai-chat', 'OpenAI · Chat Completions', 'chat', 'https://api.openai.com/v1', ['gpt-5.5', 'gpt-5.4-mini', 'gpt-4.1']],
  ['anthropic', 'Anthropic · Claude', 'anthropic', 'https://api.anthropic.com/v1', ['claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5', 'claude-sonnet-4-6']],
  ['gemini', 'Google · Gemini', 'gemini', 'https://generativelanguage.googleapis.com/v1beta', ['gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-3.5-flash']],
  ['deepseek', 'DeepSeek', 'chat', 'https://api.deepseek.com', ['deepseek-flash', 'deepseek-v4-pro']],
  ['zhipu', '智谱 · GLM', 'chat', 'https://open.bigmodel.cn/api/paas/v4', ['glm-5.4', 'glm-5.3-flash', 'glm-4.7']],
  ['qwen', '阿里云百炼 · 千问', 'chat', 'https://dashscope.aliyuncs.com/compatible-mode/v1', ['qwen-plus', 'qwen-flash', 'qwen3-coder-plus']],
  ['moonshot', '月之暗面 · Kimi', 'chat', 'https://api.moonshot.cn/v1', ['kimi-k3.1-pro', 'kimi-k2.5']],
  ['siliconflow', '硅基流动', 'chat', 'https://api.siliconflow.cn/v1', ['deepseek-ai/DeepSeek-V4-Flash', 'Qwen/Qwen3-8B']],
  ['ollama', 'Ollama', 'chat', 'http://127.0.0.1:11434/v1', ['qwen3:8b', 'qwen2.5-coder:7b']],
  ['xai', 'xAI · Grok', 'responses', 'https://api.x.ai/v1', ['grok-4.7']],
  ['mistral', 'Mistral AI', 'chat', 'https://api.mistral.ai/v1', ['mistral-small-latest', 'mistral-large-latest']],
  ['groq', 'Groq', 'chat', 'https://api.groq.com/openai/v1', ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']],
  ['openrouter', 'OpenRouter', 'chat', 'https://openrouter.ai/api/v1', ['openrouter/auto']],
  ['custom', '自定义 · OpenAI 兼容', 'chat', '', []]
].map(([id, name, protocol, baseUrl, models]) => ({ id, name, protocol, baseUrl, models }))

const protocols = ['chat', 'responses', 'anthropic', 'gemini']

function endpoint({ baseUrl, protocol, apiKey = '' }) {
  if (!protocols.includes(protocol)) throw new Error('请选择支持的 API 协议。')
  let url
  try { url = new URL(baseUrl) } catch { throw new Error('请填写有效的 API 基础地址。') }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('API 地址应使用 HTTP(S)，不可包含账号、密钥、查询参数或片段。')
  }
  const headers = { Accept: 'application/json' }
  const key = apiKey.trim()
  if (protocol === 'anthropic') headers['anthropic-version'] = '2023-06-01'
  if (key) {
    if (protocol === 'anthropic') headers['x-api-key'] = key
    else if (protocol === 'gemini') headers['x-goog-api-key'] = key
    else headers.Authorization = 'Bearer ' + key
  }
  return { base: url.href.replace(/\/+$/, ''), headers }
}

function timedSignal(signal, ms) {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

function errorText(payload, provider) {
  const error = payload?.error ?? payload?.response?.error ?? payload
  let text = typeof error === 'string' ? error : error?.message || error?.detail || ''
  const key = provider.apiKey?.trim()
  if (key) text = String(text).replaceAll(key, '[已隐藏]')
  return String(text).replace(/\s+/g, ' ').trim().slice(0, 350)
}

function serviceFailure(payload,provider,httpStatus=0) {
  const detail=payload?.error??payload?.response?.error??payload
  const message=errorText(payload,provider)
  const code=[detail?.code,detail?.type,detail?.status].join(' ')
  const overflow=/context_length_exceeded|exceed_context_size_error|context_window_exceeded|prompt_too_long|input_too_long|context_too_long/i.test(code)||
    /maximum context length|(?:request|input|prompt|tokens?).{0,40}exceeds?.{0,25}(?:context|token limit|maximum input)|context (?:window|length|size).{0,28}(?:exceed|too (?:long|large)|overflow)|prompt is too long|input token count.{0,15}exceeds|上下文.{0,10}(?:超出|过长|不足|溢出|超限)|超过.{0,10}上下文/.test(message.toLowerCase())
  if(overflow&&[0,400,413,422].includes(httpStatus)){
    const err=generationError('CONTEXT_LIMIT','模型可用上下文不足。')
    const size=Number(detail?.n_ctx??detail?.max_context_length??message.match(/maximum context length (?:is |of )?([\d,]+)/i)?.[1]?.replaceAll(',',''))
    if(Number.isInteger(size)&&size>=512&&size<=1048576)err.window=size
    return err
  }
  return new Error((httpStatus?'模型服务 HTTP '+httpStatus+' ':'')+(message||'模型服务未能完成请求。'))
}

// Only explicit overload responses can be retried. A gateway timeout, dropped
// connection or error inside a 200 stream may already have incurred charges.
function busyDelay(response,payload){
  if(![429,503,529].includes(response.status))return
  const error=payload?.error??payload?.response?.error??payload
  const description=[error?.type,error?.code,error?.status,error?.message,error?.detail,
    typeof error==='string'?error:''].join(' ').replace(/[_-]/g,' ')
  if(/insufficient (?:quota|funds|balance|credits?)|billing|credit balance|payment required|quota (?:exceeded|exhausted)|exceeded your current quota|daily limit|invalid api key|unauthorized|forbidden|content filter|context length|余额不足|欠费|额度(?:不足|用尽|耗尽)|配额(?:不足|用尽|耗尽)|鉴权失败|内容过滤|上下文超限/i.test(description))return
  const after=response.headers.get('retry-after')?.trim()
  if(!after)return null
  if(/^\d+$/.test(after))return Number(after)*1000
  const until=Date.parse(after)
  return Number.isFinite(until)?Math.max(0,until-Date.now()):null
}

async function request(provider, path, signal, data) {
  const { base, headers } = endpoint(provider)
  if (data) {
    headers['Content-Type'] = 'application/json'
    if (data.stream || path.endsWith('?alt=sse')) headers.Accept = 'text/event-stream, application/json'
  }
  const response = await fetch(base + path, {
    method: data ? 'POST' : 'GET', headers, body: JSON.stringify(data),
    redirect: 'error', credentials: 'omit', signal
  }).catch(error => {
    signal.throwIfAborted()
    throw new Error('无法连接模型服务，请检查 API 基础地址、网络及本地服务状态。', { cause: error })
  })
  if (!response.ok) {
    let detail = await response.text()
    try { detail = JSON.parse(detail) } catch { /* plain text from gateways */ }
    const error=serviceFailure(detail||response.statusText,provider,response.status)
    error.httpStatus=response.status
    error.busyDelay=busyDelay(response,detail)
    throw error
  }
  return response
}

async function readJSON(response) {
  try { return await response.json() } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new Error('模型服务未返回有效的 JSON，请核对 API 协议和基础地址。')
  }
}

export async function listModels(provider, signal, inputs) {
  const detect=inputs&&(await import('./api-vision.mjs')).imageInput
  const timeout = timedSignal(signal, 30_000)
  const ids = new Set()
  const cursors = new Set()
  let path = '/models'
  for (;;) {
    const result = await readJSON(await request(provider, path, timeout))
    if (result.error) throw new Error(errorText(result, provider) || '模型列表读取失败。')
    const items = result.data ?? result.models ?? result
    if (!Array.isArray(items)) throw new Error('此服务没有返回模型列表，请手动填写模型 ID。')
    for (const item of items) {
      const methods = item?.supportedGenerationMethods
      if (provider.protocol === 'gemini' && Array.isArray(methods) && !methods.includes('generateContent')) continue
      let id = typeof item === 'string' ? item : item?.id ?? item?.name
      if (typeof id !== 'string') continue
      if (provider.protocol === 'gemini') id = id.replace(/^models\//, '')
      if (id.trim()) ids.add(id.trim())
      if(detect&&id.trim()){
        const input=detect(item)
        if(input)inputs[id.trim()]=input
      }
    }
    if (result.nextPageToken) path = '/models?pageToken=' + encodeURIComponent(result.nextPageToken)
    else if (result.has_more && result.last_id) {
      path = '/models?' + (provider.protocol === 'anthropic' ? 'after_id=' : 'after=') + encodeURIComponent(result.last_id)
    } else break
    if (cursors.has(path) || cursors.size >= 100) throw new Error('模型列表分页异常，请手动填写模型 ID。')
    cursors.add(path)
  }
  return [...ids]
}

const numeric = (value, min, max) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined

// Forward inline image data only. Never load a path or URL from conversation text.
function imagePart(protocol, image) {
  const url = image?.url
  const match = typeof url === 'string' && /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(url)
  if (!match || match[2].length % 4 !== 0) throw new Error('请添加有效的 PNG、JPEG 或 WebP 图片。')
  const [, mimeType, data] = match
  if (protocol === 'anthropic') return { type: 'image', source: { type: 'base64', media_type: mimeType, data } }
  if (protocol === 'gemini') return { inlineData: { mimeType, data } }
  if (protocol === 'responses') return { type: 'input_image', image_url: url }
  return { type: 'image_url', image_url: { url } }
}

function turn(protocol, { role, content, images = [] }) {
  if (!Array.isArray(images) || (images.length && role !== 'user')) throw new Error('请将图片附到用户消息中。')
  if (!images.length && protocol !== 'gemini') return { role, content }
  const parts = images.map(image => imagePart(protocol, image))
  if (protocol === 'gemini') {
    if (content) parts.push({ text: content })
    return { role: role === 'assistant' ? 'model' : 'user', parts }
  }
  if (content) {
    const text = { type: protocol === 'responses' ? 'input_text' : 'text', text: content }
    if (protocol === 'anthropic') parts.push(text)
    else parts.unshift(text)
  }
  return { role, content: parts }
}

// Built-in llama.cpp counts reasoning and the final answer against the same
// ceiling. Reserve at least two thirds for the answer, even with short windows.
export function localThinkingBudget(effort,limit,fast) {
  if(fast===true||limit<96)return 0
  // Only the explicit switch opts low/medium in. Older callers without it
  // still use both levels for direct answers. Scale in 1:2:3 steps on short turns.
  if(fast===false&&effort==='low')return Math.min(64,Math.floor(limit/12))
  if(fast===false&&effort==='medium')return Math.min(128,Math.floor(limit/6))
  if(effort==='high')return Math.min(192,Math.floor(limit/4))
  if(effort==='xhigh')return Math.min(384,Math.floor(limit/3))
  if(effort==='max')return Math.min(512,Math.floor(limit/3))
  if(effort==='ultra')return Math.min(768,Math.floor(limit/3))
  return 0
}
function buildRequest(opts) {
  const { provider: { protocol }, messages, topK, repeatPenalty } = opts
  const model = opts.model?.trim()
  if (!model) throw new Error('请选择模型或填写模型 ID。')
  if (!Array.isArray(messages) || !messages.length) throw new Error('对话内容为空。')
  const selected = ['low','medium','high','xhigh','max','ultra'].includes(opts.effort) ? opts.effort : 'medium'
  const deeper = opts.fast!==true && !['low','medium'].includes(selected)
  const stream = opts.stream !== false
  // Zero explicitly selects the API default. Undefined fields are omitted
  // from the JSON request. Anthropic requires max_tokens even in this mode.
  const automatic = !opts.localEngine && opts.maxTokens === 0
  const limit = automatic ? undefined : opts.localEngine && opts.maxTokens === 0 ? -1 :
    Math.floor(numeric(opts.maxTokens, 1, 2 ** 31 - 1) ?? 2048)
  const budgetLimit = limit ?? 4096
  const temperature = numeric(opts.temperature, 0, 2)
  const topP = numeric(opts.topP, 0, 1)
  const system = messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n')
  const turns = providerTurns(opts, turn)
  const sampling = { temperature, top_p: topP }
  const {provider}=opts
  const mode=Object.hasOwn(provider.modelThinking||{},model)?provider.modelThinking[model]:'auto'
  const thinking=opts.localEngine?null:apiThinking({protocol,vendor:provider.vendor||provider.id,model,effort:selected,fast:opts.fast,limit:budgetLimit,mode})
  if (protocol === 'anthropic') {
    const data = { model, stream, max_tokens: budgetLimit, system: system || undefined, messages: turns }
    Object.assign(data,thinking?.fields)
    // Modern Claude versions reject sampling controls. Older versions
    // typically accept only one of temperature and top_p per request.
    if (!thinking?.omitSampling&&!/^claude-(?:opus-4-[78]|\w+-5)/.test(model)) {
      if (temperature !== undefined) data.temperature = Math.min(1, temperature)
      else data.top_p = topP
      data.top_k = Number.isInteger(topK) && topK > 0 ? topK : undefined
    }
    return ['/messages', data]
  }
  if (protocol === 'gemini') {
    const id = model.replace(/^models\//, '')
    if (!/^[\w.-]+$/.test(id) || id === '.' || id === '..') throw new Error('请填写有效的 Gemini 模型 ID。')
    const generationConfig = { maxOutputTokens: limit }
    Object.assign(generationConfig,thinking?.fields)
    if (!thinking?.omitSampling) {
      Object.assign(generationConfig, { temperature, topP })
      if (Number.isInteger(topK) && topK > 0 && id.startsWith('gemini-2.5-')) generationConfig.topK = topK
    }
    const data = {
      contents: turns,
      systemInstruction: system ? { parts: [{ text: system }] } : undefined, generationConfig
    }
    return ['/models/' + id + (stream ? ':streamGenerateContent?alt=sse' : ':generateContent'), data]
  }
  if (protocol === 'responses') {
    const data = { model, stream, store: false, instructions: system || undefined, input: turns, max_output_tokens: limit }
    Object.assign(data,thinking?.fields)
    if (!thinking?.omitSampling&&!model.startsWith('grok-')) Object.assign(data, sampling)
    return ['/responses', data]
  }
  const data = {
    model, stream,
    messages: system ? [{ role: 'system', content: system }, ...turns] : turns
  }
  Object.assign(data,thinking?.fields)
  if (/^(?:gpt-[56]|o[134](?:-|$))/.test(model)||mode==='openai'||mode==='effort') {
    data.max_completion_tokens = limit
  } else {
    data.max_tokens = limit
    if (mode==='auto'&&(model === 'local-9b' || model === 'local-2b' || opts.provider.id === 'local')) {
      data.chat_template_kwargs = { enable_thinking: deeper }
      if(opts.localEngine){
        data.reasoning_budget_tokens=localThinkingBudget(selected,limit===-1?4096:limit,opts.fast)
        data.chat_template_kwargs.enable_thinking=data.reasoning_budget_tokens>0
      }
      data.top_k = Number.isInteger(topK) && topK >= 0 ? topK : undefined
      data.repeat_penalty = numeric(repeatPenalty, 0, 5)
    }
    if (!thinking?.omitSampling&&!/^(?:kimi-|deepseek-reasoner|(?:openai\/)?gpt-oss)/i.test(model)) {
      Object.assign(data, sampling)
    }
  }
  return ['/chat/completions', data]
}

// A Unicode character, line ending or JSON record can span TCP packets.
// Keep the unfinished line between reads and join SSE data fields per event.
async function* parseEvents(body, usage) {
  let pending = ''
  let event = ''
  let fields = []
  let finished = false
  function* consume(line) {
    if (line === '') {
      const value = fields.join('\n').trim()
      const type = event
      fields = []
      event = ''
      if (!value) return
      if (value === '[DONE]') { finished = false; yield null; return }
      let record
      try { record = JSON.parse(value) } catch {
        throw new Error('模型服务返回了损坏的流式数据，请核对协议后重试。')
      }
      if (type && record && !record.type) record.type = type
      if (usage) finished = !!record?.choices?.[0]?.finish_reason
      yield record
    } else if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) fields.push(line.slice(5).trimStart())
    else if (/^\s*[\[{]/.test(line)) { // Some gateways use newline-delimited JSON.
      fields.push(line)
      yield* consume('')
    }
  }
  // Chat gateways sometimes append an extra usage-only event to the final
  // choice. Read it only if it is already buffered. Never wait for another
  // packet after finish_reason, or let a malformed trailer fail the answer.
  function bufferedUsage(lines, start) {
    try {
      for(let i=start;i<lines.length;i++){
        for(const packet of consume(lines[i])){
          if(packet?.usage&&!packet.choices?.length)usage.feed(packet)
          return
        }
      }
    } catch { /* Optional trailer: keep the counts from the response. */ }
  }
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    pending += chunk
    const lines = pending.split(/\r\n|\n|\r(?!$)/)
    pending = lines.pop()
    let index=0
    try {
      while(index<lines.length)yield* consume(lines[index++])
    } finally {
      if(finished&&index<lines.length)bufferedUsage(lines,index)
    }
  }
  if (pending) yield* consume(pending.replace(/\r$/, ''))
  yield* consume('')
}

// Even when stream=true, a reverse proxy can return one complete JSON
// object. Treat this as a single delta and never resend a billable request.
function jsonResponse(response, stream) {
  const type = response.headers.get('content-type')?.toLowerCase() ?? ''
  return type.includes('application/json') || (!stream && !type.includes('event-stream'))
}

async function* packets(response, json, usage) {
  if (!response.body) throw new Error('模型服务的响应为空。')
  if (json) {
    const value = await readJSON(response)
    yield* Array.isArray(value) ? value : [value]
  } else yield* parseEvents(response.body, usage)
}

function visibleParts(parts) {
  if (typeof parts === 'string') return parts
  if (!Array.isArray(parts)) return ''
  return parts.map(part => {
    if (part.thought || (part.type && !['text', 'output_text', 'refusal'].includes(part.type))) return ''
    return part.text ?? part.refusal ?? ''
  }).join('')
}

// Some compatible gateways echo the input before the answer. A role often
// appears only on the opening event, so track it for this request, before
// dispatching text, thought summaries or tool fragments.
const assistantRole = role => role == null || role === '' || /^(assistant|model)$/i.test(role)
function assistantPackets(protocol) {
  let speaker
  const excluded = new Set()
  function visibleItem(role, id, index) {
    const slot = index != null ? '#' + index : id == null ? '#0' : null
    if (assistantRole(role) && !excluded.has(id) && !excluded.has(slot)) return true
    if (id != null) excluded.add(id)
    if (slot != null) excluded.add(slot)
    return false
  }
  return packet => {
    if (protocol === 'responses') {
      // Responses may interleave several output items and then repeat all
      // of them in one aggregate. Keep tool and reasoning indices intact.
      const item = packet.item
      if (item?.type === 'message' || /^response\.(output_text|refusal|content_part)\./.test(packet.type)) {
        if (!visibleItem(item?.role ?? packet.role, packet.item_id ?? item?.id, packet.output_index)) return {}
      }
      const result = packet.response ?? packet
      if (!assistantRole(result.role)) return {}
      if (Array.isArray(result.output)) {
        const output = result.output.map((entry, index) =>
          entry.type === 'message' && !visibleItem(entry.role, entry.id, index) ? {type:'message', content:[]} : entry)
        if (excluded.size) {
          const clean = {...result, output, output_text:undefined}
          return packet.response ? {...packet, response:clean} : clean
        }
      } else if (excluded.size && result.output_text != null) return {}
      return packet
    }
    if (protocol === 'chat') {
      const choice = packet.choices?.[0]
      if (choice?.message) speaker = undefined
      speaker = choice?.delta?.role || choice?.message?.role || choice?.role || packet.role || speaker
    } else if (protocol === 'anthropic') {
      if (packet.type === 'message_start' || Array.isArray(packet.content)) speaker = undefined
      speaker = packet.message?.role || packet.role || speaker
    } else if (protocol === 'gemini') {
      speaker = packet.candidates?.[0]?.content?.role || packet.role || speaker
    }
    return assistantRole(speaker) ? packet : {}
  }
}

function extractText(protocol, packet, received) {
  if (protocol === 'gemini') return visibleParts(packet.candidates?.[0]?.content?.parts)
  if (protocol === 'anthropic') {
    if (packet.type === 'content_block_delta' && packet.delta?.type === 'text_delta') return packet.delta.text
    if (packet.type === 'content_block_start') return visibleParts([packet.content_block])
    return visibleParts(packet.content)
  }
  if (protocol === 'responses') {
    if (['response.output_text.delta', 'response.refusal.delta'].includes(packet.type)) return packet.delta
    // The completed event repeats the entire answer, including streamed text.
    if (received) return ''
    if (packet.type === 'response.output_text.done') return packet.text
    const result = packet.response ?? packet
    return result.output_text ?? result.output?.filter(item => item.type === 'message')
      .map(item => visibleParts(item.content)).join('')
  }
  const choice = packet.choices?.[0]
  const message = choice?.delta ?? choice?.message
  return visibleParts(message?.content) || message?.refusal || choice?.text
}

function generationError(code,message) {
  return Object.assign(new Error(message),{code})
}

// Progress is independent of displayable summaries and always contains state only.
function reasoningSignal(protocol, packet) {
  if (protocol === 'responses') return packet.item?.type === 'reasoning' ||
    /^response\.reasoning(?:_text|_summary_text|_summary_part)?\./.test(packet.type)
  if (protocol === 'anthropic') return packet.delta?.type === 'thinking_delta' ||
    ['thinking','redacted_thinking'].includes(packet.content_block?.type)
  if (protocol === 'gemini') return packet.candidates?.[0]?.content?.parts?.some(part=>part.thought===true)
  const delta=packet.choices?.[0]?.delta
  return !!(delta?.reasoning_content||delta?.reasoning)
}

// Full responses and usage-only chunks can indicate reasoning without a
// live reasoning event. Keep this diagnostic separate from UI progress.
function recordedReasoning(packet) {
  const result = packet.response ?? packet
  const message = packet.choices?.[0]?.message
  return !!(message?.reasoning_content || message?.reasoning ||
    result.usage?.completion_tokens_details?.reasoning_tokens > 0 ||
    result.usage?.output_tokens_details?.reasoning_tokens > 0 ||
    packet.usageMetadata?.thoughtsTokenCount > 0 ||
    (Array.isArray(result.output) && result.output.some(item => item?.type === 'reasoning')) ||
    (Array.isArray(packet.content) && packet.content.some(item => ['thinking','redacted_thinking'].includes(item?.type))))
}

// Only explicitly exposed display fields are eligible. Never inspect opaque
// payloads, signatures, reasoning_text, hidden blocks or tags in answer text.
function displayReader(protocol,send,left=16384){
  let received=false,lastSequence=-1
  const parts=new Set(),blockedBlocks=new Set()
  const masked=new Set(['omitted','hidden','redacted','private','encrypted'])
  const allowed=value=>value&&!value.hidden&&!value.redacted&&!value.private&&!value.encrypted&&
    !masked.has(value.display)&&!masked.has(value.visibility)&&value.visible!==false
  function push(text,part=0,complete=false){
    if(!left||typeof text!=='string'||!text||complete&&parts.has(part))return
    const chunk=((received&&!parts.has(part)?'\n\n':'')+text.slice(0,left)).slice(0,left)
    left-=chunk.length
    received=true
    parts.add(part)
    const visible=chunk.replace(/[\uD800-\uDBFF]$/,'').toWellFormed()
    if(visible)send(visible)
  }
  function summary(item,index){
    if(!allowed(item)||item.type!=='reasoning'||!Array.isArray(item.summary))return
    for(const [i,part] of item.summary.entries()){
      if(allowed(part)&&part.type==='summary_text')push(part.text,index+':'+i,true)
    }
  }
  return packet=>{
    if(!left||!allowed(packet))return
    if(protocol==='responses'){
      if(Number.isSafeInteger(packet.sequence_number)){
        if(packet.sequence_number<=lastSequence)return
        lastSequence=packet.sequence_number
      }
      const index=packet.output_index??0,key=index+':'+(packet.summary_index??0)
      if(packet.type==='response.reasoning_summary_text.delta')return push(packet.delta,key)
      if(packet.type==='response.reasoning_summary_text.done')return push(packet.text,key,true)
      if(packet.type==='response.reasoning_summary_part.done'&&allowed(packet.part)&&packet.part.type==='summary_text')
        return push(packet.part.text,key,true)
      if(packet.type==='response.output_item.done')return summary(packet.item,index)
      if(packet.type&&!['response.completed','response.incomplete'].includes(packet.type))return
      const result=packet.response??packet
      if(allowed(result)&&Array.isArray(result.output))result.output.forEach(summary)
    }else if(protocol==='anthropic'){
      const block=packet.content_block,index=packet.index??0
      if(packet.type==='content_block_start'){
        if(!allowed(block)||block.type==='redacted_thinking')blockedBlocks.add(index)
        else if(block.type==='thinking')push(block.thinking,index)
      }else if(packet.type==='content_block_delta'&&allowed(packet.delta)&&packet.delta.type==='thinking_delta'&&!blockedBlocks.has(index)){
        push(packet.delta.thinking,index)
      }else if(!received&&Array.isArray(packet.content)){
        packet.content.forEach((item,i)=>{if(allowed(item)&&item.type==='thinking')push(item.thinking,i)})
      }
    }else if(protocol==='gemini'){
      const candidate=packet.candidates?.[0]
      if(!allowed(candidate)||!allowed(candidate.content))return
      const items=candidate.content.parts
      if(Array.isArray(items))for(const part of items)if(allowed(part)&&part.thought===true)push(part.text)
    }else if(protocol==='chat'){
      const choice=packet.choices?.[0]
      if(!allowed(choice))return
      const message=choice.delta??choice.message
      if(allowed(message))push(message.reasoning_content||message.reasoning,0,!choice.delta)
    }
  }
}

// The server sends one reasoning delta per decode step in the usual case.
// The count below is only a progress estimate. The engine enforces the budget.
async function attempt(opts,timeout){
  const {provider,onDelta}=opts
  const [path,data]=buildRequest(opts)
  // This module is also imported by the browser for its provider list.
  // Load the local usage estimator only when the server requests it.
  const usage=typeof opts.onTokenUsage==='function'?(await import('./usage.mjs')).usageTracker(opts):null
  const measured=fn=>calls=>{usage.tools(calls);return fn(calls)}
  const tools=toolReader(usage&&opts.onToolCalls?{...opts,onToolCalls:measured(opts.onToolCalls),
    onRejectedCalls:opts.onRejectedCalls&&measured(opts.onRejectedCalls)}:opts,data)
  const budget=data.reasoning_budget_tokens||0
  const display=opts.onThoughtDelta?displayReader(provider.protocol,opts.onThoughtDelta):null
  const countThoughts=usage?displayReader(provider.protocol,usage.thought,Infinity):null
  let result='',reason,steps=0,visible=false,thinkingTimer,idleTimer,done=false
  let hasReasoning=false,incompleteTool=false
  const watchdog=new AbortController()
  const signal=AbortSignal.any([timeout,watchdog.signal])
  function armIdle(){
    clearTimeout(idleTimer)
    const ms=opts.localEngine?(visible||steps?45_000:120_000):150_000
    idleTimer=setTimeout(()=>watchdog.abort(generationError('IDLE','模型长时间未返回新内容，已停止本次生成。')),ms)
    idleTimer.unref?.()
  }
  function reasoningEnd(){
    return generationError('THINKING_LIMIT','本轮思考已到上限，未生成正文。')
  }
  try{
    const limit=5
    let response,retries=0
    for(;;){
      armIdle()
      try{response=await request(provider,path,signal,data);break}
      catch(error){
        signal.throwIfAborted()
        const offline=['ECONNREFUSED','UND_ERR_CONNECT_TIMEOUT'].includes(error.cause?.cause?.code)
        const local=opts.localEngine&&provider.id==='local'&&(offline||error.httpStatus===503)
        const api=!opts.localEngine&&opts.retryBusy===true
        if(api&&[502,504].includes(error.httpStatus)){
          error.message+=' 上游请求结果未知，为避免重复计费，未自动重发。'
          throw error
        }
        if(!local&&(!api||error.busyDelay===undefined))throw error
        if(retries===limit){
          error.message='已重新连接 '+limit+' 次，仍未成功，请稍后重试。'+error.message
          throw error
        }
        if(api&&error.busyDelay>30_000){
          error.message='服务器要求等待超过 30 秒，已暂停自动重连，请稍后重试。'+error.message
          throw error
        }
        const delay=local?250*(retries+1):Math.max(250,error.busyDelay??500*2**retries)
        retries++
        opts.onReconnect?.(retries,limit)
        await new Promise((resolve,reject)=>{
          function cancel(){clearTimeout(timer);reject(signal.reason)}
          const timer=setTimeout(()=>{signal.removeEventListener('abort',cancel);resolve()},delay)
          signal.addEventListener('abort',cancel,{once:true})
          if(signal.aborted)cancel()
        })
        signal.throwIfAborted()
      }
    }
    if(retries)opts.onReconnected?.()
    const json=jsonResponse(response,opts.stream!==false)
    const assistantPacket=assistantPackets(provider.protocol)
    for await(const wire of packets(response,json,provider.protocol==='chat'?usage:null)){
      signal.throwIfAborted()
      if(wire===null){done=true;break}
      if(wire.type==='ping')continue
      if(wire.error||wire.response?.error||wire.type==='error'||
        wire.type==='response.failed'||wire.status==='failed'){
        throw serviceFailure(wire,provider)
      }
      usage?.feed(wire)
      const packet=assistantPacket(wire)
      if(tools?.feed(packet)){
        incompleteTool=true
        armIdle()
      }
      const text=extractText(provider.protocol,packet,visible)
      const reasoning=reasoningSignal(provider.protocol,packet)
      hasReasoning ||= !!reasoning || recordedReasoning(packet)
      if(!visible&&reasoning){
        steps++
        if(budget){
          if(steps===1){
            thinkingTimer=setTimeout(()=>watchdog.abort(reasoningEnd()),45_000)
            thinkingTimer.unref?.()
          }
          if(steps===1||steps%8===0)opts.onReasoning?.({used:Math.min(steps,budget),limit:budget})
          // Also handle engines which accept the field but fail to enforce it.
          if(steps>budget+16&&!text?.trim())throw reasoningEnd()
        }else if(steps===1&&!text?.trim()&&!incompleteTool){
          opts.onReasoning?.({active:true})
        }
        armIdle()
      }
      countThoughts?.(packet)
      display?.(packet)
      if(typeof text==='string'&&text){
        result+=text
        if(!visible&&text.trim()){
          clearTimeout(thinkingTimer)
          visible=true
          await onDelta?.(result)
        }else if(visible)await onDelta?.(text)
        if(visible)armIdle()
      }
      reason=wire.choices?.[0]?.finish_reason??wire.candidates?.[0]?.finishReason??
        wire.promptFeedback?.blockReason??wire.delta?.stop_reason??wire.stop_reason??
        wire.response?.incomplete_details?.reason??wire.incomplete_details?.reason??reason
      if(['message_stop','response.completed','response.incomplete'].includes(wire.type))break
      // Some proxies keep SSE open after the only requested choice has ended.
      // A protocol-level finish ends that choice even without [DONE] or EOF.
      // The complete batch is still validated below before any tool can run.
      if(!json&&!opts.localEngine&&typeof reason==='string'&&reason&&reason!=='null'&&(
        provider.protocol==='chat'&&wire.choices?.[0]?.finish_reason||
        provider.protocol==='gemini'&&reason!=='FINISH_REASON_UNSPECIFIED'||
        provider.protocol==='anthropic'&&(wire.delta?.stop_reason||wire.stop_reason)
      ))break
    }
    signal.throwIfAborted()
    if(['length','max_tokens','MAX_TOKENS','max_output_tokens','max_completion_tokens'].includes(reason)){
      if(!visible&&budget)throw reasoningEnd()
      if(opts.localEngine&&usage&&visible)opts.onTokenUsage(usage.finish(result))
      const error=generationError(visible?'OUTPUT_LIMIT':'EMPTY_LIMIT',visible?
        '已达到输出上限，已保留生成的正文。':'已达到输出上限，模型未生成正文。请增加最大输出长度或降低推理档位。')
      const outputLimit=data.max_tokens??data.max_completion_tokens??data.max_output_tokens??data.generationConfig?.maxOutputTokens??null
      throw Object.assign(error,{outputLimit,incompleteTool,hasReasoning})
    }
    const called=tools&&await tools.finish(reason,done,json)
    if(!called&&!visible){
      if(opts.closingTools&&['tool_calls','tool_use','function_call'].includes(reason))
        throw generationError('TOOLS_CLOSED','工具调用已结束，未执行。')
      if(budget&&steps&&(!reason||reason==='stop'))throw reasoningEnd()
      const why=reason?'（'+String(reason).slice(0,64)+'）':''
      throw new Error('模型未返回可显示的文本'+why+'，请检查模型、协议或输出长度。')
    }
    if(usage&&!signal.aborted)opts.onTokenUsage(usage.finish(result))
    return result
  }catch(error){
    timeout.throwIfAborted()
    watchdog.signal.throwIfAborted()
    throw error
  }finally{
    clearTimeout(idleTimer)
    clearTimeout(thinkingTimer)
    if(!watchdog.signal.aborted)watchdog.abort()
  }
}

// Only the built-in local engine can restart generation after a reasoning
// limit. Never replay an accepted API request, a visible answer or a filter.
export async function streamChat(opts){
  // Local models may be decoding on CPU for longer than 15 minutes. Their
  // per-chunk inactivity watchdog, thinking budget and stop signal still apply.
  const timeout=opts.localEngine?(opts.signal??new AbortController().signal):timedSignal(opts.signal,15*60_000)
  try{return await attempt(opts,timeout)}
  catch(error){
    timeout.throwIfAborted()
    if(!opts.localEngine||error.code!=='THINKING_LIMIT')throw error
    opts.onDirect?.()
    return attempt({...opts,effort:'low',fast:true,onThoughtDelta:undefined},timeout)
  }
}
