#requires -Version 5.1
# Decode in a short-lived, local process. No filename or user text reaches the shell.
param([switch]$Art, [ValidateRange(0,8)][int]$Orientation = 0, [switch]$Workspace, [switch]$Detailed,
      [int]$Left, [int]$Top, [int]$Width, [int]$Height)
$ErrorActionPreference = 'Stop'
try {
    Add-Type -AssemblyName PresentationCore
    $source = [System.IO.MemoryStream]::new()
    [Console]::OpenStandardInput().CopyTo($source)
    $source.Position = 0
    $info = [System.Windows.Media.Imaging.BitmapDecoder]::Create(
        $source, [System.Windows.Media.Imaging.BitmapCreateOptions]::DelayCreation,
        [System.Windows.Media.Imaging.BitmapCacheOption]::None).Frames[0]
    $w = $info.PixelWidth
    $h = $info.PixelHeight
    if ($w -lt 1 -or $h -lt 1 -or [Math]::Max($w,$h) -gt 16384 -or [long]$w * $h -gt 67108864) { exit 22 }
    if ($Art) {
        # WIC exposes EXIF for JPEG. WebP/PNG EXIF is passed in by the caller
        # because the installed codec may omit those metadata containers.
        if (!$Orientation) {
            try { $Orientation = [int]$info.Metadata.GetQuery('/app1/ifd/{ushort=274}') } catch { $Orientation = 1 }
        }
        $scale = 2048.0 / [Math]::Max($w,$h)
        $x = [Math]::Max(1,[int][Math]::Round($w*$scale))
        $y = [Math]::Max(1,[int][Math]::Round($h*$scale))
        $outW, $outH = $x, $y
        if ($Orientation -ge 5) { $outW, $outH = $y, $x }
        $matrix = switch ($Orientation) {
            2 { [System.Windows.Media.Matrix]::new(-1,0,0,1,$x,0) }
            3 { [System.Windows.Media.Matrix]::new(-1,0,0,-1,$x,$y) }
            4 { [System.Windows.Media.Matrix]::new(1,0,0,-1,0,$y) }
            5 { [System.Windows.Media.Matrix]::new(0,1,1,0,0,0) }
            6 { [System.Windows.Media.Matrix]::new(0,1,-1,0,$y,0) }
            7 { [System.Windows.Media.Matrix]::new(0,-1,-1,0,$y,$x) }
            8 { [System.Windows.Media.Matrix]::new(0,-1,1,0,0,$x) }
            default { [System.Windows.Media.Matrix]::Identity }
        }
        $drawing = [System.Windows.Media.DrawingVisual]::new()
        [System.Windows.Media.RenderOptions]::SetBitmapScalingMode($drawing,[System.Windows.Media.BitmapScalingMode]::HighQuality)
        $context = $drawing.RenderOpen()
        $context.PushTransform([System.Windows.Media.MatrixTransform]::new($matrix))
        $rect = [System.Windows.Rect]::new(0,0,$x,$y)
        $context.DrawRectangle([System.Windows.Media.Brushes]::White,$null,$rect)
        $context.DrawImage($info,$rect)
        $context.Pop()
        $context.Close()
        $target = [System.Windows.Media.Imaging.RenderTargetBitmap]::new(
            $outW,$outH,96,96,[System.Windows.Media.PixelFormats]::Pbgra32)
        $target.Render($drawing)
        $rgb = [System.Windows.Media.Imaging.FormatConvertedBitmap]::new(
            $target,[System.Windows.Media.PixelFormats]::Bgr24,$null,0)
        $png = [System.Windows.Media.Imaging.PngBitmapEncoder]::new()
        $png.Interlace = [System.Windows.Media.Imaging.PngInterlaceOption]::Off
        $png.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rgb))
        $out = [System.IO.MemoryStream]::new()
        $png.Save($out)
        $out.Position = 0
        $out.CopyTo([Console]::OpenStandardOutput())
        exit 0
    }
    $edge = if ($Detailed) { 2560 } else { 896 }
    if ($Workspace -and $Width) {
        if ($Left -lt 0 -or $Top -lt 0 -or $Width -lt 1 -or $Height -lt 1 -or
            $Left+$Width -gt $w -or $Top+$Height -gt $h) { exit 23 }
        $area = [System.Windows.Int32Rect]::new($Left,$Top,$Width,$Height)
        $inputImage = [System.Windows.Media.Imaging.CroppedBitmap]::new($info,$area)
        $ratio = [Math]::Min(1.0,[double]$edge/[Math]::Max($Width,$Height))
        $outW = [Math]::Max(1,[int][Math]::Round($Width*$ratio))
        $outH = [Math]::Max(1,[int][Math]::Round($Height*$ratio))
    } else {
        $source.Position = 0
        $inputImage = [System.Windows.Media.Imaging.BitmapImage]::new()
        $inputImage.BeginInit()
        $inputImage.CacheOption = [System.Windows.Media.Imaging.BitmapCacheOption]::OnLoad
        $inputImage.StreamSource = $source
        if ($w -ge $h) { $inputImage.DecodePixelWidth = [Math]::Min($edge, $w) }
        else { $inputImage.DecodePixelHeight = [Math]::Min($edge, $h) }
        $inputImage.EndInit()
        $outW,$outH = $inputImage.PixelWidth,$inputImage.PixelHeight
    }
    # A neutral matte keeps both white and black transparent icons visible.
    $drawing = [System.Windows.Media.DrawingVisual]::new()
    $context = $drawing.RenderOpen()
    $rect = [System.Windows.Rect]::new(0,0,$outW,$outH)
    $context.DrawRectangle([System.Windows.Media.Brushes]::Gainsboro,$null,$rect)
    $context.DrawImage($inputImage,$rect)
    $context.Close()
    $target = [System.Windows.Media.Imaging.RenderTargetBitmap]::new(
        $outW,$outH,96,96,[System.Windows.Media.PixelFormats]::Pbgra32)
    $target.Render($drawing)
    if ($Detailed) {
        # Preserve thin strokes on screen captures. Only the preview is persisted.
        $rgb = [System.Windows.Media.Imaging.FormatConvertedBitmap]::new(
            $target,[System.Windows.Media.PixelFormats]::Bgr24,$null,0)
        $encoder = [System.Windows.Media.Imaging.PngBitmapEncoder]::new()
        $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rgb))
        $detail = [System.IO.MemoryStream]::new()
        $encoder.Save($detail)
        if ($detail.Length -gt 3MB) {
            $detail = [System.IO.MemoryStream]::new()
            $encoder = [System.Windows.Media.Imaging.JpegBitmapEncoder]::new()
            $encoder.QualityLevel = 95
            $encoder.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($rgb))
            $encoder.Save($detail)
        }
        $shrink = 896.0/[Math]::Max($outW,$outH)
        if ($shrink -lt 1) {
            $target = [System.Windows.Media.Imaging.TransformedBitmap]::new(
                $rgb,[System.Windows.Media.ScaleTransform]::new($shrink,$shrink))
        }
    }
    $jpeg = [System.Windows.Media.Imaging.JpegBitmapEncoder]::new()
    $jpeg.QualityLevel = 90
    $jpeg.Frames.Add([System.Windows.Media.Imaging.BitmapFrame]::Create($target))
    $out = [System.IO.MemoryStream]::new()
    $jpeg.Save($out)
    $out.Position = 0
    $dest = [Console]::OpenStandardOutput()
    if ($Workspace) {
        $dest.Write([BitConverter]::GetBytes([int]$w),0,4)
        $dest.Write([BitConverter]::GetBytes([int]$h),0,4)
        if ($Detailed) {
            $dest.Write([BitConverter]::GetBytes([int]$detail.Length),0,4)
            $detail.Position = 0
            $detail.CopyTo($dest)
        }
    }
    $out.CopyTo($dest)
} catch { exit 21 }
