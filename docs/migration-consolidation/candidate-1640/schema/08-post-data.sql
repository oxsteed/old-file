--
-- Name: support_follow_up_reminders support_follow_up_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_follow_up_reminders
    ADD CONSTRAINT support_follow_up_reminders_pkey PRIMARY KEY (id);


--
-- Name: support_guest_verifications support_guest_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_guest_verifications
    ADD CONSTRAINT support_guest_verifications_pkey PRIMARY KEY (id);


--
-- Name: support_queue support_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_queue
    ADD CONSTRAINT support_queue_pkey PRIMARY KEY (id);


--
-- Name: support_shift_definitions support_shift_definitions_business_id_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_shift_definitions
    ADD CONSTRAINT support_shift_definitions_business_id_name_key UNIQUE (business_id, name);


--
-- Name: support_shift_definitions support_shift_definitions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_shift_definitions
    ADD CONSTRAINT support_shift_definitions_pkey PRIMARY KEY (id);


--
-- Name: support_sla_targets support_sla_targets_business_id_priority_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_sla_targets
    ADD CONSTRAINT support_sla_targets_business_id_priority_key UNIQUE (business_id, priority);


--
-- Name: support_sla_targets support_sla_targets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_sla_targets
    ADD CONSTRAINT support_sla_targets_pkey PRIMARY KEY (id);


--
-- Name: support_teams support_teams_business_id_team_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_teams
    ADD CONSTRAINT support_teams_business_id_team_name_key UNIQUE (business_id, team_name);


--
-- Name: support_teams support_teams_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_teams
    ADD CONSTRAINT support_teams_pkey PRIMARY KEY (id);


--
-- Name: support_transcript_content_envelopes support_transcript_content_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_transcript_content_envelopes
    ADD CONSTRAINT support_transcript_content_envelopes_pkey PRIMARY KEY (transcript_id);


--
-- Name: team_daily_performance team_daily_performance_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_daily_performance
    ADD CONSTRAINT team_daily_performance_pkey PRIMARY KEY (id);


--
-- Name: team_daily_performance team_daily_performance_team_id_performance_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_daily_performance
    ADD CONSTRAINT team_daily_performance_team_id_performance_date_key UNIQUE (team_id, performance_date);


--
-- Name: team_job_roles team_job_roles_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_job_roles
    ADD CONSTRAINT team_job_roles_code_key UNIQUE (code);


--
-- Name: team_job_roles team_job_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_job_roles
    ADD CONSTRAINT team_job_roles_pkey PRIMARY KEY (id);


--
-- Name: team_members team_members_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_pkey PRIMARY KEY (id);


--
-- Name: team_members team_members_team_id_agent_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_members
    ADD CONSTRAINT team_members_team_id_agent_id_key UNIQUE (team_id, agent_id);


--
-- Name: team_notes team_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_notes
    ADD CONSTRAINT team_notes_pkey PRIMARY KEY (id);


--
-- Name: team_permissions team_permissions_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_permissions
    ADD CONSTRAINT team_permissions_code_key UNIQUE (code);


--
-- Name: team_permissions team_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_permissions
    ADD CONSTRAINT team_permissions_pkey PRIMARY KEY (id);


--
-- Name: team_role_permissions team_role_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_role_permissions
    ADD CONSTRAINT team_role_permissions_pkey PRIMARY KEY (role_id, permission_id);


--
-- Name: team_roles team_roles_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_roles
    ADD CONSTRAINT team_roles_code_key UNIQUE (code);


--
-- Name: team_roles team_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_roles
    ADD CONSTRAINT team_roles_pkey PRIMARY KEY (id);


--
-- Name: team_skills team_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_skills
    ADD CONSTRAINT team_skills_pkey PRIMARY KEY (id);


--
-- Name: team_skills team_skills_team_id_skill_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_skills
    ADD CONSTRAINT team_skills_team_id_skill_name_key UNIQUE (team_id, skill_name);


--
-- Name: template_access template_access_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.template_access
    ADD CONSTRAINT template_access_pkey PRIMARY KEY (id);


--
-- Name: template_pricing template_pricing_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.template_pricing
    ADD CONSTRAINT template_pricing_pkey PRIMARY KEY (id);


--
-- Name: template_pricing template_pricing_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.template_pricing
    ADD CONSTRAINT template_pricing_slug_key UNIQUE (slug);


--
-- Name: tool_contact_history tool_contact_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_contact_history
    ADD CONSTRAINT tool_contact_history_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_cancellation_recoveries tool_rental_cancellation_recoveries_booking_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_cancellation_recoveries
    ADD CONSTRAINT tool_rental_cancellation_recoveries_booking_id_key UNIQUE (booking_id);


--
-- Name: tool_rental_cancellation_recoveries tool_rental_cancellation_recoveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_cancellation_recoveries
    ADD CONSTRAINT tool_rental_cancellation_recoveries_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_damage_claims tool_rental_damage_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_damage_claims
    ADD CONSTRAINT tool_rental_damage_claims_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_escalation_messages tool_rental_escalation_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_escalation_messages
    ADD CONSTRAINT tool_rental_escalation_messages_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_escalations tool_rental_escalations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_escalations
    ADD CONSTRAINT tool_rental_escalations_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_followups tool_rental_followups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_followups
    ADD CONSTRAINT tool_rental_followups_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_invoices tool_rental_invoices_booking_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_booking_id_key UNIQUE (booking_id);


--
-- Name: tool_rental_invoices tool_rental_invoices_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: tool_rental_invoices tool_rental_invoices_invoice_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_invoice_number_key UNIQUE (invoice_number);


--
-- Name: tool_rental_invoices tool_rental_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT tool_rental_invoices_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_maintenance_events tool_rental_maintenance_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_maintenance_events
    ADD CONSTRAINT tool_rental_maintenance_events_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_notifications tool_rental_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_notifications
    ADD CONSTRAINT tool_rental_notifications_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_report_evidence tool_rental_report_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_report_evidence
    ADD CONSTRAINT tool_rental_report_evidence_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_safety_documents tool_rental_safety_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_safety_documents
    ADD CONSTRAINT tool_rental_safety_documents_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_terms_acceptance tool_rental_terms_acceptance_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_terms_acceptance
    ADD CONSTRAINT tool_rental_terms_acceptance_pkey PRIMARY KEY (id);


--
-- Name: tool_rentals_analytics tool_rentals_analytics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_analytics
    ADD CONSTRAINT tool_rentals_analytics_pkey PRIMARY KEY (id);


--
-- Name: tool_rentals_bookings tool_rentals_bookings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_bookings
    ADD CONSTRAINT tool_rentals_bookings_pkey PRIMARY KEY (id);


--
-- Name: tool_rentals tool_rentals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals
    ADD CONSTRAINT tool_rentals_pkey PRIMARY KEY (id);


--
-- Name: tool_rentals tool_rentals_seo_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals
    ADD CONSTRAINT tool_rentals_seo_slug_key UNIQUE (seo_slug);


--
-- Name: tool_reviews tool_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_reviews
    ADD CONSTRAINT tool_reviews_pkey PRIMARY KEY (id);


--
-- Name: tool_reviews tool_reviews_tool_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_reviews
    ADD CONSTRAINT tool_reviews_tool_id_user_id_key UNIQUE (tool_id, user_id);


--
-- Name: tool_terms_ip_private tool_terms_ip_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_terms_ip_private
    ADD CONSTRAINT tool_terms_ip_private_pkey PRIMARY KEY (acceptance_id);


--
-- Name: totp_used_counters totp_used_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.totp_used_counters
    ADD CONSTRAINT totp_used_counters_pkey PRIMARY KEY (user_id);


--
-- Name: tracking_consent_current tracking_consent_current_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tracking_consent_current
    ADD CONSTRAINT tracking_consent_current_pkey PRIMARY KEY (subject_key, purpose);


--
-- Name: tracking_consents tracking_consents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tracking_consents
    ADD CONSTRAINT tracking_consents_pkey PRIMARY KEY (id);


--
-- Name: trade_rules trade_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trade_rules
    ADD CONSTRAINT trade_rules_pkey PRIMARY KEY (id);


--
-- Name: trades_diagnostic_address_private trades_diagnostic_address_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_diagnostic_address_private
    ADD CONSTRAINT trades_diagnostic_address_private_pkey PRIMARY KEY (diagnostic_request_id);


--
-- Name: trades_diagnostic_requests trades_diagnostic_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_diagnostic_requests
    ADD CONSTRAINT trades_diagnostic_requests_pkey PRIMARY KEY (id);


--
-- Name: trades_operation_settings trades_operation_settings_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_operation_settings
    ADD CONSTRAINT trades_operation_settings_business_id_key UNIQUE (business_id);


--
-- Name: trades_operation_settings trades_operation_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_operation_settings
    ADD CONSTRAINT trades_operation_settings_pkey PRIMARY KEY (id);


--
-- Name: trades_service_recommendations trades_service_recommendations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_service_recommendations
    ADD CONSTRAINT trades_service_recommendations_pkey PRIMARY KEY (id);


--
-- Name: trades_trust_records trades_trust_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trades_trust_records
    ADD CONSTRAINT trades_trust_records_pkey PRIMARY KEY (id);


--
-- Name: translation_cache_content_envelopes translation_cache_content_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_cache_content_envelopes
    ADD CONSTRAINT translation_cache_content_envelopes_pkey PRIMARY KEY (translation_id);


--
-- Name: translation_jobs translation_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_jobs
    ADD CONSTRAINT translation_jobs_pkey PRIMARY KEY (id);


--
-- Name: translation_request_content_envelopes translation_request_content_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_request_content_envelopes
    ADD CONSTRAINT translation_request_content_envelopes_pkey PRIMARY KEY (request_id);


--
-- Name: translation_requests translation_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translation_requests
    ADD CONSTRAINT translation_requests_pkey PRIMARY KEY (id);


--
-- Name: translations translations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.translations
    ADD CONSTRAINT translations_pkey PRIMARY KEY (id);


--
-- Name: treasury_accounts treasury_accounts_entity_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_accounts
    ADD CONSTRAINT treasury_accounts_entity_id_code_key UNIQUE (entity_id, code);


--
-- Name: treasury_accounts treasury_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_accounts
    ADD CONSTRAINT treasury_accounts_pkey PRIMARY KEY (id);


--
-- Name: treasury_entities treasury_entities_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_entities
    ADD CONSTRAINT treasury_entities_code_key UNIQUE (code);


--
-- Name: treasury_entities treasury_entities_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_entities
    ADD CONSTRAINT treasury_entities_pkey PRIMARY KEY (id);


--
-- Name: treasury_journal_entries treasury_journal_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_journal_entries
    ADD CONSTRAINT treasury_journal_entries_pkey PRIMARY KEY (id);


--
-- Name: treasury_periods treasury_periods_entity_id_period_start_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_periods
    ADD CONSTRAINT treasury_periods_entity_id_period_start_key UNIQUE (entity_id, period_start);


--
-- Name: treasury_periods treasury_periods_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_periods
    ADD CONSTRAINT treasury_periods_pkey PRIMARY KEY (id);


--
-- Name: two_factor_audit_log two_factor_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.two_factor_audit_log
    ADD CONSTRAINT two_factor_audit_log_pkey PRIMARY KEY (id);


--
-- Name: ui_locale_keys ui_locale_keys_namespace_key_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ui_locale_keys
    ADD CONSTRAINT ui_locale_keys_namespace_key_unique UNIQUE (namespace, key_path);


--
-- Name: ui_locale_keys ui_locale_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ui_locale_keys
    ADD CONSTRAINT ui_locale_keys_pkey PRIMARY KEY (id);


--
-- Name: tool_rental_terms_acceptance unique_acceptance; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_terms_acceptance
    ADD CONSTRAINT unique_acceptance UNIQUE (booking_id, user_id);


--
-- Name: legal_document_translations unique_doc_language_version; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_translations
    ADD CONSTRAINT unique_doc_language_version UNIQUE (document_id, language_code, version_number);


--
-- Name: legal_notification_tracking unique_notification_per_user; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_notification_tracking
    ADD CONSTRAINT unique_notification_per_user UNIQUE (notification_id, user_id);


--
-- Name: legal_section_translations unique_section_language_version; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_translations
    ADD CONSTRAINT unique_section_language_version UNIQUE (section_id, language_code, version_number);


--
-- Name: legal_document_sections unique_section_per_doc; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_sections
    ADD CONSTRAINT unique_section_per_doc UNIQUE (document_id, section_key);


--
-- Name: legal_section_versions unique_section_version; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_versions
    ADD CONSTRAINT unique_section_version UNIQUE (section_id, version_number);


--
-- Name: message_reactions unique_user_reaction_per_message; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT unique_user_reaction_per_message UNIQUE (message_id, user_id, reaction);


--
-- Name: user_legal_acceptances unique_user_version_acceptance; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legal_acceptances
    ADD CONSTRAINT unique_user_version_acceptance UNIQUE (user_id, document_id, version_number);


--
-- Name: legal_document_versions unique_version_per_doc; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_versions
    ADD CONSTRAINT unique_version_per_doc UNIQUE (document_id, version_number);


--
-- Name: upload_daily_quotas upload_daily_quotas_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.upload_daily_quotas
    ADD CONSTRAINT upload_daily_quotas_pkey PRIMARY KEY (user_key, day);


--
-- Name: entity_ids uq_entity_ids_type_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_ids
    ADD CONSTRAINT uq_entity_ids_type_key UNIQUE (entity_type, entity_key);


--
-- Name: food_card_payment_intents uq_food_card_payment_intents_restaurant_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_card_payment_intents
    ADD CONSTRAINT uq_food_card_payment_intents_restaurant_key UNIQUE (restaurant_id, idempotency_key);


--
-- Name: food_credit_disputes uq_food_credit_disputes_load_request; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_disputes
    ADD CONSTRAINT uq_food_credit_disputes_load_request UNIQUE (load_request_id);


--
-- Name: goals uq_goals_user_title; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.goals
    ADD CONSTRAINT uq_goals_user_title UNIQUE (user_id, title);


--
-- Name: home_tasks uq_home_tasks_user_title_section; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.home_tasks
    ADD CONSTRAINT uq_home_tasks_user_title_section UNIQUE (user_id, title, section);


--
-- Name: media_counter_notices uq_media_counter_notices_post_reference; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_counter_notices
    ADD CONSTRAINT uq_media_counter_notices_post_reference UNIQUE (post_id, reference);


--
-- Name: oxsteed_credit_reserve_policies uq_oxsteed_credit_reserve_policy_partner_currency; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reserve_policies
    ADD CONSTRAINT uq_oxsteed_credit_reserve_policy_partner_currency UNIQUE (partner_id, currency_code);


--
-- Name: oxsteed_credit_settlement_cycles uq_oxsteed_credit_settlement_cycles_type_period; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlement_cycles
    ADD CONSTRAINT uq_oxsteed_credit_settlement_cycles_type_period UNIQUE (cycle_type, period_start);


--
-- Name: oxsteed_credit_settlements uq_oxsteed_credit_settlements_stripe_transfer_id; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlements
    ADD CONSTRAINT uq_oxsteed_credit_settlements_stripe_transfer_id UNIQUE (stripe_transfer_id);


--
-- Name: restaurant_inventory_operation_replays uq_restaurant_inventory_operation_replay; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_operation_replays
    ADD CONSTRAINT uq_restaurant_inventory_operation_replay UNIQUE (restaurant_id, entity_type, client_operation_id);


--
-- Name: restaurant_payout_outbox uq_restaurant_payout_outbox_payout; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_payout_outbox
    ADD CONSTRAINT uq_restaurant_payout_outbox_payout UNIQUE (payout_id);


--
-- Name: restaurant_payouts uq_restaurant_payouts_idempotency; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_payouts
    ADD CONSTRAINT uq_restaurant_payouts_idempotency UNIQUE (restaurant_id, idempotency_key);


--
-- Name: product_reviews uq_reviewer_product; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_reviews
    ADD CONSTRAINT uq_reviewer_product UNIQUE (helper_id, product_id);


--
-- Name: saved_search_alerts uq_saved_search_alert; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_search_alerts
    ADD CONSTRAINT uq_saved_search_alert UNIQUE (saved_search_id, item_type, item_id);


--
-- Name: statement_saved_views uq_statement_saved_views_user_name; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_saved_views
    ADD CONSTRAINT uq_statement_saved_views_user_name UNIQUE (user_id, name);


--
-- Name: store_hubs uq_store_hubs_store; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hubs
    ADD CONSTRAINT uq_store_hubs_store UNIQUE (restaurant_id, location_id);


--
-- Name: user_blocks uq_user_blocks; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT uq_user_blocks UNIQUE (blocker_id, blocked_id);


--
-- Name: user_guide_completions uq_user_guide_completion; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_guide_completions
    ADD CONSTRAINT uq_user_guide_completion UNIQUE (user_id, guide_id);


--
-- Name: admin_user_watchlist uq_watchlist_admin_target; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_watchlist
    ADD CONSTRAINT uq_watchlist_admin_target UNIQUE (admin_id, target_user_id);


--
-- Name: user_blocks user_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_blocks
    ADD CONSTRAINT user_blocks_pkey PRIMARY KEY (id);


--
-- Name: user_consents user_consents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_consents
    ADD CONSTRAINT user_consents_pkey PRIMARY KEY (id);


--
-- Name: user_contact_successor_indexes user_contact_successor_indexes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_contact_successor_indexes
    ADD CONSTRAINT user_contact_successor_indexes_pkey PRIMARY KEY (user_id);


--
-- Name: user_guide_completions user_guide_completions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_guide_completions
    ADD CONSTRAINT user_guide_completions_pkey PRIMARY KEY (id);


--
-- Name: user_home_address_private user_home_address_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_home_address_private
    ADD CONSTRAINT user_home_address_private_pkey PRIMARY KEY (home_id);


--
-- Name: user_homes user_homes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_homes
    ADD CONSTRAINT user_homes_pkey PRIMARY KEY (id);


--
-- Name: user_impersonation_log user_impersonation_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_impersonation_log
    ADD CONSTRAINT user_impersonation_log_pkey PRIMARY KEY (id);


--
-- Name: user_impersonation_log user_impersonation_log_token_jti_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_impersonation_log
    ADD CONSTRAINT user_impersonation_log_token_jti_key UNIQUE (token_jti);


--
-- Name: user_interest_profiles user_interest_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_interest_profiles
    ADD CONSTRAINT user_interest_profiles_pkey PRIMARY KEY (user_id, node_id);


--
-- Name: user_last_login_ip_private user_last_login_ip_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_last_login_ip_private
    ADD CONSTRAINT user_last_login_ip_private_pkey PRIMARY KEY (user_id);


--
-- Name: user_legacy_background_identity user_legacy_background_identity_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legacy_background_identity
    ADD CONSTRAINT user_legacy_background_identity_pkey PRIMARY KEY (user_id);


--
-- Name: user_legal_acceptances_latest user_legal_acceptances_latest_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legal_acceptances_latest
    ADD CONSTRAINT user_legal_acceptances_latest_pkey PRIMARY KEY (user_id, document_id);


--
-- Name: user_legal_acceptances user_legal_acceptances_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_legal_acceptances
    ADD CONSTRAINT user_legal_acceptances_pkey PRIMARY KEY (id);


--
-- Name: user_login_history user_login_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_login_history
    ADD CONSTRAINT user_login_history_pkey PRIMARY KEY (id);


--
-- Name: user_passkey_challenges user_passkey_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_passkey_challenges
    ADD CONSTRAINT user_passkey_challenges_pkey PRIMARY KEY (id);


--
-- Name: user_passkeys user_passkeys_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_passkeys
    ADD CONSTRAINT user_passkeys_pkey PRIMARY KEY (id);


--
-- Name: user_profile_street_private user_profile_street_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_profile_street_private
    ADD CONSTRAINT user_profile_street_private_pkey PRIMARY KEY (user_id);


--
-- Name: user_reports user_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_reports
    ADD CONSTRAINT user_reports_pkey PRIMARY KEY (id);


--
-- Name: user_reputation_scores user_reputation_scores_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_reputation_scores
    ADD CONSTRAINT user_reputation_scores_pkey PRIMARY KEY (id);


--
-- Name: user_reputation_scores user_reputation_scores_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_reputation_scores
    ADD CONSTRAINT user_reputation_scores_user_id_key UNIQUE (user_id);


--
-- Name: user_restrictions user_restrictions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_restrictions
    ADD CONSTRAINT user_restrictions_pkey PRIMARY KEY (id);


--
-- Name: user_skills user_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_skills
    ADD CONSTRAINT user_skills_pkey PRIMARY KEY (id);


--
-- Name: user_skills user_skills_user_id_skill_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_skills
    ADD CONSTRAINT user_skills_user_id_skill_name_key UNIQUE (user_id, skill_name);


--
-- Name: user_tool_favorites user_tool_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_tool_favorites
    ADD CONSTRAINT user_tool_favorites_pkey PRIMARY KEY (id);


