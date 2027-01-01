'use strict';
// Test-only exact authored source variants. No disk source mutation, DB,
// provider, secret input, or runtime/environment activation seam.
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict');
const filename=path.resolve(__dirname,'../security/careerScreenerAnswers.js');
const gates=['COMPATIBLE_READ_ACTIVE','WRITE_ACTIVE','STRICT_READ_ACTIVE','BACKFILL_ACTIVE','SCOPED_CUTOVER_APPROVED'];
function sourceVariant(selected={}){
 if(process.env.NODE_ENV!=='test')throw Error('Synthetic screener fixture only');
 assert(Object.keys(selected).every(k=>gates.includes(k)&&typeof selected[k]==='boolean'));
 let source=fs.readFileSync(filename,'utf8');
 for(const gate of gates){const literal=gate+' = false';assert.equal(source.split(literal).length,2);if(selected[gate])source=source.replace(literal,gate+' = true');}
 const fixture=new Module(filename,module);fixture.filename=filename;fixture.paths=Module._nodeModulePaths(path.dirname(filename));fixture._compile(source,filename);return fixture.exports;
}
module.exports={sourceVariant};
