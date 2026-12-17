[CmdletBinding()]
param(
    [string]$Output = '',
    [string]$Artifacts = (Join-Path $env:TEMP 'GLMCode-build'),
    [string]$AsrNative = ''
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if (!$Output) { $Output = $root }
$null = New-Item -ItemType Directory -Force -Path $Artifacts, $Output
function Assert-FileHash([string]$File, [string]$Expected) {
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $File).Hash -ne $Expected) { throw "SHA-256 mismatch: $File" }
}
# The standard NuGet runtime includes an unused TTS implementation.
# Fetch only the official recognition-only distribution for Windows x64.
if (!$AsrNative) {
    $name = 'sherpa-onnx-v1.13.5-win-x64-shared-MT-Release-no-tts-lib'
    $archive = Join-Path $Artifacts "$name.tar.bz2"
    if (!(Test-Path -LiteralPath $archive)) {
        Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/k2-fsa/sherpa-onnx/releases/download/v1.13.5/$name.tar.bz2" -OutFile $archive
    }
    Assert-FileHash $archive 'b279d43ddb09f845fc67a993678d4fed27d0ab325d3ef75e045c41d4fd05fb27'
    tar.exe -xf $archive -C $Artifacts "$name/lib/sherpa-onnx-c-api.dll" "$name/lib/onnxruntime.dll"
    if ($LASTEXITCODE -ne 0) { throw 'Failed to unpack Sherpa ONNX.' }
    $AsrNative = Join-Path $Artifacts "$name\lib"
}
Assert-FileHash (Join-Path $AsrNative 'sherpa-onnx-c-api.dll') '27336564da6c3952fea5108e6d0ff1e5691537754cb33ac8576b7ee2e1290878'
Assert-FileHash (Join-Path $AsrNative 'onnxruntime.dll') 'b9f6713c3602a4742680a7e6a77e3f9ac4a676ad9447bce609e53efcda795d7e'
$ico = Join-Path $root 'web\assets\GLMCode.ico'
dotnet publish (Join-Path $PSScriptRoot 'GLMCode.csproj') -c Release --artifacts-path $Artifacts "-p:DesktopIcon=$ico" -p:NuGetAudit=false
if ($LASTEXITCODE -ne 0) { throw 'dotnet publish failed.' }
$program = Get-ChildItem -LiteralPath (Join-Path $Artifacts 'publish') -Recurse -Filter 'GLMCode.exe' -File |
    Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
if (!$program) { throw 'Published desktop host missing.' }
Copy-Item -LiteralPath $program.FullName -Destination (Join-Path $Output 'GLMCode.exe') -Force
foreach ($lib in 'sherpa-onnx-c-api.dll','onnxruntime.dll') {
    $src = Join-Path $AsrNative $lib
    $dest = Join-Path $Output $lib
    if ([IO.Path]::GetFullPath($src) -ne [IO.Path]::GetFullPath($dest)) {
        Copy-Item -LiteralPath $src -Destination $dest -Force
    }
}
