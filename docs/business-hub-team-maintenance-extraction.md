# Business Hub: Team and Maintenance workspace extraction

Base: `10fbce5afb544d696a5a9cabd8cc8d290f81fb87`. Code-only, local candidate. The original navbar, footer, routes, server permissions, state transitions, finance rules and launch flags are unchanged.

## Moved source

- `BusinessTeamWorkspace.jsx` receives the existing roster, invitations, managed-business list, one-time code/token forms, offboarding history, roles and named callbacks. The owner-only Role Templates boundary remains lazy, the Vortex feature launch switch is unchanged and one-time code display/copy is not reimplemented. The role change, invite, rehire, remove, expiry, accept/decline, and permissions editor action contracts stay in the page/controller.
- `BusinessMaintenanceWorkspace.jsx` owns property list/form, filter, page, request drafts, status/controls, conversion display and request presentation. It calls the exact existing property create and maintenance list APIs and parent update/convert callbacks; no mutation payload, grant, conversion guard, route or policy is changed.
- Parent `BusinessHubPage.jsx` is now 3,101 lines, down from 3,981 in the preceding extraction (original 4,710). Finance workspaces and canonical navigation are retained.

## Read lifecycle

Maintenance's one resource is keyed by selected tenant/auth scope, filter, and offset. The property list is independently scoped. Loading, unsuccessful or malformed results have retry UI; a failed property-specific/paginated request no longer exposes unfiltered prior rows or a zero/empty success. Successful maintenance updates and conversion refresh the **current** query; failed mutations do not report success. Property creation refreshes the independent property list. Existing conversion confirmation and external job link remain. The strict property list parsing is opt-in; legacy callers retain their original behavior.

Team's existing primary and secondary requests retain their original grants and endpoint inputs. A request generation and selected-workspace scope prevent late responses replacing a newer tenant's roster; the first read in another scope clears previous secondary data. Same-scope secondary named failures retain the existing stale-row warning. The membership and invitation APIs expose opt-in strict shape checking for this workspace, retaining legacy adapters for all other callers. Shared Credit and workflow roster consumers use only the current completed scope. The action handlers themselves, one-time tokens, and backend contracts remain unchanged.

## Acceptance evidence

Synthetic loopback-only browser uses mounted Business Hub routes, blocked external origins, and no mutating requests:
- Existing owner/manager canonical navigation, service catalog, sector retry and mobile/RTL cases retained.
- Property and maintenance errors independently retried; property-specific error and malformed payload hide previous/unfiltered data; successful empty state; actual next page; delayed filter read followed by another tenant; 390px viewport and 44px touch controls.
- Team primary failure/malformed payload not shown as an empty roster; retry displays actual fixture member, retains owner role select, delayed Team request followed by another tenant cannot restore the old member; 320px Arabic RTL at enlarged text, 44px control assertions and keyboard focus.
- Existing explicit tracking keys were retained across moves; scoped generator check reports full coverage and no registry delta.

## Remaining work

- Selected-business loading, source/managed merge, route seed and tab/launch policy still reside together in the page. They interact with account storage, auth generation, access-changed, navigation and finance scope; migrate as a distinct reviewed phase.
- Team action orchestration and the invite modal remain in the parent on purpose. One-time credentials, offboarding and permission override actions need a separately scoped controller extraction with their existing behavior and grants preserved. Secondary failure shape/section-specific retry refinements remain.
- Maintenance presentation still groups the request draft and card with the parent listing module; isolated form/card split can follow. No cost-display/authorization contract change made as part of this UI-only refactor.
- Tax, Goals, dormant content rooms, portfolio/profile/legacy shared modals and sector-specific components still need their own scoped review; no hidden route is enabled or deleted here. Keep four unimported clone candidates as inventory, not automatic deletions.
- Prior separately documented backend and money-contract concerns were not investigated or altered during this phase.
