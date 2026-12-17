import {lightbox} from './lightbox.mjs'

const labels=['海报','室内设计','徽标','插画','职业形象照','图标','产品照','周边商品','信息图','宣传单','设计图','水彩','静物','日用品','陶艺']
const categories=labels.map((label,i)=>({label,id:i+1,src:"/assets/gallery/"+(i+1)+".svg"}))
const usageKey='gallery:localTemplateUsage:v1'

export function mountGallery({container,icon,esc,toast,api,open,run,generate,imageURL,imageBlob,modelButton,blocked,mic,onExit,onReference}){
  const lifetime=new AbortController()
  const signal=lifetime.signal
  const find=selector=>container.querySelector(selector)
  const action=(key,title,inner,cls='')=>`<button type="button" data-gallery="${key}" class="${cls}" title="${title}" aria-label="${title}">${inner}</button>`
  const usage=Object.create(null)
  try{Object.assign(usage,JSON.parse(localStorage.getItem(usageKey)||'{}'))}catch{}
  const record=id=>{
    if(!id)return
    usage[id]=(Number(usage[id])||0)+1
    try{localStorage.setItem(usageKey,JSON.stringify(usage))}catch{}
  }
  let tab='templates',template=null,file=null,originalURL='',scale=0,job,revision=0,preview
  let images=[],urlObserver
  const urls=new Map()
  container.tabIndex=-1
  container.innerHTML=`<div class="gal-scroll">
      <h1>图像</h1>
      <div class="gal-tabs" role="tablist" aria-label="图像分类">
        <button type="button" role="tab" data-tab="templates" aria-controls="gal-grid">模板</button>
        <button type="button" role="tab" data-tab="popular" aria-controls="gal-grid">热门</button>
        <button type="button" role="tab" data-tab="mine" aria-controls="gal-grid">我的图像</button>
      </div>
      <div id="gal-grid" role="tabpanel"></div>
    </div>
    <form class="gal-composer">
      <div class="gal-tray" hidden>
        <button type="button" data-gallery="source" aria-label="预览原图并调整放大倍数" title="在高清化编辑器中打开"><img alt="原图"></button>
        ${action('detach','移除原图',icon('x',13))}
        ${action('reference','带入当前对话，编辑图片或参考画风','用作参考')}
        <button type="button" data-gallery="clearTemplate" title="移除模板"><span class="cut"></span>${icon('x',12)}</button>
        <span class="spacer"></span>
        <select aria-label="放大倍数" title="放大倍数">
          <option value="0">自动</option>
          ${[2,3,4,5,6,7,8].map(n=>`<option value="${n}">${n}×</option>`).join('')}
        </select>
        ${action('editor','手动调整与对比',icon('sliders',16))}
      </div>
      <div class="gal-line">
        ${action('add','添加原图',icon('addThin',19))}
        <input type="text" aria-label="描述新图像" placeholder="描述新图像" maxlength="1600" autocomplete="off">
        <span class="gal-model">${modelButton()}</span>
        ${action('mic','语音输入',icon('microphone',17))}
        <button type="submit" class="gal-send" title="高清化" aria-label="高清化" disabled>${icon('up',18)}</button>
      </div>
      <div class="gal-progress" role="status" hidden></div>
      <progress value="0" max="1" hidden aria-label="处理进度"></progress>
    </form>
    <input type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/bmp" hidden>
    <div class="gal-drop" hidden>${icon('picture',25)}松开以添加原图</div>`
  const scroll=find('.gal-scroll'),grid=find('#gal-grid'),form=find('form'),tray=find('.gal-tray')
  const picker=find('[type=file]'),input=find('[type=text]'),submit=find('.gal-send')
  const bar=find('progress'),select=find('select'),overlay=find('.gal-drop')
  const get=key=>find('[data-gallery="'+key+'"]')
  const tabs=[...container.querySelectorAll('[data-tab]')]

  function releaseImages(){
    urlObserver?.disconnect()
    for(const url of urls.values())URL.revokeObjectURL(url)
    urls.clear()
    images=[]
  }
  async function loadImage(el,generation){
    const id=el.dataset.image
    try{
      const url=await imageURL(id)
      if(signal.aborted||generation!==revision||!grid.contains(el)){URL.revokeObjectURL(url);return}
      urls.set(id,url)
      el.querySelector('img').src=url
      el.disabled=false
    }catch{
      if(generation===revision){
        el.classList.add('gal-broken')
        el.querySelector('.gal-label').textContent='读取失败'
        el.disabled=false
      }
    }
  }
  async function render(next=tab){
    if(signal.aborted)return
    const generation=++revision
    releaseImages()
    if(next!==tab)scroll.scrollTop=0
    tab=next
    for(const button of tabs){
      const selected=button.dataset.tab===tab
      button.setAttribute('aria-selected',String(selected))
      button.tabIndex=selected?0:-1
    }
    if(job&&!file){
      if(!find('drawing-wait'))grid.innerHTML='<drawing-wait></drawing-wait>'
      return
    }
    if(tab!=='mine'){
      const list=categories.slice()
      if(tab==='popular')list.sort((a,b)=>(usage[b.id]||0)-(usage[a.id]||0))
      grid.innerHTML=(tab==='popular'?'<div class="gal-note">按本机模板使用次数排序</div>':'')+list.map(c=>
        `<button type="button" class="gal-card" data-template="${c.id}" aria-label="${c.label}模板" aria-pressed="${template===c}" title="使用${c.label}风格生成图片">
          <img alt="" src="${c.src}" draggable="false">${c.id>10?`<span class="gal-label">${c.label}</span>`:''}
        </button>`).join('')
      return
    }
    grid.innerHTML='<div class="gal-empty" role="status">正在读取本机图像…</div>'
    try{
      const data=await api('listImages',{},signal)
      if(signal.aborted||generation!==revision)return
      images=data
      if(!images.length){
        grid.innerHTML=`<div class="gal-empty">${icon('picture',32)}<strong>还没有图像</strong>本机生成和高清化的图片会保存在这里。${action('editor','选择图片','选择图片')}</div>`
        return
      }
      grid.innerHTML=images.map(m=>`<button type="button" class="gal-card gal-photo" data-image="${esc(m.id)}" aria-label="查看 ${esc(m.name)}" title="${esc(m.name)} · ${esc(m.width)} × ${esc(m.height)}" disabled>
        <img alt="" decoding="async" draggable="false"><span class="gal-label cut">${esc(m.name)}</span>
      </button>`).join('')
      urlObserver=new IntersectionObserver(entries=>{
        for(const item of entries)if(item.isIntersecting){
          urlObserver.unobserve(item.target)
          void loadImage(item.target,generation)
        }
      },{root:scroll,rootMargin:'250px'})
      for(const el of grid.querySelectorAll('[data-image]'))urlObserver.observe(el)
    }catch(e){
      if(!signal.aborted&&generation===revision)grid.innerHTML=`<div class="gal-empty">${esc(e.message)}${action('reload','重新加载','重新加载')}</div>`
    }
  }
  function refresh(){
    const busy=!!job
    submit.disabled=!busy&&(!!blocked()||!file&&!input.value.trim())
    submit.title=busy?'停止处理':blocked()||(file?'高清化':'生成图片')
    submit.setAttribute('aria-label',submit.title)
    submit.innerHTML=busy?icon('stop',13):icon('up',18)
    input.readOnly=busy
    input.placeholder=busy?'正在处理…':file?'让图片变清晰，可指定 2 到 8 倍':template?'描述你想要的'+template.label:'描述新图像'
    bar.hidden=!busy||!file
    find('.gal-progress').hidden=!busy||!file
    if(!busy)find('.gal-progress').textContent=''
    tray.hidden=!file&&!template
    get('source').hidden=get('detach').hidden=!file
    get('reference').hidden=!onReference||!file||!/^image\/(png|jpeg|webp)$/i.test(file.type)
    select.hidden=get('editor').hidden=!file
    get('clearTemplate').hidden=!template||!!file
    get('clearTemplate').querySelector('span').textContent=template?.label||''
    for(const button of container.querySelectorAll('[data-template]'))button.setAttribute('aria-pressed',String(Number(button.dataset.template)===template?.id))
    for(const el of form.querySelectorAll('[data-gallery],select'))el.disabled=busy
    get('mic').disabled=busy||!!blocked()
    get('mic').title=blocked()||'语音输入'
    for(const button of [get('mic'),submit])button.toggleAttribute('data-occupied',!!blocked())
    select.value=String(scale)
    scroll.style.paddingBottom=(form.offsetHeight+36)+'px'
  }
  function setFile(next){
    if(job)return
    if(next&&!/^image\/(png|jpeg|webp|avif|bmp)$/i.test(next.type)){toast('请选择 PNG、JPG、WebP、AVIF 或 BMP 图片。');return}
    if(originalURL)URL.revokeObjectURL(originalURL)
    if(next)template=null
    file=next
    originalURL=file?URL.createObjectURL(file):''
    if(originalURL)get('source').querySelector('img').src=originalURL
    else get('source').querySelector('img').removeAttribute('src')
    if(!file&&!template)scale=0
    refresh()
    input.focus()
  }
  function choose(){
    picker.value=''
    picker.click()
  }
  async function edit(source=file){
    const chosen=template?.id
    await open({file:source||undefined,scale:scale||2})
    if(signal.aborted)return
    const dialog=document.querySelector('#upscale')
    if(!dialog){if(tab==='mine')void render();return}
    dialog.addEventListener('close',()=>{
      if(chosen&&!dialog.querySelector('.up-new')?.hidden)record(chosen)
      if(tab==='mine')void render()
    },{signal,once:true})
  }
  async function send(){
    if(job){job.abort();return}
    if(blocked()){toast(blocked());return}
    if(!file&&!input.value.trim()){input.focus();return}
    if(!file){
      record(template?.id)
      try{await generate({prompt:input.value.trim(),template:template?.label})}
      catch(error){toast(error.message)}
      return
    }
    const current=job=new AbortController()
    const chosen=template?.id
    const prompt=[scale?`放大 ${scale} 倍`:'',input.value.trim()||'让图片变清晰'].filter(Boolean).join('，')
    bar.value=0
    refresh()
    try{
      await run({file,prompt,signal:current.signal,onProgress:n=>{
        if(job!==current)return
        bar.value=n
        find('.gal-progress').textContent=`正在高清化 ${Math.round(n*100)}%`
      }})
      if(signal.aborted||current.signal.aborted)return
      record(chosen)
      job=null
      input.value=''
      template=null
      setFile(null)
      scroll.scrollTop=0
      await render('mine')
    }catch(e){
      if(!signal.aborted&&!current.signal.aborted)toast(e.message)
    }finally{
      if(job===current){job=null;if(!signal.aborted){refresh();if(!file)void render()}}
    }
  }
  async function loadOriginal(id,img){
    if(imageBlob)return imageBlob(id)
    // A local blob is displayable under img-src but not fetchable under
    // connect-src. Reuse the decoded preview without relaxing the host CSP.
    await img.decode()
    const surface=new OffscreenCanvas(img.naturalWidth,img.naturalHeight)
    surface.getContext('2d').drawImage(img,0,0)
    return surface.convertToBlob({type:'image/png'})
  }
  function showImage(id){
    const choices=images.map(item=>({...item,url:urls.get(item.id),load:()=>imageURL(item.id)}))
    preview=lightbox(choices,choices.findIndex(item=>item.id===id),{
      reference:onReference?async(item,img,viewer)=>{
        const blob=await loadOriginal(item.id,img)
        if(viewer.open&&!signal.aborted)await onReference(new File([blob],item.name,{type:blob.type||'image/png'}),'')
      }:undefined,
      async remove(item){
        await api('removeImage',{id:item.id})
        if(!signal.aborted)void render()
      },
      async reuse(item,img,viewer){
        const blob=await loadOriginal(item.id,img)
        if(!viewer.open||signal.aborted)return
        viewer.close()
        await edit(new File([blob],item.name,{type:blob.type||'image/png'}))
      },
      closed(viewer){if(preview===viewer)preview=null}
    })
  }

  async function click(e){
    const b=e.target.closest('button')
    if(!b)return
    if(b.closest('.gal-model'))return
    if(b.dataset.tab){void render(b.dataset.tab);return}
    if(b.dataset.image){showImage(b.dataset.image);return}
    if(b.dataset.template&&!job){
      if(file){toast('请先移除原图再选择生图模板。');return}
      const next=categories[Number(b.dataset.template)-1]
      template=template===next?null:next
      refresh()
      input.focus()
      return
    }
    switch(b.dataset.gallery){
      case 'add':choose();break
      case 'detach':setFile(null);break
      case 'reference':if(file&&!job)await onReference(file,input.value.trim());break
      case 'clearTemplate':template=null;if(!file)scale=0;refresh();input.focus();break
      case 'source':
      case 'editor':await edit();break
      case 'reload':void render();break
      case 'mic':input.focus();await mic(input);break
    }
  }
  const listen=(type,fn)=>container.addEventListener(type,fn,{signal})
  listen('click',e=>click(e).catch(err=>toast(err.message)))
  listen('submit',e=>{e.preventDefault();void send()})
  listen('input',e=>{
    if(e.target===input)submit.disabled=!!blocked()||!job&&!file&&!input.value.trim()
    if(e.target===select)scale=Number(select.value)
  })
  listen('change',e=>{
    if(e.target===picker&&picker.files[0]){
      setFile(picker.files[0])
    }
  })
  listen('keydown',e=>{
    if(e.isComposing)return
    const index=tabs.indexOf(e.target)
    if(index!==-1&&['ArrowRight','ArrowLeft'].includes(e.key)){
      e.preventDefault()
      const next=tabs[(index+(e.key==='ArrowRight'?1:2))%3]
      next.click();next.focus()
    }
    if(e.key==='Escape'&&document.querySelector('#popup:not([hidden])')===null){
      e.stopPropagation()
      if(job)job.abort()
      else onExit()
    }
  })
  document.addEventListener('paste',e=>{
    if(job||document.querySelector('dialog[open]'))return
    const source=[...e.clipboardData.files].find(f=>f.type.startsWith('image/'))
    if(source){e.preventDefault();e.stopPropagation();setFile(source)}
  },{signal,capture:true})
  listen('dragover',e=>{
    e.stopPropagation();e.preventDefault()
    if(!job&&e.dataTransfer.types.includes('Files'))overlay.hidden=false
  })
  listen('dragleave',e=>{if(!container.contains(e.relatedTarget))overlay.hidden=true})
  listen('drop',e=>{
    e.stopPropagation();e.preventDefault();overlay.hidden=true
    if(!job&&e.dataTransfer.files.length)setFile(e.dataTransfer.files[0])
  })
  refresh()
  void render()
  container.focus({preventScroll:true})
  const cleanup=()=>{
    lifetime.abort()
    job?.abort()
    preview?.close()
    releaseImages()
    if(originalURL)URL.revokeObjectURL(originalURL)
    container.replaceChildren()
  }
  cleanup.refresh=refresh
  return cleanup
}
