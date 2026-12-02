'use strict';

const { renderLenderLifecycleEmail, renderLenderInviteEmail, LIFECYCLE } = require('../utils/lenderEmailTemplates');

describe('lender email templates', () => {
  test('lifecycle types have titles', () => {
    for (const key of Object.keys(LIFECYCLE)) {
      expect(LIFECYCLE[key].title).toBeTruthy();
    }
  });

  test('rendered HTML supports light and dark color scheme', () => {
    const rendered = renderLenderLifecycleEmail('lender_funds_confirmed', { language: 'en' });
    expect(rendered.html).toMatch(/name="color-scheme"\s+content="light dark"/i);
    expect(rendered.html).toMatch(/prefers-color-scheme:dark/i);
    expect(rendered.html).toMatch(/oxsteed/i);
  });

  test('invite email includes code block and CTA', () => {
    const rendered = renderLenderInviteEmail({
      inviteCode: '12345678',
      inviteUrl: 'https://oxsteed.com/lender/invite?id=abc',
      expiresAt: new Date('2026-12-31T00:00:00Z'),
    });
    expect(rendered.html).toContain('12345678');
    expect(rendered.html).toContain('/lender/invite');
  });

  test('French lifecycle email uses localized title', () => {
    const rendered = renderLenderLifecycleEmail('lender_funds_confirmed', { language: 'fr' });
    expect(rendered.html).toMatch(/financement prêteur est confirmé/i);
  });
});