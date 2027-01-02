'use strict';
/**
 * Data classification registry (encryption hardening spec section 4).
 *
 * Every user-data table/column is classified S1 (secret: hash or never
 * store), S2 (sensitive PII: field-encrypt), S3 (personal: field-encrypt
 * unless a proven exception), or O1 (operational identifier: plaintext
 * only with a one-line justification). The checked-in registry
 * (dataClassificationRegistry.json) is generated from the migrations by
 * scripts/generateDataClassificationRegistry.js using the rules and
 * overrides below, and doubles as the privacy data map (purpose and
 * retention are recorded where known, "unknown" where not; nothing is
 * invented).
 *
 * Ratchet gate (scripts/verifyDataClassificationRegistry.js, CI):
 *   - a schema column missing from the registry fails the build
 *     (unclassified);
 *   - an S1/S2/S3 column whose protection is plaintext fails unless it is
 *     in the frozen baseline debt set with a phase tag (existing debt is
 *     named, new plaintext sensitive columns cannot land);
 *   - a new JSONB column fails until classified (JSONB key-path
 *     classification is the later JSONB phase; existing JSONB columns are
 *     inventoried with keyPathStatus "unclassified-pending-jsonb-phase",
 *     honestly, not silently passed).
 */
const { inventoryFromMigrations } = require('./schemaInventory');

/** Columns already field-encrypted through utils/encryption (Phase 1 v2). */
const ENCRYPTED_COLUMNS = new Set([
  'public.delivery_assignment_messages.body_encrypted',
  'public.marketplace_shipments.tracking_encrypted',
  'public.marketplace_shipments.pickup_code_encrypted',
  'public.marketplace_shipments.pickup_location_encrypted',
  'public.business_lead_notes.note_ciphertext',
  'public.users.totp_secret',
  'public.users.didit_session_payload_ciphertext',
  'public.verification_event_ledger.detail_ciphertext',
  'public.w9_records.tin_encrypted',
  'public.owner_payment_methods.payment_identifier_encrypted',
  'public.tool_rental_invoices.payment_identifier_encrypted',
  'public.display_pairings.pairing_token_encrypted',
  'public.restaurant_marketplace_webhook_receipts.payload_ciphertext',
  'public.business_webhooks.webhook_secret_encrypted',
  'careers_private.career_eeo_responses.ciphertext',
  'public.career_calendar_oauth_states.code_verifier_enc',
  'public.career_calendar_connections.access_token_enc',
  'public.career_calendar_connections.refresh_token_enc',
  'public.career_business_settings.checkr_account_ref',
  'public.credit_payout_destinations.encrypted_details',
  'public.oxsteed_credit_cards.credential_encrypted',
  'public.restaurant_accounting_integrations.credentials_ciphertext',
  'public.restaurant_gift_card_fulfillments.payload_ciphertext',
  'public.verify_embeddings.ciphertext',
  // Verify products (D-2513, D-2514): hosted provider URL and tenant
  // webhook signing secret are v2-envelope encrypted, bound to the
  // owning row; neither is ever read back by an endpoint.
  'public.verify_provider_sessions.hosted_url_ciphertext',
  'public.verify_tenants.webhook_secret_ciphertext',
  // Local Economy P1 (D-2499): ticket detail, appointment reason and
  // consent detail are field-encrypted (purpose identity, bound to the
  // resident user id); no plaintext health/utility narrative is stored.
  'public.le_tickets.detail_ciphertext',
  'public.le_appointments.reason_ciphertext',
  'public.le_consent_records.detail_ciphertext',
  // Local Economy P2 (D-2502/D-2503): milestone detail bound to the
  // resident, alert detail bound to its creator; both ciphertext only.
  'public.le_contract_milestones.detail_ciphertext',
  'public.le_emergency_alerts.detail_ciphertext',
  // Local Economy P3 (D-2520..D-2522): care needs, check-in detail and
  // partner review detail are ciphertext only.
  'public.le_care_plans.needs_ciphertext',
  'public.le_safety_checkins.detail_ciphertext',
  'public.le_partner_reviews.detail_ciphertext',
  // Local Economy remainder (D-2902/D-2903/D-2905): document title and
  // reference, referral reason and withdrawal dispute detail are
  // ciphertext only, bound to the resident.
  'public.le_documents.title_ciphertext',
  'public.le_documents.reference_ciphertext',
  'public.le_referrals.reason_ciphertext',
  'public.le_savings_withdrawals.dispute_detail_ciphertext',
  // Phase 2 checkpoint 2A (spec 6.5): writers encrypt, legacy plaintext
  // dual-reads until the plaintext sweeper reports zero remaining.
  'public.ccpa_data_exports.content',
  'public.mobile_push_tokens.token_encrypted',
  'public.business_integrations.auth_token',
  'public.business_integrations.auth_refresh_token',
  // Phase 2 identity-tax slice (D-2447).
  'public.businesses.ein_encrypted',
  // Phase 2 identity-tax slice (D-2507).
  'public.delivery_vehicles.plate_encrypted',
  'public.w9_records.signature_data_encrypted',
  'public.work_agreement_signatures.signature_data_encrypted',
  'public.work_agreement_change_orders.proposer_signature_data_encrypted',
  'public.work_agreement_change_orders.decider_signature_data_encrypted',
  'public.verify_identities.birth_year_encrypted',
  'public.property_vendors.license_number_encrypted',
  // Contact slice (D-2862).
  'public.booking_link_update_emails.email_encrypted',
  // Users contact leg 1 (D-3100): dual-written ciphertext, plaintext
  // dual-reads until leg 2.
  'public.users.email_encrypted',
  'public.users.phone_encrypted',
  'public.user_legacy_background_identity.background_check_report_id_encrypted',
  'public.user_legacy_background_identity.background_check_id_encrypted',
  // Phase2 background provider IDs, row-bound.
  'public.background_checks.checkr_candidate_id_encrypted',
  'public.background_checks.checkr_invitation_id_encrypted',
  'public.background_checks.checkr_report_id_encrypted',
  // Composite tenant + BIGSERIAL binding; dedicated owner rotation.
  'public.business_clients.address_line_encrypted',
]);

/**
 * Explicit overrides where name rules would misclassify. Format:
 * "schema.table.column": [class, protection, note]
 */
