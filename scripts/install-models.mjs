// An explicit, one-time download or an offline import. Nothing runs at startup.
import {existsSync,createReadStream} from 'node:fs'
import {lstat,readFile,mkdir,copyFile,link,unlink,statfs} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline/promises'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../models/',import.meta.url))
const list=JSON.parse(await readFile(path.join(root,'catalog.json'),'utf8'))
const mode=process.argv[2]||'menu'
const source=process.argv[3]
const labels={sol:'Sol · 9B 主模型',luna:'Luna · 2B 主模型和子智能体',image:'Animagine XL 4.0 · 图像生成',edit:'LaMa 和 IS-Net · 局部编辑',all:'全部模型',verify:'离线检查已安装模型'}
const size=bytes=>(bytes/1024**3).toFixed(2)+' GiB'
const regular=async file=>{
  try{const st=await lstat(file);if(!st.isFile())throw Error('文件路径异常 '+file);return st}
  catch(e){if(e.code!=='ENOENT')throw e}
}
async function valid(file,item){
  if((await regular(file))?.size!==item.bytes)return false
  const hash=createHash('sha256')
  for await (const part of createReadStream(file))hash.update(part)
  return hash.digest('hex')===item.sha256
}
async function download(file){
  const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell/v1.0/powershell.exe')
  if(!existsSync(exe))throw Error('找不到 Windows PowerShell，请按安装说明手动下载。')
  const p=spawn(exe,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(import.meta.dirname,'fetch-weight.ps1'),'-FileName',file],{stdio:'inherit',windowsHide:true})
  return new Promise((resolve,reject)=>{
    p.once('error',reject)
    p.once('close',code=>code===0?resolve():reject(Error('下载中断。可再次运行续传，或使用离线导入。')))
  })
}
async function run(){
  if(!Array.isArray(list)||list.some(m=>!Object.hasOwn(labels,m.group)||!/^[A-Za-z0-9_.-]+\.(?:gguf|onnx|safetensors)$/.test(m.file)||!/^https:\/\/huggingface\.co\/[-\w.]+\/[-\w.]+\/resolve\/[a-f0-9]{40}\/[-\w.]+$/.test(m.url)||!/^[a-f0-9]{64}$/.test(m.sha256)||!Number.isSafeInteger(m.bytes)||m.bytes<=0))throw Error('模型清单无效。')
  let choice=mode
  if(mode==='menu'){
    const ui=createInterface({input:process.stdin,output:process.stdout})
    try{
      const groups=Object.keys(labels)
      console.log('\nGLMCode · 模型管理\n')
      groups.forEach((g,i)=>console.log('  '+(i+1)+'. '+labels[g]+(g==='verify'?'':'   '+size(list.filter(m=>g==='all'||m.group===g).reduce((n,m)=>n+m.bytes,0)))))
      console.log('\n按需从 Hugging Face 下载。使用 Animagine 须遵守 models/Animagine-XL-LICENSE.md 中的第 5 条和附件 A。')
      const answer=(await ui.question('输入序号，直接回车退出　')).trim()
      if(!answer)return
      choice=groups[Number(answer)-1]
    }finally{ui.close()}
  }
  if(!Object.hasOwn(labels,choice))throw Error('可选项为 sol、luna、image、edit、all、verify。')
  await mkdir(root,{recursive:true})
  if((await lstat(root)).isSymbolicLink())throw Error('模型目录不能是符号链接。')
  const pending=[]
  for(const item of list.filter(m=>choice==='all'||choice==='verify'||m.group===choice)){
    const dest=path.join(root,item.file)
    if(await regular(dest)){
      if(!await valid(dest,item))throw Error(item.file+' 与官方清单不一致。已保留文件，请先移至其他目录再重试。')
      console.log('校验通过　'+item.file)
    }else if(choice==='verify')console.log('尚未安装　'+item.file)
    else pending.push(item)
  }
  if(!pending.length)return
  if(pending.some(m=>m.group==='image'))console.log('请遵守 models/Animagine-XL-LICENSE.md 中的第 5 条和附件 A。')
  for(const item of pending){
    const dest=path.join(root,item.file)
    const temp=dest+'.partial'
    const st=await regular(temp)
    if(st&&st.nlink!==1)throw Error('暂存文件存在其他链接，已停止。')
    const space=await statfs(root)
    if(space.bavail*space.bsize<item.bytes-(st?.size||0)+256*1024**2)throw Error('空间不足，当前模型需要 '+size(item.bytes)+'。')
    if(st?.size!==item.bytes){
      if(source){
        if(st)throw Error('同名下载尚未完成。离线导入前请移开 '+temp)
        const original=path.join(path.resolve(source),item.file)
        if(!await regular(original))throw Error('离线目录中缺少 '+item.file)
        await copyFile(original,temp,1)
      }else{
        console.log('下载　'+item.file+'　'+size(item.bytes))
        await download(item.file)
      }
    }
    if(!await valid(temp,item))throw Error('校验不通过。请检查并移开 '+temp+' 后重试。')
    // Publish without overwriting a file created while the download was running.
    await link(temp,dest)
    await unlink(temp)
    console.log('安装成功　'+item.file)
  }
  console.log('完成。请重新打开 GLMCode。')
}
run().catch(e=>{console.error(e.message);process.exitCode=1})
