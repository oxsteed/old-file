-- Source-only, additive. No records are copied, updated or retired here.
-- Parent deletes remove only the corresponding encrypted evidence.
CREATE TABLE public.clinic_invoice_line_private (
  line_id UUID PRIMARY KEY REFERENCES public.clinic_invoice_lines(id) ON DELETE CASCADE,
  description_encrypted TEXT NOT NULL
);

CREATE TABLE public.w9_filing_private (
  record_id INTEGER PRIMARY KEY REFERENCES public.w9_records(id) ON DELETE CASCADE,
  legal_name_encrypted TEXT NOT NULL,
  business_name_encrypted TEXT NOT NULL,
  tax_classification_encrypted TEXT NOT NULL,
  ssn_last4_encrypted TEXT NOT NULL
);

CREATE TABLE public.payout_method_owner_private (
  method_id UUID PRIMARY KEY REFERENCES public.payout_methods(id) ON DELETE CASCADE,
  account_holder_name_encrypted TEXT NOT NULL,
  account_last_four_encrypted TEXT NOT NULL,
  paypal_email_encrypted TEXT NOT NULL
);

REVOKE ALL ON public.clinic_invoice_line_private, public.w9_filing_private,
  public.payout_method_owner_private FROM PUBLIC;
