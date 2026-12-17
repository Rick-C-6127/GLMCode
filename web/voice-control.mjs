import {clearVoiceEcho,isSpeaking,isVoiceEcho,playbackAtOnset,stopSpeech} from './voice.mjs'
import {mountMiniVoice} from './mini-voice.mjs'
import {mountDesktopMini} from './desktop-mini.mjs'

export function voiceInstruction(raw){
  const phrase=String(raw||'').trim().replace(/[，。！!？?.,\s]+$/,'')
  const command=phrase.replace(/^(?:请[\s，,、]*)?执[\s，,、]*行[，,。:：、\s]+/,'').trim()
  if(!command||command.length>4000||/^[\/／]/.test(command))return null
  // ASR inserts punctuation at pauses. Normalize only for exact control
  // phrases, including the actions speech must never authorize.
  const compact=command.replace(/[\s，。！？：；、,.!?:;…“”‘’「」『』"']/g,'')
  if(!compact)return null
  if(/^(停止操作|立即停止|取消操作|停止生成|停止回答)$/.test(compact))return {kind:'stop'}
  if(/^(停止朗读|别读了|暂停朗读)$/.test(compact))return {kind:'quiet'}
  if(/^(停止监听|关闭麦克风|退出语音)$/.test(compact))return {kind:'close'}
  if(compact==='拒绝这一步')return {kind:'deny'}
  if(/^(允许这一步|同意|执行|请执行)$/.test(compact))return null
  return {kind:'send',command}
}

// One native Windows recognizer at a time. Its owner keeps the handle, but
// only the focused GLMCode window consumes a completed utterance. No WAV,
// transcript or session is persisted in browser storage.
export function voiceControl({context,submit,stop,edit,notify,toast,onLevel}){
  const bridge=window.chrome?.webview
  const windowId=crypto.randomUUID(),bus=new BroadcastChannel('glm-voice')
  let session,recipient=windowId,panel,shown=false,expanded=true,count=0,previewTimer
  const native=!!(bridge&&window.glmNativeMini)
  const mount=native?mountDesktopMini:mountMiniVoice
  let utterance,ignore=false,flashUntil=0
  const post=(action,id)=>bridge?.postMessage('dictate:'+action+':'+id)
  function ensure(){
    if(!panel)panel=mount({onToggle:()=>toggle(),onEdit:edit,onClose:hide,
      onExpand:()=>{expanded=false;flashUntil=0;clearPreview();paint()},
      onNotify:()=>{expanded=true;count=0;paint();if(!notify())flash(context().status||'准备就绪')}})
    return panel
  }
  function paint(){
    if(!panel)return
    panel.state({listening:!!session,expanded,count})
    panel.root.toggleAttribute('open',!!session)
    if(session)panel.root.dataset.session=session.id
    else delete panel.root.dataset.session
  }
  function show(){
    if(!shown)bus.postMessage({type:'visible',windowId})
    ensure().show();shown=true;paint()
  }
  function visibility(){if(shown)hide();else show()}
  function flash(label){
    if(shown&&expanded)panel.flash(context().title,label,2700)
  }
  function clearPreview(){
    clearTimeout(previewTimer)
    panel?.transcript('')
  }
  function reset(){
    onLevel?.(0)
    clearPreview()
    if(session?.owner===windowId)clearTimeout(session.timer)
    session?.controller.abort()
    session=null;utterance=null;ignore=false
    paint()
  }
  function end(cancel=true){
    if(!session)return
    const {id,owner}=session
    if(owner===windowId){
      if(cancel)post('cancel',id)
      bus.postMessage({type:'end',id})
    }else bus.postMessage({type:'cancel',id})
    reset()
    stopSpeech()
  }
  function hide(){end();shown=false;panel?.hide()}
  function activate(id,owner,target){
    clearVoiceEcho()
    session={id,owner,target,controller:new AbortController()}
    expanded=true;count=0
    show()
    flash(target?'语音指挥 · '+(target.title||target.app):'正在听取语音')
  }
  function toggle(target){
    if(session&&!target){end();return}
    if(session){session.target=target;flash('语音指挥 · '+(target.title||target.app));return}
    show()
    if(!bridge)return toast('实时语音需要通过 GLMCode 桌面程序打开。')
    if(document.getElementById('offline-dictation'))return toast('请先结束听写。')
    stopSpeech()
    const id=crypto.randomUUID()
    recipient=windowId
    activate(id,windowId,target)
    bus.postMessage({type:'started',owner:windowId,id})
    session.timer=setTimeout(()=>end(),1805000)
    post('voice',id)
  }
  function receive(state,text=''){
    if(!session)return
    if(state==='level'){onLevel?.(Number(text));return}
    if(state==='listening'){session.ready=true;return}
    if(state==='speech'){
      utterance={view:context().view,playback:playbackAtOnset()}
      ignore=false
      clearPreview()
      if(!isSpeaking())stopSpeech()
      return
    }
    if(state==='rejected'){clearPreview();utterance=null;ignore=false;return}
    if(!['partial','text'].includes(state))return
    if(utterance&&utterance.view!==context().view)ignore=true
    if(ignore){if(state==='text'){ignore=false;utterance=null}return}
    const playback=utterance?.playback
    if(state==='text')utterance=null
    const instruction=voiceInstruction(text)
    const emergency=instruction&&['stop','quiet','close','deny'].includes(instruction.kind)
    if(!emergency&&isVoiceEcho(text,playback)){if(state==='text')clearPreview();return}
    if(!isSpeaking()||emergency||text.trim().length>=2)stopSpeech()
    if(state==='partial'){
      if(text.trim())panel.transcript(text)
      return
    }
    clearPreview()
    if(!instruction)return
    if(instruction.kind==='close'){end();return}
    if(instruction.kind==='quiet')return
    if(instruction.kind==='stop'){session.target=null;stop();flash('已停止操作');return}
    if(instruction.kind==='deny'){
      document.querySelector('.computer-dialog[open] [data-voice-reject]')?.click()
      return
    }
    if(document.querySelector('dialog[open]:not(.computer-dialog),#gallery,#profile-home'))return flash('返回对话后再说')
    if(document.querySelector('.computer-dialog[open]:not(:has([data-voice-reject]))'))return flash('请先选择要操作的窗口')
    const {command}=instruction
    panel.transcript(command)
    previewTimer=setTimeout(clearPreview,1600)
    const {id,controller,target}=session
    session.target=null
    Promise.resolve(submit({id,text:command,target,signal:controller.signal})).catch(err=>{
      if(!controller.signal.aborted)toast(err.message)
    })
  }
  bridge?.addEventListener('message',({data})=>{
    if(data?.type==='mini-action'&&data.action==='visibility'){visibility();return}
    if(!session||data?.type!=='dictation'||data.id!==session.id||session.owner!==windowId)return
    const {state,text}=data
    if(['error','cancel','done'].includes(state)){
      end(false)
      if(state==='error')toast(text||'本机语音识别无法启动。')
      return
    }
    if(recipient!==windowId)bus.postMessage({type:'voice',dest:recipient,id:session.id,state,text})
    else receive(state,text)
  })
  bus.onmessage=({data:d})=>{
    if(d.type==='visible'&&shown&&!session){shown=false;panel.hide();return}
    if(d.type==='focus'&&shown&&!session&&d.windowId!==windowId){
      shown=false;panel.hide()
      bus.postMessage({type:'show',dest:d.windowId})
      return
    }
    if(d.type==='show'&&d.dest===windowId&&document.hasFocus()){show();return}
    if(d.type==='started'&&session&&session.id!==d.id){end();return}
    if(d.type==='focus'&&session?.owner===windowId&&d.windowId!==recipient){
      recipient=d.windowId
      navigate()
      shown=false;panel.hide()
      bus.postMessage({type:'move',id:session.id,owner:windowId,dest:recipient})
      return
    }
    if(d.type==='move'){
      if(d.dest===windowId&&!session&&document.hasFocus()){
        activate(d.id,d.owner,null)
        ignore=true
      }else if(session?.id===d.id&&session.owner!==windowId&&d.dest!==windowId){
        reset();stopSpeech();shown=false;panel.hide()
      }
      return
    }
    if(!session||session.id!==d.id)return
    if(d.type==='cancel'&&session.owner===windowId)end()
    if(d.type==='end')reset()
    if(d.type==='voice'&&d.dest===windowId)receive(d.state,d.text)
  }
  function focus(){
    if(session?.owner===windowId&&recipient!==windowId){
      recipient=windowId
      clearVoiceEcho()
      ignore=true;show();flash('正在听取语音')
      bus.postMessage({type:'move',id:session.id,owner:windowId,dest:windowId})
    }else bus.postMessage({type:'focus',windowId})
  }
  let ready=false
  function navigate(){
    if(!session)return
    session.target=null
    utterance=null
    ignore=true
    clearPreview()
    stopSpeech()
    clearVoiceEcho()
  }
  window.addEventListener('focus',()=>{if(ready)focus()})
  window.addEventListener('pagehide',()=>{end();bus.close();panel?.destroy()},{once:true})
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&!native)end()})
  return {show,hide,toggle,flash,end,visibility,visible:()=>shown,
    ready(){ready=true;if(document.hasFocus())focus()},
    listening:()=>!!session&&shown,
    matches:id=>!!session&&shown&&session.id===id,
    clearWindow(){if(session?.target)end()},
    navigate,
    started(){if(shown&&expanded){clearTimeout(previewTimer);flashUntil=performance.now()+2800;flash('正在处理')}},
    status(text){
      const remaining=Math.round(flashUntil-performance.now())
      if(shown&&expanded&&remaining>0&&utterance==null&&text)panel.flash(context().title,text,remaining)
    },
    finished(){if(!shown||expanded)return;count++;paint()}}
}
