param(
  [Parameter(Mandatory=$true)][string]$RuntimeDirectory,
  [string]$DependenciesDirectory = "$PSScriptRoot\node_modules"
)
$ErrorActionPreference='Stop'
$runtime=(Resolve-Path -LiteralPath $RuntimeDirectory).ProviderPath
$deps=(Resolve-Path -LiteralPath $DependenciesDirectory).ProviderPath
foreach($n in @('node.exe','LICENSE-Node.js.txt')){if(!(Test-Path -LiteralPath (Join-Path $runtime $n) -PathType Leaf)){throw "Missing runtime file: $n"}}
if(!(Test-Path -LiteralPath (Join-Path $deps 'qrcode\package.json') -PathType Leaf)){throw 'Run npm ci before packaging or supply the locked dependencies.'}
$nodeVersion=& (Join-Path $runtime 'node.exe') --version
if($LASTEXITCODE -or $nodeVersion -ne 'v24.24.0'){throw 'Unexpected Node runtime version'}
$root=$PSScriptRoot
if(Test-Path -LiteralPath (Join-Path $root 'desktop\telemetry.local.json')){
 throw 'Remove the machine-local telemetry configuration from the source checkout before packaging.'
}
$dist=Join-Path $root 'dist'
New-Item -ItemType Directory -Path $dist -Force|Out-Null
$out=Join-Path $dist 'AI-Pulse-3.0-rc.1-Windows-x64.zip'
if(Test-Path -LiteralPath $out){throw 'Release ZIP already exists; will not overwrite it'}
$stage=Join-Path $dist ('stage-'+[guid]::NewGuid().ToString('n'))
$app=Join-Path $stage 'AI-Pulse-Windows'
New-Item -ItemType Directory -Path $app -Force|Out-Null
$framework=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$csc=Join-Path $framework 'csc.exe'
if(!(Test-Path -LiteralPath $csc)){throw '.NET Framework compiler missing'}
$src=Join-Path $root 'desktop\windows\Launcher.cs'
$exe=Join-Path $app 'AI-Pulse.exe'
$cscArgs=@('/nologo','/target:winexe','/platform:x64','/langversion:5','/codepage:65001','/optimize+','/r:System.dll','/r:System.Core.dll','/r:System.Drawing.dll','/r:System.Windows.Forms.dll','/r:System.Web.Extensions.dll',('/out:'+$exe))
$icon=Join-Path $root 'desktop\windows\ai-pulse.ico'
if(Test-Path -LiteralPath $icon){$cscArgs+=('/win32icon:'+$icon)}
& $csc @cscArgs $src (Join-Path $root 'desktop\windows\ReleaseUpdates.cs')
if($LASTEXITCODE -or !(Test-Path -LiteralPath $exe)){throw 'Could not compile the Windows launcher'}
$test=Start-Process -FilePath $exe -ArgumentList '--self-test' -Wait -PassThru -WindowStyle Hidden
if($test.ExitCode -ne 0){throw "Launcher self-test failed: $($test.ExitCode)"}
foreach($n in @('desktop','server','licenses','README.md','package.json','package-lock.json')){
 Copy-Item -LiteralPath (Join-Path $root $n) -Destination $app -Recurse
}
Copy-Item -LiteralPath $runtime -Destination (Join-Path $app 'runtime') -Recurse
Copy-Item -LiteralPath $deps -Destination (Join-Path $app 'node_modules') -Recurse
Compress-Archive -LiteralPath $app -DestinationPath $out -CompressionLevel Optimal
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z=[IO.Compression.ZipFile]::OpenRead($out)
try {
 foreach($n in @('AI-Pulse.exe','runtime/node.exe','desktop/start.cjs','desktop/network.cjs','server/ai-pulse-v3.cjs','node_modules/qrcode/package.json')){
  if(!($z.Entries.FullName.Replace('\','/') -contains "AI-Pulse-Windows/$n")){throw "Incomplete ZIP: $n"}
 }
}finally{$z.Dispose()}
$hash=(Get-FileHash -Algorithm SHA256 -LiteralPath $out).Hash.ToLowerInvariant()
"$hash  AI-Pulse-3.0-rc.1-Windows-x64.zip"|Set-Content -LiteralPath (Join-Path $dist 'SHA256SUMS-Windows.txt') -Encoding ASCII
Write-Output $out
