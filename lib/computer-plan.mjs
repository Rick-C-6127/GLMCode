import {streamChat} from './providers.mjs'
import {useApiVision} from './api-vision.mjs'

const builtin=new Set(['local','heretic','luna'])
export function computerCapabilities(model,info,settings={}){
  const remote=!builtin.has(model)
  return {platform:process.platform==='win32',remote,
    vision:remote&&useApiVision(info,settings)}
}

function nativeAction(actions){
  return {name:'computer_action',description:'根据本次观察提出唯一的下一步。使用控件编号，不接收屏幕坐标。有最终结论时使用 done 和 answer。',
    parameters:{type:'object',properties:{
      action:{type:'string',enum:actions},
      control:{type:'integer',minimum:1,description:'本帧 controls 中的编号'},
      text:{type:'string',description:'仅填写时提供完整文本'},
      answer:{type:'string',description:'完成时提供最终回答，指引时解释位置和用途'}
    },required:['action'],additionalProperties:false}}
}
const noNative=error=>[400,422].includes(error.httpStatus)&&/tools?|function.call|工具调用/i.test(error.message)&&
  /unsupported|not supported|does not support|unavailable|unknown (?:parameter|field)|not allowed|不支持/i.test(error.message)

// A planner receives only the selected window and a compact list of actions.
// It never has access to project tools, launch arguments or the desktop handle.
export function computerPlanner({info,settings,localEngine,luna,effort,fast,load,runLuna,charge,status,stream=streamChat}){
  let native=!localEngine
  return async (messages,{signal,actions})=>{
    signal.throwIfAborted()
    if(localEngine&&!luna){
      const engine=await load(signal)
      if(!engine.vision&&messages.some(m=>m.images?.length))throw Error('本机模型不支持图像输入。')
    }
    let calls
    const options={...info,localEngine,messages,signal,context:settings.context,onTokenUsage:charge,
      effort,fast,maxTokens:localEngine?Math.min(settings.maxTokens||2048,2048):settings.apiMaxTokens,
      ...(localEngine?{temperature:.1,topP:.85,repeatPenalty:1.02}:{}),
      retryBusy:!localEngine,onReconnect:(n,max)=>status((localEngine?'':'服务器繁忙，')+'正在重新连接 '+n+'/'+max,'reconnect'),
      onReconnected:()=>status('正在分析窗口','computer')}
    if(luna)return runLuna(options)
    if(native){
      try{
        const result=await stream({...options,tools:[nativeAction(actions)],singleWrite:true,
          onToolCalls:items=>{calls=items}})
        if(!calls)return result
        if(calls.length!==1||calls[0].name!=='computer_action')
          throw Error('每次只能请求一个窗口动作，未执行这批操作。')
        return JSON.stringify(calls[0].arguments)
      }catch(error){
        if(calls||!noNative(error))throw error
        // A text-only gateway can still use the same validated action schema.
        native=false
      }
    }
    return stream(options)
  }
}
