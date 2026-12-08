# 1-Click Android APK Rebuild Script (uses local portable OpenJDK 21 + Android SDK 36)
$ErrorActionPreference = 'Stop'
$appDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$workspaceDir = Split-Path -Parent $appDir

$jdkRoot = "$env:LOCALAPPDATA\Android\jdk-21"
$sdkRoot = "$env:LOCALAPPDATA\Android\Sdk"

$env:JAVA_HOME = $jdkRoot
$env:PATH = "$jdkRoot\bin;$env:PATH"
$env:ANDROID_HOME = $sdkRoot
$env:ANDROID_SDK_ROOT = $sdkRoot

Set-Location $appDir
npm run build
npx cap sync android

Set-Location "$appDir\android"
.\gradlew.bat assembleDebug --no-daemon

$srcApk = "$appDir\android\app\build\outputs\apk\debug\app-debug.apk"
$dstApk = "$workspaceDir\简账规划-v1.0.4.apk"
Copy-Item -Force $srcApk $dstApk

$fi = Get-Item $dstApk
Write-Host "APK built successfully: $($fi.FullName) ($([math]::Round($fi.Length / 1MB, 2)) MB)"
