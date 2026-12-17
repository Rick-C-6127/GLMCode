const digits='零一二三四五六七八九'
const enhance=/超分(?:辨率)?|高清(?:化|版|大图)?|增强.{0,4}(?:清晰度|细节|画质|分辨率)|(?:提升|提高|改善|修复|优化|增强|拉高|增加|调高|升高|提高清|变成|提[升高]到|还原|恢复|提高一下).{0,9}(?:画质|分辨率|清晰度|细节|像素|糊图)|放大|清晰(?:化|点|些|一|度|起来|版本|版|的|图|$)|清楚(?:点|些|一|版|$)|去(?:掉)?模糊|锐化|去糊|修复.{0,7}(?:模糊|照片|图片)|变.{0,3}(?:清晰|清楚)|\b(?:upscale|super[ -]?resolution|sharpen|deblur|enhance|clearer|crisper)\b/i
const question=/如何|怎么(?:做|才能|实现|使用|操作|办|让)|教程|写.{0,18}(程序|函数|代码|脚本)|讲解|原理|为什么|有多清晰|是否清晰|(?:看起来|够|很|是|还算)清晰|清晰[吗么]|清楚[吗么]|是否需要|how (?:do|to)|explain/i
const negate=/(?:不要|不想|无需|禁止|不用|别|避免|不必|先不|do not|don't|without).{0,12}(?:高清|清晰|放大|处理|修复|增强|upscale|sharpen)/i
const scalePattern=/(\d+(?:\.\d+)?|[一二两三四五六七八九十])\s*(?:倍|[x×](?!\w))|(?:^|[^\da-z])(?:x|×)\s*(\d+)(?!\d)/i
export function readScale(text,fallback=2){
  const input=String(text).normalize('NFKC')
  const match=input.match(scalePattern)||input.match(/^\/upscale\s+(\d+)\b/i)
  const raw=match?.[1]||match?.[2]
  const scale=raw?(raw==='两'?2:digits.includes(raw)?digits.indexOf(raw):Number(raw)):Number(fallback)
  if(!Number.isInteger(scale)||scale<2||scale>8)throw Error('高清化支持 2 到 8 倍的整数倍率。')
  return scale
}
export function imageAlgorithm(text){
  if(/细节保护|原样|保持原图|保真|保留原图/.test(text))return 'detail'
  if(/animevideov3|原站快速/i.test(text))return 'fast'
  if(/real[ -]?esrgan|原网站|原站|网站算法/i.test(text))return 'best'
  return 'detail'
}
export function imageIntent(text){
  const s=String(text).normalize('NFKC').toLowerCase().trim()
  if(/^\/upscale\b/.test(s))return 'run'
  if(negate.test(s)||question.test(s)||/解释|介绍|分析|什么是|是什么|什么意思|区别|如何判断/.test(s))return 'skip'
  if(enhance.test(s)||/^(?:请|帮我|把|这|那|给|图|片|照片|要|改成|做成|来个|\s)*\d+\s*(?:倍|x|×)[。！.!]?$/.test(s))return 'run'
  return 'ask'
}
export function imageSource(t){
  const m=t.messages.findLast(m=>m.role==='user'&&m.images?.length||m.role==='assistant'&&m.image?.kind==='generation')
  if(m?.image?.kind==='generation')return {sourceId:m.id,count:1,fresh:false}
  if(!m)return null
  return {sourceId:m.id,count:m.images.length,fresh:m===t.messages.at(-1)}
}
export function imageInstruction(source){
  return '你可以使用本机图像高清化工具。用户想让照片更清楚、改善模糊、提升细节或放大分辨率时，单独输出一个 JSON 对象 {"tool":"upscale","scale":2,"image":1}。此工具会把现有图像的宽高各放大 2 到 8 倍并返回 PNG，默认 2 倍。默认保护原图细节，可按用户明确要求使用 Real-ESRGAN。image 是最近一组图片的序号，从 1 到 '+source.count+'。描述图片、咨询原理、需要生成新内容时直接回答。'
}
export function imagePlan(source,prompt,call={}){
  if(!source)throw Error('请先在当前聊天附上需要高清化的图片。')
  const specified=prompt.match(/第\s*([一二两三四五六1-6])\s*[张幅个]/)
  const n=specified?.[1]
  const index=(n?Number(n)||(n==='两'?2:digits.indexOf(n)):Number(call.image??1))-1
  if(!Number.isInteger(index)||index<0||index>=source.count)throw Error('找不到指定图片，请确认图片序号。')
  return {sourceId:source.sourceId,index,algorithm:imageAlgorithm(prompt),scale:readScale(prompt,call.scale??2)}
}
