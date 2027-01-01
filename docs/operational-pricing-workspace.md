# Operational pricing workspace
The price book is a bounded, versioned administrative control for existing operational charge paths. It contains:
- Local delivery: existing USD fare, service level, package and weight pricing; driver payout and quote validity. The separate canonical platform commission still applies.
- Retail shipping: existing continental US, Alaska and Hawaii checkout rates; no international fulfillment enablement. Old order and accepted tender amounts remain immutable.
- QR watermark-free export: exact existing USD charge by format, with pinned provider attempt and payment evidence; free watermarked export is unchanged.
- Restaurant reserve: reviewed USD purchase limits and fee, with durable pre-transfer quotes and exact independently attested funding proof; no new funding rail.
- Job cancellation: reviewable planning only. Changing actual collection requires a currency-safe fee snapshot and reconciliation of verified provider charges, not estimated provider costs.
Existing subscription and regional prices retain their canonical source. The related controls directory links the existing authority pages; it does not duplicate or activate new fees for other modules.

Administrative drafts require a super admin, fresh fee-configuration step-up, and independent review of the exact immutable revision. The service uses database time and rejects overlapping scheduled price intervals. Invalid/unknown rate fields or missing authoritative data fail closed. Lists and nonbinding previews are private and cannot charge, book, fund or activate a provider. The deployment release flag OXSTEED_OPERATIONAL_PRICING_ENABLED is off by default; no new active tariff is seeded. Reviewed, effective policies affect only new quotes after an authorized rollout. Accepted quotes and paid/committed ledger rows retain their own stored amount and terms. No real-world tariff, tax, payment provider, financial transaction, or release is authorized by this implementation.
