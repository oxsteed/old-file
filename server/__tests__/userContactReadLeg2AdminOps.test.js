'use strict';
jest.mock('../security/userContactReadActivation',()=>({encryptedReads:true}));
jest.mock('../utils/schemaProbe',()=>({tableExists:jest.fn().mockResolvedValue(true)}));
const {mockQuery,resetMocks}=require('./setup');
const {generateUserId,userContactColumns}=require('../security/contactFields');
const featured=require('../controllers/adminFeaturedPlacementController');
const integrations=require('../controllers/opsIntegrationsController');
const enforcement=require('../controllers/enforcementPolicyController');
const customer=require('../controllers/customer360Controller');
const vortex=require('../controllers/vortexController');
const compliance=require('../services/complianceCaseService');
const graph=require('../services/customer360Links');
const view=require('../utils/disputeView');
const email='adminops-fixture@example.test', caller=generateUserId();
const owner=userContactColumns(generateUserId(),{email,phone:null});
const wrong=userContactColumns(generateUserId(),{email,phone:null});
const meta=(prefix,invalid=false,deleted=false)=>Object.fromEntries(Object.entries({id:owner.id,deleted_at:deleted?new Date():null,email_encrypted:invalid?wrong.email_encrypted:owner.email_encrypted,email_blind_index:owner.email_blind_index}).map(([k,v])=>['__uc_'+prefix+'_'+k,v]));
const res=()=>({json:jest.fn().mockReturnThis(),status:jest.fn().mockReturnThis()});
const noLeak=o=>{expect(JSON.stringify(o)).not.toContain('__uc_');expect(JSON.stringify(o)).not.toContain(owner.email_encrypted);};
beforeEach(()=>{resetMocks();jest.clearAllMocks();});
test('scoped featured requests and operations list use row-bound contacts and no plaintext',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{id:7,business_id:41,status:'requested',...meta('requester')}]})
 .mockResolvedValueOnce({rows:[]});
 const r=res();await featured.listRequests({query:{}},r);
 expect(r.json).toHaveBeenCalledWith(expect.objectContaining({items:[expect.objectContaining({requested_by_email:email})]}));
 expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
 noLeak(r.json.mock.calls);
 mockQuery.mockResolvedValueOnce({rows:[{id:7,business_id:41,status:'requested',...meta('requester',true)}]})
 .mockResolvedValueOnce({rows:[]});
 await expect(featured.listRequests({query:{}},res())).rejects.toThrow('User contact read unavailable');
 mockQuery.mockImplementation(async sql=>sql.includes('AS total')?{rows:[{total:'1'}]}:{rows:[{id:1,...meta('production_owner')}]});
 const ops=res(),next=jest.fn(); await integrations.listIntegrations({query:{business_id:41}},ops,next);
 expect(next).not.toHaveBeenCalled();
 expect(ops.json).toHaveBeenCalledWith(expect.objectContaining({integrations:[expect.objectContaining({production_owner_email:email})]}));
 noLeak(ops.json.mock.calls);
});
test('appeals preserve status/maker-checker scope and redact historical deleted contacts',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{id:2,...meta('appeal',false,true)},{id:3,...meta('appeal')}]});
 const r=res(),next=jest.fn();await enforcement.listAppeals({query:{status:'pending'},user:{id:caller}},r,next);
 expect(next).not.toHaveBeenCalled();
 expect(r.json).toHaveBeenCalledWith({success:true,data:[{id:2,user_email:null},{id:3,user_email:email}]});
 expect(mockQuery.mock.calls[0][1]).toEqual(['pending',25,0,caller]);
 expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
 noLeak(r.json.mock.calls);
});
test('admin-only dispute view contains no legacy contact; parties cannot receive projected contact metadata',()=>{
 expect(view.disputeViewSelect({admin:true})).not.toMatch(/\bu_op\.email\b/);
 expect(view.disputeViewSelect()).not.toContain('__uc_');
 expect(view.presentDisputeRow({...meta('dispute_opener'),id:1},{admin:true})).toEqual({id:1,opened_by_email:email});
 expect(()=>view.presentDisputeRow({...meta('dispute_opener',true)},{admin:true})).toThrow('User contact read unavailable');
 expect(()=>view.presentDisputeRow({...meta('dispute_opener')})).toThrow('Unexpected dispute contact projection');
 expect(view.presentDisputeRow({id:1,admin_notes:'private',opened_by_email:email})).toEqual({id:1});
});
test('customer case owner and related notes/disputes/tickets never expose raw key metadata',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{owner_admin_id:owner.id,...meta('case_owner')}]});
 const r=res();await customer.getCaseOwner({params:{userId:caller}},r);
 expect(r.json).toHaveBeenCalledWith({owner:{owner_admin_id:owner.id,owner_email:email}});
 mockQuery.mockResolvedValueOnce({rows:[{id:1,...meta('related')}]})
 .mockResolvedValueOnce({rows:[{id:2,...meta('related')}]})
 .mockResolvedValueOnce({rows:[{id:3,...meta('related')}]});
 const search=res();await customer.relatedSearch({params:{userId:caller},query:{q:'fixture'}},search);
 expect(search.json).toHaveBeenCalledWith(expect.objectContaining({results:expect.arrayContaining(['note','dispute','ticket'].map(kind=>expect.objectContaining({kind,subject_email:email})))}));
 noLeak(search.json.mock.calls);expect(mockQuery.mock.calls.slice(-3).every(([q])=>!q.match(/\bu\.email\b/))).toBe(true);
});
test('token list masks only after authorized business query and rejects wrong binding',async()=>{
 mockQuery.mockResolvedValueOnce({rows:[{id:41}]}).mockResolvedValueOnce({rows:[{id:1,...meta('redeemer')}]});
 const r=res();await vortex.listTokens({user:{id:caller},params:{id:41}},r);
 expect(r.json).toHaveBeenCalledWith({tokens:[{id:1,used_by_email:'a@example.test'}]});
 expect(mockQuery.mock.calls[1][1]).toEqual([41]);noLeak(r.json.mock.calls);expect(JSON.stringify(r.json.mock.calls)).not.toContain(email);
});
test('compliance cases authenticate scoped subject and identity graph masks after hydration',async()=>{
 const db={query:jest.fn().mockResolvedValueOnce({rows:[{id:1,...meta('compliance_subject')}]})};
 const rows=await compliance.listComplianceCases(db,{status:'open'});
 expect(rows[0].subjectEmail).toBe(email);
 expect(db.query.mock.calls[0][0]).toContain("c.subject_type = 'customer'");
 expect(db.query.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
 mockQuery.mockResolvedValueOnce({rows:[{user_id:owner.id,kinds:['device'],...meta('graph_contact')}]});
 const g=await graph.graph(caller,['device']);
 expect(g.nodes[0].emailMasked).toBe('a***@example.test');
 noLeak(g);expect(JSON.stringify(g)).not.toContain(email);
});

test('order list and count have identical exact contact search parameters, no partial email match',async()=>{
 const orders=require('../controllers/adminOrdersController');
 for(const term of [email,'adminops-fixture']){
  resetMocks();
  mockQuery.mockResolvedValueOnce({rows:[{id:1,customer_id:owner.id,...meta('order_customer')}]})
   .mockResolvedValueOnce({rows:[{total:'1'}]});
  const r=res();await orders.getOrders({query:{search:term,status:'paid',limit:10,skip:0}},r);
  expect(r.json).toHaveBeenCalledWith(expect.objectContaining({data:[expect.objectContaining({customerEmail:email})],pagination:expect.objectContaining({total:1})}));
  const [[list,args],[count,counts]]=mockQuery.mock.calls;
  expect(list).not.toMatch(/\bu\.email\b/);expect(count).not.toMatch(/\bu\.email\b/);
  expect(args.slice(0,-2)).toEqual(counts);
  if(term===email){expect(list).toContain('u.email_blind_index = $3');expect(count).toContain('u.email_blind_index = $3');expect(counts[2]).toBe(owner.email_blind_index);}
  else expect(count).not.toContain('email_blind_index');
  noLeak(r.json.mock.calls);
 }
});
test('chargeback evidence binds payer contact, linked missing/deleted account cannot use stale guest contact',async()=>{
 const svc=require('../services/chargebackEvidenceService');
 const payment={id:1,job_id:null,title:'Fixture',...meta('evidence_payer')};
 const runner={query:jest.fn().mockResolvedValueOnce({rows:[payment]})};
 const dispute={stripe_charge_id:'synthetic-charge',stripe_payment_intent_id:'synthetic-pi',stripe_dispute_id:'synthetic-dispute'};
 const out=await svc.buildEvidence(dispute,runner);expect(out.evidence.customer_email_address).toBe(email);
 expect(runner.query.mock.calls[0][0]).not.toMatch(/\bcu\.email\b/);noLeak(out);
 runner.query.mockResolvedValueOnce({rows:[{...payment,...meta('evidence_payer',true)}]});
 await expect(svc.buildEvidence(dispute,runner)).rejects.toThrow('User contact read unavailable');
 runner.query.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{id:2,customer_id:owner.id,guest_email:'stale@example.test',created_at:new Date(),...meta('evidence_customer',false,true)}]});
 const deleted=await svc.buildEvidence(dispute,runner);
 expect(deleted.evidence.customer_email_address).toBeUndefined();expect(JSON.stringify(deleted)).not.toContain('stale@example.test');
});

