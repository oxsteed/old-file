'use strict';

const fs=require('node:fs');
const path=require('node:path');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
// Use the real transaction helper for this isolated fixture, including
// rollback on the pre-migration schema error. Provider mocks stay intact.
jest.mock('../utils/transaction',()=>jest.requireActual('../utils/transaction'));
const controller=require('../controllers/helperRegistrationController');
const {hashIP}=require('../utils/encryption');
const {decryptValue}=require('../utils/encryptionKeyring');

const MIGRATION='20261227042200_w9_ip_hash_length.sql';
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const owner='00000000-0000-4000-8000-000000000111';
const raw='192.0.2.9';
const fakeSignature='SYNTHETIC-OPAQUE-TEST-DATA';
const PGLITE_MODULE=process.env.W9_IP_PGLITE_MODULE;
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
function fixtureRequest(body={}){
  return {user:{id:owner},body:{legalName:'Synthetic fixture',taxClassification:'individual',
    tin:'000000000',address:'Synthetic fixture address',signatureData:fakeSignature,certify:true,...body},
    ip:raw,headers:{'user-agent':'synthetic-fixture'}};
}

test('additive migration widens only the original IP audit column, never rewrites audit evidence',()=>{
  const sql=load(MIGRATION);
  expect(sql).toMatch(/current_limit < 64/);
  expect(sql).toMatch(/ALTER TABLE public\.w9_records ALTER COLUMN ip_address TYPE VARCHAR\(64\)/);
  expect(sql).not.toMatch(/\b(?:UPDATE|DELETE|INSERT|TRUNCATE|DROP)\b/i);
  expect(hashIP(raw)).toMatch(/^[a-f0-9]{64}$/);
});

