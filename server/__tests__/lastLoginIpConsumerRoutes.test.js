'use strict';
const fs=require('fs'),path=require('path');
const {Pool}=require('pg');
const {mockQuery,resetMocks}=require('./setup');
jest.mock('../security/lastLoginIpActivation',()=>({dualWrite:false,strictRead:false,ownerMaintenance:false}));
jest.mock('../services/auditService',()=>({logAdminAction:jest.fn().mockResolvedValue(undefined),logUserAction:jest.fn().mockResolvedValue(undefined)}));
const gates=require('../security/lastLoginIpActivation');
const svc=require('../security/lastLoginIpEncryption');
const superAdmin=require('../controllers/superAdminController');
const truth=require('../controllers/oneTruthController');
const {logAdminAction}=require('../services/auditService');
const keyring=require('../utils/encryptionKeyring');
const env={OXSTEED_KEK:'61'.repeat(32),ENCRYPTION_KEY:'62'.repeat(32),OXSTEED_LAST_LOGIN_IP_HMAC_KEY:'63'.repeat(32),OXSTEED_LAST_LOGIN_IP_HMAC_KEY_ID:'ip-fixture-1'};
env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,oldEncryptionKeyHex:env.ENCRYPTION_KEY}));
const mod=process.env.LAST_LOGIN_IP_PGLITE_MODULE;
const A='00000000-0000-4000-8000-000000000111',B='00000000-0000-4000-8000-000000000222',C='00000000-0000-4000-8000-000000000333',D='00000000-0000-4000-8000-000000000444';
const admin='00000000-0000-4000-8000-000000000555',superId='00000000-0000-4000-8000-000000000666';
const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const res=()=>({status:jest.fn().mockReturnThis(),json:jest.fn()});
const req=(id,role='super_admin',extra={})=>({user:{id:role==='super_admin'?superId:admin,role},params:{userId:id},query:{},ip:'127.0.0.1',get:()=>null,...extra});
test('strict path gate is frozen OFF',()=>expect(jest.requireActual('../security/lastLoginIpActivation')).toEqual({dualWrite:false,strictRead:false,ownerMaintenance:false}));
(mod?test:test.skip)('actual PG admin grants/masks/audit and OneTruth scoped list/pairs, fail closed on scope race',async()=>{
  const {PGlite}=require(mod),pg=new PGlite(),saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  try{
    resetMocks();Object.assign(process.env,env);gates.dualWrite=true;gates.strictRead=true;
    // Minimal disposable user DTO fields, actual original INET ALTER and new sidecar.
    await pg.exec(`CREATE TABLE users (
      id uuid PRIMARY KEY, first_name text, last_name text,email text,phone text,phone_number text,role text,is_active boolean DEFAULT true,
      created_at timestamptz,updated_at timestamptz,last_login_at timestamptz,deleted_at timestamptz,
      email_verified boolean,is_verified boolean,onboarding_status text,onboarding_completed boolean,contact_completed boolean,profile_completed boolean,
      tier_selected boolean,w9_completed boolean,terms_accepted boolean,membership_tier text,id_verified boolean,background_check_passed boolean,
      zip_code text,didit_status text,didit_verified_at timestamptz,didit_enforcement_required boolean,subscription_status text,background_check_status text,
      identity_verified boolean,is_banned boolean,last_known_ip_hash text,terms_acceptance_ua text,didit_identity_hash text,referral_code text,referred_by uuid
    );
    CREATE TABLE businesses(id uuid,user_id uuid,business_name text,is_active boolean,is_primary boolean,address_city text,address_state text,address_country text,industry_category text,created_at timestamptz,deleted_at timestamptz);
    CREATE TABLE identity_verifications(user_id uuid,provider text,person_public_id text);
    CREATE TABLE investigation_access_grants(id uuid PRIMARY KEY,requester_admin_id uuid,approver_admin_id uuid,purpose text,scope_user_ids uuid[],status text,expires_at timestamptz,revoked_at timestamptz);`);
    await pg.exec(read('migrations/154_user_impersonation_notes_status.sql').match(/ALTER TABLE users\s+ADD COLUMN IF NOT EXISTS is_suspended[\s\S]*?;/)[0]);
    await pg.exec(read('migrations/20261227044400_users_last_login_ip_encryption.sql'));
    await pg.query(`INSERT INTO users(id,first_name,last_name,email,role,created_at,country,phone,zip_code)
      VALUES($1,'Alpha','Fixture','a@example.invalid','customer','2020-01-01','US','+15555550111','00001'),
      ($2,'Beta','Fixture','b@example.invalid','customer','2020-01-02','US','+15555550222','00002'),
      ($3,'Other','Fixture','c@example.invalid','customer','2020-01-03','CA','+15555550333','00003'),
      ($4,'Admin','Fixture','d@example.invalid','admin','2020-01-04','US',null,null)`,[A,B,C,D]);
    let race=false,seen=[];
    mockQuery.mockImplementation(async(sql,args=[])=>{
      seen.push(sql);
      if(race&&sql.includes('FROM users u LEFT JOIN public.user_last_login_ip_private lip')&&sql.includes('WHERE (')&&sql.includes('u.id = ANY')){
        race=false;await pg.query("UPDATE users SET role='admin' WHERE id=$1",[B]);
      }
      const result=await pg.query(sql,args.map(x=>x===undefined?null:x));
      return {...result,rowCount:result.affectedRows??result.rows.length};
    });
    const client={query:mockQuery,release:jest.fn()};Pool.mockConnect.mockResolvedValue(client);
    const db={query:mockQuery,connect:async()=>client};
    for(const id of [A,B,C,D])await svc.writeLastLoginIp(db,'192.0.2.7',id);
    const superRes=res();await superAdmin.getUserDetail(req(A),superRes);
    expect(superRes.json.mock.calls[0][0]).toMatchObject({piiMasked:false,user:{id:A,last_login_ip:'192.0.2.7'}});
    expect(JSON.stringify(superRes.json.mock.calls[0][0])).not.toContain('__lip_');
    const masked=res();await superAdmin.getUserDetail(req(A,'admin'),masked);
    expect(masked.json.mock.calls[0][0]).toMatchObject({piiMasked:true,user:{last_login_ip:'***.***.***.***'}});
    const grant='00000000-0000-4000-8000-000000000777';
    await pg.query("INSERT INTO investigation_access_grants VALUES($1,$2,$3,'fixture scope',ARRAY[$4]::uuid[],'active',now()+interval '1 hour',null)",[grant,admin,superId,A]);
    const allowed=res();await superAdmin.getUserDetail(req(A,'admin'),allowed);
    expect(allowed.json.mock.calls[0][0]).toMatchObject({piiMasked:false,user:{last_login_ip:'192.0.2.7'}});
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({action:'user_detail_pii_revealed',targetId:A,description:expect.stringContaining(grant)}));
    const foreign=res();await superAdmin.getUserDetail(req(B,'admin'),foreign);
    expect(foreign.json.mock.calls[0][0]).toMatchObject({piiMasked:true,user:{last_login_ip:'***.***.***.***'}});
    await pg.query("UPDATE investigation_access_grants SET revoked_at=now(),status='revoked' WHERE id=$1",[grant]);
    const revoked=res();await superAdmin.getUserDetail(req(A,'admin'),revoked);expect(revoked.json.mock.calls[0][0].piiMasked).toBe(true);
    const denied=res();await superAdmin.getUserDetail(req(D,'admin'),denied);expect(denied.status).toHaveBeenCalledWith(403);
    const deniedId=res();await superAdmin.getUserDetail(req('00000000-0000-0000-0000-000000000001'),deniedId);expect(deniedId.status).toHaveBeenCalledWith(404);
    const analyst={oneTruthScopeIds:[A,B,C,D],oneTruthGrants:[{id:grant,purpose:'fixture',approver_admin_id:superId,scope_user_ids:[A,B,C,D]}]};
    const list=res();await truth.listUsers(req(undefined,'admin',{...analyst,query:{country:'US'}}),list);
    const listRows=list.json.mock.calls[0][0].users;
    expect(listRows.map(x=>x.id).sort()).toEqual([A,B]);
    expect(listRows.every(x=>x.last_login_ip==='***.***.***.***')).toBe(true);
    expect(JSON.stringify(listRows)).not.toContain('__lip_');
    const rawList=res();await truth.listUsers(req(undefined,'super_admin',{query:{country:'US'}}),rawList);
    expect(rawList.json.mock.calls[0][0].users.every(x=>x.last_login_ip==='192.0.2.7')).toBe(true);
    const pairs=res();await truth.listSuspects(req(undefined,'admin',{...analyst,query:{country:'US'}}),pairs);
    const pairBody=pairs.json.mock.calls[0][0];const pair=pairBody.pairs[0];
    expect([pair.userA.id,pair.userB.id].sort()).toEqual([A,B]);
    expect(pair.evidenceMatches.adminOneTruthEvidenceLastIp).toBe(true);
    expect(pair.userA.last_login_ip).toBe('***.***.***.***');
    expect(pair.userB.last_login_ip).toBe('***.***.***.***');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({action:'one_truth_investigation_read',after:expect.objectContaining({endpoint:'one_truth_list_suspects',pii_masked:true})}));
    // Group snapshot already ended, role changes before detail hydration.
    // Same scoped predicate must reject rather than expose promoted admin.
    race=true;const raced=res();await truth.listSuspects(req(undefined,'admin',{...analyst,query:{country:'US'}}),raced);
    expect(race).toBe(false);expect(raced.status).toHaveBeenCalledWith(500);
    expect(raced.json.mock.calls[0][0]).not.toHaveProperty('pairs');
    expect(seen.filter(sql=>sql.includes('last_login_ip')).every(sql=>!sql.includes('GROUP BY u.last_login_ip')&&!sql.includes('inet_out(u.last_login_ip)')&&!sql.includes('inet_send(u.last_login_ip)'))).toBe(true);
  }finally{
    Object.assign(gates,{dualWrite:false,strictRead:false,ownerMaintenance:false});
    for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
    await pg.close();
  }
},60000);
