// Mounted strict/legacy verification resend against only the existing
// CI-owned, fully migrated loopback database. No external provider transport.
'use strict';
const crypto=require('crypto');
const express=require('express');
const request=require('supertest');
const jwt=require('jsonwebtoken');
const {disposableDatabaseOptIn,assertMigratedSchema}=require('./statementTestDatabase');

function verificationResendMountedSuite({strict,recovery=strict,consumerOnly=false}) {
  // Require exact hosted fixture credential and database, not any caller-
  // supplied production DSN or local arbitrary instance. Existing sharded
  // CI requires every statement DB suite to run against this known service.
  const url=disposableDatabaseOptIn('VERIFICATION_RESEND_TEST_DATABASE_URL');
  const exact='postgresql://oxsteed:statement-test-password@127.0.0.1:5432/credit_statement_test?sslmode=disable';
  if(url&&url!==exact)throw new Error('Verification resend requires the exact disposable CI database');
  const native=url?describe:describe.skip;
  const declared=jest.requireActual('../../security/userContactReadActivation');
  test('production candidate selects only reviewed resend and recovery scopes; rollback is explicitly mocked',()=>{
    expect(declared).toMatchObject({encryptedReads:false,primarySessionReads:true,recoveryReads:true,sharedAuthReads:false,verificationResendReads:true});
    expect(require('../../security/userContactReadActivation').verificationResendReads).toBe(strict);
    expect(require('../../security/userContactReadActivation').recoveryReads).toBe(recovery);
  });

  native(`actual mounted verification resend (strict=${strict})`,()=>{
    let pool,app,sendOTPEmail,actor,admin,ip=1,prior;
    const synthetic={ENCRYPTION_KEY:'11'.repeat(32),OXSTEED_KEK:'22'.repeat(32),OXSTEED_BLIND_INDEX_KEY:'33'.repeat(32),OTP_HMAC_SECRET:'synthetic-mounted-verification-resend-only'};
    const query=(q,p)=>pool.query(q,p);
    beforeAll(async()=>{
      expect(process.env.NODE_ENV).toBe('test');
      // Test-only keys; no reading app configuration, credentials or secret
      // files. The real scoped contact reader verifies exact AAD and index.
      const {generateExplicitKeyring}=require('../../utils/encryptionKeyring');
      synthetic.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:synthetic.OXSTEED_KEK,oldEncryptionKeyHex:synthetic.ENCRYPTION_KEY,version:'resendmounted'}));
      prior=Object.fromEntries([...Object.keys(synthetic),'DATABASE_URL'].map(k=>[k,process.env[k]]));
      Object.assign(process.env,synthetic,{DATABASE_URL:url});
      pool=require('../../db');
      expect((await query('SELECT current_database() db')).rows[0]).toEqual({db:'credit_statement_test'});
      await assertMigratedSchema(pool);
      sendOTPEmail=require('../../utils/email').sendOTPEmail;
      expect(jest.isMockFunction(sendOTPEmail)).toBe(true);
      app=express();app.set('trust proxy',1);app.use(express.json());
      app.use('/api/auth',require('../../routes/auth'));
      app.use('/api/admin',require('../../routes/admin'));
      app.use(require('../../middleware/errorHandler').errorHandler);
      actor=await seed({role:'super_admin',verified:true});
      admin=await seed({role:'admin',verified:true});
    },60000);
    afterAll(async()=>{
      if(pool)await pool.end();
      if(prior)for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;
    });
    beforeEach(()=>{sendOTPEmail.mockReset().mockResolvedValue({success:true});});
    function token(user,extra={}){
      return jwt.sign({typ:'access',sid:crypto.randomUUID(),id:user.id,role:user.role, ...extra},process.env.JWT_SECRET,{algorithm:'HS256',expiresIn:'15m'});
    }
    const newIP=()=>`127.0.0.${++ip}`;
    function customer(u,{bearer=token(u),address=newIP()}={}){
      return request(app).post('/api/auth/resend-verification').set('X-Forwarded-For',address).set('Authorization',`Bearer ${bearer}`).send({email:'ignored@example.invalid'});
    }
    function staff(u,{adminUser=actor,bearer=token(adminUser),address=newIP(),confirm=true,resumeRunId=null}={}){
      return request(app).post(`/api/admin/users/${u.id}/workspace/playbooks/verification_help/run`)
        .set('X-Forwarded-For',address).set('Authorization',`Bearer ${bearer}`)
        .set('Idempotency-Key',crypto.randomUUID()).send({confirm,...(resumeRunId?{resumeRunId}:{})});
    }
    async function seed({role='customer',verified=false,internal=false,active=true,totp=true,corrupt=false,congruent=false}={}){
      const id=crypto.randomUUID(),domain=internal?'oxsteed.internal':'example.invalid';
      const email=`resend-mounted-${id}@${domain}`,decoy=`resend-legacy-${id}@${domain}`;
      const {userContactColumns}=require('../../security/contactFields');
      const x=userContactColumns(id,{email,phone:null},synthetic);
      await query(`INSERT INTO users(id,email,password_hash,first_name,last_name,role,email_verified,is_active,totp_enabled,
        preferred_language,email_encrypted,email_blind_index,phone_encrypted,phone_blind_index)
        VALUES($1,$2,'fixture-password-not-a-login','Resend','Mounted',$3,$4,$5,$6,'ht',$7,$8,$9,$10)`,
        [id,congruent?email:decoy,role,verified,active,totp,corrupt?'synthetic-corrupt-cipher':x.email_encrypted,x.email_blind_index,x.phone_encrypted,x.phone_blind_index]);
      return {id,email,decoy,role};
    }
    async function credential(u){
      return (await query('SELECT otp_code,otp_last_sent_at,contact_credential_generation FROM users WHERE id=$1',[u.id])).rows[0];
    }
    async function noPlaybook(u){
      return (await query('SELECT count(*)::int n FROM customer_playbook_runs WHERE customer_id=$1',[u.id])).rows[0].n===0;
    }
    // Execute actual claim SQL and a separate committed concurrent mutation
    // for only this synthetic UUID before the controller resumes. No new
    // database trigger, DDL or fixture-side bypass of the current recheck.
    async function mutateAfterClaim(u,mutate,call){
      const nativeQuery=pool.query.bind(pool);
      let called=false;
      const spy=jest.spyOn(pool,'query').mockImplementation(async(q,params)=>{
        const result=await nativeQuery(q,params);
        if(!called&&typeof q==='string'&&/UPDATE users SET otp_code/.test(q)&&params?.includes(u.id)&&result.rows.length===1){
          called=true;await mutate(nativeQuery);
        }
        return result;
      });
      try{const result=await call();expect(called).toBe(true);return result;}finally{spy.mockRestore();}
    }

    if(!consumerOnly){
    test('real customer route, signed session, actual limiter and exact recipient',async()=>{
      const u=await seed();
      const result=await customer(u);
      expect(result.status).toBe(200);
      expect(result.headers['ratelimit-limit']).toBe('30');
      expect(sendOTPEmail).toHaveBeenCalledTimes(1);
      expect(sendOTPEmail).toHaveBeenCalledWith(strict?u.email:u.decoy,expect.stringMatching(/^\d{6}$/),'ht');
      expect((await credential(u)).otp_code).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(result.body)).not.toContain(u.email);
      expect(JSON.stringify(result.body)).not.toContain(u.decoy);
    });
    test('real staff run persists step result and audit; only selected gate changes recipient',async()=>{
      const u=await seed();
      const result=await staff(u);
      expect(result.status).toBe(201);
      expect(result.headers['ratelimit-limit']).toBe('10');
      expect(result.body.run.steps[1]).toMatchObject({key:'resend_verification',status:'done',result:{sent:true}});
      expect(sendOTPEmail).toHaveBeenCalledTimes(1);
      expect(sendOTPEmail).toHaveBeenCalledWith(strict?u.email:u.decoy,expect.stringMatching(/^\d{6}$/),'ht');
      expect((await query("SELECT count(*)::int n FROM admin_audit_log WHERE target_id=$1 AND action='customer360_playbook_resend_verification'",[u.id])).rows[0].n).toBe(1);
      expect(JSON.stringify(result.body)).not.toContain(u.email);
      expect(JSON.stringify(result.body)).not.toContain(u.decoy);
    });
    test('actual provider failure result is honest in strict customer and staff; legacy customer semantics are preserved',async()=>{
      const u=await seed(),v=await seed();
      sendOTPEmail.mockResolvedValue({success:false,error:'synthetic-do-not-disclose'});
      const customerResult=await customer(u),staffResult=await staff(v);
      expect(customerResult.status).toBe(strict?503:200);
      expect(staffResult.status).toBe(201);
      expect(staffResult.body.run.steps[1]).toMatchObject({status:'failed',result:{reason:'delivery_failed'}});
      expect(JSON.stringify(customerResult.body)).not.toContain('synthetic-do-not-disclose');
      expect(JSON.stringify(staffResult.body)).not.toContain('synthetic-do-not-disclose');
      expect(sendOTPEmail).toHaveBeenCalledTimes(2);
    });
    }
    if(strict){
      test('strict mounted resume rechecks current staff grant and sends once to authenticated current recipient',async()=>{
        const u=await seed();
        const requester=await seed({role:'admin',verified:true});
        const run=(await query(
          "INSERT INTO customer_playbook_runs(customer_id,playbook_key,playbook_version,started_by,client_request_id) VALUES($1,'verification_help',1,$2,$3) RETURNING id::text",
          [u.id,actor.id,crypto.randomUUID()])).rows[0];
        for(const [i,step] of [['check_unverified','check'],['resend_verification','safe_action'],['confirm_with_customer','manual']].entries())
          await query("INSERT INTO customer_playbook_run_steps(run_id,step_key,position,kind) VALUES($1,$2,$3,$4)",[run.id,step[0],i,step[1]]);
        const denied=await staff(u,{adminUser:requester,resumeRunId:run.id});
        expect(denied.status).toBe(403);
        expect(sendOTPEmail).not.toHaveBeenCalled();
        const resumed=await staff(u,{resumeRunId:run.id});
        expect(resumed.status).toBe(200);
        expect(resumed.body.run.steps[1]).toMatchObject({key:'resend_verification',status:'done',result:{sent:true}});
        expect(sendOTPEmail).toHaveBeenCalledWith(u.email,expect.stringMatching(/^\d{6}$/),'ht');
        expect((await staff(u,{resumeRunId:run.id})).status).toBe(200);
        expect(sendOTPEmail).toHaveBeenCalledTimes(1);
      });
      test('actual strict resend code is accepted once by the '+(recovery?'strict':'rollback legacy')+' mounted verify-email consumer on congruent contact',async()=>{
        const u=await seed({congruent:true});
        expect((await customer(u)).status).toBe(200);
        expect(sendOTPEmail).toHaveBeenCalledWith(u.email,expect.stringMatching(/^\d{6}$/),'ht');
        const code=sendOTPEmail.mock.calls[0][1];
        const consume=()=>request(app).post('/api/auth/otp/verify').set('X-Forwarded-For',newIP())
          .set('Authorization','Bearer '+token(u)).send({email:u.email,otp:code,type:'email_verification'});
        const result=await consume();expect(result.status).toBe(200);expect(result.body).toEqual({message:'Email verified'});
        expect((await query('SELECT email_verified,otp_code FROM users WHERE id=$1',[u.id])).rows[0]).toEqual({email_verified:true,otp_code:null});
        expect((await consume()).status).toBe(400);
        expect(sendOTPEmail).toHaveBeenCalledTimes(1);
      });

      if(!consumerOnly){
      test('actual staff permission guard denies absent grant; global grant permits current ordinary target',async()=>{
        const u=await seed();
        expect((await staff(u,{adminUser:admin})).status).toBe(403);
        expect(await noPlaybook(u)).toBe(true);
        expect(sendOTPEmail).not.toHaveBeenCalled();
        await query("INSERT INTO admin_permission_grants(grantor_id,grantee_id,permissions,expires_at) VALUES($1,$2,'[\"manage_users\"]',NOW()+interval '1 hour')",[actor.id,admin.id]);
        try{
          expect((await staff(u,{adminUser:admin})).status).toBe(201);
          expect(sendOTPEmail).toHaveBeenCalledWith(u.email,expect.stringMatching(/^\d{6}$/),'ht');
          const promoted=await seed({role:'admin'});
          expect((await staff(promoted,{adminUser:admin})).status).toBe(403);
          expect(await noPlaybook(promoted)).toBe(true);
        }finally{await query('UPDATE admin_permission_grants SET revoked_at=NOW() WHERE grantee_id=$1 AND grantor_id=$2 AND revoked_at IS NULL',[admin.id,actor.id]);}
      });
      test('actual staff impersonation and internal target guards prevent run, credential claim and send',async()=>{
        const u=await seed(),internal=await seed({internal:true});
        const presented=token(actor,{impersonation:true,impersonated_by:admin.id,jti:crypto.randomUUID()});
        // Strict actor admission rejects a signed impersonation credential
        // before the existing route-level staff guard can run. Explicit
        // source-OFF rollback still exercises the latter 403 boundary.
        const denied=await staff(u,{bearer:presented});
        expect(denied.status).toBe(declared.adminAuthReads===true?401:403);
        expect(denied.body.run).toBeUndefined();
        expect((await staff(internal)).status).toBe(404);
        expect(await noPlaybook(u)).toBe(true);
        expect(await noPlaybook(internal)).toBe(true);
        expect((await credential(u)).otp_code).toBeNull();
        expect(sendOTPEmail).not.toHaveBeenCalled();
      });
      test('selected malformed recipient and inactive staff target never issue or send',async()=>{
        const corrupt=await seed({corrupt:true}),inactive=await seed({active:false});
        expect((await customer(corrupt)).status).toBe(500);
        const result=await staff(corrupt);
        expect(result.status).toBe(201);
        expect(result.body.run.steps[1]).toMatchObject({status:'skipped'});
        expect((await staff(inactive)).status).toBe(403);
        expect(await noPlaybook(inactive)).toBe(true);
        expect((await credential(corrupt)).otp_code).toBeNull();
        expect((await credential(inactive)).otp_code).toBeNull();
        expect(sendOTPEmail).not.toHaveBeenCalled();
      });
      test('mounted customer impersonation credential denied before claim while token is otherwise accepted',async()=>{
        const u=await seed();
        // Actual synthetic ceremony row, not a missing-audit bypass.
        const jti=crypto.randomUUID();
        await query("INSERT INTO user_impersonation_log(admin_id,target_user_id,token_jti,purpose,exchange_code_used_at,exchange_code_expires_at) VALUES($1,$2,$3,'Synthetic mounted resend rejection',NOW(),NOW()+interval '1 minute')",[actor.id,u.id,jti]);
        try{
          const presented=token(u,{impersonation:true,impersonated_by:actor.id,jti});
          expect((await customer(u,{bearer:presented})).status).toBe(403);
          expect((await credential(u)).otp_code).toBeNull();
          expect(sendOTPEmail).not.toHaveBeenCalled();
        }finally{await query('UPDATE user_impersonation_log SET ended_at=NOW() WHERE token_jti=$1 AND admin_id=$2',[jti,actor.id]);}
      });
      test('actual committed contact-generation change suppresses both mounted deliveries',async()=>{
        const u=await seed(),v=await seed();
        const mutate=user=>q=>{
          const {userContactColumns}=require('../../security/contactFields');
          const next=userContactColumns(user.id,{email:'resend-replacement-'+user.id+'@example.invalid'},synthetic);
          return q('UPDATE users SET email=$1,email_encrypted=$2,email_blind_index=$3 WHERE id=$4',[next.email,next.email_encrypted,next.email_blind_index,user.id]);
        };
        const c=await mutateAfterClaim(u,mutate(u),()=>customer(u));
        expect(c.status).toBe(409);
        const s=await mutateAfterClaim(v,mutate(v),()=>staff(v));
        expect(s.status).toBe(201);
        expect(s.body.run.steps[1]).toMatchObject({status:'skipped',result:{reason:'not_eligible_or_cooldown'}});
        expect((await credential(u)).otp_code).toBeNull();
        expect((await credential(v)).otp_code).toBeNull();
        expect(sendOTPEmail).not.toHaveBeenCalled();
      });
      test('actual strict staff current actor revocation after claim suppresses provider call',async()=>{
        const u=await seed(),staffActor=await seed({role:'super_admin',verified:true});
        const result=await mutateAfterClaim(u,q=>q('UPDATE users SET is_active=false WHERE id=$1',[staffActor.id]),()=>staff(u,{adminUser:staffActor}));
        expect(result.status).toBe(201);
        expect(result.body.run.steps[1]).toMatchObject({status:'skipped',result:{reason:'not_eligible_or_cooldown'}});
        expect(sendOTPEmail).not.toHaveBeenCalled();
      });
      test('actual customer limiter exhausts unauthenticated attempts before reaching controller',async()=>{
        const address=newIP();
        for(let i=0;i<30;i++){
          const r=await request(app).post('/api/auth/resend-verification').set('X-Forwarded-For',address).send({});
          expect(r.status).toBe(401);
        }
        expect((await request(app).post('/api/auth/resend-verification').set('X-Forwarded-For',address).send({})).status).toBe(429);
        expect(sendOTPEmail).not.toHaveBeenCalled();
      });
      }
    }
  });
}
module.exports={verificationResendMountedSuite};
