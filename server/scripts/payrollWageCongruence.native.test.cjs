'use strict';
// Source-only native socket fixture. No real wages/accounts/provider/DB DSN.
const test=require('node:test'),a=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),os=require('node:os'),crypto=require('node:crypto'),vm=require('node:vm');
const bin=process.env.PAYROLL_WAGE_CONGRUENCE_NATIVE_PG_BIN;
const fields=require('../security/payrollWageFields');
const {generateExplicitKeyring,wrapDek,deriveBootstrapDek,loadKeyring}=require('../utils/encryptionKeyring');
const source=fs.readFileSync(path.join(__dirname,'../controllers/restaurantPayrollController.js'),'utf8');
const approveSource=source.slice(source.indexOf('async function approvePayRunTx('),source.indexOf('exports.approvePayRun ='));
const env={OXSTEED_KEK:'d1'.repeat(32),OXSTEED_DEK_KEYRING:JSON.stringify(generateExplicitKeyring({newKekHex:'d1'.repeat(32),version:'congruence'}))};
const cipher=(id,wage)=>fields.encryptHourlyWage(id,wage,env);
test('source gates OFF, strict projection never exposes retained rate, all gated money mutations use exact integrity check',async()=>{
 a.deepEqual(require('../security/payrollWageActivation'),{dualWrite:false,strictRead:false});
 let called=0;await fields.assertPayRunWageIntegrity({query(){called++;throw Error('unexpected');}},1);
 a.equal(called,0);
 a(!/\bhourly_wage_cents\b/.test(fields.payRunLineProjection('',{strict:true})));
 const finalize=source.slice(source.indexOf('exports.finalizePayRun ='),source.indexOf('exports.finalizePayRun =')+4500);
 a.match(finalize,/await assertPayRunWageIntegrity\(client,payRunId\);\s+const lines=hydratePayRunLines/);
 a.equal((source.match(/await assertPayRunWageIntegrity\(client,payRunId\);/g)||[]).length,4);
});

test('dedicated key material, not a renamed bootstrap or reused key; strict empty proof and write fail before SQL',async()=>{
 const kek=Buffer.from(env.OXSTEED_KEK,'hex'),legacy=Buffer.from('d2'.repeat(32),'hex');
 const active=JSON.parse(env.OXSTEED_DEK_KEYRING);
 const target=active.find(r=>r.purpose==='payroll'),other=loadKeyring(env).activeByPurpose.get('identity').dek;
 const mutated=(material,id=target.keyId,extra={})=>({...env,...extra,OXSTEED_DEK_KEYRING:JSON.stringify(active.map(r=>r.purpose==='payroll'?{...r,keyId:id,wrapped:wrapDek(kek,id,'payroll',material)}:r))});
 let calls=0;const db={query(){calls++;throw Error('unexpected SQL');}};
 const denied=[mutated(kek),mutated(deriveBootstrapDek(kek,'payroll')),mutated(other),mutated(legacy,target.keyId,{ENCRYPTION_KEY:legacy.toString('hex')}),mutated(deriveBootstrapDek(legacy,'payroll'),target.keyId,{ENCRYPTION_KEY:legacy.toString('hex')}),mutated(Buffer.alloc(32,7),'payroll-bootstrap-1'),{...env,ENCRYPTION_KEY:'invalid'},{...env,ENCRYPTION_KEY:env.OXSTEED_KEK}];
 for(const bad of denied){
   a.throws(()=>fields.encryptHourlyWage('9007199254740993',0,bad),{code:'payroll_wage_encryption_unavailable'});
   a.throws(()=>fields.decryptHourlyWage('9007199254740993',cipher('9007199254740993',0),bad),{code:'payroll_wage_encryption_unavailable'});
   await a.rejects(fields.stagePayRunLineWage(db,null,{dualWrite:true,env:bad}),{code:'payroll_wage_encryption_unavailable'});
   await a.rejects(fields.assertPayRunWageIntegrity(db,1,{strict:true,env:bad}),{code:'payroll_wage_encryption_unavailable'});
 }
 a.equal(calls,0);
 // Keep historical readers and all original keys available: retired payroll
 // material has an authenticated row binding and is not silently rewritten.
 const oldKey=loadKeyring(env).activeByPurpose.get('payroll').dek,retired=active.map(r=>r.purpose==='payroll'?{...r,status:'retired'}:r);
 const nextId='payroll-newfixture';retired.push({keyId:nextId,purpose:'payroll',status:'active',wrapped:wrapDek(kek,nextId,'payroll',Buffer.alloc(32,9))});
 const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify(retired)};
 a.equal(fields.decryptHourlyWage('9007199254740993',cipher('9007199254740993',0),rotated),0);
 a.match(fields.encryptHourlyWage('9007199254740993',0,rotated),/^v2\.payroll-newfixture\./);
 a(oldKey.length===32);
});

