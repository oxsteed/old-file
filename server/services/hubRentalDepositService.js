'use strict';
const pool=require('../db'),{withTransaction}=require('../utils/transaction');
const {AppError}=require('../middleware/errorHandler');
const credit=require('./oxsteedCreditService');
const {reserveFunds,releaseReservation}=require('./oxsteedCreditReservationService');
const {resolveParticipant,assertParticipantActive,assertSurfaceAllowed}=require('./creditParticipantService');
const {assertHubOperationsEnabled}=require('./hubOperationsGate');
const {resolveAccess}=require('./access/featureRegistry');
const {assertCustomerDiditForCreditSpend}=require('./creditCustomerDiditGate');
const {queueDepositNotice,noticeOpportunity,noticeReadStatus}=require('./hubRentalDepositNotifications');
const {insertComplianceAudit}=require('./creditCompliance/audit');
const TYPE='hub_rental_deposit', REF='hub_rental_deposit_deduction';
const uuid=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
const check=(ok,code='state',status=409)=>{if(!ok)throw new AppError('Hub rental deposit request unavailable',status,'hub_deposit_'+code);};
const one=async(db,q,a,code='scope')=>{const {rows}=await db.query(q,a);check(rows.length===1,code,404);return rows[0];};
const integer=(x,allowZero=false)=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,9})$/.test(x)&&Number.isSafeInteger(+x)&&+x>=+!allowZero&&+x<=2147483647,'amount',400);return +x;};
const confirmed=x=>check(x===true,'confirmation',400);
function gate(){assertHubOperationsEnabled();check(process.env.OXSTEED_HUB_RENTAL_DEPOSITS_ENABLED==='true','pending',503);}
async function active(db,userId,haiti=false){check(uuid(userId),'scope',403);return one(db,"SELECT id FROM users WHERE id=$1 AND ($2::boolean=false OR country='HT') AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false)",[userId,haiti]);}
async function superAdmin(db,userId,r=null){
 check(uuid(userId),'scope',403);
 await one(db,"SELECT id FROM users WHERE id=$1 AND role='super_admin' AND is_active AND deleted_at IS NULL AND NOT coalesce(is_banned,false) FOR SHARE",[userId]);
 if(r){check(userId!==r.actor_id&&userId!==r.operator_user_id&&userId!==r.claimed_by&&userId!==r.merchant_user_id,'independent',403);
 check(!(await db.query('SELECT 1 FROM wms_assignments WHERE custody_id=$1 AND user_id=$2',[r.custody_id,userId])).rowCount,'independent',403);}
}
async function reservation(db,id,lock=false){
 check(uuid(id),'input',400);
 return one(db,`SELECT r.*, b.user_id merchant_user_id,t.operator_business_id,op.user_id operator_user_id,
 s.enabled AND s.approved_at IS NOT NULL site_ready,p.deposit_minor::text,
 d.state deposit_state,d.partner_id deposit_partner_id,d.agreement_id deposit_agreement_id,d.participant_id deposit_participant_id,d.credit_reservation_id,d.claim_minor::text,d.reason_code,d.evidence_sha256,d.claimed_by,d.claimed_at,d.disputed_at,d.approved_minor::text,d.reviewed_evidence_sha256,d.reviewed_by,d.settled_by,d.deduction_transaction_id
 FROM wms_capacity_reservations r JOIN wms_custodies c ON c.id=r.custody_id
 JOIN wms_clients cl ON cl.id=c.client_id JOIN businesses b ON b.id=cl.business_id
 JOIN wms_tenants t ON t.id=r.tenant_id JOIN businesses op ON op.id=t.operator_business_id
 JOIN hub_ops_sites s ON s.custody_id=r.custody_id
 LEFT JOIN hub_rental_deposit_policies p ON p.rate_draft_id=r.rate_draft_id AND p.custody_id=r.custody_id AND p.resource_id=r.resource_id
 LEFT JOIN hub_rental_deposits d ON d.reservation_id=r.id
 WHERE r.id=$1 AND r.currency='HTG'${lock?' FOR UPDATE OF r':''}`,[id]);
}
async function operator(db,r,userId){
 return (await db.query("SELECT 1 FROM wms_capacity_operator_grants g JOIN users u ON u.id=g.user_id WHERE g.custody_id=$1 AND g.user_id=$2 AND g.can_release AND u.country='HT' AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)",[r.custody_id,userId])).rowCount===1;
}
const terminal=r=>['released','cancelled','expired'].includes(r.status);
const buyer=(r,userId)=>r.actor_id===userId; // deposit liability belongs to original payer, even after business transfer
function view(r,userId,op=false){
 const mine=buyer(r,userId),state=r.deposit_state||(r.deposit_minor?'unfunded':'not_required');
 return {reservationId:r.id,custodyId:r.custody_id,rentalStatus:r.status,depositMinor:r.deposit_minor||'0',currency:'HTG',state,
 claimMinor:r.claim_minor??null,approvedMinor:r.approved_minor??null,reasonCode:r.reason_code??null,evidenceSha256:r.evidence_sha256??null,claimedAt:r.claimed_at??null,disputedAt:r.disputed_at??null,
 canAuthorize:mine&&r.merchant_user_id===userId&&state==='unfunded'&&r.status==='held'&&r.site_ready&&new Date(r.expires_at)>new Date()&&process.env.OXSTEED_HUB_RENTAL_DEPOSITS_ENABLED==='true',
 canClaim:op&&userId!==r.actor_id&&state==='held'&&r.status==='occupied',
 canDispute:mine&&state==='claimed',canRefund:mine&&terminal(r)&&(state==='held'||(state==='approved'&&r.approved_minor==='0'))};
}
async function getReservation({userId,reservationId}){
 await active(pool,userId);const r=await reservation(pool,reservationId),op=await operator(pool,r,userId);
 check(buyer(r,userId)||op,'scope',404);return view(r,userId,op);
}
async function listMine({userId}){await active(pool,userId);const {rows}=await pool.query("SELECT reservation_id FROM hub_rental_deposits WHERE payer_user_id=$1 ORDER BY updated_at DESC,reservation_id LIMIT 100",[userId]);const result=[];for(const x of rows){const r=await reservation(pool,x.reservation_id);if(buyer(r,userId))result.push(view(r,userId));}return result;}
async function getTerms({userId,custodyId,resourceId,rateDraftId}){
 assertHubOperationsEnabled();await active(pool,userId,true);check([custodyId,resourceId,rateDraftId].every(uuid),'input',400);
 const r=await one(pool,`SELECT p.deposit_minor::text FROM wms_approved_capacity_rates t JOIN wms_custodies c ON c.id=t.custody_id AND c.active
 JOIN wms_clients cl ON cl.id=c.client_id AND cl.active JOIN businesses b ON b.id=cl.business_id AND b.user_id=$4 AND b.is_active AND b.deleted_at IS NULL
 JOIN hub_ops_sites s ON s.custody_id=c.id AND s.enabled AND s.approved_at IS NOT NULL
 LEFT JOIN hub_rental_deposit_policies p ON p.rate_draft_id=t.draft_id AND p.custody_id=t.custody_id AND p.resource_id=t.resource_id
 WHERE t.custody_id=$1 AND t.resource_id=$2 AND t.draft_id=$3 AND t.currency='HTG'`,[custodyId,resourceId,rateDraftId,userId]);
 check(!r.deposit_minor||process.env.OXSTEED_HUB_RENTAL_DEPOSITS_ENABLED==='true','pending',503);return {depositMinor:r.deposit_minor||'0',currency:'HTG',required:!!r.deposit_minor};
}
async function listPolicies({userId}){await superAdmin(pool,userId);const {rows}=await pool.query(`SELECT t.custody_id AS "custodyId",t.resource_id AS "resourceId",t.draft_id AS "rateDraftId",r.kind,p.deposit_minor::text AS "depositMinor",
 (p.deposit_minor IS NULL AND NOT EXISTS(SELECT 1 FROM wms_capacity_reservations x WHERE x.custody_id=t.custody_id AND x.resource_id=t.resource_id AND x.rate_draft_id=t.draft_id)) AS configurable
 FROM wms_approved_capacity_rates t JOIN wms_capacity_resources r ON r.id=t.resource_id JOIN hub_ops_sites s ON s.custody_id=t.custody_id AND s.enabled
 LEFT JOIN hub_rental_deposit_policies p ON p.rate_draft_id=t.draft_id AND p.custody_id=t.custody_id AND p.resource_id=t.resource_id
 WHERE t.currency='HTG' ORDER BY t.valid_from DESC,t.draft_id LIMIT 100`);return rows;}
