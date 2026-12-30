'use strict';
const cp=require('node:child_process'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const SOURCE='2c44de09ce9ed4d49badb0d20fd84199bde87da7';
const hashes={
 "149_support_employers.sql": "6c0771e4cddbff71a487fdb4889aa66ffbd58e8c37723eb19870e9ae2d1392dc",
 "375_direct_portal.sql": "4be2e19bdaec8882a2c9f8a5156fcb793acad5f7f27c3422bec7ebb4e7da2e76",
 "377_direct_service_areas.sql": "1a242848bd171c79c88f3bf95a2e640752087697c4a9af9dc880a3db08bd911a",
 "072_schema_divergence_reconciliation.sql": "a2f2380e48b20d68308adb5a091de41b2f37db1f8e1ed4705a402447fd1f0165",
 "99983_admin_ops_audit.sql": "19f69887bd38ab04ca5905890de481c8ac036618974e4add451947579174be12",
 "20261103091406_q9_provider_runbooks.sql": "98e193704166d28ae46b60fbbecec1b1aaa45a90d492cfb238d01548c07dffd7",
 "170_cancellation_transparency_stats.sql": "cf7ccf50de473c50f1a50648bddd222201fc9a43cd800aa906e649a517477800"
};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
// Source-defined reference metadata only, no raw audit row copying, provider
// interaction, claim of historical execution, or live operation.
function source(file){const raw=cp.execFileSync('git',['show',SOURCE+':server/migrations/'+file],{maxBuffer:8*1024*1024});assert.equal(hash(raw),hashes[file]);return raw.toString('utf8');}
// Mask quoted strings, dollar bodies and comments; an apparent semicolon
// or ON CONFLICT inside a runbook's stored prose is not executable syntax.
function maskSql(text){
 let i=0,out='';
 while(i<text.length){
  if(text.startsWith('--',i)){const end=text.indexOf('\n',i);const j=end===-1?text.length:end;out+=' '.repeat(j-i);i=j;continue;}
  if(text.startsWith('/*',i)){let level=1,j=i+2;while(j<text.length&&level){if(text.startsWith('/*',j)){level++;j+=2;}else if(text.startsWith('*/',j)){level--;j+=2;}else j++;}assert.equal(level,0);out+=' '.repeat(j-i);i=j;continue;}
  const dollar=text.slice(i).match(/^\$(?:[A-Za-z_][A-Za-z_0-9]*)?\$/);
  if(dollar){const tag=dollar[0],end=text.indexOf(tag,i+tag.length);assert(end>=0);const j=end+tag.length;out+=' '.repeat(j-i);i=j;continue;}
  if(text[i]==="'"||text[i]==='"'){const q=text[i];const escaped=q==="'"&&i>0&&/[eE]/.test(text[i-1]);let j=i+1,closed=false;
   while(j<text.length){const c=text[j++];if(escaped&&c==='\\'){j++;continue;}if(c===q){if(text[j]===q){j++;continue;}closed=true;break;}}
   assert(closed);out+=' '.repeat(j-i);i=j;continue;}
  out+=text[i++];
 }
 return out;
}
function insert(file,table){
 const text=source(file),m=new RegExp('^INSERT INTO '+table+'\\b','m').exec(text);assert(m);
 const rest=text.slice(m.index),masked=maskSql(rest);const end=masked.indexOf(';');assert(end>=0);
 let statement=rest.slice(0,end+1),shallow=masked.slice(0,end+1);
 const conflict=[...shallow.matchAll(/\bON CONFLICT\b/gi)];assert(conflict.length<=1);
 if(conflict.length)statement=statement.slice(0,conflict[0].index).trimEnd()+'\n;';
 statement=statement.replace(new RegExp('^INSERT INTO '+table+'\\b'),'INSERT INTO public.'+table);
 return statement;
}
function preSql(){
 const parts=[
 insert('149_support_employers.sql','support_employers'),
 insert('375_direct_portal.sql','direct_service_profiles'),
 insert('377_direct_service_areas.sql','direct_service_areas'),
 insert('072_schema_divergence_reconciliation.sql','schema_audit'),
 insert('20261103091406_q9_provider_runbooks.sql','ops_runbooks'),
 insert('20261103091406_q9_provider_runbooks.sql','ops_runbook_versions')
 ];
 source('99983_admin_ops_audit.sql');
 return "SET search_path=public,pg_catalog;\n"+parts.join('\n')+"\nSET search_path='';\n";
}
function postSql(){
 // Actual fresh MV refresh occurs first via exact final-state unit. This
 // source-defined initial schedule/config row is not an old operation log.
 return "SET search_path=public,pg_catalog;\n"+insert('170_cancellation_transparency_stats.sql','mv_refresh_log')+"\nSET search_path='';\n";
}
if(require.main===module){const [mode,...args]=process.argv.slice(2);assert.equal(args.length,0);if(mode==='--verify'){preSql();postSql();console.log(JSON.stringify({sourceReferenceTables:7,baselineActivationAuthorized:false}));}else if(mode==='--emit-pre')process.stdout.write(preSql());else if(mode==='--emit-post')process.stdout.write(postSql());else throw Error('explicit source-reference fixture command required');}
module.exports={preSql,postSql,maskSql};
