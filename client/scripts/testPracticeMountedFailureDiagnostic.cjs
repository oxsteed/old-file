'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {describeMountedFailure}=require('./practiceMountedFailureDiagnostic.cjs');
test('fixed safe launch diagnostic distinguishes actually reported namespace/sandbox errors without printing raw details',()=>{
  const error={name:'Error',message:'browserType.launch: Target page, context or browser has been closed\nNo usable sandbox! If you are running on Ubuntu, see https://private.secret.invalid/key.\nFailed to move to new namespace: Operation not permitted\napp_secret=fixture-SECRET',stack:'at main (/private/checkout/client/scripts/practiceMountedAcceptance.fixture.cjs:89:10)\nat /private/secret/provider.js:1:1'};
  const result=describeMountedFailure('sandboxed-chromium-launch',error);
  assert.deepEqual(result,{fixture:'mounted-browser-diagnostic',stage:'sandboxed-chromium-launch',error:'Error',signals:['no-usable-sandbox','namespace-operation-not-permitted','browser-closed'],fixtureLines:[89]});
  assert.doesNotMatch(JSON.stringify(result),/SECRET|private|https|provider\.js/);
});
test('unknown code, stage and exception contents are never printed',()=>{
  assert.deepEqual(describeMountedFailure('SECRET',{name:'SECRET',code:'SECRET',message:'SECRET',stack:'SECRET'}),{
    fixture:'mounted-browser-diagnostic',stage:'unknown',error:'unclassified',signals:[],fixtureLines:[]});
  assert.equal(describeMountedFailure('local-handoff-listener',{code:'EADDRINUSE'}).error,'EADDRINUSE');
});
