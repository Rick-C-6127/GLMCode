import { PROVIDERS } from '/lib/providers.mjs'
import { PRESETS } from '/lib/presets.mjs'
import { effortLabels, maxLocalContext } from '/lib/context.mjs'
import { avatars, avatar, avatarFromFile, badge, miniShortcut } from './profile.mjs'
import { playNotice } from './notify.mjs'
import { dictate } from './dictation.mjs'
import {readVoice,stopSpeech} from './voice.mjs'
import { apiModels, apiOptions, defaultAlias, effectivePower, powerIssue, showPowerIssue } from './api-models.mjs'

const tabs = {
  account: ['user','账户','查看你的账户详情'],
  usage: ['usage','使用情况','查看此设备上的活动与用量'],
  privacy: ['shield','权限与数据','工作区权限、网络与本地数据'],
  general: ['settings', '常规'],
  appearance: ['sun','外观'],
  notifications: ['bell','通知'],
  speech: ['mic','语音'],
  personalize: ['personalize','个性化'],
  companion: ['companion','迷你界面和智能伙伴'],
  shortcuts: ['cmd','键盘快捷键'],
  memory: ['brain', '记忆与资料'],
  models: ['db', '本地模型'],
  drawing: ['picture', '图像生成'],
  api: ['link', 'API 接入'],
  children: ['bot','子智能体','设置主模型可以委派的助手'],
  sampling: ['sliders', '生成参数'],
  prompt: ['notebook', '系统提示词'],
  legal: ['file','声明与许可','软件使用说明、开源许可和项目来源'],
}
const groups = {
  账户:['account','usage','privacy','legal'],
  应用:['general','appearance','notifications','speech','personalize','companion','shortcuts'],
  数据与隐私:['memory'],
  模型与工具:['models','drawing','api','children','sampling','prompt'],
}
const ages=['','未满 18 岁','18 至 24 岁','25 至 34 岁','35 至 44 岁','45 岁及以上']
const keywords={
  account:'姓名 昵称 头像 用户名 电子邮箱 年龄',usage:'Token 热图 连续 活动 用量 历史',
  personalize:'昵称 系统提示词 记忆 生成参数',
  general:'默认模式 默认模型 保真 推理强度 快速模式 无需思考',appearance:'主题 深色 浅色',notifications:'提示音 声音',
  speech:'听写 麦克风 朗读 音色 语音合成 权重 语音指挥 Freefall Skydive',companion:'子智能体',shortcuts:'快捷操作',
  memory:'RAG 点赞 评分 点踩 跨对话 资料库 检索',prompt:'预设 DeepSeek Claude GPT 自定义',
  legal:'MIT 开源 免责声明 许可 免费 第三方 Codex 参考',
  children:'子代理 辅助 并行 助手 子任务 委派 2B Luna API 接口 侧边聊天',
  sampling:'上下文 输出长度 温度 Top P Top K 惩罚',privacy:'联网 离线 安全 项目 工作区 图片 看图 视觉 API',
  drawing:'生图 画幅 采样 高清化 图片 放大 Animagine XL 二次元',models:'GGUF Qwen GLM Luna Sol 2B 9B 默认模型',
  api:'服务商 密钥 OpenAI 模型昵称 别名 推理接口 思考',
}
const modes = { code: 'Codex', chat: 'Chat' }
const permissions = { off: '仅对话', read: '只读', ask: '请求批准', auto: '帮我批准', write: '完全访问' }
const protocols = {
  chat: 'OpenAI Chat Completions', responses: 'OpenAI Responses',
  anthropic: 'Anthropic Messages', gemini: 'Gemini GenerateContent',
}
const sampling = {
  temperature: ['温度', '较低时更稳定，较高时更有变化。', 0, 2, 0.01],
  topP: ['Top P', '只从累计概率达到此值的候选词中采样。', 0.01, 1, 0.01],
  topK: ['Top K', '保留概率最高的 K 个候选词。设为 0 关闭。', 0, 200, 1],
  repeatPenalty: ['重复惩罚', '本地引擎专用。大于 1 时减少重复。', 0.5, 2, 0.01],
}
const engine = { pending: '', status: null, error: '', redraw: null }
const fmt = n => Number(n).toLocaleString('zh-CN')
const fileName = path => path.split(/[\\/]/).pop()
const defaultFile = 'Qwen3.5-9B-Heretic-Q4_K_M.gguf'
let saveQueue = Promise.resolve()

