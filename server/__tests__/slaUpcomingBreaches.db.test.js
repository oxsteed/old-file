'use strict';
// Real PostgreSQL proof of the exact scoped controller query. This suite
// uses only a randomly named schema in an explicitly disposable loopback DB.
const raw=process.env.STATEMENT_TEST_DATABASE_URL||process.env.SLA_PRESENTATION_TEST_DATABASE_URL;
if(raw){const parsed=new URL(raw);if(!['127.0.0.1','localhost'].includes(parsed.hostname)||!['/credit_statement_test','/support_sla_read_test'].includes(parsed.pathname)||![...parsed.searchParams.keys()].every(k=>k==='sslmode'))throw Error('Disposable database required');}
const run=raw?describe:describe.skip;
const {mockQuery,resetMocks}=require('./setup');
const {Pool}=jest.requireActual('pg');
const {randomUUID}=require('crypto');
const controller=require('../controllers/slaMetricsController');
const {getSupportAreas}=require('../services/supportAreaService');
run('business upcoming breaches SQL',()=>{
  let pool,client;
  const schema='sla_upcoming_'+randomUUID().replaceAll('-','');
  beforeAll(async()=>{
    pool=new Pool({connectionString:raw,max:1});client=await pool.connect();
    await client.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}; SET TIME ZONE 'America/New_York';
      CREATE TABLE support_conversations(
        id int PRIMARY KEY,business_id int,subject text,priority text,status text,agent_id int,
        first_response_at timestamp,resolved_at timestamp,sla_first_response_target timestamp,sla_resolution_target timestamp
      );
      CREATE TABLE support_agents(id int PRIMARY KEY,user_id uuid);
      CREATE TABLE users(id uuid PRIMARY KEY,first_name text,last_name text,email text);`);
    // Explicit future/past deadlines for each individual obligation.
    await client.query(`INSERT INTO support_conversations VALUES
      (1,42,'Upcoming response','normal','open',NULL,NULL,NULL,(NOW() AT TIME ZONE 'UTC')+interval '30 min',(NOW() AT TIME ZONE 'UTC')-interval '10 min'),
      (2,42,'Answered, upcoming resolution','normal','in_progress',NULL,(NOW() AT TIME ZONE 'UTC')-interval '5 min',NULL,(NOW() AT TIME ZONE 'UTC')+interval '5 min',(NOW() AT TIME ZONE 'UTC')+interval '60 min'),
      (3,42,'Past only','normal','open',NULL,NULL,NULL,(NOW() AT TIME ZONE 'UTC')-interval '1 min',(NOW() AT TIME ZONE 'UTC')-interval '2 min'),
      (4,42,'Answered and distant resolution','normal','in_progress',NULL,(NOW() AT TIME ZONE 'UTC'),NULL,(NOW() AT TIME ZONE 'UTC')+interval '2 min',(NOW() AT TIME ZONE 'UTC')+interval '3h'),
      (5,42,'Resolved despite open flag','normal','open',NULL,(NOW() AT TIME ZONE 'UTC'),(NOW() AT TIME ZONE 'UTC'),(NOW() AT TIME ZONE 'UTC')+interval '15 min',(NOW() AT TIME ZONE 'UTC')+interval '20 min'),
      (6,42,'Terminal','normal','resolved',NULL,NULL,NULL,(NOW() AT TIME ZONE 'UTC')+interval '15 min',(NOW() AT TIME ZONE 'UTC')+interval '20 min'),
      (7,42,'Merged','normal','merged',NULL,NULL,NULL,(NOW() AT TIME ZONE 'UTC')+interval '15 min',(NOW() AT TIME ZONE 'UTC')+interval '20 min'),
      (8,43,'Other business','normal','open',NULL,NULL,NULL,(NOW() AT TIME ZONE 'UTC')+interval '15 min',(NOW() AT TIME ZONE 'UTC')+interval '20 min'),
      (9,42,'Legacy unknown','normal','open',NULL,NULL,NULL,NULL,NULL),
      (10,42,'Both upcoming','normal','open',NULL,NULL,NULL,(NOW() AT TIME ZONE 'UTC')+interval '20 min',(NOW() AT TIME ZONE 'UTC')+interval '40 min'),
      (11,42,'Past reply, upcoming resolution','normal','open',NULL,NULL,NULL,(NOW() AT TIME ZONE 'UTC')-interval '1h',(NOW() AT TIME ZONE 'UTC')+interval '90 min'),
      (12,42,'Awaiting guest verification','normal','pending_verification',NULL,NULL,NULL,(NOW() AT TIME ZONE 'UTC')+interval '10 min',(NOW() AT TIME ZONE 'UTC')+interval '20 min');`);
  });
  afterAll(async()=>{if(client){await client.query('SET search_path TO public');await client.query(`DROP SCHEMA ${schema} CASCADE`);client.release();}await pool?.end();});
  test('public area target uses the exact canonical SQL, including platform override and safety cap',async()=>{
    await client.query(`CREATE TABLE support_platform_sla_overrides(area text, priority text, claim_minutes int, first_response_minutes int, resolution_hours int);
      CREATE TABLE support_sla_targets(business_id int, priority text, first_response_target_minutes int,resolution_target_hours int,active boolean);`);
    const migration=require('fs').readFileSync(require('path').join(__dirname,'../migrations/20270101113010_support_sla_lifecycle.sql'),'utf8');
    await client.query(migration.slice(0,migration.indexOf('CREATE OR REPLACE FUNCTION materialize_support_sla_cycle')));
    await client.query(`INSERT INTO support_platform_sla_overrides VALUES ('technical','normal',30,90,24),('safety','high',60,999,24);
      INSERT INTO support_sla_targets VALUES(42,'normal',15,24,TRUE);`);
    const {areas}=await getSupportAreas((sql,params)=>sql.includes('support_sla_policy')?client.query(sql,params):Promise.resolve({rows:[]}));
    expect(areas.find(a=>a.id==='technical').slaHours.normal).toBe(1.5);
    expect(areas.find(a=>a.id==='technical').firstReplyMinutes.normal).toBe(90);
    expect(areas.find(a=>a.id==='safety').slaHours.high).toBe(2);
    expect(areas.find(a=>a.id==='business').slaHours.normal).toBe(48);
    expect(areas.find(a=>a.id==='general').slaHours.normal).toBe(24);
  });
  test('future window selects only active obligations, nulls irrelevant fields and sorts by next actual breach',async()=>{
    resetMocks();
    mockQuery.mockImplementation((sql,params)=>client.query(sql,params));
    const res={status:jest.fn().mockReturnThis(),json:jest.fn()};
    await controller.getUpcomingBreaches({params:{businessId:'42'},query:{hours:'2'},user:{id:randomUUID(),role:'super_admin'}},res);
    expect(res.status).not.toHaveBeenCalled();
    const entries=res.json.mock.calls[0][0].data;
    expect(entries.map(x=>x.id)).toEqual([10,1,2,11]);
    const map=Object.fromEntries(entries.map(x=>[x.id,x]));
    expect(map[1].hours_to_resolution_breach).toBeNull();
    expect(map[2].hours_to_first_response_breach).toBeNull();
    expect(map[11].hours_to_first_response_breach).toBeNull();
    for(const result of entries)for (const key of ['hours_to_first_response_breach','hours_to_resolution_breach'])if(result[key]!=null){expect(Number(result[key])).toBeGreaterThan(0);expect(Number(result[key])).toBeLessThanOrEqual(2);}
  });
});
