# Listens for one global hotkey and prints "hotkey" on each press, until the agent stops it.
# RegisterHotKey is a plain Windows API, as used by OBS or Discord: nothing touches the game.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File hotkey.ps1 -Key "Ctrl+F12"
param([string]$Key = 'Ctrl+F12')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -WarningAction SilentlyContinue -ReferencedAssemblies System.Windows.Forms -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Windows.Forms;

public class QuestlineHotkey : NativeWindow {
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr hWnd, int id, uint modifiers, uint key);
  const int WM_HOTKEY = 0x0312;
  const uint MOD_NOREPEAT = 0x4000;

  public QuestlineHotkey(uint modifiers, uint key) {
    CreateHandle(new CreateParams());
    if (!RegisterHotKey(Handle, 1, modifiers | MOD_NOREPEAT, key))
      throw new InvalidOperationException("This hotkey is already taken by another program.");
  }

  protected override void WndProc(ref Message m) {
    if (m.Msg == WM_HOTKEY) {
      Console.Out.WriteLine("hotkey");
      Console.Out.Flush();
    }
    base.WndProc(ref m);
  }
}
'@

$modifiers = 0
$keyName = $null
foreach ($part in $Key -split '\+') {
  switch ($part.Trim().ToLower()) {
    'alt' { $modifiers = $modifiers -bor 1 }
    'ctrl' { $modifiers = $modifiers -bor 2 }
    'control' { $modifiers = $modifiers -bor 2 }
    'shift' { $modifiers = $modifiers -bor 4 }
    'win' { $modifiers = $modifiers -bor 8 }
    default { $keyName = $part.Trim() }
  }
}
if (-not $keyName) { throw "No key in '$Key'." }
$vk = [uint32][System.Windows.Forms.Keys]::Parse([System.Windows.Forms.Keys], $keyName, $true)

$null = New-Object QuestlineHotkey ([uint32]$modifiers), $vk
[Console]::Out.WriteLine("ready $Key")
[Console]::Out.Flush()
[System.Windows.Forms.Application]::Run()
