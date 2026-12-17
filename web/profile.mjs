import {effortLabels} from '../lib/context.mjs'

export const avatars = {
  iris: '暮光', cloud: '晴空', dusk: '落霞', jade: '青岚', peach: '晨曦', midnight: '星夜',
}

export function avatar(value) {
  if (typeof value === 'string' && /^data:image\/jpeg;base64,[a-z0-9+/]+=*$/i.test(value)) {
    return `<img class="profile-photo" src="${value}" alt="" draggable="false">`
  }
  const style = Object.hasOwn(avatars, value) ? value : 'iris'
  return `<span class="profile-photo profile-${style}" aria-hidden="true"></span>`
}

export function profileButton(s, icon, esc) {
  const name = esc(s.profileName || 'GLMCode')
  return `<button type="button" data-act="profileMenu" class="profile-button" aria-haspopup="menu" title="个人资料与设置" aria-label="${name}，个人资料与设置">
    ${avatar(s.profileAvatar)}<span dir="auto" class="cut">${name}</span>
  </button>
  ${s.profileCompanion?`<button type="button" class="profile-companion" data-act="children" title="打开子智能体" aria-label="打开子智能体">${badge('companion',32)}</button>`:''}`
}

const shapes={
  mini:'<rect x="3" y="3" width="17" height="17" rx="4"/><rect x="9" y="13" width="13" height="8" rx="4" fill="var(--bg)"/><path d="M7 7h.1M10.5 7h.1M14 7h.1" stroke-width="2"/>',
  companion:'<path d="M4 14C4 9 7.4 3 12 3s8 6 8 11-3 7-8 7-8-2-8-7Z"/><path d="M10 12v1m4-1v1" stroke-width="2.2"/>',
  user:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="3"/><path d="M6 18.5c1.7-5.3 10.3-5.3 12 0"/>',
  personalize:'<circle cx="12" cy="12" r="9"/><path d="M12.5 7.5 9 13h6l-3.5 4"/>',
  help:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="m6 5.3 3.2 3.8M18 5.3l-3.2 3.8M6 18.7l3.2-3.8M18 18.7l-3.2-3.8"/>',
  exit:'<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4m5-13 5 5-5 5m5-5H9"/>',
  bell:'<path d="M4 17c4-4-1-13 8-13s4 9 8 13ZM10 20c1 1 3 1 4 0"/>',
  usage:'<path d="M21 12a9 9 0 1 1-6-8M14 10l5-6"/><circle cx="12" cy="12" r="2.5"/>'
}
export function badge(name,size=16){
  return `<i class="ico" style="width:${size}px;height:${size}px" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" style="stroke-width:1.55">${shapes[name]}</svg></i>`
}

export const miniShortcut=()=>globalThis.glmMiniShortcut??'Alt+Win+P'
export function profileMenu(s,icon,esc,miniVisible=false) {
  const item=(act,key,glyph,text,suffix='')=>`<button type="button" data-act="${act}" data-val="${key}">${glyph}${text}<span>${suffix}</span></button>`
  return `<button class="account-card" type="button" data-act="profileHome">${avatar(s.profileAvatar)}
      <span class="cut">${esc(s.profileName||'GLMCode')}<small>${s.profileHandle?'@'+esc(s.profileHandle):'本地账户'}</small></span></button><hr>`+
    item('toggleMini','',badge('mini'),(miniVisible?'隐藏':'显示')+'迷你界面',esc(miniShortcut()))+
    item('settings','personalize',badge('personalize'),'个性化')+
    item('profileHome','',badge('user'),'个人资料')+
    item('settings','account',icon('settings',16),'设置','Ctrl+,')+'<hr>'+
    item('help','',badge('help'),'帮助',icon('next',15))+
    item('win','close',badge('exit'),'退出应用')
}

export function closeProfile(){
  const view=document.querySelector('#profile-home')
  if(!view)return false
  view.dispatchEvent(new Event('profileclose'))
  view.remove()
  return true
}

