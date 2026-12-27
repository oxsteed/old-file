'use strict';
// Native migrated schema only on explicitly opted-in disposable test database.
// All source/list/custom fixtures use a rollback-only transaction.
jest.unmock('pg');
jest.mock('../db',()=>({query:jest.fn()}));
jest.mock('../security/sanctionsListBirthDatesActivation',()=>({dualWrite:true,strictRead:true,ownerMaintenance:false}));
const {Client}=require('pg'),{randomUUID,createHash}=require('node:crypto');
const {disposableDatabaseOptIn}=require('./helpers/statementTestDatabase');
const database=disposableDatabaseOptIn('CREDIT_SANCTIONS_TEST_DATABASE_URL');
const crypto=require('../security/sanctionsListBirthDatesEncryption');
const keyring=require('../utils/encryptionKeyring');
const svc=require('../services/creditCompliance/sanctionsListService');
const matchCrypto=require('../security/sanctionsMatchBirthDatesEncryption');
test('native list birth-date proof requires explicit loopback disposable database opt-in',()=>expect(database===''||database.includes('/credit_statement_test')).toBe(true));
(database?test:test.skip)('native migrated array DTO, staged bulk list writer, scoped winner and custom two-person retention',async()=>{
 const client=new Client({connectionString:database}),vars=['OXSTEED_KEK','OXSTEED_DEK_KEYRING','ENCRYPTION_KEY'];
 const before=Object.fromEntries(vars.map(k=>[k,process.env[k]])),kek='a4'.repeat(32);
 process.env.OXSTEED_KEK=kek;process.env.OXSTEED_DEK_KEYRING=JSON.stringify(keyring.generateExplicitKeyring({newKekHex:kek,version:'dbfixture'}));delete process.env.ENCRYPTION_KEY;
 const a=randomUUID(),b=randomUUID(),source='fixture_'+randomUUID().replace(/-/g,''),name='Fixture '+randomUUID().replace(/-/g,''),exact='[0:1][2:3]={{"",NULL},{"NULL","a,b"}}';
 try{
  await client.connect();await client.query('BEGIN');
  for(const id of [a,b])await client.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role) VALUES($1,$2,'synthetic-unusable','Fixture','Tester','super_admin')",[id,'fixture-'+id+'@example.invalid']);
  const added=await crypto.addCustom(client,['individual',name,[],[],exact,'Fixture basis',null,a,b]);
  // Use only this synthetic custom record in native CI; other suites may
  // leave unrelated legacy rows. Full strict scope is covered by PGlite.
  const readOwn=async()=>{
    const {rows:[r]}=await client.query('SELECT e.id,e.removed_at,bd.birth_dates_encrypted FROM credit_sanctions_custom_entries e JOIN credit_sanctions_custom_birth_dates_private bd ON bd.entry_id=e.id WHERE e.id=$1',[added.id]);
    return {...r,decoded:crypto.decode('custom',r,r.birth_dates_encrypted,matchCrypto.prepareKeys()).value};
  };
  expect(await readOwn()).toMatchObject({removed_at:null,decoded:[['',null],['NULL','a,b']]});
  await client.query("UPDATE credit_sanctions_custom_entries SET removed_at=NOW(),removed_by=$2,removal_approved_by=$3,removal_reason='Fixture removal' WHERE id=$1",[added.id,a,b]);
  const retained=await readOwn();expect(retained.removed_at).not.toBeNull();expect(retained.decoded).toEqual([['',null],['NULL','a,b']]);
  await client.query("INSERT INTO credit_sanctions_list_sources(id,display_name,authority,format,required) VALUES($1,'Fixture','Fixture','ofac_csv',false)",[source]);
  const version=(await client.query('INSERT INTO credit_sanctions_list_versions(source_id,sha256,entry_count,name_count) VALUES($1,$2,1,1) RETURNING id',[source,createHash('sha256').update(name).digest('hex')])).rows[0].id;
  const {rows}=await client.query(`INSERT INTO credit_sanctions_list_entries(source_id,version_id,external_id,primary_name,birth_dates)
     VALUES($1,$2,'fixture-id',$3,$4::text[]) RETURNING ${crypto.STAGED_RETURNING}`,[source,version,name,exact]);
  await crypto.stageListRows(client,rows,source,version,1,crypto.stageKeys());
  await client.query("INSERT INTO credit_sanctions_list_names(entry_id,source_id,name,normalized,is_primary) VALUES($1,$2,$3,$4,true)",[rows[0].id,source,name,name.toLowerCase()]);
  const winners=await svc.searchName(client,name,{threshold:.99});expect(winners.find(r=>r.sourceId===source).birthDates).toEqual([['',null],['NULL','a,b']]);
  await client.query("UPDATE credit_sanctions_list_entries SET birth_dates='{}' WHERE id=$1",[rows[0].id]);
  await expect(svc.searchName(client,name,{threshold:.99})).rejects.toThrow('unavailable');
 }finally{
  try{await client.query('ROLLBACK');}catch{}
  await client.end();for(const [k,v]of Object.entries(before)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
 }
},30000);
