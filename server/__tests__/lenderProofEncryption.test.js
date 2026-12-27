'use strict';
// Jest's default mock always returns JPEG and its VM can't require the ESM package.
jest.mock('file-type',()=>({fileTypeFromBuffer:async bytes=>{
 const result=require('child_process').spawnSync(process.execPath,['-e',"require('file-type').fileTypeFromBuffer(require('fs').readFileSync(0)).then(x=>console.log(JSON.stringify(x||null)))"],{input:bytes,cwd:require('path').resolve(__dirname,'..'),encoding:'utf8'});
 if(result.status!==0)throw Error('synthetic MIME probe failed');
 return JSON.parse(result.stdout);
}}));
const fs=require('fs'),path=require('path'),{Readable}=require('stream');
const e=require('../security/lenderProofUploadEncryption'),ring=require('../utils/encryptionKeyring');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const bytes=Buffer.from('%PDF-1.4 fixture evidence'),source='lender-payment-proofs/'+uuid(1)+'/'+uuid(3)+'/'+'a'.repeat(32)+'.pdf',shadow='private/encrypted-lender-proofs/'+'b'.repeat(64)+'.enc';
const row={id:uuid(1),raise_id:uuid(2),lender_user_id:uuid(3),proof_storage_key:source,proof_mime_type:'application/pdf',proof_size_bytes:bytes.length};
const kek='1'.repeat(64),oldRing=ring.generateExplicitKeyring({newKekHex:kek,version:'fixtureold'}),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(oldRing)};
const nextRing=ring.generateExplicitKeyring({newKekHex:kek,version:'fixturenew'}),rotated={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([...oldRing.map(k=>({...k,status:'retired'})),...nextRing])};
test('hard off, exact immutable commitment, raise, lender, source and shadow AAD with actual type/size',async()=>{
 expect(e.STAGE_LENDER_PROOF).toBe(false);expect(e.READ_LENDER_PROOF).toBe(false);
 await expect(e.ownerBatch({})).rejects.toMatchObject({code:'lender_proof_encryption_stage_disabled'});
 const ciphertext=e.seal(bytes,row,shadow,env);
 expect(e.open(ciphertext,row,shadow,env)).toEqual(bytes);
 for(const diff of [{id:uuid(4)},{raise_id:uuid(4)},{lender_user_id:uuid(4)},{proof_storage_key:source.replace('a'.repeat(32),'c'.repeat(32))},{proof_mime_type:'image/jpeg'},{proof_size_bytes:bytes.length+1}]){
  expect(()=>e.open(ciphertext,{...row,...diff},shadow,env)).toThrow();
 }
 expect(()=>e.open(ciphertext,row,shadow.replace('b'.repeat(64),'d'.repeat(64)),env)).toThrow();
 expect(()=>e.open(ciphertext,row,shadow,{OXSTEED_KEK:kek})).toThrow();
 const tampered=Buffer.from(ciphertext);tampered[tampered.length-1]^=1;
 expect(()=>e.open(tampered,row,shadow,env)).toThrow();
});
const pgTest=process.env.PGLITE_MODULE?test:test.skip;
pgTest('actual additive schema, retained rows in every status, sniff real original, verify, rotate and corruption fail closed',async()=>{
 const {PGlite}=require(process.env.PGLITE_MODULE),pg=new PGlite(),objects=new Map([[source,bytes]]),queued=new Set();
 const query=(s,p)=>pg.query(s,p),db={query};
 const storage={getObjectStream:async k=>objects.has(k)?Readable.from([objects.get(k)]):null,uploadFile:async(k,b)=>{expect(queued.has(k)).toBe(true);objects.set(k,b);return k;}};
 const queue=async(k,reason)=>{queued.add(k);await query("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,$2,now()+interval '1 day') ON CONFLICT(storage_key) DO UPDATE SET reason=excluded.reason",[k,reason]);return true;};
 const transaction=async(_,fn)=>{await query('BEGIN');try{const result=await fn(db);await query('COMMIT');return result;}catch(err){await query('ROLLBACK');throw err;}};
 try{
  await pg.exec('CREATE TABLE lender_commitments(id uuid PRIMARY KEY,raise_id uuid,lender_user_id uuid,status text,proof_storage_key text);');
  for(const name of ['779_storage_deletion_queue.sql','20261227044600_lender_proof_upload_encryption.sql'])await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
  await query("INSERT INTO lender_commitments(id,raise_id,lender_user_id,status,proof_storage_key) VALUES($1,$2,$3,'cancelled',$4),($5,$2,$3,'active',NULL)",[row.id,row.raise_id,row.lender_user_id,source,uuid(5)]);
  await expect(query("UPDATE lender_commitments SET proof_mime_type='application/pdf' WHERE id=$1",[row.id])).rejects.toThrow();
  expect(await e.runBatch({db,transaction,storage,queue,env})).toMatchObject({totalRetained:'1',staged:1,failed:0});
  let current=(await query('SELECT * FROM lender_commitments WHERE id=$1',[row.id])).rows[0];
  expect(current).toMatchObject({proof_size_bytes:bytes.length,proof_mime_type:'application/pdf',status:'cancelled'});
  const release=jest.fn(async()=>{}),stream=await e.downloadShadow({row:current,storage,env,authorizeRelease:release});
  const out=[];for await(const chunk of stream)out.push(chunk);expect(Buffer.concat(out)).toEqual(bytes);expect(release).toHaveBeenCalledTimes(1);
  expect(await e.runBatch({db,transaction,storage,queue,env:rotated,mode:'verify'})).toMatchObject({activeKeyMismatch:1});
  expect(await e.runBatch({db,transaction,storage,queue,env:rotated,mode:'rotate'})).toMatchObject({rotated:1,failed:0});
  expect(await e.runBatch({db,transaction,storage,queue,env:rotated,mode:'verify'})).toMatchObject({verified:1,failed:0});
  current=(await query('SELECT * FROM lender_commitments WHERE id=$1',[row.id])).rows[0];
  objects.set(current.proof_encrypted_storage_key,Buffer.from('corrupt'));
  expect(await e.runBatch({db,transaction,storage,queue,env:rotated,mode:'verify'})).toMatchObject({failed:1});
  expect(objects.has(source)).toBe(true);
 }finally{await pg.close();}
},30000);
