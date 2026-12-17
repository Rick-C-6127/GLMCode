// Preserve source indices so a review link always opens the original diff.
export const fileKey=file=>file.replaceAll('\\','/').replace(/^\.\//,'').toLowerCase()
function written(files,legacy=false){
  const latest=new Map()
  for(const [index,change] of files.entries()){
    if(typeof change?.file!=='string'||!change.file||change.applied!==true||change.error)continue
    const key=fileKey(change.file)
    const {added,removed}=change.diff||change
    const created=change.created===true||change.revision===null
    const known=Number.isSafeInteger(added)&&Number.isSafeInteger(removed)&&added>=0&&removed>=0
    const changed=known?added+removed>0||created:!change.diff&&(legacy||created&&change.content==='')
    if(change.undone||!changed)latest.delete(key)
    else latest.set(key,{change,index})
  }
  return [...latest.values()]
}
export const latestFiles=files=>written(files).map(entry=>entry.change)
// Older writes with no line counts retain their original "未记录差异" card.
export const appliedChanges=message=>written(message?.changes||[],true)
function totals(current){
  let added=0,removed=0
  for(const file of current){
    added+=file.added??0
    removed+=file.removed??0
  }
  return {count:current.length,added,removed}
}
export const changeTotals=files=>totals(latestFiles(files))
// Only the running turn owns live progress. Completed writes remain in the
// message's review card and must never repopulate the composer on a redraw.
export function turnProgress(job,thread){
  return thread?.id&&job?.thread?.id===thread.id?job.fileProgress??[]:[]
}
function roll(slot,value,animate){
  const previous=slot.firstElementChild
  if(previous?.textContent===String(value))return
  const digit=document.createElement('span')
  digit.textContent=value
  slot.replaceChildren(digit)
  if(!previous||!animate)return
  const direction=value>Number(previous.textContent)?1:-1
  previous.setAttribute('aria-hidden','true')
  slot.append(previous)
  const options={duration:240,easing:'cubic-bezier(.2,.72,.25,1)'}
  previous.animate([{translate:'0 0',opacity:1},{translate:'0 '+(-direction*95)+'%',opacity:0}],options)
    .onfinish=()=>previous.remove()
  digit.animate([{translate:'0 '+(direction*95)+'%',opacity:0},{translate:'0 0',opacity:1}],options)
}
export function progressPill(button){
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  button.innerHTML='<span data-progress="applied"><span class="roll"></span> 个文件已更改'+
    '<span class="diff-added">+<span class="roll"></span></span><span class="diff-removed">-<span class="roll"></span></span></span>'
  const [count,added,removed]=button.querySelectorAll('.roll')
  button.progressFiles=[]
  return files=>{
    button.progressFiles=latestFiles(files)
    const next=totals(button.progressFiles)
    if(next.count){
      const animate=!reduced.matches&&!button.hidden
      roll(count,next.count,animate)
      roll(added,next.added,animate)
      roll(removed,next.removed,animate)
      button.setAttribute('aria-label',next.count+' 个文件已更改，新增 '+next.added+' 行，删除 '+next.removed+' 行，查看更改')
    }else{
      for(const slot of [count,added,removed])slot.replaceChildren()
      button.removeAttribute('aria-label')
    }
    button.hidden=!next.count
    button.dispatchEvent(new Event('progresschange'))
  }
}
