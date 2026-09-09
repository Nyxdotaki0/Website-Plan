$ErrorActionPreference = "Stop"
$ProjectRef = "baaygzddafopihtxyyjq"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..")
Set-Location $Root

function Read-Secret([string]$Prompt) {
    $secure = Read-Host $Prompt -AsSecureString
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}

Write-Host "Nullverse Phase C deployment" -ForegroundColor Cyan
Write-Host "Project: $ProjectRef"

if (-not (Get-Command npx -ErrorAction SilentlyContinue)) { throw "Node/npm is required so npx can run the Supabase CLI." }

& npx --yes supabase@latest link --project-ref $ProjectRef
if ($LASTEXITCODE -ne 0) { throw "Supabase project link failed." }

Write-Host "Applying Phase C migration..." -ForegroundColor Cyan
& npx --yes supabase@latest db push --include-all
if ($LASTEXITCODE -ne 0) {
    Write-Host "db push did not complete. If Phase B was run manually, execute phase-c-supabase.sql once in the Supabase SQL Editor instead." -ForegroundColor Yellow
    throw "Database migration must succeed before deploying the hardened frontend."
}

$siteKey = Read-Host "Cloudflare Turnstile SITE key (public; leave blank to configure later)"
$turnstileSecret = Read-Secret "Cloudflare Turnstile SECRET key (leave blank to configure later)"
$resendKey = Read-Secret "Resend API key (leave blank if not using Resend yet)"
$fromEmail = Read-Host "Transactional FROM email, e.g. Nullverse <support@example.com> (leave blank for later)"

$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$cronSecret = -join ($bytes | ForEach-Object { $_.ToString("x2") })

$secretArgs = @("secrets","set","--project-ref",$ProjectRef,"NULLVERSE_DELETION_CRON_SECRET=$cronSecret")
if ($turnstileSecret) { $secretArgs += "TURNSTILE_SECRET_KEY=$turnstileSecret" }
if ($resendKey) { $secretArgs += "RESEND_API_KEY=$resendKey" }
if ($fromEmail) { $secretArgs += "NULLVERSE_FROM_EMAIL=$fromEmail" }
& npx --yes supabase@latest @secretArgs
if ($LASTEXITCODE -ne 0) { throw "Setting Edge Function secrets failed." }

$config = @"
// Public runtime configuration. This file may be committed.
export const NULLVERSE_CONFIG = Object.freeze({
  turnstileSiteKey: "$siteKey"
});
"@
Set-Content -Path (Join-Path $Root "nullverse-config.js") -Value $config -Encoding UTF8

$functions = @("submit-support-ticket","export-user-data","client-error-log","purge-deleted-accounts")
foreach ($fn in $functions) {
    Write-Host "Deploying $fn..."
    & npx --yes supabase@latest functions deploy $fn --project-ref $ProjectRef --no-verify-jwt
    if ($LASTEXITCODE -ne 0) { throw "Function deployment failed: $fn" }
}

$DollarQuote = '$$'
$cronSql = @"
-- Run once in Supabase SQL Editor, then delete this local file.
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.unschedule(jobid) from cron.job where jobname='nullverse-account-deletion-worker';
select cron.schedule(
  'nullverse-account-deletion-worker',
  '17 * * * *',
  $DollarQuote
  select net.http_post(
    url := 'https://$ProjectRef.supabase.co/functions/v1/purge-deleted-accounts',
    headers := jsonb_build_object('Content-Type','application/json','x-nullverse-cron-secret','$cronSecret'),
    body := '{}'::jsonb
  );
  $DollarQuote
);
"@
$cronPath = Join-Path $Root "phase-c-local-secrets.sql"
Set-Content -Path $cronPath -Value $cronSql -Encoding UTF8

Write-Host "" 
Write-Host "Phase C backend deployed." -ForegroundColor Green
Write-Host "Run phase-c-local-secrets.sql ONCE in Supabase SQL Editor, then delete it." -ForegroundColor Yellow
Write-Host "Also configure Supabase Auth custom SMTP and verify SPF/DKIM/DMARC before public launch." -ForegroundColor Yellow
