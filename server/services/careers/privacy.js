'use strict';
const compensation = require('../../security/careerOfferCompensation');
const { readAnswers } = require('../../security/careerScreenerAnswers');
const { readCoverLetter } = require('../../security/careerApplicationCoverLetter');

// Careers data in the privacy export and account erasure (careers spec
// §12.6, fixes C-11). Applications keep their de-identified stage history
// for statistics; anything still inside its retention period or under a
// legal hold is kept until retention_until and anonymized by the sweep.

const { decrypt } = require('../../utils/encryption');
const { anonymizeApplication, stampDecision } = require('./retention');
const {queueReleasedResume}=require('./resumeReferences');
const { FINAL_STAGES } = require('../careerCatalog');

async function exportData(conn, userId) {
  const q = async (sql, params = [userId]) => (await conn.query(sql, params)).rows;
  const applications = await q(
    `SELECT a.id, a.opening_id, o.title AS opening_title, a.stage, a.source, a.created_at, a.updated_at, a.decided_at,
            a.retention_until, a.applicant_email, a.first_name, a.last_name, a.phone, a.city, a.country_code, a.languages,
            a.cover_letter, a.anonymized_at AS __cover_anonymized_at, a.resume_url, a.authorized_to_work, a.needs_sponsorship, a.preferred_location_ids,
            a.profile_snapshot, a.rejection_reason_code, a.rejection_requirement, a.rejection_fact_type,
            a.accommodation_requested, a.ai_notice_shown, a.is_guest, a.screener_answers, a.screener_passed, a.employer_viewed_at
       FROM career_applications a JOIN career_openings o ON o.id = a.opening_id
      WHERE a.user_id = $1 ORDER BY a.created_at`
  );
  const ids = applications.map((a) => a.id);
  const byApp = async (sql) => (ids.length ? (await conn.query(sql, [ids])).rows : []);
  const eeoRows = await byApp('SELECT application_id, ciphertext FROM careers_private.career_eeo_responses WHERE application_id = ANY($1::bigint[])');
  const eeo = eeoRows.map((r) => {
    try { return { application_id: r.application_id, answers: JSON.parse(decrypt(r.ciphertext, { purpose: 'identity', table: 'careers_private.career_eeo_responses', column: 'ciphertext', rowId: r.application_id })) }; } catch { return { application_id: r.application_id, answers: null }; }
  });
  return {
    careers: {
      profile: (await q('SELECT * FROM career_profiles WHERE user_id = $1'))[0] || null,
      share_settings: (await q('SELECT visibility, hidden_fact_types, career_offers_opt_in, updated_at FROM career_profile_share_current WHERE user_id = $1'))[0] || null,
      facts: await q('SELECT fact_type, category, value, sample_size, source, computed_at FROM career_profile_facts WHERE user_id = $1'),
      share_ledger: await q('SELECT action, audience, fact_types, policy_version, created_at FROM career_profile_share_events WHERE user_id = $1 ORDER BY id'),
      profile_views: await q(
        `SELECT l.context, l.business_id, b.business_name, l.application_id, l.fact_types, l.created_at
           FROM career_profile_access_log l LEFT JOIN businesses b ON b.id = l.business_id
          WHERE l.subject_user_id = $1 ORDER BY l.created_at`
      ),
      muted_businesses: await q('SELECT business_id, created_at FROM career_profile_mutes WHERE user_id = $1'),
      fact_disputes: await q('SELECT fact_type, reason, status, resolution_note, created_at, resolved_at FROM career_fact_disputes WHERE user_id = $1'),
      invitations: await q('SELECT business_id, opening_id, reason_code, message, status, created_at, expires_at FROM career_invitations WHERE user_id = $1'),
      applications: applications.map(({__cover_anonymized_at,...row})=>({...row,cover_letter:readCoverLetter(row.cover_letter,row.id,{openingId:row.opening_id,anonymizedAt:__cover_anonymized_at}),screener_answers:readAnswers(row.screener_answers,row.id,{openingId:row.opening_id,anonymizedAt:__cover_anonymized_at})})),
      application_events: await byApp('SELECT application_id, from_stage, to_stage, reason_code, created_at FROM career_application_events WHERE application_id = ANY($1::bigint[]) ORDER BY id'),
      interviews: await byApp('SELECT application_id, scheduled_at, timezone, mode, location, status FROM career_interviews WHERE application_id = ANY($1::bigint[])'),
      offers: compensation.mode.strictRead ? (await byApp(
        `SELECT of.id,of.application_id,of.title,of.pay_period,of.currency_code,of.start_date,of.expires_at,of.status,of.conditions,
                of.employer_model,of.first_shift,of.created_at,of.decided_at,${compensation.snapshotProjection('of')},${compensation.shadowProjection}
           FROM career_offers of ${compensation.join('of')} WHERE of.application_id = ANY($1::bigint[]) AND of.status <> 'awaiting_approval'`
      )).map(row=>{const result=compensation.hydrate(row,{kind:'snapshot'});delete result.id;return result;}) : await byApp(
        `SELECT application_id, title, pay_cents, pay_period, currency_code, start_date, expires_at, status, conditions,
                employer_model, first_shift, accepted_terms_snapshot, created_at, decided_at
           FROM career_offers WHERE application_id = ANY($1::bigint[]) AND status <> 'awaiting_approval'`
      ),
      eeo_self_identification: eeo,
      background_checks: await q('SELECT application_id, provider, package, status, consent_at, completed_at, created_at FROM career_background_checks WHERE user_id = $1'),
      onboarding_runs: await q('SELECT id, application_id, business_id, status, created_at, finished_at FROM career_onboarding_runs WHERE user_id = $1'),
      employer_of_record: await q('SELECT business_id, partner, partner_worker_ref, status, started_at, ended_at FROM career_eor_assignments WHERE user_id = $1'),
      // Marketplace (docs/careers/marketplace.md §11).
      saved_jobs: await q('SELECT opening_id, status, created_at, updated_at FROM career_saved_jobs WHERE user_id = $1'),
      followed_employers: await q('SELECT business_id, is_platform, created_at FROM career_employer_follows WHERE user_id = $1'),
      job_alerts: await q('SELECT name, criteria, frequency, channels, paused, created_at, last_sent_at FROM career_job_alerts WHERE user_id = $1'),
      messages: await byApp(
        `SELECT t.application_id, m.sender_side, CASE WHEN m.hidden_at IS NULL THEN m.body END AS body, m.created_at
           FROM career_messages m JOIN career_message_threads t ON t.id = m.thread_id
          WHERE t.application_id = ANY($1::bigint[]) ORDER BY m.id`
      ),
      interview_proposals: await byApp(
        `SELECT p.application_id, p.mode, p.duration_minutes, p.timezone, p.status, p.candidate_message, p.expires_at,
                (SELECT json_agg(s.starts_at ORDER BY s.starts_at) FROM career_interview_proposal_slots s WHERE s.proposal_id = p.id) AS slots
           FROM career_interview_proposals p WHERE p.application_id = ANY($1::bigint[])`
      ),
      work_history: await q('SELECT employer_name, title, city, start_month, end_month, is_current, description, source FROM career_profile_work_history WHERE user_id = $1'),
      education: await q('SELECT school, credential, field_of_study, start_year, end_year, source FROM career_profile_education WHERE user_id = $1'),
      licenses: await q('SELECT name, issuer, region, issued_on, expires_on, source FROM career_profile_licenses WHERE user_id = $1'),
      screener_defaults: await q('SELECT preset_code, answer, updated_at FROM career_profile_screener_defaults WHERE user_id = $1'),
      company_reviews: await q(
        `SELECT business_id, relationship, job_title, overall, work_life, pay_benefits, security_advancement, management, culture,
                headline, pros, cons, status, created_at FROM career_company_reviews WHERE author_user_id = $1`
      ),
      company_questions: await q('SELECT business_id, body, status, created_at FROM career_company_questions WHERE author_user_id = $1'),
      company_answers: await q('SELECT question_id, body, status, created_at FROM career_company_answers WHERE author_user_id = $1'),
      salary_reports: await q('SELECT business_id, job_title, pay_amount, pay_period, currency_code, created_at FROM career_salary_reports WHERE author_user_id = $1'),
      opening_reports: await q('SELECT opening_id, reason, created_at FROM career_opening_reports WHERE reporter_user_id = $1'),
      calendar_connections: await q('SELECT provider, connected_at, last_used_at FROM career_calendar_connections WHERE user_id = $1'),
      interview_availability: await q('SELECT business_id, is_platform, weekday, start_minute, end_minute, timezone FROM career_interview_availability WHERE user_id = $1'),
      referral_code: (await q('SELECT code, created_at, disabled_at FROM career_referral_codes WHERE user_id = $1'))[0] || null,
    },
  };
}

