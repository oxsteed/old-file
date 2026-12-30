--
-- Name: career_eeo_responses career_eeo_responses_application_id_key; Type: CONSTRAINT; Schema: careers_private; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY careers_private.career_eeo_responses
    ADD CONSTRAINT career_eeo_responses_application_id_key UNIQUE (application_id);


--
-- Name: career_eeo_responses career_eeo_responses_pkey; Type: CONSTRAINT; Schema: careers_private; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY careers_private.career_eeo_responses
    ADD CONSTRAINT career_eeo_responses_pkey PRIMARY KEY (id);


--
-- Name: _migrations _migrations_filename_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public._migrations
    ADD CONSTRAINT _migrations_filename_key UNIQUE (filename);


--
-- Name: _migrations _migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public._migrations
    ADD CONSTRAINT _migrations_pkey PRIMARY KEY (id);


--
-- Name: ab_test_assignments ab_test_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_assignments
    ADD CONSTRAINT ab_test_assignments_pkey PRIMARY KEY (id);


--
-- Name: ab_test_daily_metrics ab_test_daily_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_daily_metrics
    ADD CONSTRAINT ab_test_daily_metrics_pkey PRIMARY KEY (id);


--
-- Name: ab_test_reports ab_test_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_reports
    ADD CONSTRAINT ab_test_reports_pkey PRIMARY KEY (id);


--
-- Name: ab_test_statistics ab_test_statistics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_statistics
    ADD CONSTRAINT ab_test_statistics_pkey PRIMARY KEY (id);


--
-- Name: ab_test_variants ab_test_variants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_test_variants
    ADD CONSTRAINT ab_test_variants_pkey PRIMARY KEY (id);


--
-- Name: ab_tests ab_tests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ab_tests
    ADD CONSTRAINT ab_tests_pkey PRIMARY KEY (id);


--
-- Name: access_backfill_exceptions access_backfill_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_backfill_exceptions
    ADD CONSTRAINT access_backfill_exceptions_pkey PRIMARY KEY (id);


--
-- Name: access_backfill_exceptions access_backfill_exceptions_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_backfill_exceptions
    ADD CONSTRAINT access_backfill_exceptions_unique UNIQUE (user_id, reason);


--
-- Name: access_backfill_runs access_backfill_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_backfill_runs
    ADD CONSTRAINT access_backfill_runs_pkey PRIMARY KEY (id);


--
-- Name: access_decision_quality_samples access_decision_quality_samples_one_per_run; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_decision_quality_samples
    ADD CONSTRAINT access_decision_quality_samples_one_per_run UNIQUE (run_id, source, decision_id);


--
-- Name: access_decision_quality_samples access_decision_quality_samples_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_decision_quality_samples
    ADD CONSTRAINT access_decision_quality_samples_pkey PRIMARY KEY (id);


--
-- Name: access_gate_attempts access_gate_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_gate_attempts
    ADD CONSTRAINT access_gate_attempts_pkey PRIMARY KEY (id);


--
-- Name: access_gate_lockouts access_gate_lockouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_gate_lockouts
    ADD CONSTRAINT access_gate_lockouts_pkey PRIMARY KEY (id);


--
-- Name: access_gate_recovery_tokens access_gate_recovery_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_gate_recovery_tokens
    ADD CONSTRAINT access_gate_recovery_tokens_pkey PRIMARY KEY (id);


--
-- Name: access_grant_change_followups access_grant_change_followups_one_per_change; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_change_followups
    ADD CONSTRAINT access_grant_change_followups_one_per_change UNIQUE (change_id);


--
-- Name: access_grant_change_followups access_grant_change_followups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_change_followups
    ADD CONSTRAINT access_grant_change_followups_pkey PRIMARY KEY (id);


--
-- Name: access_grant_changes access_grant_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_changes
    ADD CONSTRAINT access_grant_changes_pkey PRIMARY KEY (id);


--
-- Name: access_grants access_grants_entitlement_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grants
    ADD CONSTRAINT access_grants_entitlement_unique UNIQUE (user_id, capability, subject_key);


--
-- Name: access_grants access_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grants
    ADD CONSTRAINT access_grants_pkey PRIMARY KEY (id);


--
-- Name: access_idempotency_keys access_idempotency_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_idempotency_keys
    ADD CONSTRAINT access_idempotency_keys_pkey PRIMARY KEY (actor_id, idem_key);


--
-- Name: access_information_requests access_information_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_information_requests
    ADD CONSTRAINT access_information_requests_pkey PRIMARY KEY (id);


--
-- Name: access_information_requests access_information_requests_round_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_information_requests
    ADD CONSTRAINT access_information_requests_round_unique UNIQUE (request_id, round);


--
-- Name: access_outbox access_outbox_dedupe_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_outbox
    ADD CONSTRAINT access_outbox_dedupe_unique UNIQUE (dedupe_key);


--
-- Name: access_outbox access_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_outbox
    ADD CONSTRAINT access_outbox_pkey PRIMARY KEY (id);


--
-- Name: access_policy_rollback_plans access_policy_rollback_plans_one_per_target; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_policy_rollback_plans
    ADD CONSTRAINT access_policy_rollback_plans_one_per_target UNIQUE (capability, target_version);


--
-- Name: access_policy_rollback_plans access_policy_rollback_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_policy_rollback_plans
    ADD CONSTRAINT access_policy_rollback_plans_pkey PRIMARY KEY (id);


--
-- Name: access_policy_versions access_policy_versions_one_per_version; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_policy_versions
    ADD CONSTRAINT access_policy_versions_one_per_version UNIQUE (capability, version);


--
-- Name: access_policy_versions access_policy_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_policy_versions
    ADD CONSTRAINT access_policy_versions_pkey PRIMARY KEY (id);


--
-- Name: access_projection_versions access_projection_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_projection_versions
    ADD CONSTRAINT access_projection_versions_pkey PRIMARY KEY (user_id);


--
-- Name: access_request_attachments access_request_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_request_attachments
    ADD CONSTRAINT access_request_attachments_pkey PRIMARY KEY (id);


--
-- Name: access_request_decisions access_request_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_request_decisions
    ADD CONSTRAINT access_request_decisions_pkey PRIMARY KEY (id);


--
-- Name: access_request_decisions access_request_decisions_version_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_request_decisions
    ADD CONSTRAINT access_request_decisions_version_unique UNIQUE (request_id, request_version);


--
-- Name: access_requests access_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_requests
    ADD CONSTRAINT access_requests_pkey PRIMARY KEY (id);


--
-- Name: access_signup_intents access_signup_intents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_signup_intents
    ADD CONSTRAINT access_signup_intents_pkey PRIMARY KEY (id);


--
-- Name: access_signup_intents access_signup_intents_user_intent_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_signup_intents
    ADD CONSTRAINT access_signup_intents_user_intent_unique UNIQUE (user_id, intent);


--
-- Name: activity_outbox activity_outbox_event_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.activity_outbox
    ADD CONSTRAINT activity_outbox_event_id_key UNIQUE (event_id);


--
-- Name: activity_outbox activity_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.activity_outbox
    ADD CONSTRAINT activity_outbox_pkey PRIMARY KEY (id);


--
-- Name: activity_tracking_rollout activity_tracking_rollout_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.activity_tracking_rollout
    ADD CONSTRAINT activity_tracking_rollout_pkey PRIMARY KEY (id);


--
-- Name: admin_account_request_break_glass admin_account_request_break_glass_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_request_break_glass
    ADD CONSTRAINT admin_account_request_break_glass_pkey PRIMARY KEY (id);


--
-- Name: admin_account_request_break_glass admin_account_request_break_glass_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_request_break_glass
    ADD CONSTRAINT admin_account_request_break_glass_request_id_key UNIQUE (request_id);


--
-- Name: admin_account_requests admin_account_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_requests
    ADD CONSTRAINT admin_account_requests_pkey PRIMARY KEY (id);


--
-- Name: admin_activity_log admin_activity_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_activity_log
    ADD CONSTRAINT admin_activity_log_pkey PRIMARY KEY (id);


--
-- Name: admin_api_keys admin_api_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_api_keys
    ADD CONSTRAINT admin_api_keys_pkey PRIMARY KEY (id);


--
-- Name: admin_audit_log admin_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_audit_log
    ADD CONSTRAINT admin_audit_log_pkey PRIMARY KEY (id);


--
-- Name: admin_chat_access_log admin_chat_access_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_chat_access_log
    ADD CONSTRAINT admin_chat_access_log_pkey PRIMARY KEY (id);


--
-- Name: admin_conversation_access_log admin_conversation_access_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_conversation_access_log
    ADD CONSTRAINT admin_conversation_access_log_pkey PRIMARY KEY (id);


--
-- Name: admin_customer_alert_rules admin_customer_alert_rules_admin_id_customer_id_source_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_customer_alert_rules
    ADD CONSTRAINT admin_customer_alert_rules_admin_id_customer_id_source_key UNIQUE (admin_id, customer_id, source);


--
-- Name: admin_customer_alert_rules admin_customer_alert_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_customer_alert_rules
    ADD CONSTRAINT admin_customer_alert_rules_pkey PRIMARY KEY (id);


--
-- Name: admin_customer_tasks admin_customer_tasks_created_by_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_customer_tasks
    ADD CONSTRAINT admin_customer_tasks_created_by_idempotency_key_key UNIQUE (created_by, idempotency_key);


--
-- Name: admin_customer_tasks admin_customer_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_customer_tasks
    ADD CONSTRAINT admin_customer_tasks_pkey PRIMARY KEY (id);


--
-- Name: admin_notification_prefs admin_notification_prefs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_notification_prefs
    ADD CONSTRAINT admin_notification_prefs_pkey PRIMARY KEY (admin_id);


--
-- Name: admin_operational_notice_acks admin_operational_notice_acks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_operational_notice_acks
    ADD CONSTRAINT admin_operational_notice_acks_pkey PRIMARY KEY (notice_id, user_id);


--
-- Name: admin_operational_notices admin_operational_notices_notice_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_operational_notices
    ADD CONSTRAINT admin_operational_notices_notice_key_key UNIQUE (notice_key);


--
-- Name: admin_operational_notices admin_operational_notices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_operational_notices
    ADD CONSTRAINT admin_operational_notices_pkey PRIMARY KEY (id);


--
-- Name: admin_passkey_challenges admin_passkey_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_passkey_challenges
    ADD CONSTRAINT admin_passkey_challenges_pkey PRIMARY KEY (id);


--
-- Name: admin_passkeys admin_passkeys_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_passkeys
    ADD CONSTRAINT admin_passkeys_pkey PRIMARY KEY (id);


--
-- Name: admin_permission_grants admin_permission_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_permission_grants
    ADD CONSTRAINT admin_permission_grants_pkey PRIMARY KEY (id);


--
-- Name: admin_phone_verification_challenges admin_phone_verification_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_phone_verification_challenges
    ADD CONSTRAINT admin_phone_verification_challenges_pkey PRIMARY KEY (id);


--
-- Name: admin_regions admin_regions_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_regions
    ADD CONSTRAINT admin_regions_name_key UNIQUE (name);


--
-- Name: admin_regions admin_regions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_regions
    ADD CONSTRAINT admin_regions_pkey PRIMARY KEY (id);


--
-- Name: admin_search_log admin_search_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_search_log
    ADD CONSTRAINT admin_search_log_pkey PRIMARY KEY (id);


--
-- Name: admin_session_allowlist admin_session_allowlist_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_session_allowlist
    ADD CONSTRAINT admin_session_allowlist_pkey PRIMARY KEY (id);


--
-- Name: admin_session_allowlist admin_session_allowlist_user_id_entry_type_value_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_session_allowlist
    ADD CONSTRAINT admin_session_allowlist_user_id_entry_type_value_key UNIQUE (user_id, entry_type, value);


--
-- Name: admin_tab_prefs admin_tab_prefs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_tab_prefs
    ADD CONSTRAINT admin_tab_prefs_pkey PRIMARY KEY (admin_id, tab_key);


--
-- Name: admin_user_action_log admin_user_action_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_action_log
    ADD CONSTRAINT admin_user_action_log_pkey PRIMARY KEY (id);


--
-- Name: admin_user_case_owner admin_user_case_owner_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_case_owner
    ADD CONSTRAINT admin_user_case_owner_pkey PRIMARY KEY (target_user_id);


--
-- Name: admin_user_notes admin_user_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_notes
    ADD CONSTRAINT admin_user_notes_pkey PRIMARY KEY (id);


--
-- Name: admin_user_watchlist admin_user_watchlist_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_watchlist
    ADD CONSTRAINT admin_user_watchlist_pkey PRIMARY KEY (id);


--
-- Name: affiliate_clicks affiliate_clicks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_clicks
    ADD CONSTRAINT affiliate_clicks_pkey PRIMARY KEY (id);


--
-- Name: affiliate_commissions affiliate_commissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_commissions
    ADD CONSTRAINT affiliate_commissions_pkey PRIMARY KEY (id);


--
-- Name: affiliate_conversion_funnel affiliate_conversion_funnel_affiliate_program_id_funnel_dat_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_conversion_funnel
    ADD CONSTRAINT affiliate_conversion_funnel_affiliate_program_id_funnel_dat_key UNIQUE (affiliate_program_id, funnel_date);


--
-- Name: affiliate_conversion_funnel affiliate_conversion_funnel_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_conversion_funnel
    ADD CONSTRAINT affiliate_conversion_funnel_pkey PRIMARY KEY (id);


--
-- Name: affiliate_conversions affiliate_conversions_partner_id_order_ref_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_conversions
    ADD CONSTRAINT affiliate_conversions_partner_id_order_ref_hash_key UNIQUE (partner_id, order_ref_hash);


--
-- Name: affiliate_conversions affiliate_conversions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_conversions
    ADD CONSTRAINT affiliate_conversions_pkey PRIMARY KEY (id);


--
-- Name: affiliate_daily_metrics affiliate_daily_metrics_affiliate_program_id_metric_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_daily_metrics
    ADD CONSTRAINT affiliate_daily_metrics_affiliate_program_id_metric_date_key UNIQUE (affiliate_program_id, metric_date);


--
-- Name: affiliate_daily_metrics affiliate_daily_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_daily_metrics
    ADD CONSTRAINT affiliate_daily_metrics_pkey PRIMARY KEY (id);


--
-- Name: affiliate_links_log affiliate_links_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_links_log
    ADD CONSTRAINT affiliate_links_log_pkey PRIMARY KEY (id);


--
-- Name: affiliate_metrics affiliate_metrics_affiliate_program_id_metric_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_metrics
    ADD CONSTRAINT affiliate_metrics_affiliate_program_id_metric_date_key UNIQUE (affiliate_program_id, metric_date);


--
-- Name: affiliate_metrics affiliate_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_metrics
    ADD CONSTRAINT affiliate_metrics_pkey PRIMARY KEY (id);


--
-- Name: affiliate_partners affiliate_partners_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_partners
    ADD CONSTRAINT affiliate_partners_code_key UNIQUE (code);


--
-- Name: affiliate_partners affiliate_partners_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_partners
    ADD CONSTRAINT affiliate_partners_pkey PRIMARY KEY (id);


--
-- Name: affiliate_payouts affiliate_payouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_payouts
    ADD CONSTRAINT affiliate_payouts_pkey PRIMARY KEY (id);


--
-- Name: affiliate_product_metrics affiliate_product_metrics_affiliate_program_id_product_id_m_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_product_metrics
    ADD CONSTRAINT affiliate_product_metrics_affiliate_program_id_product_id_m_key UNIQUE (affiliate_program_id, product_id, metric_date);


--
-- Name: affiliate_product_metrics affiliate_product_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_product_metrics
    ADD CONSTRAINT affiliate_product_metrics_pkey PRIMARY KEY (id);


--
-- Name: affiliate_program_catalog_items affiliate_program_catalog_ite_affiliate_program_id_product__key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_items
    ADD CONSTRAINT affiliate_program_catalog_ite_affiliate_program_id_product__key UNIQUE (affiliate_program_id, product_id);


--
-- Name: affiliate_program_catalog_item_events affiliate_program_catalog_item_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_item_events
    ADD CONSTRAINT affiliate_program_catalog_item_events_pkey PRIMARY KEY (id);


--
-- Name: affiliate_program_catalog_items affiliate_program_catalog_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_items
    ADD CONSTRAINT affiliate_program_catalog_items_pkey PRIMARY KEY (id);


--
-- Name: affiliate_program_closures affiliate_program_closures_one_per_program; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_closures
    ADD CONSTRAINT affiliate_program_closures_one_per_program UNIQUE (affiliate_program_id);


--
-- Name: affiliate_program_closures affiliate_program_closures_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_closures
    ADD CONSTRAINT affiliate_program_closures_pkey PRIMARY KEY (id);


--
-- Name: affiliate_program_order_handoffs affiliate_program_order_handoffs_one_per_closure_order; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_order_handoffs
    ADD CONSTRAINT affiliate_program_order_handoffs_one_per_closure_order UNIQUE (closure_id, order_id);


--
-- Name: affiliate_program_order_handoffs affiliate_program_order_handoffs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_order_handoffs
    ADD CONSTRAINT affiliate_program_order_handoffs_pkey PRIMARY KEY (id);


--
-- Name: affiliate_program_rate_configs affiliate_program_rate_configs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_rate_configs
    ADD CONSTRAINT affiliate_program_rate_configs_pkey PRIMARY KEY (program_type);


--
-- Name: affiliate_programs affiliate_programs_helper_id_program_type_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_programs
    ADD CONSTRAINT affiliate_programs_helper_id_program_type_key UNIQUE (helper_id, program_type);


--
-- Name: affiliate_programs affiliate_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_programs
    ADD CONSTRAINT affiliate_programs_pkey PRIMARY KEY (id);


--
-- Name: affiliate_referral_attributions affiliate_referral_attributio_referred_user_id_referral_lin_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_attributions
    ADD CONSTRAINT affiliate_referral_attributio_referred_user_id_referral_lin_key UNIQUE (referred_user_id, referral_link_id);


--
-- Name: affiliate_referral_attributions affiliate_referral_attributions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_attributions
    ADD CONSTRAINT affiliate_referral_attributions_pkey PRIMARY KEY (id);


--
-- Name: affiliate_referral_correction_requests affiliate_referral_correction_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_correction_requests
    ADD CONSTRAINT affiliate_referral_correction_requests_pkey PRIMARY KEY (id);


--
-- Name: affiliate_referral_links affiliate_referral_links_affiliate_program_id_label_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_links
    ADD CONSTRAINT affiliate_referral_links_affiliate_program_id_label_key UNIQUE (affiliate_program_id, label);


--
-- Name: affiliate_referral_links affiliate_referral_links_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_links
    ADD CONSTRAINT affiliate_referral_links_code_key UNIQUE (code);


--
-- Name: affiliate_referral_links affiliate_referral_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_links
    ADD CONSTRAINT affiliate_referral_links_pkey PRIMARY KEY (id);


--
-- Name: affiliate_statement_disputes affiliate_statement_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_statement_disputes
    ADD CONSTRAINT affiliate_statement_disputes_pkey PRIMARY KEY (id);


--
-- Name: affiliate_supplier_kit_items affiliate_supplier_kit_items_kit_id_product_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_items
    ADD CONSTRAINT affiliate_supplier_kit_items_kit_id_product_id_key UNIQUE (kit_id, product_id);


--
-- Name: affiliate_supplier_kit_items affiliate_supplier_kit_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_items
    ADD CONSTRAINT affiliate_supplier_kit_items_pkey PRIMARY KEY (id);


--
-- Name: affiliate_supplier_kit_substitutions affiliate_supplier_kit_substitutions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_substitutions
    ADD CONSTRAINT affiliate_supplier_kit_substitutions_pkey PRIMARY KEY (id);


--
-- Name: affiliate_supplier_kits affiliate_supplier_kits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kits
    ADD CONSTRAINT affiliate_supplier_kits_pkey PRIMARY KEY (id);


--
-- Name: affiliate_supplier_order_decisions affiliate_supplier_order_decisions_one_per_order_program; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_decisions
    ADD CONSTRAINT affiliate_supplier_order_decisions_one_per_order_program UNIQUE (order_id, affiliate_program_id);


--
-- Name: affiliate_supplier_order_decisions affiliate_supplier_order_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_decisions
    ADD CONSTRAINT affiliate_supplier_order_decisions_pkey PRIMARY KEY (id);


--
-- Name: affiliate_supplier_order_delays affiliate_supplier_order_delays_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_delays
    ADD CONSTRAINT affiliate_supplier_order_delays_pkey PRIMARY KEY (id);


--
-- Name: affiliate_supplier_order_escalations affiliate_supplier_order_escalations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_escalations
    ADD CONSTRAINT affiliate_supplier_order_escalations_pkey PRIMARY KEY (id);


--
-- Name: affiliate_top_products affiliate_top_products_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_top_products
    ADD CONSTRAINT affiliate_top_products_pkey PRIMARY KEY (id);


--
-- Name: affiliate_visitor_sessions affiliate_visitor_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_visitor_sessions
    ADD CONSTRAINT affiliate_visitor_sessions_pkey PRIMARY KEY (id);


--
-- Name: agent_applications agent_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_applications
    ADD CONSTRAINT agent_applications_pkey PRIMARY KEY (id);


--
-- Name: agent_availability_log agent_availability_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_availability_log
    ADD CONSTRAINT agent_availability_log_pkey PRIMARY KEY (id);


--
-- Name: agent_daily_performance agent_daily_performance_agent_id_performance_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_daily_performance
    ADD CONSTRAINT agent_daily_performance_agent_id_performance_date_key UNIQUE (agent_id, performance_date);


--
-- Name: agent_daily_performance agent_daily_performance_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_daily_performance
    ADD CONSTRAINT agent_daily_performance_pkey PRIMARY KEY (id);


--
-- Name: agent_shifts agent_shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_shifts
    ADD CONSTRAINT agent_shifts_pkey PRIMARY KEY (id);


--
-- Name: agent_skills agent_skills_agent_id_skill_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_skills
    ADD CONSTRAINT agent_skills_agent_id_skill_name_key UNIQUE (agent_id, skill_name);


--
-- Name: agent_skills agent_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_skills
    ADD CONSTRAINT agent_skills_pkey PRIMARY KEY (id);


--
-- Name: amazon_associate_reports amazon_associate_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_associate_reports
    ADD CONSTRAINT amazon_associate_reports_pkey PRIMARY KEY (id);


--
-- Name: amazon_associate_reports amazon_associate_reports_report_ref_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_associate_reports
    ADD CONSTRAINT amazon_associate_reports_report_ref_key UNIQUE (report_ref);


--
-- Name: amazon_campaign_results amazon_campaign_results_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_campaign_results
    ADD CONSTRAINT amazon_campaign_results_pkey PRIMARY KEY (id);


--
-- Name: amazon_campaign_results amazon_campaign_results_report_id_tracking_tag_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_campaign_results
    ADD CONSTRAINT amazon_campaign_results_report_id_tracking_tag_key UNIQUE (report_id, tracking_tag);


--
-- Name: amazon_offer_items amazon_offer_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_offer_items
    ADD CONSTRAINT amazon_offer_items_pkey PRIMARY KEY (offer_id);


--
-- Name: analytics_query_audit analytics_query_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.analytics_query_audit
    ADD CONSTRAINT analytics_query_audit_pkey PRIMARY KEY (id);


--
-- Name: api_product_keys api_product_keys_key_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_keys
    ADD CONSTRAINT api_product_keys_key_hash_key UNIQUE (key_hash);


--
-- Name: api_product_keys api_product_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_keys
    ADD CONSTRAINT api_product_keys_pkey PRIMARY KEY (id);


--
-- Name: api_product_subscriptions api_product_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_subscriptions
    ADD CONSTRAINT api_product_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: api_product_usage_logs api_product_usage_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_usage_logs
    ADD CONSTRAINT api_product_usage_logs_pkey PRIMARY KEY (id);


--
-- Name: api_products api_products_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_products
    ADD CONSTRAINT api_products_pkey PRIMARY KEY (id);


--
-- Name: appointment_address_private appointment_address_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_address_private
    ADD CONSTRAINT appointment_address_private_pkey PRIMARY KEY (appointment_id);


--
-- Name: appointment_attachments appointment_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_attachments
    ADD CONSTRAINT appointment_attachments_pkey PRIMARY KEY (id);


--
-- Name: appointment_feedback appointment_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_feedback
    ADD CONSTRAINT appointment_feedback_pkey PRIMARY KEY (id);


