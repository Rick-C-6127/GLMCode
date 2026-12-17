const launchers=[
  ['notepad','记事本','notebook'],
  ['calculator','计算器','calculator'],
  ['paint','画图','paint']
]
const calculator='<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" aria-hidden="true"><rect x="3.5" y="1.5" width="13" height="17" rx="2.7"/><path d="M6.5 5.5h7M7 9.2h.1m2.9 0h.1m2.9 0h.1M7 12h.1m2.9 0h.1m2.9 0h.1M7 14.9h.1m2.9 0h.1m2.9 0h.1"/></svg>'
const paint='<svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.3 10.4c2.8-3.4 6.1-6.3 9.4-8.6a1 1 0 0 1 1.5 1.5 51 51 0 0 1-8.6 9.4M8.7 11.3a3 3 0 0 1-.1 4.3c-1.5 1.5-4.4 2-7 2.3 1.1-1 1.5-2.1 1.8-3.6.3-1.4.7-2.3 1.1-2.9a3 3 0 0 1 4.2-.1Z"/></svg>'
const actions={click:'点击',set_text:'设置文本',select:'选择',toggle:'切换开关',scroll_down:'向下滚动',scroll_up:'向上滚动',expand:'展开',collapse:'收起',highlight:'指示'}
const modes={act:'代操作',guide:'指路',observe:'只看',preview:'预演'}
const prefix=/^[\/@](?:freefall|skydive|computer|电脑)(?=$|\s|[，,:：]|\p{Script=Han})/iu
const natural=/^(?:请你?|帮我|麻烦|使用|启动|让你|来|用一下|用|打开|通过|在|操作|\s)*(?:(?:电脑操作|操作电脑|控制电脑|Freefall|Skydive)(?![a-z]|是什么|怎么用)|(?:记事本|计算器|画图程序)(?:\s|[，,。:：]|中|里|上|并|然后|输入|写入|点击|打开|$)|(?:操作|控制|查看|看看|观察|指示|预演)(?:一下)?(?:这个|当前|我的)?(?:窗口|桌面|浏览器|电脑))/i
export function desktopCommand(text){
  const start=text.trimStart().slice(0,100)
  return prefix.test(start)||natural.test(start)
}
export const emptyCommand=text=>prefix.test(text.trim())&&!text.trim().replace(prefix,'').replace(/^[，,:：]\s*/,'').trim()
export function initialWindowMode(text,permission){
  const task=(text||'').trimStart().replace(prefix,'').slice(0,48)
  if(/预演|模拟操作|演示步骤/.test(task))return 'preview'
  if(/指路|指示|指出|高亮|教我|带我找到/.test(task))return 'guide'
  if(permission==='read'||/查看|看看|观察|只看|不要操作/.test(task))return 'observe'
  return 'act'
}
export const windowLabel=target=>modes[target.options.mode]+' · '+(target.title||target.app)
export function bindWindow(body,target){
  if(!target?.id||!target.options||target.options.model!==body.model||target.permission!==body.permission)
    throw Error('模型或权限已更改，请重新选择窗口。')
  const {mode,model,share,vision}=target.options
  if(body.mode!=='code'||!['read','ask','auto','write'].includes(body.permission)||!Object.hasOwn(modes,mode)||body.permission==='read'&&mode==='act')
    throw Error('当前权限不允许这项电脑操作，请重新选择。')
  if(target.remote&&share!==true)throw Error('请先确认本轮的窗口共享范围。')
  if(body.files?.length||body.imageGeneration||body.imageEdit)throw Error('请单独发送电脑操作指令，先移除附件。')
  body.computerWindow=target.id
  body.computerOptions={model,mode,share:target.remote===true&&share===true,vision:vision===true}
  body.web=false
}
export function validFrame(frame){
  return Number.isInteger(frame?.step)&&frame.step>0&&Number.isInteger(frame.width)&&frame.width>0&&Number.isInteger(frame.height)&&frame.height>0&&
    typeof frame.url==='string'&&frame.url.startsWith('data:image/jpeg;base64,')
}
const types={Button:'按钮',Edit:'输入框',Document:'文档',CheckBox:'复选框',RadioButton:'单选按钮',ListItem:'列表项',ComboBox:'下拉框',MenuItem:'菜单项',TabItem:'标签页',ScrollBar:'滚动条',Pane:'面板',List:'列表',Window:'窗口',Hyperlink:'链接',TreeItem:'树形列表项'}

