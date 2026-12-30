# Primary message subject export correction (source candidate)

The prior self-service privacy ZIP used a nonexistent `messages.receiver_id`
column via an optional query that could falsely return an empty export; the
admin access export used that same absent column with SELECT *. Both also
refused the entire message export if strict message-body reads were enabled.
This candidate uses the same bounded, explicit projection for both consumers,
without enabling encryption or changing any retention policy.

The direct case includes non-deleted messages in a personal two-party
conversation where both author and current export subject are the named
participants. The recipient is the opposite named participant. The business
customer case follows the existing named-customer message-read authority:
an inbound message's recipient is that customer; for the customer's own
message to the business, receiver_id is null rather than inventing an
individual recipient, and business_id identifies the business. It never
turns a staff, owner, manager or delegated business inbox permission into
a personal bulk export of other people's conversations. Where an identified
subject authored a message or is named in an otherwise ambiguous business
or noncanonical (crew/site-contact/third-party author) thread, it reports a
scope-review error without decrypting or delivering anything. Deleted
messages are not resurrected. Other message stores, retention exports,
historical staff membership, shared-workspace recipients, and access rights
in exceptional cases still require an explicit policy and reviewed delivery
workflow; this is not a claim of complete privacy-law compliance.

One statement takes an MVCC-consistent scope and bounded read. It checks
all related canonical metadata for ambiguous records before selecting bodies,
then applies an exact 10,000-row cap and 16MiB stored-body ceiling before
building an aggregate. Excess does not produce a partial export. In strict
mode the only body SQL reads the authenticated message envelope and its
row/conversation/sender/type/client-request AAD; the plaintext column is
not selected, measured, or used as fallback. Missing, malformed or
cross-row ciphertext fails the entire export. Only seven outward columns
survive; no internal envelope, index, credential, provider, attachment
or metadata values are emitted. An ambiguous or oversized self-service
request is not consumed; a rejected access request is not stored, mailed
or marked accepted.

The native PostgreSQL fixture uses a private, synthetic socket-only PG16
cluster and an isolated PGlite run exercises the identical SQL:
direct sent and received messages, business-customer directions, foreign
message exclusion, soft-deleted message exclusion, noncanonical authors
and business-side denial, strict source-only reads, missing/tampered
envelopes, and both byte and row limit refusals. Actual user data, provider
requests, production keys, activation, and migration changes are not part of
this candidate. Keep the remaining content search and retention gates closed
until independently verified.
