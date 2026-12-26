# Legal footer design and functional acceptance

Remaining six fixed legal destinations: /terms, /privacy, /security, /cookie-policy, /do-not-sell and /accessibility, plus the existing Manage Cookies dialog. /legal/credit-terms is the seventh registered legal destination and was previously reviewed with Credit. The related /privacy/upcoming reader and single-use account export download were also audited. No route registry, global Navbar/Footer/MediaFooter, policy version, effective dates, rights, contact address, or legal obligations changed.

## Design and verified functionality

- Readable long-document and short-policy surfaces, real section navigation/search with desktop and mobile TOC, keyboard focus and hash links, responsive table, high-contrast/dark and Arabic RTL with enlarged text. The long Terms/Privacy reader selects the exact requested locale instead of incorrectly short-circuiting on English fallback; missing or failed policy/content reads show recoverable status rather than old text or indefinite loading. Effective/publication gates remain authoritative.
- Manage Cookies preserves essential-only defaults, existing GPC and consent policy. Saved optional choices no longer boot before the policy read settles; invalid or version-mismatching choices cannot activate old consent. Existing no-consent fallback and withdrawal/cleanup are preserved. Controls fit narrow screens, unsaved choices are discarded, main layered LegalModal Escape/Tab and return focus are correct.
- Do Not Sell keeps the existing account consent and public request endpoint sequence, but prevents duplicate or stale actor/transport submission and names partial results only when actual local or account changes succeeded.
- Existing single-use export download waits for the correct current actor, link and session scope; stale or unmounted responses cannot start a download. Link validation, bounded JSON error handling, recovery affordances and honest browser-initiated status preserve the existing ownership and one-time token authority.
- Integrated five-language browser validation found an actual blank-screen crash in Spanish, French and Haitian Creole Privacy policy section 11: a null segment followed the existing legal email in the current and upcoming content. The renderer now safely treats the legacy null placeholder as absent and separates the preceding text from the existing email address. All policy JSON remains byte-identical to default, preserving the reviewed content digest and notice campaign evidence. The schema regression covers all 15 current Terms/Privacy/upcoming locale files and admits only the exact six known legacy placeholders; the browser regression exercises current and upcoming policies in all three affected languages.

Known decisions requiring separate scope: the authenticated public opt-out request is currently skipped when earlier account-specific configuration/consent fails; the policy-unavailable base-version fallback is existing behavior; the distinct MediaFooter's embedded reader has a possible nested keyboard handling gap, but its source is outside the explicitly protected footer design. An export token claimed by the server during a cancelled network request may be consumed; the UI does not falsely promise an automatic retry. See [Legal rights detailed audit](legal-rights-ux-audit.md). Nothing here invents or decides new legal rights or retention policy.

## Integrated verification

Exact product source ff5f94c923763cbf4ba2b793296159284b790926:
- Final full build:ci passed; 1,605 emitted assets verified, including actual five-language validation.
- Final combined smoke: 1,750/1,750. Legal rich-text schema test independently 3/3 after a confirmed baseline failure.
- Final combined actual Chromium checks: 6/6, including LegalModal, all six legal pages/locales and consent withdrawal/GPC, long reader, short rights/consent nested modal, and single-use export scope. The Spanish/French/Haitian Creole crash was confirmed in local browser and eliminated on the exact corrected source. These fixtures mock only synthetic API/identity/authorization responses with external requests blocked.
- All recent Agent locale changes in both legacy and common catalogs verified by exact changed key; 4,523/4,523 activity names; no global navbar/footer changes.
- Existing backend CCPA fixture 11/11; no actual account/export request, opt-out, identity, data, real consent or live provider operation performed. Protected GitHub source release and production deployment are separate evidence.

For a cross-sector inventory, evidence and duplicate/overlap decisions, see [site-wide audit summary](site-wide-design-and-functional-audit-summary.md).
