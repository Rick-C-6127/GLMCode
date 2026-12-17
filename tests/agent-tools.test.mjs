import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apiTools, apiOperations, parseDsml } from '../lib/agent-tools.mjs'

const tools=apiTools({enableFiles:true,permission:'ask',canSearch:true,canOpen:true,capacity:2,imageTool:true,offerDrawing:true})
const call=(name,args)=>({name,arguments:args})
const read=call('read',{file:'private-a.txt'})
const write=call('write',{file:'private-b.txt',content:'private-value'})

test('API 按 OpenCode 约定提交 path，每次写入单独指定路径，不沿用前一文件',()=>{
  const specs=structuredClone(tools)
  for(const name of ['read','edit','write','check']){
    const {properties,required}=specs.find(t=>t.name===name).parameters
    assert.equal(required[0],'path')
    assert.ok(properties.path&&!properties.file)
  }
  assert.deepEqual(specs.find(t=>t.name==='write').parameters.required,['path','content'])
  const create=call('write',{path:'src/a.txt',content:'正文'})
  assert.deepEqual(apiOperations([create],specs),[{tool:'write',file:'src/a.txt',content:'正文'}])
  recoverable([create,call('write',{content:'private-value'})],1,/缺少必填字段 path/)
  recoverable([create,call('write',{path:'  ',content:'private-value'})],1,/path.*空/)
  recoverable([create,call('write',{file:'b',path:'a',content:'private-value'})],1,/path.*重复/)
})

function recoverable(calls,index,pattern){
  const original=structuredClone(calls)
  assert.throws(()=>apiOperations(calls,tools),error=>{
    assert.equal(error.code,'TOOL_ARGUMENTS')
    assert.equal(error.index,index)
    assert.ok(error.message.includes('第 '+(index+1)+' 项 '+calls[index].name))
    assert.match(error.message,pattern)
    assert.match(error.message,/本批未执行/)
    assert.doesNotMatch(error.message,/private-|__proto__|filePath|old_string|replace_all/)
    return true
  })
  assert.deepEqual(calls,original)
}

test('先验证整批，写入或编辑的必填字段缺失、空值或错误类型不会获得默认内容',()=>{
  for(const args of [{file:'private-b.txt'},{file:'private-b.txt',content:null},{file:'private-b.txt',content:false}]){
    recoverable([write,call('write',args),read],1,/content/)
  }
  recoverable([call('edit',{file:'private-a.txt',old_string:'private-value',newString:null})],0,/newString/)
  recoverable([call('edit',{file:'private-a.txt',oldString:'',newString:'private-value'})],0,/oldString/)
  recoverable([call('read',{})],0,/path/)
  recoverable([call('write',null)],0,/path、content/)
})

test('明确的空文本和空白必须原样保留，可选空值省略，旧字段统一为标准名称',()=>{
  const calls=[
    call('write',{filePath:'a.txt',content:''}),
    call('edit',{file_path:'a.txt',old_string:' ',new_string:'',replace_all:'false'}),
    call('read',{path:'a.txt',offset:'1',limit:null}),
    call('grep',{path:'dir',pattern:' ',literal:'true',limit:'100'})
  ]
  assert.deepEqual(apiOperations(calls,tools),[
    {tool:'write',file:'a.txt',content:''},
    {tool:'edit',file:'a.txt',oldString:' ',newString:'',replaceAll:false},
    {tool:'read',file:'a.txt',offset:1},
    {tool:'grep',path:'dir',pattern:' ',literal:true,limit:100}
  ])
})

test('未知参数、保留键和冲突别名只报告允许的标准字段，避免回显参数名或值',()=>{
  recoverable([read,write,call('read',{file:'a', 'private-key':'private-value'})],2,/未知字段.*path、offset、limit/)
  recoverable([call('read',JSON.parse('{"__proto__":{"file":"private-value"}}'))],0,/未知字段.*path/)
  recoverable([call('read',{filePath:'private-a',file:'private-b'})],0,/path.*重复/)
  recoverable([call('edit',{replaceAll:null,replace_all:true})],0,/replaceAll.*重复/)
  recoverable([call('edit',{old_string:'private-a',oldString:'private-b'})],0,/oldString.*重复/)
})

test('工具声明和运行前校验一致，行号从 1 开始，读取范围和布尔值保持严格校验',()=>{
  const {properties}=tools.find(tool=>tool.name==='read').parameters
  assert.equal(properties.offset.minimum,1)
  assert.equal(properties.limit.maximum,2000)
  for(const offset of [0,-1,'0','9007199254740992',true,1.5]){
    recoverable([call('read',{file:'private-a',offset})],0,/offset/)
  }
  recoverable([call('read',{file:'private-a',limit:2001})],0,/limit/)
  recoverable([call('grep',{pattern:'private-value',limit:0})],0,/limit/)
  recoverable([call('grep',{pattern:'private-value',literal:'private-value'})],0,/literal/)
  recoverable([call('generate_image',{prompt:'private-value',aspect:'private-option'})],0,/aspect/)
  recoverable([call('delegate',{delegate:[{name:'private-a'}]})],0,/delegate\.prompt/)
  recoverable([call('delegate',{delegate:[{name:'a',prompt:'b','private-key':'private-value'}]})],0,/delegate\.name/)
})

test('权限、混合工具、替换工具名和请求数量违规不进入参数纠错，即使前面已有参数错误',()=>{
  const broken=call('read',{})
  const open=call('web_open',{url:'https://example.org/'})
  const readonly=apiTools({enableFiles:true,permission:'read'})
  for(const [batch,available] of [
    [[broken,write],readonly],[[broken,call('private-tool',{})],tools],[[broken,open],tools],
    [[open,broken],tools],[[broken,call('read',{tool:'write',file:'a.txt'})],tools],
    [Array(9).fill(broken),tools],[[],tools]
  ]){
    assert.throws(()=>apiOperations(batch,available),error=>{
      assert.notEqual(error.code,'TOOL_ARGUMENTS')
      assert.match(error.message,/权限|类别|项操作/)
      assert.doesNotMatch(error.message,/private-/)
      return true
    })
  }
  assert.equal(apiOperations([open,open],tools).length,2)
})

test('可顺序执行命令与只读检查，整批先校验参数和权限，写入与命令需要拆开重试',()=>{
  const command=call('command',{command:'Get-Location'})
  assert.deepEqual(apiOperations([read,command,command],tools).map(o=>o.tool),['read','command','command'])
  for(const items of [[command,write],[write,command],[call('web_search',{query:'词'}),command]]){
    assert.throws(()=>apiOperations(items,tools),{code:'TOOL_SPLIT'})
  }
  recoverable([command,call('command',{command:'  '})],1,/不能是空/)
  assert.equal(apiOperations([command,call('command',{command:'Get-Date',timeoutMs:300001})],tools)[1].timeoutMs,300000)
  recoverable([command,call('command',{command:'Get-Date',timeoutMs:-1})],1,/最小/)
  assert.throws(()=>apiOperations([command,read],apiTools({enableFiles:true,permission:'read'})),/权限/)
})

test('完整 DSML 请求与原生调用使用同一参数错误，不补写缺失的文件内容',()=>{
  const calls=parseDsml('<｜｜DSML｜｜calls><｜｜DSML｜｜invoke name="write"><｜｜DSML｜｜parameter name="file" string="true">private-a.txt</｜｜DSML｜｜parameter></｜｜DSML｜｜invoke></｜｜DSML｜｜calls>')
  recoverable(calls,0,/缺少必填字段 content/)
})
