'use strict';
const {readHistoricalSource}=require('./migration-baseline-archive-source.cjs');
// Reviewed generated static catalog graph only. Deterministic identifiers
// are public catalog identity, never authentication/recovery/session tokens.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640/seed');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const SPEC='6a47672f1758ec921029e1ef1ac0911f0597601f246922789481c7b76b4027d5';
const ident=x=>{assert.match(x,/^[a-z_][a-z_0-9]*$/);return '"'+x+'"';};
const lit=x=>"'"+String(x).replaceAll("'","''")+"'";
function spec(){
 const raw=fs.readFileSync(path.join(root,'static-graph-stage-four-spec.json'));
 assert.equal(hash(raw),SPEC);const m=JSON.parse(raw);
 assert.equal(m.activationAuthorized,false);assert.equal(m.tables.length,10);
 assert.equal(m.tables.reduce((a,t)=>a+Number(t.expectedRows),0),1330);
 for(const t of m.tables){ident(t.table);const cols=[...t.columns,...t.generatedTimestamps];cols.forEach(ident);assert.equal(new Set(cols).size,cols.length);
  for(const c of [...t.optionalGeneratedTimestamps,...t.naturalKey,...t.mustBeNull,...t.mustBeZeroOrNull])assert(t.columns.includes(c));}
 return m;
}
// One archived static illustrative mailbox description is source-only:
// never export its contact-shaped string in the static graph artifact.
function sourceOnlyDescription(){
 const source=readHistoricalSource('2c44de09ce9ed4d49badb0d20fd84199bde87da7','415_business_launch_direct_catalog.sql','2286c0ac86c75ba5ce47ee4f649c61322484247f00b08ddc0721c0c07ea38522');
 assert.equal(hash(source),'2286c0ac86c75ba5ce47ee4f649c61322484247f00b08ddc0721c0c07ea38522');
 const lines=source.toString('utf8').split('\n').filter(l=>l.includes("('digital-identity', 'professional-email-setup',"));
 assert.equal(lines.length,1);
 const vals=[...lines[0].matchAll(/'((?:[^']|'')*)'/g)].map(x=>x[1].replaceAll("''","'"));
 assert.equal(vals[0],'digital-identity');assert.equal(vals[1],'professional-email-setup');
 const desc=JSON.parse(vals[3]);assert.deepEqual(Object.keys(desc).sort(),['ar','en','es','fr','ht']);
 for(const value of Object.values(desc)){
  const matches=value.match(/[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)||[];
  assert.equal(matches.length,1);assert.equal(hash(matches[0]),'14dfb613a3d20acb5e26f87818a396c5d50d085f8f5024e1c143df9b941efd11');
 }
 return vals[3];
}
function sourceDescriptionSupplement(){
 const json=sourceOnlyDescription();
 return "DO $$ BEGIN UPDATE public.direct_catalog_services SET description_i18n="+lit(json)+"::jsonb WHERE slug='professional-email-setup' AND description_i18n='{}'::jsonb; IF NOT FOUND THEN RAISE EXCEPTION 'source-only description target refused'; END IF; END $$;\n";
}
function mappedId(t,alias='t'){
 return `pg_catalog.md5(${lit('oxsteed:baseline-1640:catalog:'+t.table+':')}||pg_catalog.array_to_string(ARRAY[${t.naturalKey.map(c=>alias+'.'+ident(c)+'::text').join(',')}],pg_catalog.chr(31)))::uuid`;
}
function mappedCategory(t){
 assert.equal(t.table,'direct_catalog_services');
 const parent=spec().tables.find(s=>s.table==='direct_catalog_categories');
 return `(SELECT ${mappedId(parent,'p')} FROM public.direct_catalog_categories p WHERE p.id=t.category_id)`;
}
function checks(t){
 const table='public.'+ident(t.table),all=[...t.columns,...t.generatedTimestamps].sort();
 const key=t.naturalKey.map(c=>'t.'+ident(c));
 const row=key.length===1?key[0]:'('+key.join(',')+')';
 const invalidKey=key.map(c=>`(${c} IS NULL OR position(chr(31) in ${c}::text)>0)`).join(' OR ');
 const nullCheck=t.mustBeNull.map(c=>'t.'+ident(c)+' IS NOT NULL');
 const zeroCheck=t.mustBeZeroOrNull.map(c=>'coalesce(t.'+ident(c)+',0)<>0');
 const extra=[...nullCheck,...zeroCheck];
 let predicate=`(SELECT array_agg(attname::text ORDER BY attname COLLATE "C") FROM pg_attribute WHERE attrelid=${lit(table)}::regclass AND attnum>0 AND NOT attisdropped) IS DISTINCT FROM ARRAY[${all.map(lit).join(',')}]::text[]
 OR (SELECT count(*) FROM ${table})<>${t.expectedRows}
 OR (SELECT count(DISTINCT ${row}) FROM ${table} t)<>${t.expectedRows}
 OR EXISTS(SELECT 1 FROM ${table} t WHERE ${[invalidKey,...extra].join(' OR ')})`;
 if(t.remapUuid)predicate+=` OR (SELECT count(DISTINCT ${mappedId(t)}) FROM ${table} t)<>${t.expectedRows}`;
 if(t.table==='direct_catalog_services')predicate+=` OR EXISTS(SELECT 1 FROM ${table} t WHERE ${mappedCategory(t)} IS NULL)`;
 if(t.table==='job_kit_definitions')predicate+=` OR EXISTS(SELECT 1 FROM ${table} t WHERE (SELECT count(*) FROM public.marketplace_products p WHERE p.sku=t.sku)<>1)`;
 return `DO $$ BEGIN IF ${predicate} THEN RAISE EXCEPTION 'static graph preflight refused: ${t.table}'; END IF; END $$;`;
}
function exportSql(){
 const parts=['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;',"SET LOCAL search_path=pg_catalog;","SET LOCAL statement_timeout='60s';"];
 for(const t of spec().tables){
  const table='public.'+ident(t.table),cols=t.columns.map(ident),inputs=[],formats=[];
  parts.push(checks(t));
  if(t.table==='direct_catalog_services')parts.push("DO $$ BEGIN IF (SELECT count(*) FROM public.direct_catalog_services WHERE slug='professional-email-setup' AND description_i18n="+lit(sourceOnlyDescription())+"::jsonb)<>1 THEN RAISE EXCEPTION 'source-only description provenance refused'; END IF; END $$;");
  for(const c of t.columns){
   if(t.optionalGeneratedTimestamps.includes(c)){formats.push('%s');inputs.push(`CASE WHEN t.${ident(c)} IS NULL THEN 'NULL' ELSE 'pg_catalog.now()' END`);}
   else {formats.push('%L');inputs.push(t.table==='direct_catalog_services'&&c==='description_i18n'?"CASE WHEN t.slug='professional-email-setup' THEN '{}' ELSE t.description_i18n::text END":c==='id'&&t.remapUuid?`(${mappedId(t)})::text`:c==='category_id'&&t.table==='direct_catalog_services'?`(${mappedCategory(t)})::text`:'t.'+ident(c)+'::text');}
  }
  const fmt=`INSERT INTO ${table} (${cols.join(',')}) VALUES (${formats.join(',')});`;
  parts.push(`SELECT format(${lit(fmt)},${inputs.join(',')}) FROM ${table} t ORDER BY ${t.naturalKey.map(c=>'t.'+ident(c)).join(',')};`);
 }
 return parts.concat('COMMIT;').join('\n')+'\n';
}
function projectionSql(candidate=false){
 const tables=spec().tables;const rows=tables.map(t=>{
  const table='public.'+ident(t.table),generated=[...t.generatedTimestamps,...t.optionalGeneratedTimestamps];
  let body='to_jsonb(t)'+generated.map(c=>'-'+lit(c)).join('');
  if(t.remapUuid)body+=`||jsonb_build_object('id',${mappedId(t)})`;
  if(t.table==='direct_catalog_services')body+=`||jsonb_build_object('category_id',${mappedCategory(t)})`;
  for(const c of t.optionalGeneratedTimestamps)body+=`||jsonb_build_object(${lit(c+'_present')},t.${ident(c)} IS NOT NULL)`;
  const valid=t.generatedTimestamps.map(c=>`(t.${ident(c)} IS NOT NULL AND t.${ident(c)}>=:'fixture_start'::timestamptz AND t.${ident(c)}<=:'fixture_end'::timestamptz)`);
  for(const c of t.optionalGeneratedTimestamps)valid.push(`(t.${ident(c)} IS NULL OR (t.${ident(c)}>=:'fixture_start'::timestamptz AND t.${ident(c)}<=:'fixture_end'::timestamptz))`);
  for(const c of t.mustBeNull)valid.push('t.'+ident(c)+' IS NULL');
  for(const c of t.mustBeZeroOrNull)valid.push('coalesce(t.'+ident(c)+',0)=0');
  if(t.generatedTimestamps.includes('updated_at')&&t.generatedTimestamps.includes('created_at'))valid.push('t.updated_at>=t.created_at');
  if(t.optionalGeneratedTimestamps.includes('published_at'))valid.push('(t.published_at IS NULL OR t.published_at>=t.created_at)');
  if(candidate&&t.remapUuid)valid.push('t.id='+mappedId(t));
  if(candidate&&t.table==='direct_catalog_services')valid.push('t.category_id='+mappedCategory(t));
  return `SELECT ${lit(t.table)},(${body}),(${valid.join(' AND ')}) FROM ${table} t`;
 });
 return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;SET LOCAL statement_timeout='60s';
WITH source_rows(table_name,body,valid) AS (${rows.join('\nUNION ALL\n')}), evidence AS (
 SELECT table_name,count(*)::text AS rows,encode(sha256(convert_to(string_agg(body::text,E'\\n' ORDER BY body::text COLLATE "C"),'UTF8')),'hex') AS sha256,bool_and(valid) AS graphAndClockBoundVerified
 FROM source_rows GROUP BY table_name
)
SELECT coalesce(jsonb_agg(jsonb_build_object('table',table_name,'rows',rows,'sha256',sha256,'graphAndClockBoundVerified',graphAndClockBoundVerified) ORDER BY table_name),'[]'::jsonb) FROM evidence;
COMMIT;\n`;
}
function projection(raw){
 const rows=JSON.parse(raw),expected=spec().tables.slice().sort((a,b)=>a.table<b.table?-1:1);
 assert.equal(rows.length,expected.length);
 for(let i=0;i<expected.length;i++){const r=rows[i],t=expected[i];assert.equal(r.table,t.table);assert.equal(r.rows,t.expectedRows);assert.equal(r.graphAndClockBoundVerified,true,'graph/time bound unresolved: '+t.table);assert.match(r.sha256,/^[0-9a-f]{64}$/);}
 return rows;
}
function validateSeedSql(sql,onLiteral=()=>{}){
 const tables=spec().tables;let i=0,sourceOnlyRows=0;
 for(const t of tables){const prefix='INSERT INTO public.'+ident(t.table)+' ('+t.columns.map(ident).join(',')+') VALUES (';
  for(let row=0;row<Number(t.expectedRows);row++){assert(sql.startsWith(prefix,i),'static graph SQL table/order');i+=prefix.length;let sourceOnly=false;
   for(let col=0;col<t.columns.length;col++){const c=t.columns[col];let isNull=false;const start=i;
    if(sql.startsWith('NULL',i)){i+=4;isNull=true;}
    else if(t.optionalGeneratedTimestamps.includes(c)&&sql.startsWith('pg_catalog.now()',i))i+='pg_catalog.now()'.length;
    else {
     assert(!t.optionalGeneratedTimestamps.includes(c),'unexpected fixed optional timestamp');
     const escaped=sql.startsWith("E'",i);if(escaped)i++;
     assert.equal(sql[i++],"'");let closed=false;
     while(i<sql.length){const ch=sql[i++];if(escaped&&ch==='\\'){assert(i<sql.length);i++;continue;}if(ch==="'"){if(sql[i]==="'"){i++;continue;}closed=true;break;}}
     assert(closed);
    }
    if(t.mustBeNull.includes(c))assert(isNull);
    const value=sql.slice(start,i);
    if(t.table==='direct_catalog_services'&&c==='slug'&&value==="'professional-email-setup'")sourceOnly=true;
    if(sourceOnly&&c==='description_i18n'){assert.equal(value,"'{}'");sourceOnlyRows++;}
    onLiteral(t.table,c,value);
    const sep=col+1===t.columns.length?');\n':',';assert(sql.startsWith(sep,i),'static graph SQL delimiter');i+=sep.length;
   }
  }
 }
 assert.equal(i,sql.length,'unexpected graph SQL tail');assert.equal(sourceOnlyRows,1,'source-only description placeholder count');
}
function verifyExport(dir,referenceEvidence){
 const receiptRaw=fs.readFileSync(referenceEvidence),ref=JSON.parse(receiptRaw);
 assert.equal(ref.historicalApplied,1640);assert.equal(ref.historicalChecksumVerified,1640);
 assert.equal(ref.schemaSha256,'d313ed7c67225e90fd7f2e0289c7d85a9a4844e853dc3146120c13f570f35005');
 assert.equal(ref.catalogAclSha256,'92193d3f7a8dd5125e81560c719aaecad705eb65f5330bbc799f8b19263edd91');assert.equal(ref.baselineActivationAuthorized,false);
 assert.deepEqual(fs.readdirSync(dir).sort(),['graph-catalog.sql','projection.json']);
 const sql=fs.readFileSync(path.join(dir,'graph-catalog.sql'),'utf8');validateSeedSql(sql);
 const blocked=new Map();
 const patterns={credential:/(?:sk_live_[A-Za-z0-9]+|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|https?:\/\/[^\s/:]+:[^\s/@]+@)/i,contact:/[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/i};
 validateSeedSql(sql,(table,column,literal)=>{for(const [kind,pattern] of Object.entries(patterns))if(pattern.test(literal)){const key=table+'.'+column+':'+kind;blocked.set(key,(blocked.get(key)||0)+1);}});
 if(blocked.size)console.error(JSON.stringify({blockedStaticGraphColumnCounts:Object.fromEntries(blocked)}));
 assert.equal(blocked.size,0,'credential/contact-shaped content blocked');assert(!/^\\/m.test(sql));
 const p=projection(fs.readFileSync(path.join(dir,'projection.json')));
 const r={kind:'approved-static-synthetic-catalog-graph-export',tableCount:10,rowCount:1330,sourceCommit:spec().sourceCommit,specSha256:SPEC,referenceEvidenceSha256:hash(receiptRaw),sqlSha256:hash(sql),projectionSha256:hash(JSON.stringify(p)),sourceOnlyDescriptionFields:1,sourceOnlyFiveLocaleMatchesVerified:true,sourceOnlyDerivationRequired:true,baselineActivationAuthorized:false,seedReviewComplete:false};
 fs.writeFileSync(path.join(dir,'graph-catalog-export-evidence.json'),JSON.stringify(r)+'\n',{flag:'wx',mode:0o600});return r;
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);
 if(mode==='--export-sql'&&!args.length)process.stdout.write(exportSql());
 else if(mode==='--reference-projection-sql'&&!args.length)process.stdout.write(projectionSql(false));
 else if(mode==='--candidate-projection-sql'&&!args.length)process.stdout.write(projectionSql(true));
 else if(mode==='--emit-source-description-supplement'&&!args.length)process.stdout.write(sourceDescriptionSupplement());
 else if(mode==='--verify-export'&&args.length===2)console.log(JSON.stringify(verifyExport(...args)));
 else throw Error('explicit static graph command required');
}
module.exports={spec,exportSql,projectionSql,projection,validateSeedSql,verifyExport,sourceOnlyDescription,sourceDescriptionSupplement};
