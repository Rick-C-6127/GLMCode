import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {tmpdir} from 'node:os'
import {spawn} from 'node:child_process'
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises'

const scripts=path.resolve(import.meta.dirname,'../scripts')
const win=process.platform==='win32'
function invoke(input,folder=scripts) {
  const session=Array.isArray(input)
  return new Promise((resolve,reject)=>{
    const program=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')
    const child=spawn(program,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(folder,'computer.ps1'),...(session?['-Session']:[])],
      {windowsHide:true,timeout:30000})
    const out=[],err=[]
    child.stdout.on('data',c=>out.push(c))
    child.stderr.on('data',c=>err.push(c))
    child.on('error',reject)
    child.on('close',code=>{
      if(code!==0)return reject(Error('Bridge error '+code+' '+Buffer.concat(err)))
      const output=Buffer.concat(out).toString('utf8')
      try{resolve(session?output.trim().split(/\r?\n/).map(line=>JSON.parse(line)):JSON.parse(output))}catch(e){reject(e)}
    })
    child.stdin.end((session?input:[input]).map(value=>JSON.stringify(value)).join('\n')+'\n')
  })
}

test('Windows 电脑操作拒绝自定义程序、额外参数、空绑定及控制字符',{skip:!win},async()=>{
  for(const request of [
    {action:'launch',app:'invalid'},
    {action:'launch',app:'invalid',arguments:'unexpected'},
    {action:'inspect',window:''},
    {action:'set_text',window:'w'+'a'.repeat(24),control:'c'+'0'.repeat(24),text:'\x00'},
    {action:'click',window:'w'+'b'.repeat(24),control:''},
    {action:'unsupported',arguments:'x'}
  ]){
    const reply=await invoke(request)
    assert.match(reply.error,/操作|应用|窗口|控件|文字/)
  }
})

// Replace discovery in a temporary copy so tests can reach ONLY their own
// non-activating forms, never a real desktop window.
async function isolated(t){
  const root=tmpdir()
  const dir=await mkdtemp(path.join(root,'clm-controls-'))
  t.after(async()=>{
    assert.equal(path.dirname(dir),root)
    assert.match(path.basename(dir),/^clm-controls-\w+$/)
    await rm(dir,{recursive:true,force:true,maxRetries:3})
  })
  const source=await readFile(path.join(scripts,'ComputerWindow.cs'),'utf8')
  const code=source.slice(0,source.indexOf('    private static Target Bind('))+
    await readFile(new URL('./fixtures/ComputerForm.cs',import.meta.url),'utf8')+'\n'+
    source.slice(source.indexOf('    private static T Pattern<'))
  const ps=(await readFile(path.join(scripts,'computer.ps1'),'utf8'))
    .replace("'System.Core.dll',","'System.Core.dll','System.Windows.Forms.dll',")
    .replace('$cause = $_.Exception.GetBaseException()','throw')
  await writeFile(path.join(dir,'computer.ps1'),ps)
  assert.ok(!code.includes('EnumWindows((')&&!code.includes('Process.Start('))
  return {dir,code:code.replace('Animate(x,y,click)','Animate(x-25000,y-25000,click)')}
}

