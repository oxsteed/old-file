--
-- Name: wms_uoms wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_uoms FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_waves wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_waves FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_zones wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_zones FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_receipt_lines wms_line_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_line_guard BEFORE INSERT ON public.wms_receipt_lines FOR EACH ROW EXECUTE FUNCTION public.wms_validate_line();


--
-- Name: wms_movements wms_out_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_out_guard BEFORE INSERT ON public.wms_movements FOR EACH ROW EXECUTE FUNCTION public.wms_dispatch_guard();


--
-- Name: wms_custodies wms_owner_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_owner_history BEFORE UPDATE OF warehouse_id, client_id, tenant_id, id ON public.wms_custodies FOR EACH ROW EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_items wms_sku_owner; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_sku_owner BEFORE INSERT ON public.wms_items FOR EACH ROW EXECUTE FUNCTION public.wms_verify_variant();


--
-- Name: wms_connections wms_start_exports; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_start_exports BEFORE INSERT OR UPDATE ON public.wms_connections FOR EACH ROW EXECUTE FUNCTION public.wms_export_cutoff();


--
-- Name: wms_tenants wms_tenant_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_tenant_history BEFORE UPDATE OF operator_business_id, id ON public.wms_tenants FOR EACH ROW EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_out_lines wms_validate_demand; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER wms_validate_demand AFTER INSERT ON public.wms_out_lines DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.wms_validate_manifest();


--
-- Name: wms_out_orders wms_validate_order; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER wms_validate_order AFTER INSERT ON public.wms_out_orders DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.wms_validate_manifest();


--
-- Name: wms_out_steps wms_validate_step; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_validate_step BEFORE INSERT ON public.wms_out_steps FOR EACH ROW EXECUTE FUNCTION public.wms_check_dispatch_step();


--
-- Name: writing_style_guides writing_style_guide_strict_terms_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER writing_style_guide_strict_terms_invalidate BEFORE UPDATE OF id, user_id, business_id, terms ON public.writing_style_guides FOR EACH ROW EXECUTE FUNCTION public.invalidate_writing_style_guide_strict_terms();


--
-- Name: career_eeo_responses career_eeo_responses_application_id_fkey; Type: FK CONSTRAINT; Schema: careers_private; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY careers_private.career_eeo_responses
    ADD CONSTRAINT career_eeo_responses_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: ab_test_assignments ab_test_assignments_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_assignments
    ADD CONSTRAINT ab_test_assignments_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id);


--
-- Name: ab_test_assignments ab_test_assignments_test_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_assignments
    ADD CONSTRAINT ab_test_assignments_test_id_fkey FOREIGN KEY (test_id) REFERENCES public.ab_tests(id) ON DELETE CASCADE;


--
-- Name: ab_test_assignments ab_test_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_assignments
    ADD CONSTRAINT ab_test_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: ab_test_assignments ab_test_assignments_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_assignments
    ADD CONSTRAINT ab_test_assignments_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.ab_test_variants(id) ON DELETE CASCADE;


--
-- Name: ab_test_daily_metrics ab_test_daily_metrics_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_daily_metrics
    ADD CONSTRAINT ab_test_daily_metrics_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.ab_test_variants(id) ON DELETE CASCADE;


--
-- Name: ab_test_reports ab_test_reports_test_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_reports
    ADD CONSTRAINT ab_test_reports_test_id_fkey FOREIGN KEY (test_id) REFERENCES public.ab_tests(id) ON DELETE CASCADE;


--
-- Name: ab_test_statistics ab_test_statistics_test_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_statistics
    ADD CONSTRAINT ab_test_statistics_test_id_fkey FOREIGN KEY (test_id) REFERENCES public.ab_tests(id) ON DELETE CASCADE;


--
-- Name: ab_test_statistics ab_test_statistics_variant1_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_statistics
    ADD CONSTRAINT ab_test_statistics_variant1_id_fkey FOREIGN KEY (variant1_id) REFERENCES public.ab_test_variants(id);


--
-- Name: ab_test_statistics ab_test_statistics_variant2_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_statistics
    ADD CONSTRAINT ab_test_statistics_variant2_id_fkey FOREIGN KEY (variant2_id) REFERENCES public.ab_test_variants(id);


--
-- Name: ab_test_variants ab_test_variants_discount_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_variants
    ADD CONSTRAINT ab_test_variants_discount_code_id_fkey FOREIGN KEY (discount_code_id) REFERENCES public.discount_codes(id);


--
-- Name: ab_test_variants ab_test_variants_test_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_variants
    ADD CONSTRAINT ab_test_variants_test_id_fkey FOREIGN KEY (test_id) REFERENCES public.ab_tests(id) ON DELETE CASCADE;


--
-- Name: ab_tests ab_tests_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_tests
    ADD CONSTRAINT ab_tests_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: access_backfill_exceptions access_backfill_exceptions_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_backfill_exceptions
    ADD CONSTRAINT access_backfill_exceptions_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_backfill_exceptions access_backfill_exceptions_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_backfill_exceptions
    ADD CONSTRAINT access_backfill_exceptions_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.access_backfill_runs(id) ON DELETE SET NULL;


