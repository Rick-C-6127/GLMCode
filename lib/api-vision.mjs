// Look at input modalities, never at an image generation/output capability,
// a user-defined nickname, the endpoint's brand or the API protocol alone.
export function imageInput(item){
  const inputs=item?.architecture?.input_modalities??item?.input_modalities??item?.inputModalities??
    item?.supportedInputModalities??item?.capabilities?.input_modalities??item?.modalities?.input
  if(Array.isArray(inputs)&&inputs.length&&inputs.every(x=>typeof x==='string')){
    if(inputs.some(m=>/^image(?:s|\/.*)?$/i.test(m)))return 'image'
    if(inputs.some(m=>/^text$/i.test(m)))return 'text'
  }
  const vision=item?.capabilities?.vision??item?.supports_vision??item?.supportsVision
  return typeof vision==='boolean'?(vision?'image':'text'):''
}
export function useApiVision({provider,model},settings={}){
  if(!model||!provider||provider.id==='local')return false
  const global=settings.apiWorkspaceImages
  const mode=provider.modelVision?.[model]
  if(global===false||global==='local'||mode==='local')return false
  if(global===true||global==='direct'||mode==='direct')return true
  const known=provider.modelInputs?.[model]
  if(known==='image'||known==='text')return known==='image'
  const id=model.toLowerCase().split('/').at(-1).replaceAll('_','-')
  if(/(?:^|[-.])(?:embedding|embed|audio|text-only|tts|image-gen|dall-e|moderation|rerank|transcribe|instruct-text)(?:[.:-]|$)/.test(id))return false
  return /^(?:deepseek-(?:v4(?:[.-]1)?-)?flash|gpt-(?:4o|4\.1|4-turbo|[56])|o[34]|claude-(?:3|opus|sonnet|haiku)|gemini-(?:1\.5|[234])|qwen[0-9.]*-vl|glm-[0-9.]+v|pixtral|llava|kimi-k2\.5)(?:$|[.:-])/.test(id)||
    /(?:^|-)vision(?:$|[-:])/.test(id)
}

// Only explicit image-format rejections justify a text retry. Network,
// authentication, quota and context failures must keep their own handling.
export function visionUnsupported(error){
  if(error?.httpStatus&&![400,415,422].includes(error.httpStatus))return false
  const msg=String(error?.message||'')
  return /(?:image(?:_url)?|input_image|vision|multimodal|图像|图片|视觉|多模态)/i.test(msg)&&
    /not supported|does(?:n't| not) (?:accept|support)|unsupported|only (?:accepts?|supports?) text|not (?:allowed|available|enabled|a vision)|unknown (?:content|type)|invalid (?:content|type)|不支持|仅支持文本|只支持文本|未开启|不可用|无法处理/i.test(msg)
}
