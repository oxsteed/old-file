'use strict';
jest.mock('../security/legalSignatureActivation',()=>({dualWrite:true,strictRead:true}));
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../utils/logger',()=>({info:jest.fn(),error:jest.fn(),warn:jest.fn()}));
const pool=require('../db');
const {listAllAcceptances}=require('../controllers/legalDocumentsController');
const {userContactColumns}=require('../security/contactFields');
const {FIELDS,encryptName}=require('../security/legalSignatureFields');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const kek='41'.repeat(32);
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'jointfixture'})),OXSTEED_BLIND_INDEX_KEY:'42'.repeat(32)};
const userId='22222222-2222-4222-8222-222222222222';
const identity={id:'11111111-1111-4111-8111-111111111111',user_id:userId,document_id:'33333333-3333-4333-8333-333333333333',document_type:'contractor_agreement',version_number:1};
const names={first_name:'Fixture',last_name:'Signature',signature_first_name:'prior',signature_last_name:null};
const email='joint@example.invalid';
let previous;
beforeAll(()=>{previous=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);});
afterAll(()=>{for(const [k,v] of Object.entries(previous))if(v===undefined)delete process.env[k];else process.env[k]=v;});
beforeEach(()=>jest.clearAllMocks());
function fixture(){
 const contact=userContactColumns(userId,{email,phone:null},env);
 return {...identity,...Object.fromEntries(FIELDS.map(f=>[f+'_encrypted',encryptName(identity,f,names[f],env)])),user_first_name:'Account',user_last_name:'Owner',
   __uc_subject_id:userId,__uc_subject_deleted_at:null,__uc_subject_email_encrypted:contact.email_encrypted,__uc_subject_email_blind_index:contact.email_blind_index};
}
test.each(['valid','bad-contact','bad-signature','deleted-contact'])('joint strict authorization projection authenticates both independent families: %s',async mode=>{
 const row=fixture();
 if(mode==='bad-contact')row.__uc_subject_email_blind_index='wrong';
 if(mode==='bad-signature')row.first_name_encrypted='wrong';
 if(mode==='deleted-contact')row.__uc_subject_deleted_at=new Date();
 pool.query.mockImplementation(async sql=>/COUNT\(\*\) as total/.test(sql)?{rows:[{total:'1'}]}:/GROUP BY document_type/.test(sql)?{rows:[]}:{rows:[row]});
 const res={json:jest.fn()},next=jest.fn();
 await listAllAcceptances({query:{search:email}},res,next);
 const [sql,args]=pool.query.mock.calls.find(([sql])=>sql.includes('ula.first_name_encrypted'));
 expect(sql).not.toMatch(/ula\.\*|ula\.first_name\b|u\.email\b/);
 expect(sql).toContain('u.email_blind_index');expect(args).not.toContain(email);
 if(mode.startsWith('bad-')){
   expect(res.json).not.toHaveBeenCalled();expect(next).toHaveBeenCalledTimes(1);return;
 }
 expect(next).not.toHaveBeenCalled();
 const dto=res.json.mock.calls[0][0];
 expect(dto.contact_search.mode).toBe('exact_email');
 expect(dto.acceptances[0]).toMatchObject({userEmail:mode==='deleted-contact'?null:email,firstName:names.first_name,lastName:names.last_name,userName:'Account Owner'});
 expect(JSON.stringify(dto)).not.toMatch(/__uc_|v2\.|signature_first_name|document_id/);
});
