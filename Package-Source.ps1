[CmdletBinding()]
param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot 'dist/releases'),
    [string]$ApkPath
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
$version = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'package.json') -Raw | ConvertFrom-Json).version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'The package version must be a release version.' }
$releaseDirectory = [IO.Path]::GetFullPath($OutputDirectory)
$archivePath = Join-Path $releaseDirectory "Planet-Push-v$version.zip"
$checksumPath = Join-Path $releaseDirectory 'SHA256SUMS'
$artifacts = @($archivePath, $checksumPath)
$releaseApk = $null
if ($ApkPath) {
    $apk = Get-Item -LiteralPath $ApkPath
    if ($apk.PSIsContainer -or $apk.Name -ne "Planet-Push-v$version-release.apk") {
        throw 'ApkPath must point to the signed release APK for the current package version.'
    }
    $releaseApk = Join-Path $releaseDirectory $apk.Name
    $artifacts += $releaseApk
}
foreach ($path in $artifacts) {
    if (Test-Path -LiteralPath $path) { throw "Release artifact already exists: $path" }
}
$included = @('.dev.vars.example', '.gitignore', '.gitattributes', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
    'pnpm.ps1', 'Start-Console.ps1', 'Stop-Console.ps1', 'Configure-Pushplus.ps1', 'Package-Source.ps1',
    'Initialize-CloudAccess.ps1', 'Open-CloudConsole.ps1', 'DEPLOYMENT.md', 'CHANGELOG.md',
    'playwright.config.js', 'wrangler.toml', 'README.md', 'PLAN.md', 'TESTING.md',
    'config', 'public', 'scripts', 'src', 'test', 'ui', 'docs',
    'android/build.gradle', 'android/settings.gradle', 'android/gradle.properties',
    'android/gradlew', 'android/gradlew.bat',
    'android/gradle/wrapper/gradle-wrapper.jar', 'android/gradle/wrapper/gradle-wrapper.properties',
    'android/app/build.gradle', 'android/app/proguard-rules.pro', 'android/app/src')
$files = foreach ($name in $included) {
    $item = Get-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Force
    if ($item.PSIsContainer) { Get-ChildItem -LiteralPath $item.FullName -Recurse -File -Force } else { $item }
}
$paths = @($files | ForEach-Object { [IO.Path]::GetRelativePath($PSScriptRoot, $_.FullName).Replace('\', '/') })
if ($paths -match '(^|/)(node_modules|[.]git|[.]wrangler|[.]gradle|[.]kotlin|[.]build|build|test-results|playwright-report)(/|$)|(^|/)[.]dev[.]vars$|(^|/)[.]env|(^|/)(local|.*signing.*)[.]properties$|[.](dpapi|sqlite|sqlite-shm|sqlite-wal|log|p12|jks|keystore|apk|aab|class|dex)$') {
    throw 'The release contains a forbidden runtime or credential path.'
}
foreach ($required in @('src/worker.js', 'public/assets/app.js', 'ui/app.js', 'pnpm-lock.yaml',
        'docs/OPERATIONS.md', 'docs/ANDROID.md', 'android/gradle/wrapper/gradle-wrapper.jar',
        'android/app/src/main/java/com/planetpush/mobile/MainActivity.java')) {
    if ($paths -notcontains $required) { throw "Missing release file: $required. Run the build first." }
}
New-Item -ItemType Directory -Force -Path $releaseDirectory | Out-Null
$stream = [IO.File]::Open($archivePath, [IO.FileMode]::CreateNew)
$archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($file in $files) {
        $relativePath = [IO.Path]::GetRelativePath($PSScriptRoot, $file.FullName).Replace('\', '/')
        [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $file.FullName, 'Planet-Push/' + $relativePath, [IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally {
    $archive.Dispose()
    $stream.Dispose()
}
$verification = [IO.Compression.ZipFile]::OpenRead($archivePath)
try {
    if ($verification.Entries.Count -ne $paths.Count) { throw 'The release archive is incomplete.' }
} finally { $verification.Dispose() }
$hash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
$checksums = @("$hash  $([IO.Path]::GetFileName($archivePath))")
if ($releaseApk) {
    Copy-Item -LiteralPath $apk.FullName -Destination $releaseApk
    $apkHash = (Get-FileHash -LiteralPath $releaseApk -Algorithm SHA256).Hash.ToLowerInvariant()
    $checksums += "$apkHash  $($apk.Name)"
}
[IO.File]::WriteAllText($checksumPath, ($checksums -join [Environment]::NewLine) + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
[pscustomobject]@{ Archive = $archivePath; APK = $releaseApk; Checksum = $checksumPath; Files = $paths.Count; Bytes = (Get-Item -LiteralPath $archivePath).Length; SHA256 = $hash } | ConvertTo-Json
