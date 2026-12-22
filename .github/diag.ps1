Add-Type -AssemblyName System.Windows.Forms, System.Drawing
function Shot($n) { $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $b.Size); $i.Save("$PWD\shots\$n.png") }
(New-Object -ComObject Shell.Application).MinimizeAll()
$p = Start-Process msiexec -ArgumentList '/i', "$PWD\dist\luno-windows-x64.msi", '/l*v', "$PWD\shots\msi.log" -PassThru
Start-Sleep 12; Shot 1
$w = New-Object -ComObject WScript.Shell; $w.AppActivate('luno Setup')
$w.SendKeys('%a'); Start-Sleep 2; Shot 2
$w.SendKeys('%i'); Start-Sleep 20; Shot 3
$w.AppActivate('luno Setup'); $w.SendKeys('%f'); Start-Sleep 6; Shot 4
"msiexec ended: $($p.HasExited) $($p.ExitCode); opened: $((Get-Process luno -ErrorAction SilentlyContinue).Path)"
# 2
