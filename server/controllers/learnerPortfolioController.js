'use strict';

// Group 16 Slice 8e (821-825): Record experience — verified skill
// record (821), work sample library (822), private draft portfolio
// (823), selective sharing (824), expiring portfolio link (825).
//
// Owner-scoped throughout: a learner's records, samples, portfolio,
// shares, and links are theirs, and an id in the path that belongs
// to someone else (or does not exist) is the same 404 as a missing
// one. A draft portfolio is never visible to anyone but the owner
// (shares and links refuse a draft, 409). A share or link shows only
// the items the learner selected at grant time. No money moves
// anywhere in this slice: recording and sharing experience is free.

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const record = require('../services/learnerPortfolio');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function notFound(message, code) {
  return new AppError(message, 404, code || 'not_found');
}

function cleanText(value, min, max) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length >= min && text.length <= max ? text : null;
}

function cleanOptionalText(value, max) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') return false;
  const text = value.trim();
  return text.length >= 1 && text.length <= max ? text : false;
}

async function loadOwnPortfolioOr404(client, learnerId, { lock = false } = {}) {
  // G16-A22: grant creation and unpublish serialize on the portfolio row.
  if (lock) {
    await client.query(
      'SELECT id FROM learner_portfolios WHERE learner_id = $1 FOR UPDATE', [learnerId]);
  }
  const portfolio = await record.loadPortfolioForLearner(client, learnerId);
  if (!portfolio) throw notFound('Portfolio not found', 'portfolio_not_found');
  return portfolio;
}

// ── 821: Verified skill record ────────────────────────────────────────
// D-970: derived live from decided assessments; verified iff the
// outcome is proficient or exemplary.

async function getVerifiedSkills(req, res, next) {
  try {
    const skills = await record.buildVerifiedSkills(pool, req.user.id);
    return res.json({ skills });
  } catch (err) {
    logger.error('Error loading verified skills', { error: err });
    return next(new AppError('Failed to load verified skills', 500, 'verified_skills_failed'));
  }
}

// ── 822: Work sample library ──────────────────────────────────────────
// D-971: a work sample points at one of the learner's own practice
// submissions; the submission itself is never copied or moved.

async function listWorkSamples(req, res, next) {
  try {
    const rows = await record.listWorkSamples(pool, req.user.id);
    return res.json({ samples: rows.map(record.serializeWorkSample) });
  } catch (err) {
    logger.error('Error listing work samples', { error: err });
    return next(new AppError('Failed to list work samples', 500, 'work_samples_failed'));
  }
}

