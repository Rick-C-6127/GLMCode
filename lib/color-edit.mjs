const palette=[
 ['red','红',2],['orange','橙|桔',28],['yellow','黄',53],['gold','金',45],
 ['green','绿',125],['turquoise','青',175],['blue','蓝',218],['purple','紫',273],
 ['pink','粉',330],['brown','棕|褐',26],['black','黑',-1],['white','白',-2],['gray','灰',-3]
]
const byWord=new Map()
for(const [name,characters,hue] of palette){
  byWord.set(name,{name,hue})
  for(const ch of characters.split('|'))byWord.set(ch,{name,hue})
}
const colorPattern=new RegExp(palette.map(([name,ch])=>'\\b'+name+'\\b|(?:'+ch+')(?=色|$)').join('|'),'gi')
const colors=s=>[...String(s||'').matchAll(colorPattern)].map(x=>byWord.get(x[0].toLowerCase()))

export function targetedColor(text,selected=false){
  const cmd=text.split(/[，,。；;]/)[0].trim()
  const m=cmd.match(/^(.*?)(?:改成|改为|染成|涂成|变成|换成|调成|换为)\s*([红橙桔黄绿青蓝紫粉棕褐黑白灰]色?)$/)
  if(!m||/添加|新增|加上|再加|删除|移除|去掉|还要|画风|风格|衣服换成.*裙/.test(text))return
  const subject=m[1].split(/把|将|的|里|图中|图上/).at(-1).replace(/^(?:再|请|帮我|给我|直接)+/,'').trim()
  if(!selected&&(!subject||/^(它|这里|这个|颜色|整张图|图片|这张图|图像)$/.test(subject)))return
  const target=colors(m[2])[0]
  if(target)return {action:'color',subject:subject||'所选物体',english:subject,location:'',to:target.hue,name:target.name}
}

// Estimate the source colour in the selection itself. A caption can mention
// the colours of the sky, ground and subject in an arbitrary order.
export function recolorSelection(image,box,change){
  const {width,height,data}=image
  const x=Math.round(box.x*width),y=Math.round(box.y*height)
  const w=Math.round((box.x+box.w)*width)-x,h=Math.round((box.y+box.h)*height)-y
  if(!w||!h)return false
  const patch=new Uint8ClampedArray(w*h*4),hist=new Float64Array(36)
  for(let j=0;j<h;j++){
    const offset=4*((y+j)*width+x)
    patch.set(data.subarray(offset,offset+w*4),j*w*4)
    for(let i=0;i<w;i++){
      const k=offset+4*i,r=data[k],g=data[k+1],b=data[k+2]
      const hi=Math.max(r,g,b),d=hi-Math.min(r,g,b)
      if(d<55)continue
      const bin=Math.round(hue(r,g,b,hi,d)/10)%36
      hist[bin]+=d*d*(1-Math.abs(i/w-.5))*(1-Math.abs(j/h-.5))
    }
  }
  const peak=Math.max(...hist),from=hist.indexOf(peak)*10
  if(!peak||distance(from,change.to)<12&&change.to>=0)return false
  if(!recolor({data:patch,width:w,height:h},{...change,from},true))return false
  for(let j=0;j<h;j++)data.set(patch.subarray(j*w*4,(j+1)*w*4),4*((y+j)*width+x))
  return true
}

// Use a colour mask only for a single, unambiguous colour replacement.
// Composition, multiple changes, and ambiguous sources use diffusion instead.
export function colorRequest(reference,plan){
  if(!reference||reference.width!==plan.outputWidth||reference.height!==plan.outputHeight)return null
  const s=plan.description
  if(/添加|新增|加上|再加|加个|删除|去掉|移除|风格|画风|画幅|下雪|下雨|日落|夜景|季节|衣服换成.*裙|变成.*(?:动物|人物)|\b(add|remove|style)\b/i.test(s))return null
  const requested=colors(s)
  if(!requested.length||requested.length>2)return null
  const to=requested.at(-1)
  const existing=colors(reference.description)
  const known=existing.length?existing:colors(reference.prompt)
  const from=requested.length===2?requested[0]:known.at(-1)
  if(requested.length===1&&new Set(known.map(c=>c.name)).size!==1)return null
  if(requested.length===1){
    // Don't infer the source colour from the only adjective if the user
    // names a different object (e.g. a blue sky next to an orange tent).
    const subject=s.match(/(?:把|将|的|里|让|^)([\u4e00-\u9fff]{1,8}?)(?:的颜色|颜色)?(?:改|换|变|涂|调|染)/)?.[1]
    const noun=subject?.split(/的|里|把|将/).at(-1)
    if(noun&&!/^(?:它|这张图|图片|图像|这张|颜色|再|请|继续|帮我)$/.test(noun)&&
       !String(reference.description).includes(noun))return null
  }
  if(!from||from.hue<0||from.name===to.name||from.hue===to.hue)return null
  if(!/(?:换|改|变|调|涂|染|色$|change|make|replace|turn)/i.test(s))return null
  return {from:from.hue,to:to.hue,name:to.name}
}
const clamp=n=>Math.min(1,Math.max(0,n))
const distance=(a,b)=>Math.abs((a-b+540)%360-180)
function hue(r,g,b,hi,delta){
  if(!delta)return 0
  return (360+60*(hi===r?(g-b)/delta:hi===g?(b-r)/delta+2:(r-g)/delta+4))%360
}
function tint(h,s,v){
  const channel=n=>{
    const k=(n+h/60)%6
    return v*(1-s*clamp(Math.min(k,4-k)))
  }
  return [channel(5),channel(3),channel(1)]
}

