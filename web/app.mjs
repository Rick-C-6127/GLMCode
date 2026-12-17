import { playNotice } from './notify.mjs'
import './art-wait.mjs'
import {previewAttachments} from './lightbox.mjs'
import {viewedHTML,followViewed,previewViewed,updateViewed} from './viewed.mjs'
import {permissions,permissionMenu,askAccess,askCommand} from './access.mjs'
import {screenshotIntent,screenshotReview} from '/lib/screenshot-intent.mjs'
import {createExtras} from './extras.mjs'
import {dictate} from './dictation.mjs'
import {createComputer,desktopCommand,emptyCommand,bindWindow,windowLabel,validFrame} from './computer.mjs'
import {voiceControl} from './voice-control.mjs'
import {syncChildModel,syncChildFiles,mountChildren,unmountChildren,showChildTask,activityButton,openActivity} from './children.mjs'
import {imageBridge} from './image-bridge.mjs'
import icons from './assets/icons.mjs'
import {createSidebarMenus,moreButton,renderGroups} from './menus.mjs'
import {marked} from './assets/marked.mjs'
import {openSettings} from './settings.mjs'
import {effortLabels,canRate,toolExampleLeak,staleToolCall,retainedUsage,contextState,isApiModel,pausedToolTask,isEditorReply,editorPrompt} from '/lib/context.mjs'
import {profileButton,profileMenu,openProfile,closeProfile} from './profile.mjs'
import {powerPanel,wirePower} from './power.mjs'
import {apiModels,effectivePower} from './api-models.mjs'
import {groupedFileChanges,editRow,bindDiff,changeSummary} from './file-diff.mjs'
import {bindProgressPreview} from './progress-preview.mjs'
import {replyActions} from './reply-actions.mjs'
import {configureSpeech} from './voice.mjs'
import {turnProgress,progressPill,fileKey} from './change-progress.mjs'
import {createMessageFolds} from './long-message.mjs'
import {taskProcess,taskProgress,toolDetail,visibleReply} from './task-process.mjs'
import {applyDraft,canApply,draftLabel,draftRecovery,recoverDraftText,toolFailure} from './draft-review.mjs'

const $=s=>document.querySelector(s)
const side=$('#side'),header=$('#header'),prompt=$('#prompt'),log=$('#log'),popup=$('#popup'),sheet=$('#sheet'),inspector=$('#inspector')
const [token,initialThread]=location.hash.slice(1).split('&thread=')
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon=(k,n=18)=>`<i class="ico" style="width:${n}px;height:${n}px" aria-hidden="true">${icons[k]||icons.bot}</i>`
const btn=(a,label,html,cls='',val='')=>`<button type="button" class="${cls}" data-act="${a}" data-val="${esc(val)}" title="${esc(label)}" aria-label="${esc(label)}">${html}</button>`
const ib=(a,k,label,v='',n=18)=>btn(a,label,icon(k,n),'ib',v)
const choice=(a,v,k,label,desc='',check=false)=>btn(a,label,`${k?icon(k,17):''}<span>${esc(label)}${desc?`<small>${esc(desc)}</small>`:''}</span>${check?'<i class="tick">'+icon('check',16)+'</i>':''}`,'choice',v)
const caption=t=>`<div class="caption">${esc(t)}</div>`
const chevron=icon('chevron',13)
const folds=createMessageFolds({log,esc,chevron})
const spacer='<span class="spacer"></span>'
const state={}
bindDiff(log,toast,(id,index)=>id===running?.previewId?running.previewChanges[index]:
  current?.messages.find(m=>m.id===id)?.changes?.[index],esc)
const showProgress=progressPill($('#file-progress'))
bindProgressPreview($('#file-progress'))
let current=null,project='main',opts={},files=[],running,toastTimer,menuOwner,back=[],forward=[],streaming='',statusText='',attachedSources=[],attachedMemory=null,follow=true,editor
const confirmAccess=()=>askAccess(icon)
const theme=()=>state.settings.theme==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):state.settings.theme
const dbProject=()=>state.projects?.find(p=>p.id===project)||state.projects?.[0]
const models=()=>[
  ...(state.communityInstalled?[{id:'heretic',name:'GLM-3.5 Sol'}]:[]),
  ...(state.lunaInstalled?[{id:'luna',name:'GLM-3.5 Luna'}]:[]),
  ...(state.settings.modelPath?[{id:'local',name:state.settings.modelPath.split(/[\\/]/).pop()}]:[]),
  ...apiModels(state.profiles)
]
const fallbackModel=()=>models().find(m=>!m.api)?.id||'heretic'
const modelName=id=>models().find(m=>m.id===id)?.name||'选择模型'
function replyName(m){
  if(m?.model?.includes('/')&&!m.image)return models().find(item=>item.id===m.model)?.name||'API 模型'
  const aliases={'Qwen3.5-9B Heretic':'GLM-3.5 Sol','Qwen3.5-2B':'GLM-3.5 Luna'}
  const label=m?.modelLabel
  return label&&!m?.model?.includes('/')&&Object.hasOwn(aliases,label)?aliases[label]:label||modelName(m?.model)
}
function toast(text){
  const el=$('#toast')
  ;(document.querySelector('dialog[open]')||document.body).appendChild(el)
  el.textContent=text
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer=setTimeout(()=>el.classList.remove('show'),3400)
}
async function request(name,body={},signal){
  const res=await fetch('/api/'+name,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal})
  if(!res.ok)throw Error((await res.json().catch(()=>null))?.error||'请重新启动应用')
  return res
}
const api=async (...args)=>(await request(...args)).json()
configureSpeech(api,()=>state.settings)
const sidebarMode=()=>opts.mode
const sidebarProject=()=>project
const computer=createComputer({api,icon,esc,toast})
let computerWindow=null,liveTools=[],livePages=[],activityKind=''
function clearWindow(){
  if(computerWindow){computerWindow=null;renderDock()}
  mini.clearWindow()
}
async function selectWindow(voice=false){
  if(running||remoteThread)throw Error(busyHint)
  if(opts.mode!=='code')throw Error('请切换到 Codex 模式使用电脑操作。')
  if(files.length)throw Error('请单独发送电脑操作指令，先移除附件。')
  const view=viewId
  const target=await computer.choose({...opts,prompt:prompt.value,modelLabel:modelName(opts.model),voice:voice||mini.listening()})
  if(!target||viewId!==view||running||remoteThread)return false
  if(target.options.model!==opts.model||target.permission!==opts.permission)throw Error('模型或权限已更改，请重新选择窗口。')
  if(target.voice){
    computerWindow=null
    renderDock()
    mini.toggle(target)
    return false
  }
  mini.clearWindow()
  computerWindow=target
  renderDock()
  prompt.focus()
  return true
}

const images=imageBridge({token,api,request,icon,toast,esc,log,protect:()=>state.settings?.preserveDetails!==false})
let galleryCleanup,galleryOptions
const busyHint='模型正在被其他对话占用，请等该对话结束后再发送'
let viewId=0,navigation=0
const here=()=>!!running&&(running.thread?running.thread.id===current?.id:running.view===viewId)
let remoteThread=null,checkTimer,checkVersion=0
const activityChannel=new BroadcastChannel('glm-turn')
const occupied=()=>running?!here():!!remoteThread
const mini=voiceControl({
  context:()=>({view:viewId,title:current?.title||dbProject()?.name||'新聊天',status:here()?statusText:''}),
  edit:()=>{closeMenu();prompt.focus()},
  notify:()=>{if(current){log.scrollTop=log.scrollHeight;follow=true}return false},
  stop:()=>{
    for(let i=queue.length-1;i>=0;i--)if(queue[i].voice)queue.splice(i,1)
    displayQueue()
    if(here())void stopTurn()
  },
  submit:receiveVoice,toast
})
async function receiveVoice(voice){
  if(occupied())return toast(busyHint)
  if(computerWindow&&!voice.target){
    voice.target=computerWindow
    computerWindow=null
    renderDock()
  }
  voice.view=viewId
  const item={text:voice.text,files:[],threadId:current?.id,voice}
  if(!running)return send(false,item)
  const tail=queue.at(-1)
  if(tail?.voice?.id===voice.id&&tail.voice.target===voice.target&&tail.threadId===item.threadId)
    tail.text+='\n'+item.text
  else queue.push(item)
  displayQueue()
  controlTurn({interrupt:true})
}
// Send only a wake-up notification across windows. The server remains the
// authority if a document closes without posting a completion event.
async function checkActivity(){
  clearTimeout(checkTimer)
  const version=++checkVersion
  if(running)return
  try{
    const active=await api('activeThread')
    if(version!==checkVersion||running||remoteThread===active)return
    const old=remoteThread
    remoteThread=active
    if(!state.settings)return
    renderDock()
    const {threads}=await api('init')
    if(version!==checkVersion||running)return
    state.threads=threads
    renderSide()
    if(old&&current?.id===old&&old!==active){
      const result=await api('thread',{id:old})
      if(!running&&current?.id===old&&version===checkVersion){current=result;opts=fields(result);render()}
    }
  }catch{/* Leave the current draft untouched during a service restart. */}
  finally{if(version===checkVersion&&remoteThread&&!running)checkTimer=setTimeout(checkActivity,1800)}
}
activityChannel.onmessage=e=>{
  if(e.data==='voice-settings'&&state.settings){
    void api('init').then(({settings:{voice,voiceBlend,voiceWeight}})=>{
      Object.assign(state.settings,{voice,voiceBlend,voiceWeight})
    }).catch(e=>toast(e.message))
    return
  }
  void checkActivity()
}
window.addEventListener('focus',checkActivity)
const drafts=new Map()
const draftKey=()=>current?.id||'new:'+project
function closeGallery(){
  if(!$('#gallery'))return
  galleryCleanup?.();galleryCleanup=null
  $('#gallery')?.remove()
  document.body.classList.remove('gallery-open')
  closeMenu()
  render()
  prompt.focus()
}
async function openGallery(){
  if($('#gallery'))return closeGallery()
  if(!preserveEdits())return
  const {mountGallery}=await import('./gallery.mjs')
  if($('#gallery'))return
  unmountChildren();inspector.hidden=true;editor=null
  if(innerWidth<=800)document.body.classList.add('collapsed')
  const container=document.createElement('div')
  container.id='gallery'
  $('main').append(container)
  document.body.classList.add('gallery-open')
  try{
    galleryOptions={...fields(opts),mode:'chat',permission:'off',web:false}
    galleryCleanup=mountGallery({container,icon,esc,toast,api,modelButton:()=>modelButton(galleryOptions),blocked:()=>running||remoteThread?busyHint:'',open:images.open,run:images.run,
      imageURL:images.imageURL,imageBlob:async id=>(await request('readImage',{id})).blob(),onExit:closeGallery,
      async onReference(file,text){
        if(files.some(f=>f.url))throw Error('当前对话草稿中已有图片。请先发送或移除，以免混用参考图。')
        const before=files.length
        await loadFiles([file])
        if(files.length<=before)return
        closeGallery()
        if(text)insert([prompt.value,text].filter(Boolean).join('\n'))
        else if(!prompt.value.trim())toast('已附上参考图，可以描述修改，或输入“参考这张图的画风，画……”')
      },
      generate:async({prompt:text,template})=>{
        if(running||remoteThread)throw Error(busyHint)
        const selection={...galleryOptions}
        await navigate(null,'',true,true)
        if(current||running||$('#gallery'))return
        project='';opts=selection
        render()
        await send(false,{text,files:[],imageGeneration:true,template})
      },
      mic(input){dictate(input,toast)}})
  }catch(e){closeGallery();throw e}
}
function modelAnchor(){return $('#gallery .gal-model .model')||$('#tools .model')}

