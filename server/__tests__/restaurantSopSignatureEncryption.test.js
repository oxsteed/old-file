'use strict';
const fs=require('fs'),path=require('path'),{Readable}=require('stream');
const encryption=require('../security/restaurantSopSignatureEncryption'),ring=require('../utils/encryptionKeyring');
const user='00000000-0000-4000-8000-000000000111',bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('synthetic non-signature')]);
const source='restaurants/21/sop-signatures/'+user+'/'+'a'.repeat(32)+'.png',shadow='private/encrypted-restaurant-sop-signatures/'+'b'.repeat(64)+'.enc';
const row={id:'5',restaurant_id:'21',sop_id:'9',sop_version:1,user_id:user,signature_storage_key:source,signature_size_bytes:bytes.length};
const kek='1'.repeat(64),old=ring.generateExplicitKeyring({newKekHex:kek,version:'fixtureold'}),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const next=ring.generateExplicitKeyring({newKekHex:kek,version:'fixturenew'}),rotated={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...next])};
test('literal OFF, exact row/restaurant/SOP/version/user/source/shadow/size AAD and actual PNG magic',async()=>{
 expect(encryption.STAGE_SOP_SIGNATURE).toBe(false);expect(encryption.READ_SOP_SIGNATURE).toBe(false);
 await expect(encryption.ownerBatch({})).rejects.toMatchObject({code:'sop_signature_encryption_stage_disabled'});
 const sealed=encryption.seal(bytes,row,shadow,env);
 expect(encryption.open(sealed,row,shadow,env)).toEqual(bytes);
 for(const diff of [{id:'6'},{restaurant_id:'22'},{sop_id:'10'},{sop_version:2},{user_id:user.replace('111','222')},{signature_storage_key:source.replace('a'.repeat(32),'c'.repeat(32))},{signature_size_bytes:bytes.length+1}]){
  expect(()=>encryption.open(sealed,{...row,...diff},shadow,env)).toThrow();
 }
 expect(()=>encryption.open(sealed,row,shadow.replace('b'.repeat(64),'d'.repeat(64)),env)).toThrow();
 expect(()=>encryption.seal(Buffer.alloc(bytes.length),row,shadow,env)).toThrow();
 expect(()=>encryption.open(sealed,row,shadow,{OXSTEED_KEK:kek})).toThrow();
});
const pgTest=process.env.PGLITE_MODULE?test:test.skip;
pgTest('actual additive migration, retained nonnull original only, NULL legacy acknowledgement unchanged, verify/rotate/corrupt fail closed',async()=>{
 const {PGlite}=require(process.env.PGLITE_MODULE),pg=new PGlite(),objects=new Map([[source,bytes]]),queued=new Set();
 const query=(sql,args)=>pg.query(sql,args),db={query};
 const storage={getObjectStream:async k=>objects.has(k)?Readable.from([objects.get(k)]):null,uploadFile:async(k,b)=>{expect(queued.has(k)).toBe(true);objects.set(k,b);return k;}};
 const queue=async(k,reason)=>{queued.add(k);await query("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,$2,now()+interval '1 day') ON CONFLICT(storage_key) DO UPDATE SET reason=excluded.reason",[k,reason]);return true;};
 const transaction=async(_,fn)=>{await query('BEGIN');try{const result=await fn(db);await query('COMMIT');return result;}catch(err){await query('ROLLBACK');throw err;}};
 try{
  await pg.exec('CREATE TABLE restaurant_sop_acknowledgements(id bigint PRIMARY KEY,restaurant_id bigint,sop_id bigint,sop_version integer,user_id uuid,signature_storage_key text);');
  for(const name of ['779_storage_deletion_queue.sql','20261227045800_restaurant_sop_signature_encryption.sql'])await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
  await query("INSERT INTO restaurant_sop_acknowledgements VALUES($1,$2,$3,$4,$5,$6),($7,$2,$3,$4,$5,NULL)",[row.id,row.restaurant_id,row.sop_id,row.sop_version,row.user_id,source,'6']);
  await expect(query("UPDATE restaurant_sop_acknowledgements SET signature_size_bytes=10 WHERE id=5")).rejects.toThrow();
  expect(await encryption.runBatch({db,transaction,storage,queue,env})).toMatchObject({totalRetained:'1',staged:1,failed:0});
  let current=(await query('SELECT * FROM restaurant_sop_acknowledgements WHERE id=5')).rows[0];
  expect(current.signature_size_bytes).toBe(bytes.length);
  expect((await query('SELECT signature_encrypted_storage_key FROM restaurant_sop_acknowledgements WHERE id=6')).rows[0].signature_encrypted_storage_key).toBeNull();
  const release=jest.fn(async()=>{}),stream=await encryption.downloadShadow({row:current,storage,env,authorizeRelease:release});const out=[];for await(const chunk of stream)out.push(chunk);expect(Buffer.concat(out)).toEqual(bytes);expect(release).toHaveBeenCalledTimes(1);
  expect(await encryption.runBatch({db,transaction,storage,queue,env:rotated,mode:'verify'})).toMatchObject({activeKeyMismatch:1});
  expect(await encryption.runBatch({db,transaction,storage,queue,env:rotated,mode:'rotate'})).toMatchObject({rotated:1,failed:0});
  expect(await encryption.runBatch({db,transaction,storage,queue,env:rotated,mode:'verify'})).toMatchObject({verified:1,failed:0});
  current=(await query('SELECT * FROM restaurant_sop_acknowledgements WHERE id=5')).rows[0];objects.set(current.signature_encrypted_storage_key,Buffer.from('corrupt'));
  expect(await encryption.runBatch({db,transaction,storage,queue,env:rotated,mode:'verify'})).toMatchObject({failed:1});
  expect(objects.has(source)).toBe(true);
 }finally{await pg.close();}
},30000);
