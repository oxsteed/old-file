'use strict';
process.env.ACCESS_TOOL_OWNER_ENFORCEMENT='off';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
jest.mock('../security/toolTermsIpActivation',()=>({dualWrite:false,ownerMaintenance:false}));
jest.mock('../utils/toolRentalNotifications',()=>({notifyRental:jest.fn().mockResolvedValue(undefined),notifyRentalCounterparty:jest.fn()}));
jest.mock('../services/bookingEmailService',()=>({sendBookingConfirmation:jest.fn()}));
jest.mock('../growth/emit',()=>({emitDomainEvent:jest.fn().mockResolvedValue(undefined),commerceEventProps:jest.fn(x=>x)}));
const activation=require('../security/toolTermsIpActivation');
const stage=require('../security/toolTermsIpEncryption');
const terms=require('../controllers/termsController');
const bookings=require('../controllers/toolBookingsController');
const keyring=require('../utils/encryptionKeyring');
const {hashIP}=require('../utils/encryption');
const PGLITE_MODULE=process.env.TOOL_TERMS_IP_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',customer='00000000-0000-4000-8000-000000000222',stranger='00000000-0000-4000-8000-000000000333';
const kek='71'.repeat(32),legacy='72'.repeat(32);
const fixture=keyring.generateExplicitKeyring({newKekHex:kek,oldEncryptionKeyHex:legacy});
const env={OXSTEED_KEK:kek,ENCRYPTION_KEY:legacy,OXSTEED_DEK_KEYRING:JSON.stringify(fixture)};
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227054800_tool_terms_ip_evidence.sql';
const base={id:'9007199254740993',user_id:customer,booking_id:'9007199254740992',user_role:'customer',terms_version:'peer-rental-v1',
  accepted_at:'1767225600.123456',accepted_at_type:'timestamp without time zone',user_agent:null,ip_address:null,roleMatched:true};
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
test('literal gates and exact old forms, no extra connection or transaction when off',async()=>{
  const actual=jest.requireActual('../security/toolTermsIpActivation');
  expect(actual).toEqual({dualWrite:false,ownerMaintenance:false});expect(Object.isFrozen(actual)).toBe(true);
  const db={query:jest.fn(),connect:jest.fn()},explicit=[1,owner,'owner','1.1','hash','agent'],booking=[1,customer,'peer-rental-v1'];
  await stage.insertToolTerms(db,'explicit',explicit);await stage.insertToolTerms(db,'booking',booking);
  expect(db.query.mock.calls).toEqual([
    ['INSERT INTO tool_rental_terms_acceptance\n       (booking_id, user_id, user_role, terms_version, ip_address, user_agent)\n       VALUES ($1, $2, $3, $4, $5, $6)\n       RETURNING id, accepted_at, user_role',explicit],
    ["INSERT INTO tool_rental_terms_acceptance (booking_id, user_id, user_role, terms_version)\n       VALUES ($1, $2, 'customer', $3)\n       ON CONFLICT (booking_id, user_id) DO NOTHING",booking]
  ]);
  await expect(stage.runOwnerMaintenance({pool:db})).rejects.toThrow();expect(db.connect).not.toHaveBeenCalled();
  const r=require('../security/dataClassificationRegistry.json');
  expect(r.tables['public.tool_rental_terms_acceptance'].ip_address[1]).toBe('plaintext-debt');
  expect(r.tables['public.tool_terms_ip_private'].ip_address_encrypted[1]).toBe('encrypted');
  expect(require('../security/encryptedColumns').ENCRYPTED_COLUMNS.some(c=>c.table==='public.tool_terms_ip_private')).toBe(false);
});
test.each([null,'','  ','2001:db8::7','a'.repeat(64),'opaque\n🧪'])('exact nullable IP and separate role/version/booking binding %j',ip_address=>{
  const keys=stage.prepareKeys(env),row={...base,ip_address};
  const cipher=stage.testOnly.encode(row,keys);
  expect(stage.testOnly.read(row,cipher,keys)).toMatchObject({value:ip_address,current:true});
  for(const changed of [{id:'9007199254740992'},{user_id:owner},{booking_id:'9007199254740991'},{user_role:'owner'},{terms_version:'1.1'},
    {accepted_at:null},{accepted_at_type:'timestamp with time zone'},{user_agent:''},{roleMatched:false}]){
    expect(()=>stage.testOnly.read({...row,...changed},cipher,keys)).toThrow();
  }
});
test('single actual writer helper and reviewed runtime references',()=>{
  const root=path.join(__dirname,'..'),writers=[];
  function walk(dir){if(!fs.existsSync(dir))return;for(const e of fs.readdirSync(dir,{withFileTypes:true})){
    const f=path.join(dir,e.name);if(e.isDirectory())walk(f);
    else if(/\.(js|cjs|mjs|ts)$/.test(f)&&/INSERT\s+INTO\s+(?:public\.)?tool_rental_terms_acceptance\b/i.test(fs.readFileSync(f,'utf8')))writers.push(path.relative(root,f));
  }}
  for(const dir of ['controllers','routes','services','jobs','security','models','workers'])walk(path.join(root,dir));
  expect(writers).toEqual(['security/toolTermsIpEncryption.js']);
  const explicit=fs.readFileSync(path.join(root,'controllers/termsController.js'),'utf8'),booking=fs.readFileSync(path.join(root,'controllers/toolBookingsController.js'),'utf8');
  expect(explicit).toMatch(/insertToolTerms\(db, 'explicit'/);expect(booking).toMatch(/insertToolTerms\(client, 'booking'/);
});
(PGLITE_MODULE?test:test.skip)('canonical actual createBooking and explicit owner acceptance: stage atomic rollback, no null capture, exact proof/role/cascade',async()=>{
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  let inject=false;
  const toolRow={id:1,owner_id:owner,name:'Synthetic tool',daily_rate:10,is_available:true,moderation_hold:false,pickup_only:true,delivery_available:false,
    owner_payment_configured:true,equipment_version:1,currency:'USD',owner_custom_terms:'Fixture rule',owner_custom_terms_hash:'a'.repeat(64)};
  const client={query:async(sql,args)=>{
    if(inject&&sql.startsWith('INSERT INTO public.tool_terms_ip_private'))throw Error('synthetic shadow failure');
    // Isolated synthetic fixture for unrelated availability/owner setup
    // checks; actual booking, transaction and acceptance DDL/queries below.
    if(/FROM tool_rentals tr\s+JOIN users owner/.test(sql))return {rows:[toolRow]};
    if(/SELECT equipment_version,is_available/.test(sql))return {rows:[toolRow]};
    if(/pg_advisory_xact_lock/.test(sql)||/UPDATE tool_rentals_bookings b\s+SET status = 'expired'/.test(sql)||
      /tool_rental_maintenance_events|tool_rental_damage_claims/.test(sql))return {rows:[]};
    const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};
  },release:jest.fn()};
  const count=async table=>(await pg.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  const day=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
  const book=async(offset,accepted=true)=>{const r=response(),next=jest.fn();await bookings.createBooking({user:{id:customer},body:{toolId:1,startDate:day(offset),endDate:day(offset+1),renterAgreementAccepted:accepted}},r,next);return {r,next};};
  const accept=async(bookingId,userId,role)=>{const r=response(),next=jest.fn();await terms.acceptTerms({user:{id:userId},body:{bookingId,userRole:role},ip:'::ffff:192.0.2.9',get:()=> 'synthetic-UA'},r,next);return {r,next};};
  try{
    await pg.exec(`CREATE TABLE users(id UUID PRIMARY KEY,email text,first_name text,last_name text,preferred_language text,
      email_verified boolean DEFAULT TRUE,is_active boolean DEFAULT TRUE,deleted_at timestamptz);
      CREATE TABLE tool_rentals(id BIGINT PRIMARY KEY,name text,daily_rate numeric);
      CREATE TABLE equipment_reports(id UUID PRIMARY KEY);
      CREATE TABLE tool_rentals_analytics(user_id uuid,tool_id bigint,event_type text,metadata jsonb)`);
    for(const u of [owner,customer,stranger])await pg.query("INSERT INTO users(id,email,first_name,preferred_language) VALUES($1,'fixture@example.invalid','Synthetic','en')",[u]);
    await pg.exec("INSERT INTO tool_rentals VALUES(1,'Synthetic tool',10)");
    await pg.exec(load('075b_tool_booking.sql'));await pg.exec(load('079b_option_c_payment_system.sql'));
    await pg.exec(load('208_tool_rental_peer_agreement.sql'));
    const ddl=(name,re)=>load(name).match(re)[0];
    await pg.exec(ddl('20261124014500_group11_slice2c_reserve_checkout.sql',/ALTER TABLE tool_rentals_bookings[\s\S]*?;/));
    await pg.exec(ddl('20261124023000_group11_slice2d_return_changes.sql',/ALTER TABLE tool_rentals_bookings[\s\S]*?;/));
    await pg.exec(load('20261213032000_g11_tool_rental_currency.sql'));
    await pg.exec(load('20261227054600_tool_terms_ip_hash_width.sql'));
    // Legacy owned booking, raw historical IP, distinct old version.
    await pg.query("INSERT INTO tool_rentals_bookings(id,tool_id,customer_id,owner_id,start_date,end_date,status,total_price) VALUES(100,1,$1,$2,'2026-01-01','2026-01-02','completed',10)",[customer,owner]);
    await pg.query("INSERT INTO tool_rental_terms_acceptance(id,booking_id,user_id,user_role,terms_version,ip_address,user_agent,accepted_at) VALUES(100,100,$1,'customer','1.0','2001:db8::7',NULL,'2026-01-01 12:00:00.123456')",[customer]);
    const original=(await pg.query('SELECT * FROM tool_rental_terms_acceptance WHERE id=100')).rows[0];
    await pg.exec(load(migration));await pg.exec(load(migration));mockQuery.mockImplementation(client.query);Pool.mockConnect.mockResolvedValue(client);
    const denied=await book(2,false); expect(denied.next.mock.calls[0][0]).toMatchObject({code:'validation_failed'});expect(await count('tool_rentals_bookings')).toBe(1);
    const off=await book(2);expect(off.next).not.toHaveBeenCalled();expect(off.r.status).toHaveBeenCalledWith(201);
    expect(await count('tool_terms_ip_private')).toBe(0);expect(await count('tool_rentals_bookings')).toBe(2);
    activation.dualWrite=true;Object.assign(process.env,env);inject=true;
    const failed=await book(5);expect(failed.next.mock.calls[0][0].message).toBe('Tool terms IP encryption unavailable');
    expect(await count('tool_rentals_bookings')).toBe(2);expect(await count('tool_rental_terms_acceptance')).toBe(2);expect(await count('tool_rentals_analytics')).toBe(1);
    inject=false;
    const staged=await book(5);expect(staged.next).not.toHaveBeenCalled();expect(staged.r.status).toHaveBeenCalledWith(201);
    const booking=staged.r.json.mock.calls[0][0];expect(booking.renter_agreement_version).toBe('peer-rental-v1');
    expect(booking.agreement_snapshot.tool.ownerCustomTermsHash).toBe(toolRow.owner_custom_terms_hash);
    expect(await count('tool_terms_ip_private')).toBe(1);
    const renter=(await pg.query("SELECT * FROM tool_rental_terms_acceptance WHERE booking_id=$1 AND user_role='customer'",[booking.id])).rows[0];
    expect(renter).toMatchObject({user_id:customer,terms_version:'peer-rental-v1',ip_address:null,user_agent:null});
    // Booking ON CONFLICT stays a no-op; never inserts fresh acceptance or re-encrypts.
    await pg.exec('BEGIN');await stage.insertToolTerms(client,'booking',[booking.id,customer,'peer-rental-v1']);await pg.exec('COMMIT');
    expect(await count('tool_terms_ip_private')).toBe(1);
    inject=true;const bad=await accept(booking.id,owner,'owner');
    expect(bad.next.mock.calls[0][0].message).toBe('Tool terms IP encryption unavailable');
    expect((await pg.query("SELECT COUNT(*)::int AS n FROM tool_rental_terms_acceptance WHERE booking_id=$1 AND user_role='owner'",[booking.id])).rows[0].n).toBe(0);
    inject=false;
    const wrong=await accept(booking.id,customer,'owner');expect(wrong.next.mock.calls[0][0]).toMatchObject({status:403});
    const strangerDenied=await accept(booking.id,stranger,'owner');expect(strangerDenied.next.mock.calls[0][0]).toMatchObject({status:404});
    const approved=await accept(booking.id,owner,'owner');expect(approved.next).not.toHaveBeenCalled();
    const ownerRow=(await pg.query("SELECT * FROM tool_rental_terms_acceptance WHERE booking_id=$1 AND user_role='owner'",[booking.id])).rows[0];
    expect(ownerRow).toMatchObject({user_id:owner,terms_version:'1.1',ip_address:hashIP('::ffff:192.0.2.9'),user_agent:crypto.createHash('sha256').update('synthetic-UA').digest('hex')});
    expect(await count('tool_terms_ip_private')).toBe(2);
    expect((await pg.query('SELECT agreement_snapshot FROM tool_rentals_bookings WHERE id=$1',[booking.id])).rows[0].agreement_snapshot).toEqual(booking.agreement_snapshot);
    const status=response(),next=jest.fn();await terms.getBookingTermsStatus({params:{bookingId:booking.id},user:{id:customer}},status,next);
    expect(status.json).toHaveBeenCalledWith(expect.objectContaining({bothAccepted:true}));
    expect(await stage.testOnly.verify(client,{env,maxRows:1})).toMatchObject({complete:false,ready:false});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({missing:2,authenticatedCurrent:2,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:2});expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true,authenticatedCurrent:4});
    expect((await pg.query('SELECT * FROM tool_rental_terms_acceptance WHERE id=100')).rows[0]).toEqual(original);
    const get=async id=>(await pg.query(`SELECT w.id::text AS id,w.user_id::text AS user_id,w.booking_id::text AS booking_id,w.user_role,w.terms_version,w.ip_address,w.user_agent,
      extract(epoch FROM w.accepted_at)::text AS accepted_at,pg_typeof(w.accepted_at)::text AS accepted_at_type,TRUE AS "roleMatched",p.ip_address_encrypted
      FROM tool_rental_terms_acceptance w LEFT JOIN tool_terms_ip_private p ON p.acceptance_id=w.id WHERE w.id=$1`,[id])).rows[0];
    const old=await get(100),keys=stage.prepareKeys(env),storedRenter=await get(renter.id);
    expect(stage.testOnly.read(old,old.ip_address_encrypted,keys).value).toBe('2001:db8::7');
    expect(stage.testOnly.read(storedRenter,storedRenter.ip_address_encrypted,keys).value).toBeNull();
    const ring={...keys.ring,activeByPurpose:new Map(keys.ring.activeByPurpose)};ring.activeByPurpose.set('identity',keys.ring.keys.get('identity-bootstrap-1'));
    const cipher=keyring._internals.encryptWithKeyring(ring,'tool-terms-ip:v1:'+JSON.stringify(old.ip_address),
      {purpose:'identity',table:'tool_terms_ip_private',column:'ip_address_encrypted',
        rowId:JSON.stringify(['tool-terms-ip-proof-v1',old.id,old.user_id,old.booking_id,old.user_role,old.terms_version,old.accepted_at_type,old.accepted_at,old.user_agent])});
    await pg.query('UPDATE tool_terms_ip_private SET ip_address_encrypted=$1 WHERE acceptance_id=100',[cipher]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({authenticatedRetired:1,ready:false});
    expect(await stage.testOnly.repairBatch(client,{env,mode:'rotate'})).toMatchObject({changed:1});
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true});
    await pg.query("UPDATE tool_rental_terms_acceptance SET accepted_at=accepted_at+interval '1 microsecond' WHERE id=100");
    expect((await get(100)).ip_address_encrypted).toBeNull();expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({changed:1});
    await pg.query("INSERT INTO tool_rental_terms_acceptance(booking_id,user_id,user_role,terms_version,ip_address) VALUES(100,$1,'owner','1.0','fixture')",[stranger]);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({roleMismatch:1,ready:false});expect(await stage.testOnly.repairBatch(client,{env})).toMatchObject({invalid:1,changed:0});
    await pg.query('DELETE FROM tool_rentals_bookings WHERE id=100');expect(await count('tool_terms_ip_private')).toBe(3);
    expect(await stage.testOnly.verify(client,{env})).toMatchObject({ready:true,authenticatedCurrent:3});
    expect(await count('tool_rental_invoices')).toBe(0);
  }finally{activation.dualWrite=false;for(const[k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}await pg.close();}
},30000);
