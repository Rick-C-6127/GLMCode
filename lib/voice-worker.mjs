import {renderVoice} from './voice.mjs'

// No socket, log file or microphone is opened by this process.
process.once('disconnect',()=>process.exit())
process.on('message',async ({id,input})=>{
  try{
    const result=await renderVoice(input)
    if(process.connected)process.send({id,result})
  }catch(error){
    if(process.connected)process.send({id,error:error.message})
  }
})