const OVERRIDES = {
  'public.business_message_reactions.message_id': ['O1','plaintext-justified','Opaque exact tenant-scoped team message row identifier; no message body.'],
  'public.business_message_reactions.user_id': ['O1','plaintext-justified','Opaque authorized team actor identifier; no name, contact or body content.'],
  'public.business_message_reactions.reaction': ['O1','plaintext-justified','Closed numeric reaction enum 1 through 6; no free text or message body.'],
  'public.business_message_reactions.created_at': ['O1','plaintext-justified','Operational timestamp recording a bounded team reaction.'],
  'public.business_appointments.currency_code': ['O1','plaintext-justified','Immutable ISO operating currency snapshot; unknown legacy currency remains null.'],
  'public.business_payout_deposits.currency_code': ['O1','plaintext-justified','Immutable ISO payout currency snapshot; unknown legacy currency remains null.'],
  'public.business_message_sync_queue.primary_message_id': ['O1','plaintext-justified','Opaque canonical message reference; no content or recipient details.'],
  'public.business_message_sync_queue.conversation_id': ['O1','plaintext-justified','Opaque tenant-scoped conversation reference.'],
  'public.business_message_sync_queue.business_id': ['O1','plaintext-justified','Opaque business scope reference.'],
  'public.business_message_sync_queue.queued_at': ['O1','plaintext-justified','Operational reconciliation scheduling timestamp.'],
  'public.business_invoices.create_request_id': ['O1','plaintext-justified','Opaque UUID for idempotent draft creation; not a bearer credential.'],
  'public.business_quotes.create_request_id': ['O1','plaintext-justified','Opaque UUID for idempotent draft creation; not a bearer credential.'],
  'public.business_invoices.create_request_digest': ['S1','hashed','SHA-256 immutable request equality evidence; not raw invoice terms or a bearer credential.'],
  'public.business_quotes.create_request_digest': ['S1','hashed','SHA-256 immutable request equality evidence; not raw quote terms or a bearer credential.'],
  // Platform SLA policy is a closed enum and bounded operational deadlines.
  // The administrative actor is recorded in the existing audit log only.
  'public.support_platform_sla_overrides.area': ['O1','plaintext-justified','Closed support department enum enforced by the table constraint; not customer content.'],
  'public.support_platform_sla_overrides.priority': ['O1','plaintext-justified','Closed support urgency enum enforced by the table constraint; not personal data.'],
  'public.delivery_assignment_messages.retention_document_id': ['O1','plaintext-justified','Opaque reviewed retention legal document reference; no message text.'],
  'public.delivery_assignment_messages.retention_document_version': ['O1','plaintext-justified','Immutable retention policy version metadata.'],
  'public.delivery_assignment_messages.retention_days': ['O1','plaintext-justified','Immutable retention period in days; operational policy metadata.'],
  'public.delivery_assignment_messages.retention_erased_at': ['O1','plaintext-justified','Timestamp of retention tombstone, contains no message text.'],
  'public.delivery_assignment_messages.binding_context': ['O1','plaintext-justified','Generated immutable cryptographic binding from exact opaque assignment, participant and request IDs; no message text.'],
  'public.marketplace_courier_manifests.lines': ['O1','plaintext-justified','Closed array of exact internal order line/product/variant IDs and positive integer quantities; SQL guard equates to persisted purchased lines, no names, addresses or user text.','classified-closed-merchandise-line-keys'],
  'public.marketplace_courier_manifests.manifest_hash': ['S1','hashed','SHA-256 equality evidence of exact immutable ordered line identifiers and quantities; not a bearer credential.'],
  'public.marketplace_courier_receipts.proof_id': ['O1','plaintext-justified','Opaque verified courier proof row identifier pinned to acknowledged receipt; no raw PIN, photo, recipient name or proof content.'],
  'public.procurement_courier_reconciliations.delivery_job_id': ['O1','plaintext-justified','Opaque exact bound courier job identifier; independent reconciliation, no address or proof content.'],
  'public.procurement_courier_reconciliations.delivery_order_id': ['O1','plaintext-justified','Opaque source procurement delivery record identifier; exact scoped evidence.'],
  'public.procurement_courier_reconciliations.allocation_id': ['O1','plaintext-justified','Opaque exact aggregate procurement allocation record identifier; prevents duplicate reconciliation.'],
  'public.procurement_courier_reconciliations.purchase_order_id': ['O1','plaintext-justified','Opaque immutable exact procurement order identity pinned before pickup; prevents reassignment to another PO.'],
  'public.procurement_courier_reconciliations.receipt_reconciled_at': ['O1','plaintext-justified','Immutable aggregate receiving-reconciliation timestamp pinned to the reviewed source revision; operational evidence.'],
  'public.procurement_courier_reconciliations.custody_id': ['O1','plaintext-justified','Opaque exact warehouse custody scope identifier, no customer data content.'],
  'public.procurement_courier_reconciliations.wms_order_id': ['O1','plaintext-justified','Opaque immutable canonical WMS outbound order identifier, not a package label.'],
  'public.procurement_courier_reconciliations.receipt_line_id': ['O1','plaintext-justified','Opaque immutable WMS receipt line identifier; no source narrative or contact.'],
  'public.procurement_courier_reconciliations.prepared_by': ['O1','plaintext-justified','Opaque authorized independent warehouse operator actor ID; immutable maker accountability.'],
  'public.procurement_courier_reconciliations.prepared_at': ['O1','plaintext-justified','System timestamp when staged WMS mapping was attested, operational audit evidence.'],
  'public.procurement_courier_reconciliations.reviewed_by': ['O1','plaintext-justified','Opaque distinct authorized super-admin reviewer actor ID for immutable reconciliation accountability.'],
  'public.procurement_courier_reconciliations.reviewed_at': ['O1','plaintext-justified','System timestamp of independent evidence review, operational audit evidence.'],
  'public.procurement_courier_reconciliations.ship_command_id': ['O1','plaintext-justified','Opaque immutable canonical WMS ship operation identifier; no product or address details.'],
  'public.procurement_courier_reconciliations.pin_proof_id': ['O1','plaintext-justified','Opaque exact verified courier PIN proof row identifier; no raw PIN, photo or proof content.'],
  'public.delivery_source_bindings.leg': ['O1','plaintext-justified','Database-constrained dispatch, outbound or return route leg; no user text.'],
  'public.marketplace_franchise_royalty_evidence.review_reason':['O1','plaintext-justified','Closed database-constrained royalty reconciliation reason enum; contains no address or free-text.'],
  'public.marketplace_return_allocation_orders.policy_key':['O1','plaintext-justified','Closed independently reviewed pricing-policy key; contains no personal narrative.'],
  'public.marketplace_sla_obligations.resolution':['O1','plaintext-justified','Database-constrained operational SLA closure enum, not case content.'],
  'public.marketplace_sla_obligations.stage':['O1','plaintext-justified','Database-constrained seller obligation stage enum, no customer text.'],
  'public.marketplace_sla_policies.approved_by':['O1','plaintext-justified','Opaque UUID reference to independent administrative policy reviewer.'],
  'public.marketplace_sla_policies.created_by':['O1','plaintext-justified','Opaque UUID reference to authorized administrative policy author.'],
  'public.hub_marketplace_orders.mail_box_id_snapshot':['O1','plaintext-justified','Pinned recipient-owned Mail Box row reference; no bearer credential, code or residence address, not projected to merchant.'],
  'public.hub_marketplace_orders.retail_bridge_id_snapshot':['O1','plaintext-justified','Pinned approved retail-to-Hub bridge row identifier; no user content.'],
  'public.marketplace_hub_variant_bridges.merchant_approved_by':['O1','plaintext-justified','Internal merchant approval actor FK for independently stocked variant bridge.'],
  'public.marketplace_hub_variant_bridges.ops_approved_by':['O1','plaintext-justified','Internal independent operations approval actor FK.'],
  'public.marketplace_hub_variant_bridges.revoked_by':['O1','plaintext-justified','Internal bridge revocation actor FK.'],

  'public.marketplace_order_items.variant_label_snapshot':['O1','plaintext-justified','Exact buyer-selected public catalog variant label, constrained to the existing catalog at order insertion.'],
  'public.marketplace_order_items.variant_sku_snapshot':['O1','plaintext-justified','Exact existing public catalog variant SKU, constrained at order insertion and immutable.'],
  'public.marketplace_return_receipt_lines.disposition':['O1','plaintext-justified','Database-constrained goods disposition enum; no personal narrative.'],
  'public.marketplace_return_receipts.received_by':['O1','plaintext-justified','Opaque UUID reference to authorized seller receiving actor; not personal content.'],
  'public.marketplace_shared_cart_checkouts.review_revision':['S1','hashed','SHA-256 canonical approved-review digest; original text is not copied into this field.'],
  'public.marketplace_shipments.client_key':['O1','plaintext-justified','Parcel mutation idempotency identifier; not an authentication credential.'],
  'public.marketplace_shipments.carrier':['O1','plaintext-justified','Carrier company label, scoped to parcel participants.'],
  'public.marketplace_shipments.method':['O1','plaintext-justified','Database-constrained shipping or pickup enum, not user content.'],
  'public.marketplace_shipments.pickup_location_encrypted':['S2','encrypted','Address-purpose v2 envelope bound to parcel ID; buyer and authorized seller only.'],
  'public.marketplace_shipments.tracking_encrypted':['S2','encrypted','Token-purpose v2 envelope bound to parcel ID; buyer and authorized seller only.'],
  'public.marketplace_shipments.created_by':['O1','plaintext-justified','Internal actor foreign key, no contact details.'],
  'public.marketplace_shipments.received_by':['O1','plaintext-justified','Internal receipt actor foreign key, no contact details.'],
  'public.marketplace_suborders.accepted_by':['O1','plaintext-justified','Internal accepting actor foreign key.'],
  'public.restaurant_credit_funding_submissions.reviewed_transfer_at': ['O1','plaintext-justified','Independently attested operational transfer timestamp, not evidence content or bank credentials.'],
  'public.restaurant_credit_funding_quotes.request_id': ['O1','plaintext-justified','Opaque idempotency UUID for an exact funding quote.'],
  'public.restaurant_credit_funding_quotes.operator_user_id': ['O1','plaintext-justified','Opaque authorized restaurant operator UUID reference, not contact or payment credentials.'],
  'public.pricing_operational_policies.approved_by': ['O1','plaintext-justified','Opaque independent pricing reviewer UUID reference.'],
  'public.pricing_operational_policies.created_by': ['O1','plaintext-justified','Opaque administrative author UUID reference.'],
  'public.pricing_operational_policies.revision': ['O1','plaintext-justified','Monotonic operational pricing revision.'],
  'public.pricing_operational_policies.terms': ['O1','plaintext-justified','Validated closed numeric operational pricing configuration; no customer or arbitrary payload.'],
  'public.pricing_operational_policies.policy_key': ['O1','plaintext-justified','Closed operational pricing service enum, not user content.'],
  // Haiti pilot worksheet: typed planning metadata only, never billing.
  'public.haiti_pilot_pricing_plans.service_key': ['O1','plaintext-justified','Closed pricing planning service enum; no customer or user content.'],
  'public.haiti_pilot_pricing_plans.min_value': ['O1','plaintext-justified','Bounded proposed price or basis-point lower range; not a live charge.'],
  'public.haiti_pilot_pricing_plans.max_value': ['O1','plaintext-justified','Bounded proposed price or basis-point upper range; not a live charge.'],
  'public.haiti_pilot_pricing_plans.revision': ['O1','plaintext-justified','Monotonic proposal revision, never a payment authorization.'],
  'public.haiti_pilot_pricing_plans.created_by': ['O1','plaintext-justified','Opaque UUID reference to the authorized administrative planning author.'],
  'public.haiti_pilot_pricing_plans.approved_by': ['O1','plaintext-justified','Opaque UUID reference to the independent administrative planning reviewer.'],
  // Mail pricing review identities are operational admin references only.
  'public.mail_shared_rate_drafts.created_by': ['O1','plaintext-justified','UUID reference to the authorized administrative price-draft author, not user content.'],
  'public.mail_shared_rate_drafts.approved_by': ['O1','plaintext-justified','UUID reference to the independent administrative price approver, not user content.'],
  'public.mail_haiti_pilot_drafts.created_by': ['O1','plaintext-justified','UUID reference to the authorized administrative pilot-proposal author, not user content.'],
  'public.mail_haiti_pilot_drafts.approved_by': ['O1','plaintext-justified','UUID reference to the independent administrative planning reviewer, not user content.'],
  // Explicit overseas settlement policy and signed reconciliation events.
  'public.oxsteed_mail_payment_events.event_key': ['O1','plaintext-justified','Carrier-scoped opaque UUID event identity used for replay protection; not provider account credentials.'],
  'public.oxsteed_mail_settlement_policies.approved_by': ['O1','plaintext-justified','UUID reference to independently authorized admin settlement-policy approver.'],
  'public.oxsteed_mail_settlement_policies.mode': ['O1','plaintext-justified','Closed settlement mode enum (Credit or signed external evidence), not a funded state.'],
  'public.oxsteed_mail_settlement_policies.revision': ['O1','plaintext-justified','Positive version of approved carrier policy pinned to exact quote.'],
  // Exact split checkout, independently reviewed fee-preview policy and
  // physical supplier lot provenance. No contact content or actual fee is stored.
  'public.hub_marketplace_checkout_group_items.position': ['O1','plaintext-justified','Bounded display/order position for independent child order intents (1–12).'],
  'public.hub_marketplace_checkout_groups.item_count': ['O1','plaintext-justified','Bounded count of distinct order intents, not person or payment credentials.'],
  'public.hub_marketplace_checkout_groups.split_mode': ['O1','plaintext-justified','Closed per-listing split-order mode; no group payment authorization.'],
  'public.hub_merchant_fee_proposals.decided_by': ['O1','plaintext-justified','UUID reference to authenticated merchant acknowledging reviewed preview terms.'],
  'public.hub_merchant_fee_proposals.decision': ['O1','plaintext-justified','Closed proposal-only acceptance/decline state; not authorization to debit.'],
  'public.hub_merchant_fee_proposals.fee_basis': ['O1','plaintext-justified','Closed calculation basis for hypothetical merchant fee preview.'],
  'public.hub_merchant_fee_proposals.offered_by': ['O1','plaintext-justified','UUID reference to independent authorized fee-policy offer author.'],
  'public.hub_merchant_fee_proposals.rounding_mode': ['O1','plaintext-justified','Closed exact integer fee preview rounding rule.'],
  'public.hub_merchant_fee_proposals.tax_treatment': ['O1','plaintext-justified','Closed explicitly approved fee preview tax-treatment enum.'],
  'public.hub_supplier_material_sources.lot': ['O1','plaintext-justified','Exact existing ASN/WMS physical product lot identifier, not an account or person.'],
  // Mail expansion: exact operational and field-encrypted schema review.
  'public.logistics_shipments.mail_destination_ciphertext': ["S2","encrypted","Recipient private destination, v2 envelope bound to shipment ID; only assigned driver and recipient can read."],
  'public.oxsteed_mail_assisted_sessions.purpose': ["O1","plaintext-justified","Closed validated Mail workflow state, event, purpose or policy value; no free-text or authorization secret."],
  'public.oxsteed_mail_assisted_sessions.revoked_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_business_batches.created_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_business_batches.intent': ["O1","plaintext-justified","Validated draft identifiers, closed parcel category, weights, amounts, currency and discrete schedule; no free-text or contacts.","reviewed-operational-only"],
  'public.oxsteed_mail_business_items.approval': ["O1","plaintext-justified","Exact approved amount, currency and non-bearer quote digest; no usable payment credential.","reviewed-operational-only"],
  'public.oxsteed_mail_business_items.approved_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_business_items.draft': ["O1","plaintext-justified","Validated opaque mailbox address, station ID, category, weight, currency, declared amount and service flags; no free-text or contacts.","reviewed-operational-only"],
  'public.oxsteed_mail_business_items.last_error': ["O1","plaintext-justified","Closed-pattern machine error code only; not error message or payload."],
  'public.oxsteed_mail_business_items.quote': ["O1","plaintext-justified","Canonical quote operational pricing, station directory projection, opaque sender ID, address revision and non-bearer quote digest.","reviewed-operational-only"],
  'public.oxsteed_mail_capabilities.approved_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_capabilities.capability_key': ["O1","plaintext-justified","Closed validated Mail workflow state, event, purpose or policy value; no free-text or authorization secret."],
  'public.oxsteed_mail_capability_events.capability_key': ["O1","plaintext-justified","Closed validated Mail workflow state, event, purpose or policy value; no free-text or authorization secret."],
  'public.oxsteed_mail_carrier_events.event_key': ["O1","plaintext-justified","UUID idempotency event identifier, not a signing key or secret."],
  'public.oxsteed_mail_carriers.approved_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_carriers.code': ["O1","plaintext-justified","Validated public carrier identifier used to select a separate server-held HMAC key; not a credential."],
  'public.oxsteed_mail_carriers.name': ["O1","plaintext-justified","Operations-approved carrier display name, business directory information."],
  'public.oxsteed_mail_customs_events.decision': ["O1","plaintext-justified","Closed validated Mail workflow state, event, purpose or policy value; no free-text or authorization secret."],
  'public.oxsteed_mail_customs_events.reference': ["O1","plaintext-justified","Opaque customs operations reference, constrained uppercase reference characters, no narrative or credentials."],
  'public.oxsteed_mail_delivery_preferences.destination_ciphertext': ["S2","encrypted","Private recipient coordinates and landmark, v2 envelope bound to mailbox ID."],
  'public.oxsteed_mail_delivery_routes.approved_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_delivery_routes.community_point_ciphertext': ["S2","encrypted","Private approved community delivery coordinates and landmark, v2 envelope bound to route ID."],
  'public.oxsteed_mail_delivery_routes.mode': ["O1","plaintext-justified","Closed validated Mail workflow state, event, purpose or policy value; no free-text or authorization secret."],
  'public.oxsteed_mail_digital_events.action': ["O1","plaintext-justified","Closed validated Mail workflow state, event, purpose or policy value; no free-text or authorization secret."],
  'public.oxsteed_mail_digital_scans.consent_version': ["O1","plaintext-justified","Closed validated Mail workflow state, event, purpose or policy value; no free-text or authorization secret."],
  'public.oxsteed_mail_digital_scans.encrypted_storage_key': ["O1","plaintext-justified","Random non-bearer locator of app-layer encrypted private object; generic signing and delivery are prohibited."],
  'public.oxsteed_mail_digital_scans.uploaded_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_forward_manifests.category': ["O1","plaintext-justified","Closed validated Mail workflow state, event, purpose or policy value; no free-text or authorization secret."],
  'public.oxsteed_mail_forward_manifests.customs_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_forward_manifests.customs_reference': ["O1","plaintext-justified","Opaque customs operations reference, constrained to uppercase reference characters, no narrative or credentials."],
  'public.oxsteed_mail_forward_manifests.request_key': ["O1","plaintext-justified","UUID idempotency request identifier, not an authorization credential."],
  'public.oxsteed_mail_forward_routes.approved_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_forward_routes.facility_address_ciphertext': ["S3","encrypted","Carrier facility address, v2 envelope bound to route ID; only authorized mailbox customer can read."],
  'public.oxsteed_mail_forward_routes.facility_name': ["O1","plaintext-justified","Operations-approved receiving facility display name, business directory information."],
  'public.oxsteed_mail_station_observations.observed_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_station_placements.placed_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_station_placements.release_reason': ["O1","plaintext-justified","Closed validated Mail workflow state, event, purpose or policy value; no free-text or authorization secret."],
  'public.oxsteed_mail_station_placements.released_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_station_proposals.decided_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_station_proposals.proposed_by': ["O1","plaintext-justified","Authenticated actor foreign key used to audit authorized operations, no direct personal content."],
  'public.oxsteed_mail_station_proposals.slot_codes': ["O1","plaintext-justified","Array of validated physical shelf labels, no recipient or content details.","reviewed-operational-only"],
  'public.oxsteed_mail_station_slots.code': ["O1","plaintext-justified","Validated physical station shelf label, not a recipient PIN or access credential."],

  // Owner-approved Hub metering, refundable deposit and physical disposition:
  // bounded policy states, existing UUID audit/line references, and only an evidence digest.
  'public.hub_meter_invoice_disputes.reason_code': ['O1','plaintext-justified','Closed invoice-dispute reason enum; no description or attachments.'],
  'public.hub_meter_invoices.issued_by': ['O1','plaintext-justified','UUID reference to authenticated invoice issuer for separation of duty.'],
  'public.hub_meter_policies.accepted_by': ['O1','plaintext-justified','UUID reference to exact consenting merchant owner; no free text.'],
  'public.hub_meter_policies.offered_by': ['O1','plaintext-justified','UUID reference to independently authorized rate-policy reviewer.'],
  'public.hub_meter_policies.tax_treatment': ['O1','plaintext-justified','Closed reviewed tax-treatment enum, not tax identity or source documents.'],
  'public.hub_quality_disposition_decisions.decision': ['O1','plaintext-justified','Closed disposition approval/rejection enum.'],
  'public.hub_quality_disposition_decisions.position_event': ['O1','plaintext-justified','UUID FK to immutable WMS position event; no location address or person details.'],
  'public.hub_quality_disposition_executions.position_event': ['O1','plaintext-justified','UUID FK to exact authorized prior WMS position event.'],
  'public.hub_quality_disposition_recheck_lines.check_code': ['O1','plaintext-justified','Bounded manufacturing QA checklist key tied to approved BOM.'],
  'public.hub_quality_disposition_rechecks.position_event': ['O1','plaintext-justified','UUID FK to immutable quarantine position event.'],
  'public.hub_rental_deposit_policies.approved_by': ['O1','plaintext-justified','UUID reference to independent authorized policy approver.'],
  'public.hub_rental_deposits.claimed_by': ['O1','plaintext-justified','UUID reference to accountable operator making scoped deposit claim.'],
  'public.hub_rental_deposits.evidence_sha256': ['S1','hashed','One-way SHA-256 digest of externally retained reviewed evidence; never raw evidence, access token, or proof of authenticity alone.'],
  'public.hub_rental_deposits.reviewed_evidence_sha256': ['S1','hashed','One-way digest bound to independently reviewed evidence; no raw evidence or access credential.'],
  'public.hub_rental_deposits.reason_code': ['O1','plaintext-justified','Closed deposit claim reason enum; no free text or raw evidence.'],
  'public.hub_rental_deposits.reviewed_by': ['O1','plaintext-justified','UUID reference to independent authenticated reviewer for adjudication.'],
  'public.hub_rental_deposits.settled_by': ['O1','plaintext-justified','UUID reference to separate authorized financial actor.'],
  // Operational Haiti Hub: bounded WMS identifiers, state and authorization references.
  'public.hub_commerce_sites.approved_by': ['O1','plaintext-justified','UUID FK to authenticated independent commerce site approver.'],
  'public.hub_marketplace_disputes.reason_code': ['O1','plaintext-justified','Closed operational dispute reason enum constrained in SQL; no free text.'],
  'public.hub_marketplace_disputes.reviewed_by': ['O1','plaintext-justified','UUID FK to authorized independent dispute reviewer.'],
  'public.hub_marketplace_disputes.refund_approved_by': ['O1','plaintext-justified','UUID FK to separate authorized financial refund approver.'],
  'public.hub_marketplace_dispatch_permits.action': ['O1','plaintext-justified','Closed server-defined exact dispatch action enum enforced by CHECK.'],
  'public.hub_marketplace_listings.lot': ['O1','plaintext-justified','Existing WMS product batch identifier for exact lot routing and traceability; no person or identity data.'],
  'public.hub_marketplace_orders.fee_bps': ['O1','plaintext-justified','Integer platform fee basis points, currently zero-only pending approved fee settlement policy.'],
  'public.hub_marketplace_orders.package_code': ['O1','plaintext-justified','Canonical package inventory tracking label for exact custody transfer; not a person or account identifier.'],
  'public.hub_marketplace_orders.tax_snapshot': ['O1','plaintext-justified','Server-generated checkout tax computation: country/state jurisdiction codes, rate, amounts, funding source enums, flags and line amount bases only; no address or user content.','closed-checkout-tax-computation'],
  'public.hub_marketplace_shelves.shelf_code': ['O1','plaintext-justified','Bounded Station shelf location label assigned by authorized clerk for physical custody, not identity or address data.'],
  'public.hub_ops_commands.outcome': ['O1','plaintext-justified','Closed operational command result/state enum constrained in SQL; no raw error or user payload.'],
  'public.hub_marketplace_orders.quantity': ['O1','plaintext-justified','Bounded count of physical items ordered.'],
  'public.hub_ops_onboarding.approved_by': ['O1','plaintext-justified','UUID reference to authenticated approval actor for operational audit.'],
  'public.hub_ops_onboarding.requested_by': ['O1','plaintext-justified','UUID reference to authenticated request actor for operational audit.'],
  'public.hub_ops_quality_dispositions.disposition': ['O1','plaintext-justified','Closed operational quality disposition enum; no free text.'],
  'public.hub_ops_sites.approved_by': ['O1','plaintext-justified','UUID reference to authenticated site approval actor for operational audit.'],
  'public.wms_assembly_bom_approvals.approved_by': ['O1','plaintext-justified','UUID reference to independent assembly approval actor.'],
  'public.wms_assembly_bom_checks.check_code': ['O1','plaintext-justified','Constrained manufacturing QA checklist code, not user identity or comments.'],
  'public.wms_assembly_bom_drafts.actor_mode': ['O1','plaintext-justified','Closed merchant or operator authority enum.'],
  'public.wms_assembly_bom_drafts.authored_by': ['O1','plaintext-justified','UUID reference to authenticated BOM author for separation-of-duty checks.'],
  'public.wms_assembly_grants.actor_mode': ['O1','plaintext-justified','Closed merchant or operator authority enum.'],
  'public.wms_assembly_plan_inputs.position_event': ['O1','plaintext-justified','UUID FK to immutable WMS movement event for exact stock-position control.'],
  'public.wms_assembly_quality_checks.check_code': ['O1','plaintext-justified','Constrained manufacturing checklist code; operational QA test identifier, not comments.'],
  'public.wms_assembly_quality_releases.destination_bin': ['O1','plaintext-justified','UUID FK to destination stock bin for custody control.'],
  'public.wms_assembly_quality_releases.position_event': ['O1','plaintext-justified','UUID FK to immutable WMS movement event for exact position authorization.'],
  'public.wms_capacity_rate_terms.created_by': ['O1','plaintext-justified','UUID reference to authorized rate-term creator.'],
  'public.wms_capacity_reservations.slot': ['O1','plaintext-justified','Generated half-open operational time range; stores no personal content.'],
  'public.wms_commerce_order_holds.lot': ['O1','plaintext-justified','Constrained WMS product batch code for exact lot allocation; not an identity identifier.'],
  'public.wms_commerce_order_holds.serial': ['O1','plaintext-justified','Constrained physical product serial code for exact stock allocation; not a personal ID.'],

  // Printed Credit: the portrait is encrypted and the paper PIN is a one-way hash.
  'public.credit_print_editions.profile_cipher': ['S2','encrypted','Consented identity portrait and holder first name in row-bound v2 identity envelope; encrypted handover hash removed upon activation, cleared on retirement.'],
  'public.credit_print_editions.reviewed_by': ['O1','plaintext-justified','Authenticated Station reviewer user UUID foreign key for audit provenance, never personal content or credential.'],
  'public.credit_print_editions.pin_hash': ['S1','hashed','Salted scrypt paper PIN verifier, never reusable plaintext.'],
  'public.credit_print_sales.merchant_name': ['O1','plaintext-justified','Configured public-facing merchant checkout label shown to the paying customer on the receipt; no customer identity.'],
  'public.credit_print_sales.approval_method': ['O1','plaintext-justified','Closed approval channel enum holder, pad, or offline_pad; no credential.'],
  'public.credit_print_terminals.merchant_name': ['O1','plaintext-justified','Public-facing checkout label displayed to the paying customer; no customer name or portrait.'],
  'public.credit_print_terminals.reserve_caps': ['O1','plaintext-justified','Validated HTG/USD per-ticket and rolling-day integer minor-unit limits; no user text or private data.','classified-closed-currency-limit-keys'],
  'public.credit_print_terminals.pad_hash': ['S1','hashed','SHA-256 of a high-entropy dedicated terminal pairing secret; raw secret never stored or returned.'],
  'public.credit_print_terminals.created_by': ['O1','plaintext-justified','Authorized administrator UUID foreign key needed for terminal registration audit.'],
  'public.credit_print_terminal_pad_digests.pad_hash': ['S1','hashed','Irreversible high-entropy pad credential digest tombstone prevents reuse; no raw secret.'],
  'public.credit_print_terminal_pad_digests.registered_at': ['O1','plaintext-justified','Operational registration timestamp needed for audit chronology.'],
  'public.credit_print_assisted_sessions.purpose': ['O1','plaintext-justified','Closed Station assistance workflow enum enrollment or lost_card; no user content.'],
  'public.credit_print_assisted_sessions.invitation_hash': ['S1','hashed','High-entropy one-use Station assistance invitation digest; separate private holder authentication still mandatory.'],
  'public.credit_print_assisted_sessions.revoked_by': ['O1','plaintext-justified','Authenticated revocation actor UUID foreign key for audit provenance.'],
  'public.credit_print_merchant_notices.lease_token': ['O1','plaintext-justified','Internal random lease fencing UUID for worker delivery; never a bearer credential or customer token.'],
  'public.credit_print_events.event': ['O1','plaintext-justified','Server-generated closed printed-card lifecycle or payment audit event name; no user text or credentials.'],
  'public.conversation_translate_prefs.translate_mode': ['O1','plaintext-justified','Closed display mode enum, not chat text or identity; needed to honor authenticated viewer settings.'],
  'public.oxsteed_mail_boxes.id': ['O1','plaintext-justified','Opaque random portable public parcel address; not a pickup code or authorization credential.'],
  'public.oxsteed_mail_boxes.user_id': ['O1','plaintext-justified','Private authenticated mailbox owner foreign key; never returned to sender.'],
  'public.oxsteed_mail_boxes.station_id': ['O1','plaintext-justified','Current chosen public Station ID, only used in authorized address and quote resolution.'],
  'public.oxsteed_mail_boxes.revision': ['O1','plaintext-justified','Monotonic public-address routing revision, no personal content.'],
  'public.oxsteed_mail_boxes.created_at': ['O1','plaintext-justified','Operational address creation time.'],
  'public.oxsteed_mail_boxes.updated_at': ['O1','plaintext-justified','Operational routing change time.'],
  'public.logistics_shipments.mail_box_id': ['O1','plaintext-justified','Private mailbox route lineage foreign key; raw mailbox ID excluded from shipment projections.'],
  'public.guest_inquiry_email_reminders.digest_batch_id': ['O1','plaintext-justified','Opaque stable per-recipient/inquiry digest delivery identity, no message content or bearer credential.'],
  'public.guest_inquiry_email_reminders.id': ['O1','plaintext-justified','Opaque random row identifier.'],
  'public.guest_inquiry_email_reminders.user_id': ['O1','plaintext-justified','Authenticated provider recipient foreign key.'],
  'public.guest_inquiry_email_reminders.session_id': ['O1','plaintext-justified','Guest inquiry foreign key, not guest access credential.'],
  'public.guest_inquiry_email_reminders.message_id': ['O1','plaintext-justified','Guest timeline message identifier, never contents.'],
  'public.guest_inquiry_email_reminders.event_key': ['O1','plaintext-justified','Server-generated notification event identifier from inquiry/message/recipient IDs only.'],
  'public.guest_inquiry_email_reminders.mentioned': ['O1','plaintext-justified','Boolean mention eligibility, no user content or name.'],
  'public.guest_inquiry_email_reminders.created_at': ['O1','plaintext-justified','Operational queue creation timestamp.'],
  'public.guest_inquiry_email_reminders.next_attempt_at': ['O1','plaintext-justified','Operational due timestamp.'],
  'public.guest_inquiry_email_reminders.attempts': ['O1','plaintext-justified','Operational retry count.'],
  'public.guest_inquiry_email_reminders.status': ['O1','plaintext-justified','Closed delivery status enum.'],
  'public.guest_inquiry_email_reminders.locked_at': ['O1','plaintext-justified','Operational worker lease time.'],
  'public.guest_inquiry_email_reminders.lease_token': ['O1','plaintext-justified','Server-internal random concurrency marker, not bearer credential.'],
  'public.guest_inquiry_viewer_prefs.user_id': ['O1','plaintext-justified','Authenticated recipient foreign key, scoped by guest inquiry authorization.'],
  'public.guest_inquiry_viewer_prefs.session_id': ['O1','plaintext-justified','Guest inquiry UUID foreign key, not a guest access credential.'],
  'public.guest_inquiry_viewer_prefs.target_language': ['O1','plaintext-justified','Closed translation target language code, no message contents.'],
  'public.guest_inquiry_viewer_prefs.translate_all': ['O1','plaintext-justified','Legacy-compatible display flag, needed for viewer preferences.'],
  'public.guest_inquiry_viewer_prefs.translate_mode': ['O1','plaintext-justified','Closed display mode enum, needed for viewer preference.'],
  'public.guest_inquiry_viewer_prefs.level': ['O1','plaintext-justified','Closed notification level enum, needed for delivery.'],
  'public.guest_inquiry_viewer_prefs.email_digest': ['O1','plaintext-justified','Boolean recipient email delivery preference.'],
  'public.guest_inquiry_viewer_prefs.updated_at': ['O1','plaintext-justified','Operational preference update timestamp.'],
  'public.bids.hire_provenance_id': ['O1','plaintext-justified','Internal random hire epoch UUID distinguishes new hire provenance from historical timestamp equality; no user content or credential.'],
  'public.bids.auto_rejected_hire_id': ['O1','plaintext-justified','Internal random hire epoch UUID identifies which hire auto-rejected an alternative; no bearer or user content.'],
  'public.restaurant_credit_funding_submissions.proof_storage_key': ['O1','plaintext-justified','Private random object locator bound to exact submission, restaurant and submitting actor; no file contents, user filename or bearer URL; reviewer-only signed download.'],
  'public.restaurant_credit_funding_submissions.proof_submitted_by': ['O1','plaintext-justified','Internal authenticated actor UUID for immutable funding proof provenance; no contact data.'],
  'public.restaurant_credit_funding_submissions.proof_content_hash': ['S1','hashed','Scope-bound SHA-256 of validated proof bytes for identical submission retries; no raw proof content.'],
  'public.pending_registrations.otp_delivery_claim': ['O1','plaintext-justified','Server-only random OTP delivery reservation UUID used for compare-and-set; never a user credential, OTP, bearer or authorization token.'],
  'public.clinic_mutation_receipts.kind': ['O1','plaintext-justified','Closed receipt operation kind, no clinical content.'],
  'public.clinic_mutation_receipts.request_hash': ['S3','hashed','Domain-separated keyed HMAC of idempotent clinic operation intent; no plaintext clinical input.'],
  'public.delivery_claim_expiry_notices.reference': ['O1','plaintext-justified','Opaque delivery reference needed for the durable release notification.'],
  'public.consulting_sessions_scheduled.reminder_attempt_lead': ['O1','plaintext-justified','Closed reminder timing class (1h or 24h).'],
  'public.career_background_check_attempts.offer_id':['O1','plaintext-justified','Internal offer reference for one background-check provider attempt; no report or credential.'],
  'public.career_background_check_attempts.attempt_id':['O1','plaintext-justified','Random opaque attempt identifier, not an authorization token.'],
  'public.career_background_check_attempts.created_at':['O1','plaintext-justified','Background check attempt reservation timestamp.'],
  'public.booking_link_update_emails.reminder_date':['O1','plaintext-justified','Date of a delivered visit reminder, scoped to the registered recipient email record.'],
  'public.career_messages.recipient_read_at': ['O1','plaintext-justified','Recipient-side read receipt timestamp for an already access-scoped conversation; no message content or credential.'],
  'public.goals.tier': ['O1','plaintext-justified','Closed goal horizon enum short/mid/long; no user content.'],
  'public.business_review_requests.channel': ['O1','plaintext-justified','Closed invitation delivery channel enum; no user content.'],
  'public.break_types.break_name_ciphertext': ['S3', 'encrypted', 'Tenant-configured free-text break label, row-bound authenticated v2 ciphertext; authorized settings readers only'],
  'public.support_shift_break_completions.result_ciphertext': ['S3', 'encrypted', 'Original completed shift retry snapshot including staff notes; authenticated ciphertext bound to break UUID'],
  'public.support_channel_deliveries.outbound_subject_ciphertext': ['S3', 'encrypted', 'Original customer-support email subject preserved for safe provider replay; authenticated ciphertext bound to delivery UUID'],

  // Public reference taxonomy and fixed operational enums only. See
  // docs/encryption-public-reference-classification-2026-12-31.md.
  'public.categories.category_group': ['O1', 'plaintext-justified', 'Static service taxonomy group seeded by 036; no member-specific category, runtime writer or private owner data.'],
  'public.categories.icon': ['O1', 'plaintext-justified', 'Static UI glyph identifier seeded by 019/036 and returned by public helper registration categories, not an upload locator.'],
  'public.categories.name': ['O1', 'plaintext-justified', 'Static service taxonomy display label seeded by 019/036 and returned by public helper registration categories, not a person name.'],
  'public.categories.slug': ['O1', 'plaintext-justified', 'Static taxonomy navigation slug seeded by 019/036 and returned by public helper registration categories, not an account slug.'],
  'public.credit_sanctions_list_sources.authority': ['O1', 'plaintext-justified', 'Seeded reference authority label in 20261027120000; source refresh only mutates health and active version fields, not subject evidence.'],
  'public.credit_sanctions_list_sources.display_name': ['O1', 'plaintext-justified', 'Seeded official-list or internal source display label in 20261027120000; not the name of a screened or designated person.'],
  'public.credit_sanctions_list_sources.format': ['O1', 'plaintext-justified', 'Closed six-format ingestion enum enforced by source table CHECK; no subject or private payload.'],
  'public.credit_sanctions_list_versions.ingested_via': ['O1', 'plaintext-justified', 'Closed fetch/file/custom provenance enum enforced by version table CHECK; does not expose uploaded content or a subject.'],
  'public.credit_sanctions_list_names.strength': ['O1', 'plaintext-justified', 'Closed strong/weak alias quality enum enforced by name table CHECK; actual name and screening association stay separately classified.'],
  'public.direct_catalog_categories.icon_key': ['O1', 'plaintext-justified', 'Catalog UI glyph allowlist normalized by Direct admin saveEntity and returned by public catalog, not an object key.'],
  'public.direct_catalog_tools.icon_key': ['O1', 'plaintext-justified', 'Catalog UI glyph allowlist normalized by Direct admin saveEntity and returned by public catalog, not an object key.'],
  'public.direct_catalog_services.available_days': ['O1', 'plaintext-justified', 'Catalog-level weekday list from fixed weekday normalizer in Direct admin saveEntity; legacy seeded schedule compatibility, not individual staff availability.'],
  'public.direct_catalog_tools.available_days': ['O1', 'plaintext-justified', 'Catalog-level weekday list from fixed weekday normalizer in Direct admin saveEntity; legacy seeded schedule compatibility, not individual staff availability.'],
  // Closed-drawer correction is restricted financial operation evidence. No
  // narrative, customer contact, provider credentials or raw receipt data.
  'public.restaurant_pos_late_cash_corrections.reason_code': ['O1','plaintext-justified','Closed manager attestation reason enum, not personal narrative.'],
  'public.restaurant_pos_late_cash_corrections.original_staff_user_id': ['O1','plaintext-justified','Historical accountable drawer actor UUID required to reconcile audited cash; no names or contact data.'],
  'public.restaurant_pos_late_cash_corrections.manager_user_id': ['O1','plaintext-justified','Historical authorizing manager UUID required by append-only financial audit.'],
  'public.restaurant_pos_late_cash_corrections.amount_cents': ['O1','plaintext-justified','Exact already-counted operational cash correction amount required for ledger aggregation and scope checks.'],
  'public.restaurant_pos_late_cash_corrections.counted_cents': ['O1','plaintext-justified','Original closed drawer aggregate counted cash amount, required to independently verify correction evidence.'],
  'public.restaurant_pos_late_cash_corrections.expected_cents': ['O1','plaintext-justified','Original closed drawer aggregate expected cash amount required to verify correction evidence.'],
  'public.restaurant_pos_late_cash_corrections.overage_cents': ['O1','plaintext-justified','Original closed drawer cash variance aggregate consumed by new correction records, not personal content.'],
  'public.restaurant_pos_late_cash_corrections.prior_corrections_cents': ['O1','plaintext-justified','Aggregate of earlier corrections under the original drawer lock, needed to prevent double use of counted cash.'],

  'public.consulting_sessions_scheduled.reminder_schedule_revision': ['O1', 'plaintext-justified', 'Schedule revision counter for reminder deduplication, no personal content.'],
  'public.quote_requests.calendar_schedule_revision': ['O1', 'plaintext-justified', 'Schedule revision counter for reminder deduplication, no personal content.'],
  'public.direct_calendar_reminder_deliveries.schedule_revision': ['O1', 'plaintext-justified', 'Schedule revision counter for reminder deduplication, no personal content.'],
  'public.calendar_notifications.delivered_channels': ['O1', 'plaintext-justified', 'Closed enum of successfully delivered notification channels, no personal content.'],
  'public.booking_requests.client_request_fingerprint': ['S3','hashed','SHA-256 of normalized creation intent and request UUID; actor-scoped replay equality only, no raw address or contact content.'],
  'public.tool_rentals_bookings.return_reschedule_proposal_id': ['O1','plaintext-justified','Random revision UUID for an existing booking return proposal; grants no authorization.'],
  'public.restaurant_media.upload_operation_digest':['S3','hashed','Restaurant and actor scoped operation digest, never a bearer token.'],
  'public.restaurant_media.upload_payload_digest':['S3','hashed','Operation-scoped file and normalized intent digest, no duplicated raw content.'],
  'public.shared_carts.conversation_operation_digest': ['S3','hashed','Actor/conversation/client-operation scoped SHA-256 for replay identity; never a bearer credential.'],
  'public.shared_carts.conversation_payload_digest': ['S3','hashed','Share operation bound normalized cart/recipient/permission/expiry hash for equality; no raw duplicate payload.'],
  'public.restaurant_training_assignments.current_attempt_id': ['O1','plaintext-justified','Opaque per-attempt UUID bound to assignment and authenticated learner.'],
  'public.restaurant_training_completions.client_attempt_id': ['O1','plaintext-justified','Opaque attempt UUID used for idempotent quiz submission; no additional learner answer data.'],
  'public.cart_approvals.review_revision': ['S3', 'hashed', 'SHA-256 review digest scoped to share and reviewing account over canonical purchasable items, quantity, stamped price and currency. No raw cart snapshot is duplicated.'],
  // Manual invoice proof-use receipts use a row-bound payout envelope. The
  // version is an operational PostgreSQL concurrency marker, not a credential.
  'public.business_invoice_payment_proof_uses.proof_ref_encrypted': ['S2', 'encrypted', 'v2 payout DEK envelope; bound to ledger ID, business and invoice; retained decrypt key required'],
  'public.business_invoice_payment_proof_uses.review_version': ['O1', 'plaintext-justified', 'Invoice row-version marker, compared only for concurrency; grants no authorization'],

  'public.payout_reconciliation_private.reconciliation_id': ['O1', 'plaintext-justified', 'Operational statement evidence FK; original retention, no bank reference or amount'],
  'public.payout_reconciliation_private.bank_reference_encrypted': ['S2', 'encrypted', 'Proof-only exact nullable statement reference; statement provenance and settlement owner parity unresolved, source OFF'],
  'public.payout_reconciliation_private.bank_amount_cents_encrypted': ['S2', 'encrypted', 'Proof-only exact signed bigint statement amount, no currency inference; statement provenance and settlement owner parity unresolved, source OFF'],
  'public.credit_card_shipping_address_private.card_id': ['O1', 'plaintext-justified', 'Operational physical card FK; inherits parent deletion and holds no address value'],
  'public.credit_card_shipping_address_private.shipping_address_encrypted': ['S2', 'encrypted', 'Source-disabled exact private physical card shipping JSONB address-purpose envelope, card and customer AAD; legacy source remains debt'],
  // Dock & Yard staged schema. Exact closed enums and operational resource
  // identifiers only; never store driver identity, address, contact, or notes.
  'public.dock_grants.mode': ['O1','plaintext-justified','Closed operator or carrier authorization role; no personal data.'],
  'public.dock_commands.action': ['O1','plaintext-justified','Closed publish, book, cancel, reschedule or reassign command enum.'],
  'public.dock_commands.fingerprint': ['S1','hashed','Fixed SHA-256 of the validated command body for scoped replay comparison; never stores the body or acts as a credential.'],
  'public.dock_facilities.zone': ['O1','plaintext-justified','Validated warehouse IANA time zone for operational scheduling, not a person location.'],
  'public.dock_doors.code': ['O1','plaintext-justified','Constrained warehouse door code, not a driver or vehicle identifier.'],
  'public.dock_resources.capabilities': ['O1','plaintext-justified','Closed operational equipment capability enum array.'],
  'public.dock_templates.code': ['O1','plaintext-justified','Constrained warehouse load-template code, not a personal identifier.'],
  'public.dock_templates.flow': ['O1','plaintext-justified','Closed inbound/outbound workflow enum.'],
  'public.dock_templates.needs': ['O1','plaintext-justified','Closed operational equipment requirement enum array.'],
  'public.dock_events.template': ['O1','plaintext-justified','Constrained template code, verified against plan/template composite foreign key.'],
  'public.dock_operational_events.stage': ['O1','plaintext-justified','Closed staged door assignment, at-door, service-start, completion and departure event enum; not a driver identity.'],
  'public.dock_yard_spots.code': ['O1','plaintext-justified','Constrained physical yard spot code, never a trailer or driver identifier.'],
  'public.dock_yard_events.stage': ['O1','plaintext-justified','Closed yard spot assignment, parked observation and cleared observation enum.'],
  'public.dock_driver_credentials.token_hash': ['S1','hashed','SHA-256 of 256-bit one-use opaque credential; no plaintext, no driver identity.'],
  'public.dock_driver_credential_end.disposition': ['O1','plaintext-justified','Closed revocation, replacement and untrusted arrival request disposition.'],
  // WMS staged schema: field-specific operational identifiers and constrained
  // enums. No free-text notes or legacy merchant SKU copies. Direct labels must
  // identify products, locations or containers, never a person.
  'public.wms_asn_lines.lot': ['O1', 'plaintext-justified', 'Optional wms_code manufacturer batch match for receipt traceability; no person or identity identifier.'],
  'public.wms_asns.code': ['O1', 'plaintext-justified', 'Warehouse-only wms_code inbound notice identifier, unique within custody; no carrier personal data.'],
  'public.wms_bins.aisle': ['O1', 'plaintext-justified', 'wms_code physical aisle identifier, required in scannable warehouse path.'],
  'public.wms_bins.bucket': ['O1', 'plaintext-justified', 'Closed receiving, stock or quarantine bin-use enum enforced by CHECK.'],
  'public.wms_bins.code': ['O1', 'plaintext-justified', 'wms_code bin identifier within physical warehouse path; operational scanner lookup.'],
  'public.wms_bins.rack': ['O1', 'plaintext-justified', 'wms_code physical rack identifier, required in scannable warehouse path.'],
  'public.wms_bins.zone_code': ['O1', 'plaintext-justified', 'wms_code warehouse zone identifier bound to matching zone and custody by composite FK.'],
  'public.wms_count_cancellations.reason': ['O1', 'plaintext-justified', 'Closed recount or interrupted enum enforced by CHECK; no narrative.'],
  'public.wms_counts.position_event': ['O1', 'plaintext-justified', 'UUID foreign key to immutable movement position; stale-scan token, not PII.'],
  'public.wms_items.barcode': ['O1', 'plaintext-justified', 'Code-constrained physical product barcode for scanning; no account, patient or identity identifiers.'],
  'public.wms_items.base_uom': ['O1', 'plaintext-justified', 'wms_code stock base unit identifier required for exact quantity conversion.'],
  'public.wms_items.sku': ['O1', 'plaintext-justified', 'Warehouse operational code; merchant alias derived only from variant UUID and DB-checked, house code regex-constrained. Never copies the legacy merchant SKU.'],
  'public.wms_lpns.code': ['O1', 'plaintext-justified', 'Unique wms_code physical container label for custody scanning; no personal identifier.'],
  'public.wms_lpns.container': ['O1', 'plaintext-justified', 'Closed pallet, tote or carton enum enforced by CHECK.'],
  'public.wms_movements.adjustment_line': ['O1', 'plaintext-justified', 'UUID component of composite FK to receipt line, container and custody; stock correction reference.'],
  'public.wms_movements.destination_bin': ['O1', 'plaintext-justified', 'UUID composite FK to destination bin within custody; physical location reference.'],
  'public.wms_movements.reason': ['O1', 'plaintext-justified', 'Closed movement-specific reason codes enforced by database triggers; no narrative.'],
  'public.wms_policies.stock_zone': ['O1', 'plaintext-justified', 'Nullable UUID composite FK to configured stock zone in custody.'],
  'public.wms_policies.strategy': ['O1', 'plaintext-justified', 'Closed FIFO, FEFO, LIFO or exact_lot strategy enum enforced by CHECK.'],
  'public.wms_receipt_lines.entered_quantity': ['O1', 'plaintext-justified', 'Decimal string constrained by regex and exact numeric conversion trigger, not free text.'],
  'public.wms_receipt_lines.lot': ['O1', 'plaintext-justified', 'wms_code product batch identifier for traceability and expiration allocation; not person or identity data.'],
  'public.wms_receipt_lines.serial': ['O1', 'plaintext-justified', 'wms_code physical product serial label, unique per tenant/client; no person, national ID or account identifier.'],
  'public.wms_receipt_lines.uom': ['O1', 'plaintext-justified', 'wms_code unit identifier validated against registered exact unit conversion.'],
  'public.wms_reconciliations.outcome': ['O1', 'plaintext-justified', 'Closed exact, short, over or mixed ASN reconciliation enum enforced by CHECK.'],
  'public.wms_uoms.code': ['O1', 'plaintext-justified', 'wms_code unit-of-measure identifier in immutable conversion table.'],
  'public.wms_zones.code': ['O1', 'plaintext-justified', 'wms_code physical zone identifier unique within custody; operational location label.'],
  // Outbound, 3PL and integration fields: scoped operational references, closed protocol and rate enums.
  'public.wms_connection_items.external_item': ['O1', 'plaintext-justified', 'Provider item identifier constrained to a mapped product code, never customer identity; exact custody SKU FK.'],
  'public.wms_connection_items.provider': ['O1', 'plaintext-justified', 'Closed connection provider transmitted through the composite connection foreign key.'],
  'public.wms_connections.partner': ['O1', 'plaintext-justified', 'Provider-constrained registered merchant shop domain or ERP/X12 trading-partner business code; not credentials or personal contacts.'],
  'public.wms_connections.provider': ['O1', 'plaintext-justified', 'Closed Shopify, ERP or X12 provider enum.'],
  'public.wms_connections.receiver': ['O1', 'plaintext-justified', 'Optional constrained X12 trading-partner business code, not a delivery recipient or contact.'],
  'public.wms_integration_documents.group_control': ['O1', 'plaintext-justified', 'Numeric X12 group control, limited to nine digits; protocol replay identity only.'],
  'public.wms_integration_documents.interchange': ['O1', 'plaintext-justified', 'Nine-digit X12 interchange control; protocol replay identity only.'],
  'public.wms_integration_documents.provider': ['O1', 'plaintext-justified', 'Provider enum bound by composite connection foreign key.'],
  'public.wms_integration_documents.reference': ['O1', 'plaintext-justified', 'Constrained wms_code commercial order/ASN document reference; customer details and payload discarded.'],
  'public.wms_integration_documents.related': ['O1', 'plaintext-justified', 'Constrained operational shipment/order reference required only for 856/945; no delivery address or recipient.'],
  'public.wms_integration_documents.transaction_control': ['O1', 'plaintext-justified', 'Four-to-nine-digit X12 transaction control; protocol identity only.'],
  'public.wms_integration_exports.provider': ['O1', 'plaintext-justified', 'Provider-bound operational export protocol, no credentials or customer data.'],
  'public.wms_integration_lines.base_uom': ['O1', 'plaintext-justified', 'Registered warehouse item unit code; used for exact stock conversion.'],
  'public.wms_integration_lines.external_item': ['O1', 'plaintext-justified', 'Constrained provider product code with exact mapped custody SKU foreign key; no customer details.'],
  'public.wms_movements.dispatch_line': ['O1', 'plaintext-justified', 'UUID composite FK to receipt line and exact pick task; immutable stock movement linkage.'],
  'public.wms_out_lines.lot': ['O1', 'plaintext-justified', 'Constrained product manufacturer lot code for exact allocation, not person or identity data.'],
  'public.wms_out_lines.serial': ['O1', 'plaintext-justified', 'Constrained physical item serial code for unique stock allocation, not personal ID.'],
  'public.wms_out_orders.code': ['O1', 'plaintext-justified', 'Constrained WMS outbound order operational code, not customer contact or address.'],
  'public.wms_out_steps.package_code': ['O1', 'plaintext-justified', 'Unique constrained package label for physical custody scanning; no buyer identity.'],
  'public.wms_out_steps.phase': ['O1', 'plaintext-justified', 'Closed allocated, packed, staged, shipped or cancelled state enum.'],
  'public.wms_out_steps.reason': ['O1', 'plaintext-justified', 'Closed duplicate, withdrawn or shortage cancellation reason enum; no narrative.'],
  'public.wms_pick_tasks.order_line': ['O1', 'plaintext-justified', 'UUID composite FK to scoped outbound order line; no user content.'],
  'public.wms_pick_tasks.receipt_line': ['O1', 'plaintext-justified', 'UUID composite FK to scoped received stock line; no user content.'],
  'public.wms_rate_cards.approved_by': ['O1', 'plaintext-justified', 'Account UUID FK for independently authorized rate-card approval; necessary audit attribution, no copied identity attributes.'],
  'public.wms_rate_drafts.created_by': ['O1', 'plaintext-justified', 'Account UUID FK for maker-checker rate-card review; necessary audit attribution, no copied identity attributes.'],
  'public.wms_unbilled.meter': ['O1', 'plaintext-justified', 'Closed six warehouse service-meter enum used to price immutable unbilled work.'],
  'public.wms_waves.code': ['O1', 'plaintext-justified', 'Constrained operator batch-picking wave code, not a consumer identity.'],
  'public.payout_method_display_private.method_id': ['O1', 'plaintext-justified', 'Operational FK to payout method; no account or routing value'],
  'public.payout_method_display_private.bank_name_encrypted': ['S2', 'encrypted', 'Staged exact nullable legacy bank name, composite method and owner AAD; source gates OFF'],
  'public.payout_method_display_private.routing_number_last_four_encrypted': ['S2', 'encrypted', 'Staged exact nullable legacy routing suffix, composite method and owner AAD; source gates OFF'],
  'public.credit_payout_bank_name_private.destination_id': ['O1', 'plaintext-justified', 'Operational FK to payout destination; no bank display/routing value'],
  'public.credit_bank_reference_private.bank_reference_encrypted': ['S2', 'encrypted', 'Proof-only exact retained bank reference with payout context, immutable audit and settlement fallback blockers; source OFF'],
  'public.credit_bank_reference_private.instruction_id': ['O1', 'plaintext-justified', 'Operational bank instruction FK; follows original retention, no reference value'],
  'public.credit_payout_bank_code_private.bank_code_encrypted': ['S2', 'encrypted', 'Staged exact nullable routing shadow only; canonical routing/fingerprint/export parity unresolved, source OFF'],
  'public.credit_payout_bank_code_private.destination_id': ['O1', 'plaintext-justified', 'Operational payout destination FK; no routing value, follows parent deletion'],
  'public.credit_payout_bank_name_private.bank_name_encrypted': ['S2', 'encrypted', 'Staged exact bank display name, composite destination and owner AAD; source gates OFF'],
  'public.session_device_context_private.session_id': ['O1', 'plaintext-justified', 'Operational FK to session row, inherits retention and carries no device value'],
  'public.session_device_context_private.context_encrypted': ['S2', 'encrypted', 'Staged exact typed nullable IP/UA/device context, composite session and owner AAD; source gates OFF'],
  'public.session_device_context_private.device_bidx': ['S2', 'hashed', 'Dedicated versioned HMAC of exact existing AML concatenation for non-null IP; source gates OFF'],
  'public.session_device_context_private.device_index_key_id': ['O1', 'plaintext-justified', 'Dedicated device HMAC generation identifier; no device value'],
  'public.credit_sanctions_custom_birth_dates_private.entry_id': ['O1', 'plaintext-justified', 'Operational FK to retained custom designation; no birth-date value'],
  'public.credit_sanctions_custom_birth_dates_private.birth_dates_encrypted': ['S2', 'encrypted', 'Staged exact custom designation PostgreSQL birth-date array, row-bound identity ciphertext; legacy source/audit retained and gates OFF'],
  'public.credit_sanctions_list_birth_dates_private.entry_id': ['O1', 'plaintext-justified', 'Operational FK to current version list entry; no birth-date value'],
  'public.credit_sanctions_list_birth_dates_private.birth_dates_encrypted': ['S2', 'encrypted', 'Staged exact canonical list entry birth-date array, identity ciphertext bound to row/source/version; gates OFF'],
  'public.credit_sanctions_match_birth_dates_private.match_id': ['O1', 'plaintext-justified', 'Operational screening evidence FK preserving original retention; no birth-date value'],
  'public.credit_sanctions_match_birth_dates_private.birth_dates_encrypted': ['S2', 'encrypted', 'Staged authenticated exact PostgreSQL array evidence snapshot, match and screening row-bound identity DEK; source gates OFF'],
  'public.direct_location_address_private.location_id': ['O1', 'plaintext-justified', 'Operational FK to saved location, inherits owner retention and carries no address value'],
  'public.direct_location_address_private.address_line1_encrypted': ['S2', 'encrypted', 'Staged exact Direct saved location street address, composite row and owner AAD; source gates OFF'],
  'public.direct_location_address_private.address_line2_encrypted': ['S2', 'encrypted', 'Staged exact Direct saved location optional address, typed null/string; source gates OFF'],
  'public.direct_location_address_private.postal_code_encrypted': ['S2', 'encrypted', 'Staged exact Direct saved location postal value, typed null/string; source gates OFF'],
  'public.trades_diagnostic_address_private.diagnostic_request_id': ['O1', 'plaintext-justified', 'Operational FK to retained business diagnostic request; no address value'],
  'public.trades_diagnostic_address_private.service_address_encrypted': ['S2', 'encrypted', 'Staged exact nullable service-address ciphertext, row/business-bound address DEK; source gates OFF'],
  'public.user_legacy_background_identity.archived_at': ['O1', 'plaintext-justified', 'Operational archive creation timestamp; no provider ID'],
  'public.user_legacy_background_identity.user_id': ['O1', 'plaintext-justified', 'User foreign key needed for row binding and ON DELETE CASCADE; no provider ID'],
  'public.restaurant_pay_run_lines.hourly_wage_cents_encrypted': ['S2', 'encrypted', 'Payroll DEK v2 row-id-bound wage snapshot; authenticated null sentinel; staged dual-write, legacy wage remains debt until independently verified cutover.'],
  'public.w9_ip_audit_private.ip_address_encrypted': ['S2', 'encrypted', 'Staged exact retained W9 IP audit ciphertext with tax purpose, dedicated proof and rotation, source gates OFF'],
  'public.w9_ip_audit_private.w9_record_id': ['O1', 'plaintext-justified', 'Operational W9 foreign key; follows legal record retention, no retained IP value'],
  'public.w9_address_private.address_encrypted': ['S2', 'encrypted', 'Staged exact W9 address ciphertext, row and owner bound; dedicated maintenance, source gates OFF'],
  'public.w9_address_private.w9_record_id': ['O1', 'plaintext-justified', 'Operational W9 foreign key, follows original legal record retention, no address value'],
  'public.user_last_login_ip_private.user_id': ['O1', 'plaintext-justified', 'Operational owner FK, inherits users retention; no IP value'],
  'public.user_last_login_ip_private.ip_encrypted': ['S2', 'encrypted', 'Staged exact PG INET display and binary equality tuple, owner UUID AAD; source gates OFF'],
  'public.user_last_login_ip_private.ip_bidx': ['S2', 'hashed', 'Versioned dedicated HMAC over exact PG INET binary equality; source gates OFF'],
  'public.user_last_login_ip_private.ip_index_key_id': ['O1', 'plaintext-justified', 'Dedicated blind-index key generation identifier; no IP value'],

  'public.property_vendors.license_number_present': ['O1', 'plaintext-justified', 'Nullable operational coverage/presence marker for authenticated vendor license; contains no license value'],
  'public.property_vendors.license_number': ['S2', 'plaintext-debt', 'phase2-identity-tax: dual-write bridge; license_number_encrypted is row-bound identity ciphertext; legacy remains until operator coverage proof and separate drop'],
  // Private individualized offer amounts; original mirrors and JSONB debt retained.
  'public.career_offer_compensation_private.compensation_encrypted': ['S2', 'encrypted', 'Staged authenticated exact nullable NUMERIC(12,2) offer compensation, payroll purpose, application/offer binding'],
  'public.career_offer_compensation_private.pay_cents_encrypted': ['S2', 'encrypted', 'Staged authenticated exact nullable BIGINT individual offer pay, dedicated payroll rotation'],
  'public.career_offer_compensation_private.snapshot_pay_encrypted': ['S2', 'encrypted', 'Staged authenticated accepted-terms pay key including absent and null states; original snapshot remains JSONB debt'],
  // Staged restaurant support message family; dedicated composite-row AAD
  // and owner-only proof/rotation. Legacy body columns remain named debt.
  'public.restaurant_support_case_messages.message_encrypted': ['S2', 'encrypted', 'V2 messaging DEK with composite authenticated row/case/visibility binding; staged writer, dedicated rotation'],
  'public.restaurant_support_case_messages.translated_message_encrypted': ['S2', 'encrypted', 'V2 translated message, exact nullable-presence binding; staged writer, dedicated rotation'],
  'public.restaurant_support_case_messages.translated_message_present': ['O1', 'plaintext-justified', 'Presence boolean distinguishes null from empty translated body; never body content'],
  'public.restaurant_support_case_messages.message_encryption_version': ['O1', 'plaintext-justified', 'Closed v2 envelope marker; represents encryption coverage, never body content'],
  // Staged guest message body, dedicated multi-field AAD/owner rotation;
  // legacy guest body and all duplicate inbound/queue/mirror fields remain debt.
  'public.guest_profile_chat_messages.message_encrypted': ['S2', 'encrypted', 'V2 messaging-purpose ciphertext bound to actual row/session/sender/client key; staged writer and dedicated owner rotation'],
  'public.guest_profile_chat_messages.message_encryption_version': ['O1', 'plaintext-justified', 'Closed version/coverage marker, no message body'],
  // Saved-location family: explicitly staged composite owner/row binding.
  // Legacy fields remain named debt until owner-proven separate removal.
  'public.pending_registration_address_private.registration_id': ['O1', 'plaintext-justified', 'Operational FK to exact draft UUID, inherits expiry and carries no address value'],
  'public.pending_registration_address_private.address_line1_encrypted': ['S2', 'encrypted', 'Staged exact private draft street value, typed null/string with UUID AAD; source gates OFF'],
  'public.pending_registration_address_private.zip_code_encrypted': ['S2', 'encrypted', 'Staged exact private draft postal value, UUID AAD; source gates OFF'],
  'public.appointment_address_private.appointment_id': ['O1', 'plaintext-justified', 'Operational BIGINT FK to standalone appointment and cascade retention'],
  'public.appointment_address_private.location_address_encrypted': ['S2', 'encrypted', 'Source-disabled exact direct standalone appointment street, typed null/string and participant AAD'],
  'public.appointment_address_private.address_unit_encrypted': ['S2', 'encrypted', 'Source-disabled exact direct standalone appointment unit, typed null/string and participant AAD'],
  'public.delivery_stop_address_private.stop_id': ['O1', 'plaintext-justified', 'Operational BIGINT FK to stored delivery stop; inherits parent retention'],
  'public.delivery_stop_address_private.address_encrypted': ['S2', 'encrypted', 'Source-disabled typed stored stop address, exact stop/job/customer/type/core AAD; mirrors and gates unchanged'],
  'public.purchase_order_destination_private.purchase_order_id': ['O1', 'plaintext-justified', 'Operational SERIAL FK to exact direct buyer-backed PO; inherits parent retention'],
  'public.purchase_order_destination_private.destination_address_encrypted': ['S2', 'encrypted', 'Source-disabled typed direct PO destination, exact buyer/supplier/lane/link AAD; all other scopes pending'],
  'public.pooled_participant_destination_private.participant_id': ['O1', 'plaintext-justified', 'Operational SERIAL FK to exact participant scope; inherits parent retention'],
  'public.pooled_participant_destination_private.destination_address_encrypted': ['S2', 'encrypted', 'Source-disabled typed destination with participant, campaign, user and nullable business AAD'],
  'public.delivery_order_address_private.delivery_order_id': ['O1', 'plaintext-justified', 'Operational SERIAL FK to exact delivery record; inherits parent retention'],
  'public.delivery_order_address_private.delivery_address_encrypted': ['S2', 'encrypted', 'Source-disabled exact delivery address with recipient and nullable allocation/shipment/business scope AAD'],
  'public.user_profile_street_private.user_id': ['O1', 'plaintext-justified', 'Operational profile UUID FK and exact street sidecar scope'],
  'public.user_profile_street_private.address_line1_encrypted': ['S2', 'encrypted', 'Source-disabled exact profile street typed null/string with user UUID and field AAD'],
  'public.user_profile_street_private.address_line2_encrypted': ['S2', 'encrypted', 'Source-disabled exact optional profile street typed null/string with user UUID and field AAD'],
  'public.user_home_address_private.home_id': ['O1', 'plaintext-justified', 'Operational FK to owned home, inherits retention; no address value'],
  'public.user_home_address_private.address_encrypted': ['S2', 'encrypted', 'Staged exact home street address, composite row and owner AAD; source gates OFF'],
  'public.user_home_address_private.zip_encrypted': ['S3', 'encrypted', 'Staged exact optional home postal value, typed null/string; source gates OFF'],
  'public.customer_saved_locations.label_encrypted': ['S3', 'encrypted', 'V2 address-purpose DEK and composite owner/row/column binding; staged writer and dedicated owner rotation'],
  'public.customer_saved_locations.address_encrypted': ['S2', 'encrypted', 'V2 address-purpose DEK and composite owner/row/column binding; staged writer and dedicated owner rotation'],
  'public.customer_saved_locations.entry_instructions_encrypted': ['S3', 'encrypted', 'V2 address-purpose DEK; exact optional entry text bound to row and owner'],
  'public.customer_saved_locations.private_notes_encrypted': ['S2', 'encrypted', 'V2 address-purpose DEK; owner-only private note, never projected for delegates'],
  'public.customer_saved_locations.entry_instructions_present': ['O1', 'plaintext-justified', 'Operational presence bit distinguishes null from empty entry instructions; not content'],
  'public.customer_saved_locations.private_notes_present': ['O1', 'plaintext-justified', 'Operational presence bit distinguishes null from empty owner note; not content'],
  'public.customer_saved_locations.location_encryption_version': ['O1', 'plaintext-justified', 'Closed envelope coverage/version marker; not location or text'],
  'public.business_clients.address_line': ['S2', 'plaintext-debt', 'phase2-address: staged typed row+business-bound ciphertext; retain legacy until owner proof and separate removal'],
  'public.platform_feature_licenses.license_number_encrypted': ['S2', 'encrypted', 'Identity DEK v2 envelope bound to feature-key row; staged only, source gates off until immutable audit-mirror protection and owner proof, legacy license number remains debt.'],
  'public.login_agreement_ip_private.ip_address_encrypted': ['S2', 'encrypted', 'Staged exact nullable login agreement IP legal evidence, identity purpose, dedicated row/subject/signer/time proof, source gates OFF'],
  'public.login_agreement_ip_private.agreement_id': ['O1', 'plaintext-justified', 'Operational login agreement FK, follows parent deletion, no IP value'],
  'public.tool_terms_ip_private.ip_address_encrypted': ['S2', 'encrypted', 'Staged exact nullable tool-rental terms IP with recorded booking/subject/role/version/time binding, source OFF'],
  'public.tool_terms_ip_private.acceptance_id': ['O1', 'plaintext-justified', 'Operational tool terms acceptance FK; follows parent deletion, no IP value'],
  'public.customer_policy_ip_private.ip_address_encrypted': ['S2', 'encrypted', 'Proof-only exact retained nullable customer policy IP with identity purpose; no app writer, no inferred policy version, source OFF'],
  'public.customer_policy_ip_private.acceptance_id': ['O1', 'plaintext-justified', 'Operational customer policy acceptance FK; follows parent deletion, no IP evidence'],
  'public.legal_acceptance_ip_private.ip_address_encrypted': ['S2', 'encrypted', 'Proof-only exact nullable retained legal acceptance IP, identity purpose, independent row/subject/document/version/signer/time binding; writer and activation blocked'],
  'public.legal_acceptance_ip_private.acceptance_id': ['O1', 'plaintext-justified', 'Operational acceptance FK, follows parent retention/deletion; no IP value'],
  'public.user_legal_acceptances.signature_first_name_encrypted': ['S2', 'encrypted', 'Staged v2 identity envelope for exact independent nullable signature evidence; row/subject/document/version bound; source OFF pending audit and schema proof.'],
  'public.user_legal_acceptances.signature_last_name_encrypted': ['S2', 'encrypted', 'Staged v2 identity envelope for exact independent nullable signature evidence; row/subject/document/version bound; source OFF pending audit and schema proof.'],
  'public.user_legal_acceptances.first_name_encrypted': ['S3', 'encrypted', 'Staged v2 identity envelope for exact independent nullable signature evidence; row/subject/document/version bound; source OFF pending audit and schema proof.'],
  'public.user_legal_acceptances.last_name_encrypted': ['S3', 'encrypted', 'Staged v2 identity envelope for exact independent nullable signature evidence; row/subject/document/version bound; source OFF pending audit and schema proof.'],
  'public.restaurant_support_case_attachments.encrypted_storage_key': ['O1', 'plaintext-justified', 'Opaque random locator for authenticated uploads ciphertext; no user content or bearer URL, generic signer denies prefix.'],
  'public.restaurant_support_case_attachments.encrypted_payload_format': ['O1', 'plaintext-justified', 'Fixed authenticated payload format marker only; no user content.'],
  'public.restaurant_support_case_attachments.encrypted_at': ['O1', 'plaintext-justified', 'Operational shadow creation timestamp for proof and lifecycle.'],
  'public.career_resume_objects.source_fingerprint': ['S1','hashed','SHA-256 of complete canonical source locator with independent random 128-bit suffix; no source URL, filename or content copy.'],
  'public.career_resume_objects.source_owner_id': ['O1','plaintext-justified','Stable operational owner UUID for retained immutable resume evidence; no cascading account FK.'],
  'public.career_resume_objects.encrypted_storage_key': ['O1','plaintext-justified','Opaque random pointer to authenticated uploads ciphertext; signer denies reserved prefix.'],
  'public.career_resume_objects.content_type': ['O1','plaintext-justified','Closed PDF/DOCX MIME enum required for authenticated byte validation and parsing.'],
  'public.career_resume_objects.size_bytes': ['O1','plaintext-justified','Bounded operational byte count required for authenticated object integrity.'],
  'public.career_resume_objects.encrypted_payload_format': ['O1','plaintext-justified','Fixed authenticated payload format enum, no user content.'],
  'public.career_resume_objects.encrypted_at': ['O1','plaintext-justified','Operational sidecar creation timestamp required for proof.'],
  'public.ccpa_data_requests.erasure_verified_subject_id': ['O1', 'plaintext-justified', 'Immutable operational subject UUID for exact authorized erasure request and job binding after user foreign key is nulled; no contact, identity document or credential.'],
  'public.ccpa_data_requests.erasure_verified_at': ['O1', 'plaintext-justified', 'Operational timestamp of successful subject reauthentication for erasure audit; no secret or user content.'],
  'public.ccpa_data_requests.erasure_verification_method': ['O1', 'plaintext-justified', 'Check-constrained closed service-owned account_reauth proof method; no credential or identity evidence stored.'],
  // Upload encryption shadow metadata is operational, not the file bytes.
  // The opaque prefix is never a bearer URL; the signer refuses it and the
  // authenticated route authorizes the existing retained document row.
  'public.lender_commitments.proof_encrypted_storage_key': ['O1','plaintext-justified','Opaque random pointer to authenticated proof ciphertext; never a bearer URL.'],
  'public.lender_commitments.proof_encrypted_payload_format': ['O1','plaintext-justified','Fixed authenticated object format; no proof contents.'],
  'public.lender_commitments.proof_encrypted_at': ['O1','plaintext-justified','Shadow lifecycle timestamp.'],
  'public.lender_commitments.proof_mime_type': ['O1','plaintext-justified','Actual sniffed file type for authenticated proof serving.'],
  'public.lender_commitments.proof_size_bytes': ['O1','plaintext-justified','Actual bounded proof byte size.'],
  'public.franchise_standard_acknowledgments.signature_encrypted_storage_key': ['O1','plaintext-justified','Opaque random authenticated signature shadow pointer; no bearer or public download.'],
  'public.franchise_standard_acknowledgments.signature_encrypted_payload_format': ['O1','plaintext-justified','Fixed authenticated signature format; no content.'],
  'public.franchise_standard_acknowledgments.signature_encrypted_at': ['O1','plaintext-justified','Operational shadow lifecycle timestamp.'],
  'public.franchise_standard_acknowledgments.signature_size_bytes': ['O1','plaintext-justified','Actual bounded PNG byte count.'],
  'public.restaurant_sop_acknowledgements.signature_encrypted_storage_key': ['O1','plaintext-justified','Opaque random authenticated signature shadow pointer; no bearer URL.'],
  'public.restaurant_sop_acknowledgements.signature_encrypted_payload_format': ['O1','plaintext-justified','Fixed authenticated signature format; no content.'],
  'public.restaurant_sop_acknowledgements.signature_encrypted_at': ['O1','plaintext-justified','Operational shadow lifecycle timestamp.'],
  'public.restaurant_sop_acknowledgements.signature_size_bytes': ['O1','plaintext-justified','Actual bounded PNG byte count.'],
  'public.restaurant_staff_documents.encrypted_storage_key': ['O1', 'plaintext-justified', 'Opaque random pointer to authenticated uploads ciphertext; not a bearer URL or user filename; signer denies encrypted prefix and scoped route authorizes access.'],
  'public.restaurant_staff_documents.encrypted_payload_format': ['O1', 'plaintext-justified', 'Fixed authenticated payload format enum for encrypted staff-document reader; no user content.'],
  'public.restaurant_staff_documents.encrypted_at': ['O1', 'plaintext-justified', 'Operational encrypted shadow creation timestamp required for lifecycle and verification.'],
  'public.oxsteed_credit_dispute_evidence.encrypted_storage_key': ['O1', 'plaintext-justified', 'Opaque random pointer to authenticated dispute evidence ciphertext; not a bearer URL or user filename; scoped authorized download only.'],
  'public.oxsteed_credit_dispute_evidence.encrypted_payload_format': ['O1', 'plaintext-justified', 'Fixed authenticated payload format identifier; carries no user content.'],
  'public.oxsteed_credit_dispute_evidence.encrypted_at': ['O1', 'plaintext-justified', 'Operational encrypted shadow creation timestamp needed for lifecycle verification.'],
  'public.access_request_attachments.encrypted_storage_key': ['O1', 'plaintext-justified', 'Opaque random ciphertext pointer; never a bearer URL or user filename; existing reviewer authorization required.'],
  'public.access_request_attachments.encrypted_payload_format': ['O1', 'plaintext-justified', 'Fixed authenticated payload format; no user content.'],
  'public.access_request_attachments.encrypted_at': ['O1', 'plaintext-justified', 'Operational encrypted shadow creation timestamp for lifecycle and verification.'],
  'public.food_wallet_load_proofs.encrypted_storage_key': ['O1','plaintext-justified','Opaque random pointer to authenticated receipt ciphertext; no bearer URL or file contents; exact scoped wallet operator download.'],
  'public.food_wallet_load_proofs.encrypted_payload_format': ['O1','plaintext-justified','Fixed authenticated payload format identifier; no receipt contents.'],
  'public.food_wallet_load_proofs.encrypted_at': ['O1','plaintext-justified','Operational encrypted shadow creation timestamp for lifecycle and verification.'],
  'public.franchise_application_documents.encrypted_storage_key': ['O1','plaintext-justified','Opaque random pointer to authenticated document ciphertext; never a bearer URL; existing scoped applicant/HQ download only.'],
  'public.franchise_application_documents.encrypted_payload_format': ['O1','plaintext-justified','Fixed authenticated payload format; no document content.'],
  'public.franchise_application_documents.encrypted_at': ['O1','plaintext-justified','Operational encrypted shadow creation timestamp for lifecycle and verification.'],
  // Job creation retries store a digest of submitted intent and attachment
  // hashes, not raw job content or a usable credential. Treat the derived
  // personal fingerprint as hashed S3; authentication and actor-scoped UUID
  // lookup (not the digest) authorize replay.
  'public.job_creation_requests.request_hash': ['S3', 'hashed', 'SHA-256 of job-create intent and attachment digests, used only for actor-scoped replay conflict checking; no raw content or bearer secret stored.'],
  // Batch B manual order: closed provider enum code chosen from the
  // record modal (cash/bank_transfer/mobile_money/payment_link/other);
  // no account identifier or user content is stored in this column.
  'public.marketplace_manual_payments.provider': ['O1', 'plaintext-justified', 'Closed outside-payment provider enum code; carries no account identifier or user content.'],
  // Checkout tax batch A (2026-12-23): operational money/tax records,
  // no user content. tax_snapshot holds amounts, jurisdiction, rate,
  // and funding-source enums from checkoutTaxEngine only.
  'public.marketplace_order_shipping_private.order_id': ['O1', 'plaintext-justified', 'Operational marketplace order foreign key, follows parent deletion; no shipping address value'],
  'public.marketplace_order_shipping_private.street_encrypted': ['S2', 'encrypted', 'Staged exact typed street path shadow; source stays plaintext until separately approved reader and shape migration'],
  'public.marketplace_order_shipping_private.unit_encrypted': ['S2', 'encrypted', 'Staged exact typed unit path shadow, includes missing/null distinction; source stays plaintext'],
  'public.marketplace_orders.tax_snapshot': ['O1', 'plaintext-justified', 'Checkout tax engine snapshot (amounts, jurisdiction, rate, funding-source enums); no user content, needed for settlement/refund audit.'],
  'public.businesses.tca_registered': ['O1', 'plaintext-justified', 'Owner-declared Haiti TCA registration flag (true/false/null); operational tax status, not an identifier.'],
  'public.marketplace_products.is_digital': ['O1', 'plaintext-justified', 'Digital-line marker for the Haiti counsel gate; catalog attribute, no user content.'],
  // Retail decrement/catalog (2026-12-20): service-generated stock
  // movement reference (closed type enum + marketplace order id) and
  // the catalog-applied timestamp; no user content.
  'public.business_product_stock_history.reference_type': ['O1', 'plaintext-justified', 'Closed reference-type enum generated by the stock service (marketplace_order); not user content.'],
  'public.business_product_stock_history.reference_id': ['O1', 'plaintext-justified', 'Marketplace order identifier needed to return refunded units to the exact variants; carries no user content.'],
  'public.marketplace_stock_reservations.catalog_stock_applied_at': ['O1', 'plaintext-justified', 'Operational timestamp marking catalog decrement application; needed for sync correctness and audit sequencing.'],
  'public.businesses.ein': ['S2', 'plaintext-debt', 'phase2-identity-tax: legacy plaintext dual-read only; new writes use ein_encrypted + ein_blind_index + ein_last4 (D-2447), sweeper nulls this column, drop after zero-plaintext proof'],
  'public.businesses.ein_blind_index': ['S2', 'hashed', 'HMAC blind index (identity-tax purpose) for tax-id dedupe/lookup; plaintext never stored'],
  'public.business_ein_successor_indexes.business_id': ['O1', 'plaintext-justified', 'Exact SERIAL business identity and FK for successor sidecar ownership/cascade'],
  'public.business_ein_successor_indexes.owner_user_id': ['O1', 'plaintext-justified', 'Current operational owner UUID for derived-sidecar scope, invalidated on ownership transfer'],
  'public.business_ein_successor_indexes.generation_id': ['O1', 'plaintext-justified', 'Public operational successor blind-index generation ID, no key material'],
  'public.business_ein_successor_indexes.ein_blind_index': ['S2', 'hashed', 'Staged generation-bound tax-ID HMAC; nonunique lookup, no tax or business eligibility change'],
  'public.businesses.ein_last4': ['S2', 'hashed', 'Display last-4 of the tax id only; full value is ein_encrypted'],
  // Practice sandbox: the real account display name only crosses the
  // one-time handoff and remains envelope-encrypted in the isolated world.
  'public.practice_worlds.display_name': ['S3', 'encrypted', 'v2 identity envelope bound to the practice world UUID'],
  // Captured practice notifications may contain user contact details or
  // message content. Each field is encrypted with the message UUID as AAD.
  'public.practice_inbox_messages.to_address': ['S2', 'encrypted', 'v2 contact envelope bound to the practice message UUID'],
  'public.practice_inbox_messages.subject': ['S2', 'encrypted', 'v2 messaging envelope bound to the practice message UUID'],
  'public.practice_inbox_messages.body': ['S2', 'encrypted', 'v2 messaging envelope bound to the practice message UUID'],
  'public.practice_inbox_messages.context': ['S2', 'encrypted', 'Serialized context in a v2 messaging envelope bound to the practice message UUID'],
  'public.practice_account_links.deletion_last_error': ['O1', 'plaintext-justified', 'Fixed internal failure code only; provider response text is never stored.'],
  'public.practice_handoff_codes.practice_host': ['O1', 'plaintext-justified', 'Configured practice service host used for handoff audience binding; contains no user data.'],
  'public.practice_world_personas.persona': ['O1', 'plaintext-justified', 'Closed practice persona enum, check-constrained; not user content.'],
  'public.practice_inbox_messages.channel': ['O1', 'plaintext-justified', 'Closed notification channel enum (email/sms), check-constrained; not user content.'],
  // Phase 2 identity-tax slice (D-2507): legacy plaintext dual-read only.
  'public.delivery_vehicles.plate': ['S2', 'plaintext-debt', 'phase2-identity-tax: legacy plaintext dual-read only; new writes use plate_encrypted + plate_blind_index + plate_last4 (D-2507), sweeper nulls this column, drop after zero-plaintext proof'],
  'public.delivery_vehicles.plate_blind_index': ['S2', 'hashed', 'HMAC blind index (vehicle-plate purpose) for plate lookup/dedupe; plaintext never stored'],
  'public.vehicle_plate_successor_indexes.vehicle_id': ['O1', 'plaintext-justified', 'Exact BIGSERIAL vehicle identity and FK for successor-sidecar invalidation and cascade'],
  'public.vehicle_plate_successor_indexes.owner_user_id': ['O1', 'plaintext-justified', 'Operational owner UUID for existing owner AAD and derivative scope; no eligibility assertion'],
  'public.vehicle_plate_successor_indexes.generation_id': ['O1', 'plaintext-justified', 'Public operational successor blind-index generation ID, no key material'],
  'public.vehicle_plate_successor_indexes.plate_blind_index': ['S2', 'hashed', 'Staged generation-bound owner-scoped plate HMAC; nonunique lookup, no driver or fleet eligibility change'],
  'public.delivery_vehicles.plate_last4': ['S2', 'hashed', 'Display last-4 of the plate only; full value is plate_encrypted'],
  'public.w9_records.signature_data': ['S2', 'plaintext-debt', 'phase2-identity-tax: legacy plaintext dual-read only; new writes use signature_data_encrypted (D-2507), sweeper nulls this column, drop after zero-plaintext proof'],
  'public.work_agreement_signatures.signature_data': ['S2', 'plaintext-debt', 'phase2-identity-tax: legacy plaintext dual-read only; new writes use signature_data_encrypted (D-2507), sweeper nulls this column, drop after zero-plaintext proof'],
  'public.work_agreement_change_orders.proposer_signature_data': ['S2', 'plaintext-debt', 'phase2-identity-tax: legacy plaintext dual-read only; new writes use proposer_signature_data_encrypted (D-2507), sweeper nulls this column, drop after zero-plaintext proof'],
  'public.work_agreement_change_orders.decider_signature_data': ['S2', 'plaintext-debt', 'phase2-identity-tax: legacy plaintext dual-read only; new writes use decider_signature_data_encrypted (D-2507), sweeper nulls this column, drop after zero-plaintext proof'],
  'public.verify_identities.birth_year': ['S2', 'plaintext-debt', 'phase2-identity-tax: legacy plaintext dual-read only; new writes use birth_year_encrypted (D-2507), sweeper nulls this column, drop after zero-plaintext proof'],
  // External provider identifiers are S2 values, not internal FKs
  // (D-2509): the _id operational guard must not swallow them.
  'public.credit_saved_method_bank_private.method_id': ['O1','plaintext-justified','Saved payment method identifier and FK for authenticated private display metadata'],
  'public.credit_saved_method_bank_private.bank_name_encrypted': ['S2','encrypted','Authenticated typed nullable bank display name bound to exact user and saved method ID; phase2-payroll-payout'],
  'public.business_member_wage_private.membership_id': ['O1','plaintext-justified','Membership row identifier/FK for authenticated private wage fields'],
  'public.business_shift_version_wage_private.hourly_wage_cents_encrypted': ['S2', 'encrypted', 'Proof-only exact immutable historical hourly wage snapshot with payroll purpose, source trigger/read/activation blocked'],
  'public.business_shift_version_wage_private.version_id': ['O1', 'plaintext-justified', 'Operational immutable shift version FK; follows original deletion, no wage value'],
  'public.restaurant_location_rate_private.pay_rate_cents_encrypted': ['S2', 'encrypted', 'Staged exact nullable store wage amount with recorded period and tenant/member/store scope; source OFF, non-null writer inventory incomplete'],
  'public.restaurant_location_rate_private.assignment_id': ['O1', 'plaintext-justified', 'Operational store assignment FK, follows parent retention, no wage value'],
  'public.business_member_wage_private.hourly_wage_cents_encrypted': ['S2','encrypted','Authenticated typed hourly wage cents/null bound to exact stable business and membership ID; phase2-payroll'],
  'public.business_member_wage_private.pay_rate_cents_encrypted': ['S2','encrypted','Authenticated typed pay rate cents/null bound to exact stable business and membership ID; phase2-payroll'],
  'public.background_candidate_successor_indexes.background_check_id': ['O1', 'plaintext-justified', 'Exact SERIAL parent check identity and cascade linkage'],
  'public.background_candidate_successor_indexes.owner_user_id': ['O1', 'plaintext-justified', 'Current operational owner UUID for successor scope; invalidated on ownership change'],
  'public.background_candidate_successor_indexes.generation_id': ['O1', 'plaintext-justified', 'Public successor generation identifier, no key material'],
  'public.background_candidate_successor_indexes.checkr_candidate_id_blind_index': ['S2', 'hashed', 'Staged exact case-sensitive opaque candidate HMAC with generation-scoped global uniqueness'],
  'public.background_checks.checkr_candidate_id': ['S2', 'plaintext-debt', 'phase2-background: dual-write bridge; row-bound ciphertext; retain until owner proof and separate drop'],
  'public.background_checks.checkr_candidate_id_blind_index': ['S2', 'hashed', 'Exact opaque case-sensitive HMAC blind index with background purpose for unique authenticated candidate webhook lookup'],
  'public.background_checks.checkr_candidate_id_present': ['O1', 'plaintext-justified', 'Nullable operational ciphertext coverage/presence marker; no provider identifier value'],
  'public.background_checks.checkr_invitation_id': ['S2', 'plaintext-debt', 'phase2-background: dual-write bridge; row-bound ciphertext; retain until owner proof and separate drop'],
  'public.background_checks.checkr_invitation_id_present': ['O1', 'plaintext-justified', 'Nullable operational ciphertext coverage/presence marker; no provider identifier value'],
  'public.background_checks.checkr_report_id': ['S2', 'plaintext-debt', 'phase2-background: dual-write bridge; row-bound ciphertext; retain until owner proof and separate drop'],
  'public.background_checks.checkr_report_id_present': ['O1', 'plaintext-justified', 'Nullable operational ciphertext coverage/presence marker; no provider identifier value'],
  'public.users.background_check_id': ['S2', 'plaintext-debt', 'phase2-background: dormant legacy canonical provider ID; owner-only sidecar archive staged, retain debt until external-consumer and separate removal proof'],
  'public.users.background_check_report_id': ['S2', 'plaintext-debt', 'phase2-background: dormant legacy canonical provider ID; owner-only sidecar archive staged, retain debt until external-consumer and separate removal proof'],
  'public.career_opening_background_private.opening_id': ['O1','plaintext-justified','Opening row identifier and FK for authenticated private configuration'],
  'public.career_opening_background_private.background_check_package_encrypted': ['S2','encrypted','Authenticated per-opening background package, typed nullable v2 envelope; phase2-background'],
  'public.career_opening_background_private.background_check_reason_encrypted': ['S2','encrypted','Authenticated per-opening background compliance reason, typed nullable v2 envelope; phase2-background'],
  'public.oxsteed_credit_cards.pin_salt': ['O1', 'plaintext-justified', 'Non-secret random per-PIN KDF salt generated with crypto.randomBytes(16); supports existing scrypt and legacy PIN-hash verification, not a PIN, bearer credential or pepper; still excluded from DTOs and logs'],
  'public.lender_profiles.stripe_bank_payment_method_id': ['S2', 'plaintext-debt', 'phase2-payroll-payout: source-off private row-bound payment-method stage; retain legacy until complete owner proof and separate retirement'],
  'public.career_job_alert_notification_private.notification_id': ['O1','plaintext-justified','Exact notification primary/FK required for authenticated recipient and delivery-key binding, existing notification deletion cascade'],
  'public.career_job_alert_notification_private.alert_name_encrypted': ['S3','encrypted','phase-jsonb: source-off authenticated career_job_alert data.params.alertName only, bound to exact notification recipient/type/delivery key; legacy retained'],
  'public.career_job_alert_notification_private.title_encrypted': ['S3','encrypted','Source-off authenticated exact localized career_job_alert title containing the private alert name; legacy retained'],
  'public.guest_intake_jsonb_envelopes.intake_id': ['O1','plaintext-justified','Exact intake UUID/FK for authenticated row and provider scope; parent deletion cascade'],
  'public.guest_intake_jsonb_envelopes.fields_encrypted': ['S3','encrypted','phase-jsonb: source-off authenticated exact PostgreSQL JSONB text of private intake fields, bound to intake/session/provider; legacy retained'],
  'public.guest_intake_jsonb_envelopes.responses_encrypted': ['S3','encrypted','phase-jsonb: source-off authenticated exact PostgreSQL JSONB text including typed SQL NULL of private intake responses; legacy retained'],
  'public.lender_bank_method_private.user_id': ['O1', 'plaintext-justified', 'Exact lender profile primary/foreign key required for authenticated binding and existing deletion cascade; no bank identifier'],
  'public.identity_verifications.verified_dob': ['S3', 'plaintext-debt', 'phase2-identity-tax: Verified legal-identity birth date is private personal evidence, not an operational event timestamp; historic nullable DATE, no storage absence or encryption asserted'],
  'public.identity_verified_name_private.verified_name_encrypted': ['S3', 'encrypted', 'Source-off exact verified legal name, authenticated identity DEK with owner/provider/session/status and event watermark binding; no eligibility authority'],
  'public.delivery_driver_payout_destination_private.destination_encrypted': ['S2', 'encrypted', 'Staged explicit wrapped payout-DEK, exact external evidence and destination tuple binding; no source retirement or payment authority'],
  'public.lender_bank_method_private.payment_method_encrypted': ['S2', 'encrypted', 'Source-off v2 payout envelope binds exact lender UUID and authenticated provider customer, Financial Connections account and payment-method tuple; legacy retained'],
  'public.verify_audit_tenant_name_private.audit_id': ['O1','plaintext-justified','Audit row primary/foreign key required for exact authenticated row binding and existing audit deletion cascade'],
  'public.verify_audit_tenant_name_private.name_encrypted': ['S3','encrypted','phase-jsonb: exact typed name key bound to immutable audit row UUID; source-off tenant_created family only; legacy audit detail retained','strict-envelope-staged-source-off'],
  'public.verify_audit_tenant_name_private.created_at': ['O1','plaintext-justified','Operational timestamp of additive audit-name shadow creation; original audit timestamp unchanged'],
  'public.verify_audit_log.detail': ['S3', 'plaintext-debt', 'phase-jsonb: writer encrypts S2/S3 values per value and fails closed on S1/unknown keys (D-2508); legacy rows dual-read until the JSONB sweep converts them'],
  'public.writing_style_guides.terms_strict_encrypted': ['S3', 'encrypted', 'phase-jsonb: strict authenticated typed terms envelope bound to exact guide ID and stable personal/business scope; operational metadata outside; additive staging only', 'strict-envelope-staged-source-off'],
  'public.writing_style_guides.terms': ['S3', 'plaintext-debt', 'phase-jsonb: writer encrypts owner-typed terms whole under the jsonb DEK (D-2643); legacy plaintext arrays dual-read until the JSONB sweep converts them'],
  // Phase 2 checkpoint 2A (spec 6.5): client secrets and the dead
  // api_webhook_secret are nulled by migration and CHECK-blocked from
  // ever being stored again; checkout resume re-fetches from Stripe.
  'public.marketplace_transactions.client_secret': ['S1', 'never-stored', 'CHECK (client_secret IS NULL); re-fetched from Stripe by PaymentIntent id on resume'],
  'public.logistics_payment_attempts.stripe_client_secret': ['S1', 'never-stored', 'CHECK (stripe_client_secret IS NULL); re-fetched from Stripe by PaymentIntent id on replay'],
  'public.business_advanced_settings.api_webhook_secret': ['S1', 'never-stored', 'No reader or writer exists; CHECK (api_webhook_secret IS NULL) blocks re-storage'],
  'public.mobile_push_tokens.token': ['S1', 'plaintext-debt', 'phase2-usable-secrets: legacy plaintext dual-read only; new writes use token_encrypted + token_hash, sweeper nulls this column, drop after zero-plaintext proof'],
  'public.business_webhooks.webhook_secret': ['S1', 'plaintext-debt', 'phase2-usable-secrets: legacy plaintext dual-read only; new writes use webhook_secret_encrypted, sweeper nulls this column, drop after zero-plaintext proof'],
  // Bearer-token hashing slice (D-2640..D-2643): writers store only
  // v1.<sha256(domain:token)> via security/bearerTokens; plaintext is
  // shown once. Legacy plaintext dual-reads until the sweeper converts
  // it in place, so these columns are hashed, not plaintext debt. The
  // already-hashed auth columns are recorded truthfully instead of
  // counting as usable secrets (writers verified 2026-12-22).
  'public.pending_registrations.token': ['S1', 'hashed', 'v1 bearer hash (D-2640); legacy plaintext dual-read until swept, resume rotates'],
  'public.users.email_verify_token': ['S1', 'hashed', 'v1 bearer hash (D-2640); legacy plaintext dual-read until swept or consumed'],
  'public.business_invite_tokens.token': ['S1', 'hashed', 'v1 bearer hash (D-2640); shown once at creation, never listed'],
  'public.email_unsubscribe_tokens.token': ['S1', 'hashed', 'v1 bearer hash (D-2640); legacy plaintext dual-read until swept or consumed'],
  'public.newsletter_subscribers.unsubscribe_token': ['S1', 'hashed', 'v1 bearer hash (D-2640); legacy plaintext dual-read until swept'],
  'public.learner_portfolio_links.token': ['S1', 'hashed', 'v1 bearer hash (D-2640); shown once at creation, list reads tokenOnFile only'],
  'public.learner_application_result_links.token': ['S1', 'hashed', 'v1 bearer hash (D-2640); shown once at creation, list reads tokenOnFile only'],
  'public.sms_opt_in_tokens.token': ['S1', 'hashed', 'HMAC hash of the 6-digit code under a server secret (D-2641); legacy bare hash dual-read until expiry'],
  // Read-back public-link slice (D-2820..D-2823): shown once at
  // issuance/rotation or replaced by authenticated access; writers
  // store only the v1 hash, legacy plaintext dual-reads until swept.
  'public.shared_carts.share_token': ['S1', 'hashed', 'v1 bearer <redacted> (D-2821); shown once at share, in-app reads are authenticated by share id, legacy plaintext dual-read until swept'],
  'public.business_quotes.token': ['S1', 'hashed', 'v1 bearer <redacted> (D-2822); shown once at create/send/link rotation, chat cards carry no token, legacy plaintext dual-read until swept'],
  'public.helper_quotes.token': ['S1', 'hashed', 'v1 bearer <redacted> (D-2822); chat cards carry no token, authenticated/guest access only, legacy plaintext dual-read until swept'],
  'public.business_invoices.public_token': ['S1', 'hashed', 'v1 bearer <redacted> (D-2823); shown once at create/send, every send/resend/reminder rotates, payer inbox is authenticated, legacy plaintext dual-read until swept'],
  'public.users.reset_token': ['S1', 'hashed', 'v1 bearer hash (D-2640); legacy bare SHA-256 dual-read until expiry'],
  'public.users.email_change_old_token': ['S1', 'hashed', 'v1 bearer hash (D-2640); legacy bare SHA-256 dual-read until expiry'],
  'public.users.email_change_new_token': ['S1', 'hashed', 'v1 bearer hash (D-2640); legacy bare SHA-256 dual-read until expiry'],
  'public.users.otp_code': ['S1', 'hashed', 'HMAC hash of the 6-digit code under OTP_HMAC_SECRET/JWT_SECRET; plaintext never stored'],
  'public.pending_registrations.otp_code': ['S1', 'hashed', 'HMAC hash of the 6-digit code under OTP_HMAC_SECRET/JWT_SECRET; plaintext never stored'],
  'public.sessions.refresh_token': ['S1', 'hashed', 'SHA-256 hash of the refresh token; plaintext only in the client cookie/body'],
  'public.pending_registrations.email_blind_index': ['S2', 'hashed', 'HMAC blind index (contact-email purpose) for resume/dedupe without reading plaintext email (D-2642)'],
  'public.pending_registrations.phone_blind_index': ['S2', 'hashed', 'HMAC blind index (contact-phone purpose) for lookup without reading plaintext phone (D-2642)'],
  'public.pending_registration_successor_indexes.registration_id': ['O1', 'plaintext-justified', 'Physical pending-registration UUID / FK for exact derived-sidecar ownership and cascade deletion'],
  'public.pending_registration_successor_indexes.generation_id': ['O1', 'plaintext-justified', 'Public operational successor blind-index generation ID, never key material'],
  'public.pending_registration_successor_indexes.email_blind_index': ['S2', 'hashed', 'Staged generation-bound HMAC of normalized draft email; exact plaintext uniqueness and nonunique lookup preserved'],
  'public.pending_registration_successor_indexes.phone_blind_index': ['S2', 'hashed', 'Staged generation-bound HMAC of draft phone or NULL; shared phone numbers remain legal'],
  'public.messages.content': ['S2', 'plaintext-debt', 'phase-messages: field-encrypt with messaging DEK'],
  'public.message_content_envelopes.message_id': ['O1', 'plaintext-justified', 'Row identity and FK to canonical message, required for exact encryption AAD and cascade deletion.'],
  'public.message_content_envelopes.content_encrypted': ['S2', 'encrypted', 'Staged v2 explicit messaging DEK ciphertext; AAD binds message, conversation, sender, message type and nullable client key. Canonical plaintext/FTS debt remains until verified cutover.'],
  'public.message_content_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational fixed envelope version; no body or user content.'],
  'public.message_content_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational envelope lifecycle timestamp required for rotation verification.'],
  'public.message_edit_history_envelopes.history_id': ['O1', 'plaintext-justified', 'Exact immutable edit row identity/FK required for AAD and cascade erasure.'],
  'public.message_edit_history_envelopes.previous_content_encrypted': ['S2', 'encrypted', 'Staged v2 messaging DEK ciphertext; bound to history row, parent message, conversation, sender and editor. Plaintext history remains debt until verified cutover.'],
  'public.message_edit_history_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version; no user content.'],
  'public.message_edit_history_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational envelope lifecycle timestamp for verification/rotation.'],
  'public.scheduled_message_content_envelopes.scheduled_message_id': ['O1', 'plaintext-justified', 'Immutable scheduled row identity/FK for authenticated scope and cascade erasure.'],
  'public.scheduled_message_content_envelopes.content_encrypted': ['S2', 'encrypted', 'Staged v2 messaging DEK ciphertext bound to scheduled row, conversation, sender and client key. Original scheduled body remains plaintext debt until verified cutover.'],
  'public.scheduled_message_content_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version; no user content.'],
  'public.scheduled_message_content_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational envelope lifecycle timestamp for verification/rotation.'],
  'public.message_notification_outbox_envelopes.outbox_id': ['O1', 'plaintext-justified', 'Immutable outbox identity/FK for row-bound authenticated snapshot and cascade erasure.'],
  'public.message_notification_outbox_envelopes.payload_encrypted': ['S2', 'encrypted', 'Staged JSONB containing only v2 explicit messaging DEK envelopes for exact queued body and senderName paths; bound to row/message/conversation/recipient and path. Original payload remains plaintext debt.'],
  'public.message_notification_outbox_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version; no user content.'],
  'public.message_notification_outbox_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational envelope lifecycle timestamp for verification/rotation.'],
  'public.email_digest_snapshot_envelopes.queue_id': ['O1', 'plaintext-justified', 'Exact standalone digest queue row identity/FK for authenticated snapshot and cascade erasure.'],
  'public.email_digest_snapshot_envelopes.title_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK v2 title snapshot; AAD binds queue row, recipient, type and delivery key. Original title remains plaintext debt.'],
  'public.email_digest_snapshot_envelopes.body_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK v2 exact nullable body snapshot; same row/recipient/type/key scope but distinct field AAD. Original body remains plaintext debt.'],
  'public.email_digest_snapshot_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version; no user content.'],
  'public.email_digest_snapshot_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational envelope lifecycle timestamp for verification/rotation.'],
  'public.direct_quote_lookup_challenges.zip_code_encrypted': ['S2', 'encrypted', 'Staged exact challenge ZIP audit value, address DEK bound to challenge/quote ID, token and code hash'],
  'public.direct_quote_lookup_challenges.zip_code_encryption_version': ['O1', 'plaintext-justified', 'Closed v2 challenge ZIP shadow coverage marker; no ZIP content'],
  'public.support_ai_reply_drafts.source_content_encrypted': ['S2', 'encrypted', 'V2 staged support draft source body, row/business/conversation/language/requester binding'],
  'public.support_ai_reply_drafts.draft_content_encrypted': ['S2', 'encrypted', 'V2 staged support draft reply body, row/business/conversation/language/requester binding'],
  'public.support_ai_reply_drafts.source_content_blind_index': ['S2', 'hashed', 'Scope-bound dedicated candidate generation HMAC for exact source cache; full decrypted match verification'],
  'public.support_ai_reply_drafts.source_content_index_generation': ['O1', 'plaintext-justified', 'Public opaque blind-index generation identifier; no body content'],
  'public.support_ai_reply_drafts.source_content_index_probe': ['O1', 'plaintext-justified', 'Opaque keyed HMAC of fixed public generation probe; no body or contact content'],
  'public.support_ai_reply_drafts.content_encryption_version': ['O1', 'plaintext-justified', 'Closed v2 envelope presence/version marker; no content'],
  'public.chat_message_queue.message_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK exact queue body bound to stable BIGINT row, session, sender type and nullable sender UUID; plaintext retained.'],
  'public.chat_message_queue.message_encryption_version': ['O1', 'plaintext-justified', 'Closed envelope version and staged coverage marker, no message body.'],
  'public.guest_inbound_body_envelopes.session_id': ['O1', 'plaintext-justified', 'Existing immutable guest session FK for exact inbound body scope.'],
  'public.guest_inbound_body_envelopes.message_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK exact nullable inbound body bound to session, client key, presence; original retained.'],
  'public.guest_inbound_body_envelopes.message_present': ['O1', 'plaintext-justified', 'Authenticated operational nonnull marker retains legacy unread-count semantics, including empty string.'],
  'public.guest_inbound_body_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version.'],
  'public.guest_inbound_body_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational shadow verification/rotation timestamp.'],
  'public.translation_request_content_envelopes.request_id': ['O1', 'plaintext-justified', 'Existing immutable translation request identifier/FK.'],
  'public.translation_request_content_envelopes.source_text_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK exact typed nullable raw request text, bound to row/current nullable requester/field; legacy retained.'],
  'public.translation_request_content_envelopes.normalized_source_text_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK exact typed nullable normalized request source; row/current nullable requester/field bound; legacy retained.'],
  'public.translation_request_content_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version.'],
  'public.translation_request_content_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational shadow verification/rotation timestamp.'],
  'public.translation_cache_content_envelopes.translation_id': ['O1', 'plaintext-justified', 'Existing immutable shared translation cache row/FK.'],
  'public.translation_cache_content_envelopes.normalized_source_text_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK exact SQL cache source, bound to row/cache key/languages/field; legacy retained.'],
  'public.translation_cache_content_envelopes.translated_text_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK exact SQL cache translated output, bound to row/cache key/languages/field; legacy retained.'],
  'public.translation_cache_content_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version.'],
  'public.translation_cache_content_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational shadow verification/rotation timestamp.'],
  'public.support_transcript_content_envelopes.transcript_id': ['O1', 'plaintext-justified', 'Existing immutable transcript identifier/FK for exact snapshot scope.'],
  'public.support_transcript_content_envelopes.redacted_text_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK encrypted exact post-redaction snapshot, row/conversation/creator/count/expiry bound; original plaintext retained pending proof.'],
  'public.support_transcript_content_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version.'],
  'public.support_transcript_content_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational shadow verification/rotation timestamp.'],
  'public.saved_search_content_envelopes.saved_search_id': ['O1', 'plaintext-justified', 'Immutable saved-search FK and authenticated row identity.'],
  'public.saved_search_content_envelopes.name_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK encrypted saved-search name bound to row, owner and field. Legacy name uniqueness remains plaintext debt.'],
  'public.saved_search_content_envelopes.query_encrypted': ['S2', 'encrypted', 'Staged explicit messaging DEK encrypted exact saved-search query bound to row, owner and field. Original query remains plaintext debt.'],
  'public.saved_search_content_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version.'],
  'public.saved_search_content_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational shadow rotation timestamp.'],
  'public.new_message_notification_envelopes.notification_id': ['O1', 'plaintext-justified', 'Immutable notification identity/FK for authenticated per-field display snapshots.'],
  'public.new_message_notification_envelopes.title_encrypted': ['S2', 'encrypted', 'Staged v2 explicit messaging DEK localized title for exact new_message notification row, recipient, type and nullable delivery key, field-bound. Original title remains debt.'],
  'public.new_message_notification_envelopes.body_encrypted': ['S2', 'encrypted', 'Staged v2 explicit messaging DEK localized body for exact new_message notification row, recipient, type and nullable delivery key, field-bound. Original body remains debt.'],
  'public.new_message_notification_envelopes.encryption_version': ['O1', 'plaintext-justified', 'Operational envelope version; no user content.'],
  'public.new_message_notification_envelopes.updated_at': ['O1', 'plaintext-justified', 'Operational envelope rotation/verification timestamp.'],
  // Booking/chat/contact slice (D-2860..D-2862): shown once at
  // issuance/replacement/renewal/delivery or replaced by authenticated
  // access; writers store only the v1 hash, legacy plaintext dual-reads
  // until swept. Booking update email is field-encrypted; users email/
  // phone plaintext stays debt with the blind-index path live.
  'public.booking_requests.recipient_token': ['S1', 'hashed', 'v1 bearer hash (D-2860); shown once at create/replace/renew, account recipient is authenticated, legacy plaintext dual-read until swept'],
  'public.booking_requests.status_token': ['S1', 'hashed', 'v1 bearer hash (D-2860); shown once at create/replace/renew, account site contact is authenticated, legacy plaintext dual-read until swept'],
  'public.booking_sponsorships.invite_token': ['S1', 'hashed', 'v1 bearer hash (D-2860); shown once at invite and emailed to the sponsor, legacy plaintext dual-read until swept'],
  'public.booking_link_deliveries.token': ['S1', 'hashed', 'v1 bearer hash (D-2860); alternate-delivery credential shown once at delivery, revoked with the role link'],
  'public.chat_agreements.token': ['S1', 'hashed', 'v1 bearer hash (D-2861); markers/cards carry no token, participant/guest access only, legacy plaintext dual-read until swept'],
  'public.booking_link_update_emails.email': ['S2', 'plaintext-debt', 'phase2-contact: legacy plaintext dual-read only; new writes use email_encrypted + email_blind_index (D-2862), sweeper nulls this column, drop after zero-plaintext proof'],
  'public.booking_link_update_emails.email_blind_index': ['S2', 'hashed', 'HMAC blind index (contact-email purpose) for dedupe/removal without reading plaintext (D-2862)'],
  'public.booking_update_email_successor_indexes.update_email_id': ['O1', 'plaintext-justified', 'Exact source subscription UUID, primary/foreign key for candidate invalidation and cascade'],
  'public.booking_update_email_successor_indexes.booking_id': ['O1', 'plaintext-justified', 'Operational booking UUID for exact scoped successor uniqueness; no bearer credential'],
  'public.booking_update_email_successor_indexes.link_kind': ['O1', 'plaintext-justified', 'Operational recipient/site-contact discriminator for scoped duplicate protection'],
  'public.booking_update_email_successor_indexes.generation_id': ['O1', 'plaintext-justified', 'Public operational successor blind-index generation ID; no key material'],
  'public.booking_update_email_successor_indexes.email_blind_index': ['S2', 'hashed', 'Staged generation-bound update email HMAC; unique only per booking/link-kind/generation'],
  'public.booking_link_deliveries.delivered_to_email': ['S2', 'plaintext-debt', 'phase2-contact: legacy plaintext only; new deliveries record delivered_to_email_blind_index and never the address (D-2862), sweeper nulls this column'],
  'public.booking_link_deliveries.delivered_to_email_blind_index': ['S2', 'hashed', 'HMAC blind index (contact-email purpose) proving the delivery address without storing it (D-2862)'],
  'public.users.contact_credential_generation': ['O1', 'plaintext-justified', 'Database-managed monotonic revision binding OTP/reset claims to the current contact tuple; no secret or contact value'],
  'public.users.email_blind_index': ['S2', 'hashed', 'HMAC blind index (contact-email purpose) for login/contact lookup (D-2862)'],
  'public.users.phone_blind_index': ['S2', 'hashed', 'HMAC blind index (contact-phone purpose) for phone lookup (D-2862)'],
  // Additive source-disabled users-contact successor generation. Keep hashes
  // outside users so legacy SELECT * cannot expose them.
  'public.user_contact_successor_indexes.user_id': ['O1', 'plaintext-justified', 'Owner user UUID primary/foreign key for revocable successor BI sidecar'],
  'public.user_contact_successor_indexes.generation_id': ['O1', 'plaintext-justified', 'Public operational successor blind-index generation ID; never a key'],
  'public.user_contact_successor_indexes.email_blind_index': ['S2', 'hashed', 'Staged generation-bound HMAC of normalized user email; exact scoped proof only, no runtime switch'],
  'public.user_contact_successor_indexes.phone_blind_index': ['S2', 'hashed', 'Staged generation-bound HMAC of canonical profile phone or NULL; shared phone numbers remain legal'],
  'public.users.is_internal_contact_domain': ['O1', 'plaintext-justified', 'Server-derived operational boolean for the existing internal contact-domain exclusion; caller-specific placeholder ID predicates remain separate; contains no contact identifier. NULL means unclassified pending verified backfill.'],
  'public.users.email': ['S2', 'plaintext-debt', 'phase2-contact: dual-write leg 1 live (D-3100), every writer persists email_encrypted + email_blind_index with plaintext; leg 2 migrates reads, then plaintext drops after sweeper proof'],
  'public.users.phone': ['S2', 'plaintext-debt', 'phase2-contact: dual-write leg 1 live (D-3100), every writer persists phone_encrypted + phone_blind_index with plaintext; leg 2 migrates reads, then plaintext drops after sweeper proof'],
  'public.users.password_hash': ['S1', 'hashed', 'bcrypt cost 12'],
  'public.verify_embeddings.ciphertext': ['S2', 'encrypted', 'per-tenant HKDF, parent key versioned Phase 1'],
  'public.encryption_rotation_runs.report': ['O1', 'plaintext-justified', 'Operational sweep counts and key ids only; never contains plaintext or key material.'],
  // Merchant home v2 (D-2313): channel/exception_key are closed enums
  // generated by the service (check-constrained / whitelisted kinds),
  // actor columns are user FKs; the free-text reason stays S3 debt.
  'public.restaurant_channel_pauses.channel': ['O1', 'plaintext-justified', 'Closed channel enum (online/in_store/marketplace), check-constrained; not user content.'],
  'public.restaurant_channel_pauses.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_channel_pauses.cleared_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  // Didit money-tier ledger: closed enums generated by the routing
  // service; sensitive detail is detail_ciphertext only.
  'public.verification_event_ledger.provider': ['O1', 'plaintext-justified', 'Closed provider enum (didit); not user content.'],
  'public.verification_event_ledger.workflow_tier': ['O1', 'plaintext-justified', 'Closed workflow-tier enum (base/money), check-constrained; not user content.'],
  'public.verification_event_ledger.purpose': ['O1', 'plaintext-justified', 'Service-normalized routing purpose label; not user content.'],
  'public.verification_event_ledger.result': ['O1', 'plaintext-justified', 'Closed verification-result enum, check-constrained; not user content.'],
  'public.restaurant_channel_pauses.reason': ['S3', 'plaintext-debt', 'phase2-personal: operator-authored pause reason, field-encrypt'],
  'public.restaurant_exception_snoozes.exception_key': ['O1', 'plaintext-justified', 'Service-generated exception key (whitelisted kind, store segment, channel); not user content.'],
  'public.restaurant_exception_snoozes.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_exception_snoozes.cleared_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  // Portal Phase 2 offline punches (D-2345): closed enums, actor FKs,
  // and the device PUBLIC key are operational; payload (coordinates,
  // attestation), device label, and manager note stay named S3 debt.
  'public.business_staff_offline_devices.public_key_jwk': ['O1', 'plaintext-justified', 'ECDSA P-256 public key only; the private key never leaves the device and no signing secret is stored.'],
  'public.business_staff_offline_devices.revoked_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.business_staff_offline_punch_events.action': ['O1', 'plaintext-justified', 'Closed punch-action enum (clock_in/clock_out/break_start/break_end), check-constrained; not user content.'],
  'public.business_staff_offline_punch_events.result': ['O1', 'plaintext-justified', 'Closed sync-result enum (applied/conflict), check-constrained; not user content.'],
  'public.business_staff_offline_punch_events.conflict_reason': ['O1', 'plaintext-justified', 'Service-generated conflict reason code from a closed set; not user content.'],
  'public.business_staff_offline_punch_resolutions.resolution': ['O1', 'plaintext-justified', 'Closed resolution enum (acknowledged), check-constrained; not user content.'],
  'public.business_staff_offline_punch_resolutions.resolved_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_exception_snoozes.reason': ['S3', 'plaintext-debt', 'phase2-personal: operator-authored snooze reason, field-encrypt'],
  // Runner Phase 2 (D-2356..D-2360): actor FKs and the service-generated
  // idempotency key are operational; free-text reasons, recipient name,
  // and artifact reference stay named S3 debt. Proof codes are hash-only.
  'public.restaurant_runner_cash_ledger_events.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key (settlement-event/correction/backfill ids); carries no user content.'],
  'public.restaurant_runner_proofs.disputed_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_proofs.dispute_resolved_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_tasks.proof_code_issued_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_settlements.paid_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_settlements.reversed_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  // Portal Phase 1 shift ledger (D-2385..D-2388): closed enums, actor
  // FKs, hashes, and the service-generated idempotency key are
  // operational; payload is whitelist-minimized in the service (no
  // coordinates/IP/PIN/description); free-text reasons stay named debt.
  'public.restaurant_shift_ledger_events.event_type': ['O1', 'plaintext-justified', 'Closed ledger event-type enum, check-constrained; not user content.'],
  'public.restaurant_shift_ledger_events.actor_role': ['O1', 'plaintext-justified', 'Closed actor-role enum (employee/manager/system), check-constrained; not user content.'],
  'public.restaurant_shift_ledger_events.source': ['O1', 'plaintext-justified', 'Closed source enum (portal/manager/offline_sync/system), check-constrained; not user content.'],
  'public.restaurant_shift_ledger_events.actor_user_id': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_shift_ledger_events.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key (fact ids); carries no user content.'],
  'public.restaurant_shift_ledger_events.store_timezone': ['O1', 'plaintext-justified', 'IANA timezone code of the store at punch time; needed to render work dates.'],
  'public.restaurant_shift_ledger_disputes.category': ['O1', 'plaintext-justified', 'Closed dispute-category enum, check-constrained; not user content.'],
  'public.restaurant_shift_ledger_disputes.resolved_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  // Runner Phase 4 independent tier (D-2398): actor FKs operational;
  // suspension/appeal/status free text stays named S3 debt.
  'public.restaurant_runner_independent_profiles.invited_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_independent_profiles.vehicle_verified_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_independent_store_optins.invited_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_independent_store_settings.updated_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.restaurant_runner_independent_profiles.suspended_reason': ['S3', 'plaintext-debt', 'phase2-personal: manager-authored suspension reason, field-encrypt'],
  'public.restaurant_runner_independent_profiles.appeal_text': ['S3', 'plaintext-debt', 'phase2-personal: runner-authored appeal text, field-encrypt'],
  'public.restaurant_runner_independent_store_optins.status_reason': ['S3', 'plaintext-debt', 'phase2-personal: manager-authored status reason, field-encrypt'],
  // Franchise remainder (D-2443, D-2444): ISO currency code for the
  // capital amount and the two-way candidate/promoted location FKs;
  // operational identifiers, no user content.
  'public.franchise_applications.capital_currency': ['O1', 'plaintext-justified', 'ISO 4217 currency code stamped at intake for the capital amount; needed for money formatting and jurisdiction rules.'],
  'public.franchise_locations.candidate_location_id': ['O1', 'plaintext-justified', 'Foreign key to the candidate location this location was promoted from; carries no user content.'],
  'public.franchise_candidate_locations.promoted_location_id': ['O1', 'plaintext-justified', 'Foreign key to the location this candidate was promoted into; carries no user content.'],
  // Writing Assistant (2026-12-22): actor FK and closed enums generated
  // or whitelisted by the service (surface falls back to 'other', action
  // is 'check' or a rewrite mode, tone is whitelist-checked against
  // TONES in writingAssistantStore before storage); the owner-typed
  // style-guide terms stay named S3 JSONB debt.
  'public.writing_assistant_settings.updated_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.writing_assistant_usage.surface': ['O1', 'plaintext-justified', 'Closed surface enum whitelisted in the route (unknown values store as other); not user content.'],
  'public.writing_assistant_usage.action': ['O1', 'plaintext-justified', 'Closed action enum generated by the route (check/rewrite/tone/clarity/translate); not user content.'],
  'public.writing_style_guides.tone': ['O1', 'plaintext-justified', 'Closed tone enum whitelist-checked against TONES in the store before storage; not user content.'],
  // Persisted restaurant order quotes (2026-12-22): payment_mode and
  // order_source are closed enums validated before the quote is
  // persisted (normalizeFoodPaymentMode / VALID_ORDER_SOURCES), and
  // the snapshot's sole writer stores only server-priced cent amounts
  // plus menu item ids and quantities; no user content, contact
  // detail, address, or free text is written to any of the three.
  'public.food_order_quotes.payment_mode': ['O1', 'plaintext-justified', 'Closed canonical payment-mode enum validated by normalizeFoodPaymentMode before persisting; not user content.'],
  'public.food_order_quotes.order_source': ['O1', 'plaintext-justified', 'Closed order-source enum (mobile/web/kiosk/counter/tablet) validated before persisting; not user content.'],
  'public.food_order_quotes.snapshot': ['O1', 'plaintext-justified', 'Server-priced quote snapshot written by one call site: cent amounts, menu item ids, and quantities only; no user content.'],
  // Portal shift versions (D-2600): source is a closed CHECK enum set
  // only by the capture trigger, and rule_snapshot is written only by
  // that trigger from jurisdiction/labor-policy numeric parameters; no
  // user content. The frozen hourly wage and role label stay named
  // payroll/personal debt like their source columns.
  'public.business_staff_shift_versions.source': ['O1', 'plaintext-justified', 'Closed source enum (published/edited/cancelled/reassigned/backfill) CHECK-constrained and set only by the capture trigger; not user content.'],
  'public.business_staff_shift_versions.rule_snapshot': ['O1', 'plaintext-justified', 'Trigger-written snapshot of jurisdiction and labor-policy numeric parameters only; no user content.'],
  // Local Economy P1 (D-2499): registry display names/slugs/codes are
  // public-by-design directory fields shown to invited residents; actor
  // FKs and service-generated idempotency keys are operational; the meter
  // reference is hash + last-4 only, never the full reference.
  'public.le_towns.name': ['O1', 'plaintext-justified', 'Public-by-design town display name in the service directory.'],
  'public.le_towns.slug': ['O1', 'plaintext-justified', 'Public-by-design town URL slug in the service directory.'],
  'public.le_towns.region_code': ['O1', 'plaintext-justified', 'Coarse region code needed for service-area matching; not user content.'],
  'public.le_operators.name': ['O1', 'plaintext-justified', 'Public-by-design operator display name; tenant identity leads every facility surface.'],
  'public.le_facilities.name': ['O1', 'plaintext-justified', 'Public-by-design facility display name in the service directory.'],
  'public.le_service_offerings.name': ['O1', 'plaintext-justified', 'Public-by-design service display name in the service directory.'],
  'public.le_subsidies.name': ['O1', 'plaintext-justified', 'Public-by-design subsidy program display name shown beside charges.'],
  'public.le_stock_items.name': ['O1', 'plaintext-justified', 'Public-by-design pharmacy stock display name in the service directory.'],
  'public.le_stock_items.item_code': ['O1', 'plaintext-justified', 'Operator catalog item code; carries no user content.'],
  'public.le_consent_records.consent_version_code': ['O1', 'plaintext-justified', 'Consent text version marker needed to prove which version was granted.'],
  'public.le_meter_accounts.meter_ref_last4': ['S2', 'hashed', 'Display last-4 of the meter reference only; the full reference is stored as meter_ref_hash'],
  'public.le_meter_accounts.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_appointments.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_tickets.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_charges.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_charges.receipt_ref': ['O1', 'plaintext-justified', 'Operator cash-receipt reference needed to reconcile attested settlement; carries no user content.'],
  'public.le_audit_events.entity_kind': ['O1', 'plaintext-justified', 'Closed entity-kind label generated by the service; not user content.'],
  'public.le_audit_events.action': ['O1', 'plaintext-justified', 'Closed audit action label generated by the service; not user content.'],
  'public.le_towns.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_operators.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_facilities.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_service_offerings.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_tariffs.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_subsidies.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_charges.settled_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_tickets.priority': ['O1', 'plaintext-justified', 'Closed priority enum (low/normal/high/urgent), check-constrained; not user content.'],
  // Verify products (D-2513..D-2518): closed enums and operational
  // references generated by the service. Subject/consent/referral
  // references are hash-only (name rules classify them S1 hashed);
  // no document, face, or contact data column exists in these tables.
  'public.verify_provider_sessions.product': ['O1', 'plaintext-justified', 'Closed Verify product enum, check-constrained; not user content.'],
  'public.verify_provider_sessions.provider': ['O1', 'plaintext-justified', 'Closed provider enum (didit/station), check-constrained; not user content.'],
  'public.verify_provider_sessions.provider_session_id': ['O1', 'plaintext-justified', 'Provider session reference needed to settle the signed webhook verdict; carries no subject data.'],
  'public.verify_provider_sessions.idempotency_key': ['O1', 'plaintext-justified', 'Tenant-supplied deduplication key scoped to the tenant; carries no subject data.'],
  'public.verify_tenants.webhook_url': ['O1', 'plaintext-justified', 'Tenant business webhook endpoint configured by an admin; validated public HTTPS, not personal data.'],
  'public.verify_webhook_deliveries.product': ['O1', 'plaintext-justified', 'Closed Verify product enum, check-constrained; not user content.'],
  'public.verify_webhook_deliveries.verdict': ['O1', 'plaintext-justified', 'Closed verdict enum (pass/fail/review); the event tenants buy, no biometric data.'],
  'public.verify_webhook_deliveries.last_error_code': ['O1', 'plaintext-justified', 'Service-generated delivery error code from a closed set; never a response body.'],
  'public.verify_print_jobs.payment_status': ['O1', 'plaintext-justified', 'Closed payment-status enum, check-constrained; not user content.'],
  'public.verify_print_jobs.credential_id': ['O1', 'plaintext-justified', 'Foreign key to the printed credential row; the credential token itself is never stored.'],
  'public.verify_print_jobs.reissue_of_credential_id': ['O1', 'plaintext-justified', 'Foreign key to the rotated prior credential row; no token is stored.'],
  'public.verify_print_jobs.requested_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.verify_print_jobs.printed_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  // Local Economy P2: alert titles and market-price names/codes/units are
  // public-by-design directory fields; idempotency keys and actor FKs are
  // operational. Milestone/alert narrative is encrypted (above).
  'public.le_emergency_alerts.title': ['O1', 'plaintext-justified', 'Public-by-design emergency alert headline published to invited residents of the town.'],
  'public.le_emergency_alerts.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_market_prices.name': ['O1', 'plaintext-justified', 'Public-by-design market price display name in the service directory.'],
  'public.le_market_prices.item_code': ['O1', 'plaintext-justified', 'Operator catalog item code; carries no user content.'],
  'public.le_market_prices.unit_kind': ['O1', 'plaintext-justified', 'Closed-ish unit label (item/kg/bag) needed to render the published price; not user content.'],
  'public.le_market_prices.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_emergency_alerts.severity': ['O1', 'plaintext-justified', 'Closed severity enum (info/warning/critical), check-constrained; not user content.'],
  'public.le_contract_milestones.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  // Local Economy P3: idempotency/client submission keys, actor FKs and
  // closed enums are operational; offline submissions store no payload.
  'public.le_care_plans.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_savings_plans.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_safety_checkins.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_offline_submissions.client_submission_id': ['O1', 'plaintext-justified', 'Client-generated deduplication key for offline sync; carries no user content.'],
  'public.le_offline_submissions.error_code': ['O1', 'plaintext-justified', 'Closed service error code from offline sync; not user content.'],
  'public.le_partner_grants.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_partner_reviews.decision': ['O1', 'plaintext-justified', 'Closed partner decision enum (approved/rejected), check-constrained; not user content.'],
  'public.le_partner_grants.scope': ['O1', 'plaintext-justified', 'Closed partner-scope enum, check-constrained; not user content.'],
  // Local Economy remainder (D-2900..D-2906): closed enums, dedupe and
  // idempotency keys, lot codes and actor FKs are operational. The
  // notification outbox stores no narrative or amount; document title
  // and reference, referral reason and dispute detail are encrypted
  // (above); receipt references reconcile attested cash settlement.
  'public.le_notification_outbox.event_kind': ['O1', 'plaintext-justified', 'Closed local-economy event-kind enum, check-constrained; not user content.'],
  'public.le_notification_outbox.entity_kind': ['O1', 'plaintext-justified', 'Closed entity-kind label generated by the service; not user content.'],
  'public.le_notification_outbox.dedupe_key': ['O1', 'plaintext-justified', 'Service-generated notification deduplication key; carries no user content.'],
  'public.le_notification_outbox.last_error_code': ['O1', 'plaintext-justified', 'Closed delivery error code from the notification worker; never a response body.'],
  'public.le_documents.kind': ['O1', 'plaintext-justified', 'Closed document-kind enum, check-constrained; not user content.'],
  'public.le_documents.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_document_shares.scope': ['O1', 'plaintext-justified', 'Closed document-share scope enum, check-constrained; not user content.'],
  'public.le_referrals.kind': ['O1', 'plaintext-justified', 'Closed referral-kind enum, check-constrained; not user content.'],
  'public.le_referrals.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_inventory_lots.lot_code': ['O1', 'plaintext-justified', 'Operator lot/batch code for FEFO stock truth; carries no user content.'],
  'public.le_inventory_lots.received_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_savings_withdrawals.receipt_ref': ['O1', 'plaintext-justified', 'Operator cash-receipt reference needed to reconcile attested payout; carries no user content.'],
  'public.le_savings_withdrawals.attested_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_savings_withdrawals.resolved_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_savings_withdrawals.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_settlement_batches.created_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_settlement_batches.approved_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_settlement_batches.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  'public.le_settlement_lines.kind': ['O1', 'plaintext-justified', 'Closed settlement-line kind enum, check-constrained; not user content.'],
  'public.le_settlement_lines.receipt_ref': ['O1', 'plaintext-justified', 'Operator cash-receipt reference needed to reconcile attested payout; carries no user content.'],
  'public.le_settlement_lines.attested_by': ['O1', 'plaintext-justified', 'Actor user foreign key needed for audit attribution; carries no user content.'],
  'public.le_settlement_lines.idempotency_key': ['O1', 'plaintext-justified', 'Service-generated deduplication key; carries no user content.'],
  // Clinic module Phase 1 (goal_9dcda01bcd86): patient identity, contact,
  // and clinical free text exist ONLY as envelope ciphertext plus HMAC
  // blind indexes; the plaintext columns below are closed enums, dates,
  // counters, and actor FKs. Zero new plaintext debt by design.
  'public.clinics.name': ['O1', 'plaintext-justified', 'Clinic facility display name, public-by-design for the tenant workspace header; not a person.'],
  'public.clinics.commune': ['O1', 'plaintext-justified', 'Coarse facility geography (commune) needed for service-area display; not a person address.'],
  'public.clinics.department': ['O1', 'plaintext-justified', 'Coarse facility geography (department) needed for service-area display; not a person address.'],
  'public.clinics.phone_blind_index': ['S3', 'hashed', 'HMAC blind index of the clinic facility phone for exact lookup; the number itself is never stored.'],
  'public.clinics.default_currency': ['O1', 'plaintext-justified', 'Closed HTG/USD billing currency code for the facility.'],
  'public.clinics.timezone': ['O1', 'plaintext-justified', 'Facility IANA timezone driving the clinic local day and queue counters.'],
  'public.clinics.next_patient_seq': ['O1', 'plaintext-justified', 'Per-clinic patient-code sequence counter; carries no user content.'],
  'public.clinic_staff.role': ['O1', 'plaintext-justified', 'Closed clinic staff role enum, check-constrained; authorization data, not user content.'],
  'public.clinic_patients.patient_code': ['O1', 'plaintext-justified', 'Clinic-scoped human patient code (P-00001) printed on the patient card; identifies the record inside one clinic only.'],
  'public.clinic_patients.identity_encrypted': ['S2', 'encrypted', 'v2 envelope (purpose contact): patient names, phones, address, emergency contact, DOB, age and sex JSON; legacy structured columns forced to empty sentinels.'],
  'public.clinic_patients.phone_blind_index': ['S3', 'hashed', 'HMAC blind index (contact-phone) of the patient primary phone for exact lookup; the number itself is never stored.'],
  'public.clinic_patients.clinical_profile_encrypted': ['S2', 'encrypted', 'v2 envelope (purpose identity): allergies, chronic conditions, standing notes and blood type JSON; legacy blood type column forced empty.'],
  'public.clinic_patients.sex': ['S2', 'never-stored', 'Patient-linked sex is carried in the authorized contact envelope; validated CHECK (sex=unknown) forces legacy column to an empty sentinel.'],
  'public.clinic_patients.date_of_birth': ['S3', 'never-stored', 'Birth date is in the row-bound contact envelope; validated CHECK (date_of_birth IS NULL) prevents plaintext storage.'],
  'public.clinic_patients.age_years': ['S3', 'never-stored', 'Patient-linked approximate age is in the row-bound contact envelope; validated CHECK (age_years IS NULL) prevents plaintext storage.'],
  'public.clinic_patients.blood_type': ['S2', 'never-stored', 'Clinical blood type is in the row-bound clinical-only profile envelope; validated CHECK (blood_type IS NULL) prevents plaintext storage.'],
  'public.clinic_patients.merged_into_patient_id': ['O1', 'plaintext-justified', 'Surviving chart id recorded when a duplicate chart is merged into it; an internal record pointer with no patient content.'],
  'public.clinic_daily_counters.counter_date': ['O1', 'plaintext-justified', 'Clinic local calendar date for the daily queue counter.'],
  'public.clinic_daily_counters.last_token': ['O1', 'plaintext-justified', 'Last queue token issued that day; aggregate counter, not user content.'],
  'public.clinic_visits.visit_date': ['O1', 'plaintext-justified', 'Clinic local visit date needed for the daily queue and visit history.'],
  'public.clinic_visits.queue_token': ['O1', 'plaintext-justified', 'Daily walk-in queue token number; identifies the visit inside one clinic day only.'],
  'public.clinic_visits.visit_type': ['O1', 'plaintext-justified', 'Closed visit-type enum, check-constrained.'],
  'public.clinic_visits.status': ['O1', 'plaintext-justified', 'Closed visit status enum, check-constrained; drives the queue state machine.'],
  'public.clinic_visits.encounter_encrypted': ['S2', 'encrypted', 'v2 envelope (purpose identity): chief complaint, diagnosis, treatment notes and numeric vital measurements JSON; legacy vitals column forced empty.'],
  'public.clinic_visits.vitals': ['S2', 'never-stored', 'Patient-linked clinical vital measurements are sensitive even when numeric. Validated CHECK (vitals = empty JSON object) prevents raw values; all vitals stored in encounter_encrypted, legacy nonempty values block migration.', 'clinic-vitals-empty-sentinel'],
  // Clinic Phase 3 pharmacy (goal_9dcda01bcd86): catalog and stock data
  // are clinic operations data, not patient data. The only patient-linked
  // free text is the prescription instructions, envelope-encrypted like
  // the visit encounter.
  'public.clinic_medications.name': ['O1', 'plaintext-justified', 'Medication catalog display name for the clinic pharmacy; product data, not a person.'],
  'public.clinic_medications.generic_name': ['O1', 'plaintext-justified', 'Medication generic name in the clinic catalog; product data, not a person.'],
  'public.clinic_medications.strength': ['O1', 'plaintext-justified', 'Medication strength label (for example 500mg) in the clinic catalog; product data.'],
  'public.clinic_medications.form': ['O1', 'plaintext-justified', 'Closed medication form enum, check-constrained.'],
  'public.clinic_medications.unit_label': ['O1', 'plaintext-justified', 'Dispensing unit label (tablet, ml, vial) for stock counts; product data.'],
  'public.clinic_stock_lots.batch_number': ['O1', 'plaintext-justified', 'Supplier batch/lot number printed on the medication packaging; needed for recalls and expiry control, not a person.'],
  'public.clinic_stock_lots.cost_currency': ['O1', 'plaintext-justified', 'Closed HTG/USD code for the lot acquisition cost.'],
  'public.clinic_prescriptions.instructions_encrypted': ['S2', 'encrypted', 'v2 envelope (purpose identity): dosage, frequency, duration, and patient instructions JSON; no plaintext copy exists.'],
  'public.clinic_dispenses.operation_id': ['O1', 'plaintext-justified', 'Opaque caller UUID required for new dispense, unique per clinic; binds retry to existing actor, prescription and quantity, not a credential. Historical NULL retained.'],
  'public.clinic_dispenses.void_reason': ['O1', 'plaintext-justified', 'Staff-entered reason for voiding a dispense (for example wrong medication pulled); operational audit text about the stock action, contains no clinical notes by design.'],
  'public.clinic_stock_movements.movement_type': ['O1', 'plaintext-justified', 'Closed stock movement enum, check-constrained.'],
  'public.clinic_stock_movements.reason': ['O1', 'plaintext-justified', 'Staff-entered reason for a manual stock adjustment or waste entry; operational audit text about inventory, contains no patient data by design.'],
  'public.clinic_appointments.reason_encrypted': ['S2', 'encrypted', 'v2 envelope (purpose identity): appointment reason for visit JSON; no plaintext copy exists.'],
  // Clinic Phase 4 billing (goal_9dcda01bcd86): amounts ride the
  // numeric/money rules; the text columns are operational records
  // about services and money, written by staff about the transaction,
  // never clinical notes or patient free text.
  'public.clinics.credit_usd_htg_rate': ['O1', 'plaintext-justified', 'Clinic-configured HTG per USD rate used to accept OxSteed Credit against HTG invoices; snapshotted onto each payment.'],
  'public.clinic_invoices.invoice_number': ['O1', 'plaintext-justified', 'Per-clinic sequential invoice number (INV-00001) printed on the patient bill; identifies the document inside one clinic only.'],
  'public.clinic_invoices.discount_reason': ['O1', 'plaintext-justified', 'Staff-entered reason for a waiver or sliding-scale discount (for example indigent care); operational audit text about the money decision.'],
  'public.clinic_invoices.void_reason': ['O1', 'plaintext-justified', 'Staff-entered reason for voiding an invoice; operational audit text about the money record.'],
  'public.clinic_invoice_lines.description': ['O1', 'plaintext-justified', 'Bill line description: a service name or a medication name and strength copied from the catalog; operational billing text, not clinical notes.'],
  'public.clinic_payments.operation_id': ['O1', 'plaintext-justified', 'Opaque caller UUID required for new recorded cash payment, unique per clinic; retry only, never settlement evidence or credential. Historical NULL retained.'],
  'public.clinic_payments.tender': ['O1', 'plaintext-justified', 'Closed tender enum, check-constrained (cash HTG, cash USD, OxSteed Credit).'],
  'public.clinic_payments.reference': ['O1', 'plaintext-justified', 'Payment reference shown by the payer (the OxSteed Credit transaction reference); an opaque transaction identifier used for reconciliation matching, not a credential.'],
  'public.clinic_payments.void_reason': ['O1', 'plaintext-justified', 'Staff-entered reason for voiding a payment; operational audit text about the money record.'],
  // Clinic Phase 5 lab (goal_9dcda01bcd86): the catalog is clinic
  // operations data. Result content and flags disclose clinical
  // information even if coded/numeric, so all are encrypted.
  'public.clinic_lab_tests.name': ['O1', 'plaintext-justified', 'Lab test catalog display name; product data, not a person.'],
  'public.clinic_lab_tests.code': ['O1', 'plaintext-justified', 'Short lab test code printed on sample labels and result sheets; product data.'],
  'public.clinic_lab_tests.unit_label': ['O1', 'plaintext-justified', 'Result unit label for the test (for example g/dL); product data.'],
  'public.clinic_lab_tests.reference_range': ['O1', 'plaintext-justified', 'Reference range text for the test, printed on result sheets; product data.'],
  'public.clinic_lab_orders.sample_code': ['O1', 'plaintext-justified', 'Per-clinic sequential sample code (LAB-00001) printed on the sample label; identifies the sample inside one clinic only.'],
  'public.clinic_lab_orders.result_value_encrypted': ['S2', 'encrypted', 'v2 envelope (identity): clinical value including coded or numeric result; authenticated to exact lab order ID and column, no plaintext copy.'],
  'public.clinic_lab_orders.result_flag_encrypted': ['S2', 'encrypted', 'v2 envelope (identity): validated closed clinical flag including positive/negative; authenticated to exact lab order ID and column, no plaintext copy.'],
  'public.clinic_lab_orders.result_notes_encrypted': ['S2', 'encrypted', 'v2 envelope (purpose identity): free-text result interpretation notes JSON; no plaintext copy exists.'],
  // Clinic Phase 6 reminders (goal_9dcda01bcd86): the message can
  // reference the patient's care, so it is encrypted; kind and
  // channel are closed enums.
  'public.clinic_reminders.message_encrypted': ['S2', 'encrypted', 'v2 envelope (purpose identity): reminder message JSON; no plaintext copy exists.'],
  'public.clinic_reminders.kind': ['O1', 'plaintext-justified', 'Closed reminder kind enum, check-constrained (appointment, follow_up, medication, lab_result, custom).'],
  'public.clinic_reminders.channel': ['O1', 'plaintext-justified', 'Closed contact channel enum, check-constrained (whatsapp, phone_call, in_person).'],
  // Clinic access audit (review findings 13/14): who opened which
  // chart, in which role. Operational accountability data about
  // staff, not patient content.
  'public.clinic_access_log.actor_role': ['O1', 'plaintext-justified', 'The clinic role the staff member held when they opened the chart; one of the closed clinic role set.'],
  'public.clinic_access_log.action': ['O1', 'plaintext-justified', 'Fixed operational audit action labels, including distinct chart identity/clinical/history, lab result, prescription and reminder reads; no clinical content.'],
  // Clinic lab corrections have their own per-row bound envelopes.
  // The order's prior values and notes are authenticated before a
  // new amendment is appended; ciphertext is never copied across IDs.
  'public.clinic_lab_result_amendments.revision': ['O1', 'plaintext-justified', 'Monotonic correction sequence scoped to the lab order; operational chronology only, no clinical content.'],
  'public.clinic_lab_result_amendments.previous_value_encrypted': ['S2', 'encrypted', 'v2 envelope (identity): superseded result value, re-encrypted to this amendment ID and column with parent and revision authenticated in payload, no plaintext copy.'],
  'public.clinic_lab_result_amendments.previous_flag_encrypted': ['S2', 'encrypted', 'v2 envelope (identity): superseded clinical flag, re-encrypted to this amendment ID and column with parent and revision authenticated in payload, no plaintext copy.'],
  'public.clinic_lab_result_amendments.previous_notes_encrypted': ['S2', 'encrypted', 'v2 envelope (identity): superseded interpretation notes re-encrypted to this amendment ID/table/column with parent and revision authenticated in payload, never copied from the order envelope.'],
  'public.clinic_lab_result_amendments.reason_encrypted': ['S2', 'encrypted', 'v2 envelope (identity): staff-entered correction reason may contain clinical information; authenticated to this amendment ID and column with parent and revision authenticated in payload, no plaintext copy.'],
};

