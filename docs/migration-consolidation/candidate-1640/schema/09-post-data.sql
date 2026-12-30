--
-- Name: idx_case_owner_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_case_owner_admin ON public.admin_user_case_owner USING btree (owner_admin_id);


--
-- Name: idx_cash_tips_store_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cash_tips_store_date ON public.restaurant_declared_cash_tips USING btree (location_id, business_date);


--
-- Name: idx_catalog_status_history_changed_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_catalog_status_history_changed_by ON public.catalog_status_history USING btree (changed_by);


--
-- Name: idx_catalog_status_history_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_catalog_status_history_item ON public.catalog_status_history USING btree (item_type, item_id, changed_at DESC);


--
-- Name: idx_catalog_status_history_item_changed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_catalog_status_history_item_changed ON public.catalog_status_history USING btree (item_id, changed_at);


--
-- Name: idx_ccpa_data_exports_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_data_exports_created_at ON public.ccpa_data_exports USING btree (created_at);


--
-- Name: idx_ccpa_data_exports_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_data_exports_request ON public.ccpa_data_exports USING btree (request_id);


--
-- Name: idx_ccpa_data_exports_token_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_data_exports_token_hash ON public.ccpa_data_exports USING btree (token_hash);


--
-- Name: idx_ccpa_due_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_due_at ON public.ccpa_data_requests USING btree (due_at);


--
-- Name: idx_ccpa_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_email ON public.ccpa_data_requests USING btree (email);


--
-- Name: idx_ccpa_email_type_submitted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_email_type_submitted ON public.ccpa_data_requests USING btree (lower((email)::text), request_type, submitted_at DESC);


--
-- Name: idx_ccpa_request_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_request_type ON public.ccpa_data_requests USING btree (request_type);


--
-- Name: idx_ccpa_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_status ON public.ccpa_data_requests USING btree (status);


--
-- Name: idx_ccpa_submitted_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_submitted_at ON public.ccpa_data_requests USING btree (submitted_at);


--
-- Name: idx_ccpa_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_user_id ON public.ccpa_data_requests USING btree (user_id);


--
-- Name: idx_ccpa_user_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ccpa_user_type ON public.ccpa_data_requests USING btree (user_id, request_type);


--
-- Name: idx_change_requests_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_change_requests_session ON public.consulting_change_requests USING btree (session_id, created_at DESC);


