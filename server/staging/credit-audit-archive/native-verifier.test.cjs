'use strict';
const test=require('node:test'),a=require('node:assert/strict'),crypto=require('node:crypto'),cp=require('node:child_process'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const prior=process.env.NODE_ENV;process.env.NODE_ENV='test';const s=require('./contract.cjs').testOnly;if(prior===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=prior;
const {generateExplicitKeyring}=require('../../utils/encryptionKeyring');
const read=p=>fs.readFileSync(path.join(__dirname,'../../',p),'utf8');
const literal=v=>v===null?'NULL':"'"+v.replace(/'/g,"''")+"'";
test('native PG16 recomputes original hash from recovered canonical fields, old head/count unchanged',()=>{
 const bin=process.env.CREDIT_AUDIT_ARCHIVE_NATIVE_PG_BIN;a(bin&&path.isAbsolute(bin),'explicit PostgreSQL16 bin directory required');
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ox-audit-archive-'))),data=path.join(root,'d'),socket=path.join(root,'s'),port=crypto.randomInt(54000,59000);
 fs.mkdirSync(socket,{mode:0o700});const env={PATH:'/usr/bin:/bin',LC_ALL:'C',LANG:'C',HOME:root};
 const run=(name,args,input)=>cp.execFileSync(path.join(bin,name),args,{env,input,encoding:'utf8',timeout:60000,stdio:['pipe','pipe','pipe']});
 const q=sql=>run('psql',['-X','-qAt','-h',socket,'-p',String(port),'-U','fixture_admin','-d','postgres','-v','ON_ERROR_STOP=1','-f','-'],sql+';\n').trim();
 a.match(run('postgres',['--version']),/PostgreSQL\) 16\./);
 let started=false;
 try{
  run('initdb',['-D',data,'-U','fixture_admin','-A','trust','--no-locale']);
  run('pg_ctl',['-D',data,'-l',path.join(root,'log'),'-o',`-h '' -k ${socket} -p ${port} -c shared_buffers=16MB -c unix_socket_permissions=0700`,'-w','start']);started=true;
  a.equal(q("SELECT inet_server_addr() IS NULL"),'t');
  const ddl=read('migrations/421_oxsteed_credit_foundation.sql').match(/CREATE TABLE IF NOT EXISTS oxsteed_credit_audit_events[\s\S]*?;/)[0];
  const rules=read('migrations/624_ws5_audit_evidence_guards.sql').match(/DROP RULE IF EXISTS oxsteed_credit_audit_no_(?:update|delete) ON oxsteed_credit_audit_events;/g);
  a.equal(rules.length,2);
  q('CREATE TABLE users(id uuid PRIMARY KEY); CREATE TABLE oxsteed_credit_partners(id bigint PRIMARY KEY);'+ddl+'BEGIN;'+read('migrations/467_oxsteed_credit_audit_hash_chain.sql')+'COMMIT;'+rules.join('\n'));
  const verify=read('jobs/oxsteedCreditIntegrity.js').match(/`(SELECT COUNT\(\*\)::int AS invalid_count[\s\S]*?chain\.event_hash IS DISTINCT FROM chain\.expected_event_hash)`/)[1];
  const addon=read('services/creditCompliance/auditAnchorService.js');a.match(addon,/SELECT id, event_hash FROM oxsteed_credit_audit_events WHERE id = \$1/);a.match(addon,/COUNT\(\*\)::bigint AS n FROM oxsteed_credit_audit_events WHERE id <= \$1/);
  q("INSERT INTO oxsteed_credit_audit_events(action_type,resource_type,resource_id,before_state,after_state,metadata) VALUES ('credit.fixture.old','fixture','1',NULL,'{\"amountMinor\":9007199254740993,\"fine\":1.0000000000000000001,\"note\":\"雪\"}'::jsonb,'{\"k\":null}'::jsonb)");
  q("INSERT INTO oxsteed_credit_audit_events(action_type,resource_type,resource_id,before_state,after_state,metadata) VALUES ('credit.fixture.next','fixture','2','null'::jsonb,NULL,'{}'::jsonb)");
  a.equal(q(verify),'0');
  const snapshot=()=>JSON.parse(q("SELECT json_agg(json_build_object('id',id::text,'event_hash',event_hash,'previous_event_hash',previous_event_hash,'before_state',before_state::text,'after_state',after_state::text,'metadata',metadata::text) ORDER BY id) FROM oxsteed_credit_audit_events"));
  const old=snapshot(),head=old[1].event_hash,count=q('SELECT COUNT(*)::bigint AS n FROM oxsteed_credit_audit_events WHERE id <= 2');
  a.equal(old[0].before_state,null);a.equal(old[1].before_state,'null');a.equal(count,'2');a.equal(old[1].previous_event_hash,old[0].event_hash);
  const ke={OXSTEED_KEK:crypto.randomBytes(32).toString('hex')};ke.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:ke.OXSTEED_KEK}));const keys=s.keys(ke);
  for(const row of old){
   const archived=Object.fromEntries(s.FIELDS.map(f=>[f,s.seal(row,f,row[f],keys)]));
   a(!JSON.stringify(archived).includes('9007199254740993')); // no raw numeric field value
   const restored=Object.fromEntries(s.FIELDS.map(f=>[f,s.open(row,f,archived[f],keys)]));
   const values=s.FIELDS.map(f=>literal(restored[f])+'::jsonb');
   // Construct an ephemeral typed composite, preserving actual SQL NULL vs
   // JSON null and PostgreSQL's arbitrary-precision numbers. No UPDATE.
   const hash=q(`SELECT compute_oxsteed_credit_audit_event_hash(a.previous_event_hash,
      ROW(a.id,a.action_type,a.actor_user_id,a.customer_id,a.partner_id,a.resource_type,a.resource_id,a.reason,a.correlation_id,a.request_ip,
      ${values.join(',')},a.created_at,a.previous_event_hash,a.event_hash)::oxsteed_credit_audit_events)
      FROM oxsteed_credit_audit_events a WHERE a.id=${row.id}`);
   a.equal(hash,row.event_hash);
   a.equal(q(`SELECT ((a.before_state IS NOT DISTINCT FROM ${values[0]}) AND (a.after_state IS NOT DISTINCT FROM ${values[1]}) AND (a.metadata IS NOT DISTINCT FROM ${values[2]})) FROM oxsteed_credit_audit_events a WHERE a.id=${row.id}`),'t');
   a.throws(()=>s.open({...row,id:row.id==='1'?'2':'1'},'before_state',archived.before_state,keys),/unavailable/);
   a.throws(()=>s.open(row,'after_state',archived.before_state,keys),/unavailable/);
  }
  for(const stmt of ["UPDATE oxsteed_credit_audit_events SET after_state=NULL WHERE id=1","DELETE FROM oxsteed_credit_audit_events WHERE id=1"]){a.throws(()=>q(stmt));}
  a.deepEqual(snapshot(),old);a.equal(q(verify),'0');
  // Prospective unrelated append does not mutate historical head/count.
  // It is not an authorization for prospective encryption or a new format.
  q("INSERT INTO oxsteed_credit_audit_events(action_type,resource_type,resource_id) VALUES ('credit.fixture.later','fixture','3')");
  a.equal(q('SELECT event_hash FROM oxsteed_credit_audit_events WHERE id=2'),head);a.equal(q('SELECT COUNT(*)::bigint AS n FROM oxsteed_credit_audit_events WHERE id <= 2'),count);
  a.deepEqual(snapshot().slice(0,2),old);a.equal(q(verify),'0');
 }finally{
  if(started)run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
  fs.rmSync(root,{recursive:true,force:true});
 }
});
