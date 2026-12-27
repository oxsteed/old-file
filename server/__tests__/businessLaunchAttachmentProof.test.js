'use strict';
const {Readable}=require('node:stream');
const {createHash}=require('node:crypto');
const keyring=require('../utils/encryptionKeyring');
const proof=require('../security/businessLaunchAttachmentProof');
const p=proof.testOnly;
const requestId='11111111-1111-4111-8111-111111111111',id='22222222-2222-4222-8222-222222222222';
const applicant='33333333-3333-4333-8333-333333333333',consultant='44444444-4444-4444-8444-444444444444';
const admin='55555555-5555-4555-8555-555555555555',other='66666666-6666-4666-8666-666666666666';
const source='business-launch/private/'+requestId+'/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf';
const shadow='private/encrypted-business-launch-attachments/'+'b'.repeat(64)+'.enc';
const bytes=Buffer.from('%PDF-1.4\nsynthetic only\n%%EOF');
const row={id,request_id:requestId,uploaded_by:applicant,storage_key:source,sha256:createHash('sha256').update(bytes).digest('hex'),
  content_type:'application/pdf',size_bytes:bytes.length,original_name:'fixture.pdf',visibility:'applicant_only',deleted_at:null,
  encrypted_storage_key:shadow,encrypted_payload_format:p.FORMAT,encrypted_at:'2026-12-27T15:00:00Z'};