--
-- Name: idx_chat_agreements_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_chat_agreements_client_request ON public.chat_agreements USING btree (shared_by, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: idx_chat_agreements_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_chat_agreements_token ON public.chat_agreements USING btree (token) WHERE (token IS NOT NULL);


--
-- Name: idx_chat_credit_refunds_conv; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_chat_credit_refunds_conv ON public.chat_credit_refunds USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_chat_credit_refunds_idem; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_chat_credit_refunds_idem ON public.chat_credit_refunds USING btree (requested_by, idempotency_key);


--
-- Name: idx_chat_credit_refunds_pop; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_chat_credit_refunds_pop ON public.chat_credit_refunds USING btree (pop_id) WHERE (pop_id IS NOT NULL);


--
-- Name: idx_chat_monitoring_event; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_chat_monitoring_event ON public.chat_monitoring_log USING btree (event_type, triggered_at DESC);


--
-- Name: idx_chat_monitoring_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_chat_monitoring_helper ON public.chat_monitoring_log USING btree (helper_id, triggered_at DESC) WHERE ((event_type)::text = ANY ((ARRAY['helper_invited'::character varying, 'helper_accepted'::character varying, 'helper_claimed_from_ai'::character varying])::text[]));


--
-- Name: idx_chat_monitoring_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_chat_monitoring_session ON public.chat_monitoring_log USING btree (session_id, triggered_at DESC);


--
-- Name: idx_chat_pop_guest_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_chat_pop_guest_client_request ON public.chat_proof_of_payments USING btree (guest_session_id, client_request_id) WHERE ((submitted_by IS NULL) AND (client_request_id IS NOT NULL));


--
-- Name: idx_chat_pop_user_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_chat_pop_user_client_request ON public.chat_proof_of_payments USING btree (submitted_by, client_request_id) WHERE ((submitted_by IS NOT NULL) AND (client_request_id IS NOT NULL));


--
-- Name: idx_chat_queue_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_chat_queue_session ON public.chat_message_queue USING btree (session_id) WHERE (processed_at IS NULL);


--
-- Name: idx_chat_quote_shares_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_chat_quote_shares_client_request ON public.chat_quote_shares USING btree (shared_by, client_request_id) WHERE ((shared_by IS NOT NULL) AND (client_request_id IS NOT NULL));


--
-- Name: idx_checklist_runs_store_started; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_checklist_runs_store_started ON public.restaurant_checklist_runs USING btree (restaurant_id, location_id, started_at);


--
-- Name: idx_checklist_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_checklist_user ON public.checklist_items USING btree (user_id, is_completed);


--
-- Name: idx_circle_members_user_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_circle_members_user_status ON public.credit_savings_circle_members USING btree (user_id, status);


--
-- Name: idx_claims_claimant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_claims_claimant ON public.logistics_claims USING btree (claimant_user_id);


--
-- Name: idx_claims_po; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_claims_po ON public.logistics_claims USING btree (purchase_order_id);


--
-- Name: idx_claims_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_claims_status ON public.logistics_claims USING btree (status);


--
-- Name: idx_clinic_access_log_patient; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_access_log_patient ON public.clinic_access_log USING btree (clinic_id, patient_id, created_at DESC);


--
-- Name: idx_clinic_appointments_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_appointments_day ON public.clinic_appointments USING btree (clinic_id, appointment_date, status) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_appointments_patient; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_appointments_patient ON public.clinic_appointments USING btree (patient_id, appointment_date DESC) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_dispense_allocations_lot; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_dispense_allocations_lot ON public.clinic_dispense_allocations USING btree (lot_id);


--
-- Name: idx_clinic_dispenses_prescription; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_dispenses_prescription ON public.clinic_dispenses USING btree (clinic_id, prescription_id) WHERE (status = 'completed'::text);


--
-- Name: idx_clinic_invoice_lines_invoice; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_invoice_lines_invoice ON public.clinic_invoice_lines USING btree (invoice_id, created_at);


--
-- Name: idx_clinic_invoices_patient; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_invoices_patient ON public.clinic_invoices USING btree (clinic_id, patient_id, created_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_invoices_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_invoices_status ON public.clinic_invoices USING btree (clinic_id, status, created_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_lab_amendments_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_lab_amendments_order ON public.clinic_lab_result_amendments USING btree (clinic_id, lab_order_id, revision);


--
-- Name: idx_clinic_lab_orders_visit; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_lab_orders_visit ON public.clinic_lab_orders USING btree (clinic_id, visit_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_lab_orders_worklist; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_lab_orders_worklist ON public.clinic_lab_orders USING btree (clinic_id, status, created_at) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['ordered'::text, 'sample_collected'::text])));


--
-- Name: idx_clinic_lab_tests_clinic; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_lab_tests_clinic ON public.clinic_lab_tests USING btree (clinic_id, name) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_medications_clinic; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_medications_clinic ON public.clinic_medications USING btree (clinic_id, name) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_patients_clinic; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_patients_clinic ON public.clinic_patients USING btree (clinic_id, created_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_patients_phone; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_patients_phone ON public.clinic_patients USING btree (clinic_id, phone_blind_index) WHERE ((phone_blind_index IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: idx_clinic_payments_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_payments_day ON public.clinic_payments USING btree (clinic_id, created_at DESC) WHERE (status = 'completed'::text);


--
-- Name: idx_clinic_payments_invoice; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_payments_invoice ON public.clinic_payments USING btree (invoice_id, created_at);


--
-- Name: idx_clinic_prescriptions_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_prescriptions_pending ON public.clinic_prescriptions USING btree (clinic_id, status) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['pending'::text, 'partially_dispensed'::text])));


--
-- Name: idx_clinic_prescriptions_visit; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_prescriptions_visit ON public.clinic_prescriptions USING btree (clinic_id, visit_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_reminders_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_reminders_due ON public.clinic_reminders USING btree (clinic_id, due_date) WHERE ((deleted_at IS NULL) AND (status = 'scheduled'::text));


--
-- Name: idx_clinic_reminders_patient; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_reminders_patient ON public.clinic_reminders USING btree (clinic_id, patient_id, due_date DESC) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_stock_lots_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_stock_lots_expiry ON public.clinic_stock_lots USING btree (clinic_id, expires_on) WHERE ((deleted_at IS NULL) AND (quantity_on_hand > 0) AND (expires_on IS NOT NULL));


--
-- Name: idx_clinic_stock_lots_fefo; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_stock_lots_fefo ON public.clinic_stock_lots USING btree (clinic_id, medication_id, expires_on, created_at) WHERE ((deleted_at IS NULL) AND (quantity_on_hand > 0));


--
-- Name: idx_clinic_stock_movements_lot; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_stock_movements_lot ON public.clinic_stock_movements USING btree (clinic_id, lot_id, created_at);


--
-- Name: idx_clinic_stock_movements_medication; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_stock_movements_medication ON public.clinic_stock_movements USING btree (clinic_id, medication_id, created_at DESC);


--
-- Name: idx_clinic_visits_patient; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_visits_patient ON public.clinic_visits USING btree (patient_id, visit_date DESC) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinic_visits_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinic_visits_queue ON public.clinic_visits USING btree (clinic_id, visit_date, status, queue_token) WHERE (deleted_at IS NULL);


--
-- Name: idx_clinics_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_clinics_owner ON public.clinics USING btree (owner_user_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_closeout_notices_entry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_closeout_notices_entry ON public.restaurant_punch_closeout_notices USING btree (entry_id, attempted_at DESC);


--
-- Name: idx_closeout_notices_retry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_closeout_notices_retry ON public.restaurant_punch_closeout_notices USING btree (business_id, status, attempted_at) WHERE (status = ANY (ARRAY['failed'::text, 'skipped'::text]));


--
-- Name: idx_closure_dispositions_closure; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_closure_dispositions_closure ON public.restaurant_closure_order_dispositions USING btree (closure_id);


--
-- Name: idx_closure_dispositions_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_closure_dispositions_order ON public.restaurant_closure_order_dispositions USING btree (order_id);


--
-- Name: idx_common_areas_property; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_common_areas_property ON public.property_common_areas USING btree (property_id);


--
-- Name: idx_config_versions_integration; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_config_versions_integration ON public.business_integration_config_versions USING btree (integration_id, version_number DESC);


--
-- Name: idx_connect_accounts_stripe; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_connect_accounts_stripe ON public.connect_accounts USING btree (stripe_account_id);


--
-- Name: idx_connect_accounts_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_connect_accounts_user ON public.connect_accounts USING btree (user_id);


--
-- Name: idx_consents_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consents_date ON public.user_consents USING btree (accepted_at DESC);


--
-- Name: idx_consents_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consents_type ON public.user_consents USING btree (consent_type);


--
-- Name: idx_consents_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consents_user ON public.user_consents USING btree (user_id);


--
-- Name: idx_consultant_availability_consultant_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_availability_consultant_id ON public.consultant_availability USING btree (consultant_id, day_of_week, is_active);


--
-- Name: idx_consultant_blocked_dates_consultant_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_blocked_dates_consultant_id ON public.consultant_blocked_dates USING btree (consultant_id, blocked_date);


--
-- Name: idx_consultant_cut_audit_consultant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_cut_audit_consultant ON public.consultant_cut_audit USING btree (consultant_id, created_at DESC);


--
-- Name: idx_consultant_cut_requests_consultant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_cut_requests_consultant ON public.consultant_cut_requests USING btree (consultant_id, status, created_at DESC);


--
-- Name: idx_consultant_cut_requests_one_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_consultant_cut_requests_one_pending ON public.consultant_cut_requests USING btree (consultant_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_consultant_performance_avg_rating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_performance_avg_rating ON public.consulting_session_followups USING btree (session_scheduled_id, feedback_rating) WHERE (feedback_rating IS NOT NULL);


--
-- Name: idx_consultant_portfolio_items_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_portfolio_items_owner ON public.consultant_portfolio_items USING btree (user_id, sort_order, created_at);


--
-- Name: idx_consultant_profiles_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_profiles_active ON public.consultant_contractor_profiles USING btree (is_active, accepts_new_referrals);


--
-- Name: idx_consultant_profiles_approval_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_profiles_approval_status ON public.consultant_contractor_profiles USING btree (approval_status);


--
-- Name: idx_consultant_profiles_home_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_profiles_home_country ON public.consultant_contractor_profiles USING btree (home_country, home_region);


--
-- Name: idx_consultant_schedule_exceptions_consultant_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultant_schedule_exceptions_consultant_id ON public.consultant_schedule_exceptions USING btree (consultant_id, exception_date);


--
-- Name: idx_consultants_role_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultants_role_status ON public.consultants USING btree (role, status) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_consultants_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consultants_user_id ON public.consultants USING btree (user_id);


--
-- Name: idx_consulting_acknowledgments_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_acknowledgments_session ON public.consulting_confidentiality_acknowledgments USING btree (session_id, acknowledged_at);


--
-- Name: idx_consulting_action_items_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_action_items_session ON public.consulting_action_items USING btree (session_id);


--
-- Name: idx_consulting_action_items_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_action_items_status ON public.consulting_action_items USING btree (status);


--
-- Name: idx_consulting_attendance_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_attendance_session ON public.consulting_session_attendance USING btree (scheduled_session_id);


--
-- Name: idx_consulting_audit_admin_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_audit_admin_id ON public.consulting_request_audit_log USING btree (admin_id);


--
-- Name: idx_consulting_audit_request_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_audit_request_id ON public.consulting_request_audit_log USING btree (request_id);


--
-- Name: idx_consulting_deliverable_documents_deliverable; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_deliverable_documents_deliverable ON public.consulting_deliverable_documents USING btree (deliverable_id, created_at DESC);


--
-- Name: idx_consulting_deliverables_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_deliverables_session ON public.consulting_deliverables USING btree (session_id);


--
-- Name: idx_consulting_deliverables_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_deliverables_status ON public.consulting_deliverables USING btree (session_id, status);


--
-- Name: idx_consulting_document_shares_document; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_document_shares_document ON public.consulting_document_shares USING btree (document_id, created_at);


--
-- Name: idx_consulting_documents_expires; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_documents_expires ON public.consulting_deliverable_documents USING btree (expires_at) WHERE (expires_at IS NOT NULL);


--
-- Name: idx_consulting_feedback_token_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_feedback_token_expiry ON public.consulting_sessions_scheduled USING btree (feedback_token_expires_at) WHERE (feedback_token_expires_at IS NOT NULL);


--
-- Name: idx_consulting_feedback_token_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_consulting_feedback_token_hash ON public.consulting_sessions_scheduled USING btree (feedback_token_hash) WHERE (feedback_token_hash IS NOT NULL);


--
-- Name: idx_consulting_invoices_customer_email_lower; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_invoices_customer_email_lower ON public.consulting_invoices USING btree (lower(TRIM(BOTH FROM customer_email))) WHERE (customer_email IS NOT NULL);


--
-- Name: idx_consulting_invoices_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_invoices_email ON public.consulting_invoices USING btree (customer_email);


--
-- Name: idx_consulting_invoices_idempotency_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_consulting_invoices_idempotency_key ON public.consulting_invoices USING btree (idempotency_key);


--
-- Name: idx_consulting_invoices_payment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_invoices_payment ON public.consulting_invoices USING btree (consulting_payment_id);


--
-- Name: idx_consulting_invoices_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_invoices_session ON public.consulting_invoices USING btree (session_scheduled_id);


--
-- Name: idx_consulting_invoices_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_invoices_status ON public.consulting_invoices USING btree (status);


--
-- Name: idx_consulting_invoices_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_invoices_user ON public.consulting_invoices USING btree (user_id);


--
-- Name: idx_consulting_messages_admin_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_messages_admin_id ON public.consulting_request_messages USING btree (admin_id);


--
-- Name: idx_consulting_messages_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_messages_created_at ON public.consulting_request_messages USING btree (created_at DESC);


--
-- Name: idx_consulting_messages_request_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_messages_request_id ON public.consulting_request_messages USING btree (request_id);


--
-- Name: idx_consulting_messages_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_messages_status ON public.consulting_request_messages USING btree (status);


--
-- Name: idx_consulting_metrics_purchase; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_metrics_purchase ON public.consulting_metrics USING btree (consulting_purchase_id, metric_type);


--
-- Name: idx_consulting_notes_admin_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_notes_admin_id ON public.consulting_request_notes USING btree (admin_id);


--
-- Name: idx_consulting_notes_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_notes_created_at ON public.consulting_request_notes USING btree (created_at DESC);


--
-- Name: idx_consulting_notes_request_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_notes_request_id ON public.consulting_request_notes USING btree (request_id);


--
-- Name: idx_consulting_packages_tier_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_packages_tier_active ON public.consulting_packages USING btree (tier, is_active);


--
-- Name: idx_consulting_participants_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_participants_session ON public.consulting_session_participants USING btree (session_id, added_at);


--
-- Name: idx_consulting_payments_access_blocked; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_payments_access_blocked ON public.consulting_payments USING btree (access_blocked_at) WHERE (access_blocked_at IS NOT NULL);


--
-- Name: idx_consulting_payments_intent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_payments_intent ON public.consulting_payments USING btree (stripe_payment_intent_id);


--
-- Name: idx_consulting_payments_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_payments_session ON public.consulting_payments USING btree (session_scheduled_id);


--
-- Name: idx_consulting_payments_session_completed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_payments_session_completed ON public.consulting_payments USING btree (session_scheduled_id) WHERE ((status)::text = 'completed'::text);


--
-- Name: idx_consulting_payments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_payments_status ON public.consulting_payments USING btree (status);


--
-- Name: idx_consulting_prompts_converted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_prompts_converted ON public.consulting_prompts USING btree (user_id, converted_at);


--
-- Name: idx_consulting_prompts_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_prompts_user ON public.consulting_prompts USING btree (user_id);


--
-- Name: idx_consulting_proposal_deliverables_proposal; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_proposal_deliverables_proposal ON public.consulting_proposal_deliverables USING btree (proposal_id, sort_order);


--
-- Name: idx_consulting_proposal_exclusions_proposal; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_proposal_exclusions_proposal ON public.consulting_proposal_exclusions USING btree (proposal_id, sort_order);


--
-- Name: idx_consulting_proposals_one_sent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_consulting_proposals_one_sent ON public.consulting_engagement_proposals USING btree (request_id) WHERE ((status)::text = 'sent'::text);


--
-- Name: idx_consulting_proposals_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_proposals_request ON public.consulting_engagement_proposals USING btree (request_id, version DESC);


--
-- Name: idx_consulting_purchases_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_purchases_status ON public.consulting_purchases USING btree (status);


--
-- Name: idx_consulting_purchases_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_purchases_user ON public.consulting_purchases USING btree (user_id);


--
-- Name: idx_consulting_referrals_referrer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_referrals_referrer ON public.consulting_referrals USING btree (referrer_id, status);


--
-- Name: idx_consulting_request_conflict_history_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_request_conflict_history_request ON public.consulting_request_conflict_history USING btree (request_id, created_at DESC);


--
-- Name: idx_consulting_request_conflicts_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_request_conflicts_request ON public.consulting_request_conflicts USING btree (request_id);


--
-- Name: idx_consulting_request_fit_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_request_fit_request ON public.consulting_request_fit_assessments USING btree (request_id);


--
-- Name: idx_consulting_request_referral_log_actor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_request_referral_log_actor ON public.consulting_request_referral_log USING btree (actor_id, created_at DESC);


--
-- Name: idx_consulting_request_referral_log_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_request_referral_log_request ON public.consulting_request_referral_log USING btree (request_id, created_at DESC);


--
-- Name: idx_consulting_requests_consultant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_requests_consultant ON public.consulting_requests USING btree (consultant_assigned_id, consultant_assignment_status, updated_at DESC);


--
-- Name: idx_consulting_requests_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_requests_country ON public.consulting_requests USING btree (operating_country);


--
-- Name: idx_consulting_requests_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_requests_created_at ON public.consulting_requests USING btree (created_at DESC);


--
-- Name: idx_consulting_requests_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_requests_email ON public.consulting_requests USING btree (email);


--
-- Name: idx_consulting_requests_package; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_requests_package ON public.consulting_requests USING btree (package_selected);


--
-- Name: idx_consulting_requests_state; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_requests_state ON public.consulting_requests USING btree (operating_state);


--
-- Name: idx_consulting_requests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_requests_status ON public.consulting_requests USING btree (status);


--
-- Name: idx_consulting_requests_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_requests_user_id ON public.consulting_requests USING btree (user_id);


--
-- Name: idx_consulting_reschedules_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_consulting_reschedules_one_open ON public.consulting_session_reschedules USING btree (scheduled_session_id) WHERE ((status)::text = 'proposed'::text);


--
-- Name: idx_consulting_reschedules_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_reschedules_session ON public.consulting_session_reschedules USING btree (scheduled_session_id);


--
-- Name: idx_consulting_resources_package; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_resources_package ON public.consulting_resources USING btree (package_id);


--
-- Name: idx_consulting_session_feedback_deliverable; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_session_feedback_deliverable ON public.consulting_session_feedback USING btree (deliverable_id);


--
-- Name: idx_consulting_session_feedback_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_session_feedback_session ON public.consulting_session_feedback USING btree (session_id);


--
-- Name: idx_consulting_session_followups_sent_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_session_followups_sent_at ON public.consulting_session_followups USING btree (sent_at DESC);


--
-- Name: idx_consulting_session_followups_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_session_followups_session ON public.consulting_session_followups USING btree (session_scheduled_id);


--
-- Name: idx_consulting_session_followups_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_session_followups_type ON public.consulting_session_followups USING btree (followup_type);


--
-- Name: idx_consulting_session_notes_internal; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_session_notes_internal ON public.consulting_session_notes USING btree (session_id) WHERE (is_internal = false);


--
-- Name: idx_consulting_session_notes_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_session_notes_session ON public.consulting_session_notes USING btree (session_id);


--
-- Name: idx_consulting_session_phases_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_session_phases_session ON public.consulting_session_phases USING btree (session_id);


--
-- Name: idx_consulting_sessions_assigned_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_assigned_at ON public.consulting_sessions USING btree (assigned_at DESC);


--
-- Name: idx_consulting_sessions_consultant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_consultant ON public.consulting_sessions USING btree (consultant_id);


--
-- Name: idx_consulting_sessions_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_created_at ON public.consulting_sessions USING btree (created_at DESC);


--
-- Name: idx_consulting_sessions_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_email ON public.consulting_sessions USING btree (email);


--
-- Name: idx_consulting_sessions_feedback_token_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_feedback_token_expiry ON public.consulting_sessions USING btree (feedback_token_expires_at) WHERE (feedback_token_expires_at IS NOT NULL);


--
-- Name: idx_consulting_sessions_feedback_token_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_consulting_sessions_feedback_token_hash ON public.consulting_sessions USING btree (feedback_token_hash) WHERE (feedback_token_hash IS NOT NULL);


--
-- Name: idx_consulting_sessions_name; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_name ON public.consulting_sessions USING btree (first_name, last_name);


--
-- Name: idx_consulting_sessions_preferred_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_preferred_date ON public.consulting_sessions USING btree (preferred_date);


--
-- Name: idx_consulting_sessions_referral_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_consulting_sessions_referral_unique ON public.consulting_sessions USING btree (referral_id) WHERE (referral_id IS NOT NULL);


--
-- Name: idx_consulting_sessions_scheduled_consultant_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_scheduled_consultant_date ON public.consulting_sessions_scheduled USING btree (consultant_assigned_id, scheduled_date);


--
-- Name: idx_consulting_sessions_scheduled_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_scheduled_date ON public.consulting_sessions_scheduled USING btree (scheduled_date, scheduled_time);


--
-- Name: idx_consulting_sessions_scheduled_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_scheduled_session ON public.consulting_sessions_scheduled USING btree (session_id);


--
-- Name: idx_consulting_sessions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_status ON public.consulting_sessions USING btree (status);


--
-- Name: idx_consulting_sessions_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_consulting_sessions_user_id ON public.consulting_sessions USING btree (user_id);


--
-- Name: idx_contact_history_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_contact_history_unique ON public.tool_contact_history USING btree (tool_id, inquirer_id, owner_id);


--
-- Name: idx_content_reports_reported_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_content_reports_reported_user ON public.content_reports USING btree (reported_user_id);


--
-- Name: idx_content_reports_reporter; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_content_reports_reporter ON public.content_reports USING btree (reporter_id);


--
-- Name: idx_content_reports_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_content_reports_status ON public.content_reports USING btree (status);


--
-- Name: idx_continuity_intake_requests_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_continuity_intake_requests_business ON public.continuity_intake_requests USING btree (business_id, status, workflow_stage, created_at DESC);


--
-- Name: idx_continuity_intake_requests_follow_up; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_continuity_intake_requests_follow_up ON public.continuity_intake_requests USING btree (business_id, follow_up_due_at) WHERE (follow_up_due_at IS NOT NULL);


--
-- Name: idx_continuity_service_plans_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_continuity_service_plans_business ON public.continuity_service_plans USING btree (business_id, active, created_at DESC);


--
-- Name: idx_continuity_trust_records_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_continuity_trust_records_business ON public.continuity_trust_records USING btree (business_id, status, expires_on);


--
-- Name: idx_contracts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_contracts_status ON public.contracts USING btree (status);


--
-- Name: idx_conv_null_job_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_conv_null_job_business ON public.conversations USING btree (customer_id, helper_id, business_id) WHERE ((job_id IS NULL) AND (business_id IS NOT NULL));


--
-- Name: idx_conv_null_job_personal; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_conv_null_job_personal ON public.conversations USING btree (customer_id, helper_id) WHERE ((job_id IS NULL) AND (business_id IS NULL));


--
-- Name: idx_conversation_archive_log_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_archive_log_conversation ON public.conversation_archive_log USING btree (conversation_id, created_at DESC);


--
-- Name: idx_conversation_archive_log_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_archive_log_user ON public.conversation_archive_log USING btree (user_id, created_at DESC);


--
-- Name: idx_conversation_assignments_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_assignments_agent ON public.conversation_assignments USING btree (agent_id);


--
-- Name: idx_conversation_assignments_claimed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_assignments_claimed ON public.conversation_assignments USING btree (claimed_at DESC);


--
-- Name: idx_conversation_assignments_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_assignments_conversation ON public.conversation_assignments USING btree (conversation_id);


--
-- Name: idx_conversation_assignments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_assignments_status ON public.conversation_assignments USING btree (status);


--
-- Name: idx_conversation_metrics_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_metrics_agent ON public.conversation_metrics USING btree (agent_id);


--
-- Name: idx_conversation_metrics_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_metrics_business ON public.conversation_metrics USING btree (business_id);


--
-- Name: idx_conversation_metrics_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_metrics_conversation ON public.conversation_metrics USING btree (conversation_id);


--
-- Name: idx_conversation_metrics_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_metrics_created ON public.conversation_metrics USING btree (created_at DESC);


--
-- Name: idx_conversation_mutes_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_mutes_user_created ON public.conversation_mutes USING btree (user_id, created_at DESC);


--
-- Name: idx_conversation_pins_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_pins_user_created ON public.conversation_pins USING btree (user_id, created_at DESC);


--
-- Name: idx_conversation_retention_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_retention_user ON public.conversation_retention_settings USING btree (user_id);


--
-- Name: idx_conversation_stars_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversation_stars_user_created ON public.conversation_stars USING btree (user_id, created_at DESC);


--
-- Name: idx_conversations_active_not_archived; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversations_active_not_archived ON public.conversations USING btree (customer_id, helper_id, last_message_at DESC) WHERE ((archived_at IS NULL) AND ((status)::text = 'active'::text));


--
-- Name: idx_conversations_archived; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversations_archived ON public.conversations USING btree (archived_at DESC NULLS LAST) WHERE (archived_at IS NOT NULL);


--
-- Name: idx_conversations_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversations_business ON public.conversations USING btree (business_id, customer_id, helper_id) WHERE (business_id IS NOT NULL);


--
-- Name: idx_conversations_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversations_business_id ON public.conversations USING btree (business_id) WHERE (business_id IS NOT NULL);


--
-- Name: idx_conversations_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversations_customer ON public.conversations USING btree (customer_id);


--
-- Name: idx_conversations_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversations_helper ON public.conversations USING btree (helper_id);


--
-- Name: idx_conversations_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversations_job ON public.conversations USING btree (job_id);


--
-- Name: idx_conversations_last_message; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversations_last_message ON public.conversations USING btree (last_message_at DESC);


--
-- Name: idx_conversations_participants; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversations_participants ON public.conversations USING btree (customer_id, helper_id, last_message_at DESC);


--
-- Name: idx_conversion_funnel_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_conversion_funnel_created ON public.consulting_sessions USING btree (created_at DESC);


--
-- Name: idx_corp_assign_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_assign_country ON public.corporate_assignments USING btree (country_code) WHERE ((is_active = true) AND (country_code IS NOT NULL));


--
-- Name: idx_corp_assign_dept; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_assign_dept ON public.corporate_assignments USING btree (department_id) WHERE (is_active = true);


--
-- Name: idx_corp_assign_region; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_assign_region ON public.corporate_assignments USING btree (region_id) WHERE ((is_active = true) AND (region_id IS NOT NULL));


--
-- Name: idx_corp_assign_title; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_assign_title ON public.corporate_assignments USING btree (title_id) WHERE (is_active = true);


--
-- Name: idx_corp_assign_unique_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_corp_assign_unique_active ON public.corporate_assignments USING btree (user_id, title_id, COALESCE(country_code, ''::bpchar)) WHERE (is_active = true);


--
-- Name: idx_corp_assign_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_assign_user ON public.corporate_assignments USING btree (user_id) WHERE (is_active = true);


--
-- Name: idx_corp_audit_assignment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_audit_assignment ON public.corporate_assignment_audit_log USING btree (assignment_id);


--
-- Name: idx_corp_audit_performed_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_audit_performed_by ON public.corporate_assignment_audit_log USING btree (performed_by, created_at DESC);


--
-- Name: idx_corp_audit_target_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_audit_target_user ON public.corporate_assignment_audit_log USING btree (target_user_id, created_at DESC);


--
-- Name: idx_corp_dept_sort; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_dept_sort ON public.corporate_departments USING btree (sort_order, name);


--
-- Name: idx_corp_overrides_assignment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_overrides_assignment ON public.corporate_assignment_permission_overrides USING btree (assignment_id);


--
-- Name: idx_corp_perms_group; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_perms_group ON public.corporate_permissions USING btree (group_key);


--
-- Name: idx_corp_titles_dept; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_titles_dept ON public.corporate_titles USING btree (department_id, sort_order);


--
-- Name: idx_corp_titles_reports_to; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_titles_reports_to ON public.corporate_titles USING btree (reports_to_title_id);


--
-- Name: idx_corp_titles_seniority; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_corp_titles_seniority ON public.corporate_titles USING btree (seniority_level DESC);


--
-- Name: idx_country_access_audit_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_country_access_audit_country ON public.country_access_audit USING btree (country_code, created_at DESC);


--
-- Name: idx_country_access_audit_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_country_access_audit_created ON public.country_access_audit USING btree (created_at DESC);


--
-- Name: idx_country_exceptions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_country_exceptions_status ON public.platform_country_exceptions USING btree (status, created_at DESC);


--
-- Name: idx_country_packs_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_country_packs_status ON public.country_packs USING btree (status, sort_order);


--
-- Name: idx_cpop_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpop_conversation ON public.chat_proof_of_payments USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_cpop_credit_txn; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpop_credit_txn ON public.chat_proof_of_payments USING btree (credit_txn_id) WHERE (credit_txn_id IS NOT NULL);


--
-- Name: idx_cpop_guest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpop_guest ON public.chat_proof_of_payments USING btree (guest_session_id) WHERE (guest_session_id IS NOT NULL);


--
-- Name: idx_cpop_payment_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpop_payment_request ON public.chat_proof_of_payments USING btree (payment_request_id) WHERE (payment_request_id IS NOT NULL);


--
-- Name: idx_cpop_quote; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpop_quote ON public.chat_proof_of_payments USING btree (quote_kind, quote_id) WHERE (quote_id IS NOT NULL);


--
-- Name: idx_cpop_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpop_status ON public.chat_proof_of_payments USING btree (status);


--
-- Name: idx_cpr_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpr_conversation ON public.chat_payment_requests USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_cpr_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpr_expiry ON public.chat_payment_requests USING btree (expires_at) WHERE (status = 'open'::text);


--
-- Name: idx_cpr_guest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpr_guest ON public.chat_payment_requests USING btree (guest_session_id) WHERE (guest_session_id IS NOT NULL);


--
-- Name: idx_cpr_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_cpr_idempotency ON public.chat_payment_requests USING btree (requested_by, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_cpr_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cpr_status ON public.chat_payment_requests USING btree (status);


--
-- Name: idx_cqs_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cqs_conversation ON public.chat_quote_shares USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_cqs_guest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cqs_guest ON public.chat_quote_shares USING btree (guest_session_id) WHERE (guest_session_id IS NOT NULL);


--
-- Name: idx_cqs_quote; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cqs_quote ON public.chat_quote_shares USING btree (quote_kind, quote_id);


--
-- Name: idx_creative_approval_records_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_creative_approval_records_business ON public.creative_approval_records USING btree (business_id, status, due_at);


--
-- Name: idx_creative_intake_requests_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_creative_intake_requests_business ON public.creative_intake_requests USING btree (business_id, status, workflow_stage, created_at DESC);


--
-- Name: idx_creative_project_packages_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_creative_project_packages_business ON public.creative_project_packages USING btree (business_id, active, created_at DESC);


--
-- Name: idx_credit_access_review_items_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_access_review_items_review ON public.credit_access_review_items USING btree (review_id, decision);


--
-- Name: idx_credit_adjustments_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_adjustments_customer ON public.credit_adjustments USING btree (customer_id, created_at DESC);


--
-- Name: idx_credit_adjustments_dispute; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_adjustments_dispute ON public.credit_adjustments USING btree (dispute_id, created_at DESC);


--
-- Name: idx_credit_adjustments_proposer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_adjustments_proposer ON public.credit_adjustments USING btree (proposed_by, proposed_at DESC);


--
-- Name: idx_credit_adjustments_recon_exception; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_adjustments_recon_exception ON public.credit_adjustments USING btree (reconciliation_exception_id, created_at DESC);


--
-- Name: idx_credit_adjustments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_adjustments_status ON public.credit_adjustments USING btree (status, proposed_at DESC);


--
-- Name: idx_credit_bank_payout_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_bank_payout_status ON public.credit_bank_payout_instructions USING btree (status, country_code, currency_code, created_at);


--
-- Name: idx_credit_card_challenges_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_card_challenges_expiry ON public.oxsteed_credit_card_security_challenges USING btree (expires_at);


--
-- Name: idx_credit_card_challenges_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_card_challenges_owner ON public.oxsteed_credit_card_security_challenges USING btree (customer_id, created_at DESC);


--
-- Name: idx_credit_card_replacement_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_card_replacement_due ON public.oxsteed_credit_card_replacement_requests USING btree (next_attempt_at) WHERE (status = 'pending'::text);


--
-- Name: idx_credit_cash_out_dispenses_device_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_cash_out_dispenses_device_status ON public.oxsteed_credit_cash_out_dispenses USING btree (kiosk_device_id, status);


--
-- Name: idx_credit_cashout_disputes_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_cashout_disputes_user ON public.credit_cashout_disputes USING btree (user_id, created_at DESC);


--
-- Name: idx_credit_cashout_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_cashout_due ON public.credit_cashout_requests USING btree (available_at) WHERE ((status)::text = ANY ((ARRAY['requested'::character varying, 'submitting'::character varying, 'submitted'::character varying])::text[]));


--
-- Name: idx_credit_cashout_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_cashout_user ON public.credit_cashout_requests USING btree (user_id, created_at DESC);


--
-- Name: idx_credit_compliance_cases_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_compliance_cases_status ON public.oxsteed_credit_compliance_cases USING btree (status, sla_due_at);


--
-- Name: idx_credit_compliance_cases_subject; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_compliance_cases_subject ON public.oxsteed_credit_compliance_cases USING btree (subject_type, subject_id, created_at DESC);


--
-- Name: idx_credit_disclosure_acceptances_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_disclosure_acceptances_user ON public.credit_disclosure_acceptances USING btree (user_id, accepted_at DESC);


--
-- Name: idx_credit_dispute_evidence_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_dispute_evidence_customer ON public.oxsteed_credit_dispute_evidence USING btree (customer_id, created_at DESC);


--
-- Name: idx_credit_dispute_evidence_dispute; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_dispute_evidence_dispute ON public.oxsteed_credit_dispute_evidence USING btree (dispute_id, created_at, id);


--
-- Name: idx_credit_disputes_clock_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_disputes_clock_open ON public.oxsteed_credit_disputes USING btree (provisional_due_at, resolution_due_at) WHERE ((status)::text = ANY ((ARRAY['open'::character varying, 'in_review'::character varying])::text[]));


--
-- Name: idx_credit_disputes_notice_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_disputes_notice_pending ON public.oxsteed_credit_disputes USING btree (resolved_at) WHERE ((results_notice_sent_at IS NULL) AND (resolved_at IS NOT NULL));


--
-- Name: idx_credit_dormancy_holder; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_dormancy_holder ON public.credit_dormancy_cases USING btree (holder_user_id, created_at DESC);


--
-- Name: idx_credit_dormancy_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_dormancy_status ON public.credit_dormancy_cases USING btree (status, deadline_at);


--
-- Name: idx_credit_dual_posting_backfill_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_dual_posting_backfill_pending ON public.credit_dual_posting_backfill USING btree (created_at) WHERE (status = 'pending'::text);


--
-- Name: idx_credit_external_recon_history; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_external_recon_history ON public.oxsteed_credit_external_reconciliation_runs USING btree (currency_code, started_at DESC, id DESC);


--
-- Name: idx_credit_funding_submissions_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_funding_submissions_restaurant_status ON public.restaurant_credit_funding_submissions USING btree (restaurant_id, status);


--
-- Name: idx_credit_fx_reference_latest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_fx_reference_latest ON public.credit_fx_reference_rates USING btree (quote_currency, base_currency, rate_date DESC, fetched_at DESC);


--
-- Name: idx_credit_guest_spend_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_guest_spend_date ON public.credit_guest_spend_tracking USING btree (spend_date);


--
-- Name: idx_credit_guest_spend_fingerprint; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_guest_spend_fingerprint ON public.credit_guest_spend_tracking USING btree (session_fingerprint);


--
-- Name: idx_credit_identity_verification_appeal_sla; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_identity_verification_appeal_sla ON public.oxsteed_credit_identity_verifications USING btree (appeal_status, appeal_sla_due_at) WHERE (((appeal_status)::text = 'pending'::text) AND (appeal_sla_due_at IS NOT NULL));


--
-- Name: idx_credit_identity_verification_appeals; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_identity_verification_appeals ON public.oxsteed_credit_identity_verifications USING btree (appeal_status, appealed_at) WHERE ((appeal_status)::text = 'pending'::text);


--
-- Name: idx_credit_identity_verification_sla; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_identity_verification_sla ON public.oxsteed_credit_identity_verifications USING btree (status, sla_due_at) WHERE (((status)::text = 'pending'::text) AND (sla_due_at IS NOT NULL));


--
-- Name: idx_credit_identity_verification_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_identity_verification_status ON public.oxsteed_credit_identity_verifications USING btree (status, created_at DESC);


--
-- Name: idx_credit_kiosk_shifts_closed_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_kiosk_shifts_closed_by ON public.oxsteed_credit_kiosk_shifts USING btree (closed_by_user_id);


--
-- Name: idx_credit_kiosk_shifts_device_opened; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_kiosk_shifts_device_opened ON public.oxsteed_credit_kiosk_shifts USING btree (device_id, opened_at DESC);


--
-- Name: idx_credit_kiosk_shifts_one_open_per_device; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_credit_kiosk_shifts_one_open_per_device ON public.oxsteed_credit_kiosk_shifts USING btree (device_id) WHERE ((status)::text = 'open'::text);


--
-- Name: idx_credit_kiosk_shifts_opened_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_kiosk_shifts_opened_by ON public.oxsteed_credit_kiosk_shifts USING btree (opened_by_user_id);


--
-- Name: idx_credit_location_period_reviews_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_location_period_reviews_location ON public.oxsteed_credit_location_period_reviews USING btree (restaurant_id, location_id, period_end DESC);


--
-- Name: idx_credit_lot_reclassifications_lot; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_lot_reclassifications_lot ON public.oxsteed_credit_lot_reclassifications USING btree (lot_id, created_at DESC);


--
-- Name: idx_credit_lots_account_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_lots_account_source ON public.oxsteed_credit_balance_lots USING btree (account_id, source, settled_at, created_at);


--
-- Name: idx_credit_lots_customer_currency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_lots_customer_currency ON public.oxsteed_credit_balance_lots USING btree (customer_id, currency_code, source);


--
-- Name: idx_credit_lots_dispute; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_lots_dispute ON public.oxsteed_credit_balance_lots USING btree (customer_id, dispute_status) WHERE ((dispute_status)::text = 'encumbered'::text);


--
-- Name: idx_credit_participants_partner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_participants_partner ON public.credit_participants USING btree (partner_id);


--
-- Name: idx_credit_participants_type_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_participants_type_status ON public.credit_participants USING btree (participant_type, status);


--
-- Name: idx_credit_payout_destinations_fingerprint; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_payout_destinations_fingerprint ON public.credit_payout_destinations USING btree (account_fingerprint);


--
-- Name: idx_credit_payout_destinations_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_payout_destinations_user ON public.credit_payout_destinations USING btree (user_id, status, created_at DESC);


--
-- Name: idx_credit_pending_actions_requested_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_pending_actions_requested_by ON public.oxsteed_credit_pending_actions USING btree (requested_by);


--
-- Name: idx_credit_pending_actions_settlement_payout_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_credit_pending_actions_settlement_payout_pending ON public.oxsteed_credit_pending_actions USING btree (action_type, ((payload ->> 'settlementId'::text))) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_credit_pending_actions_status_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_pending_actions_status_expiry ON public.oxsteed_credit_pending_actions USING btree (status, expires_at);


--
-- Name: idx_credit_recon_annotations_exception; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_recon_annotations_exception ON public.oxsteed_credit_reconciliation_annotations USING btree (exception_id, created_at DESC);


--
-- Name: idx_credit_report_packs_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_report_packs_type ON public.credit_report_packs USING btree (pack_type, generated_at DESC);


--
-- Name: idx_credit_reservations_account_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_reservations_account_status ON public.oxsteed_credit_reservations USING btree (account_id, status);


--
-- Name: idx_credit_sanctions_matches_screening; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sanctions_matches_screening ON public.credit_sanctions_screening_matches USING btree (screening_id);


--
-- Name: idx_credit_sanctions_names_entry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sanctions_names_entry ON public.credit_sanctions_list_names USING btree (entry_id);


--
-- Name: idx_credit_sanctions_names_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sanctions_names_source ON public.credit_sanctions_list_names USING btree (source_id);


--
-- Name: idx_credit_sanctions_names_trgm; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sanctions_names_trgm ON public.credit_sanctions_list_names USING gin (normalized public.gin_trgm_ops);


--
-- Name: idx_credit_sanctions_screening_sla; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sanctions_screening_sla ON public.oxsteed_credit_sanctions_screenings USING btree (result, sla_due_at) WHERE (((result)::text = 'hit'::text) AND (cleared_at IS NULL) AND (sla_due_at IS NOT NULL));


--
-- Name: idx_credit_sanctions_screening_subject; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sanctions_screening_subject ON public.oxsteed_credit_sanctions_screenings USING btree (subject_type, subject_id, screened_at DESC);


--
-- Name: idx_credit_sanctions_subject_names_trgm; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sanctions_subject_names_trgm ON public.credit_sanctions_subject_names USING gin (normalized public.gin_trgm_ops);


--
-- Name: idx_credit_sanctions_versions_rescreen; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sanctions_versions_rescreen ON public.credit_sanctions_list_versions USING btree (fetched_at) WHERE ((rescreened_at IS NULL) AND ((status)::text = 'active'::text));


--
-- Name: idx_credit_sanctions_versions_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sanctions_versions_source ON public.credit_sanctions_list_versions USING btree (source_id, fetched_at DESC);


--
-- Name: idx_credit_sar_status_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_sar_status_due ON public.credit_sar_reports USING btree (status, due_at);


--
-- Name: idx_credit_saved_methods_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_saved_methods_user ON public.credit_saved_payment_methods USING btree (user_id) WHERE (removed_at IS NULL);


--
-- Name: idx_credit_stepup_challenges_actor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_stepup_challenges_actor ON public.oxsteed_credit_stepup_challenges USING btree (actor_user_id, created_at DESC);


--
-- Name: idx_credit_stepup_challenges_subject; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_stepup_challenges_subject ON public.oxsteed_credit_stepup_challenges USING btree (subject_type, subject_id) WHERE ((subject_type IS NOT NULL) AND (subject_id IS NOT NULL));


--
-- Name: idx_credit_tx_kiosk_device_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_tx_kiosk_device_created ON public.oxsteed_credit_transactions USING btree (((metadata ->> 'kioskDeviceId'::text)), created_at DESC);


--
-- Name: idx_credit_wage_consent_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_wage_consent_user ON public.credit_wage_payment_consents USING btree (user_id, created_at DESC, id DESC);


--
-- Name: idx_credit_wind_down_holders_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_credit_wind_down_holders_status ON public.credit_wind_down_holders USING btree (plan_id, status);


--
-- Name: idx_cron_job_locks_expires_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cron_job_locks_expires_at ON public.cron_job_locks USING btree (expires_at);


--
-- Name: idx_cta_business_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cta_business_active ON public.conversation_team_assignments USING btree (business_id, queue_type, assigned_at DESC) WHERE (released_at IS NULL);


--
-- Name: idx_cta_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cta_conversation ON public.conversation_team_assignments USING btree (conversation_id);


--
-- Name: idx_cta_membership; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_cta_membership ON public.conversation_team_assignments USING btree (membership_id) WHERE (released_at IS NULL);


--
-- Name: idx_customer360_queue_items_board; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer360_queue_items_board ON public.customer360_queue_items USING btree (queue_id, status, due_at, id) WHERE ((status)::text <> 'resolved'::text);


--
-- Name: idx_customer360_queue_items_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer360_queue_items_customer ON public.customer360_queue_items USING btree (customer_id, created_at DESC);


--
-- Name: idx_customer360_queue_items_live_manual; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_customer360_queue_items_live_manual ON public.customer360_queue_items USING btree (queue_id, customer_id) WHERE (((status)::text <> 'resolved'::text) AND ((source)::text = 'manual'::text));


--
-- Name: idx_customer360_queue_items_live_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_customer360_queue_items_live_source ON public.customer360_queue_items USING btree (queue_id, source, source_ref) WHERE (((status)::text <> 'resolved'::text) AND (source_ref IS NOT NULL));


--
-- Name: idx_customer360_queue_items_resolved; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer360_queue_items_resolved ON public.customer360_queue_items USING btree (queue_id, resolved_at) WHERE ((status)::text = 'resolved'::text);


--
-- Name: idx_customer360_queues_feed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_customer360_queues_feed ON public.customer360_queues USING btree (feed) WHERE (feed IS NOT NULL);


--
-- Name: idx_customer360_saved_views_name; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_customer360_saved_views_name ON public.customer360_saved_views USING btree (owner_id, lower((name)::text));


--
-- Name: idx_customer360_saved_views_team; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer360_saved_views_team ON public.customer360_saved_views USING btree (scope) WHERE ((scope)::text = 'team'::text);


--
-- Name: idx_customer360_summaries_computed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer360_summaries_computed ON public.customer360_summaries USING btree (computed_at);


--
-- Name: idx_customer360_summaries_dirty; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer360_summaries_dirty ON public.customer360_summaries USING btree (dirty_since) WHERE (dirty_since IS NOT NULL);


--
-- Name: idx_customer_alert_rules_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_alert_rules_due ON public.admin_customer_alert_rules USING btree (last_evaluated_at) WHERE enabled;


--
-- Name: idx_customer_business_profile_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_business_profile_business_id ON public.customer_business_profile USING btree (business_id);


--
-- Name: idx_customer_business_profile_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_business_profile_customer_id ON public.customer_business_profile USING btree (customer_id);


--
-- Name: idx_customer_business_profile_is_blocked; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_business_profile_is_blocked ON public.customer_business_profile USING btree (is_blocked);


--
-- Name: idx_customer_business_profile_loyalty_tier; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_business_profile_loyalty_tier ON public.customer_business_profile USING btree (loyalty_tier);


--
-- Name: idx_customer_cancellation_stats_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_cancellation_stats_client_id ON public.customer_cancellation_stats USING btree (client_id);


--
-- Name: idx_customer_offers_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_offers_business_id ON public.customer_offers USING btree (business_id);


--
-- Name: idx_customer_offers_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_offers_customer_id ON public.customer_offers USING btree (customer_id);


--
-- Name: idx_customer_offers_is_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_offers_is_active ON public.customer_offers USING btree (is_active);


--
-- Name: idx_customer_offers_valid_dates; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_offers_valid_dates ON public.customer_offers USING btree (valid_from, valid_until);


--
-- Name: idx_customer_playbook_runs_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_playbook_runs_customer ON public.customer_playbook_runs USING btree (customer_id, created_at DESC);


--
-- Name: idx_customer_playbook_runs_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_customer_playbook_runs_open ON public.customer_playbook_runs USING btree (customer_id, playbook_key) WHERE ((status)::text = 'open'::text);


--
-- Name: idx_customer_policy_acceptance_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_policy_acceptance_customer_id ON public.customer_policy_acceptance USING btree (customer_id);


--
-- Name: idx_customer_policy_acceptance_policy_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_policy_acceptance_policy_id ON public.customer_policy_acceptance USING btree (policy_id);


--
-- Name: idx_customer_saved_locations_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_saved_locations_user ON public.customer_saved_locations USING btree (user_id, created_at DESC);


--
-- Name: idx_customer_tasks_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_tasks_customer ON public.admin_customer_tasks USING btree (customer_id, created_at DESC);


--
-- Name: idx_customer_tasks_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_customer_tasks_due ON public.admin_customer_tasks USING btree (due_at) WHERE (status = ANY (ARRAY['open'::text, 'in_progress'::text]));


--
-- Name: idx_daily_rollups_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_daily_rollups_expiry ON public.restaurant_daily_rollups USING btree (restaurant_id, expires_at);


--
-- Name: idx_declared_cash_tips_currency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_declared_cash_tips_currency ON public.restaurant_declared_cash_tips USING btree (restaurant_id, currency_code, business_date);


--
-- Name: idx_declared_cash_tips_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_declared_cash_tips_location ON public.restaurant_declared_cash_tips USING btree (restaurant_id, location_id, business_date);


--
-- Name: idx_declared_cash_tips_restaurant_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_declared_cash_tips_restaurant_date ON public.restaurant_declared_cash_tips USING btree (restaurant_id, business_date);


--
-- Name: idx_declared_cash_tips_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_declared_cash_tips_review ON public.restaurant_declared_cash_tips USING btree (restaurant_id, status, business_date);


--
-- Name: idx_declared_cash_tips_staff; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_declared_cash_tips_staff ON public.restaurant_declared_cash_tips USING btree (restaurant_id, staff_user_id, business_date);


--
-- Name: idx_delegation_grants_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delegation_grants_expiry ON public.delegation_grants USING btree (expires_at) WHERE (status = 'active'::text);


--
-- Name: idx_delegation_grants_grantee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delegation_grants_grantee ON public.delegation_grants USING btree (grantee_admin_id, status);


--
-- Name: idx_delegation_grants_grantor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delegation_grants_grantor ON public.delegation_grants USING btree (grantor_admin_id, status);


--
-- Name: idx_deletion_log_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_deletion_log_user ON public.message_deletion_log USING btree (deleted_by_user_id, deleted_at DESC);


--
-- Name: idx_delivery_activity_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_activity_job ON public.delivery_activity USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_delivery_driver_disputes_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_driver_disputes_driver ON public.delivery_driver_disputes USING btree (driver_user_id, created_at DESC);


--
-- Name: idx_delivery_driver_disputes_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_driver_disputes_job ON public.delivery_driver_disputes USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_delivery_driver_disputes_open_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_driver_disputes_open_unique ON public.delivery_driver_disputes USING btree (delivery_job_id, driver_user_id, subject) WHERE ((status)::text = ANY ((ARRAY['open'::character varying, 'under_review'::character varying])::text[]));


--
-- Name: idx_delivery_driver_disputes_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_driver_disputes_status ON public.delivery_driver_disputes USING btree (status, created_at DESC);


--
-- Name: idx_delivery_driver_payouts_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_driver_payouts_driver ON public.delivery_driver_payouts USING btree (driver_user_id, status, created_at DESC);


--
-- Name: idx_delivery_driver_payouts_driver_voided; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_driver_payouts_driver_voided ON public.delivery_driver_payouts USING btree (driver_user_id, voided_at DESC) WHERE (voided_at IS NOT NULL);


--
-- Name: idx_delivery_driver_payouts_payment_reference_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_driver_payouts_payment_reference_unique ON public.delivery_driver_payouts USING btree (payment_reference) WHERE ((payment_reference IS NOT NULL) AND (btrim((payment_reference)::text) <> ''::text));


--
-- Name: idx_delivery_driver_payouts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_driver_payouts_status ON public.delivery_driver_payouts USING btree (status, created_at DESC);


--
-- Name: idx_delivery_driver_shifts_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_driver_shifts_driver ON public.delivery_driver_shifts USING btree (driver_user_id, started_at DESC);


--
-- Name: idx_delivery_driver_shifts_open_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_driver_shifts_open_unique ON public.delivery_driver_shifts USING btree (driver_user_id) WHERE ((status)::text = 'open'::text);


--
-- Name: idx_delivery_driver_weekly_reports_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_driver_weekly_reports_driver ON public.delivery_driver_weekly_reports USING btree (driver_user_id, week_start DESC);


--
-- Name: idx_delivery_events_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_events_pending ON public.delivery_event_deliveries USING btree (status, updated_at) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'failed'::character varying])::text[]));


--
-- Name: idx_delivery_extras_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_extras_idempotency ON public.delivery_extras USING btree (delivery_job_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_delivery_extras_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_extras_job ON public.delivery_extras USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_delivery_issues_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_issues_job ON public.delivery_issues USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_delivery_job_declines_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_job_declines_job ON public.delivery_job_declines USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_delivery_job_item_photos_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_job_item_photos_job ON public.delivery_job_item_photos USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_delivery_job_piece_conditions_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_job_piece_conditions_job ON public.delivery_job_piece_conditions USING btree (delivery_job_id, piece_index);


--
-- Name: idx_delivery_job_stops_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_job_stops_job ON public.delivery_job_stops USING btree (delivery_job_id, stop_order);


--
-- Name: idx_delivery_jobs_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_jobs_client_request ON public.delivery_jobs USING btree (customer_user_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: idx_delivery_jobs_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_jobs_customer ON public.delivery_jobs USING btree (customer_user_id, created_at DESC);


--
-- Name: idx_delivery_jobs_dispatch; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_jobs_dispatch ON public.delivery_jobs USING btree (dispatch_state, created_at DESC);


--
-- Name: idx_delivery_jobs_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_jobs_helper ON public.delivery_jobs USING btree (helper_user_id, created_at DESC);


--
-- Name: idx_delivery_jobs_internal_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_jobs_internal_driver ON public.delivery_jobs USING btree (internal_driver_user_id, created_at DESC);


--
-- Name: idx_delivery_jobs_offer_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_jobs_offer_expiry ON public.delivery_jobs USING btree (offer_expires_at) WHERE ((status = 'posted'::public.local_delivery_status) AND (offer_expired_at IS NULL));


--
-- Name: idx_delivery_jobs_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_jobs_open ON public.delivery_jobs USING btree (status, created_at DESC) WHERE (status = 'posted'::public.local_delivery_status);


--
-- Name: idx_delivery_jobs_returned; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_jobs_returned ON public.delivery_jobs USING btree (returned_at) WHERE (returned_at IS NOT NULL);


--
-- Name: idx_delivery_log_invoice; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_log_invoice ON public.invoice_delivery_log USING btree (invoice_id);


--
-- Name: idx_delivery_log_method; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_log_method ON public.invoice_delivery_log USING btree (delivery_method);


--
-- Name: idx_delivery_log_read; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_log_read ON public.invoice_delivery_log USING btree (read_at) WHERE (read_at IS NOT NULL);


--
-- Name: idx_delivery_orders_alloc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_orders_alloc ON public.delivery_orders USING btree (allocation_id);


--
-- Name: idx_delivery_orders_recipient; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_orders_recipient ON public.delivery_orders USING btree (recipient_user_id);


--
-- Name: idx_delivery_orders_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_orders_status ON public.delivery_orders USING btree (status);


--
-- Name: idx_delivery_payments_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_payments_idempotency ON public.delivery_payments USING btree (customer_user_id, idempotency_key);


--
-- Name: idx_delivery_payments_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_payments_job ON public.delivery_payments USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_delivery_payout_adjustments_payout; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_payout_adjustments_payout ON public.delivery_payout_adjustments USING btree (payout_id, created_at DESC);


--
-- Name: idx_delivery_phone_relay_number; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_phone_relay_number ON public.delivery_phone_relays USING btree (relay_number, status);


--
-- Name: idx_delivery_proofs_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_proofs_idempotency ON public.delivery_proofs USING btree (delivery_job_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_delivery_quotes_customer_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_quotes_customer_hash ON public.delivery_quotes USING btree (customer_user_id, request_hash, created_at DESC);


--
-- Name: idx_delivery_quotes_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_quotes_job ON public.delivery_quotes USING btree (delivery_job_id) WHERE (delivery_job_id IS NOT NULL);


--
-- Name: idx_delivery_redelivery_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_redelivery_job ON public.delivery_redelivery_requests USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_delivery_redelivery_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_redelivery_pending ON public.delivery_redelivery_requests USING btree (delivery_job_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_delivery_reservation_job_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_delivery_reservation_job_active ON public.delivery_assignment_reservations USING btree (delivery_job_id) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_delivery_reservations_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_reservations_driver ON public.delivery_assignment_reservations USING btree (driver_user_id, starts_at, ends_at) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_delivery_reservations_vehicle; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_reservations_vehicle ON public.delivery_assignment_reservations USING btree (vehicle_id, starts_at, ends_at) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_delivery_vehicles_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_vehicles_owner ON public.delivery_vehicles USING btree (owner_user_id) WHERE (owner_user_id IS NOT NULL);


--
-- Name: idx_delivery_vehicles_plate_blind_index; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_delivery_vehicles_plate_blind_index ON public.delivery_vehicles USING btree (plate_blind_index) WHERE (plate_blind_index IS NOT NULL);


--
-- Name: idx_direct_calendar_audit_block; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_calendar_audit_block ON public.direct_calendar_audit_history USING btree (block_id, created_at DESC) WHERE (block_id IS NOT NULL);


--
-- Name: idx_direct_calendar_audit_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_calendar_audit_created ON public.direct_calendar_audit_history USING btree (created_at DESC);


--
-- Name: idx_direct_calendar_audit_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_calendar_audit_request ON public.direct_calendar_audit_history USING btree (request_id, created_at DESC) WHERE (request_id IS NOT NULL);


--
-- Name: idx_direct_calendar_blocks_range; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_calendar_blocks_range ON public.direct_calendar_blocks USING btree (starts_at, ends_at);


--
-- Name: idx_direct_calendar_blocks_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_calendar_blocks_type ON public.direct_calendar_blocks USING btree (block_type, starts_at);


--
-- Name: idx_direct_calendar_reminders_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_calendar_reminders_due ON public.direct_calendar_reminder_deliveries USING btree (status, updated_at);


--
-- Name: idx_direct_catalog_audit_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_catalog_audit_created ON public.direct_catalog_audit_events USING btree (created_at DESC);


--
-- Name: idx_direct_catalog_audit_events_entity_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_catalog_audit_events_entity_created ON public.direct_catalog_audit_events USING btree (entity_id, created_at);


--
-- Name: idx_direct_catalog_categories_lifecycle; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_catalog_categories_lifecycle ON public.direct_catalog_categories USING btree (lifecycle_status, display_order, sort_order);


--
-- Name: idx_direct_catalog_categories_public; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_catalog_categories_public ON public.direct_catalog_categories USING btree (is_active, is_published, sort_order);


--
-- Name: idx_direct_catalog_services_category_public; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_catalog_services_category_public ON public.direct_catalog_services USING btree (category_id, is_active, is_published, sort_order);


--
-- Name: idx_direct_catalog_services_lifecycle; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_catalog_services_lifecycle ON public.direct_catalog_services USING btree (category_id, lifecycle_status, is_operationally_available, display_order, sort_order);


--
-- Name: idx_direct_catalog_tools_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_catalog_tools_category ON public.direct_catalog_tools USING btree (category_slug, lifecycle_status, display_order);


--
-- Name: idx_direct_catalog_tools_lifecycle; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_catalog_tools_lifecycle ON public.direct_catalog_tools USING btree (lifecycle_status, is_operationally_available, display_order, sort_order);


--
-- Name: idx_direct_catalog_tools_public; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_catalog_tools_public ON public.direct_catalog_tools USING btree (is_active, is_published, sort_order);


--
-- Name: idx_direct_customer_locations_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_customer_locations_user_created ON public.direct_customer_locations USING btree (user_id, created_at DESC);


--
-- Name: idx_direct_geocode_cache_zip; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_geocode_cache_zip ON public.direct_geocode_cache USING btree (zip_code) WHERE ((zip_code IS NOT NULL) AND (lat IS NOT NULL) AND (lng IS NOT NULL));


--
-- Name: idx_direct_quote_lookup_challenges_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_quote_lookup_challenges_active ON public.direct_quote_lookup_challenges USING btree (quote_request_id, code_expires_at DESC) WHERE (verified_at IS NULL);


--
-- Name: idx_direct_quote_lookup_challenges_request_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_quote_lookup_challenges_request_created ON public.direct_quote_lookup_challenges USING btree (quote_request_id, created_at DESC);


--
-- Name: idx_direct_request_events_request_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_request_events_request_created ON public.direct_request_events USING btree (quote_request_id, created_at);


--
-- Name: idx_direct_request_messages_request_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_request_messages_request_created ON public.direct_request_messages USING btree (quote_request_id, created_at);


--
-- Name: idx_direct_service_areas_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_service_areas_active ON public.direct_service_areas USING btree (active);


--
-- Name: idx_direct_service_areas_zip; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_service_areas_zip ON public.direct_service_areas USING btree (anchor_zip);


--
-- Name: idx_direct_service_assignee_roles_service; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_service_assignee_roles_service ON public.direct_service_assignee_roles USING btree (service_id);


--
-- Name: idx_direct_service_assignees_service; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_service_assignees_service ON public.direct_service_assignees USING btree (service_id);


--
-- Name: idx_direct_service_assignees_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_service_assignees_user ON public.direct_service_assignees USING btree (user_id);


--
-- Name: idx_direct_slot_holds_expires; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_slot_holds_expires ON public.direct_slot_holds USING btree (expires_at);


--
-- Name: idx_direct_slot_holds_group; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_slot_holds_group ON public.direct_slot_holds USING btree (hold_group_token);


--
-- Name: idx_direct_slot_holds_reserved; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_slot_holds_reserved ON public.direct_slot_holds USING btree (reserved_user_id, starts_at, ends_at, expires_at);


--
-- Name: idx_direct_slot_holds_service_range; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_direct_slot_holds_service_range ON public.direct_slot_holds USING btree (service_id, starts_at, ends_at);


--
-- Name: idx_discount_codes_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_discount_codes_active ON public.discount_codes USING btree (status, start_date, end_date) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_discount_codes_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_discount_codes_code ON public.discount_codes USING btree (code);


--
-- Name: idx_discount_codes_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_discount_codes_status ON public.discount_codes USING btree (status);


--
-- Name: idx_discover_alerts_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_discover_alerts_user ON public.discover_search_alerts USING btree (user_id);


--
-- Name: idx_discover_alerts_user_fp; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_discover_alerts_user_fp ON public.discover_search_alerts USING btree (user_id, fingerprint);


--
-- Name: idx_discover_log_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_discover_log_created ON public.discover_search_log USING btree (created_at DESC);


--
-- Name: idx_discover_log_query; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_discover_log_query ON public.discover_search_log USING btree (lower(query_normalized));


--
-- Name: idx_discover_log_zero; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_discover_log_zero ON public.discover_search_log USING btree (((result_count = 0)), created_at DESC);


--
-- Name: idx_display_pairings_restaurant_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_display_pairings_restaurant_location ON public.display_pairings USING btree (restaurant_id, location_id, paired_at DESC);


--
-- Name: idx_display_pairings_token_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_display_pairings_token_expiry ON public.display_pairings USING btree (pairing_token_expires_at) WHERE ((paired_at IS NOT NULL) AND (pairing_token_hash IS NOT NULL));


--
-- Name: idx_dispute_appeals_dispute; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_dispute_appeals_dispute ON public.dispute_appeals USING btree (dispute_id, created_at DESC);


--
-- Name: idx_dispute_appeals_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_dispute_appeals_status ON public.dispute_appeals USING btree (status, created_at DESC);


--
-- Name: idx_dispute_evidence_dispute_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_dispute_evidence_dispute_id ON public.dispute_evidence USING btree (dispute_id);


--
-- Name: idx_dispute_evidence_submitted_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_dispute_evidence_submitted_by ON public.dispute_evidence USING btree (submitted_by);


--
-- Name: idx_dispute_evidence_visibility; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_dispute_evidence_visibility ON public.dispute_evidence USING btree (dispute_id, visibility);


--
-- Name: idx_dispute_messages; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_dispute_messages ON public.dispute_messages USING btree (dispute_id, created_at);


--
-- Name: idx_dispute_messages_dispute_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_dispute_messages_dispute_created ON public.oxsteed_credit_dispute_messages USING btree (dispute_id, created_at);


--
-- Name: idx_dispute_messages_sender; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_dispute_messages_sender ON public.dispute_messages USING btree (sender_id);


--
-- Name: idx_disputes_job_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_disputes_job_id ON public.disputes USING btree (job_id);


--
-- Name: idx_disputes_opened_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_disputes_opened_by ON public.disputes USING btree (opened_by);


--
-- Name: idx_disputes_payment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_disputes_payment_id ON public.disputes USING btree (payment_id);


--
-- Name: idx_disputes_raised_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_disputes_raised_by ON public.disputes USING btree (raised_by);


--
-- Name: idx_disputes_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_disputes_status ON public.disputes USING btree (status);


--
-- Name: idx_disputes_support_ticket; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_disputes_support_ticket ON public.disputes USING btree (support_ticket_id) WHERE (support_ticket_id IS NOT NULL);


--
-- Name: idx_driver_documents_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_driver_documents_driver ON public.driver_documents USING btree (driver_user_id, expires_at);


--
-- Name: idx_driver_documents_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_driver_documents_pending ON public.driver_documents USING btree (verification_status, created_at) WHERE ((verification_status)::text = 'pending'::text);


--
-- Name: idx_driver_payout_external_evidence_payout; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_driver_payout_external_evidence_payout ON public.delivery_driver_payout_external_evidence USING btree (payout_id, recorded_at DESC);


--
-- Name: idx_driver_payout_external_evidence_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_driver_payout_external_evidence_pending ON public.delivery_driver_payout_external_evidence USING btree (payout_id) WHERE ((status)::text = 'pending_attestation'::text);


--
-- Name: idx_driver_payout_external_evidence_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_driver_payout_external_evidence_reference ON public.delivery_driver_payout_external_evidence USING btree (reference) WHERE ((status)::text = ANY ((ARRAY['pending_attestation'::character varying, 'attested'::character varying])::text[]));


--
-- Name: idx_email_digest_queue_dead_letter; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_email_digest_queue_dead_letter ON public.email_digest_queue USING btree (dead_lettered_at) WHERE (dead_lettered_at IS NOT NULL);


--
-- Name: idx_email_digest_queue_queued; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_email_digest_queue_queued ON public.email_digest_queue USING btree (queued_at);


--
-- Name: idx_email_digest_queue_unsent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_email_digest_queue_unsent ON public.email_digest_queue USING btree (user_id) WHERE (sent_at IS NULL);


--
-- Name: idx_email_digest_queue_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_email_digest_queue_user ON public.email_digest_queue USING btree (user_id);


--
-- Name: idx_email_unsubscribe_tokens_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_email_unsubscribe_tokens_token ON public.email_unsubscribe_tokens USING btree (token);


--
-- Name: idx_email_unsubscribe_tokens_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_email_unsubscribe_tokens_user ON public.email_unsubscribe_tokens USING btree (user_id);


--
-- Name: idx_encryption_rotation_runs_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_encryption_rotation_runs_created ON public.encryption_rotation_runs USING btree (created_at DESC);


--
-- Name: idx_enforcement_actions_expires_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_enforcement_actions_expires_at ON public.enforcement_actions USING btree (expires_at) WHERE (is_active = true);


--
-- Name: idx_enforcement_actions_is_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_enforcement_actions_is_active ON public.enforcement_actions USING btree (is_active);


--
-- Name: idx_enforcement_actions_user_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_enforcement_actions_user_active ON public.enforcement_actions USING btree (user_id, is_active);


--
-- Name: idx_enforcement_actions_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_enforcement_actions_user_id ON public.enforcement_actions USING btree (user_id);


--
-- Name: idx_enforcement_audit_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_enforcement_audit_admin ON public.enforcement_audit_log USING btree (admin_id);


--
-- Name: idx_enforcement_audit_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_enforcement_audit_created ON public.enforcement_audit_log USING btree (created_at DESC);


--
-- Name: idx_enforcement_audit_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_enforcement_audit_target ON public.enforcement_audit_log USING btree (target_user_id);


--
-- Name: idx_engagement_events_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_engagement_events_session ON public.consulting_engagement_events USING btree (session_id, created_at DESC);


--
-- Name: idx_entity_links_object_current; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_entity_links_object_current ON public.entity_links USING btree (object_id) WHERE (valid_to IS NULL);


--
-- Name: idx_entity_links_subject_current; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_entity_links_subject_current ON public.entity_links USING btree (subject_id) WHERE (valid_to IS NULL);


--
-- Name: idx_equipment_downtime_loc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_equipment_downtime_loc ON public.restaurant_equipment_downtime USING btree (location_id, status);


--
-- Name: idx_erasure_requests_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_erasure_requests_business ON public.restaurant_erasure_requests USING btree (business_id, status, requested_at DESC);


--
-- Name: idx_erasure_requests_completed_dedupe; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_erasure_requests_completed_dedupe ON public.restaurant_erasure_requests USING btree (business_id, user_id) WHERE (status = 'completed'::text);


--
-- Name: idx_escalation_history_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_escalation_history_business ON public.escalation_history USING btree (business_id);


--
-- Name: idx_escalation_history_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_escalation_history_conversation ON public.escalation_history USING btree (conversation_id);


--
-- Name: idx_escalation_history_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_escalation_history_created ON public.escalation_history USING btree (created_at DESC);


--
-- Name: idx_escalation_history_from_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_escalation_history_from_agent ON public.escalation_history USING btree (from_agent_id);


--
-- Name: idx_escalation_history_to_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_escalation_history_to_agent ON public.escalation_history USING btree (to_agent_id);


--
-- Name: idx_escalation_policies_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_escalation_policies_active ON public.escalation_policies USING btree (is_active);


--
-- Name: idx_escalation_policies_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_escalation_policies_business ON public.escalation_policies USING btree (business_id);


--
-- Name: idx_escalation_steps_policy; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_escalation_steps_policy ON public.escalation_steps USING btree (policy_id);


--
-- Name: idx_escalation_steps_team; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_escalation_steps_team ON public.escalation_steps USING btree (escalate_to_team_id);


--
-- Name: idx_eta_snapshots_delivery; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_eta_snapshots_delivery ON public.delivery_eta_snapshots USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_evidence_dispute; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_evidence_dispute ON public.dispute_evidence USING btree (dispute_id);


--
-- Name: idx_expenses_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_expenses_business_id ON public.expenses USING btree (business_id) WHERE (business_id IS NOT NULL);


--
-- Name: idx_expenses_recurring; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_expenses_recurring ON public.expenses USING btree (user_id, is_recurring) WHERE (is_recurring = true);


--
-- Name: idx_expenses_user_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_expenses_user_date ON public.expenses USING btree (user_id, occurred_at DESC);


--
-- Name: idx_expenses_user_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_expenses_user_type ON public.expenses USING btree (user_id, type);


--
-- Name: idx_external_refund_attempts_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_external_refund_attempts_pending ON public.external_refund_attempts USING btree (status, updated_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_external_refund_attempts_provider_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_external_refund_attempts_provider_id ON public.external_refund_attempts USING btree (provider_refund_id) WHERE (provider_refund_id IS NOT NULL);


--
-- Name: idx_external_refund_attempts_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_external_refund_attempts_reference ON public.external_refund_attempts USING btree (rail, reference_id, created_at DESC);


--
-- Name: idx_fbt_co_purchase_count; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fbt_co_purchase_count ON public.frequently_bought_together USING btree (co_purchase_count DESC);


--
-- Name: idx_fbt_frequency_desc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fbt_frequency_desc ON public.frequently_bought_together USING btree (frequency DESC);


--
-- Name: idx_fbt_product_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fbt_product_id ON public.frequently_bought_together USING btree (product_id);


--
-- Name: idx_fbt_related_product_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fbt_related_product_id ON public.frequently_bought_together USING btree (related_product_id);


--
-- Name: idx_feature_flags_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_feature_flags_key ON public.feature_flags USING btree (key);


--
-- Name: idx_fee_change_log_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fee_change_log_created ON public.fee_change_log USING btree (created_at DESC);


--
-- Name: idx_fee_change_log_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fee_change_log_key ON public.fee_change_log USING btree (config_key);


--
-- Name: idx_fee_rules_lane; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fee_rules_lane ON public.fee_rules USING btree (lane_id);


--
-- Name: idx_fee_rules_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fee_rules_scope ON public.fee_rules USING btree (scope, scope_id);


--
-- Name: idx_fee_rules_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fee_rules_type ON public.fee_rules USING btree (fee_type);


--
-- Name: idx_feedback_requests_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_feedback_requests_session ON public.consulting_feedback_requests USING btree (session_id, requested_at DESC);


--
-- Name: idx_feedback_trends_week; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_feedback_trends_week ON public.consulting_session_followups USING btree (((date_trunc('week'::text, created_at))::date));


--
-- Name: idx_follow_ups_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_follow_ups_due ON public.consulting_follow_ups USING btree (due_at) WHERE ((status)::text = 'scheduled'::text);


--
-- Name: idx_follow_ups_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_follow_ups_session ON public.consulting_follow_ups USING btree (session_id, due_at);


--
-- Name: idx_food_card_intents_bonus_sweep; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_card_intents_bonus_sweep ON public.food_card_payment_intents USING btree (created_at) WHERE ((bonus_paid_minor IS NOT NULL) AND (bonus_paid_minor > 0) AND ((status)::text = 'created'::text));


--
-- Name: idx_food_card_payment_intents_pi; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_card_payment_intents_pi ON public.food_card_payment_intents USING btree (stripe_payment_intent_id);


--
-- Name: idx_food_card_payment_intents_quote; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_card_payment_intents_quote ON public.food_card_payment_intents USING btree (quote_id) WHERE (quote_id IS NOT NULL);


--
-- Name: idx_food_card_payment_intents_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_card_payment_intents_restaurant ON public.food_card_payment_intents USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_food_credit_disputes_customer_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_credit_disputes_customer_status ON public.food_credit_disputes USING btree (customer_id, status, opened_at DESC);


--
-- Name: idx_food_credit_disputes_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_credit_disputes_restaurant_status ON public.food_credit_disputes USING btree (restaurant_id, status, opened_at DESC);


--
-- Name: idx_food_credit_fraud_signals_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_credit_fraud_signals_restaurant_created ON public.food_credit_fraud_signals USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_food_credit_fraud_signals_reviewed_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_credit_fraud_signals_reviewed_created ON public.food_credit_fraud_signals USING btree (reviewed, created_at DESC);


--
-- Name: idx_food_credit_fraud_signals_type_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_credit_fraud_signals_type_created ON public.food_credit_fraud_signals USING btree (signal_type, created_at DESC);


--
-- Name: idx_food_credit_refunds_customer_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_credit_refunds_customer_created ON public.food_credit_refunds USING btree (customer_id, created_at DESC);


--
-- Name: idx_food_credit_refunds_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_credit_refunds_restaurant_status ON public.food_credit_refunds USING btree (restaurant_id, status);


--
-- Name: idx_food_customer_favorite_items_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_favorite_items_customer ON public.food_customer_favorite_items USING btree (customer_id, created_at DESC);


--
-- Name: idx_food_customer_favorites_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_favorites_restaurant ON public.food_customer_favorite_restaurants USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_food_customer_wallet_accounts_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_wallet_accounts_customer ON public.food_customer_wallet_accounts USING btree (customer_id, updated_at DESC);


--
-- Name: idx_food_customer_wallet_accounts_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_wallet_accounts_restaurant ON public.food_customer_wallet_accounts USING btree (restaurant_id, updated_at DESC);


--
-- Name: idx_food_customer_wallet_ledger_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_wallet_ledger_account ON public.food_customer_wallet_ledger USING btree (account_id, created_at DESC);


--
-- Name: idx_food_customer_wallet_ledger_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_wallet_ledger_customer ON public.food_customer_wallet_ledger USING btree (customer_id, created_at DESC);


--
-- Name: idx_food_customer_wallet_ledger_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_food_customer_wallet_ledger_hash ON public.food_customer_wallet_ledger USING btree (entry_hash) WHERE (entry_hash IS NOT NULL);


--
-- Name: idx_food_customer_wallet_ledger_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_food_customer_wallet_ledger_idempotency ON public.food_customer_wallet_ledger USING btree (account_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_food_customer_wallet_ledger_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_wallet_ledger_reference ON public.food_customer_wallet_ledger USING btree (reference_type, reference_id);


--
-- Name: idx_food_customer_wallet_ledger_reference_guard; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_food_customer_wallet_ledger_reference_guard ON public.food_customer_wallet_ledger USING btree (account_id, entry_type, reference_type, reference_id) WHERE ((reference_type IS NOT NULL) AND (reference_id IS NOT NULL));


--
-- Name: idx_food_customer_wallet_ledger_sequence; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_food_customer_wallet_ledger_sequence ON public.food_customer_wallet_ledger USING btree (account_id, entry_sequence) WHERE (entry_sequence IS NOT NULL);


--
-- Name: idx_food_customer_wallet_operator_audit_account_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_wallet_operator_audit_account_customer ON public.food_customer_wallet_operator_audit_events USING btree (wallet_account_id, customer_id, created_at DESC);


--
-- Name: idx_food_customer_wallet_operator_audit_correlation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_wallet_operator_audit_correlation ON public.food_customer_wallet_operator_audit_events USING btree (restaurant_id, correlation_id) WHERE (correlation_id IS NOT NULL);


--
-- Name: idx_food_customer_wallet_operator_audit_operator; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_wallet_operator_audit_operator ON public.food_customer_wallet_operator_audit_events USING btree (restaurant_id, operator_user_id, created_at DESC);


--
-- Name: idx_food_customer_wallet_operator_audit_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_customer_wallet_operator_audit_restaurant_created ON public.food_customer_wallet_operator_audit_events USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_food_loyalty_accounts_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_loyalty_accounts_customer ON public.food_loyalty_accounts USING btree (customer_id, updated_at DESC);


--
-- Name: idx_food_loyalty_ledger_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_loyalty_ledger_account ON public.food_loyalty_ledger USING btree (account_id, created_at DESC);


--
-- Name: idx_food_menu_categories_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_menu_categories_restaurant ON public.food_menu_categories USING btree (restaurant_id, sort_order);


--
-- Name: idx_food_menu_items_brand_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_food_menu_items_brand_source ON public.food_menu_items USING btree (restaurant_id, brand_source_item_id) WHERE (brand_source_item_id IS NOT NULL);


--
-- Name: idx_food_menu_items_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_menu_items_category ON public.food_menu_items USING btree (category_id, sort_order);


--
-- Name: idx_food_menu_items_owner_state; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_menu_items_owner_state ON public.food_menu_items USING btree (restaurant_id, archived_at, publication_status, category_id, sort_order);


--
-- Name: idx_food_menu_items_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_menu_items_restaurant ON public.food_menu_items USING btree (restaurant_id, is_available, sort_order);


--
-- Name: idx_food_menu_items_tax_policy; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_menu_items_tax_policy ON public.food_menu_items USING btree (restaurant_id, tax_exempt, tax_rate_bps);


--
-- Name: idx_food_modifier_groups_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_modifier_groups_item ON public.food_modifier_groups USING btree (menu_item_id, sort_order);


--
-- Name: idx_food_modifiers_group; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_modifiers_group ON public.food_modifiers USING btree (modifier_group_id, sort_order);


--
-- Name: idx_food_order_item_modifiers_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_order_item_modifiers_item ON public.food_order_item_modifiers USING btree (order_item_id);


--
-- Name: idx_food_order_items_kitchen_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_order_items_kitchen_status ON public.food_order_items USING btree (order_id, kitchen_status, station_label);


--
-- Name: idx_food_order_items_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_order_items_order ON public.food_order_items USING btree (order_id);


--
-- Name: idx_food_order_items_order_course; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_order_items_order_course ON public.food_order_items USING btree (order_id, course_number, id);


--
-- Name: idx_food_order_items_order_seat; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_order_items_order_seat ON public.food_order_items USING btree (order_id, seat_number, id);


--
-- Name: idx_food_order_quotes_customer_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_order_quotes_customer_created ON public.food_order_quotes USING btree (customer_id, created_at DESC) WHERE (customer_id IS NOT NULL);


--
-- Name: idx_food_order_quotes_open_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_order_quotes_open_expiry ON public.food_order_quotes USING btree (expires_at) WHERE ((status)::text = ANY ((ARRAY['active'::character varying, 'payment_started'::character varying])::text[]));


--
-- Name: idx_food_order_quotes_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_order_quotes_restaurant_created ON public.food_order_quotes USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_food_orders_bonus_tender_sweep; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_bonus_tender_sweep ON public.food_orders USING btree (created_at) WHERE ((bonus_paid_minor IS NOT NULL) AND (bonus_paid_minor > 0));


--
-- Name: idx_food_orders_business_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_business_customer ON public.food_orders USING btree (business_id, customer_id, created_at DESC) WHERE (customer_id IS NOT NULL);


--
-- Name: idx_food_orders_completed_cashback_sweep; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_completed_cashback_sweep ON public.food_orders USING btree (completed_at) WHERE (((status)::text = 'completed'::text) AND (completed_at IS NOT NULL));


--
-- Name: idx_food_orders_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_customer ON public.food_orders USING btree (customer_id, created_at DESC);


--
-- Name: idx_food_orders_customer_client_order_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_food_orders_customer_client_order_id ON public.food_orders USING btree (restaurant_id, customer_id, ((metadata ->> 'clientOrderId'::text))) WHERE ((customer_id IS NOT NULL) AND ((metadata ->> 'clientOrderId'::text) IS NOT NULL) AND ((metadata ->> 'clientOrderId'::text) <> ''::text));


--
-- Name: idx_food_orders_customer_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_customer_created ON public.food_orders USING btree (customer_id, created_at DESC) WHERE (customer_id IS NOT NULL);


--
-- Name: idx_food_orders_guest_client_order_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_food_orders_guest_client_order_id ON public.food_orders USING btree (restaurant_id, ((metadata ->> 'clientOrderId'::text))) WHERE ((customer_id IS NULL) AND ((metadata ->> 'clientOrderId'::text) IS NOT NULL) AND ((metadata ->> 'clientOrderId'::text) <> ''::text));


--
-- Name: idx_food_orders_kitchen_fired; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_kitchen_fired ON public.food_orders USING btree (restaurant_id, kitchen_ticket_fired_at) WHERE (kitchen_ticket_fired_at IS NULL);


--
-- Name: idx_food_orders_kitchen_stage; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_kitchen_stage ON public.food_orders USING btree (restaurant_id, kitchen_stage, created_at DESC);


--
-- Name: idx_food_orders_late_alert_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_late_alert_pending ON public.food_orders USING btree (promised_at) WHERE ((late_alerted_at IS NULL) AND ((status)::text = ANY ((ARRAY['received'::character varying, 'accepted'::character varying, 'preparing'::character varying])::text[])));


--
-- Name: idx_food_orders_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_location ON public.food_orders USING btree (location_id) WHERE (location_id IS NOT NULL);


--
-- Name: idx_food_orders_pos_state; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_pos_state ON public.food_orders USING btree (restaurant_id, pos_ticket_state, created_at DESC);


--
-- Name: idx_food_orders_queue_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_queue_lookup ON public.food_orders USING btree (restaurant_id, created_at, queue_number);


--
-- Name: idx_food_orders_restaurant_client_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_food_orders_restaurant_client_order ON public.food_orders USING btree (restaurant_id, client_order_id) WHERE (client_order_id IS NOT NULL);


--
-- Name: idx_food_orders_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_restaurant_status ON public.food_orders USING btree (restaurant_id, status, created_at);


--
-- Name: idx_food_orders_table_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_orders_table_open ON public.food_orders USING btree (restaurant_id, table_id, status, created_at) WHERE (table_id IS NOT NULL);


--
-- Name: idx_food_restaurant_customer_messages_chat_message; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_customer_messages_chat_message ON public.food_restaurant_customer_messages USING btree (chat_message_id) WHERE (chat_message_id IS NOT NULL);


--
-- Name: idx_food_restaurant_customer_messages_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_customer_messages_conversation ON public.food_restaurant_customer_messages USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_food_restaurant_customer_messages_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_customer_messages_customer ON public.food_restaurant_customer_messages USING btree (customer_user_id, created_at DESC);


--
-- Name: idx_food_restaurant_customer_messages_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_customer_messages_restaurant ON public.food_restaurant_customer_messages USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_food_restaurant_promotions_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_promotions_active ON public.food_restaurant_promotions USING btree (restaurant_id, is_active, valid_from, valid_until);


--
-- Name: idx_food_restaurant_promotions_active_recent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_promotions_active_recent ON public.food_restaurant_promotions USING btree (restaurant_id, created_at DESC) WHERE (is_active = true);


--
-- Name: idx_food_restaurant_promotions_code_upper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_promotions_code_upper ON public.food_restaurant_promotions USING btree (restaurant_id, upper((code)::text));


--
-- Name: idx_food_restaurant_reports_reporter; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_reports_reporter ON public.food_restaurant_reports USING btree (reporter_user_id, created_at DESC);


--
-- Name: idx_food_restaurant_reports_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_reports_restaurant ON public.food_restaurant_reports USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_food_restaurant_reports_support_ticket; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurant_reports_support_ticket ON public.food_restaurant_reports USING btree (support_ticket_id) WHERE (support_ticket_id IS NOT NULL);


--
-- Name: idx_food_restaurants_brand; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_brand ON public.food_restaurants USING btree (brand_id);


--
-- Name: idx_food_restaurants_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_business ON public.food_restaurants USING btree (business_id);


--
-- Name: idx_food_restaurants_cuisine; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_cuisine ON public.food_restaurants USING gin (cuisine_tags);


--
-- Name: idx_food_restaurants_dietary_tags; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_dietary_tags ON public.food_restaurants USING gin (dietary_tags);


--
-- Name: idx_food_restaurants_discovery_rating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_discovery_rating ON public.food_restaurants USING btree (status, avg_rating DESC, rating_count DESC, created_at DESC);


--
-- Name: idx_food_restaurants_discovery_visibility; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_discovery_visibility ON public.food_restaurants USING btree (discovery_status, status, is_accepting_orders_now, is_featured, featured_rank);


--
-- Name: idx_food_restaurants_featured; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_featured ON public.food_restaurants USING btree (is_featured, featured_rank, avg_rating DESC, rating_count DESC) WHERE (((discovery_status)::text = 'visible'::text) AND ((status)::text = 'active'::text));


--
-- Name: idx_food_restaurants_featured_until; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_featured_until ON public.food_restaurants USING btree (is_featured, featured_until);


--
-- Name: idx_food_restaurants_geo; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_geo ON public.food_restaurants USING btree (latitude, longitude);


--
-- Name: idx_food_restaurants_hidden_by_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_hidden_by_admin ON public.food_restaurants USING btree (is_hidden_by_admin) WHERE (is_hidden_by_admin = true);


--
-- Name: idx_food_restaurants_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_owner ON public.food_restaurants USING btree (owner_user_id);


--
-- Name: idx_food_restaurants_popularity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_popularity ON public.food_restaurants USING btree (order_count DESC, last_ordered_at DESC, avg_rating DESC) WHERE (((discovery_status)::text = 'visible'::text) AND ((status)::text = 'active'::text));


--
-- Name: idx_food_restaurants_price_level; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_price_level ON public.food_restaurants USING btree (price_level);


--
-- Name: idx_food_restaurants_status_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_restaurants_status_country ON public.food_restaurants USING btree (status, address_country);


--
-- Name: idx_food_reviews_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_reviews_customer ON public.food_reviews USING btree (customer_id, created_at DESC) WHERE (customer_id IS NOT NULL);


--
-- Name: idx_food_reviews_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_reviews_restaurant_created ON public.food_reviews USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_food_wallet_holds_account_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_holds_account_status ON public.food_customer_wallet_holds USING btree (account_id, status, expires_at);


--
-- Name: idx_food_wallet_holds_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_holds_restaurant_created ON public.food_customer_wallet_holds USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_food_wallet_load_proofs_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_load_proofs_owner ON public.food_wallet_load_proofs USING btree (customer_id, restaurant_id, created_at DESC);


--
-- Name: idx_food_wallet_load_requests_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_load_requests_customer ON public.food_customer_wallet_load_requests USING btree (customer_id, created_at DESC);


--
-- Name: idx_food_wallet_load_requests_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_food_wallet_load_requests_idempotency ON public.food_customer_wallet_load_requests USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_food_wallet_load_requests_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_load_requests_restaurant_status ON public.food_customer_wallet_load_requests USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_food_wallet_payment_sessions_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_payment_sessions_customer ON public.food_wallet_payment_sessions USING btree (customer_id, created_at DESC);


--
-- Name: idx_food_wallet_payment_sessions_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_payment_sessions_restaurant_status ON public.food_wallet_payment_sessions USING btree (restaurant_id, status, expires_at DESC);


--
-- Name: idx_food_wallet_transfers_recipient; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_transfers_recipient ON public.food_customer_wallet_transfers USING btree (recipient_customer_id, created_at DESC);


--
-- Name: idx_food_wallet_transfers_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_transfers_restaurant ON public.food_customer_wallet_transfers USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_food_wallet_transfers_sender; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_food_wallet_transfers_sender ON public.food_customer_wallet_transfers USING btree (sender_customer_id, created_at DESC);


--
-- Name: idx_franchise_access_removals_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_access_removals_application ON public.franchise_access_removals USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_action_evidence_action; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_action_evidence_action ON public.franchise_action_evidence USING btree (action_id, created_at DESC);


--
-- Name: idx_franchise_activity_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_activity_application ON public.franchise_activity_log USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_agreements_currency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_agreements_currency ON public.franchise_agreements USING btree (currency);


--
-- Name: idx_franchise_announcements_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_announcements_application ON public.franchise_announcements USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_applications_acceptance; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_applications_acceptance ON public.franchise_applications USING btree (acceptance_status);


--
-- Name: idx_franchise_applications_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_applications_business ON public.franchise_applications USING btree (linked_business_id);


--
-- Name: idx_franchise_applications_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_applications_country ON public.franchise_applications USING btree (desired_country, desired_region);


--
-- Name: idx_franchise_applications_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_applications_owner ON public.franchise_applications USING btree (owner_user_id);


--
-- Name: idx_franchise_applications_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_applications_status ON public.franchise_applications USING btree (status, submitted_at DESC);


--
-- Name: idx_franchise_brand_assets_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_brand_assets_application ON public.franchise_brand_assets USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_candidate_locations_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_candidate_locations_application ON public.franchise_candidate_locations USING btree (application_id, status, created_at DESC);


--
-- Name: idx_franchise_capacity_targets_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_capacity_targets_application ON public.franchise_capacity_targets USING btree (application_id, area_id);


--
-- Name: idx_franchise_checklist_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_checklist_application ON public.franchise_application_checklist_items USING btree (application_id, sort_order, id);


--
-- Name: idx_franchise_contact_directory_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_contact_directory_application ON public.franchise_contact_directory USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_corrective_actions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_corrective_actions_status ON public.franchise_corrective_actions USING btree (application_id, status);


--
-- Name: idx_franchise_corrective_actions_ticket; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_corrective_actions_ticket ON public.franchise_corrective_actions USING btree (application_id, ticket_id, created_at DESC);


--
-- Name: idx_franchise_documents_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_documents_application ON public.franchise_application_documents USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_escalations_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_escalations_application ON public.franchise_ticket_escalations USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_escalations_ticket; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_escalations_ticket ON public.franchise_ticket_escalations USING btree (ticket_id, created_at DESC);


--
-- Name: idx_franchise_expansion_notes_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_expansion_notes_application ON public.franchise_expansion_notes USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_followup_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_followup_application ON public.franchise_followup_messages USING btree (application_id, created_at);


--
-- Name: idx_franchise_handoff_transfers_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_handoff_transfers_application ON public.franchise_handoff_transfers USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_handoff_transfers_handoff; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_handoff_transfers_handoff ON public.franchise_handoff_transfers USING btree (handoff_id, created_at DESC);


--
-- Name: idx_franchise_handoffs_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_handoffs_application ON public.franchise_handoffs USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_handoffs_incoming; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_handoffs_incoming ON public.franchise_handoffs USING btree (incoming_operator_id, status, created_at DESC);


--
-- Name: idx_franchise_handoffs_outgoing; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_handoffs_outgoing ON public.franchise_handoffs USING btree (outgoing_operator_id, status, created_at DESC);


--
-- Name: idx_franchise_interview_slots_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_interview_slots_application ON public.franchise_interview_slots USING btree (application_id, starts_at);


--
-- Name: idx_franchise_launch_plan_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_launch_plan_application ON public.franchise_launch_plan_steps USING btree (application_id, sort_order, id);


--
-- Name: idx_franchise_location_agreements_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_location_agreements_agreement ON public.franchise_location_agreements USING btree (agreement_id);


--
-- Name: idx_franchise_location_managers_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_location_managers_application ON public.franchise_location_managers USING btree (application_id, location_id);


--
-- Name: idx_franchise_location_milestones_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_location_milestones_application ON public.franchise_location_milestones USING btree (application_id, id);


--
-- Name: idx_franchise_location_milestones_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_location_milestones_location ON public.franchise_location_milestones USING btree (location_id, sort_order, id);


--
-- Name: idx_franchise_location_services_catalogue_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_franchise_location_services_catalogue_unique ON public.franchise_location_services USING btree (location_id, service_id) WHERE (service_id IS NOT NULL);


--
-- Name: idx_franchise_location_services_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_location_services_location ON public.franchise_location_services USING btree (location_id, id);


--
-- Name: idx_franchise_location_services_named_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_franchise_location_services_named_unique ON public.franchise_location_services USING btree (location_id, service_name) WHERE (service_id IS NULL);


--
-- Name: idx_franchise_locations_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_locations_application ON public.franchise_locations USING btree (application_id, id);


--
-- Name: idx_franchise_locations_candidate_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_franchise_locations_candidate_unique ON public.franchise_locations USING btree (candidate_location_id) WHERE (candidate_location_id IS NOT NULL);


--
-- Name: idx_franchise_notes_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_notes_application ON public.franchise_application_notes USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_opening_confirmations_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_opening_confirmations_application ON public.franchise_opening_confirmations USING btree (application_id, id);


--
-- Name: idx_franchise_opening_team_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_opening_team_application ON public.franchise_opening_team_members USING btree (application_id, id);


--
-- Name: idx_franchise_opening_team_location_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_franchise_opening_team_location_unique ON public.franchise_opening_team_members USING btree (application_id, location_id, helper_user_id) WHERE (location_id IS NOT NULL);


--
-- Name: idx_franchise_opening_team_territory_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_franchise_opening_team_territory_unique ON public.franchise_opening_team_members USING btree (application_id, helper_user_id) WHERE (location_id IS NULL);


--
-- Name: idx_franchise_ops_slots_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_ops_slots_application ON public.franchise_ops_appointment_slots USING btree (application_id, starts_at);


--
-- Name: idx_franchise_ops_slots_booked; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_ops_slots_booked ON public.franchise_ops_appointment_slots USING btree (booked_by, status);


--
-- Name: idx_franchise_readiness_reviews_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_readiness_reviews_application ON public.franchise_readiness_reviews USING btree (application_id, created_at DESC, id DESC);


--
-- Name: idx_franchise_remediations_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_remediations_owner ON public.franchise_remediations USING btree (owner_user_id, due_date);


--
-- Name: idx_franchise_responsibility_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_responsibility_application ON public.franchise_responsibility_items USING btree (application_id, sort_order, id);


--
-- Name: idx_franchise_standard_acks_standard; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_standard_acks_standard ON public.franchise_standard_acknowledgments USING btree (standard_id, version);


--
-- Name: idx_franchise_standard_acks_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_standard_acks_user ON public.franchise_standard_acknowledgments USING btree (user_id);


--
-- Name: idx_franchise_standard_reminders_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_standard_reminders_user ON public.franchise_standard_reminders USING btree (user_id, reminded_at DESC);


--
-- Name: idx_franchise_standards_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_standards_application ON public.franchise_standards USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_standards_guide; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_standards_guide ON public.franchise_standards USING btree (guide_id);


--
-- Name: idx_franchise_territory_areas_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_territory_areas_application ON public.franchise_territory_areas USING btree (application_id, sort_order, id);


--
-- Name: idx_franchise_territory_invitations_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_territory_invitations_application ON public.franchise_territory_invitations USING btree (application_id, status);


--
-- Name: idx_franchise_training_assignments_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_training_assignments_application ON public.franchise_training_assignments USING btree (application_id, status);


--
-- Name: idx_franchise_training_assignments_assignee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_training_assignments_assignee ON public.franchise_training_assignments USING btree (assignee_user_id, status);


--
-- Name: idx_franchise_training_escalations_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_training_escalations_application ON public.franchise_training_escalations USING btree (application_id, created_at DESC);


--
-- Name: idx_franchise_training_escalations_assignment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_franchise_training_escalations_assignment ON public.franchise_training_escalations USING btree (assignment_id, status);


--
-- Name: idx_fraud_cases_status_severity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fraud_cases_status_severity ON public.fraud_cases USING btree (status, severity);


--
-- Name: idx_fraud_cases_subject; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fraud_cases_subject ON public.fraud_cases USING btree (subject_type, subject_id);


--
-- Name: idx_fresh_auth_user_ts; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fresh_auth_user_ts ON public.logistics_fresh_auth_events USING btree (user_id, completed_at DESC);


--
-- Name: idx_fresh_auth_user_unconsumed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_fresh_auth_user_unconsumed ON public.logistics_fresh_auth_events USING btree (user_id, purpose, completed_at DESC) WHERE (consumed_at IS NULL);


--
-- Name: idx_geofence_obs_delivery; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_geofence_obs_delivery ON public.delivery_geofence_observations USING btree (delivery_job_id, observed_at DESC);


--
-- Name: idx_glossaries_owner_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_glossaries_owner_user_id ON public.glossaries USING btree (owner_user_id, created_at DESC);


--
-- Name: idx_glossary_terms_glossary_pair; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_glossary_terms_glossary_pair ON public.glossary_terms USING btree (glossary_id, locale_pair);


--
-- Name: idx_glossary_terms_unique_source_pair; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_glossary_terms_unique_source_pair ON public.glossary_terms USING btree (glossary_id, locale_pair, source_term);


--
-- Name: idx_goals_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_goals_user ON public.goals USING btree (user_id, is_completed);


--
-- Name: idx_growth_financing_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_growth_financing_user_created ON public.growth_financing_prequalifications USING btree (user_id, created_at DESC);


--
-- Name: idx_growth_grants_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_growth_grants_active ON public.growth_grants USING btree (is_active, sort_order);


--
-- Name: idx_growth_programs_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_growth_programs_active ON public.growth_programs USING btree (is_active, sort_order);


--
-- Name: idx_gs_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_gs_category ON public.guide_submissions USING btree (category);


--
-- Name: idx_gs_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_gs_status ON public.guide_submissions USING btree (status);


--
-- Name: idx_gs_submitted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_gs_submitted ON public.guide_submissions USING btree (submitted_at DESC);


--
-- Name: idx_gs_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_gs_user_id ON public.guide_submissions USING btree (user_id);


--
-- Name: idx_guest_chat_activity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_activity ON public.guest_profile_chat_inbound USING btree (last_activity_at DESC) WHERE ((session_status)::text = ANY ((ARRAY['ai_support_active'::character varying, 'helper_assigned'::character varying])::text[]));


--
-- Name: idx_guest_chat_claimed_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_claimed_conversation ON public.guest_profile_chat_inbound USING btree (claimed_conversation_id) WHERE (claimed_conversation_id IS NOT NULL);


--
-- Name: idx_guest_chat_claimed_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_claimed_user ON public.guest_profile_chat_inbound USING btree (claimed_user_id, claimed_at DESC) WHERE (claimed_user_id IS NOT NULL);


--
-- Name: idx_guest_chat_deadline; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_deadline ON public.guest_profile_chat_inbound USING btree (helper_response_deadline) WHERE (((session_status)::text = 'waiting_for_helper'::text) AND (helper_response_deadline IS NOT NULL));


--
-- Name: idx_guest_chat_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_helper ON public.guest_profile_chat_inbound USING btree (helper_id) WHERE (helper_id IS NOT NULL);


--
-- Name: idx_guest_chat_intakes_provider; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_intakes_provider ON public.guest_profile_chat_intakes USING btree (helper_id, business_id, status, created_at DESC);


--
-- Name: idx_guest_chat_intakes_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_intakes_session ON public.guest_profile_chat_intakes USING btree (session_id, created_at DESC);


--
-- Name: idx_guest_chat_messages_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_messages_session ON public.guest_profile_chat_messages USING btree (session_id, created_at DESC);


--
-- Name: idx_guest_chat_messages_session_time; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_messages_session_time ON public.guest_profile_chat_messages USING btree (session_id, created_at) WHERE ((sender_type)::text <> 'guest'::text);


--
-- Name: idx_guest_chat_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_chat_status ON public.guest_profile_chat_inbound USING btree (session_status) WHERE ((session_status)::text = ANY ((ARRAY['waiting_for_helper'::character varying, 'ai_fallback_pending'::character varying, 'ai_support_active'::character varying])::text[]));


--
-- Name: idx_guest_inbound_helper_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_inbound_helper_created ON public.guest_profile_chat_inbound USING btree (helper_id, created_at DESC);


--
-- Name: idx_guest_profile_chat_guest_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_profile_chat_guest_token ON public.guest_profile_chat_inbound USING btree (guest_access_token_hash) WHERE (guest_access_token_hash IS NOT NULL);


--
-- Name: idx_guest_profile_chat_history_access; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_profile_chat_history_access ON public.guest_profile_chat_inbound USING btree (helper_id, business_id, lower((guest_email)::text), guest_history_access_code_expires_at) WHERE (guest_history_access_code_hash IS NOT NULL);


--
-- Name: idx_guest_profile_chat_unread_cursor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_profile_chat_unread_cursor ON public.guest_profile_chat_messages USING btree (session_id, id) WHERE ((sender_type)::text = 'guest'::text);


--
-- Name: idx_guest_profile_chat_verifications_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_guest_profile_chat_verifications_lookup ON public.guest_profile_chat_verifications USING btree (session_id, email, created_at DESC);


--
-- Name: idx_gve_guide_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_gve_guide_id ON public.guide_view_events USING btree (guide_id);


--
-- Name: idx_gve_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_gve_user ON public.guide_view_events USING btree (user_id) WHERE (user_id IS NOT NULL);


--
-- Name: idx_gve_viewed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_gve_viewed ON public.guide_view_events USING btree (viewed_at DESC);


--
-- Name: idx_hao_helper_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_hao_helper_date ON public.helper_availability_overrides USING btree (helper_id, override_date);


--
-- Name: idx_helper_availability_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_availability_helper ON public.helper_availability USING btree (helper_id) WHERE (is_active = true);


--
-- Name: idx_helper_availability_unique_slot; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_helper_availability_unique_slot ON public.helper_availability USING btree (helper_id, day_of_week, start_time, end_time);


--
-- Name: idx_helper_business_records_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_business_records_business ON public.helper_business_records USING btree (business_id) WHERE (revoked_at IS NULL);


--
-- Name: idx_helper_cancellation_stats_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_cancellation_stats_helper_id ON public.helper_cancellation_stats USING btree (assigned_helper_id);


--
-- Name: idx_helper_credential_removals_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_credential_removals_helper ON public.helper_credential_removals USING btree (helper_id);


--
-- Name: idx_helper_credential_removals_removed_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_credential_removals_removed_at ON public.helper_credential_removals USING btree (removed_at DESC);


--
-- Name: idx_helper_credential_removals_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_credential_removals_type ON public.helper_credential_removals USING btree (credential_type);


--
-- Name: idx_helper_faqs_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_faqs_user ON public.helper_faqs USING btree (user_id);


--
-- Name: idx_helper_gallery_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_gallery_user ON public.helper_gallery USING btree (user_id);


--
-- Name: idx_helper_monitoring_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_monitoring_active ON public.helper_chat_monitoring USING btree (helper_id) WHERE (is_monitoring = true);


--
-- Name: idx_helper_payment_policy_history_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_payment_policy_history_helper ON public.helper_payment_policy_history USING btree (helper_id, created_at DESC);


--
-- Name: idx_helper_policies_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_policies_helper_id ON public.helper_cancellation_policies USING btree (helper_id);


--
-- Name: idx_helper_policies_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_policies_user ON public.helper_policies USING btree (user_id);


--
-- Name: idx_helper_products_available; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_products_available ON public.helper_products USING btree (helper_id, is_available);


--
-- Name: idx_helper_products_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_products_category ON public.helper_products USING btree (category);


--
-- Name: idx_helper_products_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_products_helper ON public.helper_products USING btree (helper_id);


--
-- Name: idx_helper_profiles_availability; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_availability ON public.helper_profiles USING btree (is_available_now) WHERE (is_available_now = true);


--
-- Name: idx_helper_profiles_available_now_stale; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_available_now_stale ON public.helper_profiles USING btree (is_available_now, is_available_now_updated_at) WHERE (is_available_now = true);


--
-- Name: idx_helper_profiles_bgc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_bgc ON public.helper_profiles USING btree (is_background_checked);


--
-- Name: idx_helper_profiles_coords; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_coords ON public.helper_profiles USING btree (service_lat, service_lng) WHERE ((service_lat IS NOT NULL) AND (service_lng IS NOT NULL));


--
-- Name: idx_helper_profiles_cover_image_url; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_cover_image_url ON public.helper_profiles USING btree (cover_image_url) WHERE (cover_image_url IS NOT NULL);


--
-- Name: idx_helper_profiles_hidden_by_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_hidden_by_admin ON public.helper_profiles USING btree (is_hidden_by_admin) WHERE (is_hidden_by_admin = true);


--
-- Name: idx_helper_profiles_is_available_now; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_is_available_now ON public.helper_profiles USING btree (is_available_now) WHERE (is_available_now = true);


--
-- Name: idx_helper_profiles_is_listed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_is_listed ON public.helper_profiles USING btree (user_id) WHERE (is_listed = true);


--
-- Name: idx_helper_profiles_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_location ON public.helper_profiles USING gist (service_location);


--
-- Name: idx_helper_profiles_market; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_market ON public.helper_profiles USING btree (market_id);


--
-- Name: idx_helper_profiles_primary_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_primary_business ON public.helper_profiles USING btree (primary_business_id);


--
-- Name: idx_helper_profiles_privacy_settings; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_privacy_settings ON public.helper_profiles USING btree (user_id, allow_booking, allow_scheduling, allow_live_chat);


--
-- Name: idx_helper_profiles_profile_slug; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_profile_slug ON public.helper_profiles USING btree (profile_slug) WHERE (profile_slug IS NOT NULL);


--
-- Name: idx_helper_profiles_rating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_rating ON public.helper_profiles USING btree (avg_rating DESC);


--
-- Name: idx_helper_profiles_rating_availability; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_rating_availability ON public.helper_profiles USING btree (avg_rating DESC, is_available_now);


--
-- Name: idx_helper_profiles_tier; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_tier ON public.helper_profiles USING btree (tier);


--
-- Name: idx_helper_profiles_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_user ON public.helper_profiles USING btree (user_id);


--
-- Name: idx_helper_profiles_visible_sections; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_profiles_visible_sections ON public.helper_profiles USING btree (user_id) WHERE (show_services OR show_faqs OR show_policies OR show_gallery OR show_hours);


--
-- Name: idx_helper_quotes_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_helper_quotes_client_request ON public.helper_quotes USING btree (helper_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: idx_helper_quotes_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_quotes_helper_id ON public.helper_quotes USING btree (helper_id);


--
-- Name: idx_helper_quotes_job_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_quotes_job_id ON public.helper_quotes USING btree (job_id);


--
-- Name: idx_helper_quotes_response_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_quotes_response_request ON public.helper_quotes USING btree (response_client_request_id) WHERE (response_client_request_id IS NOT NULL);


--
-- Name: idx_helper_quotes_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_helper_quotes_token ON public.helper_quotes USING btree (token) WHERE (token IS NOT NULL);


--
-- Name: idx_helper_rebook_invites_pair; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_rebook_invites_pair ON public.helper_rebook_invites USING btree (helper_id, customer_id, sent_at DESC);


--
-- Name: idx_helper_services_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_services_user ON public.helper_services USING btree (user_id);


--
-- Name: idx_helper_skill_endorsements_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_skill_endorsements_helper ON public.helper_skill_endorsements USING btree (helper_id, helper_skill_id);


--
-- Name: idx_helper_skills_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_skills_category ON public.helper_skills USING btree (category_id);


--
-- Name: idx_helper_skills_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_helper_skills_user ON public.helper_skills USING btree (user_id);


--
-- Name: idx_hjwm_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_hjwm_job ON public.helper_job_work_materials USING btree (job_id, created_at);


--
-- Name: idx_home_tasks_home_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_home_tasks_home_id ON public.home_tasks USING btree (home_id) WHERE (home_id IS NOT NULL);


--
-- Name: idx_home_tasks_recurring; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_home_tasks_recurring ON public.home_tasks USING btree (user_id, section, is_recurring) WHERE (is_recurring = true);


--
-- Name: idx_home_tasks_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_home_tasks_user ON public.home_tasks USING btree (user_id, is_completed, due_date);


--
-- Name: idx_home_tasks_vehicle_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_home_tasks_vehicle_id ON public.home_tasks USING btree (vehicle_id) WHERE (vehicle_id IS NOT NULL);


--
-- Name: idx_household_contacts_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_contacts_owner ON public.household_contacts USING btree (owner_id, created_at DESC);


--
-- Name: idx_household_delegation_activity_delegation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_delegation_activity_delegation ON public.household_delegation_activity USING btree (delegation_id, created_at DESC);


--
-- Name: idx_household_delegations_delegate; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_delegations_delegate ON public.household_delegations USING btree (delegate_user_id, created_at DESC);


--
-- Name: idx_household_delegations_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_delegations_email ON public.household_delegations USING btree (lower((delegate_email)::text), created_at DESC);


--
-- Name: idx_household_delegations_invite_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_household_delegations_invite_token ON public.household_delegations USING btree (invite_token);


--
-- Name: idx_household_delegations_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_delegations_owner ON public.household_delegations USING btree (owner_id, created_at DESC);


--
-- Name: idx_household_documents_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_documents_owner ON public.household_documents USING btree (owner_id, created_at DESC);


--
-- Name: idx_household_spending_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_spending_owner ON public.household_spending_approvals USING btree (owner_id, created_at DESC);


--
-- Name: idx_household_spending_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_spending_pending ON public.household_spending_approvals USING btree (delegation_id, status, created_at DESC);


--
-- Name: idx_household_spending_requester; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_spending_requester ON public.household_spending_approvals USING btree (requested_by, created_at DESC);


--
-- Name: idx_household_tasks_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_tasks_owner ON public.household_tasks USING btree (owner_id, status, due_date);


--
-- Name: idx_household_tasks_vehicle_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_tasks_vehicle_id ON public.household_tasks USING btree (vehicle_id) WHERE (vehicle_id IS NOT NULL);


--
-- Name: idx_household_templates_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_templates_owner ON public.household_templates USING btree (owner_id, created_at DESC);


--
-- Name: idx_household_visit_preps_delegate; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_visit_preps_delegate ON public.household_visit_preps USING btree (assigned_delegate_user_id, created_at DESC);


--
-- Name: idx_household_visit_preps_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_household_visit_preps_owner ON public.household_visit_preps USING btree (owner_id, created_at DESC);


--
-- Name: idx_hq_conversation_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_hq_conversation_id ON public.helper_quotes USING btree (conversation_id) WHERE (conversation_id IS NOT NULL);


--
-- Name: idx_hq_guest_session_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_hq_guest_session_id ON public.helper_quotes USING btree (guest_session_id) WHERE (guest_session_id IS NOT NULL);


--
-- Name: idx_idempotency_user_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_idempotency_user_key ON public.invoice_idempotency_log USING btree (user_id, idempotency_key, created_at DESC);


--
-- Name: idx_impersonation_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_impersonation_admin ON public.user_impersonation_log USING btree (admin_id);


--
-- Name: idx_impersonation_exchange_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_impersonation_exchange_code ON public.user_impersonation_log USING btree (exchange_code_hash) WHERE (exchange_code_hash IS NOT NULL);


--
-- Name: idx_impersonation_jti; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_impersonation_jti ON public.user_impersonation_log USING btree (token_jti);


--
-- Name: idx_impersonation_started; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_impersonation_started ON public.user_impersonation_log USING btree (started_at DESC);


--
-- Name: idx_impersonation_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_impersonation_target ON public.user_impersonation_log USING btree (target_user_id);


--
-- Name: idx_incident_log_acknowledged; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_incident_log_acknowledged ON public.incident_log USING btree (acknowledged_at, last_seen_at DESC) WHERE (resolved_at IS NULL);


--
-- Name: idx_incident_log_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_incident_log_created_at ON public.incident_log USING btree (created_at DESC);


--
-- Name: idx_incident_log_last_seen; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_incident_log_last_seen ON public.incident_log USING btree (last_seen_at DESC);


--
-- Name: idx_incident_log_notification_cooldown; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_incident_log_notification_cooldown ON public.incident_log USING btree (last_notified_at, resolved_at) WHERE (resolved_at IS NULL);


--
-- Name: idx_incident_log_open_dedupe; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_incident_log_open_dedupe ON public.incident_log USING btree (dedupe_key) WHERE ((resolved_at IS NULL) AND (dedupe_key IS NOT NULL));


--
-- Name: idx_incident_log_resolved; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_incident_log_resolved ON public.incident_log USING btree (resolved_at) WHERE (resolved_at IS NULL);


--
-- Name: idx_incident_log_severity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_incident_log_severity ON public.incident_log USING btree (severity, created_at DESC);


--
-- Name: idx_incident_log_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_incident_log_type ON public.incident_log USING btree (type, created_at DESC);


--
-- Name: idx_incident_notes_incident; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_incident_notes_incident ON public.incident_notes USING btree (incident_id, created_at DESC);


--
-- Name: idx_instant_payouts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_instant_payouts_status ON public.instant_payouts USING btree (status);


--
-- Name: idx_instant_payouts_stripe_payout; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_instant_payouts_stripe_payout ON public.instant_payouts USING btree (stripe_payout_id);


--
-- Name: idx_instant_payouts_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_instant_payouts_user ON public.instant_payouts USING btree (user_id);


--
-- Name: idx_intro_requests_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_intro_requests_customer ON public.intro_requests USING btree (customer_id);


--
-- Name: idx_intro_requests_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_intro_requests_helper ON public.intro_requests USING btree (helper_id);


--
-- Name: idx_intro_requests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_intro_requests_status ON public.intro_requests USING btree (status);


--
-- Name: idx_inv_alloc_buyer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inv_alloc_buyer ON public.inventory_allocations USING btree (buyer_user_id);


--
-- Name: idx_inv_alloc_pooled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inv_alloc_pooled ON public.inventory_allocations USING btree (pooled_order_id);


--
-- Name: idx_inv_alloc_receipt; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inv_alloc_receipt ON public.inventory_allocations USING btree (inventory_receipt_id);


--
-- Name: idx_inv_alloc_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inv_alloc_status ON public.inventory_allocations USING btree (status);


--
-- Name: idx_inv_receipts_po; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inv_receipts_po ON public.inventory_receipts USING btree (purchase_order_id);


--
-- Name: idx_inv_receipts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inv_receipts_status ON public.inventory_receipts USING btree (status);


--
-- Name: idx_inv_receipts_warehouse; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inv_receipts_warehouse ON public.inventory_receipts USING btree (warehouse_id);


--
-- Name: idx_inventory_items_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inventory_items_location ON public.restaurant_inventory_items USING btree (location_id) WHERE (location_id IS NOT NULL);


--
-- Name: idx_inventory_order_reservations_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inventory_order_reservations_expiry ON public.restaurant_inventory_order_reservations USING btree (expires_at) WHERE (((status)::text = 'reserved'::text) AND (expires_at IS NOT NULL));


--
-- Name: idx_inventory_order_reservations_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inventory_order_reservations_order ON public.restaurant_inventory_order_reservations USING btree (restaurant_id, food_order_id, status);


--
-- Name: idx_inventory_order_reservations_stock; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_inventory_order_reservations_stock ON public.restaurant_inventory_order_reservations USING btree (restaurant_id, inventory_item_id, status);


--
-- Name: idx_invest_agreement_versions_opportunity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_agreement_versions_opportunity ON public.investment_agreement_versions USING btree (opportunity_id, version_number DESC);


--
-- Name: idx_invest_amendments_opportunity_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_amendments_opportunity_status ON public.investment_amendments USING btree (opportunity_id, status, created_at DESC);


--
-- Name: idx_invest_applications_opportunity_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_applications_opportunity_status ON public.investment_participation_applications USING btree (opportunity_id, status, created_at DESC);


--
-- Name: idx_invest_closing_approvals_opportunity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_closing_approvals_opportunity ON public.investment_closing_approvals USING btree (opportunity_id, stage);


--
-- Name: idx_invest_commitment_lots_lot; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_commitment_lots_lot ON public.investment_commitment_lots USING btree (lot_id, status);


--
-- Name: idx_invest_commitments_opportunity_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_commitments_opportunity_status ON public.investment_commitments USING btree (opportunity_id, status, created_at DESC);


--
-- Name: idx_invest_commitments_user_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_commitments_user_status ON public.investment_commitments USING btree (user_id, status, created_at DESC);


--
-- Name: idx_invest_distributions_opportunity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_distributions_opportunity ON public.investment_distributions USING btree (opportunity_id, status, created_at DESC);


--
-- Name: idx_invest_distributions_user_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_distributions_user_status ON public.investment_distributions USING btree (user_id, status, created_at DESC);


--
-- Name: idx_invest_documents_opportunity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_documents_opportunity ON public.investment_documents USING btree (opportunity_id, visibility, created_at DESC);


--
-- Name: idx_invest_ledger_commitment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_ledger_commitment ON public.investment_ledger_entries USING btree (commitment_id, created_at);


--
-- Name: idx_invest_ledger_opportunity_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_ledger_opportunity_category ON public.investment_ledger_entries USING btree (opportunity_id, category, created_at);


--
-- Name: idx_invest_ledger_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_ledger_user ON public.investment_ledger_entries USING btree (user_id, created_at DESC);


--
-- Name: idx_invest_opportunities_business_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_opportunities_business_status ON public.investment_opportunities USING btree (business_id, status, created_at DESC);


--
-- Name: idx_invest_opportunities_status_deadline; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_opportunities_status_deadline ON public.investment_opportunities USING btree (status, deadline_at);


--
-- Name: idx_invest_positions_opportunity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_positions_opportunity ON public.investment_positions USING btree (opportunity_id, status);


--
-- Name: idx_invest_positions_user_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_positions_user_status ON public.investment_positions USING btree (user_id, status, acquired_at DESC);


--
-- Name: idx_invest_proceeds_opportunity_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_proceeds_opportunity_status ON public.investment_proceeds USING btree (opportunity_id, status);


--
-- Name: idx_invest_questions_opportunity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_questions_opportunity ON public.investment_opportunity_questions USING btree (opportunity_id, status, created_at DESC);


--
-- Name: idx_invest_settlements_commitment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_settlements_commitment ON public.investment_settlements USING btree (commitment_id, kind);


--
-- Name: idx_invest_settlements_opportunity_kind; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_settlements_opportunity_kind ON public.investment_settlements USING btree (opportunity_id, kind, status, created_at DESC);


--
-- Name: idx_invest_updates_opportunity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invest_updates_opportunity ON public.investment_opportunity_updates USING btree (opportunity_id, status, due_at);


--
-- Name: idx_investigation_grants_approver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_investigation_grants_approver ON public.investigation_access_grants USING btree (approver_admin_id, status);


--
-- Name: idx_investigation_grants_requester; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_investigation_grants_requester ON public.investigation_access_grants USING btree (requester_admin_id, status);


--
-- Name: idx_investigation_grants_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_investigation_grants_scope ON public.investigation_access_grants USING btree (grant_scope, status);


--
-- Name: idx_investor_admissions_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_investor_admissions_user ON public.investor_admissions USING btree (user_id, status);


--
-- Name: idx_investor_invitations_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_investor_invitations_active ON public.investor_invitations USING btree (expires_at) WHERE ((revoked_at IS NULL) AND (consumed_at IS NULL));


--
-- Name: idx_investor_invitations_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_investor_invitations_email ON public.investor_invitations USING btree (email, created_at DESC);


--
-- Name: idx_invite_tokens_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invite_tokens_active ON public.business_invite_tokens USING btree (token, expires_at) WHERE (is_used = false);


--
-- Name: idx_invoice_audit_log_changed_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoice_audit_log_changed_at ON public.invoice_audit_log USING btree (changed_at DESC);


--
-- Name: idx_invoice_audit_log_invoice_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoice_audit_log_invoice_id ON public.invoice_audit_log USING btree (invoice_id);


--
-- Name: idx_invoice_delivery_log_email_sent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoice_delivery_log_email_sent ON public.invoice_delivery_log USING btree (email_sent_at DESC) WHERE (email_sent_at IS NOT NULL);


--
-- Name: idx_invoice_delivery_log_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoice_delivery_log_status ON public.invoice_delivery_log USING btree (delivery_status) WHERE ((delivery_status)::text = 'failed'::text);


--
-- Name: idx_invoices_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoices_booking ON public.tool_rental_invoices USING btree (booking_id);


--
-- Name: idx_invoices_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoices_customer ON public.tool_rental_invoices USING btree (customer_id);


--
-- Name: idx_invoices_idempotency_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoices_idempotency_key ON public.tool_rental_invoices USING btree (idempotency_key);


--
-- Name: idx_invoices_invoice_number; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoices_invoice_number ON public.tool_rental_invoices USING btree (invoice_number);


--
-- Name: idx_invoices_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoices_owner ON public.tool_rental_invoices USING btree (owner_id);


--
-- Name: idx_invoices_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_invoices_status ON public.tool_rental_invoices USING btree (status);


--
-- Name: idx_iv_didit_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_iv_didit_session ON public.identity_verifications USING btree (didit_session_id) WHERE (didit_session_id IS NOT NULL);


--
-- Name: idx_iv_person_public_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_iv_person_public_id ON public.identity_verifications USING btree (person_public_id) WHERE (person_public_id IS NOT NULL);


--
-- Name: idx_iv_provider_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_iv_provider_hash ON public.identity_verifications USING btree (provider_identity_hash) WHERE (provider_identity_hash IS NOT NULL);


--
-- Name: idx_iv_provider_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_iv_provider_status ON public.identity_verifications USING btree (provider, status);


--
-- Name: idx_iv_stripe; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_iv_stripe ON public.identity_verifications USING btree (stripe_verification_session_id);


--
-- Name: idx_iv_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_iv_user ON public.identity_verifications USING btree (user_id);


--
-- Name: idx_job_change_requests_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_change_requests_agreement ON public.job_change_requests USING btree (agreement_id) WHERE (agreement_id IS NOT NULL);


--
-- Name: idx_job_change_requests_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_change_requests_job ON public.job_change_requests USING btree (job_id, created_at DESC);


--
-- Name: idx_job_creation_requests_job_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_creation_requests_job_id ON public.job_creation_requests USING btree (job_id) WHERE (job_id IS NOT NULL);


--
-- Name: idx_job_drafts_client; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_drafts_client ON public.job_drafts USING btree (client_id);


--
-- Name: idx_job_event_outbox_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_event_outbox_due ON public.job_event_outbox USING btree (next_attempt_at, id) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_job_event_outbox_sent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_event_outbox_sent ON public.job_event_outbox USING btree (sent_at) WHERE ((status)::text = ANY ((ARRAY['sent'::character varying, 'failed'::character varying])::text[]));


--
-- Name: idx_job_event_outbox_stale; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_event_outbox_stale ON public.job_event_outbox USING btree (locked_at) WHERE ((status)::text = 'sending'::text);


--
-- Name: idx_job_exceptions_job_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_exceptions_job_created ON public.job_exceptions USING btree (job_id, created_at DESC);


--
-- Name: idx_job_exceptions_routed_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_exceptions_routed_open ON public.job_exceptions USING btree (routed_to, status) WHERE (status = ANY (ARRAY['open'::text, 'acknowledged'::text]));


--
-- Name: idx_job_handbacks_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_handbacks_helper ON public.job_handbacks USING btree (helper_id, created_at DESC);


--
-- Name: idx_job_handbacks_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_handbacks_job ON public.job_handbacks USING btree (job_id, created_at DESC);


--
-- Name: idx_job_kit_definitions_job_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_kit_definitions_job_type ON public.job_kit_definitions USING btree (job_type, sort_order) WHERE (is_active = true);


--
-- Name: idx_job_matches_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_matches_helper ON public.job_matches USING btree (helper_id);


--
-- Name: idx_job_matches_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_matches_job ON public.job_matches USING btree (job_id, match_score DESC);


--
-- Name: idx_job_no_show_reports_job_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_no_show_reports_job_status ON public.job_no_show_reports USING btree (job_id, status);


--
-- Name: idx_job_reschedule_proposals_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_reschedule_proposals_job ON public.job_reschedule_proposals USING btree (job_id, created_at DESC);


--
-- Name: idx_job_revisions_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_revisions_idempotency ON ONLY public.job_revisions USING btree (job_id, actor_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_job_revisions_job_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_revisions_job_created ON ONLY public.job_revisions USING btree (job_id, created_at DESC);


--
-- Name: idx_job_revisions_job_id_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_revisions_job_id_id ON ONLY public.job_revisions USING btree (job_id, id);


--
-- Name: idx_job_tips_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_tips_job ON public.job_tips USING btree (job_id);


--
-- Name: idx_job_user_reports_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_user_reports_created_at ON public.job_user_reports USING btree (created_at DESC);


--
-- Name: idx_job_user_reports_reason; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_user_reports_reason ON public.job_user_reports USING btree (reason);


--
-- Name: idx_job_user_reports_reported_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_user_reports_reported_user ON public.job_user_reports USING btree (reported_user_id);


--
-- Name: idx_job_user_reports_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_job_user_reports_status ON public.job_user_reports USING btree (status);


--
-- Name: idx_jobs_accepted_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_accepted_expiry ON public.jobs USING btree (accepted_at) WHERE (status = 'accepted'::public.job_status);


--
-- Name: idx_jobs_admin_flagged; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_admin_flagged ON public.jobs USING btree (((metadata ->> 'admin_flagged'::text))) WHERE ((metadata ->> 'admin_flagged'::text) = 'true'::text);


--
-- Name: idx_jobs_auto_release; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_auto_release ON public.jobs USING btree (auto_release_at) WHERE ((escrow_status = 'held'::public.escrow_status) AND (status = 'completed'::public.job_status));


--
-- Name: idx_jobs_bonus_tender_sweep; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_bonus_tender_sweep ON public.jobs USING btree (updated_at) WHERE ((bonus_paid_minor IS NOT NULL) AND (bonus_paid_minor > 0));


--
-- Name: idx_jobs_broker; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_broker ON public.jobs USING btree (broker_id);


--
-- Name: idx_jobs_cancelled_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_cancelled_at ON public.jobs USING btree (cancelled_at) WHERE (status = 'cancelled'::public.job_status);


--
-- Name: idx_jobs_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_category ON public.jobs USING btree (category_id);


--
-- Name: idx_jobs_city_trgm; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_city_trgm ON public.jobs USING gin (location_city public.gin_trgm_ops) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['published'::public.job_status, 'matched'::public.job_status])));


--
-- Name: idx_jobs_client; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_client ON public.jobs USING btree (client_id);


--
-- Name: idx_jobs_client_status_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_client_status_created ON public.jobs USING btree (client_id, status, created_at DESC);


--
-- Name: idx_jobs_completed_cashback_sweep; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_completed_cashback_sweep ON public.jobs USING btree (completed_at) WHERE ((status = ANY (ARRAY['completed'::public.job_status, 'closed'::public.job_status])) AND (completed_at IS NOT NULL));


--
-- Name: idx_jobs_completion_requested; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_completion_requested ON public.jobs USING btree (completion_requested_at) WHERE ((status = 'in_progress'::public.job_status) AND (completion_requested_at IS NOT NULL));


--
-- Name: idx_jobs_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_created ON public.jobs USING btree (created_at DESC);


--
-- Name: idx_jobs_currency_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_currency_status ON public.jobs USING btree (currency_code, status, created_at DESC);


--
-- Name: idx_jobs_escrow; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_escrow ON public.jobs USING btree (escrow_status) WHERE (escrow_status = ANY (ARRAY['held'::public.escrow_status, 'disputed'::public.escrow_status]));


--
-- Name: idx_jobs_expires_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_expires_at ON public.jobs USING btree (expires_at) WHERE (status = 'published'::public.job_status);


--
-- Name: idx_jobs_held_for_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_held_for_helper ON public.jobs USING btree (held_for_helper_id) WHERE (held_for_helper_id IS NOT NULL);


--
-- Name: idx_jobs_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_helper ON public.jobs USING btree (assigned_helper_id);


--
-- Name: idx_jobs_helper_payout_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_helper_payout_status ON public.jobs USING btree (assigned_helper_id, payout_status, completed_at DESC) WHERE (assigned_helper_id IS NOT NULL);


--
-- Name: idx_jobs_helper_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_helper_status ON public.jobs USING btree (assigned_helper_id, status) WHERE (assigned_helper_id IS NOT NULL);


--
-- Name: idx_jobs_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_location ON public.jobs USING btree (location_city, location_state) WHERE (location_state IS NOT NULL);


--
-- Name: idx_jobs_location_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_location_country ON public.jobs USING btree (location_country) WHERE (location_country IS NOT NULL);


--
-- Name: idx_jobs_location_country_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_location_country_code ON public.jobs USING btree (location_country_code) WHERE (location_country_code IS NOT NULL);


--
-- Name: idx_jobs_location_point; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_location_point ON public.jobs USING gist (location_point);


--
-- Name: idx_jobs_market; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_market ON public.jobs USING btree (market_id);


--
-- Name: idx_jobs_open_budget_max; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_open_budget_max ON public.jobs USING btree (budget_max_cents DESC NULLS LAST, id DESC) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['published'::public.job_status, 'matched'::public.job_status])));


--
-- Name: idx_jobs_open_budget_min; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_open_budget_min ON public.jobs USING btree (budget_min_cents, id DESC) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['published'::public.job_status, 'matched'::public.job_status])));


