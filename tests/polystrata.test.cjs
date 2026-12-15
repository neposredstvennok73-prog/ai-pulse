'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {parsePolyStrataStatus,probePolyStrata}=require('../server/pulse-polystrata.cjs');
const fixture=()=>{const now=Math.floor(Date.now()/1000);return {
 service:'strata',model:'default.gguf',loaded:true,started:now-90,
 context:{native:8192},activity:{in_flight:0},slots:[],
 last_timings:{at:now,predicted_per_second:21.5,predicted_n:43,predicted_ms:2000,prompt_per_second:100},
 private_text:'not forwarded'
};};
test('uses the engine rate, never an estimate or a duplicate slice',()=>{
 const f=fixture(),p=parsePolyStrataStatus(f);
 assert.equal(p.completed.avg,21.5);assert.equal(p.completed.tokens,43);assert.equal(p.completed.durationMs,2000);assert.equal(p.prefill,null);
 assert.equal(parsePolyStrataStatus(f).completed.id,p.completed.id);
 assert.equal(parsePolyStrataStatus({...f,service:'other'}),null);
 assert.equal(parsePolyStrataStatus({...f,last_timings:{...f.last_timings,predicted_per_second:null}}).completed,null);
 assert.equal(parsePolyStrataStatus({...f,last_timings:{...f.last_timings,at:f.started-100}}).completed,null);
 const busy=parsePolyStrataStatus({...f,slots:[{is_processing:true,phase:'prefilling',prefill_done:6,prefill_total:10}]});
 assert.deepEqual(busy.prefill,{rate:null,percent:60});
 assert.equal(parsePolyStrataStatus({...f,slots:[{is_processing:true,phase:'generating'}]}).phase,'decode');
 assert.ok(!JSON.stringify(p).includes(f.private_text));
});
test('only reads /v1/status; auth remains local and numbers reach the history',async()=>{
 const key='fixture-only';
 const payload=fixture();
 const requests=[];
 const s=http.createServer((req,res)=>{
  requests.push({path:req.url,method:req.method});
  if(req.headers.authorization!=='Bearer '+key){res.writeHead(401);return res.end();}
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify(payload));
 });
 await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));
 const port=s.address().port;
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'pulse-poly-'));
 const before=process.env.AI_PULSE_POLYSTRATA_API_KEY,beforePort=process.env.AI_PULSE_POLYSTRATA_PORT;
 process.env.AI_PULSE_POLYSTRATA_API_KEY=key;
 process.env.AI_PULSE_POLYSTRATA_PORT=String(port);
 const {createReader}=require('../server/pulse-read-v3.cjs');
 const reader=createReader({stateDir:dir,sampleMs:2400});
 try{
  assert.equal((await probePolyStrata(port)).connection,'authRequired');
  assert.equal((await probePolyStrata(port,key)).completed.avg,21.5);
  reader.start();
  let p;
  for(let i=0;i<28;i++){
   p=reader.snapshot().profiles.find(x=>x.id==='polystrata');
   if(p?.last===21.5)break;
   await new Promise(resolve=>setTimeout(resolve,120));
  }
  assert.equal(p.last,21.5);assert.equal(p.model,'default.gguf');
  assert.equal(p.live,null);assert.equal(p.phase,'idle');
  const opts={source:'polystrata',kind:'runs',windowMs:60000};
  await reader.sampleOnce();
  assert.equal(reader.history(opts).runs.length,1);
  assert.equal(reader.history(opts).runs[0].recordedBy,'PolyStrata API');
  assert.ok(requests.every(x=>x.path==='/v1/status'&&x.method==='GET'));
  assert.ok(!JSON.stringify(reader.snapshot()).includes(key));
 }finally{
  reader.stop();
  if(before===undefined)delete process.env.AI_PULSE_POLYSTRATA_API_KEY;else process.env.AI_PULSE_POLYSTRATA_API_KEY=before;
  if(beforePort===undefined)delete process.env.AI_PULSE_POLYSTRATA_PORT;else process.env.AI_PULSE_POLYSTRATA_PORT=beforePort;
  await new Promise(resolve=>s.close(resolve));await fs.rm(dir,{recursive:true,force:true});
 }
});
