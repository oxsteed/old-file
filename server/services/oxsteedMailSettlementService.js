'use strict';
const crypto=require('node:crypto');
const pool=require('../db');
const {withTransaction}=require('../utils/transaction');
const {AppError}=require('../middleware/errorHandler');
const {requireCapability}=require('./oxsteedMailCapabilities');
const {resolveParticipant,assertParticipantActive,assertSurfaceAllowed}=require('./creditParticipantService');
const {resolveAccess}=require('./access/featureRegistry');
const {verifiedCountryOf}=require('./access/countryRules');
const credit=require('./oxsteedCreditService');
const {spendWithCreditInTransaction}=require('./creditSpendAdapter');
const fail=(reason,status=409)=>{throw new AppError('Mail settlement unavailable',status,'mail_settlement_'+reason);};
const check=(ok,reason,status)=>{if(!ok)fail(reason,status);};
const uuid=v=>{check(typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),'input',400);return v.toLowerCase();};
const amount=v=>{check(Number.isSafeInteger(v)&&v>=0&&v<=1000000000,'amount',400);return v;};
const sha=v=>crypto.createHash('sha256').update(v).digest();
const sameDigest=(a,b)=>a&&b&&Buffer.from(a).length===Buffer.from(b).length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b));
function providerConfig(code,env=process.env){
  if(typeof code!=='string'||!/^[A-Z][A-Z0-9_]{2,31}$/.test(code))return null;
  const prefix='OXSTEED_MAIL_CARRIER_'+code+'_',key=env[prefix+'PAYMENT_HMAC_SECRET'],raw=env[prefix+'PAYMENT_CHECKOUT_URL'];
  const custody=env[prefix+'HMAC_SECRET'];
  if(typeof key!=='string'||!/^[a-f0-9]{64,128}$/i.test(key)||key.length%2||key.toLowerCase()===String(custody||'').toLowerCase()||typeof raw!=='string'||raw.length>500)return null;
  let url;try{url=new URL(raw);}catch{return null;}
  // Fixed administrator-approved public HTTPS checkout; no provider URL
  // supplied by customer/response, no embedded credentials or redirects.
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||url.port||!/^([a-z0-9-]+\.)+[a-z]{2,}$/i.test(url.hostname)||/\.(local|internal|localhost|test)$/i.test(url.hostname))return null;
  return {key:Buffer.from(key,'hex'),url:url.toString(),digest:sha(url.toString())};
}
function providerKey(code,env=process.env){
  if(typeof code!=='string'||!/^[A-Z][A-Z0-9_]{2,31}$/.test(code))return null;
  const key=env['OXSTEED_MAIL_CARRIER_'+code+'_PAYMENT_HMAC_SECRET'],custody=env['OXSTEED_MAIL_CARRIER_'+code+'_HMAC_SECRET'];
  return typeof key==='string'&&/^[a-f0-9]{64,128}$/i.test(key)&&key.length%2===0&&key.toLowerCase()!==String(custody||'').toLowerCase()?Buffer.from(key,'hex'):null;
}
async function one(db,sql,args){const {rows}=await db.query(sql,args);return rows.length===1?rows[0]:null;}
async function operationsActor(db,actor){
  check(await one(db,"SELECT id FROM users u WHERE u.id=$1 AND u.deleted_at IS NULL AND u.is_active AND NOT coalesce(u.is_banned,false) AND (u.role='super_admin' OR (u.role='admin' AND EXISTS(SELECT 1 FROM admin_permission_grants g WHERE g.grantee_id=u.id AND g.permissions ? 'manage_operations' AND g.region_id IS NULL AND g.revoked_at IS NULL AND g.expires_at>now()))) FOR SHARE OF u",[actor]),'forbidden',403);
}
async function payee(db,businessId,owner){
  const b=await one(db,"SELECT b.id FROM businesses b JOIN users u ON u.id=b.user_id WHERE b.id=$1 AND u.id=$2 AND b.is_active AND b.deleted_at IS NULL AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false) FOR SHARE OF b,u",[businessId,owner]);check(b,'payee',403);
  const resolved=await resolveParticipant(db,{type:'logistics',subjectId:String(b.id)});
  check(resolved,'payee',403);assertParticipantActive(resolved);assertSurfaceAllowed(resolved.participant,'logistics');
  check(resolved.partner.settlement_currency_code==='USD'&&resolved.agreement?.allowed_order_types?.includes('logistics'),'payee',403);
  return resolved;
}
async function currentPolicy(db,carrierId){
  return one(db,"SELECT * FROM oxsteed_mail_settlement_policies WHERE carrier_id=$1 ORDER BY revision DESC LIMIT 1",[carrierId]);
}
async function activePolicy(db,carrier){
  const p=await currentPolicy(db,carrier.carrier_id||carrier.id);
  if(!p)return null; // legacy quote-only route with no settlement contract
  check(p.enabled,'policy_paused',503);
  if(p.mode==='credit')await payee(db,p.payee_business_id,carrier.carrier_user_id);
  else {const conf=providerConfig(carrier.code);check(conf&&sameDigest(conf.digest,p.endpoint_digest),'provider_config',503);}
  return p.id;
}
async function configure({actor,carrierId,revision,mode,enabled,payeeBusinessId,readinessRef,confirmed}){
  uuid(carrierId);check(Number.isSafeInteger(revision)&&revision>=0&&revision<2147483647&&typeof enabled==='boolean'&&confirmed===true&&typeof readinessRef==='string'&&/^[A-Z0-9][A-Z0-9._:-]{2,96}$/.test(readinessRef),'approval',400);
  return withTransaction(pool,async db=>{
    await operationsActor(db,actor);
    const carrier=await one(db,'SELECT id,code,carrier_user_id,status FROM oxsteed_mail_carriers WHERE id=$1 FOR UPDATE',[carrierId]);
    check(carrier&&carrier.carrier_user_id!==actor,'forbidden',403);
    const old=await currentPolicy(db,carrierId);check((old?.revision||0)===revision,'changed');
    let business=null,digest=null;
    if(!enabled){check(old,'policy');mode=old.mode;business=old.payee_business_id;digest=old.endpoint_digest;}
    else{
      check(['credit','external_signed'].includes(mode),'mode',400);
      if(mode==='credit'){check(Number.isSafeInteger(payeeBusinessId)&&payeeBusinessId>0&&payeeBusinessId<=2147483647,'payee',400);await payee(db,payeeBusinessId,carrier.carrier_user_id);business=payeeBusinessId;}
      else{check(payeeBusinessId==null,'mode',400);const conf=providerConfig(carrier.code);check(conf,'provider_config',503);digest=conf.digest;}
    }
    const row=await one(db,'INSERT INTO oxsteed_mail_settlement_policies(carrier_id,revision,mode,enabled,payee_business_id,endpoint_digest,readiness_ref,approved_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,revision,mode,enabled',[carrierId,revision+1,mode,enabled,business,digest,readinessRef,actor]);return row;
  },'mail_settlement_policy');
}
async function adminPolicies(actor){
  await operationsActor(pool,actor);
  const {rows}=await pool.query("SELECT c.id,c.code,c.name,c.carrier_user_id,c.status AS carrier_status,p.id AS policy_id,p.revision,p.mode,p.enabled,p.payee_business_id,p.endpoint_digest,p.readiness_ref FROM oxsteed_mail_carriers c LEFT JOIN LATERAL (SELECT * FROM oxsteed_mail_settlement_policies WHERE carrier_id=c.id ORDER BY revision DESC LIMIT 1) p ON true ORDER BY c.created_at DESC LIMIT 100");
  const carriers=[];
  for(const r of rows){const conf=providerConfig(r.code);let creditReady=false;
    if(r.payee_business_id){try{await payee(pool,r.payee_business_id,r.carrier_user_id);creditReady=true;}catch(e){if(!e.status&&!e.statusCode)throw e;}}
    carriers.push({id:r.id,name:r.name,code:r.code,carrierStatus:r.carrier_status,revision:r.revision||0,mode:r.mode,enabled:r.enabled===true,payeeBusinessId:r.payee_business_id,readinessRef:r.readiness_ref,
      providerConfigured:!!conf,providerMatchesApproval:!!conf&&sameDigest(conf.digest,r.endpoint_digest),creditReady});
  }
  return {carriers};
}
async function manifest(db,id,actor,lock=false,admin=false){
  const m=await one(db,"SELECT m.*,c.id AS carrier_id,c.code,c.carrier_user_id,c.status AS carrier_status,r.status AS route_status,r.approved_at AS route_approved_at FROM oxsteed_mail_forward_manifests m JOIN oxsteed_mail_forward_routes r ON r.id=m.route_id JOIN oxsteed_mail_carriers c ON c.id=r.carrier_id WHERE m.id=$1"+(lock?' FOR UPDATE OF m FOR SHARE OF r,c':''),[uuid(id)]);
  check(m&&(admin||actor===m.customer_id||actor===m.carrier_user_id),'not_found',404);return m;
}
async function payment(db,id,lock=false){return one(db,'SELECT * FROM oxsteed_mail_forward_payments WHERE manifest_id=$1'+(lock?' FOR UPDATE':''),[id]);}
async function purchaseProof(db,p){
  const row=await one(db,"SELECT t.id,t.amount_cents::text AS total,t.debit_account_id,t.credit_account_id,t.partner_id FROM oxsteed_credit_transactions t JOIN oxsteed_credit_accounts a ON a.id=t.debit_account_id AND a.account_type='customer_wallet' AND a.customer_id=$2 AND a.currency_code='USD' JOIN oxsteed_mail_settlement_policies s ON s.id=$5 JOIN credit_participants cp ON cp.partner_id=t.partner_id AND cp.participant_type='logistics' AND cp.business_id=s.payee_business_id JOIN oxsteed_credit_accounts b ON b.id=t.credit_account_id AND b.account_type='partner_payable' AND b.partner_id=t.partner_id AND b.currency_code='USD' WHERE t.id=$1 AND t.status='posted' AND t.transaction_type='purchase' AND t.reference_type='mail_forward_charge' AND t.reference_id=$3 AND t.currency_code='USD' AND t.amount_cents=$4 AND EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=t.id AND e.account_id=t.debit_account_id AND e.entry_side='debit' AND e.amount_cents=t.amount_cents) AND EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=t.id AND e.account_id=t.credit_account_id AND e.entry_side='credit' AND e.amount_cents=t.amount_cents) FOR UPDATE OF t",[p.purchase_id,p.payer_user_id,p.manifest_id,p.amount_minor,p.policy_id]);
  if(!row)return null;
  const refunds=await one(db,"SELECT coalesce(sum(amount_cents),0)::text AS total,(array_agg(id ORDER BY created_at DESC,id DESC))[1] AS last_id FROM oxsteed_credit_transactions WHERE transaction_type='refund' AND status='posted' AND currency_code='USD' AND reference_type='oxsteed_credit_purchase' AND reference_id=$1 AND debit_account_id=$2 AND credit_account_id=$3 AND partner_id IS NOT DISTINCT FROM $4 AND EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=oxsteed_credit_transactions.id AND e.account_id=oxsteed_credit_transactions.debit_account_id AND e.entry_side='debit' AND e.amount_cents=oxsteed_credit_transactions.amount_cents) AND EXISTS(SELECT 1 FROM oxsteed_credit_transaction_entries e WHERE e.transaction_id=oxsteed_credit_transactions.id AND e.account_id=oxsteed_credit_transactions.credit_account_id AND e.entry_side='credit' AND e.amount_cents=oxsteed_credit_transactions.amount_cents)",[row.id,row.credit_account_id,row.debit_account_id,row.partner_id]);
  return {...row,refunded:refunds.total,lastRefund:refunds.last_id};
}
async function externalProof(db,p){
  return one(db,"SELECT id FROM oxsteed_mail_payment_events WHERE payment_id=$1 AND carrier_id=$2 AND kind='collected' AND currency_code='USD' AND amount_minor=$3 AND occurred_at=$4 AND NOT EXISTS(SELECT 1 FROM oxsteed_mail_payment_events x WHERE x.payment_id=$1 AND x.kind IN ('refunded','cancelled'))",[p.id,p.carrier_id,p.amount_minor,p.collected_at]);
}
async function stateView(db,m,p,actor){
  if(!m.settlement_policy_id)return {mode:'quote_only',state:'quote_only',amountMinor:Number(m.total_minor),currency:'USD',canCancel:actor===m.customer_id&&['quoted','accepted'].includes(m.status),canPay:false};
  const s=await one(db,'SELECT mode FROM oxsteed_mail_settlement_policies WHERE id=$1',[m.settlement_policy_id]);
  let state=p?.state||'unpaid';if(state==='pending'&&new Date(p.expires_at)<=new Date())state='review';if(state==='credit_paid'){const proof=await purchaseProof(db,p);if(!proof||proof.refunded!=='0')state='review';}
  if(state==='external_paid'&&(!p.provider_reference_hash||!p.collected_at||p.cancelled_requested_at||!await externalProof(db,p)))state='review';
  return {mode:s?.mode||'quote_only',state,amountMinor:Number(m.total_minor),currency:'USD',
    ...(p?{id:p.id,expiresAt:p.expires_at,collectedAt:p.collected_at,refundedAt:p.refunded_at}:{}),
    ...(actor===m.customer_id&&p?.purchase_id?{purchaseId:p.purchase_id,refundId:p.refund_id}:{}),
    canPay:actor===m.customer_id&&['accepted','carrier_received'].includes(m.status)&&(!p||p.state==='pending')&&state!=='review',
    canCancel:actor===m.customer_id&&['quoted','accepted'].includes(m.status)};
}
async function details({userId,id,admin=false}){
  return withTransaction(pool,async db=>{if(admin)await operationsActor(db,userId);const m=await manifest(db,id,userId,false,admin);
    const p=await payment(db,m.id);const view=await stateView(db,m,p,userId);
    if(admin&&p){const {rows}=await db.query('SELECT event_key,kind,amount_minor::text,currency_code,occurred_at,recorded_at FROM oxsteed_mail_payment_events WHERE payment_id=$1 ORDER BY recorded_at,id LIMIT 100',[p.id]);return {...view,purchaseId:p.purchase_id||null,refundId:p.refund_id||null,events:rows};}
    return view;
  },'mail_settlement_read');
}
async function assertFunded(db,m){
  if(!m.settlement_policy_id)return; // preserve legacy quote-only contracts
  const p=await payment(db,m.id,true);check(p&&p.policy_id===m.settlement_policy_id&&p.payer_user_id===m.customer_id&&Number(p.amount_minor)===Number(m.total_minor),'unpaid');
  if(p.state==='free'){check(Number(p.amount_minor)===0,'unpaid');return;}
  if(p.state==='credit_paid'){const proof=await purchaseProof(db,p);check(proof&&proof.refunded==='0','unpaid');return;}
  check(p.state==='external_paid'&&p.provider_reference_hash&&p.collected_at&&!p.cancelled_requested_at,'unpaid');
  check(await externalProof(db,p),'unpaid');
}
function checkout(conf,p){
  const expiry=new Date(p.expires_at).toISOString(),v=JSON.stringify([p.id,Number(p.amount_minor),'USD',expiry]);
  const token=crypto.createHmac('sha256',conf.key).update('mail-forward-checkout-v1\n'+v).digest('hex');
  const out=new URL(conf.url);out.searchParams.set('intent',p.id);out.searchParams.set('amountMinor',String(p.amount_minor));out.searchParams.set('currency','USD');out.searchParams.set('expiresAt',expiry);out.searchParams.set('signature',token);return out.toString();
}
async function pay({userId,id,totalMinor,currency,confirmed}){
  check(confirmed===true&&currency==='USD','terms',400);amount(totalMinor);
  return withTransaction(pool,async db=>{
    await requireCapability(db,'international');const m=await manifest(db,id,userId,true);check(m.customer_id===userId&&m.settlement_policy_id&&m.carrier_user_id!==userId,'forbidden',403);
    check(Number(m.total_minor)===totalMinor,'changed');
    let p=await payment(db,m.id,true);
    if(p&&p.state!=='pending')return stateView(db,m,p,userId);
    check(['accepted','carrier_received'].includes(m.status)&&m.route_status==='active'&&m.carrier_status==='active'&&m.route_approved_at,'stage');
    const box=await one(db,"SELECT b.id FROM oxsteed_mail_boxes b JOIN oxsteed_mail_forward_assignments a ON a.box_id=b.id WHERE b.id=$1 AND b.user_id=$2 AND b.revision=$3 AND b.station_id=$4 AND a.revision=$5 AND a.route_id=$6 AND a.box_revision=b.revision FOR SHARE OF b,a",[m.box_id,userId,m.box_revision,m.dest_station_id,m.assignment_revision,m.route_id]);
    check(box,'changed');
    const policy=await currentPolicy(db,m.carrier_id);
    check(policy&&policy.enabled&&policy.id===m.settlement_policy_id,'policy_changed');
    const u=await one(db,"SELECT country,country_confirmed,didit_status,didit_document_country FROM users WHERE id=$1 AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) AND NOT coalesce(is_restricted,false) FOR SHARE",[userId]);check(u,'forbidden',403);
    if(totalMinor===0){
      check(!p,'stage');
      p=await one(db,"INSERT INTO oxsteed_mail_forward_payments(manifest_id,policy_id,carrier_id,payer_user_id,amount_minor,state) VALUES($1,$2,$3,$4,0,'free') RETURNING *",[m.id,policy.id,m.carrier_id,userId]);return stateView(db,m,p,userId);
    }
    if(policy.mode==='credit'){
      check(!p,'stage');await payee(db,policy.payee_business_id,m.carrier_user_id);
      const {country}=verifiedCountryOf({diditStatus:u.didit_status,documentCountry:u.didit_document_country,profileCountry:u.country,profileCountryConfirmed:u.country_confirmed});
      check((await resolveAccess('creditWallet',{id:userId})).allowed&&country,'wallet',403);
      const result=await spendWithCreditInTransaction(db,{participantRef:{type:'logistics',subjectId:String(policy.payee_business_id)},customerId:userId,actorUserId:userId,amountCents:totalMinor,currency:'USD',surface:'logistics',mode:'debit',orderType:'logistics',country,referenceType:'mail_forward_charge',referenceId:m.id,idempotencyKey:'mail-forward-charge:'+m.id});
      const tx=result.purchase?.transaction;check(tx?.id&&tx.status==='posted'&&tx.transactionType==='purchase'&&tx.currencyCode==='USD'&&tx.amountCents===totalMinor,'journal');
      p=await one(db,"INSERT INTO oxsteed_mail_forward_payments(manifest_id,policy_id,carrier_id,payer_user_id,amount_minor,state,purchase_id,collected_at) VALUES($1,$2,$3,$4,$5,'credit_paid',$6,clock_timestamp()) RETURNING *",[m.id,policy.id,m.carrier_id,userId,totalMinor,tx.id]);
      const proved=await purchaseProof(db,p);check(proved&&proved.refunded==='0','journal');return stateView(db,m,p,userId);
    }
    const conf=providerConfig(m.code);check(conf&&sameDigest(conf.digest,policy.endpoint_digest),'provider_config',503);
    if(!p)p=await one(db,"INSERT INTO oxsteed_mail_forward_payments(manifest_id,policy_id,carrier_id,payer_user_id,amount_minor,state) VALUES($1,$2,$3,$4,$5,'pending') RETURNING *",[m.id,policy.id,m.carrier_id,userId,totalMinor]);
    check(p.state==='pending'&&!p.cancelled_requested_at&&new Date(p.expires_at)>new Date(),'intent_expired');
    return {...await stateView(db,m,p,userId),checkoutUrl:checkout(conf,p)};
  },'mail_settlement_pay');
}
function eventPayload(body){
  check(body&&Object.keys(body).sort().join(',')==='amountMinor,currency,eventId,intentId,kind,occurredAt,providerReference','event',400);
  uuid(body.eventId);uuid(body.intentId);check(['collected','refunded','cancelled'].includes(body.kind)&&typeof body.currency==='string'&&/^[A-Z]{3}$/.test(body.currency),'event',400);
  amount(body.amountMinor);check(typeof body.providerReference==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{7,127}$/.test(body.providerReference),'event',400);
  check(typeof body.occurredAt==='string'&&Number.isFinite(Date.parse(body.occurredAt))&&new Date(body.occurredAt).toISOString()===body.occurredAt,'event',400);
  return JSON.stringify([body.eventId,body.intentId,body.kind,body.amountMinor,body.currency,body.providerReference,body.occurredAt]);
}
function verifyPaymentEvent(code,body,timestamp,signature,now=Date.now(),env=process.env){
  const key=providerKey(code,env);check(key&&typeof timestamp==='string'&&/^\d{10}$/.test(timestamp)&&Math.abs(now-Number(timestamp)*1000)<=300000&&typeof signature==='string'&&/^sha256=[a-f0-9]{64}$/.test(signature),'signature',401);
  const payload=eventPayload(body),expected=crypto.createHmac('sha256',key).update('mail-forward-payment-v1\n'+code+'\n'+timestamp+'\n'+payload).digest();
  check(crypto.timingSafeEqual(expected,Buffer.from(signature.slice(7),'hex'))&&Date.parse(body.occurredAt)<=now+300000,'signature',401);
  return payload;
}
async function ingest({code,body,timestamp,signature}){
  const payload=verifyPaymentEvent(code,body,timestamp,signature);
  return withTransaction(pool,async db=>{
    // Existing obligations may reconcile even if new international work
    // is paused; the dedicated payment-v1 signature is never custody proof.
    const ref=await one(db,"SELECT p.manifest_id,p.payer_user_id FROM oxsteed_mail_forward_payments p JOIN oxsteed_mail_carriers c ON c.id=p.carrier_id WHERE p.id=$1 AND c.code=$2",[body.intentId,code]);check(ref,'not_found',404);
    const m=await manifest(db,ref.manifest_id,ref.payer_user_id,true);
    const p=await payment(db,m.id,true);check(p&&p.id===body.intentId&&p.policy_id===m.settlement_policy_id,'event');
    const policy=await one(db,"SELECT mode FROM oxsteed_mail_settlement_policies WHERE id=$1",[p.policy_id]);check(policy?.mode==='external_signed','event');
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['mail-payment-event:'+p.carrier_id+':'+body.eventId]);
    const previous=await one(db,'SELECT payment_id,event_digest FROM oxsteed_mail_payment_events WHERE carrier_id=$1 AND event_key=$2',[p.carrier_id,body.eventId]);
    const digest=sha(payload);if(previous){check(previous.payment_id===p.id&&sameDigest(previous.event_digest,digest),'event_conflict');return {accepted:true,replayed:true};}
    check(Date.parse(body.occurredAt)>=new Date(p.created_at).getTime(),'event_order');
    const refHash=sha(p.carrier_id+':'+body.providerReference);
    check(!p.provider_reference_hash||sameDigest(p.provider_reference_hash,refHash),'reference_conflict');
    // Reference cannot be attached to a second manifest.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['mail-payment-ref:'+refHash.toString('hex')]);
    check(!await one(db,'SELECT id FROM oxsteed_mail_forward_payments WHERE carrier_id=$1 AND provider_reference_hash=$2 AND id<>$3',[p.carrier_id,refHash,p.id]),'reference_conflict');
    const exact=body.currency==='USD'&&body.amountMinor===Number(p.amount_minor);
    let next='review',collected=p.collected_at,refunded=p.refunded_at;
    if(body.kind==='collected'){
      check(!p.collected_at&&['pending','refund_requested','review','provider_cancelled'].includes(p.state),'event_order');
      collected=body.occurredAt;
      if(exact&&p.state!=='provider_cancelled'&&Date.parse(body.occurredAt)<=new Date(p.expires_at)&&!p.cancelled_requested_at&&m.status!=='cancelled')next='external_paid';
      else if(exact&&p.cancelled_requested_at)next='refund_requested';
    }else if(body.kind==='refunded'){
      check(p.collected_at&&Date.parse(body.occurredAt)>=new Date(p.collected_at)&&p.state!=='external_refunded','event_order');
      const prior=await one(db,"SELECT amount_minor,currency_code FROM oxsteed_mail_payment_events WHERE payment_id=$1 AND kind='collected'",[p.id]);
      const partial=await one(db,"SELECT id FROM oxsteed_mail_payment_events WHERE payment_id=$1 AND kind='refunded' LIMIT 1",[p.id]);
      if(exact&&prior?.currency_code==='USD'&&Number(prior.amount_minor)===Number(p.amount_minor)&&!partial){next='external_refunded';refunded=body.occurredAt;}
    }else{
      check(!p.collected_at&&p.state!=='provider_cancelled','event_order');
      if(exact)next='provider_cancelled';
    }
    await db.query('INSERT INTO oxsteed_mail_payment_events(carrier_id,payment_id,event_key,event_digest,kind,amount_minor,currency_code,occurred_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[p.carrier_id,p.id,body.eventId,digest,body.kind,body.amountMinor,body.currency,body.occurredAt]);
    await db.query('UPDATE oxsteed_mail_forward_payments SET state=$2,provider_reference_hash=$3,collected_at=$4,refunded_at=$5,updated_at=clock_timestamp() WHERE id=$1',[p.id,next,refHash,collected,refunded]);
    if(p.cancelled_requested_at&&['provider_cancelled','external_refunded'].includes(next)&&m.status==='accepted')await db.query("UPDATE oxsteed_mail_forward_manifests SET status='cancelled' WHERE id=$1",[m.id]);
    return {accepted:true,replayed:false,state:next};
  },'mail_settlement_provider_event');
}
async function cancel({userId,id,confirmed}){
  check(confirmed===true,'terms',400);
  return withTransaction(pool,async db=>{
    const m=await manifest(db,id,userId,true);check(m.customer_id===userId,'forbidden',403);
    const p=await payment(db,m.id,true);if(m.status==='cancelled')return {manifestStatus:m.status,payment:await stateView(db,m,p,userId)};
    check(['quoted','accepted'].includes(m.status),'custody_started');
    if(!p||p.state==='free'||['credit_refunded','external_refunded','provider_cancelled'].includes(p.state)){
      await db.query("UPDATE oxsteed_mail_forward_manifests SET status='cancelled' WHERE id=$1",[m.id]);
      return {manifestStatus:'cancelled',payment:await stateView(db,{...m,status:'cancelled'},p,userId)};
    }
    if(p.purchase_id){
      const proof=await purchaseProof(db,p);check(proof,'journal');
      const remaining=BigInt(proof.total)-BigInt(proof.refunded);check(remaining>=0n,'journal');
      let refundId=proof.lastRefund;
      if(remaining>0n){const out=await credit.refundCreditInTransaction(db,{purchaseTransactionId:proof.id,amountCents:Number(remaining),idempotencyKey:'mail-forward-refund:'+m.id,actorUserId:null,actorType:'system',reason:'Customer cancelled unreceived forwarding parcel',metadata:{mailForwardManifestId:m.id,customerConfirmedCancellation:true}});refundId=out.transaction?.id;check(refundId&&out.transaction?.status==='posted','journal');}
      const confirmedProof=await purchaseProof(db,p);check(confirmedProof&&confirmedProof.refunded===proof.total&&refundId,'journal');
      const saved=await one(db,"UPDATE oxsteed_mail_forward_payments SET state='credit_refunded',refund_id=$2,refunded_at=clock_timestamp(),cancelled_requested_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1 RETURNING *",[p.id,refundId]);
      await db.query("UPDATE oxsteed_mail_forward_manifests SET status='cancelled' WHERE id=$1",[m.id]);
      return {manifestStatus:'cancelled',payment:await stateView(db,{...m,status:'cancelled'},saved,userId)};
    }
    const saved=await one(db,"UPDATE oxsteed_mail_forward_payments SET state='refund_requested',cancelled_requested_at=coalesce(cancelled_requested_at,clock_timestamp()),updated_at=clock_timestamp() WHERE id=$1 RETURNING *",[p.id]);
    return {manifestStatus:m.status,payment:await stateView(db,m,saved,userId)};
  },'mail_settlement_cancel');
}
module.exports={providerConfig,verifyPaymentEvent,eventPayload,configure,adminPolicies,activePolicy,details,pay,cancel,ingest,assertFunded};
