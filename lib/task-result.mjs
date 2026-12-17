export const summaryInstruction='如仍需操作，先按工具规则继续。任务结束时直接给出简短总结，先回答原问题，再根据实际结果说明改动、验证和未完成事项。不要逐步复述过程，不要将草稿说成已写入，未做的验证不能写成通过。保留用户要求的格式。'

// A small local model may end with just file blocks or a bare acknowledgement.
// Only replace these unambiguous cases, never prose, user code or a partial block.
function bareFileReply(text) {
  if (/^(?:已完成|完成了?|好的|done|ok)[。.!！]?$/i.test(text.trim()))return true
  let fence='',blocks=0
  for(const line of text.split(/\r?\n/)){
    if(fence){
      if(line.trimEnd()===fence){blocks++;fence=''}
    }else if(line.trim()){
      const opening=/^(```|~~~)file:\s*\S/.exec(line)
      if(!opening)return false
      fence=opening[1]
    }
  }
  return blocks>0&&!fence
}

function fileOutcome(changes){
  const failed=changes.filter(c=>c.error).length
  const written=changes.filter(c=>c.applied&&!c.error).length
  const pending=changes.length-written-failed
  return [
    written&&'已写入 '+written+' 个文件',
    pending&&pending+' 个文件待确认，尚未写入',
    failed&&failed+' 个文件处理失败，请查看下方记录'
  ].filter(Boolean).join('，')+'。'
}

// Called only after the final model response and write checks have succeeded.
// Keep stage text out of the next turn, copy, ratings and compression.
export function finishTask(reply,{localEngine,conclusion,progressNotes}){
  if(!conclusion.trim())return
  if(localEngine&&reply.changes?.length&&bareFileReply(conclusion)){
    progressNotes.push(conclusion)
    reply.content=fileOutcome(reply.changes)
  }else reply.content=conclusion
  if(progressNotes.length)reply.progressNotes=progressNotes
}