--
-- Name: appointment_notification_settings appointment_notification_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_notification_settings
    ADD CONSTRAINT appointment_notification_settings_pkey PRIMARY KEY (id);


--
-- Name: appointment_notification_templates appointment_notification_temp_business_id_notification_type_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_notification_templates
    ADD CONSTRAINT appointment_notification_temp_business_id_notification_type_key UNIQUE (business_id, notification_type, trigger_event, channel);


--
-- Name: appointment_notification_templates appointment_notification_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_notification_templates
    ADD CONSTRAINT appointment_notification_templates_pkey PRIMARY KEY (id);


--
-- Name: appointment_payment_agreements appointment_payment_agreements_appointment_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_payment_agreements
    ADD CONSTRAINT appointment_payment_agreements_appointment_id_key UNIQUE (appointment_id);


--
-- Name: appointment_payment_agreements appointment_payment_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_payment_agreements
    ADD CONSTRAINT appointment_payment_agreements_pkey PRIMARY KEY (id);


--
-- Name: appointment_recurrence_rules appointment_recurrence_rules_appointment_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_recurrence_rules
    ADD CONSTRAINT appointment_recurrence_rules_appointment_id_key UNIQUE (appointment_id);


--
-- Name: appointment_recurrence_rules appointment_recurrence_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_recurrence_rules
    ADD CONSTRAINT appointment_recurrence_rules_pkey PRIMARY KEY (id);


--
-- Name: appointment_reschedule_requests appointment_reschedule_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_reschedule_requests
    ADD CONSTRAINT appointment_reschedule_requests_pkey PRIMARY KEY (id);


--
-- Name: appointment_waitlist appointment_waitlist_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_waitlist
    ADD CONSTRAINT appointment_waitlist_pkey PRIMARY KEY (id);


--
-- Name: appointments appointments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments
    ADD CONSTRAINT appointments_pkey PRIMARY KEY (id);


--
-- Name: audit_request_annotations audit_request_annotations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_annotations
    ADD CONSTRAINT audit_request_annotations_pkey PRIMARY KEY (id);


--
-- Name: audit_request_corrections audit_request_corrections_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_corrections
    ADD CONSTRAINT audit_request_corrections_pkey PRIMARY KEY (id);


--
-- Name: audit_request_evidence audit_request_evidence_audit_request_id_document_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_evidence
    ADD CONSTRAINT audit_request_evidence_audit_request_id_document_id_key UNIQUE (audit_request_id, document_id);


--
-- Name: audit_request_evidence audit_request_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_evidence
    ADD CONSTRAINT audit_request_evidence_pkey PRIMARY KEY (id);


--
-- Name: audit_request_invitations audit_request_invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_invitations
    ADD CONSTRAINT audit_request_invitations_pkey PRIMARY KEY (id);


--
-- Name: audit_request_messages audit_request_messages_audit_request_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_messages
    ADD CONSTRAINT audit_request_messages_audit_request_id_idempotency_key_key UNIQUE (audit_request_id, idempotency_key);


--
-- Name: audit_request_messages audit_request_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_messages
    ADD CONSTRAINT audit_request_messages_pkey PRIMARY KEY (id);


--
-- Name: audit_request_receipts audit_request_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_receipts
    ADD CONSTRAINT audit_request_receipts_pkey PRIMARY KEY (id);


--
-- Name: audit_request_scope_reviews audit_request_scope_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_scope_reviews
    ADD CONSTRAINT audit_request_scope_reviews_pkey PRIMARY KEY (id);


--
-- Name: audit_request_shares audit_request_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_request_shares
    ADD CONSTRAINT audit_request_shares_pkey PRIMARY KEY (id);


--
-- Name: audit_requests audit_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.audit_requests
    ADD CONSTRAINT audit_requests_pkey PRIMARY KEY (id);


--
-- Name: availability_blocks availability_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.availability_blocks
    ADD CONSTRAINT availability_blocks_pkey PRIMARY KEY (id);


--
-- Name: business_appointments ba_no_staff_double_booking; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointments
    ADD CONSTRAINT ba_no_staff_double_booking EXCLUDE USING gist (staff_id WITH =, tstzrange(start_time, end_time) WITH &&) WHERE (((staff_id IS NOT NULL) AND ((status)::text <> ALL ((ARRAY['cancelled'::character varying, 'no_show'::character varying])::text[]))));


--
-- Name: background_candidate_successor_indexes background_candidate_successor_indexes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.background_candidate_successor_indexes
    ADD CONSTRAINT background_candidate_successor_indexes_pkey PRIMARY KEY (background_check_id);


--
-- Name: background_checks background_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.background_checks
    ADD CONSTRAINT background_checks_pkey PRIMARY KEY (id);


--
-- Name: backup_log backup_log_backup_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.backup_log
    ADD CONSTRAINT backup_log_backup_id_key UNIQUE (backup_id);


--
-- Name: backup_log backup_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.backup_log
    ADD CONSTRAINT backup_log_pkey PRIMARY KEY (id);


--
-- Name: badges badges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.badges
    ADD CONSTRAINT badges_pkey PRIMARY KEY (id);


--
-- Name: business_broadcasts bb_channels_check; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.business_broadcasts
    ADD CONSTRAINT bb_channels_check CHECK (((channels IS NULL) OR ((cardinality(channels) > 0) AND (channels <@ ARRAY['in_app'::text, 'push'::text, 'email'::text])))) NOT VALID;


--
-- Name: beauty_intake_requests beauty_intake_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_intake_requests
    ADD CONSTRAINT beauty_intake_requests_pkey PRIMARY KEY (id);


--
-- Name: beauty_membership_packages beauty_membership_packages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_membership_packages
    ADD CONSTRAINT beauty_membership_packages_pkey PRIMARY KEY (id);


--
-- Name: beauty_operation_settings beauty_operation_settings_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_operation_settings
    ADD CONSTRAINT beauty_operation_settings_business_id_key UNIQUE (business_id);


--
-- Name: beauty_operation_settings beauty_operation_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_operation_settings
    ADD CONSTRAINT beauty_operation_settings_pkey PRIMARY KEY (id);


--
-- Name: beauty_trust_records beauty_trust_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.beauty_trust_records
    ADD CONSTRAINT beauty_trust_records_pkey PRIMARY KEY (id);


--
-- Name: bids bids_job_id_helper_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.bids
    ADD CONSTRAINT bids_job_id_helper_id_key UNIQUE (job_id, helper_id);


--
-- Name: bids bids_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.bids
    ADD CONSTRAINT bids_pkey PRIMARY KEY (id);


--
-- Name: booking_callbacks booking_callbacks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_callbacks
    ADD CONSTRAINT booking_callbacks_pkey PRIMARY KEY (id);


--
-- Name: booking_contact_corrections booking_contact_corrections_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_contact_corrections
    ADD CONSTRAINT booking_contact_corrections_pkey PRIMARY KEY (id);


--
-- Name: booking_link_deliveries booking_link_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_deliveries
    ADD CONSTRAINT booking_link_deliveries_pkey PRIMARY KEY (id);


--
-- Name: booking_link_renewals booking_link_renewals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_renewals
    ADD CONSTRAINT booking_link_renewals_pkey PRIMARY KEY (id);


--
-- Name: booking_link_update_emails booking_link_update_emails_booking_id_link_kind_email_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_update_emails
    ADD CONSTRAINT booking_link_update_emails_booking_id_link_kind_email_key UNIQUE (booking_id, link_kind, email);


--
-- Name: booking_link_update_emails booking_link_update_emails_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_link_update_emails
    ADD CONSTRAINT booking_link_update_emails_pkey PRIMARY KEY (id);


--
-- Name: booking_notification_opt_outs booking_notification_opt_outs_booking_id_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_notification_opt_outs
    ADD CONSTRAINT booking_notification_opt_outs_booking_id_token_hash_key UNIQUE (booking_id, token_hash);


--
-- Name: booking_notification_opt_outs booking_notification_opt_outs_booking_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_notification_opt_outs
    ADD CONSTRAINT booking_notification_opt_outs_booking_id_user_id_key UNIQUE (booking_id, user_id);


--
-- Name: booking_notification_opt_outs booking_notification_opt_outs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_notification_opt_outs
    ADD CONSTRAINT booking_notification_opt_outs_pkey PRIMARY KEY (id);


--
-- Name: booking_recipient_feedback booking_recipient_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_recipient_feedback
    ADD CONSTRAINT booking_recipient_feedback_pkey PRIMARY KEY (id);


--
-- Name: booking_request_audit_log booking_request_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_request_audit_log
    ADD CONSTRAINT booking_request_audit_log_pkey PRIMARY KEY (id);


--
-- Name: booking_request_preferences booking_request_preferences_helper_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_request_preferences
    ADD CONSTRAINT booking_request_preferences_helper_id_key UNIQUE (helper_id);


--
-- Name: booking_request_preferences booking_request_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_request_preferences
    ADD CONSTRAINT booking_request_preferences_pkey PRIMARY KEY (id);


--
-- Name: booking_requests booking_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_requests
    ADD CONSTRAINT booking_requests_pkey PRIMARY KEY (id);


--
-- Name: booking_requests booking_requests_promo_discount_check; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.booking_requests
    ADD CONSTRAINT booking_requests_promo_discount_check CHECK ((promo_discount_cents >= 0)) NOT VALID;


--
-- Name: booking_reschedule_proposals booking_reschedule_proposals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_reschedule_proposals
    ADD CONSTRAINT booking_reschedule_proposals_pkey PRIMARY KEY (id);


--
-- Name: booking_site_actions booking_site_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_site_actions
    ADD CONSTRAINT booking_site_actions_pkey PRIMARY KEY (id);


--
-- Name: booking_site_photos booking_site_photos_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_site_photos
    ADD CONSTRAINT booking_site_photos_pkey PRIMARY KEY (id);


--
-- Name: booking_sponsorship_charges booking_sponsorship_charges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_sponsorship_charges
    ADD CONSTRAINT booking_sponsorship_charges_pkey PRIMARY KEY (id);


--
-- Name: booking_sponsorships booking_sponsorships_invite_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_sponsorships
    ADD CONSTRAINT booking_sponsorships_invite_token_key UNIQUE (invite_token);


--
-- Name: booking_sponsorships booking_sponsorships_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_sponsorships
    ADD CONSTRAINT booking_sponsorships_pkey PRIMARY KEY (id);


--
-- Name: booking_update_email_successor_indexes booking_update_email_successor_indexes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_update_email_successor_indexes
    ADD CONSTRAINT booking_update_email_successor_indexes_pkey PRIMARY KEY (update_email_id);


--
-- Name: booking_visit_archives booking_visit_archives_booking_id_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_visit_archives
    ADD CONSTRAINT booking_visit_archives_booking_id_token_hash_key UNIQUE (booking_id, token_hash);


--
-- Name: booking_visit_archives booking_visit_archives_booking_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_visit_archives
    ADD CONSTRAINT booking_visit_archives_booking_id_user_id_key UNIQUE (booking_id, user_id);


--
-- Name: booking_visit_archives booking_visit_archives_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_visit_archives
    ADD CONSTRAINT booking_visit_archives_pkey PRIMARY KEY (id);


--
-- Name: booking_visit_reminders booking_visit_reminders_booking_id_party_role_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_visit_reminders
    ADD CONSTRAINT booking_visit_reminders_booking_id_party_role_key UNIQUE (booking_id, party_role);


--
-- Name: booking_visit_reminders booking_visit_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_visit_reminders
    ADD CONSTRAINT booking_visit_reminders_pkey PRIMARY KEY (id);


--
-- Name: brand_menu_publications brand_menu_publications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications
    ADD CONSTRAINT brand_menu_publications_pkey PRIMARY KEY (id);


--
-- Name: brand_menu_publish_batches brand_menu_publish_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publish_batches
    ADD CONSTRAINT brand_menu_publish_batches_pkey PRIMARY KEY (id);


--
-- Name: budget_categories budget_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.budget_categories
    ADD CONSTRAINT budget_categories_pkey PRIMARY KEY (id);


--
-- Name: budget_categories budget_categories_user_id_category_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.budget_categories
    ADD CONSTRAINT budget_categories_user_id_category_key UNIQUE (user_id, category);


--
-- Name: bulk_visibility_idempotency_items bulk_visibility_idempotency_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.bulk_visibility_idempotency_items
    ADD CONSTRAINT bulk_visibility_idempotency_items_pkey PRIMARY KEY (idempotency_key, item_index);


--
-- Name: bulk_visibility_idempotency bulk_visibility_idempotency_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.bulk_visibility_idempotency
    ADD CONSTRAINT bulk_visibility_idempotency_pkey PRIMARY KEY (idempotency_key);


--
-- Name: business_absence_delegations business_absence_delegations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_absence_delegations
    ADD CONSTRAINT business_absence_delegations_pkey PRIMARY KEY (id);


--
-- Name: business_access_code_redemptions business_access_code_redemptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_access_code_redemptions
    ADD CONSTRAINT business_access_code_redemptions_pkey PRIMARY KEY (id);


--
-- Name: business_access_codes business_access_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_access_codes
    ADD CONSTRAINT business_access_codes_pkey PRIMARY KEY (id);


--
-- Name: business_advanced_settings business_advanced_settings_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_advanced_settings
    ADD CONSTRAINT business_advanced_settings_business_id_key UNIQUE (business_id);


--
-- Name: business_advanced_settings business_advanced_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_advanced_settings
    ADD CONSTRAINT business_advanced_settings_pkey PRIMARY KEY (id);


--
-- Name: business_appointment_assignment_events business_appointment_assignment_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_assignment_events
    ADD CONSTRAINT business_appointment_assignment_events_pkey PRIMARY KEY (id);


--
-- Name: business_appointment_checklist_items business_appointment_checklist_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_checklist_items
    ADD CONSTRAINT business_appointment_checklist_items_pkey PRIMARY KEY (id);


--
-- Name: business_appointment_completions business_appointment_completions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_completions
    ADD CONSTRAINT business_appointment_completions_pkey PRIMARY KEY (appointment_id);


--
-- Name: business_appointment_crew business_appointment_crew_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_crew
    ADD CONSTRAINT business_appointment_crew_pkey PRIMARY KEY (appointment_id, user_id);


--
-- Name: business_appointment_documents business_appointment_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_documents
    ADD CONSTRAINT business_appointment_documents_pkey PRIMARY KEY (id);


--
-- Name: business_appointment_materials business_appointment_materials_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_materials
    ADD CONSTRAINT business_appointment_materials_pkey PRIMARY KEY (id);


--
-- Name: business_appointment_notes business_appointment_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_notes
    ADD CONSTRAINT business_appointment_notes_pkey PRIMARY KEY (id);


--
-- Name: business_appointment_progress business_appointment_progress_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_progress
    ADD CONSTRAINT business_appointment_progress_pkey PRIMARY KEY (id);


--
-- Name: business_appointment_reminders business_appointment_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_reminders
    ADD CONSTRAINT business_appointment_reminders_pkey PRIMARY KEY (id);


--
-- Name: business_appointment_reschedule_history business_appointment_reschedule_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_reschedule_history
    ADD CONSTRAINT business_appointment_reschedule_history_pkey PRIMARY KEY (id);


--
-- Name: business_appointments business_appointments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointments
    ADD CONSTRAINT business_appointments_pkey PRIMARY KEY (id);


--
-- Name: business_audit_log business_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_audit_log
    ADD CONSTRAINT business_audit_log_pkey PRIMARY KEY (id);


--
-- Name: business_booking_rules business_booking_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_booking_rules
    ADD CONSTRAINT business_booking_rules_pkey PRIMARY KEY (id);


--
-- Name: business_broadcast_deliveries business_broadcast_deliveries_broadcast_id_recipient_id_cha_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_deliveries
    ADD CONSTRAINT business_broadcast_deliveries_broadcast_id_recipient_id_cha_key UNIQUE (broadcast_id, recipient_id, channel);


--
-- Name: business_broadcast_deliveries business_broadcast_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_deliveries
    ADD CONSTRAINT business_broadcast_deliveries_pkey PRIMARY KEY (id);


--
-- Name: business_broadcast_recipients business_broadcast_recipients_broadcast_id_client_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_recipients
    ADD CONSTRAINT business_broadcast_recipients_broadcast_id_client_id_key UNIQUE (broadcast_id, client_id);


--
-- Name: business_broadcast_recipients business_broadcast_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_recipients
    ADD CONSTRAINT business_broadcast_recipients_pkey PRIMARY KEY (id);


--
-- Name: business_broadcast_recipients business_broadcast_recipients_tracking_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_recipients
    ADD CONSTRAINT business_broadcast_recipients_tracking_token_key UNIQUE (tracking_token);


--
-- Name: business_broadcast_suppressions business_broadcast_suppressions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_suppressions
    ADD CONSTRAINT business_broadcast_suppressions_pkey PRIMARY KEY (id);


--
-- Name: business_broadcasts business_broadcasts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcasts
    ADD CONSTRAINT business_broadcasts_pkey PRIMARY KEY (id);


--
-- Name: business_client_packages business_client_packages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_client_packages
    ADD CONSTRAINT business_client_packages_pkey PRIMARY KEY (id);


--
-- Name: business_clients business_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_clients
    ADD CONSTRAINT business_clients_pkey PRIMARY KEY (id);


--
-- Name: business_closure_plans business_closure_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_closure_plans
    ADD CONSTRAINT business_closure_plans_pkey PRIMARY KEY (business_id);


--
-- Name: business_conversation_participants business_conversation_participants_conversation_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversation_participants
    ADD CONSTRAINT business_conversation_participants_conversation_id_user_id_key UNIQUE (conversation_id, user_id);


--
-- Name: business_conversation_participants business_conversation_participants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversation_participants
    ADD CONSTRAINT business_conversation_participants_pkey PRIMARY KEY (id);


--
-- Name: business_conversations business_conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_conversations
    ADD CONSTRAINT business_conversations_pkey PRIMARY KEY (id);


--
-- Name: business_cost_snapshots business_cost_snapshots_business_id_period_month_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_cost_snapshots
    ADD CONSTRAINT business_cost_snapshots_business_id_period_month_version_key UNIQUE (business_id, period_month, version);


--
-- Name: business_cost_snapshots business_cost_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_cost_snapshots
    ADD CONSTRAINT business_cost_snapshots_pkey PRIMARY KEY (id);


--
-- Name: business_crew_members business_crew_members_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_crew_members
    ADD CONSTRAINT business_crew_members_pkey PRIMARY KEY (crew_id, user_id);


--
-- Name: business_crews business_crews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_crews
    ADD CONSTRAINT business_crews_pkey PRIMARY KEY (id);


--
-- Name: business_daily_metrics business_daily_metrics_business_id_metric_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_daily_metrics
    ADD CONSTRAINT business_daily_metrics_business_id_metric_date_key UNIQUE (business_id, metric_date);


--
-- Name: business_daily_metrics business_daily_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_daily_metrics
    ADD CONSTRAINT business_daily_metrics_pkey PRIMARY KEY (id);


--
-- Name: business_deputies business_deputies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_deputies
    ADD CONSTRAINT business_deputies_pkey PRIMARY KEY (id);


--
-- Name: business_ein_successor_indexes business_ein_successor_indexes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_ein_successor_indexes
    ADD CONSTRAINT business_ein_successor_indexes_pkey PRIMARY KEY (business_id);


--
-- Name: business_events business_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_events
    ADD CONSTRAINT business_events_pkey PRIMARY KEY (id);


--
-- Name: business_expense_categories business_expense_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expense_categories
    ADD CONSTRAINT business_expense_categories_pkey PRIMARY KEY (id);


--
-- Name: business_expenses business_expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expenses
    ADD CONSTRAINT business_expenses_pkey PRIMARY KEY (id);


--
-- Name: business_faqs business_faqs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_faqs
    ADD CONSTRAINT business_faqs_pkey PRIMARY KEY (id);


--
-- Name: business_feature_settings business_feature_settings_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feature_settings
    ADD CONSTRAINT business_feature_settings_business_id_key UNIQUE (business_id);


--
-- Name: business_feature_settings business_feature_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feature_settings
    ADD CONSTRAINT business_feature_settings_pkey PRIMARY KEY (id);


--
-- Name: business_feature_usage business_feature_usage_business_id_feature_name_month_year_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feature_usage
    ADD CONSTRAINT business_feature_usage_business_id_feature_name_month_year_key UNIQUE (business_id, feature_name, month_year);


--
-- Name: business_feature_usage business_feature_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feature_usage
    ADD CONSTRAINT business_feature_usage_pkey PRIMARY KEY (id);


--
-- Name: business_featured_placement_requests business_featured_placement_requests_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_featured_placement_requests
    ADD CONSTRAINT business_featured_placement_requests_business_id_key UNIQUE (business_id);


--
-- Name: business_featured_placement_requests business_featured_placement_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_featured_placement_requests
    ADD CONSTRAINT business_featured_placement_requests_pkey PRIMARY KEY (id);


--
-- Name: business_feedback_followups business_feedback_followups_appointment_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feedback_followups
    ADD CONSTRAINT business_feedback_followups_appointment_id_key UNIQUE (appointment_id);


--
-- Name: business_feedback_followups business_feedback_followups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feedback_followups
    ADD CONSTRAINT business_feedback_followups_pkey PRIMARY KEY (id);


--
-- Name: business_gallery business_gallery_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_gallery
    ADD CONSTRAINT business_gallery_pkey PRIMARY KEY (id);


--
-- Name: business_goals business_goals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_goals
    ADD CONSTRAINT business_goals_pkey PRIMARY KEY (id);


--
-- Name: business_handoff_acknowledgments business_handoff_acknowledgments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_handoff_acknowledgments
    ADD CONSTRAINT business_handoff_acknowledgments_pkey PRIMARY KEY (id);


--
-- Name: business_health_alerts business_health_alerts_business_id_alert_type_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_health_alerts
    ADD CONSTRAINT business_health_alerts_business_id_alert_type_key UNIQUE (business_id, alert_type);


--
-- Name: business_health_alerts business_health_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_health_alerts
    ADD CONSTRAINT business_health_alerts_pkey PRIMARY KEY (id);


--
-- Name: business_holidays business_holidays_business_id_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_holidays
    ADD CONSTRAINT business_holidays_business_id_date_key UNIQUE (business_id, date);


--
-- Name: business_holidays business_holidays_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_holidays
    ADD CONSTRAINT business_holidays_pkey PRIMARY KEY (id);


--
-- Name: business_hours business_hours_business_id_day_of_week_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_hours
    ADD CONSTRAINT business_hours_business_id_day_of_week_key UNIQUE (business_id, day_of_week);


--
-- Name: business_hours business_hours_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_hours
    ADD CONSTRAINT business_hours_pkey PRIMARY KEY (id);


--
-- Name: business_integration_config_versions business_integration_config_v_integration_id_version_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_config_versions
    ADD CONSTRAINT business_integration_config_v_integration_id_version_number_key UNIQUE (integration_id, version_number);


--
-- Name: business_integration_config_versions business_integration_config_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_config_versions
    ADD CONSTRAINT business_integration_config_versions_pkey PRIMARY KEY (id);


--
-- Name: business_integration_promotions business_integration_promotions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_promotions
    ADD CONSTRAINT business_integration_promotions_pkey PRIMARY KEY (id);


--
-- Name: business_integration_test_runs business_integration_test_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integration_test_runs
    ADD CONSTRAINT business_integration_test_runs_pkey PRIMARY KEY (id);


--
-- Name: business_integrations business_integrations_business_env_type_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integrations
    ADD CONSTRAINT business_integrations_business_env_type_key UNIQUE (business_id, integration_type, environment);


--
-- Name: business_integrations business_integrations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_integrations
    ADD CONSTRAINT business_integrations_pkey PRIMARY KEY (id);


--
-- Name: business_invite_tokens business_invite_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invite_tokens
    ADD CONSTRAINT business_invite_tokens_pkey PRIMARY KEY (id);


--
-- Name: business_invite_tokens business_invite_tokens_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invite_tokens
    ADD CONSTRAINT business_invite_tokens_token_key UNIQUE (token);


--
-- Name: business_invoice_payment_links business_invoice_payment_link_invoice_id_payment_type_payme_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoice_payment_links
    ADD CONSTRAINT business_invoice_payment_link_invoice_id_payment_type_payme_key UNIQUE (invoice_id, payment_type, payment_reference);


--
-- Name: business_invoice_payment_links business_invoice_payment_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoice_payment_links
    ADD CONSTRAINT business_invoice_payment_links_pkey PRIMARY KEY (id);


