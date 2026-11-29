# UNTESTED. Starts the render helper at sign-in. Run in PowerShell from the repository folder.
$repo = (Get-Location).Path
$action = New-ScheduledTaskAction -Execute "node" -Argument "`"$repo\node_modules\tsx\dist\cli.mjs`" `"$repo\helper\render\main.ts`"" -WorkingDirectory $repo
Register-ScheduledTask -TaskName "ytstudio-render" -Action $action -Trigger (New-ScheduledTaskTrigger -AtLogOn) -Force
Start-ScheduledTask -TaskName "ytstudio-render"
