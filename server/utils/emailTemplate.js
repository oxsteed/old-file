'use strict';

const escapeHtml = require('./escapeHtml');
const { absoluteUrl } = require('./publicSiteUrl');

const SUPPORTED_LANGUAGES = new Set(['en', 'es', 'fr', 'ht', 'ar', 'zh', 'ko', 'sw', 'pt', 'hi', 'vi', 'ru', 'ja', 'de', 'id', 'ur', 'bn', 'it', 'tr', 'th']);

// Dec 2 audit batch (B4, D-1108): the footer chrome (Support / Privacy /
// Unsubscribe) was hardcoded English. These five are the shipped locales;
// every other supported language falls back to English.
const FOOTER_COPY = {
  en: { support: 'Support', privacy: 'Privacy', unsubscribe: 'Unsubscribe' },
  es: { support: 'Ayuda', privacy: 'Privacidad', unsubscribe: 'Cancelar suscripción' },
  fr: { support: 'Assistance', privacy: 'Confidentialité', unsubscribe: 'Se désabonner' },
  ht: { support: 'Sipò', privacy: 'Konfidansyalite', unsubscribe: 'Dezabòne' },
  ar: { support: 'الدعم', privacy: 'الخصوصية', unsubscribe: 'إلغاء الاشتراك' },
};

function footerCopy(language) {
  return FOOTER_COPY[language] || FOOTER_COPY.en;
}

function normalizeEmailLanguage(language) {
  const normalized = String(language || 'en')
    .split(',')[0]
    .trim()
    .split(/[-_]/)[0]
    .toLowerCase();
  return SUPPORTED_LANGUAGES.has(normalized) ? normalized : 'en';
}

function textSafe(value) {
  return value === null || value === undefined ? '' : String(value);
}

function htmlParagraph(value) {
  const text = textSafe(value).trim();
  if (!text) return '';
  // Dec 2 audit batch (B4, D-1108): no inline color here. The paragraph
  // inherits .email-text from the card body, which the dark-mode media
  // query already flips; the old inline #334155 overrode that flip and
  // stayed light-on-dark.
  return `<p class="email-paragraph" style="margin:0 0 16px;font-size:16px;line-height:1.65;">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`;
}

