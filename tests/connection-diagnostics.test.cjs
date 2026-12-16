'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm');
const html=fs.readFileSync(require('node:path').join(__dirname,'../server/monitor-v3.html'),'utf8');
const scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
for(const [,script] of scripts)new vm.Script(script);
const start=html.indexOf('function diagnoseConnection('),end=html.indexOf('function status(',start);
assert.ok(start>=0&&end>start);
const {diagnoseConnection,noSpeedHint}=vm.runInNewContext(html.slice(start,end)+'\n({diagnoseConnection,noSpeedHint})');
test('distinguishes network, key, LAN denial and unrelated server',()=>{
 assert.match(diagnoseConnection({name:'AbortError'}),/не отвечает/);
 assert.match(diagnoseConnection({status:401}),/не подошёл/);
 assert.match(diagnoseConnection({message:'pairing_missing',status:401}),/Нет ключа/);
 assert.match(diagnoseConnection({status:403}),/доступ запрещён/);
 assert.match(diagnoseConnection({status:404}),/порт/);
});
test('distinguishes connected hardware from absent model speed and adapter authentication',()=>{
 assert.match(noSpeedHint({running:true}),/первого ответа/);
 assert.match(noSpeedHint({running:false}),/Запусти выбранную модель/);
 assert.match(noSpeedHint({adapter:'polystrata',connection:'authRequired'}),/API-ключ/);
 assert.match(noSpeedHint(null),/ПК на связи/);
});

test('manual retry shares one request; reconnect counts down and stops for wrong keys',async()=>{
 const texts={},buttons={},timers=new Map();
 let now=10000,serial=0,calls=0,nextError={name:'AbortError'},onlineListener=null;
 const noop=()=>{};
 const cx=vm.createContext({
  AbortController, Date:{now:()=>now},setTimeout:(fn,ms)=>{const id=++serial;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id),
  document:{hidden:false},addEventListener:(name,fn)=>{if(name==='online')onlineListener=fn;},
  $:id=>buttons[id]??={},set:(id,t)=>texts[id]=t,page:'overview',detailKind:null,
  connection:'initial',connectionHint:'',state:null,gotV3:false,tsLatest:0,num:Number.isFinite,
  request:async()=>{calls++;if(nextError)throw nextError;return {schemaVersion:3,hardware:{},updated:now};},
  status:(kind,hint)=>{cx.connection=kind;cx.connectionHint=hint;},
  render:noop,sampleState:noop,getSpeed:noop,updateModelButtons:noop,labCapture:noop,labFreshAt:0,performance:{now:()=>now},companion:false,checkCompanionCompletion:noop,
 });
 vm.runInContext(html.slice(start,end)+html.slice(html.indexOf('let timer=0, countdownTimer'),html.indexOf('async function wake()')),cx);
 const go=()=>vm.runInContext('refresh()',cx),manual=()=>buttons.retryNow.onclick();
 const first=go(); assert.equal(go(),first);assert.equal(buttons.retryNow.disabled,true);
 await first;assert.equal(calls,1);assert.equal(cx.connection,'offline');assert.match(texts.connectionCountdown,/3 с/);
 assert.ok([...timers.values()].some(x=>x.ms===2400));
 now+=400;const [id,count]=[...timers].find(([,x])=>x.ms===400);timers.delete(id);count.fn();assert.match(texts.connectionCountdown,/2 с/);
 nextError=null;onlineListener();await go();assert.equal(calls,2);assert.equal(cx.connection,'online');assert.equal(texts.connectionCountdown,'');assert.ok([...timers.values()].some(x=>x.ms===1800));
 nextError={status:401};await manual();assert.equal(timers.size,0);assert.match(cx.connectionHint,/не подошёл/);
 onlineListener();await go();assert.equal(calls,3);
 nextError=null;await manual();assert.equal(calls,4);assert.equal(cx.connection,'online');
 cx.document.hidden=true;vm.runInContext('stopRefreshTimers()',cx);onlineListener();await go();assert.equal(calls,4);assert.equal(timers.size,0);
});
test('invalid stats cannot appear connected and only transient errors auto-retry',()=>{
 const {hasTelemetryShape,canAutoRetry,retryDelay}=vm.runInNewContext(html.slice(start,end)+'\n({hasTelemetryShape,canAutoRetry,retryDelay})');
 for(const x of [{},[],null,{hardware:null},{q:[]}])assert.equal(hasTelemetryShape(x),false);
 assert.equal(hasTelemetryShape({hardware:{}}),true);assert.equal(hasTelemetryShape({q:{}}),true);
 for(const x of [{status:401},{status:403},{status:404},{message:'bad data'},{name:'SyntaxError'}])assert.equal(canAutoRetry(x),false);
 for(const x of [{name:'AbortError'},{status:429},{status:503}])assert.equal(canAutoRetry(x),true);
 assert.equal(retryDelay(0),1800);assert.equal(retryDelay(10),12000);
});

test('returning to AI Pulse cancels a stale poll and resumes immediately without a false failure',async()=>{
 const texts={},buttons={},listeners={},timers=new Map(),calls=[],states=[];
 let id=0;
 const cx=vm.createContext({
  AbortController,setTimeout:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clearTimeout:key=>timers.delete(key),
  document:{hidden:false},addEventListener:(name,fn)=>listeners[name]=fn,
  $:key=>buttons[key]??={},set:(key,value)=>texts[key]=value,page:'overview',detailKind:null,
  connection:'online',state:null,gotV3:false,tsLatest:0,num:Number.isFinite,
  request:(_path,{signal})=>new Promise((resolve,reject)=>{
   calls.push({signal,resolve});
   signal.addEventListener('abort',()=>reject(Object.assign(Error('abort'),{name:'AbortError'})),{once:true});
  }),
  status:kind=>{states.push(kind);cx.connection=kind;},
  render(){},sampleState(){},getSpeed(){},updateModelButtons(){},labCapture(){},labFreshAt:0,
  performance:{now:()=>10},companion:false,checkCompanionCompletion(){},
 });
 vm.runInContext(html.slice(start,end)+html.slice(html.indexOf('let timer=0, countdownTimer'),html.indexOf('async function wake()')),cx);
 const go=()=>vm.runInContext('refresh()',cx);
 const first=go();
 cx.document.hidden=true;vm.runInContext('suspendRefresh()',cx);
 assert.equal(calls[0].signal.aborted,true);
 assert.equal(timers.size,0);
 cx.document.hidden=false;
 vm.runInContext('resumeConnection()',cx);
 listeners.online();
 await first;
 assert.equal(calls.length,2);
 assert.deepEqual(states,[]);
 calls[1].resolve({schemaVersion:3,hardware:{},updated:20});
 await go();
 assert.deepEqual(states,['online']);
 assert.deepEqual([...timers.values()].map(x=>x.ms),[1800]);
 listeners.pageshow({persisted:false});
 assert.equal(calls.length,2);
 listeners.pageshow({persisted:true});
 assert.equal(calls.length,3);
 calls[2].resolve({schemaVersion:3,hardware:{},updated:30});
 await go();
});
