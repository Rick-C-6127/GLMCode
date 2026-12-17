import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,realpath,rm,mkdir,writeFile,readFile,symlink,link} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {projectToolsPrompt,runProjectTool} from '../lib/project-tools.mjs'

async function workspace(t){
  const dir=await mkdtemp(path.join(await realpath(tmpdir()),'glm-compat-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const root=path.join(dir,'workspace')
  const run=(call,options={})=>runProjectTool(root,'write',call,options)
  await mkdir(path.join(root,'src'),{recursive:true})
  await writeFile(path.join(root,'src','module.js'),'export const value = 1\n')
  return {root,dir,run}
}

test('相对路径与 filePath 共用规范的草稿路径，不会将 ./ 当作目标目录',async t=>{
  const {root,run}=await workspace(t)
  const first=await run({tool:'write',filePath:'.\\src\\./module.js',content:'export const value = 2\n'})
  assert.equal(first.changes[0].file,'src/module.js')
  const second=await run({tool:'edit',file_path:'././src/module.js',oldString:'= 2',newString:'= 3'},first)
  assert.equal(second.changes[0].revision,first.changes[0].revision)
  const read=await run({tool:'read',file:'src/./module.js'},second)
  assert.match(read.text,/value = 3/)
  assert.equal(await readFile(path.join(root,'src','module.js'),'utf8'),'export const value = 1\n')
  assert.deepEqual((await run({tool:'glob',path:'./',pattern:'./src/*.js'})).files,['src/module.js'])
  assert.deepEqual((await run({tool:'grep',path:'./src/',pattern:'value = 3'},second)).files,['src/module.js'])
  await assert.rejects(run({tool:'write',filePath:'a.txt',file:'b.txt',content:'x'}),/一次/)
  for(const file of ['./../outside','./src/../file','./C:/outside','.//outside','./.env','./src/./.git/config'])
    await assert.rejects(run({tool:'write',file,content:'x'}))
})

test('read 可分页列目录与尚未落盘的草稿，屏蔽链接和受保护目录',async t=>{
  const {dir,root,run}=await workspace(t)
  await mkdir(path.join(root,'.git'))
  await writeFile(path.join(root,'.env'),'secret')
  const hidden=path.join(dir,'private.txt')
  await writeFile(hidden,'hidden')
  await link(hidden,path.join(root,'linked.txt'))
  await symlink(dir,path.join(root,'outside'),'junction')
  const proposal=await run({tool:'write',file:'./new/nested/item.txt',content:'hello'})
  const list=await runProjectTool(root,'read',{tool:'read',filePath:'.'},proposal)
  assert.deepEqual(list.files,[])
  assert.match(list.text,/共 2 项\n1: new\/\n2: src\//)
  assert.doesNotMatch(list.text,/\.git|\.env|linked|outside/)
  const next=await run({tool:'read',filePath:'./',limit:1},proposal)
  assert.match(next.text,/下一页从第 2/)
  for(const file of ['src','./src/','src/.']){
    const children=await run({tool:'read',file})
    assert.match(children.text,/module\.js/)
  }
  assert.match((await run({tool:'read',file:'new/nested'},proposal)).text,/item\.txt（草稿）/)
  for(const file of ['./.git/','outside','outside/','./../','missing/'])
    await assert.rejects(run({tool:'read',file}))
})

test('新建文件语法出错后可重新读取并修正，修正前不落盘，不恢复其它错误草稿',async t=>{
  const {run,root}=await workspace(t)
  const file='test.json'
  const bad=await run({tool:'write',file,content:'{"value":}'})
  const checked=await run({tool:'check',file},bad)
  assert.equal(checked.syntaxError,true)
  const draft=bad.changes[0]
  draft.error=checked.text
  await assert.rejects(run({tool:'read',file},bad),/不存在/)
  draft.syntaxError=true
  assert.match((await run({tool:'read',file},bad)).text,/草稿.*\n1: \{"value":\}/)
  assert.deepEqual((await run({tool:'grep',pattern:'value',include:'*.json'},bad)).files,[file])
  const corrected=await run({tool:'edit',file:'./'+file,oldString:':}',newString:':42}'},bad)
  assert.deepEqual(corrected.changes,[{file,revision:null,content:'{"value":42}'}])
  assert.match((await run({tool:'check',file},corrected)).text,/通过/)
  assert.equal((await run({tool:'check',file},corrected)).syntaxError,undefined)
  await assert.rejects(readFile(path.join(root,file)),{code:'ENOENT'})
  await writeFile(path.join(root,file),'{"new":true}')
  await assert.rejects(run({tool:'read',file},bad),/变化/)
  await assert.rejects(run({tool:'edit',file,oldString:':}',newString:':1}'},bad),/变化/)
})

test('完全访问的工具结果解释自动写入时机，询问模式不会误报自动写入',async t=>{
  const {root}=await workspace(t)
  const call={tool:'write',file:'answer.md',content:'hello'}
  assert.match(projectToolsPrompt('write'),/完全访问.*自动写入/)
  assert.match((await runProjectTool(root,'write',call)).text,/完全访问.*自动写入.*无需用户批准/)
  for(const level of ['ask','auto']){
    assert.doesNotMatch(projectToolsPrompt(level),/完全访问/)
    assert.match((await runProjectTool(root,level,call)).text,/尚未写入/)
  }
  await assert.rejects(readFile(path.join(root,call.file)),{code:'ENOENT'})
})
