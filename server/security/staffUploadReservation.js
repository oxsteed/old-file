'use strict';

// Existing storage deletion queue is the shared fence; no schema or new
// cleanup policy. Only these private restaurant object namespaces opt in.
const SOURCE=/^restaurants\/[1-9][0-9]*\/(?:staff-documents|sop-signatures)\//;
const SHADOW='private/encrypted-staff-documents/';
const STAGED_REASONS=new Set(['restaurant-staff-document-staged','restaurant-sop-signature-staged','staff-document-encryption-source-staged','staff-document-encryption-staged']);
function isStaffReservationKey(key){
 return typeof key==='string'&&(SOURCE.test(key)||key.startsWith(SHADOW));
}
function failure(){
 const error=new Error('Staff upload reservation unavailable');
 error.code='staff_document_encryption_reservation_unavailable';return error;
}
// New source/SOP callers reserve before checking out their writer client,
// avoiding pool starvation under concurrent uploads. The independent
// durable queue connection MUST NOT be the writer transaction client.
async function registerStaffUpload({key,reason,queue,onReserved}){
 if(!isStaffReservationKey(key)||!STAGED_REASONS.has(reason))throw failure();
 if(await queue(key,reason,{graceHours:24})!==true)throw failure();
 const reservation=Object.freeze({key,reason});
 if(onReserved)onReserved(reservation);
 return reservation;
}
// Both writer and worker hold this exact row lock. No external put until
// the lock is acquired and final scope/version/idempotency checks succeed.
async function lockStaffUpload({reservation,client}){
 const {key,reason}=reservation||{};
 if(!isStaffReservationKey(key)||!STAGED_REASONS.has(reason))throw failure();
 await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
 const {rows}=await client.query(
  `SELECT id FROM storage_deletion_queue
    WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL
      AND not_before > clock_timestamp() FOR UPDATE`,[key,reason]);
 if(!rows.length)throw failure();
}
// Existing source-hard-OFF shadow/backfill path is bounded to two in-flight
// writes, with independent queue registration inside its caller transaction.
// Owner must prove spare pool capacity before activation.
async function reserveStaffUpload({key,reason,client,queue,onReserved}){
 const reservation=await registerStaffUpload({key,reason,queue,onReserved});
 await lockStaffUpload({reservation,client});
 return reservation;
}
// Call ONLY outside the writer transaction after failed/uncertain completion.
// Never replace a concurrent explicit erase/retention reason. If the worker
// has already removed a kept reservation, no new deletion is necessary.
async function refreshStaffReservations(db,reservations){
 for(const {key,reason} of reservations){
  if(!isStaffReservationKey(key)||!STAGED_REASONS.has(reason))continue;
  try{
   await db.query(`UPDATE storage_deletion_queue
      SET not_before=NOW() + INTERVAL '24 hours',deleted_at=NULL,attempts=0,last_error=NULL
      WHERE storage_key=$1 AND reason=$2`,[key,reason]);
  }catch{/* Already durable; never direct-delete on uncertain COMMIT. */}
 }
}
module.exports={isStaffReservationKey,registerStaffUpload,lockStaffUpload,reserveStaffUpload,refreshStaffReservations};
