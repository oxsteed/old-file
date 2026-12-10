// server/jobs/vehicleServiceReminderNotices.js
// Group 1, item 27 (G1-B2): vehicle service reminders were display-only.
// server/services/vehicleServiceReminders.js derives due / due-soon from
// the mileage and service dates the customer already records, and the
// Car Care page renders that derivation when the customer opens it.
// This weekly sweeper reuses the derivation unchanged (D-31 intervals:
// oil 5,000 mi / 180 days, service 365 days, due-soon 500 mi / 30 days)
// and notifies each vehicle OWNER when a reminder is due or due-soon.
//
// Once-only per vehicle+occasion rides the notification delivery key
// (migration 555 partial unique index uq_notifications_delivery_key),
// following the checkpoint-7 pattern
// (`planned-need-reminder:<id>:<date>` in plannedNeedsScheduler.js
// Pass 1b). The occasion is (vehicle, kind, status, service anchors):
//   vehicle-service-reminder:<vehicleId>:<kind>:<status>
//     :<last_oil_change_mile>:<last_service_date|none>
// The anchors matter because the derivation is state-based, not
// event-based: a due vehicle stays due until it is serviced. Without
// them, a vehicle serviced and later due again would share the key
// with its first occasion and never re-notify. The anchors change
// exactly when the owner records service, so the next cycle is a fresh
// occasion; the status distinguishes the due-soon notice from the
// later due notice of the same cycle, and re-runs inside one occasion
// replay instead of duplicating.
//
// The sweep is advisory only: it never books, charges, or changes
// anything. It notifies in-app + push, like its planned_need_reminder
// sibling (not in the email allow-list in notificationService.js).
'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('../services/notificationService');
const { vehicleServiceReminders } = require('../services/vehicleServiceReminders');

const JOB_NAME = 'vehicle-service-reminder-notices';
const CRON_EXPRESSION = '0 7 * * 1'; // Mondays 07:00 UTC (weekly; between the Monday 06:05 delivery report and the Monday 08:00 weekly summary)
const BATCH_SIZE = 500; // same cap as bidDeadlineNotices; one tick never scans unbounded rows

// G1-D5 (D-1889): the window rotates. The old query scanned
// `ORDER BY id ASC LIMIT 500` with no cursor, so the same first 500
// vehicles were scanned every tick and any vehicle past them was never
// reminded. The cursor is the last scanned vehicle id, persisted in
// job_sweep_cursors (migration 20261210143000). Each tick scans the
// next 500 by id; when a tick scans fewer than BATCH_SIZE rows the
// window has reached the end and the cursor wraps to 0, so the next
// tick restarts from the beginning. Re-scanning is safe: once-only
// delivery rides the notification delivery key above.
// Cursor persistence is best-effort with a warning: if the table is
// missing (migration not yet applied), the tick falls back to the old
// from-the-start scan instead of notifying nobody.
async function readSweepCursor(db) {
  try {
    const { rows } = await db.query(
      'SELECT last_id FROM job_sweep_cursors WHERE job_name = $1',
      [JOB_NAME],
    );
    const lastId = rows.length ? Number(rows[0].last_id) : 0;
    return Number.isSafeInteger(lastId) && lastId > 0 ? lastId : 0;
  } catch (err) {
    logger.warn('Vehicle service reminder sweep cursor unread; scanning from the start', {
      job: JOB_NAME, error: err.message,
    });
    return 0;
  }
}

async function writeSweepCursor(db, lastId) {
  try {
    await db.query(
      `INSERT INTO job_sweep_cursors (job_name, last_id, updated_at)
       VALUES ($1, $2, NOW())
       ON CONFLICT (job_name) DO UPDATE
          SET last_id = EXCLUDED.last_id, updated_at = NOW()`,
      [JOB_NAME, lastId],
    );
  } catch (err) {
    logger.warn('Vehicle service reminder sweep cursor not persisted', {
      job: JOB_NAME, lastId, error: err.message,
    });
  }
}

function vehicleLabel(vehicle) {
  if (vehicle.nickname) return String(vehicle.nickname);
  const parts = [vehicle.year, vehicle.make_name, vehicle.model_name].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : 'your vehicle';
}

