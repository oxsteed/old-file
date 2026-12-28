'use strict';
jest.unmock('pg');
jest.mock('../db',()=>({query:jest.fn()}));
const mockActivation={dualWrite:false,strictRead:false,ownerMaintenance:false};
jest.mock('../security/sanctionsMatchBirthDatesActivation',()=>mockActivation);
const fs=require('node:fs'),path=require('node:path');
const {prepareValue}=require('pg/lib/utils');
const keyring=require('../utils/encryptionKeyring');
const crypto=require('../security/sanctionsMatchBirthDatesEncryption');
const svc=require('../services/creditCompliance/sanctionsListService');
const A='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const row={id:'9223372036854775806',screening_id:A};
const KEK='a1'.repeat(32);
const first=keyring.generateExplicitKeyring({newKekHex:KEK,version:'fixture1'});
const second=keyring.generateExplicitKeyring({newKekHex:KEK,version:'fixture2'});
const makeEnv=(entries)=>({OXSTEED_KEK:KEK,OXSTEED_DEK_KEYRING:JSON.stringify(entries)});
const oldEnv=makeEnv(first),newEnv=makeEnv([...second,...first.map(k=>({...k,status:'retired'}))]);
const saved={OXSTEED_KEK:process.env.OXSTEED_KEK,OXSTEED_DEK_KEYRING:process.env.OXSTEED_DEK_KEYRING,ENCRYPTION_KEY:process.env.ENCRYPTION_KEY};
beforeEach(()=>{Object.assign(mockActivation,{dualWrite:false,strictRead:false,ownerMaintenance:false});Object.assign(process.env,oldEnv);delete process.env.ENCRYPTION_KEY;});
afterEach(()=>{for(const [k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}});
const canonical='[0:1][2:3]={{"","NULL"},{NULL,"x,y"}}';
const match=(birthDates,score=.99)=>({sourceId:'fixture_source',versionId:null,entryId:null,externalId:'fixture-entry',
 queryName:'Fixture Query',matchedName:'Fixture Match',score,entryType:'individual',programs:['fixture'],countries:['XX'],birthDates});
const args=(screeningId,birthDates)=>{const m=match(birthDates);return [screeningId,m.sourceId,m.versionId,m.entryId,m.externalId,m.queryName,m.matchedName,m.score,m.entryType,m.programs,m.countries,m.birthDates];};
function activate(){mockActivation.dualWrite=true;mockActivation.strictRead=true;}
test('source literal gates are frozen off and owner CLI refuses before touching DB',async()=>{
 const actual=jest.requireActual('../security/sanctionsMatchBirthDatesActivation');
 expect(actual).toEqual({dualWrite:false,strictRead:false,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);
 const pool={connect:jest.fn()};await expect(crypto.runOwnerMaintenance({pool,mode:'verify'})).rejects.toThrow('unavailable');expect(pool.connect).not.toHaveBeenCalled();
 expect(()=>crypto.prepareKeys({OXSTEED_KEK:KEK})).toThrow('unavailable');
});
test.each([
 ['{}',[]],['{NULL,"NULL","",abc,"a,b","a\\\\b"}',[null,'NULL','','abc','a,b','a\\b']],
 [canonical,[['','NULL'],[null,'x,y']]],['{é,😀,"a \\"b"}',['é','😀','a "b']]
])('exact authenticated array DTO %s',(value,expected)=>{
 const keys=crypto.prepareKeys(oldEnv),sealed=crypto.encode(row,value,keys);
 expect(crypto.decode(row,sealed,keys)).toEqual({exact:value,value:expected,current:true});
 expect(crypto.decode(row,sealed,crypto.prepareKeys(newEnv)).current).toBe(false);
 expect(()=>crypto.decode({...row,id:'9223372036854775805'},sealed,keys)).toThrow('unavailable');
 expect(()=>crypto.decode({...row,screening_id:B},sealed,keys)).toThrow('unavailable');
 expect(()=>crypto.decode(row,sealed.slice(0,-3)+'!!!',keys)).toThrow('unavailable');
});
test.each([null,'NULL','garbage','{a','{a,}','{{a},{b,c}}','[0:7]={x}','{}{}','{unquoted space}','{a}junk'])('malformed input is rejected without payload leakage',v=>{
 expect(()=>crypto.encode(row,v,crypto.prepareKeys(oldEnv))).toThrow(/^Sanctions match evidence encryption unavailable$/);
});
test('legacy writer makes one unchanged insert, no stage metadata or key required',async()=>{
 delete process.env.OXSTEED_KEK;delete process.env.OXSTEED_DEK_KEYRING;
 const client={query:jest.fn().mockResolvedValue({rows:[]})},p=args(A,['1900','',null]);
 await crypto.recordMatch(client,p);
 expect(client.query).toHaveBeenCalledTimes(1);expect(client.query.mock.calls[0][0]).toContain('INSERT INTO credit_sanctions_screening_matches');
 expect(client.query.mock.calls[0][1]).toEqual(p);
 expect(client.query.mock.calls[0][0]).not.toContain('birth_dates_encrypted');
});
test('strict decode refuses missing, cross-screening or unproven data before response',()=>{
 activate();const keys=crypto.prepareKeys(oldEnv),cipher=crypto.encode(row,'{}',keys);
 expect(crypto.hydrate([{...row,__birth_dates_encrypted:cipher}],A)).toEqual([{...row,birth_dates:[]}]);
 expect(()=>crypto.hydrate([{...row,__birth_dates_encrypted:cipher}],B)).toThrow('unavailable');
 expect(()=>crypto.hydrate([{...row,__birth_dates_encrypted:null}],A)).toThrow('unavailable');
 mockActivation.dualWrite=false;expect(()=>crypto.hydrate([],A)).toThrow('unavailable');
});
test('named production writer coverage and strict projection stay explicit',()=>{
 const base=path.join(__dirname,'..'),files=[];
 function walk(dir){for(const ent of fs.readdirSync(dir,{withFileTypes:true})){
   const f=path.join(dir,ent.name);
   if(ent.isDirectory())walk(f);else if(ent.isFile()&&f.endsWith('.js'))files.push(f);
 }}
 for(const dir of ['controllers','routes','services','security','jobs','scripts'])if(fs.existsSync(path.join(base,dir)))walk(path.join(base,dir));
 const writers=files.filter(f=>/\b(?:INSERT\s+INTO|UPDATE)\s+(?:public\.)?credit_sanctions_screening_matches\b/i.test(fs.readFileSync(f,'utf8'))).map(f=>path.relative(base,f));
 expect(writers).toEqual(['security/sanctionsMatchBirthDatesEncryption.js']);
 const service=fs.readFileSync(path.join(base,'services/creditCompliance/sanctionsListService.js'),'utf8');
 expect(service).toContain('await matchBirthDates.recordMatch(client,');
 expect(crypto.LIST_FIELDS).not.toMatch(/birth_dates/);
 expect(service).toContain('matchBirthDates.hydrate(rows,screeningId,{detail:true})');
});
const mod=process.env.SANCTIONS_BIRTH_DATES_PGLITE_MODULE||process.env.PGLITE_MODULE;
(mod?describe:describe.skip)('actual disposable PostgreSQL evidence SQL',()=>{
 let pg,client;
 beforeAll(async()=>{
  const {PGlite}=require(mod);
  // PostgreSQL wire TEXT[] uses node-pg's parser, not PGlite's default
  // (which conflates bare NULL elements with quoted literal NULL).
  const {types}=require('pg');pg=new PGlite();
  const ddl=fs.readFileSync(path.join(__dirname,'../migrations/20261027120000_credit_sanctions_lists.sql'),'utf8');
  const matchDdl=ddl.match(/CREATE TABLE IF NOT EXISTS credit_sanctions_screening_matches \([\s\S]*?\n\);/)[0];
  await pg.exec(`CREATE TABLE oxsteed_credit_sanctions_screenings(id uuid PRIMARY KEY,subject_type text,subject_id text,provider text,result text,hit_context text,screened_at timestamptz DEFAULT now(),cleared_at timestamptz,screened_name text,top_score numeric(5,4),list_versions jsonb,trigger_reason text,confirmed_at timestamptz);
   CREATE TABLE credit_sanctions_list_sources(id text PRIMARY KEY,display_name text,authority text);
   CREATE TABLE credit_sanctions_list_versions(id uuid PRIMARY KEY,sha256 text,published_at timestamptz,fetched_at timestamptz,status text);
   CREATE TABLE credit_sanctions_list_entries(id bigint PRIMARY KEY,primary_name text,birth_dates text[]);
   CREATE TABLE credit_sanctions_list_names(entry_id bigint,name text,is_primary boolean,strength text);
   CREATE TABLE credit_sanctions_subject_names(subject_type text,subject_id text,normalized text,name text,updated_at timestamptz DEFAULT now(),PRIMARY KEY(subject_type,subject_id,normalized));
   ${matchDdl}`);
  await pg.exec(fs.readFileSync(path.join(__dirname,'../migrations/20261227045000_sanctions_match_birth_dates_encryption.sql'),'utf8'));
  client={query:async(sql,params=[])=>{
   const r=await pg.query(sql,params.map(x=>Array.isArray(x)?prepareValue(x):x),{parsers:{1009:types.getTypeParser(1009),20:types.getTypeParser(20)}});
   // Native pg's BIGINT parser returns text, including beyond MAX_SAFE_INTEGER.
   for(const f of r.fields||[])if(f.dataTypeID===20)for(const row of r.rows)if(row[f.name]!==null)row[f.name]=String(row[f.name]);
   return {...r,rowCount:r.affectedRows??r.rows.length};
  }};
 },30000);
 afterAll(async()=>{if(pg)await pg.close();});
 beforeEach(async()=>{
  await pg.exec('TRUNCATE oxsteed_credit_sanctions_screenings,credit_sanctions_screening_matches,credit_sanctions_match_birth_dates_private,credit_sanctions_subject_names,credit_sanctions_list_entries,credit_sanctions_list_names CASCADE');
  await client.query("INSERT INTO oxsteed_credit_sanctions_screenings(id,subject_type,subject_id,provider,result) VALUES($1,'counterparty','fixture-a','in_house_lists','hit'),($2,'counterparty','fixture-b','in_house_lists','hit')",[A,B]);
 });
 test('autocommit and caller transaction exact array values, scope and snapshot after source list replacement',async()=>{
  activate();
  await pg.exec("SELECT setval(pg_get_serial_sequence('credit_sanctions_screening_matches','id'),9007199254740992)");
  const m1={...match(canonical),entryId:'10'};
  await client.query("INSERT INTO credit_sanctions_list_entries VALUES(10,'Fixture Match',ARRAY['old-public-list-data'])");
  await client.query("INSERT INTO credit_sanctions_list_names VALUES(10,'Fixture Match',true,'strong')");
  await svc.recordScreeningEvidence(client,{id:A},{subjectType:'counterparty',subjectId:'fixture-a',evidence:{versions:[],names:['Fixture Query'],matches:[m1,match([],.5),match([null,'NULL','a,b',''],.8)],topScore:.99}});
  await client.query("UPDATE credit_sanctions_list_entries SET birth_dates=ARRAY['replacement'] WHERE id=10");
  await pg.exec('BEGIN');
  await crypto.recordMatch(client,args(B,['fixture','private']));
  await pg.exec('ROLLBACK');
  expect(await svc.listScreeningMatches(client,B)).toEqual([]);
  const source=await client.query('SELECT id::text,screening_id,birth_dates::text AS exact,array_dims(birth_dates) AS dims,birth_dates FROM credit_sanctions_screening_matches WHERE screening_id=$1 ORDER BY id',[A]);
  expect(source.rows.map(r=>r.exact)).toEqual([canonical,'{}','{NULL,"NULL","a,b",""}']);
  expect(source.rows[0].dims).toBe('[0:1][2:3]');
  expect(source.rows[0].id).toBe('9007199254740993');
  const strict=await svc.listScreeningMatches(client,A);
  expect(strict.map(r=>r.birth_dates)).toEqual([[['','NULL'],[null,'x,y']],[null,'NULL','a,b',''],[]]);
  const details=await svc.getScreeningMatchDetails(client,A);
  expect(details.matches).toHaveLength(3);expect(details.matches[0].matched_fields).toEqual(['primary_name']);
  expect(details.matches[0].birth_dates).toEqual([['','NULL'],[null,'x,y']]);
  expect(details.matches.every(r=>!Object.hasOwn(r,'__birth_dates_encrypted')&&!Object.hasOwn(r,'__screening_id'))).toBe(true);
  mockActivation.strictRead=false;
  expect(await svc.listScreeningMatches(client,A)).toEqual(strict);
  expect(await svc.getScreeningMatchDetails(client,A)).toEqual(details);
  mockActivation.strictRead=true;
  const other=await client.query("SELECT count(*)::int AS n FROM credit_sanctions_match_birth_dates_private p JOIN credit_sanctions_screening_matches m ON m.id=p.match_id WHERE m.screening_id=$1",[B]);expect(other.rows[0].n).toBe(0);
 },30000);
 test('atomic CTE rolls source back on sidecar failure, owner proof and exact invalidation/rotation/cascade',async()=>{
  activate();
  await pg.exec("ALTER TABLE credit_sanctions_match_birth_dates_private ADD CONSTRAINT synthetic_reject CHECK (false)");
  await expect(crypto.recordMatch(client,args(A,['synthetic']))).rejects.toThrow('unavailable');
  expect((await client.query('SELECT count(*)::int AS n FROM credit_sanctions_screening_matches')).rows[0].n).toBe(0);
  await pg.exec('ALTER TABLE credit_sanctions_match_birth_dates_private DROP CONSTRAINT synthetic_reject');
  mockActivation.dualWrite=false;mockActivation.strictRead=false;
  await crypto.recordMatch(client,args(A,canonical));await crypto.recordMatch(client,args(B,[]));
  expect(await crypto.verify(client,{env:oldEnv,maxRows:1})).toMatchObject({checked:1,complete:false,ready:false,missing:1});
  expect(await crypto.verify(client,{env:oldEnv})).toMatchObject({checked:2,complete:true,ready:false,missing:2});
  expect(await crypto.repairBatch(client,{env:oldEnv,limit:1})).toMatchObject({changed:1});
  expect(await crypto.repairBatch(client,{env:oldEnv})).toMatchObject({changed:1});
  expect(await crypto.verify(client,{env:oldEnv})).toMatchObject({checked:2,ready:true,authenticatedCurrent:2});
  expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:false,authenticatedRetired:2});
  expect(await crypto.repairBatch(client,{env:newEnv,mode:'rotate'})).toMatchObject({changed:2});
  expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:true,authenticatedCurrent:2});
  Object.assign(process.env,newEnv);activate();
  // Same values, different lower bounds are different stored canonical evidence.
  await client.query("UPDATE credit_sanctions_screening_matches SET birth_dates='{{\"\",\"NULL\"},{NULL,\"x,y\"}}'::text[] WHERE screening_id=$1",[A]);
  await expect(svc.getScreeningMatchDetails(client,A)).rejects.toThrow('unavailable');
  expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:false,missing:1});
  expect(await crypto.repairBatch(client,{env:newEnv})).toMatchObject({changed:1});
  const {rows:[a]}=await client.query('SELECT m.id,p.birth_dates_encrypted FROM credit_sanctions_screening_matches m JOIN credit_sanctions_match_birth_dates_private p ON p.match_id=m.id WHERE screening_id=$1',[A]);
  await client.query('UPDATE credit_sanctions_match_birth_dates_private p SET birth_dates_encrypted=$1 FROM credit_sanctions_screening_matches m WHERE p.match_id=m.id AND m.screening_id=$2',[a.birth_dates_encrypted,B]);
  await expect(svc.listScreeningMatches(client,B)).rejects.toThrow('unavailable');
  expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:false,invalid:1});
  await client.query('DELETE FROM oxsteed_credit_sanctions_screenings WHERE id=$1',[B]);
  expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:true,checked:1,orphan:'0'});
  await client.query('UPDATE credit_sanctions_screening_matches SET score=0.1234 WHERE screening_id=$1',[A]);
  expect(await crypto.verify(client,{env:newEnv})).toMatchObject({ready:true});
 },30000);
});
