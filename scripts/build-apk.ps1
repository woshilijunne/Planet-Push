[CmdletBinding()]
param(
    [ValidateSet('Debug', 'Release')]
    [string]$Variant = 'Debug',
    [string]$ConsoleUrl = 'https://zsxq-owner-push.zsxq-owner-push.workers.dev',
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '..\dist\apk'),
    [string]$BuildRoot = (Join-Path $env:LOCALAPPDATA 'PlanetPush\android-build')
)

$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$androidRoot = Join-Path $projectRoot 'android'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { $env:ANDROID_SDK_ROOT }
if (-not $sdk) {
    $candidate = Join-Path $env:USERPROFILE '.cache\paw-mobile-toolchain\android-sdk'
    if (Test-Path -LiteralPath $candidate) { $sdk = $candidate }
}
if (-not $sdk -or -not (Test-Path -LiteralPath $sdk)) {
    throw 'Android SDK not found. Set ANDROID_HOME or ANDROID_SDK_ROOT.'
}
$sdk = [IO.Path]::GetFullPath($sdk)
$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk

if (-not $env:JAVA_HOME) {
    $candidate = Join-Path $env:USERPROFILE '.cache\paw-mobile-toolchain\jdk-21.0.13.1+2'
    if (Test-Path -LiteralPath (Join-Path $candidate 'bin\java.exe')) { $env:JAVA_HOME = $candidate }
}
if (-not $env:JAVA_HOME -or -not (Test-Path -LiteralPath (Join-Path $env:JAVA_HOME 'bin\java.exe'))) {
    throw 'JDK 21 is required. Set JAVA_HOME to a JDK 21 installation.'
}
$env:PATH = (Join-Path $env:JAVA_HOME 'bin') + [IO.Path]::PathSeparator + $env:PATH

$consoleUri = $null
try { $consoleUri = [uri]$ConsoleUrl }
catch { throw 'ConsoleUrl must be a valid HTTPS service root.' }
if (-not $consoleUri.IsAbsoluteUri -or $consoleUri.Scheme -ne 'https' -or $consoleUri.UserInfo -or
    $consoleUri.Query -or $consoleUri.Fragment -or $consoleUri.AbsolutePath -notin @('', '/')) {
    throw 'ConsoleUrl must be an HTTPS service root without credentials, path, query or fragment.'
}
$canonicalUrl = $consoleUri.GetLeftPart([System.UriPartial]::Authority)

