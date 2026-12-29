'use strict';
const fs=require('node:fs'),path=require('node:path');
const stage=require('../security/customerPolicyIpProof');
const activation=require('../security/customerPolicyIpActivation');
const keyring=require('../utils/encryptionKeyring');
const PGLITE_MODULE=process.env.CUSTOMER_POLICY_IP_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',other='00000000-0000-4000-8000-000000000222';
const policy='00000000-0000-4000-8000-000000000333',policy2='00000000-0000-4000-8000-000000000334';
const id='00000000-0000-4000-8000-000000000444',id2='00000000-0000-4000-8000-000000000445';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227054400_customer_policy_acceptance_ip_proof.sql';
const base={id,customer_id:owner,policy_id:policy,accepted_at:'1767225600.123456',accepted_at_type:'timestamp with time zone',
  created_at:null,created_at_type:'timestamp with time zone',user_agent:null,ip_address:null};
test('dormant consumer census, proof-only frozen gate, no production apply or rotation',async()=>{
  expect(activation).toEqual({ownerMaintenance:false});expect(Object.isFrozen(activation)).toBe(true);
  expect(stage.activationReady()).toBe(false);
  const pool={connect:jest.fn()};
  for(const mode of ['verify','apply','rotate'])await expect(stage.runOwnerMaintenance({pool,mode})).rejects.toThrow();
  expect(pool.connect).not.toHaveBeenCalled();
  const r=require('../security/dataClassificationRegistry.json');
  expect(r.tables['public.customer_policy_acceptance'].ip_address[1]).toBe('plaintext-debt');
  expect(r.tables['public.customer_policy_ip_private'].ip_address_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.customer_policy_ip_private')).toBe(false);
  const root=path.join(__dirname,'..'),consumers=[];
  function walk(folder){if(!fs.existsSync(folder))return;for(const e of fs.readdirSync(folder,{withFileTypes:true})){
    const file=path.join(folder,e.name);if(e.isDirectory())walk(file);
    else if(/\.(js|cjs|mjs|ts)$/.test(file)&&/\bcustomer_policy_acceptance\b/i.test(fs.readFileSync(file,'utf8')))consumers.push(path.relative(root,file));
  }}
  for(const d of ['controllers','services','security','routes','jobs','workers','models','growth'])walk(path.join(root,d));
  expect(consumers).toEqual(['security/customerPolicyIpProof.js']);
});
test.each([null,'','  ','2001:db8::7','a'.repeat(64),'opaque\n🧪'])('exact nullable opaque retained IP %j',ip_address=>{
  const keys=stage.testOnly.prepareKeys(env),row={...base,ip_address};
  const cipher=stage.testOnly.encode(row,keys);
  expect(stage.testOnly.read(row,cipher,keys)).toMatchObject({value:ip_address,current:true});
  for(const changed of [{id:id2},{customer_id:other},{policy_id:policy2},{accepted_at:'1767225600.123457'},{created_at:'1767225600.000000'},{user_agent:''}]){
    expect(()=>stage.testOnly.read({...row,...changed},cipher,keys)).toThrow();
  }
});
(PGLITE_MODULE?test:test.skip)('canonical dormant policy evidence: exact independent binding, complete proof, retired rotation, source mutation and policy cascade',async()=>{
  const {PGlite}=require(PGLITE_MODULE);const pg=new PGlite();
  const client={query:(sql,args)=>pg.query(sql,args)};
  const count=async table=>(await pg.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  try{
    await pg.exec('CREATE TABLE users(id UUID PRIMARY KEY);CREATE TABLE businesses(id integer PRIMARY KEY);CREATE TABLE business_services(id integer PRIMARY KEY)');
    await pg.query('INSERT INTO users VALUES($1),($2)',[owner,other]);await pg.exec('INSERT INTO businesses VALUES(1)');
    await pg.exec(load('229_business_policies.sql'));
    await pg.query(`INSERT INTO business_service_policies(id,business_id,policy_type,title,content,version,created_by_id)
      VALUES($1,1,'customer_agreement','Synthetic','Fixture',1,$3),($2,1,'privacy','Synthetic','Fixture',1,$3)`,[policy,policy2,owner]);
    await pg.query(`INSERT INTO customer_policy_acceptance(id,customer_id,policy_id,accepted_at,created_at,ip_address,user_agent)
      VALUES($1,$3,$4,'2026-01-01 12:00:00.123456+00',NULL,'2001:db8::7','fixture'),($2,$5,$6,'2026-01-02 12:00:00.654321+00',NOW(),NULL,NULL)`,[id,id2,owner,policy,other,policy2]);
    const original=(await pg.query('SELECT * FROM customer_policy_acceptance ORDER BY id')).rows;
    await pg.exec(load(migration));await pg.exec(load(migration));
    expect(await stage.testOnly.verify(client,{env,maxRows:1})).toMatchObject({complete:false,coverageComplete:false,activationReady:false});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:2,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:2});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false,authenticatedCurrent:2});
    expect((await pg.query('SELECT * FROM customer_policy_acceptance ORDER BY id')).rows).toEqual(original);
    const get=async selected=>(await pg.query(`SELECT w.id::text AS id,w.customer_id::text AS customer_id,w.policy_id::text AS policy_id,w.ip_address,w.user_agent,
      extract(epoch FROM w.accepted_at)::text AS accepted_at,pg_typeof(w.accepted_at)::text AS accepted_at_type,
      extract(epoch FROM w.created_at)::text AS created_at,pg_typeof(w.created_at)::text AS created_at_type,
      p.ip_address_encrypted FROM customer_policy_acceptance w LEFT JOIN customer_policy_ip_private p ON p.acceptance_id=w.id WHERE w.id=$1`,[selected])).rows[0];
    const a=await get(id),b=await get(id2),keys=stage.testOnly.prepareKeys(env);
    expect(stage.testOnly.read(a,a.ip_address_encrypted,keys).value).toBe('2001:db8::7');
    expect(stage.testOnly.read(b,b.ip_address_encrypted,keys).value).toBeNull();
    const ring={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};ring.activeByPurpose.set('identity',keys.ring.keys.get('identity-bootstrap-1'));
    const retired=keyring._internals.encryptWithKeyring(ring,'customer-policy-ip:v1:'+JSON.stringify(a.ip_address),
      {purpose:'identity',table:'customer_policy_ip_private',column:'ip_address_encrypted',
        rowId:JSON.stringify(['customer-policy-ip-proof-v1',a.id,a.customer_id,a.policy_id,
          ['accepted_at','created_at'].map(k=>[k,a[k+'_type'],a[k]]),a.user_agent])});
    await pg.query('UPDATE customer_policy_ip_private SET ip_address_encrypted=$1 WHERE acceptance_id=$2',[retired,id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    await pg.exec("SET TIME ZONE 'Asia/Tokyo'");expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false});
    // A mutable present-day policy is deliberately NOT treated as historic accepted content.
    await pg.query("UPDATE business_service_policies SET content='New fixture',version=2 WHERE id=$1",[policy]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({coverageComplete:true,activationReady:false});
    // Historical acceptance source changes invalidate only shadow.
    await pg.query("UPDATE customer_policy_acceptance SET accepted_at=accepted_at+interval '1 microsecond' WHERE id=$1",[id]);
    expect((await get(id)).ip_address_encrypted).toBeNull();expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    await pg.query('UPDATE customer_policy_ip_private SET ip_address_encrypted=$1 WHERE acceptance_id=$2',[retired,id2]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({invalid:1,coverageComplete:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({invalid:1,changed:0});
    await pg.query('DELETE FROM business_service_policies WHERE id=$1',[policy2]);
    expect(await count('customer_policy_acceptance')).toBe(1);expect(await count('customer_policy_ip_private')).toBe(1);
    await pg.exec('ALTER TABLE customer_policy_acceptance ALTER COLUMN customer_id DROP NOT NULL');
    await pg.query('UPDATE customer_policy_acceptance SET customer_id=NULL WHERE id=$1',[id]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ownerless:1,coverageComplete:false,activationReady:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({invalid:1,changed:0});
  }finally{await pg.close();}
},30000);
