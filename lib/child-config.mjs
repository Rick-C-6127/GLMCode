import {createHash} from 'node:crypto'
import * as db from './store.mjs'
import {streamChat} from './providers.mjs'

// Delegation may send the task to a different provider from the main chat.
// Bind the successful check to the exact destination and its credentials.
// Changing a display name does not invalidate it.
const connections='childConnections'
const testing=new Set()
function targets(){
  return db.profiles().flatMap(profile=>profile.models.map((model,index)=>{
    const {id,protocol,vendor,baseUrl,secret,modelAliases,modelThinking}=profile
    const alias=Object.hasOwn(modelAliases||{},model)&&modelAliases[model]||'API 模型 '+(index+1)
    const label=profile.models.includes(profile.name)?'API 服务':profile.name
    const mode=Object.hasOwn(modelThinking||{},model)?modelThinking[model]:'auto'
    const fingerprint=createHash('sha256').update(JSON.stringify([id,model,protocol,vendor,baseUrl,secret,mode])).digest('hex')
    return {modelId:id+'/'+model,modelLabel:label+' · '+alias,fingerprint}
  }))
}
function verified(){
  const passed=db.get(connections)||{}
  return targets().filter(t=>passed[t.modelId]===t.fingerprint)
}
export function verifiedChildModels(){
  return verified().map(t=>t.modelId)
}
export function apiSlots(models){
  const checked=new Map(verified().map(t=>[t.modelId,t]))
  // Each configured position is independent. A provider with parallel
  // capacity may be deliberately selected in more than one position.
  return (Array.isArray(models)?models:[]).slice(0,3).flatMap((id,slot)=>
    checked.has(id)?[{slot,...checked.get(id)}]:[])
}

function matches(target){
  return targets().some(t=>t.fingerprint===target.fingerprint)
}
function invalidate(target){
  const passed=db.get(connections)||{}
  if(passed[target.modelId]!==target.fingerprint)return
  delete passed[target.modelId]
  db.set(connections,passed)
}
async function send(target,input){
  const info=await db.modelInfo(target.modelId)
  input.signal.throwIfAborted()
  // Decrypting a saved key is asynchronous. Don't send if the configured
  // service was removed or changed in another window during that time.
  if(!matches(target))throw Error('API 配置已更改，请重新测试。')
  if(target.slot!==undefined){
    const s=db.settings()
    if(s.childMode!=='api'||s.childModels[target.slot]!==target.modelId||
       db.get(connections)?.[target.modelId]!==target.fingerprint)
      throw Error('子智能体接口已更改，请重新委派。')
  }
  return streamChat({...info,...input,effort:'low',fast:true})
}
export async function testChildModel(modelId,signal){
  const target=targets().find(t=>t.modelId===modelId)
  if(!target)throw Error('请先在 API 接入中保存并选择一个模型。')
  if(testing.has(modelId))throw Error('正在测试这个模型，请稍候。')
  testing.add(modelId)
  const timeout=AbortSignal.timeout(45_000)
  try{
    // No conversation content, role, system prompt or saved settings in a probe.
    await send(target,{signal:AbortSignal.any([signal,timeout]),maxTokens:256,
      messages:[{role:'user',content:'请只回复 OK。'}]})
    if(!matches(target))throw Error('API 配置已更改，请重新测试。')
    const passed=Object.fromEntries(verified().map(t=>[t.modelId,t.fingerprint]))
    db.set(connections,{...passed,[modelId]:target.fingerprint})
    return {ok:true,modelLabel:target.modelLabel}
  }catch(error){
    if(!signal.aborted)invalidate(target)
    if(timeout.aborted)throw Error('测试模型超时，请检查服务状态后重试。')
    throw error
  }finally{
    testing.delete(modelId)
  }
}
export async function runApiChild(target,input){
  try{return await send(target,input)}
  catch(error){
    if([401,403,404].includes(error.httpStatus))invalidate(target)
    throw error
  }
}
