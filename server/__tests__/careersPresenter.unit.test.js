'use strict';

/**
 * A11 (Dec 1 audit batch): presentForEmployer is the one identity-hidden
 * presenter for the employer list, detail card, messages and extras.
 * While identity is hidden it must strip city, cover letter,
 * headline/summary (added_by_applicant), shared facts and screener
 * answers; the pass/fail signal and the offer-stage reveal stay.
 */

const { presentForEmployer } = require('../services/careers/applications');

const baseApp = {
  id: 42,
  opening_id: 7,
  applicant_number: 3,
  first_name: 'Ada',
  last_name: 'Lovelace',
  applicant_email: 'ada@example.com',
  phone: '+1-555-0100',
  city: 'Springfield',
  country_code: 'US',
  timezone: 'America/New_York',
  languages: ['en'],
  stage: 'screening',
  source: 'organic',
  is_guest: false,
  authorized_to_work: true,
  needs_sponsorship: false,
  work_auth_country: 'US',
  preferred_location_ids: [1],
  cover_letter: 'Dear hiring team, I am Ada and I live in Springfield.',
  resume_storage_key: 'resumes/42.pdf',
  resume_url: null,
  accommodation_requested: false,
  profile_snapshot: {
    facts: [{ fact_type: 'years_experience', value: 5 }],
    added_by_you: { headline: 'Senior analyst', summary: 'Ten years in Springfield logistics.' },
  },
  rejection_reason_code: null,
  screener_passed: true,
  screener_answers: { answers: [{ question_id: 1, prompt: 'Why here?', answer: 'I grew up in Springfield.' }] },
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  hide_identity_until_offer: true,
};

describe('presentForEmployer identity hiding', () => {
  test('strips identity-bearing fields while hidden', () => {
    const card = presentForEmployer(baseApp, { includeScreenerAnswers: true });
    expect(card.identity_hidden).toBe(true);
    expect(card.display_name).toBeNull();
    expect(card.email).toBeNull();
    expect(card.phone).toBeNull();
    expect(card.city).toBeNull();
    expect(card.cover_letter).toBeNull();
    expect(card.added_by_applicant).toBeNull();
    expect(card.shared_facts).toEqual([]);
    expect(card.resume_url).toBeNull();
    expect(card.screener_answers).toBeNull();
    // Signals that carry no identity stay.
    expect(card.screener_passed).toBe(true);
    expect(card.has_resume).toBe(true);
    expect(card.stage).toBe('screening');
  });

  test('reveals everything at the offer stage', () => {
    const card = presentForEmployer(
      { ...baseApp, stage: 'offer' },
      { includeScreenerAnswers: true }
    );
    expect(card.identity_hidden).toBe(false);
    expect(card.display_name).toBe('Ada Lovelace');
    expect(card.email).toBe('ada@example.com');
    expect(card.city).toBe('Springfield');
    expect(card.cover_letter).toBe(baseApp.cover_letter);
    expect(card.added_by_applicant).toEqual({ headline: 'Senior analyst', summary: 'Ten years in Springfield logistics.' });
    expect(card.shared_facts).toEqual(baseApp.profile_snapshot.facts);
    expect(card.screener_answers).toEqual(baseApp.screener_answers);
  });

  test('shows everything when the opening does not hide identity', () => {
    const card = presentForEmployer(
      { ...baseApp, hide_identity_until_offer: false },
      { includeScreenerAnswers: true }
    );
    expect(card.identity_hidden).toBe(false);
    expect(card.city).toBe('Springfield');
    expect(card.screener_answers).toEqual(baseApp.screener_answers);
  });

  test('list cards do not carry screener answers', () => {
    const card = presentForEmployer(baseApp);
    expect(card).not.toHaveProperty('screener_answers');
  });
});
