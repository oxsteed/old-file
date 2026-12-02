'use strict';

jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('../services/mediaSafetyPolicy', () => ({
  postVerdictAllowed: jest.fn(() => true),
  assetReady: jest.fn(() => true),
}));

const audit = require('../services/auditService');
const { executePostRestore } = require('../services/mediaPostRestoreService');

function mockClient(onceValues) {
  const client = { query: jest.fn(), release: jest.fn() };
  for (const value of onceValues) client.query.mockResolvedValueOnce(value);
  return client;
}

function postRow(overrides = {}) {
  return {
    id: 'post-1', visibility: 'removed', moderation_state: 'admin_removed',
    moderation_updated_by: 'admin-0', csam_status: 'passed', processing_status: 'ready',
    current_actor_verified: true, actor_type: 'creator', ...overrides,
  };
}

describe('mediaPostRestore executor (Dec 2 B12, P2-14)', () => {
  beforeEach(() => jest.clearAllMocks());

  test('second admin applies the restore, lifts revocation markers, and audits', async () => {
    const client = mockClient([
      { rows: [postRow()] }, // post FOR UPDATE
      { rows: [] }, // assets FOR UPDATE
      {}, // UPDATE media_posts
      {}, // UPDATE media_post_assets
      {}, // UPDATE media_asset_cleanup_jobs
    ]);

    const result = await executePostRestore({
      client,
      payload: { postId: 'post-1', reason: 'Takedown was a mistake', requesterUserId: 'admin-1', removedBy: 'admin-0' },
      actorUserId: 'admin-2',
      requestIp: '127.0.0.1',
    });

    expect(result).toEqual({ postId: 'post-1', restored: true, moderation_state: 'clear' });
    const postUpdate = client.query.mock.calls.find(([sql]) => sql.includes('UPDATE media_posts'));
    expect(postUpdate[1]).toEqual(['post-1', 'Takedown was a mistake', 'admin-2']);
    const assetUpdate = client.query.mock.calls.find(([sql]) => sql.includes('UPDATE media_post_assets'));
    expect(assetUpdate[0]).toContain("'dmca_removed'");
    expect(audit.logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: 'admin-2', action: 'media_post_restored', client, throwOnError: true,
    }));
  });

  test('the requesting admin cannot execute their own restore', async () => {
    const client = mockClient([]);
    await expect(executePostRestore({
      client,
      payload: { postId: 'post-1', reason: 'Takedown was a mistake', requesterUserId: 'admin-1' },
      actorUserId: 'admin-1',
      requestIp: '127.0.0.1',
    })).rejects.toMatchObject({ statusCode: 403, code: 'media_restore_self_approval' });
    expect(client.query).not.toHaveBeenCalled();
  });

  test('the admin who removed the post cannot approve its restore (payload)', async () => {
    const client = mockClient([]);
    await expect(executePostRestore({
      client,
      payload: { postId: 'post-1', reason: 'Takedown was a mistake', requesterUserId: 'admin-1', removedBy: 'admin-2' },
      actorUserId: 'admin-2',
      requestIp: '127.0.0.1',
    })).rejects.toMatchObject({ statusCode: 403, code: 'media_restore_remover_approval' });
    expect(client.query).not.toHaveBeenCalled();
  });

  test('the remover is refused even when the payload omits removedBy (row check)', async () => {
    const client = mockClient([{ rows: [postRow({ moderation_updated_by: 'admin-2' })] }]);
    await expect(executePostRestore({
      client,
      payload: { postId: 'post-1', reason: 'Takedown was a mistake', requesterUserId: 'admin-1' },
      actorUserId: 'admin-2',
      requestIp: '127.0.0.1',
    })).rejects.toMatchObject({ statusCode: 403, code: 'media_restore_remover_approval' });
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE media_posts'))).toBe(false);
  });

  test('an already-public post fails closed instead of re-applying', async () => {
    const client = mockClient([{ rows: [postRow({ visibility: 'public', moderation_state: 'clear' })] }]);
    await expect(executePostRestore({
      client,
      payload: { postId: 'post-1', reason: 'Takedown was a mistake', requesterUserId: 'admin-1', removedBy: 'admin-0' },
      actorUserId: 'admin-2',
      requestIp: '127.0.0.1',
    })).rejects.toMatchObject({ statusCode: 409, code: 'media_restore_not_removed' });
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE media_posts'))).toBe(false);
  });

  test('a DMCA restore applies when the reference matches a recorded counter-notice', async () => {
    const client = mockClient([
      { rows: [postRow({ moderation_state: 'dmca_removed' })] },
      { rows: [{ id: 'notice-1' }] }, // counter-notice lookup hit
      { rows: [] },
      {}, {}, {},
    ]);
    const result = await executePostRestore({
      client,
      payload: { postId: 'post-1', reason: 'Counter-notice verified', counterNoticeRef: 'CN-2026-10-14-001', requesterUserId: 'admin-1', removedBy: 'admin-0' },
      actorUserId: 'admin-2',
      requestIp: '127.0.0.1',
    });
    expect(result.restored).toBe(true);
    const auditCall = audit.logAdminAction.mock.calls[0][0];
    expect(auditCall.after.counter_notice_ref).toBe('CN-2026-10-14-001');
  });

  test('a DMCA restore with an unrecorded reference fails closed', async () => {
    const client = mockClient([
      { rows: [postRow({ moderation_state: 'dmca_removed' })] },
      { rows: [] }, // counter-notice lookup miss
    ]);
    await expect(executePostRestore({
      client,
      payload: { postId: 'post-1', reason: 'Takedown was a mistake', counterNoticeRef: 'CN-2026-99-999', requesterUserId: 'admin-1', removedBy: 'admin-0' },
      actorUserId: 'admin-2',
      requestIp: '127.0.0.1',
    })).rejects.toMatchObject({ statusCode: 400, code: 'media_restore_dmca_ref_unknown' });
    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE media_posts'))).toBe(false);
  });

  test('a safety-blocked post cannot be restored by the executor', async () => {
    const client = mockClient([{ rows: [postRow({ moderation_state: 'safety_blocked' })] }]);
    await expect(executePostRestore({
      client,
      payload: { postId: 'post-1', reason: 'Takedown was a mistake', requesterUserId: 'admin-1', removedBy: 'admin-0' },
      actorUserId: 'admin-2',
      requestIp: '127.0.0.1',
    })).rejects.toMatchObject({ statusCode: 409, code: 'media_restore_safety_blocked' });
  });
});
