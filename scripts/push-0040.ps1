# push-0040.ps1: push Ballad's migration 0040 (a Co-GM runs the table) to the live Supabase project, and only that
# (docs/shared-table.md, Going live 2).
#
#   powershell -ExecutionPolicy Bypass -File scripts\push-0040.ps1
#
# It asks the Supabase CLI what the live project is missing (a dry run, which changes nothing):
#   - only 0040: it shows it, and pushes it if you type PUSH.
#   - 0040 and others (the suite's folder is on a branch with newer migrations, say): it pushes 0040 alone, from a
#     temporary copy of the suite's main branch, which it removes afterward. The others stay unpushed.
#   - not 0040: it says the project already has it, and stops.
# It never repairs the migration history; if the CLI suggests that, stop and ask.

param(
  # The suite's repository: next to Ballad's by default.
  [string]$Suite = (Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'Monospace-Suite_Electron')
)

$ErrorActionPreference = 'Stop'
$Name = '0040_ballad_cogm_runs_table.sql'

function Stop-With([string]$message) {
  Write-Host $message -ForegroundColor Red
  exit 1
}

# The migrations a dry run in a folder says it would push (file names), or $null if the dry run failed.
function Get-Pending([string]$folder) {
  Push-Location $folder
  try {
    $out = (& supabase db push --remote --dry-run 2>&1 | Out-String)
    $code = $LASTEXITCODE
  }
  finally { Pop-Location }
  Write-Host $out
  if ($code -ne 0) { return $null }
  return @([regex]::Matches($out, '\d{4,14}_[A-Za-z0-9_]+\.sql') | ForEach-Object { $_.Value } | Select-Object -Unique)
}

function Push-From([string]$folder) {
  $answer = Read-Host "Type PUSH to apply $Name to the live project (anything else stops here)"
  if ($answer -cne 'PUSH') {
    Write-Host 'Stopped. Nothing was pushed.'
    return $false
  }
  Push-Location $folder
  try { & supabase db push --remote; $code = $LASTEXITCODE }
  finally { Pop-Location }
  if ($code -ne 0) {
    Write-Host 'The push failed. A migration runs in a transaction, so a failed one left nothing behind.' -ForegroundColor Red
    return $false
  }
  Write-Host "Pushed. The live project has $Name." -ForegroundColor Green
  return $true
}

if (-not (Test-Path (Join-Path $Suite 'supabase\migrations'))) { Stop-With "No supabase\migrations folder in $Suite. Pass -Suite <the suite's folder>." }
if (-not (Get-Command supabase -ErrorAction SilentlyContinue)) { Stop-With 'The Supabase CLI (supabase) is not on the PATH.' }
if (-not (Test-Path (Join-Path $Suite 'supabase\.temp\project-ref'))) { Stop-With "The CLI isn't linked to the project in $Suite. Run 'supabase link' there once, then run this again." }
if (-not (Test-Path (Join-Path $Suite "supabase\migrations\$Name"))) { Stop-With "$Name isn't in $Suite\supabase\migrations. Is the suite's folder on a branch without it?" }

Write-Host "Suite repository: $Suite (branch $(git -C $Suite branch --show-current))" -ForegroundColor Cyan
Write-Host ''
Write-Host 'What the live project is missing (dry run, nothing changes):' -ForegroundColor Cyan
$pending = Get-Pending $Suite
if ($null -eq $pending) {
  Stop-With "The dry run failed, so nothing was pushed. If it says a migration is missing or out of order, don't repair the history: ask first."
}
if ($pending -notcontains $Name) {
  Write-Host "$Name isn't on the list: the live project already has it. Nothing to do." -ForegroundColor Green
  exit 0
}

if ($pending.Count -eq 1) {
  if (Push-From $Suite) { exit 0 } else { exit 1 }
}

# 0040 and others: push 0040 alone, from a temporary copy of the suite's main branch.
$others = @($pending | Where-Object { $_ -ne $Name })
Write-Host "The live project is also missing: $($others -join ', ')." -ForegroundColor Yellow
Write-Host "This script pushes only $Name, from a temporary copy of the suite's main branch. The others stay unpushed." -ForegroundColor Yellow

git -C $Suite cat-file -e "main:supabase/migrations/$Name" 2>$null
if ($LASTEXITCODE -ne 0) { Stop-With "The suite's main branch doesn't have $Name. Nothing was pushed." }

$copy = Join-Path ([System.IO.Path]::GetTempPath()) ("suite-main-" + [System.Guid]::NewGuid().ToString('N').Substring(0, 8))
git -C $Suite worktree add --detach $copy main | Out-Null
if ($LASTEXITCODE -ne 0) { Stop-With 'Could not make the temporary copy. Nothing was pushed.' }
try {
  # The CLI's link to the project (which project, never a password) lives in supabase\.temp, which git doesn't track.
  Copy-Item (Join-Path $Suite 'supabase\.temp') (Join-Path $copy 'supabase\.temp') -Recurse -Force

  Write-Host ''
  Write-Host "What would be applied from main (dry run, nothing changes):" -ForegroundColor Cyan
  $fromMain = Get-Pending $copy
  if ($null -eq $fromMain) {
    Write-Host 'The dry run from main failed, so nothing was pushed.' -ForegroundColor Red
    Write-Host "Most likely the live project already has a migration newer than main's (one of: $($others -join ', '))." -ForegroundColor Red
    Write-Host "Then push from the suite's own folder instead: scripts\push-suite-migrations.ps1 (read its list first)." -ForegroundColor Red
    exit 1
  }
  if ($fromMain.Count -ne 1 -or $fromMain[0] -ne $Name) {
    Write-Host "From main the list isn't $Name alone ($($fromMain -join ', ')), so nothing was pushed." -ForegroundColor Red
    Write-Host 'Use scripts\push-suite-migrations.ps1 and read its list, or ask first.' -ForegroundColor Red
    exit 1
  }
  if (Push-From $copy) { exit 0 } else { exit 1 }
}
finally {
  git -C $Suite worktree remove --force $copy 2>$null | Out-Null
  if (Test-Path $copy) { Remove-Item $copy -Recurse -Force -Confirm:$false }
  git -C $Suite worktree prune | Out-Null
}
