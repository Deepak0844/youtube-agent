# Removes the render helper task. Your films stay.
$ErrorActionPreference = "SilentlyContinue"
Stop-ScheduledTask -TaskName "aistudio-render"
Unregister-ScheduledTask -TaskName "aistudio-render" -Confirm:$false
Write-Host "render helper removed"