--
-- Name: idx_jobs_open_category_feed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_open_category_feed ON public.jobs USING btree (category_name, created_at DESC, id DESC) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['published'::public.job_status, 'matched'::public.job_status])));


--
-- Name: idx_jobs_open_city_fallback; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_open_city_fallback ON public.jobs USING btree (lower((location_city)::text), lower((location_state)::text)) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['published'::public.job_status, 'matched'::public.job_status])) AND (location_point IS NULL));


--
-- Name: idx_jobs_open_feed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_open_feed ON public.jobs USING btree (created_at DESC, id DESC) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['published'::public.job_status, 'matched'::public.job_status])));


--
-- Name: idx_jobs_open_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_open_location ON public.jobs USING gist (location_point) WHERE ((deleted_at IS NULL) AND (status = ANY (ARRAY['published'::public.job_status, 'matched'::public.job_status])));


--
-- Name: idx_jobs_parent_job_id_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_jobs_parent_job_id_unique ON public.jobs USING btree (parent_job_id) WHERE (parent_job_id IS NOT NULL);


--
-- Name: idx_jobs_payment_rail; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_payment_rail ON public.jobs USING btree (payment_rail) WHERE (payment_rail IS NOT NULL);


--
-- Name: idx_jobs_planned_need; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_planned_need ON public.jobs USING btree (planned_need_id) WHERE (planned_need_id IS NOT NULL);


