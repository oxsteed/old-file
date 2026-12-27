'use strict';
// Both immutable activation flags are overridden only in synthetic test.
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../security/primaryMessageContentEncryption',()=>{
 const actual=jest.requireActual('../security/primaryMessageContentEncryption');
 return {...actual,READ_PRIMARY_MESSAGES:true};
});
const {mockQuery,resetMocks}=require('./setup');
const express=require('express'),request=require('supertest');
const {generateTokens}=require('../middleware/auth');
const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const primary=require('../security/primaryMessageContentEncryption');
const ctrl=require('../controllers/adminMessageController');
const ring=require('../utils/encryptionKeyring');
const adminId=generateUserId(),otherId=generateUserId(),convId=generateUserId(),messageId=generateUserId();
const email='synthetic-counterparty@example.test',content='Synthetic authenticated latest message';
let admin,other;
beforeEach(()=>{
 resetMocks();process.env.OXSTEED_KEK='8'.repeat(64);
 process.env.OXSTEED_DEK_KEYRING=JSON.stringify(ring.generateExplicitKeyring({newKekHex:process.env.OXSTEED_KEK,version:'combinedfixture'}));
 admin=userContactColumns(adminId,{email:'synthetic-operator@example.test',phone:null});
 other=userContactColumns(otherId,{email,phone:null});
});
function row(){
 const message={id:messageId,conversation_id:convId,sender_id:otherId,message_type:'text',client_message_id:null,content};
 const fields={...message,content_encrypted:primary.seal(message),encryption_version:2};
 const body=Object.fromEntries(['id','conversation_id','sender_id','message_type','client_message_id','content_encrypted','encryption_version'].map(k=>['_body_latest_'+k,fields[k]]));
 return {id:convId,user_id:otherId,__uc_other_id:otherId,__uc_other_deleted_at:null,
   __uc_other_email_encrypted:other.email_encrypted,__uc_other_email_blind_index:other.email_blind_index,_body_latest_row:body};
}
function app(){const a=express();a.get('/api/admin/messages/conversations',requireAdmin,requirePermission('message_users'),ctrl.listConversations);return a;}
function invoke(selected){
 mockQuery.mockResolvedValueOnce({rows:[{...admin,role:'super_admin',is_active:true,totp_enabled:true}]})
   .mockResolvedValueOnce({rows:[selected]}).mockResolvedValueOnce({rows:[{count:'1'}]});
 return request(app()).get('/api/admin/messages/conversations').query({q:email}).set('Authorization','Bearer '+generateTokens({id:adminId,email:admin.email,role:'super_admin'}).accessToken);
}
test('real combined strict admin conversation list authenticates contact and latest body independently, strips both metadata families',async()=>{
 const res=await invoke(row());
 expect(res.status).toBe(200);expect(res.body.conversations).toEqual([{id:convId,user_id:otherId,user_email:email,last_message:content}]);
 expect(res.body.contact_search.mode).toBe('exact_email');
 const [sql,params]=mockQuery.mock.calls[1];
 expect(sql).toContain('message_content_envelopes');expect(sql).toContain('email_blind_index');
 expect(params).toContain(other.email_blind_index);expect(sql).not.toMatch(/\b(?:a|u)\.email\b|\b(?:m|latest)\.content\b/);
 expect(JSON.stringify(res.body)).not.toContain('__uc_');expect(JSON.stringify(res.body)).not.toContain('_body_');
});
test.each(['contact','body'])('combined strict refuses incorrect %s binding without leaking other authenticated field',async(mode)=>{
 const selected=row();
 if(mode==='contact')selected.__uc_other_id=adminId;
 else selected._body_latest_row._body_latest_conversation_id=generateUserId();
 const res=await invoke(selected);expect(res.status).toBe(500);
 expect(JSON.stringify(res.body)).not.toContain(content);expect(JSON.stringify(res.body)).not.toContain(email);
});