test('native actual maker-checker core, signed/null parity and valid-AAD drift denied before approval, share lock prevents mid-proof update', {skip:!bin,timeout:120000},async()=>{
 a(path.isAbsolute(bin));const {Pool}=require(process.env.PAYROLL_WAGE_CONGRUENCE_PG_MODULE||'pg');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'wageproof-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const clean={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(program,args)=>cp.execFileSync(path.join(bin,program),args,{env:clean,encoding:'utf8',timeout:60000,stdio:['ignore','pipe','pipe']});
 let started=false,pool,held,waiting,runner;
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c max_connections=10`,'-w','start']);started=true;
  pool=new Pool({host:socket,port,user:'fixture_admin',database:'postgres',max:4});
  await pool.query(`CREATE TABLE restaurant_pay_runs(id bigint PRIMARY KEY,restaurant_id int,status text,finalized_by text,approved_by text,approved_at timestamptz,updated_at timestamptz);
   CREATE TABLE restaurant_pay_run_lines(id bigint PRIMARY KEY,pay_run_id bigint REFERENCES restaurant_pay_runs(id) ON DELETE CASCADE,staff_user_id text,hourly_wage_cents integer,total_pay_cents bigint);
   INSERT INTO restaurant_pay_runs(id,restaurant_id,status,finalized_by) VALUES (1,3,'finalized','maker'),(2,3,'finalized','maker'),(3,3,'finalized','maker'),(4,3,'finalized','maker');`);
  await pool.query(fs.readFileSync(path.join(__dirname,'../migrations/20261227032000_pay_run_line_hourly_wage_encryption.sql'),'utf8'));
  const cases=[['9007199254740993',1,-1,-1],['9007199254740994',1,0,0],['9007199254740995',1,null,null],['9007199254740996',1,-2147483648,-2147483648],['9007199254740997',2,500,501],['9007199254740998',3,null,0],['9007199254740999',4,0,null]];
  for(const [id,payRun,raw,encrypted] of cases)await pool.query("INSERT INTO restaurant_pay_run_lines(id,pay_run_id,staff_user_id,hourly_wage_cents,total_pay_cents,hourly_wage_cents_encrypted) VALUES($1,$2,'staff',$3,1000,$4)",[id,payRun,raw,cipher(id,encrypted)]);
  const before=(await pool.query('SELECT * FROM restaurant_pay_run_lines ORDER BY id')).rows;
  const make=strict=>vm.runInNewContext(approveSource+'\napprovePayRunTx',{
   AppError:require('../utils/appError'),
   assertPayRunWageIntegrity:(client,payRunId)=>fields.assertPayRunWageIntegrity(client,payRunId,{strict,env})
  });
  const next=make(true),old=make(false);
  const tx=async fn=>{const c=await pool.connect();try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}};
  const approve=(fn,payRunId,approverUserId='checker')=>tx(c=>fn(c,{restaurantId:3,payRunId,approverUserId}));
  a.equal((await approve(next,1)).approved_by,'checker');
  for(const id of [2,3,4]){
   await a.rejects(approve(next,id),{code:'payroll_wage_encryption_unavailable'});
   a.equal((await pool.query('SELECT approved_by FROM restaurant_pay_runs WHERE id=$1',[id])).rows[0].approved_by,null);
  }
  // Valid AAD alone still decrypts the wrong number, exactly demonstrating
  // the prior strict integrity hole on a retained canonical snapshot.
  a.equal(fields.decryptHourlyWage(cases[4][0],before[4].hourly_wage_cents_encrypted,env),501);
  // Gate OFF preserves old deployed approval behavior on its own fixture.
  a.equal((await approve(old,2)).approved_by,'checker');
  a.deepEqual((await pool.query('SELECT * FROM restaurant_pay_run_lines ORDER BY id')).rows,before);
  await pool.query('UPDATE restaurant_pay_runs SET approved_by=NULL WHERE id=1');
  await a.rejects(approve(next,1,'maker'),{code:'pay_run_self_approval'});
  await a.rejects(approve(next,1,'staff'),{code:'pay_run_self_wages_approval'});
  // Exact share lock remains held with parent lock across money mutation.
  held=await pool.connect();await held.query('BEGIN');
  await held.query('SELECT id FROM restaurant_pay_runs WHERE id=1 FOR UPDATE');
  await fields.assertPayRunWageIntegrity(held,1,{strict:true,env});
  waiting=await pool.connect();const pid=(await waiting.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  let done=false;const update=waiting.query('UPDATE restaurant_pay_run_lines SET hourly_wage_cents=77 WHERE id=$1',[cases[0][0]]).then(x=>{done=true;return x;});
  let blocked=false;for(let i=0;i<100;i++){const r=(await pool.query("SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0];if(r?.wait_event_type==='Lock'){blocked=true;break;}await new Promise(r=>setTimeout(r,10));}
  a(blocked&&!done);
  await held.query('COMMIT');held.release();held=null;await update;waiting.release();waiting=null;
  await a.rejects(approve(next,1),{code:'payroll_wage_encryption_unavailable'});
  a.equal((await pool.query('SELECT approved_by FROM restaurant_pay_runs WHERE id=1')).rows[0].approved_by,null);
  // A real restricted LOGIN can allocate the exact row-bound wage and use
  // only the expected insert/read columns. No arbitrary salary/tenant table
  // access, no CREATE, no INSERT to a parent run, no ciphertext transplantation.
  await pool.query(`CREATE SEQUENCE public.restaurant_pay_run_lines_id_fixture_seq START 9007199254741100;
    ALTER SEQUENCE public.restaurant_pay_run_lines_id_fixture_seq OWNED BY public.restaurant_pay_run_lines.id;
    ALTER TABLE public.restaurant_pay_run_lines ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pay_run_lines_id_fixture_seq');
    CREATE ROLE fixture_wage_runner LOGIN NOSUPERUSER NOCREATEROLE NOCREATEDB NOINHERIT;
    GRANT USAGE ON SEQUENCE public.restaurant_pay_run_lines_id_fixture_seq TO fixture_wage_runner;
    GRANT INSERT(id,pay_run_id,staff_user_id,hourly_wage_cents,total_pay_cents,hourly_wage_cents_encrypted),
          SELECT(id,hourly_wage_cents_encrypted) ON public.restaurant_pay_run_lines TO fixture_wage_runner;`);
  runner=new Pool({host:socket,port,user:'fixture_wage_runner',database:'postgres',max:1});
  const c=await runner.connect();
  try{
    await c.query('BEGIN');
    const shadow=await fields.stagePayRunLineWage(c,0,{dualWrite:true,env});
    a.equal(shadow.id,'9007199254741100');
    await c.query("INSERT INTO restaurant_pay_run_lines(id,pay_run_id,staff_user_id,hourly_wage_cents,total_pay_cents,hourly_wage_cents_encrypted) VALUES($1,1,'fixture',0,0,$2)",[shadow.id,shadow.ciphertext]);
    const row=(await c.query('SELECT id,hourly_wage_cents_encrypted FROM restaurant_pay_run_lines WHERE id=$1',[shadow.id])).rows[0];
    a.equal(fields.decryptHourlyWage(row.id,row.hourly_wage_cents_encrypted,env),0);
    a.throws(()=>fields.decryptHourlyWage('9007199254741101',row.hourly_wage_cents_encrypted,env),{code:'payroll_wage_encryption_unavailable'});
    await c.query('ROLLBACK');
    a.equal((await pool.query('SELECT count(*)::int n FROM restaurant_pay_run_lines WHERE id=$1',[shadow.id])).rows[0].n,0);
  }finally{await c.query('ROLLBACK').catch(()=>{});c.release();}
  await a.rejects(runner.query('SELECT hourly_wage_cents FROM restaurant_pay_run_lines'),{code:'42501'});
  await a.rejects(runner.query('UPDATE restaurant_pay_runs SET approved_by=NULL'),{code:'42501'});
  await a.rejects(runner.query('CREATE TABLE public.fixture_forbidden(i int)'),{code:'42501'});

 }finally{if(held){await held.query('ROLLBACK').catch(()=>{});held.release();}if(waiting)waiting.release();if(runner)await runner.end();if(pool)await pool.end();if(started)try{run('pg_ctl',['-D',data,'-m','immediate','-w','stop']);}catch{}fs.rmSync(root,{recursive:true,force:true});}
});
