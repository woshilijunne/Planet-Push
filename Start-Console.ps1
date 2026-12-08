$ErrorActionPreference = 'Stop'
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCommand) { throw 'Node.js 22.12+ is required.' }
$runtimePath = Join-Path $PSScriptRoot '.wrangler/console-process'
New-Item -ItemType Directory -Force -Path $runtimePath | Out-Null
$processFile = Join-Path $runtimePath 'process.json'
if (Test-Path -LiteralPath $processFile) {
    $previous = Get-Content -LiteralPath $processFile -Raw | ConvertFrom-Json
    if ($previous.Workspace -ne $PSScriptRoot) { throw 'Recorded workspace does not match this project.' }
    $recordedTicks = if ($previous.StartedAtTicks) { [long]$previous.StartedAtTicks }
        elseif ($previous.StartedAt) { ([datetime]$previous.StartedAt).ToUniversalTime().Ticks }
        else { 0 }
    $existing = Get-Process -Id $previous.Id -ErrorAction SilentlyContinue
    if ($existing -and $existing.StartTime.ToUniversalTime().Ticks -eq $recordedTicks) {
        $details = Get-CimInstance Win32_Process -Filter "ProcessId = $($previous.Id)"
        if ($details.CommandLine -notmatch 'scripts[\\/]dev[.]mjs') { throw 'The recorded process is not the console launcher.' }
        Write-Output 'The local console is already running.'
        Write-Output (Join-Path $runtimePath 'stdout.log')
        exit 0
    }
}
Push-Location -LiteralPath $PSScriptRoot
try {
    & $nodeCommand.Source 'scripts/build-ui.mjs'
    if ($LASTEXITCODE -ne 0) { throw 'Console build failed. Run pnpm install first.' }
    $launched = Start-Process -FilePath $nodeCommand.Source -ArgumentList @('scripts/dev.mjs') -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $runtimePath 'stdout.log') -RedirectStandardError (Join-Path $runtimePath 'stderr.log') -PassThru
    @{ Id = $launched.Id; StartedAtTicks = [string]$launched.StartTime.ToUniversalTime().Ticks; Workspace = $PSScriptRoot } | ConvertTo-Json | Set-Content -LiteralPath $processFile -Encoding utf8
    Write-Output 'Starting the local management console. The URL appears in:'
    Write-Output (Join-Path $runtimePath 'stdout.log')
} finally {
    Pop-Location
}