--
-- Name: user_tool_favorites user_tool_favorites_user_id_tool_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_tool_favorites
    ADD CONSTRAINT user_tool_favorites_user_id_tool_id_key UNIQUE (user_id, tool_id);


--
-- Name: user_vehicles user_vehicles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_vehicles
    ADD CONSTRAINT user_vehicles_pkey PRIMARY KEY (id);


--
-- Name: user_verification_records user_verification_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_verification_records
    ADD CONSTRAINT user_verification_records_pkey PRIMARY KEY (id);


--
-- Name: user_workspace_contexts user_workspace_contexts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_workspace_contexts
    ADD CONSTRAINT user_workspace_contexts_pkey PRIMARY KEY (user_id, business_id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: users users_username_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_key UNIQUE (username);


--
-- Name: vehicle_plate_successor_indexes vehicle_plate_successor_indexes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.vehicle_plate_successor_indexes
    ADD CONSTRAINT vehicle_plate_successor_indexes_pkey PRIMARY KEY (vehicle_id);


--
-- Name: verification_event_ledger verification_event_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verification_event_ledger
    ADD CONSTRAINT verification_event_ledger_pkey PRIMARY KEY (id);


--
-- Name: verify_adapter_nonces verify_adapter_nonces_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_adapter_nonces
    ADD CONSTRAINT verify_adapter_nonces_pkey PRIMARY KEY (nonce_hash);


--
-- Name: verify_audit_log verify_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_audit_log
    ADD CONSTRAINT verify_audit_log_pkey PRIMARY KEY (id);


--
-- Name: verify_audit_tenant_name_private verify_audit_tenant_name_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_audit_tenant_name_private
    ADD CONSTRAINT verify_audit_tenant_name_private_pkey PRIMARY KEY (audit_id);


--
-- Name: verify_config verify_config_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_config
    ADD CONSTRAINT verify_config_pkey PRIMARY KEY (key);


--
-- Name: verify_consent_receipts verify_consent_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_consent_receipts
    ADD CONSTRAINT verify_consent_receipts_pkey PRIMARY KEY (id);


--
-- Name: verify_credentials verify_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_credentials
    ADD CONSTRAINT verify_credentials_pkey PRIMARY KEY (id);


--
-- Name: verify_deletion_receipts verify_deletion_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_deletion_receipts
    ADD CONSTRAINT verify_deletion_receipts_pkey PRIMARY KEY (id);


--
-- Name: verify_embeddings verify_embeddings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_embeddings
    ADD CONSTRAINT verify_embeddings_pkey PRIMARY KEY (id);


--
-- Name: verify_enrollment_sessions verify_enrollment_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_enrollment_sessions
    ADD CONSTRAINT verify_enrollment_sessions_pkey PRIMARY KEY (id);


--
-- Name: verify_events verify_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_events
    ADD CONSTRAINT verify_events_pkey PRIMARY KEY (id);


--
-- Name: verify_identities verify_identities_oxsteed_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_identities
    ADD CONSTRAINT verify_identities_oxsteed_id_key UNIQUE (oxsteed_id);


--
-- Name: verify_identities verify_identities_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_identities
    ADD CONSTRAINT verify_identities_pkey PRIMARY KEY (id);


--
-- Name: verify_identities verify_identities_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_identities
    ADD CONSTRAINT verify_identities_user_id_key UNIQUE (user_id);


--
-- Name: verify_print_jobs verify_print_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_print_jobs
    ADD CONSTRAINT verify_print_jobs_pkey PRIMARY KEY (id);


--
-- Name: verify_provider_sessions verify_provider_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_provider_sessions
    ADD CONSTRAINT verify_provider_sessions_pkey PRIMARY KEY (id);


--
-- Name: verify_recovery_requests verify_recovery_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_recovery_requests
    ADD CONSTRAINT verify_recovery_requests_pkey PRIMARY KEY (id);


--
-- Name: verify_review_queue verify_review_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_review_queue
    ADD CONSTRAINT verify_review_queue_pkey PRIMARY KEY (id);


--
-- Name: verify_tenant_keys verify_tenant_keys_key_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_tenant_keys
    ADD CONSTRAINT verify_tenant_keys_key_hash_key UNIQUE (key_hash);


--
-- Name: verify_tenant_keys verify_tenant_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_tenant_keys
    ADD CONSTRAINT verify_tenant_keys_pkey PRIMARY KEY (id);


--
-- Name: verify_tenants verify_tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_tenants
    ADD CONSTRAINT verify_tenants_pkey PRIMARY KEY (id);


--
-- Name: verify_tier_events verify_tier_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_tier_events
    ADD CONSTRAINT verify_tier_events_pkey PRIMARY KEY (id);


--
-- Name: verify_trusted_persons verify_trusted_persons_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_trusted_persons
    ADD CONSTRAINT verify_trusted_persons_pkey PRIMARY KEY (identity_id, trusted_user_id);


--
-- Name: verify_webhook_deliveries verify_webhook_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.verify_webhook_deliveries
    ADD CONSTRAINT verify_webhook_deliveries_pkey PRIMARY KEY (id);


--
-- Name: w9_address_private w9_address_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.w9_address_private
    ADD CONSTRAINT w9_address_private_pkey PRIMARY KEY (w9_record_id);


--
-- Name: w9_ip_audit_private w9_ip_audit_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.w9_ip_audit_private
    ADD CONSTRAINT w9_ip_audit_private_pkey PRIMARY KEY (w9_record_id);


--
-- Name: w9_records w9_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.w9_records
    ADD CONSTRAINT w9_records_pkey PRIMARY KEY (id);


--
-- Name: waitlist waitlist_email_zip_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.waitlist
    ADD CONSTRAINT waitlist_email_zip_code_key UNIQUE (email, zip_code);


--
-- Name: waitlist_notifications waitlist_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.waitlist_notifications
    ADD CONSTRAINT waitlist_notifications_pkey PRIMARY KEY (id);


--
-- Name: waitlist waitlist_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.waitlist
    ADD CONSTRAINT waitlist_pkey PRIMARY KEY (id);


--
-- Name: warehouses warehouses_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.warehouses
    ADD CONSTRAINT warehouses_code_key UNIQUE (code);


--
-- Name: warehouses warehouses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.warehouses
    ADD CONSTRAINT warehouses_pkey PRIMARY KEY (id);


--
-- Name: webhook_delivery_log webhook_delivery_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.webhook_delivery_log
    ADD CONSTRAINT webhook_delivery_log_pkey PRIMARY KEY (id);


--
-- Name: webhook_event_receipts webhook_event_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.webhook_event_receipts
    ADD CONSTRAINT webhook_event_receipts_pkey PRIMARY KEY (id);


--
-- Name: webhook_event_receipts webhook_event_receipts_provider_event_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.webhook_event_receipts
    ADD CONSTRAINT webhook_event_receipts_provider_event_id_key UNIQUE (provider, event_id);


--
-- Name: webhook_event_watermarks webhook_event_watermarks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.webhook_event_watermarks
    ADD CONSTRAINT webhook_event_watermarks_pkey PRIMARY KEY (provider, object_type, object_id);


--
-- Name: wholesale_joins wholesale_joins_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wholesale_joins
    ADD CONSTRAINT wholesale_joins_pkey PRIMARY KEY (user_id, listing_id);


--
-- Name: wholesale_listings wholesale_listings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wholesale_listings
    ADD CONSTRAINT wholesale_listings_pkey PRIMARY KEY (id);


--
-- Name: wms_asn_lines wms_asn_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_asn_lines
    ADD CONSTRAINT wms_asn_lines_pkey PRIMARY KEY (asn_id, sku_id);


--
-- Name: wms_asns wms_asns_custody_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_asns
    ADD CONSTRAINT wms_asns_custody_id_code_key UNIQUE (custody_id, code);


--
-- Name: wms_asns wms_asns_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_asns
    ADD CONSTRAINT wms_asns_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_asns wms_asns_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_asns
    ADD CONSTRAINT wms_asns_pkey PRIMARY KEY (id);


--
-- Name: wms_assignments wms_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_assignments
    ADD CONSTRAINT wms_assignments_pkey PRIMARY KEY (custody_id, user_id);


--
-- Name: wms_bins wms_bins_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_bins
    ADD CONSTRAINT wms_bins_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_bins wms_bins_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_bins
    ADD CONSTRAINT wms_bins_pkey PRIMARY KEY (id);


--
-- Name: wms_bins wms_bins_warehouse_id_zone_code_aisle_rack_level_code_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_bins
    ADD CONSTRAINT wms_bins_warehouse_id_zone_code_aisle_rack_level_code_code_key UNIQUE (warehouse_id, zone_code, aisle, rack, level_code, code);


--
-- Name: wms_clients wms_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_clients
    ADD CONSTRAINT wms_clients_pkey PRIMARY KEY (id);


--
-- Name: wms_clients wms_clients_tenant_id_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_clients
    ADD CONSTRAINT wms_clients_tenant_id_business_id_key UNIQUE (tenant_id, business_id);


--
-- Name: wms_clients wms_clients_tenant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_clients
    ADD CONSTRAINT wms_clients_tenant_id_id_key UNIQUE (tenant_id, id);


--
-- Name: wms_connection_items wms_connection_items_connection_id_custody_id_external_item_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_connection_items
    ADD CONSTRAINT wms_connection_items_connection_id_custody_id_external_item_key UNIQUE (connection_id, custody_id, external_item, sku_id);


--
-- Name: wms_connection_items wms_connection_items_connection_id_sku_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_connection_items
    ADD CONSTRAINT wms_connection_items_connection_id_sku_id_key UNIQUE (connection_id, sku_id);


--
-- Name: wms_connection_items wms_connection_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_connection_items
    ADD CONSTRAINT wms_connection_items_pkey PRIMARY KEY (connection_id, external_item);


--
-- Name: wms_connections wms_connections_id_custody_id_provider_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_connections
    ADD CONSTRAINT wms_connections_id_custody_id_provider_key UNIQUE (id, custody_id, provider);


--
-- Name: wms_connections wms_connections_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_connections
    ADD CONSTRAINT wms_connections_pkey PRIMARY KEY (id);


--
-- Name: wms_count_cancellations wms_count_cancellations_count_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_count_cancellations
    ADD CONSTRAINT wms_count_cancellations_count_id_key UNIQUE (count_id);


--
-- Name: wms_count_cancellations wms_count_cancellations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_count_cancellations
    ADD CONSTRAINT wms_count_cancellations_pkey PRIMARY KEY (id);


--
-- Name: wms_counts wms_counts_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_counts
    ADD CONSTRAINT wms_counts_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_counts wms_counts_id_line_id_lpn_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_counts
    ADD CONSTRAINT wms_counts_id_line_id_lpn_id_custody_id_key UNIQUE (id, line_id, lpn_id, custody_id);


--
-- Name: wms_counts wms_counts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_counts
    ADD CONSTRAINT wms_counts_pkey PRIMARY KEY (id);


--
-- Name: wms_custodies wms_custodies_id_tenant_id_client_id_warehouse_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_custodies
    ADD CONSTRAINT wms_custodies_id_tenant_id_client_id_warehouse_id_key UNIQUE (id, tenant_id, client_id, warehouse_id);


--
-- Name: wms_custodies wms_custodies_id_warehouse_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_custodies
    ADD CONSTRAINT wms_custodies_id_warehouse_id_key UNIQUE (id, warehouse_id);


--
-- Name: wms_custodies wms_custodies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_custodies
    ADD CONSTRAINT wms_custodies_pkey PRIMARY KEY (id);


--
-- Name: wms_custodies wms_custodies_warehouse_id_client_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_custodies
    ADD CONSTRAINT wms_custodies_warehouse_id_client_id_key UNIQUE (warehouse_id, client_id);


--
-- Name: wms_dispatch_grants wms_dispatch_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_dispatch_grants
    ADD CONSTRAINT wms_dispatch_grants_pkey PRIMARY KEY (custody_id, user_id);


--
-- Name: wms_inbound_windows wms_inbound_windows_custody_id_asn_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_inbound_windows
    ADD CONSTRAINT wms_inbound_windows_custody_id_asn_id_key UNIQUE (custody_id, asn_id);


--
-- Name: wms_inbound_windows wms_inbound_windows_custody_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_inbound_windows
    ADD CONSTRAINT wms_inbound_windows_custody_id_request_id_key UNIQUE (custody_id, request_id);


--
-- Name: wms_inbound_windows wms_inbound_windows_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_inbound_windows
    ADD CONSTRAINT wms_inbound_windows_pkey PRIMARY KEY (id);


--
-- Name: wms_integration_documents wms_integration_documents_connection_id_body_digest_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_documents
    ADD CONSTRAINT wms_integration_documents_connection_id_body_digest_key UNIQUE (connection_id, body_digest);


--
-- Name: wms_integration_documents wms_integration_documents_connection_id_interchange_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_documents
    ADD CONSTRAINT wms_integration_documents_connection_id_interchange_key UNIQUE (connection_id, interchange);


--
-- Name: wms_integration_documents wms_integration_documents_connection_id_kind_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_documents
    ADD CONSTRAINT wms_integration_documents_connection_id_kind_reference_key UNIQUE (connection_id, kind, reference);


--
-- Name: wms_integration_documents wms_integration_documents_id_connection_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_documents
    ADD CONSTRAINT wms_integration_documents_id_connection_id_custody_id_key UNIQUE (id, connection_id, custody_id);


--
-- Name: wms_integration_documents wms_integration_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_documents
    ADD CONSTRAINT wms_integration_documents_pkey PRIMARY KEY (id);


--
-- Name: wms_integration_exports wms_integration_exports_connection_id_source_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_exports
    ADD CONSTRAINT wms_integration_exports_connection_id_source_id_key UNIQUE (connection_id, source_id);


--
-- Name: wms_integration_exports wms_integration_exports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_exports
    ADD CONSTRAINT wms_integration_exports_pkey PRIMARY KEY (id);


--
-- Name: wms_integration_exports wms_integration_exports_seq_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_exports
    ADD CONSTRAINT wms_integration_exports_seq_key UNIQUE (seq);


--
-- Name: wms_integration_lines wms_integration_lines_document_id_sku_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_lines
    ADD CONSTRAINT wms_integration_lines_document_id_sku_id_key UNIQUE (document_id, sku_id);


--
-- Name: wms_integration_lines wms_integration_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_lines
    ADD CONSTRAINT wms_integration_lines_pkey PRIMARY KEY (document_id, line_no);


--
-- Name: wms_integration_receipts wms_integration_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_integration_receipts
    ADD CONSTRAINT wms_integration_receipts_pkey PRIMARY KEY (connection_id, delivery_id);


--
-- Name: wms_items wms_items_id_tenant_id_client_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_items
    ADD CONSTRAINT wms_items_id_tenant_id_client_id_key UNIQUE (id, tenant_id, client_id);


--
-- Name: wms_items wms_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_items
    ADD CONSTRAINT wms_items_pkey PRIMARY KEY (id);


--
-- Name: wms_items wms_items_tenant_id_client_id_barcode_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_items
    ADD CONSTRAINT wms_items_tenant_id_client_id_barcode_key UNIQUE (tenant_id, client_id, barcode);


--
-- Name: wms_items wms_items_tenant_id_client_id_sku_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_items
    ADD CONSTRAINT wms_items_tenant_id_client_id_sku_key UNIQUE (tenant_id, client_id, sku);


--
-- Name: wms_items wms_items_tenant_id_client_id_variant_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_items
    ADD CONSTRAINT wms_items_tenant_id_client_id_variant_id_key UNIQUE (tenant_id, client_id, variant_id);


--
-- Name: wms_lpns wms_lpns_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_lpns
    ADD CONSTRAINT wms_lpns_code_key UNIQUE (code);


--
-- Name: wms_lpns wms_lpns_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_lpns
    ADD CONSTRAINT wms_lpns_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_lpns wms_lpns_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_lpns
    ADD CONSTRAINT wms_lpns_pkey PRIMARY KEY (id);


--
-- Name: wms_movements wms_movements_count_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_count_id_key UNIQUE (count_id);


--
-- Name: wms_movements wms_movements_id_custody_id_lpn_id_kind_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_id_custody_id_lpn_id_kind_key UNIQUE (id, custody_id, lpn_id, kind);


--
-- Name: wms_movements wms_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_pkey PRIMARY KEY (id);


--
-- Name: wms_movements wms_movements_reservation_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_reservation_id_key UNIQUE (reservation_id);


--
-- Name: wms_movements wms_movements_seq_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_movements
    ADD CONSTRAINT wms_movements_seq_key UNIQUE (seq);


--
-- Name: wms_observations wms_observations_count_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_observations
    ADD CONSTRAINT wms_observations_count_id_key UNIQUE (count_id);


--
-- Name: wms_observations wms_observations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_observations
    ADD CONSTRAINT wms_observations_pkey PRIMARY KEY (id);


--
-- Name: wms_operations wms_operations_custody_id_receipt_ref_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_operations
    ADD CONSTRAINT wms_operations_custody_id_receipt_ref_key UNIQUE (custody_id, receipt_ref);


--
-- Name: wms_operations wms_operations_custody_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_operations
    ADD CONSTRAINT wms_operations_custody_id_request_id_key UNIQUE (custody_id, request_id);


--
-- Name: wms_operations wms_operations_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_operations
    ADD CONSTRAINT wms_operations_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_operations wms_operations_id_custody_id_kind_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_operations
    ADD CONSTRAINT wms_operations_id_custody_id_kind_key UNIQUE (id, custody_id, kind);


--
-- Name: wms_operations wms_operations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_operations
    ADD CONSTRAINT wms_operations_pkey PRIMARY KEY (id);


--
-- Name: wms_out_lines wms_out_lines_id_order_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_lines
    ADD CONSTRAINT wms_out_lines_id_order_id_custody_id_key UNIQUE (id, order_id, custody_id);


--
-- Name: wms_out_lines wms_out_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_lines
    ADD CONSTRAINT wms_out_lines_pkey PRIMARY KEY (id);


--
-- Name: wms_out_orders wms_out_orders_custody_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_orders
    ADD CONSTRAINT wms_out_orders_custody_id_code_key UNIQUE (custody_id, code);


--
-- Name: wms_out_orders wms_out_orders_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_orders
    ADD CONSTRAINT wms_out_orders_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_out_orders wms_out_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_orders
    ADD CONSTRAINT wms_out_orders_pkey PRIMARY KEY (id);


--
-- Name: wms_out_steps wms_out_steps_custody_id_package_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_steps
    ADD CONSTRAINT wms_out_steps_custody_id_package_code_key UNIQUE (custody_id, package_code);


--
-- Name: wms_out_steps wms_out_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_out_steps
    ADD CONSTRAINT wms_out_steps_pkey PRIMARY KEY (order_id, phase);


--
-- Name: wms_outbox wms_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_outbox
    ADD CONSTRAINT wms_outbox_pkey PRIMARY KEY (event_id);


--
-- Name: wms_pick_tasks wms_pick_tasks_id_custody_id_lpn_id_receipt_line_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_pick_tasks
    ADD CONSTRAINT wms_pick_tasks_id_custody_id_lpn_id_receipt_line_key UNIQUE (id, custody_id, lpn_id, receipt_line);


--
-- Name: wms_pick_tasks wms_pick_tasks_order_line_receipt_line_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_pick_tasks
    ADD CONSTRAINT wms_pick_tasks_order_line_receipt_line_key UNIQUE (order_line, receipt_line);


--
-- Name: wms_pick_tasks wms_pick_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_pick_tasks
    ADD CONSTRAINT wms_pick_tasks_pkey PRIMARY KEY (id);


--
-- Name: wms_policies wms_policies_operation_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_policies
    ADD CONSTRAINT wms_policies_operation_id_key UNIQUE (operation_id);


--
-- Name: wms_policies wms_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_policies
    ADD CONSTRAINT wms_policies_pkey PRIMARY KEY (custody_id, version);


--
-- Name: wms_portal_grants wms_portal_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_portal_grants
    ADD CONSTRAINT wms_portal_grants_pkey PRIMARY KEY (custody_id, user_id);


--
-- Name: wms_rate_cards wms_rate_cards_custody_id_approval_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_cards
    ADD CONSTRAINT wms_rate_cards_custody_id_approval_id_key UNIQUE (custody_id, approval_id);


--
-- Name: wms_rate_cards wms_rate_cards_custody_id_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_cards
    ADD CONSTRAINT wms_rate_cards_custody_id_version_key UNIQUE (custody_id, version);


--
-- Name: wms_rate_cards wms_rate_cards_draft_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_cards
    ADD CONSTRAINT wms_rate_cards_draft_id_custody_id_key UNIQUE (draft_id, custody_id);


--
-- Name: wms_rate_cards wms_rate_cards_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_cards
    ADD CONSTRAINT wms_rate_cards_pkey PRIMARY KEY (draft_id);


--
-- Name: wms_rate_drafts wms_rate_drafts_custody_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_drafts
    ADD CONSTRAINT wms_rate_drafts_custody_id_request_id_key UNIQUE (custody_id, request_id);


--
-- Name: wms_rate_drafts wms_rate_drafts_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_drafts
    ADD CONSTRAINT wms_rate_drafts_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_rate_drafts wms_rate_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_drafts
    ADD CONSTRAINT wms_rate_drafts_pkey PRIMARY KEY (id);


--
-- Name: wms_rate_reviewers wms_rate_reviewers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_rate_reviewers
    ADD CONSTRAINT wms_rate_reviewers_pkey PRIMARY KEY (custody_id, user_id);


--
-- Name: wms_receipt_lines wms_receipt_lines_id_lpn_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_receipt_lines
    ADD CONSTRAINT wms_receipt_lines_id_lpn_id_custody_id_key UNIQUE (id, lpn_id, custody_id);


--
-- Name: wms_receipt_lines wms_receipt_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_receipt_lines
    ADD CONSTRAINT wms_receipt_lines_pkey PRIMARY KEY (id);


--
-- Name: wms_receipt_lines wms_receipt_lines_tenant_id_client_id_serial_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_receipt_lines
    ADD CONSTRAINT wms_receipt_lines_tenant_id_client_id_serial_key UNIQUE (tenant_id, client_id, serial);


--
-- Name: wms_reconciliations wms_reconciliations_asn_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_reconciliations
    ADD CONSTRAINT wms_reconciliations_asn_id_key UNIQUE (asn_id);


--
-- Name: wms_reconciliations wms_reconciliations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_reconciliations
    ADD CONSTRAINT wms_reconciliations_pkey PRIMARY KEY (id);


--
-- Name: wms_skus wms_skus_custody_id_item_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_skus
    ADD CONSTRAINT wms_skus_custody_id_item_id_key UNIQUE (custody_id, item_id);


--
-- Name: wms_skus wms_skus_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_skus
    ADD CONSTRAINT wms_skus_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_skus wms_skus_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_skus
    ADD CONSTRAINT wms_skus_pkey PRIMARY KEY (id);


--
-- Name: wms_storage_contents wms_storage_contents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_storage_contents
    ADD CONSTRAINT wms_storage_contents_pkey PRIMARY KEY (custody_id, storage_day, lpn_id, line_id);


--
-- Name: wms_storage_days wms_storage_days_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_storage_days
    ADD CONSTRAINT wms_storage_days_pkey PRIMARY KEY (custody_id, storage_day);


--
-- Name: wms_tenants wms_tenants_operator_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_tenants
    ADD CONSTRAINT wms_tenants_operator_business_id_key UNIQUE (operator_business_id);


--
-- Name: wms_tenants wms_tenants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_tenants
    ADD CONSTRAINT wms_tenants_pkey PRIMARY KEY (id);


--
-- Name: wms_unbilled wms_unbilled_custody_id_storage_day_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_unbilled
    ADD CONSTRAINT wms_unbilled_custody_id_storage_day_key UNIQUE (custody_id, storage_day);


--
-- Name: wms_unbilled wms_unbilled_event_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_unbilled
    ADD CONSTRAINT wms_unbilled_event_id_key UNIQUE (event_id);


--
-- Name: wms_unbilled wms_unbilled_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_unbilled
    ADD CONSTRAINT wms_unbilled_pkey PRIMARY KEY (id);


--
-- Name: wms_unbilled wms_unbilled_seq_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_unbilled
    ADD CONSTRAINT wms_unbilled_seq_key UNIQUE (seq);


--
-- Name: wms_uoms wms_uoms_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_uoms
    ADD CONSTRAINT wms_uoms_pkey PRIMARY KEY (item_id, tenant_id, client_id, code);


--
-- Name: wms_waves wms_waves_custody_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_waves
    ADD CONSTRAINT wms_waves_custody_id_code_key UNIQUE (custody_id, code);


--
-- Name: wms_waves wms_waves_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_waves
    ADD CONSTRAINT wms_waves_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_waves wms_waves_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_waves
    ADD CONSTRAINT wms_waves_pkey PRIMARY KEY (id);


--
-- Name: wms_zones wms_zones_custody_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_zones
    ADD CONSTRAINT wms_zones_custody_id_code_key UNIQUE (custody_id, code);


--
-- Name: wms_zones wms_zones_id_custody_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_zones
    ADD CONSTRAINT wms_zones_id_custody_id_code_key UNIQUE (id, custody_id, code);


--
-- Name: wms_zones wms_zones_id_custody_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_zones
    ADD CONSTRAINT wms_zones_id_custody_id_key UNIQUE (id, custody_id);


--
-- Name: wms_zones wms_zones_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wms_zones
    ADD CONSTRAINT wms_zones_pkey PRIMARY KEY (id);


--
-- Name: work_agreement_change_orders work_agreement_change_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_change_orders
    ADD CONSTRAINT work_agreement_change_orders_pkey PRIMARY KEY (id);


--
-- Name: work_agreement_documents work_agreement_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_documents
    ADD CONSTRAINT work_agreement_documents_pkey PRIMARY KEY (id);


--
-- Name: work_agreement_evidence work_agreement_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_evidence
    ADD CONSTRAINT work_agreement_evidence_pkey PRIMARY KEY (id);


--
-- Name: work_agreement_signatures work_agreement_signatures_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_signatures
    ADD CONSTRAINT work_agreement_signatures_pkey PRIMARY KEY (id);


--
-- Name: work_agreement_signatures work_agreement_signatures_version_id_signer_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_signatures
    ADD CONSTRAINT work_agreement_signatures_version_id_signer_id_key UNIQUE (version_id, signer_id);


--
-- Name: work_agreement_versions work_agreement_versions_agreement_id_version_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_versions
    ADD CONSTRAINT work_agreement_versions_agreement_id_version_number_key UNIQUE (agreement_id, version_number);


--
-- Name: work_agreement_versions work_agreement_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_versions
    ADD CONSTRAINT work_agreement_versions_pkey PRIMARY KEY (id);


--
-- Name: work_agreement_warranty_claims work_agreement_warranty_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreement_warranty_claims
    ADD CONSTRAINT work_agreement_warranty_claims_pkey PRIMARY KEY (id);


--
-- Name: work_agreements work_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.work_agreements
    ADD CONSTRAINT work_agreements_pkey PRIMARY KEY (id);


--
-- Name: writing_assistant_preferences writing_assistant_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_assistant_preferences
    ADD CONSTRAINT writing_assistant_preferences_pkey PRIMARY KEY (user_id);


--
-- Name: writing_assistant_settings writing_assistant_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_assistant_settings
    ADD CONSTRAINT writing_assistant_settings_pkey PRIMARY KEY (id);


--
-- Name: writing_assistant_usage writing_assistant_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_assistant_usage
    ADD CONSTRAINT writing_assistant_usage_pkey PRIMARY KEY (id);


--
-- Name: writing_style_guides writing_style_guides_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_style_guides
    ADD CONSTRAINT writing_style_guides_pkey PRIMARY KEY (id);


--
-- Name: access_decision_quality_samples_capability_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_decision_quality_samples_capability_idx ON public.access_decision_quality_samples USING btree (capability, period_start, sampled_at);


--
-- Name: access_decision_quality_samples_run_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_decision_quality_samples_run_idx ON public.access_decision_quality_samples USING btree (run_id, sampled_at);


--
-- Name: access_grant_change_followups_pending_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_grant_change_followups_pending_idx ON public.access_grant_change_followups USING btree (status, created_at DESC, id DESC) WHERE ((status)::text = 'pending'::text);


--
-- Name: access_grant_changes_grant_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_grant_changes_grant_idx ON public.access_grant_changes USING btree (grant_id, created_at DESC, id DESC);


--
-- Name: access_grant_changes_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_grant_changes_user_idx ON public.access_grant_changes USING btree (user_id, created_at DESC, id DESC);


--
-- Name: access_grants_active_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_grants_active_idx ON public.access_grants USING btree (user_id) WHERE ((status)::text = 'active'::text);


--
-- Name: access_information_requests_one_open_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX access_information_requests_one_open_idx ON public.access_information_requests USING btree (request_id) WHERE ((status)::text = 'open'::text);


--
-- Name: access_information_requests_request_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_information_requests_request_idx ON public.access_information_requests USING btree (request_id, round DESC);


--
-- Name: access_outbox_pending_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_outbox_pending_idx ON public.access_outbox USING btree (next_attempt_at, id) WHERE ((status)::text = 'pending'::text);


--
-- Name: access_policy_rollback_plans_capability_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_policy_rollback_plans_capability_idx ON public.access_policy_rollback_plans USING btree (capability, planned_at DESC, id DESC);


--
-- Name: access_policy_versions_capability_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_policy_versions_capability_idx ON public.access_policy_versions USING btree (capability, recorded_at DESC, id DESC);


--
-- Name: access_request_attachment_shadow_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX access_request_attachment_shadow_key_idx ON public.access_request_attachments USING btree (encrypted_storage_key) WHERE (encrypted_storage_key IS NOT NULL);


--
-- Name: access_request_attachments_request_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_request_attachments_request_idx ON public.access_request_attachments USING btree (request_id, created_at);


--
-- Name: access_requests_applicant_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_requests_applicant_idx ON public.access_requests USING btree (applicant_id, created_at DESC, id DESC);


--
-- Name: access_requests_assigned_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_requests_assigned_idx ON public.access_requests USING btree (assigned_reviewer_id) WHERE ((status)::text = ANY ((ARRAY['submitted'::character varying, 'in_review'::character varying, 'needs_information'::character varying])::text[]));


--
-- Name: access_requests_duplicate_of_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_requests_duplicate_of_idx ON public.access_requests USING btree (duplicate_of_id) WHERE (duplicate_of_id IS NOT NULL);


--
-- Name: access_requests_one_open_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX access_requests_one_open_idx ON public.access_requests USING btree (applicant_id, capability, subject_key) WHERE ((status)::text = ANY ((ARRAY['draft'::character varying, 'submitted'::character varying, 'in_review'::character varying, 'needs_information'::character varying])::text[]));


--
-- Name: access_requests_queue_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_requests_queue_idx ON public.access_requests USING btree (status, capability, submitted_at, id) WHERE ((status)::text = ANY ((ARRAY['submitted'::character varying, 'in_review'::character varying, 'needs_information'::character varying])::text[]));


--
-- Name: access_requests_reapply_after_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_requests_reapply_after_idx ON public.access_requests USING btree (applicant_id, reapply_after) WHERE (reapply_after IS NOT NULL);


--
-- Name: access_signup_intents_pending_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX access_signup_intents_pending_idx ON public.access_signup_intents USING btree (user_id) WHERE (consumed_at IS NULL);


--
-- Name: admin_account_requests_one_pending_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX admin_account_requests_one_pending_idx ON public.admin_account_requests USING btree (action_type, COALESCE((payload ->> 'email'::text), (payload ->> 'user_id'::text))) WHERE (status = 'pending'::text);


--
-- Name: admin_account_requests_pending_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX admin_account_requests_pending_idx ON public.admin_account_requests USING btree (status, requested_at DESC) WHERE (status = 'pending'::text);


--
-- Name: admin_customer_alert_rules_global_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX admin_customer_alert_rules_global_unique ON public.admin_customer_alert_rules USING btree (admin_id, source) WHERE (customer_id IS NULL);


--
-- Name: affiliate_clicks_order_link_uniq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX affiliate_clicks_order_link_uniq ON public.affiliate_clicks USING btree (converted_to_order_id, affiliate_link_id) WHERE (converted_to_order_id IS NOT NULL);


--
-- Name: affiliate_commissions_order_product_uniq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX affiliate_commissions_order_product_uniq ON public.affiliate_commissions USING btree (order_id, product_id) WHERE (((status)::text <> 'void'::text) AND (legacy_duplicate = false));


--
-- Name: affiliate_referral_correction_requests_one_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX affiliate_referral_correction_requests_one_pending ON public.affiliate_referral_correction_requests USING btree (attribution_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: affiliate_statement_disputes_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX affiliate_statement_disputes_one_open ON public.affiliate_statement_disputes USING btree (payout_id) WHERE ((status)::text = 'open'::text);


--
-- Name: affiliate_supplier_order_delays_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX affiliate_supplier_order_delays_one_open ON public.affiliate_supplier_order_delays USING btree (order_id, affiliate_program_id) WHERE ((status)::text = 'open'::text);


--
-- Name: affiliate_supplier_order_escalations_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX affiliate_supplier_order_escalations_one_open ON public.affiliate_supplier_order_escalations USING btree (order_id, affiliate_program_id) WHERE ((status)::text = 'open'::text);


--
-- Name: amazon_campaign_results_campaign_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX amazon_campaign_results_campaign_idx ON public.amazon_campaign_results USING btree (campaign_id);


--
-- Name: amazon_offer_items_refresh_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX amazon_offer_items_refresh_idx ON public.amazon_offer_items USING btree (last_refreshed_at NULLS FIRST);


--
-- Name: business_appointment_checklist_items_appt; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_appointment_checklist_items_appt ON public.business_appointment_checklist_items USING btree (appointment_id, "position");


--
-- Name: business_appointment_crew_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_appointment_crew_user ON public.business_appointment_crew USING btree (user_id);


--
-- Name: business_appointment_materials_appt; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_appointment_materials_appt ON public.business_appointment_materials USING btree (appointment_id);


--
-- Name: business_appointment_progress_appt; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_appointment_progress_appt ON public.business_appointment_progress USING btree (appointment_id, created_at DESC);


--
-- Name: business_appt_assign_events_appt; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_appt_assign_events_appt ON public.business_appointment_assignment_events USING btree (appointment_id, id);


--
-- Name: business_appt_assign_events_biz; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_appt_assign_events_biz ON public.business_appointment_assignment_events USING btree (business_id, id DESC);


--
-- Name: business_crews_name_uq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_crews_name_uq ON public.business_crews USING btree (business_id, lower(name)) WHERE is_active;


--
-- Name: business_deputies_biz; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_deputies_biz ON public.business_deputies USING btree (business_id, ends_at DESC);


--
-- Name: business_expense_categories_name_uq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_expense_categories_name_uq ON public.business_expense_categories USING btree (business_id, lower(name));


--
-- Name: business_handoff_ack_uq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_handoff_ack_uq ON public.business_handoff_acknowledgments USING btree (user_id, COALESCE((appointment_id)::text, ''::text), COALESCE(handover_id, (0)::bigint));


--
-- Name: business_launch_attachments_request_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_launch_attachments_request_idx ON public.business_launch_attachments USING btree (request_id, created_at DESC, id DESC) WHERE (deleted_at IS NULL);


--
-- Name: business_listing_claims_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_listing_claims_one_open ON public.business_listing_claims USING btree (prospect_id, business_id) WHERE (status = 'pending'::text);


--
-- Name: business_listing_claims_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_listing_claims_queue ON public.business_listing_claims USING btree (status, created_at);


--
-- Name: business_location_checklist_items_loc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_location_checklist_items_loc ON public.business_location_checklist_items USING btree (location_id);


--
-- Name: business_members_access_expiry_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_members_access_expiry_idx ON public.business_members USING btree (member_id, access_valid_until) WHERE (((status)::text = 'active'::text) AND (access_valid_until IS NOT NULL));


--
-- Name: business_note_mentions_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_note_mentions_user ON public.business_note_mentions USING btree (user_id, business_id) WHERE (read_at IS NULL);


--
-- Name: business_ownership_transfers_open_uq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_ownership_transfers_open_uq ON public.business_ownership_transfers USING btree (business_id) WHERE (status = ANY (ARRAY['pending'::text, 'awaiting_admin'::text]));


--
-- Name: business_payout_deposits_biz; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_payout_deposits_biz ON public.business_payout_deposits USING btree (business_id, deposited_on DESC);


--
-- Name: business_permission_requests_open_uq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_permission_requests_open_uq ON public.business_permission_requests USING btree (membership_id, permission_code) WHERE (status = 'pending'::text);


--
-- Name: business_quote_templates_scope_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_quote_templates_scope_idx ON public.business_quote_templates USING btree (business_id);


--
-- Name: business_role_templates_scope_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_role_templates_scope_idx ON public.business_role_templates USING btree (business_id);


--
-- Name: business_service_issues_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_service_issues_one_open ON public.business_service_issues USING btree (appointment_id, reporter_id) WHERE (status = ANY (ARRAY['open'::text, 'in_review'::text]));


--
-- Name: business_service_issues_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_service_issues_queue ON public.business_service_issues USING btree (business_id, status, created_at);


--
-- Name: business_service_locations_name_uq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_service_locations_name_uq ON public.business_service_locations USING btree (business_id, lower(name)) WHERE (status <> 'closed'::text);


--
-- Name: business_service_offering_history_service; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_service_offering_history_service ON public.business_service_offering_history USING btree (service_id, id DESC);


--
-- Name: business_shift_coverage_open_uq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_shift_coverage_open_uq ON public.business_shift_coverage_requests USING btree (shift_id) WHERE (status = ANY (ARRAY['open'::text, 'claimed'::text]));


--
-- Name: business_shift_handovers_to; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_shift_handovers_to ON public.business_shift_handovers USING btree (business_id, to_user_id, created_at DESC);


--
-- Name: business_staff_schedule_changes_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_staff_schedule_changes_business ON public.business_staff_schedule_changes USING btree (business_id, created_at DESC);


--
-- Name: business_team_documents_scope_version_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX business_team_documents_scope_version_idx ON public.business_team_documents USING btree (business_id, kind, version, COALESCE(job_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(assignee_id, '00000000-0000-0000-0000-000000000000'::uuid));


--
-- Name: business_team_tasks_due_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_team_tasks_due_idx ON public.business_team_tasks USING btree (business_id, assignee_id, due_at) WHERE (status = 'open'::text);


--
-- Name: business_team_tasks_due_notice_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_team_tasks_due_notice_idx ON public.business_team_tasks USING btree (due_at) WHERE ((status = 'open'::text) AND (due_notified_at IS NULL));


--
-- Name: business_team_tasks_job_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_team_tasks_job_id_idx ON public.business_team_tasks USING btree (business_id, job_id);


--
-- Name: business_time_entries_user_date_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_time_entries_user_date_idx ON public.business_time_entries USING btree (business_id, user_id, entry_date DESC, id DESC);


--
-- Name: business_work_exceptions_biz; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_work_exceptions_biz ON public.business_work_exceptions USING btree (business_id, status, created_at DESC);


--
-- Name: business_work_exceptions_conversation_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX business_work_exceptions_conversation_idx ON public.business_work_exceptions USING btree (conversation_id);


--
-- Name: campaign_analytics_click_attribution; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX campaign_analytics_click_attribution ON public.campaign_analytics_events USING btree (campaign_id, actor_key, occurred_at) WHERE (event_type = 'click'::text);


--
-- Name: campaign_analytics_events_dedupe_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX campaign_analytics_events_dedupe_key ON public.campaign_analytics_events USING btree (dedupe_key) WHERE (dedupe_key IS NOT NULL);


--
-- Name: ccpa_erasure_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX ccpa_erasure_pending ON public.ccpa_erasure_jobs USING btree (next_attempt_at) WHERE (status = ANY (ARRAY['pending'::text, 'processing'::text]));


--
-- Name: chat_payment_requests_tip_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX chat_payment_requests_tip_idx ON public.chat_payment_requests USING btree (conversation_id, request_type, status) WHERE (request_type = 'tip'::text);


--
-- Name: classification_review_queue_entity_type_entity_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX classification_review_queue_entity_type_entity_id_idx ON public.classification_review_queue USING btree (entity_type, entity_id) WHERE (status = 'pending'::text);


--
-- Name: classification_review_queue_status_created_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX classification_review_queue_status_created_idx ON public.classification_review_queue USING btree (status, created_at, id);


--
-- Name: clinic_dispenses_operation_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_dispenses_operation_key ON public.clinic_dispenses USING btree (clinic_id, operation_id) WHERE (operation_id IS NOT NULL);


--
-- Name: clinic_payments_operation_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_payments_operation_key ON public.clinic_payments USING btree (clinic_id, operation_id) WHERE (operation_id IS NOT NULL);


--
-- Name: clinic_scope_appointments_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_appointments_key ON public.clinic_appointments USING btree (clinic_id, patient_id, id);


--
-- Name: clinic_scope_dispenses_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_dispenses_key ON public.clinic_dispenses USING btree (clinic_id, id);


--
-- Name: clinic_scope_invoices_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_invoices_key ON public.clinic_invoices USING btree (clinic_id, id);


--
-- Name: clinic_scope_lab_orders_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_lab_orders_key ON public.clinic_lab_orders USING btree (clinic_id, id);


--
-- Name: clinic_scope_lab_tests_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_lab_tests_key ON public.clinic_lab_tests USING btree (clinic_id, id);


--
-- Name: clinic_scope_medications_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_medications_key ON public.clinic_medications USING btree (clinic_id, id);


--
-- Name: clinic_scope_patients_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_patients_key ON public.clinic_patients USING btree (clinic_id, id);


--
-- Name: clinic_scope_prescriptions_patient_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_prescriptions_patient_key ON public.clinic_prescriptions USING btree (clinic_id, patient_id, id);


--
-- Name: clinic_scope_stock_lots_medication_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_stock_lots_medication_key ON public.clinic_stock_lots USING btree (clinic_id, medication_id, id);


--
-- Name: clinic_scope_visits_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX clinic_scope_visits_key ON public.clinic_visits USING btree (clinic_id, patient_id, id);


--
-- Name: consulting_consultant_payouts_consultant_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX consulting_consultant_payouts_consultant_idx ON public.consulting_consultant_payouts USING btree (consultant_user_id, created_at DESC);


--
-- Name: consulting_consultant_payouts_idempotency_uidx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX consulting_consultant_payouts_idempotency_uidx ON public.consulting_consultant_payouts USING btree (idempotency_key);


--
-- Name: consulting_consultant_payouts_request_uidx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX consulting_consultant_payouts_request_uidx ON public.consulting_consultant_payouts USING btree (consulting_request_id);


--
-- Name: consulting_consultant_payouts_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX consulting_consultant_payouts_status_idx ON public.consulting_consultant_payouts USING btree (status, last_attempted_at);


--
-- Name: consulting_requests_access_request_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX consulting_requests_access_request_idx ON public.consulting_requests USING btree (access_request_id, created_at DESC, id DESC) WHERE (access_request_id IS NOT NULL);


--
-- Name: consulting_session_payout_payments_payment_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX consulting_session_payout_payments_payment_idx ON public.consulting_session_payout_payments USING btree (consulting_payment_id);


--
-- Name: consulting_session_payouts_consultant_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX consulting_session_payouts_consultant_idx ON public.consulting_session_payouts USING btree (consultant_user_id, created_at DESC);


--
-- Name: consulting_session_payouts_initial_session_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX consulting_session_payouts_initial_session_idx ON public.consulting_session_payouts USING btree (session_id) WHERE ((payout_kind)::text = 'initial'::text);


--
-- Name: consulting_session_payouts_refund_review_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX consulting_session_payouts_refund_review_idx ON public.consulting_session_payouts USING btree (refund_review_required_at) WHERE (refund_review_required_at IS NOT NULL);


--
-- Name: consulting_session_payouts_session_created_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX consulting_session_payouts_session_created_idx ON public.consulting_session_payouts USING btree (session_id, created_at DESC);


--
-- Name: consulting_session_payouts_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX consulting_session_payouts_status_idx ON public.consulting_session_payouts USING btree (status, created_at DESC);


--
-- Name: conversation_translate_prefs_conversation_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX conversation_translate_prefs_conversation_idx ON public.conversation_translate_prefs USING btree (conversation_id);


--
-- Name: credit_dispute_evidence_encrypted_storage_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX credit_dispute_evidence_encrypted_storage_key_idx ON public.oxsteed_credit_dispute_evidence USING btree (encrypted_storage_key) WHERE (encrypted_storage_key IS NOT NULL);


--
-- Name: credit_statement_documents_customer_archive; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX credit_statement_documents_customer_archive ON public.credit_statement_documents USING btree (customer_id, product, period_to DESC);


--
-- Name: customer_anomalies_customer_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_anomalies_customer_idx ON public.customer_anomalies USING btree (customer_id, last_detected_at DESC);


--
-- Name: customer_anomalies_live_bundle; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX customer_anomalies_live_bundle ON public.customer_anomalies USING btree (customer_id, kind) WHERE ((status)::text = ANY ((ARRAY['open'::character varying, 'snoozed'::character varying])::text[]));


--
-- Name: customer_anomalies_queue_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_anomalies_queue_idx ON public.customer_anomalies USING btree (status, last_detected_at DESC);


--
-- Name: customer_anomalies_snooze_due_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_anomalies_snooze_due_idx ON public.customer_anomalies USING btree (snoozed_until) WHERE ((status)::text = 'snoozed'::text);


--
-- Name: customer_event_inbox_order_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_event_inbox_order_idx ON public.customer_event_inbox USING btree (id);


--
-- Name: customer_events_chain_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_events_chain_idx ON public.customer_events USING btree (customer_id, id DESC);


--
-- Name: customer_events_customer_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_events_customer_idx ON public.customer_events USING btree (customer_id, occurred_at DESC, id DESC);


--
-- Name: customer_events_entity_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_events_entity_idx ON public.customer_events USING btree (customer_id, entity_type, entity_id, occurred_at, id);


--
-- Name: customer_health_scores_risk_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_health_scores_risk_idx ON public.customer_health_scores USING btree (payment_band, churn_band, computed_at DESC);


--
-- Name: customer_identity_signals_value_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_identity_signals_value_idx ON public.customer_identity_signals USING btree (kind, value_hash);


--
-- Name: customer_lifecycle_cohort_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_lifecycle_cohort_idx ON public.customer_lifecycle USING btree (country, cohort_month, stage);


--
-- Name: customer_lifecycle_stale_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_lifecycle_stale_idx ON public.customer_lifecycle USING btree (computed_at);


--
-- Name: customer_link_reviews_active_pair; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX customer_link_reviews_active_pair ON public.customer_link_reviews USING btree (user_a, user_b) WHERE ((status)::text = ANY ((ARRAY['in_review'::character varying, 'awaiting_second_review'::character varying])::text[]));


--
-- Name: customer_link_reviews_queue_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_link_reviews_queue_idx ON public.customer_link_reviews USING btree (status, updated_at DESC);


--
-- Name: customer_link_reviews_user_b_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_link_reviews_user_b_idx ON public.customer_link_reviews USING btree (user_b);


--
-- Name: customer_outbound_messages_customer_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX customer_outbound_messages_customer_idx ON public.customer_outbound_messages USING btree (customer_id, created_at DESC);


--
-- Name: delivery_device_transfer_strands_driver_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX delivery_device_transfer_strands_driver_idx ON public.delivery_device_transfer_strands USING btree (driver_user_id, created_at DESC);


--
-- Name: delivery_device_transfer_strands_job_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX delivery_device_transfer_strands_job_idx ON public.delivery_device_transfer_strands USING btree (delivery_job_id);


--
-- Name: delivery_device_transfer_strands_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX delivery_device_transfer_strands_status_idx ON public.delivery_device_transfer_strands USING btree (status, created_at DESC);


--
-- Name: delivery_jobs_one_quote; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX delivery_jobs_one_quote ON public.delivery_jobs USING btree (quote_id) WHERE (quote_id IS NOT NULL);


--
-- Name: delivery_payment_base_obligation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX delivery_payment_base_obligation ON public.delivery_payments USING btree (delivery_job_id) WHERE ((service_version = 1) AND (delivery_extra_id IS NULL));


--
-- Name: delivery_payment_extra_obligation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX delivery_payment_extra_obligation ON public.delivery_payments USING btree (delivery_extra_id) WHERE ((service_version = 1) AND (delivery_extra_id IS NOT NULL));


--
-- Name: delivery_payment_intent_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX delivery_payment_intent_identity ON public.delivery_payments USING btree (payment_intent_id) WHERE ((service_version = 1) AND (payment_intent_id IS NOT NULL));


--
-- Name: delivery_payment_ledger_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX delivery_payment_ledger_identity ON public.platform_ledger USING btree (((metadata ->> 'deliveryLedgerKey'::text))) WHERE ((metadata ->> 'deliveryLedgerKey'::text) IS NOT NULL);


--
-- Name: delivery_payment_one_pending_refund; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX delivery_payment_one_pending_refund ON public.delivery_payment_refunds USING btree (payment_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: delivery_proofs_upload_once; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX delivery_proofs_upload_once ON public.delivery_proofs USING btree (upload_id) WHERE (upload_id IS NOT NULL);


--
-- Name: didit_session_mints_user_day_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX didit_session_mints_user_day_idx ON public.didit_session_mints USING btree (user_id, minted_at);


--
-- Name: digest_pending_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX digest_pending_user_id ON public.email_digest_queue USING btree (user_id, id) WHERE (sent_at IS NULL);


--
-- Name: discover_alerts_checked; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX discover_alerts_checked ON public.discover_search_alerts USING btree (last_checked_at, id);


--
-- Name: discover_search_log_retention; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX discover_search_log_retention ON public.discover_search_log USING btree (created_at);


--
-- Name: display_pairings_code_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX display_pairings_code_hash ON public.display_pairings USING btree (code_hash);


--
-- Name: display_pairings_restaurant_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX display_pairings_restaurant_id ON public.display_pairings USING btree (restaurant_id);


--
-- Name: display_pairings_token_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX display_pairings_token_hash ON public.display_pairings USING btree (pairing_token_hash) WHERE (pairing_token_hash IS NOT NULL);


--
-- Name: email_digest_queue_delivery_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX email_digest_queue_delivery_key ON public.email_digest_queue USING btree (delivery_key) WHERE (delivery_key IS NOT NULL);


--
-- Name: entity_intents_entity_type_entity_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX entity_intents_entity_type_entity_id_idx ON public.entity_intents USING btree (entity_type, entity_id) WHERE (superseded_at IS NULL);


--
-- Name: equipment_one_pending_extension; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX equipment_one_pending_extension ON public.equipment_extensions USING btree (booking_id) WHERE (status = 'pending'::text);


--
-- Name: food_menu_items_restaurant_id_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX food_menu_items_restaurant_id_id ON public.food_menu_items USING btree (restaurant_id, id);


--
-- Name: food_wallet_load_proof_shadow_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX food_wallet_load_proof_shadow_key_idx ON public.food_wallet_load_proofs USING btree (encrypted_storage_key) WHERE (encrypted_storage_key IS NOT NULL);


--
-- Name: franchise_application_document_shadow_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX franchise_application_document_shadow_key_idx ON public.franchise_application_documents USING btree (encrypted_storage_key) WHERE (encrypted_storage_key IS NOT NULL);


--
-- Name: franchise_ops_one_live_booking_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX franchise_ops_one_live_booking_idx ON public.franchise_ops_appointment_slots USING btree (application_id, booked_by) WHERE (((status)::text = ANY ((ARRAY['booked'::character varying, 'confirmed'::character varying])::text[])) AND (booked_by IS NOT NULL));


--
-- Name: franchise_royalty_failures_due_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX franchise_royalty_failures_due_idx ON public.franchise_royalty_failures USING btree (next_retry_at, id) WHERE (resolved_at IS NULL);


--
-- Name: franchise_royalty_failures_open_source_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX franchise_royalty_failures_open_source_unique ON public.franchise_royalty_failures USING btree (source_type, source_id) WHERE (resolved_at IS NULL);


--
-- Name: franchise_royalty_failures_parked_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX franchise_royalty_failures_parked_idx ON public.franchise_royalty_failures USING btree (parked_at) WHERE (parked_at IS NOT NULL);


--
-- Name: franchise_standard_signature_shadow_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX franchise_standard_signature_shadow_key_idx ON public.franchise_standard_acknowledgments USING btree (signature_encrypted_storage_key) WHERE (signature_encrypted_storage_key IS NOT NULL);


--
-- Name: franchise_training_escalation_one_live_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX franchise_training_escalation_one_live_idx ON public.franchise_training_escalations USING btree (assignment_id) WHERE (((status)::text = ANY ((ARRAY['open'::character varying, 'in_progress'::character varying])::text[])) AND (assignment_id IS NOT NULL));


--
-- Name: geo_postal_centroids_country_postal_code_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX geo_postal_centroids_country_postal_code_idx ON public.geo_postal_centroids USING btree (country, postal_code);


--
-- Name: geo_postal_centroids_geog_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX geo_postal_centroids_geog_idx ON public.geo_postal_centroids USING gist (geog);


--
-- Name: growth_age_verification_events_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_age_verification_events_user_idx ON public.growth_age_verification_events USING btree (user_id, created_at DESC);


--
-- Name: growth_clusters_cluster_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_clusters_cluster_key_idx ON public.growth_clusters USING btree (cluster_key);


--
-- Name: growth_clusters_intent_code_role_country_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_clusters_intent_code_role_country_idx ON public.growth_clusters USING btree (intent_code, role, country);


--
-- Name: growth_clusters_run_date_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_clusters_run_date_idx ON public.growth_clusters USING btree (run_date);


--
-- Name: growth_clusters_segment_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_clusters_segment_id_idx ON public.growth_clusters USING btree (segment_id);


--
-- Name: growth_consent_audit_runs_window_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_consent_audit_runs_window_idx ON public.growth_consent_audit_runs USING btree (window_end DESC);


--
-- Name: growth_demand_day_node; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_demand_day_node ON public.demand_daily USING btree (day, node_id);


--
-- Name: growth_demand_subjects_window; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_demand_subjects_window ON public.demand_subject_daily USING btree (day, node_id, postal_ref);


--
-- Name: growth_erasure_queue_status_requested_at_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_erasure_queue_status_requested_at_idx ON public.growth_erasure_queue USING btree (status, requested_at);


--
-- Name: growth_ops_runs_backup_complete_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_ops_runs_backup_complete_idx ON public.growth_ops_runs USING btree (started_at DESC) WHERE ((operation = 'backup'::text) AND (status = 'complete'::text));


--
-- Name: growth_ops_runs_operation_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_ops_runs_operation_idx ON public.growth_ops_runs USING btree (operation, started_at DESC);


--
-- Name: growth_pair_penalties_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_pair_penalties_lookup ON public.offer_pair_penalties USING btree (offer_id, node_id, penalty_until);


--
-- Name: growth_supply_day_node; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_supply_day_node ON public.supply_daily USING btree (day, node_id);


--
-- Name: growth_supply_subjects_window; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX growth_supply_subjects_window ON public.supply_subject_daily USING btree (day, node_id, postal_ref);


--
-- Name: helper_checklist_templates_owner_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX helper_checklist_templates_owner_idx ON public.helper_checklist_templates USING btree (helper_id);


--
-- Name: helper_gallery_permission_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX helper_gallery_permission_idx ON public.helper_gallery USING btree (permission_request_id) WHERE (permission_request_id IS NOT NULL);


--
-- Name: helper_material_templates_owner_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX helper_material_templates_owner_idx ON public.helper_material_templates USING btree (helper_id);


--
-- Name: helper_portfolio_requests_job_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX helper_portfolio_requests_job_idx ON public.helper_portfolio_requests USING btree (job_id);


--
-- Name: helper_quote_counters_one_pending_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX helper_quote_counters_one_pending_idx ON public.helper_quote_counters USING btree (quote_id) WHERE (status = 'pending'::text);


--
-- Name: helper_quotes_negotiations_job_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX helper_quotes_negotiations_job_idx ON public.helper_quotes USING btree (job_id, created_at DESC) WHERE negotiation_managed;


--
-- Name: helper_work_updates_job_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX helper_work_updates_job_idx ON public.helper_work_updates USING btree (job_id, created_at DESC);


--
-- Name: home_tasks_user_section_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX home_tasks_user_section_idx ON public.home_tasks USING btree (user_id, section);


--
-- Name: idx_2fa_audit_action; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_2fa_audit_action ON public.two_factor_audit_log USING btree (action);


--
-- Name: idx_2fa_audit_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_2fa_audit_created ON public.two_factor_audit_log USING btree (created_at);


--
-- Name: idx_2fa_audit_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_2fa_audit_user_id ON public.two_factor_audit_log USING btree (user_id);


--
-- Name: idx_ab_test_assignments_assigned_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_test_assignments_assigned_at ON public.ab_test_assignments USING btree (assigned_at);


--
-- Name: idx_ab_test_assignments_test_variant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_test_assignments_test_variant ON public.ab_test_assignments USING btree (test_id, variant_id);


--
-- Name: idx_ab_test_assignments_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_test_assignments_user ON public.ab_test_assignments USING btree (user_id);


--
-- Name: idx_ab_test_daily_metrics_variant_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_test_daily_metrics_variant_date ON public.ab_test_daily_metrics USING btree (variant_id, metric_date);


--
-- Name: idx_ab_test_reports_test_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_test_reports_test_id ON public.ab_test_reports USING btree (test_id);


--
-- Name: idx_ab_test_statistics_test_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_test_statistics_test_id ON public.ab_test_statistics USING btree (test_id);


--
-- Name: idx_ab_test_variants_is_control; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_test_variants_is_control ON public.ab_test_variants USING btree (is_control);


--
-- Name: idx_ab_test_variants_test_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_test_variants_test_id ON public.ab_test_variants USING btree (test_id);


--
-- Name: idx_ab_tests_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_tests_helper_id ON public.ab_tests USING btree (helper_id);


--
-- Name: idx_ab_tests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ab_tests_status ON public.ab_tests USING btree (status);


--
-- Name: idx_access_gate_attempts_recent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_access_gate_attempts_recent ON public.access_gate_attempts USING btree (created_at DESC);


--
-- Name: idx_access_gate_attempts_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_access_gate_attempts_user ON public.access_gate_attempts USING btree (matched_user_id, created_at DESC);


--
-- Name: idx_access_gate_attempts_window; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_access_gate_attempts_window ON public.access_gate_attempts USING btree (ip, normalized_name, created_at DESC);


--
-- Name: idx_access_gate_lockouts_active_pair; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_access_gate_lockouts_active_pair ON public.access_gate_lockouts USING btree (ip, normalized_name) WHERE (lifted_at IS NULL);


--
-- Name: idx_access_gate_lockouts_locked_until; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_access_gate_lockouts_locked_until ON public.access_gate_lockouts USING btree (locked_until) WHERE (lifted_at IS NULL);


--
-- Name: idx_access_gate_recovery_tokens_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_access_gate_recovery_tokens_email ON public.access_gate_recovery_tokens USING btree (recovery_email, created_at DESC);


--
-- Name: idx_access_gate_recovery_tokens_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_access_gate_recovery_tokens_hash ON public.access_gate_recovery_tokens USING btree (token_hash);


--
-- Name: idx_adm_search_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_adm_search_admin ON public.admin_search_log USING btree (admin_id);


--
-- Name: idx_adm_search_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_adm_search_created ON public.admin_search_log USING btree (created_at DESC);


--
-- Name: idx_adm_search_query_ft; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_adm_search_query_ft ON public.admin_search_log USING gin (to_tsvector('english'::regconfig, query));


--
-- Name: idx_admin_2fa_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_2fa_status ON public.users USING btree (role, totp_enabled, totp_enforced_at) WHERE (role = ANY (ARRAY['admin'::public.user_role, 'super_admin'::public.user_role]));


--
-- Name: idx_admin_access_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_access_admin ON public.admin_chat_access_log USING btree (admin_id, accessed_at DESC);


--
-- Name: idx_admin_access_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_access_date ON public.admin_chat_access_log USING btree (accessed_at DESC);


--
-- Name: idx_admin_access_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_access_session ON public.admin_chat_access_log USING btree (session_id, accessed_at DESC);


--
-- Name: idx_admin_account_break_glass_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_account_break_glass_pending ON public.admin_account_request_break_glass USING btree (request_id) WHERE (unlocked_at IS NULL);


--
-- Name: idx_admin_api_keys_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_api_keys_admin ON public.admin_api_keys USING btree (admin_id);


--
-- Name: idx_admin_audit_log_admin_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_audit_log_admin_id ON public.admin_audit_log USING btree (admin_id, created_at DESC);


--
-- Name: idx_admin_audit_log_impersonated_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_audit_log_impersonated_by ON public.admin_audit_log USING btree (impersonated_by);


--
-- Name: idx_admin_audit_target_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_audit_target_key ON public.admin_audit_log USING btree (target_type, target_key);


--
-- Name: idx_admin_conv_access_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_conv_access_admin ON public.admin_conversation_access_log USING btree (admin_id, created_at DESC);


--
-- Name: idx_admin_conv_access_conv; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_conv_access_conv ON public.admin_conversation_access_log USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_admin_conv_access_guest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_conv_access_guest ON public.admin_conversation_access_log USING btree (guest_session_id) WHERE (guest_session_id IS NOT NULL);


--
-- Name: idx_admin_notes_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_notes_admin ON public.admin_user_notes USING btree (admin_id);


--
-- Name: idx_admin_notes_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_notes_created ON public.admin_user_notes USING btree (created_at DESC);


--
-- Name: idx_admin_notes_pinned; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_notes_pinned ON public.admin_user_notes USING btree (target_user_id, is_pinned DESC, created_at DESC);


--
-- Name: idx_admin_notes_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_notes_target ON public.admin_user_notes USING btree (target_user_id);


--
-- Name: idx_admin_passkey_challenges_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_passkey_challenges_expiry ON public.admin_passkey_challenges USING btree (expires_at);


--
-- Name: idx_admin_passkey_challenges_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_passkey_challenges_lookup ON public.admin_passkey_challenges USING btree (user_id, purpose, created_at DESC);


--
-- Name: idx_admin_passkeys_user_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_passkeys_user_active ON public.admin_passkeys USING btree (user_id, created_at DESC) WHERE (revoked_at IS NULL);


--
-- Name: idx_admin_phone_verification_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_phone_verification_active ON public.admin_phone_verification_challenges USING btree (user_id, expires_at) WHERE (((delivery_status)::text = 'sent'::text) AND (verified_at IS NULL));


--
-- Name: idx_admin_phone_verification_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_phone_verification_admin ON public.admin_phone_verification_challenges USING btree (created_by_admin_id, created_at DESC);


--
-- Name: idx_admin_phone_verification_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_phone_verification_user ON public.admin_phone_verification_challenges USING btree (user_id, created_at DESC);


--
-- Name: idx_admin_regions_country_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_regions_country_code ON public.admin_regions USING btree (country_code);


--
-- Name: idx_admin_session_allowlist_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_session_allowlist_user ON public.admin_session_allowlist USING btree (user_id);


--
-- Name: idx_admin_user_action_log_impersonated_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_admin_user_action_log_impersonated_by ON public.admin_user_action_log USING btree (impersonated_by);


--
-- Name: idx_affiliate_clicks_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_clicks_created_at ON public.affiliate_clicks USING btree (created_at DESC);


--
-- Name: idx_affiliate_clicks_link_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_clicks_link_id ON public.affiliate_clicks USING btree (affiliate_link_id);


--
-- Name: idx_affiliate_clicks_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_clicks_user_id ON public.affiliate_clicks USING btree (user_id);


--
-- Name: idx_affiliate_commissions_affiliate_program_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_commissions_affiliate_program_id ON public.affiliate_commissions USING btree (affiliate_program_id);


--
-- Name: idx_affiliate_commissions_disputed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_commissions_disputed ON public.affiliate_commissions USING btree (created_at DESC) WHERE ((status)::text = 'disputed'::text);


--
-- Name: idx_affiliate_commissions_order_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_commissions_order_id ON public.affiliate_commissions USING btree (order_id);


--
-- Name: idx_affiliate_commissions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_commissions_status ON public.affiliate_commissions USING btree (status);


--
-- Name: idx_affiliate_conversion_funnel_program_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_conversion_funnel_program_date ON public.affiliate_conversion_funnel USING btree (affiliate_program_id, funnel_date);


--
-- Name: idx_affiliate_daily_metrics_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_daily_metrics_date ON public.affiliate_daily_metrics USING btree (metric_date);


--
-- Name: idx_affiliate_daily_metrics_program_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_daily_metrics_program_date ON public.affiliate_daily_metrics USING btree (affiliate_program_id, metric_date);


--
-- Name: idx_affiliate_links_order_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_links_order_id ON public.affiliate_links_log USING btree (home_depot_order_id);


--
-- Name: idx_affiliate_links_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_links_product ON public.affiliate_links_log USING btree (product_id);


--
-- Name: idx_affiliate_links_shared_cart; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_links_shared_cart ON public.affiliate_links_log USING btree (shared_cart_id);


--
-- Name: idx_affiliate_links_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_links_status ON public.affiliate_links_log USING btree (commission_status);


--
-- Name: idx_affiliate_metrics_affiliate_program_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_metrics_affiliate_program_id ON public.affiliate_metrics USING btree (affiliate_program_id);


--
-- Name: idx_affiliate_metrics_metric_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_metrics_metric_date ON public.affiliate_metrics USING btree (metric_date DESC);


--
-- Name: idx_affiliate_payouts_affiliate_program_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_payouts_affiliate_program_id ON public.affiliate_payouts USING btree (affiliate_program_id);


--
-- Name: idx_affiliate_payouts_payout_method_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_payouts_payout_method_id ON public.affiliate_payouts USING btree (payout_method_id);


--
-- Name: idx_affiliate_payouts_period_start; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_payouts_period_start ON public.affiliate_payouts USING btree (period_start DESC);


--
-- Name: idx_affiliate_payouts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_payouts_status ON public.affiliate_payouts USING btree (status);


--
-- Name: idx_affiliate_product_metrics_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_product_metrics_product ON public.affiliate_product_metrics USING btree (product_id);


--
-- Name: idx_affiliate_product_metrics_program_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_product_metrics_program_date ON public.affiliate_product_metrics USING btree (affiliate_program_id, metric_date);


--
-- Name: idx_affiliate_program_catalog_item_events_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_program_catalog_item_events_item ON public.affiliate_program_catalog_item_events USING btree (affiliate_program_id, product_id, created_at DESC);


--
-- Name: idx_affiliate_program_catalog_items_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_program_catalog_items_product ON public.affiliate_program_catalog_items USING btree (product_id);


--
-- Name: idx_affiliate_program_catalog_items_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_program_catalog_items_program ON public.affiliate_program_catalog_items USING btree (affiliate_program_id);


--
-- Name: idx_affiliate_program_closures_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_program_closures_program ON public.affiliate_program_closures USING btree (affiliate_program_id);


--
-- Name: idx_affiliate_program_order_handoffs_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_program_order_handoffs_order ON public.affiliate_program_order_handoffs USING btree (order_id);


--
-- Name: idx_affiliate_program_order_handoffs_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_program_order_handoffs_program ON public.affiliate_program_order_handoffs USING btree (affiliate_program_id, created_at DESC);


--
-- Name: idx_affiliate_programs_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_programs_helper_id ON public.affiliate_programs USING btree (helper_id);


--
-- Name: idx_affiliate_programs_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_programs_status ON public.affiliate_programs USING btree (status);


--
-- Name: idx_affiliate_referral_attr_link; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_referral_attr_link ON public.affiliate_referral_attributions USING btree (referral_link_id, status);


--
-- Name: idx_affiliate_referral_attr_referred; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_referral_attr_referred ON public.affiliate_referral_attributions USING btree (referred_user_id, status);


--
-- Name: idx_affiliate_referral_corr_attr; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_referral_corr_attr ON public.affiliate_referral_correction_requests USING btree (attribution_id, status);


--
-- Name: idx_affiliate_referral_corr_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_referral_corr_program ON public.affiliate_referral_correction_requests USING btree (affiliate_program_id, status);


--
-- Name: idx_affiliate_referral_links_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_referral_links_program ON public.affiliate_referral_links USING btree (affiliate_program_id, status);


--
-- Name: idx_affiliate_statement_dispute_payout; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_statement_dispute_payout ON public.affiliate_statement_disputes USING btree (payout_id, status);


--
-- Name: idx_affiliate_statement_dispute_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_statement_dispute_program ON public.affiliate_statement_disputes USING btree (affiliate_program_id, status);


--
-- Name: idx_affiliate_supplier_kit_items_kit; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_supplier_kit_items_kit ON public.affiliate_supplier_kit_items USING btree (kit_id, sort_order);


--
-- Name: idx_affiliate_supplier_kit_subs_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_supplier_kit_subs_item ON public.affiliate_supplier_kit_substitutions USING btree (kit_item_id, created_at DESC);


--
-- Name: idx_affiliate_supplier_kit_subs_one_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_affiliate_supplier_kit_subs_one_active ON public.affiliate_supplier_kit_substitutions USING btree (kit_item_id) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_affiliate_supplier_kits_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_supplier_kits_program ON public.affiliate_supplier_kits USING btree (affiliate_program_id, status);


--
-- Name: idx_affiliate_supplier_order_decision_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_supplier_order_decision_order ON public.affiliate_supplier_order_decisions USING btree (order_id, affiliate_program_id);


--
-- Name: idx_affiliate_supplier_order_decision_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_supplier_order_decision_program ON public.affiliate_supplier_order_decisions USING btree (affiliate_program_id, decided_at DESC);


--
-- Name: idx_affiliate_supplier_order_delay_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_supplier_order_delay_order ON public.affiliate_supplier_order_delays USING btree (order_id, status);


--
-- Name: idx_affiliate_supplier_order_delay_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_supplier_order_delay_program ON public.affiliate_supplier_order_delays USING btree (affiliate_program_id, status, created_at DESC);


--
-- Name: idx_affiliate_supplier_order_escalation_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_supplier_order_escalation_order ON public.affiliate_supplier_order_escalations USING btree (order_id, status);


--
-- Name: idx_affiliate_supplier_order_escalation_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_supplier_order_escalation_program ON public.affiliate_supplier_order_escalations USING btree (affiliate_program_id, status, created_at DESC);


--
-- Name: idx_affiliate_top_products_program_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_top_products_program_date ON public.affiliate_top_products USING btree (affiliate_program_id, metric_date);


--
-- Name: idx_affiliate_visitor_sessions_clicked_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_visitor_sessions_clicked_at ON public.affiliate_visitor_sessions USING btree (clicked_at);


--
-- Name: idx_affiliate_visitor_sessions_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_visitor_sessions_program ON public.affiliate_visitor_sessions USING btree (affiliate_program_id);


--
-- Name: idx_affiliate_visitor_sessions_session_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_visitor_sessions_session_id ON public.affiliate_visitor_sessions USING btree (session_id);


--
-- Name: idx_affiliate_visitor_sessions_stage; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_affiliate_visitor_sessions_stage ON public.affiliate_visitor_sessions USING btree (session_stage);


--
-- Name: idx_agent_applications_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_applications_business ON public.agent_applications USING btree (business_id);


--
-- Name: idx_agent_applications_employer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_applications_employer ON public.agent_applications USING btree (employer_id);


--
-- Name: idx_agent_applications_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_applications_status ON public.agent_applications USING btree (status);


--
-- Name: idx_agent_applications_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_applications_user ON public.agent_applications USING btree (user_id);


--
-- Name: idx_agent_availability_log_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_availability_log_agent ON public.agent_availability_log USING btree (agent_id);


--
-- Name: idx_agent_availability_log_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_availability_log_created ON public.agent_availability_log USING btree (created_at DESC);


--
-- Name: idx_agent_availability_log_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_availability_log_status ON public.agent_availability_log USING btree (status);


--
-- Name: idx_agent_daily_performance_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_daily_performance_agent ON public.agent_daily_performance USING btree (agent_id);


--
-- Name: idx_agent_daily_performance_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_daily_performance_business ON public.agent_daily_performance USING btree (business_id);


--
-- Name: idx_agent_daily_performance_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_daily_performance_date ON public.agent_daily_performance USING btree (performance_date DESC);


--
-- Name: idx_agent_shifts_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_shifts_agent ON public.agent_shifts USING btree (agent_id);


--
-- Name: idx_agent_shifts_agent_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_shifts_agent_date ON public.agent_shifts USING btree (agent_id, shift_date);


--
-- Name: idx_agent_shifts_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_shifts_business ON public.agent_shifts USING btree (business_id);


--
-- Name: idx_agent_shifts_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_shifts_date ON public.agent_shifts USING btree (shift_date);


--
-- Name: idx_agent_shifts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_shifts_status ON public.agent_shifts USING btree (status);


--
-- Name: idx_agent_skills_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_skills_agent ON public.agent_skills USING btree (agent_id);


--
-- Name: idx_agent_skills_skill; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_agent_skills_skill ON public.agent_skills USING btree (skill_name);


--
-- Name: idx_analytics_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_analytics_created_at ON public.tool_rentals_analytics USING btree (created_at);


--
-- Name: idx_analytics_event_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_analytics_event_type ON public.tool_rentals_analytics USING btree (event_type);


--
-- Name: idx_analytics_query_audit_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_analytics_query_audit_admin ON public.analytics_query_audit USING btree (admin_user_id, created_at DESC);


--
-- Name: idx_analytics_query_audit_metric; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_analytics_query_audit_metric ON public.analytics_query_audit USING btree (metric_name, created_at DESC);


--
-- Name: idx_analytics_tool_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_analytics_tool_id ON public.tool_rentals_analytics USING btree (tool_id);


--
-- Name: idx_analytics_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_analytics_user_id ON public.tool_rentals_analytics USING btree (user_id);


--
-- Name: idx_api_product_keys_api_product_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_product_keys_api_product_id ON public.api_product_keys USING btree (api_product_id);


--
-- Name: idx_api_product_keys_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_product_keys_customer_id ON public.api_product_keys USING btree (customer_id);


--
-- Name: idx_api_product_keys_key_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_product_keys_key_hash ON public.api_product_keys USING btree (key_hash);


--
-- Name: idx_api_product_subscriptions_api_product_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_product_subscriptions_api_product_id ON public.api_product_subscriptions USING btree (api_product_id);


--
-- Name: idx_api_product_subscriptions_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_product_subscriptions_customer_id ON public.api_product_subscriptions USING btree (customer_id);


--
-- Name: idx_api_product_subscriptions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_product_subscriptions_status ON public.api_product_subscriptions USING btree (status);


--
-- Name: idx_api_product_subscriptions_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_product_subscriptions_unique ON public.api_product_subscriptions USING btree (api_product_id, customer_id) WHERE ((status)::text <> 'cancelled'::text);


--
-- Name: idx_api_product_usage_logs_api_product_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_product_usage_logs_api_product_id ON public.api_product_usage_logs USING btree (api_product_id);


--
-- Name: idx_api_product_usage_logs_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_product_usage_logs_created_at ON public.api_product_usage_logs USING btree (created_at DESC);


--
-- Name: idx_api_products_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_products_created_at ON public.api_products USING btree (created_at DESC);


--
-- Name: idx_api_products_creator_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_products_creator_id ON public.api_products USING btree (creator_id);


--
-- Name: idx_api_products_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_api_products_status ON public.api_products USING btree (status);


--
-- Name: idx_appeals_enforcement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appeals_enforcement ON public.enforcement_appeals USING btree (enforcement_id);


--
-- Name: idx_appeals_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appeals_status ON public.enforcement_appeals USING btree (status) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'under_review'::character varying])::text[]));


