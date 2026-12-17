import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import {BlockList,isIP} from 'node:net'

const maxBytes=2*1024*1024
const denied='只能访问公开的 HTTP 或 HTTPS 网页。'
const special=new BlockList()
for(const range of [
  '0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
  '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/3',
  '2001::/23','2001:db8::/32','2002::/16','3fff::/20'
]){
  const [ip,prefix]=range.split('/')
  special.addSubnet(ip,Number(prefix),isIP(ip)===6?'ipv6':'ipv4')
}
special.addAddress('168.63.129.16') // Azure host services
const globalV6=new BlockList()
globalV6.addSubnet('2000::',3,'ipv6')

function isPublic({address,family}){
  if(!address||address.includes('%')||isIP(address)!==family)return false
  // Accept only global unicast IPv6, excluding transition mechanisms and
  // special-use ranges. In particular, do not accept IPv4-mapped literals.
  return family===4?!special.check(address)
    :family===6&&globalV6.check(address,'ipv6')&&!special.check(address,'ipv6')
}
function parseUrl(value,base){
  if(typeof value!=='string'||!value.trim()||value.length>4096||/[\x00-\x1f\\]/.test(value))throw Error(denied)
  const url=URL.parse(value,base)
  if(!url||!['https:','http:'].includes(url.protocol)||url.port||url.username||url.password)throw Error(denied)
  url.hash=''
  return url
}
async function destination(url,signal){
  const host=url.hostname.replace(/^\[|\]$/g,'').replace(/\.$/,'')
  const family=isIP(host)
  if(!family&&(!host.includes('.')||/(^|\.)(localhost|local|internal|lan|home\.arpa)$/i.test(host)))throw Error(denied)
  const records=family?[{address:host,family}]:await new Promise((resolve,reject)=>{
    const cancel=()=>reject(signal.reason)
    signal.addEventListener('abort',cancel,{once:true})
    dns.lookup(host,{all:true},(error,addresses)=>{
      signal.removeEventListener('abort',cancel)
      if(error)reject(Error('未能解析网页地址。'))
      else resolve(addresses)
    })
  })
  if(!records?.length||!records.every(isPublic))throw Error(denied)
  return records.find(item=>item.family===4)||records[0]
}
async function request(url,signal){
  const {address,family}=await destination(url,signal)
  signal.throwIfAborted()
  // Keep the original hostname for Host, SNI and certificate verification.
  // Use a fresh connection and only the checked address for this hop.
  const client=url.protocol==='https:'?https:http
  return new Promise((resolve,reject)=>{
    const req=client.request(url,{
      signal,agent:false,family,autoSelectFamily:false,
      lookup:(_host,_options,done)=>done(null,address,family),
      headers:{accept:'text/html, application/xhtml+xml, text/plain, text/markdown','accept-encoding':'identity','accept-language':'zh-CN,zh;q=0.9,en;q=0.7'}
    },resolve)
    req.once('error',()=>reject(Error('连接网页失败。')))
    req.end()
  })
}

