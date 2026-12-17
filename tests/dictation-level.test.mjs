import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {existsSync} from 'node:fs'
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import path from 'node:path'

// Never opens a microphone. The Windows synthesizer is only a test fixture.
const desktop=process.env.GLM_ASR_EXE||path.resolve(import.meta.dirname,'../GLMCode.exe')
const options={skip:process.platform!=='win32'||!existsSync(desktop)||!existsSync(path.join(path.dirname(desktop),'models/asr/model.int8.onnx')),timeout:60000}
const rate=16000
async function recognize(t,pcm){
  const dir=await mkdtemp(path.join(tmpdir(),'glm-语音-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=path.join(dir,'sample.wav'),wave=Buffer.alloc(44+pcm.length)
  wave.write('RIFF')
  wave.writeUInt32LE(wave.length-8,4)
  wave.write('WAVEfmt ',8)
  wave.writeUInt32LE(16,16)
  wave.writeUInt16LE(1,20)
  wave.writeUInt16LE(1,22)
  wave.writeUInt32LE(rate,24)
  wave.writeUInt32LE(rate*2,28)
  wave.writeUInt16LE(2,32)
  wave.writeUInt16LE(16,34)
  wave.write('data',36)
  wave.writeUInt32LE(pcm.length,40)
  pcm.copy(wave,44)
  await writeFile(file,wave)
  const {stdout,stderr}=await promisify(execFile)(desktop,['--transcribe-wave',file],
    {windowsHide:true,timeout:25000,encoding:'utf8'})
  assert.doesNotMatch(stderr,/nullptr|Errors in config/)
  assert.match(stdout,/^READY\r?\n/)
  assert.match(stdout,/END\s*$/)
  return stdout
}
test('离线语音波形反映 PCM 音量，静音不发消息，持续纯音不提交任务',options,async t=>{
  const pcm=Buffer.alloc(rate*2*3)
  assert.match(await recognize(t,pcm),/^READY\r?\nLEVEL 0\r?\nEND\s*$/)
  const count=pcm.length/2
  for(let i=0;i<count;i++)pcm.writeInt16LE(Math.round(26000*i/count*Math.sin(2*Math.PI*440*i/rate)),2*i)
  const output=await recognize(t,pcm)
  assert.doesNotMatch(output,/^TEXT /m)
  const samples=[...output.matchAll(/^LEVEL (\d+)\r?$/gm)].map(m=>Number(m[1]))
  assert.ok(samples.every(n=>n>=0&&n<=100))
  assert.ok(new Set(samples.filter(Boolean)).size>=2,samples.join(','))
})

test('普通话短句有临时预览，停顿后只提交一次，立即停止仍保留尾字',options,async t=>{
  const dir=await mkdtemp(path.join(tmpdir(),'glm-phrases-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const exe=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
  const {stdout}=await promisify(execFile)(exe,['-NoProfile','-NonInteractive','-Command',String.raw`
    $ErrorActionPreference='Stop'
    Add-Type -AssemblyName System.Speech
    $s=[System.Speech.Synthesis.SpeechSynthesizer]::new()
    try{
      $v=$s.GetInstalledVoices()|Where-Object {$_.Enabled -and $_.VoiceInfo.Culture.Name -eq 'zh-CN'}|Select-Object -First 1
      if(!$v){'skip';exit}
      $s.SelectVoice($v.VoiceInfo.Name)
      $s.Rate=3
      $fmt=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,16,1)
      foreach($word in '你好','鼻头','你好请帮我写代码','停止朗读'){
        $m=[IO.MemoryStream]::new()
        $s.SetOutputToAudioStream($m,$fmt)
        $s.Speak($word)
        $s.SetOutputToNull()
        [IO.File]::WriteAllBytes((Join-Path $env:GLM_SAMPLES ($word+'.pcm')),$m.ToArray())
        $m.Dispose()
      }
    }finally{$s.Dispose()}
  `],{windowsHide:true,timeout:12000,env:{...process.env,GLM_SAMPLES:dir}})
  if(stdout.trim()==='skip')return t.skip('合成测试需要本机中文音色')
  const words=['你好','鼻头','你好请帮我写代码','停止朗读'],buffers=[]
  for(const word of words){
    const bytes=await readFile(path.join(dir,word+'.pcm'))
    let end=bytes.length
    while(end>0&&Math.abs(bytes.readInt16LE(end-2))<150)end-=2
    if(buffers.length)buffers.push(Buffer.alloc(rate*2))
    buffers.push(bytes.subarray(0,end))
  }
  const output=await recognize(t,Buffer.concat(buffers))
  assert.match(output,/^PARTIAL /m)
  assert.equal(output.match(/^SPEECH\r?$/gm)?.length,words.length)
  assert.deepEqual([...output.matchAll(/^TEXT (.+)$/gm)].map(m=>m[1].replace(/[\s\p{P}]/gu,'')),words)
})
