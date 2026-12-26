'use strict';

// Correlated with businesses b. Use the recorded currency of each source,
// including expense-only businesses. Never infer an old expense's currency
// from the current business settings.
module.exports = `
    SELECT DISTINCT currency_code FROM (
      SELECT currency_code FROM business_invoices WHERE business_id = b.id
      UNION
      SELECT statement_currency_code FROM business_expenses
       WHERE business_id = b.id AND statement_currency_code IS NOT NULL
      UNION
      SELECT s.currency_code FROM oxsteed_credit_settlements s
        JOIN oxsteed_credit_partners p ON p.id = s.partner_id
       WHERE p.business_id = b.id
      UNION
      SELECT r.currency_code FROM food_restaurants r WHERE r.business_id = b.id
    ) currencies WHERE currency_code IS NOT NULL`;
