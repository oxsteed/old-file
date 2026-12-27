'use strict';
// Existing application document audience and open-territory contract.
const db=require('../db');
const storage=require('../utils/storage');
const encryption=require('../security/franchiseApplicationDocumentEncryption');
const {withTransaction}=require('../utils/transaction');
const {AppError}=require('../middleware/errorHandler');
const {enqueueStorageDeletion,refreshStagedUploadReservation}=require('./storageCleanupService');
const {isDeadTerritoryStatus,TERRITORY_CLOSED_ERROR}=require('./franchiseTerritoryLifecycle');

function sameId(a,b){return a!=null&&b!=null&&String(a).toLowerCase()===String(b).toLowerCase();}
function documentAudience(application,userId){
  return Boolean(application&&userId&&(
    (sameId(application.owner_user_id,userId)&&!isDeadTerritoryStatus(application.status))||
    (sameId(application.applicant_user_id,userId)&&!['approved','launched'].includes(application.status))
  ));
}
async function loadDocumentApplication(client,applicationId,userId,{lock=false,mutation=false}={}){
  const {rows:[application]}=await client.query(
    `SELECT id,applicant_user_id,owner_user_id,status FROM franchise_applications WHERE id=$1${lock?' FOR UPDATE':''}`,
    [applicationId]);
  // Preserve the existing dead mutation response for either historical actor;
  // a stranger never learns closed status. Read eligibility matches detail.
  if(mutation&&application&&(sameId(application.owner_user_id,userId)||sameId(application.applicant_user_id,userId))&&isDeadTerritoryStatus(application.status)){
    throw new AppError(TERRITORY_CLOSED_ERROR.body.error,TERRITORY_CLOSED_ERROR.status,TERRITORY_CLOSED_ERROR.body.code);
  }
  return documentAudience(application,userId)?application:null;
}
function missing(){return new AppError('Franchise application not found.',404,'franchise_application_not_found');}
function unavailable(){return new AppError('Failed to store document.',500,'franchise_document_storage_unavailable');}

async function addDocument({applicationId,userId,category,file,writeActivity}){
  const previous=await loadDocumentApplication(db,applicationId,userId,{mutation:true});
  if(!previous)throw missing();
  const key=storage.generateKey(`franchise-documents/${applicationId}`,file.originalname||'document',file.buffer);
  const reason='franchise-application-document-upload';
  if(!key||!await enqueueStorageDeletion(key,reason))throw unavailable();
  try{
    if(await storage.uploadFile(key,file.buffer,file.detectedMime||file.mimetype,{originalName:file.originalname||'document'})!==key)throw unavailable();
    return await withTransaction(db,async client=>{
      const {rows:reservation}=await client.query(
        `SELECT id FROM storage_deletion_queue WHERE storage_key=$1 AND reason=$2
          AND deleted_at IS NULL AND not_before>clock_timestamp() FOR UPDATE`,[key,reason]);
      if(reservation.length!==1)throw unavailable();
      const current=await loadDocumentApplication(client,applicationId,userId,{lock:true,mutation:true});
      if(!current)throw missing();
      const {rows:[document]}=await client.query(
        `INSERT INTO franchise_application_documents
          (application_id,category,file_name,storage_key,mime_type,file_size_bytes,uploaded_by)
          VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [applicationId,category,file.originalname||'document',key,file.detectedMime||file.mimetype||null,file.size||null,userId]);
      if(!document)throw unavailable();
      const presented=encryption.STAGE_FRANCHISE_APPLICATION_DOCUMENT
        ? await encryption.stageShadow({row:document,bytes:file.buffer,client,storage,queue:enqueueStorageDeletion})
        :document;
      await writeActivity(client,presented);
      return presented;
    },'franchise_application_document_upload');
  }catch(error){
    // Failed or unknown commit outcome is not proof an object is unreferenced.
    await refreshStagedUploadReservation(key,reason);
    throw error;
  }
}
module.exports={documentAudience,loadDocumentApplication,addDocument,missing};
