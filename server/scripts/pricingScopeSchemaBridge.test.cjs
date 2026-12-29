'use strict';
// Hosted CI only: fresh socket-only PG16 cluster, no DATABASE_URL or existing
// DB, no provider, secrets, real data, owner approval, or release operation.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {Pool}=require('pg');
const {FILE,CHECKSUM,capturePricingBaseline,applyPricingFence,verifyRetainedRollbackSchema}=require('../../scripts/pricing-scope-schema-bridge.cjs');

const inputs=['20261218093031_pricing_registry.sql','20261222182116_pricing_truth_corrections.sql'];
const bytes=f=>fs.readFileSync(path.join(__dirname,'../migrations',f));
const baseCatalog=inputs.map(filename=>({filename,checksum:createHash('sha256').update(bytes(filename)).digest('hex')}));
const targetCatalog=[...baseCatalog,{filename:FILE,checksum:CHECKSUM}];
const image=x=>'sha256:'+x.repeat(64);
const base={sha:'a'.repeat(40),digest:image('a'),schema:baseCatalog.length};
const target={sha:'b'.repeat(40),digest:image('b'),schema:targetCatalog.length};
const tree='c'.repeat(40);
const checks={ok:true,sha:target.sha,required:21,passed:21,failed:[],waiting:[]};
const plan={kind:'reviewed_additive_schema_bridge',base,target,tree,migrations:{[FILE]:CHECKSUM},checks};
const approval={scope:'pricing-publication-fence',ownerApproved:true,completeOldStop:true,retainFenceOnRollback:true,base,target,tree,migrationChecksum:CHECKSUM,controllerSha:'d'.repeat(40)};
const rollbackProof={oldCodeSha:base.sha,bridgeImageDigest:image('c'),compatibilityManifest:{[FILE]:CHECKSUM},compatibilityVerified:true,observerInhibited:true};
const gate={defaultSha:target.sha,tree,checks,ordinaryInhibited:true,allIngressClosed:true,oldListenersStopped:true,oldPoolsDrained:true,
 unknownSessions:0,queuedWrites:0,soleWorkerStopped:true,noCompetingMigrations:true,backupAndRestoreVerified:true,rollbackBridgeVerified:true,providerDrainVerified:true,
 ingress:Object.fromEntries(['website','api','cloud-edge','mac-edge','cloud-direct','mac-direct','worker-direct'].map(k=>[k,true])),
 rollbackOldCodeSha:base.sha,rollbackBridgeDigest:image('c'),rollbackCompatibilityManifest:{[FILE]:CHECKSUM}};
const tables=['_migrations','pricing_quotes','pricing_rule_audit','pricing_rules'];
const statuses=['schema_transaction_pending','schema_commit_pending','schema_postflight_pending','schema_verified_keep_closed'];
const denied={code:'23514',constraint:'pricing_scope_charge_parity_pending'};

