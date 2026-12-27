'use strict';
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../security/userContactWriteActivation',()=>({encryptedWrites:true}));
const {mockQuery,resetMocks}=require('./setup');
const {routeQueries}=require('./helpers/sqlRouter');
const {userContactColumns}=require('../security/contactFields');
const {decryptValue,generateExplicitKeyring}=require('../utils/encryptionKeyring');
const ID='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const prior={...process.env};
const env={OXSTEED_KEK:'34'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'45'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'leg3fixture'}));
Object.assign(process.env,env);
const admin=require('../controllers/adminSelfSettingsController');
beforeEach(()=>{resetMocks();Object.assign(process.env,env);});
afterEach(()=>{for(const key of Object.keys(env)){if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];}});
function contactProjection(phone){
 const c=userContactColumns(ID,{email:'fixture@example.invalid',phone},env);
 return {id:ID,first_name:'Fixture',last_name:'Admin',email_encrypted:c.email_encrypted,email_blind_index:c.email_blind_index,
  phone_encrypted:c.phone_encrypted,phone_blind_index:c.phone_blind_index,preferred_language:'en'};
}
test('actual strict admin profile update maps supplied non-US phone to false metadata, omitted phone to null sentinel',async()=>{
 for(const [input,expected] of [['1234567890',false],['+1 1234567890',true],[undefined,null]]){
   const calls=routeQueries(mockQuery,[[/UPDATE users SET/,(_sql,args)=>{
     expect(args[0]).toBe(ID);expect(args[3]).toBe(expected);
     if(input){
       expect(decryptValue(args[5],{purpose:'contact',table:'users',column:'phone_encrypted',rowId:ID},env)).toBe(input);
       expect(args).not.toContain(input);
     }else expect(args.slice(5)).toEqual([null,null]);
     return {rows:[contactProjection(input||'+1 1234567890')]};
   }]]);
   const res={json:jest.fn()},next=jest.fn();
   await admin.updateMyProfile({user:{id:ID},body:{phone:input,first_name:'Fixture'}},res,next);
   expect(next).not.toHaveBeenCalled();expect(res.json).toHaveBeenCalledWith(expect.objectContaining({phone:input||'+1 1234567890'}));
   const query=calls.find(c=>c.sql.includes('UPDATE users SET'));
   expect(query.sql).toContain('contact_phone_us_shape = COALESCE($4::boolean');
   expect(query.sql).not.toMatch(/\b(?:email|phone)\b/);
   expect(query.sql).toContain('deleted_at IS NULL');
  }
});
