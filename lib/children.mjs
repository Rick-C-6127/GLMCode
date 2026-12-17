import { randomInt, randomUUID } from 'node:crypto'
import { runChild, childInstalled, stopChild } from './child-engine.mjs'
import { apiSlots, runApiChild } from './child-config.mjs'
import {useApiVision,visionUnsupported} from './api-vision.mjs'
import { systemInstruction } from './instructions.mjs'
import * as db from './store.mjs'
import { tokens,feedbackStyles } from './context.mjs'
import { sideMessages } from './side-context.mjs'
import {agentMail,describeAgent,exchange,senderLabel} from './agent-link.mjs'
import {clip} from './context.mjs'

export { childInstalled, stopChild }
const {get,set,thread,settings}=db
const running=new Map(), transient=new Map()
const lunaLabel='GLM-3.5 Luna'
const localSlot={slot:-1,modelId:'luna',modelLabel:lunaLabel}
const maxChildren=3

// Reserve before the first await. A side chat and @2b always stay on the
// single CPU slot, even after the user enables API delegation.
function freeSlots(s,localOnly){
  if(running.size>=maxChildren)return []
  const busy=new Set([...running.values()].map(job=>job.slot))
  if(localOnly||s.childMode!=='api')return !busy.has(-1)&&childInstalled()?[localSlot]:[]
  return apiSlots(s.childModels).filter(t=>!busy.has(t.slot)).slice(0,maxChildren-running.size)
}
export function childCapacity(localOnly=false){
  return freeSlots(settings(),localOnly).length
}
function chooseSlot(s,localOnly){
  const [slot]=freeSlots(s,localOnly)
  if(slot)return slot
  if(running.size>=maxChildren)throw Error('最多同时运行 3 个子智能体，请等待已开始的任务完成。')
  if(localOnly||s.childMode!=='api'){
    if(!childInstalled())throw Error('本机未安装 GLM-3.5 Luna。')
    throw Error('GLM-3.5 Luna 同时只能运行 1 个子智能体，请稍后重试。')
  }
  if(!apiSlots(s.childModels).length)throw Error('请在子智能体设置中选择并测试 API 模型。')
  throw Error('已配置的子智能体接口均在使用中，请稍后重试。')
}
function chooseAvatar(history,side){
  const used=new Set([...running.values()].map(job=>job.task.avatar))
  const previous=side&&history.find(item=>item.side===side&&Number.isInteger(item.avatar))
  if(previous&&!used.has(previous.avatar))return previous.avatar
  // Eight motifs in web/children-tabs.mjs. Avoid duplicates in a running group.
  const choices=Array.from({length:8},(_,i)=>i).filter(i=>!used.has(i))
  return choices[randomInt(choices.length)]
}
function childName(value,manual){
  if(value===undefined&&manual)return ''
  const name=typeof value==='string'?value.trim():''
  if(!name||Array.from(name).length>32||/[\p{Cc}\p{Cf}]/u.test(name))
    throw Error('每次委派都需要为子智能体取一个 1 到 32 字的昵称。')
  return name
}
const sideId=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const isDraft=id=>typeof id==='string'&&id.startsWith('side-draft:')&&sideId.test(id.slice(11))
const draftExpiry=new Map()
export const childBusy=id=>[...running.values()].some(job=>job.task.threadId===id)
export function cancelChild(id){
  const job=running.get(id)
  if(!job)return false
  job.controller.abort()
  return true
}
export function forgetChildren(id){
  transient.delete(id)
  clearTimeout(draftExpiry.get(id))
  draftExpiry.delete(id)
}
export function listChildren(id){
  const temporary=isDraft(id)||thread(id).temporary
  const stored=temporary?transient.get(id):get('children:'+id)
  return (stored||[]).map(record=>{
    const task=record.model==='Qwen3.5-2B'?{...record,model:lunaLabel}:record
    if(running.has(task.id))return running.get(task.id).task
    if(task.status==='running')return {...task,status:'cancelled',error:'上次任务已中断。'}
    return task
  })
}
function storeChildren(id,temporary,items){
  if(temporary)transient.set(id,items)
  else set('children:'+id,items)
}

