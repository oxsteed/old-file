'use strict';
// Exact reviewed PostgreSQL 16.16 parse/deparse differences only.
// No generic whitespace, cast, predicate, or definition normalization.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const {normalizeSchema}=require('./migration-baseline-reference-evidence.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const REF='d313ed7c67225e90fd7f2e0289c7d85a9a4844e853dc3146120c13f570f35005';
const RESTORED='56b5593affa42bdad82dfe88e8f7b5d51d78352ac5de64105eaa7f581f88912e';
const literal="(?:'(?:[^']|'')*'|NULL)::character varying";
const arrayForm=new RegExp('\\(\\(ARRAY\\[('+literal+'(?:, '+literal+')*)\\]\\)::text\\[\\]\\)','g');
const token=new RegExp(literal,'g');
const header=/^--\n-- Name: .*?; Type: (.*?); Schema: .*?; Owner: .*?\n--\n/gm;
const lines=[
 {
  "name": "delivery_jobs_coordinates_ck",
  "before": "    CONSTRAINT delivery_jobs_coordinates_ck CHECK ((((origin_lat >= ('-90'::integer)::numeric) AND (origin_lat <= (90)::numeric)) AND ((origin_lng >= ('-180'::integer)::numeric) AND (origin_lng <= (180)::numeric)) AND ((destination_lat >= ('-90'::integer)::numeric) AND (destination_lat <= (90)::numeric)) AND ((destination_lng >= ('-180'::integer)::numeric) AND (destination_lng <= (180)::numeric)))),",
  "after": "    CONSTRAINT delivery_jobs_coordinates_ck CHECK (((origin_lat >= ('-90'::integer)::numeric) AND (origin_lat <= (90)::numeric) AND ((origin_lng >= ('-180'::integer)::numeric) AND (origin_lng <= (180)::numeric)) AND ((destination_lat >= ('-90'::integer)::numeric) AND (destination_lat <= (90)::numeric)) AND ((destination_lng >= ('-180'::integer)::numeric) AND (destination_lng <= (180)::numeric)))),",
  "beforeSha256": "3cecbb515fdfe5ddfd3dfcbe1c65ca341a9a025a9c6b160c3eb3111fd7efcfce",
  "afterSha256": "4805d96094385f7ea75d80856f7a45a63246fb933abf105cc9fc1d0ab8abbe52"
 },
 {
  "name": "restaurant_locations_auto_extend_valid",
  "before": "    CONSTRAINT restaurant_locations_auto_extend_valid CHECK ((((prep_time_auto_extend_max_min >= 0) AND (prep_time_auto_extend_max_min <= 240)) AND ((prep_time_auto_extend_threshold_orders >= 0) AND (prep_time_auto_extend_threshold_orders <= 1000)) AND ((prep_time_auto_extend_per_order_min >= 0) AND (prep_time_auto_extend_per_order_min <= 60)))),",
  "after": "    CONSTRAINT restaurant_locations_auto_extend_valid CHECK (((prep_time_auto_extend_max_min >= 0) AND (prep_time_auto_extend_max_min <= 240) AND ((prep_time_auto_extend_threshold_orders >= 0) AND (prep_time_auto_extend_threshold_orders <= 1000)) AND ((prep_time_auto_extend_per_order_min >= 0) AND (prep_time_auto_extend_per_order_min <= 60)))),",
  "beforeSha256": "5de493cbfc826beb0df9b6037de3b9043ed5552aeeb346e2e932bf14040d811f",
  "afterSha256": "305754b815e1421d96fbd7b56f0da0ff5e94ce167de62587a47d54f1c3797814"
 }
];