/**
 * Erase a worker's careers data inside the caller's transaction.
 * Returns a summary and the storage keys to delete after commit.
 */
async function erase(conn, userId) {
  const summary = { anonymized: 0, withdrawn: 0, held: 0, storageKeys: [] };
  // Same lock order as all authenticated profile/snapshot writers.
  await conn.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId]);
  const {rows:[profile]}=await conn.query('SELECT resume_storage_key FROM career_profiles WHERE user_id=$1 FOR UPDATE',[userId]);
  const { rows: apps } = await conn.query(
    `SELECT id, stage, retention_until, legal_hold, resume_storage_key FROM career_applications
      WHERE user_id = $1 AND anonymized_at IS NULL FOR UPDATE`,
    [userId]
  );
  for (const app of apps) {
    if (!FINAL_STAGES.includes(app.stage)) {
      // Active applications are withdrawn and their offers closed (C-03).
      await conn.query(`UPDATE career_applications SET stage = 'withdrawn', updated_at = NOW() WHERE id = $1`, [app.id]);
      await conn.query(
        `UPDATE career_offers SET status = 'withdrawn', decided_at = NOW(), withdrawn_reason = 'account_deleted'
          WHERE application_id = $1 AND status IN ('pending','awaiting_approval')`,
        [app.id]
      );
      await conn.query(
        `INSERT INTO career_application_events (application_id, actor_user_id, from_stage, to_stage, reason_code, metadata)
         VALUES ($1, NULL, $2, 'withdrawn', 'withdrew_interest', '{"account_deleted":true}'::jsonb)`,
        [app.id, app.stage]
      );
      app.retention_until = await stampDecision(conn, app.id, {});
      summary.withdrawn += 1;
    }
    const stillHeld = app.legal_hold || (app.retention_until && new Date(app.retention_until) >= new Date(new Date().toISOString().slice(0, 10)));
    if (stillHeld) {
      // Kept for the legal minimum, but cut loose from the account now:
      // the retention sweep anonymizes it on retention_until.
      await conn.query('UPDATE career_applications SET user_id = NULL, profile_snapshot = NULL, updated_at = NOW() WHERE id = $1', [app.id]);
      summary.held += 1;
    } else {
      const outcome=await anonymizeApplication(conn,app.id,{deferResumeCleanup:true});
      if(outcome.anonymized){summary.anonymized+=1;if(outcome.resumeKey)summary.storageKeys.push(outcome.resumeKey);}
    }
  }
  if (profile?.resume_storage_key) summary.storageKeys.push(profile.resume_storage_key);

  await conn.query("SELECT set_config('careers.erasure', 'on', true)");
  await conn.query('DELETE FROM career_profile_share_events WHERE user_id = $1', [userId]);
  await conn.query("SELECT set_config('careers.erasure', 'off', true)");
  await conn.query('DELETE FROM career_profile_share_current WHERE user_id = $1', [userId]);
  await conn.query('DELETE FROM career_profile_facts WHERE user_id = $1', [userId]);
  await conn.query('DELETE FROM career_profile_access_log WHERE subject_user_id = $1', [userId]);
  await conn.query('DELETE FROM career_profile_mutes WHERE user_id = $1', [userId]);
  await conn.query('DELETE FROM career_fact_disputes WHERE user_id = $1', [userId]);
  await conn.query('DELETE FROM career_invitations WHERE user_id = $1', [userId]);
  await conn.query('DELETE FROM career_profiles WHERE user_id = $1', [userId]);
  // Marketplace data (docs/careers/marketplace.md §11). The user's own
  // content is deleted; business records keep only an unlinked trace.
  for (const table of [
    'career_saved_jobs', 'career_employer_follows', 'career_job_alerts', 'career_profile_screener_defaults',
    'career_profile_work_history', 'career_profile_education', 'career_profile_licenses',
    'career_calendar_connections', 'career_calendar_oauth_states', 'career_interview_availability',
    'career_talent_shortlist_members', 'career_candidate_alert_hits',
  ]) {
    await conn.query(`DELETE FROM ${table} WHERE user_id = $1`, [userId]);
  }
  await conn.query('DELETE FROM career_company_reviews WHERE author_user_id = $1', [userId]);
  await conn.query('DELETE FROM career_company_answers WHERE author_user_id = $1', [userId]);
  await conn.query('DELETE FROM career_company_questions WHERE author_user_id = $1', [userId]);
  await conn.query('DELETE FROM career_salary_reports WHERE author_user_id = $1', [userId]);
  await conn.query('DELETE FROM career_company_review_reports WHERE reporter_user_id = $1', [userId]);
  await conn.query('UPDATE career_opening_reports SET reporter_user_id = NULL, reporter_ip_hash = NULL WHERE reporter_user_id = $1', [userId]);
  await conn.query('UPDATE career_message_reports SET reporter_user_id = NULL WHERE reporter_user_id = $1', [userId]);
  // Messages left in applications kept for retention lose the account link.
  await conn.query('UPDATE career_messages SET sender_user_id = NULL WHERE sender_user_id = $1', [userId]);
  // Referral ledger rows are accounting records: the code is disabled, not deleted.
  await conn.query('UPDATE career_referral_codes SET disabled_at = COALESCE(disabled_at, NOW()) WHERE user_id = $1', [userId]);
  // Background-check rows follow the application's retention: status
  // only, unlinked from the account. The report itself stays at Checkr.
  await conn.query('UPDATE career_background_checks SET user_id = NULL, invitation_url = NULL WHERE user_id = $1', [userId]);
  await conn.query('UPDATE career_onboarding_runs SET user_id = NULL WHERE user_id = $1', [userId]);
  await conn.query('UPDATE career_eor_assignments SET user_id = NULL WHERE user_id = $1', [userId]);

  let files=0;
  if(summary.storageKeys.length){
    const {enqueueStorageDeletion}=require('../storageCleanupService');
    for(const key of [...new Set(summary.storageKeys)])
      if(await queueReleasedResume(conn,key,'careers_erasure',enqueueStorageDeletion))files++;
  }
  return { careers: { anonymized: summary.anonymized, withdrawn: summary.withdrawn, held: summary.held, files } };
}

module.exports = { exportData, erase };
