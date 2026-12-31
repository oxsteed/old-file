'use strict';
const { requireThat, uuid, amount, terminalFor, terminals, decodeEdition,
  canSpend, sameSale, receipt } = require('./rules');
const { current, profile, event } = require('./editions');
const { resolveParticipant, assertParticipantActive, assertSurfaceAllowed } = require('../creditParticipantService');
const { spendWithCreditInTransaction } = require('../creditSpendAdapter');
const credit = require('../oxsteedCreditService');
const cards = require('../oxsteedCreditCardService');

const reservations = require('./reservations');
const {enrichReceipt,closeoutAdjustments}=require('./receipts');
const {enqueueMerchantNotice}=require('./merchantNotices');
const canonicalReceipt=(db,row)=>enrichReceipt(db,row,receipt(row));
const projection = `SELECT s.*, c.customer_id, c.credential_last4 AS last4,
    h.status AS hold_status,h.expires_at AS hold_expires_at
  FROM credit_print_sales s JOIN credit_print_editions e ON e.id=s.edition_id
  JOIN oxsteed_credit_cards c ON c.id=e.card_id
  LEFT JOIN oxsteed_credit_holds h ON h.id=CASE WHEN s.hold_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN s.hold_id::uuid ELSE NULL END
    AND h.customer_id=c.customer_id AND h.account_id=c.account_id AND h.amount_cents=s.amount_minor
    AND h.currency_code=s.currency_code AND h.reference_type='credit_print_sale'
    AND h.reference_id=s.id::text AND h.purpose='credit_print_sale' AND h.metadata->>'participantId'=s.participant_id::text`;