--
-- Name: business_invoice_payment_proof_uses business_invoice_payment_proo_invoice_id_previous_paid_mino_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoice_payment_proof_uses
    ADD CONSTRAINT business_invoice_payment_proo_invoice_id_previous_paid_mino_key UNIQUE (invoice_id, previous_paid_minor);


--
-- Name: business_invoice_payment_proof_uses business_invoice_payment_proof_us_invoice_id_review_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoice_payment_proof_uses
    ADD CONSTRAINT business_invoice_payment_proof_us_invoice_id_review_version_key UNIQUE (invoice_id, review_version);


--
-- Name: business_invoice_payment_proof_uses business_invoice_payment_proof_uses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoice_payment_proof_uses
    ADD CONSTRAINT business_invoice_payment_proof_uses_pkey PRIMARY KEY (id);


--
-- Name: business_invoice_payment_proof_uses business_invoice_payment_proof_uses_proof_binding_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoice_payment_proof_uses
    ADD CONSTRAINT business_invoice_payment_proof_uses_proof_binding_id_key UNIQUE (proof_binding_id);


--
-- Name: business_invoices business_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoices
    ADD CONSTRAINT business_invoices_pkey PRIMARY KEY (id);


--
-- Name: business_invoices business_invoices_public_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoices
    ADD CONSTRAINT business_invoices_public_token_key UNIQUE (public_token);


--
-- Name: business_launch_attachments business_launch_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_launch_attachments
    ADD CONSTRAINT business_launch_attachments_pkey PRIMARY KEY (id);


--
-- Name: business_launch_attachments business_launch_attachments_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_launch_attachments
    ADD CONSTRAINT business_launch_attachments_storage_key_key UNIQUE (storage_key);


--
-- Name: business_leads business_leads_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_leads
    ADD CONSTRAINT business_leads_pkey PRIMARY KEY (id);


--
-- Name: business_listing_claims business_listing_claims_claimant_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_listing_claims
    ADD CONSTRAINT business_listing_claims_claimant_id_request_id_key UNIQUE (claimant_id, request_id);


--
-- Name: business_listing_claims business_listing_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_listing_claims
    ADD CONSTRAINT business_listing_claims_pkey PRIMARY KEY (id);


--
-- Name: business_location_checklist_items business_location_checklist_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_location_checklist_items
    ADD CONSTRAINT business_location_checklist_items_pkey PRIMARY KEY (id);


--
-- Name: business_loyalty_tiers business_loyalty_tiers_business_id_tier_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_loyalty_tiers
    ADD CONSTRAINT business_loyalty_tiers_business_id_tier_name_key UNIQUE (business_id, tier_name);


--
-- Name: business_loyalty_tiers business_loyalty_tiers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_loyalty_tiers
    ADD CONSTRAINT business_loyalty_tiers_pkey PRIMARY KEY (id);


--
-- Name: business_media_assets business_media_assets_business_id_kind_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_media_assets
    ADD CONSTRAINT business_media_assets_business_id_kind_key UNIQUE (business_id, kind);


--
-- Name: business_media_assets business_media_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_media_assets
    ADD CONSTRAINT business_media_assets_pkey PRIMARY KEY (id);


--
-- Name: business_member_onboarding_confirmations business_member_onboarding_confirmations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_member_onboarding_confirmations
    ADD CONSTRAINT business_member_onboarding_confirmations_pkey PRIMARY KEY (id);


--
-- Name: business_member_onboarding_confirmations business_member_onboarding_confirmations_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_member_onboarding_confirmations
    ADD CONSTRAINT business_member_onboarding_confirmations_unique UNIQUE (business_id, user_id, item);


--
-- Name: business_member_wage_private business_member_wage_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_member_wage_private
    ADD CONSTRAINT business_member_wage_private_pkey PRIMARY KEY (membership_id);


--
-- Name: business_members business_members_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_members
    ADD CONSTRAINT business_members_pkey PRIMARY KEY (id);


--
-- Name: business_membership_expiry_history business_membership_expiry_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_membership_expiry_history
    ADD CONSTRAINT business_membership_expiry_history_pkey PRIMARY KEY (id);


--
-- Name: business_message_attachments business_message_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_message_attachments
    ADD CONSTRAINT business_message_attachments_pkey PRIMARY KEY (id);


--
-- Name: business_message_templates business_message_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_message_templates
    ADD CONSTRAINT business_message_templates_pkey PRIMARY KEY (id);


--
-- Name: business_messages business_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_messages
    ADD CONSTRAINT business_messages_pkey PRIMARY KEY (id);


--
-- Name: business_note_mentions business_note_mentions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_note_mentions
    ADD CONSTRAINT business_note_mentions_pkey PRIMARY KEY (note_id, user_id);


--
-- Name: business_operating_policies business_operating_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_operating_policies
    ADD CONSTRAINT business_operating_policies_pkey PRIMARY KEY (business_id);


--
-- Name: business_operating_policy_history business_operating_policy_history_business_id_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_operating_policy_history
    ADD CONSTRAINT business_operating_policy_history_business_id_version_key UNIQUE (business_id, version);


--
-- Name: business_operating_policy_history business_operating_policy_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_operating_policy_history
    ADD CONSTRAINT business_operating_policy_history_pkey PRIMARY KEY (id);


--
-- Name: business_ownership_transfers business_ownership_transfers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_ownership_transfers
    ADD CONSTRAINT business_ownership_transfers_pkey PRIMARY KEY (id);


--
-- Name: business_payment_methods business_payment_methods_business_id_payment_provider_provi_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payment_methods
    ADD CONSTRAINT business_payment_methods_business_id_payment_provider_provi_key UNIQUE (business_id, payment_provider, provider_account_id);


--
-- Name: business_payment_methods business_payment_methods_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payment_methods
    ADD CONSTRAINT business_payment_methods_pkey PRIMARY KEY (id);


--
-- Name: business_payout_deposit_items business_payout_deposit_items_business_id_source_source_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payout_deposit_items
    ADD CONSTRAINT business_payout_deposit_items_business_id_source_source_id_key UNIQUE (business_id, source, source_id);


--
-- Name: business_payout_deposit_items business_payout_deposit_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payout_deposit_items
    ADD CONSTRAINT business_payout_deposit_items_pkey PRIMARY KEY (id);


--
-- Name: business_payout_deposits business_payout_deposits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payout_deposits
    ADD CONSTRAINT business_payout_deposits_pkey PRIMARY KEY (id);


--
-- Name: business_permission_requests business_permission_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_permission_requests
    ADD CONSTRAINT business_permission_requests_pkey PRIMARY KEY (id);


--
-- Name: business_policies business_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_policies
    ADD CONSTRAINT business_policies_pkey PRIMARY KEY (id);


--
-- Name: business_product_gallery business_product_gallery_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_gallery
    ADD CONSTRAINT business_product_gallery_pkey PRIMARY KEY (id);


--
-- Name: business_product_inventory business_product_inventory_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_inventory
    ADD CONSTRAINT business_product_inventory_pkey PRIMARY KEY (id);


--
-- Name: business_product_inventory business_product_inventory_variant_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_inventory
    ADD CONSTRAINT business_product_inventory_variant_id_key UNIQUE (variant_id);


--
-- Name: business_product_low_stock_alerts business_product_low_stock_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_low_stock_alerts
    ADD CONSTRAINT business_product_low_stock_alerts_pkey PRIMARY KEY (id);


--
-- Name: business_product_low_stock_alerts business_product_low_stock_alerts_variant_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_low_stock_alerts
    ADD CONSTRAINT business_product_low_stock_alerts_variant_id_key UNIQUE (variant_id);


--
-- Name: business_product_reviews business_product_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_reviews
    ADD CONSTRAINT business_product_reviews_pkey PRIMARY KEY (id);


--
-- Name: business_product_stock_history business_product_stock_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_stock_history
    ADD CONSTRAINT business_product_stock_history_pkey PRIMARY KEY (id);


--
-- Name: business_product_variants business_product_variants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_variants
    ADD CONSTRAINT business_product_variants_pkey PRIMARY KEY (id);


--
-- Name: business_product_variants business_product_variants_product_id_sku_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_product_variants
    ADD CONSTRAINT business_product_variants_product_id_sku_key UNIQUE (product_id, sku);


--
-- Name: business_products business_products_business_id_sku_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_products
    ADD CONSTRAINT business_products_business_id_sku_key UNIQUE (business_id, sku);


--
-- Name: business_products business_products_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_products
    ADD CONSTRAINT business_products_pkey PRIMARY KEY (id);


--
-- Name: business_promo_codes business_promo_codes_business_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_promo_codes
    ADD CONSTRAINT business_promo_codes_business_id_code_key UNIQUE (business_id, code);


--
-- Name: business_promo_codes business_promo_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_promo_codes
    ADD CONSTRAINT business_promo_codes_pkey PRIMARY KEY (id);


--
-- Name: business_quote_standards business_quote_standards_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quote_standards
    ADD CONSTRAINT business_quote_standards_pkey PRIMARY KEY (business_id);


--
-- Name: business_quote_templates business_quote_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quote_templates
    ADD CONSTRAINT business_quote_templates_pkey PRIMARY KEY (id);


--
-- Name: business_quotes business_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quotes
    ADD CONSTRAINT business_quotes_pkey PRIMARY KEY (id);


--
-- Name: business_quotes business_quotes_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quotes
    ADD CONSTRAINT business_quotes_token_key UNIQUE (token);


--
-- Name: business_recurring_billing business_recurring_billing_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_recurring_billing
    ADD CONSTRAINT business_recurring_billing_pkey PRIMARY KEY (id);


--
-- Name: business_revenue_summary business_revenue_summary_business_id_period_start_date_end__key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_revenue_summary
    ADD CONSTRAINT business_revenue_summary_business_id_period_start_date_end__key UNIQUE (business_id, period, start_date, end_date);


--
-- Name: business_revenue_summary business_revenue_summary_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_revenue_summary
    ADD CONSTRAINT business_revenue_summary_pkey PRIMARY KEY (id);


--
-- Name: business_review_requests business_review_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_review_requests
    ADD CONSTRAINT business_review_requests_pkey PRIMARY KEY (id);


--
-- Name: business_reviews business_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_reviews
    ADD CONSTRAINT business_reviews_pkey PRIMARY KEY (id);


--
-- Name: business_role_template_history business_role_template_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_role_template_history
    ADD CONSTRAINT business_role_template_history_pkey PRIMARY KEY (id);


--
-- Name: business_role_templates business_role_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_role_templates
    ADD CONSTRAINT business_role_templates_pkey PRIMARY KEY (id);


--
-- Name: business_service_availability business_service_availability_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_availability
    ADD CONSTRAINT business_service_availability_pkey PRIMARY KEY (id);


--
-- Name: business_service_blocked_times business_service_blocked_times_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_blocked_times
    ADD CONSTRAINT business_service_blocked_times_pkey PRIMARY KEY (id);


--
-- Name: business_service_checklists business_service_checklists_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_checklists
    ADD CONSTRAINT business_service_checklists_pkey PRIMARY KEY (service_id);


--
-- Name: business_service_issues business_service_issues_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_issues
    ADD CONSTRAINT business_service_issues_pkey PRIMARY KEY (id);


--
-- Name: business_service_issues business_service_issues_reporter_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_issues
    ADD CONSTRAINT business_service_issues_reporter_id_request_id_key UNIQUE (reporter_id, request_id);


--
-- Name: business_service_location_members business_service_location_members_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_location_members
    ADD CONSTRAINT business_service_location_members_pkey PRIMARY KEY (location_id, user_id);


--
-- Name: business_service_location_services business_service_location_services_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_location_services
    ADD CONSTRAINT business_service_location_services_pkey PRIMARY KEY (location_id, service_id);


--
-- Name: business_service_locations business_service_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_locations
    ADD CONSTRAINT business_service_locations_pkey PRIMARY KEY (id);


--
-- Name: business_service_metrics business_service_metrics_business_id_service_id_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_metrics
    ADD CONSTRAINT business_service_metrics_business_id_service_id_date_key UNIQUE (business_id, service_id, date);


--
-- Name: business_service_metrics business_service_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_metrics
    ADD CONSTRAINT business_service_metrics_pkey PRIMARY KEY (id);


--
-- Name: business_service_offering_history business_service_offering_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_offering_history
    ADD CONSTRAINT business_service_offering_history_pkey PRIMARY KEY (id);


--
-- Name: business_service_packages business_service_packages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_packages
    ADD CONSTRAINT business_service_packages_pkey PRIMARY KEY (id);


--
-- Name: business_service_policies business_service_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_policies
    ADD CONSTRAINT business_service_policies_pkey PRIMARY KEY (id);


--
-- Name: business_service_profiles business_service_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_profiles
    ADD CONSTRAINT business_service_profiles_pkey PRIMARY KEY (business_id);


--
-- Name: business_service_staff business_service_staff_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_staff
    ADD CONSTRAINT business_service_staff_pkey PRIMARY KEY (id);


--
-- Name: business_service_staff business_service_staff_service_id_staff_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_staff
    ADD CONSTRAINT business_service_staff_service_id_staff_id_key UNIQUE (service_id, staff_id);


--
-- Name: business_services business_services_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_services
    ADD CONSTRAINT business_services_pkey PRIMARY KEY (id);


--
-- Name: business_setup_progress business_setup_progress_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_setup_progress
    ADD CONSTRAINT business_setup_progress_pkey PRIMARY KEY (business_id);


--
-- Name: business_shift_coverage_requests business_shift_coverage_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_coverage_requests
    ADD CONSTRAINT business_shift_coverage_requests_pkey PRIMARY KEY (id);


--
-- Name: business_shift_handovers business_shift_handovers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_handovers
    ADD CONSTRAINT business_shift_handovers_pkey PRIMARY KEY (id);


--
-- Name: business_shift_reviews business_shift_reviews_business_id_user_id_review_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_reviews
    ADD CONSTRAINT business_shift_reviews_business_id_user_id_review_date_key UNIQUE (business_id, user_id, review_date);


--
-- Name: business_shift_reviews business_shift_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_reviews
    ADD CONSTRAINT business_shift_reviews_pkey PRIMARY KEY (id);


--
-- Name: business_shift_swap_requests business_shift_swap_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_swap_requests
    ADD CONSTRAINT business_shift_swap_requests_pkey PRIMARY KEY (id);


--
-- Name: business_shift_template_shifts business_shift_template_shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_template_shifts
    ADD CONSTRAINT business_shift_template_shifts_pkey PRIMARY KEY (id);


--
-- Name: business_shift_templates business_shift_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_templates
    ADD CONSTRAINT business_shift_templates_pkey PRIMARY KEY (id);


--
-- Name: business_shift_templates business_shift_templates_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_templates
    ADD CONSTRAINT business_shift_templates_unique UNIQUE (business_id, name);


--
-- Name: business_shift_version_wage_private business_shift_version_wage_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_version_wage_private
    ADD CONSTRAINT business_shift_version_wage_private_pkey PRIMARY KEY (version_id);


--
-- Name: business_skills business_skills_business_id_skill_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_skills
    ADD CONSTRAINT business_skills_business_id_skill_id_key UNIQUE (business_id, skill_id);


--
-- Name: business_skills business_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_skills
    ADD CONSTRAINT business_skills_pkey PRIMARY KEY (id);


--
-- Name: business_staff_availability business_staff_availability_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_availability
    ADD CONSTRAINT business_staff_availability_pkey PRIMARY KEY (id);


--
-- Name: business_staff_availability business_staff_availability_unique_window; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_availability
    ADD CONSTRAINT business_staff_availability_unique_window UNIQUE (business_id, user_id, day_of_week, start_time, end_time);


--
-- Name: business_staff_labor_profiles business_staff_labor_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_labor_profiles
    ADD CONSTRAINT business_staff_labor_profiles_pkey PRIMARY KEY (business_id, user_id);


--
-- Name: business_staff_offline_devices business_staff_offline_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_devices
    ADD CONSTRAINT business_staff_offline_devices_pkey PRIMARY KEY (id);


--
-- Name: business_staff_offline_punch_events business_staff_offline_punch_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_punch_events
    ADD CONSTRAINT business_staff_offline_punch_events_pkey PRIMARY KEY (event_id);


--
-- Name: business_staff_offline_punch_resolutions business_staff_offline_punch_resolutions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_offline_punch_resolutions
    ADD CONSTRAINT business_staff_offline_punch_resolutions_pkey PRIMARY KEY (event_id);


--
-- Name: business_staff_schedule_changes business_staff_schedule_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_schedule_changes
    ADD CONSTRAINT business_staff_schedule_changes_pkey PRIMARY KEY (id);


--
-- Name: business_staff_shift_acknowledgements business_staff_shift_acknowle_shift_id_user_id_shift_finger_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_acknowledgements
    ADD CONSTRAINT business_staff_shift_acknowle_shift_id_user_id_shift_finger_key UNIQUE (shift_id, user_id, shift_fingerprint);


--
-- Name: business_staff_shift_acknowledgements business_staff_shift_acknowledgements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_acknowledgements
    ADD CONSTRAINT business_staff_shift_acknowledgements_pkey PRIMARY KEY (id);


--
-- Name: business_staff_shift_versions business_staff_shift_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_versions
    ADD CONSTRAINT business_staff_shift_versions_pkey PRIMARY KEY (id);


--
-- Name: business_staff_shift_versions business_staff_shift_versions_shift_id_version_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_versions
    ADD CONSTRAINT business_staff_shift_versions_shift_id_version_number_key UNIQUE (shift_id, version_number);


--
-- Name: business_staff_shifts business_staff_shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shifts
    ADD CONSTRAINT business_staff_shifts_pkey PRIMARY KEY (id);


--
-- Name: business_tax_estimates business_tax_estimates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_tax_estimates
    ADD CONSTRAINT business_tax_estimates_pkey PRIMARY KEY (id);


--
-- Name: business_tax_estimates business_tax_estimates_user_id_business_id_tax_year_quarter_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_tax_estimates
    ADD CONSTRAINT business_tax_estimates_user_id_business_id_tax_year_quarter_key UNIQUE (user_id, business_id, tax_year, quarter);


--
-- Name: business_team_acknowledgments business_team_acknowledgments_document_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_acknowledgments
    ADD CONSTRAINT business_team_acknowledgments_document_id_user_id_key UNIQUE (document_id, user_id);


--
-- Name: business_team_acknowledgments business_team_acknowledgments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_acknowledgments
    ADD CONSTRAINT business_team_acknowledgments_pkey PRIMARY KEY (id);


--
-- Name: business_team_documents business_team_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_documents
    ADD CONSTRAINT business_team_documents_pkey PRIMARY KEY (id);


--
-- Name: business_team_task_events business_team_task_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_task_events
    ADD CONSTRAINT business_team_task_events_pkey PRIMARY KEY (id);


--
-- Name: business_team_tasks business_team_tasks_created_by_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_tasks
    ADD CONSTRAINT business_team_tasks_created_by_request_id_key UNIQUE (created_by, request_id);


--
-- Name: business_team_tasks business_team_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_tasks
    ADD CONSTRAINT business_team_tasks_pkey PRIMARY KEY (id);


--
-- Name: business_time_entries business_time_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entries
    ADD CONSTRAINT business_time_entries_pkey PRIMARY KEY (id);


--
-- Name: business_time_entry_corrections business_time_entry_corrections_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_corrections
    ADD CONSTRAINT business_time_entry_corrections_pkey PRIMARY KEY (id);


--
-- Name: business_time_entry_edits business_time_entry_edits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_edits
    ADD CONSTRAINT business_time_entry_edits_pkey PRIMARY KEY (id);


--
-- Name: business_time_off_accrual_events business_time_off_accrual_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_accrual_events
    ADD CONSTRAINT business_time_off_accrual_events_pkey PRIMARY KEY (id);


--
-- Name: business_time_off_balances business_time_off_balances_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_balances
    ADD CONSTRAINT business_time_off_balances_pkey PRIMARY KEY (id);


--
-- Name: business_time_off_balances business_time_off_balances_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_balances
    ADD CONSTRAINT business_time_off_balances_unique UNIQUE (business_id, user_id, request_type);


--
-- Name: business_time_off_policies business_time_off_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_policies
    ADD CONSTRAINT business_time_off_policies_pkey PRIMARY KEY (id);


--
-- Name: business_time_off_policies business_time_off_policies_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_policies
    ADD CONSTRAINT business_time_off_policies_unique UNIQUE (business_id, user_id, request_type);


--
-- Name: business_time_off_requests business_time_off_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_requests
    ADD CONSTRAINT business_time_off_requests_pkey PRIMARY KEY (id);


--
-- Name: business_webhooks business_webhooks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_webhooks
    ADD CONSTRAINT business_webhooks_pkey PRIMARY KEY (id);


--
-- Name: business_work_exceptions business_work_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions
    ADD CONSTRAINT business_work_exceptions_pkey PRIMARY KEY (id);


--
-- Name: business_work_exceptions business_work_exceptions_raised_by_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions
    ADD CONSTRAINT business_work_exceptions_raised_by_request_id_key UNIQUE (raised_by, request_id);


--
-- Name: business_work_inbox_state business_work_inbox_state_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_inbox_state
    ADD CONSTRAINT business_work_inbox_state_pkey PRIMARY KEY (business_id, user_id);


--
-- Name: businesses businesses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.businesses
    ADD CONSTRAINT businesses_pkey PRIMARY KEY (id);


--
-- Name: businesses businesses_profile_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.businesses
    ADD CONSTRAINT businesses_profile_slug_key UNIQUE (profile_slug);


--
-- Name: calendar_audit_log calendar_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.calendar_audit_log
    ADD CONSTRAINT calendar_audit_log_pkey PRIMARY KEY (id);


--
-- Name: calendar_notifications calendar_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.calendar_notifications
    ADD CONSTRAINT calendar_notifications_pkey PRIMARY KEY (id);


--
-- Name: campaign_analytics_events campaign_analytics_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.campaign_analytics_events
    ADD CONSTRAINT campaign_analytics_events_pkey PRIMARY KEY (id);


--
-- Name: cancellation_audit_log cancellation_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_audit_log
    ADD CONSTRAINT cancellation_audit_log_pkey PRIMARY KEY (id);


--
-- Name: cancellation_fees cancellation_fees_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_fees
    ADD CONSTRAINT cancellation_fees_pkey PRIMARY KEY (id);


--
-- Name: canned_responses canned_responses_business_id_shortcut_language_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.canned_responses
    ADD CONSTRAINT canned_responses_business_id_shortcut_language_key UNIQUE (business_id, shortcut, language);


--
-- Name: canned_responses canned_responses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.canned_responses
    ADD CONSTRAINT canned_responses_pkey PRIMARY KEY (id);


--
-- Name: career_agency_links career_agency_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_agency_links
    ADD CONSTRAINT career_agency_links_pkey PRIMARY KEY (id);


--
-- Name: career_ai_match_scores career_ai_match_scores_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_match_scores
    ADD CONSTRAINT career_ai_match_scores_pkey PRIMARY KEY (application_id);


--
-- Name: career_ai_ranking_blocks career_ai_ranking_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_ranking_blocks
    ADD CONSTRAINT career_ai_ranking_blocks_pkey PRIMARY KEY (id);


--
-- Name: career_ai_ranking_markets career_ai_ranking_markets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_ranking_markets
    ADD CONSTRAINT career_ai_ranking_markets_pkey PRIMARY KEY (market);


--
-- Name: career_ai_ranking_notices career_ai_ranking_notices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_ranking_notices
    ADD CONSTRAINT career_ai_ranking_notices_pkey PRIMARY KEY (opening_id);


--
-- Name: career_ai_runs career_ai_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_runs
    ADD CONSTRAINT career_ai_runs_pkey PRIMARY KEY (id);


--
-- Name: career_application_events career_application_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_application_events
    ADD CONSTRAINT career_application_events_pkey PRIMARY KEY (id);


--
-- Name: career_applications career_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_applications
    ADD CONSTRAINT career_applications_pkey PRIMARY KEY (id);


--
-- Name: career_background_check_events career_background_check_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_check_events
    ADD CONSTRAINT career_background_check_events_pkey PRIMARY KEY (id);


--
-- Name: career_background_checks career_background_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_checks
    ADD CONSTRAINT career_background_checks_pkey PRIMARY KEY (id);


--
-- Name: career_boosts career_boosts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_boosts
    ADD CONSTRAINT career_boosts_pkey PRIMARY KEY (id);


--
-- Name: career_business_settings career_business_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_business_settings
    ADD CONSTRAINT career_business_settings_pkey PRIMARY KEY (business_id);


