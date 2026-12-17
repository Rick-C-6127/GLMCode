import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {tokens} from '../lib/context.mjs'

// Use real read-only project tools with a disposable project registry.
// Never import store.mjs from the installed application.
async function fixture(t){
  const root=await realpath(tmpdir())
  const dir=await mkdtemp(path.join(root,'glm-side-read-'))
  t.after(async()=>{
    const actual=await realpath(dir)
    assert.equal(path.dirname(actual),root)
    assert.match(path.basename(actual),/^glm-side-read-[\w-]+$/)
    await rm(actual,{recursive:true,force:true,maxRetries:4})
  })
  for(const name of ['side-reader','agent-tools','project-tools','tool-reply','workspace','context','syntax-check'])
    await cp(path.resolve(import.meta.dirname,'../lib',name+'.mjs'),path.join(dir,name+'.mjs'))
  const workspace=path.join(dir,'workspace')
  await mkdir(path.join(workspace,'src'),{recursive:true})
  await writeFile(path.join(dir,'store.mjs'),"export function project(id){if(id!=='main')throw Error('未知项目');return {path:"+JSON.stringify(workspace)+"}}")
  await writeFile(path.join(workspace,'README.md'),'用 npm test 启动测试。')
  await writeFile(path.join(workspace,'src','main.mjs'),'export const greeting="hello world"\n')
  await writeFile(path.join(workspace,'.env'),'NEVER_READ_SECRET')
  await writeFile(path.join(dir,'outside.txt'),'NEVER_READ_OUTSIDE')
  const {runSideReader}=await import(pathToFileURL(path.join(dir,'side-reader.mjs')).href)
  const run=async(question,answers,{parent={},input={},...overrides}={})=>{
    const deltas=[],steps=[],calls=[],usage=[]
    const text=await runSideReader({
      parent:{mode:'code',permission:'read',project:'main',...parent},question,
      input:{signal:AbortSignal.timeout(10_000),maxTokens:768,onTokenUsage:n=>usage.push(n),
        onDelta:d=>deltas.push(d),messages:[{role:'system',content:'系统要求'},{role:'user',content:question}],...input},
      onStep:step=>steps.push(step),
      infer:async req=>{
        calls.push(req.messages)
        assert.ok(req.maxTokens+req.messages.reduce((n,m)=>n+tokens(m.content)+16,0)<=4096)
        assert.ok(answers.length,'出现多余推理')
        const output=answers.shift()
        const result=typeof output==='string'?output:JSON.stringify(output)
        req.onDelta(result.slice(0,2))
        req.onDelta(result.slice(2))
        req.onTokenUsage(31)
        return result
      },...overrides})
    assert.equal(deltas.join(''),text)
    return {text,steps,calls,usage}
  }
  return {run,workspace}
}

