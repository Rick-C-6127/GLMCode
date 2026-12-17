const entries=[
  ['images','图像','picture','upscale'],['sites','站点'],['tasks','定时任务'],['health','健康'],['finance','财务'],
  ['archives','已归档的聊天','archive','archives'],['memory','记忆与资料','brain','settings'],
  ['models','本地模型','db','settings'],['sampling','生成参数','sliders','settings']
]
const badge='<path d="M8 3.8Q12-.1 16 3.8Q21 4 20.2 9Q24 12 20.2 16Q20 21 15 20.2Q12 24 8 20.2Q3 20 3.8 15Q0 12 3.8 8Q4 3 8 3.8Z"/>'
const paths={
  sites:'<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/>',
  tasks:'<rect x="3.5" y="4.5" width="17" height="16" rx="4"/><path d="M8.5 2.5v4m7-4v4M9 13.5l2.2 2.4 4.2-5"/>',
  health:badge+'<path d="M12 16.9c-2-1.5-5-3.2-5-6a2.8 2.8 0 0 1 5-1.7 2.8 2.8 0 0 1 5 1.7c0 2.8-3 4.5-5 6Z"/>',
  finance:badge+'<path d="M12 6v1.5m0 9V18m3-8.6c-.5-2.8-6.2-2.2-6 .3.2 2.8 6 1.6 6 4.6 0 2.5-5.4 3-6 .2"/>',
  customize:'<path d="M4 7h7m6 0h3M4 17h3m6 0h7"/><circle cx="14" cy="7" r="3"/><circle cx="10" cy="17" r="3"/>'
}

