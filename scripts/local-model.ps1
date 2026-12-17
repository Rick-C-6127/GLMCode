#requires -Version 5.1
<#
Runs a single, workspace-owned OpenAI-compatible llama.cpp server.
Examples: .\scripts\local-model.ps1 -Action Start
          .\scripts\local-model.ps1 -Action Start -ModelPath D:\Models\custom.gguf -CpuOnly
          .\scripts\local-model.ps1 -Action Stop
All actions are offline. Install revalidates the existing local package.
#>
[CmdletBinding()]
param(
    [ValidateSet('Install','Start','Stop','Status')]
    [string]$Action = 'Status',
    [string]$ModelPath,
    [ValidateRange(2048,65536)]
    [int]$ContextSize = 32768,
    [switch]$CpuOnly
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$root = Split-Path -Parent $PSScriptRoot
$models = Join-Path $root 'models'
$runtime = Join-Path $root 'runtime'
$serverDir = Join-Path $runtime 'llama-b13335'
$server = Join-Path $serverDir 'llama-server.exe'
$serverState = Join-Path $runtime 'local-model.json'
$base = 'http://127.0.0.1:18281'
$defaultFile = Join-Path $models 'Qwen3.5-9B-Heretic-Q4_K_M.gguf'
$modelSize = 5681010688L
$modelHash = 'a5f0304910396b38fd3cddc6653f42e8761a48afeb6e735ad161d513763b158d'

if ([string]::IsNullOrWhiteSpace($ModelPath)) {
    $ModelPath = $defaultFile
} elseif (-not [IO.Path]::IsPathRooted($ModelPath)) {
    $ModelPath = Join-Path $root $ModelPath
}
$ModelPath = [IO.Path]::GetFullPath($ModelPath)
if ([IO.Path]::GetExtension($ModelPath) -ne '.gguf' -or $ModelPath.StartsWith('\\')) {
    throw 'Select a local .gguf model file.'
}
function Get-LocalHash([string]$Path) {
    # Windows PowerShell 5.1 otherwise chooses a slow managed SHA-256 implementation.
    if ($PSVersionTable.PSVersion.Major -gt 5) { return (Get-FileHash -LiteralPath $Path).Hash }
    $digest = [Security.Cryptography.SHA256Cng]::new()
    $file = [IO.File]::OpenRead($Path)
    try { return [BitConverter]::ToString($digest.ComputeHash($file)).Replace('-', '') }
    finally { $file.Dispose(); $digest.Dispose() }
}

function Get-MissingFiles([string]$Path) {
    # The Vulkan plug-in is optional. A CPU-only install must also work.
    foreach ($component in @(
        'llama-server.exe', 'llama-server-impl.dll', 'llama-common.dll', 'llama.dll',
        'ggml.dll', 'ggml-base.dll', 'ggml-cpu-x64.dll', 'libomp.dll', 'mtmd.dll'
    )) {
        $item = Join-Path $serverDir $component
        if (-not (Test-Path -LiteralPath $item -PathType Leaf)) { $item }
    }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { $Path }
}

function Confirm-ModelFile([string]$Path, [string]$Hash, [long]$Size, [string]$StampFile) {
    # Install verifies every byte. Normal starts can reuse an existing local verification.
    $stamp = Join-Path $runtime $StampFile
    $file = Get-Item -LiteralPath $Path
    if ($file.Length -ne $Size) { throw "Incomplete offline model file: $Path" }
    $mtime = $file.LastWriteTimeUtc.Ticks.ToString()
    if ($Action -eq 'Start' -and (Test-Path -LiteralPath $stamp -PathType Leaf)) {
        try { $checked = Get-Content -LiteralPath $stamp -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $checked = $null }
        if ($checked.hash -eq $Hash -and $checked.mtime -eq $mtime) { return }
    }
    if ((Get-LocalHash $Path) -ne $Hash) {
        throw "SHA256 mismatch. Restore the original file from your offline package: $Path"
    }
    @{ hash = $Hash; mtime = $mtime } | ConvertTo-Json -Compress | Set-Content -LiteralPath $stamp -Encoding UTF8
}

function Confirm-LocalModel {
    $missing = @(Get-MissingFiles $ModelPath)
    if ($missing.Count) {
        throw ('Missing local files. Restore them from your offline package: ' + ($missing -join ', '))
    }
    if ($ModelPath -eq $defaultFile) {
        Confirm-ModelFile $defaultFile $modelHash $modelSize 'model-check.json'
    }
}

function Get-LocalServer {
    if (-not (Test-Path -LiteralPath $serverState -PathType Leaf)) { return }
    $info = Get-Content -LiteralPath $serverState -Raw -Encoding UTF8 | ConvertFrom-Json
    $proc = Get-Process -Id $info.pid -ErrorAction SilentlyContinue
    if ($proc -and $proc.Path -eq $server -and $proc.StartTime.ToUniversalTime().Ticks.ToString() -eq $info.ticks) {
        return $info
    }
}

function Test-LocalReady {
    try {
        # Never consult system proxy settings, resolve a PAC file or follow a redirect.
        $request = [Net.HttpWebRequest]::Create("$base/health")
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 2000
        $request.ReadWriteTimeout = 2000
        $response = $request.GetResponse()
        try {
            if ([int]$response.StatusCode -ne 200) { return $false }
            $reader = [IO.StreamReader]::new($response.GetResponseStream())
            try { return ($reader.ReadToEnd() | ConvertFrom-Json).status -eq 'ok' }
            finally { $reader.Dispose() }
        } finally { $response.Dispose() }
    } catch { return $false }
}

function Write-LocalStatus {
    $owned = Get-LocalServer
    $ready = $null -ne $owned -and (Test-LocalReady)
    $path = if ($owned) { $owned.modelPath } else { $ModelPath }
    $missing = @(Get-MissingFiles $path)
    $installed = $missing.Count -eq 0
    [ordered]@{
        running = $null -ne $owned
        ready = $ready
        installed = $installed
        missing = $missing
        modelPath = $path
        vision = $false
        backend = $owned.backend
        endpoint = "$base/v1"
        model = 'local-9b'
        context = $(if (-not $owned) { $ContextSize } elseif ($owned.context) { [int]$owned.context } else { 8192 })
        pid = $owned.pid
    } | ConvertTo-Json -Compress
}

function Stop-OwnedServer {
    $info = Get-LocalServer
    if ($info) {
        $proc = Get-Process -Id $info.pid -ErrorAction SilentlyContinue
        if ($proc -and $proc.Path -eq $server -and $proc.StartTime.ToUniversalTime().Ticks.ToString() -eq $info.ticks) {
            Stop-Process -InputObject $proc
            if (-not $proc.WaitForExit(10000)) { throw 'Local model did not stop in time.' }
        }
    }
    if (Test-Path -LiteralPath $serverState) { Remove-Item -LiteralPath $serverState }
}

function Start-LocalServer([string]$Backend) {
    $modelAlias = 'local-9b'
    $options = @(
        '--model', ('"' + $ModelPath + '"'), '--alias', $modelAlias,
        '--host', '127.0.0.1', '--port', '18281', '--ctx-size', [string]$ContextSize,
        '--parallel', '1', '--threads', '6', '--batch-size', '512', '--ubatch-size', '256',
        '--flash-attn', 'on', '--cache-type-k', 'q8_0', '--cache-type-v', 'q8_0',
        '--cache-ram', '256', '--offline', '--no-agent', '--no-ui', '--no-slots', '--cors-origins', $base,
        '--jinja', '--reasoning', 'off'
    )
    $options += '--no-mmproj'
    if ($Backend -eq 'Vulkan') {
        # Hybrid laptops can expose the integrated adapter before the discrete GPU.
        if (-not (Test-Path -LiteralPath (Join-Path $serverDir 'ggml-vulkan.dll') -PathType Leaf)) { return $false }
        $devices = (& $server --offline --list-devices) -join [Environment]::NewLine
        if ($devices -notmatch '(?im)^\s*(Vulkan[0-9]+):\s*(?:NVIDIA|AMD)') { return $false }
        $options += @('--device', $Matches[1], '--fit', 'on', '--fit-target', '384', '--fit-ctx', [string]$ContextSize)
    } else {
        $options += @('--device', 'none', '--n-gpu-layers', '0')
    }
    $log = Join-Path $runtime "llama-$Backend"
    $proc = Start-Process -FilePath $server -ArgumentList $options -WorkingDirectory $serverDir -PassThru -WindowStyle Hidden -RedirectStandardOutput "$log.out.log" -RedirectStandardError "$log.err.log"
    $record = @{
        pid = $proc.Id
        ticks = $proc.StartTime.ToUniversalTime().Ticks.ToString()
        backend = $Backend
        modelPath = $ModelPath
        context = $ContextSize
        vision = $false
    }
    $record | ConvertTo-Json -Compress | Set-Content -LiteralPath $serverState -Encoding UTF8
    $deadline = [DateTime]::UtcNow.AddSeconds(240)
    while ([DateTime]::UtcNow -lt $deadline -and -not $proc.HasExited) {
        if ((Test-LocalReady) -and -not $proc.HasExited) { return $true }
        Start-Sleep -Milliseconds 350
    }
    Stop-OwnedServer
    return $false
}

if ($Action -eq 'Status') { Write-LocalStatus; return }
[void][IO.Directory]::CreateDirectory($runtime)
[void][IO.Directory]::CreateDirectory($models)
$lock = [IO.File]::Open((Join-Path $runtime 'model.lock'), 'OpenOrCreate', 'ReadWrite', 'None')
try {
    if ($Action -eq 'Stop') {
        Stop-OwnedServer
    } else {
        $active = Get-LocalServer
        if ($Action -eq 'Start' -and $active -and $active.modelPath -eq $ModelPath -and
            ($active.context -eq $ContextSize -or (-not $active.context -and $ContextSize -eq 8192)) -and
            (-not $CpuOnly -or $active.backend -eq 'CPU') -and (Test-LocalReady)) {
            Write-LocalStatus
            return
        }
        Confirm-LocalModel
        if ($Action -eq 'Start') {
            Stop-OwnedServer
            $used = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
            if ($used.Port -contains 18281) { throw 'Port 18281 is occupied by another application.' }
            $env:LLAMA_CACHE = Join-Path $runtime 'cache'
            if (($CpuOnly -or -not (Start-LocalServer 'Vulkan')) -and -not (Start-LocalServer 'CPU')) {
                throw "Failed to load GGUF. See $runtime\llama-*.err.log."
            }
        }
    }
    Write-LocalStatus
} finally { $lock.Dispose() }
