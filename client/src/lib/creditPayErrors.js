import { safeCreditErrorMessage } from './creditErrors';

// Codes with their own localized copy in the credit namespace
// (creditPay.errors.<code>). Anything else falls back to the safe server
// message or the caller's fallback.
export const CREDIT_PAY_ERROR_CODES = Object.freeze([
  'credit_recent_load_cooling',
  'cashout_security_cooldown',
  'restaurant_topup_card_not_offered',
  'restaurant_manual_load_not_offered',
  'credit_saved_methods_full',
  'credit_saved_method_not_found',
  'credit_setup_incomplete',
  'credit_currency_unresolved',
  'credit_currency_mismatch',
  'restaurant_topup_currency_unresolved',
  'credit_payout_destination_unsupported',
  'credit_payout_destination_currency_mismatch',
  'proof_upload_in_use',
  'proof_upload_not_found',
  'proof_upload_failed',
]);
const KNOWN = new Set(CREDIT_PAY_ERROR_CODES);

export function creditPayErrorCode(error) {
  const data = error?.response?.data || {};
  const code = data.code || data.error?.code || null;
  return typeof code === 'string' && KNOWN.has(code) ? code : null;
}

export function creditPayErrorMessage(t, error, fallback) {
  const code = creditPayErrorCode(error);
  if (code) return t(`creditPay.errors.${code}`);
  return safeCreditErrorMessage(error, fallback);
}
