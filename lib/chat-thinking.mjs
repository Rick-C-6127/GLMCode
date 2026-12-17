// Provider-specific Chat Completions payloads. Match the wire ID, never a
// user-facing nickname. A gateway can expose different controls for the same
// weights, so its contract takes precedence over the model's native API.
const six=['low','medium','high','xhigh','max','ultra']
const three=['low','high','max']
const standard=['low','medium','high']
const two=['high','max']
const labels={low:'低',medium:'中',high:'高',xhigh:'极高',max:'Max',ultra:'Ultra'}
const oss=/^(?:openai\/)?gpt-oss-(?:20|120)b$/
const deepseek=/^deepseek-(?:flash|v4(?:\.1)?-(?:flash|pro)(?:-\d{4})?)$/
const qwen=/^qwen(?:-(?:plus|flash)|3-(?:vl-plus|(?:0\.6|1\.7|4|8|14|30|32|235)b(?:-a\d+b)?)|3\.[5678]-(?:plus|flash|max|[\d.]+[bt](?:-a\d+b)?)|4-(?:max|35b-a3b))(?:-latest|-\d{4}(?:-\d\d-\d\d)?)?$/

function nearest(levels,effort){
  if(levels.includes(effort))return effort
  if(levels===two&&effort==='xhigh')return 'max'
  if(levels.includes('high')&&(effort==='medium'||effort==='xhigh'))return 'high'
  return levels.find(k=>six.indexOf(k)>=six.indexOf(effort))||levels.at(-1)
}