--
-- Name: career_calendar_connections career_calendar_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_calendar_connections
    ADD CONSTRAINT career_calendar_connections_pkey PRIMARY KEY (user_id, provider);


--
-- Name: career_calendar_oauth_states career_calendar_oauth_states_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_calendar_oauth_states
    ADD CONSTRAINT career_calendar_oauth_states_pkey PRIMARY KEY (state_hash);


--
-- Name: career_candidate_alert_hits career_candidate_alert_hits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_candidate_alert_hits
    ADD CONSTRAINT career_candidate_alert_hits_pkey PRIMARY KEY (alert_id, user_id);


--
-- Name: career_candidate_alerts career_candidate_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_candidate_alerts
    ADD CONSTRAINT career_candidate_alerts_pkey PRIMARY KEY (id);


--
-- Name: career_company_answers career_company_answers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_answers
    ADD CONSTRAINT career_company_answers_pkey PRIMARY KEY (id);


--
-- Name: career_company_questions career_company_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_questions
    ADD CONSTRAINT career_company_questions_pkey PRIMARY KEY (id);


--
-- Name: career_company_review_reports career_company_review_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_review_reports
    ADD CONSTRAINT career_company_review_reports_pkey PRIMARY KEY (review_id, reporter_user_id);


--
-- Name: career_company_reviews career_company_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_reviews
    ADD CONSTRAINT career_company_reviews_pkey PRIMARY KEY (id);


--
-- Name: career_email_outbox career_email_outbox_delivery_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_email_outbox
    ADD CONSTRAINT career_email_outbox_delivery_key_key UNIQUE (delivery_key);


--
-- Name: career_email_outbox career_email_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_email_outbox
    ADD CONSTRAINT career_email_outbox_pkey PRIMARY KEY (id);


--
-- Name: career_employer_follows career_employer_follows_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_follows
    ADD CONSTRAINT career_employer_follows_pkey PRIMARY KEY (id);


--
-- Name: career_employer_profiles career_employer_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_profiles
    ADD CONSTRAINT career_employer_profiles_pkey PRIMARY KEY (business_id);


--
-- Name: career_employer_subscriptions career_employer_subscriptions_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_subscriptions
    ADD CONSTRAINT career_employer_subscriptions_business_id_key UNIQUE (business_id);


--
-- Name: career_employer_subscriptions career_employer_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_subscriptions
    ADD CONSTRAINT career_employer_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: career_employer_subscriptions career_employer_subscriptions_stripe_subscription_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_subscriptions
    ADD CONSTRAINT career_employer_subscriptions_stripe_subscription_id_key UNIQUE (stripe_subscription_id);


--
-- Name: career_eor_assignments career_eor_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_eor_assignments
    ADD CONSTRAINT career_eor_assignments_pkey PRIMARY KEY (id);


--
-- Name: career_eor_markets career_eor_markets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_eor_markets
    ADD CONSTRAINT career_eor_markets_pkey PRIMARY KEY (country, region);


--
-- Name: career_fact_disputes career_fact_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_fact_disputes
    ADD CONSTRAINT career_fact_disputes_pkey PRIMARY KEY (id);


--
-- Name: career_fairness_reports career_fairness_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_fairness_reports
    ADD CONSTRAINT career_fairness_reports_pkey PRIMARY KEY (id);


--
-- Name: career_follow_notify_progress career_follow_notify_progress_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_follow_notify_progress
    ADD CONSTRAINT career_follow_notify_progress_pkey PRIMARY KEY (opening_id);


--
-- Name: career_guest_apply_requests career_guest_apply_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_guest_apply_requests
    ADD CONSTRAINT career_guest_apply_requests_pkey PRIMARY KEY (id);


--
-- Name: career_guest_apply_requests career_guest_apply_requests_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_guest_apply_requests
    ADD CONSTRAINT career_guest_apply_requests_token_hash_key UNIQUE (token_hash);


--
-- Name: career_hiring_events career_hiring_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_events
    ADD CONSTRAINT career_hiring_events_pkey PRIMARY KEY (id);


--
-- Name: career_hiring_scopes career_hiring_scopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_scopes
    ADD CONSTRAINT career_hiring_scopes_pkey PRIMARY KEY (id);


--
-- Name: career_interview_availability career_interview_availability_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_availability
    ADD CONSTRAINT career_interview_availability_pkey PRIMARY KEY (id);


--
-- Name: career_interview_notes career_interview_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_notes
    ADD CONSTRAINT career_interview_notes_pkey PRIMARY KEY (id);


--
-- Name: career_interview_proposal_slots career_interview_proposal_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposal_slots
    ADD CONSTRAINT career_interview_proposal_slots_pkey PRIMARY KEY (id);


--
-- Name: career_interview_proposal_slots career_interview_proposal_slots_proposal_id_starts_at_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposal_slots
    ADD CONSTRAINT career_interview_proposal_slots_proposal_id_starts_at_key UNIQUE (proposal_id, starts_at);


--
-- Name: career_interview_proposals career_interview_proposals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposals
    ADD CONSTRAINT career_interview_proposals_pkey PRIMARY KEY (id);


--
-- Name: career_interview_slots career_interview_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_slots
    ADD CONSTRAINT career_interview_slots_pkey PRIMARY KEY (id);


--
-- Name: career_interviews career_interviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interviews
    ADD CONSTRAINT career_interviews_pkey PRIMARY KEY (id);


--
-- Name: career_invitation_locks career_invitation_locks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_invitation_locks
    ADD CONSTRAINT career_invitation_locks_pkey PRIMARY KEY (business_id);


--
-- Name: career_invitations career_invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_invitations
    ADD CONSTRAINT career_invitations_pkey PRIMARY KEY (id);


--
-- Name: career_job_alert_deliveries career_job_alert_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_job_alert_deliveries
    ADD CONSTRAINT career_job_alert_deliveries_pkey PRIMARY KEY (alert_id, opening_id);


--
-- Name: career_job_alerts career_job_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_job_alerts
    ADD CONSTRAINT career_job_alerts_pkey PRIMARY KEY (id);


--
-- Name: career_message_reports career_message_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_reports
    ADD CONSTRAINT career_message_reports_pkey PRIMARY KEY (id);


--
-- Name: career_message_templates career_message_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_templates
    ADD CONSTRAINT career_message_templates_pkey PRIMARY KEY (id);


--
-- Name: career_message_threads career_message_threads_application_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_threads
    ADD CONSTRAINT career_message_threads_application_id_key UNIQUE (application_id);


--
-- Name: career_message_threads career_message_threads_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_threads
    ADD CONSTRAINT career_message_threads_pkey PRIMARY KEY (id);


--
-- Name: career_messages career_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_messages
    ADD CONSTRAINT career_messages_pkey PRIMARY KEY (id);


--
-- Name: career_offer_compensation_private career_offer_compensation_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_offer_compensation_private
    ADD CONSTRAINT career_offer_compensation_private_pkey PRIMARY KEY (offer_id);


--
-- Name: career_offers career_offers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_offers
    ADD CONSTRAINT career_offers_pkey PRIMARY KEY (id);


--
-- Name: career_onboarding_runs career_onboarding_runs_application_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_runs
    ADD CONSTRAINT career_onboarding_runs_application_id_key UNIQUE (application_id);


--
-- Name: career_onboarding_runs career_onboarding_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_runs
    ADD CONSTRAINT career_onboarding_runs_pkey PRIMARY KEY (id);


--
-- Name: career_onboarding_steps career_onboarding_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_steps
    ADD CONSTRAINT career_onboarding_steps_pkey PRIMARY KEY (run_id, step);


--
-- Name: career_opening_background_private career_opening_background_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_background_private
    ADD CONSTRAINT career_opening_background_private_pkey PRIMARY KEY (opening_id);


--
-- Name: career_opening_metric_marks career_opening_metric_marks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_metric_marks
    ADD CONSTRAINT career_opening_metric_marks_pkey PRIMARY KEY (opening_id, day, metric, viewer_hash);


--
-- Name: career_opening_metrics_daily career_opening_metrics_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_metrics_daily
    ADD CONSTRAINT career_opening_metrics_daily_pkey PRIMARY KEY (opening_id, day);


--
-- Name: career_opening_reports career_opening_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_reports
    ADD CONSTRAINT career_opening_reports_pkey PRIMARY KEY (id);


--
-- Name: career_openings career_openings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_openings
    ADD CONSTRAINT career_openings_pkey PRIMARY KEY (id);


--
-- Name: career_pay_rules career_pay_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_pay_rules
    ADD CONSTRAINT career_pay_rules_pkey PRIMARY KEY (code);


--
-- Name: career_profile_access_log career_profile_access_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_access_log
    ADD CONSTRAINT career_profile_access_log_pkey PRIMARY KEY (id);


--
-- Name: career_profile_education career_profile_education_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_education
    ADD CONSTRAINT career_profile_education_pkey PRIMARY KEY (id);


--
-- Name: career_profile_facts career_profile_facts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_facts
    ADD CONSTRAINT career_profile_facts_pkey PRIMARY KEY (id);


--
-- Name: career_profile_licenses career_profile_licenses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_licenses
    ADD CONSTRAINT career_profile_licenses_pkey PRIMARY KEY (id);


--
-- Name: career_profile_mutes career_profile_mutes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_mutes
    ADD CONSTRAINT career_profile_mutes_pkey PRIMARY KEY (user_id, business_id);


--
-- Name: career_profile_screener_defaults career_profile_screener_defaults_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_screener_defaults
    ADD CONSTRAINT career_profile_screener_defaults_pkey PRIMARY KEY (user_id, preset_code);


--
-- Name: career_profile_share_current career_profile_share_current_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_share_current
    ADD CONSTRAINT career_profile_share_current_pkey PRIMARY KEY (user_id);


--
-- Name: career_profile_share_events career_profile_share_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_share_events
    ADD CONSTRAINT career_profile_share_events_pkey PRIMARY KEY (id);


--
-- Name: career_profile_work_history career_profile_work_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_work_history
    ADD CONSTRAINT career_profile_work_history_pkey PRIMARY KEY (id);


--
-- Name: career_profiles career_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profiles
    ADD CONSTRAINT career_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: career_referral_attributions career_referral_attributions_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_attributions
    ADD CONSTRAINT career_referral_attributions_business_id_key UNIQUE (business_id);


--
-- Name: career_referral_attributions career_referral_attributions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_attributions
    ADD CONSTRAINT career_referral_attributions_pkey PRIMARY KEY (id);


--
-- Name: career_referral_codes career_referral_codes_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_codes
    ADD CONSTRAINT career_referral_codes_code_key UNIQUE (code);


--
-- Name: career_referral_codes career_referral_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_codes
    ADD CONSTRAINT career_referral_codes_pkey PRIMARY KEY (id);


--
-- Name: career_referral_codes career_referral_codes_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_codes
    ADD CONSTRAINT career_referral_codes_user_id_key UNIQUE (user_id);


--
-- Name: career_referral_commissions career_referral_commissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_commissions
    ADD CONSTRAINT career_referral_commissions_pkey PRIMARY KEY (id);


--
-- Name: career_referral_commissions career_referral_commissions_stripe_invoice_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_commissions
    ADD CONSTRAINT career_referral_commissions_stripe_invoice_id_key UNIQUE (stripe_invoice_id);


--
-- Name: career_resume_objects career_resume_objects_encrypted_storage_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_resume_objects
    ADD CONSTRAINT career_resume_objects_encrypted_storage_key_key UNIQUE (encrypted_storage_key);


--
-- Name: career_resume_objects career_resume_objects_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_resume_objects
    ADD CONSTRAINT career_resume_objects_pkey PRIMARY KEY (source_fingerprint);


--
-- Name: career_retention_rules career_retention_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_retention_rules
    ADD CONSTRAINT career_retention_rules_pkey PRIMARY KEY (id);


--
-- Name: career_salary_reports career_salary_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_salary_reports
    ADD CONSTRAINT career_salary_reports_pkey PRIMARY KEY (id);


--
-- Name: career_saved_jobs career_saved_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_saved_jobs
    ADD CONSTRAINT career_saved_jobs_pkey PRIMARY KEY (user_id, opening_id);


--
-- Name: career_screener_questions career_screener_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_screener_questions
    ADD CONSTRAINT career_screener_questions_pkey PRIMARY KEY (id);


--
-- Name: career_stripe_events career_stripe_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_stripe_events
    ADD CONSTRAINT career_stripe_events_pkey PRIMARY KEY (event_id);


--
-- Name: career_talent_search_locks career_talent_search_locks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_search_locks
    ADD CONSTRAINT career_talent_search_locks_pkey PRIMARY KEY (business_id);


--
-- Name: career_talent_shortlist_members career_talent_shortlist_members_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_shortlist_members
    ADD CONSTRAINT career_talent_shortlist_members_pkey PRIMARY KEY (shortlist_id, user_id);


--
-- Name: career_talent_shortlists career_talent_shortlists_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_shortlists
    ADD CONSTRAINT career_talent_shortlists_pkey PRIMARY KEY (id);


--
-- Name: cart_approvals cart_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cart_approvals
    ADD CONSTRAINT cart_approvals_pkey PRIMARY KEY (id);


--
-- Name: catalog_status_history catalog_status_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.catalog_status_history
    ADD CONSTRAINT catalog_status_history_pkey PRIMARY KEY (id);


--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);


--
-- Name: categories categories_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_slug_key UNIQUE (slug);


--
-- Name: ccpa_data_exports ccpa_data_exports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_data_exports
    ADD CONSTRAINT ccpa_data_exports_pkey PRIMARY KEY (id);


--
-- Name: ccpa_data_requests ccpa_data_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_data_requests
    ADD CONSTRAINT ccpa_data_requests_pkey PRIMARY KEY (id);


--
-- Name: ccpa_erasure_jobs ccpa_erasure_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_erasure_jobs
    ADD CONSTRAINT ccpa_erasure_jobs_pkey PRIMARY KEY (request_id);


--
-- Name: chat_agreement_responses chat_agreement_responses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_agreement_responses
    ADD CONSTRAINT chat_agreement_responses_pkey PRIMARY KEY (id);


--
-- Name: chat_agreements chat_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_agreements
    ADD CONSTRAINT chat_agreements_pkey PRIMARY KEY (id);


--
-- Name: chat_credit_refunds chat_credit_refunds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_credit_refunds
    ADD CONSTRAINT chat_credit_refunds_pkey PRIMARY KEY (id);


--
-- Name: chat_message_queue chat_message_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_message_queue
    ADD CONSTRAINT chat_message_queue_pkey PRIMARY KEY (id);


--
-- Name: chat_monitoring_log chat_monitoring_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_monitoring_log
    ADD CONSTRAINT chat_monitoring_log_pkey PRIMARY KEY (id);


--
-- Name: chat_payment_requests chat_payment_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_payment_requests
    ADD CONSTRAINT chat_payment_requests_pkey PRIMARY KEY (id);


--
-- Name: chat_proof_of_payments chat_proof_of_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_proof_of_payments
    ADD CONSTRAINT chat_proof_of_payments_pkey PRIMARY KEY (id);


--
-- Name: chat_quote_shares chat_quote_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_quote_shares
    ADD CONSTRAINT chat_quote_shares_pkey PRIMARY KEY (id);


--
-- Name: guest_profile_chat_inbound check_ai_summary_only_on_takeover; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.guest_profile_chat_inbound
    ADD CONSTRAINT check_ai_summary_only_on_takeover CHECK (((((session_status)::text = ANY ((ARRAY['helper_takeover_requested'::character varying, 'helper_assigned'::character varying])::text[])) AND (ai_summary IS NOT NULL)) OR (((session_status)::text <> ALL ((ARRAY['helper_takeover_requested'::character varying, 'helper_assigned'::character varying])::text[])) AND (ai_summary IS NULL)))) NOT VALID;


--
-- Name: guest_profile_chat_inbound check_deadline_during_waiting; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.guest_profile_chat_inbound
    ADD CONSTRAINT check_deadline_during_waiting CHECK (((((session_status)::text = 'waiting_for_helper'::text) AND (helper_response_deadline IS NOT NULL)) OR (((session_status)::text IS DISTINCT FROM 'waiting_for_helper'::text) AND (helper_response_deadline IS NULL)))) NOT VALID;


--
-- Name: guest_profile_chat_inbound check_helper_assigned_requires_id; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.guest_profile_chat_inbound
    ADD CONSTRAINT check_helper_assigned_requires_id CHECK (((((session_status)::text = 'helper_assigned'::text) AND (helper_id IS NOT NULL)) OR ((session_status)::text <> 'helper_assigned'::text))) NOT VALID;


--
-- Name: checklist_items checklist_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.checklist_items
    ADD CONSTRAINT checklist_items_pkey PRIMARY KEY (id);


--
-- Name: jobs chk_jobs_budget_cents_order; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.jobs
    ADD CONSTRAINT chk_jobs_budget_cents_order CHECK (((budget_min_cents IS NULL) OR (budget_max_cents IS NULL) OR (budget_min_cents <= budget_max_cents))) NOT VALID;


--
-- Name: classification_review_queue classification_review_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.classification_review_queue
    ADD CONSTRAINT classification_review_queue_pkey PRIMARY KEY (id);


--
-- Name: clinic_access_log clinic_access_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_access_log
    ADD CONSTRAINT clinic_access_log_pkey PRIMARY KEY (id);


--
-- Name: clinic_appointments clinic_appointments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_appointments
    ADD CONSTRAINT clinic_appointments_pkey PRIMARY KEY (id);


--
-- Name: clinic_daily_counters clinic_daily_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_daily_counters
    ADD CONSTRAINT clinic_daily_counters_pkey PRIMARY KEY (clinic_id, counter_date);


--
-- Name: clinic_dispense_allocations clinic_dispense_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispense_allocations
    ADD CONSTRAINT clinic_dispense_allocations_pkey PRIMARY KEY (id);


--
-- Name: clinic_dispenses clinic_dispenses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_dispenses
    ADD CONSTRAINT clinic_dispenses_pkey PRIMARY KEY (id);


--
-- Name: clinic_invoice_lines clinic_invoice_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoice_lines
    ADD CONSTRAINT clinic_invoice_lines_pkey PRIMARY KEY (id);


--
-- Name: clinic_invoices clinic_invoices_clinic_id_invoice_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoices
    ADD CONSTRAINT clinic_invoices_clinic_id_invoice_number_key UNIQUE (clinic_id, invoice_number);


--
-- Name: clinic_invoices clinic_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_invoices
    ADD CONSTRAINT clinic_invoices_pkey PRIMARY KEY (id);


--
-- Name: clinic_lab_orders clinic_lab_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_orders
    ADD CONSTRAINT clinic_lab_orders_pkey PRIMARY KEY (id);


--
-- Name: clinic_lab_result_amendments clinic_lab_result_amendments_lab_order_id_revision_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_result_amendments
    ADD CONSTRAINT clinic_lab_result_amendments_lab_order_id_revision_key UNIQUE (lab_order_id, revision);


--
-- Name: clinic_lab_result_amendments clinic_lab_result_amendments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_result_amendments
    ADD CONSTRAINT clinic_lab_result_amendments_pkey PRIMARY KEY (id);


--
-- Name: clinic_lab_tests clinic_lab_tests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_lab_tests
    ADD CONSTRAINT clinic_lab_tests_pkey PRIMARY KEY (id);


--
-- Name: clinic_medications clinic_medications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_medications
    ADD CONSTRAINT clinic_medications_pkey PRIMARY KEY (id);


--
-- Name: clinic_patients clinic_patients_clinic_id_patient_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_patients
    ADD CONSTRAINT clinic_patients_clinic_id_patient_code_key UNIQUE (clinic_id, patient_code);


--
-- Name: clinic_patients clinic_patients_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_patients
    ADD CONSTRAINT clinic_patients_pkey PRIMARY KEY (id);


--
-- Name: clinic_payments clinic_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_payments
    ADD CONSTRAINT clinic_payments_pkey PRIMARY KEY (id);


--
-- Name: clinic_prescriptions clinic_prescriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_prescriptions
    ADD CONSTRAINT clinic_prescriptions_pkey PRIMARY KEY (id);


--
-- Name: clinic_reminders clinic_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_reminders
    ADD CONSTRAINT clinic_reminders_pkey PRIMARY KEY (id);


--
-- Name: clinic_staff clinic_staff_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_staff
    ADD CONSTRAINT clinic_staff_pkey PRIMARY KEY (clinic_id, user_id);


--
-- Name: clinic_stock_lots clinic_stock_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_lots
    ADD CONSTRAINT clinic_stock_lots_pkey PRIMARY KEY (id);


--
-- Name: clinic_stock_movements clinic_stock_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_stock_movements
    ADD CONSTRAINT clinic_stock_movements_pkey PRIMARY KEY (id);


--
-- Name: clinic_visits clinic_visits_clinic_id_visit_date_queue_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_visits
    ADD CONSTRAINT clinic_visits_clinic_id_visit_date_queue_token_key UNIQUE (clinic_id, visit_date, queue_token);


--
-- Name: clinic_visits clinic_visits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinic_visits
    ADD CONSTRAINT clinic_visits_pkey PRIMARY KEY (id);


--
-- Name: clinics clinics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.clinics
    ADD CONSTRAINT clinics_pkey PRIMARY KEY (id);


--
-- Name: connect_accounts connect_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.connect_accounts
    ADD CONSTRAINT connect_accounts_pkey PRIMARY KEY (id);


--
-- Name: connect_accounts connect_accounts_stripe_account_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.connect_accounts
    ADD CONSTRAINT connect_accounts_stripe_account_id_key UNIQUE (stripe_account_id);


--
-- Name: connect_accounts connect_accounts_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.connect_accounts
    ADD CONSTRAINT connect_accounts_user_id_key UNIQUE (user_id);


--
-- Name: consultant_availability consultant_availability_consultant_id_day_of_week_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_availability
    ADD CONSTRAINT consultant_availability_consultant_id_day_of_week_key UNIQUE (consultant_id, day_of_week);


--
-- Name: consultant_availability consultant_availability_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_availability
    ADD CONSTRAINT consultant_availability_pkey PRIMARY KEY (id);


--
-- Name: consultant_blocked_dates consultant_blocked_dates_consultant_id_blocked_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_blocked_dates
    ADD CONSTRAINT consultant_blocked_dates_consultant_id_blocked_date_key UNIQUE (consultant_id, blocked_date);


--
-- Name: consultant_blocked_dates consultant_blocked_dates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_blocked_dates
    ADD CONSTRAINT consultant_blocked_dates_pkey PRIMARY KEY (id);


--
-- Name: consultant_contractor_profiles consultant_contractor_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_contractor_profiles
    ADD CONSTRAINT consultant_contractor_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: consultant_cut_audit consultant_cut_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_cut_audit
    ADD CONSTRAINT consultant_cut_audit_pkey PRIMARY KEY (id);


--
-- Name: consultant_cut_requests consultant_cut_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_cut_requests
    ADD CONSTRAINT consultant_cut_requests_pkey PRIMARY KEY (id);


--
-- Name: consultant_monthly_stats consultant_monthly_stats_consultant_id_year_month_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_monthly_stats
    ADD CONSTRAINT consultant_monthly_stats_consultant_id_year_month_key UNIQUE (consultant_id, year, month);


--
-- Name: consultant_monthly_stats consultant_monthly_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_monthly_stats
    ADD CONSTRAINT consultant_monthly_stats_pkey PRIMARY KEY (id);


--
-- Name: consultant_portfolio_items consultant_portfolio_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_portfolio_items
    ADD CONSTRAINT consultant_portfolio_items_pkey PRIMARY KEY (id);


--
-- Name: consultant_schedule_exceptions consultant_schedule_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_schedule_exceptions
    ADD CONSTRAINT consultant_schedule_exceptions_pkey PRIMARY KEY (id);


--
-- Name: consultants consultants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultants
    ADD CONSTRAINT consultants_pkey PRIMARY KEY (id);


--
-- Name: consultants consultants_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultants
    ADD CONSTRAINT consultants_user_id_key UNIQUE (user_id);


--
-- Name: consulting_action_items consulting_action_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_action_items
    ADD CONSTRAINT consulting_action_items_pkey PRIMARY KEY (id);


--
-- Name: consulting_change_requests consulting_change_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_change_requests
    ADD CONSTRAINT consulting_change_requests_pkey PRIMARY KEY (id);


--
-- Name: consulting_client_preferences consulting_client_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_client_preferences
    ADD CONSTRAINT consulting_client_preferences_pkey PRIMARY KEY (user_id);


