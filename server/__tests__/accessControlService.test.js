'use strict';
// Access control center service rules: license lock on opening, two-admin
// approval (same admin blocked), invite redeem / expire / revoke, audit.

const mockQuery = jest.fn();
const mockClient = { query: (...a) => mockQuery(...a), release: jest.fn() };
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a), connect: jest.fn(async () => mockClient) }));
jest.mock('../utils/email', () => ({ sendEmail: jest.fn(async () => ({ success: true })) }));
jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn(async () => ({ success: true })) }));

const service = require('../services/access/featureAccessService');
const registry = require('../services/access/featureRegistry');

const A1 = '11111111-1111-1111-1111-111111111111';
const A2 = '22222222-2222-2222-2222-222222222222';
const U = '33333333-3333-3333-3333-333333333333';
const LICENSE = { license_type: 'Lender', license_number: 'L-1', region: 'FL', expires_at: '2099-01-01' };

function route(handlers) {
  const calls = [];
  mockQuery.mockImplementation(async (sql, params) => {
    calls.push({ sql, params });
    for (const [re, fn] of handlers) if (re.test(sql)) return typeof fn === 'function' ? fn(sql, params) : fn;
    if (/FROM users WHERE id = .*FOR SHARE/s.test(sql)) return {rows:[{id:U,email:'u@x.com',email_verified:true,is_active:true}]};
    return { rows: [] };
  });
  return calls;
}
const audits = (calls) => calls.filter((c) => /INSERT INTO admin_audit_log/.test(c.sql)).map((c) => c.params[1]);

beforeEach(() => { mockQuery.mockReset(); registry._resetForTests(); });

