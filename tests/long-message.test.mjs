import test from 'node:test'
import assert from 'node:assert/strict'
import {createMessageFolds,previewText} from '../web/long-message.mjs'

test('Long user previews stay bounded and do not split supplementary characters',()=>{
  assert.equal(previewText('你好'),'你好')
  const text='文'.repeat(4095)+'🌞'+'本'.repeat(500000)
  assert.equal(previewText(text),'文'.repeat(4095)+'…')
})

test('Collapsing, expanding and re-rendering retain the full message separately from its preview',()=>{
  const log={scrollTop:24,querySelectorAll:()=>[]}
  const folds=createMessageFolds({log,esc:s=>s.replaceAll('<','&lt;'),chevron:''})
  const m=Object.freeze({id:'one',content:'<img>'+'任务'.repeat(100000)+'末尾'})
  const text={classList:{toggle(){}}}
  const button={previousElementSibling:text,firstChild:{},getBoundingClientRect:()=>({top:40}),setAttribute(){}}
  const preview=folds.bubble(m)
  assert.match(preview,/显示更多/)
  assert.doesNotMatch(preview,/<img>|末尾/)
  folds.toggle(button,m)
  assert.equal(text.textContent,m.content)
  assert.match(folds.bubble(m),/末尾.*收起/)
  assert.doesNotMatch(folds.bubble({...m,id:'two'}),/末尾|收起/)
  folds.toggle(button,m)
  assert.equal(text.textContent,previewText(m.content))
  assert.equal(folds.bubble(m),preview)
})

test('Message folding follows rendered line height as the available width changes',()=>{
  const text={clientHeight:360,scrollHeight:480}
  const button={hidden:true,previousElementSibling:text}
  const folds=createMessageFolds({log:{querySelectorAll:()=>[button]}})
  folds.measure()
  assert.equal(button.hidden,false)
  text.scrollHeight=360
  folds.measure()
  assert.equal(button.hidden,true)
})
