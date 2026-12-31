'use strict';
// Count-only precondition for first dedicated blind-index key provisioning.
// Does not provision a key, connect to a database, or establish a writer fence.
// The caller owns a separately authenticated exact DB identity and keeps all
// old-root writers fenced from before this observation through new startup.
const crypto=require('node:crypto');
const COLUMNS=Object.freeze([
 'public.background_candidate_successor_indexes.checkr_candidate_id_blind_index',
 'public.background_checks.checkr_candidate_id_blind_index',
 'public.booking_link_deliveries.delivered_to_email_blind_index',
 'public.booking_link_update_emails.email_blind_index',
 'public.booking_update_email_successor_indexes.email_blind_index',
 'public.business_ein_successor_indexes.ein_blind_index',
 'public.businesses.ein_blind_index',
 'public.clinic_patients.phone_blind_index',
 'public.clinics.phone_blind_index',
 'public.delivery_vehicles.plate_blind_index',
 'public.pending_registration_successor_indexes.email_blind_index',
 'public.pending_registration_successor_indexes.phone_blind_index',
 'public.pending_registrations.email_blind_index',
 'public.pending_registrations.phone_blind_index',
 'public.support_ai_reply_drafts.source_content_blind_index',
 'public.user_contact_successor_indexes.email_blind_index',
 'public.user_contact_successor_indexes.phone_blind_index',
 'public.users.email_blind_index',
 'public.users.phone_blind_index',
 'public.vehicle_plate_successor_indexes.plate_blind_index',
].sort());
// HMAC-only evidence and staged generation cache are treated conservatively:
// do not infer absent material from nullable BI columns alone.
const EMPTY_TABLES=Object.freeze([
 'public.background_candidate_successor_indexes','public.booking_link_deliveries',
 'public.booking_update_email_successor_indexes','public.business_ein_successor_indexes',
 'public.pending_registration_successor_indexes','public.support_ai_reply_drafts',
 'public.user_contact_successor_indexes','public.vehicle_plate_successor_indexes',
].sort());
const GENERATION_COLUMNS=Object.freeze([
 ...EMPTY_TABLES.filter(t=>t.endsWith('_successor_indexes')).map(t=>t+'.generation_id'),
 'public.support_ai_reply_drafts.source_content_index_generation',
 'public.support_ai_reply_drafts.source_content_index_probe',
 'public.support_ai_reply_drafts.content_encryption_version',
].sort());
const HEX=/^[a-f0-9]{64}$/;
function fail(){return Object.assign(Error('Initial blind-index root census refused'),{code:'initial_blind_index_census_refused'});}
function must(b){if(!b)throw fail();}
function ident(s){must(/^[a-z_][a-z0-9_]*$/.test(s));return '"'+s+'"';}
function table(s){return s.split('.').map(ident).join('.');}
function count(v){must(/^(0|[1-9][0-9]*)$/.test(String(v))&&Number.isSafeInteger(Number(v)));return Number(v);}
function fingerprint(rows){
 must(rows.length>0&&rows.length<=10000&&new Set(rows.map(r=>r.filename)).size===rows.length);
 const tuples=rows.map(r=>{
  must(typeof r.filename==='string'&&/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,255}\.sql$/.test(r.filename)
    &&r.status==='applied'&&(r.checksum===null||typeof r.checksum==='string'&&HEX.test(r.checksum)));
  return [r.filename,r.status,r.checksum];
 }).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
 return crypto.createHash('sha256').update(JSON.stringify(tuples)).digest('hex');
}
async function scope(client,expected){
 const {rows}=await client.query(`SELECT current_database() AS db,current_user AS active_role,session_user AS login,
 pg_catalog.pg_is_in_recovery() AS recovery,current_setting('transaction_read_only') AS ro,
 current_setting('transaction_isolation') AS isolation,current_setting('row_security') AS rls,
 pg_catalog.pg_backend_pid() AS pid`);
 must(rows.length===1&&rows[0].db===expected.databaseName&&rows[0].active_role===expected.roleName
   &&rows[0].login===expected.roleName&&rows[0].recovery===false&&rows[0].ro==='on'
   &&rows[0].isolation==='repeatable read'&&rows[0].rls==='off'
   &&Number.isSafeInteger(rows[0].pid)&&rows[0].pid>0);
 const {rows:history}=await client.query('SELECT filename,status,checksum FROM public._migrations ORDER BY filename COLLATE "C" LIMIT $1',[expected.schemaMigrationCount+1]);
 must(history.length===expected.schemaMigrationCount&&fingerprint(history)===expected.migrationCatalogSha256);
 return rows[0].pid;
}
async function verifyInventory(client){
 // Search actual database catalog, not information_schema (which can hide
 // columns inaccessible to an insufficiently privileged current role).
 const {rows}=await client.query(`SELECT n.nspname||'.'||c.relname||'.'||a.attname AS name,c.relkind::text AS kind
 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid
 JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE a.attnum>0 AND NOT a.attisdropped AND c.relkind IN ('r','p','f','m','v')
 AND n.nspname NOT IN ('pg_catalog','information_schema')
 AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%'
 AND right(a.attname,12)='_blind_index'
 ORDER BY (n.nspname||'.'||c.relname||'.'||a.attname) COLLATE "C"`);
 // Unexpected views, partitions, tables or missing columns must be
 // reviewed; never silently drop a new potential consumer from coverage.
 must(rows.length===COLUMNS.length&&rows.every((r,i)=>r.kind==='r'&&r.name===COLUMNS[i]));
 const {rows:extra}=await client.query(`SELECT n.nspname||'.'||c.relname||'.'||a.attname AS name,c.relkind::text AS kind
 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid
 JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE a.attnum>0 AND NOT a.attisdropped AND (n.nspname||'.'||c.relname||'.'||a.attname)=ANY($1::text[])
 ORDER BY (n.nspname||'.'||c.relname||'.'||a.attname) COLLATE "C"`,[GENERATION_COLUMNS]);
 must(extra.length===GENERATION_COLUMNS.length&&extra.every((r,i)=>r.kind==='r'&&r.name===GENERATION_COLUMNS[i]));
}
async function censusInitialBlindIndexRoot(client,expected){
 must(expected&&Object.keys(expected).sort().join(',')==='databaseName,migrationCatalogSha256,roleName,schemaMigrationCount'
  &&[expected.databaseName,expected.roleName].every(v=>typeof v==='string'&&/^[A-Za-z0-9_]{1,63}$/.test(v))
  &&Number.isSafeInteger(expected.schemaMigrationCount)&&expected.schemaMigrationCount>0&&expected.schemaMigrationCount<=10000
  &&typeof expected.migrationCatalogSha256==='string'&&HEX.test(expected.migrationCatalogSha256));
 const pinned=Object.freeze({...expected});
 try{
  // Caller must already have an actual read-only transaction; we never
  // execute BEGIN, SET ROLE, DML or COMMIT against an ambiguous session.
  const pid=await scope(client,pinned);await verifyInventory(client);
  let nonNullIndexes=0,nonEmptyEvidenceTables=0,nonNullGenerationMetadata=0;
  for(const name of [...COLUMNS,...GENERATION_COLUMNS]){
   const pieces=name.split('.'),column=ident(pieces.pop());
   const {rows}=await client.query('SELECT count(*)::bigint AS n FROM '+table(pieces.join('.'))+' WHERE '+column+' IS NOT NULL');
   must(rows.length===1);
   const n=count(rows[0].n);if(COLUMNS.includes(name))nonNullIndexes+=n;else nonNullGenerationMetadata+=n;
   must(Number.isSafeInteger(nonNullIndexes)&&Number.isSafeInteger(nonNullGenerationMetadata));
  }
  for(const name of EMPTY_TABLES){
   const {rows}=await client.query('SELECT count(*)::bigint AS n FROM '+table(name));
   must(rows.length===1);if(count(rows[0].n)>0)nonEmptyEvidenceTables++;
  }
  await verifyInventory(client);must(await scope(client,pinned)===pid);
  return Object.freeze({version:1,readOnly:true,schemaVerified:true,columnsChecked:COLUMNS.length,
   generationColumnsChecked:GENERATION_COLUMNS.length,evidenceTablesChecked:EMPTY_TABLES.length,
   nonNullIndexes,nonNullGenerationMetadata,nonEmptyEvidenceTables,
   databaseEmptyOfReviewedMaterial:nonNullIndexes===0&&nonNullGenerationMetadata===0&&nonEmptyEvidenceTables===0,
   externalWriterFenceVerified:false,redisAndCachesVerified:false,productionAuthorized:false,rootChangeAuthorized:false});
 }catch(_){throw fail();}
}
module.exports=Object.freeze({COLUMNS,EMPTY_TABLES,GENERATION_COLUMNS,censusInitialBlindIndexRoot});
