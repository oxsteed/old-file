'use strict';
// Owner-only bounded backfill, complete proof and composite-binding rotation.
const wage=require('./businessMemberWage');
const owner=require('./businessMemberWageMaintenanceActivation');
const activation=require('./businessMemberWageActivation');
const {performance}=require('node:perf_hooks');
function assertOwner(write=false){if(owner.ownerMaintenance!==true||(write&&!activation.dualWrite))throw Error('Business member wage maintenance disabled');}
const JOIN='FROM public.business_members bm LEFT JOIN public.business_member_wage_private wp ON wp.membership_id=bm.id';
const BASE='SELECT bm.id::text AS id,bm.business_id,bm.hourly_wage_cents,bm.pay_rate_cents,'+wage.projection+' '+JOIN;
function bounded(value,fallback,max){const n=value===undefined?fallback:Number(value);if(!Number.isSafeInteger(n)||n<1||n>max)throw Error('Invalid wage maintenance batch option');return n;}
async function count(db,where,params=[]){const {rows:[r]}=await db.query('SELECT COUNT(*)::int AS n '+JOIN+' WHERE '+where,params);return r.n;}
async function assertSchema(client){
const {rows:relations}=await client.query(`SELECT relkind,relpersistence,EXISTS(SELECT 1 FROM pg_inherits WHERE inhparent=c.oid OR inhrelid=c.oid) AS inherited
  FROM pg_class c WHERE c.oid IN ('public.business_members'::regclass,'public.business_member_wage_private'::regclass)`);
if(relations.length!==2||relations.some(r=>r.relkind!=='r'||r.relpersistence!=='p'||r.inherited!==false))throw Error('Wage snapshot unavailable');
const {rows:[schema]}=await client.query(`SELECT
  EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.business_members'::regclass AND i.indisprimary AND i.indisvalid AND i.indisready AND i.indnkeyatts=1 AND a.attname='id' AND a.atttypid='bigint'::regtype) AS source_pk,
  EXISTS(SELECT 1 FROM pg_index i JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=ANY(i.indkey)
    WHERE i.indrelid='public.business_member_wage_private'::regclass AND i.indisprimary AND i.indisvalid AND i.indisready AND i.indnkeyatts=1 AND a.attname='membership_id' AND a.atttypid='bigint'::regtype) AS shadow_pk,
  EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid='public.business_member_wage_private'::regclass AND c.confrelid='public.business_members'::regclass
    AND c.contype='f' AND c.convalidated AND c.confdeltype='c'
    AND c.conkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.conrelid AND attname='membership_id')]::smallint[]
    AND c.confkey=ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid=c.confrelid AND attname='id')]::smallint[]) AS shadow_fk,
  EXISTS(SELECT 1 FROM pg_trigger t WHERE t.tgrelid='public.business_members'::regclass AND t.tgname='business_member_wage_private_invalidate'
    AND t.tgfoid='public.invalidate_business_member_wage_private()'::regprocedure AND NOT t.tgisinternal AND t.tgenabled IN ('O','A') AND t.tgtype=17) AS source_trigger,
  (SELECT count(*)=2 FROM pg_attribute WHERE attrelid='public.business_member_wage_private'::regclass AND attname IN ('hourly_wage_cents_encrypted','pay_rate_cents_encrypted') AND atttypid='text'::regtype AND attnotnull AND NOT attisdropped) AS shadow_columns,
  NOT EXISTS(SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) a WHERE c.oid='public.business_member_wage_private'::regclass AND a.grantee=0
    UNION ALL SELECT 1 FROM pg_attribute c CROSS JOIN LATERAL aclexplode(c.attacl) a WHERE c.attrelid='public.business_member_wage_private'::regclass AND c.attnum>0 AND NOT c.attisdropped AND a.grantee=0) AS private_acl`);
if(!schema||!Object.values(schema).every(v=>v===true))throw Error('Wage snapshot unavailable');
 const {rows:[trigger]}=await client.query(`SELECT p.prosrc,p.prosecdef,p.proconfig,
   ARRAY(SELECT a.attname::text FROM unnest(t.tgattr) WITH ORDINALITY x(attnum,ord)
      JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=x.attnum ORDER BY x.ord) AS fields
   FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
   WHERE t.tgrelid='public.business_members'::regclass AND t.tgname='business_member_wage_private_invalidate'`);
 const body="BEGIN IF NEW.id IS DISTINCT FROM OLD.id OR NEW.business_id IS DISTINCT FROM OLD.business_id THEN RAISE EXCEPTION 'Business membership wage binding is immutable'; END IF; IF NEW.hourly_wage_cents IS DISTINCT FROM OLD.hourly_wage_cents OR NEW.pay_rate_cents IS DISTINCT FROM OLD.pay_rate_cents THEN DELETE FROM public.business_member_wage_private WHERE membership_id=OLD.id; END IF; RETURN NEW; END;";
 if(!trigger||trigger.prosrc.trim().replace(/\s+/g,' ')!==body||trigger.prosecdef!==false||trigger.proconfig!==null
   ||JSON.stringify(trigger.fields)!==JSON.stringify(['id','business_id','hourly_wage_cents','pay_rate_cents']))throw Error('Wage snapshot unavailable');

}
async function maintain(db,{mode='dry-run',batchSize,maxBatches,env=process.env}={}){
 if(!['dry-run','apply','rotate'].includes(mode))throw Error('Invalid wage maintenance mode');
 assertOwner(mode!=='dry-run');
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=mode==='dry-run'?null:wage.requireKeys(env);
 // Paged writes are not a coverage proof. Refuse a role that would
 // silently filter either source or sidecar, and refuse invalidated schema.
 const {rows:[scope]}=await db.query(`SELECT current_setting('session_replication_role')='origin' AS origin,
   NOT row_security_active('public.business_members'::regclass) AND NOT row_security_active('public.business_member_wage_private'::regclass) AS unfiltered`);
 if(!scope||scope.origin!==true||scope.unfiltered!==true)throw Error('Wage maintenance scope unavailable');
 await assertSchema(db);
 const rotating=mode==='rotate';

 const where=rotating?"wp.membership_id IS NOT NULL AND (wp.hourly_wage_cents_encrypted NOT LIKE 'v2.' || $1 || '.%' OR wp.pay_rate_cents_encrypted NOT LIKE 'v2.' || $1 || '.%')":"wp.membership_id IS NULL";
 const params=rotating?[keyProof.activePayrollKeyId]:[];
 const before=await count(db,where,params);
 const report={mode,before,converted:0,concurrent:0,errors:0,batches:0,remaining:before,...(keyProof?{keyProof}:{})};
 if(mode==='dry-run'||!before)return report;
 for(let n=0;n<batches;n++){
   const {rows}=await db.query(BASE+' WHERE '+where+' ORDER BY bm.id LIMIT $'+(params.length+1),[...params,size]);
   if(!rows.length)break;
   report.batches++;let progress=0;
   for(const row of rows){
     try{
       const values=wage.validatePrior(row,{strict:rotating,env}),ciphers=wage.FIELDS.map(f=>wage.encode(row,f,values[f],env));
       const args=[row.id,row.business_id,values.hourly_wage_cents,values.pay_rate_cents,...ciphers];
       // Parent row lock and exact source CAS. New sidecar never overwrites
       // an existing one; rotation also CASes both authenticated old ciphers.
       const locked=`SELECT bm.id FROM public.business_members bm WHERE bm.id=$1::bigint AND bm.business_id=$2::integer
           AND bm.hourly_wage_cents IS NOT DISTINCT FROM $3::integer AND bm.pay_rate_cents IS NOT DISTINCT FROM $4::integer FOR UPDATE OF bm`;
       const result=rotating
         ? await db.query(`WITH locked AS MATERIALIZED (${locked})
           UPDATE public.business_member_wage_private wp SET hourly_wage_cents_encrypted=$5,pay_rate_cents_encrypted=$6
           FROM locked WHERE wp.membership_id=locked.id AND wp.hourly_wage_cents_encrypted=$7 AND wp.pay_rate_cents_encrypted=$8`,
           [...args,row.hourly_wage_cents_encrypted,row.pay_rate_cents_encrypted])
         : await db.query(`INSERT INTO public.business_member_wage_private(membership_id,hourly_wage_cents_encrypted,pay_rate_cents_encrypted)
           SELECT locked.id,$5,$6 FROM (${locked}) locked ON CONFLICT (membership_id) DO NOTHING`,args);
       if(result.rowCount===1){report.converted++;progress++;}else report.concurrent++;
     }catch{report.errors++;}
   }
   if(!progress)break;
 }
 report.remaining=await count(db,where,params);return report;
}
async function verify(db,{batchSize,maxBatches,maxDurationMs=120000,env=process.env}={}){
 assertOwner();
 bounded(maxDurationMs,120000,120000);
 const size=bounded(batchSize,100,500),batches=bounded(maxBatches,10,100),keyProof=wage.requireKeys(env);
 const acquired=typeof db.connect==='function',client=acquired?await db.connect():db;
 try{
   await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   await client.query("SET LOCAL statement_timeout='5s'");
   await client.query("SET LOCAL lock_timeout='1s'");
   await client.query('SET LOCAL row_security=off');
   const {rows:[posture]}=await client.query(`SELECT current_setting('row_security')='off' AS rls_off,
     current_setting('transaction_read_only')='on' AS read_only,current_setting('transaction_isolation')='repeatable read' AS repeatable,
     current_setting('session_replication_role')='origin' AS origin`);
   if(!posture||!Object.values(posture).every(v=>v===true))throw Error('Wage snapshot unavailable');
   await assertSchema(client);
   const {rows:[totals]}=await client.query(`SELECT (SELECT count(*) FROM public.business_members)::text AS source,
     (SELECT count(*) FROM public.business_member_wage_private)::text AS shadow`);
   if(!totals||!/^\d+$/.test(totals.source)||!/^\d+$/.test(totals.shadow))throw Error('Wage snapshot unavailable');
   const sourceTotal=BigInt(totals.source),shadowTotal=BigInt(totals.shadow);

   const {rows:[snapshot]}=await client.query('SELECT transaction_timestamp() AS snapshot_as_of');
   const at=new Date(snapshot.snapshot_as_of);if(!Number.isFinite(at.getTime()))throw Error('Wage snapshot unavailable');
   const report={mode:'verify',keyProof,snapshotAsOf:at.toISOString(),checked:0,authenticatedRows:0,authenticatedNulls:0,authenticatedCents:0,
    activeCiphertexts:0,retiredCiphertexts:0,missing:0,invalid:0,verifiedCipherKeyIds:[],batches:0,complete:false,
    zeroMemberWageCoverageDebt:false,zeroRetiredMemberWageCiphertexts:false};
   const keys=new Set();let after=null,sideSeen=0n;
   const deadline=performance.now()+maxDurationMs;
   for(let n=0;n<batches&&performance.now()<deadline;n++){
     const {rows}=await client.query(BASE+' WHERE ($1::bigint IS NULL OR bm.id>$1::bigint) ORDER BY bm.id LIMIT $2',[after,size]);
     if(!rows.length){report.complete=true;break;}
     report.batches++;
     for(const row of rows){
       if(performance.now()>=deadline)break;
       if(after!==null&&BigInt(row.id)<=BigInt(after))throw Error('Wage snapshot unavailable');
       after=row.id;report.checked++;
       if(row.wage_membership_id!=null)sideSeen++;
       if(row.wage_membership_id==null){report.missing++;continue;}
       try{
         const values=wage.validatePrior(row,{strict:true,env});
         for(const field of wage.FIELDS){
           const keyId=wage.classifyCiphertext(row[field+'_encrypted']).keyId;keys.add(keyId);
           if(keyId===keyProof.activePayrollKeyId)report.activeCiphertexts++;else report.retiredCiphertexts++;
           if(values[field]===null)report.authenticatedNulls++;else report.authenticatedCents++;
         }
         report.authenticatedRows++;
       }catch{report.invalid++;}
     }
     if(rows.length<size){report.complete=true;break;}
   }
   if(BigInt(report.checked)>sourceTotal||sideSeen>shadowTotal)throw Error('Wage snapshot unavailable');
   report.complete=report.complete&&BigInt(report.checked)===sourceTotal&&sideSeen===shadowTotal;
   const {rows:[role]}=await client.query(`SELECT current_user=session_user AND r.rolcanlogin
     AND NOT (r.rolsuper OR r.rolcreaterole OR r.rolcreatedb OR r.rolreplication OR r.rolbypassrls)
     AND NOT EXISTS(SELECT 1 FROM pg_class c WHERE c.oid IN ('public.business_members'::regclass,'public.business_member_wage_private'::regclass)
       AND pg_has_role(r.oid,c.relowner,'MEMBER')) AS restricted FROM pg_roles r WHERE rolname=current_user`);
   report.restrictedRunner=role?.restricted===true;
   report.verifiedCipherKeyIds=[...keys].sort();
   report.zeroMemberWageCoverageDebt=report.complete&&report.missing===0&&report.invalid===0;
   report.zeroRetiredMemberWageCiphertexts=report.zeroMemberWageCoverageDebt&&report.retiredCiphertexts===0;
   report.ownerScopeReady=report.restrictedRunner&&report.zeroRetiredMemberWageCiphertexts;
   await client.query('COMMIT');return report;
 }catch(error){try{await client.query('ROLLBACK');}catch{}throw error;}
 finally{if(acquired)client.release();}
}
module.exports={maintain,verify};
