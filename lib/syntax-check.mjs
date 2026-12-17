import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'
import path from 'node:path'

const directory=path.join(import.meta.dirname,'syntax')
const types=new Map([['.py','python'],['.pyw','python'],['.sql','sql'],['.yaml','yaml'],['.yml','yaml']])
const kind=file=>types.get(path.extname(file).toLowerCase())
export const supportsSyntax=file=>!!kind(file)

// Never resolve Python via a project directory, virtual environment, shell,
// app-execution alias or PATH. Only our parser receives the source on stdin.
function interpreter(){
  const exe=process.platform==='win32'?'python.exe':'python3'
  const candidates=[path.resolve(directory,'../../runtime/python',exe)]
  if(process.platform==='win32'){
    for(const suffix of ['315','314','313','312','311','310']){
      const folder='Python'+suffix
      if(process.env.LOCALAPPDATA)candidates.push(path.join(process.env.LOCALAPPDATA,'Programs','Python',folder,exe))
      if(process.env.ProgramFiles)candidates.push(path.join(process.env.ProgramFiles,folder,exe))
    }
  }else candidates.push('/usr/bin/python3','/usr/local/bin/python3','/opt/homebrew/bin/python3')
  return candidates.find(name=>path.isAbsolute(name)&&existsSync(name))
}

function parse(exe,format,content,signal){
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,['-I','-S','-B','-X','utf8',path.join(directory,'parse.py'),format],{
      cwd:directory,windowsHide:true,stdio:['pipe','pipe','ignore'],signal,timeout:12000,
      env:process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{}
    })
    let response=''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data',chunk=>{if(response.length<2048)response+=chunk.slice(0,2048)})
    child.once('error',reject)
    child.once('close',code=>{
      if(code!==0)return resolve({skipped:code===null?'解析超时或中断。':'解析进程不可用，请检查 Python 和离线解析器。'})
      try{resolve(JSON.parse(response))}catch{reject(Error('解析器未返回有效结果。'))}
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(content,'utf8')
  })
}

// Report an unavailable parser separately from a confirmed syntax error.
// Only the latter should block an edit.
export async function checkSyntax(file,content,draft=false,signal){
  signal?.throwIfAborted()
  const format=kind(file)
  if(!format)throw Error('不支持此文件的语法检查。')
  const label=file+(draft?'（草稿）':'')
  const result={tool:'check',files:[file],changes:[]}
  const exe=interpreter()
  let parsed
  try{
    parsed=exe?await parse(exe,format,content,signal):{skipped:'需要本机 Python 3.10 或更高版本。'}
  }catch{
    parsed={skipped:'本机离线解析器无法启动。'}
  }
  signal?.throwIfAborted()
  if(parsed?.error){
    result.syntaxError=true
    result.text=label+' 语法错误，'+parsed.error.slice(0,320)
  }else if(parsed?.ok){
    result.text=label+' 语法检查通过。'+parsed.ok
  }else{
    result.skipped=true
    result.text=label+' 未完成语法检查。'+(parsed?.skipped||'解析器没有给出有效结论。')
  }
  return result
}