test('corporate assignment contact join binds all three distinct owner namespaces',async()=>{
 const roles=require('../controllers/corporateRolesController');
 mockQuery.mockResolvedValueOnce({rows:[{id:3,...meta('assignment_user'),...meta('assignment_manager',false,true),...meta('assignment_assigner')}]});
 const r=res(),next=jest.fn();
 await roles.listAssignments({query:{department_id:'4'}},r,next);
 expect(next).not.toHaveBeenCalled();
 expect(r.json).toHaveBeenCalledWith({data:[{id:3,user_email:email,reports_to_email:null,assigned_by_email:email}]});
 expect(mockQuery.mock.calls[0][1]).toEqual([4]);
 expect(mockQuery.mock.calls[0][0]).not.toMatch(/\b(u|rt|ab)\.email\b/);
 noLeak(r.json.mock.calls);
 mockQuery.mockResolvedValueOnce({rows:[{id:3,...meta('assignment_user'),...meta('assignment_manager',true),...meta('assignment_assigner')}]});
 const bad=res();await roles.listAssignments({query:{}},bad,next);
 expect(bad.json).not.toHaveBeenCalled();expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'user_contact_read_unavailable'}));
});
test('consultant availability and invoice fallback keep existing scopes and do not leak crypto aliases',async()=>{
 const consulting=require('../controllers/adminConsultingController');
 mockQuery.mockResolvedValueOnce({rows:[{id:1,...meta('consultant')}]});
 const available=res();await consulting.getAvailableConsultants({query:{role:'tax'}},available);
 expect(available.json).toHaveBeenCalledWith([{id:1,email}]);
 expect(mockQuery.mock.calls[0][0]).toContain('consultant.accept_paying_clients');
 expect(mockQuery.mock.calls[0][0]).not.toMatch(/\bu\.email\b/);
 noLeak(available.json.mock.calls);
 mockQuery.mockResolvedValueOnce({rows:[{id:1,customer_email:null,...meta('invoice')},{id:2,customer_email:'historical-invoice@example.test',...meta('invoice')}]});
 const invoices=res();await consulting.listInvoices({},invoices);
 expect(invoices.json).toHaveBeenCalledWith([{id:1,customer_email:null,client_email:email},{id:2,customer_email:'historical-invoice@example.test',client_email:'historical-invoice@example.test'}]);
 noLeak(invoices.json.mock.calls);
});

