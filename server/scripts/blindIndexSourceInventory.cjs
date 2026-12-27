'use strict';
// Source-only lexical review tripwire; cannot certify runtime reachability,
// generated SQL, dynamic module references, deployed code or row provenance.
const fs=require('node:fs'),path=require('node:path');
const modules=new Set(['blindIndex','blindIndexGeneration','blindIndexGenerationActivation','blindIndexRotationReadiness','contactFields','userContactRead',
  'userContactSuccessor','userContactRestoration','pendingRegistrationSuccessor','bookingUpdateEmailSuccessor',
  'businessEin','businessEinCoverage','businessEinSuccessor','phase2IdentityFields','vehiclePlateCoverage','vehiclePlateSuccessor',
  'backgroundCheckIdentity','backgroundCheckBackfill','backgroundCandidateSuccessor','supportAiDraftBodyEncryption']);
const keys=/\bOXSTEED_BLIND_INDEX_(?:NEXT_KEY|NEXT_GENERATION_ID|KEY)\b/g;
const relevantCalls=/\b(?:userContactColumns|finishUserContactSuccessorWrite|encryptBookingUpdateEmail|bookingUpdateEmailBlindIndex|userEmailBlindIndex|encryptEin|encryptPlate|insertBackgroundCheck|completeBackgroundCheck|messageWordBlindIndexes|blindIndex|indexPair)\s*\(/g;
const blindColumns=/\b(?:email_blind_index|phone_blind_index|ein_blind_index|plate_blind_index|checkr_candidate_id_blind_index|delivered_to_email_blind_index|source_content_blind_index|source_content_index_generation|source_content_index_probe)\b/g;
const ignored=new Set(['node_modules','__tests__','migrations','coverage','.git','fixtures','__fixtures__']);
function scan(root){
  const entries={};
  function walk(dir){
    for(const item of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
      const full=path.join(dir,item.name);
      if(item.isDirectory()){if(!ignored.has(item.name))walk(full);continue;}
      if(!item.isFile()||!/[.](?:js|cjs|mjs|ts|tsx|jsx)$/.test(item.name))continue;
      const file=path.relative(root,full);
      if(file==='security/blindIndexRotationReadiness.js'||file==='scripts/blindIndexSourceInventory.cjs')continue;
      const source=fs.readFileSync(full,'utf8');
      const imports=[...new Set([...source.matchAll(/(?:require\s*\(\s*|from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)]
        .map(m=>path.basename(m[1]).replace(/\.(?:js|cjs|mjs|ts)$/,'')).filter(m=>modules.has(m)))].sort();
      const env=[...new Set(source.match(keys)||[])].sort();
      const calls={};
      for(const match of source.matchAll(relevantCalls)){
        const name=match[0].split('(')[0].trim();calls[name]=(calls[name]||0)+1;
      }
      const columns=[...new Set(source.match(blindColumns)||[])].sort();
      if(imports.length||env.length||Object.keys(calls).length||columns.length)entries[file]={imports,env,calls,columns};
    }
  }
  walk(root);return Object.fromEntries(Object.entries(entries).sort(([a],[b])=>a.localeCompare(b)));
}
if(require.main===module){
  const root=path.resolve(__dirname,'..');
  process.stdout.write(JSON.stringify({version:1,files:scan(root)},null,2)+'\n');
}
module.exports={scan};
