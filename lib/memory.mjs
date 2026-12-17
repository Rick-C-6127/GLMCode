import {feedbackIdentity,feedbackItems,projects} from './store.mjs'
import {recall,knowledgeCount} from './retrieval.mjs'
import {artIdentity,artStyles,blendArtStyles} from './art-feedback.mjs'
import {toolExampleLeak} from './context.mjs'

// One read path for the model and the settings page. No secondary vector cache
// can silently retain or replay a withdrawn vote.
export async function overview(){
  const documents=await knowledgeCount()
  const names=new Map(projects().map(p=>[p.id,p.name]))
  const items=feedbackItems().map(row=>({...row,styles:JSON.parse(row.styles),projectName:names.get(row.projectId)||'未关联项目'}))
  const likes=items.filter(row=>row.vote===1).length
  return {documents,likes,dislikes:items.length-likes,items}
}
export async function recallForModel(t,settings,query){
  const local=['local','heretic','luna'].includes(t.model)
  const scope=t.temporary?'thread':local||settings.memoryCloud===true?settings.memoryScope:'thread'
  const {feedbackKey}=feedbackIdentity(t.model,settings)
  const items=scope==='thread'?[]:feedbackItems({feedbackKey,preview:true,exclude:t.id,projectId:scope==='project'?t.project:undefined})
  const result=await recall({query,threadId:t.id,projectId:t.project,mode:t.mode,model:t.model,feedbackKey,
    items:items.filter(item=>!toolExampleLeak({content:item.answer})),
    settings:t.temporary?{...settings,knowledgeEnabled:false}:settings})
  return {scope,feedbackKey,documents:result.documents,
    positive:result.positive.map(row=>row.example),negative:result.negative.map(row=>row.example)}
}

export function applyArtFeedback(plan,t,settings,modelName){
  const {feedbackKey}=artIdentity(modelName)
  const own=(t?.messages||[]).filter(m=>m.image?.kind==='generation'&&
    artIdentity(m.image.model).feedbackKey===feedbackKey&&[1,-1].includes(m.vote))
    .map(m=>({styles:artStyles(m.image.prompt),vote:m.vote,updated:m.votedAt||m.time||0}))
    .filter(row=>row.styles.length).sort((a,b)=>b.updated-a.updated)
  const scope=t?.temporary?'thread':settings.memoryScope
  const shared=scope==='global'||scope==='project'&&t?.project
    ?feedbackItems({feedbackKey,exclude:t?.id,artOnly:true,projectId:scope==='project'?t.project:undefined})
      .map(row=>({...row,styles:JSON.parse(row.styles)})).filter(row=>row.styles.length)
    :[]
  blendArtStyles(plan,own.length?own.slice(0,5):shared.slice(0,settings.memoryLimit??3))
  return plan
}
