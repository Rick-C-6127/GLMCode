import test from 'node:test'
import assert from 'node:assert/strict'
import {chatThinking} from '../lib/chat-thinking.mjs'

const run=(vendor,model,effort='low',fast=false,limit=2048)=>
  chatThinking({vendor,model,effort,fast,limit})

test('DeepSeek 低档仍思考，闪电独立关闭，兼容早期没有开关的请求',()=>{
  for(const model of ['deepseek-flash','deepseek-v4-pro','deepseek-v4-flash']){
    const at=(effort,fast=false)=>run('deepseek',model,effort,fast)
    assert.deepEqual(at('low').fields,{thinking:{type:'enabled'},reasoning_effort:'low'})
    assert.equal(at('low').omitSampling,true)
    assert.deepEqual(at('ultra',true).fields,{thinking:{type:'disabled'}})
    assert.equal(at('ultra',true).omitSampling,false)
    assert.equal(at('ultra').fields.reasoning_effort,'max')
    assert.equal(at('medium').fields.reasoning_effort,'high')
    assert.equal(at('xhigh').fields.reasoning_effort,'high')
  }
  assert.deepEqual(['low','medium','high','xhigh'].map(effort=>{
    const {fields}=chatThinking({model:'deepseek-flash',effort})
    return fields.reasoning_effort||fields.thinking.type
  }),['disabled','low','high','max'])
})

test('智谱及 Kimi 按型号分别支持强度或开关，不向强制思考的模型发送关闭指令',()=>{
  for(const model of ['glm-5.4','glm-5.3-flash','glm-5.3-flashx']){
    const p=run('zhipu',model,'ultra',true)
    assert.deepEqual(p.fields,{thinking:{type:'enabled'},reasoning_effort:'low'})
    assert.equal(p.canDisable,false)
    assert.equal(p.enabled,true)
    assert.match(p.detail,/不支持关闭/)
  }
  assert.deepEqual(run('zhipu','glm-5.2','xhigh').fields,{thinking:{type:'enabled'},reasoning_effort:'max'})
  assert.deepEqual(run('zhipu','glm-5.2','xhigh',true).fields,{thinking:{type:'disabled'}})
  for(const [vendor,model] of [['zhipu','glm-4.7'],['moonshot','kimi-k2.5'],['moonshot','kimi-k2.6']]){
    const p=run(vendor,model)
    assert.deepEqual(p.levels,[])
    assert.deepEqual(p.fields,{thinking:{type:'enabled'}})
    assert.deepEqual(run(vendor,model,'max',true).fields,{thinking:{type:'disabled'}})
  }
  const kimi=run('moonshot','kimi-k3.1-pro','max',true)
  assert.deepEqual(kimi.fields,{reasoning_effort:'low'})
  assert.equal(kimi.canDisable,false)
  assert.equal(kimi.omitSampling,true)
})

test('千问与硅基流动可调六档思考预算，关闭后不发送预算',()=>{
  for(const [vendor,model] of [['qwen','qwen-plus'],['qwen','qwen-flash'],['qwen','qwen3.5-plus'],['siliconflow','Qwen/Qwen3-8B']]){
    const levels=run(vendor,model).levels
    assert.equal(levels.length,6)
    for(const limit of [64,2048,65536]){
      let previous=0
      for(const effort of levels){
        const {fields}=run(vendor,model,effort,false,limit)
        assert.equal(fields.enable_thinking,true)
        assert.ok(fields.thinking_budget>=128&&fields.thinking_budget>previous&&fields.thinking_budget<=32768)
        assert.equal(fields.reasoning_effort,undefined)
        previous=fields.thinking_budget
        assert.deepEqual(run(vendor,model,effort,true,limit).fields,{enable_thinking:false})
      }
    }
  }
})

test('按网关区分同名模型，只为已识别型号生成参数，每个可选档位有实际差异',()=>{
  const cloud='deepseek-ai/DeepSeek-V4-Flash'
  assert.deepEqual(run('siliconflow',cloud,'low').fields,{enable_thinking:true,reasoning_effort:'high'})
  assert.deepEqual(run('siliconflow',cloud,'max',true).fields,{enable_thinking:false})
  assert.deepEqual(run('openrouter','deepseek/deepseek-v4-flash','ultra').fields,{reasoning:{effort:'xhigh'}})
  assert.deepEqual(run('openrouter','openai/gpt-5.5','ultra',true).fields,{reasoning:{effort:'none'}})
  assert.deepEqual(run('groq','openai/gpt-oss-120b','ultra',true).fields,{reasoning_effort:'low'})
  assert.deepEqual(run('groq','openai/gpt-oss-20b','ultra').fields,{reasoning_effort:'high'})
  assert.deepEqual(run('ollama','qwen3:8b','ultra',true).fields,{reasoning_effort:'none'})
  assert.deepEqual(run('ollama','gpt-oss:20b','ultra',true).fields,{reasoning_effort:'low'})
  assert.deepEqual(run('qwen','qwen4-max','ultra').fields,{enable_thinking:true,reasoning_effort:'xhigh'})
  assert.deepEqual(run('qwen','qwen3.8-flash','medium').fields,{enable_thinking:true,reasoning_effort:'medium'})
  assert.equal(run('qwen','qwen-plus-2024-11-27'),null)
  assert.equal(run('custom','deepseek-flash','low').fields.reasoning_effort,'low')
  for(const [vendor,model] of [['custom','org/a/deepseek-flash'],['qwen','qwen3-coder-plus'],['qwen','qwen3-32b-instruct'],['openrouter','openrouter/auto'],['custom','unknown'],['local','local-14b']])
    assert.equal(run(vendor,model),null)
  for(const [vendor,model] of [['zhipu','glm-5.4'],['zhipu','glm-5.2'],['moonshot','kimi-k3.1-pro'],['deepseek','deepseek-flash'],['siliconflow',cloud],['groq','openai/gpt-oss-20b'],['openrouter','openai/gpt-5.5']]){
    const {levels}=run(vendor,model)
    assert.equal(new Set(levels.map(level=>JSON.stringify(run(vendor,model,level).fields))).size,levels.length)
  }
})
