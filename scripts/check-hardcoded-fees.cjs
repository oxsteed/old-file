'use strict';
/**
 * Hardcoded-fee gate: user-visible pricing surfaces and the legacy fee
 * modules must read rates from the pricing registry
 * (server/pricing/pricingRegistry.js / GET /api/pricing), never from a
 * literal. Ratchet scope starts with the surfaces the registry owns;
 * widen SURFACES as more pages migrate, never narrow it.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SURFACES = [
  'client/src/pages/PricingPage.jsx',
  'client/src/pages/ProPage.jsx',
  'client/src/pages/UpgradePage.jsx',
  'client/src/pages/JoinPage.jsx',
  'client/src/utils/footerNavigation.js',
  'server/pricing/pricingRegistry.js',
  'client/src/admin/pages/super/PricingConfig.jsx',
  'server/utils/feeCalculator.js',
  'client/src/pages/QrGeneratorLandingPage.jsx',
  'client/src/pages/DeliveryLandingPage.jsx',
  'client/src/components/booking/BookingMoneyBreakdown.jsx',
  'client/src/admin/pages/super/MoneyPage.jsx',
  'server/controllers/configController.js',
  'server/controllers/feeConfigController.js',
  'server/services/diditWorkflowRouting.js',
  'server/services/creditStationsService.js',
  'server/services/localDeliveryPricing.js',
  'server/services/consultantCutService.js',
  'server/services/foodCashbackService.js',
  'server/services/businessInvoiceStripeConnectService.js',
  'server/services/restaurantPosTerminalService.js',
];
// Fee-shaped literals: a percent near fee/commission/cashback words, a
// dollar price near verification/subscription words, or a bare rate
// fraction assigned to a fee-named variable.
const PATTERNS = [
  /\b\d+(?:\.\d+)?\s*%\s*(?:platform|commission|service fee|cashback|fee)\b/i,
  /\b(?:platform fee|commission|service fee|cashback|verification|subscription)\b[^.\n]{0,40}\$\s?\d/i,
  /\b(?:platform_pct|feeRate|commissionRate|rateBps)\s*[:=]\s*0?\.\d+/,
  /\b(?:proMonthly|proYearly|PRO_MONTHLY|PRO_YEARLY|DEFAULT_PRICE_CENTS)\s*[:=]\s*\d/,
  /\bflatMinorUsd\s*:\s*\d{3,}/,
  /FOOD_CARD_FEE_BPS|INVOICE_CARD_FEE_BPS|DIDIT_VERIFICATION_(CREDIT_)?PRICE/,
  /platform_fee_(starter|pro|elite|broker)\b/,
  /consulting_(starter|pro|elite|broker)\b/,
];

let failures = 0;
for (const rel of SURFACES) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) {
    console.error(`hardcoded-fee gate: missing surface ${rel}`);
    failures += 1;
    continue;
  }
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    for (const pattern of PATTERNS) {
      if (pattern.test(code)) {
        console.error(`hardcoded-fee gate: ${rel}:${i + 1}: ${line.trim()}`);
        failures += 1;
      }
    }
  });
}
// Locale copy for pricing surfaces must not carry fee literals either:
// the number belongs to the registry, the copy stays generic.
for (const loc of ['en', 'es', 'fr', 'ht', 'ar']) {
  const file = path.join(ROOT, `client/src/locales/${loc}.json`);
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  const paths = [
    ['pricingPage'], ['qrLanding', 'feesDesc'], ['delivery', 'pricing', 'platformFee'],
    ['upgrade', 'platformFee'], ['pro', 'billingBody'],
    ['helperRegister', 'step5', 'proPrice'], ['helperRegister', 'step7', 'proLabel'],
    ['superPricingOverrides', 'infoFallback'],
  ];
  const walk = (value, trail) => {
    if (typeof value === 'string') {
      if (/\d+(?:[.,]\d+)?\s*%|\$\s?\d|\d+(?:[.,]\d+)?\s*\$/.test(value)) {
        console.error(`hardcoded-fee gate: ${loc}.json ${trail}: ${value}`);
        failures += 1;
      }
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) walk(v, `${trail}.${k}`);
    }
  };
  for (const trail of paths) {
    let cur = catalog;
    for (const key of trail) cur = cur && cur[key];
    if (cur != null) walk(cur, trail.join('.'));
  }
}
if (failures) {
  console.error(`hardcoded-fee gate FAILED (${failures}). Read the rate from the pricing registry.`);
  process.exit(1);
}
console.log('hardcoded-fee gate passed');