--
-- Name: consulting_closeouts consulting_closeouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_closeouts
    ADD CONSTRAINT consulting_closeouts_pkey PRIMARY KEY (session_id);


--
-- Name: consulting_confidentiality_acknowledgments consulting_confidentiality_acknowledgments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_confidentiality_acknowledgments
    ADD CONSTRAINT consulting_confidentiality_acknowledgments_pkey PRIMARY KEY (id);


--
-- Name: consulting_consultant_payouts consulting_consultant_payouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_consultant_payouts
    ADD CONSTRAINT consulting_consultant_payouts_pkey PRIMARY KEY (id);


--
-- Name: consulting_deliverable_documents consulting_deliverable_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverable_documents
    ADD CONSTRAINT consulting_deliverable_documents_pkey PRIMARY KEY (id);


--
-- Name: consulting_deliverables consulting_deliverables_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverables
    ADD CONSTRAINT consulting_deliverables_pkey PRIMARY KEY (id);


--
-- Name: consulting_document_shares consulting_document_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_document_shares
    ADD CONSTRAINT consulting_document_shares_pkey PRIMARY KEY (id);


--
-- Name: consulting_engagement_events consulting_engagement_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_events
    ADD CONSTRAINT consulting_engagement_events_pkey PRIMARY KEY (id);


--
-- Name: consulting_engagement_proposals consulting_engagement_proposals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_proposals
    ADD CONSTRAINT consulting_engagement_proposals_pkey PRIMARY KEY (id);


--
-- Name: consulting_engagement_proposals consulting_engagement_proposals_request_version_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_proposals
    ADD CONSTRAINT consulting_engagement_proposals_request_version_unique UNIQUE (request_id, version);


--
-- Name: consulting_feedback_requests consulting_feedback_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_feedback_requests
    ADD CONSTRAINT consulting_feedback_requests_pkey PRIMARY KEY (id);


--
-- Name: consulting_follow_ups consulting_follow_ups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_follow_ups
    ADD CONSTRAINT consulting_follow_ups_pkey PRIMARY KEY (id);


--
-- Name: consulting_invoices consulting_invoices_invoice_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices
    ADD CONSTRAINT consulting_invoices_invoice_number_key UNIQUE (invoice_number);


--
-- Name: consulting_invoices consulting_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices
    ADD CONSTRAINT consulting_invoices_pkey PRIMARY KEY (id);


--
-- Name: consulting_metrics consulting_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_metrics
    ADD CONSTRAINT consulting_metrics_pkey PRIMARY KEY (id);


--
-- Name: consulting_package_prices consulting_package_prices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_package_prices
    ADD CONSTRAINT consulting_package_prices_pkey PRIMARY KEY (package_id, currency);


--
-- Name: consulting_packages consulting_packages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_packages
    ADD CONSTRAINT consulting_packages_pkey PRIMARY KEY (id);


--
-- Name: consulting_packages consulting_packages_tier_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_packages
    ADD CONSTRAINT consulting_packages_tier_key UNIQUE (tier);


--
-- Name: consulting_payments consulting_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_payments
    ADD CONSTRAINT consulting_payments_pkey PRIMARY KEY (id);


--
-- Name: consulting_payments consulting_payments_stripe_payment_intent_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_payments
    ADD CONSTRAINT consulting_payments_stripe_payment_intent_id_key UNIQUE (stripe_payment_intent_id);


--
-- Name: consulting_prompts consulting_prompts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_prompts
    ADD CONSTRAINT consulting_prompts_pkey PRIMARY KEY (id);


--
-- Name: consulting_proposal_deliverables consulting_proposal_deliverables_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_proposal_deliverables
    ADD CONSTRAINT consulting_proposal_deliverables_pkey PRIMARY KEY (id);


--
-- Name: consulting_proposal_exclusions consulting_proposal_exclusions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_proposal_exclusions
    ADD CONSTRAINT consulting_proposal_exclusions_pkey PRIMARY KEY (id);


--
-- Name: consulting_purchases consulting_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_purchases
    ADD CONSTRAINT consulting_purchases_pkey PRIMARY KEY (id);


--
-- Name: consulting_referrals consulting_referrals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_referrals
    ADD CONSTRAINT consulting_referrals_pkey PRIMARY KEY (id);


--
-- Name: consulting_request_audit_log consulting_request_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_audit_log
    ADD CONSTRAINT consulting_request_audit_log_pkey PRIMARY KEY (id);


--
-- Name: consulting_request_conflict_history consulting_request_conflict_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_conflict_history
    ADD CONSTRAINT consulting_request_conflict_history_pkey PRIMARY KEY (id);


--
-- Name: consulting_request_conflicts consulting_request_conflicts_one_per_consultant; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_conflicts
    ADD CONSTRAINT consulting_request_conflicts_one_per_consultant UNIQUE (request_id, consultant_id);


--
-- Name: consulting_request_conflicts consulting_request_conflicts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_conflicts
    ADD CONSTRAINT consulting_request_conflicts_pkey PRIMARY KEY (id);


--
-- Name: consulting_request_fit_assessments consulting_request_fit_assessments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_fit_assessments
    ADD CONSTRAINT consulting_request_fit_assessments_pkey PRIMARY KEY (id);


--
-- Name: consulting_request_fit_assessments consulting_request_fit_one_per_consultant; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_fit_assessments
    ADD CONSTRAINT consulting_request_fit_one_per_consultant UNIQUE (request_id, consultant_id);


--
-- Name: consulting_request_messages consulting_request_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_messages
    ADD CONSTRAINT consulting_request_messages_pkey PRIMARY KEY (id);


--
-- Name: consulting_request_notes consulting_request_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_notes
    ADD CONSTRAINT consulting_request_notes_pkey PRIMARY KEY (id);


--
-- Name: consulting_request_referral_log consulting_request_referral_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_request_referral_log
    ADD CONSTRAINT consulting_request_referral_log_pkey PRIMARY KEY (id);


--
-- Name: consulting_requests consulting_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_requests
    ADD CONSTRAINT consulting_requests_pkey PRIMARY KEY (id);


--
-- Name: consulting_resources consulting_resources_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_resources
    ADD CONSTRAINT consulting_resources_pkey PRIMARY KEY (id);


--
-- Name: consulting_session_attendance consulting_session_attendance_one_per_role; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_attendance
    ADD CONSTRAINT consulting_session_attendance_one_per_role UNIQUE (scheduled_session_id, role);


--
-- Name: consulting_session_attendance consulting_session_attendance_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_attendance
    ADD CONSTRAINT consulting_session_attendance_pkey PRIMARY KEY (id);


--
-- Name: consulting_session_feedback consulting_session_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_feedback
    ADD CONSTRAINT consulting_session_feedback_pkey PRIMARY KEY (id);


--
-- Name: consulting_session_followups consulting_session_followups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_followups
    ADD CONSTRAINT consulting_session_followups_pkey PRIMARY KEY (id);


--
-- Name: consulting_session_notes consulting_session_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_notes
    ADD CONSTRAINT consulting_session_notes_pkey PRIMARY KEY (id);


--
-- Name: consulting_session_participants consulting_session_participants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_participants
    ADD CONSTRAINT consulting_session_participants_pkey PRIMARY KEY (id);


--
-- Name: consulting_session_payout_payments consulting_session_payout_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payout_payments
    ADD CONSTRAINT consulting_session_payout_payments_pkey PRIMARY KEY (payout_id, consulting_payment_id);


--
-- Name: consulting_session_payouts consulting_session_payouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_payouts
    ADD CONSTRAINT consulting_session_payouts_pkey PRIMARY KEY (id);


--
-- Name: consulting_session_phases consulting_session_phases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_phases
    ADD CONSTRAINT consulting_session_phases_pkey PRIMARY KEY (id);


--
-- Name: consulting_session_phases consulting_session_phases_session_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_phases
    ADD CONSTRAINT consulting_session_phases_session_id_key UNIQUE (session_id);


--
-- Name: consulting_session_reschedules consulting_session_reschedules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_reschedules
    ADD CONSTRAINT consulting_session_reschedules_pkey PRIMARY KEY (id);


--
-- Name: consulting_sessions consulting_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions
    ADD CONSTRAINT consulting_sessions_pkey PRIMARY KEY (id);


--
-- Name: consulting_sessions_scheduled consulting_sessions_scheduled_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions_scheduled
    ADD CONSTRAINT consulting_sessions_scheduled_pkey PRIMARY KEY (id);


--
-- Name: consulting_sessions_scheduled consulting_sessions_scheduled_session_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions_scheduled
    ADD CONSTRAINT consulting_sessions_scheduled_session_id_key UNIQUE (session_id);


--
-- Name: content_reports content_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.content_reports
    ADD CONSTRAINT content_reports_pkey PRIMARY KEY (id);


--
-- Name: continuity_intake_requests continuity_intake_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_intake_requests
    ADD CONSTRAINT continuity_intake_requests_pkey PRIMARY KEY (id);


--
-- Name: continuity_operation_settings continuity_operation_settings_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_operation_settings
    ADD CONSTRAINT continuity_operation_settings_business_id_key UNIQUE (business_id);


--
-- Name: continuity_operation_settings continuity_operation_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_operation_settings
    ADD CONSTRAINT continuity_operation_settings_pkey PRIMARY KEY (id);


--
-- Name: continuity_service_plans continuity_service_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_service_plans
    ADD CONSTRAINT continuity_service_plans_pkey PRIMARY KEY (id);


--
-- Name: continuity_trust_records continuity_trust_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.continuity_trust_records
    ADD CONSTRAINT continuity_trust_records_pkey PRIMARY KEY (id);


--
-- Name: contracts contracts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.contracts
    ADD CONSTRAINT contracts_pkey PRIMARY KEY (id);


--
-- Name: conversation_archive_log conversation_archive_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_archive_log
    ADD CONSTRAINT conversation_archive_log_pkey PRIMARY KEY (id);


--
-- Name: conversation_assignments conversation_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_assignments
    ADD CONSTRAINT conversation_assignments_pkey PRIMARY KEY (id);


--
-- Name: conversation_metrics conversation_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_metrics
    ADD CONSTRAINT conversation_metrics_pkey PRIMARY KEY (id);


--
-- Name: conversation_mutes conversation_mutes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_mutes
    ADD CONSTRAINT conversation_mutes_pkey PRIMARY KEY (user_id, conversation_key);


--
-- Name: conversation_pins conversation_pins_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_pins
    ADD CONSTRAINT conversation_pins_pkey PRIMARY KEY (user_id, conversation_key);


--
-- Name: conversation_retention_settings conversation_retention_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_retention_settings
    ADD CONSTRAINT conversation_retention_settings_pkey PRIMARY KEY (id);


--
-- Name: conversation_retention_settings conversation_retention_settings_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_retention_settings
    ADD CONSTRAINT conversation_retention_settings_user_id_key UNIQUE (user_id);


--
-- Name: conversation_stars conversation_stars_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_stars
    ADD CONSTRAINT conversation_stars_pkey PRIMARY KEY (user_id, conversation_key);


--
-- Name: conversation_team_assignments conversation_team_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_team_assignments
    ADD CONSTRAINT conversation_team_assignments_pkey PRIMARY KEY (id);


--
-- Name: conversation_translate_prefs conversation_translate_prefs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_translate_prefs
    ADD CONSTRAINT conversation_translate_prefs_pkey PRIMARY KEY (user_id, conversation_id);


--
-- Name: conversations conversations_job_id_customer_id_helper_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_job_id_customer_id_helper_id_key UNIQUE (job_id, customer_id, helper_id);


--
-- Name: conversations conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversations
    ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);


--
-- Name: conversion_metrics_snapshots conversion_metrics_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversion_metrics_snapshots
    ADD CONSTRAINT conversion_metrics_snapshots_pkey PRIMARY KEY (id);


--
-- Name: conversion_metrics_snapshots conversion_metrics_snapshots_snapshot_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversion_metrics_snapshots
    ADD CONSTRAINT conversion_metrics_snapshots_snapshot_date_key UNIQUE (snapshot_date);


--
-- Name: corporate_assignment_audit_log corporate_assignment_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_audit_log
    ADD CONSTRAINT corporate_assignment_audit_log_pkey PRIMARY KEY (id);


--
-- Name: corporate_assignment_permission_overrides corporate_assignment_permission_assignment_id_permission_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_permission_overrides
    ADD CONSTRAINT corporate_assignment_permission_assignment_id_permission_id_key UNIQUE (assignment_id, permission_id);


--
-- Name: corporate_assignment_permission_overrides corporate_assignment_permission_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_permission_overrides
    ADD CONSTRAINT corporate_assignment_permission_overrides_pkey PRIMARY KEY (id);


--
-- Name: corporate_assignments corporate_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignments
    ADD CONSTRAINT corporate_assignments_pkey PRIMARY KEY (id);


--
-- Name: corporate_department_permissions corporate_department_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_department_permissions
    ADD CONSTRAINT corporate_department_permissions_pkey PRIMARY KEY (department_id, permission_id);


--
-- Name: corporate_departments corporate_departments_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_departments
    ADD CONSTRAINT corporate_departments_code_key UNIQUE (code);


--
-- Name: corporate_departments corporate_departments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_departments
    ADD CONSTRAINT corporate_departments_pkey PRIMARY KEY (id);


--
-- Name: corporate_permissions corporate_permissions_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_permissions
    ADD CONSTRAINT corporate_permissions_code_key UNIQUE (code);


--
-- Name: corporate_permissions corporate_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_permissions
    ADD CONSTRAINT corporate_permissions_pkey PRIMARY KEY (id);


--
-- Name: corporate_titles corporate_titles_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_titles
    ADD CONSTRAINT corporate_titles_code_key UNIQUE (code);


--
-- Name: corporate_titles corporate_titles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_titles
    ADD CONSTRAINT corporate_titles_pkey PRIMARY KEY (id);


--
-- Name: country_access_audit country_access_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_access_audit
    ADD CONSTRAINT country_access_audit_pkey PRIMARY KEY (id);


--
-- Name: country_access country_access_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_access
    ADD CONSTRAINT country_access_pkey PRIMARY KEY (country_code);


--
-- Name: country_access_rules country_access_rules_category_country_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_access_rules
    ADD CONSTRAINT country_access_rules_category_country_code_key UNIQUE (category, country_code);


--
-- Name: country_access_rules country_access_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_access_rules
    ADD CONSTRAINT country_access_rules_pkey PRIMARY KEY (id);


--
-- Name: country_packs country_packs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_packs
    ADD CONSTRAINT country_packs_pkey PRIMARY KEY (code);


--
-- Name: creative_approval_records creative_approval_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_approval_records
    ADD CONSTRAINT creative_approval_records_pkey PRIMARY KEY (id);


--
-- Name: creative_intake_requests creative_intake_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_intake_requests
    ADD CONSTRAINT creative_intake_requests_pkey PRIMARY KEY (id);


--
-- Name: creative_operation_settings creative_operation_settings_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_operation_settings
    ADD CONSTRAINT creative_operation_settings_business_id_key UNIQUE (business_id);


--
-- Name: creative_operation_settings creative_operation_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_operation_settings
    ADD CONSTRAINT creative_operation_settings_pkey PRIMARY KEY (id);


--
-- Name: creative_project_packages creative_project_packages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.creative_project_packages
    ADD CONSTRAINT creative_project_packages_pkey PRIMARY KEY (id);


--
-- Name: credit_access_review_items credit_access_review_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_review_items
    ADD CONSTRAINT credit_access_review_items_pkey PRIMARY KEY (id);


--
-- Name: credit_access_review_items credit_access_review_items_review_id_subject_type_subject_r_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_review_items
    ADD CONSTRAINT credit_access_review_items_review_id_subject_type_subject_r_key UNIQUE (review_id, subject_type, subject_ref);


--
-- Name: credit_access_reviews credit_access_reviews_period_label_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_reviews
    ADD CONSTRAINT credit_access_reviews_period_label_key UNIQUE (period_label);


--
-- Name: credit_access_reviews credit_access_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_reviews
    ADD CONSTRAINT credit_access_reviews_pkey PRIMARY KEY (id);


--
-- Name: credit_adjustments credit_adjustments_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_adjustments credit_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_adjustments
    ADD CONSTRAINT credit_adjustments_pkey PRIMARY KEY (id);


--
-- Name: credit_audit_anchors credit_audit_anchors_anchor_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_audit_anchors
    ADD CONSTRAINT credit_audit_anchors_anchor_date_key UNIQUE (anchor_date);


--
-- Name: credit_audit_anchors credit_audit_anchors_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_audit_anchors
    ADD CONSTRAINT credit_audit_anchors_pkey PRIMARY KEY (id);


--
-- Name: credit_bank_payout_batches credit_bank_payout_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_batches
    ADD CONSTRAINT credit_bank_payout_batches_pkey PRIMARY KEY (id);


--
-- Name: credit_bank_payout_instructions credit_bank_payout_instructions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_instructions
    ADD CONSTRAINT credit_bank_payout_instructions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_bank_payout_instructions credit_bank_payout_instructions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_instructions
    ADD CONSTRAINT credit_bank_payout_instructions_pkey PRIMARY KEY (id);


--
-- Name: credit_bank_reference_private credit_bank_reference_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_reference_private
    ADD CONSTRAINT credit_bank_reference_private_pkey PRIMARY KEY (instruction_id);


--
-- Name: credit_bonus_accounts credit_bonus_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_accounts
    ADD CONSTRAINT credit_bonus_accounts_pkey PRIMARY KEY (user_id, currency_code);


--
-- Name: credit_bonus_earn_events credit_bonus_earn_events_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_earn_events
    ADD CONSTRAINT credit_bonus_earn_events_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_bonus_earn_events credit_bonus_earn_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_earn_events
    ADD CONSTRAINT credit_bonus_earn_events_pkey PRIMARY KEY (id);


--
-- Name: credit_bonus_ledger credit_bonus_ledger_idempotency_key_account_name_entry_side_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_ledger
    ADD CONSTRAINT credit_bonus_ledger_idempotency_key_account_name_entry_side_key UNIQUE (idempotency_key, account_name, entry_side);


--
-- Name: credit_bonus_ledger credit_bonus_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_ledger
    ADD CONSTRAINT credit_bonus_ledger_pkey PRIMARY KEY (id);


--
-- Name: credit_bonus_lots credit_bonus_lots_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_lots
    ADD CONSTRAINT credit_bonus_lots_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_bonus_lots credit_bonus_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_lots
    ADD CONSTRAINT credit_bonus_lots_pkey PRIMARY KEY (id);


--
-- Name: credit_bonus_restore_events credit_bonus_restore_events_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_restore_events
    ADD CONSTRAINT credit_bonus_restore_events_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_bonus_restore_events credit_bonus_restore_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_restore_events
    ADD CONSTRAINT credit_bonus_restore_events_pkey PRIMARY KEY (id);


--
-- Name: credit_bonus_spend_allocations credit_bonus_spend_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_spend_allocations
    ADD CONSTRAINT credit_bonus_spend_allocations_pkey PRIMARY KEY (id);


--
-- Name: credit_bonus_spend_allocations credit_bonus_spend_allocations_spend_idempotency_key_lot_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_spend_allocations
    ADD CONSTRAINT credit_bonus_spend_allocations_spend_idempotency_key_lot_id_key UNIQUE (spend_idempotency_key, lot_id);


--
-- Name: credit_business_holidays credit_business_holidays_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_business_holidays
    ADD CONSTRAINT credit_business_holidays_pkey PRIMARY KEY (country_code, holiday_date);


--
-- Name: credit_card_shipping_address_private credit_card_shipping_address_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_card_shipping_address_private
    ADD CONSTRAINT credit_card_shipping_address_private_pkey PRIMARY KEY (card_id);


--
-- Name: credit_cashback_config credit_cashback_config_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashback_config
    ADD CONSTRAINT credit_cashback_config_pkey PRIMARY KEY (key);


--
-- Name: credit_cashout_disputes credit_cashout_disputes_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_disputes
    ADD CONSTRAINT credit_cashout_disputes_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_cashout_disputes credit_cashout_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_disputes
    ADD CONSTRAINT credit_cashout_disputes_pkey PRIMARY KEY (id);


--
-- Name: credit_cashout_requests credit_cashout_paid_has_journal; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.credit_cashout_requests
    ADD CONSTRAINT credit_cashout_paid_has_journal CHECK ((((status)::text <> 'paid'::text) OR (journal_transaction_id IS NOT NULL))) NOT VALID;


--
-- Name: credit_cashout_requests credit_cashout_requests_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_requests
    ADD CONSTRAINT credit_cashout_requests_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_cashout_requests credit_cashout_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_requests
    ADD CONSTRAINT credit_cashout_requests_pkey PRIMARY KEY (id);


--
-- Name: credit_diaspora_topups credit_diaspora_topups_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_diaspora_topups
    ADD CONSTRAINT credit_diaspora_topups_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_diaspora_topups credit_diaspora_topups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_diaspora_topups
    ADD CONSTRAINT credit_diaspora_topups_pkey PRIMARY KEY (id);


--
-- Name: credit_disclosure_acceptances credit_disclosure_acceptances_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_acceptances
    ADD CONSTRAINT credit_disclosure_acceptances_pkey PRIMARY KEY (id);


--
-- Name: credit_disclosure_acceptances credit_disclosure_acceptances_user_id_disclosure_kind_conte_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_acceptances
    ADD CONSTRAINT credit_disclosure_acceptances_user_id_disclosure_kind_conte_key UNIQUE (user_id, disclosure_kind, content_sha256);


--
-- Name: credit_disclosure_versions credit_disclosure_versions_disclosure_kind_language_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_versions
    ADD CONSTRAINT credit_disclosure_versions_disclosure_kind_language_version_key UNIQUE (disclosure_kind, language, version);


--
-- Name: credit_disclosure_versions credit_disclosure_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_versions
    ADD CONSTRAINT credit_disclosure_versions_pkey PRIMARY KEY (id);


--
-- Name: credit_dormancy_cases credit_dormancy_cases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_cases
    ADD CONSTRAINT credit_dormancy_cases_pkey PRIMARY KEY (id);


--
-- Name: credit_dormancy_policies credit_dormancy_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_policies
    ADD CONSTRAINT credit_dormancy_policies_pkey PRIMARY KEY (country_code);


--
-- Name: credit_dual_posting_backfill credit_dual_posting_backfill_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dual_posting_backfill
    ADD CONSTRAINT credit_dual_posting_backfill_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_dual_posting_backfill credit_dual_posting_backfill_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dual_posting_backfill
    ADD CONSTRAINT credit_dual_posting_backfill_pkey PRIMARY KEY (id);


--
-- Name: credit_escheat_remittances credit_escheat_remittances_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_escheat_remittances
    ADD CONSTRAINT credit_escheat_remittances_pkey PRIMARY KEY (id);


--
-- Name: credit_fx_reference_rates credit_fx_reference_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_fx_reference_rates
    ADD CONSTRAINT credit_fx_reference_rates_pkey PRIMARY KEY (id);


--
-- Name: credit_guest_spend_tracking credit_guest_spend_tracking_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_guest_spend_tracking
    ADD CONSTRAINT credit_guest_spend_tracking_pkey PRIMARY KEY (id);


--
-- Name: credit_guest_spend_tracking credit_guest_spend_tracking_session_fingerprint_spend_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_guest_spend_tracking
    ADD CONSTRAINT credit_guest_spend_tracking_session_fingerprint_spend_date_key UNIQUE (session_fingerprint, spend_date);


--
-- Name: credit_kyc_requirements credit_kyc_requirements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_kyc_requirements
    ADD CONSTRAINT credit_kyc_requirements_pkey PRIMARY KEY (id);


--
-- Name: credit_limit_reference_rates credit_limit_reference_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_limit_reference_rates
    ADD CONSTRAINT credit_limit_reference_rates_pkey PRIMARY KEY (currency_code);


--
-- Name: credit_limit_rule_history credit_limit_rule_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_limit_rule_history
    ADD CONSTRAINT credit_limit_rule_history_pkey PRIMARY KEY (id);


--
-- Name: credit_limit_rules credit_limit_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_limit_rules
    ADD CONSTRAINT credit_limit_rules_pkey PRIMARY KEY (id);


--
-- Name: credit_merchant_boosts credit_merchant_boosts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_merchant_boosts
    ADD CONSTRAINT credit_merchant_boosts_pkey PRIMARY KEY (id);


--
-- Name: credit_notice_overrides credit_notice_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_notice_overrides
    ADD CONSTRAINT credit_notice_overrides_pkey PRIMARY KEY (id);