--
-- Name: idx_jobs_property_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_property_id ON public.jobs USING btree (property_id) WHERE (property_id IS NOT NULL);


--
-- Name: idx_jobs_recipient_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_recipient_user_id ON public.jobs USING btree (recipient_user_id) WHERE (recipient_user_id IS NOT NULL);


--
-- Name: idx_jobs_search_document; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_search_document ON public.jobs USING gin (search_document);


--
-- Name: idx_jobs_site_contact_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_site_contact_user_id ON public.jobs USING btree (site_contact_user_id) WHERE (site_contact_user_id IS NOT NULL);


--
-- Name: idx_jobs_skill_ids; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_skill_ids ON public.jobs USING gin (skill_ids);


--
-- Name: idx_jobs_source_booking_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_source_booking_request ON public.jobs USING btree (source_booking_request_id) WHERE (source_booking_request_id IS NOT NULL);


--
-- Name: idx_jobs_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_status ON public.jobs USING btree (status);


--
-- Name: idx_jobs_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_type ON public.jobs USING btree (job_type);


--
-- Name: idx_jobs_urgency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_urgency ON public.jobs USING btree (urgency, created_at DESC);


--
-- Name: idx_jobs_urgent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_jobs_urgent ON public.jobs USING btree (is_urgent) WHERE (is_urgent = true);


