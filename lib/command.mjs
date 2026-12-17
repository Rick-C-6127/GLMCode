import { spawn } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import path from 'node:path'

const outputLimit = 12000
const system32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
const shell = path.join(system32, 'WindowsPowerShell/v1.0/powershell.exe')

// A verbatim request for one supplied command needs no second inference.
// Protect stdout as literal text, including Markdown and file-block examples.
export function literalCommandResult(prompt,tool){
  if(!Number.isInteger(tool.exitCode)||!prompt.includes(tool.command.trim()))return
  const verbatim=/(?:仅|只)(?:需|要)?(?:告诉我|给我|给出|回复|返回|报告|显示|展示|贴出|提供|输出|看)(?:该命令的?|命令的?|实际的?|原始的?|运行的?|执行的?)?\s*(?:标准输出|输出|stdout|结果|退出码|命令输出|执行结果|运行结果)(?:[和及与、，,\s]+(?:标准输出|标准错误|stdout|stderr|输出|返回码|退出码|exit code))*[。.！!\s]*$/i
  if(!verbatim.test(prompt.slice(-150)))return
  const fence='~'.repeat(Math.max(3,...Array.from(tool.text.matchAll(/~+/g),m=>m[0].length+1)))
  return fence+'text\n'+tool.text.trimEnd()+'\n'+fence
}

