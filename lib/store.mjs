import {DatabaseSync} from 'node:sqlite'
import {spawn} from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {PROVIDERS} from './providers.mjs'
import {PRESETS} from './presets.mjs'
import {canRate,effortLabels,savedPower,feedbackStyles,toolExampleLeak,isEditorReply,defaultContext,maxLocalContext} from './context.mjs'
import {usageRecords,mergeUsageCounts} from './profile.mjs'
import {voiceDefaults,voiceSettings} from './voice.mjs'
import {childInstalled} from './child-engine.mjs'
import {artStyles,artIdentity} from './art-feedback.mjs'
import {defaultSteps,imageSteps} from './art-model.mjs'

export const root=path.resolve(import.meta.dirname,'..')
export const data=path.join(root,'data')
fs.mkdirSync(data,{recursive:true})
fs.mkdirSync(path.join(root,'workspace'),{recursive:true})
const db=new DatabaseSync(path.join(data,'clm.sqlite'))
db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS store(id TEXT PRIMARY KEY, value TEXT NOT NULL)')
// Kept out of thread JSON, model inputs, branches and feedback exports.
db.exec(`CREATE TABLE IF NOT EXISTS file_undo (
  threadId TEXT, messageId TEXT, projectId TEXT, workspace TEXT, permission TEXT,
  file TEXT, original BLOB, writtenHash TEXT, PRIMARY KEY(threadId,messageId,file)
)`)
export function undoRecords(threadId,messageId){
  return db.prepare('SELECT * FROM file_undo WHERE threadId=? AND messageId=?').all(threadId,messageId)
}
export const get=id=>JSON.parse(db.prepare('select value from store where id=?').get(id)?.value||'null')
export const set=(id,value)=>db.prepare('insert or replace into store values(?,?)').run(id,JSON.stringify(value))
export const communityPath=path.join(root,'models','Qwen3.5-9B-Heretic-Q4_K_M.gguf')
export const communityInstalled=()=>fs.statSync(communityPath,{throwIfNoEntry:false})?.size===5681010688
const lunaPath=path.join(root,'models','Qwen3.5-2B-Q4_K_M.gguf')
const preferredModel=()=>communityInstalled()?'heretic':'luna'
export const defaults={contextVersion:2,context:defaultContext,maxTokens:0,apiMaxTokens:0,temperature:0.7,topP:0.9,topK:40,repeatPenalty:1.08,theme:'system',preset:'none',sound:false,modelPath:'',effort:'medium',fast:false,mode:'code',model:preferredModel(),permission:'ask',web:false,offline:true,preserveDetails:true,imageAspect:'square',imageSteps:defaultSteps,imageModel:'animagine',
  customPrompt:'',...voiceDefaults,
  childMode:'luna',childModels:['','',''],apiWorkspaceImages:'auto',
  memoryScope:'global',memoryCloud:false,memoryLimit:3,knowledgeEnabled:true,
  profileName:'GLMCode',profileAvatar:'iris'}
export function settings(){
  const stored=get('settings')||{}
  if(stored.model==='local'&&!stored.modelPath||stored.model==='heretic'&&!communityInstalled())stored.model=preferredModel()
  return {...defaults,...stored,...savedPower({effort:stored.effort??defaults.effort,fast:stored.fast})}
}
export const profiles=()=>get('profiles')||[]