async function createWorkSample(req, res, next) {
  const submissionId = String(req.body?.submission_id || '');
  if (!UUID_RE.test(submissionId)) return validationFailed(res, 'submission_id must be a UUID');
  const title = cleanText(req.body?.title, 1, 100);
  if (!title) return validationFailed(res, 'title must be 1-100 characters');
  const caption = cleanOptionalText(req.body?.caption, 500);
  if (caption === false) return validationFailed(res, 'caption must be 1-500 characters');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const submission = await record.training.loadOwnedPracticeSubmission(client, req.user.id, submissionId);
    if (!submission) {
      await client.query('ROLLBACK');
      return next(notFound('Practice submission not found', 'practice_submission_not_found'));
    }
    const { rows } = await client.query(
      `INSERT INTO learner_work_samples (learner_id, submission_id, title, caption)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.user.id, submissionId, title, caption],
    );
    await client.query('COMMIT');
    const created = await record.loadOwnedWorkSample(pool, req.user.id, rows[0].id);
    return res.status(201).json({ sample: record.serializeWorkSample(created) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.code === '23505') {
      return res.status(409).json({
        error: 'This submission is already in your work sample library',
        code: 'sample_exists',
      });
    }
    logger.error('Error creating work sample', { error: err });
    return next(new AppError('Failed to create work sample', 500, 'work_sample_failed'));
  } finally {
    client.release();
  }
}

async function deleteWorkSample(req, res, next) {
  const sampleId = String(req.params.id || '');
  if (!UUID_RE.test(sampleId)) return next(notFound('Work sample not found', 'work_sample_not_found'));
  try {
    const { rowCount } = await pool.query(
      `DELETE FROM learner_work_samples WHERE id = $1 AND learner_id = $2`,
      [sampleId, req.user.id],
    );
    if (!rowCount) return next(notFound('Work sample not found', 'work_sample_not_found'));
    return res.json({ deleted: true });
  } catch (err) {
    logger.error('Error deleting work sample', { error: err });
    return next(new AppError('Failed to delete work sample', 500, 'work_sample_failed'));
  }
}

// ── 823: Private draft portfolio ──────────────────────────────────────
// D-972: one portfolio per learner, private by default, draft until
// the learner publishes it. A draft is never visible to anyone but
// the owner.

async function getPortfolio(req, res, next) {
  try {
    const portfolio = await record.loadPortfolioForLearner(pool, req.user.id);
    if (!portfolio) return res.json({ portfolio: null });
    const view = await record.buildPortfolioView(pool, portfolio);
    return res.json({ portfolio: view });
  } catch (err) {
    logger.error('Error loading portfolio', { error: err });
    return next(new AppError('Failed to load portfolio', 500, 'portfolio_failed'));
  }
}

async function createPortfolio(req, res, next) {
  const title = cleanText(req.body?.title, 1, 200);
  if (!title) return validationFailed(res, 'title must be 1-200 characters');
  const summary = cleanOptionalText(req.body?.summary, 2000);
  if (summary === false) return validationFailed(res, 'summary must be 1-2000 characters');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const existing = await record.loadPortfolioForLearner(client, req.user.id);
    if (existing) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'You already have a portfolio; update it instead',
        code: 'portfolio_exists',
        portfolioId: String(existing.id),
      });
    }
    const { rows } = await client.query(
      `INSERT INTO learner_portfolios (learner_id, title, summary)
       VALUES ($1, $2, $3) RETURNING *`,
      [req.user.id, title, summary],
    );
    await client.query('COMMIT');
    const created = await record.loadPortfolioById(pool, rows[0].id);
    const view = await record.buildPortfolioView(pool, created);
    return res.status(201).json({ portfolio: view });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err?.code === '23505') {
      const existing = await record.loadPortfolioForLearner(pool, req.user.id).catch(() => null);
      if (existing) {
        return res.status(409).json({
          error: 'You already have a portfolio; update it instead',
          code: 'portfolio_exists',
          portfolioId: String(existing.id),
        });
      }
    }
    logger.error('Error creating portfolio', { error: err });
    return next(new AppError('Failed to create portfolio', 500, 'portfolio_failed'));
  } finally {
    client.release();
  }
}

async function updatePortfolio(req, res, next) {
  const title = req.body?.title === undefined ? undefined : cleanText(req.body.title, 1, 200);
  const summary = req.body?.summary === undefined ? undefined : cleanOptionalText(req.body.summary, 2000);
  const status = req.body?.status === undefined ? undefined : req.body.status;
  if (title === null) return validationFailed(res, 'title must be 1-200 characters');
  if (summary === false) return validationFailed(res, 'summary must be 1-2000 characters');
  if (status !== undefined && !['draft', 'published'].includes(status)) {
    return validationFailed(res, 'status must be draft or published');
  }
  if (title === undefined && summary === undefined && status === undefined) {
    return validationFailed(res, 'nothing to update');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const portfolio = await loadOwnPortfolioOr404(client, req.user.id, { lock: true });
    const sets = [];
    const values = [portfolio.id];
    if (title !== undefined) { values.push(title); sets.push(`title = $${values.length}`); }
    if (summary !== undefined) { values.push(summary); sets.push(`summary = $${values.length}`); }
    if (status !== undefined) { values.push(status); sets.push(`status = $${values.length}`); }
    // G16-B11: published_at records the FIRST publish only; later
    // edits (including re-publishing) never move it.
    if (status === 'published') sets.push('published_at = COALESCE(published_at, NOW())');
    sets.push('updated_at = NOW()');
    await client.query(`UPDATE learner_portfolios SET ${sets.join(', ')} WHERE id = $1`, values);
    // G16-B1 / D-1936: a published-to-draft flip revokes every open
    // share and link in the same transaction, exactly like the
    // withdraw endpoint (D-997). A bare flip would silently resurrect
    // old shares on re-publish.
    let sharesRevoked = 0;
    let linksRevoked = 0;
    if (status === 'draft' && portfolio.status === 'published') {
      ({ rowCount: sharesRevoked } = await client.query(
        `UPDATE learner_portfolio_shares SET revoked_at = NOW()
          WHERE portfolio_id = $1 AND revoked_at IS NULL`,
        [portfolio.id],
      ));
      ({ rowCount: linksRevoked } = await client.query(
        `UPDATE learner_portfolio_links SET revoked_at = NOW()
          WHERE portfolio_id = $1 AND revoked_at IS NULL`,
        [portfolio.id],
      ));
    }
    await client.query('COMMIT');
    const updated = await record.loadPortfolioById(pool, portfolio.id);
    const view = await record.buildPortfolioView(pool, updated);
    return res.json({ portfolio: view, sharesRevoked, linksRevoked });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AppError) return next(err);
    logger.error('Error updating portfolio', { error: err });
    return next(new AppError('Failed to update portfolio', 500, 'portfolio_failed'));
  } finally {
    client.release();
  }
}

// ── 848: Portfolio withdrawal ──────────────────────────────────────────
// D-997: withdrawing a published portfolio returns it to draft and
// revokes every open share and link in the same transaction. Shared
// and public reads already refuse a draft portfolio, so withdrawal
// closes access immediately. Revocation is explicit: a bare status
// flip would silently resurrect old shares on re-publish. After a
// withdrawal the learner re-publishes and re-shares explicitly; the
// portfolio, its items, and its samples are never deleted.
async function withdrawPortfolio(req, res, next) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const portfolio = await loadOwnPortfolioOr404(client, req.user.id, { lock: true });
    if (portfolio.status !== 'published') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Only a published portfolio can be withdrawn',
        code: 'portfolio_not_published',
      });
    }
    await client.query(
      `UPDATE learner_portfolios SET status = 'draft', updated_at = NOW() WHERE id = $1`,
      [portfolio.id],
    );
    const { rowCount: sharesRevoked } = await client.query(
      `UPDATE learner_portfolio_shares SET revoked_at = NOW()
        WHERE portfolio_id = $1 AND revoked_at IS NULL`,
      [portfolio.id],
    );
    const { rowCount: linksRevoked } = await client.query(
      `UPDATE learner_portfolio_links SET revoked_at = NOW()
        WHERE portfolio_id = $1 AND revoked_at IS NULL`,
      [portfolio.id],
    );
    await client.query('COMMIT');
    const updated = await record.loadPortfolioById(pool, portfolio.id);
    const view = await record.buildPortfolioView(pool, updated);
    return res.json({ portfolio: view, sharesRevoked, linksRevoked });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AppError) return next(err);
    logger.error('Error withdrawing portfolio', { error: err });
    return next(new AppError('Failed to withdraw portfolio', 500, 'portfolio_failed'));
  } finally {
    client.release();
  }
}

async function listPortfolioItems(req, res, next) {
  try {
    const portfolio = await loadOwnPortfolioOr404(pool, req.user.id);
    const view = await record.buildPortfolioView(pool, portfolio);
    return res.json({ items: view.items });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error listing portfolio items', { error: err });
    return next(new AppError('Failed to list portfolio items', 500, 'portfolio_failed'));
  }
}

async function addPortfolioItem(req, res, next) {
  const kind = req.body?.kind;
  if (!['work_sample', 'verified_skill'].includes(kind)) {
    return validationFailed(res, 'kind must be work_sample or verified_skill');
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const portfolio = await loadOwnPortfolioOr404(client, req.user.id, { lock: true });
    let workSampleId = null;
    let skillName = null;
    if (kind === 'work_sample') {
      workSampleId = String(req.body?.work_sample_id || '');
      if (!UUID_RE.test(workSampleId)) {
        await client.query('ROLLBACK');
        return validationFailed(res, 'work_sample_id must be a UUID');
      }
      const sample = await record.loadOwnedWorkSample(client, req.user.id, workSampleId);
      if (!sample) {
        await client.query('ROLLBACK');
        return next(notFound('Work sample not found', 'work_sample_not_found'));
      }
    } else {
      skillName = cleanText(req.body?.skill_name, 1, 200);
      if (!skillName) {
        await client.query('ROLLBACK');
        return validationFailed(res, 'skill_name must be 1-200 characters');
      }
      const verified = await record.loadVerifiedSkill(client, req.user.id, skillName);
      if (!verified || !verified.verified) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'Only a currently verified skill can be added to the portfolio',
          code: 'skill_not_verified',
        });
      }
    }
    const { rows: [maxRow] } = await client.query(
      `SELECT COALESCE(MAX(position), -1) AS max_pos FROM learner_portfolio_items WHERE portfolio_id = $1`,
      [portfolio.id],
    );
    const { rows } = await client.query(
      `INSERT INTO learner_portfolio_items (portfolio_id, kind, work_sample_id, skill_name, position)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [portfolio.id, kind, workSampleId, skillName, Number(maxRow.max_pos) + 1],
    );
    await client.query('COMMIT');
    const view = await record.buildPortfolioView(pool, portfolio);
    const added = view.items.find((i) => i.id === String(rows[0].id));
    return res.status(201).json({ item: added });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AppError) return next(err);
    if (err?.code === '23505') {
      return res.status(409).json({
        error: 'This item is already in the portfolio',
        code: 'item_exists',
      });
    }
    logger.error('Error adding portfolio item', { error: err });
    return next(new AppError('Failed to add portfolio item', 500, 'portfolio_failed'));
  } finally {
    client.release();
  }
}

