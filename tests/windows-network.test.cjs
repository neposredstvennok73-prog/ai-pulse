'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {candidatesFrom,chooseNetwork,replacementAddress}=require('../desktop/network.cjs');
const wifi={name:'Wi-Fi',address:'192.168.10.106'},ethernet={name:'Ethernet',address:'192.168.20.12'},vpn={name:'WireGuard VPN',address:'10.7.0.2'};
test('LAN selection chooses the physical default route, not the VPN or first IP',()=>{
 assert.deepEqual(chooseNetwork([vpn,ethernet,wifi],[{...vpn,physical:false,metric:5},{...ethernet,physical:true,metric:30},{...wifi,physical:true,metric:10}]),wifi);
 assert.deepEqual(chooseNetwork([vpn,wifi],[]),wifi);
 assert.equal(chooseNetwork([vpn],[]),null);
 assert.equal(chooseNetwork([ethernet,wifi],[]),null);
});
test('explicit local override remains valid, unknown and public addresses do not',()=>{
 assert.deepEqual(chooseNetwork([vpn,ethernet,wifi],[],ethernet.address),ethernet);
 assert.throws(()=>chooseNetwork([wifi],[],'8.8.8.8'));
 assert.deepEqual(candidatesFrom({'Wi-Fi':[{address:wifi.address,internal:false},{address:'8.8.8.8',internal:false},{address:'::1',internal:true},{address:'127.0.0.1',internal:true}]}),[wifi]);
});

test('leased address change stays on the selected adapter and avoids ambiguity',()=>{
 const only=(...addresses)=>addresses.map(address=>({address,internal:false}));
 const moved='192.168.10.107';
 const links={'Wi-Fi':only(moved),'Ethernet':only(ethernet.address),'WireGuard VPN':only(vpn.address)};
 assert.equal(replacementAddress(links,'Wi-Fi',wifi.address),moved);
 assert.equal(replacementAddress(links,'Wi-Fi',moved),null);
 assert.equal(replacementAddress({...links,'Wi-Fi':only(wifi.address,moved)},'Wi-Fi',wifi.address),null);
 assert.equal(replacementAddress({...links,'Wi-Fi':[]},'Wi-Fi',wifi.address),null);
});
