const {userContactRead:contactRead}=require('../security/userContactRead');
const submitterContact=[{alias:'u',prefix:'submitter',fields:{email:'submitter_email'},deleted:'null'}];
const productContact=[{alias:'u',prefix:'creator',fields:{email:'created_by_email'},deleted:'null'}];
const videoContacts=[{alias:'u',prefix:'submitter',fields:{email:'submitted_by_email'},deleted:'null'},{alias:'d',prefix:'decider',fields:{email:'decided_by_email'},deleted:'null'}];
const flagContacts=[{alias:'u',prefix:'flagger',fields:{email:'flagged_by_email'},deleted:'null'},{alias:'d',prefix:'decider',fields:{email:'decided_by_email'},deleted:'null'}];
/**
 * learnController.js
 * Endpoints for Learn Mode: guide completions + XP + UGC submissions.
 */

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const { reviewPage, reviewPageResult } = require('../utils/learnReviewPagination');
const { withTransaction } = require('../utils/transaction');
const { normalizeSubmittedVideoUrl, lockVideoIdentity } = require('../utils/learnVideoIdentity');
const { lockGuides, publishReviewedVideo, reviewVideoSubmission, reviewVideoFlag, enqueueLearnReviewNotice } = require('../services/learnVideoIntegrityService');
const { processLearnVideoReviewAlerts } = require('../services/learnVideoReviewAlerts');
const { moderationLabels } = require('../utils/learnReviewCopy');
const moderatedMessage = req => (moderationLabels[req.user?.preferred_language] || moderationLabels.en).videoModerated;
const { tagGuideWithAI, tagGuideInBackground, LEARN_CATEGORIES } = require('../services/learnTagging');
const { unmetPrerequisites } = require('../services/learnerPath');

// ── Constants ─────────────────────────────────────────────────────────────────

const XP_BY_DIFFICULTY = { Easy: 10, Medium: 25, Hard: 50 };
const VALID_DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const IOS_SUBMISSION_CATEGORIES = [
  'plumbing', 'electrical', 'carpentry', 'hvac', 'painting', 'car-care',
  'landscaping', 'maintenance', 'management', 'customer', 'helper',
  'logistics', 'consulting', 'tool-rental', 'franchise', 'life',
];

// Single source of truth for guide IDs/categories across web + API.
// This file is also used to generate the iOS Learn catalog.
const LearnGuidesData = require('../data/learnGuides.json');
const GUIDES = Array.isArray(LearnGuidesData?.guides) ? LearnGuidesData.guides : [];

const KNOWN_GUIDE_IDS = new Set(GUIDES.map((g) => String(g.id)));
const GUIDE_CATEGORY = Object.fromEntries(GUIDES.map((g) => [String(g.id), String(g.category)]));
const VALID_CATEGORIES = [...new Set(GUIDES.map((g) => String(g.category)))];

// Invert: category → [guide_ids]
const GUIDES_BY_CATEGORY = {};
for (const [id, cat] of Object.entries(GUIDE_CATEGORY)) {
  if (!GUIDES_BY_CATEGORY[cat]) GUIDES_BY_CATEGORY[cat] = [];
  GUIDES_BY_CATEGORY[cat].push(id);
}

// ── Guide catalog ─────────────────────────────────────────────────────────────

// Map a learn_guides DB row to the public guide shape.
function dbRowToGuide(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    difficulty: row.difficulty,
    minutes: row.minutes,
    featured: !!row.featured,
    intro: row.intro,
    steps: Array.isArray(row.steps) ? row.steps : [],
    skills: Array.isArray(row.skills) ? row.skills : [],
    tools: Array.isArray(row.tools) ? row.tools : [],
    xp: row.xp,
    video_url: row.video_url || null,
    video_provider: row.video_provider || null,
  };
}

/**
 * GET /api/learn/guides
 * Public — no auth required.
 * Returns the Learn guide catalog so web + native stay in sync.
 * Reads published guides from learn_guides; falls back to the bundled
 * JSON catalog if the table is missing or empty (fail open).
 *
 * D-1294 (17): ?lang=<es|fr|ht|ar> overlays the stored human translation
 * for each guide that has one (title, intro, steps, skills) and reports
 * contentLanguage + translationAvailable per guide. A guide with no
 * translation row reads as English with translationAvailable false;
 * nothing is ever machine-translated here.
 */
exports.getGuides = async (req, res) => {
  const langParam = String(req.query?.lang || '').trim().toLowerCase().split(/[-_]/)[0];
  const lang = ['es', 'fr', 'ht', 'ar'].includes(langParam) ? langParam : 'en';
  try {
    const { rows } = await pool.query(
      `SELECT id, title, category, difficulty, minutes, featured, intro,
              steps, skills, tools, xp, video_url, video_provider
         FROM learn_guides
        WHERE status = 'published'
        ORDER BY featured DESC, created_at ASC`
    );
    if (rows.length) {
      const pending = await pendingVideoGuideIds(pool, rows.map((r) => r.id));
      const playlists = await getGuideVideos(
        rows.map((r) => r.id), req.user?.id || null
      );
      let translations = new Map();
      if (lang !== 'en') {
        try {
          const { loadGuideTranslations } = require('../services/learnerPath');
          translations = await loadGuideTranslations(pool, rows.map((r) => String(r.id)), lang);
        } catch (_) {
          translations = new Map();
        }
      }
      return res.json({
        guides: rows.map((r) => {
          const guide = dbRowToGuide(r);
          const t = translations.get(String(r.id));
          const localized = t
            ? {
                ...guide,
                title: t.title,
                intro: t.intro ?? guide.intro,
                steps: Array.isArray(t.steps) ? t.steps.map(String) : guide.steps,
                skills: Array.isArray(t.skills) && t.skills.length ? t.skills.map(String) : guide.skills,
              }
            : guide;
          return {
            ...localized,
            contentLanguage: t ? lang : 'en',
            translationAvailable: lang === 'en' || !!t,
            video_pending: pending.has(r.id),
            videos: withPinnedVideo(guide, playlists[r.id] || []),
          };
        }),
      });
    }
  } catch (_) {
    // Table missing — fall through to the JSON catalog.
  }
  // D-2384 (805): the JSON fallback is English-only; say so per guide
  // instead of omitting the fields the DB path always sends.
  res.json({
    guides: GUIDES.map((g) => ({
      ...g,
      contentLanguage: 'en',
      translationAvailable: lang === 'en',
    })),
  });
};

// ── Public stats ──────────────────────────────────────────────────────────────

/**
 * GET /api/learn/stats
 * Public — no auth required.
 * Returns per-guide completion and view counts for social-proof display.
 * Fails open on missing tables (guide_view_events may not exist yet).
 */
exports.getGuideStats = async (req, res, next) => {
  try {
    const { rows: completionRows } = await pool.query(
      `SELECT guide_id, COUNT(*)::int AS completion_count
       FROM user_guide_completions
       GROUP BY guide_id`,
    );

    // guide_view_events may not exist yet — fail open
    let viewRows = [];
    try {
      ({ rows: viewRows } = await pool.query(
        `SELECT guide_id, COUNT(*)::int AS view_count
         FROM guide_view_events
         GROUP BY guide_id`,
      ));
    } catch (_) { /* table absent — views default to 0 */ }

    const stats = {};
    completionRows.forEach((r) => {
      stats[r.guide_id] = { completions: r.completion_count, views: 0 };
    });
    viewRows.forEach((r) => {
      if (!stats[r.guide_id]) stats[r.guide_id] = { completions: 0, views: 0 };
      stats[r.guide_id].views = r.view_count;
    });

    res.json({ stats });
  } catch (err) {
    next(new AppError('Failed to fetch guide stats', 500, 'fetch_stats_failed', { cause: err }));
  }
};

/**
 * POST /api/learn/views
 * Body: { guide_id }
 * Anonymous-friendly — records a guide view. Always returns 200 so the
 * client fire-and-forget call never surfaces an error to the user.
 * Unknown guide_ids are silently ignored.
 */
exports.recordView = async (req, res) => {
  const { guide_id } = req.body;
  if (!guide_id || !KNOWN_GUIDE_IDS.has(String(guide_id))) {
    return res.json({ success: true });
  }
  const userId = req.user?.id ?? null;
  // Fire-and-forget — guide_view_events may not exist yet
  pool.query(
    `INSERT INTO guide_view_events (guide_id, user_id) VALUES ($1, $2)`,
    [guide_id, userId],
  ).catch(() => {});
  res.json({ success: true });
};

// ── Completions ────────────────────────────────────────────────────────────────

/**
 * GET /api/learn/completions
 * Returns the authenticated user's completed guide IDs + total XP.
 */
exports.getCompletions = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT guide_id, completed_at
       FROM user_guide_completions
       WHERE user_id = $1
       ORDER BY completed_at DESC`,
      [req.user.id],
    );
    res.json({ completions: rows });
  } catch (err) {
    next(new AppError('Failed to fetch completions', 500, 'fetch_completions_failed', { cause: err }));
  }
};

// ── Workforce programs (PR #804 G-24) ───────────────────────────────────────
// A program is a named bundle of one guide category (migration
// 20261119093003). Enrollment is the program -> enrollment -> completion
// record the join_workforce intent links to. Completion is derived, never
// self-declared: an enrollment completes when every guide in the program's
// category is complete. Titles/descriptions are localized client-side by
// slug, so the API carries no user-visible program copy. Guide submission
// stays gated on helper/consultant capabilities; enrollment grants no
// authoring authority.

async function programProgress(client, userId, program) {
  const guideIds = GUIDES_BY_CATEGORY[program.category] || [];
  const total = guideIds.length;
  let completed = 0;
  if (total) {
    const { rows } = await client.query(
      `SELECT COUNT(*)::int AS n FROM user_guide_completions
        WHERE user_id = $1 AND guide_id = ANY($2)`,
      [userId, guideIds],
    );
    completed = rows[0]?.n || 0;
  }
  return { total, completed };
}

function publicProgram(row, progress) {
  return {
    slug: row.slug,
    category: row.category,
    totalGuides: progress.total,
    completedGuides: progress.completed,
    isActive: row.is_active === true,
  };
}

async function listPrograms(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT id, slug, category, is_active FROM learn_programs WHERE is_active = TRUE ORDER BY slug`,
    );
    const userId = req.user?.id || null;
    // D-999 (850): the learner's enrollment state rides on the program
    // list so the UI can show an exited program and offer re-enroll.
    // A program with no enrollment carries enrollmentStatus null.
    let enrollmentByProgram = new Map();
    if (userId) {
      const { rows: enrollments } = await pool.query(
        `SELECT program_id, status FROM learn_enrollments WHERE user_id = $1`,
        [userId],
      );
      enrollmentByProgram = new Map(enrollments.map((e) => [String(e.program_id), e.status]));
    }
    const programs = [];
    for (const row of rows) {
      const progress = userId ? await programProgress(pool, userId, row) : { total: (GUIDES_BY_CATEGORY[row.category] || []).length, completed: 0 };
      programs.push({
        ...publicProgram(row, progress),
        enrollmentStatus: enrollmentByProgram.get(String(row.id)) || null,
      });
    }
    return res.json({ programs });
  } catch (err) {
    return next(new AppError('Failed to list programs', 500, 'list_programs_failed', { cause: err }));
  }
}

