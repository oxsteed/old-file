'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
jest.mock('../utils/transaction',()=>jest.requireActual('../utils/transaction'));
const verify=require('../services/oxsteedVerifyService');
const keyring=require('../utils/encryptionKeyring');
const {encryptBirthYear,BIRTH_YEAR_CONTEXT,rebindBirthYearForOwnerTransfer}=require('../security/phase2IdentityFields');
const PGLITE_MODULE=process.env.VERIFY_REBIND_PGLITE_MODULE;
const kek='61'.repeat(32),legacy='62'.repeat(32);
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy}))};
const ring=keyring.loadKeyring(env);
const yr=1987;
const uid=n=>'10000000-0000-4000-8000-'+String(n).padStart(12,'0');
const iid=n=>'20000000-0000-4000-8000-'+String(n).padStart(12,'0');
const rid=n=>'30000000-0000-4000-8000-'+String(n).padStart(12,'0');
const station='40000000-0000-4000-8000-000000000001',operator=uid(999);
const ctx=user=>({...BIRTH_YEAR_CONTEXT,rowId:user});
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');

(PGLITE_MODULE?describe:describe.skip)('actual recovery transaction on isolated canonical PostgreSQL',()=>{
  let pg,saved;
  beforeAll(async()=>{
    saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));Object.assign(process.env,env);
    const {PGlite}=require(PGLITE_MODULE);pg=new PGlite();
    await pg.exec(`CREATE TABLE users(id UUID PRIMARY KEY);
      CREATE TABLE credit_stations(id uuid PRIMARY KEY,owner_user_id uuid references users(id),status text);
      CREATE TABLE delivery_vehicles(id bigint,plate text);
      CREATE TABLE w9_records(id bigint,signature_data text NOT NULL);
      CREATE TABLE work_agreement_signatures(id bigint,signature_data text NOT NULL);
      CREATE TABLE work_agreement_change_orders(id bigint);`);
    await pg.exec(load('20261217090000_oxsteed_verify.sql'));
    await pg.exec(load('20261217100000_oxsteed_verify_hardening.sql'));
    await pg.exec(load('20261222201146_encryption_remainder_identity_fields.sql'));
    await pg.query('INSERT INTO users VALUES($1)',[operator]);
    await pg.query("INSERT INTO credit_stations VALUES($1,$2,'active')",[station,operator]);
    mockQuery.mockImplementation(async(sql,args)=>{
      const result=await pg.query(sql,args);return {...result,rowCount:result.affectedRows??result.rows.length};
    });
    Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
  },30000);
  afterAll(async()=>{
    if(pg)await pg.close();
    for(const[k,v]of Object.entries(saved||{})){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  });
  async function seed(n,options={}){
    const oldUser=uid(n*2),newUser=options.sameOwner?oldUser:uid(n*2+1);
    await pg.query('INSERT INTO users VALUES($1) ON CONFLICT DO NOTHING',[oldUser]);
    await pg.query('INSERT INTO users VALUES($1) ON CONFLICT DO NOTHING',[newUser]);
    const encrypted=options.makeCipher?options.makeCipher(oldUser):encryptBirthYear(oldUser,yr,env);
    await pg.query(`INSERT INTO verify_identities(id,user_id,oxsteed_id,birth_year,birth_year_encrypted,age_attested_at,recovery_pin_hash,recovery_pin_set_at)
      VALUES($1,$2,$3,$4,$5,NOW(),'synthetic-pin-hash',NOW())`,[iid(n),oldUser,'synthetic-'+n,options.legacyYear??null,encrypted]);
    await pg.query("INSERT INTO verify_recovery_requests(id,identity_id,method,requester_user_id,expires_at) VALUES($1,$2,'station_procedure',$3,NOW()+INTERVAL '1 hour')",[rid(n),iid(n),newUser]);
    await pg.query("INSERT INTO verify_credentials(identity_id,kind,expires_at) VALUES($1,'qr',NOW()+INTERVAL '1 hour')",[iid(n)]);
    await pg.query('INSERT INTO verify_trusted_persons(identity_id,trusted_user_id) VALUES($1,$2)',[iid(n),operator]);
    return {oldUser,newUser,encrypted,identity:iid(n),recovery:rid(n)};
  }
  const decide=(f,more={})=>verify.decideRecovery({recoveryId:f.recovery,deciderUserId:operator,approve:true,
    viaStationOperator:true,stationId:station,note:'synthetic authorized procedure fixture',...more});
  const row=async f=>(await pg.query('SELECT * FROM verify_identities WHERE id=$1',[f.identity])).rows[0];
  async function assertRolledBack(f){
    expect((await row(f)).user_id).toBe(f.oldUser);
    expect((await row(f)).birth_year_encrypted).toBe(f.encrypted);
    expect((await pg.query('SELECT status FROM verify_recovery_requests WHERE id=$1',[f.recovery])).rows[0].status).toBe('pending');
    expect((await pg.query('SELECT revoked_at FROM verify_credentials WHERE identity_id=$1',[f.identity])).rows[0].revoked_at).toBeNull();
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM verify_trusted_persons WHERE identity_id=$1',[f.identity])).rows[0].n).toBe(1);
    expect((await pg.query("SELECT COUNT(*)::int AS n FROM verify_audit_log WHERE identity_id=$1 AND action='recovery_approved'",[f.identity])).rows[0].n).toBe(0);
  }
  test('approved actual owner transfer rebinds exact stored year and retains existing revocation flow',async()=>{
    const f=await seed(1,{legacyYear:yr});const before=await row(f);
    expect(await decide(f)).toMatchObject({status:'approved'});
    const after=await row(f);
    expect(after.user_id).toBe(f.newUser);
    expect(after.birth_year_encrypted).not.toBe(f.encrypted);
    expect(keyring.decryptValue(after.birth_year_encrypted,ctx(f.newUser),env)).toBe(String(yr));
    expect(()=>keyring.decryptValue(after.birth_year_encrypted,ctx(f.oldUser),env)).toThrow();
    expect(after.birth_year).toBe(yr);expect(after.age_attested_at).toEqual(before.age_attested_at);
    expect(after.recovery_pin_hash).toBeNull();
    expect((await pg.query('SELECT status FROM verify_recovery_requests WHERE id=$1',[f.recovery])).rows[0].status).toBe('approved');
    expect((await pg.query('SELECT revoke_reason FROM verify_credentials WHERE identity_id=$1',[f.identity])).rows[0].revoke_reason).toBe('recovery_reissue');
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM verify_trusted_persons WHERE identity_id=$1',[f.identity])).rows[0].n).toBe(0);
  });
  test('known retired generation is authenticated under old owner and rewrapped to current on transfer',async()=>{
    const retired={...ring,activeByPurpose:new Map(ring.activeByPurpose)};
    retired.activeByPurpose.set('identity',ring.keys.get('identity-bootstrap-1'));
    const f=await seed(2,{makeCipher:user=>keyring._internals.encryptWithKeyring(retired,String(yr),ctx(user))});
    await decide(f);
    const after=await row(f);
    expect(after.birth_year_encrypted).toMatch(new RegExp('^v2\\.'+ring.activeByPurpose.get('identity').keyId+'\\.'));
    expect(keyring.decryptValue(after.birth_year_encrypted,ctx(f.newUser),env)).toBe(String(yr));
  });
  test.each([
    [3,{legacyYear:yr+1}],
    [4,{makeCipher:()=>encryptBirthYear(uid(999),yr,env)}],
    [5,{makeCipher:()=>''}],
    [6,{makeCipher:user=>keyring.encryptValue(' '+yr,ctx(user),env)}],
    [7,{makeCipher:user=>{const p=encryptBirthYear(user,yr,env).split('.');p[4]=Buffer.from(p[4],'base64url').subarray(0,12).toString('base64url');return p.join('.');}}],
  ])('malformed/conflicting owner evidence rolls back full approved transfer %s',async(n,opts)=>{
    const f=await seed(n,opts);
    await expect(decide(f)).rejects.toMatchObject({code:'verify_recovery_birth_year_unavailable'});
    await assertRolledBack(f);
  });
  test('legacy-only/null storage and same-owner decision preserve existing exact values',async()=>{
    const legacyOnly=await seed(8,{legacyYear:yr,makeCipher:()=>null});
    await decide(legacyOnly);
    expect(await row(legacyOnly)).toMatchObject({user_id:legacyOnly.newUser,birth_year:yr,birth_year_encrypted:null});
    const missing=await seed(9,{makeCipher:()=>null});await decide(missing);
    expect(await row(missing)).toMatchObject({user_id:missing.newUser,birth_year:null,birth_year_encrypted:null});
    const same=await seed(10,{sameOwner:true,makeCipher:()=>''});
    await decide(same);expect((await row(same)).birth_year_encrypted).toBe('');
  });
  test('existing target identity conflict remains rejected before birth-year rebind',async()=>{
    const f=await seed(12);
    await pg.query("INSERT INTO verify_identities(user_id,oxsteed_id) VALUES($1,'synthetic-conflict')",[f.newUser]);
    await expect(decide(f)).rejects.toMatchObject({code:'verify_recovery_identity_conflict'});
    await assertRolledBack(f);
  });
  test('existing face-plus-PIN approved decision keeps PIN state while rebinding only birth year',async()=>{
    const f=await seed(13),before=await row(f);
    await pg.query("UPDATE verify_recovery_requests SET method='face_pin',evidence=$2::jsonb WHERE id=$1",
      [f.recovery,JSON.stringify({faceMatch:true,pinVerified:true})]);
    await expect(decide(f,{viaStationOperator:false,stationId:null})).resolves.toMatchObject({status:'approved'});
    const after=await row(f);
    expect(after.user_id).toBe(f.newUser);
    expect(after.recovery_pin_hash).toBe(before.recovery_pin_hash);
    expect(after.recovery_pin_set_at).toEqual(before.recovery_pin_set_at);
    expect(keyring.decryptValue(after.birth_year_encrypted,ctx(f.newUser),env)).toBe(String(yr));
  });
  test('unauthorized station decision remains rejected before any transfer',async()=>{
    const f=await seed(11);
    await expect(decide(f,{deciderUserId:f.newUser})).rejects.toMatchObject({code:'verify_recovery_station_decider_mismatch'});
    await assertRolledBack(f);
  });
});

