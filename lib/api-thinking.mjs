import {chatThinking} from './chat-thinking.mjs'
import {nativeThinking} from './native-thinking.mjs'

const standard=['low','medium','high']
const extended=[...standard,'xhigh']
const full=[...extended,'max']
const all=[...full,'ultra']

// The UI and transport use the same model ID, protocol and support table.
// A stored slider position from a different model may exceed the new range.
export function closestEffort(levels,effort){
  if(!levels.length||levels.includes(effort))return effort
  if(effort==='xhigh'&&levels.includes('low')&&levels.includes('high'))return 'high'
  const index=all.indexOf(effort)
  return levels.find(key=>all.indexOf(key)>=index)||levels.at(-1)
}

function effortFields({protocol,effort,fast},levels,canDisable,minimum){
  const level=fast?(canDisable?'none':minimum||levels[0]):closestEffort(levels,effort)
  const fields=protocol==='responses'?{reasoning:{effort:level}}:{reasoning_effort:level}
  return {fields,levels,canDisable,enabled:level!=='none',omitSampling:true}
}

function openAI(opts){
  const model=opts.model.toLowerCase()
  if(/^(?:o1|o3)-pro(?:-|$)|^gpt-5-pro(?:-|$)/.test(model))return effortFields(opts,['high'],false)
  if(/^o(?:1|3|4)(?:-|$)/.test(model)&&!/^o1-(?:preview|mini)/.test(model))return effortFields(opts,standard,false)
  if(!/^gpt-[56](?:\.|-|$)/.test(model)||/(?:chat-latest|realtime|audio|search|image)/.test(model))return null
  if(/-codex/.test(model))return effortFields(opts,/^gpt-5(?:\.1)?-codex(?!-max)/.test(model)?standard:extended,false)
  if(/^gpt-5\.[245]-pro(?:-|$)/.test(model))return effortFields(opts,extended.slice(1),false)
  if(/^gpt-5(?:-|$)/.test(model))return effortFields(opts,standard,false,'minimal')
  if(/^gpt-5\.1(?:-|$)/.test(model))return effortFields(opts,standard,true)
  if(/^gpt-5\.[245](?:-|$)/.test(model))return effortFields(opts,extended,true)
  if(/^gpt-(?:5\.6|6(?:\.\d+)?)(?:-|$)/.test(model)){
    const canDisable=/-(?:luna|terra)(?:-|$)/.test(model)||/^gpt-6-sol(?:-|$)/.test(model)
    return effortFields(opts,full,canDisable)
  }
  return null
}

export function apiThinking({protocol,vendor,model,effort='medium',fast,limit=2048,mode='auto'}){
  const opts={protocol,vendor,model,effort,fast,limit}
  if(!model||mode==='none')return null
  if(protocol==='anthropic'||protocol==='gemini')return nativeThinking(opts)
  if(mode==='openai'||mode==='effort')return effortFields(opts,mode==='openai'?extended:standard,mode==='openai')
  if(protocol==='chat'&&['thinking','enable_thinking','template'].includes(mode)){
    const enabled=!fast
    const fields=mode==='thinking'?{thinking:{type:enabled?'enabled':'disabled'}}:
      mode==='template'?{chat_template_kwargs:{enable_thinking:enabled}}:{enable_thinking:enabled}
    return {fields,levels:[],canDisable:true,enabled,omitSampling:enabled}
  }
  if(protocol==='chat'){
    const result=chatThinking(opts)
    if(result)return result
  }
  if(/^deepseek-(?:v4|flash)/i.test(model)&&protocol==='responses'){
    return effortFields(opts,['low','high','max'],true)
  }
  return openAI(opts)
}
