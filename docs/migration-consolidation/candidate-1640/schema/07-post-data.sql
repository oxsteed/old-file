--
-- Name: helper_skill_endorsements helper_skill_endorsements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skill_endorsements
    ADD CONSTRAINT helper_skill_endorsements_pkey PRIMARY KEY (id);


--
-- Name: helper_skills helper_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skills
    ADD CONSTRAINT helper_skills_pkey PRIMARY KEY (id);


--
-- Name: helper_skills helper_skills_user_id_category_id_skill_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skills
    ADD CONSTRAINT helper_skills_user_id_category_id_skill_name_key UNIQUE (user_id, category_id, skill_name);


--
-- Name: helper_work_updates helper_work_updates_helper_id_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_work_updates
    ADD CONSTRAINT helper_work_updates_helper_id_request_id_key UNIQUE (helper_id, request_id);


--
-- Name: helper_work_updates helper_work_updates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_work_updates
    ADD CONSTRAINT helper_work_updates_pkey PRIMARY KEY (id);


--
-- Name: home_tasks home_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.home_tasks
    ADD CONSTRAINT home_tasks_pkey PRIMARY KEY (id);


--
-- Name: household_contacts household_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_contacts
    ADD CONSTRAINT household_contacts_pkey PRIMARY KEY (id);


--
-- Name: household_delegation_activity household_delegation_activity_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_delegation_activity
    ADD CONSTRAINT household_delegation_activity_pkey PRIMARY KEY (id);


--
-- Name: household_delegations household_delegations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_delegations
    ADD CONSTRAINT household_delegations_pkey PRIMARY KEY (id);


--
-- Name: household_documents household_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_documents
    ADD CONSTRAINT household_documents_pkey PRIMARY KEY (id);


--
-- Name: household_spending_approvals household_spending_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_spending_approvals
    ADD CONSTRAINT household_spending_approvals_pkey PRIMARY KEY (id);


--
-- Name: household_tasks household_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_tasks
    ADD CONSTRAINT household_tasks_pkey PRIMARY KEY (id);


--
-- Name: household_templates household_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_templates
    ADD CONSTRAINT household_templates_pkey PRIMARY KEY (id);


--
-- Name: household_visit_preps household_visit_preps_booking_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_visit_preps
    ADD CONSTRAINT household_visit_preps_booking_id_key UNIQUE (booking_id);


--
-- Name: household_visit_preps household_visit_preps_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.household_visit_preps
    ADD CONSTRAINT household_visit_preps_pkey PRIMARY KEY (id);


--
-- Name: identity_verifications identity_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.identity_verifications
    ADD CONSTRAINT identity_verifications_pkey PRIMARY KEY (id);


--
-- Name: identity_verifications identity_verifications_stripe_verification_session_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.identity_verifications
    ADD CONSTRAINT identity_verifications_stripe_verification_session_id_key UNIQUE (stripe_verification_session_id);


--
-- Name: incident_log incident_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_log
    ADD CONSTRAINT incident_log_pkey PRIMARY KEY (id);


--
-- Name: incident_notes incident_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_notes
    ADD CONSTRAINT incident_notes_pkey PRIMARY KEY (id);


--
-- Name: incident_watermarks incident_watermarks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_watermarks
    ADD CONSTRAINT incident_watermarks_pkey PRIMARY KEY (consumer);


--
-- Name: instant_payouts instant_payouts_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.instant_payouts
    ADD CONSTRAINT instant_payouts_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: instant_payouts instant_payouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.instant_payouts
    ADD CONSTRAINT instant_payouts_pkey PRIMARY KEY (id);


--
-- Name: intro_requests intro_requests_customer_id_helper_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.intro_requests
    ADD CONSTRAINT intro_requests_customer_id_helper_id_key UNIQUE (customer_id, helper_id);


--
-- Name: intro_requests intro_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.intro_requests
    ADD CONSTRAINT intro_requests_pkey PRIMARY KEY (id);


--
-- Name: inventory_allocations inventory_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_allocations
    ADD CONSTRAINT inventory_allocations_pkey PRIMARY KEY (id);


--
-- Name: inventory_receipts inventory_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_receipts
    ADD CONSTRAINT inventory_receipts_pkey PRIMARY KEY (id);


--
-- Name: inventory_receipts inventory_receipts_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_receipts
    ADD CONSTRAINT inventory_receipts_reference_key UNIQUE (reference);


--
-- Name: investigation_access_grants investigation_access_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investigation_access_grants
    ADD CONSTRAINT investigation_access_grants_pkey PRIMARY KEY (id);


--
-- Name: investment_agreement_versions investment_agreement_versions_opportunity_id_version_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_agreement_versions
    ADD CONSTRAINT investment_agreement_versions_opportunity_id_version_number_key UNIQUE (opportunity_id, version_number);


--
-- Name: investment_agreement_versions investment_agreement_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_agreement_versions
    ADD CONSTRAINT investment_agreement_versions_pkey PRIMARY KEY (id);


--
-- Name: investment_amendments investment_amendments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_amendments
    ADD CONSTRAINT investment_amendments_pkey PRIMARY KEY (id);


--
-- Name: investment_closing_approvals investment_closing_approvals_opportunity_id_stage_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_closing_approvals
    ADD CONSTRAINT investment_closing_approvals_opportunity_id_stage_key UNIQUE (opportunity_id, stage);


--
-- Name: investment_closing_approvals investment_closing_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_closing_approvals
    ADD CONSTRAINT investment_closing_approvals_pkey PRIMARY KEY (id);


--
-- Name: investment_commitment_lots investment_commitment_lots_commitment_id_lot_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitment_lots
    ADD CONSTRAINT investment_commitment_lots_commitment_id_lot_id_key UNIQUE (commitment_id, lot_id);


--
-- Name: investment_commitment_lots investment_commitment_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitment_lots
    ADD CONSTRAINT investment_commitment_lots_pkey PRIMARY KEY (id);


--
-- Name: investment_commitments investment_commitments_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitments
    ADD CONSTRAINT investment_commitments_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: investment_commitments investment_commitments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_commitments
    ADD CONSTRAINT investment_commitments_pkey PRIMARY KEY (id);


--
-- Name: investment_distributions investment_distributions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_distributions
    ADD CONSTRAINT investment_distributions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: investment_distributions investment_distributions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_distributions
    ADD CONSTRAINT investment_distributions_pkey PRIMARY KEY (id);


--
-- Name: investment_documents investment_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_documents
    ADD CONSTRAINT investment_documents_pkey PRIMARY KEY (id);


--
-- Name: investment_ledger_entries investment_ledger_entries_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_ledger_entries
    ADD CONSTRAINT investment_ledger_entries_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: investment_ledger_entries investment_ledger_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_ledger_entries
    ADD CONSTRAINT investment_ledger_entries_pkey PRIMARY KEY (id);


--
-- Name: investment_opportunities investment_opportunities_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunities
    ADD CONSTRAINT investment_opportunities_pkey PRIMARY KEY (id);


--
-- Name: investment_opportunity_questions investment_opportunity_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunity_questions
    ADD CONSTRAINT investment_opportunity_questions_pkey PRIMARY KEY (id);


--
-- Name: investment_opportunity_updates investment_opportunity_updates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_opportunity_updates
    ADD CONSTRAINT investment_opportunity_updates_pkey PRIMARY KEY (id);


--
-- Name: investment_participation_applications investment_participation_applications_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_participation_applications
    ADD CONSTRAINT investment_participation_applications_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: investment_participation_applications investment_participation_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_participation_applications
    ADD CONSTRAINT investment_participation_applications_pkey PRIMARY KEY (id);


--
-- Name: investment_positions investment_positions_commitment_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_positions
    ADD CONSTRAINT investment_positions_commitment_id_key UNIQUE (commitment_id);


--
-- Name: investment_positions investment_positions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_positions
    ADD CONSTRAINT investment_positions_pkey PRIMARY KEY (id);


--
-- Name: investment_proceeds investment_proceeds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_proceeds
    ADD CONSTRAINT investment_proceeds_pkey PRIMARY KEY (id);


--
-- Name: investment_settlements investment_settlements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_settlements
    ADD CONSTRAINT investment_settlements_pkey PRIMARY KEY (id);


--
-- Name: investor_admissions investor_admissions_invitation_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_admissions
    ADD CONSTRAINT investor_admissions_invitation_id_key UNIQUE (invitation_id);


--
-- Name: investor_admissions investor_admissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_admissions
    ADD CONSTRAINT investor_admissions_pkey PRIMARY KEY (id);


--
-- Name: investor_admissions investor_admissions_user_id_email_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_admissions
    ADD CONSTRAINT investor_admissions_user_id_email_key UNIQUE (user_id, email);


--
-- Name: investor_invitations investor_invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_invitations
    ADD CONSTRAINT investor_invitations_pkey PRIMARY KEY (id);


--
-- Name: investor_reporting_audience_events investor_reporting_audience_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_reporting_audience_events
    ADD CONSTRAINT investor_reporting_audience_events_pkey PRIMARY KEY (id);


--
-- Name: investor_reporting_audiences investor_reporting_audiences_grant_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_reporting_audiences
    ADD CONSTRAINT investor_reporting_audiences_grant_unique UNIQUE (grant_id);


--
-- Name: investor_reporting_audiences investor_reporting_audiences_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investor_reporting_audiences
    ADD CONSTRAINT investor_reporting_audiences_pkey PRIMARY KEY (id);


--
-- Name: invoice_audit_log invoice_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_audit_log
    ADD CONSTRAINT invoice_audit_log_pkey PRIMARY KEY (id);


--
-- Name: invoice_delivery_log invoice_delivery_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_delivery_log
    ADD CONSTRAINT invoice_delivery_log_pkey PRIMARY KEY (id);


--
-- Name: invoice_idempotency_log invoice_idempotency_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_idempotency_log
    ADD CONSTRAINT invoice_idempotency_log_pkey PRIMARY KEY (id);


--
-- Name: invoice_idempotency_log invoice_idempotency_log_user_id_idempotency_key_resource_ty_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_idempotency_log
    ADD CONSTRAINT invoice_idempotency_log_user_id_idempotency_key_resource_ty_key UNIQUE (user_id, idempotency_key, resource_type);


--
-- Name: tool_rental_invoices invoice_idempotency_per_booking; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices
    ADD CONSTRAINT invoice_idempotency_per_booking UNIQUE (booking_id, idempotency_key);


--
-- Name: job_change_requests job_change_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_change_requests
    ADD CONSTRAINT job_change_requests_pkey PRIMARY KEY (id);


--
-- Name: job_change_requests job_change_requests_thread_id_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_change_requests
    ADD CONSTRAINT job_change_requests_thread_id_version_key UNIQUE (thread_id, version);


--
-- Name: job_checklist_items job_checklist_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_checklist_items
    ADD CONSTRAINT job_checklist_items_pkey PRIMARY KEY (id);


--
-- Name: job_creation_requests job_creation_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_creation_requests
    ADD CONSTRAINT job_creation_requests_pkey PRIMARY KEY (client_id, client_request_id);


--
-- Name: job_credit_payments job_credit_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_credit_payments
    ADD CONSTRAINT job_credit_payments_pkey PRIMARY KEY (id);


--
-- Name: job_drafts job_drafts_client_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_drafts
    ADD CONSTRAINT job_drafts_client_id_key UNIQUE (client_id);


--
-- Name: job_drafts job_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_drafts
    ADD CONSTRAINT job_drafts_pkey PRIMARY KEY (id);


--
-- Name: job_event_outbox job_event_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_event_outbox
    ADD CONSTRAINT job_event_outbox_pkey PRIMARY KEY (id);


--
-- Name: job_exceptions job_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_exceptions
    ADD CONSTRAINT job_exceptions_pkey PRIMARY KEY (id);


--
-- Name: job_exceptions job_exceptions_unique_report; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_exceptions
    ADD CONSTRAINT job_exceptions_unique_report UNIQUE (job_id, raised_by, request_id);


--
-- Name: job_handbacks job_handbacks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_handbacks
    ADD CONSTRAINT job_handbacks_pkey PRIMARY KEY (id);


--
-- Name: job_kit_definitions job_kit_definitions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_kit_definitions
    ADD CONSTRAINT job_kit_definitions_pkey PRIMARY KEY (id);


--
-- Name: job_matches job_matches_job_id_helper_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_matches
    ADD CONSTRAINT job_matches_job_id_helper_id_key UNIQUE (job_id, helper_id);


--
-- Name: job_matches job_matches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_matches
    ADD CONSTRAINT job_matches_pkey PRIMARY KEY (id);


--
-- Name: job_no_show_reports job_no_show_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_no_show_reports
    ADD CONSTRAINT job_no_show_reports_pkey PRIMARY KEY (id);


--
-- Name: job_payment_reauthorizations job_payment_reauthorizations_job_id_attempt_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_payment_reauthorizations
    ADD CONSTRAINT job_payment_reauthorizations_job_id_attempt_key UNIQUE (job_id, attempt);


--
-- Name: job_payment_reauthorizations job_payment_reauthorizations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_payment_reauthorizations
    ADD CONSTRAINT job_payment_reauthorizations_pkey PRIMARY KEY (id);


--
-- Name: job_rail_switch_requests job_rail_switch_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_rail_switch_requests
    ADD CONSTRAINT job_rail_switch_requests_pkey PRIMARY KEY (id);


--
-- Name: job_reschedule_proposals job_reschedule_proposals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_reschedule_proposals
    ADD CONSTRAINT job_reschedule_proposals_pkey PRIMARY KEY (id);


--
-- Name: job_revisions job_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions
    ADD CONSTRAINT job_revisions_pkey PRIMARY KEY (created_at, id);


--
-- Name: job_revisions_2026_12 job_revisions_2026_12_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions_2026_12
    ADD CONSTRAINT job_revisions_2026_12_pkey PRIMARY KEY (created_at, id);


--
-- Name: job_revisions_2027_01 job_revisions_2027_01_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions_2027_01
    ADD CONSTRAINT job_revisions_2027_01_pkey PRIMARY KEY (created_at, id);


--
-- Name: job_revisions_2027_02 job_revisions_2027_02_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions_2027_02
    ADD CONSTRAINT job_revisions_2027_02_pkey PRIMARY KEY (created_at, id);


--
-- Name: job_revisions_2027_03 job_revisions_2027_03_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions_2027_03
    ADD CONSTRAINT job_revisions_2027_03_pkey PRIMARY KEY (created_at, id);


--
-- Name: job_revisions_default job_revisions_default_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions_default
    ADD CONSTRAINT job_revisions_default_pkey PRIMARY KEY (created_at, id);


--
-- Name: job_sweep_cursors job_sweep_cursors_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_sweep_cursors
    ADD CONSTRAINT job_sweep_cursors_pkey PRIMARY KEY (job_name);


--
-- Name: job_tips job_tips_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_tips
    ADD CONSTRAINT job_tips_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: job_tips job_tips_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_tips
    ADD CONSTRAINT job_tips_pkey PRIMARY KEY (id);


--
-- Name: job_tips job_tips_stripe_payment_intent_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_tips
    ADD CONSTRAINT job_tips_stripe_payment_intent_id_key UNIQUE (stripe_payment_intent_id);


--
-- Name: job_user_reports job_user_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_user_reports
    ADD CONSTRAINT job_user_reports_pkey PRIMARY KEY (id);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: jurisdiction_rules jurisdiction_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.jurisdiction_rules
    ADD CONSTRAINT jurisdiction_rules_pkey PRIMARY KEY (code);


--
-- Name: knowledge_base_articles knowledge_base_articles_business_id_slug_language_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_articles
    ADD CONSTRAINT knowledge_base_articles_business_id_slug_language_key UNIQUE (business_id, slug, language);


--
-- Name: knowledge_base_articles knowledge_base_articles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_articles
    ADD CONSTRAINT knowledge_base_articles_pkey PRIMARY KEY (id);


--
-- Name: knowledge_base_categories knowledge_base_categories_business_id_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_categories
    ADD CONSTRAINT knowledge_base_categories_business_id_slug_key UNIQUE (business_id, slug);


--
-- Name: knowledge_base_categories knowledge_base_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_categories
    ADD CONSTRAINT knowledge_base_categories_pkey PRIMARY KEY (id);


--
-- Name: knowledge_base_feedback knowledge_base_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_feedback
    ADD CONSTRAINT knowledge_base_feedback_pkey PRIMARY KEY (id);


--
-- Name: knowledge_base_search_index knowledge_base_search_index_article_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_search_index
    ADD CONSTRAINT knowledge_base_search_index_article_id_key UNIQUE (article_id);


--
-- Name: knowledge_base_search_index knowledge_base_search_index_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_search_index
    ADD CONSTRAINT knowledge_base_search_index_pkey PRIMARY KEY (id);


--
-- Name: languages languages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.languages
    ADD CONSTRAINT languages_pkey PRIMARY KEY (code);


--
-- Name: le_alert_acks le_alert_acks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_alert_acks
    ADD CONSTRAINT le_alert_acks_pkey PRIMARY KEY (id);


--
-- Name: le_alert_acks le_alert_acks_user_id_alert_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_alert_acks
    ADD CONSTRAINT le_alert_acks_user_id_alert_id_key UNIQUE (user_id, alert_id);


--
-- Name: le_appointments le_appointments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_appointments
    ADD CONSTRAINT le_appointments_pkey PRIMARY KEY (id);


--
-- Name: le_audit_events le_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_audit_events
    ADD CONSTRAINT le_audit_events_pkey PRIMARY KEY (id);


--
-- Name: le_capacity_slots le_capacity_slots_offering_id_starts_at_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_capacity_slots
    ADD CONSTRAINT le_capacity_slots_offering_id_starts_at_key UNIQUE (offering_id, starts_at);


--
-- Name: le_capacity_slots le_capacity_slots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_capacity_slots
    ADD CONSTRAINT le_capacity_slots_pkey PRIMARY KEY (id);


--
-- Name: le_care_plans le_care_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_care_plans
    ADD CONSTRAINT le_care_plans_pkey PRIMARY KEY (id);


--
-- Name: le_charges le_charges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_charges
    ADD CONSTRAINT le_charges_pkey PRIMARY KEY (id);


--
-- Name: le_consent_records le_consent_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_consent_records
    ADD CONSTRAINT le_consent_records_pkey PRIMARY KEY (id);


--
-- Name: le_contract_milestones le_contract_milestones_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_contract_milestones
    ADD CONSTRAINT le_contract_milestones_pkey PRIMARY KEY (id);


--
-- Name: le_document_shares le_document_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_document_shares
    ADD CONSTRAINT le_document_shares_pkey PRIMARY KEY (id);


--
-- Name: le_documents le_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_documents
    ADD CONSTRAINT le_documents_pkey PRIMARY KEY (id);


--
-- Name: le_emergency_alerts le_emergency_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_emergency_alerts
    ADD CONSTRAINT le_emergency_alerts_pkey PRIMARY KEY (id);


--
-- Name: le_facilities le_facilities_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_facilities
    ADD CONSTRAINT le_facilities_pkey PRIMARY KEY (id);


--
-- Name: le_inventory_lots le_inventory_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_inventory_lots
    ADD CONSTRAINT le_inventory_lots_pkey PRIMARY KEY (id);


--
-- Name: le_inventory_lots le_inventory_lots_stock_item_id_lot_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_inventory_lots
    ADD CONSTRAINT le_inventory_lots_stock_item_id_lot_code_key UNIQUE (stock_item_id, lot_code);


--
-- Name: le_lot_allocations le_lot_allocations_lot_id_appointment_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_lot_allocations
    ADD CONSTRAINT le_lot_allocations_lot_id_appointment_id_key UNIQUE (lot_id, appointment_id);


--
-- Name: le_lot_allocations le_lot_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_lot_allocations
    ADD CONSTRAINT le_lot_allocations_pkey PRIMARY KEY (id);


--
-- Name: le_market_prices le_market_prices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_market_prices
    ADD CONSTRAINT le_market_prices_pkey PRIMARY KEY (id);


--
-- Name: le_meter_accounts le_meter_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_meter_accounts
    ADD CONSTRAINT le_meter_accounts_pkey PRIMARY KEY (id);


--
-- Name: le_notification_outbox le_notification_outbox_dedupe_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_notification_outbox
    ADD CONSTRAINT le_notification_outbox_dedupe_key_key UNIQUE (dedupe_key);


--
-- Name: le_notification_outbox le_notification_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_notification_outbox
    ADD CONSTRAINT le_notification_outbox_pkey PRIMARY KEY (id);


--
-- Name: le_offline_submissions le_offline_submissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_offline_submissions
    ADD CONSTRAINT le_offline_submissions_pkey PRIMARY KEY (id);


--
-- Name: le_offline_submissions le_offline_submissions_user_id_client_submission_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_offline_submissions
    ADD CONSTRAINT le_offline_submissions_user_id_client_submission_id_key UNIQUE (user_id, client_submission_id);


--
-- Name: le_operators le_operators_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_operators
    ADD CONSTRAINT le_operators_pkey PRIMARY KEY (id);


--
-- Name: le_partner_grants le_partner_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_grants
    ADD CONSTRAINT le_partner_grants_pkey PRIMARY KEY (id);


--
-- Name: le_partner_reviews le_partner_reviews_appointment_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_reviews
    ADD CONSTRAINT le_partner_reviews_appointment_id_key UNIQUE (appointment_id);


--
-- Name: le_partner_reviews le_partner_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_partner_reviews
    ADD CONSTRAINT le_partner_reviews_pkey PRIMARY KEY (id);


--
-- Name: le_referrals le_referrals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_referrals
    ADD CONSTRAINT le_referrals_pkey PRIMARY KEY (id);


--
-- Name: le_safety_checkins le_safety_checkins_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_safety_checkins
    ADD CONSTRAINT le_safety_checkins_pkey PRIMARY KEY (id);


--
-- Name: le_savings_plans le_savings_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_plans
    ADD CONSTRAINT le_savings_plans_pkey PRIMARY KEY (id);


--
-- Name: le_savings_withdrawals le_savings_withdrawals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_savings_withdrawals
    ADD CONSTRAINT le_savings_withdrawals_pkey PRIMARY KEY (id);


--
-- Name: le_service_offerings le_service_offerings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_service_offerings
    ADD CONSTRAINT le_service_offerings_pkey PRIMARY KEY (id);


--
-- Name: le_settlement_batch_charges le_settlement_batch_charges_charge_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_batch_charges
    ADD CONSTRAINT le_settlement_batch_charges_charge_id_key UNIQUE (charge_id);


--
-- Name: le_settlement_batch_charges le_settlement_batch_charges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_batch_charges
    ADD CONSTRAINT le_settlement_batch_charges_pkey PRIMARY KEY (batch_id, charge_id);


--
-- Name: le_settlement_batches le_settlement_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_batches
    ADD CONSTRAINT le_settlement_batches_pkey PRIMARY KEY (id);


--
-- Name: le_settlement_lines le_settlement_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_settlement_lines
    ADD CONSTRAINT le_settlement_lines_pkey PRIMARY KEY (id);


--
-- Name: le_stock_items le_stock_items_facility_id_item_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_stock_items
    ADD CONSTRAINT le_stock_items_facility_id_item_code_key UNIQUE (facility_id, item_code);


--
-- Name: le_stock_items le_stock_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_stock_items
    ADD CONSTRAINT le_stock_items_pkey PRIMARY KEY (id);


--
-- Name: le_subsidies le_subsidies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_subsidies
    ADD CONSTRAINT le_subsidies_pkey PRIMARY KEY (id);


--
-- Name: le_tariffs le_tariffs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_tariffs
    ADD CONSTRAINT le_tariffs_pkey PRIMARY KEY (id);


--
-- Name: le_tickets le_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_tickets
    ADD CONSTRAINT le_tickets_pkey PRIMARY KEY (id);


