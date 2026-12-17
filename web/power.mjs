import {effortLabels} from '/lib/context.mjs'
import {effectivePower,powerIssue,showPowerIssue} from './api-models.mjs'

const levels=Object.keys(effortLabels)
const last=levels.length-1
const bolt='<svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-width="1.45" aria-hidden="true"><path d="M11 2 3.8 10.1c-.62.75-.32 1.35.55 1.35H9L8 17.6c-.1.6.42.83.83.37l7.4-8.38c.48-.6.18-1.13-.65-1.13h-4.55l.94-6.05c.1-.55-.48-.95-.97-.41Z"/></svg>'
export function powerPanel(name,arrow){
  return `<div class="power-face">${slider(name,arrow)}</div>
    <div class="power-models" inert>
      <div class="power-list" role="menu" aria-label="选择模型">
        <div class="power-title">选择模型</div>
        <div class="power-local"></div>
        <button class="power-option power-api" type="button" role="menuitem" aria-haspopup="menu" aria-expanded="false">
          <span>API 模型</span>${arrow}
        </button>
      </div>
      <div class="power-remote" role="menu" aria-label="API 模型" hidden></div>
    </div>`
}

function slider(name,arrow){
  return `<div class="power-head">
    <button class="power-bolt" type="button">${bolt}</button>
    <button class="power-heading" type="button" data-act="modelList" aria-label="切换模型">
      <strong></strong><span class="power-caption"><span class="cut">${name}</span>${arrow}</span>
    </button>
  </div>
  <div class="power-range">
    <div class="power-groove" aria-hidden="true">
      <div class="power-fill"><div class="power-sky"><div class="power-ambient"></div><div class="power-flight"></div></div></div>
      <div class="power-ticks">${levels.map((_,i)=>`<i style="left:${i*100/last}%"></i>`).join('')}</div>
    </div>
    <div class="power-thumb" aria-hidden="true"><i></i></div>
    <input type="range" class="power-input" aria-label="推理强度" min="0" max="${last}" step="1">
  </div>`
}