--
-- Name: idx_appeals_submitted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appeals_submitted ON public.enforcement_appeals USING btree (submitted_at DESC);


--
-- Name: idx_appeals_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appeals_user ON public.enforcement_appeals USING btree (user_id);


--
-- Name: idx_appointment_attachments_appointment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_attachments_appointment ON public.appointment_attachments USING btree (appointment_id, created_at DESC);


--
-- Name: idx_appointment_attachments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_attachments_status ON public.appointment_attachments USING btree (status, created_at DESC);


--
-- Name: idx_appointment_feedback_appointment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_feedback_appointment_id ON public.appointment_feedback USING btree (appointment_id);


--
-- Name: idx_appointment_feedback_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_feedback_created_at ON public.appointment_feedback USING btree (created_at DESC);


--
-- Name: idx_appointment_feedback_rating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_feedback_rating ON public.appointment_feedback USING btree (rating);


--
-- Name: idx_appointment_notification_settings_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_notification_settings_business_id ON public.appointment_notification_settings USING btree (business_id);


--
-- Name: idx_appointment_notification_templates_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_notification_templates_business_id ON public.appointment_notification_templates USING btree (business_id);


--
-- Name: idx_appointment_notification_templates_is_enabled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_notification_templates_is_enabled ON public.appointment_notification_templates USING btree (is_enabled);