const O1_JUSTIFICATIONS = {
  id: 'Row identifier or foreign key needed for joins and references; carries no user content.',
  timestamp: 'Operational timestamp needed for ordering, expiry, and audit sequencing.',
  status: 'Workflow status/enum needed for state machines and filtering; not user content.',
  money: 'Ledger amount/balance/rate needed for money math under integrity protection; people and destinations around it are S2.',
  currency: 'Currency/locale/country code needed for formatting and jurisdiction rules.',
  flag: 'Boolean operational flag needed for workflow gating.',
  count: 'Aggregate counter needed for limits and reporting; not user content.',
  public: 'Public-by-design published field (display name, slug, menu, listing) shown to other users by product design.',
  config: 'Operator/platform configuration value, not user data.',
  hash: 'One-way hash/digest stored for comparison; plaintext is never stored.',
  geo_coarse: 'Coarse operational geography (city/state/country level) needed for service-area matching.',
  version: 'Schema/key/record version marker needed for migration and rotation.',
  type: 'Type/category discriminator needed for routing and rendering.',
};

function classifyColumn(table, column, type) {
  const key = `${table}.${column}`;
  const name = column.toLowerCase();
  const tableName = table.split('.').pop();
  const isJsonb = /\bjsonb\b/.test(type || '');
  const isText = /\b(text|varchar|char|citext)\b/.test(type || '');
  const isNumeric = /\b(integer|bigint|smallint|numeric|decimal|real|double|money|serial|bigserial)\b/.test(type || '');
  const isBool = /\bboolean\b/.test(type || '');
  const isTime = /\b(timestamp|timestamptz|date|time)\b/.test(type || '');

  if (OVERRIDES[key]) {
    const [cls, protection, note, keyPathStatus] = OVERRIDES[key];
    return { class: cls, protection, note, jsonb: isJsonb, ...(isJsonb && keyPathStatus ? {keyPathStatus} : {}) };
  }
  if (ENCRYPTED_COLUMNS.has(key)) {
    return { class: 'S1', protection: 'encrypted', note: 'v2 envelope via utils/encryption; legacy v1 swept by rotation sweeper', jsonb: isJsonb };
  }
  // Hashes/digests: compared, never read back.
  if (/(^|_)(password_hash|pin_hash|token_hash|secret_hash|hash|digest|fingerprint|checksum)(_|$)/.test(name)
    || name.endsWith('_hash') || name.endsWith('_digest') || name.endsWith('_fingerprint')) {
    return { class: 'S1', protection: 'hashed', note: O1_JUSTIFICATIONS.hash, jsonb: isJsonb };
  }
  // Type-proven operational columns (D-2509): a timestamp, boolean, or
  // foreign key cannot carry a usable secret or readable PII whatever
  // its name contains (otp_last_sent_at, is_background_checked,
  // approver_staff_pin_id). Name rules below only see value columns.
  // Birth dates stay S2: a date-typed birth_date/dob is the value itself.
  if ((isTime && !/birth|dob/.test(name)) || name.endsWith('_at') || name.endsWith('_until')) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.timestamp, jsonb: isJsonb };
  }
  if (isBool) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.flag, jsonb: isJsonb };
  }
  if (name.endsWith('_id') || name.endsWith('_uuid') || name.endsWith('_ref') || name.endsWith('_prefix')) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.id, jsonb: isJsonb };
  }
  if (name.endsWith('_period') || /^routing_(rule|strategy)/.test(name)) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.status, jsonb: isJsonb };
  }
  // S1 secrets: tokens, keys, client secrets, codes.
  if (/(^|_)(token|secret|api_key|private_key|client_secret|otp|pin|password|credential|auth_code|access_code|invite_code|reset_code|verification_code)(_|$)/.test(name)
    && !isNumeric
    && !/(hash|digest|last4|expires|expiry|status|type|count|attempts|version)/.test(name)) {
    return { class: 'S1', protection: 'plaintext-debt', note: 'phase2-usable-secrets: hash at rest or encrypt; bearer value must not be usable from a DB copy', jsonb: isJsonb };
  }
  // S2 sensitive PII by name.
  const s2Patterns = [
    [/email/, 'phase2-contact'],
    [/(^|_)phone(_|$)|mobile|whatsapp/, 'phase2-contact'],
    [/date_of_birth|(^|_)dob(_|$)|birth_date|birth_year/, 'phase2-identity-tax'],
    [/(^|_)(ssn|tin|ein|tax_id|national_id|passport|document_number|license_number|plate)(_|$)/, 'phase2-identity-tax'],
    [/address|street|postal|zip_code/, 'phase2-address'],
    [/latitude|longitude|(^|_)lat(_|$)|(^|_)lng(_|$)|(^|_)lon(_|$)/, 'phase2-address'],
    [/bank|account_number|routing|iban|swift|paypal/, 'phase2-payroll-payout'],
    [/wage|salary|pay_rate|hourly_rate|compensation/, 'phase2-payroll-payout'],
    [/background_check|checkr|criminal/, 'phase2-background'],
    [/signature/, 'phase2-identity-tax'],
    [/ip_address|(^|_)ip(_|$)|user_agent/, 'phase4-hashing: HMAC hash with rotating salt'],
    [/device_token|push_token|fcm|apns/, 'phase2-usable-secrets'],
    [/resume|cv_url|document_url|id_document/, 'phase5-uploads'],
  ];
  for (const [pattern, phase] of s2Patterns) {
    if (pattern.test(name) && !/(status|type|count|verified|enabled|hash|last4|expires)/.test(name)) {
      return { class: 'S2', protection: 'plaintext-debt', note: `${phase}: field-encrypt per spec section 6`, jsonb: isJsonb };
    }
  }
  // Message / free-text content.
  if (/(^|_)(content|message|body|notes?|description|bio|about|comment|review_text|subject)(_|$)/.test(name) && isText) {
    const publicTables = /(menu|listing|product|catalog|service_offering|business|restaurant|shop|store|page|article|help|faq|announcement)/.test(tableName);
    if (publicTables && /(description|about)/.test(name)) {
      return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.public, jsonb: isJsonb };
    }
    return { class: 'S2', protection: 'plaintext-debt', note: 'phase-messages/phase2-personal: user-authored content, field-encrypt', jsonb: isJsonb };
  }
  // Names: S3 personal, except public-by-design business display names.
  if (/(^|_)(first_name|last_name|full_name|legal_name|display_name|holder_name|contact_name|recipient_name|sender_name)(_|$)/.test(name)) {
    return { class: 'S3', protection: 'plaintext-debt', note: 'phase2-personal: field-encrypt, blind index for search', jsonb: isJsonb };
  }
  if (name === 'name' || name.endsWith('_name')) {
    if (/(business|restaurant|shop|store|brand|menu|product|service|category|plan|role|permission|template|station|location)/.test(tableName)) {
      return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.public, jsonb: isJsonb };
    }
    return { class: 'S3', protection: 'plaintext-debt', note: 'phase2-personal: field-encrypt unless proven public-by-design', jsonb: isJsonb };
  }
  if (isJsonb) {
    return {
      class: 'S3', protection: 'plaintext-debt', jsonb: true,
      note: 'phase-jsonb: key-path classification pending; per-value encrypt S2/S3 keys, strict write gate',
    };
  }
  // O1 operational identifiers and math.
  if (name === 'id' || name.endsWith('_id') || name.endsWith('_uuid') || name.endsWith('_ref')) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.id, jsonb: isJsonb };
  }
  if (isTime || name.endsWith('_at') || name.endsWith('_date') || name.endsWith('_expires') || name.endsWith('_expiry')) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.timestamp, jsonb: isJsonb };
  }
  if (isBool || name.startsWith('is_') || name.startsWith('has_') || name.startsWith('can_')) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.flag, jsonb: isJsonb };
  }
  if (/(currency|country|locale|language|timezone|region_code)/.test(name)) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.currency, jsonb: isJsonb };
  }
  if (/(amount|balance|total|price|cost|fee|commission|rate|percent|bps|cents|minor|quantity|qty)/.test(name) && isNumeric) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.money, jsonb: isJsonb };
  }
  if (/(count|attempts|version|sequence|position|sort_order|priority|rank|score)/.test(name) && isNumeric) {
    return { class: 'O1', protection: 'plaintext-justified', note: name.includes('version') ? O1_JUSTIFICATIONS.version : O1_JUSTIFICATIONS.count, jsonb: isJsonb };
  }
  if (/(status|state|type|kind|category|mode|channel|provider|source|method|role|tier|level|stage|phase|visibility|scope)/.test(name) && !isText || /(status|state|type|kind)$/.test(name)) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.status, jsonb: isJsonb };
  }
  if (/(slug|code)$/.test(name) && /(business|restaurant|shop|store|product|menu|category|coupon|promo|referral)/.test(tableName)) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.public, jsonb: isJsonb };
  }
  if (/(city|state|province)/.test(name)) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.geo_coarse, jsonb: isJsonb };
  }
  if (/(url|image|photo|avatar|logo|icon|thumbnail|media)/.test(name)) {
    return { class: 'S3', protection: 'plaintext-debt', note: 'phase5-uploads: storage keys random/unguessable; private media app-layer encrypted', jsonb: isJsonb };
  }
  if (isText) {
    return { class: 'S3', protection: 'plaintext-debt', note: 'phase2-personal: unproven text column; encrypt or record a proven O1 justification in overrides', jsonb: isJsonb };
  }
  if (isNumeric) {
    return { class: 'O1', protection: 'plaintext-justified', note: O1_JUSTIFICATIONS.count, jsonb: isJsonb };
  }
  return { class: 'S3', protection: 'plaintext-debt', note: 'phase2-personal: default-deny classification; encrypt or justify in overrides', jsonb: isJsonb };
}

