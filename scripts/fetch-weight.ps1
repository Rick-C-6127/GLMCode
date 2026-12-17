#requires -Version 5.1
# The caller verifies SHA-256 before publishing to the model directory.
param([Parameter(Mandatory)][string]$FileName, [switch]$Probe)
$ErrorActionPreference='Stop'
$root=Join-Path (Split-Path -Parent $PSScriptRoot) 'models'
if ($FileName -cnotmatch '^[a-zA-Z0-9_.-]+\.(gguf|onnx|safetensors)$') { throw 'Invalid file name.' }
$catalog=Get-Content -LiteralPath (Join-Path $root 'catalog.json') -Encoding UTF8 -Raw | ConvertFrom-Json
$item=$catalog | Where-Object file -CEQ $FileName
if (!$item -or $item.url -cnotmatch '^https://huggingface\.co/[-\w.]+/[-\w.]+/resolve/[a-f0-9]{40}/[-\w.]+$') { throw 'Invalid download URL.' }
$dest=Join-Path $root ($FileName+'.partial')
$offset=0L
if (Test-Path -LiteralPath $dest) {
    $f=Get-Item -LiteralPath $dest -Force
    if ($f.PSIsContainer -or $f.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsafe destination.' }
    $offset=$f.Length
}
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$req=[Net.HttpWebRequest]::Create($item.url)
$req.UserAgent='GLMCode/1.0 (model installer)'
$req.Timeout=60000
$req.ReadWriteTimeout=120000
if ($Probe) { $req.Method='HEAD' }
elseif ($offset -gt 0) { $req.AddRange([long]$offset) }
$resp=$req.GetResponse()
try {
    if ($resp.ResponseUri.Scheme -ne 'https') { throw 'Refusing non-HTTPS redirect.' }
    if ($Probe) {
        if ($resp.ContentLength -ne $item.bytes) { throw 'Unexpected content length.' }
        Write-Output "$FileName $($resp.ContentLength) OK"
        return
    }
    $mode=[IO.FileMode]::CreateNew
    if ($offset -gt 0) {
        if ([int]$resp.StatusCode -ne 206 -or $resp.Headers['Content-Range'] -notlike "bytes $offset-*") { throw 'Resume not supported. Move the .partial file and retry.' }
        $mode=[IO.FileMode]::Append
    }
    if ($resp.ContentLength -ge 0 -and ($resp.ContentLength+$offset) -ne $item.bytes) { throw 'Size mismatch.' }
    $stream=$resp.GetResponseStream()
    $out=[IO.File]::Open($dest,$mode,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try {
        $buf=New-Object byte[] 1048576
        $last=-1
        while (($n=$stream.Read($buf,0,$buf.Length)) -gt 0) {
            if ($out.Length+$n -gt $item.bytes) { throw 'Response too large.' }
            $out.Write($buf,0,$n)
            $percent=[math]::Floor(100*$out.Length/$item.bytes)
            if ($percent -gt $last) {
                Write-Progress -Activity $FileName -PercentComplete $percent -Status "$percent%"
                $last=$percent
            }
        }
        Write-Progress -Activity $FileName -Completed
    } finally { $out.Dispose(); $stream.Dispose() }
} finally { $resp.Dispose() }
