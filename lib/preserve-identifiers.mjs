// Restore a quoted identifier only when it appeared verbatim in the source
// and the summary changed nothing except spacing. Do not invent missing facts.
export function preserveIdentifiers(text,source){
  const literals=new Set()
  for(const match of source.matchAll(/["“「`]([^\s"”」`]{2,64})["”」`]/gu)){
    if(/[\d_./-]/.test(match[1]))literals.add(match[1])
    if(literals.size>=64)break
  }
  for(const literal of literals){
    const pattern=Array.from(literal,c=>c.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('[ \\t]*')
    text=text.replace(new RegExp(pattern,'gu'),()=>literal)
  }
  return text
}
