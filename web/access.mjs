export const permissions={
  ask:['请求批准','写入文件、执行命令和联网搜索时询问'],
  auto:['帮我批准','自动批准低风险修改，执行命令前询问'],
  write:['完全访问','直接读写文件，以当前 Windows 账户权限执行命令'],
  read:['只读','仅可读取工作区文件'],off:['仅对话','不访问项目文件']
}
export function permissionMenu(current,icon){
  const rows=['ask','auto','write'].map(k=>{
    const [name,hint]=permissions[k]
    return '<button class="choice '+k+'" data-act="permission" data-val="'+k+'"><span>'+(k==='write'?'完全访问权限':name)+'<small>'+hint+'</small></span>'+(current===k?icon('check',15):'')+'</button>'
  })
  return '<div class="access-title">应如何批准 GLMCode 操作？<button data-act="settings" data-val="privacy">了解更多</button></div>'+rows.join('')
}
export function askAccess(icon,network=false,capture=false){
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog')
    dialog.className='access-confirm'
    const item=(k,name,detail)=>'<div>'+icon(k,22)+'<span><strong>'+name+'</strong><small>'+detail+'</small></span></div>'
    dialog.innerHTML='<form method="dialog"><h2>'+icon('warning',19)+(capture?'允许截取主屏幕吗？':network?'允许本次联网搜索吗？':'要开启完整访问权限吗？')+'</h2>'+
      (capture?'<p>将截取当前主屏幕一次，并把 PNG 保存到所选工作区。屏幕上的其他窗口也会入镜。截图只在本机处理，对话中会保留预览。</p>':
      network?'<p>本轮问题将作为检索词发送到互联网搜索服务。附件不会作为检索词发送。</p>':
      '<p>GLMCode 可以在授权范围内直接执行以下操作，无需逐项请求批准。</p><section>'+
      item('folder','文件和文件夹','读取、创建和修改选定工作区中的文件。')+
      item('terminal','终端命令','以当前 Windows 账户权限运行 PowerShell，可执行程序、修改项目外的文件。')+
      item('globe','互联网和已连接的应用','命令可以联网，应用的离线设置无法限制外部程序。使用 API 模型时会将命令结果回传给服务商。')+
      '</section><p>文件可能被覆盖，敏感信息也可能通过已连接的服务发出。你可以随时更改权限。</p>')+
      '<footer><button value="cancel" autofocus>取消</button><button value="allow">'+icon('warning',15)+'确认</button></footer></form>'
    document.body.append(dialog)
    dialog.addEventListener('close',()=>{dialog.remove();resolve(dialog.returnValue==='allow')},{once:true})
    dialog.showModal()
  })
}

export function askCommand({command,folder,files,timeoutMs,expiresAt},signal){
  if(signal.aborted||Date.now()>=expiresAt)return Promise.resolve(false)
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog')
    dialog.className='access-confirm command-confirm'
    dialog.innerHTML='<form method="dialog"><h2>允许运行此命令吗？</h2>'+
      '<p class="command-folder"></p><pre class="command-preview" tabindex="0"></pre>'+
      '<div class="command-files"></div><p>命令以你的 Windows 账户权限运行，可以访问项目外的文件和网络。使用 API 模型时，输出会发送给对应的服务商。</p>'+
      '<footer><button value="cancel" autofocus>取消</button><button value="allow"></button></footer></form>'
    dialog.querySelector('.command-folder').textContent=folder+' · PowerShell · 最长 '+Math.ceil(timeoutMs/1000)+' 秒'
    dialog.querySelector('pre').textContent=command
    const list=dialog.querySelector('.command-files')
    if(files.length){
      list.textContent='运行前将写入以下 '+files.length+' 个文件，展开可查看全文。'
      for(const {file,content} of files){
        const details=document.createElement('details'),name=document.createElement('summary'),code=document.createElement('pre')
        name.textContent=file
        code.textContent=content||'（空文件）'
        details.append(name,code)
        list.append(details)
      }
    }
    dialog.querySelector('[value=allow]').textContent=files.length?'写入并运行':'运行一次'
    const close=()=>dialog.close('cancel')
    const timer=setTimeout(close,Math.max(0,expiresAt-Date.now()))
    signal.addEventListener('abort',close,{once:true})
    dialog.addEventListener('close',()=>{
      signal.removeEventListener('abort',close)
      clearTimeout(timer)
      dialog.remove()
      resolve(!signal.aborted&&dialog.returnValue==='allow')
    },{once:true})
    document.body.append(dialog)
    dialog.showModal()
  })
}
