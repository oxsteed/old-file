import { getCreditMinorUnits, parseCreditMajorAmount } from './creditCurrency.js';

// Additional-fee amounts are entered in major units of the engagement's
// fee currency (the server resolves it: latest completed payment
// currency, else the consultant's home currency) and sent as integer
// minor units of that same currency. The exponent comes from the
// currency, never an assumed two decimals: JPY fees are whole yen,
// KWD fees carry three decimals.
export function feeAmountMinor(value, currency) {
  if (!currency) return null;
  return parseCreditMajorAmount(value, currency);
}

export function feeAmountStep(currency) {
  const units = getCreditMinorUnits(currency || 'USD');
  if (units === 0) return '1';
  return `0.${'0'.repeat(units - 1)}1`;
}

// Locale key naming the honest state of an approved fee's invoice.
export function feeInvoiceStateKey(request) {
  if (!request?.invoiceId) return null;
  switch (request.invoiceStatus) {
    case 'sent': return 'consultantChange.feeInvoiceSent';
    case 'overdue': return 'consultantChange.feeInvoiceOverdue';
    case 'paid': return 'consultantChange.feeInvoicePaid';
    case 'draft': return 'consultantChange.feeInvoiceDraft';
    default: return 'consultantChange.feeInvoiceRecorded';
  }
}
