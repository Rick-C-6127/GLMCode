function elapsed(ms){
  if(!Number.isFinite(ms)||ms<=0)return '任务过程'
  const seconds=Math.max(1,Math.round(ms/1000))
  const minutes=Math.floor(seconds/60),rest=seconds%60
  return '工作了 '+[minutes&&minutes+' 分钟',rest&&rest+' 秒'].filter(Boolean).join(' ')
}

// Keep an unfinished paragraph in the stream buffer during tool work.
// A progressNote event or the saved reply supplies its complete version.
export function visibleReply(text,segmented){
  if(!segmented)return text
  const end=Math.max(text.lastIndexOf('\n\n'),text.lastIndexOf('\r\n\r\n'))
  return end<0?'':text.slice(0,end)
}

// Offsets count raw tool records, including writes which may be replaced by
// a diff in the UI. Never split prose on punctuation or provider chunk sizes.
export function taskProgress(m,{markdown,group,changes=''}){
  const tools=m.tools||[],notes=Array.isArray(m.progressNotes)?m.progressNotes:[],parts=[]
  let cursor=0
  function until(end){
    if(end<=cursor)return
    parts.push({start:cursor,tools:tools.slice(cursor,end)})
    cursor=end
  }
  for(let i=0;i<notes.length;i++){
    const text=notes[i]
    if(typeof text!=='string'||!text.trim())continue
    const offset=m.progressToolOffsets?.[i]
    until(Number.isInteger(offset)&&offset>=0?Math.min(offset,tools.length):tools.length)
    parts.push({text})
  }
  until(tools.length)
  // A single diff set belongs with the last write, even when other tools
  // ran later. Older records may not have explicit write entries.
  const target=changes&&(parts.findLast(p=>p.tools?.some(t=>['write','edit'].includes(t.tool)))||parts.findLast(p=>p.tools))
  return parts.map(p=>p.tools?group?.(p.tools,p.start,p===target?changes:''):
    '<div class="markdown task-note">'+markdown(p.text)+'</div>').join('')
}

export function toolDetail(t,{key,icon,esc}){
  const command=t.tool==='command'&&typeof t.command==='string'?t.command:''
  const title=command?(t.timedOut?'运行超时 ':t.exitCode===null?(t.name?.startsWith('已停止')?'已停止 ':'未运行 '):'已运行 ')+command.replace(/\s+/g,' '):t.tool==='check'?'已运行 '+t.name:t.name
  const result=command&&(t.timedOut?'已超时':Number.isInteger(t.exitCode)?'退出码 '+t.exitCode:'')
  const repeated=result&&t.text?.split('\n',1)[0].trim()===result
  const badge=result?'<small class="command-code'+(t.timedOut||t.exitCode?' failed':'')+'"'+(repeated?' data-repeated':'')+'>'+esc(result)+'</small>':''
  const input=command?'<pre class="command-input" tabindex="0"><code>'+esc(command)+'</code></pre>':''
  return '<details class="tool-detail" data-step="'+esc(key)+'"><summary>'+icon+
    '<span class="cut">'+esc(title||'工具记录')+'</span>'+badge+'</summary>'+input+
    '<pre class="tool-result" tabindex="0">'+esc(t.text||'')+'</pre></details>'
}

// Only completed messages go through this renderer. Keep the final answer
// separate even for old conversations with no recorded progress boundaries.
export function taskProcess(m,{activity,group,answer,changes,legacy,markdown,esc,chevron}){
  const notes=Array.isArray(m.progressNotes)?m.progressNotes.filter(n=>typeof n==='string'&&n.trim()):[]
  const worked=notes.length||[m.tools,m.changes,m.pages,m.sources,m.childTasks,m.viewed,m.readFiles].some(list=>list?.length)
  const unfinished=legacy||m.error||m.truncated||m.outputNotice||m.cancelled||m.canceled||m.draftsRetained||
    m.executionWarning||m.searchLocal||m.tools?.some(t=>t.error||t.name==='调用失败')||
    m.changes?.some(c=>c.error||c.undone)
  const fold=worked&&!unfinished&&m.content?.trim()
  // A pending approval or error must remain accessible even if the user
  // collapsed the tools group while the response was streaming.
  const foldChanges=fold&&!m.changes?.some(c=>!c.applied)
  const diffs=foldChanges&&m.tools?.length?changes:''
  const records=activity(diffs)+taskProgress(m,{markdown,group,changes:diffs})
  const result=answer+(foldChanges?'':changes)
  if(!fold)return records+result
  const body=records+(foldChanges&&!m.tools?.length?changes:'')
  if(!body)return result
  return '<details class="task-process" data-step="'+esc(m.id+':process')+'">'+
    '<summary><span>'+elapsed(m.duration)+'</span>'+chevron+'</summary>'+
    '<div class="task-process-body">'+body+'</div></details>'+result
}
