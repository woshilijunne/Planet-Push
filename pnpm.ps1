$ErrorActionPreference = 'Stop'
$pnpmArguments = @($args)
if ($pnpmArguments.Count -eq 0) { $pnpmArguments = @('--help') }
$pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$bundledRoot = Join-Path $env:USERPROFILE '.cache/codex-runtimes/codex-primary-runtime/dependencies/node'
$bundledPnpm = Join-Path $bundledRoot 'node_modules/pnpm/bin/pnpm.cjs'
Push-Location -LiteralPath $PSScriptRoot
try {
    if ($pnpmCommand) {
        & $pnpmCommand.Source @pnpmArguments
    } elseif ((Test-Path -LiteralPath $bundledPnpm) -and $nodeCommand) {
        & $nodeCommand.Source $bundledPnpm @pnpmArguments
    } elseif ((Test-Path -LiteralPath $bundledPnpm) -and (Test-Path -LiteralPath (Join-Path $bundledRoot 'bin/node.exe'))) {
        & (Join-Path $bundledRoot 'bin/node.exe') $bundledPnpm @pnpmArguments
    } else {
        throw 'Node.js and pnpm are required. Install Node.js 22.12+ and pnpm first.'
    }
    $packageManagerExitCode = $LASTEXITCODE
} finally {
    Pop-Location
}
exit $packageManagerExitCode