--
-- Name: idx_knowledge_base_articles_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_articles_business ON public.knowledge_base_articles USING btree (business_id);


--
-- Name: idx_knowledge_base_articles_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_articles_category ON public.knowledge_base_articles USING btree (category_id);


--
-- Name: idx_knowledge_base_articles_featured; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_articles_featured ON public.knowledge_base_articles USING btree (is_featured);


--
-- Name: idx_knowledge_base_articles_keywords; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_articles_keywords ON public.knowledge_base_articles USING gin (keywords);


--
-- Name: idx_knowledge_base_articles_published; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_articles_published ON public.knowledge_base_articles USING btree (is_published);


--
-- Name: idx_knowledge_base_articles_slug; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_articles_slug ON public.knowledge_base_articles USING btree (slug);


--
-- Name: idx_knowledge_base_categories_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_categories_business ON public.knowledge_base_categories USING btree (business_id);


--
-- Name: idx_knowledge_base_feedback_article; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_feedback_article ON public.knowledge_base_feedback USING btree (article_id);


--
-- Name: idx_knowledge_base_feedback_helpful; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_feedback_helpful ON public.knowledge_base_feedback USING btree (helpful);


--
-- Name: idx_knowledge_base_feedback_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_feedback_user ON public.knowledge_base_feedback USING btree (user_id);