$buildRootPath = [IO.Path]::GetFullPath($BuildRoot)
if ($buildRootPath -match '[^\x00-\x7f]') { throw 'BuildRoot must use an ASCII path for Android and JVM test compatibility.' }
$buildDirectory = Join-Path $buildRootPath ([guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $buildDirectory | Out-Null
$inputs = @('build.gradle', 'settings.gradle', 'gradle.properties', 'gradlew', 'gradlew.bat',
    'gradle', 'app\build.gradle', 'app\proguard-rules.pro', 'app\src')
foreach ($inputPath in $inputs) {
    $source = Join-Path $androidRoot $inputPath
    $destination = Join-Path $buildDirectory $inputPath
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $destination) | Out-Null
    Copy-Item -LiteralPath $source -Destination $destination -Recurse -Force
}
$gradleCommand = Join-Path $buildDirectory 'gradlew.bat'
if (-not (Test-Path -LiteralPath $gradleCommand)) {
    throw 'The Gradle wrapper is missing from android/gradlew.bat.'
}

$signingDirectory = Join-Path $env:LOCALAPPDATA 'PlanetPush\release-signing'
$keystore = Join-Path $signingDirectory 'planet-push-release.p12'
$passwordFile = Join-Path $signingDirectory 'signing-password.dpapi'
$createdPassword = $false
if ($Variant -eq 'Release') {
    if (-not $IsWindows) { throw 'Release signing uses Windows DPAPI. Build the release on the signing Windows account.' }
    New-Item -ItemType Directory -Force -Path $signingDirectory | Out-Null
    if (-not (Test-Path -LiteralPath $keystore) -and -not (Test-Path -LiteralPath $passwordFile)) {
        $password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
        $env:PLANET_PUSH_SIGNING_PASSWORD = $password
        $keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
        $keyArguments = @('-genkeypair', '-keystore', $keystore, '-storetype', 'PKCS12', '-alias', 'planetpush',
            '-keyalg', 'RSA', '-keysize', '3072', '-validity', '10000',
            '-dname', 'CN=Planet Push Local Release, O=Planet Push, C=CN',
            '-storepass:env', 'PLANET_PUSH_SIGNING_PASSWORD', '-keypass:env', 'PLANET_PUSH_SIGNING_PASSWORD')
        try {
            & $keytool @keyArguments
            if ($LASTEXITCODE -ne 0) { throw 'Could not create the local release signing key.' }
            $password | ConvertTo-SecureString -AsPlainText -Force | ConvertFrom-SecureString |
                Set-Content -LiteralPath $passwordFile -Encoding ascii
            $createdPassword = $true
        } finally {
            $password = $null
            Remove-Item Env:\PLANET_PUSH_SIGNING_PASSWORD -ErrorAction SilentlyContinue
        }
    }
    if (-not (Test-Path -LiteralPath $keystore) -or -not (Test-Path -LiteralPath $passwordFile)) {
        throw "Release signing files are incomplete. Keep both files under $signingDirectory."
    }
    $securePassword = (Get-Content -LiteralPath $passwordFile -Raw).Trim() | ConvertTo-SecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
    try { $env:PLANET_PUSH_SIGNING_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer); $securePassword.Dispose() }
    $env:ORG_GRADLE_PROJECT_releaseStoreFile = $keystore
    $env:ORG_GRADLE_PROJECT_releaseStorePassword = $env:PLANET_PUSH_SIGNING_PASSWORD
    $env:ORG_GRADLE_PROJECT_releaseKeyAlias = 'planetpush'
    $env:ORG_GRADLE_PROJECT_releaseKeyPassword = $env:PLANET_PUSH_SIGNING_PASSWORD
}

try {
    $testTask = ':app:testDebugUnitTest'
    $buildTask = 'assemble' + $Variant
    $lintTask = 'lint' + $Variant
    & $gradleCommand --no-daemon --console=plain --project-dir $buildDirectory "-PconsoleUrl=$canonicalUrl" $testTask $buildTask $lintTask
    if ($LASTEXITCODE -ne 0) { throw "Gradle build failed with exit code $LASTEXITCODE." }
} finally {
    foreach ($name in @('PLANET_PUSH_SIGNING_PASSWORD', 'ORG_GRADLE_PROJECT_releaseStoreFile',
            'ORG_GRADLE_PROJECT_releaseStorePassword', 'ORG_GRADLE_PROJECT_releaseKeyAlias',
            'ORG_GRADLE_PROJECT_releaseKeyPassword')) {
        Remove-Item -LiteralPath "Env:\$name" -ErrorAction SilentlyContinue
    }
}

$lowerVariant = $Variant.ToLowerInvariant()
$builtApk = Join-Path $buildDirectory "app\build\outputs\apk\$lowerVariant\app-$lowerVariant.apk"
if (-not (Test-Path -LiteralPath $builtApk)) { throw "Expected APK was not produced: $builtApk" }
$output = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Force -Path $output | Out-Null
$version = (Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json).version
$destination = Join-Path $output "Planet-Push-v$version-$lowerVariant.apk"
Copy-Item -LiteralPath $builtApk -Destination $destination -Force
$checksum = (Get-FileHash -LiteralPath $destination -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText($destination + '.sha256', "$checksum  $([IO.Path]::GetFileName($destination))" + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
[pscustomobject]@{ Variant = $Variant; APK = $destination; Bytes = (Get-Item -LiteralPath $destination).Length; SHA256 = $checksum; BuildDirectory = $buildDirectory; SigningKey = if ($Variant -eq 'Release') { $keystore } else { 'Android debug key' }; NewKeyCreated = $createdPassword } | ConvertTo-Json
