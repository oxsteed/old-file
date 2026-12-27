'use strict';
const fs=require('fs'),path=require('path'),{Readable}=require('stream');
const encryption=require('../security/franchiseStandardSignatureEncryption'),ring=require('../utils/encryptionKeyring');
const user='00000000-0000-4000-8000-000000000111',bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.from('synthetic non-signature')]);
const source='franchise-standards/signatures/'+user+'/'+'a'.repeat(32)+'.png',shadow='private/encrypted-franchise-standard-signatures/'+'b'.repeat(64)+'.enc';
const row={id:'00000000-0000-4000-8000-000000000005',standard_id:'00000000-0000-4000-8000-000000000009',version:1,user_id:user,signature_storage_key:source,signature_size_bytes:bytes.length};
const kek='1'.repeat(64),old=ring.generateExplicitKeyring({newKekHex:kek,version:'fixtureold'}),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const next=ring.generateExplicitKeyring({newKekHex:kek,version:'fixturenew'}),rotated={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>({...k,status:'retired'})),...next])};
test('literal OFF, exact row/global-or-local standard/version/user/source/shadow/size AAD and actual PNG magic',async()=>{
 expect(encryption.STAGE_FRANCHISE_STANDARD_SIGNATURE).toBe(false);expect(encryption.READ_FRANCHISE_STANDARD_SIGNATURE).toBe(false);
 await expect(encryption.ownerBatch({})).rejects.toMatchObject({code:'franchise_standard_signature_encryption_stage_disabled'});
 const sealed=encryption.seal(bytes,row,shadow,env);
 expect(encryption.open(sealed,row,shadow,env)).toEqual(bytes);
 for(const diff of [{id:'00000000-0000-4000-8000-000000000006'},{standard_id:'00000000-0000-4000-8000-000000000010'},{version:2},{user_id:user.replace('111','222')},{signature_storage_key:source.replace('a'.repeat(32),'c'.repeat(32))},{signature_size_bytes:bytes.length+1}]){
  expect(()=>encryption.open(sealed,{...row,...diff},shadow,env)).toThrow();
 }
 expect(()=>encryption.open(sealed,row,shadow.replace('b'.repeat(64),'d'.repeat(64)),env)).toThrow();
 expect(()=>encryption.seal(Buffer.alloc(bytes.length),row,shadow,env)).toThrow();
 expect(()=>encryption.open(sealed,row,shadow,{OXSTEED_KEK:kek})).toThrow();
});
const pgTest=process.env.PGLITE_MODULE?test:test.skip;
pgTest('actual migration, all retained exact versions, owner-only backfill/verify/rotation and corruption',async()=>{
 const {PGlite}=require(process.env.PGLITE_MODULE),pg=new PGlite(),objects=new Map([[source,bytes]]),queued=new Set();
 const query=(sql,args)=>pg.query(sql,args),db={query};
 const storage={getObjectStream:async k=>objects.has(k)?Readable.from([objects.get(k)]):null,uploadFile:async(k,b)=>{expect(queued.has(k)).toBe(true);objects.set(k,b);return k;}};
 const queue=async(k,reason)=>{queued.add(k);await query("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,$2,now()+interval '1 day') ON CONFLICT(storage_key) DO UPDATE SET reason=excluded.reason",[k,reason]);return true;};
 const transaction=async(_,fn)=>{await query('BEGIN');try{const result=await fn(db);await query('COMMIT');return result;}catch(err){await query('ROLLBACK');throw err;}};
 try{
  await pg.exec('CREATE TABLE franchise_standard_acknowledgments(id uuid PRIMARY KEY,standard_id uuid,user_id uuid,version integer,signature_storage_key text NOT NULL);');
  for(const name of ['779_storage_deletion_queue.sql','20261227050000_franchise_standard_signature_encryption.sql'])await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
  await query('INSERT INTO franchise_standard_acknowledgments(id,standard_id,user_id,version,signature_storage_key) VALUES($1,$2,$3,$4,$5)',[row.id,row.standard_id,row.user_id,row.version,source]);
  await expect(query('UPDATE franchise_standard_acknowledgments SET signature_size_bytes=10 WHERE id=$1',[row.id])).rejects.toThrow();
  expect(await encryption.runBatch({db,transaction,storage,queue,env})).toMatchObject({totalRetained:'1',staged:1,failed:0});
  let current=(await query('SELECT * FROM franchise_standard_acknowledgments WHERE id=$1',[row.id])).rows[0];
  expect(current.signature_size_bytes).toBe(bytes.length);expect(encryption.open(objects.get(current.signature_encrypted_storage_key),current,current.signature_encrypted_storage_key,env)).toEqual(bytes);
  expect(await encryption.runBatch({db,transaction,storage,queue,env:rotated,mode:'verify'})).toMatchObject({activeKeyMismatch:1});
  expect(await encryption.runBatch({db,transaction,storage,queue,env:rotated,mode:'rotate'})).toMatchObject({rotated:1,failed:0});
  expect(await encryption.runBatch({db,transaction,storage,queue,env:rotated,mode:'verify'})).toMatchObject({verified:1,failed:0});
  current=(await query('SELECT * FROM franchise_standard_acknowledgments WHERE id=$1',[row.id])).rows[0];objects.set(current.signature_encrypted_storage_key,Buffer.from('corrupt'));
  expect(await encryption.runBatch({db,transaction,storage,queue,env:rotated,mode:'verify'})).toMatchObject({failed:1});
  expect(objects.has(source)).toBe(true);
 }finally{await pg.close();}
},30000);
test('no content download adapter and generic ciphertext signing blocked',async()=>{
 expect(encryption).not.toHaveProperty('downloadShadow');
 const source=fs.readFileSync(path.join(__dirname,'../routes/franchise.js'),'utf8');
 expect(source).not.toMatch(/router\.get\([^\n]*standards[^\n]*(?:signature|download)/i);
 const storage=require('../utils/storage');
 await expect(storage.getSignedDownloadUrl(shadow)).rejects.toThrow('Encrypted signature');
 expect(storage.verifyLocalDownloadSignature(shadow,Math.floor(Date.now()/1000)+60,'synthetic')).toBe(false);
});
