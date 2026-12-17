import test from 'node:test'
import assert from 'node:assert/strict'
import {previewRows} from '../web/progress-preview.mjs'
import {latestFiles} from '../web/change-progress.mjs'

test('明细跟随最新快照，文件同名显示目录，不重复累计，空文件计入文件数',()=>{
  const rows=previewRows(latestFiles([
    {file:'src/a.js',added:1000,removed:0},
    {file:'src\\a.js',added:1,removed:1,applied:true},
    {file:'docs/A.js',added:0,removed:1,applied:true},
    {file:'not-yet.js',added:110,removed:0,needsApproval:true},
    {file:'discard.txt',added:110,removed:0,applied:false},
    {file:'lib/empty.txt',added:0,removed:0,created:true,applied:true}
  ]))
  assert.deepEqual(rows.map(r=>[r.name,r.added,r.removed]),[
    ['src/a.js',1,1],['docs/A.js',0,1],['empty.txt',0,0]
  ])
})