async function stream(name,body,onEvent,signal){
  const response=await request(name,body,signal)
  // Thread events can echo multi-megabyte prompts. Join partial lines only
  // when complete instead of copying and scanning the same prefix per chunk.
  let pending=[]
  for await(const chunk of response.body.pipeThrough(new TextDecoderStream(),{signal})){
    const parts=chunk.split('\n'),tail=parts.pop()
    for(const part of parts){
      let line=part
      if(pending.length){pending.push(part);line=pending.join('');pending=[]}
      if(!line)continue
      const event=JSON.parse(line)
      if(event.error)throw Error(event.error)
      onEvent(event)
      if(name==='chat'&&event.done)return
    }
    if(tail)pending.push(tail)
  }
  const data=pending.join('')
  if(data.trim()){
    const e=JSON.parse(data)
    if(e.error)throw Error(e.error)
    onEvent(e)
  }
}
function nativePick(type){
  const bridge=window.chrome?.webview
  if(!bridge)return Promise.resolve('')
  return new Promise(resolve=>{
    const handler=e=>{if(e.data?.type===type){bridge.removeEventListener('message',handler);resolve(e.data.path)}}
    bridge.addEventListener('message',handler)
    bridge.postMessage(type)
  })
}
const fields=o=>({model:o.model,...effectivePower(models().find(m=>m.id===o.model),o,state.settings.apiMaxTokens),mode:o.mode,permission:o.permission,web:o.web})
async function refresh(){
  const prev=state.settings
  Object.assign(state,await api('init'))
  if(prev&&['voice','voiceWeight','voiceBlend'].some(k=>prev[k]!==state.settings[k]))
    activityChannel.postMessage('voice-settings')
  if(!current&&!state.projects.some(p=>p.id===project))project=state.projects[0].id
  if(current&&!here()){
    const prior=current
    const latest=await api('thread',{id:prior.id})
    if(prior===current&&!here())current=latest
  }
  if(!current&&!here()){
    const next=fields(state.settings)
    if(prev&&opts.model&&prev.model===next.model){
      for(const key of Object.keys(next))if(prev[key]===state.settings[key])next[key]=opts[key]
    }
    opts=next
  }
  if(!models().some(m=>m.id===opts.model))opts.model=fallbackModel()
  Object.assign(opts,effectivePower(models().find(m=>m.id===opts.model),opts,state.settings.apiMaxTokens))
  if($('#gallery .gal-model')&&galleryOptions){
    if(!models().some(m=>m.id===galleryOptions.model))galleryOptions.model=fallbackModel()
    Object.assign(galleryOptions,effectivePower(models().find(m=>m.id===galleryOptions.model),galleryOptions,state.settings.apiMaxTokens))
    $('#gallery .gal-model').innerHTML=modelButton(galleryOptions)
  }
  render()
  return state
}
const viewProfile=()=>openProfile({state,api,icon,esc,toast,settings,closeGallery})
function settings(tab='account'){
  clearWindow()
  openSettings(tab,{state,api,stream,icon,esc,toast,refresh,nativePick,openProfile:viewProfile,confirmAccess,mini})
}
const queue=[]
let pendingOptions={},activeTurnId='',isWorking=false,interruption=false,artProgress,looked=[]
const extras=createExtras({api,state,icon,esc,ib,btn,menu,popup,choice,closeMenu,toast,modal,renderSide,prompt,insert,settings,viewProfile,openGallery,send,isRunning:()=>!!running,openArchives:()=>searchThreads(true)})
function displayQueue(){
  const el=$('#queue')
  const same=!queue[0]?.threadId||queue[0].threadId===current?.id
  el.hidden=!queue.length||!!running||!same
  el.innerHTML=el.hidden?'':queue.map((q,i)=>'<div class="row"><span>尚未发送</span><span class="cut">'+esc(q.text.slice(0,256)||q.files[0]?.name)+'</span>'+ib('unqueue','x','移除未发送的消息',i,14)+'</div>').join('')
  const incoming=$('#draft .incoming')
  if(incoming)incoming.innerHTML=here()&&same?queue.map(q=>
    '<div class="message usertext"><div class="bubble">'+esc(q.text.length>1200?q.text.slice(0,1200)+'…':q.text||q.files[0]?.name)+'</div></div>').join(''):''
}
async function stopTurn(){
  const job=running
  if(!job||job.stopping)return
  if(!activeTurnId||!job.thread||job.directAbort||artProgress)return job.abort()
  // Leave the response stream open until the server has committed the
  // interrupted message and any writes that actually completed.
  job.stopping=true
  const turn=activeTurnId
  const fallback=setTimeout(()=>{if(running===job)job.abort()},4000)
  job.clearStop=()=>clearTimeout(fallback)
  try{
    await api('turnControl',{id:job.thread.id,turn,stop:true},AbortSignal.timeout(2500))
  }catch{if(running===job)job.abort()}
}
function controlTurn(patch){
  if(!activeTurnId||!running)return
  const job=running,turn=activeTurnId,id=job.thread.id
  if(patch.interrupt){
    if(interruption||job.stopping)return
    interruption=true
    job.actions.abort()
    job.approval?.abort()
    computer.dismiss?.()
  }
  const pending=api('turnControl',{id,turn,...patch},AbortSignal.timeout(3000)).then(r=>{
    if(turn!==activeTurnId||running!==job)return
    if(r.status==='waiting')isWorking=true
    if(r.status==='interrupted')interruption=true
    if(patch.interrupt&&r.status==='waiting')job.abort()
  }).catch(e=>{
    if(job!==running)return
    if(patch.interrupt)job.abort()
    else toast(e.message)
  })
  effortWrite=Promise.allSettled([effortWrite,pending])
}
function nextOptions(patch){
  Object.assign(opts,patch)
  Object.assign(pendingOptions,patch)
  controlTurn(patch)
  if(patch.model)syncChildModel()
  toast('已切换，将从下一轮生效')
}
function queueMessage(){
  if(!prompt.value.trim()&&!files.length)return
  if(/^\/(?:new|compact)\s*$/.test(prompt.value.trim()))return toast('请等本轮结束后再使用这个命令。')
  queue.push({text:prompt.value,files,threadId:current?.id})
  prompt.value='';files=[]
  follow=true
  renderDock();prompt.focus()
  log.scrollTop=log.scrollHeight
  controlTurn({interrupt:true})
}
async function sendQueued(owner){
  if(running||!queue.length)return
  if(queue[0].threadId&&queue[0].threadId!==(owner||current)?.id)return
  const queued=queue.shift()
  displayQueue()
  try{await send(false,queued,owner)}catch(err){toast(err.message)}
}

function age(ts){
  const min=Math.floor((Date.now()-ts)/60000)
  return min<1?'刚刚':min<60?min+' 分钟':min<1440?Math.floor(min/60)+' 小时':Math.floor(min/1440)+' 天'
}
const sideJobs=new Map()
const threadBusy=id=>!!(running?.thread?.id===id||remoteThread===id||sideJobs.get(id))
function syncBusy(id){
  if(!id)return
  for(const el of side.querySelectorAll('.thread'))if(el.dataset.val===id){
    el.querySelector('.thread-spinner').hidden=!threadBusy(id)
  }
}
function startSideJob(id){
  sideJobs.set(id,(sideJobs.get(id)||0)+1)
  syncBusy(id)
  return ()=>{
    const left=sideJobs.get(id)-1
    if(left)sideJobs.set(id,left)
    else sideJobs.delete(id)
    syncBusy(id)
  }
}
function threadItem(t){
  return `<div class="thread row${current?.id===t.id?' selected':''}${t.unread?' unread':''}" role="button" tabindex="0" data-act="thread" data-val="${esc(t.id)}">
    ${t.pinned?icon('pin',13):''}${t.unread?'<i class="unread-dot" aria-label="未读"></i>':''}<span class="cut">${esc(t.title)}</span>
    <span class="age">${age(t.updated)}</span><i class="spinner thread-spinner" role="status" aria-label="任务运行中" ${threadBusy(t.id)?'':'hidden'}></i>${moreButton('more',t.id,'对话选项',esc)}</div>`
}
let filter='all',maximize=false
const folded=new Set(),closedGroups=new Set()
function folderToggle(p,chats){
  if(!chats.length)return icon('folder',16)
  return `<button class="fold" data-act="fold" data-val="${esc(p.id)}" aria-expanded="${!folded.has(p.id)}" aria-label="展开或收起项目">${icon('folder',16)+chevron}</button>`
}
function renderTop(){
  $('#topbar').innerHTML=ib('side','sidebar','切换侧边栏','',16)+ib('back','left','后退','',15)+ib('forward','next','前进','',14)+
    ['文件','编辑','视图','帮助'].map((label,i)=>btn('top',label,label,'tmenu',i)).join('')+spacer+
    btn('win','最小化','<span>─</span>','win','minimize')+
    btn('win',maximize?'还原':'最大化','<span>'+(maximize?'❐':'□')+'</span>','win','maximize')+
    btn('win','关闭',icon('x',15),'win quit','close')
  $('[data-act="back"]').disabled=!back.length
  $('[data-act="forward"]').disabled=!forward.length
}
function renderSide(){
  sidebarMenus.close()
  const old=$('.scroll')?.scrollTop||0
  const activeMode=sidebarMode(),isCode=activeMode==='code'
  const nav=(a,k,label,v='')=>btn(a,label,icon(k,16)+label,'navitem'+(a==='new'&&!current&&!isCode?' selected':''),v)
  const mode=filter==='mode'?activeMode:filter
  const visible=state.threads.filter(t=>!t.archived&&(mode==='all'||(mode==='pins'?t.pinned:t.mode===mode||running?.thread?.id===t.id)))
  const grouped=mode==='all'?visible.filter(t=>t.mode===activeMode):visible
  const chatProjects=new Set(grouped.map(t=>t.project))
  const projects=(mode==='all'?activeMode:mode)==='chat'?state.projects.filter(p=>chatProjects.has(p.id)||(p.id!=='main'&&p.id===sidebarProject())):state.projects
  side.innerHTML=`<div class="row brandrow">
    ${btn('mode','切换模式','GLMCode'+chevron,'brand')}
    ${spacer}${ib('filter','filter','筛选对话','',15)}${ib('search','search','搜索对话','',15)}
  </div>
  <div class="scroll">
    <nav>
      ${nav('new','new','新聊天')}
      ${nav('knowledge','book','资料空间')}
      ${isCode?nav('review','branch','代码审查'):''}
      ${extras.pins()}
      ${nav('settings','plugin','插件','api')}
      ${nav('extras','four','更多')}
    </nav>
    ${renderGroups({projects,threads:grouped},grouped,{esc,icon,ib,threadItem,folderToggle,closed:closedGroups,active:!current&&isCode?project:null})}
    <div class="group-title recent">最近</div>
    <div class="recent-list">${visible.slice().sort((a,b)=>b.updated-a.updated).slice(0,45).map(threadItem).join('')||'<div class="empty-side">暂无聊天</div>'}</div>
  </div>
  <footer>${profileButton(state.settings,icon,esc)}</footer>`
  $('.scroll').scrollTop=old
}
function positionSummaryTip(event){
  const owner=event.target.closest('[data-act=activity]')
  if(!owner)return
  const r=owner.getBoundingClientRect()
  document.body.style.setProperty('--summary-x',r.left+r.width/2+'px')
  document.body.style.setProperty('--summary-y',Math.max(3,r.top-41)+'px')
}
header.addEventListener('pointerover',positionSummaryTip)
header.addEventListener('focusin',positionSummaryTip)
function renderHeader(){
  renderTop()
  const shortcut=document.body.classList.contains('collapsed')?ib('new','new','新聊天'):''
  if(!current){
    const temporary=opts.mode==='chat'?btn('temporary','临时聊天','<svg class="private-symbol" width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 10q8-3 16 0M4.5 9 6 4q.2-.8 1.5-.8h5Q13.8 3.2 14 4l1.5 5M8 14q2-2 4 0"/><circle cx="5.5" cy="14.5" r="2.6"/><circle cx="14.5" cy="14.5" r="2.6"/></svg>','ib'):''
    header.innerHTML=shortcut+spacer+temporary+ib('children','sideRight','切换右侧面板','new',16)
    header.querySelector('[data-act=temporary]')?.setAttribute('aria-pressed',String(document.body.classList.contains('temporary')))
    return
  }
  header.innerHTML=`${shortcut}
    ${current.temporary?'<span class="title">临时聊天</span>':btn('more','对话选项','<span class="cut">'+esc(current.title)+'</span>'+chevron,'title',current.id)}
    ${spacer}
    ${ib('export','upload','导出 Markdown',current.id,16)}
    ${activityButton()}
    ${ib('children','sideRight','切换右侧面板','new',16)}`
}
const suggestions=[
  ['code','编写代码','请在当前工作区创建一个简洁的个人主页，使用 HTML、CSS 和 JavaScript 实现，支持深浅模式切换。'],
  ['globe','联网搜索','搜索并整理 DeepSeek V4.1 Flash 的最新公开更新，附上来源链接。'],
  ['sparkles','创作故事','你是一位在星际航站工作的领航员，我是一位刚抵达的旅客。请用简短的场景和对话开启故事。']
]
const welcomeMark=`<svg class="welcome-mark" width="48" height="48" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path stroke-width="2.8" d="M10.5 10.7C13.4 1.4 22.8-.8 29.4 5.5c8.7-2.4 15.2 4.4 13.2 13.2 6.7 6.6 4 16.2-4.5 18.8-2.8 8.9-12 11.5-19.1 5.1C10.3 45 3.1 38.2 5.4 29.3-1.2 22.5 1.7 13.1 10.5 10.7Z"/>
  <path stroke-width="3.5" d="m13.7 18 3.6 6.1-3.6 6.2m11.8 0h8.6"/></svg>`