--
-- Name: idx_knowledge_base_search_index_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_search_index_business ON public.knowledge_base_search_index USING btree (business_id);


--
-- Name: idx_knowledge_base_search_index_text; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_knowledge_base_search_index_text ON public.knowledge_base_search_index USING gin (to_tsvector('english'::regconfig, search_text));


--
-- Name: idx_labor_borrows_restaurant_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_labor_borrows_restaurant_date ON public.restaurant_labor_borrows USING btree (restaurant_id, shift_date, status);


--
-- Name: idx_labor_borrows_staff_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_labor_borrows_staff_date ON public.restaurant_labor_borrows USING btree (staff_user_id, shift_date, status);


--
-- Name: idx_lead_quotes_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lead_quotes_business_id ON public.lead_quotes USING btree (business_id);


--
-- Name: idx_lead_quotes_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lead_quotes_created_at ON public.lead_quotes USING btree (created_at DESC);


--
-- Name: idx_lead_quotes_lead_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lead_quotes_lead_id ON public.lead_quotes USING btree (lead_id);


--
-- Name: idx_lead_quotes_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lead_quotes_status ON public.lead_quotes USING btree (status);


--
-- Name: idx_learn_guide_prerequisites_prereq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learn_guide_prerequisites_prereq ON public.learn_guide_prerequisites USING btree (prerequisite_guide_id);


