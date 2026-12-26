import { decryptPII, hmacHex, signWebhook } from './crypto.js';
import { isPreview } from './environment.js';
import { sendSms } from './sms.js';

export { sendSms };

// Notifications send from the Worker through provider APIs, so they survive
// an app outage. No provider secret configured means log-only, honestly.
export async function sendEmail(env, { to, subject, text }, fetchFn = fetch) {
  if (isPreview(env)) return { sent: false, reason: 'preview_read_only' };
  if (!env?.RESEND_API_KEY) return { sent: false, reason: 'no_provider_configured' };
  const res = await fetchFn('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ from: env.STATUS_FROM_EMAIL || 'OxSteed Status <status@oxsteed.com>', to, subject, text }),
  });
  return { sent: res.ok, status: res.status };
}

export async function notifySubscribers(env, store, { subject, text, componentIds = [], ref, isMaintenance = false }, fetchFn = fetch) {
  if (isPreview(env)) return { subscribers: 0, sent: 0, smsSent: 0, webhooks: 0 };
  const subs = (await store.listSubscribers()).filter((s) => s.confirmed && !s.unsubscribedAt && (s.emailCipher || s.phoneCipher)
    && (!isMaintenance || s.maintenance !== false)
    && (!s.componentIds?.length || (componentIds.length && s.componentIds.some((id) => componentIds.includes(id)))));
  let sent = 0;
  let smsSent = 0;
  for (const sub of subs) {
    const unsub = `${sub.id}.${await hmacHex(env.STATUS_PII_KEY, `unsubscribe:${sub.id}`)}`;
    if (sub.emailCipher) {
      try {
        const email = await decryptPII(env.STATUS_PII_KEY, sub.emailCipher, `subscriber-email:${sub.id}`);
        const r = await sendEmail(env, { to: email, subject, text: `${text}

Unsubscribe: ${env.STATUS_SITE_URL || 'https://status.oxsteed.com'}/unsubscribe?token=${unsub}` }, fetchFn);
        if (r.sent) sent += 1;
        await store.logNotification({ kind: 'email', ref, detail: { subscriberId: sub.id, sent: r.sent, reason: r.reason || null } });
      } catch {
        await store.logNotification({ kind: 'email', ref, detail: { subscriberId: sub.id, sent: false, reason: 'decrypt_or_send_failed' } });
      }
    }
    if (sub.phoneCipher) {
      try {
        const phone = await decryptPII(env.STATUS_PII_KEY, sub.phoneCipher, `subscriber-phone:${sub.id}`);
        // Short, plain, one segment where possible. STOP always works;
        // the signed link deletes the number without a login.
        const r = await sendSms(env, {
          to: phone,
          text: `OxSteed status: ${subject.replace(/^OxSteed (status update|status|maintenance[^:]*): /, '')}. ${text} Reply STOP to end. ${env.STATUS_SITE_URL || 'https://status.oxsteed.com'}/unsubscribe?token=${unsub}`,
        }, fetchFn);
        if (r.sent) smsSent += 1;
        await store.logNotification({ kind: 'sms', ref, detail: { subscriberId: sub.id, sent: r.sent, reason: r.reason || null } });
      } catch {
        await store.logNotification({ kind: 'sms', ref, detail: { subscriberId: sub.id, sent: false, reason: 'decrypt_or_send_failed' } });
      }
    }
  }
  const hooks = (await store.listWebhooks()).filter((w) => w.confirmed && !w.disabledAt);
  for (const hook of hooks) {
    const body = JSON.stringify({ subject, text, componentIds, ref, at: new Date().toISOString() });
    const ts = Math.floor(Date.now() / 1000);
    const secret = hook.secretCipher ? await decryptPII(env.STATUS_PII_KEY, hook.secretCipher, `webhook-secret:${hook.id}`) : hook.secret;
    let status = 0;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await fetchFn(hook.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-oxsteed-signature': await signWebhook(secret, body, ts) },
          body, signal: AbortSignal.timeout(8000),
        });
        status = res.status;
        if (res.ok) break;
      } catch { status = 0; }
    }
    await store.logNotification({ kind: 'webhook', ref, detail: { webhookId: hook.id, status } });
  }
  return { subscribers: subs.length, sent, smsSent, webhooks: hooks.length };
}
