'use strict';
// Dedicated owner-only address maintenance. Composite AAD is not compatible
// with the old single-binding-column generic rotator. This module never
// participates in startup/worker/request flow.
const activation=require('./businessClientAddressActivation');
const {encodeAddress,decodeAddress,validatePriorAddress,requireAddressKeys,classifyCiphertext}=require('./businessClientAddress');
function bounded(value,fallback,max){const n=value===undefined?fallback:Number(value);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid address maintenance batch option');return n;}
// An explicit source gate, not an environment or command flag, authorizes
// entry. A separate dual-write release must precede any mutation.
function assertOwnerMaintenance(mode){
 if(!activation.ownerMaintenance||!['dry-run','verify','apply','rotate'].includes(mode)||
    (['apply','rotate'].includes(mode)&&!activation.dualWrite))throw Error('Business client address owner maintenance disabled');
}
async function validateCatalog(client){
 const {rows:relation}=await client.query(`SELECT c.relkind,EXISTS(SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent=c.oid OR i.inhrelid=c.oid) AS inherited
   FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relname='business_clients'`);
 if(relation.length!==1||relation[0].relkind!=='r'||relation[0].inherited!==false)throw Error('Business client address catalog unavailable');
 const {rows:columns}=await client.query(`SELECT a.attname AS name,pg_catalog.format_type(a.atttypid,a.atttypmod) AS type,a.attnotnull AS required
   FROM pg_catalog.pg_attribute a WHERE a.attrelid='public.business_clients'::regclass AND a.attnum>0 AND NOT a.attisdropped
    AND a.attname IN ('id','business_id','address_line','address_line_encrypted','deleted_at') ORDER BY a.attname`);
 const expected=[['address_line','character varying(255)',false],['address_line_encrypted','text',false],['business_id','integer',true],['deleted_at','timestamp with time zone',false],['id','bigint',true]];
 if(JSON.stringify(columns.map(x=>[x.name,x.type,x.required]))!==JSON.stringify(expected))throw Error('Business client address column catalog unavailable');
 const {rows:pk}=await client.query(`SELECT a.attname AS name FROM pg_catalog.pg_index i JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.business_clients'::regclass AND i.indisprimary AND i.indisvalid AND i.indisready AND i.indnkeyatts=1`);
 if(pk.length!==1||pk[0].name!=='id')throw Error('Business client address key catalog unavailable');
}
async function requireUnfilteredRead(client){
 const {rows:[posture]}=await client.query("SELECT current_setting('row_security') AS rls");
 if(posture?.rls!=='off')throw Error('Business client address unfiltered session unavailable');
}
const BASE='SELECT id::text AS id,business_id,address_line,address_line_encrypted FROM public.business_clients';
async function count(db,where,params=[]){const {rows:[row]}=await db.query(`SELECT COUNT(*)::int AS n FROM public.business_clients WHERE ${where}`,params);return row.n;}
async function maintainBusinessClientAddress(db,{mode='dry-run',batchSize,maxBatches,env=process.env}={}){
 if(!['dry-run','apply','rotate'].includes(mode))throw Error('Invalid address maintenance mode');
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100);
 const keyProof=mode==='dry-run'?null:requireAddressKeys(env);
 const rotating=mode==='rotate';
 const where=rotating?"address_line_encrypted IS NOT NULL AND address_line_encrypted NOT LIKE 'v2.' || $1 || '.%'":"address_line_encrypted IS NULL";
 const filters=rotating?[keyProof.activeAddressKeyId]:[];
 const before=await count(db,where,filters);
 const report={mode,before,converted:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(mode==='dry-run'||before===0)return report;
 for(let n=0;n<batches;n++){
   const {rows}=await db.query(`${BASE} WHERE ${where} ORDER BY id LIMIT $${filters.length+1}`,[...filters,size]);
   if(!rows.length)break;
   report.batches++;let progress=0;
   for(const row of rows){
     try{
       const value=validatePriorAddress(row,{strict:rotating,env});
       const cipher=encodeAddress(row.business_id,row.id,value,env);
       // CAS the exact ID+tenant+source+old cipher even on rotation. Never
       // rewrite plaintext, timestamps, status or unrelated CRM columns.
       const result=await db.query(`UPDATE public.business_clients SET address_line_encrypted=$1
          WHERE id=$2::bigint AND business_id=$3 AND address_line IS NOT DISTINCT FROM $4
            AND address_line_encrypted IS NOT DISTINCT FROM $5`,
         [cipher,row.id,row.business_id,row.address_line,row.address_line_encrypted]);
       if(result.rowCount===1){report.converted++;progress++;}else report.concurrent++;
     }catch{report.errors++;}
   }
   if(!progress)break;
 }
 report.remaining=await count(db,where,filters);
 return report;
}
async function verifyBusinessClientAddress(db,{batchSize,maxBatches,env=process.env}={}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100);
 const keyProof=requireAddressKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   await client.query('SET LOCAL row_security = off');
   await client.query("SET LOCAL statement_timeout = '5s'");
   await requireUnfilteredRead(client);
   const {rows:[posture]}=await client.query("SELECT current_setting('transaction_isolation') AS isolation,current_setting('transaction_read_only') AS readonly");
   if(posture?.isolation!=='repeatable read'||posture?.readonly!=='on')throw Error('Business client address snapshot posture unavailable');
   await validateCatalog(client);
   const {rows:[total]}=await client.query('SELECT COUNT(*)::text AS n FROM public.business_clients');
   if(typeof total?.n!=='string'||!/^\d+$/.test(total.n))throw Error('Business client address snapshot count unavailable');
   const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
   const at=new Date(snapshot.snapshot_as_of);if(!Number.isFinite(at.getTime()))throw Error('Address snapshot unavailable');
   const report={mode:'verify',keyProof,snapshotAsOf:at.toISOString(),verifiedCipherKeyIds:[],checked:0,active:0,retainedDeleted:0,authenticatedNull:0,authenticatedStrings:0,activeCiphertexts:0,retiredCiphertexts:0,missing:0,invalid:0,batches:0,complete:false,zeroAddressCoverageDebt:false,zeroRetiredAddressCiphertexts:false};
   const keys=new Set();
   let after=null;
   for(let n=0;n<batches;n++){
     const {rows}=await client.query(`SELECT id::text AS id,business_id,address_line,address_line_encrypted,deleted_at
       FROM public.business_clients WHERE ($1::bigint IS NULL OR id>$1::bigint) ORDER BY id LIMIT $2`,[after,size]);
     if(!rows.length){report.complete=true;break;}
     report.batches++;
     for(const row of rows){
       report.checked++;
       if(row.deleted_at===null)report.active++;else report.retainedDeleted++;
       if(row.address_line_encrypted===null){report.missing++;continue;}
       try{
         const legacy=validatePriorAddress(row,{strict:true,env});
         if(decodeAddress(row,env)!==legacy)throw Error('Address verification mismatch');
         const keyId=classifyCiphertext(row.address_line_encrypted).keyId;
         keys.add(keyId);
         if(keyId===keyProof.activeAddressKeyId)report.activeCiphertexts++;else report.retiredCiphertexts++;
         if(legacy===null)report.authenticatedNull++;else report.authenticatedStrings++;
       }catch{report.invalid++;}
     }
     after=rows.at(-1).id;
     if(rows.length<size){report.complete=true;break;}
   }
   // Exact full-page endings need an independent exhaustion witness.
   if(!report.complete&&after!==null){
     const {rows:[tail]}=await client.query('SELECT EXISTS(SELECT 1 FROM public.business_clients WHERE id>$1::bigint) AS more',[after]);
     if(tail?.more===false)report.complete=true;
   }
   report.complete=report.complete&&BigInt(total.n)===BigInt(report.checked);
   report.verifiedCipherKeyIds=[...keys].sort();
   report.zeroAddressCoverageDebt=report.complete&&report.missing===0&&report.invalid===0;
   report.zeroRetiredAddressCiphertexts=report.zeroAddressCoverageDebt&&report.retiredCiphertexts===0;
   await client.query('COMMIT');return report;
 }catch(err){try{await client.query('ROLLBACK');}catch{}throw err;}
 finally{if(acquired)client.release();}
}
async function runOwnerMaintenance(db,{mode,...options}={}){
 assertOwnerMaintenance(mode);
 if(mode!=='dry-run')requireAddressKeys(options.env);
 if(mode==='verify')return verifyBusinessClientAddress(db,options);
 if(!db||typeof db.connect!=='function')throw Error('Business client address dedicated connection required');
 const client=await db.connect();let reset=false;
 try{
   // Keep each existing CAS autocommit bounded operation on the same
   // dedicated session; no misleading policy-filtered counts or writes.
   await client.query('SET row_security = off');
   await requireUnfilteredRead(client);
   await validateCatalog(client);
   return await maintainBusinessClientAddress(client,{...options,mode});
 }finally{
   try{await client.query('RESET row_security');reset=true;}
   finally{client.release(!reset);}
 }
}
module.exports={assertOwnerMaintenance,runOwnerMaintenance};
