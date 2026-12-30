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