async function enrollInProgram(req, res, next) {
  try {
    const slug = String(req.params.slug || '').slice(0, 80);
    const { rows: programs } = await pool.query(
      `SELECT id, slug, category, is_active FROM learn_programs WHERE slug = $1 AND is_active = TRUE`,
      [slug],
    );
    if (!programs.length) return next(new AppError('Program not found', 404, 'program_not_found'));
    const program = programs[0];
    const { rows } = await pool.query(
      `INSERT INTO learn_enrollments (user_id, program_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, program_id) DO NOTHING
       RETURNING *`,
      [req.user.id, program.id],
    );
    let enrollment = rows[0] || null;
    if (!enrollment) {
      const existing = await pool.query(
        `SELECT * FROM learn_enrollments WHERE user_id = $1 AND program_id = $2`,
        [req.user.id, program.id],
      );
      enrollment = existing.rows[0];
    }
    // D-999 (850): re-enrolling after a program exit flips the same
    // row back to enrolled with a fresh enrolled_at and clears the
    // exit stamp; the exit history stays in learner_program_exits.
    // A completed enrollment is untouched: completion is one-way.
    if (enrollment && enrollment.status === 'exited') {
      const { rows: reopened } = await pool.query(
        `UPDATE learn_enrollments
            SET status = 'enrolled', enrolled_at = NOW(), exited_at = NULL, updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [enrollment.id],
      );
      enrollment = reopened[0];
    }
    const progress = await programProgress(pool, req.user.id, program);
    // The workforce intent is consumed when the enrollment exists: the
    // handoff from signup to a program is complete.
    try {
      const signupIntent = require('../services/access/signupIntent');
      await signupIntent.consumeIntent(req.user.id, 'join_workforce');
    } catch (_consumeErr) { /* consumption never fails enrollment */ }
    return res.status(rows.length ? 201 : 200).json({
      enrollment: {
        id: String(enrollment.id),
        programSlug: program.slug,
        category: program.category,
        status: enrollment.status,
        enrolledAt: enrollment.enrolled_at,
        completedAt: enrollment.completed_at,
        // D-999 (850): the exit stamp rides the enrollment so the UI
        // can show when a program was exited (null while enrolled).
        exitedAt: enrollment.exited_at || null,
        totalGuides: progress.total,
        completedGuides: progress.completed,
      },
    });
  } catch (err) {
    return next(new AppError('Failed to enroll', 500, 'enroll_failed', { cause: err }));
  }
}

async function listMyEnrollments(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT e.*, p.slug, p.category
         FROM learn_enrollments e
         JOIN learn_programs p ON p.id = e.program_id
        WHERE e.user_id = $1
        ORDER BY e.enrolled_at DESC`,
      [req.user.id],
    );
    const enrollments = [];
    for (const row of rows) {
      const progress = await programProgress(pool, req.user.id, { category: row.category });
      enrollments.push({
        id: String(row.id),
        programSlug: row.slug,
        category: row.category,
        status: row.status,
        enrolledAt: row.enrolled_at,
        completedAt: row.completed_at,
        exitedAt: row.exited_at || null,
        totalGuides: progress.total,
        completedGuides: progress.completed,
      });
    }
    return res.json({ enrollments });
  } catch (err) {
    return next(new AppError('Failed to list enrollments', 500, 'list_enrollments_failed', { cause: err }));
  }
}

// The program handlers are plain functions above; export them so the
// learn router can mount them. (A missing export here throws at router
// load time, which takes the whole /api/learn router down.)
exports.listPrograms = listPrograms;
exports.enrollInProgram = enrollInProgram;
exports.listMyEnrollments = listMyEnrollments;

// Completes every enrolled (not yet completed) enrollment whose program
// category matches the just-completed guide, once all guides in that
// category are complete. Runs inside recordCompletion's transaction.
async function maybeCompleteEnrollments(client, userId, guideId) {
  const category = GUIDE_CATEGORY[guideId];
  if (!category) return;
  const guideIds = GUIDES_BY_CATEGORY[category] || [];
  if (!guideIds.length) return;
  try {
    await client.query('SAVEPOINT sp_program_complete');
    const { rows: done } = await client.query(
      `SELECT guide_id FROM user_guide_completions
        WHERE user_id = $1 AND guide_id = ANY($2)`,
      [userId, guideIds],
    );
    if (done.length >= guideIds.length) {
      await client.query(
        `UPDATE learn_enrollments e
            SET status = 'completed', completed_at = NOW(), updated_at = NOW()
          WHERE e.user_id = $1 AND e.status = 'enrolled'
            AND EXISTS (SELECT 1 FROM learn_programs p WHERE p.id = e.program_id AND p.category = $2)`,
        [userId, category],
      );
    }
    await client.query('RELEASE SAVEPOINT sp_program_complete');
  } catch (_err) {
    await client.query('ROLLBACK TO SAVEPOINT sp_program_complete').catch(() => {});
  }
}

/**
 * POST /api/learn/completions
 * Body: { guide_id, difficulty }
 * Records a guide completion and awards XP to the user's pulse score.
 * Idempotent — duplicate calls return 200 without re-awarding XP.
 */
exports.recordCompletion = async (req, res, next) => {
  const { guide_id } = req.body;

  if (!guide_id || typeof guide_id !== 'string') {
    return next(new AppError('guide_id is required', 400, 'validation_failed'));
  }
  // G16-A19/A27: completion validates against published learn_guides
  // (admin/UGC guides included), JSON catalog only as fallback when the
  // table is absent/empty. XP/difficulty/category derive from the guide
  // row, never the request body.
  let guide = null;
  try {
    const { rows } = await pool.query(
      `SELECT id, category, difficulty, xp FROM learn_guides WHERE id = $1 AND status = 'published'`,
      [guide_id]);
    if (rows[0]) guide = rows[0];
    else {
      const { rows: anyRows } = await pool.query(`SELECT 1 FROM learn_guides WHERE status = 'published' LIMIT 1`);
      if (anyRows.length) return next(new AppError('Unknown guide_id', 400, 'unknown_guide'));
    }
  } catch (_) { /* table absent: JSON fallback below */ }
  if (!guide) {
    const jsonGuide = GUIDES.find((g) => String(g.id) === guide_id);
    if (!jsonGuide) return next(new AppError('Unknown guide_id', 400, 'unknown_guide'));
    guide = { id: guide_id, category: jsonGuide.category, difficulty: jsonGuide.difficulty, xp: jsonGuide.xp };
  }
  const difficulty = VALID_DIFFICULTIES.includes(guide.difficulty) ? guide.difficulty : 'Easy';
  const xp = Number.isFinite(Number(guide.xp)) && Number(guide.xp) > 0
    ? Math.round(Number(guide.xp)) : (XP_BY_DIFFICULTY[difficulty] ?? 10);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Group 16 Slice 8a (804): a lesson whose prerequisites are unmet
    // cannot be completed. An already-recorded completion stays
    // idempotent — the gate only applies to a first completion.
    const { rows: alreadyDone } = await client.query(
      `SELECT 1 FROM user_guide_completions WHERE user_id = $1 AND guide_id = $2`,
      [req.user.id, guide_id],
    );
    if (!alreadyDone.length) {
      const unmet = await unmetPrerequisites(client, req.user.id, guide_id);
      if (unmet.length) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'Complete the prerequisites first',
          code: 'prerequisites_unmet',
          unmetPrerequisites: unmet,
        });
      }
    }

    // Idempotent insert — ignore on conflict
    const result = await client.query(
      `INSERT INTO user_guide_completions (user_id, guide_id)
       VALUES ($1, $2)
       ON CONFLICT (user_id, guide_id) DO NOTHING
       RETURNING id`,
      [req.user.id, guide_id],
    );

    const isNew = result.rows.length > 0;

    let badgeAwarded = null;

    if (isNew) {
      // Award XP to pulse score (learn_guide category).
      // IMPORTANT: a failed statement aborts the ENTIRE Postgres transaction, so
      // a bare `.catch(() => {})` does NOT "fail open" — the subsequent COMMIT is
      // silently turned into a ROLLBACK and the completion above is discarded.
      // Guard each optional write with a SAVEPOINT so a missing/failing table
      // rolls back only that statement and the completion still commits.
      try {
        await client.query('SAVEPOINT sp_pulse');
        await client.query(
          `INSERT INTO pulse_score_events
                 (user_id, event_type, source, source_id, xp_awarded, metadata)
           VALUES ($1, 'learn_guide_completion', 'learn', $2, $3, $4)
           ON CONFLICT DO NOTHING`,
          [
            req.user.id,
            guide_id,
            xp,
            JSON.stringify({ guide_id, difficulty: difficulty || 'Easy' }),
          ],
        );
        await client.query('RELEASE SAVEPOINT sp_pulse');
      } catch (_xpErr) {
        // Pulse table missing or insert failed — undo just this statement.
        await client.query('ROLLBACK TO SAVEPOINT sp_pulse').catch(() => {});
      }

      // Check for category badge — all guides in the category now complete?
      const category = guide.category || GUIDE_CATEGORY[guide_id];
      let categoryGuides = category ? GUIDES_BY_CATEGORY[category] : null;
      try {
        await client.query('SAVEPOINT sp_cat_guides');
        const { rows: catRows } = await client.query(
          `SELECT id FROM learn_guides WHERE status = 'published' AND category = $1`, [category]);
        await client.query('RELEASE SAVEPOINT sp_cat_guides');
        if (catRows.length) categoryGuides = catRows.map((r) => String(r.id));
      } catch (_) {
        await client.query('ROLLBACK TO SAVEPOINT sp_cat_guides').catch(() => {});
      }
      if (categoryGuides) {
        const { rows: completedRows } = await client.query(
          `SELECT guide_id FROM user_guide_completions
           WHERE user_id = $1 AND guide_id = ANY($2)`,
          [req.user.id, categoryGuides],
        );
        if (completedRows.length === categoryGuides.length) {
          // All guides in this category done — award badge (savepoint-guarded).
          try {
            await client.query('SAVEPOINT sp_badge');
            await client.query(
              `INSERT INTO skill_badges (user_id, category)
               VALUES ($1, $2)
               ON CONFLICT DO NOTHING`,
              [req.user.id, category],
            );
            await client.query('RELEASE SAVEPOINT sp_badge');
            badgeAwarded = category;
          } catch (_badgeErr) {
            await client.query('ROLLBACK TO SAVEPOINT sp_badge').catch(() => {});
          }
        }
      }

      // G-24: finishing the last guide in a program's category completes
      // any open enrollment in that program (derived, never self-declared).
      await maybeCompleteEnrollments(client, req.user.id, guide_id);
    }

    await client.query('COMMIT');
    res.json({
      success: true,
      xp_awarded: isNew ? xp : 0,
      already_completed: !isNew,
      badge_awarded: badgeAwarded,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    next(new AppError('Failed to record completion', 500, 'record_completion_failed', { cause: err }));
  } finally {
    client.release();
  }
};

