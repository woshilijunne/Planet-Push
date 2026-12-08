param([Parameter(Mandatory = $true)][string]$WorkerUrl)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows) { throw 'This helper stores keys with Windows DPAPI and requires PowerShell 7 on Windows.' }
$origin = [uri]$WorkerUrl
if ($origin.Scheme -ne 'https' -or $origin.AbsolutePath -ne '/' -or $origin.Query -or $origin.Fragment -or $origin.UserInfo) {
    throw 'Use the HTTPS root URL of your deployed Worker.'
}
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) { throw 'Node.js 22.12+ is required.' }
$storagePath = Join-Path $PSScriptRoot '.wrangler/cloud'
New-Item -ItemType Directory -Force -Path $storagePath | Out-Null
$connectionFile = Join-Path $storagePath 'connection.json'
if (Test-Path -LiteralPath $connectionFile) {
    $previousConnection = Get-Content -LiteralPath $connectionFile -Raw | ConvertFrom-Json
    if ($previousConnection.Url -ne $origin.GetLeftPart([UriPartial]::Authority)) { throw 'A different Worker is already recorded. Use its existing deployment.' }
}
$secrets = @{}
foreach ($secretName in @('ADMIN_TOKEN', 'CALLBACK_SECRET', 'CREDENTIALS_KEY')) {
    $encryptedPath = Join-Path $storagePath ($secretName.ToLowerInvariant() + '.dpapi')
    if (Test-Path -LiteralPath $encryptedPath) {
        $secureSecret = (Get-Content -LiteralPath $encryptedPath -Raw).Trim() | ConvertTo-SecureString
    } else {
        $generated = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
        $secureSecret = ConvertTo-SecureString $generated -AsPlainText -Force
        $secureSecret | ConvertFrom-SecureString | Set-Content -LiteralPath $encryptedPath -Encoding utf8
        $generated = $null
    }
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureSecret)
    try { $secrets[$secretName] = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer); $secureSecret.Dispose() }
}
$secrets.PUBLIC_BASE_URL = $origin.GetLeftPart([UriPartial]::Authority)
$uploadInfo = [Diagnostics.ProcessStartInfo]::new()
$uploadInfo.FileName = $nodeCommand.Source
$uploadInfo.WorkingDirectory = $PSScriptRoot
$uploadInfo.UseShellExecute = $false
$uploadInfo.CreateNoWindow = $true
$uploadInfo.RedirectStandardInput = $true
foreach ($argument in @((Join-Path $PSScriptRoot 'node_modules/wrangler/bin/wrangler.js'), 'secret', 'bulk')) {
    $uploadInfo.ArgumentList.Add($argument)
}
try {
    $upload = [Diagnostics.Process]::Start($uploadInfo)
    $upload.StandardInput.WriteLine(($secrets | ConvertTo-Json -Compress))
    $upload.StandardInput.Close()
    $secrets.Clear()
    $upload.WaitForExit()
    if ($upload.ExitCode -ne 0) { throw 'Cloud access setup failed. Local encrypted keys were kept so it can be retried.' }
    @{ Url = $origin.GetLeftPart([UriPartial]::Authority); ConfiguredAt = [datetime]::UtcNow.ToString('o') } |
        ConvertTo-Json | Set-Content -LiteralPath $connectionFile -Encoding utf8
    Write-Output 'Cloud access configured. Management, callback and credential encryption keys are stored locally with Windows DPAPI.'
    Write-Output 'Open the cloud console settings to configure your pushplus token.'
} finally { $secrets.Clear() }
