'use strict';

const { renderOxSteedEmail } = require('./emailTemplate');
const { absoluteUrl } = require('./publicSiteUrl');
const { normalizeEmailLanguage } = require('./emailTemplate');
const {
  getLifecycleCopy,
  getInviteEmailCopy,
  getCtaDashboard,
} = require('./lenderEmailI18n');

const LIFECYCLE_TYPES = [
  'lender_invite_sent',
  'lender_funds_confirmed',
  'lender_payout_released',
  'lender_funding_failed',
  'lender_funding_disputed',
  'lender_funding_refunded',
  'lender_withdrawal_requested',
  'lender_withdrawal_released',
  'lender_raise_opened',
];

/** @deprecated use getLifecycleCopy; kept for tests/catalog parity */
const LIFECYCLE = Object.fromEntries(
  LIFECYCLE_TYPES.map((type) => [type, getLifecycleCopy(type, 'en')]),
);

function renderLenderLifecycleEmail(type, {
  language = 'en',
  details = [],
  bodyExtra = '',
  ctaPath = '/lender/dashboard',
  ctaLabel,
} = {}) {
  const lang = normalizeEmailLanguage(language);
  const meta = getLifecycleCopy(type, lang);
  const label = ctaLabel || getCtaDashboard(lang);
  return renderOxSteedEmail({
    language: lang,
    title: meta.title,
    eyebrow: meta.eyebrow,
    preheader: meta.intro,
    intro: meta.intro,
    bodyHtml: bodyExtra,
    details,
    callout: meta.tone ? { title: meta.title, body: meta.intro, tone: meta.tone } : null,
    cta: { label, url: absoluteUrl(ctaPath) },
  });
}

function renderLenderInviteEmail({ inviteCode, inviteUrl, expiresAt, language = 'en' }) {
  const lang = normalizeEmailLanguage(language);
  const copy = getInviteEmailCopy(lang);
  const expiresNote = (copy.expiresNote || 'Expires {{expiresAt}}').replace(
    '{{expiresAt}}',
    new Date(expiresAt).toUTCString(),
  );
  return renderOxSteedEmail({
    language: lang,
    title: copy.title,
    eyebrow: copy.eyebrow,
    preheader: copy.preheader,
    intro: copy.intro,
    codeBlocks: [{
      label: copy.codeLabel,
      code: inviteCode,
      note: expiresNote,
      tone: 'orange',
    }],
    bodyHtml: copy.bodyHtml,
    cta: { label: copy.ctaLabel, url: inviteUrl },
  });
}

module.exports = {
  renderLenderLifecycleEmail,
  renderLenderInviteEmail,
  LIFECYCLE,
  LIFECYCLE_TYPES,
};