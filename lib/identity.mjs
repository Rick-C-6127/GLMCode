const labels={heretic:'GLM-3.5 Sol',luna:'GLM-3.5 Luna'}

export function identityAnswer(t,label=labels[t.model]){
  if(!Object.hasOwn(labels,t.model)||!Object.values(labels).includes(label))return
  const current=t.messages.at(-1)
  if(current?.role!=='user')return
  const query=current.content.trim().replace(/^(?:你好[，,\s！!]*|请问[，,\s]*|请|能否|可以|麻烦你|能不能)+/,'')
    .replace(/[\s，。！？、；,.!;?]+/g,'').replace(/(?:吗|呢|吧|呀|啊)$/,'')
  const intro=/(?:介绍|自我)/.test(query)
  const bottom=/^你(?:的)?(?:实际|真实|底层|基础|基座|原始|底座|原本|背后|真正)/.test(query)
  if(!/^(?:你(?:的)?(?:实际|真实|底层|基础|基座|原始|底座|原本|背后|真正)?(?:使用的|用的|使用|用|现在|当前|到底)?(?:是|属于|基于)?(?:什么|啥|哪个|哪种|哪款|哪一个)(?:大|语言|AI|人工智能)?模型|你(?:的)?模型(?:名字|名称|型号|版本)?是什么|你是谁|你叫什么(?:名字)?|你(?:的)?名字是什么|你(?:是)?什么型号)?(?:(?:请|再|能|能否|可以|顺便|简单|简短|简要|来|做|一下|个|一个|地)*(?:自我介绍(?:一下)?|介绍(?:一下|下)?(?:你自己|你|自己)))?$/i.test(query)||!query||query.length>70)return
  const base={'GLM-3.5 Sol':'Qwen3.5-9B 社区版','GLM-3.5 Luna':'Qwen3.5-2B'}
  return '我是 GLMCode 的内置模型 '+label+'。'+(bottom?'底层使用 '+base[label]+'。':'')+
    (intro?'我可以陪你聊天、整理资料，也可以帮你编写和检查代码。':'')
}
