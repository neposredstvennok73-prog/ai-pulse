'use strict';
const {spawn}=require('node:child_process'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {privateIPv4}=require('../desktop/pair.cjs');
(async()=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'pulse-e2e-'));
 const host=Object.values(os.networkInterfaces()).flat().find(i=>!i.internal&&privateIPv4(i.address))?.address;
 assert.ok(host,'LAN interface required');
 const child=spawn(process.execPath,['desktop/start.cjs'],{env:{...process.env,HOME:home,AI_PULSE_HOST:host},stdio:['ignore','pipe','pipe']});
 let stderr='';
 child.stderr.on('data',b=>{stderr+=b;});
 const ended=new Promise(resolve=>child.once('exit',resolve));
 try{
 const url=await new Promise((resolve,reject)=>{
  const timeout=setTimeout(()=>reject(Error('Launcher timeout')),6000);
  let output='';child.stdout.on('data',b=>{output+=b;const m=output.match(/http:\/\/127\.0\.0\.1:\d+\/pair\/[a-zA-Z0-9_-]{32}/);if(m){clearTimeout(timeout);resolve(m[0]);}});
  child.once('exit',()=>{clearTimeout(timeout);reject(Error(stderr||'Launcher exited'));});
 });
 const html=await (await fetch(url)).text();
 const u=new URL(html.match(/href="(http:[^"]+)"/)[1]),key=u.hash.slice(1);
 assert.equal(u.hostname,host);assert.equal(u.port,'8767');assert.equal(key,fs.readFileSync(path.join(home,'AppData','Local','AI Pulse Beta','pairing.txt'),'utf8').trim());
 assert.equal((await fetch(u.origin+'/')).status,200);
 assert.equal((await fetch(u.origin+'/stats')).status,401);
 const stats=await fetch(u.origin+'/stats',{headers:{Authorization:'Bearer '+key}});
 assert.equal(stats.status,200);assert.equal((await stats.json()).connection.canControl,false);
 if(process.env.AI_PULSE_QR_DECODER){
  const jsQR=require(process.env.AI_PULSE_QR_DECODER),{PNG}=require('pngjs');
  const qr=PNG.sync.read(Buffer.from(html.match(/data:image\/png;base64,([A-Za-z0-9+/=]+)/)[1],'base64'));
  assert.equal(jsQR(new Uint8ClampedArray(qr.data),qr.width,qr.height).data,u.href);
 }
 console.log('Launcher, pairing link, QR page and protected read-only dashboard verified.');
 }finally{child.kill('SIGTERM');await ended;fs.rmSync(home,{recursive:true,force:true});}
})().catch(e=>{console.error(e.message);process.exitCode=1});
