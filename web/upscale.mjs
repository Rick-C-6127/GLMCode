// Run this module in its own worker so even the CPU path is interruptible.
// Anime4K v3.2 CNN x2 (S). See assets/anime4k.mjs for provenance and license.
const maxSide=16384, maxPixels=64*1024*1024
const fits=(w,h,n)=>Math.max(w,h)*n<=maxSide && w*h*n*n<=maxPixels

// The model uses concatenated ReLU. At each channel just one sign is active.
export function cpuConvolve(source,w,h,layers){
  let result=new Float32Array(source.length)
  for(const weights of layers){
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      let a=weights[288],b=weights[289],c=weights[290],d=weights[291],k=0
      for(let dy=-1;dy<=1;dy++){
        const row=Math.max(0,Math.min(h-1,y+dy))*w
        for(let dx=-1;dx<=1;dx++){
          const pos=(row+Math.max(0,Math.min(w-1,x+dx)))*4
          for(let channel=0;channel<4;channel++,k+=4){
            const f=source[pos+channel],base=f<0?k+144:k,v=Math.abs(f)
            a+=v*weights[base]
            b+=v*weights[base+1]
            c+=v*weights[base+2]
            d+=v*weights[base+3]
          }
        }
      }
      const p=(y*w+x)*4
      result[p]=a;result[p+1]=b;result[p+2]=c;result[p+3]=d
    }
    const previous=source
    source=result
    result=previous
  }
  return source
}

const kernel=`
@group(0) @binding(0) var<storage, read> src: array<vec4f>;
@group(0) @binding(1) var<storage, read_write> dst: array<vec4f>;
@group(0) @binding(2) var<storage, read> weights: array<vec4f>;
@group(0) @binding(3) var<uniform> size: vec2u;
@compute @workgroup_size(8,8)
fn run(@builtin(global_invocation_id) gid: vec3u) {
  if (any(gid.xy >= size)) { return; }
  var sum=weights[72];
  for(var i=0; i<9; i++){
    let off=vec2i(i%3-1,i/3-1);
    let loc=vec2u(clamp(vec2i(gid.xy)+off,vec2i(0),vec2i(size)-vec2i(1)));
    let f=src[loc.x+size.x*loc.y];
    let k=i*4;
    let pos=mat4x4f(weights[k],weights[k+1],weights[k+2],weights[k+3]);
    let neg=mat4x4f(weights[k+36],weights[k+37],weights[k+38],weights[k+39]);
    sum+=pos*max(f,vec4f(0))+neg*max(-f,vec4f(0));
  }
  dst[gid.x+size.x*gid.y]=sum;
}`

async function gpuBackend(layers){
  const adapter=await navigator.gpu?.requestAdapter()
  if(!adapter)return null
  const device=await adapter.requestDevice()
  try {
    const module=device.createShaderModule({code:kernel})
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'run'}})
    const {STORAGE,COPY_DST,COPY_SRC,UNIFORM,MAP_READ}=GPUBufferUsage
    const buffer=(size,usage)=>device.createBuffer({size,usage})
    // Largest input is a 96px tile with a 12px halo, enlarged twice to 480px.
    const capacity=480*480*16
    const pair=[buffer(capacity,STORAGE|COPY_DST|COPY_SRC),buffer(capacity,STORAGE|COPY_SRC)]
    const read=buffer(capacity,MAP_READ|COPY_DST),size=buffer(8,UNIFORM|COPY_DST)
    const groups=layers.map((layer,i)=>{
      const weights=buffer(layer.byteLength,STORAGE|COPY_DST)
      device.queue.writeBuffer(weights,0,layer)
      return device.createBindGroup({layout:pipeline.getBindGroupLayout(0),
        entries:[pair[i%2],pair[1-i%2],weights,size].map((buffer,binding)=>({binding,resource:{buffer}}))})
    })
    async function convolve(input,w,h){
      device.pushErrorScope('validation')
      device.queue.writeBuffer(pair[0],0,input)
      device.queue.writeBuffer(size,0,new Uint32Array([w,h]))
      const encoder=device.createCommandEncoder()
      const pass=encoder.beginComputePass()
      pass.setPipeline(pipeline)
      for(const group of groups){
        pass.setBindGroup(0,group)
        pass.dispatchWorkgroups(Math.ceil(w/8),Math.ceil(h/8))
      }
      pass.end()
      encoder.copyBufferToBuffer(pair[0],0,read,0,input.byteLength)
      device.queue.submit([encoder.finish()])
      const error=await device.popErrorScope()
      if(error)throw Error(error.message)
      await read.mapAsync(GPUMapMode.READ,0,input.byteLength)
      const out=new Float32Array(read.getMappedRange(0,input.byteLength).slice(0))
      read.unmap()
      return out
    }
    return {convolve,close:()=>device.destroy()}
  }catch(e){device.destroy();throw e}
}

