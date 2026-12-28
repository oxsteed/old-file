'use strict';

jest.mock('file-type',()=>({fileTypeFromBuffer:async()=>({mime:'application/pdf'})}));
const crypto=require('node:crypto');
const fs=require('fs');
const path=require('path');
const {Readable}=require('node:stream');
const encryption=require('../security/franchiseApplicationDocumentEncryption');
const ring=require('../utils/encryptionKeyring');

const kek='1'.repeat(64);
const oldRing=ring.generateExplicitKeyring({newKekHex:kek,version:'fixtureold'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(oldRing)};
const newRing=ring.generateExplicitKeyring({newKekHex:kek,version:'fixturenew'});
const rotatedEnv={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify([...oldRing.map(k=>({...k,status:'retired'})),...newRing])};
const bytes=Buffer.from([0,255,43,0,118,128,42]);
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const row={id:uuid(1),application_id:uuid(2),category:'identity',file_name:'fixture.pdf',uploaded_by:uuid(3),file_size_bytes:String(bytes.length),
  mime_type:'application/pdf',storage_key:'franchise-documents/'+uuid(2)+'/'+'a'.repeat(32)+'.pdf'};
const key='private/encrypted-franchise-application-documents/'+'b'.repeat(64)+'.enc';
const sealedRow={...row,encrypted_storage_key:key,encrypted_payload_format:encryption.FORMAT,encrypted_at:new Date()};
function provider(initial=[[row.storage_key,bytes]]) {
  const objects=new Map(initial);
  return {objects, uploadFile:jest.fn(async(k,value)=>{objects.set(k,Buffer.from(value));return k;}),
    getObjectStream:jest.fn(async k=>objects.has(k)?Readable.from([objects.get(k)]):null)};
}
async function collect(stream){const out=[];for await(const chunk of stream)out.push(chunk);return Buffer.concat(out);}

test('literal off gates, explicit uploads keyring, authentic binary and every context dimension',async()=>{
  expect(encryption.STAGE_FRANCHISE_APPLICATION_DOCUMENT).toBe(false);
  expect(encryption.READ_FRANCHISE_APPLICATION_DOCUMENT).toBe(false);
  await expect(encryption.ownerBatch({})).rejects.toMatchObject({code:'franchise_document_encryption_stage_disabled'});
  const sealed=encryption.seal(bytes,row,key,env);
  expect(sealed.toString()).toMatch(/^v2\.uploads-fixtureold\./);
  expect(encryption.open(sealed,row,key,env)).toEqual(bytes);
  expect(encryption.seal(bytes,row,key,env)).not.toEqual(sealed);
  for(const override of [{id:uuid(4)},{application_id:uuid(4)},{category:'financials'},{file_name:'other.pdf'},
    {file_size_bytes:bytes.length+1},{mime_type:'image/jpeg'},{storage_key:'franchise-documents/'+uuid(2)+'/'+'e'.repeat(32)+'.pdf'}]){
    expect(()=>encryption.open(sealed,{...row,...override},key,env)).toThrow();
  }
  expect(()=>encryption.open(sealed,row,key.replace('b'.repeat(64),'c'.repeat(64)),env)).toThrow();
  expect(()=>encryption.open(sealed,row,key,{OXSTEED_KEK:kek})).toThrow();
  const wrong={OXSTEED_KEK:'2'.repeat(64),OXSTEED_DEK_KEYRING:env.OXSTEED_DEK_KEYRING};
  expect(()=>encryption.open(sealed,row,key,wrong)).toThrow();
  const p=sealed.toString().split('.');
  const tag=Buffer.from(p[4],'base64url');tag[0]^=1;
  for(const parts of [[...p.slice(0,4),tag.toString('base64url')],[...p.slice(0,4),tag.subarray(0,4).toString('base64url')],
    [...p.slice(0,3),p[3]+'=',p[4]],['v1',...p.slice(1)]]){
    expect(()=>encryption.open(Buffer.from(parts.join('.')),row,key,env)).toThrow();
  }
});

test('actual 10 MiB bytes and canonical full envelope bound',()=>{
  const large=crypto.randomBytes(encryption.MAX_FILE_BYTES);
  const full={...row,file_size_bytes:large.length};
  const sealed=encryption.seal(large,full,key,env);
  expect(sealed.length).toBeLessThanOrEqual(encryption.MAX_ENVELOPE_BYTES);
  expect(encryption.open(sealed,full,key,env).equals(large)).toBe(true);
  expect(()=>encryption.seal(Buffer.alloc(large.length+1),{...full,file_size_bytes:large.length+1},key,env)).toThrow();
  const pieces=sealed.toString().split('.');
  expect(()=>encryption.open(Buffer.from([...pieces.slice(0,3),pieces[3]+'=',pieces[4]].join('.')),full,key,env)).toThrow();
});

test.each(['source','queue','reservation','put','corrupt','cas','success'])('strict staged writer tracks compensation and verifies retained bytes before CAS: %s',async type=>{
  const storage=provider(type==='source'?[[row.storage_key,Buffer.alloc(bytes.length)]]:undefined);
  const queued=new Set();
  const queue=jest.fn(async k=>{queued.add(k);return type!=='queue';});
  storage.uploadFile.mockImplementation(async(k,value)=>{
    expect(queued.has(k)).toBe(true);
    if(type==='put')throw new Error('synthetic put failure');
    storage.objects.set(k,type==='corrupt'?Buffer.from('corrupt'):value);
    return k;
  });
  const client={query:jest.fn(async(sql,p)=>{
    if(sql.startsWith('SET LOCAL'))return {};
    if(sql.includes('SELECT id FROM storage_deletion_queue')){expect(sql).toContain('FOR UPDATE');return {rows:type==='reservation'?[]:[{id:1}]};}
    expect(p.slice(2)).toEqual([encryption.FORMAT,row.application_id,row.category,row.storage_key]);
    return {rows:type==='cas'?[]:[{...row,encrypted_storage_key:p[1],encrypted_payload_format:p[2],encrypted_at:new Date()}]};
  })};
  const staged=encryption.stageShadow({row,bytes,client,storage,queue,env});
  if(type==='success'){
    const result=await staged;
    expect(result.storage_key).toBe(row.storage_key);
    const authorized=jest.fn(async()=>{});
    const stream=await encryption.downloadShadow({row:result,storage,env,authorizeRelease:authorized});
    expect(authorized).toHaveBeenCalledTimes(1);
    expect(await collect(stream)).toEqual(bytes);
  }else await expect(staged).rejects.toThrow();
  if(['source','queue','reservation'].includes(type))expect(storage.uploadFile).not.toHaveBeenCalled();
  if(['source','queue'].includes(type))expect(client.query).toHaveBeenCalledTimes(1);
  if(['reservation','put','corrupt'].includes(type))expect(client.query).toHaveBeenCalledTimes(2);
  expect(storage.objects.has(row.storage_key)).toBe(true);
});

test('full auth and durable authorization before stream; abort releases two-slot cap exactly once',async()=>{
  const sealed=encryption.seal(bytes,row,key,env);
  const storage=provider([[key,sealed]]);
  const release=jest.fn(async()=>{});
  await expect(encryption.downloadShadow({row:sealedRow,storage,env,authorizeRelease:async()=>{throw new Error('audit unavailable');}})).rejects.toThrow('audit unavailable');
  const corrupt=provider([[key,Buffer.from('corrupt')]]);
  await expect(encryption.downloadShadow({row:sealedRow,storage:corrupt,env,authorizeRelease:release})).rejects.toThrow();
  expect(release).not.toHaveBeenCalled();
  const badStream=Readable.from([Buffer.alloc(encryption.MAX_ENVELOPE_BYTES+1)]);
  await expect(encryption.downloadShadow({row:sealedRow,storage:{getObjectStream:async()=>badStream},env,authorizeRelease:release})).rejects.toThrow();
  expect(badStream.destroyed).toBe(true);
  const a=await encryption.downloadShadow({row:sealedRow,storage,env,authorizeRelease:release});
  const b=await encryption.downloadShadow({row:sealedRow,storage,env,authorizeRelease:release});
  await expect(encryption.downloadShadow({row:sealedRow,storage,env,authorizeRelease:release})).rejects.toMatchObject({code:'franchise_document_encryption_busy'});
  a.destroy();await new Promise(resolve=>a.once('close',resolve));
  const c=await encryption.downloadShadow({row:sealedRow,storage,env,authorizeRelease:release});
  expect(await collect(c)).toEqual(bytes);
  expect(await collect(b)).toEqual(bytes);
  expect(await collect(await encryption.downloadShadow({row:sealedRow,storage,env,authorizeRelease:release}))).toEqual(bytes);
});

const pglite=process.env.PGLITE_MODULE;
(pglite?test:test.skip)('actual migration all retained documents: missing/corrupt/retired generation and nullable uploader',async()=>{
  const {PGlite}=require(pglite),db=new PGlite();
  try{
    await db.exec('CREATE TABLE users(id uuid PRIMARY KEY);CREATE TABLE franchise_applications(id uuid PRIMARY KEY);');
    for(const name of ['20261124050000_group12_slice3a_franchise_interview_documents_followup.sql','779_storage_deletion_queue.sql','20261227043800_franchise_application_document_encryption.sql','20261227043800_franchise_application_document_encryption.sql'])
      await db.exec(fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8'));
    await db.query('INSERT INTO users VALUES($1)',[row.uploaded_by]);await db.query('INSERT INTO franchise_applications VALUES($1)',[row.application_id]);
    const objects=provider(),source2=row.storage_key.replace('a'.repeat(32),'c'.repeat(32));objects.objects.set(source2,bytes);
    for(const [id,source,uploader] of [[row.id,row.storage_key,row.uploaded_by],[uuid(4),source2,null],[uuid(5),row.storage_key.replace('a'.repeat(32),'d'.repeat(32)),null]]) {
      await db.query("INSERT INTO franchise_application_documents(id,application_id,category,file_name,storage_key,mime_type,file_size_bytes,uploaded_by,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'rejected')",[id,row.application_id,row.category,row.file_name,source,row.mime_type,bytes.length,uploader]);
    }
    const queued=new Set();let activeTx;
    const queue=async(key,reason)=>{queued.add(key);await activeTx.query("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,$2,NOW()+interval '24 hours') ON CONFLICT(storage_key) DO UPDATE SET reason=EXCLUDED.reason",[key,reason]);return true;};
    const tx=(database,action)=>database.transaction(async client=>{activeTx=client;try{return await action(client);}finally{activeTx=null;}});
    const opts={db,transaction:tx,storage:objects,queue,env};
    expect(await encryption.runBatch({...opts,limit:1})).toMatchObject({totalRetained:'3',scanned:1,staged:1,nextAfterId:row.id});
    expect(await encryption.runBatch({...opts,afterId:row.id})).toMatchObject({scanned:2,staged:1,failed:1});
    expect(await encryption.runBatch({...opts,mode:'verify'})).toMatchObject({scanned:3,verified:2,missing:1});
    const {rows:[old]}=await db.query('SELECT * FROM franchise_application_documents WHERE id=$1',[row.id]);
    expect(queued.has(old.encrypted_storage_key)).toBe(true);
    await db.query('DELETE FROM users WHERE id=$1',[row.uploaded_by]);
    expect(await encryption.runBatch({...opts,mode:'verify'})).toMatchObject({verified:2,missing:1});
    await expect(db.query('UPDATE franchise_application_documents SET encrypted_storage_key=$1 WHERE id=$2',[old.encrypted_storage_key,uuid(4)])).rejects.toThrow();
    await expect(db.query('UPDATE franchise_application_documents SET encrypted_storage_key=$1 WHERE id=$2',[key,uuid(5)])).rejects.toThrow();
    expect(await encryption.runBatch({...opts,env:rotatedEnv,mode:'verify'})).toMatchObject({activeKeyMismatch:2,missing:1});
    expect(await encryption.runBatch({...opts,env:rotatedEnv,mode:'rotate'})).toMatchObject({rotated:2,missing:1});
    const {rows:[fresh]}=await db.query('SELECT * FROM franchise_application_documents WHERE id=$1',[row.id]);
    expect(fresh.storage_key).toBe(old.storage_key);expect(fresh.encrypted_storage_key).not.toBe(old.encrypted_storage_key);expect(queued.has(old.encrypted_storage_key)).toBe(true);
    expect(await encryption.runBatch({...opts,env:rotatedEnv,mode:'verify'})).toMatchObject({verified:2,missing:1});
    objects.objects.set(fresh.encrypted_storage_key,Buffer.from('tamper'));
    expect(await encryption.runBatch({...opts,env:rotatedEnv,mode:'verify'})).toMatchObject({failed:1,verified:1,missing:1});
    expect(objects.objects.get(row.storage_key)).toEqual(bytes);
  }finally{await db.close();}
},30000);
test('review state and nullable uploader changes do not invalidate immutable AAD; missing size does',()=>{
 const sealed=encryption.seal(bytes,row,key,env);
 expect(encryption.open(sealed,{...row,uploaded_by:null,status:'rejected'},key,env)).toEqual(bytes);
 expect(()=>encryption.open(sealed,{...row,file_size_bytes:null},key,env)).toThrow();
});
