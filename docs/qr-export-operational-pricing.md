# QR generator operational pricing
The existing one-time watermark removal remains USD 100 minor units for
every supported export until a new independently approved operational policy
is effective and the explicit deployment gate is enabled. The QR generator
is separate from QR payment codes, printed Credit cards, other internal QR
products, watermarked free downloads and their fee rails; none are changed.
The supported tariffs are PNG, SVG, promotional PNG and promotional SVG.
Branded PNG/SVG use the corresponding existing PNG/SVG tariff while their
design format remains part of the QR configuration hash.

The authenticated quote uses the QR configuration digest and supported
format. It returns the exact USD minor-unit amount, policy revision and
existing entitlement state. The paid checkout compares this server quote
against its own authoritative terms; a changed rate must be reviewed again.
Old clients without a quote may only request the unchanged revision-zero
legacy $1 rate. Watermarked export never needs a valid paid quote.

An accepted new checkout pins original amount, currency, format and revision
in its unique owner/configuration purchase row before Stripe is called.
Provider session retries reuse the same persisted random attempt ID as the
Stripe idempotency key. If creation succeeded without a usable response or
bind acknowledgment, the pinned attempt and original price remain recoverable.
An unresolved session-less attempt older than 23 hours fails closed for
reconciliation rather than risking a new charge outside Stripe idempotency
retention. Existing verified expired/unpaid sessions may rotate to a new
attempt at that same pinned original price. Unknown provider failures,
complete/unpaid sessions and mismatched evidence never create replacement
sessions. Paid purchases retain their original session, intent and amount,
and need no new checkout for that entitlement.

Confirmation requires the stored current session ID, the provider's exact
product/user/configuration/format metadata, payment mode, currency, total,
paid state and payment intent. New attempts also bind the immutable policy
revision and attempt identity in provider metadata. Historical legacy
sessions retain their original pre-migration metadata contract. No new
refund initiation or provider-refund reconciliation is introduced here.
Any future refund workflow must use the original stored charge/provider
evidence and must not recalculate an old payment with the current tariff.

Verification: existing Express route tests use simulated provider sessions;
the SQL test applies both real migrations to an isolated PostgreSQL WASM
database with synthetic identities, independently proving legacy row survival,
actual new policy reads and immutable purchase state. Mounted QR Studio browser
test verifies real PNG/SVG exports and branded SVG server-quote mapping and
exact checkout body. No external provider calls, activation or real funds.
