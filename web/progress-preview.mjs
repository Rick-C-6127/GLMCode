// The compact label only needs the path when more than one file shares a name.
export function previewRows(files){
  const paths=files.map(f=>f.file.replaceAll('\\','/'))
  const names=paths.map(path=>path.split('/').at(-1))
  const counts=new Map()
  for(const name of names){
    const key=name.toLowerCase()
    counts.set(key,(counts.get(key)||0)+1)
  }
  return files.map((file,i)=>({
    path:paths[i],name:counts.get(names[i].toLowerCase())>1?paths[i]:names[i],
    added:file.added,removed:file.removed,created:file.created
  }))
}

export function bindProgressPreview(button){
  const panel=document.createElement('div')
  panel.id='progress-preview'
  panel.setAttribute('role','region')
  panel.setAttribute('aria-label','本轮文件增删行数')
  panel.tabIndex=-1
  panel.hidden=true
  document.body.append(panel)
  button.setAttribute('aria-controls',panel.id)
  button.setAttribute('aria-expanded','false')
  let timer
  const close=()=>{
    clearTimeout(timer)
    panel.hidden=true
    button.setAttribute('aria-expanded','false')
    panel.replaceChildren()
  }
  function place(){
    if(panel.hidden)return
    const box=button.getBoundingClientRect()
    if(!box.width||!box.height)return close()
    const room=box.top-48,below=room<105&&innerHeight-box.bottom>room
    const height=below?innerHeight-box.bottom-12:room
    panel.style.maxHeight=Math.min(300,Math.max(40,height))+'px'
    panel.style.left=Math.max(8,Math.min(innerWidth-panel.offsetWidth-8,box.left+(box.width-panel.offsetWidth)/2))+'px'
    panel.style.top=(below?box.bottom+3:box.top-panel.offsetHeight-3)+'px'
  }
  function render(){
    if(button.hidden||!button.progressFiles?.length)return close()
    const rows=previewRows(button.progressFiles)
    const list=document.createDocumentFragment()
    const scroll=panel.scrollTop
    for(const r of rows){
      const row=document.createElement('div')
      row.className='preview-file'
      row.title=r.path+' · '+(r.created?'新建':'已写入')+' · 新增 '+r.added+' 行，删除 '+r.removed+' 行'
      const name=document.createElement('span')
      name.textContent=r.name
      const plus=document.createElement('span'),minus=document.createElement('span')
      plus.textContent='+'+r.added
      minus.textContent='-'+r.removed
      row.append(name,plus,minus)
      list.append(row)
    }
    panel.replaceChildren(list)
    panel.hidden=false
    button.setAttribute('aria-expanded','true')
    place()
    panel.scrollTop=scroll
  }
  const stay=()=>clearTimeout(timer)
  const delayClose=()=>{
    stay()
    timer=setTimeout(()=>{
      if(!panel.matches(':hover,:focus')&&!button.matches(':hover,:focus-visible'))close()
    },140)
  }
  button.addEventListener('pointerenter',e=>{
    if(e.pointerType==='touch')return
    stay()
    if(panel.hidden)timer=setTimeout(render,100)
  })
  button.addEventListener('focus',()=>{if(button.matches(':focus-visible'))render()})
  button.addEventListener('keydown',e=>{
    if(e.key==='ArrowUp'){
      e.preventDefault()
      render()
      panel.focus({preventScroll:true})
    }
  })
  for(const el of [button,panel]){
    el.addEventListener('pointerleave',delayClose)
    el.addEventListener('blur',delayClose)
  }
  panel.addEventListener('pointerenter',stay)
  button.addEventListener('click',close)
  button.addEventListener('progresschange',()=>{
    if(button.hidden)close()
    else if(!panel.hidden)render()
  })
  document.addEventListener('keydown',e=>{
    if(panel.hidden||e.key!=='Escape')return
    e.preventDefault()
    e.stopPropagation()
    if(document.activeElement===panel)button.focus({preventScroll:true})
    close()
  },true)
  document.addEventListener('pointerdown',e=>{if(!panel.contains(e.target)&&!button.contains(e.target))close()})
  window.addEventListener('blur',close)
  window.addEventListener('resize',place)
  const observer=new ResizeObserver(place)
  observer.observe(button)
  observer.observe(button.parentElement)
}
