'use strict';

// Footer site-links registry (approved footer mockup, 2026-12-22): the
// public projection serves the real App Store listing by default, drops
// placeholder/test rows, and never invents social or Google Play URLs
// that an admin has not configured.
const { publicLinks, isValidHttpUrl, DEFAULT_SITE_LINKS } = require('../controllers/siteLinksController');

describe('site links public registry projection', () => {
  test('defaults to the real App Store listing with no admin rows', () => {
    expect(publicLinks([])).toEqual({
      appStore: 'https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367',
    });
    expect(DEFAULT_SITE_LINKS.googlePlay).toBeUndefined();
  });

  test('admin rows override defaults and add configured social/store links', () => {
    const links = publicLinks([
      { key: 'facebook', url: 'https://www.facebook.com/oxsteed' },
      { key: 'googlePlay', url: ' https://play.google.com/store/apps/details?id=com.oxsteed ' },
    ]);
    expect(links.facebook).toBe('https://www.facebook.com/oxsteed');
    expect(links.googlePlay).toBe('https://play.google.com/store/apps/details?id=com.oxsteed');
    expect(links.appStore).toContain('apps.apple.com');
  });

  test('placeholder, invalid and unknown rows never reach the footer', () => {
    const links = publicLinks([
      { key: 'facebook', url: 'https://example.com/oxsteed' },
      { key: 'instagram', url: 'not a url' },
      { key: 'x', url: 'javascript:alert(1)' },
      { key: 'bogus', url: 'https://x.com/oxsteed' },
      { key: 'linkedin', url: '' },
    ]);
    expect(Object.keys(links)).toEqual(['appStore']);
  });

  test('admin write validation rejects placeholder hosts', () => {
    expect(isValidHttpUrl('https://example.invalid/oxsteed')).toBe(false);
    expect(isValidHttpUrl('http://localhost:3000')).toBe(false);
    expect(isValidHttpUrl('https://www.instagram.com/oxsteed')).toBe(true);
  });
});
