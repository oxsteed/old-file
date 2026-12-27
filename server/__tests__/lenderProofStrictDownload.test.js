'use strict';
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../middleware/auth',()=>({authenticate:(req,res,next)=>{req.user={id:'synthetic'};next();}}));
jest.mock('../middleware/adminAuth',()=>({requireAdmin:(req,res,next)=>next(),requirePermission:permission=>(req,res,next)=>permission==='review_lender_participation'?next():res.sendStatus(403),hasGlobalGrant:jest.fn(async()=>true)}));
jest.mock('../utils/storage',()=>({getObjectStream:jest.fn()}));
jest.mock('../security/lenderProofUploadEncryption',()=>({...jest.requireActual('../security/lenderProofUploadEncryption'),READ_LENDER_PROOF:true}));
const request=require('supertest'),express=require('express'),{Readable}=require('stream'),db=require('../db'),storage=require('../utils/storage'),e=require('../security/lenderProofUploadEncryption'),ring=require('../utils/encryptionKeyring'),{hasGlobalGrant}=require('../middleware/adminAuth');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),bytes=Buffer.from('%PDF synthetic private proof');
const row={id:uuid(1),raise_id:uuid(2),lender_user_id:uuid(3),proof_storage_key:'lender-payment-proofs/'+uuid(1)+'/'+uuid(3)+'/'+'a'.repeat(32)+'.pdf',proof_mime_type:'application/pdf',proof_size_bytes:bytes.length,proof_encrypted_storage_key:'private/encrypted-lender-proofs/'+'b'.repeat(64)+'.enc',proof_encrypted_payload_format:e.FORMAT,proof_encrypted_at:new Date()};
const app=express();app.use('/admin/lender',require('../routes/adminLender'));app.use(require('../middleware/errorHandler').errorHandler);
const get=()=>request(app).get('/admin/lender/commitments/'+row.id+'/proof');
const prior={};
beforeAll(()=>{for(const k of ['OXSTEED_KEK','OXSTEED_DEK_KEYRING'])prior[k]=process.env[k];process.env.OXSTEED_KEK='1'.repeat(64);process.env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'fixture'}));});
afterAll(()=>{for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;});
let actor,current;
beforeEach(()=>{jest.clearAllMocks();actor={role:'admin',is_active:true,totp_enabled:true};current=row;hasGlobalGrant.mockResolvedValue(true);db.query.mockImplementation(async(sql,args)=>{if(sql.includes('FROM users'))return {rows:actor?[actor]:[]};expect(sql).toContain("payment_method='proof' AND status='awaiting_proof_review'");expect(args).toEqual([row.id]);return {rows:current?[current]:[]};});storage.getObjectStream.mockImplementation(async()=>Readable.from([e.seal(bytes,row,row.proof_encrypted_storage_key)]));});
test('strict authorized existing participation reviewer receives exact authenticated bytes, no bearer',async()=>{
 const result=await get();expect(result.status).toBe(200);expect(result.body).toEqual(bytes);expect(result.headers['cache-control']).toContain('no-store');expect(result.headers['content-disposition']).toContain('lender-proof.pdf');expect(hasGlobalGrant).toHaveBeenCalledWith('synthetic','review_lender_participation');
});
test.each(['role','totp','grant','closed'])('strict rejects unauthorized or nonqueue scope %s before storage',async(type)=>{
 if(type==='role')actor.role='customer';if(type==='totp')actor.totp_enabled=false;if(type==='grant')hasGlobalGrant.mockResolvedValue(false);if(type==='closed')current=null;
 expect((await get()).status).toBe(type==='closed'?404:403);expect(storage.getObjectStream).not.toHaveBeenCalled();
});
test.each(['grant','closed','replaced'])('strict checks live scope again after ciphertext read %s',async(type)=>{
 storage.getObjectStream.mockImplementationOnce(async()=>{if(type==='grant')hasGlobalGrant.mockResolvedValue(false);if(type==='closed')current=null;if(type==='replaced')current={...row,proof_encrypted_at:new Date(0)};return Readable.from([e.seal(bytes,row,row.proof_encrypted_storage_key)]);});
 const result=await get();expect(result.status).toBe(type==='grant'?403:404);expect(result.headers['content-disposition']).toBeUndefined();
});
test('strict DTO strips source and shadow manifest fields',()=>{const result=require('../services/lender/proofUploadService').presentCommitment({...row,amount_cents:10});expect(result).toEqual({id:row.id,raise_id:row.raise_id,lender_user_id:row.lender_user_id,amount_cents:10});});