--
-- Name: idx_appointment_notification_templates_trigger_event; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_notification_templates_trigger_event ON public.appointment_notification_templates USING btree (trigger_event);


--
-- Name: idx_appointment_payment_agreements_payee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_payment_agreements_payee ON public.appointment_payment_agreements USING btree (payee_user_id, status, created_at DESC) WHERE (payee_user_id IS NOT NULL);


--
-- Name: idx_appointment_payment_agreements_payer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_payment_agreements_payer ON public.appointment_payment_agreements USING btree (payer_user_id, status, created_at DESC) WHERE (payer_user_id IS NOT NULL);


--
-- Name: idx_appointment_recurrence_next; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_recurrence_next ON public.appointment_recurrence_rules USING btree (status, next_occurrence_at) WHERE (((status)::text = 'active'::text) AND (next_occurrence_at IS NOT NULL));


--
-- Name: idx_appointment_waitlist_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_waitlist_customer_id ON public.appointment_waitlist USING btree (customer_id);


--
-- Name: idx_appointment_waitlist_position_in_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_waitlist_position_in_queue ON public.appointment_waitlist USING btree (position_in_queue) WHERE ((status)::text = 'waiting'::text);


--
-- Name: idx_appointment_waitlist_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_waitlist_service_id ON public.appointment_waitlist USING btree (service_id);


