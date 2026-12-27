'use strict';

require('./setup');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');
const email = require('../utils/email');
jest.mock('../security/accessGateRecoveryAuditIp', () => {
  const actual = jest.requireActual('../security/accessGateRecoveryAuditIp');
  return {...actual, recoveryAuditIp:jest.fn(actual.recoveryAuditIp)};
});
const helper = require('../security/accessGateRecoveryAuditIp');
const controller = require('../controllers/logisticsInternalAccessController');
const rateLimit = require('../services/accessGateRateLimitService');
const mockQuery = Pool.mockQuery;
const env = {
  OXSTEED_ACCESS_GATE_IP_HMAC_KEY:'17'.repeat(32),
  OXSTEED_ACCESS_GATE_IP_HMAC_KEY_ID:'a1234567890123456',
};
const issueIp = '192.0.2.7', useIp = '198.51.100.2';
const recoveryAddress = 'synthetic-recovery@example.invalid';
const recordId = '00000000-0000-4000-8000-000000000001';

function req(body, ip) {
  return {body,headers:{'x-forwarded-for':ip,'user-agent':'synthetic-agent'}};
}
async function invoke(fn, body, ip) {
  const result={status:200,body:null};
  const res={status:n=>{result.status=n;return res;},json:b=>{result.body=b;return res;}};
  await fn(req(body,ip),res);
  return result;
}
function fixtureToken() {
  const message=email.sendEmail.mock.calls.at(-1)[0];
  const match=message.text.match(/https:\/\/fixture\.example\.invalid\/access-gate\/recovery\?token=([^\s]+)/);
  return decodeURIComponent(match[1]);
}
let saved;
beforeEach(()=>{
  saved={ACCESS_GATE_RECOVERY_EMAILS:process.env.ACCESS_GATE_RECOVERY_EMAILS,APP_URL:process.env.APP_URL};
  process.env.ACCESS_GATE_RECOVERY_EMAILS=recoveryAddress;
  process.env.APP_URL='https://fixture.example.invalid';
  jest.clearAllMocks();
  helper.recoveryAuditIp.mockImplementation(jest.requireActual('../security/accessGateRecoveryAuditIp').recoveryAuditIp);
});
afterEach(()=>{
  for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
});

describe('bounded recovery audit IP HMAC',()=>{
  test('hard-off wrapper retains exact normalized observations, even if env tries to enable it',()=>{
    const old={...process.env};
    try {
      Object.assign(process.env,env,{RECOVERY_AUDIT_IP_HMAC_ENABLED:'true'});
      for(const raw of ['[::1]','192.0.2.7, 198.51.100.2','', 'not-an-ip']) {
        const value=rateLimit.normalizeIp(raw);
        expect(helper.recoveryAuditIp('requested_ip',value)).toBe(value);
        expect(helper.recoveryAuditIp('used_ip',value)).toBe(value);
      }
    } finally {
      for(const k of [...Object.keys(env),'RECOVERY_AUDIT_IP_HMAC_ENABLED']){
        if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];
      }
    }
  });
  test('dedicated exact full HMAC, same normalized input, distinct audit fields and key generations',()=>{
    const h=helper._test.hmacRecoveryAuditIp;
    const requested=h('requested_ip',issueIp,env);
    const expected=crypto.createHmac('sha256',Buffer.from(env.OXSTEED_ACCESS_GATE_IP_HMAC_KEY,'hex'))
      .update(`oxsteed-ip-hmac|h1|access-gate-recovery-audit|requested_ip|${env.OXSTEED_ACCESS_GATE_IP_HMAC_KEY_ID}|${issueIp}`).digest('base64url');
    expect(requested).toBe(`h1.${env.OXSTEED_ACCESS_GATE_IP_HMAC_KEY_ID}.${expected}`);
    expect(requested).toHaveLength(64);
    expect(h('requested_ip',issueIp,env)).toBe(requested);
    expect(h('used_ip',issueIp,env)).not.toBe(requested);
    expect(h('requested_ip',useIp,env)).not.toBe(requested);
    expect(h('requested_ip',issueIp,{...env,OXSTEED_ACCESS_GATE_IP_HMAC_KEY_ID:'b'})).not.toBe(requested);
    expect(h('requested_ip','unknown',env)).not.toContain('unknown');
  });
  test.each(['scope_ip','ip','user_agent',null])('never accepts security correlation field %s',field=>{
    expect(()=>helper._test.hmacRecoveryAuditIp(field,issueIp,env)).toThrow('Invalid recovery audit IP field');
  });
  test.each([null,undefined,'','x'.repeat(65),'a\0b',{}])('rejects invalid bounded audit value %j',value=>{
    expect(()=>helper._test.hmacRecoveryAuditIp('used_ip',value,env)).toThrow('Invalid recovery audit IP observation');
  });
  test.each([
    {},{...env,OXSTEED_ACCESS_GATE_IP_HMAC_KEY:'17'},{...env,OXSTEED_ACCESS_GATE_IP_HMAC_KEY:'z'.repeat(64)},
    {...env,OXSTEED_ACCESS_GATE_IP_HMAC_KEY_ID:'a'.repeat(18)},{...env,OXSTEED_ACCESS_GATE_IP_HMAC_KEY_ID:'id.dot'},
    {...env,OXSTEED_IP_HMAC_KEY:env.OXSTEED_ACCESS_GATE_IP_HMAC_KEY},
  ])('rejects invalid or reused dedicated configuration',bad=>{
    expect(()=>helper._test.hmacRecoveryAuditIp('used_ip',issueIp,bad)).toThrow(/^Recovery audit IP HMAC requires dedicated key configuration$/);
  });
});

