'use strict';
// Source-only reserved system identity seed proof. Never copy a historical
// password/hash, emit alias or credential in logs/artifacts, or grant real
// account access. Only isolated fresh schema candidate before activation.
const cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const SOURCE='2c44de09ce9ed4d49badb0d20fd84199bde87da7';
const hashes={
 "166_ai_profile_expansion.sql": "6c2b16511e6355f3f531266ebd6fbc402b99d35cdbcd9c48570b8fd75a464634",
 "812_audit_sentinel_system_user.sql": "a3dabcc3b3f415e4633f6653b09218a94fc627bb68be1d10afdaf031c5fc0dbc",
 "152_profile_templates.sql": "2eec82e98514c1500ae4aa4c13b0ff095bb5acfaa1f9f91a84e748516373d627",
 "158_batch1_templates.sql": "a4de49cc34152bb7e02b392f585e27407eac095f8ae7ad776ffe7d4da6523967",
 "167_template_free_trial.sql": "fdb49f01a84d45b2e5bd563a43eedd55edd81e4ee52e508a0ba7732ef2cb16ae",
 "169_reputation_and_reports.sql": "1db977212461b69ddb3c55644bf4fc1029e16b738d6d52148a588f47252b82ac",
 "670_entity_ids.sql": "4df8cd3afba151f65f5de6d646a8623074756e796514c91811f6365c59ebd462",
 "270_user_default_mode.sql": "84d781e364cd6098b7ae94b5c1a3dad81d9ba18adcf0b0e1f802faa1c9b29509"
};