--
-- Name: credit_participants credit_participants_partner_id_participant_type_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_participants
    ADD CONSTRAINT credit_participants_partner_id_participant_type_key UNIQUE (partner_id, participant_type);


--
-- Name: credit_participants credit_participants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_participants
    ADD CONSTRAINT credit_participants_pkey PRIMARY KEY (id);


--
-- Name: credit_payout_bank_code_private credit_payout_bank_code_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_payout_bank_code_private
    ADD CONSTRAINT credit_payout_bank_code_private_pkey PRIMARY KEY (destination_id);


--
-- Name: credit_payout_bank_name_private credit_payout_bank_name_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_payout_bank_name_private
    ADD CONSTRAINT credit_payout_bank_name_private_pkey PRIMARY KEY (destination_id);


--
-- Name: credit_payout_destinations credit_payout_destinations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_payout_destinations
    ADD CONSTRAINT credit_payout_destinations_pkey PRIMARY KEY (id);


--
-- Name: credit_provisional_accounts credit_provisional_accounts_phone_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_provisional_accounts
    ADD CONSTRAINT credit_provisional_accounts_phone_key UNIQUE (phone);


--
-- Name: credit_provisional_accounts credit_provisional_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_provisional_accounts
    ADD CONSTRAINT credit_provisional_accounts_pkey PRIMARY KEY (id);


--
-- Name: credit_report_packs credit_report_packs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_report_packs
    ADD CONSTRAINT credit_report_packs_pkey PRIMARY KEY (id);


--
-- Name: credit_safeguarding_accounts credit_safeguarding_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_accounts
    ADD CONSTRAINT credit_safeguarding_accounts_pkey PRIMARY KEY (id);


--
-- Name: credit_safeguarding_balance_entries credit_safeguarding_balance_entries_account_id_as_of_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_balance_entries
    ADD CONSTRAINT credit_safeguarding_balance_entries_account_id_as_of_date_key UNIQUE (account_id, as_of_date);


--
-- Name: credit_safeguarding_balance_entries credit_safeguarding_balance_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_balance_entries
    ADD CONSTRAINT credit_safeguarding_balance_entries_pkey PRIMARY KEY (id);


--
-- Name: credit_safeguarding_reconciliations credit_safeguarding_reconciliations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_reconciliations
    ADD CONSTRAINT credit_safeguarding_reconciliations_pkey PRIMARY KEY (id);


--
-- Name: credit_safeguarding_reconciliations credit_safeguarding_reconciliations_run_date_currency_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_reconciliations
    ADD CONSTRAINT credit_safeguarding_reconciliations_run_date_currency_code_key UNIQUE (run_date, currency_code);


--
-- Name: credit_sanctions_custom_birth_dates_private credit_sanctions_custom_birth_dates_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_custom_birth_dates_private
    ADD CONSTRAINT credit_sanctions_custom_birth_dates_private_pkey PRIMARY KEY (entry_id);


--
-- Name: credit_sanctions_custom_entries credit_sanctions_custom_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_custom_entries
    ADD CONSTRAINT credit_sanctions_custom_entries_pkey PRIMARY KEY (id);


--
-- Name: credit_sanctions_list_birth_dates_private credit_sanctions_list_birth_dates_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_birth_dates_private
    ADD CONSTRAINT credit_sanctions_list_birth_dates_private_pkey PRIMARY KEY (entry_id);


--
-- Name: credit_sanctions_list_deltas credit_sanctions_list_deltas_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_deltas
    ADD CONSTRAINT credit_sanctions_list_deltas_pkey PRIMARY KEY (version_id, normalized);


--
-- Name: credit_sanctions_list_entries credit_sanctions_list_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_entries
    ADD CONSTRAINT credit_sanctions_list_entries_pkey PRIMARY KEY (id);


--
-- Name: credit_sanctions_list_entries credit_sanctions_list_entries_source_id_external_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_entries
    ADD CONSTRAINT credit_sanctions_list_entries_source_id_external_id_key UNIQUE (source_id, external_id);


--
-- Name: credit_sanctions_list_names credit_sanctions_list_names_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_names
    ADD CONSTRAINT credit_sanctions_list_names_pkey PRIMARY KEY (id);


--
-- Name: credit_sanctions_list_sources credit_sanctions_list_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_sources
    ADD CONSTRAINT credit_sanctions_list_sources_pkey PRIMARY KEY (id);


--
-- Name: credit_sanctions_list_versions credit_sanctions_list_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_versions
    ADD CONSTRAINT credit_sanctions_list_versions_pkey PRIMARY KEY (id);


--
-- Name: credit_sanctions_match_birth_dates_private credit_sanctions_match_birth_dates_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_match_birth_dates_private
    ADD CONSTRAINT credit_sanctions_match_birth_dates_private_pkey PRIMARY KEY (match_id);


--
-- Name: credit_sanctions_screening_matches credit_sanctions_screening_matches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_screening_matches
    ADD CONSTRAINT credit_sanctions_screening_matches_pkey PRIMARY KEY (id);


--
-- Name: credit_sanctions_screening_requests credit_sanctions_screening_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_screening_requests
    ADD CONSTRAINT credit_sanctions_screening_requests_pkey PRIMARY KEY (id);


--
-- Name: credit_sanctions_subject_names credit_sanctions_subject_names_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_subject_names
    ADD CONSTRAINT credit_sanctions_subject_names_pkey PRIMARY KEY (subject_type, subject_id, normalized);


--
-- Name: credit_sar_reports credit_sar_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sar_reports
    ADD CONSTRAINT credit_sar_reports_pkey PRIMARY KEY (id);


--
-- Name: credit_saved_method_bank_private credit_saved_method_bank_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_saved_method_bank_private
    ADD CONSTRAINT credit_saved_method_bank_private_pkey PRIMARY KEY (method_id);


--
-- Name: credit_saved_payment_methods credit_saved_payment_methods_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_saved_payment_methods
    ADD CONSTRAINT credit_saved_payment_methods_pkey PRIMARY KEY (id);


--
-- Name: credit_saved_payment_methods credit_saved_payment_methods_stripe_payment_method_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_saved_payment_methods
    ADD CONSTRAINT credit_saved_payment_methods_stripe_payment_method_id_key UNIQUE (stripe_payment_method_id);


--
-- Name: credit_savings_circle_entries credit_savings_circle_entries_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circle_entries
    ADD CONSTRAINT credit_savings_circle_entries_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_savings_circle_entries credit_savings_circle_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circle_entries
    ADD CONSTRAINT credit_savings_circle_entries_pkey PRIMARY KEY (id);


--
-- Name: credit_savings_circle_members credit_savings_circle_members_circle_id_payout_order_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circle_members
    ADD CONSTRAINT credit_savings_circle_members_circle_id_payout_order_key UNIQUE (circle_id, payout_order);


--
-- Name: credit_savings_circle_members credit_savings_circle_members_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circle_members
    ADD CONSTRAINT credit_savings_circle_members_pkey PRIMARY KEY (circle_id, user_id);


--
-- Name: credit_savings_circles credit_savings_circles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_savings_circles
    ADD CONSTRAINT credit_savings_circles_pkey PRIMARY KEY (id);


--
-- Name: credit_statement_documents credit_statement_documents_customer_id_product_account_id_c_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_statement_documents
    ADD CONSTRAINT credit_statement_documents_customer_id_product_account_id_c_key UNIQUE (customer_id, product, account_id, currency_code, period_from, period_to);


--
-- Name: credit_statement_documents credit_statement_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_statement_documents
    ADD CONSTRAINT credit_statement_documents_pkey PRIMARY KEY (id);


--
-- Name: credit_station_aml_flags credit_station_aml_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_aml_flags
    ADD CONSTRAINT credit_station_aml_flags_pkey PRIMARY KEY (id);


--
-- Name: credit_station_claim_codes credit_station_claim_codes_code_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_claim_codes
    ADD CONSTRAINT credit_station_claim_codes_code_hash_key UNIQUE (code_hash);


--
-- Name: credit_station_claim_codes credit_station_claim_codes_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_claim_codes
    ADD CONSTRAINT credit_station_claim_codes_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_station_claim_codes credit_station_claim_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_claim_codes
    ADD CONSTRAINT credit_station_claim_codes_pkey PRIMARY KEY (id);


--
-- Name: credit_station_complaints credit_station_complaints_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_complaints
    ADD CONSTRAINT credit_station_complaints_pkey PRIMARY KEY (id);


--
-- Name: credit_station_float_lines credit_station_float_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_float_lines
    ADD CONSTRAINT credit_station_float_lines_pkey PRIMARY KEY (id);


--
-- Name: credit_station_fx_rates credit_station_fx_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_fx_rates
    ADD CONSTRAINT credit_station_fx_rates_pkey PRIMARY KEY (base_currency, quote_currency);


--
-- Name: credit_station_inventory credit_station_inventory_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_inventory
    ADD CONSTRAINT credit_station_inventory_pkey PRIMARY KEY (station_id, currency_code);


--
-- Name: credit_station_mystery_checks credit_station_mystery_checks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_mystery_checks
    ADD CONSTRAINT credit_station_mystery_checks_pkey PRIMARY KEY (id);


--
-- Name: credit_station_ratings credit_station_ratings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_ratings
    ADD CONSTRAINT credit_station_ratings_pkey PRIMARY KEY (id);


--
-- Name: credit_station_ratings credit_station_ratings_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_ratings
    ADD CONSTRAINT credit_station_ratings_transaction_id_key UNIQUE (transaction_id);


--
-- Name: credit_station_reservations credit_station_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_reservations
    ADD CONSTRAINT credit_station_reservations_pkey PRIMARY KEY (id);


--
-- Name: credit_station_reversal_confirmations credit_station_reversal_confirmations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_reversal_confirmations
    ADD CONSTRAINT credit_station_reversal_confirmations_pkey PRIMARY KEY (transaction_id, party_role);


--
-- Name: credit_station_sessions credit_station_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_sessions
    ADD CONSTRAINT credit_station_sessions_pkey PRIMARY KEY (id);


--
-- Name: credit_station_sessions credit_station_sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_sessions
    ADD CONSTRAINT credit_station_sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: credit_station_transactions credit_station_transactions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_transactions
    ADD CONSTRAINT credit_station_transactions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: credit_station_transactions credit_station_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_transactions
    ADD CONSTRAINT credit_station_transactions_pkey PRIMARY KEY (id);


--
-- Name: credit_station_volume_bonuses credit_station_volume_bonuses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_volume_bonuses
    ADD CONSTRAINT credit_station_volume_bonuses_pkey PRIMARY KEY (id);


--
-- Name: credit_station_volume_bonuses credit_station_volume_bonuses_station_id_period_month_curre_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_station_volume_bonuses
    ADD CONSTRAINT credit_station_volume_bonuses_station_id_period_month_curre_key UNIQUE (station_id, period_month, currency_code);


--
-- Name: credit_stations credit_stations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stations
    ADD CONSTRAINT credit_stations_pkey PRIMARY KEY (id);


--
-- Name: credit_stripe_customers credit_stripe_customers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stripe_customers
    ADD CONSTRAINT credit_stripe_customers_pkey PRIMARY KEY (user_id);


--
-- Name: credit_stripe_customers credit_stripe_customers_stripe_customer_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_stripe_customers
    ADD CONSTRAINT credit_stripe_customers_stripe_customer_id_key UNIQUE (stripe_customer_id);


--
-- Name: credit_user_pins credit_user_pins_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_user_pins
    ADD CONSTRAINT credit_user_pins_pkey PRIMARY KEY (user_id);


--
-- Name: credit_wage_payment_consents credit_wage_payment_consents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wage_payment_consents
    ADD CONSTRAINT credit_wage_payment_consents_pkey PRIMARY KEY (id);


--
-- Name: credit_wind_down_holders credit_wind_down_holders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders
    ADD CONSTRAINT credit_wind_down_holders_pkey PRIMARY KEY (id);


--
-- Name: credit_wind_down_holders credit_wind_down_holders_plan_id_account_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders
    ADD CONSTRAINT credit_wind_down_holders_plan_id_account_id_key UNIQUE (plan_id, account_id);


--
-- Name: credit_wind_down_plans credit_wind_down_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_plans
    ADD CONSTRAINT credit_wind_down_plans_pkey PRIMARY KEY (id);


--
-- Name: cron_job_locks cron_job_locks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cron_job_locks
    ADD CONSTRAINT cron_job_locks_pkey PRIMARY KEY (lock_id);


--
-- Name: currency_minor_units currency_minor_units_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.currency_minor_units
    ADD CONSTRAINT currency_minor_units_pkey PRIMARY KEY (currency_code);


--
-- Name: customer360_event_consumers customer360_event_consumers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_event_consumers
    ADD CONSTRAINT customer360_event_consumers_pkey PRIMARY KEY (consumer);


--
-- Name: customer360_queue_items customer360_queue_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queue_items
    ADD CONSTRAINT customer360_queue_items_pkey PRIMARY KEY (id);


--
-- Name: customer360_queues customer360_queues_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queues
    ADD CONSTRAINT customer360_queues_pkey PRIMARY KEY (id);


--
-- Name: customer360_queues customer360_queues_queue_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queues
    ADD CONSTRAINT customer360_queues_queue_key_key UNIQUE (queue_key);


--
-- Name: customer360_saved_views customer360_saved_views_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_saved_views
    ADD CONSTRAINT customer360_saved_views_pkey PRIMARY KEY (id);


--
-- Name: customer360_summaries customer360_summaries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_summaries
    ADD CONSTRAINT customer360_summaries_pkey PRIMARY KEY (customer_id);


--
-- Name: customer360_worker_heartbeats customer360_worker_heartbeats_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_worker_heartbeats
    ADD CONSTRAINT customer360_worker_heartbeats_pkey PRIMARY KEY (task);


--
-- Name: customer_anomalies customer_anomalies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_anomalies
    ADD CONSTRAINT customer_anomalies_pkey PRIMARY KEY (id);


--
-- Name: customer_business_profile customer_business_profile_business_id_customer_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_business_profile
    ADD CONSTRAINT customer_business_profile_business_id_customer_id_key UNIQUE (business_id, customer_id);


--
-- Name: customer_business_profile customer_business_profile_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_business_profile
    ADD CONSTRAINT customer_business_profile_pkey PRIMARY KEY (id);


--
-- Name: customer_cohort_stats customer_cohort_stats_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_cohort_stats
    ADD CONSTRAINT customer_cohort_stats_pkey PRIMARY KEY (country, cohort_month, stage);


--
-- Name: customer_event_inbox customer_event_inbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_event_inbox
    ADD CONSTRAINT customer_event_inbox_pkey PRIMARY KEY (id);


--
-- Name: customer_event_ingest_cursors customer_event_ingest_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_event_ingest_cursors
    ADD CONSTRAINT customer_event_ingest_cursors_pkey PRIMARY KEY (source);


--
-- Name: customer_events customer_events_dedupe_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_events
    ADD CONSTRAINT customer_events_dedupe_key_key UNIQUE (dedupe_key);


--
-- Name: customer_events customer_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_events
    ADD CONSTRAINT customer_events_pkey PRIMARY KEY (id);


--
-- Name: customer_health_scores customer_health_scores_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_health_scores
    ADD CONSTRAINT customer_health_scores_pkey PRIMARY KEY (customer_id);


--
-- Name: customer_identity_signals customer_identity_signals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_identity_signals
    ADD CONSTRAINT customer_identity_signals_pkey PRIMARY KEY (id);


--
-- Name: customer_identity_signals customer_identity_signals_user_id_kind_value_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_identity_signals
    ADD CONSTRAINT customer_identity_signals_user_id_kind_value_hash_key UNIQUE (user_id, kind, value_hash);


--
-- Name: customer_lifecycle customer_lifecycle_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_lifecycle
    ADD CONSTRAINT customer_lifecycle_pkey PRIMARY KEY (customer_id);


--
-- Name: customer_link_reviews customer_link_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_link_reviews
    ADD CONSTRAINT customer_link_reviews_pkey PRIMARY KEY (id);


--
-- Name: customer_offers customer_offers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_offers
    ADD CONSTRAINT customer_offers_pkey PRIMARY KEY (id);


--
-- Name: customer_outbound_messages customer_outbound_messages_idempotent; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_outbound_messages
    ADD CONSTRAINT customer_outbound_messages_idempotent UNIQUE (admin_id, client_message_id);


--
-- Name: customer_outbound_messages customer_outbound_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_outbound_messages
    ADD CONSTRAINT customer_outbound_messages_pkey PRIMARY KEY (id);


--
-- Name: customer_playbook_run_steps customer_playbook_run_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_playbook_run_steps
    ADD CONSTRAINT customer_playbook_run_steps_pkey PRIMARY KEY (run_id, step_key);


--
-- Name: customer_playbook_runs customer_playbook_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_playbook_runs
    ADD CONSTRAINT customer_playbook_runs_pkey PRIMARY KEY (id);


--
-- Name: customer_playbook_runs customer_playbook_runs_started_by_client_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_playbook_runs
    ADD CONSTRAINT customer_playbook_runs_started_by_client_request_id_key UNIQUE (started_by, client_request_id);


--
-- Name: customer_policy_acceptance customer_policy_acceptance_customer_id_policy_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_policy_acceptance
    ADD CONSTRAINT customer_policy_acceptance_customer_id_policy_id_key UNIQUE (customer_id, policy_id);


--
-- Name: customer_policy_acceptance customer_policy_acceptance_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_policy_acceptance
    ADD CONSTRAINT customer_policy_acceptance_pkey PRIMARY KEY (id);


--
-- Name: customer_policy_ip_private customer_policy_ip_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_policy_ip_private
    ADD CONSTRAINT customer_policy_ip_private_pkey PRIMARY KEY (acceptance_id);


--
-- Name: customer_saved_locations customer_saved_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_saved_locations
    ADD CONSTRAINT customer_saved_locations_pkey PRIMARY KEY (id);


--
-- Name: delegation_grants delegation_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delegation_grants
    ADD CONSTRAINT delegation_grants_pkey PRIMARY KEY (id);


--
-- Name: delivery_action_idempotency delivery_action_idempotency_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_action_idempotency
    ADD CONSTRAINT delivery_action_idempotency_pkey PRIMARY KEY (delivery_job_id, actor_user_id, action, idempotency_key);


--
-- Name: delivery_activity delivery_activity_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_activity
    ADD CONSTRAINT delivery_activity_pkey PRIMARY KEY (id);


--
-- Name: delivery_assignment_reservations delivery_assignment_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_assignment_reservations
    ADD CONSTRAINT delivery_assignment_reservations_pkey PRIMARY KEY (id);


--
-- Name: delivery_device_transfer_strands delivery_device_transfer_strands_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_device_transfer_strands
    ADD CONSTRAINT delivery_device_transfer_strands_pkey PRIMARY KEY (id);


--
-- Name: delivery_dispatch_attempts delivery_dispatch_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_dispatch_attempts
    ADD CONSTRAINT delivery_dispatch_attempts_pkey PRIMARY KEY (id);


--
-- Name: delivery_driver_disputes delivery_driver_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_disputes
    ADD CONSTRAINT delivery_driver_disputes_pkey PRIMARY KEY (id);


--
-- Name: delivery_assignment_reservations delivery_driver_no_overlap; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_assignment_reservations
    ADD CONSTRAINT delivery_driver_no_overlap EXCLUDE USING gist (driver_user_id WITH =, tstzrange(starts_at, ends_at, '[)'::text) WITH &&) WHERE ((((status)::text = 'active'::text) AND (driver_user_id IS NOT NULL)));


--
-- Name: delivery_driver_payout_external_evidence delivery_driver_payout_external_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payout_external_evidence
    ADD CONSTRAINT delivery_driver_payout_external_evidence_pkey PRIMARY KEY (id);


--
-- Name: delivery_driver_payouts delivery_driver_payouts_delivery_job_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payouts
    ADD CONSTRAINT delivery_driver_payouts_delivery_job_id_key UNIQUE (delivery_job_id);


--
-- Name: delivery_driver_payouts delivery_driver_payouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payouts
    ADD CONSTRAINT delivery_driver_payouts_pkey PRIMARY KEY (id);


--
-- Name: delivery_driver_profiles delivery_driver_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_profiles
    ADD CONSTRAINT delivery_driver_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: delivery_driver_shifts delivery_driver_shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_shifts
    ADD CONSTRAINT delivery_driver_shifts_pkey PRIMARY KEY (id);


--
-- Name: delivery_driver_weekly_reports delivery_driver_weekly_reports_driver_week_uq; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_weekly_reports
    ADD CONSTRAINT delivery_driver_weekly_reports_driver_week_uq UNIQUE (driver_user_id, week_start);


--
-- Name: delivery_driver_weekly_reports delivery_driver_weekly_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_weekly_reports
    ADD CONSTRAINT delivery_driver_weekly_reports_pkey PRIMARY KEY (id);


--
-- Name: delivery_eta_snapshots delivery_eta_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_eta_snapshots
    ADD CONSTRAINT delivery_eta_snapshots_pkey PRIMARY KEY (id);


--
-- Name: delivery_event_deliveries delivery_event_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_event_deliveries
    ADD CONSTRAINT delivery_event_deliveries_pkey PRIMARY KEY (event_id, consumer);


--
-- Name: delivery_events delivery_events_delivery_job_id_event_type_event_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_events
    ADD CONSTRAINT delivery_events_delivery_job_id_event_type_event_version_key UNIQUE (delivery_job_id, event_type, event_version);


--
-- Name: delivery_events delivery_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_events
    ADD CONSTRAINT delivery_events_pkey PRIMARY KEY (id);


--
-- Name: delivery_extras delivery_extras_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_extras
    ADD CONSTRAINT delivery_extras_pkey PRIMARY KEY (id);


--
-- Name: delivery_geofence_observations delivery_geofence_observations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_geofence_observations
    ADD CONSTRAINT delivery_geofence_observations_pkey PRIMARY KEY (id);


--
-- Name: delivery_geofences delivery_geofences_delivery_job_id_kind_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_geofences
    ADD CONSTRAINT delivery_geofences_delivery_job_id_kind_key UNIQUE (delivery_job_id, kind);


--
-- Name: delivery_geofences delivery_geofences_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_geofences
    ADD CONSTRAINT delivery_geofences_pkey PRIMARY KEY (id);


--
-- Name: delivery_issues delivery_issues_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_issues
    ADD CONSTRAINT delivery_issues_pkey PRIMARY KEY (id);


--
-- Name: delivery_job_declines delivery_job_declines_delivery_job_id_driver_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_declines
    ADD CONSTRAINT delivery_job_declines_delivery_job_id_driver_user_id_key UNIQUE (delivery_job_id, driver_user_id);


--
-- Name: delivery_job_declines delivery_job_declines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_declines
    ADD CONSTRAINT delivery_job_declines_pkey PRIMARY KEY (id);


--
-- Name: delivery_job_item_photos delivery_job_item_photos_object_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_item_photos
    ADD CONSTRAINT delivery_job_item_photos_object_key_key UNIQUE (object_key);


--
-- Name: delivery_job_item_photos delivery_job_item_photos_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_item_photos
    ADD CONSTRAINT delivery_job_item_photos_pkey PRIMARY KEY (id);


--
-- Name: delivery_job_piece_conditions delivery_job_piece_conditions_delivery_job_id_piece_index_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_piece_conditions
    ADD CONSTRAINT delivery_job_piece_conditions_delivery_job_id_piece_index_key UNIQUE (delivery_job_id, piece_index);


--
-- Name: delivery_job_piece_conditions delivery_job_piece_conditions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_piece_conditions
    ADD CONSTRAINT delivery_job_piece_conditions_pkey PRIMARY KEY (id);


--
-- Name: delivery_job_stops delivery_job_stops_delivery_job_id_stop_order_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_stops
    ADD CONSTRAINT delivery_job_stops_delivery_job_id_stop_order_key UNIQUE (delivery_job_id, stop_order);


--
-- Name: delivery_job_stops delivery_job_stops_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_stops
    ADD CONSTRAINT delivery_job_stops_pkey PRIMARY KEY (id);


--
-- Name: delivery_jobs delivery_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_pkey PRIMARY KEY (id);


--
-- Name: delivery_jobs delivery_jobs_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs
    ADD CONSTRAINT delivery_jobs_reference_key UNIQUE (reference);


--
-- Name: delivery_location_points delivery_location_points_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_location_points
    ADD CONSTRAINT delivery_location_points_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: delivery_location_points delivery_location_points_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_location_points
    ADD CONSTRAINT delivery_location_points_pkey PRIMARY KEY (id);


