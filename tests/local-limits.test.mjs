import test from 'node:test'
import assert from 'node:assert/strict'
import {buildContext} from '../lib/context.mjs'

test('本地短答案的最大输出可以低于 32，溢出重试也遵守设置',()=>{
  for(const model of ['heretic','luna','local']){
    for(const maxTokens of [1,16,31,32]){
      const t={mode:'chat',model,messages:[{role:'user',content:'选一个字'}]}
      for(const force of [false,'overflow']){
        const result=buildContext(t,{maxTokens,context:4096},'背景材料'.repeat(400),force)
        assert.equal(result.maxTokens,maxTokens)
        assert.equal(result.messages.at(-1).content,'选一个字')
      }
    }
  }
})
