import {promises as fs,constants} from 'node:fs'
import {createHash,randomUUID} from 'node:crypto'
import {dirname,join} from 'node:path'
import {encodeWorkspaceText,resolveFile,serializeWrite,workspaceIdentity} from './workspace.mjs'

const hash=bytes=>createHash('sha256').update(bytes).digest('hex')
const conflict=file=>Error(file+' 在本轮写入后已变化，未撤销本轮修改。')

async function checkVersion(path,expected,file){
  const stat=await fs.lstat(path).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(!stat?.isFile()||stat.nlink!==1||stat.size>1024*1024||hash(await fs.readFile(path))!==expected)
    throw conflict(file)
}

// Stage the written versions beside the originals. If another editor races a
// restore, never overwrite its file with our rollback or discard the staged copy.
async function rollback(root,workspace,staged){
  const retained=[]
  for(const item of staged.reverse()){
    const {file,path,backup,restored,revision}=item
    try{
      if(await workspaceIdentity(root)!==workspace||await resolveFile(root,file)!==path)throw conflict(file)
      const prior=await fs.lstat(backup)
      if(!prior.isFile()||prior.nlink!==1)throw conflict(file)
      if(restored){
        await checkVersion(path,revision,file)
        await fs.unlink(path)
      }
      await fs.copyFile(backup,path,constants.COPYFILE_EXCL)
      await fs.unlink(backup)
    }catch{retained.push(backup)}
  }
  if(retained.length)throw Error('撤销未完成，已保留待恢复文件。\n'+retained.join('\n'))
}

export function undoChanges(root,thread,reply,records,commit){
  return serializeWrite(async()=>{
    if(thread.temporary||thread.mode!=='code'||!['ask','auto','write'].includes(thread.permission))
      throw Error('当前模式或权限不允许撤销文件修改。')
    const changes=reply?.changes?.filter(c=>c.applied&&!c.undone)
    if(reply?.role!=='assistant'||!changes?.length||changes.length!==records.length)
      throw Error('本轮没有可撤销的文件修改。')
    const workspace=await workspaceIdentity(root)
    const plan=[],staged=[]
    for(const c of changes){
      const record=records.find(s=>s.file===c.file)
      if(!c.canUndo||!record||record.messageId!==reply.id||record.threadId!==thread.id||
        (record.original===null?null:hash(record.original))!==c.revision||
        hash(encodeWorkspaceText(c.content,record.original))!==record.writtenHash)
        throw Error('缺少有效的撤销记录，无法安全恢复。')
      if(record.projectId!==thread.project||record.workspace!==workspace)
        throw Error('工作区已更改，无法撤销本轮修改。')
      if(record.permission!==thread.permission)
        throw Error('工作区权限已更改，请恢复写入时的权限再撤销。')
      const path=await resolveFile(root,c.file)
      await checkVersion(path,record.writtenHash,c.file)
      plan.push({...record,path,revision:c.revision,backup:join(dirname(path),'.glm-'+randomUUID()+'.tmp')})
    }
    try{
      for(const item of plan){
        const {path,file,backup,original,writtenHash}=item
        if(await workspaceIdentity(root)!==workspace||await resolveFile(root,file)!==path)throw conflict(file)
        await fs.rename(path,backup)
        staged.push(item)
        await checkVersion(backup,writtenHash,file)
        if(original!==null){
          await fs.writeFile(path,original,{flag:'wx'})
          item.restored=true
        }
      }
      for(const c of changes){c.undone=true;c.canUndo=false}
      await commit()
    }catch(error){
      for(const c of changes){delete c.undone;c.canUndo=true}
      await rollback(root,workspace,staged)
      throw error
    }
    // All database and filesystem changes have committed. Remove only the
    // private staging files we created, never the paths restored for the user.
    for(const {backup} of staged)await fs.unlink(backup).catch(()=>{})
  })
}
