# zombied — short command. Bare run = update check → serve → open browser.
param(
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$Rest
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Cmd = if ($Rest -and $Rest.Count -gt 0) { $Rest[0].ToLowerInvariant() } else { "" }
$ArgsRest = if ($Rest -and $Rest.Count -gt 1) { $Rest[1..($Rest.Count - 1)] } else { @() }

function Show-Help {
  @"
Zombied — browser 3D FPS (L4D mechanics demo)

Usage:
  zombied                 Update (ff-only), ensure deps, start server, open browser
  zombied start           Same as bare run
  zombied stop            Stop the Vite server on the configured port
  zombied restart         Stop then start
  zombied config          Add this folder's launcher to your user PATH
  zombied config --check  Report PATH / Node / deps without changing anything
  zombied uninstall       Remove the PATH entry (keeps the repo)
  zombied update          Fast-forward from origin/main|master if clean
  zombied verify          Typecheck + production build
  zombied --help          This help

Flags / env:
  --no-update / --skip-checks   Skip git update on launch
  ZOMBIED_NO_UPDATE=1             Same
  ZOMBIED_PORT=5173             Dev server port
  ZOMBIED_HOST=127.0.0.1        Bind address
"@ | Write-Host
}

function Get-Port {
  if ($env:ZOMBIED_PORT) { return [int]$env:ZOMBIED_PORT }
  return 5173
}

function Stop-Server {
  $port = Get-Port
  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  if (-not $conns) {
    Write-Host "No listener on port $port." -ForegroundColor DarkGray
    return
  }
  $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique
  foreach ($procId in $pids) {
    try {
      $p = Get-Process -Id $procId -ErrorAction Stop
      Write-Host "Stopping PID $procId ($($p.ProcessName)) on port $port"
      Stop-Process -Id $procId -Force
    } catch {
      Write-Host "Could not stop PID ${procId}: $($_.Exception.Message)" -ForegroundColor Yellow
    }
  }
}

function Install-Path {
  $launcherDir = $Root
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $parts = @()
  if ($userPath) { $parts = $userPath -split ";" | Where-Object { $_ -ne "" } }
  if ($parts -contains $launcherDir) {
    Write-Host "PATH already contains $launcherDir" -ForegroundColor Green
    return
  }
  $newPath = if ($userPath) { "$userPath;$launcherDir" } else { $launcherDir }
  [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
  $env:Path = "$env:Path;$launcherDir"
  Write-Host "Added to user PATH: $launcherDir" -ForegroundColor Green
  Write-Host "Open a new terminal to use 'zombied' everywhere." -ForegroundColor DarkGray
}

function Uninstall-Path {
  $launcherDir = $Root
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  if (-not $userPath) {
    Write-Host "User PATH empty; nothing to remove."
    return
  }
  $parts = $userPath -split ";" | Where-Object { $_ -ne "" -and $_.TrimEnd("\") -ne $launcherDir.TrimEnd("\") }
  $newPath = $parts -join ";"
  [Environment]::SetEnvironmentVariable("Path", $newPath, "User")
  Write-Host "Removed PATH entry for $launcherDir" -ForegroundColor Green
}

function Check-Config {
  Write-Host "Zombied config --check"
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($node) { Write-Host "[node       ] ok   $($node.Source) ($(node -v))" -ForegroundColor Green }
  else { Write-Host "[node       ] FAIL  not on PATH — https://nodejs.org" -ForegroundColor Red }

  $npm = Get-Command npm -ErrorAction SilentlyContinue
  if ($npm) { Write-Host "[npm        ] ok   $($npm.Source)" -ForegroundColor Green }
  else { Write-Host "[npm        ] FAIL  not on PATH" -ForegroundColor Red }

  $deps = Test-Path (Join-Path $Root "node_modules\three")
  if ($deps) { Write-Host "[deps       ] ok   node_modules present" -ForegroundColor Green }
  else { Write-Host "[deps       ] warn  run bare 'zombied' to install" -ForegroundColor Yellow }

  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $onPath = $userPath -and (($userPath -split ";") -contains $Root)
  if ($onPath) { Write-Host "[path       ] ok   $Root" -ForegroundColor Green }
  else { Write-Host "[path       ] warn  not on user PATH — run 'zombied config'" -ForegroundColor Yellow }

  $port = Get-Port
  $listening = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
  if ($listening) { Write-Host "[server     ] ok   listening on $port" -ForegroundColor Green }
  else { Write-Host "[server     ] warn  not running" -ForegroundColor Yellow }
}

function Run-Update {
  Set-Location $Root
  if (-not (Test-Path (Join-Path $Root ".git"))) {
    Write-Host "Not a git checkout; nothing to update."
    return
  }
  $branch = git rev-parse --abbrev-ref HEAD
  if ($branch -ne "main" -and $branch -ne "master") {
    Write-Host "On branch '$branch'; update only runs on main/master."
    return
  }
  if (git status --porcelain) {
    Write-Host "Working tree dirty; refusing update."
    return
  }
  git fetch origin $branch
  git merge --ff-only "origin/$branch"
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Fast-forward failed (diverged or unavailable)." -ForegroundColor Yellow
    return
  }
  npm install --no-fund --no-audit
}

function Run-Verify {
  Set-Location $Root
  Write-Host "npm run build"
  npm run build
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  Write-Host "verify ok" -ForegroundColor Green
}

switch ($Cmd) {
  { $_ -in @("", "start") } {
    & (Join-Path $PSScriptRoot "launch.ps1") @ArgsRest
  }
  "stop" { Stop-Server }
  "restart" {
    Stop-Server
    Start-Sleep -Milliseconds 400
    & (Join-Path $PSScriptRoot "launch.ps1") @ArgsRest
  }
  "config" {
    if ($ArgsRest -contains "--check") { Check-Config }
    else { Install-Path; Check-Config }
  }
  "uninstall" { Uninstall-Path }
  "update" { Run-Update }
  "verify" { Run-Verify }
  { $_ -in @("--help", "-h", "help") } { Show-Help }
  default {
    Write-Host "Unknown command: $Cmd" -ForegroundColor Red
    Show-Help
    exit 2
  }
}
