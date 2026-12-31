'use strict';

// Source-proof only: do not call a real object store, identity provider or DB.
// These tests record the existing audience boundary the next encryption
// implementation must preserve, not proof of stored ciphertext.
// This suite checks actual transactional SQL boundaries against the
// mocked pool / disposable DB. Opt out of the global no-transaction shim.
jest.unmock('../utils/transaction');
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../utils/storage',()=>({
  uploadFile:jest.fn(),getSignedDownloadUrl:jest.fn(),deleteFile:jest.fn(),
  generateKey:jest.fn(),scopePracticeObjectKey:jest.fn(value=>value),normalizeStorageKey:jest.fn(value=>value),
}));
jest.mock('../services/storageCleanupService',()=>({enqueueStorageDeletion:jest.fn()}));
const storage=require('../utils/storage');
const cleanup=require('../services/storageCleanupService');
const controller=require('../controllers/businessLaunchAttachmentController');
const requestId='11111111-1111-4111-8111-111111111111';
const applicant='22222222-2222-4222-8222-222222222222';
const consultant='33333333-3333-4333-8333-333333333333';
const stranger='44444444-4444-4444-8444-444444444444';
const admin='55555555-5555-4555-8555-555555555555';
const attachment='66666666-6666-4666-8666-666666666666';
const key='business-launch/private/'+requestId+'/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.pdf';
const row={id:attachment,request_id:requestId,user_id:applicant,consultant_assigned_id:consultant,storage_key:key,uploaded_by:applicant,visibility:'shared'};
function req(id,role='customer',body={}){
  return {user:{id,role},params:{id:requestId,attachmentId:attachment},body,
    file:{buffer:Buffer.from('synthetic bytes'),originalname:'fixture.pdf',mimetype:'application/pdf',size:15}};
}
function res(){
  return {statusCode:200,body:null,headers:{},status(n){this.statusCode=n;return this;},
    json(value){this.body=value;return this;},set(k,v){this.headers[k]=v;return this;}};
}
beforeEach(()=>{
  resetMocks();jest.clearAllMocks();
  storage.getSignedDownloadUrl.mockResolvedValue('https://synthetic.invalid/opaque-fixture');
  storage.uploadFile.mockResolvedValue(key);
  storage.generateKey.mockReturnValue(key);
  cleanup.enqueueStorageDeletion.mockResolvedValue(true);
});
test.each([
  [applicant,'customer','shared',200],[applicant,'customer','applicant_only',200],
  [applicant,'customer','consultant_only',404],[applicant,'customer','internal',404],
  [consultant,'helper','shared',200],[consultant,'helper','consultant_only',200],
  [consultant,'helper','applicant_only',404],[consultant,'helper','internal',404],
  [stranger,'customer','shared',404],[admin,'super_admin','internal',200],
])('existing case authorization before provider selection: %s %s %s => %s',async(id,role,visibility,status)=>{
  mockQuery.mockResolvedValueOnce({rows:[{...row,visibility}]});
  if(status===200)mockQuery.mockResolvedValueOnce({rows:[{...row,visibility}]});
  const response=res();await controller.downloadAttachment(req(id,role),response);
  expect(response.statusCode).toBe(status);
  if(status===200){
    expect(storage.getSignedDownloadUrl).toHaveBeenCalledTimes(1);
    expect(storage.getSignedDownloadUrl).toHaveBeenCalledWith(key,900);
    expect(response.headers['Cache-Control']).toBe('private, no-store');
    expect(response.body).not.toHaveProperty('storage_key');
  }else expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
});
test.each([
  ['cross-case key',{storage_key:key.replace(requestId,stranger)}],
  ['external URL',{storage_key:'https://synthetic.invalid/'+key}],
  ['foreign practice key',{storage_key:'practice-worlds/'+stranger+'/'+key}],
])('denies %s before minting any URL',async(_,change)=>{
  mockQuery.mockResolvedValueOnce({rows:[{...row,...change}]});
  const response=res();await controller.downloadAttachment(req(applicant),response);
  expect(response.statusCode).toBe(404);expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
});
test.each([
  ['reassignment',{consultant_assigned_id:stranger}],
  ['visibility revocation',{visibility:'applicant_only'}],
  ['key replacement',{storage_key:key.replace('aaaa','bbbb')}],
  ['tombstone',null],
])('discards an unreleased signed URL after %s',async(_,change)=>{
  mockQuery.mockResolvedValueOnce({rows:[row]}).mockResolvedValueOnce({rows:change?[{...row,...change}]:[]});
  const response=res();await controller.downloadAttachment(req(consultant,'helper'),response);
  expect(storage.getSignedDownloadUrl).toHaveBeenCalledTimes(1);
  expect(response.statusCode).toBe(404);expect(response.body).not.toHaveProperty('url');
});
test('deleted/missing attachments cannot mint a signed URL',async()=>{
  mockQuery.mockResolvedValueOnce({rows:[]});
  const response=res();await controller.downloadAttachment(req(applicant),response);
  expect(response.statusCode).toBe(404);expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls[0][0]).toMatch(/a\.deleted_at IS NULL/);
});
test.each([[applicant,'customer','internal'],[applicant,'customer','consultant_only'],[consultant,'helper','applicant_only'],[consultant,'helper','internal']])
('upload rejects unauthorized requested visibility before writing %s %s %s',async(actor,role,visibility)=>{
  mockQuery.mockResolvedValueOnce({rows:[{id:requestId,user_id:applicant,consultant_assigned_id:consultant}]});
  const response=res();await controller.uploadAttachment(req(actor,role,{visibility}),response);
  expect(response.statusCode).toBe(403);expect(storage.uploadFile).not.toHaveBeenCalled();
});
test('stranger upload is rejected before provider access and list redacts internal object locators',async()=>{
  mockQuery.mockResolvedValueOnce({rows:[{id:requestId,user_id:applicant,consultant_assigned_id:consultant}]});
  const response=res();await controller.uploadAttachment(req(stranger),response);
  expect(response.statusCode).toBe(404);expect(storage.uploadFile).not.toHaveBeenCalled();
  mockQuery.mockResolvedValueOnce({rows:[{id:requestId,user_id:applicant,consultant_assigned_id:consultant}]})
    .mockResolvedValueOnce({rows:[{...row,original_name:'fixture.pdf',content_type:'application/pdf',size_bytes:15}]});
  const listed=res();await controller.listAttachments(req(applicant),listed);
  expect(listed.statusCode).toBe(200);
  expect(JSON.stringify(listed.body)).not.toContain(key);
  expect(mockQuery.mock.calls.at(-1)[0]).toMatch(/visibility IN \('shared', 'applicant_only'\)/);
});
test('non-uploader party may not delete; uploader path atomically queues on its transaction client',async()=>{
  mockQuery.mockImplementation(async sql=>({rows:/SELECT a.id, a.storage_key/.test(sql)?[row]:[]}));
  const response=res();await controller.deleteAttachment(req(consultant,'helper'),response);
  expect(response.statusCode).toBe(403);expect(cleanup.enqueueStorageDeletion).not.toHaveBeenCalled();expect(storage.deleteFile).not.toHaveBeenCalled();
  const removed=res();await controller.deleteAttachment(req(applicant),removed);
  expect(removed.body).toEqual({deleted:true});
  expect(cleanup.enqueueStorageDeletion).toHaveBeenCalledWith(key,'business_launch_attachment_deleted',{client:expect.objectContaining({query:expect.any(Function)})});
  expect(storage.deleteFile).not.toHaveBeenCalled();
});
test('missing reservation / revoked current assignment cannot perform object put',async()=>{
  const parent={id:requestId,user_id:applicant,consultant_assigned_id:consultant};
  mockQuery.mockImplementation(async sql=>({rows:sql.includes('FROM consulting_requests')?[parent]:[]}));
  const collided=res();await controller.uploadAttachment(req(applicant),collided);
  expect(collided.statusCode).toBe(503);expect(storage.uploadFile).not.toHaveBeenCalled();
  mockQuery.mockImplementation(async sql=>{
    if(sql.includes('FROM consulting_requests'))return {rows:sql.includes('FOR SHARE')?[{...parent,user_id:stranger}]:[parent]};
    if(sql.includes('storage_deletion_queue'))return {rows:[{id:1}]};
    return {rows:[]};
  });
  const revoked=res();await controller.uploadAttachment(req(applicant),revoked);
  expect(revoked.statusCode).toBe(404);expect(storage.uploadFile).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.some(([sql])=>sql==='ROLLBACK')).toBe(true);
});
test('ambiguous commit refreshes only same durable reservation and never directly deletes',async()=>{
  const parent={id:requestId,user_id:applicant,consultant_assigned_id:consultant};
  mockQuery.mockImplementation(async sql=>{
    if(sql==='COMMIT')throw Error('synthetic lost reply');
    if(sql.includes('FROM consulting_requests'))return {rows:[parent]};
    if(sql.includes('storage_deletion_queue'))return {rows:[{id:1}]};
    if(sql.includes('INSERT INTO business_launch_attachments'))return {rows:[row]};
    return {rows:[]};
  });
  const result=res();await controller.uploadAttachment(req(applicant),result);
  expect(result.statusCode).toBe(500);
  expect(storage.uploadFile).toHaveBeenCalledWith(key,expect.any(Buffer),'application/pdf',expect.objectContaining({abortSignal:expect.anything()}));
  expect(storage.deleteFile).not.toHaveBeenCalled();
  expect(mockQuery.mock.calls.at(-1)[0]).toMatch(/UPDATE storage_deletion_queue[\s\S]*reason=\$2 AND deleted_at IS NULL/);
});
test('delete queue failure rolls back the tombstone transaction',async()=>{
  mockQuery.mockImplementation(async sql=>({rows:/SELECT a.id, a.storage_key/.test(sql)?[row]:[]}));
  cleanup.enqueueStorageDeletion.mockResolvedValue(false);
  const result=res();await controller.deleteAttachment(req(applicant),result);
  expect(result.statusCode).toBe(503);
  expect(mockQuery.mock.calls.at(-1)[0]).toBe('ROLLBACK');
  expect(storage.deleteFile).not.toHaveBeenCalled();
});
test('all eight previously implemented private upload families remain source-off',()=>{
  const stages=[
    ['staffDocumentUploadEncryption','STAGE_STAFF_DOCUMENT_ENCRYPTION','READ_STAFF_DOCUMENT_ENCRYPTION'],
    ['restaurantSupportAttachmentEncryption','STAGE_SUPPORT_ATTACHMENT_ENCRYPTION','READ_SUPPORT_ATTACHMENT_ENCRYPTION'],
    ['careerResumeEncryption','STAGE_CAREER_RESUME_ENCRYPTION','READ_CAREER_RESUME_ENCRYPTION'],
    ['accessRequestAttachmentEncryption','STAGE_ACCESS_REQUEST_ATTACHMENT','READ_ACCESS_REQUEST_ATTACHMENT'],
    ['foodWalletProofUploadEncryption','STAGE_FOOD_WALLET_LOAD_PROOF','READ_FOOD_WALLET_LOAD_PROOF'],
    ['lenderProofUploadEncryption','STAGE_LENDER_PROOF','READ_LENDER_PROOF'],
    ['creditDisputeEvidenceUploadEncryption','STAGE_CREDIT_DISPUTE_EVIDENCE','READ_CREDIT_DISPUTE_EVIDENCE'],
    ['franchiseApplicationDocumentEncryption','STAGE_FRANCHISE_APPLICATION_DOCUMENT','READ_FRANCHISE_APPLICATION_DOCUMENT'],
  ];
  for(const [module,writer,reader] of stages){
    const stage=require('../security/'+module);
    expect(stage[writer]).toBe(false);expect(stage[reader]).toBe(false);
  }
});
const PGLITE_MODULE=process.env.PRIVATE_UPLOAD_PROOF_PGLITE_MODULE;
(PGLITE_MODULE?test:test.skip)('proof-only actual SQL: case attachment authorization, tombstones and parent cascade expose cleanup integration boundary',async()=>{
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  const fs=require('node:fs'),path=require('node:path');
  try{
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY);
      CREATE TABLE consulting_requests(id uuid PRIMARY KEY,user_id uuid,consultant_assigned_id uuid);
      INSERT INTO users VALUES ('${applicant}'),('${consultant}'),('${admin}');
      INSERT INTO consulting_requests VALUES ('${requestId}','${applicant}','${consultant}');`);
    await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261116163000_business_launch_attachments.sql'),'utf8'));
    await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/779_storage_deletion_queue.sql'),'utf8'));
    mockQuery.mockImplementation(async(sql,args)=>{const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};});
    // The exact queue service is invoked only against the synthetic DB.
    const realCleanup=jest.requireActual('../services/storageCleanupService');
    cleanup.enqueueStorageDeletion.mockImplementation(realCleanup.enqueueStorageDeletion);
    storage.uploadFile.mockImplementation(async (storedKey)=>{
      expect(storedKey).toBe(key);
      const reservation=await pg.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[key]);
      expect(reservation.rows).toEqual([{reason:'business-launch-attachment-source-staged'}]);
      return storedKey;
    });
    const uploaded=res();await controller.uploadAttachment(req(applicant,'customer',{visibility:'applicant_only'}),uploaded);
    expect(uploaded.statusCode).toBe(201);const id=uploaded.body.attachment.id;
    expect(JSON.stringify(uploaded.body)).not.toContain(key);
    const byConsultant=req(consultant,'helper');byConsultant.params.attachmentId=id;
    const denied=res();await controller.downloadAttachment(byConsultant,denied);
    expect(denied.statusCode).toBe(404);expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
    const byOwner=req(applicant);byOwner.params.attachmentId=id;
    const read=res();await controller.downloadAttachment(byOwner,read);expect(read.statusCode).toBe(200);
    cleanup.enqueueStorageDeletion.mockResolvedValue(false);
    const failed=res();await controller.deleteAttachment(byOwner,failed);
    expect(failed.statusCode).toBe(503);
    expect((await pg.query('SELECT deleted_at FROM business_launch_attachments WHERE id=$1',[id])).rows[0].deleted_at).toBeNull();
    cleanup.enqueueStorageDeletion.mockImplementation(realCleanup.enqueueStorageDeletion);
    const removed=res();await controller.deleteAttachment(byOwner,removed);
    expect(removed.statusCode).toBe(200);
    expect((await pg.query('SELECT deleted_at FROM business_launch_attachments WHERE id=$1',[id])).rows[0].deleted_at).toBeTruthy();
    const deleted=res();await controller.downloadAttachment(byOwner,deleted);expect(deleted.statusCode).toBe(404);
    // Prove the schema's cascade physically removes the row independently
    // of the HTTP removal handler, so the future object lifecycle cannot be
    // safely implemented by only adding a shadow column to that handler.
    await pg.query('DELETE FROM consulting_requests WHERE id=$1',[requestId]);
    expect((await pg.query('SELECT count(*)::int AS n FROM business_launch_attachments')).rows[0].n).toBe(0);
    expect(cleanup.enqueueStorageDeletion).toHaveBeenCalledTimes(2);
    expect((await pg.query('SELECT reason FROM storage_deletion_queue WHERE storage_key=$1',[key])).rows[0].reason).toBe('business_launch_attachment_deleted');
  }finally{await pg.close();}
},30000);
