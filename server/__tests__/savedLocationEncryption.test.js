'use strict';
jest.unmock('../utils/transaction');
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const helper=require('../security/savedLocationEncryption');
const {seal,unseal,legacyProof,sweepOwned,create,update}=helper.testOnly;
const kek='a'.repeat(64);
const old=generateExplicitKeyring({newKekHex:kek,version:'locfixture1'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(old)};
const newer={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...old.map(e=>({...e,status:'retired'})),...generateExplicitKeyring({newKekHex:kek,version:'locfixture2'})])};
const owner=crypto.randomUUID(),other=crypto.randomUUID();
const row={id:crypto.randomUUID(),user_id:owner,label:'Synthetic home 🏠',address:'Synthetic address 1',entry_instructions:'',private_notes:'owner-only fixture'};
test('source writer/read gates on; owner maintenance off; owner and row authenticated; optional null vs empty; delegates never decrypt private notes',async()=>{
 expect([helper.STAGE_SAVED_LOCATIONS,helper.READ_SAVED_LOCATIONS,helper.OWNER_SAVED_LOCATION_SWEEP]).toEqual([true,true,false]);
 await expect(helper.ownerSweep({},{})).rejects.toThrow('Saved location unavailable');
 const encrypted={...row,...seal(row,env)};
 expect(encrypted.address_encrypted).toMatch(/^v2\.address-/);
 expect(encrypted.entry_instructions_present).toBe(true);
 expect(unseal(encrypted,{env})).toEqual({label:row.label,address:row.address,entry_instructions:'',private_notes:row.private_notes});
 expect(unseal({...encrypted,private_notes_encrypted:'corrupt'},{env,shared:true})).toEqual({label:row.label,address:row.address,entry_instructions:''});
 expect(()=>unseal({...encrypted,private_notes_encrypted:'corrupt'},{env})).toThrow('Saved location unavailable');
 for(const replacement of [{id:crypto.randomUUID()},{user_id:other},{private_notes_present:false,private_notes_encrypted:null},{address_encrypted:encrypted.label_encrypted}]){
  expect(()=>unseal({...encrypted,...replacement},{env})).toThrow();
 }
 expect(()=>unseal({...encrypted,private_notes_present:false},{env})).toThrow();
 expect(()=>seal(row,{ENCRYPTION_KEY:'b'.repeat(64)})).toThrow();
 expect(()=>seal(row,{...env,ENCRYPTION_KEY:kek})).toThrow();
 expect(helper.projection({shared:true,read:true})).not.toContain('private_notes');
 expect(helper.projection({read:true})).not.toMatch(/\baddress\b/);
 const dto=helper.present(encrypted,{shared:true,read:true,env});
 expect(dto.address).toBe(row.address);expect(dto).not.toHaveProperty('user_id');expect(dto).not.toHaveProperty('private_notes');
 expect(JSON.stringify(dto)).not.toContain(encrypted.address_encrypted);
});
test('only named helper writes body fields and both legacy read scopes remain intact',()=>{
 const root=path.join(__dirname,'..');
 const paths=[];
 function walk(dir){
  for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
   if(['node_modules','__tests__','migrations','dist','runtime','public','vendor'].includes(ent.name)||ent.name.startsWith('.'))continue;
   const full=path.join(dir,ent.name);
   if(ent.isDirectory())walk(full);
   else if(/\.(js|cjs|mjs|ts)$/.test(ent.name)&&/\bcustomer_saved_locations\b/.test(fs.readFileSync(full,'utf8')))paths.push(path.relative(root,full));
  }
 }
 walk(root);
 expect(paths.sort()).toEqual(['controllers/householdController.js','controllers/lifeDashboardController.js','security/savedLocationEncryption.js','security/dataClassification.js'].sort());
 const ownerController=fs.readFileSync(path.join(root,'controllers/lifeDashboardController.js'),'utf8');
 const sharedController=fs.readFileSync(path.join(root,'controllers/householdController.js'),'utf8');
 expect(ownerController).toContain('savedLocationCrypto.create(db,req.user.id');
 expect(ownerController).toContain('savedLocationCrypto.update(db,id,req.user.id');
 expect(ownerController).toContain('WHERE user_id = $1');
 expect(sharedController).toContain('WHERE user_id = $1 AND shared_with_household = TRUE AND is_archived = FALSE');
 expect(sharedController).toContain('savedLocationCrypto.projection({shared:true})');
});
const pgModule=process.env.PGLITE_MODULE;
(pgModule?test:test.skip)('actual disposable PostgreSQL migration twice, create/edit/default scope, strict delegate projection, legacy sweep and active-key rotation',async()=>{
 const {PGlite}=require(pgModule),pg=new PGlite(),pool={connect:async()=>({query:(...args)=>pg.query(...args),release(){}})};
 try{
  await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY)');
  await pg.query('INSERT INTO users VALUES($1),($2)',[owner,other]);
  await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261119210400_customer_saved_locations.sql'),'utf8'));
  await pg.exec(`ALTER TABLE customer_saved_locations ADD COLUMN shared_with_household boolean NOT NULL DEFAULT false,
   ADD COLUMN entry_preset varchar(30),ADD COLUMN private_notes text,ADD COLUMN is_archived boolean NOT NULL DEFAULT false`);
  const migration=fs.readFileSync(path.join(__dirname,'../migrations/20261227030800_saved_location_encryption.sql'),'utf8');
  await pg.exec(migration);await pg.exec(migration);
  const a=await create(pool,owner,['Fixture label','Fixture address','',true,'parking','Private fixture',true],{stage:true,read:false,env});
  expect(a).toMatchObject({label:'Fixture label',address:'Fixture address',entry_instructions:'',private_notes:'Private fixture',is_default:true});
  const b=await create(pool,owner,['Fixture two','Fixture two address',null,true,null,null,false],{stage:true,read:true,env});
  expect(b).toMatchObject({entry_instructions:null,private_notes:null,is_default:true});
  expect((await pg.query('SELECT count(*)::int n FROM customer_saved_locations WHERE user_id=$1 AND is_default',[owner])).rows[0].n).toBe(1);
  expect(await update(pool,a.id,other,[null,'wrong',null,null,null,null,null,null],{stage:true,read:true,env})).toBeNull();
  const changed=await update(pool,a.id,owner,[null,'new address',null,true,null,'',null,null],{stage:true,read:true,env});
  expect(changed).toMatchObject({address:'new address',label:'Fixture label',entry_instructions:'',private_notes:'',is_default:true});
  expect((await pg.query('SELECT count(*)::int n FROM customer_saved_locations WHERE user_id=$1 AND is_default',[owner])).rows[0].n).toBe(1);
  const {rows:[shared]}=await pg.query('SELECT '+helper.projection({shared:true,read:true})+' FROM customer_saved_locations WHERE user_id=$1 AND shared_with_household AND NOT is_archived',[owner]);
  expect(helper.present(shared,{shared:true,read:true,env})).toMatchObject({address:'new address',entry_instructions:''});
  expect(shared).not.toHaveProperty('private_notes_encrypted');
  // A legacy-only row can be backfilled in bounded owner scope. A foreign
  // unclassified row is untouched; plaintext is retained for rollback.
  const legacy=await create(pool,owner,['legacy','legacy address',null,false,null,null,false],{stage:false,read:false,env});
  const foreign=await create(pool,other,['other','other address',null,false,null,null,false],{stage:false,read:false,env});
  expect(await sweepOwned(pool,{ownerId:owner,mode:'verify',env})).toMatchObject({checked:3,missing:1,invalid:0,active:2,complete:true});
  expect(await sweepOwned(pool,{ownerId:owner,mode:'apply',env})).toMatchObject({updated:1,missing:1});
  expect((await pg.query('SELECT address,location_encryption_version FROM customer_saved_locations WHERE id=$1',[legacy.id])).rows[0]).toEqual({address:'legacy address',location_encryption_version:2});
  expect((await pg.query('SELECT location_encryption_version FROM customer_saved_locations WHERE id=$1',[foreign.id])).rows[0].location_encryption_version).toBeNull();
  expect(await sweepOwned(pool,{ownerId:owner,mode:'verify',env:newer})).toMatchObject({retired:3,active:0,missing:0});
  expect(await sweepOwned(pool,{ownerId:owner,mode:'rotate',env:newer})).toMatchObject({updated:3,retired:3});
  expect(await sweepOwned(pool,{ownerId:owner,mode:'verify',env:newer})).toMatchObject({active:3,missing:0,retired:0,invalid:0});
  const {rows:[copy]}=await pg.query('SELECT address_encrypted FROM customer_saved_locations WHERE id=$1',[b.id]);
  await pg.query('UPDATE customer_saved_locations SET address_encrypted=$2 WHERE id=$1',[a.id,copy.address_encrypted]);
  await expect(update(pool,a.id,owner,[null,'bad overwrite',null,null,null,null,null,null],{stage:true,read:true,env:newer})).rejects.toThrow('Saved location unavailable');
  expect(await sweepOwned(pool,{ownerId:owner,mode:'verify',env:newer})).toMatchObject({invalid:1,active:2,complete:true});
 }finally{await pg.close();}
},30000);
