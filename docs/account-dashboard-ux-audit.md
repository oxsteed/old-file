# Account dashboard acceptance

Scope: the authenticated `/dashboard` dispatcher and its actual customer and
legacy dashboard bodies. Navigation, footer, route guards, financial formulas,
and backend grants are unchanged. All acceptance records are synthetic.

| Entry/condition | Actual route/body | Disposition |
| --- | --- | --- |
| Projection enabled | Customer Dashboard (all preferred modes) | Purpose-first header/actions, measured read states, native-currency credit, exact known zero, scoped refresh, workspace notice in body |
| Legacy customer / investor fallback | Customer Dashboard | Existing personal-life switch and deep links retained; cold snapshot reads distinguish missing, failure and known data |
| Legacy helper | HelperDashboard | Existing work/customer roles and every destination preserved; wrapped navigation, truthful bids/unread/identity/assigned-maintenance reads, focus-managed forms |
| Legacy life_only | LifeDashboard | Correct actual planned-needs, suggestions, projection and home-task response contracts; true zero/unknown, date-only accuracy |
| Legacy tool_owner | ToolOwnerDashboard | Independent listings/bookings, partial history and exact currency groups; reveal every fetched listing before next page |
| Legacy tool_owner, skills URL | Existing Dashboard listing editor | Only if existing personal-life feature enabled; otherwise existing analytics destination. No new grant |
| My Bookings owner deep link | Existing my-tools tab | Explicit allowlisted tab, reload/back, renter invoice bookingId retains precedence. Read and mutate authorizations unchanged |
| Legacy manager / representative / employee | BusinessRoleDashboardBase | Exact active vs pending memberships, only current confirmed membership exposes workspace action/metric; redundant unverified shortcut removed |
| Legacy business owner / franchise / consultant | Prior reviewed specialized dashboard | Only slot for existing notices/offers moved into content. Prior specialized workflows retained |
| Legacy admin / support | Existing /admin /support/agent redirects | Deferred until projection resolved; no new role policy |
| Logistics / investor mode normalization | Existing launchScope rules | No authorization expansion. Literal logistics/investor not in recognized legacy normalization; logistics-specific operator routes remain existing canonical entry points |

Design: opt-in account classes, shared semantic action pair, consistent cards,
touch-width action/focus treatment, compact mobile grids, logical spacing,
Arabic/right-to-left/dark, real error/empty states, focus trap and restoration
for the existing customer/helper dialogs. Existing chrome is not modified.

Verification: real React pages and dispatcher in Chromium using loopback fixture
HTTP, loaded local catalogs and compiled actual stylesheet, mocked auth
context/socket and unchanged chrome (fixture placeholders), mocked API reads.
The fixture verifies no writes, owner history pagination reveal, date-only
boundary in a negative timezone, native JPY credit zero, direct/reload/back link,
membership denial, projection and legacy routing, role switching, modal
keyboard/focus behavior, and 320/390/1280 layout. Static/SSR tests exercise the
full lazy persona selection matrix, existing route guards, data and theme
contracts. Five-language new-key parity is checked.

Limits: this is not a live end-to-end authentication/payment/booking regression.
No real accounts or mutations were used. Previously tested specialized business
owner/franchise/consultant internals were not duplicated in this browser
fixture; only their dispatcher selection and content slot were touched.
Existing secondary workflow actions and their policies remain unchanged; the
fixture exercises dashboard overview and route access, not every management
form's submit path.
