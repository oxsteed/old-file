'use strict';
const {AppError}=require('../../middleware/errorHandler');
const {safeDownloadName}=require('../../utils/storageContentSafety');
const e=require('../../security/careerResumeEncryption');
const {logAccess}=require('./shareLedger');
function unavailable(){return new AppError('Résumé download temporarily unavailable',503,'storage_unavailable');}
function notFound(){return new AppError('Résumé not found',404,'not_found');}
async function activeActor(db,userId,{employer=false}={}){
  const {rows:[actor]}=await db.query('SELECT id,role,is_active,COALESCE(totp_enabled,FALSE) AS totp_enabled FROM users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL',[userId]);
  if(!actor||actor.id!==userId||actor.is_active!==true)throw notFound();
  if(employer&&['admin','super_admin'].includes(actor.role)&&actor.totp_enabled!==true)throw notFound();
  return actor;
}
async function ownResume(db,userId){
  await activeActor(db,userId);
  const {rows:[profile]}=await db.query('SELECT resume_storage_key,resume_filename FROM career_profiles WHERE user_id=$1',[userId]);
  if(!profile?.resume_storage_key)throw notFound();
  let sidecar;
  try{sidecar=await e.getSidecar(db,profile.resume_storage_key,{ownerId:userId});}catch{throw unavailable();}
  if(!sidecar)throw unavailable();
  return {source:profile.resume_storage_key,row:sidecar,filename:profile.resume_filename||e.genericFilename(sidecar)};
}
function assertApplicationResumeVisible(app){
  if(!app.resume_storage_key||app.anonymized_at)throw new AppError('No résumé file on this application',404,'not_found');
  if(app.hide_identity_until_offer&&!['offer','hired','offer_declined'].includes(app.stage))
    throw new AppError('Résumés are hidden until an offer on this opening',403,'identity_hidden');
}
async function employerResume(db,req,applicationWithAccess){
  const actor=await activeActor(db,req.user?.id,{employer:true});
  if(req.isImpersonated)throw notFound();
  const id=String(req.params.id??'');
  if(!/^[1-9][0-9]{0,18}$/.test(id)||BigInt(id)>9223372036854775807n)throw notFound();
  const currentReq=Object.create(req);currentReq.user={...req.user,...actor};
  const {app,access}=await applicationWithAccess(db,currentReq,id,{write:false});
  if(String(app.id)!==id)throw notFound();
  assertApplicationResumeVisible(app);
  let sidecar;
  try{sidecar=await e.getSidecar(db,app.resume_storage_key,{ownerId:app.user_id??null});}catch{throw unavailable();}
  if(!sidecar)throw unavailable();
  return {source:app.resume_storage_key,row:sidecar,filename:e.genericFilename(sidecar),app,access,actor};
}
function descriptor(result){
  return {url:null,download_authenticated:true,size_bytes:result.row.size_bytes,filename:safeDownloadName(result.filename)};
}
function same(a,b){return a.source===b.source&&e.sameSidecar(a.row,b.row);}
async function sendBytes(res,bytes,filename){
  if(res.destroyed)return;
  res.set('Cache-Control','private, no-store');
  res.set('X-Content-Type-Options','nosniff');
  res.set('Content-Security-Policy',"default-src 'none'; sandbox");
  res.set('Content-Disposition',`attachment; filename="${safeDownloadName(filename)}"`);
  res.set('Content-Length',String(bytes.length));
  res.type('application/octet-stream');
  await new Promise(resolve=>{
    const done=()=>{clearTimeout(timer);res.off('finish',done);res.off('close',done);resolve();};
    const timer=setTimeout(()=>res.destroy(),120000);
    res.once('finish',done);res.once('close',done);
    try{res.end(bytes);}catch{res.destroy();done();}
  });
}
async function deliverOwn(db,userId,storage,res){
  const initial=await ownResume(db,userId);
  try{await e.readShadow(initialWithStorage(initial,storage),async bytes=>{
    const current=await ownResume(db,userId);
    if(!same(initial,current))throw unavailable();
    await sendBytes(res,bytes,current.filename);
  });}catch(error){if(error.code?.startsWith('career_resume_encryption_'))throw unavailable();throw error;}
}
function initialWithStorage(initial,storage){return {source:initial.source,row:initial.row,storage};}
async function deliverEmployer(db,req,applicationWithAccess,storage,res){
  const initial=await employerResume(db,req,applicationWithAccess);
  try{await e.readShadow(initialWithStorage(initial,storage),async bytes=>{
    const current=await employerResume(db,req,applicationWithAccess);
    if(!same(initial,current)||String(initial.app.id)!==String(current.app.id)
      ||initial.app.user_id!==current.app.user_id||initial.access.businessId!==current.access.businessId)throw unavailable();
    // Existing application read audit occurs before releasing private bytes;
    // no account subject is invented for retained identity-unlinked records.
    if(current.app.user_id)await logAccess(db,{viewerUserId:current.actor.id,businessId:current.access.businessId||null,
      subjectUserId:current.app.user_id,context:'application',applicationId:current.app.id,factTypes:[]});
    await sendBytes(res,bytes,current.filename);
  });}catch(error){if(error.code?.startsWith('career_resume_encryption_'))throw unavailable();throw error;}
}
// Internal parser path only: exact own current source before and after
// authentication, then existing parser/redactor/model policy. Never a
// signed URL or raw provider transmission from this helper.
async function loadOwnForParser(db,userId,storage){
  const initial=await ownResume(db,userId);
  try{return await e.readShadow(initialWithStorage(initial,storage),async buffer=>{
    if(!same(initial,await ownResume(db,userId)))throw unavailable();
    return {buffer,mime:initial.row.content_type};
  });}catch(error){if(error.code?.startsWith('career_resume_encryption_'))throw unavailable();throw error;}
}
module.exports={ownResume,employerResume,assertApplicationResumeVisible,descriptor,deliverOwn,deliverEmployer,loadOwnForParser};
