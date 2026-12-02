import fs from 'node:fs';
import path from 'node:path';
import { lenderEmailEn } from './lender-email-en.mjs';
import { lenderEmailEs, lenderEmailFr, lenderEmailHt, lenderEmailAr } from './lender-email-translated.mjs';
import { lenderUiGapEs, lenderUiGapFr, lenderUiGapHt } from './lender-ui-gap.mjs';
import { lenderUiGapAr } from './lender-ui-gap-ar.mjs';

const root = new URL('../src/locales/', import.meta.url);
const overrides = JSON.parse(fs.readFileSync(new URL('./lender-locale-overrides.json', import.meta.url), 'utf8'));
const langs = ['ar', 'bn', 'de', 'en', 'es', 'fr', 'hi', 'ht', 'id', 'it', 'ja', 'ko', 'pt', 'ru', 'sw', 'th', 'tr', 'ur', 'vi', 'zh'];

const lenderPack = {
  common: {
    loading: 'Loading…',
    notAvailable: 'The Lender sector is not available for your account yet.',
    inviteRequired: 'Lender access is invite-only. You need an approved lender invitation before you can view raises or fund slices.',
  },
  calculator: {
    interestStartNotice: 'Interest starts when your funds are confirmed by OxSteed, not when you reserve a slice.',
    withdrawalNotice: 'Any withdrawal requires 30 days’ notice and approval from two distinct administrators before release to your bank account.',
    amountLabel: 'Your lending amount',
    amountHint: 'Remaining capacity {{remaining}}. Minimum slice {{minimum}}.',
    noMinimum: 'none',
    intervalLabel: 'Payout interval (months)',
    interestStartLabel: 'Illustrative interest start date',
    summaryTitle: 'Return summary',
    paymentPerPayout: 'Payment per full interval',
    payoutCount: 'Number of interest payouts',
    totalInterest: 'Total interest',
    totalReturned: 'Total returned (principal + interest)',
    effectiveYield: 'Effective annual yield',
    maturityDate: 'Maturity date',
    scheduleTitle: 'Payout schedule',
    table: { date: 'Date', kind: 'Type', amount: 'Amount' },
    kind: { interest: 'Interest', principal: 'Principal return' },
    errors: {
      invalid_principal: 'Enter a valid lending amount.',
      invalid_rate: 'This raise has an invalid rate.',
      invalid_term: 'This raise has an invalid term.',
      invalid_interval: 'Choose a valid payout interval.',
      interval_exceeds_term: 'The payout interval cannot be longer than the term.',
      invalid_start_date: 'Choose a valid interest start date.',
      raise_fully_funded: 'This raise is fully funded.',
      below_minimum_slice: 'Your amount is below the minimum slice for this raise.',
      exceeds_remaining: 'Your amount exceeds the remaining raise capacity.',
    },
  },
  dashboard: {
    title: 'Lender dashboard',
    intro: 'Review your positions, scheduled payouts, withdrawals, and tax exports.',
    balanceTitle: 'Active principal balance',
    viewRaises: 'Browse open raises',
    positionsTitle: 'Positions',
    openRaise: 'Open raise calculator',
    nextPayoutTitle: 'Next payout',
    withdrawalsTitle: 'Withdrawal requests',
    earliestRelease: 'Earliest release {{date}}',
    taxTitle: 'Year-end tax statements',
    interestLabel: 'interest',
    status: {
      pending_payment: 'Pending payment',
      reserved: 'Reserved',
      awaiting_proof_review: 'Awaiting proof review',
      active: 'Active',
      failed: 'Failed',
      cancelled: 'Cancelled',
      refunded: 'Refunded',
      disputed: 'Disputed',
      matured: 'Matured',
    },
  },
  raise: {
    terms: '{{rate}}% APR · {{term}} months · goal {{goal}}',
    fundTitle: 'Fund a slice',
    fundNotice: 'Your slice stays reserved until payment is confirmed. Proof-of-payment slices require two administrator confirmations.',
    paymentMethod: 'Payment method',
    methods: { card: 'Card (Stripe)', ach: 'ACH (Stripe)', proof: 'Proof of payment' },
    reserveSlice: 'Reserve slice',
    fundReserved: 'Slice reserved. Commitment {{id}}.',
  },
  admin: {
    title: 'Lender oversight',
    intro: 'Maker-checker queues for invites, raises, funding confirmations, payouts, and withdrawals.',
    proposeInvite: 'Propose invitation',
    proposeInviteBtn: 'Submit for send approval',
    inviteEmailPlaceholder: 'Invited email',
    approveSend: 'Approve send (second admin)',
    firstApproval: 'First approval',
    secondApproval: 'Second approval',
    actionOk: 'Action completed.',
    commitment: 'Commitment {{id}}',
    payoutRelease: 'Payout release {{id}}',
    withdrawal: 'Withdrawal {{id}}',
    queues: {
      invite: 'Invite send approvals',
      raiseOpen: 'Raise open approvals',
      proof: 'Proof funding confirmations',
      payout: 'Payout releases',
      withdrawal: 'Withdrawals',
      empty: 'Nothing in this queue.',
    },
  },
  invite: {
    eyebrow: 'Private invitation',
    title: 'OxSteed Lender',
    inviteStepIntro: 'Enter the email address the administrator invited and the one-time code from the invitation email.',
    verifyStepIntro: 'We sent a separate verification code to {{email}}.',
    emailPlaceholder: 'Invited email',
    codePlaceholder: 'Invitation code',
    verificationPlaceholder: 'Email verification code',
    firstName: 'First name',
    lastName: 'Last name',
    passwordPlaceholder: 'Create your customer password',
    ageConfirm: 'I confirm I am at least 18 years old.',
    termsConfirm: 'I agree to the Terms of Service and Privacy Policy.',
    lenderAgreementConfirm: 'I agree to the Lender participation agreement.',
    continue: 'Continue',
    checking: 'Checking…',
    creating: 'Creating account…',
    createAccount: 'Create customer account',
    doneIntro: 'Your customer account is ready. Link a bank account and complete activation on the Lender dashboard when you sign in.',
    signIn: 'Sign in',
    signInToFinish: 'Sign in with the invited email, then return here to finish',
    noInvite: 'Do not have an invitation?',
    createCustomer: 'Create a customer account',
    errors: { verify: 'The invitation could not be verified.' },
  },
  email: lenderEmailEn,
};

