'use strict';
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
jest.mock('../db',()=>({query:jest.fn(),connect:jest.fn()}));
jest.mock('../utils/transaction',()=>({...jest.requireActual('../utils/transaction'),withTransaction:jest.fn()}));
jest.mock('../utils/storage',()=>({generateKey:jest.fn(),uploadFile:jest.fn(),deleteFile:jest.fn(),getSignedDownloadUrl:jest.fn(async()=>'/synthetic-receipt'),normalizeStorageKey:key=>key}));
jest.mock('../services/scopeModel',()=>({...jest.requireActual('../services/scopeModel'),resolveRestaurantAccess:jest.fn()}));
jest.mock('../services/restaurantCreditRevocationService',()=>({...jest.requireActual('../services/restaurantCreditRevocationService'),assertNewRestaurantCreditAllowed:jest.fn(async()=>{})}));
jest.mock('../services/creditDirectionFreezeService',()=>({...jest.requireActual('../services/creditDirectionFreezeService'),assertDirectionOpen:jest.fn(async()=>{})}));
jest.mock('../services/restaurantTopupService',()=>({...jest.requireActual('../services/restaurantTopupService'),getLoadPolicy:jest.fn(async()=>'manual')}));
jest.mock('../services/restaurantCreditDeriskService',()=>({...jest.requireActual('../services/restaurantCreditDeriskService'),assertTrialCapAllows:jest.fn(async()=>{})}));
jest.mock('../services/foodCreditFraudService',()=>({screenLoadRequest:jest.fn(async()=>{}),screenPostCreateAnomalies:jest.fn(async()=>{})}));
const db=require('../db'),storage=require('../utils/storage'),wallet=require('../controllers/foodWalletController');
const {withTransaction}=require('../utils/transaction'),scope=require('../services/scopeModel');
const proofService=require('../services/foodWalletProofService'),cleanup=require('../services/storageCleanupService');
const owner='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002';
const proof='00000000-0000-4000-8000-000000000003',proof2='00000000-0000-4000-8000-000000000004';
const source='food-wallet-load-proofs/7/'+owner+'/'+'a'.repeat(32)+'.pdf';
const bytes=Buffer.from('%PDF synthetic receipt'),file={buffer:bytes,size:bytes.length,mimetype:'application/pdf',originalname:'receipt.pdf'};
const migration=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const app=express();app.use(express.json());app.use((req,res,next)=>{req.user={id:req.get('x-fixture-actor')||owner};next();});
app.post('/r/:restaurantId/requests',wallet.createMyWalletLoadRequest);
app.get('/r/:restaurantId/requests/:requestId/proof',wallet.getCustomerWalletLoadRequestProof);
app.use(require('../middleware/errorHandler').errorHandler);
const url=process.env.STATEMENT_TEST_DATABASE_URL||'';
function disposable(raw){try{const u=new URL(raw);return ['postgres:','postgresql:'].includes(u.protocol)&&['localhost','127.0.0.1','::1','[::1]'].includes(u.hostname)&&/^\/(credit_statement_test|pa_t\d+)$/.test(u.pathname);}catch{return false;}}
if(url&&!disposable(url))throw Error('Food wallet proof test requires loopback disposable PG');
async function makeFixture(kind){
  let database,close,tx;
  if(kind==='wasm'){
    const {PGlite}=require(process.env.PGLITE_MODULE);database=new PGlite();
    close=()=>database.close();tx=work=>database.transaction(client=>work({query:async(sql,args)=>{const result=await client.query(sql,args);return {...result,rowCount:result.affectedRows??result.rows.length};}}));
  }else{
    const {Pool}=jest.requireActual('pg'),schema='proof_fixture_'+require('crypto').randomBytes(6).toString('hex');
    const bootstrap=new Pool({connectionString:url});await bootstrap.query('CREATE SCHEMA '+schema);
    database=new Pool({connectionString:url,options:'-c search_path='+schema+',public'});
    close=async()=>{await database.end();await bootstrap.query('DROP SCHEMA '+schema+' CASCADE');await bootstrap.end();};
    tx=work=>jest.requireActual('../utils/transaction').withTransaction(database,work,'synthetic_concurrent_proof_claim');
  }
  const run=async(sql,args)=>{const result=await database.query(sql,args);return kind==='wasm'?{...result,rowCount:result.affectedRows??result.rows.length}:result;};
  const exec=sql=>kind==='wasm'?database.exec(sql):database.query(sql);
  await exec(`CREATE TABLE users(id uuid PRIMARY KEY,profile_photo_url text);
    CREATE TABLE businesses(id bigint PRIMARY KEY,cover_image_url text,cover_photo_url text,logo_url text);
    CREATE TABLE food_restaurants(id bigint PRIMARY KEY,business_id bigint,display_name text,currency_code text,status text);
    CREATE TABLE restaurant_topups(status text);
    CREATE TABLE restaurant_topup_eligibility(restaurant_id bigint,status text);
    CREATE TABLE restaurant_staff_documents(storage_key text,encrypted_storage_key text,deleted_at timestamptz);
    CREATE TABLE restaurant_sop_acknowledgements(signature_storage_key text);
    CREATE TABLE helper_profiles(cover_image_url text,cover_photo_url text,profile_photo_url text);
    CREATE TABLE marketplace_products(product_image_url text);CREATE TABLE qr_codes(logo_url text);
    CREATE TABLE support_conversation_messages(attachment_url text);`);
  for(const n of ['349_food_customer_wallet_load_approvals.sql','20261207170400_credit25_money_restaurant_loads.sql','779_storage_deletion_queue.sql','20261227042800_food_wallet_load_proof_encryption.sql'])await exec(migration(n));
  await run('INSERT INTO users(id) VALUES ($1),($2)',[owner,other]);
  await exec("INSERT INTO businesses(id) VALUES(7),(8); INSERT INTO food_restaurants(id,business_id,display_name,currency_code,status) VALUES(7,7,'Fixture','USD','active'),(8,8,'Other','USD','active')");
  const objects=new Map();
  db.query.mockImplementation(run);
  withTransaction.mockImplementation(async(_pool,work)=>tx(work));
  scope.resolveRestaurantAccess.mockResolvedValue({effective_role:'manager'});
  storage.generateKey.mockReturnValue(source);
  storage.uploadFile.mockImplementation(async(k,b)=>{if(Buffer.isBuffer(k)){b=k;k=storage.generateKey();}expect((await run('SELECT 1 FROM storage_deletion_queue WHERE storage_key=$1',[k])).rows).toHaveLength(1);objects.set(k,b);return k;});
  storage.deleteFile.mockImplementation(async k=>objects.delete(k));
  return {run,tx,close,objects};
}
const initiate=(id,key,actor=owner,restaurant=7)=>request(app).post('/r/'+restaurant+'/requests').set('x-fixture-actor',actor).send({amountCents:1234,idempotencyKey:key,proofUploadId:id});
const pgKinds=[...(process.env.PGLITE_MODULE?['wasm']:[]),...(disposable(url)?['postgres']:[])];
describe.each(pgKinds.length?pgKinds:['unavailable'])('actual database %s',kind=>{
  const actual=kind==='unavailable'?test.skip:test;
  actual('two competing requests use the same proof once, same retry replays, wrong binding/owner/scope fail closed',async()=>{
    const f=await makeFixture(kind);
    try{
      await f.run('INSERT INTO food_wallet_load_proofs(id,restaurant_id,customer_id,storage_key,mime_type,size_bytes,file_name,sha256) VALUES($1,7,$2,$3,$4,$5,$6,$7),($8,7,$2,$9,$4,$5,$6,$7)',[proof,owner,source,'application/pdf',bytes.length,'receipt.pdf','a'.repeat(64),proof2,source.replace('a'.repeat(32),'b'.repeat(32))]);
      const results=await Promise.all([initiate(proof,'intent-a'),initiate(proof,'intent-b')]);
      expect(results.map(r=>r.status).sort()).toEqual([201,409]);
      const winner=results.find(r=>r.status===201).body.loadRequest;
      expect(winner.amountCents).toBe(1234);expect(winner.currencyCode).toBe('USD');expect(winner.status).toBe('pending');
      expect((await f.run('SELECT COUNT(*)::int n FROM food_customer_wallet_load_requests')).rows[0].n).toBe(1);
      const replay=await initiate(proof,winner.idempotencyKey);
      expect(replay.status).toBe(200);expect(replay.body.loadRequest.id).toBe(winner.id);
      expect((await initiate(proof2,winner.idempotencyKey)).status).toBe(409);
      expect((await initiate(proof,'another-actor',other)).status).toBe(404);
      expect((await initiate(proof,'other-restaurant',owner,8)).status).toBe(404);
      expect((await f.run('SELECT COUNT(*)::int n FROM food_customer_wallet_load_requests')).rows[0].n).toBe(1);
      expect(String((await f.run('SELECT request_id FROM food_wallet_load_proofs WHERE id=$1',[proof])).rows[0].request_id)).toBe(winner.id);
      scope.resolveRestaurantAccess.mockResolvedValueOnce({effective_role:'staff'});
      expect((await request(app).get('/r/7/requests/'+winner.id+'/proof')).status).toBe(403);
      expect(storage.getSignedDownloadUrl).not.toHaveBeenCalled();
      const legitimate=await request(app).get('/r/7/requests/'+winner.id+'/proof');
      expect(legitimate.status).toBe(200);expect(legitimate.body.url).toBe('/synthetic-receipt');
      expect((await request(app).get('/r/8/requests/'+winner.id+'/proof')).status).toBe(404);
      // Historical inconsistent row: same restaurant but different owner,
      // or proof's actual binding references a different request. Not mended.
      await f.run("UPDATE food_customer_wallet_load_requests SET customer_id=$1 WHERE id=$2",[other,winner.id]);
      expect((await request(app).get('/r/7/requests/'+winner.id+'/proof')).status).toBe(404);
      await f.run("UPDATE food_customer_wallet_load_requests SET customer_id=$1 WHERE id=$2",[owner,winner.id]);
      await f.run('UPDATE food_wallet_load_proofs SET request_id=NULL WHERE id=$1',[proof]);
      expect((await request(app).get('/r/7/requests/'+winner.id+'/proof')).status).toBe(404);
      expect((await initiate(proof,winner.idempotencyKey)).status).toBe(409);
      const simultaneousReplay=await Promise.all([initiate(proof2,'same-intent'),initiate(proof2,'same-intent')]);
      expect(simultaneousReplay.map(r=>r.status).sort()).toEqual([200,201]);
      expect(simultaneousReplay[0].body.loadRequest.id).toBe(simultaneousReplay[1].body.loadRequest.id);
      expect((await f.run('SELECT COUNT(*)::int n FROM food_customer_wallet_load_requests')).rows[0].n).toBe(2);
    }finally{await f.close();}
  },30000);
  actual('durable upload reserved before put; uncertain committed row kept and rolled back upload reclaimed',async()=>{
    const f=await makeFixture(kind);
    try{
      withTransaction.mockImplementationOnce(async(_pool,work)=>{await f.tx(work);throw Error('synthetic lost commit acknowledgement');});
      await expect(proofService.uploadProof({restaurantId:7,customerId:owner,file})).rejects.toThrow('lost commit acknowledgement');
      expect(f.objects.has(source)).toBe(true);
      await f.run("UPDATE storage_deletion_queue SET not_before=NOW()-interval '1 hour'");
      expect((await cleanup.processStorageDeletionQueue()).kept).toBe(1);
      expect(f.objects.has(source)).toBe(true);
      // Unclaimed original and encrypted shadow both retain exact references.
      const shadow='private/encrypted-food-wallet-load-proofs/'+'d'.repeat(64)+'.enc';
      await f.run("UPDATE food_wallet_load_proofs SET encrypted_storage_key=$1,encrypted_payload_format='food-wallet-load-proof-v2',encrypted_at=NOW() WHERE storage_key=$2",[shadow,source]);
      f.objects.set(shadow,Buffer.from('synthetic shadow'));
      await f.run("INSERT INTO storage_deletion_queue(storage_key,reason,not_before) VALUES($1,'fixture',NOW()-interval '1 hour')",[shadow]);
      expect((await cleanup.processStorageDeletionQueue()).kept).toBe(1);
      expect(f.objects.has(shadow)).toBe(true);
      const loser=source.replace('a'.repeat(32),'c'.repeat(32));storage.generateKey.mockReturnValue(loser);
      withTransaction.mockImplementationOnce(async(_pool,work)=>f.tx(async client=>{await work(client);throw Error('synthetic rollback');}));
      await expect(proofService.uploadProof({restaurantId:7,customerId:owner,file})).rejects.toThrow('rollback');
      expect(f.objects.has(loser)).toBe(true);
      await f.run("UPDATE storage_deletion_queue SET not_before=NOW()-interval '1 hour'");
      expect((await cleanup.processStorageDeletionQueue()).deleted).toBe(1);
      expect(f.objects.has(loser)).toBe(false);expect(f.objects.has(source)).toBe(true);
    }finally{await f.close();}
  },30000);
});
beforeEach(()=>jest.clearAllMocks());
