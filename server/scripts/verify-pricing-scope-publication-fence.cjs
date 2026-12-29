'use strict';
// Read-only proof on the existing disposable PostGIS CI migration rehearsal.
// The native socket fixture separately exercises writes and pre-fence history.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

const migration = '20261229043020_pricing_scope_publication_fence.sql';

async function verify(db) {
  const checksum = createHash('sha256').update(
    fs.readFileSync(path.join(__dirname,'..','migrations',migration),'utf8')
  ).digest('hex');
  const marker = (await db.query(
    'SELECT status,checksum FROM _migrations WHERE filename=$1',[migration]
  )).rows;
  assert.deepEqual(marker,[{status:'applied',checksum}]);
  const trigger = (await db.query(`
    SELECT t.tgenabled::text,t.tgtype::int,p.prosecdef,
           n.nspname AS function_schema,p.proname,
           NOT EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) acl
                       WHERE acl.grantee=0 AND acl.privilege_type='EXECUTE') public_execute_revoked
      FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid
      JOIN pg_namespace n ON n.oid=p.pronamespace
     WHERE t.tgrelid='public.pricing_rules'::regclass
       AND t.tgname='pricing_scope_publication_fence' AND NOT t.tgisinternal
  `)).rows;
  assert.deepEqual(trigger,[{
    tgenabled:'O',tgtype:31,prosecdef:false,function_schema:'public',
    proname:'guard_pricing_scope_publication',public_execute_revoked:true
  }]);
  // Fresh/catch-up rehearsal seeds have no published scope. A future approved
  // scoped price is a new product decision, not a silent fixture expectation.
  assert.equal((await db.query(`SELECT count(*)::int n FROM pricing_rules
    WHERE (country IS NOT NULL OR currency IS NOT NULL) AND status IN ('active','superseded')`)).rows[0].n,0);
  const expected = [
    ['delivery',1,1200,null,'299','customer'],
    ['food',1,0,null,null,'seller'],
    ['invoice',1,0,null,null,'seller'],
    ['job',2,710,1500,'100','seller'],
    ['logistics',2,1000,null,null,'customer'],
    ['qr',1,0,null,null,'seller'],
    ['retail',1,0,null,null,'seller'],
  ];
  const terms = (await db.query(`SELECT channel,version,rate_bps,max_rate_bps,min_minor_usd,payer
       FROM pricing_rules WHERE country IS NULL AND currency IS NULL AND status='active'
         AND channel=ANY($1::text[]) ORDER BY channel`,[expected.map(r=>r[0])])).rows;
  assert.deepEqual(terms.map(r=>Object.values(r)),expected);
  console.log('Pricing publication fence checksum, trigger, unchanged global seed terms and no scoped seed publication verified.');
}

async function main() {
  const url = new URL(process.env.DATABASE_URL || 'postgres://invalid/invalid');
  if (process.env.NODE_ENV!=='test' || url.protocol!=='postgresql:'
      || url.hostname!=='127.0.0.1' || url.port!=='5432'
      || url.pathname!=='/credit_card_security_test' || url.username!=='oxsteed'
      || url.searchParams.get('sslmode')!=='disable') {
    throw new Error('Requires existing disposable loopback migration rehearsal database');
  }
  const db = new Client({connectionString:url.toString()});
  try {
    await db.connect();
    await db.query('BEGIN READ ONLY');
    await verify(db);
  } finally {
    await db.query('ROLLBACK').catch(()=>{});
    await db.end();
  }
}
if (require.main===module) main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={verify};
