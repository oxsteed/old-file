'use strict';
const activation=require('./identityVerifiedNameActivation');
const {loadKeyring,bootstrapKeyId,deriveBootstrapDek,classifyCiphertext,_internals}=require('../utils/encryptionKeyring');
const PURPOSE='identity',PREFIX='identity-verified-name:v1:',MAX_CIPHER=16384;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=()=>new Error('Verified identity name protection unavailable');
const requireThat=v=>{if(!v)throw failure();};
function recordId(v){const x=String(v);requireThat(/^[1-9][0-9]{0,9}$/.test(x)&&Number(x)<=2147483647&&(typeof v==='string'||Number.isSafeInteger(v)));return x;}
function field(value,max,nullable=false){
 if(value===null&&nullable)return null;
 requireThat(typeof value==='string'&&value.length>0&&[...value].length<=max&&!value.includes('\0')&&Buffer.from(value,'utf8').toString('utf8')===value);return value;
}
function binding(row){
 requireThat(row&&typeof row.user_id==='string'&&UUID.test(row.user_id)&&row.status==='verified');
 // Do not guess historical provider from default 'stripe', a generic
 // session, or two inconsistent session identifiers.
 let session;
 if(row.provider==='stripe'){
  requireThat(row.didit_session_id===null);session=field(row.stripe_verification_session_id,255);
  requireThat(/^vs_[A-Za-z0-9_]+$/.test(session));
 }else if(row.provider==='didit'){
  requireThat(row.stripe_verification_session_id===null);session=field(row.didit_session_id,255);
 }else throw failure();
 requireThat(row.provider_session_id===null||row.provider_session_id===session);
 const watermark=row.watermark_epoch;
 requireThat(watermark===null||typeof watermark==='string'&&/^-?\d+(?:\.\d+)?$/.test(watermark));
 return [recordId(row.id),row.user_id,row.provider,session,row.provider_session_id,
  field(row.person_public_id,512,true),field(row.provider_identity_hash,512,true),
  row.status,field(row.document_type,50,true),watermark];
}
function name(row){
 const n=field(row.verified_name,255);
 // Existing Stripe concatenation can produce a missing-output artifact;
 // never transform that into an authenticated legal-name success.
 requireThat(n.trim().length>0&&!/\b(?:undefined|null)\b/i.test(n));
 return n;
}
function context(row){return {purpose:PURPOSE,table:'identity_verified_name_private',column:'verified_name_encrypted',
 rowId:JSON.stringify(['identity-name-v1',...binding(row)])};}
function key(v){requireThat(typeof v==='string'&&/^[0-9a-f]{64}$/i.test(v));return Buffer.from(v,'hex');}
function prepare(env){
 try{
  const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
  const ring=loadKeyring(pinned),active=ring.activeByPurpose.get(PURPOSE);
  requireThat(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&active.keyId!==bootstrapKeyId(PURPOSE)&&!active.keyId.includes('bootstrap'));
  const kek=key(pinned.OXSTEED_KEK),legacy=pinned.ENCRYPTION_KEY?key(pinned.ENCRYPTION_KEY):null;
  requireThat((!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)&&!active.dek.equals(deriveBootstrapDek(kek,PURPOSE))&&
   (!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,PURPOSE)))));
  const seen=new Set();for(const k of ring.keys.values()){const v=k.dek.toString('hex');requireThat(!seen.has(v));seen.add(v);}
  return {ring,pinned,activeKeyId:active.keyId};
 }catch{throw failure();}
}
function encode(row,keys){try{return _internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(name(row)),context(row));}catch{throw failure();}}
function authenticate(row,cipher,keys){
 try{
  requireThat(typeof cipher==='string'&&cipher.length<=MAX_CIPHER);
  const format=classifyCiphertext(cipher);
  requireThat(format.format==='v2'&&format.wellFormed===true&&keys.ring.keys.get(format.keyId)?.purpose===PURPOSE);
  const value=_internals.decryptWithKeyring(keys.ring,cipher,context(row),keys.pinned);
  requireThat(value.startsWith(PREFIX));const n=JSON.parse(value.slice(PREFIX.length));
  requireThat(typeof n==='string'&&PREFIX+JSON.stringify(n)===value);
  return {matches:name(row)===n,current:format.keyId===keys.activeKeyId};
 }catch{throw failure();}
}
const SELECT=`SELECT v.id::text AS id,v.user_id::text AS user_id,v.provider,v.stripe_verification_session_id,v.didit_session_id,v.provider_session_id,
 v.person_public_id,v.provider_identity_hash,v.status,v.document_type,EXTRACT(EPOCH FROM v.last_event_created_at)::text AS watermark_epoch,v.verified_name,
 p.verification_id::text AS shadow_id,p.verified_name_encrypted
 FROM public.identity_verifications v LEFT JOIN public.identity_verified_name_private p ON p.verification_id=v.id`;
async function stageExact(client,expected,keys){
 try{
  const tuple=binding(expected),exact=name(expected);
  await client.query('SAVEPOINT identity_verified_name_stage');
  const {rows}=await client.query(SELECT+' WHERE v.id=$1::integer FOR UPDATE OF v',[tuple[0]]);
  requireThat(rows.length===1&&JSON.stringify(binding(rows[0]))===JSON.stringify(tuple)&&name(rows[0])===exact&&
   rows[0].shadow_id===null&&rows[0].verified_name_encrypted===null);
  // Existing Didit legacy session index is nonunique. An observed duplicate
  // is not authorizable; this fixture proof is NOT a production race fence.
  const same=await client.query('SELECT count(*)::int AS n FROM public.identity_verifications WHERE stripe_verification_session_id=$1 OR didit_session_id=$1 OR provider_session_id=$1',[tuple[3]]);
  requireThat(same.rows.length===1&&same.rows[0].n===1);
  const cipher=encode(rows[0],keys),proof=authenticate(rows[0],cipher,keys);
  requireThat(proof.matches&&proof.current);
  const {rows:saved}=await client.query('INSERT INTO public.identity_verified_name_private(verification_id,verified_name_encrypted) VALUES($1,$2) RETURNING verification_id,verified_name_encrypted',[tuple[0],cipher]);
  requireThat(saved.length===1&&recordId(saved[0].verification_id)===tuple[0]&&saved[0].verified_name_encrypted===cipher);
  await client.query('RELEASE SAVEPOINT identity_verified_name_stage');
 }catch{throw failure();}
}
function stageWebhookWrite(){throw failure();}
function ownerMaintenance(){throw failure();}
function strictRead(){throw failure();}
module.exports=Object.freeze({ACTIVATION:activation,stageWebhookWrite,ownerMaintenance,strictRead,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({prepare,encode,authenticate,stageExact,select:SELECT})}:{})});
