import {clip} from './context.mjs'
import {runChild} from './child-engine.mjs'
import {imageIntent} from './image-tools.mjs'
import {artModel,baseSide,imageSteps} from './art-model.mjs'

export const drawingInstruction='用户想要实际图片时，先理解需求，保留主体、数量、画风、色彩和构图，细化光影和必要的视觉细节，再调用本机生图工具。提示词使用英文短语，逗号分隔，先写主体和数量，再写细节和环境。单独返回 JSON {"tool":"generate_image","prompt":"English visual tags","aspect":"square","negativePrompt":"","editPrevious":false}。aspect 可选 square、landscape、portrait。修改之前的图片时设 editPrevious 为 true。文字、代码、图片说明、仅讨论绘图方法或提示词时正常回答。'
const visual=/图片|图像|相片|画面|照片|壁纸|插画|海报|封面|头像|背景图|效果图|风景图|产品图|宣传图|明信片|贺卡|绘本|手绘|插图|素描|水彩|水墨|概念图|渲染图|肖像|油画|漫画|像素画|表情包|图标|徽标|绘画|绘制|画一|横图|竖图|大图|一[张幅]|生图|logo|wallpaper|photograph|illustration|image\b|picture|poster|portrait|artwork/i
const verb=/帮我|给我|请|生成|出[个张图]|画|绘制|制作|设计|创作|做|渲染|来[一张幅个]|想[看要]|show me|create|draw|make|generate|paint|render|illustrate/i
const other=/生成(?:器|式|模型)|(?:提示词|指令词|代码|程序|脚本|文案|邮件|报告|文章|总结|教程|计划|清单|歌词|小说|诗[歌词]|一首诗|名字|名称列表|姓名|角色名|地名列表|台词|对话|问答|策划|广告词|短句|回复|祝福语|故事|表格|合同|大纲|方案|网站|前端|网页|页面|幻灯片|标题|正则|数据集|文档|文段|演讲稿|简介|说明书|翻译|描述词|课程|段落|视频|动画|音频|文字版|流程图|架构图|思维导图|二维码|密码|随机数|测试用例|配置文件|函数|变量|单元测试|项目|命令行)|\b(?:css|js|html|python|java|javascript|svg|mermaid|json|xml|sql|css|prompt|script|article|email|essay|code|story|markdown|app|website|report|poem|video)\b/i
const discussion=/^(?:为什么|如何|怎样|怎么|解释|介绍|请问|教我|what |how |why |explain )|(?:怎么|如何|能否|是否可以)(?:用|调用|实现|使用|制作|让)|(?:原理|有什么区别|设置在哪|支持哪些|怎么用|模型推荐|多少钱|哪[些个]模型)|(?:能|会|支持|可以)(?:画画|绘画|生成图[片像]|生图)[吗么啊呢?？。]*$/i
const negative=/(?:别|不必|不要|禁止|不用|无需|先不|不想|停止|取消|不需要)\s*(?:帮我|给我|再|去|真的|实际|直接|继续|用工具)*\s*(?:生成|画图|绘图|绘制|画一|生图|出图|做图|作画)|\b(?:do not|don't|never)\s+(?:draw|generate|create|paint)\b/i
const priorReference=/(?:上[一张幅次]|刚刚|刚才|之前|前面|刚生成|刚画).{0,15}(?:图|画|张|幅|照片)|原图|这[一张幅].{0,6}(?:图|画|照片)|\b(?:previous|last|original|same) (?:image|picture|photo|scene)\b/i
const fresh=/(?:另[外]?(?:再)?(?:画|做|生成)|从头(?:开始)?(?:画|生成|绘制)|(?:全新|不同|新的)(?:的)?(?:一[幅张]|图片|图像|图|插画|画面|场景)|(?:不要|不用|别|不必)(?:再)?(?:参考|用|沿用|按照|根据|继续|基于).{0,14}(?:图|画|张|幅)|\b(?:from scratch|(?:new|different) (?:image|picture|photo|scene))\b)/i
const editAction=/改[成为下换色个]|换[成为上掉个一种]|变[成得]|转[成为换]|调[成为整亮暗高低深浅]|画成|做成|替换|改动|修改|移除|删掉|删除|去掉|去除|抹掉|擦掉|移到|挪到|放到|加[上入个只一两些点几]|添加|增[添加]|添[上个一]|戴上|穿上|换装|换季节|减少|缩小|调色|重绘|裁[剪成]|扩图|扩展画面|拉宽|拉长|翻转|镜像|旋转|保留|沿用|继续用|保持|照着|仿照|改一[下改]|抬高|降低|居中|再来一[张幅]|再来个|再画一[张幅][。!！]?$/
const visualNoun=/画面|画布|图像|图片|照片|图里|图中|背景|前景|夜景|景色|衣服|发色|头发|眼睛|围巾|人物|画风|色调|风格|光线|构图|天空|表情|衣[着裳]|姿势|角度|季节|颜色|画幅|色彩|饱和度|对比度|亮度|[红绿黄蓝白灰黑彩金银紫橙粉棕青]色|文字|水印/
const shortChange=/^(?:再|更|要|来个|用|换|试试|稍微|整体|有点|改|不够|太|稍|请|能不能|让它|直接|想要|我想|这次|只要|一下|[，, ])*(?:横[版屏图向]|竖[版屏图向]|方形|正方形|宽屏|全景|特写|春[季天]|[冬秋夏][季天]|下[雪雨]|雪天|雨天|晴天|白天|黄昏|夜[晚景里]|日落|清晨|黑夜|暖色|冷色|黑白|彩色|[红绿黄蓝白灰黑金银紫橙粉棕青]色?|[亮暗暖冷深浅]|写实|动漫|卡通|水彩|水墨|油画|素描|像素|立体|真实|自然|柔和|明亮|好看|清新|精致|鲜艳|可爱|简洁)(?:的|吧|呢|吗|些|一?点[儿点]?|一些|一点点|风格?|版本?|那种|试试|看看|就好|就行|了|[。!.?！？，, ])*$/
const editEnglish=/^(?:please |can you |could you |now |just |also )*(?:(?:edit|modify|change|replace|remove|add|crop|recolor|switch|turn|convert|keep|preserve|adjust|brighten|darken|flip|rotate|redo|try|make (?:it|the|this)|another version|same scene|same image)\b|(?:slightly |a (?:little|bit) )?(?:brighter|darker|warmer|cooler|wider|closer|red|blue|green|winter|summer|night|square|landscape|portrait)\b)/i
const textChange=/换[一个]话题|换[个一]说法|修改.{0,6}(?:答案|回答|内容|文件)|(?:改成|换成|翻成|改为|转为|用)(?:中文|英文|日文|英语|汉语|日语|[一二两]句话|简体|繁体)|语言|措辞|回复|解释|回答|文件|资料库|命令|日程|任务|工作区|例子|定时|提醒|功能|插件|侧栏|快捷键|设置|界面|模式|模型|配置|接口|权限|数据库|记忆|参数|软件|按钮|音乐|聊天|继续说|不要继续|(?:加|减|乘|除以)\s*\d+$|\b(?:file|directory|folder|function|button|method|variable|example|language|paragraph|task|playlist|database|reminder)\b/i
const editQuestion=/(?:别|不要|无需|不用|先不)(?:再)?(?:改图|修改|重画|重绘|编辑|调整)|(?:能不能|是否|怎么|如何|为什么|建议|要不要).{0,8}(?:更好|合适|好看)|是什么|什么意思|为什么|有几|多少|有没有必要|好看吗|如何操作|怎么改|你觉得|会怎样|会怎么样|怎么做|怎么换|能否解释|\b(?:do not|don't) (?:change|edit|modify)\b/i
const freshCommand=/^(?:直接|请|再|帮我|给我|为我|麻烦|想要|我想)*(?:画(?!幅)|绘制|生成|做|来|设计|创作)(?:一?[幅张]|一个|一只).+|^(?:please )?(?:draw|paint|illustrate|render|generate|create)\s/i
function wantsEdit(s){
  if(textChange.test(s)&&!priorReference.test(s))return false
  if(/(?:上一?张|刚才那张|第一张|上上张|最初那张|原图|前面那张).{0,12}(?:继续|改|编辑|调整|修|重画|重做)|(?:继续|再|稍微|稍稍|稍微再)?(?:使|让|把)?.{0,18}(?:再|更|稍微|稍稍)(?:亮|暗|红|绿|蓝|暖|冷|高|大|小|低|自然|好看|真实|清楚|清晰|鲜艳|精致|细腻|柔和|近|远)(?:一?点|些|一些)|(?:其余|其他|其它|背景|画面|人物|构图|颜色).{0,4}(?:不动|不变|照旧)/.test(s))return true
  if((isRemoval.test(s)||/摆上|摆放|放[一只个条棵辆艘入置上在]|\b(?:add|insert|place|put)\b/i.test(s))&&objectRequest(s))return true
  if((s.length<28&&shortChange.test(s))||editEnglish.test(s)||/\buse the (?:same|previous|original) (?:image|scene|picture|photo)\b/i.test(s))return true
  if(/^(?:比例|宽高比|画幅|尺寸|长宽比|请|用|改成|换成|设为|来个|再来个|[ :])*\d{1,5}\s*[:x×比/]\s*\d{1,5}[。\s!！]*$/i.test(s))return true
  if(editAction.test(s)||/[改换](?:一下)?(?:背景|颜色|季节|构图|灯光|角度|表情|视角|姿势|比例|色调|衣服|画幅|字体|标题)|(?:改|编辑)(?:上[一张幅]|这张|原图)/.test(s))return true
  if(/^(?:请|帮我|请你|再|能不能|给我|只|我想|麻烦|试试|想要|还要|[ ,])*(?:加(?!油|减|密|载|速)|去掉|不要|删去|添|换[个种下]|重画|重做|多[个些点一]|少[个些点一]|更[亮暗美]|换[种个]|来一[张幅]$)/.test(s))return true
  return (priorReference.test(s)||visualNoun.test(s))&&/(?:[亮暗暖冷深浅红蓝绿高矮大白黑小淡浓美多少]一?[点些]|不要|删去|换下|加|添|[改变换用][红绿黄蓝白灰黑金银紫橙粉棕青]|变[亮暗大小]|更[加真实自然好看]|为基础|基础上|不变)/.test(s)
}
const command=/^\/(?:draw|imagine|image|生图)(?:\s+|$)/i
const analysis=/(?:分析|解读|评价|识别|介绍|解释|点评|描述一下|看看).{0,9}(?:图|照|画)|(?:这|那|上)[张幅].{0,18}(?:什么|有几|多少|怎么样|好看吗)|(?:图中|画面中).{0,12}(?:什么|有几|多少)|^(?:describe|analy[sz]e|what is|what's)\b/i
const explicitArt=/(?:生成|画|制作|创作|设计|给我)(?:一?[幅张个])?.{0,16}(?:封面|插图|插画|海报|壁纸|头像|宣传图|背景图|照片|图片|画像|图像)(?!的?(?:提示词|代码|脚本|文案|标题|描述|教程|网站|网页|程序|生成器))/
export function drawingRoute(text,{previous=false,attachment=false}={}){
  const s=text.normalize('NFKC').trim()
  if(command.test(s))return 'draw'
  if(/(?:看看|查看|观察|分析|描述|识别|解读|检查|再看|读一下).{0,28}(?:图|截图|\.(?:png|jpe?g|webp))|(?:刚才|刚刚|上次|刚)生成.{0,12}图.{0,16}(?:什么|如何|怎样|有没有|好看|哪里)/i.test(s))return 'chat'
  if(negative.test(s)||discussion.test(s)||analysis.test(s)||/^[@/]/.test(s))return 'chat'
  const editTitle=previous&&priorReference.test(s)&&/标题/.test(s)&&!other.test(s.replaceAll('标题',''))
  if(!editTitle&&(other.test(s)||/笑话|随机整数|随机字符串|段子|谜语|一首|一篇|一封/.test(s))&&!explicitArt.test(s))return 'chat'
  if(previous){
    const request=s.replace(/(?:不要|别)(?:修改|编辑|调整|改动)[^,，。；]{1,12}[,，。；]/g,'')
    if(editQuestion.test(request))return 'chat'
    if(fresh.test(s)&&(verb.test(s)||visual.test(s)))return 'draw'
    if(attachment&&!priorReference.test(s))return 'chat'
    if(imageIntent(s)==='run'&&!/生成|画一|创作|制作|绘制|重绘|generate|draw|paint/i.test(s))return 'chat'
    if(freshCommand.test(s)&&!priorReference.test(s)&&!/(?:相同|同款|类似|保留|沿用|参考|同样|不变|same)/i.test(s)){
      if(visual.test(s)||/画|绘制|draw|paint/i.test(s))return 'draw'
      return 'classify'
    }
    if(wantsEdit(s))return 'revise'
    if(/(?:刚才|刚刚|上一[张幅]|这[张幅]|原图|画面|图片|照片).{0,30}(?:哪里|什么|有没|好看|颜色|怎么样|风格|[吗呢?？])/.test(s))return 'chat'
  }
  if(/^(?:请|帮我|给我|麻烦|能不能|可以|我想请你|能否|想让你|请你|你能|直接|再|为我|你能不能|能|就|现在|[，, ])*(?:画(?!面|质|布|幅|风|笔|法|家|作|廊)|生图|出图|做图|作画|绘制|绘一)/.test(s))return 'draw'
  if(/^(?:draw|paint|illustrate|render)\s/i.test(s))return 'draw'
  if(attachment&&!/生成|重画|重绘|另画|重新画/.test(s))return 'chat'
  if(!/生成|画一|作画|绘制|制作|创作|做一|make|generate|draw/i.test(s)&&/高清|放大|增强|变清晰|修复|去噪|提高清晰度|超分|upscale|sharpen/i.test(s))return 'chat'
  if(/生成.{0,10}图(?:片|像|[，。: ]|$)/.test(s)||visual.test(s)&&verb.test(s))return 'draw'
  if(/(?:帮我|给我|请|^)(?:生成|做|创作|制作|来个|设计)\s*["'「『《“‘]/.test(s))return 'classify'
  if(/(?:帮我|请|给我|^)(?:生成|制作|创作|做)(?:一个|一幅|一张)?[^\n]{2,}/.test(s))return 'classify'
  if(visual.test(s)||/生成|创作|绘|想看|出一|想要一|帮我做|想象一下|设计一个|做一张|^generate /i.test(s))return 'offer'
  return 'chat'
}

// The caller supplies the nearest image from this conversation. An ordinary
// image question or an independent drawing request must not consume it.
const styleSource=/(?:参考|参照|借鉴|根据|基于|模仿|仿照|照搬|复刻|复制|还原|套用|沿用|保留|保持|延续|照着|按照?|学|依照|同款|同样|这[个种张幅]|那[个种张幅]|原图|上传|附件|相同|类似|一致)[^,。;!?]{0,32}?(?:画风|风格|笔触|用色|配色)|(?:画风|风格|笔触|配色).{0,9}(?:一样|不变|一致|类似|相同|参考|迁移到|套用到)|\b(?:this|that|its|image's|photo's|reference|copy|match|imitate|follow|mimic|keep|apply|same|similar)\b[^,;.!?]{0,38}\b(?:style|palette|brushwork)\b|\b(?:style|brushwork|palette) (?:of|reference)\b/i
const compositionSource=/(?:参考|参照|借鉴|保留|保持|模仿|复刻|按照?|沿用|仿照|照着|同款|同样|相同|类似).{0,18}(?:构图|布局|姿势|姿态|镜头|角度|透视|视角|比例关系)|(?:构图|姿势|布局|视角)(?:一样|相同|类似|不变)|\b(?:same|similar|this|original|reference|retain|match|use|keep|follow)\b.{0,24}\b(?:composition|framing|layout|pose|camera angle|perspective)\b/i
const referenceSource=/(?:参考|借鉴|根据|基于|模仿|仿照|仿着|照着|参照|按照?|依照|对照|照搬|复刻|以|用|跟|像).{0,22}(?:这[个张幅]|此[图照]|附件|上传|原[图画照]|图片|图像|照片|张图|张画|幅画|图里|样图|参考图|底图|素材)|参考图|图生图|以图生图|当做?参考|作为参考|为参考|做参考|照着画|\b(?:reference|img2img|image[- ]to[- ]image|like this|(?:using|use|based on) (?:this|it|the (?:image|photo)))\b/i
const newVariation=/(?:再来|重新生成|重画|再画)(?:一[张幅])?(?:吧|试试)?[!。. ?]*$|仿[画制]|类似的?|相似的?|差不多的?|同款|同类型|一模一样的?|\b(?:similar|another (?:one|version|variation)|variation|variant|recreate|replicate)\b/i
const createArt=/(?:生图|出图|生成|绘制|作画|画(?:出|一|个|只|张|幅|条|辆|头|座|点|两)|来一?[张幅个]|做[个张幅一]|创作|制作|设计|做成|出一[张幅])|\b(?:make|draw|paint|create|generate|render|illustrate|design)\b/i

export function referenceIntent(text){
  const s=String(text||'').normalize('NFKC').trim()
  if(!s||/^[@/]/.test(s)&&!command.test(s))return null
  if(negative.test(s)||discussion.test(s)||editQuestion.test(s)||analysis.test(s)||
    /(?:不要|不用|不需要|禁止|别|无需)(?:再)?(?:模仿|参考|仿照|沿用|使用这|用原)(?!内容|主体)|(?:单独|只)(?:看|分析|解释|描述)|(?:怎么|如何|学习).{0,10}(?:模仿|绘制|作画|画出|生图)|(?:是什么|叫什么|有什么|属于什么|有几|是否|有多少|怎么样|哪种|怎么画|怎么看|好看吗|看得见吗|有没有办法)|\b(?:describe|explain|how (?:do|can|to)|what (?:is|style)|why|(?:do not|don't) (?:use|copy|reference))\b/i.test(s))return null
  if(other.test(s)&&!explicitArt.test(s)&&!(priorReference.test(s)&&/标题/.test(s)&&!other.test(s.replaceAll('标题',''))))return null
  const make=createArt.test(s),variation=newVariation.test(s)
  if(!make&&/(?:能否|能不能|可以|支持|可不可以|会).{0,30}(?:模仿|参考|仿照|仿画|画风|风格|构图|图生图)[吗么呢?。! ]*$|\bcan you (?:match|copy|mimic|follow|use) .*?\?$/i.test(s))return null
  if(/\b(?:sharper|clearer|upscale|sharpen)\b/i.test(s)||imageIntent(s)==='run'&&(!make||/放大|变清晰|增强细节|高清化|超分/i.test(s)))return null
  const style=styleSource.test(s),layout=compositionSource.test(s),reference=referenceSource.test(s)
  const modify=/修改|编辑|改[成为]|换成|改一下|换[上掉]|去掉|去除|添加|增加|替换|移除|删除|变成|\b(?:edit|modify|add|change|remove|replace|erase)\b/i.test(s)
  const newMain=/(?:换(?:个|一|主)|(?:主体|主角)(?:换|改|变)|另画|instead|(?:画风|风格)[,。; ]+换成|(?:模仿|参考).{0,20}(?:画风|风格).{0,16}换成)/i.test(s)
  if(style&&!layout&&(!modify||make||newMain)&&
      (make||variation||/参考|模仿|仿照|借鉴|沿用|套用|迁移到|按|保持|延续|保留|使用|以.{0,12}为参考|换|\b(?:same|use|match|mimic|imitate|apply|copy|instead)\b/i.test(s)))return 'style'
  if(!make&&modify&&drawingRoute(s,{previous:true})==='revise')return 'revise'
  if((layout||reference)&&(make||variation||/参考图|仿[画制照]|模仿|以图生图|图生图|构图|布局|姿势|用.{0,10}参考|当做?参考|作为参考|为参考|\b(?:use|match|img2img|image[- ]to[- ]image)\b/i.test(s)))return 'reference'
  if(variation&&(make||/来一[张幅]|再来|重画|复刻|\b(?:another|variation|variant|recreate|replicate)\b/i.test(s)))return 'reference'
  if(command.test(s))return null
  if(drawingRoute(s,{previous:true})==='revise'||/编辑一下|修一修|美化|润色照片|抠图|抠出|修图|修一下.{0,12}(?:图|照)|\b(?:render|paint|draw) (?:this|the uploaded) (?:photo|picture|image) as\b/i.test(s))return 'revise'
  return null
}

const ratios={portrait:.75,square:1,landscape:4/3}
function ratioText(text){
  const normalized=text.normalize('NFKC')
  const target=normalized.split(/改成|换成|调整为|改为|变成|转成|crop to|change.+?to /i).at(-1)
  const s=target!==normalized&&/(?:\d\s*[:×xX*比/]\s*\d|横[屏幅版向图]|竖[屏幅版向图]|方[形图]|正方|壁纸|vertical|horizontal|square)/i.test(target)?target:normalized
  const m=s.match(/(?:^|[^\d])(\d{1,5})\s*(?:[:×xX*比/])\s*(\d{1,5})(?!\d)/)
  if(m&&Number(m[1])&&Number(m[2])&&(+m[1]<=30&&+m[2]<=30||+m[1]>=64&&+m[2]>=64)){
    const ratio=+m[1]/+m[2]
    if(ratio<.25||ratio>4)throw Error('画幅支持 1:4 到 4:1 之间的比例。')
    return ratio
  }
  if(/竖[屏幅版向图]|纵[向版]|vertical|portrait orientation/i.test(s))return ratios.portrait
  if(/横[屏幅版向图]|宽[屏幅]|landscape orientation|horizontal|widescreen/i.test(s))return ratios.landscape
  if(/方形|正方|方图|square/i.test(s))return 1
  if(/手机壁纸|phone wallpaper/i.test(s))return 9/16
  if(/桌面壁纸|desktop wallpaper/i.test(s))return 16/9
  return 0
}
function subjectRatio(text){
  if(/手机壁纸|phone wallpaper/i.test(text))return 9/16
  if(/桌面壁纸|desktop wallpaper/i.test(text))return 16/9
  if(/头像|徽标|表情包|图标|标志|贴纸|logo|avatar|icon\b|sticker/i.test(text))return 1
  if(/肖像|人像|海报|全身|封面|高塔|摩天大楼|portrait|poster|full.body|book cover/i.test(text))return .75
  if(/山脉|雪山|风景|全景|湖畔|湖边|草原|天际线|群山|海岸|日落|海滩|室内|合影|landscape|panoram|skyline|horizon|beach|mountains|wide shot|sunset|interior/i.test(text))return 4/3
  return 0
}
export function dimensions(text,fallback='square'){
  const ratio=ratioText(text)||(typeof fallback==='number'?fallback:ratios[fallback])||1
  const aspect=ratio===1?'square':ratio>1?'landscape':'portrait'
  const long=baseSide,short=Math.max(long/4,Math.round(long*Math.min(ratio,1/ratio)/8)*8)
  const end=Math.round(2048*Math.min(ratio,1/ratio))
  const [width,height,outputWidth,outputHeight]=ratio>=1?[long,short,2048,end]:[short,long,end,2048]
  return {width,height,aspect,outputWidth,outputHeight}
}
const clean=(s,max=540)=>String(s||'').replace(/[\p{Cc}\p{Cf}]+/gu,' ').replace(/\s+/g,' ').trim().slice(0,max)
const english=s=>/[A-Za-z]{2,}/.test(s)&&!/\p{Script=Han}/u.test(s)
const styles={'海报':'graphic poster art','室内设计':'interior design, architectural photography','徽标':'simple flat logo design','插画':'illustration','职业形象照':'professional headshot, studio light','图标':'minimalist icon','产品照':'product photography','周边商品':'merchandise mockup','信息图':'infographic illustration','宣传单':'flyer design','设计图':'industrial design sketch','水彩':'watercolor on paper','静物':'still life','日用品':'catalog product photography','陶艺':'ceramic art'}
export function lastDrawing(thread){
  return thread.messages.findLast(m=>m.role==='assistant'&&m.image?.kind==='generation'&&
    !m.error&&!m.cancelled&&!m.canceled)?.image??null
}
// Separate only explicit exclusions before translation. Never let the
// translator move parts of the requested scene into the negative prompt.
function separate(text){
  const banned=[]
  const exclude=(_,phrase)=>{
    const item=phrase.trim().replace(/^(?:图中|图里|图片中|画面中|原来|上面|背景里)的?|^the\s+/i,'').replace(/了$|吧$|即可$/,'')
    if(item)banned.push(item)
    return ''
  }
  const positive=text
    .replace(/(?:把|将)([^，。；,;!！?？\n]{1,40}?)(?:去掉|去除|删除|移除|抹掉|擦掉|删掉)/g,exclude)
    .replace(/(?:不要有|不要出现|不要加|不要(?!改|变|动|调整|修改|编辑|更改|移动|重|从|裁|影响|丢|用|参考|更换|太|那么)|避免出现|不包含|不需要(?!改|变|动)|别加|不带|去掉|移除|删除|删掉|去除|擦掉|不加|排除|without\s+|\bno\s+|\bremove\s+)([^，。；,;!！?？“”"'\n]+)/gi,exclude)
  return {positive:positive.replace(/^[，。；,;!！?？“"'\s]+|[，。；,;!！?？“”"'\s]+$/gu,''),banned:banned.join(', ')}
}
const excludeNames=new Map([['文字','text, letters'],['字','text'],['水印','watermark'],['人物','people'],['人','people'],['行人','pedestrians'],['路人','pedestrians'],['背景','background'],['边框','frame'],['车辆','cars'],['车','cars'],['猫','cats'],['狗','dogs'],['围巾','scarf'],['帽子','hat'],['眼镜','glasses']])
const defaults='low quality, blurry, watermark, distorted, jpeg artifacts, lowres, bad anatomy, bad hands, extra fingers, missing fingers, low score, signature'
// Only one spatially isolated object can be edited by one mask. Keep
// instructions about the rest of the scene out of the object phrase.
// Consume the full verb in “把鸟消除掉” so 掉 cannot be read as the object.
const isRemoval=/(?:去除|移除|删除|擦除|消除|清除)掉?|去掉|移走|删掉|删去|消去|抹掉|擦掉|拿掉|\b(?:remove|erase|delete|take out)\b/i
const objectVerbs=new RegExp(isRemoval.source+'|'+/添加|增加|加上|加入|添上|加|摆放|摆上|放置|放上|放入|放|\b(?:add|insert|put|place)\b/.source,'gi')
const keepClause=/^(?:(?:请|同时|其余|其他|其它|别的|只|都|尽量|并|还要|仍然|务必|再|但|并且|一切)*(?:保留|保持|不变|不要动|不要改|别动|别改|不动)|(?:其余|其他|其它).{0,15}不变$|(?:keep|keeping|preserve|preserving|leave|leaving|without changing)\b)/i
const wholeScene=/天气|季节|阴天|晴天|夜景|下雨|下雪|大雪|小雪|雨雾|薄雾|浓雾|雨滴|雪花|[春夏秋冬][天季]|画风|风格|滤镜|背景色|光线|光照|高光|日照|阳光|光影|暖光|灯光|柔光|光晕|曝光|亮度|色彩|颜色|色调|色温|饱和|对比|阴影|细节|锐化|清晰|模糊|景深|质感|特效|噪点|颗粒|反射|反光|倒影|氛围|水印|文字|字样|标题|边框|分辨率|尺寸|画幅|构图|比例|横版|竖版|(?:像素|水墨|油|水彩)画|(?:修改|改变|调整|改成|改为|换成|换为|变成|变为|替换|改色)|\d\s*[:×x/]\s*\d|\b(?:light(?:ing)?|sunlight|brightness|shadows?|contrast|saturation|effects?|style|weather|rain|fog|snow|summer|winter|spring|autumn|filter|blur|texture|detail[s]?|text|watermark|background|aspect ratio|crop|change|replace|resize|turn|make)\b/i
function stripFrame(s){
  return s.trim().replace(/^(?:请你?|帮我|帮忙|麻烦你?|你能|可以|能否|能不能|给我|我想要?|我要|只|这次|先|再|把|将|从|在|于|对|为|\s)+/,'')
    .replace(/^(?:(?:刚刚|刚才|之前|上次|刚|原来)(?:生成|画|输出)?的?)?(?:上|这|那|前|原)?(?:一?[张幅])?(?:图片|图像|照片|画面|画(?=中|里|内|上)|图)(?:里|中|内|上)?(?:面)?的?/,'')
    .replace(/^(?:please |can you |could you |just |only |now |also |the |an? |one |another )+/i,'')
    .replace(/^(?:(?:previous|last|original|this|that) )?(?:image|picture|photograph|photo|scene)$/i,'')
    .replace(/(?:一下|再|也|只|请|吧|了|好吗|可以吗|行吗|吗|please)$/i,'').trim()
}
export function objectRequest(description){
  if(description.length>220)return
  const parts=description.normalize('NFKC').replace(/[.?!。！？，,;；]+$/,'')
    .replace(/^((?:in|on|at|near|by)\s+[^,]{1,35}|[^,]{0,12}(?:[左右上下][边角侧]|旁边|湖面上?|树下|中间)),\s*/i,
      (all,where)=>keepClause.test(where)?all:where+' ')
    .replace(/(?:并且|并|同时|但)(?=保持|保留|不动|不改|其他|其余)|\b(?:and|but|while)\s+(?=keep|preserv|leav)/gi,',')
    .split(/[,;。]/).map(s=>s.trim()).filter(Boolean)
  const commands=parts.filter(s=>!keepClause.test(s))
  if(commands.length!==1)return
  const [cmd]=commands
  const ops=[...description.matchAll(objectVerbs)]
  if(ops.length!==1||/(?:别|不要|无需|不用|取消|别再|禁止|不必|不想|do not|don't|never)/i.test(cmd))return
  const [verb]=ops[0],at=cmd.indexOf(verb)
  if(at<0||wholeScene.test(cmd.replace(/\b(?:in|at|from) (?:the )?background\b/i,'')))return
  const action=isRemoval.test(verb)?'remove':'add'
  const tail=cmd.slice(at+verb.length).trim()
  const before=stripFrame(cmd.slice(0,at)),after=stripFrame(tail)
  let subject=after||(action==='remove'?before:''),location=after?before:''
  if(action==='add'&&before&&/^[在到于]/.test(tail)){
    subject=before
    location=tail.slice(1)
  }
  const trailing=subject.match(/^(.+?)(?:\s+(?:from|in|on|at|to|into)\s+|(?:放)?[在到])(.+)$/i)
  const adjacent=subject.match(/^(.+?)\s+((?:next to|beside|near|under|behind|by|in front of|to the left of|to the right of)\s+.+)$/i)
  const leading=subject.match(/^(.{0,10}?(?:[左右上下][上下]?(?:角|边|侧|方)|旁边|旁|附近|湖面上?|水面上?|湖边|前景|背景|中央|中间|树下|天空中))(?:里|上)?的?(.+)$/)
  if(adjacent||trailing){
    const match=adjacent||trailing
    subject=match[1].trim()
    location=stripFrame(match[2])||location
  }else if(leading){
    location=leading[1]
    subject=leading[2]
  }
  location=location.replace(/^from |^in |^at |^on /i,'').replace(/^the /i,'')
    .replace(/(湖面|海面|水面|地面|桌面|屋顶)上$/,'$1').replace(/的$/,'').trim()
  subject=subject.replace(/^(?:这|那|一|1)?[只艘条棵个座顶盏辆间朵颗把张架头匹栋台件支块]/,'').trim()
  if(!subject||subject.length>60||location.length>48||
    /[,、&和及或并]|而且|然后|还有|顺便|同时|一群|一排|多个|[二三四五六七八九十两几\d]+[只艘条棵个座顶盏辆间朵颗把张架头匹栋台件支块]|\b(?:and|or|plus|several|many|multiple|two|three|four|some|another|then|both|all)\b/i.test(subject+' '+location)||
    /^(?:它|这个|那个|东西|物体|元素|内容|画面|背景|天空|人群|雾气?|雨|雪|光|一点|些|一些|字|it|this|that|something|objects?|glow|sky)$|^(?:点|些|一点|一些)|\b(?:tents|birds|boats|cars|cats|dogs|trees|buildings|people)$/i.test(subject))return
  return {action,subject,location,keep:parts.filter(s=>s!==cmd).join(', ')}
}
const knownObjects=new Map(Object.entries({
  帐篷:'tent',帐蓬:'tent',露营帐篷:'camping tent',小船:'small boat',船:'boat',木船:'wooden boat',帆船:'sailboat',
  小舟:'small boat',飞鸟:'flying bird',鸟:'bird',小鸟:'small bird',猫:'cat',小猫:'kitten',狗:'dog',小狗:'puppy',
  人:'person',人物:'person',行人:'pedestrian',路人:'pedestrian',小屋:'cabin',木屋:'wooden house',房子:'house',树:'tree',松树:'pine tree',
  汽车:'car',车:'car',星星:'star',花:'flower',围巾:'scarf',帽子:'hat',眼镜:'glasses'
}))
const objectColors={红:'red',黄:'yellow',绿:'green',蓝:'blue',白:'white',黑:'black',橙:'orange',紫:'purple',粉:'pink',金:'golden',银:'silver',灰:'gray',棕:'brown'}
async function objectEnglish(subject,ask){
  if(english(subject))return subject
  const match=subject.match(/^([红黄绿蓝白黑橙紫粉金银灰棕])色?的?(.+)$/)
  const noun=knownObjects.get(match?match[2]:subject)
  if(noun&&match){
    const color=objectColors[match[1]]
    return noun.startsWith('small ')?'small '+color+' '+noun.slice(6):color+' '+noun
  }
  if(noun)return noun
  return ask('请把这个物体逐字翻译成简短的英文名词短语。保留颜色和材质，省略量词和冠词。仅输出物体词组，不描述场景。\n'+subject,24)
}
async function planObject(description,ask){
  const object=objectRequest(description)
  if(!object)return
  const {action,subject,location}=object
  const term=(await objectEnglish(subject,ask)).replace(/^(a|an|the) /i,'').replace(/[.]$/,'').trim()
  if(!/^[a-z][a-z'-]*(?: [a-z][a-z'-]*){0,7}$/i.test(term)||wholeScene.test(term)||
    /\b(?:and|without|from|in|on|to|the|near|under)\b/i.test(term))return
  return {localEdit:{action,subject,location,english:term},keep:object.keep}
}
// A small captioner may copy an explicitly erased accessory from the old
// description. Keep it out of the positive input to both generation stages.
function withoutObjects(caption,erase){
  for(const raw of erase.toLowerCase().split(/,\s*/)){
    if(!/^[a-z]+(?: [a-z]+){0,4}$/.test(raw))continue
    const head=raw.split(' ').at(-1)
    const relation='(?:(?:wearing|with|holding|carrying|next to|beside|near|under|on|and) )?'
    const article='(?:(?:a|an|the|his|her|their|its|some|two|three) )?'
    const modifier='(?:(?:tiny|small|large|big|red|blue|gray|grey|brown|orange|yellow|green|pink|white|black|purple|silver|golden|wooden|woolen|bright|light|dark) ){0,5}'
    const phrase=new RegExp('\\b'+relation+article+modifier+'(?:'+raw+'|'+head+'s?)\\b','gi')
    caption=caption.replace(phrase,'')
  }
  return caption.replace(/\s+/g,' ').replace(/\s+([,.])/g,'$1').trim()
}
const synonyms=[['people','person','man','woman','pedestrian','pedestrians','girl','boy','human','humans'],['text','letters','lettering','words','typography','writing'],['car','cars','vehicles','vehicle']]
function priorExclusions(previous,change,caption){
  const old=previous?.negativePrompt||''
  if(!old||/取消(?:全部|所有)?排除|清空反向提示/.test(change))return ''
  const parts=old.split(',').map(s=>s.trim().toLowerCase())
  const allow=new Set(separate(caption).positive.toLowerCase().replace(/\b\w+-free\b/g,'').match(/[a-z]+/g)||[])
  for(const [name,words] of excludeNames){
    if(new RegExp('(?:加上|加入|添加|增加|保留|允许|改用|需要|写上|加点|加个|要有).{0,5}'+name).test(change))
      for(const word of words.split(', '))allow.add(word)
  }
  for(const group of synonyms)if(group.some(w=>allow.has(w)))for(const w of group)allow.add(w)
  return parts.filter(s=>s&&!defaults.split(', ').includes(s)&&!allow.has(s)&&
    !allow.has(s.endsWith('s')?s.slice(0,-1):s+'s')).join(', ')
}
function editParameters(change,previous,model,ratio,prior){
  if(!previous)return {}
  const reframed=prior&&Math.abs(ratio-prior)>.01
  const strength=/大幅|彻底|完全改变|dramatic|major change/i.test(change)?.78:
    /稍微|微调|一点点|细调|轻微|略微|小幅|slightly|subtle|a little/i.test(change)?.42:
    /画风|风格|水彩|油画|水墨|动漫|漫画|素描|卡通|二次元|写实|style|watercolou?r|anime|oil painting/i.test(change)?.72:
    /(?:加|添|删除|删掉|去除|去掉|移除|换个背景|换背景|替换|增加|戴上|穿上|冬|夏|秋|春|下雪|下雨|夜晚|夜景|白天|日落|add|remove|replace|winter|summer|autumn|spring|night|sunset)/i.test(change)?.65:
    /色|明暗|亮|暗|饱和|光线|colou?r|brighter|darker/i.test(change)?.5:reframed?.48:.55
  const variation=/再来一[幅张]|随机(?:种子)?|换个种子|不同版本|再试一次|variation|different seed|random seed|another version/i.test(change)
  const sameSeed=/(?:相同|沿用|原来的?|上次的?|保持|同一[个颗]?)种子|same seed/i.test(change)
  const seed=previous.seed
  const reusable=Number.isInteger(seed)&&seed>=0&&seed<=2147483647&&
    (sameSeed||!variation&&!reframed&&(!previous.model||previous.model===model))
  return reusable?{strength,seed}:{strength}
}
// Walk the actual parent IDs rather than taking arbitrary recent prompts.
// Keep the root and the most recent edits, bounded for small local contexts.
export function lineage(thread,image){
  if(!image?.parentId||!thread)return ''
  const byId=new Map(thread.messages.filter(m=>m.role==='assistant'&&m.image?.kind==='generation'&&
    !m.error&&!m.cancelled&&!m.canceled).map(m=>[m.image.id,m.image]))
  const trail=[],seen=new Set([image.id])
  for(let p=byId.get(image.parentId);p&&!seen.has(p.id);p=byId.get(p.parentId)){
    seen.add(p.id)
    if(p.prompt)trail.push(clean(p.prompt,220))
  }
  if(!trail.length)return ''
  const history=trail.length>3?[trail.at(-1),...trail.slice(0,2).reverse()]:trail.reverse()
  return 'Earlier versions for continuity only. Do not reintroduce replaced or removed objects. The latest image and the new change take priority.\n'+history.join('\n')+'\n'
}
export async function drawingPlan(text,{settings={},previous,template,call,signal,decide=false,planner=runChild,ratioHint,variation=false,refine=false,thread}={}){
  const description=clean(text.replace(command,''),1600)
  if(!description)throw Error('请描述想画的主体和场景。')
  const style=Object.hasOwn(styles,template)?styles[template]:''
  const ask=async (content,maxTokens=150)=>{
    const text=await planner({messages:[{role:'user',content}],signal,maxTokens})
    return clean(text.replace(/^[\s"'*]+|[\s"'*]+$/g,'').replace(/^(?:prompt|description|caption|output|English translation|translation|译文)\s*[:：]\s*/i,''))
  }
  if(decide){
    const intent=await ask('判断用户要的最终作品。只输出一个词。想要新画面、场景、图像或角色外观请输出 IMAGE，想要文字、信息、代码或其他内容请输出 TEXT。需求如下：\n'+clip(description,1200),12)
    if(!/^IMAGE\b/i.test(intent))return null
  }
  const subject=description.replace(/^(?:请|帮我|给我|请你|麻烦|来|再|为我|直接|能不能)*(?:生成|绘制|画出|画|制作|创作|做)(?:一张|一幅|张|幅)?(?:图片|图像)?[:：\s]*/,'')
    .replace(/^(?:please )?(?:draw|create|generate|make|paint|render)\s+(?:(?:a|an) (?:picture|image|illustration|photo) of )?/i,'')
  const object=previous&&!variation?await planObject(description,ask):null
  const removing=object?.localEdit.action==='remove'
  const {positive,banned}=removing?{positive:object.keep,banned:object.localEdit.english}:separate(subject)
  const translate=async value=>refine?ask('Prepare one detailed English visual caption for Animagine XL 4.0 in comma-separated tags. Begin with the requested subject count, subject and identity if given. Keep the requested colors, positions, style, composition and exact lettering. Refine lighting, materials and framing only where left open. Do not add unrelated objects. Output only 25 to 60 words, no instructions, negatives, Markdown or commentary.'+(style?'\nMedium: '+style:'')+'\nScene: '+clip(value,1700),180):
    english(value)?value:await ask('Translate the Chinese visual description below into a single fluent English caption. Preserve every subject, count, color, position and art style. Do not explain, do not add details. Only output the English translation.\n\n'+clip(value,1700))
  // Translating an exclusion as a full scene can invent attributes and
  // accidentally suppress unrelated parts of the requested picture.
  const removed=banned?(excludeNames.get(banned)||(english(banned)?banned:
    await ask('这是词典翻译。将下列要去除的物品逐字译成英文名词或名词短语，用英文逗号分隔。不要描述画面或补充原文没有的属性。只输出词组。例如“红椅子”译为“red chair”。\n'+clip(banned,250),48))):''
  const erase=previous&&(removing||/(?:去掉|移除|删除|删掉|去除|擦掉|抹掉|\bremove\b)/i.test(description))&&
    !/(?:改为|改成|替换|换成|变成|instead|replace)/i.test(description)?removed:''
  const revision=removed?'Erase '+removed+' from the scene. Rewrite the original without any mention of '+removed+'. '+positive:positive
  const original=previous?withoutObjects(separate(clean(previous.prompt)).positive,erase):''
  const caption=variation?
    await ask('Write one English image caption for a new variation using the reference composition. Prioritize the requested new subject and visible details. Keep the original framing, perspective and lighting unless changed. If no subject was specified, retain the scene. Omit excluded items. Return only a caption, without instructions.\nOriginal: '+original+'\nChange: '+clip(positive,1300)+(removed?'\nRemove: '+removed:'')):
    previous?
    await ask('Revise the image caption according to the edit in Chinese or English. Describe the finished picture in English comma-separated tags, subjects first. Keep every unchanged subject, detail, count, color, style and composition. Replace old attributes with the requested ones. Omit removed elements entirely. No instructions, explanations or negative wording.\n'+lineage(thread,previous)+'Original: '+original+'\nChange: '+clip(revision,1300)+(removed?'\nRemove: '+removed:'')):
    english(call?.prompt||'')?clean(call.prompt):await translate(positive||description)
  const added=object?.localEdit.action==='add'?object.localEdit.english:''
  const prompt=erase?withoutObjects(caption,erase):
    added&&!caption.toLowerCase().includes(added.split(' ').at(-1).toLowerCase())?caption+', '+added:caption
  const exclusions=[removed,call?.negativePrompt,priorExclusions(previous,positive,prompt)]
  const negativePrompt=clean([...new Set(exclusions.filter(Boolean).join(', ').split(/,\s*/))].filter(x=>!defaults.split(', ').includes(x)).join(', '),220)
  if(!english(prompt)||prompt==='TEXT')throw Error('未能整理出可用的英文画面描述，请补充想画的主体、环境或风格。')
  const model=artModel
  const steps=imageSteps(settings.imageSteps)
  const prior=previous?.width&&previous?.height?previous.width/previous.height:ratios[previous?.aspect]
  let ratio=ratioText(description)||ratioHint||prior||ratios[settings.requestAspect]||ratios[call?.aspect]||subjectRatio(description+' '+prompt+' '+(template||''))
  if(!ratio){
    const pick=await ask('Choose the best framing for this illustration. Respond only with LANDSCAPE for a wide view, PORTRAIT for tall subjects, or SQUARE for a centered subject. Scene: '+prompt,10)
      .catch(err=>{signal?.throwIfAborted();return ''})
    ratio=ratios[pick.toLowerCase().match(/landscape|square|portrait/)?.[0]]||1
  }
  return {
    ...(object&&(!prior||Math.abs(ratio-prior)<.01)?{localEdit:object.localEdit}:{}),
    prompt:[style,prompt].filter(Boolean).join(', '),
    negativePrompt:[negativePrompt,defaults].filter(Boolean).join(', '),
    description:description.slice(0,180),steps,...dimensions(description,ratio),
    model,preserveDetails:settings.preserveDetails!==false,...(variation?{strength:.52}:editParameters(description,previous,model,ratio,prior))
  }
}

function newSubject(text){
  return text.replace(command,'')
    .replace(/(?:不要|不必|不用|别|无需)(?:照搬|参考|复制|沿用|模仿)(?:原图的?)?(?:内容|主体|构图|场景)/g,'')
    .replace(/(?:画风|风格|笔触|配色)(?:与|和|跟)[^,，。；;!！?？]{1,16}?(?:一致|一样|相同|类似)的?/g,'')
    .replace(/(?:请)?(?:把|将)[^,，。；;!！?？]{1,22}?(?:画风|风格|笔触|配色)(?:迁移到|套用到)/g,'')
    .replace(/(?:请)?(?:把|将|用|以)[^,，。；;!！?？]{1,18}?(?:当作|作为|当成|做|为)(?:画风|风格|笔触|配色)参考/g,'')
    .replace(/(?:只|仅|请)?(?:参考|参照|借鉴|根据|基于|模仿|仿照|复刻|复制|套用|沿用|保留|保持|延续|照着?|按照?|使用|用|依照|以|和它|同款|同样|这种|这个|相同|类似|一致)[^,，。；;!！?？]{0,28}?(?:画风|风格|笔触|用色|配色)(?:[和与、及](?:画风|风格|笔触|用色|配色))*(?:不变|为参考|一样|相同)?的?/gi,'')
    .replace(/\b(?:use|using|take) (?:this|the|that|the attached) (?:image|picture|photo|illustration) as (?:a |the )?style reference(?: to| for| and)?\b/gi,'')
    .replace(/\b(?:(?:use|using|in|with|copy|match|mimic|follow|imitate|apply|keep)\s+|(?=same style))(?:the |a |this |that |its |same |similar |art |artistic |image's |picture's |photo's |reference |attached |provided )*(?:style|palette|brushwork)(?: of (?:this|the|the attached|the uploaded|the reference) (?:image|picture|photo|illustration))?(?: to| for| and)?\b/gi,'')
    .replace(/^[\s,，。;；:：]+|[\s,，。;；:：]+$/g,'').replace(/^(?:but |(?:把?(?:主角|主体))?换成)/i,'').trim()
}

export async function referencePlan(text,{settings={},signal,intent=referenceIntent(text),caption,previous,planner=runChild,refine=false,thread}={}){
  if(!['style','reference','revise'].includes(intent))return null
  signal?.throwIfAborted()
  const description=clean(text,1600)
  // A style-only request must never fall back to the previous subject.
  const source=clean(caption||(intent!=='style'&&previous?.prompt)||'').replace(/^(?:description|style|caption|visual style)\s*:\s*/i,'')
  if(!english(source))throw Error(intent==='style'?'未能识别参考图的画风，请换一张清晰的参考图。':'未能识别参考图的内容，请重新添加图片。')
  const ratio=previous?.width/previous?.height
  const prior=Number.isFinite(ratio)&&ratio>0?Math.max(.25,Math.min(4,ratio)):ratios[previous?.aspect]
  const requestRatio=ratioText(description)||ratios[settings.requestAspect]
  if(intent==='style'){
    const subject=newSubject(description)
    if(!subject||/^(?:帮我|请|给我|再|画|生成|一张|一幅|图片|图像|图|来|吧|的|相同|新的|[，,。 ])+$/.test(subject))
      throw Error('请补充想用这种画风绘制的主体或场景。')
    const plan=await drawingPlan(subject,{settings,signal,planner,refine,ratioHint:requestRatio||subjectRatio(subject)||prior})
    return {...plan,prompt:plan.prompt+', '+clean(source,400),description:description.slice(0,180)}
  }
  const original={id:previous?.id,parentId:previous?.parentId,prompt:source,width:previous?.width,height:previous?.height,aspect:previous?.aspect}
  if(intent==='revise')Object.assign(original,{negativePrompt:previous?.negativePrompt,seed:previous?.seed,model:previous?.model})
  return drawingPlan(description,{settings,signal,planner,refine,thread,previous:original,variation:intent==='reference',ratioHint:requestRatio||prior})
}