async function merchant(db,t,payer) {
  requireThat(require('../../middleware/featureFlags').envFlagEnabled('QR_CREDIT_ENABLED',false)
    && require('../access/featureRegistry').isLevelOn('qrCredit'),'merchant_disabled',503);
  const access=require('../access/featureRegistry');
  for (const feature of ['creditWallet','qrCredit']) {
    requireThat((await access.resolveAccess(feature,{id:t.cashierId})).allowed,'merchant',403);
  }
  // Configuration delegates a particular terminal to an existing merchant
  // owner or employee. Both the delegation and live membership are required.
  const {rows:[merchant]}=await db.query(`SELECT p.business_id,p.user_id,b.user_id AS owner
    FROM credit_participants p LEFT JOIN businesses b ON b.id=p.business_id
    JOIN users u ON u.id=$2 AND u.is_active AND u.deleted_at IS NULL
      AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false)
      AND NOT coalesce(u.is_suspended,false)
    WHERE p.id=$1 AND p.participant_type='qr_merchant' AND p.status='active'
      AND (p.user_id=u.id OR b.user_id=u.id OR EXISTS
        (SELECT 1 FROM business_members m WHERE m.business_id=b.id
          AND m.member_id=u.id AND m.status='active' AND (m.access_valid_until IS NULL OR m.access_valid_until>now())))
      AND (p.business_id IS NULL OR (b.is_active IS TRUE AND b.deleted_at IS NULL))
      AND NOT EXISTS (SELECT 1 FROM user_restrictions r WHERE r.user_id=u.id AND r.is_active
        AND r.restriction_type IN ('checkout','all') AND (r.expires_at IS NULL OR r.expires_at>now()))
    FOR SHARE OF p,u`,[t.participantId,t.cashierId]);
  requireThat(merchant,'merchant',403);
  if(merchant.business_id){
    const {rows:[b]}=await db.query(`SELECT b.user_id FROM businesses b JOIN users u ON u.id=b.user_id
      WHERE b.id=$1 AND b.is_active IS TRUE AND b.deleted_at IS NULL AND u.is_active AND u.deleted_at IS NULL
      AND NOT coalesce(u.is_banned,false) AND NOT coalesce(u.is_restricted,false) AND NOT coalesce(u.is_suspended,false)
      FOR SHARE OF b,u`,[merchant.business_id]);
    requireThat(b,'merchant',403);
    if(b.user_id!==t.cashierId){
      const {rows:[membership]}=await db.query(`SELECT id FROM business_members WHERE business_id=$1 AND member_id=$2
        AND status='active' AND (access_valid_until IS NULL OR access_valid_until>now()) FOR SHARE`,[merchant.business_id,t.cashierId]);
      requireThat(membership,'merchant',403);
    }
    merchant.owner=b.user_id;
  }
  if(payer) {
    const owner=merchant.owner || merchant.user_id;
    requireThat(owner && payer!==owner && payer!==t.cashierId,'self_payment',403);
    if(merchant.business_id){
      const {rows}=await db.query(`SELECT 1 FROM business_members bm WHERE bm.business_id=$1 AND bm.member_id=$2
        AND bm.status='active' AND (bm.access_valid_until IS NULL OR bm.access_valid_until>now()) LIMIT 1`,[merchant.business_id,payer]);
      requireThat(!rows.length,'self_payment',403);
    }
  }
  const ref={type:'qr_merchant',subjectId:String(merchant.business_id ?? merchant.user_id)};
  const resolved=await resolveParticipant(db,ref);
  requireThat(resolved?.participant?.id===t.participantId && resolved.agreement,'merchant',403);
  assertParticipantActive(resolved);
  assertSurfaceAllowed(resolved.participant,'qr');
  return {ref,currency:resolved.partner.settlement_currency_code,partner:String(resolved.partner.id)};
}
async function history(db,actor) {
  const devices=[];
  for (const t of (await terminals(db)).filter(d=>d.cashierId===actor)) {
    try {
      await merchant(db,t,null);
      devices.push(t);
    } catch(err) {
      if(!err.isOperational) throw err;
      // A revoked cashier must still be able to manage their own paper card.
    }
  }
  const {rows}=await db.query(projection+`
    WHERE (c.customer_id=$1 AND s.state<>'photo')
      OR (s.cashier_id=$1 AND (s.terminal_id,s.participant_id) IN
        (SELECT * FROM unnest($2::text[],$3::uuid[])))
    ORDER BY s.created_at DESC LIMIT 100`,[actor,devices.map(t=>t.id),devices.map(t=>t.participantId)]);
  return {terminals:devices.map(t=>({id:t.id,name:t.name,refund:t.refund===true})),
    sales:await Promise.all(rows.map(async s=>({...await canonicalReceipt(db,s),mine:s.customer_id===actor})))};
}
async function sale(db,id,locked=true) {
  const key=uuid(id);
  if(locked){
    // Join data evaluated before waiting on a row lock can belong to
    // the prior snapshot (notably a just-committed reservation). First
    // acquire the sale lock, then read a fresh canonical hold projection.
    const {rows:[row]}=await db.query('SELECT id FROM credit_print_sales WHERE id=$1 FOR UPDATE',[key]);
    requireThat(row,'sale',404);
  }
  const {rows:[s]}=await db.query(projection+' WHERE s.id=$1',[key]);
  requireThat(s,'sale',404);
  return s;
}
async function lookup(db,actor,input) {
  const s=await sale(db,input.id,false);
  const mine=s.customer_id===actor;
  if(mine) requireThat(s.state!=='photo','sale',404);
  else {
    const t=await terminalFor(db,s.terminal_id,actor);
    sameSale(s,receipt(s),t);
    await merchant(db,t,null);
  }
  return {found:{...await canonicalReceipt(db,s),mine}};
}
function live(s,stage) {
  requireThat(s.state===stage && new Date(s.expires_at).getTime()>Date.now(),'stage');
}
async function scan(db,actor,input) {
  const t=await terminalFor(db,input.terminal,actor);
  const value=amount(input.amountMinor,input.currencyCode);
  const claims=decodeEdition(input.token);
  const id=uuid(input.id);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['credit-print:'+id]);
  await db.query('SELECT id FROM credit_print_sales WHERE id=$1 FOR UPDATE',[id]);
  const {rows:[old]}=await db.query(projection+' WHERE s.id=$1',[id]);
  if(old) {
    sameSale(old,{...input,editionId:claims.ref,merchant:t.name},t);
    if(receipt(old).state!=='photo') {
      await merchant(db,t,old.customer_id);
      return canonicalReceipt(db,old);
    }
  }
  const {edition:e,card}=await current(db,claims.ref);
  canSpend(e,claims);
  const m=await merchant(db,t,card.customer_id);
  await credit.assertCreditRailEnabled(db);
  requireThat(m.currency===input.currencyCode && m.currency===card.wallet_currency,'currency');
  const s=old || (await db.query(`INSERT INTO credit_print_sales
    (id,edition_id,participant_id,cashier_id,terminal_id,merchant_name,amount_minor,currency_code,state)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'photo') RETURNING *`,
    [id,e.id,t.participantId,actor,t.id,t.name,value,input.currencyCode])).rows[0];
  await event(db,e.id,'portrait_viewed',actor,id,t.id);
  const {name,photo}=profile(e);
  return {...receipt(s),name,photo,last4:card.credential_last4};
}
async function decide(db,actor,input) {
  const s=await sale(db,input.id);
  const holder=actor===s.customer_id;
  if(holder) {
    requireThat(input.action==='cancel','holder',403);
    live(s,'confirm');
  } else {
    const t=await terminalFor(db,s.terminal_id,actor);
    sameSale(s,input,t);
    await merchant(db,t,s.customer_id);
    live(s,input.action==='cancel' && s.state==='confirm'?'confirm':'photo');
  }
  if (s.hold_id) {
    requireThat(input.action==='cancel','stage');
    requireThat(['active','released','expired'].includes(s.hold_status),'reservation');
    await credit.releaseCreditHoldSystemInTransaction(db,{holdId:s.hold_id,reason:'Cancelled printed Credit sale'});
  }
  const next={match:'confirm',mismatch:'mismatch',cancel:'cancelled'}[input.action];
  requireThat(['confirm','mismatch','cancelled'].includes(next),'stage');
  await db.query(`UPDATE credit_print_sales SET state=$2,
    matched_at=CASE WHEN $2='confirm' THEN now() ELSE matched_at END WHERE id=$1`,[s.id,next]);
  await event(db,s.edition_id,next,actor,s.id,s.terminal_id);
  return receipt({...s,state:next});
}
async function padReadiness(db,t) {
  const binding=await merchant(db,t,null);
  // A current pairing/merchant agreement is not approval of a future sale.
  return {terminal:t.id,paired:true,currencyCode:binding.currency,
    reservationConfigured:Boolean(t.reserve?.[binding.currency])};
}
async function padReview(db,t,id) {
  const s=await sale(db,id,false);
  sameSale(s,receipt(s),t);
  await merchant(db,t,s.customer_id);
  if(!s.purchase_id && ['confirm','reserved'].includes(receipt(s).state)) {
    live(s,'confirm');
    const {edition}=await current(db,s.edition_id);
    canSpend(edition);
  }
  requireThat(s.state!=='photo','stage');
  const status=receipt(s);
  if(status.state==='reserved')return reservations.signed(s);
  if(status.state==='confirm'){
    // Advice only. Reserve still checks the rolling limit under its lock.
    const cap=t.reserve?.[s.currency_code];
    return {...status,reserveAvailable:Boolean(cap && status.amountMinor<=cap.ticket)};
  }
  return canonicalReceipt(db,s);
}
// Returning a refusal instead of throwing commits the attempt counter.
// No payment side effects precede this check.
async function pinConsent(db,s,e,pin,actor) {
  requireThat(!e.locked_until || new Date(e.locked_until).getTime()<=Date.now(),'locked',423);
  const correct=typeof pin==='string' && /^\d{6,8}$/.test(pin)
    && await cards.verifyScryptPinHash(e.pin_hash,pin);
  if(correct) return true;
  const attempts=(e.locked_until?0:e.pin_failures)+1;
  await db.query(`UPDATE credit_print_editions SET pin_failures=$2,
    locked_until=CASE WHEN $2>=5 THEN clock_timestamp()+interval '30 minutes' END WHERE id=$1`,[e.id,attempts]);
  await event(db,e.id,attempts>=5?'locked':'pin_refused',actor,s.id,s.terminal_id);
  return false;
}
async function approve(db,actor,input,pad=null,operation='pay') {
  const s=await sale(db,input.id);
  if(!pad) requireThat(actor===s.customer_id,'holder',403);
  // The holder can recover their already-committed exact receipt even if
  // the merchant terminal was revoked after the commit. No new debit.
  if(s.purchase_id&&!pad){
    sameSale(s,input,{id:s.terminal_id,cashierId:s.cashier_id,participantId:s.participant_id,name:s.merchant_name});
    return canonicalReceipt(db,s);
  }
  const t=pad || await terminalFor(db,s.terminal_id,s.cashier_id);
  sameSale(s,input,t);
  if(s.purchase_id) {
    if(pad) await merchant(db,t,s.customer_id);
    return canonicalReceipt(db,s);
  }
  live(s,'confirm');
  const {card,edition:e}=await current(db,s.edition_id);
  canSpend(e);
  requireThat(!card.pin_locked_until || new Date(card.pin_locked_until).getTime()<=Date.now(),'locked',423);
  const m=await merchant(db,t,card.customer_id);
  const cents=amount(Number(s.amount_minor),s.currency_code);
  requireThat(card.wallet_currency===s.currency_code && m.currency===s.currency_code,'currency');
  if(operation==='capture') {
    requireThat(pad,'terminal',403);
    requireThat(s.hold_status==='active'&&new Date(s.hold_expires_at).getTime()>Date.now(),'reservation');
    reservations.verifyTicket(s,input.ticket);
  } else {
    if(operation==='reserve' && pad && s.hold_id){requireThat(s.hold_status==='active'&&new Date(s.hold_expires_at).getTime()>Date.now(),'reservation');return reservations.signed(s);}
    requireThat(!s.hold_id,'reservation');
    if(!await pinConsent(db,s,e,input.pin,actor)) return {refused:true};
  }
  await cards.assertCardSpendLimits(db,card,{amountCents:cents,orderType:'qr',currencyCode:s.currency_code});
  live(s,'confirm');
  if(operation==='reserve') {
    requireThat(pad,'terminal',403);
    return reservations.reserve(db,s,t,m,card);
  }
  const details={
    participantRef:m.ref,customerId:card.customer_id,actorUserId:card.customer_id,
    surface:'qr',mode:'debit',orderType:'qr',amountCents:cents,currency:s.currency_code,
    referenceType:'credit_print_sale',referenceId:s.id,idempotencyKey:'credit-print-sale:'+s.id,
    metadata:{cardId:card.id,cardLast4:card.credential_last4,redemptionMethod:'printed_card',
      terminalId:t.id,editionId:e.id,cashierId:s.cashier_id}
  };
  const result=operation==='capture' ? await reservations.capture(db,s,details)
    : await spendWithCreditInTransaction(db,details);
  const tx=result.purchase?.transaction;
  requireThat(tx?.id && !tx.replayed && !result.purchase.replayed && tx.status==='posted'
    && tx.referenceType==='credit_print_sale' && tx.referenceId===s.id && tx.transactionType==='purchase'
    && tx.debitAccountId===String(card.account_id) && tx.amountCents===cents
    && tx.currencyCode===s.currency_code && tx.partnerId===m.partner,'journal');
  const {rows:[paid]}=await db.query(`UPDATE credit_print_sales SET state='paid',
    purchase_id=$2,paid_at=clock_timestamp(),approval_method=$3
    WHERE id=$1 AND state='confirm' AND expires_at>clock_timestamp() RETURNING *`,
    [s.id,tx.id,operation==='capture'?'offline_pad':pad?'pad':'holder']);
  requireThat(paid,'expired');
  await db.query('UPDATE credit_print_editions SET pin_failures=0,locked_until=NULL WHERE id=$1',[e.id]);
  await db.query('UPDATE oxsteed_credit_cards SET last_used_at=now() WHERE id=$1',[card.id]);
  await event(db,e.id,'paid',actor,s.id,t.id);
  await enqueueMerchantNotice(db,s.id,'paid');
  return canonicalReceipt(db,{...paid,last4:s.last4});
}
async function refund(db,actor,input) {
  const s=await sale(db,input.id);
  const t=await terminalFor(db,s.terminal_id,actor);
  sameSale(s,input,t);
  requireThat(t.refund===true && s.purchase_id,'refund',403);
  await merchant(db,t,s.customer_id);
  const before=await canonicalReceipt(db,s);
  requireThat(!before.reconciliationRequired && before.state!=='reconciliation_required','journal');
  if(s.refund_id) return before;
  requireThat(typeof input.reason==='string' && input.reason.trim().length>=3,'reason',400);
  const {transaction:tx}=await credit.refundCreditInTransaction(db,{
    purchaseTransactionId:s.purchase_id,amountCents:Number(s.amount_minor),
    idempotencyKey:'credit-print-refund:'+s.id,actorType:'system',actorUserId:actor,
    reason:input.reason.trim().slice(0,300),metadata:{saleId:s.id,terminalId:t.id}
  });
  requireThat(tx?.id && tx.status==='posted' && tx.currencyCode===s.currency_code &&
    tx.amountCents===Number(s.amount_minor) && tx.referenceId===s.purchase_id,'journal');
  const {rows:[updated]}=await db.query(`UPDATE credit_print_sales SET state='refunded',
    refund_id=$2,refunded_at=now() WHERE id=$1 RETURNING *`,[s.id,tx.id]);
  await event(db,s.edition_id,'refunded',actor,s.id,t.id);
  await enqueueMerchantNotice(db,s.id,'refunded');
  return canonicalReceipt(db,{...updated,last4:s.last4});
}
async function closeout(db,actor,input) {
  const t=await terminalFor(db,input.terminal,actor);
  await merchant(db,t,null);
  const from=Date.parse(input.from),to=Date.parse(input.to);
  requireThat(from<to && to-from<=31*86400000,'range',400);
  return closeoutAdjustments(db,{terminalId:t.id,cashierId:actor,participantId:t.participantId,from:new Date(from),to:new Date(to)});
}
module.exports={history,lookup,scan,decide,padReadiness,padReview,approve,refund,closeout};
