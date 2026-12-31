const {mockQuery,resetMocks}=require('./setup');
jest.mock('../services/notificationService',()=>({sendBulkNotification:jest.fn().mockImplementation(async ({userIds})=>({sent:userIds.length,failed:0}))}));
const {sendBulkNotification}=require('../services/notificationService');
const {scoreAndMatch}=require('../services/matchService');
const job={id:'fixture-job',location_lat:0,location_lng:0,category_id:1,requirements:[]};
beforeEach(()=>{resetMocks();jest.clearAllMocks();});
test('failed matching is explicitly unsuccessful rather than zero matches',async()=>{
 mockQuery.mockRejectedValueOnce(Error('Fixture DB unavailable'));
 expect(await scoreAndMatch(job)).toEqual({total:null,notified:null,status:'failed'});
 expect(sendBulkNotification).not.toHaveBeenCalled();
});
test('zero distance is scored as nearby and a genuine empty result succeeds',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{user_id:'helper',distance_miles:0,has_category_skill:true}]}).mockResolvedValueOnce({rows:[]});
 expect(await scoreAndMatch(job)).toMatchObject({total:1,notified:1,status:'complete'});
 expect(JSON.parse(mockQuery.mock.calls[1][1][3]).distance).toBe(30);
 expect(sendBulkNotification).toHaveBeenCalledWith(expect.objectContaining({userIds:['helper']}));
 mockQuery.mockResolvedValueOnce({rows:[]});
 expect(await scoreAndMatch(job)).toEqual({total:0,notified:0,status:'complete'});
});
const modulePath=process.env.PGLITE_MODULE;
(modulePath?test:test.skip)('PostgreSQL executes matcher SELECT with double-precision distance; synthetic geographic functions model in/out-of-range',async()=>{
 const {PGlite}=require(modulePath),db=new PGlite();
 try{
  await db.exec(`
   CREATE DOMAIN geography AS text;
   CREATE FUNCTION ST_MakePoint(double precision,double precision) RETURNS text LANGUAGE SQL IMMUTABLE AS 'SELECT $1::text';
   CREATE FUNCTION ST_SetSRID(text,integer) RETURNS text LANGUAGE SQL IMMUTABLE AS 'SELECT $1';
   CREATE FUNCTION ST_Distance(geography,geography) RETURNS double precision LANGUAGE SQL IMMUTABLE AS 'SELECT abs($1::text::double precision)*1609.34';
   CREATE FUNCTION ST_DWithin(geography,geography,double precision) RETURNS boolean LANGUAGE SQL IMMUTABLE AS 'SELECT ST_Distance($1,$2)<=$3';
   CREATE TABLE users(id text PRIMARY KEY,deleted_at timestamptz,is_active bool,email_verified bool,onboarding_completed bool,role text);
   INSERT INTO users VALUES('near',null,true,true,true,'helper'),('far',null,true,true,true,'helper'),('hidden',null,true,true,true,'helper');
   CREATE TABLE helper_profiles(user_id text,tier text,avg_rating numeric,completed_jobs_count int,response_time_hours numeric,is_available_now bool,is_licensed bool,is_insured bool,is_background_checked bool,service_lat numeric,service_lng numeric,service_radius_miles int,is_listed bool,is_hidden_by_admin bool);
   INSERT INTO helper_profiles VALUES('near','pro',4,10,1,true,true,true,true,0,1,10,true,false),('far','pro',4,10,1,true,true,true,true,0,60,10,true,false),('hidden','pro',4,10,1,true,true,true,true,0,1,10,false,true);
   CREATE TABLE helper_skills(user_id text,category_id int);
   INSERT INTO helper_skills VALUES('near',1);
   CREATE TABLE job_matches(job_id text,helper_id text,match_score numeric,score_breakdown jsonb,UNIQUE(job_id,helper_id));
  `);
  mockQuery.mockImplementation((sql,args)=>db.query(sql,args));
  expect(await scoreAndMatch(job)).toMatchObject({status:'complete',total:1});
  expect((await db.query('SELECT helper_id FROM job_matches')).rows).toEqual([{helper_id:'near'}]);
  expect(sendBulkNotification).toHaveBeenCalledWith(expect.objectContaining({userIds:['near']}));
 }finally{await db.close();}
},30000);

test('matching reports delivery failure rather than promising a push',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{user_id:'helper',distance_miles:0}]}).mockResolvedValueOnce({rows:[]});
 sendBulkNotification.mockRejectedValueOnce(Error('synthetic failed notification'));
 expect(await scoreAndMatch(job)).toEqual({total:1,notified:0,status:'notification_failed'});
});
