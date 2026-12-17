import {avatar,mountTabs} from './children-tabs.mjs'
import {childActions} from './children-actions.mjs'
import {childProgress,childReplies} from './children-reply.mjs'
export {activityButton,openActivity} from './children-tabs.mjs'

let currentPanel
const manual = new Map()

const glyphs = {
  agent: '<rect x="4" y="4.5" width="16" height="9.5" rx="3"/><path d="M12 4.5v-2M6.5 21a5.6 5.6 0 0 1 11 0"/><circle cx="9" cy="9" r=".7"/><circle cx="15" cy="9" r=".7"/>',
  add: '<path d="M4 12h16M12 4v16"/>'
}
function glyph(name, size = 16) {
  return `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${glyphs[name]}</svg>`
}

function age(task) {
  const seconds = Math.max(0,Math.floor((Date.now()-(task.finished || task.started))/1000))
  if (task.status==='running') return seconds+' 秒'
  if (seconds<60) return '刚刚'
  if (seconds<3600) return Math.floor(seconds/60)+' 分钟前'
  if (seconds<86400) return Math.floor(seconds/3600)+' 小时前'
  return Math.floor(seconds/86400)+' 天前'
}
const statuses = {running:'进行中',done:'已完成',error:'失败',cancelled:'已取消'}
const title = task => task.name || task.title || task.question || '子任务'
const description = task => {
  if (task.status==='error') return task.error || '任务未完成'
  if (task.status==='cancelled') return '已取消'
  return task.answer?.replace(/^\s*#{1,6}\s+|\*\*|`/g,'') || (task.status==='running'?'正在处理…':'没有返回正文')
}

export function unmountChildren() {
  currentPanel?.dispose()
  currentPanel = null
}

// A panel update runs inside the main response stream. Its failure must not
// close that stream or signal cancellation to the primary task.
function updatePanel(update){
  const panel=currentPanel
  if(!panel)return
  try{update(panel)}
  catch(error){
    console.error('侧栏刷新失败',error)
    if(!panel.reported){
      panel.reported=true
      panel.toast('侧栏刷新失败，请重新打开侧栏。主任务仍会继续。')
    }
  }
}
export function showChildTask(task) {
  if(task?.threadId)updatePanel(panel=>{if(task.threadId===panel.threadId)panel.accept(task)})
}
export function syncChildModel(){updatePanel(panel=>panel.syncModel())}
export function syncChildFiles(){updatePanel(panel=>panel.syncFiles())}

export function mountChildren({inspector,api,stream,icon,esc,markdown,toast,threadId,onClose,onFiles,context,tab,onAttach,startSideJob}) {
  if(currentPanel&&currentPanel.parent===threadId)return currentPanel.reuse(tab)
  unmountChildren()
  const tasks=new Map(), motifsById=new Map(), opened=new Set(), stopping=new Set(), removed=new Set()
  const replies=childReplies({esc,icon,markdown})
  const lifecycle=new AbortController()
  let loading=!!threadId, error='', fetching=false, sending=false, lastRefresh=0
  let workspace
  const owner=threadId||'side-draft:'+crypto.randomUUID()
  const active=()=>!lifecycle.signal.aborted && !inspector.hidden
  const allowsDelegation=()=>{
    const {opts,thread}=context()
    return opts.model!=='luna'&&thread?.model!=='luna'
  }
  const noDelegation='Luna 不能委派子智能体，仍可独立使用侧边聊天。'
  let canDelegate=allowsDelegation()
  const button=(key,label,contents,cls='')=>`<button type="button" data-child="${key}" title="${label}" aria-label="${label}" class="${cls}">${contents}</button>`
  inspector.classList.add('child-panel')
  inspector.hidden=false
  inspector.setAttribute('aria-label','子智能体')
  inspector.innerHTML=`<form class="child-form" hidden>
    <div class="child-form-head">${glyph('agent')}<span data-child-label>${esc(context().childModel)}</span><span class="spacer"></span>${button('dismiss','收起输入框',icon('x',14))}</div>
    <textarea rows="3" maxlength="4000" placeholder="给子智能体安排一项任务" aria-label="子任务内容"></textarea>
    <div class="child-form-foot"><span>仅发送本次任务</span><span class="spacer"></span>
      <button type="submit" aria-label="发送子任务" title="发送子任务" disabled>${icon('up',17)}</button>
    </div>
  </form>
  <div class="child-list"></div>`
  const find = s=>inspector.querySelector(s)
  const list=find('.child-list'), form=find('.child-form'), input=form.querySelector('textarea')
  const submit=form.querySelector('[type=submit]')
  const {controls,dismiss}=childActions({inspector,icon,esc,toast,api,signal:lifecycle.signal,owner,tasks,
    canRetry:task=>!!task.side||allowsDelegation(),
    retry(task){
      if(task.side)return workspace.retry(task)
      if(sending)return toast('请先等待当前子任务完成。')
      return send(task.question,false)
    },
    remove(key){removed.add(key);tasks.delete(key);opened.delete(key);motifsById.delete(key)},
    redraw:()=>draw(true)})

  function row(task) {
    if(!motifsById.has(task.id))motifsById.set(task.id,motifsById.size)
    const running=task.status==='running'
    const stop=button('stop','取消任务',icon('stop',11)+'取消','child-stop')
    const detail=!opened.has(task.id)?'':`<div class="child-detail">
      <div class="child-meta">${esc(task.modelLabel||task.model||'GLM-3.5 Luna')}<span>·</span>${statuses[task.status]}</div>
      <div class="child-question">${esc(task.question)}</div>
      ${replies.render(task)}
      ${task.error && task.status==='error'?`<div class="child-error">${esc(task.error)}</div>`:''}
      ${running?'':controls(task)}
    </div>`
    return `<article data-child-id="${esc(task.id)}" data-state="${task.status}">
      <div class="child-line">
        <button type="button" class="child-summary" data-child="open" aria-expanded="${opened.has(task.id)}">
          ${avatar(task.avatar??motifsById.get(task.id))}
          <span class="child-text">
            <span class="child-title"><span class="cut">${esc(title(task))}</span><time>${age(task)}</time></span>
            <span class="child-desc cut">${esc(description(task))}</span>
          </span>
        </button>
        ${running?stop:''}
      </div>
      ${detail}
    </article>`
  }
  function draw(force=false){
    if(!active())return
    dismiss()
    canDelegate=allowsDelegation()
    if(!canDelegate)form.hidden=true
    workspace?.sync(false,force)
    const all=[...tasks.values()].filter(t=>!t.side).sort((a,b)=>b.started-a.started)
    form.querySelector('[data-child-label]').textContent=context().childModel
    const live=all.filter(t=>t.status==='running')
    const done=all.filter(t=>t.status!=='running')
    const group=(label,items)=>!items.length?'':`<h3>${label} · ${items.length}</h3>${items.map(row).join('')}`
    const banner=error?`<div class="child-error" role="alert">${esc(error)} ${button('reload','重新加载','重新加载')}</div>`:''
    let html=group('进行中',live)+group('已结束',done)
    if(!all.length&&!error){
      html=loading?'<p class="child-empty" role="status">正在读取任务…</p>':
        `<div class="child-empty">${avatar(2)}<strong>${esc(context().childModel)}</strong>
          ${!canDelegate?noDelegation:threadId?'本次对话还没有子任务。'+button('add','新建子任务',glyph('add',14)+'新建子任务'):'开始对话后可使用子智能体。'}
        </div>`
    }
    const focus=document.activeElement
    const id=focus?.closest('[data-child-id]')?.dataset.childId
    const action=focus?.dataset.child
    const add=threadId&&all.length?(canDelegate?button('add','新建子任务',glyph('add',14)+'新建子任务','cp-add-task'):
      `<p class="child-unavailable">${noDelegation}</p>`):''
    replies.replace(list,banner+html+add)
    for(const el of list.querySelectorAll('[data-child-id]')){
      const key=el.dataset.childId
      if(stopping.has(key))el.querySelector('[data-child=stop]')?.setAttribute('disabled','')
      if(id===key&&action)el.querySelector('[data-child="'+action+'"]')?.focus({preventScroll:true})
    }
  }
  function merge(task,refresh=false) {
    if(!task?.id || removed.has(task.id) || task.threadId!==owner || !Object.hasOwn(statuses,task.status)) return false
    const old=tasks.get(task.id)
    if(old&&old.status!=='running'&&task.status==='running')return false
    if(refresh&&old&&old.status===task.status&&(old.answer?.length||0)>=(task.answer?.length||0)&&childProgress(old)===childProgress(task))return false
    tasks.set(task.id,{...old,...task})
    return true
  }
  function accept(task){
    if(!active())return
    const old=tasks.get(task.id)
    if(!merge(task))return
    if(old?.status==='running'&&task.status==='running'){
      if(task.side)return workspace?.sync()
      const el=[...list.querySelectorAll('[data-child-id]')].find(r=>r.dataset.childId===task.id)
      if(el){
        el.querySelector('.child-desc').textContent=description(task)
        replies.update(el,tasks.get(task.id))
        return
      }
    }
    draw()
  }
  async function refresh(){
    if(!threadId||!active()||fetching)return
    fetching=true
    lastRefresh=Date.now()
    try{
      const snapshot=new Map(tasks)
      const items=await api('children',{id:threadId},lifecycle.signal)
      if(!active())return
      let changed=loading||!!error
      for(const item of items){
        if(item.status==='running'&&snapshot.get(item.id)!==tasks.get(item.id))continue
        if(merge(item,true))changed=true
      }
      loading=false
      error=''
      if(changed)draw()
    }catch(e){
      if(active()){loading=false;error=e.message;draw()}
    }finally{fetching=false}
  }
  function composer(show){
    if(!threadId||show&&!allowsDelegation())return
    form.hidden=!show
    if(show)input.focus()
  }
  function updateForm(){
    input.disabled=sending
    submit.disabled=sending||!input.value.trim()
  }

  // A running task belongs to its conversation. Closing this panel leaves it
  // running. Only a deliberate stop requests cancellation on the server.
  async function send(prompt,fromForm,side){
    if(!prompt||!side&&(!threadId||sending))return
    if(!side&&!allowsDelegation()){draw();toast(noDelegation);return false}
    const controller=new AbortController()
    let task
    if(!side){sending=true;updateForm()}
    const endJob=threadId?startSideJob?.(threadId):undefined
    try{
      await stream('child',{id:owner,prompt,side},event=>{
        const next=event.task||event.done
        if(next){
          if(next.threadId!==owner||!next.id)throw Error('子任务未关联到当前对话。')
          if(!task){
            manual.set(next.id,controller)
            if(active()&&!side){
              opened.add(next.id)
              if(fromForm){input.value='';composer(false)}
              list.scrollTop=0
            }
          }
          task={...next}
        }
        if(task&&event.delta)task.answer=(task.answer||'')+event.delta
        if(task)showChildTask(task)
      },controller.signal)
      if(!task||task.status==='running')throw Error('子任务连接中断，请刷新查看结果。')
    }catch(e){
      if(controller.signal.aborted)return true
      if(task?.status==='running')showChildTask({...task,status:'error',error:e.message,finished:Date.now()})
      if(active()&&!stopping.has(task?.id))toast(e.message)
    }finally{
      if(task)manual.delete(task.id)
      endJob?.()
      if(!side){sending=false;if(active())updateForm()}
    }
    return !!task
  }
  async function cancel(task){
    if(!task||task.status!=='running'||stopping.has(task.id))return
    stopping.add(task.id)
    draw()
    try{
      const result=await api('cancelChild',{id:task.id})
      if(result?.id===task.id&&result.threadId===task.threadId)showChildTask(result)
      const pending=tasks.get(task.id)?.status==='running'&&result?.status!=='done'
      if(pending){
        showChildTask({...tasks.get(task.id),status:'cancelled',error:'已取消',finished:Date.now()})
      }
      if(pending||result?.status==='cancelled')manual.get(task.id)?.abort()
    }catch(e){
      if(active())toast(e.message)
    }finally{
      stopping.delete(task.id)
      if(active()){draw();refresh()}
    }
  }
  input.oninput=updateForm
  form.onsubmit=e=>{e.preventDefault();void send(input.value.trim(),true)}
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){
      e.preventDefault()
      form.requestSubmit()
    }
  }
  inspector.addEventListener('click',async e=>{
    const b=e.target.closest('[data-child]')
    if(!b)return
    const key=b.closest('[data-child-id]')?.dataset.childId
    const task=tasks.get(key)
    try{
      switch(b.dataset.child){
        case 'add':composer(true);break
        case 'dismiss':composer(false);break
        case 'reload':await refresh();break
        case 'open':
          if(task?.side){workspace.choose('side:'+task.side);break}
          if(opened.has(key))opened.delete(key)
          else opened.add(key)
          draw()
          break
        case 'stop':await cancel(task);break
      }
    }catch(err){toast(err.message)}
  },{signal:lifecycle.signal})
  function syncModel(){
    if(active()&&canDelegate!==allowsDelegation())draw()
  }
  const timer=setInterval(()=>{
    if(!active())return
    syncModel()
    let running=false
    for(const el of list.querySelectorAll('[data-child-id]')){
      const task=tasks.get(el.dataset.childId)
      if(!task)continue
      if(task.status==='running')running=true
      const time=el.querySelector('time')
      const label=age(task)
      if(time.textContent!==label)time.textContent=label
    }
    if(running&&Date.now()-lastRefresh>5000)void refresh()
  },1000)
  function dispose(){
    clearInterval(timer)
    lifecycle.abort()
    if(!inspector.classList.contains('child-panel'))return
    inspector.classList.remove('child-panel','child-wide')
    inspector.removeAttribute('aria-label')
    inspector.hidden=true
    inspector.replaceChildren()
  }
  workspace=mountTabs({inspector,api,icon,esc,toast,context,threadId,tasks,controls,replies,initial:tab,lifecycle,form,list,onAttach,onFiles,onClose,send,cancel,openForm:composer})
  currentPanel={threadId:owner,parent:threadId,accept,dispose,syncModel,syncFiles:workspace.syncFiles,toast,reuse(tab){
    syncModel()
    if(tab)workspace.choose(tab)
    else workspace.sync()
    void refresh()
  }}
  draw()
  void refresh()
}
