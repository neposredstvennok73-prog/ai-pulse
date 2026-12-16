'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),dgram=require('node:dgram');
const {createDiscovery,replyFor,mac,VERSION}=require('../server/pulse-discovery.cjs');
const key='0123456789abcdefghijklmnopqrstuv', bad='0123456789abcdefghijklmnopqrstux', nonce='0123456789abcdeffedcba9876543210';
const query=VERSION+' Q '+nonce;
const packet=Buffer.from(query+' '+mac(key,query));
const host='192.168.40.12',peer='192.168.40.20',port=8767;
test('discovery signs endpoint, phone address and fresh challenge without sending key',()=>{
 const s={host,port,key};
 const response=replyFor(packet,peer,s).toString();
 const payload=VERSION+' A '+nonce+' '+host+' '+port+' '+peer;
 assert.equal(response,payload+' '+mac(key,payload));
 assert.ok(!response.includes(key)&&!packet.includes(key));
 for(const b of [Buffer.from(query+' '+mac(bad,query)),Buffer.from(query+' '+mac(key,query)+' '),Buffer.alloc(400),Buffer.from('anything')])assert.equal(replyFor(b,peer,s),null);
 for(const other of ['192.168.41.20','192.168.40.2010','172.25.5.10','::1'])assert.equal(replyFor(packet,other,s),null);
});
test('discovery exchanges a signed packet on UDP and releases the port',async()=>{
 const client=dgram.createSocket('udp4'),probe=dgram.createSocket('udp4');
 await new Promise(r=>probe.bind(0,'127.0.0.1',r));const p=probe.address().port;await new Promise(r=>probe.close(r));
 const server=createDiscovery({host:'127.0.0.1',port,key,discoveryPort:p});
 try{
  assert.equal(await server.start(),true);
  const answer=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(Error('No UDP response')),2000);
   client.once('message',(msg,remote)=>{clearTimeout(timer);resolve([msg.toString(),remote.port]);});
   client.send(packet,p,'127.0.0.1');
  });
  const wire=VERSION+' A '+nonce+' 127.0.0.1 8767 127.0.0.1';
  assert.deepEqual(answer,[wire+' '+mac(key,wire),p]);
  await server.stop();
  assert.equal(await server.start(),true);
 }finally{client.close();await server.stop();}
});
