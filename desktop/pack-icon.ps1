# Package the original artwork in the sizes used by Explorer, the taskbar
# and the window title bar. PNG frames keep the source's transparent corners.
[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$assets = Join-Path (Split-Path -Parent $PSScriptRoot) 'web\assets'
$source = [Drawing.Bitmap]::new((Join-Path $assets 'GLMCode.png'))
$output = [IO.MemoryStream]::new()
$writer = [IO.BinaryWriter]::new($output)
try {
    if ($source.Width -ne $source.Height -or $source.Width -lt 256) { throw 'Expected a square PNG at least 256px wide.' }
    $sizes = @(16, 20, 24, 32, 40, 48, 64, 96, 128, 256)
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    foreach ($size in $sizes) {
        $target = [Drawing.Bitmap]::new($size, $size, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $graphics = [Drawing.Graphics]::FromImage($target)
        $frame = [IO.MemoryStream]::new()
        try {
            $graphics.CompositingMode = [Drawing.Drawing2D.CompositingMode]::SourceCopy
            $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            $graphics.DrawImage($source, [Drawing.Rectangle]::new(0, 0, $size, $size))
            $target.Save($frame, [Drawing.Imaging.ImageFormat]::Png)
            $writer.Write([byte]($size % 256))
            $writer.Write([byte]($size % 256))
            $writer.Write([uint16]0)
            $writer.Write([uint16]1)
            $writer.Write([uint16]32)
            $writer.Write([uint32]$frame.Length)
            $writer.Write([uint32]$offset)
            $resume = $output.Position
            $output.Position = $offset
            $writer.Write($frame.ToArray())
            $offset = $output.Position
            $output.Position = $resume
        } finally {
            $frame.Dispose()
            $graphics.Dispose()
            $target.Dispose()
        }
    }
    [IO.File]::WriteAllBytes((Join-Path $assets 'GLMCode.ico'), $output.ToArray())
} finally {
    $writer.Dispose()
    $output.Dispose()
    $source.Dispose()
}
