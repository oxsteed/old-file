'use strict';
// Disposable PGlite only. Stub pool and provider modules before app import;
// no network, credentials, production DB, or actual writing requests.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {encryptJsonbPayload}=require('../security/jsonbEncryption');
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002',C='00000000-0000-4000-8000-000000000003';
const id='9007199254740993',bizId='9007199254740994',malformedId='9007199254740995';
const old={ENCRYPTION_KEY:'31'.repeat(32)},env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:old.ENCRYPTION_KEY,version:'fixture'}));
Object.assign(process.env,env);
const source=require('../security/writingStyleGuideActivation');assert.deepEqual(source,{dualWrite:false,strictRead:false});
function stub(moduleName,exports){const filename=require.resolve(moduleName);require.cache[filename]={id:filename,filename,loaded:true,exports};}
stub('../db',{});
stub('../services/localAiChat',{fetchLocalAiChat:()=>{throw Error('Provider forbidden');}});
stub('../services/aiAvailability',{getAiAvailability:()=>{throw Error('Provider forbidden');}});
function mode(dualWrite,strictRead){
 stub('../security/writingStyleGuideActivation',Object.freeze({dualWrite,strictRead}));
 for(const name of ['../security/writingStyleGuideTerms','../services/writingAssistantStore'])delete require.cache[require.resolve(name)];
 return {guide:require('../security/writingStyleGuideTerms'),createStore:require('../services/writingAssistantStore').createStore};
}
const read=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
(async()=>{
 const pg=new PGlite();
 try{
  const db={calls:[],query:async(sql,params=[])=>{
    db.calls.push([sql,params]);const r=await pg.query(sql,params);return {...r,rowCount:r.affectedRows??r.rows.length};
  }};
  db.connect=async()=>({query:db.query,release(){}});
  const dedicated={query:db.query};
  await pg.exec('CREATE TABLE users(id UUID PRIMARY KEY); CREATE TABLE businesses(id INTEGER PRIMARY KEY);');
  for(const u of [A,B,C])await db.query('INSERT INTO users VALUES($1)',[u]);
  await pg.exec('INSERT INTO businesses VALUES(7),(8)');
  await pg.exec(read('20261222191000_writing_assistant.sql'));
  const migration=read('20261227035000_writing_style_guide_strict_terms.sql');await pg.exec(migration);await pg.exec(migration);
  await db.query("SELECT setval(pg_get_serial_sequence('writing_style_guides','id'),9007199254741000)");
  const original=[{avoid:'  Old ',use:'New'},{avoid:'',use:'😀'}],bizOriginal=[{avoid:'cheap',use:'affordable'}];
  const legacyCipher=encryptJsonbPayload({terms:bizOriginal},{table:'writing_style_guides',column:'terms',rowId:'business:7'},old);
  await db.query('INSERT INTO writing_style_guides(id,user_id,business_id,terms) VALUES($1,$2,NULL,$3::jsonb),($4,$2,7,$5::jsonb),($6,$7,8,$8::jsonb)',[id,A,JSON.stringify(original),bizId,JSON.stringify(legacyCipher),malformedId,B,JSON.stringify([{avoid:'x',use:'y',extra:'unresolved'}])]);
  const legacyMode=mode(false,false),legacyStore=legacyMode.createStore(db);
  assert.deepEqual((await legacyStore.getStyleGuide(A)).terms,original);
  assert.deepEqual((await legacyStore.getStyleGuide(A,7)).terms,bizOriginal);
  const before=(await db.query('SELECT id::text AS id,updated_at,terms FROM writing_style_guides ORDER BY id')).rows;
  const maintenance=require('../security/writingStyleGuideMaintenance');
  assert.equal((await maintenance.maintain(dedicated,{mode:'dry-run'})).before,3);
  const backfilled=await maintenance.maintain(dedicated,{mode:'apply',batchSize:3,maxBatches:3,env});
  assert.equal(backfilled.converted,2);assert(backfilled.errors>0);assert.equal(backfilled.remaining,1);
  assert.deepEqual((await db.query('SELECT id::text AS id,updated_at,terms FROM writing_style_guides ORDER BY id')).rows,before);
  const partial=await maintenance.verify(db,{env,batchSize:1,maxBatches:1});assert.equal(partial.complete,false);assert.equal(partial.zeroWritingGuideCoverageDebt,false);
  const unresolved=await maintenance.verify(db,{env});assert.equal(unresolved.legacyInvalid,1);assert.equal(unresolved.missing,1);assert.equal(unresolved.zeroWritingGuideCoverageDebt,false);
  await db.query('DELETE FROM writing_style_guides WHERE id=$1',[malformedId]);
  let proof=await maintenance.verify(db,{env});assert.equal(proof.zeroWritingGuideCoverageDebt,true);assert.equal(proof.legacyPlainArrays,1);assert.equal(proof.legacyEncrypted,1);assert.equal(proof.retiredLegacyCiphertexts,1);assert.equal(proof.zeroRetiredAllGuideCiphertexts,false);
  const stage=mode(true,false),stagedStore=stage.createStore(db);
  // A failure after new legacy insert rolls the entire staged create back.
  const failing=stage.createStore({connect:async()=>({release(){},query:async(sql,p)=>{
    if(sql.startsWith('UPDATE writing_style_guides SET terms_strict_encrypted'))throw Error('synthetic persistence failure');
    return db.query(sql,p);
  }})});
  await assert.rejects(failing.saveStyleGuide(C,{terms:[{avoid:'x',use:'y'}],tone:'warm'}));
  assert.equal(await legacyStore.getStyleGuide(C),null);
  const created=await stagedStore.saveStyleGuide(C,{terms:[{avoid:'  bad ',use:' better '}],tone:'warm'});
  assert.equal(BigInt(created.id)>9007199254740991n,true);assert.deepEqual(created.terms,[{avoid:'bad',use:'better'}]);
  const edited=await stagedStore.saveStyleGuide(B,{businessId:7,terms:[{avoid:'old',use:'new'}],tone:'invalid'});
  assert.equal(String(edited.id),bizId);assert.equal(edited.tone,null);
  const strict=mode(true,true),strictStore=strict.createStore(db);
  db.calls.length=0;
  const loaded=await strictStore.getStyleGuide(A,7);assert.deepEqual(loaded.terms,[{avoid:'old',use:'new'}]);
  assert(!Object.hasOwn(loaded,'terms_strict_encrypted'));
  assert.match(db.calls[0][0],/SELECT id, user_id, business_id, terms_strict_encrypted, tone/);
  assert.deepEqual((await strictStore.getStyleGuide(A)).terms,original);
  assert.equal(await strictStore.getStyleGuide(B),null);
  const row=(await db.query('SELECT * FROM writing_style_guides WHERE id=$1',[bizId])).rows[0];
  assert.equal(row.user_id,B);
  assert.throws(()=>strict.guide.decode({...row,business_id:8},env));
  assert.throws(()=>strict.guide.decode({...row,id},env));
  // Legacy old writer invalidates only when source fields actually change.
  await db.query("UPDATE writing_style_guides SET tone='friendly' WHERE id=$1",[bizId]);
  assert.equal((await maintenance.verify(db,{env})).zeroWritingGuideCoverageDebt,true);
  await legacyStore.saveStyleGuide(A,{businessId:7,terms:bizOriginal,tone:'warm'});
  await assert.rejects(strictStore.getStyleGuide(A,7));
  await assert.rejects(strictStore.saveStyleGuide(A,{businessId:7,terms:bizOriginal,tone:'warm'}));
  assert.equal((await maintenance.verify(db,{env})).missing,1);
  // Simulate CAS staleness: mutate canonical legacy source just before
  // owner update; operator must not install stale strict ciphertext.
  let raced=false;
  const racing={query:async(sql,p)=>{
    if(!raced&&sql.startsWith('UPDATE public.writing_style_guides SET terms_strict_encrypted')){
      raced=true;await db.query('UPDATE writing_style_guides SET terms=$2::jsonb WHERE id=$1',[bizId,JSON.stringify([{avoid:'raced',use:'current'}])]);
    }
    return db.query(sql,p);
  }};
  const cas=await maintenance.maintain(racing,{mode:'apply',env});assert.equal(cas.concurrent,1);
  assert.equal((await maintenance.maintain(dedicated,{mode:'apply',env})).converted,1);
  assert.deepEqual((await strictStore.getStyleGuide(A,7)).terms,[{avoid:'raced',use:'current'}]);
  // Corruption and explicit replacement: reject before canonical write,
  // transaction rollback preserves prior exact row and tone.
  await db.query("UPDATE writing_style_guides SET terms_strict_encrypted='{\"terms\":{\"$encPath\":\"bad\"}}'::jsonb WHERE id=$1",[bizId]);
  const corrupt=(await db.query('SELECT * FROM writing_style_guides WHERE id=$1',[bizId])).rows;
  await assert.rejects(strictStore.saveStyleGuide(B,{businessId:7,terms:bizOriginal,tone:'professional'}));
  assert.deepEqual((await db.query('SELECT * FROM writing_style_guides WHERE id=$1',[bizId])).rows,corrupt);
  assert.equal((await maintenance.verify(db,{env})).invalid,1);
  // Synthetic owner restores only fixture row by deliberately discarding
  // corrupt derived copy (not a product/maintenance recovery operation).
  await db.query('UPDATE writing_style_guides SET terms_strict_encrypted=NULL WHERE id=$1',[bizId]);
  await maintenance.maintain(dedicated,{mode:'apply',env});
  // Retired-key rotation authenticates old strict+legacy and changes only
  // derived JSONB; all legacy data remains in original format.
  const next={OXSTEED_KEK:env.OXSTEED_KEK};
  const oldKeys=JSON.parse(env.OXSTEED_DEK_KEYRING).map(k=>({...k,status:'retired'}));
  next.OXSTEED_DEK_KEYRING=JSON.stringify([...generateExplicitKeyring({newKekHex:next.OXSTEED_KEK,version:'next'}),...oldKeys]);
  const priorRotate=(await db.query('SELECT id::text AS id,terms,updated_at,tone FROM writing_style_guides ORDER BY id')).rows;
  assert.equal((await maintenance.maintain(dedicated,{mode:'rotate',env:next})).converted,3);
  proof=await maintenance.verify(db,{env:next});assert.equal(proof.zeroWritingGuideCoverageDebt,true);assert.equal(proof.zeroRetiredStrictCiphertexts,true);assert.equal(proof.zeroRetiredAllGuideCiphertexts,false);assert(proof.retiredLegacyCiphertexts>0);
  assert.deepEqual((await db.query('SELECT id::text AS id,terms,updated_at,tone FROM writing_style_guides ORDER BY id')).rows,priorRotate);
  // Preserve original delete/FK semantics (business last-editor user FK).
  await strictStore.deleteStyleGuide(C);
  assert.equal(await strictStore.getStyleGuide(C),null);
  await db.query('DELETE FROM businesses WHERE id=7');
  assert.equal((await db.query('SELECT id FROM writing_style_guides WHERE id=$1',[bizId])).rows.length,0);
  console.log('PASS actual writing-guide schema/new migration twice, actual legacy/staged/strict store, exact BIGINT+tenant binding, legacy bootstrap authentication, CAS, rollback, timestamp preservation, invalid historical proof, dedicated retired strict rotation and deletion');
 }finally{await pg.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
