import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {checkSyntax,supportsSyntax} from '../lib/syntax-check.mjs'

function passed(result){
  assert.equal(result.tool,'check')
  assert.equal(result.skipped,undefined,result.text)
  assert.equal(result.syntaxError,undefined,result.text)
  assert.match(result.text,/语法检查通过/)
  assert.deepEqual(result.changes,[])
}
function failed(result,line){
  assert.equal(result.syntaxError,true,result.text)
  assert.match(result.text,new RegExp('语法错误，第 '+line+' 行'))
  assert.doesNotMatch(result.text,/检查通过/)
}

test('额外语法检查识别大小写、中文和空格，不处理原有 JS/JSON 或不支持的格式',async()=>{
  for(const name of ['源 代码/脚本.PY','ui.pyw','a.SQL','a.yaml','a.YmL'])assert.ok(supportsSyntax(name))
  for(const name of ['x.mjs','x.json','notes.md','a.py.txt','sql'])assert.ok(!supportsSyntax(name))
  const stop=new AbortController()
  stop.abort(new Error('已取消语法检查'))
  await assert.rejects(checkSyntax('schema.sql','SELECT 1',false,stop.signal),/已取消语法检查/)
  await assert.rejects(checkSyntax('notes.md','x'),/不支持/)
})

test('Python 草稿仅隔离编译，不导入项目、不执行顶层语句，保留错误行',async()=>{
  const marker=path.join(tmpdir(),randomUUID()+'.txt')
  const file='有 空格/测试.PY'
  const src='\uFEFFfrom pathlib import Path\nPath('+JSON.stringify(marker)+').write_text("错误执行")\nimport unknown_project_library\n'
  const result=await checkSyntax(file,src,true)
  passed(result)
  assert.deepEqual(result.files,[file])
  assert.match(result.text,/测试\.PY（草稿）/)
  assert.equal(existsSync(marker),false)
  failed(await checkSyntax(file,'x = 2\r\ndef broken(:\r\n    print(x)'),2)
  failed(await checkSyntax('window.pyw','return 0'),1)
})

test('YAML 仅组装文档节点，不执行标签构造，检查所有文档并报告行列',async()=>{
  passed(await checkSyntax('配置.yaml','\uFEFFname: 中文\nitems: &xs [a, b]\nmore: *xs\n---\nname: !!python/name:does_not_exist.fn'))
  failed(await checkSyntax('配置.yml','a: 1\n---\nb: [a, b}\n'),3)
})

test('多语句 MySQL 和 SQLite 脚本按静态语法解析，无需真实数据库',async()=>{
  const mysql=await checkSyntax('schema.sql',[
    'CREATE TABLE users (id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY, name VARCHAR(80)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;',
    "INSERT INTO users(name) VALUES ('甲;乙');",
    'SELECT u.name FROM users u WHERE u.id = ?;'
  ].join('\n'))
  passed(mysql)
  assert.match(mysql.text,/MySQL.*静态解析 3 条/)
  const sqlite=await checkSyntax('init.sql','PRAGMA foreign_keys = ON;\nCREATE TABLE items(id INTEGER PRIMARY KEY AUTOINCREMENT, info TEXT);')
  passed(sqlite)
  assert.match(sqlite.text,/SQLite.*静态解析 2 条/)
})

test('SQL 缺少字段、语句不完整定位到行，模板和存储程序不会误判通过或阻止写入',async()=>{
  failed(await checkSyntax('q.sql','SELECT 1;\nSELECT FROM users;'),2)
  failed(await checkSyntax('q.sql','SELECT 1;\nSELECT * FRM users;'),2)
  for(const src of ['DELIMITER //\nCREATE PROCEDURE p() BEGIN SELECT 1; END//','SELECT * FROM {{ table_name }}']){
    const skipped=await checkSyntax('q.sql',src)
    assert.equal(skipped.skipped,true)
    assert.equal(skipped.syntaxError,undefined)
    assert.match(skipped.text,/未完成语法检查/)
  }
})
