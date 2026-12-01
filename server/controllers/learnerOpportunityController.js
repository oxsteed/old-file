'use strict';

// Group 16 Slice 8f (826-830): Find opportunities — readiness match
// (826), location filters (827), prerequisite gap display (828),
// opportunity shortlist (829), apply-later reminders (830).
//
// Owner-scoped throughout: a learner's filters, shortlist, and
// reminders are theirs, and an id in the path that belongs to
// someone else (or does not exist) is the same 404 as a missing
// one. The match and gaps derive live from stored learner facts on
// every read. No money moves anywhere in this slice: finding,
// shortlisting, and reminding are free. Reminders are in-app
// records only — nothing is sent anywhere (D-979).

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const opp = require('../services/learnerOpportunities');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPENING_ID_RE = /^\d+$/;

function notFound(message, code) {
  return new AppError(message, 404, code || 'not_found');
}

function cleanOptionalText(value, max) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text.length >= 1 && text.length <= max ? text : false;
}

function openingIdParam(req) {
  const raw = String(req.params.openingId || req.params.id || '');
  if (!OPENING_ID_RE.test(raw)) return null;
  return Number(raw);
}

// ── 826: Readiness match ──────────────────────────────────────────────
// D-975: the score derives live from stored learner facts; every open
// opening stays visible with its score and reasons.

async function listOpportunities(req, res, next) {
  try {
    const result = await opp.listMatchedOpenings(req.user.id, req.query || {});
    return res.json(result);
  } catch (err) {
    logger.error('Error listing learner opportunities', { error: err });
    return next(new AppError('Failed to list opportunities', 500, 'opportunities_failed'));
  }
}

// ── 828: Prerequisite gap display ─────────────────────────────────────
// D-977: gaps derive live from the same facts as the match. An opening
// that is not open is the same 404 as a missing one.

async function getOpportunity(req, res, next) {
  const openingId = openingIdParam(req);
  if (openingId === null) return next(notFound('Opportunity not found', 'opening_not_found'));
  try {
    const result = await opp.getMatchedOpening(req.user.id, openingId);
    if (!result) return next(notFound('Opportunity not found', 'opening_not_found'));
    return res.json(result);
  } catch (err) {
    logger.error('Error loading learner opportunity', { error: err });
    return next(new AppError('Failed to load opportunity', 500, 'opportunity_failed'));
  }
}

// ── 827: Location filters ─────────────────────────────────────────────
// D-976: one stored row per learner; the list defaults to it and
// query params override per request.

async function getOpportunityFilters(req, res, next) {
  try {
    const row = await opp.loadFilters(pool, req.user.id);
    return res.json({ filters: opp.serializeFilters(row) });
  } catch (err) {
    logger.error('Error loading opportunity filters', { error: err });
    return next(new AppError('Failed to load opportunity filters', 500, 'opportunity_filters_failed'));
  }
}

async function putOpportunityFilters(req, res, next) {
  const cleaned = opp.cleanFilters(req.body || {});
  if (cleaned === false) return validationFailed(res, 'filters are invalid');
  if (cleaned === null) return validationFailed(res, 'filters must be an object');
  try {
    const { rows } = await pool.query(
      `INSERT INTO learner_opportunity_filters (learner_id, country_code, region, city, workplace_types)
       VALUES ($1, $2, $3, $4, $5::text[])
       ON CONFLICT (learner_id) DO UPDATE
          SET country_code = EXCLUDED.country_code,
              region = EXCLUDED.region,
              city = EXCLUDED.city,
              workplace_types = EXCLUDED.workplace_types,
              updated_at = NOW()
       RETURNING *`,
      [req.user.id, cleaned.countryCode, cleaned.region, cleaned.city, cleaned.workplaceTypes],
    );
    return res.json({ filters: opp.serializeFilters(rows[0]) });
  } catch (err) {
    logger.error('Error saving opportunity filters', { error: err });
    return next(new AppError('Failed to save opportunity filters', 500, 'opportunity_filters_failed'));
  }
}

// ── 829: Opportunity shortlist ────────────────────────────────────────
// D-978: one row per learner and opening; only an open opening can
// be added. A shortlisted opening that later closes stays on the
// list flagged closed, derived from its current status.