--
-- Name: le_towns le_towns_country_code_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_towns
    ADD CONSTRAINT le_towns_country_code_slug_key UNIQUE (country_code, slug);


--
-- Name: le_towns le_towns_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.le_towns
    ADD CONSTRAINT le_towns_pkey PRIMARY KEY (id);


--
-- Name: lead_quotes lead_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lead_quotes
    ADD CONSTRAINT lead_quotes_pkey PRIMARY KEY (id);


--
-- Name: learn_enrollments learn_enrollments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_enrollments
    ADD CONSTRAINT learn_enrollments_pkey PRIMARY KEY (id);


--
-- Name: learn_enrollments learn_enrollments_user_program_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_enrollments
    ADD CONSTRAINT learn_enrollments_user_program_unique UNIQUE (user_id, program_id);


--
-- Name: learn_guide_ai_suggestions learn_guide_ai_suggestions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_ai_suggestions
    ADD CONSTRAINT learn_guide_ai_suggestions_pkey PRIMARY KEY (id);


--
-- Name: learn_guide_prerequisites learn_guide_prerequisites_pk; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_prerequisites
    ADD CONSTRAINT learn_guide_prerequisites_pk PRIMARY KEY (guide_id, prerequisite_guide_id);


--
-- Name: learn_guide_translations learn_guide_translations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_translations
    ADD CONSTRAINT learn_guide_translations_pkey PRIMARY KEY (guide_id, locale);


--
-- Name: learn_guide_video_flags learn_guide_video_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_flags
    ADD CONSTRAINT learn_guide_video_flags_pkey PRIMARY KEY (id);


--
-- Name: learn_guide_video_moderation_blocks learn_guide_video_moderation_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_moderation_blocks
    ADD CONSTRAINT learn_guide_video_moderation_blocks_pkey PRIMARY KEY (guide_id, video_identity);


--
-- Name: learn_guide_video_submissions learn_guide_video_submissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_submissions
    ADD CONSTRAINT learn_guide_video_submissions_pkey PRIMARY KEY (id);


--
-- Name: learn_guide_video_votes learn_guide_video_votes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_video_votes
    ADD CONSTRAINT learn_guide_video_votes_pkey PRIMARY KEY (video_id, user_id);


--
-- Name: learn_guide_videos learn_guide_videos_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guide_videos
    ADD CONSTRAINT learn_guide_videos_pkey PRIMARY KEY (id);


--
-- Name: learn_guides learn_guides_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_guides
    ADD CONSTRAINT learn_guides_pkey PRIMARY KEY (id);


--
-- Name: learn_marketplace_clicks learn_marketplace_clicks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_marketplace_clicks
    ADD CONSTRAINT learn_marketplace_clicks_pkey PRIMARY KEY (id);


--
-- Name: learn_mentors learn_mentors_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_mentors
    ADD CONSTRAINT learn_mentors_pkey PRIMARY KEY (id);


--
-- Name: learn_mentors learn_mentors_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_mentors
    ADD CONSTRAINT learn_mentors_user_id_key UNIQUE (user_id);


--
-- Name: learn_product_links learn_product_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_product_links
    ADD CONSTRAINT learn_product_links_pkey PRIMARY KEY (id);


--
-- Name: learn_programs learn_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_programs
    ADD CONSTRAINT learn_programs_pkey PRIMARY KEY (id);


--
-- Name: learn_programs learn_programs_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_programs
    ADD CONSTRAINT learn_programs_slug_key UNIQUE (slug);


--
-- Name: learn_skill_goal_mappings learn_skill_goal_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_skill_goal_mappings
    ADD CONSTRAINT learn_skill_goal_mappings_pkey PRIMARY KEY (id);


--
-- Name: learn_skill_goal_mappings learn_skill_goal_mappings_skill_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_skill_goal_mappings
    ADD CONSTRAINT learn_skill_goal_mappings_skill_key_key UNIQUE (skill_key);


--
-- Name: learn_video_review_notice_jobs learn_video_review_notice_job_submission_id_recipient_id_ki_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_video_review_notice_jobs
    ADD CONSTRAINT learn_video_review_notice_job_submission_id_recipient_id_ki_key UNIQUE (submission_id, recipient_id, kind);


--
-- Name: learn_video_review_notice_jobs learn_video_review_notice_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_video_review_notice_jobs
    ADD CONSTRAINT learn_video_review_notice_jobs_pkey PRIMARY KEY (id);


--
-- Name: learner_application_handoffs learner_application_handoffs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_application_handoffs
    ADD CONSTRAINT learner_application_handoffs_pkey PRIMARY KEY (id);


--
-- Name: learner_application_result_links learner_application_result_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_application_result_links
    ADD CONSTRAINT learner_application_result_links_pkey PRIMARY KEY (id);


--
-- Name: learner_application_result_links learner_application_result_links_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_application_result_links
    ADD CONSTRAINT learner_application_result_links_token_key UNIQUE (token);


--
-- Name: learner_assessment_appeals learner_assessment_appeals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_appeals
    ADD CONSTRAINT learner_assessment_appeals_pkey PRIMARY KEY (id);


--
-- Name: learner_assessment_decisions learner_assessment_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_decisions
    ADD CONSTRAINT learner_assessment_decisions_pkey PRIMARY KEY (id);


--
-- Name: learner_assessment_rubric_criteria learner_assessment_rubric_criteria_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_rubric_criteria
    ADD CONSTRAINT learner_assessment_rubric_criteria_pkey PRIMARY KEY (id);


--
-- Name: learner_assessment_rubric_criteria learner_assessment_rubric_criteria_position_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_rubric_criteria
    ADD CONSTRAINT learner_assessment_rubric_criteria_position_unique UNIQUE (rubric_id, "position");


--
-- Name: learner_assessment_rubrics learner_assessment_rubrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_rubrics
    ADD CONSTRAINT learner_assessment_rubrics_pkey PRIMARY KEY (id);


--
-- Name: learner_assessment_rubrics learner_assessment_rubrics_skill_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_assessment_rubrics
    ADD CONSTRAINT learner_assessment_rubrics_skill_name_key UNIQUE (skill_name);


--
-- Name: learner_business_plan_steps learner_business_plan_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_business_plan_steps
    ADD CONSTRAINT learner_business_plan_steps_pkey PRIMARY KEY (id);


--
-- Name: learner_business_plans learner_business_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_business_plans
    ADD CONSTRAINT learner_business_plans_pkey PRIMARY KEY (id);


--
-- Name: learner_cohort_announcements learner_cohort_announcements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_announcements
    ADD CONSTRAINT learner_cohort_announcements_pkey PRIMARY KEY (id);


--
-- Name: learner_cohort_attendance learner_cohort_attendance_one_per_session; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_attendance
    ADD CONSTRAINT learner_cohort_attendance_one_per_session UNIQUE (session_id, learner_id);


--
-- Name: learner_cohort_attendance learner_cohort_attendance_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_attendance
    ADD CONSTRAINT learner_cohort_attendance_pkey PRIMARY KEY (id);


--
-- Name: learner_cohort_enrollments learner_cohort_enrollments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_enrollments
    ADD CONSTRAINT learner_cohort_enrollments_pkey PRIMARY KEY (id);


--
-- Name: learner_cohort_sessions learner_cohort_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohort_sessions
    ADD CONSTRAINT learner_cohort_sessions_pkey PRIMARY KEY (id);


--
-- Name: learner_cohorts learner_cohorts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_cohorts
    ADD CONSTRAINT learner_cohorts_pkey PRIMARY KEY (id);


--
-- Name: learner_equipment_goals learner_equipment_goals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_equipment_goals
    ADD CONSTRAINT learner_equipment_goals_pkey PRIMARY KEY (id);


--
-- Name: learner_first_assignment_items learner_first_assignment_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_first_assignment_items
    ADD CONSTRAINT learner_first_assignment_items_pkey PRIMARY KEY (id);


--
-- Name: learner_first_assignments learner_first_assignments_one_per_application; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_first_assignments
    ADD CONSTRAINT learner_first_assignments_one_per_application UNIQUE (application_id);


--
-- Name: learner_first_assignments learner_first_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_first_assignments
    ADD CONSTRAINT learner_first_assignments_pkey PRIMARY KEY (id);


--
-- Name: learner_goals learner_goals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_goals
    ADD CONSTRAINT learner_goals_pkey PRIMARY KEY (id);


--
-- Name: learner_growth_goals learner_growth_goals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_growth_goals
    ADD CONSTRAINT learner_growth_goals_pkey PRIMARY KEY (id);


--
-- Name: learner_languages learner_languages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_languages
    ADD CONSTRAINT learner_languages_pkey PRIMARY KEY (user_id, language);


--
-- Name: learner_mentor_consents learner_mentor_consents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_consents
    ADD CONSTRAINT learner_mentor_consents_pkey PRIMARY KEY (id);


--
-- Name: learner_mentor_feedback learner_mentor_feedback_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_feedback
    ADD CONSTRAINT learner_mentor_feedback_pkey PRIMARY KEY (id);


--
-- Name: learner_mentor_matches learner_mentor_matches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_matches
    ADD CONSTRAINT learner_mentor_matches_pkey PRIMARY KEY (id);


--
-- Name: learner_mentor_sessions learner_mentor_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_mentor_sessions
    ADD CONSTRAINT learner_mentor_sessions_pkey PRIMARY KEY (id);


--
-- Name: learner_opportunity_filters learner_opportunity_filters_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_opportunity_filters
    ADD CONSTRAINT learner_opportunity_filters_pkey PRIMARY KEY (learner_id);


--
-- Name: learner_opportunity_reminders learner_opportunity_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_opportunity_reminders
    ADD CONSTRAINT learner_opportunity_reminders_pkey PRIMARY KEY (id);


--
-- Name: learner_opportunity_shortlist learner_opportunity_shortlist_one_per_opening; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_opportunity_shortlist
    ADD CONSTRAINT learner_opportunity_shortlist_one_per_opening UNIQUE (learner_id, opening_id);


--
-- Name: learner_opportunity_shortlist learner_opportunity_shortlist_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_opportunity_shortlist
    ADD CONSTRAINT learner_opportunity_shortlist_pkey PRIMARY KEY (id);


--
-- Name: learner_portfolio_items learner_portfolio_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_items
    ADD CONSTRAINT learner_portfolio_items_pkey PRIMARY KEY (id);


--
-- Name: learner_portfolio_links learner_portfolio_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_links
    ADD CONSTRAINT learner_portfolio_links_pkey PRIMARY KEY (id);


--
-- Name: learner_portfolio_links learner_portfolio_links_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_links
    ADD CONSTRAINT learner_portfolio_links_token_key UNIQUE (token);


--
-- Name: learner_portfolio_shares learner_portfolio_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolio_shares
    ADD CONSTRAINT learner_portfolio_shares_pkey PRIMARY KEY (id);


--
-- Name: learner_portfolios learner_portfolios_one_per_learner; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolios
    ADD CONSTRAINT learner_portfolios_one_per_learner UNIQUE (learner_id);


--
-- Name: learner_portfolios learner_portfolios_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_portfolios
    ADD CONSTRAINT learner_portfolios_pkey PRIMARY KEY (id);


--
-- Name: learner_practice_revision_requests learner_practice_revision_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_practice_revision_requests
    ADD CONSTRAINT learner_practice_revision_requests_pkey PRIMARY KEY (id);


--
-- Name: learner_practice_submissions learner_practice_submissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_practice_submissions
    ADD CONSTRAINT learner_practice_submissions_pkey PRIMARY KEY (id);


--
-- Name: learner_program_exits learner_program_exits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_program_exits
    ADD CONSTRAINT learner_program_exits_pkey PRIMARY KEY (id);


--
-- Name: learner_reminder_deliveries learner_reminder_deliveries_one_per_period; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_reminder_deliveries
    ADD CONSTRAINT learner_reminder_deliveries_one_per_period UNIQUE (user_id, kind, period_key);


--
-- Name: learner_reminder_deliveries learner_reminder_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_reminder_deliveries
    ADD CONSTRAINT learner_reminder_deliveries_pkey PRIMARY KEY (id);


--
-- Name: learner_reminder_settings learner_reminder_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_reminder_settings
    ADD CONSTRAINT learner_reminder_settings_pkey PRIMARY KEY (user_id);


--
-- Name: learner_skill_assessments learner_skill_assessments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_skill_assessments
    ADD CONSTRAINT learner_skill_assessments_pkey PRIMARY KEY (id);


--
-- Name: learner_skill_baseline learner_skill_baseline_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_skill_baseline
    ADD CONSTRAINT learner_skill_baseline_pkey PRIMARY KEY (id);


--
-- Name: learner_skill_baseline learner_skill_baseline_user_skill_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_skill_baseline
    ADD CONSTRAINT learner_skill_baseline_user_skill_unique UNIQUE (user_id, skill_name);


--
-- Name: learner_training_corrections learner_training_corrections_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_training_corrections
    ADD CONSTRAINT learner_training_corrections_pkey PRIMARY KEY (id);


--
-- Name: learner_work_samples learner_work_samples_one_per_submission; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_work_samples
    ADD CONSTRAINT learner_work_samples_one_per_submission UNIQUE (learner_id, submission_id);


--
-- Name: learner_work_samples learner_work_samples_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learner_work_samples
    ADD CONSTRAINT learner_work_samples_pkey PRIMARY KEY (id);


--
-- Name: legal_acceptance_ip_private legal_acceptance_ip_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_acceptance_ip_private
    ADD CONSTRAINT legal_acceptance_ip_private_pkey PRIMARY KEY (acceptance_id);


--
-- Name: legal_audit_log legal_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_audit_log
    ADD CONSTRAINT legal_audit_log_pkey PRIMARY KEY (id);


--
-- Name: legal_change_notifications legal_change_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_change_notifications
    ADD CONSTRAINT legal_change_notifications_pkey PRIMARY KEY (id);


--
-- Name: legal_compliance_holds legal_compliance_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_compliance_holds
    ADD CONSTRAINT legal_compliance_holds_pkey PRIMARY KEY (id);


--
-- Name: legal_data_retention legal_data_retention_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_data_retention
    ADD CONSTRAINT legal_data_retention_pkey PRIMARY KEY (document_id);


--
-- Name: legal_dispute_references legal_dispute_references_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_dispute_references
    ADD CONSTRAINT legal_dispute_references_pkey PRIMARY KEY (id);


--
-- Name: legal_document_approvals legal_document_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_approvals
    ADD CONSTRAINT legal_document_approvals_pkey PRIMARY KEY (id);


--
-- Name: legal_document_drafts legal_document_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_drafts
    ADD CONSTRAINT legal_document_drafts_pkey PRIMARY KEY (id);


--
-- Name: legal_document_sections legal_document_sections_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_sections
    ADD CONSTRAINT legal_document_sections_pkey PRIMARY KEY (id);


--
-- Name: legal_document_translations legal_document_translations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_translations
    ADD CONSTRAINT legal_document_translations_pkey PRIMARY KEY (id);


--
-- Name: legal_document_versions legal_document_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_document_versions
    ADD CONSTRAINT legal_document_versions_pkey PRIMARY KEY (id);


--
-- Name: legal_documents legal_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_documents
    ADD CONSTRAINT legal_documents_pkey PRIMARY KEY (id);


--
-- Name: legal_notification_tracking legal_notification_tracking_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_notification_tracking
    ADD CONSTRAINT legal_notification_tracking_pkey PRIMARY KEY (id);


--
-- Name: legal_section_translations legal_section_translations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_translations
    ADD CONSTRAINT legal_section_translations_pkey PRIMARY KEY (id);


--
-- Name: legal_section_versions legal_section_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_section_versions
    ADD CONSTRAINT legal_section_versions_pkey PRIMARY KEY (id);


--
-- Name: legal_translation_status legal_translation_status_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.legal_translation_status
    ADD CONSTRAINT legal_translation_status_pkey PRIMARY KEY (document_id, language_code);


--
-- Name: lender_agreement_signatures lender_agreement_signatures_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_agreement_signatures
    ADD CONSTRAINT lender_agreement_signatures_pkey PRIMARY KEY (id);


--
-- Name: lender_audit_events lender_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_audit_events
    ADD CONSTRAINT lender_audit_events_pkey PRIMARY KEY (id);


--
-- Name: lender_commitments lender_commitments_idempotency; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_commitments
    ADD CONSTRAINT lender_commitments_idempotency UNIQUE (idempotency_key);


--
-- Name: lender_commitments lender_commitments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_commitments
    ADD CONSTRAINT lender_commitments_pkey PRIMARY KEY (id);


--
-- Name: lender_commitments lender_commitments_raise_id_lender_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_commitments
    ADD CONSTRAINT lender_commitments_raise_id_lender_user_id_idempotency_key_key UNIQUE (raise_id, lender_user_id, idempotency_key);


--
-- Name: lender_invitations lender_invitations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_invitations
    ADD CONSTRAINT lender_invitations_pkey PRIMARY KEY (id);


--
-- Name: lender_payout_releases lender_payout_releases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_payout_releases
    ADD CONSTRAINT lender_payout_releases_pkey PRIMARY KEY (id);


--
-- Name: lender_payout_releases lender_payout_releases_scheduled_payout_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_payout_releases
    ADD CONSTRAINT lender_payout_releases_scheduled_payout_id_key UNIQUE (scheduled_payout_id);


--
-- Name: lender_payout_sweep_failures lender_payout_sweep_failures_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_payout_sweep_failures
    ADD CONSTRAINT lender_payout_sweep_failures_pkey PRIMARY KEY (id);


--
-- Name: lender_profiles lender_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_profiles
    ADD CONSTRAINT lender_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: lender_raises lender_raises_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_raises
    ADD CONSTRAINT lender_raises_pkey PRIMARY KEY (id);


--
-- Name: lender_scheduled_payouts lender_scheduled_payouts_commitment_id_sequence_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_scheduled_payouts
    ADD CONSTRAINT lender_scheduled_payouts_commitment_id_sequence_key UNIQUE (commitment_id, sequence);


--
-- Name: lender_scheduled_payouts lender_scheduled_payouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_scheduled_payouts
    ADD CONSTRAINT lender_scheduled_payouts_pkey PRIMARY KEY (id);


--
-- Name: lender_tax_statements lender_tax_statements_lender_user_id_tax_year_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_tax_statements
    ADD CONSTRAINT lender_tax_statements_lender_user_id_tax_year_key UNIQUE (lender_user_id, tax_year);


--
-- Name: lender_tax_statements lender_tax_statements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_tax_statements
    ADD CONSTRAINT lender_tax_statements_pkey PRIMARY KEY (id);


--
-- Name: lender_withdrawal_requests lender_withdrawal_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_withdrawal_requests
    ADD CONSTRAINT lender_withdrawal_requests_pkey PRIMARY KEY (id);


--
-- Name: lender_withdrawal_requests lender_withdrawals_idempotency; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_withdrawal_requests
    ADD CONSTRAINT lender_withdrawals_idempotency UNIQUE (idempotency_key);


--
-- Name: licenses_lookup licenses_lookup_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.licenses_lookup
    ADD CONSTRAINT licenses_lookup_name_key UNIQUE (name);


--
-- Name: licenses_lookup licenses_lookup_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.licenses_lookup
    ADD CONSTRAINT licenses_lookup_pkey PRIMARY KEY (id);


--
-- Name: life_habits life_habits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.life_habits
    ADD CONSTRAINT life_habits_pkey PRIMARY KEY (id);


--
-- Name: life_habits life_habits_user_id_client_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.life_habits
    ADD CONSTRAINT life_habits_user_id_client_id_key UNIQUE (user_id, client_id);


--
-- Name: login_agreement_ip_private login_agreement_ip_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.login_agreement_ip_private
    ADD CONSTRAINT login_agreement_ip_private_pkey PRIMARY KEY (agreement_id);


--
-- Name: login_agreements login_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.login_agreements
    ADD CONSTRAINT login_agreements_pkey PRIMARY KEY (id);


--
-- Name: logistics_audit_log logistics_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_audit_log
    ADD CONSTRAINT logistics_audit_log_pkey PRIMARY KEY (id);


--
-- Name: logistics_buyer_quotes logistics_buyer_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_buyer_quotes
    ADD CONSTRAINT logistics_buyer_quotes_pkey PRIMARY KEY (id);


--
-- Name: logistics_buyer_quotes logistics_buyer_quotes_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_buyer_quotes
    ADD CONSTRAINT logistics_buyer_quotes_reference_key UNIQUE (reference);


--
-- Name: logistics_campaign_approval_decisions logistics_campaign_approval_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_campaign_approval_decisions
    ADD CONSTRAINT logistics_campaign_approval_decisions_pkey PRIMARY KEY (id);


--
-- Name: logistics_claims logistics_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims
    ADD CONSTRAINT logistics_claims_pkey PRIMARY KEY (id);


--
-- Name: logistics_claims logistics_claims_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims
    ADD CONSTRAINT logistics_claims_reference_key UNIQUE (reference);


--
-- Name: logistics_custody_events logistics_custody_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_custody_events
    ADD CONSTRAINT logistics_custody_events_pkey PRIMARY KEY (id);


--
-- Name: logistics_driver_profiles logistics_driver_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_driver_profiles
    ADD CONSTRAINT logistics_driver_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: logistics_escrow_entries logistics_escrow_entries_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_escrow_entries
    ADD CONSTRAINT logistics_escrow_entries_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: logistics_escrow_entries logistics_escrow_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_escrow_entries
    ADD CONSTRAINT logistics_escrow_entries_pkey PRIMARY KEY (id);


--
-- Name: logistics_fresh_auth_events logistics_fresh_auth_events_auth_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_fresh_auth_events
    ADD CONSTRAINT logistics_fresh_auth_events_auth_hash_key UNIQUE (auth_hash);


--
-- Name: logistics_fresh_auth_events logistics_fresh_auth_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_fresh_auth_events
    ADD CONSTRAINT logistics_fresh_auth_events_pkey PRIMARY KEY (id);


--
-- Name: logistics_internal_access_credentials logistics_internal_access_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_internal_access_credentials
    ADD CONSTRAINT logistics_internal_access_credentials_pkey PRIMARY KEY (id);


--
-- Name: logistics_internal_access_credentials logistics_internal_access_credentials_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_internal_access_credentials
    ADD CONSTRAINT logistics_internal_access_credentials_user_id_key UNIQUE (user_id);


--
-- Name: logistics_lanes logistics_lanes_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_lanes
    ADD CONSTRAINT logistics_lanes_code_key UNIQUE (code);


--
-- Name: logistics_lanes logistics_lanes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_lanes
    ADD CONSTRAINT logistics_lanes_pkey PRIMARY KEY (id);


--
-- Name: logistics_parcel_claims logistics_parcel_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_parcel_claims
    ADD CONSTRAINT logistics_parcel_claims_pkey PRIMARY KEY (id);


--
-- Name: logistics_parcel_config logistics_parcel_config_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_parcel_config
    ADD CONSTRAINT logistics_parcel_config_pkey PRIMARY KEY (key);


--
-- Name: logistics_payment_attempts logistics_payment_attempts_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_payment_attempts
    ADD CONSTRAINT logistics_payment_attempts_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: logistics_payment_attempts logistics_payment_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_payment_attempts
    ADD CONSTRAINT logistics_payment_attempts_pkey PRIMARY KEY (id);


--
-- Name: logistics_payment_attempts logistics_payment_attempts_stripe_payment_intent_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_payment_attempts
    ADD CONSTRAINT logistics_payment_attempts_stripe_payment_intent_id_key UNIQUE (stripe_payment_intent_id);


--
-- Name: logistics_reconciliation_queue logistics_reconciliation_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_reconciliation_queue
    ADD CONSTRAINT logistics_reconciliation_queue_pkey PRIMARY KEY (id);