test('agent onboarding authenticates a matched existing account and never overwrites its phone',async()=>{
 const ctl=require('../controllers/agentOnboardingController');
 const employer=require('../services/supportEmployerService');
 const resolve=jest.spyOn(employer,'resolveEmployerIdFromBody').mockResolvedValue('employer-fixture');
 const get=jest.spyOn(employer,'getEmployerById').mockResolvedValue({kind:'business',business_id:41});
 try{
  const body={first_name:'Fixture',last_name:'User',email,phone:'+15551234567',timezone:'UTC',availability_start:'09:00',availability_end:'17:00',skills:['support']};
  for(const corrupt of [false,true]){
   resetMocks();
   mockQuery.mockImplementation(async q=>{
    if(q.includes('FROM support_agents sa'))return {rows:[]};
    if(q.includes('FROM users')&&q.includes('FOR UPDATE'))return {rows:[{id:owner.id,email_encrypted:corrupt?wrong.email_encrypted:owner.email_encrypted,email_blind_index:owner.email_blind_index}]};
    if(q.includes('INSERT INTO support_agents'))return {rows:[{id:'fixture-agent'}]};
    return {rows:[]};
   });
   const r=res();await ctl.onboardAgent({body,user:{id:caller,role:'admin'}},r);
   expect(mockQuery.mock.calls.some(([q])=>/UPDATE users|INSERT INTO users/.test(q))).toBe(false);
   expect(mockQuery.mock.calls.some(([q])=>q.includes('INSERT INTO support_agents'))).toBe(!corrupt);
   if(corrupt)expect(r.status).toHaveBeenCalledWith(500);
   else expect(r.json).toHaveBeenCalledWith(expect.objectContaining({success:true}));
   expect(mockQuery.mock.calls.find(([q])=>q.includes('FROM users')&&q.includes('FOR UPDATE'))[0]).toContain('email_blind_index = $1');
  }
 }finally{resolve.mockRestore();get.mockRestore();}
});