test('native exact pricing bridge: lock, atomic rollback, retained guard, uncertain ACK and independent readback', {timeout:120000}, async t=>{
 const root=fs.mkdtempSync('/tmp/ox-price-bridge.');
 const data=path.join(root,'db'),port=5427;
 const run=(command,args)=>execFileSync(command,args,{stdio:'pipe',env:{PATH:process.env.PATH,LANG:'C'}});
 const connection={host:root,port,user:'synthetic',database:'postgres',max:5,connectionTimeoutMillis:3000,statement_timeout:3000};
 let admin,started=false,n=0;
 try {
  run('initdb',['-D',data,'-U','synthetic','-A','trust','--no-locale','--encoding=UTF8']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'pg.log'),'-o',`-k ${root} -p ${port} -c listen_addresses='' -c max_connections=16 -c shared_buffers=16MB`,'-w','start']);
  started=true;
  admin=new Pool(connection);
  async function scenario(body){
   const database='pricing_bridge_'+(++n);
   await admin.query('CREATE DATABASE '+database);
   const pool=new Pool({...connection,database});
   let writer,writerPid;
   try {
    await pool.query('CREATE TABLE users(id uuid PRIMARY KEY)');
    for(const file of inputs)await pool.query(bytes(file).toString('utf8'));
    await pool.query(`CREATE TABLE _migrations(filename varchar(255) PRIMARY KEY,status varchar(20),checksum char(64),started_at timestamptz,applied_at timestamptz,error text)`);
    for(const {filename,checksum} of baseCatalog)await pool.query("INSERT INTO _migrations VALUES($1,'applied',$2,now(),now(),NULL)",[filename,checksum]);
    const rows=await pool.query(`INSERT INTO pricing_rules(channel,persona,tax_category,stripe_tax_code,fee_type,rate_bps,payer,country,currency,version,status,effective_from)
       VALUES('qr','businesses','service','txcd_20030000','commission',500,'seller','HT','HTG',1,'active','2020-01-01'),
         ('qr','businesses','service','txcd_20030000','commission',600,'seller','HT','HTG',2,'draft','2030-01-01') RETURNING id`);
    const historic=rows.rows[0].id,draft=rows.rows[1].id;
    await pool.query("INSERT INTO pricing_rule_audit(rule_id,action,detail) VALUES($1,'approved','{\"fixture\":true}')",[historic]);
    await pool.query(`INSERT INTO pricing_quotes(channel,currency,country,amount_minor,fee_minor,customer_pays_minor,seller_receives_minor,stripe_tax_code,rule_id,rule_version,quote)
       VALUES('qr','HTG','HT',1000,50,1000,950,'txcd_20030000',$1,1,'{"fixture":true}')`,[historic]);
    writer=await pool.connect();
    writerPid=(await writer.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
    const baselineReader=await pool.connect();let baseline;
    try{baseline=await capturePricingBaseline({client:baselineReader,plan,baseCatalog,targetCatalog});}
    finally{baselineReader.release();}
    assert.equal(baseline.audits,'1');assert.equal(baseline.quotes,'1');assert.equal(baseline.scoped,'1');
    const journals=[],phases=[];
    const ops={
     async proveGate(_p,context){
      phases.push(context.phase);
      if(context.phase==='under_lock'){
       assert.equal(context.schemaBackendPid,writerPid);
       // A different session independently confirms all four ACTUAL locks
       // plus advisory lock. Every transaction refused is rolled back.
       const c=await pool.connect();
       try {
        assert.notEqual((await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,writerPid);
        for(const table of tables){
         await c.query('BEGIN');
         try{await assert.rejects(c.query('LOCK TABLE public.'+table+' IN ACCESS SHARE MODE NOWAIT'),{code:'55P03'});}
         finally{await c.query('ROLLBACK');}
        }
        await c.query('BEGIN');
        try{assert.equal((await c.query('SELECT pg_try_advisory_xact_lock(88421931::bigint) AS locked')).rows[0].locked,false);}
        finally{await c.query('ROLLBACK');}
        // Uncommitted trigger is absent from the other transaction's catalog.
        assert.equal((await c.query("SELECT count(*)::int n FROM pg_trigger WHERE tgname='pricing_scope_publication_fence'")).rows[0].n,0);
       }finally{c.release();}
      }
      return {...gate,challenge:context.challenge,operationNonce:context.operationNonce,observedAt:new Date().toISOString()};
     },
     async record(r){journals.push(r.status);assert.equal(r.observerResumeAuthorized,false);return true;},
     async openIndependentReadClient(){return pool.connect();}
    };
    const args={client:writer,plan,approval,baseCatalog,targetCatalog,migrationBytes:bytes(FILE),expectedBaseline:baseline,operationNonce:'f'.repeat(64),ops};
    async function catalog(expected){
     const q=await pool.query("SELECT (SELECT count(*)::int FROM _migrations WHERE filename=$1 AND status='applied' AND checksum=$2) markers,(SELECT count(*)::int FROM pg_trigger WHERE tgname='pricing_scope_publication_fence' AND tgenabled='O' AND tgtype=31) triggers",[FILE,CHECKSUM]);
     assert.deepEqual(q.rows,[{markers:expected,triggers:expected}]);
    }
    await body({pool,writer,writerPid,args,ops,baseline,journals,phases,catalog,historic,draft});
   }finally{if(writer)writer.release(true);await pool.end();}
  }

  await t.test('atomic commit and retained rollback compatibility on DISTINCT actual backend',()=>scenario(async x=>{
   let readerPid;
   x.ops.openIndependentReadClient=async()=>{const c=await x.pool.connect();readerPid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;return c;};
   const receipt=await applyPricingFence(x.args);
   assert.equal(receipt.ok,true);assert.deepEqual(receipt.base,base);assert.deepEqual(receipt.target,target);assert.equal(receipt.tree,tree);assert.equal(receipt.operationNonce,x.args.operationNonce);assert.deepEqual(receipt.baselineProof,x.baseline);assert.notEqual(readerPid,x.writerPid);assert.equal(receipt.observerResumeAuthorized,false);
   assert.deepEqual(x.phases,['before_transaction','under_lock','after_commit']);assert.deepEqual(x.journals,statuses);
   await x.catalog(1);
   for(const [q,p] of [["UPDATE pricing_rules SET status='active' WHERE id=$1",[x.draft]],["UPDATE pricing_rules SET status='draft' WHERE id=$1",[x.historic]],["DELETE FROM pricing_rules WHERE id=$1",[x.historic]]])await assert.rejects(x.pool.query(q,p),denied);
   const reader=await x.pool.connect();
   try{const r=await verifyRetainedRollbackSchema({client:reader,plan,baseCatalog,targetCatalog,expectedBaseline:x.baseline,functionDigest:receipt.functionDigest,rollbackProof});assert.equal(r.retainedSchemaVerified,true);assert.equal(r.oldImageRuntimeNotAttested,true);}
   finally{reader.release();}
   await x.catalog(1);
  }));

  await t.test('competing reader or old SQL transaction makes NOWAIT refuse before DDL',()=>scenario(async x=>{
   const blocker=await x.pool.connect();
   try{
    await blocker.query('BEGIN');await blocker.query('LOCK TABLE pricing_rules IN ROW EXCLUSIVE MODE');
    await assert.rejects(applyPricingFence(x.args),{code:'pricing_bridge_transaction_refused'});
   }finally{await blocker.query('ROLLBACK');blocker.release();}
   await x.catalog(0);assert.equal(x.journals.at(-1),'schema_refused_keep_closed');
  }));

  await t.test('durable precommit refusal rolls native DDL and marker back together',()=>scenario(async x=>{
   const record=x.ops.record;
   x.ops.record=async r=>{await record(r);return r.status!=='schema_commit_pending';};
   await assert.rejects(applyPricingFence(x.args),{code:'pricing_bridge_journal'});
   await x.catalog(0);assert.equal(x.journals.at(-1),'schema_refused_keep_closed');
   const recovered=await capturePricingBaseline({client:x.writer,plan,baseCatalog,targetCatalog});
   assert.deepEqual(recovered,x.baseline);
  }));

  await t.test('real commit with intentionally lost ACK keeps committed marker and trigger; no automatic rollback',()=>scenario(async x=>{
   let commit=0,rollback=0;
   x.args.client={async query(q,p){const result=await x.writer.query(q,p);if(q==='COMMIT'){commit++;throw Error('synthetic lost commit acknowledgement');}if(q==='ROLLBACK')rollback++;return result;}};
   await assert.rejects(applyPricingFence(x.args),{code:'pricing_bridge_commit_or_postflight_uncertain'});
   await x.catalog(1);assert.equal(commit,1);assert.equal(rollback,0);
   assert.equal(x.journals.at(-1),'schema_reconciliation_required');assert.ok(!x.journals.includes('schema_verified_keep_closed'));
  }));

  await t.test('same PostgreSQL backend returned by different wrapper is not independent',()=>scenario(async x=>{
   x.ops.openIndependentReadClient=async()=>({query:(q,p)=>x.writer.query(q,p),release:()=>{}});
   await assert.rejects(applyPricingFence(x.args),{code:'pricing_bridge_commit_or_postflight_uncertain'});
   await x.catalog(1);assert.equal(x.journals.at(-1),'schema_reconciliation_required');
  }));

  await t.test('independent read observes postcommit audit drift and refuses success, retains guard',()=>scenario(async x=>{
   x.ops.openIndependentReadClient=async()=>{
    await x.pool.query("INSERT INTO pricing_rule_audit(rule_id,action) VALUES($1,'fixture_drift')",[x.historic]);
    return x.pool.connect();
   };
   await assert.rejects(applyPricingFence(x.args),{code:'pricing_bridge_commit_or_postflight_uncertain'});
   await x.catalog(1);assert.equal(x.journals.at(-1),'schema_reconciliation_required');
  }));
 }finally{
  if(admin)await admin.end();
  if(started)run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);
  fs.rmSync(root,{recursive:true,force:true});
 }
});
