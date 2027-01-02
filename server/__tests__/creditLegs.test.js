'use strict';
/** Credit legs gate (D-2373..D-2379): claim codes, Creole voice,
 * liquidity forecast, mystery registry, retail payable read model,
 * Credit-rail refund clawback gate, tender exclusion registry. */
const fs = require('fs');
const path = require('path');
const legs = require('../services/creditLegsService');
const tender = require('../services/bonusTenderService');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const readClient = (f) => fs.readFileSync(path.join(__dirname, '../../client/src', f), 'utf8');

describe('claim codes (D-2373)', () => {
  test('generated codes are grouped, unambiguous, and hash-stable', () => {
    for (let i = 0; i < 50; i += 1) {
      const code = legs.generateClaimCode();
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
      expect(legs.normalizeClaimCode(code)).toHaveLength(16);
      expect(legs.claimCodeHash(code)).toBe(legs.claimCodeHash(code.toLowerCase().replace(/-/g, ' ')));
    }
  });
  test('lookalike letters normalize, garbage fails closed', () => {
    expect(legs.normalizeClaimCode('oooo-llll-iiii-0000')).toBe('0000111111110000');
    expect(legs.normalizeClaimCode('short')).toBeNull();
    expect(legs.normalizeClaimCode('')).toBeNull();
    expect(legs.claimCodeHash('not a code')).toBeNull();
  });
  test('issue escrows inventory and redeem is PIN-bound single-use', () => {
    const src = read('services/creditLegsService.js');
    expect(src).toContain("kind: 'claim_issue'");
    expect(src).toContain('balance_minor - inv.reserved_minor');
    expect(src).toContain('await stations.verifyPin(customerUserId, pin)');
    expect(src).toContain("status='redeemed'");
    expect(src).toContain('station_self_transaction');
    expect(src).toContain('returnClaimEscrow');
    // A replay never re-shows the printed code.
    expect(src).toContain('code: null');
  });
});

describe('liquidity forecast (D-2375)', () => {
  test('no flow is unknown, net inflow is surplus', () => {
    expect(legs.liquidityForecast({ inventoryMinor: 1000 }).risk).toBe('unknown');
    expect(legs.liquidityForecast({
      inventoryMinor: 1000, cashInMinor: 100, cashOutMinor: 500,
    }).risk).toBe('surplus');
  });
  test('days of cover drives the risk band from real net outflow', () => {
    // Net outflow 2800 over 28 days = 100/day; 250 available = 2 days.
    const critical = legs.liquidityForecast({
      inventoryMinor: 300, reservedMinor: 50, cashInMinor: 2800,
    });
    expect(critical).toMatchObject({ availableMinor: 250, netDailyOutflowMinor: 100, daysOfCover: 2, risk: 'critical' });
    expect(legs.liquidityForecast({ inventoryMinor: 500, cashInMinor: 2800 }).risk).toBe('low');
    expect(legs.liquidityForecast({ inventoryMinor: 5000, cashInMinor: 2800 }).risk).toBe('ok');
    // Claim issue is outflow, claim return is inflow; redeem moves no inventory.
    expect(legs.liquidityForecast({
      inventoryMinor: 5000, claimIssueMinor: 2800, claimReturnMinor: 2800,
    }).risk).toBe('surplus');
  });
});

describe('mystery checks (D-2376)', () => {
  test('outcome requires every field and fails on any miss', () => {
    const pass = {
      parPricingHonored: true, receiptGiven: true,
      pinNotRequested: true, availabilityHonest: true,
    };
    expect(legs.mysteryOutcome(pass).status).toBe('passed');
    expect(legs.mysteryOutcome({ ...pass, pinNotRequested: false }).status).toBe('failed');
    expect(() => legs.mysteryOutcome({ parPricingHonored: true }))
      .toThrow(/requires receiptGiven/);
  });
  test('a failure flags for review and never suspends', () => {
    const src = read('services/creditLegsService.js');
    expect(src).toContain("'mystery_check_failed'");
    expect(src).not.toContain('suspendStation');
  });
});

describe('retail seller payable (D-2377)', () => {
  test('unallocated refund, fee or nonexistent retail payout rail are never guessed', () => {
    expect(legs.retailSellerPayable({
      lineTotalMinor: 1000, orderTotalMinor: 2000, refundedMinor: 500,
    })).toEqual({
      grossMinor: 1000, refundShareMinor: null, payableMinor: null,
      platformFeeKnown: false, payoutState: 'rail_not_available',
    });
    expect(legs.retailSellerPayable({
      lineTotalMinor: 1000, orderTotalMinor: 1000, refundedMinor: 99999, platformFeeMinor: 0,
    })).toMatchObject({ payableMinor: null, refundShareMinor: null, platformFeeKnown: true });
  });
});

