'use strict';
// Only a synthetic native provisioner can exercise this path. Real runtime
// role/owner authority and release signature admission remain uninstalled.
const assert=require('node:assert/strict');
const {assertLayout}=require('../server/services/migrationRuntimeLayout');
const {classifyDatabase}=require('../server/services/migrationBaselineRuntimePlan');
const H=/^[a-f0-9]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function need(ok,code){if(!ok)throw Object.assign(Error('Synthetic tail refused: '+code),{code});}
function sqlUnit(layout,unit,operationId){
 assertLayout(layout);
 need(layout.tail.some(x=>x===unit)&&/^\d{14}_[a-z0-9_]+\.sql$/.test(unit.filename)&&H.test(unit.sha256)&&UUID.test(operationId),'TAIL_IDENTITY');
 const sql=layout.readSql(unit.filename);
 need(!/^\\|^\s*(BEGIN(?: TRANSACTION)?|COMMIT|ROLLBACK|START TRANSACTION)\s*;/gmi.test(sql),'TAIL_TRANSACTION_BOUNDARY');
 const guard=`SELECT pg_catalog.pg_advisory_xact_lock(88421931);
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM oxsteed_baseline_control.epoch WHERE state='complete' AND authority='synthetic-only' AND operation_id='${operationId}' FOR UPDATE) THEN RAISE EXCEPTION 'baseline tail epoch not complete'; END IF; END $$;`;
 const predicate=`filename='${unit.filename}' AND checksum='${unit.sha256}' AND status='applying'`;
 return {
  intent:`BEGIN;
${guard}
INSERT INTO public._migrations(filename,status,checksum,started_at,error) VALUES('${unit.filename}','applying','${unit.sha256}',pg_catalog.now(),NULL) ON CONFLICT(filename) DO NOTHING RETURNING 1;
COMMIT;`,
  apply:`BEGIN;
${guard}
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM public._migrations WHERE ${predicate} FOR UPDATE) THEN RAISE EXCEPTION 'baseline tail marker not applying'; END IF; END $$;
${sql}
UPDATE public._migrations SET status='applied',applied_at=pg_catalog.now(),error=NULL WHERE ${predicate} RETURNING 1;
COMMIT;`
 };
}
async function runSyntheticTail({layout,unitManifest,adapter}){
 assertLayout(layout);
 let snap=await adapter.readSnapshot();
 let plan=classifyDatabase({layout,unitManifest,snapshot:snap,requestedMode:'fresh-baseline'});
 need(plan.journal.headerComplete&&plan.rollbackFenceEvidence&&snap.nativeCatalogAclVerified===true&&snap.journalOwnerOnly===true&&snap.independentReceiptSha256===plan.journal.receiptSha256&&plan.tail.tailFailed===0,'TAIL_ADMISSION');
 need(plan.activeFreshUnits<100,'TAIL_ACTIVE_UNIT_LIMIT');
 let completed=0;
 for(const unit of layout.tail.slice(plan.tail.genuineTailApplied)){
  const sql=sqlUnit(layout,unit,snap.journalHeader.operationId);
  // Durable intent before SQL; no catch/retry of lost/failed ACK.
  need(await adapter.execute(sql.intent)===1,'TAIL_INTENT_COUNT');
  need(await adapter.execute(sql.apply)===1,'TAIL_APPLY_COUNT');
  completed++;
 }
 snap=await adapter.readSnapshot();
 plan=classifyDatabase({layout,unitManifest,snapshot:snap,requestedMode:'fresh-baseline'});
 need(plan.classification==='baseline-synthetic-proof-only'&&plan.tail.tailComplete&&plan.genuineHistoricalMarkers===0,'TAIL_FINAL_READBACK');
 return {syntheticOnly:true,genuineTailApplied:plan.tail.genuineTailApplied,newTailUnitsApplied:completed,genuineHistoricalMarkers:0,activeFreshUnits:plan.activeFreshUnits,baselineActivationAuthorized:false};
}
module.exports={__testOnly:{sqlUnit,runSyntheticTail}};
