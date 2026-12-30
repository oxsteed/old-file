'use strict';
// Approved static, nonpersonal synthetic catalog allowlist. No DB client,
// arbitrary SQL/table export, production data, or credentials.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../docs/migration-consolidation/candidate-1640/seed');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const SPEC_SHA='857d5ccaed30abc0ecc72196f09df633d7d95eb4426fbe8be981cdbdd3fc70e0';
const ident=x=>{assert.match(x,/^[a-z_][a-z_0-9]*$/);return '"'+x+'"';};
const lit=x=>"'"+String(x).replaceAll("'","''")+"'";
function spec(){
 const raw=fs.readFileSync(path.join(root,'static-catalog-stage-three-spec.json'));
 assert.equal(hash(raw),SPEC_SHA);
 const m=JSON.parse(raw);assert.equal(m.activationAuthorized,false);assert.equal(m.sourceCommit,'2c44de09ce9ed4d49badb0d20fd84199bde87da7');
 assert.equal(m.tables.length,24);assert.equal(m.tables.reduce((a,t)=>a+Number(t.expectedRows),0),3116);
 for(const t of m.tables){
  ident(t.table);assert(t.columns.length&&t.orderBy.length&&t.sourceMigrations.length);
  const all=[...t.columns,...t.generatedTimestamps];assert.equal(new Set(all).size,all.length);all.forEach(ident);
  for(const x of [...t.orderBy,...t.mustBeNull])assert(t.columns.includes(x));
  for(const f of t.sourceMigrations)assert.match(f,/^\d[^/\\]*\.sql$/);
 }
 return m;
}
function exportSql(){
 const tables=spec().tables;
 const parts=['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;',"SET LOCAL search_path=pg_catalog;","SET LOCAL statement_timeout='60s';"];
 for(const t of tables){
  const table='public.'+ident(t.table),cols=t.columns.map(ident),all=[...t.columns,...t.generatedTimestamps].sort();
  const order=t.orderBy.map(ident),nulls=t.mustBeNull.map(c=>ident(c)+' IS NOT NULL');
  const predicate=nulls.length?' OR EXISTS(SELECT 1 FROM '+table+' WHERE '+nulls.join(' OR ')+')':'';
  // Entire declared column set and exact source-derived row cardinality.
  // Fail before any values from an unexpected table shape or actor appear.
  parts.push(`DO $$ BEGIN IF
 (SELECT array_agg(attname::text ORDER BY attname COLLATE "C") FROM pg_attribute WHERE attrelid=${lit(table)}::regclass AND attnum>0 AND NOT attisdropped)
 IS DISTINCT FROM ARRAY[${all.map(lit).join(',')}]::text[]
 OR (SELECT count(*) FROM ${table})<>${t.expectedRows}
 OR (SELECT count(DISTINCT ${order.length===1?order[0]:'('+order.join(',')+')'}) FROM ${table})<>${t.expectedRows}
 ${predicate} THEN RAISE EXCEPTION 'static catalog allowlist preflight refused: ${t.table}'; END IF; END $$;`);
  const fmt=`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(()=>'%L').join(',')});`;
  parts.push(`SELECT format(${lit(fmt)},${cols.map(c=>c+'::text').join(',')}) FROM ${table} ORDER BY ${order.join(',')};`);
 }
 return parts.concat('COMMIT;').join('\n')+'\n';
}
function projectionSql(){
 const tables=spec().tables;
 const rows=tables.map(t=>{
  const table='public.'+ident(t.table);
  const body='to_jsonb(t)'+t.generatedTimestamps.map(c=>'-'+lit(c)).join('');
  const conditions=t.generatedTimestamps.map(c=>`(${ident(c)} IS NOT NULL AND ${ident(c)} >= :'fixture_start'::timestamptz AND ${ident(c)} <= :'fixture_end'::timestamptz)`);
  return `SELECT ${lit(t.table)},${body},(${conditions.length?conditions.join(' AND '):'TRUE'}) FROM ${table} t`;
 });
 return `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path=pg_catalog;
SET LOCAL statement_timeout='60s';
WITH source_rows(table_name,body,valid) AS (
${rows.join('\nUNION ALL\n')}
), evidence AS (
 SELECT table_name,count(*)::text AS rows,
 encode(sha256(convert_to(string_agg(body::text,E'\\n' ORDER BY body::text COLLATE "C"),'UTF8')),'hex') AS sha256,
 bool_and(valid) AS generatedTimestampInLocalReplay FROM source_rows GROUP BY table_name
)
SELECT coalesce(jsonb_agg(jsonb_build_object('table',table_name,'rows',rows,'sha256',sha256,'generatedTimestampInLocalReplay',generatedTimestampInLocalReplay) ORDER BY table_name),'[]'::jsonb) FROM evidence;
COMMIT;\n`;
}
function ownershipSql(){
 const names=spec().tables.map(t=>lit(t.table)).join(',');
 return `SELECT jsonb_build_object('schema',ns.nspname,'sequence',seq.relname,'table',tab.relname,'column',a.attname)
 FROM pg_class seq JOIN pg_namespace ns ON ns.oid=seq.relnamespace
 JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=seq.oid AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i')
 JOIN pg_class tab ON tab.oid=d.refobjid JOIN pg_namespace nt ON nt.oid=tab.relnamespace
 JOIN pg_attribute a ON a.attrelid=tab.oid AND a.attnum=d.refobjsubid
 WHERE seq.relkind='S' AND nt.nspname='public' AND tab.relname IN (${names})
 ORDER BY ns.nspname,seq.relname;\n`;
}
function validateProjection(bytes){
 const rows=JSON.parse(bytes);const expected=spec().tables.slice().sort((a,b)=>a.table<b.table?-1:a.table>b.table?1:0);
 assert.equal(rows.length,expected.length);
 for(let i=0;i<expected.length;i++){
  const t=expected[i],r=rows[i];assert.equal(r.table,t.table);assert.equal(r.rows,t.expectedRows);
  assert.equal(r.generatedTimestampInLocalReplay,true,'static timestamp bound unresolved: '+t.table);assert.match(r.sha256,/^[0-9a-f]{64}$/);
 }
 return rows;
}
function sequenceSql(ownership,states){
 const tables=new Map(spec().tables.map(t=>[t.table,t]));
 const state=new Map(states.toString('utf8').split('\n').filter(Boolean).map(JSON.parse).map(r=>[r.schema+'\0'+r.sequence,r]));
 const owners=ownership.toString('utf8').split('\n').filter(Boolean).map(JSON.parse),seen=new Set();
 const output=[];
 for(const o of owners){
  assert.equal(o.schema,'public');ident(o.sequence);ident(o.table);ident(o.column);
  assert(tables.get(o.table)?.columns.includes(o.column));
  const key=o.schema+'\0'+o.sequence,r=state.get(key);assert(r&&!seen.has(key));seen.add(key);
  assert.match(r.lastValue,/^-?[0-9]+$/);assert.equal(typeof r.isCalled,'boolean');
  output.push(`SELECT pg_catalog.setval(${lit(o.schema+'.'+o.sequence)}::regclass,${r.lastValue},${r.isCalled});`);
 }
 return output.join('\n')+'\n';
}
// Independent lexer for the narrow generated INSERT-only grammar.
// No function, expression, identifier, raw token or statement outside
// exact static column lists and quoted literals/NULL is allowed.
function validateSeedSql(sql){
 const tables=spec().tables;let i=0;
 for(const t of tables){
  const prefix='INSERT INTO public.'+ident(t.table)+' ('+t.columns.map(ident).join(',')+') VALUES (';
  for(let row=0;row<Number(t.expectedRows);row++){
   assert(sql.startsWith(prefix,i),'static SQL statement/table order');i+=prefix.length;
   for(let col=0;col<t.columns.length;col++){
    let isNull=false;
    if(sql.startsWith('NULL',i)){i+=4;isNull=true;}
    else{
     const escaped=sql.startsWith("E'",i);if(escaped)i++;
     assert.equal(sql[i++],"'","static SQL literal expected");let closed=false;
     while(i<sql.length){const c=sql[i++];if(escaped&&c==='\\'){assert(i<sql.length);i++;continue;}if(c==="'"){if(sql[i]==="'"){i++;continue;}closed=true;break;}}
     assert(closed,'unterminated static literal');
    }
    if(t.mustBeNull.includes(t.columns[col]))assert(isNull,'non-null actor/review field');
    const sep=col+1===t.columns.length?');\n':',';
    assert(sql.startsWith(sep,i),'static SQL literal delimiter');i+=sep.length;
   }
  }
 }
 assert.equal(i,sql.length,'unexpected static SQL tail');
}
function verifyExport(dir,sequenceFile,referenceEvidence){
 const refBytes=fs.readFileSync(referenceEvidence),ref=JSON.parse(refBytes);
 assert.equal(ref.historicalApplied,1640);assert.equal(ref.historicalChecksumVerified,1640);assert.equal(ref.baselineActivationAuthorized,false);
 assert.equal(ref.schemaSha256,"d313ed7c67225e90fd7f2e0289c7d85a9a4844e853dc3146120c13f570f35005");
 assert.equal(ref.catalogAclSha256,"92193d3f7a8dd5125e81560c719aaecad705eb65f5330bbc799f8b19263edd91");
 const names=['owned-sequences.ndjson','projection.json','static-catalog.sql'];
 assert.deepEqual(fs.readdirSync(dir).sort(),names);
 for(const n of names){const st=fs.lstatSync(path.join(dir,n));assert(st.isFile()&&!st.isSymbolicLink()&&(st.mode&0o077)===0);}
 const sql=fs.readFileSync(path.join(dir,'static-catalog.sql'),'utf8');
 const projection=validateProjection(fs.readFileSync(path.join(dir,'projection.json')));
 const seq=sequenceSql(fs.readFileSync(path.join(dir,'owned-sequences.ndjson')),fs.readFileSync(sequenceFile));
 // Deny raw credential/PII-like content, shell/meta commands, and all
 // unreviewed table names. SQL generated only by format(%L) from the exact
 // column and row-count guarded source fixture.
 assert(!/(?:sk_live_[A-Za-z0-9]+|AKIA[A-Z0-9]{16}|-----BEGIN [A-Z ]*PRIVATE KEY|https?:\/\/[^\s/:]+:[^\s/@]+@|[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/i.test(sql),'credential/contact-shaped content blocked');
 assert(!/^\\/m.test(sql),'psql meta-command-shaped text blocked');
 validateSeedSql(sql);
 const counts={};for(const m of sql.matchAll(/^INSERT INTO public\."([a-z_][a-z_0-9]*)" \(([^)]*)\) VALUES \(/gm)){const t=spec().tables.find(t=>t.table===m[1]);assert(t&&m[2]===t.columns.map(ident).join(','));counts[m[1]]=(counts[m[1]]||0)+1;}
 assert.deepEqual(Object.keys(counts).sort(),spec().tables.map(t=>t.table).sort());
 for(const t of spec().tables)assert.equal(counts[t.table],Number(t.expectedRows),t.table+' export row count');
 fs.writeFileSync(path.join(dir,'owned-sequence-state.sql'),seq,{flag:'wx',mode:0o600});
 const receipt={kind:'approved-static-synthetic-catalog-export',sourceCommit:spec().sourceCommit,tableCount:24,rowCount:3116,
  specSha256:SPEC_SHA,referenceEvidenceSha256:hash(refBytes),sqlSha256:hash(sql),projectionSha256:hash(JSON.stringify(projection)),ownedSequenceStateSha256:hash(seq),ownedSequenceCount:seq.trim().split('\n').filter(Boolean).length,
  seedReviewComplete:false,baselineActivationAuthorized:false};
 fs.writeFileSync(path.join(dir,'static-catalog-export-evidence.json'),JSON.stringify(receipt)+'\n',{flag:'wx',mode:0o600});return receipt;
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);
 if(mode==='--export-sql'&&!args.length)process.stdout.write(exportSql());else if(mode==='--projection-sql'&&!args.length)process.stdout.write(projectionSql());
 else if(mode==='--ownership-sql'&&!args.length)process.stdout.write(ownershipSql());
 else if(mode==='--verify-export'&&args.length===3)console.log(JSON.stringify(verifyExport(...args)));
 else throw Error('explicit static catalog export command required');
}
module.exports={spec,exportSql,projectionSql,ownershipSql,validateProjection,sequenceSql,verifyExport,validateSeedSql};
