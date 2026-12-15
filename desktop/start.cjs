'use strict';
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {execFile}=require('node:child_process');
const {createInterface}=require('node:readline/promises');
const {createApp}=require('../server/ai-pulse-v3.cjs');
const {privateIPv4,pairingLink,createPairPage}=require('./pair.cjs');
async function chooseHost(){
 const candidates=[...new Map(Object.entries(os.networkInterfaces()).flatMap(([name,rows])=>(rows??[]).filter(x=>!x.internal&&privateIPv4(x.address)).map(x=>[x.address,{name,address:x.address}]))).values()];
 if(process.env.AI_PULSE_HOST){
  if(!candidates.some(x=>x.address===process.env.AI_PULSE_HOST))throw Error('AI_PULSE_HOST не совпадает с адресом этого ПК.');
  return process.env.AI_PULSE_HOST;
 }
 if(!candidates.length)throw Error('Не найден адрес домашней сети. Подключи ПК к роутеру и запусти снова.');
 if(candidates.length===1)return candidates[0].address;
 candidates.forEach(({name,address},i)=>console.log((i+1)+'. '+name+' ('+address+')'));
 const rl=createInterface({input:process.stdin,output:process.stdout});
 try {
  const a=(await rl.question('Выбери номер Wi-Fi или Ethernet домашней сети: ')).trim();
  const entry=/^[1-9]\d*$/.test(a)?candidates[Number(a)-1]:null;
  if(!entry)throw Error('Не выбрана домашняя сеть.');
  return entry.address;
 }finally{rl.close();}
}
async function main(){
 const host=await chooseHost(), port=8767;
 const root=path.join(os.homedir(),'AppData','Local','AI Pulse Beta');
 const app=createApp({host,port,stateDir:path.join(root,'v3'),pairingDir:root});
 let pair;
 try {
  await app.start();
  const secret=(await fs.readFile(path.join(root,'pairing.txt'),'utf8')).trim();
  pair=await createPairPage(pairingLink(host,port,secret));
 }catch(e){await app.stop();if(e.code==='EADDRINUSE')throw Error('Порт занят. Закрой уже запущенный AI Pulse и попробуй снова.');throw e;}
 console.log('AI Pulse работает. Окно можно свернуть; чтобы остановить, нажми Ctrl+C.');
 console.log('Если браузер не открылся, открой эту страницу на самом ПК: '+pair.url);
 if(process.platform==='win32'){
  const exe=path.join(process.env.SystemRoot??'C:\\Windows','System32','rundll32.exe');
  execFile(exe,['url.dll,FileProtocolHandler',pair.url],{windowsHide:true},()=>{});
 }
 let stopping=false;
 async function stop(){if(stopping)return;stopping=true;await Promise.all([pair.close(),app.stop()]);}
 process.once('SIGINT',()=>void stop());process.once('SIGTERM',()=>void stop());
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
