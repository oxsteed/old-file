'use strict';
// Owner-only, explicit bounded maintenance. Never imported by a startup job.
const offer=require('./careerOfferCompensation');
const activation=require('./careerOfferCompensationActivation');
const JOIN='FROM public.career_offers of LEFT JOIN public.career_offer_compensation_private ocp ON ocp.offer_id=of.id';
const BASE='SELECT '+offer.legacyProjection('of').replace('of.accepted_terms_snapshot::text AS source_snapshot_raw',"CASE WHEN octet_length(of.accepted_terms_snapshot::text)<=65536 THEN of.accepted_terms_snapshot::text END AS source_snapshot_raw")
 .replace("of.accepted_terms_snapshot->>'pay_cents' AS source_snapshot_pay_text","CASE WHEN octet_length(of.accepted_terms_snapshot->>'pay_cents')<=128 THEN of.accepted_terms_snapshot->>'pay_cents' END AS source_snapshot_pay_text")+' '+JOIN;
// Verification accesses only named scalar facts and bounded typed witness,
// not unrelated accepted snapshot contents. Detect oversized envelopes
// before retrieving anything that could exceed the accepted type domain.
const VERIFY_BASE=`SELECT of.id,of.application_id,of.compensation::text AS compensation,of.pay_cents::text AS pay_cents,
 jsonb_typeof(of.accepted_terms_snapshot) AS source_snapshot_shape,
 jsonb_typeof(of.accepted_terms_snapshot->'pay_cents') AS source_snapshot_pay_shape,
 CASE WHEN octet_length(of.accepted_terms_snapshot->>'pay_cents')<=128 THEN of.accepted_terms_snapshot->>'pay_cents' END AS source_snapshot_pay_text,
 ocp.offer_id AS compensation_offer_id,${offer.CIPHERS.map(c=>`CASE WHEN octet_length(ocp.${c})<=2048 THEN ocp.${c} END AS ${c}`).join(',')}
 ${JOIN}`;
function gate(write=false){if(!activation.ownerMaintenance||(write&&!activation.dualWrite))throw Error('Career offer compensation owner maintenance disabled');}
async function posture(client,{write=false}={}){
 await client.query("SET LOCAL search_path=pg_catalog,pg_temp");
 await client.query("SET LOCAL statement_timeout='5s'");
 await client.query("SET LOCAL row_security=off");
 const {rows:[p]}=await client.query("SELECT current_setting('transaction_isolation') isolation,current_setting('transaction_read_only') read_only,current_setting('row_security') row_security");
 if(!p||p.isolation!==(write?'read committed':'repeatable read')||p.read_only!==(write?'off':'on')||p.row_security!=='off')throw Error('Offer snapshot unavailable');
 const {rows:tables}=await client.query(`SELECT c.relname,c.relkind,c.relpersistence,
   EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid OR inhrelid=c.oid) AS inheritance,
   (SELECT array_agg(a.attname::text ORDER BY a.attnum) FROM pg_constraint k JOIN pg_attribute a ON a.attrelid=k.conrelid AND a.attnum=ANY(k.conkey) WHERE k.conrelid=c.oid AND k.contype='p') pk
   FROM pg_class c WHERE c.oid IN('public.career_offers'::regclass,'public.career_offer_compensation_private'::regclass)`);
 if(tables.length!==2||tables.some(t=>t.relkind!=='r'||t.relpersistence!=='p'||t.inheritance||t.pk?.length!==1||t.pk[0]!== (t.relname==='career_offers'?'id':'offer_id')))throw Error('Offer snapshot unavailable');
 const {rows:columns}=await client.query(`SELECT c.relname table_name,a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required FROM pg_class c JOIN pg_attribute a ON a.attrelid=c.oid WHERE c.oid IN('public.career_offers'::regclass,'public.career_offer_compensation_private'::regclass) AND a.attnum>0 AND NOT a.attisdropped`);
 for(const [t,n,type,required] of [['career_offers','id','bigint',true],['career_offers','application_id','bigint',true],['career_offers','compensation','numeric(12,2)',false],['career_offers','pay_cents','bigint',false],['career_offers','accepted_terms_snapshot','jsonb',false],['career_offer_compensation_private','offer_id','bigint',true],...offer.CIPHERS.map(c=>['career_offer_compensation_private',c,'text',true])]){
   if(!columns.some(c=>c.table_name===t&&c.name===n&&c.type===type&&c.required===required))throw Error('Offer snapshot unavailable');
 }
 const {rows:[proof]}=await client.query(`SELECT
   EXISTS(SELECT 1 FROM pg_constraint k WHERE k.conrelid='public.career_offer_compensation_private'::regclass AND k.confrelid='public.career_offers'::regclass AND k.contype='f' AND k.convalidated AND k.confdeltype='c' AND k.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=k.conrelid AND attname='offer_id')]::smallint[] AND k.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=k.confrelid AND attname='id')]::smallint[]) AS parent_fk,
   EXISTS(SELECT 1 FROM pg_constraint k WHERE k.conrelid='public.career_offer_compensation_private'::regclass AND k.contype='c' AND k.convalidated AND k.conname='career_offer_compensation_private_v2' AND pg_get_expr(k.conbin,k.conrelid,false)='((compensation_encrypted ~~ ''v2.%''::text) AND (pay_cents_encrypted ~~ ''v2.%''::text) AND (snapshot_pay_encrypted ~~ ''v2.%''::text))') AS envelope_check,
   EXISTS(SELECT 1 FROM pg_trigger t JOIN pg_proc f ON f.oid=t.tgfoid JOIN pg_namespace n ON n.oid=f.pronamespace WHERE t.tgrelid='public.career_offers'::regclass AND t.tgname='career_offer_compensation_private_invalidate' AND NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND t.tgtype=19 AND t.tgnargs=0 AND t.tgqual IS NULL AND cardinality(t.tgattr::smallint[])=0
     AND f.proname='invalidate_career_offer_compensation_private' AND n.nspname='public' AND NOT f.prosecdef
     AND f.proconfig=ARRAY['search_path=pg_catalog, public, pg_temp']
     AND f.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql')
     AND encode(sha256(convert_to(f.prosrc,'UTF8')),'hex')='06cb24244e9b2c11bdeabdec9fdb86c4f2654537d5facd711cef4bdf4e88e572') AS invalidation_trigger`);
 if(!proof?.parent_fk||!proof.envelope_check||!proof.invalidation_trigger)throw Error('Offer snapshot unavailable');
}

