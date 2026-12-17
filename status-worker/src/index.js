import { applyStale, badgeSvg, deriveHeadline, publicComponent, rssFeed } from './status.js';
import { blindIndex, encryptPII, hashToken, hmacHex, randomToken, timingSafeEqual } from './crypto.js';
import { makeStore } from './store.js';
import { componentExtras, runProbes } from './probes.js';
import { notifySubscribers, sendEmail } from './notify.js';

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
  const pub = [];
  for (const c of shown) pub.push(publicComponent(c, await componentExtras(store, c.id)));
  const incidents = await store.listIncidents();
  const maintenance = await store.listMaintenance();
  const headline = deriveHeadline(pub, { stale });
  return {
    headline, stale, updatedAt, generatedAt: now.toISOString(),
    scope: headline.scope, components: pub,
    incidents: incidents.filter((i) => i.status !== 'resolved'),
    recentIncidents: incidents.slice(0, 20),
    maintenance: maintenance.filter((m) => new Date(m.endsAt) > now),
    uptimeFormula: 'Uptime is successful checks divided by total checks per day. Maintenance announced at least 72 hours ahead is excluded and marked.',
  };
}

// Admin identity comes from Cloudflare Access, independent of app auth.
// Roles are env allowlists; threshold changes need owner or commander.
export function adminRole(env, request) {
  const email = request.headers.get('cf-access-authenticated-user-email')?.toLowerCase();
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

export async function handleRequest(request, env, store = makeStore(env), fetchFn = fetch) {
  const url = new URL(request.url);
  const path = url.pathname;
  const siteUrl = env?.STATUS_SITE_URL || 'https://status.oxsteed.com';
  if (request.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,POST,PATCH', ...SECURITY_HEADERS } });

  if (path === '/api/v2/status.json' || path === '/api/v2/components.json' || path === '/api/v2/incidents.json') {
    let snap;
    try { snap = await buildSnapshot(env, store); await store.publishSnapshot(snap); }
    catch { snap = await store.getSnapshot(); if (!snap) throw new Error('status store unavailable'); }
    if (path.endsWith('status.json')) return json({ headline: snap.headline, stale: snap.stale, updatedAt: snap.updatedAt, scope: snap.scope });
    if (path.endsWith('components.json')) return json({ components: snap.components, stale: snap.stale, updatedAt: snap.updatedAt });
    return json({ incidents: snap.recentIncidents, maintenance: snap.maintenance });
  }
  if (path === '/api/v2/snapshot.json') return json(await buildSnapshot(env, store));
  if (path === '/badge.svg') {
    const snap = await buildSnapshot(env, store);
    return new Response(badgeSvg(snap.stale ? 'unknown' : snap.headline.state), {
      headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=30', ...SECURITY_HEADERS },
    });
  }
  if (path === '/feed.rss') {
    const snap = await buildSnapshot(env, store);
    return new Response(rssFeed({ incidents: snap.recentIncidents, maintenance: snap.maintenance, siteUrl }), {
      headers: { 'content-type': 'application/rss+xml', 'cache-control': 'public, max-age=60', ...SECURITY_HEADERS },
    });
  }

  if (path === '/api/subscribe' && request.method === 'POST') {
    const ip = request.headers.get('cf-connecting-ip') || 'local';
    if (rateLimited(`sub:${ip}`)) return err(429, 'Too many requests');
    const body = await request.json().catch(() => null);
    const email = String(body?.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return err(400, 'Valid email required');
    if (!env?.STATUS_PII_KEY) return err(503, 'Subscriptions are not configured yet');
    const blind = await blindIndex(env.STATUS_PII_KEY, email);
    let sub = await store.findSubscriberByBlind(blind);
    const confirmToken = randomToken();
    if (!sub) {
      sub = {
        id: randomToken(12), blindIndex: blind,
        emailCipher: await encryptPII(env.STATUS_PII_KEY, email, 'subscriber-email'),
        componentIds: Array.isArray(body.componentIds) ? body.componentIds.slice(0, 12) : [],
        maintenance: body.maintenance !== false, confirmed: false, unsubscribedAt: null,
        unsubscribeToken: randomToken(), createdAt: new Date().toISOString(),
      };
    }
    sub.confirmTokenHash = await hashToken(confirmToken);
    sub.confirmExpiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    sub.unsubscribedAt = null;
    await store.saveSubscriber(sub);
    await sendEmail(env, {
      to: email, subject: 'Confirm OxSteed status updates',
      text: `Confirm status updates: ${siteUrl}/confirm?token=${confirmToken}\nIf you did not request this, ignore this email.`,
    }, fetchFn);
    return json({ ok: true, message: 'Check your email to confirm.' }, 202);
  }
  if (path === '/confirm') {
    const token = url.searchParams.get('token') || '';
    const hash = await hashToken(token);
    const sub = (await store.listSubscribers()).find((s) => s.confirmTokenHash === hash);
    if (!sub || new Date(sub.confirmExpiresAt) < new Date()) return err(400, 'Confirmation link expired or invalid');
    sub.confirmed = true; sub.confirmTokenHash = null;
    await store.saveSubscriber(sub);
    return json({ ok: true, message: 'Subscribed to OxSteed status updates.' });
  }
  if (path === '/unsubscribe') {
    const token = url.searchParams.get('token') || '';
    const sub = (await store.listSubscribers()).find((s) => s.unsubscribeToken === token);
    if (!sub) return err(400, 'Unsubscribe link invalid');
    // Delete PII, keep only hashed suppression record.
    sub.emailCipher = null; sub.confirmed = false; sub.unsubscribedAt = new Date().toISOString();
    await store.saveSubscriber(sub);
    return json({ ok: true, message: 'Unsubscribed. Your email address was deleted.' });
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
    const hook = {
      id: randomToken(12), url: hookUrl.toString(), secret: randomToken(),
      emailCipher: await encryptPII(env.STATUS_PII_KEY, email, 'webhook-email'),
      confirmed: false, confirmTokenHash: await hashToken(confirmToken), createdAt: new Date().toISOString(),
    };
    await store.saveWebhook(hook);
    await sendEmail(env, { to: email, subject: 'Confirm OxSteed status webhook', text: `Confirm webhook: ${siteUrl}/confirm-webhook?token=${confirmToken}` }, fetchFn);
    return json({ ok: true, message: 'Check your email to confirm the webhook. Signing secret is shown after confirmation.' }, 202);
  }
  if (path === '/confirm-webhook') {
    const hash = await hashToken(url.searchParams.get('token') || '');
    const hook = (await store.listWebhooks()).find((w) => w.confirmTokenHash === hash);
    if (!hook) return err(400, 'Confirmation link invalid');
    hook.confirmed = true; hook.confirmTokenHash = null;
    await store.saveWebhook(hook);
    return json({ ok: true, webhookId: hook.id, signingSecret: hook.secret });
  }

  const heartbeatMatch = path.match(/^\/api\/heartbeat\/([\w-]+)$/);
  if (heartbeatMatch && request.method === 'POST') {
    if (!env?.STATUS_HEARTBEAT_SECRET) return err(503, 'Heartbeats are not configured');
    const given = request.headers.get('x-oxsteed-heartbeat') || '';
    const expected = await hmacHex(env.STATUS_HEARTBEAT_SECRET, heartbeatMatch[1]);
    if (!timingSafeEqual(given, expected)) return err(401, 'Invalid heartbeat signature');
    await store.setHeartbeat(heartbeatMatch[1], new Date().toISOString());
    return json({ ok: true });
  }

  if (path.startsWith('/api/admin/')) {
    const admin = adminRole(env, request);
    if (!admin) return err(403, 'Cloudflare Access admin identity required');
    if (request.method !== 'GET' && admin.role === 'viewer') return err(403, 'Viewer role cannot publish');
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
      await notifySubscribers(env, store, { subject: `OxSteed status: ${incident.title}`, text: incident.updates[0].body, componentIds: incident.componentIds, ref: incident.id }, fetchFn);
      return json({ incident }, 201);
    }
    const updateMatch = path.match(/^\/api\/admin\/incidents\/([\w-]+)\/updates$/);
    if (updateMatch && request.method === 'POST') {
      const incident = (await store.listIncidents()).find((i) => i.id === updateMatch[1]);
      if (!incident) return err(404, 'Incident not found');
      const status = body.status || incident.status;
      incident.status = status;
      if (status === 'resolved') incident.resolvedAt = new Date().toISOString();
      if (body.postmortemUrl) incident.postmortemUrl = String(body.postmortemUrl).slice(0, 500);
      incident.updates.unshift({ at: new Date().toISOString(), status, body: String(body.body || '').slice(0, 2000), author: admin.email });
      await store.saveIncident(incident);
      await store.audit({ actor: admin.email, action: 'incident.update', detail: { id: incident.id, status } });
      await notifySubscribers(env, store, { subject: `OxSteed status update: ${incident.title}`, text: body.body || status, componentIds: incident.componentIds, ref: incident.id }, fetchFn);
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
      await notifySubscribers(env, store, { subject: `OxSteed maintenance scheduled: ${m.title}`, text: m.description, componentIds: m.componentIds, ref: m.id }, fetchFn);
      return json({ maintenance: m }, 201);
    }
    const thresholdMatch = path.match(/^\/api\/admin\/thresholds\/([\w-]+)$/);
    if (thresholdMatch && request.method === 'PATCH') {
      if (!['owner', 'commander'].includes(admin.role)) return err(403, 'Threshold changes need owner or commander');
      await store.setThreshold(thresholdMatch[1], { degradedP95Ms: Number(body.degradedP95Ms) || null });
      await store.audit({ actor: admin.email, action: 'threshold.update', detail: { id: thresholdMatch[1], degradedP95Ms: body.degradedP95Ms } });
      return json({ ok: true });
    }
    if (path === '/api/admin/me') return json({ admin });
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

export default {
  fetch: (request, env) => handleRequest(request, env),
  async scheduled(_event, env, ctx) {
    const store = makeStore(env);
    ctx.waitUntil((async () => {
      const components = await runProbes(env, store);
      await maintenanceNotifications(env, store);
      const major = components.filter((c) => c.state === 'major_outage');
      if (major.length) {
        const open = (await store.listIncidents()).filter((i) => i.status !== 'resolved');
        if (!open.some((i) => i.autoDraft)) {
          await store.saveIncident({
            id: randomToken(9), title: `Major outage: ${major.map((c) => c.name).join(', ')}`,
            status: 'investigating', severity: 'major', autoDraft: true,
            componentIds: major.map((c) => c.id), startedAt: new Date().toISOString(), resolvedAt: null,
            updates: [{ at: new Date().toISOString(), status: 'investigating', body: 'Automated detection. A human update follows.', author: 'status-probes' }],
            postmortemUrl: null,
          });
        }
      }
      await store.publishSnapshot(await buildSnapshot(env, store));
    })());
  },
};

// Maintenance notices at schedule (on create), 24h before, start, complete.
export async function maintenanceNotifications(env, store, now = new Date(), fetchFn = fetch) {
  for (const m of await store.listMaintenance()) {
    m.notified = m.notified || {};
    const phases = [
      ['before24h', new Date(m.startsAt) - now <= 24 * 3600 * 1000 && now < new Date(m.startsAt)],
      ['started', now >= new Date(m.startsAt) && now < new Date(m.endsAt)],
      ['completed', now >= new Date(m.endsAt)],
    ];
    for (const [phase, due] of phases) {
      if (due && !m.notified[phase]) {
        m.notified[phase] = now.toISOString();
        await store.saveMaintenance(m);
        await notifySubscribers(env, store, {
          subject: `OxSteed maintenance ${phase}: ${m.title}`, text: m.description || '',
          componentIds: m.componentIds, ref: m.id,
        }, fetchFn);
      }
    }
  }
}
