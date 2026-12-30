import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { D1Store } from '../src/store.js';
import { encryptPII } from '../src/crypto.js';
import { notifySubscribers, resumeNotificationJobs } from '../src/notify.js';

function d1Adapter(db) {
  return { prepare(sql) {
    const st = db.prepare(sql);
    const query = args => ({
      async all() { return { results: st.all(...args) }; },
      async first() { return st.get(...args) || null; },
      async run() { return { meta: { changes: Number(st.run(...args).changes) } }; },
    });
    return { ...query([]), bind(...args) { return query(args); } };
  } };
}

test('D1 notice pages past 10k inactive subscribers and 1k inactive hooks; restart resumes and retries one failed recipient', async () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
    const insert = db.prepare('INSERT INTO subscribers(id,blind_index,data) VALUES(?,?,?)');
    const hook = db.prepare('INSERT INTO webhooks(id,data) VALUES(?,?)');
    db.exec('BEGIN');
    for (let i=0; i<10_001; i++) {
      const id = 'a-' + String(i).padStart(5, '0');
      insert.run(id, id, JSON.stringify({id, confirmed: false}));
    }
    for (let i=0; i<1_001; i++) {
      const id = 'a-' + String(i).padStart(5, '0');
      hook.run(id, JSON.stringify({ id, confirmed: false }));
    }
    db.exec('COMMIT');
    const key = 'synthetic-notification-key-long-enough';
    for (let i=0; i<25; i++) {
      const id = 'z-' + String(i).padStart(2, '0');
      const emailCipher = await encryptPII(key, `${id}@example.invalid`, `subscriber-email:${id}`);
      insert.run(id, id, JSON.stringify({ id, emailCipher, confirmed: true, componentIds: [] }));
    }
    hook.run('z-hook', JSON.stringify({ id:'z-hook', confirmed: true, url: 'https://example.invalid/hook', secret: 'synthetic-hook-secret' }));
    const sent = new Map();
    const attempts = new Map();
    const fetchFn = async (url, opts) => {
      const key = url.includes('resend.com') ? opts.headers['Idempotency-Key'] : opts.headers['x-oxsteed-delivery-id'];
      assert.ok(key);
      attempts.set(key,(attempts.get(key)||0)+1);
      if (key.endsWith('email:z-03') && attempts.get(key) === 1) return new Response('', { status: 503 });
      sent.set(key,(sent.get(key)||0)+1);
      return new Response('', { status: 200 });
    };
    const env = { STATUS_PII_KEY:key, RESEND_API_KEY:'synthetic' };
    const payload = { subject:'Synthetic outage', text:'Test', componentIds:['web'], ref:'test', eventKey:'event-1' };
    let store = new D1Store(d1Adapter(db), null);
    const first = await notifySubscribers(env, store, payload, fetchFn);
    assert.equal(first.sent, 19);
    assert.equal(first.pending, true);
    assert.equal((await store.notificationBacklog()).jobs, 1);
    store = new D1Store(d1Adapter(db), null); // no process memory survives
    await resumeNotificationJobs(env, store, fetchFn);
    assert.equal(sent.size, 25); // remaining email successes plus one hook
    assert.equal((await store.notificationBacklog()).failedRecipients, 1);
    for (const row of db.prepare("SELECT key,value FROM status_kv WHERE key LIKE 'notify-job:%'").all()) {
      const job = JSON.parse(row.value);
      job.failed.forEach(r => { r.retryAt = 0; });
      db.prepare('UPDATE status_kv SET value=? WHERE key=?').run(JSON.stringify(job), row.key);
    }
    await resumeNotificationJobs(env, store, fetchFn);
    assert.equal(sent.size, 26);
    assert.ok([...sent.values()].every(n=>n===1));
    assert.equal((await store.notificationBacklog()).jobs, 0);
    await notifySubscribers(env, store, payload, fetchFn);
    assert.equal(sent.size, 26);
    assert.ok([...sent.values()].every(n=>n===1));
  } finally { db.close(); }
});
