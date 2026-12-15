'use strict';
const http=require('node:http'),fs=require('node:fs/promises'),path=require('node:path');
const {privateIPv4}=require('./pair.cjs');
const failure=()=>Object.assign(new Error('AI Pulse pairing endpoint did not pass verification'),{code:'PAIRING_NOT_READY'});
function statsRequest(target,secret){
 return new Promise((resolve,reject)=>{
  const req=http.get(target,{agent:false,signal:AbortSignal.timeout(2500),headers:{Authorization:'Bearer '+secret}},res=>{
   if(res.statusCode!==200){res.destroy();reject(failure());return;}
   let body='';
   res.setEncoding('utf8');
   res.on('error',()=>reject(failure()));
   res.on('data',chunk=>{body+=chunk;if(body.length>262144){res.destroy();reject(failure());}});
   res.on('end',()=>{try{resolve(JSON.parse(body));}catch{reject(failure());}});
  });
  req.on('error',()=>reject(failure()));
 });
}
async function confirmPairing(value,request=statsRequest){
 let u;
 try{u=new URL(value);}catch{throw failure();}
 if(u.protocol!=='http:'||!privateIPv4(u.hostname)||u.port!=='8767'||u.pathname!=='/'||u.search||u.username||u.password||!/^#[A-Za-z0-9_-]{32}$/.test(u.hash))throw failure();
 const stats=await request(new URL('/stats',u.origin),u.hash.slice(1));
 if(stats?.schemaVersion!==3||stats?.connection?.canControl!==false||!Array.isArray(stats?.profiles))throw failure();
}
function localDrivePath(v){
 return typeof v==='string'&&v.length<=512&&/^[a-z]:\\[^<>:"|?*\x00-\x1F]+$/i.test(v)&&!v.split('\\').includes('..')&&!v.includes('/');
}
function useLocalTelemetry(values,env=process.env){
 if(localDrivePath(values?.modelRoot)&&!env.AI_PULSE_MODEL_ROOT)env.AI_PULSE_MODEL_ROOT=path.win32.normalize(values.modelRoot);
 if(localDrivePath(values?.llamaLog)&&/\.log$/i.test(values.llamaLog)&&!env.AI_PULSE_LLAMA_LOG)env.AI_PULSE_LLAMA_LOG=path.win32.normalize(values.llamaLog);
}
async function applyLocalTelemetry(file){
 try{
  const f=await fs.open(file,'r');
  try{const s=await f.stat();if(s.isFile()&&s.size<=4096)useLocalTelemetry(JSON.parse((await f.readFile('utf8')).replace(/^\uFEFF/,'')));}
  finally{await f.close();}
 }catch{}
}
module.exports={confirmPairing,useLocalTelemetry,applyLocalTelemetry};
