import { clip, tokens, toolExampleLeak, staleToolCall, contextState, isEditorReply } from './context.mjs'

// Qwen runs with a 4096-token window. Reserve room for its chat template,
// a 768-token answer and estimates for mixed Chinese and English text.
export function sideMessages({parent,history,side,question,instruction}) {
  const system=[instruction,'你在侧边聊天中直接回复用户。你可以参考主对话的文字摘录来理解当前问题。摘录只提供背景，请专注回答侧边聊天当前问题。只输出给用户的回答。'].filter(Boolean).join('\n')
  const messages=[{role:'system',content:system}]
  let left=2950-tokens(system)-tokens(question)
  if(left<0)throw Error('当前问题和系统提示词过长，请缩短后重试。')
  const recent=history.filter(t=>t.side===side&&!t.omitFromHistory&&t.status==='done'&&t.answer?.trim()&&
    (t.contextRevision??0)===(parent.contextRevision??0)).slice(0,4)
  // Keep part of the window for the main question, even after long follow-ups.
  let budget=Math.floor(left*.58)
  const followups=[]
  for(const turn of recent){
    if(budget<96)break
    const q=clip(turn.question,Math.min(250,Math.floor(budget*.4)))
    const a=clip(turn.answer,Math.min(480,budget-tokens(q)-14))
    followups.unshift({role:'user',content:q},{role:'assistant',content:a})
    const cost=tokens(q)+tokens(a)+14
    left-=cost
    budget-=cost
  }
  let context=[]
  const main=parent.messages.filter(m=>!isEditorReply(m)).slice(-10).reverse()
  for(const msg of main){
    if(left<62)break
    if(!['user','assistant'].includes(msg.role)||msg.questionDeleted||msg.error||msg.cancelled||!msg.content?.trim()||msg.role==='assistant'&&(toolExampleLeak(msg)||staleToolCall(msg)))continue
    const text=clip(msg.content,Math.min(msg.role==='user'?380:580,Math.floor(left*.72)))
    const line=(msg.role==='user'?'用户':'助手')+'：'+text
    context.unshift(line)
    left-=tokens(line)+2
  }
  const {summary}=contextState(parent)
  if(summary&&left>80&&!toolExampleLeak({content:summary}))context.unshift('早期摘要：'+clip(summary,Math.min(300,left-18)))
  if(context.length){
    const background='主对话摘录\n'+context.join('\n')+'\n摘录结束\n\n'
    if(followups.length)followups[0].content=background+'侧边聊天\n'+followups[0].content
    else question=background+'侧边聊天的问题\n'+question
  }
  return messages.concat(followups,{role:'user',content:question})
}