// Native range for keyboard / assistive technology. Pointer dragging uses a
// continuous visual position, with discrete provider values on release.
export function wirePower(panel,anchor,selection,save,close,{models,defaultModel,openSettings,icon,maxTokens}){
  const {effort:key}=selection
  let fast=!!selection.fast,model=selection.model
  const face=panel.querySelector('.power-face'),picker=panel.querySelector('.power-models')
  const heading=face.querySelector('.power-heading')
  const local=picker.querySelector('.power-local'),remote=picker.querySelector('.power-remote')
  const api=picker.querySelector('.power-api'),list=picker.querySelector('.power-list')
  const events=new AbortController(),{signal}=events
  const above=anchor().getBoundingClientRect().top>panel.getBoundingClientRect().top
  const input=panel.querySelector('.power-input'), rail=panel.querySelector('.power-range')
  const headline=panel.querySelector('strong'),boltButton=panel.querySelector('.power-bolt')
  const sky=panel.querySelector('.power-sky'),thumb=panel.querySelector('.power-thumb')
  const reduced=matchMedia('(prefers-reduced-motion: reduce)')
  const maxIndex=levels.length-1
  let picked=Math.max(0,levels.indexOf(key)),saved=picked,drag=null
  const selectedItem=()=>models.find(item=>item.id===model)

  // Keep both timelines mounted. The bolt crossfades them without resetting
  // the gradient, thumb or the phase of any speck.
  const ambient=sky.querySelector('.power-ambient'),flight=sky.querySelector('.power-flight')
  for(let i=0;i<14;i++){
    const star=document.createElement('b')
    const size=1.55+(i*37%9)*.16
    star.style.cssText=`left:${3+(i*73%94)}%;top:${14+(i*41%72)}%;width:${size}px;height:${size}px;animation-delay:-${(i*67%210)/45}s;animation-duration:${2.55+(i%8)*.26}s`
    ambient.append(star)
    const path=document.createElement('i')
    const duration=1.9/(.8+((i*17+2)%29)/70)
    path.style.cssText=`top:${12+(i*43+7)%76}%;--dot:${1.6+(i*5%13)*.105}px;--alpha:${.42+(i*11%17)/30};animation-duration:${duration}s;animation-delay:-${duration*((i+.4)/14)}s`
    flight.append(path)
  }
  function burst(){
    if(reduced.matches)return
    for(let i=0;i<12;i++){
      const particle=document.createElement('b')
      thumb.append(particle)
      const angle=i*2.4,dist=19+(i*13%17)
      const move=`translate(${dist*Math.cos(angle)}px,${dist*Math.sin(angle)}px)`
      const animation=particle.animate([
        {opacity:0,transform:'scale(.25)'},
        {offset:.26,opacity:.85},
        {opacity:0,transform:move+' scale(.5)'}
      ],{duration:420+i*12,easing:'cubic-bezier(.18,.6,.4,1)'})
      animation.onfinish=()=>particle.remove()
    }
  }
  function updateTrigger(){
    const owner=anchor()
    if(!owner)return
    const value=levels[picked],label=effortLabels[value]
    const name=models.find(m=>m.id===model)?.name||'选择模型'
    owner.dataset.level=value
    owner.dataset.fast=String(fast)
    owner.querySelector('.cut').textContent=name
    owner.querySelector('.effort').textContent=label
    owner.setAttribute('aria-label','选择模型及推理强度，'+name+'，'+label+(fast?'，无需思考':''))
    owner.setAttribute('aria-expanded','true')
    const caption=heading.querySelector('.cut')
    if(caption.textContent!==name)caption.textContent=name
  }
  function speed(){
    panel.dataset.fast=String(fast)
    boltButton.setAttribute('aria-pressed',String(fast))
    boltButton.title=fast?'关闭快速模式，恢复所选推理强度':'快速模式 · 无需思考'
    boltButton.setAttribute('aria-label',boltButton.title)
  }
  function show(position,animate=true){
    const index=Math.round(position*maxIndex)
    const prior=picked
    picked=index
    const value=levels[picked],label=effortLabels[value]
    rail.style.setProperty('--pos',position)
    panel.dataset.level=value
    input.value=String(index)
    input.setAttribute('aria-valuetext',label)
    if(headline.textContent!==label)headline.textContent=label
    updateTrigger()
    if(animate&&prior!==picked){
      if(!reduced.matches)headline.animate([
        {opacity:.3,transform:`translateY(${index>prior?4:-4}px)`},
        {opacity:1,transform:'translateY(0)'}
      ],{duration:165,easing:'ease-out'})
      if(picked===maxIndex)burst()
    }
  }
  function commit(){
    show(picked/maxIndex)
    if(picked===saved&&!selectedItem()?.api)return
    const issue=powerIssue(selectedItem(),{effort:levels[picked]},maxTokens)
    if(issue){
      show(saved/maxIndex,false)
      showPowerIssue(issue)
      return
    }
    if(picked===saved)return
    saved=picked
    save({effort:levels[picked]})
  }
  function slide(e){
    const box=rail.getBoundingClientRect()
    const fraction=(e.clientX-box.left-22)/(box.width-36)
    show(Math.min(1,Math.max(0,fraction)))
  }
  show(picked/maxIndex,false)
  speed()
  boltButton.onclick=()=>{
    const issue=powerIssue(selectedItem(),{fast:!fast},maxTokens)
    if(issue)return showPowerIssue(issue)
    fast=!fast
    speed()
    updateTrigger()
    save({fast})
  }
  input.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary)return
    e.preventDefault()
    input.focus({preventScroll:true})
    drag=e.pointerId
    input.setPointerCapture(drag)
    rail.classList.add('grabbing')
    slide(e)
  }
  input.onpointermove=e=>{if(e.pointerId===drag)slide(e)}
  function finish(e){
    if(e.pointerId!==drag)return
    drag=null
    rail.classList.remove('grabbing')
    if(e.type==='pointerup'){slide(e);commit()}
    else show(saved/maxIndex)
  }
  input.onpointerup=input.onpointercancel=input.onlostpointercapture=finish
  input.oninput=()=>{if(drag===null){show(input.valueAsNumber/maxIndex);commit()}}
  input.onkeydown=e=>{
    if(e.key==='Enter'){e.preventDefault();close();anchor()?.focus()}
    if(e.key==='Escape'&&drag!==null)show(saved/maxIndex)
  }
  input.focus({preventScroll:true})

  // The power controls stay mounted while either level of the picker is open.
  const buttons=menu=>[...menu.querySelectorAll('button:not([disabled])')]
  const focus=button=>{button?.focus({preventScroll:true});button?.scrollIntoView({block:'nearest'})}
  function place(){
    const owner=anchor()
    if(!owner||signal.aborted)return
    const rect=owner.getBoundingClientRect(),choosing=!picker.inert
    const space=Math.max(72,innerHeight-18)
    // Reserve the flyout's space before hover. It always opens on the right,
    // even when the composer is on the right edge of a narrow window.
    const width=choosing?Math.min(280,Math.floor((innerWidth-22)*.54)):Math.min(innerWidth-18,256)
    const reserve=choosing?Math.min(216,innerWidth-22-width)+4:0
    const height=choosing?Math.min(space,list.scrollHeight):96
    const x=Math.min(innerWidth-width-9-reserve,Math.max(9,rect.right-width))
    const bottom=rect.bottom+8,top=rect.top-height-8
    const up=above?top>=8||bottom+height>innerHeight-8:bottom+height>innerHeight-8&&top>=8
    const y=Math.max(8,Math.min(innerHeight-height-8,up?top:bottom))
    Object.assign(panel.style,{width:width+'px',height:height+'px',left:x+'px',top:y+'px',transformOrigin:up?'90% 100%':'90% 0%'})
    if(remote.hidden)return
    remote.style.width=Math.min(256,innerWidth-x-width-13)+'px'
    const h=Math.min(space,remote.scrollHeight)
    remote.style.left=(width+4)+'px'
    const target=y+api.offsetTop-list.scrollTop-6
    const ry=Math.max(9,Math.min(innerHeight-9-h,target))
    remote.style.top=(ry-y)+'px'
  }
  function hideApi(){
    clearTimeout(hover)
    clearTimeout(leave)
    remote.hidden=true
    clicked=false
    api.setAttribute('aria-expanded','false')
    place()
  }
  function showApi(keyboard){
    if(picker.inert)return
    remote.hidden=false
    api.setAttribute('aria-expanded','true')
    place()
    if(keyboard)focus(remote.querySelector('[aria-checked="true"]')||remote.querySelector('button'))
  }
  function changePage(choose,keyboard=false){
    if(!remote.hidden)hideApi()
    face.inert=choose
    picker.inert=!choose
    panel.dataset.page=choose?'models':'slider'
    place()
    if(choose){
      if(keyboard)focus(local.querySelector('[aria-checked="true"]')||api)
      else list.focus({preventScroll:true})
    }else input.focus({preventScroll:true})
  }
  function option(parent,item,checked,value=item.id){
    const button=document.createElement('button')
    button.type='button'
    button.className='power-option'
    button.dataset.act='model'
    if(!item.api||value==='default')button.dataset.val=value
    button.setAttribute('role','menuitemradio')
    button.setAttribute('aria-checked',String(checked))
    const name=document.createElement('span')
    name.className='cut'
    name.textContent=item.name
    button.title=item.label?item.label+' · '+item.name:item.name
    button.append(name)
    if(checked)button.insertAdjacentHTML('beforeend',icon('check',16))
    button.onclick=e=>{
      e.stopPropagation()
      if(item.id!==model){
        model=item.id
        const power=effectivePower(item,{effort:levels[saved],fast},maxTokens)
        fast=power.fast
        saved=levels.indexOf(power.effort)
        speed()
        show(saved/maxIndex,false)
        save({model,...power})
      }
      changePage(false)
      setupModels()
    }
    parent.append(button)
  }
  function setupModels(){
    local.replaceChildren()
    remote.replaceChildren()
    const fallback=models.find(item=>item.id===defaultModel)||models.find(item=>item.id==='heretic')||models[0]
    if(fallback)option(local,{id:fallback.id,name:'默认',label:fallback.name},false,'default')
    const cloud=models.filter(m=>m.api)
    for(const item of models.filter(m=>!m.api))option(local,item,item.id===model)
    let provider
    for(const item of cloud){
      if(provider!==item.label){
        provider=item.label
        const name=document.createElement('div')
        name.className='power-title cut'
        name.textContent=provider
        remote.append(name)
      }
      option(remote,item,item.id===model)
    }
    api.classList.toggle('current',cloud.some(m=>m.id===model))
    if(!cloud.length){
      const empty=document.createElement('div')
      empty.className='power-title'
      empty.textContent='还没有接入 API 模型'
      remote.append(empty)
    }
    const manage=document.createElement('button')
    manage.type='button'
    manage.className='power-option api-manage'
    manage.textContent=cloud.length?'管理 API 模型':'接入 API'
    manage.onclick=()=>{close();openSettings()}
    remote.append(manage)
  }
  list.tabIndex=-1
  setupModels()
  heading.onclick=e=>{e.stopPropagation();changePage(true,!e.detail)}
  let hover,leave,clicked=false
  api.onclick=e=>{
    clearTimeout(hover)
    if(clicked&&!remote.hidden)return hideApi()
    clicked=true
    showApi(!e.detail)
  }
  api.onpointerenter=e=>{
    clearTimeout(leave)
    if(e.pointerType==='mouse'&&remote.hidden)hover=setTimeout(()=>{if(!signal.aborted)showApi(false)},140)
  }
  api.onpointerleave=()=>clearTimeout(hover)
  // Moving diagonally to an upper API row often crosses a local model.
  // Give the pointer time to reach the flyout before collapsing it.
  local.onpointerenter=()=>{if(!remote.hidden)leave=setTimeout(hideApi,300)}
  local.onpointerleave=remote.onpointerenter=()=>clearTimeout(leave)
  list.onscroll=()=>{if(!remote.hidden)place()}
  picker.onkeydown=e=>{
    const sub=!remote.hidden
    if(e.key==='ArrowLeft'||e.key==='Escape'){
      e.preventDefault();e.stopPropagation()
      if(sub){hideApi();focus(api)}
      else changePage(false)
      return
    }
    if(e.key==='ArrowRight'&&e.target===api){e.preventDefault();showApi(true);return}
    if(!['ArrowUp','ArrowDown','End','Home'].includes(e.key))return
    e.preventDefault()
    const items=buttons(sub?remote:list).filter(el=>el.offsetHeight>0)
    const i=items.indexOf(e.target)
    focus(items[e.key==='Home'?0:e.key==='End'?items.length-1:
      e.key==='ArrowUp'?(i>0?i-1:items.length-1):(i+1)%items.length])
  }
  window.addEventListener('resize',place,{signal})
  panel.dataset.page='slider'
  return {refresh(){updateTrigger();place()},dispose(){clearTimeout(hover);clearTimeout(leave);events.abort()}}
}
