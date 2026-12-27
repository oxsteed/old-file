'use strict';
// Disposable in-memory PostgreSQL-compatible rehearsal. No real DB client,
// no production config/keys, no migration application, no canonical DROP.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const pkg=process.env.CONTACT_LEG3_PGLITE_MODULE;
if(!pkg||!path.isAbsolute(pkg))throw Error('Supply an absolute local PGlite module for isolated rehearsal');
const {PGlite}=require(pkg);
const root=path.resolve(__dirname,'../../..');
const docs=path.resolve(root,'../docs/encryption-contact-leg3-prep');
const from=(f)=>fs.readFileSync(path.join(root,f),'utf8');
const proto=f=>fs.readFileSync(path.join(docs,f),'utf8');
const {userContactColumns}=require('../../../security/contactFields');
const {createUserContactWriteMode,derivedContactMetadata}=require('../../../security/userContactWriteMode');
const mode=createUserContactWriteMode({encrypted:true,strictReads:true});
const env={ENCRYPTION_KEY:'34'.repeat(32)};
const paths=[
 'controllers/authController.js','controllers/helperRegistrationController.js','controllers/agentOnboardingController.js',
 'controllers/superAdminController.js','controllers/superAdminUserController.js','models/userModel.js',
 'services/adminAccountRequestService.js','services/creditStationsService.js','services/investorInvitationService.js','services/lender/inviteService.js',
];
const splitTop=text=>{
 const items=[];let start=0,depth=0,quote=false;
 for(let i=0;i<text.length;i++){
  const ch=text[i];if(ch==="'"&&text[i+1]==="'"&&quote){i++;continue;}
  if(ch==="'"){quote=!quote;continue;}if(quote)continue;
  if(ch==='(')depth++;else if(ch===')')depth--;else if(ch===','&&depth===0){items.push(text.slice(start,i).trim());start=i+1;}
 }
 items.push(text.slice(start).trim());return items;
};
function strictInserts(){
 return paths.map(file=>{
  const source=from(file);
  const match=[...source.matchAll(/contactWrite\.choose\(`(\s*INSERT INTO users[\s\S]*?)`,\s*`(\s*INSERT INTO users[\s\S]*?)`\)/g)];
  assert.equal(match.length,1,file);
  const sql=match[0][2].replace(/--[^\n]*/g,'');
  const insert=sql.slice(0,sql.indexOf('RETURNING')).trim();
  const open=insert.indexOf('('),close=insert.indexOf(')',open);
  const columns=splitTop(insert.slice(open+1,close));
  const valuesStart=insert.indexOf('(',insert.indexOf('VALUES',close));
  const values=splitTop(insert.slice(valuesStart+1,insert.lastIndexOf(')')));
  assert.equal(columns.length,values.length,file);
  assert(!columns.includes('email')&&!columns.includes('phone'),file);
  return {file,insert,columns,values};
 });
}
async function legacyCatalog(){
 const db=new PGlite();
 try{
  // Exact current column dependency shapes, with only required synthetic columns.
  await db.exec(`CREATE TABLE users(id UUID PRIMARY KEY DEFAULT gen_random_uuid(), email VARCHAR(255) NOT NULL UNIQUE,phone VARCHAR(20),
    password_hash VARCHAR,first_name VARCHAR,last_name VARCHAR,role TEXT,created_at TIMESTAMPTZ,updated_at TIMESTAMPTZ,
    membership_tier TEXT,trial_ends_at TIMESTAMPTZ,didit_status TEXT,didit_verified_at TIMESTAMPTZ,
    email_verified BOOLEAN DEFAULT TRUE,country TEXT DEFAULT 'US',zip_code TEXT,state TEXT);
    CREATE INDEX idx_users_email ON users(email);
    CREATE TABLE direct_geocode_cache(zip_code TEXT,lat NUMERIC,lng NUMERIC);`);
  await db.exec(from('migrations/190_registration_unique_constraint.sql'));
  await db.exec(from('migrations/196_email_verification_enforcement.sql'));
  await db.exec(from('migrations/908_users_country_confirmation.sql'));
  await db.exec(from('migrations/20261226201500_user_internal_system_classification.sql'));
  const legacyView=from('migrations/034_trial_identity_businesses.sql').match(/CREATE OR REPLACE VIEW user_effective_tier AS[\s\S]*?FROM users;/)[0];
  await db.exec(legacyView);
  const reports=await db.exec(proto('catalog-readiness.sql'));
  const text=JSON.stringify(reports.map(r=>r.rows));
  for(const needle of ['idx_users_email','uq_users_email_lower','user_effective_tier','register_user','trigger_require_reverify','trg_users_country_confirmation','trg_users_internal_system_classification'])assert(text.includes(needle),needle);
  await db.exec(proto('phone-evidence-bridge.prototype.sql'));
  for(const phone of [null,'+1 (123) 456-7890','abc+1 123-456-7890','1234567890','+1 123-456-789','+44 1234567890','++11234567890']){
    const {rows:[r]}=await db.query('SELECT users_canonical_phone_shape($1) AS value',[phone]);
    assert.equal(r.value,derivedContactMetadata('phone',phone));
  }
  const a=crypto.randomUUID();
  await db.query('INSERT INTO users(id,email,phone,country,state,zip_code) VALUES($1,$2,$3,$4,$5,$6)',[a,'fixture@oxsteed.internal','+1 1234567890','US','OH','45502']);
  await db.query('UPDATE users SET contact_phone_us_shape=FALSE WHERE id=$1',[a]);
  const {rows:[legacy]}=await db.query('SELECT contact_phone_us_shape,is_internal_contact_domain,country_confirmed,country_confirmation_source FROM users WHERE id=$1',[a]);
  assert.deepEqual(legacy,{contact_phone_us_shape:true,is_internal_contact_domain:true,country_confirmed:true,country_confirmation_source:'us_address_evidence'});
  console.log('PASS: exact legacy catalog exposes named view/index/trigger/routine blockers; additive bridge metadata matches legacy SQL.');
 }finally{await db.close();}
}
async function metadataOnly(){
 const inserts=strictInserts();
 const db=new PGlite();
 try{
  const essential={
   id:'UUID PRIMARY KEY',email_encrypted:'TEXT',email_blind_index:'TEXT',phone_encrypted:'TEXT',phone_blind_index:'TEXT',
   is_internal_contact_domain:'BOOLEAN',contact_phone_us_shape:'BOOLEAN',phone_number:'TEXT',phone_e164:'TEXT',
   deleted_at:'TIMESTAMPTZ',email_verified:'BOOLEAN DEFAULT TRUE',email_verified_at:'TIMESTAMPTZ',
   country:"TEXT DEFAULT 'US'",state:'TEXT',zip_code:'TEXT',country_confirmed:'BOOLEAN DEFAULT FALSE',
   country_confirmed_at:'TIMESTAMPTZ',country_confirmation_source:'TEXT',role:'TEXT',membership_tier:'TEXT',
   trial_ends_at:'TIMESTAMPTZ',didit_status:'TEXT',didit_verified_at:'TIMESTAMPTZ',
   city:'TEXT',address_line1:'TEXT',first_name:'TEXT',last_name:'TEXT',preferred_language:'TEXT',
   pending_email:'TEXT',email_change_old_token:'TEXT',email_change_new_token:'TEXT',
   email_change_requested_at:'TIMESTAMPTZ',email_change_old_confirmed_at:'TIMESTAMPTZ',email_change_new_confirmed_at:'TIMESTAMPTZ',
   phone_verified:'BOOLEAN',phone_verified_at:'TIMESTAMPTZ',updated_at:'TIMESTAMPTZ',
   bio:'TEXT',profile_photo_url:'TEXT',totp_secret:'TEXT',totp_enabled:'BOOLEAN',backup_codes:'TEXT',
   is_active:'BOOLEAN',deletion_scheduled_at:'TIMESTAMPTZ',username:'TEXT',pseudonymized_at:'TIMESTAMPTZ',
  };
  const columns=new Set(inserts.flatMap(x=>x.columns));
  const defs={...essential};
  for(const c of columns)if(!defs[c])defs[c]='TEXT';
  await db.exec('CREATE TABLE users('+Object.entries(defs).map(([k,v])=>k+' '+v).join(',')+');');
  await db.exec('CREATE UNIQUE INDEX uq_users_email_blind_index_active ON users(email_blind_index) WHERE deleted_at IS NULL AND email_blind_index IS NOT NULL;');
  await db.exec(proto('metadata-replacement.prototype.sql'));
  // Execute ten exact staged INSERT SQL alternatives on a schema where
  // legacy fields do not exist. Only RETURNING projections are replaced by
  // id because this narrow fixture does not model every unrelated DTO field.
  for(const [n,entry] of inserts.entries()){
   const id=crypto.randomUUID();
   const withPhone=entry.columns.includes('phone_encrypted');
   const c=userContactColumns(id,{email:'fixture'+n+'@'+(n%2?'oxsteed.internal':'example.invalid'),...(withPhone?{phone:'+1 1234567890'}:{})},env);
   const by={
    id,email_encrypted:c.email_encrypted,email_blind_index:c.email_blind_index,
    is_internal_contact_domain:mode.value(c,'email'),
    phone_encrypted:c.phone_encrypted,phone_blind_index:c.phone_blind_index,
    contact_phone_us_shape:withPhone?mode.value(c,'phone'):false,
    country:'US',state:'OH',zip_code:'45502',role:'customer',email_verified:true,
    trial_ends_at:new Date(Date.now()+3600000),membership_tier:'tier1',
   };
   const params=[];
   for(let i=0;i<entry.columns.length;i++){
    const placeholder=entry.values[i].match(/^\$(\d+)$/);if(!placeholder)continue;
    const k=entry.columns[i];params[Number(placeholder[1])-1]=Object.hasOwn(by,k)?by[k]:'fixture';
   }
   assert(!params.some(x=>typeof x==='string'&&x.includes('@')),entry.file);
   const result=await db.query(entry.insert+' RETURNING id',params);
   assert.equal(result.rows[0].id,id,entry.file);
   const {rows:[stored]}=await db.query('SELECT email_encrypted,email_blind_index,is_internal_contact_domain,phone_encrypted,phone_blind_index,contact_phone_us_shape FROM users WHERE id=$1',[id]);
   assert.equal(stored.is_internal_contact_domain,mode.value(c,'email'));
   assert.equal(stored.email_blind_index,c.email_blind_index);
   assert.equal(stored.contact_phone_us_shape,withPhone?true:false);
  }
  const id=crypto.randomUUID(),c=userContactColumns(id,{email:'fixture-meta@example.invalid',phone:'+1 1234567890'},env);
  await db.query(`INSERT INTO users(id,email_encrypted,email_blind_index,is_internal_contact_domain,phone_encrypted,phone_blind_index,contact_phone_us_shape,
    country,state,zip_code,email_verified,email_verified_at,membership_tier,trial_ends_at) VALUES($1,$2,$3,$4,$5,$6,$7,'US','OH','45502',TRUE,NOW(),'tier1',NOW()+INTERVAL '1 day')`,
    [id,c.email_encrypted,c.email_blind_index,false,c.phone_encrypted,c.phone_blind_index,true]);
  const snapshot=async()=> (await db.query('SELECT * FROM users WHERE id=$1',[id])).rows[0];
  // Exact staged update SQL under a real metadata-only table. RETURNING
  // projection is omitted only where unrelated DTO columns aren't modeled.
  function strictUpdate(file,token){
    const matches=[...from(file).matchAll(/contactWrite\.choose\(`(\s*UPDATE users[\s\S]*?)`,\s*`(\s*UPDATE users[\s\S]*?)`\)/g)];
    const selected=matches.find(m=>m[2].includes(token));assert(selected,file);
    const q=selected[2].split(/\bRETURNING\b/i)[0].replace(/\$\{contactRead\.encrypted[^}]*\}/g,' AND deleted_at IS NULL').trim();
    assert(!/\b(?:email|phone)\b/.test(q),file);return q;
  }
  const localPhone=userContactColumns(id,{phone:'1234567890'},env);
  await db.query(strictUpdate('controllers/adminSelfSettingsController.js','contact_phone_us_shape = COALESCE'),[id,'Fixture','Name',false,'en',localPhone.phone_encrypted,localPhone.phone_blind_index]);
  assert.equal((await snapshot()).contact_phone_us_shape,false);
  await db.query(strictUpdate('controllers/adminSelfSettingsController.js','contact_phone_us_shape = COALESCE'),[id,null,null,null,'fr',null,null]);
  assert.equal((await snapshot()).phone_encrypted,localPhone.phone_encrypted);assert.equal((await snapshot()).preferred_language,'fr');
  await db.query(strictUpdate('controllers/mobileController.js','contact_phone_us_shape = CASE'),[true,'en','US','fixture','Springfield','OH','45502',id,c.phone_encrypted,c.phone_blind_index]);
  assert.equal((await snapshot()).contact_phone_us_shape,true);
  await db.query(strictUpdate('controllers/helperRegistrationController.js','contact_phone_us_shape = $1'),[false,'Fixture','OH','45502',id,true,localPhone.phone_encrypted,localPhone.phone_blind_index]);
  assert.equal((await snapshot()).contact_phone_us_shape,false);
  // Verified number is intentionally a separate old alias, not canonical DB phone.
  await db.query(strictUpdate('services/smsNotificationService.js','contact_phone_us_shape = $5'),[c.phone,id,c.phone_encrypted,c.phone_blind_index,true]);
  assert.equal((await snapshot()).phone_number,c.phone);assert.equal((await snapshot()).phone_verified,true);
  await db.query(strictUpdate('services/adminPhoneVerificationService.js','contact_phone_us_shape = $5'),[localPhone.phone,id,localPhone.phone_encrypted,localPhone.phone_blind_index,false]);
  assert.equal((await snapshot()).phone_number,localPhone.phone);assert.equal((await snapshot()).contact_phone_us_shape,false);
  assert.equal((await snapshot()).country_confirmation_source,'us_address_evidence');
  const rotated=userContactColumns(id,{email:c.email},env);
  await db.query('UPDATE users SET email_encrypted=$2 WHERE id=$1',[id,rotated.email_encrypted]);
  assert.equal((await snapshot()).email_verified,true); // unchanged identity, fresh ciphertext
  await assert.rejects(db.query('UPDATE users SET is_internal_contact_domain=TRUE WHERE id=$1',[id]));
  await assert.rejects(db.query('UPDATE users SET contact_phone_us_shape=TRUE WHERE id=$1',[id]));
  const changed=userContactColumns(id,{email:'fixture-meta@oxsteed.internal'},env);
  await db.query(strictUpdate('controllers/authController.js','SET is_internal_contact_domain = $1'),[true,id,changed.email_blind_index,changed.email_encrypted]);
  assert.equal((await snapshot()).email_verified,false);assert.equal((await snapshot()).email_verified_at,null);
  await db.query("UPDATE users SET country='CA' WHERE id=$1",[id]);
  assert.equal((await snapshot()).country_confirmation_source,'changed');
  // Effective tier contract's non-contact metadata, no email/phone/cipher projection.
  const {rows:[tier]}=await db.query('SELECT * FROM user_effective_tier_metadata_preview WHERE id=$1',[id]);
  assert.equal(tier.effective_tier,'pro');assert.equal(tier.is_trial_active,true);
  assert(!Object.hasOwn(tier,'email')&&!Object.hasOwn(tier,'email_encrypted'));
  // Soft retention retains contact, duplicate active re-registration blocks restore.
  await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[id]);
  const other=crypto.randomUUID(),duplicate=userContactColumns(other,{email:changed.email},env);
  await db.query('INSERT INTO users(id,email_encrypted,email_blind_index,is_internal_contact_domain,contact_phone_us_shape) VALUES($1,$2,$3,TRUE,FALSE)',[other,duplicate.email_encrypted,duplicate.email_blind_index]);
  await assert.rejects(db.query('UPDATE users SET deleted_at=NULL WHERE id=$1',[id]));
  await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[other]);
  await db.query('UPDATE users SET deleted_at=NULL WHERE id=$1',[id]);
  assert.equal((await snapshot()).deleted_at,null);
  // Irrecoverable erasure needs no key, clears metadata and canonical crypto.
  await db.query('UPDATE users SET deleted_at=NOW() WHERE id=$1',[id]);
  await db.query(strictUpdate('jobs/scheduledDeletionJob.js','is_internal_contact_domain = NULL'),[id]);
  await db.query('UPDATE users SET country_confirmed=FALSE,country_confirmation_source=NULL,country_confirmed_at=NULL WHERE id=$1',[id]);
  const erased=await snapshot();
  assert.equal(erased.email_encrypted,null);assert.equal(erased.is_internal_contact_domain,null);assert.equal(erased.contact_phone_us_shape,false);assert.equal(erased.country_confirmed,false);
  await assert.rejects(db.query('UPDATE users SET deleted_at=NULL WHERE id=$1',[id]));
  console.log('PASS: ten actual staged INSERT and seven staged UPDATE SQL alternatives on metadata-only schema; index change reverification, ciphertext rotation, country evidence, metadata guard, active uniqueness, retained restore, erasure, view.');
 }finally{await db.close();}
}
(async()=>{await legacyCatalog();await metadataOnly();})().catch(e=>{console.error(e instanceof assert.AssertionError?'Synthetic assertion failed: '+e.message:'Synthetic SQL fixture failed: '+e.message);process.exitCode=1;});
