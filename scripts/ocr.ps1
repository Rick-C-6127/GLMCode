#requires -Version 5.1
# Binary stdin, UTF-8 text stdout. Codes are translated by lib/ocr.mjs.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$failureCode = 10
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $ocrType = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
    $resultType = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]
    $decoderType = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
    $bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime]
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
        $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    } | Select-Object -First 1
    function Wait-OcrOperation($Operation, [Type]$ResultType) {
        $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
        $task.GetAwaiter().GetResult()
    }

    # The Simplified Chinese recognizer also handles Latin text in mixed screenshots.
    $languages = @($ocrType::AvailableRecognizerLanguages)
    $language = $languages | Where-Object LanguageTag -Like 'zh-Hans*' | Select-Object -First 1
    if (-not $language) { $language = $languages | Where-Object LanguageTag -Like 'zh*' | Select-Object -First 1 }
    if (-not $language) { $language = $languages | Where-Object LanguageTag -Like 'en*' | Select-Object -First 1 }
    if (-not $language) { exit 11 }
    $engine = $ocrType::TryCreateFromLanguage($language)
    if (-not $engine) { exit 11 }

    $failureCode = 12
    $stream = New-Object System.IO.MemoryStream
    [Console]::OpenStandardInput().CopyTo($stream)
    $stream.Position = 0
    $inputStream = [IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($stream)
    $decoder = Wait-OcrOperation ($decoderType::CreateAsync($inputStream)) $decoderType
    $max = $ocrType::MaxImageDimension
    if ($decoder.PixelWidth -gt $max -or $decoder.PixelHeight -gt $max -or
        [long]$decoder.PixelWidth * $decoder.PixelHeight -gt 25000000) { exit 13 }
    $bitmap = Wait-OcrOperation ($decoder.GetSoftwareBitmapAsync(
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
        [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied
    )) $bitmapType
    $failureCode = 14
    $result = Wait-OcrOperation ($engine.RecognizeAsync($bitmap)) $resultType
    $lines = foreach ($line in $result.Lines) { $line.Text }
    [Console]::Out.Write(($lines -join "`n"))
} catch {
    exit $failureCode
} finally {
    if ($bitmap) { $bitmap.Dispose() }
    if ($inputStream) { $inputStream.Dispose() }
    if ($stream) { $stream.Dispose() }
}
