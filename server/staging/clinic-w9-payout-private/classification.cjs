'use strict';

// Proposed entries for a separate owner-reviewed migration. No runtime import.
module.exports = Object.freeze({
  'public.clinic_invoice_lines.description': ['S2', 'plaintext-debt', 'phase2-personal: patient-linked text can disclose medication, strength or a lab test. Retained during the gated encrypted bridge.'],
  'public.clinic_invoice_line_private.line_id': ['O1', 'plaintext-justified', 'Invoice line FK for lookup and cascade deletion'],
  'public.clinic_invoice_line_private.description_encrypted': ['S2', 'encrypted', 'Staged v2 identity envelope bound to clinic, invoice, line and clinical source identifiers'],
  'public.w9_filing_private.record_id': ['O1', 'plaintext-justified', 'W-9 filing FK for lookup and cascade deletion'],
  'public.w9_filing_private.legal_name_encrypted': ['S2', 'encrypted', 'Staged v2 tax envelope bound to filing, owner, tax year and signing instant'],
  'public.w9_filing_private.business_name_encrypted': ['S2', 'encrypted', 'Staged nullable v2 tax envelope bound to filing, owner, tax year and signing instant'],
  'public.w9_filing_private.tax_classification_encrypted': ['S2', 'encrypted', 'Staged v2 tax classification bound to filing, owner, tax year and signing instant'],
  'public.w9_filing_private.ssn_last4_encrypted': ['S2', 'encrypted', 'Staged exact nullable tax suffix, filing and owner bound. No full identifier copy'],
  'public.payout_method_owner_private.method_id': ['O1', 'plaintext-justified', 'Payout method FK for lookup and cascade deletion'],
  'public.payout_method_owner_private.account_holder_name_encrypted': ['S2', 'encrypted', 'Staged v2 payout envelope for exact holder text, bound to method, type and helper'],
  'public.payout_method_owner_private.account_last_four_encrypted': ['S2', 'encrypted', 'Staged v2 payout envelope for nullable account suffix, bound to method, type and helper'],
  'public.payout_method_owner_private.paypal_email_encrypted': ['S2', 'encrypted', 'Staged v2 contact envelope for exact PayPal address, bound to method, type and helper'],
});