async function listShortlist(req, res, next) {
  try {
    // Select the shortlist columns explicitly: s.* and o.* both carry
    // id/created_at, and the opening's would overwrite the shortlist
    // row's in the result object.
    const { rows } = await pool.query(
      `SELECT s.id AS shortlist_id, s.created_at AS shortlisted_at, o.*,
              CASE WHEN o.employer_type = 'platform' THEN 'OxSteed' ELSE b.business_name END AS employer_name
         FROM learner_opportunity_shortlist s
         JOIN career_openings o ON o.id = s.opening_id
         LEFT JOIN businesses b ON b.id = o.business_id
        WHERE s.learner_id = $1
        ORDER BY s.created_at DESC`,
      [req.user.id],
    );
    const readiness = await opp.loadReadiness(pool, req.user.id);
    const items = rows.map((row) => ({
      opening: opp.publicOpeningSummary(row),
      match: opp.scoreOpening(row, readiness),
      shortlistedAt: row.shortlisted_at,
    }));
    return res.json({ shortlist: items });
  } catch (err) {
    logger.error('Error listing opportunity shortlist', { error: err });
    return next(new AppError('Failed to list shortlist', 500, 'opportunity_shortlist_failed'));
  }
}

async function addShortlist(req, res, next) {
  const openingId = openingIdParam({ params: { openingId: req.body?.opening_id } });
  if (openingId === null) return validationFailed(res, 'opening_id must be a number');
  try {
    const open = await opp.loadOpenOpening(pool, openingId);
    if (!open) return next(notFound('Opportunity not found', 'opening_not_found'));
    const { rows } = await pool.query(
      `INSERT INTO learner_opportunity_shortlist (learner_id, opening_id)
       VALUES ($1, $2)
       ON CONFLICT (learner_id, opening_id) DO NOTHING
       RETURNING *`,
      [req.user.id, openingId],
    );
    let row = rows[0];
    let status = 201;
    if (!row) {
      const existing = await pool.query(
        `SELECT * FROM learner_opportunity_shortlist WHERE learner_id = $1 AND opening_id = $2`,
        [req.user.id, openingId],
      );
      row = existing.rows[0];
      status = 200;
    }
    const openingRow = await opp.loadOpeningRow(pool, openingId);
    const readiness = await opp.loadReadiness(pool, req.user.id);
    return res.status(status).json({
      shortlist: {
        opening: opp.publicOpeningSummary(openingRow),
        match: opp.scoreOpening(open, readiness),
        shortlistedAt: row.created_at,
      },
    });
  } catch (err) {
    logger.error('Error adding to opportunity shortlist', { error: err });
    return next(new AppError('Failed to add to shortlist', 500, 'opportunity_shortlist_failed'));
  }
}

async function removeShortlist(req, res, next) {
  const openingId = openingIdParam(req);
  if (openingId === null) return next(notFound('Shortlist entry not found', 'shortlist_not_found'));
  try {
    const { rowCount } = await pool.query(
      `DELETE FROM learner_opportunity_shortlist WHERE learner_id = $1 AND opening_id = $2`,
      [req.user.id, openingId],
    );
    if (!rowCount) return next(notFound('Shortlist entry not found', 'shortlist_not_found'));
    return res.json({ removed: true });
  } catch (err) {
    logger.error('Error removing from opportunity shortlist', { error: err });
    return next(new AppError('Failed to remove from shortlist', 500, 'opportunity_shortlist_failed'));
  }
}

// ── 830: Apply-later reminders ────────────────────────────────────────
// D-979: in-app records only, one open reminder per learner and
// opening, remind_at in the future. Due reminders surface in Learn;
// nothing is sent anywhere.

