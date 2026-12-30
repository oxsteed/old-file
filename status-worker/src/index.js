import { applyStale, badgeSvg, deriveHeadline, publicComponent, rssFeed } from './status.js';
import { blindIndex, encryptPII, hashToken, hmacHex, randomToken, timingSafeEqual, unb64url } from './crypto.js';
import { COMPONENTS } from './components.js';
import { makeStore } from './store.js';
import { componentExtras, runProbes } from './probes.js';
import { notifySubscribers, resumeNotificationJobs, sendEmail } from './notify.js';
import { isPreview } from './environment.js';
import { evaluateSoak, parseVantageRegistry, publicVantages } from './vantages.js';
import { emailConfigured, normalizePhone, sendSms, smsConfigured, subscribeChannels, verifyTwilioSignature, SMS_STOP_WORDS } from './sms.js';

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*', ...SECURITY_HEADERS, ...extra },
  });
}
const err = (status, message) => json({ error: message }, status);

async function buildSnapshot(env, store, now = new Date()) {
  const components = await store.getComponents();
  const updatedAt = components.map((c) => c.lastCheckedAt).filter(Boolean).sort().at(-1) || null;
  const { stale, components: shown } = applyStale(components, updatedAt, now.getTime());
  const maintenanceAll = await store.listMaintenance();
  const activeMaint = maintenanceAll.filter((m) => new Date(m.startsAt) <= now && new Date(m.endsAt) > now);
  const maintIds = new Set(activeMaint.flatMap((m) => m.componentIds || []));
  const withMaint = shown.map((c) => !stale && maintIds.has(c.id) && c.state === 'operational' ? { ...c, state: 'maintenance' } : c);
  const pub = [];
  for (const c of withMaint) pub.push(publicComponent(c, await componentExtras(store, c.id)));
  const strip = (i) => ({ ...i, updates: (i.updates || []).map(({ author, ...u }) => u) });
  const incidents = (await store.listIncidents()).filter((i) => !i.autoDraft && !i.dismissed).map(strip);
  const maintenance = maintenanceAll;
  const headline = deriveHeadline(pub, { stale });
  const registry = parseVantageRegistry(env);
  const vantages = publicVantages(registry, await store.getVantageReports(), now.getTime()).map(v => stale ? { ...v, state: 'unknown', stale: true, lastKnownState: v.state } : v);
  const rollups = await store.allRollups();
  const byComponent = {};
  for (const r of rollups) (byComponent[r.componentId] ||= []).push(r);
  const soak = evaluateSoak(pub, byComponent, now);
  return {
    headline, stale, updatedAt, generatedAt: now.toISOString(),
    scope: headline.scope, components: pub, vantages,
    channels: subscribeChannels(env),
    soak: { soakDays: soak.soakDays, ready: soak.ready, blockers: soak.blockers }, 
    incidents: incidents.filter((i) => i.status !== 'resolved'),
    recentIncidents: incidents.slice(0, 20),
    maintenance: maintenance.filter((m) => new Date(m.endsAt) > now).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt)),
    uptimeFormula: 'Uptime is successful checks divided by total checks per day. Checks inside maintenance announced at least 72 hours ahead are excluded when sample detail is available; otherwise history is retained and marked unadjusted.',
  };
}

function reconcileCachedSnapshot(cached, refreshFailed = false) {
  const { stale, components } = applyStale(cached.components, cached.updatedAt, Date.now(), refreshFailed || cached.stale);
  const headline = deriveHeadline(components, { stale });
  return { ...cached, stale, components, headline, scope: headline.scope,
    vantages: (cached.vantages || []).map(v => stale
      ? { ...v, stale: true, state: 'unknown', lastKnownState: v.lastKnownState || v.state } : v) };
}