describe('level changes', () => {
  test('reason is required', async () => {
    route([]);
    await expect(service.requestLevelChange({ key: 'templates', level: 'off', reason: '', adminId: A1 }))
      .rejects.toMatchObject({ code: 'reason_required' });
  });

  test('unknown level is rejected', async () => {
    route([]);
    await expect(service.requestLevelChange({ key: 'templates', level: 'beta', reason: 'testing it', adminId: A1 }))
      .rejects.toMatchObject({ code: 'invalid_level' });
  });

  // Slice 4 (D-1254): EVERY tier change waits for a second admin now,
  // not just licensed opens. A non-licensed proposal records the first
  // approval and changes nothing until a distinct admin approves.
  test('a non-licensed change waits for a second admin and applies nothing yet', async () => {
    const calls = route([
      [/FOR UPDATE OF f/, { rows: [{ key: 'templates', access_level: 'public', requires_license: false }] }],
      [/RETURNING id/, { rows: [{ id: 'chg-9' }] }],
    ]);
    await expect(service.requestLevelChange({ key: 'templates', level: 'pro', reason: 'pro launch', adminId: A1 }))
      .resolves.toEqual({ status: 'pending_second_approval', changeId: 'chg-9' });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(false);
    expect(audits(calls)).toEqual(['access_control.level_change_requested']);
    const insert = calls.find((c) => /INSERT INTO platform_feature_level_changes/.test(c.sql));
    expect(insert.params[4]).toEqual(A1); // requested_by, reused as $5 = first_approved_by
    expect(insert.sql).toContain('first_approved_by');
  });

  test('license lock: a licensed feature cannot go public without a license', async () => {
    const calls = route([[/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true }] }]]);
    await expect(service.requestLevelChange({ key: 'lender', level: 'public', reason: 'open it up', adminId: A1 }))
      .rejects.toMatchObject({ code: 'license_required', statusCode: 409 });
    await expect(service.requestLevelChange({ key: 'lender', level: 'pro', reason: 'open it up', adminId: A1 }))
      .rejects.toMatchObject({ code: 'license_required' });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(false);
  });

  test('license lock: an expired license also blocks', async () => {
    route([[/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true, ...LICENSE, expires_at: '2020-01-01' }] }]]);
    await expect(service.requestLevelChange({ key: 'lender', level: 'public', reason: 'open it up', adminId: A1 }))
      .rejects.toMatchObject({ code: 'license_required' });
  });

  // Slice 4 (D-1254): closing a licensed feature waits for a second
  // admin too; the fail-closed direction is the two-admin rule, not a
  // one-admin shortcut.
  test('closing a licensed feature waits for a second admin', async () => {
    route([
      [/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true }] }],
      [/RETURNING id/, { rows: [{ id: 'chg-2' }] }],
    ]);
    await expect(service.requestLevelChange({ key: 'lender', level: 'off', reason: 'pause it', adminId: A1 }))
      .resolves.toMatchObject({ status: 'pending_second_approval', changeId: 'chg-2' });
  });

  test('opening a licensed feature with a license waits for a second admin', async () => {
    const calls = route([
      [/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true, ...LICENSE }] }],
      [/RETURNING id/, { rows: [{ id: 'chg-1' }] }],
    ]);
    await expect(service.requestLevelChange({ key: 'lender', level: 'public', reason: 'license in hand', adminId: A1 }))
      .resolves.toEqual({ status: 'pending_second_approval', changeId: 'chg-1' });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(false);
    expect(audits(calls)).toEqual(['access_control.level_change_requested']);
  });

  const pending = { id: 'chg-1', feature_key: 'lender', from_level: 'invite_only', to_level: 'public', status: 'pending_second_approval', requested_by: A1, reason: 'license in hand', expires_at: new Date(Date.now() + 3600e3) };

  test('two-admin approval: the same admin is blocked', async () => {
    const calls = route([
      [/FROM platform_feature_level_changes WHERE id/, { rows: [pending] }],
      [/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true, ...LICENSE }] }],
    ]);
    await expect(service.approveChange({ changeId: 'chg-1', adminId: A1 }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(false);
  });

  test('two-admin approval: a change with no recorded proposer is refused, never applied with one approver', async () => {
    const calls = route([
      [/FROM platform_feature_level_changes WHERE id/, { rows: [{ ...pending, requested_by: null }] }],
      [/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true, ...LICENSE }] }],
    ]);
    await expect(service.approveChange({ changeId: 'chg-1', adminId: A2 }))
      .rejects.toMatchObject({ code: 'access_control_first_approval_required', statusCode: 409 });
    expect(calls.some((c) => /UPDATE platform_features SET access_level/.test(c.sql))).toBe(false);
  });

  test('two-admin approval: a distinct admin applies it', async () => {
    const calls = route([
      [/FROM platform_feature_level_changes WHERE id/, { rows: [pending] }],
      [/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true, ...LICENSE }] }],
    ]);
    await expect(service.approveChange({ changeId: 'chg-1', adminId: A2 })).resolves.toMatchObject({ status: 'applied' });
    const update = calls.find((c) => /UPDATE platform_features SET access_level/.test(c.sql));
    expect(update.params).toEqual(['lender', 'public', A2]);
    expect(audits(calls)).toEqual(['access_control.level_changed']);
  });

  test('approval re-checks the license', async () => {
    route([
      [/FROM platform_feature_level_changes WHERE id/, { rows: [pending] }],
      [/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true }] }],
    ]);
    await expect(service.approveChange({ changeId: 'chg-1', adminId: A2 })).rejects.toMatchObject({ code: 'license_required' });
  });

  test('an expired pending change cannot be approved', async () => {
    route([[/FROM platform_feature_level_changes WHERE id/, { rows: [{ ...pending, expires_at: new Date(Date.now() - 1000) }] }]]);
    await expect(service.approveChange({ changeId: 'chg-1', adminId: A2 })).rejects.toMatchObject({ code: 'change_expired' });
  });

  test('only the requester can cancel', async () => {
    route([[/FROM platform_feature_level_changes WHERE id/, { rows: [pending] }]]);
    await expect(service.cancelChange({ changeId: 'chg-1', adminId: A2 })).rejects.toMatchObject({ code: 'change_cancel_forbidden' });
  });
});