// ── UGC Submissions ───────────────────────────────────────────────────────────

/**
 * POST /api/learn/submissions
 * Authenticated Helpers or Consultants submit a guide for review.
 */
exports.submitGuide = async (req, res, next) => {
  const {
    title, category, difficulty, estimated_minutes,
    intro, summary, steps, skills, tools, media_urls, video_url, license_note,
  } = req.body;
  const submissionIntro = intro || summary;
  const estimatedMinutes = Number.isInteger(estimated_minutes)
    ? estimated_minutes
    : Math.min(1440, Math.max(5, (Array.isArray(steps) ? steps.length : 2) * 3));
  const categoryAllowed = VALID_CATEGORIES.includes(category) || IOS_SUBMISSION_CATEGORIES.includes(category);
  const normalizedSkills = Array.isArray(skills) && skills.length > 0
    ? skills
    : [category].filter(Boolean);

  // Validate required fields
  if (!title?.trim())             return next(new AppError('Title is required', 400, 'validation_failed'));
  if (!categoryAllowed)
    return next(new AppError('Invalid category', 400, 'validation_failed'));
  if (!VALID_DIFFICULTIES.includes(difficulty))
    return next(new AppError('Difficulty must be Easy, Medium, or Hard', 400, 'validation_failed'));
  if (!Number.isInteger(estimatedMinutes) || estimatedMinutes < 1 || estimatedMinutes > 1440)
    return next(new AppError('estimated_minutes must be 1–1440', 400, 'validation_failed'));
  if (!submissionIntro?.trim())   return next(new AppError('Intro is required', 400, 'validation_failed'));
  if (!Array.isArray(steps) || steps.length < 2)
    return next(new AppError('At least 2 steps are required', 400, 'validation_failed'));
  if (!Array.isArray(normalizedSkills) || normalizedSkills.length < 1)
    return next(new AppError('At least 1 skill is required', 400, 'validation_failed'));

  // Sanitize
  const cleanSteps  = steps.map(String).filter(Boolean).slice(0, 20);
  const cleanSkills = normalizedSkills.map(String).filter(Boolean).slice(0, 10);
  const cleanTools  = Array.isArray(tools)
    ? tools.slice(0, 12).map((t) => (typeof t === 'string' ? {
        name: t.slice(0, 120),
        buy_url: null,
        rent_url: null,
      } : {
        name: String(t.name || '').slice(0, 120),
        buy_url: t.buy_url ? String(t.buy_url).slice(0, 300) : null,
        rent_url: t.rent_url ? String(t.rent_url).slice(0, 300) : null,
      }))
    : null;
  const mediaNote = Array.isArray(media_urls) && media_urls.length
    ? `Media: ${media_urls.map(String).slice(0, 10).join(', ')}`
    : null;
  const finalLicenseNote = [license_note, mediaNote].filter(Boolean).join('\n').slice(0, 1000) || null;

  try {
    const { rows } = await pool.query(
      `INSERT INTO guide_submissions
         (user_id, title, category, difficulty, estimated_minutes,
          intro, steps, skills, tools, video_url, license_note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id, submitted_at`,
      [
        req.user.id,
        title.trim().slice(0, 200),
        category,
        difficulty,
        estimatedMinutes,
        submissionIntro.trim().slice(0, 2000),
        JSON.stringify(cleanSteps),
        JSON.stringify(cleanSkills),
        cleanTools ? JSON.stringify(cleanTools) : null,
        video_url ? String(video_url).slice(0, 500) : null,
        finalLicenseNote,
      ],
    );

    res.status(201).json({ ok: true, success: true, submission: rows[0] });
  } catch (err) {
    next(new AppError('Failed to submit guide', 500, 'submit_guide_failed', { cause: err }));
  }
};

/**
 * GET /api/learn/submissions/mine
 * Returns the caller's own submissions.
 */
exports.getMySubmissions = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, title, category, difficulty, status, reviewer_note, submitted_at, updated_at
       FROM guide_submissions
       WHERE user_id = $1
       ORDER BY submitted_at DESC`,
      [req.user.id],
    );
    res.json({ submissions: rows });
  } catch (err) {
    next(new AppError('Failed to fetch submissions', 500, 'fetch_submissions_failed', { cause: err }));
  }
};

// ── Admin ──────────────────────────────────────────────────────────────────────

/**
 * GET /api/admin/learn/submissions
 * Admin/super-admin view of all submissions.
 */
exports.adminListSubmissions = async (req, res, next) => {
  const status = req.query.status || 'pending';
  const limit  = Math.min(parseInt(req.query.limit, 10) || 50, 100);
  const offset = parseInt(req.query.offset, 10) || 0;

  const validStatuses = ['pending', 'approved', 'rejected', 'all'];
  if (!validStatuses.includes(status)) {
    return next(new AppError('Invalid status filter', 400, 'validation_failed'));
  }

  try {
    const whereClause = status === 'all' ? '' : 'WHERE gs.status = $1';
    const params      = status === 'all' ? [limit, offset] : [status, limit, offset];
    const limitIdx    = status === 'all' ? 1 : 2;

    const { rows } = await pool.query(
      `SELECT
         gs.id, gs.title, gs.category, gs.difficulty,
         gs.estimated_minutes, gs.status, gs.submitted_at, gs.updated_at,
         gs.reviewer_note,
         u.first_name || ' ' || u.last_name AS submitter_name,
         ${contactRead.projectJoined(submitterContact)},
         rv.first_name || ' ' || rv.last_name AS reviewer_name
       FROM guide_submissions gs
       JOIN users u  ON u.id  = gs.user_id
       LEFT JOIN users rv ON rv.id = gs.reviewer_id
       ${whereClause}
       ORDER BY gs.submitted_at DESC
       LIMIT $${limitIdx} OFFSET $${limitIdx + 1}`,
      params,
    );

    const { rows: countRows } = await pool.query(
      `SELECT COUNT(*) FROM guide_submissions gs ${whereClause}`,
      status === 'all' ? [] : [status],
    );

    res.json({ submissions: rows.map(row=>contactRead.hydrateJoined(row,submitterContact)), total: parseInt(countRows[0].count, 10), limit, offset });
  } catch (err) {
    next(new AppError('Failed to fetch submissions', 500, 'fetch_submissions_failed', { cause: err }));
  }
};

/**
 * GET /api/admin/learn/submissions/:id
 * Full detail of a single submission.
 */
exports.adminGetSubmission = async (req, res, next) => {
  const { id } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT gs.*,
         u.first_name || ' ' || u.last_name AS submitter_name,
         ${contactRead.projectJoined(submitterContact)},
         u.profile_photo_url AS submitter_photo
       FROM guide_submissions gs
       JOIN users u ON u.id = gs.user_id
       WHERE gs.id = $1`,
      [id],
    );
    if (!rows.length) return next(new AppError('Submission not found', 404, 'not_found'));
    res.json({ submission: contactRead.hydrateJoined(rows[0],submitterContact) });
  } catch (err) {
    next(new AppError('Failed to fetch submission', 500, 'fetch_submission_failed', { cause: err }));
  }
};

/**
 * PATCH /api/admin/learn/submissions/:id
 * Body: { action: 'approve'|'reject', reviewer_note? }
 */
exports.adminReviewSubmission = async (req, res, next) => {
  const { id } = req.params;
  const { action, reviewer_note } = req.body;

  if (!['approve', 'reject'].includes(action)) {
    return next(new AppError("action must be 'approve' or 'reject'", 400, 'validation_failed'));
  }

  const status = action === 'approve' ? 'approved' : 'rejected';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: subRows } = await client.query(
      `SELECT id, title, category, difficulty, estimated_minutes, intro,
              steps, skills, tools, video_url
         FROM guide_submissions WHERE id = $1`,
      [id]
    );
    if (!subRows.length) {
      await client.query('ROLLBACK');
      return next(new AppError('Submission not found', 404, 'not_found'));
    }
    const sub = subRows[0];

    const { rows } = await client.query(
      `UPDATE guide_submissions
       SET status = $1, reviewer_id = $2, reviewed_at = NOW(),
           reviewer_note = $3
       WHERE id = $4
       RETURNING id, status`,
      [status, req.user.id, reviewer_note?.trim() || null, id],
    );

    // On approval, also publish the guide to the catalog. Savepoint-guarded:
    // a publish failure never breaks the approval itself.
    let publishedGuideId = null;
    if (status === 'approved') {
      try {
        await client.query('SAVEPOINT sp_publish');
        publishedGuideId = await publishSubmissionAsGuide(client, sub);
        await client.query('RELEASE SAVEPOINT sp_publish');
      } catch (_pubErr) {
        await client.query('ROLLBACK TO SAVEPOINT sp_publish').catch(() => {});
      }
    }

    await client.query('COMMIT');
    if (publishedGuideId) tagGuideInBackground(publishedGuideId);
    res.json({ success: true, submission: rows[0], published_guide_id: publishedGuideId });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(new AppError('Failed to review submission', 500, 'review_failed', { cause: err }));
  } finally {
    client.release();
  }
};

