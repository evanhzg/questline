# Shows a Windows notification. Clicking it opens -Url in the browser.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File toast.ps1 -Title "..." -Body "..." [-Url https://...]
param([string]$Title = 'Questline', [string]$Body = '', [string]$Url = '')
$ErrorActionPreference = 'Stop'
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]

function Esc([string]$s) { [Security.SecurityElement]::Escape($s) }
$launch = if ($Url) { " activationType=`"protocol`" launch=`"$(Esc $Url)`"" } else { '' }
$xml = "<toast$launch><visual><binding template=`"ToastGeneric`"><text>$(Esc $Title)</text><text>$(Esc $Body)</text></binding></visual></toast>"
$doc = New-Object Windows.Data.Xml.Dom.XmlDocument
$doc.LoadXml($xml)
# Windows only shows toasts from a registered app; PowerShell's own id is always registered.
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show(
  [Windows.UI.Notifications.ToastNotification]::new($doc))
