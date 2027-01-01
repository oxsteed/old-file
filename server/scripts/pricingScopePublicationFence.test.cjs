'use strict';
// Native, disposable PostgreSQL test. Never reads DATABASE_URL or existing DBs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { Pool } = require('pg');
const { randomUUID, createHash } = require('node:crypto');
const { verify } = require('./verify-pricing-scope-publication-fence.cjs');

test('publication fence preserves history, blocks pre-fence SQL, permits global approval', async () => {
  const root = fs.mkdtempSync('/tmp/ox-pricing-fence.');
  const data = path.join(root, 'db');
  const run = (command, args) => execFileSync(command, args, { stdio: 'pipe', env: { PATH: process.env.PATH, LANG: 'C' } });
  let pool;
  let started = false;
  const port = 5423;
  try {
    run('initdb', ['-D', data, '-U', 'synthetic', '-A', 'trust', '--no-locale']);
    run('pg_ctl', ['-D', data, '-l', path.join(root, 'pg.log'), '-o', `-k ${root} -p ${port} -c listen_addresses='' -c max_connections=12 -c shared_buffers=16MB`, '-w', 'start']);
    started = true;
    pool = new Pool({ host: root, port, user: 'synthetic', database: 'postgres', max: 4 });
    const sql = name => fs.readFileSync(path.join(__dirname, '..', 'migrations', name), 'utf8');
    // Exercise the full-chain read-only verifier itself on a separate small,
    // synthetic pricing schema; the actual full chain runs in protected CI.
    await pool.query('CREATE DATABASE pricing_clean_replay');
    const fresh = new Pool({ host: root, port, user: 'synthetic', database: 'pricing_clean_replay', max: 1 });
    try {
      await fresh.query('CREATE TABLE users(id uuid PRIMARY KEY)');
      await fresh.query(sql('20261218093031_pricing_registry.sql'));
      await fresh.query(sql('20261222182116_pricing_truth_corrections.sql'));
      const fence = '20261229124900_pricing_scope_publication_fence.sql';
      await fresh.query(sql(fence));
      await fresh.query(sql(fence));
      await fresh.query('CREATE TABLE _migrations(filename varchar(255),status varchar(20),checksum char(64))');
      await fresh.query("INSERT INTO _migrations VALUES($1,'applied',$2)",
        [fence,createHash('sha256').update(sql(fence)).digest('hex')]);
      await verify(fresh);
    } finally {
      await fresh.end();
    }
    await pool.query('CREATE TABLE users(id uuid PRIMARY KEY)');
    await pool.query(sql('20261218093031_pricing_registry.sql'));
    await pool.query(sql('20261222182116_pricing_truth_corrections.sql'));
    const actor = randomUUID(), reviewer = randomUUID();
    await pool.query('INSERT INTO users VALUES($1),($2)', [actor, reviewer]);
    const insert = async ({ status='draft', country='HT', currency='HTG', version, rate=500 }) => (await pool.query(
      `INSERT INTO pricing_rules(channel,persona,tax_category,stripe_tax_code,fee_type,rate_bps,payer,country,currency,version,status,effective_from,created_by)
       VALUES('qr','businesses','service','txcd_20030000','commission',$1,'seller',$2,$3,$4,$5,$7,$6) RETURNING id`,
      [rate,country,currency,version,status,actor,status==='draft'?'2030-01-01':'2020-01-01'])).rows[0].id;
    const historic = await insert({status:'active',version:1});
    const oldDraft = await insert({version:2});
    const secondDraft = await insert({version:3});
    const partial = await insert({country:null,currency:'HTG',version:4});
    const blank = await insert({country:'',currency:null,version:5});
    // The existing pricing_quotes immutable UPDATE rule makes FK SET NULL
    // deletion refuse even if no quote exists. Record the pre-fence behavior;
    // do not change it just to demonstrate a permissive trigger path.
    const oldScopedDraft=await insert({version:10});
    const oldGlobalDraft=await insert({country:null,currency:null,version:10});
    for(const id of [oldScopedDraft,oldGlobalDraft])
      await assert.rejects(pool.query('DELETE FROM pricing_rules WHERE id=$1',[id]),{code:'XX000'});
    const before = (await pool.query('SELECT * FROM pricing_rules ORDER BY id')).rows;
    await pool.query(sql('20261229124900_pricing_scope_publication_fence.sql'));
    await pool.query(sql('20261229124900_pricing_scope_publication_fence.sql')); // direct DDL replay
    assert.deepEqual((await pool.query('SELECT * FROM pricing_rules ORDER BY id')).rows,before);
    await pool.query(`CREATE ROLE pricing_app_fixture NOLOGIN;
      GRANT SELECT,INSERT,UPDATE,DELETE ON pricing_rules TO pricing_app_fixture;
      GRANT SELECT,INSERT,UPDATE ON pricing_rule_audit TO pricing_app_fixture;
      GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO pricing_app_fixture`);
    const denied = {code:'23514',constraint:'pricing_scope_charge_parity_pending'};
    // Exact pre-fence approveDraft transaction SQL; both old processes race.
    // Any attempted superseding of historic pricing is rolled back atomically.
    async function oldApproval(id) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query('SET LOCAL ROLE pricing_app_fixture');
        const {rows:[d]} = await c.query('SELECT * FROM pricing_rules WHERE id = $1 FOR UPDATE',[id]);
        await c.query(`UPDATE pricing_rules SET status = 'superseded', effective_to = $2, updated_at = now()
          WHERE channel = $1 AND status IN ('active','superseded') AND id <> $3
          AND COALESCE(country,'') = COALESCE($4,'') AND COALESCE(currency,'') = COALESCE($5,'')
          AND (effective_to IS NULL OR effective_to > $2)`,
          [d.channel,d.effective_from,d.id,d.country,d.currency]);
        await c.query("UPDATE pricing_rules SET status = 'active', approved_by = $2, updated_at = now() WHERE id = $1 RETURNING *",[id,reviewer]);
        await c.query("INSERT INTO pricing_rule_audit(rule_id,action,actor_id) VALUES($1,'approved',$2)",[id,reviewer]);
        await c.query('COMMIT');
      } catch(e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    }
    await Promise.all([assert.rejects(oldApproval(oldDraft),denied),assert.rejects(oldApproval(secondDraft),denied)]);
    assert.deepEqual((await pool.query('SELECT * FROM pricing_rules ORDER BY id')).rows,before);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM pricing_rule_audit')).rows[0].n,0);
    for (const id of [oldDraft,partial,blank]) {
      await assert.rejects(pool.query("UPDATE pricing_rules SET status='active' WHERE id=$1",[id]),denied);
      await assert.rejects(pool.query("UPDATE pricing_rules SET status='superseded' WHERE id=$1",[id]),denied);
      await assert.rejects(pool.query("UPDATE pricing_rules SET country=NULL,currency=NULL WHERE id=$1",[id]),denied);
    }
    await assert.rejects(insert({status:'active',version:8}),denied);
    await assert.rejects(insert({status:'superseded',version:8}),denied);
    const newDraft=await insert({version:8});
    await assert.rejects(oldApproval(newDraft),denied);
    await assert.rejects(pool.query('UPDATE pricing_rules SET rate_bps=999 WHERE id=$1',[historic]),denied);
    // Published history is protected even from direct ordinary DML by a
    // restricted app role. An old API cannot exploit draft/rejected as an
    // intermediate state, nor remove its published evidence.
    async function direct(sql, params) {
      const c=await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query('SET LOCAL ROLE pricing_app_fixture');
        const result=await c.query(sql,params);
        await c.query('COMMIT');
        return result;
      } catch(e) {await c.query('ROLLBACK');throw e;}
      finally {c.release();}
    }
    const beforeHistory=(await pool.query('SELECT * FROM pricing_rules WHERE id=$1',[historic])).rows;
    await assert.rejects(direct("UPDATE pricing_rules SET status='draft',rate_bps=999 WHERE id=$1",[historic]),denied);
    await assert.rejects(direct("UPDATE pricing_rules SET status='rejected' WHERE id=$1",[historic]),denied);
    await assert.rejects(direct("DELETE FROM pricing_rules WHERE id=$1",[historic]),denied);
    assert.deepEqual((await pool.query('SELECT * FROM pricing_rules WHERE id=$1',[historic])).rows,beforeHistory);
    // Unpublished planning records and the pre-existing global behavior
    // retain their lifecycle: no broad DELETE/UPDATE restriction.
    const scopedDraft=await insert({version:9});
    await direct("UPDATE pricing_rules SET status='rejected' WHERE id=$1",[scopedDraft]);
    await assert.rejects(direct("DELETE FROM pricing_rules WHERE id=$1",[scopedDraft]),{code:'XX000'});
    const disposableGlobal=await insert({country:null,currency:null,version:9});
    await direct("UPDATE pricing_rules SET status='active' WHERE id=$1",[disposableGlobal]);
    await direct("UPDATE pricing_rules SET status='rejected' WHERE id=$1",[disposableGlobal]);
    await assert.rejects(direct("DELETE FROM pricing_rules WHERE id=$1",[disposableGlobal]),{code:'XX000'});

    await pool.query("UPDATE pricing_rules SET status='superseded',effective_to='2035-01-01' WHERE id=$1",[historic]);
    await assert.rejects(pool.query("UPDATE pricing_rules SET status='active' WHERE id=$1",[historic]),denied);
    await assert.rejects(direct("UPDATE pricing_rules SET status='draft' WHERE id=$1",[historic]),denied);
    await assert.rejects(direct('DELETE FROM pricing_rules WHERE id=$1',[historic]),denied);
    await assert.rejects(pool.query("UPDATE pricing_rules SET effective_to=NULL WHERE id=$1",[historic]),denied);
    await pool.query("UPDATE pricing_rules SET effective_to='2034-01-01' WHERE id=$1",[historic]);
    const global=await insert({country:null,currency:null,version:8});
    await oldApproval(global);
    assert.equal((await pool.query('SELECT status FROM pricing_rules WHERE id=$1',[global])).rows[0].status,'active');
    await require('./pricingApprovalScheduleAssertions.cjs').verifyApprovalSchedule(pool,actor,reviewer);
    // ON DELETE SET NULL attribution must not prevent user deletion.
    await pool.query('DELETE FROM users WHERE id=$1',[actor]);
    assert.equal((await pool.query('SELECT created_by FROM pricing_rules WHERE id=$1',[historic])).rows[0].created_by,null);
  } finally {
    if (pool) await pool.end();
    if (started) run('pg_ctl',['-D',data,'-m','fast','-w','stop']);
    fs.rmSync(root,{recursive:true,force:true});
  }
});