// The command travels as UTF-8 over stdin. No quoting, temporary script,
// console code page or Windows command-line length limit applies to it.
const runner = length => `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$OutputEncoding = [Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
# PowerShell 5.1 otherwise reads unmarked UTF-8 as legacy ANSI and writes
# Set-Content in that codepage. An explicit -Encoding always wins.
$PSDefaultParameterValues['Get-Content:Encoding'] = 'utf8'
$PSDefaultParameterValues['Set-Content:Encoding'] = 'utf8'
try {
  $source = [Console]::In.ReadToEnd()
  if ($source.Length -ne ${length}) { throw 'Incomplete command' }
  $scriptBlock = [scriptblock]::Create($source)
  # A split absolute workspace argument can silently create siblings of the
  # project. Match a bare token ending at the first space of this exact root.
  # Quoted and escaped paths, comments and here-strings do not split here.
  $workspacePath = (Get-Location).ProviderPath.Replace([char]47,[char]92)
  $firstSpace = $workspacePath.IndexOf(' ')
  if ($firstSpace -gt 0) {
    $normalized = $source.Replace([char]47,[char]92)
    if ($scriptBlock.Ast.Find({
      $token = $args[0]
      if ($token -isnot [System.Management.Automation.Language.StringConstantExpressionAst] -or
          $token.StringConstantType -ne 'BareWord') { return $false }
      $at = $token.Extent.EndOffset - $firstSpace
      return $at -ge $token.Extent.StartOffset -and $at + $workspacePath.Length -le $normalized.Length -and
        [string]::Equals($normalized.Substring($at,$workspacePath.Length), $workspacePath, [StringComparison]::OrdinalIgnoreCase)
    }, $true)) {
      throw '工作区路径含空格，已被切分为多个参数，命令未执行。请用引号包裹整个路径或使用工作区相对路径。'
    }
  }
  # Check literal destinations before the first statement runs. Never expand
  # variables or evaluate expressions during validation. External programs
  # and dynamic scripts still run with the user's normal Windows privileges.
  function Assert-ProjectDestination($node) {
    if ($node -is [System.Management.Automation.Language.ArrayLiteralAst]) {
      foreach ($item in $node.Elements) { Assert-ProjectDestination $item }
      return
    }
    if ($node -isnot [System.Management.Automation.Language.StringConstantExpressionAst]) { return }
    $target = $node.Value.Replace([char]47,[char]92)
    if (!$target) { return }
    if ($target.StartsWith('~') -or ($target -match '^[a-z]:' -and $target[2] -ne [char]92) -or $target.StartsWith([string][char]92)) {
      throw '写入路径必须位于当前工作区内，请使用明确的项目相对路径。'
    }
    $full = [IO.Path]::GetFullPath([IO.Path]::Combine($workspacePath,$target))
    $prefix = $workspacePath.TrimEnd([char]92) + [char]92
    if (!$full.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -and $full -ne $workspacePath) {
      throw '写入路径超出工作区，整条命令未执行。请使用工作区内的路径。'
    }
    if ($full.Length -le $prefix.Length) { return }
    $pathSoFar = $workspacePath
    foreach ($segment in $full.Substring($prefix.Length).Split([char]92)) {
      if (!$segment) { continue }
      $pathSoFar = [IO.Path]::Combine($pathSoFar,$segment)
      if (([IO.Directory]::Exists($pathSoFar) -or [IO.File]::Exists($pathSoFar)) -and
          ([IO.File]::GetAttributes($pathSoFar) -band [IO.FileAttributes]::ReparsePoint)) {
        throw '写入路径包含链接，整条命令未执行。'
      }
    }
  }
  foreach ($op in $scriptBlock.Ast.FindAll({
    $args[0] -is [System.Management.Automation.Language.CommandAst] -or
    $args[0] -is [System.Management.Automation.Language.FileRedirectionAst]
  }, $true)) {
    if ($op -is [System.Management.Automation.Language.FileRedirectionAst]) {
      Assert-ProjectDestination $op.Location
      continue
    }
    $cmd = $op.GetCommandName()
    $copy = $cmd -in 'Copy-Item','Move-Item','cp','mv'
    if (!$copy -and $cmd -notin 'New-Item','ni','mkdir','md','Set-Content','Add-Content','Clear-Content',
        'Remove-Item','Out-File','Export-Csv','Export-Clixml') { continue }
    $pos = 0
    $paramName = ''
    foreach ($part in $op.CommandElements | Select-Object -Skip 1) {
      if ($part -is [System.Management.Automation.Language.CommandParameterAst]) {
        $paramName = $part.ParameterName
        if ($paramName -in 'Force','Recurse','Append','NoClobber','NoNewline','NoTypeInformation','PassThru','WhatIf','Confirm','Verbose') {
          $paramName = ''
        }
        if (!$part.Argument) { continue }
        $part = $part.Argument
      }
      if ($paramName) {
        if ($paramName -eq 'Destination' -or (!$copy -and $paramName -in 'Path','LiteralPath','FilePath')) {
          Assert-ProjectDestination $part
        }
        if ($paramName -in 'Path','LiteralPath','FilePath') { $pos = 1 }
        $paramName = ''
      } else {
        if ($pos -eq [int]$copy) { Assert-ProjectDestination $part }
        $pos++
      }
    }
  }
  # Windows PowerShell 5.1 converts redirected native stderr into a series
  # of ErrorRecords. Stop would abort on the first line and lose the exit code.
  if ($scriptBlock.Ast.Find({
    $args[0] -is [System.Management.Automation.Language.RedirectionAst] -and
      $args[0].FromStream -in 'Error','All'
  }, $true)) {
    $ErrorActionPreference = 'Continue'
    # Keep fail-fast cmdlet behavior unless the script controls preferences.
    if (-not $scriptBlock.Ast.Find({
      $args[0] -is [System.Management.Automation.Language.VariableExpressionAst] -and
        $args[0].VariablePath.UserPath -match '(^|:)ErrorActionPreference$'
    }, $true)) {
      $PSDefaultParameterValues['*:ErrorAction'] = 'Stop'
    }
    # A merged native error is data on stdout. The default formatter would
    # echo the invocation (including arguments) and duplicate the first line.
    . $scriptBlock | ForEach-Object {
      if ($_ -is [System.Management.Automation.ErrorRecord] -and
          $_.FullyQualifiedErrorId -in 'NativeCommandError','NativeCommandErrorMessage') {
        $_.Exception.Message
      } else { $_ }
    }
  } else {
    . $scriptBlock
  }
  if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }
} catch {
  [Console]::Error.WriteLine($_.Exception.Message)
  exit 1
}`

