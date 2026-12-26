'use strict';

// Group 16 Slice 8e (821-825): Record experience — verified skill
// record (821), work sample library (822), private draft portfolio
// (823), selective sharing (824), expiring portfolio link (825).
//
// Verify-first: no verified-skill record, work-sample, portfolio,
// share, or link model exists anywhere. What exists and is reused:
// learner_skill_assessments + learner_assessment_decisions (8d, the
// verified outcome source), learner_practice_submissions (8b, the
// work itself), learn_mentors + learner_mentor_matches (8c, the
// audience a share is usually granted to), and the booking
// status-token precedent (stored random token + expires_at +
// revoked_at, unknown/expired/revoked all read as the same 404).
// Nothing here moves money: recording and sharing experience is
// free, and no payment, payout, or rail is consulted on any path.
//
// Fail-closed scope (see fail_closed_money_and_scope): a draft
// portfolio is never visible to anyone but the owner (shares and
// links refuse a draft); a share or link shows only the items the
// learner selected at grant time; a skill item whose verification
// has since been lost is hidden from shared views and flagged for
// the owner; revoking a share or link closes the read immediately.

const { issueBearerToken, bearerTokenCandidates } = require('../security/bearerTokens');
const pool = require('../db');
const mentoring = require('./learnerMentoring');
const training = require('./learnerTraining');
const assessment = require('./learnerAssessment');

const VERIFIED_OUTCOMES = ['proficient', 'exemplary'];
const LINK_TTL_DAYS = 7;

// ── 821: Verified skill record ────────────────────────────────────────
// D-970: derived live, never stored — one row per skill from the
// latest decision on a decided assessment; verified iff the outcome
// is proficient or exemplary. An appeal overturn returns the
// assessment to requested, so derivation clears the record at once.

function serializeVerifiedSkill(row) {
  return {
    skillName: row.skill_name,
    verified: VERIFIED_OUTCOMES.includes(row.outcome),
    outcome: row.outcome,
    assessmentId: String(row.assessment_id),
    assessorId: String(row.assessor_id),
    assessorDisplayName: mentoring.displayName({
      first_name: row.assessor_first_name,
      last_name: row.assessor_last_name,
    }),
    decidedAt: row.decided_at,
  };
}

async function buildVerifiedSkills(client, learnerId) {
  const { rows } = await client.query(
    `SELECT DISTINCT ON (a.skill_name)
            a.skill_name, a.id AS assessment_id, a.assessor_id,
            au.first_name AS assessor_first_name,
            au.last_name AS assessor_last_name,
            d.outcome, d.created_at AS decided_at
       FROM learner_skill_assessments a
       JOIN learner_assessment_decisions d ON d.assessment_id = a.id
       JOIN users au ON au.id = a.assessor_id
      WHERE a.learner_id = $1 AND a.status = 'decided'
      ORDER BY a.skill_name, d.created_at DESC`,
    [learnerId],
  );
  return rows.map(serializeVerifiedSkill);
}

// G16-B17 (845): the batched form of buildVerifiedSkills. The roster
// reads one learner per row; loading each learner separately is one
// query per learner. One query for the whole roster, grouped in
// memory, keeps the roster's query count flat as members join.
async function buildVerifiedSkillsForLearners(client, learnerIds) {
  if (!learnerIds.length) return new Map();
  const { rows } = await client.query(
    `SELECT DISTINCT ON (a.learner_id, a.skill_name)
            a.learner_id, a.skill_name, a.id AS assessment_id, a.assessor_id,
            au.first_name AS assessor_first_name,
            au.last_name AS assessor_last_name,
            d.outcome, d.created_at AS decided_at
       FROM learner_skill_assessments a
       JOIN learner_assessment_decisions d ON d.assessment_id = a.id
       JOIN users au ON au.id = a.assessor_id
      WHERE a.learner_id = ANY($1) AND a.status = 'decided'
      ORDER BY a.learner_id, a.skill_name, d.created_at DESC`,
    [learnerIds],
  );
  const out = new Map();
  for (const row of rows) {
    const key = String(row.learner_id);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(serializeVerifiedSkill(row));
  }
  return out;
}

async function loadVerifiedSkill(client, learnerId, skillName) {
  const skills = await buildVerifiedSkills(client, learnerId);
  return skills.find((s) => s.skillName === skillName) || null;
}

