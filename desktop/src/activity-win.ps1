# Windows: once every few seconds, one line of JSON with the programs that run and what plays.
# Started by activity.js and ends together with Dialog. It only reads; nothing is saved or sent from here.
param([int]$Parent)
$ErrorActionPreference = "SilentlyContinue"
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Wait-For($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); if ($t.Wait(3000)) { $t.Result } }
$mt = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$pt = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$manager = $null; if ($mt) { $manager = Wait-For ($mt::RequestAsync()) $mt }
Add-Type -Namespace Dlg -Name Win -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int p);'
$steam = (Get-ItemProperty "HKCU:\Software\Valve\Steam").SteamPath
$epoch = New-Object DateTime 1970, 1, 1, 0, 0, 0, ([DateTimeKind]::Utc); $win = $env:WINDIR; $round = 0
while (Get-Process -Id $Parent) {
  $out = @{ steam = "$steam"; media = @() }
  if ($manager) {
    foreach ($s in $manager.GetSessions()) {
      if ("$($s.GetPlaybackInfo().PlaybackStatus)" -ne "Playing") { continue }
      $m = Wait-For ($s.TryGetMediaPropertiesAsync()) $pt; $l = $s.GetTimelineProperties(); $pos = $l.Position.TotalMilliseconds
      if ($l.LastUpdatedTime.Year -gt 2000) { $pos += ([DateTimeOffset]::Now - $l.LastUpdatedTime).TotalMilliseconds }
      $out.media += @{ app = "$($s.SourceAppUserModelId)"; title = "$($m.Title)"; artist = "$($m.Artist)"; album = "$($m.AlbumTitle)"; pos = [long]$pos; len = [long]$l.EndTime.TotalMilliseconds }
    }
  }
  if ($round % 2 -eq 0) {
    $front = 0; [void][Dlg.Win]::GetWindowThreadProcessId([Dlg.Win]::GetForegroundWindow(), [ref]$front); $out.front = $front
    $out.procs = @(Get-Process | Where-Object { $_.SessionId -gt 0 -and -not ($_.Path -and $_.Path.StartsWith($win, "OrdinalIgnoreCase")) } | ForEach-Object {
      $exe = $_.Path; if (-not $exe) { $exe = $_.ProcessName + ".exe" }
      $start = 0; if ($_.StartTime) { $start = [long]($_.StartTime.ToUniversalTime() - $epoch).TotalMilliseconds }
      $cmd = ""; if ($_.ProcessName -match "^javaw?$") { $cmd = "$((Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)").CommandLine)" }
      @{ pid = $_.Id; exe = "$exe"; start = $start; cmd = $cmd; win = ($_.MainWindowHandle -ne 0) } })
  }
  [Console]::Out.WriteLine((ConvertTo-Json $out -Compress -Depth 4)); [Console]::Out.Flush()
  $round++; Start-Sleep -Seconds 5
}
