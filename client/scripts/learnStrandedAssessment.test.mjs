import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const root = path.resolve(import.meta.dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const catalog = (lang) => JSON.parse(read(`src/locales/${lang}.json`));
const LANGUAGES = ['en', 'es', 'fr', 'ht', 'ar'];

const page = read('src/pages/LearnModePage.jsx');
const routes = read('../server/routes/learn.js');
const mentoringController = read('../server/controllers/learnerMentoringController.js');
const assessmentController = read('../server/controllers/learnerAssessmentController.js');

// G16-A8 (815): a reassignment strands in-flight assessments on the
// old match. The reassignment result lists them, the mentoring tab
// offers one-tap withdraw-and-re-request against the new mentor, and
// the assessments tab offers the same action durably for any
// requested assessment whose match closed (matchStatus).
test('reassignment result carries the stranded assessments', () => {
  assert.match(mentoringController, /listStrandedAssessments\(client, matchId\)/);
  assert.match(mentoringController, /strandedAssessments,/);
  assert.match(mentoringController, /learn_assessment_stranded/);
});

test('re-request endpoint withdraws the old row and opens a fresh request in one transaction', () => {
  assert.match(routes, /router\.post\('\/learner\/assessments\/:id\/re-request',\s+authenticate, reRequestAssessment\)/);
  assert.match(assessmentController, /async function reRequestAssessment/);
  assert.match(assessmentController, /code: 'assessment_not_stranded'/);
  assert.match(assessmentController, /SET status = 'withdrawn'/);
  assert.match(assessmentController, /INSERT INTO learner_skill_assessments \(learner_id, assessor_id, match_id, skill_name, rubric_id\)/);
});

test('mentoring tab shows the stranded list with a one-tap re-request to the new mentor', () => {
  assert.match(page, /strandedAfterReassign/);
  assert.match(page, /res\.data\?\.strandedAssessments/);
  assert.match(page, /handleReRequest\(a\.id, strandedAfterReassign\.newMentorId\)/);
  assert.match(page, /learn\.getMentoring\.strandedTitle/);
  assert.match(page, /learn\.getMentoring\.strandedReRequest/);
});

test('assessments tab surfaces a stranded row durably and re-requests from an active match', () => {
  assert.match(page, /a\.status === 'requested' && a\.matchStatus === 'closed'/);
  assert.match(page, /handleReRequest\(a\.id, reRequestTarget\)/);
  assert.match(page, /learn\.assessSkills\.strandedNote/);
  assert.match(page, /learn\.assessSkills\.reRequestButton/);
  assert.match(page, /reRequestTarget = reRequestAssessor\[a\.id\] \|\| \(activeMentors\[0\] \|\| \{\}\)\.mentorId/);
});

test('stranded-assessment strings exist in all five locales with no em dashes', () => {
  const mentoringKeys = ['strandedTitle', 'strandedDesc', 'strandedReRequest'];
  const assessKeys = ['strandedNote', 'reRequestAssessorLabel', 'reRequestButton', 'reRequestError'];
  for (const lang of LANGUAGES) {
    const learn = catalog(lang).learn;
    for (const key of mentoringKeys) {
      assert.equal(typeof learn.getMentoring[key], 'string', `${lang} getMentoring.${key}`);
      assert.doesNotMatch(learn.getMentoring[key], /—/, `${lang} getMentoring.${key} has an em dash`);
    }
    for (const key of assessKeys) {
      assert.equal(typeof learn.assessSkills[key], 'string', `${lang} assessSkills.${key}`);
      assert.doesNotMatch(learn.assessSkills[key], /—/, `${lang} assessSkills.${key} has an em dash`);
    }
  }
});
