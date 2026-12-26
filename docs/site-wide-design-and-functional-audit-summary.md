# OxSteed site-wide design and functional audit

## Scope and approach

The owner prioritized a coherent product rather than a collection of unrelated screens, requested the Company and Resources footer areas first, then the larger food/restaurant and other sector groups, and approved the remaining footer review with functional reliability fixes alongside design. This report links the detailed source/acceptance evidence; GitHub protected release status and production deployment are independently verified, not inferred from local screenshots or code.

**Original nine groups:** Company, Resources, Food & Restaurant, Delivery & Logistics, Credit/Money/Payments/Statements, Investment/Lending/Affiliate/Referrals, Franchise, Consulting, and Media/Social. The original 346 distinct source paths included shared components, alias/entry wrappers and genuinely unmounted UI, not 346 independently reachable pages. The follow-up flagged 100 low-change memberships, with 96 distinct paths after overlap deduplication.

**Remaining footer work:** Explore (4 fixed destinations), Account (5), Services (3), Support (6), Legal (6); also existing Join with a Code and Manage Cookies dialogs and role-specific support workspace. Previously reviewed restaurant, delivery/logistics, media, Business Workspace, OxSteed Credit and Credit Terms links retain their specialized flows. The owner explicitly asked to preserve Navbar and Footer; their source was not redesigned. Restaurant-facing flows lead with owner identity and use Powered by OxSteed as an endorsement, not a claim that the platform owns the restaurant.

## Evidence by area

| Area | Review and evidence |
| --- | --- |
| Company | [Six Company pages](company-pages-redesign.md) |
| Resources | [Six Resources pages](resources-pages-redesign.md) |
| Food & Restaurant | [Restaurant roadmap](restaurant-ux-redesign-roadmap.md), [customer journey](restaurant-customer-visual-acceptance.md), [merchant and Business Hub](merchant-business-hub-legacy-acceptance.md), [devices/statements/wallet](food-visual-acceptance-notes.md), [customer support](restaurant-customer-support-acceptance.md) |
| Delivery/Logistics, Credit and related financial areas, Investment/Affiliate, Franchise, Consulting, Media/Social | [Original integrated follow-up](visual-acceptance-summary.md), [Non-Food inventory](nonfood-low-touch-acceptance.md), [source path evidence](nonfood-low-touch-acceptance.csv). Food inventory [here](food-low-touch-acceptance.csv). |
| Explore | [Design and functional findings](explore-design-functional-findings.md) |
| Account | [Design and functional findings](account-footer-design-functional-findings.md) |
| Services | [Design and functional findings](services-footer-design-functional-findings.md) |
| Support | [Design and functional findings](support-footer-design-functional-findings.md) |
| Legal | [Short policies and consent](legal-rights-ux-audit.md), [integrated Legal findings](legal-footer-design-functional-findings.md) |

## System-wide lessons

- **Design consistency and honest states:** use coherent button hierarchy, action sizes and focus states, a readable hierarchy of titles/body/meta, semantic cards and status treatments, native currency display, responsive layout and useful loading, empty and error states. These improvements were applied to actual reviewed routes without a global navigation/footer redesign. Keep existing feature flags and entitled routes.
- **Current scope is a design requirement:** a beautiful stale price, quote, receipt, support case, identity card, or tenant/account action can be worse than a visible error. Bind state and retries to real current actor, selected record, search inputs and applicable version; discard stale responses; distinguish unknown from verified zero.
- **Money is not decoration:** preserve native denomination and integer precision, confirm amounts, treat missing currency and unavailable rates explicitly, and never silently equate unrelated currencies. Existing settlement and payment policy remain authoritative.
- **A completed action is not a promised outcome:** distinguish booking request vs confirmation, estimated fees vs actual settlement, created support case vs confirmed email delivery, and browser download initiated vs file saved.
- **Acceptance beats line counts:** verify actual route entry, desktop/mobile, Arabic RTL, keyboard and representative permissions/statuses; use reproducible synthetic fixtures and guarded CI. Previous live checks only observed dedicated test-account read views, not real transactions or provider operations.

## Duplicate and overlapping destinations

- Company Careers vs Companies Hiring: applicant browsing/applications vs employer/recruiting workflow, distinct. My Careers is the signed-in applicant workspace, not a duplicate public catalog.
- How OxSteed Works is platform onboarding; About is company identity. Learn to DIY, Community Board and Jobs/Helpers directory are different educational, community and transactional journeys.
- Trust & Safety vs Safety Center: platform trust/overview vs actionable user support/safety escalation. FAQs are self-service answers; Support Hub and My Cases are active assistance and case records. Preserve distinct links rather than deleting a safety destination.
- Direct service catalog/quote workflow vs peer-owned Tool Rentals: different providers, quote and availability contracts. Pricing is informational estimate, not checkout. Discover is cross-category discovery; Helpers, Jobs and Products are specialized result sets.
- Privacy policy, security information, cookie policy, Do Not Sell and Accessibility are different obligations/controls; Manage Cookies opens the current local-consent control rather than a duplicate policy page. Credit Terms is distinct from general Terms. Policy versions and substance remain unchanged.

## Remaining product decisions, not undisclosed defects

Representative evidence-backed limitations are documented in the area reports. High-value follow-up decisions include comparable multi-currency sorting/filtering only with an authoritative currency/FX contract; richer locality/saved alert criteria and full-history cursor APIs; Direct non-two-decimal settlement (legacy cents contract intentionally not guessed); secure guest support email-link resend/recovery and clear policy wording alignment between FAQ/safety and actual payment/cashback workflows; legal request processing/consent fallback and the separate MediaFooter layered dialog where the owner prohibited footer edits. These are product, policy or architectural decisions, not new functionality invented during design work. Existing security dependency remediation is tracked separately.

## Verification limits

All protected merges are verified against GitHub's required CI/CodeQL, with any optional skipped suite identified where relevant. Source-only cases and primary/alias/shared component scope are identified in the underlying inventories. Synthetic tests establish controlled behavior, not proof of every production role, locale, real invoice/payment/provider, mobile browser, regulatory obligation or real data condition. No claim that every route was independently rendered or that deployed production is already identical to default. No real registration, verification, job/application, order, charge, payout, support message, opt-out or deletion was performed by these tests.

## Final cumulative local acceptance

The complete staged footer stack (bdbf667ce1df02a6751b056ed31ed18981a05956) includes the last Account owner-booking router-history correction inherited by Services, Support and Legal. Full build:ci and 1,605 emitted assets verified; 1,750/1,750 smoke tests and 9/9 actual combined targeted browser checks (actual Home handoff, dashboard and booking history, footer invitation/cookie integration, and the Legal reader/consent/export suites). This is cumulative acceptance evidence alongside the independently documented sector tests, not a count of distinct live production pages. Comparison to the pre-Company release parent confirms no changes to global Navbar, Footer, PageShell, AuthNavbar, MediaFooter or SupportLauncher source in this staged stack.