export function openSettings(tab, ctx) {
  const { state, api, icon, toast, nativePick, refresh } = ctx
  const s = { memoryScope: 'global', memoryCloud: false, memoryLimit: 3, knowledgeEnabled: true, ...state.settings }
  const esc = value => ctx.esc(String(value ?? ''))
  const dialog = document.querySelector('#settings')
  const q = selector => dialog.querySelector(selector)
  const all = selector => Array.from(dialog.querySelectorAll(selector))
  const button = (id, name, glyph = '', style = '') =>
    `<button type="button" id="pref-${id}" class="pref-btn ${style}">${glyph ? icon(glyph, 16) : ''}${esc(name)}</button>`
  const tool = (id, glyph, label) => `<button type="button" id="pref-${id}" title="${esc(label)}" aria-label="${esc(label)}" class="pref-tool">${icon(glyph, 17)}</button>`
  const option = (id, text, selected) => `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(text)}</option>`
  const select = (key, options, value = s[key], name = key) => `<select id="pref-${key}" aria-label="${esc(name)}">${Object.entries(options).map(([id, text]) => option(id, text, value)).join('')}</select>`
  const toggle = (key, label) => `<input class="pref-switch" type="checkbox" role="switch" id="pref-${key}" aria-label="${label}" ${s[key] ? 'checked' : ''}>`
  const row = (title, control, detail = '') => `<div class="pref-row"><div><div>${title}</div>${detail ? `<small>${detail}</small>` : ''}</div>${control}</div>`
  const field = (label, control) => `<label class="pref-field"><span>${label}</span>${control}</label>`
  const el = id => q('#pref-' + id)
  const showError = err => toast(err?.message || String(err))
  const click = (id, fn) => {
    el(id).onclick = async event => {
      try { await fn(event.currentTarget) } catch (err) { showError(err) }
    }
  }
  // A separate content container keeps the app's toast alive when changing pages.
  const shell = document.createElement('div')
  shell.className = 'pref-shell'
  q('.pref-shell')?.remove()
  dialog.prepend(shell)
  const navIcon = name => ['user','personalize','companion','usage','bell'].includes(name) ? badge(name) : icon(name,16)
  const navItem = key => `<button type="button" data-pref-tab="${key}">${navIcon(tabs[key][0])}${tabs[key][1]}</button>`
  shell.innerHTML = `<div class="pref-side">
      <button type="button" id="pref-close">${icon('back',16)}返回应用</button>
      <label class="pref-search">${icon('search',17)}<input type="search" id="pref-find" aria-label="搜索设置" placeholder="搜索" autocomplete="off"></label>
      <nav aria-label="设置">
        <div class="pref-group"><strong>个人资料</strong>
          <button type="button" id="pref-view"></button>
        </div>
        ${Object.entries(groups).map(([label,items])=>`<div class="pref-group"><strong>${label}</strong>${items.map(navItem).join('')}</div>`).join('')}
        <small hidden id="pref-no-results">找不到相关设置</small>
      </nav>
    </div>
    <div class="pref-panel">
      <div class="pref-header"><h2 id="pref-title"></h2><span role="status" id="pref-saved"></span></div>
      <div id="pref-subtitle"></div>
      <div class="pref-scroll"></div>
    </div>`
  dialog.setAttribute('aria-labelledby', 'pref-title')
  const panel = q('.pref-scroll')
  let pageId = 0, savedTimer, draft, voicePreview
  function viewCard(){
    el('view').innerHTML=avatar(s.profileAvatar)+`<span class="cut">${esc(s.profileName||'GLMCode')}</span>`+icon('external',14)
  }
  viewCard()
  function filterSettings(){
    const text=el('find').value.trim().toLowerCase()
    for(const btn of all('[data-pref-tab]')){
      const key=btn.dataset.prefTab
      btn.hidden=!(btn.textContent+' '+(keywords[key]||'')).toLowerCase().includes(text)
    }
    el('view').hidden=!('个人资料 '+s.profileName+' '+(s.profileHandle||'')).toLowerCase().includes(text)
    for(const group of all('.pref-group'))group.hidden=!group.querySelector('button:not([hidden])')
    el('no-results').hidden=!!q('.pref-group:not([hidden])')
  }
  el('find').oninput=filterSettings
  el('find').onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing)q('nav button:not([hidden])')?.click()
  }
  click('view',()=>{dialog.close();ctx.openProfile()})

  function save(patch) {
    Object.assign(s, patch)
    clearTimeout(savedTimer)
    el('saved').textContent = '正在保存…'
    const operation = saveQueue.then(async () => {
      const saved = await api('settings', patch)
      for (const key of Object.keys(patch)) if (s[key] === patch[key]) s[key] = saved[key]
      await refresh()
      if(Object.keys(patch).some(key=>key.startsWith('profile'))){
        if(shell.isConnected)viewCard()
        document.querySelector('#profile-home')?.dispatchEvent(new Event('profilechange'))
      }
    })
    saveQueue = operation.catch(() => {})
    return operation.then(() => {
      if (!shell.isConnected) return true
      const status = el('saved')
      status.innerHTML = icon('check', 14) + '已保存'
      savedTimer = setTimeout(() => { status.textContent = '' }, 1600)
      return true
    }, err => {
      for (const key of Object.keys(patch)) if (s[key] === patch[key]) s[key] = state.settings[key]
      if (shell.isConnected) el('saved').textContent = '未保存'
      showError(err)
      return false
    })
  }
  function bind(key, after) {
    const control = el(key)
    control.onchange = async () => {
      const check = control.type === 'checkbox'
      const value = check ? control.checked : control.value
      if(key==='permission'&&value==='write'&&!await ctx.confirmAccess()){
        control.value=s[key]
        after?.()
        return
      }
      const patch = { [key]: value }
      if(['fast','effort','model'].includes(key)){
        const item=apiModels(state.profiles).find(m=>m.id===(key==='model'?value:s.model))
        const issue=powerIssue(item,patch,s.apiMaxTokens)
        if(key!=='model'&&issue){
          if(check)control.checked=s[key]
          else control.value=s[key]
          showPowerIssue(issue)
          return
        }
        if(key==='model'&&item)Object.assign(patch,effectivePower(item,s))
      }
      if (!(await save(patch))) {
        if (check) control.checked = s[key]
        else control.value = s[key]
      }
      if(key==='model'&&el('fast')&&el('effort')){
        el('fast').checked=s.fast
        el('effort').value=s.effort
      }
      if (control.isConnected) after?.()
    }
  }
  function leave() {
    voicePreview?.abort()
    voicePreview=null
    engine.redraw = null
    pageId++
  }
  function show(key, view) {
    leave()
    tab = key === 'profile' || Object.hasOwn(tabs, key) ? key : 'general'
    const section = tab === 'profile' ? 'account' : tab
    all('[data-pref-tab]').forEach(btn => btn.setAttribute('aria-current', btn.dataset.prefTab === section ? 'page' : 'false'))
    el('title').textContent = tab === 'profile' ? '编辑个人资料' : tabs[tab][1]
    el('subtitle').textContent = tab === 'profile' ? '' : (tabs[tab][2]||'')
    panel.parentElement.scrollTop = 0
    const id = pageId
    const render = { account, usage, general, appearance, notifications, speech, personalize, companion, shortcuts, drawing, profile, api: integrations, models, children, sampling: parameters, prompt, memory, legal, privacy }
    render[tab](() => id === pageId && shell.isConnected, view)
    if (dialog.open) q('[aria-current=page]').scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  click('close', () => dialog.close())
  all('[data-pref-tab]').forEach(btn => { btn.onclick = () => {
    el('find').value=''
    filterSettings()
    if (tab !== btn.dataset.prefTab) show(btn.dataset.prefTab)
  } })
  dialog.prefEvents?.abort()
  dialog.prefEvents = new AbortController()
  document.addEventListener('keydown',event=>{
    if(dialog.open&&event.key==='Escape'&&!event.isComposing&&!document.querySelector('dialog:modal,#popup:not([hidden])')){
      event.stopPropagation()
      event.preventDefault()
      if(el('find').value){el('find').value='';filterSettings()}
      else dialog.close()
    }
  },{capture:true,signal:dialog.prefEvents.signal})
  document.addEventListener('click',event=>{
    const act=event.target.closest('#popup [data-act]')?.dataset.act
    if(dialog.open&&act&&!['settings','editMenu','help'].includes(act))dialog.close()
  },{capture:true,signal:dialog.prefEvents.signal})
  dialog.onclose = () => {
    if(dialog.open)return
    leave()
    draft = null
    clearTimeout(savedTimer)
    shell.remove()
    dialog.prefEvents.abort()
    dialog.onclose = null
  }
  show(tab)
  if (!dialog.open) dialog.show()
  q('[aria-current=page]').scrollIntoView({ block: 'nearest', inline: 'nearest' })

  function account(){
    const detail=(label,value,hint)=>row(label,`<button type="button" class="pref-value"><span class="cut">${esc(value||'未设置')}</span>${icon('next',14)}</button>`,hint)
    panel.innerHTML='<h3 class="pref-divider">详细信息</h3>'+
      detail('姓名',s.profileName,'与你的账户关联的名字')+
      detail('用户名',s.profileHandle?'@'+s.profileHandle:'','你在 GLMCode 上的专属用户名')+
      detail('电子邮箱',s.profileEmail,'与你的账户关联的电子邮箱地址')+
      row('账户类型','<span>本地账户</span>','你当前工作空间的账户类型')+
      detail('年龄',s.profileAge,'本机个人资料中的年龄范围')+
      row('声明与许可',button('to-license','查看'),'免责声明、免费使用与开源许可。')+
      row('重置个人资料',button('reset-account','重置','','pref-danger'),'清除昵称、头像和个人资料字段，保留聊天记录和设置。')+
      `<div class="pref-note" id="pref-reset-confirm" hidden>确认恢复默认个人资料？${button('keep','取消')}${button('reset-profile','确认重置','','pref-danger')}</div>`
    const keys=['profileName','profileHandle','profileEmail','profileAge']
    all('.pref-value').forEach((control,i)=>{
      control.onclick=()=>{show('profile');el(keys[i]).focus()}
    })
    click('to-license',()=>show('legal'))
    click('reset-account',()=>{el('reset-confirm').hidden=false;el('keep').focus()})
    click('keep',()=>{el('reset-confirm').hidden=true})
    click('reset-profile',async()=>{
      if(await save({profileName:'GLMCode',profileAvatar:'iris',profileHandle:'',profileEmail:'',profileAge:'',profileSite:''})&&tab==='account')show('account')
    })
  }
  function legal(){
    panel.innerHTML = `<div class="pref-notices">
      <h3 class="pref-divider">永久免费声明</h3>
      <p>GLMCode 软件本体永久免费，使用内置功能无需订阅。接入外部 API 时，服务商可能按其定价收取费用。</p>
      <h3 class="pref-divider">免责声明</h3>
      <p>AI 生成的文字、代码和图像可能有误，请核实重要结果。运行命令或写入文件前，请检查工作区、授权范围并备份重要数据。启用第三方服务可能将对话、图片或工作区内容发送给相应服务商。</p>
      <p>本项目独立开发，界面与交互参考 OpenAI 的 ChatGPT 和 Codex。产品名称与界面中的模型昵称不代表 OpenAI、智谱、通义千问或其他第三方的官方产品或背书。</p>
      <h3 class="pref-divider">开源声明</h3>
      <p>GLMCode 自有源码采用 <strong>MIT 许可证</strong>。可使用、修改和再分发，须保留版权和许可声明。软件按现状提供，不作担保。完整条款见随附的 LICENSE 文件。</p>
      <p>本地推理使用 llama.cpp，Sol 和 Luna 是基于 Qwen3.5 系列的模型昵称。图像生成使用 stable-diffusion.cpp 和 Animagine XL 4.0，语音功能整合 SenseVoice 和 Kokoro。电脑操作功能参考 Freefall 的交互方式。</p>
      <p>Windows 包提供 Luna。Sol、Animagine XL 4.0、LaMa 与 IS-Net 均为可选权重，可通过 Install-Models.cmd 安装。源码包不含模型权重。</p>
      <p>第三方模型、依赖和素材遵循各自许可证，详见 THIRD_PARTY_NOTICES.md 和 licenses 文件夹。Animagine XL 4.0 适用 CreativeML Open RAIL++-M，使用和分发须遵守第 5 条及附件 A。原文见 licenses/Animagine-XL-LICENSE.md。</p>
    </div>`
  }
  async function usage(alive){
    panel.innerHTML='<section id="pref-activity">正在查看本地用量…</section>'
    const activity=el('activity')
    try{
      const data=await api('profileStats')
      if(!alive())return
      activity.innerHTML='<h3 class="pref-divider">本机活动</h3>'+row('累计 Token 数',fmt(data.total),'按本地保存的提问和回复估算。')+
        row('Token 用量峰值',fmt(data.peak),'单日最高用量。')+
        row('完成的对话轮数',fmt(data.turns))+
        row('最长连续天数',fmt(data.streak)+' 天')+
        row('当前连续天数',fmt(data.active)+' 天')+
        row('Token 活动',button('stats','查看个人资料','external'),'查看活动热图和工具使用情况。')
      click('stats',()=>{dialog.close();ctx.openProfile()})
    }catch(e){if(alive())activity.textContent=e.message}
  }
  function appearance(){
    const themes=[['system','monitor','跟随系统'],['light','sun','浅色'],['dark','moon','深色']]
    panel.innerHTML=row('主题',`<div class="pref-segments">${themes.map(([key,glyph,label])=>
      `<button type="button" aria-pressed="${s.theme===key}" data-pref-theme="${key}">${icon(glyph,15)}${label}</button>`).join('')}</div>`)
    bindThemes()
  }
  function notifications(){
    panel.innerHTML=row('完成提示音',toggle('sound','完成提示音'),'回复生成完毕时播放声音。')+
      row('预览提示音',button('play','播放','play'))
    bind('sound')
    click('play', playNotice)
  }
  function speech(){
    panel.innerHTML=row('朗读音色',select('voice',{...state.voices,system:'系统离线音色'},s.voice,'朗读音色'),'内置 Kokoro 中文语音模型，在这台电脑上合成。')+
      row('混入音色',select('voiceBlend',{'':'不混合',...state.voices},s.voiceBlend,'混入音色'),'选择第二种音色，按比例混合两组音色向量。')+
      row('混合权重','<div class="pref-inline" style="width:min(43%,250px)"><input type="range" id="pref-voiceWeight" min="0" max="100" step="1" aria-label="第二种音色的权重"></div>','<output id="pref-blend-ratio"></output>')+
      row('试听当前音色',button('test-voice','试听','play'))+
      row('实时语音','<kbd>Ctrl + Alt + M</kbd>','在当前窗口开启后，说话会自动转成文字并发送。再次按快捷键、点击黑点或说「停止监听」可关麦。每次最长 30 分钟。')+
      row('离线语音识别','SenseVoice Small','普通话优先，自动检测说话和停顿。听写单次最长 60 秒，音频在本机处理。')+
      row('测试麦克风',button('dictate','开始听写','mic'),'此处的测试结果不会保存或发送。')+
      '<textarea aria-label="听写结果" id="pref-dictated"></textarea>'
    const weight=el('voiceWeight'),ratio=el('blend-ratio')
    const update=()=>{
      weight.value=s.voiceWeight
      el('voiceBlend').closest('.pref-row').hidden=s.voice==='system'
      weight.closest('.pref-row').hidden=s.voice==='system'||!s.voiceBlend||s.voice===s.voiceBlend
      weight.oninput()
    }
    weight.oninput=()=>{
      const name=k=>state.voices[k]?.split(' · ')[0]||''
      ratio.textContent=name(s.voice)+' '+(100-weight.value)+'% · '+name(s.voiceBlend)+' '+weight.value+'%'
    }
    weight.onchange=async()=>{if(!await save({voiceWeight:Number(weight.value)}))weight.value=s.voiceWeight;weight.oninput()}
    bind('voice',update)
    bind('voiceBlend',update)
    update()
    click('test-voice',async b=>{
      if(voicePreview){voicePreview.abort();return}
      const session=voicePreview=new AbortController(),label=b.innerHTML
      b.textContent='停止试听'
      try{await readVoice('你好，今天想聊些什么？',session,s)}
      finally{if(voicePreview===session)voicePreview=null;b.innerHTML=label}
    })
    click('dictate',()=>{stopSpeech();dictate(el('dictated'),toast)})
  }
  function personalize(){
    panel.innerHTML=row('个人资料',button('edit','编辑'),'修改昵称、用户名、头像和精选站点。')+
      row('系统提示词',button('system','管理'),'为助理选择默认回应风格。')+
      row('记忆与资料',button('ratings','管理'),'设置评分生效范围，查看点赞和点踩记录。')+
      row('生成参数',button('sample','调整'),'调整温度、输出长度和上下文窗口。')
    for(const [id,key] of Object.entries({edit:'profile',system:'prompt',ratings:'memory',sample:'sampling'}))click(id,()=>show(key))
  }
  function companion(){
    panel.innerHTML=row('迷你界面',button('mini',ctx.mini.visible()?'隐藏迷你界面':'显示迷你界面'),(miniShortcut()?'按 '+miniShortcut()+' 切换。':'全局快捷键已占用。')+'拖动悬浮条可以调整位置，右键可以复位。')+
      row('显示智能伙伴',toggle('profileCompanion','显示智能伙伴'),'开启后在侧边栏显示可点击的子智能体入口。')
    click('mini',()=>{ctx.mini.visibility();companion()})
    bind('profileCompanion')
  }
  function shortcuts(){
    panel.innerHTML=Object.entries({'新建聊天':'Ctrl + N','搜索聊天':'Ctrl + K','设置':'Ctrl + ,','发送消息':'Enter','换行':'Shift + Enter','保存工作区文件':'Ctrl + S','显示或隐藏迷你界面':miniShortcut()||'已占用','实时语音':'Ctrl + Alt + M','返回应用':'Esc'})
      .map(([label,key])=>row(label,`<kbd>${key}</kbd>`)).join('')
  }

  function drawing(){
    const steps=s.imageSteps??28
    panel.innerHTML = row('绘图模型','Animagine XL 4.0','二次元插画。首次使用可运行 Install-Models.cmd 安装权重。当前对话模型先整理画面细节，再交给绘图模型。')+
      row('画幅与分辨率','2K','对话中指定的画幅优先，未指定时由 Agent 根据内容决定，长边自动高清化至 2048 像素。')+
      row('采样步数', `<div class="pref-slider"><input id="pref-artsteps" aria-label="生图采样步数" type="range" min="8" max="40" value="${steps}"><output id="pref-artcount">${steps}</output></div>`, '默认 28 步。建议使用 25 到 28 步，降低步数可以缩短等待时间。') +
      row('保真处理', toggle('preserveDetails','高清化保真处理'), '放大时减少颜色偏移和边缘光晕。') +
      `<p class="pref-note">${icon('box', 17)}<span>绘图前会释放本机主模型的显存，绘图后自动恢复。图片保存在「我的图像」中，临时聊天除外。</span></p>`
    bind('preserveDetails')
    const slider=el('artsteps'),count=el('artcount')
    slider.oninput=()=>{count.value=slider.value}
    slider.onchange=async()=>{
      if(!await save({imageSteps:Number(slider.value)}))count.value=slider.value=String(s.imageSteps)
    }
  }
  function modelPicker() {
    const names = {
      ...(state.communityInstalled ? {heretic:'GLM-3.5 Sol'} : {}),
      ...(s.modelPath ? {local:fileName(s.modelPath)} : {}),
      ...(state.lunaInstalled ? {luna:'GLM-3.5 Luna'} : {}),
    }
    Object.assign(names,apiOptions(state.profiles))
    return row('默认模型', select('model', names, s.model, '默认模型'), '<span id="pref-model-hint"></span>')
  }
  function bindModel() {
    const hint = () => {
      const detail = {
        local: '自定义 GGUF',
        heretic: 'Qwen3.5-9B Heretic · 社区版',
        luna: 'Qwen3.5-2B · 轻量模型',
      }[s.model]
      el('model-hint').textContent = s.model === 'luna'
        ? 'Luna 不能委派子智能体，仍可独立使用侧边聊天。'
        : '仅影响新对话。'
      if (tab === 'models' && detail) el('model-hint').prepend(detail + '。')
    }
    bind('model', hint)
    hint()
  }
  function general() {
    const themes = [['system', 'monitor', '跟随系统'], ['light', 'sun', '浅色'], ['dark', 'moon', '深色']]
    panel.innerHTML = `<button type="button" id="pref-profile">${avatar(s.profileAvatar)}
        <span><span dir="auto" class="cut">${esc(s.profileName || 'GLMCode')}</span><small>个人资料</small></span>
        ${icon('next', 16)}</button>` +
      row('外观', `<div class="pref-segments">${themes.map(([key, glyph, label]) =>
      `<button type="button" aria-pressed="${s.theme === key}" data-pref-theme="${key}">${icon(glyph, 15)}${label}</button>`).join('')}</div>`) +
      row('完成提示音', toggle('sound', '完成提示音'), '在回复生成完毕时播放声音。') +
      row('保真处理', toggle('preserveDetails', '保真处理'), '高清化时尽量保留原图色彩、细线和边缘，减少过度锐化。适用于聊天和图像页的全部算法。') +
      '<h3>新对话</h3>' +
      modelPicker() +
      row('默认模式', select('mode', modes, s.mode, '默认模式')) +
      row('推理强度', select('effort', effortLabels, s.effort, '推理强度'), '云端支持的挡位由服务商决定。') +
      row('快速模式 · 无需思考', toggle('fast', '快速模式 · 无需思考'), '开启后，支持关闭思考的模型会直接回答。关闭后恢复所选推理强度。') +
      row('工作区权限与联网', button('manage', '管理'), '为新对话设置访问范围。')
    bindModel()
    for (const key of ['sound', 'preserveDetails', 'mode', 'effort', 'fast']) bind(key)
    click('profile', () => show('profile'))
    click('manage', () => show('privacy'))
    bindThemes()
  }
  function bindThemes(){
    const group = all('[data-pref-theme]')
    group.forEach(btn => {
      btn.onclick = async () => {
        const pending = save({ theme: btn.dataset.prefTheme })
        group.forEach(item => item.setAttribute('aria-pressed', String(item === btn)))
        if (!(await pending)) group.forEach(item => item.setAttribute('aria-pressed', String(item.dataset.prefTheme === s.theme)))
      }
    })
  }

  function profile(alive) {
    el('title').insertAdjacentHTML('afterbegin', tool('profile-back', 'left', '返回账户设置'))
    panel.innerHTML = `<section class="pref-profile-editor">
      <button id="pref-photo" type="button" aria-label="从电脑选择头像" title="从电脑选择头像">
        <span id="pref-portrait"></span><span class="pref-photo-edit">${icon('picture', 16)}</span>
      </button>
      <input id="pref-photo-file" type="file" accept="image/jpeg,image/png,image/webp,image/avif,image/gif,image/bmp" hidden>
      <div class="pref-portraits" role="group" aria-label="选择头像">
        ${Object.entries(avatars).map(([key, label]) => `<button type="button" data-portrait="${key}" title="${label}" aria-label="${label}">${avatar(key)}</button>`).join('')}
      </div>
      ${button('upload-photo', '上传头像', 'upload')}
      ${field('昵称', `<input id="pref-profileName" type="text" maxlength="32" autocomplete="off" dir="auto" placeholder="GLMCode" value="${esc(s.profileName || 'GLMCode')}">`)}
      ${field('用户名',`<input id="pref-profileHandle" type="text" maxlength="32" autocomplete="off" placeholder="不带 @ 的用户名" value="${esc(s.profileHandle)}">`)}
      ${field('电子邮箱',`<input id="pref-profileEmail" type="email" maxlength="254" autocomplete="off" placeholder="选填" value="${esc(s.profileEmail)}">`)}
      ${field('年龄范围',select('profileAge',Object.fromEntries(ages.map(age=>[age,age||'不填写'])),s.profileAge||'','年龄范围'))}
      ${field('精选站点',`<input id="pref-profileSite" type="url" maxlength="1000" autocomplete="off" placeholder="https://" value="${esc(s.profileSite)}">`)}
      <small>个人资料仅保存在本机。分享时只复制昵称、用户名和精选站点。</small>
      ${button('view-profile','查看个人资料','external')}
    </section>`
    const name = el('profileName'), file = el('photo-file')
    const options = all('[data-portrait]')
    const draw = () => {
      el('portrait').innerHTML = avatar(s.profileAvatar)
      options.forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.portrait === (s.profileAvatar || 'iris'))))
    }
    draw()
    click('profile-back', () => show('account'))
    click('view-profile', async()=>{await saveQueue;if(alive()){dialog.close();ctx.openProfile()}})
    for(const key of ['profileHandle','profileEmail','profileAge','profileSite']){
      const control = el(key)
      control.onchange=async()=>{
        const raw=control.value.trim()
        const value=key==='profileHandle'?raw.replace(/^@/,''):raw
        control.value=value
        if(value!==(s[key]||'')&&!await save({[key]:value}))control.value=s[key]||''
      }
      if(key!=='profileAge')control.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)control.blur()}
    }
    name.onchange = async () => {
      const profileName = name.value.trim() || 'GLMCode'
      name.value = profileName
      if (profileName !== s.profileName && !await save({ profileName }) && name.value === profileName) {
        name.value = s.profileName || 'GLMCode'
      }
    }
    name.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) name.blur() }
    let choice = 0
    async function setPhoto(value) {
      choice++
      if (value === s.profileAvatar) return
      const pending = save({ profileAvatar: value })
      draw()
      if (!await pending && alive()) draw()
    }
    options.forEach(btn => { btn.onclick = () => setPhoto(btn.dataset.portrait) })
    click('photo', () => file.click())
    click('upload-photo', () => file.click())
    file.onchange = async () => {
      const item = file.files[0]
      if (!item) return
      file.value = ''
      const upload = ++choice
      try {
        const value = await avatarFromFile(item)
        if (alive() && choice === upload) await setPhoto(value)
      } catch (err) {
        if (alive() && choice === upload) showError(err)
      }
    }
  }

  function parameters() {
    const numeric = (key, min, max, step, label) =>
      `<input type="number" id="pref-${key}" aria-label="${label}" min="${min}" max="${max}" step="${step}" value="${s[key]}">`
    panel.innerHTML =
      row('本地模型上下文窗口', numeric('context', 2048, maxLocalContext, 1, '上下文窗口'), 'Sol 和 Luna 主对话默认 32,768 个 token，最高 65,536。下次使用时生效。窗口越大，占用的内存越多。子智能体和 API 模型不受影响。') +
      row('本地模型最大输出', numeric('maxTokens', 0, 65536, 1, '本地模型最大输出'), '填 0 不设固定回复长度，按剩余窗口生成，长正文可自动续写。填正整数可限制单次输出的 Token 数。思考预算仍由挡位控制。') +
      row('API 最大输出', numeric('apiMaxTokens', 0, 1048576, 1, 'API 最大输出'), '填 0 使用服务商默认值，Anthropic 协议默认发送 4,096。填正整数可限制每次请求的输出 token 数。部分模型的思考也计入输出，较高的上限可能增加费用。') +
      `<div class="pref-note">${icon('history', 17)}<span id="pref-threshold"></span></div>
      <h3>采样</h3>` +
      Object.entries(sampling).map(([key, [label, help, min, max, step]]) =>
        row(label, `<div class="pref-slider"><input aria-label="调节${label}" type="range" id="pref-range-${key}" min="${min}" max="${max}" step="${step}" value="${s[key]}">${numeric(key, min, max, step, label)}</div>`, help)).join('') +
      row('部分 API 会忽略不支持的参数。', button('restore', '恢复默认'), '')
    function threshold() {
      const cutoff = limit => fmt(Math.floor(limit * .75))
      const estimate = '约 '+cutoff(s.context)+' token'
      el('threshold').textContent = `本地模型超过 75%（${estimate}）时缩写前文，空间不足会提前压缩。API 模型按原文发送，不自动压缩，窗口大小由服务商决定。`
    }
    threshold()
    const keys = ['context', 'maxTokens', 'apiMaxTokens', ...Object.keys(sampling)]
    for (const key of keys) {
      const num = el(key), slider = el('range-' + key)
      const update = async () => {
        if (num.value === '') num.value = s[key]
        const v = Math.max(+num.min, Math.min(+num.max, +num.value))
        const value = +v.toFixed(+num.step === 1 ? 0 : 2)
        num.value = value
        if (slider) slider.value = value
        await save({ [key]: value })
        num.value = s[key]
        if (slider) slider.value = s[key]
        if (num.isConnected) threshold()
      }
      num.onchange = update
      if (slider) {
        slider.oninput = () => { num.value = slider.value }
        slider.onchange = update
      }
    }
    click('restore', async () => {
      if (await save(Object.fromEntries(keys.map(k => [k, state.defaults[k]]))) && tab === 'sampling') parameters()
    })
  }

  function promptEditor(key,label,placeholder) {
    return `<div class="pref-between"><h3><label for="pref-${key}">${label}</label></h3><small id="pref-count"></small></div>
      <textarea id="pref-${key}" rows="8" maxlength="16000" placeholder="${placeholder}" spellcheck="false"></textarea>
      <div class="pref-actions">${button('restorePrompt','还原已保存内容')}${button('savePrompt','保存并使用','','pref-primary')}</div>`
  }
  function editInstructions(key,draft,update) {
    const input=el(key), submit=el('savePrompt')
    input.value=draft
    function sync(){
      const value=input.value.trim(), active=s.preset==='custom'
      el('count').textContent=input.value.length.toLocaleString()+' / 16,000'
      submit.textContent=active?'保存提示词':'保存并使用'
      submit.disabled=!value||active&&value===s[key]
      el('restorePrompt').disabled=input.value===s[key]
      update?.(input.value)
    }
    input.oninput=sync
    click('restorePrompt',()=>{input.value=s[key];sync();input.focus()})
    click('savePrompt',async()=>{
      submit.disabled=true
      const value=input.value.trim()
      const ok=await save({customPrompt:value,preset:'custom'})
      if(!input.isConnected)return
      if(ok&&input.value.trim()===value)input.value=s[key]
      sync()
    })
    sync()
    return sync
  }
  function prompt() {
    const choices = ['none', 'deepseek', 'openai', 'claude'].map(id => PRESETS.find(item => item.id === id))
    choices.push({id:'custom',name:'自定义',description:'编写和保存自己的系统提示词。'})
    let customDraft=s.customPrompt
    const selected = choices.find(item => item.id === s.preset) || choices[0]
    panel.innerHTML = `<p class="pref-intro">主模型和子智能体共用此设置。</p>
      <div class="pref-choices">${choices.map(item =>
        `<label><input type="radio" name="pref-preset" value="${item.id}" ${selected === item ? 'checked' : ''}><span>${esc(item.name)}<small>${item.id === 'none' ? '不添加基础提示词。' : esc(item.description)}</small></span></label>`).join('')}</div>
      <div id="pref-editor"></div>
      <div class="pref-note">${icon('shield', 17)}<span>三套风格预设均为非官方原创，不能更改模型权重或服务商策略。使用 API 时，已启用的提示词会随请求发送。</span></div>`
    function preview(item) {
      if(item.id==='custom'){
        el('editor').innerHTML=promptEditor('customPrompt','自定义系统提示词','描述你希望模型遵循的规则、风格和输出格式。')
        return editInstructions('customPrompt',customDraft,text=>{customDraft=text})
      }
      el('editor').innerHTML = item.prompt
        ? `<h3>提示词预览</h3><div class="pref-preview">${esc(item.prompt)}</div>` : ''
    }
    all('input[name=pref-preset]').forEach(radio => {
      radio.onchange = async () => {
        const sync=preview(choices.find(item => item.id === radio.value))
        if(sync){
          el('customPrompt').focus()
          el('savePrompt').scrollIntoView({block:'nearest'})
          if(!s.customPrompt)return
        }
        if (!await save({ preset: radio.value }) && radio.isConnected) prompt()
        else if(radio.checked&&radio.isConnected)sync?.()
      }
    })
    preview(selected)
  }

  function memory(alive, filter = 0) {
    const scopes = { global: '同一模型的所有对话', project: '同一模型和项目', thread: '仅当前对话' }
    const limits = { 1: '1 条', 2: '2 条', 3: '3 条', 4: '4 条', 5: '5 条' }
    panel.innerHTML = row('评分参考范围', select('memoryScope', scopes, s.memoryScope, '评分参考范围'),
      '默认在同一模型的所有对话中参考评分。跨对话只使用回答或画面的风格标签，不带入提问和回复原文。') +
      row('每轮最多参考其他对话的评分', select('memoryLimit', limits, String(s.memoryLimit), '每轮最多参考的跨对话评分数')) +
      row('允许 API 参考其他对话的评分', toggle('memoryCloud', '允许 API 参考其他对话的评分'),
        '开启后，所选服务商可能收到评分对应的风格标签。') +
      row('检索本地资料库 <span id="pref-doc-count" class="pref-tag"></span>',
        `<div class="pref-inline">${tool('knowledge', 'folderOpen', '打开资料库文件夹')}${toggle('knowledgeEnabled', '检索本地资料库')}</div>`,
        '支持 .md、.txt 和 .jsonl。开启后，使用 API 时会将匹配的片段发给服务商。') +
      `<div class="pref-between" id="pref-records">
        <h3>评分记录</h3>
        <div class="pref-inline">${tool('reload-memory', 'refresh', '刷新评分与资料库')}${button('clear-memory', '清空评分', '', 'pref-danger')}</div>
      </div>
      <div id="pref-forget-confirm" class="pref-note" hidden>
        <div><strong id="pref-clear-question"></strong><small>此操作无法撤销。聊天原文会保留。</small></div>
        <div class="pref-inline">${button('cancel-forget', '取消')}${button('confirm-forget', '确认清空', '', 'pref-danger')}</div>
      </div>
      <div id="pref-memory-tools" class="pref-between" hidden>
        <div class="pref-segments" role="group" aria-label="筛选评分">
          <button data-rating="0" type="button">全部 <span></span></button>
          <button data-rating="1" type="button">点赞 <span></span></button>
          <button data-rating="-1" type="button">点踩 <span></span></button>
        </div>
        <input type="search" id="pref-memory-search" placeholder="搜索模型、项目、对话或问答" aria-label="搜索评分">
      </div>
      <div id="pref-memory-list" aria-live="polite"><small>正在读取评分…</small></div>`
    const scope = el('memoryScope'), limit = el('memoryLimit'), cloud = el('memoryCloud')
    function syncScope() {
      limit.disabled = cloud.disabled = scope.value === 'thread'
      cloud.checked = !cloud.disabled && s.memoryCloud
    }
    bind('memoryScope', syncScope)
    scope.oninput = syncScope
    syncScope()
    limit.onchange = async () => {
      if (!await save({ memoryLimit: +limit.value })) limit.value = s.memoryLimit
    }
    bind('memoryCloud', syncScope)
    bind('knowledgeEnabled')
    click('knowledge', () => api('knowledge', {}))

    const list = el('memory-list'), search = el('memory-search'), confirm = el('forget-confirm')
    const filters = all('[data-rating]')
    let data, busy = false, count = 12
    function render() {
      if (!data) return
      const { likes, dislikes, documents, items } = data
      el('doc-count').textContent = `${fmt(documents)} 个可用文件`
      el('memory-tools').hidden = !items.length
      el('clear-memory').disabled = busy || !items.length
      filters.forEach(btn => {
        const vote = +btn.dataset.rating
        btn.setAttribute('aria-pressed', String(filter === vote))
        btn.querySelector('span').textContent = fmt(vote === 1 ? likes : vote === -1 ? dislikes : likes + dislikes)
      })
      const term = search.value.trim().toLowerCase()
      const matches = items.filter(item => (!filter || item.vote === filter) && (!term ||
        [item.modelLabel, item.projectName, item.title, item.question, item.answer].some(text => text?.toLowerCase().includes(term))))
      const rows = matches.slice(0, count)
      list.innerHTML = rows.map((item, i) => {
        const liked = item.vote === 1, label = liked ? '点赞' : '点踩'
        const date = item.updated ? new Date(item.updated).toLocaleDateString('zh-CN') : ''
        const source = [item.modelLabel, item.projectName, item.title, date].filter(Boolean).join(' · ')
        const retained=item.styles?.join('、')||'已保留评分，对话原文已删除。'
        return `<div class="pref-memory-item">
          <details>
            <summary>
              <span class="pref-rating" title="${label}" aria-label="${label}">${icon(liked ? 'like' : 'dislike', 16)}</span>
              <span class="pref-memory-title"><span>${esc(item.retained?'已删除的对话 · '+label:item.question || item.answer)}</span><small>${esc(source)}</small></span>
              ${icon('chevron', 13)}
            </summary>
            <div class="pref-answer">${esc(item.retained?retained:item.answer)}</div>
          </details>
          ${tool('forget-' + i, 'trash', '撤销这条' + label)}
        </div>`
      }).join('') || `<div class="pref-memory-empty">${icon(items.length ? 'search' : 'feedback', 23)}${items.length ? '没有符合条件的评分' : '在回复下点赞或点踩后，评分会显示在这里。'}</div>`
      rows.forEach((item, i) => {
        click('forget-' + i, () => load({ threadId: item.threadId, messageId: item.messageId }))
      })
      if (matches.length > count) {
        list.insertAdjacentHTML('beforeend', button('more-records', '显示更多', 'chevron'))
        click('more-records', () => { count += 12; render() })
      }
    }
    async function load(forget) {
      if (busy) return
      busy = true
      confirm.hidden = true
      list.inert = true
      el('reload-memory').disabled = el('clear-memory').disabled = true
      try {
        data = await api(forget ? 'forget' : 'memory', forget || {})
        if (forget) await refresh()
      } catch (err) {
        if (!alive()) return
        if (!data) list.innerHTML = '<small>暂时无法读取评分，请点击刷新重试。</small>'
        showError(err)
      } finally {
        busy = false
        if (alive()) {
          list.inert = false
          el('reload-memory').disabled = false
          render()
        }
      }
    }
    search.oninput = () => { count = 12; render() }
    filters.forEach(btn => { btn.onclick = () => { filter = +btn.dataset.rating; count = 12; render() } })
    click('reload-memory', () => load())
    click('clear-memory', () => {
      el('clear-question').textContent = `清空所有对话中的 ${fmt(data.likes + data.dislikes)} 条评分？`
      confirm.hidden = false
      el('cancel-forget').focus()
    })
    click('cancel-forget', () => { confirm.hidden = true; el('clear-memory').focus() })
    click('confirm-forget', () => load({ all: true }))
    load().then(() => {
      if (alive() && filter) el('records').scrollIntoView({ block: 'start' })
    })
  }

  function privacy() {
    const info = {
      off: '不读取工作区文件。', read: '可查看项目文件，不允许修改。',
      ask: '工作区写入、执行命令和联网搜索需确认。', auto:'低风险修改自动写入，其他修改和执行命令需确认。',
      write: '文件读写和运行命令免逐项确认。PowerShell 以你的 Windows 账户权限运行，可访问工作区外文件及网络。',
    }
    panel.innerHTML = '<h3>新对话默认权限</h3>' +
      row('Codex 模式', select('permission', permissions, s.permission, '工作区权限'), '<span id="pref-access"></span>') +
      row('离线模式', toggle('offline', '离线模式'), '默认开启。搜索只查本地资料。外部 API 和命令启动的程序仍可联网。') +
      row('工作区图片',select('apiWorkspaceImages',{auto:'自动选择',direct:'优先 API',local:'仅本机看图'},s.apiWorkspaceImages===false?'local':s.apiWorkspaceImages===true?'direct':s.apiWorkspaceImages,'工作区图片处理方式'),'自动选择会将去除元数据的图片或选区发送给支持看图的 API。未知或仅支持文本时，只在本机通过 OCR 提取文字。可在 API 接入中单独指定模型。「仅本机看图」始终禁止工具上传图片。') +
      row('新聊天开启搜索', toggle('web', '新聊天开启搜索'), '关闭离线模式后，搜索会将问题发送给必应。网络不可用时会自动改查本地资料。') +
      `<p class="pref-note">${icon('shield', 17)}<span>使用外部 API 时，提示词、对话和提供给模型的文件内容会发送给所选服务商。Chat 模式不会自动读取工作区。</span></p>
      <h3>工作区</h3>` +
      state.projects.map((p, i) => row(esc(p.name), tool('open-' + i, 'folderOpen', '打开工作区'), esc(p.path))).join('') +
      '<h3>本地数据</h3>' +
      row('存储位置', tool('copy-root', 'copy', '复制数据目录'), esc(state.root + '\\data')) +
      row('对话与缓存', '', '对话、上下文摘要和设置保存在 clm.sqlite。API 密钥由当前 Windows 用户的 DPAPI 加密。') +
      row('点赞与点踩', button('manage-memory', '管理'), '评分即时更新本地记忆，优先参考当前对话。你可以设置跨对话范围和 API 访问权限。')
    function access() { el('access').textContent = info[s.permission] }
    access()
    bind('permission', access)
    bind('offline')
    bind('apiWorkspaceImages')
    bind('web')
    click('manage-memory', () => show('memory'))
    state.projects.forEach((p, i) => click('open-' + i, () => api('open', { project: p.id })))
    click('copy-root', async () => { await navigator.clipboard.writeText(state.root + '\\data'); toast('已复制数据目录') })
  }


  function children(alive){
    const choices=apiOptions(state.profiles)
    const models=()=>Array.from({length:3},(_,i)=>Object.hasOwn(choices,s.childModels?.[i])?s.childModels[i]:'')
    const ready=id=>id&&state.verifiedChildModels?.includes(id)
    const slots=[0,1,2]
    panel.innerHTML=row('委派方式',select('childMode',{luna:'本地 · GLM-3.5 Luna',api:'API 模型'},s.childMode,'委派方式'),
      '主模型会先为每位助手命名，再分配任务。Luna 作为主模型时不能委派。')+
      '<div id="pref-childLocal">'+row('GLM-3.5 Luna','<span class="pref-tag">2B</span>','每批最多 3 项只读任务，依次处理。本机一次运行一个子智能体，和侧边聊天共用。')+'</div>'+
      `<section id="pref-childApi">
        <div class="pref-between"><h3>API 接口</h3>${button('childConnect','管理 API','link')}</div>
        <p class="pref-intro" id="pref-capacity" role="status"></p>
        ${slots.map(i=>`<details class="pref-child-slot">
          <summary>${icon('bot',16)}<span>接口 ${i+1}</span><span class="cut" id="pref-slotName${i}"></span>
            <small id="pref-slotState${i}"></small>${icon('chevron',14)}</summary>
          <div class="pref-inline">${select('slot'+i,{'':'未选择',...choices},models()[i],'接口 '+(i+1)+' 的模型')}
          ${button('probe'+i,'测试连接')}</div><small role="status" id="pref-probeResult${i}"></small></details>`).join('')}
        <div class="pref-note">${icon('shield',17)}<span>测试会发送一条简短请求，可能计费。测试通过后，外部服务会收到委派的任务、已启用的系统提示词。更改地址、密钥或推理接口后需重新测试。</span></div>
      </section>`+
      row('使用方式','','输入 /子任务 并说明分工，或让主模型按需委派。每批最多 3 项。API 助手可只读查阅已授权的项目文件，每个已连接的接口可同时处理一项。侧边聊天和 @2b 始终使用本地 Luna。')
    const busy=new Set()
    function renderSlots(){
      if(!alive())return
      el('childLocal').hidden=s.childMode==='api'
      el('childApi').hidden=s.childMode!=='api'
      const ids=models(),count=ids.filter(ready).length
      el('capacity').textContent=count?'可同时委派 '+count+' 个子智能体。每个接口负责一个任务。':
        Object.keys(choices).length?'选择模型并测试连接后即可使用，最多三个。':'先在「管理 API」中接入模型，再分配给各个接口。'
      for(const i of slots){
        const id=ids[i],label=el('slotState'+i)
        el('slotName'+i).textContent=choices[id]||'未选择'
        label.textContent=!id?'':busy.has(id)?'测试中':ready(id)?'已连接':'待测试'
        label.classList.toggle('connected',!!ready(id))
        el('probe'+i).disabled=!id||busy.has(id)
        el('slot'+i).disabled=busy.has(id)
      }
    }
    bind('childMode',renderSlots)
    click('childConnect',()=>show('api'))
    for(const i of slots){
      const dropdown=el('slot'+i)
      dropdown.onchange=async()=>{
        const ids=models()
        ids[i]=dropdown.value
        el('probeResult'+i).textContent=''
        const done=save({childModels:ids})
        renderSlots()
        if(!await done&&alive()){dropdown.value=models()[i];renderSlots()}
      }
      click('probe'+i,async()=>{
        const model=dropdown.value
        if(!model||busy.has(model))return
        const result=el('probeResult'+i)
        busy.add(model)
        result.textContent=''
        renderSlots()
        try{
          await saveQueue
          await api('testChildModel',{model})
          result.textContent='连接成功，可用于委派。'
        }catch(error){result.textContent='测试未通过。'+error.message}
        finally{
          busy.delete(model)
          await refresh()
          renderSlots()
        }
      })
    }
    renderSlots()
  }

  function integrations(alive) {
    let request = 0
    function fresh(provider, profile) {
      return {
        ...(profile || provider), id: profile?.id, vendor: provider.id,
        apiKey: '', clearKey: false, models: [...(profile?.models || [])],
        modelAliases: Object.assign(Object.create(null),profile?.modelAliases),
        modelThinking: Object.assign(Object.create(null),profile?.modelThinking),
        modelVision: Object.assign(Object.create(null),profile?.modelVision),
        modelInputs: Object.assign(Object.create(null),profile?.modelInputs),
        choices: [...new Set([...(profile?.models || []), ...provider.models])], fetched: false,
      }
    }
    const vendors = PROVIDERS.filter(p => p.id !== 'local')
    const edit = profile => {
      const provider = vendors.find(p => p.id === profile?.vendor) || vendors[0]
      draft = fresh(provider, profile)
      draw()
      el('service').scrollIntoView({ block: 'start' })
    }
    if (!state.profiles.length && !draft) draft = fresh(vendors[0])
    async function sync(profiles) {
      state.profiles = profiles
      if (!['local', 'heretic', 'luna'].includes(s.model) && !profiles.some(p => p.models.some(m => p.id + '/' + m === s.model))) {
        await save({model:state.communityInstalled?'heretic':'luna'})
      } else await refresh()
      draft = profiles.length ? null : fresh(vendors[0])
      if (alive()) draw()
    }
    function draw() {
      const rev = ++request
      const list = state.profiles
      panel.innerHTML = `<div class="pref-between"><h3>已接入的服务</h3>${button('new-api', '添加服务', 'plus')}</div>` +
        list.map((p, i) => row(esc(p.name),
          `<div class="pref-inline">${tool('edit-' + i, 'edit', '编辑服务')}${tool('remove-' + i, 'trash', '移除服务')}</div>`,
          `${p.models.length} 个模型 · ${esc(p.baseUrl)}`)).join('') +
        (list.length ? '' : '<p class="pref-intro">连接服务并勾选模型，保存后即可从对话框的模型列表中选择。</p>') +
        '<div id="pref-service"></div>'
      click('new-api', () => edit())
      el('new-api').hidden = !!draft && !draft.id
      list.forEach((p, i) => {
        click('edit-' + i, () => edit(p))
        click('remove-' + i, async btn => {
          if (!btn.dataset.confirm) {
            btn.dataset.confirm = 'yes'
            btn.className = 'pref-btn pref-danger'
            btn.textContent = '确认移除'
            btn.onblur = () => {
              delete btn.dataset.confirm
              btn.className = 'pref-tool'
              btn.innerHTML = icon('trash', 17)
            }
            return
          }
          btn.disabled = true
          try { await sync(await api('disconnect', { id: p.id })) } finally { btn.disabled = false }
        })
      })
      if (!draft) return
      const data = draft
      const names = Object.fromEntries(vendors.map(p => [p.id, p.name]))
      el('service').innerHTML = `<h3>${data.id ? '编辑服务' : '连接服务'}</h3>
        <div class="pref-grid">
          ${field('服务商', select('vendor', names, data.vendor, '服务商'))}
          ${field('显示名称', `<input id="pref-name" maxlength="80" value="${esc(data.name)}" autocomplete="off">`)}
        </div>
        ${field('协议', select('protocol', protocols, data.protocol, '协议'))}
        ${field('API 基础地址', `<input type="url" id="pref-baseUrl" placeholder="https://example.com/v1" value="${esc(data.baseUrl)}" spellcheck="false">`)}
        <div class="pref-key">${field('API 密钥', `<input id="pref-apiKey" type="password" autocomplete="new-password" placeholder="${data.hasKey ? '已加密保存，留空保留原密钥' : '仅在服务要求时填写'}">`)}${tool('eye', 'eye', '显示或隐藏密钥')}</div>
        ${data.hasKey ? `<label class="pref-check"><input id="pref-clearKey" type="checkbox" ${data.clearKey ? 'checked' : ''}>清除已保存的密钥</label>` : ''}
        <div class="pref-between"><h3 id="pref-model-count"></h3>${button('fetch', '获取模型', 'refresh')}</div>
        <div id="pref-selections"></div>
        <div class="pref-inline"><input id="pref-filter" placeholder="筛选或输入模型 ID" aria-label="筛选或输入模型 ID" spellcheck="false">${button('add-id', '添加', 'plus')}</div>
        <div id="pref-catalog"></div>
        <small id="pref-model-help"></small>
        <div class="pref-actions">${list.length ? button('cancel-api', '取消') : ''}${button('save-api', '保存服务', '', 'pref-primary')}</div>`
      el('apiKey').value = data.apiKey
      for (const key of ['name', 'protocol', 'baseUrl', 'apiKey']) {
        el(key).oninput = event => {
          if(key==='baseUrl'&&data.baseUrl!==event.target.value){
            data.modelInputs=Object.create(null)
            selections()
          }
          data[key] = event.target.value
          if (key === 'apiKey' && data.clearKey) el('clearKey').checked = data.clearKey = false
        }
      }
      if (data.hasKey) el('clearKey').onchange = event => {
        data.clearKey = event.target.checked
        if (data.clearKey) el('apiKey').value = data.apiKey = ''
      }
      click('eye', () => { el('apiKey').type = el('apiKey').type === 'password' ? 'text' : 'password' })
      el('vendor').onchange = event => {
        const provider = vendors.find(p => p.id === event.target.value)
        draft = { ...fresh(provider), id: data.id, hasKey: data.hasKey }
        draw()
      }
      function selections() {
        const box=el('selections'), scroll=box.scrollTop
        const compatible=['chat','responses'].includes(data.protocol)
        const modes={auto:'自动识别',openai:'OpenAI · 可关闭',effort:'OpenAI · 仅强度',
          ...(data.protocol==='chat'?{thinking:'thinking.type',enable_thinking:'enable_thinking',template:'chat_template_kwargs'}:{}),none:'不发送参数'}
        box.innerHTML=data.models.length ? `<div class="pref-alias-head"><span>模型 ID</span><span>模型昵称</span>${compatible?'<span>推理接口</span>':''}<span>工作区看图</span></div>`+
          data.models.map((id,i)=>`<div class="pref-alias-row">
            <span class="cut" title="${esc(id)}">${esc(id)}</span>
            <input type="text" data-pref-alias="${i}" aria-label="${esc(id)} 的模型昵称" value="${esc(data.modelAliases[id])}" maxlength="64" autocomplete="off" spellcheck="false" placeholder="${defaultAlias(i)}">
            ${compatible?select('thinking-'+i,modes,data.modelThinking[id]||'auto',id+' 的推理接口'):''}
            ${select('vision-'+i,{auto:({image:'自动 · API',text:'自动 · 本机'})[data.modelInputs[id]]||'自动',direct:'API 直读',local:'本机识别'},data.modelVision[id]||'auto',id+' 的工作区看图方式')}
            <button type="button" class="pref-tool" data-pref-remove="${i}" title="移除 ${esc(id)}" aria-label="移除 ${esc(id)}">${icon('x',14)}</button>
          </div>`).join('')+'<small>切换模型时只显示昵称，留空使用自动编号。请求仍使用左侧的模型 ID。'+
          (compatible?'仅当服务商要求其他参数格式时，更改推理接口。':'')+'</small>' : ''
        box.classList.toggle('pref-with-thinking',compatible)
        box.scrollTop=scroll
        for(const input of box.querySelectorAll('[data-pref-alias]')){
          const i=input.dataset.prefAlias,id=data.models[i]
          input.oninput=()=>{data.modelAliases[id]=input.value}
          if(compatible)el('thinking-'+i).onchange=e=>{data.modelThinking[id]=e.target.value}
          el('vision-'+i).onchange=e=>{data.modelVision[id]=e.target.value}
        }
        all('[data-pref-remove]').forEach(btn => {
          btn.onclick = () => {
            data.models.splice(+btn.dataset.prefRemove, 1)
            catalog()
          }
        })
      }
      el('protocol').onchange=()=>{
        data.protocol=el('protocol').value
        data.modelThinking=Object.create(null)
        data.modelInputs=Object.create(null)
        selections()
      }
      function catalog(updateSelection=true) {
        const filter = el('filter').value.trim().toLowerCase()
        const options = data.choices.filter(id => id.toLowerCase().includes(filter))
        const selected = new Set(data.models)
        el('model-count').textContent = `模型 · 已选 ${selected.size} 个`
        if(updateSelection)selections()
        const box = el('catalog'), scroll = box.scrollTop
        box.innerHTML = options.slice(0, 300).map((id, i) =>
          `<label class="pref-check"><input type="checkbox" value="${i}" ${selected.has(id) ? 'checked' : ''}><span>${esc(id)}</span></label>`).join('')
        box.scrollTop = scroll
        box.onchange = event => {
          const id = options[+event.target.value]
          if (event.target.checked) selected.add(id)
          else selected.delete(id)
          data.models = [...selected]
          catalog()
        }
        el('model-help').textContent = options.length > 300 ? '仅展示前 300 个匹配项，可继续筛选。'
          : data.fetched ? '可勾选多个模型，也可手动添加。' : '示例 ID 仅供参考。使用账号实际支持的模型，可用逗号分隔多个 ID。'
      }
      catalog()
      el('filter').oninput = () => catalog(false)
      const add = () => {
        const ids = el('filter').value.split(/[,，\s]+/).filter(Boolean)
        if (!ids.length) return el('filter').focus()
        data.models = [...new Set([...data.models, ...ids])]
        data.choices = [...new Set([...ids, ...data.choices])]
        el('filter').value = ''
        catalog()
      }
      el('filter').onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); add() }
      }
      click('add-id', add)
      const payload = () => {
        const { choices, fetched, hasKey, ...body } = data
        if (!body.baseUrl.trim()) throw new Error('请填写 API 基础地址')
        if (!URL.canParse(body.baseUrl)) throw new Error('API 基础地址无效')
        for(const key of ['modelAliases','modelThinking','modelVision','modelInputs']){
          body[key]=Object.fromEntries(body.models.map(id=>[id,data[key][id]?.trim()]).filter(([,value])=>value))
        }
        return body
      }
      click('fetch', async btn => {
        const body = payload()
        btn.disabled = true
        btn.textContent = '正在获取…'
        try {
          const result = await api('models', {...body,includeInputs:true})
          const models=Array.isArray(result)?result:result.models
          if (!alive() || rev !== request || body.baseUrl !== data.baseUrl || body.protocol !== data.protocol) return
          data.modelInputs=Object.assign(Object.create(null),result.inputs)
          data.choices = [...new Set([...data.models, ...models])]
          data.fetched = true
          el('filter').value = ''
          catalog()
          toast(`获取到 ${models.length} 个模型`)
        } finally {
          btn.disabled = false
          btn.innerHTML = icon('refresh', 16) + '获取模型'
        }
      })
      if (list.length) click('cancel-api', () => { draft = null; draw() })
      click('save-api', async btn => {
        const body = payload()
        if (!body.models.length) throw new Error('请先勾选模型，或输入模型 ID 后点击添加')
        btn.disabled = true
        try {
          await sync(await api('connect', body))
          toast('已更新模型选择列表')
        } finally { btn.disabled = false }
      })
    }
    draw()
  }

  function models(alive) {
    const path = () => s.modelPath || state.root + '\\models\\' + defaultFile
    panel.innerHTML = `${modelPicker()}<h3>主模型服务</h3><div id="pref-engine"></div><h3>本地权重</h3>
      <p class="pref-intro">可添加一个与 llama.cpp 兼容的自定义 GGUF，在模型列表中单独选择。不会更改现有模型文件。</p>
      <div class="pref-inline"><input id="pref-path" spellcheck="false" aria-label="GGUF 模型路径" placeholder="${esc(path())}" value="${esc(s.modelPath)}">
      ${button('browse', '浏览', 'folderOpen')}</div>
      <div class="pref-actions">${button('default-model', '恢复内置模型')}${button('use-model', '使用此文件', '', 'pref-primary')}</div>
      <h3>模型管理</h3>
      ${row('记忆与资料', button('to-memory', '管理'), '管理评分的参考范围，添加或更新本地资料。')}
      ${row('API 服务', button('to-api', '接入'), '连接云端模型或本机其他推理服务。')}`
    bindModel()
    const input = el('path')
    function pathButtons() {
      el('use-model').disabled = !input.value.trim() || input.value.trim() === s.modelPath || !!engine.pending
      el('default-model').disabled = !s.modelPath || !!engine.pending
      el('browse').disabled = !!engine.pending
    }
    input.oninput = pathButtons
    async function run(action) {
      if (engine.pending) return
      if (!s.modelPath && !state.communityInstalled) {
        el('engine').innerHTML = '<div class="pref-engine"><strong>GLM-3.5 Luna</strong><small>Luna 随对话自动启动。若要使用 Sol，可运行程序目录中的 Install-Models.cmd 安装权重。也可以在下方选择自定义 GGUF。</small></div>'
        pathButtons()
        return
      }
      engine.pending = action
      engine.error = ''
      engine.redraw?.()
      try {
        const status = await api('local', { action })
        engine.status = { ...engine.status, ...status }
      } catch (err) { engine.error = err.message }
      finally { engine.pending = ''; engine.redraw?.() }
    }
    engine.redraw = () => {
      if (!alive()) return
      const { status: data, pending, error } = engine
      const changed = data?.running && data.modelPath && data.modelPath.toLowerCase() !== path().toLowerCase()
      const label = { Start: '正在启动…', Stop: '正在停止…', Status: '正在检查…' }[pending] ||
        (error ? '操作未完成' : data?.ready ? '运行中' : data?.running ? '加载中' : data?.installed ? '已停止' : '尚未安装')
      const detail = data?.ready ? [data.backend, fmt(data.context||s.context)+' token', fileName(data.modelPath || path())].filter(Boolean).join(' · ') : 'llama.cpp · '+fmt(s.context)+' token'
      const stop = data?.running && !changed
      el('engine').innerHTML = `<div class="pref-engine"><div class="pref-between"><span><i class="pref-dot ${data?.ready && !pending && !error ? 'ready' : ''}"></i>${label}</span>${tool('status', 'refresh', '刷新状态')}</div>
        <strong>${esc(s.modelPath ? fileName(s.modelPath) : 'GLM-3.5 Sol')}</strong>
        <small>${esc(detail)}</small>
        ${error ? `<small class="pref-danger">${esc(error)}</small>` : ''}
        ${changed ? '<small>已选择新文件，当前进程仍在使用旧模型。</small>' : ''}
        ${!pending && !data?.installed && !data?.running && !s.modelPath ? '<small>缺少本机模型或推理组件，请从离线安装包补齐。程序不会联网下载。</small>' : ''}
        <div class="pref-actions">${changed ? button('stop-old', '停止旧模型') : ''}${button('engine-action', stop ? '停止服务' : changed ? '切换模型' : '启动服务', stop ? 'stop' : 'play', 'pref-primary')}</div></div>`
      pathButtons()
      el('status').disabled = el('engine-action').disabled = !!pending
      click('status', () => run('Status'))
      click('engine-action', () => run(stop ? 'Stop' : 'Start'))
      if (changed) {
        el('stop-old').disabled = !!pending
        click('stop-old', () => run('Stop'))
      }
    }
    async function selectFile(value) {
      const fallback = state.communityInstalled ? 'heretic' : 'luna'
      if(await save({modelPath:value,model:value?'local':s.model==='local'?fallback:s.model})&&alive()){
        el('model').closest('.pref-row').outerHTML = modelPicker()
        bindModel()
        input.value = s.modelPath
        input.placeholder = path()
        await run('Status')
      }
    }
    click('use-model', () => selectFile(input.value.trim()))
    click('default-model', () => selectFile(''))
    click('browse', async () => {
      const picked = await nativePick('model')
      if (!alive()) return
      if (picked) await selectFile(picked)
      else {
        input.focus()
        if (!window.chrome?.webview) toast('浏览器模式下请手动输入本机 GGUF 的完整路径')
      }
    })
    click('to-memory', () => show('memory'))
    click('to-api', () => show('api'))
    if (engine.pending) engine.redraw()
    else run('Status')
  }
}