export function createExtras({api,state,icon,esc,btn,menu,popup,closeMenu,toast,modal,renderSide,viewProfile}){
  const sheet=document.querySelector('#sheet')
  const pinned=()=>state.extras?.pins??['images']
  const glyph=([key,,name])=>name?icon(name,16):`<i class="ico extra-glyph" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${paths[key]}</svg></i>`
  function entry(row,cls){
    const [key,label,,act]=row,html=glyph(row)+label
    if(act)return btn(act,label,html,cls,act==='settings'?key:'')
    return `<button type="button" class="${cls}" data-extra="${key}" aria-label="${label}">${html}</button>`
  }
  function open(owner){
    const rows=entries.slice(0,5).filter(([key])=>!pinned().includes(key))
    const body=rows.map(row=>entry(row,'choice')).join('')+(rows.length?'<hr>':'')+entry(['customize','自定义边栏'],'choice')
    menu(owner,body,'extras-menu')
    const rect=owner.getBoundingClientRect()
    popup.style.left=Math.max(5,Math.min(rect.right+4,innerWidth-6-popup.offsetWidth))+'px'
    popup.style.top=Math.max(5,Math.min(rect.top-6,innerHeight-6-popup.offsetHeight))+'px'
    if(owner.matches(':focus-visible'))popup.querySelector('button')?.focus({preventScroll:true})
    const observe=new MutationObserver(()=>{
      if(!popup.hidden&&popup.classList.contains('extras-menu'))return
      owner.setAttribute('aria-expanded','false')
      observe.disconnect()
    })
    observe.observe(popup,{attributes:true,attributeFilter:['class','hidden']})
  }
  function pins(){
    arm()
    return entries.filter(([key])=>pinned().includes(key)).map(row=>entry(row,'navitem')).join('')
  }
  // The service uses a fresh localhost port each launch. Settings and reminder
  // claims live in SQLite, not origin-bound browser storage.
  const channel=typeof BroadcastChannel==='function'?new BroadcastChannel('glmcode-extras'):null
  let timer,checking=false
  if(channel)channel.onmessage=()=>update().catch(error=>toast(error.message))
  async function update(action,values={}){
    const {due=[],...data}=await api('extras',{action,...values})
    if(data.revision>=(state.extras?.revision||0)){
      const changed=pinned().join(',')!==data.pins.join(',')
      state.extras=data
      if(changed)renderSide()
      arm()
      listTasks()
      for(const box of sheet.querySelectorAll('.extra-options input'))box.checked=pinned().includes(box.value)
    }
    if(action&&(action!=='due'||due.length))channel?.postMessage(data.revision)
    if(due.length)notify(due)
  }
  function arm(){
    clearTimeout(timer)
    if(checking)return
    const next=state.extras?.reminders.find(item=>!item.delivered)
    if(next)timer=setTimeout(check,Math.max(0,Math.min(2e9,next.at-Date.now())))
  }
  async function check(){
    if(checking)return
    checking=true
    try{
      await update('due')
      checking=false
      arm()
    }catch{
      checking=false
      timer=setTimeout(check,30000)
    }
  }
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)arm()})
  function notify(items){
    let box=document.querySelector('#extra-notice')
    if(!box){
      box=document.createElement('section')
      box.id='extra-notice'
      box.setAttribute('role','alert')
      box.innerHTML=`<div class="row">${glyph(entries[2])}定时提醒<span class="spacer"></span><button type="button" class="ib" aria-label="关闭提醒">${icon('x',15)}</button></div>`
      box.querySelector('button').onclick=()=>box.remove()
      document.body.append(box)
    }
    for(const item of items){
      const row=document.createElement('div')
      row.textContent=item.title
      box.append(row)
    }
    if(document.querySelector('dialog[open]'))toast('定时提醒 · '+items[0].title)
  }
  function listTasks(){
    const list=sheet.querySelector('.extra-reminders')
    if(!list)return
    const rows=state.extras?.reminders||[]
    const date=at=>new Date(at).toLocaleString('zh-CN',{year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})
    list.innerHTML=[...rows].sort((a,b)=>Number(!!a.delivered)-Number(!!b.delivered)).map(item=>
      `<div class="row">${item.delivered?icon('check',16):icon('clock',16)}
        <div><strong>${esc(item.title)}</strong><small>${item.delivered?'已提醒 · ':''}${date(item.at)}</small></div>
        <button type="button" class="ib" data-extra="remove" data-id="${esc(item.id)}" aria-label="删除提醒">${icon('trash',16)}</button></div>`
    ).join('')||'<p>暂无定时提醒</p>'
  }
  function tasks(){
    modal('定时任务',`<form class="extra-task" autocomplete="off">
      <label>提醒内容<input name="subject" maxlength="120" placeholder="例如，查看项目进度" required></label>
      <div class="row"><label>提醒时间<input type="datetime-local" name="at" required></label>
        <button type="submit" class="primary">添加提醒</button></div></form>
      <p>应用运行时在本机提醒。关机或退出期间错过的提醒会在下次启动时显示。</p>
      <div class="extra-reminders"></div>`)
    const form=sheet.querySelector('.extra-task')
    const defaults=()=>{
      const at=new Date(Date.now()+3600000)
      form.elements.at.value=new Date(at.getTime()-at.getTimezoneOffset()*60000).toISOString().slice(0,16)
    }
    defaults()
    form.onsubmit=async e=>{
      e.preventDefault()
      const submit=form.querySelector('button')
      if(submit.disabled)return
      submit.disabled=true
      try{
        await update('add',{title:form.elements.subject.value,at:new Date(form.elements.at.value).getTime()})
        form.reset()
        defaults()
        form.elements.subject.focus()
      }catch(error){toast(error.message)}
      finally{submit.disabled=false}
    }
    listTasks()
  }
  function calculator(key){
    const sleep=key==='health'
    const labels=sleep?['入睡时间','起床时间']:['本月收入','固定支出','其他支出']
    const attributes=sleep?'type="time"':'type="number" min="0" max="99999999999" step="0.01" placeholder="0.00"'
    modal(sleep?'健康 · 睡眠记录':'财务 · 本月收支',`<form class="extra-calculator" autocomplete="off">
      <div>${labels.map(label=>`<label>${label}<input ${attributes} required></label>`).join('')}</div>
      <output aria-live="polite"></output>
      <div class="row"><p>仅在本机计算，关闭后清空。</p><span class="spacer"></span>
        <button type="submit" disabled class="primary">复制记录</button></div></form>`)
    const form=sheet.querySelector('.extra-calculator')
    const inputs=[...form.querySelectorAll('input')],output=form.querySelector('output'),copy=form.querySelector('button')
    const money=cents=>(cents/100).toLocaleString('zh-CN',{style:'currency',currency:'CNY'})
    let record=''
    form.oninput=()=>{
      const [a,b,c]=inputs.map(input=>input.valueAsNumber)
      let value=''
      if(sleep&&Number.isFinite(a)&&Number.isFinite(b)&&a!==b){
        const minutes=((b-a)/60000+1440)%1440
        value=`睡眠时长约 ${Math.floor(minutes/60)} 小时 ${minutes%60} 分钟`
      }else if(!sleep&&inputs.every(input=>input.validity.valid)){
        const spend=Math.round(b*100)+Math.round(c*100)
        value=`本月支出 ${money(spend)}，结余 ${money(Math.round(a*100)-spend)}`
      }
      record=labels.map((label,i)=>label+' '+inputs[i].value).concat(value).join('\n')
      output.textContent=value||(sleep?'请填写不同的入睡和起床时间':'请填写三项金额，单位为元')
      copy.disabled=!value
    }
    form.oninput()
    form.onsubmit=async e=>{
      e.preventDefault()
      if(copy.disabled)return
      try{await navigator.clipboard.writeText(record);toast('已复制记录')}
      catch{toast('无法访问剪贴板')}
    }
    sheet.addEventListener('close',()=>{form.reset();form.remove()},{once:true})
  }
  function customize(){
    modal('自定义边栏',`<div class="extra-options">${entries.map(row=>`<label>${glyph(row)}${row[1]}<input type="checkbox" role="switch" aria-label="${row[1]}" value="${row[0]}" ${pinned().includes(row[0])?'checked':''}></label>`).join('')}</div>
      <div class="row"><button class="secondary" type="button" data-extra="restore">恢复默认</button><span class="spacer"></span>${btn('close','完成','完成','primary')}</div>`)
    sheet.querySelector('.extra-options').onchange=async e=>{
      const box=e.target
      box.disabled=true
      try{await update('pin',{key:box.value,pinned:box.checked})}
      catch(error){box.checked=!box.checked;toast(error.message)}
      finally{box.disabled=false}
    }
  }
  async function activate(el){
    closeMenu()
    const key=el.dataset.extra
    if(key==='customize')return customize()
    if(key==='restore'){await update('restore');return customize()}
    if(key==='remove')return update('remove',{id:el.dataset.id})
    if(key==='sites'){
      await viewProfile()
      document.querySelector('#profile-home .profile-feature')?.scrollIntoView({block:'center'})
      return
    }
    if(key==='tasks')return tasks()
    if(key==='health'||key==='finance')return calculator(key)
  }
  document.addEventListener('click',e=>{
    const el=e.target.closest('[data-extra]')
    if(el)activate(el).catch(error=>toast(error.message))
  })
  popup.addEventListener('keydown',e=>{
    if(!popup.classList.contains('extras-menu')||!['ArrowDown','ArrowUp'].includes(e.key))return
    const list=[...popup.querySelectorAll('button')]
    e.preventDefault()
    list[(list.indexOf(document.activeElement)+(e.key==='ArrowUp'?-1:1)+list.length)%list.length].focus()
  })
  return {pins,open}
}