test('One Truth groups by full normalized digits, prefers verified phone, rejects wrong binding, and keeps scope',async()=>{
 const truth=require('../controllers/oneTruthController')._test;
 const ids=[generateUserId(),generateUserId(),generateUserId()];
 const rows=ids.map((id,i)=>({...userContactColumns(id,{email:'fixture'+i+'@example.test',phone:i===1?'15551234567':'+15551234567'}),phone_number:i===2?'+1 555 999 9999':null,created_at:new Date(1000*i)}));
 const db={query:jest.fn().mockResolvedValueOnce({rows})};
 expect(await truth.strictPhoneGroups(db,'u.id=ANY($1)',[ids])).toEqual([{user_ids:ids.slice(0,2)}]);
 expect(db.query.mock.calls[0][0]).not.toMatch(/\bu\.phone\b/);
 expect(db.query.mock.calls[0][0]).toContain('(u.id=ANY($1))');
 expect(db.query.mock.calls[0][1]).toEqual([ids,null,1000]);
 db.query.mockResolvedValueOnce({rows:[{...rows[0],phone_encrypted:rows[1].phone_encrypted}]});
 await expect(truth.strictPhoneGroups(db,'u.id=ANY($1)',[ids])).rejects.toThrow('User contact read unavailable');
});
const pgModule=process.env.PGLITE_MODULE;
(pgModule?test:test.skip)('actual isolated Postgres One Truth phone grouping keeps same digits, scope and verified-number precedence with no plaintext columns',async()=>{
 const {PGlite}=require(pgModule),db=new PGlite();
 const truth=require('../controllers/oneTruthController')._test;
 try{
  await db.exec('CREATE TABLE users(id uuid PRIMARY KEY, created_at timestamptz,phone_number text,phone_encrypted text,phone_blind_index text,deleted_at timestamptz)');
  const fixtures=[
   ['+1 555 123 4567',null,null],
   ['15551234567',null,null],
   ['15550000000','15551234567',null],
   ['15551234567','15559999999',null],
   ['15551234567',null,new Date()],
   ['15551234567',null,null]
  ];
  const ids=[];
  for(let i=0;i<fixtures.length;i++){
   const [phone,phoneNumber,deleted]=fixtures[i];const id=generateUserId();ids.push(id);
   const u=userContactColumns(id,{email:'pg'+i+'@example.test',phone});
   await db.query('INSERT INTO users VALUES($1,$2,$3,$4,$5,$6)',[id,new Date(1000*i),phoneNumber,u.phone_encrypted,u.phone_blind_index,deleted]);
  }
  const out=await truth.strictPhoneGroups(db,'u.deleted_at IS NULL AND u.id=ANY($1::uuid[])',[ids.slice(0,5)]);
  expect(out).toEqual([{user_ids:ids.slice(0,3)}]);expect(JSON.stringify(out)).not.toContain('555123');
 }finally{await db.close();}
},30000);
