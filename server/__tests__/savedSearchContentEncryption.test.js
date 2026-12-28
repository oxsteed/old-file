'use strict';
const fs=require('fs'),path=require('path');
const enc=require('../security/savedSearchContentEncryption');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const kek='8'.repeat(64);
const old=generateExplicitKeyring({newKekHex:kek,version:'savedold'});
const fresh=generateExplicitKeyring({newKekHex:kek,version:'savednew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...fresh])};
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const user=uuid(1),other=uuid(2),erased=uuid(3);
test('hard OFF; exact field, owner, row and version binding; no null fallback',async()=>{
 expect(enc.STAGE_SAVED_SEARCHES).toBe(false);
 expect(enc.READ_SAVED_SEARCHES).toBe(false);
 expect(enc.SAVED_SEARCH_CUTOVER_APPROVED).toBe(false);
 await expect(enc.ownerBatch({})).rejects.toMatchObject({code:'saved_search_encryption_stage_disabled'});
 const row={id:uuid(10),user_id:user,name:'العربية é',query:'',filters:{sender:'me'},created_at:'synthetic'};
 const sealed={...row,name_encrypted:enc.seal(row,'name',env),query_encrypted:enc.seal(row,'query',env),encryption_version:2};
 expect(enc.present(sealed,user,true,env)).toEqual({id:row.id,name:row.name,query:'',filters:row.filters,created_at:row.created_at});
 for(const changed of [{id:uuid(11)},{user_id:other},{name_encrypted:sealed.query_encrypted},{query_encrypted:null},{encryption_version:1}]){
  expect(()=>enc.present({...sealed,...changed},user,true,env)).toThrow();
 }
 expect(()=>enc.present(sealed,user,true,{...env,OXSTEED_KEK:'9'.repeat(64)})).toThrow();
 expect(()=>enc.seal({...row,query:null},'query',env)).toThrow();
 expect(enc.projection(true)).not.toMatch(/\bs\.(name|query)\b/);
});
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual disposable PostgreSQL concurrent request upsert, exact ownership/case, rollback, legacy trigger, corruption, rotation and cascade',async()=>{
 const {PGlite}=require(mod),pg=new PGlite();
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz);');
  const read=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
  const base=read('20261207150000_msg_search_tsvector_saved_searches.sql');
  await pg.exec(base.slice(base.indexOf('CREATE TABLE IF NOT EXISTS msg_saved_searches')));
  const migration=read('20261227043400_saved_search_content_envelopes.sql');
  await pg.exec(migration);await pg.exec(migration);
  for(const id of [user,other,erased])await pg.query('INSERT INTO users(id) VALUES($1)',[id]);
  const transaction=(database,fn)=>database.transaction(fn);
  const opts={stage:true,env,transaction};
  const save=(u,n,q,f={})=>enc.upsert(pg,[u,n,q,JSON.stringify(f)],opts);
  const [a,b]=await Promise.all([save(user,'Same','first'),save(user,'Same','last')]);
  expect(a.rows[0].id).toBe(b.rows[0].id);
  expect(a.rows[0].created_at).toEqual(b.rows[0].created_at);
  expect(a.rows[0].user_id).toBeUndefined();
  await save(other,'Same','foreign');
  await save(user,'same','',{sender:'me'});
  const list=await enc.readList(pg,user,{strict:true,env});
  expect(list).toHaveLength(2);
  expect(list.find(x=>x.name==='Same').query).toBe('last');
  expect(list.find(x=>x.name==='same').query).toBe('');
  expect((await enc.readList(pg,other,{strict:true,env}))[0].query).toBe('foreign');
  const target=a.rows[0].id;
  // Fail after conflict update: trigger invalidation and both original fields
  // roll back atomically when the shadow insert fails.
  await pg.exec("CREATE FUNCTION reject_saved_shadow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$; CREATE TRIGGER reject_saved_shadow BEFORE INSERT ON saved_search_content_envelopes FOR EACH ROW EXECUTE FUNCTION reject_saved_shadow();");
  await expect(save(user,'Same','not committed')).rejects.toThrow();
  expect((await enc.readList(pg,user,{strict:true,env})).find(x=>x.id===target).query).toBe('last');
  await pg.exec('DROP TRIGGER reject_saved_shadow ON saved_search_content_envelopes;');
  await enc.upsert(pg,[user,'Same','legacy','{}']);
  await expect(enc.readList(pg,user,{strict:true,env})).rejects.toThrow();
  expect((await enc.readList(pg,user)).find(x=>x.id===target).query).toBe('legacy');
  await enc.upsert(pg,[erased,'Old','historical','{}']);
  await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[erased]);
  const owner={db:pg,transaction,env};
  expect(await enc.ownerRun({...owner,mode:'backfill'})).toMatchObject({staged:1,erasedBlocked:1});
  expect(await enc.ownerRun({...owner,mode:'verify'})).toMatchObject({verified:3,erasedBlocked:1});
  expect(await enc.ownerRun({...owner,mode:'verify',env:rotated})).toMatchObject({activeKeyMismatch:3,erasedBlocked:1});
  expect(await enc.ownerRun({...owner,mode:'rotate',env:rotated})).toMatchObject({rotated:3,erasedBlocked:1});
  await pg.query('UPDATE saved_search_content_envelopes SET query_encrypted=name_encrypted WHERE saved_search_id=$1',[target]);
  await expect(enc.readList(pg,user,{strict:true,env:rotated})).rejects.toThrow();
  expect((await enc.readList(pg,other,{strict:true,env:rotated}))[0].query).toBe('foreign');
  expect(await enc.ownerRun({...owner,mode:'verify',env:rotated})).toMatchObject({failed:1,verified:2,erasedBlocked:1});
  expect((await pg.query('DELETE FROM msg_saved_searches WHERE user_id=$1 AND id=$2 RETURNING id',[other,target])).rows).toHaveLength(0);
  expect((await pg.query('DELETE FROM msg_saved_searches WHERE user_id=$1 AND id=$2 RETURNING id',[user,target])).rows).toHaveLength(1);
  expect((await pg.query('SELECT 1 FROM saved_search_content_envelopes WHERE saved_search_id=$1',[target])).rows).toHaveLength(0);
  await pg.query('DELETE FROM users WHERE id=$1',[other]);
  expect((await pg.query('SELECT 1 FROM saved_search_content_envelopes')).rows).toHaveLength(1);
 }finally{await pg.close();}
},60000);