--
-- Name: delivery_order_address_private delivery_order_address_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_order_address_private
    ADD CONSTRAINT delivery_order_address_private_pkey PRIMARY KEY (delivery_order_id);


--
-- Name: delivery_orders delivery_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_orders
    ADD CONSTRAINT delivery_orders_pkey PRIMARY KEY (id);


--
-- Name: delivery_orders delivery_orders_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_orders
    ADD CONSTRAINT delivery_orders_reference_key UNIQUE (reference);


--
-- Name: delivery_payment_attempts delivery_payment_attempts_checkout_session_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_attempts
    ADD CONSTRAINT delivery_payment_attempts_checkout_session_id_key UNIQUE (checkout_session_id);


--
-- Name: delivery_payment_attempts delivery_payment_attempts_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_attempts
    ADD CONSTRAINT delivery_payment_attempts_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: delivery_payment_attempts delivery_payment_attempts_payment_id_generation_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_attempts
    ADD CONSTRAINT delivery_payment_attempts_payment_id_generation_key UNIQUE (payment_id, generation);


--
-- Name: delivery_payment_attempts delivery_payment_attempts_payment_intent_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_attempts
    ADD CONSTRAINT delivery_payment_attempts_payment_intent_id_key UNIQUE (payment_intent_id);


--
-- Name: delivery_payment_attempts delivery_payment_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_attempts
    ADD CONSTRAINT delivery_payment_attempts_pkey PRIMARY KEY (id);


--
-- Name: delivery_payment_refunds delivery_payment_refunds_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_refunds
    ADD CONSTRAINT delivery_payment_refunds_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: delivery_payment_refunds delivery_payment_refunds_payment_id_target_refunded_cents_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_refunds
    ADD CONSTRAINT delivery_payment_refunds_payment_id_target_refunded_cents_key UNIQUE (payment_id, target_refunded_cents);


--
-- Name: delivery_payment_refunds delivery_payment_refunds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_refunds
    ADD CONSTRAINT delivery_payment_refunds_pkey PRIMARY KEY (id);


--
-- Name: delivery_payment_refunds delivery_payment_refunds_provider_refund_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_refunds
    ADD CONSTRAINT delivery_payment_refunds_provider_refund_id_key UNIQUE (provider_refund_id);


--
-- Name: delivery_payments delivery_payments_checkout_session_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payments
    ADD CONSTRAINT delivery_payments_checkout_session_id_key UNIQUE (checkout_session_id);


--
-- Name: delivery_payments delivery_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payments
    ADD CONSTRAINT delivery_payments_pkey PRIMARY KEY (id);


--
-- Name: delivery_payout_adjustments delivery_payout_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payout_adjustments
    ADD CONSTRAINT delivery_payout_adjustments_pkey PRIMARY KEY (id);


--
-- Name: delivery_phone_relays delivery_phone_relays_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_phone_relays
    ADD CONSTRAINT delivery_phone_relays_pkey PRIMARY KEY (id);


--
-- Name: delivery_proof_uploads delivery_proof_uploads_object_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proof_uploads
    ADD CONSTRAINT delivery_proof_uploads_object_key_key UNIQUE (object_key);


--
-- Name: delivery_proof_uploads delivery_proof_uploads_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proof_uploads
    ADD CONSTRAINT delivery_proof_uploads_pkey PRIMARY KEY (id);


--
-- Name: delivery_proofs delivery_proofs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proofs
    ADD CONSTRAINT delivery_proofs_pkey PRIMARY KEY (id);


--
-- Name: delivery_quotes delivery_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_quotes
    ADD CONSTRAINT delivery_quotes_pkey PRIMARY KEY (id);


--
-- Name: delivery_redelivery_requests delivery_redelivery_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_redelivery_requests
    ADD CONSTRAINT delivery_redelivery_requests_pkey PRIMARY KEY (id);


--
-- Name: delivery_request_idempotency delivery_request_idempotency_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_request_idempotency
    ADD CONSTRAINT delivery_request_idempotency_pkey PRIMARY KEY (customer_user_id, idempotency_key);


--
-- Name: delivery_reschedule_requests delivery_reschedule_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_reschedule_requests
    ADD CONSTRAINT delivery_reschedule_requests_pkey PRIMARY KEY (id);


--
-- Name: delivery_returns delivery_returns_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_returns
    ADD CONSTRAINT delivery_returns_pkey PRIMARY KEY (id);


--
-- Name: delivery_scan_events delivery_scan_events_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_scan_events
    ADD CONSTRAINT delivery_scan_events_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: delivery_scan_events delivery_scan_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_scan_events
    ADD CONSTRAINT delivery_scan_events_pkey PRIMARY KEY (id);


--
-- Name: delivery_jobs delivery_single_owner_ck; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.delivery_jobs
    ADD CONSTRAINT delivery_single_owner_ck CHECK (((helper_user_id IS NULL) OR (internal_driver_user_id IS NULL))) NOT VALID;


--
-- Name: delivery_stop_address_private delivery_stop_address_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_stop_address_private
    ADD CONSTRAINT delivery_stop_address_private_pkey PRIMARY KEY (stop_id);


--
-- Name: delivery_telematics_connections delivery_telematics_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_telematics_connections
    ADD CONSTRAINT delivery_telematics_connections_pkey PRIMARY KEY (id);


--
-- Name: delivery_tracking_assignments delivery_tracking_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_assignments
    ADD CONSTRAINT delivery_tracking_assignments_pkey PRIMARY KEY (id);


--
-- Name: delivery_tracking_consent delivery_tracking_consent_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_consent
    ADD CONSTRAINT delivery_tracking_consent_pkey PRIMARY KEY (id);


--
-- Name: delivery_tracking_devices delivery_tracking_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_devices
    ADD CONSTRAINT delivery_tracking_devices_pkey PRIMARY KEY (id);


--
-- Name: delivery_tracking_events delivery_tracking_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_events
    ADD CONSTRAINT delivery_tracking_events_pkey PRIMARY KEY (id);


--
-- Name: delivery_tracking_links delivery_tracking_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_links
    ADD CONSTRAINT delivery_tracking_links_pkey PRIMARY KEY (id);


--
-- Name: delivery_tracking_links delivery_tracking_links_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_links
    ADD CONSTRAINT delivery_tracking_links_token_hash_key UNIQUE (token_hash);


--
-- Name: delivery_assignment_reservations delivery_vehicle_no_overlap; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_assignment_reservations
    ADD CONSTRAINT delivery_vehicle_no_overlap EXCLUDE USING gist (vehicle_id WITH =, tstzrange(starts_at, ends_at, '[)'::text) WITH &&) WHERE ((((status)::text = 'active'::text) AND (vehicle_id IS NOT NULL)));


--
-- Name: delivery_vehicles delivery_vehicles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_vehicles
    ADD CONSTRAINT delivery_vehicles_pkey PRIMARY KEY (id);


--
-- Name: demand_daily demand_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_daily
    ADD CONSTRAINT demand_daily_pkey PRIMARY KEY (day, postal_ref, node_id, signal_type);


--
-- Name: demand_subject_daily demand_subject_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_subject_daily
    ADD CONSTRAINT demand_subject_daily_pkey PRIMARY KEY (day, postal_ref, node_id, signal_type, user_id);


--
-- Name: demand_taxonomy_nodes demand_taxonomy_nodes_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_taxonomy_nodes
    ADD CONSTRAINT demand_taxonomy_nodes_code_key UNIQUE (code);


--
-- Name: demand_taxonomy_nodes demand_taxonomy_nodes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_taxonomy_nodes
    ADD CONSTRAINT demand_taxonomy_nodes_pkey PRIMARY KEY (id);


--
-- Name: demand_taxonomy_rules demand_taxonomy_rules_node_id_locale_kind_pattern_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_taxonomy_rules
    ADD CONSTRAINT demand_taxonomy_rules_node_id_locale_kind_pattern_key UNIQUE (node_id, locale, kind, pattern);


--
-- Name: demand_taxonomy_rules demand_taxonomy_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_taxonomy_rules
    ADD CONSTRAINT demand_taxonomy_rules_pkey PRIMARY KEY (id);


--
-- Name: didit_session_mints didit_session_mints_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.didit_session_mints
    ADD CONSTRAINT didit_session_mints_pkey PRIMARY KEY (id);


--
-- Name: direct_calendar_audit_history direct_calendar_audit_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_audit_history
    ADD CONSTRAINT direct_calendar_audit_history_pkey PRIMARY KEY (id);


--
-- Name: direct_calendar_blocks direct_calendar_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_blocks
    ADD CONSTRAINT direct_calendar_blocks_pkey PRIMARY KEY (id);


--
-- Name: direct_calendar_reminder_deliveries direct_calendar_reminder_deli_request_id_reminder_type_reci_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_reminder_deliveries
    ADD CONSTRAINT direct_calendar_reminder_deli_request_id_reminder_type_reci_key UNIQUE (request_id, reminder_type, recipient_email);


--
-- Name: direct_calendar_reminder_deliveries direct_calendar_reminder_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_reminder_deliveries
    ADD CONSTRAINT direct_calendar_reminder_deliveries_pkey PRIMARY KEY (id);


--
-- Name: direct_catalog_audit_events direct_catalog_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_audit_events
    ADD CONSTRAINT direct_catalog_audit_events_pkey PRIMARY KEY (id);


--
-- Name: direct_catalog_categories direct_catalog_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_categories
    ADD CONSTRAINT direct_catalog_categories_pkey PRIMARY KEY (id);


--
-- Name: direct_catalog_categories direct_catalog_categories_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_categories
    ADD CONSTRAINT direct_catalog_categories_slug_key UNIQUE (slug);


--
-- Name: direct_catalog_services direct_catalog_services_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_services
    ADD CONSTRAINT direct_catalog_services_pkey PRIMARY KEY (id);


--
-- Name: direct_catalog_services direct_catalog_services_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_services
    ADD CONSTRAINT direct_catalog_services_slug_key UNIQUE (slug);


--
-- Name: direct_catalog_tools direct_catalog_tools_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_tools
    ADD CONSTRAINT direct_catalog_tools_pkey PRIMARY KEY (id);


--
-- Name: direct_catalog_tools direct_catalog_tools_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_tools
    ADD CONSTRAINT direct_catalog_tools_slug_key UNIQUE (slug);


--
-- Name: direct_customer_locations direct_customer_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_customer_locations
    ADD CONSTRAINT direct_customer_locations_pkey PRIMARY KEY (id);


--
-- Name: direct_geocode_cache direct_geocode_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_geocode_cache
    ADD CONSTRAINT direct_geocode_cache_pkey PRIMARY KEY (query);


--
-- Name: direct_location_address_private direct_location_address_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_location_address_private
    ADD CONSTRAINT direct_location_address_private_pkey PRIMARY KEY (location_id);


--
-- Name: direct_quote_lookup_challenges direct_quote_lookup_challenges_challenge_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_quote_lookup_challenges
    ADD CONSTRAINT direct_quote_lookup_challenges_challenge_token_key UNIQUE (challenge_token);


--
-- Name: direct_quote_lookup_challenges direct_quote_lookup_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_quote_lookup_challenges
    ADD CONSTRAINT direct_quote_lookup_challenges_pkey PRIMARY KEY (id);


--
-- Name: direct_request_events direct_request_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_request_events
    ADD CONSTRAINT direct_request_events_pkey PRIMARY KEY (id);


--
-- Name: direct_request_messages direct_request_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_request_messages
    ADD CONSTRAINT direct_request_messages_pkey PRIMARY KEY (id);


--
-- Name: direct_service_areas direct_service_areas_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_service_areas
    ADD CONSTRAINT direct_service_areas_pkey PRIMARY KEY (id);


--
-- Name: direct_service_assignee_roles direct_service_assignee_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_service_assignee_roles
    ADD CONSTRAINT direct_service_assignee_roles_pkey PRIMARY KEY (service_id, role);


--
-- Name: direct_service_assignees direct_service_assignees_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_service_assignees
    ADD CONSTRAINT direct_service_assignees_pkey PRIMARY KEY (service_id, user_id);


--
-- Name: direct_service_profiles direct_service_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_service_profiles
    ADD CONSTRAINT direct_service_profiles_pkey PRIMARY KEY (id);


--
-- Name: direct_slot_holds direct_slot_holds_hold_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_slot_holds
    ADD CONSTRAINT direct_slot_holds_hold_token_key UNIQUE (hold_token);


--
-- Name: direct_slot_holds direct_slot_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_slot_holds
    ADD CONSTRAINT direct_slot_holds_pkey PRIMARY KEY (id);


--
-- Name: discount_codes discount_codes_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_code_key UNIQUE (code);


--
-- Name: discount_codes discount_codes_currency_code_check; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.discount_codes
    ADD CONSTRAINT discount_codes_currency_code_check CHECK (((currency_code IS NULL) OR (currency_code ~ '^[A-Z]{3}$'::text))) NOT VALID;


--
-- Name: discount_codes discount_codes_per_user_limit_check; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.discount_codes
    ADD CONSTRAINT discount_codes_per_user_limit_check CHECK (((per_user_limit IS NULL) OR (per_user_limit > 0))) NOT VALID;


--
-- Name: discount_codes discount_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discount_codes
    ADD CONSTRAINT discount_codes_pkey PRIMARY KEY (id);


--
-- Name: discount_codes discount_codes_usage_count_nonnegative; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.discount_codes
    ADD CONSTRAINT discount_codes_usage_count_nonnegative CHECK (((usage_count IS NULL) OR (usage_count >= 0))) NOT VALID;


--
-- Name: discover_search_alerts discover_search_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discover_search_alerts
    ADD CONSTRAINT discover_search_alerts_pkey PRIMARY KEY (id);


--
-- Name: discover_search_log discover_search_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discover_search_log
    ADD CONSTRAINT discover_search_log_pkey PRIMARY KEY (id);


--
-- Name: display_pairings display_pairings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.display_pairings
    ADD CONSTRAINT display_pairings_pkey PRIMARY KEY (id);


--
-- Name: dispute_appeals dispute_appeals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_appeals
    ADD CONSTRAINT dispute_appeals_pkey PRIMARY KEY (id);


--
-- Name: dispute_evidence dispute_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_evidence
    ADD CONSTRAINT dispute_evidence_pkey PRIMARY KEY (id);


--
-- Name: dispute_messages dispute_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.dispute_messages
    ADD CONSTRAINT dispute_messages_pkey PRIMARY KEY (id);


--
-- Name: disputes disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes
    ADD CONSTRAINT disputes_pkey PRIMARY KEY (id);


--
-- Name: driver_documents driver_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.driver_documents
    ADD CONSTRAINT driver_documents_pkey PRIMARY KEY (id);


--
-- Name: email_digest_queue email_digest_queue_notification_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_digest_queue
    ADD CONSTRAINT email_digest_queue_notification_id_key UNIQUE (notification_id);


--
-- Name: email_digest_queue email_digest_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_digest_queue
    ADD CONSTRAINT email_digest_queue_pkey PRIMARY KEY (id);


--
-- Name: email_digest_snapshot_envelopes email_digest_snapshot_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_digest_snapshot_envelopes
    ADD CONSTRAINT email_digest_snapshot_envelopes_pkey PRIMARY KEY (queue_id);


--
-- Name: email_unsubscribe_tokens email_unsubscribe_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_unsubscribe_tokens
    ADD CONSTRAINT email_unsubscribe_tokens_pkey PRIMARY KEY (id);


--
-- Name: email_unsubscribe_tokens email_unsubscribe_tokens_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_unsubscribe_tokens
    ADD CONSTRAINT email_unsubscribe_tokens_token_key UNIQUE (token);


--
-- Name: encryption_rotation_runs encryption_rotation_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.encryption_rotation_runs
    ADD CONSTRAINT encryption_rotation_runs_pkey PRIMARY KEY (id);


--
-- Name: enforcement_actions enforcement_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_actions
    ADD CONSTRAINT enforcement_actions_pkey PRIMARY KEY (id);


--
-- Name: enforcement_appeals enforcement_appeals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_appeals
    ADD CONSTRAINT enforcement_appeals_pkey PRIMARY KEY (id);


--
-- Name: enforcement_audit_log enforcement_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_audit_log
    ADD CONSTRAINT enforcement_audit_log_pkey PRIMARY KEY (id);


--
-- Name: entity_ids entity_ids_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_ids
    ADD CONSTRAINT entity_ids_pkey PRIMARY KEY (public_id);


--
-- Name: entity_intents entity_intents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_intents
    ADD CONSTRAINT entity_intents_pkey PRIMARY KEY (id);


--
-- Name: entity_links entity_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_links
    ADD CONSTRAINT entity_links_pkey PRIMARY KEY (id);


--
-- Name: equipment_extensions equipment_extensions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_extensions
    ADD CONSTRAINT equipment_extensions_pkey PRIMARY KEY (id);


--
-- Name: equipment_extensions equipment_extensions_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_extensions
    ADD CONSTRAINT equipment_extensions_request_id_key UNIQUE (request_id);


--
-- Name: equipment_missing_accessories equipment_missing_accessories_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_missing_accessories
    ADD CONSTRAINT equipment_missing_accessories_pkey PRIMARY KEY (report_id);


--
-- Name: equipment_records equipment_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_records
    ADD CONSTRAINT equipment_records_pkey PRIMARY KEY (id);


--
-- Name: equipment_reports equipment_reports_booking_id_actor_id_phase_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_reports
    ADD CONSTRAINT equipment_reports_booking_id_actor_id_phase_version_key UNIQUE (booking_id, actor_id, phase, version);


--
-- Name: equipment_reports equipment_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.equipment_reports
    ADD CONSTRAINT equipment_reports_pkey PRIMARY KEY (id);


--
-- Name: escalation_history escalation_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_history
    ADD CONSTRAINT escalation_history_pkey PRIMARY KEY (id);


--
-- Name: escalation_policies escalation_policies_business_id_policy_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_policies
    ADD CONSTRAINT escalation_policies_business_id_policy_name_key UNIQUE (business_id, policy_name);


--
-- Name: escalation_policies escalation_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_policies
    ADD CONSTRAINT escalation_policies_pkey PRIMARY KEY (id);


--
-- Name: escalation_steps escalation_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_steps
    ADD CONSTRAINT escalation_steps_pkey PRIMARY KEY (id);


--
-- Name: escalation_steps escalation_steps_policy_id_step_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.escalation_steps
    ADD CONSTRAINT escalation_steps_policy_id_step_number_key UNIQUE (policy_id, step_number);


--
-- Name: expenses expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.expenses
    ADD CONSTRAINT expenses_pkey PRIMARY KEY (id);


--
-- Name: external_refund_attempts external_refund_attempts_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.external_refund_attempts
    ADD CONSTRAINT external_refund_attempts_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: external_refund_attempts external_refund_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.external_refund_attempts
    ADD CONSTRAINT external_refund_attempts_pkey PRIMARY KEY (id);


--
-- Name: external_refund_attempts external_refund_attempts_provider_refund_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.external_refund_attempts
    ADD CONSTRAINT external_refund_attempts_provider_refund_id_key UNIQUE (provider_refund_id);


--
-- Name: feature_flags feature_flags_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.feature_flags
    ADD CONSTRAINT feature_flags_key_key UNIQUE (key);


--
-- Name: feature_flags feature_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.feature_flags
    ADD CONSTRAINT feature_flags_pkey PRIMARY KEY (id);


--
-- Name: fee_change_log fee_change_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_change_log
    ADD CONSTRAINT fee_change_log_pkey PRIMARY KEY (id);


--
-- Name: fee_config fee_config_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_config
    ADD CONSTRAINT fee_config_key_key UNIQUE (key);


--
-- Name: fee_config fee_config_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_config
    ADD CONSTRAINT fee_config_pkey PRIMARY KEY (id);


--
-- Name: fee_rules fee_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_rules
    ADD CONSTRAINT fee_rules_pkey PRIMARY KEY (id);


--
-- Name: food_card_payment_intents food_card_payment_intents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_card_payment_intents
    ADD CONSTRAINT food_card_payment_intents_pkey PRIMARY KEY (id);


--
-- Name: food_credit_disputes food_credit_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_disputes
    ADD CONSTRAINT food_credit_disputes_pkey PRIMARY KEY (id);


--
-- Name: food_credit_fraud_signals food_credit_fraud_signals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_fraud_signals
    ADD CONSTRAINT food_credit_fraud_signals_pkey PRIMARY KEY (id);


--
-- Name: food_credit_refunds food_credit_refunds_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_refunds
    ADD CONSTRAINT food_credit_refunds_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: food_credit_refunds food_credit_refunds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_refunds
    ADD CONSTRAINT food_credit_refunds_pkey PRIMARY KEY (id);


--
-- Name: food_customer_favorite_items food_customer_favorite_items_customer_id_menu_item_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_favorite_items
    ADD CONSTRAINT food_customer_favorite_items_customer_id_menu_item_id_key UNIQUE (customer_id, menu_item_id);


--
-- Name: food_customer_favorite_items food_customer_favorite_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_favorite_items
    ADD CONSTRAINT food_customer_favorite_items_pkey PRIMARY KEY (id);


--
-- Name: food_customer_favorite_restaurants food_customer_favorite_restaurants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_favorite_restaurants
    ADD CONSTRAINT food_customer_favorite_restaurants_pkey PRIMARY KEY (user_id, restaurant_id);


--
-- Name: food_customer_profiles food_customer_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_profiles
    ADD CONSTRAINT food_customer_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: food_customer_wallet_accounts food_customer_wallet_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_accounts
    ADD CONSTRAINT food_customer_wallet_accounts_pkey PRIMARY KEY (id);


--
-- Name: food_customer_wallet_accounts food_customer_wallet_accounts_restaurant_id_customer_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_accounts
    ADD CONSTRAINT food_customer_wallet_accounts_restaurant_id_customer_id_key UNIQUE (restaurant_id, customer_id);


--
-- Name: food_customer_wallet_holds food_customer_wallet_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_holds
    ADD CONSTRAINT food_customer_wallet_holds_pkey PRIMARY KEY (id);


--
-- Name: food_customer_wallet_ledger food_customer_wallet_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_ledger
    ADD CONSTRAINT food_customer_wallet_ledger_pkey PRIMARY KEY (id);


--
-- Name: food_customer_wallet_load_requests food_customer_wallet_load_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_load_requests
    ADD CONSTRAINT food_customer_wallet_load_requests_pkey PRIMARY KEY (id);


--
-- Name: food_customer_wallet_operator_audit_events food_customer_wallet_operator_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_operator_audit_events
    ADD CONSTRAINT food_customer_wallet_operator_audit_events_pkey PRIMARY KEY (id);


--
-- Name: food_customer_wallet_transfers food_customer_wallet_transfer_restaurant_id_sender_customer_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_transfers
    ADD CONSTRAINT food_customer_wallet_transfer_restaurant_id_sender_customer_key UNIQUE (restaurant_id, sender_customer_id, idempotency_key);


--
-- Name: food_customer_wallet_transfers food_customer_wallet_transfers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_transfers
    ADD CONSTRAINT food_customer_wallet_transfers_pkey PRIMARY KEY (id);


--
-- Name: food_loyalty_accounts food_loyalty_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_loyalty_accounts
    ADD CONSTRAINT food_loyalty_accounts_pkey PRIMARY KEY (id);


--
-- Name: food_loyalty_accounts food_loyalty_accounts_restaurant_id_customer_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_loyalty_accounts
    ADD CONSTRAINT food_loyalty_accounts_restaurant_id_customer_id_key UNIQUE (restaurant_id, customer_id);


--
-- Name: food_loyalty_ledger food_loyalty_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_loyalty_ledger
    ADD CONSTRAINT food_loyalty_ledger_pkey PRIMARY KEY (id);


--
-- Name: food_menu_categories food_menu_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_menu_categories
    ADD CONSTRAINT food_menu_categories_pkey PRIMARY KEY (id);


--
-- Name: food_menu_items food_menu_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_menu_items
    ADD CONSTRAINT food_menu_items_pkey PRIMARY KEY (id);


--
-- Name: food_modifier_groups food_modifier_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_modifier_groups
    ADD CONSTRAINT food_modifier_groups_pkey PRIMARY KEY (id);


--
-- Name: food_modifiers food_modifiers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_modifiers
    ADD CONSTRAINT food_modifiers_pkey PRIMARY KEY (id);


--
-- Name: food_order_item_modifiers food_order_item_modifiers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_item_modifiers
    ADD CONSTRAINT food_order_item_modifiers_pkey PRIMARY KEY (id);


