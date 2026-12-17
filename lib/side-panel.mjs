import { lstat, open, realpath } from 'node:fs/promises'
import path from 'node:path'
import { project, thread } from './store.mjs'
import { tree } from './workspace.mjs'

// The panel only needs the name in HEAD. Never run git, load repository
// configuration, follow a .git link or read arbitrary paths from the client.
async function branchName(folder) {
  const git=path.join(folder,'.git')
  const head=path.join(git,'HEAD')
  try {
    if ((await realpath(folder)).toLowerCase()!==folder.toLowerCase()) return ''
    const directory=await lstat(git)
    if (!directory.isDirectory() || directory.isSymbolicLink()) return ''
    const info=await lstat(head)
    if (!info.isFile() || info.isSymbolicLink() || info.nlink>1 || info.size>1024) return ''
    const handle=await open(head,'r')
    try {
      const data=Buffer.alloc(1024)
      const {bytesRead}=await handle.read(data,0,data.length,0)
      const value=data.toString('utf8',0,bytesRead).trim()
      const name=/^ref: refs\/heads\/([^\s\x00-\x1F\x7F]+)$/.exec(value)?.[1]
      return name || (/^[0-9a-f]{40,64}$/i.test(value)?value.slice(0,8):'')
    } finally { await handle.close() }
  } catch { return '' }
}
export async function panelInfo(body) {
  const t=body.id?thread(body.id):body
  if (t.mode!=='code' || !['read','ask','auto','write'].includes(t.permission) || t.temporary)
    return {allowed:false,branch:'',files:[]}
  const folder=project(t.project).path
  if ((await realpath(folder)).toLowerCase()!==folder.toLowerCase()) throw Error('工作区路径已改变，请重新选择。')
  return {allowed:true,branch:await branchName(folder),files:body.files===true?await tree(folder):[]}
}