--
-- Name: idx_appointment_waitlist_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointment_waitlist_status ON public.appointment_waitlist USING btree (status);


--
-- Name: idx_appointment_waitlist_unique_waiting; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_appointment_waitlist_unique_waiting ON public.appointment_waitlist USING btree (customer_id, service_id) WHERE ((status)::text = 'waiting'::text);


--
-- Name: idx_appointments_ai_thread_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_appointments_ai_thread_unique ON public.appointments USING btree (helper_id, ai_thread_id) WHERE ((ai_thread_id IS NOT NULL) AND ((source)::text = 'ai_chat'::text));


--
-- Name: idx_appointments_booking_urgency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_booking_urgency ON public.appointments USING btree (booking_urgency, scheduled_start_time DESC);


--
-- Name: idx_appointments_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_business_id ON public.appointments USING btree (business_id) WHERE (business_id IS NOT NULL);


--
-- Name: idx_appointments_business_start; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_business_start ON public.appointments USING btree (business_id, scheduled_start_time) WHERE (business_id IS NOT NULL);


--
-- Name: idx_appointments_cancelled_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_cancelled_at ON public.appointments USING btree (cancelled_at);


--
-- Name: idx_appointments_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_customer ON public.appointments USING btree (customer_id);


--
-- Name: idx_appointments_customer_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_customer_status ON public.appointments USING btree (customer_id, status);


--
-- Name: idx_appointments_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_helper ON public.appointments USING btree (helper_id);


--
-- Name: idx_appointments_helper_active_window; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_helper_active_window ON public.appointments USING btree (helper_id, scheduled_start_time, scheduled_end_time) WHERE ((status)::text = ANY ((ARRAY['requested'::character varying, 'confirmed'::character varying, 'in_progress'::character varying])::text[]));


--
-- Name: idx_appointments_helper_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_helper_status ON public.appointments USING btree (helper_id, status);


--
-- Name: idx_appointments_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_job ON public.appointments USING btree (job_id);


--
-- Name: idx_appointments_job_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_appointments_job_unique ON public.appointments USING btree (job_id) WHERE (job_id IS NOT NULL);


--
-- Name: idx_appointments_payment_expectation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_payment_expectation ON public.appointments USING btree (payment_expectation, scheduled_start_time DESC);


--
-- Name: idx_appointments_recurrence; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_recurrence ON public.appointments USING btree (recurrence_rule, scheduled_start_time DESC) WHERE ((recurrence_rule)::text <> 'one_time'::text);


--
-- Name: idx_appointments_service_package; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_service_package ON public.appointments USING btree (service_package_id) WHERE (service_package_id IS NOT NULL);


--
-- Name: idx_appointments_start; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_start ON public.appointments USING btree (scheduled_start_time);


--
-- Name: idx_appointments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_appointments_status ON public.appointments USING btree (status);


--
-- Name: idx_arr_appointment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_arr_appointment ON public.appointment_reschedule_requests USING btree (appointment_id);


