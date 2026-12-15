'use strict';
const crypto=require('node:crypto'), http=require('node:http'), net=require('node:net');
const QR=require('qrcode');
const esc=s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function privateIPv4(host){
 if(net.isIP(host)!==4)return false;
 const [a,b]=host.split('.').map(Number);
 return a===10||a===192&&b===168||a===172&&b>=16&&b<=31;
}
function pairingLink(host, port, key){
 if(!privateIPv4(host)||!Number.isInteger(port)||port<1024||port>65535||!/^[A-Za-z0-9_-]{32}$/.test(key))throw Error('Некорректный адрес или ключ подключения');
 return 'http://'+host+':'+port+'/#'+key;
}
async function createPairPage(link,{ttlMs=300000}={}){
 const capability='/pair/'+crypto.randomBytes(24).toString('base64url');
 const qr=await QR.toDataURL(link,{margin:4,width:320,errorCorrectionLevel:'M'});
 const content=`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Подключить AI Pulse</title><style>*{box-sizing:border-box}body{background:#000;color:#f7f7f7;font:16px system-ui;margin:0;padding:6vh 20px;line-height:1.5}main{margin:auto;max-width:560px}small{letter-spacing:.15em;color:#aaa}h1{font:clamp(36px,7vw,64px) Georgia,serif;margin:.25em 0}img{max-width:100%;height:auto;display:block;border-radius:10px;margin:24px 0}a{color:white}details{margin:14px 0}input{width:100%;background:#151515;color:white;border:1px solid #555;padding:9px;margin-top:10px}p{color:#bcbcbc}</style><main><small>AI PULSE / ПОДКЛЮЧЕНИЕ</small><h1>Подключи телефон</h1><p>Открой камеру телефона и наведи её на QR-код. Панель откроется в браузере. Телефон и ПК должны быть в одной домашней сети.</p><img src="${qr}" width="320" height="320" alt="QR-код подключения к AI Pulse"><p><a href="${esc(link)}" rel="noreferrer">Открыть панель на этом ПК</a></p><details><summary>Уже есть Android-приложение?</summary><p>Скопируй ссылку и вставь её в экран подключения приложения.</p><input aria-label="Ссылка для приложения" readonly value="${esc(link)}"></details><p>Не показывай QR-код и ссылку посторонним: они дают доступ к телеметрии твоего ПК.</p></main></html>`;
 const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
 const server=http.createServer((req,res)=>{
  const ok=req.socket.remoteAddress==='127.0.0.1'&&req.headers.host==='127.0.0.1:'+server.address()?.port&&req.method==='GET'&&req.url===capability;
  if(!ok){res.writeHead(404,{'Cache-Control':'no-store'});return res.end();}
  res.writeHead(200,headers);res.end(content);
 });
 server.headersTimeout=5000;server.requestTimeout=7000;
 await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',()=>{server.off('error',fail);ok();});});
 const url='http://127.0.0.1:'+server.address().port+capability;
 const timer=setTimeout(()=>void close(),ttlMs);timer.unref();
 function close(){clearTimeout(timer);return new Promise(done=>{server.close(()=>done());server.closeAllConnections();});}
 return {url,close};
}
module.exports={privateIPv4,pairingLink,createPairPage};