// ── 822: Work sample library ──────────────────────────────────────────
// D-971: a work sample is a learner-curated pointer at one of their
// own practice submissions. The sample renders the submission's live
// body and link; the submission itself is never copied or moved.

function serializeWorkSample(row) {
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    submissionId: String(row.submission_id),
    title: row.title,
    caption: row.caption || null,
    submission: row.submission_id ? {
      id: String(row.submission_id),
      guideId: row.guide_id ? String(row.guide_id) : null,
      guideTitle: row.guide_title || null,
      body: row.body,
      linkUrl: row.link_url || null,
      version: Number(row.version),
      submittedAt: row.submitted_at,
    } : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function workSampleSelect() {
  return `SELECT w.*,
            s.guide_id, s.body, s.link_url, s.version, s.submitted_at,
            g.title AS guide_title
       FROM learner_work_samples w
       JOIN learner_practice_submissions s ON s.id = w.submission_id
       LEFT JOIN learn_guides g ON g.id = s.guide_id`;
}

async function loadOwnedWorkSample(client, learnerId, sampleId) {
  const { rows } = await client.query(
    `${workSampleSelect()} WHERE w.id = $1 AND w.learner_id = $2`,
    [sampleId, learnerId],
  );
  return rows[0] || null;
}

async function listWorkSamples(client, learnerId) {
  const { rows } = await client.query(
    `${workSampleSelect()} WHERE w.learner_id = $1 ORDER BY w.created_at DESC`,
    [learnerId],
  );
  return rows;
}

// ── 823: Private draft portfolio ──────────────────────────────────────
// D-972: one portfolio per learner, private by default, draft until
// the learner publishes it. Items are work samples or verified
// skills. A skill item must be currently verified when added; a
// later loss of verification hides the item from shared views and
// flags it for the owner.

function serializePortfolioItem(row, verifiedBySkill) {
  if (row.kind === 'work_sample') {
    return {
      id: String(row.id),
      kind: 'work_sample',
      position: Number(row.position),
      workSampleId: String(row.work_sample_id),
      title: row.sample_title || null,
      caption: row.sample_caption || null,
      guideTitle: row.guide_title || null,
      // G16-A23: selection is the learner's explicit grant, so shared
      // views carry the work itself, not only its title.
      body: row.submission_body || null,
      linkUrl: row.submission_link_url || null,
      createdAt: row.created_at,
    };
  }
  const verified = verifiedBySkill ? verifiedBySkill.get(row.skill_name) || null : null;
  return {
    id: String(row.id),
    kind: 'verified_skill',
    position: Number(row.position),
    skillName: row.skill_name,
    verified: verified ? verified.verified : false,
    outcome: verified ? verified.outcome : null,
    assessorDisplayName: verified ? verified.assessorDisplayName : null,
    decidedAt: verified ? verified.decidedAt : null,
    createdAt: row.created_at,
  };
}

async function loadPortfolioItems(client, portfolioId, verifiedBySkill) {
  const { rows } = await client.query(
    `SELECT i.*,
            w.title AS sample_title, w.caption AS sample_caption,
            s.body AS submission_body, s.link_url AS submission_link_url,
            g.title AS guide_title
       FROM learner_portfolio_items i
       LEFT JOIN learner_work_samples w ON w.id = i.work_sample_id
       LEFT JOIN learner_practice_submissions s ON s.id = w.submission_id
       LEFT JOIN learn_guides g ON g.id = s.guide_id
      WHERE i.portfolio_id = $1
      ORDER BY i.position ASC, i.created_at ASC`,
    [portfolioId],
  );
  return rows.map((row) => serializePortfolioItem(row, verifiedBySkill));
}

function serializePortfolio(row, items) {
  return {
    id: String(row.id),
    learnerId: String(row.learner_id),
    learnerDisplayName: row.learner_first_name !== undefined
      ? mentoring.displayName({ first_name: row.learner_first_name, last_name: row.learner_last_name })
      : null,
    title: row.title,
    summary: row.summary || null,
    status: row.status,
    // G16-B11: first-publish time; null for never-published portfolios.
    publishedAt: row.published_at || null,
    items: items || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function portfolioSelect() {
  return `SELECT p.*,
            u.first_name AS learner_first_name, u.last_name AS learner_last_name
       FROM learner_portfolios p
       JOIN users u ON u.id = p.learner_id`;
}

async function loadPortfolioForLearner(client, learnerId) {
  const { rows } = await client.query(
    `${portfolioSelect()} WHERE p.learner_id = $1`,
    [learnerId],
  );
  return rows[0] || null;
}

async function loadPortfolioById(client, portfolioId) {
  const { rows } = await client.query(
    `${portfolioSelect()} WHERE p.id = $1`,
    [portfolioId],
  );
  return rows[0] || null;
}

async function buildPortfolioView(client, portfolioRow, { forShared = false } = {}) {
  const verified = await buildVerifiedSkills(client, portfolioRow.learner_id);
  const verifiedBySkill = new Map(verified.map((v) => [v.skillName, v]));
  const items = await loadPortfolioItems(client, portfolioRow.id, verifiedBySkill);
  // A skill item whose verification has since been lost is hidden
  // from shared views (D-972) and flagged verified:false for the
  // owner instead of silently serving a claim that no longer stands.
  const visible = forShared ? items.filter((i) => !(i.kind === 'verified_skill' && !i.verified)) : items;
  return serializePortfolio(portfolioRow, visible);
}

// A selection is {workSampleIds: [uuid], skillNames: [string]}.
// It is valid only when every id names an item on this portfolio.
function cleanSelection(value, portfolioItems) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const sampleIds = Array.isArray(value.workSampleIds) ? value.workSampleIds : null;
  const skillNames = Array.isArray(value.skillNames) ? value.skillNames : null;
  if (sampleIds === null || skillNames === null) return false;
  const sampleSet = new Set(
    portfolioItems.filter((i) => i.kind === 'work_sample').map((i) => i.workSampleId),
  );
  const skillSet = new Set(
    portfolioItems.filter((i) => i.kind === 'verified_skill').map((i) => i.skillName),
  );
  const seenSamples = new Set();
  for (const id of sampleIds) {
    if (typeof id !== 'string' || !sampleSet.has(id) || seenSamples.has(id)) return false;
    seenSamples.add(id);
  }
  const seenSkills = new Set();
  for (const name of skillNames) {
    if (typeof name !== 'string' || !skillSet.has(name) || seenSkills.has(name)) return false;
    seenSkills.add(name);
  }
  // G16-A28: an empty grant shares nothing and must not be created.
  if (!seenSamples.size && !seenSkills.size) return false;
  return { workSampleIds: [...seenSamples], skillNames: [...seenSkills] };
}

function selectionFromRow(row) {
  const items = row.items && typeof row.items === 'object' ? row.items : {};
  return {
    workSampleIds: Array.isArray(items.workSampleIds) ? items.workSampleIds.map(String) : [],
    skillNames: Array.isArray(items.skillNames) ? items.skillNames.map(String) : [],
  };
}

// Keep only the items the grant selected (D-973/D-974): a share or
// link never shows an item the learner did not pick for it.
function filterItemsBySelection(items, selection) {
  const samples = new Set(selection.workSampleIds || []);
  const skills = new Set(selection.skillNames || []);
  return items.filter((item) => (
    (item.kind === 'work_sample' && samples.has(item.workSampleId))
    || (item.kind === 'verified_skill' && skills.has(item.skillName))
  ));
}

// ── 824: Selective sharing ────────────────────────────────────────────
// D-973: a share grants one named viewer the selected items of a
// published portfolio. One open share per (portfolio, viewer);
// revoking closes the read immediately.
//
// G16-A4 / D-1937: the eligible viewers are an approved mentor in the
// program (the same is_active + approved gate D-1301 puts on the
// directory) or the learner's assessor on any assessment. The gate
// lives here so the picker cannot be bypassed with a raw user id.
async function isEligibleShareViewer(client, learnerId, viewerId) {
  const { rows } = await client.query(
    `SELECT 1 FROM learn_mentors
      WHERE user_id = $1 AND is_active = TRUE AND approval_status = 'approved'
      UNION
     SELECT 1 FROM learner_skill_assessments
      WHERE learner_id = $2 AND assessor_id = $1`,
    [viewerId, learnerId],
  );
  return rows.length > 0;
}

function serializeShare(row) {
  return {
    id: String(row.id),
    portfolioId: String(row.portfolio_id),
    viewerId: String(row.viewer_id),
    viewerDisplayName: mentoring.displayName({ first_name: row.viewer_first_name, last_name: row.viewer_last_name }),
    items: selectionFromRow(row),
    createdBy: row.created_by ? String(row.created_by) : null,
    createdAt: row.created_at,
    revokedAt: row.revoked_at || null,
  };
}

function shareSelect() {
  return `SELECT s.*,
            u.first_name AS viewer_first_name, u.last_name AS viewer_last_name
       FROM learner_portfolio_shares s
       JOIN users u ON u.id = s.viewer_id`;
}

async function loadShare(client, shareId) {
  const { rows } = await client.query(
    `${shareSelect()} WHERE s.id = $1`,
    [shareId],
  );
  return rows[0] || null;
}

async function loadOpenShare(client, portfolioId, viewerId) {
  const { rows } = await client.query(
    `${shareSelect()} WHERE s.portfolio_id = $1 AND s.viewer_id = $2 AND s.revoked_at IS NULL`,
    [portfolioId, viewerId],
  );
  return rows[0] || null;
}

async function listSharesForPortfolio(client, portfolioId) {
  const { rows } = await client.query(
    `${shareSelect()} WHERE s.portfolio_id = $1 ORDER BY s.created_at DESC`,
    [portfolioId],
  );
  return rows;
}

async function listSharedPortfoliosForViewer(client, viewerId) {
  const { rows } = await client.query(
    `${portfolioSelect()}
       JOIN learner_portfolio_shares s ON s.portfolio_id = p.id
      WHERE s.viewer_id = $1 AND s.revoked_at IS NULL AND p.status = 'published'
      ORDER BY s.created_at DESC LIMIT 100`,
    [viewerId],
  );
  return rows;
}

// ── 825: Expiring portfolio link ──────────────────────────────────────
// D-974: a random token on a published portfolio with the same item
// selection, expiring 7 days after creation (the G-6/G-7 link rule).
// Expired, revoked, unknown, or draft-portfolio links read as the
// same 404 as a missing link.

function newLinkToken() {
  return issueBearerToken();
}

// D-2640: only the hash is stored, so the token serializes exactly
// once, at creation, when the caller passes the plaintext. List and
// revoke reads carry token: null plus tokenOnFile.
function serializeLink(row, plaintextToken = null) {
  return {
    id: String(row.id),
    portfolioId: String(row.portfolio_id),
    token: plaintextToken,
    tokenOnFile: true,
    items: selectionFromRow(row),
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at || null,
    createdAt: row.created_at,
  };
}

async function loadLinkByToken(client, token) {
  const { rows } = await client.query(
    `SELECT * FROM learner_portfolio_links WHERE token = ANY($1::text[])`,
    [bearerTokenCandidates(token)],
  );
  return rows[0] || null;
}

function linkIsLive(row) {
  if (!row) return false;
  if (row.revoked_at) return false;
  if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return false;
  return true;
}

async function loadLink(client, linkId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_portfolio_links WHERE id = $1`,
    [linkId],
  );
  return rows[0] || null;
}

async function listLinksForPortfolio(client, portfolioId) {
  const { rows } = await client.query(
    `SELECT * FROM learner_portfolio_links WHERE portfolio_id = $1 ORDER BY created_at DESC`,
    [portfolioId],
  );
  return rows;
}

module.exports = {
  LINK_TTL_DAYS,
  VERIFIED_OUTCOMES,
  buildVerifiedSkills,
  buildVerifiedSkillsForLearners,
  loadVerifiedSkill,
  serializeWorkSample,
  loadOwnedWorkSample,
  listWorkSamples,
  serializePortfolioItem,
  loadPortfolioItems,
  serializePortfolio,
  loadPortfolioForLearner,
  loadPortfolioById,
  buildPortfolioView,
  cleanSelection,
  selectionFromRow,
  filterItemsBySelection,
  isEligibleShareViewer,
  serializeShare,
  loadShare,
  loadOpenShare,
  listSharesForPortfolio,
  listSharedPortfoliosForViewer,
  newLinkToken,
  serializeLink,
  loadLinkByToken,
  linkIsLive,
  loadLink,
  listLinksForPortfolio,
  assessment,
  training,
  pool,
};