/**
 * Publish an approved UGC submission into the learn_guides catalog.
 * Generates a URL-safe id from the title, uniquifying on collision.
 * Returns the new guide id, or null when the catalog table is absent.
 */
async function publishSubmissionAsGuide(client, sub) {
  const base = String(sub.title || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'guide';
  let guideId = base;
  for (let n = 2; ; n += 1) {
    const { rows } = await client.query('SELECT 1 FROM learn_guides WHERE id = $1', [guideId]);
    if (!rows.length) break;
    guideId = `${base}-${n}`;
    if (n > 99) throw new Error('could not uniquify guide id');
  }
  const skills = Array.isArray(sub.skills) ? sub.skills.map(String).slice(0, 20) : [];
  const videoUrl = sub.video_url ? String(sub.video_url).slice(0, 500) : null;
  const { rows } = await client.query(
    `INSERT INTO learn_guides
       (id, title, category, difficulty, minutes, featured, intro, steps,
        skills, tools, xp, video_url, video_provider, status)
     VALUES ($1,$2,$3,$4,$5,FALSE,$6,$7::jsonb,$8,$9::jsonb,$10,$11,$12,'published')
     RETURNING id`,
    [
      guideId,
      String(sub.title).slice(0, 300),
      String(sub.category).slice(0, 50),
      sub.difficulty,
      sub.estimated_minutes,
      sub.intro ? String(sub.intro).slice(0, 4000) : null,
      JSON.stringify(Array.isArray(sub.steps) ? sub.steps.slice(0, 40) : []),
      skills,
      JSON.stringify(Array.isArray(sub.tools) ? sub.tools.slice(0, 20) : []),
      XP_BY_DIFFICULTY[sub.difficulty] ?? 10,
      videoUrl,
      detectVideoProvider(videoUrl),
    ]
  );
  return rows[0]?.id || null;
}

function detectVideoProvider(url) {
  if (!url) return null;
  const u = url.toLowerCase();
  if (u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
  if (u.includes('vimeo.com')) return 'vimeo';
  return 'embed';
}

// ── Badges ─────────────────────────────────────────────────────────────────────

/**
 * GET /api/learn/badges
 * Returns the authenticated user's earned skill badges.
 * Fails open if skill_badges table is absent (migration 284 not yet applied).
 */
exports.getBadges = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT category, awarded_at FROM skill_badges WHERE user_id = $1 ORDER BY awarded_at DESC`,
      [req.user.id],
    );
    res.json({ badges: rows });
  } catch (err) {
    // Table may not exist yet — return empty array so the client degrades gracefully
    res.json({ badges: [] });
  }
};

// ── Product link overrides ────────────────────────────────────────────────────
// Admin manages rows in learn_product_links; the iOS app overlays them on the
// hardcoded LearnGuideCatalog at startup. No app update required to change a URL.

const VALID_LINK_TYPES = ['amazon_affiliate', 'own_inventory', 'partner', 'rental'];

/**
 * GET /api/learn/product-links
 * Public — no auth. Returns all active overrides.
 * The iOS app calls this on every refresh; returns [] gracefully if table absent.
 */
exports.getProductLinks = async (_req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, guide_id, tool_name, link_type, buy_url, rent_url, affiliate_tag, is_active
       FROM learn_product_links
       WHERE is_active = TRUE
       ORDER BY guide_id NULLS LAST, LOWER(tool_name)`,
    );
    res.json({ products: rows });
  } catch (_err) {
    // Migration not yet applied — fail open so the app uses its hardcoded catalog
    res.json({ products: [] });
  }
};

/**
 * GET /api/admin/learn/product-links
 * Admin — returns all rows (active + inactive) with audit fields.
 */
