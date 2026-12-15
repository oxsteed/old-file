'use strict';
// Review follow-up (D-2183): guest-inquiry artifacts use the helper-party
// rule. Removed employees and members without message permission lose
// access to agreements, proof of payment and Credit payment paths, which
// all call services/chatThreadAccess.assertGuestInquiryAccess.

jest.unmock('pg'); jest.unmock('../db');

const raw = process.env.ACCESS_TEST_DATABASE_URL;
const describeDb = raw ? describe : describe.skip;

describeDb('guest inquiry artifact access for business helpers (D-2183)', () => {
  let pool;
  const ids = {};
  let access;
  const mkUser = async (tag) => (await pool.query(
    "INSERT INTO users(email,password_hash,first_name,last_name,role,is_active,email_verified) VALUES($1,'x',$2,'T','helper',TRUE,TRUE) RETURNING id",
    [`guest-party-${tag}-${Date.now()}-${Math.random()}@example.invalid`, tag],
  )).rows[0].id;
  beforeAll(async () => {
    const parsed = new URL(raw);
    if (!['127.0.0.1', 'localhost'].includes(parsed.hostname)) throw new Error('Disposable database required');
    process.env.DATABASE_URL = raw;
    pool = require('../db');
    access = require('../services/chatThreadAccess');
    ids.owner = await mkUser('owner');
    ids.helper = await mkUser('helper');
    ids.removed = await mkUser('removed');
    ids.stranger = await mkUser('stranger');
    ids.business = (await pool.query(
      "INSERT INTO businesses(user_id,business_name,is_active) VALUES($1,'Guest Party Biz',TRUE) RETURNING id", [ids.owner],
    )).rows[0].id;
    ids.helperMembership = (await pool.query(
      "INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status,accepted_at) VALUES($1,$2,$3,'representative',$4,'active',NOW()) RETURNING id",
      [ids.business, ids.owner, ids.helper, 'helper@example.invalid'],
    )).rows[0].id;
    ids.removedMembership = (await pool.query(
      "INSERT INTO business_members(business_id,owner_id,member_id,role,invite_email,status,accepted_at) VALUES($1,$2,$3,'representative',$4,'revoked',NOW()) RETURNING id",
      [ids.business, ids.owner, ids.removed, 'removed@example.invalid'],
    )).rows[0].id;
    const inq = async (helper) => (await pool.query(
      "INSERT INTO guest_profile_chat_inbound(helper_id,business_id,guest_name,guest_email,helper_response_deadline) VALUES($1,$2,'Guest','g@example.invalid',NOW()+interval '1 day') RETURNING id",
      [helper, ids.business],
    )).rows[0].id;
    ids.helperInquiry = await inq(ids.helper);
    ids.removedInquiry = await inq(ids.removed);
  });
  afterAll(async () => { if (pool) await pool.end(); });

  test('owner keeps access', async () => {
    expect(await access.assertGuestInquiryAccess(ids.owner, ids.helperInquiry)).toBeTruthy();
  });
  test('the assigned active helper keeps access', async () => {
    expect(await access.assertGuestInquiryAccess(ids.helper, ids.helperInquiry)).toBeTruthy();
  });
  test('a removed employee named as helper_id loses access', async () => {
    expect(await access.assertGuestInquiryAccess(ids.removed, ids.removedInquiry)).toBeNull();
    expect(await access.assertGuestInquiryAccess(ids.removed, ids.helperInquiry)).toBeNull();
  });
  test('an unrelated user is refused', async () => {
    expect(await access.assertGuestInquiryAccess(ids.stranger, ids.helperInquiry)).toBeNull();
  });
  test('a helper removed after the fact loses access', async () => {
    await pool.query("UPDATE business_members SET status='revoked' WHERE id=$1", [ids.helperMembership]);
    expect(await access.assertGuestInquiryAccess(ids.helper, ids.helperInquiry)).toBeNull();
    await pool.query("UPDATE business_members SET status='active' WHERE id=$1", [ids.helperMembership]);
  });
});
