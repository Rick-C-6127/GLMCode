import {test} from 'node:test'
import assert from 'node:assert/strict'
import {profileStats,profileFields,usageRecords,mergeUsageCounts} from '../lib/profile.mjs'
import {tokens} from '../lib/context.mjs'
import {heatmap,profileMenu,avatar,activityLevels,activityTooltip} from '../web/profile.mjs'

const now=new Date(2026,11,16,9,35)
const day=n=>new Date(2026,11,n,10).getTime()
const question='私有提问内容'
const answer='私有回复内容'
const chat=(n,extra={})=>[{role:'user',content:question},{role:'assistant',content:answer,time:day(n),duration:4321,...extra}]
const mock=entries=>({threads:()=>entries.map((_,id)=>({id})),thread:id=>entries[id]})

test('个人资料统计按本地时间汇总已保存的对话，排除出错、临时对话和分支副本',()=>{
  const first=chat(11,{effort:'low',tools:[{tool:'read'},{tool:'read'}]})
  const stats=profileStats(mock([
    {messages:[...first,...chat(12,{effort:'high',duration:9000,childTasks:['job']})]},
    {messages:[...first,...chat(13,{image:{kind:'generation'}}),...chat(14,{error:'取消'})]},
    {messages:chat(14),temporary:true},
    {messages:[...chat(15),...chat(16,{effort:'low'})]},
  ]),now)
  assert.equal(stats.turns,5)
  assert.equal(stats.total,(tokens(question)+tokens(answer))*5)
  assert.equal(stats.peak,tokens(question)+tokens(answer))
  assert.equal(stats.longest,9000)
  assert.equal(stats.streak,3)
  assert.equal(stats.active,2)
  assert.deepEqual(stats.efforts,{medium:2,high:1})
  assert.equal(stats.fastTurns,2)
  assert.deepEqual(stats.counts,{'读取文件':2,'子智能体':1,'图像生成':1})
  assert.doesNotMatch(JSON.stringify(stats),/私有/)
})

test('删除对话只保留用量和活动统计，排除临时聊天、失败及空回复',()=>{
  const thread={title:'私有标题',messages:[
    ...chat(15,{id:'私有编号',model:'私有模型',effort:'low',
      tools:[{tool:'read',file:'私有路径'},{tool:'私有工具'}],childTasks:['私有子任务'],
      viewed:[{mode:'vision',file:'私有图像'},{mode:'ocr',text:'私有文字'}],
      sources:['私有网址'],memory:{documents:['私有文档']},image:{kind:'generation',prompt:'私有提示词'}}),
    ...chat(16,{effort:'私有档位',duration:undefined}),
    ...chat(16,{error:'取消'}),...chat(16,{content:''}),...chat(16,{time:undefined})
  ]}
  assert.deepEqual(usageRecords({...thread,temporary:true}),[])
  const saved=JSON.stringify(usageRecords(thread))
  assert.doesNotMatch(saved,/私有/)
  const records=JSON.parse(saved)
  assert.equal(records.length,2)
  assert.equal(records[0].cost,tokens(question)+tokens(answer))
  assert.deepEqual(records[0].counts,{'读取文件':1,'子智能体':1,'查看图像':1,'识别文字':1,'联网搜索':1,'资料库':1,'图像生成':1})
  const db={...mock([]),retainedUsageRecords:()=>records}
  assert.deepEqual(profileStats(db,now),profileStats(mock([thread]),now))
  assert.equal(profileStats(db,new Date(2026,11,17)).active,0)
})

test('先删除原对话或分支，重载后共享轮次只计一次，工具和逐日用量完整保留',()=>{
  const original={messages:[
    ...chat(14,{id:'original',tools:[{tool:'read'},{tool:'read'}],childTasks:['job'],viewed:[{mode:'vision'},{mode:'vision'}]}),
    ...chat(15,{duration:9400,effort:'max'})
  ]}
  const branch={messages:[
    ...chat(14,{id:'branch',viewed:[{mode:'vision'}]}),
    ...chat(16,{fast:true,effort:'high'})
  ]}
  const before=profileStats(mock([branch,original]),now)
  assert.equal(before.turns,3)
  assert.equal(before.active,3)
  assert.deepEqual(before.counts,{'读取文件':2,'子智能体':1,'查看图像':2})
  for(const [first,last] of [[original,branch],[branch,original]]){
    const records=JSON.parse(JSON.stringify(usageRecords(first)))
    assert.deepEqual(profileStats({...mock([last]),retainedUsageRecords:()=>records},now),before)
    const [shared,unique]=usageRecords(last)
    assert.equal(shared.key,records[0].key)
    records[0].counts=mergeUsageCounts(records[0].counts,shared.counts)
    records.push(unique)
    const after=profileStats({...mock([]),retainedUsageRecords:()=>records},now)
    assert.deepEqual(after,before)
    assert.deepEqual(heatmap(after,'sum'),heatmap(before,'sum'))
  }
})

