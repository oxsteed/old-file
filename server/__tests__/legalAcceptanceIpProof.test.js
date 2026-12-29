'use strict';
const fs=require('node:fs'),path=require('node:path');
const {mockQuery}=require('./setup');
const stage=require('../security/legalAcceptanceIpProof');
const activation=require('../security/legalAcceptanceIpActivation');
const controller=require('../controllers/legalDocumentsController');
const store=require('../services/legalSignatureStore');
const keyring=require('../utils/encryptionKeyring');
const {assertSignatureAuditAvailable,auditMirrorProtected,freshAcceptanceSchemaReady}=require('../security/legalSignatureFields');
const PGLITE_MODULE=process.env.LEGAL_ACCEPTANCE_IP_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const doc='00000000-0000-4000-8000-000000000333',doc2='00000000-0000-4000-8000-000000000334';
const id='00000000-0000-4000-8000-000000000444',id2='00000000-0000-4000-8000-000000000445';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227054000_legal_acceptance_ip_proof_shadow.sql';
const base={id,user_id:owner,document_id:doc,document_type:null,version_number:1,
  accepted_at:'1767225600.123456',accepted_at_type:'timestamp without time zone',
  created_at:null,created_at_type:'timestamp with time zone',
  signature_timestamp:null,signature_timestamp_type:'timestamp without time zone',
  signature_first_name:'  Historical Ω  ',signature_last_name:null,first_name:'Modern',last_name:'',
  user_agent:null,ip_address:null};
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
test('permanent blockers, proof-only gate, no writer/strict reader or generic rotation claim',async()=>{
  expect(activation).toEqual({ownerMaintenance:false});expect(Object.isFrozen(activation)).toBe(true);
  expect(stage.activationReady()).toBe(false);expect(auditMirrorProtected()).toBe(false);expect(freshAcceptanceSchemaReady()).toBe(false);
  const pool={connect:jest.fn()};
  for(const mode of ['verify','apply','rotate'])await expect(stage.runOwnerMaintenance({pool,mode})).rejects.toThrow();
  expect(pool.connect).not.toHaveBeenCalled();expect(()=>assertSignatureAuditAvailable()).not.toThrow();
  const reg=require('../security/dataClassificationRegistry.json');
  expect(reg.tables['public.user_legal_acceptances'].ip_address[1]).toBe('plaintext-debt');
  expect(reg.tables['public.legal_acceptance_ip_private'].ip_address_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.legal_acceptance_ip_private')).toBe(false);
});
test.each([null,'','  ','2001:db8::7','a'.repeat(64),'opaque\n🧪'])('exact nullable historical IP %j',ip_address=>{
  const keys=stage.testOnly.prepareKeys(env),row={...base,ip_address};
  const cipher=stage.testOnly.encode(row,keys);
  expect(stage.testOnly.read(row,cipher,keys)).toMatchObject({value:ip_address,current:true});
  for(const changed of [{id:id2},{user_id:other},{document_id:doc2},{document_type:'terms_of_service'},{version_number:2},
    {accepted_at:'1767225600.123457'},{accepted_at_type:'timestamp with time zone'},{created_at:'1767225600.123456'},
    {signature_timestamp:'1767225600.000000'},{signature_first_name:'Different'},{signature_last_name:''},
    {first_name:'Different'},{last_name:null},{user_agent:''}]){
    expect(()=>stage.testOnly.read({...row,...changed},cipher,keys)).toThrow();
  }
});
test('ownerless, unknown legal identity and oversize source fail closed',()=>{
  const keys=stage.testOnly.prepareKeys(env);
  for(const changed of [{user_id:null},{document_id:null},{version_number:null},{ip_address:'x'.repeat(65537)},{accepted_at:'Infinity'}]){
    expect(()=>stage.testOnly.encode({...base,...changed},keys)).toThrow();
  }
});
(PGLITE_MODULE?test:test.skip)('canonical retained acceptance proof, actual fresh insert blocker and authorized history/reaccept mirror preserved',async()=>{
  const {PGlite}=require(PGLITE_MODULE);const pg=new PGlite();
  let failShadow=false;
  const client={query:async(sql,args)=>{
    if(failShadow&&sql.startsWith('INSERT INTO public.legal_acceptance_ip_private'))throw Error('synthetic proof transaction failure');
    const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};
  }};
  const db={query:client.query,connect:async()=>({...client,release(){}})};
  const count=async table=>(await pg.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  try{
    await pg.exec('CREATE TABLE users(id UUID PRIMARY KEY,is_active BOOLEAN DEFAULT TRUE,deleted_at TIMESTAMPTZ)');
    await pg.query('INSERT INTO users(id) VALUES($1),($2)',[owner,other]);
    await pg.exec(load('145_legal_documents.sql'));
    await pg.query("INSERT INTO legal_documents(id,category,title,current_content) VALUES($1,'terms_of_service','Synthetic','Fixture'),($2,'privacy_policy','Synthetic','Fixture')",[doc,doc2]);
    await pg.query(`INSERT INTO user_legal_acceptances(id,user_id,document_id,version_number,signature_first_name,signature_last_name,accepted_at,signature_timestamp,ip_address,cannot_delete_until)
      VALUES($1,$2,$3,1,'  Historical Ω  ',NULL,'2026-01-01 12:00:00.123456','2026-01-01 12:00:00.654321','2001:db8::7','2099-01-01')`,[id,owner,doc]);
    await pg.exec(load('162_user_legal_acceptances.sql'));await pg.exec(load('587_legal_acceptance_type_columns.sql'));
    await pg.exec(load('20261227034800_user_legal_acceptance_signature_encryption.sql'));
    await pg.query(`INSERT INTO user_legal_acceptances(id,user_id,document_id,document_type,version_number,first_name,last_name,signature_first_name,signature_last_name,
      ip_address,accepted_at,deleted_at,cannot_delete_until) VALUES($1,$2,$3,'contractor_agreement',1,'Modern','Fixture','Old','',NULL,'2026-01-02',NOW(),'2099-02-01')`,[id2,other,doc2]);
    await pg.exec(load('146_legal_document_sections.sql'));await pg.exec(load('148_legal_audit_log.sql'));
    await pg.exec(load('588_legal_audit_log_reconcile.sql'));
    await pg.exec(load(migration));await pg.exec(load(migration));
    const source=async()=>(await pg.query('SELECT * FROM user_legal_acceptances ORDER BY id')).rows;
    const original=await source();
    await expect(store.insertAcceptance(db,{userId:owner,documentType:'contractor_agreement',versionNumber:1,firstName:'Synthetic',lastName:'Fixture',ipAddress:null,userAgent:null},{dualWrite:false}))
      .rejects.toMatchObject({code:'23502',column:'document_id'});
    expect(await source()).toEqual(original);
    expect(await stage.testOnly.verify(client,{env,maxRows:1})).toMatchObject({complete:false,coverageComplete:false,activationReady:false});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:2,coverageComplete:false,activationReady:false});
    failShadow=true;await expect(stage.testOnly.repairBatch(client,{env})).rejects.toThrow();expect(await count('legal_acceptance_ip_private')).toBe(0);
    failShadow=false;expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:2});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false,authenticatedCurrent:2});
    expect(await source()).toEqual(original);
    const get=async selected=>(await pg.query(`SELECT w.id::text AS id,w.user_id::text AS user_id,w.document_id::text AS document_id,w.document_type,w.version_number,
      w.first_name,w.last_name,w.signature_first_name,w.signature_last_name,w.ip_address,w.user_agent,
      extract(epoch FROM w.accepted_at)::text AS accepted_at,pg_typeof(w.accepted_at)::text AS accepted_at_type,
      extract(epoch FROM w.created_at)::text AS created_at,pg_typeof(w.created_at)::text AS created_at_type,
      extract(epoch FROM w.signature_timestamp)::text AS signature_timestamp,pg_typeof(w.signature_timestamp)::text AS signature_timestamp_type,
      p.ip_address_encrypted FROM user_legal_acceptances w LEFT JOIN legal_acceptance_ip_private p ON p.acceptance_id=w.id WHERE w.id=$1`,[selected])).rows[0];
    const a=await get(id),b=await get(id2),keys=stage.testOnly.prepareKeys(env);
    expect(stage.testOnly.read(a,a.ip_address_encrypted,keys).value).toBe('2001:db8::7');
    expect(stage.testOnly.read(b,b.ip_address_encrypted,keys).value).toBeNull();
    const retiredRing={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};
    retiredRing.activeByPurpose.set('identity',keys.ring.keys.get('identity-bootstrap-1'));
    const context={purpose:'identity',table:'legal_acceptance_ip_private',column:'ip_address_encrypted',
      rowId:JSON.stringify(['legal-acceptance-ip-proof-v1',a.id,a.user_id,a.document_id,a.document_type,a.version_number,
        ['accepted_at','created_at','signature_timestamp'].map(k=>[k,a[k+'_type'],a[k]]),
        ['signature_first_name','signature_last_name','first_name','last_name','user_agent'].map(k=>[k,a[k]])])};
    const retired=keyring._internals.encryptWithKeyring(retiredRing,'legal-acceptance-ip:v1:'+JSON.stringify(a.ip_address),context);
    await pg.query('UPDATE legal_acceptance_ip_private SET ip_address_encrypted=$1 WHERE acceptance_id=$2',[retired,id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    await pg.exec("SET TIME ZONE 'Asia/Tokyo'");
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false});
    await pg.exec("SET TIME ZONE 'UTC'");
    expect(await source()).toEqual(original);
    // Actual controller history scoped to authenticated subject; revoked row hidden.
    mockQuery.mockImplementation(client.query);
    const next=jest.fn(),r=response();await controller.getUserAcceptances({user:{id:owner},query:{}},r,next);
    expect(next).not.toHaveBeenCalled();expect(r.json.mock.calls[0][0].acceptances).toHaveLength(1);
    expect(r.json.mock.calls[0][0].acceptances[0]).toMatchObject({id,ipAddress:'2001:db8::7'});
    const denied=response();await controller.getUserAcceptances({query:{}},denied,next);expect(next.mock.calls.at(-1)[0].statusCode).toBe(401);
    const otherView=response();await controller.getUserAcceptances({user:{id:other},query:{}},otherView,next);expect(otherView.json.mock.calls[0][0].acceptances).toHaveLength(0);
    // Simulate actual existing route re-acceptance on revoked row; no source or
    // signature/schema behavior is modified by the proof-only shadow.
    const re=response(),errors=jest.fn();await controller.recordAcceptance({user:{id:other,role:'user'},params:{documentType:'contractor_agreement'},
      body:{firstName:'New',lastName:'Fixture',versionNumber:1},ip:'192.0.2.7',get:()=> 'fixture-agent'},re,errors);
    expect(errors).not.toHaveBeenCalled();expect(re.status).toHaveBeenCalledWith(201);
    expect((await get(id2)).ip_address_encrypted).toBeNull();
    const restored=(await source())[1];expect(restored.document_id).toBe(doc2);expect(restored.signature_first_name).toBe('Old');
    expect(restored.signature_last_name).toBe('');expect(restored.cannot_delete_until).toEqual(original[1].cannot_delete_until);
    expect(restored.ip_address).toBe('192.0.2.7');
    const audit=(await pg.query('SELECT ip_address,metadata,resource_id FROM legal_audit_log')).rows;
    expect(audit).toHaveLength(1);expect(audit[0]).toMatchObject({ip_address:'192.0.2.7',resource_id:id2,metadata:{firstName:'New',lastName:'Fixture'}});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:1,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    await pg.query('UPDATE user_legal_acceptances SET deleted_at=NOW() WHERE id=$1',[id2]);expect((await get(id2)).ip_address_encrypted).not.toBeNull();
    await pg.query('UPDATE legal_acceptance_ip_private SET ip_address_encrypted=$1 WHERE acceptance_id=$2',[retired,id2]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({invalid:1,coverageComplete:false,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({invalid:1,changed:0});
    await pg.query('DELETE FROM user_legal_acceptances WHERE id=$1',[id]);expect(await count('legal_acceptance_ip_private')).toBe(1);
    expect(await count('legal_audit_log')).toBe(1);
    // Hypothetical legacy nullable owner (never guessed or restored).
    await pg.exec('ALTER TABLE user_legal_acceptances ALTER COLUMN user_id DROP NOT NULL');
    await pg.query('UPDATE user_legal_acceptances SET user_id=NULL WHERE id=$1',[id2]);
    expect((await get(id2)).ip_address_encrypted).toBeNull();
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ownerless:1,coverageComplete:false,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({invalid:1,changed:0});
    expect(await count('legal_audit_log')).toBe(1);
  }finally{await pg.close();}
},30000);
(PGLITE_MODULE?test:test.skip)('162-only alternative never attaches incompatible invalidation trigger and proof refuses unknown context',async()=>{
  const {PGlite}=require(PGLITE_MODULE);const pg=new PGlite();
  try{
    await pg.exec('CREATE TABLE users(id uuid PRIMARY KEY)');
    await pg.exec(load('162_user_legal_acceptances.sql'));await pg.exec(load(migration));
    await pg.query('INSERT INTO users VALUES($1)',[owner]);
    const result=await pg.query("INSERT INTO user_legal_acceptances(user_id,document_type,version_number,first_name,last_name) VALUES($1,'fixture',1,'Synthetic','Fixture') RETURNING id",[owner]);
    await pg.query("UPDATE user_legal_acceptances SET first_name='Changed' WHERE id=$1",[result.rows[0].id]);
    await expect(stage.testOnly.verify({query:(sql,args)=>pg.query(sql,args)},{env})).rejects.toThrow('Legal acceptance IP encryption unavailable');
  }finally{await pg.close();}
},30000);