test('actual recovery controller gate-off stores exact scope/request observation, sends existing link, stores only token hash',async()=>{
  mockQuery.mockResolvedValueOnce({rows:[]});
  const result=await invoke(controller.requestRecovery,{email:recoveryAddress,internal_name:' Synthetic '},issueIp);
  expect(result.status).toBe(200);
  const [sql,args]=mockQuery.mock.calls[0];
  expect(sql).toContain('INSERT INTO access_gate_recovery_tokens');
  const raw=fixtureToken();
  expect(raw.split('.')[1]).toMatch(/^[a-f0-9]{48}$/);
  expect(args[1]).toBe(crypto.createHash('sha256').update(raw).digest('hex'));
  expect(args[3]).toBe(issueIp);
  expect(args[4]).toBe('synthetic');
  expect(args[5]).toBe(issueIp);
  expect(args).not.toContain(raw);
  expect(email.sendEmail).toHaveBeenCalledTimes(1);
});

test('staged synthetic request keeps scope and allowlist exact; config failure causes no insert or email',async()=>{
  const staged=helper._test.hmacRecoveryAuditIp;
  helper.recoveryAuditIp.mockImplementation((field,ip)=>staged(field,ip,env));
  const denied=await invoke(controller.requestRecovery,{email:'not-allowed@example.invalid'},issueIp);
  expect(denied.status).toBe(200);expect(mockQuery).not.toHaveBeenCalled();expect(email.sendEmail).not.toHaveBeenCalled();
  mockQuery.mockResolvedValueOnce({rows:[]});
  const allowed=await invoke(controller.requestRecovery,{email:recoveryAddress,internal_name:' Synthetic '},issueIp);
  expect(allowed.body).toEqual(denied.body);
  const args=mockQuery.mock.calls[0][1];
  expect(args[3]).toBe(issueIp);
  expect(args[4]).toBe('synthetic');
  expect(args[5]).toBe(staged('requested_ip',issueIp,env));
  mockQuery.mockClear();email.sendEmail.mockClear();
  helper.recoveryAuditIp.mockImplementation((field,ip)=>staged(field,ip,{}));
  const fail=await invoke(controller.requestRecovery,{email:recoveryAddress,internal_name:'Synthetic'},issueIp);
  expect(fail.status).toBe(500);expect(mockQuery).not.toHaveBeenCalled();expect(email.sendEmail).not.toHaveBeenCalled();
});

test('actual use controller staged configuration failure rolls back token claim before any lift',async()=>{
  const client={query:jest.fn(),release:jest.fn()};
  Pool.mockConnect.mockResolvedValueOnce(client);
  client.query.mockResolvedValueOnce({rows:[]}).mockResolvedValueOnce({rows:[{
    id:recordId,recovery_email:recoveryAddress,scope_ip:issueIp,scope_normalized_name:'synthetic',
    expires_at:new Date(Date.now()+60000),used_at:null,
  }]}).mockResolvedValueOnce({rows:[]});
  helper.recoveryAuditIp.mockImplementation((field,ip)=>helper._test.hmacRecoveryAuditIp(field,ip,{}));
  const result=await invoke(controller.useRecovery,{token:'synthetic-token'},useIp);
  expect(result.status).toBe(500);
  expect(client.query.mock.calls.map(([sql])=>sql)).toEqual(['BEGIN',expect.stringContaining('FOR UPDATE'),'ROLLBACK']);
  expect(mockQuery).not.toHaveBeenCalled();
});

