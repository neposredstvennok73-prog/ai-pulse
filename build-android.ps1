param([string]$Sdk=$env:ANDROID_HOME)
$ErrorActionPreference='Stop'
if(!$Sdk){throw 'Pass -Sdk with the path to your Android SDK'}
$t=Join-Path $Sdk 'build-tools\35.0.0'
$j=Join-Path $Sdk 'platforms\android-34\android.jar'
$d=$PSScriptRoot
$a=Join-Path $d 'android'
$b=Join-Path $d ('build\'+[guid]::NewGuid().ToString('N'))
$out=Join-Path $d 'dist'
foreach($p in @($out,$b,"$b\classes","$b\dex")){New-Item -ItemType Directory -Path $p -Force|Out-Null}
function Step([string]$f,[string[]]$p){& $f @p;if($LASTEXITCODE){throw "Build failed: $f ($LASTEXITCODE)"}}
$files=@(Get-ChildItem -LiteralPath "$a\src" -Recurse -File -Filter '*.java' | ForEach-Object FullName)
Step 'javac' (@('-encoding','UTF-8','--release','8','-classpath',$j,'-d',"$b\classes")+$files)
Step 'jar' @('cf',"$b\program.jar",'-C',"$b\classes",'.')
Step (Join-Path $t 'd8.bat') @('--min-api','26','--lib',$j,'--output',"$b\dex","$b\program.jar")
Step (Join-Path $t 'aapt2.exe') @('compile','--dir',"$a\res",'-o',"$b\compiled-res.zip")
Step (Join-Path $t 'aapt2.exe') @('link','-I',$j,'--manifest',"$a\AndroidManifest.xml",'-o',"$b\base.apk","$b\compiled-res.zip")
Push-Location -LiteralPath "$b\dex"
try{Step (Join-Path $t 'aapt.exe') @('add',"$b\base.apk",'classes.dex')}finally{Pop-Location}
Step (Join-Path $t 'zipalign.exe') @('-f','4',"$b\base.apk","$out\AI-Pulse-3.0-beta.4-unsigned.apk")
