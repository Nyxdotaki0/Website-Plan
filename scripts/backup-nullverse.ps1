$ErrorActionPreference = "Stop"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$root = Join-Path $PSScriptRoot ".."
$backupRoot = Join-Path $root "backups\$stamp"
New-Item -ItemType Directory -Force -Path $backupRoot | Out-Null

if (-not $env:NULLVERSE_DATABASE_URL) {
    Write-Host "Set NULLVERSE_DATABASE_URL to the Supabase Postgres connection string before running this script." -ForegroundColor Yellow
} else {
    $dump = Join-Path $backupRoot "nullverse-$stamp.dump"
    Write-Host "Creating PostgreSQL backup..."
    & pg_dump --format=custom --no-owner --no-acl --file=$dump $env:NULLVERSE_DATABASE_URL
    if ($LASTEXITCODE -ne 0) { throw "pg_dump failed." }
}

if ($env:NULLVERSE_RCLONE_REMOTE) {
    $storage = Join-Path $backupRoot "storage"
    New-Item -ItemType Directory -Force -Path $storage | Out-Null
    Write-Host "Copying Supabase Storage with rclone..."
    & rclone copy "$($env:NULLVERSE_RCLONE_REMOTE):" $storage --create-empty-src-dirs
    if ($LASTEXITCODE -ne 0) { throw "rclone Storage backup failed." }
} else {
    Write-Host "NULLVERSE_RCLONE_REMOTE is not set; Storage backup was skipped." -ForegroundColor Yellow
}

Write-Host "Backup output: $backupRoot" -ForegroundColor Green