// Keep a snapshot on the answer. Editing a connection, switching models or
// voting after a restart must never reassign an old vote to the current model.
const digest=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex')
export function feedbackIdentity(model,s=settings()){
  if(['local','heretic','luna'].includes(model)){
    let file=model==='luna'?lunaPath:model==='heretic'?communityPath:s.modelPath
    // History and contacts remain visible after a custom GGUF is disconnected.
    if(!file)return {feedbackKey:'local:unconfigured',modelLabel:'自定义 GGUF（未配置）'}
    try{file=fs.realpathSync(file)}catch{}
    const canonical=path.resolve(file).toLowerCase()
    const modelLabel=canonical===lunaPath.toLowerCase()?'GLM-3.5 Luna':
      canonical===communityPath.toLowerCase()?'GLM-3.5 Sol':path.basename(file)
    return {feedbackKey:'local:'+digest(canonical),modelLabel}
  }
  const profile=profiles().find(p=>model.startsWith(p.id+'/'))
  const raw=profile?model.slice(profile.id.length+1):model
  const alias=Object.hasOwn(profile?.modelAliases||{},raw)?profile.modelAliases[raw]:''
  const modelLabel=profile?profile.name+' · '+(alias||raw):model
  return {feedbackKey:'api:'+digest([model,profile?.protocol,profile?.baseUrl]),modelLabel}
}
function identifyReplies(t){
  for(const m of t.messages){
    if(m.role!=='assistant')continue
    m.model||=t.model||preferredModel()
    if(m.image?.kind==='generation')Object.assign(m,artIdentity(m.image.model))
    else if(m.image){
      const algo=m.image.algorithm||'detail'
      Object.assign(m,{feedbackKey:'upscale:'+algo,modelLabel:({detail:'Anime4K',best:'Real-ESRGAN',fast:'Real-ESRGAN AnimeVideo'})[algo]||'高清化'})
    }else if(!m.feedbackKey)Object.assign(m,feedbackIdentity(m.model))
  }
}
const temporary=new Map()
const allProjects=()=>get('projects')||[{id:'main',name:'GLMCode',path:path.join(root,'workspace')}]
export const projects=()=>allProjects().filter(p=>!p.hidden).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned))
export function project(id) {
  const p=projects().find(p=>p.id===id)
  if(!p)throw Error('请选择工作区')
  return p
}
export function addProject(dir) {
  if(!path.isAbsolute(dir)||dir.startsWith('\\\\'))throw Error('请选择本机的绝对路径')
  const abs=fs.realpathSync(dir)
  if(!fs.statSync(abs).isDirectory())throw Error('请选择文件夹')
  const rel=path.relative(root,abs)
  const inside=r=>!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep)
  if(inside(path.relative(abs,root))||(inside(rel)&&!/^workspace(?:[\\/]|$)/i.test(rel)))throw Error('请在应用目录之外或 workspace 目录中选择工作区')
  const list=allProjects(), found=list.find(p=>p.path.toLowerCase()===abs.toLowerCase())
  if(found){
    if(found.hidden)transaction(()=>{
      const placeholder=list.find(p=>p.fallbackFor===found.id)
      if(placeholder){
        for(const row of allThreads().filter(t=>t.project===placeholder.id)){
          const t={...thread(row.id),project:found.id}
          set('t:'+t.id,t)
          set('summary:'+t.id,summary(t))
          indexFeedback(t)
        }
        list.splice(list.indexOf(placeholder),1)
      }
      delete found.hidden
      set('projects',list)
    })
    return found
  }
  const item={id:randomUUID(),name:path.basename(abs),path:abs}
  set('projects',[...list,item])
  return item
}
function summary({id,title,updated,project,mode,archived,pinned,unread,section}){
  return {id,title,updated,project,mode,archived,pinned,unread,section}
}
// Only voted text is indexed. Images, file bodies, tool output and assembled prompts stay out.
db.exec('CREATE TABLE IF NOT EXISTS feedback (threadId TEXT, messageId TEXT, projectId TEXT, mode TEXT, model TEXT, title TEXT, question TEXT, answer TEXT, vote INTEGER CHECK(vote IN (-1,1)), updated INTEGER, PRIMARY KEY(threadId,messageId)); CREATE INDEX IF NOT EXISTS feedback_recent ON feedback(updated DESC)')
function transaction(fn){
  db.exec('BEGIN IMMEDIATE')
  try{
    const result=fn()
    db.exec('COMMIT')
    return result
  }catch(e){db.exec('ROLLBACK');throw e}
}