const request={id:requestId,user_id:applicant,consultant_assigned_id:consultant};
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
function adapter(values){return {getObjectStream:jest.fn(async key=>{
  if(!values.has(key))throw Error('fixture missing');return Readable.from([values.get(key)]);
})};}
function objects(){return new Map([[source,bytes],[shadow,p.seal(bytes,row,shadow,env)]]);}
async function collect(stream){const items=[];for await(const chunk of stream)items.push(chunk);return Buffer.concat(items);}
test('source-off gates prevent integration/owner proof regardless of environment',async()=>{
  expect(proof.STAGE_BUSINESS_LAUNCH_ATTACHMENT).toBe(false);
  expect(proof.READ_BUSINESS_LAUNCH_ATTACHMENT).toBe(false);
  expect(proof.OWNER_BUSINESS_LAUNCH_ATTACHMENT_PROOF).toBe(false);
  await expect(proof.ownerProof()).rejects.toThrow('proof unavailable');
});
test('native uploads envelope binds exact immutable case/row/source/digest/locator metadata; no plaintext content',()=>{
  const envelope=p.seal(bytes,row,shadow,env);
  expect(envelope.toString()).not.toContain('synthetic only');
  expect(p.open(envelope,row,shadow,env).bytes).toEqual(bytes);
  for(const changed of [{id:other},{request_id:other},{uploaded_by:consultant},{original_name:'another.pdf'},
    {sha256:'a'.repeat(64)},{content_type:'image/png'},{storage_key:source.replace('aaaa','cccc')}]) {
    expect(()=>p.open(envelope,{...row,...changed},shadow,env)).toThrow('proof unavailable');
  }
  expect(()=>p.open(envelope,row,shadow.replace('bbbb','cccc'),env)).toThrow('proof unavailable');
  expect(()=>p.seal(bytes,{...row,storage_key:'public-uploads/fixture.pdf'},shadow,env)).toThrow();
  expect(()=>p.seal(Buffer.alloc(bytes.length),row,shadow,env)).toThrow();
  expect(()=>p.seal(bytes,{...row,size_bytes:p.MAX_FILE_BYTES+1},shadow,env)).toThrow();
  expect(()=>p.seal(bytes,row,shadow,{ENCRYPTION_KEY:legacy})).toThrow();
});
test('complete synthetic owner source proof reads both copies, reports no locators, never marks activation ready',async()=>{
  const s=adapter(objects());
  expect(await p.verifyRow({row,adapter:s,env})).toEqual({state:'authenticatedCurrent',activationReady:false});
  expect(s.getObjectStream).toHaveBeenCalledTimes(2);
  expect(await p.verifyRow({row:{...row,encrypted_storage_key:null},adapter:s,env})).toEqual({state:'missing',activationReady:false});
  expect(s.getObjectStream).toHaveBeenCalledTimes(2);
  expect(await p.verifyRow({row:{...row,deleted_at:new Date()},adapter:s,env})).toEqual({state:'retentionUnresolved',activationReady:false});
  expect(s.getObjectStream).toHaveBeenCalledTimes(2);
});
test('corrupt ciphertext, wrong source digest, missing object and retired key fail readiness',async()=>{
  let values=objects();values.set(source,Buffer.alloc(bytes.length));
  expect(await p.verifyRow({row,adapter:adapter(values),env})).toMatchObject({state:'invalid'});
  values=objects();values.set(shadow,Buffer.from('not authenticated'));
  expect(await p.verifyRow({row,adapter:adapter(values),env})).toMatchObject({state:'invalid'});
  values=objects();values.delete(shadow);
  expect(await p.verifyRow({row,adapter:adapter(values),env})).toMatchObject({state:'invalid'});
  const rotated=fixture.map(k=>k.purpose==='uploads'&&k.status==='active'?{...k,status:'retired'}:k);
  const keyId='uploads-2026b';
  rotated.push({keyId,purpose:'uploads',status:'active',wrapped:keyring.wrapDek(Buffer.from(kek,'hex'),keyId,'uploads',Buffer.alloc(32,0x73))});
  const rotationEnv={...env,OXSTEED_DEK_KEYRING:JSON.stringify(rotated)};
  expect(await p.verifyRow({row,adapter:adapter(objects()),env:rotationEnv})).toMatchObject({state:'authenticatedRetired',activationReady:false});
});
test('strict content fixture authorizes before and after authenticated read, never reads legacy source',async()=>{
  const s=adapter(objects());
  const current={row,request,actor:{id:applicant}};
  const loadCurrent=jest.fn(async()=>current);
  const stream=await p.authorizedFixtureContent({attachmentId:id,loadCurrent,adapter:s,env});
  expect(await collect(stream)).toEqual(bytes);expect(loadCurrent).toHaveBeenCalledTimes(2);
  expect(s.getObjectStream).toHaveBeenCalledTimes(1);expect(s.getObjectStream.mock.calls[0][0]).toBe(shadow);
  expect(p.canRead({...row,visibility:'internal'},request,{id:admin,isAdmin:true})).toBe(true);
});
test.each([
  ['stranger',{row,request,actor:{id:other}}],
  ['consultant-only mismatch',{row,request,actor:{id:consultant}}],
  ['deleted',{row:{...row,deleted_at:new Date()},request,actor:{id:applicant}}],
  ['wrong request',{row,request:{...request,id:other},actor:{id:applicant}}],
  ['missing ciphertext',{row:{...row,encrypted_storage_key:null},request,actor:{id:applicant}}]
])('strict content fixture rejects %s before storage read',async(_name,state)=>{
  const s=adapter(objects());
  await expect(p.authorizedFixtureContent({attachmentId:id,loadCurrent:async()=>state,adapter:s,env})).rejects.toThrow('proof unavailable');
  expect(s.getObjectStream).not.toHaveBeenCalled();
});
test.each([
  ['party reassignment',{row:{...row,visibility:'shared'},request:{...request,consultant_assigned_id:other},actor:{id:consultant}}],
  ['tombstone',{row:{...row,visibility:'shared',deleted_at:new Date()},request,actor:{id:consultant}}],
  ['visibility change',{row:{...row,visibility:'applicant_only'},request,actor:{id:consultant}}],
  ['shadow change',{row:{...row,visibility:'shared',encrypted_storage_key:shadow.replace('bbbb','cccc')},request,actor:{id:consultant}}]
])('strict content fixture does not expose stream after %s during read',async(_name,final)=>{
  const s=adapter(objects());
  const initial={row:{...row,visibility:'shared'},request,actor:{id:consultant}};
  const load=jest.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(final);
  await expect(p.authorizedFixtureContent({attachmentId:id,loadCurrent:load,adapter:s,env})).rejects.toThrow('proof unavailable');
  expect(s.getObjectStream).toHaveBeenCalledTimes(1);expect(load).toHaveBeenCalledTimes(2);
});
test('bounded adapter refuses oversized and hanging streams without fallback',async()=>{
  await expect(p.readBounded(adapter(new Map([[source,Buffer.alloc(20)]])),source,10)).rejects.toThrow();
  const s={getObjectStream:jest.fn(async()=>new Readable({read(){}}))};
  await expect(p.readBounded(s,source,10,{timeoutMs:20})).rejects.toThrow();
});
const PGLITE_MODULE=process.env.PRIVATE_UPLOAD_PROOF_PGLITE_MODULE;
(PGLITE_MODULE?test:test.skip)('prospective durable ledger survives rollback, uncertain commit, tombstone and parent cascade without authorizing removal',async()=>{
  // Deliberately fixture-only schema, no production migration or owner policy.
  // Each prospective object record exists independently of the business row.
  // No FK cascade is allowed on this ownership ledger.
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  const fs=require('node:fs'),path=require('node:path');
  const q=(sql,args)=>pg.query(sql,args);
  try{
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY);
      CREATE TABLE consulting_requests(id uuid PRIMARY KEY,user_id uuid,consultant_assigned_id uuid);
      INSERT INTO users VALUES ('${applicant}'),('${consultant}');
      INSERT INTO consulting_requests VALUES ('${requestId}','${applicant}','${consultant}');`);
    await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261116163000_business_launch_attachments.sql'),'utf8'));
    await pg.exec(`CREATE TABLE fixture_object_ownership(
      object_key text PRIMARY KEY, request_id uuid NOT NULL, attachment_id uuid NOT NULL,
      state text NOT NULL CHECK (state IN ('reserved','attached','retention_pending')),
      kind text NOT NULL CHECK (kind IN ('source','shadow'))
    );`);
    // Independent reservation commit occurs before any put; these rows are
    // outside the writer transaction and cannot be dropped by parent cascade.
    await q('INSERT INTO fixture_object_ownership VALUES ($1,$2,$3,\'reserved\',\'source\'),($4,$2,$3,\'reserved\',\'shadow\')',[source,requestId,id,shadow]);
    await q('BEGIN');
    await q('SELECT object_key FROM fixture_object_ownership WHERE attachment_id=$1 FOR UPDATE',[id]);
    await q("UPDATE fixture_object_ownership SET state='attached' WHERE attachment_id=$1",[id]);
    await q('ROLLBACK');
    expect((await q("SELECT count(*)::int AS n FROM fixture_object_ownership WHERE state='reserved'")).rows[0].n).toBe(2);
    // A successful/uncertain commit leaves exactly the same durable ownership
    // as ordinary success. A cleanup worker must check reference/ledger, not
    // decide based on whether the HTTP request observed COMMIT.
    await q('BEGIN');
    await q('SELECT object_key FROM fixture_object_ownership WHERE attachment_id=$1 FOR UPDATE',[id]);
    await q(`INSERT INTO business_launch_attachments(id,request_id,uploaded_by,storage_key,original_name,content_type,size_bytes,sha256,visibility)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[id,requestId,applicant,source,row.original_name,row.content_type,row.size_bytes,row.sha256,row.visibility]);
    await q("UPDATE fixture_object_ownership SET state='attached' WHERE attachment_id=$1",[id]);
    await q('COMMIT');
    expect((await q("SELECT count(*)::int AS n FROM fixture_object_ownership WHERE state='attached'")).rows[0].n).toBe(2);
    // Simulate existing parent's cascade without proving an erase authority.
    // Independent ownership survives; both keys must remain retention-pending,
    // not instantly become "orphan" deletion candidates.
    await q('UPDATE business_launch_attachments SET deleted_at=NOW() WHERE id=$1',[id]);
    await q('DELETE FROM consulting_requests WHERE id=$1',[requestId]);
    expect((await q('SELECT count(*)::int AS n FROM business_launch_attachments')).rows[0].n).toBe(0);
    await q(`UPDATE fixture_object_ownership f SET state='retention_pending'
      WHERE state='attached' AND NOT EXISTS (SELECT 1 FROM business_launch_attachments a WHERE a.id=f.attachment_id AND a.request_id=f.request_id AND a.deleted_at IS NULL)`);
    expect((await q("SELECT count(*)::int AS n FROM fixture_object_ownership WHERE state='retention_pending'")).rows[0].n).toBe(2);
    expect((await q("SELECT count(*)::int AS n FROM fixture_object_ownership WHERE state='reserved'")).rows[0].n).toBe(0);
    // The fixture deliberately has no delete-authorized transition or actual
    // provider deletion. Real retention policy/holds must supply that gate.
  }finally{await pg.close();}
},30000);
