'use strict';
const express=require('express'),supertest=require('supertest'),{Readable}=require('node:stream'),crypto=require('node:crypto');
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../services/scopeModel',()=>({...jest.requireActual('../services/scopeModel'),resolveRestaurantAccess:jest.fn()}));
jest.mock('../utils/storage',()=>({getObjectStream:jest.fn(),getSignedDownloadUrl:jest.fn(async()=>'/legacy-synthetic')}));
jest.mock('../security/foodWalletProofUploadEncryption',()=>({...jest.requireActual('../security/foodWalletProofUploadEncryption'),READ_FOOD_WALLET_LOAD_PROOF:true}));
const db=require('../db'),scope=require('../services/scopeModel'),storage=require('../utils/storage');
const encryption=require('../security/foodWalletProofUploadEncryption'),ring=require('../utils/encryptionKeyring');
const controller=require('../controllers/foodWalletController');
const actor='00000000-0000-4000-8000-000000000001',owner='00000000-0000-4000-8000-000000000002',id='00000000-0000-4000-8000-000000000003';
const bytes=Buffer.from('%PDF synthetic receipt');
const row={id,restaurant_id:'7',customer_id:owner,request_id:'9',storage_key:'food-wallet-load-proofs/7/'+owner+'/'+'a'.repeat(32)+'.pdf',
 mime_type:'application/pdf',size_bytes:bytes.length,file_name:'receipt.pdf',sha256:crypto.createHash('sha256').update(bytes).digest('hex'),
 encrypted_storage_key:'private/encrypted-food-wallet-load-proofs/'+'b'.repeat(64)+'.enc',encrypted_payload_format:encryption.FORMAT,encrypted_at:new Date('2026-12-01')};
let actual,user,env;
const app=express();
app.get('/r/:restaurantId/requests/:requestId/proof',(req,res,next)=>{req.user={id:actor,role:'user'};next();},controller.getCustomerWalletLoadRequestProof);
app.use(require('../middleware/errorHandler').errorHandler);
const fetch=(url='/r/7/requests/9/proof?content=1')=>supertest(app).get(url);
beforeEach(()=>{
 jest.clearAllMocks();actual={...row};user={id:actor,role:'user',is_active:true,deleted_at:null};
 const kek='6'.repeat(64);env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(ring.generateExplicitKeyring({newKekHex:kek,version:'receiptfixture'}))};
 process.env.OXSTEED_KEK=env.OXSTEED_KEK;process.env.OXSTEED_DEK_KEYRING=env.OXSTEED_DEK_KEYRING;
 scope.resolveRestaurantAccess.mockResolvedValue({effective_role:'manager'});
 db.query.mockImplementation(async(sql,args)=>{
  if(sql.includes('FROM users'))return {rows:args[0]===actor?[user]:[]};
  if(sql.includes('JOIN food_wallet_load_proofs'))return {rows:String(args[0])===String(actual.request_id)&&String(args[1])===String(actual.restaurant_id)?[actual]:[]};
  throw Error('unanticipated query');
 });
 storage.getObjectStream.mockImplementation(async key=>{expect(key).toBe(row.encrypted_storage_key);return Readable.from([encryption.seal(bytes,row,key,env)]);});
});
afterEach(()=>{delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;});
test('actual strict route serves only authenticated verified bytes, metadata has no bearer or key',async()=>{
 const metadata=await fetch('/r/7/requests/9/proof');
 expect(metadata.status).toBe(200);expect(metadata.body).toEqual({mimeType:'application/pdf',fileName:'receipt.pdf',sizeBytes:bytes.length,url:null,downloadAuthenticated:true});
 expect(storage.getObjectStream).not.toHaveBeenCalled();
 const result=await fetch().buffer(true).parse((res,cb)=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>cb(null,Buffer.concat(chunks)));});
 expect(result.status).toBe(200);expect(result.body).toEqual(bytes);
 expect(result.headers['cache-control']).toBe('no-store');expect(result.headers['content-disposition']).toBe('attachment; filename="receipt.pdf"');expect(result.headers['x-content-type-options']).toBe('nosniff');
 expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
 expect(scope.resolveRestaurantAccess).toHaveBeenCalledTimes(5); // gate parity + live pre/post reads
});
test('lower role and wrong restaurant/request deny before storage',async()=>{
 scope.resolveRestaurantAccess.mockResolvedValueOnce({effective_role:'staff'});
 expect((await fetch()).status).toBe(403);
 expect((await fetch('/r/8/requests/9/proof?content=1')).status).toBe(404);
 expect((await fetch('/r/7/requests/10/proof?content=1')).status).toBe(404);
 expect(storage.getObjectStream).not.toHaveBeenCalled();
});
test.each(['role','membership','binding','source','digest'])('changed %s after decryption starts fails before release',async change=>{
 storage.getObjectStream.mockImplementationOnce(async key=>{
  const ciphertext=encryption.seal(bytes,row,key,env);
  if(change==='role')user.role='admin';
  if(change==='membership')scope.resolveRestaurantAccess.mockResolvedValue({effective_role:'staff'});
  if(change==='binding')actual.request_id='10';
  if(change==='source')actual.storage_key=actual.storage_key.replace('a'.repeat(32),'c'.repeat(32));
  if(change==='digest')actual.sha256='e'.repeat(64);
  return Readable.from([ciphertext]);
 });
 const result=await fetch();expect(result.status).toBeGreaterThanOrEqual(400);
 expect(result.headers['content-disposition']).toBeUndefined();expect(storage.getObjectStream).toHaveBeenCalledTimes(1);
});
test('missing/tampered shadow fails; approved OFF reader preserves exact legacy URL and refuses byte route',async()=>{
 actual.encrypted_storage_key=null;expect((await fetch()).status).toBeGreaterThanOrEqual(400);
 actual={...row};storage.getObjectStream.mockResolvedValueOnce(Readable.from([Buffer.from('tampered')]));
 expect((await fetch()).status).toBeGreaterThanOrEqual(400);
 encryption.READ_FOOD_WALLET_LOAD_PROOF=false; // explicit isolated test injection
 try{
  const legacy=await fetch('/r/7/requests/9/proof');
  expect(legacy.status).toBe(200);expect(legacy.body).toEqual({mimeType:'application/pdf',fileName:'receipt.pdf',url:'/legacy-synthetic',expiresInSeconds:300});
  const calls=db.query.mock.calls.length;expect((await fetch()).status).toBe(404);expect(db.query).toHaveBeenCalledTimes(calls);
 }finally{encryption.READ_FOOD_WALLET_LOAD_PROOF=true;}
});
