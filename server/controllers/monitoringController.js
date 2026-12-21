// Enterprise monitoring and health check endpoints
// Provides real-time metrics, security events, and system status for ops dashboard

const pool = require('../db');
const { poolMonitor } = require('../db');
const logger = require('../utils/logger');
const metricsService = require('../services/metricsService');
const backupMonitor = require('../services/backupMonitor');
const fileScanService = require('../services/fileScanService');
const incidentStore = require('../services/incidentStore');
const { sendError, sendValidationError } = require('../utils/apiError');
const { logAdminAction } = require('../services/auditService');

/**
 * GET /api/monitoring/health
 * System health overview
 */
exports.getSystemHealth = async (req, res, next) => {
  try {
    const snapshot = metricsService.getHealthSnapshot();
    const alerts = metricsService.checkAlerts();
    const [backupStatus, auditIntegrity] = await Promise.all([
      backupMonitor.getStatus(),
      _readAuditIntegrity(),
    ]);
    const uploadSecurity = fileScanService.getStatus();
    const securityPosture = await _readSecurityPosture();
    // Was req.app.locals.poolMonitor?.getStats(): locals was never set
    // and getStats never existed, so this always reported {}.
    const poolStats = poolMonitor.getMetrics();
    const healthAlerts = [...alerts];
    if (auditIntegrity.status === 'integrity_failure') {
      healthAlerts.push({
        type: 'AUDIT_CHAIN_INTEGRITY_FAILURE',
        severity: 'critical',
        message: `${auditIntegrity.brokenCount} admin audit chain entr${auditIntegrity.brokenCount === 1 ? 'y is' : 'ies are'} invalid`,
      });
    }
    if (!uploadSecurity.configured) {
      healthAlerts.push({
        type: 'UPLOAD_MALWARE_SCANNER_NOT_CONFIGURED',
        severity: uploadSecurity.required ? 'critical' : 'warning',
        message: uploadSecurity.required
          ? 'Uploads are blocked until the required malware scanner is configured'
          : 'Uploads currently use static validation only; configure ClamAV for malware scanning',
      });
    }
    if (securityPosture.status !== 'healthy') {
      healthAlerts.push({
        type: 'SECURITY_POSTURE_DEGRADED',
        severity: securityPosture.status === 'critical' ? 'critical' : 'warning',
        message: securityPosture.summary,
      });
    }

    res.json({
      status: healthAlerts.length > 0 ? 'degraded' : 'healthy',
      timestamp: new Date().toISOString(),
      alerts: healthAlerts,
      metrics: snapshot.counters,
      latency: snapshot.latency,
      database: poolStats,
      backup: backupStatus,
      auditIntegrity,
      uploadSecurity,
      securityPosture,
    });
  } catch (err) {
    logger.error('Health check error', { error: err.message });
    res.status(500).json({ error: 'Health check failed' });
  }
};

/**
 * GET /api/monitoring/security-posture
 * Return safe, actionable security readiness signals. Never return secret
 * values or provider credentials from this endpoint.
 */
