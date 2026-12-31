'use strict';
// Private, dedicated customer hardware only. Not an internet-facing web app.
// The terminal credential lives in this process, never the browser.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {terms,verifyReservation}=require('./printed-credit-pad.cjs');
const UUID=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const STATES=new Set(['confirm','reserved','paid','refunded','cancelled','expired','mismatch']);
const FINAL=new Set(['paid','refunded','cancelled','expired','mismatch']);
const SENSITIVE=new Set(['pin','token','photo','ticket']);
const MAX_QUEUE=100;
const fail=(code)=>{const e=new Error(code);e.code=code;throw e;};
const ensure=(ok,code='unknown')=>{if(!ok)fail(code);};
function validTerms(s){
 return s&&UUID.test(s.id)&&UUID.test(s.editionId)&&typeof s.merchant==='string'&&s.merchant.length>0&&s.merchant.length<=80&&!/[\p{C}]/u.test(s.merchant)&&
 Number.isSafeInteger(s.amountMinor)&&s.amountMinor>0&&s.amountMinor<=2147483647&&['USD','HTG'].includes(s.currencyCode);
}
const same=(a,b)=>['id','editionId','merchant','amountMinor','currencyCode'].every(k=>a[k]===b[k]);
function receipt(s,terminal){
 ensure(validTerms(s)&&s.terminal===terminal&&STATES.has(s.state),'invalid_receipt');
 if(s.state==='paid'||s.state==='refunded')ensure(s.transactionId&&Number.isFinite(Date.parse(s.paidAt)),'invalid_receipt');
 if(s.state==='refunded')ensure(s.refundId,'invalid_receipt');
 return s;
}
function publicReceipt(s){
 if(!s)return null;
 return {id:s.id,merchant:s.merchant,amountMinor:s.amountMinor,currencyCode:s.currencyCode,state:s.state,
 last4:typeof s.last4==='string'&&/^\d{4}$/.test(s.last4)?s.last4:null,expiresAt:s.expiresAt||null};
}
function createRemote({origin,terminal,secret,fetchImpl=fetch}){
 const url=new URL(origin);
 ensure(url.protocol==='https:'&&!url.username&&!url.password&&url.pathname==='/'&&!url.search&&!url.hash,'configuration');
 ensure(/^[a-zA-Z0-9_-]{1,48}$/.test(terminal)&&/^[A-Za-z0-9_-]{43,128}$/.test(secret),'configuration');
 return async(action,data)=>{
  let response;
  try{response=await fetchImpl(new URL('/api/oxsteed-credit/printed/pad/'+action,url),{method:'POST',redirect:'error',credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(20000),headers:{'Content-Type':'application/json','X-Oxsteed-Print-Pad':secret},body:JSON.stringify(data)});}
  catch{fail('offline');}
  if(!response.ok){
   let error;try{error=(await response.json()).code;}catch{}
   if(error==='credit_print_pin_refused')fail('pin_refused');
   if(response.status===423&&error==='credit_print_locked')fail('locked');
   fail('unknown');
  }
  if(action==='readiness'){
   const r=await response.json();
   ensure(r?.terminal===terminal&&r.paired===true&&['HTG','USD'].includes(r.currencyCode)&&typeof r.reservationConfigured==='boolean','configuration');
   return {paired:true,currencyCode:r.currencyCode,reservationConfigured:r.reservationConfigured};
  }
  const s=receipt(await response.json(),terminal);ensure(s.id===data.id,'invalid_receipt');return s;
 };
}
function createQueue(dir){
 ensure(path.isAbsolute(dir),'configuration');
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const info=fs.lstatSync(dir);
 ensure(info.isDirectory()&&(info.mode&0o077)===0&&info.uid===process.getuid(),'configuration');
 const file=id=>{ensure(UUID.test(id),'reference');return path.join(dir,id+'.json');};
 const list=()=>fs.readdirSync(dir).filter(f=>f.endsWith('.json')&&UUID.test(f.slice(0,-5))).map(f=>f.slice(0,-5));
 function get(id){
  const p=file(id);let fd;
  try{
   fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
   const st=fs.fstatSync(fd);ensure(st.isFile()&&st.uid===process.getuid()&&(st.mode&0o077)===0&&st.size<=4096,'queue');
   const s=JSON.parse(fs.readFileSync(fd,'utf8'));ensure(s.id===id&&validTerms(s),'queue');
   // CLI reservations (before the graphical pad existed) contain ticket
   // but not kind. No arbitrary or secret fields are read into the API.
   ensure(['pay','reserve',undefined].includes(s.kind)&&(s.kind!==undefined||typeof s.ticket==='string'),'queue');
   ensure(!Object.keys(s).some(k=>SENSITIVE.has(k)&&k!=='ticket'),'queue');
   return {...terms(s),kind:s.kind||'reserve',...(typeof s.ticket==='string'?{ticket:s.ticket}:{})};
  }catch(e){if(e.code==='ENOENT')return null;throw e;}finally{if(fd!==undefined)fs.closeSync(fd);}
 }
 function flushDir(){const fd=fs.openSync(dir,fs.constants.O_RDONLY);try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 function put(s){
  ensure(validTerms(s)&&['pay','reserve'].includes(s.kind),'queue');
  ensure(s.kind==='reserve'||!s.ticket,'queue');
  const dest=file(s.id),tmp=dest+'.'+crypto.randomUUID();
  if(!get(s.id))ensure(list().length<MAX_QUEUE,'queue_full');
  const data={...terms(s),kind:s.kind,...(s.ticket?{ticket:s.ticket}:{})};
  try{fs.writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600,flush:true});fs.renameSync(tmp,dest);flushDir();}
  finally{try{fs.unlinkSync(tmp);}catch(e){if(e.code!=='ENOENT')throw e;}}
 }
 function remove(id){try{fs.unlinkSync(file(id));flushDir();}catch(e){if(e.code!=='ENOENT')throw e;}}
 function probe(){
  // A malformed pending record is a reconciliation blocker, not permission
  // to delete it. Never return IDs, amounts, or contents.
  for(const id of list())ensure(get(id),'queue');
  const file=path.join(dir,'.self-test-'+crypto.randomUUID()),sample=crypto.randomBytes(16);
  let fd;
  try{fd=fs.openSync(file,'wx',0o600);fs.writeFileSync(fd,sample);fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
    ensure(fs.readFileSync(file).equals(sample),'queue');}
  finally{if(fd!==undefined)fs.closeSync(fd);try{fs.unlinkSync(file);}catch(e){if(e.code!=='ENOENT')throw e;}}
  flushDir();return true;
 }
 return {get,put,remove,list,probe};
}
function createPad({terminal,call,queue,verifyKey=null}){
 const serial=new Map();let syncing=false;
 async function exclusive(id,fn){
  const prev=serial.get(id)||Promise.resolve();
  const next=prev.catch(()=>{}).then(fn);serial.set(id,next);
  try{return await next;}finally{if(serial.get(id)===next)serial.delete(id);}
 }
 function confirmReceipt(s,expected){
  receipt(s,terminal);if(expected)ensure(same(s,expected),'changed');return s;
 }
 function saveTicket(r,expected){
  ensure(verifyKey&&r.state==='reserved'&&same(r,expected),'reservation');
  verifyReservation(r,terminal,verifyKey);
  queue.put({...terms(r),kind:'reserve',ticket:r.ticket});
 }
 async function resolve(id,{capture=false}={}){
  const pending=queue.get(id);
  const r=confirmReceipt(await call('review',{id}),pending);
  if(FINAL.has(r.state)){if(pending)queue.remove(id);return r;}
  if(pending?.kind==='reserve'&&r.state==='reserved'){
   // A lost response to reserve may have committed already. Review returns
   // the same signed reservation, never a new approval or a new payment.
   saveTicket(r,pending);
   if(capture){
    const s=confirmReceipt(await call('capture',{...terms(r),ticket:r.ticket}),pending);
    ensure(['paid','refunded'].includes(s.state),'unknown');queue.remove(id);return s;
   }
  }
  return r;
 }
 async function review(id){
  ensure(UUID.test(id),'reference');
  return exclusive(id,()=>resolve(id));
 }
 async function approve({reviewed,operation,pin}){
  ensure(reviewed?.state==='confirm'&&validTerms(reviewed)&&['pay','reserve'].includes(operation)&&/^\d{6,8}$/.test(pin),'invalid_input');
  if(operation==='reserve')ensure(verifyKey,'reservation');
  return exclusive(reviewed.id,async()=>{
   let existing=queue.get(reviewed.id);
   if(existing){
    ensure(same(existing,reviewed)&&existing.kind===operation,'changed');
    const current=await resolve(reviewed.id);
    if(current.state!=='confirm')return current;
   }else{
    const current=confirmReceipt(await call('review',{id:reviewed.id}),reviewed);
    if(current.state!=='confirm')return current;
   }
   // Persist only terms and authorization mode before an uncertain response.
   // PIN exists only in this stack frame and the HTTPS request.
   queue.put({...terms(reviewed),kind:operation});
   let r;
   try{r=confirmReceipt(await call(operation==='reserve'?'reserve':'approve',{...terms(reviewed),pin}),reviewed);}
   catch(e){
    if(e.code==='pin_refused'||e.code==='locked')queue.remove(reviewed.id);
    throw e;
   }finally{pin='';}
   if(r.state==='reserved'&&operation==='reserve'){saveTicket(r,reviewed);return r;}
   ensure(['paid','refunded'].includes(r.state),'unknown');queue.remove(reviewed.id);return r;
  });
 }
 async function sync(){
  if(syncing)return;
  syncing=true;
  try{
   // One pass at a time, no PIN retry. All charge-capable operations are
   // capture of signed, already-authorized reservations only.
   for(const id of queue.list().slice(0,MAX_QUEUE)){
    try{await exclusive(id,()=>resolve(id,{capture:true}));}catch(err){if(err.code==='offline')break;/* keep uncertain/invalid entry for reconciliation */}
   }
  }finally{syncing=false;}
 }
 async function diagnostics(){
  let queueReadable=false;
  try{queueReadable=queue.probe()===true;}catch{}
  let connection='unverified',currencyCode=null,reservationConfigured=false;
  try{const r=await call('readiness',{});ensure(r?.paired===true&&['HTG','USD'].includes(r.currencyCode),'configuration');
   connection='paired';currencyCode=r.currencyCode;reservationConfigured=r.reservationConfigured===true;
  }catch(e){if(e.code==='offline')connection='offline';}
  return {queueReadable,pending:queue.list().length,connection,currencyCode,
   reservationConfigured,reservationKeyAvailable:verifyKey?.asymmetricKeyType==='ed25519'};
 }
 return {review,approve,sync,diagnostics,pending:()=>queue.list().length,pendingFor:id=>Boolean(queue.get(id)),reserveAvailable:Boolean(verifyKey)};
}
const UI=path.join(__dirname,'printed-credit-pad-ui');
function createLocalServer({pad,language='en',port=8765,nonce=crypto.randomBytes(32).toString('base64url')}){
 const lang=['en','ht','fr','es','ar'].includes(language)?language:'en';
 const files={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','text/javascript; charset=utf-8'],'/style.css':['style.css','text/css; charset=utf-8'],'/copy.js':['copy.js','text/javascript; charset=utf-8']};
 let origin;
 // Exactly one customer interaction at a time. Local state contains no
 // PIN; a fresh UI review grant is minted each time terms are displayed.
 let grant=null,activeId=null,activeState=null;let busy=false;
 function send(res,status,obj){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj));}
 async function body(req){
  let size=0,parts=[];
  for await(const chunk of req){size+=chunk.length;ensure(size<=2048,'invalid_input');parts.push(chunk);}
  const input=JSON.parse(Buffer.concat(parts).toString('utf8'));parts=[];return input;
 }
 const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"default-src 'none';script-src 'self';style-src 'self';connect-src 'self';img-src 'self';frame-ancestors 'none';base-uri 'none';form-action 'none'");
  if(!origin||req.headers.host!==new URL(origin).host||!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress))return send(res,403,{code:'forbidden'});
  const route=req.url;
  if(req.method==='GET'&&files[route]){
   if(req.headers['sec-fetch-site']&&!['same-origin','none'].includes(req.headers['sec-fetch-site']))return send(res,403,{code:'forbidden'});
   const [filename,type]=files[route];let content=fs.readFileSync(path.join(UI,filename),'utf8');
   if(route==='/')content=content.replace('PAD_NONCE',nonce).replace('PAD_LANGUAGE',lang).replace('PAD_DIRECTION',lang==='ar'?'rtl':'ltr');
   res.writeHead(200,{'Content-Type':type});return res.end(content);
  }
  // No cookies, CORS, redirects, remote origin, DNS rebinding or form POST.
  if(req.method!=='POST'||req.headers.origin!==origin||req.headers['x-pad-session']!==nonce||req.headers['content-type']!=='application/json')return send(res,403,{code:'forbidden'});
  if(!['/local/review','/local/approve','/local/status','/local/reset','/local/sync','/local/diagnostics'].includes(route))return send(res,404,{code:'not_found'});
  if(route==='/local/sync'){void pad.sync();return send(res,200,{pending:pad.pending()});}
  if(busy)return send(res,409,{code:'busy'});
  busy=true;let input;
  try{
   input=await body(req);
   if(route==='/local/diagnostics'){
    ensure(!activeId && Object.keys(input).length===0,'busy');
    return send(res,200,await pad.diagnostics());
   }
   if(route==='/local/reset'){
    if(activeId&&activeState!=='reserved'&&!FINAL.has(activeState)&&pad.pendingFor(activeId))fail('unknown');
    grant=null;activeId=null;activeState=null;return send(res,200,{});
   }
   if(route==='/local/review'||route==='/local/status'){
    ensure(UUID.test(input.id),'reference');
    // No customer can silently change a sale during an unresolved interaction.
    if(activeId&&activeId!==input.id)fail('busy');
    activeId=input.id;
    const s=await pad.review(input.id);const g=crypto.randomBytes(24).toString('base64url');
    grant={token:g,reviewed:s};activeState=s.state;
    return send(res,200,{sale:publicReceipt(s),grant:g,reserveAvailable:pad.reserveAvailable,unresolved:pad.pendingFor(s.id)&&s.state!=='reserved'});
   }
   ensure(grant&&input.grant===grant.token&&input.id===grant.reviewed.id&&input.confirmed===true,'invalid_input');
   const reviewed=grant.reviewed;grant=null;
   const s=await pad.approve({reviewed,operation:input.operation,pin:input.pin});
   activeState=s.state;
   return send(res,200,{sale:publicReceipt(s),reserveAvailable:pad.reserveAvailable,unresolved:pad.pendingFor(s.id)&&s.state!=='reserved'});
  }catch(err){if(route==='/local/review'&&activeId&&!activeState&&!pad.pendingFor(activeId))activeId=null;return send(res,409,{code:['pin_refused','locked','busy','reference','invalid_input','queue_full','changed','reservation'].includes(err.code)?err.code:'unknown'});}
  finally{if(input)delete input.pin;busy=false;}
 });
 server.requestTimeout=30000;server.headersTimeout=10000;
 return {server,listen:()=>new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{origin='http://127.0.0.1:'+server.address().port;resolve(origin);});}),close:()=>new Promise(r=>server.close(r))};
}
async function main(){
 const terminal=process.env.PAD_TERMINAL,secret=process.env.PAD_TOKEN;
 const call=createRemote({origin:process.env.PAD_ORIGIN,terminal,secret});
 const queue=createQueue(process.env.PAD_QUEUE||'');
 const key=process.env.PAD_VERIFY_PUBLIC_KEY?crypto.createPublicKey(fs.readFileSync(process.env.PAD_VERIFY_PUBLIC_KEY)):null;
 ensure(!key||key.asymmetricKeyType==='ed25519','configuration');
 const pad=createPad({terminal,call,queue,verifyKey:key});
 const port=Number(process.env.PAD_GUI_PORT||8765);ensure(Number.isInteger(port)&&port>=1024&&port<=65535,'configuration');
 const local=createLocalServer({pad,language:process.env.PAD_LANGUAGE,port});
 const origin=await local.listen();
 const tick=()=>void pad.sync().catch(()=>{});
 tick();const timer=setInterval(tick,10000);
 process.once('SIGTERM',()=>{clearInterval(timer);void local.close();});
 process.once('SIGINT',()=>{clearInterval(timer);void local.close();});
 process.stdout.write('Open on the dedicated customer device: '+origin+'\n');
}
if(require.main===module)main().catch(()=>{process.stderr.write('Customer pad unavailable. Check private configuration.\n');process.exitCode=1;});
module.exports={createRemote,createQueue,createPad,createLocalServer,publicReceipt};