const number=n=>n.toLocaleString('zh-CN')
const compact=n=>n.toLocaleString('zh-CN',{notation:'compact',maximumFractionDigits:1})
const duration=ms=>{
  const hours=Math.floor(ms/3600000),minutes=Math.floor(ms/60000)%60
  if(hours)return hours+' 小时 '+minutes+' 分'
  if(minutes)return minutes+' 分 '+Math.floor(ms/1000%60)+' 秒'
  return ms===0?'0 秒':Math.max(.1,Math.round(ms/100)/10)+' 秒'
}
const weeks=52
export function heatmap(stats,mode='daily'){
  const date=d=>new Date(d*86400000)
  const label=d=>(date(d).getUTCMonth()+1)+'月'+date(d).getUTCDate()+'日'
  // The last cell is always today. Columns group seven consecutive local
  // calendar dates, without snapping the start to a particular weekday.
  const first=stats.today-weeks*7+1
  const cells=[],months=[]
  let sum=0
  if(mode==='sum'){
    for(const [day,n] of Object.entries(stats.days))if(Number(day)<first)sum+=n
  }
  for(let week=0;week<weeks;week++){
    const start=first+week*7,end=start+6
    const month=date(end).getUTCMonth()+1
    if(!week||month!==months.at(-1).month){
      // A short initial month would collide with the first full month.
      if(week&&week<3)months.pop()
      months.push({week,month})
    }
    let count=0
    for(let day=start;day<=end;day++){
      const n=stats.days[day]||0
      sum+=n
      count+=n
      if(mode!=='weekly')cells.push({date:label(day),count:mode==='sum'?sum:n})
    }
    if(mode==='weekly')cells.push({date:label(start)+' — '+label(end),count})
  }
  return {cells,months}
}

// Fixed bands keep old cells the same colour when the peak rolls off.
// Use one week and one month of daily usage for the two aggregate views.
export function activityLevels(cells,mode='daily'){
  const unit=100_000_000*(mode==='weekly'?7:mode==='sum'?30:1)
  return cells.map(({count})=>count<=0?0:count<unit?1:count<3*unit?2:count<10*unit?3:4)
}

export const activityTooltip=(date,count)=>date+'\n'+compact(count)+' 个 Token'

function activity(view,stats) {
  const q=s=>view.querySelector(s)
  const controls=[...view.querySelectorAll('[data-scale]')]
  const graph=q('.activity-grid'),tooltip=q('.activity-tip')
  function draw(mode){
    controls.forEach(btn=>btn.setAttribute('aria-pressed',String(mode===btn.dataset.scale)))
    const {cells,months}=heatmap(stats,mode)
    const levels=activityLevels(cells,mode)
    graph.classList.toggle('by-week',mode==='weekly')
    graph.innerHTML=cells.map(({date,count},i)=>{
      const level=levels[i]
      return `<span data-level="${level}" data-date="${date}" data-count="${count}" role="img" tabindex="${i===cells.length-1?0:-1}" aria-label="${date}，${number(count)} 个 Token"></span>`
    }).join('')
    q('.activity-months').innerHTML=months.map(({week,month})=>`<span style="left:min(${week*100/weeks}%,100% - 2.3em)">${month}月</span>`).join('')
    tooltip.hidden=true
  }
  controls.forEach(b=>b.onclick=()=>draw(b.dataset.scale))
  draw(controls.find(b=>b.getAttribute('aria-pressed')==='true')?.dataset.scale||'daily')
  function hover(e){
    if(e.target===graph)return
    const {date,count}=e.target.dataset
    tooltip.textContent=activityTooltip(date,Number(count))
    tooltip.hidden=false
    const r=e.target.getBoundingClientRect()
    const x=Math.min(innerWidth-tooltip.offsetWidth-8,Math.max(8,r.left+r.width/2-tooltip.offsetWidth/2))
    Object.assign(tooltip.style,{left:x+'px',top:Math.max(6,r.top-tooltip.offsetHeight-5)+'px'})
  }
  graph.onpointerover=graph.onfocusin=hover
  graph.onpointerout=graph.onfocusout=q('.profile-scroll').onscroll=()=>{tooltip.hidden=true}
  graph.onkeydown=event=>{
    const stride=graph.classList.contains('by-week')?1:7
    const offset={ArrowLeft:-stride,ArrowRight:stride,ArrowUp:-1,ArrowDown:1}[event.key]
    if(!offset)return
    event.preventDefault()
    const index=Array.prototype.indexOf.call(graph.children,event.target)
    const next=graph.children[index+offset]
    if(next){event.target.tabIndex=-1;next.tabIndex=0;next.focus()}
  }
}

