'use strict';

const crypto = require('crypto');
const schema = `mreg_sla_${crypto.randomBytes(6).toString('hex')}`;
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('fixtures require the disposable statement test database');
  }
  target.searchParams.set('options', `-c search_path=${schema},public`);
  process.env.DATABASE_URL = target.toString();
}
jest.unmock('pg');
jest.unmock('../db');

const db = require('../db');
const registry = require('../analytics/metricsRegistry');

const describeDb = url ? describe : describe.skip;

describeDb('stored-deadline SLA reporting and evidence', () => {
  const {buildMetricSql}=require('../analytics/queryBuilder');
  const {metricEvidenceSql}=require('../analytics/metricEvidence');
  const report={metric:'sla_first_response_compliance_pct',dimensions:[],period:'30d',filters:{businessId:1}};
  beforeAll(async()=>{
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`CREATE TABLE ${schema}.support_conversations (
      id SERIAL PRIMARY KEY,business_id INTEGER,priority TEXT DEFAULT 'normal',status TEXT DEFAULT 'open',
      created_at TIMESTAMPTZ DEFAULT NOW(),reopened_at TIMESTAMPTZ,guest_verified_at TIMESTAMPTZ,
      first_response_at TIMESTAMPTZ,resolved_at TIMESTAMPTZ,sla_first_response_target TIMESTAMPTZ,
      sla_resolution_target TIMESTAMPTZ,sla_first_response_breached boolean default false,
      sla_resolution_breached boolean default false)`);
    await db.query(`CREATE TABLE ${schema}.support_sla_targets(business_id integer,priority text,first_response_target_minutes int,resolution_target_hours int,active boolean)`);
    await db.query(`INSERT INTO support_sla_targets VALUES (1,'normal',480,72,true)`);
    await db.query(`INSERT INTO support_conversations
      (business_id,status,created_at,first_response_at,resolved_at,sla_first_response_target,sla_resolution_target,sla_first_response_breached)
      VALUES
      (1,'open',NOW()-interval '5 hours',NULL,NULL,NULL,NULL,false),
      (1,'open',NOW()-interval '2 hours',NOW()-interval '90 minutes',NULL,NULL,NULL,false),
      (1,'open',NOW()-interval '1 hour',NULL,NULL,NOW()+interval '2 hours',NOW()+interval '4 hours',false),
      (1,'open',NOW()-interval '1 hour',NULL,NULL,NOW()-interval '30 minutes',NOW()+interval '4 hours',false),
      (1,'resolved',NOW()-interval '2 hours',NOW()-interval '90 minutes',NOW()-interval '1 hour',NOW()-interval '80 minutes',NOW()-interval '30 minutes',true),
      (1,'closed',NOW()-interval '3 hours',NOW()-interval '1 hour',NOW()-interval '30 minutes',NOW()-interval '2 hours',NOW()-interval '1 hour',false),
      (1,'closed',NOW()-interval '3 hours',NULL,NULL,NOW()-interval '2 hours',NOW()-interval '1 hour',false),
      (1,'merged',NOW()-interval '2 hours',NULL,NULL,NOW()-interval '1 hour',NOW()-interval '1 hour',false),
      (2,'open',NOW()-interval '2 hours',NULL,NULL,NOW()-interval '1 hour',NOW()-interval '1 hour',false)`);
    // A new cycle is in the reporting window even though original creation
    // is old; old timestamps preceding that cycle do not satisfy it.
    await db.query(`INSERT INTO support_conversations(business_id,status,created_at,reopened_at,first_response_at,sla_first_response_target)
      VALUES(1,'open',NOW()-interval '60 days',NOW()-interval '2 hours',NOW()-interval '1 day',NOW()-interval '1 hour')`);
  });
  afterAll(async()=>{await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);await db.end();});
  test('configured and fallback deadlines cannot retroactively certify a legacy conversation',async()=>{
    const query=buildMetricSql(report);const row=(await db.query(query.text,query.params)).rows[0];
    expect(row).toMatchObject({compliance_pct:33.3,met:1,eligible:3,pending:1,unknown:4});
    await db.query('UPDATE support_sla_targets SET first_response_target_minutes=1');
    expect((await db.query(query.text,query.params)).rows[0]).toEqual(row);
  });
  test('underlying evidence is exactly the eligible cohort, including late terminal milestones',async()=>{
    const query=metricEvidenceSql(report,{global:true},registry,{});const {rows}=await db.query(query.text,query.params);
    expect(rows).toHaveLength(3);
    expect(rows.filter(r=>r.met)).toHaveLength(1);
    expect(rows.every(r=>r.business_id===1&&r.target_at!=null)).toBe(true);
    expect(rows.some(r=>r.first_response_at!=null&&!r.met)).toBe(true);
  });
  test('resolution excludes pending/unknown, actual late completions violate regardless of delivery flag',async()=>{
    const {rows:[r]}=await db.query(`SELECT ${registry.slaReportColumnsSql('resolution','resolution')} FROM support_conversations sc WHERE sc.business_id=1 AND status<>'merged'`);
    expect(r).toMatchObject({resolution_met:1,resolution_violated:1,resolution_pending:2,resolution_unknown:4,resolution_compliance:'50.00'});
  });
  test('empty eligible cohort reports null compliance, not 100%',async()=>{
    const query=buildMetricSql({...report,filters:{businessId:999}});expect((await db.query(query.text,query.params)).rows[0]).toMatchObject({compliance_pct:null,met:0,eligible:0,pending:0,unknown:0});
  });
  test('privacy deadline buckets are disjoint, sorted by actual authoritative deadline',async()=>{
    await db.query(`CREATE TABLE ${schema}.ccpa_data_requests(status text,due_at timestamptz)`);
    await db.query(`INSERT INTO ccpa_data_requests VALUES ('pending',NOW()-interval '1 day'),('processing',NOW()+interval '1 day'),('pending',NOW()+interval '7 days'),('completed',NOW()-interval '2 days')`);
    const {rows:[r]}=await db.query(require('../analytics/privacyDeadlineReporting').privacyDeadlineCountsSql);
    expect(r).toEqual({overdue:1,due_soon:1,on_track:1});
  });
  test('actual admin/business SLA read handlers share eligibility and completed-only duration',async()=>{
    await db.query(`ALTER TABLE support_conversations ADD COLUMN agent_id uuid,ADD COLUMN customer_id uuid,ADD COLUMN subject text,ADD COLUMN guest_name text,ADD COLUMN updated_at timestamptz DEFAULT NOW()`);
    await db.query(`CREATE TABLE support_agents(id uuid,employer_id uuid,status text,department text)`);
    await db.query(`CREATE TABLE support_employers(id uuid,kind text,business_id int)`);
    await db.query(`CREATE TABLE users(id uuid,first_name text,last_name text,email text)`);
    const res={json:value=>{res.body=value;},status:code=>{res.code=code;return res;}};
    // Exact route handler: the ordinary route authorization is independently tested
    // in supportRoutes.test.js. Synthetic data never includes real contact records.
    const route=require('../routes/support').stack.find(layer=>layer.route?.path==='/sla'&&layer.route.methods.get).route.stack.at(-1).handle;
    await route({query:{},user:{role:'super_admin'}},res,error=>{throw error;});
    expect(res.body.stats).toMatchObject({overall_compliance:25,compliance_met:1,compliance_eligible:4,compliance_pending:1,compliance_unknown:4,avg_first_response_minutes:60,avg_resolution_hours:1.8});
    expect(res.body.trend.reduce((sum,day)=>sum+day.eligible,0)).toBe(4);
    expect(res.body.departments[0]).toMatchObject({eligible:4,met:1,unknown:4,pending:1});
    const business=require('../controllers/slaMetricsController');
    await business.getSLADashboard({params:{businessId:1},user:{role:'super_admin'},query:{}},res);
    expect(res.body.data).toMatchObject({first_response_met:1,first_response_violated:2,first_response_pending:1,first_response_unknown:4,first_response_compliance:'33.33'});
  });
  test('business performance never trusts a stale cached SLA percentage',async()=>{
    await db.query(`CREATE TABLE business_daily_metrics(business_id int,metric_date date,total_conversations_created int,total_conversations_resolved int,avg_first_response_seconds int,avg_resolution_seconds int,avg_csat_score numeric,sla_first_response_compliance numeric,sla_resolution_compliance numeric,queue_length_avg numeric,avg_wait_time_seconds numeric,queue_length_peak int)`);
    await db.query(`INSERT INTO business_daily_metrics VALUES(1,CURRENT_DATE,8,2,1,1,4,1,1,0,0,0)`);
    const res={json:value=>{res.body=value;},status:code=>{res.code=code;return res;}};
    await require('../controllers/performanceAnalyticsController').getBusinessMetrics({params:{businessId:1},query:{},user:{role:'super_admin'}},res);
    expect(res.body.data.summary).toMatchObject({sla_first_response_compliance:'0.33',sla_resolution_compliance:'0.50'});
  });
  test('active case with contradictory historical resolution is not marked compliant',async()=>{
    await db.query(`INSERT INTO support_conversations(business_id,status,created_at,resolved_at,sla_resolution_target) VALUES(3,'open',NOW()-interval '2 hours',NOW()-interval '1 hour',NOW()+interval '1 hour')`);
    const {rows:[r]}=await db.query(`SELECT ${registry.slaReportColumnsSql('resolution','resolution')} FROM support_conversations sc WHERE business_id=3`);
    expect(r).toMatchObject({resolution_met:0,resolution_violated:0,resolution_pending:0,resolution_unknown:1,resolution_compliance:null});
  });
  test('old stored snapshot definition is not silently rendered as current compliance',async()=>{
    const snapshots=require('../analytics/metricSnapshots');
    const metric='sla_first_response_compliance_pct';
    const fake={query:async()=>({rows:[
      {date:'2026-12-29',dimension_key:'',value:'100',components:{eligible:1,met:1},definition_hash:'obsolete',computed_at:'2026-12-30T00:00:00Z'},
      {date:'2026-12-30',dimension_key:'',value:'50',components:{eligible:2,met:1},definition_hash:snapshots.definitionHash(metric),computed_at:'2026-12-31T00:00:00Z'}
    ]})};
    const trend=await snapshots.readTrend(fake,{global:true},{metric,days:30,today:'2027-01-01'});
    expect(trend.definitionChanged).toBe(true);
    expect(trend.points[0]).toMatchObject({value:null,definitionUnavailable:true});
    expect(trend.points[1]).toMatchObject({value:'50'});
  });
});