const voiceMark='<svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.5" aria-hidden="true"><path d="M3 7v4m4-8v12m4-10v8m4-6v4"/></svg>'
const playMark='<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 3.45c0-1.03 1.1-1.66 1.99-1.15l7.63 4.53a1.35 1.35 0 0 1 0 2.34L6 13.7A1.33 1.33 0 0 1 4 12.55Z"/></svg>'
function continuationAction(){
  if(running||!current||files.length||computerWindow||prompt.value.trim())return ''
  const last=current.messages.at(-1)
  if(last?.role!=='assistant'||last.questionDeleted||current.messages.at(-2)?.role!=='user')return ''
  if(pausedToolTask(last)&&opts.mode==='code'&&opts.permission!=='off'&&opts.model===last.model)return 'resumeTask'
  return last.truncated&&last.content?.trim()?'continue':''
}
function renderHome(){
  const code=opts.mode==='code',hero=$('#hero'),bar=$('#location-bar')
  document.body.classList.toggle('home-code',!current&&code)
  document.body.classList.toggle('home-chat',!current&&!code)
  bar.hidden=!!current||!code
  if(current)return
  const workspace=dbProject(),name=esc(workspace.name)
  const key=JSON.stringify([opts.mode,workspace.id,workspace.name,workspace.path])
  if(hero.dataset.key===key)return
  hero.dataset.key=key
  hero.innerHTML=code?welcomeMark+'<h1>你想让我们在 '+btn('projects','切换工作区',name,'workspace-link')+' 中构建什么？</h1>':'<h1>今天想聊点什么？</h1>'
  bar.innerHTML=code?btn('open','在资源管理器中打开项目','<svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="3" y="3.5" width="14" height="9" rx="1.6"/><rect x="1.3" y="12.5" width="17.4" height="3.8" rx="1.9"/></svg>此计算机')+
    btn('projects',workspace.path,icon('folder',16)+'<span class="cut">'+name+'</span>','workspace-name')+
    btn('workspaceOptions','工作区选项','<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.1"/><circle cx="8" cy="8" r="1.1"/><circle cx="12.5" cy="8" r="1.1"/></svg>','ib'):''
}
function modelButton(selection=opts){
  const opts=selection
  const name=esc(modelName(opts.model)),label='选择模型及推理强度'+(opts.fast?'，无需思考':'')
  const power='<svg class="trigger-bolt" width="13" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.6.6a1 1 0 0 1 1.7.9L10.5 5H14c1 0 1.4 1.1.8 1.8l-8.1 8.6a1 1 0 0 1-1.7-.9l.8-3.7H2.2c-1 0-1.5-1.1-.8-1.9z"/></svg>'
  const badge='<span class="effort">'+effortLabels[opts.effort]+'</span>'
  return '<button type="button" class="model power-trigger" data-fast="'+!!opts.fast+'" data-level="'+opts.effort+'" data-act="models" aria-expanded="false" aria-controls="popup" title="'+label+'" aria-label="'+label+'">'+power+'<span class="cut">'+name+'</span>'+badge+'</button>'
}
function renderProgress(){
  showProgress(opts.mode==='code'?turnProgress(running,current):[])
}
function renderDock(){
  renderProgress()
  const perm=permissions[opts.permission]||permissions.off
  const hint=opts.mode==='code'?(current?'描述任务，输入 @ 引用文件或 / 使用快捷操作':'随心输入'):'询问 GLMCode'
  prompt.placeholder=here()?'发送新消息以调整当前任务':computerWindow?'描述要在这个窗口完成的操作':hint
  $('#tools').innerHTML=ib('plus','addThin','添加文件和工具','',19)+
    (opts.mode==='code'?btn('permissions','更改权限',perm[0],'access '+opts.permission):'')+
    (opts.web?btn('web','关闭搜索',icon(state.settings.offline?'book':'globe',15)+(state.settings.offline?'本地搜索':'搜索'),'on'):'')+
    spacer+modelButton()+
    ib('mic','microphone','语音输入','',17)+
    btn('send','发送消息',icon('up',18),'ib send')+
    (current?'':btn('voice','实时语音 · Ctrl+Alt+M',voiceMark,'ib voice'))
  if(powerControl){menuOwner=modelAnchor();powerControl.refresh()}
  if(occupied())for(const b of document.querySelectorAll('#tools .send,#tools [data-act="mic"],#tools .voice')){
    b.title=busyHint;b.setAttribute('aria-disabled','true');b.disabled=true
  }
  galleryCleanup?.refresh?.()
  displayQueue()
  syncChildModel()
  $('#foot').innerHTML=''
  $('#attachments').innerHTML=files.map((f,i)=>f.url?`<div class="preview"><img alt="${esc(f.name)}" src="${esc(f.url)}" data-act="preview" data-val="${i}">${ib('remove','x','移除',i,13)}</div>`:`<span class="chip">${icon('file',15)}<span class="cut">${esc(f.name)}</span>${ib('remove','x','移除',i,14)}</span>`).join('')
  if(computerWindow)$('#attachments').insertAdjacentHTML('afterbegin','<span class="chip">'+icon('computer',16)+'<span class="cut">'+esc(windowLabel(computerWindow))+'</span>'+ib('detachComputer','x','移除电脑操作授权','',14)+'</span>')
  resize()
}
function resize(){
  const composer=$('#composer')
  const value=prompt.value,long=value.length>2048
  composer.classList.toggle('expanded',!!files.length||long)
  if(long)prompt.style.height='250px'
  else{
    prompt.style.height='auto'
    if(!current&&opts.mode==='chat'&&prompt.scrollHeight>26)composer.classList.add('expanded')
    prompt.style.height=Math.min(prompt.scrollHeight+2,250)+'px'
  }
  const sender=$('#tools .send')
  const hasText=!!value.trim()||files.length>0
  const stopping=here()&&!hasText
  const resume=continuationAction()
  const action=stopping?'stop':resume||'send'
  const label=stopping?'终止当前任务':resume==='resumeTask'?'继续任务':resume?'继续生成':'发送消息'
  if(sender.dataset.act!==action){
    sender.dataset.act=action
    sender.classList.toggle('stop-live',stopping)
    sender.innerHTML=stopping?'<span class="stop-mark" aria-hidden="true"></span>':resume?playMark:icon('up',18)
  }
  sender.dataset.val=resume?current.messages.at(-1).id:''
  sender.title=occupied()?busyHint:label
  sender.setAttribute('aria-label',label)
  sender.classList.toggle('has-text',hasText)
  sender.disabled=!stopping&&(occupied()||(!hasText&&!resume))
}