describe('license records', () => {
  test('requires type, number and region and a future expiry', async () => {
    route([]);
    await expect(service.recordLicense({ key: 'lender', body: { number: '1', region: 'FL' }, adminId: A1 }))
      .rejects.toMatchObject({ code: 'type_required' });
    await expect(service.recordLicense({ key: 'lender', body: { type: 'a', number: '1', region: 'FL', expiresAt: '2020-01-01' }, adminId: A1 }))
      .rejects.toMatchObject({ code: 'license_expired' });
  });

  test('saves and audits', async () => {
    const calls = route([[/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true }] }]]);
    await service.recordLicense({ key: 'lender', body: { type: 'Lender', number: 'L-1', region: 'FL', expiresAt: '2099-01-01', reason: 'recorded it' }, adminId: A1 });
    expect(calls.some((c) => /INSERT INTO platform_feature_licenses/.test(c.sql))).toBe(true);
    expect(audits(calls)).toEqual(['access_control.license_recorded']);
  });

  test('source-off record/remove retains exact existing immutable audit evidence and order', async () => {
    const existing={key:'lender',access_level:'invite_only',requires_license:true,...LICENSE};
    let calls=route([[/FOR UPDATE OF f/,{rows:[existing]}]]);
    const body={type:'Lender',number:'L-2',region:'CA',expiresAt:'2099-01-02',documentRef:'doc:fixture',notes:'Fixture note',reason:'fixture review'};
    await service.recordLicense({key:'lender',body,adminId:A1});
    const write=calls.find(c=>/INSERT INTO platform_feature_licenses/.test(c.sql));
    expect(write.sql).not.toContain('license_number_encrypted');
    expect(write.params).toEqual(['lender','Lender','L-2','CA','2099-01-02','doc:fixture','Fixture note',A1]);
    const audit=calls.find(c=>/INSERT INTO admin_audit_log/.test(c.sql));
    expect(calls.indexOf(audit)).toBeGreaterThan(calls.indexOf(write));
    expect(audit.params[1]).toBe('access_control.license_recorded');
    expect(JSON.parse(audit.params[8])).toEqual({type:'Lender',number:'L-1',region:'FL',expiresAt:'2099-01-01'});
    expect(JSON.parse(audit.params[9])).toEqual({type:'Lender',number:'L-2',region:'CA',expiresAt:'2099-01-02',documentRef:'doc:fixture',notes:'Fixture note'});
    calls=route([[/FOR UPDATE OF f/,{rows:[existing]}]]);
    await service.removeLicense({key:'lender',reason:'fixture removal',adminId:A1});
    const remove=calls.find(c=>/DELETE FROM platform_feature_licenses/.test(c.sql));
    const removedAudit=calls.find(c=>/INSERT INTO admin_audit_log/.test(c.sql));
    expect(calls.indexOf(removedAudit)).toBeGreaterThan(calls.indexOf(remove));expect(remove.params).toEqual(['lender']);
    expect(removedAudit.params[1]).toBe('access_control.license_removed');
    expect(JSON.parse(removedAudit.params[8])).toEqual({type:'Lender',number:'L-1',region:'FL',expiresAt:'2099-01-01'});
    expect(removedAudit.params[9]).toBeNull();
  });
});

