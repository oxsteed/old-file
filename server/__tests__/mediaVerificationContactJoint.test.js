'use strict';
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../utils/logger',()=>({error:jest.fn(),info:jest.fn(),warn:jest.fn()}));
const pool=require('../db');
const {listVerificationRequests}=require('../controllers/mediaVerificationAdminController');
const {userContactColumns}=require('../security/contactFields');
const {testOnly}=require('../security/mediaVerificationDetails');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const kek='41'.repeat(32),env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'mediafixture'})),OXSTEED_BLIND_INDEX_KEY:'42'.repeat(32)};
const id='10000000-0000-4000-8000-000000000001',requestId='20000000-0000-4000-8000-000000000001',email='fixture@example.invalid',notes='synthetic notes';
let old,saved;
beforeAll(()=>{
 // The frozen contact reader captured Jest's original env reference at
 // module load. Keep that fixture reference in sync with the plain env
 // used by the strict JSONB codec; restore both after these cases.
 old=process.env;saved=Object.fromEntries(Object.keys(env).map(k=>[k,old[k]]));
 Object.assign(old,env);process.env={...old};
});
afterAll(()=>{
 process.env=old;
 for(const [k,v] of Object.entries(saved))if(v===undefined)delete old[k];else old[k]=v;
});
beforeEach(()=>jest.clearAllMocks());
test.each(['valid','bad-contact','bad-notes','deleted'])('reviewer projection authenticates current contact and scoped JSONB: %s',async mode=>{
 const c=userContactColumns(id,{email,phone:null},env);
 const scope={id:requestId,requester_user_id:id,entity_type:'restaurant',entity_id:'7'};
 const details=testOnly.encodeBoundDetails({notes},{...scope,id:mode==='bad-notes'?'20000000-0000-4000-8000-000000000002':requestId},env);
 pool.query.mockResolvedValue({rows:[{...scope,requester_name:null,details,__uc_requester_id:id,__uc_requester_deleted_at:mode==='deleted'?new Date():null,__uc_requester_email_encrypted:c.email_encrypted,__uc_requester_email_blind_index:mode==='bad-contact'?'wrong':c.email_blind_index}]});
 const res={status:jest.fn().mockReturnThis(),json:jest.fn()};
 await listVerificationRequests({query:{status:'submitted'}},res);
 const [sql,p]=pool.query.mock.calls[0];expect(sql).not.toMatch(/\bu\.email\b/);expect(sql).toContain('u.email_encrypted');expect(p).toEqual(['submitted']);
 if(mode.startsWith('bad-')){expect(res.status).toHaveBeenCalledWith(500);expect(JSON.stringify(res.json.mock.calls)).not.toContain(notes);return;}
 const row=res.json.mock.calls[0][0].requests[0];
 expect(row).toMatchObject({details:{notes},requester_name:mode==='deleted'?null:email,requester_email:mode==='deleted'?null:email});
 expect(JSON.stringify(row)).not.toMatch(/\$enc|__uc_|v2\./);
});
