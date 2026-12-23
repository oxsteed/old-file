# Footer and account tenant labels (2026-12-22)

Quality and long-term stability prioritized over speed. No merge, no
deploy in this batch; the pull request targets `backup`.

## Bug

The signed-in footer strip showed two links both reading "Your
business workspace": business 3 (pare food) and business 4 (all car),
with different destinations and identical labels. Root cause was a
class, not a page: per-tenant navigation stuffed the raw business
name into `labelKey`. The account menu and command palette translated
that key by accident (`t(rawName)` echoes the key), while the footer
replaced any non-key label with one hardcoded generic label, so every
tenant collapsed to the same words.

## Long-term system

Tenant navigation identity: `client/src/utils/tenantNavigation.js` is
the one model every surface reads. A per-tenant destination carries
`tenantName`, `tenantLogoUrl`, `tenantInitial`, and `tenantId` as
data; `labelKey` always stays a real catalog key (the translated
generic context). The access projection
(`server/services/access/resolver.js`, `accessService.js`) now sends
each organization's `logoUrl` and each restaurant location's
`businessName` and `logoUrl`, so the footer strip, account menu,
business switcher, and command palette all lead with the tenant's
real name and logo or initial (`TenantMark` in
`client/src/components/TenantIdentity.jsx`, broken logos fall back to
the initial, never the OxSteed mark).

## Decisions (flippable)

- D-2780: Tenant identity travels as data, never as a translation
  key. Owner-set names show verbatim on private owner/member
  surfaces, including test-like names and unlisted businesses;
  nothing claims a business is public, and no name is title-cased,
  hidden, or invented. A missing name falls back to the translated
  generic label once per surface; an unnamed workspace stays out of
  the footer strip while the Account column hub is its one home.
- D-2781: One home per control per surface. Footer columns keep the
  generic Business Workspace hub once; the strip carries named
  per-tenant links and collapses duplicate destinations and duplicate
  visible labels. In the account panel, tenant selection lives in
  the BusinessSwitcher header (name, logo or initial, role, every
  tenant in its menu); the grid no longer repeats each tenant, which
  duplicated the active tenant's destination. The hub row and
  employee-portal rows stay, because the switcher covers neither.
- D-2782: Restaurant employee-portal links are labeled with the
  restaurant's real name plus portal context
  (`food.employeePortal.pageTitle`), so two portals, or a portal and
  a workspace for the same tenant, never read as duplicates.
- D-2783: Same-named tenants stay distinguishable by their stable
  tenant id in the label, only when names actually collide. No
  invented disambiguator otherwise.
- D-2784: The command palette finds a tenant destination by its real
  name plus translated context (`nav.businessWorkspaceNamed`, five
  locales, legacy and namespaced catalogs in parity), with the name
  and generic label both in search keywords.

## Deletions

- `footer.yourBusinessWorkspace` in all five legacy and namespaced
  catalogs: the generic duplicate label itself.
- The footer's raw-name replacement branch in `footerYourOxSteed`.
- The switcher's initials-only `BizAvatar`; `TenantMark` replaces it
  with logo-or-initial everywhere.
- Per-tenant workspace cells in the account menu grid (D-2781).

## Gate

`client/scripts/tenantNavigation.test.mjs` runs inside
`test:footer-navigation`, which `build:ci` already executes: two
named tenants with stable destinations, unnamed collapse, same-name
disambiguation, portal naming, palette identity, five-locale parity
and deletion, and surface wiring. Footer, adaptive navbar, account
menu, palette visibility, and tenant identity suites pin the rest.
Light, dark, and mobile follow the shared tokens: the mark inherits
surface colors (`color-mix` on `currentColor`), names truncate with
ellipsis inside wrapping lanes, and `<bdi>` keeps RTL names isolated.
