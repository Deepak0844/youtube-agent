# Installs the render helper for the person running it (no administrator rights needed in most setups). Safe to run again.
# NOT YET TRIED ON A REAL WINDOWS PC. Run from the repository folder: npm run helper:install:windows
$ErrorActionPreference = "Stop"
$Repo = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
function Fail($msg) { Write-Host "x $msg" -ForegroundColor Red; exit 1 }

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail "Node 22 is needed" }
if ([int](node -p "process.versions.node.split('.')[0]") -lt 22) { Fail "Node 22 is needed (found $(node -v))" }
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { Fail "ffmpeg 7 or newer is needed (winget install Gyan.FFmpeg)" }
$ffmpegLine = (ffmpeg -version | Select-Object -First 1)
if ($ffmpegLine -notmatch 'version n?(\d+)' -or [int]$Matches[1] -lt 7) { Fail "ffmpeg 7 or newer is needed ($ffmpegLine)" }
$envFile = Join-Path $Repo ".env"
if (-not (Test-Path $envFile)) { Fail "no .env in $Repo : start the studio once with npm run compose:up" }
if (-not (Select-String -Path $envFile -Pattern '^RENDER_HELPER_TOKEN=' -Quiet)) { Fail "no RENDER_HELPER_TOKEN in .env: run npm run compose:up again" }

Write-Host "-> drawing tools and headless Chrome"
Push-Location $Repo
try {
  npm ci --no-audit --no-fund; if ($LASTEXITCODE -ne 0) { Fail "npm ci failed" }
  npm run mango:setup; if ($LASTEXITCODE -ne 0) { Fail "npm run mango:setup failed" }
  node (Join-Path $Repo "engine-kit\mango\node_modules\playwright-core\cli.js") install chromium-headless-shell
  if ($LASTEXITCODE -ne 0) { Fail "installing headless Chrome failed" }
} finally { Pop-Location }

Write-Host "-> start at sign-in"
$node = (Get-Command node).Source
$arg = "`"$Repo\node_modules\tsx\dist\cli.mjs`" --tsconfig `"$Repo\tsconfig.json`" `"$Repo\helper\render\main.ts`""
$action = New-ScheduledTaskAction -Execute $node -Argument $arg -WorkingDirectory $Repo
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
try {
  Stop-ScheduledTask -TaskName "ytstudio-render" -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName "ytstudio-render" -Confirm:$false -ErrorAction SilentlyContinue
  Register-ScheduledTask -TaskName "aistudio-render" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
} catch { Fail "could not register the task ($($_.Exception.Message)). Try again from PowerShell opened as administrator." }
Start-ScheduledTask -TaskName "aistudio-render"
Write-Host "render helper installed. Remove it with: npm run helper:uninstall:windows"