function environment() {
  const env = { ComSpec: path.join(system32, 'cmd.exe') }
  for (const name of ['SystemRoot', 'WINDIR', 'Path', 'PATHEXT', 'TEMP', 'TMP', 'USERPROFILE',
    'LOCALAPPDATA', 'APPDATA', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'ProgramData',
    'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS']) {
    if (process.env[name]) env[name] = process.env[name]
  }
  return env
}

function running(child) {
  return child.pid > 0 && child.exitCode === null && child.signalCode === null
}

function closePipes(child) {
  for (const stream of child.stdio) stream.destroy()
}

function stopTree(child) {
  function finish() {
    if (running(child)) child.kill()
    // A detached program may retain inherited pipes. Closing them before
    // taskkill starts could make the shell exit before it sees descendants.
    closePipes(child)
  }
  // Never search by image name or target a PID after observing process exit.
  if (!running(child)) return finish()
  try {
    const killer = spawn(path.join(system32, 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'],
      { cwd: system32, env: environment(), windowsHide: true, stdio: 'ignore', timeout: 3000 })
    killer.on('error', () => {}) // close follows a failed spawn
    killer.once('close', finish)
  } catch { finish() }
}

// The caller authorizes command execution. cwd sets the initial location,
// it does not sandbox a shell with the user's Windows account permissions.
export async function runCommand({ folder, command, timeoutMs = 120000, signal }) {
  signal?.throwIfAborted()
  if (process.platform !== 'win32') throw Error('工作区命令需要 Windows PowerShell。')
  if (typeof command !== 'string' || !command.trim() || command.includes('\0') || !command.isWellFormed())
    throw Error('请提供有效的 PowerShell 命令。')
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw Error('超时时间必须为正整数毫秒。')
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw Error('请先选择工作区。')
  const cwd = await realpath(folder)
  if (cwd.toLowerCase() !== path.resolve(folder).toLowerCase()) throw Error('工作区路径已改变，请重新选择。')
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', runner(command.length)], {
      cwd, env: environment(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe']
    })
    let timedOut = false, truncated = false, stopped = false, drain, deadline
    const output = { stdout: '', stderr: '', stderrHead: '' }
    let remaining = outputLimit
    for (const key of ['stdout', 'stderr']) {
      child[key].setEncoding('utf8')
      child[key].on('data', chunk => {
        drain?.refresh()
        if (key === 'stderr' && output.stderrHead.length < 400)
          output.stderrHead += chunk.slice(0, 400 - output.stderrHead.length).toWellFormed()
        if (chunk.length > remaining) truncated = true
        if (!remaining) return
        output[key] += chunk.slice(0, remaining).toWellFormed()
        remaining = Math.max(0, remaining - chunk.length)
      })
    }
    function stop() {
      if (stopped) return
      stopped = true
      if (!running(child)) return closePipes(child)
      timedOut = !signal?.aborted
      stopTree(child)
    }
    const timer = setTimeout(stop, Math.min(timeoutMs, 300000))
    signal?.addEventListener('abort', stop, { once: true })
    child.once('exit', () => {
      // Start-Process can leave the server holding inherited stdout/stderr
      // handles. The command is already done. Drain queued bytes, then close
      // only our ends of the pipes even if the server keeps writing.
      clearTimeout(timer)
      if (stopped) return
      drain = setTimeout(closePipes, 150, child)
      deadline = setTimeout(closePipes, 1000, child)
    })
    child.once('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      clearTimeout(drain)
      clearTimeout(deadline)
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) return reject(signal.reason)
      resolve({ ...output, exitCode: timedOut ? null : code, timedOut, truncated })
    })
    child.stdin.on('error', () => {}) // Early shell exit can close stdin first.
    child.stdin.end(command, 'utf8')
  })
}
