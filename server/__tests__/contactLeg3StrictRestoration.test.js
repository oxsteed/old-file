'use strict';
// Deliberately synthetic source-mode mocks. Product gates remain frozen OFF.
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../security/userContactWriteActivation',()=>({encryptedWrites:true}));
const crypto=require('node:crypto');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'a'.repeat(64),OXSTEED_BLIND_INDEX_KEY:'b'.repeat(64)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'leg3fixture'}));
Object.assign(process.env,env);
const {reinstateStrictUserContact}=require('../security/userContactRestoration');
const {verifyUserContactReadiness,reindexVerifiedUserContactBatch}=require('../services/userContactReadiness');
const {derivedContactMetadata}=require('../security/userContactWriteMode');
const email='restore@example.invalid',now=new Date('2026-12-26T12:00:00Z');
function retained({phone=null,role='customer',overrides={}}={}){
 const id=generateUserId(),contact=userContactColumns(id,{email,phone},env);
 const {email:ignoredEmail,phone:ignoredPhone,...storage}=contact;
 return {...storage,id,role,deleted_at:new Date(now-1000),deletion_type:'admin',
  deletion_scheduled_at:new Date(now.getTime()+60000),deletion_finalized_at:null,
  original_email_hash:crypto.createHash('sha256').update(email).digest('hex'),restore_checked_at:now,
  is_internal_contact_domain:derivedContactMetadata('email',email),contact_phone_us_shape:derivedContactMetadata('phone',phone),...overrides};
}
function fixture(row){return{query:jest.fn(async(sql)=>{
 if(sql.includes('FOR UPDATE'))return{rows:[row]};
 if(sql.includes('SET deleted_at = NULL'))return{rowCount:1};
 throw Error('unexpected legacy contact SQL');
})};}
test('strict retained admin-deleted contact requires exact ciphertext/recovery hash/metadata and never legacy query',async()=>{
 const row=retained(),db=fixture(row);
 expect(await reinstateStrictUserContact(db,row.id,env)).toEqual({email});
 expect(db.query).toHaveBeenCalledTimes(2);
 const lock=db.query.mock.calls[0][0];expect(lock).not.toMatch(/\b(?:email|phone)\b/);expect(lock).toContain('contact_phone_us_shape');
});
test.each([
 {email_encrypted:null,email_blind_index:null},
 {original_email_hash:'d'.repeat(64)},
 {contact_phone_us_shape:null},
 {is_internal_contact_domain:true},
 {deletion_type:'self'},
 {deletion_finalized_at:now},
])('strict retained recovery fails closed on missing/mismatched evidence before update',async overrides=>{
 const row=retained({overrides}),db=fixture(row);
 await expect(reinstateStrictUserContact(db,row.id,env)).rejects.toMatchObject({code:'user_contact_restore_unavailable'});
 expect(db.query).toHaveBeenCalledTimes(1);
});
test('admin/super admin restoration remains approval-gated; encrypted-only mode refuses legacy proof/sweep repair',async()=>{
 const row=retained({role:'admin'});await expect(reinstateStrictUserContact(fixture(row),row.id,env)).rejects.toMatchObject({code:'user_contact_restore_unavailable'});
 expect(await reinstateStrictUserContact(fixture(row),row.id,env,{adminRestoreApproved:true})).toEqual({email});
 const db={query:jest.fn(),connect:jest.fn()};
 await expect(verifyUserContactReadiness(db,{env})).rejects.toMatchObject({code:'contact_readiness_legacy_proof_retired'});
 await expect(reindexVerifiedUserContactBatch(db,{env,apply:true})).rejects.toMatchObject({code:'contact_readiness_legacy_proof_retired'});
 expect(db.query).not.toHaveBeenCalled();expect(db.connect).not.toHaveBeenCalled();
});