const uiGapByLang = { es: lenderUiGapEs, fr: lenderUiGapFr, ht: lenderUiGapHt, ar: lenderUiGapAr };
const emailByLang = { es: lenderEmailEs, fr: lenderEmailFr, ht: lenderEmailHt, ar: lenderEmailAr };

function buildLenderForLang(lang) {
  let tree = structuredClone(lenderPack);
  tree = deepMerge(tree, overrides[lang]?.lender || {});
  if (uiGapByLang[lang]) tree = deepMerge(tree, uiGapByLang[lang]);
  if (emailByLang[lang]) tree = deepMerge(tree, { email: emailByLang[lang] });
  return tree;
}

for (const lang of langs) {
  const file = path.join(root.pathname, `${lang}.json`);
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  const localeOverride = overrides[lang] || {};
  const navLabels = {
    es: 'Prestamista',
    fr: 'Prêteur',
    ht: 'Prête',
    ar: 'مُقرِض',
  };
  const adminNavLabels = {
    es: 'Supervisión de prestamistas',
    fr: 'Supervision des prêteurs',
    ht: 'Siveyans prête',
    ar: 'إشراف المُقرِضين',
  };
  catalog.nav = {
    ...(catalog.nav || {}),
    lender: localeOverride.nav?.lender || navLabels[lang] || 'Lender',
  };
  catalog.adminNav = {
    ...(catalog.adminNav || {}),
    lenderOversight: localeOverride.adminNav?.lenderOversight || adminNavLabels[lang] || 'Lender oversight',
  };
  catalog.lender = buildLenderForLang(lang);
  fs.writeFileSync(file, `${JSON.stringify(catalog, null, 2)}\n`);
}
console.log(`Deep-merged lender locales into ${langs.length} catalogs`);

function deepMerge(target, source) {
  if (!source || typeof source !== 'object') return target;
  for (const [key, value] of Object.entries(source)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      target[key] = deepMerge({ ...(target[key] || {}) }, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}