async function configure({userId,custodyId,resourceId,rateDraftId,depositMinor,confirmed:accept}){
 gate();confirmed(accept);check([custodyId,resourceId,rateDraftId].every(uuid),'input',400);const amount=integer(depositMinor);credit.parseAmountCents(amount,'depositMinor','HTG');
 return withTransaction(pool,async db=>{await superAdmin(db,userId);const row=await one(db,'SELECT draft_id FROM wms_capacity_rate_terms WHERE draft_id=$1 AND custody_id=$2 AND resource_id=$3 FOR UPDATE',[rateDraftId,custodyId,resourceId]);
 const old=(await db.query('SELECT * FROM hub_rental_deposit_policies WHERE rate_draft_id=$1 AND custody_id=$2 AND resource_id=$3',[rateDraftId,custodyId,resourceId])).rows[0];
 if(old){check(String(old.deposit_minor)===depositMinor,'conflict');return {depositMinor,currency:'HTG',replayed:true};}
 check(!(await db.query('SELECT 1 FROM wms_capacity_reservations WHERE rate_draft_id=$1 AND custody_id=$2 AND resource_id=$3',[rateDraftId,custodyId,resourceId])).rowCount,'retroactive');
 await db.query('INSERT INTO hub_rental_deposit_policies(rate_draft_id,custody_id,resource_id,deposit_minor,approved_by) VALUES($1,$2,$3,$4,$5)',[row.draft_id,custodyId,resourceId,amount,userId]);return {depositMinor,currency:'HTG'};},'hub_deposit_policy');
}
async function participant(db,r,amount,{deduction=false}={}){
 const resolved=await resolveParticipant(db,{type:'rental_seller',subjectId:String(r.operator_business_id)});check(resolved,'participant',403);assertParticipantActive(resolved);assertSurfaceAllowed(resolved.participant,'rentals');
 await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`oxsteed-credit:${r.actor_id}:${resolved.partner.id}`]);
 if(deduction){
  check(String(resolved.partner.id)===String(r.deposit_partner_id)&&resolved.participant.id===r.deposit_participant_id,'partner_changed');
  return {partnerId:r.deposit_partner_id,participantId:r.deposit_participant_id,agreementId:r.deposit_agreement_id};
 }
 const agreement=await credit.findSpendAgreement(db,{customerId:r.actor_id,partnerId:resolved.partner.id,participantId:resolved.participant.id,surface:'rentals',orderType:'rentals',country:'HT',amountCents:amount});
 check(agreement.settlement_currency_code==='HTG','currency');
 return {partnerId:resolved.partner.id,participantId:resolved.participant.id,agreementId:agreement.id};
}
async function authorize({userId,reservationId,acceptedMinor,currency,confirmed:accept}){
 gate();confirmed(accept);const amount=integer(acceptedMinor);credit.parseAmountCents(amount,'acceptedMinor','HTG');check(currency==='HTG','currency',400);await active(pool,userId,true);
 return withTransaction(pool,async db=>{
  const seed=await reservation(db,reservationId);check(buyer(seed,userId),'scope',403);
  check((await one(db,"SELECT hub_ops_lock_site($1,$2,'merchant') ok",[seed.custody_id,userId])).ok,'scope',403);
  const r=await reservation(db,reservationId,true);check(buyer(r,userId)&&r.merchant_user_id===userId,'scope',403);
  check(r.deposit_minor===acceptedMinor,'terms');
  if(r.deposit_state){check(r.deposit_state==='held','state');return {...view(r,userId),replayed:true};}
  check(r.site_ready&&r.status==='held'&&new Date(r.expires_at)>new Date(),'state');
  check((await resolveAccess('creditWallet',{id:userId})).allowed,'credit_access',403);
  await credit.assertCreditRailEnabled(db);await assertCustomerDiditForCreditSpend(db,{customerId:userId,amountCents:amount});
  const p=await participant(db,r,amount);await credit.assertCustomerSpendCapacity(db,{customerId:userId,amountCents:amount,currencyCode:'HTG'});
  const a=await credit.ensureAccount(db,{accountType:'customer_wallet',customerId:userId,currencyCode:'HTG'});check(a.status==='active','wallet');
  const rr=await reserveFunds(db,{accountId:a.id,reservationType:TYPE,referenceType:TYPE,referenceId:`${r.id}:${p.partnerId}:${p.agreementId}`,amountCents:amount});check(!rr.replayed,'inconsistent');
  await db.query("INSERT INTO hub_rental_deposits(reservation_id,custody_id,payer_user_id,operator_business_id,partner_id,agreement_id,participant_id,rate_draft_id,resource_id,amount_minor,credit_reservation_id,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'held')",[r.id,r.custody_id,userId,r.operator_business_id,p.partnerId,p.agreementId,p.participantId,r.rate_draft_id,r.resource_id,amount,rr.reservation.id]);
  return view(await reservation(db,r.id),userId);
 },'hub_deposit_authorize');
}
async function claim({userId,reservationId,claimMinor,reasonCode,evidenceSha256,confirmed:accept}){
 confirmed(accept);const amount=integer(claimMinor);check(['damage','missing_equipment','other'].includes(reasonCode)&&typeof evidenceSha256==='string'&&/^[a-f0-9]{64}$/.test(evidenceSha256),'evidence',400);
 await active(pool,userId);
 return withTransaction(pool,async db=>{
  const r=await reservation(db,reservationId,true);check(userId!==r.actor_id&&await operator(db,r,userId),'scope',403);
  if(r.deposit_state==='claimed'||r.deposit_state==='disputed'){check(r.claimed_by===userId&&r.claim_minor===claimMinor&&r.reason_code===reasonCode&&r.evidence_sha256===evidenceSha256,'conflict');return {...view(r,userId,true),replayed:true};}
  check(r.deposit_state==='held'&&r.status==='occupied'&&amount<=Number(r.deposit_minor),'state');
  await db.query("UPDATE hub_rental_deposits SET state='claimed',claim_minor=$2,reason_code=$3,evidence_sha256=$4,claimed_by=$5,claimed_at=NOW(),updated_at=NOW() WHERE reservation_id=$1",[r.id,amount,reasonCode,evidenceSha256,userId]);
  await queueDepositNotice(db,r.id,'claimed');
  return view(await reservation(db,r.id),userId,true);
 },'hub_deposit_claim');
}
async function dispute({userId,reservationId,confirmed:accept}){
 confirmed(accept);await active(pool,userId);
 return withTransaction(pool,async db=>{
  const r=await reservation(db,reservationId,true);check(buyer(r,userId),'scope',403);
  if(r.deposit_state==='disputed')return {...view(r,userId),replayed:true};
  check(r.deposit_state==='claimed','state');await db.query("UPDATE hub_rental_deposits SET state='disputed',disputed_at=NOW(),updated_at=NOW() WHERE reservation_id=$1",[r.id]);await queueDepositNotice(db,r.id,'disputed');
  return view(await reservation(db,r.id),userId);
 },'hub_deposit_dispute');
}
async function review({userId,reservationId,approvedMinor,evidenceReviewed,evidenceSha256,customerNoticeVerified,confirmed:accept}){
 confirmed(accept);const amount=integer(approvedMinor,true);
 return withTransaction(pool,async db=>{
  const r=await reservation(db,reservationId,true);await superAdmin(db,userId,r);
  if(r.deposit_state==='approved'){check(r.reviewed_by===userId&&r.approved_minor===approvedMinor&&(amount===0||(evidenceReviewed===true&&r.reviewed_evidence_sha256===evidenceSha256)),'conflict');return {...view(r,userId),replayed:true};}
  check(['claimed','disputed'].includes(r.deposit_state)&&r.status==='released'&&amount<=Number(r.claim_minor),'state');
  if(amount>0){check(evidenceReviewed===true&&evidenceSha256===r.evidence_sha256,'evidence',400);check(r.disputed_at||(customerNoticeVerified===true&&await noticeOpportunity(db,r)),'response_window');}
  await db.query("UPDATE hub_rental_deposits SET state='approved',approved_minor=$2,reviewed_by=$3,reviewed_at=NOW(),reviewed_evidence_sha256=$4,updated_at=NOW() WHERE reservation_id=$1",[r.id,amount,userId,amount>0?evidenceSha256:null]);await insertComplianceAudit(db,{actionType:'credit.hub_deposit.independent_review',actorUserId:userId,customerId:r.actor_id,partnerId:r.deposit_partner_id,resourceType:'hub_rental_deposit',resourceId:r.id,reason:'Independent rental deposit claim review',
    afterState:{approvedMinor:String(amount),evidenceDigest:amount>0?r.evidence_sha256:null,evidenceReviewed:amount>0,customerDisputeRecorded:!!r.disputed_at,customerNoticeVerified:amount>0&&!r.disputed_at}});
  await queueDepositNotice(db,r.id,'approved');
  return view(await reservation(db,r.id),userId);
 },'hub_deposit_review');
}
async function release(db,r){
 check(terminal(r)&&(r.deposit_state==='held'||(r.deposit_state==='approved'&&r.approved_minor==='0')),'state');
 await db.query("UPDATE hub_rental_deposits SET state='releasing',updated_at=NOW() WHERE reservation_id=$1",[r.id]);
 const result=await releaseReservation(db,{reservationId:r.credit_reservation_id,reason:'Hub refundable rental deposit returned'});check(result.released,'reserve');
 await db.query("UPDATE hub_rental_deposits SET state='refunded',settled_at=NOW(),updated_at=NOW() WHERE reservation_id=$1",[r.id]);await queueDepositNotice(db,r.id,'refunded');
}
async function refund({userId,reservationId,confirmed:accept}){
 confirmed(accept);await active(pool,userId);
 return withTransaction(pool,async db=>{
  const r=await reservation(db,reservationId,true);check(buyer(r,userId),'scope',403);
  if(r.deposit_state==='refunded')return {...view(r,userId),replayed:true};
  await release(db,r);return view(await reservation(db,r.id),userId);
 },'hub_deposit_refund');
}
async function settle({userId,reservationId,confirmed:accept}){
 confirmed(accept);
 return withTransaction(pool,async db=>{
  const r=await reservation(db,reservationId,true);await superAdmin(db,userId,r);check(userId!==r.reviewed_by,'independent',403);
  if(r.deposit_state==='settled'){check(r.settled_by===userId,'scope',403);return {...view(r,userId),replayed:true};}
  check(r.deposit_state==='approved'&&r.approved_minor!==null&&r.status==='released','state');
  const amount=Number(r.approved_minor);
  if(amount===0){await release(db,r);return view(await reservation(db,r.id),userId);}
  await credit.assertCreditRailEnabled(db);
  const p=await participant(db,r,amount,{deduction:true});
  // Same lock order as ordinary purchase before locking the reserved wallet.
  await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`oxsteed-credit-spend-limit:${r.actor_id}:HTG`]);
  await db.query("UPDATE hub_rental_deposits SET state='settling',settled_by=$2,updated_at=NOW() WHERE reservation_id=$1",[r.id,userId]);
  const result=await releaseReservation(db,{reservationId:r.credit_reservation_id,reason:'Hub independent approved deposit deduction'});check(result.released,'reserve');
  const purchase=await credit.purchaseWithCreditInTransaction(db,{customerId:r.actor_id,...p,surface:'rentals',orderType:'rentals',country:'HT',amountCents:amount,currencyCode:'HTG',idempotencyKey:'hub-deposit-deduction:'+r.id,actorUserId:userId,actorType:'admin',referenceType:REF,referenceId:r.id,description:'Independent approved Hub rental deposit deduction',metadata:{participantId:String(p.participantId)}});
  const t=purchase.transaction;check(t?.status==='posted'&&t.transactionType==='purchase'&&t.amountCents===amount&&t.currencyCode==='HTG'&&t.referenceType===REF&&t.referenceId===r.id,'journal');
  await db.query("UPDATE hub_rental_deposits SET state='settled',deduction_transaction_id=$2,settled_at=NOW(),updated_at=NOW() WHERE reservation_id=$1",[r.id,t.id]);await queueDepositNotice(db,r.id,'settled');
  return view(await reservation(db,r.id),userId);
 },'hub_deposit_settle');
}
async function listClaims({userId}){await superAdmin(pool,userId);const {rows}=await pool.query("SELECT reservation_id FROM hub_rental_deposits WHERE state IN ('claimed','disputed','approved','settled','refunded') ORDER BY updated_at DESC LIMIT 100");const result=[];for(const x of rows){const r=await reservation(pool,x.reservation_id);try{await superAdmin(pool,userId,r);}catch{continue;}const notice=await noticeReadStatus(pool,r);result.push({...view(r,userId),canReview:['claimed','disputed'].includes(r.deposit_state)&&r.status==='released',positiveReviewEligible:!!r.disputed_at||notice.eligible,customerNoticeReadAt:notice.readAt,canSettle:r.deposit_state==='approved'&&r.reviewed_by!==userId&&r.status==='released'});}return result;}
async function reconcileRefunds({fence,limit=25}={}){
 const q=fence?fence.db.query.bind(fence.db):pool.query.bind(pool);
 const {rows}=await q("SELECT d.reservation_id FROM hub_rental_deposits d JOIN wms_capacity_reservations r ON r.id=d.reservation_id WHERE r.status IN ('released','cancelled','expired') AND (d.state='held' OR (d.state='approved' AND d.approved_minor=0)) ORDER BY d.updated_at,d.reservation_id LIMIT $1",[Math.max(1,Math.min(100,limit))]);
 let refunded=0,pending=0;
 for(const x of rows){fence?.assertActive();try{const work=async db=>{const r=await reservation(db,x.reservation_id,true);if(terminal(r)&&(r.deposit_state==='held'||(r.deposit_state==='approved'&&r.approved_minor==='0'))){await release(db,r);return true;}return false;};if(await(fence?fence.fencedTransaction(work):withTransaction(pool,work,'hub_deposit_reconcile')))refunded++;}catch(e){fence?.assertActive();pending++;require('../utils/logger').warn('Hub rental deposit release pending',{code:e.code||'unknown'});}}
 return {refunded,pending};
}
async function depositFinancialSummary(db,{custodyId,userId}){
 const {rows}=await db.query(`SELECT d.state,d.amount_minor::text,d.approved_minor::text,r.status reserve_state,
 (r.reference_type='hub_rental_deposit' AND r.reservation_type='hub_rental_deposit' AND r.reference_id=d.reservation_id::text||':'||d.partner_id::text||':'||d.agreement_id::text AND r.amount_cents=d.amount_minor AND a.customer_id=d.payer_user_id AND a.currency_code='HTG' AND a.account_type='customer_wallet') reserve_verified,
 t.id txn_id,t.amount_cents::text deduction_minor,
 (t.status='posted' AND t.transaction_type='purchase' AND t.reference_type='hub_rental_deposit_deduction' AND t.reference_id=d.reservation_id::text AND t.currency_code='HTG' AND t.amount_cents=d.approved_minor AND t.debit_account_id=r.account_id AND t.actor_type='admin' AND t.actor_user_id=d.settled_by AND cp.business_id=d.operator_business_id) deduction_verified,
 COALESCE((SELECT SUM(x.amount_cents) FROM oxsteed_credit_transactions x WHERE x.transaction_type='refund' AND x.status='posted' AND x.reference_type='oxsteed_credit_purchase' AND x.reference_id=t.id::text AND x.currency_code=t.currency_code AND x.partner_id=t.partner_id AND x.debit_account_id=t.credit_account_id AND x.credit_account_id=t.debit_account_id),0)::text refunded_minor
 FROM hub_rental_deposits d JOIN wms_custodies c ON c.id=d.custody_id JOIN wms_clients cl ON cl.id=c.client_id JOIN businesses b ON b.id=cl.business_id AND b.user_id=$2 AND b.is_active AND b.deleted_at IS NULL
 LEFT JOIN oxsteed_credit_reservations r ON r.id=d.credit_reservation_id LEFT JOIN oxsteed_credit_accounts a ON a.id=r.account_id
 LEFT JOIN oxsteed_credit_transactions t ON t.id=d.deduction_transaction_id
 LEFT JOIN credit_participants cp ON cp.partner_id=t.partner_id AND cp.participant_type='rental_seller' AND cp.id::text=t.metadata->>'participantId'
 WHERE d.custody_id=$1 AND d.payer_user_id=$2`,[custodyId,userId]);
 let reserved=0n,deducted=0n,reconciliationRequired=false;
 for(const r of rows){if(!r.reserve_verified){reconciliationRequired=true;continue;}if(['held','claimed','disputed','approved'].includes(r.state)){if(r.reserve_state!=='active')reconciliationRequired=true;else reserved+=BigInt(r.amount_minor);if(r.state!=='held')reconciliationRequired=true;}
 else if(r.state==='settled'){if(r.reserve_state!=='released'||!r.deduction_verified||BigInt(r.refunded_minor)>BigInt(r.deduction_minor))reconciliationRequired=true;else deducted+=BigInt(r.deduction_minor)-BigInt(r.refunded_minor);}
 else if(r.state!=='refunded'||r.reserve_state!=='released')reconciliationRequired=true;}
 return {reservedMinor:String(reserved),deductedMinor:String(deducted),reconciliationRequired};
}
module.exports={getTerms,getReservation,listMine,listPolicies,configure,authorize,claim,dispute,review,refund,settle,listClaims,reconcileRefunds,depositFinancialSummary};
