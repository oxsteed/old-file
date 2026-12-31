'use strict';
// Learner/G16 checkpoint (D-2383/D-2384): B20 provenance without
// reversing D-992, and the 805 coverage code leg without content ops.
const fs = require('fs');
const path = require('path');
const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');

describe('D-2383 session provenance', () => {
  const { serializeSession } = require('../services/learnerCohorts');
  const base = {
    id: 's1', cohort_id: 'c1', title: 'T', duration_minutes: 60,
    mode: 'online', status: 'completed',
    scheduled_at: '2026-12-01T10:00:00.000Z',
  };
  test('record created after scheduled end is recordedAfterSession', () => {
    expect(serializeSession({ ...base, created_at: '2026-12-02T10:00:00.000Z' }).recordedAfterSession).toBe(true);
    expect(serializeSession({ ...base, created_at: '2026-12-01T11:00:00.000Z' }).recordedAfterSession).toBe(true);
  });
  test('planned session is not flagged; invalid dates never flag', () => {
    expect(serializeSession({ ...base, created_at: '2026-11-30T10:00:00.000Z' }).recordedAfterSession).toBe(false);
    expect(serializeSession({ ...base, created_at: null }).recordedAfterSession).toBe(false);
  });
  test('past sessions remain creatable (D-992 not reversed) and both UIs show provenance', () => {
    expect(read('server/services/learnerCohorts.js')).not.toContain('scheduled_at must be in the future');
    expect(read('client/src/admin/pages/LearnCohortsAdmin.jsx')).toContain('adminLearnCohorts.recordedAfterSession');
    expect(read('client/src/pages/LearnModePage.jsx')).toContain('learn.runCohorts.recordedAfterSession');
  });
});

describe('D-2384 translation coverage', () => {
  test('coverage route is admin-gated and registered before :id translations', () => {
    const routes = read('server/routes/learn.js');
    const coverage = routes.indexOf("'/admin/guides/translations/coverage'");
    const perGuide = routes.indexOf("'/admin/guides/:id/translations'");
    expect(coverage).toBeGreaterThan(-1);
    expect(coverage).toBeLessThan(perGuide);
    expect(routes.slice(coverage, coverage + 200)).toContain("requirePermission('moderate_content')");
  });
  test('coverage counts published guides only; untranslated published guides state English-only', () => {
    const controller = read('server/controllers/learnController.js');
    expect(controller).toContain('adminGuideTranslationCoverage');
    expect(controller).toContain("g.status = 'published'");
    expect(controller).toContain("contentLanguage: t ? lang : 'en'");
    expect(controller).toContain("translationAvailable: lang === 'en' || !!t");
    expect(read('client/src/admin/pages/LearnMentorsAdmin.jsx')).toContain('translationCoverageUnavailable');
  });
  test('new strings exist in all five locales', () => {
    for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
      const d = JSON.parse(read(`client/src/locales/${lang}.json`));
      expect(d.learn.runCohorts.recordedAfterSession).toBeTruthy();
      expect(d.adminLearnCohorts.recordedAfterSession).toBeTruthy();
      expect(d.adminLearnMentors.translationCoverageTitle).toBeTruthy();
      expect(d.adminLearnMentors.translationCoverageLine).toContain('{{missing}}');
      expect(d.adminLearnMentors.translationCoverageUnavailable).toBeTruthy();
    }
  });
});
