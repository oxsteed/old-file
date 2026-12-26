# Campaign contract findings (Wave 2a, read-only backend audit)

No server changes are part of the marketplace UX branch. These findings need narrowly reviewed server-side tests and a separate patch, not a client-side security claim.

## Join admission and trade-lane enforcement

- Route: `POST /api/logistics/campaigns/:id/join`, `server/routes/logistics.js`, requires authentication only before `logisticsPooledOrdersController.joinPooledOrder`.
- Controller verifies a positive supplied quantity and (when supplied) resolves business membership using `resolveBusinessAccess`. It delegates to `pooledOrderService.joinPooledOrder`, whose transaction locks the campaign, checks existence, status in open/pledging, and close date. It does not recheck approval_state, buyer country on file, effective logistics role, lane access/verification, or a manual approval prerequisite before upserting the pledge.
- Policy evidence: `getPooledOrder` and public list explicitly restrict public visibility to published/approved campaigns; the server state machine models `join_campaign` as a buyer action, not a guest action. `logisticsLaneService.checkLaneAccess` enforces lane active state, country/role allowlists and verified-business requirement. `requireLogisticsAccess` resolves effective role and country on file; create/update/submit use those authoritative values rather than caller-provided role/country. The existing `GET /logistics/lanes/:id/access-check` is an advisory public query and accepts caller-supplied params. It cannot substitute for transactional admission.
- Review needed: determine the intended distinction between buyer country on file, shipping destination, business verification and reseller/manual approval; confirm invited participants, legitimate buyer/organizer roles and open legacy campaigns remain supported. Tests should deny unauthorized/unpublished or disallowed lane joins without insertion, permit legitimate approved lane joins and invitation transitions, check ownership and close-date concurrency, and not elevate the public advisory check to authorization. No real pledge/payment in verification.

## Owner draft price visibility

- Route: `GET /api/logistics/campaigns/:id`, public-safe controller `logisticsPooledOrdersController.getPooledOrder` calls `pooledOrderService.getPooledOrder` with `includePrivate: Boolean(req.isAdmin)`, then determines ownership and Ops visibility. The public-safe selector omits `unit_product_cost_usd`, `unit_freight_est_usd`, markup and fees even for a nonadmin organizer viewing their own draft.
- Route: `PATCH /api/logistics/campaigns/:id` requires authentication; `updateCampaignDraft` locks the row, verifies organizer ID, allows only draft/revisions_requested approval states and accepts a partial editable-field patch. Submitted null cost/freight clears data and can recalculate the landed price. The UX now sends **only changed fields**, retaining absent/untouched pricing rather than writing null.
- Review needed: selectively provide only the organizer's own editable price fields after verified ownership, never using general includePrivate for an owner (it also widens participant/order private fields). Tests should prove the owner receives the two fields for their own draft, guest/unrelated buyers do not, Ops behavior remains as authorized, and title-only editing retains stored price/deposit/landed values. No additional private fields exposed.

## Zero deposit inconsistency (do not alter financial policy here)

- Server create validates deposit_pct in [0,1], but SQL insert uses `deposit_pct || 0.30`, so numeric 0 is inserted as 0.30. Rollover has a similar fallback. Edit path accepts [0,1], translates blank to null through its existing mapping; join calculates the stored fraction.
- UI now displays the actual returned stored rate (including zero) and preserves actual zero in changed-key PATCH. It does not change allowed fractions/default policy or attempt to compensate for create behavior. Confirm whether zero-deposit campaigns are intended across creation, approval/lock/rollover and participant funding before a separate policy-aware change.

## Separate server remediation

Separate PR #1425 was prepared with owner-bound access to the two editable cost fields, preservation of accepted explicit zero deposits in create/rollover, and rejection of joins on unpublished campaigns; 62 synthetic server tests passed in that patch. It is independently gated by CI/merge. The client here tolerates the older response and never assumes private fields are present. The explicit authoritative lane-admission policy review remains open; the advisory UI check is not treated as a security boundary.
