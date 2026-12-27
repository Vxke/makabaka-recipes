param(
    [string] $Jdk = $env:JAVA_HOME,
    [string] $Sdk = $env:ANDROID_HOME,
    [string] $BuildTools = '',
    [string] $AndroidJar = '',
    [string] $WebDir = (Join-Path $PSScriptRoot '..\app\web'),
    [string] $OutDir = (Join-Path $PSScriptRoot '..\android-build'),
    [string] $KeyStore = '',
    [string] $KeyAlias = 'recipe',
    [string] $PreviousApk = '',
    [switch] $CreateKey
)
$ErrorActionPreference = 'Stop'
if (-not $Jdk) { throw 'Provide -Jdk pointing to an installed JDK 17.' }
if (-not $Sdk -and (-not $BuildTools -or -not $AndroidJar)) {
    throw 'Provide -Sdk pointing to the Android SDK, or specify both -BuildTools and -AndroidJar.'
}
if (-not $BuildTools) { $BuildTools = Join-Path $Sdk 'build-tools\35.0.0' }
if (-not $AndroidJar) { $AndroidJar = Join-Path $Sdk 'platforms\android-35\android.jar' }
$JdkBin = Join-Path (Resolve-Path -LiteralPath $Jdk).Path 'bin'
$BuildTools = (Resolve-Path -LiteralPath $BuildTools).Path
$AndroidJar = (Resolve-Path -LiteralPath $AndroidJar).Path
$WebDir = (Resolve-Path -LiteralPath $WebDir).Path
$OutDir = (New-Item -ItemType Directory -Path $OutDir -Force).FullName
$manifest = [xml](Get-Content -Raw -Encoding UTF8 -LiteralPath "$PSScriptRoot\AndroidManifest.xml")
$version = [version]$manifest.manifest.GetAttribute('android:versionName')
$shortVersion = if ($version.Build -eq 0) { $version.ToString(2) } else { $version.ToString() }
$outputApk = Join-Path $OutDir ("makabaka-" + $shortVersion + ".apk")
if ($PreviousApk) {
    $PreviousApk = (Resolve-Path -LiteralPath $PreviousApk).Path
    if ($PreviousApk -eq $outputApk) { throw 'Use a different output name from the previous APK.' }
    if ($CreateKey) { throw 'An upgrade must reuse the existing signing identity.' }
}
$keyDir = Join-Path $OutDir 'signing'
if (-not $KeyStore) { $KeyStore = Join-Path $keyDir 'recipe.p12' }
$passwordFile = Join-Path $keyDir 'password.txt'
$passwordEnv = $env:MAKABAKA_KS_PASS
$build = Join-Path $OutDir ("run-" + [guid]::NewGuid().ToString('N'))
$classes = Join-Path $build 'classes'
$dex = Join-Path $build 'dex'
$generated = Join-Path $build 'r'
$test = Join-Path $build 'test'
$assets = Join-Path $build 'assets'
foreach ($dir in @($keyDir, $classes, $dex, $generated, $test, "$assets\web\images")) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
}
$java = Join-Path $JdkBin 'java.exe'
$javac = Join-Path $JdkBin 'javac.exe'
$jar = Join-Path $JdkBin 'jar.exe'
$aapt = Join-Path $BuildTools 'aapt2.exe'
$align = Join-Path $BuildTools 'zipalign.exe'
$d8 = Join-Path $BuildTools 'lib\d8.jar'
$signer = Join-Path $BuildTools 'lib\apksigner.jar'
$homeOption = "-Duser.home=$build"
$tmpOption = "-Djava.io.tmpdir=$build"
function Invoke-AndroidBuildStep([string] $Tool) {
    & $Tool @args
    if ($LASTEXITCODE -ne 0) { throw "$Tool failed with exit code $LASTEXITCODE." }
}
function Get-AndroidReleaseInfo([string] $Apk) {
    $info = Invoke-AndroidBuildStep $aapt dump badging $Apk
    $cert = Invoke-AndroidBuildStep $java $homeOption $tmpOption -jar $signer verify --verbose --print-certs $Apk
    $metadata = [regex]::Match(($info -join " "), "package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'")
    $hashes = [regex]::Matches(($cert -join " "), 'certificate SHA-256 digest: ([0-9a-fA-F]{64})')
    if (-not $metadata.Success -or $hashes.Count -ne 1) { throw "Cannot verify package identity: $Apk" }
    return [pscustomobject]@{
        Package = $metadata.Groups[1].Value
        VersionCode = [int]$metadata.Groups[2].Value
        VersionName = $metadata.Groups[3].Value
        Certificate = $hashes[0].Groups[1].Value
    }
}