// Extend visible color by the network's four-pixel radius. Feeding transparent
// black to the RGB network would look like a hard edge and leave a bright rim.
export function features({data,width}){
  const input=new Float32Array(data.length)
  let transparent=false
  for(let p=0;p<data.length;p+=4){
    if(!data[p+3]){transparent=true;continue}
    input[p]=data[p]/255
    input[p+1]=data[p+1]/255
    input[p+2]=data[p+2]/255
    input[p+3]=1 // The first convolution ignores channel four.
  }
  if(transparent){
    const stride=width*4
    for(let step=1;step<=4;step++){
      for(let p=0;p<input.length;p+=4){
        if(input[p+3])continue
        const x=p%stride
        const q=x>0&&input[p-1]===step?p-4:
          x+4<stride&&input[p+7]===step?p+4:
          input[p-stride+3]===step?p-stride:
          input[p+stride+3]===step?p+stride:-1
        if(q<0)continue
        input[p]=input[q]
        input[p+1]=input[q+1]
        input[p+2]=input[q+2]
        input[p+3]=step+1
      }
    }
  }
  return input
}

// Gently project visible 2x2 blocks toward their source color. Adjust only
// samples contributing to drift. Ease back at high-contrast diagonals so
// they retain antialiasing rather than turning into 2x2 stair steps.
function preserveMeans(src,out,w,h){
  const stride=w*8
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const origin=(y*w+x)*4,block=(2*y*w+x)*8
    if(src[origin+3]!==255)continue
    for(let ch=0;ch<3;ch++){
      const at=block+ch,center=src[origin+ch]
      const a=center-out[at],b=center-out[at+4],c=center-out[at+stride],d=center-out[at+stride+4]
      const drift=a+b+c+d
      if(!drift)continue
      const dir=Math.sign(drift)
      const capacity=Math.max(0,a*dir)+Math.max(0,b*dir)+Math.max(0,c*dir)+Math.max(0,d*dir)
      const edge=Math.max(Math.abs(a),Math.abs(b),Math.abs(c),Math.abs(d))
      const correction=(Math.abs(drift)/capacity)*(0.96/(1+edge/18))
      if(a*dir>0)out[at]+=a*correction
      if(b*dir>0)out[at+4]+=b*correction
      if(c*dir>0)out[at+stride]+=c*correction
      if(d*dir>0)out[at+stride+4]+=d*correction
    }
  }
}

// Pixel shuffle adds a learned luminance residual to bilinear RGB. Interpolate
// alpha separately so a transparent PNG never acquires an opaque background.
export function combine(input,prediction,w,h,protect,pass){
  const dst=typeof ImageData==='function'?new ImageData(w*2,h*2):{width:w*2,height:h*2,data:new Uint8ClampedArray(w*h*16)}
  const out=dst.data
  const gain=protect ? (pass===1 ? 0.98 : pass===2 ? 0.86 : 0.76) : 1
  for(let y=0;y<h*2;y++){
    const row=y>>1,row2=Math.min(h-1,Math.max(0,row+(y%2?1:-1)))
    for(let x=0;x<w*2;x++){
      const col=x>>1,col2=Math.min(w-1,Math.max(0,col+(x%2?1:-1)))
      const a=(row*w+col)*4,b=(row*w+col2)*4,c=(row2*w+col)*4,d=(row2*w+col2)*4
      const at=(y*w*2+x)*4
      const aa=input[a+3]*9,ab=input[b+3]*3,ac=input[c+3]*3,ad=input[d+3],alpha=aa+ab+ac+ad
      if(!alpha)continue
      const residual=prediction[a+(y%2)*2+x%2]*255*gain
      out[at+3]=alpha/16
      for(let j=0;j<3;j++){
        const base=(input[a+j]*aa+input[b+j]*ab+input[c+j]*ac+input[d+j]*ad)/alpha
        if(!protect){out[at+j]=base+residual;continue}
        // Keep the learned edge within the local color envelope. Hidden RGB
        // from fully transparent neighbors must never widen that envelope.
        const r=aa?input[a+j]:base,s=ab?input[b+j]:base,t=ac?input[c+j]:base,u=ad?input[d+j]:base
        out[at+j]=Math.max(Math.min(r,s,t,u),Math.min(Math.max(r,s,t,u),base+residual))
      }
    }
  }
  if(protect)preserveMeans(input,out,w,h)
  return dst
}

