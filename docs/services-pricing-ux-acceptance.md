# Services: public pricing acceptance

Scope: the guarded `/pricing` route, `PricingPage`, its scoped CSS and display/validation helper. Existing PageShell, navbar/footer, global CSS and actual financial providers remain untouched. The actual server registry determines published terms; the calculator posts only to the existing non-transactional `/pricing/quote` preview, never snapshots or starts payment. Existing countries, currencies, personas, service channels and payment methods are retained; no new pricing schedule or FX conversion.

## Findings and changes

- Prior quote results could remain visible against edited inputs, including displaying old USD minor units as JPY/KWD. Current request identity includes channel, exact minor amount, currency, country, payment method and explicit retry. Old or malformed/mismatched responses do not render. Retry is explicit, with independently honest registry/quote loading/error/empty states.
- Exact amount parser accepts localized decimal digits/separators, rejects grouping ambiguity, excess precision, exponent, nonpositive and out-of-range amounts, and retains the shared amount bound. Money display uses exact minor amounts. The result validator checks scope, safe integers, reconciliation and disclosed estimate semantics.
- Published cards resolve server scope ranking and show payer, actual rate/default/band, applicable denomination and min/max/cap. Non-USD global positive flat prices explicitly retain published USD denomination; global USD bounds do not appear to apply to unrelated currency. Rate-neutral copy avoids stale zero-rate claims. Card routing never changes actual purchase/checkout behavior.
- The quote is a fee split estimate, not a charge or guaranteed final total, and excludes processor fees and taxes. Station cash-out distinguishes Credit submitted, band ceiling and cash received at that ceiling. The country job policy may override headline registry terms; the selected-input calculator is explicit. New backend additive bound amount+currency fields, when returned, are validated and shown; prior responses omit those exact bound rows without guessing denomination.
- Shared ExploreExperience patterns, 44px controls, responsive four/two/one-column cards and stacked narrow financial amounts, keyboard focus to calculator, one main landmark through existing PageShell. Five languages in matching legacy/common pricing catalogs.

## Verification

- `node --test client/scripts/pricingDisplay.test.mjs client/scripts/pricingServicesUX.browser-check.cjs`: **6/6**, including actual React route and PageShell, real CSS, local synthetic API with the actual server registry engine and synthetic scoped JPY fee rows. Mock responses cover additive quote bounds, no production DB. The browser suite verifies actual controls, query body, stale/invalid/mismatched rejection, rate/min/max scope, cashout labels, independent retry/errors/confirmed empty, keyboard focus, loaded 1280 desktop (light/dark), 390 mobile and 320 Arabic RTL dark with 20px root text and no horizontal overflow or undersized controls. Unrelated navbar/footer/metadata are fixture stubs, not changed in source.
- `cd client && node --test scripts/footerPagesAudit.test.mjs scripts/adminLocaleNamespaces.test.mjs scripts/asyncHonestState.test.mjs scripts/themeContrast.test.mjs`: **56/56**.
- `node scripts/check-hardcoded-fees.cjs`: passed. `git diff --check`: passed.
- Evidence: `/tmp/pricing-services-acceptance/` (`desktop-loaded.png`, `loaded-en-1280.png`, `loaded-en-390.png`, `loaded-ar-320.png`, equivalent calculator screenshots; loading, registry error and empty).
- No production access, payment, quote snapshot, provider, live account or deployment. Full build and full catalog/registry generation handled by integration owner.

## Separate server findings (reported, not edited here)

- Country-fee job overlay existed only on quote, not the public headline; country policy read failures silently fell back and default-currency-only scope could leave unrelated currencies using a different rate. Integration owner is correcting exact quote arithmetic/scope/failure behavior and adding explicit bound denomination fields separately. Public page labels headline versus selected estimate accordingly.
- The old server uses Number products for basis-point calculations and loses explicit zero maximum rate through logical-OR-to-null projection; reported for backend precision fix.
- Public registry omission of invite-only rules versus anonymous quote endpoint selection without an explicit public-only rule filter is a separate access/visibility question; preserve authenticated checkout/snapshot policy and do not expand the public UI's existing channel allowlist.
