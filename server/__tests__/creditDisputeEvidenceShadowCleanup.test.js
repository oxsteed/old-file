'use strict';

jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../utils/storage',()=>({deleteFile:jest.fn(),normalizeStorageKey:key=>key,listEncryptedCreditEvidenceShadowPage:jest.fn(),listCreditEvidenceSourcePage:jest.fn(),listKeysByPrefix:jest.fn(async()=>[])}));
jest.mock('../security/creditDisputeEvidenceUploadEncryption',()=>({...jest.requireActual('../security/creditDisputeEvidenceUploadEncryption')}));
const db=require('../db'),storage=require('../utils/storage');
const guard=require('../security/creditDisputeEvidenceUploadEncryption');
const {processStorageDeletionQueue,sweepEncryptedCreditEvidenceShadows,sweepCreditEvidenceSourceOrphans,sweepOrphanedProfileMedia}=require('../services/storageCleanupService');
const key=c=>'private/encrypted-credit-dispute-evidence/'+c.repeat(64)+'.enc';

test('both retained legacy and shadow keys are protected even with hard-OFF gates; failed reference lookup retries',async()=>{
  const original='credit-dispute-evidence/'+'a'.repeat(32)+'.pdf',live=key('a'),orphan=key('b'),unknown=key('c');
  db.query.mockImplementation(async(sql,p)=>{
    if(sql.includes('SELECT id, storage_key, attempts'))return {rows:[original,live,orphan,unknown].map((storage_key,i)=>({id:i+1,storage_key}))};
    if(sql.includes('SELECT id, storage_key, reason FROM storage_deletion_queue')){expect(sql).toContain('FOR UPDATE');return {rows:[{id:p[0],storage_key:p[1]}]};}
    if(sql.includes('FROM oxsteed_credit_dispute_evidence')){
      expect(sql).toContain('storage_key=$1 OR encrypted_storage_key=$1');
      if(p[0]===unknown)throw new Error('synthetic check unavailable');
      return {rows:[original,live].includes(p[0])?[{}]:[]};
    }
    return {rows:[]};
  });
  expect(guard.STAGE_CREDIT_DISPUTE_EVIDENCE).toBe(false);
  expect(await processStorageDeletionQueue()).toEqual({scanned:4,kept:2,deleted:1,failed:1});
  expect(storage.deleteFile).toHaveBeenCalledTimes(1);
  expect(storage.deleteFile).toHaveBeenCalledWith(orphan);
});

test('hard-OFF does not scan; aged exact page only, live and pending keys safe, failure does not advance',async()=>{
  jest.clearAllMocks();
  const old=new Date(Date.now()-48*3600*1000),live=key('a'),orphan=key('b'),recent=key('c'),unknown=key('d'),pending=key('e');
  storage.listEncryptedCreditEvidenceShadowPage.mockResolvedValue({objects:[
    {key:live,lastModified:old},{key:orphan,lastModified:old},{key:recent,lastModified:new Date()},
    {key:unknown,lastModified:null},{key:pending,lastModified:old},{key:'private/encrypted-credit-dispute-evidence/invalid',lastModified:old}
  ],nextCursor:'s3:next'});
  await sweepOrphanedProfileMedia({limit:6});
  expect(storage.listEncryptedCreditEvidenceShadowPage).not.toHaveBeenCalled();
  guard.STAGE_CREDIT_DISPUTE_EVIDENCE=true;
  db.query.mockImplementation(async(sql,p)=>{
    if(sql.includes('FROM storage_deletion_queue WHERE storage_key='))return {rows:p[0]===pending?[{}]:[]};
    if(sql.includes('FROM oxsteed_credit_dispute_evidence'))return {rows:p[0]===live?[{}]:[]};
    return {rows:[]};
  });
  try {
    expect(await sweepOrphanedProfileMedia({limit:6})).toEqual({scanned:6,queued:1});
    expect(storage.listEncryptedCreditEvidenceShadowPage).toHaveBeenCalledWith({limit:6,cursor:null});
    expect(db.query.mock.calls.filter(([sql])=>sql.includes('INSERT INTO storage_deletion_queue')).at(-1)[1])
      .toEqual([orphan,'credit-dispute-evidence-shadow-orphan',168]);
    const later=key('f');
    storage.listEncryptedCreditEvidenceShadowPage.mockResolvedValueOnce({objects:[{key:later,lastModified:old}],nextCursor:null});
    await sweepOrphanedProfileMedia({limit:6});
    expect(storage.listEncryptedCreditEvidenceShadowPage).toHaveBeenLastCalledWith({limit:6,cursor:'s3:next'});
    expect(db.query.mock.calls.filter(([sql])=>sql.includes('INSERT INTO storage_deletion_queue')).at(-1)[1][0]).toBe(later);
    storage.listEncryptedCreditEvidenceShadowPage.mockRejectedValueOnce(new Error('synthetic provider failure'));
    expect(await sweepEncryptedCreditEvidenceShadows({limit:5,cursor:'s3:owner'})).toMatchObject({failed:true,nextCursor:'s3:owner'});
    expect(storage.deleteFile).not.toHaveBeenCalled();
  }finally{guard.STAGE_CREDIT_DISPUTE_EVIDENCE=false;}
});