--
-- Name: idx_arr_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_arr_pending ON public.appointment_reschedule_requests USING btree (status, expires_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_audit_action; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_action ON public.admin_audit_log USING btree (action);


--
-- Name: idx_audit_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_admin ON public.admin_audit_log USING btree (admin_id);


--
-- Name: idx_audit_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_created ON public.admin_audit_log USING btree (created_at DESC);


--
-- Name: idx_audit_request_annotations_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_request_annotations_request ON public.audit_request_annotations USING btree (audit_request_id, created_at);


--
-- Name: idx_audit_request_corrections_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_request_corrections_request ON public.audit_request_corrections USING btree (audit_request_id, created_at);


--
-- Name: idx_audit_request_evidence_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_request_evidence_request ON public.audit_request_evidence USING btree (audit_request_id, created_at DESC);


--
-- Name: idx_audit_request_invitations_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_request_invitations_email ON public.audit_request_invitations USING btree (email, created_at DESC);


--
-- Name: idx_audit_request_invitations_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_request_invitations_request ON public.audit_request_invitations USING btree (audit_request_id, created_at DESC);


--
-- Name: idx_audit_request_messages_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_request_messages_request ON public.audit_request_messages USING btree (audit_request_id, created_at);


--
-- Name: idx_audit_request_receipts_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_request_receipts_request ON public.audit_request_receipts USING btree (audit_request_id, created_at DESC);


--
-- Name: idx_audit_request_scope_reviews_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_request_scope_reviews_request ON public.audit_request_scope_reviews USING btree (audit_request_id, created_at);


--
-- Name: idx_audit_request_shares_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_audit_request_shares_active ON public.audit_request_shares USING btree (audit_request_id, auditor_user_id) WHERE (revoked_at IS NULL);


--
-- Name: idx_audit_request_shares_auditor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_request_shares_auditor ON public.audit_request_shares USING btree (auditor_user_id, expires_at DESC);


--
-- Name: idx_audit_requests_requested_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_requests_requested_by ON public.audit_requests USING btree (requested_by, created_at DESC);


--
-- Name: idx_audit_requests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_requests_status ON public.audit_requests USING btree (status, created_at DESC);


--
-- Name: idx_audit_resource; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_resource ON public.security_audit_log USING btree (resource_type, resource_id, created_at DESC);


--
-- Name: idx_audit_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_target ON public.admin_audit_log USING btree (target_type, target_id);


--
-- Name: idx_audit_target_bigint; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_target_bigint ON public.admin_audit_log USING btree (target_type, target_bigint) WHERE (target_bigint IS NOT NULL);


--
-- Name: idx_audit_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audit_user_created ON public.security_audit_log USING btree (user_id, created_at DESC);


--
-- Name: idx_audits_store_started; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_audits_store_started ON public.restaurant_audits USING btree (restaurant_id, location_id, started_at);


--
-- Name: idx_avail_blocks_end; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_avail_blocks_end ON public.availability_blocks USING btree (end_time);


--
-- Name: idx_avail_blocks_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_avail_blocks_helper ON public.availability_blocks USING btree (helper_id);


--
-- Name: idx_avail_blocks_helper_window; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_avail_blocks_helper_window ON public.availability_blocks USING btree (helper_id, start_time, end_time);


--
-- Name: idx_avail_blocks_start; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_avail_blocks_start ON public.availability_blocks USING btree (start_time);


--
-- Name: idx_ba_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ba_business_id ON public.business_appointments USING btree (business_id);


--
-- Name: idx_ba_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ba_customer_id ON public.business_appointments USING btree (customer_id);


--
-- Name: idx_ba_payment_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ba_payment_status ON public.business_appointments USING btree (payment_status);


--
-- Name: idx_ba_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ba_service_id ON public.business_appointments USING btree (service_id);


--
-- Name: idx_ba_staff_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ba_staff_id ON public.business_appointments USING btree (staff_id);


--
-- Name: idx_ba_start_time; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ba_start_time ON public.business_appointments USING btree (start_time);


--
-- Name: idx_ba_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ba_status ON public.business_appointments USING btree (status);


--
-- Name: idx_bac_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bac_business ON public.business_access_codes USING btree (business_id) WHERE (is_active = true);


--
-- Name: idx_bac_code_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_bac_code_active ON public.business_access_codes USING btree (code) WHERE (is_active = true);


--
-- Name: idx_background_candidate_successor_generation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_background_candidate_successor_generation ON public.background_candidate_successor_indexes USING btree (generation_id, checkr_candidate_id_blind_index);


--
-- Name: idx_backup_log_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_backup_log_created_at ON public.backup_log USING btree (created_at DESC);


--
-- Name: idx_backup_log_success; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_backup_log_success ON public.backup_log USING btree (success, created_at DESC);


--
-- Name: idx_bacr_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bacr_code ON public.business_access_code_redemptions USING btree (code_id);


--
-- Name: idx_bacr_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bacr_user ON public.business_access_code_redemptions USING btree (user_id);


--
-- Name: idx_badges_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_badges_type ON public.badges USING btree (type);


--
-- Name: idx_badges_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_badges_user ON public.badges USING btree (user_id);


--
-- Name: idx_ban_appointment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ban_appointment_id ON public.business_appointment_notes USING btree (appointment_id);


--
-- Name: idx_bar_appointment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bar_appointment_id ON public.business_appointment_reminders USING btree (appointment_id);


--
-- Name: idx_bar_delivery_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bar_delivery_status ON public.business_appointment_reminders USING btree (delivery_status);


--
-- Name: idx_bar_scheduled_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bar_scheduled_at ON public.business_appointment_reminders USING btree (scheduled_at);


--
-- Name: idx_barh_appointment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_barh_appointment_id ON public.business_appointment_reschedule_history USING btree (appointment_id);


--
-- Name: idx_bb_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bb_business_id ON public.business_broadcasts USING btree (business_id);


--
-- Name: idx_bb_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bb_status ON public.business_broadcasts USING btree (business_id, status);


--
-- Name: idx_bbd_broadcast; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bbd_broadcast ON public.business_broadcast_deliveries USING btree (broadcast_id, channel, status);


--
-- Name: idx_bbd_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bbd_due ON public.business_broadcast_deliveries USING btree (next_attempt_at, id) WHERE (status = 'pending'::text);


--
-- Name: idx_bbd_leased; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bbd_leased ON public.business_broadcast_deliveries USING btree (lease_expires_at) WHERE (status = 'sending'::text);


--
-- Name: idx_bbd_provider_message; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bbd_provider_message ON public.business_broadcast_deliveries USING btree (provider_message_id) WHERE ((provider_message_id IS NOT NULL) AND (channel = 'email'::text));


--
-- Name: idx_bbr_broadcast; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bbr_broadcast ON public.business_broadcast_recipients USING btree (broadcast_id);


--
-- Name: idx_bbr_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bbr_business_id ON public.business_booking_rules USING btree (business_id);


--
-- Name: idx_bcp_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bcp_business_id ON public.business_client_packages USING btree (business_id);


--
-- Name: idx_bcp_client; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bcp_client ON public.business_client_packages USING btree (client_email);


--
-- Name: idx_bcp_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bcp_customer_id ON public.business_client_packages USING btree (customer_id, status);


--
-- Name: idx_bcp_package_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bcp_package_id ON public.business_client_packages USING btree (package_id);


--
-- Name: idx_be_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_be_business_id ON public.business_expenses USING btree (business_id);


--
-- Name: idx_be_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_be_category ON public.business_expenses USING btree (business_id, category);


--
-- Name: idx_be_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_be_date ON public.business_expenses USING btree (business_id, expense_date DESC);


--
-- Name: idx_beauty_intake_requests_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_beauty_intake_requests_business ON public.beauty_intake_requests USING btree (business_id, status, workflow_stage, created_at DESC);


--
-- Name: idx_beauty_intake_requests_follow_up; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_beauty_intake_requests_follow_up ON public.beauty_intake_requests USING btree (business_id, follow_up_due_at) WHERE (follow_up_due_at IS NOT NULL);


--
-- Name: idx_beauty_membership_packages_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_beauty_membership_packages_business ON public.beauty_membership_packages USING btree (business_id, active, created_at DESC);


--
-- Name: idx_beauty_trust_records_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_beauty_trust_records_business ON public.beauty_trust_records USING btree (business_id, status, expires_on);


--
-- Name: idx_bfpr_featured_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bfpr_featured_restaurant ON public.business_featured_placement_requests USING btree (featured_restaurant_id);


--
-- Name: idx_bfpr_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bfpr_status ON public.business_featured_placement_requests USING btree (status, created_at DESC);


--
-- Name: idx_bg_checks_checkr; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_bg_checks_checkr ON public.background_checks USING btree (checkr_candidate_id);


--
-- Name: idx_bg_checks_checkr_blind; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_bg_checks_checkr_blind ON public.background_checks USING btree (checkr_candidate_id_blind_index);


--
-- Name: idx_bg_checks_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bg_checks_status ON public.background_checks USING btree (status);


--
-- Name: idx_bg_checks_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bg_checks_user ON public.background_checks USING btree (user_id);


--
-- Name: idx_bha_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bha_business_id ON public.business_health_alerts USING btree (business_id, is_dismissed);


--
-- Name: idx_bha_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bha_created_at ON public.business_health_alerts USING btree (created_at DESC);


--
-- Name: idx_bids_cancellation_fee_paid; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bids_cancellation_fee_paid ON public.bids USING btree (cancellation_fee_paid);


--
-- Name: idx_bids_currency_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bids_currency_status ON public.bids USING btree (currency_code, status, created_at DESC);


--
-- Name: idx_bids_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bids_expiry ON public.bids USING btree (expires_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_bids_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bids_helper ON public.bids USING btree (helper_id);


--
-- Name: idx_bids_job_pending_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bids_job_pending_helper ON public.bids USING btree (job_id, helper_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_bids_job_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bids_job_status ON public.bids USING btree (job_id, status);


--
-- Name: idx_bids_payment_method; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bids_payment_method ON public.bids USING btree (payment_method);


--
-- Name: idx_bids_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bids_status ON public.bids USING btree (status);


--
-- Name: idx_bit_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bit_business ON public.business_invite_tokens USING btree (business_id);


--
-- Name: idx_bit_token_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_bit_token_active ON public.business_invite_tokens USING btree (token) WHERE ((used_at IS NULL) AND (is_revoked = false));


--
-- Name: idx_biz_members_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_biz_members_business ON public.business_members USING btree (business_id);


--
-- Name: idx_biz_members_member; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_biz_members_member ON public.business_members USING btree (member_id) WHERE (member_id IS NOT NULL);


--
-- Name: idx_biz_members_pending_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_biz_members_pending_email ON public.business_members USING btree (business_id, invite_email) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_biz_members_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_biz_members_unique ON public.business_members USING btree (business_id, member_id) WHERE ((member_id IS NOT NULL) AND ((status)::text <> 'revoked'::text));


--
-- Name: idx_bmoc_business_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bmoc_business_user ON public.business_member_onboarding_confirmations USING btree (business_id, user_id);


--
-- Name: idx_bmt_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bmt_business_id ON public.business_message_templates USING btree (business_id);


--
-- Name: idx_bmt_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bmt_category ON public.business_message_templates USING btree (business_id, category);


--
-- Name: idx_bonus_accounts_activity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_accounts_activity ON public.credit_bonus_accounts USING btree (last_activity_at) WHERE (legal_freeze_at IS NULL);


--
-- Name: idx_bonus_earn_events_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_earn_events_reference ON public.credit_bonus_earn_events USING btree (reference_type, reference_id);


--
-- Name: idx_bonus_earn_events_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_earn_events_user ON public.credit_bonus_earn_events USING btree (user_id, created_at DESC);


--
-- Name: idx_bonus_ledger_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_ledger_account ON public.credit_bonus_ledger USING btree (account_name, currency_code);


--
-- Name: idx_bonus_ledger_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_ledger_user ON public.credit_bonus_ledger USING btree (user_id, created_at DESC);


--
-- Name: idx_bonus_lots_pending_vest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_lots_pending_vest ON public.credit_bonus_lots USING btree (vest_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_bonus_lots_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_lots_reference ON public.credit_bonus_lots USING btree (reference_type, reference_id);


--
-- Name: idx_bonus_lots_user_currency_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_lots_user_currency_status ON public.credit_bonus_lots USING btree (user_id, currency_code, status, vest_at);


--
-- Name: idx_bonus_restore_events_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_restore_events_reference ON public.credit_bonus_restore_events USING btree (user_id, currency_code, reference_type, reference_id);


--
-- Name: idx_bonus_spend_alloc_lot; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_spend_alloc_lot ON public.credit_bonus_spend_allocations USING btree (lot_id);


--
-- Name: idx_bonus_spend_alloc_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bonus_spend_alloc_reference ON public.credit_bonus_spend_allocations USING btree (user_id, currency_code, reference_type, reference_id);


--
-- Name: idx_booking_callbacks_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_callbacks_booking ON public.booking_callbacks USING btree (booking_id, created_at DESC);


--
-- Name: idx_booking_callbacks_sponsorship; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_callbacks_sponsorship ON public.booking_callbacks USING btree (requested_by_sponsorship_id) WHERE (requested_by_sponsorship_id IS NOT NULL);


--
-- Name: idx_booking_contact_corrections_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_contact_corrections_booking ON public.booking_contact_corrections USING btree (booking_id, created_at DESC);


--
-- Name: idx_booking_link_deliveries_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_link_deliveries_booking ON public.booking_link_deliveries USING btree (booking_id, created_at DESC);


--
-- Name: idx_booking_link_deliveries_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_booking_link_deliveries_token ON public.booking_link_deliveries USING btree (token) WHERE (token IS NOT NULL);


--
-- Name: idx_booking_link_renewals_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_link_renewals_booking ON public.booking_link_renewals USING btree (booking_id, created_at DESC);


--
-- Name: idx_booking_link_update_emails_blind; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_booking_link_update_emails_blind ON public.booking_link_update_emails USING btree (booking_id, link_kind, email_blind_index) WHERE (email_blind_index IS NOT NULL);


--
-- Name: idx_booking_link_update_emails_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_link_update_emails_booking ON public.booking_link_update_emails USING btree (booking_id);


--
-- Name: idx_booking_notification_opt_outs_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_notification_opt_outs_booking ON public.booking_notification_opt_outs USING btree (booking_id);


--
-- Name: idx_booking_notification_opt_outs_party; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_booking_notification_opt_outs_party ON public.booking_notification_opt_outs USING btree (booking_id, party_ref) WHERE (party_ref IS NOT NULL);


--
-- Name: idx_booking_recipient_feedback_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_recipient_feedback_booking ON public.booking_recipient_feedback USING btree (booking_id, created_at DESC);


--
-- Name: idx_booking_request_audit_log_booking_request_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_request_audit_log_booking_request_id ON public.booking_request_audit_log USING btree (booking_request_id);


--
-- Name: idx_booking_request_audit_log_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_request_audit_log_created_at ON public.booking_request_audit_log USING btree (created_at);


--
-- Name: idx_booking_request_preferences_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_request_preferences_helper_id ON public.booking_request_preferences USING btree (helper_id);


--
-- Name: idx_booking_requests_appointment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_appointment ON public.booking_requests USING btree (appointment_id) WHERE (appointment_id IS NOT NULL);


--
-- Name: idx_booking_requests_auto_post_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_auto_post_expiry ON public.booking_requests USING btree (expires_at) WHERE (((status)::text = 'pending'::text) AND (auto_post_on_expiry = true));


--
-- Name: idx_booking_requests_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_business ON public.booking_requests USING btree (business_id) WHERE (business_id IS NOT NULL);


--
-- Name: idx_booking_requests_business_appointment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_business_appointment ON public.booking_requests USING btree (business_appointment_id) WHERE (business_appointment_id IS NOT NULL);


--
-- Name: idx_booking_requests_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_conversation ON public.booking_requests USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_booking_requests_conversation_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_booking_requests_conversation_client_request ON public.booking_requests USING btree (conversation_id, client_request_id) WHERE ((conversation_id IS NOT NULL) AND (client_request_id IS NOT NULL));


--
-- Name: idx_booking_requests_converted_job_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_converted_job_id ON public.booking_requests USING btree (converted_to_job_id);


--
-- Name: idx_booking_requests_customer_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_booking_requests_customer_client_request ON public.booking_requests USING btree (customer_id, client_request_id) WHERE ((customer_id IS NOT NULL) AND (client_request_id IS NOT NULL));


--
-- Name: idx_booking_requests_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_customer_id ON public.booking_requests USING btree (customer_id);


--
-- Name: idx_booking_requests_deposit_settlement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_deposit_settlement ON public.booking_requests USING btree (updated_at) WHERE (((payment_status)::text = ANY ((ARRAY['paid'::character varying, 'requires_payment'::character varying, 'processing'::character varying])::text[])) AND ((status)::text = ANY ((ARRAY['declined'::character varying, 'expired'::character varying, 'cancelled'::character varying, 'accepted_cancelled'::character varying])::text[])));


--
-- Name: idx_booking_requests_dispatch_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_dispatch_pending ON public.booking_requests USING btree (business_id, dispatch_status) WHERE (dispatch_status = 'pending'::text);


--
-- Name: idx_booking_requests_expires_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_expires_at ON public.booking_requests USING btree (expires_at);


--
-- Name: idx_booking_requests_guest_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_booking_requests_guest_client_request ON public.booking_requests USING btree (guest_session_id, client_request_id) WHERE ((guest_session_id IS NOT NULL) AND (client_request_id IS NOT NULL));


--
-- Name: idx_booking_requests_guest_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_guest_session ON public.booking_requests USING btree (guest_session_id) WHERE (guest_session_id IS NOT NULL);


--
-- Name: idx_booking_requests_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_helper_id ON public.booking_requests USING btree (helper_id);


--
-- Name: idx_booking_requests_helper_inbox; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_helper_inbox ON public.booking_requests USING btree (helper_id, status, created_at DESC) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'counter_proposed'::character varying, 'expired'::character varying])::text[]));


--
-- Name: idx_booking_requests_payment_intent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_payment_intent ON public.booking_requests USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);


--
-- Name: idx_booking_requests_payment_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_payment_status ON public.booking_requests USING btree (payment_status);


--
-- Name: idx_booking_requests_recipient_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_booking_requests_recipient_token ON public.booking_requests USING btree (recipient_token) WHERE (recipient_token IS NOT NULL);


--
-- Name: idx_booking_requests_recipient_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_recipient_user_id ON public.booking_requests USING btree (recipient_user_id) WHERE (recipient_user_id IS NOT NULL);


--
-- Name: idx_booking_requests_requested_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_requested_date ON public.booking_requests USING btree (requested_date);


--
-- Name: idx_booking_requests_site_contact_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_site_contact_user_id ON public.booking_requests USING btree (site_contact_user_id) WHERE (site_contact_user_id IS NOT NULL);


--
-- Name: idx_booking_requests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_requests_status ON public.booking_requests USING btree (status);


--
-- Name: idx_booking_requests_status_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_booking_requests_status_token ON public.booking_requests USING btree (status_token) WHERE (status_token IS NOT NULL);


--
-- Name: idx_booking_reschedule_proposals_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_reschedule_proposals_booking ON public.booking_reschedule_proposals USING btree (booking_id, created_at DESC);


