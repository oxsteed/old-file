'use strict';
const activation=require('./driverPayoutDestinationActivation');
const {loadKeyring,bootstrapKeyId,deriveBootstrapDek,classifyCiphertext,_internals}=require('../utils/encryptionKeyring');
const PURPOSE='payout',PREFIX='driver-payout-destination:v1:',MAX_CIPHER=16384;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('Driver payout destination protection unavailable');
function requireThat(ok){if(!ok)throw failure();}
function decimal(value){
 const s=typeof value==='number'&&Number.isSafeInteger(value)?String(value):typeof value==='bigint'?String(value):value;
 requireThat(typeof s==='string'&&/^[1-9][0-9]{0,18}$/.test(s)&&BigInt(s)<=9223372036854775807n);return s;
}
function text(value,max){
 requireThat(typeof value==='string'&&value.trim()===value&&value.length>=3&&[...value].length<=max&&
 !value.includes('\0')&&Buffer.from(value,'utf8').toString('utf8')===value);return value;
}
function identity(row){
 requireThat(row&&typeof row.recorded_by_user_id==='string'&&UUID.test(row.recorded_by_user_id));
 return [decimal(row.id),decimal(row.payout_id),row.recorded_by_user_id];
}
function tuple(row){
 requireThat(['bank','venmo','other'].includes(row.method));
 const destination=text(row.destination,200);requireThat(!/\d{9,}/.test(destination.replace(/[\s-]/g,'')));
 return [row.method,decimal(row.amount_cents),text(row.reference,200),destination];
}
function context(row){return {purpose:PURPOSE,table:'delivery_driver_payout_destination_private',
 column:'destination_encrypted',rowId:JSON.stringify(['driver-payout-destination-v1',...identity(row)])};}
function prepareKeys(env){
 try{
  const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
  const ring=loadKeyring(pinned),active=ring.activeByPurpose.get(PURPOSE);
  requireThat(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&active.keyId!==bootstrapKeyId(PURPOSE)&&!active.keyId.includes('bootstrap'));
  requireThat(typeof pinned.OXSTEED_KEK==='string'&&/^[0-9a-f]{64}$/i.test(pinned.OXSTEED_KEK)&&
   (!pinned.ENCRYPTION_KEY||/^[0-9a-f]{64}$/i.test(pinned.ENCRYPTION_KEY)));
  const kek=Buffer.from(pinned.OXSTEED_KEK,'hex'),legacy=pinned.ENCRYPTION_KEY?Buffer.from(pinned.ENCRYPTION_KEY,'hex'):null;
  requireThat((!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&!active.dek.equals(deriveBootstrapDek(kek,PURPOSE))&&
   (!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,PURPOSE)))));
  const seen=new Set();for(const k of ring.keys.values()){const v=k.dek.toString('hex');requireThat(!seen.has(v));seen.add(v);}
  return {ring,pinned,activeKeyId:active.keyId};
 }catch{throw failure();}
}
function encode(row,keys){
 try{return _internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(tuple(row)),context(row));}catch{throw failure();}
}
function authenticate(row,cipher,keys){
 try{
  requireThat(typeof cipher==='string'&&cipher.length<=MAX_CIPHER);
  const format=classifyCiphertext(cipher);
  requireThat(format.format==='v2'&&format.wellFormed===true&&keys.ring.keys.get(format.keyId)?.purpose===PURPOSE);
  const raw=_internals.decryptWithKeyring(keys.ring,cipher,context(row),keys.pinned);
  requireThat(raw.startsWith(PREFIX));const payload=JSON.parse(raw.slice(PREFIX.length));
  requireThat(Array.isArray(payload)&&payload.length===4&&PREFIX+JSON.stringify(payload)===raw);
  const expected=tuple(row);return {matches:JSON.stringify(payload)===JSON.stringify(expected),current:format.keyId===keys.activeKeyId};
 }catch{throw failure();}
}
const SELECT='SELECT e.id,e.payout_id,e.recorded_by_user_id,e.method,e.reference,e.amount_cents,e.destination,p.evidence_id,p.destination_encrypted FROM public.delivery_driver_payout_external_evidence e LEFT JOIN public.delivery_driver_payout_destination_private p ON p.evidence_id=e.id WHERE e.id=$1::bigint FOR UPDATE OF e';
async function stageExact(client,evidence,keys){
 try{
  const expectedIdentity=identity(evidence),expectedTuple=tuple(evidence);
  // Require the caller's existing transaction; autocommit/pool fails before
  // any sidecar write. Row re-read + exact binding cannot invent evidence.
  await client.query('SAVEPOINT driver_payout_destination_stage');
  const {rows}=await client.query(SELECT,[expectedIdentity[0]]);
  requireThat(rows.length===1&&JSON.stringify(identity(rows[0]))===JSON.stringify(expectedIdentity)&&
   JSON.stringify(tuple(rows[0]))===JSON.stringify(expectedTuple)&&rows[0].evidence_id===null&&rows[0].destination_encrypted===null);
  const cipher=encode(rows[0],keys);const proof=authenticate(rows[0],cipher,keys);
  requireThat(proof.matches&&proof.current);
  const saved=await client.query('INSERT INTO public.delivery_driver_payout_destination_private(evidence_id,destination_encrypted) VALUES($1,$2) RETURNING evidence_id,destination_encrypted',[expectedIdentity[0],cipher]);
  requireThat(saved.rows.length===1&&decimal(saved.rows[0].evidence_id)===expectedIdentity[0]&&saved.rows[0].destination_encrypted===cipher);
  await client.query('RELEASE SAVEPOINT driver_payout_destination_stage');
 }catch{throw failure();}
}
function prepareWriter(){if(!activation.dualWrite)return null;return prepareKeys(process.env);}
async function afterEvidenceInsert(client,evidence,keys){
 if(activation.dualWrite!==true){requireThat(keys===null);return;}
 requireThat(keys);return stageExact(client,evidence,keys);
}
function runOwnerMaintenance(){throw failure();}
function readPrivateDestination(){throw failure();}
module.exports=Object.freeze({prepareWriter,afterEvidenceInsert,runOwnerMaintenance,readPrivateDestination,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepareKeys,encode,authenticate,stageExact})}:{})});