(PGLITE_MODULE?test:test.skip)('canonical migration fixes actual synthetic saveW9 transaction, preserves old raw IP and rejects missing certification',async()=>{
  const {PGlite}=require(PGLITE_MODULE);
  const db=new PGlite();
  try{
    await db.exec(`CREATE TABLE users(id UUID PRIMARY KEY,w9_completed BOOLEAN DEFAULT FALSE,w9_on_file BOOLEAN DEFAULT FALSE,
      tax_id_last4 VARCHAR(4),w9_submitted_at TIMESTAMPTZ,updated_at TIMESTAMPTZ);
      CREATE TABLE markets(id int PRIMARY KEY);CREATE TABLE reviews(id int PRIMARY KEY);
      CREATE TABLE push_subscriptions(id int PRIMARY KEY,user_id uuid);CREATE TABLE disputes(id int PRIMARY KEY);
      CREATE FUNCTION update_updated_at() RETURNS trigger AS $$ BEGIN RETURN NEW; END; $$ LANGUAGE plpgsql;
      CREATE TABLE delivery_vehicles(id bigint,plate text);
      CREATE TABLE work_agreement_signatures(id bigint,signature_data text NOT NULL);
      CREATE TABLE work_agreement_change_orders(id bigint);CREATE TABLE verify_identities(id bigint,birth_year int);`);
    await db.exec(load('025_merge_legacy_unique_fields.sql'));
    await db.exec(load('20261222201146_encryption_remainder_identity_fields.sql'));
    await db.query('INSERT INTO users(id) VALUES($1)',[owner]);
    // Existing hypothetical historical IPv4/IPv6 observations are preserved
    // byte-for-byte, along with their evidence metadata and retained forms.
    const oldIps=['198.51.100.7','2001:db8::7'];
    for(const oldIp of oldIps)await db.query(`INSERT INTO w9_records(user_id,legal_name,tax_classification,tin_encrypted,address,signature_data,signed_at,ip_address,year_applicable)
      VALUES($1,'synthetic old','synthetic','synthetic ciphertext fixture','synthetic address','synthetic old signature','2026-01-01 12:00:00.123456+00',$2,2026)`,[owner,oldIp]);
    const oldRows=(await db.query('SELECT * FROM w9_records ORDER BY id')).rows;
    const auditTimes=(await db.query('SELECT id,signed_at::text AS signed_at,created_at::text AS created_at FROM w9_records ORDER BY id')).rows;
    const beforeNode=(await db.query("SELECT pg_relation_filenode('public.w9_records')::text AS node")).rows[0].node;
    let observedError;
    mockQuery.mockImplementation(async(sql,args)=>{
      try{const result=await db.query(sql,args);return {...result,rowCount:result.affectedRows??result.rows.length};}
      catch(err){observedError=err.code;throw err;}
    });
    Pool.mockConnect.mockResolvedValue({query:mockQuery,release:jest.fn()});
    const before=response();
    await controller.saveW9(fixtureRequest(),before);
    expect(before.status).toHaveBeenCalledWith(500);
    expect(observedError).toBe('22001');
    expect(mockQuery.mock.calls.some(([sql])=>sql==='ROLLBACK')).toBe(true);
    expect((await db.query('SELECT COUNT(*)::int AS n FROM w9_records')).rows[0].n).toBe(2);
    expect((await db.query('SELECT w9_completed,w9_on_file FROM users WHERE id=$1',[owner])).rows[0]).toEqual({w9_completed:false,w9_on_file:false});
    await db.exec(load(MIGRATION));
    const schema=(await db.query("SELECT data_type,character_maximum_length,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='w9_records' AND column_name='ip_address'")).rows[0];
    expect(schema).toEqual({data_type:'character varying',character_maximum_length:64,is_nullable:'NO'});
    expect((await db.query('SELECT * FROM w9_records ORDER BY id')).rows).toEqual(oldRows);
    expect((await db.query('SELECT id,signed_at::text AS signed_at,created_at::text AS created_at FROM w9_records ORDER BY id')).rows).toEqual(auditTimes);
    const afterNode=(await db.query("SELECT pg_relation_filenode('public.w9_records')::text AS node")).rows[0].node;
    expect(afterNode).toBe(beforeNode); // PostgreSQL typmod widening, no heap rewrite
    mockQuery.mockClear();
    const invalid=response();
    await controller.saveW9(fixtureRequest({certify:false}),invalid);
    expect(invalid.status).toHaveBeenCalledWith(400);expect(mockQuery).not.toHaveBeenCalled();
    const after=response();
    await controller.saveW9(fixtureRequest(),after);
    expect(after.json).toHaveBeenCalledWith({message:'W9 saved successfully'});
    expect(mockQuery.mock.calls.some(([sql])=>sql==='COMMIT')).toBe(true);
    const rows=(await db.query('SELECT * FROM w9_records ORDER BY id')).rows;
    expect(rows.slice(0,2)).toEqual(oldRows);
    expect(rows).toHaveLength(3);
    const current=rows[2];
    expect(current.ip_address).toBe(hashIP(raw));expect(current.ip_address).toHaveLength(64);
    expect(current.ip_address).not.toBe(raw);
    expect(current.signature_data).toBeNull();expect(current.signature_data_encrypted).toMatch(/^v2\./);
    expect(decryptValue(current.signature_data_encrypted,{purpose:'tax',table:'w9_records',column:'signature_data_encrypted',rowId:owner})).toBe(fakeSignature);
    expect((await db.query('SELECT w9_completed,w9_on_file FROM users WHERE id=$1',[owner])).rows[0]).toEqual({w9_completed:true,w9_on_file:true});
    // Idempotent replay of the DDL, and no narrowing of wider historical
    // deployments. Existing values and NOT NULL survive both.
    await db.exec(load(MIGRATION));
    await db.exec('ALTER TABLE public.w9_records ALTER COLUMN ip_address TYPE VARCHAR(128)');
    await db.exec(load(MIGRATION));
    expect((await db.query("SELECT character_maximum_length FROM information_schema.columns WHERE table_name='w9_records' AND column_name='ip_address'")).rows[0].character_maximum_length).toBe(128);
    expect((await db.query('SELECT * FROM w9_records ORDER BY id')).rows).toEqual(rows);
    await expect(db.query('UPDATE w9_records SET ip_address=NULL WHERE id=$1',[current.id])).rejects.toMatchObject({code:'23502'});
    await db.exec('ALTER TABLE public.w9_records ALTER COLUMN ip_address TYPE TEXT');
    await db.exec(load(MIGRATION));
    expect((await db.query("SELECT data_type FROM information_schema.columns WHERE table_name='w9_records' AND column_name='ip_address'")).rows[0].data_type).toBe('text');
    expect((await db.query('SELECT * FROM w9_records ORDER BY id')).rows).toEqual(rows);
  }finally{await db.close();}
},30000);
