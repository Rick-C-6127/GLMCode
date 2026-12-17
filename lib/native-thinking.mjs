// Keep the request and the visible controls on the same model-specific scale.
const steps=['low','medium','high','xhigh','max','ultra']
const basic=steps.slice(0,3)
function fit(levels,effort){
  if(!steps.includes(effort))return 'medium'
  return levels.findLast(s=>steps.indexOf(s)<=steps.indexOf(effort))||levels[0]
}

// Budget APIs count reasoning toward the output cap. Keep 20% for visible
// output when possible and advertise only levels with distinct wire values.
function allowance(minimum,maximum,limit,effort){
  if(limit<=minimum)return {levels:[],budget:0}
  const cap=Math.min(maximum,limit-1,Math.max(minimum,Math.floor(limit*.8)))
  const start=Math.max(minimum,Math.min(128,Math.floor(cap/4)))
  const budgets=steps.map((_,i)=>Math.round(start*(cap/start)**(i/5)))
  const levels=steps.filter((_,i)=>!i||budgets[i]>budgets[i-1])
  return {levels,budget:budgets[steps.indexOf(fit(levels,effort))]}
}

function claude(id,effort,fast,limit){
  const model=id.replace(/-(?:\d{8}|latest)$/,'')
  const older=/^claude-(?:3-7-sonnet|(?:sonnet|opus)-4|opus-4-1|(?:opus|sonnet|haiku)-4-5)$/.test(model)
  if(older){
    // Extended thinking requires at least 1024 tokens and strictly less
    // than max_tokens. Leave some room for the answer.
    const {levels,budget}=allowance(1024,32768,limit,effort)
    const enabled=fast===false&&levels.length>0
    const fields=fast===undefined?{}:{thinking:enabled?{type:'enabled',budget_tokens:budget}:{type:'disabled'}}
    if(model==='claude-opus-4-5')fields.output_config={effort:fast?'low':fit(basic,effort)}
    const detail=!levels.length?'请将最大输出调至 1,025 Token 以上':enabled?'思考预算 '+budget+' Token':'已关闭思考'
    return {fields,levels,canDisable:!!levels.length,enabled,detail,omitSampling:enabled}
  }
  const mandatory=/^claude-(?:opus-5-5|mythos-preview|(?:fable|mythos)-5(?:-[12])?)$/.test(model)
  const between=model==='claude-sonnet-5-5'
  const v46=/^claude-(?:sonnet|opus)-4-6$/.test(model)
  if(!mandatory&&!v46&&!/^claude-(?:opus-4-[78]|(?:sonnet|opus)-5(?:-5)?|haiku-5-5)$/.test(model))return null
  const levels=v46||model==='claude-mythos-preview'?[...basic,'max']:steps.slice(0,5)
  const level=fast?'low':fit(levels,effort)
  const fields={output_config:{effort:level}}
  const enabled=mandatory||(fast===undefined?/^claude-(?:sonnet|opus|haiku)-5/.test(model):!fast)
  if(fast!==undefined)fields.thinking={type:enabled?'adaptive':between?'between_tools':'disabled'}
  const detail=mandatory?'仅可调节强度，不能关闭思考':between&&fast?'已关闭回答前思考，工具间仍可思考':!enabled?'已关闭思考':'自适应思考'
  return {fields,levels,canDisable:!mandatory,enabled,detail,omitSampling:!v46||fast===false}
}

function gemini(id,effort,fast,limit){
  if(/image|live|audio|tts|robotics|computer-use/.test(id))return null
  if(/^gemini-2\.5-(?:pro|flash)(?:-|$)/.test(id)){
    const pro=id.startsWith('gemini-2.5-pro'),lite=id.startsWith('gemini-2.5-flash-lite')
    const min=pro?128:lite?512:1
    const {levels,budget:requested}=allowance(min,pro?32768:24576,limit,effort)
    const budget=fast||!levels.length?pro?min:0:requested
    const fields=fast===undefined?{}:{thinkingConfig:{thinkingBudget:budget}}
    const detail=pro?'思考预算 '+budget+' Token，不能关闭':!levels.length?'请增加最大输出长度':budget?'思考预算 '+budget+' Token':'已关闭思考'
    return {fields,levels,canDisable:!pro&&!!levels.length,enabled:budget>0,detail,omitSampling:false}
  }
  if(!/^gemini-(?:4-(?:neon|hydrogen|argon|carbon)|3(?:\.[1568])?-(?:pro|flash))(?:-|$)/.test(id))return null
  const xhigh=/^gemini-4-(?:neon|hydrogen)/.test(id)
  const levels=xhigh?steps.slice(0,4):id.startsWith('gemini-3-pro')?['low','high']:basic
  const minimal=/^gemini-3(?:\.[156])?-flash/.test(id)
  const level=fast?(minimal?'minimal':'low'):effort==='medium'&&levels.length===2?'high':fit(levels,effort)
  const fields={thinkingConfig:{thinkingLevel:level.toUpperCase()}}
  return {fields,levels,canDisable:false,enabled:true,detail:fast?'已降至最低，不能关闭思考':'仅可调节强度，不能关闭思考',omitSampling:true}
}

export function nativeThinking({protocol,model,effort='medium',fast,limit=2048}){
  const id=String(model).toLowerCase().replace(/^models\//,'')
  if(protocol==='anthropic')return claude(id,effort,fast,limit)
  if(protocol==='gemini')return gemini(id,effort,fast,limit)
  return null
}
