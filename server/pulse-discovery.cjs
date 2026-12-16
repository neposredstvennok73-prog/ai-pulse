'use strict';
const dgram=require('node:dgram'),net=require('node:net'),crypto=require('node:crypto');
const PORT=8769, VERSION='AI-PULSE-D1';
const hex=/^[0-9a-f]{64}$/;
const mac=(key,message)=>crypto.createHmac('sha256',key).update(message,'ascii').digest('hex');
function replyFor(packet,peer,{host,port,key}){
 if(!net.isIPv4(peer)||peer.split('.').slice(0,3).join('.')!==host.split('.').slice(0,3).join('.')||packet.length!==VERSION.length+3+32+1+64)return null;
 const [v,verb,nonce,proof,extra]=packet.toString('latin1').split(' ');
 if(v!==VERSION||verb!=='Q'||!/^[0-9a-f]{32}$/.test(nonce)||!hex.test(proof)||extra!==undefined)return null;
 const query=VERSION+' Q '+nonce;
 if(!crypto.timingSafeEqual(Buffer.from(proof,'hex'),Buffer.from(mac(key,query),'hex')))return null;
 const response=VERSION+' A '+nonce+' '+host+' '+port+' '+peer;
 return Buffer.from(response+' '+mac(key,response),'ascii');
}
function createDiscovery(options){
 let socket=null;
 return {
  start:()=>new Promise(resolve=>{
   if(socket)return resolve(true);
   const s=dgram.createSocket('udp4');socket=s;
   let bucket=0,used=0;
   const close=()=>{if(socket===s)socket=null;try{s.close()}catch{}};
   s.on('error',()=>{close();resolve(false);});
   s.on('message',(packet,peer)=>{
    const second=Math.floor(Date.now()/1000);if(second!==bucket){bucket=second;used=0;}
    if(used>=24)return;
    const r=replyFor(packet,peer.address,options);
    if(r){used++;s.send(r,peer.port,peer.address,()=>{});}
   });
   s.bind({port:options.discoveryPort??PORT,address:'0.0.0.0',exclusive:true},()=>{s.unref();resolve(true);});
  }),
  stop:()=>new Promise(resolve=>{const s=socket;socket=null;if(!s)return resolve();try{s.close(resolve)}catch{resolve();}})
 };
}
module.exports={createDiscovery,replyFor,mac,VERSION,PORT};
