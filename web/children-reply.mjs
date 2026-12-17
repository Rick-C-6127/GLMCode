import {viewedHTML,followViewed} from './viewed.mjs'

// A step is appended once. An image can change state without changing the
// number of steps, or producing any new answer text.
export function childProgress(task){
  return (task.steps?.length||0)+':'+(task.viewed||[]).map(v=>v.mode).join(',')
}

function stepIcon(name){
  if(name==='联系智能体')return 'bot'
  if(/搜索|检索|查找|列出/.test(name))return 'search'
  if(/检查|语法/.test(name))return 'terminal'
  if(/图像|图片/.test(name))return 'picture'
  return 'file'
}

export function childReplies({icon,esc,markdown=esc}){
  function steps(task){
    const items=(task.steps||[]).map(({name,text,error})=>{
      const label=[name,text].filter(Boolean).join(' · ')
      const detail=error&&error!==text?'<small>'+esc(error)+'</small>':''
      return '<div class="cp-read-step">'+icon(stepIcon(name),14)+'<span>'+esc(label)+detail+'</span></div>'
    }).join('')
    return items+viewedHTML(task,null,{icon,esc})
  }
  const pulse=task=>task.answer?'正在回复':task.steps?.length||task.viewed?.length?'正在整理结果':'正在理解问题'
  function render(task){
    return '<div class="child-steps" data-progress="'+esc(childProgress(task))+'">'+steps(task)+'</div>'+
      '<div class="child-answer markdown">'+markdown(task.answer||'')+'</div>'+
      (task.status==='running'?'<div class="cp-pulse" role="status">'+pulse(task)+'</div>':'')
  }
  function update(el,task){
    const actions=el.querySelector('.child-steps')
    if(!actions)return
    const progress=childProgress(task)
    if(actions.dataset.progress!==progress){
      actions.dataset.progress=progress
      replace(actions,steps(task))
      followViewed(actions)
    }
    const answer=el.querySelector('.child-answer')
    if(answer.rendered!==task.answer){
      answer.innerHTML=markdown(task.answer||'')
      answer.rendered=task.answer
    }
    const live=el.querySelector('.cp-pulse')
    if(live)live.textContent=pulse(task)
  }
  function replace(el,html){
    const closed=new Set([...el.querySelectorAll('.view-activity details:not([open])')].map(d=>d.dataset.step))
    el.innerHTML=html
    if(closed.size)for(const d of el.querySelectorAll('.view-activity details')){
      if(closed.has(d.dataset.step))d.open=false
    }
  }
  return {render,update,replace}
}
