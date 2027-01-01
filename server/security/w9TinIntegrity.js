'use strict';
// This only strengthens the existing W9 encrypted TIN writer. No new
// encryption format, material, field, legacy conversion or reader cutover.
const {loadKeyring,PURPOSES,deriveBootstrapDek,classifyCiphertext,_internals}=require('../utils/encryptionKeyring');
const ACTIVE=false;
const fail=()=>new Error('W9 tax record integrity unavailable');
const need=value=>{if(!value)throw fail();};
function prepare(env){
 const ring=loadKeyring(env),active=ring.activeByPurpose.get('tax');
 need(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
 const roots=[env.OXSTEED_KEK,env.ENCRYPTION_KEY].filter(Boolean).map(value=>{need(/^[a-f0-9]{64}$/i.test(value.trim()));return Buffer.from(value.trim(),'hex');});
 need(roots.length<2||!roots[0].equals(roots[1]));
 const seen=new Set();
 for(const key of ring.keys.values()){
  const hex=key.dek.toString('hex');need(!seen.has(hex)&&!roots.some(root=>root.equals(key.dek)));seen.add(hex);
 }
 need(!roots.some(root=>PURPOSES.some(p=>deriveBootstrapDek(root,p).equals(active.dek))));
 return {ring,active};
}
const id=value=>{const s=String(value);need(/^[1-9][0-9]{0,9}$/.test(s)&&BigInt(s)<=2147483647n);return s;};
const xid=value=>{need(typeof value==='string'&&/^\d+$/.test(value));return value;};
async function beginIfStaged(client,{userId,tin,cipher,env=process.env}){
 if(!ACTIVE)return null;
 try{
  need(typeof userId==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(userId));
  need(typeof tin==='string'&&/^\d{9,}$/.test(tin));
  const {ring,active}=prepare(env),ctx={purpose:'tax',table:'w9_records',column:'tin_encrypted',rowId:userId},last4=tin.slice(-4);
  const authenticate=value=>{
   const parsed=classifyCiphertext(value),latest=prepare(env).active;
   need(latest.keyId===active.keyId&&latest.dek.equals(active.dek)&&parsed.format==='v2'&&parsed.wellFormed&&parsed.keyId===active.keyId);
   need(_internals.decryptWithKeyring(ring,value,ctx,{})===tin);
  };
  authenticate(cipher);
  // Lock the authenticated owner before the insert and bind every subsequent
  // proof to the same PostgreSQL transaction. No raw TIN is bound to SQL.
  const locked=await client.query(`SELECT id::text,pg_current_xact_id()::text AS transaction_id
    FROM public.users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR UPDATE`,[userId]);
  need(locked.rowCount===1&&locked.rows?.length===1&&locked.rows[0].id===userId);
  const transactionId=xid(locked.rows[0].transaction_id);
  let recordId=null;
  const verify=async inserted=>{
   try{
    need(inserted?.rowCount===1&&inserted.rows?.length===1&&inserted.rows[0].user_id===userId);
    const selected=id(inserted.rows[0].id);need(recordId===null||recordId===selected);recordId=selected;
    const persisted=await client.query(`SELECT id::text,user_id::text,tin_encrypted,ssn_last4,pg_current_xact_id()::text AS transaction_id
      FROM public.w9_records WHERE id=$1 AND user_id=$2`,[recordId,userId]);
    const row=persisted.rows?.[0];need(persisted.rowCount===1&&persisted.rows.length===1&&id(row.id)===recordId&&row.user_id===userId&&
      row.transaction_id===transactionId&&row.tin_encrypted===cipher&&row.ssn_last4===last4);
    authenticate(row.tin_encrypted);return true;
   }catch{throw fail();}
  };
  return Object.freeze({
   verify,
   async verifyCompletion(inserted,completion){
    try{
     need(completion?.rowCount===1);await verify(inserted);
     const saved=await client.query(`SELECT id::text,w9_completed,w9_on_file,tax_id_last4,pg_current_xact_id()::text AS transaction_id
       FROM public.users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL`,[userId]);
     const row=saved.rows?.[0];need(saved.rowCount===1&&saved.rows.length===1&&row.id===userId&&row.transaction_id===transactionId&&
       row.w9_completed===true&&row.w9_on_file===true&&row.tax_id_last4===last4);
     return true;
    }catch{throw fail();}
   }
  });
 }catch{throw fail();}
}
module.exports={ACTIVE,beginIfStaged};
