# Restaurant support attachment reservation

The customer case is checked before any storage reservation or write. A random
private object key is reserved in the durable deletion queue before the put.
Insertion rechecks the unexpired, same-reason staging reservation under an exact row lock, then
checks and locks the live customer case. A cleanup worker for this prefix
takes the same reservation lock before checking the retained attachment
reference and disposing of an unreferenced object. A failed or ambiguous
response never directly deletes a potentially committed file.

Retained attachments, including archived cases, keep their exact file key and
existing fresh, short-lived signed-download behavior. Local downloads preserve
the safe display name; the object key contains no filename. Other cleanup
prefixes are unchanged.

A failed or very late request refreshes only its original staged reservation; it never changes a later explicit retention or erasure reason. A
process that dies during an exceptionally delayed remote put may still leave
an unreferenced late-arriving object after a previous cleanup attempt. Resolving
that case requires a separately bounded, reference-aware orphan reconciliation
(including legacy URL-only references); do not infer that all historical
objects are safe to delete from this change. No object-store sweep or actual
customer operation was performed here.

The synthetic regression suite exercises the actual PostgreSQL transaction
and row-lock SQL, including committed response loss, rolled-back insertion,
expired reservation, archived case retention, and reference-aware cleanup.
