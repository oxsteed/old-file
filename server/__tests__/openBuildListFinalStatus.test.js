'use strict';

const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(repoRoot, rel), 'utf8');

describe('open build list — source pins (final pass)', () => {
  test('CREDIT-P2-1: participant apply uses mutation limiter and no-store', () => {
    const index = read('server/index.js');
    expect(index).toMatch(/\/api\/oxsteed-credit\/participants\/apply[\s\S]*creditMutationLimiter/);
    expect(index).toContain('noStoreCreditResponse');
  });

  test('CREDIT-P2-3: top-up drawer surfaces missing Stripe key', () => {
    const panel = read('client/src/components/credit/OxsteedCreditTopupPanel.jsx');
    expect(panel).toContain('walletTopup.unavailableTitle');
    expect(panel).toMatch(/if \(!stripePromise && step !== 'viewing' && !readOnlyRecord\)/);
    expect(panel).toMatch(/const begin = async[\s\S]*?if\(!stripePromise\|\|disabled\|\|readOnlyRecord/);
  });

  test('CREDIT-P2-4: cards CSS uses theme tokens', () => {
    const css = read('client/src/pages/food/OxsteedCreditCardsPage.css');
    expect(css).toContain('var(--oc-surface-soft)');
    expect(css).not.toMatch(/background:\s*#fff\b/);
  });

  test('CREDIT-P2-6: account-details mint writes audit events', () => {
    const svc = read('server/services/oxsteedCreditService.js');
    expect(svc).toContain('credit.account_number.issued');
    expect(svc).toContain('credit.member_code.issued');
  });

  test('P3 Credit: transfer placeholder leads with member code', () => {
    const en = read('client/src/i18n/locales/en/credit.json');
    expect(en).toMatch(/Member code, account number/);
  });

  test('P3 Credit: statement period help is UTC-explicit but readable', () => {
    const page = read('client/src/pages/food/CreditStatementsPage.jsx');
    expect(page).not.toMatch(/Dates use UTC\./);
    expect(page).toContain('UTC calendar months');
  });

  test('N-15: mobile hides Ctrl K hint', () => {
    const css = read('client/src/index.css');
    expect(css).toContain('.ox-nav-kbd-hint');
    const nav = read('client/src/components/Navbar.jsx');
    expect(nav).toContain('ox-nav-kbd-hint');
  });

  test('N-7: account menu shows resolved name', () => {
    const nav = read('client/src/components/Navbar.jsx');
    expect(nav).toContain('ox-nav-account-name');
    expect(nav).toContain('accountIdentity');
  });

  test('LB-3/LB-4/LB-5/LB-7: brand chrome pins', () => {
    expect(read('server/controllers/businessQuotesController.js')).toContain('business_name');
    expect(read('client/src/index.css')).toContain('ox-brand-icon');
    expect(read('client/src/App.jsx')).toMatch(/business-launch-status[\s\S]*PageShell/);
    // Tenant identity contract supersedes the FoodBrand showLabel pin:
    // tenant logo/initial and name lead, OxSteed only as powered-by.
    expect(read('client/src/pages/food/foodShared.jsx')).not.toContain('export function FoodBrand');
    expect(read('client/src/pages/food/FoodKioskPage.jsx')).toContain('TenantIdentity');
    expect(read('client/src/components/TenantIdentity.jsx')).toContain('ti-mark--initial');
  });

  test('F-07: OTP never sends to caller-supplied phone', () => {
    const auth = read('server/controllers/authController.js');
    const otp = auth.slice(auth.indexOf('async function requestOTP('), auth.indexOf('async function verifyOTP('));
    expect(otp).toContain('caller-supplied phone');
    expect(otp).toContain("const wantsSms = req.body?.channel === 'sms' || Boolean(req.body?.phone)");
    expect(otp).toMatch(/const matchedSmsTarget = wantsSms && canonicalPhone && canonicalPhone === verifiedPhone\s*\? recoveryContactRead\.verifiedSmsTarget\(pending\) : null/);
    expect(otp).toContain('sendOTPSMS(smsTarget, otp)');
    expect(otp.match(/sendOTPSMS\s*\(/g)).toHaveLength(1);
    expect(otp).toContain('contact_credential_generation = $5');
    expect(otp).toContain('pending.contact_credential_generation, ...claimContact');
    expect(otp).toContain('phone_verified IS TRUE AND email_verified IS TRUE AND phone_number IS NOT DISTINCT FROM');
    expect(otp).toContain('pending.email_verified === true');
    expect(otp).toMatch(/const smsTarget = recoveryContactRead\.encrypted[\s\S]*?canonicalPhone[\s\S]*?: matchedSmsTarget/);
    const reader = read('server/security/userContactRead.js');
    expect(reader).toContain('row.phone_verified !== true');
    expect(reader).toContain('canonical === verified ? row.phone : null');
  });

  test('C-11: dispute refunds always queue', () => {
    const dispute = read('server/controllers/disputeAdminController.js');
    expect(dispute).toContain('forceQueue: true');
  });

  test('R-11: businessGate documents enforce as default', () => {
    const gate = read('server/services/access/businessGate.js');
    expect(gate).toMatch(/default is[\s\S]*enforce/);
  });

  test('AD-P2-12: retired requireAdmin2FA helper removed', () => {
    const hits = [];
    function walk(dir) {
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory() && ent.name !== 'node_modules' && ent.name !== '__tests__') walk(full);
        else if (ent.isFile() && full.endsWith('.js')) {
          const txt = fs.readFileSync(full, 'utf8');
          if (/\b(requireAdmin2FA|function requireAdmin2FA)\b/.test(txt)) hits.push(full);
        }
      }
    }
    walk(path.join(repoRoot, 'server'));
    expect(hits).toEqual([]);
  });
});