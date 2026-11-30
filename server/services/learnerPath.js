'use strict';

// Group 16 Slice 8a (801-805): Start learning — learner goal, personalized
// path, skill baseline, lesson prerequisites, preferred-language content.
//
// Verify-first: the Learn domain already has a guide catalog
// (learn_guides, migration 627, 117 published guides), per-guide
// completions (user_guide_completions), workforce programs
// (learn_programs + learn_enrollments: a program is one guide category,
// completion derived), and a skills vocabulary (skills_lookup). What does
// not exist: a learning-goal model, a skill baseline, lesson
// prerequisites, or guide content in any language but English. This
// service derives the learner's path from stored facts only:
//   - the goal selects the guide set (a program's category, or a category)
//   - the path order is the stored difficulty, then minutes, then title
//   - the baseline marks which of a guide's skills the learner already
//     knows or is learning (skill names match the guides' `skills` arrays)
//   - prerequisites are stored relations; a guide with unmet prerequisites
//     reads as locked, and completing it is refused (409)
//   - every guide's content language is 'en' today; the read model says
//     so honestly instead of inventing a translation.

const pool = require('../db');

const LearnGuidesData = require('../data/learnGuides.json');
const JSON_GUIDES = Array.isArray(LearnGuidesData?.guides) ? LearnGuidesData.guides : [];

const CONTENT_LANGUAGE = 'en';
const SUPPORTED_LANGUAGES = new Set(['en', 'es', 'fr', 'ht', 'ar']);
const DIFFICULTY_RANK = { Easy: 0, Medium: 1, Hard: 2 };

function normalizePreferredLanguage(value) {
  const code = String(value || '').trim().toLowerCase().split(/[-_]/)[0];
  return SUPPORTED_LANGUAGES.has(code) ? code : 'en';
}

function normalizeGuide(row) {
  return {
    id: String(row.id),
    title: row.title,
    category: String(row.category),
    difficulty: row.difficulty || 'Easy',
    minutes: row.minutes == null ? null : Number(row.minutes),
    skills: Array.isArray(row.skills) ? row.skills.map(String) : [],
    xp: row.xp == null ? null : Number(row.xp),
  };
}

// Published guides are the live source of truth (mirrors getGuides in
// learnController.js); the bundled JSON catalog is the fallback when the
// table is missing or empty, so a fresh DB still derives a path.
async function loadPublishedGuides(client) {
  try {
    const { rows } = await client.query(
      `SELECT id, title, category, difficulty, minutes, skills, xp
         FROM learn_guides
        WHERE status = 'published'
        ORDER BY created_at ASC`,
    );
    if (rows.length) return rows.map(normalizeGuide);
  } catch (_) {
    // Table missing — fall through to the JSON catalog.
  }
  return JSON_GUIDES.map(normalizeGuide);
}

function guideCategories(guides) {
  return [...new Set(guides.map((g) => g.category))].sort();
}

// The skill vocabulary is the union of the skills the guides actually
// teach (D-885). skills_lookup names are a different vocabulary (zero
// overlap, verified firsthand), so they are not mixed in here.
function skillVocabulary(guides) {
  return [...new Set(guides.flatMap((g) => g.skills))].sort((a, b) => a.localeCompare(b));
}

function difficultyRank(difficulty) {
  return DIFFICULTY_RANK[difficulty] ?? 1;
}

function comparePathGuides(a, b) {
  const byDifficulty = difficultyRank(a.difficulty) - difficultyRank(b.difficulty);
  if (byDifficulty) return byDifficulty;
  const aMin = a.minutes == null ? Number.MAX_SAFE_INTEGER : a.minutes;
  const bMin = b.minutes == null ? Number.MAX_SAFE_INTEGER : b.minutes;
  if (aMin !== bMin) return aMin - bMin;
  return String(a.title).localeCompare(String(b.title));
}

