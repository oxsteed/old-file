'use strict';

// Synthetic SQL integration only. Requires an explicitly supplied local
// PGlite module; refuses a database URL and never loads the real DB/storage.
const test=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'), path=require('node:path');
const {isBusinessLaunchPrivateKey,isBusinessLaunchRequestKey,REASON}=require('../security/businessLaunchUploadReservation');
const request='11111111-1111-4111-8111-111111111111';
const owner='22222222-2222-4222-8222-222222222222';
const advisor='33333333-3333-4333-8333-333333333333';
const fakeKey='business-launch/private/'+request+'/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf';
test('canonical source key fence excludes URLs, foreign prefix and malformed keys',()=>{
  assert.equal(isBusinessLaunchPrivateKey(fakeKey),true);
  assert.equal(isBusinessLaunchRequestKey(fakeKey,request,v=>v),true);
  const practiceKey='practice-worlds/'+owner+'/'+fakeKey;
  assert.equal(isBusinessLaunchRequestKey(practiceKey,request,v=>'practice-worlds/'+owner+'/'+v),true);
  assert.equal(isBusinessLaunchRequestKey(practiceKey,request,v=>v),false);
  assert.equal(isBusinessLaunchRequestKey(fakeKey,advisor,v=>v),false);
  assert.equal(isBusinessLaunchRequestKey(fakeKey,request,v=>'practice-worlds/'+owner+'/'+v),false);
  assert.equal(isBusinessLaunchPrivateKey('practice-worlds/'+owner+'/'+fakeKey),true);
  for(const bad of ['https://fixture.invalid/'+fakeKey,'other/'+fakeKey,fakeKey+'?x=1',fakeKey.replace('.pdf','Xpdf'),fakeKey.replace(request,'../bad')])assert.equal(isBusinessLaunchPrivateKey(bad),false);
});
test('actual controller and cleanup queue use one durable source fence (disposable SQL)', async()=>{
  assert.ok(process.env.PRIVATE_UPLOAD_PROOF_PGLITE_MODULE,'provide explicit local PGlite module');
  assert.ok(!process.env.DATABASE_URL,'no external database URL is accepted');
  const {PGlite}=require(process.env.PRIVATE_UPLOAD_PROOF_PGLITE_MODULE),pg=new PGlite();
  let loseCommit=false, revokeAfterReserve=false;
  const db={query:async(sql,args)=>{
    const r=await pg.query(sql,args);
    if (revokeAfterReserve && sql.includes('INSERT INTO storage_deletion_queue')) {
      revokeAfterReserve=false;
      await pg.query('UPDATE consulting_requests SET user_id=$2 WHERE id=$1',[request,advisor]);
    }
    if (loseCommit && sql==='COMMIT') { loseCommit=false; throw Error('synthetic commit acknowledgement lost'); }
    return {...r,rowCount:r.affectedRows??r.rows.length};
  },connect:async()=>({query:db.query,release(){}})};
  const injected=[];
  function inject(relative,exports){
    const id=require.resolve(relative);
    injected.push([id,require.cache[id]]);
    require.cache[id]={id,filename:id,loaded:true,exports};
  }
  let writes=0,deletes=0,signs=0,afterSign=null,failQueue=false,nextKey=fakeKey;
  const logger={info(){},debug(){},warn(){},error(){}};
  const storage={
    generateKey:()=>nextKey,scopePracticeObjectKey:v=>v,normalizeStorageKey:v=>v,
    uploadFile:async(key,bytes,mime,opts)=>{
      assert.equal(key,nextKey);assert.ok(Buffer.isBuffer(bytes));assert.equal(mime,'application/pdf');assert.ok(opts.abortSignal);
      const row=(await pg.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[key])).rows[0];
      assert.equal(row.reason,REASON);writes++;return key;
    },
    getSignedDownloadUrl:async()=>{signs++;if(afterSign)await afterSign();return 'https://synthetic.invalid/opaque';},
    deleteFile:async()=>{deletes++}
  };
  const res=()=>({statusCode:200,body:null,headers:{},status(n){this.statusCode=n;return this},json(b){this.body=b;return this},set(k,v){this.headers[k]=v;return this}});
  const req=(id,attachmentId)=>({user:{id,role:'customer'},params:{id:request,attachmentId},body:{visibility:'applicant_only'},file:{buffer:Buffer.from('synthetic'),originalname:'fixture.pdf',mimetype:'application/pdf',size:9}});
  try{
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE consulting_requests(id uuid PRIMARY KEY,user_id uuid,consultant_assigned_id uuid);
      INSERT INTO users VALUES ('${owner}'),('${advisor}');
      INSERT INTO consulting_requests VALUES ('${request}','${owner}','${advisor}');`);
    for(const migration of ['779_storage_deletion_queue.sql','20261116163000_business_launch_attachments.sql']){
      await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',migration),'utf8'));
    }
    inject('../db',db);inject('../utils/logger',logger);inject('../utils/storage',storage);
    // Unrelated storage namespaces are unreachable in this exact fixture.
    for(const file of ['staffDocumentUploadEncryption','accessRequestAttachmentEncryption','foodWalletProofUploadEncryption','franchiseApplicationDocumentEncryption','creditDisputeEvidenceUploadEncryption','franchiseStandardSignatureEncryption','restaurantSopSignatureEncryption','restaurantSupportAttachmentEncryption','lenderProofUploadEncryption'])inject('../security/'+file,{});
    inject('../security/careerResumeEncryption',{isShadowKey:()=>false});
    inject('../services/careers/resumeReferences',{isCareerResumeQueue:()=>false,resumeReferenced:async()=>false});
    const cleanup=require('../services/storageCleanupService');
    const realEnqueue=cleanup.enqueueStorageDeletion;
    // Same actual queue service except deliberate fail injection for rollback.
    cleanup.enqueueStorageDeletion=(...args)=>failQueue?Promise.resolve(false):realEnqueue(...args);
    const controller=require('../controllers/businessLaunchAttachmentController');
    let response=res();await controller.uploadAttachment(req(owner),response);
    assert.equal(response.statusCode,201);assert.equal(writes,1);
    const attachment=response.body.attachment.id;
    assert.ok(!JSON.stringify(response.body).includes(fakeKey));
    response=res();await controller.downloadAttachment(req(advisor,attachment),response);assert.equal(response.statusCode,404);
    response=res();await controller.downloadAttachment(req(owner,attachment),response);assert.equal(response.statusCode,200);assert.equal(response.headers['Cache-Control'],'private, no-store');
    assert.equal(signs,1);
    // Actual stored pointer mismatch must never be passed to the signer.
    await pg.query('UPDATE business_launch_attachments SET storage_key=$2 WHERE id=$1',[attachment,fakeKey.replace(request,advisor)]);
    response=res();await controller.downloadAttachment(req(owner,attachment),response);assert.equal(response.statusCode,404);assert.equal(signs,1);
    await pg.query('UPDATE business_launch_attachments SET storage_key=$2 WHERE id=$1',[attachment,fakeKey]);
    // Reassignment/deletion can commit during asynchronous signer wait.
    // Re-read the exact committed row; token is never sent to the response.
    afterSign=async()=>await pg.query('UPDATE consulting_requests SET user_id=$2 WHERE id=$1',[request,advisor]);
    response=res();await controller.downloadAttachment(req(owner,attachment),response);assert.equal(response.statusCode,404);assert.equal(signs,2);assert.ok(!response.body.url);
    await pg.query('UPDATE consulting_requests SET user_id=$2 WHERE id=$1',[request,owner]);
    afterSign=async()=>await pg.query("UPDATE business_launch_attachments SET deleted_at=NOW(),deleted_by=$2 WHERE id=$1",[attachment,owner]);
    response=res();await controller.downloadAttachment(req(owner,attachment),response);assert.equal(response.statusCode,404);assert.equal(signs,3);assert.ok(!response.body.url);
    await pg.query('UPDATE business_launch_attachments SET deleted_at=NULL,deleted_by=NULL WHERE id=$1',[attachment]);afterSign=null;
    // The exact cleanup drain, made due synthetically, must keep the active row.
    await pg.query("UPDATE storage_deletion_queue SET not_before=clock_timestamp()-INTERVAL '1 minute' WHERE storage_key=$1",[fakeKey]);
    const result=await cleanup.processStorageDeletionQueue({limit:1});
    assert.equal(result.kept,1);assert.equal(deletes,0);
    // An enqueue failure rolls back the tombstone, not just the response.
    failQueue=true;response=res();await controller.deleteAttachment(req(owner,attachment),response);
    assert.equal(response.statusCode,503);
    assert.equal((await pg.query('SELECT deleted_at FROM business_launch_attachments WHERE id=$1',[attachment])).rows[0].deleted_at,null);
    failQueue=false;response=res();await controller.deleteAttachment(req(owner,attachment),response);
    assert.equal(response.statusCode,200);
    const queued=(await pg.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[fakeKey])).rows;
    assert.deepEqual(queued,[{reason:'business_launch_attachment_deleted'}]);
    response=res();await controller.downloadAttachment(req(owner,attachment),response);assert.equal(response.statusCode,404);
    response=res();await controller.deleteAttachment(req(owner,attachment),response);assert.equal(response.statusCode,404);
    assert.equal(deletes,0);
    // Actual committed SQL with a lost acknowledgement must leave the
    // durable source plus its reservation; never delete on catch.
    nextKey=fakeKey.replace('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb');
    loseCommit=true;response=res();await controller.uploadAttachment(req(owner),response);
    assert.equal(response.statusCode,500);assert.equal(writes,2);assert.equal(deletes,0);
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM business_launch_attachments WHERE storage_key=$1 AND deleted_at IS NULL',[nextKey])).rows[0].n,1);
    assert.equal((await pg.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[nextKey])).rows[0].reason,REASON);
    // Current case ownership revoked between initial authorization and
    // durable reservation: deny before invoking the object writer.
    nextKey=fakeKey.replace('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','cccccccccccccccccccccccccccccccc');
    revokeAfterReserve=true;response=res();await controller.uploadAttachment(req(owner),response);
    assert.equal(response.statusCode,404);assert.equal(writes,2);
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM business_launch_attachments WHERE storage_key=$1',[nextKey])).rows[0].n,0);
    assert.equal((await pg.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[nextKey])).rows[0].reason,REASON);
  } finally {
    for(const [id,previous] of injected.reverse()) { if(previous)require.cache[id]=previous;else delete require.cache[id]; }
    await pg.close();
  }
});
