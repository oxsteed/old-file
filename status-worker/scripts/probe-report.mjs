#!/usr/bin/env node
// External probe vantage node (D-2802). Run this where the vantage
// really is (for example a small host in Haiti) on a one-minute cron.
// It measures the public endpoints itself and reports signed results;
// it never asserts a state it did not measure.
//
// Usage:
//   STATUS_PROBE_SECRET=... VANTAGE_ID=haiti-pap \
//   STATUS_URL=https://status.oxsteed.com \
//   node status-worker/scripts/probe-report.mjs
//
// The vantage must first be registered in STATUS_PROBE_VANTAGES in
// wrangler.toml (reviewed config), or the Worker refuses its reports.
import { createHmac } from 'node:crypto';

const TARGETS = {
  web: 'https://oxsteed.com/',
  api: 'https://oxsteed.com/api/health',
  payments: 'https://oxsteed.com/api/health/probes/payments',
  credit: 'https://oxsteed.com/api/health/probes/credit',
  verify: 'https://oxsteed.com/api/health/probes/verify',
  database: 'https://oxsteed.com/api/health/probes/database',
  'search-maps': 'https://oxsteed.com/api/health/probes/search-maps',
  support: 'https://oxsteed.com/support',
};

const secret = process.env.STATUS_PROBE_SECRET;
const vantageId = process.env.VANTAGE_ID;
const base = (process.env.STATUS_URL || 'https://status.oxsteed.com').replace(/\/+$/, '');
if (!secret || !vantageId) {
  console.error('STATUS_PROBE_SECRET and VANTAGE_ID are required');
  process.exit(1);
}

async function measure(url) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json,text/html', 'user-agent': 'OxSteed-Status-Probe/1.0' },
      signal: AbortSignal.timeout(8000),
    });
    const text = (await res.text()).slice(0, 65536);
    let payload = null;
    try { payload = JSON.parse(text)?.status || null; } catch { /* html */ }
    const ps = String(payload || '').toLowerCase();
    if (ps === 'unknown') return { rawState: 'unknown', latencyMs: Date.now() - started };
    if (ps === 'degraded') return { rawState: 'degraded', latencyMs: Date.now() - started };
    if (!res.ok) return { rawState: res.status >= 500 ? 'major_outage' : 'degraded', latencyMs: Date.now() - started };
    return { rawState: 'operational', latencyMs: Date.now() - started };
  } catch {
    return { rawState: 'major_outage', latencyMs: Date.now() - started };
  }
}

for (const [componentId, url] of Object.entries(TARGETS)) {
  const { rawState, latencyMs } = await measure(url);
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', secret)
    .update(`${vantageId}.${componentId}.${rawState}.${ts}`).digest('hex');
  const res = await fetch(`${base}/api/probe-report`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-oxsteed-timestamp': String(ts),
      'x-oxsteed-probe': sig,
    },
    body: JSON.stringify({ vantageId, componentId, rawState, latencyMs }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  console.log(componentId, rawState, `${latencyMs}ms`, res ? res.status : 'unreachable');
}
