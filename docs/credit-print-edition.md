# OxSteed Credit printed cards

The printed card spends from an existing personal Credit wallet. A holder can choose a local Station to print and hand it over without a shipping address. OxSteed Mail, shipping, cash-out, automatic FX and external card networks are outside this workflow. No database, account, hardware or production feature was activated while preparing this branch.

## Customer and Station

1. In `/oxsteed-credit/cards`, use a funded wallet and an active virtual or physical card. Choosing a virtual card avoids shipping. The holder must have an eligible wallet role and an active verified person identity at tier 1 or higher. The first name on the sheet comes from this identity. An existing account is required. A customer without a phone can sign in on a private customer device and sign out after activation. The Station operator uses a separate account. The [assisted Station flow](credit-print-assisted.md) records independently authenticated holder consent for enrollment or a lost-card replacement; the operator cannot manage the wallet or PIN.
2. Open **Printed Credit card**, choose the card and an independent Station, consent to the portrait, select the printing location, and complete password or authenticator verification. The server normalizes the photo, removes metadata, and encrypts it with the first name using the identity key and row binding. No biometric template is used.
3. At `/oxsteed-credit/cashback-stations`, the active Station owner checks the person, identity document and submitted photo in person. Rejecting the request removes the portrait. A holder cannot approve their own portrait.
4. After approval, the chosen printer signs in again for the print action. Print at 100%, check scan quality, cut and fold. Pass the eight-digit handover code separately. Regenerating before pickup invalidates the previous version and handover code. The QR carries a signed edition reference, version, expiry, issuer and purpose. It contains no PIN, balance, name or reusable wallet credential.
5. The holder confirms receipt privately with the code, account verification and a separate six-to-eight-digit paper PIN. An active card cannot be printed again. Revoke all copies before replacing a lost or damaged card. Revoke also clears the stored portrait and paper PIN hash. The underlying card's frozen, expired or retired status blocks new spends. A printed edition lasts at most one year.

Both issue paths require an active Station with training and identity verification on record and an eligible owner. Before printing or activating an approved edition, the server rechecks that the original reviewer still operates the Station. If the operator changes or the Station closes, the holder can revoke the unactivated edition and request another review. Already active cards continue to use their own wallet and identity checks.

## Merchant and payment

At `/qr-payments`, open the printed card counter. Choose the assigned terminal, select the wallet currency, enter the price, then scan the open QR with a supported camera or keyboard-style reader. A merchant compares the live person with the paper and the server photo. Mismatch ends the attempt. An ordinary sale expires after three minutes. A scan cannot debit the wallet.

After a match the customer checks the merchant and amount, then approves privately from **Sales and receipts** in their own account or on a separate managed PIN pad. The cashier never enters customer PIN digits. After five wrong attempts the edition locks for 30 minutes. The API pins the sale ID, printed edition, terminal, cashier, merchant, participant, currency and amount. A retry with the same sale ID reuses the result. Treat timeouts as unknown until the receipt is recovered. Never start a second sale to resolve an uncertain payment.

The counter shows **Paid** after a matching posted Credit journal transaction commits. It uses the existing partner payable. Receipt history is limited to the latest 100 entries. Enter the sale reference to recover an older receipt. Authorized cashiers can refund a full sale once after reauthentication. Customers can open an existing Credit dispute with the transaction ID. Shift reports total payments and returns separately by currency and event time over a half-open range of at most 31 days. These are terminal reports. Independent back-office adjustments and dispute awards still require ledger reconciliation.

## Configuration for isolated verification

- Run all five ordered `credit_print_*` migrations, beginning at `20261231184527_credit_print_edition.sql` through the normal runner in a disposable Credit environment. Use the existing encryption keyring for the identity purpose and Verify's Ed25519 signing configuration. The pad uses only the public key. Keep secrets outside source, analytics, request logs and client bundles.
- `OXSTEED_PRINT_CREDIT_ENABLED` defaults off. Set it to `true` only in the target test environment. Existing rail, freeze, access registry, country, identity, card and agreement policies still apply. Enable the QR Credit test feature with `QR_CREDIT_ENABLED` and registry access for `qrCredit`. The assigned cashier requires wallet access and an active, verified QR merchant with a current agreement allowing the QR surface and sale type. The holder needs wallet access. Confirm currency availability under `OXSTEED_CREDIT_SUPPORTED_CURRENCIES` if configured. Wallet, terminal sale and participant settlement currency must match.
- Manage terminal registration, pairing, rotation and permanent revocation in the authorized **Admin Credit Cards > Printed Credit terminals** section with fresh reauthentication. A legacy deployment-configured terminal can be adopted. A durable revocation masks the matching legacy ID and cannot resurrect through configuration. Revoking a terminal is not a refund or hold release. Alternatively, configure `OXSTEED_PRINT_TERMINALS` as a JSON array. Each entry binds a unique terminal to a named cashier who is the merchant user, business owner or active business member. Use a distinct entry per cashier. `refund` is opt-in. Omitting `padHash` disables pairing. Omitting `reserve` disables deferred collection. Caps use minor currency units. The following IDs and limits are synthetic examples only.

