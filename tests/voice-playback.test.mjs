import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as turn} from 'node:timers/promises'
import {replyActions} from '../web/reply-actions.mjs'
import {configureSpeech,isSpeaking,isVoiceEcho,playbackAtOnset,readVoice,stopSpeech,voiceChunks} from '../web/voice.mjs'

function install(t,props){
  for(const [key,value] of Object.entries(props)){
    const saved=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>{if(saved)Object.defineProperty(globalThis,key,saved);else delete globalThis[key]})
  }
  t.after(stopSpeech)
}

test('每条新回复只自动读一次，手动可重读，打断即释放已播放和预取的临时音频',async t=>{
  const packets=[],requests=[],sources=[],errors=[]
  class SilentContext{
    async resume(){}
    createBuffer(_,size,rate){
      assert.equal(rate,24000)
      const data=new Float32Array(size)
      return {getChannelData:()=>data}
    }
    createBufferSource(){
      const source={
        connect(){this.connected=true},
        disconnect(){this.connected=false},
        start(){
          this.samples=this.buffer.getChannelData(0)
          assert.ok(this.samples.some(Boolean))
        },
        // A suspended context may not emit an ended event.
        stop(){this.stopped=true}
      }
      sources.push(source)
      return source
    }
  }
  install(t,{AudioContext:SilentContext,window:{},document:{querySelector:()=>null},CSS:{escape:String}})
  const preferences={voice:'zf_002',voiceBlend:'zm_011',voiceWeight:35}
  configureSpeech(async(name,input)=>{
    assert.equal(name,'voice')
    const {text,...mix}=input
    assert.deepEqual(mix,preferences)
    requests.push(text)
    const packet={pcm:Buffer.from([1,2,3,4]).toString('base64'),rate:24000}
    packets.push(packet)
    return packet
  },()=>preferences)
  const replies=replyActions({toast:error=>errors.push(error)})
  const first={id:'a',content:'你好，欢迎来到森林。今天一起去散步吧。'}
  const chunks=voiceChunks(first.content)
  assert.ok(chunks.length>1)
  const old=replies.speak(first)
  await turn()
  replies.speak({...first})
  assert.equal(sources.length,1)
  assert.equal(requests.length,2)
  assert.ok(isSpeaking()&&isVoiceEcho(chunks[0]))
  replies.stop()
  assert.equal(isSpeaking(),false)
  assert.equal(sources[0].stopped,true)
  await old
  assert.equal(sources.length,1)
  assert.ok(packets.every(p=>!p.pcm))
  const second={id:'b',content:'那我们出发吧，今天去看看山间的小溪。'.repeat(25)}
  const reading=replies.speak(second)
  const expected=voiceChunks(second.content)
  let onset
  for(let i=0;i<expected.length;i++){
    await turn()
    if(!i)onset=playbackAtOnset()
    assert.equal(sources.length,i+2)
    sources.at(-1).onended()
  }
  await reading
  assert.ok(isVoiceEcho(expected[0]+expected[1],onset))
  assert.equal(isVoiceEcho('你好，欢迎来到森林。',onset),false)
  assert.equal(requests.slice(2).join(''),second.content)
  await replies.speak({...second})
  assert.equal(requests.length,expected.length+2)
  const replay=replies.speak(second,{closest:()=>null})
  await turn()
  assert.equal(requests.length,expected.length+4)
  stopSpeech()
  await replay
  assert.equal(isSpeaking(),false)
  assert.ok(packets.every(p=>!p.pcm))
  for(const source of sources){
    assert.equal(source.onended,null)
    assert.equal(source.buffer,null)
    assert.equal(source.connected,false)
    assert.ok(source.samples.every(x=>x===0))
  }
  assert.deepEqual(errors,[])
})

test('选用系统离线音色时，取消和播完均解除朗读回调',async t=>{
  const synth={
    getVoices:()=>[{lang:'zh-CN',localService:true}],
    speak(u){this.item=u;u.onstart()},
    cancel(){this.cancelled=true}
  }
  install(t,{window:{speechSynthesis:synth},SpeechSynthesisUtterance:class{}})
  for(const cancel of [false,true]){
    const playing=readVoice('请看这里。',new AbortController(),{voice:'system'})
    assert.equal(isSpeaking(),true)
    if(cancel)stopSpeech()
    else synth.item.onend({})
    await playing
    assert.equal(isSpeaking(),false)
    assert.equal(!!synth.cancelled,cancel)
    for(const name of ['onstart','onend','onerror'])assert.equal(synth.item[name],null)
  }
})
