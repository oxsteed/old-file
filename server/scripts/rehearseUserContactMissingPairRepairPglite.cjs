'use strict';
// Runs against a new in-memory PGlite instance, or the disposable local
// PostgreSQL UNIX-socket harness's exact cluster; never a database URL.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const native=process.argv.length===4&&process.argv[2]==='--native-socket';
const nativeSocket=native?process.argv[3]:null;
function validatePrivateSocket(){
 const owner=process.getuid();
 assert(/^\/tmp\/oxsteed-contact-missing-pair\.[A-Za-z0-9]+$/.test(nativeSocket));
 const dir=fs.lstatSync(nativeSocket),data=fs.lstatSync(path.join(nativeSocket,'data'));
 assert(dir.isDirectory()&&!dir.isSymbolicLink()&&dir.uid===owner&&(dir.mode&0o077)===0);
 assert(data.isDirectory()&&!data.isSymbolicLink()&&data.uid===owner&&(data.mode&0o077)===0);
 const socket=fs.lstatSync(path.join(nativeSocket,'.s.PGSQL.5432'));
 assert(socket.isSocket()&&socket.uid===owner);
}
async function connectNative(){
 validatePrivateSocket();
 const {Client}=require('pg');
 const client=new Client({host:nativeSocket,port:5432,user:'synthetic',database:'contact_missing_pair_test',
   ssl:false,connectionTimeoutMillis:5000,statement_timeout:15000});
 await client.connect();
 try{
  const {rows} = await client.query(`SELECT current_database() AS db,current_user AS usr,
    current_setting('data_directory') AS datadir,current_setting('listen_addresses') AS listen,
    current_setting('server_version_num')::int AS version`);
  const r=rows[0];
  assert(rows.length===1&&r.db==='contact_missing_pair_test'&&r.usr==='synthetic'
    &&fs.realpathSync(r.datadir)===fs.realpathSync(path.join(nativeSocket,'data'))&&r.listen===''&&r.version>=160000&&r.version<170000);
  return client;
 }catch(e){await client.end();throw e;}
}
async function fixtureDb(){
 if(native){
  const client=await connectNative();
  return {query:(...args)=>client.query(...args),exec:sql=>client.query(sql),close:()=>client.end()};
 }
 assert(process.argv.length===2&&process.env.PGLITE_TEST_MODULE&&path.isAbsolute(process.env.PGLITE_TEST_MODULE));
 const {PGlite}=require(process.env.PGLITE_TEST_MODULE);
 return new PGlite();
}
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const {createContactRepairDurableJournal}=require('./contactRepairDurableJournal.cjs');
const {userContactColumns,generateUserId}=require('../security/contactFields');
const {repairMissingUserContacts,censusConfiguredUserContacts,testOnly}=require('../services/userContactMissingPairRepair');
const kek='a'.repeat(64),oldRoot='b'.repeat(64);
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:kek,version:'fixture1'})),ENCRYPTION_KEY:oldRoot};
const other={...env,OXSTEED_BLIND_INDEX_KEY:'c'.repeat(64)};
const expectedKeyProof=testOnly.keyProof(env);
(async()=>{
 const db=await fixtureDb();try{
  await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY,email text UNIQUE,phone text,phone_number text,
    email_encrypted text,email_blind_index text,phone_encrypted text,phone_blind_index text,
    deleted_at timestamptz,pseudonymized_at timestamptz,deletion_finalized_at timestamptz,
    deletion_type text,deletion_scheduled_at timestamptz,original_email_hash text);
    CREATE UNIQUE INDEX uq_users_email_blind_index_active ON users(email_blind_index)
      WHERE email_blind_index IS NOT NULL AND deleted_at IS NULL;`);
  await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261227025501_user_internal_system_classification.sql'),'utf8'));
  const query=async(sql,params)=>{const r=await db.query(sql,params);return {...r,rowCount:r.affectedRows??r.rowCount??r.rows.length};};
  const pool={connect:async()=>({query,release(){}})};
  const run=(options={})=>testOnly.run(pool,{env,expectedKeyProof,batchSize:1,...options});
  const insert=async(x,deleted=null)=>query(`INSERT INTO users(id,email,phone,phone_number,email_encrypted,email_blind_index,
    phone_encrypted,phone_blind_index,deleted_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [x.id,x.email,x.phone,'last-verified-unrelated',x.email_encrypted,x.email_blind_index,x.phone_encrypted,x.phone_blind_index,deleted]);
  const row=async(id)=>(await query('SELECT * FROM users WHERE id=$1',[id])).rows[0];
  const a=userContactColumns(generateUserId(),{email:'a@example.test',phone:'+15550101111'},env);
  const b=userContactColumns(generateUserId(),{email:'b@example.test',phone:'+15550101111'},env);
  const c=userContactColumns(generateUserId(),{email:'c@example.test',phone:null},env);
  const d=userContactColumns(generateUserId(),{email:'d@example.test',phone:null},env);
  await insert({...a,email_encrypted:null,email_blind_index:null});
  await insert({...b,phone_blind_index:null});
  await insert(c);
  await insert({...d,email_encrypted:null,email_blind_index:null},'2026-01-01');
  const beforeA=await row(a.id),beforeB=await row(b.id),beforeD=await row(d.id);
  await assert.rejects(repairMissingUserContacts(),{code:'contact_missing_pair_owner_maintenance_inactive'});
  const dry=await run();assert.equal(dry.counts.activeRows,3);assert.equal(dry.counts.deletedRows,1);
  assert.equal(dry.counts.missingPairs,1);assert.equal(dry.counts.missingIndexes,1);
  assert.equal(dry.counts.repairableRows,2);assert.equal(dry.strictReadiness,false);
  assert.deepEqual(await row(a.id),beforeA);assert.deepEqual(await row(b.id),beforeB);
  if(native){
   const migration=['00001_fixture.sql','applied','a'.repeat(64)];
   await db.exec('CREATE TABLE public._migrations(filename text PRIMARY KEY,status text,checksum text)');
   await query('INSERT INTO public._migrations VALUES($1,$2,$3)',migration);
   const scope={databaseName:'contact_missing_pair_test',roleName:'synthetic',schemaMigrationCount:1,
     migrationCatalogSha256:crypto.createHash('sha256').update(JSON.stringify([migration])).digest('hex')};
   const realRead=await censusConfiguredUserContacts(pool,{env,expectedKeyProof,expectedScope:scope,batchSize:1});
   assert.equal(realRead.scopeVerified,true);assert.equal(realRead.readOnly,true);
   assert.equal(realRead.counts.missingPairs,1);assert.equal(realRead.counts.missingIndexes,1);
   assert.equal(realRead.strictReadiness,false);assert.deepEqual(await row(a.id),beforeA);
   await assert.rejects(censusConfiguredUserContacts(pool,{env,expectedKeyProof,
     expectedScope:{...scope,migrationCatalogSha256:'f'.repeat(64)}}),{code:'contact_missing_pair_schema_scope'});
   assert.deepEqual(await row(a.id),beforeA);
  }
  await assert.rejects(run({env:other}),{code:'contact_missing_pair_key_continuity'});
  const applied=await run({apply:true,approvedCounts:dry.counts});assert.equal(applied.updatedRows,2);
  const afterA=await row(a.id),afterB=await row(b.id);
  assert.equal(afterA.phone_encrypted,beforeA.phone_encrypted);assert.equal(afterA.phone_blind_index,beforeA.phone_blind_index);
  assert.equal(afterB.email_encrypted,beforeB.email_encrypted);assert.equal(afterB.phone_encrypted,beforeB.phone_encrypted);
  assert.equal(afterA.email_blind_index,a.email_blind_index);assert.equal(afterB.phone_blind_index,b.phone_blind_index);
  assert.equal(afterA.phone_number,beforeA.phone_number);assert.deepEqual(await row(d.id),beforeD);
  const verified=await run();assert.equal(verified.counts.verifiedRows,3);assert.equal(verified.counts.missingPairs,0);
  assert.equal(verified.counts.missingIndexes,0);assert(!JSON.stringify(verified).includes(a.email));
  // A mismatch in a present companion blocks ALL writes, even where another
  // field has a valid both-NULL pair.
  await query('UPDATE users SET email_encrypted=NULL,email_blind_index=NULL,phone_blind_index=$2 WHERE id=$1',[a.id,'f'.repeat(64)]);
  const bad=await run();assert.equal(bad.counts.indexMismatch,1);assert.equal(bad.blockersPresent,true);
  await assert.rejects(run({apply:true,approvedCounts:bad.counts}),{code:'contact_missing_pair_apply_evidence'});
  assert.equal((await row(a.id)).email_encrypted,null);
  await query('UPDATE users SET phone_blind_index=$2 WHERE id=$1',[a.id,a.phone_blind_index]);
  // Changed source between planning and update invalidates the whole apply.
  const planned=await run();let injected=false;
  const racePool={connect:async()=>({release(){},query:async(sql,params)=>{
    if(sql.startsWith('UPDATE public.users')&&!injected){injected=true;
      await query('UPDATE users SET deletion_finalized_at=now() WHERE id=$1',[a.id]);}
    return query(sql,params);
  }})};
  await assert.rejects(testOnly.run(racePool,{env,expectedKeyProof,apply:true,approvedCounts:planned.counts}),
    {code:'contact_missing_pair_concurrent_change'});
  assert.equal((await row(a.id)).deletion_finalized_at,null);assert.equal((await row(a.id)).email_encrypted,null);
  if(native){
   // A separate connection wins after the main transaction's census.
   // PostgreSQL may reject at CAS with 40001; either way no repair commits.
   const writer=await connectNative();let raced=false;
   try{
    const realRace={connect:async()=>({release(){},query:async(sql,params)=>{
      if(sql.startsWith('UPDATE public.users')&&!raced){raced=true;
        await writer.query('UPDATE users SET deletion_finalized_at=now() WHERE id=$1',[a.id]);}
      return query(sql,params);
    }})};
    await assert.rejects(testOnly.run(realRace,{env,expectedKeyProof,apply:true,approvedCounts:planned.counts}),
      e=>['contact_missing_pair_concurrent_change','contact_missing_pair_transaction_refused'].includes(e.code));
    assert(raced&&(await row(a.id)).deletion_finalized_at!==null);
    assert.equal((await row(a.id)).email_encrypted,null);
    await writer.query('UPDATE users SET deletion_finalized_at=NULL WHERE id=$1',[a.id]);
   }finally{await writer.end();}
  }
  // Wrong AAD, erased lifecycle, malformed canonical, incomplete
  // index-only evidence and invalid null all fail without overwriting.
  await query('UPDATE users SET email_encrypted=$2,email_blind_index=NULL WHERE id=$1',[a.id,b.email_encrypted]);
  assert.equal((await run()).counts.invalidCipher,1);
  await query('UPDATE users SET email_encrypted=NULL,email_blind_index=$2 WHERE id=$1',[a.id,a.email_blind_index]);
  assert.equal((await run()).counts.missingCipherWithIndex,1);
  await query('UPDATE users SET email_encrypted=NULL,email_blind_index=NULL,pseudonymized_at=now() WHERE id=$1',[a.id]);
  assert.equal((await run()).counts.erasedOrRetiring,1);
  await query('UPDATE users SET pseudonymized_at=NULL,email=$2 WHERE id=$1',[a.id,'not-an-email']);
  assert.equal((await run()).counts.invalidCanonical,1);
  if(native){
   // Real fresh fixture cluster only: reuse this already validated socket,
   // never accept a DSN or another cluster. Both migrations/constraints are
   // actual source SQL; the original synthetic rows are deliberately reset.
   await db.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261227051400_users_contact_successor_indexes.sql'),'utf8'));
   const marker=['00001_fixture.sql','applied','a'.repeat(64)];
   const scope={databaseName:'contact_missing_pair_test',roleName:'synthetic',schemaMigrationCount:1,
     migrationCatalogSha256:crypto.createHash('sha256').update(JSON.stringify([marker])).digest('hex')};
   async function resetSixteen(){
     await db.exec('TRUNCATE public.user_contact_successor_indexes, public.users');
     const ids=[];
     for(let i=0;i<16;i++){
       const contact=userContactColumns(generateUserId(),{email:'operator-'+i+'@example.test',phone:i<9?'+1555010'+String(1000+i):null},env);
       ids.push(contact.id);
       await insert({...contact,email_encrypted:null,email_blind_index:null,phone_encrypted:null,phone_blind_index:null});
     }
     return ids;
   }
   async function nativeOperator({loseCommit=false,failReadback=false,proveFence=false}={}){
     const ids=await resetSixteen();
     const initial=await censusConfiguredUserContacts(pool,{env,expectedKeyProof,expectedScope:scope,batchSize:5});
     assert.equal(initial.counts.activeRows,16);assert.equal(initial.counts.missingPairs,25);assert.equal(initial.counts.repairableRows,16);
     const nonce=crypto.randomBytes(32).toString('hex');
     const intent={operationNonce:nonce,sourceBase:'696759f976d8e221e59554764e31942e4c6389b8',
       ownerApprovalDigest:'1'.repeat(64),configDigest:'2'.repeat(64),backupDigest:'3'.repeat(64),fleetFenceDigest:'4'.repeat(64),
       expectedScope:scope,expectedKeyProof,approvedCounts:initial.counts,syntheticOnly:true};
     const journalRoot=fs.realpathSync(nativeSocket);
     const journalDir=path.join(journalRoot,nonce);
     let durableJournal;
     const stamps=[],pids=[],closing=[];
     const contender=proveFence?await connectNative():null;
     let sessions=0,contenderDenied=false,commitActuallyAcknowledged=false;
     const operatorPool={connect:async()=>{
       const session=++sessions;
       if(session===2&&failReadback)throw Error('synthetic readback connection lost');
       const c=await connectNative();
       const pid=(await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;pids.push(pid);
       return {release(){closing.push(c.end());},query:async(sql,params)=>{
         const result=await c.query(sql,params);
         if(session===1&&sql==='COMMIT'){
           commitActuallyAcknowledged=true;
           if(loseCommit)throw Error('synthetic lost acknowledgement after real native COMMIT');
         }
         return result;
       }};
     }};
     async function journal(metadata){
       if(!durableJournal){
         assert.equal(metadata.state,'intent-recorded');
         durableJournal=createContactRepairDurableJournal({root:journalRoot,operationNonce:nonce,intentDigest:metadata.intentDigest});
       }
       assert.equal(await durableJournal.stamp(metadata),true);stamps.push(metadata.state);
       if(contender&&metadata.state==='commit-pending'){
         await contender.query("SET lock_timeout='250ms'");
         await assert.rejects(contender.query('UPDATE public.users SET phone_number=$2 WHERE id=$1',[ids[0],'synthetic-contender']),
           error=>error.code==='55P03');
         contenderDenied=true;
       }
       return true;
     }
     try{
       const op=testOnly.operatorFixture(operatorPool,{env,expectedScope:scope,intent,journal,batchSize:5});
       if(loseCommit||failReadback){
         await assert.rejects(op,{code:'contact_missing_pair_operator_commit_or_readback_uncertain'});
         assert.equal(stamps.at(-1),'reconciliation-required-no-retry');
       }else{
         const result=await op;
         assert.equal(result.updatedRows,16);assert.equal(result.counts.verifiedRows,16);
         assert.equal(result.counts.missingPairs,0);assert.equal(result.independentReadbackVerified,true);
         assert.equal(result.productionAuthorized,false);
         assert.deepEqual(stamps,['intent-recorded','commit-pending','commit-acknowledged','readback-verified']);
         assert.equal(sessions,2);assert.equal(new Set(pids).size,2);assert(contenderDenied);
       }
       assert(commitActuallyAcknowledged);
       // Independent control session observes actual committed state even
       // when ACK or second-session readback was deliberately lost.
       const final=await censusConfiguredUserContacts(pool,{env,expectedKeyProof,expectedScope:scope,batchSize:5});
       assert.equal(final.counts.verifiedRows,16);assert.equal(final.counts.missingPairs,0);
       const {rows:counts}=await query("SELECT count(*) FILTER (WHERE email_encrypted IS NOT NULL AND email_blind_index IS NOT NULL)::int AS emails,count(*) FILTER (WHERE phone_encrypted IS NOT NULL AND phone_blind_index IS NOT NULL)::int AS phones,count(*) FILTER (WHERE phone_number='last-verified-unrelated')::int AS unchanged FROM public.users");
       assert.deepEqual(counts[0],{emails:16,phones:9,unchanged:16});
       assert.equal((await query('SELECT count(*)::int AS n FROM public.user_contact_successor_indexes')).rows[0].n,0);
       const rawRecords=fs.readdirSync(journalDir).sort().map(name=>fs.readFileSync(path.join(journalDir,name),'utf8'));
       const records=rawRecords.map(JSON.parse);
       assert.deepEqual(records.map(x=>x.state),stamps);
       assert(records.every(x=>x.syntheticOnly===true&&x.productionAuthorized===false&&!Object.hasOwn(x,'expectedKeyProof')));
       assert(rawRecords.every(raw=>!raw.includes('example.test')));
       assert.throws(()=>createContactRepairDurableJournal({root:journalRoot,operationNonce:nonce,intentDigest:records[0].intentDigest}));
     }finally{if(durableJournal)durableJournal.close();if(contender)await contender.end();await Promise.all(closing);}
   }
   await nativeOperator({proveFence:true});
   await nativeOperator({loseCommit:true});
   await nativeOperator({failReadback:true});
   console.log('PASS native scoped operator: exact sixteen/twenty-five, distinct backend readback, real NOWAIT writer fence and native committed ACK/readback uncertainty; synthetic only');
  }
  // Dedicated root accepted independently, without switching active config or
  // pretending a changed dedicated root proves fallback continuity.
  assert.equal(testOnly.keyProof({...env,OXSTEED_BLIND_INDEX_KEY:oldRoot}).blindIndexKeySource,'dedicated');
  console.log('PASS isolated user contact missing-pair repair: exact SQL CAS, coverage, preservation and blockers'+(native?', separate-session native race':''));
 }finally{await db.close();}
})().catch(()=>{console.error('Isolated missing-pair rehearsal refused');process.exitCode=1});
