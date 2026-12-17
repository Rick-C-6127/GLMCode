const moves={arrowup:[0,-1],w:[0,-1],arrowdown:[0,1],s:[0,1],arrowleft:[-1,0],a:[-1,0],arrowright:[1,0],d:[1,0]}
const mix=(a,b,t)=>a+(b-a)*t
const ease=t=>t*t*(3-2*t)

// Idle animation and play share a coordinate system. No live preview pixels
// are sent to this canvas while the renderer or the 2K pass is running.
class DrawingWait extends HTMLElement {
  connectedCallback(){
    this.className='art-wait'
    this.innerHTML='<div class="aw-head"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M20.6 8.1a6.5 6.5 0 0 1-8.5 6.2l-6.4 6.4a2.4 2.4 0 0 1-3.4-3.4l6.4-6.4A6.5 6.5 0 0 1 17 2.7l-4 4 .9 2.7 2.7.9 4-4q.2.9 0 1.8Z"/></svg>加载了工具</div><button type="button" class="aw-board"><canvas aria-hidden="true"></canvas><span class="aw-progress" aria-hidden="true"></span></button>'
    this.meter=this.querySelector('.aw-progress')
    this.board=this.querySelector('button')
    this.canvas=this.querySelector('canvas')
    this.ctx=this.canvas.getContext('2d')
    this.reduce=matchMedia('(prefers-reduced-motion: reduce)').matches
    this.cols=0;this.grid=null;this.prev=0
    this.state('loading')
    this.resize=new ResizeObserver(()=>this.size())
    this.resize.observe(this.board)
    this.listeners=new AbortController()
    const options={signal:this.listeners.signal}
    this.board.addEventListener('keydown',e=>this.key(e),options)
    this.board.addEventListener('pointerdown',e=>{
      if(e.button!==0||!e.isPrimary)return
      this.pointer=[e.clientX,e.clientY]
      this.board.setPointerCapture(e.pointerId)
    },options)
    this.board.addEventListener('click',e=>{
      if(e.button!==0)return
      if(this.mode==='loading'||this.mode==='over'){this.enter();return}
      if(this.mode==='enter')return
      if(!e.detail){this.pause();return}
      const rect=this.board.getBoundingClientRect(),[x,y]=this.xy(this.body[0])
      let dx=e.clientX-rect.left-x,dy=e.clientY-rect.top-y
      const start=this.pointer
      if(start&&Math.hypot(e.clientX-start[0],e.clientY-start[1])>12){
        dx=e.clientX-start[0];dy=e.clientY-start[1]
      }
      if(Math.hypot(dx,dy)<this.step*.9){this.pause();return}
      this.turn(Math.abs(dx)>Math.abs(dy)?[Math.sign(dx),0]:[0,Math.sign(dy)])
    },options)
    this.board.addEventListener('blur',()=>{if(this.mode==='play')this.state('paused')},options)
    document.addEventListener('visibilitychange',()=>{if(document.hidden&&this.mode==='play')this.state('paused')},options)
    this.update({status:'正在理解画面要求',progress:.02})
  }
  disconnectedCallback(){
    this.stop()
  }
  stop(){
    this.resize?.disconnect()
    this.listeners?.abort()
    cancelAnimationFrame(this.rAF)
    this.rAF=null
  }
  update({status,progress}){
    if(!this.board||this.mode==='complete')return
    const percent=progress>=1?'100%':Math.min(99,Math.max(0,Math.round(100*(progress||0))))+'%'
    this.description=[status,percent].filter(Boolean).join('，')
    if(this.mode==='loading')this.board.setAttribute('aria-label',this.description+'，点击点阵玩贪吃蛇')
    if(this.meter.textContent!==percent)this.meter.textContent=percent
    if(progress>=1){
      this.state('complete')
      this.board.disabled=true
      this.board.hidden=true
      this.stop()
    }
  }
  size(){
    const {width:w,height:h}=this.board.getBoundingClientRect()
    if(!w||!h||this.mode==='complete')return
    this.w=w;this.h=h
    const dpr=Math.min(devicePixelRatio,2)
    this.canvas.width=Math.round(w*dpr)
    this.canvas.height=Math.round(h*dpr)
    this.ctx.setTransform(dpr,0,0,dpr,0,0)
    if(!this.cols||this.mode==='loading'){
      this.cols=19
      this.rows=19
    }
    this.step=Math.min(w/this.cols,h/this.rows)
    this.grid=new Path2D()
    this.dots=[]
    for(let y=0;y<this.rows;y++)for(let x=0;x<this.cols;x++){
      const [a,b]=this.xy([x,y])
      this.grid.moveTo(a+.95,b);this.grid.arc(a,b,.95,0,Math.PI*2)
      const u=x/(this.cols-1)-.5,v=y/(this.rows-1)-.5
      this.dots.push({a,b,u,v})
    }
    this.paint(performance.now())
  }
  xy([x,y]){
    return [this.w/2+(x-(this.cols-1)/2)*this.step,this.h/2+(y-(this.rows-1)/2)*this.step]
  }
  state(mode){
    this.mode=mode
    this.dataset.phase=mode
    const text={loading:(this.description||'正在生成图像')+'，点击点阵玩贪吃蛇',ready:'方向键或点击开始',paused:'已暂停，空格继续',over:'点击再来一局'}[mode]
    this.board.setAttribute('aria-label',text||'贪吃蛇，方向键移动，空格暂停，Esc 返回加载')
    this.schedule()
  }
  schedule(){
    if(!this.isConnected||this.rAF!=null)return
    if(this.mode==='play'||this.mode==='enter'||this.mode==='loading'&&!this.reduce)
      this.rAF=requestAnimationFrame(t=>this.frame(t))
  }
  // Two soft pools of contrast travel across a fixed, nearly invisible grid.
  waves(now,fade,color){
    const c=this.ctx,t=this.reduce?0:now/1170
    c.fillStyle=color
    const x1=-.24*Math.cos(.94*t),y1=-.28*Math.cos(1.24*t)
    const x2=.28*Math.cos(1.3*t),y2=.28*Math.cos(.85*t)
    for(const {a,b,u,v} of this.dots){
      const light=Math.exp(-21*((u-x1)**2+(v-y1)**2))*(.68+.32*Math.cos(2*t))+
        Math.exp(-19*((u-x2)**2+(v-y2)**2))*(.72+.28*Math.sin(2.3*t))
      if(light<.035)continue
      c.globalAlpha=Math.min(1,light)*fade*.62
      c.beginPath()
      c.arc(a,b,.78+.32*Math.min(1,light),0,Math.PI*2)
      c.fill()
    }
    c.globalAlpha=1
  }
  enter(){
    if(!this.grid)return
    this.board.focus({preventScroll:true})
    this.began=performance.now()
    const x=(this.cols-1)/2,y=(this.rows-1)/2
    this.center=[x,y]
    this.body=Array.from({length:7},(_,i)=>i<4?[x-i,y]:[x-3,y-i+3])
    this.food=[Math.min(this.cols-1,x+5),y]
    this.heading=[1,0];this.upcoming=[]
    this.state(this.reduce?'ready':'enter')
    this.paint(this.began)
  }
  key(e){
    if(e.altKey||e.ctrlKey||e.metaKey||e.isComposing||this.mode==='complete')return
    const k=e.key.toLowerCase()
    if(!moves[k]&&![' ','enter','escape'].includes(k))return
    e.preventDefault();e.stopPropagation()
    if(e.repeat)return
    if(k==='escape'){this.state('loading');this.size();return}
    if(['loading','over'].includes(this.mode)){
      this.enter()
      if(!moves[k])return
    }
    if(moves[k])this.turn(moves[k])
    else this.pause()
  }
  turn(d){
    const last=this.upcoming.at(-1)||this.heading
    if(last[0]===-d[0]&&last[1]===-d[1])return
    if(this.upcoming.length<2)this.upcoming.push(d)
    if(this.mode==='enter')return
    if(this.mode!=='play'){this.state('play');this.last=performance.now()-95}
  }
  pause(){
    if(this.mode==='play')this.state('paused')
    else if(this.mode==='paused'||this.mode==='ready'){this.state('play');this.last=performance.now()}
  }
  tick(){
    this.heading=this.upcoming.shift()||this.heading
    const [x,y]=this.body[0],next=[(x+this.heading[0]+this.cols)%this.cols,(y+this.heading[1]+this.rows)%this.rows]
    const hits=([a,b])=>next[0]===a&&next[1]===b
    const eating=hits(this.food)
    if(this.body.slice(0,eating?this.body.length:-1).some(hits)){this.state('over');return}
    this.body.unshift(next)
    if(!eating){this.body.pop();return}
    const slots=[]
    for(let j=0;j<this.rows;j++)for(let i=0;i<this.cols;i++){
      if(!this.body.some(([a,b])=>a===i&&b===j))slots.push([i,j])
    }
    if(!slots.length){this.state('over');return}
    this.food=slots[Math.floor(Math.random()*slots.length)]
  }
  frame(now){
    this.rAF=null
    if(!this.isConnected||this.mode==='complete')return
    if(this.grid&&(!this.prev||now-this.prev>=32)){
      this.prev=now
      if(this.mode==='enter'&&now-this.began>=440){
        this.state(this.upcoming.length?'play':'ready')
        this.last=now
      }
      if(this.mode==='play'&&now-this.last>=Math.max(76,155-this.body.length*2)){
        this.last=now;this.tick()
      }
      if(!['paused','over'].includes(this.mode))this.paint(now)
    }
    this.schedule()
  }
  paint(now){
    const c=this.ctx
    c.clearRect(0,0,this.w,this.h)
    const dark=document.documentElement.dataset.theme==='dark'
    const ink=dark?'#4fbfff':'#000'
    const food=dark?'#f97316':'#000'
    const grey=dark?'#a3a6ac':'#979ba0'
    const dot=(p,r,opacity,color)=>{
      const [x,y]=this.xy(p)
      c.beginPath();c.arc(x,y,r,0,2*Math.PI)
      c.globalAlpha=opacity;c.fillStyle=color;c.fill()
    }
    if(this.mode==='loading'){this.waves(now,1,grey);return}
    const t=this.mode==='enter'?ease(Math.min(1,Math.max(0,(now-this.began)/440))):1
    if(t<1)this.waves(now,1-t,grey)
    c.fillStyle=dark?'#ffffff1c':'#00000016'
    c.globalAlpha=t
    c.fill(this.grid)
    const reveal=p=>t===1?p:[mix(this.center[0],p[0],t),mix(this.center[1],p[1],t)]
    if(this.food){
      const pulse=this.reduce?.5:.5+.5*Math.sin(now/265)
      dot(reveal(this.food),(6+pulse*3)*t,.12*t,food)
      dot(reveal(this.food),(3.8+.5*pulse)*t,t,food)
    }
    const points=this.body.map(reveal)
    const r=Math.min(this.step*.43,5)
    c.strokeStyle=ink;c.globalAlpha=t*t;c.lineWidth=2*r*t
    c.lineCap='round';c.lineJoin='round';c.beginPath()
    for(const [i,p] of points.entries()){
      const prev=points[i-1]
      // Never draw a stripe across the board when wrapping around an edge.
      if(!prev||Math.abs(prev[0]-p[0])>1.1||Math.abs(prev[1]-p[1])>1.1)c.moveTo(...this.xy(p))
      else c.lineTo(...this.xy(p))
    }
    c.stroke()
    for(const p of points)dot(p,r,t,ink)
    const [x,y]=points[0],[dx,dy]=this.heading
    for(const side of [-1,1])dot([x+.15*dx+side*.18*dy,y+.15*dy+side*.18*dx],r*.25,t*t,dark?'#111':'white')
    c.globalAlpha=1
  }
}
customElements.define('drawing-wait',DrawingWait)