// D-888 (806): the path is derived, never invented. The goal selects the
// guide set; the order is stored difficulty, then minutes, then title;
// the state of each guide derives from stored completions, the stored
// baseline, and stored prerequisites. Precedence: completed > known >
// locked > ready. A guide counts as known only when it teaches at least
// one skill and every skill it teaches is baselined 'know'.
// Progress is a separate, engagement fact on the same item: completed
// (a user_guide_completions row), started (a guide_view_events row for
// this user + guide — an open is a stored fact), else not started. No
// per-step percentage is invented: a guide's steps are stored, but no
// per-step progress is stored anywhere.
function buildPath({ guides, goal, completions, baseline, prerequisites, views, completionTimes }) {
  if (!goal) return { total: 0, completed: 0, known: 0, started: 0, items: [] };
  const viewMap = views || new Map();
  const completedAtMap = completionTimes || new Map();
  const scoped = guides.filter((g) => {
    if (goal.kind === 'program') return g.category === goal.category;
    if (goal.kind === 'category') return g.category === goal.category;
    return false;
  });
  const items = scoped
    .slice()
    .sort(comparePathGuides)
    .map((guide) => {
      const completed = completions.has(guide.id);
      const knownSkills = guide.skills.filter((s) => baseline.get(s) === 'know');
      const learningSkills = guide.skills.filter((s) => baseline.get(s) === 'learning');
      const newSkills = guide.skills.filter(
        (s) => baseline.get(s) !== 'know' && baseline.get(s) !== 'learning',
      );
      const prereqIds = prerequisites.get(guide.id) || [];
      const unmetPrerequisites = prereqIds
        .filter((id) => !completions.has(id))
        .map((id) => {
          const target = guides.find((g) => g.id === id);
          return { id, title: target ? target.title : id };
        });
      let state = 'ready';
      if (completed) state = 'completed';
      else if (guide.skills.length > 0 && knownSkills.length === guide.skills.length) state = 'known';
      else if (unmetPrerequisites.length > 0) state = 'locked';
      const firstViewedAt = viewMap.get(guide.id) || null;
      const completedAt = completedAtMap.get(guide.id) || null;
      const progress = {
        status: completed ? 'completed' : (firstViewedAt ? 'started' : 'not_started'),
        firstViewedAt,
        completedAt,
      };
      return {
        guideId: guide.id,
        title: guide.title,
        category: guide.category,
        difficulty: guide.difficulty,
        minutes: guide.minutes,
        xp: guide.xp,
        skills: guide.skills,
        state,
        knownSkills,
        learningSkills,
        newSkills,
        unmetPrerequisites,
        progress,
      };
    });
  return {
    total: items.length,
    completed: items.filter((i) => i.state === 'completed').length,
    known: items.filter((i) => i.state === 'known').length,
    started: items.filter((i) => i.progress.status === 'started').length,
    items,
  };
}

function serializeGoal(row) {
  if (!row) return null;
  // The stored category for a program goal is NULL; the path scope is the
  // program's category, carried on the joined program row.
  const category = row.category || row.program_category || null;
  return {
    id: String(row.id),
    kind: row.kind,
    programId: row.program_id ? String(row.program_id) : null,
    programSlug: row.program_slug || null,
    category,
    title: row.program_slug || category || null,
    isCurrent: row.is_current === true,
    status: row.status,
    createdAt: row.created_at,
  };
}

async function loadCurrentGoal(client, userId) {
  const { rows } = await client.query(
    `SELECT g.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_goals g
       LEFT JOIN learn_programs p ON p.id = g.program_id
      WHERE g.user_id = $1 AND g.status = 'active'
      ORDER BY g.is_current DESC, g.created_at DESC
      LIMIT 1`,
    [userId],
  );
  return rows[0] || null;
}

async function loadGoals(client, userId) {
  const { rows } = await client.query(
    `SELECT g.*, p.slug AS program_slug, p.category AS program_category
       FROM learner_goals g
       LEFT JOIN learn_programs p ON p.id = g.program_id
      WHERE g.user_id = $1 AND g.status = 'active'
      ORDER BY g.is_current DESC, g.created_at DESC`,
    [userId],
  );
  return rows;
}

