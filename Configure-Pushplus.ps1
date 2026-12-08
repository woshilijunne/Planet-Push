param([switch]$KeepWindowOpen)

$ErrorActionPreference = 'Stop'
$setupExitCode = 0
try {
    $cloudPath = Join-Path $PSScriptRoot '.wrangler/cloud'
    $connection = Get-Content -LiteralPath (Join-Path $cloudPath 'connection.json') -Raw | ConvertFrom-Json
    $origin = [uri]$connection.Url
    if ($origin.Scheme -ne 'https' -or $origin.UserInfo -or $origin.AbsolutePath -ne '/' -or $origin.Query -or $origin.Fragment) {
        throw 'The recorded cloud URL is invalid.'
    }
    $secureAdmin = (Get-Content -LiteralPath (Join-Path $cloudPath 'admin_token.dpapi') -Raw).Trim() | ConvertTo-SecureString
    $adminPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureAdmin)
    try {
        $headers = @{ Authorization = 'Bearer ' + [Runtime.InteropServices.Marshal]::PtrToStringBSTR($adminPointer) }
    } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($adminPointer); $secureAdmin.Dispose() }
    $endpoint = $origin.GetLeftPart([UriPartial]::Authority) + '/admin/credentials/pushplus'
    $current = Invoke-RestMethod -Uri $endpoint -Headers $headers -TimeoutSec 30 -MaximumRedirection 0
    if (-not $current.writable) { throw 'Configure CREDENTIALS_KEY on the Worker first.' }
    Write-Output 'Configure pushplus for the recorded cloud service. You can also use the console settings.'
    Write-Output 'The input is hidden and will be encrypted in server storage.'
    $secureToken = Read-Host 'Enter your pushplus token' -AsSecureString
    if ($secureToken.Length -lt 16 -or $secureToken.Length -gt 256) { throw 'The token length is invalid.' }
    $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    try {
        $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
        if ($plainToken -match '\s') { throw 'The token must not contain whitespace.' }
        $payload = @{ token = $plainToken; revision = $current.revision } | ConvertTo-Json -Compress
        Invoke-RestMethod -Uri $endpoint -Method Put -Headers $headers -ContentType 'application/json' -Body $payload -TimeoutSec 30 -MaximumRedirection 0 | Out-Null
        $plainToken = $null; $payload = $null
        Write-Output 'pushplus configured. Open the management console and send one test message.'
        Write-Output 'The collector remains at its current enabled/paused setting.'
    } finally {
        $plainToken = $null
        $payload = $null
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
        $secureToken.Dispose()
    }
} catch {
    Write-Error -Message 'Configuration failed. Check the cloud connection or configure the token in console settings.' -ErrorAction Continue
    $setupExitCode = 1
} finally {
    if ($headers) { $headers.Clear() }
    if ($KeepWindowOpen) { Read-Host 'Press Enter to close this window' | Out-Null }
}
exit $setupExitCode
