'use strict';
const {generateExplicitKeyring,encryptValue}=require('../utils/encryptionKeyring');
const offer=require('../security/careerOfferCompensation');
const activation=require('../security/careerOfferCompensationActivation');
const maintenance=require('../security/careerOfferCompensationMaintenance');
const env={OXSTEED_KEK:'31'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
const id='9007199254740993',app='9007199254740995';
function row({compensation='123.45',pay='12344',shape='object',payShape='number',payText='12300',rest={title:'Synthetic'}}={}){
 const r={id,application_id:app,compensation_offer_id:id,compensation,pay_cents:pay,source_snapshot_shape:shape,source_snapshot_pay_shape:payShape,source_snapshot_pay_text:payText,compensation_snapshot_shape:shape,compensation_snapshot_rest:rest};
 const state=shape===null?{kind:'sql-null'}:shape==='null'?{kind:'json-null'}:payShape===null?{kind:'missing'}:payShape==='null'?{kind:'null'}:{kind:'number',value:Number(payText)};
 for(const f of offer.FIELDS)r[f+'_encrypted']=offer.encode(r,f,f==='snapshot_pay'?state:r[f],env);
 return r;
}
function strictRow(r){const {compensation,pay_cents,source_snapshot_shape,source_snapshot_pay_shape,source_snapshot_pay_text,...rest}=r;return rest;}
test('source-off gate cannot be enabled by environment and strict requires writer',()=>{
 expect(activation).toEqual({dualWrite:false,strictRead:false,ownerMaintenance:false});expect(Object.isFrozen(activation)).toBe(true);
 expect(offer.mode.columns('of')).toBe('of.*');
 expect(()=>offer.createMode({strictRead:true})).toThrow();
});
test('exact nullable NUMERIC and BIGINT mirrors remain independent, DTO types and snapshot remainder unchanged',()=>{
 const r=row(),v=offer.validatePrior(r,{strict:true,env});
 expect(v).toEqual({compensation:'123.45',pay_cents:'12344',snapshot_pay:{kind:'number',value:12300}});
 expect(offer.hydrate(strictRow(r),{env})).toEqual({id,application_id:app,compensation:'123.45',pay_cents:'12344',accepted_terms_snapshot:{title:'Synthetic',pay_cents:12300}});
 expect(offer.hydrate(strictRow(r),{env,kind:'jsonPay'})).toEqual({id,application_id:app,pay_cents:12344});
 expect(offer.readStrict(row({compensation:'9999999999.99',pay:'9223372036854775807'}),env).pay_cents).toBe('9223372036854775807');
 expect(()=>offer.hydrate(strictRow(row({pay:'9223372036854775807'})),{env,kind:'jsonPay'})).toThrow();
 for(const v of [undefined,0,'0','1.001','10000000000.00','NaN','+1.00','-0.00'])expect(()=>offer.value('compensation',v)).toThrow();
 for(const v of [undefined,true,'1.2','-1','9223372036854775808',Number(id)])expect(()=>offer.value('pay_cents',v)).toThrow();
});
test.each([
 [null,null,null,null,{kind:'sql-null'},null],
 ['null',null,null,null,{kind:'json-null'},null],
 ['object',null,null,{}, {kind:'missing'},{}],
 ['object','null',null,{title:'Synthetic'},{kind:'null'},{title:'Synthetic',pay_cents:null}],
 ['object','number','0',{}, {kind:'number',value:0},{pay_cents:0}],
])('snapshot typed state %p %p', (shape,payShape,payText,rest,state,result)=>{
 const r=row({compensation:null,pay:null,shape,payShape,payText,rest});
 expect(offer.validatePrior(r,{strict:true,env})).toEqual({compensation:null,pay_cents:null,snapshot_pay:state});
 expect(offer.hydrate(strictRow(r),{env}).accepted_terms_snapshot).toEqual(result);
});
test('wrong row, wrong application, switched ciphertext field, altered legacy, invalid snapshot and wrong type refuse',()=>{
 const r=row();
 for(const bad of [{...r,id:'9007199254740994'},{...r,application_id:'9007199254740996'},{...r,id:Number(id)},{...r,pay_cents_encrypted:r.compensation_encrypted}]){
   expect(()=>offer.readStrict(bad,env)).toThrow();
 }
 expect(()=>offer.validatePrior({...r,pay_cents:'8'},{strict:true,env})).toThrow();
 expect(()=>offer.validatePrior({...r,source_snapshot_shape:'array'},{strict:true,env})).toThrow();
 expect(()=>offer.validatePrior({...r,source_snapshot_pay_text:'1.25'},{strict:true,env})).toThrow();
 expect(()=>offer.hydrate({...strictRow(r),compensation_snapshot_rest:{pay_cents:999}},{env})).toThrow();
 expect(()=>offer.hydrate({...strictRow(r),compensation_snapshot_shape:null},{env})).toThrow();
 expect(()=>offer.readStrict({...r,compensation_offer_id:null},env)).toThrow();
 const bootstrap={ENCRYPTION_KEY:'31'.repeat(32)};
 expect(()=>offer.requireKeys(bootstrap)).toThrow();
 expect(()=>offer.encode(r,'pay_cents','12344',bootstrap)).toThrow();
 const cipher=encryptValue(JSON.stringify('12344'),offer.binding(r,'pay_cents'),bootstrap);
 const wrapped={OXSTEED_KEK:env.OXSTEED_KEK};
 wrapped.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:wrapped.OXSTEED_KEK,oldEncryptionKeyHex:bootstrap.ENCRYPTION_KEY,version:'withretired'}));
 expect(()=>offer.readStrict({...r,pay_cents_encrypted:cipher},wrapped)).toThrow();
});
test('owner apply, verify and rotate reject missing explicit wrapped key before touching db',async()=>{
 const db={query:jest.fn()};
 for(const mode of ['apply','rotate'])await expect(maintenance.maintain(db,{mode,env:{}})).rejects.toThrow();
 await expect(maintenance.verify(db,{env:{}})).rejects.toThrow();
 expect(db.query).not.toHaveBeenCalled();
});
test('canonical insert and accepted snapshot writer coverage fail when a new writer appears',()=>{
 const fs=require('node:fs'),path=require('node:path'),root=path.join(__dirname,'..'),insert={},snapshot={};
 function visit(dir){for(const e of fs.readdirSync(path.join(root,dir),{withFileTypes:true})){
  const file=path.join(dir,e.name);if(e.isDirectory())visit(file);else if(e.name.endsWith('.js')){
    const s=fs.readFileSync(path.join(root,file),'utf8');
    const i=[...s.matchAll(/INSERT\s+INTO\s+(?:public\.)?career_offers\b/gi)].length;
    const u=[...s.matchAll(/UPDATE\s+(?:public\.)?career_offers\s+SET[^;]+?accepted_terms_snapshot\s*=/gi)].length;
    if(i)insert[file]=i;if(u)snapshot[file]=u;
    if(i||u)expect([...s.matchAll(/compensation\.writeActual\(/g)].length).toBeGreaterThanOrEqual(i+u);
  }
 }}
 for(const d of ['controllers','services','jobs','routes'])visit(d);
 expect(insert).toEqual({'services/careers/offers.js':1});expect(snapshot).toEqual({'services/careers/offers.js':1});
});