describe('birth-year rebind primitive (synthetic, no database)',()=>{
  const oldUser=uid(20),newUser=uid(21);
  const good={user_id:oldUser,birth_year:null,birth_year_encrypted:encryptBirthYear(oldUser,yr,env)};
  test('valid current owner envelope rebinds exact value to new owner',()=>{
    const next=rebindBirthYearForOwnerTransfer(good,newUser,env);
    expect(keyring.decryptValue(next,ctx(newUser),env)).toBe(String(yr));
    expect(()=>keyring.decryptValue(next,ctx(oldUser),env)).toThrow();
  });
  test('legacy-only, absent and same-owner values require no crypto change',()=>{
    expect(rebindBirthYearForOwnerTransfer({...good,birth_year:yr,birth_year_encrypted:null},newUser,{})).toBeNull();
    expect(rebindBirthYearForOwnerTransfer({...good,birth_year_encrypted:null},newUser,{})).toBeNull();
    expect(rebindBirthYearForOwnerTransfer({...good,birth_year_encrypted:'unchanged'},oldUser,{})).toBe('unchanged');
  });
  test.each([
    {...good,birth_year:yr+1},
    {...good,birth_year_encrypted:''},
    {...good,birth_year_encrypted:'x'.repeat(4097)},
    {...good,birth_year_encrypted:encryptBirthYear(newUser,yr,env)},
    {...good,birth_year_encrypted:keyring.encryptValue(String(yr),{...ctx(oldUser),column:'unrelated'},env)},
    {...good,birth_year_encrypted:keyring.encryptValue('0'+yr,ctx(oldUser),env)},
    {...good,birth_year_encrypted:keyring.encryptValue('2101',ctx(oldUser),env)},
    {...good,birth_year_encrypted:good.birth_year_encrypted.split('.').map((p,i)=>i===4?p+'=':p).join('.')},
    {...good,birth_year_encrypted:good.birth_year_encrypted.split('.').map((p,i)=>i===1?'identity-unknown':p).join('.')},
  ])('invalid or conflicting storage never falls back to retained legacy',row=>{
    expect(()=>rebindBirthYearForOwnerTransfer(row,newUser,env)).toThrow(/^Birth-year transfer evidence unavailable$/);
  });
  test('missing keys fail closed for encrypted transfer; no guessed previous owner',()=>{
    expect(()=>rebindBirthYearForOwnerTransfer(good,newUser,{})).toThrow(/^Birth-year transfer evidence unavailable$/);
    expect(()=>rebindBirthYearForOwnerTransfer({...good,user_id:uid(22)},newUser,env)).toThrow(/^Birth-year transfer evidence unavailable$/);
    expect(()=>rebindBirthYearForOwnerTransfer(good,'invalid',env)).toThrow(/^Birth-year transfer evidence unavailable$/);
  });
});