function transformation(raw){
 const source=normalizeSchema(raw),text=source.toString('utf8');
 assert.equal(hash(source),REF,'reference normalized hash');
 const heads=[...text.matchAll(header)],arrays=[],byType={};
 assert.equal(heads.length,15918);
 let result=text.replace(arrayForm,(full,items,offset)=>{
  const vals=items.match(token);
  assert(vals&&vals.join(', ')===items);
  const next='(ARRAY['+vals.map(v=>'('+v+')::text').join(', ')+'])';
  // Restrict to observed schema object types. Exact whole-reference digest
  // already binds every expression and all surrounding bytes.
  let lo=0,hi=heads.length;
  while(lo+1<hi){const mid=(lo+hi)>>1;if(heads[mid].index<=offset)lo=mid;else hi=mid;}
  const type=heads[lo][1];
  assert(['TABLE','INDEX','CHECK CONSTRAINT','VIEW','CONSTRAINT'].includes(type));
  byType[type]=(byType[type]||0)+1;
  arrays.push([full,next]);return next;
 });
 assert.deepEqual(byType,{'TABLE':971,'INDEX':62,'CHECK CONSTRAINT':2,'VIEW':1,'CONSTRAINT':1});
 assert.equal(arrays.length,1037);
 for(const l of lines){
  assert.equal(hash(l.before),l.beforeSha256);assert.equal(hash(l.after),l.afterSha256);
  assert.equal(result.split(l.before).length,2);result=result.replace(l.before,l.after);
 }
 assert.equal(hash(result),RESTORED,'exact transformed hash');
 assert.deepEqual([...result.matchAll(header)].map(x=>x[0]),heads.map(x=>x[0]),'ordered object identities');
 return {schema:Buffer.from(result),arrays,byType};
}
function compare(referenceRaw,candidateRaw){
 const expected=transformation(referenceRaw),actual=normalizeSchema(candidateRaw);
 assert.equal(hash(actual),RESTORED,'restored normalized hash');
 assert(actual.equals(expected.schema),'unexplained definition difference');
 return {referenceNormalizedSchemaSha256:REF,candidateNormalizedSchemaSha256:RESTORED,
  orderedObjectIdentityCount:15918,arrayCastRewrites:1037,andFlattenedChecks:lines.map(l=>l.name),
  exactTransformedBytesVerified:true};
}
function truthSql(referenceRaw){
 const {arrays}=transformation(referenceRaw);
 // Every actual historical literal array, same type/order/NULL membership;
 // SQL is generated ONLY from pinned reference bytes. Native proof rejects
 // any mismatch in array value or representative ANY three-valued outcomes.
 const values=arrays.map(([a,b])=>'('+a+', '+b+')').join(',\n');
 return `WITH actual_arrays(a,b) AS (VALUES
${values}
), all_values AS (
 SELECT a,b FROM actual_arrays UNION ALL
 SELECT ARRAY[NULL::varchar, ''::varchar, 'é'::varchar]::text[], ARRAY[(NULL::varchar)::text,(''::varchar)::text,('é'::varchar)::text]
), array_proof AS (
 SELECT count(*) AS count, bool_and(a IS NOT DISTINCT FROM b AND
   (NULL::text=ANY(a)) IS NOT DISTINCT FROM (NULL::text=ANY(b)) AND
   (''::text=ANY(a)) IS NOT DISTINCT FROM (''::text=ANY(b)) AND
   ('é'::text=ANY(a)) IS NOT DISTINCT FROM ('é'::text=ANY(b)) AND
   ('not-in-static-enum'::text=ANY(a)) IS NOT DISTINCT FROM ('not-in-static-enum'::text=ANY(b))) AS ok
 FROM all_values
), booleans(v) AS (VALUES (TRUE),(FALSE),(NULL::boolean)),
and_proof AS (
 SELECT count(*) AS count, bool_and(((a.v AND b.v) AND c.v AND d.v)
   IS NOT DISTINCT FROM (a.v AND b.v AND c.v AND d.v)) AS ok
 FROM booleans a CROSS JOIN booleans b CROSS JOIN booleans c CROSS JOIN booleans d
)
SELECT CASE WHEN array_proof.count=1038 AND array_proof.ok AND and_proof.count=81 AND and_proof.ok
 THEN 'schema_cast_and_truth_verified' ELSE 'schema_cast_and_truth_failed' END
FROM array_proof CROSS JOIN and_proof;\n`;
}
if(require.main===module){
 const fs=require('node:fs');
 const [mode,...args]=process.argv.slice(2);
 if(mode==='--truth-sql'&&args.length===1)process.stdout.write(truthSql(fs.readFileSync(args[0])));
 else throw Error('explicit truth-sql input required');
}
module.exports={compare,transformation,truthSql};