export function saveSettings(s){set('settings',s)}
function indexFeedback(t){
  db.prepare('DELETE FROM feedback WHERE threadId=?').run(t.id)
  const add=db.prepare('INSERT INTO feedback(threadId,messageId,projectId,mode,model,title,question,answer,vote,updated,feedbackKey,modelLabel,kind,styles) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
  let question=''
  for(const m of t.messages){
    if(m.role==='user'&&!isEditorReply(m))question=m.content
    if(m.questionDeleted)question=''
    if(!m.id||![1,-1].includes(m.vote)||!canRate(m))continue
    const kind=m.image?.kind==='generation'?'image':m.image?'upscale':'chat'
    const styles=kind==='image'?artStyles(m.image.prompt):[]
    add.run(t.id,m.id,t.project??'main',m.mode||t.mode||'chat',m.model||t.model||preferredModel(),
      t.title||'',question,m.content,m.vote,m.votedAt||m.time||t.updated||0,
      m.feedbackKey,m.modelLabel,kind,JSON.stringify(styles))
  }
}
export function save(t,{message,snapshots,release=false}={}){
  identifyReplies(t)
  if(t.temporary){temporary.set(t.id,structuredClone(t));return}
  transaction(()=>{
    if(snapshots?.length){
      // If an additional file is approved after a permissions switch, the last
      // explicit approval becomes the baseline for the single batch undo.
      db.prepare('UPDATE file_undo SET permission=? WHERE threadId=? AND messageId=?')
        .run(snapshots.at(-1).permission,t.id,message)
      const add=db.prepare('INSERT INTO file_undo VALUES (?,?,?,?,?,?,?,?)')
      for(const s of snapshots){
        if(s.replaceHash){
          const update=db.prepare('UPDATE file_undo SET writtenHash=? WHERE threadId=? AND messageId=? AND file=? AND writtenHash=?')
          if(!update.run(s.after,t.id,message,s.file,s.replaceHash).changes)throw Error('文件的撤销记录已变化。')
        }else add.run(t.id,message,t.project,s.workspace,s.permission,s.file,s.before,s.after)
      }
    }
    if(release){
      const current=thread(t.id)
      if(current.project!==t.project||current.permission!==t.permission||current.mode!==t.mode)
        throw Error('工作区或权限已更改，无法提交撤销。')
      const removed=db.prepare('DELETE FROM file_undo WHERE threadId=? AND messageId=?').run(t.id,message)
      if(!removed.changes)throw Error('撤销记录已变化，请重新打开对话。')
    }
    set('t:'+t.id,t)
    set('summary:'+t.id,summary(t))
    indexFeedback(t)
  })
}
// Build both indexes for pre-existing chats once, one chat at a time.
if(!get('feedback:v3')||!get('feedback:v2'))transaction(()=>{
  const columns=db.prepare('PRAGMA table_info(feedback)').all().map(c=>c.name)
  for(const column of ['feedbackKey','modelLabel','kind','styles']){
    if(!columns.includes(column))db.exec('ALTER TABLE feedback ADD COLUMN '+column+' TEXT')
  }
  db.exec('CREATE INDEX IF NOT EXISTS feedback_model ON feedback(feedbackKey,updated DESC)')
  for(const {id} of db.prepare("SELECT id FROM store WHERE id LIKE 't:%'").all()){
    const t=get(id)
    identifyReplies(t)
    set(id,t)
    set('summary:'+t.id,summary(t))
    indexFeedback(t)
  }
  set('feedback:v2',true)
  set('feedback:v3',true)
})
export function feedbackItems({exclude,projectId,feedbackKey,preview=false,artOnly=false}={}){
  const clauses=[], params=[]
  if(exclude){clauses.push('threadId<>?');params.push(exclude)}
  if(projectId!=null){clauses.push('projectId=?');params.push(projectId)}
  if(feedbackKey){clauses.push('feedbackKey=?');params.push(feedbackKey)}
  const where=clauses.length?' WHERE '+clauses.join(' AND '):''
  const fields=artOnly?'threadId,messageId,vote,updated,styles':preview?'threadId,messageId,projectId,mode,model,feedbackKey,vote,updated,styles,kind,substr(question,1,1024) AS question,substr(answer,1,2048) AS answer':'*'
  const rows=db.prepare('SELECT '+fields+' FROM feedback'+where+' ORDER BY updated DESC, rowid DESC').all(...params)
  for(const row of rows){
    if(row.threadId.startsWith('retained:')){
      row.retained=true
      if(preview&&row.kind==='chat')row.savedStyles=JSON.parse(row.styles)
    }
  }
  return rows
}
export function forget({all,threadId,messageId},busy){
  if(all!==true&&(!threadId||!messageId))throw Error('请选择要忘记的反馈。')
  transaction(()=>{
    const targets=all===true?db.prepare('SELECT DISTINCT threadId FROM feedback').all():[{threadId}]
    for(const {threadId:id} of targets){
      if(id.startsWith('retained:')){
        if(all===true)db.prepare('DELETE FROM feedback WHERE threadId=?').run(id)
        else db.prepare('DELETE FROM feedback WHERE threadId=? AND messageId=?').run(id,messageId)
        continue
      }
      if(busy(id))throw Error('相关对话正在生成或保存，请稍后重试。')
      const t=thread(id)
      for(const m of t.messages)if(all===true||m.id===messageId){
        delete m.vote
        delete m.votedAt
      }
      if(t.temporary){temporary.set(id,t);continue}
      set('t:'+id,t)
      indexFeedback(t)
    }
  })
}
export function thread(id) {
  if(typeof id!=='string')throw Error('找不到该对话。')
  const t=temporary.has(id)?structuredClone(temporary.get(id)):get('t:'+id)
  if(!t)throw Error('找不到该对话。')
  Object.assign(t,savedPower({effort:t.effort??defaults.effort,fast:t.fast}))
  for(const m of t.messages){
    if(m.role!=='assistant')continue
    if(m.effort&&typeof m.fast!=='boolean')Object.assign(m,savedPower(m))
  }
  return t
}
function allThreads(){
  return db.prepare("select value from store where id like 'summary:%'").all().map(r=>JSON.parse(r.value)).sort((a,b)=>(Number(!!b.pinned)-Number(!!a.pinned))||b.updated-a.updated)
}
export function threads(){
  const hidden=new Set(allProjects().filter(p=>p.hidden).map(p=>p.id))
  return allThreads().filter(t=>!hidden.has(t.project))
}
export function searchThreads(q){
  return threads().filter(t=>t.title.toLowerCase().includes(q)||thread(t.id).messages.some(m=>!isEditorReply(m)&&m.content.toLowerCase().includes(q)))
}
// Contact lists should not deserialize entire transcripts or inline images.
export function contactModels(){
  return new Map(db.prepare("select substr(id,3) as threadId, json_extract(value,'$.model') as model from store where id like 't:%'").all().map(r=>[r.threadId,r.model]))
}
export const publicProfiles=()=>profiles().map(({secret,...p})=>({...p,hasKey:!!secret}))
const pinIds=['images','sites','tasks','health','finance','archives','memory','models','sampling']
function extraState(){
  return get('extras')||{pins:['images'],reminders:[],revision:0}
}
// Desktop windows share the same API. Claim a due reminder once in this
// synchronous transaction. A new launch uses a different localhost origin.
export function extras(b={}){
  if(!b.action)return extraState()
  let result
  transaction(()=>{
    const current=extraState(),now=Date.now(),due=[]
    switch(b.action){
      case 'pin':
        if(!pinIds.includes(b.key)||typeof b.pinned!=='boolean')throw Error('请选择有效的侧边栏项目。')
        current.pins=pinIds.filter(key=>key===b.key?b.pinned:current.pins.includes(key))
        break
      case 'restore':current.pins=['images'];break
      case 'add':{
        const title=typeof b.title==='string'?b.title.trim():''
        if(!title||title.length>120)throw Error('请输入 1 到 120 个字符的提醒内容。')
        if(!Number.isSafeInteger(b.at)||b.at<=now||b.at>8640000000000000)throw Error('请选择将来的提醒时间。')
        current.reminders.push({id:randomUUID(),title,at:b.at})
        current.reminders.sort((a,b)=>a.at-b.at)
        break
      }
      case 'remove':
        current.reminders=current.reminders.filter(item=>item.id!==b.id)
        break
      case 'due':
        for(const item of current.reminders){
          if(item.delivered||item.at>now)continue
          item.delivered=now
          due.push(item)
        }
        break
      default:throw Error('未知侧边栏操作。')
    }
    if(b.action!=='due'||due.length){
      current.revision++
      set('extras',current)
    }
    result={...current,due}
  })
  return result
}
export function init(){
  return {settings:settings(),projects:projects(),threads:threads(),profiles:publicProfiles(),communityInstalled:communityInstalled(),lunaInstalled:childInstalled(),defaults,root,extras:extraState()}
}
function crypt(value,protect=true) {
  if(!value)return Promise.resolve('')
  const code='Add-Type -AssemblyName System.Security; $v=[Console]::In.ReadToEnd(); $c=[Security.Cryptography.ProtectedData]; $scope=[Security.Cryptography.DataProtectionScope]::CurrentUser; '+(protect?
    '[Console]::Write([Convert]::ToBase64String($c::Protect([Text.Encoding]::UTF8.GetBytes($v),$null,$scope)))':
    '[Console]::Write([Text.Encoding]::UTF8.GetString($c::Unprotect([Convert]::FromBase64String($v),$null,$scope)))')
  return new Promise((resolve,reject)=>{
    const p=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',code],{windowsHide:true})
    let out='',err=''
    p.stdout.on('data',b=>out+=b)
    p.stderr.on('data',b=>err+=b)
    p.on('error',reject)
    p.on('close',c=>c||err||!out?reject(Error('Windows 密钥保护失败，请重新填写密钥。')):resolve(out))
    p.stdin.end(value)
  })
}
function modelPreferences(body,prev,models){
  // Filtering on the selected wire IDs keeps removed models out of the
  // profile. Older clients can edit a service without erasing its aliases.
  const result={}
  for(const key of ['modelAliases','modelThinking','modelVision','modelInputs']){
    const entries=body[key]===undefined?prev?.[key]||{}:body[key]
    if(!entries||typeof entries!=='object'||Array.isArray(entries))throw Error('模型设置格式无效。')
    const saved=Object.create(null)
    for(const id of models){
      if(!Object.hasOwn(entries,id))continue
      const input=entries[id]
      if(typeof input!=='string'||/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(input))throw Error('模型昵称或推理接口包含无效字符。')
      const value=input.trim()
      if(!value)continue
      if(key==='modelAliases'){
        if(Array.from(value).length>64)throw Error('模型昵称最多 64 个字符。')
      }else if(key==='modelVision'||key==='modelInputs'){
        if(value==='auto')continue
        if(!(key==='modelVision'?['local','direct']:['image','text']).includes(value))throw Error('模型图像输入选项无效。')
      }else{
        if(value==='auto')continue
        if(!['openai','effort','thinking','enable_thinking','template','none'].includes(value))throw Error('请选择有效的推理接口。')
      }
      saved[id]=value
    }
    if(Object.keys(saved).length||key==='modelAliases'||key==='modelThinking')result[key]=saved
  }
  return result
}
export async function setup(body,saveProfile=false){
  const prev=profiles().find(p=>p.id===body.id)
  const url=new URL(body.baseUrl.trim())
  if((url.protocol!=='https:' && !(url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)))||url.password||url.username||url.search||url.hash)throw Error('请使用 HTTPS 或本机 HTTP 地址，不要在地址内填写密钥。')
  const baseUrl=url.href.replace(/\/+$/,'')
  if(!['chat','anthropic','responses','gemini'].includes(body.protocol))throw Error('API 协议无效')
  const models=[...new Set(body.models.map(m=>m.trim()).filter(Boolean))]
  const p={id:prev?.id||randomUUID(),vendor:body.vendor,protocol:body.protocol,name:body.name.trim(),baseUrl,models}
  const key=body.apiKey.trim()
  if(!key&&!body.clearKey&&prev?.secret&&baseUrl!==prev.baseUrl)throw Error('接口地址已更改，请重新输入或清除密钥。')
  p.secret=key?await crypt(key):body.clearKey?'':prev?.secret||''
  if(!saveProfile)return {...p,apiKey:key||await crypt(p.secret,false)}
  if(!p.name||!p.models.length)throw Error('请填写服务名称并选择至少一个模型。')
  Object.assign(p,modelPreferences(body,prev,models))
  set('profiles',[...profiles().filter(i=>i.id!==p.id),p])
  return publicProfiles()
}
export function removeProfile(id){set('profiles',profiles().filter(p=>p.id!==id));return publicProfiles()}
export async function modelInfo(id){
  if(id==='local'&&!settings().modelPath)throw Error('请先选择自定义 GGUF 模型。')
  if(id==='heretic'&&!communityInstalled())throw Error('未找到完整的社区版 9B 文件。')
  if(id==='local'||id==='heretic'||id==='luna')return {provider:PROVIDERS.find(p=>p.id==='local'),model:id==='luna'?'local-2b':'local-9b'}
  const p=profiles().find(p=>id.startsWith(p.id+'/'))
  if(!p||!p.models.includes(id.slice(p.id.length+1)))throw Error('此模型已移除，请重新选择。')
  return {provider:{...p,id:p.vendor,apiKey:await crypt(p.secret,false)},model:id.slice(p.id.length+1)}
}
export function validate(s) {
  const obj=settings()
  Object.assign(obj,voiceSettings(s,obj))
  for(const [k,allowed] of Object.entries({
    imageAspect:['square','landscape','portrait'],mode:['code','chat'],effort:Object.keys(effortLabels),permission:['off','read','ask','auto','write'],theme:['system','light','dark'],preset:[...PRESETS.map(p=>p.id),'custom'],memoryScope:['global','project','thread']
  }))if(allowed.includes(s[k]))obj[k]=s[k]
  for(const [k,[lo,hi]] of Object.entries({context:[2048,maxLocalContext],maxTokens:[0,65536],apiMaxTokens:[0,1048576],temperature:[0,2],topP:[0.01,1],topK:[0,200],repeatPenalty:[0.5,2]})) {
    if(Number.isFinite(s[k]))obj[k]=Math.max(lo,Math.min(hi,s[k]))
  }
  obj.context=Math.floor(obj.context)
  obj.maxTokens=Math.floor(obj.maxTokens)
  obj.apiMaxTokens=Math.floor(obj.apiMaxTokens)
  for(const key of ['customPrompt'])if(Object.hasOwn(s,key)){
    if(typeof s[key]!=='string'||s[key].length>16000||s[key].includes('\0'))throw Error('提示词最多支持 16,000 个字符，请检查内容。')
    obj[key]=s[key].trim()
  }
  if(obj.preset==='custom'&&!obj.customPrompt)throw Error('请先填写自定义系统提示词。')
  if(Object.hasOwn(s,'childMode')){
    if(!['luna','api'].includes(s.childMode))throw Error('请选择本机 Luna 或 API 子智能体。')
    obj.childMode=s.childMode
  }
  if(Object.hasOwn(s,'childModels')){
    if(!Array.isArray(s.childModels)||s.childModels.length>3)throw Error('最多配置 3 个子智能体接口。')
    const available=new Set(profiles().flatMap(p=>p.models.map(m=>p.id+'/'+m)))
    obj.childModels=defaults.childModels.map((empty,index)=>{
      const id=s.childModels[index]??empty
      if(id!==empty&&!available.has(id))throw Error('子智能体模型已移除，请重新选择。')
      return id
    })
  }
  for(const k of ['model','modelPath'])if(typeof s[k]==='string')obj[k]=s[k].trim()
  if(obj.model==='local'&&!obj.modelPath)obj.model=preferredModel()
  if(obj.model==='heretic'&&!communityInstalled())obj.model='luna'
  if(!['local','heretic','luna'].includes(obj.model)&&!obj.model.includes('/'))throw Error('无效模型，请重新选择。')
  if(Number.isInteger(s.imageSteps))obj.imageSteps=imageSteps(s.imageSteps)
  if(Number.isInteger(s.memoryLimit))obj.memoryLimit=Math.min(5,Math.max(1,s.memoryLimit))
  if(typeof s.profileName==='string'){
    const name=s.profileName.trim()
    if(!name||name.length>32||/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(name))throw Error('请输入 1 到 32 个字符的昵称。')
    obj.profileName=name
  }
  if(typeof s.profileAvatar==='string'){
    const avatar=s.profileAvatar
    if(!['iris','cloud','dusk','jade','peach','midnight'].includes(avatar)){
      const prefix='data:image/jpeg;base64,'
      if(avatar.length>140000||!avatar.startsWith(prefix+'/9j/')||!/^[A-Za-z0-9+/]+={0,2}$/.test(avatar.slice(prefix.length)))throw Error('头像无效，请重新选择图片。')
      const bytes=Buffer.from(avatar.slice(prefix.length),'base64')
      if(bytes.length<32||bytes.readUInt16BE(bytes.length-2)!==0xffd9)throw Error('头像图片不完整。')
    }
    obj.profileAvatar=avatar
  }
  for(const k of ['sound','web','offline','preserveDetails','memoryCloud','knowledgeEnabled','fast','apiWorkspaceImages'])if(typeof s[k]==='boolean')obj[k]=s[k]
  if(['auto','direct','local'].includes(s.apiWorkspaceImages))obj.apiWorkspaceImages=s.apiWorkspaceImages
  if(s.modelPath&&(!/\.gguf$/i.test(obj.modelPath)||!path.isAbsolute(obj.modelPath)||obj.modelPath.startsWith('\\\\')||!fs.statSync(obj.modelPath).isFile()))throw Error('请指定有效的本地 GGUF 文件。')
  return obj
}
export function options(o){
  const {mode,effort,fast,model,permission,web}=validate(o)
  return {mode,effort,fast,model,permission,web}
}
export function branch({id,project:target}){
  const t=thread(id)
  if(t.temporary)throw Error('临时聊天无法创建持久分支。')
  const dest=!target&&!t.project&&t.mode==='chat'?{id:''}:project(target||t.project)
  for(const m of t.messages){
    m.id=randomUUID()
    for(const k of ['vote','votedAt','changes','childTasks','memory'])delete m[k]
    if(dest.id!==t.project){
      delete m.readFiles
      delete m.tools
      if(Array.isArray(m.viewed))m.viewed=m.viewed.filter(item=>item.source!=='workspace')
    }
  }
  Object.assign(t,{id:randomUUID(),title:'分支 · '+t.title,project:dest.id,archived:false,pinned:false,unread:false,section:'',updated:Date.now()})
  save(t)
  return t
}
export function deleteMessage(id,message){
  const t=thread(id)
  const index=t.messages.findIndex(m=>m.id===message)
  if(!message||index<0)throw Error('找不到该消息。')
  const [removed]=t.messages.splice(index,1)
  if(removed.role==='assistant'&&isEditorReply(t.messages[index-1]))t.messages.splice(index-1,1)
  const next=t.messages[index]
  if(removed.role==='user'){
    if(next?.role==='assistant'){
      next.questionDeleted=true
      delete next.vote
      delete next.votedAt
    }
    if(t.title===removed.content.slice(0,28).split('\n')[0])
      t.title=t.messages.find(m=>m.role==='user'&&!isEditorReply(m))?.content.slice(0,28).split('\n')[0]||'新聊天'
  }
  // A model summary has no reliable source ranges. Rebuild it from remaining
  // messages when needed, even if this deletion was after the old cursor.
  for(const k of ['summary','summaryMask','summaryLimit','summaryKind','cursor','usage','compactions','apiSummary'])delete t[k]
  // Side answers can contain quotations of the old main transcript. Preserve
  // them in the UI, but start a fresh side context after a main deletion.
  t.contextRevision=(t.contextRevision??0)+1
  t.updated=Date.now()
  if(t.temporary)temporary.set(id,structuredClone(t))
  else transaction(()=>{
    db.prepare('DELETE FROM file_undo WHERE threadId=? AND messageId=?').run(id,message)
    set('t:'+id,t)
    set('summary:'+id,summary(t))
    indexFeedback(t)
  })
  return t
}
export function* retainedUsageRecords(){
  for(const row of db.prepare("SELECT value FROM store WHERE id GLOB 'usage:*'").iterate())yield JSON.parse(row.value)
}
function retainActivity(t){
  for(const record of usageRecords(t)){
    const key='usage:'+record.key, previous=get(key)
    if(previous)record.counts=mergeUsageCounts(previous.counts,record.counts)
    set(key,record)
  }
  // Give votes their own group so there is no join back to the erased
  // transcript. Keep model, direction, date and fixed styles, never free text.
  const group='retained:'+randomUUID()
  const detach=db.prepare("UPDATE feedback SET threadId=?,title='',question='',answer='',styles=? WHERE threadId=? AND messageId=?")
  for(const row of db.prepare('SELECT messageId,kind,answer,styles FROM feedback WHERE threadId=?').all(t.id)){
    const styles=row.kind==='chat'?JSON.stringify(toolExampleLeak({content:row.answer})?[]:
      feedbackStyles(row.answer.slice(0,2048).trim().normalize('NFKC')).slice(0,3)):row.styles
    detach.run(group,styles,t.id,row.messageId)
  }
  // Child votes remain visible in settings, isolated from main model recall.
  for(const task of get('children:'+t.id)||[]){
    if(![1,-1].includes(task.vote)||task.status!=='done'||!task.answer?.trim())continue
    db.prepare("INSERT INTO feedback(threadId,messageId,projectId,mode,model,title,question,answer,vote,updated,feedbackKey,modelLabel,kind,styles) VALUES (?,?,?,?,?,'','','',?,?,?,?,?,?)")
      .run(group,task.id,t.project||'',t.mode,task.modelId||'luna',task.vote,task.started||t.updated,
        task.feedbackKey||'child:luna',(task.modelLabel||'GLM-3.5 Luna')+' · 子智能体','child',
        JSON.stringify(feedbackStyles(task.answer.slice(0,2048)).slice(0,3)))
  }
}
export function deleteThread(id){
  if(temporary.delete(id))return true
  const t=thread(id)
  transaction(()=>{
    retainActivity(t)
    const del=db.prepare('DELETE FROM store WHERE id=?')
    for(const key of ['t:','summary:','children:','mail:'])del.run(key+id)
    db.prepare('DELETE FROM file_undo WHERE threadId=?').run(id)
  })
  return true
}
export function projectChange(b,busy){
  const list=allProjects(),p=list.find(p=>p.id===b.id&&!p.hidden)
  if(!p)throw Error('找不到项目。')
  if(b.name?.trim())p.name=b.name.trim().slice(0,100)
  if(typeof b.pinned==='boolean')p.pinned=b.pinned
  if(typeof b.section==='string')p.section=b.section.trim().slice(0,60)
  const chats=b.remove||b.archiveChats?allThreads().filter(t=>t.project===p.id):[]
  if(chats.some(t=>busy(t.id)))throw Error('请等待项目中的任务完成。')
  if(b.remove){
    p.hidden=true
    if(!list.some(item=>!item.hidden)){
      const folder=path.join(root,'workspace')
      const local=list.find(item=>item.path===folder&&item!==p)
      if(local)delete local.hidden
      else list.push({id:randomUUID(),name:'本地工作区',path:folder,fallbackFor:p.id})
    }
  }
  transaction(()=>{
    for(const row of chats){
      row.archived=true
      set('t:'+row.id,{...thread(row.id),archived:true})
      set('summary:'+row.id,row)
    }
    set('projects',list)
  })
  return true
}
