'use strict';
const family=require('../security/guestIntakeJsonbEncryption');
const {seal,open,parity}=family.testOnly;
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'intakefixture'}));
const fields=[{id:'Question',label:'Synthetic personal label',type:'textarea',required:false,options:[]},{id:'question',label:'Another',type:'text',required:false,options:[]}];
const row={id:'00000000-0000-4000-8000-000000000001',session_id:'00000000-0000-4000-8000-000000000002',
 helper_id:'00000000-0000-4000-8000-000000000003',business_id:null,fields_text:JSON.stringify(fields,null,1),responses_text:'{"Question":"0","question":""}'};
test('exact JSONB text is authenticated, including shape, case and typed null distinction',()=>{
 const stored=seal(row,env);
 expect(JSON.stringify(stored)).not.toContain('Synthetic personal label');
 expect(stored.fields_encrypted).toMatch(/^v2\.jsonb-intakefixture\./);
 expect(open(row,stored,env)).toEqual({fields_text:row.fields_text,responses_text:row.responses_text});
 expect(parity(row,stored,env)).toBe(true);
 for(const responses_text of [null,'null','{}','{"Question":""}']){
   const next={...row,responses_text};
   expect(open(next,seal(next,env),env).responses_text).toBe(responses_text);
 }
 expect(parity({...row,responses_text:null},seal({...row,responses_text:'null'},env),env)).toBe(false);
});
test('row/session/provider/column swaps, corrupt and bootstrap envelopes fail',()=>{
 const stored=seal(row,env);
 for(const field of ['id','session_id','helper_id']) expect(()=>open({...row,[field]:'00000000-0000-4000-8000-000000000004'},stored,env)).toThrow();
 expect(()=>open({...row,business_id:9},stored,env)).toThrow();
 expect(()=>open(row,{...stored,responses_encrypted:stored.fields_encrypted},env)).toThrow();
 expect(()=>open(row,{...stored,fields_encrypted:'v2.forged'},env)).toThrow();
 expect(()=>seal(row,{ENCRYPTION_KEY:'32'.repeat(32)})).toThrow();
});
test('unknown or ambiguous historical keys/shapes are denied, never rewritten',()=>{
 for(const bad of [[fields[0],fields[0]],[{...fields[0],id:'__proto__'}],[{...fields[0],password:'synthetic'}],[{...fields[0],options:[1]}],[]]){
  expect(()=>seal({...row,fields_text:JSON.stringify(bad)},env)).toThrow();
 }
 for(const id of [...Object.getOwnPropertyNames(Object.prototype),'prototype']){
  expect(()=>seal({...row,fields_text:JSON.stringify([{...fields[0],id}]),responses_text:JSON.stringify({[id]:'synthetic'})},env)).toThrow();
 }
 // IDs are case-sensitive; an ordinary identifier is not overclassified.
 const normal={...row,fields_text:JSON.stringify([{...fields[0],id:'ToString'}]),responses_text:'{"ToString":"synthetic"}'};
 expect(parity(normal,seal(normal,env),env)).toBe(true);
 for(const responses_text of ['{"unknown":"raw"}','{"Question":{"secret":"raw"}}','{"Question":0}','[]']){
  expect(()=>seal({...row,responses_text},env)).toThrow();
 }
});
test('source gates stay hard off and three hooks are wired before marker writes',async()=>{
 const db={query:jest.fn()};
 expect(family.STAGE_GUEST_INTAKE_JSONB).toBe(false);
 await family.captureIfStaged(db,row.id,row.session_id);
 expect(db.query).not.toHaveBeenCalled();
 const source=require('fs').readFileSync(require('path').join(__dirname,'../controllers/chatClientIntakeController.js'),'utf8');
 const hooks=[...source.matchAll(/await intakeJsonbEncryption\.captureIfStaged\(client,[^;]+;/g)];
 expect(hooks).toHaveLength(3);
 for(const match of hooks)expect(source.indexOf('guestMessageEncryption.insertGuestMessage',match.index)).toBeGreaterThan(match.index);
});
