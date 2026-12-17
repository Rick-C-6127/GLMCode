// Match the whole question. A technical question or a task appended to a
// greeting must still go to the model, including requests for tool examples.
function generalQuestion(text){
  if(typeof text!=='string'||text.length>80)return false
  const q=text.trim().replace(/^(?:你好[，,！!\s]*|请问[，,\s]*){0,2}/,'')
    .replace(/[\s。？！?!.]+$/,'').replace(/\s+/g,'').replace(/(?:呢|呀|啊|吗)$/,'')
  return /^你(?:现在|目前|在这里)?(?:都|还)?(?:可以|能|能够|会)(?:帮我|为我)?(?:做|干|帮忙做|完成|处理)?(?:些|点)?(?:什么|啥|哪些)(?:事|事情|工作|任务|忙)?$/.test(q)||
    /^你(?:现在|目前)?(?:都|还)?(?:有|支持|具备)(?:哪些|什么|啥)(?:功能|能力|本领|技能)$/.test(q)||
    /^(?:请)?(?:简单|简要)?(?:介绍|说说|讲讲)(?:一下|下)?你(?:的)?(?:功能|能力)$/.test(q)
}

const access={
  read:'当前工作区只读，我能定位问题并给出修改建议。',
  ask:'我可以查看项目，修改文件或运行命令前会先请你确认。',
  auto:'我可以查看项目并直接完成低风险修改，其他改动和运行命令会先请你确认。',
  write:'我可以直接查找、创建和修改当前工作区里的文件，也能运行 PowerShell 命令来构建项目和执行测试。'
}

export function capabilityAnswer(t,s={}){
  if(!['heretic','luna'].includes(t.model))return
  const current=t.messages.at(-1)
  if(current?.role!=='user'||current.files?.length||current.images?.length||
    !generalQuestion(current.content))return
  const workspace=t.mode==='code'&&Object.hasOwn(access,t.permission)?access[t.permission]:''
  const vision='提取截图里的文字'
  const intro=workspace?'我能帮你读懂代码、排查报错、编写测试，也能'+vision+'。':
    '我能陪你聊天、润色文章、整理资料，也能解释代码、'+vision+'。'
  const search=s.offline!==false?'当前处于离线模式。':!t.web?'开启联网搜索后，我还可以帮你查找最新资料。':
    t.mode==='code'&&t.permission==='ask'?'经你批准后，我还可以联网查资料并附上来源。':'需要时，我还可以联网查资料并附上来源。'
  const example=workspace?'帮我找到项目的入口文件，解释启动流程':'把这段会议记录整理成待办清单'
  const capture=workspace?(t.permission!=='read'?'你也可以说“截屏并保存到工作区”，我会把主屏幕保存为 PNG。选中「电脑操作」的目标窗口后，我可以按文字或语音指令操作控件。':'通过「电脑操作」选中窗口后，我可以查看或指示控件。'):''
  return intro+workspace+capture+search+'\n\n你可以试着说“'+example+'”。'
}
