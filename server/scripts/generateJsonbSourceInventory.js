#!/usr/bin/env node
'use strict';
/**
 * Static, conservative JSONB source inventory. Repository source only.
 * This is a triage queue, not a proof of data flow, a payload sample, or a
 * production census. A file mention does not authorize encryption; dynamic
 * SQL and DTOs need separate manual review and actual synthetic tests.
 */
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const EXCLUDED=new Set(['node_modules','__tests__','tests','test','fixtures','migrations','migrations-clickhouse','coverage','dist','build','.git']);
const SCRIPT='scripts/generateJsonbSourceInventory.js';
function walk(root,relative=''){
 const abs=path.join(root,relative),out=[];
 for(const entry of fs.readdirSync(abs,{withFileTypes:true})){
  if(entry.isSymbolicLink()||EXCLUDED.has(entry.name))continue;
  const rel=path.join(relative,entry.name);
  if(entry.isDirectory())out.push(...walk(root,rel));
  else if(entry.isFile()&&/\.(?:js|cjs|mjs|ts|tsx)$/.test(entry.name)&&!/(?:^|\.)test\./.test(entry.name)&&rel!==SCRIPT)out.push(rel.split(path.sep).join('/'));
 }
 return out.sort();
}
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function inventory(registry,root){
 const jsonb=[];
 for(const [table,columns] of Object.entries(registry.tables)){
  for(const [column,tuple]of Object.entries(columns)){
   if(tuple[3]?.jsonb===true)jsonb.push({table,column,classification:tuple[0],protection:tuple[1],keyPathStatus:tuple[3].keyPathStatus||'unclassified-pending-jsonb-phase'});
  }
 }
 const tableNames=[...new Set(jsonb.map(x=>x.table))];
 const tables=tableNames.map(name=>{
  const [schema,table]=name.split('.');
  if(!/^[a-z_][a-z0-9_]*$/.test(schema)||!/^[a-z_][a-z0-9_]*$/.test(table))throw Error('Invalid registry identifier');
  const target=`(?:(?:"?${escape(schema)}"?)\\s*\\.\\s*)?"?${escape(table)}"?(?![A-Za-z0-9_])`;
  return {name,mention:table.toLowerCase(),write:new RegExp(`\\b(?:INSERT\\s+INTO|UPDATE|MERGE\\s+INTO|DELETE\\s+FROM)\\s+${target}`,'i'),
   read:new RegExp(`\\b(?:FROM|JOIN)\\s+${target}`,'i'),fields:jsonb.filter(x=>x.table===name).map(x=>({...x,field:x.column.toLowerCase(),literal:[],write:[],read:[],tableOnly:[]}))};
 });
 const files=walk(root);
 for(const file of files){
  const source=fs.readFileSync(path.join(root,file),'utf8');
  const tokens=new Set((source.match(/[A-Za-z0-9_]+/g)||[]).map(v=>v.toLowerCase()));
  for(const t of tables){
   if(!tokens.has(t.mention))continue;
   const w=t.write.test(source),r=t.read.test(source);
   for(const f of t.fields){
    if(tokens.has(f.field)){
     f.literal.push(file);if(w)f.write.push(file);if(r)f.read.push(file);
    }else if(w||r)f.tableOnly.push(file);
   }
  }
 }
 const fields=tables.flatMap(t=>t.fields.map(({field,literal,write,read,tableOnly,...data})=>({
  ...data,literalMentionFiles:literal,possibleSqlWriteFiles:write,possibleSqlReadFiles:read,tableOnlySqlReviewFiles:tableOnly,
  disposition:literal.length||tableOnly.length?'source-review-required':'no-static-candidate-not-proof-of-absence'
 }))).sort((a,b)=>a.table.localeCompare(b.table)||a.column.localeCompare(b.column));
 const byStatus={};for(const row of fields)byStatus[row.keyPathStatus]=(byStatus[row.keyPathStatus]||0)+1;
 return {scope:'Static server source only; no production data. Table and column co-occurrence is deliberately conservative, not proven SQL read/write. Table-only SQL can include wildcard or dynamic operations; lack of a static candidate never proves absence.',sourceFiles:files.length,fields:fields.length,byKeyPathStatus:byStatus,entries:fields};
}
if(require.main===module){
 const root=path.resolve(__dirname,'..');
 const report=inventory(require('../security/dataClassificationRegistry.json'),root);
 const ref=execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim();
 const output={generatedFromCommit:ref,...report};
 if(process.argv[2])fs.writeFileSync(path.resolve(process.argv[2]),JSON.stringify(output,null,2)+'\n');
 else process.stdout.write(JSON.stringify(output,null,2)+'\n');
}
module.exports={inventory};