--
-- Name: logistics_recurring_procurement_programs logistics_recurring_procurement_programs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_recurring_procurement_programs
    ADD CONSTRAINT logistics_recurring_procurement_programs_pkey PRIMARY KEY (id);


--
-- Name: logistics_recurring_routes logistics_recurring_routes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_recurring_routes
    ADD CONSTRAINT logistics_recurring_routes_pkey PRIMARY KEY (id);


--
-- Name: logistics_refund_cases logistics_refund_cases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_pkey PRIMARY KEY (id);


--
-- Name: logistics_refund_cases logistics_refund_cases_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases
    ADD CONSTRAINT logistics_refund_cases_reference_key UNIQUE (reference);


--
-- Name: logistics_refund_decisions logistics_refund_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_decisions
    ADD CONSTRAINT logistics_refund_decisions_pkey PRIMARY KEY (id);


--
-- Name: logistics_return_cases logistics_return_cases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_return_cases
    ADD CONSTRAINT logistics_return_cases_pkey PRIMARY KEY (id);


--
-- Name: logistics_return_cases logistics_return_cases_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_return_cases
    ADD CONSTRAINT logistics_return_cases_reference_key UNIQUE (reference);


--
-- Name: logistics_review_exceptions logistics_review_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_review_exceptions
    ADD CONSTRAINT logistics_review_exceptions_pkey PRIMARY KEY (id);


--
-- Name: logistics_review_exceptions logistics_review_exceptions_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_review_exceptions
    ADD CONSTRAINT logistics_review_exceptions_reference_key UNIQUE (reference);


--
-- Name: logistics_shipments logistics_shipments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_pkey PRIMARY KEY (id);


--
-- Name: logistics_shipments logistics_shipments_sender_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_sender_user_id_idempotency_key_key UNIQUE (sender_user_id, idempotency_key);


--
-- Name: logistics_shipments logistics_shipments_tracking_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_shipments
    ADD CONSTRAINT logistics_shipments_tracking_code_key UNIQUE (tracking_code);


--
-- Name: logistics_stripe_webhook_events logistics_stripe_webhook_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_stripe_webhook_events
    ADD CONSTRAINT logistics_stripe_webhook_events_pkey PRIMARY KEY (id);


--
-- Name: logistics_stripe_webhook_events logistics_stripe_webhook_events_stripe_event_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_stripe_webhook_events
    ADD CONSTRAINT logistics_stripe_webhook_events_stripe_event_id_key UNIQUE (stripe_event_id);


--
-- Name: loyalty_tier_rules loyalty_tier_rules_business_id_tier_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.loyalty_tier_rules
    ADD CONSTRAINT loyalty_tier_rules_business_id_tier_name_key UNIQUE (business_id, tier_name);


--
-- Name: loyalty_tier_rules loyalty_tier_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.loyalty_tier_rules
    ADD CONSTRAINT loyalty_tier_rules_pkey PRIMARY KEY (id);


--
-- Name: main_app_data_export_requests main_app_data_export_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_data_export_requests
    ADD CONSTRAINT main_app_data_export_requests_pkey PRIMARY KEY (id);


--
-- Name: main_app_payment_disputes main_app_payment_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_disputes
    ADD CONSTRAINT main_app_payment_disputes_pkey PRIMARY KEY (id);


--
-- Name: main_app_payment_request_events main_app_payment_request_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_request_events
    ADD CONSTRAINT main_app_payment_request_events_pkey PRIMARY KEY (id);


--
-- Name: main_app_payment_requests main_app_payment_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_requests
    ADD CONSTRAINT main_app_payment_requests_pkey PRIMARY KEY (id);


--
-- Name: main_app_payout_requests main_app_payout_paid_requires_settlement_ref; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.main_app_payout_requests
    ADD CONSTRAINT main_app_payout_paid_requires_settlement_ref CHECK ((((status)::text <> 'paid'::text) OR (external_payout_id IS NOT NULL) OR (ledger_entry_id IS NOT NULL))) NOT VALID;


--
-- Name: main_app_payout_requests main_app_payout_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payout_requests
    ADD CONSTRAINT main_app_payout_requests_pkey PRIMARY KEY (id);


--
-- Name: main_app_user_vouchers main_app_user_vouchers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_user_vouchers
    ADD CONSTRAINT main_app_user_vouchers_pkey PRIMARY KEY (id);


--
-- Name: main_app_user_vouchers main_app_user_vouchers_user_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_user_vouchers
    ADD CONSTRAINT main_app_user_vouchers_user_id_code_key UNIQUE (user_id, code);


--
-- Name: marketing_contact_log marketing_contact_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketing_contact_log
    ADD CONSTRAINT marketing_contact_log_pkey PRIMARY KEY (id);


--
-- Name: marketing_contact_log marketing_contact_log_user_id_campaign_id_channel_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketing_contact_log
    ADD CONSTRAINT marketing_contact_log_user_id_campaign_id_channel_key UNIQUE (user_id, campaign_id, channel);


--
-- Name: marketing_suppressions marketing_suppressions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketing_suppressions
    ADD CONSTRAINT marketing_suppressions_pkey PRIMARY KEY (subject_key);


--
-- Name: marketplace_credit_allocations marketplace_credit_allocations_order_id_suborder_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_credit_allocations
    ADD CONSTRAINT marketplace_credit_allocations_order_id_suborder_id_key UNIQUE (order_id, suborder_id);


--
-- Name: marketplace_credit_allocations marketplace_credit_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_credit_allocations
    ADD CONSTRAINT marketplace_credit_allocations_pkey PRIMARY KEY (id);


--
-- Name: marketplace_manual_payments marketplace_manual_payments_order_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_manual_payments
    ADD CONSTRAINT marketplace_manual_payments_order_id_key UNIQUE (order_id);


--
-- Name: marketplace_manual_payments marketplace_manual_payments_payment_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_manual_payments
    ADD CONSTRAINT marketplace_manual_payments_payment_request_id_key UNIQUE (payment_request_id);


--
-- Name: marketplace_manual_payments marketplace_manual_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_manual_payments
    ADD CONSTRAINT marketplace_manual_payments_pkey PRIMARY KEY (id);


--
-- Name: marketplace_order_items marketplace_order_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_items
    ADD CONSTRAINT marketplace_order_items_pkey PRIMARY KEY (id);


--
-- Name: marketplace_order_shipping_private marketplace_order_shipping_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_shipping_private
    ADD CONSTRAINT marketplace_order_shipping_private_pkey PRIMARY KEY (order_id);


--
-- Name: marketplace_orders marketplace_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_orders
    ADD CONSTRAINT marketplace_orders_pkey PRIMARY KEY (id);


--
-- Name: marketplace_product_skills marketplace_product_skills_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_product_skills
    ADD CONSTRAINT marketplace_product_skills_pkey PRIMARY KEY (id);


--
-- Name: marketplace_product_skills marketplace_product_skills_product_id_skill_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_product_skills
    ADD CONSTRAINT marketplace_product_skills_product_id_skill_id_key UNIQUE (product_id, skill_id);


--
-- Name: marketplace_products marketplace_products_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_products
    ADD CONSTRAINT marketplace_products_pkey PRIMARY KEY (id);


--
-- Name: marketplace_stock_reservations marketplace_stock_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_stock_reservations
    ADD CONSTRAINT marketplace_stock_reservations_pkey PRIMARY KEY (order_id, product_id);


--
-- Name: marketplace_suborders marketplace_suborders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_suborders
    ADD CONSTRAINT marketplace_suborders_pkey PRIMARY KEY (id);


--
-- Name: marketplace_transaction_refunds marketplace_transaction_refunds_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transaction_refunds
    ADD CONSTRAINT marketplace_transaction_refunds_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: marketplace_transaction_refunds marketplace_transaction_refunds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transaction_refunds
    ADD CONSTRAINT marketplace_transaction_refunds_pkey PRIMARY KEY (id);


--
-- Name: marketplace_transaction_refunds marketplace_transaction_refunds_provider_refund_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transaction_refunds
    ADD CONSTRAINT marketplace_transaction_refunds_provider_refund_id_key UNIQUE (provider_refund_id);


--
-- Name: marketplace_transactions marketplace_transactions_payment_intent_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transactions
    ADD CONSTRAINT marketplace_transactions_payment_intent_id_key UNIQUE (payment_intent_id);


--
-- Name: marketplace_transactions marketplace_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transactions
    ADD CONSTRAINT marketplace_transactions_pkey PRIMARY KEY (id);


--
-- Name: markets markets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.markets
    ADD CONSTRAINT markets_pkey PRIMARY KEY (id);


--
-- Name: markets markets_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.markets
    ADD CONSTRAINT markets_slug_key UNIQUE (slug);


--
-- Name: markup_rules markup_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.markup_rules
    ADD CONSTRAINT markup_rules_pkey PRIMARY KEY (id);


--
-- Name: media_actors media_actors_handle_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_actors
    ADD CONSTRAINT media_actors_handle_key UNIQUE (handle);


--
-- Name: media_actors media_actors_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_actors
    ADD CONSTRAINT media_actors_pkey PRIMARY KEY (id);


--
-- Name: media_asset_cleanup_jobs media_asset_cleanup_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_asset_cleanup_jobs
    ADD CONSTRAINT media_asset_cleanup_jobs_pkey PRIMARY KEY (id);


--
-- Name: media_bookmarks media_bookmarks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_bookmarks
    ADD CONSTRAINT media_bookmarks_pkey PRIMARY KEY (post_id, user_id);


--
-- Name: media_communities media_communities_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_communities
    ADD CONSTRAINT media_communities_pkey PRIMARY KEY (id);


--
-- Name: media_communities media_communities_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_communities
    ADD CONSTRAINT media_communities_slug_key UNIQUE (slug);


--
-- Name: media_community_members media_community_members_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_community_members
    ADD CONSTRAINT media_community_members_pkey PRIMARY KEY (community_id, user_id);


--
-- Name: media_community_suggestions media_community_suggestions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_community_suggestions
    ADD CONSTRAINT media_community_suggestions_pkey PRIMARY KEY (id);


--
-- Name: media_counter_notices media_counter_notices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_counter_notices
    ADD CONSTRAINT media_counter_notices_pkey PRIMARY KEY (id);


--
-- Name: media_creator_applications media_creator_applications_gig_id_applicant_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_applications
    ADD CONSTRAINT media_creator_applications_gig_id_applicant_user_id_key UNIQUE (gig_id, applicant_user_id);


--
-- Name: media_creator_applications media_creator_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_applications
    ADD CONSTRAINT media_creator_applications_pkey PRIMARY KEY (id);


--
-- Name: media_creator_deliverables media_creator_deliverables_application_id_post_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_deliverables
    ADD CONSTRAINT media_creator_deliverables_application_id_post_id_key UNIQUE (application_id, post_id);


--
-- Name: media_creator_deliverables media_creator_deliverables_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_deliverables
    ADD CONSTRAINT media_creator_deliverables_pkey PRIMARY KEY (id);


--
-- Name: media_creator_gigs media_creator_gigs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_gigs
    ADD CONSTRAINT media_creator_gigs_pkey PRIMARY KEY (id);


--
-- Name: media_creator_sponsorships media_creator_sponsorships_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_sponsorships
    ADD CONSTRAINT media_creator_sponsorships_pkey PRIMARY KEY (id);


--
-- Name: media_creator_tips media_creator_tips_from_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_tips
    ADD CONSTRAINT media_creator_tips_from_user_id_idempotency_key_key UNIQUE (from_user_id, idempotency_key);


--
-- Name: media_creator_tips media_creator_tips_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_tips
    ADD CONSTRAINT media_creator_tips_pkey PRIMARY KEY (id);


--
-- Name: media_creator_work_reviews media_creator_work_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_creator_work_reviews
    ADD CONSTRAINT media_creator_work_reviews_pkey PRIMARY KEY (id);


--
-- Name: media_follows media_follows_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_follows
    ADD CONSTRAINT media_follows_pkey PRIMARY KEY (follower_user_id, actor_id);


--
-- Name: media_likes media_likes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_likes
    ADD CONSTRAINT media_likes_pkey PRIMARY KEY (post_id, user_id);


--
-- Name: media_post_appeals media_post_appeals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_appeals
    ADD CONSTRAINT media_post_appeals_pkey PRIMARY KEY (id);


--
-- Name: media_post_assets media_post_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_assets
    ADD CONSTRAINT media_post_assets_pkey PRIMARY KEY (id);


--
-- Name: media_post_boosts media_post_boosts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_boosts
    ADD CONSTRAINT media_post_boosts_pkey PRIMARY KEY (id);


--
-- Name: media_post_boosts media_post_boosts_purchaser_user_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_boosts
    ADD CONSTRAINT media_post_boosts_purchaser_user_id_idempotency_key_key UNIQUE (purchaser_user_id, idempotency_key);


--
-- Name: media_post_flags media_post_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_flags
    ADD CONSTRAINT media_post_flags_pkey PRIMARY KEY (id);


--
-- Name: media_post_links media_post_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_links
    ADD CONSTRAINT media_post_links_pkey PRIMARY KEY (id);


--
-- Name: media_post_links media_post_links_post_id_link_type_target_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_links
    ADD CONSTRAINT media_post_links_post_id_link_type_target_id_key UNIQUE (post_id, link_type, target_id);


--
-- Name: media_post_views media_post_views_post_id_viewer_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_post_views
    ADD CONSTRAINT media_post_views_post_id_viewer_hash_key UNIQUE (post_id, viewer_hash);


--
-- Name: media_posts media_posts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_posts
    ADD CONSTRAINT media_posts_pkey PRIMARY KEY (id);


--
-- Name: media_processing_jobs media_processing_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_processing_jobs
    ADD CONSTRAINT media_processing_jobs_pkey PRIMARY KEY (id);


--
-- Name: media_reposts media_reposts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_reposts
    ADD CONSTRAINT media_reposts_pkey PRIMARY KEY (post_id, actor_id);


--
-- Name: media_shares media_shares_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_shares
    ADD CONSTRAINT media_shares_pkey PRIMARY KEY (post_id, viewer_hash);


--
-- Name: media_verification_requests media_verification_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.media_verification_requests
    ADD CONSTRAINT media_verification_requests_pkey PRIMARY KEY (id);


--
-- Name: membership_permission_overrides membership_permission_overrides_membership_id_permission_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.membership_permission_overrides
    ADD CONSTRAINT membership_permission_overrides_membership_id_permission_id_key UNIQUE (membership_id, permission_id);


--
-- Name: membership_permission_overrides membership_permission_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.membership_permission_overrides
    ADD CONSTRAINT membership_permission_overrides_pkey PRIMARY KEY (id);


--
-- Name: message_content_envelopes message_content_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_content_envelopes
    ADD CONSTRAINT message_content_envelopes_pkey PRIMARY KEY (message_id);


--
-- Name: message_deletion_log message_deletion_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_deletion_log
    ADD CONSTRAINT message_deletion_log_pkey PRIMARY KEY (id);


--
-- Name: message_display_prefs message_display_prefs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_display_prefs
    ADD CONSTRAINT message_display_prefs_pkey PRIMARY KEY (user_id);


--
-- Name: message_edit_history_envelopes message_edit_history_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_edit_history_envelopes
    ADD CONSTRAINT message_edit_history_envelopes_pkey PRIMARY KEY (history_id);


--
-- Name: message_edit_history message_edit_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_edit_history
    ADD CONSTRAINT message_edit_history_pkey PRIMARY KEY (id);


--
-- Name: message_notification_outbox_envelopes message_notification_outbox_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_notification_outbox_envelopes
    ADD CONSTRAINT message_notification_outbox_envelopes_pkey PRIMARY KEY (outbox_id);


--
-- Name: message_notification_outbox message_notification_outbox_message_id_recipient_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_notification_outbox
    ADD CONSTRAINT message_notification_outbox_message_id_recipient_id_key UNIQUE (message_id, recipient_id);


--
-- Name: message_notification_outbox message_notification_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_notification_outbox
    ADD CONSTRAINT message_notification_outbox_pkey PRIMARY KEY (id);


--
-- Name: message_reactions message_reactions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_reactions
    ADD CONSTRAINT message_reactions_pkey PRIMARY KEY (id);


--
-- Name: message_stars message_stars_message_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_stars
    ADD CONSTRAINT message_stars_message_id_user_id_key UNIQUE (message_id, user_id);


--
-- Name: message_stars message_stars_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_stars
    ADD CONSTRAINT message_stars_pkey PRIMARY KEY (id);


--
-- Name: message_templates message_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_templates
    ADD CONSTRAINT message_templates_pkey PRIMARY KEY (id);


--
-- Name: messages messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.messages
    ADD CONSTRAINT messages_pkey PRIMARY KEY (id);


--
-- Name: metric_alert_fires metric_alert_fires_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_fires
    ADD CONSTRAINT metric_alert_fires_pkey PRIMARY KEY (id);


--
-- Name: metric_alert_observations metric_alert_observations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_observations
    ADD CONSTRAINT metric_alert_observations_pkey PRIMARY KEY (id);


--
-- Name: metric_alert_rules metric_alert_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_rules
    ADD CONSTRAINT metric_alert_rules_pkey PRIMARY KEY (id);


--
-- Name: metric_alert_sms_claims metric_alert_sms_claims_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_sms_claims
    ADD CONSTRAINT metric_alert_sms_claims_pkey PRIMARY KEY (delivery_key);


--
-- Name: metric_daily_snapshots metric_daily_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_daily_snapshots
    ADD CONSTRAINT metric_daily_snapshots_pkey PRIMARY KEY (id);


--
-- Name: metric_daily_snapshots metric_daily_snapshots_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_daily_snapshots
    ADD CONSTRAINT metric_daily_snapshots_unique UNIQUE (snapshot_date, metric_name, scope_key, dimension_key);


--
-- Name: metric_snapshot_runs metric_snapshot_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_snapshot_runs
    ADD CONSTRAINT metric_snapshot_runs_pkey PRIMARY KEY (id);


--
-- Name: mobile_offline_actions mobile_offline_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mobile_offline_actions
    ADD CONSTRAINT mobile_offline_actions_pkey PRIMARY KEY (id);


--
-- Name: mobile_offline_actions mobile_offline_actions_user_id_client_action_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mobile_offline_actions
    ADD CONSTRAINT mobile_offline_actions_user_id_client_action_id_key UNIQUE (user_id, client_action_id);


--
-- Name: mobile_push_tokens mobile_push_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mobile_push_tokens
    ADD CONSTRAINT mobile_push_tokens_pkey PRIMARY KEY (id);


--
-- Name: mode_platform_approval_policies mode_platform_approval_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_approval_policies
    ADD CONSTRAINT mode_platform_approval_policies_pkey PRIMARY KEY (mode);


--
-- Name: mode_platform_approvals mode_platform_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_approvals
    ADD CONSTRAINT mode_platform_approvals_pkey PRIMARY KEY (id);


--
-- Name: mode_platform_approvals mode_platform_approvals_user_id_mode_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_approvals
    ADD CONSTRAINT mode_platform_approvals_user_id_mode_key UNIQUE (user_id, mode);


--
-- Name: mode_platform_policy_revisions mode_platform_policy_revisions_mode_policy_updated_at_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_policy_revisions
    ADD CONSTRAINT mode_platform_policy_revisions_mode_policy_updated_at_key UNIQUE (mode, policy_updated_at);


--
-- Name: mode_platform_policy_revisions mode_platform_policy_revisions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_policy_revisions
    ADD CONSTRAINT mode_platform_policy_revisions_pkey PRIMARY KEY (id);


--
-- Name: moderation_queue moderation_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.moderation_queue
    ADD CONSTRAINT moderation_queue_pkey PRIMARY KEY (id);


--
-- Name: money_movement_approvals money_movement_approvals_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.money_movement_approvals
    ADD CONSTRAINT money_movement_approvals_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: money_movement_approvals money_movement_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.money_movement_approvals
    ADD CONSTRAINT money_movement_approvals_pkey PRIMARY KEY (id);


--
-- Name: msg_conversation_blocks msg_conversation_blocks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_blocks
    ADD CONSTRAINT msg_conversation_blocks_pkey PRIMARY KEY (id);


--
-- Name: msg_conversation_leaves msg_conversation_leaves_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_leaves
    ADD CONSTRAINT msg_conversation_leaves_pkey PRIMARY KEY (id);


--
-- Name: msg_conversation_leaves msg_conversation_leaves_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_leaves
    ADD CONSTRAINT msg_conversation_leaves_unique UNIQUE (conversation_id, user_id);


--
-- Name: msg_conversation_pauses msg_conversation_pauses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_conversation_pauses
    ADD CONSTRAINT msg_conversation_pauses_pkey PRIMARY KEY (id);


--
-- Name: msg_media_scan_records msg_media_scan_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_media_scan_records
    ADD CONSTRAINT msg_media_scan_records_pkey PRIMARY KEY (id);


--
-- Name: msg_message_reports msg_message_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_message_reports
    ADD CONSTRAINT msg_message_reports_pkey PRIMARY KEY (id);


--
-- Name: msg_moderation_log msg_moderation_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_moderation_log
    ADD CONSTRAINT msg_moderation_log_pkey PRIMARY KEY (id);


--
-- Name: msg_mute_words msg_mute_words_pk; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_mute_words
    ADD CONSTRAINT msg_mute_words_pk PRIMARY KEY (user_id, conversation_id);


--
-- Name: msg_notify_away_reply_log msg_notify_away_reply_log_conversation_id_sender_user_id_pe_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_away_reply_log
    ADD CONSTRAINT msg_notify_away_reply_log_conversation_id_sender_user_id_pe_key UNIQUE (conversation_id, sender_user_id, period_key);


--
-- Name: msg_notify_away_reply_log msg_notify_away_reply_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_away_reply_log
    ADD CONSTRAINT msg_notify_away_reply_log_pkey PRIMARY KEY (id);


--
-- Name: msg_notify_away_settings msg_notify_away_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_away_settings
    ADD CONSTRAINT msg_notify_away_settings_pkey PRIMARY KEY (user_id);


--
-- Name: msg_notify_conversation_prefs msg_notify_conversation_prefs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_conversation_prefs
    ADD CONSTRAINT msg_notify_conversation_prefs_pkey PRIMARY KEY (user_id, conversation_id);


--
-- Name: msg_notify_dnd_schedule msg_notify_dnd_schedule_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_dnd_schedule
    ADD CONSTRAINT msg_notify_dnd_schedule_pkey PRIMARY KEY (user_id);


--
-- Name: msg_notify_presence_last_seen msg_notify_presence_last_seen_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_presence_last_seen
    ADD CONSTRAINT msg_notify_presence_last_seen_pkey PRIMARY KEY (user_id);


--
-- Name: msg_saved_searches msg_saved_searches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_saved_searches
    ADD CONSTRAINT msg_saved_searches_pkey PRIMARY KEY (id);


--
-- Name: msg_saved_searches msg_saved_searches_user_name_uq; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_saved_searches
    ADD CONSTRAINT msg_saved_searches_user_name_uq UNIQUE (user_id, name);


--
-- Name: msg_support_transcripts msg_support_transcripts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_support_transcripts
    ADD CONSTRAINT msg_support_transcripts_pkey PRIMARY KEY (id);


--
-- Name: mv_refresh_log mv_refresh_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mv_refresh_log
    ADD CONSTRAINT mv_refresh_log_pkey PRIMARY KEY (id);


--
-- Name: new_message_notification_envelopes new_message_notification_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.new_message_notification_envelopes
    ADD CONSTRAINT new_message_notification_envelopes_pkey PRIMARY KEY (notification_id);


--
-- Name: newsletter_subscribers newsletter_subscribers_email_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_email_key UNIQUE (email);


--
-- Name: newsletter_subscribers newsletter_subscribers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_pkey PRIMARY KEY (id);