test('独立原生 Edit 仅在实际操作时显示无焦点、可穿透的光标，异常后销毁',{
  skip:!win||process.env.CLM_TEST_WINDOW!=='1',timeout:45000
},async t=>{
  const {dir,code}=await isolated(t)
  // In this temporary assembly only, track native window styles and cleanup.
  // Keep every cue offscreen, and simulate a changed target before execution.
  const fixture=code.replace('if (action=="launch") return Launch(app);','if (action=="windows") return RunFixture();')
    .replace('if (action=="windows") return new {windows=ListWindows().Select(w=>w.Info).ToArray()};','')
    .replace('private static Target own;',`
        private static Target own;
        private static int shown,removed,passThrough;
        private static bool moved,arrivedOnTarget,premultiplied;
        [DllImport("gdi32")] private static extern int GetBitmapBits(IntPtr bitmap,int size,byte[] pixels);
    `)
    .replace('var fields=Snapshot(own);','Run("inspect","",own.Id,"",""); var fields=Snapshot(own);')
    .replace('var previous=SelectObject(dc,handle);',`
        if(!premultiplied) {
            var pixels=new byte[Size*Size*4];
            int offset=(Size*80+50)*4;
            premultiplied=GetBitmapBits(handle,pixels.Length,pixels)==pixels.Length &&
                pixels[0]==0 && pixels[1]==0 && pixels[2]==0 && pixels[3]==0 &&
                pixels[offset]>pixels[offset+2] && pixels[offset]<=pixels[offset+3];
        }
        var previous=SelectObject(dc,handle);`)
    .replace('ShowWindow(window,4);',`
        ShowWindow(window,4);
        if (IsWindowVisible(window)) shown++;
        if ((GetWindowLong(window,-20)&0x80800A8)==0x80800A8 && !IsWindowEnabled(window)) passThrough++;
    `)
    .replace('if (t>=1) break;',`
        if (offset>.1) moved=true;
        if (t>=1) {arrivedOnTarget=true;break;}
    `)
    .replace('DestroyWindow(window);','if (DestroyWindow(window)) removed++;')
    .replace('Execute(current,item.Element,action,text);',`
        if(text=="fixture-error") throw new InvalidOperationException("fixture-error");
        Execute(current,item.Element,action,text);
    `)
    .replace('return new {text=second.Value,',`
        int successful=shown;
        bool failed=false;
        try {Run("set_text","",own.Id,second.Id,"fixture-error");}
        catch (InvalidOperationException e) {failed=e.Message=="fixture-error";}
        using (var frame=PointerCue.Draw(0))
        using (var pulse=PointerCue.Draw(1))
            return new {successful,failed,shown,removed,passThrough,moved,arrivedOnTarget,premultiplied,
                tip=frame.GetPixel(80,80).R,halo=frame.GetPixel(50,80).A,
                outside=frame.GetPixel(0,0).A,clicked=pulse.GetPixel(50,80).A,text=second.Value,`)
  assert.ok(!fixture.includes('EnumWindows((')&&!fixture.includes('Process.Start('))
  assert.ok(fixture.includes('return RunFixture()'))
  await writeFile(path.join(dir,'ComputerWindow.cs'),fixture)
  const result=await invoke({action:'windows'},dir)
  assert.equal(result.text,'一行测试 🐈')
  assert.equal(result.before,1)
  assert.equal(result.stale,true)
  assert.equal(result.native,true)
  assert.equal(result.successful,1)
  assert.equal(result.failed,true)
  assert.equal(result.shown,2)
  assert.equal(result.passThrough,2)
  assert.equal(result.removed,2)
  assert.equal(result.moved,true)
  assert.equal(result.arrivedOnTarget,true)
  assert.equal(result.premultiplied,true)
  assert.ok(result.tip<20 && result.halo>25 && result.halo<100)
  assert.equal(result.outside,0)
  assert.ok(result.clicked>result.halo)
})

test('Windows 常驻会话单行解析，拒绝无效请求后仍处理下一行且不沿用旧参数',{skip:!win},async()=>{
  const results=await invoke([
    {action:'snapshot',window:''},
    {action:'inspect',window:'x'},
    {action:'expand',window:'w'+'a'.repeat(24),control:''},
    {action:'collapse',window:'w'+'a'.repeat(24),control:'c'+'a'.repeat(24),extra:true},
    {action:'highlight',window:'w'+'a'.repeat(24)},
    {action:'launch',app:'custom'}
  ])
  assert.equal(results.length,6)
  for(const [i,pattern] of [/窗口/,/窗口/,/控件/,/参数/,/参数/,/应用/].entries())assert.match(results[i].error,pattern)
})

test('单窗截图拒绝密码框与空白表面，高亮不修改输入，指定安装路径与多请求复用',{
  skip:!win||process.env.CLM_TEST_WINDOW!=='1',timeout:45000
},async t=>{
  const {dir,code}=await isolated(t)
  const fixture=code.replace('TestImage=false','TestImage=true')
    .replace('if (action=="launch") return Launch(app);','if (action=="windows") return RunFixture();')
    .replace('if (action=="windows") return new {windows=ListWindows().Select(w=>w.Info).ToArray()};','')
  await writeFile(path.join(dir,'ComputerWindow.cs'),fixture)
  const results=await invoke([{action:'windows'},{action:'windows'}],dir)
  assert.equal(results.length,2)
  for(const result of results){
    assert.equal(result.blocked,true)
    assert.equal(result.blank,true)
    assert.equal(result.unchanged,true)
    assert.equal(result.blockedStale,true)
    assert.equal(result.collapsed,true)
    assert.match(result.image,/^data:image\/jpeg;base64,\/9j\//)
    assert.ok(result.width>100&&result.height>60)
    assert.equal(result.chrome,'chrome')
    assert.equal(result.explorer,'explorer')
    assert.equal(result.shell,null)
    assert.equal(result.custom,null)
    assert.equal(result.allowed,true)
    assert.equal(result.denied,false)
  }
})
