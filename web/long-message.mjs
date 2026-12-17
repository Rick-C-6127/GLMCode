// This is a display limit only. Keep the original message for editing,
// copying and model input, without laying out megabytes of hidden text.
const previewLimit=4096
export function previewText(text){
  if(text.length<=previewLimit)return text
  return text.slice(0,previewLimit).replace(/[\uD800-\uDBFF]$/,'')+'…'
}

export function createMessageFolds({log,esc,chevron}){
  const expanded=new Set()
  function bubble(m){
    if(!m.content)return ''
    const id=esc(m.id),open=expanded.has(m.id)
    const text=open?m.content:previewText(m.content)
    const visibility=m.content.length>previewLimit?' data-long':open?'':' hidden'
    return `<div class="bubble"><div class="bubble-text${open?' expanded':''}" id="bubble-${id}">${esc(text)}</div><button type="button" class="bubble-toggle" data-act="toggleMessage" data-val="${id}" aria-controls="bubble-${id}" aria-expanded="${open}"${visibility}>${open?'收起':'显示更多'}${chevron}</button></div>`
  }
  function measure(){
    // Read all heights before changing layout. Include hard line breaks
    // and lines that wrap as the sidebar or window changes width.
    const changes=[]
    for(const button of log.querySelectorAll('.bubble-toggle[aria-expanded="false"]:not([data-long])')){
      const text=button.previousElementSibling
      if(!text.clientHeight)continue
      const hidden=text.scrollHeight<=text.clientHeight+1
      if(button.hidden!==hidden)changes.push([button,hidden])
    }
    for(const [button,hidden] of changes)button.hidden=hidden
  }
  function toggle(button,m){
    const open=!expanded.has(m.id)
    const text=button.previousElementSibling
    const scroll=log.scrollTop,top=button.getBoundingClientRect().top
    if(open)expanded.add(m.id)
    else expanded.delete(m.id)
    text.textContent=open?m.content:previewText(m.content)
    text.classList.toggle('expanded',open)
    button.setAttribute('aria-expanded',String(open))
    button.firstChild.data=open?'收起':'显示更多'
    // Keep the start in view on expansion, and the button in place on collapse.
    if(open)log.scrollTop=scroll
    else{
      measure()
      const shift=button.getBoundingClientRect().top-top
      if(!button.hidden)log.scrollTop+=shift
    }
  }
  return {bubble,measure,toggle}
}
