'use strict';
// Explicit disposable in-memory PostgreSQL-compatible fixture only.
const assert=require('node:assert/strict');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {encryptStrictJsonbPayload:encrypt,decryptStrictJsonbPayload:decrypt}=require('../security/jsonbStrictEncryption');
const {assertJsonbWriteAllowed}=require('../security/jsonbClassification');
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
const ctx={table:'public.fixture',column:'payload',rowId:'9007199254740993'};
(async()=>{
 const db=new PGlite();
 try{
  await db.exec('CREATE TABLE fixture(id BIGINT PRIMARY KEY,payload JSONB NOT NULL)');
  const plaintext={status:'active',amount:125,source:[{state:'ok',email:'fixture@example.invalid'},{state:'other',email:null}],notes:[{name:'fixture',count:1}],phone:'',wage:0,signature:false};
  const stored=encrypt(plaintext,ctx,env);
  assert(assertJsonbWriteAllowed(stored,ctx,env));
  await db.query('INSERT INTO fixture VALUES($1,$2::jsonb)',[ctx.rowId,JSON.stringify(stored)]);
  const {rows:[result]}=await db.query("SELECT id::text AS id,payload,payload->>'status' AS status,payload->>'amount' AS amount,payload#>>'{source,0,state}' AS nested FROM fixture WHERE payload->>'status'='active'");
  assert.equal(result.id,ctx.rowId);assert.equal(result.status,'active');assert.equal(result.amount,'125');assert.equal(result.nested,'ok');
  assert(!JSON.stringify(result.payload).includes('fixture@example.invalid'));
  assert(assertJsonbWriteAllowed(result.payload,ctx,env));assert.deepEqual(decrypt(result.payload,ctx,env),plaintext);
  const swapped={...result.payload,source:[result.payload.source[1],result.payload.source[0]]};
  assert.throws(()=>assertJsonbWriteAllowed(swapped,ctx,env),/authentication/);
  assert.throws(()=>assertJsonbWriteAllowed(result.payload,{...ctx,rowId:'9007199254740994'},env),/authentication/);
  console.log('PASS actual JSONB round-trip, exact BIGINT row binding, operational nested SQL predicates, typed null/empty/boolean/numeric recovery, per-index and cross-row refusal');
 }finally{await db.close();}
})().catch(e=>{console.error(e.code||'Synthetic SQL check failed');process.exitCode=1;});
