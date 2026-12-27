'use strict';

// Native SDK command shapes with a stubbed client: never a real endpoint,
// account, credential, or provider request.
const mockSend = jest.fn();
jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn(() => ({ send: mockSend })),
  ListObjectsV2Command: jest.fn(input => ({ input })),
  GetObjectCommand: jest.fn(input=>({input})),
  PutObjectCommand: jest.fn(input=>({input})),
}));
jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn() }));

test('reserved S3 prefix page advances provider continuation and rejects malformed/foreign responses', async () => {
  process.env.AWS_ACCESS_KEY_ID = 'synthetic-test';
  process.env.AWS_SECRET_ACCESS_KEY = 'synthetic-test';
  process.env.AWS_S3_BUCKET = 'fixture-bucket';
  const storage = require('../utils/storage');
  const prefix = 'private/encrypted-staff-documents/';
  const first = prefix + 'a'.repeat(64) + '.enc';
  const second = prefix + 'b'.repeat(64) + '.enc';
  try {
    mockSend.mockResolvedValueOnce({ Contents: [{ Key: first, LastModified: new Date(0) }], IsTruncated: true, NextContinuationToken: 'opaque-next' });
    mockSend.mockResolvedValueOnce({ Contents: [{ Key: second, LastModified: new Date(0) }], IsTruncated: false });
    const a = await storage.listEncryptedStaffShadowPage({ limit: 1 });
    expect(a.objects.map(o => o.key)).toEqual([first]);
    expect(a.nextCursor).toBe('s3:opaque-next');
    const b = await storage.listEncryptedStaffShadowPage({ cursor: a.nextCursor, limit: 1 });
    expect(b.objects.map(o => o.key)).toEqual([second]);
    expect(b.nextCursor).toBeNull();
    expect(mockSend.mock.calls.map(([command]) => command.input)).toEqual([
      { Bucket: 'fixture-bucket', Prefix: prefix, ContinuationToken: undefined, MaxKeys: 1 },
      { Bucket: 'fixture-bucket', Prefix: prefix, ContinuationToken: 'opaque-next', MaxKeys: 1 },
    ]);
    mockSend.mockResolvedValueOnce({ Contents: [{ Key: 'unrelated/private-object' }] });
    await expect(storage.listEncryptedStaffShadowPage()).rejects.toThrow('invalid staff shadow page response');
    mockSend.mockResolvedValueOnce({ Contents: [], IsTruncated: true, NextContinuationToken: 'loop' });
    await expect(storage.listEncryptedStaffShadowPage({ cursor: 's3:loop' })).rejects.toThrow('continuation');
    await expect(storage.listEncryptedStaffShadowPage({ cursor: 'local:abc' })).rejects.toThrow('cursor');
  } finally {
    delete process.env.AWS_ACCESS_KEY_ID; delete process.env.AWS_SECRET_ACCESS_KEY; delete process.env.AWS_S3_BUCKET;
  }
});

test('credit evidence reserved S3 page pins its distinct prefix and cursor; foreign staff keys rejected',async()=>{
  process.env.AWS_ACCESS_KEY_ID='synthetic-test';
  process.env.AWS_SECRET_ACCESS_KEY='synthetic-test';
  process.env.AWS_S3_BUCKET='fixture-bucket';
  const storage=require('../utils/storage');
  mockSend.mockClear();
  const prefix='private/encrypted-credit-dispute-evidence/';
  const first=prefix+'a'.repeat(64)+'.enc',second=prefix+'b'.repeat(64)+'.enc';
  try{
    mockSend.mockResolvedValueOnce({Contents:[{Key:first,LastModified:new Date(0)}],IsTruncated:true,NextContinuationToken:'credit-next'});
    mockSend.mockResolvedValueOnce({Contents:[{Key:second,LastModified:new Date(0)}],IsTruncated:false});
    const a=await storage.listEncryptedCreditEvidenceShadowPage({limit:1});
    expect(a.objects.map(o=>o.key)).toEqual([first]);
    const b=await storage.listEncryptedCreditEvidenceShadowPage({limit:1,cursor:a.nextCursor});
    expect(b.objects.map(o=>o.key)).toEqual([second]);
    expect(b.nextCursor).toBeNull();
    expect(mockSend.mock.calls.map(([command])=>command.input)).toEqual([
      {Bucket:'fixture-bucket',Prefix:prefix,ContinuationToken:undefined,MaxKeys:1},
      {Bucket:'fixture-bucket',Prefix:prefix,ContinuationToken:'credit-next',MaxKeys:1},
    ]);
    mockSend.mockResolvedValueOnce({Contents:[{Key:'private/encrypted-staff-documents/'+'a'.repeat(64)+'.enc'}]});
    await expect(storage.listEncryptedCreditEvidenceShadowPage()).rejects.toThrow('invalid credit evidence shadow page response');
    await expect(storage.getSignedDownloadUrl(first)).rejects.toThrow('authenticated download');
    const legacy='credit-dispute-evidence/'+'a'.repeat(32)+'.pdf';
    mockSend.mockResolvedValueOnce({Contents:[{Key:legacy,LastModified:new Date(0)}],IsTruncated:true,NextContinuationToken:'source-next'});
    expect(await storage.listCreditEvidenceSourcePage({limit:1})).toMatchObject({objects:[{key:legacy}],nextCursor:'s3:source-next'});
    expect(mockSend.mock.calls.at(-1)[0].input).toEqual({Bucket:'fixture-bucket',Prefix:'credit-dispute-evidence/',ContinuationToken:undefined,MaxKeys:1});
    mockSend.mockResolvedValueOnce({Contents:[],IsTruncated:false});
    expect(await storage.listCreditEvidenceSourcePage({cursor:'s3:source-next',limit:1})).toMatchObject({objects:[],nextCursor:null});
    expect(mockSend.mock.calls.at(-1)[0].input.ContinuationToken).toBe('source-next');
  }finally{delete process.env.AWS_ACCESS_KEY_ID;delete process.env.AWS_SECRET_ACCESS_KEY;delete process.env.AWS_S3_BUCKET;}
});

