'use strict';

/**
 * Local Economy notification outbox worker (D-2900).
 *
 * State changes enqueue le_notification_outbox rows in the same
 * transaction as the change (services/localEconomyService.js); this
 * worker delivers them after commit through the one notification
 * service, deduped on the outbox dedupe key, with backoff and a
 * stale-claim reclaim so a crashed worker never strands a notice.
 *
 * Copy is deliberately generic: a notification never carries health,
 * care, document or money detail, only that a local service record
 * changed and where to open it. The destination is the invite-only
 * /local-economy page; an uninvited recipient has no rows to receive,
 * because every enqueue happens inside that gated surface.
 */

const pool = require('../db');
const logger = require('../utils/logger');

const MAX_ATTEMPTS = 6;
const BATCH = 50;
const ACTION_URL = '/local-economy';

// [title, body] per event kind, five locales. Bodies name no amounts,
// reasons or document content by design.
const COPY = {
  en: {
    appointment_booked: ['Local service booked', 'A local service booking was confirmed. Open Local Economy to see it.'],
    appointment_cancelled: ['Local service booking cancelled', 'A local service booking was cancelled. Open Local Economy to see the change.'],
    appointment_status: ['Local service booking updated', 'Your local service booking changed. Open Local Economy to see the update.'],
    ticket_opened: ['New local service ticket', 'A resident opened a ticket for your facility. Open Local Economy to review it.'],
    ticket_status: ['Local service ticket updated', 'Your local service ticket changed. Open Local Economy to see the update.'],
    charge_created: ['New local service charge', 'A local service charge is due. Open Local Economy to see the amount and how to settle it.'],
    charge_settled: ['Local service charge settled', 'Your local service charge was settled. Open Local Economy for the receipt record.'],
    milestone_status: ['Contract milestone updated', 'Your contract milestone changed. Open Local Economy to see the update.'],
    milestone_confirmed: ['Contract milestone confirmed', 'A resident confirmed completed milestone work. Open Local Economy to settle the charge.'],
    care_plan_status: ['Care plan updated', 'Your care plan changed. Open Local Economy to see the update.'],
    alert_published: ['Local alert published', 'A local alert was published for your facility. Open Local Economy to review it.'],
    referral_created: ['New referral received', 'A referral was sent to your facility. Open Local Economy to accept or decline it.'],
    referral_status: ['Referral updated', 'Your referral changed. Open Local Economy to see the update.'],
    document_shared: ['Document shared with your facility', 'A resident shared a document with your facility for a limited time. Open Local Economy to review it.'],
    savings_withdrawal_status: ['Savings withdrawal updated', 'A savings withdrawal changed. Open Local Economy to see the update and confirm receipt if asked.'],
    settlement_status: ['Settlement updated', 'A settlement batch or payout changed. Open Local Economy to see the update.'],
    meter_account_status: ['Utility account updated', 'Your utility account changed. Open Local Economy to see the update.'],
  },
  es: {
    appointment_booked: ['Servicio local reservado', 'Se confirmó una reserva de servicio local. Abre Economía Local para verla.'],
    appointment_cancelled: ['Reserva de servicio local cancelada', 'Se canceló una reserva de servicio local. Abre Economía Local para ver el cambio.'],
    appointment_status: ['Reserva de servicio local actualizada', 'Tu reserva de servicio local cambió. Abre Economía Local para ver la actualización.'],
    ticket_opened: ['Nuevo ticket de servicio local', 'Un residente abrió un ticket para tu instalación. Abre Economía Local para revisarlo.'],
    ticket_status: ['Ticket de servicio local actualizado', 'Tu ticket de servicio local cambió. Abre Economía Local para ver la actualización.'],
    charge_created: ['Nuevo cargo de servicio local', 'Hay un cargo de servicio local por pagar. Abre Economía Local para ver el monto y cómo pagarlo.'],
    charge_settled: ['Cargo de servicio local pagado', 'Tu cargo de servicio local fue pagado. Abre Economía Local para ver el recibo.'],
    milestone_status: ['Hito de contrato actualizado', 'Tu hito de contrato cambió. Abre Economía Local para ver la actualización.'],
    milestone_confirmed: ['Hito de contrato confirmado', 'Un residente confirmó el trabajo del hito completado. Abre Economía Local para cobrar el cargo.'],
    care_plan_status: ['Plan de cuidado actualizado', 'Tu plan de cuidado cambió. Abre Economía Local para ver la actualización.'],
    alert_published: ['Alerta local publicada', 'Se publicó una alerta local para tu instalación. Abre Economía Local para revisarla.'],
    referral_created: ['Nueva referencia recibida', 'Se envió una referencia a tu instalación. Abre Economía Local para aceptarla o rechazarla.'],
    referral_status: ['Referencia actualizada', 'Tu referencia cambió. Abre Economía Local para ver la actualización.'],
    document_shared: ['Documento compartido con tu instalación', 'Un residente compartió un documento con tu instalación por tiempo limitado. Abre Economía Local para revisarlo.'],
    savings_withdrawal_status: ['Retiro de ahorros actualizado', 'Un retiro de ahorros cambió. Abre Economía Local para ver la actualización y confirmar la recepción si se te pide.'],
    settlement_status: ['Liquidación actualizada', 'Un lote de liquidación o pago cambió. Abre Economía Local para ver la actualización.'],
    meter_account_status: ['Cuenta de servicios actualizada', 'Tu cuenta de servicios cambió. Abre Economía Local para ver la actualización.'],
  },
  fr: {
    appointment_booked: ['Service local réservé', 'Une réservation de service local a été confirmée. Ouvrez Économie Locale pour la voir.'],
    appointment_cancelled: ['Réservation de service local annulée', 'Une réservation de service local a été annulée. Ouvrez Économie Locale pour voir le changement.'],
    appointment_status: ['Réservation de service local mise à jour', 'Votre réservation de service local a changé. Ouvrez Économie Locale pour voir la mise à jour.'],
    ticket_opened: ['Nouveau ticket de service local', 'Un résident a ouvert un ticket pour votre établissement. Ouvrez Économie Locale pour le consulter.'],
    ticket_status: ['Ticket de service local mis à jour', 'Votre ticket de service local a changé. Ouvrez Économie Locale pour voir la mise à jour.'],
    charge_created: ['Nouvelle facture de service local', 'Une facture de service local est due. Ouvrez Économie Locale pour voir le montant et comment la régler.'],
    charge_settled: ['Facture de service local réglée', 'Votre facture de service local a été réglée. Ouvrez Économie Locale pour le reçu.'],
    milestone_status: ['Étape de contrat mise à jour', 'Votre étape de contrat a changé. Ouvrez Économie Locale pour voir la mise à jour.'],
    milestone_confirmed: ['Étape de contrat confirmée', 'Un résident a confirmé le travail terminé. Ouvrez Économie Locale pour régler la facture.'],
    care_plan_status: ['Plan de soins mis à jour', 'Votre plan de soins a changé. Ouvrez Économie Locale pour voir la mise à jour.'],
    alert_published: ['Alerte locale publiée', 'Une alerte locale a été publiée pour votre établissement. Ouvrez Économie Locale pour la consulter.'],
    referral_created: ['Nouvelle orientation reçue', 'Une orientation a été envoyée à votre établissement. Ouvrez Économie Locale pour l’accepter ou la refuser.'],
    referral_status: ['Orientation mise à jour', 'Votre orientation a changé. Ouvrez Économie Locale pour voir la mise à jour.'],
    document_shared: ['Document partagé avec votre établissement', 'Un résident a partagé un document avec votre établissement pour une durée limitée. Ouvrez Économie Locale pour le consulter.'],
    savings_withdrawal_status: ['Retrait d’épargne mis à jour', 'Un retrait d’épargne a changé. Ouvrez Économie Locale pour voir la mise à jour et confirmer la réception si demandé.'],
    settlement_status: ['Règlement mis à jour', 'Un lot de règlement ou un paiement a changé. Ouvrez Économie Locale pour voir la mise à jour.'],
    meter_account_status: ['Compte de services mis à jour', 'Votre compte de services a changé. Ouvrez Économie Locale pour voir la mise à jour.'],
  },
  ht: {
    appointment_booked: ['Sèvis lokal rezève', 'Yo konfime yon rezèvasyon sèvis lokal. Louvri Ekonomi Lokal pou w wè l.'],
    appointment_cancelled: ['Rezèvasyon sèvis lokal anile', 'Yo anile yon rezèvasyon sèvis lokal. Louvri Ekonomi Lokal pou w wè chanjman an.'],
    appointment_status: ['Rezèvasyon sèvis lokal mete ajou', 'Rezèvasyon sèvis lokal ou chanje. Louvri Ekonomi Lokal pou w wè mizajou a.'],
    ticket_opened: ['Nouvo tikè sèvis lokal', 'Yon rezidan louvri yon tikè pou etablisman ou. Louvri Ekonomi Lokal pou w revize l.'],
    ticket_status: ['Tikè sèvis lokal mete ajou', 'Tikè sèvis lokal ou chanje. Louvri Ekonomi Lokal pou w wè mizajou a.'],
    charge_created: ['Nouvo chaj sèvis lokal', 'Gen yon chaj sèvis lokal pou peye. Louvri Ekonomi Lokal pou w wè montan an ak kijan pou peye l.'],
    charge_settled: ['Chaj sèvis lokal peye', 'Chaj sèvis lokal ou peye. Louvri Ekonomi Lokal pou resi a.'],
    milestone_status: ['Etap kontra mete ajou', 'Etap kontra ou chanje. Louvri Ekonomi Lokal pou w wè mizajou a.'],
    milestone_confirmed: ['Etap kontra konfime', 'Yon rezidan konfime travay etap la fini. Louvri Ekonomi Lokal pou regle chaj la.'],
    care_plan_status: ['Plan swen mete ajou', 'Plan swen ou chanje. Louvri Ekonomi Lokal pou w wè mizajou a.'],
    alert_published: ['Alèt lokal pibliye', 'Yo pibliye yon alèt lokal pou etablisman ou. Louvri Ekonomi Lokal pou w revize l.'],
    referral_created: ['Nouvo referans resevwa', 'Yo voye yon referans bay etablisman ou. Louvri Ekonomi Lokal pou w aksepte l oswa refize l.'],
    referral_status: ['Referans mete ajou', 'Referans ou chanje. Louvri Ekonomi Lokal pou w wè mizajou a.'],
    document_shared: ['Dokiman pataje ak etablisman ou', 'Yon rezidan pataje yon dokiman ak etablisman ou pou yon ti tan. Louvri Ekonomi Lokal pou w revize l.'],
    savings_withdrawal_status: ['Retrè epay mete ajou', 'Yon retrè epay chanje. Louvri Ekonomi Lokal pou w wè mizajou a epi konfime ou resevwa l si yo mande w.'],
    settlement_status: ['Regleman mete ajou', 'Yon lo regleman oswa peman chanje. Louvri Ekonomi Lokal pou w wè mizajou a.'],
    meter_account_status: ['Kont sèvis mete ajou', 'Kont sèvis ou chanje. Louvri Ekonomi Lokal pou w wè mizajou a.'],
  },
  ar: {
    appointment_booked: ['تم حجز خدمة محلية', 'تم تأكيد حجز خدمة محلية. افتح الاقتصاد المحلي لعرضه.'],
    appointment_cancelled: ['تم إلغاء حجز خدمة محلية', 'تم إلغاء حجز خدمة محلية. افتح الاقتصاد المحلي لعرض التغيير.'],
    appointment_status: ['تم تحديث حجز الخدمة المحلية', 'تغيّر حجز خدمتك المحلية. افتح الاقتصاد المحلي لعرض التحديث.'],
    ticket_opened: ['تذكرة خدمة محلية جديدة', 'فتح أحد السكان تذكرة لمنشأتك. افتح الاقتصاد المحلي لمراجعتها.'],
    ticket_status: ['تم تحديث تذكرة الخدمة المحلية', 'تغيّرت تذكرة خدمتك المحلية. افتح الاقتصاد المحلي لعرض التحديث.'],
    charge_created: ['رسوم خدمة محلية جديدة', 'هناك رسوم خدمة محلية مستحقة. افتح الاقتصاد المحلي لعرض المبلغ وكيفية سداده.'],
    charge_settled: ['تم سداد رسوم الخدمة المحلية', 'تم سداد رسوم خدمتك المحلية. افتح الاقتصاد المحلي لعرض الإيصال.'],
    milestone_status: ['تم تحديث مرحلة العقد', 'تغيّرت مرحلة عقدك. افتح الاقتصاد المحلي لعرض التحديث.'],
    milestone_confirmed: ['تم تأكيد مرحلة العقد', 'أكّد أحد السكان اكتمال عمل المرحلة. افتح الاقتصاد المحلي لتسوية الرسوم.'],
    care_plan_status: ['تم تحديث خطة الرعاية', 'تغيّرت خطة رعايتك. افتح الاقتصاد المحلي لعرض التحديث.'],
    alert_published: ['تم نشر تنبيه محلي', 'تم نشر تنبيه محلي لمنشأتك. افتح الاقتصاد المحلي لمراجعته.'],
    referral_created: ['تم استلام إحالة جديدة', 'أُرسلت إحالة إلى منشأتك. افتح الاقتصاد المحلي لقبولها أو رفضها.'],
    referral_status: ['تم تحديث الإحالة', 'تغيّرت إحالتك. افتح الاقتصاد المحلي لعرض التحديث.'],
    document_shared: ['تمت مشاركة مستند مع منشأتك', 'شارك أحد السكان مستندًا مع منشأتك لفترة محدودة. افتح الاقتصاد المحلي لمراجعته.'],
    savings_withdrawal_status: ['تم تحديث سحب المدخرات', 'تغيّر سحب مدخرات. افتح الاقتصاد المحلي لعرض التحديث وتأكيد الاستلام إذا طُلب منك.'],
    settlement_status: ['تم تحديث التسوية', 'تغيّرت دفعة تسوية أو مبلغ مدفوع. افتح الاقتصاد المحلي لعرض التحديث.'],
    meter_account_status: ['تم تحديث حساب المرافق', 'تغيّر حساب المرافق الخاص بك. افتح الاقتصاد المحلي لعرض التحديث.'],
  },
};