export function chatThinking({vendor,model,effort='medium',fast,limit=2048}){
  const id=model?.trim().toLowerCase()
  if(!id)return null
  if(!six.includes(effort))effort='medium'

  // Supported schemas: native thinking.type, enable_thinking, effort alone
  // (none where supported), and OpenRouter's nested reasoning.effort.
  function plan(schema,levels,canDisable=true,omitSampling=false){
    const enabled=!fast||!canDisable
    const level=levels.length?(fast?levels[0]:nearest(levels,effort)):null
    const fields={}
    if(schema==='thinking')fields.thinking={type:enabled?'enabled':'disabled'}
    if(schema==='enable'||schema==='budget')fields.enable_thinking=enabled
    if(schema==='router')fields.reasoning={effort:enabled?level:'none'}
    else if(schema==='ollama')fields.reasoning_effort=enabled?'medium':'none'
    else if(schema==='budget'){
      // These endpoints have a separate thinking allowance. Keep it bounded
      // even for large output limits and honor SiliconFlow's 128 token floor.
      const cap=Math.max(256,Math.min(8192,Math.floor(limit*.75)))
      if(enabled)fields.thinking_budget=Math.round(128+(cap-128)*[0,1,2,4,7,11][six.indexOf(level)]/11)
    }else if(level&&enabled)fields.reasoning_effort=level
    else if(schema==='effort'&&!enabled)fields.reasoning_effort='none'

    const detail=!enabled?'已关闭思考':
      fields.thinking_budget?'思考预算 '+fields.thinking_budget+' 个 token':
      !level?canDisable?'已开启思考，仅支持开关':'始终开启思考，强度由模型决定':
      '思考强度 · '+labels[level]+(canDisable?'':'，不支持关闭')
    return {fields,levels,canDisable,enabled,detail,omitSampling}
  }

  if(vendor==='openrouter'){
    // https://openrouter.ai/docs/guides/best-practices/reasoning-tokens
    // Dynamic routes (auto/free) do not advertise reasoning controls.
    const route=id.replace(/:(?:free|exacto|nitro|floor)$/,'')
    if(oss.test(route)||/^openai\/(?:o3|o3-mini|o4-mini)$/.test(route))return plan('router',standard,false,true)
    if(/^openai\/gpt-5\.[245](?:-mini|-nano)?$/.test(route))return plan('router',[...standard,'xhigh'],true,true)
    if(route==='openai/gpt-5.1')return plan('router',standard,true,true)
    if(/^deepseek\/deepseek-v4-(?:pro|flash)$/.test(route))return plan('router',['high','xhigh'])
    return null
  }
  if(vendor==='siliconflow'){
    // https://docs.siliconflow.cn/docs/api/chat-completions-post
    const route=id.replace(/^pro\//,'')
    if(/^deepseek-ai\/deepseek-v4(?:\.1)?(?:-(?:flash|pro))?$/.test(route)||route==='zai-org/glm-5.2')
      return plan('enable',two)
    if(route.startsWith('qwen/')&&qwen.test(route.slice(5)))return plan('budget',six)
    return null
  }
  if(vendor==='groq'){
    // https://console.groq.com/docs/reasoning
    if(oss.test(id))return plan('effort',standard,false,true)
    if(id==='qwen/qwen3.8-27b')return plan('effort',standard)
    return null
  }
  if(vendor==='ollama'){
    // Ollama's OpenAI endpoint uses effort=none or any valid effort for
    // Boolean thinking. Native GPT-OSS instead exposes three named levels.
    // https://docs.ollama.com/capabilities/thinking
    if(/^gpt-oss(?::(?:latest|20b|120b))?$/.test(id))return plan('effort',standard,false)
    if(/^qwen3(?:\.5)?(?::(?:latest|[\d.]+b))?$/.test(id))return plan('ollama',[])
    return null
  }
  if(vendor==='qwen'){
    // https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions
    if(/^(?:zhipu\/)?glm-5\.[34](?:-flashx?)?$/.test(id))return plan('enable',three,false)
    if(/^glm-5(?:\.[12])?$/.test(id)||id==='deepseek-v4-pro')return plan('enable',two)
    if(deepseek.test(id)||id==='kimi-k3')return plan('enable',three)
    if(id==='kimi-k3.1-pro')return plan('enable',[...standard,'max'])
    if(/^kimi-k2\.[56]$/.test(id))return plan('budget',six)
  }
  if(![undefined,'','custom','openai-chat','openai','deepseek','zhipu','moonshot','qwen'].includes(vendor))return null
  // Ark Chat accepts none/low/high/max through reasoning_effort alone.
  // https://console.volcengine.com/ark/region:cn-beijing/docs/deepseek-v4-1-flash
  if(vendor==='openai-chat'&&/^deepseek-v4-1-flash(?:-(?:\d{4}|economy))?-\d{6}$/.test(id))
    return plan('effort',three)
  if(deepseek.test(id)){
    // https://api-docs.deepseek.com/guides/thinking_mode/
    // Old callers without a lightning flag used low for off and xhigh for max.
    if(fast===undefined){
      fast=effort==='low'
      if(effort==='medium')effort='low'
      if(effort==='xhigh')effort='max'
    }
    return plan('thinking',three,true,!fast)
  }
  // https://docs.bigmodel.cn/cn/guide/capabilities/thinking
  if(/^glm-5\.[34](?:-flashx?)?$/.test(id))return plan('thinking',three,false)
  if(id==='glm-5.2')return plan('thinking',two)
  if(/^glm-(?:4\.[567]v?(?:-(?:air|flash|flashx|x))?|5(?:\.1|v?-turbo)?)$/.test(id))
    return plan('thinking',[])
  // https://platform.kimi.ai/docs/api/models-overview
  if(/^kimi-k3(?:\.1-pro(?:-highspeed)?)?$/.test(id))return plan('effort',three,false,true)
  if(/^kimi-k2\.7-code(?:-highspeed)?$/.test(id))return plan('effort',[],false,true)
  if(/^kimi-k2\.[56]$/.test(id))return plan('thinking',[],true,true)
  if(qwen.test(id)){
    if(/^qwen4-/.test(id))return plan('enable',['low','high','xhigh'])
    if(/^qwen3\.(?:8-|6-flash)/.test(id))return plan('enable',['low','medium','xhigh'])
    const snapshot=id.match(/^qwen-(plus|flash)-(\d{4}-\d\d-\d\d)$/)
    if(snapshot&&snapshot[2]<(snapshot[1]==='plus'?'2025-04-28':'2025-07-28'))return null
    return plan('budget',six)
  }
  if(oss.test(id))return plan('effort',standard,false,true)
  return null
}
