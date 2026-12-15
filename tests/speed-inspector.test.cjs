'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const html=fs.readFileSync('server/monitor-v3.html','utf8');
for(const [,source] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(source);
const helpers=html.slice(html.indexOf('function nearestSpeedIndex'),html.indexOf('function createSpeedInspector'));
vm.runInNewContext(helpers+'\n'+
 'const samples=[{t:1000,v:12},{t:2000,v:13},{t:10000,v:8}];'+
 'assert.equal(nearestSpeedIndex(samples,1470),0);'+
 'assert.equal(nearestSpeedIndex(samples,1800),1);'+
 'assert.equal(nearestSpeedIndex(samples,6000),1);'+
 'assert.equal(speedHoverIndex(samples,6000,2800),-1);'+
 'assert.equal(speedHoverIndex(samples,9950,2800),2);'+
 'assert.equal(nearestSpeedIndex(samples,null),-1);'+
 'assert.equal(nearestSpeedIndex([],1000),-1);',{assert});
console.log('Graph script parses; nearest actual samples, gaps and empty input pass.');

const vmCode=html.slice(html.indexOf('function phaseText'),html.indexOf('function profiles'))+'\n'+html.slice(html.indexOf('function noSpeedHint'),html.indexOf('function status'));
const ctx=vm.createContext({num:v=>typeof v==='number'&&Number.isFinite(v)&&v>=0});
const view=vm.runInContext(vmCode+'\ngenerationView',ctx);
const q={id:'qwen',label:'Qwen Local',running:true,last:14.2,avg:17.6};
let v=view({...q,phase:'prefill',live:25,prefill:{percent:42.4}},'online','@auto');
assert.equal(v.shown,14.2);assert.equal(v.current,null);assert.equal(v.mode,'last');assert.equal(v.percent,42);assert.match(v.line,/42%/);
v=view({...q,phase:'prefill',prefill:{percent:null}},'online','@auto');assert.equal(v.percent,null);assert.match(v.line,/Обработка контекста/);
v=view({...q,phase:'decode',live:23.1},'online','@auto');assert.equal(v.mode,'live');assert.equal(v.shown,23.1);assert.equal(v.percent,null);
v=view({...q,phase:'decode',last:null},'online','@auto');assert.equal(v.shown,null);assert.match(v.line,/жду замер/);
v=view({...q,phase:'idle',live:23.1},'online','@auto');assert.equal(v.mode,'last');assert.match(v.line,/В ожидании/);
v=view({...q,phase:'idle',loadStatus:'loading',live:23.1},'online','@auto');assert.equal(v.mode,'last');assert.match(v.line,/Загрузка модели/);
v=view({...q,phase:'decode',live:23.1},'offline','@auto');assert.equal(v.shown,null);assert.match(v.line,/Нет связи с ПК/);
assert.match(view(null,'initial','@auto').line,/Подключаюсь/);
assert.match(view(null,'online','@system').line,/только мониторинг ПК/);
assert.match(view({...q,adapter:'polystrata',connection:'authRequired'},'online','@auto').line,/API-ключ/);
console.log('Generation states: context progress, active speed, previous result, loading and offline pass.');

const views=Object.fromEntries(['rateMode','rateDescription','prefillProgress'].map(id=>[id,{dataset:{},hidden:true,value:0}]));
const rateLine={dataset:{}};
Object.assign(ctx, {selected:{...q,phase:'prefill',prefill:{percent:50}},connection:'online',source:'@auto',
  $:id=>views[id],displayRate:n=>views.shown=n,set:(id,v)=>views[id].text=v,document:{querySelector:()=>rateLine}});
vm.runInContext(html.slice(html.indexOf('function pilot'),html.indexOf('function kv'))+'\npilot()',ctx);
assert.equal(views.prefillProgress.hidden,false);assert.equal(views.prefillProgress.value,50);assert.equal(rateLine.dataset.mode,'last');
ctx.selected={...q,phase:'decode',live:21.7};vm.runInContext('pilot()',ctx);
assert.equal(views.prefillProgress.hidden,true);assert.equal(views.shown,21.7);assert.equal(views.rateMode.text,'Живой замер');
ctx.connection='offline';vm.runInContext('pilot()',ctx);
assert.equal(views.rateMode.hidden,true);assert.equal(views.shown,null);assert.match(views.rateDescription.text,/Нет связи с ПК/);

const tiles=vm.runInNewContext(html.slice(html.indexOf('const companionTileNames'),html.indexOf('function renderCompanion'))+'\ncompanionTiles',{num:v=>Number.isFinite(v),limit:(x,l,h)=>Math.min(h,Math.max(l,x))});
const real={gpu:{n:99,value:'99 %'},vram:{n:96,value:'7.7 / 8',side:'GiB'},ram:{n:90,value:'21.6 / 24',side:'GiB'}};
assert.equal(tiles(real,true).map(x=>x.high).join(','),'false,true,false,false');
assert.equal(tiles(real,true)[2].value,'—');
assert.ok(tiles(real,false).every(x=>x.value==='—'&&!x.high&&x.n===0));
console.log('Companion memory warnings use measured values and clear on disconnect.');

const notifyHelpers=html.slice(html.indexOf('function completionRun'),html.indexOf('const companionCursor'));
const {completionRun,createCompletionCursor}=vm.runInNewContext(notifyHelpers+'\n({completionRun,createCompletionCursor})',{num:v=>Number.isFinite(v)&&v>=0});
const row=(id,t,extra={})=>({id,source:'qwen',t,avg:21.5,tokens:180,...extra});
assert.equal(completionRun([row('canceled',10001,{status:'complete',finish_reason:'aborted'}),row('other',10002,{source:'polystrata'}),row('future',99999),row('zero',10003,{tokens:0}),row('ok',10004)],'qwen',10000,11000).id,'ok');
assert.equal(completionRun([], 'qwen', 10000, 11000),null);
const cursor=createCompletionCursor();
assert.equal(cursor.observe('qwen',10000,[row('old',9900)]),null);
assert.equal(cursor.observe('qwen',10400,[row('old',9900)]),null);
assert.equal(cursor.observe('qwen',11000,[row('new',10777),row('old',9900)]).id,'new');
assert.equal(cursor.observe('qwen',11200,[row('new',10777)]),null);
assert.equal(cursor.observe('qwen',11500,[row('new',11400)]),null);
assert.equal(cursor.observe('qwen',12000,[row('next',11700)]).id,'next');
assert.equal(cursor.observe('polystrata',13000,[row('poly-old',12800,{source:'polystrata'})]),null);
cursor.reset();assert.equal(cursor.observe('qwen',18000,[row('missed',17700)]),null);
console.log('Completion cursor ignores old, repeated, canceled, wrong-source and reconnect history.');

const benchCode=html.slice(html.indexOf('function benchTime('),html.indexOf('let comparisonRuns='));
const testFmt=(n,u='')=>typeof n==='number'&&Number.isFinite(n)&&n>=0?String(Math.round(n*10)/10)+(u?' '+u:''):'—';
const bench=vm.runInNewContext(benchCode+'\n({compareBenchRuns,benchDifference,compareBenchRows})',{num:v=>Number.isFinite(v)&&v>=0,fmt:testFmt});
const a={id:'a',status:'complete',at:1000,tps:10,ttftMs:650,vramPeakMiB:6144,ramPeakBytes:10*1073741824};
const b={id:'b',status:'complete',at:3000,tps:15,ttftMs:550,vramPeakMiB:7168,prefill:60};
const ordered=bench.compareBenchRuns([a,b,{...b},{id:'c',status:'running',at:7000},{id:'bad',at:'n/a'}]);
assert.equal(ordered.map(x=>x.key).join(','),'b,a');
assert.equal(bench.compareBenchRuns(Array.from({length:100},(_,i)=>({...a,id:String(i),at:i+1})))[0].key,'99');
const ab=bench.compareBenchRows(a,b);
assert.equal(ab.map(x=>x[3]).join('|'),'+5 ток/с|−100 мс|—|+1 ГиБ|—');
assert.equal(bench.benchDifference(1,1,'ток/с'),'0 ток/с');
assert.equal(bench.benchDifference(null,2,'мс'),'—');
console.log('Benchmark A/B sorts completed runs and shows real signed differences without treating missing values as zero.');

const labStart=html.indexOf('const labMax='),labEnd=html.indexOf('let labSession=',labStart);
const lab=vm.runInNewContext(html.slice(labStart,labEnd)+'\n({labFrame,labReadClip,labAt,labTracePath,labCeiling,labClipAt,labAreDistinct})',{num:v=>typeof v==='number'&&Number.isFinite(v)&&v>=0,liveRate:p=>p?.live??null});
const stats={gpu:{used:7168},mem:{used:18*1073741824}};
const l0=lab.labFrame({running:true,phase:'prefill',live:88,prefill:{percent:35}},stats,0,true);
const l1=lab.labFrame({running:true,phase:'decode',live:23.7},stats,2300,true);
const l2=lab.labFrame(null,null,5000,false);
const l3=lab.labFrame({running:true,phase:'decode',live:17},stats,9400,true);
assert.equal(l0.rate,null);assert.equal(l0.progress,35);
assert.equal(l1.rate,23.7);assert.equal(l1.vr,7);assert.equal(l1.ram,18);
assert.equal(l2.ram,null);assert.equal(l2.rate,null);
const clip=lab.labReadClip({v:1,length:20000,label:'Qwen',frames:[l0,l1,l2,l3],prompt:'not telemetry'});
assert.equal(Object.hasOwn(clip,'prompt'),false);
assert.equal(lab.labAt(clip.frames,4999).rate,23.7);
assert.equal(lab.labAt(clip.frames,7000).phase,'offline');
assert.equal(lab.labAt(clip.frames,17000),null);
assert.equal((lab.labTracePath(clip.frames,clip.length).match(/M/g)||[]).length,2);
assert.equal(lab.labReadClip({v:1,length:20000,frames:[l1,l0]}),null);
console.log('Lab replay uses only measured values, keeps gaps on lost signal, and strips non-telemetry.');

const aa={...clip,when:1100,length:15000},bb={...clip,when:1200,length:20000,frames:[{t:1000,phase:'decode',rate:50}]};
assert.equal(lab.labAreDistinct(aa,bb),true);
assert.equal(lab.labAreDistinct(aa,{...aa}),false);
assert.equal(lab.labCeiling(aa,bb),50);
assert.equal(lab.labClipAt(aa,16000),null);
assert.equal(lab.labClipAt(bb,1000).rate,50);
assert.match(lab.labTracePath(bb.frames,20000,50),/^M30\.0 4\.0/);
assert.equal(lab.labReadClip(aa).when,1100);
console.log('Lab A/B preserves recording identity and one real elapsed-time and speed scale.');