function textFromHtml(value) {
  return textSafe(value)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function renderCodeBlock({ label, code, note, tone = 'orange' }) {
  const accent = tone === 'blue' ? '#1d4ed8' : '#c2410c';
  const background = tone === 'blue' ? '#eff6ff' : '#fff7ed';
  const border = tone === 'blue' ? '#bfdbfe' : '#fed7aa';
  const safeCode = escapeHtml(textSafe(code));
  const safeLabel = escapeHtml(textSafe(label));
  const safeNote = escapeHtml(textSafe(note));
  // Dec 2 audit batch (B4, D-1108): tone classes so the dark-mode media
  // query can invert the light inline colors below (clients without
  // <style> support keep the light values as fallback).
  const toneClass = tone === 'blue' ? 'email-code-blue' : 'email-code-orange';
  return {
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="email-code ${toneClass}" style="margin:20px 0;border:1px solid ${border};border-radius:12px;background:${background};"><tr><td style="padding:16px;text-align:center;"><p class="email-code-label" style="margin:0 0 8px;color:${accent};font-size:12px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;">${safeLabel}</p><p class="email-code-value" style="margin:0;color:${accent};font-size:30px;font-weight:800;letter-spacing:5px;line-height:1.2;word-break:break-word;">${safeCode}</p>${safeNote ? `<p class="email-code-note" style="margin:10px 0 0;color:#475569;font-size:13px;line-height:1.5;">${safeNote}</p>` : ''}</td></tr></table>`,
    text: `${textSafe(label)}: ${textSafe(code)}${note ? `\n${textSafe(note)}` : ''}`,
  };
}

function renderCallout({ title, body, tone = 'neutral' }) {
  const colors = {
    neutral: { background: '#f8fafc', border: '#cbd5e1', title: '#334155' },
    warning: { background: '#fff7ed', border: '#fed7aa', title: '#9a3412' },
    success: { background: '#ecfdf5', border: '#a7f3d0', title: '#047857' },
    danger: { background: '#fef2f2', border: '#fecaca', title: '#b91c1c' },
  };
  const palette = colors[tone] || colors.neutral;
  // Dec 2 audit batch (B4, D-1108): tone classes so the dark-mode media
  // query can invert the light inline colors below.
  const toneClass = `email-callout-${colors[tone] ? tone : 'neutral'}`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="email-callout ${toneClass}" style="margin:20px 0;border:1px solid ${palette.border};border-radius:12px;background:${palette.background};"><tr><td style="padding:16px;"><p class="email-callout-title" style="margin:0 0 6px;color:${palette.title};font-size:14px;font-weight:700;">${escapeHtml(textSafe(title))}</p><p class="email-callout-body" style="margin:0;color:#475569;font-size:14px;line-height:1.55;">${escapeHtml(textSafe(body)).replace(/\n/g, '<br>')}</p></td></tr></table>`;
}

function renderDetails(details = []) {
  const rows = details
    .filter((detail) => detail && detail.label && detail.value !== undefined && detail.value !== null)
    .map((detail) => `<tr><td class="email-detail-label" style="padding:8px 0;color:#64748b;font-size:14px;vertical-align:top;">${escapeHtml(textSafe(detail.label))}</td><td class="email-detail-value" style="padding:8px 0;color:#0f172a;font-size:14px;text-align:right;vertical-align:top;word-break:break-word;">${escapeHtml(textSafe(detail.value))}</td></tr>`)
    .join('');
  // Dec 2 audit batch (B4, D-1108): .email-details + label/value classes
  // so the dark-mode media query can invert the light inline colors.
  return rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="email-details" style="margin:20px 0;border-top:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;">${rows}</table>` : '';
}

function renderOxSteedEmail(options = {}) {
  const language = normalizeEmailLanguage(options.language);
  const direction = language === 'ar' || language === 'ur' ? 'rtl' : 'ltr';
  const title = textSafe(options.title || 'A message from OxSteed');
  const preheader = textSafe(options.preheader || title);
  const eyebrow = textSafe(options.eyebrow || 'OXSTEED');
  const intro = textSafe(options.intro);
  const bodyHtml = textSafe(options.bodyHtml);
  const bodyText = textSafe(options.bodyText || textFromHtml(bodyHtml));
  const cta = options.cta && options.cta.url && options.cta.label ? options.cta : null;
  const ctaUrl = cta ? absoluteUrl(cta.url) : '';
  const noticeHtml = options.notice ? renderCallout(options.notice) : '';
  const detailsHtml = renderDetails(options.details);
  const codeBlocks = Array.isArray(options.codeBlocks) ? options.codeBlocks : [];
  const codeHtml = codeBlocks.map((block) => renderCodeBlock(block).html).join('');
  const codeText = codeBlocks.map((block) => renderCodeBlock(block).text).join('\n\n');
  const footerText = textSafe(options.footerText || 'You are receiving this message because you have an OxSteed account or requested an OxSteed service.');
  const supportUrl = absoluteUrl('/support');
  const privacyUrl = absoluteUrl('/privacy');
  const footerLabels = footerCopy(language);
  // Dec 2 audit batch (B4, D-1108): unsubscribe slot. A sender that has a
  // per-recipient unsubscribe URL passes it here and the layout renders a
  // localized Unsubscribe link in the footer (plus a text line). Senders
  // with richer footers keep using footerLinks; both render.
  const unsubscribeUrl = options.unsubscribeUrl ? absoluteUrl(options.unsubscribeUrl) : '';
  const unsubscribeLink = unsubscribeUrl
    ? { label: footerLabels.unsubscribe, url: unsubscribeUrl }
    : null;
  // Dec 2 audit batch (A12): footerText is escaped, so it can never carry
  // a link. footerLinks renders real links in the footer (each through
  // absoluteUrl); the text version appends them as plain lines.
  // D-1290 (D-1105): US CAN-SPAM requires a valid physical postal
  // address in the mail footer. The value is OxSteed's registered
  // business postal address, set via OXSTEED_BUSINESS_POSTAL_ADDRESS
  // (Coolify env, Emile's domain); see docs/email-template-system.md.
  // The footer renders the address only when the env is set; until the
  // value exists, no address is invented or rendered.
  const businessPostalAddress = textSafe(process.env.OXSTEED_BUSINESS_POSTAL_ADDRESS).trim();
  const postalAddressHtml = businessPostalAddress
    ? `<p class="email-muted" style="margin:0 0 8px;color:#64748b;font-size:12px;line-height:1.55;">${escapeHtml(businessPostalAddress).replace(/\n/g, '<br>')}</p>`
    : '';
  const footerLinks = Array.isArray(options.footerLinks)
    ? options.footerLinks.filter((link) => link && link.url && link.label)
    : [];
  const footerLinksHtml = footerLinks.length || unsubscribeLink
    ? `<p class="email-muted" style="margin:0 0 8px;color:#64748b;font-size:12px;line-height:1.55;">${[...footerLinks, ...(unsubscribeLink ? [unsubscribeLink] : [])].map((link) => `<a href="${escapeHtml(absoluteUrl(link.url))}" style="color:#c2410c;text-decoration:none;">${escapeHtml(textSafe(link.label))}</a>`).join(' &nbsp;·&nbsp; ')}</p>`
    : '';
  const footerLinksText = [...footerLinks, ...(unsubscribeLink ? [unsubscribeLink] : [])].map((link) => `${textSafe(link.label)}: ${absoluteUrl(link.url)}`).join('\n');
  // Dec 2 audit batch (C8): the logo falls back to the hosted brand icon
  // on the app domain (/icons/icon-512.png — the canonical share/SEO image,
  // same mark as icons/icon.svg) when EMAIL_LOGO_URL is unset, so branded
  // mail never degrades to the "Ox" text badge. Set EMAIL_LOGO_URL to
  // override with a different hosted absolute URL (Coolify env, Emile's
  // domain); see docs/email-template-system.md.
  // D-2393: the real logo always. There is no text-badge fallback; an
  // unset or blank EMAIL_LOGO_URL resolves to the hosted brand icon.
  const logoUrl = String(process.env.EMAIL_LOGO_URL || '').trim()
    || absoluteUrl('/icons/icon-512.png');
  const logoHtml = `<img src="${escapeHtml(logoUrl)}" alt="OxSteed" width="40" height="40" style="display:block;border:0;border-radius:10px;">`;
  const bodyContent = [
    intro ? htmlParagraph(intro) : '',
    bodyHtml,
    detailsHtml,
    codeHtml,
    noticeHtml,
    cta ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0 8px;"><tr><td style="border-radius:10px;background:#f97316;"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;padding:14px 24px;border-radius:10px;color:#ffffff;font-size:16px;font-weight:700;line-height:1.2;text-decoration:none;">${escapeHtml(textSafe(cta.label))}</a></td></tr></table><p style="margin:10px 0 0;color:#64748b;font-size:12px;line-height:1.5;word-break:break-all;">If the button does not work, copy and paste this link:<br><a href="${escapeHtml(ctaUrl)}" style="color:#c2410c;">${escapeHtml(ctaUrl)}</a></p>` : '',
  ].filter(Boolean).join('');
  const textContent = [
    intro,
    bodyText,
    options.details?.length ? options.details.filter((d) => d && d.label).map((d) => `${d.label}: ${d.value}`).join('\n') : '',
    codeText,
    options.notice ? `${options.notice.title}\n${options.notice.body}` : '',
    cta ? `${cta.label}: ${ctaUrl}` : '',
  ].filter(Boolean).join('\n\n');

  // Dec 2 audit batch (B4, D-1108): padded preheader. The hidden div used
  // to hold only the preheader text, so clients that show more preview
  // than the preheader covers leaked body text into the snippet. The
  // padding entities fill the preview without showing in the message.
  const preheaderPadding = '&nbsp;&zwnj;'.repeat(40);
  // D-2720: marker so the transport boundary can prove a message is
  // already branded and never double-wrap it (stored outbox payloads
  // rendered before this marker existed are detected by the shell
  // class in isBrandedEmailHtml).
  const html = `<!doctype html><!-- oxsteed-branded-email:v1 --><html lang="${language}" dir="${direction}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><style>u + #body a{color:inherit;}@media (prefers-color-scheme:dark){.email-shell{background:#0f172a!important}.email-card{background:#111827!important}.email-title,.email-text{color:#f8fafc!important}.email-muted{color:#cbd5e1!important}.email-footer{border-color:#334155!important}.email-wordmark{color:#f8fafc!important}.email-detail-label{color:#cbd5e1!important}.email-detail-value{color:#f8fafc!important}.email-details{border-color:#334155!important}.email-code-orange{background:#451a03!important;border-color:#7c2d12!important}.email-code-orange .email-code-label,.email-code-orange .email-code-value{color:#fdba74!important}.email-code-blue{background:#172554!important;border-color:#1e40af!important}.email-code-blue .email-code-label,.email-code-blue .email-code-value{color:#93c5fd!important}.email-code-note{color:#cbd5e1!important}.email-callout-neutral{background:#1e293b!important;border-color:#334155!important}.email-callout-warning{background:#451a03!important;border-color:#7c2d12!important}.email-callout-success{background:#022c22!important;border-color:#065f46!important}.email-callout-danger{background:#450a0a!important;border-color:#7f1d1d!important}.email-callout-title{color:#f8fafc!important}.email-callout-body{color:#cbd5e1!important}}</style></head><body id="body" style="margin:0;padding:0;background:#f4f1ec;color:#0f172a;font-family:Arial,Helvetica,sans-serif;"><div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}${preheaderPadding}</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="email-shell" style="background:#f4f1ec;"><tr><td align="center" style="padding:28px 14px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;"><tr><td style="padding:0 8px 14px;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="vertical-align:middle;">${logoHtml}</td><td class="email-wordmark" style="padding-inline-start:10px;vertical-align:middle;color:#0f172a;font-size:20px;font-weight:800;">OxSteed</td></tr></table></td></tr><tr><td class="email-card" style="background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 4px 16px rgba(15,23,42,.06);"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:32px 30px 10px;"><p style="margin:0 0 10px;color:#c2410c;font-size:12px;font-weight:800;letter-spacing:1.6px;">${escapeHtml(eyebrow)}</p><h1 class="email-title" style="margin:0;color:#0f172a;font-size:28px;line-height:1.2;font-weight:800;">${escapeHtml(title)}</h1></td></tr><tr><td class="email-text" style="padding:10px 30px 30px;color:#334155;">${bodyContent}</td></tr><tr><td class="email-footer" style="padding:20px 30px;border-top:1px solid #e2e8f0;"><p class="email-muted" style="margin:0 0 8px;color:#64748b;font-size:12px;line-height:1.55;">${escapeHtml(footerText)}</p>${postalAddressHtml}${footerLinksHtml}<p class="email-muted" style="margin:0;color:#64748b;font-size:12px;line-height:1.55;"><a href="${escapeHtml(supportUrl)}" style="color:#c2410c;text-decoration:none;">${escapeHtml(footerLabels.support)}</a> &nbsp;·&nbsp; <a href="${escapeHtml(privacyUrl)}" style="color:#c2410c;text-decoration:none;">${escapeHtml(footerLabels.privacy)}</a></p></td></tr></table></td></tr><tr><td class="email-muted" style="padding:14px 8px 0;color:#64748b;font-size:11px;text-align:center;">© ${new Date().getFullYear()} OxSteed</td></tr></table></td></tr></table></body></html>`;

  return { html, text: `${title}\n\n${textContent}\n\n${footerText}${businessPostalAddress ? `\n${businessPostalAddress}` : ''}${footerLinksText ? `\n${footerLinksText}` : ''}\n${footerLabels.support}: ${supportUrl}\n${footerLabels.privacy}: ${privacyUrl}`.trim(), language, direction };
}

// D-2720 (email one-off unification): branding is enforced at the
// platform transport boundary, not by caller convention. Every message
// leaving through utils/email sendEmail/sendEmailBatch passes through
// ensureBrandedEmail, so a sender that builds a raw fragment, a full
// HTML document, or text only still ships the branded layout with a
// plain-text part. Subject, provided text, idempotency, headers and
// attachments are the caller's and are preserved by the transport;
// only the HTML body is unified here.
const BRANDED_EMAIL_MARKER = '<!-- oxsteed-branded-email:v1 -->';

function isBrandedEmailHtml(html) {
  const value = textSafe(html);
  if (value.includes(BRANDED_EMAIL_MARKER)) return true;
  // Mail rendered before the marker existed (stored outbox payloads).
  return value.includes('class="email-shell"') && value.includes('email-wordmark');
}

// Reduce a caller-built document or fragment to body content that can
// live inside the branded card: drop the document shell, head, styles
// and active content; keep inline styles and links. Event handlers and
// javascript: URLs never survive, even if a caller interpolated user
// content without escaping.
function extractEmailBodyHtml(html) {
  let body = textSafe(html);
  const bodyMatch = body.match(/<body\b[^>]*>([\s\S]*?)<\/body\s*>/i);
  if (bodyMatch) body = bodyMatch[1];
  body = body
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, '')
    .replace(/<\/?(?:html|body)\b[^>]*>/gi, '')
    .replace(/<(script|style|iframe|object|embed|title)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<(?:link|meta|base)\b[^>]*>/gi, '')
    .replace(/<\/?form\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(?:href|src)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*')/gi, '');
  return body.trim();
}

function emailTitleFromSubject(subject) {
  const title = textSafe(subject).replace(/\s+/g, ' ').trim().slice(0, 140);
  return title || 'A message from OxSteed';
}

// Drop a leading heading that only repeats the subject; the branded
// layout already renders the subject as the title.
function dropDuplicateLeadingHeading(bodyHtml, title) {
  const match = bodyHtml.match(/^\s*<h[12]\b[^>]*>([\s\S]*?)<\/h[12]\s*>/i);
  if (!match) return bodyHtml;
  const headingText = textFromHtml(match[1]).replace(/\s+/g, ' ').trim().toLowerCase();
  const titleText = title.toLowerCase();
  if (headingText && (titleText.includes(headingText) || headingText.includes(titleText))) {
    return bodyHtml.slice(match[0].length).trim();
  }
  return bodyHtml;
}

function ensureBrandedEmail({ subject, html, text, language, unsubscribeUrl, footerText } = {}) {
  const providedText = textSafe(text);
  const providedHtml = textSafe(html);
  if (providedHtml && isBrandedEmailHtml(providedHtml)) {
    return {
      html: providedHtml,
      text: providedText || textFromHtml(providedHtml),
      wrapped: false,
    };
  }
  const title = emailTitleFromSubject(subject);
  let bodyHtml = providedHtml ? extractEmailBodyHtml(providedHtml) : '';
  bodyHtml = dropDuplicateLeadingHeading(bodyHtml, title);
  if (!bodyHtml && providedText) {
    bodyHtml = providedText
      .split(/\n{2,}/)
      .map((paragraph) => htmlParagraph(paragraph))
      .filter(Boolean)
      .join('');
  }
  const rendered = renderOxSteedEmail({
    language,
    title,
    preheader: title,
    bodyHtml,
    bodyText: providedText || undefined,
    unsubscribeUrl,
    footerText,
  });
  return {
    html: rendered.html,
    // D-2721: provided plain text is preserved byte for byte; the
    // rendered text (title, footer, links) only fills a missing part.
    text: providedText || rendered.text,
    wrapped: true,
  };
}

module.exports = {
  normalizeEmailLanguage,
  renderOxSteedEmail,
  renderCodeBlock,
  renderCallout,
  renderDetails,
  ensureBrandedEmail,
  isBrandedEmailHtml,
  extractEmailBodyHtml,
  BRANDED_EMAIL_MARKER,
};