function renderStats(view,data,icon,esc){
  const metrics=[
    [compact(data.total),'累计 Token 数'],[compact(data.peak),'Token 用量峰值'],[duration(data.longest),'最长任务用时'],
    [data.streak+' 天','最长连续天数'],[data.active+' 天','当前连续天数']
  ]
  view.querySelector('.profile-metrics').innerHTML=metrics.map(([value,label])=>`<div>${value}<span>${label}</span></div>`).join('')
  const tools=Object.entries(data.counts).sort((a,b)=>b[1]-a[1])
  const glyphs={'子智能体':'bot','图像生成':'picture','图像高清化':'wand','查看图像':'eye','识别文字':'file','联网搜索':'globe','读取文件':'file','写入文件':'save','搜索内容':'search','资料库':'db','检查语法':'check'}
  const badges=tools.slice(0,6).map(([name,n])=>`<span title="${esc(name)} · ${n} 次" aria-label="${esc(name)}，使用 ${n} 次">${icon(glyphs[name]||'code',27)}</span>`)
  view.querySelector('.profile-tools').innerHTML=badges.join('')||'<small>使用绘图、搜索等工具后会显示在此处。</small>'
  const sorted=Object.entries(data.efforts).sort((a,b)=>b[1]-a[1])
  const total=sorted.reduce((n,[,v])=>n+v,0)
  const pct=(v,count=total)=>Math.round(100*v/count)+'%'
  const insights=[
    ['快速模式',data.turns?'占运行次数的 '+pct(data.fastTurns||0,data.turns):'暂无记录'],
    ['最常用的推理强度',total?effortLabels[sorted[0][0]]+' · '+pct(sorted[0][1]):'暂无记录'],
    ['已使用的工具种类',tools.length],['工具调用总次数',tools.reduce((n,[,v])=>n+v,0)]
  ]
  view.querySelector('.profile-insights').innerHTML=insights.map(([key,value])=>`<div><span>${key}</span>${value}</div>`).join('')
  activity(view,data)
}

