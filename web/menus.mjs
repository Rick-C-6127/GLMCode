import {isEditorReply} from '../lib/context.mjs'

const strokes={
  read:'M1.5 10c4-7.7 13-7.7 17 0-4 7.7-13 7.7-17 0ZM13 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  window:'M9 16H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h9a3 3 0 0 1 3 3v2M11.5 14.5h7m-3.5-3.5v7M5.5 6h.1M9 6h.1M12.5 6h.1',
  list:'M3 5h1M8 5h9M3 10h1M8 10h9M3 15h1M8 15h9',
  fork:'M2 8h4c2 0 3 1 4 2l7 7m-5 0h5v-5M2 12h3c2 0 3-.5 4.5-2L17 3m-5 0h5v5',
  clone:'M6 12H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3h5a3 3 0 0 1 3 3v1M10 7h5a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3h-5a3 3 0 0 1-3-3v-5a3 3 0 0 1 3-3Z',
  bin:'M2 5h16M8 5V3h4v2M4 5l1 11q0 2 2 2h6q2 0 2-2l1-11M8 9v5m4-5v5',
  go:'m7 4 6 6-6 6'
}
export function moreButton(action,id,label,esc){
  return `<button type="button" class="ib sidebar-more" aria-label="${label}" title="${label}" aria-haspopup="menu" data-act="${action}" data-val="${esc(id)}">
    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.1"/><circle cx="8" cy="8" r="1.1"/><circle cx="12.5" cy="8" r="1.1"/></svg></button>`
}

const sections=state=>[...new Set([...state.projects,...state.threads].map(t=>t.section).filter(Boolean))]
const byPin=(a,b)=>Number(!!b.pinned)-Number(!!a.pinned)
export function renderGroups(state,visible,{esc,icon,ib,threadItem,folderToggle,closed,active}){
  const projects=Map.groupBy(state.projects.slice().sort(byPin),p=>p.section||'')
  const threads=visible.slice().sort(byPin)
  const nested=Map.groupBy(threads.filter(t=>!t.section),t=>t.project)
  const moved=Map.groupBy(threads.filter(t=>t.section),t=>t.section)
  const group=(section,items)=>{
    const open=!closed.has(section)
    return `<section class="sidebar-section"><div class="group-title">
      <button type="button" class="section-toggle" aria-expanded="${open}" data-act="foldGroup" data-val="${esc(section)}">
        <span class="cut">${esc(section||'项目')}</span>${icon('chevron',13)}</button>
      ${section?'':ib('addProject','folderPlus','添加项目','',16)}</div>
      <div class="group-contents"${open?'':' hidden'}>${items||'<div class="empty-side">暂无匹配项目</div>'}</div></section>`
  }
  return ['',...sections(state)].map(section=>{
    const workspaces=(projects.get(section)||[]).map(p=>{
      const chats=nested.get(p.id)||[]
      return `
      <div class="workgroup">
        <div class="workspace row${active===p.id?' active-project':''}" role="button" tabindex="0" data-act="workspace" data-val="${esc(p.id)}" title="${esc(p.path)}">
          ${folderToggle(p,chats)}<span class="cut">${esc(p.name)}</span>${p.pinned?icon('pin',12):''}
          <span class="spacer"></span>${moreButton('projectMore',p.id,'项目选项',esc)}${ib('workspace','new','在此项目新建聊天',p.id,16)}
        </div>
        ${chats.map(threadItem).join('')}
      </div>`
    }).join('')
    const direct=(moved.get(section)||[]).map(threadItem).join('')
    return section&&!workspaces&&!direct?'':group(section,workspaces+direct)
  }).join('')
}

