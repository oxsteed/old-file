'use strict';

/**
 * Dec 1 audit batch (B13, D-1143): the Careers money/market write
 * endpoints require a super-admin — referral payout approve/paid/void,
 * EOR market upsert/revoke, retention-rule upsert, pay-rule upsert.
 * Reads keep the manage_hiring grant. (Route-table assertions, mirroring
 * progressiveAccessCareers.test.js; runtime enforcement is proven by the
 * DB negative test in careers.db.test.js.)
 */

const fs = require('fs');
const path = require('path');

const routes = fs.readFileSync(path.join(__dirname, '..', 'routes', 'careers.js'), 'utf8');

function routeLine(pattern) {
  const line = routes.split('\n').find((l) => pattern.test(l));
  expect(line).toBeDefined();
  return line;
}

describe('careers admin money/market writes require super-admin (B13)', () => {
  test.each([
    ['referral payout approve', /adm\.post\('\/referral-commissions\/:id\(\\\\d\+\)\/approve'/],
    ['referral payout paid', /adm\.post\('\/referral-commissions\/:id\(\\\\d\+\)\/paid'/],
    ['referral payout void', /adm\.post\('\/referral-commissions\/:id\(\\\\d\+\)\/void'/],
    ['EOR market upsert', /adm\.put\('\/eor\/markets'/],
    ['EOR market revoke', /adm\.delete\('\/eor\/markets\/:country\/:region'/],
    ['retention-rule upsert', /adm\.put\('\/retention-rules'/],
    ['pay-rule upsert', /adm\.put\('\/pay-rules\/:code'/],
  ])('%s carries requireSuperAdmin', (_name, pattern) => {
    const line = routeLine(pattern);
    expect(line).toContain('requireSuperAdmin');
    expect(line).not.toContain(', hiring,');
  });

  test('the payout routes keep admin 2FA', () => {
    for (const pattern of [
      /adm\.post\('\/referral-commissions\/:id\(\\\\d\+\)\/approve'/,
      /adm\.post\('\/referral-commissions\/:id\(\\\\d\+\)\/paid'/,
      /adm\.post\('\/referral-commissions\/:id\(\\\\d\+\)\/void'/,
    ]) {
      expect(routeLine(pattern)).toContain('requireAdminTotp');
    }
  });

  test('the reads keep the manage_hiring grant', () => {
    for (const pattern of [
      /adm\.get\('\/referral-commissions'/,
      /adm\.get\('\/eor\/markets'/,
      /adm\.get\('\/retention-rules'/,
      /adm\.get\('\/pay-rules'/,
    ]) {
      const line = routeLine(pattern);
      expect(line).toContain('hiring,');
      expect(line).not.toContain('requireSuperAdmin');
    }
  });

  test('moderation, dispute, ranking and fairness writes keep their grants', () => {
    expect(routeLine(/adm\.post\('\/openings\/:id\(\\\\d\+\)\/moderation'/)).toContain('moderate,');
    expect(routeLine(/adm\.post\('\/disputes\/:id\(\\\\d\+\)\/resolve'/)).toContain('moderate,');
    expect(routeLine(/adm\.put\('\/ranking\/markets\/:market'/)).toContain('moderate,');
    expect(routeLine(/adm\.post\('\/fairness\/run'/)).toContain('moderate,');
  });
});
