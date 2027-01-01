'use strict';
// Test-only exact authored source variants. No disk source mutation, DB,
// provider, secret input, or runtime/environment activation seam.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const filename=path.resolve(__dirname,'../security/careerScreenerAnswers.js');
const gates=['COMPATIBLE_READ_ACTIVE','WRITE_ACTIVE','STRICT_READ_ACTIVE','BACKFILL_ACTIVE','SCOPED_CUTOVER_APPROVED'];
function sourceVariant(selected={}){
 if(process.env.NODE_ENV!=='test')throw Error('Synthetic screener fixture only');
 assert(Object.keys(selected).every(k=>gates.includes(k)&&typeof selected[k]==='boolean'));
 let source=fs.readFileSync(filename,'utf8');
 for(const gate of gates){const literal=gate+' = false';assert.equal(source.split(literal).length,2);if(selected[gate])source=source.replace(literal,gate+' = true');}
 // Native Module._compile escapes Jest's VM realm and its process.env.
 // Keep the exact source and dependencies in the caller's own realm so the
 // strict plain-object/array prototype and environment checks remain real.
 const fixture={exports:{}};
 const dependency=name=>{
  switch(name){
   case 'node:util':return require('node:util');
   case 'node:crypto':return require('node:crypto');
   case './jsonbStrictEncryption':return require('../security/jsonbStrictEncryption');
   case '../utils/encryptionKeyring':return require('../utils/encryptionKeyring');
   default:throw Error('Unexpected synthetic screener source dependency');
  }
 };
 new Function('require','module','exports',source)(dependency,fixture,fixture.exports);
 return fixture.exports;
}
module.exports={sourceVariant};