export function recolor({data,width:w,height:h},{from,to,name},localized=false){
  const n=w*h,confidence=new Uint8Array(n),regions=new Int32Array(n),queue=new Int32Array(n)
  // Connected colour regions preserve similarly coloured but unrelated objects.
  for(let i=0;i<n;i++){
    const j=i*4,r=data[j],g=data[j+1],b=data[j+2],hi=Math.max(r,g,b),d=hi-Math.min(r,g,b)
    if(d<11||d<hi*.17)continue
    const diff=distance(hue(r,g,b,hi,d),from)
    if(diff<30)confidence[i]=Math.max(1,Math.round(255*clamp((d/hi-.17)/.52)*clamp((30-diff)/15)))
  }
  const core=112
  function vivid(i){
    if(confidence[i]<core)return false
    const j=i*4,r=data[j],g=data[j+1],b=data[j+2]
    return Math.max(r,g,b)-Math.min(r,g,b)>82
  }
  let count=0,best=0,leader=0,runnerUp=0,size=0
  for(let i=0;i<n;i++){
    if(regions[i]||!vivid(i))continue
    ++count
    let end=1,score=0
    queue[0]=i;regions[i]=count
    const add=k=>{if(!regions[k]&&vivid(k)){regions[k]=count;queue[end++]=k}}
    for(let at=0;at<end;at++){
      const k=queue[at],x=k%w
      // Dark neutrals can have high relative saturation. Give vivid pixels
      // more weight than large areas of similarly tinted shadows.
      const j=k*4
      const chroma=Math.max(data[j],data[j+1],data[j+2])-Math.min(data[j],data[j+1],data[j+2])
      score+=(confidence[k]*chroma/255)**2
      if(x>0)add(k-1)
      if(x<w-1)add(k+1)
      if(k>=w)add(k-w)
      if(k<n-w)add(k+w)
    }
    if(score>best){runnerUp=best;best=score;leader=count;size=end}
    else if(score>runnerUp)runnerUp=score
  }
  if(!leader||best<255*255*n*.0006||runnerUp>best*.8||!localized&&size>n*.68)return false
  // Expand only a narrow edge band into the highlights and shadows.
  let end=0,at=0
  for(let i=0;i<n;i++)if(regions[i]===leader)queue[end++]=i
  const steps=Math.max(1,Math.round(Math.min(w,h)*.014))
  let feather=1
  const expand=k=>{
    if(!regions[k]&&confidence[k]){
      regions[k]=leader
      confidence[k]=Math.round(Math.min(65,confidence[k])*feather)
      queue[end++]=k
    }
  }
  for(let step=0;step<steps;step++){
    feather=clamp(2*(1-step/steps))
    const limit=end
    for(;at<limit;at++){
      const k=queue[at],x=k%w
      if(x>0)expand(k-1)
      if(x<w-1)expand(k+1)
      if(k>=w)expand(k-w)
      if(k<n-w)expand(k+w)
    }
  }
  if(!localized&&end>.7*n)return false
  for(let i=0;i<n;i++){
    if(regions[i]!==leader)continue
    const j=i*4,r=data[j],g=data[j+1],b=data[j+2],hi=Math.max(r,g,b),d=hi-Math.min(r,g,b)
    const old=hue(r,g,b,hi,d)
    const blend=clamp(confidence[i]/65)
    const value=to===-1?hi*.25:to===-2?Math.sqrt(hi/255)*255:name==='brown'?hi*.55:hi
    const rgb=to<0?[value,value,value]:tint((to+((old-from+540)%360-180)*.38+360)%360,d/hi,value)
    for(let k=0;k<3;k++)data[j+k]+=blend*(rgb[k]-data[j+k])
  }
  return true
}
