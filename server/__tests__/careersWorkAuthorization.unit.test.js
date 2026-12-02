'use strict';

/**
 * Dec 1 audit batch (B15, D-1145): the stored work-authorization status is
 * derived honestly from the two booleans. "Not authorized and not asking
 * for sponsorship" is not_authorized — the old inference labelled it
 * visa_sponsorship.
 */

const { workAuthorizationStatus } = require('../services/careers/applications');

describe('workAuthorizationStatus truth table (B15)', () => {
  test.each([
    [true, false, 'local_authorized'],
    [true, true, 'visa_sponsorship'],
    [false, true, 'visa_sponsorship'],
    [false, false, 'not_authorized'],
  ])('authorized=%s sponsorship=%s -> %s', (authorized, sponsorship, expected) => {
    expect(workAuthorizationStatus(authorized, sponsorship)).toBe(expected);
  });
});
