'use strict';
// Use real BEGIN/COMMIT/ROLLBACK around the disposable SQL fixture.
jest.unmock('../utils/transaction');
let mockStage=false,mockRead=false,mockEnv,mockGeneration;
jest.mock('../security/supportAiDraftBodyEncryption',()=>{
  const a=jest.requireActual('../security/supportAiDraftBodyEncryption');
  const opts=()=>({stage:mockStage,read:mockRead,env:mockEnv,generationContext:mockGeneration});
  return {...a,projection:alias=>a.projection(alias,mockRead),
    scopeJoinForRead:()=>a.scopeJoinForRead(mockRead),
    draftProjectionForDiscard:alias=>a.draftProjectionForDiscard(alias,mockRead),
    presentForApply:row=>a.presentForApply(row,opts()),
    findCached:(client,scope,source)=>a.findCached(client,scope,source,opts()),
    insertDraft:(client,values)=>a.insertDraft(client,values,opts())};
});
jest.mock('../services/localAiChat',()=>({isLocalAiConfigured:jest.fn(()=>true),fetchLocalAiChat:jest.fn()}));
jest.mock('../services/websocketService',()=>({broadcastToTicket:jest.fn()}));
jest.mock('../services/auditService',()=>({logAdminAction:jest.fn().mockResolvedValue(undefined)}));
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const draft=jest.requireActual('../security/supportAiDraftBodyEncryption');
const ring=require('../utils/encryptionKeyring');
const foundation=require('../security/blindIndexGeneration');
const controller=require('../controllers/aiChatbotController');
const ai=require('../services/localAiChat'),socket=require('../services/websocketService'),notification=require('../services/notificationService');
const {requireSupportBusinessAccess}=require('../middleware/scopeGates');
const {requestContextMiddleware}=require('../utils/requestContext');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const sentinel='00000000-0000-0000-0000-000000000000';
const staff=uuid(1),second=uuid(2),other=uuid(3),customer=uuid(4),erased=uuid(5),outside=uuid(6);
const convA=uuid(20),convB=uuid(21),convC=uuid(22),convGuest=uuid(23),convErased=uuid(24);
const kek='7'.repeat(64),keys=ring.generateExplicitKeyring({newKekHex:kek,version:'draftold'}),newKeys=ring.generateExplicitKeyring({newKekHex:kek,version:'draftnew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keys),OXSTEED_BLIND_INDEX_KEY:'1'.repeat(64),
  OXSTEED_BLIND_INDEX_NEXT_KEY:'2'.repeat(64),OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-draft-fixture'};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...keys.map(k=>({...k,status:'retired'})),...newKeys])};
const next={...env,OXSTEED_BLIND_INDEX_NEXT_KEY:'3'.repeat(64),OXSTEED_BLIND_INDEX_NEXT_GENERATION_ID:'bi-draft-next'};
const context=e=>foundation.testOnly.createContext(e);
const source='Exact source العربية\nCaseSensitive',reply='Synthetic reply Français';
const sample={id:uuid(10),business_id:1,conversation_id:convA,requested_by:staff,language:'en',source_content:source,draft_content:reply};
const options={env,generationContext:context(env)};
function shadow(row,opts=options){return {...row,...draft.seal(row,opts)};}
beforeEach(()=>{resetMocks();jest.clearAllMocks();mockStage=false;mockRead=false;mockEnv=env;mockGeneration=context(env);
  ai.fetchLocalAiChat.mockResolvedValue({ok:true,reply});});

test('hard OFF and central generation gate, row/field binding, exact scope/case/language and empty/null',async()=>{
  expect(draft.STAGE_SUPPORT_AI_DRAFT_BODIES).toBe(false);
  expect(draft.READ_SUPPORT_AI_DRAFT_BODIES).toBe(false);
  expect(draft.SUPPORT_AI_DRAFT_CUTOVER_APPROVED).toBe(false);
  expect(()=>draft.seal(sample,{env})).toThrow(); // actual source-disabled foundation
  await expect(draft.ownerBatch({})).rejects.toMatchObject({code:'support_ai_draft_encryption_stage_disabled'});
  await expect(require('../scripts/supportAiDraftBodyEncryption').main([])).rejects.toMatchObject({code:'support_ai_draft_encryption_stage_disabled'});
  for(const values of [[source,reply],['',''],['é','日本語']]){
    const row={...sample,source_content:values[0],draft_content:values[1]},sealed=shadow(row);
    expect(draft.decrypt(sealed,options)).toEqual({source_content:values[0],draft_content:values[1]});
    for(const bad of [{id:uuid(11)},{requested_by:second},{business_id:2},{conversation_id:convB},{language:'fr'},
      {source_content_index_generation:'bi-stale'},{source_content_index_probe:'f'.repeat(64)},{source_content_blind_index:'f'.repeat(64)},
      {content_encryption_version:1},{draft_content_encrypted:sealed.source_content_encrypted}])
      expect(()=>draft.decrypt({...sealed,...bad},options)).toThrow();
    expect(()=>draft.decrypt(sealed,{env:next,generationContext:context(next)})).toThrow();
  }
  const a=shadow(sample);
  expect(shadow({...sample,requested_by:second}).source_content_blind_index).toBe(a.source_content_blind_index);
  for(const change of [{conversation_id:convB},{business_id:2},{language:'fr'},{source_content:source.toLowerCase()}])
    expect(shadow({...sample,...change}).source_content_blind_index).not.toBe(a.source_content_blind_index);
  expect(()=>draft.seal({...sample,source_content:null},options)).toThrow();
  expect(()=>draft.seal({...sample,requested_by:sentinel},options)).toThrow();
  expect(()=>draft.seal({...sample,draft_content:'x'.repeat(5001)},options)).toThrow();
  expect(()=>draft.seal(sample,{env:{...env,OXSTEED_DEK_KEYRING:undefined},generationContext:context(env)})).toThrow();
});
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual SQL and authorized draft generate/cache/apply/discard, provider-free rollback, proof/rotation and erasure',async()=>{
  const {PGlite}=require(mod),pg=new PGlite();
  try{
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz);
      CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid,deleted_at timestamptz);
      CREATE TABLE business_members(business_id int,member_id uuid,status text,role text);
      CREATE TABLE support_employers(id uuid PRIMARY KEY,kind text,business_id int);
      CREATE TABLE support_agents(id uuid PRIMARY KEY,user_id uuid,employer_id uuid,status text,created_at timestamptz DEFAULT now());`);
    const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
    for(const name of ['139_support_conversations.sql','378_public_support_guest_chat.sql','401_support_ai_reply_drafts.sql'])await pg.exec(file(name));
    await pg.exec(file('99988_cost_performance_controls.sql').match(/CREATE INDEX IF NOT EXISTS support_ai_pending_content_cache[^;]*;/)[0]);
    const migration=file('20261227052000_support_ai_draft_body_encryption.sql');await pg.exec(migration);await pg.exec(migration);
    for(const id of [sentinel,staff,second,other,customer,erased,outside])await pg.query('INSERT INTO users VALUES($1,NULL)',[id]);
    await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[erased]);
    await pg.query('INSERT INTO businesses VALUES(1,$1,NULL),(2,$2,NULL)',[staff,other]);
    await pg.query("INSERT INTO business_members VALUES(1,$1,'active','support_agent')",[second]);
    for(const [id,b,c] of [[convA,1,customer],[convB,1,customer],[convC,2,customer],[convGuest,1,null],[convErased,1,erased]])
      await pg.query("INSERT INTO support_conversations(id,business_id,customer_id,subject) VALUES($1,$2,$3,'Fixture')",[id,b,c]);
    const queries=[];
    mockQuery.mockImplementation(async(sql,params)=>{queries.push(sql);const r=await pg.query(sql,params);return {...r,rowCount:r.affectedRows??r.rows.length};});
    const app=express();app.use(requestContextMiddleware);app.use(express.json());app.use((req,res,next)=>{
      const id=req.headers['x-fixture-actor'];if(id)req.user={id,role:id===customer?'customer':'business'};next();
    });
    const gate=requireSupportBusinessAccess('conversations');
    app.post('/:businessId/ai/message',gate,controller.sendMessage);
    app.post('/:businessId/ai/drafts/:draftId/apply',gate,rejectImpersonated,controller.applyDraft);
    app.post('/:businessId/ai/drafts/:draftId/discard',gate,controller.discardDraft);
    const generate=(actor=staff,conv=convA,content=source,lang='en',b=1)=>{
      let r=request(app).post('/'+b+'/ai/message');if(actor)r=r.set('x-fixture-actor',actor);
      return r.send({conversationId:conv,content,language:lang});
    };
    const action=(id,op,actor=staff,b=1)=>request(app).post('/'+b+'/ai/drafts/'+id+'/'+op).set('x-fixture-actor',actor);
    const get=async id=>(await pg.query('SELECT * FROM support_ai_reply_drafts WHERE id=$1',[id])).rows[0];
    const messages=async conv=>(await pg.query('SELECT * FROM support_conversation_messages WHERE conversation_id=$1',[conv])).rows;
    const tx=(_,fn)=>pg.transaction(fn);
    const owner=(mode,extra={})=>draft.ownerRun({db:pg,transaction:tx,mode,limit:100,...options,...extra});
    expect((await generate(null)).status).toBe(401);
    expect((await generate(outside)).status).toBe(403);
    expect((await generate(other,convA,source,'en',2)).status).toBe(404);
    const legacy=await generate();expect(legacy.status).toBe(201);
    expect((await get(legacy.body.data.id)).source_content_encrypted).toBeNull();
    const legacyHit=await generate(second);expect(legacyHit.status).toBe(201);
    expect(legacyHit.body.data.id).toBe(legacy.body.data.id);
    expect(legacyHit.body.data).not.toHaveProperty('source_content_encrypted');
    expect(ai.fetchLocalAiChat).toHaveBeenCalledTimes(1);
    expect(await messages(convA)).toHaveLength(0);

    mockStage=true;mockRead=true;
    expect((await generate(second)).status).toBe(503); // legacy pending cache has no proof
    expect(ai.fetchLocalAiChat).toHaveBeenCalledTimes(1);
    expect(await owner('backfill')).toMatchObject({staged:1,failed:0});
    expect(await owner('verify')).toMatchObject({verified:1,failed:0});
    const hit=await generate(second);expect(hit.status).toBe(201);expect(hit.body.data.id).toBe(legacy.body.data.id);
    expect(hit.body.data).toMatchObject({source_content:source,draft_content:reply,requested_by:staff});
    for(const key of Object.keys(hit.body.data))expect(key).not.toMatch(/encrypted|blind_index|index_probe|index_generation|encryption_version/);
    expect(ai.fetchLocalAiChat).toHaveBeenCalledTimes(1);
    const variant=await generate(second,convA,source.toLowerCase());expect(variant.status).toBe(201);
    const scoped=await generate(staff,convB,source);expect(scoped.status).toBe(201);
    const french=await generate(staff,convA,source,'fr');expect(french.status).toBe(201);
    expect(ai.fetchLocalAiChat).toHaveBeenCalledTimes(4);
    expect((await get(variant.body.data.id)).source_content_blind_index).not.toBe((await get(scoped.body.data.id)).source_content_blind_index);
    expect((await action(legacy.body.data.id,'apply',other,2)).status).toBe(404);
    expect((await action(legacy.body.data.id,'apply',customer)).status).toBe(403);
    expect(await messages(convA)).toHaveLength(0);

    // Wrong generation never becomes a cache miss/provider invocation.
    mockGeneration=context(next);
    expect((await generate(second)).status).toBe(503);expect(ai.fetchLocalAiChat).toHaveBeenCalledTimes(4);
    mockGeneration=context(env);
    const stored=await get(legacy.body.data.id);
    const variantBefore=await get(variant.body.data.id);
    await pg.query("UPDATE support_ai_reply_drafts SET source_content_blind_index=$1,created_at=NOW()+INTERVAL '1 second' WHERE id=$2",
      [stored.source_content_blind_index,variantBefore.id]);
    expect((await generate(second)).status).toBe(503);expect(ai.fetchLocalAiChat).toHaveBeenCalledTimes(4);
    await pg.query("UPDATE support_ai_reply_drafts SET source_content_blind_index=$1,created_at=$2 WHERE id=$3",
      [variantBefore.source_content_blind_index,variantBefore.created_at,variantBefore.id]);
    await pg.query('UPDATE support_ai_reply_drafts SET draft_content_encrypted=$1 WHERE id=$2',[(await get(scoped.body.data.id)).draft_content_encrypted,stored.id]);
    expect((await action(stored.id,'apply',second)).status).toBe(500);
    expect(await messages(convA)).toHaveLength(0);expect((await get(stored.id)).status).toBe('pending');
    expect(socket.broadcastToTicket).not.toHaveBeenCalled();expect(notification.sendNotification).not.toHaveBeenCalled();
    await pg.query('UPDATE support_ai_reply_drafts SET draft_content_encrypted=$1 WHERE id=$2',[stored.draft_content_encrypted,stored.id]);
    // Fail after the message INSERT and draft status UPDATE, at the actual
    // conversation counter write. The original transaction must roll back
    // both earlier mutations and avoid sending any notification.
    await pg.exec("ALTER TABLE support_conversations ADD CONSTRAINT fixture_fail_message_increment CHECK (message_count=0)");
    expect((await action(stored.id,'apply',second)).status).toBe(500);
    expect(await messages(convA)).toHaveLength(0);
    expect((await get(stored.id)).status).toBe('pending');
    expect(socket.broadcastToTicket).not.toHaveBeenCalled();expect(notification.sendNotification).not.toHaveBeenCalled();
    await pg.exec("ALTER TABLE support_conversations DROP CONSTRAINT fixture_fail_message_increment");
    const applied=await action(stored.id,'apply',second);expect(applied.status).toBe(201);
    expect((await messages(convA))[0]).toMatchObject({content:reply,sender_id:second,is_agent:true,is_ai:true});
    expect((await get(stored.id))).toMatchObject({status:'applied',applied_by:second,draft_content_encrypted:stored.draft_content_encrypted});
    expect(socket.broadcastToTicket).toHaveBeenCalledTimes(1);expect(notification.sendNotification).toHaveBeenCalledTimes(1);
    expect((await action(stored.id,'apply')).status).toBe(409);
    expect((await action(french.body.data.id,'discard')).status).toBe(200);expect(await messages(convA)).toHaveLength(1);
    expect((await get(french.body.data.id)).status).toBe('discarded');

    // Legacy mutation invalidates both body shadows and index; cached replay
    // is disabled until proof, and old DEK rotates without changing cache root.
    const variantId=variant.body.data.id;
    await pg.query("UPDATE support_ai_reply_drafts SET source_content='Edited exact' WHERE id=$1",[variantId]);
    expect((await get(variantId)).content_encryption_version).toBeNull();
    expect(await owner('backfill')).toMatchObject({staged:1,failed:0});
    const beforeRotate=await get(variantId),rotOptions={env:rotated,generationContext:context(rotated)};
    expect(await owner('verify',rotOptions)).toMatchObject({activeKeyMismatch:4});
    expect(await owner('rotate',rotOptions)).toMatchObject({rotated:4,failed:0});
    expect(await owner('verify',rotOptions)).toMatchObject({verified:4,failed:0});
    expect((await get(variantId)).source_content_blind_index).toBe(beforeRotate.source_content_blind_index);
    expect(await owner('verify',{env:next,generationContext:context(next)})).toMatchObject({generationMismatch:4});

    // Erasure reassignment does not invent ownership or retain an old shadow;
    // no historical guest or pseudonymized customer is swept.
    await pg.query('UPDATE support_ai_reply_drafts SET requested_by=$1 WHERE id=$2',[sentinel,stored.id]);
    expect((await get(stored.id)).draft_content_encrypted).toBeNull();
    for(const [id,conv] of [[uuid(100),convGuest],[uuid(101),convErased]])
      await pg.query("INSERT INTO support_ai_reply_drafts(id,business_id,conversation_id,requested_by,source_content,draft_content) VALUES($1,1,$2,$3,'Fixture','Fixture')",[id,conv,staff]);
    expect(await owner('backfill',rotOptions)).toMatchObject({erasedBlocked:3,staged:0,failed:0});
    // CAS rejects a stale snapshot, rolls back even a synthetic concurrent
    // modification performed in the same fixture transaction.
    await pg.query("INSERT INTO support_ai_reply_drafts(id,business_id,conversation_id,requested_by,source_content,draft_content) VALUES($1,1,$2,$3,'CAS source','CAS draft')",[uuid(102),convA,staff]);
    const raceTx=(_,fn)=>pg.transaction(async client=>fn({query:async(sql,params)=>{
      if(/UPDATE support_ai_reply_drafts SET\s+source_content_encrypted/.test(sql))
        await client.query("UPDATE support_ai_reply_drafts SET source_content='raced' WHERE id=$1",[uuid(102)]);
      return client.query(sql,params);
    }}));
    expect(await owner('backfill',{...rotOptions,transaction:raceTx})).toMatchObject({failed:1,staged:0});
    expect((await get(uuid(102))).source_content).toBe('CAS source');
    await pg.query('DELETE FROM support_conversations WHERE id=$1',[convB]);expect(await get(scoped.body.data.id)).toBeUndefined();
    expect(queries.some(sql=>/source_content_blind_index=\$6/.test(sql))).toBe(true);
    expect(queries.filter(sql=>/source_content_blind_index=\$6/.test(sql)).every(sql=>!sql.includes('md5(source_content)'))).toBe(true);
  }finally{await pg.close();}
},60000);
