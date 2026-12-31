'use strict';
(()=>{
 const t=window.PAD_COPY[document.documentElement.lang]||window.PAD_COPY.en,$=id=>document.getElementById(id);
 const nonce=document.querySelector('meta[name="pad-session"]').content;
 const texts={private:'private','reference-label':'reference',review:'review','terms-title':'title','consent-label':'consent','mode-label':'mode','pay-label':'pay','reserve-label':'reserve','pin-label':'pin','pin-hint':'hint',approve:'approve',refresh:'refresh',next:'next'};
 for(const [id,k] of Object.entries(texts))$(id).textContent=t[k];
 const setup=t.setup;
 for(const [id,i] of Object.entries({'setup-title':0,'setup-help':1,'check-device':2,'test-label':3,'test-keypad':4}))$(id).textContent=setup[i];
 function clearSetup(){
  $('test-code').value='';$('test-result').textContent='';$('device-result').textContent='';$('setup').open=false;
 }
 $('setup').addEventListener('toggle',()=>{if(!$('setup').open){$('test-code').value='';$('test-result').textContent='';$('device-result').textContent='';}});
 $('test-keypad').addEventListener('click',()=>{
  $('test-result').textContent=$('test-code').value==='102938'?setup[5]:setup[6];$('test-code').value='';
 });
 $('check-device').addEventListener('click',async()=>{
  if(busy||sale)return;busy=true;update();$('check-device').disabled=true;
  try{const d=await call('diagnostics');if(!$('setup').open)return;
   $('device-result').textContent=[setup[d.connection==='paired'?7:d.connection==='offline'?8:9],setup[d.queueReadable?10:11],setup[12]+': '+d.pending,setup[d.reservationConfigured&&d.reservationKeyAvailable?13:14]].join(' · ');
  }catch{$('device-result').textContent=setup[9];}
  finally{busy=false;update();$('check-device').disabled=false;}
 });
 const reference=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
 let sale=null,grant=null,digits='',busy=false,epoch=0,uncertain=false;
 const clearPin=()=>{digits='';$('pin').value='';update();};
 function update(){
  $('approve').disabled=busy||!grant||!$('consent').checked||digits.length<6||digits.length>8;
  $('refresh').disabled=busy;$('review').disabled=busy;
  $('next').disabled=busy||uncertain;
  $('consent').disabled=busy;$('pay').disabled=busy;$('reserve').disabled=busy;
  for(const k of $('keypad').querySelectorAll('button'))k.disabled=busy;
 }
 function digit(v){
  if(busy||!grant||$('actions').hidden)return;
  if(v==='clear')digits='';else if(v==='back')digits=digits.slice(0,-1);else if(digits.length<8)digits+=v;
  $('pin').value='•'.repeat(digits.length);update();
 }
 for(const v of ['1','2','3','4','5','6','7','8','9','clear','0','back']){
  const button=document.createElement('button');button.type='button';button.textContent=t[v]||v;
  button.addEventListener('click',()=>digit(v));$('keypad').append(button);
 }
 $('consent').addEventListener('change',update);
 for(const radio of [$('pay'),$('reserve')])radio.addEventListener('change',()=>{clearPin();$('consent').checked=false;update();});
 document.addEventListener('keydown',e=>{
  if($('actions').hidden||busy||!grant||e.ctrlKey||e.metaKey||e.altKey)return;
  if(/^\d$/.test(e.key)){e.preventDefault();digit(e.key);}
  if(e.key==='Backspace'){e.preventDefault();digit('back');}
  if(e.key==='Escape'){e.preventDefault();digit('clear');}
 });
 async function call(path,body={}){
  const r=await fetch('/local/'+path,{method:'POST',headers:{'Content-Type':'application/json','X-Pad-Session':nonce},cache:'no-store',credentials:'omit',body:JSON.stringify(body)});
  const data=await r.json();if(!r.ok)throw Object.assign(Error(),{code:data.code});return data;
 }
 function notice(code){$('notice').textContent=t[code==='reference'?'referenceError':code]||t.unknown;}
 function render(result){
  sale=result.sale;grant=result.grant||null;uncertain=Boolean(result.unresolved);
  $('reserve').closest('label').hidden=!result.reserveAvailable;
  clearSetup();$('lookup').hidden=true;$('terms').hidden=false;
  $('merchant').textContent=sale.merchant;
  const money=new Intl.NumberFormat(document.documentElement.lang,{style:'currency',currency:sale.currencyCode,currencyDisplay:'code'});
  $('amount').textContent=money.format(sale.amountMinor/100);
  $('card').textContent=sale.last4?'•••• '+sale.last4:'';
  $('status').textContent=sale.state==='partially_refunded'
    ? t.partially_refunded+' · '+money.format(sale.totalRefundMinor/100) : t[sale.state]||t.unknown;
  if(uncertain && sale.state==='confirm')$('status').textContent=t.unknown;
  $('actions').hidden=sale.state!=='confirm'||!grant||uncertain;
  $('consent').checked=false;$('pay').checked=true;clearPin();
 }
 async function refresh(id,path='review'){
  if(busy||!reference.test(id))return notice('reference');
  const n=++epoch;busy=true;update();clearPin();grant=null;$('notice').textContent=t.scanning;
  try{const r=await call(path,{id});if(n!==epoch)return;render(r);$('notice').textContent='';}
  catch(e){if(n!==epoch)return;notice(e.code);uncertain=Boolean(sale);$('actions').hidden=true;
   if(sale)$('status').textContent=t.unknown;}
  finally{if(n===epoch){busy=false;update();}}
 }
 $('lookup-form').addEventListener('submit',e=>{e.preventDefault();refresh($('reference').value.trim().toLowerCase());});
 $('refresh').addEventListener('click',()=>{if(sale)refresh(sale.id,'status');});
 $('approve').addEventListener('click',async()=>{
  if(busy||!grant||!$('consent').checked||!/^\d{6,8}$/.test(digits))return;
  const n=++epoch;busy=true;update();const body={id:sale.id,grant,confirmed:true,operation:$('reserve').checked?'reserve':'pay',pin:digits};
  grant=null;clearPin();$('consent').checked=false;$('actions').hidden=true;$('notice').textContent=t.scanning;uncertain=true;
  try{const result=await call('approve',body);if(n!==epoch)return;render(result);$('notice').textContent='';}
  catch(e){if(n!==epoch)return;notice(e.code);$('status').textContent=t.unknown;}
  finally{body.pin='';if(n===epoch){busy=false;update();}}
 });
 $('next').addEventListener('click',async()=>{
  if(busy||uncertain)return;busy=true;update();++epoch;clearPin();
  try{await call('reset');sale=null;grant=null;$('merchant').textContent='';$('amount').textContent='';$('card').textContent='';$('status').textContent='';$('reference').value='';$('notice').textContent='';$('terms').hidden=true;$('actions').hidden=true;$('lookup').hidden=false;$('reference').focus();}
  catch(e){notice(e.code);}finally{busy=false;update();}
 });
 // Reconnect signals and a short local poll reconcile only an authorized
 // reservation. A pending online payment is reviewed, never reapproved.
 const background=()=>{
  if(busy)return;
  void call('sync').catch(()=>{});
  if(sale&&(sale.state==='reserved'||(uncertain&&$('actions').hidden)))void refresh(sale.id,'status');
 };
 window.addEventListener('online',background);setInterval(background,10000);
 document.addEventListener('visibilitychange',()=>{if(document.hidden){clearPin();clearSetup();$('consent').checked=false;update();}});
 window.addEventListener('pagehide',()=>{++epoch;clearPin();clearSetup();grant=null;});
 update();
})();
