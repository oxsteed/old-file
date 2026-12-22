'use strict';
// OxSteed Verify provider bridge (D-2513, D-2514).
//
// Didit is a bridge, never the permanent rail (spec section 17):
// per-product workflows configured in the Didit console at the
// shortest retention with face template delete-with-session.
// Retention is a workflow setting, not a session-create field, so
// no invented payload field is sent. Only the verdict crosses back
// into Verify; the decision payload (document data, face data) is
// never stored by any caller of this module.
const crypto = require('crypto');
const net = require('net');
const { AppError } = require('../middleware/errorHandler');

function fail(msg, code, status = 400) { throw new AppError(msg, status, code); }

const WORKFLOW_ENV = {
  document_check: 'DIDIT_VERIFY_DOCUMENT_WORKFLOW_ID',
  liveness_face_match: 'DIDIT_VERIFY_LIVENESS_WORKFLOW_ID',
};
function providerConfigured(product) {
  const envName = WORKFLOW_ENV[product];
  if (!envName) return false;
  return Boolean(process.env.DIDIT_API_KEY
    && process.env.DIDIT_WEBHOOK_SECRET
    && String(process.env[envName] || '').trim());
}
function providerCapabilities() {
  return {
    document_check: providerConfigured('document_check'),
    liveness_face_match: providerConfigured('liveness_face_match'),
  };
}

// Create a hosted provider session. vendor_data binds the session
// to our provider-session row id and nothing about the subject: the
// tenant subject reference never leaves OxSteed.
async function createProviderSession({ product, sessionId, fetchImpl = fetch }) {
  if (!providerConfigured(product)) {
    fail('This Verify product is not configured for production yet',
      'verify_product_unavailable', 503);
  }
  const callbackUrl = process.env.DIDIT_CALLBACK_URL;
  let response;
  try {
    response = await fetchImpl('https://verification.didit.me/v3/session/', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.DIDIT_API_KEY,
      },
      body: JSON.stringify({
        workflow_id: String(process.env[WORKFLOW_ENV[product]]).trim(),
        vendor_data: `verify:${sessionId}`,
        ...(callbackUrl ? { callback: callbackUrl } : {}),
      }),
    });
  } catch {
    fail('Verification provider is temporarily unavailable',
      'verify_provider_unavailable', 502);
  }
  if (!response.ok) {
    fail('Verification provider refused the session',
      'verify_provider_unavailable', 502);
  }
  const data = await response.json().catch(() => null);
  const providerSessionId = typeof data?.session_id === 'string'
    ? data.session_id.trim() : '';
  const hostedUrl = typeof data?.url === 'string' ? data.url.trim() : '';
  if (!providerSessionId || !/^https:\/\//i.test(hostedUrl)) {
    fail('Verification provider returned an unusable session',
      'verify_provider_unavailable', 502);
  }
  const rawExpiry = typeof data?.expires_at === 'string' ? data.expires_at.trim() : '';
  const expiresAt = rawExpiry && Number.isFinite(Date.parse(rawExpiry))
    ? new Date(rawExpiry)
    : new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  return { providerSessionId, hostedUrl, expiresAt };
}

// Provider status to Verify verdict. Terminal verdicts settle and
// price exactly once; expired/abandoned/cancelled settle the
// session with no event and no price; anything else stays pending.
function verdictFromProviderStatus(rawStatus) {
  const status = String(rawStatus || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (['approved', 'verified', 'passed', 'pass'].includes(status)) {
    return { terminal: true, verdict: 'pass', priced: true };
  }
  if (['declined', 'failed', 'rejected', 'fail'].includes(status)) {
    return { terminal: true, verdict: 'fail', priced: true };
  }
  if (['in_review', 'review', 'manual_review'].includes(status)) {
    return { terminal: true, verdict: 'review', priced: true };
  }
  if (['expired', 'abandoned', 'canceled', 'cancelled'].includes(status)) {
    return { terminal: true, verdict: 'expired', priced: false };
  }
  return { terminal: false, verdict: null, priced: false };
}

// ── Tenant webhook delivery ─────────────────────────────────────────
// Public HTTPS only. A tenant webhook URL is an SSRF surface: no
// credentials in the URL, no loopback/private/link-local literals,
// no internal hostnames. DNS rebinding is bounded by re-validating
// the URL shape at delivery time and refusing redirects.
function validateWebhookUrl(raw) {
  let url;
  try { url = new URL(String(raw || '')); } catch {
    fail('webhookUrl must be a valid HTTPS URL', 'verify_webhook_url_invalid');
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    fail('webhookUrl must be a public HTTPS URL without credentials',
      'verify_webhook_url_invalid');
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.local')
    || host.endsWith('.internal') || !host.includes('.')) {
    fail('webhookUrl host is not a public hostname', 'verify_webhook_url_invalid');
  }
  if (net.isIP(host)) {
    const v4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
    const privateV4 = v4 && (
      Number(v4[1]) === 10 || Number(v4[1]) === 127 || Number(v4[1]) === 0
      || (Number(v4[1]) === 172 && Number(v4[2]) >= 16 && Number(v4[2]) <= 31)
      || (Number(v4[1]) === 192 && Number(v4[2]) === 168)
      || (Number(v4[1]) === 169 && Number(v4[2]) === 254)
      || Number(v4[1]) >= 224);
    const privateV6 = host === '::1' || host.startsWith('fe80:')
      || host.startsWith('fc') || host.startsWith('fd');
    if (privateV4 || privateV6) {
      fail('webhookUrl host is not a public address', 'verify_webhook_url_invalid');
    }
  }
  return url.toString();
}
function signWebhookBody(secret, body, timestampSeconds) {
  return crypto.createHmac('sha256', secret)
    .update(`${timestampSeconds}.${body}`).digest('hex');
}
async function deliverWebhook({ url, secret, payload, fetchImpl = fetch }) {
  const target = validateWebhookUrl(url);
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000);
  let response;
  try {
    response = await fetchImpl(target, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      headers: {
        'Content-Type': 'application/json',
        'X-OxSteed-Verify-Timestamp': String(timestamp),
        'X-OxSteed-Verify-Signature': `sha256=${signWebhookBody(secret, body, timestamp)}`,
      },
      body,
    });
  } catch {
    return { delivered: false, statusCode: null, errorCode: 'network_error' };
  }
  if (response.status >= 200 && response.status < 300) {
    return { delivered: true, statusCode: response.status, errorCode: null };
  }
  return {
    delivered: false, statusCode: response.status,
    errorCode: `http_${response.status}`,
  };
}

module.exports = {
  WORKFLOW_ENV, providerConfigured, providerCapabilities,
  createProviderSession, verdictFromProviderStatus,
  validateWebhookUrl, signWebhookBody, deliverWebhook,
};
