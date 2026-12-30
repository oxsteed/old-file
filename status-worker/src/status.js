import { COMPONENTS, STALE_AFTER_MS } from './components.js';

export function percentile(values, p) {
  if (!values?.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

export function latencyStats(samples) {
  const vals = (samples || []).filter((v) => Number.isFinite(v));
  if (!vals.length) return { p50: null, p95: null, p99: null, samples: 0 };
  return { p50: percentile(vals, 50), p95: percentile(vals, 95), p99: percentile(vals, 99), samples: vals.length };
}

// Flap damping: state changes only after CONFIRM_CHECKS consecutive
// agreeing raw results, in both directions. One blip never reddens the
// page; one pass never greens a real outage.
export function nextComponentState(prev, raw, confirm = 3) {
  const state = prev?.state || 'unknown';
  if (raw === state) return { state, streak: 0, pending: null };
  const streak = prev?.pending === raw ? (prev.streak || 0) + 1 : 1;
  if (streak >= confirm) return { state: raw, streak: 0, pending: null };
  // Unknown on first sight: never pre-print green or red from one sample.
  return { state, streak, pending: raw };
}

export function isStale(updatedAt, now = Date.now()) {
  if (!updatedAt || !Number.isFinite(new Date(updatedAt).getTime())) return true;
  return now - new Date(updatedAt).getTime() > STALE_AFTER_MS;
}

// Honest headline: scope is named, "all" is never claimed beyond probed
// components, stale means Unknown, money unknowns advise caution.
export function deriveHeadline(components, { stale = false } = {}) {
  const checked = components.filter((c) => c.state !== 'unknown').length;
  const scope = `${checked} of ${components.length} components reporting; measured probe vantages and app heartbeats only`;
  if (stale) return { state: 'unknown', title: 'Status unknown: checks are stale', scope };
  const major = components.filter((c) => c.state === 'major_outage');
  if (major.length) return { state: 'major_outage', title: `Major outage: ${major.map((c) => c.name).join(', ')}`, scope };
  const partial = components.filter((c) => c.state === 'partial_outage');
  if (partial.length) return { state: 'partial_outage', title: `Partial outage: ${partial.map((c) => c.name).join(', ')}`, scope };
  const degraded = components.filter((c) => c.state === 'degraded');
  const unknown = components.filter((c) => c.state === 'unknown');
  if (degraded.length && unknown.some((c) => c.money)) {
    return { state: 'degraded', title: `Degraded performance: ${degraded.map((c) => c.name).join(', ')}; payments or Credit unknown, use caution`, scope };
  }
  if (degraded.length) return { state: 'degraded', title: `Degraded performance: ${degraded.map((c) => c.name).join(', ')}`, scope };
  const maintenance = components.filter((c) => c.state === 'maintenance');
  if (maintenance.length && !unknown.length) {
    return { state: 'maintenance', title: `Under maintenance: ${maintenance.map((c) => c.name).join(', ')}`, scope };
  }
  if (unknown.length) {
    const moneyUnknown = unknown.some((c) => c.money);
    return {
      state: 'unknown',
      title: moneyUnknown
        ? 'Some core systems unknown: use caution with payments and Credit'
        : `Some core systems unknown: ${unknown.map((c) => c.name).join(', ')}`,
      scope,
    };
  }
  if (!components.length) return { state: 'unknown', title: 'Status unknown', scope };
  return { state: 'operational', title: 'Core systems operational', scope };
}

export function applyStale(components, updatedAt, now = Date.now(), refreshFailed = false) {
  const stale = refreshFailed || isStale(updatedAt, now);
  return {
    stale,
    components: stale ? components.map((c) => ({ ...c, state: 'unknown', stale: true, lastKnownState: c.lastKnownState || c.state, lastKnownAt: c.lastCheckedAt || c.lastKnownAt || updatedAt, vantageStates: c.vantageStates ? Object.fromEntries(Object.keys(c.vantageStates).map(id => [id, 'unknown'])) : null })) : components,
  };
}

// 90-day bars from real daily rollups. No data is gray, never backfilled.
export function uptimeBars(rollups, days = 90, now = new Date(), maintenanceDays = new Set()) {
  const byDay = new Map((rollups || []).map((r) => [r.day, r]));
  const bars = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    const day = d.toISOString().slice(0, 10);
    const r = byDay.get(day);
    if (maintenanceDays.has(day) && (!r || !r.checks)) bars.push({ day, state: 'maintenance', uptime: null, checks: 0, failures: 0 });
    else if (!r || !r.checks) bars.push({ day, state: 'no_data', uptime: null });
    else {
      const uptime = r.checks ? ((r.checks - r.failures) / r.checks) * 100 : null;
      bars.push({ day, state: r.failures === 0 ? 'operational' : uptime >= 99 ? 'degraded' : 'outage', uptime: round2(uptime), checks: r.checks, failures: r.failures, ...(r.maintenance ? { maintenance: true, maintenanceUnadjusted: Boolean(r.maintenanceUnadjusted) } : {}) });
    }
  }
  const known = bars.filter((b) => b.uptime !== null);
  const totalChecks = known.reduce((s, b) => s + (b.checks || 0), 0);
  const totalFailures = known.reduce((s, b) => s + (b.failures || 0), 0);
  return {
    bars,
    uptime90d: totalChecks ? round2(((totalChecks - totalFailures) / totalChecks) * 100) : null,
    historySince: known.length ? known[0].day : null,
  };
}

function round2(v) { return Math.round(v * 100) / 100; }

export function escapeXml(s) {
  return String(s ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
}

const BADGE_COLORS = { operational: '#15803d', degraded: '#b45309', partial_outage: '#c2410c', major_outage: '#b91c1c', maintenance: '#1d4ed8', unknown: '#475569' };
const BADGE_LABELS = { operational: 'operational', degraded: 'degraded', partial_outage: 'partial outage', major_outage: 'major outage', maintenance: 'maintenance', unknown: 'unknown' };

export function badgeSvg(state) {
  const label = BADGE_LABELS[state] || 'unknown';
  const color = BADGE_COLORS[state] || BADGE_COLORS.unknown;
  const width = 78 + label.length * 7;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="20" role="img" aria-label="OxSteed status: ${label}"><rect width="${width}" height="20" rx="4" fill="#0f172a"/><rect x="72" width="${width - 72}" height="20" rx="4" fill="${color}"/><text x="36" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">OxSteed</text><text x="${72 + (width - 72) / 2}" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">${label}</text></svg>`;
}

export function rssFeed({ incidents = [], maintenance = [], siteUrl = 'https://status.oxsteed.com' }) {
  const items = [
    ...incidents.map((i) => ({ title: i.title, date: i.startedAt, link: `${siteUrl}/#incident-${i.id}`, desc: i.updates?.[0]?.body || i.status })),
    ...maintenance.map((m) => ({ title: `Maintenance: ${m.title}`, date: m.startsAt, link: `${siteUrl}/#maintenance-${m.id}`, desc: m.description || '' })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date));
  return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>OxSteed Status</title><link>${siteUrl}</link><description>OxSteed incident and maintenance updates</description>${items.map((i) => `<item><title>${escapeXml(i.title)}</title><link>${escapeXml(i.link)}</link><pubDate>${new Date(i.date).toUTCString()}</pubDate><description>${escapeXml(i.desc)}</description></item>`).join('')}</channel></rss>`;
}

export function publicComponent(c, extra = {}) {
  // No internals: no probe URLs, hostnames, versions, or error strings.
  return {
    id: c.id, name: c.name, description: c.description, state: c.state || 'unknown',
    ...(c.stale ? { stale: true, lastKnownState: c.lastKnownState, lastKnownAt: c.lastKnownAt } : {}),
    probeType: c.probe, dependencies: c.dependencies || [], money: Boolean(c.money),
    // Plain-language probe location (spec 3.3): heartbeat components are
    // proven by the app heartbeat, everything else by named vantages.
    probeLocation: c.probe === 'heartbeat'
      ? 'app heartbeat'
      : Object.keys(c.vantageStates || { 'cloudflare-edge': 1 }).join(', '),
    vantageStates: c.vantageStates || null,
    latency: extra.latency || { p50: null, p95: null, p99: null, samples: 0 },
    uptime90d: extra.uptime90d ?? null, historySince: extra.historySince ?? null,
    bars: extra.bars || [], since: extra.since ?? null,
  };
}

export function seedComponents() {
  return COMPONENTS.map((c) => ({ ...c, state: 'unknown', streak: 0, pending: null }));
}