function buildMessage(eventKind, language) {
  const lang = COPY[language] ? language : 'en';
  const entry = COPY[lang][eventKind] || COPY.en[eventKind];
  if (!entry) return null;
  return { title: entry[0], body: entry[1] };
}

function backoffSeconds(attempts) {
  return Math.min(3600, 30 * 2 ** attempts);
}

async function claimDue(db, limit) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT o.*, u.preferred_language
         FROM le_notification_outbox o
         JOIN users u ON u.id = o.recipient_user_id
        WHERE (o.status = 'pending' AND o.next_attempt_at <= NOW())
           OR (o.status = 'sending'
             AND o.claimed_at < NOW() - INTERVAL '10 minutes')
        ORDER BY o.next_attempt_at, o.created_at
        LIMIT $1
        FOR UPDATE OF o SKIP LOCKED`,
      [limit],
    );
    for (const row of rows) {
      await client.query(
        `UPDATE le_notification_outbox
            SET status = 'sending', claimed_at = NOW(), updated_at = NOW()
          WHERE id = $1`,
        [row.id],
      );
    }
    await client.query('COMMIT');
    return rows;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

async function processLocalEconomyOutbox({ notify = null, db = pool, limit = BATCH } = {}) {
  const rows = await claimDue(db, limit);
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const lang = String(row.preferred_language || 'en').slice(0, 2).toLowerCase();
    const msg = buildMessage(row.event_kind, lang);
    try {
      if (!msg) throw new Error('unknown_event_kind');
      const payload = {
        userId: row.recipient_user_id,
        type: 'local_economy_update',
        title: msg.title,
        body: msg.body,
        data: {
          event: row.event_kind,
          entityKind: row.entity_kind,
          entityId: String(row.entity_id),
        },
        action_url: ACTION_URL,
        idempotencyKey: `le-outbox:${row.dedupe_key}`.slice(0, 255),
      };
      const result = notify
        ? await notify(payload)
        : await require('./notificationService').sendNotification({
          userId: payload.userId,
          type: 'local_economy_update',
          title: payload.title,
          body: payload.body,
          data: payload.data,
          action_url: payload.action_url,
          idempotencyKey: payload.idempotencyKey,
        });
      if (result && result.success === false && result.reason !== 'duplicate') {
        const err = new Error(result.reason || 'send_failed');
        err.terminal = result.reason === 'user_not_found';
        throw err;
      }
      await db.query(
        `UPDATE le_notification_outbox
            SET status = 'sent', sent_at = NOW(), attempts = attempts + 1,
                last_error_code = NULL, updated_at = NOW()
          WHERE id = $1`,
        [row.id],
      );
      sent += 1;
    } catch (err) {
      const attempts = Number(row.attempts) + 1;
      const terminal = err.terminal || attempts >= MAX_ATTEMPTS
        || err.message === 'unknown_event_kind';
      await db.query(
        `UPDATE le_notification_outbox
            SET attempts = $2::int, last_error_code = $3,
                status = CASE WHEN $4::boolean THEN 'failed' ELSE 'pending' END,
                next_attempt_at = NOW() + ($5::text || ' seconds')::interval,
                updated_at = NOW()
          WHERE id = $1`,
        [row.id, attempts, String(err.message || 'error').slice(0, 80),
          terminal, String(backoffSeconds(attempts))],
      ).catch(() => {});
      failed += 1;
    }
  }
  return { sent, failed, claimed: rows.length };
}

const CRON_EXPRESSION = '40 * * * * *'; // every minute at :40s

function startLocalEconomyOutboxJob() {
  const cron = require('node-cron');
  const { withFencedJobLock } = require('../jobs/jobLockingService');
  cron.schedule(CRON_EXPRESSION, async () => {
    try {
      await withFencedJobLock('local-economy-outbox', () => processLocalEconomyOutbox(), 60);
    } catch (err) {
      logger.error('local economy outbox cron error', { error: err.message });
    }
  });
  logger.info('Local economy outbox job scheduled', { cron: CRON_EXPRESSION });
}

module.exports = {
  COPY,
  ACTION_URL,
  CRON_EXPRESSION,
  buildMessage,
  backoffSeconds,
  processLocalEconomyOutbox,
  startLocalEconomyOutboxJob,
};
