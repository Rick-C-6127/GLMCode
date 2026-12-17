import {profileStats,profileFields} from './lib/profile.mjs'
import {synthesize,voices} from './lib/voice.mjs'
import {windows,decideComputer} from './lib/computer.mjs'
import {computerCapabilities} from './lib/computer-plan.mjs'
import {decideCommand} from './lib/command-approval.mjs'
import {commitFile,draftKey} from './lib/turn-files.mjs'
import {panelInfo} from './lib/side-panel.mjs'
import {agentDirectory} from './lib/agent-link.mjs'
import {activeThread,runTurn,steerTurn} from './lib/turns.mjs'
import http from 'node:http'
import {readFile,mkdir} from 'node:fs/promises'
import path from 'node:path'
import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {saveImage,readImage,removeImage,listImages} from './lib/gallery.mjs'
import {finishImage} from './lib/image-jobs.mjs'
import * as db from './lib/store.mjs'
import * as files from './lib/workspace.mjs'
import {undoChanges} from './lib/undo.mjs'
import {startChild,listChildren,changeChild,cancelChild,childBusy,forgetChildren,stopChild} from './lib/children.mjs'
import {testChildModel,verifiedChildModels} from './lib/child-config.mjs'
import {listModels} from './lib/providers.mjs'
import {drawGallery,chat,busy,stopEngine,local,compressThread} from './lib/agent.mjs'
import {canRate} from './lib/context.mjs'
import {overview} from './lib/memory.mjs'

