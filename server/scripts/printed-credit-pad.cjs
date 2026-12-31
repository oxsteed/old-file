'use strict';
// Run on a dedicated customer-facing managed terminal with private input.
// No merchant app, payment credentials or browser session run on this device.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline/promises');
const {stdin,stdout}=process;

const copy={
  en:['Scan the sale reference','Pay','Type YES to confirm','Enter your paper PIN','Payment recorded','Reserved only. Sync required','Unable to confirm. Check status','Refunded'],
  ht:['Eskane referans lavant lan','Peye','Tape YES pou konfime','Antre PIN kat papye w','Peman anrejistre','Rezève sèlman. Senkronize','Nou pa ka konfime. Tcheke estati a','Ranbouse'],
  fr:['Scanner la référence','Payer','Saisir YES pour confirmer','Code de carte papier','Paiement enregistré','Réservé. Synchronisation requise','Confirmation impossible. Vérifier le statut','Remboursé'],
  es:['Escanea la referencia','Pagar','Escribe YES para confirmar','PIN de la tarjeta impresa','Pago registrado','Reserva pendiente de sincronización','No se pudo confirmar. Verifica el estado','Reembolsado'],
  ar:['امسح مرجع البيع','ادفع','اكتب YES للتأكيد','رمز البطاقة الورقية','تم الدفع','محجوز بانتظار المزامنة','تعذر التأكيد. تحقق من الحالة','مسترد']
};
const t=copy[process.env.PAD_LANGUAGE] || copy.en;
const check=ok=>{ if(!ok) throw Error('Unavailable'); };
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
function hiddenPin() {
  return new Promise((resolve,reject)=>{
    let digits='';
    function done(ok) {
      clearTimeout(timer);
      stdin.off('data',read);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
      if(ok) resolve(digits);
      else reject(Error('Cancelled'));
      digits='';
    }
    function read(data) {
      for(const c of String(data)) {
        if(c==='\r'||c==='\n') return done(/^\d{6,8}$/.test(digits));
        if(c==='\x03'||c==='\x1b') return done(false);
        if(c==='\x7f'||c==='\b') digits=digits.slice(0,-1);
        else if(/^\d$/.test(c) && digits.length<8) digits+=c;
        else return done(false);
      }
    }
    const timer=setTimeout(()=>done(false),45000);
    stdout.write(t[3]+' ');
    stdin.setRawMode(true);
    stdin.on('data',read);
    stdin.resume();
  });
}
function terms(s) {
  return {id:s.id,merchant:s.merchant,editionId:s.editionId,amountMinor:s.amountMinor,currencyCode:s.currencyCode};
}
function verifyReservation(s,terminal,key) {
  const [body,sig,extra]=String(s.ticket).split('.');
  check(body && sig && extra===undefined && crypto.verify(null,Buffer.from(body),key,Buffer.from(sig,'base64url')));
  const p=JSON.parse(Buffer.from(body,'base64url'));
  check(p.iss==='oxsteed-credit' && p.purpose==='reserved-checkout-v1' && p.terminal===terminal &&
    p.sale===s.id && p.ref===s.editionId && p.amount===s.amountMinor && p.currency===s.currencyCode
    && p.merchant===s.merchant && Date.parse(p.exp)>Date.now());
}
async function main() {
  const mode=process.argv[2] || 'pay';
  check(['pay','reserve','sync','status'].includes(mode));
  const base=new URL(process.env.PAD_ORIGIN);
  const terminal=process.env.PAD_TERMINAL;
  const secret=process.env.PAD_TOKEN;
  check(base.protocol==='https:' && !base.username && !base.password && terminal && secret);
  async function call(action,data) {
    const response=await fetch(new URL('/api/oxsteed-credit/printed/pad/'+action,base),{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(20000),
      headers:{'Content-Type':'application/json','X-Oxsteed-Print-Pad':secret},body:JSON.stringify(data)
    });
    check(response.ok);
    const s=await response.json();
    check(s.id===data.id && s.terminal===terminal && uuid.test(s.id));
    return s;
  }
  const queue=process.env.PAD_QUEUE;
  let key;
  if(mode==='sync'||mode==='reserve') {
    check(queue && path.isAbsolute(queue));
    fs.mkdirSync(queue,{recursive:true,mode:0o700});
    const dir=fs.lstatSync(queue);
    check(dir.isDirectory() && (dir.mode & 0o077)===0 && dir.uid===process.getuid());
    key=crypto.createPublicKey(fs.readFileSync(process.env.PAD_VERIFY_PUBLIC_KEY));
  }
  const show=s=>{
    check(s.state==='paid'||s.state==='refunded');
    console.log(s.state==='paid'?t[4]:t[7],s.id,s.currencyCode,(s.amountMinor/100).toFixed(2));
  };
  if(mode==='sync') {
    for(const file of fs.readdirSync(queue)) {
      if(!file.endsWith('.json')||!uuid.test(file.slice(0,-5))) continue;
      const location=path.join(queue,file);
      try {
        check(fs.lstatSync(location).isFile());
        const s=JSON.parse(fs.readFileSync(location,'utf8'));
        check(s.id===file.slice(0,-5));
        const existing=await call('review',{id:s.id});
        if(existing.state==='paid'||existing.state==='refunded') show(existing);
        else if(['cancelled','expired','mismatch'].includes(existing.state)) {
          console.error(t[6],s.id,existing.state);
          process.exitCode=1;
        } else {
          verifyReservation(s,terminal,key);
          show(await call('capture',s));
        }
        fs.unlinkSync(location);
      } catch { console.error(t[6],file.slice(0,-5)); process.exitCode=1; }
    }
    return;
  }
  check(stdin.isTTY && stdout.isTTY);
  const rl=readline.createInterface({input:stdin,output:stdout});
  let s;
  try {
    const id=(await rl.question(t[0]+' ')).trim();
    check(uuid.test(id));
    s=await call('review',{id});
    if(['paid','refunded'].includes(s.state)) return show(s);
    if(mode==='status') { console.log(s.state==='reserved'?t[5]:t[6],id);return; }
    check(s.state==='confirm' || (s.state==='reserved' && mode==='reserve'));
    check(typeof s.merchant==='string' && !/[\p{C}]/u.test(s.merchant));
    console.log(t[1],s.merchant,s.currencyCode,(s.amountMinor/100).toFixed(2),'••••',s.last4);
    if(mode==='reserve') console.log(t[5]);
    if((await rl.question(t[2]+' ')).trim()!=='YES') return;
  } finally {rl.close();}
  if(s.state==='confirm') {
    const pin=await hiddenPin();
    s=await call(mode==='reserve'?'reserve':'approve',{...terms(s),pin});
  }
  if(s.state==='paid'||s.state==='refunded') return show(s);
  check(mode==='reserve' && s.state==='reserved');
  verifyReservation(s,terminal,key);
  const target=path.join(queue,s.id+'.json');
  const tmp=target+'.'+crypto.randomUUID();
  fs.writeFileSync(tmp,JSON.stringify({...terms(s),ticket:s.ticket}),{flag:'wx',mode:0o600,flush:true});
  fs.renameSync(tmp,target);
  console.log(t[5],s.id,s.expiresAt);
}
if(require.main===module) main().catch(()=>{console.error(t[6]);process.exitCode=1;});
module.exports={terms,verifyReservation};