describe('invites', () => {
  test('codes are stored hashed and returned once', async () => {
    const calls = route([
      [/FROM users WHERE lower\(email\)/, { rows: [] }],
      [/INSERT INTO platform_feature_invites/, (sql, p) => ({ rows: [{ id: 'inv-1', email: p[1], user_id: p[2], expires_at: p[4] }] })],
    ]);
    const { invites } = await service.createInvites({ key: 'franchise', emails: ['A@x.com'], adminId: A1 });
    expect(invites[0].code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    const insert = calls.find((c) => /INSERT INTO platform_feature_invites/.test(c.sql));
    expect(insert.params[1]).toBe('a@x.com');
    expect(insert.params[3]).toBe(service.hashCode('franchise', invites[0].code));
    expect(insert.params).not.toContain(invites[0].code);
    expect(audits(calls)).toEqual(['access_control.invites_created']);
  });

  test('redeem: a valid code grants access', async () => {
    const code = 'ABCDE-FGHJK';
    const calls = route([[/FROM platform_feature_invites\s+WHERE feature_key/, { rows: [{ id: 'inv-1', code_hash: service.hashCode('franchise', code), attempts: 0 }] }]]);
    await expect(service.redeemInvite({ key: 'franchise', code: 'abcde fghjk', user: { id: U, email: 'u@x.com' } }))
      .resolves.toEqual({ redeemed: true });
    expect(calls.some((c) => /INSERT INTO platform_feature_grants/.test(c.sql))).toBe(true);
  });

  test('redeem: expired, revoked or someone else\'s invite is invalid (only open invites for this account are selected)', async () => {
    const calls = route([[/FROM platform_feature_invites\s+WHERE feature_key/, { rows: [] }]]);
    await expect(service.redeemInvite({ key: 'franchise', code: 'ABCDE-FGHJK', user: { id: U, email: 'u@x.com' } }))
      .rejects.toMatchObject({ code: 'invite_invalid' });
    const select = calls.find((c) => /FROM platform_feature_invites\s+WHERE feature_key/.test(c.sql));
    expect(select.sql).toMatch(/status = 'sent' AND expires_at > NOW\(\)/);
    expect(select.sql).toMatch(/user_id = \$2 OR/);
  });

  test('redeem: a wrong code counts an attempt and locks after the limit', async () => {
    const calls = route([[/FROM platform_feature_invites\s+WHERE feature_key/, { rows: [{ id: 'inv-1', code_hash: service.hashCode('franchise', 'ZZZZZ-ZZZZZ'), attempts: 4 }] }]]);
    await expect(service.redeemInvite({ key: 'franchise', code: 'ABCDE-FGHJK', user: { id: U, email: 'u@x.com' } }))
      .rejects.toMatchObject({ code: 'invite_invalid' });
    const update = calls.find((c) => /SET attempts = attempts \+ 1/.test(c.sql));
    expect(update.params).toEqual([['inv-1'], service.MAX_REDEEM_ATTEMPTS]);
    expect(calls.some((c) => /INSERT INTO platform_feature_grants/.test(c.sql))).toBe(false);
  });

  test('redeem needs a signed-in account', async () => {
    await expect(service.redeemInvite({ key: 'franchise', code: 'x', user: null })).rejects.toMatchObject({ code: 'sign_in_required' });
  });

  test('revoking a redeemed invite removes the access it gave', async () => {
    const calls = route([
      [/FROM platform_feature_invites WHERE id/, { rows: [{ id: 'inv-1', feature_key: 'franchise', status: 'redeemed', redeemed_by: U }] }],
      [/UPDATE platform_feature_grants SET revoked_at/, { rows: [{ user_id: U }] }],
    ]);
    await expect(service.revokeInvite({ inviteId: 'inv-1', adminId: A1, reason: 'no longer needed' }))
      .resolves.toEqual({ revoked: true, accessRemovedFor: U });
    expect(audits(calls)).toEqual(['access_control.invite_revoked']);
  });

  // Slice 3 (D-1243): a first approval alone records the approval and
  // waits for a second admin; it mints no grant.
  test('first approval alone does not activate: no grant, request waits for a second admin', async () => {
    const calls = route([[/FROM platform_feature_invite_requests WHERE id/, { rows: [{ id: 'r-1', feature_key: 'franchise', user_id: U, status: 'pending' }] }]]);
    await expect(service.decideRequest({ requestId: 'r-1', approve: true, adminId: A1 }))
      .resolves.toEqual({ status: 'pending_second_approval', approvals: 1 });
    expect(calls.some((c) => /INSERT INTO platform_feature_grants/.test(c.sql))).toBe(false);
    const update = calls.find((c) => /SET first_approved_by/.test(c.sql));
    expect(update.params).toEqual(['r-1', A1, expect.any(Date)]);
    expect(audits(calls)).toEqual(['access_control.request_first_approved']);
  });

  test('self-approval is rejected: an admin cannot approve their own access request', async () => {
    route([[/FROM platform_feature_invite_requests WHERE id/, { rows: [{ id: 'r-1', feature_key: 'franchise', user_id: A1, status: 'pending' }] }]]);
    await expect(service.decideRequest({ requestId: 'r-1', approve: true, adminId: A1 }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
  });

  test('second approval by the SAME admin is rejected', async () => {
    const calls = route([[/FROM platform_feature_invite_requests WHERE id/, { rows: [{ id: 'r-1', feature_key: 'franchise', user_id: U, status: 'pending_second_approval', first_approved_by: A1 }] }]]);
    await expect(service.decideRequest({ requestId: 'r-1', approve: true, adminId: A1 }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
    expect(calls.some((c) => /INSERT INTO platform_feature_grants/.test(c.sql))).toBe(false);
  });

  test('second approval by a DISTINCT admin activates when identity passes', async () => {
    const calls = route([
      [/FROM platform_feature_invite_requests WHERE id/, { rows: [{ id: 'r-1', feature_key: 'franchise', user_id: U, status: 'pending_second_approval', first_approved_by: A1 }] }],
      [/FROM users WHERE id/, { rows: [{ id: U, email: 'u@x.com', preferred_language: 'en', didit_status: 'verified', didit_verified_at: new Date() }] }],
    ]);
    await expect(service.decideRequest({ requestId: 'r-1', approve: true, adminId: A2 }))
      .resolves.toEqual({ status: 'approved', approvals: 2 });
    expect(calls.some((c) => /INSERT INTO platform_feature_grants/.test(c.sql))).toBe(true);
    expect(audits(calls)).toEqual(['access_control.request_second_approved', 'access_control.request_approved']);
  });

  test('second approval with stale identity blocks activation and keeps both approvals', async () => {
    const calls = route([
      [/FROM platform_feature_invite_requests WHERE id/, { rows: [{ id: 'r-1', feature_key: 'franchise', user_id: U, status: 'pending_second_approval', first_approved_by: A1 }] }],
      [/FROM users WHERE id/, { rows: [{ id: U, email: 'u@x.com', preferred_language: 'en', didit_status: 'verified', didit_verified_at: '2020-01-01T00:00:00.000Z' }] }],
    ]);
    await expect(service.decideRequest({ requestId: 'r-1', approve: true, adminId: A2 }))
      .resolves.toEqual({ status: 'awaiting_identity', identityReason: 'identity_verification_stale', approvals: 2 });
    expect(calls.some((c) => /INSERT INTO platform_feature_grants/.test(c.sql))).toBe(false);
    expect(calls.some((c) => /SET status = 'awaiting_identity'/.test(c.sql))).toBe(true);
    expect(audits(calls)).toEqual(['access_control.request_second_approved', 'access_control.request_identity_blocked']);
  });

  test('denial by one admin writes audit and notifies the user', async () => {
    const notify = require('../services/notificationService');
    notify.sendNotification.mockClear();
    const calls = route([[/FROM platform_feature_invite_requests WHERE id/, { rows: [{ id: 'r-1', feature_key: 'franchise', user_id: U, status: 'pending' }] }]]);
    await expect(service.decideRequest({ requestId: 'r-1', approve: false, adminId: A1, note: 'not eligible' }))
      .resolves.toEqual({ status: 'denied' });
    expect(calls.some((c) => /INSERT INTO platform_feature_grants/.test(c.sql))).toBe(false);
    expect(audits(calls)).toEqual(['access_control.request_denied']);
    expect(notify.sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: U, type: 'access_control_grant', data: expect.objectContaining({ decision: 'denied' }),
    }));
  });

  test('invite requests are only open for invite-only features', async () => {
    route([[/FROM platform_features f/, { rows: [{ key: 'templates', access_level: 'public', requires_license: false }] }]]);
    await expect(service.requestInvite({ key: 'templates', user: { id: U } })).rejects.toMatchObject({ code: 'invite_request_closed' });
  });
});

describe('marking a feature as licensed', () => {
  test('is one-way: already-licensed features are rejected', async () => {
    route([[/FOR UPDATE OF f/, { rows: [{ key: 'lender', access_level: 'invite_only', requires_license: true }] }]]);
    await expect(service.markRequiresLicense({ key: 'lender', reason: 'needs one', adminId: A1 }))
      .rejects.toMatchObject({ code: 'already_requires_license' });
  });

  test('marks and audits; the license lock then applies', async () => {
    const calls = route([[/FOR UPDATE OF f/, { rows: [{ key: 'consulting', access_level: 'public', requires_license: false }] }]]);
    await expect(service.markRequiresLicense({ key: 'consulting', reason: 'counsel advice', adminId: A1 }))
      .resolves.toEqual({ requiresLicense: true });
    expect(calls.some((c) => /SET requires_license = TRUE/.test(c.sql))).toBe(true);
    expect(audits(calls)).toEqual(['access_control.marked_requires_license']);
  });
});

describe('legal hold (slice 4, D-1258/D-1259)', () => {
  const heldRow = { key: 'templates', access_level: 'invite_only', requires_license: false, legal_hold: true, legal_hold_reason: 'counsel review' };
  const openRow = { key: 'templates', access_level: 'public', requires_license: false, legal_hold: false };
  const clearRow = {
    id: 'clr-1', feature_key: 'templates', reason: 'counsel cleared it', status: 'pending_second_approval',
    requested_by: A1, first_approved_by: A1, first_approved_at: new Date(), expires_at: new Date(Date.now() + 3600e3),
  };

  test('setting a hold needs a reason and an invite-only (or off) feature', async () => {
    route([[/FOR UPDATE OF f/, { rows: [openRow] }]]);
    await expect(service.setLegalHold({ key: 'templates', reason: 'wait', adminId: A1 }))
      .rejects.toMatchObject({ code: 'reason_required' });
    await expect(service.setLegalHold({ key: 'templates', reason: 'counsel review pending', adminId: A1 }))
      .rejects.toMatchObject({ code: 'legal_hold_requires_invite_only', statusCode: 409 });
  });

  test('setting a hold on an invite-only feature applies and is audited', async () => {
    const calls = route([[/FOR UPDATE OF f/, { rows: [{ key: 'templates', access_level: 'invite_only', requires_license: false, legal_hold: false }] }]]);
    await expect(service.setLegalHold({ key: 'templates', reason: 'counsel review pending', adminId: A1 }))
      .resolves.toEqual({ legalHold: { held: true, reason: 'counsel review pending' } });
    expect(calls.some((c) => /SET legal_hold = TRUE/.test(c.sql))).toBe(true);
    expect(audits(calls)).toEqual(['access_control.legal_hold_set']);
  });

  test('a held feature cannot graduate, but a demotion proposal is allowed', async () => {
    route([
      [/FOR UPDATE OF f/, { rows: [heldRow] }],
      [/RETURNING id/, { rows: [{ id: 'chg-7' }] }],
    ]);
    await expect(service.requestLevelChange({ key: 'templates', level: 'pro', reason: 'open to pro users', adminId: A1 }))
      .rejects.toMatchObject({ code: 'legal_hold_blocks_graduation', statusCode: 409 });
    await expect(service.requestLevelChange({ key: 'templates', level: 'off', reason: 'pause it entirely', adminId: A1 }))
      .resolves.toMatchObject({ status: 'pending_second_approval', changeId: 'chg-7' });
  });

  test('clearing a hold needs two distinct admins, with a reason', async () => {
    route([[/FROM platform_feature_legal_hold_clears WHERE id/, { rows: [clearRow] }]]);
    await expect(service.approveLegalHoldClear({ clearId: 'clr-1', adminId: A1 }))
      .rejects.toMatchObject({ code: 'access_control_self_approval_forbidden', statusCode: 403 });
  });

  test('a hold clear with no recorded proposer is refused', async () => {
    const calls = route([[/FROM platform_feature_legal_hold_clears WHERE id/, { rows: [{ ...clearRow, requested_by: null, first_approved_by: null }] }]]);
    await expect(service.approveLegalHoldClear({ clearId: 'clr-1', adminId: A2 }))
      .rejects.toMatchObject({ code: 'access_control_first_approval_required', statusCode: 409 });
    expect(calls.some((c) => /SET legal_hold = FALSE/.test(c.sql))).toBe(false);
  });

  test('a distinct second admin clears the hold and it is audited', async () => {
    const calls = route([[/FROM platform_feature_legal_hold_clears WHERE id/, { rows: [clearRow] }]]);
    await expect(service.approveLegalHoldClear({ clearId: 'clr-1', adminId: A2 }))
      .resolves.toEqual({ status: 'applied', featureKey: 'templates' });
    expect(calls.some((c) => /SET legal_hold = FALSE/.test(c.sql))).toBe(true);
    expect(audits(calls)).toEqual(['access_control.legal_hold_cleared']);
  });

  test('proposing a clear when no hold is set is rejected', async () => {
    route([[/FOR UPDATE OF f/, { rows: [openRow] }]]);
    await expect(service.proposeLegalHoldClear({ key: 'templates', reason: 'nothing to clear', adminId: A1 }))
      .rejects.toMatchObject({ code: 'legal_hold_not_set', statusCode: 409 });
  });
});
