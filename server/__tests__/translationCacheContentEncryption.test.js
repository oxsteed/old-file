'use strict';
let mockStage=false,mockStrict=false,mockTransaction,mockReadEnv;
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../security/translationCacheContentEncryption',()=>{
 const actual=jest.requireActual('../security/translationCacheContentEncryption');
 return {...actual,projection:(alias='',includeSource=true)=>actual.projection(alias,includeSource,mockStrict),
  present:(row,options)=>actual.present(row,{...options,strict:mockStrict,env:mockReadEnv}),
  upsert:(db,sql,values)=>actual.upsert(db,sql,values,{stage:mockStage,env:mockEnv,transaction:mockTransaction})};
});
const fs=require('fs'),path=require('path'),db=require('../db');
const repo=require('../modules/translation/translationRepository'),enc=jest.requireActual('../security/translationCacheContentEncryption');
const ring=require('../utils/encryptionKeyring');
const kek='8'.repeat(64);
const old=ring.generateExplicitKeyring({newKekHex:kek,version:'transcacheold'});
const current=ring.generateExplicitKeyring({newKekHex:kek,version:'transcachenew'});
const mockEnv={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const rotated={...mockEnv,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...current])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const alice=uuid(1),bob=uuid(2),unrelated=uuid(3);
const row={id:uuid(20),cache_key:'translation-platform:v2:translation:'+'a'.repeat(64),
 source_language_code:'en',target_language_code:'ar',normalized_source_text:'Fixture source',translated_text:'العربية'};