exports.adminListProductLinks = async (req, res, next) => {
  try {
    const { guide_id, link_type, is_active } = req.query;
    const conditions = [];
    const values = [];

    if (guide_id)  { values.push(guide_id);  conditions.push(`guide_id = $${values.length}`); }
    if (link_type) { values.push(link_type); conditions.push(`link_type = $${values.length}`); }
    if (is_active !== undefined) {
      values.push(is_active === 'true');
      conditions.push(`is_active = $${values.length}`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT l.*, ${contactRead.projectJoined(productContact)}
       FROM learn_product_links l
       LEFT JOIN users u ON u.id = l.created_by
       ${where}
       ORDER BY l.guide_id NULLS LAST, LOWER(l.tool_name), l.created_at DESC`,
      values,
    );
    res.json({ products: rows.map(row=>contactRead.hydrateJoined(row,productContact)) });
  } catch (err) {
    next(new AppError('Failed to list product links', 500, 'list_failed', { cause: err }));
  }
};

/**
 * POST /api/admin/learn/product-links
 * Admin — create a new product link override.
 */
exports.adminCreateProductLink = async (req, res, next) => {
  try {
    const { guide_id, tool_name, link_type, buy_url, rent_url, affiliate_tag, is_active } = req.body;

    if (!tool_name?.trim()) return next(new AppError('tool_name is required', 400, 'validation'));
    if (!VALID_LINK_TYPES.includes(link_type)) {
      return next(new AppError(`link_type must be one of: ${VALID_LINK_TYPES.join(', ')}`, 400, 'validation'));
    }

    // Enforce no-cloaking compliance for Amazon links
    if (link_type === 'amazon_affiliate' && buy_url) {
      if (!/^https?:\/\/(www\.)?amazon\.(com|ca|co\.uk|com\.au|de|fr|it|es|co\.jp)/i.test(buy_url)) {
        return next(new AppError(
          'Amazon affiliate links must go directly to an amazon.com domain. No redirects or URL shorteners are allowed per Amazon Associates policy.',
          400, 'compliance_violation',
        ));
      }
    }

    const { rows } = await pool.query(
      `INSERT INTO learn_product_links
         (guide_id, tool_name, link_type, buy_url, rent_url, affiliate_tag, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        guide_id?.trim() || null,
        tool_name.trim(),
        link_type,
        buy_url?.trim() || null,
        rent_url?.trim() || null,
        affiliate_tag?.trim() || null,
        is_active !== false,
        req.user.id,
      ],
    );
    res.status(201).json({ product: rows[0] });
  } catch (err) {
    next(new AppError('Failed to create product link', 500, 'create_failed', { cause: err }));
  }
};

/**
 * PUT /api/admin/learn/product-links/:id
 * Admin — update any field. Partial updates supported.
 */
exports.adminUpdateProductLink = async (req, res, next) => {
  try {
    const { id } = req.params;
    const allowed = ['guide_id', 'tool_name', 'link_type', 'buy_url', 'rent_url', 'affiliate_tag', 'is_active'];
    const updates = [];
    const values = [];

    for (const field of allowed) {
      if (field in req.body) {
        values.push(field === 'guide_id' && req.body[field] === '' ? null : req.body[field]);
        updates.push(`${field} = $${values.length}`);
      }
    }

    if (!updates.length) return next(new AppError('No fields to update', 400, 'validation'));

    // Enforce compliance if buy_url or link_type is being changed
    const newLinkType = req.body.link_type;
    const newBuyUrl   = req.body.buy_url;
    if ((newLinkType === 'amazon_affiliate' || (!newLinkType)) && newBuyUrl) {
      // Fetch current link_type if not in body
      const { rows: cur } = await pool.query('SELECT link_type FROM learn_product_links WHERE id=$1', [id]);
      const effectiveType = newLinkType || cur[0]?.link_type;
      if (effectiveType === 'amazon_affiliate' &&
          !/^https?:\/\/(www\.)?amazon\.(com|ca|co\.uk|com\.au|de|fr|it|es|co\.jp)/i.test(newBuyUrl)) {
        return next(new AppError(
          'Amazon affiliate links must go directly to an amazon.com domain.',
          400, 'compliance_violation',
        ));
      }
    }

    values.push(id);
    const { rows } = await pool.query(
      `UPDATE learn_product_links SET ${updates.join(', ')}, updated_at = NOW()
       WHERE id = $${values.length} RETURNING *`,
      values,
    );
    if (!rows.length) return next(new AppError('Product link not found', 404, 'not_found'));
    res.json({ product: rows[0] });
  } catch (err) {
    next(new AppError('Failed to update product link', 500, 'update_failed', { cause: err }));
  }
};

/**
 * DELETE /api/admin/learn/product-links/:id
 * Admin — soft-delete by default (sets is_active = false).
 * Pass ?permanent=true to hard-delete.
 */
exports.adminDeleteProductLink = async (req, res, next) => {
  try {
    const { id } = req.params;
    const permanent = req.query.permanent === 'true';

    if (permanent) {
      const { rowCount } = await pool.query('DELETE FROM learn_product_links WHERE id = $1', [id]);
      if (!rowCount) return next(new AppError('Product link not found', 404, 'not_found'));
      return res.json({ success: true, deleted: true });
    }

    const { rows } = await pool.query(
      `UPDATE learn_product_links SET is_active = FALSE, updated_at = NOW()
       WHERE id = $1 RETURNING id, tool_name, is_active`,
      [id],
    );
    if (!rows.length) return next(new AppError('Product link not found', 404, 'not_found'));
    res.json({ success: true, product: rows[0] });
  } catch (err) {
    next(new AppError('Failed to delete product link', 500, 'delete_failed', { cause: err }));
  }
};

// ── Admin guide catalog CRUD ──────────────────────────────────────────────────

const GUIDE_ID_RE = /^[a-z0-9-]+$/;
const GUIDE_COLUMNS = `id, title, category, difficulty, minutes, featured, intro,
  steps, skills, tools, xp, video_url, video_provider, status, created_at, updated_at`;

function validateGuideBody(body, { requireId = true } = {}) {
  const errors = [];
  if (requireId && !GUIDE_ID_RE.test(String(body.id || ''))) {
    errors.push('id must match /^[a-z0-9-]+$/');
  }
  if (body.title !== undefined && !String(body.title).trim()) errors.push('title is required');
  if (body.category !== undefined && !String(body.category).trim()) errors.push('category is required');
  if (body.difficulty !== undefined && !VALID_DIFFICULTIES.includes(body.difficulty)) {
    errors.push('difficulty must be Easy, Medium, or Hard');
  }
  if (body.minutes !== undefined && body.minutes !== null &&
      (!Number.isInteger(body.minutes) || body.minutes < 1)) {
    errors.push('minutes must be a positive integer');
  }
  if (body.steps !== undefined && !Array.isArray(body.steps)) errors.push('steps must be an array');
  if (body.skills !== undefined && !Array.isArray(body.skills)) errors.push('skills must be an array');
  if (body.tools !== undefined && !Array.isArray(body.tools)) errors.push('tools must be an array');
  if (body.xp !== undefined && (!Number.isInteger(body.xp) || body.xp < 0)) {
    errors.push('xp must be a non-negative integer');
  }
  if (body.status !== undefined && !['published', 'draft'].includes(body.status)) {
    errors.push("status must be 'published' or 'draft'");
  }
  if (body.video_url !== undefined && body.video_url !== null &&
      typeof body.video_url === 'string' && body.video_url.length > 500) {
    errors.push('video_url must be 500 characters or fewer');
  }
  return errors;
}

function guideInsertValues(body) {
  return [
    String(body.id),
    String(body.title).trim().slice(0, 300),
    String(body.category).trim().slice(0, 50),
    body.difficulty || 'Easy',
    body.minutes ?? null,
    body.featured === true,
    body.intro ? String(body.intro).slice(0, 4000) : null,
    JSON.stringify(Array.isArray(body.steps) ? body.steps.slice(0, 40) : []),
    (Array.isArray(body.skills) ? body.skills : []).map(String).slice(0, 20),
    JSON.stringify(Array.isArray(body.tools) ? body.tools.slice(0, 20) : []),
    Number.isInteger(body.xp) ? body.xp : (XP_BY_DIFFICULTY[body.difficulty] ?? 10),
    body.video_url ? String(body.video_url).slice(0, 500) : null,
    body.video_provider ? String(body.video_provider).slice(0, 20) : null,
    body.status || 'published',
  ];
}

/**
 * GET /api/admin/learn/guides
 * Admin — all guides including drafts.
 */
exports.adminListGuides = async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT ${GUIDE_COLUMNS} FROM learn_guides ORDER BY created_at DESC`
    );
    // G16-A17: the admin list carries each guide's status (the
    // public mapper drops it) so admin pickers that may only offer
    // published guides, like the prerequisite editor, can filter.
    res.json({ guides: rows.map((row) => ({ ...dbRowToGuide(row), status: row.status })) });
  } catch (err) {
    next(new AppError('Failed to list guides', 500, 'list_guides_failed', { cause: err }));
  }
};

/**
 * POST /api/admin/learn/guides
 * Admin — create a guide.
 */
exports.adminCreateGuide = async (req, res, next) => {
  const errors = validateGuideBody(req.body || {}, { requireId: true });
  if (!req.body?.title?.trim() || !req.body?.category?.trim()) {
    errors.push('title and category are required');
  }
  if (errors.length) return next(new AppError(errors.join('; '), 400, 'validation_failed'));
  try {
    const { rows } = await pool.query(
      `INSERT INTO learn_guides
         (id, title, category, difficulty, minutes, featured, intro, steps,
          skills, tools, xp, video_url, video_provider, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11,$12,$13,$14)
       RETURNING ${GUIDE_COLUMNS}`,
      guideInsertValues(req.body)
    );
    // Phase 2: kick off AI tagging in the background. Publishing never waits
    // on (or fails because of) the tagging pipeline.
    if (rows[0].status === 'published') tagGuideInBackground(rows[0].id);
    res.status(201).json({ success: true, guide: dbRowToGuide(rows[0]) });
  } catch (err) {
    if (err.code === '23505') return next(new AppError('A guide with this id already exists', 409, 'duplicate_guide_id'));
    next(new AppError('Failed to create guide', 500, 'create_guide_failed', { cause: err }));
  }
};

/**
 * Retire cached guidance for one guide after an edit or delete. Never
 * fails the edit itself: both caches fail open (Redis invalidation logs
 * and returns 0; the excerpt cache clear is in-process and synchronous).
 */
async function invalidateGuideCaches(guideId) {
  try {
    require('../services/supportKnowledge').clearGuidesCache();
  } catch (err) {
    logger.warn('Learn guide excerpt cache clear failed (non-fatal)', { message: err.message });
  }
  try {
    await require('../services/guideHelpCache').invalidateGuideCache(require('../utils/redis'), guideId);
  } catch (err) {
    logger.warn('Learn guide AI-reply cache invalidation failed (non-fatal)', { message: err.message });
  }
}

/**
 * PUT /api/admin/learn/guides/:id
 * Admin — update a guide (partial update; only provided fields change).
 */
exports.adminUpdateGuide = async (req, res, next) => {
  const errors = validateGuideBody(req.body || {}, { requireId: false });
  if (errors.length) return next(new AppError(errors.join('; '), 400, 'validation_failed'));

  const sets = [];
  const values = [];
  let idx = 1;
  const field = (col, val, cast = '') => {
    sets.push(`${col} = $${idx++}${cast}`);
    values.push(val);
  };
  const b = req.body;
  if (b.title !== undefined) field('title', String(b.title).trim().slice(0, 300));
  if (b.category !== undefined) field('category', String(b.category).trim().slice(0, 50));
  if (b.difficulty !== undefined) field('difficulty', b.difficulty);
  if (b.minutes !== undefined) field('minutes', b.minutes);
  if (b.featured !== undefined) field('featured', b.featured === true);
  if (b.intro !== undefined) field('intro', b.intro ? String(b.intro).slice(0, 4000) : null);
  if (b.steps !== undefined) field('steps', JSON.stringify(b.steps.slice(0, 40)), '::jsonb');
  if (b.skills !== undefined) field('skills', b.skills.map(String).slice(0, 20));
  if (b.tools !== undefined) field('tools', JSON.stringify(b.tools.slice(0, 20)), '::jsonb');
  if (b.xp !== undefined) field('xp', b.xp);
  if (b.video_url !== undefined) field('video_url', b.video_url ? String(b.video_url).slice(0, 500) : null);
  if (b.video_provider !== undefined) field('video_provider', b.video_provider ? String(b.video_provider).slice(0, 20) : null);
  if (b.status !== undefined) field('status', b.status);
  if (!sets.length) return next(new AppError('Nothing to update', 400, 'validation_failed'));

  try {
    values.push(req.params.id);
    const { rows } = await pool.query(
      `UPDATE learn_guides SET ${sets.join(', ')}, updated_at = NOW()
       WHERE id = $${idx} RETURNING ${GUIDE_COLUMNS}`,
      values
    );
    if (!rows.length) return next(new AppError('Guide not found', 404, 'not_found'));
    // Re-tag in the background only when the guide is published and its
    // content changed; pending-suggestion dedupe keeps this idempotent.
    if (rows[0].status === 'published' && (b.title !== undefined || b.intro !== undefined)) {
      tagGuideInBackground(rows[0].id);
    }
    // Content, status, or metadata changed: cached AI replies and guide
    // excerpts for this guide must not survive the edit (see guideHelpCache).
    await invalidateGuideCaches(req.params.id);
    res.json({ success: true, guide: dbRowToGuide(rows[0]) });
  } catch (err) {
    next(new AppError('Failed to update guide', 500, 'update_guide_failed', { cause: err }));
  }
};

/**
 * DELETE /api/admin/learn/guides/:id
 * Admin — hard delete a guide.
 */
exports.adminDeleteGuide = async (req, res, next) => {
  try {
    const { rowCount } = await pool.query('DELETE FROM learn_guides WHERE id = $1', [req.params.id]);
    if (!rowCount) return next(new AppError('Guide not found', 404, 'not_found'));
    // A deleted guide id must not keep serving cached AI replies if the
    // id is ever reused, and its excerpts must leave the support cache.
    await invalidateGuideCaches(req.params.id);
    res.json({ success: true, deleted: true, id: req.params.id });
  } catch (err) {
    next(new AppError('Failed to delete guide', 500, 'delete_guide_failed', { cause: err }));
  }
};

// ── D-1294 (17): per-guide human translations, admin-maintained ────────
// Translations are human-written catalog entries, never machine-filled:
// the admin writes the translated title/intro/steps/skills for one
// locale, and the learner read overlays them only when the row exists.
// A locale with no row is honest English, never a generated translation.
const TRANSLATION_LOCALES = new Set(['es', 'fr', 'ht', 'ar']);

function serializeTranslation(row) {
  return {
    guideId: String(row.guide_id),
    locale: row.locale,
    title: row.title,
    intro: row.intro || null,
    steps: Array.isArray(row.steps) ? row.steps.map(String) : [],
    skills: Array.isArray(row.skills) ? row.skills.map(String) : [],
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    updatedAt: row.updated_at,
  };
}

function validateTranslationBody(body) {
  const errors = [];
  const title = typeof body?.title === 'string' ? body.title.trim() : '';
  if (title.length < 1 || title.length > 300) errors.push('title must be 1-300 characters');
  const intro = body?.intro === undefined || body?.intro === null
    ? null
    : (typeof body.intro === 'string' ? body.intro.trim() : '');
  if (intro !== null && intro.length > 4000) errors.push('intro must be 4000 characters or fewer');
  if (body?.steps !== undefined) {
    if (!Array.isArray(body.steps) || body.steps.length > 40
      || body.steps.some((s) => typeof s !== 'string' || !s.trim() || s.length > 2000)) {
      errors.push('steps must be a list of up to 40 strings of 2000 characters or fewer');
    }
  }
  if (body?.skills !== undefined) {
    if (!Array.isArray(body.skills) || body.skills.length > 20
      || body.skills.some((s) => typeof s !== 'string' || !s.trim() || s.length > 200)) {
      errors.push('skills must be a list of up to 20 strings of 200 characters or fewer');
    }
  }
  return { errors, title, intro, steps: body?.steps, skills: body?.skills };
}

/**
 * GET /api/admin/learn/guides/:id/translations
 * Admin — list the stored translations for one guide.
 */
exports.adminListGuideTranslations = async (req, res, next) => {
  try {
    const { rows: guideRows } = await pool.query('SELECT id FROM learn_guides WHERE id = $1', [req.params.id]);
    if (!guideRows.length) return next(new AppError('Guide not found', 404, 'not_found'));
    const { rows } = await pool.query(
      `SELECT * FROM learn_guide_translations WHERE guide_id = $1 ORDER BY locale ASC`,
      [req.params.id],
    );
    res.json({ translations: rows.map(serializeTranslation) });
  } catch (err) {
    next(new AppError('Failed to list guide translations', 500, 'list_guide_translations_failed', { cause: err }));
  }
};

/**
 * GET /api/admin/learn/guides/translations/coverage
 * Admin — D-2384 (805 content ops, code leg): published-guide
 * translation coverage per locale so the human-translation gap is
 * a visible count, never an assumed zero. Counts only; no content
 * is created or machine-translated here.
 */
exports.adminGuideTranslationCoverage = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT
         (SELECT COUNT(*)::int FROM learn_guides WHERE status = 'published') AS published_total,
         t.locale,
         COUNT(DISTINCT t.guide_id)::int AS translated
       FROM learn_guide_translations t
       JOIN learn_guides g ON g.id = t.guide_id AND g.status = 'published'
       WHERE t.locale IN ('es', 'fr', 'ht', 'ar')
       GROUP BY t.locale`,
    );
    const publishedTotal = rows[0]?.published_total ?? null;
    let total = publishedTotal;
    if (total === null) {
      const { rows: totalRows } = await pool.query(
        `SELECT COUNT(*)::int AS published_total FROM learn_guides WHERE status = 'published'`,
      );
      total = totalRows[0]?.published_total ?? 0;
    }
    const byLocale = new Map(rows.map((r) => [r.locale, r.translated]));
    res.json({
      publishedTotal: total,
      locales: ['es', 'fr', 'ht', 'ar'].map((locale) => {
        const translated = byLocale.get(locale) || 0;
        return { locale, translated, missing: Math.max(total - translated, 0) };
      }),
    });
  } catch (err) {
    next(new AppError('Failed to load translation coverage', 500, 'translation_coverage_failed', { cause: err }));
  }
};