export async function openProfile({state,api,icon,esc,toast,closeGallery}){
  closeGallery()
  closeProfile()
  if(innerWidth<=800)document.body.classList.add('collapsed')
  const view=document.createElement('section')
  view.id='profile-home'
  view.setAttribute('aria-label','个人资料')
  document.querySelector('main').append(view)
  view.innerHTML=`<div class="profile-top"><div class="profile-query">${icon('search',16)}
      <input type="search" autocomplete="off" placeholder="搜索用户" aria-label="搜索本地用户"><div class="profile-matches" hidden></div>
    </div><div class="spacer"></div>
    <button type="button" data-act="settings" data-val="profile">${icon('edit',17)}编辑</button>
    <button type="button" class="profile-private">${icon('lock',15)}私有</button>
    <button type="button" class="profile-share" title="复制姓名、用户名和精选站点">${icon('upload',17)}分享</button></div>
    <div class="profile-scroll"><div class="profile-body">
      <div class="profile-about"></div>
      <div class="profile-metrics" title="优先采用模型返回的 Token 用量，缺失时按问答估算。已删除对话的统计仍保留，峰值按单日统计。">正在读取本地记录…</div>
      <h3>精选作品</h3><div class="profile-feature"></div>
      <div class="profile-chart-title"><h3>Token 活动</h3><div>
        <button type="button" data-scale="daily">每天</button><button type="button" data-scale="weekly">每周</button><button type="button" data-scale="sum">累计总量</button></div></div>
      <div class="activity-grid" aria-label="截至今天最近 364 天的 Token 活动，使用方向键浏览"></div>
      <div class="activity-months"></div><div class="activity-tip" role="tooltip" hidden></div>
      <h3>热门工具</h3><div class="profile-tools"></div>
      <h3>洞察</h3><div class="profile-insights"></div>
      <small>Token 数优先采用模型返回的用量，缺失时按问答估算。临时聊天不计入统计，推理强度仅统计已记录档位的回复。</small>
    </div></div>`
  const q=s=>view.querySelector(s)
  const identity=()=>{
    const s=state.settings
    return {name:s.profileName||'GLMCode',handle:'@'+(s.profileHandle||'local'),photo:avatar(s.profileAvatar),site:s.profileSite}
  }
  function update(){
    const {name,handle,photo,site}=identity()
    q('.profile-about').innerHTML=`${photo}<h2 dir="auto">${esc(name)}</h2><span>${esc(handle)}</span>`
    q('.profile-feature').innerHTML=`<div class="profile-site-symbol">${icon('globe',22)}<b>WWW</b></div>
        <span>${esc(site||'在你的个人资料中展示站点')}</span>
        <button type="button" data-act="settings" data-val="profile">${site?'编辑站点':'添加站点'}</button>`
    if(site){
      const copy=document.createElement('button')
      copy.textContent='复制网址'
      copy.onclick=()=>share(site,'网址')
      q('.profile-feature').append(copy)
    }
  }
  view.addEventListener('profilechange',update)
  update()
  const search=q('input'),results=q('.profile-matches')
  search.oninput=search.onfocus=()=>{
    const {name,handle,photo}=identity()
    const query=search.value.toLowerCase().trim()
    results.hidden=!query
    results.innerHTML=(name+' '+handle).toLowerCase().includes(query)?
      `<button type="button">${photo}<span class="cut">${esc(name)} · ${esc(handle)}</span></button>`:'没有匹配的本地用户'
  }
  search.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing)results.querySelector('button')?.click()
    if(e.key==='Escape'&&search.value){e.stopPropagation();search.value='';results.hidden=true}
  }
  q('.profile-query').onfocusout=e=>{if(!e.currentTarget.contains(e.relatedTarget))results.hidden=true}
  results.onclick=()=>{results.hidden=true;search.value='';q('.profile-scroll').scrollTop=0}
  q('.profile-private').onclick=()=>toast('个人资料仅保存在本机。分享会复制昵称、用户名与精选站点。')
  async function share(text,label){
    try{await navigator.clipboard.writeText(text);toast('已复制'+label)}
    catch{toast('无法访问剪贴板')}
  }
  q('.profile-share').onclick=()=>{
    const {name,handle,site}=identity()
    return share([name+' '+handle,site].filter(Boolean).join('\n'),'个人资料')
  }
  const lifetime=new AbortController()
  const {signal}=lifetime
  let timer,loadedDay,loading=false,revision=0,rendered=-1
  function dispose(){
    clearTimeout(timer)
    lifetime.abort()
  }
  async function refresh(){
    if(!view.isConnected||signal.aborted)return dispose()
    clearTimeout(timer)
    const now=new Date(),day=now.toDateString()
    const midnight=new Date(now.getFullYear(),now.getMonth(),now.getDate()+1)
    // Recheck after sleep without rereading the database on every focus.
    timer=setTimeout(refresh,Math.min(60000,midnight-now+50))
    if(loading||loadedDay===day&&rendered===revision)return
    const requested=revision
    loading=true
    try{
      const data=await api('profileStats',{},signal)
      if(signal.aborted||!view.isConnected||requested!==revision)return
      renderStats(view,data,icon,esc)
      loadedDay=day
      rendered=requested
    }catch(e){
      if(!signal.aborted&&!loadedDay)q('.profile-metrics').textContent=e.message
    }finally{
      loading=false
      if(!signal.aborted&&(requested!==revision||day!==new Date().toDateString()))void refresh()
    }
  }
  view.addEventListener('profileclose',dispose,{once:true})
  view.addEventListener('profileactivity',()=>{revision++;void refresh()},{signal})
  window.addEventListener('focus',refresh,{signal})
  window.addEventListener('pageshow',refresh,{signal})
  document.addEventListener('visibilitychange',refresh,{signal})
  await refresh()
}

// Decode locally, center-crop and re-encode without retaining the source file or metadata.
export async function avatarFromFile(file) {
  if (!/^image\/(?:jpeg|png|webp|avif|gif|bmp)$/i.test(file.type)) throw Error('请选择 JPG、PNG 或 WebP 等图片。')
  const image = await createImageBitmap(file).catch(() => { throw Error('无法读取这张图片，请换一张试试。') })
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d', { alpha: false })
    ctx.imageSmoothingQuality = 'high'
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 256, 256)
    const size = Math.min(image.width, image.height)
    ctx.drawImage(image, (image.width - size) / 2, (image.height - size) / 2, size, size, 0, 0, 256, 256)
    const result = canvas.toDataURL('image/jpeg', .88)
    if (!result.startsWith('data:image/jpeg;base64,') || result.length > 140000) throw Error('图片处理失败，请换一张试试。')
    return result
  } finally {
    image.close()
  }
}