test('侧聊直接读取文件、目录和语法，已授权的主对话始终以只读方式调用',async t=>{
  const {run}=await fixture(t)
  for(const permission of ['read','ask','auto','write']){
    const a=await run('请读取 README.md，如何测试？',['运行 npm test。'],{parent:{permission}})
    assert.deepEqual(a.steps,[{name:'已读取',text:'README.md'}])
    assert.match(a.calls[0].at(-1).content,/用 npm test 启动测试/)
    assert.deepEqual(a.usage,[31])
  }
  const dir=await run('工作区根目录有哪些文件？',['有 README 和 src。'])
  assert.match(dir.calls[0].at(-1).content,/README.md[\s\S]*src\//)
  assert.doesNotMatch(dir.calls[0].at(-1).content,/\.env/)
  const syntax=await run('检查 src/main.mjs 的语法。',['检查通过。'])
  assert.match(syntax.calls[0].at(-1).content,/语法检查通过/)
  const listed=await run('请列出工作区所有文件。',['包含 src/main.mjs。'])
  assert.equal(listed.steps[0].name,'已查找')
  assert.match(listed.calls[0].at(-1).content,/src\/main.mjs/)
})

test('中文路径和带空格引号路径完整传给工具',async t=>{
  const {run,workspace}=await fixture(t)
  for(const name of ['说明.md','my notes.md']){
    await writeFile(path.join(workspace,name),'测试说明')
    const q='请读取'+(name.includes(' ')?'"'+name+'"':name)
    const a=await run(q,['已读取。'])
    assert.deepEqual(a.steps,[{name:'已读取',text:name}])
    assert.match(a.calls[0].at(-1).content,/测试说明/)
  }
})

test('侧聊按模型请求连续查找、搜索、读文件，显示操作与答复，隐藏 JSON',async t=>{
  const {run}=await fixture(t)
  const a=await run('在项目里找一下 greeting 的定义，再解释它。',[
    {tool:'glob',pattern:'**/*.mjs'},
    '```json\n{"tool":"grep","pattern":"greeting","include":"*.mjs"}\n```',
    {filePath:'src/main.mjs',tool:'read',offset:1,limit:1},
    'greeting 的内容是 hello world。'
  ])
  assert.deepEqual(a.steps.map(s=>s.name),['已查找','已搜索','已读取'])
  assert.match(a.calls[1].at(-1).content,/src\/main.mjs/)
  assert.match(a.calls[2].at(-1).content,/src\/main.mjs:1:/)
  assert.match(a.calls[3].at(-1).content,/hello world/)
  assert.deepEqual(a.usage,[31,31,31,31])
  assert.equal(a.text,'greeting 的内容是 hello world。')
})

test('无项目、临时对话和权限关闭时不读取，普通问题和示例仍保留原有流式回答',async t=>{
  const {run}=await fixture(t)
  for(const parent of [{mode:'chat'},{permission:'off'},{temporary:true},{project:''},{permission:'unknown'}]){
    const a=await run('读取 README.md',[],{parent})
    assert.equal(a.steps.length+a.calls.length,0)
    assert.match(a.text,/只读权限/)
  }
  for(const q of ['你好','请举例说明工具调用格式','请不要访问工作区，谈谈如何学习编程']){
    const messages=[{role:'system',content:'系统'}, {role:'user',content:'主对话提到读取 README.md\n'+q}]
    const a=await run(q,['收到'],{parent:{project:'unknown'},input:{messages}})
    assert.equal(a.calls[0],messages)
    assert.deepEqual(a.steps,[])
  }
})

test('侧聊拒绝越界、敏感文件、写入或命令，重复或损坏的请求不会泄露给用户',async t=>{
  const {run,workspace}=await fixture(t)
  for(const file of ['.env','../outside.txt']){
    const result=await run('请读取 '+file,['当前路径不可读。'])
    assert.equal(result.steps[0].name,'读取失败')
    assert.doesNotMatch(JSON.stringify(result),/NEVER_READ/)
  }
  for(const tool of ['command','write','edit','delegate','web_search']){
    const a=await run('请检查项目中有哪些入口。',[{tool,file:'README.md',content:'X'}],{parent:{permission:'write'}})
    assert.match(a.text,/只能读取/)
    assert.deepEqual(a.steps,[])
  }
  assert.equal(await readFile(path.join(workspace,'README.md'),'utf8'),'用 npm test 启动测试。')
  const repeat={tool:'read',path:'README.md'}
  const loop=await run('请读取 README.md',[repeat,repeat])
  assert.equal(loop.steps.length,1)
  assert.doesNotMatch(loop.text,/tool/)
  const bad=await run('检查项目代码。',['{"tool":"read"','无法确定文件名。'])
  assert.equal(bad.text,'无法确定文件名。')
  assert.deepEqual(bad.steps,[])
})

test('委派不依赖查阅关键词，模型可按任务选择只读工具，明确禁止读取时仍不调用',async t=>{
  const {run}=await fixture(t)
  const result=await run('核对第一章',[{tool:'read',file:'README.md'},'已核对。'],{delegated:true})
  assert.equal(result.text,'已核对。')
  assert.equal(result.steps[0].text,'README.md')
  assert.match(result.calls[1].at(-1).content,/npm test/)
  const ordinary=await run('不要读取文件，核对第一章',['仅依据现有资料。'],{delegated:true})
  assert.deepEqual(ordinary.steps,[])
  assert.doesNotMatch(ordinary.calls[0][0].content,/glob/)
})

test('长资料保留系统提示和当前问题，终止信号中止后续推理',async t=>{
  const {run,workspace}=await fixture(t)
  await writeFile(path.join(workspace,'large.txt'),'文件片段'.repeat(1300))
  const q='读取 large.txt，'+ '请检查内容。'.repeat(245)
  const messages=[{role:'system',content:'系统要求'}, {role:'user',content:'主对话'.repeat(300)+q}]
  const a=await run(q,['已读取。'],{input:{messages}})
  assert.ok(a.calls[0].at(-1).content.endsWith(q))
  assert.match(a.calls[0].at(-1).content,/文件片段/)
  assert.match(a.calls[0][0].content,/系统要求/)
  const ac=new AbortController()
  await assert.rejects(run('读取 README.md',[],{input:{signal:ac.signal},onStep:()=>ac.abort()}),{name:'AbortError'})
})

test('委派审计不预读排除项，默认跳过 Python 缓存和环境，显式指定的范围仍可查阅',async t=>{
  const {run,workspace}=await fixture(t)
  for(const name of ['.venv','__pycache__','.pytest_cache']){
    await mkdir(path.join(workspace,name))
    await writeFile(path.join(workspace,name,'generated.py'),'greeting="generated"')
  }
  const a=await run('请审计项目，排除 .venv 和缓存，搜索 greeting，不要修改文件。',[
    {tool:'glob',pattern:'**/*'},{tool:'grep',pattern:'greeting'},'找到一处。'
  ],{delegated:true})
  assert.deepEqual(a.steps.map(s=>s.name),['已查找','已搜索'])
  assert.doesNotMatch(JSON.stringify(a.calls),/generated\.py/)
  assert.match(a.calls[2].at(-1).content,/src\/main.mjs:1:/)
  const explicit=await run('请查找工作区 .venv 下的文件。',[
    {tool:'glob',path:'.venv',pattern:'**/*'},'已列出。'
  ])
  assert.match(explicit.calls.at(-1).at(-1).content,/\.venv\/generated\.py/)
})

test('目录与 Markdown 的错误 check 请求改为只读并告知范围，审计不误报语法通过',async t=>{
  const {run}=await fixture(t)
  const a=await run('只读审计项目说明和代码。',[
    {tool:'check',file:'src'},{tool:'check',file:'README.md'},'已阅读说明。'
  ],{delegated:true})
  assert.deepEqual(a.steps.map(s=>s.name),['已读取','已读取'])
  assert.match(a.calls[1].at(-1).content,/改用 read[\s\S]+main\.mjs/)
  assert.match(a.calls[2].at(-1).content,/npm test/)
  const redirected=await run('检查项目。',[{tool:'check',file:'src'},'项目语法检查通过。'],{delegated:true})
  assert.doesNotMatch(redirected.text,/语法检查通过/)
  const error=await run('审计项目文件。',[{tool:'read',file:'missing.md'},'全部通过。'],{delegated:true})
  assert.match(error.steps[0].error,/文件不存在/)
  assert.match(error.text,/未完成.*文件不存在/)
  assert.doesNotMatch(error.text,/全部通过/)
  const empty=await run('请排查所有项目文件。',['未发现异常。'],{delegated:true})
  assert.match(empty.text,/未检查文件内容/)
  const misses=Array.from({length:6},(_,i)=>({tool:'glob',pattern:'absent-'+i+'/*'}))
  const stopped=await run('请排查所有项目文件。',[...misses,misses[0]],{delegated:true})
  assert.match(stopped.text,/连续六次没有新结果/)
  assert.equal(stopped.steps.length,6)
})

test('超过四次的连续分页能完整送达，缺少页面或遇到语法错误不能报通过',async t=>{
  const {run,workspace}=await fixture(t)
  await writeFile(path.join(workspace,'sample.txt'),'hit\n'.repeat(6))
  const query={tool:'grep',pattern:'hit',path:'sample.txt',limit:1}
  const pages=Array.from({length:6},(_,i)=>({...query,offset:i+1}))
  const result=await run('请扫描项目。',[...pages,'已核对六处。'],{delegated:true})
  assert.equal(result.steps.length,6)
  assert.equal(result.text,'已核对六处。')
  assert.match(result.calls.at(-1).at(-1).content,/sample\.txt:6: hit/)
  await writeFile(path.join(workspace,'long.txt'),'item\n'.repeat(35))
  const reads=Array.from({length:35},(_,i)=>({tool:'read',file:'long.txt',offset:i+1,limit:1}))
  const many=await run('审计项目说明。',[...reads,'已逐行核对。'],{delegated:true})
  assert.equal(many.text,'已逐行核对。')
  assert.equal(many.steps.length,35)
  const partial=await run('请扫描项目。',[pages[0],pages.at(-1),'全部通过。'],{delegated:true})
  assert.match(partial.text,/未完成.*offset=2/)
  assert.doesNotMatch(partial.text,/全部通过/)
  await writeFile(path.join(workspace,'bad.json'),'{')
  const syntax=await run('检查 bad.json 的语法。',['检查通过。'])
  assert.match(syntax.steps[0].error,/语法错误/)
  assert.doesNotMatch(syntax.text,/检查通过/)
})

test('子模型只发送当批图像，视觉接口不支持时改用文字，不会循环重试',async t=>{
  const {run}=await fixture(t)
  const pictures=[],accepted=[]
  const createView=async()=>({
    open:async op=>{pictures.push({name:op.file,url:'data:image/png;base64,AA=='});return '已附图'},
    externalImages:()=>pictures.slice(),accept:()=>accepted.push(...pictures.splice(0)),
    fallback:async()=>{pictures.length=0;return '已读取文字'}
  })
  for(const unsupported of [false,true]){
    const sent=[]
    const a=await run('请查看 screen.png',[],{remote:true,createView,visionUnsupported:e=>e.message==='不支持图像',
      infer:async req=>{
        sent.push(req.messages.at(-1))
        if(sent.length===1){
          if(unsupported)throw Error('不支持图像')
          req.onToolCalls([{id:'read1',name:'read',arguments:{path:'README.md'}}])
          return ''
        }
        return '已核对。'
      }})
    assert.equal(a.text,'已核对。')
    assert.equal(sent.length,2)
    assert.equal(sent[0].images[0].name,'screen.png')
    assert.equal(sent[1].images,undefined)
    assert.match(sent[1].content,unsupported?/已读取文字/:/npm test/)
  }
  assert.equal(accepted.length,1)
})

test('不支持声明工具的网关仅降级一次，DSML 工具包通过同一只读校验',async t=>{
  const {run}=await fixture(t)
  let calls=0
  const result=await run('核对项目文件',[],{remote:true,delegated:true,
    infer:async req=>{
      if(!calls++){
        assert.ok(req.tools.length>0)
        throw Object.assign(Error('tools not supported'),{httpStatus:400})
      }
      assert.equal(req.tools,undefined)
      if(calls===2)return '<｜DSML｜calls><｜DSML｜invoke name="read"><｜DSML｜parameter name="file" string="true">README.md</｜DSML｜parameter></｜DSML｜invoke></｜DSML｜calls>'
      assert.match(req.messages.at(-1).content,/npm test/)
      return '核对完成。'
    }})
  assert.equal(result.text,'核对完成。')
  assert.deepEqual(result.steps,[{name:'已读取',text:'README.md'}])
  assert.equal(calls,3)
})

test('凭据排查仅返回匹配位置，不把疑似凭据原文传给子模型',async t=>{
  const {run,workspace}=await fixture(t)
  await writeFile(path.join(workspace,'test.ini'),'password=sample_test_value\n')
  const result=await run('只读排查工作区密码，不输出密钥原文。',[
    {tool:'grep',pattern:'password'},{tool:'read',file:'test.ini'},'test.ini 第 1 行需要核实。'
  ],{delegated:true})
  assert.match(result.calls[1].at(-1).content,/test\.ini:1: \[敏感字段已隐藏\]/)
  assert.doesNotMatch(JSON.stringify(result),/sample_test_value/)
})
