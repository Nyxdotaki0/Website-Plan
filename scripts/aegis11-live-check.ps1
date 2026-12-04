# Only use your own disposable test attachment and test accounts.
# No secret values are printed or stored in this script. The JWT is entered locally and held in memory.
param([Parameter(Mandatory=$true)][string]$AttachmentUrl,
      [ValidateSet('anonymous','participant','outsider')][string]$Role='anonymous',
      [switch]$ExpectPrivate)
$ErrorActionPreference='Stop'
$origin='https://baaygzddafopihtxyyjq.supabase.co'
$publicKey='sb_publishable_O0JPmpCSe7TDoUxotIe4aQ_4EBgEBV8'
$pattern='^https://baaygzddafopihtxyyjq\.supabase\.co/storage/v1/object/public/chat-images/([0-9a-f-]{36}/[0-9a-f-]{36}/[a-zA-Z0-9_-]+-chat\.webp)(?:\?.*)?$'
$match=[regex]::Match($AttachmentUrl,$pattern)
if (-not $match.Success) {throw 'Use the exact public reference of your disposable chat attachment.'}
$path=$match.Groups[1].Value
$headers=@{apikey=$publicKey}
if ($Role -ne 'anonymous') {
    $jwt=Read-Host 'Paste the current test-account access token locally (never share it)' -AsSecureString
    $ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($jwt)
    try { $headers.Authorization='Bearer '+[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
function Get-Code([string]$Url,[hashtable]$Headers) {
    try { return [int](Invoke-WebRequest -Uri $Url -Headers $Headers -UseBasicParsing -TimeoutSec 20 -MaximumRedirection 0).StatusCode }
    catch { if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode }; throw }
}
try {
    $publicStatus=Get-Code "$origin/storage/v1/object/public/chat-images/$path`?aegischeck=$([Guid]::NewGuid())" @{apikey=$publicKey;'Cache-Control'='no-cache'}
    $authStatus=Get-Code "$origin/storage/v1/object/authenticated/chat-images/$path" $headers
    $signStatus=0
    try { $signStatus=[int](Invoke-WebRequest -Uri "$origin/storage/v1/object/sign/chat-images/$path" -Method POST -ContentType 'application/json' -Body '{"expiresIn":60}' -Headers $headers -UseBasicParsing -TimeoutSec 20).StatusCode }
    catch { if ($_.Exception.Response) { $signStatus=[int]$_.Exception.Response.StatusCode } else { throw } }
    Write-Host "Role: $Role | public endpoint: $publicStatus | authenticated endpoint: $authStatus | signed link creation: $signStatus"
    if ($ExpectPrivate -and $publicStatus -notin @(400,401,403,404)) { throw 'Public endpoint was not denied. Investigate before declaring chat protected.' }
    if ($Role -eq 'participant' -and $authStatus -ne 200) { throw 'Participant read failed.' }
    if ($Role -ne 'participant' -and $authStatus -notin @(400,401,403,404)) { throw 'Nonparticipant read not conclusively denied.' }
    if ($signStatus -notin @(400,401,403,404)) { throw 'Signed-link creation not conclusively denied.' }
    foreach ($bucket in @('avatars','banners','chat-images','creator-gallery','creator-proof-gallery','profiles','world-backgrounds','world-card-images','world-covers','world-images','world-index-images','world-section-card-images')) {
        try {
            $body=@{prefix='';limit=10;offset=0}|ConvertTo-Json -Compress
            $data=Invoke-RestMethod -Uri "$origin/storage/v1/object/list/$bucket" -Method POST -Headers $headers -ContentType 'application/json' -Body $body -TimeoutSec 20
            if ($null -ne $data -and @($data).Count -gt 0) { Write-Warning "$bucket listing returned entries: review policy" } else { Write-Host "$bucket listing: empty" }
        } catch { if ($_.Exception.Response) { $code=[int]$_.Exception.Response.StatusCode; if ($code -in @(400,401,403,404)) { Write-Host "$bucket listing: denied/unavailable ($code)" } else { Write-Warning "$bucket listing: unexpected response ($code)" } } else { Write-Warning "$bucket listing: connection failed" } }
    }
    Write-Host 'Check results for every role. Empty listings alone do not prove denial on nonempty prefixes.'
} finally { $headers.Remove('Authorization'); Remove-Variable jwt,ptr -ErrorAction SilentlyContinue }
