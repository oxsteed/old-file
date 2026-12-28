# Restaurant wallet-load receipt: upload and claim atomicity

D-1572's existing private receipt upload generated and put an object before
a durable proof row existed. A lost write acknowledgement or process
termination could strand the original. Separately, manual load request
creation inserted a pending request before a second autocommit statement
bound its receipt. Two requests using the same proof could return one
201 and one 409 while **both** pending requests existed. The proof download
joined restaurant and reference ID only and its endpoint lacked the same
owner/manager role check used by the load-request list.

The repair reserves a fresh exact source key durably before putting bytes,
locks the live same-reason reservation and rechecks the active restaurant
before writing its proof row, and refreshes only that staging reason on
uncertain errors. The worker locks the reservation and checks all retained
proof rows (including unclaimed). No direct delete or source orphan scan.
The existing owner/restaurant proof query gets a row lock inside the
transaction that creates or replays the pending request and binds the exact
proof; binding SQL requires actual owner, restaurant and request-pointer
agreement, and a competing proof cannot leave a pending request. Same
idempotent request replays exactly the already-bound proof; mismatched or
historically inconsistent binding fails closed, no implicit repair or
status/ledger changes. Existing no-proof flow, amounts/currency, fraud,
eligibility/freeze/cap gates and money approval/ledger policy are unchanged.
Merchant receipt serving requires the same existing operator check as the
list and exact matching restaurant/customer/request linkage. The prior
legacy external receipt link is independent and untouched. No change to
physical FK cascades, retention, or hold policy.

Red proof against original source: disposable PostgreSQL WASM, concurrent
synthetic HTTP requests returned one 201 and one 409 but COUNT of pending
requests was 2; upload mock showed no queue row before put. Green: both
focused actual SQL tests and prior 114 existing tests pass (116/116).
Includes competing different-intent and same-intent replays, wrong user/
restaurant/request binding and lower role, committed and rolled-back source
references; local WASM serializes transactions on one connection. The same
fixture is configured for actual independent PostgreSQL connections only
against explicit loopback CI disposable database, using a fresh synthetic
schema. No live storage, money, account, provider, or production data.