--
-- Name: access_backfill_exceptions access_backfill_exceptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_backfill_exceptions
    ADD CONSTRAINT access_backfill_exceptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: access_decision_quality_samples access_decision_quality_samples_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_decision_quality_samples
    ADD CONSTRAINT access_decision_quality_samples_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_decision_quality_samples access_decision_quality_samples_sampled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_decision_quality_samples
    ADD CONSTRAINT access_decision_quality_samples_sampled_by_fkey FOREIGN KEY (sampled_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_gate_attempts access_gate_attempts_matched_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_gate_attempts
    ADD CONSTRAINT access_gate_attempts_matched_user_id_fkey FOREIGN KEY (matched_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_gate_lockouts access_gate_lockouts_lifted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_gate_lockouts
    ADD CONSTRAINT access_gate_lockouts_lifted_by_user_id_fkey FOREIGN KEY (lifted_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_grant_change_followups access_grant_change_followups_change_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_change_followups
    ADD CONSTRAINT access_grant_change_followups_change_id_fkey FOREIGN KEY (change_id) REFERENCES public.access_grant_changes(id) ON DELETE CASCADE;


--
-- Name: access_grant_change_followups access_grant_change_followups_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_change_followups
    ADD CONSTRAINT access_grant_change_followups_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_grant_changes access_grant_changes_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_changes
    ADD CONSTRAINT access_grant_changes_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_grant_changes access_grant_changes_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_changes
    ADD CONSTRAINT access_grant_changes_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES public.access_grants(id) ON DELETE CASCADE;


--
-- Name: access_grant_changes access_grant_changes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_changes
    ADD CONSTRAINT access_grant_changes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: access_grants access_grants_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grants
    ADD CONSTRAINT access_grants_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_grants access_grants_source_decision_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grants
    ADD CONSTRAINT access_grants_source_decision_id_fkey FOREIGN KEY (source_decision_id) REFERENCES public.access_request_decisions(id) ON DELETE SET NULL;


--
-- Name: access_grants access_grants_source_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grants
    ADD CONSTRAINT access_grants_source_request_id_fkey FOREIGN KEY (source_request_id) REFERENCES public.access_requests(id) ON DELETE SET NULL;


--
-- Name: access_grants access_grants_status_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grants
    ADD CONSTRAINT access_grants_status_changed_by_fkey FOREIGN KEY (status_changed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_grants access_grants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grants
    ADD CONSTRAINT access_grants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: access_idempotency_keys access_idempotency_keys_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_idempotency_keys
    ADD CONSTRAINT access_idempotency_keys_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: access_information_requests access_information_requests_asked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_information_requests
    ADD CONSTRAINT access_information_requests_asked_by_fkey FOREIGN KEY (asked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_information_requests access_information_requests_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_information_requests
    ADD CONSTRAINT access_information_requests_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.access_requests(id) ON DELETE CASCADE;


--
-- Name: access_outbox access_outbox_grant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_outbox
    ADD CONSTRAINT access_outbox_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES public.access_grants(id) ON DELETE SET NULL;


--
-- Name: access_outbox access_outbox_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_outbox
    ADD CONSTRAINT access_outbox_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.access_requests(id) ON DELETE SET NULL;


--
-- Name: access_outbox access_outbox_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_outbox
    ADD CONSTRAINT access_outbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: access_policy_rollback_plans access_policy_rollback_plans_planned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_policy_rollback_plans
    ADD CONSTRAINT access_policy_rollback_plans_planned_by_fkey FOREIGN KEY (planned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_policy_versions access_policy_versions_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_policy_versions
    ADD CONSTRAINT access_policy_versions_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_projection_versions access_projection_versions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_projection_versions
    ADD CONSTRAINT access_projection_versions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: access_request_attachments access_request_attachments_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_request_attachments
    ADD CONSTRAINT access_request_attachments_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.access_requests(id) ON DELETE CASCADE;


--
-- Name: access_request_attachments access_request_attachments_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_request_attachments
    ADD CONSTRAINT access_request_attachments_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: access_request_decisions access_request_decisions_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_request_decisions
    ADD CONSTRAINT access_request_decisions_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_request_decisions access_request_decisions_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_request_decisions
    ADD CONSTRAINT access_request_decisions_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.access_requests(id) ON DELETE CASCADE;


--
-- Name: access_requests access_requests_applicant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_applicant_id_fkey FOREIGN KEY (applicant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: access_requests access_requests_assigned_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_assigned_reviewer_id_fkey FOREIGN KEY (assigned_reviewer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_requests access_requests_duplicate_of_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_duplicate_of_id_fkey FOREIGN KEY (duplicate_of_id) REFERENCES public.access_requests(id) ON DELETE SET NULL;


--
-- Name: access_requests access_requests_escalated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_escalated_by_fkey FOREIGN KEY (escalated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: access_signup_intents access_signup_intents_request_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_signup_intents
    ADD CONSTRAINT access_signup_intents_request_fk FOREIGN KEY (request_id) REFERENCES public.access_requests(id) ON DELETE SET NULL;


--
-- Name: access_signup_intents access_signup_intents_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_signup_intents
    ADD CONSTRAINT access_signup_intents_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: activity_outbox activity_outbox_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.activity_outbox
    ADD CONSTRAINT activity_outbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_account_request_break_glass admin_account_request_break_glass_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_request_break_glass
    ADD CONSTRAINT admin_account_request_break_glass_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.admin_account_requests(id) ON DELETE CASCADE;


--
-- Name: admin_account_request_break_glass admin_account_request_break_glass_sealed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_request_break_glass
    ADD CONSTRAINT admin_account_request_break_glass_sealed_by_fkey FOREIGN KEY (sealed_by) REFERENCES public.users(id);


--
-- Name: admin_account_request_break_glass admin_account_request_break_glass_unlocked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_request_break_glass
    ADD CONSTRAINT admin_account_request_break_glass_unlocked_by_fkey FOREIGN KEY (unlocked_by) REFERENCES public.users(id);


--
-- Name: admin_account_requests admin_account_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_requests
    ADD CONSTRAINT admin_account_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id);


--
-- Name: admin_account_requests admin_account_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_requests
    ADD CONSTRAINT admin_account_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: admin_account_requests admin_account_requests_result_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_requests
    ADD CONSTRAINT admin_account_requests_result_user_id_fkey FOREIGN KEY (result_user_id) REFERENCES public.users(id);


--
-- Name: admin_activity_log admin_activity_log_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_activity_log
    ADD CONSTRAINT admin_activity_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id);


--
-- Name: admin_api_keys admin_api_keys_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_api_keys
    ADD CONSTRAINT admin_api_keys_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_audit_log admin_audit_log_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_audit_log
    ADD CONSTRAINT admin_audit_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: admin_audit_log admin_audit_log_admin_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_audit_log
    ADD CONSTRAINT admin_audit_log_admin_user_id_fkey FOREIGN KEY (admin_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: admin_audit_log admin_audit_log_impersonated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_audit_log
    ADD CONSTRAINT admin_audit_log_impersonated_by_fkey FOREIGN KEY (impersonated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: admin_chat_access_log admin_chat_access_log_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_chat_access_log
    ADD CONSTRAINT admin_chat_access_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: admin_chat_access_log admin_chat_access_log_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_chat_access_log
    ADD CONSTRAINT admin_chat_access_log_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_profile_chat_inbound(id) ON DELETE CASCADE;


--
-- Name: admin_customer_alert_rules admin_customer_alert_rules_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_customer_alert_rules
    ADD CONSTRAINT admin_customer_alert_rules_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id);


--
-- Name: admin_customer_alert_rules admin_customer_alert_rules_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_customer_alert_rules
    ADD CONSTRAINT admin_customer_alert_rules_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id);


--
-- Name: admin_customer_tasks admin_customer_tasks_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_customer_tasks
    ADD CONSTRAINT admin_customer_tasks_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id);


--
-- Name: admin_customer_tasks admin_customer_tasks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_customer_tasks
    ADD CONSTRAINT admin_customer_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: admin_customer_tasks admin_customer_tasks_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_customer_tasks
    ADD CONSTRAINT admin_customer_tasks_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id);


--
-- Name: admin_notification_prefs admin_notification_prefs_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_notification_prefs
    ADD CONSTRAINT admin_notification_prefs_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_operational_notice_acks admin_operational_notice_acks_notice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_operational_notice_acks
    ADD CONSTRAINT admin_operational_notice_acks_notice_id_fkey FOREIGN KEY (notice_id) REFERENCES public.admin_operational_notices(id) ON DELETE CASCADE;


--
-- Name: admin_operational_notice_acks admin_operational_notice_acks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_operational_notice_acks
    ADD CONSTRAINT admin_operational_notice_acks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_operational_notices admin_operational_notices_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_operational_notices
    ADD CONSTRAINT admin_operational_notices_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: admin_passkey_challenges admin_passkey_challenges_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_passkey_challenges
    ADD CONSTRAINT admin_passkey_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_passkeys admin_passkeys_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_passkeys
    ADD CONSTRAINT admin_passkeys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_permission_grants admin_permission_grants_grantee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_permission_grants
    ADD CONSTRAINT admin_permission_grants_grantee_id_fkey FOREIGN KEY (grantee_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_permission_grants admin_permission_grants_grantor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_permission_grants
    ADD CONSTRAINT admin_permission_grants_grantor_id_fkey FOREIGN KEY (grantor_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_permission_grants admin_permission_grants_region_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_permission_grants
    ADD CONSTRAINT admin_permission_grants_region_id_fkey FOREIGN KEY (region_id) REFERENCES public.admin_regions(id) ON DELETE SET NULL;


--
-- Name: admin_permission_grants admin_permission_grants_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_permission_grants
    ADD CONSTRAINT admin_permission_grants_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: admin_phone_verification_challenges admin_phone_verification_challenges_created_by_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_phone_verification_challenges
    ADD CONSTRAINT admin_phone_verification_challenges_created_by_admin_id_fkey FOREIGN KEY (created_by_admin_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: admin_phone_verification_challenges admin_phone_verification_challenges_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_phone_verification_challenges
    ADD CONSTRAINT admin_phone_verification_challenges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_regions admin_regions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_regions
    ADD CONSTRAINT admin_regions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_search_log admin_search_log_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_search_log
    ADD CONSTRAINT admin_search_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_session_allowlist admin_session_allowlist_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_session_allowlist
    ADD CONSTRAINT admin_session_allowlist_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: admin_session_allowlist admin_session_allowlist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_session_allowlist
    ADD CONSTRAINT admin_session_allowlist_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_tab_prefs admin_tab_prefs_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_tab_prefs
    ADD CONSTRAINT admin_tab_prefs_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_user_action_log admin_user_action_log_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_action_log
    ADD CONSTRAINT admin_user_action_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_user_action_log admin_user_action_log_impersonated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_action_log
    ADD CONSTRAINT admin_user_action_log_impersonated_by_fkey FOREIGN KEY (impersonated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: admin_user_action_log admin_user_action_log_region_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_action_log
    ADD CONSTRAINT admin_user_action_log_region_id_fkey FOREIGN KEY (region_id) REFERENCES public.admin_regions(id) ON DELETE SET NULL;


--
-- Name: admin_user_action_log admin_user_action_log_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_action_log
    ADD CONSTRAINT admin_user_action_log_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_user_case_owner admin_user_case_owner_assigned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_case_owner
    ADD CONSTRAINT admin_user_case_owner_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: admin_user_case_owner admin_user_case_owner_owner_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_case_owner
    ADD CONSTRAINT admin_user_case_owner_owner_admin_id_fkey FOREIGN KEY (owner_admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_user_case_owner admin_user_case_owner_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_case_owner
    ADD CONSTRAINT admin_user_case_owner_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_user_notes admin_user_notes_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_notes
    ADD CONSTRAINT admin_user_notes_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_user_notes admin_user_notes_pinned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_notes
    ADD CONSTRAINT admin_user_notes_pinned_by_fkey FOREIGN KEY (pinned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: admin_user_notes admin_user_notes_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_notes
    ADD CONSTRAINT admin_user_notes_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_user_watchlist admin_user_watchlist_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_watchlist
    ADD CONSTRAINT admin_user_watchlist_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: admin_user_watchlist admin_user_watchlist_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_watchlist
    ADD CONSTRAINT admin_user_watchlist_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_clicks affiliate_clicks_affiliate_link_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_clicks
    ADD CONSTRAINT affiliate_clicks_affiliate_link_id_fkey FOREIGN KEY (affiliate_link_id) REFERENCES public.affiliate_links_log(id) ON DELETE CASCADE;


--
-- Name: affiliate_clicks affiliate_clicks_converted_to_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_clicks
    ADD CONSTRAINT affiliate_clicks_converted_to_order_id_fkey FOREIGN KEY (converted_to_order_id) REFERENCES public.marketplace_orders(id) ON DELETE SET NULL;


--
-- Name: affiliate_clicks affiliate_clicks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_clicks
    ADD CONSTRAINT affiliate_clicks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: affiliate_commissions affiliate_commissions_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_commissions
    ADD CONSTRAINT affiliate_commissions_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_commissions affiliate_commissions_disputed_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_commissions
    ADD CONSTRAINT affiliate_commissions_disputed_decided_by_fkey FOREIGN KEY (disputed_decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: affiliate_commissions affiliate_commissions_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_commissions
    ADD CONSTRAINT affiliate_commissions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: affiliate_commissions affiliate_commissions_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_commissions
    ADD CONSTRAINT affiliate_commissions_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.affiliate_payouts(id) ON DELETE SET NULL;


--
-- Name: affiliate_commissions affiliate_commissions_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_commissions
    ADD CONSTRAINT affiliate_commissions_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE RESTRICT;


--
-- Name: affiliate_conversion_funnel affiliate_conversion_funnel_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_conversion_funnel
    ADD CONSTRAINT affiliate_conversion_funnel_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_conversions affiliate_conversions_assisted_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_conversions
    ADD CONSTRAINT affiliate_conversions_assisted_helper_id_fkey FOREIGN KEY (assisted_helper_id) REFERENCES public.users(id);


--
-- Name: affiliate_conversions affiliate_conversions_click_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_conversions
    ADD CONSTRAINT affiliate_conversions_click_id_fkey FOREIGN KEY (click_id) REFERENCES public.offer_clicks(click_id);


--
-- Name: affiliate_conversions affiliate_conversions_partner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_conversions
    ADD CONSTRAINT affiliate_conversions_partner_id_fkey FOREIGN KEY (partner_id) REFERENCES public.affiliate_partners(id);


--
-- Name: affiliate_daily_metrics affiliate_daily_metrics_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_daily_metrics
    ADD CONSTRAINT affiliate_daily_metrics_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_links_log affiliate_links_log_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_links_log
    ADD CONSTRAINT affiliate_links_log_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE RESTRICT;


--
-- Name: affiliate_links_log affiliate_links_log_shared_cart_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_links_log
    ADD CONSTRAINT affiliate_links_log_shared_cart_id_fkey FOREIGN KEY (shared_cart_id) REFERENCES public.shared_carts(id) ON DELETE SET NULL;


--
-- Name: affiliate_metrics affiliate_metrics_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_metrics
    ADD CONSTRAINT affiliate_metrics_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_partners affiliate_partners_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_partners
    ADD CONSTRAINT affiliate_partners_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: affiliate_partners affiliate_partners_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_partners
    ADD CONSTRAINT affiliate_partners_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: affiliate_payouts affiliate_payouts_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_payouts
    ADD CONSTRAINT affiliate_payouts_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_payouts affiliate_payouts_payout_method_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_payouts
    ADD CONSTRAINT affiliate_payouts_payout_method_id_fkey FOREIGN KEY (payout_method_id) REFERENCES public.payout_methods(id);


--
-- Name: affiliate_product_metrics affiliate_product_metrics_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_product_metrics
    ADD CONSTRAINT affiliate_product_metrics_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_product_metrics affiliate_product_metrics_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_product_metrics
    ADD CONSTRAINT affiliate_product_metrics_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE CASCADE;


--
-- Name: affiliate_program_catalog_item_events affiliate_program_catalog_item_events_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_item_events
    ADD CONSTRAINT affiliate_program_catalog_item_events_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_program_catalog_item_events affiliate_program_catalog_item_events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_item_events
    ADD CONSTRAINT affiliate_program_catalog_item_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: affiliate_program_catalog_item_events affiliate_program_catalog_item_events_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_item_events
    ADD CONSTRAINT affiliate_program_catalog_item_events_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id);


--
-- Name: affiliate_program_catalog_items affiliate_program_catalog_items_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_items
    ADD CONSTRAINT affiliate_program_catalog_items_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_program_catalog_items affiliate_program_catalog_items_paused_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_items
    ADD CONSTRAINT affiliate_program_catalog_items_paused_by_fkey FOREIGN KEY (paused_by) REFERENCES public.users(id);


--
-- Name: affiliate_program_catalog_items affiliate_program_catalog_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_items
    ADD CONSTRAINT affiliate_program_catalog_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id);


--
-- Name: affiliate_program_catalog_items affiliate_program_catalog_items_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_items
    ADD CONSTRAINT affiliate_program_catalog_items_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: affiliate_program_closures affiliate_program_closures_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_closures
    ADD CONSTRAINT affiliate_program_closures_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_program_closures affiliate_program_closures_closed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_closures
    ADD CONSTRAINT affiliate_program_closures_closed_by_fkey FOREIGN KEY (closed_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_program_order_handoffs affiliate_program_order_handoffs_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_order_handoffs
    ADD CONSTRAINT affiliate_program_order_handoffs_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_program_order_handoffs affiliate_program_order_handoffs_closure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_order_handoffs
    ADD CONSTRAINT affiliate_program_order_handoffs_closure_id_fkey FOREIGN KEY (closure_id) REFERENCES public.affiliate_program_closures(id) ON DELETE CASCADE;


--
-- Name: affiliate_program_order_handoffs affiliate_program_order_handoffs_escalation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_order_handoffs
    ADD CONSTRAINT affiliate_program_order_handoffs_escalation_id_fkey FOREIGN KEY (escalation_id) REFERENCES public.affiliate_supplier_order_escalations(id) ON DELETE SET NULL;


--
-- Name: affiliate_program_order_handoffs affiliate_program_order_handoffs_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_order_handoffs
    ADD CONSTRAINT affiliate_program_order_handoffs_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: affiliate_program_rate_configs affiliate_program_rate_configs_set_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_rate_configs
    ADD CONSTRAINT affiliate_program_rate_configs_set_by_fkey FOREIGN KEY (set_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: affiliate_programs affiliate_programs_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_programs
    ADD CONSTRAINT affiliate_programs_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_referral_attributions affiliate_referral_attributions_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_attributions
    ADD CONSTRAINT affiliate_referral_attributions_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_referral_attributions affiliate_referral_attributions_first_commission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_attributions
    ADD CONSTRAINT affiliate_referral_attributions_first_commission_id_fkey FOREIGN KEY (first_commission_id) REFERENCES public.affiliate_commissions(id) ON DELETE SET NULL;


--
-- Name: affiliate_referral_attributions affiliate_referral_attributions_referral_link_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_attributions
    ADD CONSTRAINT affiliate_referral_attributions_referral_link_id_fkey FOREIGN KEY (referral_link_id) REFERENCES public.affiliate_referral_links(id) ON DELETE CASCADE;


--
-- Name: affiliate_referral_attributions affiliate_referral_attributions_referred_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_attributions
    ADD CONSTRAINT affiliate_referral_attributions_referred_user_id_fkey FOREIGN KEY (referred_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_referral_attributions affiliate_referral_attributions_referrer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_attributions
    ADD CONSTRAINT affiliate_referral_attributions_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_referral_attributions affiliate_referral_attributions_reversed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_attributions
    ADD CONSTRAINT affiliate_referral_attributions_reversed_by_fkey FOREIGN KEY (reversed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: affiliate_referral_correction_requests affiliate_referral_correction_request_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_correction_requests
    ADD CONSTRAINT affiliate_referral_correction_request_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_referral_correction_requests affiliate_referral_correction_requests_attribution_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_correction_requests
    ADD CONSTRAINT affiliate_referral_correction_requests_attribution_id_fkey FOREIGN KEY (attribution_id) REFERENCES public.affiliate_referral_attributions(id) ON DELETE CASCADE;


--
-- Name: affiliate_referral_correction_requests affiliate_referral_correction_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_correction_requests
    ADD CONSTRAINT affiliate_referral_correction_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: affiliate_referral_correction_requests affiliate_referral_correction_requests_previous_link_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_correction_requests
    ADD CONSTRAINT affiliate_referral_correction_requests_previous_link_id_fkey FOREIGN KEY (previous_link_id) REFERENCES public.affiliate_referral_links(id) ON DELETE SET NULL;


--
-- Name: affiliate_referral_correction_requests affiliate_referral_correction_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_correction_requests
    ADD CONSTRAINT affiliate_referral_correction_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_referral_correction_requests affiliate_referral_correction_requests_target_link_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_correction_requests
    ADD CONSTRAINT affiliate_referral_correction_requests_target_link_id_fkey FOREIGN KEY (target_link_id) REFERENCES public.affiliate_referral_links(id) ON DELETE SET NULL;


--
-- Name: affiliate_referral_links affiliate_referral_links_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_links
    ADD CONSTRAINT affiliate_referral_links_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_referral_links affiliate_referral_links_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_links
    ADD CONSTRAINT affiliate_referral_links_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_statement_disputes affiliate_statement_disputes_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_statement_disputes
    ADD CONSTRAINT affiliate_statement_disputes_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_statement_disputes affiliate_statement_disputes_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_statement_disputes
    ADD CONSTRAINT affiliate_statement_disputes_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: affiliate_statement_disputes affiliate_statement_disputes_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_statement_disputes
    ADD CONSTRAINT affiliate_statement_disputes_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.affiliate_payouts(id) ON DELETE CASCADE;


--
-- Name: affiliate_statement_disputes affiliate_statement_disputes_raised_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_statement_disputes
    ADD CONSTRAINT affiliate_statement_disputes_raised_by_fkey FOREIGN KEY (raised_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_kit_items affiliate_supplier_kit_items_kit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_items
    ADD CONSTRAINT affiliate_supplier_kit_items_kit_id_fkey FOREIGN KEY (kit_id) REFERENCES public.affiliate_supplier_kits(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_kit_items affiliate_supplier_kit_items_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_items
    ADD CONSTRAINT affiliate_supplier_kit_items_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id);


--
-- Name: affiliate_supplier_kit_substitutions affiliate_supplier_kit_substitutions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_substitutions
    ADD CONSTRAINT affiliate_supplier_kit_substitutions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: affiliate_supplier_kit_substitutions affiliate_supplier_kit_substitutions_kit_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_substitutions
    ADD CONSTRAINT affiliate_supplier_kit_substitutions_kit_item_id_fkey FOREIGN KEY (kit_item_id) REFERENCES public.affiliate_supplier_kit_items(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_kit_substitutions affiliate_supplier_kit_substitutions_substitute_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_substitutions
    ADD CONSTRAINT affiliate_supplier_kit_substitutions_substitute_product_id_fkey FOREIGN KEY (substitute_product_id) REFERENCES public.marketplace_products(id);


--
-- Name: affiliate_supplier_kits affiliate_supplier_kits_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kits
    ADD CONSTRAINT affiliate_supplier_kits_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_kits affiliate_supplier_kits_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kits
    ADD CONSTRAINT affiliate_supplier_kits_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: affiliate_supplier_kits affiliate_supplier_kits_fallback_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kits
    ADD CONSTRAINT affiliate_supplier_kits_fallback_program_id_fkey FOREIGN KEY (fallback_program_id) REFERENCES public.affiliate_programs(id) ON DELETE SET NULL;


--
-- Name: affiliate_supplier_kits affiliate_supplier_kits_paused_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kits
    ADD CONSTRAINT affiliate_supplier_kits_paused_by_fkey FOREIGN KEY (paused_by) REFERENCES public.users(id);


--
-- Name: affiliate_supplier_kits affiliate_supplier_kits_skill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kits
    ADD CONSTRAINT affiliate_supplier_kits_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES public.skills_lookup(id) ON DELETE SET NULL;


--
-- Name: affiliate_supplier_order_decisions affiliate_supplier_order_decisions_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_decisions
    ADD CONSTRAINT affiliate_supplier_order_decisions_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_order_decisions affiliate_supplier_order_decisions_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_decisions
    ADD CONSTRAINT affiliate_supplier_order_decisions_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_order_decisions affiliate_supplier_order_decisions_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_decisions
    ADD CONSTRAINT affiliate_supplier_order_decisions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_order_delays affiliate_supplier_order_delays_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_delays
    ADD CONSTRAINT affiliate_supplier_order_delays_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_order_delays affiliate_supplier_order_delays_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_delays
    ADD CONSTRAINT affiliate_supplier_order_delays_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_order_delays affiliate_supplier_order_delays_raised_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_delays
    ADD CONSTRAINT affiliate_supplier_order_delays_raised_by_fkey FOREIGN KEY (raised_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_order_delays affiliate_supplier_order_delays_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_delays
    ADD CONSTRAINT affiliate_supplier_order_delays_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: affiliate_supplier_order_escalations affiliate_supplier_order_escalations_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_escalations
    ADD CONSTRAINT affiliate_supplier_order_escalations_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_order_escalations affiliate_supplier_order_escalations_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_escalations
    ADD CONSTRAINT affiliate_supplier_order_escalations_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: affiliate_supplier_order_escalations affiliate_supplier_order_escalations_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_escalations
    ADD CONSTRAINT affiliate_supplier_order_escalations_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE CASCADE;


--
-- Name: affiliate_supplier_order_escalations affiliate_supplier_order_escalations_raised_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_escalations
    ADD CONSTRAINT affiliate_supplier_order_escalations_raised_by_fkey FOREIGN KEY (raised_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: affiliate_top_products affiliate_top_products_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_top_products
    ADD CONSTRAINT affiliate_top_products_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_top_products affiliate_top_products_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_top_products
    ADD CONSTRAINT affiliate_top_products_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.marketplace_products(id) ON DELETE CASCADE;


--
-- Name: affiliate_visitor_sessions affiliate_visitor_sessions_affiliate_program_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_visitor_sessions
    ADD CONSTRAINT affiliate_visitor_sessions_affiliate_program_id_fkey FOREIGN KEY (affiliate_program_id) REFERENCES public.affiliate_programs(id) ON DELETE CASCADE;


--
-- Name: affiliate_visitor_sessions affiliate_visitor_sessions_attributed_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_visitor_sessions
    ADD CONSTRAINT affiliate_visitor_sessions_attributed_order_id_fkey FOREIGN KEY (attributed_order_id) REFERENCES public.marketplace_orders(id);


--
-- Name: affiliate_visitor_sessions affiliate_visitor_sessions_last_product_viewed_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_visitor_sessions
    ADD CONSTRAINT affiliate_visitor_sessions_last_product_viewed_id_fkey FOREIGN KEY (last_product_viewed_id) REFERENCES public.marketplace_products(id);


--
-- Name: agent_applications agent_applications_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_applications
    ADD CONSTRAINT agent_applications_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: agent_applications agent_applications_employer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_applications
    ADD CONSTRAINT agent_applications_employer_id_fkey FOREIGN KEY (employer_id) REFERENCES public.support_employers(id) ON DELETE CASCADE;


--
-- Name: agent_applications agent_applications_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_applications
    ADD CONSTRAINT agent_applications_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: agent_applications agent_applications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_applications
    ADD CONSTRAINT agent_applications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: agent_availability_log agent_availability_log_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_availability_log
    ADD CONSTRAINT agent_availability_log_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE CASCADE;


--
-- Name: agent_daily_performance agent_daily_performance_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_daily_performance
    ADD CONSTRAINT agent_daily_performance_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE CASCADE;


--
-- Name: agent_daily_performance agent_daily_performance_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_daily_performance
    ADD CONSTRAINT agent_daily_performance_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: agent_shifts agent_shifts_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_shifts
    ADD CONSTRAINT agent_shifts_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE CASCADE;


--
-- Name: agent_shifts agent_shifts_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_shifts
    ADD CONSTRAINT agent_shifts_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: agent_skills agent_skills_agent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_skills
    ADD CONSTRAINT agent_skills_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES public.support_agents(id) ON DELETE CASCADE;


--
-- Name: agent_skills agent_skills_certified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_skills
    ADD CONSTRAINT agent_skills_certified_by_fkey FOREIGN KEY (certified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: amazon_associate_reports amazon_associate_reports_imported_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_associate_reports
    ADD CONSTRAINT amazon_associate_reports_imported_by_fkey FOREIGN KEY (imported_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: amazon_campaign_results amazon_campaign_results_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_campaign_results
    ADD CONSTRAINT amazon_campaign_results_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.offer_campaigns(id) ON DELETE SET NULL;


--
-- Name: amazon_campaign_results amazon_campaign_results_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_campaign_results
    ADD CONSTRAINT amazon_campaign_results_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.amazon_associate_reports(id) ON DELETE CASCADE;


--
-- Name: amazon_offer_items amazon_offer_items_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_offer_items
    ADD CONSTRAINT amazon_offer_items_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: amazon_offer_items amazon_offer_items_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_offer_items
    ADD CONSTRAINT amazon_offer_items_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.offers(id) ON DELETE CASCADE;


--
-- Name: api_product_keys api_product_keys_api_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_keys
    ADD CONSTRAINT api_product_keys_api_product_id_fkey FOREIGN KEY (api_product_id) REFERENCES public.api_products(id) ON DELETE CASCADE;


--
-- Name: api_product_keys api_product_keys_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_keys
    ADD CONSTRAINT api_product_keys_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: api_product_subscriptions api_product_subscriptions_api_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_subscriptions
    ADD CONSTRAINT api_product_subscriptions_api_product_id_fkey FOREIGN KEY (api_product_id) REFERENCES public.api_products(id) ON DELETE CASCADE;


--
-- Name: api_product_subscriptions api_product_subscriptions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_subscriptions
    ADD CONSTRAINT api_product_subscriptions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: api_product_subscriptions api_product_subscriptions_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_subscriptions
    ADD CONSTRAINT api_product_subscriptions_order_id_fkey FOREIGN KEY (order_id) REFERENCES public.marketplace_orders(id) ON DELETE SET NULL;


--
-- Name: api_product_usage_logs api_product_usage_logs_api_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_usage_logs
    ADD CONSTRAINT api_product_usage_logs_api_product_id_fkey FOREIGN KEY (api_product_id) REFERENCES public.api_products(id) ON DELETE CASCADE;


--
-- Name: api_product_usage_logs api_product_usage_logs_key_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_usage_logs
    ADD CONSTRAINT api_product_usage_logs_key_id_fkey FOREIGN KEY (key_id) REFERENCES public.api_product_keys(id) ON DELETE CASCADE;


--
-- Name: api_products api_products_creator_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_products
    ADD CONSTRAINT api_products_creator_id_fkey FOREIGN KEY (creator_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: appointment_address_private appointment_address_private_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_address_private
    ADD CONSTRAINT appointment_address_private_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: appointment_attachments appointment_attachments_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_attachments
    ADD CONSTRAINT appointment_attachments_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: appointment_attachments appointment_attachments_uploaded_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_attachments
    ADD CONSTRAINT appointment_attachments_uploaded_by_user_id_fkey FOREIGN KEY (uploaded_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: appointment_feedback appointment_feedback_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_feedback
    ADD CONSTRAINT appointment_feedback_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: appointment_feedback appointment_feedback_responded_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_feedback
    ADD CONSTRAINT appointment_feedback_responded_by_id_fkey FOREIGN KEY (responded_by_id) REFERENCES public.users(id);


--
-- Name: appointment_notification_settings appointment_notification_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_notification_settings
    ADD CONSTRAINT appointment_notification_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: appointment_notification_templates appointment_notification_templates_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_notification_templates
    ADD CONSTRAINT appointment_notification_templates_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: appointment_notification_templates appointment_notification_templates_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_notification_templates
    ADD CONSTRAINT appointment_notification_templates_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: appointment_payment_agreements appointment_payment_agreements_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_payment_agreements
    ADD CONSTRAINT appointment_payment_agreements_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: appointment_payment_agreements appointment_payment_agreements_payee_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_payment_agreements
    ADD CONSTRAINT appointment_payment_agreements_payee_user_id_fkey FOREIGN KEY (payee_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: appointment_payment_agreements appointment_payment_agreements_payer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_payment_agreements
    ADD CONSTRAINT appointment_payment_agreements_payer_user_id_fkey FOREIGN KEY (payer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: appointment_recurrence_rules appointment_recurrence_rules_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_recurrence_rules
    ADD CONSTRAINT appointment_recurrence_rules_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: appointment_reschedule_requests appointment_reschedule_requests_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_reschedule_requests
    ADD CONSTRAINT appointment_reschedule_requests_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: appointment_reschedule_requests appointment_reschedule_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_reschedule_requests
    ADD CONSTRAINT appointment_reschedule_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: appointment_waitlist appointment_waitlist_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_waitlist
    ADD CONSTRAINT appointment_waitlist_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: appointment_waitlist appointment_waitlist_resulting_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_waitlist
    ADD CONSTRAINT appointment_waitlist_resulting_appointment_id_fkey FOREIGN KEY (resulting_appointment_id) REFERENCES public.business_appointments(id) ON DELETE SET NULL;


--
-- Name: appointment_waitlist appointment_waitlist_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_waitlist
    ADD CONSTRAINT appointment_waitlist_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: appointment_waitlist appointment_waitlist_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_waitlist
    ADD CONSTRAINT appointment_waitlist_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: appointments appointments_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: appointments appointments_no_show_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_no_show_by_fkey FOREIGN KEY (no_show_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_no_show_subject_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_no_show_subject_id_fkey FOREIGN KEY (no_show_subject_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_rescheduled_from_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_rescheduled_from_id_fkey FOREIGN KEY (rescheduled_from_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: appointments appointments_service_package_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_service_package_id_fkey FOREIGN KEY (service_package_id) REFERENCES public.business_services(id) ON DELETE SET NULL;


--
-- Name: audit_request_annotations audit_request_annotations_audit_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_annotations
    ADD CONSTRAINT audit_request_annotations_audit_request_id_fkey FOREIGN KEY (audit_request_id) REFERENCES public.audit_requests(id) ON DELETE CASCADE;


--
-- Name: audit_request_annotations audit_request_annotations_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_annotations
    ADD CONSTRAINT audit_request_annotations_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: audit_request_corrections audit_request_corrections_audit_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_corrections
    ADD CONSTRAINT audit_request_corrections_audit_request_id_fkey FOREIGN KEY (audit_request_id) REFERENCES public.audit_requests(id) ON DELETE CASCADE;


--
-- Name: audit_request_corrections audit_request_corrections_evidence_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_corrections
    ADD CONSTRAINT audit_request_corrections_evidence_id_fkey FOREIGN KEY (evidence_id) REFERENCES public.audit_request_evidence(id) ON DELETE SET NULL;


--
-- Name: audit_request_corrections audit_request_corrections_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_corrections
    ADD CONSTRAINT audit_request_corrections_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: audit_request_corrections audit_request_corrections_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_corrections
    ADD CONSTRAINT audit_request_corrections_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: audit_request_evidence audit_request_evidence_audit_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_evidence
    ADD CONSTRAINT audit_request_evidence_audit_request_id_fkey FOREIGN KEY (audit_request_id) REFERENCES public.audit_requests(id) ON DELETE CASCADE;


--
-- Name: audit_request_evidence audit_request_evidence_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_evidence
    ADD CONSTRAINT audit_request_evidence_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: audit_request_evidence audit_request_evidence_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_evidence
    ADD CONSTRAINT audit_request_evidence_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: audit_request_invitations audit_request_invitations_accepted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_invitations
    ADD CONSTRAINT audit_request_invitations_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: audit_request_invitations audit_request_invitations_audit_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_invitations
    ADD CONSTRAINT audit_request_invitations_audit_request_id_fkey FOREIGN KEY (audit_request_id) REFERENCES public.audit_requests(id) ON DELETE CASCADE;


--
-- Name: audit_request_invitations audit_request_invitations_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_invitations
    ADD CONSTRAINT audit_request_invitations_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: audit_request_invitations audit_request_invitations_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_invitations
    ADD CONSTRAINT audit_request_invitations_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: audit_request_messages audit_request_messages_audit_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_messages
    ADD CONSTRAINT audit_request_messages_audit_request_id_fkey FOREIGN KEY (audit_request_id) REFERENCES public.audit_requests(id) ON DELETE CASCADE;


--
-- Name: audit_request_messages audit_request_messages_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_messages
    ADD CONSTRAINT audit_request_messages_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: audit_request_receipts audit_request_receipts_audit_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_receipts
    ADD CONSTRAINT audit_request_receipts_audit_request_id_fkey FOREIGN KEY (audit_request_id) REFERENCES public.audit_requests(id) ON DELETE CASCADE;


--
-- Name: audit_request_receipts audit_request_receipts_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_receipts
    ADD CONSTRAINT audit_request_receipts_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: audit_request_scope_reviews audit_request_scope_reviews_audit_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_scope_reviews
    ADD CONSTRAINT audit_request_scope_reviews_audit_request_id_fkey FOREIGN KEY (audit_request_id) REFERENCES public.audit_requests(id) ON DELETE CASCADE;


--
-- Name: audit_request_scope_reviews audit_request_scope_reviews_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_scope_reviews
    ADD CONSTRAINT audit_request_scope_reviews_reviewer_id_fkey FOREIGN KEY (reviewer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: audit_request_shares audit_request_shares_audit_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_shares
    ADD CONSTRAINT audit_request_shares_audit_request_id_fkey FOREIGN KEY (audit_request_id) REFERENCES public.audit_requests(id) ON DELETE CASCADE;


--
-- Name: audit_request_shares audit_request_shares_auditor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_shares
    ADD CONSTRAINT audit_request_shares_auditor_user_id_fkey FOREIGN KEY (auditor_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: audit_request_shares audit_request_shares_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_shares
    ADD CONSTRAINT audit_request_shares_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: audit_request_shares audit_request_shares_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_shares
    ADD CONSTRAINT audit_request_shares_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: audit_requests audit_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_requests
    ADD CONSTRAINT audit_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_audits audit_run_store_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audits
    ADD CONSTRAINT audit_run_store_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id);


--
-- Name: availability_blocks availability_blocks_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.availability_blocks
    ADD CONSTRAINT availability_blocks_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: background_candidate_successor_indexes background_candidate_successor_indexes_background_check_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.background_candidate_successor_indexes
    ADD CONSTRAINT background_candidate_successor_indexes_background_check_id_fkey FOREIGN KEY (background_check_id) REFERENCES public.background_checks(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: background_checks background_checks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.background_checks
    ADD CONSTRAINT background_checks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: badges badges_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.badges
    ADD CONSTRAINT badges_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: beauty_intake_requests beauty_intake_requests_assigned_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_intake_requests
    ADD CONSTRAINT beauty_intake_requests_assigned_staff_id_fkey FOREIGN KEY (assigned_staff_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: beauty_intake_requests beauty_intake_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_intake_requests
    ADD CONSTRAINT beauty_intake_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: beauty_intake_requests beauty_intake_requests_linked_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_intake_requests
    ADD CONSTRAINT beauty_intake_requests_linked_appointment_id_fkey FOREIGN KEY (linked_appointment_id) REFERENCES public.business_appointments(id) ON DELETE SET NULL;


--
-- Name: beauty_intake_requests beauty_intake_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_intake_requests
    ADD CONSTRAINT beauty_intake_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: beauty_membership_packages beauty_membership_packages_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_membership_packages
    ADD CONSTRAINT beauty_membership_packages_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: beauty_operation_settings beauty_operation_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_operation_settings
    ADD CONSTRAINT beauty_operation_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: beauty_trust_records beauty_trust_records_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_trust_records
    ADD CONSTRAINT beauty_trust_records_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: bids bids_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.bids
    ADD CONSTRAINT bids_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: bids bids_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.bids
    ADD CONSTRAINT bids_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: booking_callbacks booking_callbacks_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_callbacks
    ADD CONSTRAINT booking_callbacks_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_callbacks booking_callbacks_requested_by_sponsorship_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_callbacks
    ADD CONSTRAINT booking_callbacks_requested_by_sponsorship_id_fkey FOREIGN KEY (requested_by_sponsorship_id) REFERENCES public.booking_sponsorships(id) ON DELETE SET NULL;


--
-- Name: booking_callbacks booking_callbacks_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_callbacks
    ADD CONSTRAINT booking_callbacks_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_contact_corrections booking_contact_corrections_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_contact_corrections
    ADD CONSTRAINT booking_contact_corrections_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_contact_corrections booking_contact_corrections_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_contact_corrections
    ADD CONSTRAINT booking_contact_corrections_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_link_deliveries booking_link_deliveries_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_deliveries
    ADD CONSTRAINT booking_link_deliveries_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_link_deliveries booking_link_deliveries_delivered_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_deliveries
    ADD CONSTRAINT booking_link_deliveries_delivered_by_fkey FOREIGN KEY (delivered_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_link_deliveries booking_link_deliveries_delivered_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_deliveries
    ADD CONSTRAINT booking_link_deliveries_delivered_to_user_id_fkey FOREIGN KEY (delivered_to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_link_renewals booking_link_renewals_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_renewals
    ADD CONSTRAINT booking_link_renewals_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_link_renewals booking_link_renewals_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_renewals
    ADD CONSTRAINT booking_link_renewals_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_link_update_emails booking_link_update_emails_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_update_emails
    ADD CONSTRAINT booking_link_update_emails_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_notification_opt_outs booking_notification_opt_outs_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_notification_opt_outs
    ADD CONSTRAINT booking_notification_opt_outs_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_notification_opt_outs booking_notification_opt_outs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_notification_opt_outs
    ADD CONSTRAINT booking_notification_opt_outs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_recipient_feedback booking_recipient_feedback_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_recipient_feedback
    ADD CONSTRAINT booking_recipient_feedback_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_recipient_feedback booking_recipient_feedback_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_recipient_feedback
    ADD CONSTRAINT booking_recipient_feedback_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_request_audit_log booking_request_audit_log_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_request_audit_log
    ADD CONSTRAINT booking_request_audit_log_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_request_audit_log booking_request_audit_log_booking_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_request_audit_log
    ADD CONSTRAINT booking_request_audit_log_booking_request_id_fkey FOREIGN KEY (booking_request_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_request_preferences booking_request_preferences_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_request_preferences
    ADD CONSTRAINT booking_request_preferences_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_requests booking_requests_booked_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_booked_by_user_id_fkey FOREIGN KEY (booked_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_requests booking_requests_business_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_business_appointment_id_fkey FOREIGN KEY (business_appointment_id) REFERENCES public.business_appointments(id) ON DELETE SET NULL;


--
-- Name: booking_requests booking_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: booking_requests booking_requests_converted_to_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_converted_to_job_id_fkey FOREIGN KEY (converted_to_job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: booking_requests booking_requests_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_requests booking_requests_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_requests booking_requests_recipient_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_recipient_user_id_fkey FOREIGN KEY (recipient_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_requests booking_requests_site_contact_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_site_contact_user_id_fkey FOREIGN KEY (site_contact_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_reschedule_proposals booking_reschedule_proposals_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_reschedule_proposals
    ADD CONSTRAINT booking_reschedule_proposals_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_reschedule_proposals booking_reschedule_proposals_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_reschedule_proposals
    ADD CONSTRAINT booking_reschedule_proposals_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_reschedule_proposals booking_reschedule_proposals_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_reschedule_proposals
    ADD CONSTRAINT booking_reschedule_proposals_proposed_by_fkey FOREIGN KEY (proposed_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_site_actions booking_site_actions_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_site_actions
    ADD CONSTRAINT booking_site_actions_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_site_actions booking_site_actions_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_site_actions
    ADD CONSTRAINT booking_site_actions_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_site_photos booking_site_photos_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_site_photos
    ADD CONSTRAINT booking_site_photos_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_site_photos booking_site_photos_contributor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_site_photos
    ADD CONSTRAINT booking_site_photos_contributor_user_id_fkey FOREIGN KEY (contributor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_sponsorship_charges booking_sponsorship_charges_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_sponsorship_charges
    ADD CONSTRAINT booking_sponsorship_charges_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_sponsorship_charges booking_sponsorship_charges_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_sponsorship_charges
    ADD CONSTRAINT booking_sponsorship_charges_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_sponsorship_charges booking_sponsorship_charges_sponsorship_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_sponsorship_charges
    ADD CONSTRAINT booking_sponsorship_charges_sponsorship_id_fkey FOREIGN KEY (sponsorship_id) REFERENCES public.booking_sponsorships(id) ON DELETE CASCADE;


--
-- Name: booking_sponsorships booking_sponsorships_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_sponsorships
    ADD CONSTRAINT booking_sponsorships_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_sponsorships booking_sponsorships_invited_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_sponsorships
    ADD CONSTRAINT booking_sponsorships_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_sponsorships booking_sponsorships_sponsor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_sponsorships
    ADD CONSTRAINT booking_sponsorships_sponsor_user_id_fkey FOREIGN KEY (sponsor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: booking_update_email_successor_indexes booking_update_email_successor_indexes_update_email_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_update_email_successor_indexes
    ADD CONSTRAINT booking_update_email_successor_indexes_update_email_id_fkey FOREIGN KEY (update_email_id) REFERENCES public.booking_link_update_emails(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: booking_visit_archives booking_visit_archives_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_visit_archives
    ADD CONSTRAINT booking_visit_archives_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: booking_visit_archives booking_visit_archives_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_visit_archives
    ADD CONSTRAINT booking_visit_archives_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: booking_visit_reminders booking_visit_reminders_booking_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_visit_reminders
    ADD CONSTRAINT booking_visit_reminders_booking_id_fkey FOREIGN KEY (booking_id) REFERENCES public.booking_requests(id) ON DELETE CASCADE;


--
-- Name: brand_menu_publications brand_menu_publications_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications
    ADD CONSTRAINT brand_menu_publications_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.brand_menu_publish_batches(id) ON DELETE SET NULL;


--
-- Name: brand_menu_publications brand_menu_publications_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications
    ADD CONSTRAINT brand_menu_publications_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.restaurant_brands(id) ON DELETE CASCADE;


--
-- Name: brand_menu_publications brand_menu_publications_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications
    ADD CONSTRAINT brand_menu_publications_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: brand_menu_publications brand_menu_publications_source_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications
    ADD CONSTRAINT brand_menu_publications_source_menu_item_id_fkey FOREIGN KEY (source_menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE CASCADE;


--
-- Name: brand_menu_publications brand_menu_publications_source_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications
    ADD CONSTRAINT brand_menu_publications_source_restaurant_id_fkey FOREIGN KEY (source_restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: brand_menu_publications brand_menu_publications_target_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications
    ADD CONSTRAINT brand_menu_publications_target_location_id_fkey FOREIGN KEY (target_location_id) REFERENCES public.restaurant_locations(id) ON DELETE CASCADE;


--
-- Name: brand_menu_publications brand_menu_publications_target_menu_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications
    ADD CONSTRAINT brand_menu_publications_target_menu_item_id_fkey FOREIGN KEY (target_menu_item_id) REFERENCES public.food_menu_items(id) ON DELETE SET NULL;


--
-- Name: brand_menu_publications brand_menu_publications_target_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications
    ADD CONSTRAINT brand_menu_publications_target_restaurant_id_fkey FOREIGN KEY (target_restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: brand_menu_publish_batches brand_menu_publish_batches_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publish_batches
    ADD CONSTRAINT brand_menu_publish_batches_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.restaurant_brands(id) ON DELETE CASCADE;


--
-- Name: brand_menu_publish_batches brand_menu_publish_batches_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publish_batches
    ADD CONSTRAINT brand_menu_publish_batches_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: brand_menu_publish_batches brand_menu_publish_batches_source_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publish_batches
    ADD CONSTRAINT brand_menu_publish_batches_source_restaurant_id_fkey FOREIGN KEY (source_restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: budget_categories budget_categories_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.budget_categories
    ADD CONSTRAINT budget_categories_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: bulk_visibility_idempotency_items bulk_visibility_item_key_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.bulk_visibility_idempotency_items
    ADD CONSTRAINT bulk_visibility_item_key_fk FOREIGN KEY (idempotency_key) REFERENCES public.bulk_visibility_idempotency(idempotency_key) ON DELETE CASCADE;


--
-- Name: business_absence_delegations business_absence_delegations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_absence_delegations
    ADD CONSTRAINT business_absence_delegations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_absence_delegations business_absence_delegations_delegate_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_absence_delegations
    ADD CONSTRAINT business_absence_delegations_delegate_id_fkey FOREIGN KEY (delegate_id) REFERENCES public.users(id);


--
-- Name: business_absence_delegations business_absence_delegations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_absence_delegations
    ADD CONSTRAINT business_absence_delegations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: business_access_code_redemptions business_access_code_redemptions_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_access_code_redemptions
    ADD CONSTRAINT business_access_code_redemptions_code_id_fkey FOREIGN KEY (code_id) REFERENCES public.business_access_codes(id) ON DELETE CASCADE;


--
-- Name: business_access_code_redemptions business_access_code_redemptions_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_access_code_redemptions
    ADD CONSTRAINT business_access_code_redemptions_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: business_access_code_redemptions business_access_code_redemptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_access_code_redemptions
    ADD CONSTRAINT business_access_code_redemptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_access_codes business_access_codes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_access_codes
    ADD CONSTRAINT business_access_codes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_access_codes business_access_codes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_access_codes
    ADD CONSTRAINT business_access_codes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_advanced_settings business_advanced_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_advanced_settings
    ADD CONSTRAINT business_advanced_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_appointment_assignment_events business_appointment_assignment_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_assignment_events
    ADD CONSTRAINT business_appointment_assignment_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointment_assignment_events business_appointment_assignment_events_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_assignment_events
    ADD CONSTRAINT business_appointment_assignment_events_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_assignment_events business_appointment_assignment_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_assignment_events
    ADD CONSTRAINT business_appointment_assignment_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_appointment_assignment_events business_appointment_assignment_events_from_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_assignment_events
    ADD CONSTRAINT business_appointment_assignment_events_from_staff_id_fkey FOREIGN KEY (from_staff_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointment_assignment_events business_appointment_assignment_events_to_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_assignment_events
    ADD CONSTRAINT business_appointment_assignment_events_to_staff_id_fkey FOREIGN KEY (to_staff_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointment_checklist_items business_appointment_checklist_items_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_checklist_items
    ADD CONSTRAINT business_appointment_checklist_items_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_checklist_items business_appointment_checklist_items_done_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_checklist_items
    ADD CONSTRAINT business_appointment_checklist_items_done_by_fkey FOREIGN KEY (done_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointment_completions business_appointment_completions_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_completions
    ADD CONSTRAINT business_appointment_completions_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_completions business_appointment_completions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_completions
    ADD CONSTRAINT business_appointment_completions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_appointment_completions business_appointment_completions_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_completions
    ADD CONSTRAINT business_appointment_completions_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointment_crew business_appointment_crew_allocated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_crew
    ADD CONSTRAINT business_appointment_crew_allocated_by_fkey FOREIGN KEY (allocated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointment_crew business_appointment_crew_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_crew
    ADD CONSTRAINT business_appointment_crew_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_crew business_appointment_crew_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_crew
    ADD CONSTRAINT business_appointment_crew_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_appointment_crew business_appointment_crew_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_crew
    ADD CONSTRAINT business_appointment_crew_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_appointment_documents business_appointment_documents_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_documents
    ADD CONSTRAINT business_appointment_documents_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_documents business_appointment_documents_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_documents
    ADD CONSTRAINT business_appointment_documents_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_appointment_documents business_appointment_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_documents
    ADD CONSTRAINT business_appointment_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointment_materials business_appointment_materials_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_materials
    ADD CONSTRAINT business_appointment_materials_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_materials business_appointment_materials_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_materials
    ADD CONSTRAINT business_appointment_materials_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_appointment_materials business_appointment_materials_recorded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_materials
    ADD CONSTRAINT business_appointment_materials_recorded_by_fkey FOREIGN KEY (recorded_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointment_notes business_appointment_notes_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_notes
    ADD CONSTRAINT business_appointment_notes_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_notes business_appointment_notes_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_notes
    ADD CONSTRAINT business_appointment_notes_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: business_appointment_progress business_appointment_progress_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_progress
    ADD CONSTRAINT business_appointment_progress_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_progress business_appointment_progress_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_progress
    ADD CONSTRAINT business_appointment_progress_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointment_progress business_appointment_progress_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_progress
    ADD CONSTRAINT business_appointment_progress_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_appointment_reminders business_appointment_reminders_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_reminders
    ADD CONSTRAINT business_appointment_reminders_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_reschedule_history business_appointment_reschedule_history_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_reschedule_history
    ADD CONSTRAINT business_appointment_reschedule_history_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_appointment_reschedule_history business_appointment_reschedule_history_rescheduled_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_reschedule_history
    ADD CONSTRAINT business_appointment_reschedule_history_rescheduled_by_id_fkey FOREIGN KEY (rescheduled_by_id) REFERENCES public.users(id);


--
-- Name: business_appointments business_appointments_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointments
    ADD CONSTRAINT business_appointments_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_appointments business_appointments_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointments
    ADD CONSTRAINT business_appointments_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_appointments business_appointments_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointments
    ADD CONSTRAINT business_appointments_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE RESTRICT;


--
-- Name: business_appointments business_appointments_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointments
    ADD CONSTRAINT business_appointments_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_audit_log business_audit_log_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_audit_log
    ADD CONSTRAINT business_audit_log_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_audit_log business_audit_log_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_audit_log
    ADD CONSTRAINT business_audit_log_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE RESTRICT;


--
-- Name: business_audit_log business_audit_log_impersonated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_audit_log
    ADD CONSTRAINT business_audit_log_impersonated_by_fkey FOREIGN KEY (impersonated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_booking_rules business_booking_rules_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_booking_rules
    ADD CONSTRAINT business_booking_rules_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_broadcast_deliveries business_broadcast_deliveries_broadcast_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_deliveries
    ADD CONSTRAINT business_broadcast_deliveries_broadcast_id_fkey FOREIGN KEY (broadcast_id) REFERENCES public.business_broadcasts(id) ON DELETE CASCADE;


--
-- Name: business_broadcast_deliveries business_broadcast_deliveries_notification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_deliveries
    ADD CONSTRAINT business_broadcast_deliveries_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES public.notifications(id) ON DELETE SET NULL;


--
-- Name: business_broadcast_deliveries business_broadcast_deliveries_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_deliveries
    ADD CONSTRAINT business_broadcast_deliveries_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.business_broadcast_recipients(id) ON DELETE CASCADE;


--
-- Name: business_broadcast_recipients business_broadcast_recipients_broadcast_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_recipients
    ADD CONSTRAINT business_broadcast_recipients_broadcast_id_fkey FOREIGN KEY (broadcast_id) REFERENCES public.business_broadcasts(id) ON DELETE CASCADE;


--
-- Name: business_broadcast_recipients business_broadcast_recipients_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_recipients
    ADD CONSTRAINT business_broadcast_recipients_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_broadcast_recipients business_broadcast_recipients_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_recipients
    ADD CONSTRAINT business_broadcast_recipients_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.business_clients(id) ON DELETE SET NULL;


--
-- Name: business_broadcast_recipients business_broadcast_recipients_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_recipients
    ADD CONSTRAINT business_broadcast_recipients_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_broadcast_suppressions business_broadcast_suppressions_broadcast_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_suppressions
    ADD CONSTRAINT business_broadcast_suppressions_broadcast_id_fkey FOREIGN KEY (broadcast_id) REFERENCES public.business_broadcasts(id) ON DELETE SET NULL;


--
-- Name: business_broadcast_suppressions business_broadcast_suppressions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_suppressions
    ADD CONSTRAINT business_broadcast_suppressions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_broadcast_suppressions business_broadcast_suppressions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_suppressions
    ADD CONSTRAINT business_broadcast_suppressions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_broadcasts business_broadcasts_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcasts
    ADD CONSTRAINT business_broadcasts_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_broadcasts business_broadcasts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcasts
    ADD CONSTRAINT business_broadcasts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_broadcasts business_broadcasts_queued_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcasts
    ADD CONSTRAINT business_broadcasts_queued_by_fkey FOREIGN KEY (queued_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_client_packages business_client_packages_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_client_packages
    ADD CONSTRAINT business_client_packages_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_client_packages business_client_packages_client_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_client_packages
    ADD CONSTRAINT business_client_packages_client_user_id_fkey FOREIGN KEY (client_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_client_packages business_client_packages_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_client_packages
    ADD CONSTRAINT business_client_packages_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_client_packages business_client_packages_package_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_client_packages
    ADD CONSTRAINT business_client_packages_package_id_fkey FOREIGN KEY (package_id) REFERENCES public.business_service_packages(id) ON DELETE CASCADE;


--
-- Name: business_clients business_clients_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_clients
    ADD CONSTRAINT business_clients_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_clients business_clients_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_clients
    ADD CONSTRAINT business_clients_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_clients business_clients_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_clients
    ADD CONSTRAINT business_clients_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_closure_plans business_closure_plans_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_closure_plans
    ADD CONSTRAINT business_closure_plans_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_closure_plans business_closure_plans_export_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_closure_plans
    ADD CONSTRAINT business_closure_plans_export_confirmed_by_fkey FOREIGN KEY (export_confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_closure_plans business_closure_plans_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_closure_plans
    ADD CONSTRAINT business_closure_plans_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_conversation_participants business_conversation_participants_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversation_participants
    ADD CONSTRAINT business_conversation_participants_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.business_conversations(id) ON DELETE CASCADE;


--
-- Name: business_conversation_participants business_conversation_participants_last_read_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversation_participants
    ADD CONSTRAINT business_conversation_participants_last_read_message_id_fkey FOREIGN KEY (last_read_message_id) REFERENCES public.business_messages(id);


--
-- Name: business_conversation_participants business_conversation_participants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversation_participants
    ADD CONSTRAINT business_conversation_participants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_conversations business_conversations_assigned_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversations
    ADD CONSTRAINT business_conversations_assigned_to_user_id_fkey FOREIGN KEY (assigned_to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_conversations business_conversations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversations
    ADD CONSTRAINT business_conversations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_conversations business_conversations_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversations
    ADD CONSTRAINT business_conversations_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: business_conversations business_conversations_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversations
    ADD CONSTRAINT business_conversations_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_conversations business_conversations_legacy_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversations
    ADD CONSTRAINT business_conversations_legacy_conversation_id_fkey FOREIGN KEY (legacy_conversation_id) REFERENCES public.conversations(id) ON DELETE SET NULL;


--
-- Name: business_cost_snapshots business_cost_snapshots_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_cost_snapshots
    ADD CONSTRAINT business_cost_snapshots_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_cost_snapshots business_cost_snapshots_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_cost_snapshots
    ADD CONSTRAINT business_cost_snapshots_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_crew_members business_crew_members_crew_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_crew_members
    ADD CONSTRAINT business_crew_members_crew_id_fkey FOREIGN KEY (crew_id) REFERENCES public.business_crews(id) ON DELETE CASCADE;


--
-- Name: business_crew_members business_crew_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_crew_members
    ADD CONSTRAINT business_crew_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_crews business_crews_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_crews
    ADD CONSTRAINT business_crews_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_crews business_crews_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_crews
    ADD CONSTRAINT business_crews_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_crews business_crews_lead_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_crews
    ADD CONSTRAINT business_crews_lead_user_id_fkey FOREIGN KEY (lead_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_daily_metrics business_daily_metrics_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_daily_metrics
    ADD CONSTRAINT business_daily_metrics_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_deputies business_deputies_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_deputies
    ADD CONSTRAINT business_deputies_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_deputies business_deputies_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_deputies
    ADD CONSTRAINT business_deputies_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_deputies business_deputies_deputy_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_deputies
    ADD CONSTRAINT business_deputies_deputy_user_id_fkey FOREIGN KEY (deputy_user_id) REFERENCES public.users(id);


--
-- Name: business_deputies business_deputies_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_deputies
    ADD CONSTRAINT business_deputies_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE CASCADE;


--
-- Name: business_ein_successor_indexes business_ein_successor_indexes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_ein_successor_indexes
    ADD CONSTRAINT business_ein_successor_indexes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;


--
-- Name: business_events business_events_assignee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_events
    ADD CONSTRAINT business_events_assignee_id_fkey FOREIGN KEY (assignee_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_events business_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_events
    ADD CONSTRAINT business_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_events business_events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_events
    ADD CONSTRAINT business_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: business_events business_events_related_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_events
    ADD CONSTRAINT business_events_related_appointment_id_fkey FOREIGN KEY (related_appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: business_events business_events_related_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_events
    ADD CONSTRAINT business_events_related_job_id_fkey FOREIGN KEY (related_job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: business_expense_categories business_expense_categories_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expense_categories
    ADD CONSTRAINT business_expense_categories_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_expense_categories business_expense_categories_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expense_categories
    ADD CONSTRAINT business_expense_categories_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_expenses business_expenses_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expenses
    ADD CONSTRAINT business_expenses_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_expenses business_expenses_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expenses
    ADD CONSTRAINT business_expenses_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_expenses business_expenses_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expenses
    ADD CONSTRAINT business_expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_expenses business_expenses_custom_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expenses
    ADD CONSTRAINT business_expenses_custom_category_id_fkey FOREIGN KEY (custom_category_id) REFERENCES public.business_expense_categories(id) ON DELETE SET NULL;


--
-- Name: business_faqs business_faqs_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_faqs
    ADD CONSTRAINT business_faqs_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_feature_settings business_feature_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feature_settings
    ADD CONSTRAINT business_feature_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_feature_usage business_feature_usage_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feature_usage
    ADD CONSTRAINT business_feature_usage_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_featured_placement_requests business_featured_placement_request_featured_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_featured_placement_requests
    ADD CONSTRAINT business_featured_placement_request_featured_restaurant_id_fkey FOREIGN KEY (featured_restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE SET NULL;


--
-- Name: business_featured_placement_requests business_featured_placement_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_featured_placement_requests
    ADD CONSTRAINT business_featured_placement_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_featured_placement_requests business_featured_placement_requests_decided_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_featured_placement_requests
    ADD CONSTRAINT business_featured_placement_requests_decided_by_id_fkey FOREIGN KEY (decided_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_featured_placement_requests business_featured_placement_requests_requested_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_featured_placement_requests
    ADD CONSTRAINT business_featured_placement_requests_requested_by_id_fkey FOREIGN KEY (requested_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_feedback_followups business_feedback_followups_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feedback_followups
    ADD CONSTRAINT business_feedback_followups_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_feedback_followups business_feedback_followups_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feedback_followups
    ADD CONSTRAINT business_feedback_followups_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_feedback_followups business_feedback_followups_handled_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feedback_followups
    ADD CONSTRAINT business_feedback_followups_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_feedback_followups business_feedback_followups_routed_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feedback_followups
    ADD CONSTRAINT business_feedback_followups_routed_to_fkey FOREIGN KEY (routed_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_feedback_followups business_feedback_followups_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feedback_followups
    ADD CONSTRAINT business_feedback_followups_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_gallery business_gallery_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_gallery
    ADD CONSTRAINT business_gallery_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_goals business_goals_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_goals
    ADD CONSTRAINT business_goals_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_goals business_goals_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_goals
    ADD CONSTRAINT business_goals_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_handoff_acknowledgments business_handoff_acknowledgments_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_handoff_acknowledgments
    ADD CONSTRAINT business_handoff_acknowledgments_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_handoff_acknowledgments business_handoff_acknowledgments_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_handoff_acknowledgments
    ADD CONSTRAINT business_handoff_acknowledgments_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_handoff_acknowledgments business_handoff_acknowledgments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_handoff_acknowledgments
    ADD CONSTRAINT business_handoff_acknowledgments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_health_alerts business_health_alerts_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_health_alerts
    ADD CONSTRAINT business_health_alerts_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_holidays business_holidays_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_holidays
    ADD CONSTRAINT business_holidays_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_holidays business_holidays_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_holidays
    ADD CONSTRAINT business_holidays_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: business_hours business_hours_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_hours
    ADD CONSTRAINT business_hours_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_integration_config_versions business_integration_config_versions_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_config_versions
    ADD CONSTRAINT business_integration_config_versions_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_integration_config_versions business_integration_config_versions_integration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_config_versions
    ADD CONSTRAINT business_integration_config_versions_integration_id_fkey FOREIGN KEY (integration_id) REFERENCES public.business_integrations(id) ON DELETE CASCADE;


--
-- Name: business_integration_promotions business_integration_promotions_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_promotions
    ADD CONSTRAINT business_integration_promotions_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: business_integration_promotions business_integration_promotions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_promotions
    ADD CONSTRAINT business_integration_promotions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_integration_promotions business_integration_promotions_production_integration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_promotions
    ADD CONSTRAINT business_integration_promotions_production_integration_id_fkey FOREIGN KEY (production_integration_id) REFERENCES public.business_integrations(id) ON DELETE SET NULL;


--
-- Name: business_integration_promotions business_integration_promotions_test_integration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_promotions
    ADD CONSTRAINT business_integration_promotions_test_integration_id_fkey FOREIGN KEY (test_integration_id) REFERENCES public.business_integrations(id) ON DELETE SET NULL;


--
-- Name: business_integration_test_runs business_integration_test_runs_integration_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_test_runs
    ADD CONSTRAINT business_integration_test_runs_integration_id_fkey FOREIGN KEY (integration_id) REFERENCES public.business_integrations(id) ON DELETE CASCADE;


--
-- Name: business_integration_test_runs business_integration_test_runs_tested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_test_runs
    ADD CONSTRAINT business_integration_test_runs_tested_by_fkey FOREIGN KEY (tested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_integrations business_integrations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integrations
    ADD CONSTRAINT business_integrations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_integrations business_integrations_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integrations
    ADD CONSTRAINT business_integrations_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: business_integrations business_integrations_production_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integrations
    ADD CONSTRAINT business_integrations_production_owner_id_fkey FOREIGN KEY (production_owner_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_invite_tokens business_invite_tokens_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invite_tokens
    ADD CONSTRAINT business_invite_tokens_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_invite_tokens business_invite_tokens_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invite_tokens
    ADD CONSTRAINT business_invite_tokens_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_invite_tokens business_invite_tokens_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invite_tokens
    ADD CONSTRAINT business_invite_tokens_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_invite_tokens business_invite_tokens_used_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invite_tokens
    ADD CONSTRAINT business_invite_tokens_used_by_id_fkey FOREIGN KEY (used_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_invoice_payment_links business_invoice_payment_links_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoice_payment_links
    ADD CONSTRAINT business_invoice_payment_links_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_invoice_payment_links business_invoice_payment_links_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoice_payment_links
    ADD CONSTRAINT business_invoice_payment_links_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.business_invoices(id) ON DELETE CASCADE;


--
-- Name: business_invoice_payment_links business_invoice_payment_links_linked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoice_payment_links
    ADD CONSTRAINT business_invoice_payment_links_linked_by_fkey FOREIGN KEY (linked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_invoices business_invoices_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoices
    ADD CONSTRAINT business_invoices_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_invoices business_invoices_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoices
    ADD CONSTRAINT business_invoices_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: business_invoices business_invoices_mark_paid_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoices
    ADD CONSTRAINT business_invoices_mark_paid_confirmed_by_fkey FOREIGN KEY (mark_paid_confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_invoices business_invoices_payment_proof_submitted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoices
    ADD CONSTRAINT business_invoices_payment_proof_submitted_by_fkey FOREIGN KEY (payment_proof_submitted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_invoices business_invoices_recurring_billing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoices
    ADD CONSTRAINT business_invoices_recurring_billing_id_fkey FOREIGN KEY (recurring_billing_id) REFERENCES public.business_recurring_billing(id) ON DELETE SET NULL;


--
-- Name: business_invoices business_invoices_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoices
    ADD CONSTRAINT business_invoices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_launch_attachments business_launch_attachments_deleted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_launch_attachments
    ADD CONSTRAINT business_launch_attachments_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_launch_attachments business_launch_attachments_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_launch_attachments
    ADD CONSTRAINT business_launch_attachments_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.consulting_requests(id) ON DELETE CASCADE;


--
-- Name: business_launch_attachments business_launch_attachments_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_launch_attachments
    ADD CONSTRAINT business_launch_attachments_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: business_leads business_leads_assigned_to_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_leads
    ADD CONSTRAINT business_leads_assigned_to_id_fkey FOREIGN KEY (assigned_to_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_leads business_leads_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_leads
    ADD CONSTRAINT business_leads_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_leads business_leads_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_leads
    ADD CONSTRAINT business_leads_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_listing_claims business_listing_claims_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_listing_claims
    ADD CONSTRAINT business_listing_claims_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_listing_claims business_listing_claims_claimant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_listing_claims
    ADD CONSTRAINT business_listing_claims_claimant_id_fkey FOREIGN KEY (claimant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_listing_claims business_listing_claims_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_listing_claims
    ADD CONSTRAINT business_listing_claims_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_listing_claims business_listing_claims_prospect_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_listing_claims
    ADD CONSTRAINT business_listing_claims_prospect_id_fkey FOREIGN KEY (prospect_id) REFERENCES public.prospect_businesses(id) ON DELETE CASCADE;


--
-- Name: business_location_checklist_items business_location_checklist_items_done_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_location_checklist_items
    ADD CONSTRAINT business_location_checklist_items_done_by_fkey FOREIGN KEY (done_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_location_checklist_items business_location_checklist_items_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_location_checklist_items
    ADD CONSTRAINT business_location_checklist_items_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.business_service_locations(id) ON DELETE CASCADE;


--
-- Name: business_loyalty_tiers business_loyalty_tiers_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_loyalty_tiers
    ADD CONSTRAINT business_loyalty_tiers_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_media_assets business_media_assets_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_media_assets
    ADD CONSTRAINT business_media_assets_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_member_onboarding_confirmations business_member_onboarding_confirmations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_member_onboarding_confirmations
    ADD CONSTRAINT business_member_onboarding_confirmations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_member_onboarding_confirmations business_member_onboarding_confirmations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_member_onboarding_confirmations
    ADD CONSTRAINT business_member_onboarding_confirmations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_member_wage_private business_member_wage_private_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_member_wage_private
    ADD CONSTRAINT business_member_wage_private_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE CASCADE;


--
-- Name: business_members business_members_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_members business_members_career_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_career_offer_id_fkey FOREIGN KEY (career_offer_id) REFERENCES public.career_offers(id) ON DELETE SET NULL;


--
-- Name: business_members business_members_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_member_id_fkey FOREIGN KEY (member_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_members business_members_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_membership_expiry_history business_membership_expiry_history_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_membership_expiry_history
    ADD CONSTRAINT business_membership_expiry_history_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_membership_expiry_history business_membership_expiry_history_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_membership_expiry_history
    ADD CONSTRAINT business_membership_expiry_history_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_membership_expiry_history business_membership_expiry_history_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_membership_expiry_history
    ADD CONSTRAINT business_membership_expiry_history_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: business_message_attachments business_message_attachments_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_message_attachments
    ADD CONSTRAINT business_message_attachments_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.business_messages(id) ON DELETE CASCADE;


--
-- Name: business_message_templates business_message_templates_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_message_templates
    ADD CONSTRAINT business_message_templates_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_message_templates business_message_templates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_message_templates
    ADD CONSTRAINT business_message_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_messages business_messages_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_messages
    ADD CONSTRAINT business_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.business_conversations(id) ON DELETE CASCADE;


--
-- Name: business_messages business_messages_edited_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_messages
    ADD CONSTRAINT business_messages_edited_by_id_fkey FOREIGN KEY (edited_by_id) REFERENCES public.users(id);


--
-- Name: business_messages business_messages_legacy_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_messages
    ADD CONSTRAINT business_messages_legacy_message_id_fkey FOREIGN KEY (legacy_message_id) REFERENCES public.messages(id) ON DELETE SET NULL;


--
-- Name: business_messages business_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_messages
    ADD CONSTRAINT business_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_note_mentions business_note_mentions_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_note_mentions
    ADD CONSTRAINT business_note_mentions_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_note_mentions business_note_mentions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_note_mentions
    ADD CONSTRAINT business_note_mentions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_note_mentions business_note_mentions_mentioned_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_note_mentions
    ADD CONSTRAINT business_note_mentions_mentioned_by_fkey FOREIGN KEY (mentioned_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_note_mentions business_note_mentions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_note_mentions
    ADD CONSTRAINT business_note_mentions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_operating_policies business_operating_policies_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_operating_policies
    ADD CONSTRAINT business_operating_policies_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_operating_policies business_operating_policies_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_operating_policies
    ADD CONSTRAINT business_operating_policies_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_operating_policy_history business_operating_policy_history_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_operating_policy_history
    ADD CONSTRAINT business_operating_policy_history_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_operating_policy_history business_operating_policy_history_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_operating_policy_history
    ADD CONSTRAINT business_operating_policy_history_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_ownership_transfers business_ownership_transfers_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_ownership_transfers
    ADD CONSTRAINT business_ownership_transfers_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id);


--
-- Name: business_ownership_transfers business_ownership_transfers_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_ownership_transfers
    ADD CONSTRAINT business_ownership_transfers_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_ownership_transfers business_ownership_transfers_from_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_ownership_transfers
    ADD CONSTRAINT business_ownership_transfers_from_user_id_fkey FOREIGN KEY (from_user_id) REFERENCES public.users(id);


--
-- Name: business_ownership_transfers business_ownership_transfers_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_ownership_transfers
    ADD CONSTRAINT business_ownership_transfers_to_user_id_fkey FOREIGN KEY (to_user_id) REFERENCES public.users(id);


--
-- Name: business_payment_methods business_payment_methods_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payment_methods
    ADD CONSTRAINT business_payment_methods_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_payout_deposit_items business_payout_deposit_items_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payout_deposit_items
    ADD CONSTRAINT business_payout_deposit_items_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_payout_deposit_items business_payout_deposit_items_deposit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payout_deposit_items
    ADD CONSTRAINT business_payout_deposit_items_deposit_id_fkey FOREIGN KEY (deposit_id) REFERENCES public.business_payout_deposits(id) ON DELETE CASCADE;


--
-- Name: business_payout_deposits business_payout_deposits_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payout_deposits
    ADD CONSTRAINT business_payout_deposits_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_payout_deposits business_payout_deposits_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payout_deposits
    ADD CONSTRAINT business_payout_deposits_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_permission_requests business_permission_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_permission_requests
    ADD CONSTRAINT business_permission_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_permission_requests business_permission_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_permission_requests
    ADD CONSTRAINT business_permission_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id);


--
-- Name: business_permission_requests business_permission_requests_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_permission_requests
    ADD CONSTRAINT business_permission_requests_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE CASCADE;


--
-- Name: business_permission_requests business_permission_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_permission_requests
    ADD CONSTRAINT business_permission_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id);


--
-- Name: business_policies business_policies_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_policies
    ADD CONSTRAINT business_policies_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_product_gallery business_product_gallery_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_gallery
    ADD CONSTRAINT business_product_gallery_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.business_products(id) ON DELETE CASCADE;


--
-- Name: business_product_inventory business_product_inventory_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_inventory
    ADD CONSTRAINT business_product_inventory_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.business_product_variants(id) ON DELETE CASCADE;


--
-- Name: business_product_low_stock_alerts business_product_low_stock_alerts_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_low_stock_alerts
    ADD CONSTRAINT business_product_low_stock_alerts_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.business_product_variants(id) ON DELETE CASCADE;


--
-- Name: business_product_reviews business_product_reviews_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_reviews
    ADD CONSTRAINT business_product_reviews_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id);


--
-- Name: business_product_reviews business_product_reviews_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_reviews
    ADD CONSTRAINT business_product_reviews_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.business_products(id) ON DELETE CASCADE;


--
-- Name: business_product_stock_history business_product_stock_history_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_stock_history
    ADD CONSTRAINT business_product_stock_history_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: business_product_stock_history business_product_stock_history_variant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_stock_history
    ADD CONSTRAINT business_product_stock_history_variant_id_fkey FOREIGN KEY (variant_id) REFERENCES public.business_product_variants(id) ON DELETE CASCADE;


--
-- Name: business_product_variants business_product_variants_product_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_variants
    ADD CONSTRAINT business_product_variants_product_id_fkey FOREIGN KEY (product_id) REFERENCES public.business_products(id) ON DELETE CASCADE;


--
-- Name: business_products business_products_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_products
    ADD CONSTRAINT business_products_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_promo_codes business_promo_codes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_promo_codes
    ADD CONSTRAINT business_promo_codes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_quote_standards business_quote_standards_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quote_standards
    ADD CONSTRAINT business_quote_standards_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_quote_templates business_quote_templates_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quote_templates
    ADD CONSTRAINT business_quote_templates_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_quotes business_quotes_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quotes
    ADD CONSTRAINT business_quotes_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_quotes business_quotes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quotes
    ADD CONSTRAINT business_quotes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_quotes business_quotes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quotes
    ADD CONSTRAINT business_quotes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_recurring_billing business_recurring_billing_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_recurring_billing
    ADD CONSTRAINT business_recurring_billing_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_recurring_billing business_recurring_billing_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_recurring_billing
    ADD CONSTRAINT business_recurring_billing_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_revenue_summary business_revenue_summary_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_revenue_summary
    ADD CONSTRAINT business_revenue_summary_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_review_requests business_review_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_review_requests
    ADD CONSTRAINT business_review_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_reviews business_reviews_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_reviews
    ADD CONSTRAINT business_reviews_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_reviews business_reviews_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_reviews
    ADD CONSTRAINT business_reviews_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_reviews business_reviews_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_reviews
    ADD CONSTRAINT business_reviews_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_reviews business_reviews_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_reviews
    ADD CONSTRAINT business_reviews_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: business_reviews business_reviews_lead_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_reviews
    ADD CONSTRAINT business_reviews_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.business_leads(id) ON DELETE SET NULL;


--
-- Name: business_role_template_history business_role_template_history_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_role_template_history
    ADD CONSTRAINT business_role_template_history_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_role_template_history business_role_template_history_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_role_template_history
    ADD CONSTRAINT business_role_template_history_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_role_template_history business_role_template_history_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_role_template_history
    ADD CONSTRAINT business_role_template_history_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: business_role_templates business_role_templates_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_role_templates
    ADD CONSTRAINT business_role_templates_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_service_availability business_service_availability_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_availability
    ADD CONSTRAINT business_service_availability_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: business_service_availability business_service_availability_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_availability
    ADD CONSTRAINT business_service_availability_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_service_blocked_times business_service_blocked_times_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_blocked_times
    ADD CONSTRAINT business_service_blocked_times_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_service_blocked_times business_service_blocked_times_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_blocked_times
    ADD CONSTRAINT business_service_blocked_times_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: business_service_blocked_times business_service_blocked_times_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_blocked_times
    ADD CONSTRAINT business_service_blocked_times_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: business_service_blocked_times business_service_blocked_times_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_blocked_times
    ADD CONSTRAINT business_service_blocked_times_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_service_checklists business_service_checklists_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_checklists
    ADD CONSTRAINT business_service_checklists_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: business_service_checklists business_service_checklists_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_checklists
    ADD CONSTRAINT business_service_checklists_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_service_issues business_service_issues_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_issues
    ADD CONSTRAINT business_service_issues_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE CASCADE;


--
-- Name: business_service_issues business_service_issues_assigned_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_issues
    ADD CONSTRAINT business_service_issues_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_service_issues business_service_issues_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_issues
    ADD CONSTRAINT business_service_issues_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_service_issues business_service_issues_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_issues
    ADD CONSTRAINT business_service_issues_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_service_issues business_service_issues_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_issues
    ADD CONSTRAINT business_service_issues_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_service_location_members business_service_location_members_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_location_members
    ADD CONSTRAINT business_service_location_members_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.business_service_locations(id) ON DELETE CASCADE;


--
-- Name: business_service_location_members business_service_location_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_location_members
    ADD CONSTRAINT business_service_location_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_service_location_services business_service_location_services_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_location_services
    ADD CONSTRAINT business_service_location_services_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.business_service_locations(id) ON DELETE CASCADE;


--
-- Name: business_service_location_services business_service_location_services_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_location_services
    ADD CONSTRAINT business_service_location_services_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: business_service_locations business_service_locations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_locations
    ADD CONSTRAINT business_service_locations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_service_locations business_service_locations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_locations
    ADD CONSTRAINT business_service_locations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_service_locations business_service_locations_launched_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_locations
    ADD CONSTRAINT business_service_locations_launched_by_fkey FOREIGN KEY (launched_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_service_locations business_service_locations_manager_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_locations
    ADD CONSTRAINT business_service_locations_manager_user_id_fkey FOREIGN KEY (manager_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_service_metrics business_service_metrics_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_metrics
    ADD CONSTRAINT business_service_metrics_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_service_metrics business_service_metrics_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_metrics
    ADD CONSTRAINT business_service_metrics_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: business_service_offering_history business_service_offering_history_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_offering_history
    ADD CONSTRAINT business_service_offering_history_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_service_offering_history business_service_offering_history_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_offering_history
    ADD CONSTRAINT business_service_offering_history_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_service_offering_history business_service_offering_history_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_offering_history
    ADD CONSTRAINT business_service_offering_history_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: business_service_packages business_service_packages_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_packages
    ADD CONSTRAINT business_service_packages_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_service_policies business_service_policies_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_policies
    ADD CONSTRAINT business_service_policies_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_service_policies business_service_policies_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_policies
    ADD CONSTRAINT business_service_policies_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: business_service_policies business_service_policies_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_policies
    ADD CONSTRAINT business_service_policies_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: business_service_profiles business_service_profiles_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_profiles
    ADD CONSTRAINT business_service_profiles_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_service_staff business_service_staff_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_staff
    ADD CONSTRAINT business_service_staff_service_id_fkey FOREIGN KEY (service_id) REFERENCES public.business_services(id) ON DELETE CASCADE;


--
-- Name: business_service_staff business_service_staff_staff_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_staff
    ADD CONSTRAINT business_service_staff_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_services business_services_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_services
    ADD CONSTRAINT business_services_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_services business_services_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_services
    ADD CONSTRAINT business_services_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: business_services business_services_paused_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_services
    ADD CONSTRAINT business_services_paused_by_fkey FOREIGN KEY (paused_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_setup_progress business_setup_progress_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_setup_progress
    ADD CONSTRAINT business_setup_progress_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_shift_coverage_requests business_shift_coverage_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_coverage_requests
    ADD CONSTRAINT business_shift_coverage_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_shift_coverage_requests business_shift_coverage_requests_claimed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_coverage_requests
    ADD CONSTRAINT business_shift_coverage_requests_claimed_by_fkey FOREIGN KEY (claimed_by) REFERENCES public.users(id);


--
-- Name: business_shift_coverage_requests business_shift_coverage_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_coverage_requests
    ADD CONSTRAINT business_shift_coverage_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id);


--
-- Name: business_shift_coverage_requests business_shift_coverage_requests_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_coverage_requests
    ADD CONSTRAINT business_shift_coverage_requests_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.users(id);


--
-- Name: business_shift_handovers business_shift_handovers_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_handovers
    ADD CONSTRAINT business_shift_handovers_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_shift_handovers business_shift_handovers_from_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_handovers
    ADD CONSTRAINT business_shift_handovers_from_user_id_fkey FOREIGN KEY (from_user_id) REFERENCES public.users(id);


--
-- Name: business_shift_handovers business_shift_handovers_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_handovers
    ADD CONSTRAINT business_shift_handovers_to_user_id_fkey FOREIGN KEY (to_user_id) REFERENCES public.users(id);


--
-- Name: business_shift_reviews business_shift_reviews_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_reviews
    ADD CONSTRAINT business_shift_reviews_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_shift_reviews business_shift_reviews_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_reviews
    ADD CONSTRAINT business_shift_reviews_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: business_shift_swap_requests business_shift_swap_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_swap_requests
    ADD CONSTRAINT business_shift_swap_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_shift_swap_requests business_shift_swap_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_swap_requests
    ADD CONSTRAINT business_shift_swap_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_shift_swap_requests business_shift_swap_requests_requester_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_swap_requests
    ADD CONSTRAINT business_shift_swap_requests_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_shift_swap_requests business_shift_swap_requests_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_swap_requests
    ADD CONSTRAINT business_shift_swap_requests_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.business_staff_shifts(id) ON DELETE CASCADE;


--
-- Name: business_shift_swap_requests business_shift_swap_requests_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_swap_requests
    ADD CONSTRAINT business_shift_swap_requests_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_shift_template_shifts business_shift_template_shifts_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_template_shifts
    ADD CONSTRAINT business_shift_template_shifts_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id) ON DELETE SET NULL;


--
-- Name: business_shift_template_shifts business_shift_template_shifts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_template_shifts
    ADD CONSTRAINT business_shift_template_shifts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE SET NULL;


--
-- Name: business_shift_template_shifts business_shift_template_shifts_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_template_shifts
    ADD CONSTRAINT business_shift_template_shifts_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.business_shift_templates(id) ON DELETE CASCADE;


--
-- Name: business_shift_template_shifts business_shift_template_shifts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_template_shifts
    ADD CONSTRAINT business_shift_template_shifts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_shift_templates business_shift_templates_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_templates
    ADD CONSTRAINT business_shift_templates_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_shift_templates business_shift_templates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_templates
    ADD CONSTRAINT business_shift_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_shift_version_wage_private business_shift_version_wage_private_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_version_wage_private
    ADD CONSTRAINT business_shift_version_wage_private_version_id_fkey FOREIGN KEY (version_id) REFERENCES public.business_staff_shift_versions(id) ON DELETE CASCADE;


--
-- Name: business_skills business_skills_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_skills
    ADD CONSTRAINT business_skills_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_skills business_skills_skill_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_skills
    ADD CONSTRAINT business_skills_skill_id_fkey FOREIGN KEY (skill_id) REFERENCES public.skills_lookup(id) ON DELETE RESTRICT;


--
-- Name: business_staff_availability business_staff_availability_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_availability
    ADD CONSTRAINT business_staff_availability_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_staff_availability business_staff_availability_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_availability
    ADD CONSTRAINT business_staff_availability_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_staff_labor_profiles business_staff_labor_profiles_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_labor_profiles
    ADD CONSTRAINT business_staff_labor_profiles_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_staff_labor_profiles business_staff_labor_profiles_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_labor_profiles
    ADD CONSTRAINT business_staff_labor_profiles_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_staff_labor_profiles business_staff_labor_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_labor_profiles
    ADD CONSTRAINT business_staff_labor_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_staff_offline_devices business_staff_offline_devices_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_devices
    ADD CONSTRAINT business_staff_offline_devices_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_staff_offline_devices business_staff_offline_devices_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_devices
    ADD CONSTRAINT business_staff_offline_devices_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_staff_offline_devices business_staff_offline_devices_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_devices
    ADD CONSTRAINT business_staff_offline_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_staff_offline_punch_events business_staff_offline_punch_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_punch_events
    ADD CONSTRAINT business_staff_offline_punch_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_staff_offline_punch_events business_staff_offline_punch_events_device_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_punch_events
    ADD CONSTRAINT business_staff_offline_punch_events_device_id_fkey FOREIGN KEY (device_id) REFERENCES public.business_staff_offline_devices(id) ON DELETE CASCADE;


--
-- Name: business_staff_offline_punch_events business_staff_offline_punch_events_time_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_punch_events
    ADD CONSTRAINT business_staff_offline_punch_events_time_entry_id_fkey FOREIGN KEY (time_entry_id) REFERENCES public.business_time_entries(id) ON DELETE SET NULL;


--
-- Name: business_staff_offline_punch_events business_staff_offline_punch_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_punch_events
    ADD CONSTRAINT business_staff_offline_punch_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_staff_offline_punch_resolutions business_staff_offline_punch_resolutions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_punch_resolutions
    ADD CONSTRAINT business_staff_offline_punch_resolutions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_staff_offline_punch_resolutions business_staff_offline_punch_resolutions_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_punch_resolutions
    ADD CONSTRAINT business_staff_offline_punch_resolutions_event_id_fkey FOREIGN KEY (event_id) REFERENCES public.business_staff_offline_punch_events(event_id) ON DELETE CASCADE;


--
-- Name: business_staff_offline_punch_resolutions business_staff_offline_punch_resolutions_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_punch_resolutions
    ADD CONSTRAINT business_staff_offline_punch_resolutions_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_staff_schedule_changes business_staff_schedule_changes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_schedule_changes
    ADD CONSTRAINT business_staff_schedule_changes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_staff_schedule_changes business_staff_schedule_changes_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_schedule_changes
    ADD CONSTRAINT business_staff_schedule_changes_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_staff_schedule_changes business_staff_schedule_changes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_schedule_changes
    ADD CONSTRAINT business_staff_schedule_changes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_staff_shift_acknowledgements business_staff_shift_acknowledgements_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_acknowledgements
    ADD CONSTRAINT business_staff_shift_acknowledgements_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_staff_shift_acknowledgements business_staff_shift_acknowledgements_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_acknowledgements
    ADD CONSTRAINT business_staff_shift_acknowledgements_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: business_staff_shift_acknowledgements business_staff_shift_acknowledgements_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_acknowledgements
    ADD CONSTRAINT business_staff_shift_acknowledgements_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.business_staff_shifts(id) ON DELETE CASCADE;


--
-- Name: business_staff_shift_acknowledgements business_staff_shift_acknowledgements_shift_version_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_acknowledgements
    ADD CONSTRAINT business_staff_shift_acknowledgements_shift_version_id_fkey FOREIGN KEY (shift_version_id) REFERENCES public.business_staff_shift_versions(id) ON DELETE SET NULL;


--
-- Name: business_staff_shift_acknowledgements business_staff_shift_acknowledgements_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_acknowledgements
    ADD CONSTRAINT business_staff_shift_acknowledgements_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_staff_shift_versions business_staff_shift_versions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_versions
    ADD CONSTRAINT business_staff_shift_versions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_staff_shift_versions business_staff_shift_versions_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_versions
    ADD CONSTRAINT business_staff_shift_versions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE CASCADE;


--
-- Name: business_staff_shift_versions business_staff_shift_versions_shift_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_versions
    ADD CONSTRAINT business_staff_shift_versions_shift_id_fkey FOREIGN KEY (shift_id) REFERENCES public.business_staff_shifts(id) ON DELETE CASCADE;


--
-- Name: business_staff_shift_versions business_staff_shift_versions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_versions
    ADD CONSTRAINT business_staff_shift_versions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_staff_shifts business_staff_shifts_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shifts
    ADD CONSTRAINT business_staff_shifts_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_staff_shifts business_staff_shifts_career_onboarding_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shifts
    ADD CONSTRAINT business_staff_shifts_career_onboarding_run_id_fkey FOREIGN KEY (career_onboarding_run_id) REFERENCES public.career_onboarding_runs(id) ON DELETE SET NULL;


--
-- Name: business_staff_shifts business_staff_shifts_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shifts
    ADD CONSTRAINT business_staff_shifts_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id);


--
-- Name: business_staff_shifts business_staff_shifts_published_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shifts
    ADD CONSTRAINT business_staff_shifts_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_staff_shifts business_staff_shifts_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shifts
    ADD CONSTRAINT business_staff_shifts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE SET NULL;


--
-- Name: business_staff_shifts business_staff_shifts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shifts
    ADD CONSTRAINT business_staff_shifts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_tax_estimates business_tax_estimates_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_tax_estimates
    ADD CONSTRAINT business_tax_estimates_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_tax_estimates business_tax_estimates_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_tax_estimates
    ADD CONSTRAINT business_tax_estimates_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_team_acknowledgments business_team_acknowledgments_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_acknowledgments
    ADD CONSTRAINT business_team_acknowledgments_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.business_team_documents(id) ON DELETE CASCADE;


--
-- Name: business_team_acknowledgments business_team_acknowledgments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_acknowledgments
    ADD CONSTRAINT business_team_acknowledgments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_team_documents business_team_documents_assignee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_documents
    ADD CONSTRAINT business_team_documents_assignee_id_fkey FOREIGN KEY (assignee_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_team_documents business_team_documents_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_documents
    ADD CONSTRAINT business_team_documents_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_team_documents business_team_documents_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_documents
    ADD CONSTRAINT business_team_documents_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: business_team_documents business_team_documents_published_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_documents
    ADD CONSTRAINT business_team_documents_published_by_fkey FOREIGN KEY (published_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_team_task_events business_team_task_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_task_events
    ADD CONSTRAINT business_team_task_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_team_task_events business_team_task_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_task_events
    ADD CONSTRAINT business_team_task_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_team_task_events business_team_task_events_from_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_task_events
    ADD CONSTRAINT business_team_task_events_from_user_id_fkey FOREIGN KEY (from_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_team_task_events business_team_task_events_to_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_task_events
    ADD CONSTRAINT business_team_task_events_to_user_id_fkey FOREIGN KEY (to_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_team_tasks business_team_tasks_assignee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_tasks
    ADD CONSTRAINT business_team_tasks_assignee_id_fkey FOREIGN KEY (assignee_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_team_tasks business_team_tasks_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_tasks
    ADD CONSTRAINT business_team_tasks_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_team_tasks business_team_tasks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_tasks
    ADD CONSTRAINT business_team_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_team_tasks business_team_tasks_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_tasks
    ADD CONSTRAINT business_team_tasks_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE SET NULL;


--
-- Name: business_time_entries business_time_entries_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entries
    ADD CONSTRAINT business_time_entries_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_entries business_time_entries_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entries
    ADD CONSTRAINT business_time_entries_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_time_entries business_time_entries_location_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entries
    ADD CONSTRAINT business_time_entries_location_id_fkey FOREIGN KEY (location_id) REFERENCES public.restaurant_locations(id);


--
-- Name: business_time_entries business_time_entries_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entries
    ADD CONSTRAINT business_time_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_entries business_time_entries_voided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entries
    ADD CONSTRAINT business_time_entries_voided_by_fkey FOREIGN KEY (voided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_entry_corrections business_time_entry_corrections_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_corrections
    ADD CONSTRAINT business_time_entry_corrections_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_time_entry_corrections business_time_entry_corrections_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_corrections
    ADD CONSTRAINT business_time_entry_corrections_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_entry_corrections business_time_entry_corrections_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_corrections
    ADD CONSTRAINT business_time_entry_corrections_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.business_time_entries(id) ON DELETE CASCADE;


--
-- Name: business_time_entry_corrections business_time_entry_corrections_requester_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_corrections
    ADD CONSTRAINT business_time_entry_corrections_requester_user_id_fkey FOREIGN KEY (requester_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_entry_edits business_time_entry_edits_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_edits
    ADD CONSTRAINT business_time_entry_edits_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_entry_edits business_time_entry_edits_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_edits
    ADD CONSTRAINT business_time_entry_edits_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_time_entry_edits business_time_entry_edits_editor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_edits
    ADD CONSTRAINT business_time_entry_edits_editor_user_id_fkey FOREIGN KEY (editor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_entry_edits business_time_entry_edits_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_edits
    ADD CONSTRAINT business_time_entry_edits_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES public.business_time_entries(id) ON DELETE CASCADE;


--
-- Name: business_time_off_accrual_events business_time_off_accrual_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_accrual_events
    ADD CONSTRAINT business_time_off_accrual_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_time_off_accrual_events business_time_off_accrual_events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_accrual_events
    ADD CONSTRAINT business_time_off_accrual_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_off_accrual_events business_time_off_accrual_events_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_accrual_events
    ADD CONSTRAINT business_time_off_accrual_events_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.business_time_off_requests(id) ON DELETE SET NULL;


--
-- Name: business_time_off_accrual_events business_time_off_accrual_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_accrual_events
    ADD CONSTRAINT business_time_off_accrual_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_time_off_balances business_time_off_balances_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_balances
    ADD CONSTRAINT business_time_off_balances_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_time_off_balances business_time_off_balances_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_balances
    ADD CONSTRAINT business_time_off_balances_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_time_off_policies business_time_off_policies_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_policies
    ADD CONSTRAINT business_time_off_policies_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_time_off_policies business_time_off_policies_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_policies
    ADD CONSTRAINT business_time_off_policies_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_off_policies business_time_off_policies_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_policies
    ADD CONSTRAINT business_time_off_policies_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: business_time_off_requests business_time_off_requests_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_requests
    ADD CONSTRAINT business_time_off_requests_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_time_off_requests business_time_off_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_requests
    ADD CONSTRAINT business_time_off_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_time_off_requests business_time_off_requests_restaurant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_requests
    ADD CONSTRAINT business_time_off_requests_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES public.food_restaurants(id) ON DELETE SET NULL;


--
-- Name: business_time_off_requests business_time_off_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_requests
    ADD CONSTRAINT business_time_off_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_webhooks business_webhooks_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_webhooks
    ADD CONSTRAINT business_webhooks_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_webhooks business_webhooks_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_webhooks
    ADD CONSTRAINT business_webhooks_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.users(id);


--
-- Name: business_work_exceptions business_work_exceptions_acknowledged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions
    ADD CONSTRAINT business_work_exceptions_acknowledged_by_fkey FOREIGN KEY (acknowledged_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_work_exceptions business_work_exceptions_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions
    ADD CONSTRAINT business_work_exceptions_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.business_appointments(id) ON DELETE SET NULL;


--
-- Name: business_work_exceptions business_work_exceptions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions
    ADD CONSTRAINT business_work_exceptions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_work_exceptions business_work_exceptions_conversation_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions
    ADD CONSTRAINT business_work_exceptions_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.support_conversations(id) ON DELETE SET NULL;


--
-- Name: business_work_exceptions business_work_exceptions_raised_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions
    ADD CONSTRAINT business_work_exceptions_raised_by_fkey FOREIGN KEY (raised_by) REFERENCES public.users(id);


--
-- Name: business_work_exceptions business_work_exceptions_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions
    ADD CONSTRAINT business_work_exceptions_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_work_exceptions business_work_exceptions_routed_to_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions
    ADD CONSTRAINT business_work_exceptions_routed_to_fkey FOREIGN KEY (routed_to) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: business_work_inbox_state business_work_inbox_state_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_inbox_state
    ADD CONSTRAINT business_work_inbox_state_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: business_work_inbox_state business_work_inbox_state_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_inbox_state
    ADD CONSTRAINT business_work_inbox_state_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: businesses businesses_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.businesses
    ADD CONSTRAINT businesses_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: calendar_audit_log calendar_audit_log_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.calendar_audit_log
    ADD CONSTRAINT calendar_audit_log_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL;


--
-- Name: calendar_audit_log calendar_audit_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.calendar_audit_log
    ADD CONSTRAINT calendar_audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: calendar_notifications calendar_notifications_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.calendar_notifications
    ADD CONSTRAINT calendar_notifications_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE CASCADE;


--
-- Name: calendar_notifications calendar_notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.calendar_notifications
    ADD CONSTRAINT calendar_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: cancellation_audit_log cancellation_audit_log_cancelled_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_audit_log
    ADD CONSTRAINT cancellation_audit_log_cancelled_by_id_fkey FOREIGN KEY (cancelled_by_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: cancellation_audit_log cancellation_audit_log_counterparty_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_audit_log
    ADD CONSTRAINT cancellation_audit_log_counterparty_id_fkey FOREIGN KEY (counterparty_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: cancellation_audit_log cancellation_audit_log_impersonated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_audit_log
    ADD CONSTRAINT cancellation_audit_log_impersonated_by_fkey FOREIGN KEY (impersonated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: cancellation_audit_log cancellation_audit_log_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_audit_log
    ADD CONSTRAINT cancellation_audit_log_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: cancellation_fees cancellation_fees_audit_log_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_fees
    ADD CONSTRAINT cancellation_fees_audit_log_id_fkey FOREIGN KEY (audit_log_id) REFERENCES public.cancellation_audit_log(id) ON DELETE SET NULL;


--
-- Name: cancellation_fees cancellation_fees_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_fees
    ADD CONSTRAINT cancellation_fees_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.jobs(id) ON DELETE CASCADE;


--
-- Name: cancellation_fees cancellation_fees_payee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_fees
    ADD CONSTRAINT cancellation_fees_payee_id_fkey FOREIGN KEY (payee_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: cancellation_fees cancellation_fees_payer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_fees
    ADD CONSTRAINT cancellation_fees_payer_id_fkey FOREIGN KEY (payer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: canned_responses canned_responses_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.canned_responses
    ADD CONSTRAINT canned_responses_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: canned_responses canned_responses_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.canned_responses
    ADD CONSTRAINT canned_responses_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_agency_links career_agency_links_agency_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_agency_links
    ADD CONSTRAINT career_agency_links_agency_business_id_fkey FOREIGN KEY (agency_business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_agency_links career_agency_links_client_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_agency_links
    ADD CONSTRAINT career_agency_links_client_business_id_fkey FOREIGN KEY (client_business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_agency_links career_agency_links_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_agency_links
    ADD CONSTRAINT career_agency_links_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_agency_links career_agency_links_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_agency_links
    ADD CONSTRAINT career_agency_links_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_agency_links career_agency_links_revoked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_agency_links
    ADD CONSTRAINT career_agency_links_revoked_by_fkey FOREIGN KEY (revoked_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_ai_match_scores career_ai_match_scores_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_match_scores
    ADD CONSTRAINT career_ai_match_scores_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: career_ai_match_scores career_ai_match_scores_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_match_scores
    ADD CONSTRAINT career_ai_match_scores_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.career_ai_runs(id) ON DELETE SET NULL;


--
-- Name: career_ai_ranking_blocks career_ai_ranking_blocks_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_ranking_blocks
    ADD CONSTRAINT career_ai_ranking_blocks_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_ai_ranking_markets career_ai_ranking_markets_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_ranking_markets
    ADD CONSTRAINT career_ai_ranking_markets_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_ai_ranking_notices career_ai_ranking_notices_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_ranking_notices
    ADD CONSTRAINT career_ai_ranking_notices_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_ai_runs career_ai_runs_accepted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_runs
    ADD CONSTRAINT career_ai_runs_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_ai_runs career_ai_runs_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_runs
    ADD CONSTRAINT career_ai_runs_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE SET NULL;


--
-- Name: career_application_events career_application_events_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_application_events
    ADD CONSTRAINT career_application_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_application_events career_application_events_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_application_events
    ADD CONSTRAINT career_application_events_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: career_applications career_applications_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_applications
    ADD CONSTRAINT career_applications_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_applications career_applications_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_applications
    ADD CONSTRAINT career_applications_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_applications career_applications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_applications
    ADD CONSTRAINT career_applications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_background_check_events career_background_check_events_background_check_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_check_events
    ADD CONSTRAINT career_background_check_events_background_check_id_fkey FOREIGN KEY (background_check_id) REFERENCES public.career_background_checks(id) ON DELETE CASCADE;


--
-- Name: career_background_checks career_background_checks_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_checks
    ADD CONSTRAINT career_background_checks_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: career_background_checks career_background_checks_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_checks
    ADD CONSTRAINT career_background_checks_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_background_checks career_background_checks_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_checks
    ADD CONSTRAINT career_background_checks_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.career_offers(id) ON DELETE CASCADE;


--
-- Name: career_background_checks career_background_checks_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_checks
    ADD CONSTRAINT career_background_checks_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_background_checks career_background_checks_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_checks
    ADD CONSTRAINT career_background_checks_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_boosts career_boosts_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_boosts
    ADD CONSTRAINT career_boosts_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_boosts career_boosts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_boosts
    ADD CONSTRAINT career_boosts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_boosts career_boosts_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_boosts
    ADD CONSTRAINT career_boosts_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_business_settings career_business_settings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_business_settings
    ADD CONSTRAINT career_business_settings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_business_settings career_business_settings_permissible_purpose_certified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_business_settings
    ADD CONSTRAINT career_business_settings_permissible_purpose_certified_by_fkey FOREIGN KEY (permissible_purpose_certified_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_business_settings career_business_settings_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_business_settings
    ADD CONSTRAINT career_business_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_calendar_connections career_calendar_connections_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_calendar_connections
    ADD CONSTRAINT career_calendar_connections_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_calendar_oauth_states career_calendar_oauth_states_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_calendar_oauth_states
    ADD CONSTRAINT career_calendar_oauth_states_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_candidate_alert_hits career_candidate_alert_hits_alert_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_candidate_alert_hits
    ADD CONSTRAINT career_candidate_alert_hits_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES public.career_candidate_alerts(id) ON DELETE CASCADE;


--
-- Name: career_candidate_alert_hits career_candidate_alert_hits_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_candidate_alert_hits
    ADD CONSTRAINT career_candidate_alert_hits_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_candidate_alerts career_candidate_alerts_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_candidate_alerts
    ADD CONSTRAINT career_candidate_alerts_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_candidate_alerts career_candidate_alerts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_candidate_alerts
    ADD CONSTRAINT career_candidate_alerts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_candidate_alerts career_candidate_alerts_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_candidate_alerts
    ADD CONSTRAINT career_candidate_alerts_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_company_answers career_company_answers_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_answers
    ADD CONSTRAINT career_company_answers_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_company_answers career_company_answers_moderated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_answers
    ADD CONSTRAINT career_company_answers_moderated_by_fkey FOREIGN KEY (moderated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_company_answers career_company_answers_question_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_answers
    ADD CONSTRAINT career_company_answers_question_id_fkey FOREIGN KEY (question_id) REFERENCES public.career_company_questions(id) ON DELETE CASCADE;


--
-- Name: career_company_questions career_company_questions_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_questions
    ADD CONSTRAINT career_company_questions_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_company_questions career_company_questions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_questions
    ADD CONSTRAINT career_company_questions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_company_questions career_company_questions_moderated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_questions
    ADD CONSTRAINT career_company_questions_moderated_by_fkey FOREIGN KEY (moderated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_company_review_reports career_company_review_reports_reporter_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_review_reports
    ADD CONSTRAINT career_company_review_reports_reporter_user_id_fkey FOREIGN KEY (reporter_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_company_review_reports career_company_review_reports_review_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_review_reports
    ADD CONSTRAINT career_company_review_reports_review_id_fkey FOREIGN KEY (review_id) REFERENCES public.career_company_reviews(id) ON DELETE CASCADE;


--
-- Name: career_company_reviews career_company_reviews_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_reviews
    ADD CONSTRAINT career_company_reviews_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_company_reviews career_company_reviews_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_reviews
    ADD CONSTRAINT career_company_reviews_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_company_reviews career_company_reviews_employer_response_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_reviews
    ADD CONSTRAINT career_company_reviews_employer_response_by_fkey FOREIGN KEY (employer_response_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_company_reviews career_company_reviews_moderated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_reviews
    ADD CONSTRAINT career_company_reviews_moderated_by_fkey FOREIGN KEY (moderated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_email_outbox career_email_outbox_notification_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_email_outbox
    ADD CONSTRAINT career_email_outbox_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES public.notifications(id) ON DELETE CASCADE;


--
-- Name: career_email_outbox career_email_outbox_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_email_outbox
    ADD CONSTRAINT career_email_outbox_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_employer_follows career_employer_follows_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_follows
    ADD CONSTRAINT career_employer_follows_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_employer_follows career_employer_follows_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_follows
    ADD CONSTRAINT career_employer_follows_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_employer_profiles career_employer_profiles_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_profiles
    ADD CONSTRAINT career_employer_profiles_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_employer_profiles career_employer_profiles_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_profiles
    ADD CONSTRAINT career_employer_profiles_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_employer_subscriptions career_employer_subscriptions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_subscriptions
    ADD CONSTRAINT career_employer_subscriptions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_employer_subscriptions career_employer_subscriptions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_subscriptions
    ADD CONSTRAINT career_employer_subscriptions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_eor_assignments career_eor_assignments_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_eor_assignments
    ADD CONSTRAINT career_eor_assignments_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE SET NULL;


--
-- Name: career_eor_assignments career_eor_assignments_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_eor_assignments
    ADD CONSTRAINT career_eor_assignments_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_eor_assignments career_eor_assignments_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_eor_assignments
    ADD CONSTRAINT career_eor_assignments_member_id_fkey FOREIGN KEY (member_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: career_eor_assignments career_eor_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_eor_assignments
    ADD CONSTRAINT career_eor_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_eor_markets career_eor_markets_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_eor_markets
    ADD CONSTRAINT career_eor_markets_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_fact_disputes career_fact_disputes_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_fact_disputes
    ADD CONSTRAINT career_fact_disputes_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_fact_disputes career_fact_disputes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_fact_disputes
    ADD CONSTRAINT career_fact_disputes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_fairness_reports career_fairness_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_fairness_reports
    ADD CONSTRAINT career_fairness_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_follow_notify_progress career_follow_notify_progress_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_follow_notify_progress
    ADD CONSTRAINT career_follow_notify_progress_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_guest_apply_requests career_guest_apply_requests_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_guest_apply_requests
    ADD CONSTRAINT career_guest_apply_requests_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE SET NULL;


--
-- Name: career_guest_apply_requests career_guest_apply_requests_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_guest_apply_requests
    ADD CONSTRAINT career_guest_apply_requests_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_hiring_events career_hiring_events_brand_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_events
    ADD CONSTRAINT career_hiring_events_brand_id_fkey FOREIGN KEY (brand_id) REFERENCES public.restaurant_brands(id) ON DELETE CASCADE;


--
-- Name: career_hiring_events career_hiring_events_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_events
    ADD CONSTRAINT career_hiring_events_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_hiring_events career_hiring_events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_events
    ADD CONSTRAINT career_hiring_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_hiring_scopes career_hiring_scopes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_scopes
    ADD CONSTRAINT career_hiring_scopes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_hiring_scopes career_hiring_scopes_granted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_scopes
    ADD CONSTRAINT career_hiring_scopes_granted_by_fkey FOREIGN KEY (granted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_hiring_scopes career_hiring_scopes_membership_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_scopes
    ADD CONSTRAINT career_hiring_scopes_membership_id_fkey FOREIGN KEY (membership_id) REFERENCES public.business_members(id) ON DELETE CASCADE;


--
-- Name: career_hiring_scopes career_hiring_scopes_region_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_scopes
    ADD CONSTRAINT career_hiring_scopes_region_id_fkey FOREIGN KEY (region_id) REFERENCES public.restaurant_regions(id) ON DELETE CASCADE;


--
-- Name: career_interview_availability career_interview_availability_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_availability
    ADD CONSTRAINT career_interview_availability_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_interview_availability career_interview_availability_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_availability
    ADD CONSTRAINT career_interview_availability_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_interview_notes career_interview_notes_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_notes
    ADD CONSTRAINT career_interview_notes_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_interview_notes career_interview_notes_interview_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_notes
    ADD CONSTRAINT career_interview_notes_interview_id_fkey FOREIGN KEY (interview_id) REFERENCES public.career_interviews(id) ON DELETE CASCADE;


--
-- Name: career_interview_proposal_slots career_interview_proposal_slots_proposal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposal_slots
    ADD CONSTRAINT career_interview_proposal_slots_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES public.career_interview_proposals(id) ON DELETE CASCADE;


--
-- Name: career_interview_proposals career_interview_proposals_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposals
    ADD CONSTRAINT career_interview_proposals_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: career_interview_proposals career_interview_proposals_booked_interview_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposals
    ADD CONSTRAINT career_interview_proposals_booked_interview_id_fkey FOREIGN KEY (booked_interview_id) REFERENCES public.career_interviews(id) ON DELETE SET NULL;


--
-- Name: career_interview_proposals career_interview_proposals_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposals
    ADD CONSTRAINT career_interview_proposals_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_interview_proposals career_interview_proposals_interviewer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposals
    ADD CONSTRAINT career_interview_proposals_interviewer_user_id_fkey FOREIGN KEY (interviewer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_interview_proposals career_interview_proposals_reschedule_of_interview_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposals
    ADD CONSTRAINT career_interview_proposals_reschedule_of_interview_id_fkey FOREIGN KEY (reschedule_of_interview_id) REFERENCES public.career_interviews(id) ON DELETE SET NULL;


--
-- Name: career_interview_slots career_interview_slots_hiring_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_slots
    ADD CONSTRAINT career_interview_slots_hiring_event_id_fkey FOREIGN KEY (hiring_event_id) REFERENCES public.career_hiring_events(id) ON DELETE CASCADE;


--
-- Name: career_interviews career_interviews_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interviews
    ADD CONSTRAINT career_interviews_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: career_interviews career_interviews_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interviews
    ADD CONSTRAINT career_interviews_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_interviews career_interviews_interviewer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interviews
    ADD CONSTRAINT career_interviews_interviewer_user_id_fkey FOREIGN KEY (interviewer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_interviews career_interviews_rescheduled_from_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interviews
    ADD CONSTRAINT career_interviews_rescheduled_from_id_fkey FOREIGN KEY (rescheduled_from_id) REFERENCES public.career_interviews(id) ON DELETE SET NULL;


--
-- Name: career_invitation_locks career_invitation_locks_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_invitation_locks
    ADD CONSTRAINT career_invitation_locks_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_invitations career_invitations_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_invitations
    ADD CONSTRAINT career_invitations_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_invitations career_invitations_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_invitations
    ADD CONSTRAINT career_invitations_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_invitations career_invitations_sent_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_invitations
    ADD CONSTRAINT career_invitations_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_invitations career_invitations_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_invitations
    ADD CONSTRAINT career_invitations_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_job_alert_deliveries career_job_alert_deliveries_alert_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_job_alert_deliveries
    ADD CONSTRAINT career_job_alert_deliveries_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES public.career_job_alerts(id) ON DELETE CASCADE;


--
-- Name: career_job_alert_deliveries career_job_alert_deliveries_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_job_alert_deliveries
    ADD CONSTRAINT career_job_alert_deliveries_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_job_alerts career_job_alerts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_job_alerts
    ADD CONSTRAINT career_job_alerts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_message_reports career_message_reports_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_reports
    ADD CONSTRAINT career_message_reports_message_id_fkey FOREIGN KEY (message_id) REFERENCES public.career_messages(id) ON DELETE CASCADE;


--
-- Name: career_message_reports career_message_reports_reporter_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_reports
    ADD CONSTRAINT career_message_reports_reporter_user_id_fkey FOREIGN KEY (reporter_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_message_reports career_message_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_reports
    ADD CONSTRAINT career_message_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_message_templates career_message_templates_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_templates
    ADD CONSTRAINT career_message_templates_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_message_templates career_message_templates_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_templates
    ADD CONSTRAINT career_message_templates_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_message_threads career_message_threads_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_threads
    ADD CONSTRAINT career_message_threads_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: career_messages career_messages_hidden_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_messages
    ADD CONSTRAINT career_messages_hidden_by_fkey FOREIGN KEY (hidden_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_messages career_messages_sender_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_messages
    ADD CONSTRAINT career_messages_sender_user_id_fkey FOREIGN KEY (sender_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_messages career_messages_thread_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_messages
    ADD CONSTRAINT career_messages_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.career_message_threads(id) ON DELETE CASCADE;


--
-- Name: career_offer_compensation_private career_offer_compensation_private_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_offer_compensation_private
    ADD CONSTRAINT career_offer_compensation_private_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.career_offers(id) ON DELETE CASCADE;


--
-- Name: career_offers career_offers_above_range_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_offers
    ADD CONSTRAINT career_offers_above_range_approved_by_fkey FOREIGN KEY (above_range_approved_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_offers career_offers_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_offers
    ADD CONSTRAINT career_offers_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: career_offers career_offers_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_offers
    ADD CONSTRAINT career_offers_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_onboarding_runs career_onboarding_runs_acting_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_runs
    ADD CONSTRAINT career_onboarding_runs_acting_user_id_fkey FOREIGN KEY (acting_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_onboarding_runs career_onboarding_runs_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_runs
    ADD CONSTRAINT career_onboarding_runs_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE CASCADE;


--
-- Name: career_onboarding_runs career_onboarding_runs_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_runs
    ADD CONSTRAINT career_onboarding_runs_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_onboarding_runs career_onboarding_runs_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_runs
    ADD CONSTRAINT career_onboarding_runs_member_id_fkey FOREIGN KEY (member_id) REFERENCES public.business_members(id) ON DELETE SET NULL;


--
-- Name: career_onboarding_runs career_onboarding_runs_offer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_runs
    ADD CONSTRAINT career_onboarding_runs_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES public.career_offers(id) ON DELETE CASCADE;


--
-- Name: career_onboarding_runs career_onboarding_runs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_runs
    ADD CONSTRAINT career_onboarding_runs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_onboarding_steps career_onboarding_steps_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_steps
    ADD CONSTRAINT career_onboarding_steps_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.career_onboarding_runs(id) ON DELETE CASCADE;


--
-- Name: career_opening_background_private career_opening_background_private_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_background_private
    ADD CONSTRAINT career_opening_background_private_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_opening_metrics_daily career_opening_metrics_daily_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_metrics_daily
    ADD CONSTRAINT career_opening_metrics_daily_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_opening_reports career_opening_reports_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_reports
    ADD CONSTRAINT career_opening_reports_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_opening_reports career_opening_reports_reporter_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_reports
    ADD CONSTRAINT career_opening_reports_reporter_user_id_fkey FOREIGN KEY (reporter_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_opening_reports career_opening_reports_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_reports
    ADD CONSTRAINT career_opening_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_openings career_openings_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_openings
    ADD CONSTRAINT career_openings_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_openings career_openings_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_openings
    ADD CONSTRAINT career_openings_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_openings career_openings_postal_centroid_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_openings
    ADD CONSTRAINT career_openings_postal_centroid_id_fkey FOREIGN KEY (postal_centroid_id) REFERENCES public.geo_postal_centroids(id) ON DELETE SET NULL;


--
-- Name: career_openings career_openings_posted_by_agency_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_openings
    ADD CONSTRAINT career_openings_posted_by_agency_id_fkey FOREIGN KEY (posted_by_agency_id) REFERENCES public.businesses(id) ON DELETE SET NULL;


--
-- Name: career_openings career_openings_removed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_openings
    ADD CONSTRAINT career_openings_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_pay_rules career_pay_rules_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_pay_rules
    ADD CONSTRAINT career_pay_rules_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_pay_rules career_pay_rules_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_pay_rules
    ADD CONSTRAINT career_pay_rules_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_profile_access_log career_profile_access_log_application_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_access_log
    ADD CONSTRAINT career_profile_access_log_application_id_fkey FOREIGN KEY (application_id) REFERENCES public.career_applications(id) ON DELETE SET NULL;


--
-- Name: career_profile_access_log career_profile_access_log_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_access_log
    ADD CONSTRAINT career_profile_access_log_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_profile_access_log career_profile_access_log_subject_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_access_log
    ADD CONSTRAINT career_profile_access_log_subject_user_id_fkey FOREIGN KEY (subject_user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_profile_access_log career_profile_access_log_viewer_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_access_log
    ADD CONSTRAINT career_profile_access_log_viewer_user_id_fkey FOREIGN KEY (viewer_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_profile_education career_profile_education_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_education
    ADD CONSTRAINT career_profile_education_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_profile_facts career_profile_facts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_facts
    ADD CONSTRAINT career_profile_facts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_profile_licenses career_profile_licenses_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_licenses
    ADD CONSTRAINT career_profile_licenses_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_profile_mutes career_profile_mutes_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_mutes
    ADD CONSTRAINT career_profile_mutes_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_profile_mutes career_profile_mutes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_mutes
    ADD CONSTRAINT career_profile_mutes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_profile_screener_defaults career_profile_screener_defaults_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_screener_defaults
    ADD CONSTRAINT career_profile_screener_defaults_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_profile_share_current career_profile_share_current_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_share_current
    ADD CONSTRAINT career_profile_share_current_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_profile_share_events career_profile_share_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_share_events
    ADD CONSTRAINT career_profile_share_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_profile_work_history career_profile_work_history_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_work_history
    ADD CONSTRAINT career_profile_work_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_profiles career_profiles_postal_centroid_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profiles
    ADD CONSTRAINT career_profiles_postal_centroid_id_fkey FOREIGN KEY (postal_centroid_id) REFERENCES public.geo_postal_centroids(id) ON DELETE SET NULL;


--
-- Name: career_profiles career_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profiles
    ADD CONSTRAINT career_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_referral_attributions career_referral_attributions_attributed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_attributions
    ADD CONSTRAINT career_referral_attributions_attributed_by_fkey FOREIGN KEY (attributed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_referral_attributions career_referral_attributions_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_attributions
    ADD CONSTRAINT career_referral_attributions_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_referral_attributions career_referral_attributions_code_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_attributions
    ADD CONSTRAINT career_referral_attributions_code_id_fkey FOREIGN KEY (code_id) REFERENCES public.career_referral_codes(id) ON DELETE CASCADE;


--
-- Name: career_referral_codes career_referral_codes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_codes
    ADD CONSTRAINT career_referral_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_referral_commissions career_referral_commissions_attribution_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_commissions
    ADD CONSTRAINT career_referral_commissions_attribution_id_fkey FOREIGN KEY (attribution_id) REFERENCES public.career_referral_attributions(id) ON DELETE CASCADE;


--
-- Name: career_referral_commissions career_referral_commissions_first_approver_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_commissions
    ADD CONSTRAINT career_referral_commissions_first_approver_fkey FOREIGN KEY (first_approver) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_referral_commissions career_referral_commissions_second_approver_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_commissions
    ADD CONSTRAINT career_referral_commissions_second_approver_fkey FOREIGN KEY (second_approver) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_retention_rules career_retention_rules_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_retention_rules
    ADD CONSTRAINT career_retention_rules_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_retention_rules career_retention_rules_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_retention_rules
    ADD CONSTRAINT career_retention_rules_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_salary_reports career_salary_reports_author_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_salary_reports
    ADD CONSTRAINT career_salary_reports_author_user_id_fkey FOREIGN KEY (author_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_salary_reports career_salary_reports_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_salary_reports
    ADD CONSTRAINT career_salary_reports_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_saved_jobs career_saved_jobs_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_saved_jobs
    ADD CONSTRAINT career_saved_jobs_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_saved_jobs career_saved_jobs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_saved_jobs
    ADD CONSTRAINT career_saved_jobs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_screener_questions career_screener_questions_opening_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_screener_questions
    ADD CONSTRAINT career_screener_questions_opening_id_fkey FOREIGN KEY (opening_id) REFERENCES public.career_openings(id) ON DELETE CASCADE;


--
-- Name: career_talent_search_locks career_talent_search_locks_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_search_locks
    ADD CONSTRAINT career_talent_search_locks_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_talent_search_locks career_talent_search_locks_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_search_locks
    ADD CONSTRAINT career_talent_search_locks_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_talent_shortlist_members career_talent_shortlist_members_added_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_shortlist_members
    ADD CONSTRAINT career_talent_shortlist_members_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: career_talent_shortlist_members career_talent_shortlist_members_shortlist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_shortlist_members
    ADD CONSTRAINT career_talent_shortlist_members_shortlist_id_fkey FOREIGN KEY (shortlist_id) REFERENCES public.career_talent_shortlists(id) ON DELETE CASCADE;


--
-- Name: career_talent_shortlist_members career_talent_shortlist_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_shortlist_members
    ADD CONSTRAINT career_talent_shortlist_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: career_talent_shortlists career_talent_shortlists_business_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_shortlists
    ADD CONSTRAINT career_talent_shortlists_business_id_fkey FOREIGN KEY (business_id) REFERENCES public.businesses(id) ON DELETE CASCADE;


--
-- Name: career_talent_shortlists career_talent_shortlists_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_shortlists
    ADD CONSTRAINT career_talent_shortlists_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: cart_approvals cart_approvals_cart_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cart_approvals
    ADD CONSTRAINT cart_approvals_cart_id_fkey FOREIGN KEY (cart_id) REFERENCES public.shopping_carts(id) ON DELETE CASCADE;


--
-- Name: cart_approvals cart_approvals_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cart_approvals
    ADD CONSTRAINT cart_approvals_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: cart_approvals cart_approvals_shared_cart_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cart_approvals
    ADD CONSTRAINT cart_approvals_shared_cart_id_fkey FOREIGN KEY (shared_cart_id) REFERENCES public.shared_carts(id) ON DELETE CASCADE;


--
-- Name: restaurant_declared_cash_tips cash_tips_restaurant_location_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_declared_cash_tips
    ADD CONSTRAINT cash_tips_restaurant_location_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id);


--
-- Name: catalog_status_history catalog_status_history_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.catalog_status_history
    ADD CONSTRAINT catalog_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: categories categories_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.categories(id);


--
-- Name: ccpa_data_exports ccpa_data_exports_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_data_exports
    ADD CONSTRAINT ccpa_data_exports_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.ccpa_data_requests(id) ON DELETE CASCADE;


--
-- Name: ccpa_data_exports ccpa_data_exports_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_data_exports
    ADD CONSTRAINT ccpa_data_exports_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: ccpa_data_requests ccpa_data_requests_fulfilled_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_data_requests
    ADD CONSTRAINT ccpa_data_requests_fulfilled_by_id_fkey FOREIGN KEY (fulfilled_by_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: ccpa_data_requests ccpa_data_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_data_requests
    ADD CONSTRAINT ccpa_data_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: ccpa_erasure_jobs ccpa_erasure_jobs_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_erasure_jobs
    ADD CONSTRAINT ccpa_erasure_jobs_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.ccpa_data_requests(id) ON DELETE RESTRICT;


--
-- Name: ccpa_erasure_jobs ccpa_erasure_jobs_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_erasure_jobs
    ADD CONSTRAINT ccpa_erasure_jobs_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: chat_agreement_responses chat_agreement_responses_agreement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_agreement_responses
    ADD CONSTRAINT chat_agreement_responses_agreement_id_fkey FOREIGN KEY (agreement_id) REFERENCES public.chat_agreements(id) ON DELETE CASCADE;


--
-- Name: chat_message_queue chat_message_queue_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_message_queue
    ADD CONSTRAINT chat_message_queue_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_profile_chat_inbound(id) ON DELETE CASCADE;


--
-- Name: chat_monitoring_log chat_monitoring_log_helper_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_monitoring_log
    ADD CONSTRAINT chat_monitoring_log_helper_id_fkey FOREIGN KEY (helper_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: chat_monitoring_log chat_monitoring_log_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_monitoring_log
    ADD CONSTRAINT chat_monitoring_log_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.guest_profile_chat_inbound(id) ON DELETE CASCADE;


--
-- Name: chat_monitoring_log chat_monitoring_log_triggered_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_monitoring_log
    ADD CONSTRAINT chat_monitoring_log_triggered_by_user_id_fkey FOREIGN KEY (triggered_by_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: checklist_items checklist_items_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.checklist_items
    ADD CONSTRAINT checklist_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: restaurant_checklist_runs checklist_run_store_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_runs
    ADD CONSTRAINT checklist_run_store_fk FOREIGN KEY (restaurant_id, location_id) REFERENCES public.restaurant_locations(restaurant_id, id);


--
-- Name: classification_review_queue classification_review_queue_proposed_node_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.classification_review_queue
    ADD CONSTRAINT classification_review_queue_proposed_node_id_fkey FOREIGN KEY (proposed_node_id) REFERENCES public.demand_taxonomy_nodes(id);


--
-- Name: classification_review_queue classification_review_queue_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.classification_review_queue
    ADD CONSTRAINT classification_review_queue_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: clinic_access_log clinic_access_log_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_access_log
    ADD CONSTRAINT clinic_access_log_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: clinic_access_log clinic_access_log_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_access_log
    ADD CONSTRAINT clinic_access_log_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_access_log clinic_access_log_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_access_log
    ADD CONSTRAINT clinic_access_log_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.clinic_patients(id);


--
-- Name: clinic_appointments clinic_appointments_arrived_visit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_appointments
    ADD CONSTRAINT clinic_appointments_arrived_visit_id_fkey FOREIGN KEY (arrived_visit_id) REFERENCES public.clinic_visits(id);


--
-- Name: clinic_appointments clinic_appointments_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_appointments
    ADD CONSTRAINT clinic_appointments_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_appointments clinic_appointments_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_appointments
    ADD CONSTRAINT clinic_appointments_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_appointments clinic_appointments_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_appointments
    ADD CONSTRAINT clinic_appointments_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.clinic_patients(id);


--
-- Name: clinic_daily_counters clinic_daily_counters_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_daily_counters
    ADD CONSTRAINT clinic_daily_counters_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id) ON DELETE CASCADE;


--
-- Name: clinic_dispense_allocations clinic_dispense_allocations_dispense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispense_allocations
    ADD CONSTRAINT clinic_dispense_allocations_dispense_id_fkey FOREIGN KEY (dispense_id) REFERENCES public.clinic_dispenses(id) ON DELETE CASCADE;


--
-- Name: clinic_dispense_allocations clinic_dispense_allocations_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispense_allocations
    ADD CONSTRAINT clinic_dispense_allocations_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.clinic_stock_lots(id);


--
-- Name: clinic_dispenses clinic_dispense_patient_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispenses
    ADD CONSTRAINT clinic_dispense_patient_scope_fk FOREIGN KEY (clinic_id, patient_id) REFERENCES public.clinic_patients(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_dispenses clinic_dispense_rx_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispenses
    ADD CONSTRAINT clinic_dispense_rx_scope_fk FOREIGN KEY (clinic_id, patient_id, prescription_id) REFERENCES public.clinic_prescriptions(clinic_id, patient_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_dispenses clinic_dispenses_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispenses
    ADD CONSTRAINT clinic_dispenses_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_dispenses clinic_dispenses_dispensed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispenses
    ADD CONSTRAINT clinic_dispenses_dispensed_by_user_id_fkey FOREIGN KEY (dispensed_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_dispenses clinic_dispenses_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispenses
    ADD CONSTRAINT clinic_dispenses_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.clinic_patients(id);


--
-- Name: clinic_dispenses clinic_dispenses_prescription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispenses
    ADD CONSTRAINT clinic_dispenses_prescription_id_fkey FOREIGN KEY (prescription_id) REFERENCES public.clinic_prescriptions(id);


--
-- Name: clinic_dispenses clinic_dispenses_voided_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispenses
    ADD CONSTRAINT clinic_dispenses_voided_by_user_id_fkey FOREIGN KEY (voided_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_invoice_lines clinic_invoice_lines_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_invoice_lines_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_invoice_lines clinic_invoice_lines_dispense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_invoice_lines_dispense_id_fkey FOREIGN KEY (dispense_id) REFERENCES public.clinic_dispenses(id);


--
-- Name: clinic_invoice_lines clinic_invoice_lines_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_invoice_lines_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.clinic_invoices(id) ON DELETE CASCADE;


--
-- Name: clinic_invoice_lines clinic_invoice_lines_lab_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_invoice_lines_lab_order_id_fkey FOREIGN KEY (lab_order_id) REFERENCES public.clinic_lab_orders(id);


--
-- Name: clinic_invoice_lines clinic_invoice_lines_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_invoice_lines_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.clinic_medications(id);


--
-- Name: clinic_invoices clinic_invoice_patient_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoices
    ADD CONSTRAINT clinic_invoice_patient_scope_fk FOREIGN KEY (clinic_id, patient_id) REFERENCES public.clinic_patients(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_invoices clinic_invoice_visit_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoices
    ADD CONSTRAINT clinic_invoice_visit_scope_fk FOREIGN KEY (clinic_id, patient_id, visit_id) REFERENCES public.clinic_visits(clinic_id, patient_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_invoices clinic_invoices_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoices
    ADD CONSTRAINT clinic_invoices_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_invoices clinic_invoices_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoices
    ADD CONSTRAINT clinic_invoices_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_invoices clinic_invoices_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoices
    ADD CONSTRAINT clinic_invoices_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.clinic_patients(id);


--
-- Name: clinic_invoices clinic_invoices_visit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoices
    ADD CONSTRAINT clinic_invoices_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES public.clinic_visits(id);


--
-- Name: clinic_lab_result_amendments clinic_lab_amendments_order_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_result_amendments
    ADD CONSTRAINT clinic_lab_amendments_order_scope_fk FOREIGN KEY (clinic_id, lab_order_id) REFERENCES public.clinic_lab_orders(clinic_id, id);


--
-- Name: clinic_lab_orders clinic_lab_orders_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_lab_orders clinic_lab_orders_collected_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_collected_by_user_id_fkey FOREIGN KEY (collected_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_lab_orders clinic_lab_orders_lab_test_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_lab_test_id_fkey FOREIGN KEY (lab_test_id) REFERENCES public.clinic_lab_tests(id);


--
-- Name: clinic_lab_orders clinic_lab_orders_ordered_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_ordered_by_user_id_fkey FOREIGN KEY (ordered_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_lab_orders clinic_lab_orders_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.clinic_patients(id);


--
-- Name: clinic_lab_orders clinic_lab_orders_patient_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_patient_scope_fk FOREIGN KEY (clinic_id, patient_id) REFERENCES public.clinic_patients(clinic_id, id);


--
-- Name: clinic_lab_orders clinic_lab_orders_resulted_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_resulted_by_user_id_fkey FOREIGN KEY (resulted_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_lab_orders clinic_lab_orders_test_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_test_scope_fk FOREIGN KEY (clinic_id, lab_test_id) REFERENCES public.clinic_lab_tests(clinic_id, id);


--
-- Name: clinic_lab_orders clinic_lab_orders_visit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES public.clinic_visits(id);


--
-- Name: clinic_lab_orders clinic_lab_orders_visit_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_visit_scope_fk FOREIGN KEY (clinic_id, patient_id, visit_id) REFERENCES public.clinic_visits(clinic_id, patient_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_lab_result_amendments clinic_lab_result_amendments_amended_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_result_amendments
    ADD CONSTRAINT clinic_lab_result_amendments_amended_by_user_id_fkey FOREIGN KEY (amended_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_lab_result_amendments clinic_lab_result_amendments_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_result_amendments
    ADD CONSTRAINT clinic_lab_result_amendments_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_lab_result_amendments clinic_lab_result_amendments_lab_order_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_result_amendments
    ADD CONSTRAINT clinic_lab_result_amendments_lab_order_id_fkey FOREIGN KEY (lab_order_id) REFERENCES public.clinic_lab_orders(id);


--
-- Name: clinic_lab_tests clinic_lab_tests_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_tests
    ADD CONSTRAINT clinic_lab_tests_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_lab_tests clinic_lab_tests_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_tests
    ADD CONSTRAINT clinic_lab_tests_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_invoice_lines clinic_line_dispense_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_line_dispense_scope_fk FOREIGN KEY (clinic_id, dispense_id) REFERENCES public.clinic_dispenses(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_invoice_lines clinic_line_invoice_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_line_invoice_scope_fk FOREIGN KEY (clinic_id, invoice_id) REFERENCES public.clinic_invoices(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_invoice_lines clinic_line_lab_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_line_lab_scope_fk FOREIGN KEY (clinic_id, lab_order_id) REFERENCES public.clinic_lab_orders(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_invoice_lines clinic_line_medication_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_line_medication_scope_fk FOREIGN KEY (clinic_id, medication_id) REFERENCES public.clinic_medications(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_stock_lots clinic_lot_medication_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_lots
    ADD CONSTRAINT clinic_lot_medication_scope_fk FOREIGN KEY (clinic_id, medication_id) REFERENCES public.clinic_medications(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_medications clinic_medications_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_medications
    ADD CONSTRAINT clinic_medications_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_medications clinic_medications_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_medications
    ADD CONSTRAINT clinic_medications_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_stock_movements clinic_movement_dispense_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_movements
    ADD CONSTRAINT clinic_movement_dispense_scope_fk FOREIGN KEY (clinic_id, dispense_id) REFERENCES public.clinic_dispenses(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_stock_movements clinic_movement_lot_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_movements
    ADD CONSTRAINT clinic_movement_lot_scope_fk FOREIGN KEY (clinic_id, medication_id, lot_id) REFERENCES public.clinic_stock_lots(clinic_id, medication_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_stock_movements clinic_movement_medication_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_movements
    ADD CONSTRAINT clinic_movement_medication_scope_fk FOREIGN KEY (clinic_id, medication_id) REFERENCES public.clinic_medications(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_patients clinic_patients_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_patients
    ADD CONSTRAINT clinic_patients_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_patients clinic_patients_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_patients
    ADD CONSTRAINT clinic_patients_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_patients clinic_patients_merged_into_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_patients
    ADD CONSTRAINT clinic_patients_merged_into_patient_id_fkey FOREIGN KEY (merged_into_patient_id) REFERENCES public.clinic_patients(id);


--
-- Name: clinic_payments clinic_payment_invoice_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_payments
    ADD CONSTRAINT clinic_payment_invoice_scope_fk FOREIGN KEY (clinic_id, invoice_id) REFERENCES public.clinic_invoices(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_payments clinic_payments_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_payments
    ADD CONSTRAINT clinic_payments_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_payments clinic_payments_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_payments
    ADD CONSTRAINT clinic_payments_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.clinic_invoices(id);


--
-- Name: clinic_payments clinic_payments_received_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_payments
    ADD CONSTRAINT clinic_payments_received_by_user_id_fkey FOREIGN KEY (received_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_payments clinic_payments_voided_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_payments
    ADD CONSTRAINT clinic_payments_voided_by_user_id_fkey FOREIGN KEY (voided_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_prescriptions clinic_prescriptions_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_prescriptions
    ADD CONSTRAINT clinic_prescriptions_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_prescriptions clinic_prescriptions_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_prescriptions
    ADD CONSTRAINT clinic_prescriptions_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.clinic_medications(id);


--
-- Name: clinic_prescriptions clinic_prescriptions_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_prescriptions
    ADD CONSTRAINT clinic_prescriptions_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.clinic_patients(id);


--
-- Name: clinic_prescriptions clinic_prescriptions_prescribed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_prescriptions
    ADD CONSTRAINT clinic_prescriptions_prescribed_by_user_id_fkey FOREIGN KEY (prescribed_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_prescriptions clinic_prescriptions_visit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_prescriptions
    ADD CONSTRAINT clinic_prescriptions_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES public.clinic_visits(id);


--
-- Name: clinic_reminders clinic_reminders_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.clinic_appointments(id);


--
-- Name: clinic_reminders clinic_reminders_appointment_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_appointment_scope_fk FOREIGN KEY (clinic_id, patient_id, appointment_id) REFERENCES public.clinic_appointments(clinic_id, patient_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_reminders clinic_reminders_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_reminders clinic_reminders_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_reminders clinic_reminders_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.clinic_patients(id);


--
-- Name: clinic_reminders clinic_reminders_patient_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_patient_scope_fk FOREIGN KEY (clinic_id, patient_id) REFERENCES public.clinic_patients(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_reminders clinic_reminders_sent_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_sent_by_user_id_fkey FOREIGN KEY (sent_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_reminders clinic_reminders_visit_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_visit_id_fkey FOREIGN KEY (visit_id) REFERENCES public.clinic_visits(id);


--
-- Name: clinic_reminders clinic_reminders_visit_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_visit_scope_fk FOREIGN KEY (clinic_id, patient_id, visit_id) REFERENCES public.clinic_visits(clinic_id, patient_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_prescriptions clinic_rx_medication_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_prescriptions
    ADD CONSTRAINT clinic_rx_medication_scope_fk FOREIGN KEY (clinic_id, medication_id) REFERENCES public.clinic_medications(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_prescriptions clinic_rx_patient_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_prescriptions
    ADD CONSTRAINT clinic_rx_patient_scope_fk FOREIGN KEY (clinic_id, patient_id) REFERENCES public.clinic_patients(clinic_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_prescriptions clinic_rx_visit_scope_fk; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_prescriptions
    ADD CONSTRAINT clinic_rx_visit_scope_fk FOREIGN KEY (clinic_id, patient_id, visit_id) REFERENCES public.clinic_visits(clinic_id, patient_id, id) DEFERRABLE INITIALLY DEFERRED;


--
-- Name: clinic_staff clinic_staff_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_staff
    ADD CONSTRAINT clinic_staff_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id) ON DELETE CASCADE;


--
-- Name: clinic_staff clinic_staff_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_staff
    ADD CONSTRAINT clinic_staff_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: clinic_stock_lots clinic_stock_lots_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_lots
    ADD CONSTRAINT clinic_stock_lots_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_stock_lots clinic_stock_lots_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_lots
    ADD CONSTRAINT clinic_stock_lots_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.clinic_medications(id);


--
-- Name: clinic_stock_lots clinic_stock_lots_received_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_lots
    ADD CONSTRAINT clinic_stock_lots_received_by_user_id_fkey FOREIGN KEY (received_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_stock_movements clinic_stock_movements_actor_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_movements
    ADD CONSTRAINT clinic_stock_movements_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id);


--
-- Name: clinic_stock_movements clinic_stock_movements_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_movements
    ADD CONSTRAINT clinic_stock_movements_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_stock_movements clinic_stock_movements_dispense_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_movements
    ADD CONSTRAINT clinic_stock_movements_dispense_id_fkey FOREIGN KEY (dispense_id) REFERENCES public.clinic_dispenses(id);


--
-- Name: clinic_stock_movements clinic_stock_movements_lot_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_movements
    ADD CONSTRAINT clinic_stock_movements_lot_id_fkey FOREIGN KEY (lot_id) REFERENCES public.clinic_stock_lots(id);


--
-- Name: clinic_stock_movements clinic_stock_movements_medication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_movements
    ADD CONSTRAINT clinic_stock_movements_medication_id_fkey FOREIGN KEY (medication_id) REFERENCES public.clinic_medications(id);


--
-- Name: clinic_visits clinic_visits_checked_in_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_visits
    ADD CONSTRAINT clinic_visits_checked_in_by_user_id_fkey FOREIGN KEY (checked_in_by_user_id) REFERENCES public.users(id);


--
-- Name: clinic_visits clinic_visits_clinic_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_visits
    ADD CONSTRAINT clinic_visits_clinic_id_fkey FOREIGN KEY (clinic_id) REFERENCES public.clinics(id);


--
-- Name: clinic_visits clinic_visits_clinician_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_visits
    ADD CONSTRAINT clinic_visits_clinician_user_id_fkey FOREIGN KEY (clinician_user_id) REFERENCES public.users(id);


--
-- Name: clinic_visits clinic_visits_patient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_visits
    ADD CONSTRAINT clinic_visits_patient_id_fkey FOREIGN KEY (patient_id) REFERENCES public.clinic_patients(id);


--
-- Name: clinics clinics_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinics
    ADD CONSTRAINT clinics_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.users(id);


--
-- Name: connect_accounts connect_accounts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.connect_accounts
    ADD CONSTRAINT connect_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consultant_availability consultant_availability_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_availability
    ADD CONSTRAINT consultant_availability_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consultant_blocked_dates consultant_blocked_dates_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_blocked_dates
    ADD CONSTRAINT consultant_blocked_dates_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consultant_contractor_profiles consultant_contractor_profiles_approval_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_contractor_profiles
    ADD CONSTRAINT consultant_contractor_profiles_approval_decided_by_fkey FOREIGN KEY (approval_decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consultant_contractor_profiles consultant_contractor_profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_contractor_profiles
    ADD CONSTRAINT consultant_contractor_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consultant_cut_audit consultant_cut_audit_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_cut_audit
    ADD CONSTRAINT consultant_cut_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consultant_cut_audit consultant_cut_audit_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_cut_audit
    ADD CONSTRAINT consultant_cut_audit_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consultant_cut_requests consultant_cut_requests_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_cut_requests
    ADD CONSTRAINT consultant_cut_requests_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consultant_cut_requests consultant_cut_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_cut_requests
    ADD CONSTRAINT consultant_cut_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consultant_monthly_stats consultant_monthly_stats_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_monthly_stats
    ADD CONSTRAINT consultant_monthly_stats_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consultant_portfolio_items consultant_portfolio_items_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_portfolio_items
    ADD CONSTRAINT consultant_portfolio_items_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consultant_schedule_exceptions consultant_schedule_exceptions_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_schedule_exceptions
    ADD CONSTRAINT consultant_schedule_exceptions_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consultants consultants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultants
    ADD CONSTRAINT consultants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_action_items consulting_action_items_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_action_items
    ADD CONSTRAINT consulting_action_items_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_change_requests consulting_change_requests_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_change_requests
    ADD CONSTRAINT consulting_change_requests_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_change_requests consulting_change_requests_deliverable_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_change_requests
    ADD CONSTRAINT consulting_change_requests_deliverable_id_fkey FOREIGN KEY (deliverable_id) REFERENCES public.consulting_deliverables(id) ON DELETE SET NULL;


--
-- Name: consulting_change_requests consulting_change_requests_invoice_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_change_requests
    ADD CONSTRAINT consulting_change_requests_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES public.consulting_invoices(id) ON DELETE SET NULL;


--
-- Name: consulting_change_requests consulting_change_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_change_requests
    ADD CONSTRAINT consulting_change_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_change_requests consulting_change_requests_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_change_requests
    ADD CONSTRAINT consulting_change_requests_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_client_preferences consulting_client_preferences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_client_preferences
    ADD CONSTRAINT consulting_client_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_closeouts consulting_closeouts_client_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_closeouts
    ADD CONSTRAINT consulting_closeouts_client_confirmed_by_fkey FOREIGN KEY (client_confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_closeouts consulting_closeouts_consultant_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_closeouts
    ADD CONSTRAINT consulting_closeouts_consultant_confirmed_by_fkey FOREIGN KEY (consultant_confirmed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_closeouts consulting_closeouts_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_closeouts
    ADD CONSTRAINT consulting_closeouts_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_confidentiality_acknowledgments consulting_confidentiality_acknowledgments_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_confidentiality_acknowledgments
    ADD CONSTRAINT consulting_confidentiality_acknowledgments_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_confidentiality_acknowledgments consulting_confidentiality_acknowledgments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_confidentiality_acknowledgments
    ADD CONSTRAINT consulting_confidentiality_acknowledgments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_consultant_payouts consulting_consultant_payouts_consultant_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_consultant_payouts
    ADD CONSTRAINT consulting_consultant_payouts_consultant_user_id_fkey FOREIGN KEY (consultant_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: consulting_consultant_payouts consulting_consultant_payouts_consulting_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_consultant_payouts
    ADD CONSTRAINT consulting_consultant_payouts_consulting_request_id_fkey FOREIGN KEY (consulting_request_id) REFERENCES public.consulting_requests(id) ON DELETE RESTRICT;


--
-- Name: consulting_consultant_payouts consulting_consultant_payouts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_consultant_payouts
    ADD CONSTRAINT consulting_consultant_payouts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: consulting_consultant_payouts consulting_consultant_payouts_credit_transaction_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_consultant_payouts
    ADD CONSTRAINT consulting_consultant_payouts_credit_transaction_id_fkey FOREIGN KEY (credit_transaction_id) REFERENCES public.oxsteed_credit_transactions(id) ON DELETE SET NULL;


--
-- Name: consulting_deliverable_documents consulting_deliverable_documents_deleted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverable_documents
    ADD CONSTRAINT consulting_deliverable_documents_deleted_by_fkey FOREIGN KEY (deleted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_deliverable_documents consulting_deliverable_documents_deliverable_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverable_documents
    ADD CONSTRAINT consulting_deliverable_documents_deliverable_id_fkey FOREIGN KEY (deliverable_id) REFERENCES public.consulting_deliverables(id) ON DELETE CASCADE;


--
-- Name: consulting_deliverable_documents consulting_deliverable_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverable_documents
    ADD CONSTRAINT consulting_deliverable_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_deliverables consulting_deliverables_accepted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverables
    ADD CONSTRAINT consulting_deliverables_accepted_by_fkey FOREIGN KEY (accepted_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_deliverables consulting_deliverables_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverables
    ADD CONSTRAINT consulting_deliverables_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_deliverables consulting_deliverables_source_proposal_deliverable_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverables
    ADD CONSTRAINT consulting_deliverables_source_proposal_deliverable_id_fkey FOREIGN KEY (source_proposal_deliverable_id) REFERENCES public.consulting_proposal_deliverables(id) ON DELETE SET NULL;


--
-- Name: consulting_deliverables consulting_deliverables_source_proposal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverables
    ADD CONSTRAINT consulting_deliverables_source_proposal_id_fkey FOREIGN KEY (source_proposal_id) REFERENCES public.consulting_engagement_proposals(id) ON DELETE SET NULL;


--
-- Name: consulting_document_shares consulting_document_shares_document_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_document_shares
    ADD CONSTRAINT consulting_document_shares_document_id_fkey FOREIGN KEY (document_id) REFERENCES public.consulting_deliverable_documents(id) ON DELETE CASCADE;


--
-- Name: consulting_document_shares consulting_document_shares_shared_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_document_shares
    ADD CONSTRAINT consulting_document_shares_shared_by_fkey FOREIGN KEY (shared_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_document_shares consulting_document_shares_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_document_shares
    ADD CONSTRAINT consulting_document_shares_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_engagement_events consulting_engagement_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_events
    ADD CONSTRAINT consulting_engagement_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_engagement_events consulting_engagement_events_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_events
    ADD CONSTRAINT consulting_engagement_events_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_engagement_proposals consulting_engagement_proposals_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_proposals
    ADD CONSTRAINT consulting_engagement_proposals_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_engagement_proposals consulting_engagement_proposals_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_proposals
    ADD CONSTRAINT consulting_engagement_proposals_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_engagement_proposals consulting_engagement_proposals_decided_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_proposals
    ADD CONSTRAINT consulting_engagement_proposals_decided_by_fkey FOREIGN KEY (decided_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_engagement_proposals consulting_engagement_proposals_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_proposals
    ADD CONSTRAINT consulting_engagement_proposals_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.consulting_requests(id) ON DELETE CASCADE;


--
-- Name: consulting_feedback_requests consulting_feedback_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_feedback_requests
    ADD CONSTRAINT consulting_feedback_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_feedback_requests consulting_feedback_requests_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_feedback_requests
    ADD CONSTRAINT consulting_feedback_requests_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_follow_ups consulting_follow_ups_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_follow_ups
    ADD CONSTRAINT consulting_follow_ups_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_follow_ups consulting_follow_ups_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_follow_ups
    ADD CONSTRAINT consulting_follow_ups_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_invoices consulting_invoices_consulting_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices
    ADD CONSTRAINT consulting_invoices_consulting_payment_id_fkey FOREIGN KEY (consulting_payment_id) REFERENCES public.consulting_payments(id) ON DELETE SET NULL;


--
-- Name: consulting_invoices consulting_invoices_mark_paid_first_approver_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices
    ADD CONSTRAINT consulting_invoices_mark_paid_first_approver_fkey FOREIGN KEY (mark_paid_first_approver) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_invoices consulting_invoices_mark_paid_second_approver_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices
    ADD CONSTRAINT consulting_invoices_mark_paid_second_approver_fkey FOREIGN KEY (mark_paid_second_approver) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_invoices consulting_invoices_paid_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices
    ADD CONSTRAINT consulting_invoices_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_invoices consulting_invoices_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices
    ADD CONSTRAINT consulting_invoices_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES public.consulting_purchases(id) ON DELETE SET NULL;


--
-- Name: consulting_invoices consulting_invoices_session_scheduled_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices
    ADD CONSTRAINT consulting_invoices_session_scheduled_id_fkey FOREIGN KEY (session_scheduled_id) REFERENCES public.consulting_sessions_scheduled(id) ON DELETE SET NULL;


--
-- Name: consulting_invoices consulting_invoices_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices
    ADD CONSTRAINT consulting_invoices_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_metrics consulting_metrics_consulting_purchase_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_metrics
    ADD CONSTRAINT consulting_metrics_consulting_purchase_id_fkey FOREIGN KEY (consulting_purchase_id) REFERENCES public.consulting_purchases(id) ON DELETE CASCADE;


--
-- Name: consulting_package_prices consulting_package_prices_package_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_package_prices
    ADD CONSTRAINT consulting_package_prices_package_id_fkey FOREIGN KEY (package_id) REFERENCES public.consulting_packages(id) ON DELETE CASCADE;


--
-- Name: consulting_package_prices consulting_package_prices_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_package_prices
    ADD CONSTRAINT consulting_package_prices_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_payments consulting_payments_session_scheduled_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_payments
    ADD CONSTRAINT consulting_payments_session_scheduled_id_fkey FOREIGN KEY (session_scheduled_id) REFERENCES public.consulting_sessions_scheduled(id) ON DELETE CASCADE;


--
-- Name: consulting_prompts consulting_prompts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_prompts
    ADD CONSTRAINT consulting_prompts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_proposal_deliverables consulting_proposal_deliverables_proposal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_proposal_deliverables
    ADD CONSTRAINT consulting_proposal_deliverables_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES public.consulting_engagement_proposals(id) ON DELETE CASCADE;


--
-- Name: consulting_proposal_exclusions consulting_proposal_exclusions_proposal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_proposal_exclusions
    ADD CONSTRAINT consulting_proposal_exclusions_proposal_id_fkey FOREIGN KEY (proposal_id) REFERENCES public.consulting_engagement_proposals(id) ON DELETE CASCADE;


--
-- Name: consulting_purchases consulting_purchases_package_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_purchases
    ADD CONSTRAINT consulting_purchases_package_id_fkey FOREIGN KEY (package_id) REFERENCES public.consulting_packages(id);


--
-- Name: consulting_purchases consulting_purchases_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_purchases
    ADD CONSTRAINT consulting_purchases_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_referrals consulting_referrals_referred_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_referrals
    ADD CONSTRAINT consulting_referrals_referred_user_id_fkey FOREIGN KEY (referred_user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_referrals consulting_referrals_referrer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_referrals
    ADD CONSTRAINT consulting_referrals_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_request_audit_log consulting_request_audit_log_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_audit_log
    ADD CONSTRAINT consulting_request_audit_log_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_request_audit_log consulting_request_audit_log_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_audit_log
    ADD CONSTRAINT consulting_request_audit_log_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.consulting_requests(id) ON DELETE CASCADE;


--
-- Name: consulting_request_conflict_history consulting_request_conflict_history_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_conflict_history
    ADD CONSTRAINT consulting_request_conflict_history_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_request_conflict_history consulting_request_conflict_history_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_conflict_history
    ADD CONSTRAINT consulting_request_conflict_history_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_request_conflict_history consulting_request_conflict_history_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_conflict_history
    ADD CONSTRAINT consulting_request_conflict_history_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.consulting_requests(id) ON DELETE CASCADE;


--
-- Name: consulting_request_conflicts consulting_request_conflicts_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_conflicts
    ADD CONSTRAINT consulting_request_conflicts_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_request_conflicts consulting_request_conflicts_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_conflicts
    ADD CONSTRAINT consulting_request_conflicts_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.consulting_requests(id) ON DELETE CASCADE;


--
-- Name: consulting_request_fit_assessments consulting_request_fit_assessments_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_fit_assessments
    ADD CONSTRAINT consulting_request_fit_assessments_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_request_fit_assessments consulting_request_fit_assessments_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_fit_assessments
    ADD CONSTRAINT consulting_request_fit_assessments_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.consulting_requests(id) ON DELETE CASCADE;


--
-- Name: consulting_request_messages consulting_request_messages_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_messages
    ADD CONSTRAINT consulting_request_messages_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_request_messages consulting_request_messages_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_messages
    ADD CONSTRAINT consulting_request_messages_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.consulting_requests(id) ON DELETE CASCADE;


--
-- Name: consulting_request_notes consulting_request_notes_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_notes
    ADD CONSTRAINT consulting_request_notes_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_request_notes consulting_request_notes_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_notes
    ADD CONSTRAINT consulting_request_notes_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.consulting_requests(id) ON DELETE CASCADE;


--
-- Name: consulting_request_referral_log consulting_request_referral_log_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_referral_log
    ADD CONSTRAINT consulting_request_referral_log_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_request_referral_log consulting_request_referral_log_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_referral_log
    ADD CONSTRAINT consulting_request_referral_log_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.consulting_requests(id) ON DELETE CASCADE;


--
-- Name: consulting_requests consulting_requests_access_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_requests
    ADD CONSTRAINT consulting_requests_access_request_id_fkey FOREIGN KEY (access_request_id) REFERENCES public.access_requests(id) ON DELETE SET NULL;


--
-- Name: consulting_requests consulting_requests_consultant_assigned_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_requests
    ADD CONSTRAINT consulting_requests_consultant_assigned_id_fkey FOREIGN KEY (consultant_assigned_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_requests consulting_requests_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_requests
    ADD CONSTRAINT consulting_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_resources consulting_resources_package_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_resources
    ADD CONSTRAINT consulting_resources_package_id_fkey FOREIGN KEY (package_id) REFERENCES public.consulting_packages(id) ON DELETE CASCADE;


--
-- Name: consulting_session_attendance consulting_session_attendance_scheduled_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_attendance
    ADD CONSTRAINT consulting_session_attendance_scheduled_session_id_fkey FOREIGN KEY (scheduled_session_id) REFERENCES public.consulting_sessions_scheduled(id) ON DELETE CASCADE;


--
-- Name: consulting_session_attendance consulting_session_attendance_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_attendance
    ADD CONSTRAINT consulting_session_attendance_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_session_feedback consulting_session_feedback_deliverable_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_feedback
    ADD CONSTRAINT consulting_session_feedback_deliverable_id_fkey FOREIGN KEY (deliverable_id) REFERENCES public.consulting_deliverables(id) ON DELETE CASCADE;


--
-- Name: consulting_session_feedback consulting_session_feedback_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_feedback
    ADD CONSTRAINT consulting_session_feedback_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_session_feedback consulting_session_feedback_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_feedback
    ADD CONSTRAINT consulting_session_feedback_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_session_followups consulting_session_followups_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_followups
    ADD CONSTRAINT consulting_session_followups_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_session_followups consulting_session_followups_session_scheduled_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_followups
    ADD CONSTRAINT consulting_session_followups_session_scheduled_id_fkey FOREIGN KEY (session_scheduled_id) REFERENCES public.consulting_sessions_scheduled(id) ON DELETE CASCADE;


--
-- Name: consulting_session_notes consulting_session_notes_consultant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_notes
    ADD CONSTRAINT consulting_session_notes_consultant_id_fkey FOREIGN KEY (consultant_id) REFERENCES public.consultants(id) ON DELETE SET NULL;


--
-- Name: consulting_session_notes consulting_session_notes_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_notes
    ADD CONSTRAINT consulting_session_notes_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_session_notes consulting_session_notes_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_notes
    ADD CONSTRAINT consulting_session_notes_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_session_participants consulting_session_participants_added_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_participants
    ADD CONSTRAINT consulting_session_participants_added_by_fkey FOREIGN KEY (added_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_session_participants consulting_session_participants_removed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_participants
    ADD CONSTRAINT consulting_session_participants_removed_by_fkey FOREIGN KEY (removed_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_session_participants consulting_session_participants_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_participants
    ADD CONSTRAINT consulting_session_participants_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE CASCADE;


--
-- Name: consulting_session_participants consulting_session_participants_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_participants
    ADD CONSTRAINT consulting_session_participants_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: consulting_session_payout_payments consulting_session_payout_payments_consulting_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payout_payments
    ADD CONSTRAINT consulting_session_payout_payments_consulting_payment_id_fkey FOREIGN KEY (consulting_payment_id) REFERENCES public.consulting_payments(id) ON DELETE CASCADE;


--
-- Name: consulting_session_payout_payments consulting_session_payout_payments_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payout_payments
    ADD CONSTRAINT consulting_session_payout_payments_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.consulting_session_payouts(id) ON DELETE CASCADE;


--
-- Name: consulting_session_payouts consulting_session_payouts_consultant_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payouts
    ADD CONSTRAINT consulting_session_payouts_consultant_user_id_fkey FOREIGN KEY (consultant_user_id) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: consulting_session_payouts consulting_session_payouts_consulting_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payouts
    ADD CONSTRAINT consulting_session_payouts_consulting_payment_id_fkey FOREIGN KEY (consulting_payment_id) REFERENCES public.consulting_payments(id) ON DELETE SET NULL;


--
-- Name: consulting_session_payouts consulting_session_payouts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payouts
    ADD CONSTRAINT consulting_session_payouts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE RESTRICT;


--
-- Name: consulting_session_payouts consulting_session_payouts_mark_paid_first_approver_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payouts
    ADD CONSTRAINT consulting_session_payouts_mark_paid_first_approver_fkey FOREIGN KEY (mark_paid_first_approver) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_session_payouts consulting_session_payouts_mark_paid_second_approver_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payouts
    ADD CONSTRAINT consulting_session_payouts_mark_paid_second_approver_fkey FOREIGN KEY (mark_paid_second_approver) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_session_payouts consulting_session_payouts_paid_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payouts
    ADD CONSTRAINT consulting_session_payouts_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES public.users(id) ON DELETE SET NULL;


--
-- Name: consulting_session_payouts consulting_session_payouts_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payouts
    ADD CONSTRAINT consulting_session_payouts_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.consulting_sessions(id) ON DELETE RESTRICT;


