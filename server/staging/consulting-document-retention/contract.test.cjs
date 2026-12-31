'use strict';
const {test}=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const stage=require('./contract.cjs');
test('source-off regardless of caller claims; refuses before callback processing',()=>{
 a(Object.values(stage.activation).every(v=>v===false));let called=0;
 for(const k of ['reserveSource','commitMetadata','readContent','deleteProviderObject'])a.throws(()=>stage[k]({approved:true,callback:()=>called++}),{code:'consulting_document_stage_unavailable'});
 a.equal(called,0);
});
test('exact legacy gap is still present and therefore stage cannot claim runtime fix',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../../controllers/consultantDeliverableController.js'),'utf8');
 const attach=src.slice(src.indexOf('async function attachDocument('),src.indexOf('async function listDocuments('));
 a(attach.indexOf('await uploadFile(')<attach.indexOf('INSERT INTO consulting_deliverable_documents'));
 a.match(attach,/if \(storageKey\) await deleteFile\(storageKey\)/);
 const download=src.slice(src.indexOf('async function downloadDocument('),src.indexOf('async function submitFeedback('));
 a.match(download,/getSignedDownloadUrl\(row.storage_key, 900\)/);a(!src.includes('consulting-document-retention'));
});
