'use strict';
// Same candidate source, immutable pre-optimization build recipe plus
// byte-pinned manifest-copy and same-runtime compatibility. No deploy/publish.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),cp=require('node:child_process'),assert=require('node:assert/strict');
const RECIPE='71bf50bb65499fbc973728596ff32303d1b32224';
const ORIGINAL='011d6b88e403edf721cc61ab987cf5bb5214ad1b9abd8c341edbfd12c32d1e74';
const IGNORE='c88ccbbeddc446aa0202c1a7867df6850244967b58576fe852e13278f2418ece';
const PATCHED='d8892833e5c04fda125976cf25041e35a8c1a57485607a4197b39ebbcefe170e';
const OLD_RUNTIME='22.23.4-alpine',NEW_RUNTIME='24.24.0-alpine';
const PATCHED_NEW_RUNTIME='d5098ff5f51859c1f5ba543cf2068c0ac9575e9734d561ee10751245fd98975f';
const ANCHOR='COPY server/ .\n';
const COPY='COPY docs/migration-consolidation/historical-migration-inventory-1640.json /app/docs/migration-consolidation/historical-migration-inventory-1640.json\n';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function candidateRuntime(dockerfile) {
 const stages=[...dockerfile.toString('utf8').matchAll(/^FROM node:([^ ]+) AS (release-meta|client-build|runtime-base)$/gm)];
 assert.equal(stages.length,3);
 assert.deepEqual(stages.map(x=>x[2]).sort(),['client-build','release-meta','runtime-base']);
 assert.equal(new Set(stages.map(x=>x[1])).size,1);
 const version=stages[0][1];assert.ok([OLD_RUNTIME,NEW_RUNTIME].includes(version),'unreviewed candidate runtime');
 return version;
}
function derive(dockerfile,ignore,version=OLD_RUNTIME){
 assert.equal(hash(dockerfile),ORIGINAL);assert.equal(hash(ignore),IGNORE);
 const text=dockerfile.toString('utf8');assert.equal(text.split(ANCHOR).length,2);
 const patched=Buffer.from(text.replace(ANCHOR,ANCHOR+COPY));
 assert.equal(hash(patched),PATCHED);
 assert.ok([OLD_RUNTIME,NEW_RUNTIME].includes(version),'unreviewed control runtime');
 if(version===OLD_RUNTIME)return patched;
 // Exactly three historical FROM lines, same candidate runtime, no changes
 // to installation/copy/chown/entrypoint steps or the pinned source recipe.
 const old='FROM node:'+OLD_RUNTIME;
 const textPatched=patched.toString('utf8');
 assert.equal(textPatched.split(old).length,4);
 const aligned=Buffer.from(textPatched.replaceAll(old,'FROM node:'+version));
 assert.equal(hash(aligned),PATCHED_NEW_RUNTIME);return aligned;
}
function prepare(control,sourceSha){
 assert.match(sourceSha,/^[a-f0-9]{40}$/);
 const runner=fs.realpathSync(process.env.RUNNER_TEMP);assert.equal(path.dirname(control),runner);assert.equal(path.basename(control),'ox-footprint-base');
 assert.equal(fs.realpathSync(control),control);
 const git=args=>cp.execFileSync('git',['-C',control,...args],{maxBuffer:2*1024*1024});
 assert.equal(git(['rev-parse','HEAD']).toString().trim(),sourceSha);assert.equal(git(['status','--porcelain']).toString().trim(),'');
 const dockerfile=git(['show',RECIPE+':Dockerfile']),ignore=git(['show',RECIPE+':.dockerignore']);
 const version=candidateRuntime(git(['show',sourceSha+':Dockerfile'])),patched=derive(dockerfile,ignore,version);
 fs.writeFileSync(path.join(control,'Dockerfile'),patched);fs.writeFileSync(path.join(control,'.dockerignore'),ignore);
 assert.equal(git(['rev-parse','HEAD']).toString().trim(),sourceSha);
 assert.equal(git(['diff','--name-only','--','.',':!Dockerfile',':!.dockerignore']).toString().trim(),'');
 return {kind:'synthetic-pinned-preoptimization-recipe-control-with-manifest-compatibility',sourceSha,recipeBaseSha:RECIPE,originalDockerfileSha256:ORIGINAL,dockerfileSha256:hash(patched),dockerignoreSha256:IGNORE,candidateRuntime:version,controlRuntime:version,onlyCompatibilityPatch:version===OLD_RUNTIME?'exact migration inventory COPY':'exact migration inventory COPY and three pinned Node runtime FROM replacements',deployable:false};
}
if(require.main===module){const [control,sha,...rest]=process.argv.slice(2);assert.equal(rest.length,0);console.log(JSON.stringify(prepare(control,sha)));}
module.exports={RECIPE,ORIGINAL,IGNORE,PATCHED,PATCHED_NEW_RUNTIME,OLD_RUNTIME,NEW_RUNTIME,ANCHOR,COPY,derive,candidateRuntime};
