import {appliedChanges,fileKey,latestFiles} from './change-progress.mjs'
import {isEditorReply} from '../lib/context.mjs'

// Draw once per motif. Each task keeps its motif when the list reorders.
const rotate4 = petal => [0,90,180,270].map(deg=>`<g transform="rotate(${deg} 14 14)">${petal}</g>`).join('')
const motifs = [
  rotate4('<circle cx="7.6" cy="7.6" r="6.8"/><circle cx="7.6" cy="7.6" r="3.3"/><circle cx="7.6" cy="7.6" r=".9"/>')+'<circle cx="14" cy="14" r="6" fill="none"/>',
  '<circle cx="14" cy="14" r="13.8"/><circle cx="14" cy="17.6" r="10"/><circle cx="14" cy="21" r="6.5"/>',
  rotate4('<path d="M14 14V.8A13.2 13.2 0 0 1 27.2 14Z"/>')+'<circle cx="14" cy="14" r="9.4" fill-opacity=".35"/><path d="M2 14h24M14 2v24" fill="none"/>',
  rotate4('<circle cx="14" cy="7.7" r="7.3"/>'),
  '<circle cx="14" cy="14" r="13.5"/>'+rotate4('<circle cx="14" cy="10.7" r="6.8" fill-opacity=".3"/>'),
  rotate4('<circle cx="14" cy="7.3" r="6.2"/>')+'<circle cx="14" cy="14" r="4" fill-opacity=".3"/>',
  '<path d="M0 14 10 4l10 10-10 10Z M8 14 18 4l10 10-10 10Z" fill-opacity=".56"/><circle cx="14" cy="14" r="4.3"/>'+[4,24].map(y=>`<circle cx="14" cy="${y}" r="3.7"/>`).join(''),
  rotate4('<rect x="6.5" y="1" width="15" height="11" rx="5.5"/>')+'<rect x="6.6" y="6.6" width="14.8" height="14.8" rx="5.5" fill="none"/>'
]
export function avatar(index) {
  const shape=[5,6,1,2,3,4,0,7][index%motifs.length]
  return `<svg class="child-avatar tone-${shape}" viewBox="0 0 28 28" aria-hidden="true" fill="currentColor" fill-opacity=".76" stroke="white" stroke-opacity=".88" stroke-width=".85">${motifs[shape]}</svg>`
}


