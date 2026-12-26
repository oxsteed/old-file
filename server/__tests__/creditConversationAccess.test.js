'use strict';

/**
 * D-2485/D-2486 regression gate.
 *
 * Credit is a wallet capability, not the customer persona: switching
 * into helper/owner mode must not strand a person's own wallet, and
 * admin/employee roles must still fail closed. Conversation access is
 * canonical: membership alone is not a read grant, so every Messages
 * surface goes through chatThreadAccess.conversationParticipantSql
 * (membership expiry + message permission scope) instead of a local
 * "customer OR helper OR any active member" fragment.
 */

const fs = require('fs');
const path = require('path');

require('./setup');
const {
  CREDIT_WALLET_ROLES,
  hasCreditWalletCapability,
} = require('../services/creditWalletCapability');
const { conversationParticipantSql } = require('../services/chatThreadAccess');

const SERVER = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(SERVER, rel), 'utf8');

describe('D-2485 credit wallet capability', () => {
  test('eligible wallet-owner roles pass in any persona mode', () => {
    expect(CREDIT_WALLET_ROLES).toEqual(['customer', 'helper', 'helper_pro', 'broker']);
    for (const role of CREDIT_WALLET_ROLES) {
      expect(hasCreditWalletCapability(role)).toBe(true);
    }
  });

  test('wrong-person roles fail closed', () => {
    for (const role of ['admin', 'super_admin', 'employee', 'support_agent', '', null, undefined]) {
      expect(hasCreditWalletCapability(role)).toBe(false);
    }
  });

  test('no Credit surface reintroduces a customer-only role gate', () => {
    const files = [
      'routes/oxsteedCredit.js',
      'controllers/oxsteedCreditController.js',
      'controllers/oxsteedCreditWithdrawalController.js',
      'controllers/oxsteedCreditTopupController.js',
      'controllers/oxsteedCreditCardController.js',
      'services/oxsteedCreditService.js',
      'services/oxsteedCreditAdminService.js',
      'services/oxsteedCreditCardService.js',
    ];
    for (const file of files) {
      const src = read(file);
      expect(src).not.toMatch(/role\s*=\s*'customer'/);
      expect(src).not.toMatch(/role\s*!==\s*'customer'/);
      expect(src).not.toMatch(/requireRole\('customer'\)/);
      expect(src).not.toContain("('customer')");
    }
    expect(read('routes/oxsteedCredit.js')).toMatch(/requireRole\(\.\.\.CREDIT_WALLET_ROLES\)/);
  });

  test('migration widens every customer-only wallet guard to the eligible set', () => {
    const sql = read('migrations/20261222160000_credit_wallet_capability_roles.sql');
    const widened = sql.match(/IN \('customer','helper','helper_pro','broker'\)/g) || [];
    expect(widened.length).toBeGreaterThanOrEqual(10);
    for (const fn of [
      'validate_oxsteed_credit_customer_activity',
      'validate_oxsteed_credit_hold_customer_activity',
      'validate_oxsteed_credit_entitlement_owner',
      'validate_oxsteed_credit_entitlement_customer_activity',
      'validate_oxsteed_credit_transaction_actor_identity',
      'validate_oxsteed_credit_dispute_integrity',
      'validate_oxsteed_credit_dispute_actor_evidence',
      'validate_oxsteed_credit_hold_actor_evidence',
      'suspend_oxsteed_credit_customer_access_on_deactivation',
    ]) {
      expect(sql).toContain(`CREATE OR REPLACE FUNCTION ${fn}()`);
    }
    // Only the header comment may still spell the old predicate.
    const predicates = sql.match(/role = 'customer'/g) || [];
    expect(predicates.length).toBeLessThanOrEqual(1);
  });
});

describe('D-2486 canonical conversation access', () => {
  test('fragment enforces membership expiry and message permission scope', () => {
    const sql = conversationParticipantSql('$2');
    expect(sql).toContain('c.customer_id = $2');
    expect(sql).toContain('access_valid_until');
    expect(sql).toContain('expires_at');
    expect(sql).toContain("'messages.view_all'");
    expect(sql).toContain("'messages.view_assigned'");
    expect(sql).toContain("'business.view'");
    expect(sql).not.toContain("'messages.reply'");
  });

  test('reply action additionally requires messages.reply', () => {
    expect(conversationParticipantSql('$2', { action: 'reply' })).toContain("'messages.reply'");
  });

  test('site-contact leg is opt-in only', () => {
    expect(conversationParticipantSql('$2')).not.toContain('site_contact_user_id');
    expect(conversationParticipantSql('$2', { includeSiteContact: true }))
      .toContain('site_contact_user_id');
  });

  test('rejects non-placeholder user params and unknown actions', () => {
    expect(() => conversationParticipantSql('1; DROP TABLE users')).toThrow(TypeError);
    expect(() => conversationParticipantSql('$2', { action: 'admin' })).toThrow(TypeError);
  });

  test('Messages surfaces use the canonical fragment, no local member bypass', () => {
    const files = [
      'controllers/msgMoneyController.js',
      'controllers/messageSearchController.js',
      'controllers/messageComposerController.js',
      'controllers/msgTrustController.js',
      'controllers/msgNotifyController.js',
      'controllers/messageDisplayPrefsController.js',
      'controllers/chatQuotesController.js',
      'controllers/messageListController.js',
      'controllers/chatClientIntakeController.js',
      'utils/conversationAccess.js',
    ];
    for (const file of files) {
      const src = read(file);
      // No hand-rolled participant leg admitting the raw helper party.
      expect(src).not.toMatch(/OR c\.helper_id = \$\d/);
      // Every active-member check must also close on membership expiry.
      for (const match of src.matchAll(/status = 'active'/g)) {
        if (!src.slice(Math.max(0, match.index - 200), match.index).includes('business_members')) continue;
        const window = src.slice(match.index, match.index + 400);
        expect(window).toContain('access_valid_until');
        expect(window).toContain('expires_at');
      }
    }
    for (const file of [...files.slice(0, 6), 'utils/conversationAccess.js']) {
      expect(read(file)).toContain('conversationParticipantSql');
    }
    expect(read('controllers/chatQuotesController.js')).toContain('assertConversationParticipant');
    // Shadow guest-access copies stay deleted.
    expect(read('controllers/chatQuotesController.js'))
      .not.toMatch(/async function assertGuestInquiryAccess/);
    expect(read('controllers/messageListController.js'))
      .not.toMatch(/FROM business_members/);
  });
});
