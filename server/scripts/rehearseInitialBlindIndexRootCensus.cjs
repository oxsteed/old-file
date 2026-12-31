'use strict';
// Disposable private PostgreSQL or in-memory PGlite only. Never takes a DSN.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {COLUMNS,GENERATION_COLUMNS,censusInitialBlindIndexRoot:census}=require('./initialBlindIndexRootCensus.cjs');
async function fixture(){
 if(process.argv.length===2){
  const modulePath=process.env.PGLITE_TEST_MODULE;
  assert(modulePath&&path.isAbsolute(modulePath));
  return new (require(modulePath).PGlite)();
 }
 assert(process.argv.length===4&&process.argv[2]==='--native-socket');
 const p=process.argv[3];
 assert(/^\/tmp\/oxsteed-contact-missing-pair\.[A-Za-z0-9]+$/.test(p));
 for(const d of [p,path.join(p,'data')]){
  const st=fs.lstatSync(d);assert(st.isDirectory()&&!st.isSymbolicLink()&&st.uid===process.getuid()&&(st.mode&0o077)===0);
 }
 const socket=fs.lstatSync(path.join(p,'.s.PGSQL.5432'));assert(socket.isSocket()&&socket.uid===process.getuid());
 const {Client}=require('pg');
 const c=new Client({host:p,port:5432,user:'synthetic',database:'initial_blind_index_census_test',ssl:false,connectionTimeoutMillis:5000});
 await c.connect();
 try{
  const {rows:[r]}=await c.query(`SELECT current_database() AS db,current_user AS usr,
 current_setting('data_directory') AS data_dir,current_setting('listen_addresses') AS listen,
 current_setting('server_version_num')::int AS version`);
  assert(r.db==='initial_blind_index_census_test'&&r.usr==='synthetic'&&fs.realpathSync(r.data_dir)===fs.realpathSync(path.join(p,'data'))
   &&r.listen===''&&r.version>=160000&&r.version<170000);
  return {query:(...args)=>c.query(...args),exec:sql=>c.query(sql),close:()=>c.end()};
 }catch(e){await c.end();throw e;}
}
(async()=>{
 const db=await fixture();
 try{
  const groups=new Map();
  for(const item of [...COLUMNS,...GENERATION_COLUMNS]){const a=item.split('.'),c=a.pop(),t=a.join('.');if(!groups.has(t))groups.set(t,[]);groups.get(t).push(c);}
  for(const [t,cols] of groups)await db.exec('CREATE TABLE '+t+'('+cols.map(c=>c+' text').join(',')+')');
  await db.exec("CREATE TABLE public._migrations(filename text,status text,checksum text); INSERT INTO public._migrations VALUES ('00001_fixture.sql','applied','"+'a'.repeat(64)+"')");
  const identity=(await db.query('SELECT current_database() AS db,current_user AS role')).rows[0];
  const expectedScope={databaseName:identity.db,roleName:identity.role,schemaMigrationCount:1,
   migrationCatalogSha256:crypto.createHash('sha256').update(JSON.stringify([['00001_fixture.sql','applied','a'.repeat(64)]])).digest('hex')};
  async function run(){
   await db.exec('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL row_security=off');
   try{const r=await census(db,expectedScope);await db.exec('COMMIT');return r;}
   catch(e){await db.exec('ROLLBACK');throw e;}
  }
  const empty=await run();assert.equal(empty.databaseEmptyOfReviewedMaterial,true);assert.equal(empty.productionAuthorized,false);
  await db.exec("INSERT INTO public.users(email_blind_index) VALUES ('synthetic')");
  const present=await run();assert.equal(present.nonNullIndexes,1);assert.equal(present.databaseEmptyOfReviewedMaterial,false);
  await db.exec("DELETE FROM public.users; INSERT INTO public.support_ai_reply_drafts(source_content_index_generation) VALUES ('synthetic')");
  const generation=await run();assert.equal(generation.nonNullGenerationMetadata,1);assert.equal(generation.nonEmptyEvidenceTables,1);
  await db.exec('DELETE FROM public.support_ai_reply_drafts; ALTER TABLE public.users ADD COLUMN new_blind_index text');
  await assert.rejects(run(),{code:'initial_blind_index_census_refused'});
  await db.exec('ALTER TABLE public.users DROP COLUMN new_blind_index; ALTER TABLE public.users DROP COLUMN phone_blind_index');
  await assert.rejects(run(),{code:'initial_blind_index_census_refused'});
  console.log('PASS initial root exact catalog/count SQL; unexpected/missing columns, persisted index and generation evidence refused; synthetic only');
 }finally{await db.close();}
})().catch(()=>{console.error('Isolated initial blind index root census rehearsal refused');process.exitCode=1;});
