'use strict';
const fs=require('fs'),path=require('path'),{randomUUID}=require('crypto');
const {mockQuery,resetMocks}=require('./setup');
const express=require('express'),request=require('supertest');
let mockFixtureUser;
jest.mock('../middleware/auth',()=>({authenticate:(req,res,next)=>{req.user={id:mockFixtureUser};next();},requireAuth:(req,res,next)=>next()}));
jest.mock('../controllers/customer360Controller',()=>({notifyWatchers:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../growth/emit',()=>({emitDomainEvent:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/notificationService',()=>({sendBulkNotification:jest.fn().mockImplementation(async ({userIds})=>({sent:userIds.length,failed:0}))}));
// CI provisions and fully migrates the statement database; local runs may
// instead opt into a dedicated disposable snapshot of the previous migration.
const dedicatedUrl=process.env.PASS6_BOOKINGS_DATABASE_URL;
const url=dedicatedUrl||process.env.STATEMENT_TEST_DATABASE_URL;
if(!url&&process.env.STATEMENT_REQUIRE_DB_TESTS==='true')throw Error('Native bookings DB tests require a disposable database URL');
function assertDisposableUrl(value){
 const u=new URL(value);
 const expected=dedicatedUrl?'/pass6_bookings_test':'/credit_statement_test';
 if(!['postgres:','postgresql:'].includes(u.protocol)||!['127.0.0.1','localhost'].includes(u.hostname)||u.pathname!==expected
   ||[...u.searchParams].some(([key,val])=>key!=='sslmode'||val!=='disable'))
  throw Error('Native bookings fixture requires a loopback disposable database without connection overrides');
}
if(url)assertDisposableUrl(url);
(url?test:test.skip)('native bookings database is disposable and loopback-only',()=>{
 expect(()=>assertDisposableUrl(url)).not.toThrow();
 expect(()=>assertDisposableUrl('postgresql://example.invalid'+new URL(url).pathname)).toThrow();
 expect(()=>assertDisposableUrl('postgresql://localhost/production')).toThrow();
 expect(()=>assertDisposableUrl(url+(url.includes('?')?'&':'?')+'host=example.invalid')).toThrow();
});
(url?test:test.skip)('actual migrated PostgreSQL/PostGIS matcher and skills routes',async()=>{
 const {Client}=jest.requireActual('pg'),db=new Client({connectionString:url});await db.connect();
 await db.query('BEGIN');
 try{
  if(dedicatedUrl)await db.query(fs.readFileSync(path.resolve(__dirname,'../migrations/20261231165700_career_message_read_receipts.sql'),'utf8'));
  const {rows:[schema]}=await db.query(`SELECT EXISTS(
    SELECT 1 FROM information_schema.columns WHERE table_schema='public'
      AND table_name='career_messages' AND column_name='recipient_read_at'
  ) AS has_read_receipt`);
  expect(schema.has_read_receipt).toBe(true);
  const ids=Array.from({length:3},randomUUID);
  for(let i=0;i<ids.length;i++)await db.query(
   `INSERT INTO users(id,email,password_hash,first_name,last_name,role,email_verified,is_active,onboarding_completed)
    VALUES($1,$2,'x',$3,'Fixture',$4,TRUE,TRUE,TRUE)`,[ids[i],ids[i]+'@example.invalid','Pass6'+i,i===0?'customer':'helper']);
  const [owner,near,far]=ids;mockFixtureUser=near;
  const tileSkill='Fixture Tile '+randomUUID(),paintSkill='Fixture Paint '+randomUUID();
  // Away from seeded terrestrial helpers so matcher ranking isn't affected
  // by other suites' synthetic users; all fixture identities are unique.
  const latitude=-75,longitude=Math.random()*340-170;
  await db.query(`INSERT INTO helper_profiles(user_id,service_lat,service_lng,is_listed,completed_jobs_count)
    VALUES($1,$3,$4,true,17),($2,$5,$4,true,2)`,[near,far,latitude,longitude+0.01,latitude+20]);
  const {rows:[category]}=await db.query('SELECT id FROM categories ORDER BY id LIMIT 1');
  await db.query('INSERT INTO helper_skills(user_id,category_id,skill_name) VALUES($1,$2,$3),($1,$2,$4)',[near,category.id,tileSkill,paintSkill]);
  const {rows:[job]}=await db.query(`INSERT INTO jobs(client_id,title,description,status,location_lat,location_lng,location_point,category_id)
    VALUES($1,'Fixture nearby job','Synthetic matcher fixture','published',$3::double precision,$4::double precision,ST_SetSRID(ST_MakePoint($4::double precision,$3::double precision),4326)::geography,$2) RETURNING *`,[owner,category.id,latitude,longitude]);
  resetMocks();mockQuery.mockImplementation((sql,args)=>db.query(sql,args));
  const {scoreAndMatch}=require('../services/matchService');
  const outcome=await scoreAndMatch(job);
  expect(outcome.status).toBe('complete');
  const matches=(await db.query('SELECT helper_id FROM job_matches WHERE job_id=$1',[job.id])).rows.map(r=>r.helper_id);
  expect(matches).toContain(near);expect(matches).not.toContain(far);
  expect(require('../services/notificationService').sendBulkNotification).toHaveBeenCalledWith(expect.objectContaining({userIds:expect.arrayContaining([near])}));
  const app=express();app.use(express.json());app.use('/skills',require('../routes/userSkills'));app.use('/users',require('../routes/users'));
  const {rows:[skill]}=await db.query('SELECT id,name,category FROM skills_lookup WHERE is_active ORDER BY id LIMIT 1');
  const custom='Custom fixture '+randomUUID();
  expect((await request(app).post('/skills').send({skill_name:skill.name,category:skill.category})).status).toBe(201);
  expect((await request(app).post('/skills').send({skill_name:custom})).status).toBe(201);
  const saved=await request(app).get('/skills/me');expect(saved.status).toBe(200);
  expect(saved.body.skills.find(x=>x.skill_name===skill.name).skill_id).toBe(skill.id);
  expect(saved.body.skills.find(x=>x.skill_name===custom).skill_id).toBeNull();
  const search=await request(app).get('/users/helpers/search').query({q:tileSkill});expect(search.status).toBe(200);
  expect(search.body.helpers).toEqual(expect.arrayContaining([expect.objectContaining({id:near,primarySkill:tileSkill})]));
  const profile=await request(app).get('/users/'+near+'/profile');expect(profile.status).toBe(200);expect(profile.body.jobs_completed).toBe(17);
  expect((await request(app).get('/users/'+randomUUID()+'/profile')).status).toBe(404);
  // JOB-021: actual publication handler against migrated PostGIS (the
  // previous native regression inserted its fixture directly, missing this).
  const controller=require('../controllers/jobController');
  app.post('/jobs',(req,res,next)=>{req.user={id:owner,role:'customer'};controller.createJob(req,res,next);});
  app.use(require('../middleware/errorHandler').errorHandler);
  const posted=await request(app).post('/jobs').send({
    title:'Synthetic geocoded garden fence repair',description:'A synthetic fixture garden fence needs replacement including timber and fittings.',
    location_city:'Fixture City',location_country:'US',location_lat:latitude,location_lng:longitude,
    category_id:category.id,currency_code:'USD',budget_type:'fixed',budget_min_cents:10000,budget_max_cents:10000,
  });
  expect(posted.status).toBe(201);
  const {rows:[created]}=await db.query('SELECT location_lat,location_point IS NOT NULL AS has_point FROM jobs WHERE id=$1',[posted.body.id]);
  expect(Number(created.location_lat)).toBe(latitude);expect(created.has_point).toBe(true);
  mockQuery.mockRejectedValueOnce(Error('Synthetic failure'));
  expect(await scoreAndMatch(job)).toEqual({total:null,notified:null,status:'failed'});
 }finally{await db.query('ROLLBACK');await db.end();}
},60000);