describe('tender exclusions (D-2379)', () => {
  test('registry covers every parked context with a stable reason', () => {
    for (const context of [
      'offline_job', 'cash_job', 'food_pay_at_restaurant', 'food_direct_payment',
      'guest_checkout', 'kiosk_checkout', 'impersonated_session',
      'fx_converted_job_credit', 'job_change_order_repricing',
      'in_person_bonus_spend', 'retail_bonus_only_partial_refund',
    ]) {
      expect(tender.tenderExclusionReason(context)).toBeTruthy();
    }
    expect(tender.tenderExclusionReason(null)).toBeNull();
    expect(tender.tenderExclusionReason('retail_checkout')).toBeNull();
  });
  test('quote hides an excluded tender with its reason, spend refuses', async () => {
    const quote = await tender.quoteBonusTender({
      userId: 'u1', currencyCode: 'USD', totalMinor: 1000,
      vertical: 'food', context: 'food_pay_at_restaurant',
    });
    expect(quote).toMatchObject({ bonusMinor: 0, enabled: false, excludedReason: 'in_person_no_settlement_leg' });
    await expect(tender.spendBonusTender({
      userId: 'u1', currencyCode: 'USD', amountMinor: 100,
      referenceType: 'food_order', referenceId: '1', context: 'guest_checkout',
    })).rejects.toMatchObject({ code: 'bonus_tender_excluded' });
  });
  test('call sites pass their context to the registry', () => {
    expect(read('controllers/foodController.js')).toContain("'food_pay_at_restaurant'");
    expect(read('controllers/cartCheckoutController.js')).toContain("'guest_checkout'");
  });
});

describe('Credit-rail refund clawback gate (D-2378)', () => {
  test('reconcile and sweep read the Credit refund stamp', () => {
    const src = read('services/jobCashbackService.js');
    expect(src).toContain('COALESCE(refunded_minor, 0) > 0');
    expect(src).toContain('creditRefunded');
    const migration = read('migrations/20261219230000_credit_legs.sql');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS refunded_minor');
    expect(migration).toContain('credit_station_claim_codes');
    expect(migration).toContain('credit_station_mystery_checks');
    expect(migration).toContain("'claim_issue','claim_redeem','claim_return'");
    // Constraint guard is scoped to its table.
    expect(migration).toContain("conrelid = 'credit_station_transactions'::regclass");
  });
});

describe('Creole voice and surfaces (D-2374)', () => {
  test('page speaks ht-HT and never fr-HT, claim UI is wired', () => {
    const page = readClient('pages/CreditCashbackStationsPage.jsx');
    expect(page).not.toContain('fr-HT');
    expect(page).toContain('creoleVoiceMissing');
    expect(page).toContain('voiceNoCreole');
    expect(page).toContain('/claim-codes');
    expect(page).toContain('claim-codes/redeem');
    const voice = readClient('pages/creditVoice.js');
    expect(voice).toContain("'ht-HT'");
  });
  test('admin surfaces liquidity, mystery, and retail payables', () => {
    const admin = readClient('admin/pages/CreditCashbackStationsAdmin.jsx');
    expect(admin).toContain('liquidity-forecast');
    expect(admin).toContain('mystery-checks');
    expect(admin).toContain('retail-seller-payables');
    const routes = read('routes/creditCashbackStations.js');
    expect(routes).toContain("'/admin/liquidity-forecast'");
    expect(routes).toContain("'/stations/claim-codes/redeem'");
  });
  test('new cashback keys exist in all five locales', () => {
    const keys = [
      'claimTitle', 'claimNote', 'claimIssue', 'claimCodeOnce', 'claimRedeem',
      'claimCodeLabel', 'claimCancel', 'claimStatusIssued', 'claimStatusRedeemed',
      'claimStatusCancelled', 'claimStatusExpired', 'claimExpiresOn', 'claimEmpty',
      'voiceNoCreole', 'liquidityTitle', 'liquidityDaysCover', 'liquidityRiskCritical',
      'liquidityRiskLow', 'liquidityRiskOk', 'liquidityRiskUnknown', 'liquidityRiskSurplus',
      'mysteryTitle', 'mysterySchedule', 'mysteryRecord', 'mysteryPar', 'mysteryReceipt',
      'mysteryPin', 'mysteryAvailability', 'mysteryStatusScheduled', 'mysteryStatusPassed',
      'mysteryStatusFailed', 'retailPayableTitle', 'retailPayableNote', 'retailPayableOrders',
    ];
    for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
      const catalog = JSON.parse(readClient(`i18n/locales/${loc}/credit.json`));
      for (const key of keys) {
        expect(typeof catalog.cashback[key]).toBe('string');
        expect(catalog.cashback[key].length).toBeGreaterThan(0);
        expect(catalog.cashback[key]).not.toContain('—');
      }
    }
  });
});
