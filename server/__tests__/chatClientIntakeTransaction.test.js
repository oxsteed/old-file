'use strict';
// Real transaction helpers, actual PostgreSQL fixture, no providers. Native
// mode uses a brand-new local database with a private Unix socket only.
jest.unmock('../utils/transaction');
jest.mock('../services/tokenRevocationService',()=>({isRevoked:jest.fn().mockResolvedValue(false)}));
let mockStage=false,mockEnv;
jest.mock('../security/guestProfileMessageEncryption',()=>{
  const a=jest.requireActual('../security/guestProfileMessageEncryption');
  return {...a,insertGuestMessage:(db,spec,vals,opts)=>a.insertGuestMessage(db,spec,vals,{...opts,stage:mockStage,env:mockEnv})};
});
jest.mock('../services/socketService',()=>({broadcastGuestChatMessage:jest.fn()}));
const fs=require('fs'),path=require('path'),cp=require('child_process'),express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const {authenticate,generateTokens}=require('../middleware/auth');
const guestVerify=require('../services/guestProfileChatVerification');
const socket=require('../services/socketService');
const controller=require('../controllers/chatClientIntakeController');
const ring=require('../utils/encryptionKeyring'),guestEncryption=jest.requireActual('../security/guestProfileMessageEncryption');
const {userContactColumns}=require('../security/contactFields');
const {userContactRead}=require('../security/userContactRead');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const helper=uuid(1),businessOwner=uuid(2),member=uuid(3),stranger=uuid(4),removed=uuid(5),viewOnly=uuid(6);
const a=uuid(10),b=uuid(11),c=uuid(12);
const guestToken=id=>'synthetic-token-'+id;
const kek='7'.repeat(64),keys=ring.generateExplicitKeyring({newKekHex:kek,version:'intakefixture'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keys),OXSTEED_BLIND_INDEX_KEY:'8'.repeat(64)};
// The contact reader uses process.env, whereas the guest-message seam above
// receives an injected environment. Both must use the same synthetic keys;
// never mock the real contact-reader activation or substitute plaintext.
let previousContactEnv;
beforeAll(()=>{
  previousContactEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);
});
afterAll(()=>{
  for(const [k,v] of Object.entries(previousContactEnv||{})){
    if(v===undefined)delete process.env[k];else process.env[k]=v;
  }
  ring.resetKeyringCacheForTests();
});
const emailFor=id=>`fixture-${id}@example.invalid`;
const nativeBin=process.env.INTAKE_TEST_NATIVE_BIN,mod=process.env.PGLITE_MODULE;
const native=Boolean(nativeBin);
function nativeFixture(){
  const bin=fs.realpathSync(nativeBin);
  if(!/^postgres \(PostgreSQL\) 16\./.test(cp.execFileSync(path.join(bin,'postgres'),['--version'],{encoding:'utf8'})))throw new Error('Fixture requires PG16');
  const root=fs.mkdtempSync('/tmp/ox-intake-pg16-'),data=path.join(root,'data'),socketPath=path.join(root,'socket');
  fs.mkdirSync(socketPath,{mode:0o700});
  const cleanEnv={LC_ALL:'C',PATH:bin+':/usr/bin:/bin',HOME:root};
  const port=20000+process.pid%30000;
  const ctl=(args)=>cp.execFileSync(path.join(bin,'pg_ctl'),args,{env:cleanEnv,stdio:'pipe'});
  let started=false;
  const cleanup=()=>{if(started||fs.existsSync(path.join(data,'postmaster.pid')))try{ctl(['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});};
  try{
    cp.execFileSync(path.join(bin,'initdb'),['-D',data,'-U','fixture','-A','trust','--no-locale','-E','UTF8'],{env:cleanEnv,stdio:'pipe'});
    ctl(['-D',data,'-l',path.join(root,'server.log'),'-o',`-c listen_addresses='' -c unix_socket_directories='${socketPath}' -c unix_socket_permissions=0700 -p ${port} -c max_connections=20 -c shared_buffers=16MB`,'-w','start']);
    started=true;
    const {Pool}=jest.requireActual('pg');
    const pool=new Pool({host:socketPath,port,user:'fixture',database:'postgres',password:'',ssl:false,max:12,connectionTimeoutMillis:3000});
    return {native:true,query:(q,p)=>pool.query(q,p),exec:q=>pool.query(q),connect:()=>pool.connect(),close:async()=>{await pool.end();cleanup();}};
  }catch(err){cleanup();throw err;}
}
async function fixture(){
  let db;
  if(native)db=nativeFixture();
  else{
    const {PGlite}=require(mod),pg=new PGlite();
    db={native:false,query:(q,p)=>pg.query(q,p),exec:q=>pg.exec(q),connect:async()=>({query:(q,p)=>pg.query(q,p),release(){}}),close:()=>pg.close()};
  }
  try{
    if(native){const {rows:[local]}=await db.query('SELECT current_setting(\'listen_addresses\') AS listen,current_setting(\'server_version_num\') AS version');
      expect(local.listen).toBe('');expect(Number(local.version)).toBeGreaterThanOrEqual(160000);}
    await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,first_name text DEFAULT 'Fixture',last_name text DEFAULT 'Provider',email text,phone text,email_blind_index text,phone_blind_index text,role text,
      email_verified bool DEFAULT true,is_verified bool DEFAULT true,onboarding_status text,onboarding_completed bool DEFAULT true,
      contact_completed bool,profile_completed bool,tier_selected bool,w9_completed bool,terms_accepted bool,tier text,membership_tier text,subscription_status text,
      id_verified bool DEFAULT true,background_check_passed bool,address_line1 text,address_line2 text,city text,state text,zip_code text,country text,country_confirmed bool,
      bio text,profile_photo_url text,preferred_language text,display_name_preference text,is_active bool DEFAULT true,didit_status text DEFAULT 'verified',didit_verified_at timestamptz,
      is_suspended bool,suspended_until timestamptz,suspended_reason text,is_restricted bool,restriction_reason text,didit_enforcement_required bool,trial_started_at timestamptz,trial_ends_at timestamptz,
      default_mode text,logistics_role text,deleted_at timestamptz,pseudonymized_at timestamptz);
      CREATE TABLE businesses(id integer PRIMARY KEY,user_id uuid,is_active bool,is_primary bool,business_name text);
      CREATE TABLE helper_profiles(user_id uuid PRIMARY KEY,is_listed bool,allow_booking bool,allow_scheduling bool,allow_live_chat bool);
      CREATE TABLE connect_accounts(user_id uuid PRIMARY KEY,stripe_account_id text,charges_enabled bool,payouts_enabled bool,onboarding_complete bool);
      CREATE TABLE business_members(id bigint PRIMARY KEY,business_id int,member_id uuid,role text,status text,access_valid_until timestamptz,expires_at timestamptz);
      CREATE TABLE team_roles(id int PRIMARY KEY,code text);
      CREATE TABLE team_permissions(id int PRIMARY KEY,code text);
      CREATE TABLE team_role_permissions(role_id int,permission_id int,allow bool);
      CREATE TABLE membership_permission_overrides(membership_id bigint,permission_id int,effect text,expires_at timestamptz);
      CREATE TABLE fixture_failure(mode text);`);
    const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
    for(const n of ['085_allow_guest_contact_and_guest_chat.sql','098_guest_chat_enhanced.sql','099_guest_chat_constraints.sql','100_guest_chat_messages.sql',
      '544_profile_chat_idempotency.sql','559_guest_profile_chat_schema_repair.sql','562_guest_chat_client_intakes.sql',
      '20261223093000_encryption_users_contact_leg1.sql','20261225000000_guest_profile_chat_attachments.sql','20261227030600_guest_profile_message_encryption.sql'])await db.exec(file(n));
    // Migration 360 also touches unrelated dispute/conversation tables.
    // Its claimed-user FK is required by the current guest bearer lookup.
    await db.exec('ALTER TABLE guest_profile_chat_inbound ADD COLUMN claimed_user_id UUID REFERENCES users(id) ON DELETE SET NULL');
    for(const id of [helper,businessOwner,member,stranger,removed,viewOnly]){
      const contact=userContactColumns(id,{email:emailFor(id),phone:null},env);
      await db.query(`INSERT INTO users(id,role,email,phone,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index)
        VALUES($1,'helper',$2,$3,$4,$5,$6,$7)`,
        [id,contact.email,contact.phone,contact.email_encrypted,contact.email_blind_index,contact.phone_encrypted,contact.phone_blind_index]);
      // Exercise the actual configured reader against the persisted canonical
      // ciphertext/index projection before hitting the transaction routes.
      const {rows:[persisted]}=await db.query(`SELECT id,${userContactRead.project(['email','phone'])} FROM users WHERE id=$1`,[id]);
      if(userContactRead.encrypted){
        expect(persisted).not.toHaveProperty('email');
        expect(persisted).not.toHaveProperty('phone');
        expect(persisted.email_encrypted).toMatch(/^v2\./);
      }
      expect(userContactRead.hydrate(persisted,['email','phone'])).toMatchObject({id,email:emailFor(id),phone:null});
    }
    await db.query("INSERT INTO businesses VALUES(1,$1,true,true,'Fixture business')",[businessOwner]);
    await db.exec("INSERT INTO team_roles VALUES(1,'support_agent'),(2,'employee'); INSERT INTO team_permissions VALUES(1,'business.view'),(2,'messages.view_all'),(3,'messages.reply'),(4,'messages.view_assigned'); INSERT INTO team_role_permissions VALUES(1,1,true),(1,2,true),(1,3,true),(2,1,true),(2,2,true)");
    await db.query("INSERT INTO business_members VALUES(1,1,$1,'support_agent','active',NULL,NULL),(2,1,$2,'support_agent','removed',NULL,NULL),(3,1,$3,'employee','active',NULL,NULL),(4,1,$4,'support_agent','active',NULL,NULL)",[member,removed,viewOnly,helper]);
    for(const [id,provider,business] of [[a,helper,null],[b,helper,1],[c,removed,1]])
      await db.query(`INSERT INTO guest_profile_chat_inbound(id,helper_id,business_id,guest_name,guest_email,message,session_status,guest_access_token_hash,
         guest_verified_at,guest_token_expires_at,verification_status,ai_summary)
         VALUES($1,$2,$3,'Fixture Guest','synthetic-guest@example.invalid',NULL,'helper_assigned',$4,NOW(),NOW()+INTERVAL '1 day','verified','Fixture AI summary')`,
         [id,provider,business,guestVerify.hash(guestToken(id))]);
    await db.exec(`CREATE FUNCTION fixture_marker_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF EXISTS(SELECT 1 FROM fixture_failure WHERE mode='marker') THEN RAISE EXCEPTION 'fixture marker failure'; END IF; RETURN NEW; END; $$;
      CREATE TRIGGER fixture_marker_fail BEFORE INSERT ON guest_profile_chat_messages FOR EACH ROW EXECUTE FUNCTION fixture_marker_fail();
      CREATE FUNCTION fixture_count_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF EXISTS(SELECT 1 FROM fixture_failure WHERE mode='count') AND
        (OLD.helper_messages_count IS DISTINCT FROM NEW.helper_messages_count OR OLD.guest_messages_count IS DISTINCT FROM NEW.guest_messages_count)
        THEN RAISE EXCEPTION 'fixture counter failure'; END IF; RETURN NEW; END; $$;
      CREATE TRIGGER fixture_count_fail BEFORE UPDATE ON guest_profile_chat_inbound FOR EACH ROW EXECUTE FUNCTION fixture_count_fail();`);
    resetMocks();jest.clearAllMocks();mockStage=false;mockEnv=env;
    const history=[],hooks={before:null,after:null},broadcastAfterCommit=[];
    socket.broadcastGuestChatMessage.mockImplementation(()=>broadcastAfterCommit.push(history[history.length-1]?.sql?.trim()==='COMMIT'));
    function wrap(query,kind){return async(sql,params)=>{
      history.push({kind,sql});if(hooks.before)await hooks.before(sql,params,kind);
      const r=await query(sql,params);if(hooks.after)await hooks.after(sql,params,kind);
      return {...r,rowCount:r.rowCount??r.affectedRows??r.rows.length};
    };}
    mockQuery.mockImplementation(wrap(db.query,'pool'));
    require('pg').Pool.mockConnect.mockImplementation(async()=>{
      const client=await db.connect();
      return {query:wrap(client.query.bind(client),'client'),release:()=>client.release()};
    });
    const app=express();app.use(express.json());
    const verifiedGuest=async(req,res,next)=>{
      try {
        const {token,sessionId}=guestVerify.extractGuestAuth(req);
        if(token&&sessionId){const session=await guestVerify.loadVerifiedGuestSession(token,sessionId);if(session){req.guestSession=session;req.guestToken=token;}}
        next();
      } catch(err) { next(err); }
    };
    app.post('/intakes',authenticate,controller.createIntake);
    app.post('/intakes/:id/follow-up',authenticate,controller.addFollowUpRound);
    app.post('/intakes/:id/respond',verifiedGuest,controller.respondToIntake);
    app.use((err,req,res,next)=>res.status(err.status||500).json({error:err.message}));
    const token=id=>'Bearer '+generateTokens({id,role:'helper',email:emailFor(id)}).accessToken;
    const create=(session=a,actor=helper,fields=[{label:'Question',id:'q',required:true}])=>request(app).post('/intakes').set('Authorization',token(actor)).send({guestSessionId:session,title:'Fixture intake',fields});
    const follow=(id,fields,actor=helper)=>request(app).post('/intakes/'+id+'/follow-up').set('Authorization',token(actor)).send({fields});
    const respond=(id,responses,session=a,raw=guestToken(session))=>request(app).post('/intakes/'+id+'/respond').set('Authorization','Guest '+raw).set('x-guest-session-id',session).send({responses});
    const rows=async(session=a)=>(await db.query('SELECT * FROM guest_profile_chat_intakes WHERE session_id=$1 ORDER BY created_at,id',[session])).rows;
    const messages=async(session=a)=>(await db.query('SELECT * FROM guest_profile_chat_messages WHERE session_id=$1 ORDER BY id',[session])).rows;
    const counts=async(session=a)=>(await db.query('SELECT helper_messages_count,guest_messages_count FROM guest_profile_chat_inbound WHERE id=$1',[session])).rows[0];
    const failure=async(mode)=>{await db.exec('DELETE FROM fixture_failure');if(mode)await db.query('INSERT INTO fixture_failure VALUES($1)',[mode]);};
    return {db,history,hooks,create,follow,respond,rows,messages,counts,failure,broadcastAfterCommit};
  }catch(err){await db.close();throw err;}
}
(native||mod?test:test.skip)('marker and counter failures leave intake and parent unchanged, exact provider/guest scope',async()=>{
  const f=await fixture();
  try{
    expect((await f.create(a,stranger)).status).toBe(403);
    expect((await f.create(b,removed)).status).toBe(403);
    expect((await f.create(b,viewOnly)).status).toBe(403);
    expect((await f.create(c,removed)).status).toBe(403); // named helper whose membership was removed
    await f.failure('marker');
    expect((await f.create()).status).toBe(500);
    expect(await f.rows()).toHaveLength(0); // pre-fix actual dangling intake repro
    expect(await f.messages()).toHaveLength(0);expect(await f.counts()).toMatchObject({helper_messages_count:0,guest_messages_count:0});
    expect(socket.broadcastGuestChatMessage).not.toHaveBeenCalled();
    await f.failure('count');expect((await f.create()).status).toBe(500);
    expect(await f.rows()).toHaveLength(0);expect(await f.messages()).toHaveLength(0);
    await f.failure(null);
    const created=await f.create();expect(created.status).toBe(201);
    const id=created.body.intake.id,initial=(await f.rows())[0];
    expect(await f.counts()).toMatchObject({helper_messages_count:1,guest_messages_count:0});
    expect((await f.respond(id,{q:'A'},b)).status).toBe(404);
    expect((await f.respond(id,{q:'A'},a,'wrong')).status).toBe(401);
    await f.failure('marker');
    expect((await f.follow(id,[{label:'Follow up',id:'q2'}])).status).toBe(500);
    expect((await f.rows())[0]).toEqual(initial);
    expect((await f.respond(id,{q:'A'})).status).toBe(500);
    expect((await f.rows())[0]).toEqual(initial);
    expect(await f.messages()).toHaveLength(1);expect(await f.counts()).toMatchObject({helper_messages_count:1,guest_messages_count:0});
    await f.failure(null);
    // The token was valid at middleware resolution, but is invalidated
    // immediately before the transaction's parent-lock query.
    let revoked=false;
    f.hooks.before=async(sql,_params,kind)=>{
      if(!revoked&&kind==='client'&&/SELECT id FROM guest_profile_chat_inbound WHERE id = \$1 FOR UPDATE/.test(sql)){
        revoked=true;await f.db.query("UPDATE guest_profile_chat_inbound SET guest_token_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1",[a]);
      }
    };
    expect((await f.respond(id,{q:'A'})).status).toBe(401);
    f.hooks.before=null;expect(revoked).toBe(true);expect((await f.rows())[0]).toEqual(initial);
    await f.db.query("UPDATE guest_profile_chat_inbound SET guest_token_expires_at=NOW()+INTERVAL '1 day' WHERE id=$1",[a]);
    // Account claim invalidates even a previously verified guest bearer,
    // including a claim racing the transaction's parent-lock recheck.
    let claimed=false;
    f.hooks.before=async(sql,_params,kind)=>{
      if(!claimed&&kind==='client'&&/SELECT id FROM guest_profile_chat_inbound WHERE id = \$1 FOR UPDATE/.test(sql)){
        claimed=true;await f.db.query('UPDATE guest_profile_chat_inbound SET claimed_user_id=$2 WHERE id=$1',[a,stranger]);
      }
    };
    expect((await f.respond(id,{q:'A'})).status).toBe(401);
    f.hooks.before=null;expect(claimed).toBe(true);expect((await f.rows())[0]).toEqual(initial);
    expect((await f.respond(id,{q:'A'})).status).toBe(401);
    await f.db.query('UPDATE guest_profile_chat_inbound SET claimed_user_id=NULL WHERE id=$1',[a]);
    mockStage=true;mockEnv={ENCRYPTION_KEY:'a'.repeat(64)};
    expect((await f.respond(id,{q:'A'})).status).toBe(503);
    expect((await f.rows())[0]).toEqual(initial);expect(await f.messages()).toHaveLength(1);
    mockEnv=env;await f.failure('count');
    expect((await f.respond(id,{q:'A'})).status).toBe(500);
    expect((await f.rows())[0]).toEqual(initial);expect(await f.messages()).toHaveLength(1);
    await f.failure(null);
    const completed=await f.respond(id,{q:'A'});expect(completed.status).toBe(200);
    expect(completed.body.intake).toMatchObject({status:'completed',responses:{q:'A'}});
    expect((await f.respond(id,{q:'repeat'})).status).toBe(409);
    const follow=await f.follow(id,[{label:'Another',id:'q',required:true}]);expect(follow.status).toBe(201);
    expect(follow.body.intake.fields.map(x=>x.id)).toEqual(['q','q_2']);expect(follow.body.intake.responses).toEqual({q:'A'});
    expect((await f.respond(id,{})).status).toBe(400);
    const second=await f.respond(id,{q_2:'B'});expect(second.status).toBe(200);
    expect(second.body.intake.responses).toEqual({q:'A',q_2:'B'});
    const messages=await f.messages();expect(messages).toHaveLength(4);
    for(const m of messages.slice(1))expect(guestEncryption.decrypt(m,env)).toBe(m.message);
    expect(await f.counts()).toMatchObject({helper_messages_count:2,guest_messages_count:2});
    expect(socket.broadcastGuestChatMessage).toHaveBeenCalledTimes(4);
    // Real business-member/owner scope, no new guest/provider access.
    expect((await f.create(b,businessOwner)).status).toBe(201);
    expect((await f.create(b,member)).status).toBe(201);
    // An explicit fresh deny override after an earlier allowed call is
    // checked through the existing permission rules, not a stale cache.
    await f.db.query("INSERT INTO membership_permission_overrides VALUES(1,3,'deny',NULL)");
    expect((await f.create(b,member)).status).toBe(403);
    expect(await f.rows(b)).toHaveLength(2);
    expect(f.broadcastAfterCommit).toEqual([true,true,true,true,true,true]);
    // Existing dynamic field-ID/optional-answer semantics: missing and
    // empty create stored empty strings; number zero and false are falsey,
    // while the literal strings '0'/'false' are preserved, and case matters.
    const typed=await f.create(a,helper,[{id:'Case',label:'A',required:false},{id:'case',label:'B',required:false},
      {id:'missing',label:'C',required:false},{id:'zero',label:'D',required:false},{id:'falsey',label:'E',required:false}]);
    expect(typed.status).toBe(201);
    const typedId=typed.body.intake.id;
    const answered=await f.respond(typedId,{Case:'0',case:'false',zero:0,falsey:false});
    expect(answered.status).toBe(200);
    expect(answered.body.intake.responses).toEqual({Case:'0',case:'false',missing:'',zero:'',falsey:''});
    const typedFollow=await f.follow(typedId,[{id:'Case',label:'Another',required:false}]);expect(typedFollow.status).toBe(201);
    const typedAgain=await f.respond(typedId,{Case:'',case:'',Case_2:'New'});
    expect(typedAgain.body.intake.responses).toEqual({Case:'0',case:'false',missing:'',zero:'',falsey:'',Case_2:'New'});
    expect(f.broadcastAfterCommit.every(Boolean)).toBe(true);
    expect(f.history.filter(x=>/^(INSERT INTO guest_profile_chat_intakes|UPDATE guest_profile_chat_intakes|INSERT INTO guest_profile_chat_messages)/.test(x.sql.trim())).every(x=>x.kind==='client')).toBe(true);
  }finally{await f.db.close();}
},120000);
function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
async function waitFor(promise,label){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(label)),7000);})]);}finally{clearTimeout(timer);}}
async function race(f,first,second,mutation){
  const firstReady=deferred(),secondReady=deferred(),release=deferred();let firstPaused=false;
  f.hooks.before=async(sql,_params,kind)=>{
    if(mutation.test(sql)){
      if(!firstPaused){firstPaused=true;firstReady.resolve();await release.promise;}
      else secondReady.resolve();
    }else if(firstPaused&&kind==='client'&&/FROM guest_profile_chat_inbound g?\s|FROM guest_profile_chat_inbound\s/.test(sql)&&/FOR UPDATE/.test(sql))secondReady.resolve();
  };
  const p=first().then(x=>x);
  await waitFor(firstReady.promise,'first update not reached');
  const q=second().then(x=>x);
  try{await waitFor(secondReady.promise,'second lock/update not reached');}
  finally{release.resolve();}
  try{return await Promise.all([p,q]);}finally{f.hooks.before=null;}
}
(native?test:test.skip)('native PostgreSQL concurrent responses cannot duplicate markers',async()=>{
  const f=await fixture();
  try{
    const created=await f.create();expect(created.status).toBe(201);const id=created.body.intake.id;
    const responses=await race(f,()=>f.respond(id,{q:'First'}),()=>f.respond(id,{q:'Second'}),/UPDATE guest_profile_chat_intakes\s+SET responses/);
    expect(responses.map(r=>r.status).sort()).toEqual([200,409]); // pre-fix real race returns [200,200]
    expect((await f.rows())[0].responses).toEqual({q:'First'});
    expect(await f.messages()).toHaveLength(2);expect(await f.counts()).toMatchObject({guest_messages_count:1,helper_messages_count:1});
    expect(socket.broadcastGuestChatMessage).toHaveBeenCalledTimes(2);
  }finally{await f.db.close();}
},120000);
(native?test:test.skip)('native PostgreSQL concurrent follow-ups cannot lose questions',async()=>{
  const f=await fixture();
  try{
    const created=await f.create();expect(created.status).toBe(201);const id=created.body.intake.id;
    const rounds=await race(f,()=>f.follow(id,[{label:'First follow-up',id:'q'}]),()=>f.follow(id,[{label:'Second follow-up',id:'q'}]),/UPDATE guest_profile_chat_intakes\s+SET fields/);
    expect(rounds.map(r=>r.status)).toEqual([201,201]);
    const final=(await f.rows())[0];expect(final.fields.map(x=>x.id)).toEqual(['q','q_2','q_3']);
    expect(final.fields.map(x=>x.label)).toEqual(['Question','First follow-up','Second follow-up']);
    expect(await f.messages()).toHaveLength(3);expect(await f.counts()).toMatchObject({guest_messages_count:0,helper_messages_count:3});
    expect(socket.broadcastGuestChatMessage).toHaveBeenCalledTimes(3);
  }finally{await f.db.close();}
},120000);
