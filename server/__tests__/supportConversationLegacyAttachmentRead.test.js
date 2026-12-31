'use strict';
jest.mock('../utils/storage',()=>({
 extractKeyFromStoredUrl:jest.fn(value=>value.split('/api/storage/files/')[1]?.split('?')[0]),
 knownObjectKeyFromUrl:jest.fn(value=>new URL(value).hostname==='fixture-storage.invalid'?new URL(value).pathname.slice(1):null),
 logicalPracticeObjectKey:jest.fn(value=>value),
 getSignedDownloadUrl:jest.fn(()=>{throw Error('must not sign')}),
 getObjectStream:jest.fn(()=>{throw Error('must not fetch')}),
}));
jest.mock('../utils/publicSiteUrl',()=>({getPublicSiteUrl:()=> 'https://fixture-app.invalid'}));
const storage=require('../utils/storage');
const {hydrateSupportAttachment,safeSupportMessage,isFreshSupportBearer}=require('../services/supportAttachmentRead');
const sig='a'.repeat(64),future=()=>Math.floor(Date.now()/1000)+900;
const row=url=>({id:'synthetic',attachment_url:url,attachment_name:'fixture',redacted_at:null,__attachment_retained:true});
test('known exact existing relative and absolute bearers pass without issuing new authority',async()=>{
 const relative='/api/storage/files/support-conversations/test.png?exp='+future()+'&sig='+sig;
 for(const url of [relative,'https://fixture-app.invalid'+relative]){
  const result=await safeSupportMessage({...row(url),original_content:'synthetic secret'});
  expect(result.attachment_url).toBe(url);expect(result).not.toHaveProperty('original_content');expect(result).not.toHaveProperty('__attachment_retained');
 }
 const stamp=new Date(Date.now()-1000).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
 const url='https://fixture-storage.invalid/support-conversations/test.png?X-Amz-Date='+stamp+'&X-Amz-Expires=900&X-Amz-Signature='+sig;
 expect((await hydrateSupportAttachment(row(url))).attachment_url).toBe(url);
 expect(isFreshSupportBearer(relative,'support-conversations/test.png')).toBe(true);
 expect(isFreshSupportBearer(relative,'support-conversations/other.png')).toBe(false);
 expect(isFreshSupportBearer('/api/storage/public/support-conversations/test.png','support-conversations/test.png')).toBe(false);
 expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();expect(storage.getObjectStream).not.toHaveBeenCalled();
});
test('unknown origin, raw key, expired bearer, expired/redacted row and missing proof refuse',async()=>{
 const relative='/api/storage/files/support-conversations/test.png?exp='+future()+'&sig='+sig;
 for(const url of ['https://unknown.invalid'+relative,'private://support-conversations/test.png','/api/storage/files/private/encrypted-work-agreement-documents/x.enc?exp='+future()+'&sig='+sig,relative.replace(String(future()),'1'),relative+'&exp=1']){
  expect((await hydrateSupportAttachment(row(url))).attachment_url).toBeNull();
 }
 for(const extra of [{__attachment_retained:false},{__attachment_retained:undefined},{redacted_at:'synthetic'}]){
  expect(await hydrateSupportAttachment({...row(relative),...extra})).toMatchObject({attachment_url:null,attachment_name:null});
 }
 expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();expect(storage.getObjectStream).not.toHaveBeenCalled();
});

test('configured path-style provider strips only its exact bucket and preserves the existing signed URL',async()=>{
 const beforeEndpoint=process.env.AWS_S3_ENDPOINT,beforeBucket=process.env.AWS_S3_BUCKET;
 try{
  process.env.AWS_S3_ENDPOINT='https://fixture-storage.invalid';
  process.env.AWS_S3_BUCKET='fixture-bucket';
  const stamp=new Date(Date.now()-1000).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const url='https://fixture-storage.invalid/fixture-bucket/support-conversations/test.png?X-Amz-Date='+stamp+'&X-Amz-Expires=900&X-Amz-Signature='+sig;
  expect(isFreshSupportBearer(url,'support-conversations/test.png')).toBe(true);
  expect((await hydrateSupportAttachment(row(url))).attachment_url).toBe(url);
  expect(isFreshSupportBearer(url.replace('fixture-bucket','other-bucket'),'support-conversations/test.png')).toBe(false);
  expect(isFreshSupportBearer(url.replace('fixture-storage.invalid','unknown.invalid'),'support-conversations/test.png')).toBe(false);
 }finally{
  if(beforeEndpoint===undefined)delete process.env.AWS_S3_ENDPOINT;else process.env.AWS_S3_ENDPOINT=beforeEndpoint;
  if(beforeBucket===undefined)delete process.env.AWS_S3_BUCKET;else process.env.AWS_S3_BUCKET=beforeBucket;
 }
});
