import {appliedChanges} from './change-progress.mjs'

export const pendingDraft=c=>!!c&&!c.applied&&!c.error&&!c.undone
// Old versions used one error message for both a stale file and a moved
// workspace. Offer a read-first recovery, never a force-write or deletion.
export const staleDraft=c=>!!c?.file&&!c.applied&&!c.undone&&typeof c.error==='string'&&
  /^(?:文件或工作区在上次写入后已变化|文件已变化，保留磁盘内容)/.test(c.error)
export function recoverDraftText(c){
  if(!staleDraft(c))throw Error('此草稿无需重新读取。')
  return '请先核对工作区，再用 read 重新读取 '+JSON.stringify(c.file)+' 的磁盘版本。根据当前内容和原任务修复尚未完成的修改，保留其他改动，使用 UTF-8 保存并验证。不要删除文件或用旧草稿覆盖现有内容。'
}
export const canApply=opts=>opts.mode==='code'&&['ask','auto','write'].includes(opts.permission)
// Historical drafts must still be explicitly selected. The current permission
// determines whether that selection also needs a confirmation dialog.
export const reviewNeeded=(_m,opts)=>opts?.mode!=='code'||opts.permission!=='write'
const wroteDraft=t=>['edit','write'].includes(t.tool)||(!t.tool&&/^(编辑|写入草案)\s/.test(t.name))

// The raw diagnostic remains in the expandable tool record. Explain the
// outcome of the failed batch separately from writes that did succeed.
export function toolFailure(m){
  if(m.error==='请将不同类别的工具分开调用。')return '旧版在处理一组工具请求时中断了，这一批没有执行。'
  const missing=/^第 (\d+) 项 (write|edit) 缺少必填字段 (path|file|content|oldString|newString)。本批未执行。$/.exec(m.error)
  if(!missing)return m.error
  const field={path:'文件路径',file:'文件路径',content:'文件内容',oldString:'待替换的原文',newString:'替换内容'}[missing[3]]
  const count=appliedChanges(m).length
  return '模型在第 '+missing[1]+' 项'+(missing[2]==='write'?'写入':'编辑')+'中漏掉了'+field+'，这一批未执行。'+
    (count?'本轮已有 '+count+' 个文件写入。':'')
}

export function draftLabel(m,opts){
  const files=m.changes||[]
  const applied=files.some(c=>c.applied&&!c.error&&!c.undone)
  const pending=files.filter(pendingDraft).length
  if(applied||pending)return [applied?'编辑了文件':'',pending?pending+(reviewNeeded(m,opts)?' 份草稿待确认':' 份草稿未写入'):''].filter(Boolean).join('，')
  if(files.some(c=>c.error))return '文件修改失败'
  if(files.some(c=>c.undone))return '已撤销文件更改'
  if(m.tools?.some(wroteDraft))return m.error?'曾生成修改草稿':'生成了修改草稿'
  return ''
}

export function draftRecovery(m,{btn,editable,opts}){
  if(m.error==='请将不同类别的工具分开调用。'&&editable&&!m.questionDeleted&&!m.tools?.length&&!m.changes?.length)
    return btn('retry','用原消息重新发起任务','重新尝试','resume',m.id)
  if(m.draftsRetained){
    const count=m.changes?.filter(pendingDraft).length
    if(!count)return ''
    if(!reviewNeeded(m,opts))return '<div class="notice draft-recovery">'+count+' 份历史草稿尚未写入。点击文件名查看差异，点击「直接写入」即可应用该文件。</div>'
    const instruction=canApply(opts)?'点击文件名查看差异，逐份确认后才会写入。':'请切换至允许写入的 Codex 模式后逐份确认。'
    return '<div class="notice draft-recovery">'+count+' 份草稿待确认，尚未写入工作区。'+instruction+'</div>'
  }
  if(m.error!=='工具缺少必要参数，未执行。'||m.changes?.length||!m.tools?.some(wroteDraft))return ''
  const action=editable&&!m.questionDeleted?btn('editLimit','将原消息放回输入框','重新编辑原消息','resume',m.id):''
  return '<div class="notice draft-recovery">旧版只保留了工具记录，未保存本轮修改草稿。这些草稿没有写入工作区。'+action+'</div>'
}

export function applyDraft(m,index,opts,confirm,write){
  const c=m?.changes?.[index]
  if(!pendingDraft(c)||typeof c.content!=='string')throw Error('此修改不可用。')
  if(!canApply(opts))throw Error('当前权限不允许写入文件。')
  if(!reviewNeeded(m,opts))return write()
  const title=(c.revision?'覆盖文件':'新建文件')+' · '+c.file
  const note=m.draftsRetained?'任务中断时保留的草稿。请核对以下完整内容，确认后才会写入。\n\n':''
  return confirm(title,note+c.content,write,'写入工作区')
}
