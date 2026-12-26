# Support footer design and functional acceptance

Six remaining Support destinations: /support, /support/cases, /safety, /verify, /faqs and /status, including actual case-detail and guest token paths and entitled support agent portal/workspace. The global Navbar and Footer, existing role/tenant guards, support APIs, independent status destination, identity-provider and payment policy are unchanged.

## Design and verified functionality

- Consistent page-local panels, action hierarchy, 44px controls, accessible modal/status menu and focus states, localized typography, dark and RTL mobile layouts. Loading, failure, empty and current data visibly differ.
- Support intake uses current actor and immutable same-request retry. Unknown or failed reads no longer pass as empty cases; changing case, guest token, account or operator workspace cannot show or act on the previous case/content. Reply and resolve/reopen are mutually guarded. Latest 50-case limitation is identified honestly.
- Safety preserves original guidance, puts existing emergency guidance ahead of routine links, and keeps the true report/support escalation destinations. FAQs keep original content and destination, add localized in-page search, topic filters and clear-with-focus. These serve distinct intents: general answers, immediate safety guidance, and actual case assistance.
- Status maintains the independent status destination and server redirect. The local fallback distinguishes explicit server degradation from unknown browser/network errors, records even unsuccessful probe sweeps truthfully, and avoids stale results and extra in-flight reads.
- Verification preserves existing permission and step-up gates, binds results to current person/transport and lookup scope, avoids false price or PIN defaults, and prevents the station QR from displaying an operator's identity instead of its actual recipient. No new identity, credential, pricing, or payment policy.

Known capability and policy gaps, not silently rewritten: guest case email delivery is not confirmed by creation and existing idempotent replay cannot recover the original token (a secure resend/recovery contract would be needed); list APIs expose only latest 50 cases. Safety/FAQ cashback and offline-payment wording should be reviewed against current eligible cashback and supported offline workflows as a policy/content decision. Browser-local status cannot prove a global outage. Existing station price-currency support and actual verification/payment eligibility remain authoritative.

Detailed evidence: [Support case journey](support-case-ux-audit.md) and [Information/verification](support-information-ux-acceptance.md).

## Integrated verification

Exact runtime source 14e42ea8a1dc536354a07e534fb7f6c81d26d370:
- Full build:ci passed, 1,604 emitted assets verified; localization scanner required formatting only, with exact focused static checks passing.
- All 1,747 combined client smoke and Direct helper checks passed.
- All six combined actual browser checks passed: support-case and information journeys, shared support full-page chat, and support-launcher clearance; representative desktop and small mobile Arabic/RTL and keyboard interactions, actual React trees with synthetic local APIs.
- Five core locales, all affected common and legacy deltas verified, growth instrumentation 4,521/4,521.
- No real case, reply, assignment, application, email, purchase, recovery request, credential, PIN, identity action, external provider or production read was performed. Protected GitHub checks and actual deployment are separate from local verification.

## Protected CI fixture follow-up

The prior footer matrix omitted the new page-local Explore/Support styles and support translations; it now renders the actual styles and synchronously commits fixture configuration, preserving every overflow, accordion, duplicate-link and contrast assertion. The W11 keyboard case/warranty fixture now intercepts the extracted case body’s nested API import, supplies the current locale, and blocks non-local network traffic. Verify source contracts now assert the server-provided exact currency price, required station for paid reissues, unknown-price refusal, due-order token withholding and station collection confirmation instead of checking the retired hardcoded price string. Both browser matrices passed locally, as did all 17 Verify server contract checks. No production source changes.
