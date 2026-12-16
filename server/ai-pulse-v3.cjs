'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),os=require('node:os'),http=require('node:http'),https=require('node:https'),crypto=require('node:crypto');
const {createReader}=require('./pulse-read-v3.cjs'),{createControl}=require('./pulse-controls-v3.cjs');
const {createDiscovery}=require('./pulse-discovery.cjs');
const ADAPTERS=[
 ['qwen','Qwen Local','local'],['polystrata','PolyStrata','local'],['ollama','Ollama','local'],['llamacpp','llama.cpp','local'],['lmstudio','LM Studio','local'],
 ['openai-compatible','OpenAI-compatible API','local'],['custom','Свой локальный сервер','local'],
 ['openai','OpenAI API','unavailable'],['codex','Codex','unavailable'],['deepseek','DeepSeek','unavailable'],['minimax','MiniMax','unavailable'],['kimi','Kimi','unavailable']
].map(([id,label,availability])=>({id,label,availability}));
const localKinds=new Set(ADAPTERS.filter(x=>x.availability==='local').map(x=>x.id));
const safeId=x=>typeof x==='string'&&/^[a-z][a-z0-9-]{0,45}$/.test(x);
function localAddress(a){
 if(!net.isIPv4(a))return false; const [x,y]=a.split('.').map(Number);return x===10||x===192&&y===168||x===172&&y>=16&&y<=31;
}
function createMobilePresence(host, now=Date.now){
 let last=null;
 return {
  observe(ip,agent){
   if(ip!==host&&localAddress(ip)&&typeof agent==='string'&&/\b(?:Android|iPhone|iPad|iPod)\b/i.test(agent))last=now();
  },
  active(){const elapsed=last===null?-1:now()-last;return elapsed>=0&&elapsed<12000;}
 };
}
function selectHost(preferred){
 const ips=Object.values(os.networkInterfaces()).flat().filter(x=>x&&!x.internal&&localAddress(x.address));
 if(preferred){if(!ips.some(x=>x.address===preferred))throw Error('Unassigned private IPv4');return preferred;}
 if(ips.length!==1)throw Error('Set AI_PULSE_HOST to the private IPv4 on your home network');return ips[0].address;
}
function secret(file){try{fs.writeFileSync(file,crypto.randomBytes(24).toString('base64url'),{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}const s=fs.readFileSync(file,'utf8').trim();if(!/^[A-Za-z0-9_-]{32}$/.test(s))throw Error('Invalid pairing token');return s;}
function verify(h,v){const a=Buffer.from(String(h||'')),b=Buffer.from('Bearer '+v);return a.length===b.length&&crypto.timingSafeEqual(a,b);}
function error(code,status=400){const e=new Error(code);e.status=status;throw e;}
async function readBody(req){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))error('json_required',415);
 let contents='',n=0;
 for await(const part of req){n+=part.length;if(n>4096)error('payload_too_large',413);contents+=part.toString('utf8');}
 let j;try{j=JSON.parse(contents);}catch{error('invalid_json');}if(!j||Array.isArray(j)||typeof j!=='object')error('invalid_json');return j;
}
function createApp(options={}){
 const stateDir=options.stateDir??path.join(os.homedir(),'AppData','Local','AI Pulse Beta','v3');
 const pairingDir=options.pairingDir??path.dirname(stateDir);
 fs.mkdirSync(stateDir,{recursive:true,mode:0o700});
 const token=secret(path.join(pairingDir,'pairing.txt'));
 const tls=options.tls??null;
 const controlToken=tls?secret(path.join(pairingDir,'control-pairing.txt')):null;
 if(controlToken===token)throw Error('Control and monitor tokens must differ');
 const sourceFile=path.join(stateDir,'sources.json');
 function getSources(){
  try{if(fs.statSync(sourceFile).size>24000)return [];return JSON.parse(fs.readFileSync(sourceFile,'utf8')).filter(x=>x&&safeId(x.id)&&x.id.startsWith('custom-')&&localKinds.has(x.adapter)&&typeof x.label==='string'&&x.label.length<=48&&Number.isInteger(x.port)&&x.port>=1024&&x.port<=65535).slice(0,16);}catch{return [];}
 }
 const reader=options.reader??createReader({stateDir,getSources});
 const controls=options.controls??createControl({stateDir,reader});
 const html=options.html??fs.readFileSync(path.join(__dirname,'monitor-v3.html'),'utf8');
 const host=options.host??selectHost(process.env.AI_PULSE_HOST);
 if(!host||!localAddress(host)&&!(options.allowTestLoopback===true&&host==='127.0.0.1'))throw Error('Private LAN IPv4 required');
 const port=options.port??8767, tlsPort=options.tlsPort??8768;
 const mobile=createMobilePresence(host);
 const discovery=localAddress(host)&&[8766,8767].includes(port)&&options.discovery!==false?createDiscovery({host,port,key:token}):null;
 const prefix=host.split('.').slice(0,3).join('.')+'.';
 const hashes=[...html.matchAll(/<script>([\s\S]*?)<\/script>/gi)].map(x=>"'sha256-"+crypto.createHash('sha256').update(x[1].replace(/\r\n?/g,'\n')).digest('base64')+"'").join(' ');
 const headers={'Cross-Origin-Resource-Policy':'same-origin','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Permissions-Policy':'camera=(), microphone=(), geolocation=(), usb=(), payment=()',"Content-Security-Policy":"default-src 'none'; script-src "+(hashes||"'none'")+"; style-src 'unsafe-inline'; font-src data:; img-src data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"};
 function json(res,data,status=200){res.writeHead(status,{...headers,'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(data));}
 function sources(body){
  const a=getSources();
  if(body.action==='remove'){
   if(!safeId(body.id)||!a.some(x=>x.id===body.id))error('unknown_source',404);
   let i=a.findIndex(x=>x.id===body.id);a.splice(i,1);
  }else if(body.action==='add'){
   if(a.length>=16)error('source_limit',409);
   const adapter=body.kind;
   const p=Number(body.port);
   if(!localKinds.has(adapter)||!Number.isInteger(p)||p<1024||p>65535||[port,tlsPort,8766,18086].includes(p))error('invalid_source_port');
   if(typeof body.label!=='string'||!/^[\p{L}\p{N} ._()+-]{1,48}$/u.test(body.label.trim()))error('invalid_source_name');
   if(a.some(x=>x.port===p&&x.adapter===adapter))error('duplicate_source',409);
   a.push({id:'custom-'+crypto.randomBytes(6).toString('hex'),label:body.label.trim(),adapter,kind:adapter,port:p});
  }else error('unknown_action');
  fs.writeFileSync(sourceFile+'.tmp',JSON.stringify(a),{mode:0o600});
  fs.renameSync(sourceFile+'.tmp',sourceFile);return {sources:a};
 }
 function handler(secure){
  const selectedPort=secure?tlsPort:port, scheme=secure?'https':'http', authority=host+':'+selectedPort;
  let writeLock=false;
  return async(req,res)=>{
   try{
    const ip=req.socket.remoteAddress??'';
    if(!ip.startsWith(prefix)||!net.isIPv4(ip)||req.headers.host!==authority)return json(res,{error:'lan_only'},403);
    if(!['GET','POST'].includes(req.method))return json(res,{error:'method_not_allowed'},405);
    if(!req.url||req.url.length>512||!req.url.startsWith('/')||req.url.startsWith('//'))return json(res,{error:'not_found'},404);
    const u=new URL(req.url,scheme+'://'+authority), route=u.pathname;
    if(route==='/'&&req.method==='GET'&&!u.search){res.writeHead(200,{...headers,'Content-Type':'text/html; charset=utf-8'}).end(html);return;}
    if(!verify(req.headers.authorization,secure?controlToken:token))return json(res,{error:'pairing_required'},401);
    if(req.method==='GET'){
     if(route==='/stats'){
      const s=reader.snapshot(), managed=(controls.managedState?.()??controls.describe().managed);
      mobile.observe(ip,req.headers['user-agent']);
      return json(res,{...s,managed,connection:{secure,canControl:secure,mobileActive:mobile.active()}});
     }
     if(route==='/api/history'){
      const kind=u.searchParams.get('kind')??'speed',source=u.searchParams.get('source')??'qwen',windowMs=Number(u.searchParams.get('window')??45000);
      if(!['speed','cpu','gpu','vram','ram','ssd','runs'].includes(kind)||!safeId(source)||![45000,300000,900000,3600000].includes(windowMs))error('invalid_history');
      return json(res,await reader.history({source,kind,windowMs}));
     }
     if(route==='/api/models')return json(res,{...controls.describe(),canControl:secure,controlReason:secure?null:'tls_required',adapters:ADAPTERS,sources:getSources()});
     if(route==='/api/sources')return json(res,{sources:getSources(),adapters:ADAPTERS,canControl:secure});
     if(route==='/api/benchmark')return json(res,{...controls.benchmarks(),canControl:secure});
     if(route==='/api/logs')return secure?json(res,controls.logs()):json(res,{error:'tls_required'},403);
     return json(res,{error:'not_found'},404);
    }
    if(!['/api/models','/api/sources','/api/benchmark'].includes(route))return json(res,{error:'not_found'},404);
    if(!secure)return json(res,{error:'tls_required'},403);
    if(req.headers.origin!==scheme+'://'+authority||req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')return json(res,{error:'origin_denied'},403);
    if(writeLock)return json(res,{error:'command_in_progress'},409);
    writeLock=true;
    try{const body=await readBody(req);return json(res,await (route==='/api/models'?controls.command(body):route==='/api/sources'?sources(body):controls.benchmarkAction(body)));}
    finally{writeLock=false;}
   }catch(e){
    if(res.headersSent)return res.end();
    return json(res,{error:e.status&&/^[a-z0-9_]+$/.test(e.message)?e.message:'unavailable'},e.status??500);
   }
  };
 }
 const servers=[{server:http.createServer(handler(false)),port}];
 if(tls)servers.push({server:https.createServer({key:tls.key,cert:tls.cert,minVersion:'TLSv1.2'},handler(true)),port:tlsPort});
 for(const {server} of servers){server.headersTimeout=5000;server.requestTimeout=7000;server.keepAliveTimeout=5000;server.maxConnections=24;server.maxHeadersCount=24;}
 return {host,port,tlsPort,start:async()=>{
  try{for(const {server,port:p} of servers){await new Promise((ok,fail)=>{server.once('error',fail);server.listen(p,host,()=>{server.off('error',fail);ok();});});}await discovery?.start();reader.start();}
  catch(e){for(const {server} of servers)if(server.listening)server.close();throw e;}
 },stop:async()=>{reader.stop();await discovery?.stop();await Promise.all(servers.filter(({server})=>server.listening).map(({server})=>new Promise(done=>server.close(done))));}};
}
if(require.main===module){
 try{
  const host=selectHost(process.env.AI_PULSE_HOST), root=path.join(os.homedir(),'AppData','Local','AI Pulse Beta');
  const certPath=path.join(root,'tls-cert.pem'),keyPath=path.join(root,'tls-key.pem');
  const tls=process.env.AI_PULSE_ENABLE_CONTROL==='1'&&fs.existsSync(certPath)&&fs.existsSync(keyPath)?{cert:fs.readFileSync(certPath),key:fs.readFileSync(keyPath)}:null;
  const app=createApp({host,port:process.argv.includes('--live')?8766:8767,tls});
  app.start().then(()=>console.log('AI Pulse 3 listening at '+app.host+':'+app.port+(tls?' (HTTPS control port 8768)':' (monitor only)'))).catch(e=>{console.error('AI Pulse start failed: '+(e.code??e.message));process.exitCode=1;});
  process.once('SIGINT',()=>void app.stop());
 }catch(e){console.error(e.message);process.exitCode=1;}
}
module.exports={createMobilePresence,createApp};