// Use native modal focus isolation. Never let an untrusted window title or
// control label create markup, and never treat closing the dialog as consent.
export function createComputer({api,icon,esc,toast}){
  let pending
  function dismiss(){
    pending?.abort()
    pending=null
  }
  function show(title,body,cancelLabel,confirmLabel,signal){
    const dialog=document.createElement('dialog')
    dialog.className='computer-dialog'
    dialog.setAttribute('aria-label',title)
    dialog.innerHTML=`<header>${icon('monitor',20)}<h2>${esc(title)}</h2>
      <button type="button" data-dismiss title="关闭" aria-label="关闭">${icon('x',16)}</button></header>
      <div class="computer-body">${body}</div>
      <footer><button type="button" data-dismiss autofocus>${cancelLabel}</button>
        <button type="button" data-confirm>${confirmLabel}</button></footer>`
    const find=s=>dialog.querySelector(s)
    const confirm=find('[data-confirm]')
    const cancel=()=>dialog.close('cancel')
    const abort=()=>dialog.close('abort')
    const closed=new Promise(resolve=>{
      dialog.onclose=()=>{
        signal?.removeEventListener('abort',abort)
        const notice=dialog.querySelector('#toast')
        if(notice)document.body.appendChild(notice)
        dialog.remove()
        resolve(dialog.returnValue==='allow'&&!signal?.aborted)
      }
    })
    for(const b of dialog.querySelectorAll('[data-dismiss]'))b.onclick=cancel
    confirm.onclick=()=>dialog.close('allow')
    dialog.addEventListener('keydown',e=>e.stopPropagation())
    dialog.addEventListener('click',e=>e.stopPropagation())
    document.body.append(dialog)
    dialog.showModal()
    if(signal?.aborted)abort()
    else signal?.addEventListener('abort',abort,{once:true})
    return {dialog,find,confirm,closed}
  }

  async function choose({model,modelLabel,permission,signal,voice=false,prompt}={}){
    if(signal?.aborted)return null
    if(!['read','ask','auto','write'].includes(permission))throw Error('请先在 Codex 中开启读取权限。')
    const descriptions={
      act:permission==='ask'?'在后台操作所选窗口，每一步都要你确认。':'在后台操作所选窗口，按权限执行，敏感操作会请你确认。',
      guide:'在窗口中高亮指示目标控件，由你亲自操作。',
      observe:'只查看所选窗口，说明当前内容或回答问题。',
      preview:'说明下一步会操作哪个控件，保留窗口原状。'
    }
    const {dialog,find,confirm,closed}=show('电脑操作',`
      <div class="computer-modes" role="group" aria-label="操作方式">${Object.entries(modes).map(([key,name])=>
        `<button type="button" data-mode="${key}" ${key==='act'&&permission==='read'?'disabled title="只读权限下不可用"':''}>${name}</button>`
      ).join('')}</div>
      <p class="computer-note"></p>
      <div class="computer-filter">
        <label>${icon('search',16)}<input type="search" placeholder="搜索窗口或应用" aria-label="搜索窗口或应用" autocomplete="off"></label>
        <button type="button" data-refresh title="刷新窗口列表" aria-label="刷新窗口列表">${icon('refresh',16)}</button>
      </div>
      <div class="computer-windows" role="group" aria-label="可选窗口"></div>
      <div class="computer-launch" ${permission==='read'?'hidden':''}>${launchers.map(([key,name,symbol])=>
        `<button type="button" data-launch="${key}" title="打开${name}">${symbol==='calculator'?calculator:symbol==='paint'?paint:icon(symbol,17)}打开${name}</button>`
      ).join('')}</div>
      <div class="computer-options">
        <div class="computer-model">${icon('bot',16)}<bdi class="cut">${esc(modelLabel||'当前模型')}</bdi><small role="status" data-source></small></div>
        <div class="computer-inputs">
          <label><input type="checkbox" data-vision disabled>查看单窗画面</label>
          <label><input type="checkbox" data-voice ${voice?'checked':''}>语音指挥</label>
        </div>
        <p data-voice-note hidden>说「停止操作」可中止任务，说「停止监听」可关闭麦克风。</p>
        <label class="computer-consent" hidden><input type="checkbox" data-share disabled><span></span></label>
      </div>`,'取消','仅允许本轮',signal)
    dialog.classList.add('computer-picker')
    find('footer').insertAdjacentHTML('afterbegin','<small>连按两次 <kbd>Esc</kbd> 停止</small>')
    const list=find('.computer-windows'),note=find('.computer-note'),query=find('input')
    const refresh=find('[data-refresh]')
    const launchButtons=dialog.querySelectorAll('[data-launch]')
    const sharing=find('[data-share]'),vision=find('[data-vision]'),speak=find('[data-voice]')
    const modeButtons=dialog.querySelectorAll('[data-mode]')
    let windows=[],selected,caps,mode=initialWindowMode(prompt,permission)
    confirm.disabled=true
    function update(){
      for(const b of modeButtons)b.setAttribute('aria-pressed',String(mode===b.dataset.mode))
      note.textContent=descriptions[mode]
      sharing.disabled=!selected||!caps?.remote
      find('.computer-consent').hidden=!caps?.remote
      find('.computer-consent span').textContent='允许本轮将窗口标题、控件文字'+(vision.checked?'和画面':'')+'发送到此 API'
      find('[data-voice-note]').hidden=!speak.checked
      confirm.disabled=!selected||!caps?.platform||caps.remote&&!sharing.checked
    }
    // Bind the grant to this window, mode and data scope only.
    function resetGrant(){sharing.checked=false;update()}
    for(const button of modeButtons)button.onclick=()=>{mode=button.dataset.mode;resetGrant()}
    vision.onchange=resetGrant
    speak.onchange=sharing.onchange=update
    function select(win){
      selected=win
      for(const button of list.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button===selected?.button))
      resetGrant()
    }
    function filter(){
      const text=query.value.trim().toLowerCase()
      const matches=windows.filter(w=>(w.title+' '+w.app).toLowerCase().includes(text))
      list.replaceChildren()
      select(null)
      if(!matches.length){
        list.innerHTML='<p>'+(text?'未找到匹配的窗口':'没有可操作的窗口。请打开目标应用后刷新。')+'</p>'
        return
      }
      for(const data of matches){
        const button=document.createElement('button')
        button.type='button'
        button.title=data.title+' · '+data.app
        button.setAttribute('aria-pressed','false')
        button.innerHTML=icon('monitor',17)+'<span><bdi class="cut">'+esc(data.title)+'</bdi><small class="cut">'+esc(data.app)+'</small></span>'+icon('check',16)
        button.onclick=()=>select({data,button})
        list.append(button)
      }
    }
    async function load(app){
      if(!dialog.open||refresh.disabled)return
      select(null)
      windows=[]
      query.value=''
      query.disabled=refresh.disabled=true
      for(const b of launchButtons)b.disabled=true
      list.setAttribute('aria-busy','true')
      list.innerHTML='<p role="status">'+(app?'正在打开应用…':'正在查找可操作的窗口…')+'</p>'
      try{
        if(!caps){
          const result=await api('computerCapabilities',{model},signal)
          if(!dialog.open)return
          if(result?.error||typeof result?.remote!=='boolean')throw Error(result?.error||'无法核实当前模型，请刷新后重试。')
          if(result.platform!==true)throw Error('电脑操作需要 Windows 桌面环境。')
          caps=result
          vision.disabled=caps.vision!==true
          vision.parentElement.title=caps.vision?'只截取所选窗口的画面':'当前模型不支持图片输入'
          find('[data-source]').textContent=(caps.remote?'API':'本机')+(caps.vision?'':' · 仅控件文字')
          update()
        }
        const result=await (app?api('computerLaunch',{app},signal):api('computerWindows',{},signal))
        if(!dialog.open)return
        if(result?.error)throw Error(result.error)
        windows=(result?.windows||[]).filter(w=>w?.id).map(w=>({id:w.id,title:String(w.title||'未命名窗口'),app:String(w.app||'应用')}))
        filter()
        if(app&&windows.length===1)list.querySelector('button')?.click()
      }catch(error){
        if(dialog.open)list.innerHTML='<p role="alert">'+esc(error.message||'无法读取窗口，请刷新后重试。')+'</p>'
      }finally{
        list.removeAttribute('aria-busy')
        query.disabled=refresh.disabled=false
        for(const b of launchButtons)b.disabled=false
      }
    }
    refresh.onclick=()=>load()
    query.oninput=filter
    for(const b of launchButtons)b.onclick=()=>load(b.dataset.launch)
    void load()
    if(!await closed||!selected||confirm.disabled)return null
    return {...selected.data,voice:speak.checked,permission,remote:caps.remote,
      options:{model,mode,share:caps.remote&&sharing.checked,vision:caps.vision===true&&vision.checked}}
  }

  // This transient preview belongs to the running turn, never to message.viewed.
  function render(draft,job){
    if(!job?.computer)return
    let strip=draft.querySelector('.computer-live')
    if(!strip){
      strip=document.createElement('div')
      strip.className='computer-live'
      strip.innerHTML=`<div>${icon('monitor',16)}${modes[job.computer.mode]}<small>连按两次 Esc 停止</small></div>`
      draft.querySelector('.liveViews').before(strip)
    }
    const frame=job.computerFrame
    if(!frame||strip.frame===frame)return
    strip.frame=frame
    if(!strip.querySelector('img'))strip.insertAdjacentHTML('beforeend','<div class="viewed"><button type="button" data-act="viewed" title="放大查看当前窗口"><img></button></div>')
    const image=strip.querySelector('img')
    image.alt='窗口预览 · 第 '+frame.step+' 步 · '+frame.width+' × '+frame.height
    image.src=frame.url
  }

  async function approval(event,signal){
    if(signal?.aborted)return
    const {id,action,step,window:win,control,text}=event
    if(!Object.hasOwn(actions,action)||!control?.id||!win?.id||action==='set_text'&&typeof text!=='string'){
      await api('computerDecision',{id,allow:false},signal)
      toast('无法核实操作内容，已拒绝本次请求。')
      return
    }
    const type=String(control.type||'').replace(/^ControlType\./,'')
    const target=Object.hasOwn(types,type)?types[type]:'控件'
    const title=({click:'允许点击此控件吗？',set_text:'允许修改文本吗？',select:'允许选择此项吗？',toggle:'允许切换此开关吗？'})[action]||'允许'+actions[action]+'吗？'
    const item=(key,value)=>'<div><dt>'+key+'</dt><dd><bdi>'+esc(value)+'</bdi></dd></div>'
    const changing=action==='set_text'
    const preview=changing?`<div class="computer-preview"><strong>${text.length?'将替换为以下文本':'将清空控件中的文本'}</strong>
      ${text.length?'<pre tabindex="0" aria-label="将要输入的完整文本"></pre>':''}</div>`:''
    dismiss()
    const controller=pending=new AbortController()
    const until=AbortSignal.any([controller.signal,AbortSignal.timeout(120000),...(signal?[signal]:[])])
    const {dialog,find,closed}=show(title,`
      <p>${Number.isInteger(step)&&step>0?'第 '+step+' 步 · ':''}请核对目标窗口和本次操作。</p>
      <dl class="computer-details">
        ${item('应用',win.app)}${item('窗口',win.title)}${item('操作',actions[action])}
        ${item(target,control.title||'未命名'+target)}
      </dl>${preview}`,'拒绝','允许这一步',until)
    find('footer [data-dismiss]').dataset.voiceReject=''
    if(document.querySelector('#skydive-voice[open]')){
      const hint=document.createElement('p')
      hint.textContent='按 Alt + Y 允许这一步，按 Esc 或说「拒绝这一步」取消。说「停止操作」可中止整个任务。'
      find('.computer-body').append(hint)
      dialog.addEventListener('keydown',e=>{
        if(e.altKey&&e.code==='KeyY'&&!e.repeat&&!e.isComposing){e.preventDefault();find('[data-confirm]').click()}
      })
    }
    // Keep whitespace, line breaks and markup literal, including trailing newlines.
    if(changing&&text.length)find('pre').textContent=text
    const allow=await closed
    if(controller===pending)pending=null
    if(until.aborted)return
    const result=await api('computerDecision',{id,allow},signal)
    if(result===false)toast('本次操作已结束或过期。')
  }

  return {choose,approval,dismiss,render}
}