async function upscale({bitmap,scale,wantPreview,preserveDetails}){
  const {width:w,height:h}=bitmap
  if(!Number.isInteger(scale)||scale<2||scale>8||!fits(w,h,scale))throw Error('输出尺寸过大，请降低放大倍数。')
  const {default:layers}=await import('./assets/anime4k.mjs')
  const source=new OffscreenCanvas(w,h).getContext('2d',{willReadFrequently:true})
  source.drawImage(bitmap,0,0)
  bitmap.close()
  const target=new OffscreenCanvas(w*scale,h*scale)
  const ctx=target.getContext('2d',{willReadFrequently:true})
  ctx.imageSmoothingQuality='high'
  const power=2**Math.ceil(Math.log2(scale))
  // Final non-power-of-two sizes are reduced from the next full CNN pass.
  // A halo spans the receptive fields of all three passes plus resampling.
  const tile=768/power,halo=12,scratch=new OffscreenCanvas(960,960)
  const tmp=scratch.getContext('2d',{willReadFrequently:true})
  const total=Math.ceil(w/tile)*Math.ceil(h/tile)
  let done=0
  let gpu=await gpuBackend(layers).catch(()=>null)
  const progress=()=>postMessage({progress:done/total,engine:gpu?'WebGPU':'CPU'})
  progress()
  try{
    for(let y=0;y<h;y+=tile)for(let x=0;x<w;x+=tile){
      const left=Math.max(0,x-halo),top=Math.max(0,y-halo)
      const right=Math.min(w,x+tile+halo),bottom=Math.min(h,y+tile+halo)
      const tw=Math.min(tile,w-x),th=Math.min(tile,h-y)
      let image=source.getImageData(left,top,right-left,bottom-top)
      for(let i=1;i<power;i*=2){
        const {width,height,data}=image
        const input=features(image)
        let prediction
        if(gpu){
          try{prediction=await gpu.convolve(input,width,height)}
          catch{gpu.close();gpu=null;progress()}
        }
        image=combine(data,prediction||cpuConvolve(input,width,height,layers),width,height,preserveDetails,i)
      }
      if(power===scale){
        ctx.putImageData(image,left*scale,top*scale,(x-left)*scale,(y-top)*scale,tw*scale,th*scale)
      }else{
        tmp.putImageData(image,0,0)
        ctx.save()
        ctx.beginPath()
        ctx.rect(x*scale,y*scale,tw*scale,th*scale)
        ctx.clip()
        ctx.drawImage(scratch,0,0,image.width,image.height,left*scale,top*scale,(right-left)*scale,(bottom-top)*scale)
        ctx.restore()
      }
      done++
      progress()
    }
    const png=await target.convertToBlob({type:'image/png'})
    const preview=wantPreview?target.transferToImageBitmap():null
    postMessage({png,preview,engine:gpu?'WebGPU':'CPU'},preview?[preview]:[])
  }finally{gpu?.close()}
}
if(typeof document==='undefined' && typeof self!=='undefined'){
  self.onmessage=({data})=>upscale(data).catch(e=>postMessage({error:e.message||'图像处理失败'}))
}

function validateFile(file){
  if(!(file instanceof Blob)||!/^image\/(png|jpeg|webp|avif|bmp)$/i.test(file.type))throw Error('请选择 PNG、JPG、WebP、AVIF 或 BMP 图片。')
}

