'use strict';
// Actual native PostgreSQL migrated schema, but only explicitly opted-in local
// disposable CI database. A dedicated transaction leaves no fixture rows.
jest.unmock('pg');
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../security/sanctionsMatchBirthDatesActivation',()=>({dualWrite:true,strictRead:true,ownerMaintenance:false}));
const {Client}=require('pg');
const {randomUUID}=require('node:crypto');
const {disposableDatabaseOptIn}=require('./helpers/statementTestDatabase');
const database=disposableDatabaseOptIn('CREDIT_SANCTIONS_TEST_DATABASE_URL');
const crypto=require('../security/sanctionsMatchBirthDatesEncryption');
const keyring=require('../utils/encryptionKeyring');
const svc=require('../services/creditCompliance/sanctionsListService');
test('native sanctions birth-date proof requires explicit loopback disposable database opt-in',()=>{
 expect(database===''||database.includes('/credit_statement_test')).toBe(true);
});
(database?test:test.skip)('native migrated CTE, actual node-pg TEXT[] DTO, shadow invalidation and transaction rollback',async()=>{
 const client=new Client({connectionString:database});
 const vars=['OXSTEED_KEK','OXSTEED_DEK_KEYRING','ENCRYPTION_KEY'];
 const before=Object.fromEntries(vars.map(k=>[k,process.env[k]])),kek='a2'.repeat(32);
 process.env.OXSTEED_KEK=kek;
 process.env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,version:'dbfixture'}));
 delete process.env.ENCRYPTION_KEY;
 const screening=randomUUID(),other=randomUUID();
 const params=(id,value)=>[id,'fixture_source',null,null,'fixture-external','Fixture query','Fixture match',0.9876,'individual',[],[],value];
 try{
  await client.connect();
  await client.query('BEGIN');
  await client.query("INSERT INTO oxsteed_credit_sanctions_screenings(id,subject_type,subject_id,provider,result) VALUES($1::uuid,'counterparty',$1::uuid::text,'in_house_lists','hit'),($2::uuid,'counterparty',$2::uuid::text,'in_house_lists','hit')",[screening,other]);
  const exact='[0:1][2:3]={{"",NULL},{"NULL","a,b"}}';
  await crypto.recordMatch(client,params(screening,exact));
  const {rows:[source]}=await client.query('SELECT id,screening_id,birth_dates,birth_dates::text AS exact FROM credit_sanctions_screening_matches WHERE screening_id=$1',[screening]);
  expect(source.exact).toBe(exact);expect(source.birth_dates).toEqual([['',null],['NULL','a,b']]);
  const read=await svc.listScreeningMatches(client,screening);expect(read[0].birth_dates).toEqual(source.birth_dates);
  expect((await svc.getScreeningMatchDetails(client,screening)).matches[0].birth_dates).toEqual(source.birth_dates);
  await client.query('SAVEPOINT staged_fixture');
  await crypto.recordMatch(client,params(other,[]));
  expect((await svc.listScreeningMatches(client,other))[0].birth_dates).toEqual([]);
  await client.query('ROLLBACK TO SAVEPOINT staged_fixture');
  expect(await svc.listScreeningMatches(client,other)).toEqual([]);
  await client.query("UPDATE credit_sanctions_screening_matches SET birth_dates='{{\"\",NULL},{\"NULL\",\"a,b\"}}'::text[] WHERE id=$1",[source.id]);
  await expect(svc.getScreeningMatchDetails(client,screening)).rejects.toThrow('unavailable');
 }finally{
  try{await client.query('ROLLBACK');}catch{}
  await client.end();
  for(const [k,v]of Object.entries(before)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
 }
},30000);
