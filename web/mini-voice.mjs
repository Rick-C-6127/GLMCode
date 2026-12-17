const glyph=content=>'<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">'+content+'</svg>'
const write=glyph('<path d="M8 3H5.9A2.9 2.9 0 0 0 3 5.9v8.2A2.9 2.9 0 0 0 5.9 17h8.2a2.9 2.9 0 0 0 2.9-2.9V12M7.2 12.8l.55-3 6.93-6.93a1.75 1.75 0 0 1 2.47 2.47l-6.92 6.93Z"/>')
const bell=glyph('<path d="M4.3 8a5.7 5.7 0 1 1 11.4 0c0 1.95.28 3.2 1.28 4.7.88 1.36.22 2.12-1.4 2.12H4.42c-1.62 0-2.28-.76-1.4-2.12C4 11.2 4.3 9.95 4.3 8Zm3.4 8.9a2.9 2.9 0 0 0 4.6 0"/>')
const arrow=glyph('<path d="m5 12.5 5-5 5 5"/>')
const waveform=glyph('<path d="M4.75 8.6v2.8M8.25 4.4v11.2m3.5-8.5v5.8m3.5-4.3v2.8" stroke-width="1.7"/>')
const cap=(value,min,max)=>Math.max(min,Math.min(max,value))

// The host owns the recording session. Rendering and dragging never start
// the microphone, synthesize an input gesture, or alter its authorization.
export function mountMiniVoice({onToggle,onEdit,onExpand,onNotify,onClose}={}){
  const root=document.createElement('div')
  root.id='skydive-voice'
  root.className='mini-voice'
  root.hidden=true
  root.setAttribute('role','group')
  root.setAttribute('aria-label','迷你语音控制条')
  root.innerHTML='<div class="mv-controls">'+
    '<button type="button" data-mini="edit" title="编辑消息" aria-label="编辑消息">'+write+'</button>'+
    '<button type="button" data-mini="toggle"><span class="mv-wave">'+waveform+'</span><span class="mv-dot"></span></button>'+
    '<button type="button" data-mini="activity"><span class="mv-bell">'+bell+'<span class="mv-count"></span></span><span class="mv-arrow">'+arrow+'</span></button>'+
    '</div><div class="mv-toast" role="status" aria-atomic="true"><b></b><span></span></div>'+
    '<div class="mv-options" hidden><button type="button" data-mini="reset">移回底部</button>'+
    '<button type="button" data-mini="close">关闭悬浮条</button></div>'
  document.body.append(root)
  const find=s=>root.querySelector(s),controls=find('.mv-controls'),toast=find('.mv-toast'),options=find('.mv-options')
  const toggle=find('[data-mini=toggle]'),activity=find('[data-mini=activity]'),badge=find('.mv-count')
  const listeners=new AbortController(),{signal}=listeners
  const current={listening:false,expanded:false,count:0}
  const caption=toast.lastElementChild
  let timer,frame,position,drag,moved=false

  function state(patch={}){
    Object.assign(current,patch)
    const {listening,expanded}=current
    const count=Math.max(0,Math.floor(Number(current.count)||0))
    root.classList.toggle('mv-recording',!!listening)
    root.classList.toggle('mv-expanded',!!expanded)
    toggle.setAttribute('aria-pressed',String(!!listening))
    toggle.title=listening?'停止监听':'开始语音指挥'
    toggle.setAttribute('aria-label',toggle.title)
    activity.title=expanded?'收起进度提示':count?'通知，'+count+' 条未读':'通知'
    activity.setAttribute('aria-label',activity.title)
    badge.textContent=count>99?'99+':String(count)
    badge.classList.toggle('mv-many',count>9)
    badge.hidden=!count
  }
  function place(){
    if(root.hidden||signal.aborted)return
    const w=root.offsetWidth,h=root.offsetHeight
    const left=8,right=innerWidth-w-8
    const top=Math.max(8,document.querySelector('#topbar')?.offsetHeight+6||0)
    const bottom=innerHeight-h-8
    const x=cap(position?.x??(innerWidth-w)/2,left,right)
    let y=cap(position?.y??bottom-13,top,bottom)
    if(!drag){
      // The input can grow, collapse, or move to the center on a new chat.
      for(const item of document.querySelectorAll('#dock,.gal-composer,.child-form,.cp-side-form')){
        const box=item.getBoundingClientRect()
        if(!box.width||!box.height||x+w<box.left-8||x>box.right+8)continue
        if(y+h>box.top-12&&y<box.bottom+12){
          y=box.top-h-12>=top?box.top-h-12:cap(box.bottom+12,top,bottom)
        }
      }
    }
    root.style.left=Math.round(x)+'px'
    root.style.top=Math.round(y)+'px'
    root.classList.toggle('mv-below',y<top+90)
    const half=toast.offsetWidth/2
    root.style.setProperty('--mv-center',Math.round(cap(x+w/2,half+8,innerWidth-half-8)-x)+'px')
    if(toast.classList.contains('mv-live'))followWords()
  }
  function schedule(){
    if(!frame&&!root.hidden)frame=requestAnimationFrame(()=>{frame=0;place()})
  }
  const observer=new ResizeObserver(schedule)
  for(const node of document.querySelectorAll('body,main,#dock,#inspector'))observer.observe(node)
  window.addEventListener('resize',schedule,{signal})
  function flash(title,text,durationMs=3000){
    clearTimeout(timer)
    toast.classList.remove('mv-live','mv-overflow')
    toast.firstElementChild.textContent=title||''
    caption.textContent=text||''
    caption.scrollLeft=0
    toast.classList.toggle('mv-visible',!!(title||text))
    if(durationMs>0)timer=setTimeout(()=>flash('','',0),durationMs)
  }
  function followWords(){
    // Keep the latest words in view regardless of script or window width.
    toast.classList.toggle('mv-overflow',caption.scrollWidth>caption.clientWidth)
    caption.scrollLeft=caption.scrollWidth
  }
  function transcript(text){
    const words=String(text??'').trim()
    if(!words)return flash('','',0)
    flash('正在听写',words,0)
    toast.classList.add('mv-live')
    followWords()
  }
  function hide(){
    clearTimeout(timer)
    if(frame)cancelAnimationFrame(frame)
    frame=0
    drag=null
    options.hidden=root.hidden=true
    root.classList.remove('mv-dragging')
    flash('','',0)
  }
  function close(){
    options.hidden=true
    if(onClose)onClose()
    else hide()
  }

  controls.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return
    options.hidden=true
    moved=false
    const box=root.getBoundingClientRect()
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:box.left,top:box.top}
    ;(e.target.closest('button')||controls).setPointerCapture(e.pointerId)
  }
  controls.onpointermove=e=>{
    if(!drag||drag.id!==e.pointerId)return
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y
    if(!moved&&Math.hypot(dx,dy)<4)return
    moved=true
    root.classList.add('mv-dragging')
    position={x:drag.left+dx,y:drag.top+dy}
    place()
  }
  controls.onlostpointercapture=controls.onpointercancel=controls.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId)return
    drag=null
    root.classList.remove('mv-dragging')
    if(moved)place()
  }
  root.onclick=e=>{
    if(moved&&e.detail){moved=false;return}
    options.hidden=true
    switch(e.target.closest('button')?.dataset.mini){
      case 'toggle':return onToggle?.()
      case 'edit':return onEdit?.()
      case 'activity':return current.expanded?onExpand?.():onNotify?.()
      case 'reset':position=null;place();toggle.focus();return
      case 'close':return close()
    }
  }
  root.oncontextmenu=e=>{
    e.preventDefault()
    options.hidden=!options.hidden
    if(!options.hidden)options.firstElementChild.focus()
  }
  root.onfocusout=e=>{if(!root.contains(e.relatedTarget))options.hidden=true}
  document.addEventListener('pointerdown',e=>{if(!root.contains(e.target))options.hidden=true},{signal})
  root.onkeydown=e=>{
    if(e.key!=='Escape')return
    e.stopPropagation()
    if(!options.hidden){options.hidden=true;toggle.focus()}
    else close()
  }
  state()
  return {root,show(){root.hidden=false;place()},hide,state,flash,transcript,
    destroy(){hide();listeners.abort();observer.disconnect();root.remove()}}
}