function bounded(input,fallback,max){const n=input===undefined?fallback:Number(input);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid offer compensation batch option');return n;}
async function count(db,where,params=[]){const {rows:[r]}=await db.query('SELECT COUNT(*)::int AS n '+JOIN+' WHERE '+where,params);return r.n;}
async function maintain(db,{mode='dry-run',batchSize,maxBatches,env=process.env}={}){
 if(!['dry-run','apply','rotate'].includes(mode))throw Error('Invalid offer compensation maintenance mode');
 gate(mode!=='dry-run');
 if(mode!=='dry-run')offer.requireKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
   await client.query(mode==='dry-run'?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE');
   await posture(client,{write:mode!=='dry-run'});
   // A filtered-role or orphan scope is not a valid operator corpus.
   const {rows:[scope]}=await client.query("SELECT (SELECT count(*)::text FROM public.career_offers) source_total,(SELECT count(*)::text FROM public.career_offer_compensation_private) shadow_total,(SELECT count(*)::text FROM public.career_offer_compensation_private s LEFT JOIN public.career_offers p ON p.id=s.offer_id WHERE p.id IS NULL) orphans");
   if(scope.orphans!=='0'||BigInt(scope.shadow_total)>BigInt(scope.source_total))throw Error('Offer maintenance unavailable');
   const result=await maintainChecked(client,{mode,batchSize,maxBatches,env});
   await client.query('COMMIT');return result;
 }catch{try{await client.query('ROLLBACK');}catch{}throw Error('Career offer compensation maintenance unavailable');}
 finally{if(acquired)client.release();}
}
async function maintainChecked(db,{mode,batchSize,maxBatches,env}){
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=mode==='dry-run'?null:offer.requireKeys(env);
 const rotating=mode==='rotate';
 const where=rotating?`ocp.offer_id IS NOT NULL AND (${offer.CIPHERS.map(f=>"split_part(ocp."+f+",'.',2)<>$1").join(' OR ')})`:'ocp.offer_id IS NULL';
 const params=rotating?[keyProof.activePayrollKeyId]:[],before=await count(db,where,params);
 const report={mode,before,converted:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(mode==='dry-run'||!before)return report;
 for(let n=0;n<batches;n++){
   const {rows}=await db.query(BASE+' WHERE '+where+' ORDER BY of.id LIMIT $'+(params.length+1),[...params,size]);
   if(!rows.length)break;
   report.batches++;let progress=0;
   for(const row of rows){
     await db.query('SAVEPOINT offer_compensation_row');
     try{
       if(row.source_snapshot_shape!==null&&row.source_snapshot_raw==null)throw Error('Offer compensation snapshot exceeds maintenance bound');
       const values=offer.validatePrior(row,{strict:rotating,requireCurrent:false,env}),ciphers=offer.FIELDS.map(f=>offer.encode(row,f,values[f],env));
       // Lock the original row and compare EVERY persisted source field,
       // including the whole canonical JSONB snapshot and currency/period
       // terms. NULL and explicit JSON null remain distinct.
       const args=[row.id,row.application_id,row.compensation,row.pay_cents,row.source_snapshot_raw,row.currency_code,row.pay_period,row.compensation_period,...ciphers];
       const locked=`SELECT of.id FROM public.career_offers of WHERE of.id=$1::bigint AND of.application_id=$2::bigint
          AND of.compensation IS NOT DISTINCT FROM $3::numeric AND of.pay_cents IS NOT DISTINCT FROM $4::bigint
          AND of.accepted_terms_snapshot IS NOT DISTINCT FROM $5::jsonb
          AND of.currency_code IS NOT DISTINCT FROM $6::char(3)
          AND of.pay_period IS NOT DISTINCT FROM $7::text AND of.compensation_period IS NOT DISTINCT FROM $8::text
          FOR UPDATE OF of`;
       const result=rotating
         ? await db.query(`WITH locked AS MATERIALIZED (${locked})
             UPDATE public.career_offer_compensation_private ocp SET compensation_encrypted=$9,pay_cents_encrypted=$10,snapshot_pay_encrypted=$11
             FROM locked WHERE ocp.offer_id=locked.id AND ocp.compensation_encrypted=$12 AND ocp.pay_cents_encrypted=$13 AND ocp.snapshot_pay_encrypted=$14`,
             [...args,...offer.CIPHERS.map(f=>row[f])])
         : await db.query(`INSERT INTO public.career_offer_compensation_private (offer_id,compensation_encrypted,pay_cents_encrypted,snapshot_pay_encrypted)
             SELECT locked.id,$9,$10,$11 FROM (${locked}) locked ON CONFLICT(offer_id) DO NOTHING`,args);
       if(result.rowCount===1){report.converted++;progress++;}else report.concurrent++;
     }catch{await db.query('ROLLBACK TO SAVEPOINT offer_compensation_row');report.errors++;}
     finally{await db.query('RELEASE SAVEPOINT offer_compensation_row');}
   }
   if(!progress)break;
 }
 report.remaining=await count(db,where,params);return report;
}
async function verify(db,{batchSize,maxBatches,env=process.env}={}){
 gate();
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=offer.requireKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   await posture(client);
   const {rows:[totals]}=await client.query("SELECT (SELECT count(*)::text FROM public.career_offers) source_total,(SELECT count(*)::text FROM public.career_offer_compensation_private) shadow_total,(SELECT count(*)::text FROM public.career_offer_compensation_private s LEFT JOIN public.career_offers p ON p.id=s.offer_id WHERE p.id IS NULL) orphans");
   const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
   const at=new Date(snapshot.snapshot_as_of);if(!Number.isFinite(at.getTime()))throw Error('Offer snapshot unavailable');
   const report={mode:'verify',keyProof,snapshotAsOf:at.toISOString(),checked:0,authenticatedRows:0,
     authenticatedNulls:0,authenticatedAmounts:0,snapshotStates:{},activeCiphertexts:0,retiredCiphertexts:0,
     missing:0,invalid:0,unsafeJsonPayRows:0,verifiedCipherKeyIds:[],snapshotTotal:totals.source_total,shadowTotal:totals.shadow_total,orphans:totals.orphans,batches:0,complete:false,zeroOfferCompensationCoverageDebt:false,strictReadReady:false,zeroRetiredOfferCompensationCiphertexts:false};
   const keys=new Set();let after=null;
   for(let n=0;n<batches;n++){
     const {rows}=await client.query(VERIFY_BASE+' WHERE ($1::bigint IS NULL OR of.id>$1::bigint) ORDER BY of.id LIMIT $2',[after,size]);
     if(!rows.length){report.complete=true;break;}
     report.batches++;
     for(const row of rows){
       report.checked++;
       if(row.compensation_offer_id==null){report.missing++;continue;}
       try{
         const values=offer.validatePrior(row,{strict:true,requireCurrent:false,env});
         if(values.pay_cents!==null&&!Number.isSafeInteger(Number(values.pay_cents)))report.unsafeJsonPayRows++;
         for(const field of offer.FIELDS){
           const keyId=offer.classifyCiphertext(row[field+'_encrypted']).keyId;keys.add(keyId);
           if(keyId===keyProof.activePayrollKeyId)report.activeCiphertexts++;else report.retiredCiphertexts++;
           if(field==='snapshot_pay')report.snapshotStates[values[field].kind]=(report.snapshotStates[values[field].kind]||0)+1;
           else if(values[field]===null)report.authenticatedNulls++;else report.authenticatedAmounts++;
         }
         report.authenticatedRows++;
       }catch{report.invalid++;}
     }
     after=rows.at(-1).id;if(rows.length<size){report.complete=true;break;}
   }
   report.verifiedCipherKeyIds=[...keys].sort();
   report.complete=report.complete&&BigInt(report.checked)===BigInt(totals.source_total);
   report.zeroOfferCompensationCoverageDebt=report.complete&&report.missing===0&&report.invalid===0&&totals.source_total===totals.shadow_total&&totals.orphans==='0';
   report.strictReadReady=report.zeroOfferCompensationCoverageDebt&&report.unsafeJsonPayRows===0&&report.retiredCiphertexts===0&&report.activeCiphertexts===3*report.checked;
   report.zeroRetiredOfferCompensationCiphertexts=report.zeroOfferCompensationCoverageDebt&&report.retiredCiphertexts===0;
   await client.query('COMMIT');return report;
 }catch{try{await client.query('ROLLBACK');}catch{}throw Error('Career offer compensation verification unavailable');}
 finally{if(acquired)client.release();}
}
module.exports={maintain,verify};
