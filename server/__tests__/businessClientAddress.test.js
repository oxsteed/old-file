'use strict';
const fs=require('node:fs'),path=require('node:path');
const {generateExplicitKeyring,encryptValue}=require('../utils/encryptionKeyring');
const {binding,rowIdText,businessIdText,addressValue,encodeAddress,decodeAddress,validatePriorAddress,requireAddressKeys,createAddressMode,addressMode}=require('../security/businessClientAddress');

const {parseArgs,main}=require('../scripts/businessClientAddressMaintenance');
const {assertOwnerMaintenance,runOwnerMaintenance}=require('../security/businessClientAddressMaintenance');
const {classifyColumn}=require('../security/dataClassification');
const {ENCRYPTED_COLUMNS}=require('../security/encryptedColumns');
const env={OXSTEED_KEK:'54'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'addressfixture'}));
const rowId='9223372036854775806',tenant='2147483647',raw='  Fixture Address / A  ';
function row(value=raw,id=rowId,business=tenant){
 return {id,business_id:business,address_line:value,address_line_encrypted:encodeAddress(business,id,value,env),deleted_at:null};
}
test('composite binding exact BIGINT and tenant, typed null/empty/string and exact old representations',()=>{
 expect(binding(tenant,rowId).rowId).toBe(tenant+':'+rowId);
 expect(rowIdText('9007199254740992')).toBe('9007199254740992');
 expect(()=>rowIdText(9007199254740992)).toThrow();
 expect(()=>rowIdText('9223372036854775808')).toThrow();
 expect(()=>businessIdText('2147483648')).toThrow();
 expect(addressValue('')).toBe('');expect(addressValue(null)).toBeNull();
 const r=row();
 expect(decodeAddress(r,env)).toBe(raw);expect(r.address_line_encrypted).not.toContain(raw);
 expect(decodeAddress(row(null),env)).toBeNull();expect(decodeAddress(row(''),env)).toBe('');
 expect(()=>decodeAddress({...r,business_id:'7'},env)).toThrow();
 expect(()=>decodeAddress({...r,id:'9223372036854775805'},env)).toThrow();
 expect(()=>validatePriorAddress({...r,address_line:'changed'},{env})).toThrow();
 expect(()=>validatePriorAddress({...r,address_line_encrypted:null},{strict:true,env})).toThrow();
 expect(validatePriorAddress({...r,address_line_encrypted:null},{env})).toBe(raw);
 expect(()=>decodeAddress({...r,address_line_encrypted:encryptValue(' null ',binding(tenant,rowId),env)},env)).toThrow();
 expect(()=>addressValue('a'.repeat(256))).toThrow();expect(()=>addressValue({a:1})).toThrow();
});
test('frozen stage/read gates ON irrespective of env, explicit historical legacy projection/response and strict posture',()=>{
 const prior=process.env.BUSINESS_CLIENT_ADDRESS_DUAL_WRITE;process.env.BUSINESS_CLIENT_ADDRESS_DUAL_WRITE='true';
 try {expect(addressMode.dualWrite).toBe(true);expect(addressMode.strictRead).toBe(true);}
 finally{if(prior===undefined)delete process.env.BUSINESS_CLIENT_ADDRESS_DUAL_WRITE;else process.env.BUSINESS_CLIENT_ADDRESS_DUAL_WRITE=prior;}
 expect(()=>createAddressMode({strictRead:true})).toThrow();
 const legacy=createAddressMode();
 expect(legacy.addressProjection('bc')).toBe('bc.address_line');
 expect(legacy.serialize({...row(),address_line_encrypted:'corrupt'})).toMatchObject({address_line:raw,id:rowId});
 expect(legacy.serialize(row())).not.toHaveProperty('address_line_encrypted');
 expect(addressMode.serialize(row(),env)).toHaveProperty('address_line',raw);
 const stage=createAddressMode({dualWrite:true});
 expect(()=>stage.encoded(tenant,rowId,raw,{OXSTEED_KEK:env.OXSTEED_KEK})).toThrow();
 expect(decodeAddress({id:rowId,business_id:tenant,...stage.encoded(tenant,rowId,null,env)},env)).toBeNull();
 const strict=createAddressMode({dualWrite:true,strictRead:true});
 expect(strict.addressProjection('bc')).toBe('bc.address_line_encrypted');
 expect(strict.rowProjection()).not.toMatch(/\baddress_line\b/);
 expect(strict.serialize(row(),env)).toHaveProperty('address_line',raw);
 expect(()=>strict.serialize({...row(),address_line_encrypted:null},env)).toThrow();
 const old=JSON.parse(env.OXSTEED_DEK_KEYRING);
 const next=generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'addressnext'}).find(k=>k.purpose==='address');
 const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(k=>k.purpose==='address'?{...k,status:'retired'}:k),next])};
 expect(decodeAddress(row(),rotated)).toBe(raw);
 expect(()=>strict.serialize(row(),rotated)).toThrow('coverage unavailable');
 expect(()=>validatePriorAddress(row(),{strict:true,env:rotated})).toThrow('coverage unavailable');
 const boot=generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:'55'.repeat(32),version:'addressboot'});
 const bootstrapActive={...env,OXSTEED_DEK_KEYRING:JSON.stringify(boot.map(k=>k.purpose==='address'?{...k,status:k.keyId.includes('bootstrap')?'active':'retired'}:k))};
 expect(()=>requireAddressKeys(bootstrapActive)).toThrow();

});
test('owner mutation/verification explicit wrapped keys before SQL; dedicated exact rotation, no enable env or generic single-binding registry',async()=>{
 let fixture;
 jest.isolateModules(()=>{
  jest.doMock('../security/businessClientAddressActivation',()=>({dualWrite:true,strictRead:false,ownerMaintenance:true}));
  fixture=require('../security/businessClientAddressMaintenance');
 });
 jest.dontMock('../security/businessClientAddressActivation');
 const db={connect:jest.fn()};
 for(const bad of [{OXSTEED_KEK:env.OXSTEED_KEK},{...env,OXSTEED_KEK:undefined,ENCRYPTION_KEY:env.OXSTEED_KEK},{}]){
   for(const mode of ['apply','rotate','verify'])await expect(fixture.runOwnerMaintenance(db,{mode,env:bad})).rejects.toThrow();
 }
 expect(db.connect).not.toHaveBeenCalled();
 expect(requireAddressKeys(env)).toMatchObject({keyringMode:'explicit-wrapped',kekSource:'OXSTEED_KEK',activeAddressKeyId:'address-addressfixture'});
 expect(()=>parseArgs(['--apply'])).toThrow();expect(()=>parseArgs(['--rotate'])).toThrow();
 expect(ENCRYPTED_COLUMNS.find(entry=>entry.table==='public.business_clients'&&entry.column==='address_line_encrypted')).toBeUndefined();
 const r=row(),calls=[];
 const query=jest.fn(async(sql,args)=>{
   calls.push({sql,args});
   if(/^(SET|RESET) row_security/.test(sql))return{rows:[]};
   if(sql.includes("current_setting('row_security')"))return{rows:[{rls:'off'}]};
   if(sql.includes('FROM pg_catalog.pg_class'))return{rows:[{relkind:'r',inherited:false}]};
   if(sql.includes('FROM pg_catalog.pg_attribute'))return{rows:[['address_line','character varying(255)',false],['address_line_encrypted','text',false],['business_id','integer',true],['deleted_at','timestamp with time zone',false],['id','bigint',true]].map(([name,type,required])=>({name,type,required}))};
   if(sql.includes('FROM pg_catalog.pg_index'))return{rows:[{name:'id'}]};
   if(sql.includes('COUNT(*)'))return{rows:[{n:calls.some(c=>c.sql.includes('UPDATE public.business_clients'))?0:1}]};
   if(sql.includes('SELECT id::text'))return{rows:[{...r,address_line_encrypted:null}]};
   if(sql.includes('UPDATE public.business_clients')){expect(args.slice(1)).toEqual([rowId,tenant,raw,null]);return{rowCount:1};}
   throw Error('unexpected SQL');
 });
 const writeDb={connect:async()=>({query,release:jest.fn()})};
 expect(await fixture.runOwnerMaintenance(writeDb,{mode:'dry-run'})).toMatchObject({mode:'dry-run',remaining:1});
 const report=await fixture.runOwnerMaintenance(writeDb,{mode:'apply',env,maxBatches:1});
 expect(report).toMatchObject({converted:1,remaining:0,errors:0});
 expect(JSON.stringify(report)).not.toContain(raw);
});
test('scope writer/read inventory: only concrete CRM controller and dedicated helper SQL touches this address, other geo column remains debt',()=>{
 const root=path.resolve(__dirname,'..'),files=[];
 function walk(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){
  if(['node_modules','__tests__','migrations','scripts','coverage'].includes(item.name))continue;
  const full=path.join(dir,item.name);if(item.isDirectory()){walk(full);continue;}
  if(!/\.(js|cjs)$/.test(item.name))continue;
  const src=fs.readFileSync(full,'utf8'),rel=path.relative(root,full);
  if(/\b(?:INSERT INTO|UPDATE)\s+(?:public\.)?business_clients\b/i.test(src))files.push(rel);
 }}
 walk(root);expect(files.sort()).toEqual(['controllers/businessClientsController.js','security/businessClientAddressMaintenance.js']);
 expect(classifyColumn('public.business_clients','address_line','varchar').protection).toBe('plaintext-debt');
 expect(classifyColumn('public.business_clients','postal_code','varchar').protection).toBe('plaintext-debt');
 expect(classifyColumn('public.business_clients','address_line_encrypted','text').protection).toBe('encrypted');
});

test('all operational maintenance modes refuse while owner source gate is OFF before DB or key lookup',async()=>{
 const frozen=require('../security/businessClientAddressActivation');expect(frozen).toEqual({dualWrite:true,strictRead:true,ownerMaintenance:false});expect(Object.isFrozen(frozen)).toBe(true);
 const db={connect:jest.fn(),query:jest.fn()};
 const log=jest.spyOn(console,'error').mockImplementation(()=>{});
 try{
  for(const mode of ['dry-run','verify','apply','rotate']){
   expect(()=>assertOwnerMaintenance(mode)).toThrow('owner maintenance disabled');
   await expect(runOwnerMaintenance(db,{mode,env})).rejects.toThrow('owner maintenance disabled');
   const args=['--'+mode,...(['apply','rotate'].includes(mode)?['--ack-ciphertext-only']:[])];
   expect(await main(args)).toBe(1);
  }
  expect(db.connect).not.toHaveBeenCalled();expect(db.query).not.toHaveBeenCalled();
 }finally{log.mockRestore();}
});