--
-- Name: newsletter_subscribers newsletter_subscribers_unsubscribe_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_unsubscribe_token_key UNIQUE (unsubscribe_token);


--
-- Name: content_reports no_self_report; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.content_reports
    ADD CONSTRAINT no_self_report CHECK ((reporter_id <> reported_user_id)) NOT VALID;


--
-- Name: notification_delivery_log notification_delivery_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_delivery_log
    ADD CONSTRAINT notification_delivery_log_pkey PRIMARY KEY (id);


--
-- Name: notification_preferences notification_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_pkey PRIMARY KEY (id);


--
-- Name: notification_preferences notification_preferences_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_preferences
    ADD CONSTRAINT notification_preferences_user_id_key UNIQUE (user_id);


--
-- Name: notification_push_deliveries notification_push_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_push_deliveries
    ADD CONSTRAINT notification_push_deliveries_pkey PRIMARY KEY (delivery_key);


--
-- Name: notification_type_opt_outs notification_type_opt_outs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_type_opt_outs
    ADD CONSTRAINT notification_type_opt_outs_pkey PRIMARY KEY (user_id, notification_type, channel);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: offer_campaign_deliveries offer_campaign_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_deliveries
    ADD CONSTRAINT offer_campaign_deliveries_pkey PRIMARY KEY (id);


--
-- Name: offer_campaign_deliveries offer_campaign_deliveries_recipient_id_channel_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_deliveries
    ADD CONSTRAINT offer_campaign_deliveries_recipient_id_channel_key UNIQUE (recipient_id, channel);


--
-- Name: offer_campaign_recipients offer_campaign_recipients_campaign_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_recipients
    ADD CONSTRAINT offer_campaign_recipients_campaign_id_user_id_key UNIQUE (campaign_id, user_id);


--
-- Name: offer_campaign_recipients offer_campaign_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_recipients
    ADD CONSTRAINT offer_campaign_recipients_pkey PRIMARY KEY (id);


--
-- Name: offer_campaigns offer_campaigns_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaigns
    ADD CONSTRAINT offer_campaigns_pkey PRIMARY KEY (id);


--
-- Name: offer_clicks offer_clicks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_clicks
    ADD CONSTRAINT offer_clicks_pkey PRIMARY KEY (click_id);


--
-- Name: offer_feedback_events offer_feedback_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_feedback_events
    ADD CONSTRAINT offer_feedback_events_pkey PRIMARY KEY (id);


--
-- Name: offer_intent_map offer_intent_map_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_intent_map
    ADD CONSTRAINT offer_intent_map_pkey PRIMARY KEY (offer_id, node_id);


--
-- Name: offer_pair_penalties offer_pair_penalties_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_pair_penalties
    ADD CONSTRAINT offer_pair_penalties_pkey PRIMARY KEY (id);


--
-- Name: offer_preferences offer_preferences_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_preferences
    ADD CONSTRAINT offer_preferences_pkey PRIMARY KEY (user_id);


--
-- Name: offer_suggestions offer_suggestions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_suggestions
    ADD CONSTRAINT offer_suggestions_pkey PRIMARY KEY (id);


--
-- Name: offers offers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offers
    ADD CONSTRAINT offers_pkey PRIMARY KEY (id);


--
-- Name: offline_payment_confirmations offline_payment_confirmations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offline_payment_confirmations
    ADD CONSTRAINT offline_payment_confirmations_pkey PRIMARY KEY (job_id);


--
-- Name: one_truth_pair_confirmations one_truth_pair_confirmations_pair_key_admin_id_action_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.one_truth_pair_confirmations
    ADD CONSTRAINT one_truth_pair_confirmations_pair_key_admin_id_action_key UNIQUE (pair_key, admin_id, action);


--
-- Name: one_truth_pair_confirmations one_truth_pair_confirmations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.one_truth_pair_confirmations
    ADD CONSTRAINT one_truth_pair_confirmations_pkey PRIMARY KEY (id);


--
-- Name: one_truth_pair_reviews one_truth_pair_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.one_truth_pair_reviews
    ADD CONSTRAINT one_truth_pair_reviews_pkey PRIMARY KEY (pair_key);


--
-- Name: ops_runbook_versions ops_runbook_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ops_runbook_versions
    ADD CONSTRAINT ops_runbook_versions_pkey PRIMARY KEY (id);


--
-- Name: ops_runbook_versions ops_runbook_versions_runbook_id_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ops_runbook_versions
    ADD CONSTRAINT ops_runbook_versions_runbook_id_version_key UNIQUE (runbook_id, version);


--
-- Name: ops_runbooks ops_runbooks_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ops_runbooks
    ADD CONSTRAINT ops_runbooks_code_key UNIQUE (code);


--
-- Name: ops_runbooks ops_runbooks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ops_runbooks
    ADD CONSTRAINT ops_runbooks_pkey PRIMARY KEY (id);


--
-- Name: order_action_log order_action_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_action_log
    ADD CONSTRAINT order_action_log_pkey PRIMARY KEY (id);


--
-- Name: order_discount_history order_discount_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_discount_history
    ADD CONSTRAINT order_discount_history_pkey PRIMARY KEY (id);


--
-- Name: order_return_replacements order_return_replacements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_replacements
    ADD CONSTRAINT order_return_replacements_pkey PRIMARY KEY (id);


--
-- Name: order_return_request_events order_return_request_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_request_events
    ADD CONSTRAINT order_return_request_events_pkey PRIMARY KEY (id);


--
-- Name: order_return_request_lines order_return_request_lines_one_per_item; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_request_lines
    ADD CONSTRAINT order_return_request_lines_one_per_item UNIQUE (return_request_id, order_item_id);


--
-- Name: order_return_request_lines order_return_request_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_request_lines
    ADD CONSTRAINT order_return_request_lines_pkey PRIMARY KEY (id);


--
-- Name: order_return_requests order_return_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_return_requests
    ADD CONSTRAINT order_return_requests_pkey PRIMARY KEY (id);


--
-- Name: order_sms_budgets order_sms_budgets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_sms_budgets
    ADD CONSTRAINT order_sms_budgets_pkey PRIMARY KEY (user_id, order_key, day);


--
-- Name: owner_payment_methods owner_payment_methods_owner_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.owner_payment_methods
    ADD CONSTRAINT owner_payment_methods_owner_id_key UNIQUE (owner_id);


--
-- Name: owner_payment_methods owner_payment_methods_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.owner_payment_methods
    ADD CONSTRAINT owner_payment_methods_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_accounts oxsteed_credit_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_accounts
    ADD CONSTRAINT oxsteed_credit_accounts_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_audit_events oxsteed_credit_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_audit_events
    ADD CONSTRAINT oxsteed_credit_audit_events_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_balance_lots oxsteed_credit_balance_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_balance_lots
    ADD CONSTRAINT oxsteed_credit_balance_lots_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_card_replacement_requests oxsteed_credit_card_replacement_request_replacement_card_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_replacement_requests
    ADD CONSTRAINT oxsteed_credit_card_replacement_request_replacement_card_id_key UNIQUE (replacement_card_id);


--
-- Name: oxsteed_credit_card_replacement_requests oxsteed_credit_card_replacement_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_replacement_requests
    ADD CONSTRAINT oxsteed_credit_card_replacement_requests_pkey PRIMARY KEY (retired_card_id);


--
-- Name: oxsteed_credit_card_security_challenges oxsteed_credit_card_security_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_security_challenges
    ADD CONSTRAINT oxsteed_credit_card_security_challenges_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_card_security_limits oxsteed_credit_card_security_limits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_security_limits
    ADD CONSTRAINT oxsteed_credit_card_security_limits_pkey PRIMARY KEY (customer_id);


--
-- Name: oxsteed_credit_card_security_operations oxsteed_credit_card_security_operations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_card_security_operations
    ADD CONSTRAINT oxsteed_credit_card_security_operations_pkey PRIMARY KEY (customer_id, request_key);


--
-- Name: oxsteed_credit_cards oxsteed_credit_cards_credential_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cards
    ADD CONSTRAINT oxsteed_credit_cards_credential_hash_key UNIQUE (credential_hash);


--
-- Name: oxsteed_credit_cards oxsteed_credit_cards_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cards
    ADD CONSTRAINT oxsteed_credit_cards_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_cards oxsteed_credit_cards_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cards
    ADD CONSTRAINT oxsteed_credit_cards_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_cash_out_dispenses oxsteed_credit_cash_out_dispenses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cash_out_dispenses
    ADD CONSTRAINT oxsteed_credit_cash_out_dispenses_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_cash_out_dispenses oxsteed_credit_cash_out_dispenses_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_cash_out_dispenses
    ADD CONSTRAINT oxsteed_credit_cash_out_dispenses_transaction_id_key UNIQUE (transaction_id);


--
-- Name: oxsteed_credit_compliance_cases oxsteed_credit_compliance_cases_dedupe_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_compliance_cases
    ADD CONSTRAINT oxsteed_credit_compliance_cases_dedupe_key_key UNIQUE (dedupe_key);


--
-- Name: oxsteed_credit_compliance_cases oxsteed_credit_compliance_cases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_compliance_cases
    ADD CONSTRAINT oxsteed_credit_compliance_cases_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_credit_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_credit_transaction_id_key UNIQUE (credit_transaction_id);


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_debit_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_debit_transaction_id_key UNIQUE (debit_transaction_id);


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_fee_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_fee_transaction_id_key UNIQUE (fee_transaction_id);


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_quote_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_conversions
    ADD CONSTRAINT oxsteed_credit_currency_conversions_quote_id_key UNIQUE (quote_id);


--
-- Name: oxsteed_credit_currency_quotes oxsteed_credit_currency_quotes_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_quotes
    ADD CONSTRAINT oxsteed_credit_currency_quotes_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_currency_quotes oxsteed_credit_currency_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_quotes
    ADD CONSTRAINT oxsteed_credit_currency_quotes_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_customer_entitlements oxsteed_credit_customer_entitlemen_customer_id_agreement_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_customer_entitlements
    ADD CONSTRAINT oxsteed_credit_customer_entitlemen_customer_id_agreement_id_key UNIQUE (customer_id, agreement_id);


--
-- Name: oxsteed_credit_customer_entitlements oxsteed_credit_customer_entitlements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_customer_entitlements
    ADD CONSTRAINT oxsteed_credit_customer_entitlements_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_direction_freezes oxsteed_credit_direction_freezes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_direction_freezes
    ADD CONSTRAINT oxsteed_credit_direction_freezes_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_dispute_evidence oxsteed_credit_dispute_evidence_dispute_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_dispute_evidence
    ADD CONSTRAINT oxsteed_credit_dispute_evidence_dispute_id_idempotency_key_key UNIQUE (dispute_id, idempotency_key);


--
-- Name: oxsteed_credit_dispute_evidence oxsteed_credit_dispute_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_dispute_evidence
    ADD CONSTRAINT oxsteed_credit_dispute_evidence_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_dispute_messages oxsteed_credit_dispute_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_dispute_messages
    ADD CONSTRAINT oxsteed_credit_dispute_messages_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_disputes oxsteed_credit_disputes_id_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_disputes
    ADD CONSTRAINT oxsteed_credit_disputes_id_transaction_id_key UNIQUE (id, transaction_id);


--
-- Name: oxsteed_credit_disputes oxsteed_credit_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_disputes
    ADD CONSTRAINT oxsteed_credit_disputes_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_entitlement_bulk_requests oxsteed_credit_entitlement_bulk_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_entitlement_bulk_requests
    ADD CONSTRAINT oxsteed_credit_entitlement_bulk_requests_pkey PRIMARY KEY (idempotency_key);


--
-- Name: oxsteed_credit_entitlement_requests oxsteed_credit_entitlement_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_entitlement_requests
    ADD CONSTRAINT oxsteed_credit_entitlement_requests_pkey PRIMARY KEY (idempotency_key);


--
-- Name: oxsteed_credit_external_reconciliation_runs oxsteed_credit_external_reconciliation_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_external_reconciliation_runs
    ADD CONSTRAINT oxsteed_credit_external_reconciliation_runs_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_fee_schedule oxsteed_credit_fee_schedule_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_fee_schedule
    ADD CONSTRAINT oxsteed_credit_fee_schedule_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_account_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_account_id_idempotency_key_key UNIQUE (account_id, idempotency_key);


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_capture_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_capture_idempotency_key_key UNIQUE (capture_idempotency_key);


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_holds
    ADD CONSTRAINT oxsteed_credit_holds_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_identity_verifications oxsteed_credit_identity_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_identity_verifications
    ADD CONSTRAINT oxsteed_credit_identity_verifications_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_kiosk_shifts oxsteed_credit_kiosk_shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_kiosk_shifts
    ADD CONSTRAINT oxsteed_credit_kiosk_shifts_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_location_period_reviews oxsteed_credit_location_perio_restaurant_id_location_id_cur_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_location_period_reviews
    ADD CONSTRAINT oxsteed_credit_location_perio_restaurant_id_location_id_cur_key UNIQUE (restaurant_id, location_id, currency_code, period_start, period_end);


--
-- Name: oxsteed_credit_location_period_reviews oxsteed_credit_location_period_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_location_period_reviews
    ADD CONSTRAINT oxsteed_credit_location_period_reviews_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_lot_reclassifications oxsteed_credit_lot_reclassifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_lot_reclassifications
    ADD CONSTRAINT oxsteed_credit_lot_reclassifications_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_member_codes oxsteed_credit_member_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_member_codes
    ADD CONSTRAINT oxsteed_credit_member_codes_pkey PRIMARY KEY (customer_id);


--
-- Name: oxsteed_credit_notification_outbox oxsteed_credit_notification_o_transaction_id_user_id_event__key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_notification_outbox
    ADD CONSTRAINT oxsteed_credit_notification_o_transaction_id_user_id_event__key UNIQUE (transaction_id, user_id, event_type);


--
-- Name: oxsteed_credit_notification_outbox oxsteed_credit_notification_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_notification_outbox
    ADD CONSTRAINT oxsteed_credit_notification_outbox_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_partner_agreements_partner_id_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_agreements
    ADD CONSTRAINT oxsteed_credit_partner_agreements_partner_id_version_key UNIQUE (partner_id, version);


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_partner_agreements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_agreements
    ADD CONSTRAINT oxsteed_credit_partner_agreements_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_records_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_funding_records
    ADD CONSTRAINT oxsteed_credit_partner_funding_records_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_funding_records
    ADD CONSTRAINT oxsteed_credit_partner_funding_records_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_records_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_funding_records
    ADD CONSTRAINT oxsteed_credit_partner_funding_records_transaction_id_key UNIQUE (transaction_id);


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledgers_ledger_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers
    ADD CONSTRAINT oxsteed_credit_partner_ledgers_ledger_code_key UNIQUE (ledger_code);


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledgers_partner_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers
    ADD CONSTRAINT oxsteed_credit_partner_ledgers_partner_id_key UNIQUE (partner_id);


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledgers_payable_account_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers
    ADD CONSTRAINT oxsteed_credit_partner_ledgers_payable_account_id_key UNIQUE (payable_account_id);


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledgers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers
    ADD CONSTRAINT oxsteed_credit_partner_ledgers_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledgers_reserve_account_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers
    ADD CONSTRAINT oxsteed_credit_partner_ledgers_reserve_account_id_key UNIQUE (reserve_account_id);


--
-- Name: oxsteed_credit_partners oxsteed_credit_partners_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partners
    ADD CONSTRAINT oxsteed_credit_partners_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_partners oxsteed_credit_partners_restaurant_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partners
    ADD CONSTRAINT oxsteed_credit_partners_restaurant_id_key UNIQUE (restaurant_id);


--
-- Name: oxsteed_credit_pending_actions oxsteed_credit_pending_actions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_pending_actions
    ADD CONSTRAINT oxsteed_credit_pending_actions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_pending_actions oxsteed_credit_pending_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_pending_actions
    ADD CONSTRAINT oxsteed_credit_pending_actions_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_rail_freezes oxsteed_credit_rail_freezes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_rail_freezes
    ADD CONSTRAINT oxsteed_credit_rail_freezes_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_reconciliation_annotations oxsteed_credit_reconciliation_annotations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reconciliation_annotations
    ADD CONSTRAINT oxsteed_credit_reconciliation_annotations_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_reconciliation_runs oxsteed_credit_reconciliation_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reconciliation_runs
    ADD CONSTRAINT oxsteed_credit_reconciliation_runs_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_reservations oxsteed_credit_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reservations
    ADD CONSTRAINT oxsteed_credit_reservations_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_reserve_funding_requirements oxsteed_credit_reserve_funding_requirements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reserve_funding_requirements
    ADD CONSTRAINT oxsteed_credit_reserve_funding_requirements_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_reserve_policies oxsteed_credit_reserve_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reserve_policies
    ADD CONSTRAINT oxsteed_credit_reserve_policies_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_restaurant_conversions oxsteed_credit_restaurant_conversions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_restaurant_conversions
    ADD CONSTRAINT oxsteed_credit_restaurant_conversions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_restaurant_conversions oxsteed_credit_restaurant_conversions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_restaurant_conversions
    ADD CONSTRAINT oxsteed_credit_restaurant_conversions_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_sanctions_screenings oxsteed_credit_sanctions_screenings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_sanctions_screenings
    ADD CONSTRAINT oxsteed_credit_sanctions_screenings_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_settlement_cycles oxsteed_credit_settlement_cycles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlement_cycles
    ADD CONSTRAINT oxsteed_credit_settlement_cycles_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_settlement_reversals oxsteed_credit_settlement_reversals_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlement_reversals
    ADD CONSTRAINT oxsteed_credit_settlement_reversals_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_settlement_reversals oxsteed_credit_settlement_reversals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlement_reversals
    ADD CONSTRAINT oxsteed_credit_settlement_reversals_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_settlement_reversals oxsteed_credit_settlement_reversals_settlement_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlement_reversals
    ADD CONSTRAINT oxsteed_credit_settlement_reversals_settlement_id_key UNIQUE (settlement_id);


--
-- Name: oxsteed_credit_settlement_reversals oxsteed_credit_settlement_reversals_transaction_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlement_reversals
    ADD CONSTRAINT oxsteed_credit_settlement_reversals_transaction_id_key UNIQUE (transaction_id);


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlements_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlements
    ADD CONSTRAINT oxsteed_credit_settlements_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_settlements
    ADD CONSTRAINT oxsteed_credit_settlements_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_stepup_challenges oxsteed_credit_stepup_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_stepup_challenges
    ADD CONSTRAINT oxsteed_credit_stepup_challenges_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_topups oxsteed_credit_topups_stripe_payment_intent_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_topups
    ADD CONSTRAINT oxsteed_credit_topups_stripe_payment_intent_id_key UNIQUE (stripe_payment_intent_id);


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_transaction_en_transaction_id_account_id_ent_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transaction_entries
    ADD CONSTRAINT oxsteed_credit_transaction_en_transaction_id_account_id_ent_key UNIQUE (transaction_id, account_id, entry_side);


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_transaction_entries_account_id_sequence_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transaction_entries
    ADD CONSTRAINT oxsteed_credit_transaction_entries_account_id_sequence_key UNIQUE (account_id, sequence);


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_transaction_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transaction_entries
    ADD CONSTRAINT oxsteed_credit_transaction_entries_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transactions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transactions
    ADD CONSTRAINT oxsteed_credit_transactions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transactions
    ADD CONSTRAINT oxsteed_credit_transactions_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_withdrawals oxsteed_credit_withdrawals_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_withdrawals
    ADD CONSTRAINT oxsteed_credit_withdrawals_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: oxsteed_credit_withdrawals oxsteed_credit_withdrawals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_withdrawals
    ADD CONSTRAINT oxsteed_credit_withdrawals_pkey PRIMARY KEY (id);


--
-- Name: oxsteed_credit_withdrawals oxsteed_credit_withdrawals_stripe_transfer_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_withdrawals
    ADD CONSTRAINT oxsteed_credit_withdrawals_stripe_transfer_id_key UNIQUE (stripe_transfer_id);


--
-- Name: oxsteed_credit_worker_heartbeats oxsteed_credit_worker_heartbeats_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_worker_heartbeats
    ADD CONSTRAINT oxsteed_credit_worker_heartbeats_pkey PRIMARY KEY (job_name);


--
-- Name: oxsteed_funding_instructions oxsteed_funding_instructions_country_code_currency_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_funding_instructions
    ADD CONSTRAINT oxsteed_funding_instructions_country_code_currency_code_key UNIQUE (country_code, currency_code);


--
-- Name: oxsteed_funding_instructions oxsteed_funding_instructions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_funding_instructions
    ADD CONSTRAINT oxsteed_funding_instructions_pkey PRIMARY KEY (id);


--
-- Name: page_visibility_audit page_visibility_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.page_visibility_audit
    ADD CONSTRAINT page_visibility_audit_pkey PRIMARY KEY (id);


--
-- Name: page_visibility_rules page_visibility_rules_pattern_scope_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.page_visibility_rules
    ADD CONSTRAINT page_visibility_rules_pattern_scope_key UNIQUE (pattern, scope);


--
-- Name: page_visibility_rules page_visibility_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.page_visibility_rules
    ADD CONSTRAINT page_visibility_rules_pkey PRIMARY KEY (id);


--
-- Name: partner_category_map partner_category_map_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_category_map
    ADD CONSTRAINT partner_category_map_pkey PRIMARY KEY (partner_id, category_path, node_id);


--
-- Name: partner_feed_runs partner_feed_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_feed_runs
    ADD CONSTRAINT partner_feed_runs_pkey PRIMARY KEY (id);


--
-- Name: partner_feeds partner_feeds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_feeds
    ADD CONSTRAINT partner_feeds_pkey PRIMARY KEY (id);


--
-- Name: password_reset_attempts password_reset_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.password_reset_attempts
    ADD CONSTRAINT password_reset_attempts_pkey PRIMARY KEY (id);


--
-- Name: payment_country_policies payment_country_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_country_policies
    ADD CONSTRAINT payment_country_policies_pkey PRIMARY KEY (country_code);


--
-- Name: payment_fx_quotes payment_fx_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_fx_quotes
    ADD CONSTRAINT payment_fx_quotes_pkey PRIMARY KEY (id);


--
-- Name: payment_refund_attempts payment_refund_attempts_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_refund_attempts
    ADD CONSTRAINT payment_refund_attempts_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: payment_refund_attempts payment_refund_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_refund_attempts
    ADD CONSTRAINT payment_refund_attempts_pkey PRIMARY KEY (id);


--
-- Name: payment_refund_attempts payment_refund_attempts_stripe_refund_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_refund_attempts
    ADD CONSTRAINT payment_refund_attempts_stripe_refund_id_key UNIQUE (stripe_refund_id);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: payout_method_display_private payout_method_display_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_method_display_private
    ADD CONSTRAINT payout_method_display_private_pkey PRIMARY KEY (method_id);


--
-- Name: payout_methods payout_methods_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_methods
    ADD CONSTRAINT payout_methods_pkey PRIMARY KEY (id);


--
-- Name: payout_reconciliation payout_reconciliation_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_reconciliation
    ADD CONSTRAINT payout_reconciliation_pkey PRIMARY KEY (id);


--
-- Name: payout_reconciliation_private payout_reconciliation_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_reconciliation_private
    ADD CONSTRAINT payout_reconciliation_private_pkey PRIMARY KEY (reconciliation_id);


--
-- Name: payout_transactions payout_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payout_transactions
    ADD CONSTRAINT payout_transactions_pkey PRIMARY KEY (id);


--
-- Name: pending_registration_address_private pending_registration_address_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pending_registration_address_private
    ADD CONSTRAINT pending_registration_address_private_pkey PRIMARY KEY (registration_id);


