# Reads one screenshot. Prints a JSON object, in the image's own pixels:
#   { width, height, language, lines: [{ text, x, y, w, h }], counters: [{ text, x, y, w, h, conf, sure }], tesseract }
# Lines come from Windows' built-in OCR (Windows.Media.Ocr), which reads the game's labels well.
# Counters ("23/50") come from Tesseract, which Windows OCR misses in MW4's font. Nothing here touches the game.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File read.ps1 -Path C:\shots\a.png [-Tesseract C:\...\tesseract.exe]
param(
  [Parameter(Mandatory = $true)][string]$Path,
  [string]$Tesseract = 'C:\Program Files\Tesseract-OCR\tesseract.exe'
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]

# --- Lines: Windows OCR ---------------------------------------------------------------------------

# WinRT calls are asynchronous; PowerShell 5.1 waits on them through AsTask.
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
  $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Op($op, [Type]$type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
  $null = $task.Wait(-1)
  $task.Result
}

# English first: the game's menus are read in English whatever the Windows language.
$language = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages |
  Where-Object { $_.LanguageTag -like 'en*' } | Select-Object -First 1
$engine = if ($language) { [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language) }
          else { [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages() }
if (-not $engine) { throw 'No OCR language is installed (Settings > Time & language > Language).' }

# A .NET stream opens any path, WSL and network paths included, where StorageFile does not.
$file = [System.IO.File]::OpenRead($Path)
$stream = [System.IO.WindowsRuntimeStreamExtensions]::AsRandomAccessStream($file)
$decoder = Wait-Op ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$width = [int]$decoder.PixelWidth
$height = [int]$decoder.PixelHeight
# Small condensed fonts read better a little larger; the engine refuses images past MaxImageDimension.
$scale = [Math]::Min(1.5, [Windows.Media.Ocr.OcrEngine]::MaxImageDimension / [Math]::Max($width, $height))
$transform = New-Object Windows.Graphics.Imaging.BitmapTransform
$transform.ScaledWidth = [uint32][Math]::Floor($width * $scale)
$transform.ScaledHeight = [uint32][Math]::Floor($height * $scale)
$transform.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
$bitmap = Wait-Op ($decoder.GetSoftwareBitmapAsync(
    [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
    [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied,
    $transform,
    [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
    [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
$result = Wait-Op ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
$stream.Dispose()
$file.Dispose()

$lines = foreach ($line in $result.Lines) {
  $rects = $line.Words | ForEach-Object { $_.BoundingRect }
  $x = ($rects | Measure-Object -Property X -Minimum).Minimum
  $y = ($rects | Measure-Object -Property Y -Minimum).Minimum
  $right = ($rects | ForEach-Object { $_.X + $_.Width } | Measure-Object -Maximum).Maximum
  $bottom = ($rects | ForEach-Object { $_.Y + $_.Height } | Measure-Object -Maximum).Maximum
  [ordered]@{
    text = $line.Text
    x = [int]($x / $scale); y = [int]($y / $scale)
    w = [int](($right - $x) / $scale); h = [int](($bottom - $y) / $scale)
  }
}

# --- Counters: Tesseract ----------------------------------------------------------------------------

$counters = @()
$haveTesseract = Test-Path -LiteralPath $Tesseract
if ($haveTesseract) {
  # Light text on dark menus: a grey, inverted copy at about 2560 pixels wide reads best.
  $k = 2560 / $width
  $source = [System.Drawing.Bitmap]::FromFile($Path)
  $prep = New-Object System.Drawing.Bitmap ([int]($width * $k)), ([int]($height * $k))
  $g = [System.Drawing.Graphics]::FromImage($prep)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $m = New-Object System.Drawing.Imaging.ColorMatrix
  $m.Matrix00 = -0.3; $m.Matrix01 = -0.3; $m.Matrix02 = -0.3
  $m.Matrix10 = -0.59; $m.Matrix11 = -0.59; $m.Matrix12 = -0.59
  $m.Matrix20 = -0.11; $m.Matrix21 = -0.11; $m.Matrix22 = -0.11
  $m.Matrix33 = 1; $m.Matrix40 = 1; $m.Matrix41 = 1; $m.Matrix42 = 1; $m.Matrix44 = 1
  $attributes = New-Object System.Drawing.Imaging.ImageAttributes
  $attributes.SetColorMatrix($m)
  $g.DrawImage($source, (New-Object System.Drawing.Rectangle 0, 0, $prep.Width, $prep.Height),
    0, 0, $width, $height, [System.Drawing.GraphicsUnit]::Pixel, $attributes)
  $g.Dispose()
  $source.Dispose()

  $base = Join-Path ([IO.Path]::GetTempPath()) ("questline-ocr-" + [Guid]::NewGuid().ToString('N'))
  $prep.Save("$base.png", [System.Drawing.Imaging.ImageFormat]::Png)
  try {
    # Sparse text, digits and slashes only; one run writes words (tsv) and characters (box).
    & $Tesseract "$base.png" $base --psm 11 -c tessedit_char_whitelist=0123456789/ tsv makebox 2>$null | Out-Null
    $imgH = $prep.Height
    $chars = foreach ($row in (Get-Content -LiteralPath "$base.box" -ErrorAction SilentlyContinue)) {
      $p = $row -split ' '
      if ($p.Count -lt 5) { continue }
      # Box files count y from the bottom.
      [pscustomobject]@{ c = $p[0]; left = [int]$p[1]; right = [int]$p[3]; top = $imgH - [int]$p[4]; bottom = $imgH - [int]$p[2] }
    }
    # MW4 writes zero with a slash, and Tesseract reads it as 6. A zero has a stroke down its right side
    # in the upper part of the glyph; a 6 does not. Returns the share of dark pixels there.
    function Get-RightInk($ch) {
      $w = $ch.right - $ch.left; $h = $ch.bottom - $ch.top
      $ink = 0; $n = 0
      for ($x = [int]($ch.left + $w * 0.65); $x -lt $ch.right; $x++) {
        for ($y = [int]($ch.top + $h * 0.2); $y -le [int]($ch.top + $h * 0.42); $y++) {
          if ($x -lt 0 -or $y -lt 0 -or $x -ge $prep.Width -or $y -ge $imgH) { continue }
          $c = $prep.GetPixel($x, $y)
          $n++
          if (($c.R * 0.3 + $c.G * 0.59 + $c.B * 0.11) -lt 128) { $ink++ }
        }
      }
      if ($n -eq 0) { return 0.5 }
      $ink / $n
    }
    $rows = Import-Csv -LiteralPath "$base.tsv" -Delimiter "`t" -ErrorAction SilentlyContinue
    $counters = @(foreach ($r in $rows) {
      if ($r.level -ne '5' -or $r.text -notmatch '^\d{1,4}/\d{1,4}$') { continue }
      $left = [int]$r.left; $top = [int]$r.top; $right = $left + [int]$r.width; $bottom = $top + [int]$r.height
      $inside = @($chars | Where-Object {
        $cx = ($_.left + $_.right) / 2; $cy = ($_.top + $_.bottom) / 2
        $cx -ge $left -and $cx -le $right -and $cy -ge $top -and $cy -le $bottom
      } | Sort-Object left)
      $text = $r.text
      $sure = $true
      if ($inside.Count -eq $text.Length) {
        $fixed = for ($i = 0; $i -lt $inside.Count; $i++) {
          $ch = $text[$i]
          if ($ch -eq '6') {
            $ink = Get-RightInk $inside[$i]
            if ($ink -ge 0.25 -and $ink -le 0.5) { $sure = $false }
            if ($ink -gt 0.4) { '0' } else { '6' }
          } else { $ch }
        }
        $text = -join $fixed
      } elseif ($text -match '6') {
        $sure = $false
      }
      [ordered]@{
        text = $text
        x = [int]($left / $k); y = [int]($top / $k); w = [int]([int]$r.width / $k); h = [int]([int]$r.height / $k)
        conf = [Math]::Round([double]$r.conf)
        sure = $sure -and [double]$r.conf -ge 60
      }
    })
  } finally {
    $prep.Dispose()
    Remove-Item -LiteralPath "$base.png", "$base.tsv", "$base.box" -ErrorAction SilentlyContinue
  }
}

[ordered]@{
  width = $width
  height = $height
  language = $engine.RecognizerLanguage.LanguageTag
  lines = @($lines)
  counters = @($counters)
  tesseract = $haveTesseract
} | ConvertTo-Json -Depth 4 -Compress