const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',hellip:'…',copy:'©'}
function decode(text){
  return text.replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi,(literal,id)=>{
    if(id[0]!=='#')return entities[id.toLowerCase()]??literal
    const n=id[1].toLowerCase()==='x'?parseInt(id.slice(2),16):Number(id.slice(1))
    return n>0&&n<=0x10ffff&&(n<0xd800||n>0xdfff)?String.fromCodePoint(n):' '
  })
}
const shorten=(text,limit)=>text.replace(/\s+/g,' ').trim().slice(0,limit).replace(/[\uD800-\uDBFF]$/,'')
function article(html){
  // Extract text only. Never render the markup or fetch embedded resources.
  let body='',title='',description='',main='',head=false,inTitle=false,mainDepth=0,start=0
  function add(value){
    if(inTitle)title+=value
    else if(!head){
      body+=value
      if(mainDepth)main+=value
    }
  }
  const tags=/<!--[\s\S]*?(?:-->|$)|<![^<>]*>|<(\/?)([a-z][\w:-]*)(?=[\s/>])/gi
  let match
  while((match=tags.exec(html))){
    add(html.slice(start,match.index))
    start=tags.lastIndex
    if(!match[2])continue
    // Scan each attribute once. Angle brackets inside a quoted value do
    // not delimit a tag, and an unterminated tag cannot force rescanning.
    let quote=''
    while(start<html.length){
      const c=html[start++]
      if(quote){if(c===quote)quote=''}
      else if(c==='"'||c==="'")quote=c
      else if(c==='>')break
    }
    tags.lastIndex=start
    const tag=match[2].toLowerCase(),closing=!!match[1]
    if(!closing&&/^(script|style|noscript|template|svg|nav|footer|aside|iframe)$/.test(tag)){
      if(tag==='svg'&&html[start-2]==='/')continue
      const end=new RegExp('</'+tag+'\\s*>','gi')
      end.lastIndex=start
      start=tags.lastIndex=end.test(html)?end.lastIndex:html.length
    }else if(tag==='head'||tag==='body')head=tag==='head'&&!closing
    else if(tag==='title')inTitle=!closing
    else if(tag==='meta'&&!description){
      const attrs={}
      const fragment=html.slice(match.index,Math.min(start,match.index+4096))
      for(const m of fragment.matchAll(/\s(name|property|content)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)){
        attrs[m[1].toLowerCase()]=m[2]??m[3]??m[4]
      }
      if(/^(og:)?description$/i.test(attrs.name||attrs.property))description=attrs.content||''
    }else{
      if(tag==='article'||tag==='main')mainDepth=Math.max(0,mainDepth+(closing?-1:1))
      if(/^(p|div|br|tr|td|th|li|ul|ol|h[1-6]|section|article|main|pre|hr)$/.test(tag))add(' ')
    }
  }
  add(html.slice(start))
  return {title:decode(title),description:decode(description),text:decode(main.trim()||body)}
}

async function readBody(res,url){
  const type=res.headers['content-type']||''
  const mime=type.split(';')[0].trim().toLowerCase()
  const html=mime==='text/html'||mime==='application/xhtml+xml'
  if(!html&&!['text/plain','text/markdown'].includes(mime))throw Error('只支持文本和 HTML 网页。')
  if((res.headers['content-encoding']||'identity').toLowerCase()!=='identity')throw Error('网页使用了不支持的压缩格式。')
  const chunks=[]
  let size=0
  if(Number(res.headers['content-length'])>maxBytes)throw Error('网页过大，无法读取。')
  for await(const chunk of res){
    size+=chunk.length
    if(size>maxBytes)throw Error('网页过大，无法读取。')
    chunks.push(chunk)
  }
  const data=Buffer.concat(chunks,size)
  const charset=type.match(/charset\s*=\s*["']?([\w.-]+)/i)?.[1]||
    (html&&data.toString('latin1',0,1024).match(/<meta\s[^<>]*?charset\s*=\s*["']?([\w.-]+)/i)?.[1])||'utf-8'
  let raw
  try{raw=new TextDecoder(charset).decode(data)}catch{throw Error('不支持该网页的字符编码。')}
  if(raw.includes('\x00'))throw Error('网页含有非文本数据。')
  const page=html?article(raw):{title:'',description:'',text:raw}
  const text=shorten(page.text,3000)
  if(!text)throw Error('未找到可读的网页正文。')
  return {url:url.href,title:shorten(page.title,160)||url.hostname,description:shorten(page.description||text,320),text}
}

export async function readPublicPage(value,signal){
  const timeout=AbortSignal.timeout(12000)
  const stop=signal?AbortSignal.any([signal,timeout]):timeout
  try{
    let url=parseUrl(value)
    for(let hop=0;hop<=4;hop++){
      stop.throwIfAborted()
      const res=await request(url,stop)
      try{
        if([301,302,303,307,308].includes(res.statusCode)){
          url=parseUrl(res.headers.location,url)
          continue
        }
        if(res.statusCode!==200)throw Error('无法读取网页，HTTP '+res.statusCode)
        const result=await readBody(res,url)
        stop.throwIfAborted()
        return result
      }finally{res.destroy()}
    }
    throw Error('网页重定向次数过多。')
  }catch(error){
    signal?.throwIfAborted()
    if(timeout.aborted)throw Error('读取网页超时。')
    throw error
  }
}
