// Shared by the confirmation UI and the server. Match a whole, direct request
// only. Never infer authorization from a model response, a file, or history.
function destination(value){
  let file=value.trim()
  const quoted=file.match(/^(?:"([^"]+)"|“([^”]+)”|「([^」]+)」|'([^']+)')$/)
  if(quoted)file=quoted.slice(1).find(Boolean)
  return {file:file.replaceAll('\\','/')}
}

const screen='(?:当前|现在|我的)?的?(?:电脑)?(?:主屏幕?|屏幕|桌面|全屏)'
const snap=new RegExp('^(?:(?:把|将|给|对)?'+screen+'(?:的|进行)?)?截(?:一张|一下|一次|个|张|一|下)?(?:屏幕截图|屏幕|屏|图)(?:一下|下)?(?:'+screen+')?')
const grab=new RegExp('^(?:截(?:取|一张|一下|张|下)?|捕获)'+screen+'的?(?:屏幕截图|截图|图|画面)?')

export function screenshotIntent(prompt){
  if(typeof prompt!=='string'||prompt.length>600)return null
  const text=prompt.trim()
  if(/[\r\n]/.test(text))return null
  const explicit=text.match(/^\/(?:screenshot|截图|截屏)(?:\s+(.+))?$/i)
  if(explicit)return destination(explicit[1]||'')
  if(/不要|不必|不用|无需|禁止|取消|停止|请勿|别|不想|暂不|不准|不许|[?？]|\b(?:don't|not|never|without)\b/i.test(text))return null
  const request=text.replace(/[。！!.]+$/,'').trim()
  const english=request.match(/^(?:please\s+)?(?:take|capture|save)\s+(?:a\s+)?screenshot(?:\s+of\s+(?:the\s+|my\s+)?(?:current\s+|primary\s+)?(?:screen|desktop))?(?:\s+and\s+save(?:\s+it)?)?(?:\s+(?:to|in)\s+(?:the\s+)?workspace)?(?:\s+(?:as|to)\s+(.+\.png["']?))?$/i)
  if(english)return destination(english[1]||'')

  const action=request.replace(/^(?:(?:麻烦你?|请你?|帮我|替我|给我|现在|立即|直接|再)\s*){0,4}/,'')
    .replace(/^保存(?:当前|现在)(?:的)?(?:电脑)?(?:主屏幕?|屏幕|桌面)的?截图/,'截图保存')
  const capture=action.match(snap)||action.match(grab)
  if(!capture)return null
  const tail=action.slice(capture[0].length).replace(/^后?[，, ]*(?:并且|并|然后|再)?\s*/,'')
  if(!tail||tail==='吧')return destination('')
  const save=tail.match(/^((?:保存|存放|存|放|写入|另存|命名)(?:(?:图片|截图|文件)?(?:在|到|至|为|成|进))?|到|至)\s*[:：]?\s*(.*)$/)
  if(!save)return null
  const dest=/(?:为|成|命名)$/.test(save[1])?save[2]:
    save[2].replace(/^(?:当前|本地)?(?:项目工作区|工作区|项目目录|项目)(?=里|中|下|根目录|并|的|[\\/,，\s]|$)(?:里|中|下|根目录)?(?:的|[\\/])?[，, ]*(?:并)?(?:命名为|保存为|文件名为)?\s*[:：]?\s*/,'')
  if(!dest&&save[2].endsWith('根目录'))return {file:'',root:true}
  if(dest&&!/\.png["”」']?$/i.test(dest))return null
  return destination(dest)
}

// For a compound request, validate the capture clause independently. Neither
// the model nor text following the clause can choose an output destination.
export function screenshotReview(prompt){
  if(typeof prompt!=='string'||prompt.length>600||/[\r\n]|不要|不用|无需|禁止|取消|请勿|别|不许/.test(prompt))return
  const match=prompt.trim().match(/^(.+?)(?:[，, ]*(?:然后|并且|并|再|之后|后|，|,)\s*)(?:请|帮我)?(?:检查|看看|看一下|分析|识别|读取|描述|告诉我|解释|说说|找出|诊断).*$/)
  if(match&&screenshotIntent(match[1]))return match[1]
}
