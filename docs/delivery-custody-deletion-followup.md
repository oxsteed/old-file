# Delivery custody and account deletion follow-up (candidate only)

Exact current participant checks protect assigned / picked-up / in-transit
courier work (including failed after actual pickup before return) and physically
dropped or in-custody parcel work. The same predicate governs self-delete,
admin schedule, CCPA and GDPR/retention erasure. Terminal history, unrelated
participants, former drivers, unassigned local requests and undropped parcels
are not blanket blocks. Admin force cannot override actual custody.

Migration 20270101113120 closes the race between deletion and that exact
protected custody admission. Deletion locks the existing user row; new
participants take sorted FOR SHARE locks and recheck active and nondeleted
status. Existing admitted participants can return, release or resolve
obligations even after suspension. Clearing deletion markers and security
suspension alone are unaffected. Transactions at unsupported isolation fail
closed on deletion rather than use a stale snapshot. No added fields or
money action. Old-image direct writes are fenced in SQL.

Residual limits: funded unassigned/undropped requests and terminal unsettled
money/claims require distinct accounting review; no blanket Station-owner ban.
Self/admin deletion may cancel an authorized subscription prior to a final
deletion-row update that the new race fence rejects, so that existing provider
side effect needs separate reconciliation. No provider calls were made.

This is a standalone local candidate. Native two-session tests explicitly
observe PostgreSQL blocking PIDs in both directions for Delivery and Mail,
restore/no-op markers, suspension, rollback, terminal release and fail-closed
repeatable read. Full schema migration rehearsal and hosted CI must be verified
for the exact candidate before publication.
