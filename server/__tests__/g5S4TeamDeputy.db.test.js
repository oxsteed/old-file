'use strict';
/** G5 slice S4: BO-B13 publish notify + outstanding acks; BO-B14 deputy codes. */
const raw = process.env.ACCESS_TEST_DATABASE_URL;
if (raw) {
  const url = new URL(raw);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/credit_statement_test') throw new Error('Disposable database required');
  process.env.DATABASE_URL = raw;
}
jest.unmock('pg'); jest.unmock('../db'); jest.unmock('../utils/transaction');
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));
const crypto = require('crypto');
const db = require('../db');
const readiness = require('../services/businessTeamReadiness');
const continuity = require('../services/businessOwner/continuityService');
const { sendNotification } = require('../services/notificationService');
const describeDb = raw ? describe : describe.skip;
const owner = crypto.randomUUID(), member = crypto.randomUUID(), coworker = crypto.randomUUID();
let businessId;

describeDb('G5 S4 team documents and deputy', () => {
  beforeAll(async () => {
    for (const id of [owner, member, coworker]) {
      await db.query("INSERT INTO users(id,email,password_hash,first_name,last_name,role,is_active,email_verified) VALUES($1,$2,'x','S4','Team','customer',TRUE,TRUE)", [id, `g5s4t-${id}@example.invalid`]);
    }
    businessId = (await db.query("INSERT INTO businesses(user_id,business_name,is_active) VALUES($1,'S4 Team',TRUE) RETURNING id", [owner])).rows[0].id;
    for (const id of [member, coworker]) {
      await db.query("INSERT INTO business_members(business_id,owner_id,member_id,invite_email,role,status) VALUES($1,$2,$3,$4,'employee','active')", [businessId, owner, id, `g5s4t-${id}@example.invalid`]);
    }
  });
  afterAll(async () => {
    await db.query('DELETE FROM businesses WHERE id=$1', [businessId]);
    await db.end();
  });

  test('BO-B13: publishing notifies the team (not the publisher) and outstanding acks are visible', async () => {
    sendNotification.mockClear();
    const doc = await readiness.publish(businessId, owner, {
      kind: 'policy', title: 'Safety policy', body: 'Wear gloves.', expectedVersion: 0,
    });
    const calls = sendNotification.mock.calls.filter(([c]) => c.type === 'business_team_document_published');
    expect(calls.map(([c]) => c.userId).sort()).toEqual([member, coworker].sort());
    expect(calls[0][0].data.params.title).toBe('Safety policy');

    let view = await readiness.read(businessId, owner);
    const entry = view.outstanding.find((o) => o.document_id === doc.id);
    expect(entry).toBeTruthy();
    expect(entry.outstanding.map((u) => u.user_id).sort()).toEqual([member, coworker].sort());

    await readiness.acknowledge(businessId, member, doc.id);
    view = await readiness.read(businessId, owner);
    expect(view.outstanding.find((o) => o.document_id === doc.id).outstanding.map((u) => u.user_id)).toEqual([coworker]);

    // A plain member does not get the outstanding list.
    const memberView = await readiness.read(businessId, member);
    expect(memberView.outstanding).toEqual([]);
  });

  test('BO-B13: assignee-scoped publish notifies only the assignee', async () => {
    sendNotification.mockClear();
    await readiness.publish(businessId, owner, {
      kind: 'guide', title: 'Your first week', body: 'Shadow Ana.', expectedVersion: 0, assignee_id: member,
    });
    const calls = sendNotification.mock.calls.filter(([c]) => c.type === 'business_team_document_published');
    expect(calls.map(([c]) => c.userId)).toEqual([member]);
  });

  test('BO-B14: deputy codes no longer promise discount approval', async () => {
    const state = await continuity.deputyState(businessId);
    expect(state.codes).not.toContain('quotes.approve_discounts');
  });
});
