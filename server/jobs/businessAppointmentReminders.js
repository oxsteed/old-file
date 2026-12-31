'use strict';

// Review P2-3-F04: setupReminderSchedule wrote business_appointment_reminders
// rows that no worker ever read, so appointment reminders never sent. This
// job drains those rows every 15 minutes: due reminders go to the customer
// (in-app + email via the notification service, or direct email for guest
// bookings) and to the business owner. A recoverable lease and stable
// per-recipient idempotency key avoid marking reminders sent on claim. Reminders whose appointment already started are marked failed
// as superseded instead of being sent late.

const db = require('../db');
const logger = require('../utils/logger');
const { sendNotification } = require('../services/notificationService');
const { sendEmailOrThrow } = require('../utils/email');
const { renderOxSteedEmail } = require('../utils/emailTemplate');
const escapeHtml = require('../utils/escapeHtml');
const { withTransaction }=require('../utils/transaction');

function reminderSubject(hoursBefore) {
  if (hoursBefore >= 24) return 'Reminder: your appointment is tomorrow';
  if (hoursBefore >= 2) return 'Reminder: your appointment is in a few hours';
  return 'Reminder: your appointment is coming up soon';
}

async function processDueReminders() {
  // Retire reminders for appointments that already started: sending them now
  // would be noise, and 'pending' rows must not accumulate forever.
  await db.query(
    `UPDATE business_appointment_reminders r
        SET delivery_status = 'failed',
            failure_reason = 'superseded: appointment already started'
      WHERE r.delivery_status IN ('pending','failed')
        AND EXISTS (
          SELECT 1 FROM business_appointments ba
          WHERE ba.id = r.appointment_id AND (ba.start_time <= NOW() OR ba.status IN ('cancelled','completed','no_show'))
        )`
  ).catch((err) => logger.warn('Business appointment reminder supersede sweep failed', { error: err.message }));

  const { rows: due } = await db.query(
    `SELECT r.id AS reminder_id, r.hours_before, r.scheduled_at,
            ba.id AS appointment_id, ba.business_id, ba.service_id,
            ba.start_time, ba.start_time::text AS start_revision, ba.end_time, ba.status,
            ba.customer_id, ba.customer_name, ba.customer_email,
            b.business_name, b.user_id AS owner_id, b.timezone,
            bs.name AS service_name
       FROM business_appointment_reminders r
       JOIN business_appointments ba ON ba.id = r.appointment_id
       JOIN businesses b ON b.id = ba.business_id
  LEFT JOIN business_services bs ON bs.id = ba.service_id
      WHERE r.delivery_status IN ('pending','failed')
        AND r.delivery_attempts < 5
        AND (r.retry_after IS NULL OR r.retry_after <= NOW())
        AND r.sent_at IS NULL
        AND r.scheduled_at <= NOW()
        AND ba.start_time > NOW()
        AND ba.status NOT IN ('cancelled', 'completed', 'no_show')
      ORDER BY r.scheduled_at ASC
      LIMIT 100`
  );

  let sent = 0;
  let failed = 0;

  for (const row of due) {
    // Claim a recoverable lease, not a sent stamp. The attempt number fences
    // final and per-recipient writes from a worker that has lost its lease.
    const { rows: [claim] } = await db.query(
      `UPDATE business_appointment_reminders r
          SET delivery_attempts = r.delivery_attempts + 1,
              retry_after = NOW() + interval '15 minutes'
        FROM business_appointments ba
        WHERE r.id = $1 AND r.appointment_id = ba.id
          AND r.delivery_status IN ('pending','failed') AND r.delivery_attempts < 5
          AND r.sent_at IS NULL AND (r.retry_after IS NULL OR r.retry_after <= NOW())
          AND ba.start_time = $2 AND ba.start_time > NOW()
          AND ba.status NOT IN ('cancelled','completed','no_show')
        RETURNING r.id, r.delivery_attempts, r.customer_delivered, r.owner_delivered`,
      [row.reminder_id, row.start_revision || row.start_time]
    );
    if (!claim) continue;

    let zone=row.timezone||'UTC';
    try { new Intl.DateTimeFormat('en-US',{timeZone:zone}); } catch (_) { zone='UTC'; }
    const when = new Date(row.start_time).toLocaleString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone:zone, timeZoneName:'short',
    });
    const subject = reminderSubject(Number(row.hours_before) || 0);
    const bodyText = `This is a reminder for your upcoming appointment.\n\n`
      + `Service: ${row.service_name || 'Appointment'}\n`
      + `Business: ${row.business_name || ''}\n`
      + `When: ${when}\n\n`
      + `Please arrive a few minutes early. Reply to this email if you need to reschedule.`;
    const idempotencyKey = `business-appointment-reminder:${row.reminder_id}`;

    try {
      const outcome=await withTransaction(db,async client=>{
      // Lock the appointment before dispatch, matching cancellation/reschedule order.
      const {rows:alive}=await client.query("SELECT id FROM business_appointments WHERE id=$1 AND start_time=$2::timestamptz AND start_time>NOW() AND status NOT IN ('cancelled','completed','no_show') FOR UPDATE",[row.appointment_id,row.start_revision||row.start_time]);
      if(!alive.length)return null;
      const {rows:lease}=await client.query("SELECT id FROM business_appointment_reminders WHERE id=$1 AND delivery_attempts=$2 AND sent_at IS NULL AND delivery_status IN ('pending','failed') FOR UPDATE",[row.reminder_id,claim.delivery_attempts]);
      if(!lease.length)return null;
      let customerDelivered = claim.customer_delivered === true;
      let ownerDelivered = claim.owner_delivered === true || !row.owner_id;
      const sameParty = row.customer_id && row.owner_id && String(row.customer_id) === String(row.owner_id);
      const sendToAccount = async (userId, actionUrl) => {
        const delivered = await sendNotification({
          userId,
          type: 'appointment_reminder',
          title: subject,
          body: `${row.service_name || 'Appointment'} on ${when}.`,
          data: { appointment_id: String(row.appointment_id), business_id: String(row.business_id) },
          action_url: actionUrl,
          idempotencyKey: `${idempotencyKey}:${userId}`,
        });
        if (delivered?.success !== true) throw new Error(delivered?.error || delivered?.reason || 'notification failed');
      };
      const outcomes = await Promise.allSettled([
        (async () => {
          if (customerDelivered) return;
          if (row.customer_id) {
            await sendToAccount(row.customer_id, sameParty
              ? `/business/${row.business_id}/workspace/calendar`
              : `/my-bookings?businessAppointment=${encodeURIComponent(row.appointment_id)}`);
          } else if (row.customer_email) {
            const rendered = renderOxSteedEmail({
              language: 'en',
              eyebrow: 'APPOINTMENT REMINDER',
              title: subject,
              intro: `Hi ${row.customer_name || 'there'},`,
              bodyText,
              bodyHtml: `<p>${escapeHtml(bodyText).replace(/\n/g, '<br>')}</p>`,
              footerText: 'You are receiving this message because you booked an appointment.',
            });
            await sendEmailOrThrow({
              to: row.customer_email, idempotencyKey: `${idempotencyKey}:guest`,
              subject, text: rendered.text, html: rendered.html,
            });
          } else {
            // No guest contact was collected.
            return;
          }
          customerDelivered = true;
          if (sameParty) ownerDelivered = true;
        })(),
        (async () => {
          if (ownerDelivered || sameParty) return;
          await sendToAccount(row.owner_id, `/business/${row.business_id}/workspace/calendar`);
          ownerDelivered = true;
        })(),
      ]);
      if (!row.customer_id && !row.customer_email) customerDelivered = true;
      if (sameParty && customerDelivered) ownerDelivered = true;
      const done = customerDelivered && ownerDelivered;
      await client.query(
        `UPDATE business_appointment_reminders
            SET customer_delivered = $3, owner_delivered = $4,
                delivery_status = CASE WHEN $5 THEN 'sent' ELSE 'failed' END,
                sent_at = CASE WHEN $5 THEN NOW() ELSE NULL END,
                failure_reason = CASE WHEN $5 THEN NULL ELSE 'one or more recipient deliveries failed' END,
                retry_after = CASE WHEN $5 THEN NULL ELSE retry_after END
          WHERE id = $1 AND delivery_attempts = $2 AND sent_at IS NULL`,
        [row.reminder_id, claim.delivery_attempts, customerDelivered, ownerDelivered, done]
      );
      return done && !outcomes.some(o => o.status === 'rejected');
      },'business_appointment_reminder_dispatch');
      if(outcome===null)continue;
      if(!outcome)failed++; else sent++;
    } catch (err) {
      failed++;
      logger.error('Failed to send business appointment reminder', {
        reminderId: row.reminder_id,
        appointmentId: row.appointment_id,
        error: err.message,
      });
      await db.query(
        `UPDATE business_appointment_reminders
            SET delivery_status = 'failed', failure_reason = $2
          WHERE id = $1 AND delivery_attempts = $3 AND sent_at IS NULL`,
        [row.reminder_id, 'reminder delivery failed', claim.delivery_attempts]
      ).catch(() => {});
    }
  }

  if (sent || failed) {
    logger.info('Business appointment reminder sweep complete', { sent, failed });
  }
  return { sent, failed };
}

// Run every 15 minutes to process due appointment reminders.
function startBusinessAppointmentReminderJob() {
  const interval = setInterval(async () => {
    try {
      await processDueReminders();
    } catch (err) {
      logger.error('Business appointment reminder job failed', { error: err.message });
    }
  }, 15 * 60 * 1000);

  logger.info('Business appointment reminder job started');
  return { stop: () => clearInterval(interval) };
}

module.exports = { startBusinessAppointmentReminderJob, processDueReminders };
