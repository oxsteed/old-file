'use strict';
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../utils/storage',()=>({...jest.requireActual('../utils/storage'),deleteFile:jest.fn(),uploadFile:jest.fn(),generateKey:jest.fn()}));
const db=require('../db'),storage=require('../utils/storage'),profile=require('../services/careers/profile');
const retention=require('../services/careers/retention'),refs=require('../services/careers/resumeReferences');
const cleanup=require('../services/storageCleanupService');
const user='00000000-0000-4000-8000-000000000111',key='career-resumes/'+user+'/fixture.pdf';
const old='career-resumes/'+user+'/old.pdf';
const file={buffer:Buffer.from('%PDF synthetic'),size:14,originalname:'resume.pdf',detectedMime:'application/pdf'};
const queue=jest.fn(async()=>true),refresh=jest.fn(async()=>true),upload=jest.fn(async k=>k),generate=jest.fn(()=>key);
const transaction=jest.fn(async(_pool,fn)=>fn(db));
beforeEach(()=>{jest.clearAllMocks();queue.mockResolvedValue(true);refresh.mockResolvedValue(true);upload.mockImplementation(async k=>k);generate.mockReturnValue(key);transaction.mockImplementation(async(_db,fn)=>fn(db));});
test('reservation before external put, account and queue lock before profile update, old shared evidence retained',async()=>{
 const trace=[];
 queue.mockImplementation(async(k)=>{trace.push('reserve:'+k);return true;});
 upload.mockImplementation(async k=>{trace.push('put:'+k);return k;});
 db.query.mockImplementation(async sql=>{
  if(sql.includes('FROM users')){trace.push('user');return{rows:[{id:user}]};}
  if(sql.includes('FROM storage_deletion_queue')){trace.push('reservation');return{rows:[{id:1}]};}
  if(sql.includes('SELECT resume_storage_key')){trace.push('profile');return{rows:[{resume_storage_key:old}]};}
  if(sql.includes('UPDATE career_profiles')){trace.push('update');return{rows:[{user_id:user}]};}
  if(sql.includes('FROM career_profiles WHERE resume_storage_key')){trace.push('references');return{rows:[{}]};}
  return{rows:[]};
 });
 expect(await profile.saveResume(db,user,file,{uploadImpl:upload,generateKeyImpl:generate,enqueueDeletion:queue,refreshReservation:refresh,transaction})).toEqual({has_resume:true,resume_filename:'resume.pdf'});
 expect(trace).toEqual(['user','reserve:'+key,'put:'+key,'user','reservation','profile','update','references']);
 expect(queue).toHaveBeenCalledTimes(1);expect(storage.deleteFile).not.toHaveBeenCalled();
});
test('reservation durable failure stops provider; ambiguous commit requeues never directly deletes',async()=>{
 db.query.mockImplementation(async sql=>sql.includes('FROM users')?{rows:[{id:user}]}:{rows:[]});
 queue.mockResolvedValueOnce(false);
 await expect(profile.saveResume(db,user,file,{uploadImpl:upload,generateKeyImpl:generate,enqueueDeletion:queue,refreshReservation:refresh,transaction})).rejects.toMatchObject({status:503});
 expect(upload).not.toHaveBeenCalled();
 transaction.mockRejectedValueOnce(Error('lost commit acknowledgement'));
 await expect(profile.saveResume(db,user,file,{uploadImpl:upload,generateKeyImpl:generate,enqueueDeletion:queue,refreshReservation:refresh,transaction})).rejects.toThrow('lost commit acknowledgement');
 expect(refresh).toHaveBeenCalledTimes(1);expect(refresh).toHaveBeenCalledWith(key,refs.RESERVED_REASON,{client:db,graceHours:24});
 expect(queue.mock.calls).toHaveLength(2);
 expect(storage.deleteFile).not.toHaveBeenCalled();
});
test('locked snapshot helper and reference query retain identity-unlinked legal holds; no fuzzy URL lookup',async()=>{
 db.query.mockResolvedValue({rows:[{resume_storage_key:old}]});
 expect((await refs.loadResumeSnapshotProfile(db,user)).resume_storage_key).toBe(old);
 expect(db.query.mock.calls[0][0]).toContain('FOR SHARE');
 await expect(refs.queueReleasedResume(db,old,'career_resume_deleted',queue)).resolves.toBe(false);
 const [sql,params]=db.query.mock.calls[1];expect(sql).toContain('career_profiles WHERE resume_storage_key=$1');expect(sql).toContain('career_applications WHERE resume_storage_key=$1');
 expect(sql).not.toMatch(/legal_hold|user_id|LIKE/);expect(params).toEqual([old]);expect(queue).not.toHaveBeenCalled();
});
test('locked retention hold cannot be anonymized even when earlier candidate scan was eligible',async()=>{
 db.query.mockResolvedValue({rows:[{legal_hold:true,anonymized_at:null,resume_storage_key:old}]});
 expect(await retention.anonymizeApplication(db,1,{enqueueDeletion:queue})).toEqual({anonymized:false,resumeKey:null});
 expect(db.query).toHaveBeenCalledTimes(1);expect(db.query.mock.calls[0][0]).toContain('FOR UPDATE');expect(queue).not.toHaveBeenCalled();
});

