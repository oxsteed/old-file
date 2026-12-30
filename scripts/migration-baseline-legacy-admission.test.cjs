'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const a=require('../server/services/migrationLegacyAdmission');
test('actual legacy writer gate accepts only explicit absent journal, rejects ambiguity',async()=>{
 for(const rows of [[],[{baseline_journal_present:true}],[{}],[{baseline_journal_present:null}],[{baseline_journal_present:false},{baseline_journal_present:false}]]){
  await assert.rejects(a.assertLegacyDatabaseTarget({query:async sql=>{assert.equal(sql,a.LEGACY_TARGET_QUERY);return{rows};}}),{code:'LEGACY_BASELINE_TARGET_REFUSED'});
 }
 await a.assertLegacyDatabaseTarget({query:async()=>({rows:[{baseline_journal_present:false}]})});
});
