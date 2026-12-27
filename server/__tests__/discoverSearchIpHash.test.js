'use strict';
const crypto = require('node:crypto');
const { discoverSearchIpHash, _test:{hmacDiscoverSearchIp,canonicalIp} } = require('../security/discoverSearchIpHash');
const { hashIP } = require('../utils/encryption');
const env = {OXSTEED_IP_HMAC_KEY:'13'.repeat(32),OXSTEED_IP_HMAC_KEY_ID:'a1234567890123456'};

describe('Discover-only IP HMAC code checkpoint',()=>{
  test.each(['192.0.2.1','::ffff:192.0.2.1','2001:0DB8::01','unknown','',null,undefined])('source-off wrapper preserves exact legacy output for %s', ip=>{
    expect(discoverSearchIpHash(ip)).toBe(hashIP(ip));
  });
  test('environment switches cannot activate the staged writer',()=>{
    const saved={...process.env};
    try {
      Object.assign(process.env,env,{DISCOVER_IP_HMAC_ENABLED:'true'});
      expect(discoverSearchIpHash('192.0.2.1')).toBe(hashIP('192.0.2.1'));
    } finally {
      for(const k of ['OXSTEED_IP_HMAC_KEY','OXSTEED_IP_HMAC_KEY_ID','DISCOVER_IP_HMAC_ENABLED']){
        if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];
      }
    }
  });
  test('full SHA-256 HMAC with version/key ID/domain; longest key ID fits varchar64',()=>{
    const ip='192.0.2.1';
    const token=hmacDiscoverSearchIp(ip,env);
    const expected=crypto.createHmac('sha256',Buffer.from(env.OXSTEED_IP_HMAC_KEY,'hex'))
      .update('oxsteed-ip-hmac|h1|discover-search|'+env.OXSTEED_IP_HMAC_KEY_ID+'|'+ip).digest('base64url');
    expect(token).toBe('h1.'+env.OXSTEED_IP_HMAC_KEY_ID+'.'+expected);
    expect(token).toHaveLength(64);
    expect(token).not.toContain(ip);
    expect(hmacDiscoverSearchIp(ip,{...env,OXSTEED_IP_HMAC_KEY:'14'.repeat(32)})).not.toBe(token);
    expect(hmacDiscoverSearchIp(ip,{...env,OXSTEED_IP_HMAC_KEY_ID:'other'})).not.toBe(token);
    expect(hmacDiscoverSearchIp('192.0.2.2',env)).not.toBe(token);
  });
  test('canonical IPv4, mapped IPv4, expanded/compressed IPv6 and distinct other IPv6',()=>{
    const mapped=['192.0.2.1','::ffff:192.0.2.1','::FFFF:C000:0201','0:0:0:0:0:ffff:c000:201'];
    expect(new Set(mapped.map(x=>hmacDiscoverSearchIp(x,env))).size).toBe(1);
    const v6=['2001:db8::1','2001:0DB8:0:0:0:0:0:01'];
    expect(new Set(v6.map(x=>hmacDiscoverSearchIp(x,env))).size).toBe(1);
    expect(canonicalIp('::192.0.2.1')).toBe('::c000:201');
    expect(canonicalIp('::ffff:0:192.0.2.1')).toBe('::ffff:0:c000:201');
    expect(hmacDiscoverSearchIp('::192.0.2.1',env)).not.toBe(hmacDiscoverSearchIp('192.0.2.1',env));
  });
  test.each(['unknown',' 192.0.2.1','192.0.2.1 ','192.000.2.1','192.0.2.256','192.0.2.1:80','[::1]','fe80::1%eth0','192.0.2.1, 192.0.2.2',{},42])('invalid input fails generically: %j', ip=>{
    expect(()=>hmacDiscoverSearchIp(ip,env)).toThrow(/^Invalid Discover IP observation$/);
  });
  test.each([null,undefined,''])('missing observation remains null with valid config', ip=>{
    expect(hmacDiscoverSearchIp(ip,env)).toBeNull();
  });
  test.each([
    {},{...env,OXSTEED_IP_HMAC_KEY:undefined},{...env,OXSTEED_IP_HMAC_KEY:'13'},{...env,OXSTEED_IP_HMAC_KEY:'x'.repeat(64)},
    {...env,OXSTEED_IP_HMAC_KEY_ID:'a'.repeat(18)},{...env,OXSTEED_IP_HMAC_KEY_ID:'v1.key'},
    {...env,OXSTEED_IP_HMAC_KEY_ID:'A1'},{...env,OXSTEED_IP_HMAC_KEY_ID:''},
    {...env,OXSTEED_KEK:env.OXSTEED_IP_HMAC_KEY},{...env,OXSTEED_BLIND_INDEX_KEY:env.OXSTEED_IP_HMAC_KEY},
  ])('missing/invalid/reused dedicated configuration fails generically', bad=>{
    expect(()=>hmacDiscoverSearchIp('192.0.2.1',bad)).toThrow(/^Discover IP HMAC requires dedicated key configuration$/);
    expect(()=>hmacDiscoverSearchIp(null,bad)).toThrow(/^Discover IP HMAC requires dedicated key configuration$/);
  });
});