export function createSidebarMenus({state,icon,esc,side,closeMenu,api,toast,form,confirmTask,modal,
  dispatch,change,refresh,openBranch,afterRemoval,canRemove,modelName}){
  function glyph(key){
    return Object.hasOwn(strokes,key)
      ?`<i class="ico" aria-hidden="true"><svg viewBox="0 0 20 20" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="${strokes[key]}"/></svg></i>`
      :icon(key,15)
  }
  const item=(id,key,label,action,hotkey='')=>({id,key,label,action,hotkey})
  const group=(id,key,label,children)=>({id,key,label,children})
  const dispatchFor=(act,val)=>dispatch({dataset:{act,val}})
  const pin=(p,save)=>item('pin',p.pinned?'unpin':'pin',p.pinned?'取消置顶':'置顶',()=>save({pinned:!p.pinned}),'P')
  function move(p,save,isProject){
    const set=section=>save({section})
    const row=(section,label)=>({...item('destination','list',label,()=>set(section)),selected:(p.section||'')===section})
    return group('sections','list','移至分区',[
      row('',isProject?'项目':'原项目'),...sections(state).map(s=>row(s,s)),null,
      item('new-section','plus','新建分区',()=>form('新建分区','分区名称','','创建并移入',name=>{
        if(!name.trim())throw Error('请输入分区名称。')
        return set(name.trim())
      }))
    ])
  }
  function projectMenu(p){
    const id=p.id
    const save=async patch=>{await api('projectChange',{id,...patch});await refresh()}
    function remove(archiveOnly){
      const title=archiveOnly?'归档聊天':'移除项目'
      const info=archiveOnly?'该项目下的所有聊天将归档。':'该项目会从侧边栏移除，关联聊天将归档。本地项目文件将保留。'
      confirmTask(title+' · '+p.name,info,async()=>{
        if(!canRemove({project:id}))return
        await api('projectChange',{id,...(archiveOnly?{archiveChats:true}:{remove:true})})
        await afterRemoval({project:id,archiveOnly})
      },archiveOnly?'归档':'移除')
    }
    return [
      pin(p,save),item('edit','edit','编辑',()=>form('编辑项目','项目名称',p.name,'保存',name=>{
        if(!name.trim())throw Error('请输入项目名称。')
        return save({name:name.trim()})
      },p.path),'E'),null,
      move(p,save,true),item('open','folder','在资源管理器中打开',()=>api('open',{project:id}),'O'),null,
      item('archive','archive','归档聊天',()=>remove(true),'A'),null,
      item('remove','x','移除项目',()=>remove(false))
    ]
  }
  function chatMenu(t){
    const id=t.id,save=patch=>change(patch,id)
    const newWindow=()=>{
      const bridge=window.chrome?.webview
      if(bridge)bridge.postMessage('thread:'+id)
      else window.open(location.href.split('&thread=')[0]+'&thread='+encodeURIComponent(id),'_blank','noopener')
    }
    async function copy(format){
      const th=await api('thread',{id})
      const messages=th.messages.filter(m=>!isEditorReply(m))
      const name=m=>m.role==='user'?'用户':modelName(m.model)
      const text=format==='title'?th.title:format==='markdown'
        ?'# '+th.title+'\n\n'+messages.map(m=>'## '+name(m)+'\n\n'+m.content).join('\n\n')
        :messages.map(m=>name(m)+'\n'+m.content).join('\n\n')
      await navigator.clipboard.writeText(text)
      toast('已复制')
    }
    function share(){
      modal('分享聊天','<p>可将此对话的文字复制到剪贴板或保存为本地 Markdown 文件。附件和图片不会包含在内。</p>'+
        '<div class="row"><span class="spacer"></span><button type="button" id="share-copy" class="secondary">复制文字</button><button type="button" id="share-save" class="primary">保存文件</button></div>')
      for(const [selector,doShare] of [['#share-copy',()=>copy('text')],['#share-save',()=>dispatchFor('export',id)]]){
        document.querySelector(selector).onclick=async e=>{
          const sheet=e.currentTarget.closest('dialog')
          try{await doShare();sheet.close()}catch(error){toast(error.message)}
        }
      }
    }
    function erase(){
      confirmTask('永久删除聊天？','将永久删除「'+t.title+'」的聊天记录和摘要。点赞、点踩、偏好标签和 Token 用量统计会保留。',async()=>{
        if(!canRemove({id}))return
        await api('deleteThread',{id})
        await afterRemoval({id})
      },'永久删除')
    }
    return [
      item('rename','edit','重命名',()=>dispatchFor('rename',id),'R'),pin(t,save),
      item('unread','read',t.unread?'标记为已读':'标记为未读',()=>save({unread:!t.unread}),'U'),
      item('window','window','在新窗口中打开',newWindow,'W'),move(t,save,false),null,
      group('branch','fork','创建聊天分支',state.projects.slice().sort((a,b)=>Number(b.id===t.project)-Number(a.id===t.project))
        .map(p=>item('branch-target','folder',p.id===t.project?'当前项目 · '+p.name:p.name,()=>openBranch(id,p.id)))),null,
      item('share','upload','分享',share),group('copy','clone','复制',[
        item('copy-text','clone','复制聊天文字',()=>copy('text')),
        item('copy-markdown','code','复制 Markdown',()=>copy('markdown')),
        item('copy-title','edit','复制标题',()=>copy('title'))
      ]),null,
      item('archive','archive',t.archived?'取消归档':'归档',()=>dispatchFor('archive',id),'A'),
      {...item('delete','bin','永久删除',erase),danger:true}
    ]
  }
  let root,sub,owner,parent,timer,anchorScroll
  const inside=target=>root?.contains(target)||sub?.contains(target)
  function closeSub(){
    clearTimeout(timer)
    parent?.setAttribute('aria-expanded','false')
    parent=null
    sub?.remove()
    sub=null
  }
  function close(restore=false){
    closeSub()
    root?.remove()
    root=null
    owner?.removeAttribute('aria-expanded')
    if(restore)owner?.closest('.workspace,.thread')?.focus({preventScroll:true})
    owner=null
  }
  function build(rows,label,kind){
    const menu=document.createElement('div')
    menu.className='sidebar-menu '+kind
    menu.setAttribute('role','menu')
    menu.setAttribute('aria-label',label)
    for(const row of rows){
      if(!row){menu.append(document.createElement('hr'));continue}
      const button=document.createElement('button')
      button.type='button'
      button.dataset.item=row.id
      button.setAttribute('role','menuitem')
      button.tabIndex=-1
      button.innerHTML=glyph(row.key)+'<span class="cut">'+esc(row.label)+'</span>'+
        (row.children?glyph('go'):row.selected?icon('check',14):row.hotkey?'<kbd>'+row.hotkey+'</kbd>':'')
      if(row.danger)button.className='danger'
      if(row.hotkey)button.setAttribute('aria-keyshortcuts',row.hotkey)
      if(row.children){
        button.setAttribute('aria-haspopup','menu')
        button.setAttribute('aria-expanded','false')
      }
      function openSub(keyboard){
        if(parent!==button){
          closeSub()
          parent=button
          button.setAttribute('aria-expanded','true')
          sub=build(row.children,row.label,'nested-menu')
          document.body.appendChild(sub)
          const itemRect=button.getBoundingClientRect(),panel=menu.getBoundingClientRect()
          const x=panel.right+sub.offsetWidth+10<innerWidth?panel.right+2:panel.left-sub.offsetWidth-2
          place(sub,x,itemRect.top-6)
        }
        if(keyboard)sub.querySelector('button')?.focus({preventScroll:true})
      }
      button.onpointerenter=e=>{
        clearTimeout(timer)
        if(e.pointerType==='touch'||kind==='nested-menu'||button===parent)return
        timer=setTimeout(()=>row.children?openSub(false):closeSub(),135)
      }
      button.onpointerleave=()=>clearTimeout(timer)
      button.onclick=e=>{
        e.stopPropagation()
        if(row.children){openSub(true);return}
        close()
        Promise.resolve().then(row.action).catch(error=>toast(error.message))
      }
      button.onkeydown=e=>{
        if(e.key==='ArrowRight'&&row.children){e.preventDefault();openSub(true)}
      }
      menu.append(button)
    }
    menu.onpointerenter=()=>clearTimeout(timer)
    menu.oncontextmenu=e=>e.preventDefault()
    menu.onscroll=()=>{if(menu===root)closeSub()}
    return menu
  }
  function place(panel,x,y){
    const within=(start,size,screen)=>Math.max(7,Math.min(start,screen-size-7))
    panel.style.left=within(x,panel.offsetWidth,innerWidth)+'px'
    panel.style.top=within(y,panel.offsetHeight,innerHeight)+'px'
  }
  function open(button,point){
    if(!button)return
    const toggle=button===owner&&!point
    close()
    closeMenu()
    if(toggle)return
    const project=button.dataset.act==='projectMore'
    const data=(project?state.projects:state.threads).find(t=>t.id===button.dataset.val)
    if(!data)return
    owner=button
    anchorScroll=owner.closest('.scroll')?.scrollTop
    button.setAttribute('aria-expanded','true')
    root=build(project?projectMenu(data):chatMenu(data),project?'项目选项':'对话选项',project?'project-menu':'chat-menu')
    document.body.appendChild(root)
    const box=owner.getBoundingClientRect()
    const x=point?point.clientX:box.left
    const y=point?point.clientY:box.bottom+4
    place(root,x,y+root.offsetHeight+7>innerHeight&&y>root.offsetHeight+7?(point?y:box.top)-root.offsetHeight-4:y)
    root.tabIndex=-1
    root.focus({preventScroll:true})
  }
  side.addEventListener('contextmenu',e=>{
    const row=e.target.closest('.thread,.workspace')
    if(!row)return
    e.preventDefault()
    open(row.querySelector('.sidebar-more'),e.clientX||e.clientY?e:null)
  })
  document.addEventListener('keydown',e=>{
    if(!root)return
    if(e.key==='Tab'){close(true);return}
    if(e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return
    const active=sub?.contains(document.activeElement)?sub:root
    const buttons=[...active.querySelectorAll('button')]
    const pos=buttons.indexOf(document.activeElement)
    const shortcut=buttons.find(b=>b.getAttribute('aria-keyshortcuts')===e.key.toUpperCase())
    const dest={ArrowDown:(pos+1)%buttons.length,ArrowUp:pos>0?pos-1:buttons.length-1,Home:0,End:buttons.length-1}
    if(Object.hasOwn(dest,e.key)){
      if(active===root)closeSub()
      buttons[dest[e.key]]?.focus()
    }else if(e.key==='Escape'||e.key==='ArrowLeft'){
      if(sub){parent.focus();closeSub()}else close(true)
    }else if(shortcut)shortcut.click()
    else return
    e.preventDefault()
    e.stopImmediatePropagation()
  },true)
  document.addEventListener('pointerdown',e=>{if(root&&!inside(e.target)&&!owner?.contains(e.target))close()},true)
  document.addEventListener('focusin',e=>{if(root&&!inside(e.target)&&!owner?.contains(e.target))close()})
  side.addEventListener('scroll',e=>{
    if(root&&e.target.matches('.scroll')&&e.target.scrollTop!==anchorScroll)close()
  },true)
  window.addEventListener('resize',()=>close())
  window.addEventListener('blur',()=>close())
  return {open,close}
}
