'use strict';
// Native migrated schema: explicit disposable loopback only, rollback fixtures.
jest.unmock('pg');
jest.mock('../security/tradesDiagnosticAddressActivation',()=>({dualWrite:true,strictRead:true,ownerMaintenance:false}));
const {Client}=require('pg'),{randomUUID}=require('node:crypto');
const {disposableDatabaseOptIn}=require('./helpers/statementTestDatabase');
const database=disposableDatabaseOptIn('TRADES_DIAGNOSTIC_TEST_DATABASE_URL');
const crypto=require('../security/tradesDiagnosticAddressEncryption'),keyring=require('../utils/encryptionKeyring');
test('native trades diagnostic proof requires explicit disposable loopback database',()=>expect(database===''||database.includes('/credit_statement_test')).toBe(true));
(database?test:test.skip)('native migrated scope, typed NULL, exact address and requester unlink under existing row lock',async()=>{
 const client=new Client({connectionString:database}),vars=['OXSTEED_KEK','OXSTEED_DEK_KEYRING','ENCRYPTION_KEY'];
 const before=Object.fromEntries(vars.map(k=>[k,process.env[k]])),kek='a6'.repeat(32);
 process.env.OXSTEED_KEK=kek;process.env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,version:'dbfixture'}));delete process.env.ENCRYPTION_KEY;
 const owner=randomUUID(),requester=randomUUID();
 try{
  await client.connect();await client.query('BEGIN');
  for(const id of [owner,requester])await client.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,default_mode,email_verified,is_active) VALUES($1,$2,'synthetic-unusable','Fixture','Tester','customer','customer',TRUE,TRUE)",[id,'fixture-'+id+'@example.invalid']);
  const {rows:[b]}=await client.query("INSERT INTO businesses(user_id,business_name,is_primary,is_active,is_listed) VALUES($1,'Fixture diagnostics',FALSE,TRUE,FALSE) RETURNING id",[owner]);
  const created=[];
  for(const value of ['  Fixture exact 🏠  ',null]){
    const {rows:[d]}=await client.query('INSERT INTO trades_diagnostic_requests(business_id,requester_id,issue_type,title,description,service_address) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,business_id,requester_id,service_address AS "__legacy_address"',[b.id,requester,'fixture','Fixture','Fixture',value]);
    const staged=await crypto.persistCreated(client,d,b.id,crypto.stageKeys());expect(staged.service_address).toBe(value);
    const scoped=await crypto.getStrict(client,b.id,d.id,{lock:true});expect(scoped).toMatchObject({id:d.id,business_id:b.id,service_address:value});
    expect(await crypto.getStrict(client,-1,d.id)).toBeNull();created.push({id:d.id,value});
  }
  await client.query('UPDATE trades_diagnostic_requests SET requester_id=NULL,status=$2 WHERE id=$1',[created[0].id,'triaged']);
  expect(await crypto.getStrict(client,b.id,created[0].id)).toMatchObject({requester_id:null,status:'triaged',service_address:created[0].value});
  await client.query("UPDATE trades_diagnostic_requests SET service_address='synthetic correction' WHERE id=$1",[created[0].id]);
  await expect(crypto.getStrict(client,b.id,created[0].id)).rejects.toThrow('unavailable');
  expect((await crypto.getStrict(client,b.id,created[1].id)).service_address).toBeNull();
 }finally{
  try{await client.query('ROLLBACK');}catch{}
  await client.end();for(const [k,v]of Object.entries(before)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
 }
},30000);
