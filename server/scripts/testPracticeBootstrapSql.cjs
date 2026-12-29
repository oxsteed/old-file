'use strict';
// Actual PostgreSQL-format regression using in-memory PGlite only. This
// demonstrates parameter typing/quoting; native PG16 acceptance is separate.
const assert=require('node:assert/strict');
const { test }=require('node:test');
test('bootstrap SQL binds typed role/password and grants CONNECT without privileges or injection', {skip:!process.env.PRACTICE_PGLITE_MODULE}, async()=>{
  const { PGlite }=require(process.env.PRACTICE_PGLITE_MODULE);
  const { createRoleSql, quoteRole, grantConnectSql }=require('../../scripts/bootstrap-practice-db-role');
  const db=new PGlite();
  const role='practice_fixture_app';
  const password="synthetic'password-only-with-quote";
  try {
    // The old untyped variadic call reproduces hosted SQLSTATE 42P18.
    await assert.rejects(db.query("SELECT format('CREATE ROLE %I WITH PASSWORD %L',$1,$2)",[role,password]),{code:'42P18'});
    await assert.rejects(db.query("SELECT format('GRANT CONNECT ON DATABASE %I TO %I',current_database(),$1)",[role]),{code:'42P18'});
    const create=await createRoleSql(db,role,password);
    assert.ok(create.includes("PASSWORD 'synthetic''password-only-with-quote'"));
    await db.exec(create);
    const clause=await quoteRole(db,role,"another'test-only-password");
    await db.exec('ALTER ROLE '+clause);
    await db.exec('REVOKE CONNECT ON DATABASE postgres FROM PUBLIC');
    await db.exec(await grantConnectSql(db,role));
    const { rows:[r] }=await db.query(`SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole,
      rolreplication, rolbypassrls, rolinherit,
      has_database_privilege(rolname,current_database(),'CONNECT') AS connects
      FROM pg_roles WHERE rolname=$1`,[role]);
    assert.deepEqual(r,{rolcanlogin:true,rolsuper:false,rolcreatedb:false,rolcreaterole:false,
      rolreplication:false,rolbypassrls:false,rolinherit:false,connects:true});
  } finally { await db.close(); }
});