exports.getSecurityPosture = async (_req, res) => {
  try {
    const posture = await _readSecurityPosture();
    return res.status(posture.status === 'critical' ? 503 : 200).json({
      ...posture,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Security posture check error', { error: err.message });
    return res.status(503).json({ status: 'unavailable', error: 'Security posture unavailable' });
  }
};

/**
 * GET /api/monitoring/upload-security
 * Report the active upload scanning policy without exposing scanner settings.
 */
exports.getUploadSecurity = async (_req, res) => {
  const status = fileScanService.getStatus();
  const health = await fileScanService.checkHealth();
  const unavailable = (status.required && !status.configured)
    || (status.configured && health.status !== 'healthy');
  return res.status(unavailable ? 503 : 200).json({
    ...status,
    health: {
      status: health.status,
      provider: health.provider,
    },
    checkedAt: new Date().toISOString(),
  });
};

/**
 * GET /api/monitoring/security-events
 * Recent security events (last 1 hour or specified window)
 */
exports.getSecurityEvents = async (req, res, next) => {
  try {
    const hours = Math.min(parseInt(req.query.hours) || 1, 24); // Max 24 hours
    const since = new Date(Date.now() - hours * 60 * 60 * 1000);

    const inMemoryEvents = metricsService.getSecurityEvents(since);
    let durableIncidents = [];
    try {
      durableIncidents = await incidentStore.listIncidents({ hours, limit: 500 });
    } catch (error) {
      logger.warn('Durable security events unavailable', { error: error.message });
    }

    const events = [
      ...durableIncidents.map((incident) => ({
        id: incident.id,
        timestamp: incident.last_seen_at || incident.created_at,
        createdAt: incident.created_at,
        type: incident.type,
        severity: incident.severity,
        userId: null,
        details: incident.details || {},
        occurrenceCount: Number(incident.occurrence_count || 1),
        acknowledgedAt: incident.acknowledged_at,
        resolvedAt: incident.resolved_at,
        source: 'durable',
      })),
      ...inMemoryEvents.map((event) => ({ ...event, source: 'runtime' })),
    ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    // Group by severity
    const grouped = {
      critical: events.filter(e => e.severity === 'critical'),
      warning: events.filter(e => e.severity === 'warning'),
      info: events.filter(e => e.severity === 'info'),
    };

    res.json({
      period: `Last ${hours} hour(s)`,
      totalEvents: events.length,
      byType: grouped,
      summary: {
        criticalCount: grouped.critical.length,
        warningCount: grouped.warning.length,
        infoCount: grouped.info.length,
      },
      durableIncidents: durableIncidents.length,
    });
  } catch (err) {
    logger.error('Security events query error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch security events' });
  }
};

/**
 * GET /api/monitoring/audit-trail
 * The signed-in admin's own actions from the real admin_audit_log.
 * (Previously read the writerless compliance_audit_log, which was always
 * empty; the dead table was dropped in migration 624.)
 */
exports.getAuditTrail = async (req, res, next) => {
  try {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

    const { rows: trail } = await pool.query(
      `SELECT id, action, target_type, target_id, target_key, description,
              before_state, after_state, created_at
         FROM admin_audit_log
        WHERE admin_id = $1
        ORDER BY created_at DESC
        LIMIT 100`,
      [req.user.id]
    );

    res.json({
      userId: req.user.id,
      totalEvents: trail.length,
      events: trail,
    });
  } catch (err) {
    logger.error('Audit trail error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch audit trail' });
  }
};

/**
 * GET /api/monitoring/audit-integrity
 * Verify the append-only admin audit hash chain.
 */
exports.getAuditIntegrity = async (req, res, next) => {
  try {
    const [verification, head] = await Promise.all([
      pool.query('SELECT * FROM verify_admin_audit_hash_chain()'),
      pool.query(`
        SELECT entry_hash, created_at
        FROM admin_audit_log
        WHERE entry_hash IS NOT NULL
        ORDER BY created_at DESC, id DESC
        LIMIT 1
      `),
    ]);

    const result = verification.rows[0] || {
      valid: true,
      checked_count: 0,
      broken_count: 0,
      first_broken_id: null,
      first_broken_sequence: null,
    };

    res.status(result.valid ? 200 : 503).json({
      status: result.valid ? 'healthy' : 'integrity_failure',
      checkedCount: Number(result.checked_count || 0),
      brokenCount: Number(result.broken_count || 0),
      firstBrokenId: result.first_broken_id || null,
      firstBrokenSequence: result.first_broken_sequence == null
        ? null
        : Number(result.first_broken_sequence),
      chainHead: head.rows[0] || null,
      checkedAt: new Date().toISOString(),
    });
  } catch (err) {
    logger.error('Audit integrity check error', { error: err.message });
    res.status(503).json({
      status: 'unavailable',
      error: 'Audit integrity check unavailable',
    });
  }
};

/**
 * GET /api/monitoring/database-health
 * Database performance and connection pool metrics
 */
exports.getDatabaseHealth = async (req, res, next) => {
  try {
    const stats = poolMonitor.getMetrics();

    // Quick health check query. Under pool saturation this fails fast
    // (admission cap / connect timeout) and reports degraded with the
    // pool snapshot instead of queueing behind customer traffic.
    const startTime = Date.now();
    await pool.query('SELECT 1');
    const queryTime = Date.now() - startTime;

    res.json({
      status: stats.health.status === 'healthy' ? 'healthy' : 'degraded',
      pool: stats,
      latency: {
        queryMs: queryTime,
        p95Ms: metricsService.getHistogramStats('db.query_ms')?.p95 || 0,
        p99Ms: metricsService.getHistogramStats('db.query_ms')?.p99 || 0,
      },
    });
  } catch (err) {
    logger.error('Database health check error', { error: err.message });
    res.status(503).json({
      status: 'degraded',
      error: 'Database health check failed',
      pool: poolMonitor.getMetrics(),
    });
  }
};

/**
 * GET /api/monitoring/backup-status
 * Backup and disaster recovery readiness
 */
exports.getBackupStatus = async (req, res, next) => {
  try {
    const status = await backupMonitor.getStatus();
    const complianceStats = await backupMonitor.getComplianceStats(30);

    res.json({
      status,
      complianceStats,
      recommendations: _generateBackupRecommendations(status, complianceStats),
    });
  } catch (err) {
    logger.error('Backup status error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch backup status' });
  }
};

