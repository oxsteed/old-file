'use strict';

const activation=require('./lenderBankMethodActivation');
const {loadKeyring,bootstrapKeyId,deriveBootstrapDek,classifyCiphertext,_internals}=require('../utils/encryptionKeyring');
const PURPOSE='payout',PREFIX='lender-bank-method:v1:',MAX_CIPHER=8192;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const failure=code=>Object.assign(Error('Lender bank method protection unavailable'),{code:code||'LENDER_BANK_METHOD_PROTECTION_UNAVAILABLE'});
const need=condition=>{if(!condition)throw failure();};
function id(value){need(typeof value==='string'&&UUID.test(value));return value;}
function provider(value,prefix){
 need(typeof value==='string'&&value.length<=255&&new RegExp('^'+prefix+'_[A-Za-z0-9_]+$').test(value));
 return value;
}
function tuple(row){
 return [provider(row.stripe_customer_id,'cus'),provider(row.stripe_fc_account_id,'fca'),provider(row.stripe_bank_payment_method_id,'pm')];
}
function ctx(userId){return {purpose:PURPOSE,table:'lender_bank_method_private',column:'payment_method_encrypted',rowId:id(userId)};}
function prepareKeys(env){
 try{
  const pinned=Object.freeze({OXSTEED_KEK:env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:env.ENCRYPTION_KEY});
  const ring=loadKeyring(pinned),active=ring.activeByPurpose.get(PURPOSE);
  need(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&active.keyId!==bootstrapKeyId(PURPOSE)&&!active.keyId.includes('bootstrap'));
  const kek=Buffer.from(pinned.OXSTEED_KEK,'hex'),legacy=pinned.ENCRYPTION_KEY?Buffer.from(pinned.ENCRYPTION_KEY,'hex'):null;
  need(kek.length===32&&(!legacy||legacy.length===32)&&!active.dek.equals(kek)&&!active.dek.equals(deriveBootstrapDek(kek,PURPOSE))
   &&(!legacy||(!active.dek.equals(legacy)&&!active.dek.equals(deriveBootstrapDek(legacy,PURPOSE)))));
  const distinct=new Set();for(const k of ring.keys.values()){const value=k.dek.toString('hex');need(!distinct.has(value));distinct.add(value);}
  return {ring,pinned,activeKeyId:active.keyId};
 }catch{throw failure();}
}
function encode(row,keys){
 try{return _internals.encryptWithKeyring(keys.ring,PREFIX+JSON.stringify(tuple(row)),ctx(row.user_id));}
 catch{throw failure();}
}
function authenticate(row,cipher,keys){
 try{
  need(typeof cipher==='string'&&cipher.length<=MAX_CIPHER);
  const format=classifyCiphertext(cipher);
  need(format.format==='v2'&&format.wellFormed===true&&keys.ring.keys.get(format.keyId)?.purpose===PURPOSE);
  const raw=_internals.decryptWithKeyring(keys.ring,cipher,ctx(row.user_id),keys.pinned);
  need(raw.startsWith(PREFIX));
  const payload=JSON.parse(raw.slice(PREFIX.length));need(Array.isArray(payload)&&payload.length===3);
  const canonical=[provider(payload[0],'cus'),provider(payload[1],'fca'),provider(payload[2],'pm')];
  need(PREFIX+JSON.stringify(canonical)===raw);
  return {matches:JSON.stringify(canonical)===JSON.stringify(tuple(row)),current:format.keyId===keys.activeKeyId};
 }catch{throw failure();}
}
const UPDATE_LINK=`UPDATE lender_profiles
        SET stripe_fc_account_id = $2,
            stripe_bank_payment_method_id = $3,
            bank_account_last_four = $4,
            bank_account_label = COALESCE(bank_account_label, 'Linked bank'),
            bank_account_linked_at = NOW(),
            status = CASE WHEN agreement_signed_at IS NOT NULL THEN 'active' ELSE status END,
            updated_at = NOW()
      WHERE user_id = $1
      RETURNING *`;
const STAGED_UPDATE_LINK=UPDATE_LINK.replace('UPDATE lender_profiles','UPDATE public.lender_profiles');
const LOCK_PARENT=`SELECT user_id::text AS user_id,stripe_customer_id,stripe_fc_account_id,stripe_bank_payment_method_id
 FROM public.lender_profiles WHERE user_id=$1::uuid FOR UPDATE`;