function source(file){
 const raw=cp.execFileSync('git',['show',SOURCE+':server/migrations/'+file],{maxBuffer:4*1024*1024});
 assert.equal(hash(raw),hashes[file]);return raw.toString('utf8');
}
// Capture only the explicit two source statement shapes; substitute the
// password expression before any SQL is returned. Source values are never
// printed in verification/test diagnostics.
function identitySeeds(){
 const oldA=source('166_ai_profile_expansion.sql'),oldB=source('812_audit_sentinel_system_user.sql');
 let a=oldA.match(/INSERT INTO users\s*\([^)]*\)[\s\S]*?;/i)?.[0];
 let b=oldB.match(/INSERT INTO users\s*\([^)]*\)[\s\S]*?;/i)?.[0];
 assert(a&&b);const quote="'(?:[^']|'')*'";
 const reA=new RegExp('(SELECT\\s+('+quote+')::uuid,\\s*'+quote+',\\s*)('+quote+')','i');
 const reB=new RegExp('(VALUES\\s*\\(\\s*('+quote+'),\\s*'+quote+',\\s*)('+quote+'\\s*\\|\\|\\s*encode\\(gen_random_bytes\\(32\\),\\s*'+quote+'\\))','i');
 const ma=a.match(reA),mb=b.match(reB);assert(ma&&mb&&ma[3].startsWith("'$2")&&mb[3].includes('gen_random_bytes'));
 const idA=ma[2],idB=mb[2];assert.match(idA,/^'[0-9a-f-]{36}'$/);assert.match(idB,/^'[0-9a-f-]{36}'$/);assert.notEqual(idA,idB);
 // Fresh high-entropy random bcrypt secret; no plaintext ever exposed or
 // retained. Inactive identities remain unable to authenticate.
 const randomUnusable="public.crypt(pg_catalog.encode(public.gen_random_bytes(32),'hex'),public.gen_salt('bf',12))";
 a=a.replace(reA,(_,prefix)=>prefix+randomUnusable).replace(/INSERT INTO users/i,'INSERT INTO public.users').replace('FROM users WHERE','FROM public.users WHERE');
 b=b.replace(reB,(_,prefix)=>prefix+randomUnusable).replace(/INSERT INTO users/i,'INSERT INTO public.users').replace(/\s*ON CONFLICT \(id\) DO NOTHING;$/i,';');
 assert(!a.includes(ma[3])&&!b.includes(mb[3]));assert(a.includes('false')&&b.includes('false'));
 return {idA,idB,sql:a+'\n'+b+'\n'};
}
function templateCohort(){
 const set=new Map();
 for(const file of ['152_profile_templates.sql','158_batch1_templates.sql']){
  const s=source(file);const m=s.match(/INSERT INTO template_pricing\s*\([^)]*\)\s*VALUES([\s\S]*?)ON CONFLICT/i);
  assert(m);const rows=[...m[1].matchAll(/\(\s*'([a-z0-9_]+)'\s*,\s*'(?:[^']|'')*'\s*,\s*'(?:[^']|'')*'\s*,\s*(TRUE|FALSE)\s*,/gi)];
  assert.equal(rows.length,file.startsWith('152')?30:11);
  for(const x of rows)set.set(x[1],x[2].toUpperCase()==='FALSE');
 }
 const cohort=[...set].filter(x=>x[1]).map(x=>x[0]);assert.equal(cohort.length,40);assert.equal(new Set(cohort).size,40);
 source('167_template_free_trial.sql');return cohort;
}
function seedSql(){
 const {idA,idB,sql}=identitySeeds(),cohort=templateCohort();
 source('169_reputation_and_reports.sql');source('670_entity_ids.sql');
 const modeSource=source('270_user_default_mode.sql');
 assert(modeSource.includes("SET default_mode = 'helper'")&&modeSource.includes("SET default_mode = 'admin'")&&modeSource.includes("SET default_mode = 'customer'"));
 // Run after the static template_pricing seed; pre-data no unique indexes
 // yet. Source cohort exact (first system identity existed before 812).
 return `SET search_path=public,pg_catalog;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM public.users) OR EXISTS(SELECT 1 FROM public.template_access) OR EXISTS(SELECT 1 FROM public.user_reputation_scores) OR EXISTS(SELECT 1 FROM public.entity_ids) THEN RAISE EXCEPTION 'reserved system seed fixture not empty'; END IF; END $$;
${sql}
-- Migration270 ran before the second reserved identity was present.
-- Exactly reproduce its ordered NULL mode backfill on the first only.
UPDATE public.users u SET default_mode='helper' WHERE u.id=${idA}::uuid AND u.default_mode IS NULL AND EXISTS(SELECT 1 FROM public.helper_profiles hp WHERE hp.user_id=u.id);
UPDATE public.users SET default_mode='admin' WHERE id=${idA}::uuid AND default_mode IS NULL AND role IN ('admin','super_admin');
UPDATE public.users SET default_mode='customer' WHERE id=${idA}::uuid AND default_mode IS NULL;
INSERT INTO public.template_access(user_id,template_slug,access_type,grant_type,start_date,expiry_date,status,internal_note)
SELECT ${idA}::uuid,tp.slug,'free_trial','timed',now(),now()+INTERVAL '1 year','active','1-year launch free trial'
FROM public.template_pricing tp WHERE tp.slug IN (${cohort.map(x=>"'"+x+"'").join(',')}) ORDER BY tp.id;
INSERT INTO public.user_reputation_scores(user_id) VALUES (${idA}::uuid);
INSERT INTO public.entity_ids(public_id,entity_type,entity_key)
VALUES(public.mint_entity_id('P'),'person',${idA});
DO $$ BEGIN IF (SELECT count(*) FROM public.users)<>2 OR EXISTS(SELECT 1 FROM public.users WHERE is_active OR id NOT IN (${idA}::uuid,${idB}::uuid))
 OR (SELECT count(*) FROM public.template_access)<>40 OR EXISTS(SELECT 1 FROM public.template_access WHERE user_id<>${idA}::uuid)
 OR (SELECT count(*) FROM public.user_reputation_scores WHERE user_id=${idA}::uuid)<>1
 OR (SELECT count(*) FROM public.entity_ids WHERE entity_type='person' AND entity_key=${idA})<>1
 THEN RAISE EXCEPTION 'reserved system seed fixture invariant refused'; END IF; END $$;
SET search_path='';
`;
}
function metadataSql(){
 const {idA,idB}=identitySeeds(),cohort=templateCohort();
 // No raw aliases, email, password hashes, public IDs, or rows leave the
 // isolated DB. Exact stable-field row digests excluding password randomness
 // and four individually justified clock-generated columns only. Candidate
 // comparison remains fail-closed on any additional legacy field difference.
 return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=public,pg_catalog;
WITH u AS (
 SELECT count(*)::text AS rows,encode(sha256(convert_to(string_agg((to_jsonb(t)-ARRAY['password_hash','created_at','updated_at','trial_started_at','trial_ends_at'])::text,E'\n' ORDER BY t.id),'UTF8')),'hex') AS digest,
 bool_and(is_active IS FALSE AND id IN (${idA}::uuid,${idB}::uuid) AND password_hash IS NOT NULL
  AND reset_token IS NULL AND reset_token_hash IS NULL AND otp_code IS NULL AND totp_secret IS NULL AND totp_enabled IS FALSE
  AND coalesce(cardinality(backup_codes),0)=0 AND phone IS NULL AND phone_number IS NULL
  AND created_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz AND updated_at>=created_at) AS disabled,
 bool_and((trial_started_at IS NULL AND trial_ends_at IS NULL) OR (trial_started_at IS NOT NULL AND trial_ends_at IS NOT NULL AND trial_ends_at>=trial_started_at)) AS trial_shape,
 jsonb_agg(jsonb_build_object('startPresent',trial_started_at IS NOT NULL,'endPresent',trial_ends_at IS NOT NULL,'durationSeconds',EXTRACT(epoch FROM trial_ends_at-trial_started_at)) ORDER BY id) AS trial_relative_shape
 FROM public.users t
), a AS (
 SELECT count(*)::text AS rows,encode(sha256(convert_to(string_agg((to_jsonb(t)-ARRAY['start_date','expiry_date','created_at','updated_at'])::text,E'\n' ORDER BY id),'UTF8')),'hex') AS digest,
 bool_and(user_id=${idA}::uuid AND template_slug IN (${cohort.map(x=>"'"+x+"'").join(',')}) AND access_type='free_trial' AND grant_type='timed' AND status='active' AND granted_by IS NULL AND stripe_sub_id IS NULL
 AND expiry_date=start_date+INTERVAL '1 year' AND start_date>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz) AS exact_cohort
 FROM public.template_access t
), r AS (
 SELECT count(*)::text AS rows,encode(sha256(convert_to(string_agg((to_jsonb(t)-ARRAY['last_calculated_at','created_at','updated_at'])::text,E'\n' ORDER BY id),'UTF8')),'hex') AS digest,
 bool_and(user_id=${idA}::uuid AND total_jobs=0 AND completed_jobs=0 AND cancelled_jobs=0 AND last_calculated_at>=:'fixture_start'::timestamptz AND updated_at<=:'fixture_end'::timestamptz) AS zero_activity FROM public.user_reputation_scores t
), e AS (
 SELECT count(*)::text AS rows,encode(sha256(convert_to(string_agg((to_jsonb(t)-ARRAY['public_id','created_at'])::text,E'\n' ORDER BY entity_key),'UTF8')),'hex') AS digest,
 bool_and(entity_type='person' AND entity_key=${idA} AND retired_at IS NULL AND created_at>=:'fixture_start'::timestamptz AND created_at<=:'fixture_end'::timestamptz AND public_id ~ '^OX-P-[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0123456789ABCDEFGHJKMNPQRSTVWXYZ]$' AND right(public_id,1)=public.entity_id_check_char(substr(public_id,6,4)||substr(public_id,11,4))) AS valid_public_identity
 FROM public.entity_ids t
)
SELECT jsonb_build_object('users',to_jsonb(u),'templateAccess',to_jsonb(a),'reputation',to_jsonb(r),'entityIds',to_jsonb(e),
 'entityLinksEmpty',NOT EXISTS(SELECT 1 FROM public.entity_links),
 'authArtifactsEmpty',NOT EXISTS(SELECT 1 FROM public.sessions)
 AND NOT EXISTS(SELECT 1 FROM public.user_passkeys) AND NOT EXISTS(SELECT 1 FROM public.admin_passkeys)
 AND NOT EXISTS(SELECT 1 FROM public.user_passkey_challenges) AND NOT EXISTS(SELECT 1 FROM public.admin_passkey_challenges)
 AND NOT EXISTS(SELECT 1 FROM public.admin_session_allowlist)
 AND NOT EXISTS(SELECT 1 FROM public.career_calendar_oauth_states) AND NOT EXISTS(SELECT 1 FROM public.restaurant_accounting_oauth_states)
 AND NOT EXISTS(SELECT 1 FROM public.user_impersonation_log)) FROM u,a,r,e;
COMMIT;\n`;
}
if(require.main===module){
 const [mode,...args]=process.argv.slice(2);assert.equal(args.length,0);
 if(mode==='--verify'){identitySeeds();templateCohort();console.log(JSON.stringify({reservedIdentities:2,historicalTemplateCohort:40,baselineActivationAuthorized:false}));}
 else if(mode==='--emit')process.stdout.write(seedSql());
 else if(mode==='--metadata-sql')process.stdout.write(metadataSql());
 else throw Error('explicit system seed fixture command required');
}
module.exports={identitySeeds,templateCohort,seedSql,metadataSql};