const PGLITE_MODULE=process.env.ACCESS_GATE_RECOVERY_PGLITE_MODULE;
(PGLITE_MODULE?test:test.skip)('isolated canonical PostgreSQL schema + actual staged controller: scoped lift, exact legacy fallback, expiry and one use', async()=>{
  const {PGlite}=require(PGLITE_MODULE);
  const pg=new PGlite();
  try{
    await pg.exec('CREATE TABLE users(id UUID PRIMARY KEY)');
    await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/278_access_gate_rate_limit.sql'),'utf8'));
    mockQuery.mockImplementation(async(sql,args)=>{const result=await pg.query(sql,args);return {...result,rowCount:result.affectedRows ?? result.rows.length};});
    Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
    helper.recoveryAuditIp.mockImplementation((field,ip)=>helper._test.hmacRecoveryAuditIp(field,ip,env));
    for(const[ip,name]of [[issueIp,'synthetic'],[issueIp,'other'],[useIp,'synthetic'],[useIp,'other']]){
      await pg.query("INSERT INTO access_gate_lockouts(ip,normalized_name,display_name,locked_until) VALUES($1,$2,$2,NOW()+INTERVAL '1 hour')",[ip,name]);
    }
    const request=await invoke(controller.requestRecovery,{email:recoveryAddress,internal_name:'Synthetic'},issueIp);
    expect(request.status).toBe(200);
    const raw=fixtureToken();
    let rows=(await pg.query('SELECT * FROM access_gate_recovery_tokens')).rows;
    expect(rows[0]).toMatchObject({scope_ip:issueIp,scope_normalized_name:'synthetic',requested_ip:helper._test.hmacRecoveryAuditIp('requested_ip',issueIp,env),used_ip:null});
    expect(rows[0].token_hash).toBe(crypto.createHash('sha256').update(raw).digest('hex'));
    expect(rows[0].requested_ip).toHaveLength(64);
    expect((await invoke(controller.useRecovery,{token:raw},useIp))).toMatchObject({status:200,body:{success:true,liftedCount:1}});
    rows=(await pg.query('SELECT * FROM access_gate_recovery_tokens')).rows;
    expect(rows[0].used_ip).toBe(helper._test.hmacRecoveryAuditIp('used_ip',useIp,env));
    expect(rows[0].used_ip).toHaveLength(64);
    expect(rows[0].used_at).not.toBeNull();
    expect((await invoke(controller.useRecovery,{token:raw},useIp)).status).toBe(409);
    const lifted=await pg.query('SELECT ip,normalized_name FROM access_gate_lockouts WHERE lifted_at IS NOT NULL');
    expect(lifted.rows).toEqual([{ip:issueIp,normalized_name:'synthetic'}]);
    // Existing unscoped recovery uses the consuming observation, not the
    // requested audit pseudonym or issuance IP.
    await invoke(controller.requestRecovery,{email:recoveryAddress},issueIp);
    const unscoped=fixtureToken();
    expect((await invoke(controller.useRecovery,{token:unscoped},useIp))).toMatchObject({status:200,body:{liftedCount:2}});
    expect((await pg.query('SELECT ip,normalized_name FROM access_gate_lockouts WHERE lifted_at IS NULL')).rows).toEqual([{ip:issueIp,normalized_name:'other'}]);
    await invoke(controller.requestRecovery,{email:recoveryAddress,internal_name:'other'},issueIp);
    const expired=fixtureToken();
    await pg.query("UPDATE access_gate_recovery_tokens SET expires_at=NOW()-INTERVAL '1 hour' WHERE token_hash=$1",[crypto.createHash('sha256').update(expired).digest('hex')]);
    expect((await invoke(controller.useRecovery,{token:expired},useIp)).status).toBe(410);
    expect((await pg.query('SELECT ip,normalized_name FROM access_gate_lockouts WHERE lifted_at IS NULL')).rows).toEqual([{ip:issueIp,normalized_name:'other'}]);
    // Issue an exact legacy row, then consume it through the staged audit
    // writer. Existing tokens and scope remain valid across the cutover.
    helper.recoveryAuditIp.mockImplementation(jest.requireActual('../security/accessGateRecoveryAuditIp').recoveryAuditIp);
    await invoke(controller.requestRecovery,{email:recoveryAddress,internal_name:'other'},issueIp);
    const old=fixtureToken(), oldHash=crypto.createHash('sha256').update(old).digest('hex');
    expect((await pg.query('SELECT requested_ip FROM access_gate_recovery_tokens WHERE token_hash=$1',[oldHash])).rows[0].requested_ip).toBe(issueIp);
    helper.recoveryAuditIp.mockImplementation((field,ip)=>helper._test.hmacRecoveryAuditIp(field,ip,env));
    expect((await invoke(controller.useRecovery,{token:old},useIp))).toMatchObject({status:200,body:{liftedCount:1}});
    expect((await pg.query('SELECT requested_ip,used_ip FROM access_gate_recovery_tokens WHERE token_hash=$1',[oldHash])).rows[0]).toEqual({
      requested_ip:issueIp,used_ip:helper._test.hmacRecoveryAuditIp('used_ip',useIp,env),
    });
    expect((await pg.query('SELECT COUNT(*)::int AS n FROM access_gate_lockouts WHERE lifted_at IS NULL')).rows[0].n).toBe(0);
  }finally{await pg.close();}
},30000);
