import test from 'node:test'
import assert from 'node:assert/strict'
import {desktopCommand,emptyCommand,initialWindowMode,bindWindow,windowLabel,validFrame} from '../web/computer.mjs'

test('电脑操作保留原入口，同时识别 Freefall 文字和中文语音',()=>{
  for(const phrase of ['/computer 填写','/电脑','@Skydive 只看','@电脑输入文字','/freefall 看窗口','Freefall，指路','帮我操作浏览器','请在记事本中输入文字','帮我查看当前窗口'])
    assert.equal(desktopCommand(phrase),true,phrase)
  for(const phrase of ['/computers','/freefalling','Freefall怎么用','请帮我写个计算器','讲讲电脑操作的历史','实现工作区的截图功能'])
    assert.equal(desktopCommand(phrase),false,phrase)
  assert.ok(emptyCommand(' /Freefall '))
  assert.ok(emptyCommand('@computer'))
  assert.ok(!emptyCommand('/freefall 填写'))
  assert.equal(initialWindowMode('请帮我查看窗口','ask'),'observe')
  assert.equal(initialWindowMode('/freefall 指出菜单','read'),'guide')
  assert.equal(initialWindowMode('预演打开编辑菜单','write'),'preview')
  assert.equal(initialWindowMode('输入新内容','read'),'observe')
  assert.equal(initialWindowMode('输入新内容','write'),'act')
})
const target={id:'abc',title:'测试窗口',remote:true,permission:'ask',options:{model:'profile/alias',mode:'preview',share:true,vision:true}}
const code={mode:'code',model:'profile/alias',permission:'ask',web:true,files:[]}

test('电脑授权按当前模型、权限和数据范围生效，不传送本机窗口标题',()=>{
  const body={...code}
  bindWindow(body,target)
  assert.deepEqual(body,{...code,computerWindow:'abc',computerOptions:target.options,web:false})
  assert.equal(windowLabel(target),'预演 · 测试窗口')
  for(const patch of [{mode:'chat'},{model:'profile/other'},{permission:'write'},{files:[{}]}])
    assert.throws(()=>bindWindow({...code,...patch},target))
  for(const patch of [{share:false},{share:'true'},{mode:'unknown'}])
    assert.throws(()=>bindWindow({...code},{...target,options:{...target.options,...patch}}))
  const local={...code,model:'local'}
  bindWindow(local,{...target,remote:false,options:{model:'local',share:true,mode:'guide'}})
  assert.deepEqual(local.computerOptions,{model:'local',mode:'guide',share:false,vision:false})
})

test('只读窗口可用于查看、指路和预演，禁止代操作',()=>{
  const read={...code,permission:'read'}
  const select=mode=>bindWindow(read,{...target,permission:'read',options:{...target.options,mode}})
  for(const mode of ['observe','guide','preview']){select(mode);assert.equal(read.computerOptions.mode,mode)}
  assert.throws(()=>select('act'))
})

test('窗口预览仅接收内联 JPEG，不向外部地址发请求',()=>{
  const frame={url:'data:image/jpeg;base64,/9j/',width:1280,height:720,step:1}
  assert.ok(validFrame(frame))
  assert.ok(!validFrame({...frame,url:'https://test.invalid/preview.jpg'}))
  assert.ok(!validFrame({...frame,width:-200}))
  assert.ok(!validFrame(null))
})
