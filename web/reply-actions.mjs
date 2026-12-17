const pair='<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M6 7.5H3.4A1.4 1.4 0 0 0 2 8.9v5.3a1.4 1.4 0 0 0 1.4 1.4h6.7a2 2 0 0 0 2-1.5l1.2-5a1.6 1.6 0 0 0-1.55-2H9.9l.4-3.2A1.65 1.65 0 0 0 8.7 2L6 7.5v8"/><path d="M16 8.4h4.6A1.4 1.4 0 0 1 22 9.8v5.3a1.4 1.4 0 0 1-1.4 1.4H18L15.3 22a1.65 1.65 0 0 1-1.6-1.9l.2-1.9M18 8.4v8.1"/></svg>'
const speaker='<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.2 4.5 6.7 8H4a2 2 0 0 0-2 2v4a2 2 0 0 0 2 2h2.7l4.5 3.5a1 1 0 0 0 1.6-.8V5.3a1 1 0 0 0-1.6-.8ZM16.4 9a5 5 0 0 1 0 6m3.3-9a10 10 0 0 1 0 12"/></svg>'
const dots='<svg width="16" height="16" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="4" cy="10" r="1.55"/><circle cx="10" cy="10" r="1.55"/><circle cx="16" cy="10" r="1.55"/></svg>'
const label=v=>v===1?'回答得好':'回答得不好'

import {readVoice} from './voice.mjs'
export function replyActions({esc,icon,btn,ib,canRate,feedbackScope,replyName,toast}){
  let playing,lastAutomaticId
  const synth=window.speechSynthesis
  // Prime the installed voice list, but never send a reply to an online voice.
  synth?.getVoices()
  function voteButton(m){
    const selected=m.vote===1||m.vote===-1
    const text=(selected?label(m.vote):'评价回答')+' · '+feedbackScope(m)
    return '<button type="button" data-act="rateMenu" data-val="'+esc(m.id)+'" aria-haspopup="menu" aria-expanded="false" aria-label="'+esc(text)+'" title="'+esc(text)+'" class="ib'+(selected?' active':'')+'">'+
      (selected?icon(m.vote===1?'like':'dislike',16):pair)+'</button>'
  }
  function voteMenu(m){
    return [1,-1].map(v=>{
      const selected=m.vote===v
      return '<button type="button" role="menuitemradio" aria-checked="'+selected+'" class="choice" data-act="vote" data-val="'+esc(m.id)+':'+v+'" title="'+(selected?'再次点击可撤销评价':label(v))+'">'+
        icon(v===1?'like':'dislike',15)+label(v)+(selected?'<span class="tick">'+icon('check',13)+'</span>':'')+'</button>'
    }).join('')
  }
  function detail(m){
    return [m.image?.model||(m.localImage?'本机高清化':replyName(m)),m.direct?'直接回答':'',
      Number.isFinite(m.duration)?(m.duration/1000).toFixed(1)+' 秒':''].filter(Boolean).join(' · ')
  }
  const moreButton=m=>btn('replyMore','更多操作',dots,'ib',m.id)
  function controls(m){
    const text=!!m.content?.trim()
    const copy=text?ib('copy','copy','复制',m.id,15):''
    const ratings=canRate(m)?'<span class="ratings" data-message="'+esc(m.id)+'">'+voteButton(m)+'</span>':''
    const reading=playing?.id===m.id
    const listen=text?btn('listen',reading?'停止朗读':'朗读回答',reading?icon('stop',12):speaker,'ib',m.id):''
    const more=moreButton(m)
    const date=new Date(m.time+(m.duration||0))
    const stamp=Number.isFinite(date.getTime())?date.getHours()+':'+String(date.getMinutes()).padStart(2,'0'):''
    return '<div class="actions reply-actions">'+copy+ratings+listen+more+
      '<span class="small cut" title="'+esc(detail(m))+'">'+esc(stamp||detail(m))+'</span></div>'
  }
  function sync(id){
    const el=document.querySelector('[data-act=listen][data-val="'+CSS.escape(id)+'"]')
    if(!el)return
    const active=playing?.id===id
    el.title=active?'停止朗读':'朗读回答'
    el.setAttribute('aria-label',el.title)
    el.innerHTML=active?icon('stop',12):speaker
  }
  function stop(){
    if(!playing)return
    const {id,controller}=playing
    playing=null
    controller.abort()
    sync(id)
  }
  function speak(m,el){
    if(!m?.content?.trim())return
    // Automatic notifications are idempotent. A manual click can still
    // stop the current reading or synthesize the same answer from scratch.
    if(!el){
      if(lastAutomaticId===m.id)return
      lastAutomaticId=m.id
      if(playing?.id===m.id)return
    }
    const same=playing?.id===m.id
    stop()
    if(same)return
    const text=el?.closest('article')?.querySelector(':scope > .markdown:not(.task-note)')?.innerText.trim()||m.content
    const controller=new AbortController()
    playing={id:m.id,controller}
    sync(m.id)
    return readVoice(text,controller).catch(e=>toast(e.message)).finally(()=>{
      if(playing?.controller!==controller)return
      playing=null
      sync(m.id)
    })
  }
  return {voteButton,voteMenu,controls,detail,stop,speak,moreButton}
}
