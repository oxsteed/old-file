'use strict';
// Sole runtime writer for the append-only line snapshots. Existing payroll
// amounts and exact nullable wage are persisted unchanged.
const {stagePayRunLineWage}=require('../security/payrollWageFields');

async function insertPayRunLines(client, payRunId, lines, lineLocationId = null) {
  for (const line of lines) {
    const shadow = await stagePayRunLineWage(client,line.hourly_wage_cents);
    await client.query(
      `INSERT INTO restaurant_pay_run_lines
         (pay_run_id, staff_user_id, staff_label, regular_hours, overtime_hours,
          doubletime_hours, hourly_wage_cents, regular_wages_cents, overtime_wages_cents,
          doubletime_wages_cents, wages_cents, meal_break_premium_cents,
          predictability_premium_cents, unpriced_premium_hours,
          gross_tips_cents, tip_out_cents, tip_in_cents, net_tips_cents, total_pay_cents,
          location_id, carry_forward_source_run_id, carry_forward_kind${shadow?', id, hourly_wage_cents_encrypted':''})
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22${shadow?',$23,$24':''})`,
      [
        payRunId,
        line.staff_user_id,
        line.staff_label,
        line.regular_hours,
        line.overtime_hours,
        line.doubletime_hours,
        line.hourly_wage_cents,
        line.regular_wages_cents,
        line.overtime_wages_cents,
        line.doubletime_wages_cents,
        line.wages_cents,
        line.meal_break_premium_cents,
        line.predictability_premium_cents,
        line.unpriced_premium_hours,
        line.gross_tips_cents,
        line.tip_out_cents,
        line.tip_in_cents,
        line.net_tips_cents,
        line.total_pay_cents,
        lineLocationId,
        line.carry_forward_source_run_id ?? null,
        line.carry_forward_kind ?? null,
        ...(shadow?[shadow.id,shadow.ciphertext]:[]),
      ]
    );
  }
}

module.exports={insertPayRunLines};
