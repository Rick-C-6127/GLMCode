import {test} from 'node:test'
import assert from 'node:assert/strict'
import {nativeThinking} from '../lib/native-thinking.mjs'

const claude=(model,effort='high',fast=false,limit=2048)=>nativeThinking({protocol:'anthropic',model,effort,fast,limit})
const gemini=(model,effort='high',fast=false,limit=2048)=>nativeThinking({protocol:'gemini',model,effort,fast,limit})

test('Claude 只有支持的档位进入请求，按型号使用自适应、关闭或工具之间思考',()=>{
  const model='claude-sonnet-4-6'
  assert.deepEqual(claude(model,'ultra').fields,{output_config:{effort:'max'},thinking:{type:'adaptive'}})
  assert.equal(claude(model,'xhigh').fields.output_config.effort,'high')
  assert.equal(claude(model).omitSampling,true)
  assert.equal(claude(model,'low').fields.thinking.type,'adaptive')
  for(const id of [model,'claude-opus-4-8','claude-sonnet-5','claude-haiku-5-5','claude-opus-5']){
    const quick=claude(id,'ultra',true)
    assert.equal(quick.canDisable,true)
    assert.equal(quick.enabled,false)
    assert.deepEqual(quick.fields,{output_config:{effort:'low'},thinking:{type:'disabled'}})
  }
  assert.equal(claude('claude-sonnet-5-5','xhigh').fields.output_config.effort,'xhigh')
  assert.deepEqual(claude('claude-sonnet-5-5','max',true).fields,{output_config:{effort:'low'},thinking:{type:'between_tools'}})
  for(const id of ['claude-opus-5-5','claude-fable-5-2','claude-mythos-5']){
    const locked=claude(id,'ultra',true)
    assert.equal(locked.canDisable,false)
    assert.equal(locked.enabled,true)
    assert.equal(locked.fields.thinking.type,'adaptive')
    assert.equal(locked.fields.output_config.effort,'low')
    assert.equal(locked.omitSampling,true)
  }
})

test('Claude 旧版显式预算遵守最小值和最大输出，缺省开关不强制打开',()=>{
  const id='claude-haiku-4-5-20251001'
  const normal=claude(id)
  assert.equal(normal.levels.length,6)
  const values=normal.levels.map(level=>claude(id,level).fields.thinking.budget_tokens)
  assert.ok(values.every((b,i)=>b>=1024&&b<2048&&(!i||b>values[i-1])))
  assert.equal(claude(id,'high',true).fields.thinking.type,'disabled')
  assert.equal(claude(id,'high',false,1024).canDisable,false)
  assert.equal(claude(id,'low',false,1025).fields.thinking.budget_tokens,1024)
  assert.deepEqual(nativeThinking({protocol:'anthropic',model:id}).fields,{})
})

test('Gemini 3 和 4 仅发支持的 thinkingLevel，最低思考不等于关闭',()=>{
  const level=(...args)=>gemini(...args).fields.thinkingConfig.thinkingLevel
  assert.equal(level('models/gemini-3.5-flash','max',true),'MINIMAL')
  assert.equal(level('gemini-3.5-flash','medium'),'MEDIUM')
  assert.equal(level('gemini-3-pro-preview','medium'),'HIGH')
  assert.equal(level('gemini-3.1-pro-preview','medium'),'MEDIUM')
  assert.equal(level('gemini-3.8-flash','high',true),'LOW')
  for(const id of ['gemini-4-hydrogen','gemini-4-neon']){
    assert.equal(level(id,'ultra'),'XHIGH')
    assert.equal(level(id,'max',true),'LOW')
    assert.equal(gemini(id).canDisable,false)
    assert.equal(gemini(id).omitSampling,true)
  }
  assert.equal(level('gemini-4-argon','xhigh'),'HIGH')
})

test('Gemini 2.5 Flash 可关闭，Pro 最低 128，未知模型不注入思考参数',()=>{
  const value=(...args)=>gemini(...args).fields.thinkingConfig.thinkingBudget
  for(const id of ['gemini-2.5-flash','gemini-2.5-flash-lite']){
    assert.equal(value(id,'ultra',true),0)
    assert.equal(value(id,'ultra',false,65536),24576)
    assert.equal(gemini(id).canDisable,true)
    const values=gemini(id).levels.map(level=>value(id,level))
    assert.equal(values.length,6)
    assert.ok(values.every((b,i)=>b>0&&b<2048&&(!i||b>values[i-1])))
  }
  assert.equal(value('gemini-2.5-pro','high',true),128)
  assert.equal(value('gemini-2.5-pro','ultra',false,65536),32768)
  assert.equal(gemini('gemini-2.5-pro').canDisable,false)
  assert.equal(gemini('gemini-2.5-flash-lite','low',false,128).enabled,false)
  assert.equal(gemini('gemini-3.1-flash-image'),null)
  assert.equal(claude('my-model'),null)
  assert.equal(nativeThinking({protocol:'chat',model:'claude-sonnet-4-6'}),null)
})
