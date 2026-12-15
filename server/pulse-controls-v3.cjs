'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),{spawn}=require('node:child_process');
const PORT=18086, BASE='http://127.0.0.1:'+PORT;
const finite=(v,min=0)=>typeof v==='number'&&Number.isFinite(v)&&v>=min?v:null;
function createControl({stateDir,reader,modelRoot=process.env.AI_PULSE_MODEL_ROOT||path.join(os.homedir(),'AI-Models'),fetcher=fetch,spawnChild=spawn}){
 const exe=path.join(modelRoot,'llama.cpp-b13098','llama-server.exe');
 let child=null,settings=null,lifecycle='offline',lastError=null,localKey=null,lines=[],current=null,results=readResults(),cancel=null,foundCache=null,foundAt=0;
 function readResults(){try{const f=path.join(stateDir,'benchmarks.json');if(fs.statSync(f).size>300000)return [];const a=JSON.parse(fs.readFileSync(f,'utf8'));return Array.isArray(a)?a.slice(0,100):[];}catch{return [];}}
 function writeResults(){const f=path.join(stateDir,'benchmarks.json'), tmp=f+'.tmp';fs.writeFileSync(tmp,JSON.stringify(results),{mode:0o600});fs.renameSync(tmp,f);}
 function discover(force=false){
  if(!force&&foundCache&&Date.now()-foundAt<12000)return foundCache;
  const found=[];
  function scan(dir,depth){if(depth>2||found.length>=60)return;
   let entries;try{entries=fs.readdirSync(dir,{withFileTypes:true});}catch{return;}
   for(const e of entries){if(found.length>=60)break;const p=path.join(dir,e.name);
    if(e.isSymbolicLink())continue;
    if(e.isDirectory())scan(p,depth+1);
    else if(e.isFile()&&/\.gguf$/i.test(e.name)){
     let fd;try{fd=fs.openSync(p,'r');const b=Buffer.alloc(4);fs.readSync(fd,b,0,4,0);if(b.toString()!=='GGUF')continue;}
     catch{continue;}finally{if(fd!==undefined)fs.closeSync(fd);}
     const label=e.name.slice(0,-5), id=crypto.createHash('sha256').update(path.relative(modelRoot,p)).digest('hex').slice(0,18);
     found.push({id,label,quant:label.match(/(?:^|[-.])((?:I?Q\d+|BF16|F16|F32)(?:_[A-Z0-9]+){0,2})(?:[-.]|$)/i)?.[1]?.toUpperCase()??null,file:p,bytes:fs.statSync(p).size});
    }
   }
  }
  scan(modelRoot,0);foundAt=Date.now();foundCache=found;return found;
 }
 function managedState(){return {status:lifecycle,error:lastError,modelId:settings?.modelId??null,model:settings?.model?.label??null,quant:settings?.model?.quant??null,context:settings?.context??null,temperature:settings?.temperature??null};}
 function describe(){return {models:discover().map(({file,...m})=>m),managed:managedState()};}
 function fail(code,status=400){const e=new Error(code);e.status=status;throw e;}
 function normalize(m){
  if(!m||typeof m.modelId!=='string')fail('select_model');
  const model=discover(true).find(x=>x.id===m.modelId);
  if(!model)fail('unknown_model',404);
  const context=Number(m.context??4096), temperature=Number(m.temperature??0.7);
  if(!Number.isInteger(context)||context<512||context>32768||!Number.isFinite(temperature)||temperature<0||temperature>2)fail('invalid_settings');
  return {modelId:model.id,model,context,temperature};
 }
 function add(line){if(!/slot|server|load_tensors|llama_model_loader|error|ready|listening|performance|version/i.test(line))return;
  if(/prompt:|api.key|authorization|bearer|response:|payload/i.test(line))return;
  if(/^\d+\.\d+\.\d+\.\d+\s+[IWD]\s+(?:srv|slot)\s/.test(line)&&/print_timing|prompt processing,|all slots are idle|stop processing:/.test(line)&&!/prompt:|api.key|authorization|bearer|response:|payload/i.test(line)){
   try{const f=path.join(stateDir,'managed-timing.log');if(fs.existsSync(f)&&fs.statSync(f).size>2e6)fs.writeFileSync(f,'');fs.appendFileSync(f,line.slice(0,460)+'\n');}catch{}
  }
  lines.push(line.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,350));if(lines.length>160)lines.shift();
 }
 function pipe(stream){let partial='';stream?.on('data',b=>{partial+=b.toString('utf8');const all=partial.split(/\r?\n/);partial=(all.pop()??'').slice(-1000);all.forEach(add);});}
 async function start(m){
  if(child)fail('already_managed',409);
  const next=normalize(m);
  const other=(reader.snapshot().profiles??[]).some(p=>p.running&&['qwen','llamacpp','ollama','lmstudio','jan','kobold'].includes(p.id));
  if(other)fail('other_local_engine_running',409);
  if(!fs.existsSync(exe))fail('llama_binary_unavailable',503);
  if(!path.resolve(next.model.file).toLowerCase().startsWith(path.resolve(modelRoot).toLowerCase()+path.sep))fail('invalid_model_path');
  let occupied=false;try{await fetcher(BASE+'/health',{redirect:'error',signal:AbortSignal.timeout(650)});occupied=true;}catch{}if(occupied)fail('reserved_port_in_use',409);
  localKey=crypto.randomBytes(28).toString('hex');settings=next;lifecycle='loading';lastError=null;lines=[];
  const c=child=spawnChild(exe,['-m',next.model.file,'--alias',next.model.id,'--host','127.0.0.1','--port',String(PORT),'-c',String(next.context),'--parallel','1','--temp',String(next.temperature),'--api-key',localKey],{shell:false,windowsHide:true,stdio:['ignore','pipe','pipe'],cwd:path.dirname(exe)});
  pipe(c.stdout);pipe(c.stderr);
  c.once('error',()=>{if(child===c){child=null;lifecycle='error';lastError='launch_failed';}});
  c.once('exit',()=>{if(child===c){child=null;lifecycle=lifecycle==='stopping'?'offline':'error';lastError=lifecycle==='error'?'server_exited':null;}});
  const deadline=Date.now()+240000;
  async function probe(){
   if(child!==c||lifecycle!=='loading')return;
   try{const r=await fetcher(BASE+'/health',{redirect:'error',signal:AbortSignal.timeout(900),headers:{Authorization:'Bearer '+localKey}});if(r.ok){lifecycle='ready';return;}}catch{}
   if(Date.now()>deadline){lastError='loading_timeout';lifecycle='error';c.kill();return;}setTimeout(probe,1800).unref();
  }
  void probe();return describe();
 }
 async function stop(){
  if(current?.status==='running')fail('benchmark_running',409);
  if(!child)return describe();
  const c=child;lifecycle='stopping';
  await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>{const e=new Error('stop_timeout');e.status=504;reject(e);},6000);c.once('exit',()=>{clearTimeout(timeout);resolve();});if(!c.kill()){clearTimeout(timeout);const e=new Error('stop_failed');e.status=409;reject(e);}});
  return describe();
 }
 function hardwarePeaks(){
  const s=reader.snapshot();return {ram:finite(s.mem?.used),vram:finite(s.gpu?.used)};
 }
 function benchmark(){
  if(lifecycle!=='ready'||!settings||!child)fail('managed_model_not_ready',409);
  if(current?.status==='running')fail('benchmark_running',409);
  const snapshot={...settings}, scope=crypto.randomUUID(), t0=performance.now(), samples=hardwarePeaks();
  current={id:scope,status:'running',model:snapshot.model.label,context:snapshot.context,temperature:snapshot.temperature,at:Date.now()};
  const a=new AbortController();cancel=a;
  const timeout=setTimeout(()=>a.abort('timeout'),120000), timer=setInterval(()=>{const p=hardwarePeaks();for(const n of ['ram','vram'])if(p[n]!==null)samples[n]=Math.max(samples[n]??0,p[n]);},300);
  void (async()=>{
   try{
    const r=await fetcher(BASE+'/completion',{method:'POST',redirect:'error',signal:a.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+localKey},body:JSON.stringify({prompt:'Write a numbered list of 40 concrete, useful observations about maintaining a small vehicle in a hot desert. Use one complete sentence for each observation.',n_predict:128,temperature:0,seed:23,stream:true,cache_prompt:false})});
    if(!r.ok||!r.body)throw Error('benchmark_http_'+r.status);
    const decoder=new TextDecoder();let buf='',firstMs=null,timings=null,count=0;
    for await(const b of r.body){
     buf+=decoder.decode(b,{stream:true});if(buf.length>65536)throw Error('invalid_stream');
     const parts=buf.split(/\r?\n/);buf=parts.pop();
     for(const line of parts){if(!line.startsWith('data: '))continue;let e;try{e=JSON.parse(line.slice(6));}catch{continue;}
      if(firstMs===null&&typeof e.content==='string'&&e.content.length>0)firstMs=performance.now()-t0;
      if(e.timings)timings=e.timings;if(Number.isInteger(e.tokens_predicted))count=e.tokens_predicted;
     }
    }
    if(!timings||firstMs===null)throw Error('timings_unavailable');
    const ended=performance.now(), p=hardwarePeaks();for(const n of ['ram','vram'])if(p[n]!==null)samples[n]=Math.max(samples[n]??0,p[n]);
    const result={...current,status:'complete',tps:finite(timings.predicted_per_second),prefill:finite(timings.prompt_per_second),ttftMs:Math.round(firstMs),totalMs:Math.round(ended-t0),tokens:finite(timings.predicted_n)??(count||null),ramPeakBytes:samples.ram,vramPeakMiB:samples.vram};
    current=result;results=[result,...results].slice(0,100);try{writeResults();}catch{current={...current,persisted:false};}
   }catch(e){current={...current,status:a.signal.aborted&&a.signal.reason==='user'?'cancelled':'failed',error:a.signal.aborted?(a.signal.reason==='user'?'cancelled':'timeout'):(/^benchmark_http_\d+$|^timings_unavailable$|^invalid_stream$/.test(e.message)?e.message:'benchmark_failed')};}
   finally{clearInterval(timer);clearTimeout(timeout);if(cancel===a)cancel=null;}
  })();return {current,results};
 }
 return {describe,managedState,benchmarks:()=>({current,results}),command:m=>m.action==='start'?start(m):m.action==='stop'?stop():m.action==='restart'?(async()=>{const next=normalize(m.modelId?m:settings);await stop();return start(next);})():fail('unknown_action'),benchmarkAction:m=>m.action==='run'?benchmark():m.action==='cancel'?(cancel?.abort('user'),{current,results}):fail('unknown_action'),logs:()=>({lines:lines.slice(-100)})};
}
module.exports={createControl};