async function loadBaseline(client, userId) {
  const { rows } = await client.query(
    `SELECT skill_name, level FROM learner_skill_baseline
      WHERE user_id = $1 ORDER BY skill_name ASC`,
    [userId],
  );
  return rows;
}

async function loadCompletions(client, userId) {
  const { rows } = await client.query(
    `SELECT guide_id FROM user_guide_completions WHERE user_id = $1`,
    [userId],
  );
  return new Set(rows.map((r) => String(r.guide_id)));
}

// D-888 (806): completion timestamps for the progress read and the
// receipt. A completion without a row here is not a completion at all.
async function loadCompletionDetails(client, userId) {
  const { rows } = await client.query(
    `SELECT guide_id, completed_at FROM user_guide_completions WHERE user_id = $1`,
    [userId],
  );
  return new Map(rows.map((r) => [String(r.guide_id), r.completed_at]));
}

// D-888 (806): earliest open per guide for this learner. guide_view_events
// rows with a NULL user_id are anonymous and never count as a start.
async function loadLessonViews(client, userId) {
  const { rows } = await client.query(
    `SELECT guide_id, MIN(viewed_at) AS first_viewed_at
       FROM guide_view_events
      WHERE user_id = $1
      GROUP BY guide_id`,
    [userId],
  );
  return new Map(rows.map((r) => [String(r.guide_id), r.first_viewed_at]));
}