```json
[{
  "id": "demo-counter",
  "name": "Example merchant",
  "cashierId": "11111111-1111-4111-8111-111111111111",
  "participantId": "22222222-2222-4222-8222-222222222222",
  "refund": false,
  "reserve": {"HTG": {"ticket": 10000, "day": 50000}}
}]
```

- The existing restaurant kiosk keeps its own device and store checks. HTG additionally requires `OXSTEED_CREDIT_KIOSK_HTG=true` and the paired `OXSTEED_CREDIT_CHECKOUT_KIOSK_ID`. Ordinary merchant-pay QR link creation has a separate `QR_HTG_CREATION_ENABLED` opt-in. Validate provider support and accounting before enabling that distinct channel. Neither switch is needed to scan a printed card.
- Disable printed routes to stop the pilot. Drain or reconcile reservations first. Preserve ledger and audit history. Revoke a managed pad using the authorized admin interface, or permanently revoke its terminal ID; never paste the secret into the admin browser. Rotate secrets if a device is lost. Keep printer spools, managed pad queues and browser sessions private.

## Separate customer pad

The dedicated [graphical pad](credit-graphical-pad.md) provides a private masked keypad with explicit exact-amount consent, a durable restricted reconciliation queue and automatic recovery/capture of previously authorized reservations on reconnect. It runs on an independently controlled device; the merchant browser never receives the terminal secret or PIN. A terminal can still run the CLI reference below. The graphical browser and service tests use synthetic payment responses and real signed tickets; physical hardware and live funds remain outside software verification.

Use a dedicated, privately controlled POSIX terminal with a screen, keyboard or scanner, private input, current Node.js and HTTPS access to the API. The CLI is a reference client and does not attest hardware. Provide the process with `PAD_ORIGIN`, `PAD_TERMINAL`, `PAD_LANGUAGE` (en, ht, fr, es, ar) and a unique secret `PAD_TOKEN` generated from at least 32 random bytes encoded as unpadded base64url. Store the lowercase SHA-256 hex digest of that token string as the terminal's `padHash` server-side. Never put the token in a cashier browser or command argument. The pad presents its own header and no session cookie or bearer authorization. The feature gate checks the paired cashier's access only on the exact paired-pad review, approve, reserve, capture and read-only readiness routes.

Run from the repository root. Scan the sale reference shown after the photo check. The pad displays merchant, price, currency and masked card. Confirm and enter the PIN privately.

| Command | Behavior |
| --- | --- |
| `node server/scripts/printed-credit-pad.cjs pay` | Approve and post online. |
| `node server/scripts/printed-credit-pad.cjs status` | Recover status after interruption. |
| `node server/scripts/printed-credit-pad.cjs reserve` | Obtain online approval, place a hold, verify and queue the signed ticket. Repeat with the same reference to recover a lost response before expiry. |
| `node server/scripts/printed-credit-pad.cjs sync` | Recheck status and submit outstanding authorized tickets. Retry with the same IDs after uncertain responses. |

For deferred collection, configure `PAD_QUEUE` as a private absolute directory owned by the pad user with mode 0700, and `PAD_VERIFY_PUBLIC_KEY` as a file path to the pinned Verify public PEM. Run sync on reconnect before the 15-minute deadline. A ticket is valid for one terminal and one exact sale. The server checks ticket and rolling 24-hour caps. Cancellation releases the hold. The regular Credit hold expiry worker handles abandoned holds. The local queue excludes the QR scan, portrait and PIN. Reconcile any terminal error against the receipt and hold before handing over merchandise.

