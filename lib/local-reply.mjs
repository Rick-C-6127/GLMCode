import {clip,tokens} from './context.mjs'

const instruction='紧接上一条回复的断点写完正文。保持原来的语气和格式，不重复已有文字，不解释续写过程，不调用工具，不提交文件改动。'
const protocol=/(?:\x60{3}|~{3})\s*file\s*:|<\s*\/?\s*(?:[|｜]|tool_call|function_call|invoke\b)|\{\s*"(?:tool(?:_calls?)?|function_call|read|delegate)\b/iu
const halted=()=>Object.assign(Error('已保留前文，无法安全地继续生成。'),{code:'OUTPUT_LIMIT'})

// Find the longest suffix of the visible answer echoed at the beginning
// of the next segment. Never remove a single shared punctuation mark.
function overlap(before,text){
  const start=text.trimStart(),end=before.trimEnd()
  if(start.length<2)return 0
  const first=start.slice(0,2)
  for(let i=end.indexOf(first,Math.max(0,end.length-start.length));i!==-1;i=end.indexOf(first,i+1)){
    if(start.startsWith(end.slice(i)))return text.length-start.length+end.length-i
  }
  return 0
}

function tail(text,budget){
  // Even pure ASCII costs at least .36 estimated tokens per code unit.
  const reversed=Array.from(text.slice(-3*budget)).reverse().join('')
  return Array.from(clip(reversed,budget)).reverse().join('')
}

// Continue one existing reply. Neither a synthetic user message nor a tool
// transaction enters the thread. Each inference only sees a bounded tail.
export async function continueLocalReply({infer,options,original,limit,onDelta,signal=options.signal}){
  const {provider,model,temperature,topP,topK,repeatPenalty,onTokenUsage,onReconnect,onReconnected}=options
  const source=options.toolTurn?options.messages.slice(0,-2):options.messages
  const system=source.filter(m=>m.role==='system').map(m=>({role:'system',content:m.content}))
  const question=source.findLast(m=>m.role==='user')?.content||''
  const room=limit-160-27-tokens(instruction)-system.reduce((n,m)=>n+tokens(m.content)+9,0)
  if(!Number.isFinite(room)||room<128||!original.trim()||protocol.test(original))throw halted()
  const budget=room-Math.min(4096,Math.floor(room*.5))
  const task=tokens(question)<=budget?question:clip(question,Math.floor(budget*.6))+tail(question,Math.floor(budget*.4))
  const available=room-tokens(task)
  const seen=new Set([original.trim()])
  const starts=new Set([original.trimStart().slice(0,32)])
  let answer=original
  for(;;){
    signal?.throwIfAborted()
    const previous=tail(answer,Math.floor(available*.55))
    const messages=[...system,{role:'user',content:task},{role:'assistant',content:previous},{role:'user',content:instruction}]
    let part='',skip,sent=0,again=false
    const blocked=halted()
    function consume(delta,final=false){
      signal?.throwIfAborted()
      part+=delta
      if(skip===undefined){
        // A repeated prefix can span any number of transport packets. Hold
        // possible cycles until exact comparison, including long segments.
        const start=part.trimStart()
        if(!final&&(start.length<32||starts.has(start.slice(0,32))||previous.includes(start)))return
        skip=overlap(previous,part)
        sent=skip
      }
      // Delay just the marker-sized tail so a split file fence, tool JSON
      // or DSML packet cannot reach the caller's file proposal parser.
      const pending=sent===skip?answer.slice(-32)+part.slice(skip):part.slice(Math.max(skip,sent-32))
      if(protocol.test(pending))throw blocked
      let end=part.length-(final?0:32)
      if(!final&&/[\uD800-\uDBFF]/.test(part[end-1]))end--
      if(end>sent){
        onDelta(part.slice(sent,end))
        sent=end
      }
    }
    const input={provider,model,temperature,topP,topK,repeatPenalty,onTokenUsage,onReconnect,onReconnected,
      localEngine:true,effort:'low',fast:true,context:options.context??limit,
      messages,maxTokens:available-tokens(previous),signal,onDelta:consume}
    try{
      const result=await infer(input)
      if(!part&&typeof result==='string')consume(result)
    }catch(error){
      signal?.throwIfAborted()
      if(error.code==='EMPTY_LIMIT')throw halted()
      if(error===blocked||error.code!=='OUTPUT_LIMIT'||error.incompleteTool)throw error
      again=true
    }
    signal?.throwIfAborted()
    const key=part.trim()
    if(!key||seen.has(key)||previous.trimEnd().endsWith(key))throw halted()
    consume('',true)
    if(!again)return
    seen.add(key)
    starts.add(key.slice(0,32))
    answer=previous+part.slice(skip)
  }
}
