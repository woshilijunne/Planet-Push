param([switch]$CopyKey)

$ErrorActionPreference = 'Stop'
$storagePath = Join-Path $PSScriptRoot '.wrangler/cloud'
$connection = Get-Content -LiteralPath (Join-Path $storagePath 'connection.json') -Raw | ConvertFrom-Json
$origin = [uri]$connection.Url
if ($origin.Scheme -ne 'https' -or $origin.UserInfo -or $origin.Query -or $origin.Fragment) { throw 'The recorded Worker URL is invalid.' }
if ($CopyKey) {
    $secureToken = (Get-Content -LiteralPath (Join-Path $storagePath 'admin_token.dpapi') -Raw).Trim() | ConvertTo-SecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    try { Set-Clipboard -Value ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer); $secureToken.Dispose() }
    Write-Output 'The management key is on your clipboard. Paste it into the console login field.'
} else {
    Write-Output 'Use -CopyKey to copy the encrypted local management key for login.'
}
Write-Output $connection.Url
Start-Process -FilePath $connection.Url
