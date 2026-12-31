'use strict';
// Disposable PostgreSQL-compatible WASM database only. Never connects to a DSN.
process.env.NODE_ENV='test';
const assert=require('node:assert/strict');
const {PGlite}=require(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const {generateExplicitKeyring}=require('../utils/encryptionKeyring');
const family=require('../security/careerScreenerAnswers');
const {encode,decode,planOpeningBackfill}=family.testOnly;
const env={OXSTEED_KEK:'32'.repeat(32)};
env.OXSTEED_DEK_KEYRING=JSON.stringify(generateExplicitKeyring({newKekHex:env.OXSTEED_KEK,version:'fixture'}));
const a=[{question_id:'9007199254740993',preset_code:null,prompt:'Synthetic question?',answer_type:'text',answer:'fixture private answer',dealbreaker:false},
{question_id:2,preset_code:'shift_availability',prompt:'Shift?',answer_type:'choice',answer:['night','morning'],dealbreaker:true},
{question_id:3,preset_code:null,prompt:'Yes?',answer_type:'yes_no',answer:false,dealbreaker:false},
{question_id:4,preset_code:null,prompt:'Number?',answer_type:'number',answer:0,dealbreaker:false},
{question_id:5,preset_code:null,prompt:'Optional?',answer_type:'text',answer:null,dealbreaker:false}];
(async()=>{
 const db=new PGlite();
 try {
  await db.exec('CREATE TABLE career_applications(id BIGINT PRIMARY KEY, opening_id BIGINT NOT NULL, screener_answers JSONB, screener_passed BOOLEAN, updated_at TIMESTAMPTZ DEFAULT NOW())');
  const row='9007199254740993', foreign='9007199254740994', raced='9007199254740995', invalid='9007199254740996', absent='9007199254740997';
  const adapter={query:async(sql,params)=>{const res=await db.query(sql,params);return {...res,rowCount:res.affectedRows}}};
  for(const [id,scope,value,pass] of [[row,'7',a,false],[foreign,'8',a,true],[raced,'7',a,true],[invalid,'7',[{...a[0],password:'synthetic forbidden field'}],false],[absent,'7',null,null]]) {
    await db.query('INSERT INTO career_applications(id,opening_id,screener_answers,screener_passed) VALUES($1,$2,$3::jsonb,$4)',[id,scope,value===null?null:JSON.stringify(value),pass]);
  }
  const encoded=encode(a,row,env);
  assert.deepEqual(decode(encoded,row,{strict:true,env}),a);
  assert.throws(()=>decode(encoded,foreign,{strict:true,env}),/unauthenticated/);
  assert.throws(()=>encode(a,row,{ENCRYPTION_KEY:'32'.repeat(32)}));
  assert.throws(()=>encode([{...a[0],api_key:'synthetic'}],row,env));
  assert.throws(()=>encode([new Proxy(a[0],{})],row,env));
  assert.throws(()=>encode([{...a[0],answer:{password:'synthetic'}}],row,env));
  assert.throws(()=>decode({content:{[require('../security/jsonbStrictEncryption').MARKER]:'forged'}},row,{env}),/unauthenticated/);
  assert.deepEqual(family.writeAnswers(a,row),a);assert.deepEqual(family.readAnswers(a,row),a);
  await assert.rejects(family.backfillOpeningAnswers({query(){throw Error('must not query')}},{}),/inactive/);
  const before=await db.query('SELECT id::text, updated_at::text FROM career_applications ORDER BY id');
  const dry=await planOpeningBackfill(adapter,{openingId:'7',limit:2,env});
  assert.equal(dry.pending,2);assert.equal(dry.nextId,raced);assert.equal(dry.converted,0);
  const raceAdapter={query:async(sql,params)=>{
    if(sql.startsWith('UPDATE') && params[0]===raced) await db.query('UPDATE career_applications SET screener_answers=NULL WHERE id=$1',[raced]);
    return adapter.query(sql,params);
  }};
  const report=await planOpeningBackfill(raceAdapter,{openingId:'7',env,apply:true});
  assert.equal(report.scanned,4);assert.equal(report.converted,1);assert.equal(report.raced,1);assert.equal(report.quarantined,1);assert.equal(report.absent,1);
  const saved=await db.query('SELECT id::text, screener_answers, screener_passed FROM career_applications ORDER BY id');
  assert(!JSON.stringify(saved.rows[0].screener_answers).includes('fixture private answer'));
  assert.deepEqual(decode(saved.rows[0].screener_answers,row,{strict:true,env}),a);
  assert.deepEqual(saved.rows[1].screener_answers,a);assert.equal(saved.rows[2].screener_answers,null);
  assert.deepEqual(saved.rows.map(r=>r.screener_passed),[false,true,true,false,null]);
  assert.deepEqual((await db.query('SELECT id::text,updated_at::text FROM career_applications ORDER BY id')).rows,before.rows);
  const after=await planOpeningBackfill(adapter,{openingId:'7',env});assert.equal(after.active,1);assert.equal(after.absent,2);assert.equal(after.quarantined,1);assert.equal(after.pending,0);
  // The original retention erasure clears either representation.
  await db.query('UPDATE career_applications SET screener_answers=NULL WHERE id=$1',[row]);
  assert.equal((await db.query('SELECT screener_answers FROM career_applications WHERE id=$1',[row])).rows[0].screener_answers,null);
  console.log('PASS exact BIGINT row/column authentication; typed snapshot and operational pass flag; scope/CAS/race; null retention; quarantine; staged gates remain off');
 } finally {await db.close()}
})().catch(e=>{console.error(e.code||'Synthetic screener SQL check failed');process.exitCode=1});
