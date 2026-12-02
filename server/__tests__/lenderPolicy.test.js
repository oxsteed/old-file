'use strict';

const registry = require('../services/access/policyRegistry');

describe('lender capability policy', () => {
  test('lender.participate is invite-only with distinct review permission', () => {
    const cap = registry.getCapability('lender.participate');
    expect(cap).not.toBeNull();
    expect(cap.applicantMayRequest).toBe(false);
    expect(cap.reviewPermission).toBe('review_lender_participation');
    expect(cap.activationRequirements).toEqual(
      expect.arrayContaining(['identity_verified', 'bank_account_linked', 'lender_agreement_signed']),
    );
  });
});