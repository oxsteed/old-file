# Dedicated graphical Credit customer pad

This is a local, separately managed customer device, not a page for a merchant's browser. It is a software reference for the printed Credit card counter, not an attestation of hardware security. Use a dedicated OS account and private screen and keypad. Keep the cashier's account, browser, screen sharing, browser extensions, remote-control tools, autofill and diagnostics away from the pad.

Use the same per-terminal secret provisioning as the printed Credit CLI documented in [credit-print-edition.md](credit-print-edition.md). Configure the following through the private process supervisor, not interactive command history or public browser configuration:

- `PAD_ORIGIN`: HTTPS origin of the Credit API; no path, userinfo or redirect.
- `PAD_TERMINAL`: configured terminal identifier.
- `PAD_TOKEN`: the dedicated unique random token, retained only in the local process. Its SHA-256 digest is configured as the terminal's pad hash.
- `PAD_QUEUE`: absolute, private directory owned by the pad OS user, permissions 0700.
- `PAD_VERIFY_PUBLIC_KEY`: pinned Verify public PEM required to display the deferred reservation option and verify its signed tickets. Omitting it leaves the normal online payment flow available.
- `PAD_LANGUAGE`: en, ht, fr, es or ar. The graphical interface supports right-to-left Arabic.
- `PAD_GUI_PORT`: optional local port (default 8765).

Start the process:

```sh
node server/scripts/printed-credit-pad-gui.cjs
```

Open the printed loopback URL on that dedicated device. The service binds to 127.0.0.1 only, rejects non-local hosts, cross-origin requests and incorrect per-process page authorization, and sends no browser cookies, upstream credentials, PIN, or signed reservation ticket to the page. The graphical keypad and keyboard input are masked; the PIN is held briefly in process memory only for the customer's explicit online request. No PIN, card QR, portrait, or browser storage is written. Do not run multiple pad processes or the CLI against the same queue directory.

Use the **Private device setup** panel before a customer interaction to verify current paired merchant access, private queue readability/writability, reserve configuration and local masked test input. Only the displayed synthetic test code is appropriate. No test payment or PIN is sent, and no pending record is deleted. A successful check is not hardware attestation or a promise of payment. See the [device calibration guide](credit-print-edition.md#device-setup-without-money).

1. Scan the sale reference displayed by the cashier after the in-person photo match. Review the merchant, currency, amount and masked card.
2. Explicitly confirm the terms, choose immediate online payment or a reservation, and enter the paper PIN in private. A reservation is an online hold with explicit consent to collect automatically; it does not indicate a paid sale.
3. If a response is uncertain, keep the same sale reference and check the status. Do not scan a second sale for the same purchase. The private queue records only the exact sale terms and authorized operation before the request. A lost approval response can be reviewed without the PIN. The pad never automatically re-enters a PIN or creates a new reservation.
4. If a reservation was accepted, the pad stores the signed ticket privately and automatically reviews and captures it on reconnect and every ten seconds while running, always using the existing sale/terminal identifiers. A lost reservation response can recover the same signed ticket from the server. Repeated or concurrent reconciliation is serialized locally and remains subject to canonical server idempotency, reservation caps and expiry. A fully disconnected device cannot obtain a new authorization.
5. The screen says paid only after the online service returns the matching posted receipt (with transaction ID and payment timestamp), not merely after a hold, locally queued ticket, or timeout. A declined or expired attempt is not paid. The authoritative server receipt and existing hold expiry/reconciliation workflow remain the source of truth.
6. Finish the customer interaction to clear displayed data and start a new customer. An unresolved approval must be reconciled by the same sale reference before resetting. The dedicated pad may continue reconciling prior explicitly authorized reservations in the background. If a device restarts, scan the existing sale reference to recover the receipt; the queue survives the restart. Do not remove pending entries manually or infer failure from an offline status.

The queue stores private sale identifiers and amount/currency/merchant terms and, for reservations, the signed ticket; each file is mode 0600 with atomic replacement. Protect this directory and any backups. Failed or unverifiable pending items remain queued; no new debit is attempted without matching canonical receipt and verified authorization.

## Receipt recovery

Both pad clients compare the terminal, sale, edition, merchant, currency and amount with the pending intent. A paid receipt requires a posted transaction reference and time. An external return may have no counter-issued refund ID. The pad checks the canonical refund total and merchant net, then shows a partial or complete return. A reconciliation warning leaves the intent pending. Check that sale with support before retrying. The graphical pad refuses a second PIN while an earlier authorization remains unresolved.

A reservation also needs a configured limit for the settlement currency. The pad checks the ticket amount again on review. The server enforces the rolling limit when it places the hold.

## Isolated verification

- `node --test server/scripts/printed-credit-pad-gui.test.cjs`: 5 tests passed, using real Ed25519 signatures and synthetic payment adapter, including lost reservation response, restart, reconnection, duplicate synchronization, uncertain online approval, invalid ticket, loopback origin protection and HTTPS headers.
- `cd client && node --test scripts/printedCreditPad.browser-check.cjs`: 1 mounted real Chromium test passed at 320px with a synthetic transport and actual local service. It checks exact amount confirmation, masked PIN, zero browser storage, no paid status before online receipt, reconnect capture exactly once, no PIN persisted and a clean next-customer screen.

No real Credit money moved. Physical isolation, accessibility, scanner behavior, secure operating-system provisioning, supervisor restart and production rail approvals remain pre-launch checks. Integrate with the disposable Credit environment and actual terminal/payment API before enabling real use.
