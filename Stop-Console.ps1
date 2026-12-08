$ErrorActionPreference = 'Stop'
$processFile = Join-Path $PSScriptRoot '.wrangler/console-process/process.json'
if (-not (Test-Path -LiteralPath $processFile)) { Write-Output 'No local console process was recorded.'; exit 0 }
$record = Get-Content -LiteralPath $processFile -Raw | ConvertFrom-Json
if ($record.Workspace -ne $PSScriptRoot) { throw 'Recorded workspace does not match this project.' }
$recordedTicks = if ($record.StartedAtTicks) { [long]$record.StartedAtTicks }
    elseif ($record.StartedAt) { ([datetime]$record.StartedAt).ToUniversalTime().Ticks }
    else { 0 }
$running = Get-Process -Id $record.Id -ErrorAction SilentlyContinue
if (-not $running -or $running.StartTime.ToUniversalTime().Ticks -ne $recordedTicks) {
    Write-Output 'The recorded console process has already exited.'
    exit 0
}
$details = Get-CimInstance Win32_Process -Filter "ProcessId = $($record.Id)"
if ($details.CommandLine -notmatch 'scripts[\/]dev[.]mjs') { throw 'The recorded process is not the console launcher.' }
& taskkill.exe /PID $record.Id /T /F | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'The console process could not be stopped.' }
Remove-Item -LiteralPath $processFile
Write-Output 'Local console stopped. Configuration and deduplication state were retained.'