async function deletePortfolioItem(req, res, next) {
  const itemId = String(req.params.id || '');
  if (!UUID_RE.test(itemId)) return next(notFound('Portfolio item not found', 'portfolio_item_not_found'));
  try {
    const portfolio = await loadOwnPortfolioOr404(pool, req.user.id);
    const { rowCount } = await pool.query(
      `DELETE FROM learner_portfolio_items WHERE id = $1 AND portfolio_id = $2`,
      [itemId, portfolio.id],
    );
    if (!rowCount) return next(notFound('Portfolio item not found', 'portfolio_item_not_found'));
    return res.json({ deleted: true });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error deleting portfolio item', { error: err });
    return next(new AppError('Failed to delete portfolio item', 500, 'portfolio_failed'));
  }
}

// ── 824: Selective sharing ────────────────────────────────────────────
// D-973: a share grants one named viewer the selected items of a
// published portfolio. One open share per (portfolio, viewer).

async function listShares(req, res, next) {
  try {
    const portfolio = await loadOwnPortfolioOr404(pool, req.user.id);
    const rows = await record.listSharesForPortfolio(pool, portfolio.id);
    return res.json({ shares: rows.map(record.serializeShare) });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error listing portfolio shares', { error: err });
    return next(new AppError('Failed to list portfolio shares', 500, 'portfolio_share_failed'));
  }
}

