'use strict';
const {resetMocks}=require('./setup');
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../services/webPushService',()=>({sendToUser:jest.fn().mockResolvedValue({sent:0})}));
jest.mock('../services/mobilePushService',()=>({isConfigured:()=>false}));
const {userContactColumns,generateUserId}=require('../security/contactFields');
const {sendEmail}=require('../utils/email');
const {notifyUser}=require('../services/careers/notify');
const {buildResumePdf}=require('../services/careers/marketplace/resume');
const {notifyFollowers}=require('../services/careers/marketplace/seeker');
const id=generateUserId(),otherId=generateUserId(),email='worker@example.test';
const contact=userContactColumns(id,{email,phone:'+15550100000'});
const other=userContactColumns(otherId,{email:'other@example.test',phone:null});
beforeEach(()=>{resetMocks();sendEmail.mockClear();sendEmail.mockResolvedValue({success:true});});
const notice={userId:id,type:'career_application_received',params:{openingTitle:'Fixture'},deliveryKey:'fixture-key'};
async function flush(){for(let i=0;i<3;i++) await new Promise(r=>setImmediate(r));}
test.each(['allowed','off','corrupt','disabled','replay'])('career email %s requires current AAD only after fresh in-app + preference',async mode=>{
 const query=jest.fn(async sql=>{
  if(sql.includes('INSERT INTO notifications'))return {rowCount:mode==='replay'?0:1};
  if(sql.includes('notification_preferences'))return {rows:[{email_notifications:mode!=='off'}]};
  if(sql.includes('email_encrypted'))return {rows:[{...contact,email:'legacy@example.test',...(mode==='corrupt'?{email_encrypted:other.email_encrypted}:{})}]};
  if(sql.includes('FROM users'))return {rows:[{id,preferred_language:'en'}]};
  throw Error('unexpected SQL');
 });
 const r=await notifyUser({query},{...notice,email:mode!=='disabled'}); await flush();
 expect(r.inserted).toBe(mode!=='replay');
 expect(query.mock.calls[0][0]).not.toMatch(/u\.email\b/);
 const lookup=query.mock.calls.filter(([s])=>s.includes('email_encrypted'));
 expect(lookup).toHaveLength(['allowed','corrupt'].includes(mode)?1:0);
 if(mode==='allowed'){expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({to:email}));expect(lookup[0][0]).toContain('deleted_at IS NULL');expect(lookup[0][1]).toEqual([id]);}
 else expect(sendEmail).not.toHaveBeenCalled();
});
test('resume contact is optional; no plaintext read or decrypt for excluded contact, corrupted requested contact fails before rendering',async()=>{
 const stop=Error('fixture stops before PDF renderer');
 const omitted={query:jest.fn().mockResolvedValueOnce({rows:[{id,first_name:'Fixture',last_name:'Worker'}]}).mockRejectedValueOnce(stop)};
 await expect(buildResumePdf(omitted,id,{includeContact:false})).rejects.toBe(stop);
 expect(omitted.query.mock.calls[0][0]).not.toMatch(/email|phone/);
 const corrupt={query:jest.fn().mockResolvedValueOnce({rows:[{...contact,email_encrypted:other.email_encrypted}]})};
 await expect(buildResumePdf(corrupt,id,{includeContact:true})).rejects.toBeTruthy();
 expect(corrupt.query).toHaveBeenCalledTimes(1);
 expect(corrupt.query.mock.calls[0][0]).toContain('email_encrypted');expect(corrupt.query.mock.calls[0][0]).not.toMatch(/\bemail\b|\bphone\b/);
});
test.each([false,true])('follower fanout preserves scoped recipients and cursor; corrupt contact does not advance (%s)',async corrupt=>{
 const openingId=generateUserId(),key='fixture-notification-key';
 const db={query:jest.fn(async sql=>{
  if(sql.includes('DELETE FROM career_follow_notify_progress'))return {rows:[]};
  if(sql.includes('FROM career_openings o'))return {rows:[{id:openingId,title:'Fixture',business_id:null,employer_type:'platform',employer_name:'OxSteed'}]};
  if(sql.includes('SELECT last_user_id'))return {rows:[]};
  if(sql.includes('FROM career_employer_follows f'))return {rows:[{user_id:id,preferred_language:'en',...contact,...(corrupt?{email_encrypted:other.email_encrypted}:{})}]};
  if(sql.includes('INSERT INTO notifications'))return {rows:[{user_id:id,id:1,delivery_key:key}]};
  if(sql.includes('INSERT INTO career_email_outbox'))return {rowCount:1};
  if(sql.includes('INSERT INTO career_follow_notify_progress'))return {rows:[]};
  if(sql.includes('UPDATE career_email_outbox'))return {rows:[]};
  return {rows:[]};
 })};
 if(corrupt) await expect(notifyFollowers(db)).rejects.toBeTruthy();
 else await expect(notifyFollowers(db)).resolves.toMatchObject({notified:1});
 const selected=db.query.mock.calls.find(([s])=>s.includes('FROM career_employer_follows f'));
 expect(selected[0]).toContain('u.deleted_at IS NULL'); expect(selected[0]).not.toMatch(/u\.email\b/);
 const outbox=db.query.mock.calls.find(([s])=>s.includes('INSERT INTO career_email_outbox'));
 const cursor=db.query.mock.calls.find(([s])=>s.includes('INSERT INTO career_follow_notify_progress'));
 if(corrupt){expect(outbox).toBeUndefined();expect(cursor).toBeUndefined();}
 else {expect(outbox[1][6]).toEqual([email]);expect(cursor[1]).toEqual([openingId,id]);}
});
test('authenticated application refuses corrupt account before storing its contact snapshot',async()=>{
 const {applyAsUser}=require('../services/careers/applications');
 const opening={id:generateUserId(),is_accepting:true,country_code:'US',location_ids:[]};
 const query=jest.fn(async(sql)=>{
   if(sql.includes('growth_subject_eligibility'))return{rows:[{}]};
   if(sql.includes('pg_advisory_xact_lock'))return{rows:[{}]};
   if(sql.includes('COUNT(*)::int AS n FROM career_applications'))return{rows:[{n:0}]};
   if(sql.includes('career_screener_questions'))return{rows:[]};
   if(sql.includes('FROM users')&&sql.includes('email_encrypted'))return{rows:[{...contact,email_encrypted:other.email_encrypted}]};
   throw Error('Unexpected query after corrupt snapshot');
 });
 await expect(applyAsUser({query},{opening,user:{id},body:{authorized_to_work:true,needs_sponsorship:false}})).rejects.toBeTruthy();
 expect(query).toHaveBeenCalledTimes(5);
 const accountRead=query.mock.calls[4];expect(accountRead[0]).toContain('deleted_at IS NULL');expect(accountRead[0]).toContain('FOR SHARE');
 expect(accountRead[0]).not.toMatch(/\bemail\b|\bphone\b/);expect(accountRead[1]).toEqual([id]);
 expect(query.mock.calls.some(([sql])=>sql.includes('INSERT INTO career_applications'))).toBe(false);
});
test('EOR skips irrelevant contact reads and rejects corrupt worker email before assignment or provider call',async()=>{
 const {handlers}=require('../services/careers/onboardingRun');
 const query=jest.fn().mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{...contact,email_encrypted:other.email_encrypted}]});
 expect(await handlers.eor_enrollment({query},{employer_model:'direct',user_id:id})).toMatchObject({status:'skipped'});expect(query).not.toHaveBeenCalled();
 await expect(handlers.eor_enrollment({query},{employer_model:'oxsteed_eor',application_id:1,user_id:id})).rejects.toBeTruthy();
 expect(query).toHaveBeenCalledTimes(2);expect(query.mock.calls[1][0]).toContain('email_encrypted');expect(query.mock.calls[1][0]).not.toMatch(/\bemail\b/);expect(query.mock.calls[1][1]).toEqual([id]);
});
test.each(['verified','unverified','wrong-aad','stale-address'])('strict guest résumé claim %s rechecks locked canonical contact before binding',async mode=>{
 const {claimGuestApplications}=require('../services/careers/applications');
 const query=jest.fn(async sql=>{
   if(sql.includes('FROM users')&&sql.includes('FOR SHARE'))return{rows:[{...contact,email_verified:mode!=='unverified',...(mode==='wrong-aad'?{email_encrypted:other.email_encrypted}:{})}]};
   if(sql.includes('UPDATE career_applications SET user_id'))return{rows:[]};
   return{rows:[]};
 });
 const pool={query,connect:async()=>({query,release(){}})};
 await expect(claimGuestApplications(pool,{id,email:mode==='stale-address'?'stale@example.test':email,email_verified:true})).resolves.toBe(0);
 const locked=query.mock.calls.find(([s])=>s.includes('FROM users'));
 expect(locked[0]).toContain('email_encrypted');expect(locked[0]).toContain('email_blind_index');expect(locked[0]).not.toMatch(/\bemail\b/);
 expect(locked[0]).toContain('FOR SHARE');expect(locked[1]).toEqual([id]);
 const mutation=query.mock.calls.find(([s])=>s.includes('UPDATE career_applications SET user_id'));
 if(mode==='verified'){expect(mutation[1]).toEqual([id,email]);expect(mutation[0]).toContain('user_id IS NULL');expect(mutation[0]).toContain('anonymized_at IS NULL');}
 else expect(mutation).toBeUndefined();
});
