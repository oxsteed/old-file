'use strict';
// Dec 18 audit findings batch (D-2325..D-2328) regression gates.
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');

describe('learner root-class fixes', () => {
  test('mentor serializer hides review fields by default, owner/admin opt in', () => {
    const { serializeMentorProfile } = require('../services/learnerMentoring');
    const row = { id: 'p1', user_id: 'u1', first_name: 'A', last_name: 'B', approval_status: 'rejected', reviewed_at: 'x', review_note: 'secret note' };
    expect(serializeMentorProfile(row)).not.toHaveProperty('reviewNote');
    expect(serializeMentorProfile(row, { includeReview: true }).reviewNote).toBe('secret note');
  });
  test('empty share/link selection is refused', () => {
    const { cleanSelection } = require('../services/learnerPortfolio');
    const items = [{ kind: 'work_sample', workSampleId: 's1' }];
    expect(cleanSelection({ workSampleIds: [], skillNames: [] }, items)).toBe(false);
    expect(cleanSelection({ workSampleIds: ['s1'], skillNames: [] }, items)).toEqual({ workSampleIds: ['s1'], skillNames: [] });
  });
  test('completion derives XP from guide row, consent rechecked, locks present', () => {
    expect(read('server/controllers/learnController.js')).toContain("status = 'published'");
    expect(read('server/controllers/learnController.js')).not.toContain('const { guide_id, difficulty }');
    expect(read('server/controllers/learnerAssessmentController.js')).toContain('G16-A21');
    expect(read('server/controllers/learnerPortfolioController.js')).toContain('FOR UPDATE');
    expect(read('server/services/learnerMentoring.js')).toContain('COALESCE(sub.revision_of_id, f.submission_id)');
    expect(read('server/migrations/20261218221000_learner_revision_one_open.sql')).toContain("WHERE status = 'open'");
  });
});

describe('partner/bookkeeper/credit honesty', () => {
  test('pickup is ready, never shipped; effective currency; export guards', () => {
    expect(read('server/controllers/affiliatePayoutsController.js')).toContain('supplier_order_ready');
    expect(read('server/services/affiliateSupplierKits.js')).toContain('effectiveCurrency');
    expect(read('server/routes/affiliatePayouts.js')).toContain("earnings-export.csv', requireAuth, rejectImpersonated");
    expect(read('server/controllers/affiliatePayoutsController.js')).toContain('legacy_buyer_rebate_not_payable');
  });
  test('invoice link verifies tx, report lifecycle, HMAC fail-closed, no USD relabel', () => {
    expect(read('server/controllers/businessInvoiceController.js')).toContain('business_invoice_payment_amount_mismatch');
    expect(read('server/routes/statementAdmin.js')).toContain("router.patch('/ops/reports/:id'");
    expect(read('server/routes/auditRequests.js')).toContain("NODE_ENV === 'production' ? null");
    expect(read('server/services/investorInvitationService.js')).toContain("NODE_ENV === 'production' ? null");
    expect(read('client/src/lib/format.js')).not.toContain('fall back to USD');
  });
  test('credit offset rendered, notice URL, cash-in restriction, suspension notice', () => {
    expect(read('client/src/pages/CreditCashbackStationsPage.jsx')).toContain('negativeOffsetMinor');
    expect(read('client/src/pages/food/WalletPage.jsx')).toContain('bonusBalances.map');
    expect(read('server/services/creditBonusNotifications.js')).toContain('/oxsteed-credit/cashback-stations');
    expect(read('server/services/creditStationsService.js')).toContain('station_cash_in_restricted');
    expect(read('server/services/creditStationsService.js')).toContain('credit_station_suspended');
  });
  test('new notice types exist in catalog and x5 i18n', () => {
    const catalog = read('server/utils/notificationTypeCatalog.js');
    const i18n = read('server/utils/i18n.js');
    for (const type of ['supplier_order_ready', 'statement_report_updated', 'credit_station_suspended', 'learn_mentor_matched', 'learn_assessment_withdrawn']) {
      expect(catalog).toContain(type);
      expect(i18n).toContain(`${type}: {`);
    }
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const credit = JSON.parse(read(`client/src/i18n/locales/${lang}/credit.json`));
      expect(credit.cashback.negativeOffset).toBeTruthy();
      const main = JSON.parse(read(`client/src/locales/${lang}.json`));
      expect(JSON.stringify(main)).toContain('linkExpired');
    }
  });
});
