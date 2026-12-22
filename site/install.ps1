<#
SPDX-License-Identifier: GPL-3.0-or-later
luno, Copyright (C) 2026 luno contributors. Free software under the GNU General Public License,
version 3 or later, without any warranty: see LICENSE or https://www.gnu.org/licenses/.

Installs luno on Windows: finds the version for this computer, checks the download, and opens its installer,
which shows the terms and how to start.

    irm https://thebrowserluno.vercel.app/install.ps1 | iex

LUNO_AGREE=1 in the environment: you have read https://thebrowserluno.vercel.app/terms.html and agree; it installs without asking.
#>
& {
  $ErrorActionPreference = 'Stop'
  $files = if ($env:LUNO_FILES) { $env:LUNO_FILES } else { 'https://github.com/pxdns/luno/releases/latest/download' }
  # Written in plain letters, because Windows PowerShell may misread any others.
  $art = @'
         ........
     ..############..
   .##################.
  .####################.
 .######################.     ##
 #############''  .######     ##  ..  ..  .....    ....
 ###########' .##########     ##  ##  ##  ##''##  ##''##
 #######''  .############     ##  ##  ##  ##  ##  ##  ##
 '#### ...###''''######'      ##  '#####  ##  ##  '####'
  '###. '###########''
   '####..  ''''''  ..'
     ''############''
         ''''''''
'@
  $art = $art.Replace('#', [string][char]0x2588).Replace("'", [string][char]0x2580).Replace('.', [string][char]0x2584)
  function Good($words) { Write-Host '  + ' -ForegroundColor Green -NoNewline; Write-Host $words }
  function Step($words) { Write-Host '  > ' -ForegroundColor Cyan -NoNewline; Write-Host $words }
  $fade = 'White', 'White', 'Cyan', 'Cyan', 'Cyan', 'Cyan', 'Cyan', 'Blue', 'Blue', 'Blue', 'Blue', 'DarkBlue', 'DarkBlue'
  Write-Host ''
  $row = 0
  foreach ($line in $art -split "`r?`n") {
    $line = $line.PadRight(26)
    Write-Host $line.Substring(0, 26) -ForegroundColor $fade[$row++] -NoNewline
    Write-Host $line.Substring(26) -ForegroundColor White
  }
  Write-Host ''

  $work = Join-Path ([IO.Path]::GetTempPath()) ('luno-' + [guid]::NewGuid().ToString('N'))
  try {
    # The machine's own word for its processor; a program may run as another kind.
    $cpu = (Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Session Manager\Environment').PROCESSOR_ARCHITECTURE
    $name = switch ($cpu) { 'AMD64' { 'x64' } 'ARM64' { 'arm64' } default { throw "luno is made for x64 and ARM64 computers. This one is $cpu." } }
    Good "This computer is Windows, $name."
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    New-Item -ItemType Directory $work | Out-Null
    $file = "luno-windows-$name.msi"
    $msi = Join-Path $work $file
    Step "Loading $file (about 100 MB)"
    $web = New-Object Net.WebClient
    $web.DownloadFile("$files/$file", $msi)
    $web.DownloadFile("$files/SHA256SUMS", "$work\SHA256SUMS")
    $line = Get-Content "$work\SHA256SUMS" | Where-Object { ($_ -split '\s+\*?')[1] -eq $file }
    if (-not $line -or ($line -split '\s+')[0] -ne (Get-FileHash $msi -Algorithm SHA256).Hash) { throw 'The download is not the file that was published.' }
    Good 'It is the file that was published.'
    if ($env:LUNO_AGREE -eq '1') { Step 'Installing'; $how = '/qn' } else { Step 'Its installer opens now, with the terms first.'; $how = '/qf' }
    $done = Start-Process msiexec -ArgumentList '/i', "`"$msi`"", $how -Wait -PassThru
    if ($done.ExitCode -eq 1602) { throw 'You closed the installer.' }
    if ($done.ExitCode -notin 0, 3010) { throw "Windows could not install it (code $($done.ExitCode))." }
    Write-Host "`n  luno is installed.`n" -ForegroundColor Green
    Write-Host '  1  Open luno from the Start menu or the desktop.'
    Write-Host '  2  The first time, it shows you around, and can bring your things from another browser.'
    Write-Host "  3  Something wrong? https://github.com/pxdns/luno/issues`n"
  } catch {
    Write-Host "`n  x $($_.Exception.Message) luno was not installed.`n" -ForegroundColor Red
    $global:LASTEXITCODE = 1
  } finally {
    Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
  }
}
