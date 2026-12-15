'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createApp,createMobilePresence}=require('../server/ai-pulse-v3.cjs');
let now=0;const mobile=createMobilePresence('192.168.1.10',()=>now);
mobile.observe('192.168.1.10','Mozilla Android');mobile.observe('192.168.1.12','Windows');mobile.observe('8.8.4.4','iPhone');assert.equal(mobile.active(),false);
mobile.observe('192.168.1.12','Mozilla Android');assert.equal(mobile.active(),true);
now=12000;assert.equal(mobile.active(),false);
const raw=fs.readFileSync(path.join(__dirname,'../server/monitor-v3.html'),'utf8');
const garden=raw.slice(raw.indexOf('const garden='),raw.indexOf("addEventListener('resize',()=>{measureGarden()"));
assert.ok(garden.includes('function tickGarden'));
function measure(width,height){
 const ink=[];const ctx={clearRect(){ink.length=0},fillText(c,x,y){ink.push([x,y,this.fillStyle])},setTransform(){}};
 const s=vm.createContext({$:()=>({clientWidth:width,clientHeight:height,getContext:()=>ctx}),devicePixelRatio:1,ink,requestAnimationFrame:()=>{throw Error('Unexpected animation callback')},document:{hidden:true},quiet:{matches:false},motion:true});
 return vm.runInContext(''+garden+
   '\nmeasureGarden();artClock=0;drawGarden();const closed=ink.slice();artWake=1;artClock=1000*Math.PI/.86;drawGarden();const open=ink.slice(); tickGarden(500); if(!(gardenWakeStep(0,true,100)>gardenWakeStep(1,false,100)-.8 && gardenWakeStep(1,false,100)<1))throw Error("Wake timing failed");'+
   '\n({closed:closed.filter(p=>p[1]<artH*.31).length,open:open.filter(p=>p[1]<artH*.31).length})',s);
}
(async()=>{
 for(const size of [[390,844],[844,390],[1024,768]]){
   const m=measure(...size);assert.ok(m.closed>0&&m.open>m.closed*1.35,JSON.stringify(m));console.log(size.join('x'),m);
 }
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ai-pulse-beta-qa-'));
 const state=path.join(temp,'state');
 const app=createApp({host:'127.0.0.1',port:18767,allowTestLoopback:true,stateDir:state,pairingDir:temp});
 try{
  await app.start();
  const base='http://127.0.0.1:18767',key=fs.readFileSync(path.join(temp,'pairing.txt'),'utf8');
  const r=await fetch(base+'/');assert.equal(r.status,200);assert.equal((await r.text()),raw);assert.ok(r.headers.get('content-security-policy'));
  assert.equal((await fetch(base+'/stats')).status,401);
  const stats=await fetch(base+'/stats',{headers:{authorization:'Bearer '+key}});assert.equal(stats.status,200);
  const json=await stats.json();assert.equal(json.schemaVersion,3);assert.equal(json.connection.canControl,false);assert.equal(json.connection.mobileActive,false);assert.ok('hardware' in json);
  const write=await fetch(base+'/api/models',{method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json'},body:'{}'});assert.equal(write.status,403);
  console.log('HTTP page, auth, stats, read-only mode and live telemetry shape passed.');
 }finally{await app.stop();}
})().catch(e=>{console.error(e.message);process.exitCode=1});

