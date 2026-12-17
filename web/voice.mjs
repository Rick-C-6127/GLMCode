let audio,active,api,settings
let speaking,tail
const tailMs=200
const compact=text=>String(text||'').toLowerCase().replace(/[^\p{L}\d]/gu,'')
function beginPlayback(text,reply){
  const item={text:compact(text).slice(0,4000)}
  // A single utterance may span several audio chunks of this same reply.
  // Only the in-flight recognition retains a link to earlier chunks.
  if(reply.last)reply.last.next=item
  reply.last=item
  speaking=item
  return ()=>{
    if(speaking===item)speaking=null
    item.ended=performance.now()
    tail=item
    setTimeout(()=>{if(tail===item)tail=null},tailMs)
  }
}
export const isSpeaking=()=>!!speaking
export function clearVoiceEcho(){tail=null}
// Sample at speech onset, not when the recognizer returns its final text.
// A late result still sees the matching playback. A new greeting after a
// short acoustic tail is independent even if it repeats the reply verbatim.
export function playbackAtOnset(){
  if(tail&&performance.now()-tail.ended<=tailMs&&(!speaking||tail.next===speaking))return tail
  return speaking||null
}
export function isVoiceEcho(text,source=playbackAtOnset()){
  const sample=compact(text)
  if(!sample||!source)return false
  let recent=''
  for(let chunk=source;chunk;chunk=chunk.next)recent+=chunk.text
  if(recent.includes(sample))return true
  if(sample.length<4||sample.length>512)return false
  // Semi-global edit distance permits a short phrase anywhere in a longer reply.
  let prev=new Uint16Array(recent.length+1),next=new Uint16Array(recent.length+1)
  for(let i=1;i<=sample.length;i++){
    next[0]=i
    for(let j=1;j<=recent.length;j++){
      next[j]=Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+Number(sample[i-1]!==recent[j-1]))
    }
    const swap=prev;prev=next;next=swap
  }
  return prev.some(x=>x<=Math.floor(sample.length*.30))
}
export function configureSpeech(request,current){
  api=request
  settings=current
}

export function voiceChunks(text){
  const output=[]
  // Cap syllables as well as letters. Acronyms can expand to several tokens per character.
  const clean=text.replace(/https?:\/\/\S+/gi,' 链接 ').replace(/[\r\n]+/g,'。').replace(/[*#_\x60]/g,'').trim()
  let part='',budget=0
  for(const c of clean){
    part+=c
    budget+=/[a-z\d%]/i.test(c)?2:1
    if(/[。！？.!?；;，,\n]/.test(c)&&budget>=6||budget>=(output.length?42:15)){
      if(/[\p{L}\d]/u.test(part))output.push(part.trim())
      part='';budget=0
    }
  }
  if(/[\p{L}\d]/u.test(part))output.push(part.trim())
  return output
}
export function stopSpeech(){
  active?.abort()
}
function systemRead(text,signal){
  const synth=window.speechSynthesis
  const installed=synth?.getVoices().filter(v=>v.localService)||[]
  const chinese=/[\u3400-\u9fff]/.test(text)
  const voice=installed.find(v=>v.lang.toLowerCase().startsWith(chinese?'zh':'en'))||(!chinese&&installed[0])
  if(!voice)throw Error('请安装对应的系统离线音色，或在语音设置中切换至内置中文音色。')
  return new Promise((resolve,reject)=>{
    const u=new SpeechSynthesisUtterance(text)
    u.voice=voice
    u.lang=voice.lang
    let finish
    const end=()=>{
      u.onstart=u.onend=u.onerror=null
      signal.removeEventListener('abort',cancel)
      finish?.()
      finish=null
    }
    u.onstart=()=>{if(!signal.aborted)finish=beginPlayback(text,{})}
    const cancel=()=>{end();synth.cancel();resolve()}
    signal.addEventListener('abort',cancel,{once:true})
    u.onend=u.onerror=e=>{
      end()
      if(e.error&&!signal.aborted)reject(Error('系统语音朗读失败。'))
      else resolve()
    }
    try{synth.speak(u)}catch(error){end();reject(error)}
  })
}
function decodeChunk(packet,signal){
  // Consume the transient response. No audio URL or replay cache is needed.
  let samples
  try{
    if(signal.aborted||!packet.pcm)return
    const bytes=Uint8Array.from(atob(packet.pcm),x=>x.charCodeAt(0))
    samples=new Int16Array(bytes.buffer)
    const buffer=audio.createBuffer(1,samples.length,packet.rate)
    const channel=buffer.getChannelData(0)
    for(let i=0;i<samples.length;i++)channel[i]=samples[i]/32768
    return buffer
  }finally{
    packet.pcm=''
    samples?.fill(0)
  }
}
function playChunk(packet,signal,text,reply){
  const buffer=decodeChunk(packet,signal)
  if(!buffer)return
  const source=audio.createBufferSource()
  return new Promise((resolve,reject)=>{
    const finish=beginPlayback(text,reply)
    function release(error){
      source.onended=null
      signal.removeEventListener('abort',stop)
      source.disconnect()
      source.buffer=null
      // start() can detach the initial channel view. Get the current view.
      buffer.getChannelData(0).fill(0)
      finish()
      if(error)reject(error)
      else resolve()
    }
    function stop(){
      // Do not wait for an ended event from a suspended audio context.
      source.onended=null
      try{source.stop()}finally{release()}
    }
    try{
      source.buffer=buffer
      source.connect(audio.destination)
      signal.addEventListener('abort',stop,{once:true})
      source.onended=()=>release()
      source.start()
    }catch(error){release(error)}
  })
}
export async function readVoice(text,controller,preferences=settings()){
  const {voice,voiceWeight,voiceBlend}=preferences
  const {signal}=controller
  if(signal.aborted)return
  stopSpeech()
  active=controller
  try{
    if(voice==='system'){
      return await systemRead(text,signal)
    }
    if(!audio||audio.state==='closed')audio=new AudioContext()
    await audio.resume()
    const reply={}
    let playing
    for(const chunk of voiceChunks(text)){
      if(signal.aborted)break
      // At most one prefetched response, always played in sentence order.
      const [,data]=await Promise.all([playing,api('voice',{text:chunk,voice,voiceWeight,voiceBlend},signal)])
      playing=playChunk(data,signal,chunk,reply)
    }
    await playing
  }catch(error){
    if(!signal.aborted){controller.abort();throw error}
  }finally{
    if(active===controller)active=null
  }
}
