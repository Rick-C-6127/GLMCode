export function mountDesktopMini({onToggle,onEdit,onExpand,onNotify,onClose}){
  const root=document.createElement('div')
  root.id='skydive-voice'
  root.hidden=true
  document.body.appendChild(root)
  const bridge=window.chrome.webview
  const state={type:'mini',visible:false,expanded:true,listening:false,count:0,title:'',text:''}
  let until=0
  function paint(){
    const duration=until?Math.max(0,Math.round(until-performance.now())):0
    if(until&&!duration){state.title='';state.text=''}
    bridge.postMessage({...state,duration,dark:document.documentElement.dataset.theme==='dark'})
  }
  function flash(title,text,duration=2700){
    if(!state.visible)return
    state.title=String(title||'').slice(0,140)
    state.text=String(text||'').slice(-240)
    until=duration?performance.now()+duration:0
    paint()
  }
  function hide(){
    state.visible=false
    state.title='';state.text=''
    paint()
  }
  const actions={toggle:onToggle,edit:onEdit,activity:()=>state.expanded?onExpand():onNotify(),close:onClose}
  function receive({data}){
    if(state.visible&&data?.type==='mini-action'&&Object.hasOwn(actions,data.action))actions[data.action]()
  }
  const observer=new MutationObserver(()=>{if(state.visible)paint()})
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
  bridge.addEventListener('message',receive)
  return {root,show(){state.visible=true;paint()},hide,
    state(patch){Object.assign(state,patch);if(state.visible)paint()},
    flash,transcript(text){flash(text?'正在听写':'',text,0)},
    destroy(){hide();root.remove();observer.disconnect();bridge.removeEventListener('message',receive)}}
}
