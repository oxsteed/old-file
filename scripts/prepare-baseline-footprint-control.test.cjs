'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),cp=require('node:child_process'),crypto=require('node:crypto');
const c=require('./prepare-baseline-footprint-control.cjs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
test('immutable preoptimization recipe permits only exact manifest copy compatibility',()=>{
 const d=cp.execFileSync('git',['show',c.RECIPE+':Dockerfile']),i=cp.execFileSync('git',['show',c.RECIPE+':.dockerignore']);
 const p=c.derive(d,i);assert.equal(hash(p),c.PATCHED);
 assert.equal(p.toString().replace(c.ANCHOR+c.COPY,c.ANCHOR),d.toString());
 assert.throws(()=>c.derive(Buffer.concat([d,Buffer.from('\n')]),i));
 assert.throws(()=>c.derive(d,Buffer.concat([i,Buffer.from('\n')])));
});

test('same-runtime control changes exactly three historical FROM pins and retains all original evidence',()=>{
 const d=cp.execFileSync('git',['show',c.RECIPE+':Dockerfile']),i=cp.execFileSync('git',['show',c.RECIPE+':.dockerignore']);
 const baseline=c.derive(d,i,c.OLD_RUNTIME),aligned=c.derive(d,i,c.NEW_RUNTIME);
 assert.equal(hash(aligned),c.PATCHED_NEW_RUNTIME);
 assert.equal(aligned.toString().replaceAll('FROM node:'+c.NEW_RUNTIME,'FROM node:'+c.OLD_RUNTIME),baseline.toString());
 assert.throws(()=>c.derive(d,i,'25.0.0-alpine'));
 const candidate=Buffer.from(['release-meta','client-build','runtime-base'].map(stage=>'FROM node:'+c.NEW_RUNTIME+' AS '+stage).join('\n'));
 assert.equal(c.candidateRuntime(candidate),c.NEW_RUNTIME);
 assert.throws(()=>c.candidateRuntime(Buffer.from(candidate.toString().replace('FROM node:'+c.NEW_RUNTIME,'FROM node:'+c.OLD_RUNTIME))));
 assert.throws(()=>c.candidateRuntime(Buffer.concat([candidate,Buffer.from('\nFROM node:'+c.NEW_RUNTIME+' AS runtime-base')])));
});
