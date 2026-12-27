'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');

/**
 * Access control center HTTP layer (admin + person-facing). Business rules
 * live in services/access/featureAccessService.js.
 */

const service = require('../services/access/featureAccessService');
const sectors = require('../services/access/sectorAccessService');
const accessAreas = require('../services/access/accessAreas');
const { SECTORS, getSectorDefinition } = require('../services/access/sectorCatalog');
const registry = require('../services/access/featureRegistry');
const { getFeatureDefinition, FEATURES } = require('../services/access/featureCatalog');
const logger = require('../utils/logger');

function fail(res, err, fallback = 'Something went wrong.') {
  const status = Number(err?.statusCode || err?.status) || 500;
  if (status >= 500) logger.error?.('[accessControl] request failed', { error: err?.message, code: err?.code });
  return res.status(status).json({
    success: false,
    code: err?.code || 'access_control_error',
    error: status >= 500 ? fallback : err.message,
  });
}

const wrap = (fn) => async (req, res) => {
  try {
    return await fn(req, res);
  } catch (err) {
    return fail(res, err);
  }
};

// ── Admin ───────────────────────────────────────────────────────────────

exports.listFeatures = wrap(async (req, res) => res.json(await service.listFeatures()));
exports.getFeature = wrap(async (req, res) => res.json(await service.getFeature(req.params.key)));

exports.setLevel = wrap(async (req, res) => {
  const result = await service.requestLevelChange({
    key: req.params.key,
    level: req.body?.level,
    reason: req.body?.reason,
    adminId: req.user.id,
    req,
  });
  return res.status(result.status === 'pending_second_approval' ? 202 : 200).json(result);
});