--
-- Name: food_order_items food_order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_items
    ADD CONSTRAINT food_order_items_pkey PRIMARY KEY (id);


--
-- Name: food_order_quotes food_order_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_quotes
    ADD CONSTRAINT food_order_quotes_pkey PRIMARY KEY (id);


--
-- Name: food_orders food_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders
    ADD CONSTRAINT food_orders_pkey PRIMARY KEY (id);


--
-- Name: food_restaurant_customer_messages food_restaurant_customer_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_customer_messages
    ADD CONSTRAINT food_restaurant_customer_messages_pkey PRIMARY KEY (id);


--
-- Name: food_restaurant_promotions food_restaurant_promotions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_promotions
    ADD CONSTRAINT food_restaurant_promotions_pkey PRIMARY KEY (id);


--
-- Name: food_restaurant_promotions food_restaurant_promotions_restaurant_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_promotions
    ADD CONSTRAINT food_restaurant_promotions_restaurant_id_code_key UNIQUE (restaurant_id, code);


--
-- Name: food_restaurant_reports food_restaurant_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_reports
    ADD CONSTRAINT food_restaurant_reports_pkey PRIMARY KEY (id);


--
-- Name: food_restaurants food_restaurants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurants
    ADD CONSTRAINT food_restaurants_pkey PRIMARY KEY (id);


--
-- Name: food_restaurants food_restaurants_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurants
    ADD CONSTRAINT food_restaurants_slug_key UNIQUE (slug);


--
-- Name: food_reviews food_reviews_order_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_reviews
    ADD CONSTRAINT food_reviews_order_id_key UNIQUE (order_id);


--
-- Name: food_reviews food_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_reviews
    ADD CONSTRAINT food_reviews_pkey PRIMARY KEY (id);


--
-- Name: food_wallet_load_proofs food_wallet_load_proofs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_load_proofs
    ADD CONSTRAINT food_wallet_load_proofs_pkey PRIMARY KEY (id);


--
-- Name: food_wallet_payment_sessions food_wallet_payment_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_payment_sessions
    ADD CONSTRAINT food_wallet_payment_sessions_pkey PRIMARY KEY (id);


--
-- Name: food_wallet_payment_sessions food_wallet_payment_sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_wallet_payment_sessions
    ADD CONSTRAINT food_wallet_payment_sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: franchise_access_removals franchise_access_removals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_access_removals
    ADD CONSTRAINT franchise_access_removals_pkey PRIMARY KEY (id);


--
-- Name: franchise_action_evidence franchise_action_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_action_evidence
    ADD CONSTRAINT franchise_action_evidence_pkey PRIMARY KEY (id);


--
-- Name: franchise_activity_log franchise_activity_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_activity_log
    ADD CONSTRAINT franchise_activity_log_pkey PRIMARY KEY (id);


--
-- Name: franchise_agreements franchise_agreements_application_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_agreements
    ADD CONSTRAINT franchise_agreements_application_id_key UNIQUE (application_id);


--
-- Name: franchise_agreements franchise_agreements_bps_bounds; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.franchise_agreements
    ADD CONSTRAINT franchise_agreements_bps_bounds CHECK ((((royalty_bps IS NULL) OR ((royalty_bps >= 0) AND (royalty_bps <= 10000))) AND ((marketing_fee_bps IS NULL) OR ((marketing_fee_bps >= 0) AND (marketing_fee_bps <= 10000))) AND ((royalty_bps IS NULL) OR (marketing_fee_bps IS NULL) OR ((royalty_bps + marketing_fee_bps) <= 10000)))) NOT VALID;


--
-- Name: franchise_agreements franchise_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_agreements
    ADD CONSTRAINT franchise_agreements_pkey PRIMARY KEY (id);


--
-- Name: franchise_announcement_reads franchise_announcement_reads_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_announcement_reads
    ADD CONSTRAINT franchise_announcement_reads_pkey PRIMARY KEY (announcement_id, user_id);


--
-- Name: franchise_announcements franchise_announcements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_announcements
    ADD CONSTRAINT franchise_announcements_pkey PRIMARY KEY (id);


--
-- Name: franchise_application_checklist_items franchise_application_checklist_items_application_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_checklist_items
    ADD CONSTRAINT franchise_application_checklist_items_application_id_code_key UNIQUE (application_id, code);


--
-- Name: franchise_application_checklist_items franchise_application_checklist_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_checklist_items
    ADD CONSTRAINT franchise_application_checklist_items_pkey PRIMARY KEY (id);


--
-- Name: franchise_application_documents franchise_application_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_documents
    ADD CONSTRAINT franchise_application_documents_pkey PRIMARY KEY (id);


--
-- Name: franchise_application_notes franchise_application_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_notes
    ADD CONSTRAINT franchise_application_notes_pkey PRIMARY KEY (id);


--
-- Name: franchise_applications franchise_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_applications
    ADD CONSTRAINT franchise_applications_pkey PRIMARY KEY (id);


--
-- Name: franchise_brand_assets franchise_brand_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_brand_assets
    ADD CONSTRAINT franchise_brand_assets_pkey PRIMARY KEY (id);


--
-- Name: franchise_candidate_locations franchise_candidate_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_candidate_locations
    ADD CONSTRAINT franchise_candidate_locations_pkey PRIMARY KEY (id);


--
-- Name: franchise_capacity_targets franchise_capacity_targets_application_id_area_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_capacity_targets
    ADD CONSTRAINT franchise_capacity_targets_application_id_area_id_key UNIQUE (application_id, area_id);


--
-- Name: franchise_capacity_targets franchise_capacity_targets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_capacity_targets
    ADD CONSTRAINT franchise_capacity_targets_pkey PRIMARY KEY (id);


--
-- Name: franchise_contact_directory franchise_contact_directory_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_contact_directory
    ADD CONSTRAINT franchise_contact_directory_pkey PRIMARY KEY (id);


--
-- Name: franchise_corrective_actions franchise_corrective_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_corrective_actions
    ADD CONSTRAINT franchise_corrective_actions_pkey PRIMARY KEY (id);


--
-- Name: franchise_expansion_notes franchise_expansion_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_expansion_notes
    ADD CONSTRAINT franchise_expansion_notes_pkey PRIMARY KEY (id);


--
-- Name: franchise_followup_messages franchise_followup_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_followup_messages
    ADD CONSTRAINT franchise_followup_messages_pkey PRIMARY KEY (id);


--
-- Name: franchise_handoff_transfers franchise_handoff_transfers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoff_transfers
    ADD CONSTRAINT franchise_handoff_transfers_pkey PRIMARY KEY (id);


--
-- Name: franchise_handoffs franchise_handoffs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_handoffs
    ADD CONSTRAINT franchise_handoffs_pkey PRIMARY KEY (id);


--
-- Name: franchise_interview_slots franchise_interview_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_interview_slots
    ADD CONSTRAINT franchise_interview_slots_pkey PRIMARY KEY (id);


--
-- Name: franchise_launch_plan_steps franchise_launch_plan_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_launch_plan_steps
    ADD CONSTRAINT franchise_launch_plan_steps_pkey PRIMARY KEY (id);


--
-- Name: franchise_location_agreements franchise_location_agreements_location_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_agreements
    ADD CONSTRAINT franchise_location_agreements_location_id_key UNIQUE (location_id);


--
-- Name: franchise_location_agreements franchise_location_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_agreements
    ADD CONSTRAINT franchise_location_agreements_pkey PRIMARY KEY (id);


--
-- Name: franchise_location_managers franchise_location_managers_location_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_managers
    ADD CONSTRAINT franchise_location_managers_location_id_key UNIQUE (location_id);


--
-- Name: franchise_location_managers franchise_location_managers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_managers
    ADD CONSTRAINT franchise_location_managers_pkey PRIMARY KEY (id);


--
-- Name: franchise_location_milestones franchise_location_milestones_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_milestones
    ADD CONSTRAINT franchise_location_milestones_pkey PRIMARY KEY (id);


--
-- Name: franchise_location_services franchise_location_services_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_services
    ADD CONSTRAINT franchise_location_services_pkey PRIMARY KEY (id);


--
-- Name: franchise_locations franchise_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_locations
    ADD CONSTRAINT franchise_locations_pkey PRIMARY KEY (id);


--
-- Name: franchise_marketing_fee_accruals franchise_marketing_fee_accruals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_marketing_fee_accruals
    ADD CONSTRAINT franchise_marketing_fee_accruals_pkey PRIMARY KEY (id);


--
-- Name: franchise_marketing_fee_accruals franchise_marketing_fee_accruals_source_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_marketing_fee_accruals
    ADD CONSTRAINT franchise_marketing_fee_accruals_source_unique UNIQUE (agreement_id, source_type, source_id);


--
-- Name: franchise_opening_confirmations franchise_opening_confirmations_location_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_confirmations
    ADD CONSTRAINT franchise_opening_confirmations_location_id_key UNIQUE (location_id);


--
-- Name: franchise_opening_confirmations franchise_opening_confirmations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_confirmations
    ADD CONSTRAINT franchise_opening_confirmations_pkey PRIMARY KEY (id);


--
-- Name: franchise_opening_team_members franchise_opening_team_members_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_opening_team_members
    ADD CONSTRAINT franchise_opening_team_members_pkey PRIMARY KEY (id);


--
-- Name: franchise_ops_appointment_slots franchise_ops_appointment_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ops_appointment_slots
    ADD CONSTRAINT franchise_ops_appointment_slots_pkey PRIMARY KEY (id);


--
-- Name: franchise_programs franchise_programs_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_programs
    ADD CONSTRAINT franchise_programs_code_key UNIQUE (code);


--
-- Name: franchise_programs franchise_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_programs
    ADD CONSTRAINT franchise_programs_pkey PRIMARY KEY (id);


--
-- Name: franchise_readiness_reviews franchise_readiness_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_readiness_reviews
    ADD CONSTRAINT franchise_readiness_reviews_pkey PRIMARY KEY (id);


--
-- Name: franchise_remediations franchise_remediations_application_id_ticket_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_remediations
    ADD CONSTRAINT franchise_remediations_application_id_ticket_id_key UNIQUE (application_id, ticket_id);


--
-- Name: franchise_remediations franchise_remediations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_remediations
    ADD CONSTRAINT franchise_remediations_pkey PRIMARY KEY (id);


--
-- Name: franchise_responsibility_items franchise_responsibility_items_application_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_responsibility_items
    ADD CONSTRAINT franchise_responsibility_items_application_id_code_key UNIQUE (application_id, code);


--
-- Name: franchise_responsibility_items franchise_responsibility_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_responsibility_items
    ADD CONSTRAINT franchise_responsibility_items_pkey PRIMARY KEY (id);


--
-- Name: franchise_royalty_failures franchise_royalty_failures_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_royalty_failures
    ADD CONSTRAINT franchise_royalty_failures_pkey PRIMARY KEY (id);


--
-- Name: franchise_standard_acknowledgments franchise_standard_acknowledgme_standard_id_user_id_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standard_acknowledgments
    ADD CONSTRAINT franchise_standard_acknowledgme_standard_id_user_id_version_key UNIQUE (standard_id, user_id, version);


--
-- Name: franchise_standard_acknowledgments franchise_standard_acknowledgments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standard_acknowledgments
    ADD CONSTRAINT franchise_standard_acknowledgments_pkey PRIMARY KEY (id);


--
-- Name: franchise_standard_reminders franchise_standard_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standard_reminders
    ADD CONSTRAINT franchise_standard_reminders_pkey PRIMARY KEY (standard_id, user_id, version);


--
-- Name: franchise_standards franchise_standards_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_standards
    ADD CONSTRAINT franchise_standards_pkey PRIMARY KEY (id);


--
-- Name: franchise_territory_areas franchise_territory_areas_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_territory_areas
    ADD CONSTRAINT franchise_territory_areas_pkey PRIMARY KEY (id);


--
-- Name: franchise_territory_invitations franchise_territory_invitations_invite_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_territory_invitations
    ADD CONSTRAINT franchise_territory_invitations_invite_token_key UNIQUE (invite_token);


--
-- Name: franchise_territory_invitations franchise_territory_invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_territory_invitations
    ADD CONSTRAINT franchise_territory_invitations_pkey PRIMARY KEY (id);


--
-- Name: franchise_ticket_escalations franchise_ticket_escalations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_ticket_escalations
    ADD CONSTRAINT franchise_ticket_escalations_pkey PRIMARY KEY (id);


--
-- Name: franchise_training_assignments franchise_training_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_assignments
    ADD CONSTRAINT franchise_training_assignments_pkey PRIMARY KEY (id);


--
-- Name: franchise_training_escalations franchise_training_escalations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_training_escalations
    ADD CONSTRAINT franchise_training_escalations_pkey PRIMARY KEY (id);


--
-- Name: fraud_cases fraud_cases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fraud_cases
    ADD CONSTRAINT fraud_cases_pkey PRIMARY KEY (id);


--
-- Name: frequently_bought_together frequently_bought_together_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.frequently_bought_together
    ADD CONSTRAINT frequently_bought_together_pkey PRIMARY KEY (id);


--
-- Name: frequently_bought_together frequently_bought_together_product_id_related_product_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.frequently_bought_together
    ADD CONSTRAINT frequently_bought_together_product_id_related_product_id_key UNIQUE (product_id, related_product_id);


--
-- Name: geo_admin1_names geo_admin1_names_country_admin1_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.geo_admin1_names
    ADD CONSTRAINT geo_admin1_names_country_admin1_code_key UNIQUE (country, admin1_code);


--
-- Name: geo_postal_centroids geo_postal_centroids_country_postal_code_place_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.geo_postal_centroids
    ADD CONSTRAINT geo_postal_centroids_country_postal_code_place_name_key UNIQUE (country, postal_code, place_name);


--
-- Name: geo_postal_centroids geo_postal_centroids_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.geo_postal_centroids
    ADD CONSTRAINT geo_postal_centroids_pkey PRIMARY KEY (id);


--
-- Name: glossaries glossaries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.glossaries
    ADD CONSTRAINT glossaries_pkey PRIMARY KEY (id);


--
-- Name: glossary_terms glossary_terms_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.glossary_terms
    ADD CONSTRAINT glossary_terms_pkey PRIMARY KEY (id);


--
-- Name: goals goals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.goals
    ADD CONSTRAINT goals_pkey PRIMARY KEY (id);


--
-- Name: growth_age_verification_events growth_age_verification_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_age_verification_events
    ADD CONSTRAINT growth_age_verification_events_pkey PRIMARY KEY (id);


--
-- Name: growth_anomaly_flags growth_anomaly_flags_day_postal_ref_node_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_anomaly_flags
    ADD CONSTRAINT growth_anomaly_flags_day_postal_ref_node_id_key UNIQUE (day, postal_ref, node_id);


--
-- Name: growth_anomaly_flags growth_anomaly_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_anomaly_flags
    ADD CONSTRAINT growth_anomaly_flags_pkey PRIMARY KEY (id);


--
-- Name: growth_approval_proofs growth_approval_proofs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_approval_proofs
    ADD CONSTRAINT growth_approval_proofs_pkey PRIMARY KEY (proof_hash);


--
-- Name: growth_clusters growth_clusters_cluster_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_clusters
    ADD CONSTRAINT growth_clusters_cluster_key_key UNIQUE (cluster_key);


--
-- Name: growth_clusters growth_clusters_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_clusters
    ADD CONSTRAINT growth_clusters_pkey PRIMARY KEY (id);


--
-- Name: growth_consent_audit_runs growth_consent_audit_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_consent_audit_runs
    ADD CONSTRAINT growth_consent_audit_runs_pkey PRIMARY KEY (id);


--
-- Name: growth_device_links growth_device_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_device_links
    ADD CONSTRAINT growth_device_links_pkey PRIMARY KEY (subject_key, device_key);


--
-- Name: growth_erasure_queue growth_erasure_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_erasure_queue
    ADD CONSTRAINT growth_erasure_queue_pkey PRIMARY KEY (id);


--
-- Name: growth_financing_prequalifications growth_financing_prequalifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_financing_prequalifications
    ADD CONSTRAINT growth_financing_prequalifications_pkey PRIMARY KEY (id);


--
-- Name: growth_grants growth_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_grants
    ADD CONSTRAINT growth_grants_pkey PRIMARY KEY (id);


--
-- Name: growth_intent_dismissals growth_intent_dismissals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_intent_dismissals
    ADD CONSTRAINT growth_intent_dismissals_pkey PRIMARY KEY (user_id, node_id);


--
-- Name: growth_ops_runs growth_ops_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_ops_runs
    ADD CONSTRAINT growth_ops_runs_pkey PRIMARY KEY (id);


--
-- Name: growth_partner_receipts growth_partner_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_partner_receipts
    ADD CONSTRAINT growth_partner_receipts_pkey PRIMARY KEY (partner_id, event_id);


--
-- Name: growth_programs growth_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_programs
    ADD CONSTRAINT growth_programs_pkey PRIMARY KEY (id);


--
-- Name: growth_rollup_runs growth_rollup_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_rollup_runs
    ADD CONSTRAINT growth_rollup_runs_pkey PRIMARY KEY (id);


--
-- Name: growth_segment_versions growth_segment_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_segment_versions
    ADD CONSTRAINT growth_segment_versions_pkey PRIMARY KEY (id);


--
-- Name: growth_segment_versions growth_segment_versions_segment_id_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_segment_versions
    ADD CONSTRAINT growth_segment_versions_segment_id_version_key UNIQUE (segment_id, version);


--
-- Name: growth_segments growth_segments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_segments
    ADD CONSTRAINT growth_segments_pkey PRIMARY KEY (id);


--
-- Name: growth_subject_eligibility growth_subject_eligibility_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_subject_eligibility
    ADD CONSTRAINT growth_subject_eligibility_pkey PRIMARY KEY (user_id);


--
-- Name: growth_subject_eligibility growth_subject_eligibility_subject_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_subject_eligibility
    ADD CONSTRAINT growth_subject_eligibility_subject_key_key UNIQUE (subject_key);


--
-- Name: growth_suggestion_runs growth_suggestion_runs_day_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_suggestion_runs
    ADD CONSTRAINT growth_suggestion_runs_day_key UNIQUE (day);


--
-- Name: growth_suggestion_runs growth_suggestion_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_suggestion_runs
    ADD CONSTRAINT growth_suggestion_runs_pkey PRIMARY KEY (id);


--
-- Name: guest_inbound_body_envelopes guest_inbound_body_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_inbound_body_envelopes
    ADD CONSTRAINT guest_inbound_body_envelopes_pkey PRIMARY KEY (session_id);


--
-- Name: guest_profile_chat_inbound guest_profile_chat_inbound_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_inbound
    ADD CONSTRAINT guest_profile_chat_inbound_pkey PRIMARY KEY (id);


--
-- Name: guest_profile_chat_intakes guest_profile_chat_intakes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_intakes
    ADD CONSTRAINT guest_profile_chat_intakes_pkey PRIMARY KEY (id);


--
-- Name: guest_profile_chat_messages guest_profile_chat_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_messages
    ADD CONSTRAINT guest_profile_chat_messages_pkey PRIMARY KEY (id);


--
-- Name: guest_profile_chat_read_cursors guest_profile_chat_read_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_read_cursors
    ADD CONSTRAINT guest_profile_chat_read_cursors_pkey PRIMARY KEY (session_id, reader_id);


--
-- Name: guest_profile_chat_verifications guest_profile_chat_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_verifications
    ADD CONSTRAINT guest_profile_chat_verifications_pkey PRIMARY KEY (id);


--
-- Name: guide_submissions guide_submissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guide_submissions
    ADD CONSTRAINT guide_submissions_pkey PRIMARY KEY (id);


--
-- Name: guide_view_events guide_view_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guide_view_events
    ADD CONSTRAINT guide_view_events_pkey PRIMARY KEY (id);


--
-- Name: helper_availability_overrides helper_availability_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_availability_overrides
    ADD CONSTRAINT helper_availability_overrides_pkey PRIMARY KEY (id);


--
-- Name: helper_availability helper_availability_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_availability
    ADD CONSTRAINT helper_availability_pkey PRIMARY KEY (id);


--
-- Name: helper_business_records helper_business_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_business_records
    ADD CONSTRAINT helper_business_records_pkey PRIMARY KEY (id);


--
-- Name: helper_cancellation_policies helper_cancellation_policies_helper_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_cancellation_policies
    ADD CONSTRAINT helper_cancellation_policies_helper_id_key UNIQUE (helper_id);


--
-- Name: helper_cancellation_policies helper_cancellation_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_cancellation_policies
    ADD CONSTRAINT helper_cancellation_policies_pkey PRIMARY KEY (id);


--
-- Name: helper_chat_monitoring helper_chat_monitoring_helper_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_chat_monitoring
    ADD CONSTRAINT helper_chat_monitoring_helper_id_key UNIQUE (helper_id);


--
-- Name: helper_chat_monitoring helper_chat_monitoring_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_chat_monitoring
    ADD CONSTRAINT helper_chat_monitoring_pkey PRIMARY KEY (id);


--
-- Name: helper_checklist_templates helper_checklist_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_checklist_templates
    ADD CONSTRAINT helper_checklist_templates_pkey PRIMARY KEY (id);


--
-- Name: helper_credential_removals helper_credential_removals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_credential_removals
    ADD CONSTRAINT helper_credential_removals_pkey PRIMARY KEY (id);


--
-- Name: helper_faqs helper_faqs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_faqs
    ADD CONSTRAINT helper_faqs_pkey PRIMARY KEY (id);


--
-- Name: helper_gallery helper_gallery_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_gallery
    ADD CONSTRAINT helper_gallery_pkey PRIMARY KEY (id);


--
-- Name: helper_job_work_materials helper_job_work_materials_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_job_work_materials
    ADD CONSTRAINT helper_job_work_materials_pkey PRIMARY KEY (id);


--
-- Name: helper_job_work helper_job_work_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_job_work
    ADD CONSTRAINT helper_job_work_pkey PRIMARY KEY (job_id, helper_id);


--
-- Name: helper_material_templates helper_material_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_material_templates
    ADD CONSTRAINT helper_material_templates_pkey PRIMARY KEY (id);


--
-- Name: helper_payment_policy_history helper_payment_policy_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_payment_policy_history
    ADD CONSTRAINT helper_payment_policy_history_pkey PRIMARY KEY (id);


--
-- Name: helper_policies helper_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_policies
    ADD CONSTRAINT helper_policies_pkey PRIMARY KEY (id);


--
-- Name: helper_portfolio_events helper_portfolio_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_portfolio_events
    ADD CONSTRAINT helper_portfolio_events_pkey PRIMARY KEY (id);


--
-- Name: helper_portfolio_requests helper_portfolio_requests_helper_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_portfolio_requests
    ADD CONSTRAINT helper_portfolio_requests_helper_id_request_id_key UNIQUE (helper_id, request_id);


--
-- Name: helper_portfolio_requests helper_portfolio_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_portfolio_requests
    ADD CONSTRAINT helper_portfolio_requests_pkey PRIMARY KEY (id);


--
-- Name: helper_products helper_products_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_products
    ADD CONSTRAINT helper_products_pkey PRIMARY KEY (id);


--
-- Name: helper_profiles helper_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_profiles
    ADD CONSTRAINT helper_profiles_pkey PRIMARY KEY (id);


--
-- Name: helper_profiles helper_profiles_profile_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_profiles
    ADD CONSTRAINT helper_profiles_profile_slug_key UNIQUE (profile_slug);


--
-- Name: helper_profiles helper_profiles_stripe_account_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_profiles
    ADD CONSTRAINT helper_profiles_stripe_account_id_key UNIQUE (stripe_account_id);


--
-- Name: helper_profiles helper_profiles_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_profiles
    ADD CONSTRAINT helper_profiles_user_id_key UNIQUE (user_id);


--
-- Name: helper_quote_counters helper_quote_counters_customer_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_quote_counters
    ADD CONSTRAINT helper_quote_counters_customer_id_request_id_key UNIQUE (customer_id, request_id);


--
-- Name: helper_quote_counters helper_quote_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_quote_counters
    ADD CONSTRAINT helper_quote_counters_pkey PRIMARY KEY (id);


--
-- Name: helper_quotes helper_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_quotes
    ADD CONSTRAINT helper_quotes_pkey PRIMARY KEY (id);


--
-- Name: helper_rebook_invites helper_rebook_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_rebook_invites
    ADD CONSTRAINT helper_rebook_invites_pkey PRIMARY KEY (id);


--
-- Name: helper_services helper_services_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_services
    ADD CONSTRAINT helper_services_pkey PRIMARY KEY (id);


