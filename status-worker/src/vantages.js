// Probe vantages and the seven-day soak (D-2802..D-2805).
//
// A vantage exists only when it is in the reviewed registry
// (STATUS_PROBE_VANTAGES) AND has actually reported recently. Region
// labels are never inferred from user geography: a Haiti card ships only
// when a real probe node there is registered and reporting. Unknown and
// stale vantages are shown as unknown, never green.

export const EDGE_VANTAGE = { id: 'cloudflare-edge', label: 'Cloudflare edge', region: 'edge' };
export const VANTAGE_FRESH_MS = 3 * 60 * 1000; // same stale rule as the page
export const SOAK_DAYS = 7;
export const EXPECTED_CHECKS_PER_DAY = 1440; // one cron probe per minute

// Registry format: JSON array of {id,label,region} in the
// STATUS_PROBE_VANTAGES var. The edge vantage is always present because
// the cron probes demonstrably run there; external nodes must be added
// deliberately (config gate pins the committed value). Malformed config
// fails closed to edge-only instead of inventing vantages.
export function parseVantageRegistry(env) {
  const out = [EDGE_VANTAGE];
  const raw = env?.STATUS_PROBE_VANTAGES;
  if (!raw) return out;
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return out; }
  if (!Array.isArray(parsed)) return out;
  for (const v of parsed) {
    const id = String(v?.id || '').trim();
    if (!/^[a-z0-9][a-z0-9-]{1,40}$/.test(id) || out.some((x) => x.id === id)) continue;
    out.push({
      id,
      label: String(v.label || id).slice(0, 80),
      region: String(v.region || '').slice(0, 40),
    });
    if (out.length >= 12) break; // bounded registry, bounded KV report map
  }
  return out;
}

// Aggregate raw states from every fresh vantage for one component.
// Majority failing is a major outage; a failing minority is a partial
// outage (some vantages reach us, some do not); degraded anywhere is
// degraded; unknown votes never green and never redden on their own.
export function aggregateRawStates(rawStates) {
  const known = (rawStates || []).filter((s) => s && s !== 'unknown');
  if (!known.length) return 'unknown';
  const major = known.filter((s) => s === 'major_outage').length;
  if (major > known.length / 2) return 'major_outage';
  if (major > 0) return 'partial_outage';
  if (known.some((s) => s === 'partial_outage')) return 'partial_outage';
  if (known.some((s) => s === 'degraded')) return 'degraded';
  return 'operational';
}

// Public vantage view: registry joined with the latest report per
// (vantage, component). A registered vantage with no fresh report is
// unknown/stale, not omitted and not green.
export function publicVantages(registry, reports, now = Date.now()) {
  return registry.map((v) => {
    const mine = (reports || []).filter((r) => r.vantageId === v.id);
    const fresh = mine.filter((r) => now - new Date(r.at).getTime() <= VANTAGE_FRESH_MS);
    const lastAt = mine.map((r) => r.at).sort().at(-1) || null;
    return {
      id: v.id, label: v.label, region: v.region || null,
      state: fresh.length ? aggregateRawStates(fresh.map((r) => r.rawState)) : 'unknown',
      stale: !fresh.length,
      componentsReporting: fresh.length,
      lastReportAt: lastAt,
    };
  });
}

// Seven-day probe soak evaluator (spec section 12 step 2): cutover is
// ready only when every component has real checks on at least SOAK_DAYS
// distinct days with no missing day in the soak window. Anything less
// lists its blockers plainly; soak never backfills or rounds up.
export function evaluateSoak(components, rollupsByComponent, now = new Date()) {
  const today = now.toISOString().slice(0, 10);
  const perComponent = components.map((c) => {
    const rollups = (rollupsByComponent[c.id] || []).filter((r) => r.checks > 0);
    const days = [...new Set(rollups.map((r) => r.day))].sort();
    const checks = rollups.reduce((s, r) => s + r.checks, 0);
    const window = [];
    for (let i = SOAK_DAYS - 1; i >= 0; i -= 1) {
      window.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i))
        .toISOString().slice(0, 10));
    }
    const missingDays = window.filter((d) => !days.includes(d));
    // Coverage of the last SOAK_DAYS window against one check per minute.
    // Today is partial, so coverage is informational, never the gate.
    const windowChecks = rollups.filter((r) => window.includes(r.day))
      .reduce((s, r) => s + r.checks, 0);
    const coveragePct = Math.min(100, Math.round(
      (windowChecks / (SOAK_DAYS * EXPECTED_CHECKS_PER_DAY)) * 1000) / 10);
    const blockers = [];
    if (days.length < SOAK_DAYS) {
      blockers.push(`${c.id}: ${days.length} of ${SOAK_DAYS} soak days recorded`);
    }
    if (missingDays.length && days.length >= SOAK_DAYS) {
      blockers.push(`${c.id}: no checks on ${missingDays.join(', ')}`);
    }
    return {
      id: c.id, daysRecorded: days.length, historySince: days[0] || null,
      checks, windowChecks, coveragePct, missingDays,
      ready: blockers.length === 0,
    };
  });
  const blockers = perComponent.flatMap((c) => {
    const out = [];
    if (c.daysRecorded < SOAK_DAYS) out.push(`${c.id}: ${c.daysRecorded} of ${SOAK_DAYS} soak days recorded`);
    else if (c.missingDays.length) out.push(`${c.id}: no checks on ${c.missingDays.join(', ')}`);
    return out;
  });
  return {
    soakDays: SOAK_DAYS, evaluatedAt: now.toISOString(), today,
    ready: blockers.length === 0, blockers, components: perComponent,
  };
}
