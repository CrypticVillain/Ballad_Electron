# push-suite-migrations.ps1: push the suite's new database migrations to the live Supabase project
# (docs/shared-table.md, Going live 2). Ballad's are the files named NNNN_ballad_... in
# Monospace-Suite_Electron\supabase\migrations.
#
#   powershell -ExecutionPolicy Bypass -File scripts\push-suite-migrations.ps1
#
# It lists what would be applied (a dry run, which changes nothing), and applies it only if you type PUSH.
# The Supabase CLI pushes every migration the live project doesn't have yet, not only Ballad's: read the list.
# It never repairs the migration history; if the CLI suggests that, stop and ask.

param(
  # The suite's repository: next to Ballad's by default.
  [string]$Suite = (Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) 'Monospace-Suite_Electron')
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path (Join-Path $Suite 'supabase\migrations'))) {
  Write-Host "No supabase\migrations folder in $Suite. Pass -Suite <the suite's folder>." -ForegroundColor Red
  exit 1
}
if (-not (Get-Command supabase -ErrorAction SilentlyContinue)) {
  Write-Host 'The Supabase CLI (supabase) is not on the PATH.' -ForegroundColor Red
  exit 1
}
if (-not (Test-Path (Join-Path $Suite 'supabase\.temp\project-ref'))) {
  Write-Host "The CLI isn't linked to the project in $Suite. Run 'supabase link' there once, then run this again." -ForegroundColor Red
  exit 1
}

Push-Location $Suite
try {
  $branch = (git branch --show-current)
  Write-Host "Suite repository: $Suite" -ForegroundColor Cyan
  Write-Host "Branch: $branch" -ForegroundColor Cyan
  if ($branch -ne 'main') {
    Write-Host "Not on main: migrations that exist only on '$branch' would be pushed too. Check the list below." -ForegroundColor Yellow
  }
  $dirty = (git status --porcelain -- supabase/migrations)
  if ($dirty) {
    Write-Host 'Uncommitted changes in supabase\migrations:' -ForegroundColor Yellow
    $dirty | ForEach-Object { Write-Host "  $_" -ForegroundColor Yellow }
  }

  Write-Host ''
  Write-Host "Ballad's migrations in this checkout:" -ForegroundColor Cyan
  Get-ChildItem 'supabase\migrations' -Filter '*_ballad_*.sql' | Sort-Object Name | ForEach-Object { Write-Host "  $($_.Name)" }

  Write-Host ''
  Write-Host 'What would be applied to the live project (dry run, nothing changes):' -ForegroundColor Cyan
  supabase db push --remote --dry-run
  if ($LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host 'The dry run failed, so nothing was pushed.' -ForegroundColor Red
    Write-Host "If it says a migration is missing or out of order, don't repair the history: ask first." -ForegroundColor Red
    exit 1
  }

  Write-Host ''
  Write-Host 'Read the list above. It should be only the migrations you mean to push.' -ForegroundColor Yellow
  $answer = Read-Host 'Type PUSH to apply them to the live project (anything else stops here)'
  if ($answer -cne 'PUSH') {
    Write-Host 'Stopped. Nothing was pushed.'
    exit 0
  }

  supabase db push --remote
  if ($LASTEXITCODE -ne 0) {
    Write-Host ''
    Write-Host 'The push failed. A migration runs in a transaction, so one that failed left nothing behind; ones listed before it were applied.' -ForegroundColor Red
    exit 1
  }
  Write-Host ''
  Write-Host 'Pushed. The live project has the migrations listed above.' -ForegroundColor Green
}
finally {
  Pop-Location
}
