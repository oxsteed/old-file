'use strict';
// Deliberately synthetic-only. No runtime admission, provider, production
// credentials, retries or historical marker inserts.
const assert=require('node:assert/strict'),crypto=require('node:crypto');
const H=/^[a-f0-9]{64}$/;
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const J='oxsteed_baseline_control';
const legacy=require('../server/services/logicalMigrationCatalog');
const active=require('./migration-baseline-active-units.cjs');
function need(ok,code){if(!ok)throw Object.assign(Error('Synthetic baseline journal refused: '+code),{code});}
function headerSql({manifest,operationId,targetIdentity,historicalManifestSha256}){
 need(H.test(manifest.sha256)&&H.test(targetIdentity)&&historicalManifestSha256===legacy.MANIFEST_SHA256&&manifest.cutoffFilename===legacy.CUTOFF&&manifest.sha256===active.PIN&&UUID.test(operationId),'JOURNAL_IDENTITY');
 return `BEGIN;
SELECT pg_catalog.pg_advisory_xact_lock(88421931);
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp_%') OR EXISTS(SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname='${J}') THEN RAISE EXCEPTION 'baseline fresh scope changed under migration lock'; END IF; END $$;
CREATE SCHEMA ${J};
REVOKE ALL ON SCHEMA ${J} FROM PUBLIC;
CREATE TABLE ${J}.epoch(epoch text PRIMARY KEY CHECK(epoch='1640-v1'),manifest_sha256 text NOT NULL,cutoff_filename text NOT NULL,historical_manifest_sha256 text NOT NULL,operation_id uuid NOT NULL,target_identity text NOT NULL,authority text NOT NULL CHECK(authority='synthetic-only'),state text NOT NULL CHECK(state IN ('prepared','applying','complete','blocked')),validation_receipt_sha256 text);
CREATE TABLE ${J}.unit(ordinal integer PRIMARY KEY CHECK(ordinal>0),unit_id text UNIQUE NOT NULL,sha256 text NOT NULL,operation_id uuid NOT NULL,status text NOT NULL CHECK(status IN ('applied')));
REVOKE ALL ON ALL TABLES IN SCHEMA ${J} FROM PUBLIC;
INSERT INTO ${J}.epoch VALUES('1640-v1','${manifest.sha256}','${manifest.cutoffFilename}','${historicalManifestSha256}','${operationId}','${targetIdentity}','synthetic-only','prepared',NULL);
COMMIT;`;
}
function unitSql(unit,operationId){
 need(UUID.test(operationId)&&Number.isSafeInteger(unit.ordinal)&&unit.ordinal>0&&/^[a-z0-9][a-z0-9-]{0,79}$/.test(unit.id)&&H.test(unit.sha256)&&hash(unit.bytes)===unit.sha256,'UNIT_IDENTITY');
 const sql=unit.bytes.toString('utf8');need(!/^\\|^\s*(BEGIN(?: TRANSACTION)?|COMMIT|ROLLBACK|START TRANSACTION)\s*;/gmi.test(sql),'TRANSACTION_BOUNDARY');
 return `BEGIN;
SET search_path='';
SET check_function_bodies=false;
SELECT pg_catalog.pg_advisory_xact_lock(88421931);
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM ${J}.epoch WHERE operation_id='${operationId}' AND state='applying' FOR UPDATE) THEN RAISE EXCEPTION 'baseline journal operation/state not current'; END IF;
 IF (SELECT pg_catalog.count(*) FROM ${J}.unit)<>${unit.ordinal-1} OR EXISTS(SELECT 1 FROM ${J}.unit WHERE operation_id<>'${operationId}' OR ordinal>=${unit.ordinal}) THEN RAISE EXCEPTION 'baseline unit ordinal not current'; END IF;
END $$;
${sql}
INSERT INTO ${J}.unit VALUES(${unit.ordinal},'${unit.id}','${unit.sha256}','${operationId}','applied');
COMMIT;`;
}
async function runSyntheticJournal({adapter,verified,targetIdentity,historicalManifestSha256,operationId}){
 // The adapter is only injected into this local synthetic fixture.
 // Real activation is absent; unknown/failed completion needs discarded DB.
 const {manifest,units}=active.assertVerified(verified);
 need(units.length===manifest.units.length&&units.length===27,'UNIT_COUNT');
 need(units.every((u,i)=>u.ordinal===manifest.units[i].ordinal&&u.id===manifest.units[i].id&&u.sha256===manifest.units[i].sha256&&hash(u.bytes)===u.sha256),'UNIT_MANIFEST_BINDING');
 const before=await adapter.classifyFresh();
 need(before?.isolatedSynthetic===true&&before?.legacyRows===0&&before?.journalPresent===false&&before?.appObjectCount===0&&before?.targetIdentity===targetIdentity,'FRESH_SCOPE');
 await adapter.execute(headerSql({manifest,operationId,targetIdentity,historicalManifestSha256}));
 need(await adapter.execute(`UPDATE ${J}.epoch SET state='applying' WHERE state='prepared' AND operation_id='${operationId}' RETURNING 1;`)===1,'PREPARED_TRANSITION');
 for(const unit of units){
  // No catch/retry: even a lost commit response may have executed sequence
  // effects. The incomplete journal is intentionally left behind.
  await adapter.execute(unitSql(unit,operationId));
 }
 const proof=await adapter.independentProof({manifest,operationId,targetIdentity});
 need(proof?.allNativeParityVerified===true&&proof?.legacyRows===0&&proof?.unitCount===units.length&&proof?.targetIdentity===targetIdentity&&proof?.operationId===operationId&&H.test(proof?.receiptSha256||''),'INDEPENDENT_PROOF');
 need(await adapter.execute(`UPDATE ${J}.epoch SET state='complete',validation_receipt_sha256='${proof.receiptSha256}' WHERE state='applying' AND operation_id='${operationId}' RETURNING 1;`)===1,'COMPLETE_TRANSITION');
 const durable=await adapter.readCompletedJournal();
 need(durable?.header?.state==='complete'&&durable.header.manifestSha256===manifest.sha256&&durable.header.operationId===operationId&&durable.header.targetIdentity===targetIdentity&&durable.header.validationReceiptSha256===proof.receiptSha256&&durable?.legacyRows===0&&durable?.journalOwnerOnly===true,'DURABLE_HEADER_OR_ACL');
 need(Array.isArray(durable.units)&&durable.units.length===units.length&&durable.units.every((r,i)=>r.ordinal===units[i].ordinal&&r.unitId===units[i].id&&r.sha256===units[i].sha256&&r.operationId===operationId&&r.status==='applied'),'DURABLE_UNIT_LEDGER');
 return {syntheticOnly:true,unitCount:units.length,genuineLegacyMarkers:0,receiptSha256:proof.receiptSha256,baselineActivationAuthorized:false};
}
module.exports={__testOnly:{headerSql,unitSql,runSyntheticJournal}};
