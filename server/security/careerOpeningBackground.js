'use strict';
const {encryptValue,decryptValue,loadKeyring,bootstrapKeyId,classifyCiphertext}=require('../utils/encryptionKeyring');
const activation=require('./careerOpeningBackgroundActivation');
const TABLE='career_opening_background_private';
const FIELDS=Object.freeze(['background_check_package','background_check_reason']);
const CIPHERS=Object.freeze(FIELDS.map(field=>field+'_encrypted'));
// Explicit strict projection prevents wildcard legacy-column reads. Registry
// parity is pinned by the writer/read coverage test; no runtime schema lookup.
const NON_BACKGROUND=Object.freeze([
  "ai_ranking_enabled",
  "allow_guest_applications",
  "applications_close_at",
  "background_check_required",
  "benefits",
  "benefits_summary",
  "boost_id",
  "brand_id",
  "business_id",
  "city",
  "closed_at",
  "closes_at",
  "compensation_max",
  "compensation_min",
  "compensation_period",
  "content_locale",
  "country_code",
  "created_at",
  "created_by",
  "currency_code",
  "department",
  "description",
  "employer_model",
  "employer_type",
  "employment_type",
  "experience_level",
  "filled_at",
  "hide_identity_until_offer",
  "hiring_event_id",
  "id",
  "industry",
  "is_internal",
  "job_role_code",
  "languages",
  "location_ids",
  "min_age",
  "min_age_reason",
  "moderation_status",
  "opens_at",
  "path_stage",
  "pay_required_reason",
  "postal_centroid_id",
  "posted_by_agency_id",
  "preferred_credentials",
  "promoted_until",
  "published_at",
  "region",
  "region_id",
  "removed_at",
  "removed_by",
  "removed_reason",
  "required_credentials",
  "required_languages",
  "requirement_tags",
  "requirements",
  "restaurant_id",
  "same_day_hire",
  "schedule_summary",
  "screener_auto_reject",
  "search_tsv",
  "slug",
  "sponsorship_available",
  "status",
  "team_role",
  "timezone",
  "title",
  "translations",
  "updated_at",
  "urgently_hiring",
  "work_authorization",
  "workplace_type"
]);
function rowId(raw){
 if(typeof raw!=='string'&&typeof raw!=='bigint'&&!(typeof raw==='number'&&Number.isSafeInteger(raw)))throw Error('Invalid opening identity');
 if(!/^-?\d+$/.test(String(raw)))throw Error('Invalid opening identity');
 const n=BigInt(raw);if(n< -9223372036854775808n||n>9223372036854775807n)throw Error('Invalid opening identity');return n.toString();
}
function binding(id,field){
 if(!FIELDS.includes(field))throw Error('Invalid opening background field');
 return {purpose:'background',table:TABLE,column:field+'_encrypted',rowId:rowId(id)};
}
// TEXT storage has no length constraint. Preserve historical exact strings
// including empty, rather than silently truncating to current editor limits.
function value(raw){
 if(raw===null)return null;
 if(typeof raw!=='string'||raw.includes('\0')||Buffer.from(raw,'utf8').toString('utf8')!==raw)throw Error('Invalid opening background value');
 return raw;
}
function encode(id,field,raw,env=process.env){return encryptValue(JSON.stringify(value(raw)),binding(id,field),env);}
function decode(id,field,cipher,env=process.env){
 if(typeof cipher!=='string'||!cipher.startsWith('v2.'))throw Error('Opening background coverage unavailable');
 const text=decryptValue(cipher,binding(id,field),env),plain=value(JSON.parse(text));
 if(JSON.stringify(plain)!==text)throw Error('Invalid opening background envelope');
 return plain;
}
function requireKeys(env=process.env){
 const ring=loadKeyring(env),active=ring.activeByPurpose.get('background');
 if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId===bootstrapKeyId('background'))throw Error('Opening background requires explicit wrapped background key');
 for(const field of FIELDS){const probe=encode('1',field,null,env);if(!probe.startsWith('v2.'+active.keyId+'.')||decode('1',field,probe,env)!==null)throw Error('Opening background key proof failed');}
 return {keyringMode:ring.mode,kekSource:ring.kekSource,activeBackgroundKeyId:active.keyId,retiredBackgroundKeyIds:[...ring.keys.values()].filter(k=>k.purpose==='background'&&k.status==='retired').map(k=>k.keyId).sort()};
}
function projection(alias='',strict=false){
 const p=alias?alias+'.':'';
 return strict?NON_BACKGROUND.map(field=>p+field).join(', '):p+'*';
}
const join=alias=>'LEFT JOIN '+TABLE+' bg ON bg.opening_id='+alias+'.id';
const cipherProjection='bg.opening_id AS bg_opening_id, '+CIPHERS.map(field=>'bg.'+field).join(', ');
function comparePrior(row,{strict=false,env=process.env}={}){
 const present=row.bg_opening_id!=null;
 if(!present){if(strict||CIPHERS.some(f=>row[f]!=null))throw Error('Opening background coverage unavailable');return;}
 if(rowId(row.id)!==rowId(row.bg_opening_id))throw Error('Opening background binding mismatch');
 for(const field of FIELDS)if(decode(row.id,field,row[field+'_encrypted'],env)!==value(row[field]))throw Error('Opening background representations disagree');
}
async function validateLockedPrior(db,id,{strict=false,env=process.env}={}){
 const {rows:[row]}=await db.query('SELECT o.id, '+FIELDS.map(f=>'o.'+f).join(', ')+', '+cipherProjection+' FROM career_openings o '+join('o')+' WHERE o.id=$1 FOR UPDATE OF o',[id]);
 if(!row)throw Error('Opening background source unavailable');
 comparePrior(row,{strict,env});
}
async function write(db,id,source,env=process.env){
 requireKeys(env);
 const ciphers=FIELDS.map(field=>encode(id,field,source[field],env));
 await db.query('INSERT INTO '+TABLE+' (opening_id, '+CIPHERS.join(', ')+') VALUES ($1,$2,$3) ON CONFLICT (opening_id) DO UPDATE SET '+CIPHERS.map(f=>f+'=EXCLUDED.'+f).join(', '),[id,...ciphers]);
}
function createMode({dualWrite=false,strictRead=false}={}){
 if(strictRead&&!dualWrite)throw Error('Strict opening background reads require staged writers');
 return Object.freeze({dualWrite,strictRead,projection:alias=>projection(alias,strictRead),
   select:alias=>projection(alias,strictRead)+(strictRead?', '+cipherProjection:''),
   join:alias=>strictRead?join(alias):'',
   preflight(env=process.env){if(dualWrite||strictRead)requireKeys(env);},
   hydrate(row,env=process.env){
     if(!row)return row;
     if(!strictRead)return row;
     requireKeys(env);
     const {bg_opening_id,background_check_package_encrypted,background_check_reason_encrypted,...safe}=row;
     if(bg_opening_id==null||rowId(row.id)!==rowId(bg_opening_id))throw Error('Opening background coverage unavailable');
     for(const field of FIELDS)safe[field]=decode(row.id,field,row[field+'_encrypted'],env);
     return safe;
   },
 });
}
// Preserve the original application+opening query snapshot. Cipher fields
// are non-enumerable internal metadata and never enter any app DTO/spread.
const applicationConfig=Symbol('openingBackgroundConfig');
function attachApplicationConfig(app){
 if(!app||!mode.strictRead)return app;
 const {bg_opening_id,background_check_package_encrypted,background_check_reason_encrypted,...safe}=app;
 Object.defineProperty(safe,applicationConfig,{value:{id:safe.opening_row_id,bg_opening_id,background_check_package_encrypted,background_check_reason_encrypted}});
 return safe;
}
function applicationPackage(app,env=process.env){
 if(!mode.strictRead)return app.background_check_package;
 const config=mode.hydrate(app[applicationConfig],env);
 if(!config||rowId(config.id)!==rowId(app.opening_id))throw Error('Opening background application binding unavailable');
 return config.background_check_package;
}
const mode=createMode(activation);
module.exports={TABLE,FIELDS,CIPHERS,NON_BACKGROUND,rowId,binding,value,encode,decode,requireKeys,projection,join,cipherProjection,comparePrior,validateLockedPrior,write,createMode,mode,attachApplicationConfig,applicationPackage,classifyCiphertext};
