import { decryptPII, hashToken, hmacHex, randomToken, signWebhook } from './crypto.js';
import { isPreview } from './environment.js';
import { sendSms } from './sms.js';

export { sendSms };

// Notifications send from the Worker through provider APIs, so they survive
// an app outage. No provider secret configured means log-only, honestly.
export async function sendEmail(env, { to, subject, text, idempotencyKey }, fetchFn = fetch) {
  if (isPreview(env)) return { sent: false, reason: 'preview_read_only' };
  if (!env?.RESEND_API_KEY) return { sent: false, reason: 'no_provider_configured' };
  const res = await fetchFn('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ from: env.STATUS_FROM_EMAIL || 'OxSteed Status <status@oxsteed.com>', to, subject, text }),
  });
  return { sent: res.ok, status: res.status };
}

const KINDS = ['email', 'sms', 'webhook'];
const PAGE_SIZE = 20;
const LEASE_MS = 120_000;
const RETRY_MS = 60_000;

function eligible(recipient, kind, job) {
  if (!recipient?.confirmed) return false;
  if (kind === 'webhook') return !recipient.disabledAt;
  return !recipient.unsubscribedAt
    && (kind === 'email' ? recipient.emailCipher : recipient.phoneCipher)
    && (!job.isMaintenance || recipient.maintenance !== false)
    && (!recipient.componentIds?.length || (job.componentIds.length && recipient.componentIds.some(id => job.componentIds.includes(id))));
}

async function deliverRecipient(env, store, job, kind, recipient, fetchFn) {
  if (!eligible(recipient, kind, job)) return 'skipped';
  const deliveryKey = `${job.id}:${kind}:${recipient.id}`;
  let sent = false;
  let detail = { deliveryKey, [kind === 'webhook' ? 'webhookId' : 'subscriberId']: recipient.id };
  try {
    if (kind === 'webhook') {
      const body = JSON.stringify({ subject: job.subject, text: job.text, componentIds: job.componentIds, ref: job.ref,
        at: job.createdAt, deliveryId: deliveryKey });
      const ts = Math.floor(Date.now() / 1000);
      const secret = recipient.secretCipher
        ? await decryptPII(env.STATUS_PII_KEY, recipient.secretCipher, `webhook-secret:${recipient.id}`) : recipient.secret;
      const res = await fetchFn(recipient.url, {
        method: 'POST', headers: {
          'content-type': 'application/json',
          'x-oxsteed-signature': await signWebhook(secret, body, ts),
          'x-oxsteed-delivery-id': deliveryKey,
        }, body, signal: AbortSignal.timeout(8000),
      });
      sent = res.ok;
      detail.status = res.status;
    } else {
      const unsub = `${recipient.id}.${await hmacHex(env.STATUS_PII_KEY, `unsubscribe:${recipient.id}`)}`;
      const link = `${env.STATUS_SITE_URL || 'https://status.oxsteed.com'}/unsubscribe?token=${unsub}`;
      const result = kind === 'email'
        ? await sendEmail(env, { to: await decryptPII(env.STATUS_PII_KEY, recipient.emailCipher, `subscriber-email:${recipient.id}`),
          subject: job.subject, text: `${job.text}

Unsubscribe: ${link}`, idempotencyKey: deliveryKey }, fetchFn)
        : await sendSms(env, { to: await decryptPII(env.STATUS_PII_KEY, recipient.phoneCipher, `subscriber-phone:${recipient.id}`),
          text: `OxSteed status: ${job.subject.replace(/^OxSteed (status update|status|maintenance[^:]*): /, '')}. ${job.text} Reply STOP to end. ${link}` }, fetchFn);
      sent = result.sent;
      detail.reason = result.reason || null;
    }
  } catch {
    detail.reason = 'decrypt_or_send_failed';
  }
  await store.logNotification({ kind, ref: job.ref, detail: { ...detail, sent } });
  return sent ? 'sent' : 'failed';
}

