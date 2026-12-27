'use strict';
// Use the actual BEGIN/COMMIT/ROLLBACK helper; shared mock otherwise
// executes callbacks without PostgreSQL transactions.
jest.unmock('../utils/transaction');
let mockStage=false,mockRead=false,mockEnv;
jest.mock('../security/directQuoteChallengeZipEncryption',()=>{
  const a=jest.requireActual('../security/directQuoteChallengeZipEncryption');
  return {...a,projection:()=>a.projection(mockRead),
    insertChallenge:(client,values)=>a.insertChallenge(client,values,{stage:mockStage,env:mockEnv}),
    authenticateChallengeZip:row=>a.authenticateChallengeZip(row,{stage:mockStage,read:mockRead,env:mockEnv})};
});
jest.mock('../utils/directQuote',()=>({...jest.requireActual('../utils/directQuote'),generateLookupCode:()=> '123456'}));
const fs=require('fs'),path=require('path'),express=require('express'),request=require('supertest');
const {mockQuery,resetMocks}=require('./setup');
const challenge=jest.requireActual('../security/directQuoteChallengeZipEncryption');
const ring=require('../utils/encryptionKeyring');
const director=require('../controllers/directController'),email=require('../utils/email');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const owner=uuid(1),erased=uuid(2),sentinel='00000000-0000-0000-0000-000000000000';
const kek='7'.repeat(64),keys=ring.generateExplicitKeyring({newKekHex:kek,version:'zipold'}),newKeys=ring.generateExplicitKeyring({newKekHex:kek,version:'zipnew'});
const env={OXSTEED_KEK:kek,OXSTEED_DEK_KEYRING:JSON.stringify(keys)};
const rotated={...env,OXSTEED_DEK_KEYRING:JSON.stringify([...keys.map(k=>({...k,status:'retired'})),...newKeys])};
const sample={id:'9007199254740993',quote_request_id:'9223372036854775807',challenge_token:'fixture-token',code_hash:'fixture-hash',zip_code:'02139'};
const shadow=(row,options=env)=>({...row,zip_code_encrypted:challenge.seal(row,options),zip_code_encryption_version:2});
beforeEach(()=>{resetMocks();jest.clearAllMocks();mockStage=false;mockRead=false;mockEnv=env;email.sendEmailOrThrow.mockResolvedValue({success:true});});
test('literal gates OFF, exact bigint/quote/token/hash binding and null/empty semantics',async()=>{
  expect(challenge.STAGE_DIRECT_QUOTE_CHALLENGE_ZIP).toBe(false);
  expect(challenge.READ_DIRECT_QUOTE_CHALLENGE_ZIP).toBe(false);
  expect(challenge.DIRECT_QUOTE_CHALLENGE_ZIP_CUTOVER_APPROVED).toBe(false);
  await expect(challenge.ownerBatch({})).rejects.toMatchObject({code:'direct_quote_challenge_zip_stage_disabled'});
  await expect(require('../scripts/directQuoteChallengeZipEncryption').main([])).rejects.toMatchObject({code:'direct_quote_challenge_zip_stage_disabled'});
  for(const zip of ['','02139','H2X 1A ','〒123-4567']){
    const row={...sample,zip_code:zip},sealed=shadow(row);
    expect(challenge.decrypt(sealed,env)).toBe(zip);
    for(const bad of [{id:'9007199254740994'},{id:Number(sample.id)},{id:'01'},
      {quote_request_id:'1'},{quote_request_id:'9223372036854775808'},{challenge_token:'other'},{code_hash:'other'},
      {zip_code_encryption_version:1},{zip_code_encrypted:null}])
      expect(()=>challenge.decrypt({...sealed,...bad},env)).toThrow();
  }
  expect(()=>challenge.seal({...sample,zip_code:null},env)).toThrow();
  expect(()=>challenge.seal({...sample,zip_code:'x'.repeat(21)},env)).toThrow();
  expect(()=>challenge.seal(sample,{ENCRYPTION_KEY:'a'.repeat(64)})).toThrow();
  const sealed=shadow(sample),p=sealed.zip_code_encrypted.split('.');p[4]=p[4].slice(0,-1)+(p[4].endsWith('A')?'B':'A');
  expect(()=>challenge.decrypt({...sealed,zip_code_encrypted:p.join('.')},env)).toThrow();
});
const mod=process.env.PGLITE_MODULE;
(mod?test:test.skip)('actual PostgreSQL public reference+ZIP/code/token scope, audit ZIP staging, rotated proof/CAS and cascade',async()=>{
  const {PGlite}=require(mod),pg=new PGlite();
  try{
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY,pseudonymized_at timestamptz)');
    const file=n=>fs.readFileSync(path.join(__dirname,'../migrations',n),'utf8');
    await pg.exec(file('374_quote_requests.sql'));
    await pg.exec(file('375_direct_portal.sql').match(/ALTER TABLE quote_requests[\s\S]*?;/)[0]);
    await pg.exec(file('376_direct_public_quote_lookup.sql'));
    await pg.exec(file('717_direct_timestamptz.sql').match(/ALTER TABLE direct_quote_lookup_challenges[\s\S]*?;/)[0]);
    const migration=file('20261227052400_direct_quote_challenge_zip_encryption.sql');await pg.exec(migration);await pg.exec(migration);
    for(const id of [owner,erased,sentinel])await pg.query('INSERT INTO users VALUES($1,NULL)',[id]);
    await pg.query('UPDATE users SET pseudonymized_at=NOW() WHERE id=$1',[erased]);
    const create=async(id,user,zip='02139')=>pg.query(`INSERT INTO quote_requests(id,user_id,public_reference,first_name,last_name,email,
       service_category,service_location,service_zip_code,service_address,details)
       VALUES($1,$2,$3,'Fixture','Customer','synthetic@example.invalid','Cleaning','Fixture City',$4,'Protected fixture address','Fixture detail')`,
       [id,user,'DQ-FIXTURE-'+id,zip]);
    await create(1,owner);await create(2,owner);await create(3,null);await create(4,erased);await create(5,sentinel);
    const queries=[];
    mockQuery.mockImplementation(async(sql,params)=>{queries.push(sql);const r=await pg.query(sql,params);return {...r,rowCount:r.affectedRows??r.rows.length};});
    const app=express();app.use(express.json());
    app.post('/lookup',director.lookupPublicQuote);app.post('/send',director.sendPublicLookupCode);app.post('/verify',director.verifyPublicLookupCode);
    const ref=id=>'DQ-FIXTURE-'+id;
    const send=(id,zip='02139')=>request(app).post('/send').send({referenceId:ref(id),zipCode:zip});
    const verify=(id,token,code='123456',zip='02139')=>request(app).post('/verify').send({referenceId:ref(id),zipCode:zip,challengeToken:token,code});
    const lookup=(id,zip)=>request(app).post('/lookup').send({referenceId:ref(id),zipCode:zip});
    const get=async token=>(await pg.query('SELECT id::text AS exact_id,* FROM direct_quote_lookup_challenges WHERE challenge_token=$1',[token])).rows[0];
    const tx=(_,fn)=>pg.transaction(fn),proof=(mode,extra={})=>challenge.ownerRun({db:pg,transaction:tx,mode,limit:100,env,...extra});
    const publicZip=await lookup(1,'02139');expect(publicZip.status).toBe(200);
    expect(publicZip.body.quote).toMatchObject({serviceZipCode:'02139',verified:false});
    expect(publicZip.body.quote).not.toHaveProperty('serviceAddress');
    expect((await lookup(1,'99999')).status).toBe(404);
    expect((await send(1,'99999')).status).toBe(404);expect(email.sendEmailOrThrow).not.toHaveBeenCalled();
    const legacy=await send(1);expect(legacy.status).toBe(200);
    expect(email.sendEmailOrThrow).toHaveBeenCalledTimes(1);
    const token1=legacy.body.challengeToken;
    expect(await get(token1)).toMatchObject({zip_code:'02139',zip_code_encrypted:null,attempts:0});
    expect((await send(1)).status).toBe(500);expect(email.sendEmailOrThrow).toHaveBeenCalledTimes(1); // existing cooldown response
    expect(legacy.body).not.toHaveProperty('zip_code_encrypted');
    mockStage=true;mockRead=true;
    expect((await verify(2,token1)).status).toBe(404);
    expect((await verify(1,token1,'000000')).status).toBe(400);
    expect((await get(token1)).attempts).toBe(1); // unchanged invalid-code attempt accounting
    expect((await verify(1,token1)).status).toBe(500);
    expect(await get(token1)).toMatchObject({verified_at:null,attempts:1});
    expect(await proof('backfill')).toMatchObject({staged:1,failed:0});
    expect(await proof('verify')).toMatchObject({verified:1,failed:0});
    const issuedShadow=(await get(token1)).zip_code_encrypted;
    await pg.query("UPDATE quote_requests SET service_zip_code='01234' WHERE id=1");
    expect((await verify(1,token1)).status).toBe(404); // current existing ZIP rules
    const verified=await verify(1,token1,'123456','01234');expect(verified.status).toBe(200);
    expect(verified.body.quote).toMatchObject({verified:true,serviceZipCode:'01234',serviceAddress:'Protected fixture address'});
    expect(await get(token1)).toMatchObject({attempts:2,zip_code:'02139',zip_code_encrypted:issuedShadow});
    expect((await verify(1,token1,'123456','01234')).status).toBe(400);
    // Actual bigint allocation on stage writer. Guest issuance remains guest
    // allowed under the exact existing reference+current ZIP check.
    await pg.exec("SELECT setval(pg_get_serial_sequence('direct_quote_lookup_challenges','id'),9007199254740992,false)");
    const issued=await send(2),guest=await send(3);
    expect(issued.status).toBe(200);expect(guest.status).toBe(200);
    const token2=issued.body.challengeToken,token3=guest.body.challengeToken;
    const c2=await get(token2),c3=await get(token3);
    expect(c2.exact_id).toBe('9007199254740992');expect(c3.exact_id).toBe('9007199254740993');
    expect(c2.zip_code_encryption_version).toBe(2);expect(c3.zip_code_encryption_version).toBe(2);
    await pg.query('UPDATE direct_quote_lookup_challenges SET zip_code_encrypted=$1 WHERE challenge_token=$2',[c3.zip_code_encrypted,token2]);
    expect((await verify(2,token2)).status).toBe(500);expect(await get(token2)).toMatchObject({attempts:0,verified_at:null});
    await pg.query('UPDATE direct_quote_lookup_challenges SET zip_code_encrypted=$1 WHERE challenge_token=$2',[c2.zip_code_encrypted,token2]);
    expect((await verify(2,token2)).status).toBe(200);
    expect((await verify(3,token3)).status).toBe(200);
    expect(await proof('verify')).toMatchObject({verified:2,erasedBlocked:1,failed:0});
    expect(await proof('verify',{env:rotated})).toMatchObject({activeKeyMismatch:2,erasedBlocked:1});
    expect(await proof('rotate',{env:rotated})).toMatchObject({rotated:2,erasedBlocked:1,failed:0});
    expect(await proof('verify',{env:rotated})).toMatchObject({verified:2,erasedBlocked:1});
    // Historical empty ZIP, legacy alteration, wrong ownership and CAS.
    await pg.query("INSERT INTO direct_quote_lookup_challenges(id,quote_request_id,challenge_token,code_hash,zip_code,email_address,code_expires_at) VALUES(10,2,'empty','hash','','synthetic@example.invalid',NOW())");
    await pg.query("UPDATE direct_quote_lookup_challenges SET zip_code='23456' WHERE challenge_token=$1",[token2]);
    expect((await get(token2)).zip_code_encrypted).toBeNull();
    for(const [id,quote] of [[11,4],[12,5],[13,3]])
      await pg.query("INSERT INTO direct_quote_lookup_challenges(id,quote_request_id,challenge_token,code_hash,zip_code,email_address,code_expires_at) VALUES($1,$2,$3,'hash','12345','synthetic@example.invalid',NOW())",[id,quote,'blocked-'+id]);
    expect(await proof('backfill',{env:rotated})).toMatchObject({staged:2,erasedBlocked:3,failed:0});
    expect(challenge.decrypt({...await get('empty'),id:'10',quote_request_id:'2'},rotated)).toBe('');
    await pg.query("INSERT INTO direct_quote_lookup_challenges(id,quote_request_id,challenge_token,code_hash,zip_code,email_address,code_expires_at) VALUES(14,2,'race','hash','12345','synthetic@example.invalid',NOW())");
    const raceTx=(_,fn)=>pg.transaction(async client=>fn({query:async(sql,params)=>{
      if(/UPDATE direct_quote_lookup_challenges SET zip_code_encrypted/.test(sql))
        await client.query("UPDATE direct_quote_lookup_challenges SET zip_code='99999' WHERE id=14");
      return client.query(sql,params);
    }}));
    expect(await proof('backfill',{env:rotated,transaction:raceTx})).toMatchObject({failed:1,staged:0,erasedBlocked:3});
    expect(await get('race')).toMatchObject({zip_code:'12345',zip_code_encrypted:null});
    // Stage writer failure rolls back prior-challenge invalidation inside
    // issuance transaction and does not send a code.
    await create(6,owner);
    await pg.query("INSERT INTO direct_quote_lookup_challenges(id,quote_request_id,challenge_token,code_hash,zip_code,email_address,code_expires_at,created_at) VALUES(15,6,'old-active','hash','02139','synthetic@example.invalid',NOW()+INTERVAL '10 minutes',NOW()-INTERVAL '2 minutes')");
    const oldActive=await get('old-active'),emailCalls=email.sendEmailOrThrow.mock.calls.length;
    mockEnv={ENCRYPTION_KEY:'a'.repeat(64)};
    expect((await send(6)).status).toBe(500);
    expect(email.sendEmailOrThrow).toHaveBeenCalledTimes(emailCalls);
    expect(String((await get('old-active')).code_expires_at)).toBe(String(oldActive.code_expires_at));
    expect((await pg.query('SELECT count(*)::int AS n FROM direct_quote_lookup_challenges WHERE quote_request_id=6')).rows[0].n).toBe(1);
    mockEnv=rotated;
    // Nonpositive historical ID cannot silently disappear from proof.
    await pg.query("INSERT INTO direct_quote_lookup_challenges(id,quote_request_id,challenge_token,code_hash,zip_code,email_address,code_expires_at) VALUES(-1,6,'negative','hash','02139','synthetic@example.invalid',NOW())");
    expect(await proof('verify',{env:rotated})).toMatchObject({nonpositiveIdBlocked:'1'});
    await pg.query('DELETE FROM quote_requests WHERE id=2');expect(await get(token2)).toBeUndefined();
    const strictReads=queries.filter(sql=>/FROM direct_quote_lookup_challenges\s+WHERE challenge_token/.test(sql)&&sql.includes('zip_code_encrypted'));
    expect(strictReads.length).toBeGreaterThan(0);
    expect(strictReads.every(sql=>!/[,\s]zip_code[,\s]/.test(sql))).toBe(true);
  }finally{await pg.close();}
},60000);