async function loadPrerequisites(client, guideIds) {
  const map = new Map();
  if (!guideIds.length) return map;
  const { rows } = await client.query(
    `SELECT guide_id, prerequisite_guide_id
       FROM learn_guide_prerequisites
      WHERE guide_id = ANY($1)`,
    [guideIds],
  );
  rows.forEach((r) => {
    const key = String(r.guide_id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(String(r.prerequisite_guide_id));
  });
  return map;
}

async function loadActivePrograms(client) {
  const { rows } = await client.query(
    `SELECT id, slug, category FROM learn_programs
      WHERE is_active = TRUE ORDER BY slug`,
  );
  return rows;
}

async function loadPreferredLanguage(client, userId) {
  const { rows } = await client.query(
    `SELECT preferred_language FROM users WHERE id = $1`,
    [userId],
  );
  return normalizePreferredLanguage(rows[0]?.preferred_language);
}

// D-887 (805): one read for the Start learning screen. Guide content is
// English-only today, so translationAvailable is false whenever the
// learner's preferred language is not English — the UI says so honestly
// instead of presenting English as a translation.
async function getLearnerState(userId) {
  const guides = await loadPublishedGuides(pool);
  const [goalRow, goalRows, baselineRows, completions, programs, preferredLanguage, views, completionTimes] = await Promise.all([
    loadCurrentGoal(pool, userId),
    loadGoals(pool, userId),
    loadBaseline(pool, userId),
    loadCompletions(pool, userId),
    loadActivePrograms(pool),
    loadPreferredLanguage(pool, userId),
    loadLessonViews(pool, userId),
    loadCompletionDetails(pool, userId),
  ]);
  const goal = serializeGoal(goalRow);
  const guideIds = goal
    ? guides.filter((g) => g.category === goal.category).map((g) => g.id)
    : [];
  const prerequisites = await loadPrerequisites(pool, guideIds);
  const baseline = new Map(baselineRows.map((r) => [r.skill_name, r.level]));
  const vocabulary = skillVocabulary(guides).map((name) => ({
    name,
    level: baseline.get(name) || null,
  }));
  const path = buildPath({ guides, goal, completions, baseline, prerequisites, views, completionTimes });
  return {
    goal,
    goals: goalRows.map(serializeGoal),
    programs: programs.map((p) => ({ id: String(p.id), slug: p.slug, category: p.category })),
    categories: guideCategories(guides),
    path,
    baseline: baselineRows.map((r) => ({ skillName: r.skill_name, level: r.level })),
    skills: vocabulary,
    completions: [...completions].sort(),
    language: {
      preferredLanguage,
      contentLanguage: CONTENT_LANGUAGE,
      translationAvailable: preferredLanguage === CONTENT_LANGUAGE,
    },
  };
}

// D-888 (806): the full progress view for the current goal — the same
// derivation as the path in getLearnerState, plus enrollment progress
// (total/completed guides per enrolled program, derived from the same
// stored completions, never self-declared).
async function getLearnerProgress(userId) {
  const guides = await loadPublishedGuides(pool);
  const [goalRow, completions, views, completionTimes] = await Promise.all([
    loadCurrentGoal(pool, userId),
    loadCompletions(pool, userId),
    loadLessonViews(pool, userId),
    loadCompletionDetails(pool, userId),
  ]);
  const goal = serializeGoal(goalRow);
  const guideIds = goal
    ? guides.filter((g) => g.category === goal.category).map((g) => g.id)
    : [];
  const prerequisites = await loadPrerequisites(pool, guideIds);
  const baselineRows = await loadBaseline(pool, userId);
  const baseline = new Map(baselineRows.map((r) => [r.skill_name, r.level]));
  const path = buildPath({ guides, goal, completions, baseline, prerequisites, views, completionTimes });
  const { rows: enrollmentRows } = await pool.query(
    `SELECT e.status, e.enrolled_at, e.completed_at, p.slug, p.category
       FROM learn_enrollments e
       JOIN learn_programs p ON p.id = e.program_id
      WHERE e.user_id = $1
      ORDER BY e.enrolled_at DESC`,
    [userId],
  );
  const enrollments = enrollmentRows.map((row) => {
    const categoryGuides = guides.filter((g) => g.category === row.category);
    const completedGuides = categoryGuides.filter((g) => completions.has(g.id)).length;
    return {
      programSlug: row.slug,
      category: row.category,
      status: row.status,
      enrolledAt: row.enrolled_at,
      completedAt: row.completed_at,
      totalGuides: categoryGuides.length,
      completedGuides,
    };
  });
  return { goal, path, enrollments };
}

// D-886 (804): prerequisites unmet for this learner, inside the caller's
// transaction so the completion gate reads the same snapshot as the insert.
async function unmetPrerequisites(client, userId, guideId) {
  const { rows } = await client.query(
    `SELECT p.prerequisite_guide_id AS id, g.title AS title
       FROM learn_guide_prerequisites p
       LEFT JOIN learn_guides g ON g.id = p.prerequisite_guide_id
      WHERE p.guide_id = $1
        AND NOT EXISTS (
          SELECT 1 FROM user_guide_completions c
           WHERE c.user_id = $2 AND c.guide_id = p.prerequisite_guide_id
        )
      ORDER BY p.prerequisite_guide_id ASC`,
    [guideId, userId],
  );
  return rows.map((r) => ({ id: String(r.id), title: r.title || String(r.id) }));
}

// D-886 (804): a cycle would lock every guide in the loop forever, so the
// admin write is refused when the new prerequisite can already reach the
// guide through existing edges.
async function wouldCreateCycle(client, guideId, prerequisiteGuideId) {
  const { rows } = await client.query(
    `WITH RECURSIVE chain(guide_id) AS (
       SELECT $2::text
       UNION
       SELECT p.prerequisite_guide_id
         FROM learn_guide_prerequisites p
         JOIN chain c ON c.guide_id = p.guide_id
     )
     SELECT 1 FROM chain WHERE guide_id = $1 LIMIT 1`,
    [guideId, prerequisiteGuideId],
  );
  return rows.length > 0;
}

module.exports = {
  CONTENT_LANGUAGE,
  SUPPORTED_LANGUAGES,
  normalizePreferredLanguage,
  loadPublishedGuides,
  guideCategories,
  skillVocabulary,
  buildPath,
  serializeGoal,
  loadCurrentGoal,
  loadGoals,
  loadBaseline,
  loadCompletions,
  loadCompletionDetails,
  loadLessonViews,
  loadPrerequisites,
  loadActivePrograms,
  loadPreferredLanguage,
  getLearnerState,
  getLearnerProgress,
  unmetPrerequisites,
  wouldCreateCycle,
};