function anchorDate(value) {
  if (!value) return 'none';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function deliveryKey(vehicle, reminder) {
  return [
    'vehicle-service-reminder',
    String(vehicle.id),
    reminder.kind,
    reminder.status,
    String(Number(vehicle.last_oil_change_mile) || 0),
    anchorDate(vehicle.last_service_date),
  ].join(':');
}

function inlineBody(label, reminder) {
  const service = reminder.kind === 'oil_change' ? 'an oil change' : 'a service';
  return reminder.status === 'due'
    ? `Your ${label} is due for ${service}. Open Car Care to review what is due.`
    : `Your ${label} is coming due for ${service} soon. Open Car Care to review what is due.`;
}

async function runVehicleServiceReminderJob(dbClient, now = new Date()) {
  const db = dbClient || pool;
  const cursor = await readSweepCursor(db);
  logger.info('Vehicle service reminder sweep started', { batchSize: BATCH_SIZE, cursor });

  // The WHERE clause is the derivation's own non-empty precondition
  // ("empty when the vehicle has no mileage/service data at all"), not
  // a second copy of the intervals: a vehicle with mileage > 0 can trip
  // the oil mileage signal, and one with a service date can trip the
  // oil time signal and the service signal. Only provably-empty rows
  // are skipped, so the cap is spent on vehicles that can remind.
  // Columns verified firsthand against the migrated schema
  // (user_vehicles: migration 057 + 299).
  // G1-D5: keyset pagination on the persisted cursor (see D-1889 above).
  const { rows: vehicles } = await db.query(
    `SELECT id, user_id, make_name, model_name, year, nickname,
            mileage, last_oil_change_mile, last_service_date
       FROM user_vehicles
      WHERE (mileage > 0 OR last_service_date IS NOT NULL)
        AND id > $2
      ORDER BY id ASC
      LIMIT $1`,
    [BATCH_SIZE, cursor],
  );

  let notified = 0;
  let failed = 0;
  for (const vehicle of vehicles) {
    const reminders = vehicleServiceReminders(vehicle, now);
    for (const reminder of reminders) {
      const label = vehicleLabel(vehicle);
      try {
        const result = await sendNotification({
          userId: vehicle.user_id,
          type: 'vehicle_service_reminder',
          title: 'Vehicle service reminder',
          body: inlineBody(label, reminder),
          data: {
            vehicle_id: vehicle.id,
            kind: reminder.kind,
            status: reminder.status,
            params: { vehicle: label },
          },
          action_url: '/dashboard', // D-1107: /car-care stays launch-bounced (getLaunchRedirect sends it to /dashboard), so the reminder links to /dashboard directly. G1-D12 parked: re-pointing at /car-care needs the launch-bounce lifted first.
          idempotencyKey: deliveryKey(vehicle, reminder),
        });
        if (result && result.success) notified += 1;
        else {
          failed += 1;
          logger.warn('Vehicle service reminder not delivered', {
            vehicleId: vehicle.id, kind: reminder.kind, status: reminder.status,
            reason: result && result.reason ? result.reason : 'unknown',
          });
        }
      } catch (err) {
        failed += 1;
        logger.warn('Vehicle service reminder failed', {
          vehicleId: vehicle.id, kind: reminder.kind, status: reminder.status,
          error: err.message,
        });
      }
    }
  }

  // G1-D5: advance the cursor to the last id scanned; a short batch
  // means the window reached the end, so wrap to 0 for the next tick.
  const nextCursor = vehicles.length < BATCH_SIZE
    ? 0
    : Math.max(...vehicles.map((v) => Number(v.id)));
  await writeSweepCursor(db, nextCursor);

  const result = { checked: vehicles.length, notified, failed };
  if (notified > 0 || failed > 0) {
    logger.info('Vehicle service reminder sweep completed', { ...result, job: JOB_NAME });
  }
  return result;
}

function startVehicleServiceReminderJob() {
  const cron = require('node-cron');
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await runVehicleServiceReminderJob();
    } catch (err) {
      logger.error('Vehicle service reminder notices cron error', { error: err.message });
    }
  });
  logger.info('Vehicle service reminder notices job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  startVehicleServiceReminderJob,
  runVehicleServiceReminderJob,
  cronExpression: CRON_EXPRESSION,
  batchSize: BATCH_SIZE,
};
