import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {Readable} from 'node:stream'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import {readPublicPage} from '../lib/web-page.mjs'

const publicIP={address:'93.184.216.34',family:4}
const publicV6={address:'2606:4700:4700::1111',family:6}
const privateIP={address:'192.168.1.1',family:4}
const forbidden=/只能访问公开/
const redirect=location=>({status:302,headers:{location,'set-cookie':'session=not-for-next-hop'}})

// Replace both transports and DNS. An unexpected request cannot reach a socket.
function setup(t,records=()=>[publicIP]){
  const requests=[],lookups=[],pages=[]
  t.mock.method(dns,'lookup',(host,options,done)=>{
    lookups.push(host)
    assert.equal(options.all,true)
    const addresses=records(host)
    if(addresses)queueMicrotask(()=>done(null,addresses))
  })
  for(const transport of [http,https])t.mock.method(transport,'request',(url,options,done)=>{
    requests.push({url,options,transport})
    const req=new EventEmitter()
    req.end=()=>{
      const {status=200,headers={},body='正文'}=pages.shift()||{}
      const res=Readable.from(Array.isArray(body)?body:[Buffer.from(body)])
      res.statusCode=status
      res.headers={'content-type':'text/html',...headers}
      queueMicrotask(()=>done(res))
    }
    return req
  })
  return {requests,lookups,pages}
}

test('每跳校验并固定已验证的目标，不携带认证、来源、Cookie 或片段',async t=>{
  const {requests,lookups,pages}=setup(t,host=>host==='news.example'?[publicIP]:[publicV6])
  pages.push(redirect('/post'),redirect('https://site.example/second#section'),{
    body:'<head><title>甲 &amp; 乙</title><meta content="介绍 &#x4e2d;文" name="description"></head>'+
      '<body>表头<nav>导航</nav><main><h1>标题</h1><!-- 注释 -->'+
      '<script data-note="a < b > c">秘密<!--</script><style>.hidden{}</style><noscript>替代</noscript>'+
      '<article><p>文字<b>加粗</b>&nbsp;A&#38;B</p></article><p>第二段</p></main>页脚</body>'
  })
  const page=await readPublicPage('http://news.example:80/start#first')
  assert.deepEqual(page,{url:'https://site.example/second',title:'甲 & 乙',description:'介绍 中文',text:'标题 文字加粗 A&B 第二段'})
  assert.deepEqual(lookups,['news.example','news.example','site.example'])
  assert.deepEqual(requests.map(r=>r.url.href),['http://news.example/start','http://news.example/post','https://site.example/second'])
  for(const {url,options,transport} of requests){
    const secure=url.protocol==='https:'
    assert.equal(transport,secure?https:http)
    assert.equal(options.agent,false)
    assert.equal(options.autoSelectFamily,false)
    assert.equal(options.auth,undefined)
    assert.doesNotMatch(Object.keys(options.headers).join(' '),/cookie|auth|referer|origin/i)
    const pinned=await new Promise((resolve,reject)=>options.lookup(url.hostname,{},(error,address,family)=>
      error?reject(error):resolve({address,family})))
    assert.deepEqual(pinned,secure?publicV6:publicIP)
  }
  assert.equal(lookups.length,3)
})

test('连接前拒绝非网页协议、内网、映射地址、非常规端口和凭据',async t=>{
  const {lookups,requests}=setup(t)
  for(const value of [
    'file:///C:/Windows/','data:text/plain,hi','ftp://site.example','http://user:pass@site.example/',
    'https://site.example:80','http://site.example:8080/','http://localhost','http://printer.local/',
    'https://server/','http://0.0.0.0','http://0x7f000001','http://2130706433','http://127.1',
    'http://10.2.3.4','https://172.17.0.1','https://100.64.1.1','https://169.254.169.254/',
    'http://192.168.0.1','http://224.0.0.1','http://[::1]','http://[::ffff:127.0.0.1]',
    'http://[fe80::1]','http://[fc00::1]','http://[2002:7f00:1::]','http://[2001:db8::1]'
  ])await assert.rejects(readPublicPage(value),forbidden)
  assert.deepEqual(lookups,[])
  assert.deepEqual(requests,[])
})

test('同名跳转重新解析，混合内网 DNS 答案或跳转指向内网时均拒绝',async t=>{
  let calls=0
  const {requests,pages}=setup(t,host=>host==='mixed.example'?[publicIP,privateIP]:++calls===1?[publicIP]:[privateIP])
  await assert.rejects(readPublicPage('https://mixed.example'),forbidden)
  assert.equal(requests.length,0)
  pages.push(redirect('/again'),redirect('http://127.0.0.1/admin'),redirect('https://user:password@site.example'))
  await assert.rejects(readPublicPage('https://next.example'),forbidden)
  assert.equal(calls,2)
  assert.equal(requests.length,1)
  await assert.rejects(readPublicPage('https://93.184.216.34'),forbidden)
  await assert.rejects(readPublicPage('https://[2606:4700:4700::1111]'),forbidden)
  assert.equal(requests.length,3)
})

test('跳转有上限，无正文、二进制、错误响应和超大网页均不计入已读',async t=>{
  const {requests,pages}=setup(t)
  pages.push(...Array(5).fill(redirect('/loop')))
  await assert.rejects(readPublicPage('https://site.example'),/重定向次数/)
  assert.equal(requests.length,5)
  for(const [page,error] of [
    [{status:403},/403/],
    [{body:'<title>仅标题</title><script>脚本</script>'},/正文/],
    [{body:'正文\x00数据'},/非文本/],
    [{headers:{'content-type':'application/pdf'}},/文本/],
    [{headers:{'content-encoding':'gzip'}},/压缩格式/],
    [{headers:{'content-length':'2100000'}},/过大/],
    [{body:[Buffer.alloc(2*1024*1024),Buffer.from('!')]},/过大/]
  ]){
    pages.push(page)
    await assert.rejects(readPublicPage('https://site.example'),error)
  }
})

test('按网页字符集解码，纯文本不当成 HTML，摘要和正文均限制字数',async t=>{
  const {pages}=setup(t)
  pages.push({body:Buffer.from([0xd6,0xd0,0xce,0xc4]),headers:{'content-type':'text/html; charset=gbk'}},
    {body:'A < B &amp; C '+'🌸'.repeat(2200),headers:{'content-type':'text/plain'}})
  assert.equal((await readPublicPage('https://site.example')).text,'中文')
  const page=await readPublicPage('https://site.example')
  assert.match(page.text,/^A < B &amp; C /)
  assert.equal(page.title,'site.example')
  assert.ok(page.description.length<=320&&page.text.length<=3000)
  assert.ok(page.text.isWellFormed()&&page.description.isWellFormed())
})

test('取消与整体时限都能结束卡住的 DNS 请求',async t=>{
  const {requests,lookups}=setup(t,()=>null)
  const controller=new AbortController()
  const first=readPublicPage('https://site.example/',controller.signal)
  controller.abort(Error('用户停止'))
  await assert.rejects(first,/用户停止/)
  const timeout=new AbortController()
  t.mock.method(AbortSignal,'timeout',()=>timeout.signal)
  const second=readPublicPage('https://site.example/')
  timeout.abort()
  await assert.rejects(second,/超时/)
  assert.equal(lookups.length,2)
  assert.equal(requests.length,0)
})