/**
 * GET /api/monitoring/latency-percentiles
 * API latency distribution (p50, p95, p99)
 */
exports.getLatencyPercentiles = async (req, res, next) => {
  try {
    const httpStats = metricsService.getHistogramStats('http.request_ms');
    const dbStats = metricsService.getHistogramStats('db.query_ms');
    const paymentStats = metricsService.getHistogramStats('payment.process_ms');

    res.json({
      timestamp: new Date().toISOString(),
      http: httpStats,
      database: dbStats,
      payments: paymentStats,
      alerts: _generateLatencyAlerts(httpStats, dbStats),
    });
  } catch (err) {
    logger.error('Latency percentiles error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch latency stats' });
  }
};

/**
 * NOTE (H7, 2026-09-30): GET /api/monitoring/compliance-report was removed.
 * It derived SOC 2 / ISO 27001 status from compliance_audit_log -- a table
 * with zero writers, queried with action = '*' (which matches nothing) -- so
 * it reported COMPLIANT forever. The table was dropped in migration 624.
 * Do not reintroduce a compliance-status endpoint without real control
 * evidence behind it. Backup posture remains at /backup-status; security
 * events remain at /incident-summary.

/**
 * GET /api/monitoring/incident-summary
 * Recent incidents and anomalies
 */
exports.getIncidentSummary = async (req, res, next) => {
  try {
    const hours = Math.min(Math.max(parseInt(req.query.hours) || 24, 1), 168); // Max 7 days

    const alerts = metricsService.checkAlerts();
    const securityEvents = metricsService.getSecurityEvents(
      new Date(Date.now() - hours * 60 * 60 * 1000)
    );

    let recentIncidents = [];
    let incidentTotals = null;
    try {
      // G18-B1 (D-1956): unresolved incidents are always included, even
      // when last seen before the window; the window only bounds how far
      // back resolved history reaches.
      // G19R2-B5: the 200-row cap must not be silent. Exact totals ride
      // alongside so the UI can show X of N when the list truncates.
      [recentIncidents, incidentTotals] = await Promise.all([
        incidentStore.listIncidents({ hours, limit: 200, includeUnresolved: true }),
        incidentStore.countIncidents({ hours, includeUnresolved: true }),
      ]);
    } catch (error) {
      logger.warn('Durable incident summary unavailable', { error: error.message });
    }
    const unresolvedShown = recentIncidents.filter((incident) => !incident.resolved_at).length;

    const incidents = {
      activeAlerts: alerts,
      securityEventsCount: securityEvents.length,
      durableIncidentCount: recentIncidents.length,
      windowHours: hours,
      unresolvedIncluded: true,
      unresolvedIncidentCount: unresolvedShown,
      totalIncidentCount: incidentTotals ? incidentTotals.total : null,
      unresolvedTotalCount: incidentTotals ? incidentTotals.unresolvedTotal : null,
      truncated: incidentTotals ? incidentTotals.total > recentIncidents.length : null,
      unresolvedTruncated: incidentTotals ? incidentTotals.unresolvedTotal > unresolvedShown : null,
      recentIncidents,
      topSecurityTypes: _countEventTypes(securityEvents),
      failedLoginCount: metricsService.getCounter('auth.failed_login'),
      rateLimitHits: metricsService.getCounter('ratelimit.exceeded'),
      timestamp: new Date().toISOString(),
    };

    res.json(incidents);
  } catch (err) {
    logger.error('Incident summary error', { error: err.message });
    res.status(500).json({ error: 'Failed to fetch incident summary' });
  }
};

