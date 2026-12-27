'use strict';
// Actual transaction client + native PostgreSQL/WASM migrations, no external
// delivery or production accounts. Actual admin MFA and grant middleware.
jest.unmock('../utils/transaction');
jest.mock('../services/tokenRevocationService',()=>({isRevoked:jest.fn().mockResolvedValue(false)}));
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
const {generateTokens}=require('../middleware/auth');
const controller=require('../controllers/quoteRequestsController');
const {recordDirectCalendarAudit}=require('../services/directCalendarAudit');
const email=require('../utils/email');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const oldLead=uuid(1),oldCrew=uuid(2),newLead=uuid(3),admin=uuid(4),other=uuid(5),noMfa=uuid(6),noGrant=uuid(7),granted=uuid(8),regionOnly=uuid(9);
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('admin quote crew, guards, update, and audit are one transaction; denied/failed actions change nothing',async()=>{
  const {PGlite}=require(mod),pg=new PGlite();
  try{
    resetMocks();jest.clearAllMocks();
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,role text,is_active bool,first_name text,last_name text,email text,totp_enabled bool,deleted_at timestamptz);
      CREATE TABLE admin_permission_grants(id uuid PRIMARY KEY,grantee_id uuid,region_id uuid,permissions jsonb,expires_at timestamptz,revoked_at timestamptz);
      CREATE TABLE delegation_grants(id uuid PRIMARY KEY,grantor_admin_id uuid,grantee_admin_id uuid,scopes text[],status text,expires_at timestamptz);`);
    const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
    for(const n of ['374_quote_requests.sql','375_direct_portal.sql','376_direct_public_quote_lookup.sql','416_direct_calendar_blocks.sql',
      '417_direct_request_assignment.sql','418_direct_calendar_audit_history.sql','420_direct_schedule_conflict_guard.sql','717_direct_timestamptz.sql',
      '784_direct_quote_request_crew.sql','837_direct_schedule_crew_guard.sql'])await pg.exec(file(n));
    for(const [id,role,mfa] of [[oldLead,'helper',false],[oldCrew,'helper',false],[newLead,'helper',false],[admin,'super_admin',true],
      [other,'customer',false],[noMfa,'super_admin',false],[noGrant,'admin',true],[granted,'admin',true],[regionOnly,'admin',true]])
      await pg.query("INSERT INTO users VALUES($1,$2,true,'Fixture','Actor','synthetic@example.invalid',$3,NULL)",[id,role,mfa]);
    await pg.query("INSERT INTO admin_permission_grants VALUES($1,$2,NULL,'[\"manage_operations\"]',NOW()+INTERVAL '1 day',NULL)",[uuid(101),granted]);
    await pg.query("INSERT INTO admin_permission_grants VALUES($1,$2,$3,'[\"manage_operations\"]',NOW()+INTERVAL '1 day',NULL)",[uuid(102),regionOnly,uuid(103)]);
    const schedule=['2026-08-01T10:00:00Z','2026-08-01T11:00:00Z'];
    const newSchedule=['2026-08-01T12:00:00Z','2026-08-01T13:00:00Z'];
    const quote=async(id,lead,time)=>pg.query(`INSERT INTO quote_requests(id,user_id,first_name,last_name,email,service_category,service_location,details,
      status,payment_status,quote_amount_cents,assigned_to,assigned_at,scheduled_start_at,scheduled_end_at)
      VALUES($1,$2,'Fixture','Customer','synthetic@example.invalid','Cleaning','Fixture City','Fixture','scheduled','paid',5000,$3,NOW(),$4,$5)`,
      [id,other,lead,...time]);
    await quote(1,oldLead,schedule);await quote(2,newLead,schedule);
    await pg.query('INSERT INTO quote_request_crew(quote_request_id,user_id) VALUES(1,$1),(1,$2),(2,$3)',[oldLead,oldCrew,newLead]);
    let lastSql=null,committed=false;const history=[],notificationCommitStates=[];
    mockQuery.mockImplementation(async(sql,params)=>{
      lastSql=sql;history.push(sql);const r=await pg.query(sql,params);
      if(/^BEGIN$/i.test(sql.trim()))committed=false;
      if(/^COMMIT$/i.test(sql.trim()))committed=true;
      return {...r,rowCount:r.affectedRows??r.rows.length};
    });
    email.sendEmailOrThrow.mockImplementation(async()=>{notificationCommitStates.push(committed);return {success:true};});
    const app=express();app.use(express.json());
    app.patch('/admin/:id',requireAdmin,requirePermission('manage_operations'),controller.updateQuoteRequestAdmin);
    const patch=(body,actor=admin,role='super_admin',id=1)=>{
      let req=request(app).patch('/admin/'+id);
      if(actor)req=req.set('Authorization','Bearer '+generateTokens({id:actor,role,email:'synthetic@example.invalid'}).accessToken);
      return req.send(body);
    };
    const crew=async()=>(await pg.query('SELECT user_id FROM quote_request_crew WHERE quote_request_id=1 ORDER BY user_id')).rows.map(r=>r.user_id);
    const state=async()=>(await pg.query('SELECT to_jsonb(q)::text AS row FROM quote_requests q WHERE id=1')).rows[0].row;
    const audits=async()=>(await pg.query('SELECT count(*)::int AS n FROM direct_calendar_audit_history WHERE request_id=1')).rows[0].n;
    const originalCrew=[oldLead,oldCrew],originalState=await state();
    const denied={status:'scheduled',assigned_to:newLead,scheduled_start_at:schedule[0],scheduled_end_at:schedule[1]};
    for(const [actor,role,result] of [[null,'super_admin',401],[other,'customer',403],[noMfa,'super_admin',403],[noGrant,'admin',403],[regionOnly,'admin',403]]){
      expect((await patch(denied,actor,role)).status).toBe(result);expect(await crew()).toEqual(originalCrew);expect(await state()).toBe(originalState);
    }
    expect((await patch(denied,admin,'super_admin',999)).status).toBe(404);
    expect(await crew()).toEqual(originalCrew);
    const overlap=await patch(denied);expect(overlap.status).toBe(409);
    expect(await crew()).toEqual(originalCrew); // pre-fix actual PostgreSQL repro now green
    expect(await state()).toBe(originalState);expect(await audits()).toBe(0);
    const free={status:'scheduled',assigned_to:newLead,scheduled_start_at:newSchedule[0],scheduled_end_at:newSchedule[1]};
    await pg.query("INSERT INTO direct_calendar_blocks(block_type,title,starts_at,ends_at,city) VALUES('blackout','Fixture block',$1,$2,'Fixture City')",newSchedule);
    const blocked=await patch(free);expect(blocked.status).toBe(409);expect(blocked.body.error).toMatch(/blackout block/);
    expect(await crew()).toEqual(originalCrew);expect(await state()).toBe(originalState);
    await pg.exec('DELETE FROM direct_calendar_blocks');
    // Reschedule without explicit reassignment still checks every current
    // crew member; explicit replacement must not phantom-block on old crew.
    await quote(3,oldCrew,newSchedule);
    await pg.query('INSERT INTO quote_request_crew(quote_request_id,user_id) VALUES(3,$1)',[oldCrew]);
    const fullCrewConflict=await patch({status:'scheduled',scheduled_start_at:newSchedule[0],scheduled_end_at:newSchedule[1]});
    expect(fullCrewConflict.status).toBe(409);expect(await crew()).toEqual(originalCrew);expect(await state()).toBe(originalState);
    const invalidMoney=await patch({...free,payment_status:'unpaid'});expect(invalidMoney.status).toBe(400);
    expect(invalidMoney.body.code).toBe('invalid_payment_transition');expect(await crew()).toEqual(originalCrew);expect(await state()).toBe(originalState);
    // Actual DB trigger failure occurs after rebuilding the junction.
    await pg.exec(`CREATE FUNCTION fixture_fail_quote_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.id=1 THEN RAISE EXCEPTION 'fixture quote update failure'; END IF; RETURN NEW; END; $$;
      CREATE TRIGGER zz_fixture_fail_quote_update BEFORE UPDATE ON quote_requests FOR EACH ROW EXECUTE FUNCTION fixture_fail_quote_update();`);
    expect((await patch(free)).status).toBe(500);expect(await crew()).toEqual(originalCrew);expect(await state()).toBe(originalState);
    await pg.exec('DROP TRIGGER zz_fixture_fail_quote_update ON quote_requests');
    // Audit write failure must roll back the same quote+crew transaction and
    // suppress email. Current audit helper's other callers remain unchanged.
    await pg.exec(`CREATE FUNCTION fixture_fail_quote_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'fixture audit write failure'; END; $$;
      CREATE TRIGGER zz_fixture_fail_quote_audit BEFORE INSERT ON direct_calendar_audit_history FOR EACH ROW EXECUTE FUNCTION fixture_fail_quote_audit();`);
    expect((await patch({...free,quote_amount_cents:5000})).status).toBe(500);
    expect(await crew()).toEqual(originalCrew);expect(await state()).toBe(originalState);expect(await audits()).toBe(0);
    expect(email.sendEmailOrThrow).not.toHaveBeenCalled();
    // Non-transactional audit callers retain their pre-existing best-effort behavior.
    await expect(recordDirectCalendarAudit({requestId:1,action:'fixture_unrelated_audit',actorId:admin})).resolves.toBeUndefined();
    await pg.exec('DROP TRIGGER zz_fixture_fail_quote_audit ON direct_calendar_audit_history');
    // Actual allowed global operations grant, successful assignment and audit.
    const success=await patch({...free,quote_amount_cents:5000},granted,'admin');expect(success.status).toBe(200);
    expect(await crew()).toEqual([newLead]);expect(success.body.request.assigned_to).toBe(newLead);expect(await audits()).toBe(1);
    const audit=(await pg.query('SELECT action,actor_id,before_data,after_data FROM direct_calendar_audit_history WHERE request_id=1')).rows[0];
    expect(audit).toMatchObject({action:'request_rescheduled_and_assigned',actor_id:granted,before_data:{assigned_to:oldLead},after_data:{assigned_to:newLead}});
    expect(email.sendEmailOrThrow).toHaveBeenCalledTimes(1);expect(notificationCommitStates).toEqual([true]);expect(lastSql).toBe('COMMIT');
    expect(history.some(sql=>/FOR UPDATE/.test(sql)&&/FROM quote_requests/.test(sql))).toBe(true);
  }finally{await pg.close();}
},60000);