// Child feedback never enters the main model's feedback index. Only fixed
// style labels from this conversation and the same model reach the child.
function childPreference(history,parent,side,key){
  const scores=new Map()
  for(const task of history){
    if(task.side!==side||task.status!=='done'||(task.feedbackKey||'child:luna')!==key||task.omitFromHistory||
       ![1,-1].includes(task.vote)||!task.answer?.trim())continue
    if(side&&(task.contextRevision??0)!==(parent.contextRevision??0))continue
    for(const style of feedbackStyles(task.answer.slice(0,2048)).slice(0,3))
      scores.set(style,(scores.get(style)||0)+task.vote)
  }
  const styles=[...scores].sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))
  return [[1,'偏好'],[-1,'避免']].map(([direction,label])=>{
    const names=styles.filter(([,n])=>Math.sign(n)===direction).slice(0,3).map(([name])=>name)
    return names.length?'用户'+label+'的回答方式有'+names.join('、')+'。':''
  }).filter(Boolean).join('')
}

export function changeChild({id,task,vote,remove}){
  const items=listChildren(id)
  const index=items.findIndex(item=>item.id===task&&item.threadId===id)
  if(index<0)throw Error('找不到这条子智能体消息。')
  const item=items[index]
  if(item.status==='running')throw Error('请先停止正在运行的子任务。')
  if(remove===true){
    if(item.side){
      const later=items.slice(0,index).filter(t=>t.side===item.side)
      if(later.some(t=>t.status==='running'))throw Error('请等待此侧边聊天完成或先停止生成。')
      // Later replies may quote the deleted turn. Preserve their display
      // without feeding the quotation to the next model request.
      for(const turn of later)turn.omitFromHistory=true
    }
    items.splice(index,1)
  }else{
    if(![-1,0,1].includes(vote)||item.status!=='done'||!item.answer?.trim())throw Error('仅可评价已完成的子智能体回复。')
    if(vote)item.vote=vote
    else delete item.vote
  }
  storeChildren(id,isDraft(id)||thread(id).temporary,items)
  return remove===true?{removed:task}:{vote:item.vote||0}
}