--
-- Name: idx_learn_mentors_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learn_mentors_active ON public.learn_mentors USING btree (created_at) WHERE (is_active = true);


--
-- Name: idx_learn_mentors_approval; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learn_mentors_approval ON public.learn_mentors USING btree (approval_status, created_at);


--
-- Name: idx_learn_review_notice_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learn_review_notice_pending ON public.learn_video_review_notice_jobs USING btree (next_attempt_at, created_at, id) WHERE (delivered_at IS NULL);


--
-- Name: idx_learn_skill_goal_mappings_skill; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learn_skill_goal_mappings_skill ON public.learn_skill_goal_mappings USING btree (skill_key);


--
-- Name: idx_learner_application_handoffs_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_application_handoffs_application ON public.learner_application_handoffs USING btree (application_id);


--
-- Name: idx_learner_application_handoffs_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_application_handoffs_learner ON public.learner_application_handoffs USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_application_result_links_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_application_result_links_application ON public.learner_application_result_links USING btree (application_id, created_at DESC);


--
-- Name: idx_learner_application_result_links_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_application_result_links_token ON public.learner_application_result_links USING btree (token);


--
-- Name: idx_learner_assessment_appeals_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_assessment_appeals_learner ON public.learner_assessment_appeals USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_assessment_appeals_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_assessment_appeals_one_open ON public.learner_assessment_appeals USING btree (assessment_id) WHERE (status = 'open'::text);


--
-- Name: idx_learner_assessment_decisions_assessment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_assessment_decisions_assessment ON public.learner_assessment_decisions USING btree (assessment_id, created_at DESC);


--
-- Name: idx_learner_assessment_rubric_criteria_rubric; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_assessment_rubric_criteria_rubric ON public.learner_assessment_rubric_criteria USING btree (rubric_id, "position");


--
-- Name: idx_learner_assessment_rubrics_skill; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_assessment_rubrics_skill ON public.learner_assessment_rubrics USING btree (skill_name);


--
-- Name: idx_learner_business_plan_steps_plan; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_business_plan_steps_plan ON public.learner_business_plan_steps USING btree (plan_id, "position", created_at);


--
-- Name: idx_learner_business_plans_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_business_plans_learner ON public.learner_business_plans USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_business_plans_one_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_business_plans_one_active ON public.learner_business_plans USING btree (learner_id) WHERE (status = 'active'::text);


--
-- Name: idx_learner_cohort_announcements_cohort; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_cohort_announcements_cohort ON public.learner_cohort_announcements USING btree (cohort_id, created_at DESC);


--
-- Name: idx_learner_cohort_attendance_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_cohort_attendance_learner ON public.learner_cohort_attendance USING btree (learner_id, marked_at DESC);


--
-- Name: idx_learner_cohort_attendance_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_cohort_attendance_session ON public.learner_cohort_attendance USING btree (session_id, learner_id);


--
-- Name: idx_learner_cohort_enrollments_cohort; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_cohort_enrollments_cohort ON public.learner_cohort_enrollments USING btree (cohort_id, enrolled_at);


--
-- Name: idx_learner_cohort_enrollments_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_cohort_enrollments_learner ON public.learner_cohort_enrollments USING btree (learner_id, enrolled_at DESC);


--
-- Name: idx_learner_cohort_enrollments_one_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_cohort_enrollments_one_active ON public.learner_cohort_enrollments USING btree (learner_id, cohort_id) WHERE (status = 'enrolled'::text);


--
-- Name: idx_learner_cohort_sessions_cohort; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_cohort_sessions_cohort ON public.learner_cohort_sessions USING btree (cohort_id, scheduled_at);


--
-- Name: idx_learner_cohort_sessions_facilitator; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_cohort_sessions_facilitator ON public.learner_cohort_sessions USING btree (facilitator_id, scheduled_at);


--
-- Name: idx_learner_cohorts_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_cohorts_open ON public.learner_cohorts USING btree (starts_on) WHERE (status = 'open'::text);


--
-- Name: idx_learner_cohorts_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_cohorts_program ON public.learner_cohorts USING btree (program_id, starts_on);


--
-- Name: idx_learner_equipment_goals_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_equipment_goals_learner ON public.learner_equipment_goals USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_first_assignment_items_assignment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_first_assignment_items_assignment ON public.learner_first_assignment_items USING btree (assignment_id, sort);


--
-- Name: idx_learner_first_assignments_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_first_assignments_learner ON public.learner_first_assignments USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_goals_one_current; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_goals_one_current ON public.learner_goals USING btree (user_id) WHERE (is_current AND (status = 'active'::text));


--
-- Name: idx_learner_goals_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_goals_user ON public.learner_goals USING btree (user_id, created_at DESC);


--
-- Name: idx_learner_growth_goals_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_growth_goals_learner ON public.learner_growth_goals USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_growth_goals_one_active_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_growth_goals_one_active_target ON public.learner_growth_goals USING btree (learner_id, kind, category, skill_name, program_id) NULLS NOT DISTINCT WHERE (status = 'active'::text);


--
-- Name: idx_learner_handoffs_one_live; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_handoffs_one_live ON public.learner_application_handoffs USING btree (learner_id, opening_id) WHERE (released_at IS NULL);


--
-- Name: idx_learner_languages_one_primary; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_languages_one_primary ON public.learner_languages USING btree (user_id) WHERE is_primary;


--
-- Name: idx_learner_mentor_consents_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_consents_learner ON public.learner_mentor_consents USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_mentor_consents_mentor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_consents_mentor ON public.learner_mentor_consents USING btree (mentor_id, created_at DESC);


