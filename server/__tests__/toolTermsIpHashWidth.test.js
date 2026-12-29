'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {mockQuery}=require('./setup');
const {Pool}=require('pg');
const terms=require('../controllers/termsController');
const invoices=require('../controllers/invoiceController');
const {hashIP}=require('../utils/encryption');
const PGLITE_MODULE=process.env.TOOL_TERMS_IP_PGLITE_MODULE;
const owner='00000000-0000-4000-8000-000000000111',customer='00000000-0000-4000-8000-000000000222',stranger='00000000-0000-4000-8000-000000000333';
const key='00000000-0000-4000-8000-000000000444';
const load=name=>fs.readFileSync(path.join(__dirname,'../migrations',name),'utf8');
const migration='20261227054600_tool_terms_ip_hash_width.sql';
const response=()=>({status:jest.fn().mockReturnThis(),json:jest.fn().mockReturnThis()});
test('width-only additive migration never rewrites evidence and matches actual SHA-256 length',()=>{
  const sql=load(migration);expect(sql).toMatch(/current_limit<64/);expect(sql).toMatch(/ALTER COLUMN ip_address TYPE VARCHAR\(64\)/);
  expect(sql).not.toMatch(/\b(?:UPDATE|DELETE|INSERT|TRUNCATE|DROP)\b/i);expect(hashIP('192.0.2.9')).toMatch(/^[a-f0-9]{64}$/);
});
(PGLITE_MODULE?test:test.skip)('canonical explicit terms and owner invoice gate: reproduce 22001 then exact 64-hex fix, role and status unchanged',async()=>{
  const {PGlite}=require(PGLITE_MODULE),pg=new PGlite();
  const client={query:async(sql,args)=>{const r=await pg.query(sql,args);return {...r,rowCount:r.affectedRows??r.rows.length};},release:jest.fn()};
  const accept=async(bookingId,userId,role)=>{const res=response(),next=jest.fn();await terms.acceptTerms({body:{bookingId,userRole:role},user:{id:userId},ip:'::ffff:192.0.2.9',get:()=> 'synthetic-UA'},res,next);return {res,next};};
  const invoice=async(bookingId,userId)=>{const res=response();await invoices.createInvoice({body:{bookingId,deliveryMethod:'in_platform'},user:{id:userId},get:()=>key},res);return res;};
  const count=async table=>(await pg.query('SELECT COUNT(*)::int AS n FROM '+table)).rows[0].n;
  try{
    await pg.exec(`CREATE TABLE users(id UUID PRIMARY KEY,email text,first_name text,last_name text,preferred_language text);
      CREATE TABLE tool_rentals(id BIGINT PRIMARY KEY,name text,daily_rate numeric,currency text); CREATE TABLE equipment_reports(id UUID PRIMARY KEY)`);
    for(const id of [owner,customer,stranger])await pg.query("INSERT INTO users VALUES($1,'fixture@example.invalid','Synthetic','Fixture','en')",[id]);
    await pg.exec("INSERT INTO tool_rentals VALUES(1,'Synthetic tool',10,'USD')");
    await pg.exec(load('075b_tool_booking.sql'));await pg.exec(load('079b_option_c_payment_system.sql'));await pg.exec(load('081_invoice_idempotency.sql'));await pg.exec(load('083_encrypt_payment_identifiers.sql'));
    const approval=load('20261124014500_group11_slice2c_reserve_checkout.sql').match(/ALTER TABLE tool_rentals_bookings[\s\S]*?;/)[0];
    await pg.exec(approval);
    for(let i=1;i<=3;i++)await pg.query(`INSERT INTO tool_rentals_bookings(id,tool_id,customer_id,owner_id,start_date,end_date,status,total_price,owner_approval)
      VALUES($1,1,$2,$3,'2026-01-01','2026-01-02',$4,10,'approved')`,[i,customer,owner,i===3?'cancelled':'pending']);
    await pg.query("INSERT INTO tool_rental_terms_acceptance(booking_id,user_id,user_role,terms_version,ip_address,user_agent) VALUES(1,$1,'customer','peer-rental-v1',NULL,NULL),(2,$1,'customer','peer-rental-v1','2001:db8::7','fixture'),(2,$2,'owner','1.0','192.0.2.7','fixture')",[customer,owner]);
    const before=(await pg.query('SELECT * FROM tool_rental_terms_acceptance ORDER BY id')).rows;
    const beforeNode=(await pg.query("SELECT pg_relation_filenode('public.tool_rental_terms_acceptance')::text AS node")).rows[0].node;
    mockQuery.mockImplementation(client.query);Pool.mockConnect.mockResolvedValue(client);
    const gate=await invoice(1,owner);expect(gate.status).toHaveBeenCalledWith(409);expect(gate.json).toHaveBeenCalledWith({error:'owner_terms_not_accepted'});
    const failed=await accept(1,owner,'owner');expect(failed.next.mock.calls[0][0]).toMatchObject({code:'22001'});
    expect(await count('tool_rental_terms_acceptance')).toBe(3);expect(await count('tool_rental_invoices')).toBe(0);
    await pg.exec(load(migration));await pg.exec(load(migration));
    expect((await pg.query("SELECT character_maximum_length AS n FROM information_schema.columns WHERE table_name='tool_rental_terms_acceptance' AND column_name='ip_address'")).rows[0].n).toBe(64);
    expect((await pg.query("SELECT pg_relation_filenode('public.tool_rental_terms_acceptance')::text AS node")).rows[0].node).toBe(beforeNode);
    expect((await pg.query('SELECT * FROM tool_rental_terms_acceptance ORDER BY id')).rows).toEqual(before);
    const missing=await invoice(1,stranger);expect(missing.status).toHaveBeenCalledWith(404);
    const wrong=await accept(1,customer,'owner');expect(wrong.next.mock.calls[0][0]).toMatchObject({status:403});
    const outsider=await accept(1,stranger,'owner');expect(outsider.next.mock.calls[0][0]).toMatchObject({status:404});
    const closed=await accept(3,owner,'owner');expect(closed.next.mock.calls[0][0]).toMatchObject({status:409});
    const after=await accept(1,owner,'owner');expect(after.next).not.toHaveBeenCalled();expect(after.res.json).toHaveBeenCalledWith(expect.objectContaining({accepted:true,termsVersion:'1.1'}));
    const persisted=(await pg.query("SELECT * FROM tool_rental_terms_acceptance WHERE booking_id=1 AND user_role='owner'")).rows[0];
    expect(persisted).toMatchObject({user_id:owner,terms_version:'1.1',ip_address:hashIP('::ffff:192.0.2.9'),user_agent:crypto.createHash('sha256').update('synthetic-UA').digest('hex')});
    expect(persisted.ip_address).toHaveLength(64);
    const duplicate=await accept(1,owner,'owner');expect(duplicate.next.mock.calls[0][0]).toMatchObject({status:400,code:'already_exists'});
    const status=response(),next=jest.fn();await terms.getBookingTermsStatus({params:{bookingId:1},user:{id:customer}},status,next);
    expect(status.json).toHaveBeenCalledWith(expect.objectContaining({customerAccepted:true,ownerAccepted:true,bothAccepted:true}));
    const allowed=await invoice(1,owner);expect(allowed.status).toHaveBeenCalledWith(400);
    expect(allowed.json).toHaveBeenCalledWith(expect.objectContaining({code:'owner_payment_not_configured'}));
    expect(await count('tool_rental_invoices')).toBe(0);
    expect((await pg.query('SELECT * FROM tool_rental_terms_acceptance ORDER BY id LIMIT 3')).rows).toEqual(before);
    // Existing wider or unbounded deployments remain unchanged, with all
    // values preserved. No typmod shrink or cast to a different type.
    const all=(await pg.query('SELECT * FROM tool_rental_terms_acceptance ORDER BY id')).rows;
    await pg.exec('ALTER TABLE tool_rental_terms_acceptance ALTER COLUMN ip_address TYPE VARCHAR(128)');
    await pg.exec(load(migration));expect((await pg.query("SELECT character_maximum_length AS n FROM information_schema.columns WHERE table_name='tool_rental_terms_acceptance' AND column_name='ip_address'")).rows[0].n).toBe(128);
    await pg.exec('ALTER TABLE tool_rental_terms_acceptance ALTER COLUMN ip_address TYPE TEXT');
    await pg.exec(load(migration));expect((await pg.query("SELECT data_type FROM information_schema.columns WHERE table_name='tool_rental_terms_acceptance' AND column_name='ip_address'")).rows[0].data_type).toBe('text');
    expect((await pg.query('SELECT * FROM tool_rental_terms_acceptance ORDER BY id')).rows).toEqual(all);
  }finally{await pg.close();}
},30000);