try {
    # Stage only public web resources. Never package application data, private keys, or server files.
    foreach ($file in (Get-ChildItem -LiteralPath $WebDir -File)) {
        if ($file.Name -cmatch '^((index|background)\.html|[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.(css|js|mjs))$') {
            Copy-Item -LiteralPath $file.FullName -Destination "$assets\web"
        }
    }
    foreach ($file in (Get-ChildItem -LiteralPath "$WebDir\images" -File)) {
        if ($file.Name -cmatch '^[a-zA-Z0-9_-][a-zA-Z0-9._-]*\.(webp|svg|png|jpg|jpeg)$') {
            Copy-Item -LiteralPath $file.FullName -Destination "$assets\web\images"
        }
    }
    foreach ($required in @('index.html','app.js','style.css','images\pot.svg','background.html','background.js','sync-engine.mjs','catalog.mjs','merge.mjs','defaults.mjs','personal.mjs','modes.js','modes.css','cloud.mjs','menu.js','menu.css','dish-notes.js','dish-notes.css')) {
        if (-not (Test-Path -LiteralPath "$assets\web\$required")) { throw "Missing web resource: $required" }
    }
    if ($CreateKey) {
        if ((Test-Path -LiteralPath $KeyStore) -or (Test-Path -LiteralPath $passwordFile)) {
            throw 'An existing signing identity was found. Do not pass -CreateKey when rebuilding.'
        }
        if (-not $env:MAKABAKA_KS_PASS) {
            $bytes = New-Object byte[] 36
            $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
            try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
            $env:MAKABAKA_KS_PASS = [Convert]::ToBase64String($bytes)
            [IO.File]::WriteAllText($passwordFile, $env:MAKABAKA_KS_PASS, [Text.Encoding]::ASCII)
        }
        Invoke-AndroidBuildStep "$JdkBin\keytool.exe" "-J$homeOption" "-J$tmpOption" -genkeypair -storetype PKCS12 -keystore $KeyStore '-storepass:env' MAKABAKA_KS_PASS '-keypass:env' MAKABAKA_KS_PASS -alias $KeyAlias -keyalg RSA -keysize 3072 -validity 12000 -dname 'CN=Makabaka Recipes' -noprompt
    }
    if (-not $env:MAKABAKA_KS_PASS -and (Test-Path -LiteralPath $passwordFile)) {
        $env:MAKABAKA_KS_PASS = [IO.File]::ReadAllText($passwordFile).Trim()
    }
    if (-not $env:MAKABAKA_KS_PASS -or -not (Test-Path -LiteralPath $KeyStore)) {
        throw 'Provide a signing key and MAKABAKA_KS_PASS, or use -CreateKey once for a new app.'
    }
    $src = "$PSScriptRoot\src\cn\makabaka\recipes"
    $testSources = (Get-ChildItem -LiteralPath "$PSScriptRoot\tests" -Filter '*.java').FullName
    Invoke-AndroidBuildStep $javac "-J$homeOption" "-J$tmpOption" -encoding UTF-8 --release 8 -d $test "$src\ServerAddress.java" "$src\TemplateFile.java" "$src\LocalRoutes.java" "$src\BackupStream.java" "$src\SyncPolicy.java" @testSources
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -cp $test cn.makabaka.recipes.ServerAddressTest
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -cp $test cn.makabaka.recipes.TemplateFileTest
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -cp $test cn.makabaka.recipes.BackupStreamTest
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -cp $test cn.makabaka.recipes.LocalRoutesTest
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -cp $test cn.makabaka.recipes.SyncPolicyTest
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -cp $test cn.makabaka.recipes.ModeRoutesTest
    Invoke-AndroidBuildStep $aapt compile --dir "$PSScriptRoot\res" -o "$build\res.zip"
    Invoke-AndroidBuildStep $aapt link --manifest "$PSScriptRoot\AndroidManifest.xml" -I $AndroidJar -o "$build\base.apk" --java $generated "$build\res.zip"
    # Windows aapt2 can embed native backslashes in nested asset names. jar normalizes ZIP paths.
    Invoke-AndroidBuildStep $jar --update --file "$build\base.apk" -C $build assets
    $sources = (Get-ChildItem -LiteralPath "$PSScriptRoot\src",$generated -Recurse -Filter '*.java').FullName
    Invoke-AndroidBuildStep $javac "-J$homeOption" "-J$tmpOption" -encoding UTF-8 --release 8 -classpath $AndroidJar -d $classes @sources
    Invoke-AndroidBuildStep $jar --create --file "$build\classes.jar" -C $classes .
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -cp $d8 com.android.tools.r8.D8 --release --min-api 26 --lib $AndroidJar --output $dex "$build\classes.jar"
    Invoke-AndroidBuildStep $jar --update --no-compress --file "$build\base.apk" -C $dex classes.dex
    Invoke-AndroidBuildStep $align -f 4 "$build\base.apk" "$build\aligned.apk"
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -jar $signer sign --ks $KeyStore --ks-key-alias $KeyAlias --ks-pass env:MAKABAKA_KS_PASS --key-pass env:MAKABAKA_KS_PASS --v4-signing-enabled false --out "$build\signed.apk" "$build\aligned.apk"
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -jar $signer verify --verbose --print-certs "$build\signed.apk"
    Invoke-AndroidBuildStep $align -c 4 "$build\signed.apk"
    Invoke-AndroidBuildStep $aapt dump badging "$build\signed.apk"
    Invoke-AndroidBuildStep "$BuildTools\dexdump.exe" -c "$dex\classes.dex"
    Invoke-AndroidBuildStep $java $homeOption $tmpOption -cp $test cn.makabaka.recipes.PackagedWebTest "$assets\web" "$build\signed.apk"
    $new = Get-AndroidReleaseInfo "$build\signed.apk"
    if ($new.Package -ne $manifest.manifest.GetAttribute('package') -or
        $new.VersionCode -ne [int]$manifest.manifest.GetAttribute('android:versionCode') -or
        $new.VersionName -ne $version.ToString()) {
        throw 'APK metadata does not match the source manifest.'
    }
    if ($PreviousApk) {
        $old = Get-AndroidReleaseInfo $PreviousApk
        if ($old.Package -ne $new.Package -or $old.Certificate -ne $new.Certificate -or $old.VersionCode -ge $new.VersionCode) {
            throw 'Upgrade check failed. Verify the package, signing certificate and versionCode.'
        }
        Write-Output "Upgrade metadata verified: $($old.Package), $($old.VersionCode) -> $($new.VersionCode), identical signing certificate."
    }
    Copy-Item -LiteralPath "$build\signed.apk" -Destination $outputApk
    Get-FileHash -LiteralPath $outputApk -Algorithm SHA256 | Format-List
} finally {
    $env:MAKABAKA_KS_PASS = $passwordEnv
}
