import { Link } from 'react-router-dom';

// Existing authority surfaces, not duplicate editable rate sources.
const controls = [
  ['Regional subscription offers', '/admin/super/pricing-overrides', 'Country-specific offers; provider linkage is not proof of checkout readiness.'],
  ['Subscription administration', '/admin/super/subscriptions', 'Existing subscription lookup and lifecycle, not a new tariff.'],
  ['Affiliate programs', '/admin/growth/partners', 'Partner program and incentive administration.'],
  ['Consulting', '/admin/consulting', 'Consultant and service operations; existing agreements remain authoritative.'],
  ['Cashback and stations', '/admin/credit-cashback-stations', 'Station enrollment and cashback controls; exchange terms are separately governed.'],
  ['Credit currency quotes', '/admin/super/oxsteed-credit/currency-quotes', 'Authoritative FX quotations and currency scope.'],
  ['OxSteed Verify', '/admin/oxsteed-verify', 'Verification operations and provider-specific terms.'],
  ['Businesses', '/admin/businesses', 'Merchant-owned products and service prices are not platform tariffs.'],
  ['Restaurants', '/admin/restaurants', 'Merchant-owned menu prices and restaurant operations.'],
  ['Treasury and tax', '/admin/super/treasury', 'Regulated tax obligations and export support; not an editable platform charge.'],
];

export default function OtherPricingControlsPanel() {
  return <section aria-label="Related pricing controls" className="space-y-3">
    <h2 className="font-semibold text-lg">Related pricing controls</h2>
    <p className="text-sm text-fg-gray-muted">Open the existing authority for each area. No price or policy is changed here.</p>
    <ul className="grid gap-3 sm:grid-cols-2">
      {controls.map(([label, to, scope]) => <li key={to} className="rounded-lg border border-line-gray-300 p-3">
        <Link className="font-medium underline text-fg-orange-muted" to={to} data-private>{label}</Link>
        <p className="text-sm mt-1">{scope}</p>
      </li>)}
    </ul>
  </section>;
}
