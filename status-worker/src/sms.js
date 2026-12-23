// SMS status notifications (D-2800/D-2801). Provider is the existing
// Twilio account shape, called from the Worker so messages survive an
// app outage. No vendor purchase happens in code: without the Worker
// secrets the channel is honestly unconfigured (503 on subscribe, the
// option hidden in the UI), never a silent no-send.
import { isPreview } from './environment.js';

// E.164 only. A bare national number is rejected rather than guessed:
// guessing a country code can text the wrong person.
export function normalizePhone(raw) {
  const cleaned = String(raw || '').replace(/[\s().-]/g, '');
  return /^\+[1-9]\d{7,14}$/.test(cleaned) ? cleaned : null;
}

export function smsConfigured(env) {
  return Boolean(env?.TWILIO_ACCOUNT_SID && env?.TWILIO_AUTH_TOKEN
    && (env?.TWILIO_MESSAGING_SERVICE_SID || env?.TWILIO_FROM_NUMBER));
}

export function emailConfigured(env) {
  return Boolean(env?.RESEND_API_KEY);
}

// Which subscribe channels can actually complete right now. The page
// offers only these (orderable-only); the API refuses the rest.
export function subscribeChannels(env) {
  if (isPreview(env)) return { email: false, sms: false };
  return { email: emailConfigured(env), sms: smsConfigured(env) };
}

export async function sendSms(env, { to, text }, fetchFn = fetch) {
  if (isPreview(env)) return { sent: false, reason: 'preview_read_only' };
  if (!smsConfigured(env)) return { sent: false, reason: 'no_provider_configured' };
  const body = new URLSearchParams({ To: to, Body: text.slice(0, 480) });
  if (env.TWILIO_MESSAGING_SERVICE_SID) body.set('MessagingServiceSid', env.TWILIO_MESSAGING_SERVICE_SID);
  else body.set('From', env.TWILIO_FROM_NUMBER);
  const res = await fetchFn(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.TWILIO_ACCOUNT_SID)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        authorization: `Basic ${btoa(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`)}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      signal: AbortSignal.timeout(8000),
      body: body.toString(),
    },
  );
  return { sent: res.ok, status: res.status };
}

// Twilio inbound webhook signature: base64 HMAC-SHA1 over the full URL
// plus sorted form params, keyed by the auth token. STOP handling trusts
// nothing unsigned; a forged STOP must not unsubscribe a victim.
export async function verifyTwilioSignature(env, url, params, signature) {
  if (!env?.TWILIO_AUTH_TOKEN || !signature) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const key = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(env.TWILIO_AUTH_TOKEN),
    { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  const expected = btoa(String.fromCharCode(...new Uint8Array(sig)));
  if (expected.length !== signature.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return diff === 0;
}

export const SMS_STOP_WORDS = ['stop', 'stopall', 'unsubscribe', 'cancel', 'end', 'quit'];
