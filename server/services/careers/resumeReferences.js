'use strict';
const { AppError }=require('../../middleware/errorHandler');
const RESERVED_REASON='career_resume_upload_staged';
function isCareerResumeQueue(key,reason=''){
  return String(key).startsWith('career-resumes/')||String(reason).startsWith('career_resume_')||reason==='careers_erasure';
}
async function resumeReferenced(db,key){
  const {rows}=await db.query(`SELECT 1 FROM career_profiles WHERE resume_storage_key=$1
    UNION ALL SELECT 1 FROM career_applications WHERE resume_storage_key=$1 LIMIT 1`,[key]);
  return rows.length>0;
}
async function queueReleasedResume(db,key,reason,enqueue){
  if(!key||await resumeReferenced(db,key))return false;
  if(await enqueue(key,reason,{client:db})!==true)throw new AppError('Résumé cleanup temporarily unavailable',503,'storage_unavailable');
  return true;
}
async function lockResumeReservation(db,key){
  const {rows}=await db.query(`SELECT id FROM storage_deletion_queue WHERE storage_key=$1
    AND deleted_at IS NULL AND not_before>clock_timestamp() FOR UPDATE`,[key]);
  if(rows.length!==1)throw new AppError('Résumé upload temporarily unavailable',503,'storage_unavailable');
}
async function lockActiveUser(db,userId){
  const {rows:[row]}=await db.query('SELECT id FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL FOR SHARE',[userId]);
  if(!row)throw new AppError('Account unavailable',403,'account_inactive');
}
async function loadResumeSnapshotProfile(db,userId){
  // Caller holds current user lock. Keep the source profile locked until
  // the application's immutable snapshot pointer has committed.
  const {rows:[profile]}=await db.query(
    'SELECT headline, summary, skill_codes, languages, desired_roles, visibility, resume_storage_key FROM career_profiles WHERE user_id=$1 FOR SHARE',[userId]);
  return profile;
}
module.exports={loadResumeSnapshotProfile,RESERVED_REASON,isCareerResumeQueue,resumeReferenced,queueReleasedResume,lockResumeReservation,lockActiveUser};
