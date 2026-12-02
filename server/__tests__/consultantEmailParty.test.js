'use strict';

/**
 * Dec 2 audit batch (C9): the consulting `emailParty` helpers' A3 fix —
 * the branded mail is built with renderOxSteedEmail and its `.html` and
 * `.text` strings are passed to sendEmail — had no test. The four helpers
 * are module-private in their controllers, so they are exported for this
 * suite (same precedent as checkDidit, exported in A8). Each helper is
 * pinned the same way: a branded string html carrying the heading and
 * body, a plain-text part, never a raw object.
 */

const { sendEmail } = require('../utils/email');
const change = require('../controllers/consultantChangeController');
const closeout = require('../controllers/consultantCloseoutController');
const confidentiality = require('../controllers/consultantConfidentialityController');
const deliverable = require('../controllers/consultantDeliverableController');

beforeEach(() => {
  jest.clearAllMocks();
  sendEmail.mockResolvedValue({ success: true, id: 'email-1' });
});

describe.each([
  ['change', change],
  ['closeout', closeout],
  ['confidentiality', confidentiality],
  ['deliverable', deliverable],
])('consulting emailParty (%s)', (_name, controller) => {
  test('sends branded html + text strings, never a raw render result', async () => {
    await controller.emailParty(
      'party@example.invalid',
      'A change was requested on your engagement',
      'Change requested',
      'The scope changed: please review the new terms & timeline.',
    );

    expect(sendEmail).toHaveBeenCalledTimes(1);
    const arg = sendEmail.mock.calls[0][0];
    expect(arg.to).toBe('party@example.invalid');
    expect(arg.subject).toBe('A change was requested on your engagement');
    // The A3 regression: passing the whole renderOxSteedEmail return value
    // as `html` (or the raw body string) would lose the branded layout.
    expect(typeof arg.html).toBe('string');
    expect(typeof arg.text).toBe('string');
    expect(arg.html).not.toContain('[object Object]');
    expect(arg.html).toContain('OxSteed');
    expect(arg.html).toContain('Change requested');
    // The body is escaped once by the layout, so `&` renders as &amp;.
    expect(arg.html).toContain('The scope changed: please review the new terms &amp; timeline.');
    expect(arg.text).toContain('The scope changed: please review the new terms & timeline.');
  });

  test('a missing address sends nothing instead of throwing', async () => {
    await controller.emailParty(null, 'Subject', 'Heading', 'Body');
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
