'use strict';
// Synthetic embedded PostgreSQL only; never uses DATABASE_URL.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.DISCOVER_IP_PGLITE_MODULE || '@electric-sql/pglite');
process.env.ENCRYPTION_KEY = '23'.repeat(32); // synthetic initialization only
const { _test:{ hmacDiscoverSearchIp } } = require('../security/discoverSearchIpHash');
const crypto = require('node:crypto');
(async()=>{
  const db=new PGlite();
  try {
    await db.exec('CREATE TABLE users(id UUID PRIMARY KEY)');
    await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/087_discover_search_analytics.sql'),'utf8'));
    await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/919_discover_search_log_minimize.sql'),'utf8'));
    const env={OXSTEED_IP_HMAC_KEY:'13'.repeat(32),OXSTEED_IP_HMAC_KEY_ID:'a1234567890123456'};
    const hmac=hmacDiscoverSearchIp('192.0.2.1',env);
    assert.equal(hmac.length,64);
    const legacy=crypto.createHash('sha256').update('192.0.2.1').digest('hex');
    for(const digest of [legacy,hmac,'']){
      await db.query('INSERT INTO discover_search_log(query_normalized,result_count,radius_miles,ip_hash,user_id) VALUES ($1,$2,$3,$4,$5)', ['synthetic',4,25,digest,null]);
    }
    const {rows}=await db.query('SELECT ip_hash, query_normalized,result_count,radius_miles FROM discover_search_log ORDER BY id');
    assert.deepEqual(rows.map(r=>r.ip_hash),[legacy,hmac,'']);
    assert.ok(rows.every(r=>r.query_normalized==='synthetic'&&r.result_count===4&&r.radius_miles===25));
    await assert.rejects(db.query('INSERT INTO discover_search_log(query_normalized,ip_hash) VALUES ($1,$2)',['synthetic','x'.repeat(65)]),/value too long/);
    console.log('PASS: canonical Discover VARCHAR(64) stores full tagged HMAC and legacy rows unchanged');
  } finally {await db.close();}
})().catch(()=>{console.error('Synthetic Discover HMAC SQL check failed');process.exitCode=1;});