/**
 * Build the registry object from the migration inventory. Column entry is
 * a compact tuple [class, protection, note] (+ "jsonb" marker object when
 * the column is JSONB) to keep the checked-in file reviewable at ~20k
 * columns. Purpose/retention default to "unknown" in the header; known
 * values belong in overrides as they are established, never invented.
 */
function buildRegistry(inventory = inventoryFromMigrations()) {
  const tables = {};
  const summary = { tables: 0, columns: 0, jsonbColumns: 0, byClass: {}, byProtection: {} };
  const debtBaseline = [];
  for (const table of [...inventory.tables.keys()].sort()) {
    const columns = inventory.tables.get(table);
    const entry = {};
    for (const column of [...columns.keys()].sort()) {
      const type = columns.get(column);
      const c = classifyColumn(table, column, type);
      entry[column] = c.jsonb
        ? [c.class, c.protection, c.note, { jsonb: true, keyPathStatus: c.keyPathStatus || 'unclassified-pending-jsonb-phase' }]
        : [c.class, c.protection, c.note];
      summary.columns += 1;
      if (c.jsonb) summary.jsonbColumns += 1;
      summary.byClass[c.class] = (summary.byClass[c.class] || 0) + 1;
      summary.byProtection[c.protection] = (summary.byProtection[c.protection] || 0) + 1;
      if (c.protection === 'plaintext-debt') debtBaseline.push(`${table}.${column}`);
    }
    tables[table] = entry;
    summary.tables += 1;
  }
  return {
    header: {
      generatedBy: 'server/scripts/generateDataClassificationRegistry.js',
      spec: 'encryption hardening spec section 4 (S1 secret / S2 sensitive PII / S3 personal / O1 operational identifier)',
      purpose: 'unknown unless recorded per column in dataClassification.js overrides',
      retention: 'unknown unless recorded per column in dataClassification.js overrides',
      columnTuple: '[class, protection, justificationOrPhaseNote] plus optional {jsonb, keyPathStatus}',
      warnings: inventory.warnings || [],
      summary,
    },
    debtBaseline: debtBaseline.sort(),
    tables,
  };
}

