const strokes={
  edit:'M15 5l4 4M4 20l4.6-1 11.1-11a2.9 2.9 0 0 0-4.1-4.1l-11 11L4 20Z',
  send:'M12 20V4M5 11l7-7 7 7',
  close:'M5 5l14 14M19 5 5 19',download:'M12 3v11m-5-5 5 5 5-5M4 13v4c0 2 1 3 3 3h10c2 0 3-1 3-3v-4',
  previous:'M10 5 3 12l7 7M4 12h17',next:'M14 5l7 7-7 7M3 12h17',
  minus:'M5 12h14',plus:'M4 12h16M12 4v16',more:'M5 12h.2M12 12h.2M19 12h.2'
}
function control(name,label){
  return `<button type="button" data-lb="${name}" aria-label="${label}" title="${label}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="${name==='more'?3.4:1.6}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${strokes[name]}"/></svg></button>`
}

export function previewAttachments(files,index,onEdit){
  const photos=files.filter(f=>f?.url?.startsWith('data:image/'))
  const selected=photos.indexOf(files[index])
  if(selected>=0)return lightbox(onEdit?photos.map((p,i)=>({...p,id:String(i),kind:'attachment'})):photos,selected,{onEdit})
}

function downloadName(name,url) {
  const ext=url.startsWith('data:image/jpeg;')?'jpg':url.startsWith('data:image/webp;')?'webp':'png'
  const stem=(name||'图像').split(/[\\/]/).pop().replace(/\.(png|webp|jpe?g)$/i,'')
    .replace(/[<>:"|?*\p{Cc}\u202a-\u202e\u2066-\u2069]/gu,'').trim().slice(0,150)
  return (stem||'图像')+'.'+ext
}

export function lightbox(items,index=0,{remove,reuse,reference,closed,onEdit}={}){
  if(!items[index])return
  const viewer=document.createElement('dialog')
  viewer.className='lightbox'
  viewer.setAttribute('aria-label','图像预览')
  viewer.innerHTML=`<div class="lb-stage"><img draggable="false" alt="" hidden></div>
    <div class="lb-indicator" role="status">正在加载图像…</div>
    <div class="lb-toolbar">${onEdit?control('edit','框选编辑'):''}${remove||reuse?control('more','图像信息与更多操作'):''}${control('download','下载图像')}${control('close','关闭预览')}</div>
    ${control('previous','上一张')}${control('next','下一张')}
    <div class="lb-zoom">${control('minus','缩小')}<button type="button" data-lb="reset" title="重置缩放" aria-label="重置缩放">100%</button>${control('plus','放大')}</div>
    <div class="lb-menu" hidden>
      <strong></strong><small></small><p></p>
      <details><summary>绘图提示词</summary><div></div></details>
      ${reference?'<button type="button" data-lb="reference">在对话中用作参考</button>':''}
      <button type="button" data-lb="reuse" data-gallery="reuse">继续高清化</button>
      <button type="button" data-lb="delete" data-gallery="delete">删除图像</button>
      <section hidden>从本机图集中永久删除这张图片？
        <div><button type="button" data-lb="cancel" data-gallery="cancel">取消</button><button type="button" data-lb="remove" data-gallery="remove">确认删除</button></div>
      </section>
      <span role="alert"></span>
    </div>`
  const q=selector=>viewer.querySelector(selector)
  const get=name=>q('[data-lb="'+name+'"]')
  const img=q('img'),menu=q('.lb-menu'),confirm=q('.lb-menu section'),note=q('.lb-indicator')
  const previous=get('previous'),next=get('next'),more=get('more')
  const edit=get('edit')
  let region
  let scale=1,x=0,y=0,drag,serial=0,release,downloaded=false,ready=false,busy=false
  const clamp=(n,low,high)=>Math.max(low,Math.min(high,n))
  function paint(){
    const maxX=img.offsetWidth*Math.max(0,scale-1)/2,maxY=img.offsetHeight*Math.max(0,scale-1)/2
    x=clamp(x,-maxX,maxX)
    y=clamp(y,-maxY,maxY)
    img.style.transform=`translate3d(${x}px,${y}px,0) scale(${scale})`
    img.classList.toggle('zoomed',scale>1)
    get('reset').textContent=Math.round(scale*100)+'%'
    get('minus').disabled=scale<=.25||!ready
    get('plus').disabled=scale>=8||!ready
    get('reset').disabled=!ready
  }
  function zoom(amount,offsetX=0,offsetY=0){
    if(!ready||region)return
    const value=clamp(Math.round(amount*100)/100,.25,8)
    x=offsetX-(offsetX-x)*value/scale
    y=offsetY-(offsetY-y)*value/scale
    scale=value
    paint()
  }
  function options(open){
    menu.hidden=!open
    more?.setAttribute('aria-expanded',String(open))
    confirm.hidden=true
    q('.lb-menu [role=alert]').textContent=''
    get('reuse').hidden=!reuse||!ready
    get('delete').hidden=!remove
    if(!open)return
    const m=items[index]
    q('.lb-menu strong').textContent=m.name||'图像'
    q('.lb-menu small').textContent=[m.width&&m.height?m.width+' × '+m.height:'',m.model||'',m.steps?m.steps+' 步':'',m.seed!=null?'种子 '+m.seed:'',m.scale>1?m.scale+'×':''].filter(Boolean).join(' · ')
    q('.lb-menu p').textContent=m.description||''
    q('.lb-menu details').hidden=!m.prompt
    q('.lb-menu details').open=false
    q('.lb-menu details div').textContent=m.prompt||''
  }
  async function show(i){
    if(busy||region||!items[i])return
    index=i
    const n=++serial,item=items[i]
    drag=null;ready=false;x=0;y=0;scale=1
    previous.hidden=i===0
    next.hidden=i===items.length-1
    options(false)
    if(edit)edit.hidden=true
    get('download').disabled=true
    img.hidden=true
    img.classList.remove('dragging')
    img.removeAttribute('src')
    release?.();release=null;downloaded=false
    note.textContent='正在加载图像…';note.hidden=false
    paint()
    try{
      const url=item.url||await item.load()
      const dispose=item.url?null:()=>URL.revokeObjectURL(url)
      if(!viewer.open||n!==serial){dispose?.();return}
      release=dispose
      if(!/^blob:|^data:image\/(?:jpeg|png|webp);base64,/i.test(url))throw Error('不支持的图片来源。')
      img.src=url
      img.alt=item.name||'图像 '+(index+1)
      await img.decode()
      if(n!==serial||!viewer.open)return
      img.style.setProperty('--image-ratio',img.naturalWidth/img.naturalHeight)
      ready=true
      img.hidden=false
      note.hidden=true
      get('download').disabled=false
      if(edit)edit.hidden=!['generation','attachment'].includes(item.kind)||!item.id
      if(!menu.hidden)options(true)
      paint()
    }catch{
      if(n===serial&&viewer.open)note.textContent='图片已移除或无法读取。'
    }
  }
  function save(){
    if(!ready)return
    const a=document.createElement('a')
    a.download=downloadName(items[index].name,img.src)
    a.href=img.src
    a.click()
    if(release&&!downloaded){
      downloaded=true
      const revoke=release
      release=()=>setTimeout(revoke,30000)
    }
  }
  async function modify(isDelete,use= reuse){
    if(busy)return
    busy=true
    menu.inert=true
    try{
      const item=items[index]
      if(isDelete)await remove(item)
      else await use(item,img,viewer)
      viewer.close()
    }catch(err){
      if(viewer.open)q('.lb-menu [role=alert]').textContent=err.message
    }finally{busy=false;menu.inert=false}
  }
  viewer.onclick=e=>{
    e.stopPropagation()
    if(region)return
    const op=e.target.closest('[data-lb]')?.dataset.lb
    if(!menu.hidden&&!menu.contains(e.target)&&!op){options(false);return}
    if(op!=='more'&&!menu.contains(e.target))options(false)
    switch(op){
      case 'edit':{
        if(!ready||!edit||edit.hidden)return
        const old={scale,x,y}
        scale=1;x=0;y=0
        paint()
        region=regionEditor(viewer,img,items[index].id,onEdit,()=>{
          region=null
          scale=old.scale;x=old.x;y=old.y
          paint()
          edit.focus({preventScroll:true})
        })
        break
      }
      case 'close':viewer.close();break
      case 'previous':void show(index-1);break
      case 'next':void show(index+1);break
      case 'download':save();break
      case 'plus':zoom(scale+.25);break
      case 'minus':zoom(scale-.25);break
      case 'reset':zoom(1);break
      case 'more':options(menu.hidden);break
      case 'reuse':void modify(false);break
      case 'reference':void modify(false,reference);break
      case 'delete':confirm.hidden=false;get('cancel').focus();break
      case 'cancel':confirm.hidden=true;get('delete').focus();break
      case 'remove':void modify(true);break
      default:if(e.target===viewer||e.target===q('.lb-stage'))viewer.close()
    }
  }
  viewer.oncancel=e=>{
    if(region){e.preventDefault();region.cancel();return}
    if(!menu.hidden){e.preventDefault();options(false);more.focus()}
  }
  viewer.onkeydown=e=>{
    e.stopPropagation()
    if(region)return
    if(e.isComposing||!menu.hidden)return
    if(e.key==='ArrowLeft')void show(index-1)
    else if(e.key==='ArrowRight')void show(index+1)
    else if(e.key==='+'||e.key==='=')zoom(scale+.25)
    else if(e.key==='-')zoom(scale-.25)
    else if(e.key==='0')zoom(1)
    else return
    e.preventDefault()
  }
  const origin=e=>[e.clientX-innerWidth/2,e.clientY-innerHeight/2]
  viewer.addEventListener('wheel',e=>{
    if(!menu.hidden||region)return
    e.preventDefault()
    if(e.deltaY)zoom(scale*(e.deltaY<0?1.12:1/1.12),...origin(e))
  },{passive:false})
  img.ondblclick=e=>zoom(scale===1?2:1,...origin(e))
  img.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||scale<=1)return
    drag={id:e.pointerId,x:e.clientX-x,y:e.clientY-y}
    img.setPointerCapture(e.pointerId)
    img.classList.add('dragging')
  }
  img.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return
    x=e.clientX-drag.x;y=e.clientY-drag.y
    paint()
  }
  img.onlostpointercapture=()=>{drag=null;img.classList.remove('dragging')}
  const observer=new ResizeObserver(paint)
  viewer.onclose=()=>{
    region?.dispose()
    serial++
    observer.disconnect()
    release?.();release=null
    const toast=q('#toast')
    if(toast)document.body.append(toast)
    viewer.remove()
    closed?.(viewer)
  }
  document.body.append(viewer)
  viewer.showModal()
  get('close').focus({preventScroll:true})
  observer.observe(img)
  void show(index)
  return viewer
}