--
-- Name: idx_booking_reschedule_proposals_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_reschedule_proposals_pending ON public.booking_reschedule_proposals USING btree (booking_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_booking_site_actions_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_site_actions_booking ON public.booking_site_actions USING btree (booking_id, created_at DESC);


--
-- Name: idx_booking_site_photos_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_site_photos_booking ON public.booking_site_photos USING btree (booking_id, created_at DESC);


--
-- Name: idx_booking_sponsorship_charges_sponsorship; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_sponsorship_charges_sponsorship ON public.booking_sponsorship_charges USING btree (sponsorship_id, created_at DESC);


--
-- Name: idx_booking_sponsorships_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_sponsorships_booking ON public.booking_sponsorships USING btree (booking_id, created_at DESC);


--
-- Name: idx_booking_sponsorships_sponsor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_sponsorships_sponsor ON public.booking_sponsorships USING btree (sponsor_user_id, created_at DESC);


--
-- Name: idx_booking_visit_archives_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_booking_visit_archives_booking ON public.booking_visit_archives USING btree (booking_id);


--
-- Name: idx_booking_visit_archives_party; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_booking_visit_archives_party ON public.booking_visit_archives USING btree (booking_id, party_ref) WHERE (party_ref IS NOT NULL);


--
-- Name: idx_bookings_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bookings_customer_id ON public.tool_rentals_bookings USING btree (customer_id);


--
-- Name: idx_bookings_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bookings_status ON public.tool_rentals_bookings USING btree (status);


--
-- Name: idx_bookings_tool_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bookings_tool_id ON public.tool_rentals_bookings USING btree (tool_id);


--
-- Name: idx_bpc_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bpc_active ON public.business_promo_codes USING btree (business_id, is_active);


--
-- Name: idx_bpc_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bpc_business_id ON public.business_promo_codes USING btree (business_id);


--
-- Name: idx_bq_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bq_business_id ON public.business_quotes USING btree (business_id);


--
-- Name: idx_bq_conversation_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bq_conversation_id ON public.business_quotes USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_bq_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bq_created_at ON public.business_quotes USING btree (created_at DESC);


--
-- Name: idx_bq_guest_session_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bq_guest_session_id ON public.business_quotes USING btree (guest_session_id) WHERE (guest_session_id IS NOT NULL);


--
-- Name: idx_bq_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bq_status ON public.business_quotes USING btree (business_id, status);


--
-- Name: idx_brand_menu_publications_batch; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_brand_menu_publications_batch ON public.brand_menu_publications USING btree (batch_id, status);


--
-- Name: idx_brand_menu_publications_brand; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_brand_menu_publications_brand ON public.brand_menu_publications USING btree (brand_id, target_restaurant_id, status);


--
-- Name: idx_brand_menu_rollouts_brand; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_brand_menu_rollouts_brand ON public.restaurant_brand_menu_rollouts USING btree (brand_id, created_at DESC);


--
-- Name: idx_brb_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_brb_business_id ON public.business_recurring_billing USING btree (business_id);


--
-- Name: idx_brb_next_billing; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_brb_next_billing ON public.business_recurring_billing USING btree (next_billing_date);


--
-- Name: idx_brb_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_brb_status ON public.business_recurring_billing USING btree (business_id, status);


--
-- Name: idx_break_attestations_business_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_break_attestations_business_day ON public.restaurant_break_attestations USING btree (business_id, entry_date DESC);


--
-- Name: idx_break_attestations_latest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_break_attestations_latest ON public.restaurant_break_attestations USING btree (time_entry_id, attested_at DESC, id DESC);


--
-- Name: idx_break_attestations_waived; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_break_attestations_waived ON public.restaurant_break_attestations USING btree (business_id, waived, entry_date DESC) WHERE waived;


--
-- Name: idx_brrq_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_brrq_business_id ON public.business_review_requests USING btree (business_id);


--
-- Name: idx_brrq_sent_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_brrq_sent_at ON public.business_review_requests USING btree (sent_at DESC);


--
-- Name: idx_bsa_day_of_week; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsa_day_of_week ON public.business_service_availability USING btree (day_of_week);


--
-- Name: idx_bsa_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsa_service_id ON public.business_service_availability USING btree (service_id);


--
-- Name: idx_bsa_staff_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsa_staff_id ON public.business_service_availability USING btree (staff_id);


--
-- Name: idx_bsbt_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsbt_business_id ON public.business_service_blocked_times USING btree (business_id);


--
-- Name: idx_bsbt_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsbt_service_id ON public.business_service_blocked_times USING btree (service_id);


--
-- Name: idx_bsbt_staff_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsbt_staff_id ON public.business_service_blocked_times USING btree (staff_id);


--
-- Name: idx_bsbt_time_range; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsbt_time_range ON public.business_service_blocked_times USING btree (start_time, end_time);


--
-- Name: idx_bsp_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsp_active ON public.business_service_packages USING btree (business_id, is_active);


--
-- Name: idx_bsp_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsp_business_id ON public.business_service_packages USING btree (business_id);


--
-- Name: idx_bsp_public_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsp_public_active ON public.business_service_packages USING btree (business_id, is_active, sort_order, price_cents);


--
-- Name: idx_bss_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bss_business_id ON public.business_staff_shifts USING btree (business_id);


--
-- Name: idx_bss_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bss_date ON public.business_staff_shifts USING btree (business_id, shift_date);


--
-- Name: idx_bss_missing_punch_unnotified; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bss_missing_punch_unnotified ON public.business_staff_shifts USING btree (business_id, shift_date, id) WHERE ((missing_punch_notified_at IS NULL) AND (published_at IS NOT NULL) AND (cancelled_at IS NULL));


--
-- Name: idx_bss_published; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bss_published ON public.business_staff_shifts USING btree (business_id, published_at) WHERE (published_at IS NULL);


--
-- Name: idx_bss_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bss_restaurant ON public.business_staff_shifts USING btree (restaurant_id, shift_date);


--
-- Name: idx_bss_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bss_user ON public.business_staff_shifts USING btree (user_id);


--
-- Name: idx_bsts_template; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bsts_template ON public.business_shift_template_shifts USING btree (template_id);


--
-- Name: idx_bte_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bte_business_id ON public.business_time_entries USING btree (business_id);


--
-- Name: idx_bte_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bte_date ON public.business_time_entries USING btree (entry_date DESC);


--
-- Name: idx_bte_system_closed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bte_system_closed ON public.business_time_entries USING btree (business_id, system_closed_at) WHERE (system_closed_at IS NOT NULL);


--
-- Name: idx_bte_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bte_user ON public.business_time_entries USING btree (business_id, user_id);


--
-- Name: idx_btec_business_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_btec_business_status ON public.business_time_entry_corrections USING btree (business_id, status, created_at DESC);


--
-- Name: idx_btec_entry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_btec_entry ON public.business_time_entry_corrections USING btree (entry_id, created_at);


--
-- Name: idx_btee_entry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_btee_entry ON public.business_time_entry_edits USING btree (entry_id, created_at);


--
-- Name: idx_btoa_business_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_btoa_business_user ON public.business_time_off_accrual_events USING btree (business_id, user_id, created_at);


--
-- Name: idx_btob_business_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_btob_business_user ON public.business_time_off_balances USING btree (business_id, user_id);


--
-- Name: idx_btop_business_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_btop_business_user ON public.business_time_off_policies USING btree (business_id, user_id);


--
-- Name: idx_btor_business_dates; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_btor_business_dates ON public.business_time_off_requests USING btree (business_id, start_date, end_date) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying])::text[]));


--
-- Name: idx_btor_business_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_btor_business_user ON public.business_time_off_requests USING btree (business_id, user_id, status);


--
-- Name: idx_bulk_visibility_idempotency_processing; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bulk_visibility_idempotency_processing ON public.bulk_visibility_idempotency USING btree (status, claimed_at) WHERE (status = 'processing'::text);


--
-- Name: idx_bulk_visibility_idempotency_stale; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bulk_visibility_idempotency_stale ON public.bulk_visibility_idempotency USING btree (claimed_at, created_at) WHERE (status = 'processing'::text);


--
-- Name: idx_bulk_visibility_items_profile; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_bulk_visibility_items_profile ON public.bulk_visibility_idempotency_items USING btree (profile_type, profile_id, created_at DESC);


--
-- Name: idx_business_advanced_settings_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_advanced_settings_business_id ON public.business_advanced_settings USING btree (business_id);


--
-- Name: idx_business_appointment_notes_appointment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointment_notes_appointment_id ON public.business_appointment_notes USING btree (appointment_id);


--
-- Name: idx_business_appointment_notes_created_by_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointment_notes_created_by_id ON public.business_appointment_notes USING btree (created_by_id);


--
-- Name: idx_business_appointment_notes_note_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointment_notes_note_type ON public.business_appointment_notes USING btree (note_type);


--
-- Name: idx_business_appointment_reminders_appointment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointment_reminders_appointment_id ON public.business_appointment_reminders USING btree (appointment_id);


--
-- Name: idx_business_appointment_reminders_delivery_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointment_reminders_delivery_status ON public.business_appointment_reminders USING btree (delivery_status);


--
-- Name: idx_business_appointment_reminders_scheduled_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointment_reminders_scheduled_at ON public.business_appointment_reminders USING btree (scheduled_at);


--
-- Name: idx_business_appointment_reschedule_history_appointment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointment_reschedule_history_appointment_id ON public.business_appointment_reschedule_history USING btree (appointment_id);


--
-- Name: idx_business_appointment_reschedule_history_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointment_reschedule_history_created_at ON public.business_appointment_reschedule_history USING btree (created_at DESC);


--
-- Name: idx_business_appointments_business_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointments_business_customer ON public.business_appointments USING btree (business_id, customer_id, start_time DESC) WHERE (customer_id IS NOT NULL);


--
-- Name: idx_business_appointments_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointments_business_id ON public.business_appointments USING btree (business_id);


--
-- Name: idx_business_appointments_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointments_customer_id ON public.business_appointments USING btree (customer_id);


--
-- Name: idx_business_appointments_payment_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointments_payment_status ON public.business_appointments USING btree (payment_status);


--
-- Name: idx_business_appointments_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointments_service_id ON public.business_appointments USING btree (service_id);


--
-- Name: idx_business_appointments_staff_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointments_staff_id ON public.business_appointments USING btree (staff_id);


--
-- Name: idx_business_appointments_start_time; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointments_start_time ON public.business_appointments USING btree (start_time);


--
-- Name: idx_business_appointments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointments_status ON public.business_appointments USING btree (status);


--
-- Name: idx_business_appointments_time_range; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_appointments_time_range ON public.business_appointments USING btree (start_time, end_time);


--
-- Name: idx_business_audit_log_action; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_audit_log_action ON public.business_audit_log USING btree (business_id, action, created_at DESC);


--
-- Name: idx_business_audit_log_actor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_audit_log_actor ON public.business_audit_log USING btree (actor_user_id, created_at DESC);


--
-- Name: idx_business_audit_log_business_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_audit_log_business_created ON public.business_audit_log USING btree (business_id, created_at DESC);


--
-- Name: idx_business_audit_log_impersonated_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_audit_log_impersonated_by ON public.business_audit_log USING btree (impersonated_by);


--
-- Name: idx_business_audit_log_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_audit_log_target ON public.business_audit_log USING btree (target_type, target_id);


--
-- Name: idx_business_booking_rules_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_booking_rules_business_id ON public.business_booking_rules USING btree (business_id);


