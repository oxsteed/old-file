'use strict';
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const wage=require('../security/businessMemberWage');
const activation=require('../security/businessMemberWageActivation');
const maintenance=require('../security/businessMemberWageMaintenance');
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
const id='9007199254740993';
function row(hourly=null,pay=0){
 const r={id,business_id:7,hourly_wage_cents:hourly,pay_rate_cents:pay,wage_membership_id:id};
 for(const field of wage.FIELDS)r[field+'_encrypted']=wage.encode(r,field,r[field],env);
 return r;
}
test('hard-off source gate and exact nullable INTEGER cents',()=>{
 expect(activation).toEqual({dualWrite:false,strictRead:false});expect(Object.isFrozen(activation)).toBe(true);
 expect(wage.mode.rosterColumns).toBe('bm.pay_rate_cents');expect(wage.mode.rosterJoin).toBe('');
 expect(()=>wage.createMode({strictRead:true})).toThrow();
 expect(wage.validatePrior(row(null,0),{strict:true,env})).toEqual({hourly_wage_cents:null,pay_rate_cents:0});
 expect(wage.validatePrior(row(2147483647,0),{strict:true,env})).toEqual({hourly_wage_cents:2147483647,pay_rate_cents:0});
 for(const v of [undefined,'0',-1,1.25,2147483648,NaN,true])expect(()=>wage.value(v)).toThrow();
});
test('wrong membership or tenant, mismatched or swapped fields and bootstrap ciphertext refuse',()=>{
 const r=row(1234,4567);
 for(const other of [{...r,id:'9007199254740994'}, {...r,business_id:8},{...r,id:Number(id)}, {...r,hourly_wage_cents_encrypted:r.pay_rate_cents_encrypted}]){
   expect(()=>wage.readStrict(other,env)).toThrow();
 }
 expect(()=>wage.validatePrior({...r,pay_rate_cents:7},{env})).toThrow();
 expect(()=>wage.validatePrior({...r,wage_membership_id:null},{strict:true,env})).toThrow();
 const bootstrap={ENCRYPTION_KEY:'31'.repeat(32)};
 expect(()=>wage.requireKeys(bootstrap)).toThrow();
 const cipher=wage.encode(r,'pay_rate_cents',0,bootstrap);
 const ring={OXSTEED_KEK:env.OXSTEED_KEK};
 ring.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:ring.OXSTEED_KEK,oldEncryptionKeyHex:bootstrap.ENCRYPTION_KEY,version:'withretired'}));
 expect(()=>wage.readStrict({...r,pay_rate_cents_encrypted:cipher},ring)).toThrow();
});
test('strict roster preserves shape, no unauthorized decryption, no additional hourly field',()=>{
 const mode=wage.createMode({dualWrite:true,strictRead:true}),r=row(1234,4567);
 const {business_id,hourly_wage_cents,pay_rate_cents,...rest}=r;
 const roster={...rest,wage_business_id:business_id,role:'employee'};
 expect(mode.rosterRow(roster,true,env)).toEqual({id,role:'employee',pay_rate_cents:4567});
 expect(mode.rosterRow({...roster,pay_rate_cents_encrypted:'corrupt'},false,{})).toEqual({id,role:'employee',pay_rate_cents:null});
 expect(()=>mode.rosterRow({...roster,pay_rate_cents_encrypted:'corrupt'},true,env)).toThrow();
});
test('owner apply/verify/rotate requires explicit wrapped payroll key before database',async()=>{
 const db={query:jest.fn()};
 for(const mode of ['apply','rotate'])await expect(maintenance.maintain(db,{mode,env:{}})).rejects.toThrow();
 await expect(maintenance.verify(db,{env:{}})).rejects.toThrow();
 expect(db.query).not.toHaveBeenCalled();
});
test('six canonical insert callsites and wage-bearing pending activation pinned, no new uncovered runtime inserts',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
 const writers={};
 function visit(dir){
  for(const entry of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){
   const file=path.join(dir,entry.name);
   if(entry.isDirectory())visit(file);
   else if(entry.name.endsWith('.js')){
    const source=fs.readFileSync(path.join(root,file),'utf8'),count=[...source.matchAll(/INSERT\s+INTO\s+(?:public\.)?business_members\b/gi)].length;
    if(count){writers[file]=count;expect([...source.matchAll(/memberWage\.writeActual\(/g)].length).toBeGreaterThanOrEqual(count);}
   }
  }
 }
 for(const dir of ['controllers','services','jobs','routes'])visit(dir);
 expect(writers).toEqual({'controllers/businessAccessCodesController.js':1,'controllers/businessMembersController.js':2,'controllers/vortexController.js':1,'services/propertyManager/portfolioService.js':1,'services/team/membership.js':1});
 const team=fs.readFileSync(path.join(root,'services/team/membership.js'),'utf8');
 expect(team).toMatch(/validateLockedPrior\(db,pending.id,businessId\)/);
 expect(team).toMatch(/pay_rate_cents = COALESCE/);
});