// Keep the rectangle in image coordinates, independent of display scale, DPI
// and viewport changes. The editable overlay shares the image's exact bounds.
function regionEditor(viewer,img,imageId,onEdit,onCancel){
  const stage=img.parentElement
  const area=document.createElement('div')
  area.className='lb-region'
  area.tabIndex=0
  area.setAttribute('role','group')
  area.setAttribute('aria-label','拖动框选。回车创建居中选区，方向键移动，Shift 加方向键调整大小。')
  area.style.setProperty('--image-ratio',img.naturalWidth/img.naturalHeight)
  const handles=['nw','n','ne','e','se','s','sw','w']
  area.innerHTML=`<div class="lb-selection" data-edge="move" hidden>
    ${handles.map(edge=>`<i data-edge="${edge}"></i>`).join('')}</div>`
  const box=area.firstElementChild
  const controls=document.createElement('div')
  controls.className='lb-region-ui'
  controls.innerHTML=`<div class="lb-region-head">
      <button type="button" data-lb="cancelEdit">取消</button>
      <strong>框选编辑</strong>
      <button type="button" data-lb="clearEdit" disabled>清除选区</button>
    </div>
    <div class="lb-region-bottom">
      <p role="status">拖动画框，选中想修改的部分。蓝色边缘会柔和过渡。</p>
      <div class="lb-region-prompt">
        <input type="text" aria-label="描述图片修改" maxlength="1000" autocomplete="off" placeholder="描述修改，例如移除路牌，或加一棵树">
        ${control('send','发送修改')}
      </div>
    </div>`
  stage.append(area)
  viewer.append(controls)
  viewer.classList.add('lb-editing')
  const status=controls.querySelector('p'),input=controls.querySelector('input')
  const btn=id=>controls.querySelector('[data-lb="'+id+'"]')
  const clear=btn('clearEdit'),send=btn('send')
  const guide=status.textContent
  let rect=null,gesture=null,pending=false
  function issue(){
    if(!rect)return guide
    if(rect.w<.02||rect.h<.02)return '框选范围太小，请将宽和高都扩大至图片的 2% 以上。'
    if(rect.w*rect.h>.8)return '请缩小范围，选区最多可覆盖图片的 80%。'
    return ''
  }
  function update(error){
    const reason=issue()
    box.hidden=!rect
    if(rect){
      const {x,y,w,h}=rect
      Object.assign(box.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'})
      box.classList.toggle('invalid',!!reason)
    }
    status.textContent=error||reason||'拖动选区移动，拖动边缘调整。也可重新框选。'
    status.classList.toggle('warning',!!error||!!rect&&!!reason)
    clear.disabled=!rect||pending
    send.disabled=!!reason||!input.value.trim()||pending||!!gesture
  }
  const normalized=value=>Math.max(0,Math.min(1,Math.round(value*1e6)/1e6))
  function setBounds(x1,y1,x2,y2){
    const x=normalized(Math.min(x1,x2)),y=normalized(Math.min(y1,y2))
    rect={x,y,w:normalized(Math.min(1-x,Math.abs(x2-x1))),h:normalized(Math.min(1-y,Math.abs(y2-y1)))}
    update()
  }
  function move(original,dx,dy){
    rect={...original,x:normalized(Math.min(1-original.w,original.x+dx)),y:normalized(Math.min(1-original.h,original.y+dy))}
    update()
  }
  function point(e){
    const bounds=area.getBoundingClientRect()
    const unit=n=>Math.max(0,Math.min(1,n))
    return {x:unit((e.clientX-bounds.left)/bounds.width),y:unit((e.clientY-bounds.top)/bounds.height)}
  }
  area.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0||pending||gesture)return
    const edge=e.target.dataset.edge
    const start=point(e)
    gesture={id:e.pointerId,edge,start,original:rect}
    area.focus({preventScroll:true})
    area.setPointerCapture(e.pointerId)
    if(!edge)setBounds(start.x,start.y,start.x,start.y)
    else update()
  }
  area.onpointermove=e=>{
    if(e.pointerId!==gesture?.id)return
    const {edge,start,original:r}=gesture
    const pos=point(e)
    if(!edge)setBounds(start.x,start.y,pos.x,pos.y)
    else if(edge==='move')move(r,pos.x-start.x,pos.y-start.y)
    else setBounds(edge.includes('w')?pos.x:r.x,edge.includes('n')?pos.y:r.y,
       edge.includes('e')?pos.x:r.x+r.w,edge.includes('s')?pos.y:r.y+r.h)
  }
  area.onpointerup=e=>{
    if(e.pointerId!==gesture?.id)return
    area.onpointermove(e)
    if(rect.w===0||rect.h===0)rect=gesture.original
    gesture=null
    update()
    if(!issue()&&e.pointerType==='mouse')input.focus({preventScroll:true})
  }
  area.onpointercancel=area.onlostpointercapture=e=>{
    if(e.pointerId!==gesture?.id)return
    rect=gesture.original
    gesture=null
    update()
  }
  area.onkeydown=e=>{
    if(gesture||pending||e.isComposing)return
    if(e.key==='Enter'||e.key===' '){
      e.preventDefault()
      if(!rect)setBounds(.3,.3,.7,.7)
      input.focus()
      return
    }
    if(!rect)return
    if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();clear.click();return}
    const dx=e.key==='ArrowRight'?.01:e.key==='ArrowLeft'?-.01:0
    const dy=e.key==='ArrowDown'?.01:e.key==='ArrowUp'?-.01:0
    if(!dx&&!dy)return
    e.preventDefault()
    if(!e.shiftKey)move(rect,dx,dy)
    else setBounds(rect.x,rect.y,Math.min(1,rect.x+Math.max(.02,rect.w+dx)),Math.min(1,rect.y+Math.max(.02,rect.h+dy)))
  }
  function dispose(){
    controls.remove()
    area.remove()
    viewer.classList.remove('lb-editing')
  }
  function cancel(){
    if(pending)return
    dispose()
    onCancel()
  }
  controls.onclick=e=>e.stopPropagation()
  btn('cancelEdit').onclick=cancel
  clear.onclick=()=>{rect=null;gesture=null;update();area.focus({preventScroll:true})}
  input.oninput=()=>update()
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){
      e.preventDefault()
      send.click()
    }
  }
  send.onclick=async()=>{
    if(send.disabled||pending||!rect||issue())return
    pending=true
    input.readOnly=true
    btn('cancelEdit').disabled=true
    update()
    status.textContent='正在提交修改…'
    try{
      const result=await onEdit(imageId,input.value.trim(),{...rect})
      if(result!==false){viewer.close();return}
      throw Error('未能提交修改，请稍后重试。')
    }catch(error){
      pending=false
      input.readOnly=false
      btn('cancelEdit').disabled=false
      update(error.message||'未能提交修改，请稍后重试。')
      input.focus()
    }
  }
  update()
  area.focus({preventScroll:true})
  return {cancel,dispose}
}
