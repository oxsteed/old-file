'use strict';
const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {Pool}=require('pg');
const {randomUUID}=require('node:crypto');
assert.equal(process.env.NODE_ENV,'test');
const socket=process.env.WMS_AUDIT_FENCE_SOCKET;
assert.match(socket||'',/^\/tmp\/oxsteed-wms-audit\.[A-Za-z0-9]+$/);
const pool=new Pool({host:socket,port:5432,user:'synthetic',database:'postgres',max:2});
after(()=>pool.end());
const routine=(file,name)=>{
 const text=readFileSync('migrations/'+file,'utf8');
 const marker='CREATE OR REPLACE FUNCTION '+name+'(';
 const start=text.indexOf(marker);
 assert.ok(start>=0);
 const end=text.indexOf('$$;',text.indexOf('AS $$',start)+5);
 assert.ok(end>start);
 return text.slice(start,end+3);
};

test('untrusted role cannot attach legacy privileged audit triggers after narrow fence; legitimate audit history remains intact',async()=>{
 const db=await pool.connect();
 try{
  await db.query(`CREATE EXTENSION pgcrypto;
    CREATE ROLE wms_untrusted NOLOGIN;
    CREATE ROLE audit_writer NOLOGIN;
    CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE support_conversations(id uuid PRIMARY KEY,status varchar(40) NOT NULL);
    CREATE TABLE admin_audit_log(id uuid PRIMARY KEY,admin_id uuid,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      entry_hash varchar(64),previous_hash varchar(64),action text);
    CREATE TABLE oxsteed_credit_audit_events(id uuid PRIMARY KEY,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      action_type text,actor_user_id uuid,customer_id uuid,partner_id uuid,resource_type text,resource_id text,reason text,
      correlation_id uuid,request_ip inet,before_state jsonb,after_state jsonb,metadata jsonb,
      previous_event_hash varchar(64),event_hash varchar(64));`);
  await db.query(readFileSync('migrations/405_support_conversation_lifecycle_history.sql','utf8'));
  await db.query(routine('854_admin_audit_hash_chain_exclude_admin_id.sql','set_admin_audit_hash_chain'));
  await db.query(routine('854_admin_audit_hash_chain_exclude_admin_id.sql','verify_admin_audit_hash_chain'));
  await db.query(routine('467_oxsteed_credit_audit_hash_chain.sql','compute_oxsteed_credit_audit_event_hash'));
  await db.query(routine('467_oxsteed_credit_audit_hash_chain.sql','set_oxsteed_credit_audit_event_hash'));
  await db.query(`CREATE TRIGGER trg_admin_audit_hash_chain BEFORE INSERT ON admin_audit_log FOR EACH ROW EXECUTE FUNCTION set_admin_audit_hash_chain();
    CREATE TRIGGER oxsteed_credit_audit_hash_chain_guard BEFORE INSERT ON oxsteed_credit_audit_events FOR EACH ROW EXECUTE FUNCTION set_oxsteed_credit_audit_event_hash();
    GRANT INSERT,UPDATE ON support_conversations TO audit_writer;
    GRANT SELECT(id,status) ON support_conversations TO audit_writer;
    GRANT INSERT ON admin_audit_log,oxsteed_credit_audit_events TO audit_writer;`);
  const conversation=randomUUID();
  await db.query("INSERT INTO support_conversations VALUES($1,'open')",[conversation]);
  await db.query('SET ROLE wms_untrusted');
  assert.equal((await db.query("SELECT has_table_privilege(current_user,'public.support_conversation_lifecycle_events','INSERT') allowed")).rows[0].allowed,false);
  // Exact legacy binding proves a restricted login could append synthetic
  // lifecycle evidence without access to the real table.
  await db.query(`CREATE TEMP TABLE fake_support(id uuid,status varchar(40));
    CREATE TRIGGER forged AFTER INSERT ON fake_support FOR EACH ROW EXECUTE FUNCTION public.record_support_conversation_lifecycle_event();`);
  await db.query("INSERT INTO fake_support VALUES($1,'closed')",[conversation]);
  await db.query('DROP TABLE fake_support; RESET ROLE');
  assert.equal((await db.query("SELECT count(*)::int AS n FROM support_conversation_lifecycle_events WHERE conversation_id=$1 AND status_to='closed'",[conversation])).rows[0].n,1);
  // Apply the additive patch as the schema owner; do not reset history.
  await db.query(readFileSync('migrations/20261229042100_wms_runtime_audit_trigger_fence.sql','utf8'));
  await db.query("SET ROLE wms_untrusted; CREATE TEMP TABLE probe(id uuid,status text);");
  for(const name of ['record_support_conversation_lifecycle_event','set_admin_audit_hash_chain','set_oxsteed_credit_audit_event_hash']){
   assert.equal((await db.query("SELECT has_function_privilege(current_user,$1,'EXECUTE') allowed",['public.'+name+'()'])).rows[0].allowed,false);
   await assert.rejects(db.query('CREATE TRIGGER forged BEFORE INSERT ON probe FOR EACH ROW EXECUTE FUNCTION public.'+name+'()'),{code:'42501'});
  }
  await assert.rejects(db.query('SELECT * FROM public.verify_admin_audit_hash_chain()'),{code:'42501'});
  await db.query('DROP TABLE probe; RESET ROLE');
  const before=(await db.query("SELECT count(*)::int AS n FROM support_conversation_lifecycle_events")).rows[0].n;
  await db.query('SET ROLE audit_writer');
  await db.query("UPDATE support_conversations SET status='resolved' WHERE id=$1",[conversation]);
  for(let i=0;i<2;i++){
    await db.query("INSERT INTO admin_audit_log(id,action) VALUES($1,'synthetic')",[randomUUID()]);
    await db.query("INSERT INTO oxsteed_credit_audit_events(id,action_type) VALUES($1,'synthetic')",[randomUUID()]);
  }
  await db.query('RESET ROLE');
  assert.equal((await db.query('SELECT count(*)::int AS n FROM support_conversation_lifecycle_events')).rows[0].n,before+1);
  for(const [table,prev,hash] of [['admin_audit_log','previous_hash','entry_hash'],['oxsteed_credit_audit_events','previous_event_hash','event_hash']]){
    const rows=(await db.query('SELECT '+prev+' AS prev,'+hash+' AS hash FROM '+table+' ORDER BY created_at,id')).rows;
    assert.equal(rows.length,2);assert.equal(rows[0].prev,null);assert.equal(rows[1].prev,rows[0].hash);
    assert.ok(rows.every(x=>/^[a-f0-9]{64}$/.test(x.hash)));
  }
  assert.equal((await db.query('SELECT valid FROM public.verify_admin_audit_hash_chain()')).rows[0].valid,true);
  const settings=(await db.query("SELECT proconfig FROM pg_proc WHERE oid IN ('public.record_support_conversation_lifecycle_event()'::regprocedure,'public.set_admin_audit_hash_chain()'::regprocedure,'public.set_oxsteed_credit_audit_event_hash()'::regprocedure,'public.verify_admin_audit_hash_chain()'::regprocedure)")).rows;
  assert.equal(settings.length,4);
  assert.ok(settings.every(x=>x.proconfig.includes('search_path=pg_catalog, public, pg_temp')));
 }finally{db.release(true);}
});
