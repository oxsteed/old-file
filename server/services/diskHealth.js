'use strict';
// Disk capacity health (batch C, 2026-12-23). Long-term system: one
// statfs reader feeding /api/health, /api/health/deep, readiness
// and the status probe, so thresholds live in exactly one place.
// Deletes the silent-disk failure mode (no signal until writes
// fail). Gate: batchCDiskHealth tests pin 70/85 and honest unknown.
// Alerts: >=70% warning (status degraded), >=85% critical (status
// major). A disk that cannot be measured is unknown, never ok.

const fs = require('fs');
const path = require('path');

const DISK_WARN_PERCENT = 70;
const DISK_CRITICAL_PERCENT = 85;

function diskLevel(usedPercent) {
  if (!Number.isFinite(usedPercent)) return 'unknown';
  if (usedPercent >= DISK_CRITICAL_PERCENT) return 'critical';
  if (usedPercent >= DISK_WARN_PERCENT) return 'warning';
  return 'ok';
}

function usedPercentFromStatfs(stat) {
  const blocks = Number(stat?.blocks);
  const bfree = Number(stat?.bfree);
  const bavail = Number(stat?.bavail);
  if (!Number.isFinite(blocks) || blocks <= 0) return null;
  // bavail is what unprivileged writers can actually use; fall back
  // to bfree when a platform does not report it.
  const free = Number.isFinite(bavail) ? bavail : bfree;
  if (!Number.isFinite(free) || free < 0 || free > blocks) return null;
  return Math.round(((blocks - free) / blocks) * 1000) / 10;
}

function diskPaths(env = process.env) {
  const configured = typeof env?.DISK_HEALTH_PATHS === 'string'
    ? env.DISK_HEALTH_PATHS.split(',').map((p) => p.trim()).filter(Boolean)
    : [];
  if (configured.length) return configured;
  const uploadDir = typeof env?.LOCAL_UPLOAD_DIR === 'string' && env.LOCAL_UPLOAD_DIR.trim()
    ? env.LOCAL_UPLOAD_DIR.trim()
    : path.join(process.cwd(), 'runtime', 'uploads');
  return [uploadDir, process.cwd()];
}

// Worst measured path wins. Unmeasurable paths are reported in the
// count but never averaged into a fake ok: if nothing measures,
// the whole check is unknown.
async function checkDisk({ env = process.env, statfsFn = null } = {}) {
  const statfs = statfsFn
    || (typeof fs.promises?.statfs === 'function'
      ? (p) => fs.promises.statfs(p) : null);
  const paths = diskPaths(env);
  if (!statfs) {
    return { status: 'unknown', level: 'unknown', usedPercent: null, measured: 0, paths: paths.length };
  }
  let worst = null;
  let measured = 0;
  for (const target of paths) {
    try {
      const percent = usedPercentFromStatfs(await statfs(target));
      if (percent == null) continue;
      measured += 1;
      if (worst == null || percent > worst) worst = percent;
    } catch { /* unmeasurable path: counted, not hidden */ }
  }
  if (worst == null) {
    return { status: 'unknown', level: 'unknown', usedPercent: null, measured: 0, paths: paths.length };
  }
  const level = diskLevel(worst);
  return {
    status: level === 'ok' ? 'ok' : level === 'warning' ? 'degraded' : 'critical',
    level,
    usedPercent: worst,
    warnPercent: DISK_WARN_PERCENT,
    criticalPercent: DISK_CRITICAL_PERCENT,
    measured,
    paths: paths.length,
  };
}

module.exports = {
  DISK_WARN_PERCENT, DISK_CRITICAL_PERCENT,
  diskLevel, usedPercentFromStatfs, diskPaths, checkDisk,
};
