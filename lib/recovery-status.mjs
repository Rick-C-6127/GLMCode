import {execFile} from 'node:child_process'
import {lstat,realpath} from 'node:fs/promises'
import path from 'node:path'
import {promisify} from 'node:util'
import {recoveryExcerpt} from './context.mjs'

const run=promisify(execFile)
const stat=file=>lstat(file).catch(e=>{if(e.code!=='ENOENT')throw e})

// Only use Git from a standard system or per-user installation.
async function gitExecutable(){
  const {ProgramFiles,LOCALAPPDATA}=process.env
  const candidates=process.platform==='win32'?
    [ProgramFiles,process.env['ProgramFiles(x86)'],LOCALAPPDATA&&path.join(LOCALAPPDATA,'Programs')]
      .filter(Boolean).map(base=>path.join(base,'Git','cmd','git.exe')):
    ['/usr/bin/git','/usr/local/bin/git']
  for(const file of candidates)if(path.isAbsolute(file)&&(await stat(file))?.isFile())return file
}

function describeStatus(output){
  const entries=output.split('\0').filter(Boolean)
  if(!entries.length)return 'git status（恢复时） 工作区干净。'
  const rows=[]
  for(const entry of entries){
    const name=entry.slice(3)
    if(!name||/(?:^|[\\/])(?:\.env(?!\.(?:example|sample|template)$)[^\\/]*|\.ssh|\.aws|\.codex|\.npmrc|node_modules|id_rsa|.*\.(?:gguf|dll|exe|lnk|db|sqlite.*))(?:$|[\\/])/i.test(name))continue
    rows.push(entry.slice(0,2)+' '+JSON.stringify(recoveryExcerpt(name,140)))
    if(rows.length===12)break
  }
  return 'git status（恢复时，共 '+entries.length+' 项'+(rows.length<entries.length?'，已截断或隐藏':'')+'）\n'+rows.join('\n')
}

export async function recoveryStatus(folder,signal){
  const skipped='git status 未获取（非独立项目仓库或配置受限）。'
  try{
    signal?.throwIfAborted()
    if(!path.isAbsolute(folder)||path.relative(folder,await realpath(folder)))return skipped
    const repo=path.join(folder,'.git')
    // Never follow a parent repository, linked worktree or external object
    // store. Refuse indirections before invoking Git on project metadata.
    if(!(await stat(repo))?.isDirectory())return skipped
    for(const name of ['config','HEAD','index','objects','objects/info','refs','info']){
      const s=await stat(path.join(repo,name))
      if(s&&(s.isSymbolicLink()||!s.isDirectory()&&(!s.isFile()||s.nlink!==1)))return skipped
    }
    for(const name of ['commondir','config.worktree','objects/info/alternates']){
      if(await stat(path.join(repo,name)))return skipped
    }
    const exe=await gitExecutable()
    if(!exe)return 'git status 未获取（未找到 Git）。'
    const {SystemRoot,WINDIR}=process.env
    const options={cwd:path.dirname(exe),signal,timeout:2200,maxBuffer:96*1024,windowsHide:true,
      env:{SystemRoot,WINDIR,PATH:path.dirname(exe),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',
        GIT_ATTR_NOSYSTEM:'1',GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1',GIT_ALLOW_PROTOCOL:''}}
    // Refuse local includes and external content filters before status can
    // consult them. Read names only, never values such as a remote URL.
    const keys=await run(exe,['config','--file',path.join(repo,'config'),'--no-includes','--name-only','--null','--list'],options)
    if(keys.stdout.split('\0').some(k=>/^(?:include(?:if)?|filter|extensions)\.|^core\.worktree$/i.test(k)))return skipped
    const flags=['core.fsmonitor=false','core.hooksPath=/dev/null','core.untrackedCache=false',
      'core.excludesFile=/dev/null','core.attributesFile=/dev/null','core.splitIndex=false']
    const {stdout}=await run(exe,['--no-pager','--no-optional-locks','--git-dir='+repo,'--work-tree='+folder,
      ...flags.flatMap(v=>['-c',v]),'status','--porcelain=v1','-z','--no-renames','--ignore-submodules=all','--untracked-files=normal'],options)
    return describeStatus(stdout)
  }catch(e){
    signal?.throwIfAborted()
    return e.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER'?'git status 输出超过上限，已截断。':'git status 未获取（超时或读取失败）。'
  }
}
