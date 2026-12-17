import {toolExampleLeak} from './context.mjs'

// Match the entire message. A task following "你好，" still needs its tools.
export function greetingOnly(prompt){
  return /^(?:[嗯唔呃诶欸啊喂]{1,3}[\s。！!~～，,、…]*)?(?:(?:你好|您好|嗨|哈喽|哈啰|早安|早上好|上午好|中午好|下午好|晚上好|在吗|在不在)[呀啊哇嘛吗呢]?|hi|hello|hey|good (?:morning|afternoon|evening))[\s!！.。?？~～，,]*$/i.test(prompt)
}

// Treat an explicit request for a protocol example as text, never as a
// request to perform the demonstrated file operation.
export function exampleRequest(prompt){
  return /(?:解释|讲解|展示|演示|举例|示例|说明|解释一下|explain|show an example of).{0,14}(?:工具调用|调用格式|工具协议|JSON\s*(?:对象|示例|格式|结构|语法|[。？！?]|$))|(?:工具调用|工具协议).{0,8}(?:示例|例子|格式|怎么写)/i.test(prompt)
}

// Retain a possible request across split SSE packets, including a split fence.
// Ordinary prose and code in other languages continue streaming immediately.
export function possibleCall(text){
  const s=text.trimStart()
  if(s==='<'||/^<[|｜]/u.test(s))return true
  if(!s||s.startsWith('{')||/^(?:`{1,3}(?:j|js|jso|json)?\s*$|```(?:json)?\s*\{)/i.test(s))return true
  if(/^\[\s*(?:\{|$)/.test(s))return true
  return /\{\s*"(?:tool|delegate|read)"\s*:/.test(s.slice(0,512))
}

export function invalidToolReply(text,call){
  if(toolExampleLeak({content:text}))return true
  if(!call||Array.isArray(call))
    return /\{\s*"(?:tool"\s*:\s*"(?:glob|grep|read|view_image|check|edit|write|command|upscale|generate_image|web_search)"|delegate"\s*:|read"\s*:\s*\[)/.test(text)
  return call.file==='图片相对路径.png'||call.file==='example.txt'&&call.content==='完整内容'||
    call.oldString==='原文'&&call.newString==='新文'&&call.file==='app.js'||
    call.tool==='grep'&&call.pattern==='函数名'&&call.include==='**/*.js'||
    call.tool==='web_search'&&call.query==='精简关键词'||call.delegate==='完整子任务'||
    call.tool==='generate_image'&&call.prompt==='English visual tags'
}
