'use strict';

// Group 16 Slice 8c (811-815): Get mentoring — mentor profiles and
// matching (811), consent (812), sessions (813), feedback (814),
// reassignment (815).
//
// Owner-scoped throughout: a learner's data is theirs, a mentor's
// profile is theirs, and an id in the path that belongs to someone
// else (or does not exist) is the same 404 as a missing one. A mentor
// sees a learner's data only through a granted consent (812); every
// mentor read goes through the consent check in the service. No money
// moves anywhere in this slice: mentoring sessions are free.

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const learner = require('../services/learnerPath');
const mentoring = require('../services/learnerMentoring');

function validationFailed(res, message) {
  return res.status(400).json({ error: message, code: 'validation_failed' });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function cleanStringList(value) {
  if (!Array.isArray(value)) return null;
  const seen = new Set();
  const out = [];
  for (const item of value) {
    if (typeof item !== 'string') return false;
    const trimmed = item.trim();
    if (!trimmed) return false;
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

// ── 811: Mentor matching ────────────────────────────────────────────
// D-893: a mentor is a stored, self-declared profile (learn_mentors),
// one per user. Matching is derived from stored facts — shared skills
// with the learner's baseline 'learning' skills and shared categories
// with the learner's goal category — shown as counts and lists, never
// a score. No approval workflow is invented: any user may opt in as a
// mentor. Skills are keyed by the guide `skills` vocabulary (D-885);
// recording a name no guide teaches is allowed, exactly as the
// baseline allows it, and it simply matches nothing.

async function putMyMentorProfile(req, res, next) {
  const body = req.body || {};
  try {
    const existing = await mentoring.loadMentorProfile(pool, req.user.id);
    const current = existing
      ? {
          bio: existing.bio,
          skills: existing.skills,
          categories: existing.categories,
          languages: existing.languages,
          is_active: existing.is_active,
        }
      : { bio: null, skills: [], categories: [], languages: ['en'], is_active: true };
    const updates = { ...current };

    if (body.bio !== undefined) {
      if (body.bio === null) {
        updates.bio = null;
      } else if (typeof body.bio === 'string' && body.bio.trim().length >= 1 && body.bio.trim().length <= 1000) {
        updates.bio = body.bio.trim();
      } else {
        return validationFailed(res, 'bio must be 1-1000 characters or null');
      }
    }
    if (body.skills !== undefined) {
      const skills = cleanStringList(body.skills);
      if (skills === false || skills === null || skills.length > 50
        || skills.some((s) => s.length > 200)) {
        return validationFailed(res, 'skills must be a list of up to 50 skill names of 200 characters or fewer');
      }
      updates.skills = skills;
    }
    if (body.categories !== undefined) {
      const categories = cleanStringList(body.categories);
      if (categories === false || categories === null || categories.length > 20) {
        return validationFailed(res, 'categories must be a list of up to 20 categories');
      }
      const guides = await learner.loadPublishedGuides(pool);
      const known = new Set(learner.guideCategories(guides));
      const unknown = categories.filter((c) => !known.has(c));
      if (unknown.length) {
        return validationFailed(res, `unknown guide categories: ${unknown.join(', ')}`);
      }
      updates.categories = categories;
    }
    if (body.languages !== undefined) {
      const languages = cleanStringList(body.languages);
      if (languages === false || languages === null || languages.length < 1
        || languages.some((l) => !mentoring.SUPPORTED_LANGUAGES.has(l))) {
        return validationFailed(res, 'languages must be a non-empty list of supported language codes');
      }
      updates.languages = languages;
    }
    if (body.is_active !== undefined) {
      if (typeof body.is_active !== 'boolean') {
        return validationFailed(res, 'is_active must be a boolean');
      }
      updates.is_active = body.is_active;
    }

    const { rows } = await pool.query(
      `INSERT INTO learn_mentors (user_id, bio, skills, categories, languages, is_active)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id) DO UPDATE SET
         bio = EXCLUDED.bio,
         skills = EXCLUDED.skills,
         categories = EXCLUDED.categories,
         languages = EXCLUDED.languages,
         is_active = EXCLUDED.is_active,
         updated_at = NOW()
       RETURNING *`,
      [req.user.id, updates.bio, updates.skills, updates.categories, updates.languages, updates.is_active],
    );
    const { rows: named } = await pool.query(
      `SELECT m.*, u.first_name, u.last_name FROM learn_mentors m
        JOIN users u ON u.id = m.user_id WHERE m.id = $1`,
      [rows[0].id],
    );
    return res.json({ mentor: mentoring.serializeMentorProfile(named[0]) });
  } catch (err) {
    logger.error('Error saving mentor profile', { error: err });
    return next(new AppError('Failed to save mentor profile', 500, 'mentor_profile_failed'));
  }
}

async function getMyMentorProfile(req, res, next) {
  try {
    const row = await mentoring.loadMentorProfile(pool, req.user.id);
    if (!row) {
      return next(new AppError('Mentor profile not found', 404, 'mentor_profile_not_found'));
    }
    return res.json({ mentor: mentoring.serializeMentorProfile(row) });
  } catch (err) {
    logger.error('Error loading mentor profile', { error: err });
    return next(new AppError('Failed to load mentor profile', 500, 'mentor_profile_failed'));
  }
}

async function listMentors(req, res, next) {
  const filters = {
    skill: typeof req.query.skill === 'string' && req.query.skill.trim() ? req.query.skill.trim() : null,
    category: typeof req.query.category === 'string' && req.query.category.trim() ? req.query.category.trim() : null,
    language: typeof req.query.language === 'string' && req.query.language.trim() ? req.query.language.trim() : null,
  };
  try {
    const rows = await mentoring.listActiveMentors(pool, req.user.id, filters);
    return res.json({ mentors: rows.map(mentoring.serializeMentorProfile) });
  } catch (err) {
    logger.error('Error listing mentors', { error: err });
    return next(new AppError('Failed to list mentors', 500, 'mentors_failed'));
  }
}

async function getSuggestedMentors(req, res, next) {
  try {
    const mentors = await mentoring.suggestMentors(pool, req.user.id);
    return res.json({ mentors });
  } catch (err) {
    logger.error('Error suggesting mentors', { error: err });
    return next(new AppError('Failed to suggest mentors', 500, 'mentors_failed'));
  }
}

async function getMentor(req, res, next) {
  const mentorId = String(req.params.mentorId || '');
  if (!UUID_RE.test(mentorId)) {
    return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
  }
  try {
    const row = await mentoring.loadActiveMentor(pool, mentorId);
    if (!row) {
      return next(new AppError('Mentor not found', 404, 'mentor_not_found'));
    }
    return res.json({ mentor: mentoring.serializeMentorProfile(row) });
  } catch (err) {
    logger.error('Error loading mentor', { error: err });
    return next(new AppError('Failed to load mentor', 500, 'mentor_failed'));
  }
}

module.exports = {
  putMyMentorProfile,
  getMyMentorProfile,
  listMentors,
  getSuggestedMentors,
  getMentor,
};