--
-- Name: pending_registration_successor_indexes pending_registration_successor_indexes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pending_registration_successor_indexes
    ADD CONSTRAINT pending_registration_successor_indexes_pkey PRIMARY KEY (registration_id);


--
-- Name: pending_registrations pending_registrations_email_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pending_registrations
    ADD CONSTRAINT pending_registrations_email_unique UNIQUE (email);


--
-- Name: pending_registrations pending_registrations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pending_registrations
    ADD CONSTRAINT pending_registrations_pkey PRIMARY KEY (id);


--
-- Name: pending_registrations pending_registrations_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pending_registrations
    ADD CONSTRAINT pending_registrations_token_key UNIQUE (token);


--
-- Name: planned_need_cost_history planned_need_cost_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_need_cost_history
    ADD CONSTRAINT planned_need_cost_history_pkey PRIMARY KEY (id);


--
-- Name: planned_need_templates planned_need_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_need_templates
    ADD CONSTRAINT planned_need_templates_pkey PRIMARY KEY (id);


--
-- Name: planned_needs planned_needs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_needs
    ADD CONSTRAINT planned_needs_pkey PRIMARY KEY (id);


--
-- Name: plans plans_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_pkey PRIMARY KEY (id);


--
-- Name: plans plans_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.plans
    ADD CONSTRAINT plans_slug_key UNIQUE (slug);


--
-- Name: platform_config platform_config_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_config
    ADD CONSTRAINT platform_config_key_key UNIQUE (key);


--
-- Name: platform_config platform_config_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_config
    ADD CONSTRAINT platform_config_pkey PRIMARY KEY (id);


--
-- Name: platform_country_exceptions platform_country_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_country_exceptions
    ADD CONSTRAINT platform_country_exceptions_pkey PRIMARY KEY (id);


--
-- Name: platform_feature_countries platform_feature_countries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_countries
    ADD CONSTRAINT platform_feature_countries_pkey PRIMARY KEY (feature_key);


--
-- Name: platform_feature_grants platform_feature_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_grants
    ADD CONSTRAINT platform_feature_grants_pkey PRIMARY KEY (id);


--
-- Name: platform_feature_invite_requests platform_feature_invite_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invite_requests
    ADD CONSTRAINT platform_feature_invite_requests_pkey PRIMARY KEY (id);


--
-- Name: platform_feature_invites platform_feature_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_invites
    ADD CONSTRAINT platform_feature_invites_pkey PRIMARY KEY (id);


--
-- Name: platform_feature_legal_hold_clears platform_feature_legal_hold_clears_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_legal_hold_clears
    ADD CONSTRAINT platform_feature_legal_hold_clears_pkey PRIMARY KEY (id);


--
-- Name: platform_feature_level_changes platform_feature_level_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_level_changes
    ADD CONSTRAINT platform_feature_level_changes_pkey PRIMARY KEY (id);


--
-- Name: platform_feature_licenses platform_feature_licenses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_feature_licenses
    ADD CONSTRAINT platform_feature_licenses_pkey PRIMARY KEY (feature_key);


--
-- Name: platform_features platform_features_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_features
    ADD CONSTRAINT platform_features_pkey PRIMARY KEY (key);


--
-- Name: platform_ledger platform_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_ledger
    ADD CONSTRAINT platform_ledger_pkey PRIMARY KEY (id);


--
-- Name: platform_sector_grants platform_sector_grants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_grants
    ADD CONSTRAINT platform_sector_grants_pkey PRIMARY KEY (id);


--
-- Name: platform_sector_invites platform_sector_invites_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_invites
    ADD CONSTRAINT platform_sector_invites_pkey PRIMARY KEY (id);


--
-- Name: platform_sector_level_changes platform_sector_level_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sector_level_changes
    ADD CONSTRAINT platform_sector_level_changes_pkey PRIMARY KEY (id);


--
-- Name: platform_sectors platform_sectors_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_sectors
    ADD CONSTRAINT platform_sectors_pkey PRIMARY KEY (key);


--
-- Name: platform_settings platform_settings_key_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_key_unique UNIQUE (key);


--
-- Name: platform_settings platform_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_pkey PRIMARY KEY (key);


--
-- Name: platform_starter_set platform_starter_set_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_starter_set
    ADD CONSTRAINT platform_starter_set_pkey PRIMARY KEY (id);


--
-- Name: policy_notice_acknowledgements policy_notice_acknowledgements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_acknowledgements
    ADD CONSTRAINT policy_notice_acknowledgements_pkey PRIMARY KEY (user_id, policy_version);


--
-- Name: policy_notice_batches policy_notice_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_batches
    ADD CONSTRAINT policy_notice_batches_pkey PRIMARY KEY (id);


--
-- Name: policy_notice_campaigns policy_notice_campaigns_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_campaigns
    ADD CONSTRAINT policy_notice_campaigns_pkey PRIMARY KEY (id);


--
-- Name: policy_notice_campaigns policy_notice_campaigns_policy_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_campaigns
    ADD CONSTRAINT policy_notice_campaigns_policy_version_key UNIQUE (policy_version);


--
-- Name: policy_notice_daily_budget policy_notice_daily_budget_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_daily_budget
    ADD CONSTRAINT policy_notice_daily_budget_pkey PRIMARY KEY (day);


--
-- Name: policy_notice_deliveries policy_notice_deliveries_campaign_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_deliveries
    ADD CONSTRAINT policy_notice_deliveries_campaign_id_user_id_key UNIQUE (campaign_id, user_id);


--
-- Name: policy_notice_deliveries policy_notice_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_deliveries
    ADD CONSTRAINT policy_notice_deliveries_pkey PRIMARY KEY (id);


--
-- Name: policy_rules policy_rules_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_rules
    ADD CONSTRAINT policy_rules_code_key UNIQUE (code);


--
-- Name: policy_rules policy_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_rules
    ADD CONSTRAINT policy_rules_pkey PRIMARY KEY (id);


--
-- Name: pooled_order_participants pooled_order_participants_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_order_participants
    ADD CONSTRAINT pooled_order_participants_pkey PRIMARY KEY (id);


--
-- Name: pooled_order_participants pooled_order_participants_pooled_order_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_order_participants
    ADD CONSTRAINT pooled_order_participants_pooled_order_id_user_id_key UNIQUE (pooled_order_id, user_id);


--
-- Name: pooled_orders pooled_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_orders
    ADD CONSTRAINT pooled_orders_pkey PRIMARY KEY (id);


--
-- Name: pooled_orders pooled_orders_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_orders
    ADD CONSTRAINT pooled_orders_reference_key UNIQUE (reference);


--
-- Name: pooled_participant_destination_private pooled_participant_destination_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_participant_destination_private
    ADD CONSTRAINT pooled_participant_destination_private_pkey PRIMARY KEY (participant_id);


--
-- Name: practice_account_links practice_account_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_account_links
    ADD CONSTRAINT practice_account_links_pkey PRIMARY KEY (id);


--
-- Name: practice_account_links practice_account_links_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_account_links
    ADD CONSTRAINT practice_account_links_user_id_key UNIQUE (user_id);


--
-- Name: practice_handoff_codes practice_handoff_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_handoff_codes
    ADD CONSTRAINT practice_handoff_codes_pkey PRIMARY KEY (code_hash);


--
-- Name: practice_inbox_messages practice_inbox_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_inbox_messages
    ADD CONSTRAINT practice_inbox_messages_pkey PRIMARY KEY (id);


--
-- Name: practice_world_personas practice_world_personas_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_world_personas
    ADD CONSTRAINT practice_world_personas_pkey PRIMARY KEY (practice_world_id, persona);


--
-- Name: practice_world_personas practice_world_personas_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_world_personas
    ADD CONSTRAINT practice_world_personas_user_id_key UNIQUE (user_id);


--
-- Name: practice_world_seed_versions practice_world_seed_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_world_seed_versions
    ADD CONSTRAINT practice_world_seed_versions_pkey PRIMARY KEY (practice_world_id, seed_version);


--
-- Name: practice_worlds practice_worlds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.practice_worlds
    ADD CONSTRAINT practice_worlds_pkey PRIMARY KEY (practice_world_id);


--
-- Name: pre_chat_forms pre_chat_forms_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pre_chat_forms
    ADD CONSTRAINT pre_chat_forms_pkey PRIMARY KEY (id);


--
-- Name: pricing_override_log pricing_override_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_override_log
    ADD CONSTRAINT pricing_override_log_pkey PRIMARY KEY (id);


--
-- Name: pricing_overrides pricing_overrides_country_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_overrides
    ADD CONSTRAINT pricing_overrides_country_code_key UNIQUE (country_code);


--
-- Name: pricing_overrides pricing_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_overrides
    ADD CONSTRAINT pricing_overrides_pkey PRIMARY KEY (id);


--
-- Name: pricing_quotes pricing_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_quotes
    ADD CONSTRAINT pricing_quotes_pkey PRIMARY KEY (id);


--
-- Name: pricing_rule_audit pricing_rule_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_rule_audit
    ADD CONSTRAINT pricing_rule_audit_pkey PRIMARY KEY (id);


--
-- Name: pricing_rules pricing_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_rules
    ADD CONSTRAINT pricing_rules_pkey PRIMARY KEY (id);


--
-- Name: privacy_erasure_requests privacy_erasure_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.privacy_erasure_requests
    ADD CONSTRAINT privacy_erasure_requests_pkey PRIMARY KEY (id);


--
-- Name: privacy_export_verifications privacy_export_verifications_challenge_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.privacy_export_verifications
    ADD CONSTRAINT privacy_export_verifications_challenge_token_hash_key UNIQUE (challenge_token_hash);


--
-- Name: privacy_export_verifications privacy_export_verifications_export_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.privacy_export_verifications
    ADD CONSTRAINT privacy_export_verifications_export_token_hash_key UNIQUE (export_token_hash);


--
-- Name: privacy_export_verifications privacy_export_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.privacy_export_verifications
    ADD CONSTRAINT privacy_export_verifications_pkey PRIMARY KEY (id);


--
-- Name: product_bulk_tiers product_bulk_tiers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_bulk_tiers
    ADD CONSTRAINT product_bulk_tiers_pkey PRIMARY KEY (id);


--
-- Name: product_bulk_tiers product_bulk_tiers_product_id_min_quantity_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_bulk_tiers
    ADD CONSTRAINT product_bulk_tiers_product_id_min_quantity_key UNIQUE (product_id, min_quantity);


--
-- Name: product_bundle_items product_bundle_items_bundle_id_product_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_bundle_items
    ADD CONSTRAINT product_bundle_items_bundle_id_product_id_key UNIQUE (bundle_id, product_id);


--
-- Name: product_bundle_items product_bundle_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_bundle_items
    ADD CONSTRAINT product_bundle_items_pkey PRIMARY KEY (id);


--
-- Name: product_bundles product_bundles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_bundles
    ADD CONSTRAINT product_bundles_pkey PRIMARY KEY (id);


--
-- Name: product_pricing_history product_pricing_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_pricing_history
    ADD CONSTRAINT product_pricing_history_pkey PRIMARY KEY (id);


--
-- Name: product_pricing_rules product_pricing_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_pricing_rules
    ADD CONSTRAINT product_pricing_rules_pkey PRIMARY KEY (id);


--
-- Name: product_promo_code_usage product_promo_code_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_promo_code_usage
    ADD CONSTRAINT product_promo_code_usage_pkey PRIMARY KEY (id);


--
-- Name: product_promo_codes product_promo_codes_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_promo_codes
    ADD CONSTRAINT product_promo_codes_code_key UNIQUE (code);


--
-- Name: product_promo_codes product_promo_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_promo_codes
    ADD CONSTRAINT product_promo_codes_pkey PRIMARY KEY (id);


--
-- Name: product_promotions product_promotions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_promotions
    ADD CONSTRAINT product_promotions_pkey PRIMARY KEY (id);


--
-- Name: product_reviews product_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_reviews
    ADD CONSTRAINT product_reviews_pkey PRIMARY KEY (id);


--
-- Name: product_reviews product_reviews_product_id_helper_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.product_reviews
    ADD CONSTRAINT product_reviews_product_id_helper_id_key UNIQUE (product_id, helper_id);


--
-- Name: professional_compliance_records professional_compliance_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_compliance_records
    ADD CONSTRAINT professional_compliance_records_pkey PRIMARY KEY (id);


--
-- Name: professional_engagement_requests professional_engagement_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_engagement_requests
    ADD CONSTRAINT professional_engagement_requests_pkey PRIMARY KEY (id);


--
-- Name: professional_operation_settings professional_operation_settings_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_operation_settings
    ADD CONSTRAINT professional_operation_settings_business_id_key UNIQUE (business_id);


--
-- Name: professional_operation_settings professional_operation_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_operation_settings
    ADD CONSTRAINT professional_operation_settings_pkey PRIMARY KEY (id);


--
-- Name: professional_service_packages professional_service_packages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.professional_service_packages
    ADD CONSTRAINT professional_service_packages_pkey PRIMARY KEY (id);


--
-- Name: profile_slug_history profile_slug_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_slug_history
    ADD CONSTRAINT profile_slug_history_pkey PRIMARY KEY (id);


--
-- Name: profile_slug_history profile_slug_history_profile_type_slug_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_slug_history
    ADD CONSTRAINT profile_slug_history_profile_type_slug_key UNIQUE (profile_type, slug);


--
-- Name: profile_visibility_appeals profile_visibility_appeals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_appeals
    ADD CONSTRAINT profile_visibility_appeals_pkey PRIMARY KEY (id);


--
-- Name: profile_visibility_approvals profile_visibility_approvals_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_approvals
    ADD CONSTRAINT profile_visibility_approvals_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: profile_visibility_approvals profile_visibility_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_approvals
    ADD CONSTRAINT profile_visibility_approvals_pkey PRIMARY KEY (id);


--
-- Name: profile_visibility_owner_notifications profile_visibility_owner_notifications_delivery_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_owner_notifications
    ADD CONSTRAINT profile_visibility_owner_notifications_delivery_key_key UNIQUE (delivery_key);


--
-- Name: profile_visibility_owner_notifications profile_visibility_owner_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_owner_notifications
    ADD CONSTRAINT profile_visibility_owner_notifications_pkey PRIMARY KEY (id);


--
-- Name: profile_visibility_scheduled_actions profile_visibility_scheduled_actions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_scheduled_actions
    ADD CONSTRAINT profile_visibility_scheduled_actions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: profile_visibility_scheduled_actions profile_visibility_scheduled_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_visibility_scheduled_actions
    ADD CONSTRAINT profile_visibility_scheduled_actions_pkey PRIMARY KEY (id);


--
-- Name: promo_redemption_adjustments promo_redemption_adjustments_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promo_redemption_adjustments
    ADD CONSTRAINT promo_redemption_adjustments_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: promo_redemption_adjustments promo_redemption_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promo_redemption_adjustments
    ADD CONSTRAINT promo_redemption_adjustments_pkey PRIMARY KEY (id);


--
-- Name: promo_redemptions promo_redemptions_dispute_state_check; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.promo_redemptions
    ADD CONSTRAINT promo_redemptions_dispute_state_check CHECK (((dispute_state IS NULL) OR (dispute_state = ANY (ARRAY['held'::text, 'lost'::text, 'won'::text])))) NOT VALID;


--
-- Name: promo_redemptions promo_redemptions_full_reversal_check; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.promo_redemptions
    ADD CONSTRAINT promo_redemptions_full_reversal_check CHECK (((status <> 'reversed'::text) OR (final_reversed_cents = discount_cents))) NOT VALID;


--
-- Name: promo_redemptions promo_redemptions_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promo_redemptions
    ADD CONSTRAINT promo_redemptions_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: promo_redemptions promo_redemptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promo_redemptions
    ADD CONSTRAINT promo_redemptions_pkey PRIMARY KEY (id);


--
-- Name: promo_redemptions promo_redemptions_reversed_bounds_check; Type: CHECK CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.promo_redemptions
    ADD CONSTRAINT promo_redemptions_reversed_bounds_check CHECK (((reversed_cents >= 0) AND (reversed_cents <= discount_cents) AND (final_reversed_cents >= 0) AND (final_reversed_cents <= discount_cents) AND (held_reversed_cents >= 0) AND (held_reversed_cents <= discount_cents) AND (reversed_cents = GREATEST(final_reversed_cents, held_reversed_cents)))) NOT VALID;


--
-- Name: promotion_link_events promotion_link_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promotion_link_events
    ADD CONSTRAINT promotion_link_events_pkey PRIMARY KEY (id);


--
-- Name: propensity_calibration_reports propensity_calibration_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.propensity_calibration_reports
    ADD CONSTRAINT propensity_calibration_reports_pkey PRIMARY KEY (id);


--
-- Name: propensity_scores propensity_scores_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.propensity_scores
    ADD CONSTRAINT propensity_scores_pkey PRIMARY KEY (user_id, model);


--
-- Name: properties properties_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.properties
    ADD CONSTRAINT properties_pkey PRIMARY KEY (id);


--
-- Name: property_common_areas property_common_areas_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_common_areas
    ADD CONSTRAINT property_common_areas_pkey PRIMARY KEY (id);


--
-- Name: property_compliance_records property_compliance_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_compliance_records
    ADD CONSTRAINT property_compliance_records_pkey PRIMARY KEY (id);


--
-- Name: property_entry_records property_entry_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_entry_records
    ADD CONSTRAINT property_entry_records_pkey PRIMARY KEY (id);


--
-- Name: property_entry_records property_entry_records_request_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_entry_records
    ADD CONSTRAINT property_entry_records_request_id_key UNIQUE (request_id);


--
-- Name: property_incidents property_incidents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_incidents
    ADD CONSTRAINT property_incidents_pkey PRIMARY KEY (id);


--
-- Name: property_key_events property_key_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_key_events
    ADD CONSTRAINT property_key_events_pkey PRIMARY KEY (id);


--
-- Name: property_keys property_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_keys
    ADD CONSTRAINT property_keys_pkey PRIMARY KEY (id);


--
-- Name: property_maintenance_request_events property_maintenance_request_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_request_events
    ADD CONSTRAINT property_maintenance_request_events_pkey PRIMARY KEY (id);


--
-- Name: property_maintenance_requests property_maintenance_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_requests
    ADD CONSTRAINT property_maintenance_requests_pkey PRIMARY KEY (id);


--
-- Name: property_maintenance_schedules property_maintenance_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_schedules
    ADD CONSTRAINT property_maintenance_schedules_pkey PRIMARY KEY (id);


--
-- Name: property_management_packages property_management_packages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_management_packages
    ADD CONSTRAINT property_management_packages_pkey PRIMARY KEY (id);


--
-- Name: property_operation_settings property_operation_settings_business_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_operation_settings
    ADD CONSTRAINT property_operation_settings_business_id_key UNIQUE (business_id);


--
-- Name: property_operation_settings property_operation_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_operation_settings
    ADD CONSTRAINT property_operation_settings_pkey PRIMARY KEY (id);


--
-- Name: property_portfolio_units property_portfolio_units_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_portfolio_units
    ADD CONSTRAINT property_portfolio_units_pkey PRIMARY KEY (id);


--
-- Name: property_reserve_movements property_reserve_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_reserve_movements
    ADD CONSTRAINT property_reserve_movements_pkey PRIMARY KEY (id);


--
-- Name: property_staff_assignments property_staff_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_staff_assignments
    ADD CONSTRAINT property_staff_assignments_pkey PRIMARY KEY (id);


--
-- Name: property_turnovers property_turnovers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_turnovers
    ADD CONSTRAINT property_turnovers_pkey PRIMARY KEY (id);


--
-- Name: property_vendor_invoices property_vendor_invoices_business_id_vendor_id_invoice_numb_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendor_invoices
    ADD CONSTRAINT property_vendor_invoices_business_id_vendor_id_invoice_numb_key UNIQUE (business_id, vendor_id, invoice_number);


--
-- Name: property_vendor_invoices property_vendor_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendor_invoices
    ADD CONSTRAINT property_vendor_invoices_pkey PRIMARY KEY (id);


--
-- Name: property_vendors property_vendors_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_vendors
    ADD CONSTRAINT property_vendors_pkey PRIMARY KEY (id);


--
-- Name: property_work_orders property_work_orders_business_id_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_orders
    ADD CONSTRAINT property_work_orders_business_id_number_key UNIQUE (business_id, number);


--
-- Name: property_work_orders property_work_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_orders
    ADD CONSTRAINT property_work_orders_pkey PRIMARY KEY (id);


--
-- Name: property_work_quotes property_work_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_work_quotes
    ADD CONSTRAINT property_work_quotes_pkey PRIMARY KEY (id);


--
-- Name: prospect_businesses prospect_businesses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_businesses
    ADD CONSTRAINT prospect_businesses_pkey PRIMARY KEY (id);


--
-- Name: prospect_businesses prospect_businesses_source_source_record_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_businesses
    ADD CONSTRAINT prospect_businesses_source_source_record_id_key UNIQUE (source, source_record_id);


--
-- Name: prospect_imports prospect_imports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_imports
    ADD CONSTRAINT prospect_imports_pkey PRIMARY KEY (id);


--
-- Name: prospect_imports prospect_imports_source_content_sha256_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_imports
    ADD CONSTRAINT prospect_imports_source_content_sha256_key UNIQUE (source, content_sha256);


--
-- Name: prospect_suppressions prospect_suppressions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_suppressions
    ADD CONSTRAINT prospect_suppressions_pkey PRIMARY KEY (id);


--
-- Name: provisioning_exceptions provisioning_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.provisioning_exceptions
    ADD CONSTRAINT provisioning_exceptions_pkey PRIMARY KEY (id);


--
-- Name: pulse_score_events pulse_score_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pulse_score_events
    ADD CONSTRAINT pulse_score_events_pkey PRIMARY KEY (id);


--
-- Name: pulse_score_settings pulse_score_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pulse_score_settings
    ADD CONSTRAINT pulse_score_settings_pkey PRIMARY KEY (user_id);


--
-- Name: purchase_order_destination_private purchase_order_destination_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_order_destination_private
    ADD CONSTRAINT purchase_order_destination_private_pkey PRIMARY KEY (purchase_order_id);


--
-- Name: purchase_orders purchase_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_pkey PRIMARY KEY (id);


--
-- Name: purchase_orders purchase_orders_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders
    ADD CONSTRAINT purchase_orders_reference_key UNIQUE (reference);


--
-- Name: push_subscriptions push_subscriptions_endpoint_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: qr_code_downloads qr_code_downloads_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_code_downloads
    ADD CONSTRAINT qr_code_downloads_pkey PRIMARY KEY (id);


--
-- Name: qr_codes qr_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_codes
    ADD CONSTRAINT qr_codes_pkey PRIMARY KEY (id);


--
-- Name: qr_export_purchases qr_export_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_export_purchases
    ADD CONSTRAINT qr_export_purchases_pkey PRIMARY KEY (id);


--
-- Name: qr_export_purchases qr_export_purchases_stripe_checkout_session_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_export_purchases
    ADD CONSTRAINT qr_export_purchases_stripe_checkout_session_id_key UNIQUE (stripe_checkout_session_id);


--
-- Name: qr_payment_codes qr_payment_codes_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_payment_codes
    ADD CONSTRAINT qr_payment_codes_code_key UNIQUE (code);


--
-- Name: qr_payment_codes qr_payment_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_payment_codes
    ADD CONSTRAINT qr_payment_codes_pkey PRIMARY KEY (id);


--
-- Name: qr_payments qr_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_payments
    ADD CONSTRAINT qr_payments_pkey PRIMARY KEY (id);


--
-- Name: qr_payments qr_payments_stripe_checkout_session_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_payments
    ADD CONSTRAINT qr_payments_stripe_checkout_session_id_key UNIQUE (stripe_checkout_session_id);