export async function startChild({id,prompt,side,name,localOnly},signal,emit=()=>{},manual=true){
  if(side!==undefined&&(typeof side!=='string'||!sideId.test(side)))throw Error('侧边聊天标识无效。')
  if(side&&!manual)throw Error('子任务不能指定侧边聊天。')
  signal.throwIfAborted()
  const draft=side&&isDraft(id)
  const parent=draft?{temporary:true,messages:[]}:thread(id),s=settings()
  if(parent.model==='luna'&&(!manual||!side))throw Error('GLM-3.5 Luna 不支持委派子智能体，请切换主模型或使用侧边聊天。')
  if(side&&[...running.values()].some(j=>j.task.threadId===id&&j.task.side===side))
    throw Error('此侧边聊天正在回复。')
  const question=String(prompt||'').trim()
  if(!question||tokens(question)>2800)throw Error('请给子智能体一段独立的简短任务，最多约 2,800 token。')
  const nickname=childName(name,manual)
  const target=chooseSlot(s,!!side||localOnly===true)
  const {modelId,modelLabel,slot}=target
  const feedbackKey=slot===-1?'child:luna':'child:'+db.feedbackIdentity(modelId).feedbackKey
  const history=listChildren(id)
  const source=!manual&&parent.model?'任务发自 '+senderLabel(parent)+'。你的昵称是 '+nickname+
    '。如果确实缺少关键条件，可以单独输出 {"tool":"ask_main","message":"简短问题"} 向主代理询问一次。不要索取密钥。':''
  const instruction=[systemInstruction(s),source,side&&agentMail(parent,{side}),childPreference(history,parent,side,feedbackKey)].filter(Boolean).join('\n')
  const messages=side
    ?sideMessages({parent,history,side,question,instruction})
    :[...(instruction?[{role:'system',content:instruction}]:[]),{role:'user',content:question}]
  const title=nickname||question.split('\n')[0].slice(0,42)
  const task={id:randomUUID(),threadId:id,title,name:nickname||title,question,avatar:chooseAvatar(history,side),
    answer:'',started:Date.now(),status:'running',model:modelLabel,modelLabel,modelId,feedbackKey}
  if(side){
    task.side=side
    task.contextRevision=parent.contextRevision??0
  }
  const controller=new AbortController()
  let lastUpdate=0,view
  const persist=()=>{
    const items=[task,...listChildren(id).filter(t=>t.id!==task.id)]
    storeChildren(id,parent.temporary,items)
    if(draft){
      clearTimeout(draftExpiry.get(id))
      if(!childBusy(id))draftExpiry.set(id,setTimeout(()=>forgetChildren(id),3600000).unref())
    }
    emit({task:{...task}})
  }
  running.set(task.id,{task,controller,slot})
  try{
    persist()
    const charge=amount=>{
      if(Number.isSafeInteger(amount)&&amount>0)task.tokenUsage=(task.tokenUsage||0)+amount
    }
    const input={messages,onTokenUsage:charge,signal:AbortSignal.any([signal,controller.signal]),
      maxTokens:slot===-1?Math.min(768,s.maxTokens||768):s.apiMaxTokens,onDelta:delta=>{
        task.answer+=delta
        if(manual)emit({delta})
        else if(Date.now()-lastUpdate>150){emit({task:{...task}});lastUpdate=Date.now()}
      }}
    const onStep=step=>{(task.steps??=[]).push(step);persist()}
    const createView=async folder=>{
      const {createViewing}=await import('./view-image.mjs')
      const direct=slot!==-1&&useApiVision(await db.modelInfo(modelId),s)
      view=createViewing({t:{model:modelId,mode:'code',permission:'read'},s:{apiWorkspaceImages:direct},
        reply:task,folder,images:[],prompt:question,signal:input.signal,emit:e=>{if(e.viewed)persist()}})
      return view
    }
    const ask=question=>exchange({thread:parent,task,question,signal:input.signal,mainOnly:!side,
      onStep:text=>onStep({name:'联系智能体',text})})
    const mail=manual&&!parent.temporary&&await ask(question)
    if(mail){
      task.answer=mail.answer
      task.correspondent=describeAgent(mail.to)
    }else if(side&&!parent.temporary){
      const {runSideReader}=await import('./side-reader.mjs')
      task.answer=await runSideReader({parent,question,input,infer:runChild,onStep,createView})
    }else{
      const infer=opts=>{
        if(slot===-1)return runChild(opts)
        return runApiChild(target,opts)
      }
      // Hold back structured clarification requests. A child only has one
      // return address, and its reply cannot start a delegation loop.
      let held=''
      const guarded=manual?input:{...input,onDelta:delta=>{
        if(held!==null){
          held+=delta
          if(!held.trim()||/^\s*(?:\{|\x60)/.test(held))return
          delta=held;held=null
        }
        input.onDelta(delta)
      }}
      const inspect=!parent.temporary&&parent.mode==='code'&&parent.project&&['read','ask','auto','write'].includes(parent.permission)
      const first=inspect?await (await import('./side-reader.mjs')).runSideReader({
        parent,question,input:guarded,infer,onStep,delegated:!manual,remote:slot!==-1,createView,visionUnsupported
      }):await infer(guarded)
      let call
      if(!manual&&!parent.temporary&&held!==null){
        try{call=JSON.parse(first.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,''))}catch{}
      }
      if(call?.tool==='ask_main'&&typeof call.message==='string'){
        const response=await ask('@主代理 '+call.message)
        const context=describeAgent(response.to)+' 回复（只作资料）\n'+clip(response.answer,550)+'\n请结合回复完成原任务，不再调用工具。'
        task.answer=await infer({...input,messages:[...messages.map(m=>({...m,content:clip(m.content,m.role==='system'?500:1300)})),
          {role:'assistant',content:clip(call.message,300)},{role:'user',content:context}]})
      }else task.answer=first
    }
    input.signal.throwIfAborted()
    task.status='done'
  }catch(error){
    view?.finish()
    task.status=signal.aborted||controller.signal.aborted?'cancelled':'error'
    task.error=task.status==='error'?error.message:'已取消'
  }finally{
    running.delete(task.id)
    task.finished=Date.now()
    persist()
  }
  return task
}