/**
 * PUT /api/admin/learn/guides/:id/translations/:locale
 * Admin — create or replace the human translation for one locale.
 */
exports.adminUpsertGuideTranslation = async (req, res, next) => {
  const locale = String(req.params.locale || '').trim().toLowerCase();
  if (!TRANSLATION_LOCALES.has(locale)) {
    return next(new AppError('locale must be one of: es, fr, ht, ar', 400, 'validation_failed'));
  }
  const { errors, title, intro, steps, skills } = validateTranslationBody(req.body || {});
  if (errors.length) return next(new AppError(errors.join('; '), 400, 'validation_failed'));
  try {
    const { rows: guideRows } = await pool.query('SELECT id FROM learn_guides WHERE id = $1', [req.params.id]);
    if (!guideRows.length) return next(new AppError('Guide not found', 404, 'not_found'));
    const { rows } = await pool.query(
      `INSERT INTO learn_guide_translations (guide_id, locale, title, intro, steps, skills, updated_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
       ON CONFLICT (guide_id, locale) DO UPDATE SET
         title = EXCLUDED.title, intro = EXCLUDED.intro, steps = EXCLUDED.steps,
         skills = EXCLUDED.skills, updated_by = EXCLUDED.updated_by, updated_at = NOW()
       RETURNING *`,
      [
        req.params.id,
        locale,
        title,
        intro,
        JSON.stringify(Array.isArray(steps) ? steps.map((s) => String(s).trim()) : []),
        Array.isArray(skills) ? skills.map((s) => String(s).trim()) : [],
        req.user.id,
      ],
    );
    await invalidateGuideCaches(req.params.id);
    res.json({ success: true, translation: serializeTranslation(rows[0]) });
  } catch (err) {
    next(new AppError('Failed to save guide translation', 500, 'save_guide_translation_failed', { cause: err }));
  }
};

/**
 * DELETE /api/admin/learn/guides/:id/translations/:locale
 * Admin — remove one locale's translation; the guide reads as English again.
 */
exports.adminDeleteGuideTranslation = async (req, res, next) => {
  const locale = String(req.params.locale || '').trim().toLowerCase();
  if (!TRANSLATION_LOCALES.has(locale)) {
    return next(new AppError('locale must be one of: es, fr, ht, ar', 400, 'validation_failed'));
  }
  try {
    const { rowCount } = await pool.query(
      'DELETE FROM learn_guide_translations WHERE guide_id = $1 AND locale = $2',
      [req.params.id, locale],
    );
    if (!rowCount) return next(new AppError('Translation not found', 404, 'not_found'));
    await invalidateGuideCaches(req.params.id);
    res.json({ success: true, deleted: true, guide_id: req.params.id, locale });
  } catch (err) {
    next(new AppError('Failed to delete guide translation', 500, 'delete_guide_translation_failed', { cause: err }));
  }
};

/* ── Phase 2: Ollama (self-hosted) AI tagging pipeline ─────────────────────── */

/**
 * POST /api/admin/learn/guides/:id/tag
 * Admin — run AI tagging for a guide on demand. Awaits the pipeline and
 * returns its result ({ ok, created } or { skipped }).
 */
exports.adminTagGuide = async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT id FROM learn_guides WHERE id = $1', [req.params.id]);
    if (!rows.length) return next(new AppError('Guide not found', 404, 'not_found'));
    const result = await tagGuideWithAI(req.params.id);
    res.json({ success: true, guide_id: req.params.id, ...result });
  } catch (err) {
    next(new AppError('Failed to tag guide', 500, 'tag_guide_failed', { cause: err }));
  }
};

const VALID_SUGGESTION_STATUSES = ['pending', 'approved', 'rejected'];

/**
 * GET /api/admin/learn/ai-suggestions?status=pending&guide_id=
 * Admin — list AI suggestions (the review queue). Defaults to pending.
 */
exports.adminListAiSuggestions = async (req, res, next) => {
  try {
    const status = req.query.status || 'pending';
    if (status !== 'all' && !VALID_SUGGESTION_STATUSES.includes(status)) {
      return next(new AppError('status must be pending, approved, rejected, or all', 400, 'validation_failed'));
    }
    const guideId = req.query.guide_id ? String(req.query.guide_id) : null;
    const { rows } = await pool.query(
      `SELECT s.*, g.title AS guide_title
         FROM learn_guide_ai_suggestions s
         LEFT JOIN learn_guides g ON g.id = s.guide_id
        WHERE ($1 = 'all' OR s.status = $1)
          AND ($2::text IS NULL OR s.guide_id = $2)
        ORDER BY s.created_at DESC
        LIMIT 200`,
      [status, guideId]
    );
    res.json({ success: true, suggestions: rows });
  } catch (err) {
    next(new AppError('Failed to list AI suggestions', 500, 'list_suggestions_failed', { cause: err }));
  }
};

/**
 * POST /api/admin/learn/ai-suggestions/:id/approve
 * Admin — approve a suggestion and merge it into the guide catalog:
 *  - tool/material: append { name, rent, buy } to guide.tools unless a
 *    case-insensitive name match already exists.
 *  - service: set guide.category to the matched Learn category slug.
 */
exports.adminApproveSuggestion = async (req, res, next) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: sugRows } = await client.query(
      'SELECT * FROM learn_guide_ai_suggestions WHERE id = $1 FOR UPDATE',
      [req.params.id]
    );
    if (!sugRows.length) {
      await client.query('ROLLBACK');
      return next(new AppError('Suggestion not found', 404, 'not_found'));
    }
    const sug = sugRows[0];
    if (sug.status !== 'pending') {
      await client.query('ROLLBACK');
      return next(new AppError('Suggestion is no longer pending', 409, 'suggestion_not_pending'));
    }

    if (sug.kind === 'service') {
      let category = LEARN_CATEGORIES.includes(sug.matched_direct_category)
        ? sug.matched_direct_category
        : null;
      if (!category && sug.name) {
        const norm = String(sug.name).toLowerCase().replace(/[\s_]+/g, '-');
        category = LEARN_CATEGORIES.includes(norm) ? norm : null;
      }
      if (!category) {
        await client.query('ROLLBACK');
        return next(new AppError('Service suggestion has no valid Learn category', 422, 'invalid_category'));
      }
      await client.query(
        'UPDATE learn_guides SET category = $1, updated_at = NOW() WHERE id = $2',
        [category, sug.guide_id]
      );
    } else {
      const { rows: guideRows } = await client.query(
        'SELECT tools FROM learn_guides WHERE id = $1 FOR UPDATE',
        [sug.guide_id]
      );
      if (!guideRows.length) {
        await client.query('ROLLBACK');
        return next(new AppError('Guide not found', 404, 'not_found'));
      }
      const tools = Array.isArray(guideRows[0].tools) ? guideRows[0].tools : [];
      const exists = tools.some(
        (t) => String(t?.name || '').toLowerCase() === String(sug.name).toLowerCase()
      );
      if (!exists) {
        tools.push({
          name: sug.name,
          rent: sug.suggested_rent_url || null,
          buy: sug.suggested_buy_url || null,
        });
        await client.query(
          'UPDATE learn_guides SET tools = $1::jsonb, updated_at = NOW() WHERE id = $2',
          [JSON.stringify(tools), sug.guide_id]
        );
      }
    }

    await client.query(
      `UPDATE learn_guide_ai_suggestions
          SET status = 'approved', reviewed_at = NOW(), reviewed_by = $1
        WHERE id = $2`,
      [req.user.id, sug.id]
    );
    await client.query('COMMIT');
    res.json({ success: true, approved: true, id: sug.id, guide_id: sug.guide_id });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    next(new AppError('Failed to approve suggestion', 500, 'approve_suggestion_failed', { cause: err }));
  } finally {
    client.release();
  }
};

/**
 * POST /api/admin/learn/ai-suggestions/:id/reject
 * Admin — reject a pending suggestion (kept for audit, never published).
 */
exports.adminRejectSuggestion = async (req, res, next) => {
  try {
    const { rowCount } = await pool.query(
      `UPDATE learn_guide_ai_suggestions
          SET status = 'rejected', reviewed_at = NOW(), reviewed_by = $1
        WHERE id = $2 AND status = 'pending'`,
      [req.user.id, req.params.id]
    );
    if (!rowCount) return next(new AppError('Suggestion not found or not pending', 404, 'not_found'));
    res.json({ success: true, rejected: true, id: req.params.id });
  } catch (err) {
    next(new AppError('Failed to reject suggestion', 500, 'reject_suggestion_failed', { cause: err }));
  }
};

const VALID_CLICK_KINDS = ['rent', 'buy', 'direct', 'quote', 'helper'];

/**
 * POST /api/learn/track
 * Public — record a marketplace click (rent / buy / direct / quote / helper).
 * Rate-limited per IP. Validates the guide exists; never exposes anything.
 */