--
-- Name: queue_analytics_snapshots queue_analytics_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_analytics_snapshots
    ADD CONSTRAINT queue_analytics_snapshots_pkey PRIMARY KEY (id);


--
-- Name: queue_closure_events queue_closure_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_closure_events
    ADD CONSTRAINT queue_closure_events_pkey PRIMARY KEY (id);


--
-- Name: queue_events queue_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_events
    ADD CONSTRAINT queue_events_pkey PRIMARY KEY (id);


--
-- Name: quote_request_crew quote_request_crew_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_request_crew
    ADD CONSTRAINT quote_request_crew_pkey PRIMARY KEY (quote_request_id, user_id);


--
-- Name: quote_request_services quote_request_services_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_request_services
    ADD CONSTRAINT quote_request_services_pkey PRIMARY KEY (id);


--
-- Name: quote_request_services quote_request_services_quote_request_id_service_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_request_services
    ADD CONSTRAINT quote_request_services_quote_request_id_service_id_key UNIQUE (quote_request_id, service_id);


--
-- Name: quote_requests quote_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_requests
    ADD CONSTRAINT quote_requests_pkey PRIMARY KEY (id);


--
-- Name: recommendation_dismissals recommendation_dismissals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recommendation_dismissals
    ADD CONSTRAINT recommendation_dismissals_pkey PRIMARY KEY (id);


--
-- Name: recommendation_dismissals recommendation_dismissals_user_id_recommendation_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recommendation_dismissals
    ADD CONSTRAINT recommendation_dismissals_user_id_recommendation_id_key UNIQUE (user_id, recommendation_id);


--
-- Name: reconciliation_exceptions reconciliation_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reconciliation_exceptions
    ADD CONSTRAINT reconciliation_exceptions_pkey PRIMARY KEY (id);


--
-- Name: recurring_booking_subscriptions recurring_booking_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recurring_booking_subscriptions
    ADD CONSTRAINT recurring_booking_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: recurring_service_schedules recurring_service_schedules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recurring_service_schedules
    ADD CONSTRAINT recurring_service_schedules_pkey PRIMARY KEY (id);


--
-- Name: reengagement_log reengagement_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reengagement_log
    ADD CONSTRAINT reengagement_log_pkey PRIMARY KEY (id);


--
-- Name: reengagement_log reengagement_log_user_id_trigger_job_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reengagement_log
    ADD CONSTRAINT reengagement_log_user_id_trigger_job_id_key UNIQUE (user_id, trigger_job_id);


--
-- Name: region_geo_source_switches region_geo_source_switches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.region_geo_source_switches
    ADD CONSTRAINT region_geo_source_switches_pkey PRIMARY KEY (id);


--
-- Name: release_history release_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.release_history
    ADD CONSTRAINT release_history_pkey PRIMARY KEY (id);


--
-- Name: restaurant_accounting_documents restaurant_accounting_documents_export_id_document_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_documents
    ADD CONSTRAINT restaurant_accounting_documents_export_id_document_date_key UNIQUE (export_id, document_date);


--
-- Name: restaurant_accounting_documents restaurant_accounting_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_documents
    ADD CONSTRAINT restaurant_accounting_documents_pkey PRIMARY KEY (id);


--
-- Name: restaurant_accounting_exports restaurant_accounting_exports_integration_id_idempotency_ke_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_exports
    ADD CONSTRAINT restaurant_accounting_exports_integration_id_idempotency_ke_key UNIQUE (integration_id, idempotency_key);


--
-- Name: restaurant_accounting_exports restaurant_accounting_exports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_exports
    ADD CONSTRAINT restaurant_accounting_exports_pkey PRIMARY KEY (id);


--
-- Name: restaurant_accounting_integrations restaurant_accounting_integrations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_integrations
    ADD CONSTRAINT restaurant_accounting_integrations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_accounting_integrations restaurant_accounting_integrations_restaurant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_integrations
    ADD CONSTRAINT restaurant_accounting_integrations_restaurant_id_id_key UNIQUE (restaurant_id, id);


--
-- Name: restaurant_accounting_integrations restaurant_accounting_integrations_restaurant_id_provider_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_integrations
    ADD CONSTRAINT restaurant_accounting_integrations_restaurant_id_provider_key UNIQUE (restaurant_id, provider);


--
-- Name: restaurant_accounting_oauth_states restaurant_accounting_oauth_states_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_oauth_states
    ADD CONSTRAINT restaurant_accounting_oauth_states_pkey PRIMARY KEY (state_hash);


--
-- Name: restaurant_announcement_acks restaurant_announcement_acks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_announcement_acks
    ADD CONSTRAINT restaurant_announcement_acks_pkey PRIMARY KEY (announcement_id, user_id);


--
-- Name: restaurant_announcements restaurant_announcements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_announcements
    ADD CONSTRAINT restaurant_announcements_pkey PRIMARY KEY (id);


--
-- Name: restaurant_app_devices restaurant_app_devices_pairing_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_app_devices
    ADD CONSTRAINT restaurant_app_devices_pairing_code_key UNIQUE (pairing_code);


--
-- Name: restaurant_app_devices restaurant_app_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_app_devices
    ADD CONSTRAINT restaurant_app_devices_pkey PRIMARY KEY (id);


--
-- Name: restaurant_audit_findings restaurant_audit_findings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_findings
    ADD CONSTRAINT restaurant_audit_findings_pkey PRIMARY KEY (id);


--
-- Name: restaurant_audit_items restaurant_audit_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_items
    ADD CONSTRAINT restaurant_audit_items_pkey PRIMARY KEY (id);


--
-- Name: restaurant_audit_scores restaurant_audit_scores_audit_id_item_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_scores
    ADD CONSTRAINT restaurant_audit_scores_audit_id_item_id_key UNIQUE (audit_id, item_id);


--
-- Name: restaurant_audit_scores restaurant_audit_scores_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_scores
    ADD CONSTRAINT restaurant_audit_scores_pkey PRIMARY KEY (id);


--
-- Name: restaurant_audit_templates restaurant_audit_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_templates
    ADD CONSTRAINT restaurant_audit_templates_pkey PRIMARY KEY (id);


--
-- Name: restaurant_audits restaurant_audits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audits
    ADD CONSTRAINT restaurant_audits_pkey PRIMARY KEY (id);


--
-- Name: restaurant_brand_menu_rollouts restaurant_brand_menu_rollouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brand_menu_rollouts
    ADD CONSTRAINT restaurant_brand_menu_rollouts_pkey PRIMARY KEY (id);


--
-- Name: restaurant_brands restaurant_brands_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brands
    ADD CONSTRAINT restaurant_brands_pkey PRIMARY KEY (id);


--
-- Name: restaurant_break_attestations restaurant_break_attestations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_break_attestations
    ADD CONSTRAINT restaurant_break_attestations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_channel_pauses restaurant_channel_pauses_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_channel_pauses
    ADD CONSTRAINT restaurant_channel_pauses_pkey PRIMARY KEY (id);


--
-- Name: restaurant_checklist_run_items restaurant_checklist_run_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_run_items
    ADD CONSTRAINT restaurant_checklist_run_items_pkey PRIMARY KEY (id);


--
-- Name: restaurant_checklist_runs restaurant_checklist_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_runs
    ADD CONSTRAINT restaurant_checklist_runs_pkey PRIMARY KEY (id);


--
-- Name: restaurant_checklist_tasks restaurant_checklist_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_tasks
    ADD CONSTRAINT restaurant_checklist_tasks_pkey PRIMARY KEY (id);


--
-- Name: restaurant_checklists restaurant_checklists_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklists
    ADD CONSTRAINT restaurant_checklists_pkey PRIMARY KEY (id);


--
-- Name: restaurant_closure_order_dispositions restaurant_closure_order_dispositions_closure_id_order_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_closure_order_dispositions
    ADD CONSTRAINT restaurant_closure_order_dispositions_closure_id_order_id_key UNIQUE (closure_id, order_id);


--
-- Name: restaurant_closure_order_dispositions restaurant_closure_order_dispositions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_closure_order_dispositions
    ADD CONSTRAINT restaurant_closure_order_dispositions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_connect_accounts restaurant_connect_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_connect_accounts
    ADD CONSTRAINT restaurant_connect_accounts_pkey PRIMARY KEY (id);


--
-- Name: restaurant_connect_accounts restaurant_connect_accounts_restaurant_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_connect_accounts
    ADD CONSTRAINT restaurant_connect_accounts_restaurant_id_key UNIQUE (restaurant_id);


--
-- Name: restaurant_connect_accounts restaurant_connect_accounts_stripe_account_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_connect_accounts
    ADD CONSTRAINT restaurant_connect_accounts_stripe_account_id_key UNIQUE (stripe_account_id);


--
-- Name: restaurant_corrective_actions restaurant_corrective_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_corrective_actions
    ADD CONSTRAINT restaurant_corrective_actions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_credit_approvals restaurant_credit_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_approvals
    ADD CONSTRAINT restaurant_credit_approvals_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_credit_conversion_policy restaurant_credit_conversion_policy_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_conversion_policy
    ADD CONSTRAINT restaurant_credit_conversion_policy_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_credit_derisks restaurant_credit_derisks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_derisks
    ADD CONSTRAINT restaurant_credit_derisks_pkey PRIMARY KEY (id);


--
-- Name: restaurant_credit_exposure restaurant_credit_exposure_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_exposure
    ADD CONSTRAINT restaurant_credit_exposure_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_credit_funding_submissions restaurant_credit_funding_sub_restaurant_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_funding_submissions
    ADD CONSTRAINT restaurant_credit_funding_sub_restaurant_id_idempotency_key_key UNIQUE (restaurant_id, idempotency_key);


--
-- Name: restaurant_credit_funding_submissions restaurant_credit_funding_submissions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_funding_submissions
    ADD CONSTRAINT restaurant_credit_funding_submissions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_credit_migrations restaurant_credit_migrations_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_migrations
    ADD CONSTRAINT restaurant_credit_migrations_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: restaurant_credit_migrations restaurant_credit_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_migrations
    ADD CONSTRAINT restaurant_credit_migrations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_credit_reserve_ledger restaurant_credit_reserve_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserve_ledger
    ADD CONSTRAINT restaurant_credit_reserve_ledger_pkey PRIMARY KEY (id);


--
-- Name: restaurant_credit_reserve_purchases restaurant_credit_reserve_pur_restaurant_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserve_purchases
    ADD CONSTRAINT restaurant_credit_reserve_pur_restaurant_id_idempotency_key_key UNIQUE (restaurant_id, idempotency_key);


--
-- Name: restaurant_credit_reserve_purchases restaurant_credit_reserve_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserve_purchases
    ADD CONSTRAINT restaurant_credit_reserve_purchases_pkey PRIMARY KEY (id);


--
-- Name: restaurant_credit_reserves restaurant_credit_reserves_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserves
    ADD CONSTRAINT restaurant_credit_reserves_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_crew_badges restaurant_crew_badges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_badges
    ADD CONSTRAINT restaurant_crew_badges_pkey PRIMARY KEY (id);


--
-- Name: restaurant_crew_quiz_results restaurant_crew_quiz_results_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_quiz_results
    ADD CONSTRAINT restaurant_crew_quiz_results_pkey PRIMARY KEY (id);


--
-- Name: restaurant_crew_shifts restaurant_crew_shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_shifts
    ADD CONSTRAINT restaurant_crew_shifts_pkey PRIMARY KEY (id);


--
-- Name: restaurant_crew_task_comments restaurant_crew_task_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_comments
    ADD CONSTRAINT restaurant_crew_task_comments_pkey PRIMARY KEY (id);


--
-- Name: restaurant_crew_task_events restaurant_crew_task_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_events
    ADD CONSTRAINT restaurant_crew_task_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_crew_task_proofs restaurant_crew_task_proofs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_proofs
    ADD CONSTRAINT restaurant_crew_task_proofs_pkey PRIMARY KEY (id);


--
-- Name: restaurant_crew_tasks restaurant_crew_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_tasks
    ADD CONSTRAINT restaurant_crew_tasks_pkey PRIMARY KEY (id);


--
-- Name: restaurant_crew_training_modules restaurant_crew_training_modules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_training_modules
    ADD CONSTRAINT restaurant_crew_training_modules_pkey PRIMARY KEY (id);


--
-- Name: restaurant_daily_counters restaurant_daily_counters_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_daily_counters
    ADD CONSTRAINT restaurant_daily_counters_pkey PRIMARY KEY (id);


--
-- Name: restaurant_daily_rollups restaurant_daily_rollups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_daily_rollups
    ADD CONSTRAINT restaurant_daily_rollups_pkey PRIMARY KEY (id);


--
-- Name: restaurant_daily_rollups restaurant_daily_rollups_restaurant_id_location_id_from_dat_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_daily_rollups
    ADD CONSTRAINT restaurant_daily_rollups_restaurant_id_location_id_from_dat_key UNIQUE NULLS NOT DISTINCT (restaurant_id, location_id, from_date, to_date, kind);


--
-- Name: restaurant_declared_cash_tips restaurant_declared_cash_tips_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_declared_cash_tips
    ADD CONSTRAINT restaurant_declared_cash_tips_pkey PRIMARY KEY (id);


--
-- Name: restaurant_delivery_marketplace_orders restaurant_delivery_marketpla_integration_id_external_order_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_orders
    ADD CONSTRAINT restaurant_delivery_marketpla_integration_id_external_order_key UNIQUE (integration_id, external_order_id);


--
-- Name: restaurant_delivery_marketplace_integrations restaurant_delivery_marketplace_integrations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_integrations
    ADD CONSTRAINT restaurant_delivery_marketplace_integrations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_delivery_marketplace_orders restaurant_delivery_marketplace_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_orders
    ADD CONSTRAINT restaurant_delivery_marketplace_orders_pkey PRIMARY KEY (id);


--
-- Name: restaurant_devices restaurant_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_devices
    ADD CONSTRAINT restaurant_devices_pkey PRIMARY KEY (id);


--
-- Name: restaurant_discount_definitions restaurant_discount_definitions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_discount_definitions
    ADD CONSTRAINT restaurant_discount_definitions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_discount_definitions restaurant_discount_definitions_restaurant_id_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_discount_definitions
    ADD CONSTRAINT restaurant_discount_definitions_restaurant_id_code_key UNIQUE (restaurant_id, code);


--
-- Name: restaurant_equipment_downtime restaurant_equipment_downtime_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_equipment_downtime
    ADD CONSTRAINT restaurant_equipment_downtime_pkey PRIMARY KEY (id);


--
-- Name: restaurant_erasure_requests restaurant_erasure_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_erasure_requests
    ADD CONSTRAINT restaurant_erasure_requests_pkey PRIMARY KEY (id);


--
-- Name: restaurant_exception_snoozes restaurant_exception_snoozes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_exception_snoozes
    ADD CONSTRAINT restaurant_exception_snoozes_pkey PRIMARY KEY (id);


--
-- Name: restaurant_fx_policies restaurant_fx_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_policies
    ADD CONSTRAINT restaurant_fx_policies_pkey PRIMARY KEY (id);


--
-- Name: restaurant_fx_rates restaurant_fx_rates_base_currency_quote_currency_rate_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_rates
    ADD CONSTRAINT restaurant_fx_rates_base_currency_quote_currency_rate_date_key UNIQUE (base_currency, quote_currency, rate_date);


--
-- Name: restaurant_fx_rates restaurant_fx_rates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_rates
    ADD CONSTRAINT restaurant_fx_rates_pkey PRIMARY KEY (id);


--
-- Name: restaurant_gift_card_fulfillments restaurant_gift_card_fulfillments_gift_card_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_fulfillments
    ADD CONSTRAINT restaurant_gift_card_fulfillments_gift_card_id_key UNIQUE (gift_card_id);


--
-- Name: restaurant_gift_card_fulfillments restaurant_gift_card_fulfillments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_fulfillments
    ADD CONSTRAINT restaurant_gift_card_fulfillments_pkey PRIMARY KEY (id);


--
-- Name: restaurant_gift_card_ledger restaurant_gift_card_ledger_gift_card_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_ledger
    ADD CONSTRAINT restaurant_gift_card_ledger_gift_card_id_idempotency_key_key UNIQUE (gift_card_id, idempotency_key);


--
-- Name: restaurant_gift_card_ledger restaurant_gift_card_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_ledger
    ADD CONSTRAINT restaurant_gift_card_ledger_pkey PRIMARY KEY (id);


--
-- Name: restaurant_gift_card_products restaurant_gift_card_products_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_products
    ADD CONSTRAINT restaurant_gift_card_products_pkey PRIMARY KEY (id);


--
-- Name: restaurant_gift_card_products restaurant_gift_card_products_restaurant_id_sku_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_products
    ADD CONSTRAINT restaurant_gift_card_products_restaurant_id_sku_key UNIQUE (restaurant_id, sku);


--
-- Name: restaurant_gift_card_reconciliations restaurant_gift_card_reconcil_restaurant_id_source_external_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_reconciliations
    ADD CONSTRAINT restaurant_gift_card_reconcil_restaurant_id_source_external_key UNIQUE (restaurant_id, source, external_reference, gift_card_id);


--
-- Name: restaurant_gift_card_reconciliations restaurant_gift_card_reconciliations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_reconciliations
    ADD CONSTRAINT restaurant_gift_card_reconciliations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_gift_cards restaurant_gift_cards_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_cards
    ADD CONSTRAINT restaurant_gift_cards_pkey PRIMARY KEY (id);


--
-- Name: restaurant_gift_cards restaurant_gift_cards_restaurant_id_code_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_cards
    ADD CONSTRAINT restaurant_gift_cards_restaurant_id_code_hash_key UNIQUE (restaurant_id, code_hash);


--
-- Name: restaurant_help_requests restaurant_help_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_help_requests
    ADD CONSTRAINT restaurant_help_requests_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_adjustments restaurant_inventory_adjustments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_adjustments
    ADD CONSTRAINT restaurant_inventory_adjustments_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_audit_events restaurant_inventory_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_audit_events
    ADD CONSTRAINT restaurant_inventory_audit_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_availability_events restaurant_inventory_availability_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_availability_events
    ADD CONSTRAINT restaurant_inventory_availability_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_count_lines restaurant_inventory_count_lin_session_id_inventory_item_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_lines
    ADD CONSTRAINT restaurant_inventory_count_lin_session_id_inventory_item_id_key UNIQUE (session_id, inventory_item_id);


--
-- Name: restaurant_inventory_count_lines restaurant_inventory_count_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_lines
    ADD CONSTRAINT restaurant_inventory_count_lines_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_count_sessions restaurant_inventory_count_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_sessions
    ADD CONSTRAINT restaurant_inventory_count_sessions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_item_mappings restaurant_inventory_item_map_restaurant_id_inventory_item__key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_item_mappings
    ADD CONSTRAINT restaurant_inventory_item_map_restaurant_id_inventory_item__key UNIQUE (restaurant_id, inventory_item_id, menu_item_id);


--
-- Name: restaurant_inventory_item_mappings restaurant_inventory_item_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_item_mappings
    ADD CONSTRAINT restaurant_inventory_item_mappings_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_items restaurant_inventory_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_items
    ADD CONSTRAINT restaurant_inventory_items_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_lot_consumptions restaurant_inventory_lot_consumptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lot_consumptions
    ADD CONSTRAINT restaurant_inventory_lot_consumptions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_lots restaurant_inventory_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lots
    ADD CONSTRAINT restaurant_inventory_lots_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_modifier_mappings restaurant_inventory_modifier_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_modifier_mappings
    ADD CONSTRAINT restaurant_inventory_modifier_mappings_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_modifier_mappings restaurant_inventory_modifier_restaurant_id_modifier_id_inv_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_modifier_mappings
    ADD CONSTRAINT restaurant_inventory_modifier_restaurant_id_modifier_id_inv_key UNIQUE (restaurant_id, modifier_id, inventory_item_id);


--
-- Name: restaurant_inventory_operation_replays restaurant_inventory_operation_replays_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_operation_replays
    ADD CONSTRAINT restaurant_inventory_operation_replays_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_order_reservations restaurant_inventory_order_re_food_order_item_id_inventory__key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_order_reservations
    ADD CONSTRAINT restaurant_inventory_order_re_food_order_item_id_inventory__key UNIQUE (food_order_item_id, inventory_item_id);


--
-- Name: restaurant_inventory_order_reservations restaurant_inventory_order_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_order_reservations
    ADD CONSTRAINT restaurant_inventory_order_reservations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_purchase_requests restaurant_inventory_purchase_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_purchase_requests
    ADD CONSTRAINT restaurant_inventory_purchase_requests_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_recall_lots restaurant_inventory_recall_lots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recall_lots
    ADD CONSTRAINT restaurant_inventory_recall_lots_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_recall_lots restaurant_inventory_recall_lots_recall_id_lot_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recall_lots
    ADD CONSTRAINT restaurant_inventory_recall_lots_recall_id_lot_id_key UNIQUE (recall_id, lot_id);


--
-- Name: restaurant_inventory_recalls restaurant_inventory_recalls_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recalls
    ADD CONSTRAINT restaurant_inventory_recalls_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_receipt_lines restaurant_inventory_receipt_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipt_lines
    ADD CONSTRAINT restaurant_inventory_receipt_lines_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts
    ADD CONSTRAINT restaurant_inventory_receipts_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_refund_restores restaurant_inventory_refund_r_restaurant_id_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_refund_restores
    ADD CONSTRAINT restaurant_inventory_refund_r_restaurant_id_idempotency_key_key UNIQUE (restaurant_id, idempotency_key, food_order_item_id);


--
-- Name: restaurant_inventory_refund_restores restaurant_inventory_refund_restores_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_refund_restores
    ADD CONSTRAINT restaurant_inventory_refund_restores_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_storage_areas restaurant_inventory_storage_areas_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_storage_areas
    ADD CONSTRAINT restaurant_inventory_storage_areas_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_storage_areas restaurant_inventory_storage_areas_restaurant_id_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_storage_areas
    ADD CONSTRAINT restaurant_inventory_storage_areas_restaurant_id_name_key UNIQUE (restaurant_id, name);


--
-- Name: restaurant_inventory_supplier_catalog restaurant_inventory_supplier_catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_catalog
    ADD CONSTRAINT restaurant_inventory_supplier_catalog_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_supplier_issues restaurant_inventory_supplier_issues_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_issues
    ADD CONSTRAINT restaurant_inventory_supplier_issues_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_supplier_catalog restaurant_inventory_supplier_restaurant_id_supplier_id_inv_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_catalog
    ADD CONSTRAINT restaurant_inventory_supplier_restaurant_id_supplier_id_inv_key UNIQUE (restaurant_id, supplier_id, inventory_item_id);


--
-- Name: restaurant_inventory_suppliers restaurant_inventory_suppliers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_suppliers
    ADD CONSTRAINT restaurant_inventory_suppliers_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_suppliers restaurant_inventory_suppliers_restaurant_id_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_suppliers
    ADD CONSTRAINT restaurant_inventory_suppliers_restaurant_id_name_key UNIQUE (restaurant_id, name);


--
-- Name: restaurant_inventory_transfer_receipts restaurant_inventory_transfer_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfer_receipts
    ADD CONSTRAINT restaurant_inventory_transfer_receipts_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers
    ADD CONSTRAINT restaurant_inventory_transfers_pkey PRIMARY KEY (id);


--
-- Name: restaurant_inventory_vendor_price_history restaurant_inventory_vendor_price_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_vendor_price_history
    ADD CONSTRAINT restaurant_inventory_vendor_price_history_pkey PRIMARY KEY (id);