// The dialog and automatic chat requests share the same cancellable backend.
// Headless requests return only a blob, avoiding a second full-size preview.
async function processImage(source,scale,{signal,onProgress,wantPreview=false,preserveDetails=true}={}){
  signal?.throwIfAborted()
  if(!Number.isInteger(scale)||scale<2||scale>8)throw Error('放大倍数请选择 2 到 8 的整数。')
  const bitmap=await createImageBitmap(source)
  let worker,abort
  try{
    signal?.throwIfAborted()
    if(!fits(bitmap.width,bitmap.height,scale))throw Error('输出尺寸过大。请降低倍数或裁剪图片，最长边限 16384 像素，总计约 6711 万像素。')
    worker=new Worker(import.meta.url,{type:'module',name:'Anime4K'})
    return await new Promise((resolve,reject)=>{
      abort=()=>reject(signal.reason||new DOMException('已取消高清化','AbortError'))
      signal?.addEventListener('abort',abort,{once:true})
      worker.onerror=()=>reject(Error('本地处理程序启动失败，请重新打开应用后重试。'))
      worker.onmessageerror=()=>reject(Error('无法读取本地处理结果。'))
      worker.onmessage=({data})=>{
        if(data.error){reject(Error(data.error));return}
        try{
          onProgress?.(data.png?1:data.progress*.99,data.engine)
          if(data.png)resolve(data)
        }catch(e){reject(e)}
      }
      worker.postMessage({bitmap,scale,wantPreview,preserveDetails},[bitmap])
    })
  }finally{
    if(abort)signal?.removeEventListener('abort',abort)
    worker?.terminate()
    bitmap.close()
  }
}

export async function upscaleImage(file,scale,{signal,onProgress,preserveDetails=true}={}){
  validateFile(file)
  const data=await processImage(file,scale,{signal,onProgress,preserveDetails})
  return data.png
}