exports.trackMarketplaceClick = async (req, res, next) => {
  const { guide_id, kind, target } = req.body || {};
  if (!guide_id || typeof guide_id !== 'string') {
    return next(new AppError('guide_id is required', 400, 'validation_failed'));
  }
  if (!VALID_CLICK_KINDS.includes(kind)) {
    return next(new AppError('kind must be rent, buy, direct, quote, or helper', 400, 'validation_failed'));
  }
  try {
    const { rows } = await pool.query('SELECT 1 FROM learn_guides WHERE id = $1', [guide_id]);
    if (!rows.length) return next(new AppError('Guide not found', 404, 'not_found'));
    await pool.query(
      `INSERT INTO learn_marketplace_clicks (guide_id, kind, target, user_id)
       VALUES ($1, $2, $3, $4)`,
      [
        guide_id,
        kind,
        target ? String(target).slice(0, 500) : null,
        req.user?.id || null,
      ]
    );
    res.json({ success: true, tracked: true });
  } catch (err) {
    next(new AppError('Failed to track click', 500, 'track_click_failed', { cause: err }));
  }
};

/**
 * GET /api/admin/learn/marketplace-stats
 * Admin — clicks per guide per kind for the last 30 days.
 */
exports.adminMarketplaceStats = async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT c.guide_id, g.title AS guide_title, c.kind, COUNT(*)::int AS clicks
         FROM learn_marketplace_clicks c
         LEFT JOIN learn_guides g ON g.id = c.guide_id
        WHERE c.created_at >= NOW() - INTERVAL '30 days'
        GROUP BY c.guide_id, g.title, c.kind
        ORDER BY c.guide_id, c.kind`
    );
    res.json({ success: true, stats: rows });
  } catch (err) {
    next(new AppError('Failed to load marketplace stats', 500, 'marketplace_stats_failed', { cause: err }));
  }
};

// ── Community video submissions (24h auto-publish) ───────────────────────────
// Signed-in users may attach a YouTube/Vimeo video to an existing guide.
// The submission goes live automatically 24 hours after creation unless an
// admin blocks it first. Only YouTube/Vimeo URLs are accepted; the client
// renders them in a sandboxed iframe with no top-level navigation.

async function pendingVideoGuideIds(db, guideIds) {
  if (!guideIds.length) return new Set();
  try {
    const { rows } = await db.query(
      `SELECT guide_id FROM learn_guide_video_submissions
        WHERE status = 'pending' AND guide_id = ANY($1)`,
      [guideIds]
    );
    return new Set(rows.map((r) => r.guide_id));
  } catch (_) {
    return new Set(); // table absent (migration not yet applied) — fail open
  }
}

// ---------------------------------------------------------------------------
// Video playlists
// ---------------------------------------------------------------------------
// A guide's playlist is the admin-curated video (learn_guides.video_url,
// pinned first) followed by community videos ordered by "most helpful"
// votes (descending), then oldest first. Returned as guide.videos:
// [{ id, url, provider, votes, pinned, viewerVoted }].
//
// Review P1-16-F04: auto-hide threshold for flagged videos. A community
// video disappears from the public playlist once this many distinct users
// hold open flags against it, so a spam video the community flags does not
// stay visible until an admin acts. Fewer flags than the threshold leave the
// video visible (a lone flag is not a griefing veto); every open flag still
// appears in the admin moderation queue for review.
const LEARN_VIDEO_AUTO_HIDE_FLAG_THRESHOLD = 3;
const getGuideVideos = async (guideIds, viewerId = null) => {
  if (!guideIds.length) return {};
  const thresholdParam = viewerId ? '$3' : '$2';
  const params = viewerId
    ? [guideIds, viewerId, LEARN_VIDEO_AUTO_HIDE_FLAG_THRESHOLD]
    : [guideIds, LEARN_VIDEO_AUTO_HIDE_FLAG_THRESHOLD];
  try {
    const { rows } = await pool.query(
      `SELECT v.id, v.guide_id, v.video_url, v.video_provider,
              COUNT(vt.user_id)::int AS votes,
              ${viewerId ? 'BOOL_OR(vt.user_id = $2)' : 'FALSE'} AS viewer_voted
         FROM learn_guide_videos v
         LEFT JOIN learn_guide_video_votes vt ON vt.video_id = v.id
        WHERE v.guide_id = ANY($1)
          AND (SELECT COUNT(*) FROM learn_guide_video_flags f
               WHERE f.video_id = v.id AND f.status = 'open') < ${thresholdParam}
          AND NOT EXISTS (
            SELECT 1 FROM learn_guide_video_moderation_blocks b
             WHERE b.guide_id=v.guide_id AND b.video_identity=learn_video_identity(v.video_url)
          )
        GROUP BY v.id, v.guide_id, v.video_url, v.video_provider, v.created_at
        ORDER BY COUNT(vt.user_id) DESC, v.created_at ASC`,
      params
    );
    const byGuide = {};
    for (const r of rows) {
      (byGuide[r.guide_id] = byGuide[r.guide_id] || []).push({
        id: r.id,
        url: r.video_url,
        provider: r.video_provider,
        votes: r.votes,
        pinned: false,
        viewerVoted: !!r.viewer_voted,
      });
    }
    return byGuide;
  } catch (_) {
    return {}; // table absent (migration not yet applied) — fail open
  }
};

// Prepend the pinned admin video (if any) to a guide's community playlist.
const withPinnedVideo = (guide, community) => {
  const videos = [...community];
  if (guide.video_url) {
    videos.unshift({
      id: `admin:${guide.id}`,
      url: guide.video_url,
      provider: guide.video_provider,
      votes: 0,
      pinned: true,
      viewerVoted: false,
    });
  }
  return videos;
};

/**
 * POST /api/learn/guides/:id/videos
 * Auth required. Body: { video_url }
 */
exports.submitGuideVideo = async (req, res, next) => {
  try {
    const guideId = String(req.params.id);
    const normalized = normalizeSubmittedVideoUrl(req.body?.video_url);
    if (!normalized) {
      return next(new AppError(
        'Please provide a valid YouTube or Vimeo link (https).', 400, 'invalid_video_url'
      ));
    }
    const submission = await withTransaction(pool, async client => {
      await lockVideoIdentity(client, normalized.url);
      const guides = await lockGuides(client, [guideId]);
      if (!guides.some(g => g.id === guideId && g.status === 'published')) {
        throw new AppError('Guide not found.', 404, 'guide_not_found');
      }
      // Include historical URL aliases and durable moderation tombstones.
      // A lookup failure must not create a submission.
      const { rows: duplicates } = await client.query(        `SELECT 'moderated' AS source FROM learn_guide_video_moderation_blocks
          WHERE guide_id=$1 AND video_identity=$2
         UNION SELECT 'pending' FROM learn_guide_video_submissions
          WHERE guide_id=$1 AND learn_video_identity(video_url)=$2 AND status='pending'
         UNION SELECT 'live' FROM learn_guide_videos
          WHERE guide_id=$1 AND learn_video_identity(video_url)=$2
         UNION SELECT 'pinned' FROM learn_guides
          WHERE id=$1 AND learn_video_identity(video_url)=$2`,
        [guideId, normalized.identity]
      );
      if (duplicates.some(row => row.source === 'moderated')) {
        throw new AppError(moderatedMessage(req), 409, 'video_moderated');
      }
      if (duplicates.length) throw new AppError('This video is already on this guide.', 409, 'video_duplicate');
      const { rows: [row] } = await client.query(        `INSERT INTO learn_guide_video_submissions(guide_id,video_url,video_provider,submitted_by)
         VALUES($1,$2,$3,$4) RETURNING id,guide_id,video_url,video_provider,status,created_at`,
        [guideId,normalized.url,normalized.provider,req.user.id]
      );
      await enqueueLearnReviewNotice(client, row.id, 'submitted');
      return row;
    }, 'learn_video_submit');
    await processLearnVideoReviewAlerts({ submissionId: submission.id }).catch(error =>
      logger.warn('Learn new-submission notice remains queued', { submissionId: submission.id, error: error.message }));
    return res.status(201).json({ success: true, submission });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    if (err.code === '23505') return next(new AppError('This video is already pending review for this guide.',409,'video_duplicate'));
    next(new AppError('Failed to submit video', 500, 'video_submit_failed', { cause: err }));
  }
};

/**
 * GET /api/learn/admin/video-submissions
 * Admin — pending first, then recently decided.
 */
exports.adminListVideoSubmissions = async (req, res, next) => {
  try {
    const status = String(req.query.status || 'pending');
    const allowed = new Set(['pending', 'live', 'blocked', 'superseded']);
    if (!allowed.has(status)) return next(new AppError('Invalid status filter.', 400, 'bad_status'));
    const { limit, cursor } = reviewPage(req.query);
    const { rows } = await pool.query(
      `SELECT s.id, s.guide_id, g.title AS guide_title, s.video_url, s.video_provider,
              s.status, s.created_at, s.created_at::text AS cursor_timestamp, s.decided_at,
              ${contactRead.projectJoined(videoContacts)}
         FROM learn_guide_video_submissions s
         LEFT JOIN learn_guides g ON g.id = s.guide_id
         LEFT JOIN users u ON u.id = s.submitted_by
         LEFT JOIN users d ON d.id = s.decided_by
        WHERE s.status = $1
          ${cursor ? 'AND (s.created_at, s.id) < ($3::timestamptz, $4::uuid)' : ''}
        ORDER BY s.created_at DESC, s.id DESC
        LIMIT $2`,
      cursor ? [status, limit + 1, cursor.ts, cursor.id] : [status, limit + 1]
    );
    const page = reviewPageResult(rows, limit);
    res.json({ success: true, submissions: page.rows.map(row=>contactRead.hydrateJoined(row,videoContacts)), has_more: page.has_more, next_cursor: page.next_cursor });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    next(new AppError('Failed to load video submissions', 500, 'video_submissions_failed', { cause: err }));
  }
};

/**
 * POST /api/learn/admin/video-submissions/:id/approve  (early publish)
 * POST /api/learn/admin/video-submissions/:id/block
 */
exports.adminApproveVideoSubmission = async (req, res, next) => {
  try {
    const r = await reviewVideoSubmission(req.params.id, 'approve', req.user.id, req);
    if (r.error === 'not_found') return next(new AppError('Submission not found.', 404, 'video_submission_not_found'));
    if (r.error === 'already_decided') return next(new AppError('Submission was already decided.', 409, 'video_already_decided'));
    if (r.error === 'moderated') return next(new AppError(moderatedMessage(req),409,'video_moderated'));
    res.json({ success: true });
  } catch (err) {
    next(new AppError('Failed to approve video submission', 500, 'video_approve_failed', { cause: err }));
  }
};

exports.adminBlockVideoSubmission = async (req, res, next) => {
  try {
    const r = await reviewVideoSubmission(req.params.id, 'block', req.user.id, req);
    if (r.error === 'not_found') return next(new AppError('Submission not found.', 404, 'video_submission_not_found'));
    if (r.error === 'already_decided') return next(new AppError('Submission was already decided.', 409, 'video_already_decided'));
    res.json({ success: true });
  } catch (err) {
    next(new AppError('Failed to block video submission', 500, 'video_block_failed', { cause: err }));
  }
};

/**
 * Publishes video submissions pending for >= 24h without an admin block.
 * Runs on the worker loop; exported for tests. Fails open when the
 * migration has not been applied yet.
 */
exports.publishDueGuideVideos = async (db = pool, { limit = 100 } = {}) => {
  let rows;
  try {
    ({ rows } = await db.query(
      `SELECT id, guide_id, video_url, video_provider, submitted_by
         FROM learn_guide_video_submissions
        WHERE status = 'pending' AND created_at <= NOW() - INTERVAL '24 hours'
        ORDER BY created_at ASC
        LIMIT $1`,
      [limit]
    ));
  } catch (error) {
    if (error.code !== '42P01') throw error;
    logger.warn('Learn publication migration unavailable', { error: error.message });
    return { skipped: true, published: 0, superseded: 0, blocked: 0 }; // table absent
  }
  let published = 0, superseded = 0, blocked = 0;
  for (const sub of rows) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await lockVideoIdentity(client, sub.video_url);
      await lockGuides(client, [sub.guide_id]);
      const current = (await client.query('SELECT * FROM learn_guide_video_submissions WHERE id=$1 FOR UPDATE', [sub.id])).rows[0];
      if (!current || current.status !== 'pending') { await client.query('COMMIT'); continue; }
      // Persist the missed review window even when publication succeeds.
      await enqueueLearnReviewNotice(client, current.id, 'overdue');
      const finalStatus = await publishReviewedVideo(client, current);
      await client.query(
        `UPDATE learn_guide_video_submissions SET status=$1,decided_at=NOW(),decided_by=NULL
         WHERE id=$2 AND status='pending'`, [finalStatus,current.id]
      );
      await client.query('COMMIT');
      if (finalStatus === 'live') published += 1; else if (finalStatus === 'blocked') blocked += 1; else superseded += 1;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      // Leave pending for the next pass, but make the failure observable.
      logger.error('publishDueGuideVideos submission failed', {
        submissionId: sub.id, guideId: sub.guide_id, error: err.message,
      });
    } finally {
      client.release();
    }
  }
  return { published, superseded, blocked };
};

// ── Video votes ("most helpful") ─────────────────────────────────────────────

/**
 * POST /api/learn/videos/:videoId/vote
 * Auth required. Toggles the viewer's "most helpful" vote on a community
 * video. The pinned admin video (id "admin:<guideId>") cannot be voted on.
 */
exports.toggleVideoVote = async (req, res, next) => {
  try {
    const videoId = String(req.params.videoId || '');
    if (videoId.startsWith('admin:')) {
      return next(new AppError('The featured video cannot be voted on.', 400, 'video_vote_pinned'));
    }
    const { rows: vrows } = await pool.query(
      'SELECT id FROM learn_guide_videos WHERE id = $1', [videoId]
    );
    if (!vrows.length) return next(new AppError('Video not found.', 404, 'video_not_found'));
    const { rows: existing } = await pool.query(
      'SELECT 1 FROM learn_guide_video_votes WHERE video_id = $1 AND user_id = $2',
      [videoId, req.user.id]
    );
    let voted;
    if (existing.length) {
      await pool.query(
        'DELETE FROM learn_guide_video_votes WHERE video_id = $1 AND user_id = $2',
        [videoId, req.user.id]
      );
      voted = false;
    } else {
      await pool.query(
        `INSERT INTO learn_guide_video_votes (video_id, user_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [videoId, req.user.id]
      );
      voted = true;
    }
    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS votes FROM learn_guide_video_votes WHERE video_id = $1',
      [videoId]
    );
    res.json({ success: true, voted, votes: rows[0].votes });
  } catch (err) {
    next(new AppError('Failed to record vote', 500, 'video_vote_failed', { cause: err }));
  }
};

