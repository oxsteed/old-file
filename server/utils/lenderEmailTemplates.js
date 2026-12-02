'use strict';

const { renderOxSteedEmail } = require('./emailTemplate');
const { absoluteUrl } = require('./publicSiteUrl');

const LIFECYCLE = {
  lender_invite_sent: {
    title: 'Your OxSteed Lender invitation',
    eyebrow: 'LENDER',
    intro: 'An administrator approved and sent your invite-only Lender workspace invitation.',
  },
  lender_funds_confirmed: {
    title: 'Your lender funding is confirmed',
    eyebrow: 'LENDER',
    intro: 'Interest accrues from today. Review your payout schedule on the Lender dashboard.',
  },
  lender_payout_released: {
    title: 'A lender payout was released',
    eyebrow: 'LENDER',
    intro: 'A scheduled payout was released to your linked bank destination after administrator approval.',
  },
  lender_funding_failed: {
    title: 'Lender funding could not be completed',
    eyebrow: 'LENDER',
    intro: 'A card or ACH attempt for your lender slice did not complete. Your reservation may have been released.',
    tone: 'warning',
  },
  lender_funding_disputed: {
    title: 'Lender funding dispute opened',
    eyebrow: 'LENDER',
    intro: 'A payment dispute was opened on your lender funding. OxSteed administrators are reviewing the commitment.',
    tone: 'danger',
  },
  lender_funding_refunded: {
    title: 'Lender funding was refunded',
    eyebrow: 'LENDER',
    intro: 'A refund was applied to your lender funding. Scheduled payouts for this slice were cancelled.',
    tone: 'warning',
  },
  lender_withdrawal_requested: {
    title: 'Withdrawal notice started',
    eyebrow: 'LENDER',
    intro: 'Your withdrawal request is in the 30-day notice period before administrators can approve release.',
  },
  lender_withdrawal_released: {
    title: 'Withdrawal released',
    eyebrow: 'LENDER',
    intro: 'Your withdrawal was approved by two administrators and marked released.',
  },
  lender_raise_opened: {
    title: 'A lender raise is now open',
    eyebrow: 'LENDER',
    intro: 'A raise you are eligible to view is now open for funding.',
  },
};

function renderLenderLifecycleEmail(type, { language = 'en', details = [], bodyExtra = '', ctaPath = '/lender/dashboard', ctaLabel = 'Open Lender dashboard' } = {}) {
  const meta = LIFECYCLE[type] || { title: 'Lender update', eyebrow: 'LENDER', intro: 'Something changed on your Lender account.' };
  return renderOxSteedEmail({
    language,
    title: meta.title,
    eyebrow: meta.eyebrow,
    preheader: meta.intro,
    intro: meta.intro,
    bodyHtml: bodyExtra,
    details,
    callout: meta.tone ? { title: meta.title, body: meta.intro, tone: meta.tone } : null,
    cta: { label: ctaLabel, url: absoluteUrl(ctaPath) },
  });
}

function renderLenderInviteEmail({ inviteCode, inviteUrl, expiresAt, language = 'en' }) {
  return renderOxSteedEmail({
    language,
    title: 'Your private OxSteed Lender invitation',
    eyebrow: 'PRIVATE INVITATION',
    preheader: 'Use your one-time code to open the invite-only Lender workspace.',
    intro: 'You have been invited to OxSteed\'s invite-only Lender sector.',
    codeBlocks: [{
      label: 'ONE-TIME CODE',
      code: inviteCode,
      note: `Expires ${new Date(expiresAt).toUTCString()}`,
      tone: 'orange',
    }],
    bodyHtml: `<p>Enter this code on the invitation page after you open the link below.</p>`,
    cta: { label: 'Open your invitation', url: inviteUrl },
  });
}

module.exports = { renderLenderLifecycleEmail, renderLenderInviteEmail, LIFECYCLE };