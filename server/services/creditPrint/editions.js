'use strict';

const { randomInt, createHash, timingSafeEqual } = require('node:crypto');
const { seal, profile, portrait } = require('./privacy');
const { retireExpiredForCard } = require('./retention');
const { APPROVED, ACTIVE } = require('./stationPolicy');
const { requireThat, uuid, signEdition } = require('./rules');
const { hasCreditWalletCapability } = require('../creditWalletCapability');
const credit = require('../oxsteedCreditService');
const cards = require('../oxsteedCreditCardService');

const digest = str => createHash('sha256').update(str).digest('hex');

async function event(db, edition, action, actor, sale = null, terminal = null) {
  await db.query(`INSERT INTO credit_print_events (edition_id,sale_id,actor_id,terminal_id,event)
    VALUES ($1,$2,$3,$4,$5)`, [edition,sale,actor,terminal,action]);
}
async function walletCard(db, cardId, userId) {
  const { rows:[c] } = await db.query(`SELECT c.*, a.currency_code AS wallet_currency,
      i.id AS identity_id, i.display_name AS holder, u.role AS holder_role
    FROM oxsteed_credit_cards c
    JOIN oxsteed_credit_accounts a ON a.id=c.account_id AND a.customer_id=c.customer_id
    JOIN users u ON u.id=c.customer_id
    JOIN verify_identities i ON i.user_id=c.customer_id
    WHERE c.id=$1 AND c.customer_id=$2 AND c.status='active'
      AND c.credential_hash IS NOT NULL AND (c.expires_at IS NULL OR c.expires_at>clock_timestamp())
      AND a.status='active' AND a.account_type='customer_wallet'
      AND i.entity_type='person' AND i.status='active' AND i.tier>=1
      AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
      AND NOT coalesce(u.is_restricted,false)
      AND NOT (coalesce(u.is_suspended,false) AND (u.suspended_until IS NULL OR u.suspended_until>now()))
      AND NOT EXISTS (SELECT 1 FROM user_restrictions r WHERE r.user_id=u.id
        AND r.restriction_type IN ('checkout','all') AND r.is_active AND (r.expires_at IS NULL OR r.expires_at>now()))
    FOR UPDATE OF c FOR SHARE OF i,u`, [uuid(cardId),userId]);
  requireThat(c && hasCreditWalletCapability(c.holder_role) && c.credential_last4
    && ['USD','HTG'].includes(c.wallet_currency), 'eligibility', 403);
  const permission=await require('../access/featureRegistry').resolveAccess('creditWallet',{id:c.customer_id});
  requireThat(permission.allowed,'eligibility',403);
  return c;
}
async function current(db, id) {
  // All writers take the card lock before its edition lock.
  const {rows:[ref]} = await db.query(`SELECT c.id,c.customer_id FROM credit_print_editions e
    JOIN oxsteed_credit_cards c ON e.card_id=c.id WHERE e.id=$1`,[uuid(id)]);
  requireThat(ref,'card');
  const card = await walletCard(db,ref.id,ref.customer_id);
  const {rows:[edition]} = await db.query(`SELECT * FROM credit_print_editions
    WHERE id=$1 AND card_id=$2 AND identity_id=$3 AND state<>'retired'
      AND expires_at>clock_timestamp() FOR UPDATE`,[id,card.id,card.identity_id]);
  requireThat(edition,'card');
  return {card,edition};
}
async function station(db,id,actor,holder) {
  const {rows:[row]} = await db.query(`SELECT s.owner_user_id FROM credit_stations s
    JOIN users u ON u.id=s.owner_user_id
    WHERE s.id=$1 AND ${APPROVED} AND ${ACTIVE} FOR SHARE OF s,u`,[uuid(id)]);
  requireThat(row && row.owner_user_id !== holder && (!actor || row.owner_user_id===actor),'station',403);
}
function summary(e) {
  return { id:e.id, state:e.state, cardId:e.card_id, stationId:e.station_id, version:e.version,
    stationPrint:e.station_print, expiresAt:e.expires_at, printed:!!e.printed_at, last4:e.last4 };
}
async function list(db, actor) {
  const {rows} = await db.query(`SELECT e.id,e.state,e.card_id,e.station_id,e.version,e.station_print,
      e.expires_at,e.printed_at,c.credential_last4 AS last4,c.customer_id=$1 AS mine
    FROM credit_print_editions e JOIN oxsteed_credit_cards c ON c.id=e.card_id
    JOIN credit_stations s ON s.id=e.station_id
    JOIN users u ON u.id=s.owner_user_id
    WHERE e.state<>'retired' AND (c.customer_id=$1 OR
      (s.owner_user_id=$1 AND ${APPROVED} AND ${ACTIVE} AND e.expires_at>now() AND
       (e.state='review' OR (e.state='ready' AND e.station_print))))
    ORDER BY e.consent_at DESC LIMIT 200`,[actor]);
  const {rows:stations} = await db.query(`SELECT s.id,s.name FROM credit_stations s
    JOIN users u ON u.id=s.owner_user_id
    WHERE ${APPROVED} AND ${ACTIVE} AND s.owner_user_id<>$1 ORDER BY s.name,s.id LIMIT 500`,[actor]);
  return {mine:rows.filter(e=>e.mine).map(summary), jobs:rows.filter(e=>!e.mine).map(summary), stations};
}
async function request(db, actor, body) {
  requireThat(body.consent===true && typeof body.stationPrint==='boolean','consent',400);
  const id=uuid(body.id);
  const card=await walletCard(db,body.cardId,actor);
  await station(db,body.stationId,null,actor);
  await retireExpiredForCard(db,card.id);
  const {rows:[prior]}=await db.query(`SELECT * FROM credit_print_editions WHERE card_id=$1
    ORDER BY version DESC LIMIT 1 FOR UPDATE`,[card.id]);
  if (prior?.id===id) return summary(prior);
  requireThat(!prior || prior.state==='retired','retire_first');
  const name=String(card.holder || '').trim().split(/\s+/)[0].slice(0,40);
  requireThat(name && !/[\p{C}]/u.test(name),'name',400);
  const photo=await portrait(body.photo);
  const envelope=seal(id,{name,photo});
  const {rows:[created]}=await db.query(`INSERT INTO credit_print_editions
    (id,card_id,identity_id,station_id,version,state,profile_cipher,station_print,expires_at)
    VALUES ($1,$2,$3,$4,$5,'review',$6,$7,least(now()+interval '1 year',$8::timestamptz))
    RETURNING *`,[id,card.id,card.identity_id,body.stationId,(prior?.version||0)+1,
      envelope,body.stationPrint,card.expires_at]);
  await event(db,id,'consented',actor);
  return summary(created);
}
async function retire(db, actor, id, rejection=false) {
  const {rows:[ref]}=await db.query(`SELECT c.id FROM oxsteed_credit_cards c JOIN credit_print_editions e ON e.card_id=c.id WHERE e.id=$1 FOR UPDATE OF c`,[uuid(id)]);
  requireThat(ref,'card');
  const {rows:[e]}=await db.query(`SELECT e.*,c.customer_id FROM credit_print_editions e
    JOIN oxsteed_credit_cards c ON c.id=e.card_id WHERE e.id=$1 FOR UPDATE OF e`,[uuid(id)]);
  requireThat(e,'card');
  if (rejection) {
    await station(db,e.station_id,actor,e.customer_id);
    requireThat(e.state==='review','stage');
  } else requireThat(e.customer_id===actor,'holder',403);
  if(e.state!=='retired') {
    await db.query(`UPDATE credit_print_editions SET state='retired',retired_at=now(),
      profile_cipher=NULL,pin_hash=NULL,pin_failures=0,locked_until=NULL WHERE id=$1`,[id]);
    await event(db,id,rejection?'rejected':'retired',actor);
  }
  return {state:'retired'};
}
async function manage(db,actor,body) {
  const {id,action}=body;
  if(action==='retire'||action==='reject') return retire(db,actor,id,action==='reject');
  const {card,edition:e}=await current(db,id);
  const mine=card.customer_id===actor;
  // Recheck even at home before generating a sheet or activating it.
  // A change of operator after review requires a fresh review. The holder
  // can always revoke an old edition, including after a Station closes.
  if(!mine) await station(db,e.station_id,actor,card.customer_id);
  if(e.state==='ready') {
    requireThat(e.reviewed_by && (mine || actor===e.reviewed_by),'station',403);
    if(mine) await station(db,e.station_id,e.reviewed_by,card.customer_id);
  }
  const data=profile(e);
  if(action==='review' || action==='approve') {
    requireThat(!mine && e.state==='review','stage');
    if(action==='review') {
      await event(db,id,'review_viewed',actor);
      return { ...summary(e), ...data, last4:card.credential_last4 };
    }
    requireThat(body.inPerson===true,'in_person');
    await db.query(`UPDATE credit_print_editions SET state='ready',reviewed_at=now(),reviewed_by=$2 WHERE id=$1`,[id,actor]);
    await event(db,id,'portrait_verified',actor);
    return {state:'ready'};
  }
  requireThat(e.state==='ready','stage');
  if(action==='print') {
    requireThat(mine!==e.station_print,'printer',403);
    const handover=String(randomInt(10000000,100000000));
    const next=seal(id,{name:data.name,photo:data.photo,handoverHash:digest(handover)});
    // A replacement print before pickup invalidates the earlier QR and
    // handover code, even if a printer retained the old sheet.
    const version=e.version+(e.printed_at?1:0);
    await db.query('UPDATE credit_print_editions SET printed_at=now(),profile_cipher=$2,version=$3 WHERE id=$1',[id,next,version]);
    await event(db,id,'print_generated',actor);
    return {...summary(e),printed:true,version,name:data.name,photo:data.photo,last4:card.credential_last4,
      currency:card.wallet_currency,token:signEdition({...e,version}),handover};
  }
  requireThat(mine && action==='activate' && e.printed_at && body.received===true,'handover',403);
  requireThat(typeof body.pin==='string' && /^[0-9]{6,8}$/.test(body.pin),'pin_format',400);
  requireThat(!e.locked_until||new Date(e.locked_until).getTime()<=Date.now(),'locked',423);
  const codeValid=typeof body.handover==='string'&&/^\d{8}$/.test(body.handover)&&typeof data.handoverHash==='string'
    && timingSafeEqual(Buffer.from(digest(body.handover),'hex'),Buffer.from(data.handoverHash,'hex'));
  if(!codeValid){
    // Return a refusal instead of throwing: the locked edition row must
    // commit this attempt, even when the submitted code is incorrect.
    const attempts=(e.locked_until?0:Number(e.pin_failures||0))+1;
    await db.query(`UPDATE credit_print_editions SET pin_failures=$2,
      locked_until=CASE WHEN $2>=5 THEN clock_timestamp()+interval '30 minutes' END WHERE id=$1`,[id,attempts]);
    await event(db,id,attempts>=5?'handover_locked':'handover_refused',actor);
    return {handoverRefused:true};
  }
  const pinHash=await cards.hashCardPinScrypt(body.pin,require('node:crypto').randomBytes(16).toString('hex'));
  const clean=seal(id,{name:data.name,photo:data.photo});
  await credit.assertCreditRailEnabled(db);
  await db.query(`UPDATE credit_print_editions SET state='active',activated_at=now(),
    profile_cipher=$2,pin_hash=$3,pin_failures=0,locked_until=NULL WHERE id=$1`,[id,clean,pinHash]);
  await event(db,id,'activated',actor);
  return {state:'active'};
}
module.exports={event,profile,current,list,request,manage};
