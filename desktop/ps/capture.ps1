# Saves what the foreground window shows, as a PNG, by copying those pixels from the screen.
# It reads the screen like any screenshot tool; it never opens or reads the game process.
# Borderless or windowed modes capture; exclusive fullscreen may come out black (use Steam's F12 there).
# Prints { path, process, width, height }.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File capture.ps1 -Out C:\...\shot.png
param([Parameter(Mandatory = $true)][string]$Out)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class QuestlineWindow {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out Rect rect);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  // DWMWA_EXTENDED_FRAME_BOUNDS: the window without its invisible resize border.
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attribute, out Rect rect, int size);
}
'@

# Physical pixels, whatever the display scaling.
$null = [QuestlineWindow]::SetProcessDPIAware()
$window = [QuestlineWindow]::GetForegroundWindow()
$rect = New-Object QuestlineWindow+Rect
if ([QuestlineWindow]::DwmGetWindowAttribute($window, 9, [ref]$rect, 16) -ne 0) {
  $null = [QuestlineWindow]::GetWindowRect($window, [ref]$rect)
}
$procId = 0
$null = [QuestlineWindow]::GetWindowThreadProcessId($window, [ref]$procId)
$process = (Get-Process -Id $procId -ErrorAction SilentlyContinue).ProcessName

$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
if ($width -le 0 -or $height -le 0) { throw 'The foreground window has no size.' }
$bitmap = New-Object System.Drawing.Bitmap $width, $height
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bitmap.Size)
$graphics.Dispose()
$bitmap.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bitmap.Dispose()

[ordered]@{ path = $Out; process = $process; width = $width; height = $height } | ConvertTo-Json -Compress
