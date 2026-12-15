'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {confirmPairing,useLocalTelemetry}=require('../desktop/ready.cjs');
const panel='http://192.168.5.7:8767/#'+'Z'.repeat(32);
test('only issues QR for verified read-only statistics, with credential separate from URL',async()=>{
 await confirmPairing(panel,async(url,key)=>{
  assert.equal(url.href,'http://192.168.5.7:8767/stats');assert.equal(key,'Z'.repeat(32));
  return {schemaVersion:3,profiles:[],connection:{canControl:false}};
 });
 for(const stats of [null,{schemaVersion:2,profiles:[],connection:{canControl:false}},{schemaVersion:3,profiles:[],connection:{canControl:true}},{schemaVersion:3,connection:{canControl:false}}])
  await assert.rejects(confirmPairing(panel,async()=>stats),{code:'PAIRING_NOT_READY'});
});
test('does not request or forward keys for unrelated URL, wrong port or malformed QR',async()=>{
 for(const bad of [panel.replace('8767','8766'),panel.replace('192.168.5.7','example.com'),panel.replace('/#','/?x=1#'),panel.slice(0,-1)])
  await assert.rejects(confirmPairing(bad,async()=>assert.fail('network request')), {code:'PAIRING_NOT_READY'});
});
test('per-install telemetry uses only explicit local paths, preserving user environment',()=>{
 const env={AI_PULSE_MODEL_ROOT:'D:\\Preserve'};
 useLocalTelemetry({modelRoot:'E:\\AI-Models',llamaLog:'E:\\AI-Models\\runtime.log'},env);
 assert.deepEqual(env,{AI_PULSE_MODEL_ROOT:'D:\\Preserve',AI_PULSE_LLAMA_LOG:'E:\\AI-Models\\runtime.log'});
 for(const v of ['\\\\remote\\share\\a.log','C:\\foo\\..\\a.log','C:\\payload.exe','https://example.com/log','C:\\a.log:stream']){
  const empty={};useLocalTelemetry({llamaLog:v},empty);assert.deepEqual(empty,{});
 }
});
