'use strict';

// Group 10 audit 2026-12-12 (F10): the business-launch intake price is
// server-owned. The intake page used to post package_price from the
// browser and the server priced consultant shares from it, so a client
// could name any price (negative or absurd) and that number flowed to
// the payout basis. This catalog is the single server-side source for
// the intake packages the page sells; the posted price is ignored.
//
// Prices are whole dollars, matching the consulting_requests
// package_price column semantics the rest of the flow already uses
// (shares multiply by 100). Note the separate consulting_packages
// table tiers (initial/foundation/implementation/transformation) are
// the session-package product, not these intake packages.

const INTAKE_PACKAGES = Object.freeze({
  initial: Object.freeze({ priceDollars: 100 }),
  foundation: Object.freeze({ priceDollars: 750 }),
  launch: Object.freeze({ priceDollars: 1500 }),
  accelerator: Object.freeze({ priceDollars: 3000 }),
});

function lookupIntakePackage(packageSelected) {
  if (typeof packageSelected !== 'string') return null;
  const pkg = INTAKE_PACKAGES[packageSelected.trim().toLowerCase()];
  if (!pkg) return null;
  return {
    key: packageSelected.trim().toLowerCase(),
    priceDollars: pkg.priceDollars,
    priceCents: pkg.priceDollars * 100,
  };
}

module.exports = { INTAKE_PACKAGES, lookupIntakePackage };
