'use strict';
let mockStage=false,mockStrict=false,mockTransaction,mockReadEnv;
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../security/translationRequestContentEncryption',()=>{
 const actual=jest.requireActual('../security/translationRequestContentEncryption');
 return {...actual,projection:()=>actual.projection(mockStrict),
  present:(row,owner)=>actual.present(row,owner,mockStrict,mockReadEnv),
  insertRequest:(db,sql,values)=>actual.insertRequest(db,sql,values,{stage:mockStage,env:mockEnv,transaction:mockTransaction})};
});
const fs=require('fs'),path=require('path'),db=require('../db');
const repo=require('../modules/translation/translationRepository'),enc=jest.requireActual('../security/translationRequestContentEncryption');
const ring=require('../utils/encryptionKeyring');
const kek='8'.repeat(64);
const old=ring.generateExplicitKeyring({newKekHex:kek,version:'transreqold'});
const current=ring.generateExplicitKeyring({newKekHex:kek,version:'transreqnew'});
const mockEnv={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const rotated={...mockEnv,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...current])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const alice=uuid(1),bob=uuid(2),unrelated=uuid(3),erased=uuid(4);
const row={id:uuid(20),requester_user_id:alice,source_text:'  العربية\n',normalized_source_text:'العربية'};
test('all gates OFF, exact typed null and empty, actual row/current nullable requester/field binding',async()=>{
 expect(enc.STAGE_TRANSLATION_REQUESTS).toBe(false);expect(enc.READ_TRANSLATION_REQUESTS).toBe(false);expect(enc.TRANSLATION_REQUEST_CUTOVER_APPROVED).toBe(false);
 await expect(enc.ownerBatch({})).rejects.toMatchObject({code:'translation_request_encryption_stage_disabled'});
 const sealed={...row,source_text_encrypted:enc.seal(row,'source_text',mockEnv),normalized_source_text_encrypted:enc.seal(row,'normalized_source_text',mockEnv),encryption_version:2};
 expect(enc.decrypt(sealed,'source_text',mockEnv)).toBe(row.source_text);
 for(const changed of [{id:uuid(21)},{requester_user_id:bob},{requester_user_id:null},{encryption_version:1},
  {source_text_encrypted:sealed.normalized_source_text_encrypted},{source_text_encrypted:null}]){
  expect(()=>enc.decrypt({...sealed,...changed},'source_text',mockEnv)).toThrow();
 }
 for(const value of [null,'','n','s', 's\t\r\n العربية','x'.repeat(enc.MAX_BODY_BYTES)]){
  const typed={...row,requester_user_id:null,source_text:value};
  expect(enc.decrypt({...typed,source_text_encrypted:enc.seal(typed,'source_text',mockEnv),encryption_version:2},'source_text',mockEnv)).toBe(value);
 }
 expect(()=>enc.seal({...row,source_text:undefined},'source_text',mockEnv)).toThrow();
 expect(()=>enc.seal({...row,source_text:'x'.repeat(enc.MAX_BODY_BYTES+1)},'source_text',mockEnv)).toThrow();
 expect(()=>enc.decrypt(sealed,'source_text',{...mockEnv,OXSTEED_KEK:'9'.repeat(64)})).toThrow();
});
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual PostgreSQL request insert, scoped paginated history, status/cache key, typed null, guest unlink, owner proof and rollback',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz);');
  const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  await pg.exec(file('275_translation_platform.sql'));
  const migration=file('20261227045400_translation_request_content_envelopes.sql');await pg.exec(migration);await pg.exec(migration);
  for(const u of [alice,bob,unrelated,erased])await pg.query('INSERT INTO users(id) VALUES($1)',[u]);
  const queries=[];db.query.mockImplementation((sql,p)=>{queries.push(sql);return pg.query(sql,p);});
  mockTransaction=(_,fn)=>pg.transaction(fn);mockReadEnv=mockEnv;
  const create=(owner,sourceText,normalizedSourceText,extras={})=>repo.createTranslationRequest({requesterUserId:owner,sourceText,normalizedSourceText,sourceLanguage:'en',targetLanguage:'ar',...extras});
  mockStage=true;mockStrict=true;
  const a=await create(alice,row.source_text,row.normalized_source_text),zero=await create(alice,'',null,{requestType:'legacy_batch'}),
    b=await create(bob,null,'',{requestType:'batch'}),guest=await create(null,'guest fixture','guest fixture');
  const get=(owner,limit=25,offset=0)=>repo.listTranslationHistory({requesterUserId:owner,limit,offset});
  const ah=await get(alice);expect(ah.total).toBe(2);expect(ah.items.find(x=>x.id===a).sourceText).toBe(row.source_text);
  expect(ah.items.find(x=>x.id===zero).sourceText).toBe('');
  expect((await get(bob)).items[0].sourceText).toBeNull();
  expect((await get(unrelated)).items).toEqual([]);expect((await get(null)).items).toEqual([]);
  expect((await get(alice,1,99))).toMatchObject({items:[],total:2,limit:1,offset:99});
  expect(ah.items.every(x=>!('normalizedSourceText' in x)&&!Object.keys(x).some(k=>k.startsWith('_request_body_')))).toBe(true);
  expect(queries.filter(s=>s.includes('FROM translation_requests')&&s.includes('SELECT')).every(s=>!s.includes('source_text AS "sourceText"'))).toBe(true);
  const lookupKey='translation-platform:v2:translation:'+'b'.repeat(64);
  await repo.completeTranslationRequest(a,{cacheKey:lookupKey,cached:true,status:'cached',provider:'synthetic',model:'fixture'});
  await repo.failTranslationRequest(b,{errorCode:'fixture_failure',errorMessage:'fixture only'});
  expect((await get(alice)).items.find(x=>x.id===a)).toMatchObject({status:'cached',cached:true,sourceText:row.source_text});
  expect((await get(bob)).items[0]).toMatchObject({status:'failed',sourceText:null});
  const saved=await repo.saveTranslation({translationRequestId:a,normalizedSourceText:row.normalized_source_text,sourceLanguage:'en',targetLanguage:'ar',
    translatedText:'fixture translated',cacheKey:lookupKey});
  expect(await repo.getTranslationForRequester(saved.id,alice)).not.toBeNull();
  expect(await repo.getTranslationForRequester(saved.id,bob)).toBeNull();
  await pg.exec("CREATE FUNCTION reject_translation_request_shadow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic'; END $$; CREATE TRIGGER reject_translation_request_shadow BEFORE INSERT ON translation_request_content_envelopes FOR EACH ROW EXECUTE FUNCTION reject_translation_request_shadow();");
  await expect(create(alice,'not committed','not committed')).rejects.toThrow();
  expect((await get(alice)).total).toBe(2);
  await pg.exec('DROP TRIGGER reject_translation_request_shadow ON translation_request_content_envelopes;');
  mockStage=false;
  const historical=await create(null,'historical unknown','historic'),oldOwn=await create(alice,'legacy retained','legacy'),
    erasedId=await create(erased,'must not read','secret');
  mockStage=true;
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[erased]);
  await expect(get(alice)).rejects.toThrow();
  mockStrict=false;expect((await get(alice)).items.find(x=>x.id===oldOwn).sourceText).toBe('legacy retained');mockStrict=true;
  const ownerQueries=[];
  const owner={db:pg,transaction:(database,fn)=>database.transaction(client=>fn({query:(sql,p)=>{ownerQueries.push({sql,p});return client.query(sql,p);}})),env:mockEnv};
  expect(await enc.ownerRun({...owner,mode:'backfill'})).toMatchObject({staged:1,nullOwnerBlocked:1,erasedBlocked:1});
  expect(ownerQueries.filter(x=>x.sql.includes('octet_length(source_text)')).map(x=>x.p[0])).toEqual([oldOwn]);
  expect(await enc.ownerRun({...owner,mode:'verify'})).toMatchObject({verified:4,nullOwnerVerified:1,nullOwnerBlocked:1,erasedBlocked:1});
  expect(await enc.ownerRun({...owner,mode:'verify',env:rotated})).toMatchObject({activeKeyMismatch:5,nullOwnerBlocked:1,erasedBlocked:1});
  expect(await enc.ownerRun({...owner,mode:'rotate',env:rotated})).toMatchObject({rotated:4,nullOwnerRotated:1,nullOwnerBlocked:1,erasedBlocked:1});
  mockReadEnv=rotated;
  expect((await get(alice)).items.find(x=>x.id===oldOwn).sourceText).toBe('legacy retained');
  // Old writer update invalidates entire shadow; no stale raw DTO.
  await pg.query('UPDATE translation_requests SET normalized_source_text=normalized_source_text WHERE id=$1',[zero]);
  await expect(get(alice)).rejects.toThrow();
  expect(await enc.ownerRun({...owner,mode:'backfill',env:rotated})).toMatchObject({staged:1,nullOwnerBlocked:1,erasedBlocked:1});
  // Corrupt normalized text blocks whole page, even though it is not a DTO field.
  await pg.query('UPDATE translation_request_content_envelopes SET normalized_source_text_encrypted=source_text_encrypted WHERE request_id=$1',[zero]);
  await expect(get(alice)).rejects.toThrow();expect((await get(bob)).items[0].sourceText).toBeNull();
  expect(await enc.ownerRun({...owner,mode:'verify',env:rotated})).toMatchObject({failed:1});
  // User unlink invalidates owner-bound shadows, not legacy request retention.
  await pg.query('DELETE FROM users WHERE id=$1',[alice]);
  expect((await get(alice)).items).toEqual([]);expect((await get(null)).items).toEqual([]);
  expect(await repo.getTranslationForRequester(saved.id,alice)).toBeNull();
  const after=await enc.ownerRun({...owner,mode:'backfill',env:rotated});expect(after.nullOwnerBlocked).toBe(4);
  expect((await pg.query('SELECT requester_user_id,source_text FROM translation_requests WHERE id=$1',[a])).rows[0]).toMatchObject({requester_user_id:null,source_text:row.source_text});
  expect((await pg.query('SELECT 1 FROM translation_request_content_envelopes WHERE request_id=$1',[a])).rows).toHaveLength(0);
  expect((await pg.query('SELECT 1 FROM translation_requests WHERE id=$1',[historical])).rows).toHaveLength(1);
  expect((await pg.query('SELECT 1 FROM translation_requests WHERE id=$1',[erasedId])).rows).toHaveLength(1);
  await pg.query('DELETE FROM translation_requests WHERE id=$1',[guest]);
  expect((await pg.query('SELECT 1 FROM translation_request_content_envelopes WHERE request_id=$1',[guest])).rows).toHaveLength(0);
  const oversized=await pg.query("INSERT INTO translation_requests(id,requester_user_id,source_text) VALUES($1,$2,repeat('x',$3)) RETURNING id",[uuid(90),bob,enc.MAX_BODY_BYTES+1]);
  expect(await enc.ownerRun({...owner,mode:'backfill',env:rotated})).toMatchObject({oversizeBlocked:1,staged:0});
  expect((await pg.query('SELECT octet_length(source_text) AS bytes FROM translation_requests WHERE id=$1',[oversized.rows[0].id])).rows[0].bytes).toBe(enc.MAX_BODY_BYTES+1);
 }finally{mockStage=false;mockStrict=false;await pg.close();}
},60000);
