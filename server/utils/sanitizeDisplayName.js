'use strict';

// Dec 2 audit batch (B7): a display name goes inside a quoted string in
// the From header (`"Name" <addr>`), so a name containing `"` or a line
// break would break the header (or inject a new one). Strip line breaks
// and backslash-escape quotes/backslashes.
//
// Kept in its own dependency-free module on purpose: utils/email.js is
// globally mocked in the test setup, so a helper defined there would be
// invisible to any module that requires it at load time. This one is
// safe to require from both the platform path (utils/email.js) and the
// per-user SMTP path (services/emailService.js).
function sanitizeDisplayName(name) {
  return String(name || '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim()
    .slice(0, 120);
}

module.exports = { sanitizeDisplayName };
