'use strict';

// Native SDK command shapes with a stubbed client: never a real endpoint,
// account, credential, or provider request.
const mockSend = jest.fn();
jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn(() => ({ send: mockSend })),
  ListObjectsV2Command: jest.fn(input => ({ input })),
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
