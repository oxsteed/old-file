'use strict';
// Unmounted candidate. The runtime writer/report are deliberately refused:
// a future owner-reviewed release must coordinate new grouping + UI, key
// provenance, existing retention and rollback. Never consult process.env.
const crypto=require('node:crypto'),net=require('node:net');
const ACTIVATION=Object.freeze({writes:false,reporting:false,historicalRetirement:false});
const refuse=()=>new Error('Site visit IP generation unavailable');
const G=/^[a-z][a-z0-9-]{0,31}$/;
const KEY=/^[a-f0-9]{64}$/;
function projectRuntimeSiteVisitIpHash(){throw refuse();}
function projectRuntimeSiteVisitUniqueReport(){throw refuse();}
// Isolated explicit synthetic keys only. No legacy root or implicit defaults.
// A keyed label binds key continuity to the requested generation so even a
// changed key under the same name produces a separately reported cohort.
function projectSyntheticSiteVisitIpHash(ip,config){
 if(!config||Object.getPrototypeOf(config)!==Object.prototype||
   Object.keys(config).sort().join(',')!=='generation,keyHex'||
   typeof config.generation!=='string'||!G.test(config.generation)||
   typeof config.keyHex!=='string'||!KEY.test(config.keyHex)||/^0+$/.test(config.keyHex))throw refuse();
 const key=Buffer.from(config.keyHex,'hex');
 const mac=(message)=>crypto.createHmac('sha256',key).update(message,'utf8').digest('hex');
 const {generation}=config;
 const proof=mac('oxsteed:site-visit:ip:v1:root-proof:'+generation).slice(0,32);
 // Exact source IP spelling within a generation; no cross-generation linkage
 // or silent normalization that changes alias/IPv4-mapped-address semantics.
 if(ip!==null&&ip!==undefined&&ip!==''&&(typeof ip!=='string'||!net.isIP(ip)))throw refuse();
 const digest=ip===null||ip===undefined||ip===''?'unknown':mac('oxsteed:site-visit:ip:v1:visitor:'+generation+':'+ip);
 return 'sv1.'+generation+'.'+proof+'.'+digest;
}
// Fixed candidate read-only SQL for a bounded UTC cohort. Receipts contain
// only generation labels and counts, never individual hashes or IPs.
const syntheticGroupingSql=`
WITH classified AS (
 SELECT country_code,
 CASE
  WHEN ip_hash = 'unknown' OR ip_hash ~ '^[a-f0-9]{64}$' THEN 'legacy-unversioned'
  WHEN ip_hash ~ '^sv1[.][a-z][a-z0-9-]{0,31}[.][a-f0-9]{32}[.]([a-f0-9]{64}|unknown)$'
   THEN split_part(ip_hash,'.',1)||'.'||split_part(ip_hash,'.',2)||'.'||split_part(ip_hash,'.',3)
  ELSE 'invalid'
 END AS generation, ip_hash
 FROM site_visits WHERE visited_at >= $1::timestamptz AND visited_at <= $2::timestamptz
), grouped AS (
 SELECT GROUPING(country_code)::int AS all_countries,country_code,generation,
  COUNT(*)::int AS visits,COUNT(DISTINCT ip_hash)::int AS generation_unique
 FROM classified GROUP BY GROUPING SETS ((generation),(country_code,generation))
)
SELECT all_countries,country_code,generation,visits,generation_unique FROM grouped
ORDER BY all_countries DESC,country_code NULLS LAST,generation`;
// Aggregate results are not a total of distinct people. A mixed cohort has
// no cross-generation linkage; refuse to sum. A malformed generation blocks
// even apparent single-root uniqueness.
function summarizeSyntheticGroups(rows){
 if(!Array.isArray(rows)||rows.some(r=>!r||typeof r.generation!=='string'||
   !['legacy-unversioned','invalid'].includes(r.generation)&&!/^sv1[.][a-z][a-z0-9-]{0,31}[.][a-f0-9]{32}$/.test(r.generation)||
   !Number.isSafeInteger(r.visits)||r.visits<=0||!Number.isSafeInteger(r.generation_unique)||
   r.generation_unique<1||r.generation_unique>r.visits))throw refuse();
 if(new Set(rows.map(r=>r.generation)).size!==rows.length)throw refuse();
 const visits=rows.reduce((n,r)=>n+r.visits,0);if(!Number.isSafeInteger(visits))throw refuse();
 const invalid=rows.some(x=>x.generation==='invalid');
 return {visits,unique_visitors:rows.length===0?0:rows.length===1&&!invalid?rows[0].generation_unique:null,
  unique_visitors_comparable:rows.length<=1&&!invalid,
  unique_visitor_generations:rows.map(r=>({generation:r.generation,visits:r.visits,
   unique_visitors:r.generation==='invalid'?null:r.generation_unique})),
  // This is a pseudonymous count estimate, never people or exact lifetime
  // traffic; legacy unversioned salt changes could already split identity.
  unique_visitors_kind:'pseudonymous-estimate'};
}
module.exports=Object.freeze({ACTIVATION,projectRuntimeSiteVisitIpHash,projectRuntimeSiteVisitUniqueReport,
 projectSyntheticSiteVisitIpHash,syntheticGroupingSql,summarizeSyntheticGroups});
