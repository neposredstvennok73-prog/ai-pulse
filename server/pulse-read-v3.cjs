
'use strict';
const os=require('node:os'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {execFile}=require('node:child_process'),{promisify}=require('node:util'),exec=promisify(execFile);
const {probePolyStrata}=require('./pulse-polystrata.cjs');
const PS='C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const PREFIX=__dirname, MODELROOT=process.env.AI_PULSE_MODEL_ROOT||path.join(os.homedir(),'AI-Models');
const ids=/^[a-z0-9][a-z0-9-]{0,47}$/;
const adapters=new Set(['qwen','ollama','llamacpp','lmstudio','polystrata','openai-compatible','custom','openai','codex','deepseek','minimax','kimi']);
const supportsProbe=new Set(['qwen','ollama','llamacpp','lmstudio','polystrata','openai-compatible','custom']);
const cloud=new Set(['openai','codex','deepseek','minimax','kimi']);
const graphs=new Set(['speed','gpu','cpu','ram','vram','ssd','gpu-temp','gpu-clock','gpu-power','cpu-temp','cpu-clock','ssd-read','ssd-write']);
function polyStrataPort(value){const n=Number(value??8080);return Number.isInteger(n)&&n>=1024&&n<=65535&&![8766,8767,8768].includes(n)?n:null;}
const defaults=[
 ['qwen','Qwen Local','local',['qwen local']],['ollama','Ollama','local',['ollama','ollama app','ollama_llama_server']],
 ['lmstudio','LM Studio','local',['lm studio','lm-studio','llm-engine','lms']],
 ['polystrata','PolyStrata','local',['strata-poly','polystrata','strata-terminal']],
 ['llamacpp','llama.cpp','local',['llama-server','llama-cli','llama-completion']],
 ['kobold','KoboldCpp','local',['koboldcpp','koboldcpp_nocuda','koboldcpp_cu12']],
 ['jan','Jan','local',['jan','jan-server','cortex-server']],
 ['comfy','ComfyUI','app',['comfyui','comfyui desktop']],
 ['opencode','OpenCode','app',['opencode']],
 ['openai','OpenAI','cloud',[]],['codex','Codex','cloud',[]],['deepseek','DeepSeek','cloud',[]],['minimax','MiniMax','cloud',[]],['kimi','Kimi','cloud',[]],
].map(([id,label,kind,names])=>({id,label,kind,names,adapter:id,port:id==='polystrata'?polyStrataPort(process.env.AI_PULSE_POLYSTRATA_PORT):null}));
const str=(v,l=130)=>typeof v==='string'&&v.trim()?v.trim().replace(/[\x00-\x1F\x7F]/g,'').slice(0,l):null;
const num=v=>typeof v==='number'&&Number.isFinite(v)?v:typeof v==='string'&&/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(v.trim())&&Number.isFinite(+v)?+v:null;
const field=(v,min=0,max=1e16)=>{const n=num(v);return n!==null&&n>=min&&n<=max?n:null;};
const tps=v=>field(v,0,50000), pct=v=>field(v,0,100), temp=v=>field(v,-35,150);
const round=v=>Math.round(v*10)/10;
const signed=(v,min=-1e16,max=1e16)=>field(v,min,max);
const fileRead=(f,limit=4e6)=>{try{const st=fs.statSync(f);return st.isFile()&&st.size<=limit?JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,'')):null;}catch{return null;}};
const list=x=>Array.isArray(x)?x:x&&typeof x==='object'?[x]:[];
function readTail(f,limit=160000){
 try{const fd=fs.openSync(f,'r');try{const st=fs.fstatSync(fd);if(!st.isFile())return null;const n=Math.min(st.size,limit),b=Buffer.alloc(n);const got=fs.readSync(fd,b,0,n,st.size-n);let raw=b.subarray(0,got).toString('utf8');if(st.size>n)raw=raw.slice(raw.indexOf('\n')+1);return {raw,mtime:st.mtimeMs};}finally{fs.closeSync(fd);}}catch{return null;}
}
function lnTs(l){const m=l.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\s/);return m?+m[1]*60000 + +m[2]*1000 + +m[3] + +m[4]/1000:null;}
function quantName(x){
 if(!x)return null;
 const m=String(x).match(/(?:^|[-_.\s])((?:IQ|TQ|Q)\d(?:_[A-Z0-9]+){1,3}|BF16|F16|F32)(?=$|[-_.\s])/i);
 if(!m)return null;
 // Filename suffixes such as .gguf are separated by dots; prevent consuming unknown underscored words.
 return m[1].toUpperCase();
}
function parseLog(raw,mtime,active,identity){
 const out={phase:active?'idle':'offline',model:null,quant:null,ctxMax:null,live:null,prefill:null,loadStatus:null,runs:[],activeFields:null}, tasks=new Map(), lines=String(raw).split(/\r?\n/);
 let relativeEnd=null, focused=null;
 for(const l of lines){
  const rel=lnTs(l);if(rel!==null)relativeEnd=rel;
  const cap=l.match(/\bn_ctx_slot\s*=\s*(\d+)/i);if(cap)out.ctxMax=field(cap[1],1);
  const mn=l.match(/general\.name\s+(?:str\s+)?=\s*(.{1,120})$/i);if(mn)out.model=str(mn[1]);
  const qn=l.match(/(?:file type|file_type)\s*=\s*(.{1,70})$/i);if(qn){const q=quantName(qn[1]);if(q)out.quant=q;}
  if(/server is loading model|loading model from/i.test(l))out.loadStatus='loading';
  if(/server_run_i: model loaded|all slots are idle/i.test(l))out.loadStatus='loaded';
  const m=l.match(/\bslot\b.*?\bid\s+(\d+)\s*\|\s*task\s+(\d+)\s*\|/i);
  if(!m)continue;
  let k=m[1]+'-'+m[2],x=tasks.get(k);
  const launch=/\bprocessing task,\s*is_child\s*=\s*0/i.test(l);
  if(!x||launch){x={id:k+(launch?'-'+rel:''),phase:launch?'prefill':'idle',live:null,avg:null,peak:null,tokens:null,durationMs:null,ttftMs:null,prefillRate:null,prefill:null,ctxUsed:null,ctxMax:out.ctxMax,rel:null,points:[]};tasks.set(k,x);}
  if(launch)focused=x;
  const pp=l.match(/prompt processing,\s*n_tokens\s*=\s*(\d+),\s*progress\s*=\s*([\d.]+),.*?\/\s*([\d.]+)\s+tokens per second/i);
  if(pp){x.phase='prefill';x.ctxUsed=field(pp[1]);x.prefillRate=tps(pp[3]);x.prefill={rate:x.prefillRate,percent:pct(round(+pp[2]*100))};focused=x;}
  const g=l.match(/\bn_gen\s*=\s*(\d+),\s*tg\s*=\s*([\d.]+)\s+t\/s,\s*tg_3s\s*=\s*([\d.]+)\s+t\/s/i);
  if(g){x.phase='decode';x.tokens=field(g[1]);x.avg=tps(g[2]);x.live=tps(g[3]);if(x.live!==null){x.peak=Math.max(x.peak??0,x.live);if(rel!==null)x.points.push([rel,x.live]);}x.prefill=null;focused=x;}
  const pe=l.match(/prompt eval time\s*=\s*([\d.]+)\s*ms\s*\/\s*(\d+)\s*(?:tokens|runs)\s*\([\d.\s]+ms per token,\s*([\d.]+)\s+tokens per second/i);
  if(pe){x.prefillRate=tps(pe[3]);}
  const fin=!pe&&l.match(/\beval time\s*=\s*([\d.]+)\s*ms\s*\/\s*(\d+)\s*(?:tokens|runs)\s*\([\d.\s]+ms per token,\s*([\d.]+)\s+tokens per second/i);
  if(fin){x.avg=tps(fin[3]);x.tokens=field(fin[2]);x.durationMs=field(fin[1]);x.rel=rel;x.live=null;x.prefill=null;x.phase='idle';focused=x;}
  const total=l.match(/\btotal time\s*=\s*([\d.]+)\s*ms\s*\/\s*(\d+)\s*tokens/i);
  if(total){x.totalMs=field(total[1]);}
  const finCtx=l.match(/stop processing:\s*n_tokens\s*=\s*(\d+)/i);
  if(finCtx){x.ctxUsed=field(finCtx[1]);x.phase='idle';x.live=null;}
 }
 const absolute=rel=>mtime-(relativeEnd-rel);
 out.points=relativeEnd===null?[]:[...tasks.values()].flatMap(x=>x.points.map(([rel,v])=>({t:Math.floor(absolute(rel)),v}))); 
 for(const x of tasks.values())if(x.rel!==null&&relativeEnd!==null&&x.tokens>0&&x.avg!==null){
  out.runs.push({id:'qwen-'+identity+'-'+x.id,source:'qwen',t:Math.floor(absolute(x.rel)),model:out.model,quant:out.quant,avg:x.avg,peak:x.peak,tokens:x.tokens,durationMs:x.durationMs,totalMs:x.totalMs??null,ttftMs:null,prefillRate:x.prefillRate,ctxUsed:x.ctxUsed,ctxMax:x.ctxMax,recordedBy:'llama.cpp log'});
 }
 if(active&&focused){out.phase=focused.phase;out.live=focused.live;out.prefill=focused.prefill;if(focused.phase!=='idle')out.activeFields=focused;}
 return out;
}
function validateSources(rows){
 const out=[]; const used=new Set();
 for(const x of list(rows).slice(0,25)){
  if(!ids.test(x?.id)||!adapters.has(x?.adapter)||used.has(x.id))continue;
  const p=field(x.port,1024,65535), label=str(x.label,42), port=Number.isInteger(p)?p:null;
  const names=(Array.isArray(x.processNames)?x.processNames:[]).map(z=>str(z,45)).filter(z=>z&&/^[\w .+-]+$/.test(z)).map(z=>z.toLowerCase().replace(/\.exe$/,'')).slice(0,12);
  out.push({id:x.id,label,adapter:x.adapter,port,names});used.add(x.id);
 }
 return out;
}
function getFixedJSON(port,endpoint){
 return new Promise(resolve=>{
  let settled=false;const done=x=>{if(!settled){settled=true;resolve(x);}};
  const req=http.get({hostname:'127.0.0.1',port,path:endpoint,agent:false,headers:{Accept:'application/json'}},res=>{
   if(res.statusCode!==200){res.destroy();done({ok:false,unauthorized:res.statusCode===401||res.statusCode===403});return;}
   let n=0;const chunks=[];
   res.on('data',b=>{n+=b.length;if(n>1024*1024){req.destroy();done({ok:false});}else chunks.push(b);});
   res.on('end',()=>{try{done({ok:true,data:JSON.parse(Buffer.concat(chunks).toString('utf8'))});}catch{done({ok:false});}});
   res.on('error',()=>done({ok:false}));
  });
  const timer=setTimeout(()=>{req.destroy();done({ok:false});},1300);
  req.once('close',()=>clearTimeout(timer));req.once('error',()=>done({ok:false}));
 });
}
const modelName=v=>str(v,180)?.split(/[\\/]/).pop()?.replace(/\.gguf$/i,'')??null;
async function probe(src){
 if(!src.port||!supportsProbe.has(src.adapter))return null;
  if(src.adapter==='polystrata')return probePolyStrata(src.port,src.port===polyStrataPort(process.env.AI_PULSE_POLYSTRATA_PORT)?process.env.AI_PULSE_POLYSTRATA_API_KEY:undefined);
 const endpoint=src.adapter==='ollama'?'/api/ps':src.adapter==='lmstudio'?'/api/v1/models':'/v1/models';
 const r=await getFixedJSON(src.port,endpoint);
 if(!r.ok)return {connection:r.unauthorized?'authRequired':'unreachable'};
 if(src.adapter==='ollama'){
  const entries=Array.isArray(r.data?.models)?r.data.models:[], models=entries.map(v=>({model:str(v?.model??v?.name,160),quant:str(v?.details?.quantization_level,24),ctxMax:field(v?.context_length,1),sizeVram:field(v?.size_vram)})).filter(x=>x.model).slice(0,40);
  return {connection:'ready',loadStatus:models.length?'loaded':'unloaded',model:models.length===1?models[0].model:null,quant:models.length===1?models[0].quant:null,ctxMax:models.length===1?models[0].ctxMax:null,models};
 }
 if(src.adapter==='lmstudio'){
  const entries=Array.isArray(r.data?.models)?r.data.models:[], models=entries.filter(x=>x?.type==='llm').map(x=>({model:str(x?.display_name??x?.key,160),quant:str(x?.quantization?.name,24),loaded:Array.isArray(x?.loaded_instances)&&x.loaded_instances.length>0,ctxMax:field(x?.loaded_instances?.[0]?.config?.context_length,1),modelMax:field(x?.max_context_length,1)})).filter(x=>x.model).slice(0,50);
  const loaded=models.filter(x=>x.loaded);
  return {connection:'ready',models,loadStatus:loaded.length?'loaded':'unloaded',model:loaded.length===1?loaded[0].model:null,quant:loaded.length===1?loaded[0].quant:null,ctxMax:loaded.length===1?loaded[0].ctxMax:null};
 }
 const entries=Array.isArray(r.data?.data)?r.data.data:[];
 const models=entries.slice(0,50).map(x=>({model:modelName(x?.id),ctxMax:null})).filter(x=>x.model);
 if(src.adapter==='llamacpp'||src.adapter==='qwen'){
  const properties=await getFixedJSON(src.port,'/props'), p=properties.ok?properties.data:null;
  const max=field(p?.default_generation_settings?.n_ctx,1)??field(p?.default_generation_settings?.params?.n_ctx,1);
  // At /v1/models a single llama.cpp default is advertised but not treated as active if status is unavailable.
  return {connection:'ready',models,loadStatus:p&&models.length===1?'loaded':null,model:models.length===1?models[0].model:null,ctxMax:max};
 }
 return {connection:'ready',models};
}
const safeWrite=(file,x)=>{const tmp=file+'.tmp';try{fs.writeFileSync(tmp,JSON.stringify(x),{encoding:'utf8',mode:0o600});fs.renameSync(tmp,file);}catch{}};
const authorizedDisplay=(v,len)=>str(v,len);
function importedMetric(m){
 if(!m||typeof m!=='object')return null;
 const ts=field(m.timestampMs??m.t,1);if(!ts||ts>Date.now()+1000||Date.now()-ts>86400000)return null;
 const current=Date.now()-ts<=12000;
 const usage=Object.fromEntries(['inputTokens','outputTokens','totalTokens','cost','limit','remaining','resetAt'].map(k=>[k,field(m?.usage?.[k])]));
 usage.currency=/^[A-Z]{3}$/.test(m?.usage?.currency??'')?m.usage.currency:null;
 return {live:current?tps(m.live):null,last:tps(m.last??m.avg),avg:tps(m.avg??m.last),peak:tps(m.peak),tokens:field(m.tokens),durationMs:field(m.durationMs),ttftMs:field(m.ttftMs),prefillRate:tps(m.prefillRate),ctxUsed:field(m.ctxUsed),ctxMax:field(m.ctxMax,1),model:authorizedDisplay(m.model,160),quant:authorizedDisplay(m.quant,28),loadStatus:['loaded','loading','unloaded'].includes(m.loadStatus)?m.loadStatus:null,usage,t:ts,explicitRunId:ids.test(m.runId??'')?m.runId:null,phase:current&&['decode','prefill'].includes(m.phase)?m.phase:null};
}
function createReader({stateDir, getSources, sampleMs=3500}={}){
 if(typeof stateDir!=='string'||!stateDir)throw Error('stateDir required');
 fs.mkdirSync(stateDir,{recursive:true,mode:0o700});
 const historyFile=path.join(stateDir,'read-history-v3.json'), saved=fileRead(historyFile,6e6)||{}, maxWindow=3660e3;
 let points=list(saved.points).filter(x=>field(x?.t,Date.now()-maxWindow)&&x.v&&typeof x.v==='object').slice(-3800),runs=list(saved.runs).filter(x=>ids.test(x?.source)&&field(x?.t,1)).slice(-400),benches=list(saved.benches).slice(-200);
 let runIds=new Set(runs.map(x=>x.id)), w=null, sampling=false, hwCount=0, prev=null, prevAt=0, processPrev=new Map(), detail={}, probed={}, profiles=[];
 let mem={cpu:null,used:null,total:null},gpu={load:null,used:null,total:null,temp:null},hardware={gpuName:null,gpuClock:null,gpuPower:null,cpuName:null,cpuClock:null,cpuTemp:null,ssdActive:null,ssdRead:null,ssdWrite:null,gpus:[],ssds:[]};
 let updated=null,persistedAt=0,procState={}, timers=[], probeBusy=false, detailBusy=false, detailAt=0, closed=true, recentLogPoints=[];
 let q={state:'offline',active:false,live:null,last:null,prefill:null,lastSource:''};
 const oldProfiles=fileRead(path.join(PREFIX,'pulse-custom-profiles.json'),20000);
 function defs(){
  let registered;try{registered=getSources?.();}catch{}
  const entries=validateSources(registered??fileRead(path.join(stateDir,'sources.json'),64e3));
  const base=defaults.map(x=>{const e=entries.find(s=>s.id===x.id);return e?{...x,port:e.port,label:e.label??x.label,names:[...new Set([...x.names,...e.names])],adapter:e.adapter}:x;});
  for(const s of entries){if(!base.some(x=>x.id===s.id))base.push({...s,label:s.label??s.id,kind:cloud.has(s.adapter)?'cloud':'local'});}
  for(const x of list(oldProfiles).slice(0,12)){
   if(!ids.test(x?.id)||base.some(s=>s.id===x.id))continue; 
   const names=list(x?.names).filter(z=>typeof z==='string'&&/^[\w .+-]{1,45}$/.test(z)).map(z=>z.toLowerCase().replace(/\.exe$/,''));
   if(names.length)base.push({id:x.id,label:str(x.label,42)??x.id,kind:'app',names,port:null});
  }
  return base;
 }
 const payload=(j)=>{try{return JSON.parse(j.stdout.replace(/^\uFEFF/,''));}catch{return null;}};
 const opts={windowsHide:true,timeout:3800,maxBuffer:160000};
 const run=(cmd,args,options=opts)=>exec(cmd,args,options).catch(()=>null);
 const ps=async c=>{const j=await run(PS,['-NoLogo','-NoProfile','-NonInteractive','-Command',c]);return j?payload(j):null;};

 const detailCore=[
  "$ErrorActionPreference='SilentlyContinue';",
  "$c=Get-CimInstance Win32_PerfFormattedData_Counters_ProcessorInformation -Filter \"Name='_Total'\" | Select-Object -First 1;",
  "$sensor=Get-CimInstance -Namespace root/LibreHardwareMonitor -ClassName Sensor | Where-Object { $_.SensorType -eq 'Temperature' -and $_.Identifier -match '(/amdcpu|/intelcpu)/' -and $_.Name -match 'Package|Tctl/Tdie|Core \\(Tctl' } | Select-Object -First 1;",
  "[pscustomobject]@{cpuClock=$c.ProcessorFrequency;cpuTemp=$sensor.Value}|ConvertTo-Json -Compress"
 ].join(' ');
 const detailStorage=[
  "$ErrorActionPreference='SilentlyContinue';",
  "$ssd=@();$perf=@(Get-CimInstance Win32_PerfFormattedData_PerfDisk_PhysicalDisk);",
  "$disks=@(Get-Disk);$storage=@(Get-PhysicalDisk|Where-Object MediaType -eq 'SSD');foreach($d in $disks){",
  "$type=@($storage|Where-Object {$_.UniqueId -and $d.UniqueId -and $_.UniqueId.Trim() -eq $d.UniqueId.Trim()});",
  "if($type.Count -ne 1){$type=@($storage|Where-Object {$_.SerialNumber -and $d.SerialNumber -and $_.SerialNumber.Trim() -eq $d.SerialNumber.Trim()})};",
  "if($type.Count -ne 1 -and $d.BusType -ne 'NVMe'){continue};",
  "$m=$perf|Where-Object {$_.Name -match ('^'+$d.Number+'( |$)')} | Select-Object -First 1;",
  "$ssd += [pscustomobject]@{ name=$d.FriendlyName; activity=if($m -and $null -ne $m.PercentIdleTime){[Math]::Max(0,100 - [Math]::Min(100,$m.PercentIdleTime))}; read=$m.DiskReadBytesPersec; write=$m.DiskWriteBytesPersec};",
  "};[pscustomobject]@{ssds=@($ssd)}|ConvertTo-Json -Depth 4 -Compress"
 ].join(' ');
 const detailModels=[
  "$ErrorActionPreference='SilentlyContinue';",
  "$procs=@(Get-CimInstance Win32_Process -Filter \"Name='llama-server.exe'\");",
  "$r=@(foreach($p in $procs){$line=$p.CommandLine;if(-not $line){continue};",
  "$name=$null;$cap=$null;",
  "if($line -match '(?:^|\\s)(?:--model|-m)(?:\\s+|=)(?:\"([^\"]+\\.gguf)\"|([^\\s]+\\.gguf))'){",
  "$m=if($Matches[1]){$Matches[1]}else{$Matches[2]};$name=[IO.Path]::GetFileName($m);};",
  "if($line -match '(?:^|\\s)(?:--ctx-size|-c)(?:\\s+|=)(\\d+)'){$cap=[int]$Matches[1]};",
  "[pscustomobject]@{ pid=$p.ProcessId; model=$name; ctxMax=$cap };});",
  "[pscustomobject]@{llamaModels=@($r)}|ConvertTo-Json -Depth 4 -Compress"
 ].join(' ');
 async function refreshDetails(){
  if(detailBusy||closed)return;detailBusy=true;detailAt=Date.now();
  try{
   const slow=async (cmd,fields)=>{
    const p=await run(PS,['-NoLogo','-NoProfile','-NonInteractive','-Command',cmd],{...opts,timeout:18000});
    const v=p&&payload(p);
    for(const fieldName of fields)detail[fieldName]=v?.[fieldName]??null;
   };
   await Promise.all([slow(detailCore,['cpuClock','cpuTemp']),slow(detailStorage,['ssds']),slow(detailModels,['llamaModels'])]);
  } finally {detailBusy=false;}
 }
 async function pollProbes(){
  if(probeBusy||closed)return;probeBusy=true;
  try{const d=defs().filter(x=>x.port&&!cloud.has(x.adapter));const next={};for(let i=0;i<d.length;i+=5){await Promise.all(d.slice(i,i+5).map(async x=>{next[x.id]=await probe(x).catch(()=>null);}));}probed=next;}
  finally{probeBusy=false;}
 }
 function storeRun(x){
  if(runIds.has(x.id))return;
  runIds.add(x.id);runs.push(x);
  if(runs.length>400){runs.sort((a,b)=>a.t-b.t);runs=runs.slice(-400);runIds=new Set(runs.map(y=>y.id));}
 }
 function track(t){
  const values={cpu:mem.cpu,gpu:gpu.load,ram:mem.total&&mem.used!==null?round(100*mem.used/mem.total):null,vram:gpu.total&&gpu.used!==null?round(100*gpu.used/gpu.total):null,ssd:hardware.ssdActive,'gpu-temp':gpu.temp,'gpu-clock':hardware.gpuClock,'gpu-power':hardware.gpuPower,'cpu-temp':hardware.cpuTemp,'cpu-clock':hardware.cpuClock,'ssd-read':hardware.ssdRead,'ssd-write':hardware.ssdWrite};
  const speeds={};for(const p of profiles)if(p.live!==null)speeds[p.id]=p.live;
  points.push({t,v:values,s:speeds});
  points=points.filter(x=>x.t>=t-maxWindow).slice(-3800);
 }
 function persist(force=false){if(force||Date.now()-persistedAt>=26000){persistedAt=Date.now();safeWrite(historyFile,{points,runs,benches});}}
 function logs(active){
  const candidates=[path.join(stateDir,'managed-timing.log'),process.env.AI_PULSE_LLAMA_LOG].filter(Boolean);
  const rows=candidates.map((f,i)=>{const z=readTail(f);return z?{...z,i}:null;}).filter(Boolean).sort((a,b)=>b.mtime-a.mtime);
  let recent=null;recentLogPoints=[];
  for(const z of rows){
   const parsed=parseLog(z.raw,z.mtime,active&&Date.now()-z.mtime<=11000,z.i);
   if(!recent||parsed.activeFields)recent=parsed;
   for(const row of parsed.runs)storeRun(row);
   recentLogPoints.push(...parsed.points.filter(p=>p.t>=Date.now()-maxWindow));
  }
  return recent??{phase:active?'idle':'offline',activeFields:null,live:null,ctxMax:null,prefill:null};
 }
 async function sample(){
  if(sampling||closed)return; sampling=true; w=null;
  try{
   const now=Date.now(), cpu=os.cpus(), idle=cpu.reduce((s,x)=>s+x.times.idle,0),total=cpu.reduce((s,x)=>s+Object.values(x.times).reduce((p,k)=>p+k,0),0), elapsed=(now-prevAt)/1000;
   mem={cpu:prev&&total>prev.total?round(Math.min(100,Math.max(0,100*(1-(idle-prev.idle)/(total-prev.total))))):null,total:os.totalmem(),used:os.totalmem()-os.freemem()};prev={idle,total};
   const df=defs(), names=new Set(df.flatMap(x=>x.names));
   const psProc='$names=@('+[...names].map(x=>"'"+x+"'").join(',')+');$r=@(Get-Process -ErrorAction SilentlyContinue|Where-Object{$names -contains $_.ProcessName.ToLowerInvariant()}|ForEach-Object{$exe=if($_.ProcessName -ieq "llama-server"){$_.Path}else{""};[pscustomobject]@{n=$_.ProcessName.ToLowerInvariant();id=[int]$_.Id;rss=[int64]$_.WorkingSet64;c=$_.CPU;path=$exe}});ConvertTo-Json -InputObject $r -Compress';
   const commands=[
    run('nvidia-smi.exe',['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu,clocks.gr,power.draw','--format=csv,noheader,nounits']),
    run('nvidia-smi.exe',['--query-compute-apps=pid,used_gpu_memory','--format=csv,noheader,nounits']),
    ps(psProc)
   ];
   const [a,b,psRows]=await Promise.all(commands);
   const stats=a?.stdout?.trim().split(/\r?\n/).map(line=>{
    const [name,load,used,total,tempRaw,clock,power]=line.trim().split(',').map(x=>x.trim());
    return {name:str(name,120),load:pct(load),used:field(used),total:field(total,1),temp:temp(tempRaw),clock:field(clock,1),power:field(power)};
   }).filter(x=>x.name&&x.total!==null)??[];
   const first=stats[0];gpu=first?{load:first.load,used:first.used,total:first.total,temp:first.temp}:{load:null,used:null,total:null,temp:null};
   const ssds=list(detail?.ssds).map(x=>({name:str(x.name,100),activity:pct(x.activity),read:field(x.read),write:field(x.write)})).filter(x=>x.name);
   const ag=(k,avg=false)=>{const z=ssds.map(x=>x[k]).filter(x=>x!==null);return z.length?round(z.reduce((a,b)=>a+b,0)/(avg?z.length:1)):null;};
   hardware={gpuName:first?.name??null,gpuClock:first?.clock??null,gpuPower:first?.power??null,cpuName:str(detail.cpuName,130)??str(cpu[0]?.model,130),cpuClock:field(detail.cpuClock,1),cpuTemp:temp(detail.cpuTemp),ssdActive:ag('activity',true),ssdRead:ag('read'),ssdWrite:ag('write'),gpus:stats,ssds};
   if(Array.isArray(psRows)){
    const byPid=new Map(), next=new Map(), r={};
    for(const row of b?.stdout?.trim().split(/\r?\n/)??[]){const [id,v]=row.split(',').map(x=>field(x));if(id!==null&&v!==null)byPid.set(id,(byPid.get(id)??0)+v);}
    for(const x of psRows){
     if(!x?.n||!field(x.id,1))continue;
     const qwen=x.n==='qwen local'||(x.n==='llama-server'&&String(x.path||'').toLowerCase().startsWith(MODELROOT.toLowerCase()+'\\llama.cpp-'));
     const matched=df.filter(y=>y.names.includes(x.n)&&!(qwen&&y.id==='llamacpp'));
     if(qwen&&!matched.some(d=>d.id==='qwen'))matched.push(df.find(x=>x.id==='qwen'));
     for(const p of matched){
      const g=r[p.id]??(r[p.id]={cpu:null,rss:0,vramMiB:null,count:0,pids:[]});g.count++;g.rss+=field(x.rss)??0;g.pids.push(x.id);
      const curr=field(x.c),last=processPrev.get(x.id);
      if(curr!==null&&last!==undefined&&curr>=last&&elapsed>0)g.cpu=(g.cpu??0)+100*(curr-last)/(elapsed*Math.max(1,cpu.length));
      if(byPid.has(x.id))g.vramMiB=(g.vramMiB??0)+byPid.get(x.id);
     }
     if(field(x.c)!==null)next.set(x.id,+x.c);
    }
    for(const z of Object.values(r))if(z.cpu!==null)z.cpu=round(Math.min(100,z.cpu));
    processPrev=next;procState=r;prevAt=now;
   } else {procState={};processPrev=new Map();prevAt=now;}
   const l=logs(!!procState.qwen), imported=fileRead(path.join(stateDir,'pulse-timings.json'),200e3)??fileRead(path.join(PREFIX,'pulse-timings.json'),20e3)??{}, lastQ=runs.filter(x=>x.source==='qwen').reduce((a,b)=>!a||a.t<b.t?b:a,null), activeQ=l.activeFields;
   profiles=df.map(s=>{
    const d=procState[s.id],p=probed[s.id],m=importedMetric(imported[s.id]), isQ=s.id==='qwen';
    const activeModels=list(detail.llamaModels).filter(x=>d?.pids?.includes(x.pid)&&x.model).filter((x,i,a)=>a.findIndex(y=>y.model===x.model&&y.ctxMax===x.ctxMax)===i);
    const processModel=activeModels.length===1?activeModels[0]:null;
    const running=Boolean(d||p?.connection==='ready'||m?.live!==null&&m?.live!==undefined||m?.phase);
    if(s.adapter==='polystrata'&&p?.completed)storeRun({...p.completed,id:s.id+'-'+p.completed.id,source:s.id});
    const latest=isQ?lastQ:runs.reduce((a,b)=>b.source===s.id&&(!a||a.t<b.t)?b:a,null);
    if(m?.explicitRunId&&m.avg!==null&&!m.phase)storeRun({id:s.id+'-'+m.explicitRunId,source:s.id,t:m.t,model:m.model,quant:m.quant,avg:m.avg,peak:m.peak,tokens:m.tokens,durationMs:m.durationMs,ttftMs:m.ttftMs,prefillRate:m.prefillRate,ctxUsed:m.ctxUsed,ctxMax:m.ctxMax,recordedBy:'local telemetry adapter'});
    const profile={id:s.id,label:s.label,kind:s.kind,adapter:s.adapter,running,cpu:d?.cpu??null,rss:d?.rss??null,vramMiB:d?.vramMiB??null,connection:p?.connection??null,
     models:p?.models??[], live:m?.live??(isQ?l.live:null), last:m?.last??latest?.avg??null, avg:m?.avg??(isQ?activeQ?.avg:null)??latest?.avg??null,
     peak:m?.peak??(isQ?activeQ?.peak:null)??latest?.peak??null,tokens:m?.tokens??(isQ?activeQ?.tokens:null)??latest?.tokens??null,
     durationMs:m?.durationMs??(isQ&&activeQ?null:latest?.durationMs??null),ttftMs:m?.ttftMs??(isQ&&activeQ?null:latest?.ttftMs??null),
     prefillRate:m?.prefillRate??(isQ?activeQ?.prefillRate:null)??latest?.prefillRate??null,prefill:isQ?l.prefill:p?.prefill??null,
     ctxUsed:m?.ctxUsed??(isQ?activeQ?.ctxUsed:null)??(!running?latest?.ctxUsed:null)??null,ctxMax:m?.ctxMax??p?.ctxMax??field(processModel?.ctxMax,1)??(isQ&&running?l.ctxMax:null)??(!running?latest?.ctxMax:null)??null,
     model:m?.model??p?.model??modelName(processModel?.model)??(isQ&&running?l.model:null)??latest?.model??null,quant:m?.quant??p?.quant??quantName(processModel?.model)??(isQ&&running?l.quant:null)??latest?.quant??null,
     loadStatus:m?.loadStatus??p?.loadStatus??(isQ&&running?l.loadStatus??null:!running&&s.kind==='local'?'offline':null),
     phase:m?.phase??p?.phase??(m?.live!==null&&m?.live!==undefined?'decode':isQ&&running&&l.phase!=='offline'?l.phase:running?'idle':'offline'),
     source:m?'Local adapter':isQ&&(l.live!==null||latest)?'llama.cpp log':p?.connection==='ready'?s.adapter+' API':null,usage:m?.usage??null};
    profile.ctxPercent=profile.ctxUsed!==null&&profile.ctxMax?round(Math.min(100,profile.ctxUsed*100/profile.ctxMax)):null;
    return profile;
   });
   const qr=profiles.find(p=>p.id==='qwen');q={state:qr.running?'ready':'offline',active:['decode','prefill'].includes(qr.phase),live:qr.live,prefill:qr.prefill,last:qr.last,lastSource:qr.source??'',rss:qr.rss,cpu:qr.cpu};
   updated=now;track(now);persist();
  } finally {sampling=false;}
 }
 function start(){if(!closed)return;closed=false;sample().catch(()=>{});pollProbes().catch(()=>{});refreshDetails().catch(()=>{});timers=[setInterval(()=>sample().catch(()=>{}),Math.max(2400,sampleMs)),setInterval(()=>pollProbes().catch(()=>{}),6500),setInterval(()=>refreshDetails().catch(()=>{}),12500)];}
 function stop(){if(closed)return;closed=true;timers.forEach(clearInterval);timers=[];persist(true);}
 function snapshot(){return {updated,mem,gpu,q,profiles,hardware,schemaVersion:3};}
 function history({source,windowMs,kind='speed'}={}){
  const window=field(windowMs,1,3600000)??2700000, since=Date.now()-window;
  const selected=ids.test(source??'')?source:null;
  if(kind==='runs')return {runs:runs.filter(x=>!selected||['auto','system'].includes(selected)||x.source===selected).sort((a,b)=>b.t-a.t).slice(0,100)};
  if(kind==='benchmark'||kind==='benchmarks')return {runs:benches.slice(-100).reverse()};
  if(!graphs.has(kind))return {points:[]};
  if(kind!=='speed')return {points:points.filter(x=>x.t>=since).map(x=>({t:x.t,v:num(x.v[kind])}))};
  const chosen=(!selected||selected==='auto'||selected==='system')?(profiles.find(x=>x.live!==null)?.id??runs.at(-1)?.source??'qwen'):selected;
  const buffered=points.filter(x=>x.t>=since).map(x=>({t:x.t,v:num(x.s?.[chosen])}));
  const extra=chosen==='qwen'?recentLogPoints.filter(p=>p.t>=since&&!buffered.some(q=>q.v!==null&&Math.abs(p.t-q.t)<950)):[];
  return {source:chosen,points:[...buffered,...extra].sort((a,b)=>a.t-b.t)};
 }
 function recordBenchmark(row){
  if(!row||typeof row!=='object')return null;
  // Persist only numeric measurements and a limited label, never request bodies, URLs, tokens or credentials.
  const listKeys=['avg','peak','tokens','durationMs','ttftMs','prefillRate','peakVramMiB','peakRamBytes','promptTokens','tokensPerSec','prefillTokensPerSec','maxVramMiB','maxRamBytes'];
  const x={t:field(row.t,1)??Date.now(),source:ids.test(row.source??'')?row.source:null,model:str(row.model,150),quant:str(row.quant,28)};
  for(const k of listKeys)x[k]=field(row[k]);
  benches.push(x);benches=benches.slice(-200);persist(true);return x;
 }
 return {start,stop,snapshot,history,recordBenchmark,sampleOnce:async()=>{const was=closed;closed=false;try{await sample();return snapshot();}finally{closed=was;}}};
}
module.exports={createReader,parseLog,validateSources,quantName};


