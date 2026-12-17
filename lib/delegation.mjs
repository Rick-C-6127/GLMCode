// Only the main model proposes assignments. Endpoints, model IDs, permissions
// and concurrency are resolved by the local scheduler, never by tool JSON.
export function explicitAssignment(text){
  const command=text.match(/^(@2b\b|\/子任务|(?:请|让|调用|使用|交给|委托|帮我|用|开启|开|派|安排|\s)*(?:([一二两三四五六七八九十\d]+)\s*(?:个|名|位)?\s*)?(?:子智能体|子代理|子模型|2b助手))[\s:：，,]*(.+)$/is)
  if(!command||!command[3].trim())return
  const count=command[2]||command[3].match(/^(?:开|派|调用|使用|分成)?\s*([一二两三四五六七八九十\d]+)\s*(?:个|名|位)/)?.[1]
  const requested=count?Number(count)||({一:1,二:2,两:2,三:3}[count]||4):0
  return {prompt:command[3].trim(),requested,localOnly:/^@2b\b|2b助手/i.test(command[1])}
}

export function assignmentHint(capacity,remote){
  const target=remote?'已配置的外部 API':'本机'
  return '复杂任务可委派给'+target+'子智能体。每项均为只读，按需查阅已授权项目。每个子任务须由你取不同的简短昵称，并写出可独立完成的任务。最多'+capacity+
    '个，不能委派密钥或无关隐私。一次只输出一个 JSON 对象，格式为 {"delegate":[{"name":"昵称","prompt":"独立任务描述"}]}。'
}

export function assignments(call,limit){
  const items=Array.isArray(call?.delegate)?call.delegate:
    typeof call?.delegate==='string'?[{name:call.name,prompt:call.delegate}]:[call?.delegate]
  if(!items.length||items.length>Math.min(limit,3))throw Error('当前最多可委派 '+limit+' 个子任务。')
  const names=new Set()
  return items.map(item=>{
    const name=typeof item?.name==='string'?item.name.trim():''
    const prompt=typeof item?.prompt==='string'?item.prompt.trim():''
    if(!name||name.length>32||/[\p{Cc}\p{Cf}]/u.test(name)||['昵称','子智能体','完整子任务'].includes(name)||names.has(name))
      throw Error('请为每个子智能体提供不同的昵称，长度为 1 到 32 个字符。')
    if(!prompt||prompt==='独立任务描述'||prompt==='完整子任务')throw Error('请为每个子智能体提供具体的独立任务。')
    names.add(name)
    return {name,prompt}
  })
}

export async function planAssignments(job,capacity,infer){
  const count=Math.min(job.requested||1,capacity)
  const format=count===1?'为这次委派取一个简短、贴合工作内容的昵称。只输出 JSON 对象 {"name":"昵称"}，不要回答任务。':
    '为这次委派拆分出 '+count+' 个互补的独立任务，分别取不同的简短昵称。'+assignmentHint(count,!job.localOnly)
  const text=await infer([{role:'system',content:format},{role:'user',content:job.prompt}])
  let obj
  try{obj=JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))}catch{}
  if(count===1)obj={delegate:[{name:obj?.name||obj?.delegate?.[0]?.name,prompt:job.prompt}]}
  const group=assignments(obj,count)
  if(group.length!==count)throw Error('主模型未提供完整的子任务分工，请重新发送。')
  return group
}
