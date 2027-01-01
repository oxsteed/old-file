'use strict';

// Existing privacy workflow deadline clock and actionable statuses are
// unchanged. These report buckets are mutually exclusive at DB time.
const privacyDeadlineCountsSql=`SELECT
 COUNT(*) FILTER(WHERE due_at < CURRENT_TIMESTAMP)::int AS overdue,
 COUNT(*) FILTER(WHERE due_at >= CURRENT_TIMESTAMP AND due_at < CURRENT_TIMESTAMP + INTERVAL '5 days')::int AS due_soon,
 COUNT(*) FILTER(WHERE due_at >= CURRENT_TIMESTAMP + INTERVAL '5 days')::int AS on_track
 FROM ccpa_data_requests WHERE status IN ('pending','processing')`;
module.exports={privacyDeadlineCountsSql};