async function drainNotificationJob(env, store, id, fetchFn, budget = PAGE_SIZE) {
  const now = Date.now();
  const job = await store.claimNotificationJob(id, randomToken(12), now, now + LEASE_MS);
  const result = { subscribers: 0, sent: 0, smsSent: 0, webhooks: 0, pending: Boolean(job) };
  if (!job) return result;

  async function checkpoint(release = false) {
    job.updatedAt = Date.now();
    job.leaseExpires = release ? 0 : job.updatedAt + LEASE_MS;
    if (!await store.saveNotificationJob(job)) throw new Error('Notification lease lost');
  }
  function count(kind, state) {
    if (state !== 'skipped' && kind !== 'webhook') result.subscribers += 1;
    if (state === 'sent') {
      if (kind === 'email') result.sent += 1;
      if (kind === 'sms') result.smsSent += 1;
      if (kind === 'webhook') result.webhooks += 1;
    }
  }
  try {
    // Deterministic keyset scan. Advance each recipient only after its
    // attempt and failure/success checkpoint have persisted together.
    while (budget > 0 && job.phase < KINDS.length) {
      const kind = KINDS[job.phase];
      const page = await store.recipientPage(kind, job.cursor, Math.min(PAGE_SIZE, budget));
      if (!page.length) {
        job.phase += 1;
        job.cursor = '';
        await checkpoint();
        continue;
      }
      for (const recipient of page) {
        const state = await deliverRecipient(env, store, job, kind, recipient, fetchFn);
        if (state === 'failed') job.failed.push({ kind, id: recipient.id, attempts: 1, retryAt: Date.now() + RETRY_MS });
        job.cursor = recipient.id;
        budget -= 1;
        count(kind, state);
        await checkpoint();
      }
    }
    // Failed recipients do not block the remainder of the initial scan.
    // Each later attempt re-reads consent and recipient address.
    if (job.phase === KINDS.length && budget > 0) {
      const retries = job.failed.filter(r => r.retryAt <= Date.now()).slice(0, budget);
      for (const retry of retries) {
        const recipient = await store.recipientById(retry.kind, retry.id);
        const state = await deliverRecipient(env, store, job, retry.kind, recipient, fetchFn);
        if (state === 'failed') {
          retry.attempts = (retry.attempts || 1) + 1;
          retry.retryAt = Date.now() + Math.min(3600_000, RETRY_MS * (2 ** Math.min(retry.attempts - 1, 6)));
        }
        else job.failed = job.failed.filter(r => r !== retry);
        count(retry.kind, state);
        await checkpoint();
      }
    }
    job.done = job.phase === KINDS.length && job.failed.length === 0;
    result.pending = !job.done;
    return result;
  } finally {
    await checkpoint(true);
  }
}

export async function notifySubscribers(env, store, { subject, text, componentIds = [], ref, isMaintenance = false, eventKey }, fetchFn = fetch) {
  if (isPreview(env)) return { subscribers: 0, sent: 0, smsSent: 0, webhooks: 0 };
  // Key is tied to the single incident update or maintenance phase, not
  // to a subscriber address. Jobs contain only the intended public notice,
  // opaque recipient identifiers, and progress.
  const id = await hashToken(JSON.stringify([ref, eventKey || null, subject, text, componentIds, isMaintenance]));
  await store.createNotificationJob({ id, subject, text, ref, componentIds, isMaintenance,
    createdAt: new Date().toISOString(), updatedAt: Date.now(), phase: 0, cursor: '',
    failed: [], leaseExpires: 0, owner: null, done: false });
  try { return await drainNotificationJob(env, store, id, fetchFn); }
  catch {
    // Durable enqueue succeeded. The scheduler can resume from the last
    // persisted checkpoint; never report the incident itself as rejected.
    console.warn('Status notification job deferred', id);
    return { subscribers: 0, sent: 0, smsSent: 0, webhooks: 0, pending: true };
  }
}

export async function resumeNotificationJobs(env, store, fetchFn = fetch) {
  if (isPreview(env)) return;
  // Bounded work per tick; oldest unfinished job first so a large audience
  // cannot monopolize the Worker or silently drop subscribers.
  for (const job of await store.listNotificationJobs(1)) await drainNotificationJob(env, store, job.id, fetchFn);
}
