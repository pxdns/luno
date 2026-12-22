<#
SPDX-License-Identifier: GPL-3.0-or-later
luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

For Windows that warns about luno's installer. It looks for luno in your Downloads, on your desktop and where it is installed,
checks that an installer is the very file that was published, and takes off the mark "this came from the internet" (Unblock-File).
That mark is why Windows warns about apps without a paid certificate. No setting of Windows is changed, and no other file.

    irm https://thebrowserluno.vercel.app/fix/fix.ps1 | iex

LUNO_YES=1 in the environment: do not ask.
#>
& {
  $ErrorActionPreference = 'Stop'
  $files = if ($env:LUNO_FILES) { $env:LUNO_FILES } else { 'https://github.com/pxdns/luno/releases/latest/download' }
  function Good($words) { Write-Host '  + ' -ForegroundColor Green -NoNewline; Write-Host $words }
  function Held($path) { [bool](Get-Item -LiteralPath $path -Stream Zone.Identifier -ErrorAction SilentlyContinue) }
  Write-Host ''
  try {
    $downloads = (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path
    $places = @($downloads, [Environment]::GetFolderPath('Desktop')) | Where-Object { $_ -and (Test-Path -LiteralPath $_) }
    $installers = @($places | ForEach-Object { Get-ChildItem -LiteralPath $_ -Filter 'luno-windows-*.msi' -File })
    $home_of_luno = Join-Path $(if ($env:ProgramW6432) { $env:ProgramW6432 } else { $env:ProgramFiles }) 'luno'
    $installed = @()
    if (Test-Path -LiteralPath "$home_of_luno\luno-bin.exe") {
      Good "luno is installed in $home_of_luno."
      $installed = @(Get-ChildItem -LiteralPath $home_of_luno -Recurse -File | Where-Object { Held $_.FullName })
    }
    if (-not $installers -and -not (Test-Path -LiteralPath "$home_of_luno\luno-bin.exe")) {
      throw 'No luno was found in Downloads, on the desktop or among your programs. Get it at https://thebrowserluno.vercel.app/#get'
    }
    $true_ones = @()
    if ($installers) {
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      $sums = (New-Object Net.WebClient).DownloadString("$files/SHA256SUMS").ToUpper()
      foreach ($file in $installers) {
        if ($sums.Contains((Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash)) {
          Good "$($file.FullName) is the file that was published."
          $true_ones += $file
        } else {
          Write-Host "  x $($file.FullName) is not the newest published file, so it stays as it is." -ForegroundColor Yellow
        }
      }
    }
    $held = @($true_ones | Where-Object { Held $_.FullName }) + $installed
    if (-not $held) {
      if ($installers -and -not $true_ones) { throw 'Nothing was changed. Download luno again at https://thebrowserluno.vercel.app/#get' }
      Good 'Windows is not holding luno back. There is nothing to fix.'
      Write-Host ''
      return
    }
    Write-Host "`n  Windows warns about luno because it came from the internet and has no paid certificate."
    Write-Host "  This takes that mark off luno's own files ($($held.Count)), and off nothing else.`n"
    if ($env:LUNO_YES -ne '1') {
      Write-Host '  Do that? ' -ForegroundColor Yellow -NoNewline
      if ((Read-Host '[y/N]') -notmatch '^(y|yes)$') { throw 'Nothing was changed.' }
    }
    foreach ($file in $held) { Unblock-File -LiteralPath $file.FullName }
    if ($held | Where-Object { Held $_.FullName }) { throw 'Windows did not allow it. Open PowerShell as administrator and run this again.' }
    Good 'Done. Open luno, or its installer, as usual.'
    Write-Host ''
  } catch {
    Write-Host "`n  x $($_.Exception.Message)`n" -ForegroundColor Red
    $global:LASTEXITCODE = 1
  }
}
