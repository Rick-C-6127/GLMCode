import {applyChange, decodeWorkspaceText, fileChanged} from './workspace.mjs'
import {lineDiff} from './file-diff.mjs'

export const draftKey=file=>process.platform==='win32'?file.replaceAll('\\','/').toLowerCase():file

// A test run can separate two edits to the same file. Keep only the very
// first baseline and the final written hash for the turn's one-click undo.
export async function commitFile(folder,change,permission,approved,previous,workspace){
  const old=previous?.snapshot
  if(!old)return applyChange(folder,change,permission,approved,workspace)
  if(!old.workspace||workspace&&old.workspace!==workspace)throw Error('工作区已变化，请重新选择。')
  if(old.after!==change.revision)throw fileChanged(change.file)
  const diff=lineDiff(decodeWorkspaceText(old.before??new Uint8Array()),change.content)
  const current=await applyChange(folder,change,permission,approved,old.workspace)
  Object.assign(change,{file:old.file,revision:previous.change.revision,diff})
  return {...current,file:old.file,before:old.before}
}