--
-- Name: restaurant_kiosk_settings restaurant_kiosk_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kiosk_settings
    ADD CONSTRAINT restaurant_kiosk_settings_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_kitchen_events restaurant_kitchen_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_events
    ADD CONSTRAINT restaurant_kitchen_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_kitchen_stations restaurant_kitchen_stations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_stations
    ADD CONSTRAINT restaurant_kitchen_stations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_kitchen_stations restaurant_kitchen_stations_restaurant_id_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_stations
    ADD CONSTRAINT restaurant_kitchen_stations_restaurant_id_name_key UNIQUE (restaurant_id, name);


--
-- Name: restaurant_labor_borrows restaurant_labor_borrows_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_borrows
    ADD CONSTRAINT restaurant_labor_borrows_pkey PRIMARY KEY (id);


--
-- Name: restaurant_labor_jurisdictions restaurant_labor_jurisdictions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_jurisdictions
    ADD CONSTRAINT restaurant_labor_jurisdictions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_labor_policies restaurant_labor_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_policies
    ADD CONSTRAINT restaurant_labor_policies_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_location_closures restaurant_location_closures_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_closures
    ADD CONSTRAINT restaurant_location_closures_pkey PRIMARY KEY (id);


--
-- Name: restaurant_location_labor_policies restaurant_location_labor_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_labor_policies
    ADD CONSTRAINT restaurant_location_labor_policies_pkey PRIMARY KEY (restaurant_id, location_id);


--
-- Name: restaurant_location_memberships restaurant_location_memberships_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_memberships
    ADD CONSTRAINT restaurant_location_memberships_pkey PRIMARY KEY (id);


--
-- Name: restaurant_location_rate_private restaurant_location_rate_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_rate_private
    ADD CONSTRAINT restaurant_location_rate_private_pkey PRIMARY KEY (assignment_id);


--
-- Name: restaurant_location_readiness restaurant_location_readiness_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_readiness
    ADD CONSTRAINT restaurant_location_readiness_pkey PRIMARY KEY (location_id);


--
-- Name: restaurant_location_special_hours restaurant_location_special_hours_location_id_on_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_special_hours
    ADD CONSTRAINT restaurant_location_special_hours_location_id_on_date_key UNIQUE (location_id, on_date);


--
-- Name: restaurant_location_special_hours restaurant_location_special_hours_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_special_hours
    ADD CONSTRAINT restaurant_location_special_hours_pkey PRIMARY KEY (id);


--
-- Name: restaurant_location_tip_pool_settings restaurant_location_tip_pool_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_tip_pool_settings
    ADD CONSTRAINT restaurant_location_tip_pool_settings_pkey PRIMARY KEY (restaurant_id, location_id);


--
-- Name: restaurant_locations restaurant_locations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_locations
    ADD CONSTRAINT restaurant_locations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_logbook_entries restaurant_logbook_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_logbook_entries
    ADD CONSTRAINT restaurant_logbook_entries_pkey PRIMARY KEY (id);


--
-- Name: restaurant_loyalty_campaign_deliveries restaurant_loyalty_campaign_d_campaign_id_customer_id_chann_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaign_deliveries
    ADD CONSTRAINT restaurant_loyalty_campaign_d_campaign_id_customer_id_chann_key UNIQUE (campaign_id, customer_id, channel);


--
-- Name: restaurant_loyalty_campaign_deliveries restaurant_loyalty_campaign_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaign_deliveries
    ADD CONSTRAINT restaurant_loyalty_campaign_deliveries_pkey PRIMARY KEY (id);


--
-- Name: restaurant_loyalty_campaigns restaurant_loyalty_campaigns_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaigns
    ADD CONSTRAINT restaurant_loyalty_campaigns_pkey PRIMARY KEY (id);


--
-- Name: restaurant_loyalty_campaigns restaurant_loyalty_campaigns_restaurant_id_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaigns
    ADD CONSTRAINT restaurant_loyalty_campaigns_restaurant_id_name_key UNIQUE (restaurant_id, name);


--
-- Name: restaurant_loyalty_segments restaurant_loyalty_segments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_segments
    ADD CONSTRAINT restaurant_loyalty_segments_pkey PRIMARY KEY (id);


--
-- Name: restaurant_loyalty_segments restaurant_loyalty_segments_restaurant_id_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_segments
    ADD CONSTRAINT restaurant_loyalty_segments_restaurant_id_name_key UNIQUE (restaurant_id, name);


--
-- Name: restaurant_marketplace_webhook_receipts restaurant_marketplace_webhook_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_marketplace_webhook_receipts
    ADD CONSTRAINT restaurant_marketplace_webhook_receipts_pkey PRIMARY KEY (integration_id, event_id);


--
-- Name: restaurant_media_flags restaurant_media_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_flags
    ADD CONSTRAINT restaurant_media_flags_pkey PRIMARY KEY (id);


--
-- Name: restaurant_media_items restaurant_media_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_items
    ADD CONSTRAINT restaurant_media_items_pkey PRIMARY KEY (media_id, menu_item_id);


--
-- Name: restaurant_media_likes restaurant_media_likes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_likes
    ADD CONSTRAINT restaurant_media_likes_pkey PRIMARY KEY (media_id, user_id);


--
-- Name: restaurant_media restaurant_media_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media
    ADD CONSTRAINT restaurant_media_pkey PRIMARY KEY (id);


--
-- Name: restaurant_media_processing_jobs restaurant_media_processing_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_media_processing_jobs
    ADD CONSTRAINT restaurant_media_processing_jobs_pkey PRIMARY KEY (id);


--
-- Name: restaurant_menu_change_log restaurant_menu_change_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_menu_change_log
    ADD CONSTRAINT restaurant_menu_change_log_pkey PRIMARY KEY (id);


--
-- Name: restaurant_menu_item_station_routes restaurant_menu_item_station_rou_restaurant_id_menu_item_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_menu_item_station_routes
    ADD CONSTRAINT restaurant_menu_item_station_rou_restaurant_id_menu_item_id_key UNIQUE (restaurant_id, menu_item_id);


--
-- Name: restaurant_menu_item_station_routes restaurant_menu_item_station_routes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_menu_item_station_routes
    ADD CONSTRAINT restaurant_menu_item_station_routes_pkey PRIMARY KEY (id);


--
-- Name: restaurant_order_issues restaurant_order_issues_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_issues
    ADD CONSTRAINT restaurant_order_issues_pkey PRIMARY KEY (id);


--
-- Name: restaurant_order_transfers restaurant_order_transfers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_transfers
    ADD CONSTRAINT restaurant_order_transfers_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pay_run_carry_forwards restaurant_pay_run_carry_forwards_input_type_input_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_carry_forwards
    ADD CONSTRAINT restaurant_pay_run_carry_forwards_input_type_input_id_key UNIQUE (input_type, input_id);


--
-- Name: restaurant_pay_run_carry_forwards restaurant_pay_run_carry_forwards_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_carry_forwards
    ADD CONSTRAINT restaurant_pay_run_carry_forwards_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pay_run_consolidation_members restaurant_pay_run_consolidatio_consolidation_id_pay_run_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidation_members
    ADD CONSTRAINT restaurant_pay_run_consolidatio_consolidation_id_pay_run_id_key UNIQUE (consolidation_id, pay_run_id);


--
-- Name: restaurant_pay_run_consolidation_members restaurant_pay_run_consolidation_members_pay_run_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidation_members
    ADD CONSTRAINT restaurant_pay_run_consolidation_members_pay_run_id_key UNIQUE (pay_run_id);


--
-- Name: restaurant_pay_run_consolidation_members restaurant_pay_run_consolidation_members_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidation_members
    ADD CONSTRAINT restaurant_pay_run_consolidation_members_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pay_run_consolidations restaurant_pay_run_consolidations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidations
    ADD CONSTRAINT restaurant_pay_run_consolidations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pay_run_disbursements restaurant_pay_run_disbursements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_disbursements
    ADD CONSTRAINT restaurant_pay_run_disbursements_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pay_run_lines restaurant_pay_run_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_lines
    ADD CONSTRAINT restaurant_pay_run_lines_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pay_run_payout_links restaurant_pay_run_payout_lin_pay_run_id_restaurant_payout__key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_payout_links
    ADD CONSTRAINT restaurant_pay_run_payout_lin_pay_run_id_restaurant_payout__key UNIQUE (pay_run_id, restaurant_payout_id);


--
-- Name: restaurant_pay_run_payout_links restaurant_pay_run_payout_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_payout_links
    ADD CONSTRAINT restaurant_pay_run_payout_links_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pay_runs restaurant_pay_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs
    ADD CONSTRAINT restaurant_pay_runs_pkey PRIMARY KEY (id);


--
-- Name: restaurant_payout_outbox restaurant_payout_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_payout_outbox
    ADD CONSTRAINT restaurant_payout_outbox_pkey PRIMARY KEY (id);


--
-- Name: restaurant_payouts restaurant_payouts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_payouts
    ADD CONSTRAINT restaurant_payouts_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals
    ADD CONSTRAINT restaurant_pos_approvals_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pos_drawer_events restaurant_pos_drawer_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_drawer_events
    ADD CONSTRAINT restaurant_pos_drawer_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pos_payments restaurant_pos_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_payments
    ADD CONSTRAINT restaurant_pos_payments_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pos_pending_operations restaurant_pos_pending_operat_restaurant_id_client_operatio_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_pending_operations
    ADD CONSTRAINT restaurant_pos_pending_operat_restaurant_id_client_operatio_key UNIQUE (restaurant_id, client_operation_id);


--
-- Name: restaurant_pos_pending_operations restaurant_pos_pending_operations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_pending_operations
    ADD CONSTRAINT restaurant_pos_pending_operations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pos_receipt_events restaurant_pos_receipt_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_receipt_events
    ADD CONSTRAINT restaurant_pos_receipt_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_pos_shifts restaurant_pos_shifts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_shifts
    ADD CONSTRAINT restaurant_pos_shifts_pkey PRIMARY KEY (id);


--
-- Name: restaurant_printer_jobs restaurant_printer_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_jobs
    ADD CONSTRAINT restaurant_printer_jobs_pkey PRIMARY KEY (id);


--
-- Name: restaurant_printer_settings restaurant_printer_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_settings
    ADD CONSTRAINT restaurant_printer_settings_pkey PRIMARY KEY (id);


--
-- Name: restaurant_punch_closeout_notices restaurant_punch_closeout_notices_delivery_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_punch_closeout_notices
    ADD CONSTRAINT restaurant_punch_closeout_notices_delivery_key_key UNIQUE (delivery_key);


--
-- Name: restaurant_punch_closeout_notices restaurant_punch_closeout_notices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_punch_closeout_notices
    ADD CONSTRAINT restaurant_punch_closeout_notices_pkey PRIMARY KEY (id);


--
-- Name: restaurant_regions restaurant_regions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_regions
    ADD CONSTRAINT restaurant_regions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_regions restaurant_regions_restaurant_id_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_regions
    ADD CONSTRAINT restaurant_regions_restaurant_id_id_key UNIQUE (restaurant_id, id);


--
-- Name: restaurant_reservations restaurant_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_reservations
    ADD CONSTRAINT restaurant_reservations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_retention_policies restaurant_retention_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_retention_policies
    ADD CONSTRAINT restaurant_retention_policies_pkey PRIMARY KEY (id);


--
-- Name: restaurant_retention_policies restaurant_retention_policies_restaurant_id_location_id_rec_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_retention_policies
    ADD CONSTRAINT restaurant_retention_policies_restaurant_id_location_id_rec_key UNIQUE NULLS NOT DISTINCT (restaurant_id, location_id, record_class);


--
-- Name: restaurant_runner_bond_reservations restaurant_runner_bond_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_reservations
    ADD CONSTRAINT restaurant_runner_bond_reservations_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_bond_slash_requests restaurant_runner_bond_slash_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_slash_requests
    ADD CONSTRAINT restaurant_runner_bond_slash_requests_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_cash_ledger_events restaurant_runner_cash_ledger_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_cash_ledger_events
    ADD CONSTRAINT restaurant_runner_cash_ledger_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_contact_rules restaurant_runner_contact_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_contact_rules
    ADD CONSTRAINT restaurant_runner_contact_rules_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_devices restaurant_runner_devices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_devices
    ADD CONSTRAINT restaurant_runner_devices_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_dispatch_events restaurant_runner_dispatch_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_dispatch_events
    ADD CONSTRAINT restaurant_runner_dispatch_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_independent_profiles restaurant_runner_independent_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_profiles
    ADD CONSTRAINT restaurant_runner_independent_profiles_pkey PRIMARY KEY (user_id);


--
-- Name: restaurant_runner_independent_store_optins restaurant_runner_independent_store_o_restaurant_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_store_optins
    ADD CONSTRAINT restaurant_runner_independent_store_o_restaurant_id_user_id_key UNIQUE (restaurant_id, user_id);


--
-- Name: restaurant_runner_independent_store_optins restaurant_runner_independent_store_optins_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_store_optins
    ADD CONSTRAINT restaurant_runner_independent_store_optins_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_independent_store_settings restaurant_runner_independent_store_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_store_settings
    ADD CONSTRAINT restaurant_runner_independent_store_settings_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_runner_issue_reports restaurant_runner_issue_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_issue_reports
    ADD CONSTRAINT restaurant_runner_issue_reports_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_location_pings restaurant_runner_location_pings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_location_pings
    ADD CONSTRAINT restaurant_runner_location_pings_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_offline_conflict_resolutions restaurant_runner_offline_conflict_resolutions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_offline_conflict_resolutions
    ADD CONSTRAINT restaurant_runner_offline_conflict_resolutions_pkey PRIMARY KEY (event_id);


--
-- Name: restaurant_runner_offline_events restaurant_runner_offline_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_offline_events
    ADD CONSTRAINT restaurant_runner_offline_events_pkey PRIMARY KEY (event_id);


--
-- Name: restaurant_runner_payment_notes restaurant_runner_payment_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_payment_notes
    ADD CONSTRAINT restaurant_runner_payment_notes_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_presence restaurant_runner_presence_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_presence
    ADD CONSTRAINT restaurant_runner_presence_pkey PRIMARY KEY (restaurant_id, runner_user_id);


--
-- Name: restaurant_runner_proofs restaurant_runner_proofs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_proofs
    ADD CONSTRAINT restaurant_runner_proofs_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_settlement_events restaurant_runner_settlement_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlement_events
    ADD CONSTRAINT restaurant_runner_settlement_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements
    ADD CONSTRAINT restaurant_runner_settlements_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_task_declines restaurant_runner_task_declines_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_task_declines
    ADD CONSTRAINT restaurant_runner_task_declines_pkey PRIMARY KEY (id);


--
-- Name: restaurant_runner_task_declines restaurant_runner_task_declines_task_id_runner_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_task_declines
    ADD CONSTRAINT restaurant_runner_task_declines_task_id_runner_user_id_key UNIQUE (task_id, runner_user_id);


--
-- Name: restaurant_runner_tasks restaurant_runner_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_tasks
    ADD CONSTRAINT restaurant_runner_tasks_pkey PRIMARY KEY (id);


--
-- Name: restaurant_schedule_versions restaurant_schedule_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_schedule_versions
    ADD CONSTRAINT restaurant_schedule_versions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_scheduled_menu_changes restaurant_scheduled_menu_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_menu_changes
    ADD CONSTRAINT restaurant_scheduled_menu_changes_pkey PRIMARY KEY (id);


--
-- Name: restaurant_scheduled_report_deliveries restaurant_scheduled_report_d_scheduled_report_id_business__key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_report_deliveries
    ADD CONSTRAINT restaurant_scheduled_report_d_scheduled_report_id_business__key UNIQUE (scheduled_report_id, business_date);


--
-- Name: restaurant_scheduled_report_deliveries restaurant_scheduled_report_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_report_deliveries
    ADD CONSTRAINT restaurant_scheduled_report_deliveries_pkey PRIMARY KEY (id);


--
-- Name: restaurant_scheduled_report_recipient_deliveries restaurant_scheduled_report_r_delivery_id_recipient_type_re_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_report_recipient_deliveries
    ADD CONSTRAINT restaurant_scheduled_report_r_delivery_id_recipient_type_re_key UNIQUE (delivery_id, recipient_type, recipient, channel);


--
-- Name: restaurant_scheduled_report_recipient_deliveries restaurant_scheduled_report_recipient_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_report_recipient_deliveries
    ADD CONSTRAINT restaurant_scheduled_report_recipient_deliveries_pkey PRIMARY KEY (id);


--
-- Name: restaurant_scheduled_reports restaurant_scheduled_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_reports
    ADD CONSTRAINT restaurant_scheduled_reports_pkey PRIMARY KEY (id);


--
-- Name: restaurant_screen_events restaurant_screen_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_events
    ADD CONSTRAINT restaurant_screen_events_pkey PRIMARY KEY (restaurant_id, revision);


--
-- Name: restaurant_screen_streams restaurant_screen_streams_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_streams
    ADD CONSTRAINT restaurant_screen_streams_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_screen_tickets restaurant_screen_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_screen_tickets
    ADD CONSTRAINT restaurant_screen_tickets_pkey PRIMARY KEY (id);


--
-- Name: restaurant_shift_checkins restaurant_shift_checkins_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_checkins
    ADD CONSTRAINT restaurant_shift_checkins_pkey PRIMARY KEY (id);


--
-- Name: restaurant_shift_ledger_disputes restaurant_shift_ledger_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_disputes
    ADD CONSTRAINT restaurant_shift_ledger_disputes_pkey PRIMARY KEY (id);


--
-- Name: restaurant_shift_ledger_events restaurant_shift_ledger_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_events
    ADD CONSTRAINT restaurant_shift_ledger_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_sop_acknowledgements restaurant_sop_acknowledgements_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sop_acknowledgements
    ADD CONSTRAINT restaurant_sop_acknowledgements_pkey PRIMARY KEY (id);


--
-- Name: restaurant_sop_acknowledgements restaurant_sop_acknowledgements_sop_id_user_id_sop_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sop_acknowledgements
    ADD CONSTRAINT restaurant_sop_acknowledgements_sop_id_user_id_sop_version_key UNIQUE (sop_id, user_id, sop_version);


--
-- Name: restaurant_sop_versions restaurant_sop_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sop_versions
    ADD CONSTRAINT restaurant_sop_versions_pkey PRIMARY KEY (sop_id, version);


--
-- Name: restaurant_sops restaurant_sops_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sops
    ADD CONSTRAINT restaurant_sops_pkey PRIMARY KEY (id);


--
-- Name: restaurant_staff_documents restaurant_staff_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_documents
    ADD CONSTRAINT restaurant_staff_documents_pkey PRIMARY KEY (id);


--
-- Name: restaurant_staff_pin_attempts restaurant_staff_pin_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pin_attempts
    ADD CONSTRAINT restaurant_staff_pin_attempts_pkey PRIMARY KEY (id);


--
-- Name: restaurant_staff_pins restaurant_staff_pins_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pins
    ADD CONSTRAINT restaurant_staff_pins_pkey PRIMARY KEY (id);


--
-- Name: restaurant_staff_sessions restaurant_staff_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_sessions
    ADD CONSTRAINT restaurant_staff_sessions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_staff_sessions restaurant_staff_sessions_token_hash_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_sessions
    ADD CONSTRAINT restaurant_staff_sessions_token_hash_key UNIQUE (token_hash);


--
-- Name: restaurant_stock_notices restaurant_stock_notices_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_stock_notices
    ADD CONSTRAINT restaurant_stock_notices_pkey PRIMARY KEY (id);


--
-- Name: restaurant_store_forward_settings restaurant_store_forward_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_store_forward_settings
    ADD CONSTRAINT restaurant_store_forward_settings_pkey PRIMARY KEY (restaurant_id, location_id);


--
-- Name: restaurant_store_menu_overrides restaurant_store_menu_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_store_menu_overrides
    ADD CONSTRAINT restaurant_store_menu_overrides_pkey PRIMARY KEY (restaurant_id, location_id, menu_item_id);


--
-- Name: restaurant_support_case_assignments restaurant_support_case_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_assignments
    ADD CONSTRAINT restaurant_support_case_assignments_pkey PRIMARY KEY (id);


--
-- Name: restaurant_support_case_attachments restaurant_support_case_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_attachments
    ADD CONSTRAINT restaurant_support_case_attachments_pkey PRIMARY KEY (id);


--
-- Name: restaurant_support_case_events restaurant_support_case_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_events
    ADD CONSTRAINT restaurant_support_case_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_support_case_messages restaurant_support_case_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_messages
    ADD CONSTRAINT restaurant_support_case_messages_pkey PRIMARY KEY (id);


--
-- Name: restaurant_support_cases restaurant_support_cases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_pkey PRIMARY KEY (id);


--
-- Name: restaurant_support_cases restaurant_support_cases_public_case_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases
    ADD CONSTRAINT restaurant_support_cases_public_case_number_key UNIQUE (public_case_number);


--
-- Name: restaurant_support_notification_events restaurant_support_notification_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_notification_events
    ADD CONSTRAINT restaurant_support_notification_events_pkey PRIMARY KEY (id);


--
-- Name: restaurant_support_policies restaurant_support_policies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_policies
    ADD CONSTRAINT restaurant_support_policies_pkey PRIMARY KEY (id);


--
-- Name: restaurant_support_policies restaurant_support_policies_restaurant_id_issue_type_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_policies
    ADD CONSTRAINT restaurant_support_policies_restaurant_id_issue_type_key UNIQUE (restaurant_id, issue_type);


--
-- Name: restaurant_table_seatings restaurant_table_seatings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_table_seatings
    ADD CONSTRAINT restaurant_table_seatings_pkey PRIMARY KEY (id);


--
-- Name: restaurant_tables restaurant_tables_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tables
    ADD CONSTRAINT restaurant_tables_pkey PRIMARY KEY (id);


--
-- Name: restaurant_tax_rules restaurant_tax_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tax_rules
    ADD CONSTRAINT restaurant_tax_rules_pkey PRIMARY KEY (id);


--
-- Name: restaurant_temperature_logs restaurant_temperature_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_temperature_logs
    ADD CONSTRAINT restaurant_temperature_logs_pkey PRIMARY KEY (id);


--
-- Name: restaurant_terminal_offline_leases restaurant_terminal_offline_leases_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_leases
    ADD CONSTRAINT restaurant_terminal_offline_leases_pkey PRIMARY KEY (id);


