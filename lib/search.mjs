function decode(t){
  return t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]+>/g,'').replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&').replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(+n)).trim()
}
export async function search(query,signal){
  const q=query.replace(/^\/search\s+|^(?:请)?(?:联网)?(?:查找|搜索|查询)(?:一下)?[：: ]*/,'').slice(0,180)
  const res=await fetch('https://www.bing.com/search?format=rss&q='+encodeURIComponent(q),{signal:AbortSignal.any([signal,AbortSignal.timeout(14000)]),headers:{'accept-language':'zh-CN,zh;q=0.9'}})
  if(!res.ok)throw Error('联网检索失败 '+res.status)
  const xml=await res.text(), results=[]
  for(const item of xml.matchAll(/<item>([\s\S]+?)<\/item>/gi)){
    const get=k=>decode(item[1].match(new RegExp('<'+k+'>([\\s\\S]*?)</'+k+'>','i'))?.[1]||'')
    const url=get('link')
    if(/^https?:\/\//i.test(url))results.push({title:get('title').slice(0,140),url,description:get('description').slice(0,280)})
    if(results.length===5)break
  }
  if(!results.length)throw Error('没有找到可用的网页结果，请调整关键词重试。')
  return results
}
