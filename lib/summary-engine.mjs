import {PROVIDERS,streamChat} from './providers.mjs'

// Summarize on this computer even when the active conversation uses a cloud
// profile. Do not send old chats to a new provider or invoke workspace tools.
export async function summarizeLocal(prompt,budget,load,signal,onTokenUsage){
  await load()
  signal.throwIfAborted()
  const info={provider:PROVIDERS.find(p=>p.id==='local'),model:'local-9b'}
  let text=''
  try{
    return await streamChat({...info,localEngine:true,signal,effort:'low',fast:true,onTokenUsage,
      messages:[{role:'user',content:prompt}],temperature:.15,topP:.9,repeatPenalty:1.05,
      maxTokens:Math.min(1328,budget+48),onDelta:piece=>{text+=piece}})
  }catch(error){
    if(error.code==='OUTPUT_LIMIT'&&text.trim())return text
    throw error
  }
}
