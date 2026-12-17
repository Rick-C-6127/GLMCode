import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
const ignore=/^(?:\.git|\.hg|node_modules|\.ssh|\.aws|\.codex|\.env.*|\.npmrc|\.git-credentials|desktop\.ini|.*\.(?:pem|key|pfx|gguf|dll|exe|lnk|db|sqlite.*))$/i
const envTemplate=/^\.env\.(?:example|sample|template)$/i
export const publicDotFile=name=>envTemplate.test(name)||/^\.gitignore$/i.test(name)
// Permit only ordinary template files, never a directory with a template name.
const protectedName=(name,file)=>publicDotFile(name)?!file:ignore.test(name)
const invalid=/^(?:con|nul|prn|aux|com\d|lpt\d)(?:\.|$)|[:*?<>|"\u0000-\u001f]|[. ]$/i
const hash=s=>createHash('sha256').update(s).digest('hex')
export function fileChanged(file){
  return Object.assign(Error('文件已变化，保留磁盘内容。请使用 read 重新读取后再编辑。'),{code:'STALE_FILE',file})
}
export async function resolveFile(root,file,create=false,maxBytes=1024*1024){
  if(typeof file!=='string'||path.win32.isAbsolute(file)||/^[a-z]:/i.test(file)||/(^|[\\/])\.\.([\\/]|$)/.test(file))
    throw Error('路径无效或受保护。仅允许工作区内的相对路径，不能使用绝对路径或上级目录。')
  const segs=file.split(/[\\/]/)
  for(const [i,name] of segs.entries()){
    if(!name||name==='.'||name==='..'||invalid.test(name))throw Error('路径无效或受保护')
    if(protectedName(name,i===segs.length-1)){
      if(/^\.env/i.test(name))throw Error('私有 .env、.env.local 等配置路径受保护。允许 .env.example、.env.sample、.env.template 和 .gitignore 普通文件，请勿用命令绕过保护。')
      throw Error('路径无效或受保护')
    }
  }
  let p=await fs.realpath(root)
  if(p.toLowerCase()!==root.toLowerCase())throw Error('工作区路径已改变，请重新选择')
  for(const [i,name] of segs.entries()) {
    p=path.join(p,name)
    const st=await fs.lstat(p).catch(e=>{if(e.code!=='ENOENT')throw e})
    if(st?.isSymbolicLink()||st?.nlink>1&&!st.isDirectory())throw Error('不允许操作链接')
    // Windows short aliases can name protected files or parents. Validate
    // before creating any descendant rather than resolving after the write.
    if(st&&process.platform==='win32'&&name.includes('~')&&(await fs.realpath(p)).toLowerCase()!==p.toLowerCase())
      throw Error('不允许使用文件别名，请使用完整的工作区相对路径。')
    if(i<segs.length-1){
      if(!st&&create)await fs.mkdir(p)
      else if(st&&!st.isDirectory())throw Error('上级路径不是文件夹')
    }else if(st?.isDirectory())throw Object.assign(Error('目标路径是目录'),{code:'EISDIR'})
    else if(st&&(!st.isFile()||st.size>maxBytes))throw Error(maxBytes===imageLimit?'仅支持 12 MB 以内的图片':'仅支持 1 MB 以内的文本文件')
  }
  return p
}
const imageLimit=12*1024*1024
export async function readWorkspaceImage(root,file,permission,signal){
  if(!['read','ask','auto','write'].includes(permission))throw Error('当前工作区没有图片读取权限。')
  if(typeof file!=='string'||file.length>1024||!/\.(png|jpe?g|webp)$/i.test(file))throw Error('请使用工作区内 PNG、JPEG 或 WebP 的相对路径。')
  const resolved=await resolveFile(root,file,false,imageLimit)
  const before=await fs.lstat(resolved)
  const handle=await fs.open(resolved,'r')
  try{
    const stat=await handle.stat()
    const canonical=await fs.realpath(resolved)
    const inside=process.platform==='win32'?canonical.toLowerCase()===resolved.toLowerCase():canonical===resolved
    if(stat.dev!==before.dev||stat.ino!==before.ino||stat.nlink!==1||!stat.isFile()||!stat.size||stat.size>imageLimit||
      !inside)throw Error('图片已更改或不在工作区。')
    const bytes=await handle.readFile({signal})
    if(bytes.length!==stat.size)throw Error('读取时图片发生变化。')
    return bytes
  }finally{await handle.close()}
}
export async function tree(root,max=300){
  return (await scanTree(root,max)).files
}
export async function scanTree(root,max=300){
  const list=[],dirs=['']
  let truncated=false
  while(dirs.length&&list.length<max){
    const folder=dirs.shift()
    const files=await fs.readdir(path.join(root,folder),{withFileTypes:true}).catch(error=>{
      if(error.code!=='ENOENT')truncated=true
      return []
    })
    for(const e of files) {
      if(protectedName(e.name,e.isFile())||invalid.test(e.name)||e.isSymbolicLink())continue
      const f=folder+e.name
      if(publicDotFile(e.name)&&(await fs.lstat(path.join(root,f)).catch(()=>null))?.nlink!==1)continue
      if(e.isDirectory()){
        // Skip generated Python environments during recursive discovery. A
        // caller can still name the directory itself as the search root.
        if(/^(?:\.venv|__pycache__|\.pytest_cache)$/i.test(e.name))continue
        if(f.split('/').length<7&&dirs.length<250)dirs.push(f+'/')
        else truncated=true
      }
      if(e.isFile())list.push(f)
      if(list.length>=max){truncated=true;break}
    }
  }
  return {files:list.sort(),truncated}
}
// Validate the directory as a parent, just as we do for a file read. Only
// expose names users could discover through the workspace tools.
export async function listDirectory(root,prefix,signal){
  const folder=path.dirname(await resolveFile(root,prefix+randomUUID()))
  const dir=await fs.opendir(folder)
  const names=[]
  let visited=0
  for await(const entry of dir){
    signal?.throwIfAborted()
    if(++visited>1500)break
    const name=entry.name
    if(protectedName(name,entry.isFile())||invalid.test(name)||entry.isSymbolicLink())continue
    if(entry.isDirectory())names.push(name+'/')
    else if(entry.isFile()){
      const stat=await fs.lstat(path.join(folder,name)).catch(()=>null)
      if(stat?.isFile()&&stat.nlink===1&&stat.size<=1024*1024)names.push(name)
    }
  }
  return {names,truncated:visited>1500}
}
// Windows PowerShell 5.1 redirects output to UTF-16 with a byte-order mark.
// Without one, never guess UTF-16 from zero bytes in a binary file.
function textEncoding(bytes){
  if(bytes?.[0]===0xff&&bytes[1]===0xfe)return 'utf-16le'
  if(bytes?.[0]===0xfe&&bytes[1]===0xff)return 'utf-16be'
  return 'utf-8'
}
export function decodeWorkspaceText(bytes){
  if(bytes.length>1024*1024)throw Error('仅支持 1 MB 以内的文本文件')
  let content
  try{content=new TextDecoder(textEncoding(bytes),{fatal:true}).decode(bytes)}
  catch{throw Error('无法读取二进制文件或无效文本编码。请使用 UTF-8 或带 BOM 的 UTF-16。')}
  if(content.includes('\0'))throw Error('无法读取二进制文件')
  return content
}
export function encodeWorkspaceText(content,original){
  const encoding=textEncoding(original)
  if(encoding==='utf-8')return Buffer.from(content,'utf8')
  // edit drafts include the BOM. The manual editor and write may omit it.
  const bytes=Buffer.from(content.startsWith('\uFEFF')?content:'\uFEFF'+content,'utf16le')
  return encoding==='utf-16be'?bytes.swap16():bytes
}
async function readText(root,file,expected){
  const p=await resolveFile(root,file)
  let bytes=null
  try{bytes=await fs.readFile(p)}catch(e){if(e.code!=='ENOENT')throw e}
  const revision=bytes===null?null:hash(bytes)
  // Compare bytes before decoding. An external command may have written a
  // binary file or an unsupported legacy code page over an existing draft.
  if(expected&&expected.revision!==revision)throw fileChanged(file)
  return {content:bytes===null?'':decodeWorkspaceText(bytes),revision,bytes}
}
export async function read(root,file,expected){
  const {content,revision}=await readText(root,file,expected)
  return {content,revision}
}
// Auto approval is limited to small new files. An absent revision field
// is not evidence of a new file. Existing files always require approval.
export function lowRisk(change){
  if(!change||change.error||change.revision!==null||typeof change.file!=='string')return false
  const {content}=change
  if(typeof content!=='string'||!content.trim()||Buffer.byteLength(content)>16384)return false
  const parts=change.file.split(/[\\/]/)
  if(parts.some(p=>!p||p.startsWith('.')||invalid.test(p)||ignore.test(p)))return false
  const file=parts.at(-1)
  if(!/\.(txt|md|rst|css)$/i.test(file))return false
  if(parts.some(p=>/^(scripts?|configs?|deploy|build|workflows|dist|public|hooks|bin|vendor|node_modules)$/i.test(p)))return false
  if(/^(?:agents?|claude|gemini|copilot-instructions|instructions|package|tsconfig|settings|manifest|lock|launch|tasks|requirements|cmakelists|robots)(?:[._-]|$)/i.test(file))return false
  if(/(?:credentials?|password|passwd|secrets?|private|tokens?|api[-_ ]?key|id_rsa|密钥|口令|密码|令牌|私钥)/i.test(change.file))return false
  if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]|-----BEGIN .*PRIVATE KEY-----|(?:api[-_ ]?key|password|token|secret|密码|密钥|令牌)\s*[:=]|authorization\s*:\s*bearer/i.test(content))return false
  if(/<\s*(?:script|iframe|object|embed)\b|javascript\s*:|^\s*\.\.\s+(?:include|raw)::/im.test(content))return false
  return !/\.css$/i.test(file)||!/@import\b|\b(?:url|expression)\s*\(|\\/.test(content)
}
// Different conversations and the manual editor can write the same workspace.
// No other application write may interleave a batch undo.
let pending=Promise.resolve()
export function serializeWrite(operation){
  const result=pending.then(operation)
  pending=result.then(()=>{},()=>{})
  return result
}
export function write(root,change,permission,approved=false){
  return serializeWrite(async()=> (await replace(root,change,permission,approved)).after)
}
export async function workspaceIdentity(root){
  const stat=await fs.lstat(root,{bigint:true})
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('工作区路径已改变，请重新选择')
  return hash(JSON.stringify([root,String(stat.dev),String(stat.ino),String(stat.birthtimeNs)]))
}
// Only the return value carries the original bytes. Never attach it to a message.
export function applyChange(root,change,permission,approved=false,expectedWorkspace){
  return serializeWrite(async()=>{
    const workspace=await workspaceIdentity(root)
    if(expectedWorkspace&&workspace!==expectedWorkspace)throw Error('工作区已变化，请重新选择。')
    const snapshot=await replace(root,change,permission,approved)
    change.applied=true
    change.canUndo=true
    return {workspace,permission,file:change.file,...snapshot}
  })
}
async function replace(root,change,permission,approved){
  if(permission!=='write'&&!(permission==='auto'&&(approved||lowRisk(change)))&&!(permission==='ask'&&approved))throw Error('当前权限不允许写入文件')
  const {file,revision,content}=change
  if(typeof content!=='string'||Buffer.byteLength(content)>1024*1024||content.includes('\0')||!content.isWellFormed())throw Error('文件过大或内容无效')
  const original=await readText(root,file,{revision})
  const bytes=encodeWorkspaceText(content,original.bytes)
  if(bytes.length>1024*1024)throw Error('仅支持 1 MB 以内的文本文件')
  const snapshot={before:original.bytes,after:hash(bytes)}
  const p=await resolveFile(root,file,true)
  // An intervening creation must never turn unattended creation into
  // replacement. Use exclusive creation rather than an overwriting rename.
  if(revision===null){
    try{await fs.writeFile(p,bytes,{flag:'wx'})}
    catch(e){if(e.code==='EEXIST')throw fileChanged(file);throw e}
    return snapshot
  }
  const tmp=path.join(path.dirname(p),'.glm-'+randomUUID()+'.tmp')
  await fs.writeFile(tmp,bytes,{flag:'wx'})
  try{
    await readText(root,file,{revision})
    await fs.rename(tmp,p)
  }catch(e){await fs.unlink(tmp).catch(()=>{});throw e}
  return snapshot
}
export async function proposals(root,output){
  const changes=[]
  // Inspect fence lines once. A mismatched closer invalidates this
  // proposal instead of swallowing a later, independently valid block.
  const marker=/^(```|~~~)(?:file:([^\r\n]+)|[ \t]*)\r?(?:\n|$)/gm
  let opener
  for(const m of output.matchAll(marker)){
    if(changes.length>=12)break
    if(m[2]!==undefined){
      opener={fence:m[1],file:m[2].trim(),start:m.index+m[0].length}
      continue
    }
    const pending=opener
    opener=null
    if(!pending||pending.fence!==m[1])continue
    const {file,start}=pending
    try{const {revision}=await read(root,file);changes.push({file,revision,content:output.slice(start,m.index)})}
    catch(e){changes.push({file,error:e.message})}
  }
  return changes
}