--
-- Name: restaurant_terminal_offline_payments restaurant_terminal_offline_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_payments
    ADD CONSTRAINT restaurant_terminal_offline_payments_pkey PRIMARY KEY (offline_id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_food_order_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_food_order_id_key UNIQUE (food_order_id);


--
-- Name: restaurant_terminal_offline_permits restaurant_terminal_offline_permits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_terminal_offline_permits
    ADD CONSTRAINT restaurant_terminal_offline_permits_pkey PRIMARY KEY (id);


--
-- Name: restaurant_ticket_handoffs restaurant_ticket_handoffs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_ticket_handoffs
    ADD CONSTRAINT restaurant_ticket_handoffs_pkey PRIMARY KEY (id);


--
-- Name: restaurant_tip_pool_settings restaurant_tip_pool_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tip_pool_settings
    ADD CONSTRAINT restaurant_tip_pool_settings_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_topup_eligibility restaurant_topup_eligibility_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_topup_eligibility
    ADD CONSTRAINT restaurant_topup_eligibility_pkey PRIMARY KEY (restaurant_id);


--
-- Name: restaurant_topups restaurant_topups_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_topups
    ADD CONSTRAINT restaurant_topups_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: restaurant_topups restaurant_topups_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_topups
    ADD CONSTRAINT restaurant_topups_pkey PRIMARY KEY (id);


--
-- Name: restaurant_topups restaurant_topups_stripe_payment_intent_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_topups
    ADD CONSTRAINT restaurant_topups_stripe_payment_intent_id_key UNIQUE (stripe_payment_intent_id);


--
-- Name: restaurant_training_assignments restaurant_training_assignments_module_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_assignments
    ADD CONSTRAINT restaurant_training_assignments_module_id_user_id_key UNIQUE (module_id, user_id);


--
-- Name: restaurant_training_assignments restaurant_training_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_assignments
    ADD CONSTRAINT restaurant_training_assignments_pkey PRIMARY KEY (id);


--
-- Name: restaurant_training_auto_assign_rules restaurant_training_auto_assign_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_auto_assign_rules
    ADD CONSTRAINT restaurant_training_auto_assign_rules_pkey PRIMARY KEY (id);


--
-- Name: restaurant_training_completions restaurant_training_completions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_completions
    ADD CONSTRAINT restaurant_training_completions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_training_module_versions restaurant_training_module_versions_module_id_version_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_module_versions
    ADD CONSTRAINT restaurant_training_module_versions_module_id_version_key UNIQUE (module_id, version);


--
-- Name: restaurant_training_module_versions restaurant_training_module_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_module_versions
    ADD CONSTRAINT restaurant_training_module_versions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_training_modules restaurant_training_modules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_modules
    ADD CONSTRAINT restaurant_training_modules_pkey PRIMARY KEY (id);


--
-- Name: restaurant_training_questions restaurant_training_questions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_questions
    ADD CONSTRAINT restaurant_training_questions_pkey PRIMARY KEY (id);


--
-- Name: restaurant_waitlist_entries restaurant_waitlist_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_waitlist_entries
    ADD CONSTRAINT restaurant_waitlist_entries_pkey PRIMARY KEY (id);


--
-- Name: review_case_private_notes review_case_private_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_case_private_notes
    ADD CONSTRAINT review_case_private_notes_pkey PRIMARY KEY (case_kind, case_id);


--
-- Name: review_moderation_log review_moderation_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_moderation_log
    ADD CONSTRAINT review_moderation_log_pkey PRIMARY KEY (id);


--
-- Name: review_reports review_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_reports
    ADD CONSTRAINT review_reports_pkey PRIMARY KEY (id);


--
-- Name: reviews reviews_job_id_reviewer_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_job_id_reviewer_id_key UNIQUE (job_id, reviewer_id);


--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);


--
-- Name: routing_rules routing_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.routing_rules
    ADD CONSTRAINT routing_rules_pkey PRIMARY KEY (id);


--
-- Name: safety_sos_events safety_sos_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.safety_sos_events
    ADD CONSTRAINT safety_sos_events_pkey PRIMARY KEY (id);


--
-- Name: satisfaction_surveys satisfaction_surveys_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.satisfaction_surveys
    ADD CONSTRAINT satisfaction_surveys_pkey PRIMARY KEY (id);


--
-- Name: saved_helpers saved_helpers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_helpers
    ADD CONSTRAINT saved_helpers_pkey PRIMARY KEY (id);


--
-- Name: saved_helpers saved_helpers_user_id_helper_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_helpers
    ADD CONSTRAINT saved_helpers_user_id_helper_id_key UNIQUE (user_id, helper_id);


--
-- Name: saved_search_alerts saved_search_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_search_alerts
    ADD CONSTRAINT saved_search_alerts_pkey PRIMARY KEY (id);


--
-- Name: saved_search_content_envelopes saved_search_content_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_search_content_envelopes
    ADD CONSTRAINT saved_search_content_envelopes_pkey PRIMARY KEY (saved_search_id);


--
-- Name: saved_searches saved_searches_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_searches
    ADD CONSTRAINT saved_searches_pkey PRIMARY KEY (id);


--
-- Name: scheduled_message_content_envelopes scheduled_message_content_envelopes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.scheduled_message_content_envelopes
    ADD CONSTRAINT scheduled_message_content_envelopes_pkey PRIMARY KEY (scheduled_message_id);


--
-- Name: scheduled_messages scheduled_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.scheduled_messages
    ADD CONSTRAINT scheduled_messages_pkey PRIMARY KEY (id);


--
-- Name: schema_audit schema_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.schema_audit
    ADD CONSTRAINT schema_audit_pkey PRIMARY KEY (id);


--
-- Name: security_audit_log security_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.security_audit_log
    ADD CONSTRAINT security_audit_log_pkey PRIMARY KEY (id);


--
-- Name: service_account_credentials service_account_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_account_credentials
    ADD CONSTRAINT service_account_credentials_pkey PRIMARY KEY (id);


--
-- Name: service_cancellation_policy service_cancellation_policy_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_cancellation_policy
    ADD CONSTRAINT service_cancellation_policy_pkey PRIMARY KEY (id);


--
-- Name: service_cancellation_policy service_cancellation_policy_service_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_cancellation_policy
    ADD CONSTRAINT service_cancellation_policy_service_id_key UNIQUE (service_id);


--
-- Name: service_no_show_policy service_no_show_policy_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_no_show_policy
    ADD CONSTRAINT service_no_show_policy_pkey PRIMARY KEY (id);


--
-- Name: service_no_show_policy service_no_show_policy_service_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_no_show_policy
    ADD CONSTRAINT service_no_show_policy_service_id_key UNIQUE (service_id);


--
-- Name: service_price_calculations service_price_calculations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_calculations
    ADD CONSTRAINT service_price_calculations_pkey PRIMARY KEY (id);


--
-- Name: service_price_constraints service_price_constraints_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_constraints
    ADD CONSTRAINT service_price_constraints_pkey PRIMARY KEY (id);


--
-- Name: service_price_customer_segment_rules service_price_customer_segment_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_customer_segment_rules
    ADD CONSTRAINT service_price_customer_segment_rules_pkey PRIMARY KEY (id);


--
-- Name: service_price_demand_rules service_price_demand_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_demand_rules
    ADD CONSTRAINT service_price_demand_rules_pkey PRIMARY KEY (id);


--
-- Name: service_price_rule_changes service_price_rule_changes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_rule_changes
    ADD CONSTRAINT service_price_rule_changes_pkey PRIMARY KEY (id);


--
-- Name: service_price_rules service_price_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_rules
    ADD CONSTRAINT service_price_rules_pkey PRIMARY KEY (id);


--
-- Name: service_price_seasonal_rules service_price_seasonal_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_seasonal_rules
    ADD CONSTRAINT service_price_seasonal_rules_pkey PRIMARY KEY (id);


--
-- Name: service_price_time_rules service_price_time_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_time_rules
    ADD CONSTRAINT service_price_time_rules_pkey PRIMARY KEY (id);


--
-- Name: service_price_volume_rules service_price_volume_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_price_volume_rules
    ADD CONSTRAINT service_price_volume_rules_pkey PRIMARY KEY (id);


--
-- Name: service_pricing_analytics service_pricing_analytics_business_id_service_id_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_pricing_analytics
    ADD CONSTRAINT service_pricing_analytics_business_id_service_id_date_key UNIQUE (business_id, service_id, date);


--
-- Name: service_pricing_analytics service_pricing_analytics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.service_pricing_analytics
    ADD CONSTRAINT service_pricing_analytics_pkey PRIMARY KEY (id);


--
-- Name: session_device_context_private session_device_context_private_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.session_device_context_private
    ADD CONSTRAINT session_device_context_private_pkey PRIMARY KEY (session_id);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);


--
-- Name: settings_change_requests settings_change_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.settings_change_requests
    ADD CONSTRAINT settings_change_requests_pkey PRIMARY KEY (id);


--
-- Name: settlement_source_history settlement_source_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.settlement_source_history
    ADD CONSTRAINT settlement_source_history_pkey PRIMARY KEY (id);


--
-- Name: settlement_statement_documents settlement_statement_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.settlement_statement_documents
    ADD CONSTRAINT settlement_statement_documents_pkey PRIMARY KEY (id);


--
-- Name: shared_cart_views shared_cart_views_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shared_cart_views
    ADD CONSTRAINT shared_cart_views_pkey PRIMARY KEY (id);


--
-- Name: shared_carts shared_carts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shared_carts
    ADD CONSTRAINT shared_carts_pkey PRIMARY KEY (id);


--
-- Name: shared_carts shared_carts_share_token_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shared_carts
    ADD CONSTRAINT shared_carts_share_token_key UNIQUE (share_token);


--
-- Name: shift_templates shift_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shift_templates
    ADD CONSTRAINT shift_templates_pkey PRIMARY KEY (id);


--
-- Name: shipment_documents shipment_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_documents
    ADD CONSTRAINT shipment_documents_pkey PRIMARY KEY (id);


--
-- Name: shipment_milestones shipment_milestones_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_milestones
    ADD CONSTRAINT shipment_milestones_pkey PRIMARY KEY (id);


--
-- Name: shipment_records shipment_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_records
    ADD CONSTRAINT shipment_records_pkey PRIMARY KEY (id);


--
-- Name: shipment_records shipment_records_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_records
    ADD CONSTRAINT shipment_records_reference_key UNIQUE (reference);


--
-- Name: shopping_cart_items shopping_cart_items_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shopping_cart_items
    ADD CONSTRAINT shopping_cart_items_pkey PRIMARY KEY (id);


--
-- Name: shopping_carts shopping_carts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shopping_carts
    ADD CONSTRAINT shopping_carts_pkey PRIMARY KEY (id);


--
-- Name: signup_provisioning_decisions signup_provisioning_decisions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_decisions
    ADD CONSTRAINT signup_provisioning_decisions_pkey PRIMARY KEY (id);


--
-- Name: signup_provisioning_decisions signup_provisioning_decisions_version_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_decisions
    ADD CONSTRAINT signup_provisioning_decisions_version_unique UNIQUE (request_id, request_version);


--
-- Name: signup_provisioning_requests signup_provisioning_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_requests
    ADD CONSTRAINT signup_provisioning_requests_pkey PRIMARY KEY (id);


--
-- Name: sinking_funds sinking_funds_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sinking_funds
    ADD CONSTRAINT sinking_funds_pkey PRIMARY KEY (id);


--
-- Name: sinking_funds sinking_funds_user_id_client_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sinking_funds
    ADD CONSTRAINT sinking_funds_user_id_client_id_key UNIQUE (user_id, client_id);


--
-- Name: site_links site_links_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.site_links
    ADD CONSTRAINT site_links_pkey PRIMARY KEY (key);


--
-- Name: site_visits site_visits_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.site_visits
    ADD CONSTRAINT site_visits_pkey PRIMARY KEY (id);


--
-- Name: skill_badges skill_badges_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.skill_badges
    ADD CONSTRAINT skill_badges_pkey PRIMARY KEY (id);


--
-- Name: skill_badges skill_badges_user_id_category_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.skill_badges
    ADD CONSTRAINT skill_badges_user_id_category_key UNIQUE (user_id, category);


--
-- Name: skills_lookup skills_lookup_name_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.skills_lookup
    ADD CONSTRAINT skills_lookup_name_key UNIQUE (name);


--
-- Name: skills_lookup skills_lookup_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.skills_lookup
    ADD CONSTRAINT skills_lookup_pkey PRIMARY KEY (id);


--
-- Name: sms_logs sms_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sms_logs
    ADD CONSTRAINT sms_logs_pkey PRIMARY KEY (id);


--
-- Name: sms_opt_in_tokens sms_opt_in_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sms_opt_in_tokens
    ADD CONSTRAINT sms_opt_in_tokens_pkey PRIMARY KEY (id);


--
-- Name: sms_opt_in_tokens sms_opt_in_tokens_user_id_phone_number_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sms_opt_in_tokens
    ADD CONSTRAINT sms_opt_in_tokens_user_id_phone_number_key UNIQUE (user_id, phone_number);


--
-- Name: sms_opt_outs sms_opt_outs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sms_opt_outs
    ADD CONSTRAINT sms_opt_outs_pkey PRIMARY KEY (phone_number);


--
-- Name: sourcing_requests sourcing_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sourcing_requests
    ADD CONSTRAINT sourcing_requests_pkey PRIMARY KEY (id);


--
-- Name: sourcing_requests sourcing_requests_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sourcing_requests
    ADD CONSTRAINT sourcing_requests_reference_key UNIQUE (reference);


--
-- Name: staff_offboarding_records staff_offboarding_records_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_offboarding_records
    ADD CONSTRAINT staff_offboarding_records_pkey PRIMARY KEY (id);


--
-- Name: staff_performance_metrics staff_performance_metrics_business_id_staff_id_date_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_performance_metrics
    ADD CONSTRAINT staff_performance_metrics_business_id_staff_id_date_key UNIQUE (business_id, staff_id, date);


--
-- Name: staff_performance_metrics staff_performance_metrics_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_performance_metrics
    ADD CONSTRAINT staff_performance_metrics_pkey PRIMARY KEY (id);


--
-- Name: statement_account_jobs statement_account_jobs_issuance_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_account_jobs
    ADD CONSTRAINT statement_account_jobs_issuance_key_key UNIQUE (issuance_key);


--
-- Name: statement_account_jobs statement_account_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_account_jobs
    ADD CONSTRAINT statement_account_jobs_pkey PRIMARY KEY (id);


--
-- Name: statement_account_jobs statement_account_jobs_run_id_issuance_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_account_jobs
    ADD CONSTRAINT statement_account_jobs_run_id_issuance_key_key UNIQUE (run_id, issuance_key);


--
-- Name: statement_amendment_proposals statement_amendment_proposals_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_proposals
    ADD CONSTRAINT statement_amendment_proposals_pkey PRIMARY KEY (id);


--
-- Name: statement_amendment_publication_attempts statement_amendment_publication_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_publication_attempts
    ADD CONSTRAINT statement_amendment_publication_attempts_pkey PRIMARY KEY (id);


--
-- Name: statement_amendment_versions statement_amendment_versions_original_document_id_revision__key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_original_document_id_revision__key UNIQUE (original_document_id, revision_number);


--
-- Name: statement_amendment_versions statement_amendment_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_pkey PRIMARY KEY (id);


--
-- Name: statement_amendment_versions statement_amendment_versions_proposal_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_amendment_versions
    ADD CONSTRAINT statement_amendment_versions_proposal_id_key UNIQUE (proposal_id);


--
-- Name: statement_artifacts statement_artifacts_object_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_artifacts
    ADD CONSTRAINT statement_artifacts_object_key_key UNIQUE (object_key);


--
-- Name: statement_artifacts statement_artifacts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_artifacts
    ADD CONSTRAINT statement_artifacts_pkey PRIMARY KEY (id);


--
-- Name: statement_entry_annotations statement_entry_annotations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_entry_annotations
    ADD CONSTRAINT statement_entry_annotations_pkey PRIMARY KEY (id);


--
-- Name: statement_entry_notes statement_entry_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_entry_notes
    ADD CONSTRAINT statement_entry_notes_pkey PRIMARY KEY (id);


--
-- Name: statement_export_cancellations statement_export_cancellations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_cancellations
    ADD CONSTRAINT statement_export_cancellations_pkey PRIMARY KEY (job_id);


--
-- Name: statement_export_files statement_export_files_job_id_part_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_files
    ADD CONSTRAINT statement_export_files_job_id_part_key UNIQUE (job_id, part);


--
-- Name: statement_export_files statement_export_files_object_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_files
    ADD CONSTRAINT statement_export_files_object_key_key UNIQUE (object_key);


--
-- Name: statement_export_files statement_export_files_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_files
    ADD CONSTRAINT statement_export_files_pkey PRIMARY KEY (id);


--
-- Name: statement_export_jobs statement_export_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_jobs
    ADD CONSTRAINT statement_export_jobs_pkey PRIMARY KEY (id);


--
-- Name: statement_export_jobs statement_export_jobs_requested_by_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_jobs
    ADD CONSTRAINT statement_export_jobs_requested_by_idempotency_key_key UNIQUE (requested_by, idempotency_key);


--
-- Name: statement_export_rows statement_export_rows_job_id_source_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_rows
    ADD CONSTRAINT statement_export_rows_job_id_source_id_key UNIQUE (job_id, source_id);


--
-- Name: statement_export_rows statement_export_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_export_rows
    ADD CONSTRAINT statement_export_rows_pkey PRIMARY KEY (job_id, ordinal);


--
-- Name: statement_issuance_runs statement_issuance_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_issuance_runs
    ADD CONSTRAINT statement_issuance_runs_pkey PRIMARY KEY (id);


--
-- Name: statement_outbox statement_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_outbox
    ADD CONSTRAINT statement_outbox_pkey PRIMARY KEY (id);


--
-- Name: statement_publication_attempts statement_publication_attempts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_publication_attempts
    ADD CONSTRAINT statement_publication_attempts_pkey PRIMARY KEY (id);


--
-- Name: statement_reports statement_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_reports
    ADD CONSTRAINT statement_reports_pkey PRIMARY KEY (id);


--
-- Name: statement_saved_views statement_saved_views_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_saved_views
    ADD CONSTRAINT statement_saved_views_pkey PRIMARY KEY (id);


--
-- Name: statement_snapshot_chunks statement_snapshot_chunks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_snapshot_chunks
    ADD CONSTRAINT statement_snapshot_chunks_pkey PRIMARY KEY (snapshot_id, chunk_index);


--
-- Name: statement_snapshots statement_snapshots_issuance_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_snapshots
    ADD CONSTRAINT statement_snapshots_issuance_key_key UNIQUE (issuance_key);


--
-- Name: statement_snapshots statement_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.statement_snapshots
    ADD CONSTRAINT statement_snapshots_pkey PRIMARY KEY (id);


--
-- Name: storage_deletion_queue storage_deletion_queue_key_unique; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.storage_deletion_queue
    ADD CONSTRAINT storage_deletion_queue_key_unique UNIQUE (storage_key);


--
-- Name: storage_deletion_queue storage_deletion_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.storage_deletion_queue
    ADD CONSTRAINT storage_deletion_queue_pkey PRIMARY KEY (id);


--
-- Name: store_hub_offline_sales store_hub_offline_sales_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hub_offline_sales
    ADD CONSTRAINT store_hub_offline_sales_pkey PRIMARY KEY (id);


--
-- Name: store_hubs store_hubs_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hubs
    ADD CONSTRAINT store_hubs_pkey PRIMARY KEY (id);


--
-- Name: stripe_chargebacks stripe_chargebacks_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.stripe_chargebacks
    ADD CONSTRAINT stripe_chargebacks_pkey PRIMARY KEY (id);


--
-- Name: stripe_chargebacks stripe_chargebacks_stripe_dispute_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.stripe_chargebacks
    ADD CONSTRAINT stripe_chargebacks_stripe_dispute_id_key UNIQUE (stripe_dispute_id);


--
-- Name: subscription_events subscription_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.subscription_events
    ADD CONSTRAINT subscription_events_pkey PRIMARY KEY (id);


--
-- Name: subscriptions subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);


--
-- Name: subscriptions subscriptions_stripe_subscription_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_stripe_subscription_id_key UNIQUE (stripe_subscription_id);


--
-- Name: supplier_products supplier_products_internal_sku_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_products
    ADD CONSTRAINT supplier_products_internal_sku_key UNIQUE (internal_sku);


--
-- Name: supplier_products supplier_products_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_products
    ADD CONSTRAINT supplier_products_pkey PRIMARY KEY (id);


--
-- Name: supplier_profiles supplier_profiles_code_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_profiles
    ADD CONSTRAINT supplier_profiles_code_key UNIQUE (code);


--
-- Name: supplier_profiles supplier_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_profiles
    ADD CONSTRAINT supplier_profiles_pkey PRIMARY KEY (id);


--
-- Name: supplier_quotes supplier_quotes_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_quotes
    ADD CONSTRAINT supplier_quotes_pkey PRIMARY KEY (id);


--
-- Name: supplier_quotes supplier_quotes_reference_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_quotes
    ADD CONSTRAINT supplier_quotes_reference_key UNIQUE (reference);


--
-- Name: supply_daily supply_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supply_daily
    ADD CONSTRAINT supply_daily_pkey PRIMARY KEY (day, postal_ref, node_id, role);


--
-- Name: supply_subject_daily supply_subject_daily_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supply_subject_daily
    ADD CONSTRAINT supply_subject_daily_pkey PRIMARY KEY (day, postal_ref, node_id, role, user_id);


--
-- Name: support_admin_settings support_admin_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_admin_settings
    ADD CONSTRAINT support_admin_settings_pkey PRIMARY KEY (business_id);


--
-- Name: support_agent_hiring_profiles support_agent_hiring_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_agent_hiring_profiles
    ADD CONSTRAINT support_agent_hiring_profiles_pkey PRIMARY KEY (business_id);


--
-- Name: support_agents support_agents_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_agents
    ADD CONSTRAINT support_agents_pkey PRIMARY KEY (id);


--
-- Name: support_ai_reply_drafts support_ai_reply_drafts_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_ai_reply_drafts
    ADD CONSTRAINT support_ai_reply_drafts_pkey PRIMARY KEY (id);


--
-- Name: support_callback_requests support_callback_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_callback_requests
    ADD CONSTRAINT support_callback_requests_pkey PRIMARY KEY (id);


--
-- Name: support_channel_deliveries support_channel_deliveries_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_channel_deliveries
    ADD CONSTRAINT support_channel_deliveries_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: support_channel_deliveries support_channel_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_channel_deliveries
    ADD CONSTRAINT support_channel_deliveries_pkey PRIMARY KEY (id);


--
-- Name: support_channel_events support_channel_events_channel_event_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_channel_events
    ADD CONSTRAINT support_channel_events_channel_event_id_key UNIQUE (channel, event_id);


--
-- Name: support_channel_events support_channel_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_channel_events
    ADD CONSTRAINT support_channel_events_pkey PRIMARY KEY (id);


--
-- Name: support_chat_actions support_chat_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_chat_actions
    ADD CONSTRAINT support_chat_actions_pkey PRIMARY KEY (id);


--
-- Name: support_chat_replies support_chat_replies_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_chat_replies
    ADD CONSTRAINT support_chat_replies_pkey PRIMARY KEY (id);


--
-- Name: support_conversation_lifecycle_events support_conversation_lifecycle_events_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_lifecycle_events
    ADD CONSTRAINT support_conversation_lifecycle_events_pkey PRIMARY KEY (id);


--
-- Name: support_conversation_messages support_conversation_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_messages
    ADD CONSTRAINT support_conversation_messages_pkey PRIMARY KEY (id);


--
-- Name: support_conversation_qa_review_history support_conversation_qa_review_history_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_qa_review_history
    ADD CONSTRAINT support_conversation_qa_review_history_pkey PRIMARY KEY (id);


--
-- Name: support_conversation_qa_reviews support_conversation_qa_reviews_conversation_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_qa_reviews
    ADD CONSTRAINT support_conversation_qa_reviews_conversation_id_key UNIQUE (conversation_id);


--
-- Name: support_conversation_qa_reviews support_conversation_qa_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_qa_reviews
    ADD CONSTRAINT support_conversation_qa_reviews_pkey PRIMARY KEY (id);


--
-- Name: support_conversation_reviews support_conversation_reviews_conversation_id_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_reviews
    ADD CONSTRAINT support_conversation_reviews_conversation_id_key UNIQUE (conversation_id);


--
-- Name: support_conversation_reviews support_conversation_reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_reviews
    ADD CONSTRAINT support_conversation_reviews_pkey PRIMARY KEY (id);


--
-- Name: support_conversations support_conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversations
    ADD CONSTRAINT support_conversations_pkey PRIMARY KEY (id);


--
-- Name: support_email_outbox support_email_outbox_idempotency_key_key; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_email_outbox
    ADD CONSTRAINT support_email_outbox_idempotency_key_key UNIQUE (idempotency_key);


--
-- Name: support_email_outbox support_email_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_email_outbox
    ADD CONSTRAINT support_email_outbox_pkey PRIMARY KEY (id);


--
-- Name: support_employers support_employers_pkey; Type: CONSTRAINT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_employers
    ADD CONSTRAINT support_employers_pkey PRIMARY KEY (id);


