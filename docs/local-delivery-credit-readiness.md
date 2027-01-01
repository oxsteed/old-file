# Local Delivery — Credit tender readiness, not collection

Current courier jobs collect an independent USD card charge. The existing `localDeliveryPaymentService` writes the exact Stripe capture into immutable `platform_ledger`; `localDeliveryFunding` requires matching job, payer, amount, provider intent, charge and current refund evidence before dispatch. Driver compensation/transfer and committed refund handling are also specific to this existing contract.

Credit supports the separately enrolled participant type `delivery_merchant` and a `delivery` surface grant. That vocabulary doesn't establish a courier settlement rail. The shared spend adapter does not define a Delivery mode, and its normal purchase credits a partner payable, not the courier's Stripe collection or approved driver settlement. A source goods/food/rental payment never satisfies this separate obligation.

The new default-off `GET /api/delivery/jobs/:id/credit-readiness` checks only the signed-in job owner's exact still-payable base courier obligation, not extras or a different payer's wallet. It excludes all existing payment rows (even cancelled or failed rows, so provider recovery cannot race a new tender), requires an immutable accepted quote with matching USD amount, and revalidates the linked source before examining Credit terms.

Operational readiness checks use a specifically configured active `delivery_merchant` (no arbitrary business, food/order seller or default participant), existing fresh Didit participant verification and explicit surface grants on participant and agreement. The existing Credit rail/freeze, agreement/entitlement/geographic, customer identity, spend limits and spendable wallet balance are checked; both US route ends must match the agreement. Postal-code-scoped agreements fail closed where exact courier ZIP evidence isn't available. Participant caps also consider existing posted purchases and active holds/deposit reserves, including across earlier agreements.

This is a read-only assessment under the same delivery-job lock as card checkout. No payment, hold, capture, release, refund, journal, dispatch, or provider call is performed. Responses contain only the exact courier amount (if verified), currency, a bounded reason code and false availability/authorization/charge booleans; participant/agreement/account IDs and wallet balances are not returned. A successful readiness assessment still returns `delivery_credit_settlement_contract_required`, never permission to debit. The existing explicit credit/cash-on-delivery card-checkout rejection is unchanged.

Optional readiness configuration, **not activation**:
- Backend `DELIVERY_CREDIT_READINESS_ENABLED=true`, `FEATURE_PAYMENTS_ENABLED=true`.
- Backend `DELIVERY_CREDIT_MERCHANT_PARTICIPANT_ID`: exact already enrolled `delivery_merchant` UUID. No example live identifier, implicit participant, or automatic enrollment.
- Frontend `VITE_DELIVERY_CREDIT_READINESS_ENABLED=true`; the owner must explicitly request the readiness check. Card remains the separate existing payable route.

A true Credit tender requires an approved financial contract and actual implementation covering immutable accepted courier tender, customer liability reservation/release, exact capture when authorized, isolated delivery merchant payable and driver compensation funding/settlement, partial/cumulative refunds to the original payer, disputes, reporting/receipts, and strict exclusivity with Stripe. Only then can the existing dispatch funding proof be extended to real canonical Credit journals; never populate a fabricated Stripe intent/charge or treat a wallet balance as payment.

No schema or registry change. No live funds, provider activity or production activation.
