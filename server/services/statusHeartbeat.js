'use strict';

// Heartbeat sender integration for the independent status Worker. Runs on
// the worker-owner replica only (auxiliaryWorkers), so one sender proves
// background work is alive. Default ON, but honest: without
// STATUS_HEARTBEAT_SECRET and STATUS_URL it sends nothing and the Worker
// keeps those components Unknown, never green. A component only beats
// when its subsystem is configured, so an unconfigured channel cannot
// fake operational. The standalone status-worker/scripts/heartbeat.mjs
// stays as the manual fallback; this deletes the host-cron requirement.

const crypto = require('crypto');
const logger = require('../utils/logger');

const HEARTBEAT_COMPONENTS = Object.freeze(['email-sms', 'uploads', 'jobs', 'logistics']);

function configured(env, name) {
  return typeof env?.[name] === 'string' && env[name].trim().length > 0;
}

function readyComponents(env = process.env) {
  const ready = ['jobs', 'logistics'];
  if (configured(env, 'RESEND_API_KEY') || configured(env, 'TWILIO_ACCOUNT_SID')) {
    ready.unshift('email-sms');
  }
  // Media launch defaults ON (launchGate); only an explicit off stops it.
  if (String(env?.OXSTEED_MEDIA_LAUNCHED || '').toLowerCase() !== 'false') {
    ready.splice(ready.indexOf('jobs'), 0, 'uploads');
  }
  return HEARTBEAT_COMPONENTS.filter((id) => ready.includes(id));
}

function heartbeatConfig(env = process.env) {
  const secret = configured(env, 'STATUS_HEARTBEAT_SECRET')
    ? env.STATUS_HEARTBEAT_SECRET : null;
  const rawBase = configured(env, 'STATUS_URL') ? env.STATUS_URL.trim() : '';
  let base = null;
  if (rawBase) {
    try {
      const url = new URL(rawBase);
      if (url.protocol === 'https:' && !url.username && !url.password) {
        base = url.toString().replace(/\/+$/, '');
      }
    } catch { base = null; }
  }
  return secret && base ? { secret, base } : null;
}

async function sendHeartbeats({
  env = process.env, fetchFn = fetch, now = () => Math.floor(Date.now() / 1000),
} = {}) {
  const config = heartbeatConfig(env);
  if (!config) return { sent: [], skipped: true };
  const sent = [];
  for (const id of readyComponents(env)) {
    const ts = now();
    const sig = crypto.createHmac('sha256', config.secret).update(`${id}.${ts}`).digest('hex');
    try {
      const res = await fetchFn(`${config.base}/api/heartbeat/${id}`, {
        method: 'POST',
        headers: { 'x-oxsteed-heartbeat': sig, 'x-oxsteed-timestamp': String(ts) },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) sent.push(id);
      else logger.warn('Status heartbeat rejected', { component: id, status: res.status });
    } catch (err) {
      // Status being unreachable must never disturb app work.
      logger.warn('Status heartbeat failed', { component: id, message: err.message });
    }
  }
  return { sent, skipped: false };
}

let timer = null;
let inFlight = false;

function startStatusHeartbeat({ env = process.env, intervalMs = 60_000, fetchFn = fetch } = {}) {
  if (timer) return timer;
  if (!heartbeatConfig(env)) {
    logger.info('Status heartbeat idle: STATUS_HEARTBEAT_SECRET or STATUS_URL unset, components stay Unknown');
    return null;
  }
  const tick = async () => {
    if (inFlight) return;
    inFlight = true;
    try { await sendHeartbeats({ env, fetchFn }); } finally { inFlight = false; }
  };
  tick();
  timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return timer;
}

function stopStatusHeartbeat() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = {
  HEARTBEAT_COMPONENTS,
  readyComponents,
  heartbeatConfig,
  sendHeartbeats,
  startStatusHeartbeat,
  stopStatusHeartbeat,
};