const symbols={
  tasks:'<rect x="4" y="4.5" width="16" height="9.5" rx="3"/><path d="M12 4.5v-2M6.5 21a5.6 5.6 0 0 1 11 0"/><circle cx="9" cy="9" r=".7"/><circle cx="15" cy="9" r=".7"/>',
  bubble:'<path d="M3 12a9 9 0 1 1 4.7 7.9L4 21l.9-3.4A9 9 0 0 1 3 12Z"/>',
  branch:'<circle cx="6.5" cy="6" r="2.5"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="6" r="2.5"/><path d="M6.5 8.5v7m0 0q0-3 5.5-3t5.5-4"/>',
  activity:'<circle cx="5" cy="7" r="2.5"/><circle cx="5" cy="17" r="2.5"/><path d="M12 7h9M12 17h9"/>',
  new:'<path d="M4 12h16M12 4v16"/>',
  maximize:'<path d="M4 14v6h6M14 4h6v6"/>',
  restore:'<path d="M10 20v-6H4M20 10h-6V4"/>',
  side:'<path d="M3 12a9 9 0 1 1 4.7 7.9L4 21l.9-3.4A9 9 0 0 1 3 12Z"/><path d="M9 12h6m-3-3v6"/>',
  changes:'<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M9 9h6m-3-3v6m-3 4h6"/>',
  pages:'<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 9h8m-8 4h4"/>',
  sources:'<circle cx="5.5" cy="17.5" r="3.5"/><circle cx="18.5" cy="6.5" r="3.5"/><path d="M9 17.5h3a3 3 0 0 0 2-5.2l-4-3.2a2 2 0 0 1 1.3-3.6H15"/>'
}
const names={new:'新标签页',side:'侧边聊天',changes:'更改',terminal:'终端',pages:'页面',tasks:'子智能体',sources:'来源'}
const svg=(name,n=16)=>`<svg aria-hidden="true" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${symbols[name]}</svg>`
export function activityButton(){
  return `<button type="button" class="ib" data-act="activity" aria-label="摘要" aria-expanded="false" aria-haspopup="menu">${svg('activity',16)}</button>`
}
const payload=({thread,project,opts})=>({id:thread?.id,mode:opts.mode,permission:opts.permission,project:project?.id})
function site(text){
  try{
    const u=new URL(text)
    return /^https?:$/.test(u.protocol)&&!u.username&&!u.password?u.href:''
  }catch{return ''}
}
function sources({thread},icon,esc){
  const rows=new Map()
  const entry=(key,label,art,data='')=>{
    if(rows.has(key))return
    rows.set(key,`<button type="button" class="cp-source" title="${esc(label)}" ${data}>${art}<span class="cut">${esc(label)}</span></button>`)
  }
  for(const m of [...(thread?.messages||[])].reverse()){
    for(const [i,im] of (m.images||[]).entries())entry(m.id+i,im.name,`<img src="${esc(im.url)}" loading="lazy" alt="">`,`data-act="sent" data-val="${esc(m.id+':'+i)}"`)
    for(const f of m.files||[])entry('f'+f,f,icon('file',16),`data-jump="${esc(m.id)}"`)
    for(const f of m.readFiles||[])entry('r'+f,f,icon('codeFile',16),`data-tab="${esc('file:'+f)}"`)
    for(const d of m.memory?.documents||m.knowledge||[])entry('d'+d,d,icon('book',16),'data-act="settings" data-val="memory"')
    for(const s of [...(m.pages||[]),...(m.sources||[])]){
      const url=site(s.url)
      if(url&&!rows.has(url))rows.set(url,`<a class="cp-source" href="${esc(url)}" target="_blank" rel="noreferrer" title="${esc(url)}">${icon('globe',16)}<span class="cut">${esc(s.title||url)}</span></a>`)
    }
  }
  return [...rows.values()]
}
function jump(ctx,id){
  const idx=ctx.thread?.messages.filter(m=>m.role==='user'&&!isEditorReply(m)).findIndex(m=>m.id===id)
  if(idx>=0)document.querySelectorAll('#log .message.usertext')[idx]?.scrollIntoView({block:'center',behavior:'smooth'})
}
function projectLabel(ctx,info){
  return [ctx.project?.name,info?.branch].filter(Boolean).join(' · ')||'工作区'
}
function sideGroups(tasks){
  const groups=new Map()
  for(const t of [...tasks].sort((a,b)=>b.started-a.started)){
    if(t.side)groups.set(t.side,t.title||t.question)
  }
  return groups
}

