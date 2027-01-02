'use strict';
// Only a synthetic native provisioner can exercise this path. Real runtime
// role/owner authority and release signature admission remain uninstalled.
const assert=require('node:assert/strict');
const {assertLayout}=require('../server/services/migrationRuntimeLayout');
const {classifyDatabase,freshTailUnits}=require('../server/services/migrationBaselineRuntimePlan');
const H=/^[a-f0-9]{64}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function need(ok,code){if(!ok)throw Object.assign(Error('Synthetic tail refused: '+code),{code});}
// Only these already-reviewed source-byte-exact migrations use a plain
// outer BEGIN/COMMIT pair. Run their exact body inside the journal's own
// atomic transaction, preserving the ORIGINAL file checksum in the marker.
// Unknown wrappers remain refused, not silently rewritten.
const REVIEWED_OUTER_TRANSACTIONS=Object.freeze({
 '20261230174831_calendar_proposal_delivery.sql':'3090f43c678519587fed176aaa356016bf19e8f35cad826a1d3659524e1f4d44',
 '20261230174832_consulting_reminder_revision.sql':'ebb87228e05e0823927c8741fe8458e862e4da541610b68dc0b3322c3fd414a4',
 '20261230174833_business_reminder_claim.sql':'dd100ccbfcbf928966f2a233d6db9593c92fc7ca449cbe5989893ad8283e9578',
 '20261230174834_direct_reminder_revision.sql':'f5c80dc2e8c34fad0b08a266890a249c6b3c2cc1d5e1633c7d37adf7d274d908',
 // Both files were applied in the ordinary legacy chain and use exactly
 // one outer transaction. Keep their source bytes/ledger checksums; the
 // synthetic journal supplies the enclosing transaction and row marker.
 '20261231055900_business_no_show_notice_retry.sql':'4175e970e3ffb2e232936d188f8a637b23aa166cd6e067ba5fb524037e6861b4',
 '20261231110056_support_shift_templates_break_catalog.sql':'f71ae0acd60cfcff70d71d956e0f091a730b75834c5531254100065da6ce533c',
 // QR snapshot DDL has exactly two reviewed source comments before BEGIN.
 '20270101014550_qr_export_operational_price_attempts.sql':'69ab3b874b897209de4efb423f872efaaf5b53a6f3304c1f63cd34f12fa4b4e5',
 '20270101113011_marketplace_refund_evidence.sql':'3c0d69006d3d2b95b57325d1d057b50eba2cac2415d14ff0776d86bdcdfeb864',
 '20270101113020_delivery_expired_checkout_retry.sql':'1e388563717014257f5dbc4c9a5722a36c7fbbbccec2f411a164d1482a844ee5',
 '20270101113021_marketplace_line_refund_allocation.sql':'5fa8a910e720a5450115f4f6354a236bb5b3389dc3ccf50c6efc3136fbfff621'
});
const REVIEWED_WRAPPER_PREAMBLES=Object.freeze({
 '20270101014550_qr_export_operational_price_attempts.sql':
  '-- Preserve every legacy $1 purchase and its original Stripe reference.\n'+
  '-- A reviewed operational rate applies only to a newly pinned export.\n',
 '20270101113011_marketplace_refund_evidence.sql':
  '-- Outside-payment reconciliation: evidence only, never a provider transaction.\n'+
  '-- Bind the exact existing refund request, confirmed manual payment, payer,\n'+
  '-- original payee, amount/currency. No raw receipt or bank account details.\n',
 '20270101113020_delivery_expired_checkout_retry.sql':
  '-- Preserve migration 604, narrowly recover historical expired unpaid attempts.\n',
 '20270101113021_marketplace_line_refund_allocation.sql':
  '-- Future reviewed original allocations only; deliberately no historical\n'+
  '-- inference or monetary backfill.\n'
});
function atomicBody(sql,unit){
 if(Object.hasOwn(REVIEWED_OUTER_TRANSACTIONS,unit.filename)){
  need(unit.sha256===REVIEWED_OUTER_TRANSACTIONS[unit.filename]&&require('node:crypto').createHash('sha256').update(sql).digest('hex')===unit.sha256,'TAIL_REVIEWED_WRAPPER_HASH');
  const preamble=Object.hasOwn(REVIEWED_WRAPPER_PREAMBLES,unit.filename)?REVIEWED_WRAPPER_PREAMBLES[unit.filename]:'';
  const begin=preamble+'BEGIN;\n';
  need(sql.startsWith(begin)&&sql.endsWith('COMMIT;\n'),'TAIL_REVIEWED_WRAPPER_SHAPE');
  sql=preamble+sql.slice(begin.length,-'COMMIT;\n'.length);
 }
 need(!/^\\|^\s*(BEGIN(?: TRANSACTION)?|COMMIT|ROLLBACK|START TRANSACTION)\s*;/gmi.test(sql),'TAIL_TRANSACTION_BOUNDARY');
 return sql;
}
function sqlUnit(layout,files,operationId){
 need(freshTailUnits(layout).includes(files)&&UUID.test(operationId),'TAIL_IDENTITY');
 const bodies=files.map(unit=>{
  need(/^\d{14}_[a-z0-9_]+\.sql$/.test(unit.filename)&&H.test(unit.sha256),'TAIL_IDENTITY');
  return atomicBody(layout.readSql(unit.filename),unit);
 });
 const guard=`SELECT pg_catalog.pg_advisory_xact_lock(88421931);
DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM oxsteed_baseline_control.epoch WHERE state='complete' AND authority='synthetic-only' AND operation_id='${operationId}' FOR UPDATE) THEN RAISE EXCEPTION 'baseline tail epoch not complete'; END IF; END $$;`;
 const values=files.map(f=>`('${f.filename}','applying','${f.sha256}',pg_catalog.now(),NULL)`).join(',\n');
 const keys=files.map(f=>`('${f.filename}','${f.sha256}')`).join(',\n');
 const predicate=`(filename,checksum) IN (${keys}) AND status='applying'`;
 // Check the exact number of affected rows *inside* the transaction. A
 // conflict or a missing marker must roll back the entire set, including DDL.
 const checked=statement=>`DO $tail$ DECLARE affected bigint; BEGIN
${statement};
GET DIAGNOSTICS affected = ROW_COUNT;
IF affected <> ${files.length} THEN RAISE EXCEPTION 'baseline tail marker count mismatch'; END IF;
END $tail$;`;
 return {
  intent:`BEGIN;
${guard}
${checked(`INSERT INTO public._migrations(filename,status,checksum,started_at,error) VALUES ${values}`)}
SELECT 1;
COMMIT;`,
  apply:`BEGIN;
${guard}
${checked(`PERFORM 1 FROM public._migrations WHERE ${predicate} FOR UPDATE`)}
${bodies.join('\n')}
${checked(`UPDATE public._migrations SET status='applied',applied_at=pg_catalog.now(),error=NULL WHERE ${predicate}`)}
SELECT 1;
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
 for(const files of freshTailUnits(layout).slice(plan.tail.appliedUnits)){
  const sql=sqlUnit(layout,files,snap.journalHeader.operationId);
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
module.exports={__testOnly:{sqlUnit,runSyntheticTail,atomicBody}};
