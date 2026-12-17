import { createHash } from 'node:crypto'
import { tokens, effortLabels, savedPower, isEditorReply } from './context.mjs'

export function profileFields(input){
  const fields={}
  if(typeof input.profileCompanion==='boolean')fields.profileCompanion=input.profileCompanion
  for(const key of ['profileHandle','profileEmail','profileAge','profileSite']){
    if(typeof input[key]!=='string')continue
    const value=input[key].trim()
    if(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value))throw Error('输入中包含不可用的字符。')
    if(key==='profileHandle'&&!/^[\p{L}\p{N}_.-]{0,32}$/u.test(value))throw Error('用户名最多 32 个字符，仅可使用文字、数字、下划线、短横和点。')
    if(key==='profileEmail'&&value&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value)||value.length>254))throw Error('请检查电子邮箱地址。')
    if(key==='profileAge'&&!['','未满 18 岁','18 至 24 岁','25 至 34 岁','35 至 44 岁','45 岁及以上'].includes(value))throw Error('请选择年龄范围。')
    if(key==='profileSite'&&value){
      const url=URL.parse(value)
      if(!url||!/^https?:$/.test(url.protocol)||url.username||url.password||value.length>1000)throw Error('请填写不含账号和密码的 HTTP 或 HTTPS 网址。')
    }
    fields[key]=value
  }
  return fields
}

// Calendar days are local dates. UTC day numbers allow stable streaks across DST.
const dayOf=d=>Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/86400000
const tools={read:'读取文件',glob:'搜索文件',grep:'搜索内容',edit:'编辑文件',write:'写入文件',check:'检查语法',screenshot:'屏幕截图'}
function toolCounts(m){
  const counts={}
  const add=(key,n=1)=>counts[key]=(counts[key]||0)+n
  for(const op of m.tools||[])if(Object.hasOwn(tools,op.tool))add(tools[op.tool])
  if(m.childTasks?.length)add('子智能体',m.childTasks.length)
  if(m.image)add(m.image.kind==='generation'?'图像生成':'图像高清化')
  for(const entry of m.viewed||[]){
    if(entry.mode==='vision'||(entry.mode==='sent'&&entry.source==='workspace'))add('查看图像')
    else if(entry.mode==='ocr')add('识别文字')
  }
  if(m.sources?.length)add('联网搜索')
  if(m.memory?.documents?.length)add('资料库')
  return counts
}

// Keep only numeric activity and fixed categories when a chat is deleted.
export function usageRecords(thread){
  if(thread.temporary)return []
  const records=[]
  let question=''
  for(const m of thread.messages){
    if(m.role==='user'){if(!isEditorReply(m))question=m.content||'';continue}
    if(m.role!=='assistant'||!Number.isFinite(m.time)||m.error||!m.content)continue
    // A branch replaces IDs. Hash the existing deduplication key to omit model names.
    const identity=[m.time,m.duration,m.model,m.content.length,question.length].join('/')
    const key=createHash('sha256').update(identity).digest('base64url')
    const {effort,fast}=savedPower(m)
    const cost=Number.isSafeInteger(m.tokenUsage)&&m.tokenUsage>0
      ?m.tokenUsage
      :tokens(question)+tokens(m.content)+(m.progressNotes||[]).reduce((n,note)=>n+tokens(note),0)
    records.push({
      key,time:m.time,cost,
      duration:Number.isFinite(m.duration)?m.duration:0,
      effort:Object.hasOwn(effortLabels,effort)?effort:null,fast,counts:toolCounts(m)
    })
  }
  return records
}

// Branches may omit workspace tools, child tasks and memory references.
export function mergeUsageCounts(a,b){
  const counts={...a}
  for(const [name,n] of Object.entries(b))counts[name]=Math.max(counts[name]||0,n)
  return counts
}

export function profileStats(db,now=new Date()){
  const counts={},efforts={},days={},seen=new Map()
  let total=0,longest=0,turns=0,fastTurns=0
  function add({key,time,cost,duration,effort,fast,counts:activity}){
    if(seen.has(key)){
      seen.set(key,mergeUsageCounts(seen.get(key),activity))
      return
    }
    seen.set(key,activity)
    const day=dayOf(new Date(time))
    days[day]=(days[day]||0)+cost
    total+=cost
    turns++
    longest=Math.max(longest,duration)
    if(fast)fastTurns++
    if(Object.hasOwn(effortLabels,effort))efforts[effort]=(efforts[effort]||0)+1
  }
  for(const {id} of db.threads())for(const record of usageRecords(db.thread(id)))add(record)
  for(const record of db.retainedUsageRecords?.()||[])add(record)
  for(const activity of seen.values()){
    for(const [name,n] of Object.entries(activity))counts[name]=(counts[name]||0)+n
  }
  let peak=0,streak=0,active=0,last=-Infinity
  for(const day of Object.keys(days).map(Number).sort((a,b)=>a-b)){
    peak=Math.max(peak,days[day])
    active=day===last+1?active+1:1
    streak=Math.max(streak,active)
    last=day
  }
  const today=dayOf(now)
  if(last!==today)active=0
  return {days,today,total,turns,fastTurns,peak,longest,streak,active,efforts,counts}
}
