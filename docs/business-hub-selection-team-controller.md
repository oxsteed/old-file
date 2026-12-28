# Business Hub selected business and Team controller extraction

Base `2888899b07d6ee60bd1330d2bd610fabfb0e0200`.

## Selected business lifecycle

`useBusinessWorkspaceSelection` owns original account-specific storage key, route/query precedence, owner-tagged created-business initial seed, owned+managed merge, owner-only fallback validation, independent list errors, generation and auth-epoch checks, explicit missing-tenant state, focus/access refresh and legacy query selection. The page's existing route/tab synchronization, create/switch navigation and permission projection remain untouched. An explicit callback clears the existing dependent-room state when both lists return no workspace; no selected-business data is synthesized.

## Team controller and dialog boundaries

`useBusinessTeamController` moves the existing Team state, shared roster request and callbacks from the page. Existing payloads, Vortex launch switch, invitation pay-rate calculation, owner-only role selector, offboarding preview and second override confirmation, invitation/rehire/permission workflows, and show-once credential handling remain the existing contracts. Read generation and scope checks survive extraction. The page retains coordination of shared modal/form state. No backend action policy, grant, route, financial calculation or service changes in this phase.

`BusinessTeamDialogs` reuses the already accepted Business Workspace dialog for Invite and Change Role. Labels are bound to exact controls, close X/Escape/Cancel/backdrop share the dialog close behavior, heading focus/trap/return are shared, busy state disables controls, error messages have alert semantics, and visualViewport docking is shared. Owner-only manager options and payroll-view conditional fields are unchanged. Current-scope role change is cleared when the selected scope changes, and an open invite is dismissed when its original scope/tab is no longer selected; no pending action is executed on dismissal. Existing confirm-before-change reason validation is unchanged.

## Acceptance

- Prior selection commit `1c13db1182069454967888a38d65f6f208c1d58a`: 9/9 focused mounted-route/navigation/merchant/profile tests.
- Actual mounted Hub loopback browser: no external origins, no writes. Original scope/data failure tests preserved. Owner invite labels, manager and payroll controls, focus trap/Escape/focus-return; owner role change only opens dialog, missing reason fails locally, reason input and Escape cancel without writes; manager invite does not expose owner-only manager role nor hidden pay rate. Existing delayed tenant changes and 390/320 RTL touch/presentation checks retain their previous evidence.
- Existing tracking annotations moved unchanged; `--write` and `--check` show 4,520/4,520 controls, 100%, no generated registry changes.

## Remaining

Business Hub parent now coordinates route/tab policy, launch/grants, invoice and profile/content orchestration, legacy tax/goals and remaining smaller content rooms. Team action handlers moved mechanically; their original user confirmation and API behaviors are preserved, not re-audited or modified. Vortex is launch-hidden and its code is preserved rather than falsely claiming active-flow visual acceptance. Existing separately documented backend/financial concerns remain outside this UI-only scope. Global navbar/footer untouched.