const LOCK_SHADOW=`SELECT user_id::text AS user_id,payment_method_encrypted FROM public.lender_bank_method_private WHERE user_id=$1::uuid FOR UPDATE`;
const UPSERT_SHADOW=`INSERT INTO public.lender_bank_method_private(user_id,payment_method_encrypted) VALUES($1::uuid,$2)
 ON CONFLICT(user_id) DO UPDATE SET payment_method_encrypted=EXCLUDED.payment_method_encrypted
 RETURNING user_id::text AS user_id,payment_method_encrypted`;
const params=input=>[input.userId,input.accountId,input.paymentMethodId,input.lastFour];
async function legacyUpdate(pool,input){return (await pool.query(UPDATE_LINK,params(input))).rows[0];}

// Source-off candidate: no provider calls inside the transaction. Lock the
// exact canonical row after provider authorization; recheck the same customer
// scope and any pre-existing authenticated copy before replacement. Parent
// invalidation and shadow upsert are one commit or no commit.
async function stageUpdate(pool,input,env){
 const keys=prepareKeys(env);
 let client,began=false,commitAttempted=false,committed=false,releaseError=null;
 try{
  const userId=id(input.userId),customer=provider(input.expectedCustomerId,'cus');
  const account=provider(input.accountId,'fca'),method=provider(input.paymentMethodId,'pm');
  need(typeof input.lastFour==='string'&&/^(?:\d{4}|\?{4})$/.test(input.lastFour));
  client=await pool.connect();
  await client.query('BEGIN');began=true;
  await client.query("SET LOCAL statement_timeout = '5s'");
  await client.query("SET LOCAL lock_timeout = '3s'");
  const before=await client.query(LOCK_PARENT,[userId]);
  need(before.rows.length===1&&before.rows[0].user_id===userId&&before.rows[0].stripe_customer_id===customer);
  const current=before.rows[0];
  const existing=await client.query(LOCK_SHADOW,[userId]);
  need(existing.rows.length<=1);
  if(existing.rows.length){
   need(existing.rows[0].user_id===userId&&authenticate(current,existing.rows[0].payment_method_encrypted,keys).matches);
  }else if(current.stripe_bank_payment_method_id!==null){
   // Unknown/partial historical provider linkage is not guessed or cleared
   // merely because an additive shadow is absent.
   tuple(current);
  }
  const updated=await client.query(STAGED_UPDATE_LINK,[userId,account,method,input.lastFour]);
  need(updated.rows.length===1&&updated.rows[0].user_id===userId);
  const row=updated.rows[0];
  need(JSON.stringify(tuple(row))===JSON.stringify([customer,account,method]));
  const ciphertext=encode(row,keys);
  const shadow=await client.query(UPSERT_SHADOW,[userId,ciphertext]);
  need(shadow.rows.length===1&&shadow.rows[0].user_id===userId&&shadow.rows[0].payment_method_encrypted===ciphertext);
  const verified=authenticate(row,shadow.rows[0].payment_method_encrypted,keys);
  need(verified.matches&&verified.current);
  commitAttempted=true;await client.query('COMMIT');committed=true;began=false;
  return row;
 }catch{
  if(commitAttempted&&!committed){
   // A lost COMMIT acknowledgement is not a safe retry. Discard the
   // connection, preserve the canonical record, require reviewed reconciliation.
   releaseError=failure('LENDER_BANK_METHOD_COMMIT_UNKNOWN');throw releaseError;
  }
  if(began){try{await client.query('ROLLBACK');}catch{releaseError=failure();}}
  throw failure();
 }finally{if(client)client.release(releaseError||undefined);}
}
async function updateLinkedBank(pool,input){
 if(activation.strictRead)throw failure(); // no strict product reader exists in this stage
 if(!activation.dualWrite)return legacyUpdate(pool,input);
 if(!activation.writerCoverageComplete||!activation.ownerProof)throw failure();
 return stageUpdate(pool,input,process.env);
}
function runOwnerMaintenance(){throw failure();}

module.exports={updateLinkedBank,runOwnerMaintenance,
 // Isolated test seam has no production CLI, env switch, or request wiring.
 testOnly:Object.freeze({prepareKeys,encode,authenticate,stageUpdate,UPDATE_LINK,STAGED_UPDATE_LINK,LOCK_PARENT,LOCK_SHADOW,UPSERT_SHADOW})};
