--
-- Name: consulting_session_payouts consulting_session_payouts_voided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payouts
    ADD CONSTRAINT consulting_session_payouts_voided_by_fkey FOREIGN KEY (voided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_session_phases consulting_session_phases_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_phases
    ADD CONSTRAINT consulting_session_phases_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_session_reschedules consulting_session_reschedules_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_reschedules
    ADD CONSTRAINT consulting_session_reschedules_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_session_reschedules consulting_session_reschedules_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_reschedules
    ADD CONSTRAINT consulting_session_reschedules_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_session_reschedules consulting_session_reschedules_scheduled_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_reschedules
    ADD CONSTRAINT consulting_session_reschedules_scheduled_session_id_fkey FOREIGN KEY (scheduled_session_id) REFERENCES public.consulting_sessions_scheduled(id) ON DELETE CASCADE;


--
-- Name: consulting_sessions consulting_sessions_archived_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions
    ADD CONSTRAINT consulting_sessions_archived_by_fkey FOREIGN KEY (archived_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_sessions consulting_sessions_consultant_assigned_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions
    ADD CONSTRAINT consulting_sessions_consultant_assigned_id_fkey FOREIGN KEY (consultant_assigned_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_sessions consulting_sessions_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions
    ADD CONSTRAINT consulting_sessions_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.consultants(id) ON DELETE SET NULL;


--
-- Name: consulting_sessions consulting_sessions_paused_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions
    ADD CONSTRAINT consulting_sessions_paused_by_fkey FOREIGN KEY (paused_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_sessions consulting_sessions_referral_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions
    ADD CONSTRAINT consulting_sessions_referral_id_fkey FOREIGN KEY (referral_id) REFERENCES public.consulting_requests(id) ON DELETE SET NULL;


--
-- Name: consulting_sessions_scheduled consulting_sessions_scheduled_cancelled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions_scheduled
    ADD CONSTRAINT consulting_sessions_scheduled_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_sessions_scheduled consulting_sessions_scheduled_consultant_assigned_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions_scheduled
    ADD CONSTRAINT consulting_sessions_scheduled_consultant_assigned_id_fkey FOREIGN KEY (consultant_assigned_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_sessions_scheduled consulting_sessions_scheduled_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions_scheduled
    ADD CONSTRAINT consulting_sessions_scheduled_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_sessions consulting_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions
    ADD CONSTRAINT consulting_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: content_reports content_reports_reported_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.content_reports
    ADD CONSTRAINT content_reports_reported_user_id_fkey FOREIGN KEY (reported_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: content_reports content_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.content_reports
    ADD CONSTRAINT content_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: content_reports content_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.content_reports
    ADD CONSTRAINT content_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: continuity_intake_requests continuity_intake_requests_assigned_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_intake_requests
    ADD CONSTRAINT continuity_intake_requests_assigned_staff_id_fkey FOREIGN KEY (assigned_staff_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: continuity_intake_requests continuity_intake_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_intake_requests
    ADD CONSTRAINT continuity_intake_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: continuity_intake_requests continuity_intake_requests_linked_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_intake_requests
    ADD CONSTRAINT continuity_intake_requests_linked_appointment_id_fkey FOREIGN KEY (linked_appointment_id) REFERENCES public.business_appointments(id) ON DELETE SET NULL;


--
-- Name: continuity_intake_requests continuity_intake_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_intake_requests
    ADD CONSTRAINT continuity_intake_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: continuity_operation_settings continuity_operation_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_operation_settings
    ADD CONSTRAINT continuity_operation_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: continuity_service_plans continuity_service_plans_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_service_plans
    ADD CONSTRAINT continuity_service_plans_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: continuity_trust_records continuity_trust_records_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_trust_records
    ADD CONSTRAINT continuity_trust_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: contracts contracts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.contracts
    ADD CONSTRAINT contracts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: conversation_archive_log conversation_archive_log_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_archive_log
    ADD CONSTRAINT conversation_archive_log_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: conversation_archive_log conversation_archive_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_archive_log
    ADD CONSTRAINT conversation_archive_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: conversation_assignments conversation_assignments_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_assignments
    ADD CONSTRAINT conversation_assignments_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE CASCADE;


--
-- Name: conversation_assignments conversation_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_assignments
    ADD CONSTRAINT conversation_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: conversation_assignments conversation_assignments_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_assignments
    ADD CONSTRAINT conversation_assignments_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: conversation_assignments conversation_assignments_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_assignments
    ADD CONSTRAINT conversation_assignments_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: conversation_metrics conversation_metrics_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_metrics
    ADD CONSTRAINT conversation_metrics_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: conversation_metrics conversation_metrics_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_metrics
    ADD CONSTRAINT conversation_metrics_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: conversation_metrics conversation_metrics_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_metrics
    ADD CONSTRAINT conversation_metrics_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: conversation_mutes conversation_mutes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_mutes
    ADD CONSTRAINT conversation_mutes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: conversation_pins conversation_pins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_pins
    ADD CONSTRAINT conversation_pins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: conversation_retention_settings conversation_retention_settings_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_retention_settings
    ADD CONSTRAINT conversation_retention_settings_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: conversation_stars conversation_stars_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_stars
    ADD CONSTRAINT conversation_stars_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: conversation_team_assignments conversation_team_assignments_assigned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_team_assignments
    ADD CONSTRAINT conversation_team_assignments_assigned_by_user_id_fkey FOREIGN KEY (assigned_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: conversation_team_assignments conversation_team_assignments_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_team_assignments
    ADD CONSTRAINT conversation_team_assignments_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: conversation_team_assignments conversation_team_assignments_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_team_assignments
    ADD CONSTRAINT conversation_team_assignments_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: conversation_translate_prefs conversation_translate_prefs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_translate_prefs
    ADD CONSTRAINT conversation_translate_prefs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: conversations conversations_archived_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_archived_by_fkey FOREIGN KEY (archived_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: conversations conversations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: conversations conversations_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: conversations conversations_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: conversations conversations_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: corporate_assignment_audit_log corporate_assignment_audit_log_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_audit_log
    ADD CONSTRAINT corporate_assignment_audit_log_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.corporate_assignments(id) ON DELETE SET NULL;


--
-- Name: corporate_assignment_audit_log corporate_assignment_audit_log_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_audit_log
    ADD CONSTRAINT corporate_assignment_audit_log_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: corporate_assignment_audit_log corporate_assignment_audit_log_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_audit_log
    ADD CONSTRAINT corporate_assignment_audit_log_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: corporate_assignment_permission_overrides corporate_assignment_permission_overrid_granted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_permission_overrides
    ADD CONSTRAINT corporate_assignment_permission_overrid_granted_by_user_id_fkey FOREIGN KEY (granted_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: corporate_assignment_permission_overrides corporate_assignment_permission_overrides_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_permission_overrides
    ADD CONSTRAINT corporate_assignment_permission_overrides_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.corporate_assignments(id) ON DELETE CASCADE;


--
-- Name: corporate_assignment_permission_overrides corporate_assignment_permission_overrides_permission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_permission_overrides
    ADD CONSTRAINT corporate_assignment_permission_overrides_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.corporate_permissions(id) ON DELETE CASCADE;


--
-- Name: corporate_assignments corporate_assignments_assigned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignments
    ADD CONSTRAINT corporate_assignments_assigned_by_user_id_fkey FOREIGN KEY (assigned_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: corporate_assignments corporate_assignments_department_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignments
    ADD CONSTRAINT corporate_assignments_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.corporate_departments(id) ON DELETE RESTRICT;


--
-- Name: corporate_assignments corporate_assignments_region_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignments
    ADD CONSTRAINT corporate_assignments_region_id_fkey FOREIGN KEY (region_id) REFERENCES public.admin_regions(id) ON DELETE SET NULL;


--
-- Name: corporate_assignments corporate_assignments_reports_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignments
    ADD CONSTRAINT corporate_assignments_reports_to_user_id_fkey FOREIGN KEY (reports_to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: corporate_assignments corporate_assignments_title_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignments
    ADD CONSTRAINT corporate_assignments_title_id_fkey FOREIGN KEY (title_id) REFERENCES public.corporate_titles(id) ON DELETE RESTRICT;


--
-- Name: corporate_assignments corporate_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignments
    ADD CONSTRAINT corporate_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: corporate_department_permissions corporate_department_permissions_department_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_department_permissions
    ADD CONSTRAINT corporate_department_permissions_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.corporate_departments(id) ON DELETE CASCADE;


--
-- Name: corporate_department_permissions corporate_department_permissions_permission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_department_permissions
    ADD CONSTRAINT corporate_department_permissions_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.corporate_permissions(id) ON DELETE CASCADE;


--
-- Name: corporate_titles corporate_titles_department_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_titles
    ADD CONSTRAINT corporate_titles_department_id_fkey FOREIGN KEY (department_id) REFERENCES public.corporate_departments(id) ON DELETE CASCADE;


--
-- Name: corporate_titles corporate_titles_reports_to_title_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_titles
    ADD CONSTRAINT corporate_titles_reports_to_title_id_fkey FOREIGN KEY (reports_to_title_id) REFERENCES public.corporate_titles(id) ON DELETE SET NULL;


--
-- Name: country_access_audit country_access_audit_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_access_audit
    ADD CONSTRAINT country_access_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: country_access_rules country_access_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_access_rules
    ADD CONSTRAINT country_access_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: country_access country_access_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_access
    ADD CONSTRAINT country_access_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: creative_approval_records creative_approval_records_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_approval_records
    ADD CONSTRAINT creative_approval_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: creative_approval_records creative_approval_records_intake_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_approval_records
    ADD CONSTRAINT creative_approval_records_intake_request_id_fkey FOREIGN KEY (intake_request_id) REFERENCES public.creative_intake_requests(id) ON DELETE CASCADE;


--
-- Name: creative_intake_requests creative_intake_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_intake_requests
    ADD CONSTRAINT creative_intake_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: creative_intake_requests creative_intake_requests_linked_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_intake_requests
    ADD CONSTRAINT creative_intake_requests_linked_quote_id_fkey FOREIGN KEY (linked_quote_id) REFERENCES public.business_quotes(id) ON DELETE SET NULL;


--
-- Name: creative_intake_requests creative_intake_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_intake_requests
    ADD CONSTRAINT creative_intake_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: creative_operation_settings creative_operation_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_operation_settings
    ADD CONSTRAINT creative_operation_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: creative_project_packages creative_project_packages_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_project_packages
    ADD CONSTRAINT creative_project_packages_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: credit_access_review_items credit_access_review_items_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_review_items
    ADD CONSTRAINT credit_access_review_items_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_access_review_items credit_access_review_items_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_review_items
    ADD CONSTRAINT credit_access_review_items_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.credit_access_reviews(id) ON DELETE CASCADE;


--
-- Name: credit_access_review_items credit_access_review_items_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_review_items
    ADD CONSTRAINT credit_access_review_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: credit_access_reviews credit_access_reviews_completed_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_reviews
    ADD CONSTRAINT credit_access_reviews_completed_approved_by_fkey FOREIGN KEY (completed_approved_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_access_reviews credit_access_reviews_completed_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_reviews
    ADD CONSTRAINT credit_access_reviews_completed_requested_by_fkey FOREIGN KEY (completed_requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_adjustments credit_adjustments_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_adjustments credit_adjustments_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_adjustments credit_adjustments_dispute_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_dispute_fk FOREIGN KEY (dispute_id) REFERENCES public.oxsteed_credit_disputes(id) ON DELETE RESTRICT;


--
-- Name: credit_adjustments credit_adjustments_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_adjustments credit_adjustments_recon_exception_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_recon_exception_fk FOREIGN KEY (reconciliation_exception_id) REFERENCES public.reconciliation_exceptions(id) ON DELETE SET NULL;


--
-- Name: credit_bank_payout_batches credit_bank_payout_batches_exported_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_batches
    ADD CONSTRAINT credit_bank_payout_batches_exported_by_fkey FOREIGN KEY (exported_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_bank_payout_instructions credit_bank_payout_instructions_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_instructions
    ADD CONSTRAINT credit_bank_payout_instructions_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.credit_bank_payout_batches(id) ON DELETE RESTRICT;


--
-- Name: credit_bank_payout_instructions credit_bank_payout_instructions_cashout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_instructions
    ADD CONSTRAINT credit_bank_payout_instructions_cashout_id_fkey FOREIGN KEY (cashout_id) REFERENCES public.credit_cashout_requests(id) ON DELETE RESTRICT;


--
-- Name: credit_bank_payout_instructions credit_bank_payout_instructions_destination_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_instructions
    ADD CONSTRAINT credit_bank_payout_instructions_destination_id_fkey FOREIGN KEY (destination_id) REFERENCES public.credit_payout_destinations(id) ON DELETE RESTRICT;


--
-- Name: credit_bank_payout_instructions credit_bank_payout_instructions_first_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_instructions
    ADD CONSTRAINT credit_bank_payout_instructions_first_confirmed_by_fkey FOREIGN KEY (first_confirmed_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_bank_payout_instructions credit_bank_payout_instructions_second_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_instructions
    ADD CONSTRAINT credit_bank_payout_instructions_second_confirmed_by_fkey FOREIGN KEY (second_confirmed_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_bank_payout_instructions credit_bank_payout_instructions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_instructions
    ADD CONSTRAINT credit_bank_payout_instructions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_bank_reference_private credit_bank_reference_private_instruction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_reference_private
    ADD CONSTRAINT credit_bank_reference_private_instruction_id_fkey FOREIGN KEY (instruction_id) REFERENCES public.credit_bank_payout_instructions(id) ON DELETE CASCADE;


--
-- Name: credit_bonus_accounts credit_bonus_accounts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_accounts
    ADD CONSTRAINT credit_bonus_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_bonus_earn_events credit_bonus_earn_events_merchant_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_earn_events
    ADD CONSTRAINT credit_bonus_earn_events_merchant_business_id_fkey FOREIGN KEY (merchant_business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: credit_bonus_earn_events credit_bonus_earn_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_earn_events
    ADD CONSTRAINT credit_bonus_earn_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_bonus_ledger credit_bonus_ledger_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_ledger
    ADD CONSTRAINT credit_bonus_ledger_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.credit_bonus_lots(id) ON DELETE SET NULL;


--
-- Name: credit_bonus_ledger credit_bonus_ledger_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_ledger
    ADD CONSTRAINT credit_bonus_ledger_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_bonus_lots credit_bonus_lots_merchant_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_lots
    ADD CONSTRAINT credit_bonus_lots_merchant_business_id_fkey FOREIGN KEY (merchant_business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: credit_bonus_lots credit_bonus_lots_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_lots
    ADD CONSTRAINT credit_bonus_lots_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_bonus_restore_events credit_bonus_restore_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_restore_events
    ADD CONSTRAINT credit_bonus_restore_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_bonus_spend_allocations credit_bonus_spend_allocations_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_spend_allocations
    ADD CONSTRAINT credit_bonus_spend_allocations_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.credit_bonus_lots(id) ON DELETE RESTRICT;


--
-- Name: credit_bonus_spend_allocations credit_bonus_spend_allocations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_spend_allocations
    ADD CONSTRAINT credit_bonus_spend_allocations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_business_holidays credit_business_holidays_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_business_holidays
    ADD CONSTRAINT credit_business_holidays_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_card_shipping_address_private credit_card_shipping_address_private_card_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_card_shipping_address_private
    ADD CONSTRAINT credit_card_shipping_address_private_card_id_fkey FOREIGN KEY (card_id) REFERENCES public.oxsteed_credit_cards(id) ON DELETE CASCADE;


--
-- Name: credit_cashback_config credit_cashback_config_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashback_config
    ADD CONSTRAINT credit_cashback_config_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_cashout_requests credit_cashout_destination_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_requests
    ADD CONSTRAINT credit_cashout_destination_fk FOREIGN KEY (destination_id) REFERENCES public.credit_payout_destinations(id) ON DELETE RESTRICT;


--
-- Name: credit_cashout_disputes credit_cashout_disputes_cashout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_disputes
    ADD CONSTRAINT credit_cashout_disputes_cashout_id_fkey FOREIGN KEY (cashout_id) REFERENCES public.credit_cashout_requests(id) ON DELETE RESTRICT;


--
-- Name: credit_cashout_disputes credit_cashout_disputes_reissue_instruction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_disputes
    ADD CONSTRAINT credit_cashout_disputes_reissue_instruction_id_fkey FOREIGN KEY (reissue_instruction_id) REFERENCES public.credit_bank_payout_instructions(id) ON DELETE RESTRICT;


--
-- Name: credit_cashout_disputes credit_cashout_disputes_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_disputes
    ADD CONSTRAINT credit_cashout_disputes_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_cashout_disputes credit_cashout_disputes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_disputes
    ADD CONSTRAINT credit_cashout_disputes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_cashout_requests credit_cashout_requests_journal_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_requests
    ADD CONSTRAINT credit_cashout_requests_journal_fk FOREIGN KEY (journal_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: credit_cashout_requests credit_cashout_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_requests
    ADD CONSTRAINT credit_cashout_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_diaspora_topups credit_diaspora_topups_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_diaspora_topups
    ADD CONSTRAINT credit_diaspora_topups_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_diaspora_topups credit_diaspora_topups_sender_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_diaspora_topups
    ADD CONSTRAINT credit_diaspora_topups_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_disclosure_acceptances credit_disclosure_acceptances_disclosure_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_acceptances
    ADD CONSTRAINT credit_disclosure_acceptances_disclosure_version_id_fkey FOREIGN KEY (disclosure_version_id) REFERENCES public.credit_disclosure_versions(id) ON DELETE RESTRICT;


--
-- Name: credit_disclosure_acceptances credit_disclosure_acceptances_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_acceptances
    ADD CONSTRAINT credit_disclosure_acceptances_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: credit_disclosure_versions credit_disclosure_versions_published_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_versions
    ADD CONSTRAINT credit_disclosure_versions_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_disclosure_versions credit_disclosure_versions_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_versions
    ADD CONSTRAINT credit_disclosure_versions_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_dormancy_cases credit_dormancy_cases_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_cases
    ADD CONSTRAINT credit_dormancy_cases_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: credit_dormancy_cases credit_dormancy_cases_escheat_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_cases
    ADD CONSTRAINT credit_dormancy_cases_escheat_transaction_id_fkey FOREIGN KEY (escheat_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: credit_dormancy_cases credit_dormancy_cases_holder_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_cases
    ADD CONSTRAINT credit_dormancy_cases_holder_user_id_fkey FOREIGN KEY (holder_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_dormancy_cases credit_dormancy_cases_reclaim_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_cases
    ADD CONSTRAINT credit_dormancy_cases_reclaim_transaction_id_fkey FOREIGN KEY (reclaim_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: credit_dormancy_cases credit_dormancy_cases_remittance_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_cases
    ADD CONSTRAINT credit_dormancy_cases_remittance_id_fkey FOREIGN KEY (remittance_id) REFERENCES public.credit_escheat_remittances(id) ON DELETE RESTRICT;


--
-- Name: credit_dormancy_policies credit_dormancy_policies_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_policies
    ADD CONSTRAINT credit_dormancy_policies_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_dormancy_policies credit_dormancy_policies_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_policies
    ADD CONSTRAINT credit_dormancy_policies_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_escheat_remittances credit_escheat_remittances_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_escheat_remittances
    ADD CONSTRAINT credit_escheat_remittances_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_escheat_remittances credit_escheat_remittances_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_escheat_remittances
    ADD CONSTRAINT credit_escheat_remittances_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_escheat_remittances credit_escheat_remittances_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_escheat_remittances
    ADD CONSTRAINT credit_escheat_remittances_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: credit_fx_reference_rates credit_fx_reference_rates_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_fx_reference_rates
    ADD CONSTRAINT credit_fx_reference_rates_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_fx_reference_rates credit_fx_reference_rates_entered_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_fx_reference_rates
    ADD CONSTRAINT credit_fx_reference_rates_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_kyc_requirements credit_kyc_requirements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_kyc_requirements
    ADD CONSTRAINT credit_kyc_requirements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: credit_kyc_requirements credit_kyc_requirements_waive_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_kyc_requirements
    ADD CONSTRAINT credit_kyc_requirements_waive_approved_by_fkey FOREIGN KEY (waive_approved_by) REFERENCES public.users(id);


--
-- Name: credit_kyc_requirements credit_kyc_requirements_waived_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_kyc_requirements
    ADD CONSTRAINT credit_kyc_requirements_waived_by_fkey FOREIGN KEY (waived_by) REFERENCES public.users(id);


--
-- Name: credit_limit_reference_rates credit_limit_reference_rates_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_limit_reference_rates
    ADD CONSTRAINT credit_limit_reference_rates_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_limit_rule_history credit_limit_rule_history_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_limit_rule_history
    ADD CONSTRAINT credit_limit_rule_history_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_limit_rule_history credit_limit_rule_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_limit_rule_history
    ADD CONSTRAINT credit_limit_rule_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_limit_rules credit_limit_rules_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_limit_rules
    ADD CONSTRAINT credit_limit_rules_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_merchant_boosts credit_merchant_boosts_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_merchant_boosts
    ADD CONSTRAINT credit_merchant_boosts_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE RESTRICT;


--
-- Name: credit_merchant_boosts credit_merchant_boosts_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_merchant_boosts
    ADD CONSTRAINT credit_merchant_boosts_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_notice_overrides credit_notice_overrides_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_notice_overrides
    ADD CONSTRAINT credit_notice_overrides_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_participants credit_participants_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_participants
    ADD CONSTRAINT credit_participants_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE RESTRICT;


--
-- Name: credit_participants credit_participants_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_participants
    ADD CONSTRAINT credit_participants_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.oxsteed_credit_partners(id) ON DELETE RESTRICT;


--
-- Name: credit_participants credit_participants_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_participants
    ADD CONSTRAINT credit_participants_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: credit_participants credit_participants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_participants
    ADD CONSTRAINT credit_participants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_payout_bank_code_private credit_payout_bank_code_private_destination_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_payout_bank_code_private
    ADD CONSTRAINT credit_payout_bank_code_private_destination_id_fkey FOREIGN KEY (destination_id) REFERENCES public.credit_payout_destinations(id) ON DELETE CASCADE;


--
-- Name: credit_payout_bank_name_private credit_payout_bank_name_private_destination_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_payout_bank_name_private
    ADD CONSTRAINT credit_payout_bank_name_private_destination_id_fkey FOREIGN KEY (destination_id) REFERENCES public.credit_payout_destinations(id) ON DELETE CASCADE;


--
-- Name: credit_payout_destinations credit_payout_destinations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_payout_destinations
    ADD CONSTRAINT credit_payout_destinations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_provisional_accounts credit_provisional_accounts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_provisional_accounts
    ADD CONSTRAINT credit_provisional_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_report_packs credit_report_packs_generated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_report_packs
    ADD CONSTRAINT credit_report_packs_generated_by_fkey FOREIGN KEY (generated_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_safeguarding_accounts credit_safeguarding_accounts_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_accounts
    ADD CONSTRAINT credit_safeguarding_accounts_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: credit_safeguarding_accounts credit_safeguarding_accounts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_accounts
    ADD CONSTRAINT credit_safeguarding_accounts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: credit_safeguarding_balance_entries credit_safeguarding_balance_entries_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_balance_entries
    ADD CONSTRAINT credit_safeguarding_balance_entries_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.credit_safeguarding_accounts(id);


--
-- Name: credit_safeguarding_balance_entries credit_safeguarding_balance_entries_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_balance_entries
    ADD CONSTRAINT credit_safeguarding_balance_entries_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: credit_safeguarding_balance_entries credit_safeguarding_balance_entries_entered_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_balance_entries
    ADD CONSTRAINT credit_safeguarding_balance_entries_entered_by_fkey FOREIGN KEY (entered_by) REFERENCES public.users(id);


--
-- Name: credit_sanctions_custom_birth_dates_private credit_sanctions_custom_birth_dates_private_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_custom_birth_dates_private
    ADD CONSTRAINT credit_sanctions_custom_birth_dates_private_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.credit_sanctions_custom_entries(id) ON DELETE CASCADE;


--
-- Name: credit_sanctions_custom_entries credit_sanctions_custom_entries_added_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_custom_entries
    ADD CONSTRAINT credit_sanctions_custom_entries_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.users(id);


--
-- Name: credit_sanctions_custom_entries credit_sanctions_custom_entries_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_custom_entries
    ADD CONSTRAINT credit_sanctions_custom_entries_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: credit_sanctions_custom_entries credit_sanctions_custom_entries_removal_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_custom_entries
    ADD CONSTRAINT credit_sanctions_custom_entries_removal_approved_by_fkey FOREIGN KEY (removal_approved_by) REFERENCES public.users(id);


--
-- Name: credit_sanctions_custom_entries credit_sanctions_custom_entries_removed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_custom_entries
    ADD CONSTRAINT credit_sanctions_custom_entries_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES public.users(id);


--
-- Name: credit_sanctions_list_birth_dates_private credit_sanctions_list_birth_dates_private_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_birth_dates_private
    ADD CONSTRAINT credit_sanctions_list_birth_dates_private_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.credit_sanctions_list_entries(id) ON DELETE CASCADE;


--
-- Name: credit_sanctions_list_deltas credit_sanctions_list_deltas_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_deltas
    ADD CONSTRAINT credit_sanctions_list_deltas_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.credit_sanctions_list_versions(id) ON DELETE CASCADE;


--
-- Name: credit_sanctions_list_entries credit_sanctions_list_entries_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_entries
    ADD CONSTRAINT credit_sanctions_list_entries_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.credit_sanctions_list_sources(id);


--
-- Name: credit_sanctions_list_entries credit_sanctions_list_entries_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_entries
    ADD CONSTRAINT credit_sanctions_list_entries_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.credit_sanctions_list_versions(id);


--
-- Name: credit_sanctions_list_names credit_sanctions_list_names_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_names
    ADD CONSTRAINT credit_sanctions_list_names_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.credit_sanctions_list_entries(id) ON DELETE CASCADE;


--
-- Name: credit_sanctions_list_versions credit_sanctions_list_versions_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_versions
    ADD CONSTRAINT credit_sanctions_list_versions_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.credit_sanctions_list_sources(id);


--
-- Name: credit_sanctions_match_birth_dates_private credit_sanctions_match_birth_dates_private_match_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_match_birth_dates_private
    ADD CONSTRAINT credit_sanctions_match_birth_dates_private_match_id_fkey FOREIGN KEY (match_id) REFERENCES public.credit_sanctions_screening_matches(id) ON DELETE CASCADE;


--
-- Name: credit_sanctions_screening_matches credit_sanctions_screening_matches_screening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_screening_matches
    ADD CONSTRAINT credit_sanctions_screening_matches_screening_id_fkey FOREIGN KEY (screening_id) REFERENCES public.oxsteed_credit_sanctions_screenings(id) ON DELETE CASCADE;


--
-- Name: credit_sar_reports credit_sar_reports_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sar_reports
    ADD CONSTRAINT credit_sar_reports_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: credit_sar_reports credit_sar_reports_filed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sar_reports
    ADD CONSTRAINT credit_sar_reports_filed_by_fkey FOREIGN KEY (filed_by) REFERENCES public.users(id);


--
-- Name: credit_sar_reports credit_sar_reports_prepared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sar_reports
    ADD CONSTRAINT credit_sar_reports_prepared_by_fkey FOREIGN KEY (prepared_by) REFERENCES public.users(id);


--
-- Name: credit_saved_method_bank_private credit_saved_method_bank_private_method_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_saved_method_bank_private
    ADD CONSTRAINT credit_saved_method_bank_private_method_id_fkey FOREIGN KEY (method_id) REFERENCES public.credit_saved_payment_methods(id) ON DELETE CASCADE;


--
-- Name: credit_saved_payment_methods credit_saved_payment_methods_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_saved_payment_methods
    ADD CONSTRAINT credit_saved_payment_methods_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: credit_savings_circle_entries credit_savings_circle_entries_circle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circle_entries
    ADD CONSTRAINT credit_savings_circle_entries_circle_id_fkey FOREIGN KEY (circle_id) REFERENCES public.credit_savings_circles(id) ON DELETE RESTRICT;


--
-- Name: credit_savings_circle_entries credit_savings_circle_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circle_entries
    ADD CONSTRAINT credit_savings_circle_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_savings_circle_members credit_savings_circle_members_circle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circle_members
    ADD CONSTRAINT credit_savings_circle_members_circle_id_fkey FOREIGN KEY (circle_id) REFERENCES public.credit_savings_circles(id) ON DELETE RESTRICT;


--
-- Name: credit_savings_circle_members credit_savings_circle_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circle_members
    ADD CONSTRAINT credit_savings_circle_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_savings_circles credit_savings_circles_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circles
    ADD CONSTRAINT credit_savings_circles_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_statement_documents credit_statement_documents_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_statement_documents
    ADD CONSTRAINT credit_statement_documents_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_station_aml_flags credit_station_aml_flags_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_aml_flags
    ADD CONSTRAINT credit_station_aml_flags_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_station_aml_flags credit_station_aml_flags_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_aml_flags
    ADD CONSTRAINT credit_station_aml_flags_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_station_aml_flags credit_station_aml_flags_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_aml_flags
    ADD CONSTRAINT credit_station_aml_flags_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE SET NULL;


--
-- Name: credit_station_claim_codes credit_station_claim_codes_issue_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_claim_codes
    ADD CONSTRAINT credit_station_claim_codes_issue_transaction_id_fkey FOREIGN KEY (issue_transaction_id) REFERENCES public.credit_station_transactions(id) ON DELETE SET NULL;


--
-- Name: credit_station_claim_codes credit_station_claim_codes_issued_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_claim_codes
    ADD CONSTRAINT credit_station_claim_codes_issued_by_user_id_fkey FOREIGN KEY (issued_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_station_claim_codes credit_station_claim_codes_redeem_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_claim_codes
    ADD CONSTRAINT credit_station_claim_codes_redeem_transaction_id_fkey FOREIGN KEY (redeem_transaction_id) REFERENCES public.credit_station_transactions(id) ON DELETE SET NULL;


--
-- Name: credit_station_claim_codes credit_station_claim_codes_redeemed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_claim_codes
    ADD CONSTRAINT credit_station_claim_codes_redeemed_by_user_id_fkey FOREIGN KEY (redeemed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_station_claim_codes credit_station_claim_codes_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_claim_codes
    ADD CONSTRAINT credit_station_claim_codes_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_station_complaints credit_station_complaints_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_complaints
    ADD CONSTRAINT credit_station_complaints_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_station_complaints credit_station_complaints_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_complaints
    ADD CONSTRAINT credit_station_complaints_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_station_complaints credit_station_complaints_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_complaints
    ADD CONSTRAINT credit_station_complaints_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.credit_station_transactions(id) ON DELETE SET NULL;


--
-- Name: credit_station_float_lines credit_station_float_lines_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_float_lines
    ADD CONSTRAINT credit_station_float_lines_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_station_fx_rates credit_station_fx_rates_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_fx_rates
    ADD CONSTRAINT credit_station_fx_rates_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_station_inventory credit_station_inventory_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_inventory
    ADD CONSTRAINT credit_station_inventory_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_station_mystery_checks credit_station_mystery_checks_recorded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_mystery_checks
    ADD CONSTRAINT credit_station_mystery_checks_recorded_by_user_id_fkey FOREIGN KEY (recorded_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_station_mystery_checks credit_station_mystery_checks_scheduled_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_mystery_checks
    ADD CONSTRAINT credit_station_mystery_checks_scheduled_by_user_id_fkey FOREIGN KEY (scheduled_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_station_mystery_checks credit_station_mystery_checks_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_mystery_checks
    ADD CONSTRAINT credit_station_mystery_checks_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_station_ratings credit_station_ratings_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_ratings
    ADD CONSTRAINT credit_station_ratings_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_station_ratings credit_station_ratings_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_ratings
    ADD CONSTRAINT credit_station_ratings_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_station_ratings credit_station_ratings_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_ratings
    ADD CONSTRAINT credit_station_ratings_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.credit_station_transactions(id) ON DELETE RESTRICT;


--
-- Name: credit_station_reservations credit_station_reservations_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_reservations
    ADD CONSTRAINT credit_station_reservations_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_station_reservations credit_station_reservations_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_reservations
    ADD CONSTRAINT credit_station_reservations_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_station_reversal_confirmations credit_station_reversal_confirmations_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_reversal_confirmations
    ADD CONSTRAINT credit_station_reversal_confirmations_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.credit_station_transactions(id) ON DELETE RESTRICT;


--
-- Name: credit_station_reversal_confirmations credit_station_reversal_confirmations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_reversal_confirmations
    ADD CONSTRAINT credit_station_reversal_confirmations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_station_sessions credit_station_sessions_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_sessions
    ADD CONSTRAINT credit_station_sessions_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_station_sessions credit_station_sessions_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_sessions
    ADD CONSTRAINT credit_station_sessions_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_station_transactions credit_station_transactions_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_transactions
    ADD CONSTRAINT credit_station_transactions_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_station_transactions credit_station_transactions_reversal_of_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_transactions
    ADD CONSTRAINT credit_station_transactions_reversal_of_fkey FOREIGN KEY (reversal_of) REFERENCES public.credit_station_transactions(id) ON DELETE SET NULL;


--
-- Name: credit_station_transactions credit_station_transactions_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_transactions
    ADD CONSTRAINT credit_station_transactions_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_station_volume_bonuses credit_station_volume_bonuses_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_volume_bonuses
    ADD CONSTRAINT credit_station_volume_bonuses_station_id_fkey FOREIGN KEY (station_id) REFERENCES public.credit_stations(id) ON DELETE RESTRICT;


--
-- Name: credit_stations credit_stations_bond_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stations
    ADD CONSTRAINT credit_stations_bond_verified_by_fkey FOREIGN KEY (bond_verified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_stations credit_stations_identity_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stations
    ADD CONSTRAINT credit_stations_identity_verified_by_fkey FOREIGN KEY (identity_verified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_stations credit_stations_master_station_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stations
    ADD CONSTRAINT credit_stations_master_station_id_fkey FOREIGN KEY (master_station_id) REFERENCES public.credit_stations(id) ON DELETE SET NULL;


--
-- Name: credit_stations credit_stations_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stations
    ADD CONSTRAINT credit_stations_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_stations credit_stations_tier_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stations
    ADD CONSTRAINT credit_stations_tier_granted_by_fkey FOREIGN KEY (tier_granted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_stations credit_stations_training_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stations
    ADD CONSTRAINT credit_stations_training_verified_by_fkey FOREIGN KEY (training_verified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_stripe_customers credit_stripe_customers_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stripe_customers
    ADD CONSTRAINT credit_stripe_customers_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: credit_user_pins credit_user_pins_trusted_person_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_user_pins
    ADD CONSTRAINT credit_user_pins_trusted_person_user_id_fkey FOREIGN KEY (trusted_person_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_user_pins credit_user_pins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_user_pins
    ADD CONSTRAINT credit_user_pins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: credit_wage_payment_consents credit_wage_payment_consents_terms_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wage_payment_consents
    ADD CONSTRAINT credit_wage_payment_consents_terms_version_id_fkey FOREIGN KEY (terms_version_id) REFERENCES public.credit_disclosure_versions(id) ON DELETE RESTRICT;


--
-- Name: credit_wage_payment_consents credit_wage_payment_consents_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wage_payment_consents
    ADD CONSTRAINT credit_wage_payment_consents_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: credit_wind_down_holders credit_wind_down_holders_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders
    ADD CONSTRAINT credit_wind_down_holders_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.oxsteed_credit_accounts(id) ON DELETE RESTRICT;


--
-- Name: credit_wind_down_holders credit_wind_down_holders_destination_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders
    ADD CONSTRAINT credit_wind_down_holders_destination_id_fkey FOREIGN KEY (destination_id) REFERENCES public.credit_payout_destinations(id) ON DELETE RESTRICT;


--
-- Name: credit_wind_down_holders credit_wind_down_holders_dormancy_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders
    ADD CONSTRAINT credit_wind_down_holders_dormancy_case_id_fkey FOREIGN KEY (dormancy_case_id) REFERENCES public.credit_dormancy_cases(id) ON DELETE RESTRICT;


--
-- Name: credit_wind_down_holders credit_wind_down_holders_holder_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders
    ADD CONSTRAINT credit_wind_down_holders_holder_user_id_fkey FOREIGN KEY (holder_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_wind_down_holders credit_wind_down_holders_instruction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders
    ADD CONSTRAINT credit_wind_down_holders_instruction_id_fkey FOREIGN KEY (instruction_id) REFERENCES public.credit_bank_payout_instructions(id) ON DELETE RESTRICT;


--
-- Name: credit_wind_down_holders credit_wind_down_holders_journal_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders
    ADD CONSTRAINT credit_wind_down_holders_journal_transaction_id_fkey FOREIGN KEY (journal_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: credit_wind_down_holders credit_wind_down_holders_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders
    ADD CONSTRAINT credit_wind_down_holders_plan_id_fkey FOREIGN KEY (plan_id) REFERENCES public.credit_wind_down_plans(id) ON DELETE RESTRICT;


--
-- Name: credit_wind_down_plans credit_wind_down_plans_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_plans
    ADD CONSTRAINT credit_wind_down_plans_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_wind_down_plans credit_wind_down_plans_completed_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_plans
    ADD CONSTRAINT credit_wind_down_plans_completed_approved_by_fkey FOREIGN KEY (completed_approved_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_wind_down_plans credit_wind_down_plans_completed_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_plans
    ADD CONSTRAINT credit_wind_down_plans_completed_requested_by_fkey FOREIGN KEY (completed_requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: credit_wind_down_plans credit_wind_down_plans_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_plans
    ADD CONSTRAINT credit_wind_down_plans_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: customer360_queue_items customer360_queue_items_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queue_items
    ADD CONSTRAINT customer360_queue_items_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id);


--
-- Name: customer360_queue_items customer360_queue_items_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queue_items
    ADD CONSTRAINT customer360_queue_items_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: customer360_queue_items customer360_queue_items_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queue_items
    ADD CONSTRAINT customer360_queue_items_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: customer360_queue_items customer360_queue_items_queue_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queue_items
    ADD CONSTRAINT customer360_queue_items_queue_id_fkey FOREIGN KEY (queue_id) REFERENCES public.customer360_queues(id);


--
-- Name: customer360_queue_items customer360_queue_items_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queue_items
    ADD CONSTRAINT customer360_queue_items_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id);


--
-- Name: customer360_queues customer360_queues_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queues
    ADD CONSTRAINT customer360_queues_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: customer360_saved_views customer360_saved_views_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_saved_views
    ADD CONSTRAINT customer360_saved_views_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: customer360_summaries customer360_summaries_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_summaries
    ADD CONSTRAINT customer360_summaries_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: customer_anomalies customer_anomalies_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_anomalies
    ADD CONSTRAINT customer_anomalies_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id);


--
-- Name: customer_anomalies customer_anomalies_handled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_anomalies
    ADD CONSTRAINT customer_anomalies_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES public.users(id);


--
-- Name: customer_anomalies customer_anomalies_snoozed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_anomalies
    ADD CONSTRAINT customer_anomalies_snoozed_by_fkey FOREIGN KEY (snoozed_by) REFERENCES public.users(id);


--
-- Name: customer_business_profile customer_business_profile_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_business_profile
    ADD CONSTRAINT customer_business_profile_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: customer_business_profile customer_business_profile_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_business_profile
    ADD CONSTRAINT customer_business_profile_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: customer_identity_signals customer_identity_signals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_identity_signals
    ADD CONSTRAINT customer_identity_signals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: customer_link_reviews customer_link_reviews_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_link_reviews
    ADD CONSTRAINT customer_link_reviews_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id);


--
-- Name: customer_link_reviews customer_link_reviews_opened_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_link_reviews
    ADD CONSTRAINT customer_link_reviews_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES public.users(id);


--
-- Name: customer_link_reviews customer_link_reviews_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_link_reviews
    ADD CONSTRAINT customer_link_reviews_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id);


--
-- Name: customer_link_reviews customer_link_reviews_user_a_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_link_reviews
    ADD CONSTRAINT customer_link_reviews_user_a_fkey FOREIGN KEY (user_a) REFERENCES public.users(id);


--
-- Name: customer_link_reviews customer_link_reviews_user_b_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_link_reviews
    ADD CONSTRAINT customer_link_reviews_user_b_fkey FOREIGN KEY (user_b) REFERENCES public.users(id);


--
-- Name: customer_offers customer_offers_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_offers
    ADD CONSTRAINT customer_offers_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: customer_offers customer_offers_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_offers
    ADD CONSTRAINT customer_offers_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: customer_offers customer_offers_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_offers
    ADD CONSTRAINT customer_offers_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: customer_playbook_run_steps customer_playbook_run_steps_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_playbook_run_steps
    ADD CONSTRAINT customer_playbook_run_steps_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: customer_playbook_run_steps customer_playbook_run_steps_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_playbook_run_steps
    ADD CONSTRAINT customer_playbook_run_steps_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.customer_playbook_runs(id) ON DELETE CASCADE;


--
-- Name: customer_playbook_runs customer_playbook_runs_closed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_playbook_runs
    ADD CONSTRAINT customer_playbook_runs_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.users(id);


--
-- Name: customer_playbook_runs customer_playbook_runs_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_playbook_runs
    ADD CONSTRAINT customer_playbook_runs_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: customer_playbook_runs customer_playbook_runs_started_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_playbook_runs
    ADD CONSTRAINT customer_playbook_runs_started_by_fkey FOREIGN KEY (started_by) REFERENCES public.users(id);


--
-- Name: customer_policy_acceptance customer_policy_acceptance_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_policy_acceptance
    ADD CONSTRAINT customer_policy_acceptance_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: customer_policy_acceptance customer_policy_acceptance_policy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_policy_acceptance
    ADD CONSTRAINT customer_policy_acceptance_policy_id_fkey FOREIGN KEY (policy_id) REFERENCES public.business_service_policies(id) ON DELETE CASCADE;


--
-- Name: customer_policy_ip_private customer_policy_ip_private_acceptance_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_policy_ip_private
    ADD CONSTRAINT customer_policy_ip_private_acceptance_id_fkey FOREIGN KEY (acceptance_id) REFERENCES public.customer_policy_acceptance(id) ON DELETE CASCADE;


--
-- Name: customer_saved_locations customer_saved_locations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_saved_locations
    ADD CONSTRAINT customer_saved_locations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delegation_grants delegation_grants_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delegation_grants
    ADD CONSTRAINT delegation_grants_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delegation_grants delegation_grants_grantee_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delegation_grants
    ADD CONSTRAINT delegation_grants_grantee_admin_id_fkey FOREIGN KEY (grantee_admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delegation_grants delegation_grants_grantor_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delegation_grants
    ADD CONSTRAINT delegation_grants_grantor_admin_id_fkey FOREIGN KEY (grantor_admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delegation_grants delegation_grants_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delegation_grants
    ADD CONSTRAINT delegation_grants_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_action_idempotency delivery_action_idempotency_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_action_idempotency
    ADD CONSTRAINT delivery_action_idempotency_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: delivery_action_idempotency delivery_action_idempotency_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_action_idempotency
    ADD CONSTRAINT delivery_action_idempotency_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_activity delivery_activity_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_activity
    ADD CONSTRAINT delivery_activity_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: delivery_activity delivery_activity_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_activity
    ADD CONSTRAINT delivery_activity_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_assignment_reservations delivery_assignment_reservations_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_assignment_reservations
    ADD CONSTRAINT delivery_assignment_reservations_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_assignment_reservations delivery_assignment_reservations_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_assignment_reservations
    ADD CONSTRAINT delivery_assignment_reservations_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id);


--
-- Name: delivery_assignment_reservations delivery_assignment_reservations_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_assignment_reservations
    ADD CONSTRAINT delivery_assignment_reservations_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id);


--
-- Name: delivery_dispatch_attempts delivery_dispatch_attempts_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_dispatch_attempts
    ADD CONSTRAINT delivery_dispatch_attempts_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: delivery_dispatch_attempts delivery_dispatch_attempts_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_dispatch_attempts
    ADD CONSTRAINT delivery_dispatch_attempts_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_dispatch_attempts delivery_dispatch_attempts_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_dispatch_attempts
    ADD CONSTRAINT delivery_dispatch_attempts_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id);


--
-- Name: delivery_dispatch_attempts delivery_dispatch_attempts_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_dispatch_attempts
    ADD CONSTRAINT delivery_dispatch_attempts_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id);


--
-- Name: delivery_driver_disputes delivery_driver_disputes_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_disputes
    ADD CONSTRAINT delivery_driver_disputes_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_driver_disputes delivery_driver_disputes_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_disputes
    ADD CONSTRAINT delivery_driver_disputes_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delivery_driver_disputes delivery_driver_disputes_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_disputes
    ADD CONSTRAINT delivery_driver_disputes_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.delivery_driver_payouts(id) ON DELETE SET NULL;


--
-- Name: delivery_driver_disputes delivery_driver_disputes_resolved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_disputes
    ADD CONSTRAINT delivery_driver_disputes_resolved_by_user_id_fkey FOREIGN KEY (resolved_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_driver_disputes delivery_driver_disputes_support_ticket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_disputes
    ADD CONSTRAINT delivery_driver_disputes_support_ticket_id_fkey FOREIGN KEY (support_ticket_id) REFERENCES public.support_conversations(id);


--
-- Name: delivery_driver_payout_external_evidence delivery_driver_payout_external_evide_withdrawn_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payout_external_evidence
    ADD CONSTRAINT delivery_driver_payout_external_evide_withdrawn_by_user_id_fkey FOREIGN KEY (withdrawn_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: delivery_driver_payout_external_evidence delivery_driver_payout_external_eviden_attested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payout_external_evidence
    ADD CONSTRAINT delivery_driver_payout_external_eviden_attested_by_user_id_fkey FOREIGN KEY (attested_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: delivery_driver_payout_external_evidence delivery_driver_payout_external_eviden_recorded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payout_external_evidence
    ADD CONSTRAINT delivery_driver_payout_external_eviden_recorded_by_user_id_fkey FOREIGN KEY (recorded_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: delivery_driver_payout_external_evidence delivery_driver_payout_external_evidence_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payout_external_evidence
    ADD CONSTRAINT delivery_driver_payout_external_evidence_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.delivery_driver_payouts(id) ON DELETE CASCADE;


--
-- Name: delivery_driver_payouts delivery_driver_payouts_approved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payouts
    ADD CONSTRAINT delivery_driver_payouts_approved_by_user_id_fkey FOREIGN KEY (approved_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_driver_payouts delivery_driver_payouts_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payouts
    ADD CONSTRAINT delivery_driver_payouts_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_driver_payouts delivery_driver_payouts_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payouts
    ADD CONSTRAINT delivery_driver_payouts_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delivery_driver_payouts delivery_driver_payouts_paid_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payouts
    ADD CONSTRAINT delivery_driver_payouts_paid_by_user_id_fkey FOREIGN KEY (paid_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_driver_payouts delivery_driver_payouts_voided_by_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payouts
    ADD CONSTRAINT delivery_driver_payouts_voided_by_fk FOREIGN KEY (voided_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_driver_profiles delivery_driver_profiles_active_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_profiles
    ADD CONSTRAINT delivery_driver_profiles_active_vehicle_id_fkey FOREIGN KEY (active_vehicle_id) REFERENCES public.delivery_vehicles(id) ON DELETE SET NULL;


--
-- Name: delivery_driver_profiles delivery_driver_profiles_approval_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_profiles
    ADD CONSTRAINT delivery_driver_profiles_approval_requested_by_user_id_fkey FOREIGN KEY (approval_requested_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_driver_profiles delivery_driver_profiles_approved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_profiles
    ADD CONSTRAINT delivery_driver_profiles_approved_by_user_id_fkey FOREIGN KEY (approved_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_driver_profiles delivery_driver_profiles_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_profiles
    ADD CONSTRAINT delivery_driver_profiles_updated_by_user_id_fkey FOREIGN KEY (updated_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_driver_profiles delivery_driver_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_profiles
    ADD CONSTRAINT delivery_driver_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delivery_driver_shifts delivery_driver_shifts_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_shifts
    ADD CONSTRAINT delivery_driver_shifts_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delivery_driver_weekly_reports delivery_driver_weekly_reports_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_weekly_reports
    ADD CONSTRAINT delivery_driver_weekly_reports_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delivery_eta_snapshots delivery_eta_snapshots_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_eta_snapshots
    ADD CONSTRAINT delivery_eta_snapshots_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_event_deliveries delivery_event_deliveries_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_event_deliveries
    ADD CONSTRAINT delivery_event_deliveries_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.delivery_events(id) ON DELETE CASCADE;


--
-- Name: delivery_events delivery_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_events
    ADD CONSTRAINT delivery_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: delivery_events delivery_events_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_events
    ADD CONSTRAINT delivery_events_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_extras delivery_extras_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_extras
    ADD CONSTRAINT delivery_extras_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_extras delivery_extras_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_extras
    ADD CONSTRAINT delivery_extras_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_extras delivery_extras_reviewed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_extras
    ADD CONSTRAINT delivery_extras_reviewed_by_user_id_fkey FOREIGN KEY (reviewed_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_geofence_observations delivery_geofence_observations_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_geofence_observations
    ADD CONSTRAINT delivery_geofence_observations_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_geofence_observations delivery_geofence_observations_geofence_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_geofence_observations
    ADD CONSTRAINT delivery_geofence_observations_geofence_id_fkey FOREIGN KEY (geofence_id) REFERENCES public.delivery_geofences(id) ON DELETE CASCADE;


--
-- Name: delivery_geofences delivery_geofences_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_geofences
    ADD CONSTRAINT delivery_geofences_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_issues delivery_issues_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_issues
    ADD CONSTRAINT delivery_issues_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_issues delivery_issues_reported_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_issues
    ADD CONSTRAINT delivery_issues_reported_by_user_id_fkey FOREIGN KEY (reported_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_issues delivery_issues_resolved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_issues
    ADD CONSTRAINT delivery_issues_resolved_by_user_id_fkey FOREIGN KEY (resolved_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_issues delivery_issues_support_ticket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_issues
    ADD CONSTRAINT delivery_issues_support_ticket_id_fkey FOREIGN KEY (support_ticket_id) REFERENCES public.support_conversations(id);


--
-- Name: delivery_job_declines delivery_job_declines_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_declines
    ADD CONSTRAINT delivery_job_declines_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_job_declines delivery_job_declines_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_declines
    ADD CONSTRAINT delivery_job_declines_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delivery_job_item_photos delivery_job_item_photos_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_item_photos
    ADD CONSTRAINT delivery_job_item_photos_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id);


--
-- Name: delivery_job_item_photos delivery_job_item_photos_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_item_photos
    ADD CONSTRAINT delivery_job_item_photos_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id);


--
-- Name: delivery_job_piece_conditions delivery_job_piece_conditions_acknowledged_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_piece_conditions
    ADD CONSTRAINT delivery_job_piece_conditions_acknowledged_by_user_id_fkey FOREIGN KEY (acknowledged_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_job_piece_conditions delivery_job_piece_conditions_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_piece_conditions
    ADD CONSTRAINT delivery_job_piece_conditions_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_job_stops delivery_job_stops_completed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_stops
    ADD CONSTRAINT delivery_job_stops_completed_by_user_id_fkey FOREIGN KEY (completed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_job_stops delivery_job_stops_condition_acknowledged_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_stops
    ADD CONSTRAINT delivery_job_stops_condition_acknowledged_by_user_id_fkey FOREIGN KEY (condition_acknowledged_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_job_stops delivery_job_stops_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_stops
    ADD CONSTRAINT delivery_job_stops_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_job_stops delivery_job_stops_driver_note_updated_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_stops
    ADD CONSTRAINT delivery_job_stops_driver_note_updated_by_user_id_fkey FOREIGN KEY (driver_note_updated_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_jobs delivery_jobs_assigned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_assigned_by_user_id_fkey FOREIGN KEY (assigned_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_jobs delivery_jobs_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id);


--
-- Name: delivery_jobs delivery_jobs_helper_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_helper_user_id_fkey FOREIGN KEY (helper_user_id) REFERENCES public.users(id);


--
-- Name: delivery_jobs delivery_jobs_internal_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_internal_driver_user_id_fkey FOREIGN KEY (internal_driver_user_id) REFERENCES public.users(id);


--
-- Name: delivery_jobs delivery_jobs_marketplace_released_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_marketplace_released_by_user_id_fkey FOREIGN KEY (marketplace_released_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_jobs delivery_jobs_pickup_condition_acknowledged_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_pickup_condition_acknowledged_by_user_id_fkey FOREIGN KEY (pickup_condition_acknowledged_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_jobs delivery_jobs_pickup_confirmed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_pickup_confirmed_by_user_id_fkey FOREIGN KEY (pickup_confirmed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_jobs delivery_jobs_proof_verified_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_proof_verified_by_user_id_fkey FOREIGN KEY (proof_verified_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_jobs delivery_jobs_quote_accepted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_quote_accepted_by_user_id_fkey FOREIGN KEY (quote_accepted_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_jobs delivery_jobs_quote_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_quote_fk FOREIGN KEY (quote_id) REFERENCES public.delivery_quotes(id);


--
-- Name: delivery_jobs delivery_jobs_support_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_support_case_id_fkey FOREIGN KEY (support_case_id) REFERENCES public.support_conversations(id) ON DELETE SET NULL;


--
-- Name: delivery_jobs delivery_jobs_vehicle_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_vehicle_fk FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id);


--
-- Name: delivery_location_points delivery_location_points_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_location_points
    ADD CONSTRAINT delivery_location_points_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_tracking_assignments(id) ON DELETE CASCADE;


--
-- Name: delivery_location_points delivery_location_points_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_location_points
    ADD CONSTRAINT delivery_location_points_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_order_address_private delivery_order_address_private_delivery_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_order_address_private
    ADD CONSTRAINT delivery_order_address_private_delivery_order_id_fkey FOREIGN KEY (delivery_order_id) REFERENCES public.delivery_orders(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: delivery_orders delivery_orders_allocation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_orders
    ADD CONSTRAINT delivery_orders_allocation_id_fkey FOREIGN KEY (allocation_id) REFERENCES public.inventory_allocations(id);


--
-- Name: delivery_orders delivery_orders_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_orders
    ADD CONSTRAINT delivery_orders_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id);


--
-- Name: delivery_orders delivery_orders_recipient_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_orders
    ADD CONSTRAINT delivery_orders_recipient_business_id_fkey FOREIGN KEY (recipient_business_id) REFERENCES public.businesses(id);


--
-- Name: delivery_orders delivery_orders_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_orders
    ADD CONSTRAINT delivery_orders_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id);


--
-- Name: delivery_orders delivery_orders_shipment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_orders
    ADD CONSTRAINT delivery_orders_shipment_id_fkey FOREIGN KEY (shipment_id) REFERENCES public.shipment_records(id);


--
-- Name: delivery_payment_attempts delivery_payment_attempts_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_attempts
    ADD CONSTRAINT delivery_payment_attempts_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.delivery_payments(id);


--
-- Name: delivery_payment_refunds delivery_payment_refunds_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_refunds
    ADD CONSTRAINT delivery_payment_refunds_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: delivery_payment_refunds delivery_payment_refunds_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_refunds
    ADD CONSTRAINT delivery_payment_refunds_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.delivery_payments(id);


--
-- Name: delivery_payments delivery_payments_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payments
    ADD CONSTRAINT delivery_payments_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id);


--
-- Name: delivery_payments delivery_payments_delivery_extra_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payments
    ADD CONSTRAINT delivery_payments_delivery_extra_id_fkey FOREIGN KEY (delivery_extra_id) REFERENCES public.delivery_extras(id) ON DELETE SET NULL;


--
-- Name: delivery_payments delivery_payments_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payments
    ADD CONSTRAINT delivery_payments_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_payout_adjustments delivery_payout_adjustments_adjusted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payout_adjustments
    ADD CONSTRAINT delivery_payout_adjustments_adjusted_by_user_id_fkey FOREIGN KEY (adjusted_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_payout_adjustments delivery_payout_adjustments_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payout_adjustments
    ADD CONSTRAINT delivery_payout_adjustments_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.delivery_driver_payouts(id) ON DELETE CASCADE;


--
-- Name: delivery_payout_adjustments delivery_payout_adjustments_previous_approved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payout_adjustments
    ADD CONSTRAINT delivery_payout_adjustments_previous_approved_by_user_id_fkey FOREIGN KEY (previous_approved_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_phone_relays delivery_phone_relays_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_phone_relays
    ADD CONSTRAINT delivery_phone_relays_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_phone_relays delivery_phone_relays_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_phone_relays
    ADD CONSTRAINT delivery_phone_relays_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delivery_phone_relays delivery_phone_relays_stop_id_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_phone_relays
    ADD CONSTRAINT delivery_phone_relays_stop_id_fk FOREIGN KEY (stop_id) REFERENCES public.delivery_job_stops(id) ON DELETE CASCADE;


--
-- Name: delivery_proof_uploads delivery_proof_uploads_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proof_uploads
    ADD CONSTRAINT delivery_proof_uploads_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id);


--
-- Name: delivery_proof_uploads delivery_proof_uploads_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proof_uploads
    ADD CONSTRAINT delivery_proof_uploads_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id);


--
-- Name: delivery_proofs delivery_proofs_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proofs
    ADD CONSTRAINT delivery_proofs_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_proofs delivery_proofs_submitted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proofs
    ADD CONSTRAINT delivery_proofs_submitted_by_user_id_fkey FOREIGN KEY (submitted_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_proofs delivery_proofs_upload_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proofs
    ADD CONSTRAINT delivery_proofs_upload_id_fkey FOREIGN KEY (upload_id) REFERENCES public.delivery_proof_uploads(id);


--
-- Name: delivery_proofs delivery_proofs_verified_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proofs
    ADD CONSTRAINT delivery_proofs_verified_by_user_id_fkey FOREIGN KEY (verified_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_quotes delivery_quotes_accepted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_quotes
    ADD CONSTRAINT delivery_quotes_accepted_by_user_id_fkey FOREIGN KEY (accepted_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_quotes delivery_quotes_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_quotes
    ADD CONSTRAINT delivery_quotes_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id);


--
-- Name: delivery_quotes delivery_quotes_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_quotes
    ADD CONSTRAINT delivery_quotes_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_redelivery_requests delivery_redelivery_requests_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_redelivery_requests
    ADD CONSTRAINT delivery_redelivery_requests_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_redelivery_requests delivery_redelivery_requests_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_redelivery_requests
    ADD CONSTRAINT delivery_redelivery_requests_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delivery_redelivery_requests delivery_redelivery_requests_reviewed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_redelivery_requests
    ADD CONSTRAINT delivery_redelivery_requests_reviewed_by_user_id_fkey FOREIGN KEY (reviewed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_request_idempotency delivery_request_idempotency_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_request_idempotency
    ADD CONSTRAINT delivery_request_idempotency_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id);


--
-- Name: delivery_request_idempotency delivery_request_idempotency_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_request_idempotency
    ADD CONSTRAINT delivery_request_idempotency_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE SET NULL;


--
-- Name: delivery_reschedule_requests delivery_reschedule_requests_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_reschedule_requests
    ADD CONSTRAINT delivery_reschedule_requests_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_reschedule_requests delivery_reschedule_requests_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_reschedule_requests
    ADD CONSTRAINT delivery_reschedule_requests_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_reschedule_requests delivery_reschedule_requests_reviewed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_reschedule_requests
    ADD CONSTRAINT delivery_reschedule_requests_reviewed_by_user_id_fkey FOREIGN KEY (reviewed_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_returns delivery_returns_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_returns
    ADD CONSTRAINT delivery_returns_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_returns delivery_returns_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_returns
    ADD CONSTRAINT delivery_returns_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_returns delivery_returns_reviewed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_returns
    ADD CONSTRAINT delivery_returns_reviewed_by_user_id_fkey FOREIGN KEY (reviewed_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_scan_events delivery_scan_events_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_scan_events
    ADD CONSTRAINT delivery_scan_events_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_scan_events delivery_scan_events_scanned_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_scan_events
    ADD CONSTRAINT delivery_scan_events_scanned_by_user_id_fkey FOREIGN KEY (scanned_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_stop_address_private delivery_stop_address_private_stop_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_stop_address_private
    ADD CONSTRAINT delivery_stop_address_private_stop_id_fkey FOREIGN KEY (stop_id) REFERENCES public.delivery_job_stops(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: delivery_telematics_connections delivery_telematics_connections_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_telematics_connections
    ADD CONSTRAINT delivery_telematics_connections_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id) ON DELETE SET NULL;


--
-- Name: delivery_tracking_assignments delivery_tracking_assignments_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_assignments
    ADD CONSTRAINT delivery_tracking_assignments_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_tracking_assignments delivery_tracking_assignments_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_assignments
    ADD CONSTRAINT delivery_tracking_assignments_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.delivery_tracking_devices(id);


--
-- Name: delivery_tracking_assignments delivery_tracking_assignments_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_assignments
    ADD CONSTRAINT delivery_tracking_assignments_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_tracking_assignments delivery_tracking_assignments_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_assignments
    ADD CONSTRAINT delivery_tracking_assignments_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id) ON DELETE SET NULL;


--
-- Name: delivery_tracking_consent delivery_tracking_consent_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_consent
    ADD CONSTRAINT delivery_tracking_consent_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_tracking_consent delivery_tracking_consent_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_consent
    ADD CONSTRAINT delivery_tracking_consent_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.delivery_tracking_devices(id) ON DELETE SET NULL;


--
-- Name: delivery_tracking_consent delivery_tracking_consent_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_consent
    ADD CONSTRAINT delivery_tracking_consent_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: delivery_tracking_devices delivery_tracking_devices_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_devices
    ADD CONSTRAINT delivery_tracking_devices_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_tracking_devices delivery_tracking_devices_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_devices
    ADD CONSTRAINT delivery_tracking_devices_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.delivery_vehicles(id) ON DELETE SET NULL;


--
-- Name: delivery_tracking_events delivery_tracking_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_events
    ADD CONSTRAINT delivery_tracking_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_tracking_events delivery_tracking_events_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_events
    ADD CONSTRAINT delivery_tracking_events_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.delivery_tracking_assignments(id) ON DELETE SET NULL;


--
-- Name: delivery_tracking_events delivery_tracking_events_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_events
    ADD CONSTRAINT delivery_tracking_events_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_tracking_links delivery_tracking_links_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_links
    ADD CONSTRAINT delivery_tracking_links_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: delivery_tracking_links delivery_tracking_links_delivery_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_links
    ADD CONSTRAINT delivery_tracking_links_delivery_job_id_fkey FOREIGN KEY (delivery_job_id) REFERENCES public.delivery_jobs(id) ON DELETE CASCADE;


--
-- Name: delivery_vehicles delivery_vehicles_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_vehicles
    ADD CONSTRAINT delivery_vehicles_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: delivery_vehicles delivery_vehicles_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_vehicles
    ADD CONSTRAINT delivery_vehicles_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: demand_daily demand_daily_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_daily
    ADD CONSTRAINT demand_daily_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: demand_daily demand_daily_postal_ref_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_daily
    ADD CONSTRAINT demand_daily_postal_ref_fkey FOREIGN KEY (postal_ref) REFERENCES public.geo_postal_centroids(id);


--
-- Name: demand_subject_daily demand_subject_daily_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_subject_daily
    ADD CONSTRAINT demand_subject_daily_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: demand_subject_daily demand_subject_daily_postal_ref_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_subject_daily
    ADD CONSTRAINT demand_subject_daily_postal_ref_fkey FOREIGN KEY (postal_ref) REFERENCES public.geo_postal_centroids(id);


--
-- Name: demand_subject_daily demand_subject_daily_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_subject_daily
    ADD CONSTRAINT demand_subject_daily_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: demand_taxonomy_nodes demand_taxonomy_nodes_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_taxonomy_nodes
    ADD CONSTRAINT demand_taxonomy_nodes_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: demand_taxonomy_rules demand_taxonomy_rules_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_taxonomy_rules
    ADD CONSTRAINT demand_taxonomy_rules_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: didit_session_mints didit_session_mints_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.didit_session_mints
    ADD CONSTRAINT didit_session_mints_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: direct_calendar_audit_history direct_calendar_audit_history_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_audit_history
    ADD CONSTRAINT direct_calendar_audit_history_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: direct_calendar_audit_history direct_calendar_audit_history_block_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_audit_history
    ADD CONSTRAINT direct_calendar_audit_history_block_id_fkey FOREIGN KEY (block_id) REFERENCES public.direct_calendar_blocks(id) ON DELETE SET NULL;


--
-- Name: direct_calendar_audit_history direct_calendar_audit_history_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_audit_history
    ADD CONSTRAINT direct_calendar_audit_history_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.quote_requests(id) ON DELETE SET NULL;


--
-- Name: direct_calendar_blocks direct_calendar_blocks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_blocks
    ADD CONSTRAINT direct_calendar_blocks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: direct_calendar_reminder_deliveries direct_calendar_reminder_deliveries_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_reminder_deliveries
    ADD CONSTRAINT direct_calendar_reminder_deliveries_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.quote_requests(id) ON DELETE CASCADE;


--
-- Name: direct_catalog_audit_events direct_catalog_audit_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_audit_events
    ADD CONSTRAINT direct_catalog_audit_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: direct_catalog_services direct_catalog_services_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_services
    ADD CONSTRAINT direct_catalog_services_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.direct_catalog_categories(id) ON DELETE CASCADE;


--
-- Name: direct_catalog_tools direct_catalog_tools_category_slug_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_tools
    ADD CONSTRAINT direct_catalog_tools_category_slug_fkey FOREIGN KEY (category_slug) REFERENCES public.direct_catalog_categories(slug) ON UPDATE CASCADE ON DELETE SET NULL;


--
-- Name: direct_customer_locations direct_customer_locations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_customer_locations
    ADD CONSTRAINT direct_customer_locations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: direct_location_address_private direct_location_address_private_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_location_address_private
    ADD CONSTRAINT direct_location_address_private_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.direct_customer_locations(id) ON DELETE CASCADE;


--
-- Name: direct_quote_lookup_challenges direct_quote_lookup_challenges_quote_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_quote_lookup_challenges
    ADD CONSTRAINT direct_quote_lookup_challenges_quote_request_id_fkey FOREIGN KEY (quote_request_id) REFERENCES public.quote_requests(id) ON DELETE CASCADE;


--
-- Name: direct_request_events direct_request_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_request_events
    ADD CONSTRAINT direct_request_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: direct_request_events direct_request_events_quote_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_request_events
    ADD CONSTRAINT direct_request_events_quote_request_id_fkey FOREIGN KEY (quote_request_id) REFERENCES public.quote_requests(id) ON DELETE CASCADE;


--
-- Name: direct_request_messages direct_request_messages_quote_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_request_messages
    ADD CONSTRAINT direct_request_messages_quote_request_id_fkey FOREIGN KEY (quote_request_id) REFERENCES public.quote_requests(id) ON DELETE CASCADE;


--
-- Name: direct_request_messages direct_request_messages_sender_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_request_messages
    ADD CONSTRAINT direct_request_messages_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: direct_service_assignee_roles direct_service_assignee_roles_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_service_assignee_roles
    ADD CONSTRAINT direct_service_assignee_roles_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.direct_catalog_services(id) ON DELETE CASCADE;


--
-- Name: direct_service_assignees direct_service_assignees_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_service_assignees
    ADD CONSTRAINT direct_service_assignees_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.direct_catalog_services(id) ON DELETE CASCADE;


--
-- Name: direct_service_assignees direct_service_assignees_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_service_assignees
    ADD CONSTRAINT direct_service_assignees_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: direct_slot_holds direct_slot_holds_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_slot_holds
    ADD CONSTRAINT direct_slot_holds_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: direct_slot_holds direct_slot_holds_reserved_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_slot_holds
    ADD CONSTRAINT direct_slot_holds_reserved_user_id_fkey FOREIGN KEY (reserved_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: direct_slot_holds direct_slot_holds_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_slot_holds
    ADD CONSTRAINT direct_slot_holds_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.direct_catalog_services(id) ON DELETE CASCADE;


--
-- Name: discount_codes discount_codes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: discount_codes discount_codes_offer_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_offer_campaign_id_fkey FOREIGN KEY (offer_campaign_id) REFERENCES public.offer_campaigns(id);


--
-- Name: discover_search_alerts discover_search_alerts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discover_search_alerts
    ADD CONSTRAINT discover_search_alerts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: discover_search_log discover_search_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discover_search_log
    ADD CONSTRAINT discover_search_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: display_pairings display_pairings_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.display_pairings
    ADD CONSTRAINT display_pairings_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: display_pairings display_pairings_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.display_pairings
    ADD CONSTRAINT display_pairings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: display_pairings display_pairings_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.display_pairings
    ADD CONSTRAINT display_pairings_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: dispute_appeals dispute_appeals_appellant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_appeals
    ADD CONSTRAINT dispute_appeals_appellant_id_fkey FOREIGN KEY (appellant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: dispute_appeals dispute_appeals_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_appeals
    ADD CONSTRAINT dispute_appeals_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: dispute_appeals dispute_appeals_dispute_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_appeals
    ADD CONSTRAINT dispute_appeals_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES public.disputes(id) ON DELETE CASCADE;


--
-- Name: dispute_evidence dispute_evidence_dispute_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_evidence
    ADD CONSTRAINT dispute_evidence_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES public.disputes(id) ON DELETE CASCADE;


--
-- Name: dispute_evidence dispute_evidence_shared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_evidence
    ADD CONSTRAINT dispute_evidence_shared_by_fkey FOREIGN KEY (shared_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: dispute_evidence dispute_evidence_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_evidence
    ADD CONSTRAINT dispute_evidence_submitted_by_fkey FOREIGN KEY (submitted_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: dispute_messages dispute_messages_dispute_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_messages
    ADD CONSTRAINT dispute_messages_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES public.disputes(id) ON DELETE CASCADE;


--
-- Name: dispute_messages dispute_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_messages
    ADD CONSTRAINT dispute_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: disputes disputes_against_user_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_against_user_fkey FOREIGN KEY (against_user) REFERENCES public.users(id);


--
-- Name: disputes disputes_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: disputes disputes_opened_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_opened_by_fkey FOREIGN KEY (opened_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: disputes disputes_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id);


--
-- Name: disputes disputes_raised_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_raised_by_fkey FOREIGN KEY (raised_by) REFERENCES public.users(id);


--
-- Name: disputes disputes_reopened_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_reopened_by_fkey FOREIGN KEY (reopened_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: disputes disputes_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id);


--
-- Name: disputes disputes_support_ticket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_support_ticket_id_fkey FOREIGN KEY (support_ticket_id) REFERENCES public.support_conversations(id);


--
-- Name: driver_documents driver_documents_driver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.driver_documents
    ADD CONSTRAINT driver_documents_driver_user_id_fkey FOREIGN KEY (driver_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: driver_documents driver_documents_verified_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.driver_documents
    ADD CONSTRAINT driver_documents_verified_by_user_id_fkey FOREIGN KEY (verified_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: email_digest_queue email_digest_queue_notification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_digest_queue
    ADD CONSTRAINT email_digest_queue_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES public.notifications(id) ON DELETE CASCADE;


--
-- Name: email_digest_queue email_digest_queue_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_digest_queue
    ADD CONSTRAINT email_digest_queue_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: email_digest_snapshot_envelopes email_digest_snapshot_envelopes_queue_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_digest_snapshot_envelopes
    ADD CONSTRAINT email_digest_snapshot_envelopes_queue_id_fkey FOREIGN KEY (queue_id) REFERENCES public.email_digest_queue(id) ON DELETE CASCADE;


--
-- Name: email_unsubscribe_tokens email_unsubscribe_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_unsubscribe_tokens
    ADD CONSTRAINT email_unsubscribe_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: encryption_rotation_runs encryption_rotation_runs_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.encryption_rotation_runs
    ADD CONSTRAINT encryption_rotation_runs_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: enforcement_actions enforcement_actions_issued_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_actions
    ADD CONSTRAINT enforcement_actions_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: enforcement_actions enforcement_actions_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_actions
    ADD CONSTRAINT enforcement_actions_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.job_user_reports(id) ON DELETE SET NULL;


--
-- Name: enforcement_actions enforcement_actions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_actions
    ADD CONSTRAINT enforcement_actions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: enforcement_appeals enforcement_appeals_enforcement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_appeals
    ADD CONSTRAINT enforcement_appeals_enforcement_id_fkey FOREIGN KEY (enforcement_id) REFERENCES public.enforcement_actions(id) ON DELETE CASCADE;


--
-- Name: enforcement_appeals enforcement_appeals_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_appeals
    ADD CONSTRAINT enforcement_appeals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: enforcement_appeals enforcement_appeals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_appeals
    ADD CONSTRAINT enforcement_appeals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: enforcement_audit_log enforcement_audit_log_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_audit_log
    ADD CONSTRAINT enforcement_audit_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: enforcement_audit_log enforcement_audit_log_enforcement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_audit_log
    ADD CONSTRAINT enforcement_audit_log_enforcement_id_fkey FOREIGN KEY (enforcement_id) REFERENCES public.enforcement_actions(id) ON DELETE SET NULL;


--
-- Name: enforcement_audit_log enforcement_audit_log_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_audit_log
    ADD CONSTRAINT enforcement_audit_log_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.job_user_reports(id) ON DELETE SET NULL;


--
-- Name: enforcement_audit_log enforcement_audit_log_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_audit_log
    ADD CONSTRAINT enforcement_audit_log_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: entity_intents entity_intents_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_intents
    ADD CONSTRAINT entity_intents_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: entity_links entity_links_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_links
    ADD CONSTRAINT entity_links_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.entity_ids(public_id);


--
-- Name: entity_links entity_links_object_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_links
    ADD CONSTRAINT entity_links_object_id_fkey FOREIGN KEY (object_id) REFERENCES public.entity_ids(public_id);


--
-- Name: entity_links entity_links_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_links
    ADD CONSTRAINT entity_links_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.entity_ids(public_id);


--
-- Name: equipment_extensions equipment_extensions_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_extensions
    ADD CONSTRAINT equipment_extensions_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE CASCADE;


--
-- Name: equipment_extensions equipment_extensions_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_extensions
    ADD CONSTRAINT equipment_extensions_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id);


--
-- Name: equipment_extensions equipment_extensions_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_extensions
    ADD CONSTRAINT equipment_extensions_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: equipment_missing_accessories equipment_missing_accessories_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_missing_accessories
    ADD CONSTRAINT equipment_missing_accessories_acknowledged_by_fkey FOREIGN KEY (acknowledged_by) REFERENCES public.users(id);


--
-- Name: equipment_missing_accessories equipment_missing_accessories_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_missing_accessories
    ADD CONSTRAINT equipment_missing_accessories_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.equipment_reports(id) ON DELETE CASCADE;


--
-- Name: equipment_records equipment_records_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_records
    ADD CONSTRAINT equipment_records_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: equipment_records equipment_records_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_records
    ADD CONSTRAINT equipment_records_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE CASCADE;


--
-- Name: equipment_records equipment_records_tool_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_records
    ADD CONSTRAINT equipment_records_tool_id_fkey FOREIGN KEY (tool_id) REFERENCES public.tool_rentals(id) ON DELETE CASCADE;


--
-- Name: equipment_reports equipment_reports_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_reports
    ADD CONSTRAINT equipment_reports_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: equipment_reports equipment_reports_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_reports
    ADD CONSTRAINT equipment_reports_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.tool_rentals_bookings(id) ON DELETE CASCADE;


--
-- Name: escalation_history escalation_history_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_history
    ADD CONSTRAINT escalation_history_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: escalation_history escalation_history_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_history
    ADD CONSTRAINT escalation_history_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE CASCADE;


--
-- Name: escalation_history escalation_history_escalation_policy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_history
    ADD CONSTRAINT escalation_history_escalation_policy_id_fkey FOREIGN KEY (escalation_policy_id) REFERENCES public.escalation_policies(id) ON DELETE SET NULL;


--
-- Name: escalation_history escalation_history_from_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_history
    ADD CONSTRAINT escalation_history_from_agent_id_fkey FOREIGN KEY (from_agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: escalation_history escalation_history_from_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_history
    ADD CONSTRAINT escalation_history_from_team_id_fkey FOREIGN KEY (from_team_id) REFERENCES public.support_teams(id) ON DELETE SET NULL;


--
-- Name: escalation_history escalation_history_to_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_history
    ADD CONSTRAINT escalation_history_to_agent_id_fkey FOREIGN KEY (to_agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: escalation_history escalation_history_to_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_history
    ADD CONSTRAINT escalation_history_to_team_id_fkey FOREIGN KEY (to_team_id) REFERENCES public.support_teams(id) ON DELETE SET NULL;


--
-- Name: escalation_policies escalation_policies_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_policies
    ADD CONSTRAINT escalation_policies_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: escalation_steps escalation_steps_escalate_to_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_steps
    ADD CONSTRAINT escalation_steps_escalate_to_agent_id_fkey FOREIGN KEY (escalate_to_agent_id) REFERENCES public.support_agents(id) ON DELETE SET NULL;


--
-- Name: escalation_steps escalation_steps_escalate_to_team_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_steps
    ADD CONSTRAINT escalation_steps_escalate_to_team_id_fkey FOREIGN KEY (escalate_to_team_id) REFERENCES public.support_teams(id) ON DELETE SET NULL;


--
-- Name: escalation_steps escalation_steps_policy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_steps
    ADD CONSTRAINT escalation_steps_policy_id_fkey FOREIGN KEY (policy_id) REFERENCES public.escalation_policies(id) ON DELETE CASCADE;


--
-- Name: expenses expenses_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: expenses expenses_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: external_refund_attempts external_refund_attempts_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.external_refund_attempts
    ADD CONSTRAINT external_refund_attempts_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: feature_flags feature_flags_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.feature_flags
    ADD CONSTRAINT feature_flags_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: fee_change_log fee_change_log_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_change_log
    ADD CONSTRAINT fee_change_log_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: fee_config fee_config_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_config
    ADD CONSTRAINT fee_config_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: fee_rules fee_rules_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_rules
    ADD CONSTRAINT fee_rules_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: fee_rules fee_rules_lane_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_rules
    ADD CONSTRAINT fee_rules_lane_id_fkey FOREIGN KEY (lane_id) REFERENCES public.logistics_lanes(id);


--
-- Name: appointments fk_appointments_job; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT fk_appointments_job FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: businesses fk_businesses_hidden_by; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.businesses
    ADD CONSTRAINT fk_businesses_hidden_by FOREIGN KEY (hidden_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: credit_adjustments fk_credit_adjustments_ledger_transaction; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT fk_credit_adjustments_ledger_transaction FOREIGN KEY (ledger_transaction_id) REFERENCES public.oxsteed_credit_transactions(id);


--
-- Name: food_restaurants fk_food_restaurants_hidden_by; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurants
    ADD CONSTRAINT fk_food_restaurants_hidden_by FOREIGN KEY (hidden_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: helper_profiles fk_helper_profiles_hidden_by; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_profiles
    ADD CONSTRAINT fk_helper_profiles_hidden_by FOREIGN KEY (hidden_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: page_visibility_audit fk_page_visibility_audit_actor_id; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.page_visibility_audit
    ADD CONSTRAINT fk_page_visibility_audit_actor_id FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: page_visibility_rules fk_page_visibility_rules_hidden_by; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.page_visibility_rules
    ADD CONSTRAINT fk_page_visibility_rules_hidden_by FOREIGN KEY (hidden_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: restaurant_payouts fk_restaurant_payouts_ledger_transaction; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_payouts
    ADD CONSTRAINT fk_restaurant_payouts_ledger_transaction FOREIGN KEY (ledger_transaction_id) REFERENCES public.oxsteed_credit_transactions(id);


--
-- Name: sessions fk_sessions_parent_session; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT fk_sessions_parent_session FOREIGN KEY (parent_session_id) REFERENCES public.sessions(id) ON DELETE SET NULL;


--
-- Name: sessions fk_sessions_regenerated_from; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT fk_sessions_regenerated_from FOREIGN KEY (regenerated_from_session_id) REFERENCES public.sessions(id) ON DELETE SET NULL;


--
-- Name: food_card_payment_intents food_card_payment_intents_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_card_payment_intents
    ADD CONSTRAINT food_card_payment_intents_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_card_payment_intents food_card_payment_intents_quote_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_card_payment_intents
    ADD CONSTRAINT food_card_payment_intents_quote_fk FOREIGN KEY (quote_id) REFERENCES public.food_order_quotes(id) ON DELETE SET NULL;


--
-- Name: food_card_payment_intents food_card_payment_intents_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_card_payment_intents
    ADD CONSTRAINT food_card_payment_intents_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: food_credit_disputes food_credit_disputes_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_disputes
    ADD CONSTRAINT food_credit_disputes_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_credit_disputes food_credit_disputes_load_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_disputes
    ADD CONSTRAINT food_credit_disputes_load_request_id_fkey FOREIGN KEY (load_request_id) REFERENCES public.food_customer_wallet_load_requests(id) ON DELETE CASCADE;


--
-- Name: food_credit_disputes food_credit_disputes_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_disputes
    ADD CONSTRAINT food_credit_disputes_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_credit_disputes food_credit_disputes_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_disputes
    ADD CONSTRAINT food_credit_disputes_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_credit_fraud_signals food_credit_fraud_signals_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_fraud_signals
    ADD CONSTRAINT food_credit_fraud_signals_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_credit_fraud_signals food_credit_fraud_signals_load_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_fraud_signals
    ADD CONSTRAINT food_credit_fraud_signals_load_request_id_fkey FOREIGN KEY (load_request_id) REFERENCES public.food_customer_wallet_load_requests(id) ON DELETE SET NULL;


--
-- Name: food_credit_fraud_signals food_credit_fraud_signals_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_fraud_signals
    ADD CONSTRAINT food_credit_fraud_signals_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE SET NULL;


--
-- Name: food_credit_refunds food_credit_refunds_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_refunds
    ADD CONSTRAINT food_credit_refunds_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_credit_refunds food_credit_refunds_initiated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_refunds
    ADD CONSTRAINT food_credit_refunds_initiated_by_fkey FOREIGN KEY (initiated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_credit_refunds food_credit_refunds_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_refunds
    ADD CONSTRAINT food_credit_refunds_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_credit_refunds food_credit_refunds_wallet_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_refunds
    ADD CONSTRAINT food_credit_refunds_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES public.food_customer_wallet_accounts(id) ON DELETE CASCADE;


--
-- Name: food_customer_favorite_items food_customer_favorite_items_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_favorite_items
    ADD CONSTRAINT food_customer_favorite_items_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_customer_favorite_items food_customer_favorite_items_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_favorite_items
    ADD CONSTRAINT food_customer_favorite_items_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE CASCADE;


--
-- Name: food_customer_favorite_items food_customer_favorite_items_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_favorite_items
    ADD CONSTRAINT food_customer_favorite_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_customer_favorite_restaurants food_customer_favorite_restaurants_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_favorite_restaurants
    ADD CONSTRAINT food_customer_favorite_restaurants_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_customer_favorite_restaurants food_customer_favorite_restaurants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_favorite_restaurants
    ADD CONSTRAINT food_customer_favorite_restaurants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_customer_profiles food_customer_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_profiles
    ADD CONSTRAINT food_customer_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_accounts food_customer_wallet_accounts_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_accounts
    ADD CONSTRAINT food_customer_wallet_accounts_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_accounts food_customer_wallet_accounts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_accounts
    ADD CONSTRAINT food_customer_wallet_accounts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_holds food_customer_wallet_holds_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_holds
    ADD CONSTRAINT food_customer_wallet_holds_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.food_customer_wallet_accounts(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_holds food_customer_wallet_holds_captured_ledger_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_holds
    ADD CONSTRAINT food_customer_wallet_holds_captured_ledger_entry_id_fkey FOREIGN KEY (captured_ledger_entry_id) REFERENCES public.food_customer_wallet_ledger(id) ON DELETE SET NULL;


--
-- Name: food_customer_wallet_holds food_customer_wallet_holds_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_holds
    ADD CONSTRAINT food_customer_wallet_holds_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_customer_wallet_holds food_customer_wallet_holds_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_holds
    ADD CONSTRAINT food_customer_wallet_holds_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_holds food_customer_wallet_holds_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_holds
    ADD CONSTRAINT food_customer_wallet_holds_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_load_requests food_customer_wallet_load_requests_approved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_load_requests
    ADD CONSTRAINT food_customer_wallet_load_requests_approved_by_user_id_fkey FOREIGN KEY (approved_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_customer_wallet_load_requests food_customer_wallet_load_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_load_requests
    ADD CONSTRAINT food_customer_wallet_load_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: food_customer_wallet_load_requests food_customer_wallet_load_requests_cancelled_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_load_requests
    ADD CONSTRAINT food_customer_wallet_load_requests_cancelled_by_user_id_fkey FOREIGN KEY (cancelled_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_customer_wallet_load_requests food_customer_wallet_load_requests_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_load_requests
    ADD CONSTRAINT food_customer_wallet_load_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_load_requests food_customer_wallet_load_requests_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_load_requests
    ADD CONSTRAINT food_customer_wallet_load_requests_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_customer_wallet_load_requests food_customer_wallet_load_requests_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_load_requests
    ADD CONSTRAINT food_customer_wallet_load_requests_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_operator_audit_events food_customer_wallet_operator_audit_events_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_operator_audit_events
    ADD CONSTRAINT food_customer_wallet_operator_audit_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: food_customer_wallet_transfers food_customer_wallet_transfers_credit_ledger_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_transfers
    ADD CONSTRAINT food_customer_wallet_transfers_credit_ledger_entry_id_fkey FOREIGN KEY (credit_ledger_entry_id) REFERENCES public.food_customer_wallet_ledger(id) ON DELETE RESTRICT;


--
-- Name: food_customer_wallet_transfers food_customer_wallet_transfers_debit_ledger_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_transfers
    ADD CONSTRAINT food_customer_wallet_transfers_debit_ledger_entry_id_fkey FOREIGN KEY (debit_ledger_entry_id) REFERENCES public.food_customer_wallet_ledger(id) ON DELETE RESTRICT;


--
-- Name: food_customer_wallet_transfers food_customer_wallet_transfers_recipient_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_transfers
    ADD CONSTRAINT food_customer_wallet_transfers_recipient_account_id_fkey FOREIGN KEY (recipient_account_id) REFERENCES public.food_customer_wallet_accounts(id) ON DELETE RESTRICT;


--
-- Name: food_customer_wallet_transfers food_customer_wallet_transfers_recipient_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_transfers
    ADD CONSTRAINT food_customer_wallet_transfers_recipient_customer_id_fkey FOREIGN KEY (recipient_customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_transfers food_customer_wallet_transfers_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_transfers
    ADD CONSTRAINT food_customer_wallet_transfers_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_customer_wallet_transfers food_customer_wallet_transfers_sender_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_transfers
    ADD CONSTRAINT food_customer_wallet_transfers_sender_account_id_fkey FOREIGN KEY (sender_account_id) REFERENCES public.food_customer_wallet_accounts(id) ON DELETE RESTRICT;


--
-- Name: food_customer_wallet_transfers food_customer_wallet_transfers_sender_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_transfers
    ADD CONSTRAINT food_customer_wallet_transfers_sender_customer_id_fkey FOREIGN KEY (sender_customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_loyalty_accounts food_loyalty_accounts_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_loyalty_accounts
    ADD CONSTRAINT food_loyalty_accounts_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_loyalty_accounts food_loyalty_accounts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_loyalty_accounts
    ADD CONSTRAINT food_loyalty_accounts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_loyalty_ledger food_loyalty_ledger_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_loyalty_ledger
    ADD CONSTRAINT food_loyalty_ledger_account_id_fkey FOREIGN KEY (account_id) REFERENCES public.food_loyalty_accounts(id) ON DELETE CASCADE;


--
-- Name: food_loyalty_ledger food_loyalty_ledger_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_loyalty_ledger
    ADD CONSTRAINT food_loyalty_ledger_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: food_menu_categories food_menu_categories_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_menu_categories
    ADD CONSTRAINT food_menu_categories_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_menu_items food_menu_items_brand_source_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_menu_items
    ADD CONSTRAINT food_menu_items_brand_source_fk FOREIGN KEY (brand_source_item_id) REFERENCES public.food_menu_items(id) ON DELETE SET NULL;


--
-- Name: food_menu_items food_menu_items_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_menu_items
    ADD CONSTRAINT food_menu_items_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.food_menu_categories(id) ON DELETE SET NULL;


--
-- Name: food_menu_items food_menu_items_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_menu_items
    ADD CONSTRAINT food_menu_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_modifier_groups food_modifier_groups_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_modifier_groups
    ADD CONSTRAINT food_modifier_groups_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE CASCADE;


--
-- Name: food_modifier_groups food_modifier_groups_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_modifier_groups
    ADD CONSTRAINT food_modifier_groups_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_modifiers food_modifiers_modifier_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_modifiers
    ADD CONSTRAINT food_modifiers_modifier_group_id_fkey FOREIGN KEY (modifier_group_id) REFERENCES public.food_modifier_groups(id) ON DELETE CASCADE;


--
-- Name: food_order_item_modifiers food_order_item_modifiers_modifier_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_item_modifiers
    ADD CONSTRAINT food_order_item_modifiers_modifier_id_fkey FOREIGN KEY (modifier_id) REFERENCES public.food_modifiers(id) ON DELETE SET NULL;


--
-- Name: food_order_item_modifiers food_order_item_modifiers_order_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_item_modifiers
    ADD CONSTRAINT food_order_item_modifiers_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES public.food_order_items(id) ON DELETE CASCADE;


--
-- Name: food_order_items food_order_items_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_items
    ADD CONSTRAINT food_order_items_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE SET NULL;


--
-- Name: food_order_items food_order_items_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_items
    ADD CONSTRAINT food_order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: food_order_quotes food_order_quotes_consumed_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_quotes
    ADD CONSTRAINT food_order_quotes_consumed_order_id_fkey FOREIGN KEY (consumed_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: food_order_quotes food_order_quotes_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_quotes
    ADD CONSTRAINT food_order_quotes_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_order_quotes food_order_quotes_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_quotes
    ADD CONSTRAINT food_order_quotes_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: food_order_quotes food_order_quotes_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_quotes
    ADD CONSTRAINT food_order_quotes_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_orders food_orders_acting_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_acting_staff_user_id_fkey FOREIGN KEY (acting_staff_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_orders food_orders_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE RESTRICT;


--
-- Name: food_orders food_orders_cancel_follow_up_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_cancel_follow_up_by_fkey FOREIGN KEY (cancel_follow_up_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_orders food_orders_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_orders food_orders_handed_off_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_handed_off_by_fkey FOREIGN KEY (handed_off_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_orders food_orders_kitchen_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_kitchen_owner_user_id_fkey FOREIGN KEY (kitchen_owner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_orders food_orders_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id);


--
-- Name: food_orders food_orders_pos_parent_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_pos_parent_order_id_fkey FOREIGN KEY (pos_parent_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: food_orders food_orders_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE RESTRICT;


--
-- Name: food_orders food_orders_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id) ON DELETE RESTRICT;


--
-- Name: food_orders food_orders_table_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_table_id_fkey FOREIGN KEY (table_id) REFERENCES public.restaurant_tables(id) ON DELETE SET NULL;


--
-- Name: food_restaurant_customer_messages food_restaurant_customer_messages_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_customer_messages
    ADD CONSTRAINT food_restaurant_customer_messages_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: food_restaurant_customer_messages food_restaurant_customer_messages_chat_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_customer_messages
    ADD CONSTRAINT food_restaurant_customer_messages_chat_message_id_fkey FOREIGN KEY (chat_message_id) REFERENCES public.messages(id) ON DELETE SET NULL;


--
-- Name: food_restaurant_customer_messages food_restaurant_customer_messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_customer_messages
    ADD CONSTRAINT food_restaurant_customer_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE SET NULL;


--
-- Name: food_restaurant_customer_messages food_restaurant_customer_messages_customer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_customer_messages
    ADD CONSTRAINT food_restaurant_customer_messages_customer_user_id_fkey FOREIGN KEY (customer_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_restaurant_customer_messages food_restaurant_customer_messages_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_customer_messages
    ADD CONSTRAINT food_restaurant_customer_messages_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_restaurant_promotions food_restaurant_promotions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_promotions
    ADD CONSTRAINT food_restaurant_promotions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_restaurant_reports food_restaurant_reports_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_reports
    ADD CONSTRAINT food_restaurant_reports_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: food_restaurant_reports food_restaurant_reports_reporter_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_reports
    ADD CONSTRAINT food_restaurant_reports_reporter_user_id_fkey FOREIGN KEY (reporter_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_restaurant_reports food_restaurant_reports_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_reports
    ADD CONSTRAINT food_restaurant_reports_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_restaurant_reports food_restaurant_reports_support_ticket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_reports
    ADD CONSTRAINT food_restaurant_reports_support_ticket_id_fkey FOREIGN KEY (support_ticket_id) REFERENCES public.support_conversations(id);


--
-- Name: food_restaurants food_restaurants_brand_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurants
    ADD CONSTRAINT food_restaurants_brand_fk FOREIGN KEY (brand_id) REFERENCES public.restaurant_brands(id) ON DELETE RESTRICT;


--
-- Name: food_restaurants food_restaurants_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurants
    ADD CONSTRAINT food_restaurants_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: food_restaurants food_restaurants_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurants
    ADD CONSTRAINT food_restaurants_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_reviews food_reviews_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_reviews
    ADD CONSTRAINT food_reviews_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_reviews food_reviews_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_reviews
    ADD CONSTRAINT food_reviews_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.food_orders(id) ON DELETE CASCADE;


--
-- Name: food_reviews food_reviews_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_reviews
    ADD CONSTRAINT food_reviews_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_wallet_load_proofs food_wallet_load_proofs_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_load_proofs
    ADD CONSTRAINT food_wallet_load_proofs_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_wallet_load_proofs food_wallet_load_proofs_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_load_proofs
    ADD CONSTRAINT food_wallet_load_proofs_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.food_customer_wallet_load_requests(id) ON DELETE SET NULL;


--
-- Name: food_wallet_load_proofs food_wallet_load_proofs_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_load_proofs
    ADD CONSTRAINT food_wallet_load_proofs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_wallet_payment_sessions food_wallet_payment_sessions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_payment_sessions
    ADD CONSTRAINT food_wallet_payment_sessions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: food_wallet_payment_sessions food_wallet_payment_sessions_food_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_payment_sessions
    ADD CONSTRAINT food_wallet_payment_sessions_food_order_id_fkey FOREIGN KEY (food_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: food_wallet_payment_sessions food_wallet_payment_sessions_redeemed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_payment_sessions
    ADD CONSTRAINT food_wallet_payment_sessions_redeemed_by_user_id_fkey FOREIGN KEY (redeemed_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: food_wallet_payment_sessions food_wallet_payment_sessions_redeemed_pos_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_payment_sessions
    ADD CONSTRAINT food_wallet_payment_sessions_redeemed_pos_order_id_fkey FOREIGN KEY (redeemed_pos_order_id) REFERENCES public.food_orders(id) ON DELETE SET NULL;


--
-- Name: food_wallet_payment_sessions food_wallet_payment_sessions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_payment_sessions
    ADD CONSTRAINT food_wallet_payment_sessions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: food_wallet_payment_sessions food_wallet_payment_sessions_wallet_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_payment_sessions
    ADD CONSTRAINT food_wallet_payment_sessions_wallet_account_id_fkey FOREIGN KEY (wallet_account_id) REFERENCES public.food_customer_wallet_accounts(id) ON DELETE SET NULL;


--
-- Name: food_wallet_payment_sessions food_wallet_payment_sessions_wallet_hold_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_payment_sessions
    ADD CONSTRAINT food_wallet_payment_sessions_wallet_hold_id_fkey FOREIGN KEY (wallet_hold_id) REFERENCES public.food_customer_wallet_holds(id) ON DELETE SET NULL;


--
-- Name: franchise_access_removals franchise_access_removals_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_access_removals
    ADD CONSTRAINT franchise_access_removals_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_access_removals franchise_access_removals_removed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_access_removals
    ADD CONSTRAINT franchise_access_removals_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_access_removals franchise_access_removals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_access_removals
    ADD CONSTRAINT franchise_access_removals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_action_evidence franchise_action_evidence_action_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_action_evidence
    ADD CONSTRAINT franchise_action_evidence_action_id_fkey FOREIGN KEY (action_id) REFERENCES public.franchise_corrective_actions(id) ON DELETE CASCADE;


--
-- Name: franchise_action_evidence franchise_action_evidence_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_action_evidence
    ADD CONSTRAINT franchise_action_evidence_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_action_evidence franchise_action_evidence_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_action_evidence
    ADD CONSTRAINT franchise_action_evidence_case_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.support_conversations(id);


--
-- Name: franchise_action_evidence franchise_action_evidence_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_action_evidence
    ADD CONSTRAINT franchise_action_evidence_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_activity_log franchise_activity_log_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_activity_log
    ADD CONSTRAINT franchise_activity_log_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_activity_log franchise_activity_log_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_activity_log
    ADD CONSTRAINT franchise_activity_log_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_agreements franchise_agreements_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_agreements
    ADD CONSTRAINT franchise_agreements_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_agreements franchise_agreements_countersigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_agreements
    ADD CONSTRAINT franchise_agreements_countersigned_by_fkey FOREIGN KEY (countersigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_agreements franchise_agreements_initial_fee_waived_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_agreements
    ADD CONSTRAINT franchise_agreements_initial_fee_waived_by_fkey FOREIGN KEY (initial_fee_waived_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_announcement_reads franchise_announcement_reads_announcement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_announcement_reads
    ADD CONSTRAINT franchise_announcement_reads_announcement_id_fkey FOREIGN KEY (announcement_id) REFERENCES public.franchise_announcements(id) ON DELETE CASCADE;


--
-- Name: franchise_announcement_reads franchise_announcement_reads_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_announcement_reads
    ADD CONSTRAINT franchise_announcement_reads_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_announcements franchise_announcements_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_announcements
    ADD CONSTRAINT franchise_announcements_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_announcements franchise_announcements_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_announcements
    ADD CONSTRAINT franchise_announcements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_application_checklist_items franchise_application_checklist_items_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_checklist_items
    ADD CONSTRAINT franchise_application_checklist_items_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_application_documents franchise_application_documents_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_documents
    ADD CONSTRAINT franchise_application_documents_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_application_documents franchise_application_documents_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_documents
    ADD CONSTRAINT franchise_application_documents_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_application_documents franchise_application_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_documents
    ADD CONSTRAINT franchise_application_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_application_notes franchise_application_notes_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_notes
    ADD CONSTRAINT franchise_application_notes_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_application_notes franchise_application_notes_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_notes
    ADD CONSTRAINT franchise_application_notes_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_applications franchise_applications_acceptance_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_applications
    ADD CONSTRAINT franchise_applications_acceptance_decided_by_fkey FOREIGN KEY (acceptance_decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_applications franchise_applications_applicant_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_applications
    ADD CONSTRAINT franchise_applications_applicant_user_id_fkey FOREIGN KEY (applicant_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_applications franchise_applications_launch_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_applications
    ADD CONSTRAINT franchise_applications_launch_approved_by_fkey FOREIGN KEY (launch_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_applications franchise_applications_launch_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_applications
    ADD CONSTRAINT franchise_applications_launch_requested_by_fkey FOREIGN KEY (launch_requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_applications franchise_applications_linked_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_applications
    ADD CONSTRAINT franchise_applications_linked_business_id_fkey FOREIGN KEY (linked_business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: franchise_applications franchise_applications_linked_consulting_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_applications
    ADD CONSTRAINT franchise_applications_linked_consulting_request_id_fkey FOREIGN KEY (linked_consulting_request_id) REFERENCES public.consulting_requests(id) ON DELETE SET NULL;


--
-- Name: franchise_applications franchise_applications_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_applications
    ADD CONSTRAINT franchise_applications_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_applications franchise_applications_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_applications
    ADD CONSTRAINT franchise_applications_program_id_fkey FOREIGN KEY (program_id) REFERENCES public.franchise_programs(id) ON DELETE RESTRICT;


--
-- Name: franchise_brand_assets franchise_brand_assets_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_brand_assets
    ADD CONSTRAINT franchise_brand_assets_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_brand_assets franchise_brand_assets_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_brand_assets
    ADD CONSTRAINT franchise_brand_assets_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_candidate_locations franchise_candidate_locations_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_candidate_locations
    ADD CONSTRAINT franchise_candidate_locations_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_candidate_locations franchise_candidate_locations_promoted_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_candidate_locations
    ADD CONSTRAINT franchise_candidate_locations_promoted_location_id_fkey FOREIGN KEY (promoted_location_id) REFERENCES public.franchise_locations(id) ON DELETE SET NULL;


--
-- Name: franchise_candidate_locations franchise_candidate_locations_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_candidate_locations
    ADD CONSTRAINT franchise_candidate_locations_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_candidate_locations franchise_candidate_locations_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_candidate_locations
    ADD CONSTRAINT franchise_candidate_locations_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_capacity_targets franchise_capacity_targets_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_capacity_targets
    ADD CONSTRAINT franchise_capacity_targets_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_capacity_targets franchise_capacity_targets_area_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_capacity_targets
    ADD CONSTRAINT franchise_capacity_targets_area_id_fkey FOREIGN KEY (area_id) REFERENCES public.franchise_territory_areas(id) ON DELETE CASCADE;


--
-- Name: franchise_capacity_targets franchise_capacity_targets_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_capacity_targets
    ADD CONSTRAINT franchise_capacity_targets_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_contact_directory franchise_contact_directory_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_contact_directory
    ADD CONSTRAINT franchise_contact_directory_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_contact_directory franchise_contact_directory_contact_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_contact_directory
    ADD CONSTRAINT franchise_contact_directory_contact_user_id_fkey FOREIGN KEY (contact_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_contact_directory franchise_contact_directory_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_contact_directory
    ADD CONSTRAINT franchise_contact_directory_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_corrective_actions franchise_corrective_actions_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_corrective_actions
    ADD CONSTRAINT franchise_corrective_actions_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_corrective_actions franchise_corrective_actions_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_corrective_actions
    ADD CONSTRAINT franchise_corrective_actions_case_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.support_conversations(id);


--
-- Name: franchise_corrective_actions franchise_corrective_actions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_corrective_actions
    ADD CONSTRAINT franchise_corrective_actions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_corrective_actions franchise_corrective_actions_remediation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_corrective_actions
    ADD CONSTRAINT franchise_corrective_actions_remediation_id_fkey FOREIGN KEY (remediation_id) REFERENCES public.franchise_remediations(id) ON DELETE SET NULL;


--
-- Name: franchise_corrective_actions franchise_corrective_actions_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_corrective_actions
    ADD CONSTRAINT franchise_corrective_actions_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_expansion_notes franchise_expansion_notes_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_expansion_notes
    ADD CONSTRAINT franchise_expansion_notes_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_expansion_notes franchise_expansion_notes_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_expansion_notes
    ADD CONSTRAINT franchise_expansion_notes_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_expansion_notes franchise_expansion_notes_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_expansion_notes
    ADD CONSTRAINT franchise_expansion_notes_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.franchise_locations(id) ON DELETE CASCADE;


--
-- Name: franchise_followup_messages franchise_followup_messages_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_followup_messages
    ADD CONSTRAINT franchise_followup_messages_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_followup_messages franchise_followup_messages_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_followup_messages
    ADD CONSTRAINT franchise_followup_messages_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_handoff_transfers franchise_handoff_transfers_action_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoff_transfers
    ADD CONSTRAINT franchise_handoff_transfers_action_id_fkey FOREIGN KEY (action_id) REFERENCES public.franchise_corrective_actions(id) ON DELETE SET NULL;


--
-- Name: franchise_handoff_transfers franchise_handoff_transfers_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoff_transfers
    ADD CONSTRAINT franchise_handoff_transfers_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_handoff_transfers franchise_handoff_transfers_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoff_transfers
    ADD CONSTRAINT franchise_handoff_transfers_case_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.support_conversations(id);


--
-- Name: franchise_handoff_transfers franchise_handoff_transfers_from_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoff_transfers
    ADD CONSTRAINT franchise_handoff_transfers_from_user_id_fkey FOREIGN KEY (from_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_handoff_transfers franchise_handoff_transfers_handoff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoff_transfers
    ADD CONSTRAINT franchise_handoff_transfers_handoff_id_fkey FOREIGN KEY (handoff_id) REFERENCES public.franchise_handoffs(id) ON DELETE CASCADE;


--
-- Name: franchise_handoff_transfers franchise_handoff_transfers_remediation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoff_transfers
    ADD CONSTRAINT franchise_handoff_transfers_remediation_id_fkey FOREIGN KEY (remediation_id) REFERENCES public.franchise_remediations(id) ON DELETE SET NULL;


--
-- Name: franchise_handoff_transfers franchise_handoff_transfers_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoff_transfers
    ADD CONSTRAINT franchise_handoff_transfers_to_user_id_fkey FOREIGN KEY (to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_handoffs franchise_handoffs_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoffs
    ADD CONSTRAINT franchise_handoffs_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_handoffs franchise_handoffs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoffs
    ADD CONSTRAINT franchise_handoffs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_handoffs franchise_handoffs_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoffs
    ADD CONSTRAINT franchise_handoffs_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_handoffs franchise_handoffs_incoming_accepted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoffs
    ADD CONSTRAINT franchise_handoffs_incoming_accepted_by_fkey FOREIGN KEY (incoming_accepted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_handoffs franchise_handoffs_incoming_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoffs
    ADD CONSTRAINT franchise_handoffs_incoming_operator_id_fkey FOREIGN KEY (incoming_operator_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_handoffs franchise_handoffs_outgoing_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoffs
    ADD CONSTRAINT franchise_handoffs_outgoing_operator_id_fkey FOREIGN KEY (outgoing_operator_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_interview_slots franchise_interview_slots_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_interview_slots
    ADD CONSTRAINT franchise_interview_slots_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_interview_slots franchise_interview_slots_booked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_interview_slots
    ADD CONSTRAINT franchise_interview_slots_booked_by_fkey FOREIGN KEY (booked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_interview_slots franchise_interview_slots_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_interview_slots
    ADD CONSTRAINT franchise_interview_slots_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_launch_plan_steps franchise_launch_plan_steps_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_launch_plan_steps
    ADD CONSTRAINT franchise_launch_plan_steps_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_launch_plan_steps franchise_launch_plan_steps_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_launch_plan_steps
    ADD CONSTRAINT franchise_launch_plan_steps_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_location_agreements franchise_location_agreements_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_agreements
    ADD CONSTRAINT franchise_location_agreements_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.franchise_agreements(id) ON DELETE CASCADE;


--
-- Name: franchise_location_agreements franchise_location_agreements_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_agreements
    ADD CONSTRAINT franchise_location_agreements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_location_agreements franchise_location_agreements_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_agreements
    ADD CONSTRAINT franchise_location_agreements_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: franchise_location_managers franchise_location_managers_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_managers
    ADD CONSTRAINT franchise_location_managers_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_location_managers franchise_location_managers_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_managers
    ADD CONSTRAINT franchise_location_managers_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_location_managers franchise_location_managers_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_managers
    ADD CONSTRAINT franchise_location_managers_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.franchise_locations(id) ON DELETE CASCADE;


--
-- Name: franchise_location_managers franchise_location_managers_manager_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_managers
    ADD CONSTRAINT franchise_location_managers_manager_user_id_fkey FOREIGN KEY (manager_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_location_milestones franchise_location_milestones_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_milestones
    ADD CONSTRAINT franchise_location_milestones_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_location_milestones franchise_location_milestones_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_milestones
    ADD CONSTRAINT franchise_location_milestones_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_location_milestones franchise_location_milestones_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_milestones
    ADD CONSTRAINT franchise_location_milestones_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_location_milestones franchise_location_milestones_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_milestones
    ADD CONSTRAINT franchise_location_milestones_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.franchise_locations(id) ON DELETE CASCADE;


--
-- Name: franchise_location_services franchise_location_services_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_services
    ADD CONSTRAINT franchise_location_services_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_location_services franchise_location_services_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_services
    ADD CONSTRAINT franchise_location_services_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.franchise_locations(id) ON DELETE CASCADE;


--
-- Name: franchise_location_services franchise_location_services_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_services
    ADD CONSTRAINT franchise_location_services_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE SET NULL;


--
-- Name: franchise_location_services franchise_location_services_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_services
    ADD CONSTRAINT franchise_location_services_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_locations franchise_locations_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_locations
    ADD CONSTRAINT franchise_locations_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_locations franchise_locations_candidate_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_locations
    ADD CONSTRAINT franchise_locations_candidate_location_id_fkey FOREIGN KEY (candidate_location_id) REFERENCES public.franchise_candidate_locations(id) ON DELETE SET NULL;


--
-- Name: franchise_locations franchise_locations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_locations
    ADD CONSTRAINT franchise_locations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_marketing_fee_accruals franchise_marketing_fee_accruals_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_marketing_fee_accruals
    ADD CONSTRAINT franchise_marketing_fee_accruals_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.franchise_agreements(id) ON DELETE CASCADE;


--
-- Name: franchise_opening_confirmations franchise_opening_confirmations_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_confirmations
    ADD CONSTRAINT franchise_opening_confirmations_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_opening_confirmations franchise_opening_confirmations_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_confirmations
    ADD CONSTRAINT franchise_opening_confirmations_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_opening_confirmations franchise_opening_confirmations_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_confirmations
    ADD CONSTRAINT franchise_opening_confirmations_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.franchise_locations(id) ON DELETE CASCADE;


--
-- Name: franchise_opening_team_members franchise_opening_team_members_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_team_members
    ADD CONSTRAINT franchise_opening_team_members_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_opening_team_members franchise_opening_team_members_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_team_members
    ADD CONSTRAINT franchise_opening_team_members_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_opening_team_members franchise_opening_team_members_helper_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_team_members
    ADD CONSTRAINT franchise_opening_team_members_helper_user_id_fkey FOREIGN KEY (helper_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_opening_team_members franchise_opening_team_members_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_team_members
    ADD CONSTRAINT franchise_opening_team_members_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.franchise_locations(id) ON DELETE CASCADE;


--
-- Name: franchise_ops_appointment_slots franchise_ops_appointment_slots_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ops_appointment_slots
    ADD CONSTRAINT franchise_ops_appointment_slots_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_ops_appointment_slots franchise_ops_appointment_slots_booked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ops_appointment_slots
    ADD CONSTRAINT franchise_ops_appointment_slots_booked_by_fkey FOREIGN KEY (booked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_ops_appointment_slots franchise_ops_appointment_slots_cancelled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ops_appointment_slots
    ADD CONSTRAINT franchise_ops_appointment_slots_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_ops_appointment_slots franchise_ops_appointment_slots_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ops_appointment_slots
    ADD CONSTRAINT franchise_ops_appointment_slots_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_ops_appointment_slots franchise_ops_appointment_slots_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ops_appointment_slots
    ADD CONSTRAINT franchise_ops_appointment_slots_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_ops_appointment_slots franchise_ops_appointment_slots_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ops_appointment_slots
    ADD CONSTRAINT franchise_ops_appointment_slots_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_readiness_reviews franchise_readiness_reviews_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_readiness_reviews
    ADD CONSTRAINT franchise_readiness_reviews_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_readiness_reviews franchise_readiness_reviews_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_readiness_reviews
    ADD CONSTRAINT franchise_readiness_reviews_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_remediations franchise_remediations_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_remediations
    ADD CONSTRAINT franchise_remediations_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_remediations franchise_remediations_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_remediations
    ADD CONSTRAINT franchise_remediations_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_remediations franchise_remediations_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_remediations
    ADD CONSTRAINT franchise_remediations_case_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.support_conversations(id);


--
-- Name: franchise_remediations franchise_remediations_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_remediations
    ADD CONSTRAINT franchise_remediations_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_responsibility_items franchise_responsibility_items_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_responsibility_items
    ADD CONSTRAINT franchise_responsibility_items_acknowledged_by_fkey FOREIGN KEY (acknowledged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_responsibility_items franchise_responsibility_items_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_responsibility_items
    ADD CONSTRAINT franchise_responsibility_items_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_royalty_failures franchise_royalty_failures_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_royalty_failures
    ADD CONSTRAINT franchise_royalty_failures_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.franchise_agreements(id) ON DELETE SET NULL;


--
-- Name: franchise_standard_acknowledgments franchise_standard_acknowledgments_standard_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standard_acknowledgments
    ADD CONSTRAINT franchise_standard_acknowledgments_standard_id_fkey FOREIGN KEY (standard_id) REFERENCES public.franchise_standards(id) ON DELETE CASCADE;


--
-- Name: franchise_standard_acknowledgments franchise_standard_acknowledgments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standard_acknowledgments
    ADD CONSTRAINT franchise_standard_acknowledgments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_standard_reminders franchise_standard_reminders_standard_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standard_reminders
    ADD CONSTRAINT franchise_standard_reminders_standard_id_fkey FOREIGN KEY (standard_id) REFERENCES public.franchise_standards(id) ON DELETE CASCADE;


--
-- Name: franchise_standard_reminders franchise_standard_reminders_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standard_reminders
    ADD CONSTRAINT franchise_standard_reminders_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_standards franchise_standards_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standards
    ADD CONSTRAINT franchise_standards_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_standards franchise_standards_curated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standards
    ADD CONSTRAINT franchise_standards_curated_by_fkey FOREIGN KEY (curated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_standards franchise_standards_guide_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standards
    ADD CONSTRAINT franchise_standards_guide_id_fkey FOREIGN KEY (guide_id) REFERENCES public.learn_guides(id) ON DELETE CASCADE;


--
-- Name: franchise_territory_areas franchise_territory_areas_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_territory_areas
    ADD CONSTRAINT franchise_territory_areas_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_territory_areas franchise_territory_areas_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_territory_areas
    ADD CONSTRAINT franchise_territory_areas_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_territory_invitations franchise_territory_invitations_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_territory_invitations
    ADD CONSTRAINT franchise_territory_invitations_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_territory_invitations franchise_territory_invitations_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_territory_invitations
    ADD CONSTRAINT franchise_territory_invitations_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_ticket_escalations franchise_ticket_escalations_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ticket_escalations
    ADD CONSTRAINT franchise_ticket_escalations_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_ticket_escalations franchise_ticket_escalations_case_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ticket_escalations
    ADD CONSTRAINT franchise_ticket_escalations_case_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.support_conversations(id);


--
-- Name: franchise_ticket_escalations franchise_ticket_escalations_escalated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ticket_escalations
    ADD CONSTRAINT franchise_ticket_escalations_escalated_by_fkey FOREIGN KEY (escalated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_training_assignments franchise_training_assignments_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_assignments
    ADD CONSTRAINT franchise_training_assignments_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_training_assignments franchise_training_assignments_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_assignments
    ADD CONSTRAINT franchise_training_assignments_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_training_assignments franchise_training_assignments_assignee_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_assignments
    ADD CONSTRAINT franchise_training_assignments_assignee_user_id_fkey FOREIGN KEY (assignee_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: franchise_training_assignments franchise_training_assignments_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_assignments
    ADD CONSTRAINT franchise_training_assignments_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.franchise_locations(id) ON DELETE CASCADE;


--
-- Name: franchise_training_assignments franchise_training_assignments_module_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_assignments
    ADD CONSTRAINT franchise_training_assignments_module_id_fkey FOREIGN KEY (module_id) REFERENCES public.restaurant_training_modules(id) ON DELETE SET NULL;


--
-- Name: franchise_training_escalations franchise_training_escalations_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_escalations
    ADD CONSTRAINT franchise_training_escalations_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.franchise_applications(id) ON DELETE CASCADE;


--
-- Name: franchise_training_escalations franchise_training_escalations_assignment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_escalations
    ADD CONSTRAINT franchise_training_escalations_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES public.franchise_training_assignments(id) ON DELETE SET NULL;


--
-- Name: franchise_training_escalations franchise_training_escalations_escalated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_escalations
    ADD CONSTRAINT franchise_training_escalations_escalated_by_fkey FOREIGN KEY (escalated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_training_escalations franchise_training_escalations_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_escalations
    ADD CONSTRAINT franchise_training_escalations_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.franchise_locations(id) ON DELETE SET NULL;


--
-- Name: franchise_training_escalations franchise_training_escalations_member_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_escalations
    ADD CONSTRAINT franchise_training_escalations_member_user_id_fkey FOREIGN KEY (member_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: franchise_training_escalations franchise_training_escalations_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_escalations
    ADD CONSTRAINT franchise_training_escalations_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: frequently_bought_together frequently_bought_together_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.frequently_bought_together
    ADD CONSTRAINT frequently_bought_together_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE CASCADE;


--
-- Name: frequently_bought_together frequently_bought_together_related_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.frequently_bought_together
    ADD CONSTRAINT frequently_bought_together_related_product_id_fkey FOREIGN KEY (related_product_id) REFERENCES public.marketplace_products(id) ON DELETE CASCADE;


--
-- Name: glossaries glossaries_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.glossaries
    ADD CONSTRAINT glossaries_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: glossaries glossaries_source_language_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.glossaries
    ADD CONSTRAINT glossaries_source_language_code_fkey FOREIGN KEY (source_language_code) REFERENCES public.languages(code) ON DELETE SET NULL;


--
-- Name: glossaries glossaries_target_language_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.glossaries
    ADD CONSTRAINT glossaries_target_language_code_fkey FOREIGN KEY (target_language_code) REFERENCES public.languages(code) ON DELETE SET NULL;


--
-- Name: glossary_terms glossary_terms_glossary_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.glossary_terms
    ADD CONSTRAINT glossary_terms_glossary_id_fkey FOREIGN KEY (glossary_id) REFERENCES public.glossaries(id) ON DELETE CASCADE;


--
-- Name: goals goals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.goals
    ADD CONSTRAINT goals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: growth_age_verification_events growth_age_verification_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_age_verification_events
    ADD CONSTRAINT growth_age_verification_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: growth_anomaly_flags growth_anomaly_flags_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_anomaly_flags
    ADD CONSTRAINT growth_anomaly_flags_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: growth_anomaly_flags growth_anomaly_flags_postal_ref_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_anomaly_flags
    ADD CONSTRAINT growth_anomaly_flags_postal_ref_fkey FOREIGN KEY (postal_ref) REFERENCES public.geo_postal_centroids(id);


--
-- Name: growth_clusters growth_clusters_anchor_postal_ref_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_clusters
    ADD CONSTRAINT growth_clusters_anchor_postal_ref_fkey FOREIGN KEY (anchor_postal_ref) REFERENCES public.geo_postal_centroids(id);


--
-- Name: growth_clusters growth_clusters_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_clusters
    ADD CONSTRAINT growth_clusters_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: growth_clusters growth_clusters_segment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_clusters
    ADD CONSTRAINT growth_clusters_segment_id_fkey FOREIGN KEY (segment_id) REFERENCES public.growth_segments(id);


--
-- Name: growth_intent_dismissals growth_intent_dismissals_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_intent_dismissals
    ADD CONSTRAINT growth_intent_dismissals_node_id_fkey FOREIGN KEY (node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: growth_intent_dismissals growth_intent_dismissals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_intent_dismissals
    ADD CONSTRAINT growth_intent_dismissals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: growth_partner_receipts growth_partner_receipts_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_partner_receipts
    ADD CONSTRAINT growth_partner_receipts_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.affiliate_partners(id);


--
-- Name: growth_segment_versions growth_segment_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_segment_versions
    ADD CONSTRAINT growth_segment_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: growth_segment_versions growth_segment_versions_segment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_segment_versions
    ADD CONSTRAINT growth_segment_versions_segment_id_fkey FOREIGN KEY (segment_id) REFERENCES public.growth_segments(id);


--
-- Name: growth_segments growth_segments_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_segments
    ADD CONSTRAINT growth_segments_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: growth_subject_eligibility growth_subject_eligibility_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_subject_eligibility
    ADD CONSTRAINT growth_subject_eligibility_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: guest_inbound_body_envelopes guest_inbound_body_envelopes_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_inbound_body_envelopes
    ADD CONSTRAINT guest_inbound_body_envelopes_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_profile_chat_inbound(id) ON DELETE CASCADE;


--
-- Name: guest_profile_chat_inbound guest_profile_chat_inbound_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_inbound
    ADD CONSTRAINT guest_profile_chat_inbound_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: guest_profile_chat_inbound guest_profile_chat_inbound_claimed_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_inbound
    ADD CONSTRAINT guest_profile_chat_inbound_claimed_conversation_id_fkey FOREIGN KEY (claimed_conversation_id) REFERENCES public.conversations(id) ON DELETE SET NULL;


--
-- Name: guest_profile_chat_inbound guest_profile_chat_inbound_claimed_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_inbound
    ADD CONSTRAINT guest_profile_chat_inbound_claimed_user_id_fkey FOREIGN KEY (claimed_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: guest_profile_chat_inbound guest_profile_chat_inbound_guest_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_inbound
    ADD CONSTRAINT guest_profile_chat_inbound_guest_id_fkey FOREIGN KEY (guest_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: guest_profile_chat_inbound guest_profile_chat_inbound_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_inbound
    ADD CONSTRAINT guest_profile_chat_inbound_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: guest_profile_chat_intakes guest_profile_chat_intakes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_intakes
    ADD CONSTRAINT guest_profile_chat_intakes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: guest_profile_chat_intakes guest_profile_chat_intakes_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_intakes
    ADD CONSTRAINT guest_profile_chat_intakes_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: guest_profile_chat_intakes guest_profile_chat_intakes_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_intakes
    ADD CONSTRAINT guest_profile_chat_intakes_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_profile_chat_inbound(id) ON DELETE CASCADE;


--
-- Name: guest_profile_chat_messages guest_profile_chat_messages_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_messages
    ADD CONSTRAINT guest_profile_chat_messages_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_profile_chat_inbound(id) ON DELETE CASCADE;


--
-- Name: guest_profile_chat_read_cursors guest_profile_chat_read_cursors_reader_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_read_cursors
    ADD CONSTRAINT guest_profile_chat_read_cursors_reader_id_fkey FOREIGN KEY (reader_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: guest_profile_chat_read_cursors guest_profile_chat_read_cursors_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_read_cursors
    ADD CONSTRAINT guest_profile_chat_read_cursors_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_profile_chat_inbound(id) ON DELETE CASCADE;


--
-- Name: guest_profile_chat_verifications guest_profile_chat_verifications_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_verifications
    ADD CONSTRAINT guest_profile_chat_verifications_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_profile_chat_inbound(id) ON DELETE CASCADE;


--
-- Name: guide_submissions guide_submissions_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guide_submissions
    ADD CONSTRAINT guide_submissions_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.users(id);


--
-- Name: guide_submissions guide_submissions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guide_submissions
    ADD CONSTRAINT guide_submissions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: guide_view_events guide_view_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guide_view_events
    ADD CONSTRAINT guide_view_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: helper_availability helper_availability_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_availability
    ADD CONSTRAINT helper_availability_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_availability_overrides helper_availability_overrides_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_availability_overrides
    ADD CONSTRAINT helper_availability_overrides_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_business_records helper_business_records_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_business_records
    ADD CONSTRAINT helper_business_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: helper_business_records helper_business_records_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_business_records
    ADD CONSTRAINT helper_business_records_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_cancellation_policies helper_cancellation_policies_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_cancellation_policies
    ADD CONSTRAINT helper_cancellation_policies_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_chat_monitoring helper_chat_monitoring_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_chat_monitoring
    ADD CONSTRAINT helper_chat_monitoring_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_chat_monitoring helper_chat_monitoring_helper_id_fkey1; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_chat_monitoring
    ADD CONSTRAINT helper_chat_monitoring_helper_id_fkey1 FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_checklist_templates helper_checklist_templates_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_checklist_templates
    ADD CONSTRAINT helper_checklist_templates_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_credential_removals helper_credential_removals_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_credential_removals
    ADD CONSTRAINT helper_credential_removals_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_credential_removals helper_credential_removals_removed_by_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_credential_removals
    ADD CONSTRAINT helper_credential_removals_removed_by_admin_id_fkey FOREIGN KEY (removed_by_admin_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: helper_faqs helper_faqs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_faqs
    ADD CONSTRAINT helper_faqs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_gallery helper_gallery_permission_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_gallery
    ADD CONSTRAINT helper_gallery_permission_request_id_fkey FOREIGN KEY (permission_request_id) REFERENCES public.helper_portfolio_requests(id) ON DELETE CASCADE;


--
-- Name: helper_gallery helper_gallery_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_gallery
    ADD CONSTRAINT helper_gallery_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_job_work helper_job_work_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_job_work
    ADD CONSTRAINT helper_job_work_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_job_work helper_job_work_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_job_work
    ADD CONSTRAINT helper_job_work_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: helper_job_work_materials helper_job_work_materials_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_job_work_materials
    ADD CONSTRAINT helper_job_work_materials_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_job_work_materials helper_job_work_materials_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_job_work_materials
    ADD CONSTRAINT helper_job_work_materials_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: helper_job_work_materials helper_job_work_materials_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_job_work_materials
    ADD CONSTRAINT helper_job_work_materials_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_material_templates helper_material_templates_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_material_templates
    ADD CONSTRAINT helper_material_templates_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_policies helper_policies_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_policies
    ADD CONSTRAINT helper_policies_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_portfolio_events helper_portfolio_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_portfolio_events
    ADD CONSTRAINT helper_portfolio_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id);


--
-- Name: helper_portfolio_events helper_portfolio_events_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_portfolio_events
    ADD CONSTRAINT helper_portfolio_events_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.helper_portfolio_requests(id) ON DELETE CASCADE;


--
-- Name: helper_portfolio_requests helper_portfolio_requests_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_portfolio_requests
    ADD CONSTRAINT helper_portfolio_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_portfolio_requests helper_portfolio_requests_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_portfolio_requests
    ADD CONSTRAINT helper_portfolio_requests_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_portfolio_requests helper_portfolio_requests_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_portfolio_requests
    ADD CONSTRAINT helper_portfolio_requests_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: helper_products helper_products_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_products
    ADD CONSTRAINT helper_products_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_profiles helper_profiles_market_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_profiles
    ADD CONSTRAINT helper_profiles_market_id_fkey FOREIGN KEY (market_id) REFERENCES public.markets(id);


--
-- Name: helper_profiles helper_profiles_primary_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_profiles
    ADD CONSTRAINT helper_profiles_primary_business_id_fkey FOREIGN KEY (primary_business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: helper_profiles helper_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_profiles
    ADD CONSTRAINT helper_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_quote_counters helper_quote_counters_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_quote_counters
    ADD CONSTRAINT helper_quote_counters_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_quote_counters helper_quote_counters_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_quote_counters
    ADD CONSTRAINT helper_quote_counters_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES public.helper_quotes(id) ON DELETE CASCADE;


--
-- Name: helper_quote_counters helper_quote_counters_result_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_quote_counters
    ADD CONSTRAINT helper_quote_counters_result_quote_id_fkey FOREIGN KEY (result_quote_id) REFERENCES public.helper_quotes(id) ON DELETE SET NULL;


--
-- Name: helper_quotes helper_quotes_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_quotes
    ADD CONSTRAINT helper_quotes_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_quotes helper_quotes_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_quotes
    ADD CONSTRAINT helper_quotes_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: helper_rebook_invites helper_rebook_invites_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_rebook_invites
    ADD CONSTRAINT helper_rebook_invites_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_rebook_invites helper_rebook_invites_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_rebook_invites
    ADD CONSTRAINT helper_rebook_invites_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_services helper_services_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_services
    ADD CONSTRAINT helper_services_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_skill_endorsements helper_skill_endorsements_endorser_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skill_endorsements
    ADD CONSTRAINT helper_skill_endorsements_endorser_id_fkey FOREIGN KEY (endorser_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_skill_endorsements helper_skill_endorsements_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skill_endorsements
    ADD CONSTRAINT helper_skill_endorsements_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_skill_endorsements helper_skill_endorsements_helper_skill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skill_endorsements
    ADD CONSTRAINT helper_skill_endorsements_helper_skill_id_fkey FOREIGN KEY (helper_skill_id) REFERENCES public.helper_skills(id) ON DELETE CASCADE;


--
-- Name: helper_skill_endorsements helper_skill_endorsements_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skill_endorsements
    ADD CONSTRAINT helper_skill_endorsements_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: helper_skills helper_skills_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skills
    ADD CONSTRAINT helper_skills_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id);


--
-- Name: helper_skills helper_skills_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skills
    ADD CONSTRAINT helper_skills_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_work_updates helper_work_updates_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_work_updates
    ADD CONSTRAINT helper_work_updates_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: helper_work_updates helper_work_updates_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_work_updates
    ADD CONSTRAINT helper_work_updates_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: home_tasks home_tasks_home_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.home_tasks
    ADD CONSTRAINT home_tasks_home_id_fkey FOREIGN KEY (home_id) REFERENCES public.user_homes(id) ON DELETE SET NULL;


--
-- Name: home_tasks home_tasks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.home_tasks
    ADD CONSTRAINT home_tasks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: home_tasks home_tasks_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.home_tasks
    ADD CONSTRAINT home_tasks_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.user_vehicles(id) ON DELETE SET NULL;


--
-- Name: household_contacts household_contacts_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_contacts
    ADD CONSTRAINT household_contacts_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: household_delegation_activity household_delegation_activity_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_delegation_activity
    ADD CONSTRAINT household_delegation_activity_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: household_delegation_activity household_delegation_activity_delegation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_delegation_activity
    ADD CONSTRAINT household_delegation_activity_delegation_id_fkey FOREIGN KEY (delegation_id) REFERENCES public.household_delegations(id) ON DELETE CASCADE;


--
-- Name: household_delegations household_delegations_delegate_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_delegations
    ADD CONSTRAINT household_delegations_delegate_user_id_fkey FOREIGN KEY (delegate_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: household_delegations household_delegations_handoff_from_delegation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_delegations
    ADD CONSTRAINT household_delegations_handoff_from_delegation_id_fkey FOREIGN KEY (handoff_from_delegation_id) REFERENCES public.household_delegations(id) ON DELETE SET NULL;


--
-- Name: household_delegations household_delegations_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_delegations
    ADD CONSTRAINT household_delegations_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: household_documents household_documents_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_documents
    ADD CONSTRAINT household_documents_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE SET NULL;


--
-- Name: household_documents household_documents_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_documents
    ADD CONSTRAINT household_documents_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: household_documents household_documents_forwarded_from_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_documents
    ADD CONSTRAINT household_documents_forwarded_from_fkey FOREIGN KEY (forwarded_from) REFERENCES public.household_documents(id) ON DELETE SET NULL;


--
-- Name: household_documents household_documents_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_documents
    ADD CONSTRAINT household_documents_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: household_spending_approvals household_spending_approvals_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_spending_approvals
    ADD CONSTRAINT household_spending_approvals_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE SET NULL;


--
-- Name: household_spending_approvals household_spending_approvals_consumed_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_spending_approvals
    ADD CONSTRAINT household_spending_approvals_consumed_booking_id_fkey FOREIGN KEY (consumed_booking_id) REFERENCES public.booking_requests(id) ON DELETE SET NULL;


--
-- Name: household_spending_approvals household_spending_approvals_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_spending_approvals
    ADD CONSTRAINT household_spending_approvals_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: household_spending_approvals household_spending_approvals_delegation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_spending_approvals
    ADD CONSTRAINT household_spending_approvals_delegation_id_fkey FOREIGN KEY (delegation_id) REFERENCES public.household_delegations(id) ON DELETE SET NULL;


--
-- Name: household_spending_approvals household_spending_approvals_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_spending_approvals
    ADD CONSTRAINT household_spending_approvals_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: household_spending_approvals household_spending_approvals_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_spending_approvals
    ADD CONSTRAINT household_spending_approvals_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: household_tasks household_tasks_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_tasks
    ADD CONSTRAINT household_tasks_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: household_tasks household_tasks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_tasks
    ADD CONSTRAINT household_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: household_tasks household_tasks_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_tasks
    ADD CONSTRAINT household_tasks_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: household_tasks household_tasks_vehicle_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_tasks
    ADD CONSTRAINT household_tasks_vehicle_id_fkey FOREIGN KEY (vehicle_id) REFERENCES public.user_vehicles(id) ON DELETE SET NULL;


--
-- Name: household_templates household_templates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_templates
    ADD CONSTRAINT household_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: household_templates household_templates_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_templates
    ADD CONSTRAINT household_templates_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: household_visit_preps household_visit_preps_assigned_delegate_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_visit_preps
    ADD CONSTRAINT household_visit_preps_assigned_delegate_user_id_fkey FOREIGN KEY (assigned_delegate_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: household_visit_preps household_visit_preps_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_visit_preps
    ADD CONSTRAINT household_visit_preps_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: household_visit_preps household_visit_preps_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_visit_preps
    ADD CONSTRAINT household_visit_preps_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: household_visit_preps household_visit_preps_readiness_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_visit_preps
    ADD CONSTRAINT household_visit_preps_readiness_confirmed_by_fkey FOREIGN KEY (readiness_confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: identity_verifications identity_verifications_person_public_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.identity_verifications
    ADD CONSTRAINT identity_verifications_person_public_id_fkey FOREIGN KEY (person_public_id) REFERENCES public.entity_ids(public_id);


--
-- Name: identity_verifications identity_verifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.identity_verifications
    ADD CONSTRAINT identity_verifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: incident_log incident_log_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_log
    ADD CONSTRAINT incident_log_acknowledged_by_fkey FOREIGN KEY (acknowledged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: incident_log incident_log_commander_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_log
    ADD CONSTRAINT incident_log_commander_id_fkey FOREIGN KEY (commander_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: incident_log incident_log_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_log
    ADD CONSTRAINT incident_log_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: incident_notes incident_notes_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_notes
    ADD CONSTRAINT incident_notes_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: incident_notes incident_notes_incident_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_notes
    ADD CONSTRAINT incident_notes_incident_id_fkey FOREIGN KEY (incident_id) REFERENCES public.incident_log(id) ON DELETE CASCADE;


--
-- Name: instant_payouts instant_payouts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.instant_payouts
    ADD CONSTRAINT instant_payouts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: intro_requests intro_requests_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.intro_requests
    ADD CONSTRAINT intro_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: intro_requests intro_requests_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.intro_requests
    ADD CONSTRAINT intro_requests_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: inventory_allocations inventory_allocations_buyer_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_allocations
    ADD CONSTRAINT inventory_allocations_buyer_business_id_fkey FOREIGN KEY (buyer_business_id) REFERENCES public.businesses(id);


--
-- Name: inventory_allocations inventory_allocations_buyer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_allocations
    ADD CONSTRAINT inventory_allocations_buyer_user_id_fkey FOREIGN KEY (buyer_user_id) REFERENCES public.users(id);


--
-- Name: inventory_allocations inventory_allocations_inventory_receipt_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_allocations
    ADD CONSTRAINT inventory_allocations_inventory_receipt_id_fkey FOREIGN KEY (inventory_receipt_id) REFERENCES public.inventory_receipts(id);


--
-- Name: inventory_allocations inventory_allocations_participant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_allocations
    ADD CONSTRAINT inventory_allocations_participant_id_fkey FOREIGN KEY (participant_id) REFERENCES public.pooled_order_participants(id);


--
-- Name: inventory_allocations inventory_allocations_pooled_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_allocations
    ADD CONSTRAINT inventory_allocations_pooled_order_id_fkey FOREIGN KEY (pooled_order_id) REFERENCES public.pooled_orders(id);


--
-- Name: inventory_allocations inventory_allocations_released_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_allocations
    ADD CONSTRAINT inventory_allocations_released_by_fkey FOREIGN KEY (released_by) REFERENCES public.users(id);


--
-- Name: inventory_receipts inventory_receipts_pooled_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_receipts
    ADD CONSTRAINT inventory_receipts_pooled_order_id_fkey FOREIGN KEY (pooled_order_id) REFERENCES public.pooled_orders(id);


--
-- Name: inventory_receipts inventory_receipts_purchase_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_receipts
    ADD CONSTRAINT inventory_receipts_purchase_order_id_fkey FOREIGN KEY (purchase_order_id) REFERENCES public.purchase_orders(id);


--
-- Name: inventory_receipts inventory_receipts_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_receipts
    ADD CONSTRAINT inventory_receipts_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.users(id);


--
-- Name: inventory_receipts inventory_receipts_shipment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_receipts
    ADD CONSTRAINT inventory_receipts_shipment_id_fkey FOREIGN KEY (shipment_id) REFERENCES public.shipment_records(id);


--
-- Name: inventory_receipts inventory_receipts_warehouse_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_receipts
    ADD CONSTRAINT inventory_receipts_warehouse_id_fkey FOREIGN KEY (warehouse_id) REFERENCES public.warehouses(id);


--
-- Name: investigation_access_grants investigation_access_grants_approver_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investigation_access_grants
    ADD CONSTRAINT investigation_access_grants_approver_admin_id_fkey FOREIGN KEY (approver_admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: investigation_access_grants investigation_access_grants_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investigation_access_grants
    ADD CONSTRAINT investigation_access_grants_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investigation_access_grants investigation_access_grants_requester_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investigation_access_grants
    ADD CONSTRAINT investigation_access_grants_requester_admin_id_fkey FOREIGN KEY (requester_admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: investigation_access_grants investigation_access_grants_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investigation_access_grants
    ADD CONSTRAINT investigation_access_grants_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_agreement_versions investment_agreement_versions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_agreement_versions
    ADD CONSTRAINT investment_agreement_versions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_agreement_versions investment_agreement_versions_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_agreement_versions
    ADD CONSTRAINT investment_agreement_versions_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE CASCADE;


--
-- Name: investment_amendments investment_amendments_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_amendments
    ADD CONSTRAINT investment_amendments_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_amendments investment_amendments_new_agreement_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_amendments
    ADD CONSTRAINT investment_amendments_new_agreement_version_id_fkey FOREIGN KEY (new_agreement_version_id) REFERENCES public.investment_agreement_versions(id) ON DELETE RESTRICT;


--
-- Name: investment_amendments investment_amendments_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_amendments
    ADD CONSTRAINT investment_amendments_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_amendments investment_amendments_previous_agreement_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_amendments
    ADD CONSTRAINT investment_amendments_previous_agreement_version_id_fkey FOREIGN KEY (previous_agreement_version_id) REFERENCES public.investment_agreement_versions(id) ON DELETE RESTRICT;


--
-- Name: investment_amendments investment_amendments_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_amendments
    ADD CONSTRAINT investment_amendments_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_closing_approvals investment_closing_approvals_approver_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_closing_approvals
    ADD CONSTRAINT investment_closing_approvals_approver_user_id_fkey FOREIGN KEY (approver_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_closing_approvals investment_closing_approvals_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_closing_approvals
    ADD CONSTRAINT investment_closing_approvals_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE CASCADE;


--
-- Name: investment_commitment_lots investment_commitment_lots_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitment_lots
    ADD CONSTRAINT investment_commitment_lots_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.investment_commitments(id) ON DELETE CASCADE;


--
-- Name: investment_commitment_lots investment_commitment_lots_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitment_lots
    ADD CONSTRAINT investment_commitment_lots_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.oxsteed_credit_balance_lots(id) ON DELETE RESTRICT;


--
-- Name: investment_commitments investment_commitments_agreement_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitments
    ADD CONSTRAINT investment_commitments_agreement_version_id_fkey FOREIGN KEY (agreement_version_id) REFERENCES public.investment_agreement_versions(id) ON DELETE RESTRICT;


--
-- Name: investment_commitments investment_commitments_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitments
    ADD CONSTRAINT investment_commitments_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.investment_participation_applications(id) ON DELETE RESTRICT;


--
-- Name: investment_commitments investment_commitments_credit_reservation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitments
    ADD CONSTRAINT investment_commitments_credit_reservation_id_fkey FOREIGN KEY (credit_reservation_id) REFERENCES public.oxsteed_credit_reservations(id) ON DELETE RESTRICT;


--
-- Name: investment_commitments investment_commitments_journal_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitments
    ADD CONSTRAINT investment_commitments_journal_transaction_id_fkey FOREIGN KEY (journal_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: investment_commitments investment_commitments_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitments
    ADD CONSTRAINT investment_commitments_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_commitments investment_commitments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitments
    ADD CONSTRAINT investment_commitments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_distributions investment_distributions_journal_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_distributions
    ADD CONSTRAINT investment_distributions_journal_transaction_id_fkey FOREIGN KEY (journal_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE RESTRICT;


--
-- Name: investment_distributions investment_distributions_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_distributions
    ADD CONSTRAINT investment_distributions_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.oxsteed_credit_balance_lots(id) ON DELETE RESTRICT;


--
-- Name: investment_distributions investment_distributions_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_distributions
    ADD CONSTRAINT investment_distributions_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_distributions investment_distributions_position_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_distributions
    ADD CONSTRAINT investment_distributions_position_id_fkey FOREIGN KEY (position_id) REFERENCES public.investment_positions(id) ON DELETE RESTRICT;


--
-- Name: investment_distributions investment_distributions_settlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_distributions
    ADD CONSTRAINT investment_distributions_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES public.investment_settlements(id) ON DELETE RESTRICT;


--
-- Name: investment_distributions investment_distributions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_distributions
    ADD CONSTRAINT investment_distributions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_documents investment_documents_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_documents
    ADD CONSTRAINT investment_documents_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_documents investment_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_documents
    ADD CONSTRAINT investment_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_ledger_entries investment_ledger_entries_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_ledger_entries
    ADD CONSTRAINT investment_ledger_entries_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.investment_commitments(id) ON DELETE RESTRICT;


--
-- Name: investment_ledger_entries investment_ledger_entries_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_ledger_entries
    ADD CONSTRAINT investment_ledger_entries_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_ledger_entries investment_ledger_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_ledger_entries
    ADD CONSTRAINT investment_ledger_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_opportunities investment_opportunities_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunities
    ADD CONSTRAINT investment_opportunities_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE RESTRICT;


--
-- Name: investment_opportunities investment_opportunities_closing_conditions_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunities
    ADD CONSTRAINT investment_opportunities_closing_conditions_approved_by_fkey FOREIGN KEY (closing_conditions_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_opportunities investment_opportunities_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunities
    ADD CONSTRAINT investment_opportunities_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_opportunities investment_opportunities_current_agreement_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunities
    ADD CONSTRAINT investment_opportunities_current_agreement_fk FOREIGN KEY (current_agreement_version_id) REFERENCES public.investment_agreement_versions(id) ON DELETE RESTRICT;


--
-- Name: investment_opportunities investment_opportunities_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunities
    ADD CONSTRAINT investment_opportunities_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_opportunity_questions investment_opportunity_questions_answered_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunity_questions
    ADD CONSTRAINT investment_opportunity_questions_answered_by_fkey FOREIGN KEY (answered_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_opportunity_questions investment_opportunity_questions_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunity_questions
    ADD CONSTRAINT investment_opportunity_questions_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_opportunity_questions investment_opportunity_questions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunity_questions
    ADD CONSTRAINT investment_opportunity_questions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_opportunity_updates investment_opportunity_updates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunity_updates
    ADD CONSTRAINT investment_opportunity_updates_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_opportunity_updates investment_opportunity_updates_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunity_updates
    ADD CONSTRAINT investment_opportunity_updates_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_participation_applications investment_participation_applications_agreement_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_participation_applications
    ADD CONSTRAINT investment_participation_applications_agreement_version_id_fkey FOREIGN KEY (agreement_version_id) REFERENCES public.investment_agreement_versions(id) ON DELETE RESTRICT;


--
-- Name: investment_participation_applications investment_participation_applications_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_participation_applications
    ADD CONSTRAINT investment_participation_applications_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_participation_applications investment_participation_applications_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_participation_applications
    ADD CONSTRAINT investment_participation_applications_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_participation_applications investment_participation_applications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_participation_applications
    ADD CONSTRAINT investment_participation_applications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_positions investment_positions_agreement_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_positions
    ADD CONSTRAINT investment_positions_agreement_version_id_fkey FOREIGN KEY (agreement_version_id) REFERENCES public.investment_agreement_versions(id) ON DELETE RESTRICT;


--
-- Name: investment_positions investment_positions_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_positions
    ADD CONSTRAINT investment_positions_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.investment_commitments(id) ON DELETE RESTRICT;


--
-- Name: investment_positions investment_positions_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_positions
    ADD CONSTRAINT investment_positions_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_positions investment_positions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_positions
    ADD CONSTRAINT investment_positions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investment_proceeds investment_proceeds_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_proceeds
    ADD CONSTRAINT investment_proceeds_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investment_proceeds investment_proceeds_released_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_proceeds
    ADD CONSTRAINT investment_proceeds_released_by_fkey FOREIGN KEY (released_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_proceeds investment_proceeds_settlement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_proceeds
    ADD CONSTRAINT investment_proceeds_settlement_id_fkey FOREIGN KEY (settlement_id) REFERENCES public.investment_settlements(id) ON DELETE RESTRICT;


--
-- Name: investment_settlements investment_settlements_commitment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_settlements
    ADD CONSTRAINT investment_settlements_commitment_id_fkey FOREIGN KEY (commitment_id) REFERENCES public.investment_commitments(id) ON DELETE RESTRICT;


--
-- Name: investment_settlements investment_settlements_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_settlements
    ADD CONSTRAINT investment_settlements_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investment_settlements investment_settlements_opportunity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_settlements
    ADD CONSTRAINT investment_settlements_opportunity_id_fkey FOREIGN KEY (opportunity_id) REFERENCES public.investment_opportunities(id) ON DELETE RESTRICT;


--
-- Name: investor_admissions investor_admissions_invitation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_admissions
    ADD CONSTRAINT investor_admissions_invitation_id_fkey FOREIGN KEY (invitation_id) REFERENCES public.investor_invitations(id) ON DELETE RESTRICT;


--
-- Name: investor_admissions investor_admissions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_admissions
    ADD CONSTRAINT investor_admissions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investor_invitations investor_invitations_accepted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_invitations
    ADD CONSTRAINT investor_invitations_accepted_by_user_id_fkey FOREIGN KEY (accepted_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investor_invitations investor_invitations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_invitations
    ADD CONSTRAINT investor_invitations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: investor_invitations investor_invitations_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_invitations
    ADD CONSTRAINT investor_invitations_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: investor_reporting_audience_events investor_reporting_audience_events_decision_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_reporting_audience_events
    ADD CONSTRAINT investor_reporting_audience_events_decision_id_fkey FOREIGN KEY (decision_id) REFERENCES public.access_request_decisions(id) ON DELETE SET NULL;


--
-- Name: investor_reporting_audience_events investor_reporting_audience_events_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_reporting_audience_events
    ADD CONSTRAINT investor_reporting_audience_events_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES public.access_grants(id) ON DELETE CASCADE;


--
-- Name: investor_reporting_audience_events investor_reporting_audience_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_reporting_audience_events
    ADD CONSTRAINT investor_reporting_audience_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: investor_reporting_audiences investor_reporting_audiences_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_reporting_audiences
    ADD CONSTRAINT investor_reporting_audiences_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES public.access_grants(id) ON DELETE CASCADE;


--
-- Name: investor_reporting_audiences investor_reporting_audiences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_reporting_audiences
    ADD CONSTRAINT investor_reporting_audiences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: invoice_audit_log invoice_audit_log_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_audit_log
    ADD CONSTRAINT invoice_audit_log_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.tool_rental_invoices(id);


--
-- Name: invoice_delivery_log invoice_delivery_log_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_delivery_log
    ADD CONSTRAINT invoice_delivery_log_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.tool_rental_invoices(id) ON DELETE CASCADE;


--
-- Name: invoice_idempotency_log invoice_idempotency_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_idempotency_log
    ADD CONSTRAINT invoice_idempotency_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_change_requests job_change_requests_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_change_requests
    ADD CONSTRAINT job_change_requests_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.work_agreements(id) ON DELETE SET NULL;


--
-- Name: job_change_requests job_change_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_change_requests
    ADD CONSTRAINT job_change_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: job_change_requests job_change_requests_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_change_requests
    ADD CONSTRAINT job_change_requests_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_change_requests job_change_requests_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_change_requests
    ADD CONSTRAINT job_change_requests_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.job_change_requests(id) ON DELETE SET NULL;


--
-- Name: job_change_requests job_change_requests_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_change_requests
    ADD CONSTRAINT job_change_requests_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_checklist_items job_checklist_items_conversation_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_checklist_items
    ADD CONSTRAINT job_checklist_items_conversation_fk FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE CASCADE;


--
-- Name: job_checklist_items job_checklist_items_created_by_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_checklist_items
    ADD CONSTRAINT job_checklist_items_created_by_fk FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: job_checklist_items job_checklist_items_job_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_checklist_items
    ADD CONSTRAINT job_checklist_items_job_fk FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_creation_requests job_creation_requests_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_creation_requests
    ADD CONSTRAINT job_creation_requests_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_creation_requests job_creation_requests_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_creation_requests
    ADD CONSTRAINT job_creation_requests_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: job_credit_payments job_credit_payments_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_credit_payments
    ADD CONSTRAINT job_credit_payments_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: job_credit_payments job_credit_payments_fx_quote_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_credit_payments
    ADD CONSTRAINT job_credit_payments_fx_quote_id_fkey FOREIGN KEY (fx_quote_id) REFERENCES public.payment_fx_quotes(id) ON DELETE SET NULL;


--
-- Name: job_credit_payments job_credit_payments_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_credit_payments
    ADD CONSTRAINT job_credit_payments_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: job_credit_payments job_credit_payments_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_credit_payments
    ADD CONSTRAINT job_credit_payments_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE RESTRICT;


--
-- Name: job_drafts job_drafts_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_drafts
    ADD CONSTRAINT job_drafts_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_exceptions job_exceptions_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_exceptions
    ADD CONSTRAINT job_exceptions_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_exceptions job_exceptions_raised_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_exceptions
    ADD CONSTRAINT job_exceptions_raised_by_fkey FOREIGN KEY (raised_by) REFERENCES public.users(id);


--
-- Name: job_exceptions job_exceptions_routed_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_exceptions
    ADD CONSTRAINT job_exceptions_routed_to_fkey FOREIGN KEY (routed_to) REFERENCES public.users(id);


--
-- Name: job_handbacks job_handbacks_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_handbacks
    ADD CONSTRAINT job_handbacks_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_handbacks job_handbacks_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_handbacks
    ADD CONSTRAINT job_handbacks_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_matches job_matches_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_matches
    ADD CONSTRAINT job_matches_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_matches job_matches_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_matches
    ADD CONSTRAINT job_matches_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_no_show_reports job_no_show_reports_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_no_show_reports
    ADD CONSTRAINT job_no_show_reports_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: job_no_show_reports job_no_show_reports_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_no_show_reports
    ADD CONSTRAINT job_no_show_reports_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_no_show_reports job_no_show_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_no_show_reports
    ADD CONSTRAINT job_no_show_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_no_show_reports job_no_show_reports_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_no_show_reports
    ADD CONSTRAINT job_no_show_reports_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_payment_reauthorizations job_payment_reauthorizations_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_payment_reauthorizations
    ADD CONSTRAINT job_payment_reauthorizations_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_payment_reauthorizations job_payment_reauthorizations_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_payment_reauthorizations
    ADD CONSTRAINT job_payment_reauthorizations_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE SET NULL;


--
-- Name: job_payment_reauthorizations job_payment_reauthorizations_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_payment_reauthorizations
    ADD CONSTRAINT job_payment_reauthorizations_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: job_rail_switch_requests job_rail_switch_requests_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_rail_switch_requests
    ADD CONSTRAINT job_rail_switch_requests_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_rail_switch_requests job_rail_switch_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_rail_switch_requests
    ADD CONSTRAINT job_rail_switch_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_rail_switch_requests job_rail_switch_requests_responded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_rail_switch_requests
    ADD CONSTRAINT job_rail_switch_requests_responded_by_fkey FOREIGN KEY (responded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: job_reschedule_proposals job_reschedule_proposals_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_reschedule_proposals
    ADD CONSTRAINT job_reschedule_proposals_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: job_reschedule_proposals job_reschedule_proposals_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_reschedule_proposals
    ADD CONSTRAINT job_reschedule_proposals_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: job_reschedule_proposals job_reschedule_proposals_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_reschedule_proposals
    ADD CONSTRAINT job_reschedule_proposals_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_tips job_tips_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_tips
    ADD CONSTRAINT job_tips_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: job_tips job_tips_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_tips
    ADD CONSTRAINT job_tips_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: job_tips job_tips_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_tips
    ADD CONSTRAINT job_tips_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE RESTRICT;


--
-- Name: job_user_reports job_user_reports_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_user_reports
    ADD CONSTRAINT job_user_reports_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.conversations(id) ON DELETE SET NULL;


--
-- Name: job_user_reports job_user_reports_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_user_reports
    ADD CONSTRAINT job_user_reports_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: job_user_reports job_user_reports_reported_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_user_reports
    ADD CONSTRAINT job_user_reports_reported_user_id_fkey FOREIGN KEY (reported_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_user_reports job_user_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_user_reports
    ADD CONSTRAINT job_user_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: job_user_reports job_user_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_user_reports
    ADD CONSTRAINT job_user_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_address_revealed_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_address_revealed_to_fkey FOREIGN KEY (address_revealed_to) REFERENCES public.users(id);


--
-- Name: jobs jobs_assigned_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_assigned_helper_id_fkey FOREIGN KEY (assigned_helper_id) REFERENCES public.users(id);


--
-- Name: jobs jobs_broker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_broker_id_fkey FOREIGN KEY (broker_id) REFERENCES public.users(id);


--
-- Name: jobs jobs_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.categories(id);


--
-- Name: jobs jobs_change_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_change_requested_by_fkey FOREIGN KEY (change_requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: jobs jobs_completion_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_completion_confirmed_by_fkey FOREIGN KEY (completion_confirmed_by) REFERENCES public.users(id);


--
-- Name: jobs jobs_completion_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_completion_requested_by_fkey FOREIGN KEY (completion_requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_dispute_filed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_dispute_filed_by_fkey FOREIGN KEY (dispute_filed_by) REFERENCES public.users(id);


--
-- Name: jobs jobs_dispute_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_dispute_resolved_by_fkey FOREIGN KEY (dispute_resolved_by) REFERENCES public.users(id);


--
-- Name: jobs jobs_held_for_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_held_for_helper_id_fkey FOREIGN KEY (held_for_helper_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_market_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_market_id_fkey FOREIGN KEY (market_id) REFERENCES public.markets(id);


--
-- Name: jobs jobs_no_show_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_no_show_by_fkey FOREIGN KEY (no_show_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_no_show_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_no_show_subject_id_fkey FOREIGN KEY (no_show_subject_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_parent_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_parent_job_id_fkey FOREIGN KEY (parent_job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_planned_need_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_planned_need_id_fkey FOREIGN KEY (planned_need_id) REFERENCES public.planned_needs(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_preferred_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_preferred_helper_id_fkey FOREIGN KEY (preferred_helper_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_property_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_property_id_fkey FOREIGN KEY (property_id) REFERENCES public.properties(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_site_contact_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_site_contact_user_id_fkey FOREIGN KEY (site_contact_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: jobs jobs_source_booking_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_source_booking_request_id_fkey FOREIGN KEY (source_booking_request_id) REFERENCES public.booking_requests(id) ON DELETE SET NULL;


--
-- Name: knowledge_base_articles knowledge_base_articles_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_articles
    ADD CONSTRAINT knowledge_base_articles_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: knowledge_base_articles knowledge_base_articles_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_articles
    ADD CONSTRAINT knowledge_base_articles_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: knowledge_base_articles knowledge_base_articles_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_articles
    ADD CONSTRAINT knowledge_base_articles_category_id_fkey FOREIGN KEY (category_id) REFERENCES public.knowledge_base_categories(id) ON DELETE SET NULL;


--
-- Name: knowledge_base_categories knowledge_base_categories_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_categories
    ADD CONSTRAINT knowledge_base_categories_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: knowledge_base_feedback knowledge_base_feedback_article_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_feedback
    ADD CONSTRAINT knowledge_base_feedback_article_id_fkey FOREIGN KEY (article_id) REFERENCES public.knowledge_base_articles(id) ON DELETE CASCADE;


--
-- Name: knowledge_base_feedback knowledge_base_feedback_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_feedback
    ADD CONSTRAINT knowledge_base_feedback_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: knowledge_base_search_index knowledge_base_search_index_article_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_search_index
    ADD CONSTRAINT knowledge_base_search_index_article_id_fkey FOREIGN KEY (article_id) REFERENCES public.knowledge_base_articles(id) ON DELETE CASCADE;


--
-- Name: knowledge_base_search_index knowledge_base_search_index_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_search_index
    ADD CONSTRAINT knowledge_base_search_index_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: languages languages_fallback_language_code_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.languages
    ADD CONSTRAINT languages_fallback_language_code_fkey FOREIGN KEY (fallback_language_code) REFERENCES public.languages(code) ON DELETE SET NULL;


--
-- Name: le_alert_acks le_alert_acks_alert_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_alert_acks
    ADD CONSTRAINT le_alert_acks_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES public.le_emergency_alerts(id);


--
-- Name: le_alert_acks le_alert_acks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_alert_acks
    ADD CONSTRAINT le_alert_acks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_appointments le_appointments_consent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_appointments
    ADD CONSTRAINT le_appointments_consent_id_fkey FOREIGN KEY (consent_id) REFERENCES public.le_consent_records(id);


--
-- Name: le_appointments le_appointments_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_appointments
    ADD CONSTRAINT le_appointments_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_appointments le_appointments_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_appointments
    ADD CONSTRAINT le_appointments_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_appointments le_appointments_slot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_appointments
    ADD CONSTRAINT le_appointments_slot_id_fkey FOREIGN KEY (slot_id) REFERENCES public.le_capacity_slots(id);


--
-- Name: le_appointments le_appointments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_appointments
    ADD CONSTRAINT le_appointments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_audit_events le_audit_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_audit_events
    ADD CONSTRAINT le_audit_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: le_capacity_slots le_capacity_slots_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_capacity_slots
    ADD CONSTRAINT le_capacity_slots_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_care_plans le_care_plans_charge_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_care_plans
    ADD CONSTRAINT le_care_plans_charge_id_fkey FOREIGN KEY (charge_id) REFERENCES public.le_charges(id);


--
-- Name: le_care_plans le_care_plans_consent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_care_plans
    ADD CONSTRAINT le_care_plans_consent_id_fkey FOREIGN KEY (consent_id) REFERENCES public.le_consent_records(id);


--
-- Name: le_care_plans le_care_plans_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_care_plans
    ADD CONSTRAINT le_care_plans_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_care_plans le_care_plans_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_care_plans
    ADD CONSTRAINT le_care_plans_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_care_plans le_care_plans_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_care_plans
    ADD CONSTRAINT le_care_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_charges le_charges_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.le_appointments(id);


--
-- Name: le_charges le_charges_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_charges le_charges_meter_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_meter_account_id_fkey FOREIGN KEY (meter_account_id) REFERENCES public.le_meter_accounts(id);


--
-- Name: le_charges le_charges_milestone_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_milestone_id_fkey FOREIGN KEY (milestone_id) REFERENCES public.le_contract_milestones(id);


--
-- Name: le_charges le_charges_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_charges le_charges_savings_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_savings_plan_id_fkey FOREIGN KEY (savings_plan_id) REFERENCES public.le_savings_plans(id);


--
-- Name: le_charges le_charges_settled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_settled_by_fkey FOREIGN KEY (settled_by) REFERENCES public.users(id);


--
-- Name: le_charges le_charges_subsidy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_subsidy_id_fkey FOREIGN KEY (subsidy_id) REFERENCES public.le_subsidies(id);


--
-- Name: le_charges le_charges_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_consent_records le_consent_records_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_consent_records
    ADD CONSTRAINT le_consent_records_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_consent_records le_consent_records_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_consent_records
    ADD CONSTRAINT le_consent_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_contract_milestones le_contract_milestones_charge_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_contract_milestones
    ADD CONSTRAINT le_contract_milestones_charge_id_fkey FOREIGN KEY (charge_id) REFERENCES public.le_charges(id);


--
-- Name: le_contract_milestones le_contract_milestones_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_contract_milestones
    ADD CONSTRAINT le_contract_milestones_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_contract_milestones le_contract_milestones_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_contract_milestones
    ADD CONSTRAINT le_contract_milestones_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_contract_milestones le_contract_milestones_subsidy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_contract_milestones
    ADD CONSTRAINT le_contract_milestones_subsidy_id_fkey FOREIGN KEY (subsidy_id) REFERENCES public.le_subsidies(id);


--
-- Name: le_contract_milestones le_contract_milestones_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_contract_milestones
    ADD CONSTRAINT le_contract_milestones_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_document_shares le_document_shares_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_document_shares
    ADD CONSTRAINT le_document_shares_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.le_documents(id);


--
-- Name: le_document_shares le_document_shares_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_document_shares
    ADD CONSTRAINT le_document_shares_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_document_shares le_document_shares_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_document_shares
    ADD CONSTRAINT le_document_shares_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_documents le_documents_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_documents
    ADD CONSTRAINT le_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_emergency_alerts le_emergency_alerts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_emergency_alerts
    ADD CONSTRAINT le_emergency_alerts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: le_emergency_alerts le_emergency_alerts_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_emergency_alerts
    ADD CONSTRAINT le_emergency_alerts_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_emergency_alerts le_emergency_alerts_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_emergency_alerts
    ADD CONSTRAINT le_emergency_alerts_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.le_operators(id);


--
-- Name: le_emergency_alerts le_emergency_alerts_town_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_emergency_alerts
    ADD CONSTRAINT le_emergency_alerts_town_id_fkey FOREIGN KEY (town_id) REFERENCES public.le_towns(id);


--
-- Name: le_facilities le_facilities_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_facilities
    ADD CONSTRAINT le_facilities_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: le_facilities le_facilities_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_facilities
    ADD CONSTRAINT le_facilities_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.le_operators(id);


--
-- Name: le_facilities le_facilities_town_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_facilities
    ADD CONSTRAINT le_facilities_town_id_fkey FOREIGN KEY (town_id) REFERENCES public.le_towns(id);


--
-- Name: le_inventory_lots le_inventory_lots_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_inventory_lots
    ADD CONSTRAINT le_inventory_lots_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_inventory_lots le_inventory_lots_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_inventory_lots
    ADD CONSTRAINT le_inventory_lots_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.users(id);


--
-- Name: le_inventory_lots le_inventory_lots_stock_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_inventory_lots
    ADD CONSTRAINT le_inventory_lots_stock_item_id_fkey FOREIGN KEY (stock_item_id) REFERENCES public.le_stock_items(id);


--
-- Name: le_lot_allocations le_lot_allocations_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_lot_allocations
    ADD CONSTRAINT le_lot_allocations_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.le_appointments(id);


--
-- Name: le_lot_allocations le_lot_allocations_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_lot_allocations
    ADD CONSTRAINT le_lot_allocations_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.le_inventory_lots(id);


--
-- Name: le_market_prices le_market_prices_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_market_prices
    ADD CONSTRAINT le_market_prices_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: le_market_prices le_market_prices_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_market_prices
    ADD CONSTRAINT le_market_prices_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_market_prices le_market_prices_town_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_market_prices
    ADD CONSTRAINT le_market_prices_town_id_fkey FOREIGN KEY (town_id) REFERENCES public.le_towns(id);


--
-- Name: le_meter_accounts le_meter_accounts_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_meter_accounts
    ADD CONSTRAINT le_meter_accounts_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_meter_accounts le_meter_accounts_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_meter_accounts
    ADD CONSTRAINT le_meter_accounts_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_meter_accounts le_meter_accounts_subsidy_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_meter_accounts
    ADD CONSTRAINT le_meter_accounts_subsidy_id_fkey FOREIGN KEY (subsidy_id) REFERENCES public.le_subsidies(id);


--
-- Name: le_meter_accounts le_meter_accounts_tariff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_meter_accounts
    ADD CONSTRAINT le_meter_accounts_tariff_id_fkey FOREIGN KEY (tariff_id) REFERENCES public.le_tariffs(id);


--
-- Name: le_meter_accounts le_meter_accounts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_meter_accounts
    ADD CONSTRAINT le_meter_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_notification_outbox le_notification_outbox_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_notification_outbox
    ADD CONSTRAINT le_notification_outbox_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id);


--
-- Name: le_offline_submissions le_offline_submissions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_offline_submissions
    ADD CONSTRAINT le_offline_submissions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_operators le_operators_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_operators
    ADD CONSTRAINT le_operators_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: le_operators le_operators_town_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_operators
    ADD CONSTRAINT le_operators_town_id_fkey FOREIGN KEY (town_id) REFERENCES public.le_towns(id);


--
-- Name: le_operators le_operators_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_operators
    ADD CONSTRAINT le_operators_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_partner_grants le_partner_grants_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_grants
    ADD CONSTRAINT le_partner_grants_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: le_partner_grants le_partner_grants_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_grants
    ADD CONSTRAINT le_partner_grants_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.le_operators(id);


--
-- Name: le_partner_grants le_partner_grants_town_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_grants
    ADD CONSTRAINT le_partner_grants_town_id_fkey FOREIGN KEY (town_id) REFERENCES public.le_towns(id);


--
-- Name: le_partner_grants le_partner_grants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_grants
    ADD CONSTRAINT le_partner_grants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_partner_reviews le_partner_reviews_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_reviews
    ADD CONSTRAINT le_partner_reviews_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.le_appointments(id);


--
-- Name: le_partner_reviews le_partner_reviews_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_reviews
    ADD CONSTRAINT le_partner_reviews_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES public.le_partner_grants(id);


--
-- Name: le_partner_reviews le_partner_reviews_partner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_reviews
    ADD CONSTRAINT le_partner_reviews_partner_user_id_fkey FOREIGN KEY (partner_user_id) REFERENCES public.users(id);


--
-- Name: le_referrals le_referrals_consent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_referrals
    ADD CONSTRAINT le_referrals_consent_id_fkey FOREIGN KEY (consent_id) REFERENCES public.le_consent_records(id);


--
-- Name: le_referrals le_referrals_destination_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_referrals
    ADD CONSTRAINT le_referrals_destination_facility_id_fkey FOREIGN KEY (destination_facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_referrals le_referrals_destination_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_referrals
    ADD CONSTRAINT le_referrals_destination_offering_id_fkey FOREIGN KEY (destination_offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_referrals le_referrals_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_referrals
    ADD CONSTRAINT le_referrals_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.le_documents(id);


--
-- Name: le_referrals le_referrals_source_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_referrals
    ADD CONSTRAINT le_referrals_source_facility_id_fkey FOREIGN KEY (source_facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_referrals le_referrals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_referrals
    ADD CONSTRAINT le_referrals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_safety_checkins le_safety_checkins_alert_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_safety_checkins
    ADD CONSTRAINT le_safety_checkins_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES public.le_emergency_alerts(id);


--
-- Name: le_safety_checkins le_safety_checkins_town_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_safety_checkins
    ADD CONSTRAINT le_safety_checkins_town_id_fkey FOREIGN KEY (town_id) REFERENCES public.le_towns(id);


--
-- Name: le_safety_checkins le_safety_checkins_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_safety_checkins
    ADD CONSTRAINT le_safety_checkins_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_savings_plans le_savings_plans_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_plans
    ADD CONSTRAINT le_savings_plans_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_savings_plans le_savings_plans_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_plans
    ADD CONSTRAINT le_savings_plans_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_savings_plans le_savings_plans_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_plans
    ADD CONSTRAINT le_savings_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_savings_withdrawals le_savings_withdrawals_attested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_withdrawals
    ADD CONSTRAINT le_savings_withdrawals_attested_by_fkey FOREIGN KEY (attested_by) REFERENCES public.users(id);


--
-- Name: le_savings_withdrawals le_savings_withdrawals_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_withdrawals
    ADD CONSTRAINT le_savings_withdrawals_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_savings_withdrawals le_savings_withdrawals_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_withdrawals
    ADD CONSTRAINT le_savings_withdrawals_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id);


--
-- Name: le_savings_withdrawals le_savings_withdrawals_savings_plan_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_withdrawals
    ADD CONSTRAINT le_savings_withdrawals_savings_plan_id_fkey FOREIGN KEY (savings_plan_id) REFERENCES public.le_savings_plans(id);


--
-- Name: le_savings_withdrawals le_savings_withdrawals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_withdrawals
    ADD CONSTRAINT le_savings_withdrawals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: le_service_offerings le_service_offerings_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_service_offerings
    ADD CONSTRAINT le_service_offerings_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: le_service_offerings le_service_offerings_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_service_offerings
    ADD CONSTRAINT le_service_offerings_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_service_offerings le_service_offerings_stock_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_service_offerings
    ADD CONSTRAINT le_service_offerings_stock_item_id_fkey FOREIGN KEY (stock_item_id) REFERENCES public.le_stock_items(id);


--
-- Name: le_settlement_batch_charges le_settlement_batch_charges_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_batch_charges
    ADD CONSTRAINT le_settlement_batch_charges_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.le_settlement_batches(id);


--
-- Name: le_settlement_batch_charges le_settlement_batch_charges_charge_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_batch_charges
    ADD CONSTRAINT le_settlement_batch_charges_charge_id_fkey FOREIGN KEY (charge_id) REFERENCES public.le_charges(id);


--
-- Name: le_settlement_batches le_settlement_batches_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_batches
    ADD CONSTRAINT le_settlement_batches_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: le_settlement_batches le_settlement_batches_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_batches
    ADD CONSTRAINT le_settlement_batches_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: le_settlement_batches le_settlement_batches_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_batches
    ADD CONSTRAINT le_settlement_batches_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_settlement_batches le_settlement_batches_operator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_batches
    ADD CONSTRAINT le_settlement_batches_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES public.le_operators(id);


--
-- Name: le_settlement_lines le_settlement_lines_attested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_lines
    ADD CONSTRAINT le_settlement_lines_attested_by_fkey FOREIGN KEY (attested_by) REFERENCES public.users(id);


--
-- Name: le_settlement_lines le_settlement_lines_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_lines
    ADD CONSTRAINT le_settlement_lines_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.le_settlement_batches(id);


--
-- Name: le_settlement_lines le_settlement_lines_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_lines
    ADD CONSTRAINT le_settlement_lines_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_settlement_lines le_settlement_lines_payee_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_lines
    ADD CONSTRAINT le_settlement_lines_payee_user_id_fkey FOREIGN KEY (payee_user_id) REFERENCES public.users(id);


--
-- Name: le_stock_items le_stock_items_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_stock_items
    ADD CONSTRAINT le_stock_items_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


--
-- Name: le_subsidies le_subsidies_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_subsidies
    ADD CONSTRAINT le_subsidies_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: le_subsidies le_subsidies_town_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_subsidies
    ADD CONSTRAINT le_subsidies_town_id_fkey FOREIGN KEY (town_id) REFERENCES public.le_towns(id);


--
-- Name: le_tariffs le_tariffs_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_tariffs
    ADD CONSTRAINT le_tariffs_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: le_tariffs le_tariffs_offering_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_tariffs
    ADD CONSTRAINT le_tariffs_offering_id_fkey FOREIGN KEY (offering_id) REFERENCES public.le_service_offerings(id);


--
-- Name: le_tickets le_tickets_facility_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_tickets
    ADD CONSTRAINT le_tickets_facility_id_fkey FOREIGN KEY (facility_id) REFERENCES public.le_facilities(id);