test('旧版快速记录与极高强度迁移后，快速开关独立于所选档位',()=>{
  const entries=[{messages:[
    ...chat(1,{effort:'xhigh'}),...chat(2,{effort:'low'}),...chat(3,{effort:'low',fast:false}),
    ...chat(4,{effort:'xhigh',fast:true}),...chat(5,{effort:'max',fast:false}),
    ...chat(6,{effort:'ultra',fast:true}),...chat(7,{effort:'high',fast:true,error:'取消'})
  ]}]
  const stats=profileStats(mock(entries),now)
  assert.equal(stats.turns,6)
  assert.equal(stats.fastTurns,3)
  assert.deepEqual(stats.efforts,{ultra:2,medium:1,low:1,xhigh:1,max:1})
  assert.equal(entries[0].messages[1].effort,'xhigh')
})

test('Token 热图不展示未来日期，日、周和累计值一致',()=>{
  const stats=profileStats(mock([{messages:chat(15)}]),now)
  assert.equal(stats.active,0)
  const daily=heatmap(stats,'daily')
  const weekly=heatmap(stats,'weekly')
  const sum=heatmap(stats,'sum')
  assert.equal(daily.cells.at(-1).date,'12月16日')
  assert.equal(daily.cells.at(-1).count,0)
  assert.equal(weekly.cells.length,52)
  assert.equal(weekly.cells.at(-1).count,stats.total)
  assert.equal(sum.cells.at(-1).count,stats.total)
  assert.ok(heatmap(profileStats(mock([]),now)).cells.every(c=>c.count===0))
})

test('实测用量覆盖问答估算，分支和删除后不重复累加，未记录的旧消息按原规则估算',()=>{
  const original={messages:chat(16,{tokenUsage:470_000_000,childTasks:['task'],progressNotes:['正在检查'],
    viewed:[{mode:'sent',source:'workspace'},{mode:'sent',source:'upload'}]})}
  const branch={messages:chat(16,{tokenUsage:470_000_000})}
  const stats=profileStats(mock([branch,original]),now)
  assert.equal(stats.total,470_000_000)
  assert.deepEqual(stats.counts,{'查看图像':1,'子智能体':1})
  assert.equal(stats.days[stats.today],stats.total)
  const retainedUsageRecords=()=>usageRecords(original)
  assert.deepEqual(profileStats({...mock([branch]),retainedUsageRecords},now),stats)
  assert.deepEqual(profileStats({...mock([]),retainedUsageRecords},now),stats)
  for(const tokenUsage of [undefined,0,-2,NaN,'1']){
    const fallback=profileStats(mock([{messages:chat(16,{tokenUsage,progressNotes:['正在检查']})}]),now)
    assert.equal(fallback.total,tokens(question)+tokens(answer)+tokens('正在检查'))
  }
})

test('热图使用固定色阶，少量使用保持浅蓝，单日峰值不会影响其他日期',()=>{
  const levels=(counts,mode)=>activityLevels(counts.map(count=>({count})),mode)
  assert.deepEqual(levels([0,23,10_000,70_000]),[0,1,1,1])
  const samples=[11_002_000,110_000_000,470_000_000,1_360_000_000]
  assert.deepEqual(levels(samples),[1,2,3,4])
  assert.deepEqual(levels(samples.slice(0,3)),[1,2,3])
  assert.deepEqual(levels([...samples,40_000_000_000]),[1,2,3,4,4])
  for(const [mode,multiplier] of [['daily',1],['weekly',7],['sum',30]]){
    const unit=100_000_000*multiplier
    assert.deepEqual(levels([0,1,unit-1,unit,3*unit-1,3*unit,10*unit-1,10*unit],mode),[0,1,1,2,2,3,3,4])
  }
  assert.deepEqual(samples.map(n=>activityTooltip('11月24日',n)),
    ['1100.2万','1.1亿','4.7亿','13.6亿'].map(label=>'11月24日\n'+label+' 个 Token'))
})