export async function openActivity({owner,api,icon,esc,toast,context,menu,closeMenu,popup,onOpen,onFiles,onAttach}){
  const ctx=context()
  const content=document.createElement('div')
  menu(owner,'<div class="cp-activity" role="menu" aria-label="摘要"></div>','cp-popup')
  popup.firstChild.append(content)
  const r=owner.getBoundingClientRect()
  const edge=owner.closest('#header')?.getBoundingClientRect().right??innerWidth
  popup.style.left=Math.max(8,Math.min(innerWidth,edge)-popup.offsetWidth-8)+'px'
  popup.style.top=(r.bottom+16)+'px'
  const rows=sources(ctx,icon,esc)
  function render(items=[],info,failed=false){
    const sides=sideGroups(items)
    const jobs=items.filter(t=>!t.side)
    const busy=jobs.filter(t=>t.status==='running').length
    const done=jobs.filter(t=>t.status==='done').length
    const banner=[busy?busy+' 进行中':'',done?done+' 完成':'',jobs.length-busy-done?jobs.length-busy-done+' 未完成':''].filter(Boolean).join(' · ') || (failed?'查看任务':'查看子智能体')
    const chip=(tab,picture,title,style='')=>`<button type="button" class="cp-item ${style}" data-tab="${esc(tab)}" role="menuitem">${picture}<span class="cut">${esc(title)}</span></button>`
    const art=jobs.slice(0,4).map((task,i)=>avatar(task.avatar??i)).join('')
    content.innerHTML=`<section><div class="cp-section">更改</div>
      ${chip('changes',svg('branch'),projectLabel(ctx,info))}</section>
      <section><div class="cp-section">侧边聊天${sides.size?'<button type="button" data-tab="side" aria-label="新建侧边聊天">'+svg('new')+'</button>':''}</div>
      ${sides.size?[...sides.entries()].slice(0,3).map(([id,label])=>chip('side:'+id,svg('bubble'),label)).join(''):chip('side',svg('bubble'),'新建侧边聊天')}</section>
      <section><div class="cp-section">子智能体</div>
      ${chip('tasks',art||svg('tasks'),banner,'cp-agents')}</section>
      <section><div class="cp-section">来源<button type="button" data-action="attach" title="添加图片或文件" aria-label="添加图片或文件">${svg('new')}</button></div>
      ${rows.slice(0,3).join('')}
      ${chip('sources',svg('sources'),rows.length?'查看全部':'查看来源','cp-all')}</section>`
  }
  render()
  content.onclick=e=>{
    const item=e.target.closest('button,a')
    if(!item)return
    closeMenu()
    if(item.dataset.tab)onOpen(item.dataset.tab)
    if(item.dataset.action==='attach')onAttach?.()
    if(item.dataset.jump)jump(ctx,item.dataset.jump)
  }
  const active=()=>content.isConnected&&!popup.hidden&&ctx.thread?.id===context().thread?.id&&owner.isConnected
  let items=[],info,failed=false
  const refresh=async()=>{
    if(!active())return
    try{items=ctx.thread?await api('children',{id:ctx.thread.id}):[]}
    catch{failed=true}
    if(!active())return
    render(items,info,failed)
    if(!failed&&items.some(t=>t.status==='running'))setTimeout(refresh,1400)
  }
  await Promise.all([refresh(),api('panelInfo',payload(ctx)).then(data=>{
    info=data
    if(active())render(items,info,failed)
  }).catch(()=>{})])
}

