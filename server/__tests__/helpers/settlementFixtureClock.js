'use strict';

// Synthetic settlement fixtures must use the same PostgreSQL clock as the
// real active-agreement guard. These are closed, adjacent UTC month windows;
// the fixture agreement covers those periods and current posted purchases.
async function settlementFixtureClock(pool) {
  const { rows: [clock] } = await pool.query(`
    SELECT (utc_month - INTERVAL '3 months') AT TIME ZONE 'UTC' AS first_start,
           (utc_month - INTERVAL '2 months') AT TIME ZONE 'UTC' AS second_start,
           (utc_month - INTERVAL '1 month') AT TIME ZONE 'UTC' AS third_start,
           utc_month AT TIME ZONE 'UTC' AS last_end,
           CURRENT_TIMESTAMP + INTERVAL '1 year' AS agreement_end,
           (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date::text AS deposit_date
    FROM (SELECT date_trunc('month', CURRENT_TIMESTAMP AT TIME ZONE 'UTC') AS utc_month) anchor`);
  return {
    windows: [clock.first_start, clock.second_start, clock.third_start, clock.last_end].map(d => d.toISOString()),
    agreementEnd: clock.agreement_end,
    depositDate: clock.deposit_date,
  };
}
module.exports = { settlementFixtureClock };