// Admin identity comes from Cloudflare Access, independent of app auth.
// Roles are env allowlists; threshold changes need owner or commander.
let jwksCache = { at: 0, keys: [] };
export async function verifyAccessJwt(env, request, fetchFn = fetch) {
  const token = request.headers.get('cf-access-jwt-assertion');
  if (!token || !env?.ACCESS_TEAM_DOMAIN || !env?.ACCESS_AUD) return null;
  try {
    const [h, payloadB64, sigB64] = token.split('.');
    const header = JSON.parse(new TextDecoder().decode(unb64url(h)));
    const payload = JSON.parse(new TextDecoder().decode(unb64url(payloadB64)));
    if (payload.aud !== env.ACCESS_AUD && !(Array.isArray(payload.aud) && payload.aud.includes(env.ACCESS_AUD))) return null;
    if (!payload.exp || payload.exp * 1000 < Date.now()) return null;
    if (Date.now() - jwksCache.at > 3600e3) {
      const res = await fetchFn(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
      jwksCache = { at: Date.now(), keys: (await res.json()).keys || [] };
    }
    const jwk = jwksCache.keys.find((k) => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64url(sigB64), new TextEncoder().encode(`${h}.${payloadB64}`));
    return ok ? String(payload.email || '').toLowerCase() : null;
  } catch { return null; }
}
export async function adminRole(env, request, fetchFn = fetch) {
  const email = await verifyAccessJwt(env, request, fetchFn);
  if (!email) return null;
  const list = (name) => (env?.[name] || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (list('STATUS_ADMIN_OWNERS').includes(email)) return { email, role: 'owner' };
  if (list('STATUS_ADMIN_COMMANDERS').includes(email)) return { email, role: 'commander' };
  if (list('STATUS_ADMIN_EDITORS').includes(email)) return { email, role: 'editor' };
  if (list('STATUS_ADMIN_VIEWERS').includes(email)) return { email, role: 'viewer' };
  return null;
}

const rateBuckets = new Map();
function rateLimited(key, limit = 20, windowMs = 60_000) {
  const now = Date.now();
  const bucket = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  bucket.push(now); rateBuckets.set(key, bucket);
  return bucket.length > limit;
}

// SMS double opt-in (D-2801): a 6-digit code, hashed at rest, 15-minute
// expiry, attempt cap. Phone is AES-GCM encrypted with a blind index,
// exactly like email. Unconfigured provider refuses honestly (503).
async function subscribeSms(request, env, store, body, ip, fetchFn) {
  const phone = normalizePhone(body?.phone);
  if (!phone) return err(400, 'Valid phone in international format (+...) required');
  if (!env?.STATUS_PII_KEY) return err(503, 'Subscriptions are not configured yet');
  if (!smsConfigured(env)) return err(503, 'Text updates are not configured yet');
  if (rateLimited(`sub-sms-addr:${phone}`, 3, 3600_000)) return err(429, 'Too many requests for this number');
  if (env.TURNSTILE_SECRET) {
    const verify = await fetchFn('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: body.turnstileToken || '', remoteip: ip }),
    }).then((r) => r.json()).catch(() => ({ success: false }));
    if (!verify.success) return err(403, 'Verification failed');
  }
  const blind = await blindIndex(env.STATUS_PII_KEY, `sms:${phone}`);
  let sub = await store.findSubscriberByBlind(blind);
  if (!sub) sub = { id: randomToken(12), blindIndex: blind, confirmed: false, createdAt: new Date().toISOString() };
  sub.channel = 'sms';
  sub.phoneCipher = await encryptPII(env.STATUS_PII_KEY, phone, `subscriber-phone:${sub.id}`);
  sub.pendingComponentIds = Array.isArray(body.componentIds)
    ? body.componentIds.filter((id) => COMPONENTS.some((c) => c.id === id)).slice(0, 12)
    : (sub.componentIds || []);
  sub.pendingMaintenance = body.maintenance !== false;
  if (!sub.confirmed) { sub.componentIds = sub.pendingComponentIds; sub.maintenance = sub.pendingMaintenance; }
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
  sub.smsConfirmCodeHash = await hmacHex(env.STATUS_PII_KEY, `sms-confirm:${sub.id}:${code}`);
  sub.smsConfirmExpiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
  sub.smsConfirmAttempts = 0;
  sub.unsubscribedAt = null;
  await store.saveSubscriber(sub);
  const sent = await sendSms(env, {
    to: phone,
    text: `OxSteed status code: ${code}. Enter it to confirm text updates. Ignore if you did not request this.`,
  }, fetchFn);
  if (!sent.sent) return err(502, 'Confirmation text could not be sent. Try again later.');
  return json({ ok: true, channel: 'sms', message: 'Check your phone for a 6-digit code.' }, 202);
}

async function handleRequestInner(request, env, store = makeStore(env), fetchFn = fetch) {
  const url = new URL(request.url);
  const path = url.pathname;
  const siteUrl = isPreview(env) ? '' : (env?.STATUS_SITE_URL || 'https://status.oxsteed.com');
  if (request.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': isPreview(env) ? 'GET,HEAD' : 'GET,POST,PATCH', ...SECURITY_HEADERS } });
  if (isPreview(env) && (path.startsWith('/api/admin/') || !['GET', 'HEAD'].includes(request.method))) {
    return err(403, 'Status preview is read-only');
  }

  if (path.startsWith('/api/v2/') || path === '/badge.svg' || path === '/feed.rss') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (rateLimited(`pub:${ip}`, 120)) return err(429, 'Too many requests');
  }
  async function currentSnapshot() {
    const cached = await store.getSnapshot().catch(() => null);
    if (cached && Date.now() - new Date(cached.generatedAt).getTime() < 30_000) {
      return reconcileCachedSnapshot(cached);
    }
    try { return await buildSnapshot(env, store); }
    catch {
      if (!cached) throw new Error('status store unavailable');
      return reconcileCachedSnapshot(cached, true);
    }
  }
  if (path === '/api/v2/status.json' || path === '/api/v2/components.json' || path === '/api/v2/incidents.json') {
    const snap = await currentSnapshot();
    if (path.endsWith('status.json')) return json({ headline: snap.headline, stale: snap.stale, updatedAt: snap.updatedAt, scope: snap.scope });
    if (path.endsWith('components.json')) return json({ components: snap.components, stale: snap.stale, updatedAt: snap.updatedAt });
    return json({ incidents: snap.recentIncidents, maintenance: snap.maintenance });
  }
  if (path === '/api/v2/snapshot.json') return json(await currentSnapshot(), 200, { 'cache-control': 'public, max-age=30' });
  if (path === '/badge.svg') {
    const snap = await currentSnapshot();
    return new Response(badgeSvg(snap.stale ? 'unknown' : snap.headline.state), {
      headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=30', ...SECURITY_HEADERS },
    });
  }
  if (path === '/feed.rss') {
    const snap = await currentSnapshot();
    return new Response(rssFeed({ incidents: snap.recentIncidents, maintenance: snap.maintenance, siteUrl }), {
      headers: { 'content-type': 'application/rss+xml', 'cache-control': 'public, max-age=60', ...SECURITY_HEADERS },
    });
  }

  if (path === '/api/subscribe' && request.method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (rateLimited(`sub:${ip}`)) return err(429, 'Too many requests');
    const body = await request.json().catch(() => null);
    if (body?.channel === 'sms') return subscribeSms(request, env, store, body, ip, fetchFn);
    const email = String(body?.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return err(400, 'Valid email required');
    if (!env?.STATUS_PII_KEY || !emailConfigured(env)) return err(503, 'Email updates are not configured yet');
    if (rateLimited(`sub-addr:${email}`, 3, 3600_000)) return err(429, 'Too many requests for this address');
    if (env.TURNSTILE_SECRET) {
      const verify = await fetchFn('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secret: env.TURNSTILE_SECRET, response: body.turnstileToken || '', remoteip: ip }),
      }).then((r) => r.json()).catch(() => ({ success: false }));
      if (!verify.success) return err(403, 'Verification failed');
    }
    const blind = await blindIndex(env.STATUS_PII_KEY, email);
    let sub = await store.findSubscriberByBlind(blind);
    const confirmToken = randomToken();
    if (!sub) sub = { id: randomToken(12), blindIndex: blind, confirmed: false, createdAt: new Date().toISOString() };
    sub.emailCipher = await encryptPII(env.STATUS_PII_KEY, email, `subscriber-email:${sub.id}`);
    sub.pendingComponentIds = Array.isArray(body.componentIds) ? body.componentIds.filter((id) => COMPONENTS.some((c) => c.id === id)).slice(0, 12) : (sub.componentIds || []);
    sub.pendingMaintenance = body.maintenance !== false;
    if (!sub.confirmed) { sub.componentIds = sub.pendingComponentIds; sub.maintenance = sub.pendingMaintenance; }
    sub.confirmTokenHash = await hashToken(confirmToken);
    sub.confirmExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    sub.unsubscribedAt = null;
    await store.saveSubscriber(sub);
    const sent = await sendEmail(env, {
      to: email, subject: 'Confirm OxSteed status updates',
      text: `Confirm status updates: ${siteUrl}/confirm?token=${confirmToken}\nIf you did not request this, ignore this email.`,
    }, fetchFn);
    if (!sent.sent) return err(502, 'Confirmation email could not be sent. Try again later.');
    return json({ ok: true, message: 'Check your email to confirm.' }, 202);
  }
  if (path === '/confirm' && request.method === 'GET') {
    return new Response(`<!doctype html><title>Confirm OxSteed status updates</title><form method="POST" action="/confirm?token=${encodeURIComponent(url.searchParams.get('token') || '')}"><button type="submit">Confirm subscription</button></form>`, { headers: { 'content-type': 'text/html', ...SECURITY_HEADERS } });
  }
  if (path === '/confirm' && request.method === 'POST') {
    const token = url.searchParams.get('token') || '';
    const hash = await hashToken(token);
    const sub = (await store.listSubscribers()).find((s) => s.confirmTokenHash === hash);
    if (!sub || new Date(sub.confirmExpiresAt) < new Date()) return err(400, 'Confirmation link expired or invalid');
    sub.confirmed = true; sub.confirmTokenHash = null;
    if (sub.pendingComponentIds) sub.componentIds = sub.pendingComponentIds;
    if (sub.pendingMaintenance !== undefined) sub.maintenance = sub.pendingMaintenance;
    delete sub.pendingComponentIds; delete sub.pendingMaintenance;
    await store.saveSubscriber(sub);
    return json({ ok: true, message: 'Subscribed to OxSteed status updates.' });
  }
  if (path === '/unsubscribe' && request.method === 'GET') {
    return new Response(`<!doctype html><title>Unsubscribe from OxSteed status</title><form method="POST" action="/unsubscribe?token=${encodeURIComponent(url.searchParams.get('token') || '')}"><button type="submit">Unsubscribe and delete my email</button></form>`, { headers: { 'content-type': 'text/html', ...SECURITY_HEADERS } });
  }
  if (path === '/unsubscribe' && request.method === 'POST') {
    const [id, sig] = (url.searchParams.get('token') || '').split('.');
    const sub = (await store.listSubscribers()).find((s) => s.id === id);
    const expected = sub && env?.STATUS_PII_KEY ? await hmacHex(env.STATUS_PII_KEY, `unsubscribe:${id}`) : '';
    if (!sub || !timingSafeEqual(sig || '', expected)) return err(400, 'Unsubscribe link invalid');
    // Delete PII, keep only hashed suppression record.
    sub.emailCipher = null; sub.phoneCipher = null; sub.confirmed = false; sub.unsubscribedAt = new Date().toISOString();
    await store.saveSubscriber(sub);
    return json({ ok: true, message: 'Unsubscribed. Your contact details were deleted.' });
  }

  if (path === '/api/subscribe/confirm-sms' && request.method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (rateLimited(`sms-confirm:${ip}`, 10)) return err(429, 'Too many requests');
    const body = await request.json().catch(() => null);
    const phone = normalizePhone(body?.phone);
    const code = String(body?.code || '').trim();
    if (!phone || !/^\d{6}$/.test(code) || !env?.STATUS_PII_KEY) return err(400, 'Phone and 6-digit code required');
    const blind = await blindIndex(env.STATUS_PII_KEY, `sms:${phone}`);
    const sub = await store.findSubscriberByBlind(blind);
    if (!sub || !sub.smsConfirmCodeHash || new Date(sub.smsConfirmExpiresAt) < new Date()) {
      return err(400, 'Confirmation code expired or invalid');
    }
    if ((sub.smsConfirmAttempts || 0) >= 5) return err(429, 'Too many attempts. Request a new code.');
    sub.smsConfirmAttempts = (sub.smsConfirmAttempts || 0) + 1;
    const given = await hmacHex(env.STATUS_PII_KEY, `sms-confirm:${sub.id}:${code}`);
    if (!timingSafeEqual(given, sub.smsConfirmCodeHash)) {
      await store.saveSubscriber(sub);
      return err(400, 'Confirmation code expired or invalid');
    }
    sub.confirmed = true; sub.smsConfirmCodeHash = null; sub.smsConfirmAttempts = 0;
    if (sub.pendingComponentIds) sub.componentIds = sub.pendingComponentIds;
    if (sub.pendingMaintenance !== undefined) sub.maintenance = sub.pendingMaintenance;
    delete sub.pendingComponentIds; delete sub.pendingMaintenance;
    await store.saveSubscriber(sub);
    return json({ ok: true, message: 'Subscribed to OxSteed status texts.' });
  }

  // Twilio inbound: STOP (and friends) deletes the number. Signature
  // verified; unsigned requests change nothing.
  if (path === '/api/sms/inbound' && request.method === 'POST') {
    const form = await request.formData().catch(() => null);
    if (!form) return err(400, 'Form body required');
    const params = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
    const okSig = await verifyTwilioSignature(env, url.toString(), params,
      request.headers.get('x-twilio-signature') || '');
    if (!okSig) return err(403, 'Invalid signature');
    const phone = normalizePhone(params.From);
    const word = String(params.Body || '').trim().toLowerCase();
    if (phone && SMS_STOP_WORDS.includes(word) && env?.STATUS_PII_KEY) {
      const sub = await store.findSubscriberByBlind(await blindIndex(env.STATUS_PII_KEY, `sms:${phone}`));
      if (sub) {
        sub.phoneCipher = null; sub.confirmed = false;
        sub.unsubscribedAt = new Date().toISOString();
        await store.saveSubscriber(sub);
      }
    }
    return new Response('<?xml version="1.0" encoding="UTF-8"?><Response></Response>',
      { headers: { 'content-type': 'text/xml', ...SECURITY_HEADERS } });
  }

  // Signed external probe reports (D-2802): a registered vantage node
  // reports what it measured. Unregistered vantages, heartbeat
  // components, and unsigned or stale reports are refused, so a region
  // card can never be invented by an arbitrary caller.
  if (path === '/api/probe-report' && request.method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (rateLimited(`probe:${ip}`, 120)) return err(429, 'Too many requests');
    if (!env?.STATUS_PROBE_SECRET) return err(503, 'External probe reports are not configured');
    const body = await request.json().catch(() => null);
    const vantageId = String(body?.vantageId || '');
    const componentId = String(body?.componentId || '');
    const rawState = String(body?.rawState || '');
    const registry = parseVantageRegistry(env);
    if (!registry.some((v) => v.id === vantageId && v.id !== 'cloudflare-edge')) {
      return err(404, 'Unknown vantage');
    }
    const component = COMPONENTS.find((c) => c.id === componentId);
    if (!component || component.probe === 'heartbeat') return err(404, 'Unknown component');
    if (!['operational', 'degraded', 'partial_outage', 'major_outage', 'unknown'].includes(rawState)) {
      return err(400, 'Valid rawState required');
    }
    const ts = Number(request.headers.get('x-oxsteed-timestamp') || 0);
    if (Math.abs(Date.now() / 1000 - ts) > 300) return err(401, 'Probe report timestamp stale');
    const expected = await hmacHex(env.STATUS_PROBE_SECRET,
      `${vantageId}.${componentId}.${rawState}.${ts}`);
    if (!timingSafeEqual(request.headers.get('x-oxsteed-probe') || '', expected)) {
      return err(401, 'Invalid probe signature');
    }
    await store.saveVantageReport({
      vantageId, componentId, rawState,
      latencyMs: Number.isFinite(body.latencyMs) ? Math.max(0, Math.min(60000, body.latencyMs)) : null,
      at: new Date().toISOString(),
    });
    return json({ ok: true });
  }

  if (path === '/api/webhooks' && request.method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (rateLimited(`hook:${ip}`, 10)) return err(429, 'Too many requests');
    const body = await request.json().catch(() => null);
    let hookUrl;
    try { hookUrl = new URL(body?.url); } catch { return err(400, 'Valid HTTPS URL required'); }
    if (hookUrl.protocol !== 'https:') return err(400, 'Valid HTTPS URL required');
    const email = String(body?.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !env?.STATUS_PII_KEY) return err(400, 'Valid email required');
    const confirmToken = randomToken();
    const hookId = randomToken(12);
    const hookSecret = randomToken();
    const hook = {
      id: hookId, url: hookUrl.toString(),
      secretCipher: await encryptPII(env.STATUS_PII_KEY, hookSecret, `webhook-secret:${hookId}`),
      emailCipher: await encryptPII(env.STATUS_PII_KEY, email, `webhook-email:${hookId}`),
      confirmed: false, confirmTokenHash: await hashToken(confirmToken),
      confirmExpiresAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(), createdAt: new Date().toISOString(),
    };
    await store.saveWebhook(hook);
    const sentHook = await sendEmail(env, { to: email, subject: 'Confirm OxSteed status webhook', text: `Confirm webhook: ${siteUrl}/confirm-webhook?token=${confirmToken}` }, fetchFn);
    if (!sentHook.sent) return err(502, 'Confirmation email could not be sent. Try again later.');
    return json({ ok: true, message: 'Check your email to confirm the webhook. Signing secret is shown after confirmation.' }, 202);
  }
  if (path === '/confirm-webhook' && request.method === 'GET') {
    return new Response(`<!doctype html><title>Confirm OxSteed status webhook</title><form method="POST" action="/confirm-webhook?token=${encodeURIComponent(url.searchParams.get('token') || '')}"><button type="submit">Confirm webhook</button></form>`, { headers: { 'content-type': 'text/html', ...SECURITY_HEADERS } });
  }
  if (path === '/confirm-webhook' && request.method === 'POST') {
    const hash = await hashToken(url.searchParams.get('token') || '');
    const hook = (await store.listWebhooks()).find((w) => w.confirmTokenHash === hash);
    if (!hook || new Date(hook.confirmExpiresAt) < new Date()) return err(400, 'Confirmation link expired or invalid');
    hook.confirmed = true; hook.confirmTokenHash = null;
    await store.saveWebhook(hook);
    const { decryptPII } = await import('./crypto.js');
    return json({ ok: true, webhookId: hook.id, signingSecret: await decryptPII(env.STATUS_PII_KEY, hook.secretCipher, `webhook-secret:${hook.id}`) });
  }

  const heartbeatMatch = path.match(/^\/api\/heartbeat\/([\w-]+)$/);
  if (heartbeatMatch && request.method === 'POST') {
    if (!env?.STATUS_HEARTBEAT_SECRET) return err(503, 'Heartbeats are not configured');
    // Least privilege: a heartbeat can only prove heartbeat components.
    // Web/API/payments truth comes from edge probes, never the app
    // asserting its own health.
    if (!COMPONENTS.some((c) => c.id === heartbeatMatch[1] && c.probe === 'heartbeat')) return err(404, 'Unknown component');
    const ts = Number(request.headers.get('x-oxsteed-timestamp') || 0);
    if (Math.abs(Date.now() / 1000 - ts) > 300) return err(401, 'Heartbeat timestamp stale');
    const given = request.headers.get('x-oxsteed-heartbeat') || '';
    const expected = await hmacHex(env.STATUS_HEARTBEAT_SECRET, `${heartbeatMatch[1]}.${ts}`);
    if (!timingSafeEqual(given, expected)) return err(401, 'Invalid heartbeat signature');
    await store.setHeartbeat(heartbeatMatch[1], new Date().toISOString());
    return json({ ok: true });
  }

  if (path.startsWith('/api/admin/')) {
    const admin = await adminRole(env, request, fetchFn);
    if (!admin) return err(403, 'Cloudflare Access admin identity required');
    if (request.method !== 'GET') {
      const origin = request.headers.get('origin');
      if (origin && new URL(origin).host !== url.host) return err(403, 'Cross-origin admin request refused');
      if (admin.role === 'viewer') return err(403, 'Viewer role cannot publish');
      if (admin.role === 'editor' && !/^\/api\/admin\/incidents\/[\w-]+\/updates$/.test(path)) return err(403, 'Editor role can only post incident updates');
    }
    const body = request.method === 'GET' ? null : await request.json().catch(() => ({}));
    if (path === '/api/admin/incidents' && request.method === 'POST') {
      const incident = {
        id: randomToken(9), title: String(body.title || '').slice(0, 200),
        status: body.status || 'investigating', severity: body.severity || 'minor',
        componentIds: body.componentIds || [], startedAt: new Date().toISOString(), resolvedAt: null,
        updates: [{ at: new Date().toISOString(), status: body.status || 'investigating', body: String(body.body || '').slice(0, 2000), author: admin.email }],
        postmortemUrl: null,
      };
      if (!incident.title) return err(400, 'Title required');
      await store.saveIncident(incident);
      await store.audit({ actor: admin.email, action: 'incident.create', detail: { id: incident.id } });
      await notifySubscribers(env, store, { subject: `OxSteed status: ${incident.title}`, text: incident.updates[0].body, componentIds: incident.componentIds, ref: incident.id, eventKey: incident.updates[0].at }, fetchFn);
      return json({ incident }, 201);
    }
    const updateMatch = path.match(/^\/api\/admin\/incidents\/([\w-]+)\/updates$/);
    if (updateMatch && request.method === 'POST') {
      const incident = (await store.listIncidents()).find((i) => i.id === updateMatch[1]);
      if (!incident) return err(404, 'Incident not found');
      const status = body.status || incident.status;
      incident.status = status;
      if (status === 'resolved') incident.resolvedAt = new Date().toISOString();
      if (body.postmortemUrl) { const u = new URL(body.postmortemUrl); if (u.protocol !== 'https:') return err(400, 'Postmortem URL must be HTTPS'); incident.postmortemUrl = u.toString().slice(0, 500); }
      incident.updates.unshift({ at: new Date().toISOString(), status, body: String(body.body || '').slice(0, 2000), author: admin.email });
      await store.saveIncident(incident);
      await store.audit({ actor: admin.email, action: 'incident.update', detail: { id: incident.id, status } });
      await notifySubscribers(env, store, { subject: `OxSteed status update: ${incident.title}`, text: body.body || status, componentIds: incident.componentIds, ref: incident.id, eventKey: incident.updates[0].at }, fetchFn);
      return json({ incident });
    }
    if (path === '/api/admin/maintenance' && request.method === 'POST') {
      const m = {
        id: randomToken(9), title: String(body.title || '').slice(0, 200),
        description: String(body.description || '').slice(0, 2000),
        componentIds: body.componentIds || [], startsAt: body.startsAt, endsAt: body.endsAt,
        announcedAt: new Date().toISOString(),
      };
      if (!m.title || !m.startsAt || !m.endsAt) return err(400, 'Title, startsAt, endsAt required');
      await store.saveMaintenance(m);
      await store.audit({ actor: admin.email, action: 'maintenance.create', detail: { id: m.id } });
      await notifySubscribers(env, store, { subject: `OxSteed maintenance scheduled: ${m.title}`, text: m.description, componentIds: m.componentIds, ref: m.id, eventKey: m.cancelledAt || m.announcedAt, isMaintenance: true }, fetchFn);
      return json({ maintenance: m }, 201);
    }
    const thresholdMatch = path.match(/^\/api\/admin\/thresholds\/([\w-]+)$/);
    if (thresholdMatch && request.method === 'PATCH') {
      if (!['owner', 'commander'].includes(admin.role)) return err(403, 'Threshold changes need owner or commander');
      const second = String(body.secondAdminEmail || '').toLowerCase();
      const approvers = `${env.STATUS_ADMIN_OWNERS || ''},${env.STATUS_ADMIN_COMMANDERS || ''}`.split(',').map((x) => x.trim().toLowerCase());
      if (!second || second === admin.email || !approvers.includes(second)) return err(403, 'Threshold changes need a second admin');
      if (!COMPONENTS.some((c) => c.id === thresholdMatch[1]) || !(Number(body.degradedP95Ms) > 0)) return err(400, 'Valid component and positive threshold required');
      await store.setThreshold(thresholdMatch[1], { degradedP95Ms: Number(body.degradedP95Ms) });
      await store.audit({ actor: admin.email, action: 'threshold.update', detail: { id: thresholdMatch[1], degradedP95Ms: body.degradedP95Ms } });
      return json({ ok: true });
    }
    if (path === '/api/admin/me') return json({ admin });
    if (path === '/api/admin/overview' && request.method === 'GET') {
      const [incidents, maintenance, thresholds, audit, notifications, subs, hooks] = await Promise.all([
        store.listIncidents(), store.listMaintenance(), store.getThresholds(),
        store.listAudit(50), store.listNotifications(50),
        store.listSubscribers(), store.listWebhooks(),
      ]);
      const rollups = await store.allRollups();
      const byComponent = {};
      for (const r of rollups) (byComponent[r.componentId] ||= []).push(r);
      const components = await store.getComponents();
      return json({
        admin,
        components: components.map((c) => ({
          id: c.id, name: c.name, state: c.state, lastCheckedAt: c.lastCheckedAt || null,
          lastRawState: c.lastRawState || null, degradedP95Ms: thresholds[c.id]?.degradedP95Ms ?? c.degradedP95Ms,
          vantageStates: c.vantageStates || null,
        })),
        vantages: publicVantages(parseVantageRegistry(env), await store.getVantageReports()),
        soak: evaluateSoak(components, byComponent),
        channels: subscribeChannels(env),
        incidents, maintenance, thresholds, audit, notifications,
        subscribers: {
          confirmedEmail: subs.filter((x) => x.confirmed && x.emailCipher).length,
          confirmedSms: subs.filter((x) => x.confirmed && x.phoneCipher).length,
          pending: subs.filter((x) => !x.confirmed && !x.unsubscribedAt).length,
          unsubscribed: subs.filter((x) => x.unsubscribedAt).length,
        },
        webhooks: { confirmed: hooks.filter((w) => w.confirmed && !w.disabledAt).length },
        notificationBacklog: await store.notificationBacklog(),
      });
    }
    // Auto-draft lifecycle (D-2804): a human confirms (publishes with
    // their own words) or dismisses. Automation never publishes prose.
    const draftMatch = path.match(/^\/api\/admin\/incidents\/([\w-]+)\/(confirm-draft|dismiss-draft)$/);
    if (draftMatch && request.method === 'POST') {
      if (!['owner', 'commander'].includes(admin.role)) return err(403, 'Draft decisions need owner or commander');
      const incident = (await store.listIncidents()).find((i) => i.id === draftMatch[1]);
      if (!incident || !incident.autoDraft) return err(404, 'Auto-draft not found');
      if (draftMatch[2] === 'dismiss-draft') {
        incident.autoDraft = false; incident.status = 'resolved';
        incident.resolvedAt = new Date().toISOString(); incident.dismissed = true;
        await store.saveIncident(incident);
        await store.audit({ actor: admin.email, action: 'incident.dismiss-draft', detail: { id: incident.id } });
        return json({ incident });
      }
      const bodyText = String(body.body || '').slice(0, 2000);
      if (!bodyText) return err(400, 'A human update is required to publish');
      incident.autoDraft = false;
      incident.title = String(body.title || incident.title).slice(0, 200);
      incident.status = body.status || 'investigating';
      incident.updates.unshift({ at: new Date().toISOString(), status: incident.status, body: bodyText, author: admin.email });
      await store.saveIncident(incident);
      await store.audit({ actor: admin.email, action: 'incident.confirm-draft', detail: { id: incident.id } });
      await notifySubscribers(env, store, { subject: `OxSteed status: ${incident.title}`, text: bodyText, componentIds: incident.componentIds, ref: incident.id, eventKey: incident.updates[0].at }, fetchFn);
      return json({ incident });
    }
    const maintCancel = path.match(/^\/api\/admin\/maintenance\/([\w-]+)\/cancel$/);
    if (maintCancel && request.method === 'POST') {
      const m = (await store.listMaintenance()).find((x) => x.id === maintCancel[1]);
      if (!m) return err(404, 'Maintenance not found');
      if (m.cancelledAt) return json({ maintenance: m });
      m.cancelledAt = new Date().toISOString();
      m.endsAt = new Date(Math.min(Date.now(), new Date(m.endsAt).getTime())).toISOString();
      await store.saveMaintenance(m);
      await store.audit({ actor: admin.email, action: 'maintenance.cancel', detail: { id: m.id } });
      await notifySubscribers(env, store, { subject: `OxSteed maintenance cancelled: ${m.title}`, text: m.description || '', componentIds: m.componentIds, ref: m.id, eventKey: m.cancelledAt || m.announcedAt, isMaintenance: true }, fetchFn);
      return json({ maintenance: m });
    }
    return err(404, 'Unknown admin route');
  }

  if (env?.ASSETS) {
    const assetPath = path === '/admin' ? '/admin.html' : path;
    const res = await env.ASSETS.fetch(new Request(new URL(assetPath, url), request));
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
    return new Response(res.body, { status: res.status, headers });
  }
  return err(404, 'Not found');
}

export async function handleRequest(request, env, store = makeStore(env), fetchFn = fetch) {
  const response = await handleRequestInner(request, env, store, fetchFn);
  if (!isPreview(env)) return response;
  const headers = new Headers(response.headers);
  headers.set('x-robots-tag', 'noindex');
  headers.set('x-oxsteed-status-environment', 'preview');
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  fetch: (request, env) => handleRequest(request, env),
  async scheduled(_event, env, ctx) {
    if (isPreview(env)) return;
    const store = makeStore(env);
    ctx.waitUntil((async () => {
      const components = await runProbes(env, store);
      await store.prune();
      try {
        await maintenanceNotifications(env, store);
        await resumeNotificationJobs(env, store);
      } catch {
        // Delivery backlog is retried separately; a stalled provider must
        // not stop publishing measured status.
        console.warn('Status notifications delayed');
      }
      await ensureMajorOutageDraft(store, components);
      await store.publishSnapshot(await buildSnapshot(env, store));
    })());
  },
};

// A human decision changes the public draft lifecycle, not the measured
// outage identity. Only a newly major component (or recovery followed by
// a fresh failure) creates another draft.
export async function ensureMajorOutageDraft(store, components) {
  const major = components.filter(c => c.state === 'major_outage');
  const previous = await store.getMajorOutageEvents();
  const seen = new Set(previous);
  const events = major.map(c => `${c.id}:${c.majorOutageStartedAt || c.lastCheckedAt || 'legacy'}`);
  const fresh = major.some((_c, i) => !seen.has(events[i]));
  if (fresh) {
    // Stable identity means a crash after insertion but before recording
    // the active set cannot re-create a confirmed or dismissed draft.
    const id = `auto-${await hashToken(events.slice().sort().join('|'))}`;
    const existing = await store.getIncident(id);
    if (!existing) {
      const now = new Date().toISOString();
      await store.createIncidentIfAbsent({
        id, title: `Major outage: ${major.map(c => c.name).join(', ')}`,
        status: 'investigating', severity: 'major', autoDraft: true,
        componentIds: major.map(c => c.id), startedAt: now, resolvedAt: null,
        updates: [{ at: now, status: 'investigating', body: 'Automated detection. A human update follows.', author: 'status-probes' }],
        postmortemUrl: null,
      });
    }
  }
  await store.setMajorOutageEvents(events);
}

// Maintenance notices at schedule (on create), 24h before, start, complete.
export async function maintenanceNotifications(env, store, now = new Date(), fetchFn = fetch) {
  if (isPreview(env)) return;
  for (const m of await store.listMaintenance()) {
    if (m.cancelledAt) continue;
    m.notified = m.notified || {};
    const phases = [
      ['before24h', new Date(m.startsAt) - now <= 24 * 3600 * 1000 && now < new Date(m.startsAt)],
      ['started', now >= new Date(m.startsAt) && now < new Date(m.endsAt)],
      ['completed', now >= new Date(m.endsAt)],
    ];
    for (const [phase, due] of phases) {
      if (due && !m.notified[phase]) {
        await notifySubscribers(env, store, {
          subject: `OxSteed maintenance ${phase}: ${m.title}`, text: m.description || '',
          componentIds: m.componentIds, ref: m.id, eventKey: phase, isMaintenance: true,
        }, fetchFn);
        m.notified[phase] = now.toISOString();
        await store.saveMaintenance(m);
      }
    }
  }
}