exports.approveChange = wrap(async (req, res) => res.json(await service.approveChange({
  changeId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));
exports.rejectChange = wrap(async (req, res) => res.json(await service.rejectChange({
  changeId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));
exports.cancelChange = wrap(async (req, res) => res.json(await service.cancelChange({
  changeId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));

exports.recordLicense = wrap(async (req, res) => res.json(await service.recordLicense({
  key: req.params.key, body: req.body || {}, adminId: req.user.id, req,
})));
exports.removeLicense = wrap(async (req, res) => res.json(await service.removeLicense({
  key: req.params.key, reason: req.body?.reason, adminId: req.user.id, req,
})));
exports.markRequiresLicense = wrap(async (req, res) => res.json(await service.markRequiresLicense({
  key: req.params.key, reason: req.body?.reason, adminId: req.user.id, req,
})));
// Slice 4 (D-1258): set is one admin, fail closed; clearing the hold
// needs a second, distinct admin with a reason.
exports.setLegalHold = wrap(async (req, res) => res.json(await service.setLegalHold({
  key: req.params.key, reason: req.body?.reason, adminId: req.user.id, req,
})));
exports.proposeLegalHoldClear = wrap(async (req, res) => {
  const result = await service.proposeLegalHoldClear({
    key: req.params.key, reason: req.body?.reason, adminId: req.user.id, req,
  });
  return res.status(202).json(result);
});
exports.approveLegalHoldClear = wrap(async (req, res) => res.json(await service.approveLegalHoldClear({
  clearId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));
exports.rejectLegalHoldClear = wrap(async (req, res) => res.json(await service.rejectLegalHoldClear({
  clearId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));
exports.cancelLegalHoldClear = wrap(async (req, res) => res.json(await service.cancelLegalHoldClear({
  clearId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));
exports.listLicenses = wrap(async (req, res) => res.json({ licenses: await service.listLicenses() }));

exports.createInvites = wrap(async (req, res) => {
  const result = await service.createInvites({
    key: req.params.key,
    emails: req.body?.emails || [],
    userIds: req.body?.userIds || [],
    expiresInDays: req.body?.expiresInDays,
    countryException: req.body?.countryException || null,
    adminId: req.user.id,
    req,
  });
  res.set('Cache-Control', 'no-store');
  return res.status(201).json(result);
});
exports.revokeInvite = wrap(async (req, res) => res.json(await service.revokeInvite({
  inviteId: req.params.id, adminId: req.user.id, reason: req.body?.reason, req,
})));
exports.revokeGrant = wrap(async (req, res) => res.json(await service.revokeGrant({
  grantId: req.params.id, adminId: req.user.id, reason: req.body?.reason, req,
})));
exports.listInvites = wrap(async (req, res) => res.json({
  invites: await service.listInvites({ featureKey: req.query.feature || null, status: req.query.status || null }),
}));

exports.listRequests = wrap(async (req, res) => res.json({
  requests: await service.listRequests({ featureKey: req.query.feature || null, status: req.query.status || 'pending' }),
}));
// Slice 3 (D-1243): a first approval leaves the request awaiting a
// second admin, and an identity-blocked second approval leaves it
// awaiting re-verification, so both answer 202; only a final approval
// or denial answers 200.
exports.approveRequest = wrap(async (req, res) => {
  const result = await service.decideRequest({
    requestId: req.params.id, approve: true, adminId: req.user.id, note: req.body?.note, req,
  });
  return res.status(result.status === 'approved' ? 200 : 202).json(result);
});
exports.denyRequest = wrap(async (req, res) => res.json(await service.decideRequest({
  requestId: req.params.id, approve: false, adminId: req.user.id, note: req.body?.note, req,
})));

exports.listAudit = wrap(async (req, res) => res.json({
  entries: await service.listAudit({ featureKey: req.query.feature || null, limit: req.query.limit }),
}));

// ── Sectors, bulk switching, starter set, sector invites ───────────────

exports.listSectors = wrap(async (req, res) => res.json(await sectors.listSectors()));
exports.getSector = wrap(async (req, res) => res.json(await sectors.getSector(req.params.key)));

exports.previewSectorBulk = wrap(async (req, res) => res.json(await sectors.previewSectorBulk({
  keys: req.body?.keys, level: req.body?.level,
})));
exports.applySectorBulk = wrap(async (req, res) => {
  const result = await sectors.applySectorBulk({
    keys: req.body?.keys, level: req.body?.level, reason: req.body?.reason, adminId: req.user.id, req,
  });
  return res.status(result.summary.pending_second_approval ? 202 : 200).json(result);
});
exports.previewFeatureBulk = wrap(async (req, res) => res.json(await sectors.previewFeatureBulk({
  keys: req.body?.keys, level: req.body?.level,
})));
exports.applyFeatureBulk = wrap(async (req, res) => {
  const result = await sectors.applyFeatureBulk({
    keys: req.body?.keys, level: req.body?.level, reason: req.body?.reason, adminId: req.user.id, req,
  });
  return res.status(result.summary.pending_second_approval ? 202 : 200).json(result);
});

exports.approveSectorChange = wrap(async (req, res) => res.json(await sectors.approveSectorChange({
  changeId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));
exports.rejectSectorChange = wrap(async (req, res) => res.json(await sectors.rejectSectorChange({
  changeId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));
exports.cancelSectorChange = wrap(async (req, res) => res.json(await sectors.cancelSectorChange({
  changeId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));
exports.approveBatch = wrap(async (req, res) => res.json(await sectors.approveBatch({
  batchId: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));

exports.getStarter = wrap(async (req, res) => res.json(await sectors.getStarter()));
exports.saveStarter = wrap(async (req, res) => res.json(await sectors.saveStarter({
  enabled: req.body?.enabled,
  sectorKeys: req.body?.sectorKeys,
  newUserDays: req.body?.newUserDays,
  reason: req.body?.reason,
  adminId: req.user.id,
  req,
})));

exports.previewSectorInvite = wrap(async (req, res) => res.json(await sectors.previewSectorInvite({
  sectorKeys: req.body?.sectorKeys,
})));
exports.createSectorInvites = wrap(async (req, res) => {
  const result = await sectors.createSectorInvites({
    sectorKeys: req.body?.sectorKeys,
    emails: req.body?.emails || [],
    userIds: req.body?.userIds || [],
    expiresInDays: req.body?.expiresInDays,
    note: req.body?.note,
    adminId: req.user.id,
    req,
  });
  res.set('Cache-Control', 'no-store');
  return res.status(201).json(result);
});
exports.listSectorInvites = wrap(async (req, res) => res.json({
  invites: await sectors.listSectorInvites({ sectorKey: req.query.sector || null, status: req.query.status || null }),
}));
exports.revokeSectorInvite = wrap(async (req, res) => res.json(await sectors.revokeSectorInvite({
  inviteId: req.params.id, adminId: req.user.id, reason: req.body?.reason, req,
})));
exports.revokeSectorGrant = wrap(async (req, res) => res.json(await sectors.revokeSectorGrant({
  grantId: req.params.id, adminId: req.user.id, reason: req.body?.reason, req,
})));

/**
 * Control-state slice 2 (D-1239/D-1240): admin read of one user's Didit
 * summary + email-age flag for the two-admin review UI (slice 5 builds
 * the UI). Minimal visibility by construction: the summary service
 * returns only the allowed fields, never document numbers, national
 * identifiers, addresses, document images, or the full Didit payload.
 * The email-age flag is informational only and never blocks access.
 */
exports.getIdentitySummary = wrap(async (req, res) => {
  const userId = String(req.params.userId || '').trim();
  if (!userId) return res.status(400).json({ success: false, code: 'user_required', error: 'A user id is required.' });
  const { getDiditSummary, getEmailAgeFlag } = require('../services/access/identitySummary');
  const pool = require('../db');
  const { rows } = await pool.query(contactRead.encrypted?`SELECT id, ${contactRead.project(['email'])} FROM users WHERE id = $1 AND deleted_at IS NULL`:'SELECT email FROM users WHERE id = $1', [userId]);
  if (!rows?.length) return res.status(404).json({ success: false, code: 'user_not_found', error: 'User not found.' });
  const [didit, emailAge] = await Promise.all([
    getDiditSummary(pool, userId),
    getEmailAgeFlag(pool, contactRead.hydrate(rows[0],['email']).email || ''),
  ]);
  if (!didit) return res.status(404).json({ success: false, code: 'user_not_found', error: 'User not found.' });
  res.set('Cache-Control', 'no-store');
  return res.json({ didit, emailAge });
});

// ── Person-facing ───────────────────────────────────────────────────────
// Never exposes license data, the kill-switch name or bridge details: only
// the level and whether this person can use the feature.

function previewAs(req) {
  return req.get('X-OxSteed-Preview-As');
}

function clientRouteMap() {
  return FEATURES.filter((f) => f.clientRoutes.length).map((f) => ({
    key: f.key, routes: f.clientRoutes, allow: f.clientAllow || [],
  }));
}

function sectorRouteMap() {
  return SECTORS.filter((s) => !s.staffOnly && s.clientRoutes.length).map((s) => ({
    key: s.key, routes: s.clientRoutes, allow: s.clientAllow || [],
  }));
}

exports.myAccess = wrap(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const opts = { previewAs: previewAs(req) };
  const [features, sectorState] = await Promise.all([
    registry.resolveAll(req.user || null, opts),
    registry.resolveSectors(req.user || null, opts),
  ]);
  return res.json({
    features,
    routes: clientRouteMap(),
    sectors: sectorState.sectors,
    sectorRoutes: sectorRouteMap(),
    starter: sectorState.starter,
    previewAs: req.isAdmin ? registry.normalizePreview(previewAs(req)) : null,
  });
});


/**
 * GET /api/feature-access/areas — the Access page groups for this person
 * (invited, ready to use, apply). Guests get the public groups with sign-in
 * actions. Any failure answers with empty groups (fail closed), never with
 * an area the person may not see.
 */
exports.accessAreas = async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    return res.json(await accessAreas.listAccessAreas(req.user || null));
  } catch (err) {
    logger.warn?.('accessAreas: failed closed', { error: err.message });
    return res.status(503).json({
      signedIn: Boolean(req.user?.id), invited: [], ready: [], apply: [], claimed: [], unavailable: true,
    });
  }
};

exports.sectorStatus = wrap(async (req, res) => {
  const def = getSectorDefinition(req.params.key);
  if (!def || def.staffOnly) return res.status(404).json({ error: 'Not found' });
  res.set('Cache-Control', 'no-store');
  const decision = await registry.resolveSectorAccess(def.key, req.user || null, { previewAs: previewAs(req) });
  if (decision.reason === 'off') return res.status(404).json({ error: 'Not found' });
  return res.json({
    sector: def.key,
    level: decision.level,
    allowed: decision.allowed,
    reason: decision.reason,
    signedIn: Boolean(req.user?.id),
  });
});

exports.redeemSector = wrap(async (req, res) => res.json(await sectors.redeemSectorInvite({
  code: req.body?.code, user: req.user,
})));

exports.featureStatus = wrap(async (req, res) => {
  if (!getFeatureDefinition(req.params.key)) return res.status(404).json({ error: 'Not found' });
  res.set('Cache-Control', 'no-store');
  const decision = await registry.resolveAccess(req.params.key, req.user || null, { previewAs: previewAs(req) });
  if (decision.reason === 'off') return res.status(404).json({ error: 'Not found' });
  const request = decision.allowed ? null : await service.myRequestStatus(req.params.key, req.user?.id);
  return res.json({
    key: decision.key,
    level: decision.level,
    allowed: decision.allowed,
    reason: decision.reason,
    signedIn: Boolean(req.user?.id),
    request: request ? { status: request.status, createdAt: request.created_at } : null,
  });
});

exports.redeem = wrap(async (req, res) => res.json(await service.redeemInvite({
  key: req.params.key, code: req.body?.code, user: req.user,
})));

exports.requestInvite = wrap(async (req, res) => {
  const result = await service.requestInvite({ key: req.params.key, user: req.user, note: req.body?.note });
  return res.status(result.status === 'pending' ? 202 : 200).json(result);
});

// ── Country access (D-1554..D-1558) ─────────────────────────────────────
const countries = require('../services/access/countryAccessService');

exports.listCountryRules = wrap(async (req, res) => res.json({ features: await countries.listCountryRules() }));
exports.setCountryRule = wrap(async (req, res) => res.json(await countries.setFeatureCountries({
  key: req.params.key, countries: req.body?.countries, reason: req.body?.reason, adminId: req.user.id, req,
})));
exports.listCountryExceptions = wrap(async (req, res) => res.json({
  exceptions: await countries.listExceptions({ status: req.query.status || null, featureKey: req.query.feature || null }),
}));
exports.createCountryException = wrap(async (req, res) => res.status(201).json(await countries.createException({
  key: req.body?.featureKey,
  userId: req.body?.userId || null,
  email: req.body?.email || null,
  reason: req.body?.reason,
  expiresAt: req.body?.expiresAt || null,
  source: req.body?.grantId ? 'grant' : (req.body?.inviteId ? 'invite' : 'admin'),
  sourceId: req.body?.grantId || req.body?.inviteId || null,
  adminId: req.user.id,
  req,
})));
exports.approveCountryException = wrap(async (req, res) => res.json(await countries.approveException({
  id: req.params.id, adminId: req.user.id, note: req.body?.note, req,
})));
exports.rejectCountryException = wrap(async (req, res) => res.json(await countries.rejectException({
  id: req.params.id, adminId: req.user.id, reason: req.body?.reason, req,
})));
exports.revokeCountryException = wrap(async (req, res) => res.json(await countries.revokeException({
  id: req.params.id, adminId: req.user.id, reason: req.body?.reason, req,
})));
