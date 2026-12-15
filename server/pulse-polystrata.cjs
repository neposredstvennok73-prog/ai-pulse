'use strict';
const http=require('node:http');
const crypto=require('node:crypto');
function number(v,min=0,max=Number.MAX_SAFE_INTEGER){
 return typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:null;
}
function label(v){
 return typeof v==='string'?v.trim().replace(/[\x00-\x1f\x7f]/g,'').split(/[\\/]/).pop().slice(0,150)||null:null;
}
function parsePolyStrataStatus(data,now=Date.now()){
 if(!data||data.service!=='strata')return null;
 const model=label(data.model),ctxMax=number(data.context?.native??data.cache_max_tokens,1);
 const slots=Array.isArray(data.slots)?data.slots.slice(0,64):[];
 const slot=slots.find(s=>s?.is_processing&&s.phase==='generating')??slots.find(s=>s?.is_processing&&s.phase==='prefilling');
 const phase=slot?.phase==='generating'?'decode':slot?.phase==='prefilling'?'prefill':null;
 const prefillDone=number(slot?.prefill_done),prefillTotal=number(slot?.prefill_total,1);
 const prefill=phase==='prefill'&&prefillDone!==null&&prefillTotal!==null?{rate:null,percent:Math.round(Math.min(100,100*prefillDone/prefillTotal))}:null;
 const timing=data.last_timings, completedAt=number(timing?.at,1), started=number(data.started,1);
 const t=completedAt===null?null:Math.floor(completedAt*1000);
 const avg=number(timing?.predicted_per_second,0.001,50000),tokens=number(timing?.predicted_n,1);
 const durationMs=number(timing?.predicted_ms,0.001),prefillRate=number(timing?.prompt_per_second,0.001,50000);
 let completed=null;
 if(t!==null&&t>=now-86400000&&t<=now+5000&&(started===null||completedAt>=started)&&avg!==null&&tokens!==null&&Number.isInteger(tokens)){
  const id=crypto.createHash('sha256').update(JSON.stringify([started,t,avg,tokens,durationMs,prefillRate])).digest('hex').slice(0,24);
  completed={id,t,model,quant:null,avg,peak:null,tokens,durationMs,ttftMs:null,prefillRate,ctxUsed:null,ctxMax,recordedBy:'PolyStrata API'};
 }
 return {connection:'ready',model,ctxMax,models:model?[{model,ctxMax}]:[],loadStatus:data.loaded===true?'loaded':data.loaded===false?'unloaded':null,phase,prefill,completed};
}
async function probePolyStrata(port,key){
 if(!Number.isInteger(port)||port<1024||port>65535)return null;
 const headers={Accept:'application/json'};
 if(typeof key==='string'&&/^[\x21-\x7E]{1,512}$/.test(key))headers.Authorization='Bearer '+key;
 return new Promise(resolve=>{
  let settled=false;
  const done=v=>{if(!settled){settled=true;resolve(v);}};
  const req=http.get({host:'127.0.0.1',port,path:'/v1/status',headers,agent:false},res=>{
   if(res.statusCode!==200){res.destroy();return done({connection:[401,403].includes(res.statusCode)?'authRequired':'unreachable'});}
   const chunks=[];let bytes=0;
   res.on('data',chunk=>{bytes+=chunk.length;if(bytes>131072){req.destroy();done({connection:'unreachable'});}else chunks.push(chunk);});
   res.on('end',()=>{try{done(parsePolyStrataStatus(JSON.parse(Buffer.concat(chunks).toString('utf8')))??{connection:'unreachable'});}catch{done({connection:'unreachable'});}});
   res.on('error',()=>done({connection:'unreachable'}));
  });
  const timer=setTimeout(()=>{req.destroy();done({connection:'unreachable'});},1300);
  req.once('close',()=>clearTimeout(timer));
  req.once('error',()=>done({connection:'unreachable'}));
 });
}
module.exports={parsePolyStrataStatus,probePolyStrata};
