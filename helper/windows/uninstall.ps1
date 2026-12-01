# Removes the render helper task. Your films stay.
$ErrorActionPreference = "SilentlyContinue"
Stop-ScheduledTask -TaskName "ytstudio-render"
Unregister-ScheduledTask -TaskName "ytstudio-render" -Confirm:$false
Write-Host "render helper removed"
