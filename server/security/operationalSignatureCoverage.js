'use strict';
// Classification checkpoint only. Neither field is reclassified here.
const OWNER_PROOF_ACTIVE=false;
const fail=()=>new Error('Operational signature classification proof unavailable');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const fieldSets=[
 {table:'public.discover_search_alerts',fields:{nullValue:'last_signature IS NULL',emptyValue:"last_signature = ''",digestShape:"last_signature ~ '^[0-9a-f]{64}$'",unexpected:"last_signature IS NOT NULL AND last_signature <> '' AND last_signature !~ '^[0-9a-f]{64}$'"}},
 {table:'public.msg_media_scan_records',fields:{nullValue:'signature IS NULL',knownTestLabel:"signature = 'eicar-test-signature'",otherNonNull:"signature IS NOT NULL AND signature <> 'eicar-test-signature'",nonClean:'clean IS NOT TRUE',cleanNonNull:'clean IS TRUE AND signature IS NOT NULL'}}
];
async function verifyCoverage(client,{batchSize=1000,maxRowsPerTable=100000}={}){
 if(!Number.isSafeInteger(batchSize)||batchSize<1||batchSize>1000||!Number.isSafeInteger(maxRowsPerTable)||maxRowsPerTable<1||maxRowsPerTable>100000)throw fail();
 const result={evidenceMode:'classification-shape-only',classificationChangeApproved:false,historicalWriterProof:false};
 let began=false;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');began=true;
  await client.query("SET LOCAL statement_timeout='5s'");await client.query('SET LOCAL row_security=off');
  const {rows:[r]}=await client.query("SELECT current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS iso,current_setting('row_security') AS rls,transaction_timestamp() AS snapshot");
  if(r.ro!=='on'||r.iso!=='repeatable read'||r.rls!=='off')throw fail();
  result.snapshotAsOf=new Date(r.snapshot).toISOString();
  for(const {table,fields}of fieldSets){
   const {rows:pk}=await client.query(`SELECT a.attname AS name,format_type(a.atttypid,a.atttypmod) AS type,c.relkind,
    EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid) AS children FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    JOIN pg_class c ON c.oid=i.indrelid WHERE i.indrelid=$1::regclass AND i.indisprimary`,[table]);
   if(pk.length!==1||pk[0].name!=='id'||pk[0].type!=='uuid'||pk[0].relkind!=='r'||pk[0].children!==false)throw fail();
   const summary={checked:0,complete:false,...Object.fromEntries(Object.keys(fields).map(k=>[k,0]))};
   let after=null;
   while(summary.checked<maxRowsPerTable){
    const take=Math.min(batchSize,maxRowsPerTable-summary.checked);
    // Fixed source-only expressions return booleans, never query text,
    // signature values, user/contact details, filenames or location.
    const columns=Object.entries(fields).map(([alias,expr])=>`COALESCE((${expr}),false) AS "${alias}"`).join(', ');
    const {rows}=await client.query(`SELECT id,${columns} FROM ${table} WHERE ($1::uuid IS NULL OR id>$1::uuid) ORDER BY id LIMIT $2`,[after,take+1]);
    for(const row of rows.slice(0,take)){
     if(!uuid(row.id))throw fail();for(const key of Object.keys(fields)){if(typeof row[key]!=='boolean')throw fail();if(row[key])summary[key]++;}
     after=row.id;summary.checked++;
    }
    if(rows.length<=take){summary.complete=true;break;}
   }
   result[table]=summary;
  }
  await client.query('COMMIT');began=false;
  return result;
 }catch{if(began){try{await client.query('ROLLBACK');}catch{}}throw fail();}
}
async function runOwner({pool}={}){
 if(!OWNER_PROOF_ACTIVE)throw new Error('Operational signature owner proof is source-disabled');
 const client=await(pool||require('../db')).connect();
 try{return await verifyCoverage(client);}finally{client.release();}
}
module.exports={OWNER_PROOF_ACTIVE,runOwner,...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({verifyCoverage})}:{})};
