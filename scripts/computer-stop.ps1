#requires -Version 5.1
# Monitor only the Escape key for the lifetime of one selected-window task.
param([Parameter(Mandatory=$true)][int]$Owner)
$ErrorActionPreference = 'Stop'
$hostProcess = [Diagnostics.Process]::GetProcessById($Owner)
Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class GlmEscape {
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int key);
    public static bool Down() { return GetAsyncKeyState(27)<0; }
}
'@
$watch = [Diagnostics.Stopwatch]::StartNew()
$wasDown = [GlmEscape]::Down()
$first = -1000
while (!$hostProcess.HasExited) {
    $down = [GlmEscape]::Down()
    if ($down -and !$wasDown) {
        $now = $watch.ElapsedMilliseconds
        if ($now-$first -le 680) {
            [Console]::WriteLine("stop")
            exit 0
        }
        $first = $now
    }
    $wasDown = $down
    [Threading.Thread]::Sleep(18)
}