async function createShare(req, res, next) {
  const viewerId = String(req.body?.viewer_id || '');
  if (!UUID_RE.test(viewerId)) return validationFailed(res, 'viewer_id must be a UUID');
  if (viewerId === req.user.id) return validationFailed(res, 'you cannot share your portfolio with yourself');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const portfolio = await loadOwnPortfolioOr404(client, req.user.id, { lock: true });
    if (portfolio.status !== 'published') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Publish the portfolio before sharing it',
        code: 'portfolio_draft',
      });
    }
    const { rows: [viewer] } = await client.query(
      `SELECT id FROM users WHERE id = $1`,
      [viewerId],
    );
    if (!viewer) {
      await client.query('ROLLBACK');
      return next(notFound('Viewer not found', 'viewer_not_found'));
    }
    // G16-A4 / D-1937: the viewer must be an approved mentor in the
    // program or the learner's assessor. The picker offers that set,
    // but the gate lives here: before this check any existing user id
    // could be handed a share.
    const eligible = await record.isEligibleShareViewer(client, req.user.id, viewerId);
    if (!eligible) {
      await client.query('ROLLBACK');
      return res.status(403).json({
        error: 'Shares go to approved mentors in the program or to your assessor',
        code: 'viewer_not_eligible',
      });
    }
    const view = await record.buildPortfolioView(client, portfolio);
    const selection = record.cleanSelection(req.body?.items, view.items);
    if (selection === false) {
      await client.query('ROLLBACK');
      return validationFailed(res, 'items must name work samples and verified skills on this portfolio');
    }
    const existing = await record.loadOpenShare(client, portfolio.id, viewerId);
    if (existing) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'This person already has an open share of the portfolio',
        code: 'share_exists',
        shareId: String(existing.id),
      });
    }
    const { rows } = await client.query(
      `INSERT INTO learner_portfolio_shares (portfolio_id, viewer_id, items, created_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [portfolio.id, viewerId, JSON.stringify(selection), req.user.id],
    );
    await client.query('COMMIT');
    const created = await record.loadShare(pool, rows[0].id);
    return res.status(201).json({ share: record.serializeShare(created) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AppError) return next(err);
    if (err?.code === '23505') {
      return res.status(409).json({
        error: 'This person already has an open share of the portfolio',
        code: 'share_exists',
      });
    }
    logger.error('Error creating portfolio share', { error: err });
    return next(new AppError('Failed to create portfolio share', 500, 'portfolio_share_failed'));
  } finally {
    client.release();
  }
}

async function revokeShare(req, res, next) {
  const shareId = String(req.params.id || '');
  if (!UUID_RE.test(shareId)) return next(notFound('Portfolio share not found', 'portfolio_share_not_found'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const portfolio = await loadOwnPortfolioOr404(client, req.user.id, { lock: true });
    const share = await record.loadShare(client, shareId);
    if (!share || String(share.portfolio_id) !== String(portfolio.id)) {
      await client.query('ROLLBACK');
      return next(notFound('Portfolio share not found', 'portfolio_share_not_found'));
    }
    if (share.revoked_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This share is already revoked', code: 'share_revoked' });
    }
    await client.query(
      `UPDATE learner_portfolio_shares SET revoked_at = NOW() WHERE id = $1`,
      [shareId],
    );
    await client.query('COMMIT');
    const revoked = await record.loadShare(pool, shareId);
    return res.json({ share: record.serializeShare(revoked) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AppError) return next(err);
    logger.error('Error revoking portfolio share', { error: err });
    return next(new AppError('Failed to revoke portfolio share', 500, 'portfolio_share_failed'));
  } finally {
    client.release();
  }
}

async function listSharedPortfolios(req, res, next) {
  try {
    const portfolios = await record.listSharedPortfoliosForViewer(pool, req.user.id);
    const out = [];
    for (const portfolio of portfolios) {
      const share = await record.loadOpenShare(pool, portfolio.id, req.user.id);
      if (!share) continue;
      const view = await record.buildPortfolioView(pool, portfolio, { forShared: true });
      const selection = record.selectionFromRow(share);
      view.items = record.filterItemsBySelection(view.items, selection);
      out.push({ ...view, shareId: String(share.id), sharedAt: share.created_at });
    }
    return res.json({ portfolios: out });
  } catch (err) {
    logger.error('Error listing shared portfolios', { error: err });
    return next(new AppError('Failed to list shared portfolios', 500, 'portfolio_share_failed'));
  }
}

async function getSharedPortfolio(req, res, next) {
  const portfolioId = String(req.params.portfolioId || '');
  if (!UUID_RE.test(portfolioId)) return next(notFound('Shared portfolio not found', 'shared_portfolio_not_found'));
  try {
    const share = await record.loadOpenShare(pool, portfolioId, req.user.id);
    if (!share) return next(notFound('Shared portfolio not found', 'shared_portfolio_not_found'));
    const portfolio = await record.loadPortfolioById(pool, portfolioId);
    if (!portfolio || portfolio.status !== 'published') {
      return next(notFound('Shared portfolio not found', 'shared_portfolio_not_found'));
    }
    const view = await record.buildPortfolioView(pool, portfolio, { forShared: true });
    const selection = record.selectionFromRow(share);
    view.items = record.filterItemsBySelection(view.items, selection);
    return res.json({ portfolio: { ...view, shareId: String(share.id), sharedAt: share.created_at } });
  } catch (err) {
    logger.error('Error loading shared portfolio', { error: err });
    return next(new AppError('Failed to load shared portfolio', 500, 'portfolio_share_failed'));
  }
}

// ── 825: Expiring portfolio link ──────────────────────────────────────
// D-974: a random token on a published portfolio with the same item
// selection, expiring 7 days after creation. Expired, revoked,
// unknown, or draft-portfolio links read as the same 404.

async function listLinks(req, res, next) {
  try {
    const portfolio = await loadOwnPortfolioOr404(pool, req.user.id);
    const rows = await record.listLinksForPortfolio(pool, portfolio.id);
    return res.json({ links: rows.map(record.serializeLink) });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    logger.error('Error listing portfolio links', { error: err });
    return next(new AppError('Failed to list portfolio links', 500, 'portfolio_link_failed'));
  }
}

async function createLink(req, res, next) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const portfolio = await loadOwnPortfolioOr404(client, req.user.id, { lock: true });
    if (portfolio.status !== 'published') {
      await client.query('ROLLBACK');
      return res.status(409).json({
        error: 'Publish the portfolio before creating a link to it',
        code: 'portfolio_draft',
      });
    }
    const view = await record.buildPortfolioView(client, portfolio);
    const selection = record.cleanSelection(req.body?.items, view.items);
    if (selection === false) {
      await client.query('ROLLBACK');
      return validationFailed(res, 'items must name work samples and verified skills on this portfolio');
    }
    const { token, stored: storedToken } = record.newLinkToken();
    const { rows } = await client.query(
      `INSERT INTO learner_portfolio_links (portfolio_id, token, items, created_by, expires_at)
       VALUES ($1, $2, $3, $4, NOW() + ($5 || ' days')::INTERVAL) RETURNING *`,
      [portfolio.id, storedToken, JSON.stringify(selection), req.user.id, String(record.LINK_TTL_DAYS)],
    );
    await client.query('COMMIT');
    const created = await record.loadLink(pool, rows[0].id);
    return res.status(201).json({ link: record.serializeLink(created, token) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AppError) return next(err);
    logger.error('Error creating portfolio link', { error: err });
    return next(new AppError('Failed to create portfolio link', 500, 'portfolio_link_failed'));
  } finally {
    client.release();
  }
}

async function revokeLink(req, res, next) {
  const linkId = String(req.params.id || '');
  if (!UUID_RE.test(linkId)) return next(notFound('Portfolio link not found', 'portfolio_link_not_found'));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const portfolio = await loadOwnPortfolioOr404(client, req.user.id, { lock: true });
    const link = await record.loadLink(client, linkId);
    if (!link || String(link.portfolio_id) !== String(portfolio.id)) {
      await client.query('ROLLBACK');
      return next(notFound('Portfolio link not found', 'portfolio_link_not_found'));
    }
    if (link.revoked_at) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This link is already revoked', code: 'link_revoked' });
    }
    await client.query(
      `UPDATE learner_portfolio_links SET revoked_at = NOW() WHERE id = $1`,
      [linkId],
    );
    await client.query('COMMIT');
    const revoked = await record.loadLink(pool, linkId);
    return res.json({ link: record.serializeLink(revoked) });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err instanceof AppError) return next(err);
    logger.error('Error revoking portfolio link', { error: err });
    return next(new AppError('Failed to revoke portfolio link', 500, 'portfolio_link_failed'));
  } finally {
    client.release();
  }
}

async function getPublicPortfolio(req, res, next) {
  const token = String(req.params.token || '');
  if (!/^[0-9a-f]{64}$/i.test(token)) {
    return next(notFound('Portfolio link not found', 'portfolio_link_not_found'));
  }
  try {
    const link = await record.loadLinkByToken(pool, token);
    if (!record.linkIsLive(link)) {
      return next(notFound('Portfolio link not found', 'portfolio_link_not_found'));
    }
    const portfolio = await record.loadPortfolioById(pool, link.portfolio_id);
    if (!portfolio || portfolio.status !== 'published') {
      return next(notFound('Portfolio link not found', 'portfolio_link_not_found'));
    }
    const view = await record.buildPortfolioView(pool, portfolio, { forShared: true });
    const selection = record.selectionFromRow(link);
    view.items = record.filterItemsBySelection(view.items, selection);
    return res.json({ portfolio: view, expiresAt: link.expires_at });
  } catch (err) {
    logger.error('Error loading public portfolio', { error: err });
    return next(new AppError('Failed to load portfolio', 500, 'portfolio_link_failed'));
  }
}

module.exports = {
  getVerifiedSkills,
  listWorkSamples,
  createWorkSample,
  deleteWorkSample,
  getPortfolio,
  createPortfolio,
  updatePortfolio,
  withdrawPortfolio,
  listPortfolioItems,
  addPortfolioItem,
  deletePortfolioItem,
  listShares,
  createShare,
  revokeShare,
  listSharedPortfolios,
  getSharedPortfolio,
  listLinks,
  createLink,
  revokeLink,
  getPublicPortfolio,
};