test('integrated SOP/franchise signatures, lender, franchise, wallet, access, support, résumé, staff and credit shadow namespaces refuse cross-family page/signing; explicit S3 abort option preserved',async()=>{
  process.env.AWS_ACCESS_KEY_ID='synthetic-test';
  process.env.AWS_SECRET_ACCESS_KEY='synthetic-test';
  process.env.AWS_S3_BUCKET='fixture-bucket';
  process.env.SIGNED_URL_SECRET='synthetic-signature';
  const storage=require('../utils/storage'),crypto=require('node:crypto');
  const families=[
    ['listEncryptedStaffShadowPage','private/encrypted-staff-documents/'],
    ['listEncryptedCreditEvidenceShadowPage','private/encrypted-credit-dispute-evidence/'],
    ['listEncryptedSupportAttachmentShadowPage','private/encrypted-restaurant-support-attachments/'],
    ['listEncryptedCareerResumeShadowPage','private/encrypted-career-resumes/'],
    ['listAccessAttachmentShadowPage','private/encrypted-access-request-attachments/'],
    ['listFoodWalletProofShadowPage','private/encrypted-food-wallet-load-proofs/'],
    ['listFranchiseDocumentShadowPage','private/encrypted-franchise-application-documents/'],
    ['listLenderProofShadowPage','private/encrypted-lender-proofs/'],
    ['listSopSignatureShadowPage','private/encrypted-restaurant-sop-signatures/'],
    ['listFranchiseStandardSignatureShadowPage','private/encrypted-franchise-standard-signatures/'],
  ];
  try{
    mockSend.mockClear();
    for(let i=0;i<families.length;i++){
      const [method,prefix]=families[i],key=prefix+'a'.repeat(64)+'.enc',foreign=families[(i+1)%families.length][1]+'b'.repeat(64)+'.enc';
      mockSend.mockResolvedValueOnce({Contents:[{Key:key,LastModified:new Date(0)}],IsTruncated:false});
      expect(await storage[method]({limit:1,prefix:'untrusted/'})).toMatchObject({objects:[{key}],nextCursor:null});
      expect(mockSend.mock.calls.at(-1)[0].input).toMatchObject({Prefix:prefix,MaxKeys:1});
      mockSend.mockResolvedValueOnce({Contents:[{Key:foreign}]});
      await expect(storage[method]()).rejects.toThrow('page response');
      await expect(storage.getSignedDownloadUrl(key)).rejects.toThrow(method==='listFranchiseStandardSignatureShadowPage'?'no bearer download':'authenticated download');
      const exp=Math.floor(Date.now()/1000)+60,signature=crypto.createHmac('sha256',process.env.SIGNED_URL_SECRET).update(key+':'+exp).digest('hex');
      expect(storage.verifyLocalDownloadSignature(key,exp,signature)).toBe(false);
    }
    const ctl=new AbortController(),signal=ctl.signal,key=families[3][1]+'c'.repeat(64)+'.enc';
    mockSend.mockResolvedValueOnce({});
    await expect(storage.uploadFile(key,Buffer.from('synthetic'),'application/octet-stream',{abortSignal:signal})).resolves.toBe(key);
    expect(mockSend.mock.calls.at(-1)[1]).toEqual({abortSignal:signal});
    const stream={fixture:true};mockSend.mockResolvedValueOnce({Body:stream});
    expect(await storage.getObjectStream(key,{abortSignal:signal})).toBe(stream);
    expect(mockSend.mock.calls.at(-1)[1]).toEqual({abortSignal:signal});
    ctl.abort();const count=mockSend.mock.calls.length;
    await expect(storage.uploadFile(key,Buffer.from('synthetic'),'application/octet-stream',{abortSignal:signal})).rejects.toMatchObject({name:'AbortError'});
    expect(mockSend.mock.calls).toHaveLength(count);
  }finally{
    delete process.env.AWS_ACCESS_KEY_ID;delete process.env.AWS_SECRET_ACCESS_KEY;delete process.env.AWS_S3_BUCKET;delete process.env.SIGNED_URL_SECRET;
  }
});