// ── Video flags ──────────────────────────────────────────────────────────────

const FLAG_REASONS = new Set(['unrelated', 'spam', 'broken', 'inappropriate']);

/**
 * POST /api/learn/videos/:videoId/flags
 * Auth required. Body: { reason, note? }. One open flag per user per video.
 */
exports.flagVideo = async (req, res, next) => {
  try {
    const videoId = String(req.params.videoId || '');
    if (videoId.startsWith('admin:')) {
      return next(new AppError('The featured video cannot be flagged.', 400, 'video_flag_pinned'));
    }
    const reason = String(req.body?.reason || '');
    if (!FLAG_REASONS.has(reason)) {
      return next(new AppError('Please choose a reason for the flag.', 400, 'invalid_flag_reason'));
    }
    const note = typeof req.body?.note === 'string'
      ? req.body.note.trim().slice(0, 500) || null
      : null;
    const { rows: vrows } = await pool.query(
      'SELECT id FROM learn_guide_videos WHERE id = $1', [videoId]
    );
    if (!vrows.length) return next(new AppError('Video not found.', 404, 'video_not_found'));
    try {
      await pool.query(
        `INSERT INTO learn_guide_video_flags (video_id, user_id, reason, note)
         VALUES ($1, $2, $3, $4)`,
        [videoId, req.user.id, reason, note]
      );
    } catch (err) {
      if (err.code === '23505') {
        return next(new AppError(
          'You have already flagged this video.', 409, 'flag_duplicate'
        ));
      }
      throw err;
    }
    res.status(201).json({ success: true });
  } catch (err) {
    next(new AppError('Failed to flag video', 500, 'video_flag_failed', { cause: err }));
  }
};

/**
 * GET /api/learn/admin/video-flags?status=open
 * Admin — flagged videos awaiting review.
 */
exports.adminListVideoFlags = async (req, res, next) => {
  try {
    const status = String(req.query.status || 'open');
    const allowed = new Set(['open', 'resolved', 'dismissed']);
    if (!allowed.has(status)) return next(new AppError('Invalid status filter.', 400, 'bad_status'));
    const { limit, cursor } = reviewPage(req.query);
    const { rows } = await pool.query(
      `SELECT f.id, f.video_id, f.reason, f.note, f.status, f.created_at, f.created_at::text AS cursor_timestamp,
              v.guide_id, g.title AS guide_title, v.video_url, v.video_provider,
              (SELECT COUNT(*)::int FROM learn_guide_video_flags
                WHERE video_id = f.video_id AND status = 'open') AS open_flags,
              ${contactRead.projectJoined(flagContacts)}
         FROM learn_guide_video_flags f
         JOIN learn_guide_videos v ON v.id = f.video_id
         LEFT JOIN learn_guides g ON g.id = v.guide_id
         LEFT JOIN users u ON u.id = f.user_id
         LEFT JOIN users d ON d.id = f.decided_by
        WHERE f.status = $1
          ${cursor ? 'AND (f.created_at, f.id) < ($3::timestamptz, $4::uuid)' : ''}
        ORDER BY f.created_at DESC, f.id DESC
        LIMIT $2`,
      cursor ? [status, limit + 1, cursor.ts, cursor.id] : [status, limit + 1]
    );
    const page = reviewPageResult(rows, limit);
    res.json({ success: true, flags: page.rows.map(row=>contactRead.hydrateJoined(row,flagContacts)), has_more: page.has_more, next_cursor: page.next_cursor });
  } catch (err) {
    if (err instanceof AppError) return next(err);
    next(new AppError('Failed to load video flags', 500, 'video_flags_failed', { cause: err }));
  }
};

function videoFlagDecisionError(result, next, req) {
  const labels = moderationLabels[req.user?.preferred_language] || moderationLabels.en;
  const errors = {
    not_found: [404, 'video_flag_not_found', 'flagNotFound'],
    already_decided: [409, 'video_flag_already_decided', 'flagAlreadyDecided'],
    bad_guide: [404, 'guide_not_found', 'guideNotFound'],
    moderated: [409, 'video_moderated', 'videoModerated'],
    duplicate: [409, 'video_duplicate', 'videoDuplicate'],
  };
  const [status, code, key] = errors[result.error] || [500, 'video_flag_decision_failed', 'moderationActionFailed'];
  return next(new AppError(labels[key], status, code));
}

exports.adminDismissVideoFlag = async (req, res, next) => {
  try {
    const r = await reviewVideoFlag(req.params.id, req.user.id, 'dismiss', null, req);
    if (r.error) return videoFlagDecisionError(r, next, req);
    res.json({ success: true });
  } catch (err) {
    next(new AppError('Failed to dismiss video flag', 500, 'video_flag_decision_failed', { cause: err }));
  }
};

/**
 * POST /api/learn/admin/video-flags/:id/move  Body: { guide_id }
 * Moves the flagged video to the right guide; its votes travel with it.
 */
exports.adminMoveVideoFlag = async (req, res, next) => {
  try {
    const r = await reviewVideoFlag(req.params.id, req.user.id, 'move', String(req.body?.guide_id || ''), req);
    if (r.error) return videoFlagDecisionError(r, next, req);
    res.json({ success: true });
  } catch (err) {
    next(new AppError('Failed to move video', 500, 'video_flag_decision_failed', { cause: err }));
  }
};

/** POST /api/learn/admin/video-flags/:id/delete — deletes the flagged video. */
exports.adminDeleteVideoFlag = async (req, res, next) => {
  try {
    const r = await reviewVideoFlag(req.params.id, req.user.id, 'delete', null, req);
    if (r.error) return videoFlagDecisionError(r, next, req);
    res.json({ success: true });
  } catch (err) {
    next(new AppError('Failed to delete video', 500, 'video_flag_decision_failed', { cause: err }));
  }
};
