# Remaining footer routes: dedicated design and functional audit
Approved by Emile on December 26, 2026. The earlier December 22–23 footer audit and its registry gate are valuable baseline evidence, not evidence that each page received the later dedicated sector redesign. This wave includes functional gaps and flaws, not merely visual polish.

## Remaining scope (24 fixed destinations)

| Phase | Routes | Acceptance intent |
| --- | --- | --- |
| Explore (4) | /discover, /helpers, /products, /jobs | Search, locality, filtering, comparison, trustworthy cards, pagination, current result/actor scope, cart and detail flows. |
| Account (5) | /login, /join, /post-job, /dashboard, /careers/me | Auth and onboarding clarity, accessible forms, drafts and valid submission, persona-specific dashboard states, application history. |
| Services (3) | /direct, /tool-rentals, /pricing | Catalog and directory continuity, terms/availability, quoted rate precision, honest estimates versus actual transaction amounts. |
| Support (6) | /support, /support/cases, /safety, /verify, /faqs, /status | Clear entry points, scoped case history, identity state, accessible help and truthful system status. |
| Legal (6) | /terms, /privacy, /security, /cookie-policy, /do-not-sell, /accessibility | Legible responsive document hierarchy, navigation, dates and consent state, preserving authoritative legal text and behavior. |

Also review existing Join with a Code and Manage Cookies dialogs, and role-specific /support/agent where authorized. These are not extra fixed footer routes. Credit terms, Company, Resources, Food, Delivery, Logistics, Credit, Investment, Lending, Affiliate, Franchise, Consulting and Media previously completed dedicated passes. Business Workspace was included in restaurant and subsequent merchant acceptance; /dashboard remains a larger persona-dependent journey. Preserve the global navbar, footer and site-wide chrome.

## Shared acceptance contract

- Use existing semantic tokens and verified high-contrast action pair; page-scoped component composition; primary/secondary/tertiary actions, 44px touch/focus, responsive title scale, readable cards and status treatments, 16px input text and logical RTL properties. Explore uses opt-in ExploreExperience.css primitives; no unrelated global selectors.
- Follow real entry points and actual DTOs, check loaded versus pending versus failed versus unavailable/empty; never invent count, rating, availability, permissions, price, currency, settlement, eligibility, identity or success. Avoid cross-account and cross-record stale state.
- Preserve intentional differences, identify true aliases and duplicate workflows; consolidate only after verified equivalence without changing role/scope or functionality. Product gaps requiring new policy, migration or business decision are explicitly documented, not invented.
- Desktop/phone including 320px and 390px, enlarged text, keyboard/focus/escape/dismiss, both themes and supported locales en/es/fr/ht/ar (RTL). Browser interactions use isolated, synthetic fixtures and actual rendered components. No production orders, payments, support/case or identity submissions, messages, email, approvals or real mutations.
- Each independently verified source phase goes through normal protected GitHub checks and serial merge into default. Confirm actual merge and source ancestry; do not describe a source merge as deployment. No bypass.
