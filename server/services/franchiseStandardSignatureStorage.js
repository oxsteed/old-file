'use strict';
const encryption=require('../security/franchiseStandardSignatureEncryption');
const db=require('../db');
const storage=require('../utils/storage');
const {enqueueStorageDeletion,refreshStagedUploadReservation}=require('./storageCleanupService');
const REASON='franchise-standard-signature-staged';
const SOURCE=/^franchise-standards\/signatures\/[a-f0-9-]{36}\/[a-f0-9]{32}\.png$/i;
async function reserve(userId,standardId,version,bytes){
 const name=`signature-standard${standardId}-v${version}.png`;
 const key=storage.generateKey(`franchise-standards/signatures/${userId}`,name,bytes);
 if(!SOURCE.test(key)||!await enqueueStorageDeletion(key,REASON))throw Error('Signature reservation unavailable');
 return Object.freeze({key,name});
}
async function put(client,reservation,bytes){
 if(!reservation||!SOURCE.test(reservation.key))throw Error('Signature reservation unavailable');
 await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
 const {rows}=await client.query(`SELECT id FROM storage_deletion_queue WHERE storage_key=$1 AND reason=$2
  AND deleted_at IS NULL AND not_before>clock_timestamp() FOR UPDATE`,[reservation.key,REASON]);
 if(!rows.length)throw Error('Signature reservation unavailable');
 if(await storage.uploadFile(reservation.key,bytes,'image/png',{originalName:reservation.name})!==reservation.key)
  throw Error('Signature upload unavailable');
 return reservation.key;
}
async function refresh(reservation){
 if(reservation&&SOURCE.test(reservation.key))await refreshStagedUploadReservation(reservation.key,REASON,{client:db});
}
async function stageShadow({row,bytes,client}){
 return encryption.stageShadow({row,bytes,client,storage,queue:enqueueStorageDeletion});
}
module.exports={reserve,put,refresh,stageShadow};
