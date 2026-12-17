import {openUpscale,upscaleImage} from './upscale.mjs'
import {lightbox} from './lightbox.mjs'
import {readScale,imageAlgorithm} from '/lib/image-tools.mjs'

function decode(payload,type='image/png'){
  const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(payload):Uint8Array.from(atob(payload),v=>v.charCodeAt(0))
  return new Blob([bytes],{type})
}
export function imageBridge({token,api,request,icon,toast,esc,log,protect}){
  const session=new Map()
  const previews=new Map()
  const label=(name,scale)=>(name||'图像').replace(/\.[^.]+$/,'')+'-'+scale+'x.png'
  async function save(blob,scale,name,signal){
    signal?.throwIfAborted()
    if(blob.size>64*1024*1024)throw Error('生成的 PNG 超出本机图库 64 MB 上限，请用较小倍率或单独下载。')
    const res=await fetch('/api/saveImage',{method:'POST',signal,headers:{Authorization:'Bearer '+token,
      'Content-Type':'image/png','X-Image-Scale':String(scale),'X-Image-Name':encodeURIComponent(label(name,scale).toWellFormed())},body:blob})
    const result=await res.json()
    if(!res.ok)throw Error(result.error||'保存图像失败。')
    return result
  }
  const imageURL=async id=>URL.createObjectURL(session.get(id)||await (await request('readImage',{id})).blob())
  function open({file,scale}={}){
    openUpscale({file,scale,icon,toast,preserveDetails:protect(),onResult:async (png,n)=>{
      await save(png,n,file?.name)
      toast('已保存到「我的图像」')
    }})
  }
  async function processFile(file,scale,quality,options){
    if(quality==='detail')return upscaleImage(file,scale,options)
    const {esrganImage}=await import('./esrgan.mjs')
    return esrganImage(file,scale,{...options,quality})
  }
  async function run({file,prompt,signal,onProgress}){
    const scale=readScale(prompt)
    const png=await processFile(file,scale,imageAlgorithm(prompt),{signal,onProgress,preserveDetails:protect()})
    return save(png,scale,file.name,signal)
  }
  async function handle(job,thread,signal,progress){
    let result,error
    try{
      const source=thread.messages.find(m=>m.id===job.sourceId)
      let file
      if(source?.image?.kind==='generation'){
        const m=source.image
        const blob=m.inline?decode(m.inline):await (await request('readImage',{id:m.id},signal)).blob()
        file=new File([blob],m.name,{type:'image/png'})
      }else{
        const item=source?.images?.[job.index]
        if(!item)throw Error('未找到本次任务的图片。')
        const [type,b64]=item.url.split(',')
        const blob=decode(b64,type.slice(5).split(';')[0])
        file=new File([blob],item.name,{type:blob.type})
      }
      const blob=await processFile(file,job.scale,job.algorithm,{signal,preserveDetails:job.preserveDetails,onProgress:p=>progress('正在高清化 · '+job.scale+'× · '+Math.floor(p*100)+'%')})
      signal.throwIfAborted()
      if(thread.temporary){
        const bitmap=await createImageBitmap(blob)
        result={id:crypto.randomUUID(),width:bitmap.width,height:bitmap.height}
        bitmap.close()
        session.set(result.id,blob)
      }else result=await save(blob,job.scale,file.name,signal)
    }catch(e){error=e.message}
    if(!signal.aborted)await api('imageResult',{id:job.id,error,result},signal)
  }
  function resultHTML({image}){
    if(!image)return ''
    const generated=image.kind==='generation'
    if(image.inline&&!session.has(image.id))session.set(image.id,decode(image.inline))
    const editName={remove:'LaMa 局部擦除',add:'局部添加',patch:'局部重绘',color:'本机局部换色',style:'参考画风',reference:'参考生成'}[image.edit]
    const caption=editName?editName+' · 2K':generated?(image.model||'本地生图')+(image.baseWidth?' · 2K':'')+' · '+image.steps+' 步':
      (image.algorithm==='best'?'Real-ESRGAN':image.algorithm==='fast'?'Real-ESRGAN 快速':'Anime4K')+
      (image.preserveDetails===false?'':' · 保真')+' · '+image.scale+'×'
    return image?`<figure class="enhanced"><button data-act="viewResult" data-val="${esc(image.id)}" type="button" title="查看原尺寸"><img data-enhanced="${esc(image.id)}" width="${image.width}" height="${image.height}" loading="lazy" alt="${generated?'生成图像':'高清化图像'}"></button><figcaption>${esc(caption)} · ${image.width} × ${image.height}<button class="ib" type="button" data-act="downloadResult" data-val="${esc(image.id)}" title="下载 PNG">${icon('download',16)}</button></figcaption></figure>`:''
  }
  function clear(){for(const url of previews.values())URL.revokeObjectURL(url);previews.clear();session.clear()}
  async function show(element){
    const id=element.dataset.enhanced
    try{
      let uri=previews.get(id)
      if(!uri){
        uri=await imageURL(id)
        if(!element.isConnected){URL.revokeObjectURL(uri);return}
        previews.set(id,uri)
      }
      element.src=uri
    }catch{
      if(element.isConnected)element.closest('figure').textContent='图像已移除或无法读取。'
    }
  }
  const visible=new IntersectionObserver(entries=>{
    for(const e of entries)if(e.isIntersecting){visible.unobserve(e.target);void show(e.target)}
  },{root:log,rootMargin:'240px'})
  function refresh(){
    visible.disconnect()
    for(const element of log.querySelectorAll('[data-enhanced]'))visible.observe(element)
  }
  async function view(id,messages=[],download,onEdit){
    if(download){
      const url=await imageURL(id)
      const a=document.createElement('a')
      a.href=url;a.download='图像-'+id.slice(0,8)+'.png';a.click()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
    }else{
      const choices=messages.filter(m=>m.image?.id).map(({image})=>({
        id:image.id,kind:image.kind,name:image.name||'图像-'+image.id.slice(0,8)+'.png',
        url:previews.get(image.id),load:()=>imageURL(image.id)
      }))
      return lightbox(choices,choices.findIndex(m=>m.id===id),{onEdit})
    }
  }
  return {open,run,imageURL,handle,clear,refresh,resultHTML,view}
}
