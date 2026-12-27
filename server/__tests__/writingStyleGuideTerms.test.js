'use strict';
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {encryptJsonbPayload}=require('../security/jsonbEncryption');
const guide=require('../security/writingStyleGuideTerms');
const activation=require('../security/writingStyleGuideActivation');
const maintenance=require('../security/writingStyleGuideMaintenance');
const old={ENCRYPTION_KEY:'31'.repeat(32)};
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:old.ENCRYPTION_KEY,version:'fixture'}));
const A='00000000-0000-4000-8000-000000000001',B='00000000-0000-4000-8000-000000000002';
const row={id:'9007199254740993',user_id:A,business_id:null};
const terms=[{avoid:' Cheap ',use:'Affordable'},{avoid:'',use:'😀'},{avoid:' Cheap ',use:'Affordable'}];
test('source gates frozen; exact ordered tuples roundtrip and preserve null/empty guide',()=>{
 expect(activation).toEqual({dualWrite:false,strictRead:false});expect(Object.isFrozen(activation)).toBe(true);
 expect(()=>guide.createMode({strictRead:true})).toThrow();
 expect(guide.mode.projection).toBe('terms');
 expect(guide.createMode({dualWrite:true,strictRead:true}).projection).toBe('terms_strict_encrypted');
 const cipher=guide.encode(row,terms,env);
 expect(cipher.terms.$encPath).toMatch(/^v2\.jsonb-fixture\./);
 expect(JSON.stringify(cipher)).not.toContain('Affordable');
 expect(guide.decode({...row,terms_strict_encrypted:cipher},env)).toEqual(terms);
 expect(guide.decode({...row,terms_strict_encrypted:guide.encode(row,[],env)},env)).toEqual([]);
 expect(()=>guide.decode(row,env)).toThrow();
 expect(()=>guide.encode(row,terms,old)).toThrow();
});
test('stable tenant+row AAD and mutable business editor; cross tenant, wrong row and rounded id fail',()=>{
 const business={...row,business_id:7};const cipher=guide.encode(business,terms,env);
 expect(guide.decode({...business,user_id:B,terms_strict_encrypted:cipher},env)).toEqual(terms);
 for(const other of [{...business,business_id:8},{...business,id:'9007199254740994'},{...business,id:Number(row.id)},row]){
   expect(()=>guide.decode({...other,terms_strict_encrypted:cipher},env)).toThrow();
 }
 const personal=guide.encode(row,terms,env);
 expect(()=>guide.decode({...row,user_id:B,terms_strict_encrypted:personal},env)).toThrow();
});
test('both exact legacy formats and wrapped retired bootstrap readable only as legacy',()=>{
 const legacy=encryptJsonbPayload({terms},{table:'writing_style_guides',column:'terms',rowId:'user:'+A},old);
 expect(guide.legacyTerms({...row,terms:legacy},env)).toEqual(terms);
 expect(guide.legacyTerms({...row,terms},env)).toEqual(terms);
 expect(()=>guide.legacyTerms({...row,user_id:B,terms:legacy},env)).toThrow();
 expect(()=>guide.legacyTerms({...row,terms:{...legacy,secret:'x'}},env)).toThrow();
 expect(()=>guide.legacyTerms({...row,terms:{terms:{$encJson:'v2.invalid'}}},env)).toThrow();
});
test('malformed or unknown historical fields, oversized data and corrupt/discordant prior fail closed',()=>{
 for(const bad of [[{avoid:'a',use:'b',unknown:'raw'}],[{avoid:123,use:'b'}],Array(101).fill({avoid:'a',use:'b'}),[{avoid:'a'.repeat(121),use:'b'}],[{avoid:'\ud800',use:'b'}]]){
   expect(()=>guide.legacyTerms({...row,terms:bad},env)).toThrow();
 }
 const cipher=guide.encode(row,terms,env);
 expect(guide.validatePrior({...row,terms,terms_strict_encrypted:cipher},{strict:true,env})).toEqual(terms);
 expect(()=>guide.validatePrior({...row,terms:[],terms_strict_encrypted:cipher},{env})).toThrow();
 expect(()=>guide.validatePrior({...row,terms,terms_strict_encrypted:{terms:{$encPath:'bad'}}},{env})).toThrow();
 expect(()=>guide.validatePrior({...row,terms},{strict:true,env})).toThrow();
});
test('owner apply/verify/rotate requires actual explicit wrapped keys before queries',async()=>{
 const db={query:jest.fn()};
 for(const mode of ['apply','rotate'])await expect(maintenance.maintain(db,{mode,env:old})).rejects.toThrow();
 await expect(maintenance.verify(db,{env:old})).rejects.toThrow();
 expect(db.query).not.toHaveBeenCalled();
 expect(guide.requireKeys(env)).toEqual(expect.objectContaining({keyringMode:'explicit-wrapped',activeJsonbKeyId:'jsonb-fixture'}));
});
test('canonical runtime writers are pinned; other code only sees explicit scoped DTO and aggregate counts',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..');
 const writers=[];
 function visit(dir){
   for(const item of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){
     const file=path.join(dir,item.name);
     if(item.isDirectory())visit(file);
     else if(item.name.endsWith('.js')&&/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+(?:public\.)?writing_style_guides\b/i.test(fs.readFileSync(path.join(root,file),'utf8')))writers.push(file);
   }
 }
 for(const dir of ['services','controllers','routes','jobs','security'])visit(dir);
 expect(writers.sort()).toEqual(['security/writingStyleGuideMaintenance.js','services/writingAssistantStore.js']);
});
test('registry marks only additive strict JSONB envelope as staged, retains original debt',()=>{
 const registry=require('../security/dataClassificationRegistry.json');
 const table=registry.tables['public.writing_style_guides'];
 expect(table.terms_strict_encrypted).toEqual(['S3','encrypted',expect.any(String),{jsonb:true,keyPathStatus:'strict-envelope-staged-source-off'}]);
 expect(table.terms[1]).toBe('plaintext-debt');
 expect(table.terms[3].keyPathStatus).toBe('unclassified-pending-jsonb-phase');
 expect(registry.debtBaseline).toContain('public.writing_style_guides.terms');
});