test('Token 热图跨周、跨年和闰日每天只移出最早一格，原始记录与累计值保留',()=>{
  const today=Date.UTC(2023,11,30)/86400000
  const days=Object.freeze({[today-364]:80,[today-363]:12,[today-6]:3,[today]:4,[today+1]:9})
  let daily=heatmap({today,days}).cells
  let sum=heatmap({today,days},'sum').cells
  assert.equal(daily.length,364)
  assert.equal(daily[0].count,12)
  assert.equal(sum.at(-1).count,99)
  assert.deepEqual(heatmap({today,days},'weekly').cells.at(-1),{date:'12月24日 — 12月30日',count:7})
  for(let offset=1;offset<=62;offset++){
    const stats={today:today+offset,days}
    const next=heatmap(stats),nextSum=heatmap(stats,'sum').cells
    assert.equal(next.cells.length,364)
    assert.deepEqual(next.cells.slice(0,-1),daily.slice(1))
    assert.deepEqual(nextSum.slice(0,-1),sum.slice(1))
    assert.equal(nextSum.at(-1).count,108)
    const weekly=heatmap(stats,'weekly').cells
    assert.equal(weekly.length,52)
    for(const [i,cell] of weekly.entries()){
      assert.equal(cell.count,next.cells.slice(i*7,i*7+7).reduce((n,c)=>n+c.count,0))
    }
    for(const {week,month} of next.months){
      assert.ok(next.cells[week*7+6].date.startsWith(month+'月'))
    }
    daily=next.cells
    sum=nextSum
  }
  assert.equal(daily.at(-2).date,'2月29日')
  assert.equal(daily.at(-1).date,'3月1日')
  assert.equal(days[today-363],12)
})

test('本地午夜跨日时，相邻时刻落在连续的两个格子',()=>{
  const before=new Date(2026,11,31,23,59,59,999)
  const after=new Date(2027,0,1)
  const messages=[before,after].map(time=>({role:'assistant',time:+time,content:answer}))
  const stats=profileStats(mock([{messages}]),after)
  assert.equal(stats.active,2)
  assert.deepEqual(heatmap(stats).cells.slice(-2),[
    {date:'12月31日',count:tokens(answer)},
    {date:'1月1日',count:tokens(answer)}
  ])
})

test('资料字段校验并阻止脚本网址、内嵌凭据、HTML 注入和越权写入',()=>{
  const fields={profileHandle:'小明_01',profileSite:'https://example.com',profileEmail:'person@example.com',profileAge:'18 至 24 岁',profileCompanion:true}
  assert.deepEqual(profileFields({...fields,modelPath:'x'}),fields)
  assert.deepEqual(profileFields({profileSite:'',profileAge:'',profileHandle:'',profileEmail:''}),{profileSite:'',profileAge:'',profileHandle:'',profileEmail:''})
  for(const profileSite of ['javascript:alert(1)','https://user:pass@host','file:///D:/build','data:text/html,bye'])
    assert.throws(()=>profileFields({profileSite}))
  for(const profileHandle of ['<svg>','x'.repeat(33),'\u202e'])assert.throws(()=>profileFields({profileHandle}))
  assert.throws(()=>profileFields({profileEmail:'email'}))
  assert.throws(()=>profileFields({profileAge:'unknown'}))
  assert.doesNotMatch(avatar('data:image/jpeg;base64,"><script>'),/script/)
  const menu=profileMenu({profileName:'<svg>',profileEmail:'name@example.com'},()=>'',s=>s.replaceAll('<','&lt;'))
  assert.doesNotMatch(menu,/<svg>|example.com/)
  assert.match(menu, /&lt;svg>/)
})

test('头像菜单首项显示迷你界面并跟随浮窗状态与 Windows 快捷键',()=>{
  const menu=open=>profileMenu({},()=>'',String,open)
  assert.match(menu(false),/<hr><button [^>]*data-act="toggleMini"[^>]*>.*?显示迷你界面<span>Alt\+Win\+P<\/span>/)
  assert.ok(menu(false).indexOf('显示迷你界面')<menu(false).indexOf('个性化'))
  try{
    globalThis.glmMiniShortcut='Ctrl+Alt+P'
    assert.match(menu(true),/隐藏迷你界面<span>Ctrl\+Alt\+P<\/span>/)
    globalThis.glmMiniShortcut=''
    assert.doesNotMatch(menu(false),/Alt\+Win|Ctrl\+Alt/)
  }finally{delete globalThis.glmMiniShortcut}
})
