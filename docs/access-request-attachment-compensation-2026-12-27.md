# Access-request attachment compensation
Source-only legacy durability repair. No retention, hold, reviewer/applicant
authorization or evidence revision policy change. The earlier remove path
called object deletion before commit, allowing a database rollback to restore
a broken evidence reference. The earlier add path wrote storage before the
record and only directly deleted on some callback failures; commit uncertainty
or process death could strand bytes. Preflight owner/state/capacity now runs
before any write, an independently committed 24-hour reservation precedes the
put, and the insertion transaction locks that exact live reservation followed
by the current request and repeats the limits/status check. Exact object
location and MIME/name handling remain unchanged. Detach clears the row and
queues the exact source within the same transaction, preserving decision
history and version/revision updates. Cleanup locks the reservation and
checks every current attachment reference regardless of restriction or case
state. No direct deletion occurs on a failed or uncertain uploader response.
An unusually delayed remote put after process death remains a general storage
orphan risk; do not sweep historical plaintext without separately approved
reference/retention proof. Existing physical account/request FK cascade and
actual retention rules are untouched. All proof uses synthetic memory storage
and disposable PostgreSQL WASM only.
