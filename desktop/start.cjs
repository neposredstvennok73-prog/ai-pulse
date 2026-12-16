'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process');
const {createInterface}=require('node:readline/promises');
const qr=require('qrcode');
const {pairingLink,createPairPage}=require('./pair.cjs');
const {findNetwork,replacementAddress}=require('./network.cjs');
const {confirmPairing,applyLocalTelemetry}=require('./ready.cjs');
const windowMode=process.argv.includes('--window');
const emit=x=>process.stdout.write(JSON.stringify(x)+'\n');
async function chooseHost(){
 const {candidates,match}=await findNetwork();
 if(match)return match;
 if(!candidates.length)throw Error('Не найдена домашняя сеть. Подключи компьютер к роутеру и попробуй снова.');
 if(windowMode)throw Error('Не удалось выбрать домашнюю сеть. Нажми «Другая сеть» и выбери Wi-Fi или Ethernet от своего роутера.');
 candidates.forEach(({name,address},i)=>console.log((i+1)+'. '+name+' ('+address+')'));
 const rl=createInterface({input:process.stdin,output:process.stdout});
 try {
  const a=(await rl.question('Выбери номер Wi-Fi или Ethernet домашней сети: ')).trim();
  const entry=/^[1-9]\d*$/.test(a)?candidates[Number(a)-1]:null;
  if(!entry)throw Error('Не выбрана домашняя сеть.');
  return entry;
 }finally{rl.close();}
}
async function main(){
 await applyLocalTelemetry(path.join(__dirname,'telemetry.local.json'));
 const {createApp}=require('../server/ai-pulse-v3.cjs');
 const {address:host,name:networkName}=await chooseHost(),port=8767;
 const root=path.join(os.homedir(),'AppData','Local','AI Pulse Beta');
 const startApp=address=>createApp({host:address,port,stateDir:path.join(root,'v3-desktop'),pairingDir:root});
 let app=startApp(host), currentHost=host, pair;
 const ready=async address=>{
  const key=(await fs.readFile(path.join(root,'pairing.txt'),'utf8')).trim();
  const url=pairingLink(address,port,key);
  await confirmPairing(url);
  if(windowMode)emit({kind:'ready',panelUrl:url,qrPngBase64:await qr.toBuffer(url,{width:360,margin:4,errorCorrectionLevel:'M'}).then(x=>x.toString('base64')),networkName});
  return url;
 };
 try{
  await app.start();
  const panelUrl=await ready(host);
  if(!windowMode){
   pair=await createPairPage(panelUrl);
   console.log('AI Pulse работает. Окно можно свернуть; чтобы остановить, нажми Ctrl+C.');
   console.log('Если браузер не открылся, открой эту страницу на самом ПК: '+pair.url);
   if(process.platform==='win32'){
    const exe=path.join(process.env.SystemRoot??'C:\\Windows','System32','rundll32.exe');
    execFile(exe,['url.dll,FileProtocolHandler',pair.url],{windowsHide:true},()=>{});
   }
  }
 }catch(e){
  await app.stop();
  if(e.code==='EADDRINUSE')throw Error('AI Pulse уже запущен или занят порт 8767. Закрой старое окно запуска и повтори.');
  if(e.code==='EADDRNOTAVAIL')throw Error('Адрес этой сети изменился. Выбери сеть заново.');
  throw e;
 }
 let stopping=false,moving=null;
 async function rebind(){
  // Do not switch to a VPN or another adapter, or guess among several addresses.
  const next=replacementAddress(os.networkInterfaces(),networkName,app?currentHost:null);
  if(!next)return;
  const prior=app;app=null;
  await prior?.stop();if(stopping)return;
  let replacement;
  try{
   replacement=startApp(next);await replacement.start();
   if(stopping){await replacement.stop();return;}
   await ready(next);app=replacement;currentHost=next;
  }catch{await replacement?.stop();}
 }
 const timer=windowMode?setInterval(()=>{
  if(!stopping&&!moving)moving=rebind().catch(()=>{}).finally(()=>{moving=null;});
 },3000):null;
 async function stop(){if(stopping)return;stopping=true;clearInterval(timer);if(windowMode)process.stdin.pause();await moving;await Promise.all([pair?.close(),app?.stop()]);}
 process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
 if(windowMode){process.stdin.once('end',()=>void stop());process.stdin.resume();}
}
main().catch(e=>{
 const message=e.code?'Не удалось запустить AI Pulse ('+e.code+').':String(e.message||'Не удалось запустить AI Pulse.').slice(0,300);
 if(windowMode)emit({kind:'error',message});else console.error(message);
 process.exitCode=1;
});
