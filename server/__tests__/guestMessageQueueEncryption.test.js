'use strict';
let mockStage=false,mockRead=false,mockChildStage=false,mockEnv;
jest.mock('../security/guestMessageQueueEncryption',()=>{
  const actual=jest.requireActual('../security/guestMessageQueueEncryption');
  return {...actual,
    enqueue:(client,id,message)=>actual.enqueue(client,id,message,{stage:mockStage,env:mockEnv}),
    pendingMessages:(client,id)=>actual.pendingMessages(client,id,{stage:mockStage,read:mockRead,env:mockEnv}),
  };
});
jest.mock('../security/guestProfileMessageEncryption',()=>{
  const actual=jest.requireActual('../security/guestProfileMessageEncryption');
  return {...actual,insertGuestMessage:(db,name,values,options)=>actual.insertGuestMessage(db,name,values,{...options,stage:mockChildStage,env:mockEnv})};
});
jest.mock('../services/notificationService',()=>({sendNotification:jest.fn().mockResolvedValue({success:true})}));
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const queue=jest.requireActual('../security/guestMessageQueueEncryption'),ring=require('../utils/encryptionKeyring');
const child=jest.requireActual('../security/guestProfileMessageEncryption');
const controller=require('../controllers/guestChatController');
const socket=require('../services/socketService');
const notifications=require('../services/notificationService');
const body='Original queue body العربية\n  ';
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const helper=uuid(1),owner=uuid(2),erased=uuid(3),outsider=uuid(4),missing=uuid(5);
const kek='7'.repeat(64),keys=ring.generateExplicitKeyring({newKekHex:kek,version:'queueold'}),newKeys=ring.generateExplicitKeyring({newKekHex:kek,version:'queuenew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keys)};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...keys.map(k=>({...k,status:'retired'})),...newKeys])};
const row={id:'9007199254740993',session_id:uuid(10),sender_type:'guest',sender_id:null,message:body};
function shadow(input,key=env){return {...input,message_encrypted:queue.seal(input,key),message_encryption_version:2};}
beforeEach(()=>{resetMocks();jest.clearAllMocks();mockStage=false;mockRead=false;mockChildStage=false;mockEnv=env;});

test('literal gates OFF, exact authenticated BIGINT/session/sender/nullable UUID context and content',async()=>{
  expect(queue.STAGE_GUEST_MESSAGE_QUEUE).toBe(false);
  expect(queue.READ_GUEST_MESSAGE_QUEUE).toBe(false);
  expect(queue.GUEST_MESSAGE_QUEUE_CUTOVER_APPROVED).toBe(false);
  await expect(queue.ownerBatch({})).rejects.toMatchObject({code:'guest_message_queue_encryption_stage_disabled'});
  const cli=require('../scripts/guestMessageQueueEncryption');
  await expect(cli.main(['--backfill','--owner-approved-bounded-run','--after-id','0','--limit','1']))
    .rejects.toMatchObject({code:'guest_message_queue_encryption_stage_disabled'});
  for(const message of ['',body,'s\u0001n']){
    for(const sender of [null,helper])for(const type of ['guest','helper','system']){
      const original={...row,message,sender_id:sender,sender_type:type},sealed=shadow(original);
      expect(queue.decrypt(sealed,env)).toBe(message);
      expect(queue.decrypt({...sealed,session_id:original.session_id.toUpperCase()},env)).toBe(message);
      for(const changed of [
        {id:'9007199254740994'}, {id:Number(row.id)}, {id:'9223372036854775808'},
        {session_id:uuid(11)}, {sender_type:type==='guest'?'helper':'guest'}, {sender_id:sender===null?helper:null},
        {message_encryption_version:1}, {message_encrypted:null},
      ])expect(()=>queue.decrypt({...sealed,...changed},env)).toThrow();
    }
  }
  for(const invalid of [
    {...row,message:null},{...row,message:'x'.repeat(queue.MAX_BODY_BYTES+1)},
    {...row,sender_type:'system_ai'},{...row,sender_id:undefined},
    {...row,id:'01'},
  ])expect(()=>queue.seal(invalid,env)).toThrow();
  expect(()=>queue.seal(row,{ENCRYPTION_KEY:'a'.repeat(64)})).toThrow();
  expect(()=>queue.decrypt(shadow(row),{...env,OXSTEED_KEK:'b'.repeat(64)})).toThrow();
  const sealed=shadow(row),parts=sealed.message_encrypted.split('.');
  parts[4]=parts[4].slice(0,-1)+(parts[4].endsWith('A')?'B':'A');
  expect(()=>queue.decrypt({...sealed,message_encrypted:parts.join('.')},env)).toThrow();
});

const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual PG token/staff scope, queue/drain child insertion and rollback, exact owner proof/rotation and retention',async()=>{
  const {PGlite}=require(mod),pg=new PGlite();
  try{
    await pg.exec(`CREATE TABLE users(id uuid PRIMARY KEY,is_active bool,deleted_at timestamptz,pseudonymized_at timestamptz);
      CREATE TABLE businesses(id integer PRIMARY KEY);
      CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY);
      CREATE TABLE conversations(id uuid PRIMARY KEY);
      CREATE TABLE support_agents(user_id uuid,status text);
      CREATE TABLE order_sms_budgets(user_id uuid,order_key text,day date);`);
    const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
    for(const n of ['085_allow_guest_contact_and_guest_chat.sql','098_guest_chat_enhanced.sql','099_guest_chat_constraints.sql',
      '100_guest_chat_messages.sql','544_profile_chat_idempotency.sql','559_guest_profile_chat_schema_repair.sql',
      '20261202122600_guest_chat_inbound_helper_nullable.sql','20261225000000_guest_profile_chat_attachments.sql',
      '20261227030600_guest_profile_message_encryption.sql'])await pg.exec(file(n));
    await pg.exec(file('360_user_visible_case_links.sql').match(/ALTER TABLE guest_profile_chat_inbound[\s\S]*?;/)[0]);
    const migration=file('20261227051600_guest_message_queue_content_encryption.sql');
    await pg.exec(migration);await pg.exec(migration); // migration idempotent
    for(const id of [helper,owner,erased,outsider])await pg.query('INSERT INTO users VALUES($1,true,NULL,NULL)',[id]);
    await pg.query("UPDATE users SET pseudonymized_at=NOW() WHERE id=$1",[erased]);
    await pg.query("INSERT INTO support_agents VALUES($1,'active')",[helper]);
    // Force a real sequence ID above JS safe integer range.
    await pg.exec("SELECT setval(pg_get_serial_sequence('chat_message_queue','id'),9007199254740992,false)");
    const create=async(id,guestId=null)=>{
      await pg.query(`INSERT INTO guest_profile_chat_inbound(id,guest_name,guest_email,message,session_status,ai_summary,guest_id)
           VALUES($1,'Fixture','synthetic@example.invalid',NULL,'helper_takeover_requested','Fixture AI summary',$2)`,[id,guestId]);
    };
    const a=uuid(10),b=uuid(11),c=uuid(12),d=uuid(13),e=uuid(14),f=uuid(15);
    await create(a,owner);await create(b);await create(c);await create(d,erased);await create(e);await create(f);
    const queries=[];
    mockQuery.mockImplementation(async(sql,params)=>{queries.push(sql);const r=await pg.query(sql,params);return {...r,rowCount:r.affectedRows??r.rows.length};});
    const app=express();app.use(express.json());app.use((req,res,next)=>{
      if(req.headers['x-actor'])req.user={id:req.headers['x-actor'],role:'helper'};next();
    });
    app.post('/guest/:sessionId',controller.sendGuestMessage);
    app.post('/claim/:sessionId',controller.helperClaimSession);
    app.use((err,req,res,next)=>res.status(err.status||500).json({code:err.code,error:err.message}));
    const send=(id,text,token=controller.createGuestToken(id))=>request(app).post('/guest/'+id).set('Authorization','Guest '+token).send({message:text});
    const claim=(id,actor)=>{const r=request(app).post('/claim/'+id);return actor?r.set('x-actor',actor):r;};
    const status=async id=>(await pg.query('SELECT session_status FROM guest_profile_chat_inbound WHERE id=$1',[id])).rows[0].session_status;
    const queued=async id=>(await pg.query('SELECT id::text AS id,session_id,sender_type,sender_id,message,message_encrypted,message_encryption_version,processed_at FROM chat_message_queue WHERE session_id=$1 ORDER BY id',[id])).rows;
    const childRows=async id=>(await pg.query('SELECT id::text AS id,session_id,sender_type,sender_name,message,client_message_id,message_encrypted,message_encryption_version FROM guest_profile_chat_messages WHERE session_id=$1 ORDER BY id',[id])).rows;
    const tx=(_,fn)=>pg.transaction(fn);

    // Source OFF keeps original queue insert, NULL sender and no accidental
    // fields; source ON must not widen that token or staff authorization.
    const legacy=await send(a,'Legacy pending body');
    expect(legacy.status).toBe(201);expect(legacy.body).toMatchObject({messageId:null,queued:true});
    expect((await queued(a))[0]).toMatchObject({sender_type:'guest',sender_id:null,message_encrypted:null,message_encryption_version:null});
    mockStage=true;mockRead=true;mockChildStage=true;
    expect((await send(a,'Wrong scope',controller.createGuestToken(b))).status).toBe(401);
    expect((await claim(a,outsider)).status).toBe(403);
    expect((await claim(a)).status).toBe(401);
    expect(await queued(a)).toHaveLength(1);
    const staged=await send(a,body);
    expect(staged.status).toBe(201);expect(staged.body.queued).toBe(true);
    expect((await send(b,'Other scoped body')).status).toBe(201);
    expect(socket.broadcastGuestChatMessage).not.toHaveBeenCalled();
    expect(notifications.sendNotification).not.toHaveBeenCalled();
    const before=await queued(a);
    expect(before[1].id).toBe('9007199254740993');
    expect(before[1].message).toBe(body);
    expect(queue.decrypt(before[1],env)).toBe(body);
    expect(before[1].message_encrypted).not.toContain(body);
    // Strict pending read may not substitute legacy plaintext. A failed
    // claim rolls back the session state and all child/queue/drain events.
    const denied=await claim(a,helper);
    expect(denied.status).toBe(503);
    expect(await status(a)).toBe('helper_takeover_requested');
    expect(await childRows(a)).toHaveLength(0);
    expect((await queued(a)).every(x=>x.processed_at===null)).toBe(true);
    expect((await pg.query('SELECT count(*)::int AS n FROM chat_monitoring_log WHERE session_id=$1',[a])).rows[0].n).toBe(0);

    const done=await queue.ownerRun({db:pg,transaction:tx,env,mode:'backfill'});
    expect(done).toMatchObject({staged:1,failed:0});
    // Existing canonical ordering is created_at ASC, not a new sort key.
    await pg.query("UPDATE chat_message_queue SET created_at='2020-01-01' WHERE id=$1",[before[0].id]);
    const stagedCipher=(await queued(a))[1].message_encrypted;
    expect((await claim(a,helper)).status).toBe(200);
    expect(await status(a)).toBe('helper_assigned');
    const children=await childRows(a);
    expect(children.map(x=>x.message)).toEqual(['Legacy pending body',body]);
    expect(children.every(x=>x.sender_name===null&&x.client_message_id===null&&child.decrypt(x,env)===x.message)).toBe(true);
    expect((await queued(a)).every(x=>x.processed_at!=null)).toBe(true);
    expect((await queued(a))[1].message_encrypted).toBe(stagedCipher);
    expect((await queued(b))[0].processed_at).toBeNull();
    expect((await pg.query("SELECT metadata FROM chat_monitoring_log WHERE session_id=$1 AND event_type='transition_queue_drained'",[a])).rows).toEqual([{metadata:{message_count:2}}]);
    // Strict SQL is body-shadow-only. No sender_name is synthesized.
    const reads=queries.filter(sql=>sql.includes('FROM chat_message_queue')&&sql.includes('processed_at IS NULL'));
    expect(reads.length).toBeGreaterThan(1);
    expect(reads.every(sql=>sql.includes('message_encrypted')&&!sql.includes('SELECT *')&&!/[,\s]message[,\s]/.test(sql))).toBe(true);

    // Old raw body/identity edit invalidates the shadow; only current exact
    // owner backfill may repair. A tampered version/cipher fails closed.
    const foreign=(await queued(b))[0];
    await pg.query('UPDATE chat_message_queue SET message_encrypted=$2 WHERE id=$1',[foreign.id,stagedCipher]);
    expect((await claim(b,helper)).status).toBe(503);
    expect(await status(b)).toBe('helper_takeover_requested');
    expect(await childRows(b)).toHaveLength(0);
    await pg.query("UPDATE chat_message_queue SET message='edited legacy body' WHERE id=$1",[foreign.id]);
    expect((await queued(b))[0]).toMatchObject({message_encrypted:null,message_encryption_version:null});
    expect(await queue.ownerRun({db:pg,transaction:tx,env,mode:'backfill'})).toMatchObject({staged:1,failed:0});
    expect((await claim(b,helper)).status).toBe(200);
    expect((await childRows(b))[0].message).toBe('edited legacy body');

    // Schema permits system in queue but historical child uses system_ai;
    // no new mapping/producer policy. Preserve legacy all-or-nothing failure.
    await pg.transaction(client=>queue.enqueue(client,c,{sender_type:'guest',sender_id:helper,message:''},{stage:true,env}));
    await pg.transaction(client=>queue.enqueue(client,c,{sender_type:'system',sender_id:null,message:'Old system type'},{stage:true,env}));
    expect((await claim(c,helper)).status).toBe(503);
    expect(await status(c)).toBe('helper_takeover_requested');
    expect((await queued(c)).every(q=>q.processed_at===null)).toBe(true);
    expect(await childRows(c)).toHaveLength(0);

    // Known erased/missing people are not new ciphertext candidates; unknown
    // anonymous NULL remains nullable, not an inferred identity.
    await pg.query("INSERT INTO chat_message_queue(session_id,sender_type,sender_id,message) VALUES($1,'guest',NULL,'Retained erased fixture')",[d]);
    await pg.query("INSERT INTO chat_message_queue(session_id,sender_type,sender_id,message) VALUES($1,'helper',$2,'Retained missing fixture')",[e,missing]);
    await pg.query("INSERT INTO chat_message_queue(session_id,sender_type,sender_id,message) VALUES($1,'guest',NULL,$2)",[f,'x'.repeat(queue.MAX_BODY_BYTES+1)]);
    await pg.query("INSERT INTO chat_message_queue(id,session_id,sender_type,sender_id,message) VALUES(-1,$1,'guest',NULL,'Noncanonical id fixture')",[f]);
    const blocked=await queue.ownerRun({db:pg,transaction:tx,env,mode:'backfill'});
    expect(blocked).toMatchObject({erasedBlocked:2,oversizeBlocked:1,nonpositiveIdBlocked:'1',staged:0,failed:0});
    const proof=await queue.ownerRun({db:pg,transaction:tx,env,mode:'verify'});
    expect(proof).toMatchObject({verified:5,erasedBlocked:2,oversizeBlocked:1,failed:0});
    const stale=await queue.ownerRun({db:pg,transaction:tx,env:rotated,mode:'verify'});
    expect(stale).toMatchObject({activeKeyMismatch:5,erasedBlocked:2,oversizeBlocked:1,failed:0});
    // Actual CAS refuses a stale body mutation injected between snapshot and
    // update; rolling back the transaction keeps the original ciphertext.
    const candidate=(await queued(a))[0];
    let raced=false;
    const raceTx=(_,fn)=>pg.transaction(client=>fn({query:async(sql,params)=>{
      if(!raced&&sql.startsWith('UPDATE chat_message_queue')){
        raced=true;await client.query("UPDATE chat_message_queue SET message='injected stale write' WHERE id=$1",[candidate.id]);
      }
      return client.query(sql,params);
    }}));
    const race=await queue.ownerRun({db:pg,transaction:raceTx,env:rotated,mode:'rotate',limit:1});
    expect(race).toMatchObject({failed:1,rotated:0});
    expect((await queued(a))[0]).toEqual(candidate);
    const rotation=await queue.ownerRun({db:pg,transaction:tx,env:rotated,mode:'rotate'});
    expect(rotation).toMatchObject({rotated:5,erasedBlocked:2,oversizeBlocked:1,failed:0});
    expect(await queue.ownerRun({db:pg,transaction:tx,env:rotated,mode:'verify'})).toMatchObject({verified:5,activeKeyMismatch:0,failed:0});
    // Parent cascade (same original retention and erasure ownership) removes
    // both processed/pending rows and ciphertext, never a retained extra copy.
    await pg.query('DELETE FROM guest_profile_chat_inbound WHERE id=$1',[a]);
    expect(await queued(a)).toHaveLength(0);expect(await childRows(a)).toHaveLength(0);
  }finally{await pg.close();}
},60000);
