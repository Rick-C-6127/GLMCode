// Only names in this dictionary are eligible for reuse. Never copy image
// subjects, a sentence, a seed or a path from a previous conversation.
const styles = new Map([
  ['watercolor', /水彩|\bwatercolou?r\b/i],
  ['oil painting', /油画|\boil paint(?:ing)?\b/i],
  ['ink wash painting', /水墨|\bink wash\b/i],
  ['pencil sketch', /素描|铅笔画|\bpencil (?:sketch|drawing)\b/i],
  ['pixel art', /像素画|像素风|\bpixel art\b/i],
  ['flat vector art', /扁平|矢量插画|\b(?:flat|vector) (?:illustration|art|design)\b/i],
  ['anime style', /二次元|动漫|\banime\b/i],
  ['comic book', /漫画|\b(?:comic[s]?|manga)\b/i],
  ['3D render', /三维渲染|\b3d (?:render(?:ing)?|art)\b/i],
  ['photorealism', /写实|摄影|照片|\b(?:photorealis(?:m|tic)|photograph(?:y|ic)?|realistic|photo)\b/i],
  ['digital painting', /数字绘画|厚涂|\bdigital painting\b/i],
  ['illustration', /插画|插图|\billustration\b/i],
])

// Early galleries omitted the model field. Preserve their original feedback
// namespace so an old vote cannot influence a different checkpoint.
export function artIdentity(name='DreamShaper 8'){
  return {feedbackKey:'image:'+name,modelLabel:name}
}
export function artStyles(text){
  return [...styles].filter(([,pattern])=>pattern.test(text||'')).map(([style])=>style)
}

export function blendArtStyles(plan,rows){
  if(artStyles([plan.prompt,plan.description,plan.negativePrompt].join(' ')).length||
     /画风|风格|风格化|\bstyle\b/i.test(plan.description))return
  const counts=new Map()
  for(const row of rows)for(const style of row.styles){
    if(styles.has(style))counts.set(style,(counts.get(style)||0)+row.vote)
  }
  const favorite=[...counts].sort((a,b)=>b[1]-a[1]).find(([,n])=>n>0)
  if(favorite)plan.prompt+=', '+favorite[0]
  const avoid=[...counts].filter(([,n])=>n<0).map(([style])=>style).slice(0,3)
  if(avoid.length)plan.negativePrompt=[plan.negativePrompt,...avoid].filter(Boolean).join(', ')
}
