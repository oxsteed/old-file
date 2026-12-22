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
  'server/services/pricingService.js',
  'server/pricing/pricingRegistry.js',
  'client/src/admin/pages/super/PricingConfig.jsx',
  'server/utils/feeCalculator.js',
  'server/services/feeService.js',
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
if (failures) {
  console.error(`hardcoded-fee gate FAILED (${failures}). Read the rate from the pricing registry.`);
  process.exit(1);
}
console.log('hardcoded-fee gate passed');
