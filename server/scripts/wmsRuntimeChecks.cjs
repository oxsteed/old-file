'use strict';
// Disposable native fixture only. Do not run against an application DB.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const {createWarehouseRuntime}=require('../services/warehouseRuntime');
const operator=require('../services/warehouseCustodyService');
const portal=require('../services/warehouseClient');

module.exports=async function check({pool,fixture}){
  const socket=process.env.WMS_TEST_SOCKET;
  assert.ok(process.env.NODE_ENV==='test' && /^\/tmp\/oxsteed-wms\.[a-zA-Z0-9]+$/.test(socket));
  const q=(sql,args)=>pool.query(sql,args);
  const roleSql=require('node:fs').readFileSync(require('node:path').join(__dirname,'../staging/wms/runtime-roles.sql'),'utf8');
  await q(roleSql);
  // LOGIN exists only within this isolated socket cluster; the reviewed
  // provisioning candidate itself has no login or password assignment.
  await q('ALTER ROLE oxsteed_wms_operator LOGIN; ALTER ROLE oxsteed_wms_client LOGIN');
  // No TCP connection is possible here: this injected Pool binds exclusively
  // to the owned disposable socket. The production config still undergoes the
  // role, endpoint, and actual connected-session readiness checks.
  class SocketPool extends Pool {
    constructor(config){
      const role=new URL(config.connectionString).username;
      assert.ok(['oxsteed_wms_operator','oxsteed_wms_client'].includes(role));
      const {connectionString,...settings}=config;
      super({...settings,host:socket,port:5432,user:role,database:'postgres',ssl:false});
    }
  }
  const env={NODE_ENV:'test',WMS_RUNTIME_ENABLED:'true',
    DATABASE_URL:'postgresql://synthetic@localhost/postgres?sslmode=disable',
    WMS_OPERATOR_DATABASE_URL:'postgresql://oxsteed_wms_operator@localhost/postgres?sslmode=disable',
    WMS_CLIENT_DATABASE_URL:'postgresql://oxsteed_wms_client@localhost/postgres?sslmode=disable'};
  const staff=createWarehouseRuntime('operator',env,SocketPool);
  const merchant=createWarehouseRuntime('client',env,SocketPool);
  const actor={userId:fixture.operator,country:'HT'},owner={userId:fixture.owner,country:'HT'};
  try{
    assert.ok((await operator.list(staff.pool,actor)).some(s=>s.id===fixture.site));
    assert.equal((await operator.list(staff.pool,owner)).length,0);
    assert.ok((await portal.list(merchant.pool,owner)).some(s=>s.id===fixture.site));
    assert.equal((await portal.list(merchant.pool,actor)).length,0);
    const state=await operator.configurationSnapshot(staff.pool,actor,fixture.site);
    assert.ok(state.scope);
    assert.ok((await portal.search(merchant.pool,owner,fixture.site,{section:'inventory',after:null})).records.length);
    await operator.post(staff.pool,actor,fixture.site,{kind:'zone',requestId:randomUUID(),code:'LOGIN-PROOF'});
    assert.equal((await q("SELECT count(*)::int AS n FROM wms_zones WHERE code='LOGIN-PROOF'")).rows[0].n,1);
    await assert.rejects(merchant.pool.query('INSERT INTO wms_movements DEFAULT VALUES'),{code:'42501'});
    await assert.rejects(staff.pool.query('UPDATE wms_assignments SET can_review=true WHERE false'),{code:'42501'});
    // Accidental privilege drift fails the whole readiness check, before
    // any role query or mutation is sent.
    await q('GRANT UPDATE(country) ON users TO oxsteed_wms_operator');
    await assert.rejects(operator.list(staff.pool,actor),{code:'wms_pending'});
    await q('REVOKE UPDATE(country) ON users FROM oxsteed_wms_operator');
    assert.ok((await operator.list(staff.pool,actor)).length);
    await q('GRANT INSERT ON wms_movements TO oxsteed_wms_client');
    await assert.rejects(portal.list(merchant.pool,owner),{code:'wms_pending'});
    await q('REVOKE INSERT ON wms_movements FROM oxsteed_wms_client');
    assert.ok((await portal.list(merchant.pool,owner)).length);
    await q('GRANT SELECT(totp_enabled) ON users TO oxsteed_wms_operator');
    await assert.rejects(operator.list(staff.pool,actor),{code:'wms_pending'});
    await q('REVOKE SELECT(totp_enabled) ON users FROM oxsteed_wms_operator');
    await q('GRANT INSERT ON wms_rate_drafts TO oxsteed_wms_operator');
    await assert.rejects(operator.list(staff.pool,actor),{code:'wms_pending'});
    await q('REVOKE INSERT ON wms_rate_drafts FROM oxsteed_wms_operator');
    await q('GRANT SELECT ON wms_operations TO oxsteed_wms_client');
    await assert.rejects(portal.list(merchant.pool,owner),{code:'wms_pending'});
    await q('REVOKE SELECT ON wms_operations FROM oxsteed_wms_client');
    await q('GRANT EXECUTE ON FUNCTION wms_lock_scope(uuid,text,uuid) TO oxsteed_wms_client');
    await assert.rejects(portal.list(merchant.pool,owner),{code:'wms_pending'});
    await q('REVOKE EXECUTE ON FUNCTION wms_lock_scope(uuid,text,uuid) FROM oxsteed_wms_client');
    assert.ok((await portal.list(merchant.pool,owner)).length);
    // Unrelated private application tables and legacy definer routines must
    // be outside both warehouse principals, not merely outside WMS tables.
    await q('CREATE TABLE unrelated_private_fixture(secret text)');
    await q('GRANT SELECT(secret) ON unrelated_private_fixture TO oxsteed_wms_client');
    await assert.rejects(portal.list(merchant.pool,owner),{code:'wms_pending'});
    await q('REVOKE SELECT(secret) ON unrelated_private_fixture FROM oxsteed_wms_client');
    await q('GRANT TRIGGER ON unrelated_private_fixture TO oxsteed_wms_operator');
    await assert.rejects(operator.list(staff.pool,actor),{code:'wms_pending'});
    await q('REVOKE TRIGGER ON unrelated_private_fixture FROM oxsteed_wms_operator');
    await q("CREATE FUNCTION unrelated_definer_fixture() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$ BEGIN RETURN NEW; END $$");
    await assert.rejects(portal.list(merchant.pool,owner),{code:'wms_pending'});
    await assert.rejects(operator.list(staff.pool,actor),{code:'wms_pending'});
    await q('REVOKE ALL ON FUNCTION unrelated_definer_fixture() FROM PUBLIC');
    assert.ok((await portal.list(merchant.pool,owner)).length);
    await q('CREATE SEQUENCE unrelated_sequence_fixture; GRANT USAGE ON SEQUENCE unrelated_sequence_fixture TO oxsteed_wms_operator');
    await assert.rejects(operator.list(staff.pool,actor),{code:'wms_pending'});
    await q('REVOKE USAGE ON SEQUENCE unrelated_sequence_fixture FROM oxsteed_wms_operator');
    assert.ok((await operator.list(staff.pool,actor)).length);
    env.WMS_RUNTIME_ENABLED='false';
    await assert.rejects(operator.list(staff.pool,actor),{code:'wms_pending'});
  }finally{
    await Promise.all([staff.close(),merchant.close()]);
  }
};
