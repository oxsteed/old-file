'use strict';

/**
 * Dec 2 audit batch B4 (D-1108): the shared branded layout is finished
 * (dark-mode classes, localized footer, unsubscribe slot, padded
 * preheader). The per-sender unification itself is later work by the
 * approved decision (fix broken senders now, unify later); this file
 * pins the layout contract only.
 */
const { renderOxSteedEmail, renderCodeBlock, renderCallout, renderDetails } = require('../utils/emailTemplate');

describe('shared email layout (Dec 2 B4)', () => {
  test('dark-mode classes cover paragraphs, details, code blocks and callouts', () => {
    const { html } = renderOxSteedEmail({
      title: 'T',
      intro: 'Intro line',
      details: [{ label: 'Amount', value: '$10' }],
      codeBlocks: [{ label: 'Code', code: '123456', tone: 'orange' }],
      notice: { title: 'Heads up', body: 'Read this', tone: 'warning' },
    });
    // Every hard-coded light color that used to stay light in dark mode
    // now carries a class the media query inverts.
    expect(html).toContain('class="email-paragraph"');
    expect(html).toContain('class="email-detail-label"');
    expect(html).toContain('class="email-detail-value"');
    expect(html).toContain('class="email-details"');
    expect(html).toContain('email-code-orange');
    expect(html).toContain('class="email-code-label"');
    expect(html).toContain('class="email-code-value"');
    expect(html).toContain('email-callout-warning');
    expect(html).toContain('class="email-callout-title"');
    expect(html).toContain('class="email-callout-body"');
    expect(html).toContain('.email-detail-value{color:#f8fafc!important}');
    expect(html).toContain('.email-code-orange{background:#451a03!important');
    expect(html).toContain('.email-callout-warning{background:#451a03!important');
    // The paragraph inherits the card-body color (which flips dark);
    // it must not carry its own inline light color anymore.
    expect(html).not.toContain('class="email-paragraph" style="margin:0 0 16px;color:#334155');
  });

  test('code block and callout helpers expose the tone classes standalone', () => {
    expect(renderCodeBlock({ label: 'Code', code: '1', tone: 'blue' }).html).toContain('email-code-blue');
    expect(renderCallout({ title: 'T', body: 'B', tone: 'danger' })).toContain('email-callout-danger');
    expect(renderDetails([{ label: 'L', value: 'V' }])).toContain('class="email-details"');
  });

  test('footer Support/Privacy links are localized, with English fallback', () => {
    const es = renderOxSteedEmail({ title: 'T', language: 'es' });
    expect(es.html).toContain('>Ayuda<');
    expect(es.html).toContain('>Privacidad<');
    expect(es.text).toContain('Ayuda: ');
    expect(es.text).toContain('Privacidad: ');
    const fr = renderOxSteedEmail({ title: 'T', language: 'fr' });
    expect(fr.html).toContain('>Assistance<');
    expect(fr.html).toContain('>Confidentialité<');
    const ar = renderOxSteedEmail({ title: 'T', language: 'ar' });
    expect(ar.html).toContain('>الدعم<');
    // A supported-but-untranslated language (zh) falls back to English.
    const zh = renderOxSteedEmail({ title: 'T', language: 'zh' });
    expect(zh.html).toContain('>Support<');
    expect(zh.html).toContain('>Privacy<');
  });

  test('unsubscribeUrl renders a localized unsubscribe link in both parts', () => {
    const { html, text } = renderOxSteedEmail({
      title: 'T',
      language: 'fr',
      unsubscribeUrl: '/api/notifications/email/unsubscribe-one-click?token=abc',
    });
    expect(html).toContain('Se désabonner');
    expect(html).toContain('unsubscribe-one-click?token=abc');
    expect(text).toContain('Se désabonner: ');
    // No unsubscribe slot when no URL is passed.
    const plain = renderOxSteedEmail({ title: 'T', language: 'fr' });
    expect(plain.html).not.toContain('Se désabonner');
    expect(plain.text).not.toContain('Se désabonner');
  });

  test('preheader is padded so the preview cannot leak body text', () => {
    const { html } = renderOxSteedEmail({ title: 'T', preheader: 'Short preview', intro: 'Secret body line' });
    const hidden = html.match(/<div style="display:none[^>]*>(.*?)<\/div>/s);
    expect(hidden).not.toBeNull();
    expect(hidden[1]).toContain('Short preview');
    // Padding entities follow the preheader inside the hidden div.
    expect((hidden[1].match(/&nbsp;&zwnj;/g) || []).length).toBeGreaterThanOrEqual(40);
    // The padding never reaches the plain-text part.
    const { text } = renderOxSteedEmail({ title: 'T', preheader: 'Short preview', intro: 'Body' });
    expect(text).not.toContain('&nbsp;');
    expect(text).not.toContain('&zwnj;');
  });
});

// Dec 2 audit batch (C8): EMAIL_LOGO_URL is documented in
// docs/email-template-system.md and server/.env.example. The layout falls
// back to the hosted brand icon on the app domain when the var is unset,
// so branded mail never degrades to the "Ox" text badge.
describe('email logo fallback (Dec 2 C8)', () => {
  const prev = process.env.EMAIL_LOGO_URL;

  afterEach(() => {
    if (prev === undefined) delete process.env.EMAIL_LOGO_URL;
    else process.env.EMAIL_LOGO_URL = prev;
  });

  test('unset EMAIL_LOGO_URL uses the hosted brand icon on the app domain', () => {
    delete process.env.EMAIL_LOGO_URL;
    const { html } = renderOxSteedEmail({ title: 'T', intro: 'Hi' });
    expect(html).toContain('<img src="https://oxsteed.com/icons/icon-512.png" alt="OxSteed"');
    expect(html).not.toContain('>Ox</span>');
  });

  test('EMAIL_LOGO_URL overrides the default logo', () => {
    process.env.EMAIL_LOGO_URL = 'https://cdn.example.invalid/brand.png';
    const { html } = renderOxSteedEmail({ title: 'T', intro: 'Hi' });
    expect(html).toContain('<img src="https://cdn.example.invalid/brand.png" alt="OxSteed"');
    expect(html).not.toContain('icon-512.png');
  });
});

// D-1290 (D-1105): the mail footer carries OxSteed's registered business
// postal address (US CAN-SPAM) from OXSTEED_BUSINESS_POSTAL_ADDRESS.
// The address value itself is not in config yet (Emile's domain, Coolify
// env); until it exists the footer renders no address rather than an
// invented one.
describe('email footer postal address (D-1105)', () => {
  const prev = process.env.OXSTEED_BUSINESS_POSTAL_ADDRESS;

  afterEach(() => {
    if (prev === undefined) delete process.env.OXSTEED_BUSINESS_POSTAL_ADDRESS;
    else process.env.OXSTEED_BUSINESS_POSTAL_ADDRESS = prev;
  });

  test('unset address renders no postal line in html or text', () => {
    delete process.env.OXSTEED_BUSINESS_POSTAL_ADDRESS;
    const { html, text } = renderOxSteedEmail({ title: 'T', intro: 'Hi' });
    expect(html).not.toContain('Springfield');
    expect(text).not.toContain('Springfield');
  });

  test('set address renders escaped in the footer html and plain in the text', () => {
    process.env.OXSTEED_BUSINESS_POSTAL_ADDRESS = 'OxSteed LLC\n123 Main St\nSpringfield, OH 45502';
    const { html, text } = renderOxSteedEmail({ title: 'T', intro: 'Hi' });
    expect(html).toContain('OxSteed LLC<br>123 Main St<br>Springfield, OH 45502');
    expect(text).toContain('OxSteed LLC\n123 Main St\nSpringfield, OH 45502');
  });

  test('address html is escaped', () => {
    process.env.OXSTEED_BUSINESS_POSTAL_ADDRESS = '<script>alert(1)</script>';
    const { html } = renderOxSteedEmail({ title: 'T', intro: 'Hi' });
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });
});
