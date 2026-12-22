'use strict';

/**
 * Reviewer 851-900 re-audit (2026-12-22), server half: the grant-change
 * queue (886-890) 400s a malformed cursor like the access and
 * provisioning queues, instead of silently restarting at page one.
 * Validation runs before any database read, so no DB is needed here.
 */

const grantChanges = require('../services/access/grantChanges');

describe('grant-change queue cursor validation', () => {
  test.each(['bogus', '12x', '-1', '1.5', '1234567890123456789'])(
    'after=%s is a 400, never page one',
    async (after) => {
      await expect(grantChanges.listChangeQueue({ id: 'reviewer-1' }, { kind: 'suspended', after }))
        .rejects.toMatchObject({ statusCode: 400, code: 'validation_failed', fields: { after: 'invalid' } });
    },
  );

  test('an unknown kind still 400s first', async () => {
    await expect(grantChanges.listChangeQueue({ id: 'reviewer-1' }, { kind: 'nope', after: 'bogus' }))
      .rejects.toMatchObject({ statusCode: 400, code: 'validation_failed', fields: { kind: 'invalid' } });
  });
});
