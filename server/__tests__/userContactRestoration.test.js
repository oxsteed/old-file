'use strict';
const crypto = require('crypto');
const { userContactColumns, generateUserId } = require('../security/contactFields');
const { reinstateStrictUserContact } = require('../security/userContactRestoration');
const env = { ENCRYPTION_KEY: 'a'.repeat(64), OXSTEED_BLIND_INDEX_KEY: 'b'.repeat(64) };
const email = 'restore@example.test'; const phone = '+15550100000';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const now = new Date('2026-12-26T12:00:00Z'); const future = new Date(now.getTime()+60000);
function deleted(overrides={}) { return { id:generateUserId(), role:'customer', deleted_at:new Date(now-1000), deletion_type:'admin', deletion_scheduled_at:future, deletion_finalized_at:null, original_email_hash:hash(email), restore_checked_at:now, email_encrypted:null, email_blind_index:null, phone_encrypted:null, phone_blind_index:null, ...overrides }; }
function fixture(row, retained={email,phone}, { writeCount=1, finishCount=1 }={}) {
  return { query:jest.fn(async (sql, params)=>{ if(sql.includes('FOR UPDATE')) return {rows:[row]}; if(sql.includes('SELECT email, phone'))return {rows:retained?[retained]:[]}; if(sql.includes('SET email = $1'))return {rowCount:writeCount}; if(sql.includes('SET deleted_at = NULL'))return {rowCount:finishCount}; throw Error('unexpected query'); }) };
}
function writes(db){return db.query.mock.calls.filter(([q])=>q.startsWith('UPDATE users'));}

test('actual retained admin deletion dual-writes all six contact fields before same locked restore, exact original proof', async()=>{
  const row=deleted();const db=fixture(row);
  expect(await reinstateStrictUserContact(db,row.id,env)).toEqual({email});
  expect(db.query.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(db.query.mock.calls[0][0]).not.toMatch(/\bemail\s*,|\bphone\s*,/);
  expect(db.query.mock.calls[1][0]).toContain("deletion_type = 'admin' AND deletion_finalized_at IS NULL");
  expect(db.query.mock.calls[1][0]).toContain('deletion_scheduled_at > clock_timestamp()');
  expect(db.query.mock.calls[1][1]).toEqual([row.id,hash(email)]);
  const [repair,restore]=writes(db);
  const expected=userContactColumns(row.id,{email,phone},env);
  expect(repair[1]).toEqual([email,expect.stringMatching(/^v2\./),expected.email_blind_index,phone,expect.stringMatching(/^v2\./),expected.phone_blind_index,row.id,hash(email)]);
  expect(restore[0]).toContain('deletion_scheduled_at IS NOT DISTINCT FROM $4');
  expect(restore[0]).toContain('deletion_scheduled_at > clock_timestamp()');
  expect(restore[1]).toEqual([row.id,row.deleted_at,'admin',future,'customer']);
});

test('self-deleted, finalized and exact-expiry boundary fail before reading retained contact or writing', async()=>{
  for(const overrides of [{deletion_type:'self'},{deletion_finalized_at:now},{deletion_scheduled_at:now},{deletion_scheduled_at:new Date(now-1)}]){
    const row=deleted(overrides),db=fixture(row);
    await expect(reinstateStrictUserContact(db,row.id,env)).rejects.toMatchObject({code:'user_contact_restore_unavailable'});
    expect(db.query).toHaveBeenCalledTimes(1);expect(writes(db)).toHaveLength(0);
  }
});

test('no retained email hash proof, unexpected row id, erased tombstone or mismatched retained email means no write',async()=>{
  for(const [row,retained,userId] of [
    [deleted({original_email_hash:null}),{email,phone},null],
    [deleted(),{email,phone},generateUserId()],
    [deleted({original_email_hash:hash('deleted_x@oxsteed.removed')}),{email:'deleted_x@oxsteed.removed',phone:null},null],
    [deleted(),{email:'other@example.test',phone},null],
  ]){const db=fixture(row,retained);await expect(reinstateStrictUserContact(db,userId||row.id,env)).rejects.toMatchObject({code:'user_contact_restore_unavailable'});expect(writes(db)).toHaveLength(0);}
});

test('present corrupt/transplanted ciphertext or stale non-null blind index is never reconstructed from retained plaintext',async()=>{
  const source=userContactColumns(generateUserId(),{email,phone},env);
  for(const overrides of [{email_encrypted:'bad'},{email_encrypted:source.email_encrypted},{email_blind_index:'wrong-old-index'},{phone_blind_index:'wrong-old-index'}]){
    const row=deleted(overrides),db=fixture(row);await expect(reinstateStrictUserContact(db,row.id,env)).rejects.toMatchObject({code:'user_contact_restore_unavailable'});expect(writes(db)).toHaveLength(0);
  }
});

test('active normal reactivation reads locked encrypted contact only, no plaintext fallback',async()=>{
  const id=generateUserId();const contact=userContactColumns(id,{email,phone:null},env);
  const row=deleted({...contact,id,deleted_at:null,deletion_type:null,deletion_scheduled_at:null,original_email_hash:null});
  const db=fixture(row);expect(await reinstateStrictUserContact(db,id,env)).toEqual({email});expect(db.query).toHaveBeenCalledTimes(2);expect(writes(db)).toHaveLength(1);
});

test('repair conflict and final expiry/state race throw rather than report success; caller transaction must roll back',async()=>{
  for(const options of [{writeCount:0},{finishCount:0}]){const row=deleted(),db=fixture(row,{email,phone},options);await expect(reinstateStrictUserContact(db,row.id,env)).rejects.toMatchObject({code:'user_contact_restore_unavailable'});expect(writes(db)).toHaveLength(options.writeCount===0?1:2);}
});


test('deleted or concurrently promoted admin requires approved executor; ordinary admin reactivation stays available', async()=>{
  for(const role of ['admin','super_admin']){const row=deleted({role}),db=fixture(row);await expect(reinstateStrictUserContact(db,row.id,env)).rejects.toMatchObject({code:'user_contact_restore_unavailable'});expect(writes(db)).toHaveLength(0);const approved=fixture(row);expect(await reinstateStrictUserContact(approved,row.id,env,{adminRestoreApproved:true})).toEqual({email});expect(writes(approved).at(-1)[1][4]).toBe(role);}
  const customer=deleted(),wrong=fixture(customer);await expect(reinstateStrictUserContact(wrong,customer.id,env,{adminRestoreApproved:true})).rejects.toMatchObject({code:'user_contact_restore_unavailable'});expect(writes(wrong)).toHaveLength(0);
  const id=generateUserId(),contact=userContactColumns(id,{email,phone:null},env),admin=deleted({...contact,id,role:'admin',deleted_at:null,deletion_type:null,deletion_scheduled_at:null});const active=fixture(admin);expect(await reinstateStrictUserContact(active,id,env)).toEqual({email});expect(writes(active)).toHaveLength(1);
});
