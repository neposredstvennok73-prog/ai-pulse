'use strict';
const os=require('node:os'),path=require('node:path'),{execFile}=require('node:child_process');
const {promisify}=require('node:util'),{privateIPv4}=require('./pair.cjs');
const exec=promisify(execFile);
const virtual=/\b(vpn|tun|tap|wireguard|tailscale|zerotier|hyper-v|vmware|virtualbox|vbox|virtual|wsl|docker|loopback|hamachi|openvpn|clash)\b/i;
function candidatesFrom(interfaces){
 return [...new Map(Object.entries(interfaces).flatMap(([name,rows])=>(rows??[]).filter(x=>!x.internal&&privateIPv4(x.address)).map(x=>[x.address,{name,address:x.address}]))).values()];
}
function chooseNetwork(candidates,routes=[],requested){
 if(requested){
  const match=candidates.find(c=>c.address===requested);
  if(!match)throw Error('Выбранная сеть сейчас недоступна. Выбери другую сеть.');
  return match;
 }
 const ordinary=candidates.filter(c=>!virtual.test(c.name));
 const metric=(x)=>typeof x.metric==='number'&&Number.isFinite(x.metric)?x.metric:Number.MAX_SAFE_INTEGER;
 const routesByPriority=routes.filter(r=>r&&r.physical===true).sort((a,b)=>metric(a)-metric(b));
 for(const r of routesByPriority){
  const match=ordinary.find(c=>c.address===r.address);
  if(match)return match;
 }
 return ordinary.length===1?ordinary[0]:null;
}
async function windowsRoutes(){
 if(process.platform!=='win32')return [];
 const ps=path.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
 const script=[
  "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);",
  "$physical=@(Get-NetAdapter -Physical -ErrorAction Stop | Where-Object Status -eq 'Up' | Select-Object -ExpandProperty ifIndex);",
  "$out=@(foreach($i in @(Get-NetIPConfiguration -ErrorAction Stop)){",
  "if($null -ne $i.IPv4DefaultGateway -and $physical -contains $i.InterfaceIndex){",
  "foreach($a in @($i.IPv4Address)){if($a.IPAddress){",
  "$m=($i.NetIPv4Interface|Select-Object -First 1).InterfaceMetric;",
  "[pscustomobject]@{address=[string]$a.IPAddress;physical=$true;metric=if($null -ne $m){[int]$m}else{65535}}",
  "}}}}); ConvertTo-Json -Compress -InputObject $out"
 ].join(' ');
 try {
  const {stdout}=await exec(ps,['-NoLogo','-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',windowsHide:true,maxBuffer:32768,timeout:6500});
  const value=JSON.parse(stdout.trim().replace(/^\uFEFF/,''));
  return Array.isArray(value)?value:[];
 }catch{return [];}
}
async function findNetwork(requested=process.env.AI_PULSE_HOST){
 const candidates=candidatesFrom(os.networkInterfaces());
 const routes=requested||candidates.length===1?[]:await windowsRoutes();
 return {candidates,match:chooseNetwork(candidates,routes,requested)};
}
function replacementAddress(interfaces,name,current){
 const links=candidatesFrom(interfaces).filter(x=>x.name===name);
 return links.length===1&&links[0].address!==current?links[0].address:null;
}
module.exports={candidatesFrom,chooseNetwork,findNetwork,replacementAddress};
