import {replyActions} from './reply-actions.mjs'

// Share the main reply renderer and local speech engine. The handlers below
// own child IDs, so no child action can fall through to a main chat action.
export function childActions({inspector,icon,esc,toast,signal,tasks,api,owner,redraw,retry,remove,canRetry}){
  const btn=(action,title,html,cls='',value='')=>'<button type="button" data-act="'+action+'" data-val="'+esc(value)+
    '" title="'+esc(title)+'" aria-label="'+esc(title)+'" class="'+cls+'">'+html+'</button>'
  const ib=(action,titleIcon,title,value,n)=>btn(action,title,icon(titleIcon,n),'ib',value)
  const replies=replyActions({esc,icon,btn,ib,toast,canRate:m=>m.status==='done'&&!!m.content?.trim(),
    replyName:()=> 'GLM-3.5 Luna',feedbackScope:m=>'GLM-3.5 Luna · '+(m.side?'仅本侧边聊天':'仅本对话的子任务')})
  const message=t=>({...t,content:t.answer,time:t.started,duration:t.finished-t.started})
  const controls=t=>'<div class="child-actions" data-answer="'+esc(t.id)+'">'+replies.controls(message(t))+'</div>'
  const pending=new Set()
  const menu=document.createElement('div')
  menu.className='child-reply-menu'
  menu.setAttribute('role','menu')
  let trigger,task
  const dismiss=(focus=false)=>{
    trigger?.setAttribute('aria-expanded','false')
    menu.remove()
    if(focus)trigger?.focus({preventScroll:true})
    trigger=task=undefined
  }
  function show(el,item,confirm=false){
    if(trigger===el&&!confirm)return dismiss(true)
    dismiss()
    trigger=el
    task=item
    const rating=el.dataset.act==='rateMenu'
    menu.classList.toggle('vote-menu',rating)
    el.setAttribute('aria-expanded','true')
    const choice=(a,key,label)=>btn(a,label,icon(key,15)+label,'choice')
    menu.setAttribute('aria-label',rating?'评价回答':confirm?'确认删除':'更多操作')
    menu.innerHTML=rating?replies.voteMenu(message(item)):confirm?
      '<div class="caption">删除这条子任务及回复？</div>'+choice('cancel','x','取消')+choice('remove','trash','确认删除'):
      '<div class="caption">'+esc(replies.detail(message(item)))+'</div>'+
      (canRetry(item)?choice('retry','refresh','再次生成'):'')+choice('deleteMessage','trash','删除消息')
    for(const option of menu.querySelectorAll('button:not([role])'))option.setAttribute('role','menuitem')
    document.body.append(menu)
    const rect=el.getBoundingClientRect()
    menu.style.left=Math.max(8,Math.min(innerWidth-menu.offsetWidth-8,rect.left))+'px'
    menu.style.top=(rect.bottom+menu.offsetHeight+12<innerHeight?rect.bottom+5:Math.max(8,rect.top-menu.offsetHeight-5))+'px'
    ;(menu.querySelector('[aria-checked=true]')||menu.querySelector('button')).focus({preventScroll:true})
  }
  document.addEventListener('pointerdown',e=>{
    if(trigger&&!trigger.contains(e.target)&&!menu.contains(e.target))dismiss()
  },{signal})
  inspector.addEventListener('scroll',()=>dismiss(),{capture:true,signal})
  window.addEventListener('resize',()=>dismiss(),{signal})
  signal.addEventListener('abort',()=>{dismiss();replies.stop()},{once:true})
  menu.onkeydown=e=>{
    e.stopPropagation()
    if(['Escape','Tab'].includes(e.key)){e.preventDefault();return dismiss(true)}
    if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return
    const list=[...menu.querySelectorAll('button')]
    const i=list.indexOf(document.activeElement)
    e.preventDefault()
    list[e.key==='Home'?0:e.key==='End'?list.length-1:(i+(e.key==='ArrowDown'?1:-1)+list.length)%list.length]?.focus()
  }
  menu.onclick=async e=>{
    e.stopPropagation()
    const el=e.target.closest('[data-act]')
    if(!el||!task)return
    const key=task.id,item=tasks.get(key),action=el.dataset.act
    if(!item||pending.has(key))return dismiss()
    if(action==='deleteMessage')return show(trigger,item,true)
    dismiss(true)
    if(action==='cancel')return
    pending.add(key)
    try{
      if(action==='retry')return await retry(item)
      const v=Number(el.dataset.val.split(':').at(-1))
      const result=await api('changeChild',{id:owner,task:key,...(action==='remove'?{remove:true}:{vote:item.vote===v?0:v})})
      if(signal.aborted)return
      if(result.removed===key){
        replies.stop()
        remove(key)
        toast('已删除子智能体消息')
      }else{
        item.vote=result.vote
        toast(!item.vote?'已撤销反馈':item.side?'已记录本侧边聊天偏好':'已记录本对话子任务偏好')
      }
      redraw()
    }catch(error){if(!signal.aborted)toast(error.message)}
    finally{pending.delete(key)}
  }
  inspector.addEventListener('click',async e=>{
    const el=e.target.closest('.child-actions button[data-act]')
    if(!el)return
    e.stopPropagation()
    const id=el.closest('[data-answer]').dataset.answer
    const item=tasks.get(id)
    if(!item||pending.has(id))return
    try{
      if(el.dataset.act==='copy'){await navigator.clipboard.writeText(item.answer);toast('已复制')}
      if(el.dataset.act==='listen')replies.speak(message(item),el)
      if(el.dataset.act==='rateMenu'||el.dataset.act==='replyMore')show(el,item)
    }catch(error){toast(error.message)}
  },{signal})
  return {controls,dismiss}
}