A fully disconnected checkout can save a price draft in the current browser tab only. Reconnect to scan and authorize. A reservation is pending until online capture posts. There is no offline debit or automatic guarantee of payment.

## Device setup without money

In the printed card, Station or merchant desk, open **Printer and scanner
calibration**. The deliberately noncredential test QR is comparable in size to
the card QR; print the test sheet at 100% and measure its 50 mm line. Use the
actual camera, keyboard-style reader or local photo decoder to read the printed
test QR. The real sale scanner rejects this test marker. A local successful read
does not certify the printer, paper durability or device security. The test
never requests a card, balance or customer PIN.

On the independently managed graphical customer pad, use **Private device
setup** before a customer interaction. Its explicit device check verifies the
current pairing, merchant binding and QR/wallet feature access through the same
sessionless paired-pad authentication. It sends no sale reference or PIN and
cannot post, hold or capture money. A local queue probe checks ownership,
permissions, pending record readability and private temporary file read/write
without altering any pending sale. The count is not payment confirmation.
The masked input check accepts only synthetic test code 102938 locally; do not
enter a real PIN. A configured reserve policy and loaded Ed25519 public key are
prerequisites, not proof of a future reservation or signature. If pairing cannot
be verified, reconnect or ask the authorized terminal administrator to review
configuration; never copy the secret into the cashier browser. If the queue
check fails, preserve the records and reconcile through the authoritative sale
references with authorized support. Do not delete the queue to force a pass.

The merchant activity notice worker intentionally uses only the existing
preference-aware in-app Credit notification type, with durable retry and
deduplication. This setup check does not call or certify external email, push or
payment providers. Independent provider approval and actual device/Station
acceptance remain launch gates.

### Authenticated workspace continuity

The authenticated Credit cards, wallet, statement and transaction receipt
workspaces are keyed by the current authenticated user, role and session
epoch. A session change removes old card credentials, account data, pending
forms, statement downloads and receipt print access. Late requests cannot
initiate follow-up wallet reads or notify the successor account. An ambiguous
session on a protected route retains its recovery action rather than treating
the visitor as signed out.

Mounted Chromium regression tests use explicitly synthetic principals and
isolated transport, including actual protected Cards → Mail → Cards route
navigation on a 320 px Arabic screen; delayed card issuance and wallet reads;
same-user role switch; delayed PDF download; and same-path receipt account
change. Existing device calibration, PIN-pad, refund and reconciliation tests
remain separate. These tests do not authenticate real people, move money,
exercise real providers or certify physical devices.

## Verification record

Source review and an isolated JavaScript harness exercised 18 checks against the branch. They cover eight sale and reservation cases, three issuance and replacement cases, one route-access case, three kiosk cases and three client cases. These used synthetic data, simulated service dependencies and test adapters. JavaScript parsing and a lightweight JSX structure check also ran. No live funds moved.

At the original seven-commit handoff, the local execution environment was unavailable for native Node, Jest, the client build and PostgreSQL. Continuation verification at source `126c4696af1a5c808246310830d1f6ac82bc3ae1`: 59 native Jest assertions passed across six suites (one optional PGlite test skipped), including native Ed25519; that skipped workflow passed separately under the disposable PGlite engine with `NODE_OPTIONS=--experimental-vm-modules`. The three focused client checks passed. The disposable PGlite ledger adapter is synthetic, not canonical ledger evidence. The new native signature test uses temporary keys. The optional database suite uses a disposable PGlite database, real migrations and a simulated ledger. Set `CREDIT_PRINT_PGLITE_MODULE` to the absolute installed PGlite module path in the isolated runner and `NODE_OPTIONS=--experimental-vm-modules` for Jest dynamic imports to include that suite. Run these commands next from the repository root.

```sh
(cd server && npm test -- creditPrint creditKioskCheckout qrPayments)
(cd client && node --test scripts/creditPrint.test.mjs && npm run build:ci)
```

Then use the repository's isolated Credit environment for integrated ledger and hold-worker verification. Test concurrent approvals, timeout after commit, revocation, paper replacement, forged tickets, cancellation during a network outage, expiry, refunds, disputes and closeout in both currencies. Check a physical print and scan, hidden PIN input, a queued restart and reconnect on managed hardware. Check all five locales on a narrow screen, including right-to-left layout. These remain pre-launch checks.
