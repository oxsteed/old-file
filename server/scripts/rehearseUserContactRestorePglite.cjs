'use strict';
// Synthetic disposable PostgreSQL WASM only. Pass a local installed PGlite
// module path. No DB URL, production environment or network calls accepted.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { PGlite } = require(process.argv[2] || '@electric-sql/pglite');
const { reinstateStrictUserContact } = require('../security/userContactRestoration');
const { createUserContactReader } = require('../security/userContactRead');
const env = { ENCRYPTION_KEY: 'a'.repeat(64), OXSTEED_BLIND_INDEX_KEY: 'b'.repeat(64) };
const strict = createUserContactReader({ encrypted: true, env });
const email = 'restore-fixture@example.test'; const phone = '+15550100000';
const hash = crypto.createHash('sha256').update(email).digest('hex');
(async () => {
  const db = new PGlite();
  try {
    await db.exec(`CREATE TABLE users(id text primary key,role text,deleted_at timestamptz,deletion_type text,deletion_scheduled_at timestamptz,deletion_finalized_at timestamptz,original_email_hash text,email text,phone text,email_encrypted text,email_blind_index text,phone_encrypted text,phone_blind_index text,is_active boolean,deletion_reason text,deletion_admin_id text,updated_at timestamptz);`);
    let checked = 0;
    const insert = async (id, role, { type = 'admin', corrupt = null, expired = false } = {}) => db.query(`INSERT INTO users(id,role,deleted_at,deletion_type,deletion_scheduled_at,original_email_hash,email,phone,email_encrypted,is_active) VALUES($1,$2,NOW(),$3,NOW()+($4::int*interval '1 second'),$5,$6,$7,$8,FALSE)`, [id,role,type,expired?-1:3600,hash,email,phone,corrupt]);
    const read = async id => (await db.query('SELECT * FROM users WHERE id=$1',[id])).rows[0];
    const run = async (id, options, fail) => {
      await db.exec('BEGIN');
      try { await reinstateStrictUserContact(db,id,env,options); if (fail) throw Error('unexpected success'); await db.exec('COMMIT'); }
      catch(err) { await db.exec('ROLLBACK'); if(!fail) throw err; assert.equal(err.code,'user_contact_restore_unavailable'); }
      checked++;
    };
    await insert('ordinary','customer'); await run('ordinary',{},false);
    const restored=await read('ordinary'); assert.equal(restored.is_active,true);assert.equal(restored.deleted_at,null);assert.equal(restored.deletion_scheduled_at,null);
    assert.equal(strict.hydrate(restored,['email','phone']).email,email);assert.equal(strict.hydrate(restored,['email','phone']).phone,phone);
    for(const [id,role,options] of [['self','customer',{type:'self'}],['expired','customer',{expired:true}],['corrupt','customer',{corrupt:'bad'}],['admin','admin',{}]]) {
      await insert(id,role,options); const before=await read(id); await run(id,{},true); const after=await read(id);
      assert.deepEqual(after,before);
    }
    await run('admin',{adminRestoreApproved:true},false); const admin=await read('admin'); assert.equal(admin.is_active,true);assert.equal(admin.deleted_at,null);assert.equal(strict.hydrate(admin,['email']).email,email);
    // Simulate a final state race after a real repair with a transaction-local
    // trigger suppressing the last UPDATE; restore must throw and roll back
    // the real encrypted repair instead of committing partial contact state.
    await insert('race','customer'); const before=await read('race');
    await db.exec(`CREATE FUNCTION suppress_restore() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF OLD.id = 'race' AND NEW.deleted_at IS NULL THEN RETURN NULL; END IF; RETURN NEW; END $$; CREATE TRIGGER suppress_restore BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION suppress_restore();`);
    await run('race',{},true); assert.deepEqual(await read('race'),before);
    console.log(`PASS ${checked}/${checked} real synthetic PostgreSQL restoration transactions; no network or live DB`);
  } finally { await db.close(); }
})().catch(err => { console.error(err.message); process.exitCode=1; });