--
-- Name: idx_learner_mentor_consents_one_granted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_mentor_consents_one_granted ON public.learner_mentor_consents USING btree (learner_id, mentor_id) WHERE (status = 'granted'::text);


--
-- Name: idx_learner_mentor_feedback_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_feedback_learner ON public.learner_mentor_feedback USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_mentor_feedback_mentor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_feedback_mentor ON public.learner_mentor_feedback USING btree (mentor_id, created_at DESC);


--
-- Name: idx_learner_mentor_feedback_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_feedback_session ON public.learner_mentor_feedback USING btree (session_id, created_at DESC);


--
-- Name: idx_learner_mentor_feedback_submission; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_feedback_submission ON public.learner_mentor_feedback USING btree (submission_id, created_at DESC);


--
-- Name: idx_learner_mentor_matches_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_matches_learner ON public.learner_mentor_matches USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_mentor_matches_mentor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_matches_mentor ON public.learner_mentor_matches USING btree (mentor_id, created_at DESC);


--
-- Name: idx_learner_mentor_matches_one_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_mentor_matches_one_active ON public.learner_mentor_matches USING btree (learner_id, mentor_id) WHERE (status = 'active'::text);


--
-- Name: idx_learner_mentor_sessions_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_sessions_learner ON public.learner_mentor_sessions USING btree (learner_id, scheduled_at) WHERE (status = 'scheduled'::text);


--
-- Name: idx_learner_mentor_sessions_match; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_sessions_match ON public.learner_mentor_sessions USING btree (match_id, scheduled_at);


--
-- Name: idx_learner_mentor_sessions_mentor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_mentor_sessions_mentor ON public.learner_mentor_sessions USING btree (mentor_id, scheduled_at) WHERE (status = 'scheduled'::text);


--
-- Name: idx_learner_opportunity_filters_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_opportunity_filters_learner ON public.learner_opportunity_filters USING btree (learner_id);


--
-- Name: idx_learner_opportunity_reminders_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_opportunity_reminders_due ON public.learner_opportunity_reminders USING btree (remind_at, notified_at) WHERE (status = 'pending'::text);


--
-- Name: idx_learner_opportunity_reminders_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_opportunity_reminders_learner ON public.learner_opportunity_reminders USING btree (learner_id, remind_at);


--
-- Name: idx_learner_opportunity_reminders_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_opportunity_reminders_one_open ON public.learner_opportunity_reminders USING btree (learner_id, opening_id) WHERE (status = 'pending'::text);


--
-- Name: idx_learner_opportunity_reminders_opening; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_opportunity_reminders_opening ON public.learner_opportunity_reminders USING btree (opening_id);


--
-- Name: idx_learner_opportunity_shortlist_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_opportunity_shortlist_learner ON public.learner_opportunity_shortlist USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_opportunity_shortlist_opening; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_opportunity_shortlist_opening ON public.learner_opportunity_shortlist USING btree (opening_id);


--
-- Name: idx_learner_portfolio_items_one_sample; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_portfolio_items_one_sample ON public.learner_portfolio_items USING btree (portfolio_id, work_sample_id) WHERE (work_sample_id IS NOT NULL);


--
-- Name: idx_learner_portfolio_items_one_skill; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_portfolio_items_one_skill ON public.learner_portfolio_items USING btree (portfolio_id, skill_name) WHERE (skill_name IS NOT NULL);


--
-- Name: idx_learner_portfolio_items_portfolio; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_portfolio_items_portfolio ON public.learner_portfolio_items USING btree (portfolio_id, "position");


--
-- Name: idx_learner_portfolio_links_portfolio; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_portfolio_links_portfolio ON public.learner_portfolio_links USING btree (portfolio_id, created_at DESC);


--
-- Name: idx_learner_portfolio_links_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_portfolio_links_token ON public.learner_portfolio_links USING btree (token);


--
-- Name: idx_learner_portfolio_shares_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_portfolio_shares_one_open ON public.learner_portfolio_shares USING btree (portfolio_id, viewer_id) WHERE (revoked_at IS NULL);


--
-- Name: idx_learner_portfolio_shares_portfolio; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_portfolio_shares_portfolio ON public.learner_portfolio_shares USING btree (portfolio_id, created_at DESC);


--
-- Name: idx_learner_portfolio_shares_viewer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_portfolio_shares_viewer ON public.learner_portfolio_shares USING btree (viewer_id, created_at DESC);


--
-- Name: idx_learner_portfolios_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_portfolios_learner ON public.learner_portfolios USING btree (learner_id);


--
-- Name: idx_learner_practice_guide; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_practice_guide ON public.learner_practice_submissions USING btree (guide_id);


--
-- Name: idx_learner_practice_moderation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_practice_moderation ON public.learner_practice_submissions USING btree (moderation_status, submitted_at DESC) WHERE (attachment_key IS NOT NULL);


--
-- Name: idx_learner_practice_one_first; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_practice_one_first ON public.learner_practice_submissions USING btree (user_id, guide_id) WHERE (revision_of_id IS NULL);


--
-- Name: idx_learner_practice_revisions_submission; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_practice_revisions_submission ON public.learner_practice_revision_requests USING btree (submission_id, created_at DESC);


--
-- Name: idx_learner_practice_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_practice_user ON public.learner_practice_submissions USING btree (user_id, submitted_at DESC);


--
-- Name: idx_learner_practice_version; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_practice_version ON public.learner_practice_submissions USING btree (user_id, guide_id, version);


--
-- Name: idx_learner_program_exits_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_program_exits_learner ON public.learner_program_exits USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_program_exits_program; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_program_exits_program ON public.learner_program_exits USING btree (program_id, created_at DESC);


--
-- Name: idx_learner_reminder_deliveries_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_reminder_deliveries_user ON public.learner_reminder_deliveries USING btree (user_id, sent_at DESC);


--
-- Name: idx_learner_skill_assessments_assessor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_skill_assessments_assessor ON public.learner_skill_assessments USING btree (assessor_id, created_at DESC);


--
-- Name: idx_learner_skill_assessments_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_skill_assessments_learner ON public.learner_skill_assessments USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_skill_assessments_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_skill_assessments_one_open ON public.learner_skill_assessments USING btree (learner_id, skill_name, assessor_id) WHERE (status = ANY (ARRAY['requested'::text, 'appealed'::text]));


--
-- Name: idx_learner_skill_baseline_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_skill_baseline_user ON public.learner_skill_baseline USING btree (user_id);


--
-- Name: idx_learner_training_corrections_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_training_corrections_learner ON public.learner_training_corrections USING btree (learner_id, created_at DESC);


--
-- Name: idx_learner_training_corrections_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_learner_training_corrections_one_open ON public.learner_training_corrections USING btree (learner_id, guide_id) WHERE (status = 'open'::text);


--
-- Name: idx_learner_training_corrections_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_training_corrections_status ON public.learner_training_corrections USING btree (status, created_at DESC);


--
-- Name: idx_learner_work_samples_learner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_learner_work_samples_learner ON public.learner_work_samples USING btree (learner_id, created_at DESC);


--
-- Name: idx_ledger_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ledger_created ON public.platform_ledger USING btree (created_at DESC);


--
-- Name: idx_ledger_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ledger_job ON public.platform_ledger USING btree (job_id);


--
-- Name: idx_ledger_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ledger_source ON public.platform_ledger USING btree (source_type);


--
-- Name: idx_ledger_stripe_pi; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ledger_stripe_pi ON public.platform_ledger USING btree (stripe_payment_intent_id);


--
-- Name: idx_ledger_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ledger_user ON public.platform_ledger USING btree (user_id);


--
-- Name: idx_legal_audit_log_action_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_audit_log_action_type ON public.legal_audit_log USING btree (action_type);


--
-- Name: idx_legal_audit_log_actor_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_audit_log_actor_id ON public.legal_audit_log USING btree (actor_id);


--
-- Name: idx_legal_audit_log_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_audit_log_created_at ON public.legal_audit_log USING btree (created_at);


--
-- Name: idx_legal_audit_log_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_audit_log_document_id ON public.legal_audit_log USING btree (document_id);


--
-- Name: idx_legal_audit_log_document_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_audit_log_document_type ON public.legal_audit_log USING btree (document_type);


--
-- Name: idx_legal_audit_log_resource; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_audit_log_resource ON public.legal_audit_log USING btree (resource_type, resource_id);


--
-- Name: idx_legal_audit_log_search; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_audit_log_search ON public.legal_audit_log USING gin (new_values);


--
-- Name: idx_legal_audit_log_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_audit_log_status ON public.legal_audit_log USING btree (status);


--
-- Name: idx_legal_audit_log_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_audit_log_user_id ON public.legal_audit_log USING btree (user_id);


--
-- Name: idx_legal_change_notifications_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_change_notifications_document_id ON public.legal_change_notifications USING btree (document_id);


--
-- Name: idx_legal_change_notifications_sent_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_change_notifications_sent_at ON public.legal_change_notifications USING btree (sent_at);


--
-- Name: idx_legal_compliance_holds_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_compliance_holds_document_id ON public.legal_compliance_holds USING btree (document_id);


--
-- Name: idx_legal_compliance_holds_held_until; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_compliance_holds_held_until ON public.legal_compliance_holds USING btree (held_until);


--
-- Name: idx_legal_data_retention_retain_until; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_data_retention_retain_until ON public.legal_data_retention USING btree (retain_until);


--
-- Name: idx_legal_dispute_references_dispute_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_dispute_references_dispute_id ON public.legal_dispute_references USING btree (dispute_id);


--
-- Name: idx_legal_dispute_references_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_dispute_references_document_id ON public.legal_dispute_references USING btree (document_id);


--
-- Name: idx_legal_document_approvals_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_approvals_document_id ON public.legal_document_approvals USING btree (document_id);


--
-- Name: idx_legal_document_approvals_requested_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_approvals_requested_at ON public.legal_document_approvals USING btree (requested_at);


--
-- Name: idx_legal_document_approvals_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_approvals_status ON public.legal_document_approvals USING btree (status);


--
-- Name: idx_legal_document_drafts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_drafts_status ON public.legal_document_drafts USING btree (status);


--
-- Name: idx_legal_document_sections_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_sections_document_id ON public.legal_document_sections USING btree (document_id);


--
-- Name: idx_legal_document_sections_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_sections_order ON public.legal_document_sections USING btree (document_id, section_order);


--
-- Name: idx_legal_document_sections_section_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_sections_section_key ON public.legal_document_sections USING btree (document_id, section_key);


--
-- Name: idx_legal_document_translations_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_translations_document_id ON public.legal_document_translations USING btree (document_id);


--
-- Name: idx_legal_document_translations_language; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_translations_language ON public.legal_document_translations USING btree (document_id, language_code);


--
-- Name: idx_legal_document_translations_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_translations_status ON public.legal_document_translations USING btree (document_id, language_code, status);


--
-- Name: idx_legal_document_versions_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_versions_document_id ON public.legal_document_versions USING btree (document_id);


--
-- Name: idx_legal_document_versions_published_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_document_versions_published_at ON public.legal_document_versions USING btree (published_at);


--
-- Name: idx_legal_documents_category_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_documents_category_status ON public.legal_documents USING btree (category, status);


--
-- Name: idx_legal_documents_created_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_documents_created_by ON public.legal_documents USING btree (created_by);


--
-- Name: idx_legal_documents_effective_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_documents_effective_date ON public.legal_documents USING btree (effective_date);


--
-- Name: idx_legal_documents_language; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_documents_language ON public.legal_documents USING gin (languages);


--
-- Name: idx_legal_notification_tracking_delivered_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_notification_tracking_delivered_at ON public.legal_notification_tracking USING btree (delivered_at);


--
-- Name: idx_legal_notification_tracking_notification_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_notification_tracking_notification_id ON public.legal_notification_tracking USING btree (notification_id);


--
-- Name: idx_legal_notification_tracking_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_notification_tracking_user_id ON public.legal_notification_tracking USING btree (user_id);


--
-- Name: idx_legal_section_translations_language; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_section_translations_language ON public.legal_section_translations USING btree (section_id, language_code);


--
-- Name: idx_legal_section_translations_section_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_section_translations_section_id ON public.legal_section_translations USING btree (section_id);


--
-- Name: idx_legal_section_versions_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_section_versions_document_id ON public.legal_section_versions USING btree (document_id);


--
-- Name: idx_legal_section_versions_published_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_section_versions_published_at ON public.legal_section_versions USING btree (published_at);


--
-- Name: idx_legal_section_versions_section_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_section_versions_section_id ON public.legal_section_versions USING btree (section_id);


--
-- Name: idx_legal_translation_status_document; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_legal_translation_status_document ON public.legal_translation_status USING btree (document_id);


--
-- Name: idx_lender_agreement_signatures_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_agreement_signatures_user ON public.lender_agreement_signatures USING btree (user_id, signed_at DESC);


--
-- Name: idx_lender_audit_events_entity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_audit_events_entity ON public.lender_audit_events USING btree (entity_type, entity_id, created_at DESC);


--
-- Name: idx_lender_commitments_lender; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_commitments_lender ON public.lender_commitments USING btree (lender_user_id, created_at DESC);


--
-- Name: idx_lender_commitments_proof_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_commitments_proof_review ON public.lender_commitments USING btree (proof_submitted_at) WHERE ((status)::text = 'awaiting_proof_review'::text);


--
-- Name: idx_lender_commitments_raise; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_commitments_raise ON public.lender_commitments USING btree (raise_id, status);


--
-- Name: idx_lender_commitments_stripe_pi; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_commitments_stripe_pi ON public.lender_commitments USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);


--
-- Name: idx_lender_commitments_stripe_pi_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_lender_commitments_stripe_pi_unique ON public.lender_commitments USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);


--
-- Name: idx_lender_invitations_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_invitations_email ON public.lender_invitations USING btree (email, created_at DESC);


--
-- Name: idx_lender_invitations_pending_send; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_invitations_pending_send ON public.lender_invitations USING btree (created_at DESC) WHERE (((status)::text = 'pending_send_approval'::text) AND (revoked_at IS NULL));


--
-- Name: idx_lender_one_principal_per_commitment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_lender_one_principal_per_commitment ON public.lender_scheduled_payouts USING btree (commitment_id) WHERE ((kind)::text = 'principal'::text);


--
-- Name: idx_lender_payout_releases_requested_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_payout_releases_requested_by ON public.lender_payout_releases USING btree (requested_by);


--
-- Name: idx_lender_payout_releases_stripe_transfer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_payout_releases_stripe_transfer ON public.lender_payout_releases USING btree (stripe_transfer_id) WHERE (stripe_transfer_id IS NOT NULL);


--
-- Name: idx_lender_profiles_stripe_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_profiles_stripe_customer ON public.lender_profiles USING btree (stripe_customer_id) WHERE (stripe_customer_id IS NOT NULL);


--
-- Name: idx_lender_raises_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_raises_open ON public.lender_raises USING btree (opened_at DESC) WHERE ((status)::text = ANY ((ARRAY['open'::character varying, 'fully_funded'::character varying])::text[]));


--
-- Name: idx_lender_raises_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_raises_status ON public.lender_raises USING btree (status, opened_at DESC);


--
-- Name: idx_lender_scheduled_payouts_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_scheduled_payouts_due ON public.lender_scheduled_payouts USING btree (due_date, status);


--
-- Name: idx_lender_withdrawals_release; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_withdrawals_release ON public.lender_withdrawal_requests USING btree (earliest_release_at, status);


--
-- Name: idx_lender_withdrawals_stripe_transfer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_withdrawals_stripe_transfer ON public.lender_withdrawal_requests USING btree (stripe_transfer_id) WHERE (stripe_transfer_id IS NOT NULL);


--
-- Name: idx_lender_withdrawals_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lender_withdrawals_user ON public.lender_withdrawal_requests USING btree (lender_user_id, created_at DESC);


--
-- Name: idx_lg_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lg_category ON public.learn_guides USING btree (category);


--
-- Name: idx_lg_featured; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lg_featured ON public.learn_guides USING btree (featured) WHERE featured;


--
-- Name: idx_lg_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lg_status ON public.learn_guides USING btree (status);


--
-- Name: idx_lg_translations_locale; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lg_translations_locale ON public.learn_guide_translations USING btree (locale);


--
-- Name: idx_lgai_guide_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgai_guide_status ON public.learn_guide_ai_suggestions USING btree (guide_id, status);


--
-- Name: idx_lgai_status_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgai_status_created ON public.learn_guide_ai_suggestions USING btree (status, created_at DESC);


--
-- Name: idx_lgv_guide; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgv_guide ON public.learn_guide_videos USING btree (guide_id);


--
-- Name: idx_lgv_provider_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgv_provider_identity ON public.learn_guide_videos USING btree (guide_id, public.learn_video_identity(video_url));


--
-- Name: idx_lgvf_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgvf_status ON public.learn_guide_video_flags USING btree (status, created_at);


--
-- Name: idx_lgvf_video; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgvf_video ON public.learn_guide_video_flags USING btree (video_id);


--
-- Name: idx_lgvs_guide; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgvs_guide ON public.learn_guide_video_submissions USING btree (guide_id);


--
-- Name: idx_lgvs_provider_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgvs_provider_identity ON public.learn_guide_video_submissions USING btree (guide_id, public.learn_video_identity(video_url));


--
-- Name: idx_lgvs_status_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgvs_status_created ON public.learn_guide_video_submissions USING btree (status, created_at);


--
-- Name: idx_lgvs_submitter; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgvs_submitter ON public.learn_guide_video_submissions USING btree (submitted_by);


--
-- Name: idx_lgvv_video; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lgvv_video ON public.learn_guide_video_votes USING btree (video_id);


--
-- Name: idx_licenses_lookup_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_licenses_lookup_category ON public.licenses_lookup USING btree (category);


--
-- Name: idx_licenses_lookup_search; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_licenses_lookup_search ON public.licenses_lookup USING gin (to_tsvector('english'::regconfig, (name)::text));


--
-- Name: idx_life_habits_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_life_habits_user ON public.life_habits USING btree (user_id, completed_today, updated_at DESC);


--
-- Name: idx_lmc_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lmc_created ON public.learn_marketplace_clicks USING btree (created_at DESC);


--
-- Name: idx_lmc_guide_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lmc_guide_created ON public.learn_marketplace_clicks USING btree (guide_id, created_at DESC);


--
-- Name: idx_location_points_assignment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_location_points_assignment ON public.delivery_location_points USING btree (assignment_id, recorded_at DESC);


--
-- Name: idx_location_points_delivery; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_location_points_delivery ON public.delivery_location_points USING btree (delivery_job_id, recorded_at DESC);


--
-- Name: idx_location_points_retention; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_location_points_retention ON public.delivery_location_points USING btree (retention_expires_at) WHERE ((validation_state)::text <> 'rejected'::text);


--
-- Name: idx_login_agreements_agreed_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_login_agreements_agreed_at ON public.login_agreements USING btree (agreed_at);


--
-- Name: idx_login_agreements_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_login_agreements_user_id ON public.login_agreements USING btree (user_id);


--
-- Name: idx_login_history_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_login_history_at ON public.user_login_history USING btree (login_at DESC);


--
-- Name: idx_login_history_ip; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_login_history_ip ON public.user_login_history USING btree (ip_address);


--
-- Name: idx_login_history_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_login_history_user ON public.user_login_history USING btree (user_id);


--
-- Name: idx_logistics_attempts_buyer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_attempts_buyer ON public.logistics_payment_attempts USING btree (buyer_user_id, created_at DESC);


--
-- Name: idx_logistics_attempts_participant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_attempts_participant ON public.logistics_payment_attempts USING btree (participant_id, installment, status);


--
-- Name: idx_logistics_attempts_po; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_attempts_po ON public.logistics_payment_attempts USING btree (purchase_order_id, installment, status);


--
-- Name: idx_logistics_attempts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_attempts_status ON public.logistics_payment_attempts USING btree (status, updated_at);


--
-- Name: idx_logistics_audit_actor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_audit_actor ON public.logistics_audit_log USING btree (actor_user_id);


--
-- Name: idx_logistics_audit_entity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_audit_entity ON public.logistics_audit_log USING btree (entity_type, entity_id);


--
-- Name: idx_logistics_audit_ts; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_audit_ts ON public.logistics_audit_log USING btree (created_at DESC);


--
-- Name: idx_logistics_buyer_quotes_participant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_buyer_quotes_participant ON public.logistics_buyer_quotes USING btree (participant_id);


--
-- Name: idx_logistics_buyer_quotes_po; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_buyer_quotes_po ON public.logistics_buyer_quotes USING btree (purchase_order_id);


