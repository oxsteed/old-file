'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery,resetMocks}=require('./setup');
const settings=require('../controllers/businessSupportSettingsController');
const portal=require('../controllers/supportAgentPortalController');
const {requireSupportBusinessAccess}=require('../middleware/scopeGates');
const root=path.join(__dirname,'..'),load=name=>fs.readFileSync(path.join(root,'migrations',name),'utf8');
const PGLITE_MODULE=process.env.SUPPORT_HIRING_CLASSIFICATION_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',applicant='00000000-0000-4000-8000-000000000222',other='00000000-0000-4000-8000-000000000333',
  manager='00000000-0000-4000-8000-000000000444',rep='00000000-0000-4000-8000-000000000445';
const createRes=()=>({statusCode:200,body:null,status(code){this.statusCode=code;return this;},json(body){this.body=body;return this;}});
async function request(handler,{id,role='helper',businessId=1,body,method='GET',guard=false}={}){
  const res=createRes(),req={user:id?{id,role}:undefined,params:{businessId:String(businessId)},body,method};
  if(guard)await requireSupportBusinessAccess('manage')(req,res,async error=>{if(error)throw error;await handler(req,res);});
  else await handler(req,res);
  return res;
}
function body(summary,open){return {is_accepting_applications:open,hiring_title:'Synthetic support opportunity',compensation_summary:summary};}
test('compensation summary is an employer publication field with mixed visibility; debt retained, no private payroll migration',()=>{
  const registry=require('../security/dataClassificationRegistry.json').tables;
  expect(registry['public.support_agent_hiring_profiles'].compensation_summary[1]).toBe('plaintext-debt');
  const consumers=[];
  function walk(folder){if(!fs.existsSync(folder))return;for(const e of fs.readdirSync(folder,{withFileTypes:true})){
    const file=path.join(folder,e.name);if(e.isDirectory())walk(file);
    else if(/\.(js|cjs|mjs|ts)$/.test(file)&&/\bcompensation_summary\b/.test(fs.readFileSync(file,'utf8')))consumers.push(path.relative(root,file));
  }}
  for(const d of ['controllers','services','security','routes','jobs','workers','models','growth'])walk(path.join(root,d));
  expect(consumers.sort()).toEqual(['controllers/businessSupportSettingsController.js','controllers/supportAgentPortalController.js']);
  const route=fs.readFileSync(path.join(root,'routes/support.js'),'utf8');
  expect(route.indexOf('router.use(requireAuth)')).toBeLessThan(route.indexOf("router.get('/agent/opportunities'"));
  expect(route).toContain("router.get('/:businessId/settings/hiring', requireSupportBusinessAccess('manage'), businessSupportSettingsController.getHiringProfile)");
  expect(route).toContain("router.put('/:businessId/settings/hiring', requireSupportBusinessAccess('manage'), businessSupportSettingsController.upsertHiringProfile)");
  expect(load('273_support_agent_hiring_profiles.sql')).toContain('opt in to public support-agent applications');
});
(PGLITE_MODULE?test:test.skip)('canonical actual hiring writer, manage grants, opportunity publication and applicant current-view on withdrawal remain unchanged',async()=>{
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  try{
    resetMocks();
    mockQuery.mockImplementation(async(sql,args=[])=>{const r=await pg.query(sql,args);return {...r,rowCount:r.rows.length||r.affectedRows||0};});
    await pg.exec('CREATE TABLE users(id UUID PRIMARY KEY)');
    await pg.query('INSERT INTO users VALUES($1),($2),($3),($4),($5)',[owner,applicant,other,manager,rep]);
    await pg.exec(load('034_trial_identity_businesses.sql').match(/CREATE TABLE IF NOT EXISTS businesses\s*\([\s\S]*?;/)[0]);
    await pg.exec(load('061_business_hub.sql').match(/ALTER TABLE businesses[\s\S]*?;/)[0]);
    await pg.exec(load('161_business_moderation_enhancements.sql'));
    await pg.exec(load('212_business_is_verified.sql').match(/ALTER TABLE businesses[\s\S]*?;/)[0]);
    await pg.exec(load('062_business_members.sql'));
    await pg.exec(load('137_support_agents.sql'));
    await pg.exec(load('149_support_employers.sql'));
    await pg.exec(load('139_support_conversations.sql').match(/CREATE TABLE IF NOT EXISTS support_conversations\s*\([\s\S]*?;/)[0]);
    await pg.exec(load('273_support_agent_hiring_profiles.sql'));
    await pg.query("INSERT INTO businesses(id,user_id,business_name,business_type) VALUES(1,$1,'Synthetic Business','llc'),(2,$2,'Another Synthetic Business','llc')",[owner,other]);
    await pg.query("INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status) VALUES(1,$1,$2,'manager','manager@example.invalid','active'),(1,$1,$3,'representative','rep@example.invalid','active')",[owner,manager,rep]);
    const draft='  18–22 fixture units / hour  ';
    expect(await request(settings.upsertHiringProfile,{id:applicant,guard:true,method:'PUT',body:body(draft,false)})).toMatchObject({statusCode:403});
    expect(await request(settings.upsertHiringProfile,{guard:true,method:'PUT',body:body(draft,false)})).toMatchObject({statusCode:401});
    let res=await request(settings.upsertHiringProfile,{id:owner,guard:true,method:'PUT',body:body(draft,false)});
    expect(res).toMatchObject({statusCode:200,body:{data:{compensation_summary:draft.trim(),is_accepting_applications:false}}});
    expect((await request(settings.getHiringProfile,{id:manager,guard:true})).body.data.compensation_summary).toBe(draft.trim());
    expect((await request(settings.getHiringProfile,{id:rep,guard:true})).body.data.compensation_summary).toBe(draft.trim());
    expect(await request(settings.getHiringProfile,{id:applicant,guard:true})).toMatchObject({statusCode:403});
    expect((await request(portal.getAgentOpportunities,{id:applicant})).body.data).toEqual([]);
    expect((await request(settings.listMyHiringProfiles,{id:applicant})).body.data).toEqual([]);
    expect((await request(settings.listMyHiringProfiles,{id:manager})).body.data[0].compensation_summary).toBe(draft.trim());
    res=await request(settings.upsertHiringProfile,{id:manager,guard:true,method:'PUT',body:body('Published range',true)});
    expect(res.body.data).toMatchObject({compensation_summary:'Published range',is_accepting_applications:true});
    // No applicant status or employment required for ordinary authenticated discovery.
    for(const id of [applicant,other]){
      const opportunities=(await request(portal.getAgentOpportunities,{id})).body.data;
      expect(opportunities).toEqual([expect.objectContaining({business_id:1,compensation_summary:'Published range',support_signal:'published_hiring_profile'})]);
    }
    expect((await request(portal.getAgentOpportunities,{id:owner})).body.data).toEqual([]);
    // Historical applicant record seeded directly; no actual application or notification.
    const employer=(await pg.query("INSERT INTO support_employers(kind,business_id) VALUES('business',1) RETURNING id")).rows[0].id;
    await pg.query("INSERT INTO agent_applications(business_id,employer_id,user_id,job_title,status) VALUES(1,$1,$2,'Synthetic support role','pending')",[employer,applicant]);
    expect((await request(portal.getMyApplications,{id:applicant})).body.data[0].compensation_summary).toBe('Published range');
    expect((await request(portal.getMyApplications,{id:other})).body.data).toEqual([]);
    // Withdrawal does not erase current summary from existing applicant's own view.
    res=await request(settings.upsertHiringProfile,{id:rep,guard:true,method:'PUT',body:body('Revised closed draft',false)});
    expect(res.body.data.compensation_summary).toBe('Revised closed draft');
    expect((await request(portal.getAgentOpportunities,{id:other})).body.data).toEqual([]);
    expect((await request(portal.getMyApplications,{id:applicant})).body.data[0].compensation_summary).toBe('Revised closed draft');
    expect((await request(portal.getMyApplications,{id:other})).body.data).toEqual([]);
    await pg.query("UPDATE businesses SET deleted_at=NOW() WHERE id=1");
    expect(await request(settings.getHiringProfile,{id:owner,guard:true})).toMatchObject({statusCode:403});
    expect((await request(settings.listMyHiringProfiles,{id:manager})).body.data).toEqual([]);
    expect((await request(portal.getAgentOpportunities,{id:other})).body.data).toEqual([]);
    // No new deletion behavior: applicant history still joins retained current profile.
    expect((await request(portal.getMyApplications,{id:applicant})).body.data[0].compensation_summary).toBe('Revised closed draft');
    const original=(await pg.query('SELECT compensation_summary,created_by,updated_by FROM support_agent_hiring_profiles WHERE business_id=1')).rows;
    expect(original).toEqual([{compensation_summary:'Revised closed draft',created_by:owner,updated_by:rep}]);
    await pg.query('DELETE FROM businesses WHERE id=1');
    expect((await pg.query('SELECT count(*)::int AS n FROM support_agent_hiring_profiles')).rows[0].n).toBe(0);
    expect((await request(portal.getMyApplications,{id:applicant})).body.data).toEqual([]);
  }finally{resetMocks();await pg.close();}
},35000);