test('all gates OFF, field/row/cache/language binding and canonical limits',async()=>{
 expect(enc.STAGE_TRANSLATION_CACHE).toBe(false);expect(enc.READ_TRANSLATION_CACHE).toBe(false);expect(enc.TRANSLATION_CACHE_CUTOVER_APPROVED).toBe(false);
 await expect(enc.ownerBatch({})).rejects.toMatchObject({code:'translation_cache_encryption_stage_disabled'});
 const sealed={...row,normalized_source_text_encrypted:enc.seal(row,'normalized_source_text',mockEnv),
  translated_text_encrypted:enc.seal(row,'translated_text',mockEnv),encryption_version:2};
 expect(enc.decrypt(sealed,'translated_text',mockEnv)).toBe(row.translated_text);
 for(const changed of [{id:uuid(21)},{cache_key:row.cache_key+'x'},{source_language_code:'es'},{target_language_code:'fr'},
  {encryption_version:1},{translated_text_encrypted:sealed.normalized_source_text_encrypted},{translated_text_encrypted:null}]){
  expect(()=>enc.decrypt({...sealed,...changed},'translated_text',mockEnv)).toThrow();
 }
 const empty={...row,translated_text:''};expect(enc.decrypt({...empty,translated_text_encrypted:enc.seal(empty,'translated_text',mockEnv),encryption_version:2},'translated_text',mockEnv)).toBe('');
 expect(()=>enc.seal({...row,translated_text:null},'translated_text',mockEnv)).toThrow();
 expect(()=>enc.seal({...row,translated_text:'x'.repeat(enc.MAX_BODY_BYTES+1)},'translated_text',mockEnv)).toThrow();
 expect(()=>enc.decrypt(sealed,'translated_text',{...mockEnv,OXSTEED_KEK:'9'.repeat(64)})).toThrow();
});
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual PostgreSQL shared-cache repository scope, exact upsert, review, corruption, rollback, rotation, cascade and retained shared request unlink',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY);');
  const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  await pg.exec(file('275_translation_platform.sql'));
  const migration=file('20261227044800_translation_cache_content_envelopes.sql');await pg.exec(migration);await pg.exec(migration);
  for(const u of [alice,bob,unrelated])await pg.query('INSERT INTO users VALUES($1)',[u]);
  const queries=[];db.query.mockImplementation((sql,p)=>{queries.push(sql);return pg.query(sql,p);});
  mockTransaction=(_,fn)=>pg.transaction(fn);mockReadEnv=mockEnv;
  const requestId=async(user,key)=>{const id=await repo.createTranslationRequest({requesterUserId:user,sourceText:'Fixture raw',normalizedSourceText:row.normalized_source_text,sourceLanguage:'en',targetLanguage:'ar'});
   await repo.completeTranslationRequest(id,{cacheKey:key});return id;};
  const first=await requestId(alice,row.cache_key),second=await requestId(bob,row.cache_key),third=await requestId(unrelated,row.cache_key+'other');
  await requestId(null,row.cache_key);
  const save=(requestId,translatedText,extras={})=>repo.saveTranslation({translationRequestId:requestId,normalizedSourceText:row.normalized_source_text,
    sourceLanguage:row.source_language_code,targetLanguage:row.target_language_code,translatedText,cacheKey:row.cache_key,
    qualityScore:0.9,provider:'synthetic',model:'fixture',...extras});
  mockStage=true;mockStrict=true;
  const [a,b]=await Promise.all([save(first,'initial'),save(second,row.translated_text)]);
  expect(a.id).toBe(b.id);expect(a.createdAt).toEqual(b.createdAt);
  expect(a).not.toHaveProperty('_source');expect(b).not.toHaveProperty('_cacheKey');
  expect((await pg.query('SELECT translation_request_id FROM translations WHERE id=$1',[a.id])).rows[0].translation_request_id).toBe(first);
  const approved=await repo.findApprovedTranslationByCacheKey(row.cache_key);
  expect(approved.translatedText).toBe(row.translated_text);expect(approved).not.toHaveProperty('normalizedSourceText');
  for(const u of [alice,bob]){
   const result=await repo.getTranslationForRequester(a.id,u);
   expect(result).toMatchObject({id:a.id,normalizedSourceText:row.normalized_source_text,translatedText:row.translated_text});
   expect(Object.keys(result).some(k=>k.startsWith('_cache_body_'))).toBe(false);
  }
  expect(await repo.getTranslationForRequester(a.id,unrelated)).toBeNull();
  const before=queries.length;expect(await repo.getTranslationForRequester(a.id,null)).toBeNull();expect(queries).toHaveLength(before);
  expect((await repo.getTranslationById(a.id)).normalizedSourceText).toBe(row.normalized_source_text);
  expect(queries.filter(s=>s.includes('FROM translations')&&s.includes('SELECT')).every(s=>!s.includes('translated_text AS "translatedText"')&&!s.includes('normalized_source_text AS "normalizedSourceText"'))).toBe(true);
  // Review predicates remain exactly existing: approved-only cache lookup,
  // scoped own detail retains existing needs-review/rejected output.
  await save(second,'review candidate',{reviewStatus:'needs_review'});
  expect(await repo.findApprovedTranslationByCacheKey(row.cache_key)).toBeNull();
  expect((await repo.getTranslationForRequester(a.id,bob)).reviewStatus).toBe('needs_review');
  await save(first,'review approved');
  await pg.exec("CREATE FUNCTION reject_translation_shadow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic'; END $$; CREATE TRIGGER reject_translation_shadow BEFORE INSERT ON translation_cache_content_envelopes FOR EACH ROW EXECUTE FUNCTION reject_translation_shadow();");
  await expect(save(first,'not committed')).rejects.toThrow();
  expect((await repo.findApprovedTranslationByCacheKey(row.cache_key)).translatedText).toBe('review approved');
  await pg.exec('DROP TRIGGER reject_translation_shadow ON translation_cache_content_envelopes;');
  await expect(save(second,'must not overwrite',{normalizedSourceText:'different input'})).rejects.toThrow();
  expect((await repo.getTranslationForRequester(a.id,alice)).translatedText).toBe('review approved');
  mockStage=false;await save(second,'legacy changed');mockStage=true;
  await expect(repo.findApprovedTranslationByCacheKey(row.cache_key)).rejects.toThrow();
  mockStrict=false;expect((await repo.findApprovedTranslationByCacheKey(row.cache_key)).translatedText).toBe('legacy changed');mockStrict=true;
  const owner={db:pg,transaction:(database,fn)=>database.transaction(fn),env:mockEnv};
  expect(await enc.ownerRun({...owner,mode:'backfill'})).toMatchObject({staged:1});
  expect(await enc.ownerRun({...owner,mode:'verify'})).toMatchObject({verified:1});
  expect(await enc.ownerRun({...owner,mode:'verify',env:rotated})).toMatchObject({activeKeyMismatch:1});
  expect(await enc.ownerRun({...owner,mode:'rotate',env:rotated})).toMatchObject({rotated:1});
  mockReadEnv=rotated;
  expect((await repo.getTranslationForRequester(a.id,alice)).translatedText).toBe('legacy changed');
  // User hard deletion sets request owner NULL, does not delete shared record or alter Bob's access.
  await pg.query('DELETE FROM users WHERE id=$1',[alice]);
  expect(await repo.getTranslationForRequester(a.id,alice)).toBeNull();
  expect((await repo.getTranslationForRequester(a.id,bob)).translatedText).toBe('legacy changed');
  await pg.query('DELETE FROM translation_requests WHERE id=$1',[first]);
  expect((await pg.query('SELECT translation_request_id FROM translations WHERE id=$1',[a.id])).rows[0].translation_request_id).toBeNull();
  expect((await repo.getTranslationForRequester(a.id,bob)).translatedText).toBe('legacy changed');
  // Corrupt source must block even translated-only lookup, not start a provider.
  await pg.query('UPDATE translation_cache_content_envelopes SET normalized_source_text_encrypted=translated_text_encrypted WHERE translation_id=$1',[a.id]);
  await expect(repo.findApprovedTranslationByCacheKey(row.cache_key)).rejects.toThrow();
  await expect(repo.getTranslationForRequester(a.id,bob)).rejects.toThrow();
  expect(await repo.getTranslationForRequester(a.id,unrelated)).toBeNull();
  expect(await enc.ownerRun({...owner,mode:'verify',env:rotated})).toMatchObject({failed:1});
  await pg.query('DELETE FROM translations WHERE id=$1',[a.id]);
  expect((await pg.query('SELECT 1 FROM translation_cache_content_envelopes')).rows).toHaveLength(0);
  const oversized=await pg.query("INSERT INTO translations(id,translation_request_id,normalized_source_text,source_language_code,target_language_code,translated_text,cache_key) VALUES($1,$2,'fixture','en','ar',repeat('x',$3),$4) RETURNING id",[uuid(21),third,enc.MAX_BODY_BYTES+1,row.cache_key+'other']);
  expect(await enc.ownerRun({...owner,mode:'backfill'})).toMatchObject({oversizeBlocked:1,staged:0});
  expect((await pg.query('SELECT octet_length(translated_text) AS bytes FROM translations WHERE id=$1',[oversized.rows[0].id])).rows[0].bytes).toBe(enc.MAX_BODY_BYTES+1);
  expect((await pg.query('SELECT 1 FROM translation_cache_content_envelopes')).rows).toHaveLength(0);
 }finally{mockStage=false;mockStrict=false;await pg.close();}
},60000);
