'use strict';
/**
 * Registered field-encrypted columns: the rotation sweeper's work list and
 * the AAD contract every writer/reader of these columns must match
 * (purpose + table + column + bindingColumn value as rowId; bindingColumn
 * null means column-bound AAD because no stable binding id exists at
 * write time, e.g. secrets minted before insert).
 *
 * Not column-backed, therefore not swept here (documented in the runbook):
 * support integration settings secrets (enc:v1:-marked values inside a
 * settings JSON document; rewritten on next settings save) and runtime
 * provider references (ephemeral process-to-process ciphertext).
 */
const ENCRYPTED_COLUMNS = Object.freeze([
  // Delivery V2-only text: generated immutable full assignment/message AAD.
  { table: 'public.delivery_assignment_messages', column: 'body_encrypted', purpose: 'messaging', pkColumns: ['id'], bindingColumn: 'binding_context' },
  { table: 'public.marketplace_shipments', column: 'tracking_encrypted', purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.marketplace_shipments', column: 'pickup_location_encrypted', purpose: 'address', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.marketplace_shipments', column: 'pickup_code_encrypted', purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'id' },
  // OxSteed Mail private delivery and approved carrier address: row-bound
  // identity envelopes participate in the standard authenticated rotation.
  { table: 'public.oxsteed_mail_delivery_routes', column: 'community_point_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.oxsteed_mail_delivery_preferences', column: 'destination_ciphertext', purpose: 'identity', pkColumns: ['box_id'], bindingColumn: 'box_id' },
  { table: 'public.logistics_shipments', column: 'mail_destination_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.oxsteed_mail_forward_routes', column: 'facility_address_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.users', column: 'totp_secret', purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.users', column: 'didit_session_payload_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.verification_event_ledger', column: 'detail_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.w9_records', column: 'tin_encrypted', purpose: 'tax', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.owner_payment_methods', column: 'payment_identifier_encrypted', purpose: 'payout', pkColumns: ['id'], bindingColumn: 'owner_id' },
  { table: 'public.tool_rental_invoices', column: 'payment_identifier_encrypted', purpose: 'payout', pkColumns: ['id'], bindingColumn: 'owner_id' },
  { table: 'public.display_pairings', column: 'pairing_token_encrypted', purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.restaurant_marketplace_webhook_receipts', column: 'payload_ciphertext', purpose: 'jsonb', pkColumns: ['integration_id', 'event_id'], bindingColumn: 'integration_id' },
  { table: 'public.business_webhooks', column: 'webhook_secret_encrypted', purpose: 'tokens', pkColumns: ['id'], bindingColumn: null },
  { table: 'careers_private.career_eeo_responses', column: 'ciphertext', purpose: 'identity', pkColumns: ['application_id'], bindingColumn: 'application_id' },
  { table: 'public.career_calendar_oauth_states', column: 'code_verifier_enc', purpose: 'tokens', pkColumns: ['state_hash'], bindingColumn: 'user_id' },
  { table: 'public.career_calendar_connections', column: 'access_token_enc', purpose: 'tokens', pkColumns: ['user_id', 'provider'], bindingColumn: 'user_id' },
  { table: 'public.career_calendar_connections', column: 'refresh_token_enc', purpose: 'tokens', pkColumns: ['user_id', 'provider'], bindingColumn: 'user_id' },
  { table: 'public.career_opening_background_private', column: 'background_check_package_encrypted', purpose: 'background', pkColumns: ['opening_id'], bindingColumn: 'opening_id' },
  { table: 'public.career_opening_background_private', column: 'background_check_reason_encrypted', purpose: 'background', pkColumns: ['opening_id'], bindingColumn: 'opening_id' },
  { table: 'public.career_business_settings', column: 'checkr_account_ref', purpose: 'background', pkColumns: ['business_id'], bindingColumn: null },
  { table: 'public.credit_payout_destinations', column: 'encrypted_details', purpose: 'payout', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.oxsteed_credit_cards', column: 'credential_encrypted', purpose: 'payout', pkColumns: ['id'], bindingColumn: null },
  { table: 'public.restaurant_accounting_integrations', column: 'credentials_ciphertext', purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.restaurant_gift_card_fulfillments', column: 'payload_ciphertext', purpose: 'exports', pkColumns: ['id'], bindingColumn: 'gift_card_id' },
  // Phase 2 checkpoint 2A (spec 6.5). Legacy plaintext in these columns
  // is converted by the plaintext sweeper; rotation then keeps them on
  // the active key like every other registered column.
  { table: 'public.ccpa_data_exports', column: 'content', purpose: 'exports', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.mobile_push_tokens', column: 'token_encrypted', purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.business_integrations', column: 'auth_token', purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'business_id' },
  { table: 'public.business_integrations', column: 'auth_refresh_token', purpose: 'tokens', pkColumns: ['id'], bindingColumn: 'business_id' },
  // Phase 2 identity-tax slice (D-2447): AAD bound to the business id.
  { table: 'public.businesses', column: 'ein_encrypted', purpose: 'tax', pkColumns: ['id'], bindingColumn: 'id' },
  // Local Economy P1 (D-2499): resident-bound sensitive narrative.
  { table: 'public.le_tickets', column: 'detail_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.le_appointments', column: 'reason_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.le_consent_records', column: 'detail_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  // Phase 2 vendor license: row-bound identity ciphertext.
  { table: 'public.property_vendors', column: 'license_number_encrypted', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'id' },
  // Phase 2 identity-tax slice (D-2507).
  { table: 'public.delivery_vehicles', column: 'plate_encrypted', purpose: 'background', pkColumns: ['id'], bindingColumn: 'owner_user_id' },
  { table: 'public.w9_records', column: 'signature_data_encrypted', purpose: 'tax', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.work_agreement_signatures', column: 'signature_data_encrypted', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'signer_id' },
  { table: 'public.work_agreement_change_orders', column: 'proposer_signature_data_encrypted', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'agreement_id' },
  { table: 'public.work_agreement_change_orders', column: 'decider_signature_data_encrypted', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'agreement_id' },
  { table: 'public.credit_print_editions', column: 'profile_cipher', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.verify_identities', column: 'birth_year_encrypted', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.le_contract_milestones', column: 'detail_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.le_emergency_alerts', column: 'detail_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'created_by' },
  // Local Economy P3 (D-2520..D-2522): care needs and check-in detail bound
  // to the resident, partner review detail bound to the partner author.
  { table: 'public.le_care_plans', column: 'needs_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.le_safety_checkins', column: 'detail_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.le_partner_reviews', column: 'detail_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'partner_user_id' },
  // Contact slice (D-2862): AAD bound to booking_id.
  { table: 'public.booking_link_update_emails', column: 'email_encrypted', purpose: 'contact', pkColumns: ['id'], bindingColumn: 'booking_id' },
  // Users contact leg 1 (D-3100): AAD bound to the user id.
  { table: 'public.users', column: 'email_encrypted', purpose: 'contact', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.users', column: 'phone_encrypted', purpose: 'contact', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.restaurant_pay_run_lines', column: 'hourly_wage_cents_encrypted', purpose: 'payroll', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.platform_feature_licenses', column: 'license_number_encrypted', purpose: 'identity', pkColumns: ['feature_key'], bindingColumn: 'feature_key' },
  // Local Economy remainder (D-2902/D-2903/D-2905): resident-bound
  // document title/reference, referral reason, dispute detail.
  { table: 'public.le_documents', column: 'title_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.le_documents', column: 'reference_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.le_referrals', column: 'reason_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.le_savings_withdrawals', column: 'dispute_detail_ciphertext', purpose: 'identity', pkColumns: ['id'], bindingColumn: 'user_id' },
  { table: 'public.background_checks', column: 'checkr_candidate_id_encrypted', purpose: 'background', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.background_checks', column: 'checkr_invitation_id_encrypted', purpose: 'background', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.background_checks', column: 'checkr_report_id_encrypted', purpose: 'background', pkColumns: ['id'], bindingColumn: 'id' },
  { table: 'public.user_legacy_background_identity', column: 'background_check_id_encrypted', purpose: 'background', pkColumns: ['user_id'], bindingColumn: 'user_id' },
  { table: 'public.user_legacy_background_identity', column: 'background_check_report_id_encrypted', purpose: 'background', pkColumns: ['user_id'], bindingColumn: 'user_id' },
]);

function contextFor(entry, row) {
  return {
    purpose: entry.purpose,
    table: entry.table.replace(/^public\./, ''),
    column: entry.column,
    rowId: entry.bindingColumn ? row[entry.bindingColumn] : undefined,
  };
}

module.exports = { ENCRYPTED_COLUMNS, contextFor };
