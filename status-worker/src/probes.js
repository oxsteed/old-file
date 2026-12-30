import { latencyStats, nextComponentState } from './status.js';
import { isPreview } from './environment.js';
import { aggregateRawStates, parseVantageRegistry, VANTAGE_FRESH_MS } from './vantages.js';

// Probes run from Cloudflare edge, outside the origin. A component with no
// configured probe stays Unknown, never green. Only safe read-only GETs.
export async function probeHttp(url, { fetchFn = fetch, timeoutMs = 8000, expect = null } = {}) {
  const started = Date.now();
  try {
    const res = await fetchFn(url, {
      method: 'GET', redirect: 'follow',
      headers: { accept: 'application/json,text/html', 'user-agent': 'OxSteed-Status-Probe/1.0' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latencyMs = Date.now() - started;
    const text = (await res.text()).slice(0, 65536);
    let payloadStatus = null;
    try { payloadStatus = JSON.parse(text)?.status || null; } catch { /* html body */ }
    const ps = String(payloadStatus || '').toLowerCase();
    // Payload truth first: an app probe reporting unknown or degraded is
    // exactly that, whatever the HTTP code. Unknown is never green and
    // never inflated into a major outage.
    if (ps === 'unknown') return { ok: false, rawState: 'unknown', latencyMs };
    if (ps === 'degraded') return { ok: false, rawState: 'degraded', latencyMs };
    if (ps === 'critical') return { ok: false, rawState: 'major_outage', latencyMs };
    if (!res.ok) return { ok: false, rawState: res.status >= 500 ? 'major_outage' : 'degraded', latencyMs };
    if (ps && !['ok', 'healthy', 'operational', 'up'].includes(ps)) return { ok: false, rawState: 'major_outage', latencyMs };
    if (expect && !text.includes(expect)) return { ok: false, rawState: 'degraded', latencyMs };
    return { ok: true, rawState: 'operational', latencyMs };
  } catch {
    return { ok: false, rawState: 'major_outage', latencyMs: Date.now() - started };
  }
}

export async function probeComponent(component, env, store, now = new Date(), fetchFn = fetch) {
  const thresholds = await store.getThresholds();
  const degradedP95Ms = thresholds[component.id]?.degradedP95Ms ?? component.degradedP95Ms;
  let result;
  if (component.probe === 'heartbeat') {
    const last = await store.getHeartbeat(component.id);
    if (!last) result = { ok: false, rawState: 'unknown', latencyMs: null };
    else {
      const ageSec = (now - new Date(last)) / 1000;
      if (ageSec > 900) result = { ok: false, rawState: 'major_outage', latencyMs: null };
      else if (ageSec > component.heartbeatIntervalSec * 2) result = { ok: false, rawState: 'degraded', latencyMs: null };
      else result = { ok: true, rawState: 'operational', latencyMs: null };
    }
  } else {
    const url = env?.[component.envUrl] || component.defaultUrl;
    if (!url) result = { ok: false, rawState: 'unknown', latencyMs: null };
    else result = await probeHttp(url, { fetchFn, expect: env?.[`${component.envUrl}_EXPECT`] || component.expect || null });
  }
  if (result.ok && degradedP95Ms) {
    const recent = (await store.recentSamples(component.id, 30)).map((x) => x.latencyMs).filter(Number.isFinite);
    const { percentile } = await import('./status.js');
    const p95 = percentile([...recent, result.latencyMs], 95);
    if (recent.length >= 5 && p95 > degradedP95Ms) result = { ...result, ok: false, rawState: 'degraded' };
  }
  // Multi-vantage truth (D-2803): the edge result is one vote. Fresh
  // signed reports from registered external vantages vote too; a failing
  // minority is a partial outage, a failing majority a major one.
  // Heartbeat components have no vantages: the app heartbeat is the proof.
  let vantageStates = null;
  if (component.probe !== 'heartbeat') {
    const registry = parseVantageRegistry(env);
    const reports = (await store.getVantageReports()).filter((r) =>
      r.componentId === component.id && r.vantageId !== 'cloudflare-edge'
      && registry.some((v) => v.id === r.vantageId)
      && now.getTime() - new Date(r.at).getTime() <= VANTAGE_FRESH_MS);
    if (reports.length) {
      vantageStates = { 'cloudflare-edge': result.rawState };
      for (const r of reports) vantageStates[r.vantageId] = r.rawState;
      const aggregated = aggregateRawStates(Object.values(vantageStates));
      result = { ...result, rawState: aggregated, ok: aggregated === 'operational' };
    }
    await store.saveVantageReport({
      vantageId: 'cloudflare-edge', componentId: component.id,
      rawState: vantageStates ? vantageStates['cloudflare-edge'] : result.rawState,
      latencyMs: result.latencyMs, at: now.toISOString(),
    });
  }
  const checkedAt = now.toISOString();
  await store.addSample({ componentId: component.id, ...result, checkedAt });
  const transition = nextComponentState(component, result.rawState);
  return { ...component, ...transition, lastCheckedAt: checkedAt, lastRawState: result.rawState, vantageStates,
    majorOutageStartedAt: transition.state === 'major_outage'
      ? component.majorOutageStartedAt || checkedAt : null };
}

export async function runProbes(env, store, { now = new Date(), fetchFn = fetch } = {}) {
  const components = await store.getComponents();
  if (isPreview(env)) return components;
  const updated = await Promise.all(components.map((c) => probeComponent(c, env, store, now, fetchFn)));
  await store.saveComponents(updated);
  return updated;
}

export async function componentExtras(store, componentId, now = new Date()) {
  const samples = await store.recentSamples(componentId);
  const { uptimeBars } = await import('./status.js');
  const maintenanceDays = new Set();
  const intervals = (await store.listMaintenance()).filter(m => (m.componentIds || []).includes(componentId)
    && new Date(m.startsAt) - new Date(m.announcedAt || m.startsAt) >= 72 * 3600 * 1000
    && new Date(m.endsAt) > new Date(m.startsAt));
  const rollups = await store.getRollups(componentId);
  const adjusted = [];
  for (const r of rollups) {
    const start = new Date(`${r.day}T00:00:00Z`);
    if (now - start > 90 * 86400e3) continue;
    const end = new Date(start.getTime() + 86400e3);
    const windows = intervals.filter(m => new Date(m.startsAt) < end && new Date(m.endsAt) > start)
      .map(m => [new Date(Math.max(start, new Date(m.startsAt))).toISOString(),
        new Date(Math.min(end, new Date(m.endsAt))).toISOString()]);
    if (!windows.length) { adjusted.push(r); continue; }
    // Merge overlaps before counting so each sample is excluded at most once.
    windows.sort((a, b) => a[0].localeCompare(b[0]));
    const merged = [];
    for (const window of windows) {
      const last = merged.at(-1);
      if (last && window[0] <= last[1]) last[1] = window[1] > last[1] ? window[1] : last[1];
      else merged.push(window);
    }
    const totals = await store.summarizeMaintenanceSamples(componentId, start.toISOString(), end.toISOString(), merged);
    if (totals.checks !== r.checks || totals.failures !== r.failures) {
      // Raw samples expire sooner than rollups. Never erase entire historic
      // days when the maintenance-specific outcome is no longer knowable.
      adjusted.push({ ...r, maintenance: true, maintenanceUnadjusted: true });
      continue;
    }
    maintenanceDays.add(r.day);
    adjusted.push({ ...r, maintenance: true,
      checks: r.checks - totals.excludedChecks, failures: r.failures - totals.excludedFailures });
  }
  const bars = uptimeBars(adjusted, 90, now, maintenanceDays);
  return {
    latency: latencyStats(samples.map((s) => s.latencyMs)),
    uptime90d: bars.uptime90d, historySince: bars.historySince, bars: bars.bars,
  };
}
