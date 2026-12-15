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