test('original orphan inventory is owner-only, exact prefix and age, and never auto scanned or directly deleted',async()=>{
  jest.clearAllMocks();
  const source=c=>'credit-dispute-evidence/'+c.repeat(32)+'.pdf';
  const old=new Date(Date.now()-72*3600*1000);
  const live=source('a'),orphan=source('b'),pending=source('c'),recent=source('d'),foreign=key('e');
  storage.listCreditEvidenceSourcePage.mockResolvedValue({objects:[
    {key:live,lastModified:old},{key:orphan,lastModified:old},{key:pending,lastModified:old},
    {key:recent,lastModified:new Date()},{key:source('e'),lastModified:null},{key:foreign,lastModified:old},
    {key:'credit-dispute-evidence/not-generated.pdf',lastModified:old}
  ],nextCursor:'s3:source-page-2'});
  expect(await sweepCreditEvidenceSourceOrphans({limit:7})).toMatchObject({skipped:true});
  expect(storage.listCreditEvidenceSourcePage).not.toHaveBeenCalled();
  guard.STAGE_CREDIT_DISPUTE_EVIDENCE=true;
  db.query.mockImplementation(async(sql,p)=>{
    if(sql.includes('FROM storage_deletion_queue WHERE storage_key='))return {rows:p[0]===pending?[{}]:[]};
    if(sql.includes('FROM oxsteed_credit_dispute_evidence'))return {rows:p[0]===live?[{}]:[]};
    return {rows:[]};
  });
  try{
    storage.listEncryptedCreditEvidenceShadowPage.mockResolvedValueOnce({objects:[],nextCursor:null});
    await sweepOrphanedProfileMedia({limit:7});
    expect(storage.listCreditEvidenceSourcePage).not.toHaveBeenCalled();
    expect(await sweepCreditEvidenceSourceOrphans({limit:7})).toEqual({scanned:7,queued:1,nextCursor:'s3:source-page-2',failed:false});
    expect(db.query.mock.calls.filter(([sql])=>sql.includes('INSERT INTO storage_deletion_queue')).at(-1)[1])
      .toEqual([orphan,'credit-dispute-evidence-source-orphan',168]);
    storage.listCreditEvidenceSourcePage.mockRejectedValueOnce(new Error('synthetic provider failure'));
    expect(await sweepCreditEvidenceSourceOrphans({limit:7,cursor:'s3:source-page-2'})).toMatchObject({failed:true,nextCursor:'s3:source-page-2'});
    storage.listCreditEvidenceSourcePage.mockResolvedValueOnce({objects:[],nextCursor:null});
    expect(await sweepCreditEvidenceSourceOrphans({limit:7,cursor:'s3:source-page-2'})).toMatchObject({failed:false,nextCursor:null});
    expect(storage.deleteFile).not.toHaveBeenCalled();
  }finally{guard.STAGE_CREDIT_DISPUTE_EVIDENCE=false;}
});
