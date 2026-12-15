'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), http=require('node:http');
const {pairingLink,createPairPage}=require('../desktop/pair.cjs');
test('QR uses a private LAN address and fragment-only credentials',()=>{
 const key='a'.repeat(32),url=new URL(pairingLink('192.168.5.7',8767,key));
 assert.equal(url.search,'');assert.equal(url.hash,'#'+key);
 for(const ip of ['127.0.0.1','8.8.8.8','169.254.3.4','localhost','[::1]'])assert.throws(()=>pairingLink(ip,8767,key));
 assert.throws(()=>pairingLink('192.168.5.7',8767,'wrong'));
});
test('pairing page is local, uncached, linked by an unguessable path and removed on close',async()=>{
 const target=pairingLink('192.168.5.7',8767,'A'.repeat(32));
 const page=await createPairPage(target);
 try{
  const url=new URL(page.url), {origin,pathname}=url;
  assert.equal(url.hostname,'127.0.0.1');assert.match(pathname,/^\/pair\/[a-zA-Z0-9_-]{32}$/);
  assert.equal((await fetch(origin+'/')).status,404);
  const spoofed=await new Promise((resolve,reject)=>http.get(page.url,{headers:{Host:'other.example'}},r=>{r.resume();resolve(r.statusCode);}).on('error',reject));
  assert.equal(spoofed,404);
  const response=await fetch(page.url);
  assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  assert.ok(response.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  const html=await response.text();
  assert.ok(html.includes('href="'+target+'"'));assert.match(html,/data:image\/png;base64,iVBOR/);
 }finally{await page.close();}
 await assert.rejects(fetch(page.url));
});
