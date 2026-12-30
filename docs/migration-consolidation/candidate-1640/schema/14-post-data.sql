--
-- Name: le_tickets le_tickets_meter_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_tickets
    ADD CONSTRAINT le_tickets_meter_account_id_fkey FOREIGN KEY (meter_account_id) REFERENCES public.le_meter_accounts(id);


--
-- Name: le_tickets le_tickets_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_tickets
    ADD CONSTRAINT le_tickets_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_tickets le_tickets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_tickets
    ADD CONSTRAINT le_tickets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_towns le_towns_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_towns
    ADD CONSTRAINT le_towns_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: lead_quotes lead_quotes_accepted_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lead_quotes
    ADD CONSTRAINT lead_quotes_accepted_by_id_fkey FOREIGN KEY (accepted_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lead_quotes lead_quotes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lead_quotes
    ADD CONSTRAINT lead_quotes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: lead_quotes lead_quotes_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lead_quotes
    ADD CONSTRAINT lead_quotes_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.business_leads(id) ON DELETE CASCADE;


--
-- Name: learn_enrollments learn_enrollments_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_enrollments
    ADD CONSTRAINT learn_enrollments_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.learn_programs(id) ON DELETE CASCADE;


--
-- Name: learn_enrollments learn_enrollments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_enrollments
    ADD CONSTRAINT learn_enrollments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learn_guide_ai_suggestions learn_guide_ai_suggestions_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_ai_suggestions
    ADD CONSTRAINT learn_guide_ai_suggestions_guide_id_fkey FOREIGN KEY (guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: learn_guide_ai_suggestions learn_guide_ai_suggestions_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_ai_suggestions
    ADD CONSTRAINT learn_guide_ai_suggestions_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_guide_prerequisites learn_guide_prerequisites_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_prerequisites
    ADD CONSTRAINT learn_guide_prerequisites_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_guide_prerequisites learn_guide_prerequisites_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_prerequisites
    ADD CONSTRAINT learn_guide_prerequisites_guide_id_fkey FOREIGN KEY (guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: learn_guide_prerequisites learn_guide_prerequisites_prerequisite_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_prerequisites
    ADD CONSTRAINT learn_guide_prerequisites_prerequisite_guide_id_fkey FOREIGN KEY (prerequisite_guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: learn_guide_translations learn_guide_translations_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_translations
    ADD CONSTRAINT learn_guide_translations_guide_id_fkey FOREIGN KEY (guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: learn_guide_translations learn_guide_translations_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_translations
    ADD CONSTRAINT learn_guide_translations_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_guide_video_flags learn_guide_video_flags_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_flags
    ADD CONSTRAINT learn_guide_video_flags_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_guide_video_flags learn_guide_video_flags_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_flags
    ADD CONSTRAINT learn_guide_video_flags_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_guide_video_flags learn_guide_video_flags_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_flags
    ADD CONSTRAINT learn_guide_video_flags_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.learn_guide_videos(id) ON DELETE CASCADE;


--
-- Name: learn_guide_video_moderation_blocks learn_guide_video_moderation_blocks_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_moderation_blocks
    ADD CONSTRAINT learn_guide_video_moderation_blocks_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_guide_video_moderation_blocks learn_guide_video_moderation_blocks_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_moderation_blocks
    ADD CONSTRAINT learn_guide_video_moderation_blocks_guide_id_fkey FOREIGN KEY (guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: learn_guide_video_submissions learn_guide_video_submissions_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_submissions
    ADD CONSTRAINT learn_guide_video_submissions_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_guide_video_submissions learn_guide_video_submissions_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_submissions
    ADD CONSTRAINT learn_guide_video_submissions_guide_id_fkey FOREIGN KEY (guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: learn_guide_video_submissions learn_guide_video_submissions_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_submissions
    ADD CONSTRAINT learn_guide_video_submissions_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_guide_video_votes learn_guide_video_votes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_votes
    ADD CONSTRAINT learn_guide_video_votes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learn_guide_video_votes learn_guide_video_votes_video_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_votes
    ADD CONSTRAINT learn_guide_video_votes_video_id_fkey FOREIGN KEY (video_id) REFERENCES public.learn_guide_videos(id) ON DELETE CASCADE;


--
-- Name: learn_guide_videos learn_guide_videos_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_videos
    ADD CONSTRAINT learn_guide_videos_guide_id_fkey FOREIGN KEY (guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: learn_guide_videos learn_guide_videos_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_videos
    ADD CONSTRAINT learn_guide_videos_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_marketplace_clicks learn_marketplace_clicks_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_marketplace_clicks
    ADD CONSTRAINT learn_marketplace_clicks_guide_id_fkey FOREIGN KEY (guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: learn_marketplace_clicks learn_marketplace_clicks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_marketplace_clicks
    ADD CONSTRAINT learn_marketplace_clicks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_mentors learn_mentors_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_mentors
    ADD CONSTRAINT learn_mentors_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_mentors learn_mentors_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_mentors
    ADD CONSTRAINT learn_mentors_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learn_product_links learn_product_links_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_product_links
    ADD CONSTRAINT learn_product_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_skill_goal_mappings learn_skill_goal_mappings_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_skill_goal_mappings
    ADD CONSTRAINT learn_skill_goal_mappings_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_skill_goal_mappings learn_skill_goal_mappings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_skill_goal_mappings
    ADD CONSTRAINT learn_skill_goal_mappings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learn_video_review_notice_jobs learn_video_review_notice_jobs_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_video_review_notice_jobs
    ADD CONSTRAINT learn_video_review_notice_jobs_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learn_video_review_notice_jobs learn_video_review_notice_jobs_submission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_video_review_notice_jobs
    ADD CONSTRAINT learn_video_review_notice_jobs_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES public.learn_guide_video_submissions(id) ON DELETE CASCADE;


--
-- Name: learner_application_handoffs learner_application_handoffs_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_application_handoffs
    ADD CONSTRAINT learner_application_handoffs_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: learner_application_handoffs learner_application_handoffs_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_application_handoffs
    ADD CONSTRAINT learner_application_handoffs_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_application_handoffs learner_application_handoffs_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_application_handoffs
    ADD CONSTRAINT learner_application_handoffs_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: learner_application_handoffs learner_application_handoffs_portfolio_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_application_handoffs
    ADD CONSTRAINT learner_application_handoffs_portfolio_id_fkey FOREIGN KEY (portfolio_id) REFERENCES public.learner_portfolios(id) ON DELETE SET NULL;


--
-- Name: learner_application_result_links learner_application_result_links_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_application_result_links
    ADD CONSTRAINT learner_application_result_links_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: learner_application_result_links learner_application_result_links_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_application_result_links
    ADD CONSTRAINT learner_application_result_links_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_assessment_appeals learner_assessment_appeals_assessment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_appeals
    ADD CONSTRAINT learner_assessment_appeals_assessment_id_fkey FOREIGN KEY (assessment_id) REFERENCES public.learner_skill_assessments(id) ON DELETE CASCADE;


--
-- Name: learner_assessment_appeals learner_assessment_appeals_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_appeals
    ADD CONSTRAINT learner_assessment_appeals_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learner_assessment_appeals learner_assessment_appeals_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_appeals
    ADD CONSTRAINT learner_assessment_appeals_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_assessment_decisions learner_assessment_decisions_assessment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_decisions
    ADD CONSTRAINT learner_assessment_decisions_assessment_id_fkey FOREIGN KEY (assessment_id) REFERENCES public.learner_skill_assessments(id) ON DELETE CASCADE;


--
-- Name: learner_assessment_decisions learner_assessment_decisions_assessor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_decisions
    ADD CONSTRAINT learner_assessment_decisions_assessor_id_fkey FOREIGN KEY (assessor_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_assessment_rubric_criteria learner_assessment_rubric_criteria_rubric_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_rubric_criteria
    ADD CONSTRAINT learner_assessment_rubric_criteria_rubric_id_fkey FOREIGN KEY (rubric_id) REFERENCES public.learner_assessment_rubrics(id) ON DELETE CASCADE;


--
-- Name: learner_assessment_rubrics learner_assessment_rubrics_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_rubrics
    ADD CONSTRAINT learner_assessment_rubrics_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learner_business_plan_steps learner_business_plan_steps_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_business_plan_steps
    ADD CONSTRAINT learner_business_plan_steps_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.learner_business_plans(id) ON DELETE CASCADE;


--
-- Name: learner_business_plans learner_business_plans_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_business_plans
    ADD CONSTRAINT learner_business_plans_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_cohort_announcements learner_cohort_announcements_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_announcements
    ADD CONSTRAINT learner_cohort_announcements_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_cohort_announcements learner_cohort_announcements_cohort_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_announcements
    ADD CONSTRAINT learner_cohort_announcements_cohort_id_fkey FOREIGN KEY (cohort_id) REFERENCES public.learner_cohorts(id) ON DELETE CASCADE;


--
-- Name: learner_cohort_attendance learner_cohort_attendance_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_attendance
    ADD CONSTRAINT learner_cohort_attendance_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_cohort_attendance learner_cohort_attendance_marked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_attendance
    ADD CONSTRAINT learner_cohort_attendance_marked_by_fkey FOREIGN KEY (marked_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_cohort_attendance learner_cohort_attendance_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_attendance
    ADD CONSTRAINT learner_cohort_attendance_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.learner_cohort_sessions(id) ON DELETE CASCADE;


--
-- Name: learner_cohort_enrollments learner_cohort_enrollments_cohort_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_enrollments
    ADD CONSTRAINT learner_cohort_enrollments_cohort_id_fkey FOREIGN KEY (cohort_id) REFERENCES public.learner_cohorts(id) ON DELETE CASCADE;


--
-- Name: learner_cohort_enrollments learner_cohort_enrollments_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_enrollments
    ADD CONSTRAINT learner_cohort_enrollments_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_cohort_sessions learner_cohort_sessions_cohort_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_sessions
    ADD CONSTRAINT learner_cohort_sessions_cohort_id_fkey FOREIGN KEY (cohort_id) REFERENCES public.learner_cohorts(id) ON DELETE CASCADE;


--
-- Name: learner_cohort_sessions learner_cohort_sessions_facilitator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_sessions
    ADD CONSTRAINT learner_cohort_sessions_facilitator_id_fkey FOREIGN KEY (facilitator_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learner_cohorts learner_cohorts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohorts
    ADD CONSTRAINT learner_cohorts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_cohorts learner_cohorts_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohorts
    ADD CONSTRAINT learner_cohorts_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.learn_programs(id) ON DELETE CASCADE;


--
-- Name: learner_equipment_goals learner_equipment_goals_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_equipment_goals
    ADD CONSTRAINT learner_equipment_goals_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_first_assignment_items learner_first_assignment_items_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_first_assignment_items
    ADD CONSTRAINT learner_first_assignment_items_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.learner_first_assignments(id) ON DELETE CASCADE;


--
-- Name: learner_first_assignments learner_first_assignments_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_first_assignments
    ADD CONSTRAINT learner_first_assignments_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: learner_first_assignments learner_first_assignments_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_first_assignments
    ADD CONSTRAINT learner_first_assignments_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_first_assignments learner_first_assignments_mentor_checkin_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_first_assignments
    ADD CONSTRAINT learner_first_assignments_mentor_checkin_confirmed_by_fkey FOREIGN KEY (mentor_checkin_confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learner_first_assignments learner_first_assignments_mentor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_first_assignments
    ADD CONSTRAINT learner_first_assignments_mentor_id_fkey FOREIGN KEY (mentor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learner_goals learner_goals_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_goals
    ADD CONSTRAINT learner_goals_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.learn_programs(id) ON DELETE CASCADE;


--
-- Name: learner_goals learner_goals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_goals
    ADD CONSTRAINT learner_goals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_growth_goals learner_growth_goals_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_growth_goals
    ADD CONSTRAINT learner_growth_goals_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_growth_goals learner_growth_goals_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_growth_goals
    ADD CONSTRAINT learner_growth_goals_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.learn_programs(id) ON DELETE CASCADE;


--
-- Name: learner_languages learner_languages_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_languages
    ADD CONSTRAINT learner_languages_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_mentor_consents learner_mentor_consents_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_consents
    ADD CONSTRAINT learner_mentor_consents_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_mentor_consents learner_mentor_consents_mentor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_consents
    ADD CONSTRAINT learner_mentor_consents_mentor_id_fkey FOREIGN KEY (mentor_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_mentor_feedback learner_mentor_feedback_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_feedback
    ADD CONSTRAINT learner_mentor_feedback_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_mentor_feedback learner_mentor_feedback_mentor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_feedback
    ADD CONSTRAINT learner_mentor_feedback_mentor_id_fkey FOREIGN KEY (mentor_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_mentor_feedback learner_mentor_feedback_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_feedback
    ADD CONSTRAINT learner_mentor_feedback_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.learner_mentor_sessions(id) ON DELETE SET NULL;


--
-- Name: learner_mentor_feedback learner_mentor_feedback_submission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_feedback
    ADD CONSTRAINT learner_mentor_feedback_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES public.learner_practice_submissions(id) ON DELETE SET NULL;


--
-- Name: learner_mentor_matches learner_mentor_matches_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_matches
    ADD CONSTRAINT learner_mentor_matches_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_mentor_matches learner_mentor_matches_mentor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_matches
    ADD CONSTRAINT learner_mentor_matches_mentor_id_fkey FOREIGN KEY (mentor_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_mentor_sessions learner_mentor_sessions_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_sessions
    ADD CONSTRAINT learner_mentor_sessions_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_mentor_sessions learner_mentor_sessions_match_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_sessions
    ADD CONSTRAINT learner_mentor_sessions_match_id_fkey FOREIGN KEY (match_id) REFERENCES public.learner_mentor_matches(id) ON DELETE CASCADE;


--
-- Name: learner_mentor_sessions learner_mentor_sessions_mentor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_sessions
    ADD CONSTRAINT learner_mentor_sessions_mentor_id_fkey FOREIGN KEY (mentor_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_opportunity_filters learner_opportunity_filters_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_opportunity_filters
    ADD CONSTRAINT learner_opportunity_filters_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_opportunity_reminders learner_opportunity_reminders_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_opportunity_reminders
    ADD CONSTRAINT learner_opportunity_reminders_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_opportunity_reminders learner_opportunity_reminders_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_opportunity_reminders
    ADD CONSTRAINT learner_opportunity_reminders_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: learner_opportunity_shortlist learner_opportunity_shortlist_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_opportunity_shortlist
    ADD CONSTRAINT learner_opportunity_shortlist_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_opportunity_shortlist learner_opportunity_shortlist_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_opportunity_shortlist
    ADD CONSTRAINT learner_opportunity_shortlist_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: learner_portfolio_items learner_portfolio_items_portfolio_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_items
    ADD CONSTRAINT learner_portfolio_items_portfolio_id_fkey FOREIGN KEY (portfolio_id) REFERENCES public.learner_portfolios(id) ON DELETE CASCADE;


--
-- Name: learner_portfolio_items learner_portfolio_items_work_sample_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_items
    ADD CONSTRAINT learner_portfolio_items_work_sample_id_fkey FOREIGN KEY (work_sample_id) REFERENCES public.learner_work_samples(id) ON DELETE CASCADE;


--
-- Name: learner_portfolio_links learner_portfolio_links_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_links
    ADD CONSTRAINT learner_portfolio_links_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learner_portfolio_links learner_portfolio_links_portfolio_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_links
    ADD CONSTRAINT learner_portfolio_links_portfolio_id_fkey FOREIGN KEY (portfolio_id) REFERENCES public.learner_portfolios(id) ON DELETE CASCADE;


--
-- Name: learner_portfolio_shares learner_portfolio_shares_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_shares
    ADD CONSTRAINT learner_portfolio_shares_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learner_portfolio_shares learner_portfolio_shares_portfolio_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_shares
    ADD CONSTRAINT learner_portfolio_shares_portfolio_id_fkey FOREIGN KEY (portfolio_id) REFERENCES public.learner_portfolios(id) ON DELETE CASCADE;


--
-- Name: learner_portfolio_shares learner_portfolio_shares_viewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_shares
    ADD CONSTRAINT learner_portfolio_shares_viewer_id_fkey FOREIGN KEY (viewer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_portfolios learner_portfolios_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolios
    ADD CONSTRAINT learner_portfolios_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_practice_revision_requests learner_practice_revision_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_practice_revision_requests
    ADD CONSTRAINT learner_practice_revision_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_practice_revision_requests learner_practice_revision_requests_submission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_practice_revision_requests
    ADD CONSTRAINT learner_practice_revision_requests_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES public.learner_practice_submissions(id) ON DELETE CASCADE;


--
-- Name: learner_practice_submissions learner_practice_submissions_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_practice_submissions
    ADD CONSTRAINT learner_practice_submissions_guide_id_fkey FOREIGN KEY (guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: learner_practice_submissions learner_practice_submissions_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_practice_submissions
    ADD CONSTRAINT learner_practice_submissions_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learner_practice_submissions learner_practice_submissions_revision_of_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_practice_submissions
    ADD CONSTRAINT learner_practice_submissions_revision_of_id_fkey FOREIGN KEY (revision_of_id) REFERENCES public.learner_practice_submissions(id) ON DELETE CASCADE;


--
-- Name: learner_practice_submissions learner_practice_submissions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_practice_submissions
    ADD CONSTRAINT learner_practice_submissions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_program_exits learner_program_exits_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_program_exits
    ADD CONSTRAINT learner_program_exits_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_program_exits learner_program_exits_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_program_exits
    ADD CONSTRAINT learner_program_exits_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.learn_programs(id) ON DELETE CASCADE;


--
-- Name: learner_reminder_deliveries learner_reminder_deliveries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_reminder_deliveries
    ADD CONSTRAINT learner_reminder_deliveries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_reminder_settings learner_reminder_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_reminder_settings
    ADD CONSTRAINT learner_reminder_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_skill_assessments learner_skill_assessments_assessor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_skill_assessments
    ADD CONSTRAINT learner_skill_assessments_assessor_id_fkey FOREIGN KEY (assessor_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_skill_assessments learner_skill_assessments_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_skill_assessments
    ADD CONSTRAINT learner_skill_assessments_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_skill_assessments learner_skill_assessments_match_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_skill_assessments
    ADD CONSTRAINT learner_skill_assessments_match_id_fkey FOREIGN KEY (match_id) REFERENCES public.learner_mentor_matches(id) ON DELETE CASCADE;


--
-- Name: learner_skill_assessments learner_skill_assessments_rubric_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_skill_assessments
    ADD CONSTRAINT learner_skill_assessments_rubric_id_fkey FOREIGN KEY (rubric_id) REFERENCES public.learner_assessment_rubrics(id) ON DELETE RESTRICT;


--
-- Name: learner_skill_baseline learner_skill_baseline_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_skill_baseline
    ADD CONSTRAINT learner_skill_baseline_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_training_corrections learner_training_corrections_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_training_corrections
    ADD CONSTRAINT learner_training_corrections_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: learner_training_corrections learner_training_corrections_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_training_corrections
    ADD CONSTRAINT learner_training_corrections_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_work_samples learner_work_samples_learner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_work_samples
    ADD CONSTRAINT learner_work_samples_learner_id_fkey FOREIGN KEY (learner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: learner_work_samples learner_work_samples_submission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_work_samples
    ADD CONSTRAINT learner_work_samples_submission_id_fkey FOREIGN KEY (submission_id) REFERENCES public.learner_practice_submissions(id) ON DELETE CASCADE;


--
-- Name: legal_acceptance_ip_private legal_acceptance_ip_private_acceptance_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_acceptance_ip_private
    ADD CONSTRAINT legal_acceptance_ip_private_acceptance_id_fkey FOREIGN KEY (acceptance_id) REFERENCES public.user_legal_acceptances(id) ON DELETE CASCADE;


--
-- Name: legal_audit_log legal_audit_log_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_audit_log
    ADD CONSTRAINT legal_audit_log_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: legal_audit_log legal_audit_log_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_audit_log
    ADD CONSTRAINT legal_audit_log_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id);


--
-- Name: legal_audit_log legal_audit_log_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_audit_log
    ADD CONSTRAINT legal_audit_log_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.legal_document_sections(id);


--
-- Name: legal_audit_log legal_audit_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_audit_log
    ADD CONSTRAINT legal_audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: legal_change_notifications legal_change_notifications_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_change_notifications
    ADD CONSTRAINT legal_change_notifications_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: legal_change_notifications legal_change_notifications_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_change_notifications
    ADD CONSTRAINT legal_change_notifications_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id) ON DELETE CASCADE;


--
-- Name: legal_compliance_holds legal_compliance_holds_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_compliance_holds
    ADD CONSTRAINT legal_compliance_holds_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id) ON DELETE RESTRICT;


--
-- Name: legal_compliance_holds legal_compliance_holds_placed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_compliance_holds
    ADD CONSTRAINT legal_compliance_holds_placed_by_fkey FOREIGN KEY (placed_by) REFERENCES public.users(id);


--
-- Name: legal_data_retention legal_data_retention_archived_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_data_retention
    ADD CONSTRAINT legal_data_retention_archived_by_fkey FOREIGN KEY (archived_by) REFERENCES public.users(id);


--
-- Name: legal_data_retention legal_data_retention_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_data_retention
    ADD CONSTRAINT legal_data_retention_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id) ON DELETE RESTRICT;


--
-- Name: legal_dispute_references legal_dispute_references_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_dispute_references
    ADD CONSTRAINT legal_dispute_references_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id);


--
-- Name: legal_dispute_references legal_dispute_references_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_dispute_references
    ADD CONSTRAINT legal_dispute_references_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id);


--
-- Name: legal_document_approvals legal_document_approvals_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_approvals
    ADD CONSTRAINT legal_document_approvals_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id) ON DELETE CASCADE;


--
-- Name: legal_document_approvals legal_document_approvals_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_approvals
    ADD CONSTRAINT legal_document_approvals_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: legal_document_approvals legal_document_approvals_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_approvals
    ADD CONSTRAINT legal_document_approvals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: legal_document_drafts legal_document_drafts_approval_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_drafts
    ADD CONSTRAINT legal_document_drafts_approval_requested_by_fkey FOREIGN KEY (approval_requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: legal_document_drafts legal_document_drafts_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_drafts
    ADD CONSTRAINT legal_document_drafts_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: legal_document_sections legal_document_sections_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_sections
    ADD CONSTRAINT legal_document_sections_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: legal_document_sections legal_document_sections_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_sections
    ADD CONSTRAINT legal_document_sections_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id) ON DELETE CASCADE;


--
-- Name: legal_document_sections legal_document_sections_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_sections
    ADD CONSTRAINT legal_document_sections_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: legal_document_translations legal_document_translations_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_translations
    ADD CONSTRAINT legal_document_translations_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id) ON DELETE CASCADE;


--
-- Name: legal_document_translations legal_document_translations_published_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_translations
    ADD CONSTRAINT legal_document_translations_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.users(id);


--
-- Name: legal_document_translations legal_document_translations_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_translations
    ADD CONSTRAINT legal_document_translations_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: legal_document_translations legal_document_translations_translated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_translations
    ADD CONSTRAINT legal_document_translations_translated_by_fkey FOREIGN KEY (translated_by) REFERENCES public.users(id);


--
-- Name: legal_document_versions legal_document_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_versions
    ADD CONSTRAINT legal_document_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: legal_document_versions legal_document_versions_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_versions
    ADD CONSTRAINT legal_document_versions_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id) ON DELETE CASCADE;


--
-- Name: legal_document_versions legal_document_versions_published_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_versions
    ADD CONSTRAINT legal_document_versions_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.users(id);


--
-- Name: legal_documents legal_documents_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_documents
    ADD CONSTRAINT legal_documents_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: legal_documents legal_documents_published_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_documents
    ADD CONSTRAINT legal_documents_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.users(id);


--
-- Name: legal_documents legal_documents_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_documents
    ADD CONSTRAINT legal_documents_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: legal_documents legal_documents_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_documents
    ADD CONSTRAINT legal_documents_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: legal_notification_tracking legal_notification_tracking_notification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_notification_tracking
    ADD CONSTRAINT legal_notification_tracking_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES public.legal_change_notifications(id) ON DELETE CASCADE;


--
-- Name: legal_notification_tracking legal_notification_tracking_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_notification_tracking
    ADD CONSTRAINT legal_notification_tracking_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: legal_section_translations legal_section_translations_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_translations
    ADD CONSTRAINT legal_section_translations_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: legal_section_translations legal_section_translations_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_translations
    ADD CONSTRAINT legal_section_translations_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.legal_document_sections(id) ON DELETE CASCADE;


--
-- Name: legal_section_translations legal_section_translations_translated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_translations
    ADD CONSTRAINT legal_section_translations_translated_by_fkey FOREIGN KEY (translated_by) REFERENCES public.users(id);


--
-- Name: legal_section_versions legal_section_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_versions
    ADD CONSTRAINT legal_section_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: legal_section_versions legal_section_versions_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_versions
    ADD CONSTRAINT legal_section_versions_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id) ON DELETE CASCADE;


--
-- Name: legal_section_versions legal_section_versions_published_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_versions
    ADD CONSTRAINT legal_section_versions_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.users(id);


--
-- Name: legal_section_versions legal_section_versions_section_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_versions
    ADD CONSTRAINT legal_section_versions_section_id_fkey FOREIGN KEY (section_id) REFERENCES public.legal_document_sections(id) ON DELETE CASCADE;


--
-- Name: legal_translation_status legal_translation_status_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_translation_status
    ADD CONSTRAINT legal_translation_status_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id);


--
-- Name: legal_translation_status legal_translation_status_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_translation_status
    ADD CONSTRAINT legal_translation_status_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.legal_documents(id) ON DELETE CASCADE;


--
-- Name: lender_agreement_signatures lender_agreement_signatures_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_agreement_signatures
    ADD CONSTRAINT lender_agreement_signatures_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: lender_audit_events lender_audit_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_audit_events
    ADD CONSTRAINT lender_audit_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_commitments lender_commitments_lender_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_commitments
    ADD CONSTRAINT lender_commitments_lender_user_id_fkey FOREIGN KEY (lender_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: lender_commitments lender_commitments_proof_first_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_commitments
    ADD CONSTRAINT lender_commitments_proof_first_confirmed_by_fkey FOREIGN KEY (proof_first_confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_commitments lender_commitments_proof_rejected_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_commitments
    ADD CONSTRAINT lender_commitments_proof_rejected_by_fkey FOREIGN KEY (proof_rejected_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_commitments lender_commitments_proof_second_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_commitments
    ADD CONSTRAINT lender_commitments_proof_second_confirmed_by_fkey FOREIGN KEY (proof_second_confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_commitments lender_commitments_raise_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_commitments
    ADD CONSTRAINT lender_commitments_raise_id_fkey FOREIGN KEY (raise_id) REFERENCES public.lender_raises(id) ON DELETE RESTRICT;


--
-- Name: lender_invitations lender_invitations_accepted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_invitations
    ADD CONSTRAINT lender_invitations_accepted_by_user_id_fkey FOREIGN KEY (accepted_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_invitations lender_invitations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_invitations
    ADD CONSTRAINT lender_invitations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: lender_invitations lender_invitations_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_invitations
    ADD CONSTRAINT lender_invitations_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_invitations lender_invitations_send_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_invitations
    ADD CONSTRAINT lender_invitations_send_approved_by_fkey FOREIGN KEY (send_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_payout_releases lender_payout_releases_first_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_payout_releases
    ADD CONSTRAINT lender_payout_releases_first_approved_by_fkey FOREIGN KEY (first_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_payout_releases lender_payout_releases_rejected_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_payout_releases
    ADD CONSTRAINT lender_payout_releases_rejected_by_fkey FOREIGN KEY (rejected_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_payout_releases lender_payout_releases_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_payout_releases
    ADD CONSTRAINT lender_payout_releases_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_payout_releases lender_payout_releases_scheduled_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_payout_releases
    ADD CONSTRAINT lender_payout_releases_scheduled_payout_id_fkey FOREIGN KEY (scheduled_payout_id) REFERENCES public.lender_scheduled_payouts(id) ON DELETE CASCADE;


--
-- Name: lender_payout_releases lender_payout_releases_second_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_payout_releases
    ADD CONSTRAINT lender_payout_releases_second_approved_by_fkey FOREIGN KEY (second_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_profiles lender_profiles_invitation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_profiles
    ADD CONSTRAINT lender_profiles_invitation_id_fkey FOREIGN KEY (invitation_id) REFERENCES public.lender_invitations(id) ON DELETE SET NULL;


--
-- Name: lender_profiles lender_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_profiles
    ADD CONSTRAINT lender_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: lender_raises lender_raises_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_raises
    ADD CONSTRAINT lender_raises_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: lender_raises lender_raises_open_first_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_raises
    ADD CONSTRAINT lender_raises_open_first_approved_by_fkey FOREIGN KEY (open_first_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_raises lender_raises_open_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_raises
    ADD CONSTRAINT lender_raises_open_requested_by_fkey FOREIGN KEY (open_requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_raises lender_raises_open_second_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_raises
    ADD CONSTRAINT lender_raises_open_second_approved_by_fkey FOREIGN KEY (open_second_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_scheduled_payouts lender_scheduled_payouts_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_scheduled_payouts
    ADD CONSTRAINT lender_scheduled_payouts_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.lender_commitments(id) ON DELETE CASCADE;


--
-- Name: lender_tax_statements lender_tax_statements_lender_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_tax_statements
    ADD CONSTRAINT lender_tax_statements_lender_user_id_fkey FOREIGN KEY (lender_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: lender_withdrawal_requests lender_withdrawal_requests_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_withdrawal_requests
    ADD CONSTRAINT lender_withdrawal_requests_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.lender_commitments(id) ON DELETE SET NULL;


--
-- Name: lender_withdrawal_requests lender_withdrawal_requests_first_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_withdrawal_requests
    ADD CONSTRAINT lender_withdrawal_requests_first_approved_by_fkey FOREIGN KEY (first_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_withdrawal_requests lender_withdrawal_requests_lender_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_withdrawal_requests
    ADD CONSTRAINT lender_withdrawal_requests_lender_user_id_fkey FOREIGN KEY (lender_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: lender_withdrawal_requests lender_withdrawal_requests_rejected_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_withdrawal_requests
    ADD CONSTRAINT lender_withdrawal_requests_rejected_by_fkey FOREIGN KEY (rejected_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: lender_withdrawal_requests lender_withdrawal_requests_scheduled_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_withdrawal_requests
    ADD CONSTRAINT lender_withdrawal_requests_scheduled_payout_id_fkey FOREIGN KEY (scheduled_payout_id) REFERENCES public.lender_scheduled_payouts(id) ON DELETE SET NULL;


--
-- Name: lender_withdrawal_requests lender_withdrawal_requests_second_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_withdrawal_requests
    ADD CONSTRAINT lender_withdrawal_requests_second_approved_by_fkey FOREIGN KEY (second_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: life_habits life_habits_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.life_habits
    ADD CONSTRAINT life_habits_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: login_agreement_ip_private login_agreement_ip_private_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.login_agreement_ip_private
    ADD CONSTRAINT login_agreement_ip_private_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.login_agreements(id) ON DELETE CASCADE;


--
-- Name: login_agreements login_agreements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.login_agreements
    ADD CONSTRAINT login_agreements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: logistics_audit_log logistics_audit_log_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_audit_log
    ADD CONSTRAINT logistics_audit_log_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: logistics_buyer_quotes logistics_buyer_quotes_accepted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_buyer_quotes
    ADD CONSTRAINT logistics_buyer_quotes_accepted_by_user_id_fkey FOREIGN KEY (accepted_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_buyer_quotes logistics_buyer_quotes_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_buyer_quotes
    ADD CONSTRAINT logistics_buyer_quotes_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_buyer_quotes logistics_buyer_quotes_participant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_buyer_quotes
    ADD CONSTRAINT logistics_buyer_quotes_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.pooled_order_participants(id) ON DELETE CASCADE;


--
-- Name: logistics_buyer_quotes logistics_buyer_quotes_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_buyer_quotes
    ADD CONSTRAINT logistics_buyer_quotes_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE CASCADE;


--
-- Name: logistics_campaign_approval_decisions logistics_campaign_approval_decisions_decided_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_campaign_approval_decisions
    ADD CONSTRAINT logistics_campaign_approval_decisions_decided_by_user_id_fkey FOREIGN KEY (decided_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_campaign_approval_decisions logistics_campaign_approval_decisions_pooled_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_campaign_approval_decisions
    ADD CONSTRAINT logistics_campaign_approval_decisions_pooled_order_id_fkey FOREIGN KEY (pooled_order_id) REFERENCES public.pooled_orders(id) ON DELETE CASCADE;


--
-- Name: logistics_claims logistics_claims_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims
    ADD CONSTRAINT logistics_claims_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id);


--
-- Name: logistics_claims logistics_claims_claimant_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims
    ADD CONSTRAINT logistics_claims_claimant_user_id_fkey FOREIGN KEY (claimant_user_id) REFERENCES public.users(id);


--
-- Name: logistics_claims logistics_claims_participant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims
    ADD CONSTRAINT logistics_claims_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.pooled_order_participants(id);


--
-- Name: logistics_claims logistics_claims_pooled_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims
    ADD CONSTRAINT logistics_claims_pooled_order_id_fkey FOREIGN KEY (pooled_order_id) REFERENCES public.pooled_orders(id);


--
-- Name: logistics_claims logistics_claims_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims
    ADD CONSTRAINT logistics_claims_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id);


--
-- Name: logistics_claims logistics_claims_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims
    ADD CONSTRAINT logistics_claims_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id);


--
-- Name: logistics_claims logistics_claims_shipment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims
    ADD CONSTRAINT logistics_claims_shipment_id_fkey FOREIGN KEY (shipment_id) REFERENCES public.shipment_records(id);


--
-- Name: logistics_custody_events logistics_custody_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_custody_events
    ADD CONSTRAINT logistics_custody_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_custody_events logistics_custody_events_shipment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_custody_events
    ADD CONSTRAINT logistics_custody_events_shipment_id_fkey FOREIGN KEY (shipment_id) REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT;


--
-- Name: logistics_custody_events logistics_custody_events_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_custody_events
    ADD CONSTRAINT logistics_custody_events_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE SET NULL;


--
-- Name: logistics_driver_profiles logistics_driver_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_driver_profiles
    ADD CONSTRAINT logistics_driver_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: logistics_escrow_entries logistics_escrow_entries_payee_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_escrow_entries
    ADD CONSTRAINT logistics_escrow_entries_payee_user_id_fkey FOREIGN KEY (payee_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_escrow_entries logistics_escrow_entries_shipment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_escrow_entries
    ADD CONSTRAINT logistics_escrow_entries_shipment_id_fkey FOREIGN KEY (shipment_id) REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT;


--
-- Name: logistics_fresh_auth_events logistics_fresh_auth_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_fresh_auth_events
    ADD CONSTRAINT logistics_fresh_auth_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: logistics_internal_access_credentials logistics_internal_access_credentials_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_internal_access_credentials
    ADD CONSTRAINT logistics_internal_access_credentials_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: logistics_lanes logistics_lanes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_lanes
    ADD CONSTRAINT logistics_lanes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: logistics_parcel_claims logistics_parcel_claims_attributed_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_parcel_claims
    ADD CONSTRAINT logistics_parcel_claims_attributed_driver_user_id_fkey FOREIGN KEY (attributed_driver_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_parcel_claims logistics_parcel_claims_claimant_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_parcel_claims
    ADD CONSTRAINT logistics_parcel_claims_claimant_user_id_fkey FOREIGN KEY (claimant_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: logistics_parcel_claims logistics_parcel_claims_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_parcel_claims
    ADD CONSTRAINT logistics_parcel_claims_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_parcel_claims logistics_parcel_claims_shipment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_parcel_claims
    ADD CONSTRAINT logistics_parcel_claims_shipment_id_fkey FOREIGN KEY (shipment_id) REFERENCES public.logistics_shipments(id) ON DELETE RESTRICT;


--
-- Name: logistics_parcel_config logistics_parcel_config_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_parcel_config
    ADD CONSTRAINT logistics_parcel_config_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_payment_attempts logistics_payment_attempts_buyer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_payment_attempts
    ADD CONSTRAINT logistics_payment_attempts_buyer_user_id_fkey FOREIGN KEY (buyer_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: logistics_payment_attempts logistics_payment_attempts_participant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_payment_attempts
    ADD CONSTRAINT logistics_payment_attempts_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.pooled_order_participants(id) ON DELETE RESTRICT;


--
-- Name: logistics_payment_attempts logistics_payment_attempts_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_payment_attempts
    ADD CONSTRAINT logistics_payment_attempts_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE RESTRICT;


--
-- Name: logistics_payment_attempts logistics_payment_attempts_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_payment_attempts
    ADD CONSTRAINT logistics_payment_attempts_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES public.logistics_buyer_quotes(id) ON DELETE RESTRICT;


--
-- Name: logistics_reconciliation_queue logistics_reconciliation_queue_claimed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_reconciliation_queue
    ADD CONSTRAINT logistics_reconciliation_queue_claimed_by_fkey FOREIGN KEY (claimed_by) REFERENCES public.users(id);


--
-- Name: logistics_recurring_procurement_programs logistics_recurring_procurement_progra_sourcing_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_recurring_procurement_programs
    ADD CONSTRAINT logistics_recurring_procurement_progra_sourcing_request_id_fkey FOREIGN KEY (sourcing_request_id) REFERENCES public.sourcing_requests(id) ON DELETE SET NULL;


--
-- Name: logistics_recurring_procurement_programs logistics_recurring_procurement_programs_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_recurring_procurement_programs
    ADD CONSTRAINT logistics_recurring_procurement_programs_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: logistics_recurring_procurement_programs logistics_recurring_procurement_programs_lane_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_recurring_procurement_programs
    ADD CONSTRAINT logistics_recurring_procurement_programs_lane_id_fkey FOREIGN KEY (lane_id) REFERENCES public.logistics_lanes(id);


--
-- Name: logistics_recurring_procurement_programs logistics_recurring_procurement_programs_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_recurring_procurement_programs
    ADD CONSTRAINT logistics_recurring_procurement_programs_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: logistics_recurring_routes logistics_recurring_routes_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_recurring_routes
    ADD CONSTRAINT logistics_recurring_routes_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: logistics_refund_cases logistics_refund_cases_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: logistics_refund_cases logistics_refund_cases_claim_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_claim_id_fkey FOREIGN KEY (claim_id) REFERENCES public.logistics_claims(id);


--
-- Name: logistics_refund_cases logistics_refund_cases_participant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.pooled_order_participants(id);


--
-- Name: logistics_refund_cases logistics_refund_cases_pooled_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_pooled_order_id_fkey FOREIGN KEY (pooled_order_id) REFERENCES public.pooled_orders(id);


--
-- Name: logistics_refund_cases logistics_refund_cases_processed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_processed_by_fkey FOREIGN KEY (processed_by) REFERENCES public.users(id);


--
-- Name: logistics_refund_cases logistics_refund_cases_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id);


--
-- Name: logistics_refund_cases logistics_refund_cases_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id);


--
-- Name: logistics_refund_cases logistics_refund_cases_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: logistics_refund_decisions logistics_refund_decisions_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_decisions
    ADD CONSTRAINT logistics_refund_decisions_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: logistics_refund_decisions logistics_refund_decisions_refund_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_decisions
    ADD CONSTRAINT logistics_refund_decisions_refund_case_id_fkey FOREIGN KEY (refund_case_id) REFERENCES public.logistics_refund_cases(id) ON DELETE CASCADE;


--
-- Name: logistics_return_cases logistics_return_cases_handled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_return_cases
    ADD CONSTRAINT logistics_return_cases_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES public.users(id);


--
-- Name: logistics_return_cases logistics_return_cases_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_return_cases
    ADD CONSTRAINT logistics_return_cases_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: logistics_return_cases logistics_return_cases_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_return_cases
    ADD CONSTRAINT logistics_return_cases_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE SET NULL;


--
-- Name: logistics_return_cases logistics_return_cases_supplier_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_return_cases
    ADD CONSTRAINT logistics_return_cases_supplier_product_id_fkey FOREIGN KEY (supplier_product_id) REFERENCES public.supplier_products(id) ON DELETE SET NULL;


--
-- Name: logistics_review_exceptions logistics_review_exceptions_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_review_exceptions
    ADD CONSTRAINT logistics_review_exceptions_acknowledged_by_fkey FOREIGN KEY (acknowledged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_review_exceptions logistics_review_exceptions_pooled_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_review_exceptions
    ADD CONSTRAINT logistics_review_exceptions_pooled_order_id_fkey FOREIGN KEY (pooled_order_id) REFERENCES public.pooled_orders(id) ON DELETE CASCADE;


--
-- Name: logistics_review_exceptions logistics_review_exceptions_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_review_exceptions
    ADD CONSTRAINT logistics_review_exceptions_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_shipments logistics_shipments_dest_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_dest_station_id_fkey FOREIGN KEY (dest_station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: logistics_shipments logistics_shipments_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: logistics_shipments logistics_shipments_origin_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_origin_station_id_fkey FOREIGN KEY (origin_station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: logistics_shipments logistics_shipments_pending_handoff_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_pending_handoff_by_fkey FOREIGN KEY (pending_handoff_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_shipments logistics_shipments_prepaid_funded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_prepaid_funded_by_fkey FOREIGN KEY (prepaid_funded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: logistics_shipments logistics_shipments_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: logistics_shipments logistics_shipments_sender_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: logistics_stripe_webhook_events logistics_stripe_webhook_events_payment_attempt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_stripe_webhook_events
    ADD CONSTRAINT logistics_stripe_webhook_events_payment_attempt_id_fkey FOREIGN KEY (payment_attempt_id) REFERENCES public.logistics_payment_attempts(id) ON DELETE SET NULL;


--
-- Name: loyalty_tier_rules loyalty_tier_rules_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.loyalty_tier_rules
    ADD CONSTRAINT loyalty_tier_rules_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: main_app_data_export_requests main_app_data_export_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_data_export_requests
    ADD CONSTRAINT main_app_data_export_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: main_app_payment_disputes main_app_payment_disputes_support_case_uuid_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_disputes
    ADD CONSTRAINT main_app_payment_disputes_support_case_uuid_fkey FOREIGN KEY (support_ticket_uuid) REFERENCES public.support_conversations(id) ON DELETE SET NULL;


--
-- Name: main_app_payment_disputes main_app_payment_disputes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_disputes
    ADD CONSTRAINT main_app_payment_disputes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: main_app_payment_request_events main_app_payment_request_events_payment_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_request_events
    ADD CONSTRAINT main_app_payment_request_events_payment_request_id_fkey FOREIGN KEY (payment_request_id) REFERENCES public.main_app_payment_requests(id) ON DELETE CASCADE;


--
-- Name: main_app_payment_requests main_app_payment_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_requests
    ADD CONSTRAINT main_app_payment_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: main_app_payment_requests main_app_payment_requests_payee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_requests
    ADD CONSTRAINT main_app_payment_requests_payee_id_fkey FOREIGN KEY (payee_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: main_app_payment_requests main_app_payment_requests_payer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_requests
    ADD CONSTRAINT main_app_payment_requests_payer_id_fkey FOREIGN KEY (payer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: main_app_payment_requests main_app_payment_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_requests
    ADD CONSTRAINT main_app_payment_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: main_app_payout_requests main_app_payout_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payout_requests
    ADD CONSTRAINT main_app_payout_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: main_app_user_vouchers main_app_user_vouchers_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_user_vouchers
    ADD CONSTRAINT main_app_user_vouchers_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE SET NULL;


--
-- Name: main_app_user_vouchers main_app_user_vouchers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_user_vouchers
    ADD CONSTRAINT main_app_user_vouchers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: marketing_contact_log marketing_contact_log_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketing_contact_log
    ADD CONSTRAINT marketing_contact_log_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.offer_campaigns(id);


--
-- Name: marketing_contact_log marketing_contact_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketing_contact_log
    ADD CONSTRAINT marketing_contact_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: marketplace_credit_allocations marketplace_credit_allocations_hold_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_credit_allocations
    ADD CONSTRAINT marketplace_credit_allocations_hold_id_fkey FOREIGN KEY (hold_id) REFERENCES public.oxsteed_credit_holds(id) ON DELETE SET NULL;


--
-- Name: marketplace_credit_allocations marketplace_credit_allocations_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_credit_allocations
    ADD CONSTRAINT marketplace_credit_allocations_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: marketplace_credit_allocations marketplace_credit_allocations_purchase_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_credit_allocations
    ADD CONSTRAINT marketplace_credit_allocations_purchase_transaction_id_fkey FOREIGN KEY (purchase_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE SET NULL;


--
-- Name: marketplace_credit_allocations marketplace_credit_allocations_seller_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_credit_allocations
    ADD CONSTRAINT marketplace_credit_allocations_seller_business_id_fkey FOREIGN KEY (seller_business_id) REFERENCES public.businesses(id) ON DELETE RESTRICT;


--
-- Name: marketplace_credit_allocations marketplace_credit_allocations_suborder_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_credit_allocations
    ADD CONSTRAINT marketplace_credit_allocations_suborder_id_fkey FOREIGN KEY (suborder_id) REFERENCES public.marketplace_suborders(id) ON DELETE CASCADE;


--
-- Name: marketplace_manual_payments marketplace_manual_payments_confirmed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_manual_payments
    ADD CONSTRAINT marketplace_manual_payments_confirmed_by_user_id_fkey FOREIGN KEY (confirmed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: marketplace_manual_payments marketplace_manual_payments_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_manual_payments
    ADD CONSTRAINT marketplace_manual_payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: marketplace_manual_payments marketplace_manual_payments_payee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_manual_payments
    ADD CONSTRAINT marketplace_manual_payments_payee_id_fkey FOREIGN KEY (payee_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: marketplace_manual_payments marketplace_manual_payments_payer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_manual_payments
    ADD CONSTRAINT marketplace_manual_payments_payer_id_fkey FOREIGN KEY (payer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: marketplace_manual_payments marketplace_manual_payments_payment_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_manual_payments
    ADD CONSTRAINT marketplace_manual_payments_payment_request_id_fkey FOREIGN KEY (payment_request_id) REFERENCES public.main_app_payment_requests(id) ON DELETE CASCADE;


--
-- Name: marketplace_order_items marketplace_order_items_affiliate_link_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_items
    ADD CONSTRAINT marketplace_order_items_affiliate_link_id_fkey FOREIGN KEY (affiliate_link_id) REFERENCES public.affiliate_links_log(id) ON DELETE SET NULL;


--
-- Name: marketplace_order_items marketplace_order_items_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_items
    ADD CONSTRAINT marketplace_order_items_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE SET NULL;


--
-- Name: marketplace_order_items marketplace_order_items_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_items
    ADD CONSTRAINT marketplace_order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: marketplace_order_items marketplace_order_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_items
    ADD CONSTRAINT marketplace_order_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE RESTRICT;


--
-- Name: marketplace_order_items marketplace_order_items_referral_link_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_items
    ADD CONSTRAINT marketplace_order_items_referral_link_id_fkey FOREIGN KEY (referral_link_id) REFERENCES public.affiliate_referral_links(id) ON DELETE SET NULL;


--
-- Name: marketplace_order_items marketplace_order_items_suborder_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_items
    ADD CONSTRAINT marketplace_order_items_suborder_id_fkey FOREIGN KEY (suborder_id) REFERENCES public.marketplace_suborders(id) ON DELETE SET NULL;


--
-- Name: marketplace_order_shipping_private marketplace_order_shipping_private_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_shipping_private
    ADD CONSTRAINT marketplace_order_shipping_private_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: marketplace_orders marketplace_orders_cart_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_orders
    ADD CONSTRAINT marketplace_orders_cart_id_fkey FOREIGN KEY (cart_id) REFERENCES public.shopping_carts(id) ON DELETE SET NULL;


--
-- Name: marketplace_orders marketplace_orders_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_orders
    ADD CONSTRAINT marketplace_orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: marketplace_product_skills marketplace_product_skills_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_product_skills
    ADD CONSTRAINT marketplace_product_skills_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE CASCADE;


--
-- Name: marketplace_product_skills marketplace_product_skills_skill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_product_skills
    ADD CONSTRAINT marketplace_product_skills_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES public.skills_lookup(id) ON DELETE CASCADE;


--
-- Name: marketplace_products marketplace_products_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_products
    ADD CONSTRAINT marketplace_products_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.affiliate_partners(id);


--
-- Name: marketplace_products marketplace_products_taxonomy_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_products
    ADD CONSTRAINT marketplace_products_taxonomy_node_id_fkey FOREIGN KEY (taxonomy_node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: marketplace_stock_reservations marketplace_stock_reservations_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_stock_reservations
    ADD CONSTRAINT marketplace_stock_reservations_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: marketplace_stock_reservations marketplace_stock_reservations_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_stock_reservations
    ADD CONSTRAINT marketplace_stock_reservations_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE RESTRICT;


--
-- Name: marketplace_suborders marketplace_suborders_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_suborders
    ADD CONSTRAINT marketplace_suborders_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: marketplace_suborders marketplace_suborders_seller_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_suborders
    ADD CONSTRAINT marketplace_suborders_seller_business_id_fkey FOREIGN KEY (seller_business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: marketplace_suborders marketplace_suborders_seller_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_suborders
    ADD CONSTRAINT marketplace_suborders_seller_owner_id_fkey FOREIGN KEY (seller_owner_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: marketplace_transaction_refunds marketplace_transaction_refunds_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transaction_refunds
    ADD CONSTRAINT marketplace_transaction_refunds_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: marketplace_transaction_refunds marketplace_transaction_refunds_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transaction_refunds
    ADD CONSTRAINT marketplace_transaction_refunds_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: marketplace_transaction_refunds marketplace_transaction_refunds_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transaction_refunds
    ADD CONSTRAINT marketplace_transaction_refunds_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.marketplace_transactions(id) ON DELETE CASCADE;


--
-- Name: marketplace_transactions marketplace_transactions_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transactions
    ADD CONSTRAINT marketplace_transactions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: markup_rules markup_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.markup_rules
    ADD CONSTRAINT markup_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: media_asset_cleanup_jobs media_asset_cleanup_jobs_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_asset_cleanup_jobs
    ADD CONSTRAINT media_asset_cleanup_jobs_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.media_post_assets(id) ON DELETE CASCADE;


--
-- Name: media_asset_cleanup_jobs media_asset_cleanup_jobs_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_asset_cleanup_jobs
    ADD CONSTRAINT media_asset_cleanup_jobs_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_bookmarks media_bookmarks_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_bookmarks
    ADD CONSTRAINT media_bookmarks_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_communities media_communities_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_communities
    ADD CONSTRAINT media_communities_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: media_community_members media_community_members_community_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_community_members
    ADD CONSTRAINT media_community_members_community_id_fkey FOREIGN KEY (community_id) REFERENCES public.media_communities(id) ON DELETE CASCADE;


--
-- Name: media_community_suggestions media_community_suggestions_approved_community_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_community_suggestions
    ADD CONSTRAINT media_community_suggestions_approved_community_id_fkey FOREIGN KEY (approved_community_id) REFERENCES public.media_communities(id) ON DELETE SET NULL;


--
-- Name: media_community_suggestions media_community_suggestions_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_community_suggestions
    ADD CONSTRAINT media_community_suggestions_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: media_community_suggestions media_community_suggestions_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_community_suggestions
    ADD CONSTRAINT media_community_suggestions_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: media_counter_notices media_counter_notices_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_counter_notices
    ADD CONSTRAINT media_counter_notices_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_counter_notices media_counter_notices_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_counter_notices
    ADD CONSTRAINT media_counter_notices_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id);


--
-- Name: media_creator_applications media_creator_applications_applicant_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_applications
    ADD CONSTRAINT media_creator_applications_applicant_actor_id_fkey FOREIGN KEY (applicant_actor_id) REFERENCES public.media_actors(id) ON DELETE RESTRICT;


--
-- Name: media_creator_applications media_creator_applications_applicant_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_applications
    ADD CONSTRAINT media_creator_applications_applicant_user_id_fkey FOREIGN KEY (applicant_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: media_creator_applications media_creator_applications_gig_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_applications
    ADD CONSTRAINT media_creator_applications_gig_id_fkey FOREIGN KEY (gig_id) REFERENCES public.media_creator_gigs(id) ON DELETE CASCADE;


--
-- Name: media_creator_deliverables media_creator_deliverables_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_deliverables
    ADD CONSTRAINT media_creator_deliverables_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.media_creator_applications(id) ON DELETE CASCADE;


--
-- Name: media_creator_deliverables media_creator_deliverables_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_deliverables
    ADD CONSTRAINT media_creator_deliverables_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE RESTRICT;


--
-- Name: media_creator_gigs media_creator_gigs_awarded_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_gigs
    ADD CONSTRAINT media_creator_gigs_awarded_application_id_fkey FOREIGN KEY (awarded_application_id) REFERENCES public.media_creator_applications(id);


--
-- Name: media_creator_gigs media_creator_gigs_credit_reservation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_gigs
    ADD CONSTRAINT media_creator_gigs_credit_reservation_id_fkey FOREIGN KEY (credit_reservation_id) REFERENCES public.oxsteed_credit_reservations(id) ON DELETE SET NULL;


--
-- Name: media_creator_gigs media_creator_gigs_credit_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_gigs
    ADD CONSTRAINT media_creator_gigs_credit_transaction_id_fkey FOREIGN KEY (credit_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE SET NULL;


--
-- Name: media_creator_gigs media_creator_gigs_linked_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_gigs
    ADD CONSTRAINT media_creator_gigs_linked_post_id_fkey FOREIGN KEY (linked_post_id) REFERENCES public.media_posts(id) ON DELETE SET NULL;


--
-- Name: media_creator_gigs media_creator_gigs_owner_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_gigs
    ADD CONSTRAINT media_creator_gigs_owner_actor_id_fkey FOREIGN KEY (owner_actor_id) REFERENCES public.media_actors(id) ON DELETE RESTRICT;


--
-- Name: media_creator_gigs media_creator_gigs_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_gigs
    ADD CONSTRAINT media_creator_gigs_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: media_creator_sponsorships media_creator_sponsorships_creator_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_sponsorships
    ADD CONSTRAINT media_creator_sponsorships_creator_actor_id_fkey FOREIGN KEY (creator_actor_id) REFERENCES public.media_actors(id) ON DELETE RESTRICT;


--
-- Name: media_creator_sponsorships media_creator_sponsorships_credit_reservation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_sponsorships
    ADD CONSTRAINT media_creator_sponsorships_credit_reservation_id_fkey FOREIGN KEY (credit_reservation_id) REFERENCES public.oxsteed_credit_reservations(id) ON DELETE SET NULL;


--
-- Name: media_creator_sponsorships media_creator_sponsorships_credit_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_sponsorships
    ADD CONSTRAINT media_creator_sponsorships_credit_transaction_id_fkey FOREIGN KEY (credit_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE SET NULL;


--
-- Name: media_creator_sponsorships media_creator_sponsorships_delivery_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_sponsorships
    ADD CONSTRAINT media_creator_sponsorships_delivery_post_id_fkey FOREIGN KEY (delivery_post_id) REFERENCES public.media_posts(id) ON DELETE SET NULL;


--
-- Name: media_creator_sponsorships media_creator_sponsorships_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_sponsorships
    ADD CONSTRAINT media_creator_sponsorships_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE SET NULL;


--
-- Name: media_creator_sponsorships media_creator_sponsorships_sponsor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_sponsorships
    ADD CONSTRAINT media_creator_sponsorships_sponsor_user_id_fkey FOREIGN KEY (sponsor_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: media_creator_tips media_creator_tips_creator_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_tips
    ADD CONSTRAINT media_creator_tips_creator_actor_id_fkey FOREIGN KEY (creator_actor_id) REFERENCES public.media_actors(id) ON DELETE RESTRICT;


--
-- Name: media_creator_tips media_creator_tips_from_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_tips
    ADD CONSTRAINT media_creator_tips_from_user_id_fkey FOREIGN KEY (from_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: media_creator_tips media_creator_tips_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_tips
    ADD CONSTRAINT media_creator_tips_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE SET NULL;


--
-- Name: media_creator_work_reviews media_creator_work_reviews_creator_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_work_reviews
    ADD CONSTRAINT media_creator_work_reviews_creator_user_id_fkey FOREIGN KEY (creator_user_id) REFERENCES public.users(id);


--
-- Name: media_creator_work_reviews media_creator_work_reviews_payer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_work_reviews
    ADD CONSTRAINT media_creator_work_reviews_payer_user_id_fkey FOREIGN KEY (payer_user_id) REFERENCES public.users(id);


--
-- Name: media_creator_work_reviews media_creator_work_reviews_requester_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_work_reviews
    ADD CONSTRAINT media_creator_work_reviews_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES public.users(id);


--
-- Name: media_creator_work_reviews media_creator_work_reviews_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_work_reviews
    ADD CONSTRAINT media_creator_work_reviews_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id);


--
-- Name: media_follows media_follows_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_follows
    ADD CONSTRAINT media_follows_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.media_actors(id) ON DELETE CASCADE;


--
-- Name: media_likes media_likes_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_likes
    ADD CONSTRAINT media_likes_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_post_appeals media_post_appeals_appellant_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_appeals
    ADD CONSTRAINT media_post_appeals_appellant_user_id_fkey FOREIGN KEY (appellant_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: media_post_appeals media_post_appeals_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_appeals
    ADD CONSTRAINT media_post_appeals_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_post_appeals media_post_appeals_reviewer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_appeals
    ADD CONSTRAINT media_post_appeals_reviewer_user_id_fkey FOREIGN KEY (reviewer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: media_post_assets media_post_assets_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_assets
    ADD CONSTRAINT media_post_assets_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_post_boosts media_post_boosts_credit_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_boosts
    ADD CONSTRAINT media_post_boosts_credit_transaction_id_fkey FOREIGN KEY (credit_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE SET NULL;


--
-- Name: media_post_boosts media_post_boosts_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_boosts
    ADD CONSTRAINT media_post_boosts_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_post_boosts media_post_boosts_purchaser_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_boosts
    ADD CONSTRAINT media_post_boosts_purchaser_user_id_fkey FOREIGN KEY (purchaser_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: media_post_flags media_post_flags_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_flags
    ADD CONSTRAINT media_post_flags_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_post_links media_post_links_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_links
    ADD CONSTRAINT media_post_links_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_post_views media_post_views_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_views
    ADD CONSTRAINT media_post_views_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_posts media_posts_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_posts
    ADD CONSTRAINT media_posts_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.media_actors(id) ON DELETE CASCADE;


--
-- Name: media_posts media_posts_community_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_posts
    ADD CONSTRAINT media_posts_community_id_fkey FOREIGN KEY (community_id) REFERENCES public.media_communities(id) ON DELETE SET NULL;


--
-- Name: media_posts media_posts_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_posts
    ADD CONSTRAINT media_posts_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_posts media_posts_quoted_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_posts
    ADD CONSTRAINT media_posts_quoted_post_id_fkey FOREIGN KEY (quoted_post_id) REFERENCES public.media_posts(id) ON DELETE SET NULL;


--
-- Name: media_posts media_posts_source_restaurant_media_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_posts
    ADD CONSTRAINT media_posts_source_restaurant_media_id_fkey FOREIGN KEY (source_restaurant_media_id) REFERENCES public.restaurant_media(id) ON DELETE SET NULL;


--
-- Name: media_processing_jobs media_processing_jobs_asset_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_processing_jobs
    ADD CONSTRAINT media_processing_jobs_asset_id_fkey FOREIGN KEY (asset_id) REFERENCES public.media_post_assets(id) ON DELETE CASCADE;


--
-- Name: media_processing_jobs media_processing_jobs_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_processing_jobs
    ADD CONSTRAINT media_processing_jobs_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_reposts media_reposts_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_reposts
    ADD CONSTRAINT media_reposts_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.media_actors(id) ON DELETE CASCADE;


--
-- Name: media_reposts media_reposts_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_reposts
    ADD CONSTRAINT media_reposts_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_shares media_shares_post_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_shares
    ADD CONSTRAINT media_shares_post_id_fkey FOREIGN KEY (post_id) REFERENCES public.media_posts(id) ON DELETE CASCADE;


--
-- Name: media_verification_requests media_verification_requests_requester_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_verification_requests
    ADD CONSTRAINT media_verification_requests_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: media_verification_requests media_verification_requests_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_verification_requests
    ADD CONSTRAINT media_verification_requests_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: membership_permission_overrides membership_permission_overrides_granted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.membership_permission_overrides
    ADD CONSTRAINT membership_permission_overrides_granted_by_user_id_fkey FOREIGN KEY (granted_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: membership_permission_overrides membership_permission_overrides_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.membership_permission_overrides
    ADD CONSTRAINT membership_permission_overrides_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE CASCADE;


--
-- Name: membership_permission_overrides membership_permission_overrides_permission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.membership_permission_overrides
    ADD CONSTRAINT membership_permission_overrides_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.team_permissions(id) ON DELETE CASCADE;


--
-- Name: message_content_envelopes message_content_envelopes_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_content_envelopes
    ADD CONSTRAINT message_content_envelopes_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;


--
-- Name: message_display_prefs message_display_prefs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_display_prefs
    ADD CONSTRAINT message_display_prefs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: message_edit_history_envelopes message_edit_history_envelopes_history_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_edit_history_envelopes
    ADD CONSTRAINT message_edit_history_envelopes_history_id_fkey FOREIGN KEY (history_id) REFERENCES public.message_edit_history(id) ON DELETE CASCADE;


--
-- Name: message_edit_history message_edit_history_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_edit_history
    ADD CONSTRAINT message_edit_history_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;


--
-- Name: message_edit_history message_edit_history_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_edit_history
    ADD CONSTRAINT message_edit_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: message_notification_outbox message_notification_outbox_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_notification_outbox
    ADD CONSTRAINT message_notification_outbox_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: message_notification_outbox_envelopes message_notification_outbox_envelopes_outbox_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_notification_outbox_envelopes
    ADD CONSTRAINT message_notification_outbox_envelopes_outbox_id_fkey FOREIGN KEY (outbox_id) REFERENCES public.message_notification_outbox(id) ON DELETE CASCADE;


--
-- Name: message_notification_outbox message_notification_outbox_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_notification_outbox
    ADD CONSTRAINT message_notification_outbox_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;


--
-- Name: message_notification_outbox message_notification_outbox_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_notification_outbox
    ADD CONSTRAINT message_notification_outbox_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: message_reactions message_reactions_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;


--
-- Name: message_reactions message_reactions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: message_stars message_stars_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_stars
    ADD CONSTRAINT message_stars_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;


--
-- Name: message_stars message_stars_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_stars
    ADD CONSTRAINT message_stars_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: message_templates message_templates_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_templates
    ADD CONSTRAINT message_templates_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: messages messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: messages messages_reply_to_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_reply_to_message_id_fkey FOREIGN KEY (reply_to_message_id) REFERENCES public.messages(id) ON DELETE SET NULL;


--
-- Name: messages messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: metric_alert_fires metric_alert_fires_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_fires
    ADD CONSTRAINT metric_alert_fires_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.metric_alert_rules(id) ON DELETE CASCADE;


--
-- Name: metric_alert_observations metric_alert_observations_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_observations
    ADD CONSTRAINT metric_alert_observations_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.metric_alert_rules(id) ON DELETE CASCADE;


--
-- Name: metric_alert_rules metric_alert_rules_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_rules
    ADD CONSTRAINT metric_alert_rules_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: metric_alert_sms_claims metric_alert_sms_claims_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_sms_claims
    ADD CONSTRAINT metric_alert_sms_claims_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.metric_alert_rules(id) ON DELETE CASCADE;


--
-- Name: metric_daily_snapshots metric_daily_snapshots_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_daily_snapshots
    ADD CONSTRAINT metric_daily_snapshots_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.metric_snapshot_runs(id);


--
-- Name: mobile_offline_actions mobile_offline_actions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mobile_offline_actions
    ADD CONSTRAINT mobile_offline_actions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: mobile_push_tokens mobile_push_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mobile_push_tokens
    ADD CONSTRAINT mobile_push_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: mode_platform_approval_policies mode_platform_approval_policies_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_approval_policies
    ADD CONSTRAINT mode_platform_approval_policies_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: mode_platform_approvals mode_platform_approvals_reviewer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_approvals
    ADD CONSTRAINT mode_platform_approvals_reviewer_user_id_fkey FOREIGN KEY (reviewer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: mode_platform_approvals mode_platform_approvals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_approvals
    ADD CONSTRAINT mode_platform_approvals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: mode_platform_policy_revisions mode_platform_policy_revisions_changed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_policy_revisions
    ADD CONSTRAINT mode_platform_policy_revisions_changed_by_user_id_fkey FOREIGN KEY (changed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: moderation_queue moderation_queue_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.moderation_queue
    ADD CONSTRAINT moderation_queue_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id);


--
-- Name: moderation_queue moderation_queue_reported_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.moderation_queue
    ADD CONSTRAINT moderation_queue_reported_by_fkey FOREIGN KEY (reported_by) REFERENCES public.users(id);


--
-- Name: moderation_queue moderation_queue_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.moderation_queue
    ADD CONSTRAINT moderation_queue_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id);


--
-- Name: money_movement_approvals money_movement_approvals_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.money_movement_approvals
    ADD CONSTRAINT money_movement_approvals_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: money_movement_approvals money_movement_approvals_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.money_movement_approvals
    ADD CONSTRAINT money_movement_approvals_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: msg_conversation_blocks msg_conversation_blocks_blocked_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_blocks
    ADD CONSTRAINT msg_conversation_blocks_blocked_id_fkey FOREIGN KEY (blocked_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_conversation_blocks msg_conversation_blocks_blocker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_blocks
    ADD CONSTRAINT msg_conversation_blocks_blocker_id_fkey FOREIGN KEY (blocker_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_conversation_blocks msg_conversation_blocks_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_blocks
    ADD CONSTRAINT msg_conversation_blocks_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: msg_conversation_blocks msg_conversation_blocks_ended_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_blocks
    ADD CONSTRAINT msg_conversation_blocks_ended_by_fkey FOREIGN KEY (ended_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: msg_conversation_leaves msg_conversation_leaves_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_leaves
    ADD CONSTRAINT msg_conversation_leaves_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: msg_conversation_leaves msg_conversation_leaves_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_leaves
    ADD CONSTRAINT msg_conversation_leaves_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_conversation_pauses msg_conversation_pauses_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_pauses
    ADD CONSTRAINT msg_conversation_pauses_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: msg_conversation_pauses msg_conversation_pauses_paused_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_pauses
    ADD CONSTRAINT msg_conversation_pauses_paused_by_fkey FOREIGN KEY (paused_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_conversation_pauses msg_conversation_pauses_resumed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_pauses
    ADD CONSTRAINT msg_conversation_pauses_resumed_by_fkey FOREIGN KEY (resumed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: msg_message_reports msg_message_reports_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_message_reports
    ADD CONSTRAINT msg_message_reports_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: msg_message_reports msg_message_reports_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_message_reports
    ADD CONSTRAINT msg_message_reports_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;


--
-- Name: msg_message_reports msg_message_reports_reported_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_message_reports
    ADD CONSTRAINT msg_message_reports_reported_user_id_fkey FOREIGN KEY (reported_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: msg_message_reports msg_message_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_message_reports
    ADD CONSTRAINT msg_message_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_message_reports msg_message_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_message_reports
    ADD CONSTRAINT msg_message_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: msg_moderation_log msg_moderation_log_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_moderation_log
    ADD CONSTRAINT msg_moderation_log_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: msg_moderation_log msg_moderation_log_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_moderation_log
    ADD CONSTRAINT msg_moderation_log_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: msg_moderation_log msg_moderation_log_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_moderation_log
    ADD CONSTRAINT msg_moderation_log_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE CASCADE;


--
-- Name: msg_moderation_log msg_moderation_log_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_moderation_log
    ADD CONSTRAINT msg_moderation_log_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: msg_mute_words msg_mute_words_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_mute_words
    ADD CONSTRAINT msg_mute_words_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: msg_mute_words msg_mute_words_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_mute_words
    ADD CONSTRAINT msg_mute_words_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_notify_away_reply_log msg_notify_away_reply_log_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_away_reply_log
    ADD CONSTRAINT msg_notify_away_reply_log_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: msg_notify_away_reply_log msg_notify_away_reply_log_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_away_reply_log
    ADD CONSTRAINT msg_notify_away_reply_log_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.messages(id) ON DELETE SET NULL;


--
-- Name: msg_notify_away_reply_log msg_notify_away_reply_log_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_away_reply_log
    ADD CONSTRAINT msg_notify_away_reply_log_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_notify_away_reply_log msg_notify_away_reply_log_sender_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_away_reply_log
    ADD CONSTRAINT msg_notify_away_reply_log_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_notify_away_settings msg_notify_away_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_away_settings
    ADD CONSTRAINT msg_notify_away_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_notify_conversation_prefs msg_notify_conversation_prefs_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_conversation_prefs
    ADD CONSTRAINT msg_notify_conversation_prefs_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: msg_notify_conversation_prefs msg_notify_conversation_prefs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_conversation_prefs
    ADD CONSTRAINT msg_notify_conversation_prefs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_notify_dnd_schedule msg_notify_dnd_schedule_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_dnd_schedule
    ADD CONSTRAINT msg_notify_dnd_schedule_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_notify_presence_last_seen msg_notify_presence_last_seen_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_presence_last_seen
    ADD CONSTRAINT msg_notify_presence_last_seen_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_saved_searches msg_saved_searches_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_saved_searches
    ADD CONSTRAINT msg_saved_searches_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: msg_support_transcripts msg_support_transcripts_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_support_transcripts
    ADD CONSTRAINT msg_support_transcripts_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: msg_support_transcripts msg_support_transcripts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_support_transcripts
    ADD CONSTRAINT msg_support_transcripts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: new_message_notification_envelopes new_message_notification_envelopes_notification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.new_message_notification_envelopes
    ADD CONSTRAINT new_message_notification_envelopes_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES public.notifications(id) ON DELETE CASCADE;


--
-- Name: notification_delivery_log notification_delivery_log_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_delivery_log
    ADD CONSTRAINT notification_delivery_log_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: notification_preferences notification_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: notification_push_deliveries notification_push_deliveries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_push_deliveries
    ADD CONSTRAINT notification_push_deliveries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: notification_type_opt_outs notification_type_opt_outs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_type_opt_outs
    ADD CONSTRAINT notification_type_opt_outs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: notifications notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: offer_campaign_deliveries offer_campaign_deliveries_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_deliveries
    ADD CONSTRAINT offer_campaign_deliveries_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.offer_campaigns(id);


--
-- Name: offer_campaign_deliveries offer_campaign_deliveries_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_deliveries
    ADD CONSTRAINT offer_campaign_deliveries_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.offer_campaign_recipients(id) ON DELETE CASCADE;


--
-- Name: offer_campaign_recipients offer_campaign_recipients_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_recipients
    ADD CONSTRAINT offer_campaign_recipients_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.offer_campaigns(id);


--
-- Name: offer_campaign_recipients offer_campaign_recipients_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_recipients
    ADD CONSTRAINT offer_campaign_recipients_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: offer_campaigns offer_campaigns_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaigns
    ADD CONSTRAINT offer_campaigns_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: offer_campaigns offer_campaigns_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaigns
    ADD CONSTRAINT offer_campaigns_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: offer_campaigns offer_campaigns_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaigns
    ADD CONSTRAINT offer_campaigns_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.offers(id);


--
-- Name: offer_campaigns offer_campaigns_segment_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaigns
    ADD CONSTRAINT offer_campaigns_segment_version_id_fkey FOREIGN KEY (segment_version_id) REFERENCES public.growth_segment_versions(id);


--
-- Name: offer_clicks offer_clicks_delivery_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_clicks
    ADD CONSTRAINT offer_clicks_delivery_fk FOREIGN KEY (delivery_id) REFERENCES public.offer_campaign_deliveries(id) ON DELETE CASCADE;


--
-- Name: offer_clicks offer_clicks_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_clicks
    ADD CONSTRAINT offer_clicks_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.offers(id);


--
-- Name: offer_feedback_events offer_feedback_events_delivery_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_feedback_events
    ADD CONSTRAINT offer_feedback_events_delivery_id_fkey FOREIGN KEY (delivery_id) REFERENCES public.offer_campaign_deliveries(id) ON DELETE CASCADE;


--
-- Name: offer_feedback_events offer_feedback_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_feedback_events
    ADD CONSTRAINT offer_feedback_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: offer_intent_map offer_intent_map_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_intent_map
    ADD CONSTRAINT offer_intent_map_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: offer_intent_map offer_intent_map_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_intent_map
    ADD CONSTRAINT offer_intent_map_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.offers(id);


--
-- Name: offer_pair_penalties offer_pair_penalties_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_pair_penalties
    ADD CONSTRAINT offer_pair_penalties_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: offer_pair_penalties offer_pair_penalties_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_pair_penalties
    ADD CONSTRAINT offer_pair_penalties_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: offer_pair_penalties offer_pair_penalties_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_pair_penalties
    ADD CONSTRAINT offer_pair_penalties_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.offers(id);


--
-- Name: offer_pair_penalties offer_pair_penalties_segment_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_pair_penalties
    ADD CONSTRAINT offer_pair_penalties_segment_version_id_fkey FOREIGN KEY (segment_version_id) REFERENCES public.growth_segment_versions(id);


--
-- Name: offer_preferences offer_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_preferences
    ADD CONSTRAINT offer_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: offer_suggestions offer_suggestions_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_suggestions
    ADD CONSTRAINT offer_suggestions_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.offers(id);


--
-- Name: offer_suggestions offer_suggestions_segment_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_suggestions
    ADD CONSTRAINT offer_suggestions_segment_version_id_fkey FOREIGN KEY (segment_version_id) REFERENCES public.growth_segment_versions(id);


--
-- Name: offers offers_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.affiliate_partners(id);


--
-- Name: offline_payment_confirmations offline_payment_confirmations_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offline_payment_confirmations
    ADD CONSTRAINT offline_payment_confirmations_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: one_truth_pair_confirmations one_truth_pair_confirmations_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.one_truth_pair_confirmations
    ADD CONSTRAINT one_truth_pair_confirmations_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: one_truth_pair_confirmations one_truth_pair_confirmations_pair_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.one_truth_pair_confirmations
    ADD CONSTRAINT one_truth_pair_confirmations_pair_key_fkey FOREIGN KEY (pair_key) REFERENCES public.one_truth_pair_reviews(pair_key) ON DELETE CASCADE;


--
-- Name: one_truth_pair_reviews one_truth_pair_reviews_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.one_truth_pair_reviews
    ADD CONSTRAINT one_truth_pair_reviews_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: one_truth_pair_reviews one_truth_pair_reviews_user_a_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.one_truth_pair_reviews
    ADD CONSTRAINT one_truth_pair_reviews_user_a_id_fkey FOREIGN KEY (user_a_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: one_truth_pair_reviews one_truth_pair_reviews_user_b_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.one_truth_pair_reviews
    ADD CONSTRAINT one_truth_pair_reviews_user_b_id_fkey FOREIGN KEY (user_b_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: ops_runbook_versions ops_runbook_versions_runbook_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ops_runbook_versions
    ADD CONSTRAINT ops_runbook_versions_runbook_id_fkey FOREIGN KEY (runbook_id) REFERENCES public.ops_runbooks(id) ON DELETE RESTRICT;


--
-- Name: ops_runbooks ops_runbooks_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ops_runbooks
    ADD CONSTRAINT ops_runbooks_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: order_action_log order_action_log_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_action_log
    ADD CONSTRAINT order_action_log_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: order_action_log order_action_log_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_action_log
    ADD CONSTRAINT order_action_log_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: order_discount_history order_discount_history_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_discount_history
    ADD CONSTRAINT order_discount_history_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE RESTRICT;


--
-- Name: order_discount_history order_discount_history_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_discount_history
    ADD CONSTRAINT order_discount_history_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: order_return_replacements order_return_replacements_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_replacements
    ADD CONSTRAINT order_return_replacements_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: order_return_replacements order_return_replacements_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_replacements
    ADD CONSTRAINT order_return_replacements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: order_return_replacements order_return_replacements_kit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_replacements
    ADD CONSTRAINT order_return_replacements_kit_id_fkey FOREIGN KEY (kit_id) REFERENCES public.affiliate_supplier_kits(id) ON DELETE SET NULL;


--
-- Name: order_return_replacements order_return_replacements_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_replacements
    ADD CONSTRAINT order_return_replacements_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE SET NULL;


--
-- Name: order_return_replacements order_return_replacements_return_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_replacements
    ADD CONSTRAINT order_return_replacements_return_request_id_fkey FOREIGN KEY (return_request_id) REFERENCES public.order_return_requests(id) ON DELETE CASCADE;


--
-- Name: order_return_request_events order_return_request_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_request_events
    ADD CONSTRAINT order_return_request_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: order_return_request_events order_return_request_events_return_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_request_events
    ADD CONSTRAINT order_return_request_events_return_request_id_fkey FOREIGN KEY (return_request_id) REFERENCES public.order_return_requests(id) ON DELETE CASCADE;


--
-- Name: order_return_request_lines order_return_request_lines_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_request_lines
    ADD CONSTRAINT order_return_request_lines_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.marketplace_order_items(id) ON DELETE CASCADE;


--
-- Name: order_return_request_lines order_return_request_lines_return_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_request_lines
    ADD CONSTRAINT order_return_request_lines_return_request_id_fkey FOREIGN KEY (return_request_id) REFERENCES public.order_return_requests(id) ON DELETE CASCADE;


--
-- Name: order_return_requests order_return_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_requests
    ADD CONSTRAINT order_return_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: order_return_requests order_return_requests_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_requests
    ADD CONSTRAINT order_return_requests_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: order_return_requests order_return_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_requests
    ADD CONSTRAINT order_return_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: order_sms_budgets order_sms_budgets_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_sms_budgets
    ADD CONSTRAINT order_sms_budgets_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: owner_payment_methods owner_payment_methods_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.owner_payment_methods
    ADD CONSTRAINT owner_payment_methods_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: oxsteed_credit_accounts oxsteed_credit_accounts_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_accounts
    ADD CONSTRAINT oxsteed_credit_accounts_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_accounts oxsteed_credit_accounts_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_accounts
    ADD CONSTRAINT oxsteed_credit_accounts_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_accounts oxsteed_credit_accounts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_accounts
    ADD CONSTRAINT oxsteed_credit_accounts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_audit_events oxsteed_credit_audit_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_audit_events
    ADD CONSTRAINT oxsteed_credit_audit_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_audit_events oxsteed_credit_audit_events_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_audit_events
    ADD CONSTRAINT oxsteed_credit_audit_events_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_audit_events oxsteed_credit_audit_events_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_audit_events
    ADD CONSTRAINT oxsteed_credit_audit_events_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_balance_lots oxsteed_credit_balance_lots_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_balance_lots
    ADD CONSTRAINT oxsteed_credit_balance_lots_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_balance_lots oxsteed_credit_balance_lots_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_balance_lots
    ADD CONSTRAINT oxsteed_credit_balance_lots_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_balance_lots oxsteed_credit_balance_lots_originating_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_balance_lots
    ADD CONSTRAINT oxsteed_credit_balance_lots_originating_transaction_id_fkey FOREIGN KEY (originating_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_balance_lots oxsteed_credit_balance_lots_topup_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_balance_lots
    ADD CONSTRAINT oxsteed_credit_balance_lots_topup_id_fkey FOREIGN KEY (topup_id) REFERENCES public.oxsteed_credit_topups(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_card_replacement_requests oxsteed_credit_card_replacement_reques_replacement_card_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_replacement_requests
    ADD CONSTRAINT oxsteed_credit_card_replacement_reques_replacement_card_id_fkey FOREIGN KEY (replacement_card_id) REFERENCES public.oxsteed_credit_cards(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_card_replacement_requests oxsteed_credit_card_replacement_requests_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_replacement_requests
    ADD CONSTRAINT oxsteed_credit_card_replacement_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_card_replacement_requests oxsteed_credit_card_replacement_requests_retired_card_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_replacement_requests
    ADD CONSTRAINT oxsteed_credit_card_replacement_requests_retired_card_id_fkey FOREIGN KEY (retired_card_id) REFERENCES public.oxsteed_credit_cards(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_card_security_challenges oxsteed_credit_card_security_challenges_card_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_security_challenges
    ADD CONSTRAINT oxsteed_credit_card_security_challenges_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.oxsteed_credit_cards(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_card_security_challenges oxsteed_credit_card_security_challenges_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_security_challenges
    ADD CONSTRAINT oxsteed_credit_card_security_challenges_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_card_security_limits oxsteed_credit_card_security_limits_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_security_limits
    ADD CONSTRAINT oxsteed_credit_card_security_limits_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_card_security_operations oxsteed_credit_card_security_operations_card_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_security_operations
    ADD CONSTRAINT oxsteed_credit_card_security_operations_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.oxsteed_credit_cards(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_card_security_operations oxsteed_credit_card_security_operations_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_security_operations
    ADD CONSTRAINT oxsteed_credit_card_security_operations_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_cards oxsteed_credit_cards_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cards
    ADD CONSTRAINT oxsteed_credit_cards_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_cards oxsteed_credit_cards_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cards
    ADD CONSTRAINT oxsteed_credit_cards_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_cards oxsteed_credit_cards_issued_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cards
    ADD CONSTRAINT oxsteed_credit_cards_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_cards oxsteed_credit_cards_replaces_card_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cards
    ADD CONSTRAINT oxsteed_credit_cards_replaces_card_id_fkey FOREIGN KEY (replaces_card_id) REFERENCES public.oxsteed_credit_cards(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_cash_out_dispenses oxsteed_credit_cash_out_dispenses_reversal_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cash_out_dispenses
    ADD CONSTRAINT oxsteed_credit_cash_out_dispenses_reversal_transaction_id_fkey FOREIGN KEY (reversal_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_cash_out_dispenses oxsteed_credit_cash_out_dispenses_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cash_out_dispenses
    ADD CONSTRAINT oxsteed_credit_cash_out_dispenses_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_compliance_cases oxsteed_credit_compliance_cases_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_compliance_cases
    ADD CONSTRAINT oxsteed_credit_compliance_cases_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_compliance_cases oxsteed_credit_compliance_cases_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_compliance_cases
    ADD CONSTRAINT oxsteed_credit_compliance_cases_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_credit_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_credit_transaction_id_fkey FOREIGN KEY (credit_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_debit_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_debit_transaction_id_fkey FOREIGN KEY (debit_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_fee_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_fee_transaction_id_fkey FOREIGN KEY (fee_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES public.oxsteed_credit_currency_quotes(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_currency_quotes oxsteed_credit_currency_quotes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_quotes
    ADD CONSTRAINT oxsteed_credit_currency_quotes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_currency_quotes oxsteed_credit_currency_quotes_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_quotes
    ADD CONSTRAINT oxsteed_credit_currency_quotes_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_customer_entitlements oxsteed_credit_customer_entitlements_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_customer_entitlements
    ADD CONSTRAINT oxsteed_credit_customer_entitlements_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.oxsteed_credit_partner_agreements(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_customer_entitlements oxsteed_credit_customer_entitlements_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_customer_entitlements
    ADD CONSTRAINT oxsteed_credit_customer_entitlements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_customer_entitlements oxsteed_credit_customer_entitlements_customer_id_restrict_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_customer_entitlements
    ADD CONSTRAINT oxsteed_credit_customer_entitlements_customer_id_restrict_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_direction_freezes oxsteed_credit_direction_freezes_cleared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_direction_freezes
    ADD CONSTRAINT oxsteed_credit_direction_freezes_cleared_by_fkey FOREIGN KEY (cleared_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_direction_freezes oxsteed_credit_direction_freezes_frozen_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_direction_freezes
    ADD CONSTRAINT oxsteed_credit_direction_freezes_frozen_by_fkey FOREIGN KEY (frozen_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_dispute_evidence oxsteed_credit_dispute_evidence_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_dispute_evidence
    ADD CONSTRAINT oxsteed_credit_dispute_evidence_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_dispute_evidence oxsteed_credit_dispute_evidence_dispute_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_dispute_evidence
    ADD CONSTRAINT oxsteed_credit_dispute_evidence_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES public.oxsteed_credit_disputes(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_dispute_evidence oxsteed_credit_dispute_evidence_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_dispute_evidence
    ADD CONSTRAINT oxsteed_credit_dispute_evidence_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_dispute_messages oxsteed_credit_dispute_messages_dispute_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_dispute_messages
    ADD CONSTRAINT oxsteed_credit_dispute_messages_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES public.oxsteed_credit_disputes(id) ON DELETE CASCADE;


--
-- Name: oxsteed_credit_disputes oxsteed_credit_disputes_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_disputes
    ADD CONSTRAINT oxsteed_credit_disputes_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_disputes oxsteed_credit_disputes_opened_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_disputes
    ADD CONSTRAINT oxsteed_credit_disputes_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_disputes oxsteed_credit_disputes_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_disputes
    ADD CONSTRAINT oxsteed_credit_disputes_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_disputes oxsteed_credit_disputes_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_disputes
    ADD CONSTRAINT oxsteed_credit_disputes_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_disputes oxsteed_credit_disputes_statement_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_disputes
    ADD CONSTRAINT oxsteed_credit_disputes_statement_document_id_fkey FOREIGN KEY (statement_document_id) REFERENCES public.credit_statement_documents(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_disputes oxsteed_credit_disputes_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_disputes
    ADD CONSTRAINT oxsteed_credit_disputes_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_entitlement_bulk_requests oxsteed_credit_entitlement_bulk_requests_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_entitlement_bulk_requests
    ADD CONSTRAINT oxsteed_credit_entitlement_bulk_requests_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_entitlement_bulk_requests oxsteed_credit_entitlement_bulk_requests_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_entitlement_bulk_requests
    ADD CONSTRAINT oxsteed_credit_entitlement_bulk_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_entitlement_requests oxsteed_credit_entitlement_requests_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_entitlement_requests
    ADD CONSTRAINT oxsteed_credit_entitlement_requests_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.oxsteed_credit_partner_agreements(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_entitlement_requests oxsteed_credit_entitlement_requests_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_entitlement_requests
    ADD CONSTRAINT oxsteed_credit_entitlement_requests_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_entitlement_requests oxsteed_credit_entitlement_requests_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_entitlement_requests
    ADD CONSTRAINT oxsteed_credit_entitlement_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_external_reconciliation_runs oxsteed_credit_external_reconciliation_runs_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_external_reconciliation_runs
    ADD CONSTRAINT oxsteed_credit_external_reconciliation_runs_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.oxsteed_credit_partner_agreements(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_captured_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_captured_by_fkey FOREIGN KEY (captured_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_captured_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_captured_transaction_id_fkey FOREIGN KEY (captured_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_released_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_released_by_fkey FOREIGN KEY (released_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_identity_verifications oxsteed_credit_identity_verifications_appeal_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_identity_verifications
    ADD CONSTRAINT oxsteed_credit_identity_verifications_appeal_reviewed_by_fkey FOREIGN KEY (appeal_reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_identity_verifications oxsteed_credit_identity_verifications_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_identity_verifications
    ADD CONSTRAINT oxsteed_credit_identity_verifications_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_identity_verifications oxsteed_credit_identity_verifications_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_identity_verifications
    ADD CONSTRAINT oxsteed_credit_identity_verifications_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_kiosk_shifts oxsteed_credit_kiosk_shifts_closed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_kiosk_shifts
    ADD CONSTRAINT oxsteed_credit_kiosk_shifts_closed_by_user_id_fkey FOREIGN KEY (closed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_kiosk_shifts oxsteed_credit_kiosk_shifts_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_kiosk_shifts
    ADD CONSTRAINT oxsteed_credit_kiosk_shifts_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.restaurant_app_devices(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_kiosk_shifts oxsteed_credit_kiosk_shifts_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_kiosk_shifts
    ADD CONSTRAINT oxsteed_credit_kiosk_shifts_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_kiosk_shifts oxsteed_credit_kiosk_shifts_opened_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_kiosk_shifts
    ADD CONSTRAINT oxsteed_credit_kiosk_shifts_opened_by_user_id_fkey FOREIGN KEY (opened_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_kiosk_shifts oxsteed_credit_kiosk_shifts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_kiosk_shifts
    ADD CONSTRAINT oxsteed_credit_kiosk_shifts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_location_period_reviews oxsteed_credit_location_period_revie_reviewed_by_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_location_period_reviews
    ADD CONSTRAINT oxsteed_credit_location_period_revie_reviewed_by_device_id_fkey FOREIGN KEY (reviewed_by_device_id) REFERENCES public.restaurant_app_devices(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_location_period_reviews oxsteed_credit_location_period_reviews_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_location_period_reviews
    ADD CONSTRAINT oxsteed_credit_location_period_reviews_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_location_period_reviews oxsteed_credit_location_period_reviews_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_location_period_reviews
    ADD CONSTRAINT oxsteed_credit_location_period_reviews_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_location_period_reviews oxsteed_credit_location_period_reviews_reviewed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_location_period_reviews
    ADD CONSTRAINT oxsteed_credit_location_period_reviews_reviewed_by_user_id_fkey FOREIGN KEY (reviewed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_lot_reclassifications oxsteed_credit_lot_reclassifications_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_lot_reclassifications
    ADD CONSTRAINT oxsteed_credit_lot_reclassifications_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_lot_reclassifications oxsteed_credit_lot_reclassifications_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_lot_reclassifications
    ADD CONSTRAINT oxsteed_credit_lot_reclassifications_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.oxsteed_credit_balance_lots(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_member_codes oxsteed_credit_member_codes_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_member_codes
    ADD CONSTRAINT oxsteed_credit_member_codes_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_notification_outbox oxsteed_credit_notification_outbox_card_audit_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_notification_outbox
    ADD CONSTRAINT oxsteed_credit_notification_outbox_card_audit_event_id_fkey FOREIGN KEY (card_audit_event_id) REFERENCES public.oxsteed_credit_audit_events(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_notification_outbox oxsteed_credit_notification_outbox_hold_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_notification_outbox
    ADD CONSTRAINT oxsteed_credit_notification_outbox_hold_id_fkey FOREIGN KEY (hold_id) REFERENCES public.oxsteed_credit_holds(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_notification_outbox oxsteed_credit_notification_outbox_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_notification_outbox
    ADD CONSTRAINT oxsteed_credit_notification_outbox_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_notification_outbox oxsteed_credit_notification_outbox_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_notification_outbox
    ADD CONSTRAINT oxsteed_credit_notification_outbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_partner_agreements_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_agreements
    ADD CONSTRAINT oxsteed_credit_partner_agreements_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_partner_agreements_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_agreements
    ADD CONSTRAINT oxsteed_credit_partner_agreements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_partner_agreements_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_agreements
    ADD CONSTRAINT oxsteed_credit_partner_agreements_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_records_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_funding_records
    ADD CONSTRAINT oxsteed_credit_partner_funding_records_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_records_partner_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_funding_records
    ADD CONSTRAINT oxsteed_credit_partner_funding_records_partner_ledger_id_fkey FOREIGN KEY (partner_ledger_id) REFERENCES public.oxsteed_credit_partner_ledgers(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_records_reserve_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_funding_records
    ADD CONSTRAINT oxsteed_credit_partner_funding_records_reserve_account_id_fkey FOREIGN KEY (reserve_account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_records_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_funding_records
    ADD CONSTRAINT oxsteed_credit_partner_funding_records_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledgers_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers
    ADD CONSTRAINT oxsteed_credit_partner_ledgers_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledgers_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers
    ADD CONSTRAINT oxsteed_credit_partner_ledgers_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledgers_payable_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers
    ADD CONSTRAINT oxsteed_credit_partner_ledgers_payable_account_id_fkey FOREIGN KEY (payable_account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledgers_reserve_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers
    ADD CONSTRAINT oxsteed_credit_partner_ledgers_reserve_account_id_fkey FOREIGN KEY (reserve_account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_partners oxsteed_credit_partners_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partners
    ADD CONSTRAINT oxsteed_credit_partners_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_partners oxsteed_credit_partners_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partners
    ADD CONSTRAINT oxsteed_credit_partners_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_partners oxsteed_credit_partners_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partners
    ADD CONSTRAINT oxsteed_credit_partners_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_pending_actions oxsteed_credit_pending_actions_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_pending_actions
    ADD CONSTRAINT oxsteed_credit_pending_actions_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_pending_actions oxsteed_credit_pending_actions_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_pending_actions
    ADD CONSTRAINT oxsteed_credit_pending_actions_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_rail_freezes oxsteed_credit_rail_freezes_cleared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_rail_freezes
    ADD CONSTRAINT oxsteed_credit_rail_freezes_cleared_by_fkey FOREIGN KEY (cleared_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_rail_freezes oxsteed_credit_rail_freezes_frozen_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_rail_freezes
    ADD CONSTRAINT oxsteed_credit_rail_freezes_frozen_by_fkey FOREIGN KEY (frozen_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_reconciliation_annotations oxsteed_credit_reconciliation_annotations_author_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reconciliation_annotations
    ADD CONSTRAINT oxsteed_credit_reconciliation_annotations_author_device_id_fkey FOREIGN KEY (author_device_id) REFERENCES public.restaurant_app_devices(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_reconciliation_annotations oxsteed_credit_reconciliation_annotations_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reconciliation_annotations
    ADD CONSTRAINT oxsteed_credit_reconciliation_annotations_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_reconciliation_annotations oxsteed_credit_reconciliation_annotations_exception_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reconciliation_annotations
    ADD CONSTRAINT oxsteed_credit_reconciliation_annotations_exception_id_fkey FOREIGN KEY (exception_id) REFERENCES public.reconciliation_exceptions(id) ON DELETE CASCADE;


--
-- Name: oxsteed_credit_reconciliation_runs oxsteed_credit_reconciliation_runs_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reconciliation_runs
    ADD CONSTRAINT oxsteed_credit_reconciliation_runs_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_reservations oxsteed_credit_reservations_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reservations
    ADD CONSTRAINT oxsteed_credit_reservations_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_reserve_funding_requirements oxsteed_credit_reserve_funding_requirements_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reserve_funding_requirements
    ADD CONSTRAINT oxsteed_credit_reserve_funding_requirements_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE CASCADE;


--
-- Name: oxsteed_credit_reserve_policies oxsteed_credit_reserve_policies_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reserve_policies
    ADD CONSTRAINT oxsteed_credit_reserve_policies_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE CASCADE;


--
-- Name: oxsteed_credit_restaurant_conversions oxsteed_credit_restaurant_conve_journal_fee_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_restaurant_conversions
    ADD CONSTRAINT oxsteed_credit_restaurant_conve_journal_fee_transaction_id_fkey FOREIGN KEY (journal_fee_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_restaurant_conversions oxsteed_credit_restaurant_conversio_journal_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_restaurant_conversions
    ADD CONSTRAINT oxsteed_credit_restaurant_conversio_journal_transaction_id_fkey FOREIGN KEY (journal_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_restaurant_conversions oxsteed_credit_restaurant_conversions_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_restaurant_conversions
    ADD CONSTRAINT oxsteed_credit_restaurant_conversions_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_restaurant_conversions oxsteed_credit_restaurant_conversions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_restaurant_conversions
    ADD CONSTRAINT oxsteed_credit_restaurant_conversions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: oxsteed_credit_sanctions_screenings oxsteed_credit_sanctions_screenings_cleared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_sanctions_screenings
    ADD CONSTRAINT oxsteed_credit_sanctions_screenings_cleared_by_fkey FOREIGN KEY (cleared_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_sanctions_screenings oxsteed_credit_sanctions_screenings_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_sanctions_screenings
    ADD CONSTRAINT oxsteed_credit_sanctions_screenings_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_settlement_reversals oxsteed_credit_settlement_reversals_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlement_reversals
    ADD CONSTRAINT oxsteed_credit_settlement_reversals_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_settlement_reversals oxsteed_credit_settlement_reversals_settlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlement_reversals
    ADD CONSTRAINT oxsteed_credit_settlement_reversals_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES public.oxsteed_credit_settlements(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_settlement_reversals oxsteed_credit_settlement_reversals_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlement_reversals
    ADD CONSTRAINT oxsteed_credit_settlement_reversals_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlements_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlements
    ADD CONSTRAINT oxsteed_credit_settlements_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.oxsteed_credit_partner_agreements(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlements_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlements
    ADD CONSTRAINT oxsteed_credit_settlements_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlements_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlements
    ADD CONSTRAINT oxsteed_credit_settlements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlements_cycle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlements
    ADD CONSTRAINT oxsteed_credit_settlements_cycle_id_fkey FOREIGN KEY (cycle_id) REFERENCES public.oxsteed_credit_settlement_cycles(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlements_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlements
    ADD CONSTRAINT oxsteed_credit_settlements_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlements_payout_initiated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlements
    ADD CONSTRAINT oxsteed_credit_settlements_payout_initiated_by_fkey FOREIGN KEY (payout_initiated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_stepup_challenges oxsteed_credit_stepup_challenges_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_stepup_challenges
    ADD CONSTRAINT oxsteed_credit_stepup_challenges_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_business_payment_method_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_business_payment_method_id_fkey FOREIGN KEY (business_payment_method_id) REFERENCES public.business_payment_methods(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_funded_by_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_funded_by_business_id_fkey FOREIGN KEY (funded_by_business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_funded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_funded_by_user_id_fkey FOREIGN KEY (funded_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_journal_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_journal_transaction_id_fkey FOREIGN KEY (journal_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_retried_from_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_retried_from_fk FOREIGN KEY (retried_from_topup_id) REFERENCES public.oxsteed_credit_topups(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_saved_payment_method_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_saved_payment_method_fk FOREIGN KEY (saved_payment_method_id) REFERENCES public.credit_saved_payment_methods(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_transaction_entries_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transaction_entries
    ADD CONSTRAINT oxsteed_credit_transaction_entries_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_transaction_entries_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transaction_entries
    ADD CONSTRAINT oxsteed_credit_transaction_entries_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transactions_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transactions
    ADD CONSTRAINT oxsteed_credit_transactions_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transactions_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transactions
    ADD CONSTRAINT oxsteed_credit_transactions_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.oxsteed_credit_partner_agreements(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transactions_credit_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transactions
    ADD CONSTRAINT oxsteed_credit_transactions_credit_account_id_fkey FOREIGN KEY (credit_account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transactions_debit_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transactions
    ADD CONSTRAINT oxsteed_credit_transactions_debit_account_id_fkey FOREIGN KEY (debit_account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transactions_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transactions
    ADD CONSTRAINT oxsteed_credit_transactions_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_withdrawals oxsteed_credit_withdrawals_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_withdrawals
    ADD CONSTRAINT oxsteed_credit_withdrawals_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_withdrawals oxsteed_credit_withdrawals_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_withdrawals
    ADD CONSTRAINT oxsteed_credit_withdrawals_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: oxsteed_credit_withdrawals oxsteed_credit_withdrawals_journal_fee_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_withdrawals
    ADD CONSTRAINT oxsteed_credit_withdrawals_journal_fee_transaction_id_fkey FOREIGN KEY (journal_fee_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_withdrawals oxsteed_credit_withdrawals_journal_reversal_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_withdrawals
    ADD CONSTRAINT oxsteed_credit_withdrawals_journal_reversal_transaction_id_fkey FOREIGN KEY (journal_reversal_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_withdrawals oxsteed_credit_withdrawals_journal_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_withdrawals
    ADD CONSTRAINT oxsteed_credit_withdrawals_journal_transaction_id_fkey FOREIGN KEY (journal_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: oxsteed_credit_withdrawals oxsteed_credit_withdrawals_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_withdrawals
    ADD CONSTRAINT oxsteed_credit_withdrawals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: oxsteed_funding_instructions oxsteed_funding_instructions_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_funding_instructions
    ADD CONSTRAINT oxsteed_funding_instructions_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: page_visibility_audit page_visibility_audit_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.page_visibility_audit
    ADD CONSTRAINT page_visibility_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: page_visibility_rules page_visibility_rules_hidden_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.page_visibility_rules
    ADD CONSTRAINT page_visibility_rules_hidden_by_fkey FOREIGN KEY (hidden_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: partner_category_map partner_category_map_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_category_map
    ADD CONSTRAINT partner_category_map_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: partner_category_map partner_category_map_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_category_map
    ADD CONSTRAINT partner_category_map_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: partner_category_map partner_category_map_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_category_map
    ADD CONSTRAINT partner_category_map_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.affiliate_partners(id);


--
-- Name: partner_feed_runs partner_feed_runs_feed_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_feed_runs
    ADD CONSTRAINT partner_feed_runs_feed_id_fkey FOREIGN KEY (feed_id) REFERENCES public.partner_feeds(id);


--
-- Name: partner_feed_runs partner_feed_runs_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_feed_runs
    ADD CONSTRAINT partner_feed_runs_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.affiliate_partners(id);


--
-- Name: partner_feeds partner_feeds_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_feeds
    ADD CONSTRAINT partner_feeds_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.affiliate_partners(id);


--
-- Name: password_reset_attempts password_reset_attempts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.password_reset_attempts
    ADD CONSTRAINT password_reset_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: payment_country_policies payment_country_policies_default_currency_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_country_policies
    ADD CONSTRAINT payment_country_policies_default_currency_fkey FOREIGN KEY (default_currency) REFERENCES public.currency_minor_units(currency_code);


--
-- Name: payment_country_policies payment_country_policies_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_country_policies
    ADD CONSTRAINT payment_country_policies_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: payment_fx_quotes payment_fx_quotes_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_fx_quotes
    ADD CONSTRAINT payment_fx_quotes_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: payment_fx_quotes payment_fx_quotes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_fx_quotes
    ADD CONSTRAINT payment_fx_quotes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: payment_refund_attempts payment_refund_attempts_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_refund_attempts
    ADD CONSTRAINT payment_refund_attempts_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: payment_refund_attempts payment_refund_attempts_impersonated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_refund_attempts
    ADD CONSTRAINT payment_refund_attempts_impersonated_by_fkey FOREIGN KEY (impersonated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: payment_refund_attempts payment_refund_attempts_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_refund_attempts
    ADD CONSTRAINT payment_refund_attempts_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE CASCADE;


--
-- Name: payments payments_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: payments payments_payee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_payee_id_fkey FOREIGN KEY (payee_id) REFERENCES public.users(id);


--
-- Name: payments payments_payer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_payer_id_fkey FOREIGN KEY (payer_id) REFERENCES public.users(id);


--
-- Name: payout_method_display_private payout_method_display_private_method_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_method_display_private
    ADD CONSTRAINT payout_method_display_private_method_id_fkey FOREIGN KEY (method_id) REFERENCES public.payout_methods(id) ON DELETE CASCADE;


--
-- Name: payout_methods payout_methods_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_methods
    ADD CONSTRAINT payout_methods_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: payout_reconciliation payout_reconciliation_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_reconciliation
    ADD CONSTRAINT payout_reconciliation_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: payout_reconciliation payout_reconciliation_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_reconciliation
    ADD CONSTRAINT payout_reconciliation_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.affiliate_payouts(id);


--
-- Name: payout_reconciliation_private payout_reconciliation_private_reconciliation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_reconciliation_private
    ADD CONSTRAINT payout_reconciliation_private_reconciliation_id_fkey FOREIGN KEY (reconciliation_id) REFERENCES public.payout_reconciliation(id) ON DELETE CASCADE;


--
-- Name: payout_transactions payout_transactions_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_transactions
    ADD CONSTRAINT payout_transactions_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.affiliate_payouts(id) ON DELETE CASCADE;


--
-- Name: pending_registration_address_private pending_registration_address_private_registration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pending_registration_address_private
    ADD CONSTRAINT pending_registration_address_private_registration_id_fkey FOREIGN KEY (registration_id) REFERENCES public.pending_registrations(id) ON DELETE CASCADE;


--
-- Name: pending_registration_successor_indexes pending_registration_successor_indexes_registration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pending_registration_successor_indexes
    ADD CONSTRAINT pending_registration_successor_indexes_registration_id_fkey FOREIGN KEY (registration_id) REFERENCES public.pending_registrations(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: pending_registrations pending_registrations_investor_invitation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pending_registrations
    ADD CONSTRAINT pending_registrations_investor_invitation_id_fkey FOREIGN KEY (investor_invitation_id) REFERENCES public.investor_invitations(id) ON DELETE SET NULL;


--
-- Name: pending_registrations pending_registrations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pending_registrations
    ADD CONSTRAINT pending_registrations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: planned_need_cost_history planned_need_cost_history_planned_need_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_need_cost_history
    ADD CONSTRAINT planned_need_cost_history_planned_need_id_fkey FOREIGN KEY (planned_need_id) REFERENCES public.planned_needs(id) ON DELETE CASCADE;


--
-- Name: planned_need_cost_history planned_need_cost_history_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_need_cost_history
    ADD CONSTRAINT planned_need_cost_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: planned_needs planned_needs_home_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_needs
    ADD CONSTRAINT planned_needs_home_id_fkey FOREIGN KEY (home_id) REFERENCES public.user_homes(id) ON DELETE SET NULL;


--
-- Name: planned_needs planned_needs_parent_need_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_needs
    ADD CONSTRAINT planned_needs_parent_need_id_fkey FOREIGN KEY (parent_need_id) REFERENCES public.planned_needs(id) ON DELETE SET NULL;


--
-- Name: planned_needs planned_needs_preferred_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_needs
    ADD CONSTRAINT planned_needs_preferred_helper_id_fkey FOREIGN KEY (preferred_helper_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: planned_needs planned_needs_published_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_needs
    ADD CONSTRAINT planned_needs_published_job_id_fkey FOREIGN KEY (published_job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: planned_needs planned_needs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_needs
    ADD CONSTRAINT planned_needs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: planned_needs planned_needs_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_needs
    ADD CONSTRAINT planned_needs_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.user_vehicles(id) ON DELETE SET NULL;


--
-- Name: platform_config platform_config_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_config
    ADD CONSTRAINT platform_config_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: platform_country_exceptions platform_country_exceptions_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_country_exceptions
    ADD CONSTRAINT platform_country_exceptions_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: platform_country_exceptions platform_country_exceptions_feature_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_country_exceptions
    ADD CONSTRAINT platform_country_exceptions_feature_key_fkey FOREIGN KEY (feature_key) REFERENCES public.platform_features(key) ON DELETE CASCADE;


--
-- Name: platform_country_exceptions platform_country_exceptions_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_country_exceptions
    ADD CONSTRAINT platform_country_exceptions_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: platform_country_exceptions platform_country_exceptions_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_country_exceptions
    ADD CONSTRAINT platform_country_exceptions_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id);


--
-- Name: platform_country_exceptions platform_country_exceptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_country_exceptions
    ADD CONSTRAINT platform_country_exceptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: platform_feature_countries platform_feature_countries_feature_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_countries
    ADD CONSTRAINT platform_feature_countries_feature_key_fkey FOREIGN KEY (feature_key) REFERENCES public.platform_features(key) ON DELETE CASCADE;


--
-- Name: platform_feature_countries platform_feature_countries_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_countries
    ADD CONSTRAINT platform_feature_countries_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_grants platform_feature_grants_feature_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_grants
    ADD CONSTRAINT platform_feature_grants_feature_key_fkey FOREIGN KEY (feature_key) REFERENCES public.platform_features(key) ON DELETE CASCADE;


--
-- Name: platform_feature_grants platform_feature_grants_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_grants
    ADD CONSTRAINT platform_feature_grants_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_grants platform_feature_grants_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_grants
    ADD CONSTRAINT platform_feature_grants_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_grants platform_feature_grants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_grants
    ADD CONSTRAINT platform_feature_grants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: platform_feature_invite_requests platform_feature_invite_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invite_requests
    ADD CONSTRAINT platform_feature_invite_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_invite_requests platform_feature_invite_requests_feature_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invite_requests
    ADD CONSTRAINT platform_feature_invite_requests_feature_key_fkey FOREIGN KEY (feature_key) REFERENCES public.platform_features(key) ON DELETE CASCADE;


--
-- Name: platform_feature_invite_requests platform_feature_invite_requests_first_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invite_requests
    ADD CONSTRAINT platform_feature_invite_requests_first_approved_by_fkey FOREIGN KEY (first_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_invite_requests platform_feature_invite_requests_second_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invite_requests
    ADD CONSTRAINT platform_feature_invite_requests_second_approved_by_fkey FOREIGN KEY (second_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_invite_requests platform_feature_invite_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invite_requests
    ADD CONSTRAINT platform_feature_invite_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: platform_feature_invites platform_feature_invites_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invites
    ADD CONSTRAINT platform_feature_invites_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_invites platform_feature_invites_feature_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invites
    ADD CONSTRAINT platform_feature_invites_feature_key_fkey FOREIGN KEY (feature_key) REFERENCES public.platform_features(key) ON DELETE CASCADE;


--
-- Name: platform_feature_invites platform_feature_invites_redeemed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invites
    ADD CONSTRAINT platform_feature_invites_redeemed_by_fkey FOREIGN KEY (redeemed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_invites platform_feature_invites_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invites
    ADD CONSTRAINT platform_feature_invites_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_invites platform_feature_invites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invites
    ADD CONSTRAINT platform_feature_invites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: platform_feature_legal_hold_clears platform_feature_legal_hold_clears_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_legal_hold_clears
    ADD CONSTRAINT platform_feature_legal_hold_clears_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_legal_hold_clears platform_feature_legal_hold_clears_feature_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_legal_hold_clears
    ADD CONSTRAINT platform_feature_legal_hold_clears_feature_key_fkey FOREIGN KEY (feature_key) REFERENCES public.platform_features(key) ON DELETE CASCADE;


--
-- Name: platform_feature_legal_hold_clears platform_feature_legal_hold_clears_first_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_legal_hold_clears
    ADD CONSTRAINT platform_feature_legal_hold_clears_first_approved_by_fkey FOREIGN KEY (first_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_legal_hold_clears platform_feature_legal_hold_clears_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_legal_hold_clears
    ADD CONSTRAINT platform_feature_legal_hold_clears_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_legal_hold_clears platform_feature_legal_hold_clears_second_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_legal_hold_clears
    ADD CONSTRAINT platform_feature_legal_hold_clears_second_approved_by_fkey FOREIGN KEY (second_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_level_changes platform_feature_level_changes_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_level_changes
    ADD CONSTRAINT platform_feature_level_changes_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_level_changes platform_feature_level_changes_feature_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_level_changes
    ADD CONSTRAINT platform_feature_level_changes_feature_key_fkey FOREIGN KEY (feature_key) REFERENCES public.platform_features(key) ON DELETE CASCADE;


--
-- Name: platform_feature_level_changes platform_feature_level_changes_first_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_level_changes
    ADD CONSTRAINT platform_feature_level_changes_first_approved_by_fkey FOREIGN KEY (first_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_level_changes platform_feature_level_changes_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_level_changes
    ADD CONSTRAINT platform_feature_level_changes_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_level_changes platform_feature_level_changes_second_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_level_changes
    ADD CONSTRAINT platform_feature_level_changes_second_approved_by_fkey FOREIGN KEY (second_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_feature_licenses platform_feature_licenses_feature_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_licenses
    ADD CONSTRAINT platform_feature_licenses_feature_key_fkey FOREIGN KEY (feature_key) REFERENCES public.platform_features(key) ON DELETE CASCADE;


--
-- Name: platform_feature_licenses platform_feature_licenses_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_licenses
    ADD CONSTRAINT platform_feature_licenses_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_features platform_features_sector_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_features
    ADD CONSTRAINT platform_features_sector_key_fkey FOREIGN KEY (sector_key) REFERENCES public.platform_sectors(key) ON DELETE SET NULL;


--
-- Name: platform_features platform_features_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_features
    ADD CONSTRAINT platform_features_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_sector_grants platform_sector_grants_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_grants
    ADD CONSTRAINT platform_sector_grants_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_sector_grants platform_sector_grants_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_grants
    ADD CONSTRAINT platform_sector_grants_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_sector_grants platform_sector_grants_sector_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_grants
    ADD CONSTRAINT platform_sector_grants_sector_key_fkey FOREIGN KEY (sector_key) REFERENCES public.platform_sectors(key) ON DELETE CASCADE;


--
-- Name: platform_sector_grants platform_sector_grants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_grants
    ADD CONSTRAINT platform_sector_grants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: platform_sector_invites platform_sector_invites_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_invites
    ADD CONSTRAINT platform_sector_invites_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_sector_invites platform_sector_invites_redeemed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_invites
    ADD CONSTRAINT platform_sector_invites_redeemed_by_fkey FOREIGN KEY (redeemed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_sector_invites platform_sector_invites_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_invites
    ADD CONSTRAINT platform_sector_invites_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_sector_invites platform_sector_invites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_invites
    ADD CONSTRAINT platform_sector_invites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: platform_sector_level_changes platform_sector_level_changes_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_level_changes
    ADD CONSTRAINT platform_sector_level_changes_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_sector_level_changes platform_sector_level_changes_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_level_changes
    ADD CONSTRAINT platform_sector_level_changes_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_sector_level_changes platform_sector_level_changes_sector_key_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_level_changes
    ADD CONSTRAINT platform_sector_level_changes_sector_key_fkey FOREIGN KEY (sector_key) REFERENCES public.platform_sectors(key) ON DELETE CASCADE;


--
-- Name: platform_sectors platform_sectors_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sectors
    ADD CONSTRAINT platform_sectors_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: platform_settings platform_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: platform_starter_set platform_starter_set_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_starter_set
    ADD CONSTRAINT platform_starter_set_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: policy_notice_acknowledgements policy_notice_acknowledgements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_acknowledgements
    ADD CONSTRAINT policy_notice_acknowledgements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: policy_notice_batches policy_notice_batches_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_batches
    ADD CONSTRAINT policy_notice_batches_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.policy_notice_campaigns(id);


--
-- Name: policy_notice_campaigns policy_notice_campaigns_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_campaigns
    ADD CONSTRAINT policy_notice_campaigns_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: policy_notice_deliveries policy_notice_deliveries_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_deliveries
    ADD CONSTRAINT policy_notice_deliveries_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.policy_notice_batches(id);


--
-- Name: policy_notice_deliveries policy_notice_deliveries_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_deliveries
    ADD CONSTRAINT policy_notice_deliveries_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.policy_notice_campaigns(id);


--
-- Name: policy_notice_deliveries policy_notice_deliveries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_deliveries
    ADD CONSTRAINT policy_notice_deliveries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: policy_rules policy_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_rules
    ADD CONSTRAINT policy_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: pooled_order_participants pooled_order_participants_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_order_participants
    ADD CONSTRAINT pooled_order_participants_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id);


--
-- Name: pooled_order_participants pooled_order_participants_pooled_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_order_participants
    ADD CONSTRAINT pooled_order_participants_pooled_order_id_fkey FOREIGN KEY (pooled_order_id) REFERENCES public.pooled_orders(id);


--
-- Name: pooled_order_participants pooled_order_participants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_order_participants
    ADD CONSTRAINT pooled_order_participants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: pooled_orders pooled_orders_lane_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_orders
    ADD CONSTRAINT pooled_orders_lane_id_fkey FOREIGN KEY (lane_id) REFERENCES public.logistics_lanes(id);


--
-- Name: pooled_orders pooled_orders_organizer_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_orders
    ADD CONSTRAINT pooled_orders_organizer_business_id_fkey FOREIGN KEY (organizer_business_id) REFERENCES public.businesses(id);


--
-- Name: pooled_orders pooled_orders_organizer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_orders
    ADD CONSTRAINT pooled_orders_organizer_user_id_fkey FOREIGN KEY (organizer_user_id) REFERENCES public.users(id);


--
-- Name: pooled_orders pooled_orders_supplier_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_orders
    ADD CONSTRAINT pooled_orders_supplier_product_id_fkey FOREIGN KEY (supplier_product_id) REFERENCES public.supplier_products(id);


--
-- Name: pooled_orders pooled_orders_supplier_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_orders
    ADD CONSTRAINT pooled_orders_supplier_quote_id_fkey FOREIGN KEY (supplier_quote_id) REFERENCES public.supplier_quotes(id);


--
-- Name: pooled_participant_destination_private pooled_participant_destination_private_participant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_participant_destination_private
    ADD CONSTRAINT pooled_participant_destination_private_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.pooled_order_participants(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: practice_account_links practice_account_links_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_account_links
    ADD CONSTRAINT practice_account_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: practice_handoff_codes practice_handoff_codes_link_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_handoff_codes
    ADD CONSTRAINT practice_handoff_codes_link_id_fkey FOREIGN KEY (link_id) REFERENCES public.practice_account_links(id) ON DELETE CASCADE;


--
-- Name: practice_inbox_messages practice_inbox_messages_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_inbox_messages
    ADD CONSTRAINT practice_inbox_messages_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: practice_world_personas practice_world_personas_practice_world_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_world_personas
    ADD CONSTRAINT practice_world_personas_practice_world_id_fkey FOREIGN KEY (practice_world_id) REFERENCES public.practice_worlds(practice_world_id) ON DELETE CASCADE;


--
-- Name: practice_world_personas practice_world_personas_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_world_personas
    ADD CONSTRAINT practice_world_personas_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: practice_world_seed_versions practice_world_seed_versions_practice_world_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_world_seed_versions
    ADD CONSTRAINT practice_world_seed_versions_practice_world_id_fkey FOREIGN KEY (practice_world_id) REFERENCES public.practice_worlds(practice_world_id) ON DELETE CASCADE;


--
-- Name: pre_chat_forms pre_chat_forms_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pre_chat_forms
    ADD CONSTRAINT pre_chat_forms_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: pre_chat_forms pre_chat_forms_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pre_chat_forms
    ADD CONSTRAINT pre_chat_forms_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: pre_chat_forms pre_chat_forms_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pre_chat_forms
    ADD CONSTRAINT pre_chat_forms_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: pricing_override_log pricing_override_log_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_override_log
    ADD CONSTRAINT pricing_override_log_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: pricing_overrides pricing_overrides_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_overrides
    ADD CONSTRAINT pricing_overrides_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: pricing_quotes pricing_quotes_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_quotes
    ADD CONSTRAINT pricing_quotes_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.pricing_rules(id) ON DELETE SET NULL;


--
-- Name: pricing_rule_audit pricing_rule_audit_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_rule_audit
    ADD CONSTRAINT pricing_rule_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: pricing_rule_audit pricing_rule_audit_rule_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_rule_audit
    ADD CONSTRAINT pricing_rule_audit_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES public.pricing_rules(id) ON DELETE SET NULL;


--
-- Name: pricing_rules pricing_rules_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_rules
    ADD CONSTRAINT pricing_rules_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: pricing_rules pricing_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_rules
    ADD CONSTRAINT pricing_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: privacy_erasure_requests privacy_erasure_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.privacy_erasure_requests
    ADD CONSTRAINT privacy_erasure_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: privacy_export_verifications privacy_export_verifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.privacy_export_verifications
    ADD CONSTRAINT privacy_export_verifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: product_bulk_tiers product_bulk_tiers_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_bulk_tiers
    ADD CONSTRAINT product_bulk_tiers_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.business_products(id) ON DELETE CASCADE;


--
-- Name: product_bundle_items product_bundle_items_bundle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_bundle_items
    ADD CONSTRAINT product_bundle_items_bundle_id_fkey FOREIGN KEY (bundle_id) REFERENCES public.product_bundles(id) ON DELETE CASCADE;


--
-- Name: product_bundle_items product_bundle_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_bundle_items
    ADD CONSTRAINT product_bundle_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.business_products(id) ON DELETE CASCADE;


--
-- Name: product_bundles product_bundles_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_bundles
    ADD CONSTRAINT product_bundles_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: product_pricing_history product_pricing_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_pricing_history
    ADD CONSTRAINT product_pricing_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id);


--
-- Name: product_pricing_history product_pricing_history_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_pricing_history
    ADD CONSTRAINT product_pricing_history_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.business_products(id) ON DELETE CASCADE;


--
-- Name: product_pricing_rules product_pricing_rules_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_pricing_rules
    ADD CONSTRAINT product_pricing_rules_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: product_promo_code_usage product_promo_code_usage_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_promo_code_usage
    ADD CONSTRAINT product_promo_code_usage_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id);


--
-- Name: product_promo_code_usage product_promo_code_usage_promo_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_promo_code_usage
    ADD CONSTRAINT product_promo_code_usage_promo_code_id_fkey FOREIGN KEY (promo_code_id) REFERENCES public.product_promo_codes(id) ON DELETE CASCADE;


--
-- Name: product_promo_codes product_promo_codes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_promo_codes
    ADD CONSTRAINT product_promo_codes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: product_promotions product_promotions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_promotions
    ADD CONSTRAINT product_promotions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: product_reviews product_reviews_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_reviews
    ADD CONSTRAINT product_reviews_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: product_reviews product_reviews_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_reviews
    ADD CONSTRAINT product_reviews_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE CASCADE;


--
-- Name: professional_compliance_records professional_compliance_records_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_compliance_records
    ADD CONSTRAINT professional_compliance_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: professional_compliance_records professional_compliance_records_engagement_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_compliance_records
    ADD CONSTRAINT professional_compliance_records_engagement_request_id_fkey FOREIGN KEY (engagement_request_id) REFERENCES public.professional_engagement_requests(id) ON DELETE CASCADE;


--
-- Name: professional_engagement_requests professional_engagement_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_engagement_requests
    ADD CONSTRAINT professional_engagement_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: professional_engagement_requests professional_engagement_requests_linked_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_engagement_requests
    ADD CONSTRAINT professional_engagement_requests_linked_quote_id_fkey FOREIGN KEY (linked_quote_id) REFERENCES public.business_quotes(id) ON DELETE SET NULL;


--
-- Name: professional_engagement_requests professional_engagement_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_engagement_requests
    ADD CONSTRAINT professional_engagement_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: professional_operation_settings professional_operation_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_operation_settings
    ADD CONSTRAINT professional_operation_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: professional_service_packages professional_service_packages_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_service_packages
    ADD CONSTRAINT professional_service_packages_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: profile_visibility_appeals profile_visibility_appeals_appellant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_appeals
    ADD CONSTRAINT profile_visibility_appeals_appellant_id_fkey FOREIGN KEY (appellant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: profile_visibility_appeals profile_visibility_appeals_hide_audit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_appeals
    ADD CONSTRAINT profile_visibility_appeals_hide_audit_id_fkey FOREIGN KEY (hide_audit_id) REFERENCES public.admin_audit_log(id) ON DELETE SET NULL;


--
-- Name: profile_visibility_appeals profile_visibility_appeals_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_appeals
    ADD CONSTRAINT profile_visibility_appeals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: profile_visibility_approvals profile_visibility_approvals_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_approvals
    ADD CONSTRAINT profile_visibility_approvals_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: profile_visibility_approvals profile_visibility_approvals_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_approvals
    ADD CONSTRAINT profile_visibility_approvals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: profile_visibility_owner_notifications profile_visibility_owner_notifications_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_owner_notifications
    ADD CONSTRAINT profile_visibility_owner_notifications_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id);


--
-- Name: profile_visibility_scheduled_actions profile_visibility_scheduled_actions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_scheduled_actions
    ADD CONSTRAINT profile_visibility_scheduled_actions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: promo_redemption_adjustments promo_redemption_adjustments_redemption_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promo_redemption_adjustments
    ADD CONSTRAINT promo_redemption_adjustments_redemption_id_fkey FOREIGN KEY (redemption_id) REFERENCES public.promo_redemptions(id) ON DELETE RESTRICT;


--
-- Name: promo_redemptions promo_redemptions_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promo_redemptions
    ADD CONSTRAINT promo_redemptions_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id) ON DELETE RESTRICT;


--
-- Name: promotion_link_events promotion_link_events_attributed_visit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promotion_link_events
    ADD CONSTRAINT promotion_link_events_attributed_visit_id_fkey FOREIGN KEY (attributed_visit_id) REFERENCES public.promotion_link_events(id) ON DELETE SET NULL;


--
-- Name: promotion_link_events promotion_link_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promotion_link_events
    ADD CONSTRAINT promotion_link_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: promotion_link_events promotion_link_events_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promotion_link_events
    ADD CONSTRAINT promotion_link_events_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: propensity_scores propensity_scores_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.propensity_scores
    ADD CONSTRAINT propensity_scores_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: properties properties_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: properties properties_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: properties properties_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_common_areas property_common_areas_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_common_areas
    ADD CONSTRAINT property_common_areas_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_common_areas property_common_areas_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_common_areas
    ADD CONSTRAINT property_common_areas_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE CASCADE;


--
-- Name: property_compliance_records property_compliance_records_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_compliance_records
    ADD CONSTRAINT property_compliance_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_compliance_records property_compliance_records_request_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_compliance_records
    ADD CONSTRAINT property_compliance_records_request_id_fk FOREIGN KEY (request_id) REFERENCES public.property_maintenance_requests(id) ON DELETE SET NULL;


--
-- Name: property_compliance_records property_compliance_records_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_compliance_records
    ADD CONSTRAINT property_compliance_records_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.property_portfolio_units(id) ON DELETE SET NULL;


--
-- Name: property_entry_records property_entry_records_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_entry_records
    ADD CONSTRAINT property_entry_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_entry_records property_entry_records_consent_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_entry_records
    ADD CONSTRAINT property_entry_records_consent_recorded_by_fkey FOREIGN KEY (consent_recorded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_entry_records property_entry_records_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_entry_records
    ADD CONSTRAINT property_entry_records_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.property_maintenance_requests(id) ON DELETE CASCADE;


--
-- Name: property_entry_records property_entry_records_selected_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_entry_records
    ADD CONSTRAINT property_entry_records_selected_by_fkey FOREIGN KEY (selected_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_incidents property_incidents_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_incidents
    ADD CONSTRAINT property_incidents_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_incidents property_incidents_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_incidents
    ADD CONSTRAINT property_incidents_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_incidents property_incidents_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_incidents
    ADD CONSTRAINT property_incidents_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_incidents property_incidents_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_incidents
    ADD CONSTRAINT property_incidents_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE CASCADE;


--
-- Name: property_incidents property_incidents_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_incidents
    ADD CONSTRAINT property_incidents_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.property_maintenance_requests(id) ON DELETE SET NULL;


--
-- Name: property_incidents property_incidents_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_incidents
    ADD CONSTRAINT property_incidents_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.property_portfolio_units(id) ON DELETE SET NULL;


--
-- Name: property_key_events property_key_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_key_events
    ADD CONSTRAINT property_key_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_key_events property_key_events_key_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_key_events
    ADD CONSTRAINT property_key_events_key_id_fkey FOREIGN KEY (key_id) REFERENCES public.property_keys(id) ON DELETE CASCADE;


--
-- Name: property_key_events property_key_events_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_key_events
    ADD CONSTRAINT property_key_events_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.property_maintenance_requests(id) ON DELETE SET NULL;


--
-- Name: property_keys property_keys_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_keys
    ADD CONSTRAINT property_keys_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_keys property_keys_holder_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_keys
    ADD CONSTRAINT property_keys_holder_user_id_fkey FOREIGN KEY (holder_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_keys property_keys_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_keys
    ADD CONSTRAINT property_keys_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE CASCADE;


--
-- Name: property_keys property_keys_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_keys
    ADD CONSTRAINT property_keys_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.property_portfolio_units(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_request_events property_maintenance_request_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_request_events
    ADD CONSTRAINT property_maintenance_request_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_request_events property_maintenance_request_events_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_request_events
    ADD CONSTRAINT property_maintenance_request_events_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.property_maintenance_requests(id) ON DELETE CASCADE;


--
-- Name: property_maintenance_requests property_maintenance_requests_approval_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_approval_decided_by_fkey FOREIGN KEY (approval_decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_requests property_maintenance_requests_assigned_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_assigned_helper_id_fkey FOREIGN KEY (assigned_helper_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_requests property_maintenance_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_maintenance_requests property_maintenance_requests_common_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_common_area_id_fkey FOREIGN KEY (common_area_id) REFERENCES public.property_common_areas(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_requests property_maintenance_requests_duplicate_of_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_duplicate_of_id_fkey FOREIGN KEY (duplicate_of_id) REFERENCES public.property_maintenance_requests(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_requests property_maintenance_requests_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_requests property_maintenance_requests_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: property_maintenance_requests property_maintenance_requests_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_requests property_maintenance_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_requests property_maintenance_requests_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.property_portfolio_units(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_schedules property_maintenance_schedules_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_schedules
    ADD CONSTRAINT property_maintenance_schedules_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_maintenance_schedules property_maintenance_schedules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_schedules
    ADD CONSTRAINT property_maintenance_schedules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_schedules property_maintenance_schedules_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_schedules
    ADD CONSTRAINT property_maintenance_schedules_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE CASCADE;


--
-- Name: property_maintenance_schedules property_maintenance_schedules_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_schedules
    ADD CONSTRAINT property_maintenance_schedules_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.property_portfolio_units(id) ON DELETE SET NULL;


--
-- Name: property_maintenance_schedules property_maintenance_schedules_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_schedules
    ADD CONSTRAINT property_maintenance_schedules_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.property_vendors(id) ON DELETE SET NULL;


--
-- Name: property_management_packages property_management_packages_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_management_packages
    ADD CONSTRAINT property_management_packages_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_operation_settings property_operation_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_operation_settings
    ADD CONSTRAINT property_operation_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_portfolio_units property_portfolio_units_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_portfolio_units
    ADD CONSTRAINT property_portfolio_units_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_portfolio_units property_portfolio_units_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_portfolio_units
    ADD CONSTRAINT property_portfolio_units_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE SET NULL;


--
-- Name: property_reserve_movements property_reserve_movements_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_reserve_movements
    ADD CONSTRAINT property_reserve_movements_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_reserve_movements property_reserve_movements_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_reserve_movements
    ADD CONSTRAINT property_reserve_movements_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE CASCADE;


--
-- Name: property_staff_assignments property_staff_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_staff_assignments
    ADD CONSTRAINT property_staff_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_staff_assignments property_staff_assignments_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_staff_assignments
    ADD CONSTRAINT property_staff_assignments_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_staff_assignments property_staff_assignments_ended_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_staff_assignments
    ADD CONSTRAINT property_staff_assignments_ended_by_fkey FOREIGN KEY (ended_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_staff_assignments property_staff_assignments_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_staff_assignments
    ADD CONSTRAINT property_staff_assignments_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE CASCADE;


--
-- Name: property_staff_assignments property_staff_assignments_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_staff_assignments
    ADD CONSTRAINT property_staff_assignments_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_staff_assignments property_staff_assignments_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_staff_assignments
    ADD CONSTRAINT property_staff_assignments_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.property_portfolio_units(id) ON DELETE CASCADE;


--
-- Name: property_staff_assignments property_staff_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_staff_assignments
    ADD CONSTRAINT property_staff_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: property_turnovers property_turnovers_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_turnovers
    ADD CONSTRAINT property_turnovers_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_turnovers property_turnovers_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_turnovers
    ADD CONSTRAINT property_turnovers_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_turnovers property_turnovers_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_turnovers
    ADD CONSTRAINT property_turnovers_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE CASCADE;


--
-- Name: property_turnovers property_turnovers_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_turnovers
    ADD CONSTRAINT property_turnovers_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.property_portfolio_units(id) ON DELETE CASCADE;


--
-- Name: property_vendor_invoices property_vendor_invoices_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendor_invoices
    ADD CONSTRAINT property_vendor_invoices_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_vendor_invoices property_vendor_invoices_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendor_invoices
    ADD CONSTRAINT property_vendor_invoices_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_vendor_invoices property_vendor_invoices_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendor_invoices
    ADD CONSTRAINT property_vendor_invoices_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_vendor_invoices property_vendor_invoices_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendor_invoices
    ADD CONSTRAINT property_vendor_invoices_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE SET NULL;


--
-- Name: property_vendor_invoices property_vendor_invoices_unit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendor_invoices
    ADD CONSTRAINT property_vendor_invoices_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES public.property_portfolio_units(id) ON DELETE SET NULL;


--
-- Name: property_vendor_invoices property_vendor_invoices_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendor_invoices
    ADD CONSTRAINT property_vendor_invoices_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.property_vendors(id) ON DELETE RESTRICT;


--
-- Name: property_vendor_invoices property_vendor_invoices_work_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendor_invoices
    ADD CONSTRAINT property_vendor_invoices_work_order_id_fkey FOREIGN KEY (work_order_id) REFERENCES public.property_work_orders(id) ON DELETE SET NULL;


--
-- Name: property_vendors property_vendors_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendors
    ADD CONSTRAINT property_vendors_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_vendors property_vendors_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendors
    ADD CONSTRAINT property_vendors_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_work_orders property_work_orders_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_orders
    ADD CONSTRAINT property_work_orders_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_work_orders property_work_orders_issued_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_orders
    ADD CONSTRAINT property_work_orders_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_work_orders property_work_orders_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_orders
    ADD CONSTRAINT property_work_orders_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES public.property_work_quotes(id) ON DELETE SET NULL;


--
-- Name: property_work_orders property_work_orders_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_orders
    ADD CONSTRAINT property_work_orders_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.property_maintenance_requests(id) ON DELETE CASCADE;


--
-- Name: property_work_orders property_work_orders_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_orders
    ADD CONSTRAINT property_work_orders_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.property_vendors(id) ON DELETE RESTRICT;


--
-- Name: property_work_quotes property_work_quotes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_quotes
    ADD CONSTRAINT property_work_quotes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: property_work_quotes property_work_quotes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_quotes
    ADD CONSTRAINT property_work_quotes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: property_work_quotes property_work_quotes_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_quotes
    ADD CONSTRAINT property_work_quotes_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.property_maintenance_requests(id) ON DELETE CASCADE;


--
-- Name: property_work_quotes property_work_quotes_vendor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_quotes
    ADD CONSTRAINT property_work_quotes_vendor_id_fkey FOREIGN KEY (vendor_id) REFERENCES public.property_vendors(id) ON DELETE CASCADE;


--
-- Name: prospect_imports prospect_imports_imported_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_imports
    ADD CONSTRAINT prospect_imports_imported_by_fkey FOREIGN KEY (imported_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: prospect_suppressions prospect_suppressions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_suppressions
    ADD CONSTRAINT prospect_suppressions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: provisioning_exceptions provisioning_exceptions_reported_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.provisioning_exceptions
    ADD CONSTRAINT provisioning_exceptions_reported_by_fkey FOREIGN KEY (reported_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: provisioning_exceptions provisioning_exceptions_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.provisioning_exceptions
    ADD CONSTRAINT provisioning_exceptions_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.signup_provisioning_requests(id) ON DELETE CASCADE;


--
-- Name: provisioning_exceptions provisioning_exceptions_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.provisioning_exceptions
    ADD CONSTRAINT provisioning_exceptions_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: pulse_score_events pulse_score_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pulse_score_events
    ADD CONSTRAINT pulse_score_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: pulse_score_settings pulse_score_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pulse_score_settings
    ADD CONSTRAINT pulse_score_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: purchase_order_destination_private purchase_order_destination_private_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_order_destination_private
    ADD CONSTRAINT purchase_order_destination_private_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: purchase_orders purchase_orders_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: purchase_orders purchase_orders_assigned_coordinator_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_assigned_coordinator_fkey FOREIGN KEY (assigned_coordinator) REFERENCES public.users(id);


--
-- Name: purchase_orders purchase_orders_buyer_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_buyer_business_id_fkey FOREIGN KEY (buyer_business_id) REFERENCES public.businesses(id);


--
-- Name: purchase_orders purchase_orders_buyer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_buyer_user_id_fkey FOREIGN KEY (buyer_user_id) REFERENCES public.users(id);


--
-- Name: purchase_orders purchase_orders_lane_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_lane_id_fkey FOREIGN KEY (lane_id) REFERENCES public.logistics_lanes(id);


--
-- Name: purchase_orders purchase_orders_pooled_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_pooled_order_id_fkey FOREIGN KEY (pooled_order_id) REFERENCES public.pooled_orders(id);


--
-- Name: purchase_orders purchase_orders_sourcing_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_sourcing_request_id_fkey FOREIGN KEY (sourcing_request_id) REFERENCES public.sourcing_requests(id);


--
-- Name: purchase_orders purchase_orders_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.supplier_profiles(id);


--
-- Name: purchase_orders purchase_orders_supplier_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_supplier_product_id_fkey FOREIGN KEY (supplier_product_id) REFERENCES public.supplier_products(id);


--
-- Name: purchase_orders purchase_orders_supplier_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_supplier_quote_id_fkey FOREIGN KEY (supplier_quote_id) REFERENCES public.supplier_quotes(id);


--
-- Name: push_subscriptions push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: qr_code_downloads qr_code_downloads_qr_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_code_downloads
    ADD CONSTRAINT qr_code_downloads_qr_code_id_fkey FOREIGN KEY (qr_code_id) REFERENCES public.qr_codes(id) ON DELETE CASCADE;


--
-- Name: qr_code_downloads qr_code_downloads_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_code_downloads
    ADD CONSTRAINT qr_code_downloads_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: qr_codes qr_codes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_codes
    ADD CONSTRAINT qr_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: qr_export_purchases qr_export_purchases_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_export_purchases
    ADD CONSTRAINT qr_export_purchases_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: qr_payment_codes qr_payment_codes_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_payment_codes
    ADD CONSTRAINT qr_payment_codes_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: qr_payments qr_payments_qr_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_payments
    ADD CONSTRAINT qr_payments_qr_code_id_fkey FOREIGN KEY (qr_code_id) REFERENCES public.qr_payment_codes(id) ON DELETE CASCADE;


--
-- Name: queue_analytics_snapshots queue_analytics_snapshots_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_analytics_snapshots
    ADD CONSTRAINT queue_analytics_snapshots_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: queue_closure_events queue_closure_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_closure_events
    ADD CONSTRAINT queue_closure_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: queue_closure_events queue_closure_events_from_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_closure_events
    ADD CONSTRAINT queue_closure_events_from_owner_id_fkey FOREIGN KEY (from_owner_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: queue_closure_events queue_closure_events_to_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_closure_events
    ADD CONSTRAINT queue_closure_events_to_owner_id_fkey FOREIGN KEY (to_owner_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: queue_events queue_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_events
    ADD CONSTRAINT queue_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: queue_events queue_events_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_events
    ADD CONSTRAINT queue_events_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: queue_events queue_events_from_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_events
    ADD CONSTRAINT queue_events_from_agent_id_fkey FOREIGN KEY (from_agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: queue_events queue_events_queue_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_events
    ADD CONSTRAINT queue_events_queue_id_fkey FOREIGN KEY (queue_id) REFERENCES public.support_queue(id) ON DELETE CASCADE;


--
-- Name: queue_events queue_events_to_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_events
    ADD CONSTRAINT queue_events_to_agent_id_fkey FOREIGN KEY (to_agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: quote_request_crew quote_request_crew_quote_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_request_crew
    ADD CONSTRAINT quote_request_crew_quote_request_id_fkey FOREIGN KEY (quote_request_id) REFERENCES public.quote_requests(id) ON DELETE CASCADE;


--
-- Name: quote_request_crew quote_request_crew_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_request_crew
    ADD CONSTRAINT quote_request_crew_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: quote_request_services quote_request_services_quote_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_request_services
    ADD CONSTRAINT quote_request_services_quote_request_id_fkey FOREIGN KEY (quote_request_id) REFERENCES public.quote_requests(id) ON DELETE CASCADE;


--
-- Name: quote_request_services quote_request_services_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_request_services
    ADD CONSTRAINT quote_request_services_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.direct_catalog_services(id) ON DELETE RESTRICT;


--
-- Name: quote_requests quote_requests_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_requests
    ADD CONSTRAINT quote_requests_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: quote_requests quote_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_requests
    ADD CONSTRAINT quote_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: recommendation_dismissals recommendation_dismissals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recommendation_dismissals
    ADD CONSTRAINT recommendation_dismissals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: recurring_booking_subscriptions recurring_booking_subscriptions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recurring_booking_subscriptions
    ADD CONSTRAINT recurring_booking_subscriptions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: recurring_booking_subscriptions recurring_booking_subscriptions_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recurring_booking_subscriptions
    ADD CONSTRAINT recurring_booking_subscriptions_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: recurring_service_schedules recurring_service_schedules_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recurring_service_schedules
    ADD CONSTRAINT recurring_service_schedules_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: recurring_service_schedules recurring_service_schedules_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recurring_service_schedules
    ADD CONSTRAINT recurring_service_schedules_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: reengagement_log reengagement_log_trigger_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reengagement_log
    ADD CONSTRAINT reengagement_log_trigger_job_id_fkey FOREIGN KEY (trigger_job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: reengagement_log reengagement_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reengagement_log
    ADD CONSTRAINT reengagement_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: region_geo_source_switches region_geo_source_switches_notice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.region_geo_source_switches
    ADD CONSTRAINT region_geo_source_switches_notice_id_fkey FOREIGN KEY (notice_id) REFERENCES public.admin_operational_notices(id) ON DELETE SET NULL;


--
-- Name: region_geo_source_switches region_geo_source_switches_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.region_geo_source_switches
    ADD CONSTRAINT region_geo_source_switches_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: release_history release_history_deployed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.release_history
    ADD CONSTRAINT release_history_deployed_by_fkey FOREIGN KEY (deployed_by) REFERENCES public.users(id);


--
-- Name: restaurant_accounting_documents restaurant_accounting_documents_export_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_documents
    ADD CONSTRAINT restaurant_accounting_documents_export_id_fkey FOREIGN KEY (export_id) REFERENCES public.restaurant_accounting_exports(id) ON DELETE CASCADE;


--
-- Name: restaurant_accounting_exports restaurant_accounting_exports_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_exports
    ADD CONSTRAINT restaurant_accounting_exports_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_accounting_exports restaurant_accounting_exports_restaurant_id_integration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_exports
    ADD CONSTRAINT restaurant_accounting_exports_restaurant_id_integration_id_fkey FOREIGN KEY (restaurant_id, integration_id) REFERENCES public.restaurant_accounting_integrations(restaurant_id, id) ON DELETE CASCADE;


--
-- Name: restaurant_accounting_integrations restaurant_accounting_integrations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_integrations
    ADD CONSTRAINT restaurant_accounting_integrations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_accounting_integrations restaurant_accounting_integrations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_integrations
    ADD CONSTRAINT restaurant_accounting_integrations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_accounting_integrations restaurant_accounting_integrations_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_integrations
    ADD CONSTRAINT restaurant_accounting_integrations_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_accounting_oauth_states restaurant_accounting_oauth_states_integration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_oauth_states
    ADD CONSTRAINT restaurant_accounting_oauth_states_integration_id_fkey FOREIGN KEY (integration_id) REFERENCES public.restaurant_accounting_integrations(id) ON DELETE CASCADE;


--
-- Name: restaurant_accounting_oauth_states restaurant_accounting_oauth_states_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_oauth_states
    ADD CONSTRAINT restaurant_accounting_oauth_states_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_announcement_acks restaurant_announcement_acks_announcement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_announcement_acks
    ADD CONSTRAINT restaurant_announcement_acks_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES public.restaurant_announcements(id) ON DELETE CASCADE;


--
-- Name: restaurant_announcement_acks restaurant_announcement_acks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_announcement_acks
    ADD CONSTRAINT restaurant_announcement_acks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_announcements restaurant_announcements_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_announcements
    ADD CONSTRAINT restaurant_announcements_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_announcements restaurant_announcements_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_announcements
    ADD CONSTRAINT restaurant_announcements_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_app_devices restaurant_app_devices_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_app_devices
    ADD CONSTRAINT restaurant_app_devices_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_app_devices restaurant_app_devices_paired_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_app_devices
    ADD CONSTRAINT restaurant_app_devices_paired_by_fkey FOREIGN KEY (paired_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_app_devices restaurant_app_devices_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_app_devices
    ADD CONSTRAINT restaurant_app_devices_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_app_devices restaurant_app_devices_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_app_devices
    ADD CONSTRAINT restaurant_app_devices_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_audit_findings restaurant_audit_findings_audit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_findings
    ADD CONSTRAINT restaurant_audit_findings_audit_id_fkey FOREIGN KEY (audit_id) REFERENCES public.restaurant_audits(id) ON DELETE CASCADE;


--
-- Name: restaurant_audit_findings restaurant_audit_findings_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_findings
    ADD CONSTRAINT restaurant_audit_findings_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_audit_findings restaurant_audit_findings_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_findings
    ADD CONSTRAINT restaurant_audit_findings_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.restaurant_audit_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_audit_items restaurant_audit_items_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_items
    ADD CONSTRAINT restaurant_audit_items_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.restaurant_audit_templates(id) ON DELETE CASCADE;


--
-- Name: restaurant_audit_scores restaurant_audit_scores_audit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_scores
    ADD CONSTRAINT restaurant_audit_scores_audit_id_fkey FOREIGN KEY (audit_id) REFERENCES public.restaurant_audits(id) ON DELETE CASCADE;


--
-- Name: restaurant_audit_scores restaurant_audit_scores_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_scores
    ADD CONSTRAINT restaurant_audit_scores_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.restaurant_audit_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_audit_templates restaurant_audit_templates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_templates
    ADD CONSTRAINT restaurant_audit_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_audit_templates restaurant_audit_templates_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_templates
    ADD CONSTRAINT restaurant_audit_templates_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_audits restaurant_audits_auditor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audits
    ADD CONSTRAINT restaurant_audits_auditor_id_fkey FOREIGN KEY (auditor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_audits restaurant_audits_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audits
    ADD CONSTRAINT restaurant_audits_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_audits restaurant_audits_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audits
    ADD CONSTRAINT restaurant_audits_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.restaurant_audit_templates(id) ON DELETE CASCADE;


--
-- Name: restaurant_brand_menu_rollouts restaurant_brand_menu_rollouts_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brand_menu_rollouts
    ADD CONSTRAINT restaurant_brand_menu_rollouts_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.restaurant_brands(id) ON DELETE CASCADE;


--
-- Name: restaurant_brand_menu_rollouts restaurant_brand_menu_rollouts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brand_menu_rollouts
    ADD CONSTRAINT restaurant_brand_menu_rollouts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_brand_menu_rollouts restaurant_brand_menu_rollouts_source_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brand_menu_rollouts
    ADD CONSTRAINT restaurant_brand_menu_rollouts_source_restaurant_id_fkey FOREIGN KEY (source_restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_brand_menu_rollouts restaurant_brand_menu_rollouts_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brand_menu_rollouts
    ADD CONSTRAINT restaurant_brand_menu_rollouts_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_brands restaurant_brands_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brands
    ADD CONSTRAINT restaurant_brands_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_brands restaurant_brands_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brands
    ADD CONSTRAINT restaurant_brands_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_brands restaurant_brands_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brands
    ADD CONSTRAINT restaurant_brands_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_break_attestations restaurant_break_attestations_attested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_break_attestations
    ADD CONSTRAINT restaurant_break_attestations_attested_by_fkey FOREIGN KEY (attested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_break_attestations restaurant_break_attestations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_break_attestations
    ADD CONSTRAINT restaurant_break_attestations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: restaurant_break_attestations restaurant_break_attestations_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_break_attestations
    ADD CONSTRAINT restaurant_break_attestations_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_break_attestations restaurant_break_attestations_time_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_break_attestations
    ADD CONSTRAINT restaurant_break_attestations_time_entry_id_fkey FOREIGN KEY (time_entry_id) REFERENCES public.business_time_entries(id) ON DELETE CASCADE;


--
-- Name: restaurant_break_attestations restaurant_break_attestations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_break_attestations
    ADD CONSTRAINT restaurant_break_attestations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_channel_pauses restaurant_channel_pauses_cleared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_channel_pauses
    ADD CONSTRAINT restaurant_channel_pauses_cleared_by_fkey FOREIGN KEY (cleared_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_channel_pauses restaurant_channel_pauses_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_channel_pauses
    ADD CONSTRAINT restaurant_channel_pauses_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_channel_pauses restaurant_channel_pauses_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_channel_pauses
    ADD CONSTRAINT restaurant_channel_pauses_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: restaurant_channel_pauses restaurant_channel_pauses_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_channel_pauses
    ADD CONSTRAINT restaurant_channel_pauses_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_checklist_run_items restaurant_checklist_run_items_done_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_run_items
    ADD CONSTRAINT restaurant_checklist_run_items_done_by_fkey FOREIGN KEY (done_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_checklist_run_items restaurant_checklist_run_items_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_run_items
    ADD CONSTRAINT restaurant_checklist_run_items_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.restaurant_checklist_runs(id) ON DELETE CASCADE;


--
-- Name: restaurant_checklist_run_items restaurant_checklist_run_items_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_run_items
    ADD CONSTRAINT restaurant_checklist_run_items_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_checklist_tasks(id) ON DELETE SET NULL;


--
-- Name: restaurant_checklist_runs restaurant_checklist_runs_checklist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_runs
    ADD CONSTRAINT restaurant_checklist_runs_checklist_id_fkey FOREIGN KEY (checklist_id) REFERENCES public.restaurant_checklists(id) ON DELETE CASCADE;


--
-- Name: restaurant_checklist_runs restaurant_checklist_runs_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_runs
    ADD CONSTRAINT restaurant_checklist_runs_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_checklist_runs restaurant_checklist_runs_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_runs
    ADD CONSTRAINT restaurant_checklist_runs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_checklist_runs restaurant_checklist_runs_started_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_runs
    ADD CONSTRAINT restaurant_checklist_runs_started_by_fkey FOREIGN KEY (started_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_checklist_tasks restaurant_checklist_tasks_checklist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_tasks
    ADD CONSTRAINT restaurant_checklist_tasks_checklist_id_fkey FOREIGN KEY (checklist_id) REFERENCES public.restaurant_checklists(id) ON DELETE CASCADE;


--
-- Name: restaurant_checklists restaurant_checklists_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklists
    ADD CONSTRAINT restaurant_checklists_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_checklists restaurant_checklists_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklists
    ADD CONSTRAINT restaurant_checklists_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_closure_order_dispositions restaurant_closure_order_dispositions_closure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_closure_order_dispositions
    ADD CONSTRAINT restaurant_closure_order_dispositions_closure_id_fkey FOREIGN KEY (closure_id) REFERENCES public.restaurant_location_closures(id) ON DELETE CASCADE;


--
-- Name: restaurant_closure_order_dispositions restaurant_closure_order_dispositions_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_closure_order_dispositions
    ADD CONSTRAINT restaurant_closure_order_dispositions_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_closure_order_dispositions restaurant_closure_order_dispositions_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_closure_order_dispositions
    ADD CONSTRAINT restaurant_closure_order_dispositions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: restaurant_connect_accounts restaurant_connect_accounts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_connect_accounts
    ADD CONSTRAINT restaurant_connect_accounts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_corrective_actions restaurant_corrective_actions_assignee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_corrective_actions
    ADD CONSTRAINT restaurant_corrective_actions_assignee_id_fkey FOREIGN KEY (assignee_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_corrective_actions restaurant_corrective_actions_audit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_corrective_actions
    ADD CONSTRAINT restaurant_corrective_actions_audit_id_fkey FOREIGN KEY (audit_id) REFERENCES public.restaurant_audits(id) ON DELETE CASCADE;


--
-- Name: restaurant_corrective_actions restaurant_corrective_actions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_corrective_actions
    ADD CONSTRAINT restaurant_corrective_actions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_corrective_actions restaurant_corrective_actions_finding_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_corrective_actions
    ADD CONSTRAINT restaurant_corrective_actions_finding_id_fkey FOREIGN KEY (finding_id) REFERENCES public.restaurant_audit_findings(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_approvals restaurant_credit_approvals_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_approvals
    ADD CONSTRAINT restaurant_credit_approvals_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_approvals restaurant_credit_approvals_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_approvals
    ADD CONSTRAINT restaurant_credit_approvals_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_credit_conversion_policy restaurant_credit_conversion_policy_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_conversion_policy
    ADD CONSTRAINT restaurant_credit_conversion_policy_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_derisks restaurant_credit_derisks_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_derisks
    ADD CONSTRAINT restaurant_credit_derisks_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_derisks restaurant_credit_derisks_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_derisks
    ADD CONSTRAINT restaurant_credit_derisks_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_credit_derisks restaurant_credit_derisks_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_derisks
    ADD CONSTRAINT restaurant_credit_derisks_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_exposure restaurant_credit_exposure_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_exposure
    ADD CONSTRAINT restaurant_credit_exposure_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_funding_submissions restaurant_credit_funding_submissions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_funding_submissions
    ADD CONSTRAINT restaurant_credit_funding_submissions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_funding_submissions restaurant_credit_funding_submissions_verified_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_funding_submissions
    ADD CONSTRAINT restaurant_credit_funding_submissions_verified_by_user_id_fkey FOREIGN KEY (verified_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_credit_migrations restaurant_credit_migrations_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_migrations
    ADD CONSTRAINT restaurant_credit_migrations_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_migrations restaurant_credit_migrations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_migrations
    ADD CONSTRAINT restaurant_credit_migrations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_migrations restaurant_credit_migrations_wallet_ledger_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_migrations
    ADD CONSTRAINT restaurant_credit_migrations_wallet_ledger_entry_id_fkey FOREIGN KEY (wallet_ledger_entry_id) REFERENCES public.food_customer_wallet_ledger(id) ON DELETE SET NULL;


--
-- Name: restaurant_credit_reserve_ledger restaurant_credit_reserve_ledger_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserve_ledger
    ADD CONSTRAINT restaurant_credit_reserve_ledger_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_reserve_purchases restaurant_credit_reserve_purchases_initiated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserve_purchases
    ADD CONSTRAINT restaurant_credit_reserve_purchases_initiated_by_fkey FOREIGN KEY (initiated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_credit_reserve_purchases restaurant_credit_reserve_purchases_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserve_purchases
    ADD CONSTRAINT restaurant_credit_reserve_purchases_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_credit_reserves restaurant_credit_reserves_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserves
    ADD CONSTRAINT restaurant_credit_reserves_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_badges restaurant_crew_badges_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_badges
    ADD CONSTRAINT restaurant_crew_badges_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_badges restaurant_crew_badges_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_badges
    ADD CONSTRAINT restaurant_crew_badges_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_quiz_results restaurant_crew_quiz_results_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_quiz_results
    ADD CONSTRAINT restaurant_crew_quiz_results_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_quiz_results restaurant_crew_quiz_results_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_quiz_results
    ADD CONSTRAINT restaurant_crew_quiz_results_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_shifts restaurant_crew_shifts_closed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_shifts
    ADD CONSTRAINT restaurant_crew_shifts_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_shifts restaurant_crew_shifts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_shifts
    ADD CONSTRAINT restaurant_crew_shifts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_shifts restaurant_crew_shifts_opened_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_shifts
    ADD CONSTRAINT restaurant_crew_shifts_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_shifts restaurant_crew_shifts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_shifts
    ADD CONSTRAINT restaurant_crew_shifts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_shifts restaurant_crew_shifts_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_shifts
    ADD CONSTRAINT restaurant_crew_shifts_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_crew_task_comments restaurant_crew_task_comments_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_comments
    ADD CONSTRAINT restaurant_crew_task_comments_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_task_comments restaurant_crew_task_comments_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_comments
    ADD CONSTRAINT restaurant_crew_task_comments_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_task_comments restaurant_crew_task_comments_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_comments
    ADD CONSTRAINT restaurant_crew_task_comments_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_crew_tasks(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_task_events restaurant_crew_task_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_events
    ADD CONSTRAINT restaurant_crew_task_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_task_events restaurant_crew_task_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_events
    ADD CONSTRAINT restaurant_crew_task_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_task_events restaurant_crew_task_events_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_events
    ADD CONSTRAINT restaurant_crew_task_events_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_crew_task_events restaurant_crew_task_events_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_events
    ADD CONSTRAINT restaurant_crew_task_events_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_crew_tasks(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_task_proofs restaurant_crew_task_proofs_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_proofs
    ADD CONSTRAINT restaurant_crew_task_proofs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_task_proofs restaurant_crew_task_proofs_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_proofs
    ADD CONSTRAINT restaurant_crew_task_proofs_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_task_proofs restaurant_crew_task_proofs_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_proofs
    ADD CONSTRAINT restaurant_crew_task_proofs_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.restaurant_crew_tasks(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_tasks restaurant_crew_tasks_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_tasks
    ADD CONSTRAINT restaurant_crew_tasks_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_tasks restaurant_crew_tasks_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_tasks
    ADD CONSTRAINT restaurant_crew_tasks_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_tasks restaurant_crew_tasks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_tasks
    ADD CONSTRAINT restaurant_crew_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_tasks restaurant_crew_tasks_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_tasks
    ADD CONSTRAINT restaurant_crew_tasks_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_crew_tasks restaurant_crew_tasks_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_tasks
    ADD CONSTRAINT restaurant_crew_tasks_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_crew_tasks restaurant_crew_tasks_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_tasks
    ADD CONSTRAINT restaurant_crew_tasks_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.restaurant_crew_shifts(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_training_modules restaurant_crew_training_modules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_training_modules
    ADD CONSTRAINT restaurant_crew_training_modules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_crew_training_modules restaurant_crew_training_modules_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_training_modules
    ADD CONSTRAINT restaurant_crew_training_modules_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_daily_counters restaurant_daily_counters_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_daily_counters
    ADD CONSTRAINT restaurant_daily_counters_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_daily_counters restaurant_daily_counters_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_daily_counters
    ADD CONSTRAINT restaurant_daily_counters_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_daily_rollups restaurant_daily_rollups_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_daily_rollups
    ADD CONSTRAINT restaurant_daily_rollups_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_daily_rollups restaurant_daily_rollups_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_daily_rollups
    ADD CONSTRAINT restaurant_daily_rollups_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_declared_cash_tips restaurant_declared_cash_tips_declared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_declared_cash_tips
    ADD CONSTRAINT restaurant_declared_cash_tips_declared_by_fkey FOREIGN KEY (declared_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_declared_cash_tips restaurant_declared_cash_tips_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_declared_cash_tips
    ADD CONSTRAINT restaurant_declared_cash_tips_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_declared_cash_tips restaurant_declared_cash_tips_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_declared_cash_tips
    ADD CONSTRAINT restaurant_declared_cash_tips_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_declared_cash_tips restaurant_declared_cash_tips_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_declared_cash_tips
    ADD CONSTRAINT restaurant_declared_cash_tips_staff_user_id_fkey FOREIGN KEY (staff_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_delivery_marketplace_integrations restaurant_delivery_marketplace_integrations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_integrations
    ADD CONSTRAINT restaurant_delivery_marketplace_integrations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_delivery_marketplace_integrations restaurant_delivery_marketplace_integrations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_integrations
    ADD CONSTRAINT restaurant_delivery_marketplace_integrations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_delivery_marketplace_integrations restaurant_delivery_marketplace_integrations_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_integrations
    ADD CONSTRAINT restaurant_delivery_marketplace_integrations_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_delivery_marketplace_orders restaurant_delivery_marketplace_orders_integration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_orders
    ADD CONSTRAINT restaurant_delivery_marketplace_orders_integration_id_fkey FOREIGN KEY (integration_id) REFERENCES public.restaurant_delivery_marketplace_integrations(id) ON DELETE CASCADE;


--
-- Name: restaurant_delivery_marketplace_orders restaurant_delivery_marketplace_orders_local_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_orders
    ADD CONSTRAINT restaurant_delivery_marketplace_orders_local_food_order_id_fkey FOREIGN KEY (local_food_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: restaurant_delivery_marketplace_orders restaurant_delivery_marketplace_orders_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_orders
    ADD CONSTRAINT restaurant_delivery_marketplace_orders_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id);


--
-- Name: restaurant_delivery_marketplace_orders restaurant_delivery_marketplace_orders_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_orders
    ADD CONSTRAINT restaurant_delivery_marketplace_orders_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_devices restaurant_devices_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_devices
    ADD CONSTRAINT restaurant_devices_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_devices restaurant_devices_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_devices
    ADD CONSTRAINT restaurant_devices_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_devices restaurant_devices_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_devices
    ADD CONSTRAINT restaurant_devices_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_devices restaurant_devices_source_app_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_devices
    ADD CONSTRAINT restaurant_devices_source_app_device_id_fkey FOREIGN KEY (source_app_device_id) REFERENCES public.restaurant_app_devices(id) ON DELETE SET NULL;


--
-- Name: restaurant_devices restaurant_devices_source_display_pairing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_devices
    ADD CONSTRAINT restaurant_devices_source_display_pairing_id_fkey FOREIGN KEY (source_display_pairing_id) REFERENCES public.display_pairings(id) ON DELETE SET NULL;


--
-- Name: restaurant_discount_definitions restaurant_discount_definitions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_discount_definitions
    ADD CONSTRAINT restaurant_discount_definitions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_discount_definitions restaurant_discount_definitions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_discount_definitions
    ADD CONSTRAINT restaurant_discount_definitions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_equipment_downtime restaurant_equipment_downtime_reported_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_equipment_downtime
    ADD CONSTRAINT restaurant_equipment_downtime_reported_by_fkey FOREIGN KEY (reported_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_equipment_downtime restaurant_equipment_downtime_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_equipment_downtime
    ADD CONSTRAINT restaurant_equipment_downtime_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_equipment_downtime restaurant_equipment_downtime_restored_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_equipment_downtime
    ADD CONSTRAINT restaurant_equipment_downtime_restored_by_fkey FOREIGN KEY (restored_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_erasure_requests restaurant_erasure_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_erasure_requests
    ADD CONSTRAINT restaurant_erasure_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: restaurant_erasure_requests restaurant_erasure_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_erasure_requests
    ADD CONSTRAINT restaurant_erasure_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_erasure_requests restaurant_erasure_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_erasure_requests
    ADD CONSTRAINT restaurant_erasure_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_erasure_requests restaurant_erasure_requests_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_erasure_requests
    ADD CONSTRAINT restaurant_erasure_requests_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE SET NULL;


--
-- Name: restaurant_erasure_requests restaurant_erasure_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_erasure_requests
    ADD CONSTRAINT restaurant_erasure_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_exception_snoozes restaurant_exception_snoozes_cleared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_exception_snoozes
    ADD CONSTRAINT restaurant_exception_snoozes_cleared_by_fkey FOREIGN KEY (cleared_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_exception_snoozes restaurant_exception_snoozes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_exception_snoozes
    ADD CONSTRAINT restaurant_exception_snoozes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_exception_snoozes restaurant_exception_snoozes_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_exception_snoozes
    ADD CONSTRAINT restaurant_exception_snoozes_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: restaurant_exception_snoozes restaurant_exception_snoozes_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_exception_snoozes
    ADD CONSTRAINT restaurant_exception_snoozes_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_fx_policies restaurant_fx_policies_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_policies
    ADD CONSTRAINT restaurant_fx_policies_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.restaurant_brands(id) ON DELETE CASCADE;


--
-- Name: restaurant_fx_policies restaurant_fx_policies_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_policies
    ADD CONSTRAINT restaurant_fx_policies_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_fx_policies restaurant_fx_policies_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_policies
    ADD CONSTRAINT restaurant_fx_policies_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_fx_policies restaurant_fx_policies_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_policies
    ADD CONSTRAINT restaurant_fx_policies_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_fx_rates restaurant_fx_rates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_rates
    ADD CONSTRAINT restaurant_fx_rates_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_gift_card_fulfillments restaurant_gift_card_fulfillmen_gift_card_id_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_fulfillments
    ADD CONSTRAINT restaurant_gift_card_fulfillmen_gift_card_id_restaurant_id_fkey FOREIGN KEY (gift_card_id, restaurant_id) REFERENCES public.restaurant_gift_cards(id, restaurant_id);


--
-- Name: restaurant_gift_card_fulfillments restaurant_gift_card_fulfillments_handed_out_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_fulfillments
    ADD CONSTRAINT restaurant_gift_card_fulfillments_handed_out_by_fkey FOREIGN KEY (handed_out_by) REFERENCES public.users(id);


--
-- Name: restaurant_gift_card_fulfillments restaurant_gift_card_fulfillments_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_fulfillments
    ADD CONSTRAINT restaurant_gift_card_fulfillments_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id);


--
-- Name: restaurant_gift_card_ledger restaurant_gift_card_ledger_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_ledger
    ADD CONSTRAINT restaurant_gift_card_ledger_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_gift_card_ledger restaurant_gift_card_ledger_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_ledger
    ADD CONSTRAINT restaurant_gift_card_ledger_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: restaurant_gift_card_ledger restaurant_gift_card_ledger_gift_card_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_ledger
    ADD CONSTRAINT restaurant_gift_card_ledger_gift_card_id_fkey FOREIGN KEY (gift_card_id) REFERENCES public.restaurant_gift_cards(id) ON DELETE RESTRICT;


--
-- Name: restaurant_gift_card_ledger restaurant_gift_card_ledger_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_ledger
    ADD CONSTRAINT restaurant_gift_card_ledger_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: restaurant_gift_card_products restaurant_gift_card_products_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_products
    ADD CONSTRAINT restaurant_gift_card_products_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_gift_card_products restaurant_gift_card_products_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_products
    ADD CONSTRAINT restaurant_gift_card_products_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_gift_card_products restaurant_gift_card_products_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_products
    ADD CONSTRAINT restaurant_gift_card_products_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_gift_card_reconciliations restaurant_gift_card_reconcilia_gift_card_id_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_reconciliations
    ADD CONSTRAINT restaurant_gift_card_reconcilia_gift_card_id_restaurant_id_fkey FOREIGN KEY (gift_card_id, restaurant_id) REFERENCES public.restaurant_gift_cards(id, restaurant_id);


--
-- Name: restaurant_gift_card_reconciliations restaurant_gift_card_reconciliations_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_reconciliations
    ADD CONSTRAINT restaurant_gift_card_reconciliations_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: restaurant_gift_card_reconciliations restaurant_gift_card_reconciliations_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_reconciliations
    ADD CONSTRAINT restaurant_gift_card_reconciliations_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id);


--
-- Name: restaurant_gift_cards restaurant_gift_cards_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_cards
    ADD CONSTRAINT restaurant_gift_cards_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_gift_cards restaurant_gift_cards_issued_to_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_cards
    ADD CONSTRAINT restaurant_gift_cards_issued_to_customer_id_fkey FOREIGN KEY (issued_to_customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_gift_cards restaurant_gift_cards_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_cards
    ADD CONSTRAINT restaurant_gift_cards_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.restaurant_gift_card_products(id) ON DELETE RESTRICT;


--
-- Name: restaurant_gift_cards restaurant_gift_cards_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_cards
    ADD CONSTRAINT restaurant_gift_cards_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_gift_cards restaurant_gift_cards_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_cards
    ADD CONSTRAINT restaurant_gift_cards_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_help_requests restaurant_help_requests_assigned_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_help_requests
    ADD CONSTRAINT restaurant_help_requests_assigned_to_user_id_fkey FOREIGN KEY (assigned_to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_help_requests restaurant_help_requests_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_help_requests
    ADD CONSTRAINT restaurant_help_requests_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_help_requests restaurant_help_requests_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_help_requests
    ADD CONSTRAINT restaurant_help_requests_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_help_requests restaurant_help_requests_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_help_requests
    ADD CONSTRAINT restaurant_help_requests_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_adjustments restaurant_inventory_adjustments_adjusted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_adjustments
    ADD CONSTRAINT restaurant_inventory_adjustments_adjusted_by_fkey FOREIGN KEY (adjusted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_adjustments restaurant_inventory_adjustments_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_adjustments
    ADD CONSTRAINT restaurant_inventory_adjustments_item_id_fkey FOREIGN KEY (item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_adjustments restaurant_inventory_adjustments_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_adjustments
    ADD CONSTRAINT restaurant_inventory_adjustments_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_adjustments restaurant_inventory_adjustments_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_adjustments
    ADD CONSTRAINT restaurant_inventory_adjustments_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_audit_events restaurant_inventory_audit_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_audit_events
    ADD CONSTRAINT restaurant_inventory_audit_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_audit_events restaurant_inventory_audit_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_audit_events
    ADD CONSTRAINT restaurant_inventory_audit_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_audit_events restaurant_inventory_audit_events_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_audit_events
    ADD CONSTRAINT restaurant_inventory_audit_events_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_audit_events restaurant_inventory_audit_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_audit_events
    ADD CONSTRAINT restaurant_inventory_audit_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_availability_events restaurant_inventory_availability_events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_availability_events
    ADD CONSTRAINT restaurant_inventory_availability_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_availability_events restaurant_inventory_availability_events_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_availability_events
    ADD CONSTRAINT restaurant_inventory_availability_events_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_availability_events restaurant_inventory_availability_events_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_availability_events
    ADD CONSTRAINT restaurant_inventory_availability_events_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_availability_events restaurant_inventory_availability_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_availability_events
    ADD CONSTRAINT restaurant_inventory_availability_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_availability_events restaurant_inventory_availability_events_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_availability_events
    ADD CONSTRAINT restaurant_inventory_availability_events_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_count_lines restaurant_inventory_count_lines_adjustment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_lines
    ADD CONSTRAINT restaurant_inventory_count_lines_adjustment_id_fkey FOREIGN KEY (adjustment_id) REFERENCES public.restaurant_inventory_adjustments(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_count_lines restaurant_inventory_count_lines_counted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_lines
    ADD CONSTRAINT restaurant_inventory_count_lines_counted_by_fkey FOREIGN KEY (counted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_count_lines restaurant_inventory_count_lines_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_lines
    ADD CONSTRAINT restaurant_inventory_count_lines_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_count_lines restaurant_inventory_count_lines_recount_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_lines
    ADD CONSTRAINT restaurant_inventory_count_lines_recount_requested_by_fkey FOREIGN KEY (recount_requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_count_lines restaurant_inventory_count_lines_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_lines
    ADD CONSTRAINT restaurant_inventory_count_lines_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_count_lines restaurant_inventory_count_lines_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_lines
    ADD CONSTRAINT restaurant_inventory_count_lines_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.restaurant_inventory_count_sessions(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_count_sessions restaurant_inventory_count_sessions_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_sessions
    ADD CONSTRAINT restaurant_inventory_count_sessions_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_count_sessions restaurant_inventory_count_sessions_cancelled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_sessions
    ADD CONSTRAINT restaurant_inventory_count_sessions_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_count_sessions restaurant_inventory_count_sessions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_sessions
    ADD CONSTRAINT restaurant_inventory_count_sessions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_count_sessions restaurant_inventory_count_sessions_posted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_sessions
    ADD CONSTRAINT restaurant_inventory_count_sessions_posted_by_fkey FOREIGN KEY (posted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_count_sessions restaurant_inventory_count_sessions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_sessions
    ADD CONSTRAINT restaurant_inventory_count_sessions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_count_sessions restaurant_inventory_count_sessions_storage_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_sessions
    ADD CONSTRAINT restaurant_inventory_count_sessions_storage_area_id_fkey FOREIGN KEY (storage_area_id) REFERENCES public.restaurant_inventory_storage_areas(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_count_sessions restaurant_inventory_count_sessions_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_sessions
    ADD CONSTRAINT restaurant_inventory_count_sessions_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_item_mappings restaurant_inventory_item_mappings_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_item_mappings
    ADD CONSTRAINT restaurant_inventory_item_mappings_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_item_mappings restaurant_inventory_item_mappings_inventory_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_item_mappings
    ADD CONSTRAINT restaurant_inventory_item_mappings_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES public.restaurant_inventory_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_item_mappings restaurant_inventory_item_mappings_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_item_mappings
    ADD CONSTRAINT restaurant_inventory_item_mappings_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_item_mappings restaurant_inventory_item_mappings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_item_mappings
    ADD CONSTRAINT restaurant_inventory_item_mappings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_items restaurant_inventory_items_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_items
    ADD CONSTRAINT restaurant_inventory_items_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_items restaurant_inventory_items_deleted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_items
    ADD CONSTRAINT restaurant_inventory_items_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_items restaurant_inventory_items_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_items
    ADD CONSTRAINT restaurant_inventory_items_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_items restaurant_inventory_items_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_items
    ADD CONSTRAINT restaurant_inventory_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: restaurant_inventory_items restaurant_inventory_items_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_items
    ADD CONSTRAINT restaurant_inventory_items_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: restaurant_inventory_items restaurant_inventory_items_storage_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_items
    ADD CONSTRAINT restaurant_inventory_items_storage_area_id_fkey FOREIGN KEY (storage_area_id) REFERENCES public.restaurant_inventory_storage_areas(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_items restaurant_inventory_items_supplier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_items
    ADD CONSTRAINT restaurant_inventory_items_supplier_id_fkey FOREIGN KEY (supplier_id) REFERENCES public.restaurant_inventory_suppliers(id) ON DELETE SET NULL;


--
-- Name: restaurant_inventory_lot_consumptions restaurant_inventory_lot_consumptions_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lot_consumptions
    ADD CONSTRAINT restaurant_inventory_lot_consumptions_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


