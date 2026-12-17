import {apiThinking,closestEffort} from '/lib/api-thinking.mjs'
import {effortLabels} from '/lib/context.mjs'

// Keep routing IDs inside the selection value. Never fall back to the
// service's model ID for captions, hover text or accessible labels.
export const defaultAlias=index=>'API 模型 '+(index+1)
export function apiModels(profiles){
  return profiles.flatMap(p=>p.models.map((raw,i)=>{
    const name=Object.hasOwn(p.modelAliases||{},raw)&&p.modelAliases[raw]?.trim()||defaultAlias(i)
    return {id:p.id+'/'+raw,name,label:p.models.includes(p.name)?'API 服务':p.name,api:true,
      model:raw,protocol:p.protocol,vendor:p.vendor,
      mode:Object.hasOwn(p.modelThinking||{},raw)?p.modelThinking[raw]:'auto'}
  }))
}

export function apiOptions(profiles){
  return Object.fromEntries(apiModels(profiles).map(item=>[item.id,item.label+' · '+item.name]))
}

// A model switch can inherit an unsupported level from the previous model.
// Clamp only the incoming selection, never silently accept an unsupported click.
export function effectivePower(item,{effort,fast,apiMaxTokens},limit=apiMaxTokens){
  if(!item?.api)return {effort,fast:!!fast}
  const plan=apiThinking({...item,effort,fast:false,limit:limit||4096})
  return {effort:closestEffort(plan?.levels||[],effort),fast:!!fast&&!!plan?.canDisable}
}

export function powerIssue(item,patch,limit){
  if(!item?.api)return ''
  const plan=apiThinking({...item,...patch,limit:limit||4096,fast:false})
  if(!plan)return item.mode==='none'?'该模型已设置为不发送推理参数。可在「设置 → API 接入」中更改推理接口。':
    '未识别到这个模型可用的思考控制参数。若服务商支持，可在「设置 → API 接入」核对推理接口。'
  if(!plan.levels.length&&!plan.canDisable&&plan.detail?.startsWith('请'))return plan.detail
  if(patch.fast===true&&!plan.canDisable)return '这个模型不支持关闭思考。'+(plan.levels.length>1?'可以将推理强度调至「'+effortLabels[plan.levels[0]]+'」。':'思考方式由服务商决定。')
  if(patch.effort&&!plan.levels.includes(patch.effort)){
    if(!plan.levels.length)return plan.canDisable?'这个模型只支持开启或关闭思考。请使用左上角的闪电按钮。':'这个模型的推理强度由服务商决定。'
    return '这个模型不支持「'+effortLabels[patch.effort]+'」档。可用档位为'+plan.levels.map(k=>'「'+effortLabels[k]+'」').join('、')+'。'
  }
  return ''
}

// Leave the picker mounted. Returning focus to its trigger should not restart
// the animation or dismiss the menu underneath the dialog.
export function showPowerIssue(message){
  if(document.querySelector('.power-notice[open]'))return
  const dialog=document.createElement('dialog')
  dialog.className='power-notice'
  dialog.setAttribute('aria-labelledby','power-notice-title')
  dialog.setAttribute('aria-describedby','power-notice-detail')
  dialog.innerHTML='<h3 id="power-notice-title">当前模型不支持此操作</h3><p id="power-notice-detail"></p><button type="button" class="primary" autofocus>知道了</button>'
  dialog.querySelector('p').textContent=message
  dialog.onclick=e=>{e.stopPropagation();if(e.target.closest('button'))dialog.close()}
  dialog.onkeydown=e=>e.stopPropagation()
  dialog.onclose=()=>dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
}
