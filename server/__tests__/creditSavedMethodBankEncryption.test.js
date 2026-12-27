'use strict';
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const bank=require('../security/creditSavedMethodBank');
const activation=require('../security/creditSavedMethodBankActivation');
const maintenance=require('../security/creditSavedMethodBankMaintenance');
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
const id='9007199254740993',owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
function row(value){
 const r={id,user_id:owner,bank_name:value,bank_method_id:id};r.bank_name_encrypted=bank.encode(r,value,env);return r;
}
test('source frozen; typed null/empty/opaque exact VARCHAR value preserved',()=>{
 expect(activation).toEqual({dualWrite:false,strictRead:false});expect(Object.isFrozen(activation)).toBe(true);
 expect(bank.mode.listColumns).toBe('*');expect(bank.mode.chargeColumns).toBe('*');
 expect(()=>bank.createMode({strictRead:true})).toThrow();
 for(const v of [null,'','  Bank NAME  ','😀'.repeat(120)])expect(bank.validatePrior(row(v),{strict:true,env})).toBe(v);
 for(const bad of [undefined,0,{},'x'.repeat(121),'\ud800','x\0'])expect(()=>bank.value(bad)).toThrow();
});
test('row and actor bound; wrong row/foreign/rounded ID/mismatched or bootstrap ciphertext fail',()=>{
 const r=row('Fixture Bank');
 for(const otherRow of [{...r,id:'9007199254740994'},{...r,user_id:other},{...r,id:Number(id)},{...r,bank_name_encrypted:'bad'}])expect(()=>bank.readStrict(otherRow,env)).toThrow();
 expect(()=>bank.validatePrior({...r,bank_name:'changed'},{env})).toThrow();
 expect(()=>bank.validatePrior({...r,bank_method_id:null},{strict:true,env})).toThrow();
 const old={ENCRYPTION_KEY:'31'.repeat(32)};
 expect(()=>bank.requireKeys(old)).toThrow();
 const cipher=bank.encode(r,'Fixture Bank',old);
 const wrapped={OXSTEED_KEK:env.OXSTEED_KEK};
 wrapped.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:wrapped.OXSTEED_KEK,oldEncryptionKeyHex:old.ENCRYPTION_KEY,version:'retired'}));
 expect(()=>bank.readStrict({...r,bank_name_encrypted:cipher},wrapped)).toThrow();
});
test('strict display strips storage metadata; operational-only paths never depend on bank display',()=>{
 const mode=bank.createMode({dualWrite:true,strictRead:true}),r=row('Fixture');
 expect(mode.display(r,env)).toEqual({id,user_id:owner,bank_name:'Fixture'});
 expect(mode.listColumns).not.toMatch(/m\.bank_name\b/);
 expect(mode.chargeColumns.split(',')).toEqual(['id','user_id','stripe_customer_id','stripe_payment_method_id','method_type','stripe_mandate_id']);
 expect(mode.removeColumns).toBe('stripe_payment_method_id');
});
test('owner apply/rotate/verify requires wrapped key before any query and hard-off writer rejects direct use',async()=>{
 const db={query:jest.fn()};
 await expect(bank.stageRow(db,{id,user_id:owner,bank_name:'fixture'},null,env)).rejects.toThrow();
 for(const mode of ['apply','rotate'])await expect(maintenance.maintain(db,{mode,env:{}})).rejects.toThrow();
 await expect(maintenance.verify(db,{env:{}})).rejects.toThrow();
 expect(db.query).not.toHaveBeenCalled();
});
test('sole runtime saved-method insert/update paths pinned',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..'),writers=[];
 function visit(dir){
  for(const entry of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){
   const file=path.join(dir,entry.name);
   if(entry.isDirectory())visit(file);
   else if(entry.name.endsWith('.js')&&/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:public\.)?credit_saved_payment_methods\b/i.test(fs.readFileSync(path.join(root,file),'utf8')))writers.push(file);
  }
 }
 for(const dir of ['services','controllers','routes','jobs','security'])visit(dir);
 expect(writers).toEqual(['services/creditPaymentMethodService.js']);
});
