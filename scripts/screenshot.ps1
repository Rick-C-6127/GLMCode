#requires -Version 5.1
# One primary-display frame, returned in memory. Never receive user-supplied
# paths, access the clipboard, or use a temporary screenshot file.
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName System.Drawing
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -Namespace GLMCode -Name Display -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern System.IntPtr SetThreadDpiAwarenessContext(System.IntPtr context);
'@
    $null = [GLMCode.Display]::SetThreadDpiAwarenessContext([IntPtr](-4))
    $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    if ($area.Width -lt 1 -or $area.Height -lt 1) { exit 21 }
    if ([long]$area.Width * $area.Height -gt 67108864 -or
        [Math]::Max($area.Width, $area.Height) -gt 16384) { exit 22 }
    $bitmap = [System.Drawing.Bitmap]::new($area.Width, $area.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    try {
        $g = [System.Drawing.Graphics]::FromImage($bitmap)
        try { $g.CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size) }
        finally { $g.Dispose() }
        $stream = [System.IO.MemoryStream]::new()
        try {
            $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
            $stream.Position = 0
            $stream.CopyTo([Console]::OpenStandardOutput())
        } finally { $stream.Dispose() }
    } finally { $bitmap.Dispose() }
} catch { exit 21 }