function serializeReminder(row, opening) {
  let status = row.status;
  if (row.status === 'pending' && opening && !opening.isOpen) status = 'opening_closed';
  else if (row.status === 'pending' && new Date(row.remind_at).getTime() <= Date.now()) status = 'due';
  return {
    id: String(row.id),
    opening,
    remindAt: row.remind_at,
    note: row.note || null,
    status,
    storedStatus: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listReminders(req, res, next) {
  try {
    // Select the reminder columns explicitly: r.* and o.* both carry
    // id/status/created_at, and the opening's would overwrite the
    // reminder row's in the result object.
    const { rows } = await pool.query(
      `SELECT r.id AS reminder_id, r.remind_at, r.note, r.status AS reminder_status,
              r.created_at AS reminder_created_at, r.updated_at AS reminder_updated_at, o.*,
              CASE WHEN o.employer_type = 'platform' THEN 'OxSteed' ELSE b.business_name END AS employer_name
         FROM learner_opportunity_reminders r
         JOIN career_openings o ON o.id = r.opening_id
         LEFT JOIN businesses b ON b.id = o.business_id
        WHERE r.learner_id = $1
        ORDER BY r.remind_at ASC`,
      [req.user.id],
    );
    return res.json({
      reminders: rows.map((row) => serializeReminder({
        id: row.reminder_id,
        remind_at: row.remind_at,
        note: row.note,
        status: row.reminder_status,
        created_at: row.reminder_created_at,
        updated_at: row.reminder_updated_at,
      }, opp.publicOpeningSummary(row))),
    });
  } catch (err) {
    logger.error('Error listing opportunity reminders', { error: err });
    return next(new AppError('Failed to list reminders', 500, 'opportunity_reminders_failed'));
  }
}

async function createReminder(req, res, next) {
  const openingId = openingIdParam({ params: { openingId: req.body?.opening_id } });
  if (openingId === null) return validationFailed(res, 'opening_id must be a number');
  const remindAt = req.body?.remind_at ? new Date(req.body.remind_at) : null;
  if (!remindAt || Number.isNaN(remindAt.getTime())) {
    return validationFailed(res, 'remind_at must be a date');
  }
  if (remindAt.getTime() <= Date.now()) {
    return validationFailed(res, 'remind_at must be in the future');
  }
  const note = cleanOptionalText(req.body?.note, 500);
  if (note === false) return validationFailed(res, 'note must be 1-500 characters');
  try {
    const open = await opp.loadOpenOpening(pool, openingId);
    if (!open) return next(notFound('Opportunity not found', 'opening_not_found'));
    const { rows } = await pool.query(
      `INSERT INTO learner_opportunity_reminders (learner_id, opening_id, remind_at, note)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.user.id, openingId, remindAt.toISOString(), note],
    );
    const openingRow = await opp.loadOpeningRow(pool, openingId);
    return res.status(201).json({
      reminder: serializeReminder(rows[0], opp.publicOpeningSummary(openingRow)),
    });
  } catch (err) {
    if (err?.code === '23505') {
      return res.status(409).json({
        error: 'You already have an open reminder for this opportunity',
        code: 'reminder_exists',
      });
    }
    logger.error('Error creating opportunity reminder', { error: err });
    return next(new AppError('Failed to create reminder', 500, 'opportunity_reminders_failed'));
  }
}

async function setReminderStatus(req, res, next, status) {
  const reminderId = String(req.params.id || '');
  if (!UUID_RE.test(reminderId)) return next(notFound('Reminder not found', 'reminder_not_found'));
  try {
    const { rows } = await pool.query(
      `UPDATE learner_opportunity_reminders
          SET status = $3, updated_at = NOW()
        WHERE id = $1 AND learner_id = $2 AND status = 'pending'
        RETURNING *`,
      [reminderId, req.user.id, status],
    );
    if (!rows[0]) {
      const existing = await pool.query(
        `SELECT id FROM learner_opportunity_reminders WHERE id = $1 AND learner_id = $2`,
        [reminderId, req.user.id],
      );
      if (!existing.rows[0]) return next(notFound('Reminder not found', 'reminder_not_found'));
      return res.status(409).json({
        error: 'This reminder is already closed',
        code: 'reminder_closed',
      });
    }
    const openingRow = await opp.loadOpeningRow(pool, rows[0].opening_id);
    return res.json({ reminder: serializeReminder(rows[0], opp.publicOpeningSummary(openingRow)) });
  } catch (err) {
    logger.error('Error updating opportunity reminder', { error: err });
    return next(new AppError('Failed to update reminder', 500, 'opportunity_reminders_failed'));
  }
}

async function doneReminder(req, res, next) {
  return setReminderStatus(req, res, next, 'done');
}

async function dismissReminder(req, res, next) {
  return setReminderStatus(req, res, next, 'dismissed');
}

module.exports = {
  listOpportunities,
  getOpportunity,
  getOpportunityFilters,
  putOpportunityFilters,
  listShortlist,
  addShortlist,
  removeShortlist,
  listReminders,
  createReminder,
  doneReminder,
  dismissReminder,
};
