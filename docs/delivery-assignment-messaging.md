# Delivery assignment communication — gated code, not an activated general inbox

## Scope and workflow

The participant delivery detail now links a reporter's **own** canonical
support case (and its independent status) to the exact delivery issue or
driver dispute. Explicit reports create one case in the Logistics/Stations
area in the same transaction as the record. Automatic delay detection still
does not create support cases. Retry keys are actor/job/action scoped;
historical ambiguous or cross-actor case pointers are withheld, not guessed
or repaired by opening another private case. Driver disputes remain private
to the filer and authorized operations. No support status moves money,
changes custody, or marks a delivery issue resolved.

A distinct text-only delivery assignment channel is implemented on Delivery
Detail. **Do not enable `DELIVERY_ASSIGNMENT_CHAT_ENABLED` yet.** It defaults
off and does not appear in the main inbox. Ordinary conversations have an
unrelated UUID jobs FK and persistent customer/helper party access; reusing
one would merge unrelated direct messages and allow a previously assigned
driver to retain access. The new channel intentionally does not modify
primary chat encryption, ordinary message types or permissions, guest
threads, transactional artifacts, or public tracking.

- A live job must have exactly one current active assignment reservation,
  an exact customer/current driver, two retained active accounts, and no
  global block in either direction. Each read rechecks them while locking
  the job/assignment; a send binds the *displayed* reservation and locks the
  job. Reassignment, release, new reservation (even the same driver), or
  terminal status closes that scope. A former driver receives no old or new
  chat rows via the interactive endpoint, and a replacement begins empty.
- A legacy job lacking a reservation is honestly unavailable, not inferred.
  The signed recipient tracking link does not grant chat rights. No business,
  partner, guest, staff, admin, or arbitrary order membership is inherited.
- Body ciphertext is exclusively v2 AES-GCM using the existing explicitly
  wrapped messaging keyring, never bootstrap/v1/plaintext fallback. AAD
  includes immutable message, job, reservation, customer, driver, sender
  and client request IDs. The stored generated binding context derives
  these identifiers; it is not accepted from the request. The generic
  rotation registry recognizes this exact binding. There are no content
  previews, notification bodies, external sends, public tracking events,
  generic message-search entries or support transcript copies. Text is
  rendered plainly and contact details are masked.
- An exact same client-message ID and canonical body replays one committed
  message; changed request or assignment refuses. The page retains an
  ambiguous send draft for exact retry, never copies it to a replacement
  driver, and polls only while visible. It does not claim push delivery,
  read receipts, or general inbox coverage. Page size is bounded to 50,
  with an exact scoped older-message cursor.

## Privacy lifecycle and rollout boundary

The canonical account pseudonymization+deletion event removes the sender's
ciphertext and records the redacted marker in the same transaction, even
with the feature paused or older application image. Reversible soft-delete
alone does not erase retained evidence; no later write can restore an erased
body. The migration is additive. Ordinary primary message retention and
legal policies remain unchanged. This feature introduces no independent
time-based retention schedule.

The existing password/email-verified ZIP export and authenticated prepared
CCPA download integrate a bounded, separately scoped delivery-message
section. A person with no delivery messages has the same export as before.
Text is never opened on an impersonated delivery-message export. Authored
historical rows may be provided to the verified author; received text can
only be provided via the direct verified ZIP while the exact current
assignment is active. Historical received content requires explicit
privacy scope review, rather than giving an outgoing driver a new path to
another person's text or silently labeling a partial export complete.
Prepared durable CCPA artifacts deliberately refuse received delivery text:
an export could otherwise outlive reassignment and a rolling rollback.
No data is orphaned by the chat flag being paused.

**Activation blockers:** approve historical received-message data-rights,
retention/hold, and prepared-download revocation rules; verify old-image
rollback and all export/erasure paths on the migrated release; do not retire
any messaging DEK while an old-image rotation tool (unaware of the new
column) could be used. Validate production explicit-wrapped key readiness,
data classification, and authenticated rotation/ciphertext census. Do not
activate a general inbox integration until every direct conversation,
search, socket, attachment, notification and artifact scope has an exact
delivery-assignment access contract. No real driver, tracking or external
provider was used for the implementation tests.

## Evidence

- Native migrated-DB regressions extend Group 9 Slice E/F to exercise scoped
  complaint/dispute case linkage, same-key independent actors, changed
  evidence, prior-driver denial, ciphertext/rotation, block, retry,
  verified rights review, reversible soft-delete and canonical erasure.
- The exact additive migration and services were exercised with a synthetic
  PostgreSQL-compatible PGlite fixture using the real wrapped keyring.
  A separate synthetic fixture reproduced cross-actor and preempted case
  request IDs, verified fail-closed bindings, and distinct fresh disputes.
- `client/scripts/deliveryAssignmentChat.browser-check.cjs` mounts the
  real panel at a phone viewport: feature-off state, lost-response exact
  retry, assignment replacement and draft separation, and support link.
