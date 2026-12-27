'use strict';
const { userIdEq } = require('../utils/schemaProbe');

// Same authenticated user-id OR exact case-insensitive customer-email match.
// With the old SQL both userIdEq calls interpolate $1, so a second bound
// parameter is invalid; the strict branch uses $2 only for the authenticated
// profile's decrypted email. Never accept an email from the request here.
function privacyInvoiceExportQuery(userId, profile, encrypted) {
  const emailValue = encrypted ? '$2' : `(SELECT email FROM users WHERE ${userIdEq('id')})`;
  return {
    sql: `SELECT id, business_id, invoice_number, client_name, client_email, status,
                 due_date, total, amount_paid, created_at, updated_at
            FROM business_invoices
           WHERE ${userIdEq('user_id')} OR lower(client_email) = lower(${emailValue})
           ORDER BY created_at DESC LIMIT 5001`,
    params: encrypted ? [String(userId), profile.email] : [String(userId)],
  };
}
module.exports = { privacyInvoiceExportQuery };
