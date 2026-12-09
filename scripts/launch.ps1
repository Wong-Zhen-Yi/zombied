# Shared launch path for Zombied (Windows).
# Stages print ok / warn / FAIL with timings. Window stays open on FAIL.

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Stage([string]$Name, [scriptblock]$Body) {
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  Write-Host -NoNewline ("[{0,-12}] " -f $Name)
  try {
    & $Body
    $sw.Stop()
    Write-Host ("ok   ({0:0}ms)" -f $sw.Elapsed.TotalMilliseconds) -ForegroundColor Green
  } catch {
    $sw.Stop()
    Write-Host ("FAIL ({0:0}ms)" -f $sw.Elapsed.TotalMilliseconds) -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    Write-Host "Fix the error above, then run zombied again." -ForegroundColor Yellow
    if ($Host.Name -eq "ConsoleHost") { Read-Host "Press Enter to close" | Out-Null }
    exit 1
  }
}

$SkipUpdate = $env:ZOMBIED_NO_UPDATE -eq "1" -or $args -contains "--no-update" -or $args -contains "--skip-checks"
$Port = if ($env:ZOMBIED_PORT) { [int]$env:ZOMBIED_PORT } else { 5173 }
$HostAddr = if ($env:ZOMBIED_HOST) { $env:ZOMBIED_HOST } else { "127.0.0.1" }
$Url = "http://${HostAddr}:${Port}/"

Write-Host "Zombied launcher" -ForegroundColor Cyan
Write-Host "repo  $Root"
Write-Host "url   $Url"
Write-Host ""

Stage "node" {
  $v = & node -v 2>$null
  if (-not $v) { throw "Node.js not found. Install from https://nodejs.org (LTS) and retry." }
  Write-Host -NoNewline "$v "
}

Stage "deps" {
  if (-not (Test-Path (Join-Path $Root "node_modules\three"))) {
    & npm install --no-fund --no-audit | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)." }
  } else {
    Write-Host -NoNewline "cached "
  }
}

if (-not $SkipUpdate) {
  Stage "update" {
    if (-not (Test-Path (Join-Path $Root ".git"))) {
      Write-Host -NoNewline "no-git "
      return
    }
    $branch = (git rev-parse --abbrev-ref HEAD 2>$null)
    if ($branch -ne "main" -and $branch -ne "master") {
      Write-Host -NoNewline "skip(branch=$branch) "
      return
    }
    $dirty = git status --porcelain 2>$null
    if ($dirty) {
      Write-Host -NoNewline "skip(dirty) "
      return
    }
    git fetch --quiet origin $branch 2>$null
    if ($LASTEXITCODE -ne 0) {
      Write-Host -NoNewline "offline "
      return
    }
    $local = git rev-parse HEAD
    $remote = git rev-parse "origin/$branch" 2>$null
    if (-not $remote -or $local -eq $remote) {
      Write-Host -NoNewline "current "
      return
    }
    git merge-base --is-ancestor HEAD "origin/$branch" 2>$null
    if ($LASTEXITCODE -ne 0) {
      Write-Host -NoNewline "skip(diverged) "
      return
    }
    git merge --ff-only "origin/$branch" | Out-Null
    Write-Host -NoNewline "ff "
    & npm install --no-fund --no-audit | Out-Host
  }
} else {
  Write-Host ("[{0,-12}] skip (flag)" -f "update")
}

Stage "port" {
  $inUse = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if ($inUse) {
    Write-Host -NoNewline "busy→reuse "
  } else {
    Write-Host -NoNewline "free "
  }
}

Stage "serve" {
  $listening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if (-not $listening) {
    $logDir = Join-Path $env:LOCALAPPDATA "Zombied\logs"
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    $log = Join-Path $logDir "vite.log"
    $arg = "run dev -- --host $HostAddr --port $Port"
    Start-Process -FilePath "npm.cmd" -ArgumentList $arg -WorkingDirectory $Root `
      -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $log
    $deadline = (Get-Date).AddSeconds(20)
    do {
      Start-Sleep -Milliseconds 200
      try {
        $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 1
        if ($r.StatusCode -ge 200 -and $r.StatusCode -lt 500) { break }
      } catch { }
    } while ((Get-Date) -lt $deadline)
    try {
      $null = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 2
    } catch {
      throw "Dev server did not become ready at $Url. See $log"
    }
  }
  Write-Host -NoNewline "ready "
}

Stage "open" {
  Start-Process $Url
  Write-Host -NoNewline "browser "
}

Write-Host ""
Write-Host "Playing at $Url — close the browser tab when done; server keeps running." -ForegroundColor Green
Write-Host "Stop server:  zombied stop   |   reinstall PATH: zombied config" -ForegroundColor DarkGray
