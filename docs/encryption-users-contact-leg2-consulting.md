# Staged user-contact reads: consulting

Contact read activation remains OFF. This batch covers eleven direct reader files plus two reviewed non-readers. No live database, keys, provider requests, payments, notifications, or account data were used. Other consulting session/request intake email columns are separately classified registry fields, not `users.email`.

- Admin consultant lists and client/assigned consultant portal projections use row-bound encrypted contact metadata only in strict mode, and remove metadata before serialization. Historical missing/deleted joined identities remain visible without their retired contact. Existing route authentication and assignment/scope filters remain unchanged.
- Contractor profile, approval, eligibility, cut and payout data use bound owner projections. Strict mode keeps approval/suspension/deletion locks, filters, amount/currency and list shape. No edits to payment or eligibility predicates.
- Engagement change/closeout/deliverable contact and practice support intake resolve the current bound contact; never fall back to stale plaintext on crypto failure.
- Participant addition looks up exact normalized email by current blind index, checks the authenticated decrypted address before inserting/notification, and retains role and archived-session guards. Historical participant/core data is scoped and row-bound. The already-masked participant export selects no contact in strict mode, so it does not decrypt data the caller cannot see.
- Booking notices validate the consultant email independently of the customer notice and in-app notice; wrong/corrupt contact prevents that email, not other independent notification legs.
- `jobs/consultingNoShowFollowup.js` and `jobs/consultingPostSessionFollowup.js`: only consultant first/last name from `users`; `cs.email` belongs to consulting session intake. No direct canonical contact read.

28 existing focused Jest suites, 230 tests passed. Seven strict-mode tests passed: scope, deleted history, wrong-row AAD rejection, review and assigned-consultant list, eligibility lock predicates, cut and payout native currency preservation, exact participant invite rollback/no INSERT or provider call with corrupted identity. Legacy query forms remain unchanged while the frozen gate is OFF.

Remaining franchise readers have separate invitation-email joins, union feeds and recipient lists; not included in this batch. Production proof and the rest of the contact inventory remain outstanding.
