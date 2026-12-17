import {lightbox} from './lightbox.mjs'

export function updateViewed(previous,{modes,added}){
  return previous.map((item,i)=>item.mode===modes[i]?item:{...item,mode:modes[i]}).concat(added)
}

const imageURL=/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/
export function viewedRows(m,user,row,esc){
  const labels={vision:'已查看',ocr:'已提取文字',sent:'已发送',screenshot:'已保存',failed:'未能查看'}
  const groups=new Map()
  for(const item of m.viewed||[]){
    const mode=item.mode==='pending'||item.mode==='sent'&&item.source==='workspace'?'vision':item.mode
    if(!Object.hasOwn(labels,mode))continue
    const src=item.source==='attachment'?user?.images?.[item.index]?.url:item.url
    if(!imageURL.test(src))continue
    if(!groups.has(mode))groups.set(mode,[])
    groups.get(mode).push({src,name:esc(item.name||'图像'),pending:item.mode==='pending'})
  }
  const steps=[]
  for(const [mode,items] of groups){
    const label=items.some(i=>i.pending)?'正在查看':labels[mode]
    const photos=items.map(({src,name,pending})=>
      `<button type="button" class="thumb" data-act="viewed"${pending?' aria-busy="true"':''} title="${name}" aria-label="放大查看 ${name}"><img loading="${pending?'eager':'lazy'}" src="${src}" alt="${name}"></button>`)
    const title=mode==='ocr'?'已从 '+photos.length+' 张图像中提取文字':label+' '+photos.length+' 张图像'
    steps.push(row('view-'+mode,'picture',title,`<div class="thumbnails viewed">${photos.join('')}</div>`,true))
  }
  return steps
}

export function viewedHTML(m,user,{esc,icon}){
  if(!m.viewed?.length)return ''
  const key=user?.id||m.id
  const rows=viewedRows(m,user,(id,kind,title,body)=>
    `<details class="step" data-step="${esc(key+':'+id)}" open><summary>${icon(kind,16)}<span>${esc(title)}</span>${icon('chevron',13)}</summary><div class="stepbody">${body}</div></details>`,esc)
  return rows.length?`<section class="activity view-activity">${rows.join('')}</section>`:''
}

// Wide thumbnails change the strip width as their image data decodes.
// Follow the newest preview until the user scrolls back to an earlier one.
export function followViewed(el){
  for(const strip of el.querySelectorAll('.viewed')){
    let position=strip.scrollLeft
    function follow(){
      if(strip.scrollLeft!==position)return
      strip.scrollLeft=strip.scrollWidth
      position=strip.scrollLeft
    }
    follow()
    for(const img of strip.querySelectorAll('img'))if(!img.complete)img.addEventListener('load',follow,{once:true})
  }
}

export function previewViewed(button){
  const choices=Array.from(button.closest('.viewed').querySelectorAll('img'))
  const index=choices.indexOf(button.querySelector('img'))
  if(index<0)return
  return lightbox(choices.map(img=>({name:img.alt,url:img.src})),index)
}