function parseIncidentId(value) {
  const id = Number.parseInt(value, 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

exports.acknowledgeIncident = async (req, res) => {
  const incidentId = parseIncidentId(req.params.incidentId);
  if (!incidentId) return sendValidationError(res, { incidentId: 'Must be a positive integer' });

  try {
    const incident = await incidentStore.acknowledgeIncident(incidentId, req.user.id);
    if (!incident) return sendError(res, 404, 'Open incident not found');
    await logAdminAction({
      adminId: req.user.id,
      action: 'monitoring_incident_acknowledged',
      targetType: 'incident_log',
      targetId: incidentId,
      description: 'Security incident acknowledged',
      req,
    });
    return res.json({ success: true, incident });
  } catch (error) {
    logger.error('Acknowledge incident error', { incidentId, error: error.message });
    return sendError(res, 500, 'Failed to acknowledge incident');
  }
};

exports.resolveIncident = async (req, res) => {
  const incidentId = parseIncidentId(req.params.incidentId);
  if (!incidentId) return sendValidationError(res, { incidentId: 'Must be a positive integer' });
  const notes = req.body?.resolutionNotes == null ? '' : String(req.body.resolutionNotes).trim();
  if (notes.length > 2000) return sendValidationError(res, { resolutionNotes: 'Must be 2000 characters or fewer' });

  try {
    // G19R-B15: the live resolve path goes through the same closure
    // gate as queue oversight. A closing note of at least 10
    // characters, a root cause, money accounting when money is
    // involved, and second-person verification (verified_by distinct
    // from the incident commander, and the commander cannot close
    // their own incident) are all required; missing conditions are
    // named in the 409 response.
    const { closeQueueItem } = require('../services/queueClosure');
    const { incident } = await closeQueueItem(null, 'incident', incidentId, req.user, {
      closingNote: notes,
      req,
    });
    await logAdminAction({
      adminId: req.user.id,
      action: 'monitoring_incident_resolved',
      targetType: 'incident_log',
      targetId: incidentId,
      description: 'Security incident resolved',
      after: { notesProvided: Boolean(notes), verifiedBy: incident.verified_by || null },
      req,
    });
    return res.json({ success: true, incident });
  } catch (error) {
    if (error && Number.isInteger(error.status) && error.status < 500) {
      return res.status(error.status).json({
        error: error.message,
        code: error.code || null,
        ...(error.fields || error.details || {}),
      });
    }
    logger.error('Resolve incident error', { incidentId, error: error.message });
    return sendError(res, 500, 'Failed to resolve incident');
  }
};

// ── HELPER FUNCTIONS ──────────────────────────────────────────

function _generateBackupRecommendations(status, stats) {
  const recs = [];

  if (!status.backupHealthy) {
    recs.push('⚠️ Backup is not healthy. Verify backup job is running.');
  }

  if (stats.failureCount > 0) {
    recs.push('⚠️ Recent backup failures detected. Check backup logs.');
  }

  if (stats.successRate < 100) {
    recs.push('⚠️ Not all backups are successful. Investigate failures.');
  }

  if (recs.length === 0) {
    recs.push('✓ Backups are healthy and on schedule.');
  }

  return recs;
}

function _generateLatencyAlerts(httpStats, dbStats) {
  const alerts = [];

  if (httpStats && httpStats.p95 > 5000) {
    alerts.push({
      type: 'SLOW_HTTP_RESPONSE',
      message: `HTTP p95 latency is ${httpStats.p95.toFixed(0)}ms`,
      severity: 'warning',
    });
  }

  if (dbStats && dbStats.p95 > 5000) {
    alerts.push({
      type: 'SLOW_DATABASE',
      message: `Database p95 latency is ${dbStats.p95.toFixed(0)}ms`,
      severity: 'high',
    });
  }

  return alerts;
}

function _countEventTypes(events) {
  const counts = {};
  events.forEach(e => {
    counts[e.type] = (counts[e.type] || 0) + 1;
  });
  return counts;
}

async function _readAuditIntegrity() {
  try {
    const { rows } = await pool.query('SELECT * FROM verify_admin_audit_hash_chain()');
    const result = rows[0];
    return {
      status: result?.valid === false ? 'integrity_failure' : 'healthy',
      checkedCount: Number(result?.checked_count || 0),
      brokenCount: Number(result?.broken_count || 0),
    };
  } catch (err) {
    logger.warn('Audit integrity health check unavailable', { error: err.message });
    return { status: 'unavailable', checkedCount: 0, brokenCount: 0 };
  }
}

async function _readSecurityPosture() {
  const jwtConfigured = Boolean(String(process.env.JWT_SECRET || '').trim());
  const jwtStrong = String(process.env.JWT_SECRET || '').trim().length >= 32;
  const encryptionConfigured = Boolean(String(process.env.ENCRYPTION_KEY || '').trim());
  const encryptionValid = /^[a-fA-F0-9]{64}$/.test(String(process.env.ENCRYPTION_KEY || '').trim());

  let adminMfa = { status: 'unavailable', total: 0, enabled: 0, missing: 0 };
  try {
    const result = await pool.query(`
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE totp_enabled = TRUE)::int AS enabled
      FROM users
      WHERE role IN ('admin', 'super_admin') AND is_active = TRUE
    `);
    const total = Number(result.rows[0]?.total || 0);
    const enabled = Number(result.rows[0]?.enabled || 0);
    adminMfa = {
      status: total === 0 || enabled === total ? 'healthy' : 'warning',
      total,
      enabled,
      missing: Math.max(0, total - enabled),
    };
  } catch (err) {
    logger.warn('Admin MFA posture check unavailable', { error: err.message });
  }

  const checks = {
    jwtSecret: { status: jwtConfigured && jwtStrong ? 'healthy' : 'critical' },
    encryptionKey: { status: encryptionConfigured && encryptionValid ? 'healthy' : 'critical' },
    adminMfa,
  };
  const critical = Object.values(checks).some((check) => check.status === 'critical');
  const warning = Object.values(checks).some((check) => check.status === 'warning' || check.status === 'unavailable');
  const status = critical ? 'critical' : warning ? 'warning' : 'healthy';
  const summary = critical
    ? 'One or more required security secrets are missing or invalid'
    : warning
      ? 'One or more security controls need attention'
      : 'Required secrets and active-admin MFA coverage are healthy';

  return { status, summary, checks };
}

/**
 * GET /api/monitoring/release-gate
 * Authenticated operational release gate. Consolidates the release-blocking
 * signals that /ready intentionally does not cover: audit-chain integrity,
 * backup freshness, webhook/delivery failures, queue backlog, and
 * reconciliation backlog.
 *
 * Overall status is "fail" when any signal fails, "warn" when any signal
 * warns or is unknown, and "pass" otherwise. The backup signal fails closed
 * when no successful backup is recorded; it supports one explicit,
 * time-boxed waiver with a named owner via RELEASE_GATE_BACKUP_WAIVER_OWNER
 * and RELEASE_GATE_BACKUP_WAIVER_UNTIL (ISO timestamp).
 */
exports.getReleaseGate = async (req, res, next) => {
  const checkedAt = new Date().toISOString();
  const signals = {};

  const tableExists = async (name) => {
    const { rows } = await pool.query('SELECT to_regclass($1) AS reg', [`public.${name}`]);
    return rows[0]?.reg !== null;
  };

  const countWhere = async (table, where, params = []) => {
    if (!(await tableExists(table))) return null;
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE ${where}`, params);
    return rows[0]?.n ?? 0;
  };

  // 1. Audit-chain integrity: fails closed.
  try {
    const { rows } = await pool.query('SELECT * FROM verify_admin_audit_hash_chain()');
    const result = rows[0] || { valid: true, checked_count: 0, broken_count: 0 };
    const brokenCount = Number(result.broken_count || 0);
    signals.auditIntegrity = result.valid
      ? { status: 'pass', detail: `${Number(result.checked_count || 0)} entries verified` }
      : {
          status: 'fail',
          detail: `${brokenCount} admin audit chain ${brokenCount === 1 ? 'entry is' : 'entries are'} invalid`,
          brokenCount,
          firstBrokenId: result.first_broken_id || null,
        };
  } catch (err) {
    logger.warn('Release gate: audit integrity check unavailable', { error: err.message });
    signals.auditIntegrity = { status: 'unknown', detail: 'audit integrity check unavailable' };
  }

  // 2. Backup freshness: fails closed unless an explicit waiver is active.
  try {
    const status = await backupMonitor.getStatus();
    const waiverOwner = String(process.env.RELEASE_GATE_BACKUP_WAIVER_OWNER || '').trim();
    const waiverUntil = String(process.env.RELEASE_GATE_BACKUP_WAIVER_UNTIL || '').trim();
    const waiverActive = waiverOwner && waiverUntil && new Date(waiverUntil).getTime() > Date.now();
    if (status.backupHealthy) {
      signals.backup = {
        status: 'pass',
        detail: `last successful backup ${status.hoursSinceBackup ?? '?'}h ago`,
        hoursSinceBackup: status.hoursSinceBackup ?? null,
        offsite: status.lastBackupOffsite ?? null,
      };
    } else if (waiverActive) {
      signals.backup = {
        status: 'waived',
        detail: `no healthy backup; waived by ${waiverOwner} until ${waiverUntil}`,
        waiverOwner,
        waiverUntil,
      };
    } else {
      signals.backup = {
        status: 'fail',
        detail: status.lastBackupTime
          ? `last backup ${status.hoursSinceBackup ?? '?'}h ago was not healthy`
          : 'no successful backup recorded',
        hoursSinceBackup: status.hoursSinceBackup ?? null,
      };
    }
  } catch (err) {
    logger.warn('Release gate: backup status unavailable', { error: err.message });
    signals.backup = { status: 'unknown', detail: 'backup status unavailable' };
  }

  // 3. Webhook delivery health.
  try {
    const failed24h = await countWhere(
      'webhook_delivery_log',
      "completed_at IS NULL AND error_message IS NOT NULL AND created_at >= NOW() - INTERVAL '24 hours'",
    );
    const overdue = await countWhere(
      'webhook_delivery_log',
      'completed_at IS NULL AND (next_retry_at IS NULL OR next_retry_at <= NOW())',
    );
    signals.webhooks = failed24h === null
      ? { status: 'unknown', detail: 'webhook_delivery_log unavailable' }
      : failed24h > 0
        ? { status: 'fail', detail: `${failed24h} webhooks failed in the last 24h`, failed24h, overdue: overdue ?? 0 }
        : overdue > 0
          ? { status: 'warn', detail: `${overdue} webhooks awaiting retry`, failed24h, overdue }
          : { status: 'pass', detail: 'no failed or overdue webhooks', failed24h, overdue: 0 };
  } catch (err) {
    logger.warn('Release gate: webhook health unavailable', { error: err.message });
    signals.webhooks = { status: 'unknown', detail: 'webhook health unavailable' };
  }

  // 4. Delivery event failures.
  try {
    const failed = await countWhere('delivery_event_deliveries', "status = 'failed'");
    signals.deliveryEvents = failed === null
      ? { status: 'unknown', detail: 'delivery_event_deliveries unavailable' }
      : failed > 0
        ? { status: 'warn', detail: `${failed} failed delivery events`, failed }
        : { status: 'pass', detail: 'no failed delivery events' };
  } catch (err) {
    logger.warn('Release gate: delivery event health unavailable', { error: err.message });
    signals.deliveryEvents = { status: 'unknown', detail: 'delivery event health unavailable' };
  }

  // 5. Reconciliation backlog: failed refunds fail the gate, stuck pending warns.
  try {
    const refundTables = ['marketplace_transaction_refunds', 'payment_refund_attempts', 'external_refund_attempts'];
    let failed = 0;
    let stuckPending = 0;
    const perTable = {};
    for (const table of refundTables) {
      const tFailed = await countWhere(table, "status = 'failed'");
      const tStuck = await countWhere(table, "status = 'pending' AND updated_at < NOW() - INTERVAL '1 hour'");
      if (tFailed === null) continue;
      perTable[table] = { failed: tFailed, stuckPending: tStuck ?? 0 };
      failed += tFailed;
      stuckPending += tStuck ?? 0;
    }
    let creditRun = null;
    if (await tableExists('oxsteed_credit_reconciliation_runs')) {
      const { rows } = await pool.query(
        `SELECT status, started_at FROM oxsteed_credit_reconciliation_runs ORDER BY started_at DESC, id DESC LIMIT 1`,
      );
      creditRun = rows[0] || null;
    }
    const creditBad = creditRun && ['failed', 'difference'].includes(creditRun.status);
    signals.reconciliation = failed > 0 || creditBad
      ? {
          status: 'fail',
          detail: `${failed} failed refunds${creditBad ? `; latest credit reconciliation run: ${creditRun.status}` : ''}`,
          failedRefunds: failed,
          stuckPendingRefunds: stuckPending,
          perTable,
        }
      : stuckPending > 0
        ? {
            status: 'warn',
            detail: `${stuckPending} refunds stuck pending over 1h`,
            failedRefunds: 0,
            stuckPendingRefunds: stuckPending,
            perTable,
          }
        : {
            status: 'pass',
            detail: 'no failed or stuck refunds',
            failedRefunds: 0,
            stuckPendingRefunds: 0,
            perTable,
          };
  } catch (err) {
    logger.warn('Release gate: reconciliation backlog unavailable', { error: err.message });
    signals.reconciliation = { status: 'unknown', detail: 'reconciliation backlog unavailable' };
  }

  // 6. Queue backlog: support items waiting longer than 24h.
  try {
    const stale = await countWhere(
      'support_queue',
      "status = 'waiting' AND queued_at < NOW() - INTERVAL '24 hours'",
    );
    signals.queues = stale === null
      ? { status: 'unknown', detail: 'support_queue unavailable' }
      : stale > 0
        ? { status: 'warn', detail: `${stale} support items waiting over 24h`, staleWaiting: stale }
        : { status: 'pass', detail: 'no stale queued items', staleWaiting: 0 };
  } catch (err) {
    logger.warn('Release gate: queue backlog unavailable', { error: err.message });
    signals.queues = { status: 'unknown', detail: 'queue backlog unavailable' };
  }

  const statuses = Object.values(signals).map((signal) => signal.status);
  const overall = statuses.includes('fail')
    ? 'fail'
    : statuses.includes('warn') || statuses.includes('unknown')
      ? 'warn'
      : 'pass';

  if (overall === 'fail') {
    logger.error('Release gate FAILED', {
      checkedAt,
      failing: Object.entries(signals).filter(([, s]) => s.status === 'fail').map(([k]) => k),
    });
  }

  res.status(overall === 'fail' ? 503 : 200).json({ status: overall, checkedAt, signals });
};

exports.listIncidentNotes = async (req, res) => {
  const incidentId = parseIncidentId(req.params.incidentId);
  if (!incidentId) return sendValidationError(res, { incidentId: 'Must be a positive integer' });
  try {
    const notes = await incidentStore.listIncidentNotes(incidentId);
    return res.json({ notes });
  } catch (err) {
    return sendError(res, 500, 'Failed to load incident notes');
  }
};

exports.addIncidentNote = async (req, res) => {
  const incidentId = parseIncidentId(req.params.incidentId);
  if (!incidentId) return sendValidationError(res, { incidentId: 'Must be a positive integer' });
  const note = req.body?.note == null ? '' : String(req.body.note).trim();
  if (!note) return sendValidationError(res, { note: 'Note text is required' });
  if (note.length > 5000) return sendValidationError(res, { note: 'Must be 5000 characters or fewer' });
  try {
    const result = await incidentStore.addIncidentNote(incidentId, req.user.id, note);
    if (!result.persisted) return sendError(res, 400, result.error);
    await logAdminAction({
      adminId: req.user.id,
      action: 'monitoring_incident_note_added',
      targetType: 'incident_log',
      targetId: incidentId,
      description: 'Analyst note added to incident',
      req,
    });
    return res.status(201).json({ note: result.note });
  } catch (err) {
    return sendError(res, 500, 'Failed to add incident note');
  }
};

/**
 * GET /api/monitoring/encryption-rotation
 * Keyring status (key ids only, never key material), ciphertext
 * generation counts per registered encrypted column, and recent sweep
 * runs. This is the zero-v1 proof surface.
 */
exports.getEncryptionRotation = async (req, res) => {
  try {
    const sweeper = require('../services/encryptionRotationSweeper');
    const { getKeyringStatus } = require('../utils/encryption');
    const [counts, runs] = await Promise.all([
      sweeper.countCiphertextGenerations(),
      sweeper.recentRotationRuns().catch(() => []),
    ]);
    return res.json({
      keyring: getKeyringStatus(),
      totals: counts.totals,
      zeroV1: counts.zeroV1,
      zeroRetired: counts.zeroRetired,
      columns: counts.columns,
      recentRuns: runs,
    });
  } catch (error) {
    logger.error('Encryption rotation status error', { error: error.message });
    return sendError(res, 500, 'Failed to read encryption rotation status');
  }
};

/**
 * POST /api/monitoring/encryption-rotation/sweep
 * Body: { dryRun?: boolean, batchSize?: number, maxBatches?: number }
 * Converts v1 and retired-key v2 blobs to the active key. Idempotent and
 * resumable; undecryptable blobs are counted and left untouched.
 */
exports.runEncryptionRotationSweep = async (req, res) => {
  const dryRun = req.body?.dryRun === true;
  const batchSize = req.body?.batchSize == null ? undefined : Number(req.body.batchSize);
  const maxBatches = req.body?.maxBatches == null ? undefined : Number(req.body.maxBatches);
  if (batchSize !== undefined && (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 500)) {
    return sendValidationError(res, { batchSize: 'Must be an integer between 1 and 500' });
  }
  if (maxBatches !== undefined && (!Number.isInteger(maxBatches) || maxBatches < 1 || maxBatches > 200)) {
    return sendValidationError(res, { maxBatches: 'Must be an integer between 1 and 200' });
  }
  try {
    const sweeper = require('../services/encryptionRotationSweeper');
    const report = await sweeper.runEncryptionRotationSweep({
      dryRun, batchSize, maxBatches, actorUserId: req.user.id,
    });
    await logAdminAction({
      adminId: req.user.id,
      action: dryRun ? 'encryption_rotation_dry_run' : 'encryption_rotation_sweep',
      targetType: 'encryption_keyring',
      targetId: report.runId || 'dry-run',
      description: dryRun
        ? 'Encryption rotation dry-run counted ciphertext generations'
        : 'Encryption rotation sweep converted legacy/retired ciphertexts to the active key',
      after: {
        converted: report.converted, errors: report.errors,
        zeroV1: report.zeroV1, zeroRetired: report.zeroRetired,
      },
      req,
    });
    return res.json(report);
  } catch (error) {
    logger.error('Encryption rotation sweep error', { error: error.message });
    return sendError(res, 500, 'Encryption rotation sweep failed');
  }
};

/**
 * GET /api/monitoring/encryption-remainder
 * Remaining encryption phases (spec sections 6-12) with plaintext-debt
 * counts derived from the checked-in classification registry. Counts
 * and phase metadata only; column values and key material never leave
 * the server. Blind-index key source is named so a derived (not yet
 * dedicated) key is visible instead of silent.
 */
exports.getEncryptionRemainder = async (req, res) => {
  try {
    const { summarizeRemainder } = require('../security/encryptionRemainder');
    const { blindIndexKeySource } = require('../utils/blindIndex');
    return res.json({
      ...summarizeRemainder(),
      blindIndexKeySource: blindIndexKeySource(),
    });
  } catch (error) {
    logger.error('Encryption remainder status error', { error: error.message });
    return sendError(res, 500, 'Failed to read encryption remainder status');
  }
};