function markdown(s){
  const template=document.createElement('template')
  template.innerHTML=marked.parse(s,{breaks:true,gfm:true})
  const tags='P BR A B EM STRONG I DEL CODE PRE H1 H2 H3 H4 H5 H6 OL UL LI HR BLOCKQUOTE TABLE THEAD TBODY TR TH TD'.split(' ')
  for(const el of template.content.querySelectorAll('*')){
    if(!tags.includes(el.tagName)){el.replaceWith(document.createTextNode(el.textContent));continue}
    const url=el.getAttribute('href')||'',lang=el.className
    for(const a of Array.from(el.attributes))el.removeAttribute(a.name)
    if(el.tagName==='A'&&/^https?:\/\//i.test(url)){el.href=url;el.target='_blank';el.rel='noopener noreferrer'}
    if(el.tagName==='CODE'&&el.parentElement?.tagName==='PRE'){
      const head=document.createElement('div')
      head.className='codehead'
      head.innerHTML='<span>'+esc(lang.replace(/^language-/,'')||'代码')+'</span>'+spacer+ib('wrapcode','redo','切换自动换行','',15)+ib('copycode','copy','复制代码','',15)
      el.before(head)
    }
  }
  return template.innerHTML
}
const scopeLabel=scope=>({thread:'仅本对话',project:'同一项目',global:'所有对话'})[scope]||'所有对话'
function feedbackScope(m){
  const {memoryScope,memoryCloud}=state.settings
  const model=replyName(m)
  const api=m?.model?.includes('/')&&!m?.image
  return model+' · '+(current?.temporary?'仅本次临时聊天':api&&!memoryCloud?'仅本对话':scopeLabel(memoryScope))
}
function thoughtStep(key,text){
  if(!text?.trim())return ''
  return `<details class="step thought-step" data-step="${esc(key+':thought')}"><summary><span>思考过程</span>${chevron}</summary><div class="stepbody" tabindex="0">${esc(text)}</div></details>`
}
const activityIcons=new Map(Object.entries({
  contact:'bot',delegate:'bot',
  reconnect:'wifi',web_search:'search',web_open:'search',glob:'search',grep:'search',read:'file',edit:'edit',
  write:'edit',check:'terminal',command:'terminal',run:'terminal',computer:'computer',screenshot:'picture',view_image:'picture',repair:'refresh'
}))
function toolGroup(m,user){
  const key=user?.id||m.id
  return (tools,start)=>{
    const commands=tools.some(t=>['check','run'].includes(t.tool)||t.tool==='command'&&(t.timedOut||Number.isInteger(t.exitCode)))
    const skipped=tools.some(t=>t.tool==='command'&&!t.timedOut&&t.exitCode===null)
    const desktop=tools.every(t=>t.tool==='computer')
    const count=kind=>tools.filter(t=>kind.includes(t.tool)).length
    const reads=count(['read']),searches=count(['glob','grep']),drafts=count(['edit','write'])
    const edited=tools.some(t=>t[editRow])
    const title=desktop?(tools.every(t=>t.action==='highlight')?'已指示 '+tools.length+' 个控件':'已执行 '+tools.length+' 步电脑操作'):[
      edited?'编辑了文件':draftLabel({tools,error:m.error,changes:drafts?m.changes?.filter(c=>!c.applied||c.error||c.undone):[]},opts),commands?'运行了命令':'',
      skipped?'命令未完成':'',
      count(['contact'])?tools.find(t=>t.tool==='contact').name:'',
      count(['repair'])?'已请求修正工具参数':'',
      tools.some(t=>t.error||t.name==='调用失败')?'工具调用失败':'',
      !edited&&!commands&&searches?'搜索了 '+searches+' 次':'',
      !edited&&!commands&&reads?'读取了 '+new Set(tools.filter(x=>x.tool==='read').map(x=>x.name)).size+' 个文件':''
    ].filter(Boolean).join('，')||'使用了工作区工具'
    const detail=tools.map((t,i)=>t[editRow]||
      toolDetail(t,{key:key+':tool:'+(start+i),icon:icon(activityIcons.get(t.tool||t.failedTool)||'file',15),esc})).join('')
    const kind=desktop?'computer':edited||drafts?'edit':commands||skipped?'terminal':reads?'file':searches?'search':activityIcons.get(tools[0]?.tool)||'file'
    return `<section class="activity"><details class="step tool-step" data-step="${esc(key+':tools:'+start)}"><summary>${icon(kind,16)}<span>${esc(title)}</span>${chevron}</summary><div class="stepbody">${detail}</div></details></section>`
  }
}
function activities(m,user){
  const row=(key,k,title,body,open=false)=>`<details class="step" data-step="${esc((user?.id||m.id)+':'+key)}"${open?' open':''}><summary>${icon(k,16)}<span>${esc(title)}</span>${chevron}</summary><div class="stepbody">${body}</div></details>`
  const list=(names,k)=>names.map(n=>`<div class="ref">${icon(k,14)}${esc(n)}</div>`).join('')
  const mem=m.memory||{},docs=mem.documents||m.knowledge||[],refs=(mem.likes||0)+(mem.dislikes||0)
  const sources=(m.sources||[]).filter(s=>/^https?:\/\//i.test(s.url))
  const steps=[]
  if(m.thoughtText?.trim())steps.push(thoughtStep(user?.id||m.id,m.thoughtText))
  if(m.searchLocal)steps.push(row('search','book','本地搜索',esc(m.searchLocal)))
  if(m.inputCompressed)steps.push(row('input-compression','compress','已压缩本轮长消息','仅发送给本地模型的内容经过缩写，原文可展开查看。'))
  if(!isApiModel(m.model)&&(m.forcedCompression||m.autoCompression))steps.push(row('compression','compress','上下文已自动压缩',
    '<div class="ref">已用模型摘要替代较早的上下文，原始对话仍保存在本机。</div>'+btn('context','查看当前上下文','查看当前上下文'+icon('next',12),'manage')))
  if(!m.viewed?.length&&user?.images?.length&&(m.ocr||m.content&&!m.error)){
    const photos=user.images.map((im,i)=>btn('sent',im.name,`<img loading="lazy" src="${esc(im.url)}" alt="${esc(im.name)}">`,'thumb',user.id+':'+i)).join('')
    const title=m.ocr?'已提取 '+user.images.length+' 张图片的文字':'本轮附带 '+user.images.length+' 张图片'
    steps.push(row('images','picture',title,`<div class="thumbnails">${photos}</div>`,true))
  }else if(!m.viewed?.length&&m.ocr)steps.push(row('ocr','picture','已从图片中提取文字','本地 OCR'))
  if(m.childTasks?.length)steps.push(row('child','bot','已调用 '+m.childTasks.length+' 个子智能体',btn('children','打开子智能体','查看子任务'+icon('next',12),'manage')))
  if(!m.tools?.length&&m.readFiles?.length)steps.push(row('files','file','已读取 '+m.readFiles.length+' 个文件',list(m.readFiles,'file')))
  if(refs||docs.length){
    const title=[refs?refs+' 条偏好':'',docs.length?docs.length+' 份资料':''].filter(Boolean).join(' 和 ')
    const context=refs?`<div class="ref">${icon('like',14)}${mem.likes||0} 条赞　${icon('dislike',14)}${mem.dislikes||0} 条踩　·　${scopeLabel(mem.scope)}</div>`:''
    steps.push(row('memory','brain','已参考 '+title,context+list(docs,'book')+btn('settings','管理记忆与资料','管理记忆与资料'+icon('next',12),'manage','memory')))
  }
  const pages=(m.pages||[]).filter(s=>/^https?:\/\//i.test(s.url))
  const links=items=>items.map(s=>`<a class="result" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" title="${esc(s.url)}"><span class="cut">${icon('search',14)} ${esc(s.title||s.url)}</span>${icon('external',13)}<small>${esc(s.url)}</small></a>`).join('')
  if(sources.length)steps.push(row('search','search','找到 '+sources.length+' 条搜索结果',links(sources)))
  if(pages.length)steps.push(row('pages','search','已查看了 '+pages.length+' 个网页',links(pages)))
  return steps.length?`<section class="activity">${steps.join('')}</section>`:''
}
const pendingVotes=new Map()
const replies=replyActions({esc,icon,btn,ib,canRate,feedbackScope,replyName,toast})
async function rate(m,value){
  if(running)throw Error('请等本轮回复结束，或先停止生成再评分。')
  if(!m||!canRate(m)||pendingVotes.has(m.id))return
  const conversation=current.id,vote=m.vote===value?0:value
  const selector='.ratings[data-message="'+CSS.escape(m.id)+'"]'
  const group=log.querySelector(selector)
  if(!group)return
  group.setAttribute('aria-busy','true')
  for(const b of group.querySelectorAll('button'))b.disabled=true
  // Only replace the trigger, preserving open reviews and scroll position.
  const write=api('change',{id:conversation,message:m.id,vote,onlyVote:true},AbortSignal.timeout(8000))
  pendingVotes.set(m.id,write)
  try{
    const result=await write
    if(current?.id!==conversation)return
    const saved=current.messages.find(item=>item.id===m.id)
    if(!saved)return
    saved.vote=result.vote??vote
    const target=group.isConnected?group:log.querySelector(selector)
    if(target){
      target.innerHTML=replies.voteButton(saved)
      if(document.activeElement===document.body)target.firstElementChild.focus({preventScroll:true})
    }
    toast(saved.vote?'已记录偏好 · '+feedbackScope(saved):'已撤销反馈')
  }catch(error){
    throw error.name==='TimeoutError'?Error('评分保存超时，请重新打开对话确认。'):error
  }finally{
    group.removeAttribute('aria-busy')
    for(const b of group.querySelectorAll('button'))b.disabled=false
    pendingVotes.delete(m.id)
  }
}
function message(m,user,next){
  if(isEditorReply(m))return ''
  const pictures=(m.images||[]).map((im,i)=>btn('sent',im.name,`<img alt="${esc(im.name)}" src="${esc(im.url)}" class="sent-image">`,'photo',m.id+':'+i)).join('')
  if(m.role==='user')return `<article class="message usertext"><div class="pictures">${pictures}</div>${(m.files||[]).map(n=>'<div class="chip">'+icon('file',15)+esc(n)+'</div>').join('')}${folds.bubble(m)}<div class="actions reply-actions">${ib('copy','copy','复制',m.id,15)}${ib('edit','edit','再次编辑',m.id,15)}${replies.moreButton(m)}</div></article>`
  if(m.questionDeleted||user?.role!=='user')user=null
  const {message:timeline,outside:changes}=groupedFileChanges(m,{esc,icon,btn,spacer,opts,allowApply:canApply(opts),deferRows:true})
  const recovery=draftRecovery(m,{btn,opts,editable:!!user&&!running})
  const summary=changeSummary(m,{esc,icon,btn,canUndo:opts.mode==='code'&&['ask','auto','write'].includes(opts.permission)})
  // Legacy API failures are excluded from history. Restore the original question
  // for editing instead of sending a context-free continuation on those turns.
  const legacyLimit=isApiModel(m.model)&&/^已达到输出上限，(?:模型未生成正文|请调高最大输出长度)/.test(m.error)
  const partial=m.truncated&&m.content?.trim()
  const limitNote=m.outputNotice||(legacyLimit?'最后一次 API 请求达到输出上限。'+(m.content?.trim()?'已保留此前的回复。':'模型未生成正文。')
    :partial?'本轮已达输出上限，已保留上文。':'')
  const resume=limitNote&&user&&!running&&!partial?btn('editLimit','将原消息放回输入框','重新编辑原消息','resume',m.id):''
  const paused=pausedToolTask(m)
  const resumed=isEditorReply(next)&&(next.resumeFrom||next.continueFrom)===m.id
  const quietStop=m.error==='生成已停止'||m.error==='已转到新消息'
  if(quietStop&&!m.content?.trim()&&!m.thoughtText?.trim()&&!m.image&&!m.executionWarning&&!m.autoCompression&&
     ![m.progressNotes,m.changes,m.tools,m.viewed,m.pages,m.sources,m.readFiles,m.childTasks].some(list=>list?.length))return ''
  const notice=resumed||quietStop?'':paused
    ?'<div class="notice">'+esc(m.toolPause==='limit'?'旧版任务已暂停，操作记录和文件改动已保留。':m.toolPause?m.error:'旧版在处理后续工具请求时中断。已运行的命令记录已保留。')+'</div>'
    :limitNote
    ?`<div class="notice truncated">${esc(limitNote)}${resume}</div>`
    :m.error?`<div class="notice warn">${esc(toolFailure(m))}</div>`:''
  const stale=staleToolCall(m),leak=toolExampleLeak(m)
  const content=m.progressOnly&&m.progressNotes?.length?'':stale
    ?`<details class="step" data-step="${esc(m.id)}:unhandled"><summary><span>旧版未执行这条工具请求</span>${chevron}</summary><div class="stepbody">${user?btn('edit','重新编辑原消息','重新编辑原消息','manage',user.id):''}<pre>${esc(m.content)}</pre></div></details>`
    :leak
    ?`<details class="step" data-step="${esc(m.id)}:legacy"><summary><span>旧回复包含工具示例，已从上下文排除</span>${chevron}</summary><div class="stepbody"><pre>${esc(m.content)}</pre></div></details>`
    :`<div class="markdown">${markdown(m.content||'')}</div>`
  const answer=viewedHTML(m,user,{esc,icon})+content
  const body=taskProcess(timeline,{activity:()=>activities(m,user),group:toolGroup(timeline,user),answer,changes,legacy:stale||leak,markdown,esc,chevron})
  return `<article class="message">${m.draftsRetained?notice+recovery:''}${body}
    ${images.resultHTML(m)}
    ${m.draftsRetained?'':notice+recovery}${m.executionWarning?'<div class="notice warn">'+esc(m.executionWarning)+'</div>':''}
    ${summary}
    ${replies.controls(m)}</article>`
}
function keepSteps(el,html){
  const expanded=new Map([...el.querySelectorAll('details[data-step]')].map(d=>[d.dataset.step,{open:d.open,label:d.firstElementChild?.textContent,scroll:d.lastElementChild?.scrollTop}]))
  el.innerHTML=html
  for(const d of el.querySelectorAll('details[data-step]')){
    const prior=expanded.get(d.dataset.step)
    if(prior){
      d.open=prior.open
      if(prior.scroll&&d.lastElementChild)d.lastElementChild.scrollTop=prior.scroll
    }
    if(el.classList.contains('liveSteps')&&prior?.label!==d.firstElementChild?.textContent)appear(d.firstElementChild)
  }
}
function appear(node){
  if(!node||matchMedia('(prefers-reduced-motion: reduce)').matches)return
  node.animate([{opacity:.22,transform:'translateY(3px)'},{opacity:1,transform:'translateY(0)'}],
    {duration:220,easing:'cubic-bezier(.2,.75,.3,1)'})
}
const turns=$('#turns'),turnTip=$('#turnTip')
let questions=[],activeTurn=-1,turnJump=null
function renderTurns(){
  questions=Array.from(log.querySelectorAll('.usertext'))
  activeTurn=-1;turnJump=null;turnTip.hidden=true
  turns.replaceChildren()
  if(questions.length<2)return
  const items=document.createDocumentFragment()
  for(const [index,node] of questions.entries()){
    const label=node.querySelector('.bubble-text')?.textContent||node.querySelector('img')?.alt||'附件'
    const text=label.slice(0,180).replace(/\s+/g,' ').trim()
    const item=document.createElement('button')
    item.type='button'
    item.dataset.act='turn';item.dataset.val=index
    item.setAttribute('aria-label','第 '+(index+1)+' 轮 · '+text+(label.length>180?'…':''))
    items.append(item)
  }
  turns.append(items)
}
function updateTurns(gap){
  const hidden=questions.length<2||log.scrollHeight<=log.clientHeight+1||log.clientHeight<40
  if(turns.hidden!==hidden)turns.hidden=hidden
  if(hidden){turnTip.hidden=true;return}
  const topLimit=log.clientHeight-turns.offsetHeight/2-8
  const center=Math.min($('#stage').clientHeight/2,topLimit)+'px'
  if(turns.style.top!==center)turns.style.top=center
  let lo=0,hi=questions.length
  if(turnJump&&Math.abs(turnJump.top-log.scrollTop)>1)turnJump=null
  if(turnJump)lo=turnJump.index
  else if(gap<=2)lo=hi-1
  else while(lo+1<hi){
    const mid=(lo+hi)>>1
    if(questions[mid].offsetTop<=log.scrollTop+24)lo=mid
    else hi=mid
  }
  if(activeTurn===lo)return
  turns.children[activeTurn]?.removeAttribute('aria-current')
  const item=turns.children[lo]
  activeTurn=lo;item.setAttribute('aria-current','true')
  const top=item.offsetTop
  if(top<turns.scrollTop||top+item.offsetHeight>turns.scrollTop+turns.clientHeight)
    turns.scrollTop=top-turns.clientHeight/2
}
function jumpToTurn(index){
  if(!questions[index])return
  follow=false;turnTip.hidden=true
  log.scrollTop=Math.max(0,questions[index].offsetTop-12)
  turnJump={index,top:log.scrollTop}
  scrollState()
}
function showTurnTip(e){
  if(e.target.parentElement!==turns)return
  const r=e.target.getBoundingClientRect(),stage=$('#stage').getBoundingClientRect()
  turnTip.textContent=e.target.getAttribute('aria-label')
  const hasSpace=stage.left>=165
  const width=Math.min(314,(hasSpace?stage.left:stage.width)-18)
  turnTip.style.maxWidth=width+'px'
  turnTip.style.left=(hasSpace?stage.left-width-9:stage.left+9)+'px'
  turnTip.style.top=(hasSpace?r.top+r.height/2:stage.top-header.clientHeight/2)+'px'
  turnTip.hidden=false
}
turns.onpointerover=showTurnTip
turns.addEventListener('focusin',showTurnTip)
turns.addEventListener('focusout',()=>{turnTip.hidden=true})
turns.onpointerleave=turns.onscroll=()=>{turnTip.hidden=true}
turns.onkeydown=e=>{
  const i=+e.target.dataset.val
  const next={ArrowDown:i+1,ArrowUp:i-1,Home:0,End:questions.length-1}[e.key]
  if(e.key==='Escape')turnTip.hidden=true
  if(Number.isInteger(next)){e.preventDefault();turns.children[next]?.focus()}
}
function scrollState(){
  const gap=log.scrollHeight-log.clientHeight-log.scrollTop
  $('#latest').hidden=!current||gap<70
  updateTurns(gap)
}
function renderLog(){
  if(menuOwner?.closest('.reply-actions'))closeMenu()
  if(!current){log.innerHTML='';renderTurns();scrollState();return}
  const pos=log.scrollTop
  const live=here()?'<article id="draft" class="message"><div class="liveSteps"></div>'+thoughtStep(current.messages.at(-1)?.id,thoughtText)+'<div class="liveViews"></div><div class="markdown live-answer"></div><div class="status">'+icon('terminal',16)+'<span class="working"></span></div><div class="incoming"></div></article>':''
  const {cursor}=contextState(current)
  keepSteps(log,current.messages.map((m,i)=>(i===cursor&&i>0?'<div class="divider">较早的上下文已压缩</div>':'')+message(m,current.messages[i-1],current.messages[i+1])).join('')+live)
  images.refresh()
  folds.measure()
  renderTurns()
  if(here()){displayQueue();renderPartial()}
  log.scrollTop=follow?log.scrollHeight:pos
  scrollState()
}
let frame,startedAt=0,statusSince=0,reasoning=null,direct=false,thoughtText=''
function renderThought(thinking){
  if(!thoughtText.trim())return false
  const draft=$('#draft')
  let step=draft.querySelector('.thought-step')
  if(!step){
    draft.querySelector('.liveSteps').insertAdjacentHTML('afterend',thoughtStep(current.messages.at(-1)?.id,thoughtText))
    step=draft.querySelector('.thought-step')
  }
  const label=step.querySelector('summary span')
  const name=thinking?'思考中':'思考过程'
  if(label.textContent!==name){label.textContent=name;appear(label)}
  label.classList.toggle('working',thinking)
  const body=step.querySelector('.stepbody')
  if(body.textContent!==thoughtText){
    const end=step.open&&body.scrollHeight-body.scrollTop-body.clientHeight<28
    body.textContent=thoughtText
    if(end)body.scrollTop=body.scrollHeight
  }
  return true
}
function renderStatus(){
  const pending=$('#draft .status .working')
  if(!here()||!pending)return
  if(artProgress){
    let card=$('#draft drawing-wait')
    if(!card){
      card=document.createElement('drawing-wait')
      pending.closest('.status').before(card)
    }
    card.update(artProgress)
    pending.closest('.status').hidden=true
    return
  }
  const seconds=Math.floor((performance.now()-startedAt)/1000)
  const writing=!!$('#draft .live-answer')?.firstElementChild&&!segmentedReply()
  const thinking=!direct&&(!!reasoning||['正在准备推理','正在思考','思考中'].includes(statusText))
  const status=pending.closest('.status')
  const expandable=renderThought(thinking)
  const viewing=activityKind==='view_image'&&!!$('#draft .liveViews [aria-busy="true"]')
  status.hidden=viewing||thinking&&expandable||writing&&statusText==='正在回答'
  status.classList.toggle('answering',statusText==='正在回答')
  status.classList.toggle('thinking',thinking)
  if(thinking){
    if(pending.textContent!=='思考中'){pending.textContent='思考中';appear(pending)}
    pending.title='已用 '+seconds+' 秒'+(reasoning?.limit?' · 推理约 '+reasoning.used+' / '+reasoning.limit+' 个词元':'')
    return
  }
  let label=statusText||'正在等待模型响应'
  if(direct&&label==='正在思考')label='正在准备直接回答'
  const compact=label.includes('压缩'),connecting=/重新连[接结]|重新链接|正在加载本地模型/.test(label)
  const kind=activityIcons.get(activityKind)||(compact?'compress':connecting?'wifi':/编辑|写入/.test(label)?'edit':
    /检索|查看网页|搜索/.test(label)?'search':/读取|文件/.test(label)?'file':/截取|图像|图片/.test(label)?'picture':/子智能体|子任务/.test(label)?'bot':'terminal')
  if(status.dataset.icon!==kind){status.dataset.icon=kind;status.firstElementChild.outerHTML=icon(kind,16)}
  const text=compact?(/长消息/.test(label)?label:/已.*压缩/.test(label)?'上下文已自动压缩':'正在压缩上下文'+(performance.now()-statusSince>=4500?' · 可能需要几分钟':'')):
    connecting?label.replace('正在加载本地模型','正在重新连接'):label
  pending.title=text+' · 已用 '+seconds+' 秒'
  if(pending.textContent!==text){pending.textContent=text;appear(pending)}
}
function segmentedReply(){
  return opts.mode==='code'&&!artProgress&&(isWorking||running.progressNotes.length>0||liveTools.length>0)
}
function renderPartial(){
  const draft=$('#draft')
  if(!draft)return
  const live=draft.querySelector('.liveSteps')
  const views=draft.querySelector('.liveViews')
  computer.render(draft,running)
  if(views.viewed!==looked){
    keepSteps(views,viewedHTML({id:running.previewId,viewed:looked},current.messages.at(-1),{esc,icon}))
    views.viewed=looked
    followViewed(views)
  }
  if(live.sources!==attachedSources||live.pages!==livePages||live.memory!==attachedMemory||live.tools!==liveTools||live.notes!==running.progressNotes.length||live.changes!==running.previewChanges){
    const progress={id:running.previewId,changes:running.previewChanges,sources:attachedSources,pages:livePages,memory:attachedMemory,viewed:looked,tools:liveTools,
      progressNotes:running.progressNotes,progressToolOffsets:running.progressToolOffsets}
    const user=current.messages.at(-1)
    const {message:timeline}=groupedFileChanges(progress,{esc,icon,btn,spacer,opts,deferRows:true})
    keepSteps(live,activities(progress,user)+taskProgress(timeline,{markdown,group:toolGroup(timeline,user)}))
    live.changes=running.previewChanges
    if(live.notes<running.progressNotes.length)appear(live.querySelectorAll('.task-note')[running.progressNotes.length-1])
    live.notes=running.progressNotes.length
    live.pages=livePages
    live.tools=liveTools
    live.sources=attachedSources;live.memory=attachedMemory
  }
  const content=draft.querySelector('.live-answer')
  const visible=visibleReply(streaming,segmentedReply())
  if(content.rendered!==visible){
    content.rendered=visible
    content.innerHTML=visible?markdown(visible):''
  }
  renderStatus()
  if(follow)log.scrollTop=log.scrollHeight
  scrollState()
}
function render(){
  document.documentElement.dataset.theme=theme()
  document.body.classList.toggle('home',!current)
  renderSide();renderHeader();renderHome();renderDock();renderLog()
  syncChildFiles()
}
let powerControl
function menu(owner,html,view=''){
  if(powerControl)closeMenu()
  popup.className=view||(owner.dataset.act==='mode'?'switcher':'')
  popup.innerHTML=html
  popup.hidden=false
  menuOwner=owner
  const r=owner.getBoundingClientRect(),w=popup.offsetWidth,h=popup.offsetHeight
  if(view)owner.setAttribute('aria-expanded','true')
  const replyMenu=view==='reply-menu'||view==='vote-menu'
  const alignRight=!replyMenu&&(view||r.left>innerWidth*.7)
  const left=Math.min(innerWidth-w-9,Math.max(9,view==='access-menu'?r.left-6:alignRight?r.right-w:r.left))
  const below=r.bottom+h+8<innerHeight
  const top=below&&(!view||replyMenu||r.top<h+16||view==='power'&&document.body.classList.contains('home-chat'))?r.bottom+5:Math.max(8,r.top-h-(view?8:6))
  Object.assign(popup.style,{left:left+'px',top:top+'px'})
  if(replyMenu){
    popup.setAttribute('role','menu')
    popup.setAttribute('aria-label',view==='vote-menu'?'评价回答':'更多操作')
    const options=[...popup.querySelectorAll('button')]
    for(const item of options)if(!item.hasAttribute('role'))item.setAttribute('role','menuitem')
    const selected=popup.querySelector('[aria-checked=true]')||options[0]
    selected?.focus({preventScroll:true})
    popup.onkeydown=e=>{
      const i=options.indexOf(document.activeElement)
      if(e.key==='Tab'){closeMenu();owner.focus({preventScroll:true});return}
      if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return
      e.preventDefault()
      const n=options.length
      options[e.key==='Home'?0:e.key==='End'?n-1:(i+n+(e.key==='ArrowUp'?-1:1))%n]?.focus()
    }
  }
}
function closeMenu(){
  if(powerControl){
    powerControl.dispose()
    powerControl=null
    popup.replaceChildren()
    for(const key of ['height','width','transformOrigin'])popup.style[key]=''
    delete popup.dataset.page
    delete popup.dataset.fast
  }
  if(menuOwner?.hasAttribute('aria-expanded'))menuOwner.setAttribute('aria-expanded','false')
  popup.onkeydown=null
  popup.removeAttribute('aria-label')
  popup.removeAttribute('role')
  popup.hidden=true;menuOwner=null
  delete popup.dataset.level
}
let effortWrite=Promise.resolve()
function persistPower(patch){
  if($('#gallery'))return Object.assign(galleryOptions,patch)
  if(patch.model&&opts.model!==patch.model)clearWindow()
  if(here())return nextOptions(patch)
  const target=current
  const prior=fields(opts)
  Object.assign(opts,patch)
  if(target)Object.assign(target,patch)
  if(patch.model)syncChildModel()
  // Picking a model for an unsent draft leaves the configured default intact.
  if(!target&&patch.model)return
  if(!target)Object.assign(state.settings,patch)
  const body=target?{id:target.id,options:fields(opts)}:patch
  effortWrite=effortWrite.then(()=>api(target?'change':'settings',body)).catch(err=>{
    if(target===current&&Object.keys(patch).every(k=>opts[k]===patch[k])){
      for(const k of Object.keys(patch)){
        opts[k]=prior[k]
        ;(target||state.settings)[k]=prior[k]
      }
      closeMenu();renderDock();syncChildModel()
    }
    toast(err.message)
  })
}
function openPower(){
  const selection=$('#gallery')?galleryOptions:opts
  menu(modelAnchor(),powerPanel(esc(modelName(selection.model)),icon('next',10)),'power')
  powerControl=wirePower(popup,modelAnchor,selection,persistPower,closeMenu,{
    models:models(),defaultModel:state.settings.model,openSettings:()=>settings('api'),icon,maxTokens:state.settings.apiMaxTokens
  })
  powerControl.refresh()
  void popup.offsetHeight
  popup.classList.add('placed')
}
function modal(title,body){
  if(sheet.contains($('#toast')))document.body.appendChild($('#toast'))
  sheet.innerHTML=`<div class="row bar"><h3>${esc(title)}</h3>${ib('close','x','关闭')}</div>${body}`
  if(!sheet.open)sheet.showModal()
  sheet.querySelector('input')?.focus()
}
function form(title,label,value,submit,action,explain=''){
  modal(title,`<form>${explain?'<p>'+esc(explain)+'</p>':''}<input required aria-label="${esc(label)}" placeholder="${esc(label)}" value="${esc(value)}"><div class="row">${spacer}<button class="primary">${esc(submit)}</button></div></form>`)
  sheet.querySelector('form').onsubmit=async e=>{
    e.preventDefault()
    try{await action(sheet.querySelector('input').value);sheet.close()}catch(err){toast(err.message)}
  }
}
function confirmTask(title,text,action,submit='确认'){
  modal(title,'<p>'+esc(text)+'</p><div class="row">'+spacer+btn('close','取消','取消','secondary')+btn('confirmed',submit,submit,'primary')+'</div>')
  $('[data-act="confirmed"]').onclick=()=>{sheet.close();action().catch(e=>toast(e.message))}
}
function preserveEdits(){
  const text=$('#editor')
  if(!editor||!text||inspector.hidden||text.value===editor.content)return true
  return window.confirm('“'+editor.file+'”有未保存的修改。要放弃这些修改吗？')
}
function ensureIdle(){if(running)throw Error('请等待本轮完成或先停止生成。')}
function showContext(result=''){
  const remote=isApiModel(current.model),active=contextState(current)
  const u=here()&&current.usage&&!!current.usage.remote===remote?current.usage:retainedUsage(current,state.settings)
  const usage='估算用量 '+u.used.toLocaleString()+(remote?'':' / '+u.limit.toLocaleString())+' token · 已'+(remote?'手动':'')+'压缩 '+(active.compactions||0)+' 次'
  const help=remote?'API 模型不自动压缩对话。长消息折叠仅影响显示，窗口上限由服务商决定。手动压缩会用本地模型为较早的对话生成摘要。':
    '用量超过 75%（约 '+Math.floor(u.limit*.75).toLocaleString()+' token）时自动缩写较早的消息，优先保留最近的对话原文。剩余空间不足会提前压缩。原始对话仍保存在本机。'
  const summary=active.summary?'<h4>当前摘要</h4><p class="context-summary">'+esc(active.summary)+'</p>':''
  const action=result?btn('close','完成','完成','primary'):btn('compact','立即压缩','立即压缩','primary')
  modal(result||'当前上下文',`<p>${usage}</p><p>${help}</p>${summary}${action}`)
}
async function compactContext(){
  ensureIdle()
  if(!current)return toast('请先开始对话。')
  const {id}=current,{compactions=0,summary}=contextState(current)
  const controller=new AbortController()
  const abort=()=>controller.abort()
  const began=performance.now()
  modal('正在压缩上下文',`<div class="compact-progress row" role="status">
    <i class="spinner"></i><span>正在整理较早的消息</span><span id="compact-elapsed">0 秒</span></div>
    <p>本地模型首次加载可能需要一些时间。压缩会保留原始聊天记录。</p>
    ${btn('close','取消压缩','取消压缩','secondary')}`)
  const elapsed=$('#compact-elapsed')
  const timer=setInterval(()=>{elapsed.textContent=Math.floor((performance.now()-began)/1000)+' 秒'},1000)
  sheet.addEventListener('close',abort,{once:true})
  const endJob=startSideJob(id)
  try{
    const updated=await api('change',{id,compact:true},controller.signal)
    if(controller.signal.aborted||current?.id!==id||!sheet.open)return
    current=updated
    renderLog()
    const active=contextState(updated)
    const changed=(active.compactions||0)>compactions||active.summary!==summary
    showContext(changed?'上下文已压缩':'暂无更多可压缩内容')
  }catch(error){
    if(!controller.signal.aborted&&sheet.open){
      showContext()
      toast(error.message)
    }
  }finally{
    clearInterval(timer)
    sheet.removeEventListener('close',abort)
    endJob()
  }
}
async function navigate(id,nextProject=sidebarProject(),history=true,fromGallery=false){
  closeProfile()
  if(!preserveEdits())return
  const ticket=++navigation
  await effortWrite
  if(ticket!==navigation)return
  closeGallery()
  const loadThread=()=>api('thread',{id})
  let target=id&&id!==running?.thread?.id?await loadThread():null
  if(ticket!==navigation)return
  if(!current?.temporary){
    if(history){back.push([current?.id,project]);forward=[]}
    if((current||id||nextProject!==project||fromGallery)&&(prompt.value||files.length))drafts.set(draftKey(),{text:prompt.value,files})
    else drafts.delete(draftKey())
  }else if(!here())await api('deleteThread',{id:current.id})
  if(id&&!target&&running?.thread?.id!==id)target=await loadThread()
  if(ticket!==navigation)return
  mini.navigate()
  replies.stop()
  if(!running?.thread?.temporary)images.clear()
  viewId++
  computerWindow=null
  current=id?(running?.thread?.id===id?running.thread:target):null
  document.body.classList.remove('temporary')
  unmountChildren()
  if(current?.unread&&!here()){
    const read=await api('change',{id,unread:false})
    if(ticket!==navigation)return
    current=read
    const row=state.threads.find(t=>t.id===id)
    if(row)row.unread=false
  }
  project=fromGallery?'':current?.project??(state.projects.some(p=>p.id===nextProject)?nextProject:state.projects[0].id)
  opts=here()?{...fields(current),...pendingOptions}:fields(current||state.settings)
  if(!models().some(m=>m.id===opts.model))opts.model=fallbackModel()
  const draft=fromGallery?null:drafts.get(draftKey())
  files=draft?.files||[];prompt.value=draft?.text||'';follow=true
  if(!fromGallery)drafts.delete(draftKey())
  inspector.hidden=true;editor=null
  if(innerWidth<=800)document.body.classList.add('collapsed')
  render();prompt.focus()
}
async function change(body,id=current?.id){
  const t=await api('change',{id,...body})
  if(current?.id===id)current=t
  await refresh()
}
async function select(patch){
  if(here()&&patch.mode)await navigate()
  if(here())ensureIdle()
  if(current&&current.project===''&&patch.mode==='code')await navigate()
  await effortWrite
  const next={...opts,...patch}
  if(patch.mode==='code'&&opts.mode==='chat')next.permission=state.settings.permission
  if((patch.mode==='chat'||Object.hasOwn(patch,'permission'))&&!inspector.hidden){
    if(!preserveEdits())return
    unmountChildren();inspector.hidden=true;editor=null
  }
  if(patch.mode==='chat'||patch.permission==='off')files=files.filter(f=>!f.project)
  if(patch.mode||patch.permission||patch.model)clearWindow()
  if(patch.mode==='code'){
    if(current?.temporary)throw Error('请新建普通聊天后切换到 Codex。')
    document.body.classList.remove('temporary')
  }
  const view=viewId
  if(current){
    const updated=await api('change',{id:current.id,options:next})
    if(view!==viewId)return
    current=updated
  }else state.settings=await api('settings',{...next,model:state.settings.model})
  if(view!==viewId)return
  opts=next
  render();prompt.focus()
}
async function newProject(){
  ensureIdle()
  const action=async path=>{
    if(!path)return
    const p=await api('project',{path})
    Object.assign(state,await api('init'))
    await navigate(null,p.id)
  }
  if(window.chrome?.webview)await action(await nativePick('folder'))
  else form('添加工作区','文件夹的完整路径','','添加',action,'请填写本机已有文件夹的绝对路径。')
}
async function searchThreads(archived=false){
  modal(archived?'已归档的对话':'搜索对话','<input placeholder="按标题或消息内容搜索" aria-label="搜索"><div id="results"></div>')
  const input=sheet.querySelector('input'), target=$('#results')
  const update=async()=>{
    const q=input.value
    const list=(await api('search',{query:q})).filter(t=>!archived||t.archived)
    if(input.value!==q)return
    target.innerHTML=list.map(t=>choice('thread',t.id,'bubble',t.title,(t.archived?'已归档 · ':'')+age(t.updated))).join('')||'<p>没有匹配的对话</p>'
  }
  input.oninput=()=>update().catch(e=>toast(e.message))
  await update()
}
function pickFiles(){
  if(opts.mode!=='code'||opts.permission==='off')throw Error('请在 Codex 模式开启文件读取权限。')
  const view=viewId
  return api('tree',{project}).then(list=>{
    if(view!==viewId)return
    modal('引用项目文件',list.map(f=>choice('attach',f,'file',f)).join('')||'<p>工作区中暂无可引用的文件。</p>')
  })
}
const params=()=>({project,id:current?.id,...opts})
async function contactAgents(side,field=prompt){
  const owner=current?.id
  const {contacts,inbox}=await api('agentDirectory',{id:owner,side})
  if(current?.id!==owner||!field.isConnected)return
  modal('联系智能体','<input aria-label="搜索智能体" placeholder="搜索项目、窗口或模型"><div class="agent-tabs">'+
    '<button type="button" aria-selected="true">联系人</button><button type="button" aria-selected="false">收到的消息 · '+inbox.length+'</button></div>'+
    '<div class="agent-list"></div><p>选中后输入要问的问题，按发送即可联系。对方会用自己的模型和对话背景回答。选择 API 时，问题和发件窗口信息将发给对应接口。</p>')
  const input=sheet.querySelector('input'),list=sheet.querySelector('.agent-list')
  const tabs=[...sheet.querySelectorAll('.agent-tabs button')]
  function draw(index){
    tabs.forEach((button,i)=>button.setAttribute('aria-selected',String(index===i)))
    const match=s=>s.toLowerCase().includes(input.value.trim().toLowerCase())
    list.innerHTML=index?inbox.filter(m=>match([m.from.window,m.from.agent,m.from.model,m.text,m.answer].join(' '))).map(m=>
      '<details><summary>'+esc(m.from.window+' · '+m.from.agent)+'<small>'+esc(m.from.model+' · '+new Date(m.time).toLocaleString())+'</small></summary>'+
      '<p>'+esc(m.text)+'</p><strong>我的回复</strong><p>'+esc(m.answer)+'</p></details>').join('')||'<p>暂无来信</p>':
      contacts.filter(c=>match(c.label+' '+c.model)).map(c=>choice('address',c.mention,'bot',c.label,c.model+' · '+c.mention.slice(-9,-1))).join('')||'<p>没有匹配的智能体</p>'
  }
  tabs.forEach((button,i)=>button.onclick=()=>draw(i))
  input.oninput=()=>draw(tabs[1].getAttribute('aria-selected')==='true'?1:0)
  list.onclick=e=>{
    const button=e.target.closest('[data-act=address]')
    if(!button)return
    e.stopPropagation()
    sheet.close()
    if(current?.id!==owner||!field.isConnected)return
    field.value=button.dataset.val+' '+field.value.replace(/^@「[^」]+」\s*/,'')
    field.dispatchEvent(new Event('input',{bubbles:true}))
    field.focus()
  }
  draw(0)
}
const panelContext=()=>({thread:current,project:dbProject(),opts,contactAgents,offline:state.settings.offline,fileProgress:turnProgress(running,current),
  childModel:state.settings.childMode==='api'?'API 子智能体':'GLM-3.5 Luna'})
function showChildren(force=false,tab){
  closeProfile()
  if(!preserveEdits())return
  if(!force&&inspector.classList.contains('child-panel'))return unmountChildren()
  editor=null
  mountChildren({tab,context:panelContext,onAttach:()=>$('#picker').click(),inspector,api,stream,icon,esc,markdown,toast,threadId:current?.id,onClose:unmountChildren,startSideJob,
    onFiles:()=>{unmountChildren();showFiles().catch(e=>toast(e.message))}})
}
async function showFiles(){
  unmountChildren()
  if(!inspector.hidden) {if(preserveEdits()){inspector.hidden=true;editor=null}return}
  if(opts.mode!=='code')return settings('privacy')
  if(opts.permission==='off')throw Error('请在权限菜单中开启工作区读取。')
  const view=viewId,list=await api('tree',{project})
  if(view!==viewId)return
  inspector.hidden=false
  inspector.innerHTML=`<div class="row"><h4>工作区文件</h4>${spacer}${ib('fileNew','plus','新建文本文件')}${ib('inspector','x','关闭侧栏')}</div><div class="small mute cut" title="${esc(dbProject().path)}">${esc(dbProject().path)}</div><div class="files">${list.map(f=>choice('file',f,'file',f)).join('')||'<p class="mute">此文件夹为空</p>'}</div>`
}
async function showFile(file,fresh=false){
  const view=viewId,result=await api('file',{...params(),file})
  if(view!==viewId)return
  if(fresh&&result.revision)throw Error('该文件已存在。')
  editor={file,...result}
  inspector.innerHTML=`<div class="row">${ib('fileBack','back','返回文件列表')}<span class="cut">${esc(file)}</span>${spacer}${ib('attach','paperclip','引用文件',file)}${ib('inspector','x','关闭')}</div>
  <textarea id="editor" spellcheck="false" ${opts.permission==='read'?'readonly':''}></textarea>
  <div class="row"><span class="mute small">UTF-8</span>${spacer}${opts.permission==='read'?'只读':btn('saveFile','保存文件','保存','primary')}</div>`
  $('#editor').value=editor.content
}
function insert(text){
  prompt.value=text
  prompt.focus()
  resize()
}
function addFile(name,text,project=false){
  if(files.length>=6||text.length>60000||text.includes('\0'))throw Error('最多 6 个文本附件，每个不超过 6 万字符。')
  files.push({name,text,project})
  renderDock();prompt.focus()
}
async function syncInterrupted(target){
  // Stopping the browser's stream also signals the local server. It can take
  // a moment to commit the partial answer. Never block the send button on it.
  for(const delay of [180,600]){
    await new Promise(resolve=>setTimeout(resolve,delay))
    if(current!==target||running)return
    try{
      const latest=await api('thread',{id:target.id},AbortSignal.timeout(1800))
      if(current!==target||running)return
      if(latest.messages.at(-1)?.role==='assistant'){
        current=latest
        renderDock();renderLog();syncChildFiles()
        return
      }
    }catch{return}
  }
}
function editRegion(target,text,box){
  if(occupied())return toast(busyHint)
  if(!current?.id||!text.trim()||text.trim().startsWith('/'))throw Error('请用文字描述要修改的部分。')
  const job={threadId:current.id,text,files:[],imageEdit:{...target,box}}
  if(running||queue.length){
    queue.push(job)
    displayQueue()
    if(running)controlTurn({interrupt:true})
    if(!running)void sendQueued()
  }else void send(false,job).catch(e=>toast(e.message))
}
async function send(continuation=false,queued,owner){
  const voice=queued?.voice
  if(occupied())return toast(busyHint)
  if(running){if(!continuation&&!queued)queueMessage();return}
  if(!queued&&!continuation&&!prompt.value.trim()&&!files.length)return
  const initialView=viewId
  await effortWrite
  if(pendingVotes.size)await Promise.allSettled(pendingVotes.values())
  if(!owner&&initialView!==viewId)return
  if(voice&&(voice.signal.aborted||voice.view!==viewId||remoteThread||!mini.matches(voice.id)))return
  if(queued?.threadId&&queued.threadId!==(owner||current)?.id)throw Error('会话已更改，请重新发送。')
  if(running){if(queued){queue.unshift(queued);displayQueue()}return}
  const resumed=typeof continuation==='string'?continuation:null
  const original=queued?queued.text:continuation?editorPrompt(!!resumed):prompt.value
  if(original.trim()==='/compact'){insert('');return compactContext()}
  if(original.trim()==='/new'){insert('');await navigate();return}
  const attachments=continuation?[]:queued?.files||files
  const fallback=attachments.some(f=>!f.url)?'请分析附件内容。':'请分析图片内容。'
  const body={...params(),temporary:document.body.classList.contains('temporary'),prompt:original.trim()?original:fallback,files:attachments}
  if(resumed)body.resumeFrom=resumed
  else if(continuation)body.continueFrom=current.messages.at(-1).id
  if(owner)Object.assign(body,fields(owner),{id:owner.id,project:owner.project,temporary:!!owner.temporary})
  if(queued?.imageGeneration)Object.assign(body,{project:'',mode:'chat',permission:'off',imageGeneration:true,template:queued.template,temporary:false})
  if(queued?.imageEdit){body.imageEdit=queued.imageEdit;body.web=false}
  if(/^\/search\s+/.test(original)){body.web=true;if(!owner||owner.id===current?.id)opts.web=true}
  const computerRequest=!continuation&&!body.imageGeneration&&!body.imageEdit&&desktopCommand(original)
  if(voice?.target||computerRequest||!queued&&!continuation&&computerWindow){
    if(body.mode!=='code')throw Error('请切换到 Codex 模式使用电脑操作。')
    if(body.files.length)throw Error('请移除附件后再进行电脑操作。')
    if(queued){
      if(owner&&owner.id!==current?.id)throw Error('请返回原对话后再选择窗口。')
      const target=voice?.target||await computer.choose({...body,modelLabel:modelName(body.model),voice:!!voice,signal:voice?.signal})
      if(!target||initialView!==viewId||running||remoteThread)return
      if(emptyCommand(original)){computerWindow=target;renderDock();return}
      bindWindow(body,target)
    }else{
      if(!computerWindow&&!await selectWindow())return
      if(emptyCommand(original))return insert('')
      bindWindow(body,computerWindow)
      computerWindow=null
    }
  }
  if(!body.computerWindow&&!body.imageEdit&&!body.imageGeneration&&!body.files.length&&(screenshotIntent(original)||screenshotReview(original))){
    body.web=false
    if(body.mode==='code'&&['ask','auto'].includes(body.permission)){
      if(!await askAccess(icon,false,true)||initialView!==viewId||running)return
      body.screenshotApproved=true
    }
  }
  if(body.mode==='code'&&body.permission==='ask'&&body.web&&!state.settings.offline){
    body.networkApproved=await askAccess(icon,true)
    if(!body.networkApproved){body.web=false;toast('本轮仅使用本地资料')}
  }
  if(voice&&(voice.signal.aborted||voice.view!==viewId||running||!mini.matches(voice.id)))return
  pendingOptions={};activeTurnId='';isWorking=false;interruption=false;artProgress=null;looked=[]
  liveTools=[];livePages=[];activityKind=''
  const originDraft=draftKey()
  const job=running=Object.assign(new AbortController(),{thread:owner||current,view:initialView,fileProgress:[],
    previewId:'live-'+crypto.randomUUID(),previews:new Map(),previewChanges:[]})
  // Stop client-side work on steering, but leave the response stream open
  // until the server has saved completed writes and acknowledged the pause.
  job.actions=new AbortController()
  const actionSignal=AbortSignal.any([job.signal,job.actions.signal])
  job.progressNotes=[]
  job.progressToolOffsets=[]
  job.directAbort=!!(body.imageGeneration||body.computerWindow||body.imageEdit)
  job.computer=body.computerOptions
  job.voiceId=voice?.id
  syncBusy(job.thread?.id)
  statusSince=startedAt=performance.now()
  streaming='';statusText='';reasoning=null;thoughtText='';direct=false;attachedSources=[];attachedMemory=null;follow=true
  if(!continuation&&!queued){prompt.value='';files=[]}
  renderDock()
  const statusTimer=setInterval(renderStatus,1000)
  let accepted=false,done=false
  try{
    await stream('chat',{...body,viewUpdates:true},e=>{
      if(e.thread){
        const visible=here()
        accepted=true;job.thread=e.thread;activeTurnId=e.turn||''
        if(visible)current=e.thread
        if(visible){replies.stop();mini.started()}
        activityChannel.postMessage('start')
        for(const q of queue)q.threadId??=e.thread.id
        const interrupt=queue.some(q=>q.threadId===job.thread.id)
        if(interrupt||Object.keys(pendingOptions).length)controlTurn({...pendingOptions,interrupt})
        const {id,title,project,mode,pinned,archived,unread,section,updated}=job.thread
        const summaries=[{id,title,project,mode,pinned,archived,unread,section,updated},...state.threads.filter(t=>t.id!==id)]
        if(visible&&!body.id&&inspector.classList.contains('child-panel'))showChildren(true)
        if(!job.thread.temporary)state.threads=summaries.sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||b.updated-a.updated)
        if(visible)render()
        else{renderSide();renderDock()}
      }
      if(e.working)isWorking=true
      if(e.art)artProgress=e.art
      if(e.filePreview||e.fileProgress){
        if(e.filePreview)job.previews.set(fileKey(e.filePreview.file),e.filePreview.diff)
        if(e.fileProgress)job.fileProgress=e.fileProgress
        job.previewChanges=job.fileProgress.filter(f=>f.applied).map(f=>({
          file:f.file,created:f.created,applied:true,diff:job.previews.get(fileKey(f.file))??{added:f.added,removed:f.removed}
        }))
        if(e.fileProgress&&here()){renderProgress();syncChildFiles();powerControl?.refresh()}
      }
      if(e.viewed)looked=e.viewed
      if(e.viewUpdate)looked=updateViewed(looked,e.viewUpdate)
      if(e.tools)liveTools=e.tools
      if(e.commandApproval&&!actionSignal.aborted){
        const approval=e.commandApproval,controller=job.approval=new AbortController()
        const signal=AbortSignal.any([controller.signal,actionSignal])
        void askCommand(approval,signal).then(allow=>{
          if(!signal.aborted&&Date.now()<approval.expiresAt)return api('commandDecision',{id:approval.id,allow},signal)
        }).catch(error=>{
          if(!signal.aborted&&Date.now()<approval.expiresAt){toast(error.message);job.abort()}
        })
      }
      if(job.computer?.vision&&!actionSignal.aborted&&validFrame(e.computerFrame))job.computerFrame=e.computerFrame
      if(e.computerApproval){
        void computer.approval(e.computerApproval,actionSignal).catch(error=>{
          if(!actionSignal.aborted){toast(error.message);job.abort()}
        })
      }
      if(e.imageJob&&!actionSignal.aborted){
        void images.handle(e.imageJob,job.thread,actionSignal,text=>{
          if(!actionSignal.aborted&&job===running){statusText=text;renderStatus()}
        }).catch(err=>{if(job===running&&!actionSignal.aborted){toast(err.message);job.abort()}})
      }
      if(e.task&&here())showChildTask(e.task)
      if(e.status){
        activityKind=e.activity||''
        const status=activityKind==='view_image'?'正在查看图像':e.status
        if(statusText!==status)statusSince=performance.now()
        statusText=status;reasoning=null
        if(here())mini.status(status)
        if(!e.art&&artProgress?.progress>=1){artProgress=null;$('#draft drawing-wait')?.remove()}
      }
      if(typeof e.thoughtReset==='string'){
        thoughtText=e.thoughtReset
        if(!thoughtText.trim())$('#draft .thought-step')?.remove()
      }
      if(typeof e.thoughtDelta==='string')thoughtText+=e.thoughtDelta
      if(e.direct){direct=true;reasoning=null}
      if(e.reasoning&&(e.reasoning.active||Number.isFinite(e.reasoning.used)&&e.reasoning.limit>0))reasoning=e.reasoning
      if(e.sources)attachedSources=e.sources
      if(e.pages)livePages=e.pages
      if(e.memory)attachedMemory=e.memory
      if(e.usage&&job.thread)job.thread.usage=e.usage
      if(e.warning)toast(e.warning)
      if(e.delta){
        if(!streaming&&!e.status&&job.progressNotes.length){
          statusText='正在回答';activityKind='';reasoning=null
        }
        streaming+=e.delta
      }
      if(typeof e.progressNote==='string'&&e.progressNote.trim()){
        job.progressNotes.push(e.progressNote)
        job.progressToolOffsets.push(e.progressToolOffset)
        streaming=''
      }
      if(e.done){
        job.thread=e.done
        if(here())current=e.done
        job.fileProgress=[]
        renderProgress()
        done=true
        $('#profile-home')?.dispatchEvent(new Event('profileactivity'))
      }
      if(here()&&!frame)frame=requestAnimationFrame(()=>{frame=null;if(here())renderPartial()})
    },job.signal)
    if(!done)throw Error('连接已中断，未收到完整回复。')
    if(state.settings.sound&&done&&!interruption&&!job.stopping)playNotice().catch(()=>{})
    if(!interruption&&!job.stopping&&!job.signal.aborted&&!queue.length){
      if(here())mini.finished()
      const last=job.thread?.messages.at(-1)
      const aloud=(here()&&voice&&mini.matches(job.voiceId)&&voice.view===viewId)
      if(aloud&&last?.role==='assistant'&&last.content?.trim()&&!last.error&&!last.stopped&&!last.cancelled)
        replies.speak(last)
    }
  }catch(err){
    const stopped=running.signal.aborted
    if(!stopped)toast(err.message)
    if(!accepted){
      if(queued?.imageGeneration&&here())insert(original)
      else if(voice){if(here())insert([original,prompt.value].filter(Boolean).join('\n'))}
      else if(queued){queue.unshift(queued);displayQueue()}
      else if(!continuation){
        const visible=here()||(!body.temporary&&originDraft===draftKey())
        const next=visible?{text:prompt.value,files}:drafts.get(originDraft)
        const draft={text:[original,next?.text].filter(Boolean).join('\n\n'),files:body.files.concat(next?.files||[])}
        if(visible){prompt.value=draft.text;files=draft.files}
        else if(!body.temporary)drafts.set(originDraft,draft)
      }
    }else if(!done&&current&&here()){
      const error=stopped?'生成已停止':'连接已中断，请检查本地服务后重试。'
      const partial={id:'partial-'+crypto.randomUUID(),role:'assistant',model:body.model,error,direct,
        content:streaming,duration:performance.now()-startedAt,tools:liveTools,thoughtText,
        viewed:looked.map(v=>v.mode==='pending'?{...v,mode:'failed'}:v),
        progressNotes:job.progressNotes,progressToolOffsets:job.progressToolOffsets}
      current={...current,messages:[...current.messages,partial]}
      void syncInterrupted(current)
    }
  }finally{
    clearInterval(statusTimer)
    job.clearStop?.()
    job.actions.abort()
    job.approval?.abort()
    computer.dismiss?.()
    cancelAnimationFrame(frame)
    const pending=pendingOptions,wasStopped=job.signal.aborted,visible=here()
    activeTurnId='';running=null;frame=null;streaming='';artProgress=null;looked=[];thoughtText=''
    if(!done)renderProgress()
    activityChannel.postMessage('settled')
    if(!accepted)void checkActivity()
    if(job.thread&&Object.keys(pending).some(k=>pending[k]!==job.thread[k])){
      Object.assign(job.thread,pending)
      const id=job.thread.id,options=fields(job.thread)
      effortWrite=effortWrite.then(()=>api('change',{id,options})).catch(e=>toast(e.message))
    }
    // The done event already contains the saved thread. A failed refresh
    // should never leave a stale "thinking" indicator or stop button behind.
    if(visible&&!$('#gallery')){closeMenu();render()}
    else{renderSide();renderDock();if(visible)renderLog()}
    if(visible&&!document.querySelector('dialog[open],#gallery,#profile-home')&&!inspector.contains(document.activeElement))prompt.focus()
    if(queue.length&&accepted){
      if(wasStopped)await waitForSave(job.thread.id)
      void sendQueued(job.thread)
    }else if(!visible&&job.thread?.temporary){
      await api('deleteThread',{id:job.thread.id})
    }
  }
}
async function waitForSave(id){
  for(let i=0;i<100;i++){
    if(!await api('busy',{id}))return
    await new Promise(r=>setTimeout(r,100))
  }
}

const sidebarMenus=createSidebarMenus({
  state,icon,esc,side,closeMenu,api,toast,form,confirmTask,modal,dispatch:act,change,refresh,modelName,
  async openBranch(id,target){
    ensureIdle()
    if(prompt.value.trim()||files.length)throw Error('请先发送或清空输入框里的草稿。')
    const branch=await api('branch',{id,project:target})
    await refresh()
    await navigate(branch.id,target)
  },
  canRemove({id,project:pid}){
    ensureIdle()
    const leaving=id?current?.id===id:project===pid
    if(leaving&&(prompt.value.trim()||files.length))throw Error('请先发送或清空输入框里的草稿。')
    return !leaving||preserveEdits()
  },
  async afterRemoval({id,project:pid,archiveOnly}){
    const keep=([threadId,projectId])=>id?threadId!==id:projectId!==pid
    back=back.filter(keep)
    forward=forward.filter(keep)
    if(id?current?.id===id:project===pid&&(!archiveOnly||(current&&!current.temporary))){
      if(current?.temporary)await api('deleteThread',{id:current.id})
      document.body.classList.remove('temporary')
      unmountChildren()
      replies.stop()
      current=null
      inspector.hidden=true
      editor=null
      files=[]
      follow=true
    }
    await refresh()
  }
})

async function act(el){
  const {act:a,val:v}=el.dataset
  const [id,index]=v?.split(':')||[]
  const t=state.threads.find(t=>t.id===v)
  const m=current?.messages.find(m=>m.id===id)
  if(el===menuOwner&&!popup.hidden){closeMenu();return}
  closeMenu()
  const pop=h=>menu(el,h)
  const op=(title,rows,selected,name)=>caption(title)+Object.entries(rows).map(([k,[label,ico,desc]])=>choice(name,k,ico,label,desc,k===selected)).join('')
  if($('#gallery')&&['setMode','review','back','forward'].includes(a))closeGallery()
  if(['new','thread','workspace','setMode','review','back','forward','upscale','search'].includes(a))closeProfile()
  switch(a){
    case 'profileMenu':return menu(el,profileMenu(state.settings,icon,esc,mini.visible()),'profile-menu')
    case 'toggleMini':return mini.visibility()
    case 'profileHome':return viewProfile()
    case 'top':{
      const menus=[
        choice('new','','new','新聊天')+choice('addProject','','folderPlus','打开项目')+choice('open','','folder','在资源管理器中打开')+(current?choice('export',current.id,'upload','导出聊天'):'')+'<hr>'+choice('settings','general','settings','设置'),
        ['撤销','重做','剪切','复制','粘贴','全选'].map((t,i)=>choice('editMenu',['undo','redo','cut','copy','paste','selectAll'][i],'',t)).join(''),
        choice('side','','sidebar','切换侧边栏')+choice('inspector','','panel','工作区文件')+choice('search','','search','搜索聊天')+choice('settings','general','sun','外观设置'),
        choice('help','','book','使用说明')+choice('settings','models','db','模型管理')+choice('settings','api','link','接入 API')
      ]
      return pop(menus[v])
    }
    case 'editMenu':{
      const edit=lastEditor?.isConnected?lastEditor:prompt
      edit.focus()
      if(v==='paste')document.execCommand('insertText',false,await navigator.clipboard.readText())
      else document.execCommand(v)
      return
    }
    case 'win':{
      if(window.chrome?.webview)window.chrome.webview.postMessage(v)
      else if(v==='maximize')document.fullscreenElement?await document.exitFullscreen():await document.documentElement.requestFullscreen()
      else toast('此操作用于桌面窗口。')
      return
    }
    case 'voice':return occupied()?toast(busyHint):mini.toggle()
    case 'mic':return mini.listening()?mini.toggle():occupied()?toast(busyHint):dictate(prompt,toast)
    case 'turn':return jumpToTurn(+v)
    case 'latest':turnJump=null;follow=true;log.scrollTop=log.scrollHeight;scrollState();return
    case 'extras':return extras.open(el)
    case 'knowledge':return api('knowledge')
    case 'review':{
      await select({mode:'code',permission:'read'})
      insert('请审查当前项目，先检查涉及的代码文件，优先列出会造成错误或数据丢失的问题。逐项给出对应文件、复现条件和建议修复方式。')
      return
    }
    case 'filter':return pop(caption('筛选聊天')+[['mode','当前模式'],['all','全部'],['code','Codex'],['chat','Chat'],['pins','已置顶']].map(([k,t])=>choice('filterBy',k,'',t,'',filter===k)).join(''))
    case 'filterBy':filter=v;renderSide();return
    case 'help':return modal('GLMCode','<p>左上角切换 Chat 和 Codex。按 Ctrl + N 新建聊天，按 Ctrl + K 搜索。Enter 发送，Shift + Enter 换行。</p><p>用 + 按钮搜索、添加附件或引用项目文件。默认离线搜索，可在权限设置里开启联网。首次绘图可运行程序目录中的 Install-Models.cmd 安装权重，然后说“帮我画一张雪山风景”即可在本地生图。发图后输入“让这张图片变清晰”或“放大 8 倍”可直接高清化。用 @2b 开头的消息可委托子智能体，Luna 不支持再次委派。点击模型名称，拖动滑条调整推理强度。闪电开关单独控制快速模式。点击滑条上方的模型名切换模型，底部可展开 API 模型。左下角可编辑个人资料。点击对话标题查看或压缩上下文。</p><p>将 UTF-8 文档放入资料空间后，匹配的问题会自动引用文档内容。使用 API 时，匹配片段会随请求发送。</p>')
    case 'viewed':return previewViewed(el)
    case 'sent':return previewAttachments(m.images,+index,(selected,text,box)=>editRegion({messageId:m.id,index:Number(selected)},text,box))
    case 'preview':return previewAttachments(files,+v)

    case 'new':return navigate()
    case 'side':document.body.classList.toggle('collapsed');renderHeader();return
    case 'workspace':return navigate(null,v)
    case 'workspaceOptions':return pop(choice('inspector','','file','工作区文件')+choice('addProject','','folderPlus','添加工作区')+choice('settings','sampling','sliders','生成参数')+'<hr>'+suggestions.map(([key,name],i)=>choice('suggest',i,key,name)).join(''))
    case 'projectMore':return sidebarMenus.open(el)
    case 'foldGroup':
      if(closedGroups.has(v))closedGroups.delete(v);else closedGroups.add(v)
      renderSide();return
    case 'fold':
      if(folded.has(v))folded.delete(v);else folded.add(v)
      el.setAttribute('aria-expanded',!folded.has(v));return
    case 'thread':sheet.close();return navigate(v)
    case 'back':case 'forward':{
      const p=(a==='back'?back:forward).pop()
      if(p){(a==='back'?forward:back).push([current?.id,project]);await navigate(...p,false)}
      return
    }
    case 'addProject':return newProject()
    case 'projects':return pop(caption('选择工作区')+state.projects.map(p=>choice('workspace',p.id,'folder',p.name,p.path,p.id===project)).join('')+'<hr>'+choice('addProject','','folderPlus','添加工作区'))
    case 'open':return api('open',{project})
    case 'temporary':{
      const active=document.body.classList.toggle('temporary')
      el.setAttribute('aria-pressed',String(active))
      toast(active?'临时聊天已开启。离开对话后清除记录，不使用历史评分和资料库。':'已关闭临时聊天')
      return
    }
    case 'children':return showChildren(v!=='new',v||'tasks')
    case 'activity':return openActivity({owner:el,api,icon,esc,toast,context:panelContext,menu,closeMenu,popup,onOpen:tab=>showChildren(true,tab),onFiles:showFiles,onAttach:()=>$('#picker').click()})
    case 'upscale':return openGallery()
    case 'viewResult':case 'downloadResult':return images.view(v,current?.messages,a==='downloadResult',(id,text,box)=>editRegion({id},text,box))
    case 'inspector':return showFiles()
    case 'file':return showFile(v)
    case 'fileBack':if(!preserveEdits())return;inspector.hidden=true;editor=null;return showFiles()
    case 'fileNew':{
      if(['read','off'].includes(opts.permission))throw Error('当前为只读权限。')
      return form('新建文件','相对路径，如 src/main.js','','新建',p=>showFile(p,true))
    }
    case 'saveFile':{
      const content=$('#editor').value
      editor.revision=await api('saveFile',{...params(),file:editor.file,content,revision:editor.revision})
      editor.content=content;toast('已保存 '+editor.file);return
    }
    case 'attach':{
      const view=viewId,{content}=await api('file',{...params(),file:v})
      if(view!==viewId)return
      sheet.close()
      if(prompt.value.endsWith('@'))prompt.value=prompt.value.slice(0,-1)
      addFile(v,content,true);return
    }
    case 'search':return searchThreads()
    case 'archives':return searchThreads(true)
    case 'settings':return settings(v||'account')
    case 'close':sheet.close();return
    case 'send':return send()
    case 'stop':return stopTurn()
    case 'unqueue':queue.splice(Number(v),1);displayQueue();return
    case 'mode':return pop(choice('setMode','chat','','Chat','创建、学习和探索',sidebarMode()==='chat')+choice('setMode','code','','Codex','构建、调试和发布',sidebarMode()==='code'))
    case 'setMode':return select({mode:v})
    case 'models':return openPower()
    case 'permissions':return menu(el,permissionMenu(opts.permission,icon),'access-menu')
    case 'permission':{
      if(v==='write'&&!await confirmAccess())return
      return select({permission:v})
    }
    case 'web':{
      const enable=!opts.web
      await select({web:enable})
      if(enable)toast(state.settings.offline?'离线搜索已开启，仅查本地资料。':'联网已开启。模型调用搜索工具时会把检索词发给必应。')
      return
    }
    case 'suggest':{
      await select({mode:v==='0'?'code':'chat',web:v==='1'})
      insert(suggestions[v][2]);return
    }
    case 'computer':if(prompt.value==='/')insert('');return selectWindow()
    case 'detachComputer':computerWindow=null;renderDock();return
    case 'contacts':return contactAgents()
    case 'plus':return pop(choice('upload','','paperclip','添加图片或文件')+(!current?.temporary&&!document.body.classList.contains('temporary')?choice('contacts','','bot','联系智能体','其他窗口、侧边聊天与子智能体'):'')+choice('upscale','','picture','图像','生成图片或放大 2 至 8 倍')+(opts.mode==='code'?choice('computer','','computer','电脑操作','Freefall · 选择窗口，用文字或语音下指令')+choice('attachList','','file','引用工作区文件'):'')+choice('web','','globe',state.settings.offline?'本地搜索':'联网搜索','',opts.web)+'<hr>'+choice('settings','prompt','notebook','系统提示词'))
    case 'attachList':return pickFiles()
    case 'remove':files.splice(+v,1);renderDock();return
    case 'upload':$('#picker').click();return
    case 'more':{
      if(!t)return
      if(side.contains(el))return sidebarMenus.open(el)
      return pop(choice('rename',v,'edit','重命名')+choice('pin',v,'pin',t.pinned?'取消置顶':'置顶')+choice('export',v,'download','导出 Markdown')+(v===current?.id?choice('context','','history','查看上下文'):'')+choice('clearVotes',v,'feedback','清除此对话偏好')+'<hr>'+choice('archive',v,'archive',t.archived?'取消归档':'归档'))
    }
    case 'pin':return change({pinned:!t.pinned},v)
    case 'rename':return form('重命名对话','新的名称',t.title,'保存',title=>change({title},v))
    case 'archive':
      if(t.archived&&t.project&&!state.projects.some(p=>p.id===t.project))throw Error('请先通过“添加工作区”重新添加原项目，再取消归档。')
      if(current?.id===v&&!t.archived){
        ensureIdle()
        if(prompt.value.trim()||files.length)throw Error('请先发送或清空输入框里的草稿。')
      }
      await change({archived:!t.archived},v)
      if(current?.id===v&&current.archived)await navigate()
      return
    case 'export':{
      const th=await api('thread',{id:v})
      const text='# '+th.title+'\n\n'+th.messages.filter(m=>!isEditorReply(m)).map(m=>'## '+(m.role==='user'?'用户':modelName(m.model))+'\n\n'+m.content).join('\n\n')
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([text],{type:'text/markdown'}));a.download=t.title.replace(/[\\/:*?"<>|]/g,'_')+'.md';a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),1000);return
    }
    case 'clearVotes':return confirmTask('清除此对话偏好？','清除后，已点赞和点踩的内容将不再作为偏好示例。',()=>change({clearVotes:true},v),'清除')
    case 'wrapcode':el.setAttribute('aria-pressed',el.closest('pre').classList.toggle('wrap'));return
    case 'copycode':case 'copy':{
      await navigator.clipboard.writeText(a==='copy'?m.content:el.parentElement.nextElementSibling.textContent)
      toast('已复制');return
    }
    case 'edit':insert(m.content);return
    case 'toggleMessage':{
      if(m?.role==='user'){follow=false;folds.toggle(el,m);scrollState()}
      return
    }
    case 'editLimit':case 'retry':{
      ensureIdle()
      if(!m||m.questionDeleted)return
      const user=current.messages.slice(0,current.messages.indexOf(m)).reverse().find(m=>m.role==='user'&&!isEditorReply(m))
      if(user){
        if(prompt.value.trim()||files.length)throw Error('请先发送或清空输入框里的草稿。')
        files=[...(user.images||[])]
        insert(user.content);renderDock()
        if(user.files?.length)toast('请重新附加文件后发送。')
        else if(a==='retry')return send()
      }
      return
    }
    case 'rateMenu':{
      ensureIdle()
      return menu(el,replies.voteMenu(m),'vote-menu')
    }
    case 'vote':return rate(m,+index)
    case 'listen':return replies.speak(m,el)
    case 'replyMore':{
      if(!m)return
      const actions=m.role==='user'?choice('edit',id,'edit','再次编辑'):caption(replies.detail(m))+(m.questionDeleted?'':choice('retry',id,'refresh','再次生成'))
      return menu(el,actions+choice('deleteMessage',id,'trash','删除消息'),'reply-menu')
    }
    case 'deleteMessage':{
      ensureIdle()
      if(!m)return
      const threadId=current.id
      return confirmTask('删除这条消息？','删除后，这条消息将从聊天和模型上下文中移除。已写入工作区的文件会保留。',async()=>{
        await Promise.allSettled([effortWrite,...pendingVotes.values()])
        const updated=await api('deleteMessage',{id:threadId,message:m.id})
        $('#profile-home')?.dispatchEvent(new Event('profileactivity'))
        if(current?.id===threadId){replies.stop();current=updated}
        await refresh()
      },'删除')
    }
    case 'resumeTask':{
      ensureIdle()
      if(m&&continuationAction()===a&&current.messages.at(-1)===m)return send(m.id)
      return
    }
    case 'continue':{
      ensureIdle()
      if(m&&continuationAction()===a&&current.messages.at(-1)===m)return send(true)
      return
    }
    case 'context':return showContext()
    case 'compact':return compactContext()
    case 'undoChanges':{
      ensureIdle()
      const applied=m?.changes?.filter(c=>c.applied&&!c.undone&&!c.error)||[]
      if(!applied.length||!applied.every(c=>c.canUndo))throw Error('这轮更改没有完整的撤销记录。')
      const threadId=current.id
      const files=applied.map(c=>(c.revision?'还原　':'移除本轮新建文件　')+c.file).join('\n')
      const undo=async()=>{
        ensureIdle()
        await change({message:id,undo:true},threadId)
        if(current?.id===threadId&&editor&&applied.some(c=>c.file===editor.file)&&$('#editor')?.value===editor.content){
          inspector.hidden=true;editor=null
        }
        toast('已撤销本轮更改')
      }
      if(opts.permission==='write')return undo()
      return confirmTask('撤销本轮对 '+applied.length+' 个文件的更改？',files+'\n\n如果文件已被修改，将停止撤销。',undo,'撤销更改')
    }
    case 'recoverDraft':{
      ensureIdle()
      if(!canApply(opts))throw Error('请先切换到可写的 Codex 工作区。')
      const request=recoverDraftText(m?.changes?.[+index])
      if(!prompt.value.includes(request))insert([prompt.value,request].filter(Boolean).join('\n'))
      prompt.dispatchEvent(new Event('input',{bubbles:true}))
      toast('指令已放入输入框，请核对后发送。')
      return
    }
    case 'apply':{
      ensureIdle()
      const threadId=current.id
      return applyDraft(m,+index,opts,confirmTask,async()=>{
        ensureIdle()
        await change({apply:+index,message:id},threadId)
      })
    }
    case 'slash':insert(v+' ');return
  }
}
document.addEventListener('click',e=>{
  const el=e.target.closest('[data-act]')
  if(el&&!el.closest('#settings'))act(el).catch(e=>toast(e.message))
  else if(!popup.contains(e.target))closeMenu()
})
document.addEventListener('keydown',e=>{
  if(e.altKey&&e.metaKey&&e.code==='KeyP'&&!e.repeat&&!e.isComposing){
    e.preventDefault()
    closeMenu()
    return mini.visibility()
  }
  if(e.ctrlKey&&e.altKey&&e.code==='KeyM'&&!e.repeat&&!e.isComposing){
    e.preventDefault()
    if(mini.listening())return mini.end()
    if(!document.querySelector('dialog[open],#gallery,#profile-home'))mini.toggle()
    return
  }
  if(e.ctrlKey&&e.key==='s'&&!inspector.hidden&&$('#editor')&&!sheet.open&&!$('#settings').open){e.preventDefault();$('[data-act=saveFile]')?.click();return}
  if(e.key==='Escape'&&!e.isComposing){
    if(!popup.hidden){const owner=menuOwner;closeMenu();owner?.focus({preventScroll:true});return}
    if(document.querySelector('dialog[open]'))return
    if(closeProfile())return
    if($('#gallery'))return closeGallery()
    if(running?.computer&&!e.repeat){
      const now=performance.now()
      if(now-running.escapeAt<=1000)void stopTurn()
      else{running.escapeAt=now;toast('再按一次 Esc 停止电脑操作')}
      return
    }
    if(running?.computer)return
    if(!sheet.open&&!$('#settings').open){
      if(here()&&inspector.hidden){void stopTurn();return}
      if(preserveEdits()){unmountChildren();inspector.hidden=true}
    }
  }
  if(sheet.open||$('#settings').open)return
  if(e.ctrlKey&&['k','n',','].includes(e.key)){
    e.preventDefault()
    if(e.key===',')settings()
    else (e.key==='n'?navigate():searchThreads()).catch(e=>toast(e.message))
  }
  if(e.key==='Enter'&&e.target.matches('div[role=button]'))e.target.click()
})
prompt.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();closeMenu();send().catch(e=>toast(e.message))}
}
prompt.oninput=()=>{
  resize()
  if(prompt.value==='/')menu(prompt,(opts.mode==='code'?choice('computer','','computer','/freefall','/computer · 代操作、指路、只看或预演')+choice('slash','/screenshot','picture','/screenshot','将主屏截图保存到工作区'):'')+choice('slash','/search','globe','/search','搜索网页')+choice('slash','/compact','history','/compact','压缩上下文')+choice('slash','/new','new','/new','新对话'))
  else if(prompt.value.endsWith('@')&&/(?:^|\s)@$/.test(prompt.value)&&opts.mode==='code')pickFiles().catch(e=>toast(e.message))
  else if(menuOwner===prompt)closeMenu()
}

let lastEditor
document.addEventListener('focusin',e=>{if(e.target.matches('textarea'))lastEditor=e.target})
window.chrome?.webview?.addEventListener('message',e=>{if(e.data?.type==='window'){maximize=e.data.maximized;if(state.settings)renderTop()}})
async function loadFiles(list){
  const target=files
  const available=()=>4800000-target.reduce((n,a)=>n+(a.url?.length||0),0)
  const dataLength=f=>13+f.type.length+4*Math.ceil(f.size/3)
  async function compress(file,budget){
    const src=URL.createObjectURL(file)
    const image=new Image(),canvas=document.createElement('canvas')
    try{
      image.src=src
      await new Promise((resolve,reject)=>{
        image.onload=resolve
        image.onerror=()=>reject(Error('图片无法解码，请另存为 PNG 或 JPEG 后重试。'))
      })
      const w=image.naturalWidth,h=image.naturalHeight
      if(!w||!h||Math.max(w,h)>16384||w*h>67108864)throw Error('图片分辨率过大，请裁剪后重试。')
      const ctx=canvas.getContext('2d',{alpha:false})
      let scale=Math.min(1,2048/Math.max(w,h))
      for(let attempt=0;attempt<5;attempt++){
        canvas.width=Math.max(1,Math.round(w*scale))
        canvas.height=Math.max(1,Math.round(h*scale))
        ctx.fillStyle='#fff'
        ctx.fillRect(0,0,canvas.width,canvas.height)
        ctx.imageSmoothingQuality='high'
        ctx.drawImage(image,0,0,canvas.width,canvas.height)
        const jpeg=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.94))
        if(!jpeg)throw Error('图片压缩失败，请稍后重试。')
        if(dataLength(jpeg)<=budget)return {blob:jpeg,size:canvas.width+' × '+canvas.height}
        scale*=Math.sqrt(budget/dataLength(jpeg))*0.94
        if(Math.max(w,h)*scale<512)break
      }
      throw Error('剩余附件空间不足，请减少图片数量或分开发送。')
    }finally{
      URL.revokeObjectURL(src)
      canvas.width=canvas.height=0
    }
  }
  try{
    for(const f of list){
      if(files!==target)return
      if(/^image\/(png|jpeg|webp)$/.test(f.type)){
        if(files.length>=6)throw Error('一次最多添加 6 份附件。')
        const budget=available()
        const {blob,size}=dataLength(f)>budget?await compress(f,budget):{blob:f}
        const url=await new Promise((resolve,reject)=>{
          const reader=new FileReader()
          reader.onload=()=>resolve(reader.result)
          reader.onerror=()=>reject(Error('图片读取失败'))
          reader.readAsDataURL(blob)
        })
        if(files!==target)return
        if(files.length>=6||url.length>available())throw Error('附件空间不足，请减少附件数量或分开发送。')
        files.push({name:f.name,url})
        renderDock();prompt.focus()
        if(size)toast('图片超出附件上限，已在本机转为高质量 JPEG（'+size+'），原文件不变。')
      }else{
        if(f.size>240000)throw Error('请添加 PNG、JPEG、WebP 图片或较小的 UTF-8 文本文件。')
        const text=new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer())
        if(files!==target)return
        addFile(f.name,text)
      }
    }
  }catch(e){toast(e.message)}
}
$('#picker').onchange=async e=>{await loadFiles(e.target.files);e.target.value=''}
prompt.addEventListener('paste',e=>{
  const items=Array.from(e.clipboardData.files)
  if(items.length){e.preventDefault();loadFiles(items)}
})
for(const name of ['drop','dragover'])document.addEventListener(name,e=>{
  if(!e.dataTransfer.types.includes('Files'))return
  e.preventDefault()
  if(name==='drop'&&!document.querySelector('dialog[open],#gallery'))loadFiles([...e.dataTransfer.files])
})
$('#latest').innerHTML=icon('down',18)
log.onscroll=()=>{
  if(menuOwner?.closest('.reply-actions'))closeMenu()
  scrollState();follow=!turnJump&&log.scrollTop+log.clientHeight>=log.scrollHeight-38
}
log.addEventListener('toggle',scrollState,true)
new ResizeObserver(()=>{
  const h=log.clientHeight
  folds.measure()
  turnTip.hidden=true
  turns.style.maxHeight=Math.max(0,h-22)+'px'
  if(follow)log.scrollTop=log.scrollHeight
  scrollState()
}).observe(log)
matchMedia('(prefers-color-scheme: dark)').onchange=()=>render()
const narrow=matchMedia('(max-width:800px)')
narrow.onchange=e=>{
  if(e.matches)document.body.classList.add('collapsed')
  renderHeader()
}
window.onresize=()=>{if(!powerControl)closeMenu();resize()}
sheet.onclick=e=>{if(e.target===sheet&&e.offsetX<0)sheet.close()}
if(narrow.matches)document.body.classList.add('collapsed')
try{await refresh();if(initialThread)await navigate(initialThread,project,false);await checkActivity();prompt.focus();mini.ready()}catch(e){toast(e.message);console.error(e)}
finally{
  const host=window.chrome?.webview
  if(host){
    // A minimized WebView can suspend animation frames until it is restored.
    let sent=false
    const ready=()=>{if(!sent){sent=true;host.postMessage('ui-ready')}}
    requestAnimationFrame(()=>requestAnimationFrame(ready))
    setTimeout(ready,250)
  }
}
