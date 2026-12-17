#requires -Version 5.1
# Each line is a separate structured request. With -Session reuse only the
# compiled assembly, never a previous snapshot, target or authorization.
param([switch]$Session)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$utf8 = [Text.UTF8Encoding]::new($false, $true)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8
function Invoke-GlmWindowRequest([string]$line) {
    if (-not $line -or $line.Length -gt 16384) { throw '电脑操作请求为空或过长。' }
    try { $request = ConvertFrom-Json -InputObject $line } catch { throw '无效的电脑操作请求。' }
    if ($request -isnot [pscustomobject] -or $request.action -isnot [string]) { throw '无效的电脑操作。' }
    $fields = switch -CaseSensitive ($request.action) {
        'windows' { @('action') }
        'launch' { @('action','app') }
        { $_ -cin @('inspect','snapshot') } { @('action','window') }
        'set_text' { @('action','window','control','text') }
        { $_ -cin @('click','select','toggle','scroll_up','scroll_down','highlight','expand','collapse') } { @('action','window','control') }
        default { throw '不支持该电脑操作。' }
    }
    foreach ($field in $fields) {
        if ($request.$field -isnot [string]) { throw '电脑操作缺少有效参数。' }
    }
    foreach ($name in $request.PSObject.Properties.Name) {
        if ($name -cnotin $fields) { throw '电脑操作包含不支持的参数。' }
    }
    if ('app' -cin $fields -and $request.app -cnotin @('notepad','calculator','paint')) { throw '无法打开该应用。' }
    if ('window' -cin $fields -and $request.window -cnotmatch '\Aw[0-9a-f]{24}\z') { throw '窗口标识无效，请重新选择。' }
    if ('control' -cin $fields -and $request.control -cnotmatch '\Ac[0-9a-f]{24}\z') { throw '控件标识无效，请重新查看窗口。' }
    if ($request.action -ceq 'set_text' -and ($request.text.Length -gt 2000 -or $request.text -cmatch '[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]')) {
        throw '文字不能超过 2000 字或包含控制字符。'
    }

    if (-not ('GlmComputer' -as [type])) {
        Add-Type -AssemblyName WindowsBase, UIAutomationTypes, UIAutomationClient
        $references = @('System.dll', 'System.Core.dll', 'System.Drawing.dll', [Windows.Rect].Assembly.Location,
            [Windows.Automation.ControlType].Assembly.Location, [Windows.Automation.AutomationElement].Assembly.Location)
        $source = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'ComputerWindow.cs'), $utf8)
        Add-Type -TypeDefinition $source -ReferencedAssemblies $references
    }
    return [GlmComputer]::Run($request.action, $request.app, $request.window, $request.control, $request.text)
}
do {
    $line = [Console]::ReadLine()
    if ($null -eq $line) { break }
    try {
        $result = Invoke-GlmWindowRequest $line
        $response = ConvertTo-Json -InputObject $result -Depth 5 -Compress
    } catch {
        $cause = $_.Exception.GetBaseException()
        $message = if ($cause -is [InvalidOperationException] -or $cause -is [System.Management.Automation.RuntimeException]) {
            $cause.Message
        } else { '无法访问该应用，请确认窗口在当前桌面可见并重试。' }
        $response = ConvertTo-Json -InputObject @{error = $message} -Compress
    }
    [Console]::WriteLine($response)
    [Console]::Out.Flush()
    $result = $response = $null
} while ($Session)
