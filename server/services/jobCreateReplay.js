'use strict';

const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');
const { getClientRequestId } = require('../utils/idempotency');

const requestKeys = new Set(['clientRequestId', 'client_request_id']);

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) =>
      `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function requestFingerprint(req) {
  // Hash the submitted intent, not the generated media URLs, server clock,
  // draft state or current account defaults. Preserve arrays/file ordering.
  const body = Object.fromEntries(Object.entries(req.body || {}).filter(([key]) => !requestKeys.has(key)));
  const files = (req.files || []).map((file) => ({
    name: file.originalname,
    mime: file.mimetype,
    hash: crypto.createHash('sha256').update(file.buffer).digest('hex'),
  }));
  return crypto.createHash('sha256').update(canonicalJson({ version: 1, body, files })).digest('hex');
}

function getCreationRequest(req) {
  const key = getClientRequestId(req);
  if (key === false) throw new AppError('Invalid idempotency request ID', 400, 'validation_failed', { clientRequestId: 'invalid' });
  if (!key) return null;
  return { clientId: req.user.id, key: key.toLowerCase(), fingerprint: requestFingerprint(req) };
}

async function lockCreationRequest(client, request) {
  // A 64-bit hash collision can only serialize unrelated requests, never
  // authorize or conflate them: every ledger lookup uses the full UUID pair.
  // Stop a waiting retry rather than holding a connection indefinitely.
  await client.query("SET LOCAL lock_timeout = '30s'");
  try {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`job-create:${String(request.clientId).toLowerCase()}:${request.key}`]);
  } catch (err) {
    if (err?.code === '55P03') throw new AppError('Job publishing is busy; retry this request shortly', 503, 'job_creation_busy');
    throw err;
  }
}

async function readCreationRequest(client, request) {
  const { rows: [record] } = await client.query(
    `SELECT request_hash, job_id, match_count, notify_count FROM job_creation_requests
      WHERE client_id = $1 AND client_request_id = $2`,
    [request.clientId, request.key]
  );
  return record || null;
}

async function findCreationReplay(client, request) {
  const record = await readCreationRequest(client, request);
  if (!record) return null;
  if (record.request_hash !== request.fingerprint) {
    throw new AppError('This request ID was already used for a different job post', 409, 'job_creation_idempotency_conflict');
  }
  if (!record.job_id) {
    throw new AppError('The job originally created by this request is no longer available', 409, 'job_creation_result_unavailable');
  }
  const { rows: [job] } = await client.query(
    'SELECT * FROM jobs WHERE id = $1 AND client_id = $2 AND deleted_at IS NULL',
    [record.job_id, request.clientId]
  );
  if (!job) {
    throw new AppError('The job originally created by this request is no longer available', 409, 'job_creation_result_unavailable');
  }
  return { job, matchCount: record.match_count, notifyCount: record.notify_count };
}

async function recordCreationRequest(client, request, jobId) {
  await client.query(
    `INSERT INTO job_creation_requests (client_id, client_request_id, request_hash, job_id)
     VALUES ($1, $2, $3, $4)`,
    [request.clientId, request.key, request.fingerprint, jobId]
  );
}

async function recordCreationMatchCounts(db, request, jobId, counts) {
  await db.query(
    `UPDATE job_creation_requests SET match_count = $4, notify_count = $5
      WHERE client_id = $1 AND client_request_id = $2 AND job_id = $3`,
    [request.clientId, request.key, jobId, counts.total ?? null, counts.notified ?? null]
  );
}

async function recordJobMatchRecovery(db, clientId, jobId, counts) {
  await db.query(
    `UPDATE job_creation_requests SET match_count = $3, notify_count = $4
      WHERE client_id = $1 AND job_id = $2`,
    [clientId, jobId, counts.total ?? null, counts.notified ?? null]
  );
}

module.exports = {
  getCreationRequest, lockCreationRequest, readCreationRequest, findCreationReplay,
  recordCreationRequest, recordCreationMatchCounts, recordJobMatchRecovery,
};