const pgliteModule=process.env.PGLITE_MODULE;
(pgliteModule?test:test.skip)('actual PostgreSQL: dual snapshot refs, held unlinked, retention release and ambiguous upload fence',async()=>{
 const {PGlite}=require(pgliteModule),fs=require('fs'),path=require('path'),pg=new PGlite();
 const q=async(sql,params=[])=>{const r=await pg.query(sql,params);return{rows:r.rows,rowCount:r.affectedRows??r.rows.length};};
 const client={query:q,release(){}};
 const trans=async(_pool,operation)=>{await pg.exec('BEGIN');try{const out=await operation(client);await pg.exec('COMMIT');return out;}catch(e){await pg.exec('ROLLBACK');throw e;}};
 const objects=new Set();
 try{
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,is_active boolean,deleted_at timestamptz,profile_photo_url text);
    CREATE TABLE career_profiles(user_id uuid PRIMARY KEY,headline text,summary text,skill_codes text[],languages text[],desired_roles text[],visibility text,resume_storage_key text,resume_filename text,updated_at timestamptz);
    CREATE TABLE career_profile_share_current(user_id uuid PRIMARY KEY);
    CREATE TABLE career_applications(id bigint PRIMARY KEY,user_id uuid,stage text,legal_hold boolean NOT NULL DEFAULT FALSE,retention_until date,anonymized_at timestamptz,resume_storage_key text,
      applicant_email text,first_name text,last_name text,phone text,city text,timezone text,resume_url text,cover_letter text,profile_snapshot jsonb,preferred_location_ids bigint[],languages text[],updated_at timestamptz,screener_answers jsonb);
    CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
    CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
    CREATE TABLE businesses(cover_image_url text,cover_photo_url text,logo_url text);
    CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
    CREATE TABLE marketplace_products(product_image_url text);
    CREATE TABLE qr_codes(logo_url text);
    CREATE TABLE support_conversation_messages(attachment_url text);
    CREATE TABLE career_application_events(application_id bigint,note text);
    CREATE TABLE career_interviews(id bigint,application_id bigint,notes text,location text);
    CREATE SCHEMA careers_private;CREATE TABLE careers_private.career_eeo_responses(application_id bigint);
    CREATE TABLE career_guest_apply_requests(application_id bigint);
    CREATE TABLE career_message_threads(application_id bigint);
    CREATE TABLE career_ai_match_scores(application_id bigint);
    CREATE TABLE career_interview_notes(interview_id bigint);
    CREATE TABLE career_interview_proposals(application_id bigint,candidate_message text,notes text,location text);`);
  await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/779_storage_deletion_queue.sql'),'utf8'));
  await q('INSERT INTO users VALUES($1,TRUE,NULL,NULL)',[user]);
  db.query.mockImplementation(q);db.connect.mockResolvedValue(client);
  const options={uploadImpl:async k=>{objects.add(k);return k;},generateKeyImpl:()=>key,enqueueDeletion:cleanup.enqueueStorageDeletion,refreshReservation:cleanup.refreshStagedUploadReservation,transaction:trans};
  await profile.saveResume(db,user,file,options);
  const snap=await trans(db,async c=>{await refs.lockActiveUser(c,user);const s=await refs.loadResumeSnapshotProfile(c,user);
    await c.query("INSERT INTO career_applications(id,user_id,stage,legal_hold,retention_until,resume_storage_key) VALUES(1,$1,'hired',FALSE,CURRENT_DATE-1,$2),(2,NULL,'hired',TRUE,CURRENT_DATE-1,$2)",[user,s.resume_storage_key]);return s;});
  expect(snap.resume_storage_key).toBe(key);
  await trans(db,c=>profile.deleteResume(c,user,{enqueueDeletion:cleanup.enqueueStorageDeletion}));
  await pg.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  storage.deleteFile.mockImplementation(async k=>objects.delete(k));
  expect(await cleanup.processStorageDeletionQueue()).toMatchObject({kept:1,deleted:0});
  await trans(db,c=>retention.anonymizeApplication(c,1)); // other held ref survives.
  expect((await q('SELECT COUNT(*)::int AS n FROM storage_deletion_queue')).rows[0].n).toBe(0);
  expect(await trans(db,c=>retention.anonymizeApplication(c,2))).toMatchObject({anonymized:false});
  expect(objects.has(key)).toBe(true);
  // Synthetic lawful hold release, existing unlink/expiry operation; no actual legal action.
  await q('UPDATE career_applications SET legal_hold=FALSE WHERE id=2');
  expect(await trans(db,c=>retention.anonymizeApplication(c,2))).toMatchObject({anonymized:true});
  await pg.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  expect(await cleanup.processStorageDeletionQueue()).toMatchObject({deleted:1,kept:0});
  expect(objects.has(key)).toBe(false);
  const uncertain=old;
  await expect(profile.saveResume(db,user,file,{...options,generateKeyImpl:()=>uncertain,transaction:async(d,fn)=>{await trans(d,fn);await q("UPDATE storage_deletion_queue SET reason='career_resume_deleted',not_before=NOW()+INTERVAL '10 days' WHERE storage_key=$1",[uncertain]);throw Error('lost acknowledgement');}})).rejects.toThrow('lost acknowledgement');
  const persisted=(await q('SELECT resume_storage_key FROM career_profiles WHERE user_id=$1',[user])).rows[0];
  expect(persisted.resume_storage_key).toBe(uncertain);
  expect((await q("SELECT reason,(not_before>NOW()+INTERVAL '9 days') AS untouched FROM storage_deletion_queue WHERE storage_key=$1",[uncertain])).rows[0]).toEqual({reason:'career_resume_deleted',untouched:true});
  await pg.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  expect(await cleanup.processStorageDeletionQueue()).toMatchObject({kept:1,deleted:0});
  expect(objects.has(uncertain)).toBe(true);
  const failed='career-resumes/'+user+'/rollback.pdf';
  await expect(profile.saveResume(db,user,file,{...options,generateKeyImpl:()=>failed,transaction:async(d,fn)=>trans(d,async c=>{await fn(c);throw Error('rollback');})})).rejects.toThrow('rollback');
  await pg.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  expect(await cleanup.processStorageDeletionQueue()).toMatchObject({deleted:1});
  expect(objects.has(failed)).toBe(false);expect(objects.has(uncertain)).toBe(true);
  const privacy=require('../services/careers/privacy');
  for(const name of ['career_profile_share_events','career_profile_facts','career_profile_mutes','career_fact_disputes','career_invitations','career_saved_jobs','career_employer_follows','career_job_alerts','career_profile_screener_defaults','career_profile_work_history','career_profile_education','career_profile_licenses','career_calendar_connections','career_calendar_oauth_states','career_interview_availability','career_talent_shortlist_members','career_candidate_alert_hits','career_onboarding_runs','career_eor_assignments'])
    await pg.exec('CREATE TABLE '+name+'(user_id uuid)');
  await pg.exec('CREATE TABLE career_profile_access_log(subject_user_id uuid)');
  for(const name of ['career_company_reviews','career_company_answers','career_company_questions','career_salary_reports'])await pg.exec('CREATE TABLE '+name+'(author_user_id uuid)');
  for(const name of ['career_company_review_reports','career_message_reports'])await pg.exec('CREATE TABLE '+name+'(reporter_user_id uuid)');
  await pg.exec('CREATE TABLE career_opening_reports(reporter_user_id uuid,reporter_ip_hash text);CREATE TABLE career_messages(sender_user_id uuid);CREATE TABLE career_referral_codes(user_id uuid,disabled_at timestamptz);CREATE TABLE career_background_checks(user_id uuid,invitation_url text)');
  await q("INSERT INTO career_applications(id,user_id,stage,legal_hold,retention_until,resume_storage_key) VALUES(3,$1,'hired',TRUE,CURRENT_DATE-1,$2)",[user,uncertain]);
  const expired='career-resumes/'+user+'/expired.pdf';objects.add(expired);
  await q("INSERT INTO career_applications(id,user_id,stage,legal_hold,retention_until,resume_storage_key) VALUES(4,$1,'rejected',FALSE,CURRENT_DATE-1,$2)",[user,expired]);
  const outcome=await trans(db,c=>privacy.erase(c,user));
  expect(outcome.careers).toMatchObject({held:1,anonymized:1,files:1});
  expect((await q('SELECT user_id,legal_hold,resume_storage_key FROM career_applications WHERE id=3')).rows[0]).toEqual({user_id:null,legal_hold:true,resume_storage_key:uncertain});
  expect((await q('SELECT resume_storage_key FROM career_applications WHERE id=4')).rows[0].resume_storage_key).toBeNull();
  expect((await q('SELECT resume_storage_key FROM career_profiles WHERE user_id=$1',[user])).rows).toEqual([]);
  await pg.exec("UPDATE storage_deletion_queue SET not_before=NOW()-INTERVAL '1 hour'");
  expect(await cleanup.processStorageDeletionQueue()).toMatchObject({deleted:1});
  expect(objects.has(expired)).toBe(false);expect(objects.has(uncertain)).toBe(true);

 }finally{await pg.close();}
},30000);