const token=randomBytes(32).toString('hex')
let origin
const controllers=new Set()
const writing=new Map()
const locked=id=>busy(id)||writing.has(id)
async function withWrite(id,operation){
  const job=Promise.resolve().then(operation)
  writing.set(id,job)
  try{return await job}finally{writing.delete(id)}
}
async function api(action,b,signal,emit){
  switch(action){
    case 'computerCapabilities':return computerCapabilities(b.model,await db.modelInfo(b.model),db.settings())
    case 'computerWindows':return windows(undefined,signal)
    case 'computerLaunch':return windows(b.app,signal)
    case 'computerDecision':return decideComputer(b)
    case 'commandDecision':return decideCommand(b)
    case 'generateImage':return drawGallery(b,signal,emit)
    case 'listImages':return listImages()
    case 'removeImage':return removeImage(b.id)
    case 'imageResult':return finishImage(b)
    case 'profileStats':return profileStats(db)
    case 'extras':return db.extras(b)
    case 'panelInfo':return panelInfo(b)
    case 'agentDirectory':return agentDirectory(b.id,b.side)
    case 'voice':return synthesize(b,signal)
    case 'init':return {...db.init(),voices,verifiedChildModels:verifiedChildModels()}
    case 'testChildModel':return testChildModel(b.model,signal)
    case 'settings':{
      const s={...db.validate(b),...profileFields(b)}
      db.saveSettings(s)
      return s
    }
    case 'models':{
      const inputs=b.includeInputs?Object.create(null):undefined
      const models=await listModels(await db.setup(b),signal,inputs)
      return inputs?{models,inputs}:models
    }
    case 'connect':return db.setup(b,true)
    case 'disconnect':return db.removeProfile(b.id)
    case 'children':return listChildren(b.id)
    case 'changeChild':return changeChild(b)
    case 'child':return startChild(b,signal,emit)
    case 'cancelChild':return cancelChild(b.id)
    case 'projectChange':return db.projectChange(b,id=>locked(id)||childBusy(id))
    case 'branch':
      if(locked(b.id))throw Error('请等待当前回复完成。')
      return db.branch(b)
    case 'deleteMessage':
      if(locked(b.id)||childBusy(b.id))throw Error('请先停止正在运行的任务。')
      return db.deleteMessage(b.id,b.message)
    case 'deleteThread':{
      const id=b.id
      if(locked(id)||childBusy(id))throw Error('请先停止正在运行的任务。')
      forgetChildren(id)
      return db.deleteThread(id)
    }
    case 'project':return db.addProject(b.path)
    case 'tree':return files.tree(db.project(b.project).path)
    case 'knowledge':
    case 'open':{
      const directory=action==='knowledge'?path.join(db.root,'knowledge'):db.project(b.project).path
      if(action==='knowledge')await mkdir(directory,{recursive:true})
      const proc=spawn('explorer.exe',[directory],{windowsHide:true,detached:true,stdio:'ignore'})
      proc.unref()
      return true
    }
    case 'file':{
      const t=b.id?db.thread(b.id):b
      if(t.mode!=='code'||t.permission==='off')throw Error('请先授予工作区读取权限。')
      return files.read(db.project(t.project).path,b.file)
    }
    case 'saveFile':{
      if(writing.has(b.id))throw Error('正在保存项目文件，请稍后重试。')
      const t=b.id?db.thread(b.id):b
      if(t.mode!=='code')throw Error('仅限编程模式')
      return files.write(db.project(t.project).path,b,t.permission,true)
    }
    case 'search':return db.searchThreads(b.query.trim().toLowerCase())
    case 'thread':return db.thread(b.id)
    case 'memory':return overview()
    case 'forget':db.forget(b,locked);return overview()
    case 'change':{
      if(locked(b.id))throw Error('请等待本轮生成或保存结束。')
      const t=db.thread(b.id)
      if(b.undo===true){
        const m=t.messages.find(m=>m.id===b.message)
        if(!m||b.options||b.apply!=null)throw Error('请选择要撤销的回复。')
        return withWrite(t.id,async()=>{
          await undoChanges(db.project(t.project).path,t,m,db.undoRecords(t.id,m.id),
            ()=>db.save(t,{message:m.id,release:true}))
          return t
        })
      }
      if(b.compact){
        return compressThread(t,signal)
      }
      const m=t.messages.find(m=>m.id===b.message)
      if(b.vote!=null&&(![-1,0,1].includes(b.vote)||m?.role!=='assistant'||(b.vote!==0&&!canRate(m))))throw Error('仅可评价已完成且有正文的回复。')
      if(b.onlyVote===true&&b.vote==null)throw Error('请选择评分。')
      if(b.options)Object.assign(t,db.options(b.options))
      if(t.temporary){t.mode='chat';t.permission='off'}
      if(typeof b.unread==='boolean')t.unread=b.unread
      if(typeof b.section==='string')t.section=b.section.trim().slice(0,60)
      if(b.title?.trim())t.title=b.title.trim().slice(0,100)
      if(typeof b.archived==='boolean')t.archived=b.archived
      if(typeof b.pinned==='boolean')t.pinned=b.pinned
      if(m?.role==='assistant'&&[-1,0,1].includes(b.vote)){
        if(b.vote){m.vote=b.vote;m.votedAt=Date.now()}
        else {delete m.vote;delete m.votedAt}
      }
      if(b.clearVotes)t.messages.forEach(m=>{delete m.vote;delete m.votedAt})
      if(b.apply!=null){
        const c=m?.changes?.[b.apply]
        if(!Number.isSafeInteger(b.apply)||b.options||!c||c.applied||c.error||t.mode!=='code')throw Error('此修改不可用')
        return withWrite(t.id,async()=>{
          const prior=m.changes.find(item=>item.applied&&!item.undone&&draftKey(item.file)===draftKey(c.file))
          let previous
          if(prior){
            const r=db.undoRecords(t.id,m.id).find(row=>row.file===prior.file)
            if(!r||r.projectId!==t.project)throw Error('缺少原始撤销记录，未写入。')
            previous={change:prior,snapshot:{...r,before:r.original,after:r.writtenHash}}
          }
          const snapshot=await commitFile(db.project(t.project).path,c,t.permission,true,previous)
          if(prior){
            m.changes.splice(m.changes.indexOf(prior),1)
            snapshot.replaceHash=previous.snapshot.after
          }
          db.save(t,{message:m.id,snapshots:[snapshot]})
          return t
        })
      }
      db.save(t)
      return b.onlyVote===true?{vote:m.vote||0}:t
    }
    case 'local':return local(['Start','Stop'].includes(b.action)?b.action:'Status',b.model==='heretic'?db.communityPath:db.settings().modelPath)
    case 'busy':return locked(b.id)
    case 'activeThread':return activeThread()
    case 'turnControl':return steerTurn(b,db.options)
    case 'chat':
      if(writing.has(b.id))throw Error('正在保存项目文件，请稍后重试。')
      return runTurn(b,signal,emit,chat)
    default:throw Error('未知请求')
  }
}
const types={'.svg':'image/svg+xml','.ico':'image/x-icon','.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp','.onnx':'application/octet-stream','.wasm':'application/wasm','.mp4':'video/mp4','.wav':'audio/wav','.woff2':'font/woff2'}
const server=http.createServer(async(req,res)=>{
  const abort=new AbortController()
  controllers.add(abort)
  res.on('close',()=>{controllers.delete(abort);abort.abort()})
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'")
  res.setHeader('Referrer-Policy','no-referrer')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Cache-Control','no-store')
  const end=obj=>res.end(JSON.stringify(obj))
  try{
    if('http://'+req.headers.host!==origin||req.headers.origin&&req.headers.origin!==origin){res.writeHead(403).end();return}
    const key=new URL(req.url,origin).pathname
    if(req.method==='GET'){
      const asset=key==='/'?'web/index.html':/^\/lib\/(providers|provider-tools|api-thinking|chat-thinking|native-thinking|presets|context|image-tools|screenshot-intent)\.mjs$/.test(key)?key.slice(1):'web'+key
      const mime=types[path.extname(asset)]
      if(!mime||asset.includes('..')||asset.includes('%'))return res.writeHead(404).end()
      const buf=await readFile(path.join(db.root,asset))
      res.setHeader('Content-Type',mime)
      if(req.headers.range){
        const m=req.headers.range.match(/^bytes=(\d+)-(\d*)$/)
        if(m){
          const start=+m[1],end=m[2]?Math.min(+m[2],buf.length-1):buf.length-1
          if(start>end)return res.writeHead(416).end()
          res.writeHead(206,{'Accept-Ranges':'bytes','Content-Length':end-start+1,'Content-Range':'bytes '+start+'-'+end+'/'+buf.length})
          return res.end(buf.subarray(start,end+1))
        }
      }
      res.setHeader('Content-Length',buf.length)
      return res.end(buf)
    }
    if(req.method!=='POST'||!key.startsWith('/api/')||req.headers.authorization!=='Bearer '+token)return res.writeHead(403).end()
    const action=key.slice(5)
    const upload=action==='saveImage'
    if(upload&&req.headers['content-type']!=='image/png')throw Error('请上传 PNG 文件。')
    let size=0,buffers=[]
    if(action==='chat'&&Number(req.headers['content-length'])>16*1024*1024){
      res.writeHead(413,{'Content-Type':'application/json; charset=utf-8'})
      return end({error:'本次消息与附件合计超过 16 MiB，请分批发送。'})
    }
    for await(const buf of req){
      size+=buf.length
      if(size>(upload?64:action==='chat'?16:6)*1024*1024)throw Error(action==='chat'?'本次消息与附件合计超过 16 MiB，请分批发送。':'请求过大，请分批导入。')
      buffers.push(buf)
    }
    if(upload){
      const meta=await saveImage({name:decodeURIComponent(req.headers['x-image-name']||''),scale:Number(req.headers['x-image-scale']),bytes:Buffer.concat(buffers)})
      res.setHeader('Content-Type','application/json; charset=utf-8')
      return end(meta)
    }
    const b=JSON.parse(Buffer.concat(buffers).toString('utf8'))
    if(action==='readImage'){
      const png=await readImage(b.id)
      res.setHeader('Content-Type','image/png')
      return res.end(png)
    }
    const stream=['chat','generateImage','child'].includes(action)
    res.setHeader('Content-Type',stream?'application/x-ndjson':'application/json; charset=utf-8')
    const emit=obj=>{
      if(res.destroyed)return
      res.write(JSON.stringify(obj)+'\n')
    }
    const result=await api(action,b,abort.signal,emit)
    if(stream){if(result)emit({done:result});res.end()}
    else end(result)
  }catch(e){
    if(res.destroyed)return
    if(!res.headersSent)res.statusCode=req.method==='GET'?404:400
    end({error:req.method==='GET'?'Missing':e.message})
  }
})
server.listen(0,'127.0.0.1',()=>{
  origin='http://127.0.0.1:'+server.address().port
  console.log(origin+'/#'+token)
})
let stopping=false
async function shutdown(){
  if(stopping)return
  stopping=true
  server.close()
  for(const c of controllers)c.abort()
  await Promise.allSettled([stopEngine(),stopChild(),...writing.values()])
  process.exit()
}
process.on('SIGINT',shutdown)
process.on('SIGTERM',shutdown)
if(process.argv.includes('--desktop')){
  process.stdin.on('data',d=>{if(d.toString().includes('shutdown'))shutdown()})
  process.stdin.on('end',shutdown)
}
