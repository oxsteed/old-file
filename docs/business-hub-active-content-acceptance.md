# Business Hub active Profile, Service catalog and Hours acceptance

Base `9379fd339737327af6db487dbfb39dbb83eb26bb`. UI/controller-only staged candidate. Original routes/tab grants, navbar/footer, financial rules and backend contracts unchanged. No production, provider or real user data.

## Code boundaries

- `useBusinessProfileWorkspace` owns the exact authoritative editor read/snapshot, pending photo changes, existing profile save payload and post-save revalidation. It rejects wrong-tenant editor snapshots, binds reads and editing to workspace/role scope, and invalidates pending UI results on scope changes. Existing optional helper-linked changes, website normalization, contact and photo payload semantics are preserved.
- `BusinessProfileEditor` drives its dirty baseline from successful authoritative snapshot version instead of the failed-save-to-idle transition. Failed save leaves the user draft and retry enabled; successful save revalidates the authoritative snapshot. Existing Discard/warm-tab behavior remains.
- Hours now uses the established scoped resource loader, including strict opt-in shape parsing (legacy other callers unchanged). Failed/malformed Hours reads no longer present editable all-empty schedules. Ready rows preserve the same seven-day update payload. Missing days explicitly say not set rather than imply closed.
- `BusinessContentDialogs` uses the already established accessible workspace dialog surface for Service and Hours. Bound labels, initial heading focus, focus trapping/return, busy controls, shared X/Escape/Cancel/backdrop, dirty discard confirmation, visualViewport-aware panel, and existing action/validation payloads. Content dialog scope is tied to the selected room and tenant. No changes to service price computation, invoice/credit, payment rules, or any booking permission.
- Active Service cards now use existing Hub card and primary/secondary/danger CTA tokens. Hours rows and schedule editor use the same local border/radius/spacing/ink. Service zero-price input no longer renders blank; stored value and existing rounding/validation stay unchanged. Existing Service card currency convention not changed in this UI-only phase.
- Actual 320 px Arabic screenshot review found underlying text bleeding through the previously translucent dark dialog surface. Workspace dialogs now use the existing opaque theme surface token (including nested discard); no global dialog or page theme changed.
- Additional actual viewport diagnostic measured the Calendar month's 200 px heading + 44 px arrows pushing the RTL document to 377 px and an arrow to x=-57. Only a compact Hub-local header/padding fallback is included here. Appointment Calendar component/grid scroller refinement belongs to the separately assigned calendar owner; this stage does not overlap their component.

## Verified synthetic browser scenarios at the mounted Hub entry

- Profile editor initial 503 cannot substitute incomplete business listing; successful retry; first PUT 503 leaves the exact dirty draft and enabled save, second synthetic PUT updates the fixture and revalidates snapshot; Discard resets locally; delayed prior tenant read cannot replace the selected tenant's editor.
- Hours independent 503/malformed response does not expose edit; retry restores actual fixture schedule; failed then successful PUT retains edit and matches the seven-day payload, including Monday start/end; dirty Escape/Discard sends no write.
- Service edit failed then successful PUT sends the same existing service price and edited name; dirty cancellation does not send a write.
- Exactly six fixture-intercepted synthetic PUTs (one failure and one success per workflow), no actual network writes or external origins; prior finance, Team, Maintenance, services/sector and tenant-route cases remain in same regression.
- 320 px Arabic dark mode with 20 px root text: Hours and Service dialog bounds remain inside 320×740, actual interactive controls meet 44 px minimum; root width and calendar month arrows checked; opaque dark surface asserted from computed CSS. Inspected screenshots show no clipping or underlying-text bleed after fix. 390 px mobile dirty cancellation, desktop edit/failure/retry, keyboard escape covered.
- Static helpers 30/30 passed; tracking generator 4,520/4,520, no registry delta; all20 locale catalogs resolve the introduced existing keys. Full-dist browser check requires built client; separate protected/root full verification remains the integration gate.

## Remaining mounted surface and acceptance inventory

- The selected-business, canonical navigation, invoice/Credit, Team/maintenance, scoped Services and active Hours/profile workflows now have targeted mounted fixture acceptance. Restaurant merchant standalone routes, sector operations, and other previously reviewed surfaces retain existing code.
- Calendar appointment and business-event dialogs/read workflows are assigned to the independent calendar phase; this stage only fixes the measured Hub layout fallback.
- Profile Studio's onboarding-readiness checks and photo upload/provider behavior are not reworked; no live upload or provider interaction was tested. Existing publish flow unchanged. Additional dedicated calendar/readiness or upload fixture coverage is separate, not a claim of live acceptance.
- Active bookable-service management is its own existing component, not the public service catalog. Its previous honest read/retry behavior is retained; deeper create/edit scheduling acceptance remains room-level work.
- Active clients/messages/media/sector, hiring, owner console/my work and integrations/quotes still warrant their own mounted workflow acceptance and scoped dialogs; prior broad design audits do not replace exact feature-level evidence.
- Hidden Tax/Goals and dormant Gallery/Policies/FAQs remain hidden; no hidden route enabled or retired. Their legacy mutation modals are not included in the active validation.
- Existing legacy pricing, state-transition or backend/security concerns outside the approved UI-only scope were not investigated or modified. The page still owns shared content mutation orchestration and route/tab projection; no route-sync change in this phase.