/**
 * Ratchet gate. Returns a list of failure strings; empty means pass.
 * `registry` is the checked-in registry, `inventory` the live schema.
 */
function verifyRegistry(registry, inventory = inventoryFromMigrations()) {
  const failures = [];
  const baseline = new Set(registry.debtBaseline || []);
  for (const [table, columns] of inventory.tables) {
    const registered = (registry.tables || {})[table];
    if (!registered) {
      failures.push(`unclassified table ${table} (${columns.size} columns): run generateDataClassificationRegistry and review every classification`);
      continue;
    }
    for (const [column, type] of columns) {
      const entry = registered[column];
      if (!entry) {
        failures.push(`unclassified column ${table}.${column} (${type}): classify it in the registry before landing`);
        continue;
      }
      const [cls, protection] = entry;
      const isJsonb = /\bjsonb\b/.test(type || '');
      if (isJsonb && !(entry[3] && entry[3].jsonb)) {
        failures.push(`JSONB column ${table}.${column} is not flagged for key-path classification in the registry`);
      }
      if (['S1', 'S2', 'S3'].includes(cls) && protection === 'plaintext-debt'
        && !baseline.has(`${table}.${column}`)) {
        failures.push(`new plaintext ${cls} column ${table}.${column} has no encryption/hashing path and is not in the frozen debt baseline: encrypt/hash it or get the debt explicitly approved and baselined`);
      }
      if (cls === 'O1' && !entry[2]) {
        failures.push(`O1 column ${table}.${column} has no one-line justification`);
      }
    }
  }
  return failures;
}

module.exports = {
  classifyColumn,
  buildRegistry,
  verifyRegistry,
  ENCRYPTED_COLUMNS,
  OVERRIDES,
  O1_JUSTIFICATIONS,
};
