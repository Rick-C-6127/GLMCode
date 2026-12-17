import {appliedChanges,fileKey} from './change-progress.mjs'
import {reviewNeeded,staleDraft} from './draft-review.mjs'

const keywords = new Set(('as async await break case catch class const continue def default delete do else enum export extends false finally for from function if implements import in instanceof interface let match new null of pass private public raise return static struct super switch this throw true try type undefined var void while yield True False None').split(' '))

// Keep the original text in every token so the clipboard can reconstruct the
// source including indentation, whitespace and punctuation.
function tokens(text, hashComments) {
  if (text.length > 4096) return [{text}]
  const out = []
  const pattern = /\/\/.*|\/\*.*?(?:\*\/|$)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|[a-zA-Z_$][\w$]*|0x[\da-fA-F]+|\d+(?:\.\d+)?|\s+|./gsu
  for (const match of text.matchAll(pattern)) {
    const value = match[0]
    if (hashComments && value === '#') {
      out.push({text:text.slice(match.index),kind:'comment'})
      break
    }
    const kind = /^\/[/*]/.test(value) ? 'comment' : /^["'\x60]/.test(value) ? 'string'
      : keywords.has(value) ? 'keyword' : /^\d/.test(value) ? 'number-token'
      : /^[a-zA-Z_$]/.test(value) && text[match.index+value.length] === '(' ? 'call' : ''
    out.push({text:value,kind})
  }
  return out
}

// Pair adjacent removed/added lines. A bounded lookahead realigns short
// insertions without a quadratic comparison on long or minified source.
function markChanges(a,b) {
  let i=0,j=0,matched=0
  while (i<a.length && j<b.length) {
    if (a[i].text===b[j].text) {
      if (a[i].text.trim()) matched++
      i++; j++
      continue
    }
    let skipA=1,skipB=1
    for (let d=1; d<=5; d++) {
      if (a[i+d]?.text===b[j].text) { skipA=d; skipB=0; break }
      if (b[j+d]?.text===a[i].text) { skipA=0; skipB=d; break }
      if (a[i+d] && a[i+d].text===b[j+d]?.text) { skipA=skipB=d; break }
    }
    while (skipA--) a[i++].changed=true
    while (skipB--) b[j++].changed=true
  }
  if (!matched) {
    for (const item of [...a,...b]) item.changed=false
    return
  }
  while (i<a.length) a[i++].changed=true
  while (j<b.length) b[j++].changed=true
}

function renderRows(rows,file,esc) {
  const hashComments = /\.(?:py|rb|sh|toml|ya?ml|ps1)$/i.test(file)
  const lines = rows.map(row=>{
    const type = ['add','remove','context','gap'].includes(row.type) ? row.type : 'context'
    const number = type==='remove' ? row.old : row.new ?? row.old
    const text = String(row.text ?? '')
    return {type,number,parts:type==='gap' ? [{text:text||'⋯'}] : tokens(text,hashComments)}
  })
  for (let i=0;i<lines.length;) {
    if (lines[i].type!=='remove') { i++; continue }
    let old=i
    while (lines[i]?.type==='remove') i++
    const end=i
    while (lines[i]?.type==='add' && old<end) markChanges(lines[old++].parts,lines[i++].parts)
  }
  return lines.map(({type,number,parts})=>{
    const source = parts.map(({text,kind,changed})=>{
      const code = kind ? '<span class="diff-'+kind+'">'+esc(text)+'</span>' : esc(text)
      return changed ? '<mark>'+code+'</mark>' : code
    }).join('')
    const label = type==='add' ? '新增' : type==='remove' ? '删除' : type==='gap' ? '省略' : '上下文'
    return '<div class="diff-row '+type+'" data-line="'+type+'"><span class="diff-number" title="'+label+'" aria-label="'+label+esc(number??'')+'">'+
      esc(type==='gap'?'⋯':number??'')+'</span><code class="diff-source">'+source+'</code></div>'
  }).join('')
}

function lineCounts(diff) {
  if (!Number.isSafeInteger(diff?.added) || !Number.isSafeInteger(diff?.removed) || diff.added<0 || diff.removed<0) return ''
  return '<span class="diff-counts"><span class="diff-added">+'+diff.added+'</span><span class="diff-removed">-'+diff.removed+'</span></span>'
}

function changeRows(m,{esc,icon,btn,spacer,opts,allowApply=true,deferRows=false}) {
  const shown=new Set(appliedChanges(m).map(({index})=>index))
  const direct=allowApply&&!reviewNeeded(m,opts)
  return (m.changes||[]).map((c,i)=>{
    if(c.applied&&!c.error&&!c.undone&&!shown.has(i))return ''
    const file = String(c.file||'未命名文件')
    const name = file.split(/[\\/]/).pop() || file
    const diff = c.diff
    const id = m.id+':'+i
    const pending = !c.applied && !c.error && !c.undone
    const label = c.undone ? '已撤销' : c.error ? '编辑失败' : pending ? (direct?'未写入':'待确认') : '已编辑'
    const counts = lineCounts(diff)
    const badge = icon(c.undone?'undo':c.error?'warning':'edit',16)
    const compact = badge+'<span>'+label+'</span><span class="diff-name cut" dir="auto">'+esc(name)+'</span>'+(c.error?'':counts)
    const action = pending&&allowApply ? btn('apply',(direct?'直接写入 ':'查看并确认写入 ')+file,
      direct?'直接写入':m.draftsRetained?'查看并确认':c.revision?'查看修改':'创建文件','secondary',id) : ''
    const recovery = allowApply&&staleDraft(c)?btn('recoverDraft','把重新读取和修复的指令放入输入框','重新读取并修复','secondary',id):''
    const error = c.error ? '<div class="diff-error">'+esc(c.error)+'</div>'+recovery : ''
    const classes = 'file-change'+(pending?' pending':'')+(c.error?' failed':'')
    const title = ' title="'+esc(file)+'"'
    if (!Array.isArray(diff?.rows)) {
      return '<div class="'+classes+'"><div class="diff-summary"'+title+'>'+compact+'</div>'+action+error+'</div>'
    }
    const expanded = c.undone ? '已撤销的修改' : c.error ? '编辑失败' : pending ? label+'的修改' : '已编辑的文件'
    const lazy=deferRows&&diff.rows.length
    const content = lazy?'':diff.rows.length ? renderRows(diff.rows,file,esc) : '<div class="diff-empty">没有可显示的行差异</div>'
    const copy = diff.rows.length ? '<button type="button" class="ib" data-copy-diff aria-label="复制差异" title="复制差异">'+icon('copy',14)+'</button>' : ''
    return '<div class="'+classes+'"><details data-file-index="'+i+'" data-step="diff:'+esc(id)+'">'+
      '<summary class="diff-summary"'+title+'><span class="diff-closed">'+compact+'</span>'+
      '<span class="diff-open">'+badge+expanded+icon('chevron',13)+'</span></summary>'+
      '<section class="diff-card"><header><span class="cut" dir="auto"'+title+'>'+esc(file)+'</span>'+counts+spacer+copy+'</header>'+
      '<div class="diff-scroll" tabindex="0" role="region" aria-label="文件差异"><div class="diff-lines"'+(lazy?' data-diff-id="'+esc(m.id)+'"':'')+'>'+content+'</div></div>'+
      '</section></details>'+action+error+'</div>'
  })
}

export function fileChanges(m,ui){
  return changeRows(m,ui).join('')
}

// Replace the last write for each path with its real diff, preserving the
// original tool offsets used by progress notes. Earlier versions are not
// additional changed files. Pending reviews stay outside collapsed groups.
export const editRow=Symbol('rendered change')
export function groupedFileChanges(m,ui){
  if(!m.changes?.length)return {message:m,outside:''}
  const tools=[...(m.tools||[])],positions=new Map(),outside=[]
  for(const [index,t] of tools.entries()){
    if(t.error||t.tool&&!['edit','write'].includes(t.tool))continue
    const file=t.file||/^(?:编辑|写入草案|已编辑|写入)\s+(.+)$/u.exec(t.name||'')?.[1]
    if(typeof file!=='string'||!file)continue
    const key=fileKey(file)
    positions.set(key,index)
  }
  const rows=changeRows(m,ui)
  for(const [index,html] of rows.entries()){
    if(!html)continue
    const c=m.changes[index]
    if(!c.applied||c.error||c.undone){outside.push(html);continue}
    const at=positions.get(fileKey(c.file))
    // Older messages and file-block answers can have no matching tool.
    // Append a record instead of losing its review link or rendering it loose.
    if(at==null)tools.push({tool:'write',file:c.file,[editRow]:html})
    else tools[at]={...tools[at],tool:tools[at].tool||'write',[editRow]:html}
  }
  return {message:{...m,tools},outside:outside.join('')}
}

const diffIcon = '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" aria-hidden="true"><rect x="3" y="2" width="14" height="16" rx="2.75"/><path d="M8 7h4m-2-2v4m-3 5h6"/></svg>'
const undoIcon = '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5.5 2.5 2 6l3.5 3.5M2 6h7.5a4 4 0 0 1 0 8H7"/></svg>'

// The agent merges drafts per file. Keep original indices to find the correct
// review even when a different file in the same turn is awaiting approval.
export function changeSummary(m,{esc,icon,btn,canUndo}) {
  const edits = appliedChanges(m)
  if (!edits.length) return ''
  let added=0,removed=0,complete=true,reviewable=false
  const rows = edits.map(({change:c,index})=>{
    const file = String(c.file||'未命名文件').replaceAll('\\','/')
    const slash = file.lastIndexOf('/')+1
    const path = '<span class="change-path" dir="ltr"><span class="cut">'+esc(file.slice(0,slash))+'</span><span class="cut">'+esc(file.slice(slash))+'</span></span>'
    const counts = lineCounts(c.diff)
    if (counts) { added+=c.diff.added; removed+=c.diff.removed }
    else complete=false
    const attrs = ' class="change-file" title="'+esc(file)+'"'
    if (!Array.isArray(c.diff?.rows)) return '<div'+attrs+'>'+path+(counts||'<small>未记录差异</small>')+'</div>'
    reviewable=true
    return '<button type="button" data-review="'+index+'"'+attrs+'>'+path+counts+'</button>'
  })
  const undo = canUndo && edits.every(({change:c})=>c.canUndo) ?
    btn('undoChanges','撤销本轮更改','撤销'+undoIcon,'change-undo',m.id) : ''
  const view = reviewable ? '<button type="button" class="change-view" data-review="all">查看更改</button>' : ''
  const more = rows.length>3 ? '<details class="change-more" data-step="more:'+esc(m.id)+'"><summary>'+
    '<span>再显示 '+(rows.length-3)+' 个文件</span><span>收起</span>'+icon('chevron',15)+'</summary>'+rows.slice(3).join('')+'</details>' : ''
  return '<section class="change-summary" aria-label="本轮文件更改">'+
    '<header><span class="change-icon">'+diffIcon+'</span><div class="change-stats"><strong>已编辑 '+rows.length+' 个文件</strong>'+
    (complete?lineCounts({added,removed}):'')+'</div>'+undo+view+'</header>'+
    '<div class="change-files">'+rows.slice(0,3).join('')+more+'</div></section>'
}

function reviewChanges(button) {
  const summary=button.closest('.change-summary')
  const indices = new Set(button.dataset.review==='all'
    ? Array.from(summary.querySelectorAll('.change-file[data-review]'),row=>row.dataset.review)
    : [button.dataset.review])
  const targets = Array.from(summary.closest('.message').querySelectorAll('.file-change details[data-file-index]'))
    .filter(detail=>indices.has(detail.dataset.fileIndex))
  for (const detail of targets) {
    for(let group=detail;group;group=group.parentElement?.closest('details'))group.open=true
  }
  const first=targets[0]?.querySelector('summary')
  first?.focus({preventScroll:true})
  first?.scrollIntoView({block:'start',inline:'nearest'})
}

export function bindDiff(log,toast,resolveChange,esc) {
  // Do not tokenize hundreds of source lines for each closed diff every
  // time a new tool event arrives. Native toggle also handles keyboard use.
  if(resolveChange)log.addEventListener('toggle',event=>{
    const detail=event.target
    if(!detail.open||detail.dataset.fileIndex==null)return
    const lines=detail.querySelector('.diff-lines[data-diff-id]')
    if(!lines)return
    const c=resolveChange(lines.dataset.diffId,Number(detail.dataset.fileIndex))
    if(!c?.diff?.rows)return
    lines.innerHTML=renderRows(c.diff.rows,c.file,esc)
    delete lines.dataset.diffId
  },true)
  log.addEventListener('click',async event=>{
    const more=event.target.closest('.change-more>summary')
    if (more && !more.parentElement.open) {
      const card=more.closest('.change-summary')
      requestAnimationFrame(()=>card.scrollIntoView({block:card.offsetHeight>log.clientHeight-40?'start':'nearest'}))
      return
    }
    const review=event.target.closest('.change-summary [data-review]')
    if (review) return reviewChanges(review)
    const button = event.target.closest('[data-copy-diff]')
    if (!button) return
    const rows = button.closest('.diff-card').querySelectorAll('.diff-row')
    const prefix = {add:'+',remove:'-',context:' ',gap:''}
    const text = Array.from(rows,row=>prefix[row.dataset.line]+row.querySelector('.diff-source').textContent).join('\n')
    try {
      await navigator.clipboard.writeText(text)
      toast('已复制差异')
    } catch { toast('复制失败，请选中差异文本后手动复制。') }
  })
}
