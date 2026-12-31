'use strict';
const {encryptValue,decryptValue,loadKeyring,bootstrapKeyId,deriveBootstrapDek,classifyCiphertext}=require('../utils/encryptionKeyring');
const activation=require('./businessClientAddressActivation');
const FIELD='address_line',CIPHER='address_line_encrypted';
const nonAddressFields=Object.freeze(['id','business_id','customer_id','display_name','email','phone','city','state','postal_code','country','status','tags','internal_notes','preferred_contact','lifetime_value_cents','total_jobs','last_job_at','first_seen_at','created_by','deleted_at','created_at','updated_at']);
function integerText(value,min,max){
 if(typeof value!=='string'&&typeof value!=='bigint'&&!(typeof value==='number'&&Number.isSafeInteger(value)))throw Error('Invalid business client address binding');
 if(!/^-?\d+$/.test(String(value)))throw Error('Invalid business client address binding');
 const n=BigInt(value);if(n<min||n>max)throw Error('Invalid business client address binding');return n.toString();
}
const rowIdText=value=>integerText(value,-9223372036854775808n,9223372036854775807n);
const businessIdText=value=>integerText(value,-2147483648n,2147483647n);
function binding(businessId,rowId){
 return {purpose:'address',table:'business_clients',column:CIPHER,rowId:businessIdText(businessId)+':'+rowIdText(rowId)};
}
function addressValue(raw){
 if(raw===null)return null;
 if(typeof raw!=='string'||[...raw].length>255||raw.includes('\0')||Buffer.from(raw,'utf8').toString('utf8')!==raw)throw Error('Invalid business client address');
 return raw;
}
function encodeAddress(businessId,rowId,raw,env=process.env){
 return encryptValue(JSON.stringify(addressValue(raw)),binding(businessId,rowId),env);
}
function decodeAddress(row,env=process.env,{requireCurrent=false}={}){
 const format=classifyCiphertext(row[CIPHER]);
 if(typeof row[CIPHER]!=='string'||Buffer.byteLength(row[CIPHER],'utf8')>16384||format.format!=='v2'||!format.wellFormed)throw Error('Business client address coverage unavailable');
 if(requireCurrent&&format.keyId!==loadKeyring(env).activeByPurpose.get('address')?.keyId)throw Error('Business client address coverage unavailable');
 const text=decryptValue(row[CIPHER],binding(row.business_id,row.id),env);
 const value=addressValue(JSON.parse(text));
 if(JSON.stringify(value)!==text)throw Error('Invalid business client address envelope');
 return value;
}
function requireAddressKeys(env=process.env){
 const ring=loadKeyring(env),active=ring.activeByPurpose.get('address');
 if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId===bootstrapKeyId('address')||active.keyId.includes('bootstrap'))throw Error('Business client address requires explicit wrapped address key');
 const kek=Buffer.from(env.OXSTEED_KEK.trim(),'hex'),legacy=env.ENCRYPTION_KEY?(/^[0-9a-f]{64}$/i.test(env.ENCRYPTION_KEY.trim())?Buffer.from(env.ENCRYPTION_KEY.trim(),'hex'):null):null;
 if((env.ENCRYPTION_KEY&&!legacy)||(legacy&&legacy.equals(kek))||active.dek.equals(kek)||active.dek.equals(deriveBootstrapDek(kek,'address'))||
   (legacy&&(active.dek.equals(legacy)||active.dek.equals(deriveBootstrapDek(legacy,'address')))))throw Error('Business client address key proof failed');
 const seen=new Set();for(const entry of ring.keys.values()){const hex=entry.dek.toString('hex');if(seen.has(hex))throw Error('Business client address key proof failed');seen.add(hex);}
 const probe=encodeAddress('1','9223372036854775807',null,env);
 if(!probe.startsWith('v2.'+active.keyId+'.')||decodeAddress({business_id:'1',id:'9223372036854775807',address_line_encrypted:probe},env)!==null)throw Error('Business client address key proof failed');
 return {keyringMode:ring.mode,kekSource:ring.kekSource,activeAddressKeyId:active.keyId,
   retiredAddressKeyIds:[...ring.keys.values()].filter(k=>k.purpose==='address'&&k.status==='retired').map(k=>k.keyId).sort()};
}
// Locked dual-representation validation is distinct from product display.
// A legacy-only row is permitted in staged dual-write mode, not strict.
function validatePriorAddress(row,{strict=false,env=process.env}={}){
 const old=addressValue(row[FIELD]);
 if(row[CIPHER]==null){if(strict)throw Error('Business client address coverage unavailable');return old;}
 if(decodeAddress(row,env,{requireCurrent:strict})!==old)throw Error('Business client address representations disagree');
 return old;
}
function columnsForAddress(businessId,rowId,raw,env=process.env){
 const value=addressValue(raw);
 return {[FIELD]:value,[CIPHER]:encodeAddress(businessId,rowId,value,env)};
}
function createAddressMode({dualWrite=false,strictRead=false}={}){
 if(strictRead&&!dualWrite)throw Error('Strict business client address reads require dual writers');
 return Object.freeze({dualWrite,strictRead,
   preflight(env=process.env){if(dualWrite||strictRead)return requireAddressKeys(env);},
   addressProjection(alias=''){const prefix=alias?alias+'.':'';return prefix+(strictRead?CIPHER:FIELD);},
   rowProjection({integrity=false}={}){
     return [...nonAddressFields,...(integrity?[FIELD,CIPHER]:[strictRead?CIPHER:FIELD])].join(', ');
   },
   serialize(row,env=process.env){
     if(!row)return row;
     const {address_line_encrypted,...safe}=row;
     if(strictRead){requireAddressKeys(env);safe[FIELD]=decodeAddress(row,env,{requireCurrent:true});}
     return safe;
   },
   encoded(businessId,rowId,raw,env=process.env){
     if(!dualWrite)throw Error('Staged business client address writer is disabled');
     requireAddressKeys(env);
     return columnsForAddress(businessId,rowId,raw,env);
   },
 });
}
const addressMode=createAddressMode(activation);
module.exports={FIELD,CIPHER,binding,rowIdText,businessIdText,addressValue,encodeAddress,decodeAddress,requireAddressKeys,validatePriorAddress,columnsForAddress,createAddressMode,addressMode,classifyCiphertext};
