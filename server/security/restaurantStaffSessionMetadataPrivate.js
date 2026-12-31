'use strict';
// Source-only typed-path proof for staff/role display labels. No production
// writer, reader or maintenance entrypoint imports this module.
const {types:{isProxy}}=require('node:util');
const {MARKER,encryptStrictJsonbPayload,decryptStrictJsonbPayload}=require('./jsonbStrictEncryption');
const STAGE_STAFF_SESSION_METADATA=false;
const PRIVATE=Object.freeze({staffLabel:160,roleLabel:120});
const keys=['idleMinutes','maxHours',...Object.keys(PRIVATE)];
const fail=()=>new Error('Staff session private labels unavailable');
const ok=x=>{if(!x)throw fail();};
function id(x){ok(typeof x==='string'||typeof x==='number'&&Number.isSafeInteger(x));const s=String(x);ok(/^[1-9][0-9]{0,18}$/.test(s)&&BigInt(s)<=9223372036854775807n);return s;}
function uuid(x){ok(typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x));return x.toLowerCase();}
function nullable(x,fn){return x===null?null:fn(x);}
function context(row,path){ok(Object.hasOwn(PRIVATE,path));return {table:'public.restaurant_staff_sessions',column:'metadata',rowId:JSON.stringify([id(row.id),id(row.restaurant_id),id(row.staff_pin_id),nullable(row.device_id,id),nullable(row.staff_user_id,uuid),path])};}
function record(value,expected){ok(!isProxy(value)&&value!==null&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype&&Reflect.ownKeys(value).length===expected.length);
 for(const k of expected){const d=Object.getOwnPropertyDescriptor(value,k);ok(d?.enumerable&&Object.hasOwn(d,'value'));}
}
function text(v,max){ok(v===null||typeof v==='string'&&[...v].length<=max&&!v.includes('\0')&&Buffer.from(v,'utf8').toString('utf8')===v);return v;}
function validatePolicy(value){record(value,keys);ok(Number.isSafeInteger(value.idleMinutes)&&value.idleMinutes>=1&&value.idleMinutes<=240&&Number.isSafeInteger(value.maxHours)&&value.maxHours>=1&&value.maxHours<=24);}
function seal(row,env){const value=row.metadata;validatePolicy(value);const out={idleMinutes:value.idleMinutes,maxHours:value.maxHours};
 for(const [path,max] of Object.entries(PRIVATE))out[path]=encryptStrictJsonbPayload({content:text(value[path],max)},context(row,path),env).content;
 return out;
}
function open(row,encoded,env){validatePolicy(encoded);const out={idleMinutes:encoded.idleMinutes,maxHours:encoded.maxHours};
 for(const [path,max] of Object.entries(PRIVATE)){record(encoded[path],[MARKER]);out[path]=text(decryptStrictJsonbPayload({content:encoded[path]},context(row,path),env).content,max);}
 return out;
}
// Pure, exact metadata compare-and-swap rehearsal under caller-provided
// synthetic adapter. No actual operation is exported outside NODE_ENV=test.
async function convert(client,row,env){
 const encoded=seal(row,env);const decoded=open(row,encoded,env);
 for(const k of keys)ok(decoded[k]===row.metadata[k]);
 const result=await client.query(`UPDATE public.restaurant_staff_sessions SET metadata=$7::jsonb
 WHERE id=$1 AND restaurant_id=$2 AND staff_pin_id=$3 AND device_id IS NOT DISTINCT FROM $4::bigint
 AND staff_user_id IS NOT DISTINCT FROM $5::uuid AND metadata=$6::jsonb AND ended_at IS NULL`,
 [id(row.id),id(row.restaurant_id),id(row.staff_pin_id),row.device_id,row.staff_user_id,JSON.stringify(row.metadata),JSON.stringify(encoded)]);
 return result.rowCount===1;
}
module.exports={STAGE_STAFF_SESSION_METADATA,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({seal,open,convert})}:{})};
