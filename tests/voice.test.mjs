import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {voices,voiceDefaults,voiceSettings,synthesize,blendStyle,phonemes} from '../lib/voice.mjs'
import {voiceChunks} from '../web/voice.mjs'
import {voiceInstruction} from '../web/voice-control.mjs'

test('voice selection is allowlisted and validates the mix before model access',async()=>{
  assert.equal(Object.keys(voices).length,8)
  assert.deepEqual(voiceSettings({}),voiceDefaults)
  const base=voiceSettings({voice:'zm_009',voiceBlend:'zf_002',voiceWeight:50})
  assert.deepEqual(voiceSettings({voiceWeight:0},base),{...base,voiceWeight:0})
  for(const voice of ['../file','constructor','__proto__',[],1,null]){
    await assert.rejects(synthesize({voice,text:'测试'}),/音色/)
    await assert.rejects(synthesize({voiceBlend:voice,text:'测试'}),/音色/)
  }
  for(const voiceWeight of [-1,101,Infinity,NaN,'30'])assert.throws(()=>voiceSettings({voiceWeight}),/权重/)
  await assert.rejects(synthesize({text:'好'.repeat(121)}),/120/)
  await assert.rejects(synthesize({text:'你好'},AbortSignal.abort()),e=>e.name==='AbortError')
})
test('voice style combines embedding weights before inference',()=>{
  const a=new Float32Array(256).fill(8),b=new Float32Array(256).fill(-4)
  assert.deepEqual(blendStyle(a,b,0),a)
  assert.deepEqual(blendStyle(a,b,100),b)
  assert.deepEqual(blendStyle(a,b,25),new Float32Array(256).fill(5))
})
test('speech chunks stay bounded for documents, numbers and acronyms',()=>{
  for(const text of ['你好，欢迎回来。','一二三四五六七八九','GLMAI123.50%']){
    const parts=voiceChunks(text.repeat(500))
    assert.ok(parts.every(p=>p.length<=44))
    assert.equal(parts.join(''),text.repeat(500))
  }
})
test('实时语音支持直接说话，能停止朗读或任务，不能代替授权',()=>{
  assert.deepEqual(voiceInstruction('执行，点击数字八。'),{kind:'send',command:'点击数字八'})
  assert.deepEqual(voiceInstruction('请 执 行 打开菜单'),{kind:'send',command:'打开菜单'})
  assert.deepEqual(voiceInstruction('停止 操作！'),{kind:'stop'})
  assert.deepEqual(voiceInstruction('停止监听'),{kind:'close'})
  assert.deepEqual(voiceInstruction('拒绝这一步'),{kind:'deny'})
  assert.deepEqual(voiceInstruction('点击确定'),{kind:'send',command:'点击确定'})
  assert.equal(voiceInstruction('停止操作以后怎么办').kind,'send')
  assert.equal(voiceInstruction('停止朗读').kind,'quiet')
  for(const raw of ['允许这一步','同意','执行','执行 /new','/new',''])assert.equal(voiceInstruction(raw),null)
})
test('embedded Mandarin engine produces audible CPU PCM',{skip:!existsSync(new URL('../models/kokoro/model_quantized.onnx',import.meta.url))},async()=>{
  assert.match(phonemes('你好，语音测试。'),/ㄋㄧ2ㄏㄠ3/)
  const {pcm,rate}=await synthesize({voice:'zf_002',voiceBlend:'zm_011',voiceWeight:35,text:'停止操作'})
  const bytes=Buffer.from(pcm,'base64')
  assert.equal(rate,24000)
  assert.ok(bytes.length>rate)
  const samples=new Int16Array(bytes.buffer,bytes.byteOffset,bytes.length/2)
  assert.ok(samples.filter(x=>Math.abs(x)>500).length>rate/20)
})