export function mountTabs({inspector,api,icon,esc,toast,context,threadId,tasks,controls,replies,initial,
  lifecycle,form,list,onAttach,onFiles,onClose,send,cancel,openForm}){
  const header=document.createElement('div')
  header.className='child-header'
  header.addEventListener('wheel',event=>{
    const strip=event.target.closest('.cp-tabs')
    if(!strip||strip.scrollWidth<=strip.clientWidth||!event.deltaY||event.ctrlKey)return
    event.preventDefault()
    strip.scrollLeft+=event.deltaY
  },{passive:false,signal:lifecycle.signal})
  header.addEventListener('keydown',event=>{
    const key=event.target.closest('[role=tab]')?.dataset.tab
    if(!key||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
    event.preventDefault()
    const step=event.key==='ArrowLeft'?-1:1
    const index=event.key==='Home'?0:event.key==='End'?tabs.length-1:(tabs.indexOf(key)+step+tabs.length)%tabs.length
    choose(tabs[index])
    header.querySelector('[aria-selected=true]')?.focus()
  },{signal:lifecycle.signal})
  const view=document.createElement('div')
  view.className='cp-view'
  inspector.prepend(header)
  inspector.append(view)
  const tabs=[]
  const drafts=new Map(),pending=new Set()
  const active=()=>!lifecycle.signal.aborted
  let selected='',rev=0,info=null,menuOpen=false
  const type=key=>key.split(':',1)[0]
  const id=key=>key.slice(key.indexOf(':')+1)
  const art=(name,n=16)=>symbols[name]?svg(name,n):icon(name,n)
  const empty=text=>`<div class="cp-empty">${esc(text)}</div>`
  const button=(action,label,body,extra='')=>`<button type="button" data-action="${action}" title="${esc(label)}" aria-label="${esc(label)}" ${extra}>${body}</button>`
  const title=key=>type(key)==='file'?id(key).split('/').pop():names[type(key)]
  const sideId=()=>type(selected)==='side'?id(selected):''
  const files=async()=>info?.files||((info=await api('panelInfo',{...payload(context()),files:true},lifecycle.signal)).files)
  const canRead=()=>context().opts.mode==='code'&&['read','ask','auto','write'].includes(context().opts.permission)
  const permission='请在 Codex 模式开启工作区读取权限。'
  const fileRow=(file,website=false)=>{
    const label=website?(context().project.path.replaceAll('\\','/')+'/'+file).replace(/^([A-Za-z]:)/,'/$1'):file
    return `<button class="cp-file" type="button" data-tab="${esc('file:'+file)}" title="${esc(file)}">${icon(website?'globe':'file',16)}<span class="cut">${esc(label)}${website?'<small>网站</small>':''}</span></button>`
  }
  function drawHeader(){
    header.innerHTML=`<div class="cp-tabs" role="tablist" aria-label="右侧面板标签页">${tabs.map((key,i)=>{
      const label=title(key),current=selected===key
      return `<div class="child-tab" data-selected="${current}">
        <button type="button" role="tab" data-tab="${esc(key)}" title="${esc(label)}" aria-selected="${current}">${art(type(key))}<span class="cut">${esc(label)}</span></button>
        ${button('close','关闭'+label,icon('x',13),'data-index="'+i+'"')}</div>`
    }).join('')}</div>
    ${selected==='new'?'':button('add','新标签页',svg('new',17))}
    <span class="spacer"></span>
    ${button('maximize',inspector.classList.contains('child-wide')?'还原':'最大化',art(inspector.classList.contains('child-wide')?'restore':'maximize',15))}
    ${button('hide','关闭右侧面板',icon('sideRight',16),'class="child-files"')}`
    header.querySelector('[aria-selected=true]')?.scrollIntoView({inline:'nearest',block:'nearest'})
    inspector.setAttribute('aria-label',title(selected))
  }
  function choose(key){
    if(!active())return
    if(key==='side')key='side:'+crypto.randomUUID()
    if(!key||!['file',...Object.keys(names)].includes(type(key)))return
    if(!tabs.includes(key)){
      const i=tabs.indexOf('new')
      if(i>=0&&selected==='new')tabs[i]=key
      else tabs.push(key)
    }else if(key!=='new'&&selected==='new')tabs.splice(tabs.indexOf('new'),1)
    if(selected==='tasks')openForm(false)
    if(selected==='terminal')terminalDraft=view.querySelector('input')?.value||''
    selected=key
    drawHeader()
    menuOpen=false
    list.hidden=key!=='tasks'
    view.hidden=key==='tasks'
    view.className='cp-view cp-'+type(key)
    view.replaceChildren()
    view.scrollTop=0
    rev++
    if(key==='tasks')return
    if(key==='new')return drawNew()
    if(key==='terminal')return drawTerminal()
    if(key==='changes')return drawChanges()
    if(key==='pages')return drawPages()
    if(key==='sources')return drawSources()
    if(type(key)==='side')return drawSide()
    if(type(key)==='file')return drawFile(id(key))
  }
  function close(i){
    const [old]=tabs.splice(i,1)
    if(!tabs.length)return onClose()
    if(old===selected)choose(tabs[Math.min(i,tabs.length-1)])
    else drawHeader()
  }
  function drawNew(){
    info=null
    const cards=['side','changes','terminal','pages']
    view.innerHTML=`<div class="cp-new-inner"><label class="cp-search">${icon('search',16)}
      <input type="search" aria-label="搜索文件或输入 URL" placeholder="搜索文件或输入 URL" autocomplete="off" spellcheck="false"></label>
    <div class="cp-matches" hidden></div>
    <div class="cp-default">
    <div class="cp-heading">打开<span class="spacer"></span>${button('more','更多选项',icon('dots',16),'aria-expanded="false"')}
      <div class="cp-more" hidden>
        <button type="button" data-tab="tasks">${svg('tasks')}子智能体</button>
        <button type="button" data-tab="sources">${svg('sources')}来源</button>
        ${button('files','工作区文件',icon('folder',16)+'工作区文件')}
        <button type="button" data-act="settings" data-val="sampling">${icon('sliders',16)}生成参数</button>
      </div>
    </div>
    <div class="cp-cards">${cards.map(t=>`<button type="button" data-tab="${t}">${art(t)}${names[t]}</button>`).join('')}</div>
    <div class="cp-recommended"></div>
    </div></div>`
    const input=view.querySelector('input'),matches=view.querySelector('.cp-matches')
    const defaults=view.querySelector('.cp-default')
    const renderResults=()=>{
      const q=input.value.trim()
      defaults.hidden=!!q
      matches.hidden=!q
      if(!q)return
      const url=site(q)
      const hits=(info?.files||[]).filter(f=>f.toLowerCase().includes(q.toLowerCase())).slice(0,40)
      matches.innerHTML=url?`<a class="cp-file" href="${esc(url)}" rel="noreferrer" target="_blank">${icon('globe',16)}<span class="cut">在浏览器中打开 ${esc(url)}</span></a>`:
        hits.map(f=>fileRow(f)).join('')||empty(canRead()?(info?'未找到文件':'正在查找…'):permission)
    }
    input.oninput=renderResults
    input.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing){e.preventDefault();matches.querySelector('button,a')?.click()}
      if(e.key==='Escape'&&input.value){e.stopPropagation();input.value='';renderResults()}
    }
    input.focus({preventScroll:true})
    const recommended=view.querySelector('.cp-recommended')
    function updateRecommendations(){
      const sides=[...sideGroups(tasks.values()).entries()].slice(0,2)
      const pages=(info?.files||[]).filter(f=>/(?:^|\/)index\.html?$/i.test(f)).slice(0,1)
      const rec=[...pages.map(f=>fileRow(f,true)),...sides.map(([key,label])=>`<button type="button" class="cp-file" data-tab="side:${esc(key)}">${svg('bubble')}<span class="cut">${esc(label)}<small>侧边聊天</small></span></button>`)]
      if(!rec.length)rec.push(`<button type="button" class="cp-file" data-tab="tasks">${svg('tasks')}<span>子智能体<small>${esc(context().childModel)}</small></span></button>`)
      recommended.innerHTML=`<div class="cp-heading">推荐</div>${rec.join('')}`
    }
    recommended.update=updateRecommendations
    updateRecommendations()
    if(canRead())files().then(()=>{if(input.isConnected){updateRecommendations();renderResults()}}).catch(report)
  }
  function drawChanges(){
    const ctx=context()
    const opened=new Set([...view.querySelectorAll('.cp-change[open]')].map(el=>el.dataset.key))
    const writes=latestFiles(ctx.fileProgress||[])
    const live=writes.map(c=>`<div class="cp-current-file"><span class="cut" title="${esc(c.file)}">${esc(c.file)}</span><span class="cp-added">+${c.added}</span><span class="cp-removed">-${c.removed}</span><small>已写入</small></div>`).join('')
    const seen=new Set(writes.map(c=>fileKey(c.file)))
    const entries=[]
    for(const m of [...(ctx.thread?.messages||[])].reverse()){
      for(const {change:c,index:i} of appliedChanges(m)){
        const key=fileKey(c.file)
        if(seen.has(key))continue
        seen.add(key)
        entries.push({m,c,i})
      }
    }
    view.innerHTML=`<div class="cp-heading">${svg('branch')}<span class="cp-project cut">${esc(projectLabel(ctx,info))}</span>
      <span class="spacer"></span>${button('files','工作区文件',icon('folder',16))}</div>
      ${live?'<div class="cp-live-files">'+live+'</div>':''}
      ${entries.map(({m,c,i})=>`<details class="cp-change" data-key="${esc(m.id+':'+i)}"${opened.has(m.id+':'+i)?' open':''}><summary><span class="cut">${esc(c.file)}</span><small>已写入</small></summary>
        <pre>${esc(c.content)}</pre></details>`).join('')||(live?'':empty('此对话还没有文件更改。'))}`
    if(canRead()&&!info)files().then(()=>{
      if(selected==='changes'&&active())view.querySelector('.cp-project').textContent=projectLabel(context(),info)
    }).catch(report)
  }
  function drawSources(){
    view.innerHTML=`<div class="cp-heading">来源<span class="spacer"></span>${button('attach','添加图片或文件',svg('new'))}</div>
      ${sources(context(),icon,esc).join('')||empty('这里会显示主对话中的附件、资料和网页来源。')}`
  }
  async function drawPages(){
    info=null
    const here=rev
    if(!canRead()){view.innerHTML=empty(permission);return}
    view.innerHTML=empty('正在查找页面…')
    try{
      const pages=(await files()).filter(f=>/\.(?:html?|md|txt)$/i.test(f))
      if(!active()||here!==rev)return
      view.innerHTML=`<div class="cp-heading">工作区页面</div>${pages.map(f=>fileRow(f,/\.html?$/i.test(f))).join('')||empty('工作区暂无 HTML 或文本页面。')}`
    }catch(e){if(active()&&here===rev)view.innerHTML=empty(e.message)}
  }
  async function readFile(file){
    if(!canRead())throw Error(permission)
    const result=await api('file',{...payload(context()),file},lifecycle.signal)
    if(!result.revision)throw Error('文件不存在。')
    return result.content
  }
  async function drawFile(file){
    const here=rev
    view.innerHTML=empty('正在读取…')
    try{
      const text=await readFile(file)
      if(!active()||here!==rev)return
      view.innerHTML=`<div class="cp-heading"><span class="cut" title="${esc(file)}">${esc(file)}</span>
        <span class="spacer"></span>${button('copy-file','复制文件内容',icon('copy',15))}</div>
        <pre class="cp-code">${esc(text)}</pre>`
    }catch(e){if(active()&&here===rev)view.innerHTML=empty(e.message)}
  }

  // All reads use the workspace API. No input reaches a shell.
  let terminalDraft='',terminalText='只读终端 · 输入 help 查看命令\n',terminalRunning=false
  function drawTerminal(){
    view.innerHTML=`<pre class="cp-output"></pre><form><span>›</span><input aria-label="终端命令" autocomplete="off" spellcheck="false"></form>`
    const log=view.querySelector('pre'),input=view.querySelector('input')
    log.textContent=terminalText
    input.value=terminalDraft
    input.disabled=terminalRunning
    input.focus()
    log.scrollTop=log.scrollHeight
    view.querySelector('form').onsubmit=async e=>{
      e.preventDefault()
      const line=input.value.trim()
      if(!line||terminalRunning)return
      terminalRunning=input.disabled=true
      terminalDraft=input.value=''
      terminalText+='› '+line+'\n'
      const [command,...args]=line.split(/\s+/)
      try{
        const cmd=command.toLowerCase()
        if(cmd==='clear'||cmd==='cls')terminalText=''
        else if(cmd==='help')terminalText+='pwd  工作区路径\nls · dir  列出文件\ncat 文件 · type 文件  读取文本\ngit branch --show-current  当前分支\nclear  清空屏幕\n'
        else if(!canRead())throw Error(permission)
        else if(cmd==='pwd')terminalText+=context().project.path+'\n'
        else if(cmd==='ls'||cmd==='dir'){info=null;terminalText+=(await files()).join('\n')+'\n'}
        else if(cmd==='cat'||cmd==='type')terminalText+=(await readFile(args.join(' ').replace(/^["']|["']$/g,''))).slice(0,40000)+'\n'
        else if(line==='git branch --show-current'){info=null;await files();terminalText+=(info.branch||'未找到分支')+'\n'}
        else throw Error('仅支持只读命令，输入 help 查看列表。')
      }catch(error){terminalText+=error.message+'\n'}
      finally{
        terminalText=terminalText.slice(-64000)
        terminalRunning=false
        if(active()&&selected==='terminal')drawTerminal()
      }
    }
  }
  function drawSide(){
    const sid=sideId()
    const recent=[...tasks.values()].find(t=>t.side===sid)
    view.innerHTML=`<div class="cp-side-top">${avatar(recent?.avatar??0)}GLM-3.5 Luna<span class="spacer"></span>
      ${button('side-history','侧边聊天记录',icon('clock',15),'aria-expanded="false"')}
      ${button('side-new','新建侧边聊天',svg('new',16))}<div class="cp-history cp-more" hidden></div>
      </div>
      <div class="cp-side-log" role="log" aria-live="polite"></div>
      <form class="cp-side-form">
        <textarea rows="2" maxlength="4000" aria-label="侧边聊天消息" placeholder="${threadId?'询问子智能体，或 @主代理':'询问子智能体'}"></textarea>
        <div class="child-form-foot">${threadId&&!context().thread?.temporary?button('agents','联系智能体','@'):''}<span class="cut">${threadId?context().thread?.mode==='code'&&context().thread?.permission!=='off'?'工作区只读':'参考当前对话的文字内容':'独立临时聊天'}</span><span class="spacer"></span><button type="submit" disabled></button></div>
      </form>`
    const field=view.querySelector('textarea')
    field.value=drafts.get(sid)||''
    field.oninput=()=>{
      drafts.set(sid,field.value)
      field.style.height='auto'
      field.style.height=Math.min(field.scrollHeight,180)+'px'
      sideControls()
    }
    field.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing&&!e.shiftKey&&e.keyCode!==229){
        e.preventDefault()
        if(!pending.has(sid)&&!running(sid))field.form.requestSubmit()
      }
    }
    field.form.onsubmit=async e=>{
      e.preventDefault()
      const task=running(sid)
      if(task)return cancel(task)
      const question=field.value.trim()
      if(!question||pending.has(sid))return
      pending.add(sid)
      field.value=''
      field.oninput()
      field.focus()
      try{
        const ok=await send(question,false,sid)
        if(!ok&&!drafts.get(sid)){
          drafts.set(sid,question)
          if(active()&&sideId()===sid)view.querySelector('textarea').value=question
        }
      }finally{
        pending.delete(sid)
        if(active()&&sideId()===sid)sync()
      }
    }
    field.focus()
    sync(true)
  }
  const running=key=>[...tasks.values()].find(t=>t.side===key&&t.status==='running')
  function sideControls(){
    const sid=sideId()
    if(!sid)return
    const input=view.querySelector('textarea')
    const submit=input.form.querySelector('[type=submit]')
    const busy=!!running(sid)
    submit.setAttribute('aria-label',busy?'停止侧边聊天':'发送侧边消息')
    submit.title=submit.getAttribute('aria-label')
    submit.innerHTML=busy?icon('stop',12):icon('up',17)
    submit.disabled=!busy&&(pending.has(sid)||!input.value.trim())
  }
  function sync(force=false,redraw=false){
    if(!active())return
    if(selected==='new')view.querySelector('.cp-recommended')?.update?.()
    if(selected==='sources')drawSources()
    if(selected==='changes')drawChanges()
    const sid=sideId()
    if(!sid)return
    const turns=[...tasks.values()].filter(t=>t.side===sid).sort((a,b)=>a.started-b.started)
    const box=view.querySelector('.cp-side-log')
    const follow=force||box.scrollHeight-box.scrollTop-box.clientHeight<55
    const previous=box.querySelector('section:last-child')
    const last=turns.at(-1)
    if(last?.avatar!=null&&view.dataset.portrait!==last.id){
      view.dataset.portrait=last.id
      const mark=view.querySelector('.cp-side-top .child-avatar')
      if(mark)mark.outerHTML=avatar(last.avatar)
    }
    if(!force&&!redraw&&previous&&last?.status==='running'&&previous.dataset.turn===last.id&&previous.querySelector('.cp-pulse')&&box.children.length===turns.length){
      replies.update(previous,last)
    }else replies.replace(box,turns.map(t=>`<section data-turn="${esc(t.id)}">
       <div class="child-question">${esc(t.question)}</div>
       ${replies.render(t)}
       ${t.error?`<div class="child-error">${esc(t.error)}</div>`:''}
       ${t.status!=='running'?controls(t):''}
    </section>`).join('')||`<div class="cp-side-empty">${svg('side',28)}<strong>侧边聊天</strong><span>${threadId?'子智能体会参考主对话并单独回复你。':'此处的消息只发给子智能体。开始主对话后此临时聊天将结束。'}</span></div>`)
    if(follow)box.scrollTop=box.scrollHeight
    sideControls()
  }

  function report(e){if(active()&&e.name!=='AbortError')toast(e.message)}
  function retry(turn){
    if(turn.side!==sideId())return
    const input=view.querySelector('textarea')
    if(running(sideId())||pending.has(sideId()))return toast('请等待当前回复完成。')
    if(input.value.trim())return toast('请先发送或清空输入框里的草稿。')
    input.value=turn.question
    input.oninput()
    input.form.requestSubmit()
  }
  function dismiss(){
    const box=view.querySelector('.cp-more')
    if(box)box.hidden=true
    view.querySelector('[aria-expanded=true]')?.setAttribute('aria-expanded','false')
    menuOpen=false
  }
  function toggleMenu(b){
    const box=view.querySelector('.cp-more')
    if(menuOpen)return dismiss()
    if(b.dataset.action==='side-history'){
      const items=sideGroups(tasks.values())
      box.innerHTML=[...items.entries()].map(([key,label])=>`<button type="button" data-tab="side:${esc(key)}">${icon('bubble',15)}<span class="cut">${esc(label)}</span>${key===sideId()?icon('check',14):''}</button>`).join('')||empty('暂无侧边聊天')
    }
    box.hidden=false
    b.setAttribute('aria-expanded','true')
    menuOpen=true
  }
  document.addEventListener('pointerdown',e=>{
    if(menuOpen&&!e.target.closest('.cp-more,[data-action=more],[data-action=side-history]'))dismiss()
  },{signal:lifecycle.signal})
  inspector.addEventListener('click',async e=>{
    const b=e.target.closest('button')
    if(!b||b.disabled)return
    try{
      if(b.dataset.tab)return choose(b.dataset.tab)
      if(b.dataset.jump)return jump(context(),b.dataset.jump)
      switch(b.dataset.action){
        case 'close':return close(Number(b.dataset.index))
        case 'hide':return onClose()
        case 'add':return choose('new')
        case 'more':case 'side-history':return toggleMenu(b)
        case 'maximize':inspector.classList.toggle('child-wide');drawHeader();break
        case 'files':return await onFiles?.()
        case 'attach':return onAttach?.()
        case 'copy-file':await navigator.clipboard.writeText(view.querySelector('.cp-code').textContent);toast('已复制内容');break
        case 'side-new':return choose('side')
        case 'agents':return await context().contactAgents(sideId(),view.querySelector('textarea'))
      }
    }catch(error){report(error)}
  },{signal:lifecycle.signal})
  inspector.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||e.isComposing||e.defaultPrevented)return
    e.stopPropagation()
    if(menuOpen)dismiss()
    else if(!form.hidden)openForm(false)
    else if(inspector.classList.contains('child-wide')){inspector.classList.remove('child-wide');drawHeader()}
    else close(tabs.indexOf(selected))
  },{signal:lifecycle.signal})
  choose(initial||'new')
  return {choose,sync,retry,syncFiles(){if(active()&&selected==='changes')drawChanges()}}
}
