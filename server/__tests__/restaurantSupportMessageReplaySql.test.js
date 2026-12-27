'use strict';

// Real, in-memory PostgreSQL statement/index proof. No database URL or
// production record. Runs on standalone legacy fix or later helper refactor.
const fs = require('node:fs');
const path = require('node:path');
const modulePath = process.env.PGLITE_MODULE;
(modulePath ? test : test.skip)('actual case/client key uniqueness and exact actor/type/visibility/language replay predicate', async () => {
  const { PGlite } = require(modulePath);
  const db = new PGlite();
  const root = path.resolve(__dirname, '..');
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const actor = '00000000-0000-4000-8000-000000000111';
  const other = '00000000-0000-4000-8000-000000000222';
  const key = '00000000-0000-4000-8000-000000000333';
  try {
    await db.exec(`CREATE TABLE users(id uuid PRIMARY KEY); INSERT INTO users VALUES ('${actor}'),('${other}');
      CREATE TABLE restaurant_support_cases(id bigint PRIMARY KEY); INSERT INTO restaurant_support_cases VALUES (7),(8);`);
    const schema = read('migrations/320_restaurant_support_cases.sql');
    await db.exec(schema.match(/CREATE TABLE IF NOT EXISTS restaurant_support_case_messages \([\s\S]*?\n\);/)[0]);
    const idem = read('migrations/542_communication_idempotency.sql');
    await db.exec(idem.slice(idem.indexOf('ALTER TABLE restaurant_support_case_messages')));
    let source = read('controllers/restaurantSupportController.js');
    if (!source.includes('INSERT INTO restaurant_support_case_messages')) source = read('security/restaurantSupportMessageEncryption.js');
    const insert = source.match(/\x60(INSERT INTO restaurant_support_case_messages[\s\S]*?RETURNING \*)\x60/)[1];
    const replay = source.match(/\x60(SELECT (?:\*|\$\{projection\(read\)\}) FROM restaurant_support_case_messages\s+WHERE case_id=\$1 AND client_message_id=\$2[\s\S]*?AND language=\$6)\x60/)[1].replace('${projection(read)}','*');
    const stored = [7, actor, 'restaurant', 'private note fixture', true, 'en', key];
    const first = (await db.query(insert, stored)).rows[0];
    expect((await db.query(insert, [7, other, 'customer', 'another request', false, 'en', key])).rows).toHaveLength(0);
    // Old case+key-only SELECT would return previous actor/internal row.
    expect((await db.query('SELECT * FROM restaurant_support_case_messages WHERE case_id=$1 AND client_message_id=$2', [7,key])).rows[0].message).toBe('private note fixture');
    expect((await db.query(replay, [7,key,actor,'restaurant',true,'en'])).rows[0].id).toBe(first.id);
    for (const params of [[7,key,other,'restaurant',true,'en'], [7,key,actor,'customer',true,'en'],
      [7,key,actor,'restaurant',false,'en'], [7,key,actor,'restaurant',true,'fr'], [8,key,actor,'restaurant',true,'en']]) {
      expect((await db.query(replay, params)).rows).toHaveLength(0);
    }
    expect((await db.query(insert, [8, other, 'customer', 'independent case', false, 'en', key])).rows).toHaveLength(1);
    expect((await db.query('SELECT count(*)::int n FROM restaurant_support_case_messages')).rows[0].n).toBe(2);
  } finally { await db.close(); }
}, 15000);
