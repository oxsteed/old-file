'use strict';
jest.unmock('pg');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../utils/intakeNotifications',()=>({notifyIntakeReceived:jest.fn()}));
jest.mock('../utils/uploadBatch',()=>({uploadFilesOrThrow:jest.fn()}));
jest.mock('../utils/intakeMedia',()=>({
 toPrivatePhotoRef:jest.fn(key=>'private://'+key),withHydratedPhotos:jest.fn(async row=>row),withHydratedPhotosList:jest.fn(async rows=>rows)
}));
const mockActivation={dualWrite:false,strictRead:false,ownerMaintenance:false};
jest.mock('../security/tradesDiagnosticAddressActivation',()=>mockActivation);
const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {types}=require('pg'),{prepareValue}=require('pg/lib/utils');
const db=require('../db'),controller=require('../controllers/tradesOperationsController');
const crypto=require('../security/tradesDiagnosticAddressEncryption'),keyring=require('../utils/encryptionKeyring');
const {notifyIntakeReceived}=require('../utils/intakeNotifications'),{uploadFilesOrThrow}=require('../utils/uploadBatch');
const {withHydratedPhotos,withHydratedPhotosList}=require('../utils/intakeMedia');
const {stripPrivilegedIntakeFields}=require('../middleware/publicIntake');
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',OWNER='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const row={id:A,business_id:7,requester_id:B};
const KEK='a5'.repeat(32),first=keyring.generateExplicitKeyring({newKekHex:KEK,version:'tradesfixture1'}),second=keyring.generateExplicitKeyring({newKekHex:KEK,version:'tradesfixture2'});
const makeEnv=entries=>({OXSTEED_KEK:KEK,OXSTEED_DEK_KEYRING:JSON.stringify(entries)});
const oldEnv=makeEnv(first),newEnv=makeEnv([...second,...first.map(k=>({...k,status:'retired'}))]);
const saved=Object.fromEntries(['OXSTEED_KEK','OXSTEED_DEK_KEYRING','ENCRYPTION_KEY'].map(k=>[k,process.env[k]]));
beforeEach(()=>{Object.assign(mockActivation,{dualWrite:false,strictRead:false,ownerMaintenance:false});Object.assign(process.env,oldEnv);delete process.env.ENCRYPTION_KEY;jest.clearAllMocks();});
afterEach(()=>{for(const [k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
function activate(){mockActivation.dualWrite=true;mockActivation.strictRead=true;}
function res(){return {status:jest.fn().mockReturnThis(),json:jest.fn()};}
async function call(fn,req){const response=res(),next=jest.fn();await fn(req,response,next);return {response,next};}
const createReq=(businessId,address,requester)=>({params:{businessId:String(businessId)},business:{id:businessId},...(requester?{user:{id:requester}}:{}),body:{title:'Fixture request',description:'Fixture details',issue_type:'fixture',service_address:address}});
test('literal frozen gates and owner maintenance refuse bootstrap/no activation before DB or photos',async()=>{
 const actual=jest.requireActual('../security/tradesDiagnosticAddressActivation');
 expect(actual).toEqual({dualWrite:false,strictRead:false,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);
 const pool={connect:jest.fn()};await expect(crypto.runOwnerMaintenance({pool})).rejects.toMatchObject({code:'trades_diagnostic_address_unavailable'});expect(pool.connect).not.toHaveBeenCalled();
 expect(()=>crypto.prepareKeys({OXSTEED_KEK:KEK})).toThrow('unavailable');
 activate();delete process.env.OXSTEED_DEK_KEYRING;
 db.query.mockResolvedValue({rows:[{id:7,business_name:'Fixture',active_template:'trades_pro',is_active:true}]});
 const req=createReq(7,'Fixture address');req.files=[{filename:'fixture.png'}];
 const {response,next}=await call(controller.createDiagnosticRequest,req);
 expect(next).toHaveBeenCalledWith(expect.objectContaining({code:'trades_diagnostic_address_unavailable'}));
 expect(uploadFilesOrThrow).not.toHaveBeenCalled();expect(notifyIntakeReceived).not.toHaveBeenCalled();expect(response.json).not.toHaveBeenCalled();
});
test.each([null,'','  Canonical fixture address\n','Étage 🏠'])('exact nullable typed address and stable row/business scope %s',value=>{
 const keys=crypto.prepareKeys(oldEnv),cipher=crypto.encode(row,value,keys);
 expect(crypto.decode({...row,requester_id:null},cipher,keys)).toEqual({value,current:true});
 expect(crypto.decode(row,cipher,crypto.prepareKeys(newEnv)).current).toBe(false);
 expect(()=>crypto.decode({...row,id:B},cipher,keys)).toThrow('unavailable');
 expect(()=>crypto.decode({...row,business_id:8},cipher,keys)).toThrow('unavailable');
 expect(()=>crypto.decode(row,cipher.slice(0,-3)+'!?',keys)).toThrow('unavailable');
});
test('named sole canonical writer and strict explicit projection, original member/public field middleware remains mounted',()=>{
 const base=path.join(__dirname,'..'),files=[];
 function walk(dir){for(const ent of fs.readdirSync(dir,{withFileTypes:true})){const f=path.join(dir,ent.name);if(ent.isDirectory())walk(f);else if(ent.isFile()&&f.endsWith('.js'))files.push(f);}}
 for(const dir of ['controllers','routes','services','security','jobs','scripts'])if(fs.existsSync(path.join(base,dir)))walk(path.join(base,dir));
 const writers=files.filter(f=>/\bINSERT\s+INTO\s+(?:public\.)?trades_diagnostic_requests\b/i.test(fs.readFileSync(f,'utf8'))).map(f=>path.relative(base,f));
 expect(writers).toEqual(['controllers/tradesOperationsController.js']);
 expect(crypto.FIELDS.split(',')).not.toContain('service_address');
 const route=fs.readFileSync(path.join(base,'routes/tradesOperations.js'),'utf8');
 expect(route).toMatch(/router\.post\('\/public\/:businessId\/requests'.*stripPrivilegedIntakeFields.*controller\.createDiagnosticRequest/);
 expect(route).toMatch(/router\.put\('\/business\/:businessId\/requests\/:requestId', authenticate, requireBusinessAccess\.member\(\), controller\.updateDiagnosticRequest/);
});
const mod=process.env.TRADES_DIAGNOSTIC_PGLITE_MODULE||process.env.PGLITE_MODULE;
(mod?describe:describe.skip)('actual disposable PostgreSQL business diagnostics',()=>{
 let pg,client,calls;
 beforeAll(async()=>{
  const {PGlite}=require(mod);pg=new PGlite();
  await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,deleted_at timestamptz,is_active boolean DEFAULT true,email_verified boolean DEFAULT true,onboarding_completed boolean DEFAULT true);
   CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid REFERENCES users(id),business_name text,active_template text,is_active boolean DEFAULT true,is_listed boolean DEFAULT true,is_hidden_by_admin boolean DEFAULT false,setup_status text DEFAULT 'active',business_kind text DEFAULT 'service',deleted_at timestamptz);
   CREATE TABLE business_quotes(id bigint PRIMARY KEY,business_id integer REFERENCES businesses(id));`);
  for(const f of ['250_trades_operating_system.sql','20261227050200_trades_diagnostic_service_address_encryption.sql'])await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations',f),'utf8'));
  client={release:jest.fn(),query:async(sql,params=[])=>{
   calls.push({sql,params});
   const r=await pg.query(sql,params.map(v=>v instanceof Date?v.toISOString():Array.isArray(v)?prepareValue(v):v),{parsers:{1009:types.getTypeParser(1009),20:types.getTypeParser(20)}});
   return {...r,rowCount:r.affectedRows??r.rows.length};
  }};
  db.query.mockImplementation(client.query);db.connect.mockResolvedValue(client);
 },30000);
 afterAll(async()=>{if(pg)await pg.close();});
 beforeEach(async()=>{
  calls=[];
  await pg.exec('TRUNCATE users,businesses,business_quotes,trades_operation_settings,trades_diagnostic_requests,trades_service_recommendations,trades_trust_records,trades_diagnostic_address_private CASCADE');
  await client.query('INSERT INTO users(id) VALUES($1),($2),($3)',[A,B,OWNER]);
  await client.query("INSERT INTO businesses(id,user_id,business_name,active_template) VALUES(7,$1,'Fixture A','trades_pro'),(8,$1,'Fixture B','electrician')",[OWNER]);
  await pg.exec('INSERT INTO business_quotes VALUES(101,7),(202,8)');
 });
 test('source-off legacy exact behavior without keys; public projection skip retains metrics and business rows',async()=>{
  delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;
  const req=createReq(7,'  Fixture service address  ');
  Object.assign(req.body,{status:'completed',workflow_stage:'closed',linked_quote_id:202,internal_notes:'fixture forbidden'});
  stripPrivilegedIntakeFields(req,{},()=>{});
  const created=await call(controller.createDiagnosticRequest,req);
  expect(created.next).not.toHaveBeenCalled();expect(created.response.status).toHaveBeenCalledWith(201);
  const record=created.response.json.mock.calls[0][0].request;
  expect(record).toMatchObject({service_address:'Fixture service address',requester_id:null,status:'new',workflow_stage:'intake',linked_quote_id:null,internal_notes:null});
  expect((await client.query('SELECT count(*)::int AS n FROM trades_diagnostic_address_private')).rows[0].n).toBe(0);
  const privateView=await call(controller.getBusinessWorkspace,{business:{id:7}});expect(privateView.next).not.toHaveBeenCalled();
  expect(privateView.response.json.mock.calls[0][0].diagnostics[0]).toEqual(record);
  await client.query("INSERT INTO trades_service_recommendations(business_id,title,estimated_cents) VALUES(7,'Fixture recommendation',123)");
  await client.query("INSERT INTO trades_trust_records(business_id,record_type,title) VALUES(7,'fixture','Fixture trust')");
  calls=[];
  const publicView=await call(controller.getPublicWorkspace,{params:{businessId:'7'}});
  expect(publicView.next).not.toHaveBeenCalled();expect(calls.filter(c=>c.sql.includes('FROM trades_diagnostic_requests'))).toHaveLength(1);
  expect(calls.find(c=>c.sql.includes('FROM trades_diagnostic_requests')).sql).toContain('COUNT(*)::int AS total_requests');
  const pub=publicView.response.json.mock.calls[0][0];
  expect(pub).not.toHaveProperty('diagnostics');expect(pub.metrics).toMatchObject({total_requests:1,open_requests:1,open_recommendation_value:'123',active_trust_records:1});
  expect(pub.recommendations[0].title).toBe('Fixture recommendation');expect(pub.trustRecords[0].title).toBe('Fixture trust');
  expect(JSON.stringify(pub)).not.toContain('Fixture service address');
 },30000);
 test('atomic stage authorized create/update, cross-business/quote refusal, nullable scope, and requester unlink',async()=>{
  activate();
  const first=await call(controller.createDiagnosticRequest,createReq(7,'  Fixture 🏠 unit  ',A));
  expect(first.next).not.toHaveBeenCalled();const a=first.response.json.mock.calls[0][0].request;
  expect(a).toMatchObject({service_address:'Fixture 🏠 unit',requester_id:A,business_id:7});
  expect(a).not.toHaveProperty('__service_address_encrypted');expect(a).not.toHaveProperty('__legacy_address');
  const second=await call(controller.createDiagnosticRequest,createReq(8,'',B));
  expect(second.next).not.toHaveBeenCalled();const b=second.response.json.mock.calls[0][0].request;expect(b.service_address).toBeNull();
  expect(notifyIntakeReceived).toHaveBeenCalledWith({businessId:7,intakeId:a.id,area:'trades'});
  expect(await crypto.verify(client,{env:oldEnv})).toMatchObject({ready:true,checked:2});
  calls=[];
  const scoped=await call(controller.getBusinessWorkspace,{business:{id:7}});
  expect(scoped.next).not.toHaveBeenCalled();expect(scoped.response.json.mock.calls[0][0].diagnostics).toEqual([a]);
  const list=calls.find(c=>c.sql.includes('LEFT JOIN public.trades_diagnostic_address_private'));
  expect(list.sql).not.toMatch(/\bd\.service_address\b/);
  const foreign=await call(controller.updateDiagnosticRequest,{business:{id:7},params:{requestId:b.id},body:{status:'completed'}});
  expect(foreign.next).toHaveBeenCalledWith(expect.objectContaining({code:'not_found'}));expect(foreign.response.json).not.toHaveBeenCalled();
  const foreignQuote=await call(controller.updateDiagnosticRequest,{business:{id:7},params:{requestId:a.id},body:{status:'quoted',linked_quote_id:202}});
  expect(foreignQuote.next).toHaveBeenCalledWith(expect.objectContaining({code:'not_found'}));
  calls=[];
  const updated=await call(controller.updateDiagnosticRequest,{business:{id:7},params:{requestId:a.id},body:{status:'quoted',service_address:'forbidden mutation',linked_quote_id:101}});
  expect(updated.next).not.toHaveBeenCalled();expect(updated.response.json.mock.calls[0][0].request).toMatchObject({status:'quoted',service_address:a.service_address,linked_quote_id:'101'});
  expect(calls.some(c=>c.sql.includes('FOR UPDATE OF d'))).toBe(true);
  expect(calls.filter(c=>c.sql.includes('LEFT JOIN public.trades_diagnostic_address_private')).every(c=>!c.sql.match(/\bd\.service_address\b/))).toBe(true);
  const before=(await client.query('SELECT service_address_encrypted FROM trades_diagnostic_address_private WHERE diagnostic_request_id=$1',[a.id])).rows[0];
  await client.query('DELETE FROM users WHERE id=$1',[A]);
  expect(await crypto.getStrict(client,7,a.id)).toMatchObject({requester_id:null,service_address:a.service_address});
  expect((await client.query('SELECT service_address_encrypted FROM trades_diagnostic_address_private WHERE diagnostic_request_id=$1',[a.id])).rows[0]).toEqual(before);
  expect(await crypto.verify(client,{env:oldEnv})).toMatchObject({ready:true,checked:2});
  await client.query('UPDATE trades_diagnostic_address_private SET service_address_encrypted=$1 WHERE diagnostic_request_id=$2',[before.service_address_encrypted,b.id]);
  const corrupt=await call(controller.updateDiagnosticRequest,{business:{id:8},params:{requestId:b.id},body:{status:'completed'}});
  expect(corrupt.next).toHaveBeenCalledWith(expect.objectContaining({code:'trades_diagnostic_address_unavailable'}));
  expect((await client.query('SELECT status FROM trades_diagnostic_requests WHERE id=$1',[b.id])).rows[0].status).toBe('new');
  const publicView=await call(controller.getPublicWorkspace,{params:{businessId:'8'}});
  expect(publicView.next).not.toHaveBeenCalled();expect(publicView.response.json.mock.calls[0][0]).not.toHaveProperty('diagnostics');
 },30000);
 test('failed shadow rollback/no notification, strict re-auth rollback after invalidation, owner exact null/empty and rotate/cascade',async()=>{
  activate();
  await pg.exec("CREATE FUNCTION reject_trades_shadow() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic shadow failure'; END; $$; CREATE TRIGGER reject_trades_shadow BEFORE INSERT ON trades_diagnostic_address_private FOR EACH ROW EXECUTE FUNCTION reject_trades_shadow()");
  const failure=await call(controller.createDiagnosticRequest,createReq(7,'fixture'));
  expect(failure.next).toHaveBeenCalledWith(expect.objectContaining({code:'trades_diagnostic_address_unavailable'}));expect(notifyIntakeReceived).not.toHaveBeenCalled();expect(withHydratedPhotos).not.toHaveBeenCalled();
  expect((await client.query('SELECT count(*)::int AS n FROM trades_diagnostic_requests')).rows[0].n).toBe(0);
  await pg.exec('DROP TRIGGER reject_trades_shadow ON trades_diagnostic_address_private; DROP FUNCTION reject_trades_shadow()');
  mockActivation.dualWrite=false;mockActivation.strictRead=false;
  const ids=[randomUUID(),randomUUID(),randomUUID()];
  for(let i=0;i<ids.length;i++)await client.query("INSERT INTO trades_diagnostic_requests(id,business_id,issue_type,title,description,service_address) VALUES($1,7,'fixture','Fixture','Fixture',$2)",[ids[i],[null,'','  exact historical  '][i]]);
  expect(await crypto.verify(client,{env:oldEnv,maxRows:1})).toMatchObject({ready:false,complete:false,missing:1});
  expect(await crypto.repairBatch(client,{env:oldEnv,limit:2})).toMatchObject({changed:2});
  expect(await crypto.repairBatch(client,{env:oldEnv})).toMatchObject({changed:1});
  expect(await crypto.verify(client,{env:oldEnv})).toMatchObject({ready:true,checked:3});
  expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:false,authenticatedRetired:3});
  expect(await crypto.repairBatch(client,{env:newEnv,mode:'rotate'})).toMatchObject({changed:3});
  expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:true,authenticatedCurrent:3});
  Object.assign(process.env,newEnv);activate();
  expect((await crypto.getStrict(client,7,ids[0])).service_address).toBeNull();expect((await crypto.getStrict(client,7,ids[1])).service_address).toBe('');
  expect((await crypto.getStrict(client,7,ids[2])).service_address).toBe('  exact historical  ');
  // If another trigger changes the address during the status update, re-read
  // must fail and rollback all changes, rather than return an old address.
  await pg.exec("CREATE FUNCTION synthetic_address_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.service_address='synthetic changed'; RETURN NEW; END; $$; CREATE TRIGGER synthetic_address_mutation BEFORE UPDATE OF status ON trades_diagnostic_requests FOR EACH ROW EXECUTE FUNCTION synthetic_address_mutation()");
  const changed=await call(controller.updateDiagnosticRequest,{business:{id:7},params:{requestId:ids[2]},body:{status:'quoted'}});
  expect(changed.next).toHaveBeenCalledWith(expect.objectContaining({code:'trades_diagnostic_address_unavailable'}));
  expect((await crypto.getStrict(client,7,ids[2]))).toMatchObject({status:'new',service_address:'  exact historical  '});
  await pg.exec('DROP TRIGGER synthetic_address_mutation ON trades_diagnostic_requests; DROP FUNCTION synthetic_address_mutation()');
  await client.query("UPDATE trades_diagnostic_requests SET business_id=8 WHERE id=$1",[ids[2]]);
  expect(await crypto.getStrict(client,7,ids[2])).toBeNull();await expect(crypto.getStrict(client,8,ids[2])).rejects.toThrow('unavailable');
  expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:false,missing:1});
  expect(await crypto.repairBatch(client,{env:newEnv})).toMatchObject({changed:1});
  expect(await crypto.getStrict(client,8,ids[2])).toMatchObject({service_address:'  exact historical  ',business_id:8});
  await client.query('DELETE FROM business_quotes WHERE business_id=8');
  await client.query('DELETE FROM businesses WHERE id=8');expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:true,checked:2,orphan:'0'});
 },30000);
});