export function openUpscale({icon,file,scale:initialScale=2,onResult,toast,preserveDetails=true,algorithm='detail'}){
  if(document.querySelector('#upscale'))return
  const dialog=document.createElement('dialog')
  dialog.id='upscale'
  dialog.setAttribute('aria-labelledby','up-heading')
  const scales=[2,3,4,5,6,7,8]
  dialog.innerHTML=`<div class="up-head">
      <button type="button" data-up="close" aria-label="返回" title="返回 (Esc)">${icon('back',18)}</button>
      <span id="up-heading">高清化图像</span>
      <span class="spacer"></span>
      <span class="up-private">${icon('lock',14)} 仅在本机处理</span>
    </div>
    <input type="file" accept="image/png,image/jpeg,image/webp,image/avif,image/bmp" hidden>
    <div class="up-start">
      <div class="up-art" aria-hidden="true">${icon('picture',38)}<b>${icon('sparkles',19)}</b></div>
      <h1>让图片更清晰</h1>
      <p>使用本地 AI 将图片放大 2 至 8 倍，适合插画、漫画和线稿。</p>
      <button type="button" class="up-drop" data-up="choose" autofocus>
        <span class="up-primary">${icon('plus',17)}选择图片</span>
        <span>或将图片拖到这里，按 <kbd>Ctrl</kbd> + <kbd>V</kbd> 粘贴</span>
      </button>
      <small>支持 PNG、JPG、WebP、AVIF 和 BMP</small>
    </div>
    <div class="up-editor" hidden>
      <div class="up-meta">
        <span class="cut"></span>
        <select class="up-algorithm" aria-label="高清化算法">
          <option value="detail">${preserveDetails?'细节保护（默认）':'Anime4K（默认）'}</option>
          <option value="best">Real-ESRGAN · 原站高清</option>
          <option value="fast">Real-ESRGAN · 原站快速</option>
        </select>
        <button data-up="zoom" hidden>实际大小</button>
        <button data-up="choose">${icon('refresh',15)}更换图片</button>
      </div>
      <div class="up-stage" role="group" aria-label="图像预览">
        <div class="up-image">
          <canvas class="up-original" aria-label="原图"></canvas>
          <canvas class="up-new" aria-label="高清图" hidden></canvas>
          <div class="up-compare" hidden>
            <span class="up-before">原图</span><span class="up-after">高清</span>
            <div class="up-line"><b>${icon('left',14)}${icon('next',14)}</b></div>
            <input type="range" min="0" max="100" value="50" aria-label="拖动对比原图和高清图">
          </div>
        </div>
      </div>
      <div class="up-controls">
        <div class="up-scales" role="group" aria-label="放大倍数">
          ${scales.map(s=>`<button type="button" data-up="scale" data-scale="${s}">${s}×</button>`).join('')}
        </div>
        <div class="up-spec"></div>
        <button class="up-primary" data-up="run">${icon('sparkles',17)}开始高清化</button>
        <button class="up-primary" data-up="save" hidden>${icon('download',17)}保存 PNG</button>
        <button class="up-primary" data-up="stop" hidden>${icon('stop',13)}取消</button>
      </div>
      <progress value="0" max="1" hidden aria-label="高清化处理进度"></progress>
      <div class="up-status" role="status"></div>
    </div>
    <div class="up-error" role="alert" hidden></div>
    <div class="up-overlay" hidden>${icon('picture',25)}松开以选择图片</div>`
  const find=s=>dialog.querySelector(s)
  const button=key=>find('[data-up="'+key+'"]')
  const editor=find('.up-editor'),stage=find('.up-stage'),frame=find('.up-image')
  const original=find('.up-original'),enhanced=find('.up-new')
  const picker=find('input[type=file]'),range=find('input[type=range]'),bar=find('progress')
  const algorithmSelect=find('.up-algorithm')
  if(['best','fast'].includes(algorithm))algorithmSelect.value=algorithm
  const error=find('.up-error'),status=find('.up-status'),overlay=find('.up-overlay')
  let name='',sourceFile,scale=scales.includes(initialScale)?initialScale:2,controller=null,png=null,zoom=false,serial=0,backend=''
  const fail=message=>{error.textContent=message;error.hidden=!message}
  function resize(){
    if(editor.hidden)return
    const ratio=zoom?scale:Math.min(stage.clientWidth/original.width,stage.clientHeight/original.height)
    frame.style.width=Math.round(original.width*ratio)+'px'
    frame.style.height=Math.round(original.height*ratio)+'px'
    button('zoom').textContent=zoom?'适应窗口':'实际大小'
  }
  function refresh(){
    const {width:w,height:h}=original
    const busy=!!controller
    algorithmSelect.disabled=busy
    const detail=algorithmSelect.value==='detail'
    const model=detail?'Anime4K':algorithmSelect.selectedOptions[0].textContent
    algorithmSelect.title=preserveDetails?'保真已开启 · 限制过度锐化，校准色彩':'保真已关闭 · 可在设置的常规页开启'
    for(const b of dialog.querySelectorAll('[data-scale]')){
      const n=Number(b.dataset.scale)
      const valid=fits(w,h,n)
      b.setAttribute('aria-pressed',String(scale===n))
      b.disabled=busy||!valid
      b.title=valid?`${w*n} × ${h*n} 像素`:'输出上限为最长边 16384 像素、总计约 6711 万像素'
    }
    find('.up-spec').textContent=`${w} × ${h} → ${w*scale} × ${h*scale}`
    button('run').hidden=busy||!!png
    button('stop').hidden=bar.hidden=!busy
    button('zoom').hidden=button('save').hidden=enhanced.hidden=find('.up-compare').hidden=!png
    status.textContent=busy?'正在准备本地模型…':png?`${model}${backend?' · '+backend:''} · 拖动分隔线对比效果`:
      model+(preserveDetails?' · 已开启保真处理':' · 保真处理已关闭')+' · PNG 输出'
    resize()
  }
  function stop(){
    controller?.abort()
    controller=null
    bar.value=0
  }
  function reset(){
    stop()
    zoom=false
    png=null
    enhanced.width=enhanced.height=1
    range.value='50'
    frame.style.setProperty('--split','50%')
    fail('')
    refresh()
  }
  async function select(file){
    if(!file)return
    const request=++serial
    let bitmap
    try{
      validateFile(file)
      bitmap=await createImageBitmap(file)
      if(!dialog.open||request!==serial)return
      if(!fits(bitmap.width,bitmap.height,2))throw Error('图片过大，请先裁剪。放大后最长边须在 16384 像素内，总计不超过约 6711 万像素。')
      original.width=bitmap.width
      original.height=bitmap.height
      original.getContext('2d').drawImage(bitmap,0,0)
      sourceFile=file
      name=file.name||'image.png'
      find('.up-meta .cut').textContent=name
      find('.up-start').hidden=true
      editor.hidden=false
      const requested=scale
      if(!fits(bitmap.width,bitmap.height,scale))scale=2
      reset()
      if(requested!==scale)status.textContent=`${requested}× 输出尺寸过大，已改选 2×。`
      button('run').focus({preventScroll:true})
    }catch(e){
      if(request===serial)fail(e.name==='InvalidStateError'?'无法读取图片，请检查文件格式。':e.message)
    }finally{bitmap?.close()}
  }
  async function run(){
    if(controller||editor.hidden||png)return
    fail('')
    const job=controller=new AbortController()
    refresh()
    try{
      const quality=algorithmSelect.value
      const onProgress=(value,engine=quality==='detail'?'Anime4K':'Real-ESRGAN')=>{
        if(controller!==job)return
        bar.value=value
        status.textContent=value>=.99?'正在编码 PNG…':`${engine} · 正在高清化 ${Math.floor(value*100)}%`
      }
      let result
      if(quality==='detail'){
        result=await processImage(original,scale,{signal:job.signal,onProgress,wantPreview:true,preserveDetails})
      }else{
        const {esrganImage}=await import('./esrgan.mjs')
        job.signal.throwIfAborted()
        const output=await esrganImage(sourceFile,scale,{signal:job.signal,onProgress,quality,preserveDetails})
        job.signal.throwIfAborted()
        result={png:output,preview:await createImageBitmap(output),engine:''}
      }
      if(controller!==job||!dialog.open){result.preview.close();return}
      backend=result.engine
      enhanced.width=result.preview.width
      enhanced.height=result.preview.height
      enhanced.getContext('bitmaprenderer').transferFromImageBitmap(result.preview)
      png=result.png
      controller=null
      refresh()
      if(onResult){
        try{await onResult(result.png,scale)}
        catch(e){
          const message='未能存入图集，请手动保存 PNG。'+(e.message||'')
          if(dialog.open&&png===result.png)fail(message)
          else toast?.(message)
        }
      }
    }catch(e){
      if(controller===job){stop();refresh();fail(e.message)}
    }
  }
  function save(){
    if(!png)return
    const a=document.createElement('a')
    a.download=name.replace(/\.[^.]+$/,'')+'-'+scale+'x.png'
    a.href=URL.createObjectURL(png)
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),60000)
  }
  picker.onchange=()=>{void select(picker.files[0]);picker.value=''}
  algorithmSelect.onchange=reset
  range.oninput=()=>frame.style.setProperty('--split',range.value+'%')
  dialog.onclick=e=>{
    const b=e.target.closest('[data-up]')
    if(!b)return
    switch(b.dataset.up){
      case 'close':dialog.close();break
      case 'choose':picker.click();break
      case 'scale':if(scale!==Number(b.dataset.scale)){scale=Number(b.dataset.scale);reset()}break
      case 'zoom':zoom=!zoom;resize();stage.scrollTo((stage.scrollWidth-stage.clientWidth)/2,(stage.scrollHeight-stage.clientHeight)/2);break
      case 'stop':stop();refresh();status.textContent='已取消高清化';break
      case 'run':void run();break
      case 'save':save();break
    }
  }
  dialog.onkeydown=e=>{
    e.stopPropagation()
    if(e.ctrlKey&&e.key==='s'){e.preventDefault();save()}
  }
  dialog.onpaste=e=>{
    const file=[...e.clipboardData.files].find(f=>f.type.startsWith('image/'))
    if(file){e.preventDefault();e.stopPropagation();void select(file)}
  }
  dialog.ondragover=e=>{
    e.preventDefault()
    e.stopPropagation()
    if(e.dataTransfer.types.includes('Files'))overlay.hidden=false
  }
  dialog.ondragleave=e=>{if(!dialog.contains(e.relatedTarget))overlay.hidden=true}
  dialog.ondrop=e=>{
    e.preventDefault()
    e.stopPropagation()
    overlay.hidden=true
    void select(e.dataTransfer.files[0])
  }
  const observer=new ResizeObserver(resize)
  dialog.onclose=()=>{
    serial++
    stop()
    observer.disconnect()
    original.width=enhanced.width=1
    png=null
    const notice=dialog.querySelector('#toast')
    if(notice)document.body.append(notice)
    dialog.remove()
  }
  document.body.appendChild(dialog)
  dialog.showModal()
  observer.observe(stage)
  if(file)void select(file)
}
