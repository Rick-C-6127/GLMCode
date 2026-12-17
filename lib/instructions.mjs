import {PRESETS} from './presets.mjs'

export function systemInstruction(s){
  return (s.preset==='custom'?s.customPrompt:PRESETS.find(p=>p.id===s.preset)?.prompt)||''
}