--
-- Name: idx_business_clients_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_clients_business ON public.business_clients USING btree (business_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_business_clients_business_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_clients_business_customer ON public.business_clients USING btree (business_id, customer_id) WHERE ((customer_id IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: idx_business_clients_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_clients_customer ON public.business_clients USING btree (customer_id) WHERE ((customer_id IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: idx_business_clients_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_clients_status ON public.business_clients USING btree (business_id, status) WHERE (deleted_at IS NULL);


--
-- Name: idx_business_clients_unique_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_business_clients_unique_customer ON public.business_clients USING btree (business_id, customer_id) WHERE ((customer_id IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: idx_business_conversation_participants_conversation_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_conversation_participants_conversation_id ON public.business_conversation_participants USING btree (conversation_id);


--
-- Name: idx_business_conversation_participants_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_conversation_participants_user_id ON public.business_conversation_participants USING btree (user_id);


--
-- Name: idx_business_conversations_assigned; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_conversations_assigned ON public.business_conversations USING btree (assigned_to_user_id) WHERE (assigned_to_user_id IS NOT NULL);


--
-- Name: idx_business_conversations_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_conversations_business_id ON public.business_conversations USING btree (business_id);


--
-- Name: idx_business_conversations_last_message_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_conversations_last_message_at ON public.business_conversations USING btree (last_message_at DESC);


--
-- Name: idx_business_conversations_legacy; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_conversations_legacy ON public.business_conversations USING btree (legacy_conversation_id) WHERE (legacy_conversation_id IS NOT NULL);


--
-- Name: idx_business_conversations_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_conversations_status ON public.business_conversations USING btree (status);


--
-- Name: idx_business_conversations_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_conversations_type ON public.business_conversations USING btree (conversation_type);


--
-- Name: idx_business_daily_metrics_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_daily_metrics_business ON public.business_daily_metrics USING btree (business_id);


--
-- Name: idx_business_daily_metrics_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_daily_metrics_business_id ON public.business_daily_metrics USING btree (business_id);


--
-- Name: idx_business_daily_metrics_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_daily_metrics_date ON public.business_daily_metrics USING btree (metric_date DESC);


--
-- Name: idx_business_ein_successor_generation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_ein_successor_generation ON public.business_ein_successor_indexes USING btree (generation_id, ein_blind_index);


--
-- Name: idx_business_events_assignee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_events_assignee ON public.business_events USING btree (assignee_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_business_events_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_events_business ON public.business_events USING btree (business_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_business_events_business_range; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_events_business_range ON public.business_events USING btree (business_id, starts_at, ends_at) WHERE (deleted_at IS NULL);


--
-- Name: idx_business_events_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_events_category ON public.business_events USING btree (business_id, category) WHERE (deleted_at IS NULL);


--
-- Name: idx_business_faqs_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_faqs_business ON public.business_faqs USING btree (business_id);


--
-- Name: idx_business_feature_settings_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_feature_settings_business_id ON public.business_feature_settings USING btree (business_id);


--
-- Name: idx_business_feature_usage_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_feature_usage_business_id ON public.business_feature_usage USING btree (business_id);


--
-- Name: idx_business_feature_usage_month_year; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_feature_usage_month_year ON public.business_feature_usage USING btree (month_year);


--
-- Name: idx_business_gallery_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_gallery_business ON public.business_gallery USING btree (business_id);


--
-- Name: idx_business_goals_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_goals_business ON public.business_goals USING btree (business_id);


--
-- Name: idx_business_holidays_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_holidays_business_id ON public.business_holidays USING btree (business_id);


--
-- Name: idx_business_holidays_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_holidays_date ON public.business_holidays USING btree (date);


--
-- Name: idx_business_hours_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_hours_business ON public.business_hours USING btree (business_id);


--
-- Name: idx_business_integrations_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_integrations_business_id ON public.business_integrations USING btree (business_id);


--
-- Name: idx_business_integrations_environment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_integrations_environment ON public.business_integrations USING btree (environment);


--
-- Name: idx_business_integrations_integration_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_integrations_integration_type ON public.business_integrations USING btree (integration_type);


--
-- Name: idx_business_integrations_is_connected; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_integrations_is_connected ON public.business_integrations USING btree (is_connected);


--
-- Name: idx_business_integrations_is_enabled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_integrations_is_enabled ON public.business_integrations USING btree (is_enabled);


--
-- Name: idx_business_integrations_production_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_integrations_production_owner ON public.business_integrations USING btree (production_owner_id);


--
-- Name: idx_business_invoice_payment_links_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoice_payment_links_business ON public.business_invoice_payment_links USING btree (business_id, created_at DESC);


--
-- Name: idx_business_invoice_payment_links_invoice; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoice_payment_links_invoice ON public.business_invoice_payment_links USING btree (invoice_id, created_at DESC);


--
-- Name: idx_business_invoices_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoices_business ON public.business_invoices USING btree (business_id);


--
-- Name: idx_business_invoices_business_client_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoices_business_client_email ON public.business_invoices USING btree (business_id, lower((client_email)::text)) WHERE (client_email IS NOT NULL);


--
-- Name: idx_business_invoices_due_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoices_due_date ON public.business_invoices USING btree (due_date) WHERE ((due_date IS NOT NULL) AND ((status)::text <> ALL ((ARRAY['paid'::character varying, 'cancelled'::character varying])::text[])));


--
-- Name: idx_business_invoices_payment_reminders; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoices_payment_reminders ON public.business_invoices USING btree (due_date) WHERE (((status)::text = ANY ((ARRAY['sent'::character varying, 'partial'::character varying, 'overdue'::character varying])::text[])) AND (client_email IS NOT NULL));


--
-- Name: idx_business_invoices_public_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoices_public_token ON public.business_invoices USING btree (public_token) WHERE (public_token IS NOT NULL);


--
-- Name: idx_business_invoices_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoices_status ON public.business_invoices USING btree (status);


--
-- Name: idx_business_invoices_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoices_user ON public.business_invoices USING btree (user_id);


--
-- Name: idx_business_invoices_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_invoices_user_id ON public.business_invoices USING btree (user_id) WHERE (business_id IS NULL);


--
-- Name: idx_business_leads_assigned_to; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_leads_assigned_to ON public.business_leads USING btree (assigned_to_id);


--
-- Name: idx_business_leads_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_leads_business_id ON public.business_leads USING btree (business_id);


--
-- Name: idx_business_leads_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_leads_created_at ON public.business_leads USING btree (created_at DESC);


--
-- Name: idx_business_leads_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_leads_customer_id ON public.business_leads USING btree (customer_id);


--
-- Name: idx_business_leads_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_leads_status ON public.business_leads USING btree (status);


--
-- Name: idx_business_loyalty_tiers_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_loyalty_tiers_business_id ON public.business_loyalty_tiers USING btree (business_id);


--
-- Name: idx_business_media_assets_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_media_assets_business ON public.business_media_assets USING btree (business_id);


--
-- Name: idx_business_members_role_audit; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_members_role_audit ON public.business_members USING btree (business_id, role_updated_by, role_updated_at DESC);


--
-- Name: idx_business_members_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_members_status ON public.business_members USING btree (business_id, member_id, status) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_business_message_attachments_message_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_message_attachments_message_id ON public.business_message_attachments USING btree (message_id);


--
-- Name: idx_business_message_attachments_message_recent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_message_attachments_message_recent ON public.business_message_attachments USING btree (message_id, created_at, id);


--
-- Name: idx_business_messages_conversation_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_messages_conversation_id ON public.business_messages USING btree (conversation_id);


--
-- Name: idx_business_messages_conversation_recent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_messages_conversation_recent ON public.business_messages USING btree (conversation_id, created_at DESC, id DESC) WHERE (deleted_at IS NULL);


--
-- Name: idx_business_messages_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_messages_created_at ON public.business_messages USING btree (created_at DESC);


--
-- Name: idx_business_messages_deleted_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_messages_deleted_at ON public.business_messages USING btree (deleted_at) WHERE (deleted_at IS NULL);


--
-- Name: idx_business_messages_legacy; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_messages_legacy ON public.business_messages USING btree (legacy_message_id) WHERE (legacy_message_id IS NOT NULL);


--
-- Name: idx_business_messages_sender_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_messages_sender_type ON public.business_messages USING btree (sender_type);


--
-- Name: idx_business_payment_methods_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_payment_methods_business_id ON public.business_payment_methods USING btree (business_id);


--
-- Name: idx_business_payment_methods_is_enabled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_payment_methods_is_enabled ON public.business_payment_methods USING btree (is_enabled);


--
-- Name: idx_business_payment_methods_is_primary; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_payment_methods_is_primary ON public.business_payment_methods USING btree (is_primary);


--
-- Name: idx_business_policies_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_policies_business ON public.business_policies USING btree (business_id);


--
-- Name: idx_business_product_gallery_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_gallery_product ON public.business_product_gallery USING btree (product_id);


--
-- Name: idx_business_product_inventory_variant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_inventory_variant ON public.business_product_inventory USING btree (variant_id);


--
-- Name: idx_business_product_low_stock_alerts_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_low_stock_alerts_active ON public.business_product_low_stock_alerts USING btree (is_active);


--
-- Name: idx_business_product_reviews_approved; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_reviews_approved ON public.business_product_reviews USING btree (is_approved);


--
-- Name: idx_business_product_reviews_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_reviews_customer ON public.business_product_reviews USING btree (customer_id);


--
-- Name: idx_business_product_reviews_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_reviews_product ON public.business_product_reviews USING btree (product_id);


--
-- Name: idx_business_product_stock_history_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_stock_history_date ON public.business_product_stock_history USING btree (created_at DESC);


--
-- Name: idx_business_product_stock_history_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_stock_history_reference ON public.business_product_stock_history USING btree (reference_type, reference_id) WHERE (reference_type IS NOT NULL);


--
-- Name: idx_business_product_stock_history_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_stock_history_type ON public.business_product_stock_history USING btree (change_type);


--
-- Name: idx_business_product_stock_history_variant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_stock_history_variant ON public.business_product_stock_history USING btree (variant_id);


--
-- Name: idx_business_product_variants_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_product_variants_product ON public.business_product_variants USING btree (product_id);


--
-- Name: idx_business_products_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_products_active ON public.business_products USING btree (is_active);


--
-- Name: idx_business_products_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_products_business ON public.business_products USING btree (business_id);


--
-- Name: idx_business_products_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_products_category ON public.business_products USING btree (category);


--
-- Name: idx_business_products_deleted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_products_deleted ON public.business_products USING btree (deleted_at);


--
-- Name: idx_business_products_marketplace; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_products_marketplace ON public.business_products USING btree (marketplace_product_id) WHERE (marketplace_product_id IS NOT NULL);


--
-- Name: idx_business_quotes_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_business_quotes_client_request ON public.business_quotes USING btree (business_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: idx_business_quotes_response_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_quotes_response_request ON public.business_quotes USING btree (response_client_request_id) WHERE (response_client_request_id IS NOT NULL);


--
-- Name: idx_business_revenue_summary_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_revenue_summary_business_id ON public.business_revenue_summary USING btree (business_id);


--
-- Name: idx_business_revenue_summary_period; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_revenue_summary_period ON public.business_revenue_summary USING btree (period);


--
-- Name: idx_business_reviews_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_reviews_active ON public.business_reviews USING btree (business_id, created_at DESC);


--
-- Name: idx_business_reviews_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_reviews_business_id ON public.business_reviews USING btree (business_id);


--
-- Name: idx_business_reviews_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_reviews_created_at ON public.business_reviews USING btree (created_at DESC);


--
-- Name: idx_business_reviews_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_reviews_customer_id ON public.business_reviews USING btree (customer_id);


--
-- Name: idx_business_reviews_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_reviews_helper ON public.business_reviews USING btree (helper_id) WHERE (helper_id IS NOT NULL);


--
-- Name: idx_business_reviews_hidden; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_reviews_hidden ON public.business_reviews USING btree (business_id) WHERE (is_hidden = true);


--
-- Name: idx_business_reviews_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_reviews_job ON public.business_reviews USING btree (job_id) WHERE (job_id IS NOT NULL);


--
-- Name: idx_business_reviews_lead_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_reviews_lead_id ON public.business_reviews USING btree (lead_id);


--
-- Name: idx_business_reviews_rating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_reviews_rating ON public.business_reviews USING btree (rating);


--
-- Name: idx_business_reviews_unique_customer_lead; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_business_reviews_unique_customer_lead ON public.business_reviews USING btree (customer_id, lead_id) WHERE (lead_id IS NOT NULL);


--
-- Name: idx_business_service_availability_day_of_week; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_availability_day_of_week ON public.business_service_availability USING btree (day_of_week);


--
-- Name: idx_business_service_availability_service_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_business_service_availability_service_day ON public.business_service_availability USING btree (service_id, day_of_week) WHERE (staff_id IS NULL);


--
-- Name: idx_business_service_availability_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_availability_service_id ON public.business_service_availability USING btree (service_id);


--
-- Name: idx_business_service_availability_staff_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_availability_staff_id ON public.business_service_availability USING btree (staff_id);


--
-- Name: idx_business_service_availability_staff_service_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_business_service_availability_staff_service_day ON public.business_service_availability USING btree (staff_id, service_id, day_of_week) WHERE (staff_id IS NOT NULL);


--
-- Name: idx_business_service_blocked_times_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_blocked_times_business_id ON public.business_service_blocked_times USING btree (business_id);


--
-- Name: idx_business_service_blocked_times_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_blocked_times_service_id ON public.business_service_blocked_times USING btree (service_id);


--
-- Name: idx_business_service_blocked_times_staff_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_blocked_times_staff_id ON public.business_service_blocked_times USING btree (staff_id);


--
-- Name: idx_business_service_blocked_times_time_range; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_blocked_times_time_range ON public.business_service_blocked_times USING btree (start_time, end_time);


--
-- Name: idx_business_service_metrics_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_metrics_business_id ON public.business_service_metrics USING btree (business_id);


--
-- Name: idx_business_service_metrics_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_metrics_date ON public.business_service_metrics USING btree (date DESC);


--
-- Name: idx_business_service_metrics_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_metrics_service_id ON public.business_service_metrics USING btree (service_id);


--
-- Name: idx_business_service_policies_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_policies_business_id ON public.business_service_policies USING btree (business_id);


--
-- Name: idx_business_service_policies_is_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_policies_is_active ON public.business_service_policies USING btree (is_active);


--
-- Name: idx_business_service_policies_policy_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_policies_policy_type ON public.business_service_policies USING btree (policy_type);


--
-- Name: idx_business_service_policies_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_policies_service_id ON public.business_service_policies USING btree (service_id);


--
-- Name: idx_business_service_staff_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_staff_service_id ON public.business_service_staff USING btree (service_id);


--
-- Name: idx_business_service_staff_staff_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_service_staff_staff_id ON public.business_service_staff USING btree (staff_id);


--
-- Name: idx_business_services_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_services_business ON public.business_services USING btree (business_id);


--
-- Name: idx_business_services_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_services_business_id ON public.business_services USING btree (business_id);


--
-- Name: idx_business_services_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_services_created_at ON public.business_services USING btree (created_at DESC);


--
-- Name: idx_business_services_deleted_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_services_deleted_at ON public.business_services USING btree (deleted_at) WHERE (deleted_at IS NULL);


--
-- Name: idx_business_services_is_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_services_is_active ON public.business_services USING btree (is_active);


--
-- Name: idx_business_shift_swap_requests_business_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_shift_swap_requests_business_status ON public.business_shift_swap_requests USING btree (business_id, status, created_at DESC);


--
-- Name: idx_business_shift_swap_requests_participants; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_shift_swap_requests_participants ON public.business_shift_swap_requests USING btree (business_id, requester_user_id, target_user_id);


--
-- Name: idx_business_skills_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_skills_business_id ON public.business_skills USING btree (business_id);


--
-- Name: idx_business_skills_required; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_skills_required ON public.business_skills USING btree (is_required) WHERE (is_required = true);


--
-- Name: idx_business_skills_skill_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_skills_skill_id ON public.business_skills USING btree (skill_id);


--
-- Name: idx_business_staff_availability_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_staff_availability_lookup ON public.business_staff_availability USING btree (business_id, user_id, day_of_week, start_time);


--
-- Name: idx_business_staff_shifts_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_staff_shifts_active ON public.business_staff_shifts USING btree (business_id, shift_date) WHERE (cancelled_at IS NULL);


--
-- Name: idx_business_tax_est_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_tax_est_due ON public.business_tax_estimates USING btree (due_date) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_business_tax_est_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_tax_est_user ON public.business_tax_estimates USING btree (user_id);


--
-- Name: idx_business_webhooks_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_webhooks_business_id ON public.business_webhooks USING btree (business_id);


--
-- Name: idx_business_webhooks_environment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_webhooks_environment ON public.business_webhooks USING btree (environment);


--
-- Name: idx_business_webhooks_is_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_webhooks_is_active ON public.business_webhooks USING btree (is_active);


--
-- Name: idx_business_webhooks_secret_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_business_webhooks_secret_hash ON public.business_webhooks USING btree (webhook_secret_hash);


--
-- Name: idx_businesses_address_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_address_country ON public.businesses USING btree (address_country);


--
-- Name: idx_businesses_admin_notes; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_admin_notes ON public.businesses USING btree (id) WHERE (admin_notes IS NOT NULL);


--
-- Name: idx_businesses_admin_reviewed_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_admin_reviewed_at ON public.businesses USING btree (admin_reviewed_at DESC) WHERE (admin_reviewed_at IS NOT NULL);


--
-- Name: idx_businesses_business_mode; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_business_mode ON public.businesses USING btree (business_mode) WHERE ((business_mode IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: idx_businesses_cover_image_url; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_cover_image_url ON public.businesses USING btree (cover_image_url) WHERE (cover_image_url IS NOT NULL);


--
-- Name: idx_businesses_deleted_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_deleted_at ON public.businesses USING btree (deleted_at);


--
-- Name: idx_businesses_ein_blind_index; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_ein_blind_index ON public.businesses USING btree (ein_blind_index) WHERE (ein_blind_index IS NOT NULL);


--
-- Name: idx_businesses_hidden_by_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_hidden_by_admin ON public.businesses USING btree (is_hidden_by_admin) WHERE (is_hidden_by_admin = true);


--
-- Name: idx_businesses_industry_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_industry_category ON public.businesses USING btree (industry_category) WHERE ((industry_category IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: idx_businesses_kind_visibility; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_kind_visibility ON public.businesses USING btree (business_kind, setup_status, is_active, is_listed) WHERE (deleted_at IS NULL);


--
-- Name: idx_businesses_listed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_listed ON public.businesses USING btree (is_listed) WHERE (is_active = true);


--
-- Name: idx_businesses_one_primary; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_businesses_one_primary ON public.businesses USING btree (user_id) WHERE (is_primary = true);


--
-- Name: idx_businesses_owner_creation_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_businesses_owner_creation_key ON public.businesses USING btree (user_id, creation_idempotency_key) WHERE (creation_idempotency_key IS NOT NULL);


--
-- Name: idx_businesses_profile_slug; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_profile_slug ON public.businesses USING btree (profile_slug) WHERE (profile_slug IS NOT NULL);


--
-- Name: idx_businesses_service_geo; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_service_geo ON public.businesses USING btree (service_lat, service_lng) WHERE ((service_lat IS NOT NULL) AND (service_lng IS NOT NULL));


--
-- Name: idx_businesses_stripe_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_businesses_stripe_account ON public.businesses USING btree (stripe_account_id) WHERE (stripe_account_id IS NOT NULL);


--
-- Name: idx_businesses_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_businesses_user_id ON public.businesses USING btree (user_id);


--
-- Name: idx_cae_campaign_event; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cae_campaign_event ON public.campaign_analytics_events USING btree (campaign_id, event_type, occurred_at DESC);


--
-- Name: idx_cae_occurred; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cae_occurred ON public.campaign_analytics_events USING btree (occurred_at DESC);


--
-- Name: idx_cagr_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cagr_conversation ON public.chat_agreements USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_cagr_guest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cagr_guest ON public.chat_agreements USING btree (guest_session_id) WHERE (guest_session_id IS NOT NULL);


--
-- Name: idx_cagr_parent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cagr_parent ON public.chat_agreements USING btree (parent_agreement_id) WHERE (parent_agreement_id IS NOT NULL);


--
-- Name: idx_cagr_resp_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cagr_resp_agreement ON public.chat_agreement_responses USING btree (agreement_id);


--
-- Name: idx_cagr_resp_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cagr_resp_created ON public.chat_agreement_responses USING btree (created_at DESC);


--
-- Name: idx_cal_audit_appointment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cal_audit_appointment ON public.calendar_audit_log USING btree (appointment_id);


--
-- Name: idx_cal_audit_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cal_audit_created ON public.calendar_audit_log USING btree (created_at DESC);


--
-- Name: idx_cal_audit_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cal_audit_user ON public.calendar_audit_log USING btree (user_id);


--
-- Name: idx_cal_notif_appointment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cal_notif_appointment ON public.calendar_notifications USING btree (appointment_id);


--
-- Name: idx_cal_notif_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cal_notif_due ON public.calendar_notifications USING btree (scheduled_send_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_cal_notif_retry_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cal_notif_retry_due ON public.calendar_notifications USING btree (status, next_attempt_at, attempts) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'failed'::character varying])::text[]));


--
-- Name: idx_cal_notif_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cal_notif_status ON public.calendar_notifications USING btree (status);


--
-- Name: idx_cal_notif_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cal_notif_user ON public.calendar_notifications USING btree (user_id);


--
-- Name: idx_cal_notif_user_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cal_notif_user_status ON public.calendar_notifications USING btree (user_id, status);


--
-- Name: idx_callback_requests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_callback_requests_status ON public.support_callback_requests USING btree (status, created_at DESC);


--
-- Name: idx_callback_requests_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_callback_requests_user ON public.support_callback_requests USING btree (user_id, created_at DESC);


--
-- Name: idx_campaign_approval_decisions_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_campaign_approval_decisions_order ON public.logistics_campaign_approval_decisions USING btree (pooled_order_id, created_at DESC);


--
-- Name: idx_cancel_audit_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancel_audit_by ON public.cancellation_audit_log USING btree (cancelled_by_id);


--
-- Name: idx_cancel_audit_counterparty; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancel_audit_counterparty ON public.cancellation_audit_log USING btree (counterparty_id);


--
-- Name: idx_cancel_audit_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancel_audit_created_at ON public.cancellation_audit_log USING btree (created_at);


--
-- Name: idx_cancel_audit_fee_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancel_audit_fee_status ON public.cancellation_audit_log USING btree (fee_status) WHERE ((fee_status)::text <> 'none'::text);


--
-- Name: idx_cancel_audit_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancel_audit_job ON public.cancellation_audit_log USING btree (job_id);


--
-- Name: idx_cancel_fees_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancel_fees_job ON public.cancellation_fees USING btree (job_id);


--
-- Name: idx_cancel_fees_payee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancel_fees_payee ON public.cancellation_fees USING btree (payee_id);


--
-- Name: idx_cancel_fees_payer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancel_fees_payer ON public.cancellation_fees USING btree (payer_id);


--
-- Name: idx_cancel_fees_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancel_fees_status ON public.cancellation_fees USING btree (status);


--
-- Name: idx_cancellation_audit_log_impersonated_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cancellation_audit_log_impersonated_by ON public.cancellation_audit_log USING btree (impersonated_by);


--
-- Name: idx_canned_responses_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_canned_responses_active ON public.canned_responses USING btree (is_active);


--
-- Name: idx_canned_responses_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_canned_responses_business ON public.canned_responses USING btree (business_id);


--
-- Name: idx_canned_responses_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_canned_responses_category ON public.canned_responses USING btree (category);


--
-- Name: idx_canned_responses_language; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_canned_responses_language ON public.canned_responses USING btree (language);


--
-- Name: idx_canned_responses_shortcut; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_canned_responses_shortcut ON public.canned_responses USING btree (shortcut);


--
-- Name: idx_career_access_log_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_access_log_business ON public.career_profile_access_log USING btree (business_id, context, created_at DESC);


--
-- Name: idx_career_access_log_subject; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_access_log_subject ON public.career_profile_access_log USING btree (subject_user_id, created_at DESC);


--
-- Name: idx_career_ai_runs_cache; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_ai_runs_cache ON public.career_ai_runs USING btree (purpose, input_hash) WHERE used;


--
-- Name: idx_career_ai_runs_opening; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_ai_runs_opening ON public.career_ai_runs USING btree (opening_id, purpose, created_at DESC);


--
-- Name: idx_career_application_events_app; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_application_events_app ON public.career_application_events USING btree (application_id, created_at);


--
-- Name: idx_career_applications_open_email_v2; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_career_applications_open_email_v2 ON public.career_applications USING btree (opening_id, lower(applicant_email)) WHERE (stage <> ALL (ARRAY['withdrawn'::text, 'rejected'::text, 'offer_declined'::text, 'closed_unfilled'::text]));


--
-- Name: idx_career_applications_open_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_career_applications_open_user ON public.career_applications USING btree (opening_id, user_id) WHERE ((user_id IS NOT NULL) AND (stage <> ALL (ARRAY['withdrawn'::text, 'rejected'::text, 'offer_declined'::text, 'closed_unfilled'::text])));


--
-- Name: idx_career_applications_opening_stage; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_applications_opening_stage ON public.career_applications USING btree (opening_id, stage, created_at DESC);


--
-- Name: idx_career_applications_retention; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_applications_retention ON public.career_applications USING btree (retention_until) WHERE ((anonymized_at IS NULL) AND (retention_until IS NOT NULL));


--
-- Name: idx_career_applications_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_applications_user ON public.career_applications USING btree (user_id, created_at DESC) WHERE (user_id IS NOT NULL);


--
-- Name: idx_career_background_checks_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_background_checks_user ON public.career_background_checks USING btree (user_id, created_at DESC);


--
-- Name: idx_career_boosts_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_boosts_active ON public.career_boosts USING btree (status, ends_at);


--
-- Name: idx_career_candidate_alerts_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_candidate_alerts_business ON public.career_candidate_alerts USING btree (business_id) WHERE (NOT paused);


--
-- Name: idx_career_company_answers_question; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_company_answers_question ON public.career_company_answers USING btree (question_id, status);


--
-- Name: idx_career_company_questions_public; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_company_questions_public ON public.career_company_questions USING btree (business_id, status, created_at DESC);


--
-- Name: idx_career_company_reviews_public; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_company_reviews_public ON public.career_company_reviews USING btree (business_id, status, created_at DESC);


--
-- Name: idx_career_email_outbox_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_email_outbox_pending ON public.career_email_outbox USING btree (created_at) WHERE (status = 'pending'::text);


--
-- Name: idx_career_employer_follows_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_employer_follows_business ON public.career_employer_follows USING btree (business_id) WHERE (business_id IS NOT NULL);


--
-- Name: idx_career_fact_disputes_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_fact_disputes_open ON public.career_fact_disputes USING btree (status, due_at) WHERE (status = 'open'::text);


--
-- Name: idx_career_fairness_reports_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_fairness_reports_scope ON public.career_fairness_reports USING btree (scope_type, scope_ref, period_end DESC);


--
-- Name: idx_career_guest_requests_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_guest_requests_email ON public.career_guest_apply_requests USING btree (lower(email), created_at DESC);


--
-- Name: idx_career_guest_requests_ip; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_guest_requests_ip ON public.career_guest_apply_requests USING btree (ip_hash, created_at DESC);


--
-- Name: idx_career_interview_availability_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_interview_availability_user ON public.career_interview_availability USING btree (user_id, business_id);


--
-- Name: idx_career_interview_notes_interview; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_interview_notes_interview ON public.career_interview_notes USING btree (interview_id);


--
-- Name: idx_career_interview_proposals_app; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_interview_proposals_app ON public.career_interview_proposals USING btree (application_id, status);


--
-- Name: idx_career_interviews_app; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_interviews_app ON public.career_interviews USING btree (application_id, scheduled_at);


--
-- Name: idx_career_interviews_interviewer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_interviews_interviewer ON public.career_interviews USING btree (interviewer_user_id, scheduled_at) WHERE (cancelled_at IS NULL);


--
-- Name: idx_career_interviews_upcoming; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_interviews_upcoming ON public.career_interviews USING btree (scheduled_at) WHERE ((cancelled_at IS NULL) AND (status = 'scheduled'::text));


--
-- Name: idx_career_invitations_business_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_invitations_business_day ON public.career_invitations USING btree (business_id, created_at DESC);


--
-- Name: idx_career_invitations_pair; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_invitations_pair ON public.career_invitations USING btree (business_id, user_id, created_at DESC);


--
-- Name: idx_career_invitations_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_invitations_user ON public.career_invitations USING btree (user_id, status, created_at DESC);


--
-- Name: idx_career_job_alerts_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_job_alerts_due ON public.career_job_alerts USING btree (frequency, last_checked_at) WHERE (NOT paused);


--
-- Name: idx_career_job_alerts_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_job_alerts_user ON public.career_job_alerts USING btree (user_id);


--
-- Name: idx_career_message_templates_biz; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_message_templates_biz ON public.career_message_templates USING btree (business_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_career_messages_sender; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_messages_sender ON public.career_messages USING btree (sender_user_id, created_at DESC);


--
-- Name: idx_career_messages_thread; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_messages_thread ON public.career_messages USING btree (thread_id, created_at);


--
-- Name: idx_career_offers_app; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_offers_app ON public.career_offers USING btree (application_id, created_at DESC);


--
-- Name: idx_career_offers_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_offers_expiry ON public.career_offers USING btree (expires_at) WHERE ((status = 'pending'::text) AND (expires_at IS NOT NULL));


--
-- Name: idx_career_offers_one_live; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_career_offers_one_live ON public.career_offers USING btree (application_id) WHERE (status = ANY (ARRAY['pending'::text, 'awaiting_approval'::text]));


--
-- Name: idx_career_onboarding_runs_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_onboarding_runs_business ON public.career_onboarding_runs USING btree (business_id, status);


--
-- Name: idx_career_opening_reports_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_opening_reports_open ON public.career_opening_reports USING btree (status, created_at DESC);


--
-- Name: idx_career_openings_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_openings_business ON public.career_openings USING btree (business_id, status) WHERE (business_id IS NOT NULL);


--
-- Name: idx_career_openings_business_slug; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_career_openings_business_slug ON public.career_openings USING btree (business_id, slug) WHERE (employer_type = 'business'::text);


--
-- Name: idx_career_openings_facets; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_openings_facets ON public.career_openings USING btree (industry, experience_level) WHERE (status = 'open'::text);


--
-- Name: idx_career_openings_locations; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_openings_locations ON public.career_openings USING gin (location_ids);


--
-- Name: idx_career_openings_platform_slug; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_career_openings_platform_slug ON public.career_openings USING btree (slug) WHERE (employer_type = 'platform'::text);


--
-- Name: idx_career_openings_promoted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_openings_promoted ON public.career_openings USING btree (promoted_until) WHERE (promoted_until IS NOT NULL);


--
-- Name: idx_career_openings_public; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_openings_public ON public.career_openings USING btree (status, workplace_type, country_code, department) WHERE (status = 'open'::text);


--
-- Name: idx_career_openings_public_v2; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_openings_public_v2 ON public.career_openings USING btree (status, moderation_status, updated_at DESC, id DESC) WHERE (status = 'open'::text);


--
-- Name: idx_career_openings_published; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_openings_published ON public.career_openings USING btree (published_at DESC, id DESC) WHERE ((status = 'open'::text) AND (moderation_status = 'ok'::text));


--
-- Name: idx_career_openings_search_tsv; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_openings_search_tsv ON public.career_openings USING gin (search_tsv);


--
-- Name: idx_career_openings_title_trgm; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_openings_title_trgm ON public.career_openings USING gin (title public.gin_trgm_ops);


--
-- Name: idx_career_profile_education_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_profile_education_user ON public.career_profile_education USING btree (user_id, "position");


--
-- Name: idx_career_profile_facts_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_profile_facts_user ON public.career_profile_facts USING btree (user_id, fact_type);


--
-- Name: idx_career_profile_licenses_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_profile_licenses_user ON public.career_profile_licenses USING btree (user_id, "position");


--
-- Name: idx_career_profile_work_history_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_profile_work_history_user ON public.career_profile_work_history USING btree (user_id, "position");


--
-- Name: idx_career_profiles_searchable; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_profiles_searchable ON public.career_profiles USING btree (postal_centroid_id) WHERE (visibility = 'searchable'::text);


--
-- Name: idx_career_profiles_skills; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_profiles_skills ON public.career_profiles USING gin (skill_codes);


--
-- Name: idx_career_referral_commissions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_referral_commissions_status ON public.career_referral_commissions USING btree (status, created_at);


--
-- Name: idx_career_salary_reports_title; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_salary_reports_title ON public.career_salary_reports USING btree (job_title_norm, country_code) WHERE (status = 'published'::text);


--
-- Name: idx_career_saved_jobs_opening; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_saved_jobs_opening ON public.career_saved_jobs USING btree (opening_id);


--
-- Name: idx_career_screener_questions_opening; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_screener_questions_opening ON public.career_screener_questions USING btree (opening_id, "position");


--
-- Name: idx_career_share_events_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_career_share_events_user ON public.career_profile_share_events USING btree (user_id, created_at DESC);


--
-- Name: idx_cart_approvals_cart; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cart_approvals_cart ON public.cart_approvals USING btree (cart_id);


--
-- Name: idx_cart_approvals_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cart_approvals_customer ON public.cart_approvals USING btree (customer_id);


--
-- Name: idx_cart_approvals_shared_cart; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cart_approvals_shared_cart ON public.cart_approvals USING btree (shared_cart_id);


--
-- Name: idx_cart_approvals_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cart_approvals_status ON public.cart_approvals USING btree (status);


--
-- Name: idx_cart_items_cart_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cart_items_cart_id ON public.shopping_cart_items USING btree (cart_id);


--
-- Name: idx_cart_items_product_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cart_items_product_id ON public.shopping_cart_items USING btree (product_id);


