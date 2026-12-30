--
-- Name: idx_user_tool_favorites_tool_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_tool_favorites_tool_id ON public.user_tool_favorites USING btree (tool_id);


--
-- Name: idx_user_tool_favorites_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_tool_favorites_user_id ON public.user_tool_favorites USING btree (user_id);


--
-- Name: idx_user_vehicles_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_vehicles_user ON public.user_vehicles USING btree (user_id);


--
-- Name: idx_users_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_active ON public.users USING btree (is_active) WHERE (is_active = true);


--
-- Name: idx_users_available_for_support; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_available_for_support ON public.users USING btree (is_available_for_support) WHERE ((role = ANY (ARRAY['admin'::public.user_role, 'super_admin'::public.user_role])) AND (is_available_for_support = true));


--
-- Name: idx_users_background; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_background ON public.users USING btree (background_check_status);


--
-- Name: idx_users_contact_successor_phone; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_contact_successor_phone ON public.user_contact_successor_indexes USING btree (generation_id, phone_blind_index) WHERE (phone_blind_index IS NOT NULL);


--
-- Name: idx_users_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_country ON public.users USING btree (country);


--
-- Name: idx_users_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_created ON public.users USING btree (created_at DESC);


--
-- Name: idx_users_default_mode; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_default_mode ON public.users USING btree (default_mode) WHERE (default_mode IS NOT NULL);


--
-- Name: idx_users_deletion_scheduled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_deletion_scheduled ON public.users USING btree (deletion_scheduled_at) WHERE ((deletion_scheduled_at IS NOT NULL) AND (deleted_at IS NOT NULL));


--
-- Name: idx_users_deletion_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_deletion_type ON public.users USING btree (deletion_type) WHERE (deletion_type IS NOT NULL);


--
-- Name: idx_users_didit_enforcement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_didit_enforcement ON public.users USING btree (didit_enforcement_required) WHERE (didit_enforcement_required = true);


--
-- Name: idx_users_didit_identity_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_users_didit_identity_hash ON public.users USING btree (didit_identity_hash) WHERE (didit_identity_hash IS NOT NULL);


--
-- Name: idx_users_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_email ON public.users USING btree (email);


--
-- Name: idx_users_is_suspended; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_is_suspended ON public.users USING btree (is_suspended) WHERE (is_suspended = true);


--
-- Name: idx_users_live_support_presence; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_live_support_presence ON public.users USING btree (support_available_at DESC) WHERE ((role = ANY (ARRAY['admin'::public.user_role, 'super_admin'::public.user_role])) AND (is_available_for_support = true));


--
-- Name: idx_users_logistics_role; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_logistics_role ON public.users USING btree (logistics_role) WHERE (logistics_role IS NOT NULL);


--
-- Name: idx_users_phone_blind_index; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_phone_blind_index ON public.users USING btree (phone_blind_index) WHERE (phone_blind_index IS NOT NULL);


--
-- Name: idx_users_referral_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_users_referral_code ON public.users USING btree (referral_code) WHERE (referral_code IS NOT NULL);


--
-- Name: idx_users_referred_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_referred_by ON public.users USING btree (referred_by);


--
-- Name: idx_users_reset_token_expires; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_reset_token_expires ON public.users USING btree (reset_token_expires) WHERE (reset_token_expires IS NOT NULL);


--
-- Name: idx_users_restricted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_restricted ON public.users USING btree (is_restricted) WHERE (is_restricted = true);


--
-- Name: idx_users_role; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_role ON public.users USING btree (role);


--
-- Name: idx_users_signup_device_fingerprint; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_signup_device_fingerprint ON public.users USING btree (signup_device_fingerprint) WHERE (signup_device_fingerprint IS NOT NULL);


--
-- Name: idx_users_subscription; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_subscription ON public.users USING btree (subscription_status);


--
-- Name: idx_users_suspended; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_suspended ON public.users USING btree (suspended_until) WHERE (is_suspended = true);


--
-- Name: idx_users_trial_ends_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_trial_ends_at ON public.users USING btree (trial_ends_at) WHERE (trial_ends_at IS NOT NULL);


--
-- Name: idx_users_unverified_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_users_unverified_email ON public.users USING btree (id) WHERE (email_verified = false);


--
-- Name: idx_uwc_user_last; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_uwc_user_last ON public.user_workspace_contexts USING btree (user_id, last_selected_at DESC);


--
-- Name: idx_uwc_user_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_uwc_user_restaurant ON public.user_workspace_contexts USING btree (user_id, restaurant_id) WHERE (restaurant_id IS NOT NULL);


--
-- Name: idx_vehicle_plate_successor_generation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_vehicle_plate_successor_generation ON public.vehicle_plate_successor_indexes USING btree (generation_id, plate_blind_index);


--
-- Name: idx_vendor_price_history_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_vendor_price_history_item ON public.restaurant_inventory_vendor_price_history USING btree (restaurant_id, inventory_item_id, recorded_at DESC);


--
-- Name: idx_vendor_price_history_supplier; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_vendor_price_history_supplier ON public.restaurant_inventory_vendor_price_history USING btree (restaurant_id, supplier_id, recorded_at DESC);


--
-- Name: idx_verification_event_ledger_retention; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verification_event_ledger_retention ON public.verification_event_ledger USING btree (retain_until);


--
-- Name: idx_verification_event_ledger_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verification_event_ledger_user ON public.verification_event_ledger USING btree (user_id, event_at DESC);


--
-- Name: idx_verify_adapter_nonces_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_adapter_nonces_expiry ON public.verify_adapter_nonces USING btree (expires_at);


--
-- Name: idx_verify_audit_action; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_audit_action ON public.verify_audit_log USING btree (action, created_at);


--
-- Name: idx_verify_audit_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_audit_identity ON public.verify_audit_log USING btree (identity_id, created_at);


--
-- Name: idx_verify_consent_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_consent_identity ON public.verify_consent_receipts USING btree (identity_id, purpose, revoked_at);


--
-- Name: idx_verify_credentials_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_credentials_identity ON public.verify_credentials USING btree (identity_id, revoked_at);


--
-- Name: idx_verify_embeddings_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_embeddings_scope ON public.verify_embeddings USING btree (purpose, tenant_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_verify_events_tenant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_events_tenant ON public.verify_events USING btree (tenant_id, created_at);


--
-- Name: idx_verify_identities_tier; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_identities_tier ON public.verify_identities USING btree (tier, status);


--
-- Name: idx_verify_print_jobs_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_print_jobs_identity ON public.verify_print_jobs USING btree (identity_id, created_at DESC);


--
-- Name: idx_verify_print_jobs_station; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_print_jobs_station ON public.verify_print_jobs USING btree (station_id, status, created_at) WHERE (station_id IS NOT NULL);


--
-- Name: idx_verify_provider_sessions_station; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_provider_sessions_station ON public.verify_provider_sessions USING btree (station_id, status) WHERE (station_id IS NOT NULL);


--
-- Name: idx_verify_provider_sessions_tenant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_provider_sessions_tenant ON public.verify_provider_sessions USING btree (tenant_id, status, created_at DESC);


--
-- Name: idx_verify_recovery_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_recovery_identity ON public.verify_recovery_requests USING btree (identity_id, status);


--
-- Name: idx_verify_recovery_requester; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_recovery_requester ON public.verify_recovery_requests USING btree (requester_user_id, status);


--
-- Name: idx_verify_recovery_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_recovery_target ON public.verify_recovery_requests USING btree (target_id_hash, status);


--
-- Name: idx_verify_review_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_review_pending ON public.verify_review_queue USING btree (status, created_at);


--
-- Name: idx_verify_tenant_keys_tenant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_tenant_keys_tenant ON public.verify_tenant_keys USING btree (tenant_id, revoked_at);


--
-- Name: idx_verify_tier_events_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_tier_events_identity ON public.verify_tier_events USING btree (identity_id, created_at);


--
-- Name: idx_verify_webhook_deliveries_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_webhook_deliveries_due ON public.verify_webhook_deliveries USING btree (status, next_attempt_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_verify_webhook_deliveries_tenant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_verify_webhook_deliveries_tenant ON public.verify_webhook_deliveries USING btree (tenant_id, created_at DESC);


--
-- Name: idx_w9_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_w9_user_id ON public.w9_records USING btree (user_id);


--
-- Name: idx_w9_year; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_w9_year ON public.w9_records USING btree (year_applicable);


--
-- Name: idx_wa_change_orders_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_wa_change_orders_agreement ON public.work_agreement_change_orders USING btree (agreement_id, status);


--
-- Name: idx_wa_documents_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_wa_documents_agreement ON public.work_agreement_documents USING btree (agreement_id);


--
-- Name: idx_wa_evidence_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_wa_evidence_agreement ON public.work_agreement_evidence USING btree (agreement_id, evidence_type);


--
-- Name: idx_wa_signatures_version; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_wa_signatures_version ON public.work_agreement_signatures USING btree (version_id);


--
-- Name: idx_wa_versions_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_wa_versions_agreement ON public.work_agreement_versions USING btree (agreement_id, version_number DESC);


--
-- Name: idx_wa_warranty_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_wa_warranty_agreement ON public.work_agreement_warranty_claims USING btree (agreement_id, status);


--
-- Name: idx_waitlist_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_waitlist_created ON public.waitlist USING btree (created_at DESC);


--
-- Name: idx_waitlist_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_waitlist_email ON public.waitlist USING btree (email);


--
-- Name: idx_waitlist_notifications_notification_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_waitlist_notifications_notification_type ON public.waitlist_notifications USING btree (notification_type);


--
-- Name: idx_waitlist_notifications_waitlist_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_waitlist_notifications_waitlist_id ON public.waitlist_notifications USING btree (waitlist_id);


--
-- Name: idx_waitlist_zip; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_waitlist_zip ON public.waitlist USING btree (zip_code);


--
-- Name: idx_warehouses_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_warehouses_active ON public.warehouses USING btree (is_active);


--
-- Name: idx_warehouses_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_warehouses_country ON public.warehouses USING btree (country);


--
-- Name: idx_watchlist_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_watchlist_admin ON public.admin_user_watchlist USING btree (admin_id);


--
-- Name: idx_watchlist_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_watchlist_target ON public.admin_user_watchlist USING btree (target_user_id);


--
-- Name: idx_webhook_delivery_log_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_webhook_delivery_log_created_at ON public.webhook_delivery_log USING btree (created_at DESC);


--
-- Name: idx_webhook_delivery_log_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_webhook_delivery_log_due ON public.webhook_delivery_log USING btree (next_retry_at) WHERE (completed_at IS NULL);


--
-- Name: idx_webhook_delivery_log_error_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_webhook_delivery_log_error_category ON public.webhook_delivery_log USING btree (error_category);


--
-- Name: idx_webhook_delivery_log_event_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_webhook_delivery_log_event_type ON public.webhook_delivery_log USING btree (event_type);


--
-- Name: idx_webhook_delivery_log_webhook_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_webhook_delivery_log_webhook_id ON public.webhook_delivery_log USING btree (webhook_id);


--
-- Name: idx_webhook_event_receipts_failed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_webhook_event_receipts_failed ON public.webhook_event_receipts USING btree (provider, last_seen_at DESC) WHERE ((status)::text = 'failed'::text);


--
-- Name: idx_webhook_event_receipts_object_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_webhook_event_receipts_object_order ON public.webhook_event_receipts USING btree (provider, object_type, object_id, event_created DESC);


--
-- Name: idx_webhook_event_receipts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_webhook_event_receipts_status ON public.webhook_event_receipts USING btree (provider, status, last_seen_at DESC);


--
-- Name: idx_webhook_event_receipts_stripe_inbox_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_webhook_event_receipts_stripe_inbox_due ON public.webhook_event_receipts USING btree (next_attempt_at, event_created, first_seen_at) WHERE (((provider)::text = 'stripe'::text) AND ((status)::text = ANY ((ARRAY['pending'::character varying, 'failed'::character varying])::text[])));


--
-- Name: idx_wholesale_listings_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_wholesale_listings_active ON public.wholesale_listings USING btree (is_active, sort_order);


--
-- Name: idx_work_agreements_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_work_agreements_job ON public.work_agreements USING btree (job_id);


--
-- Name: idx_work_agreements_parties; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_work_agreements_parties ON public.work_agreements USING btree (helper_id, customer_id);


--
-- Name: idx_writing_assistant_usage_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_writing_assistant_usage_created ON public.writing_assistant_usage USING btree (created_at DESC);


--
-- Name: idx_writing_assistant_usage_surface; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_writing_assistant_usage_surface ON public.writing_assistant_usage USING btree (surface, created_at DESC);


--
-- Name: idx_writing_style_guides_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_writing_style_guides_business ON public.writing_style_guides USING btree (business_id) WHERE (business_id IS NOT NULL);


--
-- Name: idx_writing_style_guides_personal; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_writing_style_guides_personal ON public.writing_style_guides USING btree (user_id) WHERE (business_id IS NULL);


--
-- Name: instant_payouts_failed_recent_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX instant_payouts_failed_recent_idx ON public.instant_payouts USING btree (updated_at) WHERE ((status)::text = 'failed'::text);


--
-- Name: investor_reporting_audience_events_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX investor_reporting_audience_events_user_idx ON public.investor_reporting_audience_events USING btree (user_id, created_at DESC, id DESC);


--
-- Name: investor_reporting_audiences_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX investor_reporting_audiences_user_idx ON public.investor_reporting_audiences USING btree (user_id, status, expires_at);


--
-- Name: job_checklist_items_conversation_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_checklist_items_conversation_idx ON public.job_checklist_items USING btree (conversation_id, created_at);


--
-- Name: job_checklist_items_job_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_checklist_items_job_idx ON public.job_checklist_items USING btree (job_id, created_at) WHERE (job_id IS NOT NULL);


--
-- Name: job_payment_reauth_expiry_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_payment_reauth_expiry_idx ON public.job_payment_reauthorizations USING btree (expires_at) WHERE (status = 'pending'::text);


--
-- Name: job_payment_reauth_intent_uidx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX job_payment_reauth_intent_uidx ON public.job_payment_reauthorizations USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);


--
-- Name: job_payment_reauth_open_uidx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX job_payment_reauth_open_uidx ON public.job_payment_reauthorizations USING btree (job_id) WHERE (status = 'pending'::text);


--
-- Name: job_payment_reauth_previous_intent_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_payment_reauth_previous_intent_idx ON public.job_payment_reauthorizations USING btree (previous_payment_intent_id) WHERE (previous_payment_intent_id IS NOT NULL);


--
-- Name: job_revisions_2026_12_job_id_actor_id_idempotency_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2026_12_job_id_actor_id_idempotency_key_idx ON public.job_revisions_2026_12 USING btree (job_id, actor_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: job_revisions_2026_12_job_id_created_at_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2026_12_job_id_created_at_idx ON public.job_revisions_2026_12 USING btree (job_id, created_at DESC);


--
-- Name: job_revisions_2026_12_job_id_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2026_12_job_id_id_idx ON public.job_revisions_2026_12 USING btree (job_id, id);


--
-- Name: job_revisions_2027_01_job_id_actor_id_idempotency_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2027_01_job_id_actor_id_idempotency_key_idx ON public.job_revisions_2027_01 USING btree (job_id, actor_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: job_revisions_2027_01_job_id_created_at_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2027_01_job_id_created_at_idx ON public.job_revisions_2027_01 USING btree (job_id, created_at DESC);


--
-- Name: job_revisions_2027_01_job_id_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2027_01_job_id_id_idx ON public.job_revisions_2027_01 USING btree (job_id, id);


--
-- Name: job_revisions_2027_02_job_id_actor_id_idempotency_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2027_02_job_id_actor_id_idempotency_key_idx ON public.job_revisions_2027_02 USING btree (job_id, actor_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: job_revisions_2027_02_job_id_created_at_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2027_02_job_id_created_at_idx ON public.job_revisions_2027_02 USING btree (job_id, created_at DESC);


--
-- Name: job_revisions_2027_02_job_id_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2027_02_job_id_id_idx ON public.job_revisions_2027_02 USING btree (job_id, id);


--
-- Name: job_revisions_2027_03_job_id_actor_id_idempotency_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2027_03_job_id_actor_id_idempotency_key_idx ON public.job_revisions_2027_03 USING btree (job_id, actor_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: job_revisions_2027_03_job_id_created_at_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2027_03_job_id_created_at_idx ON public.job_revisions_2027_03 USING btree (job_id, created_at DESC);


--
-- Name: job_revisions_2027_03_job_id_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_2027_03_job_id_id_idx ON public.job_revisions_2027_03 USING btree (job_id, id);


--
-- Name: job_revisions_default_job_id_actor_id_idempotency_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_default_job_id_actor_id_idempotency_key_idx ON public.job_revisions_default USING btree (job_id, actor_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: job_revisions_default_job_id_created_at_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_default_job_id_created_at_idx ON public.job_revisions_default USING btree (job_id, created_at DESC);


--
-- Name: job_revisions_default_job_id_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX job_revisions_default_job_id_id_idx ON public.job_revisions_default USING btree (job_id, id);


--
-- Name: le_alert_acks_alert_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_alert_acks_alert_idx ON public.le_alert_acks USING btree (alert_id, created_at DESC);


--
-- Name: le_alerts_town_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_alerts_town_status_idx ON public.le_emergency_alerts USING btree (town_id, status, created_at DESC);


--
-- Name: le_appointments_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_appointments_facility_idx ON public.le_appointments USING btree (facility_id, status, created_at DESC);


--
-- Name: le_appointments_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_appointments_idempotency_idx ON public.le_appointments USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_appointments_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_appointments_user_idx ON public.le_appointments USING btree (user_id, status, created_at DESC);


--
-- Name: le_audit_entity_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_audit_entity_idx ON public.le_audit_events USING btree (entity_kind, entity_id, created_at DESC);


--
-- Name: le_care_plans_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_care_plans_facility_idx ON public.le_care_plans USING btree (facility_id, status, created_at DESC);


--
-- Name: le_care_plans_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_care_plans_idempotency_idx ON public.le_care_plans USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_care_plans_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_care_plans_user_idx ON public.le_care_plans USING btree (user_id, status, created_at DESC);


--
-- Name: le_charges_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_charges_facility_idx ON public.le_charges USING btree (facility_id, status, created_at DESC);


--
-- Name: le_charges_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_charges_idempotency_idx ON public.le_charges USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_charges_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_charges_user_idx ON public.le_charges USING btree (user_id, status, created_at DESC);


--
-- Name: le_consent_user_offering_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_consent_user_offering_idx ON public.le_consent_records USING btree (user_id, offering_id, status);


--
-- Name: le_document_shares_active_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_document_shares_active_idx ON public.le_document_shares USING btree (document_id, facility_id) WHERE (status = 'active'::text);


--
-- Name: le_document_shares_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_document_shares_facility_idx ON public.le_document_shares USING btree (facility_id, status, expires_at);


--
-- Name: le_document_shares_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_document_shares_user_idx ON public.le_document_shares USING btree (user_id, status, created_at DESC);


--
-- Name: le_documents_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_documents_idempotency_idx ON public.le_documents USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_documents_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_documents_user_idx ON public.le_documents USING btree (user_id, status, created_at DESC);


--
-- Name: le_facilities_operator_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_facilities_operator_idx ON public.le_facilities USING btree (operator_id, status);


--
-- Name: le_facilities_town_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_facilities_town_status_idx ON public.le_facilities USING btree (town_id, status);


--
-- Name: le_inventory_lots_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_inventory_lots_facility_idx ON public.le_inventory_lots USING btree (facility_id, status, expires_on);


--
-- Name: le_inventory_lots_fefo_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_inventory_lots_fefo_idx ON public.le_inventory_lots USING btree (stock_item_id, status, expires_on, created_at);


--
-- Name: le_lot_allocations_appointment_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_lot_allocations_appointment_idx ON public.le_lot_allocations USING btree (appointment_id, status);


--
-- Name: le_market_prices_town_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_market_prices_town_status_idx ON public.le_market_prices USING btree (town_id, status, effective_from DESC);


--
-- Name: le_meter_accounts_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_meter_accounts_facility_idx ON public.le_meter_accounts USING btree (facility_id, status);


--
-- Name: le_meter_accounts_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_meter_accounts_idempotency_idx ON public.le_meter_accounts USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_meter_accounts_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_meter_accounts_user_idx ON public.le_meter_accounts USING btree (user_id, status);


--
-- Name: le_milestones_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_milestones_facility_idx ON public.le_contract_milestones USING btree (facility_id, status, created_at DESC);


--
-- Name: le_milestones_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_milestones_idempotency_idx ON public.le_contract_milestones USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_milestones_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_milestones_user_idx ON public.le_contract_milestones USING btree (user_id, status, created_at DESC);


--
-- Name: le_notification_outbox_due_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_notification_outbox_due_idx ON public.le_notification_outbox USING btree (status, next_attempt_at) WHERE (status = ANY (ARRAY['pending'::text, 'sending'::text]));


--
-- Name: le_notification_outbox_recipient_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_notification_outbox_recipient_idx ON public.le_notification_outbox USING btree (recipient_user_id, created_at DESC);


--
-- Name: le_offerings_facility_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_offerings_facility_status_idx ON public.le_service_offerings USING btree (facility_id, status);


--
-- Name: le_offline_submissions_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_offline_submissions_user_idx ON public.le_offline_submissions USING btree (user_id, created_at DESC);


--
-- Name: le_operators_town_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_operators_town_status_idx ON public.le_operators USING btree (town_id, status);


--
-- Name: le_operators_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_operators_user_idx ON public.le_operators USING btree (user_id) WHERE (user_id IS NOT NULL);


--
-- Name: le_partner_grants_active_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_partner_grants_active_idx ON public.le_partner_grants USING btree (user_id, town_id, scope) WHERE (status = 'active'::text);


--
-- Name: le_partner_grants_town_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_partner_grants_town_idx ON public.le_partner_grants USING btree (town_id, status);


--
-- Name: le_partner_grants_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_partner_grants_user_idx ON public.le_partner_grants USING btree (user_id, status);


--
-- Name: le_partner_reviews_grant_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_partner_reviews_grant_idx ON public.le_partner_reviews USING btree (grant_id, created_at DESC);


--
-- Name: le_referrals_destination_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_referrals_destination_idx ON public.le_referrals USING btree (destination_facility_id, status, created_at DESC);


--
-- Name: le_referrals_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_referrals_idempotency_idx ON public.le_referrals USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_referrals_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_referrals_user_idx ON public.le_referrals USING btree (user_id, status, created_at DESC);


--
-- Name: le_safety_checkins_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_safety_checkins_idempotency_idx ON public.le_safety_checkins USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_safety_checkins_town_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_safety_checkins_town_idx ON public.le_safety_checkins USING btree (town_id, status, created_at DESC);


--
-- Name: le_safety_checkins_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_safety_checkins_user_idx ON public.le_safety_checkins USING btree (user_id, created_at DESC);


--
-- Name: le_savings_plans_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_savings_plans_facility_idx ON public.le_savings_plans USING btree (facility_id, status, created_at DESC);


--
-- Name: le_savings_plans_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_savings_plans_idempotency_idx ON public.le_savings_plans USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_savings_plans_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_savings_plans_user_idx ON public.le_savings_plans USING btree (user_id, status, created_at DESC);


--
-- Name: le_savings_withdrawals_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_savings_withdrawals_facility_idx ON public.le_savings_withdrawals USING btree (facility_id, status, created_at DESC);


--
-- Name: le_savings_withdrawals_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_savings_withdrawals_idempotency_idx ON public.le_savings_withdrawals USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_savings_withdrawals_plan_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_savings_withdrawals_plan_idx ON public.le_savings_withdrawals USING btree (savings_plan_id, status, created_at DESC);


--
-- Name: le_settlement_batches_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_settlement_batches_facility_idx ON public.le_settlement_batches USING btree (facility_id, status, created_at DESC);


--
-- Name: le_settlement_batches_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_settlement_batches_idempotency_idx ON public.le_settlement_batches USING btree (facility_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_settlement_lines_batch_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_settlement_lines_batch_idx ON public.le_settlement_lines USING btree (batch_id, status, created_at);


--
-- Name: le_settlement_lines_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_settlement_lines_idempotency_idx ON public.le_settlement_lines USING btree (batch_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_settlement_lines_payee_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_settlement_lines_payee_idx ON public.le_settlement_lines USING btree (payee_user_id, status, created_at DESC);


--
-- Name: le_slots_offering_starts_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_slots_offering_starts_idx ON public.le_capacity_slots USING btree (offering_id, starts_at) WHERE (status = 'open'::text);


--
-- Name: le_tariffs_offering_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_tariffs_offering_idx ON public.le_tariffs USING btree (offering_id, status, effective_from DESC);


--
-- Name: le_tickets_facility_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_tickets_facility_idx ON public.le_tickets USING btree (facility_id, status, created_at DESC);


--
-- Name: le_tickets_idempotency_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX le_tickets_idempotency_idx ON public.le_tickets USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: le_tickets_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX le_tickets_user_idx ON public.le_tickets USING btree (user_id, status, created_at DESC);


--
-- Name: learn_enrollments_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX learn_enrollments_user_idx ON public.learn_enrollments USING btree (user_id, enrolled_at DESC);


--
-- Name: learner_result_link_one_open_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX learner_result_link_one_open_idx ON public.learner_application_result_links USING btree (application_id) WHERE (revoked_at IS NULL);


--
-- Name: lender_proof_shadow_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX lender_proof_shadow_key_idx ON public.lender_commitments USING btree (proof_encrypted_storage_key) WHERE (proof_encrypted_storage_key IS NOT NULL);


--
-- Name: marketing_contact_log_user_id_contacted_at_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX marketing_contact_log_user_id_contacted_at_idx ON public.marketing_contact_log USING btree (user_id, contacted_at DESC);


--
-- Name: marketplace_products_partner_id_feed_item_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX marketplace_products_partner_id_feed_item_id_idx ON public.marketplace_products USING btree (partner_id, feed_item_id) WHERE (partner_id IS NOT NULL);


--
-- Name: media_community_suggestions_requester_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX media_community_suggestions_requester_idx ON public.media_community_suggestions USING btree (requested_by, created_at DESC);


--
-- Name: media_community_suggestions_status_created_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX media_community_suggestions_status_created_idx ON public.media_community_suggestions USING btree (status, created_at DESC);


--
-- Name: metric_alert_fires_rule_time; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX metric_alert_fires_rule_time ON public.metric_alert_fires USING btree (rule_id, claimed_at DESC);


--
-- Name: metric_alert_observations_rule_time; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX metric_alert_observations_rule_time ON public.metric_alert_observations USING btree (rule_id, observed_at DESC);


--
-- Name: metric_alert_sms_claims_rule_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX metric_alert_sms_claims_rule_status ON public.metric_alert_sms_claims USING btree (rule_id, status, created_at DESC);


--
-- Name: metric_daily_snapshots_series; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX metric_daily_snapshots_series ON public.metric_daily_snapshots USING btree (metric_name, scope_key, dimension_key, snapshot_date DESC);


--
-- Name: metric_snapshot_runs_one_running; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX metric_snapshot_runs_one_running ON public.metric_snapshot_runs USING btree ((true)) WHERE (status = 'running'::text);


--
-- Name: msg_notify_away_reply_log_sender_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX msg_notify_away_reply_log_sender_idx ON public.msg_notify_away_reply_log USING btree (sender_user_id, sent_at DESC);


--
-- Name: msg_notify_conversation_prefs_conversation_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX msg_notify_conversation_prefs_conversation_idx ON public.msg_notify_conversation_prefs USING btree (conversation_id, user_id);


--
-- Name: newsletter_subscribers_subscribed_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX newsletter_subscribers_subscribed_at ON public.newsletter_subscribers USING btree (subscribed_at DESC);


--
-- Name: newsletter_subscribers_unsubscribed_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX newsletter_subscribers_unsubscribed_at ON public.newsletter_subscribers USING btree (unsubscribed_at) WHERE (unsubscribed_at IS NOT NULL);


--
-- Name: offer_campaign_deliveries_next_attempt_at_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX offer_campaign_deliveries_next_attempt_at_id_idx ON public.offer_campaign_deliveries USING btree (next_attempt_at, id) WHERE (status = 'pending'::text);


--
-- Name: offer_campaigns_amazon_tracking_tag_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX offer_campaigns_amazon_tracking_tag_idx ON public.offer_campaigns USING btree (amazon_tracking_tag) WHERE (amazon_tracking_tag IS NOT NULL);


--
-- Name: offer_feedback_events_delivery_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX offer_feedback_events_delivery_idx ON public.offer_feedback_events USING btree (delivery_id, kind, created_at DESC);


--
-- Name: order_sms_budgets_day_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX order_sms_budgets_day_idx ON public.order_sms_budgets USING btree (day);


--
-- Name: partner_feed_runs_feed_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX partner_feed_runs_feed_idx ON public.partner_feed_runs USING btree (feed_id, started_at DESC);


--
-- Name: platform_ledger_idempotency_key_uniq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX platform_ledger_idempotency_key_uniq ON public.platform_ledger USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: policy_notice_deliveries_next_attempt_at_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX policy_notice_deliveries_next_attempt_at_id_idx ON public.policy_notice_deliveries USING btree (next_attempt_at, id) WHERE (status = 'pending'::text);


--
-- Name: policy_notice_deliveries_provider_message_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX policy_notice_deliveries_provider_message_id_idx ON public.policy_notice_deliveries USING btree (provider_message_id) WHERE (provider_message_id IS NOT NULL);


--
-- Name: practice_handoff_codes_link_created_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX practice_handoff_codes_link_created_idx ON public.practice_handoff_codes USING btree (link_id, created_at DESC);


--
-- Name: practice_inbox_messages_recipient_created_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX practice_inbox_messages_recipient_created_idx ON public.practice_inbox_messages USING btree (recipient_user_id, created_at DESC);


--
-- Name: practice_worlds_expiry_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX practice_worlds_expiry_idx ON public.practice_worlds USING btree (last_used_at, practice_world_id) WHERE (status = 'active'::text);


--
-- Name: practice_worlds_one_active_link_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX practice_worlds_one_active_link_idx ON public.practice_worlds USING btree (link_id) WHERE (status = 'active'::text);


--
-- Name: promo_redemption_adjustments_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promo_redemption_adjustments_created ON public.promo_redemption_adjustments USING btree (created_at DESC);


--
-- Name: promo_redemption_adjustments_redemption; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promo_redemption_adjustments_redemption ON public.promo_redemption_adjustments USING btree (redemption_id, created_at DESC);


--
-- Name: promo_redemptions_code_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promo_redemptions_code_user ON public.promo_redemptions USING btree (discount_code_id, user_id) WHERE (status <> 'reversed'::text);


--
-- Name: promo_redemptions_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promo_redemptions_created ON public.promo_redemptions USING btree (created_at DESC);


--
-- Name: promo_redemptions_one_live_per_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX promo_redemptions_one_live_per_reference ON public.promo_redemptions USING btree (surface, reference_id) WHERE (status <> 'reversed'::text);


--
-- Name: promo_redemptions_partially_reversed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promo_redemptions_partially_reversed ON public.promo_redemptions USING btree (status) WHERE ((reversed_cents > 0) AND (status <> 'reversed'::text));


--
-- Name: promo_redemptions_provider; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promo_redemptions_provider ON public.promo_redemptions USING btree (provider_reference) WHERE (provider_reference IS NOT NULL);


--
-- Name: promotion_link_events_business_time; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promotion_link_events_business_time ON public.promotion_link_events USING btree (business_id, occurred_at DESC) WHERE (owner_type = 'business'::text);


--
-- Name: promotion_link_events_dedupe; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX promotion_link_events_dedupe ON public.promotion_link_events USING btree (dedupe_key) WHERE (dedupe_key IS NOT NULL);


--
-- Name: promotion_link_events_helper_time; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promotion_link_events_helper_time ON public.promotion_link_events USING btree (owner_user_id, occurred_at DESC) WHERE (owner_type = 'helper'::text);


--
-- Name: promotion_link_events_visit_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promotion_link_events_visit_account ON public.promotion_link_events USING btree (account_key, occurred_at DESC) WHERE ((event_type = 'visit'::text) AND (account_key IS NOT NULL));


--
-- Name: promotion_link_events_visit_actor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX promotion_link_events_visit_actor ON public.promotion_link_events USING btree (actor_key, occurred_at DESC) WHERE (event_type = 'visit'::text);


--
-- Name: prospect_businesses_country_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX prospect_businesses_country_idx ON public.prospect_businesses USING btree (country, region, postal_code);


--
-- Name: prospect_businesses_usable_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX prospect_businesses_usable_idx ON public.prospect_businesses USING btree (country, category_code) WHERE usable;


--
-- Name: prospect_suppressions_email_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX prospect_suppressions_email_idx ON public.prospect_suppressions USING btree (email_hash) WHERE (email_hash IS NOT NULL);


--
-- Name: prospect_suppressions_lookup_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX prospect_suppressions_lookup_idx ON public.prospect_suppressions USING btree (source, source_record_id, country, normalized_name);


--
-- Name: prospect_suppressions_phone_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX prospect_suppressions_phone_idx ON public.prospect_suppressions USING btree (phone_hash) WHERE (phone_hash IS NOT NULL);


--
-- Name: provisioning_exceptions_open_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX provisioning_exceptions_open_idx ON public.provisioning_exceptions USING btree (status, reported_at) WHERE (status = 'open'::text);


--
-- Name: provisioning_exceptions_request_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX provisioning_exceptions_request_idx ON public.provisioning_exceptions USING btree (request_id, reported_at);


--
-- Name: restaurant_checklist_run_retry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_checklist_run_retry ON public.restaurant_checklist_runs USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: restaurant_gift_card_delivery_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX restaurant_gift_card_delivery_pending ON public.restaurant_gift_card_fulfillments USING btree (next_attempt_at, id) WHERE (status = ANY (ARRAY['pending'::text, 'sending'::text, 'accepted'::text]));


--
-- Name: restaurant_gift_card_provider_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_gift_card_provider_id ON public.restaurant_gift_card_fulfillments USING btree (provider_id) WHERE (provider_id IS NOT NULL);


--
-- Name: restaurant_gift_cards_tenant_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_gift_cards_tenant_id ON public.restaurant_gift_cards USING btree (id, restaurant_id);


--
-- Name: restaurant_gift_provider_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX restaurant_gift_provider_lookup ON public.restaurant_gift_card_fulfillments USING btree (provider_id) WHERE (provider_id IS NOT NULL);


--
-- Name: restaurant_locations_restaurant_id_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_locations_restaurant_id_id ON public.restaurant_locations USING btree (restaurant_id, id);


--
-- Name: restaurant_marketplace_external_store; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_marketplace_external_store ON public.restaurant_delivery_marketplace_integrations USING btree (provider, external_location_id) WHERE (((provider)::text = 'uber_eats'::text) AND ((status)::text = 'enabled'::text));


--
-- Name: restaurant_marketplace_provider_store; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_marketplace_provider_store ON public.restaurant_delivery_marketplace_integrations USING btree (restaurant_id, provider, location_id);


--
-- Name: restaurant_pos_connected_intent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_pos_connected_intent ON public.restaurant_pos_payments USING btree (provider_account_id, provider_payment_intent_id) WHERE ((provider_account_id IS NOT NULL) AND ((payment_type)::text = 'card'::text));


--
-- Name: restaurant_printer_settings_legacy_restaurant_uniq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_printer_settings_legacy_restaurant_uniq ON public.restaurant_printer_settings USING btree (restaurant_id) WHERE (location_id IS NULL);


--
-- Name: restaurant_printer_settings_restaurant_location_uniq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_printer_settings_restaurant_location_uniq ON public.restaurant_printer_settings USING btree (restaurant_id, location_id) WHERE (location_id IS NOT NULL);


--
-- Name: restaurant_screen_outbox_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX restaurant_screen_outbox_pending ON public.restaurant_screen_events USING btree (created_at) WHERE (published_at IS NULL);


--
-- Name: restaurant_screen_ticket_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX restaurant_screen_ticket_review ON public.restaurant_screen_tickets USING btree (restaurant_id, status, created_at);


--
-- Name: restaurant_sop_signature_shadow_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_sop_signature_shadow_key_idx ON public.restaurant_sop_acknowledgements USING btree (signature_encrypted_storage_key) WHERE (signature_encrypted_storage_key IS NOT NULL);


--
-- Name: restaurant_staff_document_retry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_staff_document_retry ON public.restaurant_staff_documents USING btree (restaurant_id, uploaded_by, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: restaurant_staff_documents_encrypted_storage_key_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_staff_documents_encrypted_storage_key_idx ON public.restaurant_staff_documents USING btree (encrypted_storage_key) WHERE (encrypted_storage_key IS NOT NULL);


--
-- Name: restaurant_table_active_seating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_table_active_seating ON public.restaurant_table_seatings USING btree (table_id) WHERE (closed_at IS NULL);


--
-- Name: restaurant_terminal_offline_intent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_terminal_offline_intent ON public.restaurant_terminal_offline_permits USING btree (provider_account_id, provider_payment_intent_id) WHERE (provider_payment_intent_id IS NOT NULL);


--
-- Name: restaurant_terminal_offline_lease_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_terminal_offline_lease_active ON public.restaurant_terminal_offline_leases USING btree (device_id) WHERE (status = 'active'::text);


--
-- Name: restaurant_terminal_offline_lease_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX restaurant_terminal_offline_lease_day ON public.restaurant_terminal_offline_leases USING btree (restaurant_id, location_id, business_date);


--
-- Name: restaurant_terminal_offline_payment_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX restaurant_terminal_offline_payment_open ON public.restaurant_terminal_offline_payments USING btree (restaurant_id, status) WHERE (status = ANY (ARRAY['recorded'::text, 'requires_reconciliation'::text]));


--
-- Name: restaurant_ticket_active_seating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_ticket_active_seating ON public.restaurant_table_seatings USING btree (order_id) WHERE ((closed_at IS NULL) AND (order_id IS NOT NULL));


--
-- Name: restaurant_waitlist_retry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX restaurant_waitlist_retry ON public.restaurant_waitlist_entries USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: safety_sos_unacknowledged; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX safety_sos_unacknowledged ON public.safety_sos_events USING btree (created_at) WHERE (acknowledged_at IS NULL);


--
-- Name: service_account_credentials_business_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX service_account_credentials_business_idx ON public.service_account_credentials USING btree (business_id, created_at DESC) WHERE (business_id IS NOT NULL);


--
-- Name: service_account_credentials_key_hash_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX service_account_credentials_key_hash_idx ON public.service_account_credentials USING btree (key_hash) WHERE (key_hash IS NOT NULL);


--
-- Name: service_account_credentials_owner_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX service_account_credentials_owner_idx ON public.service_account_credentials USING btree (owner_user_id, created_at DESC);


--
-- Name: service_account_credentials_request_uidx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX service_account_credentials_request_uidx ON public.service_account_credentials USING btree (provisioning_request_id) WHERE (provisioning_request_id IS NOT NULL);


--
-- Name: service_account_credentials_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX service_account_credentials_status_idx ON public.service_account_credentials USING btree (status, created_at DESC);


--
-- Name: settings_change_requests_status_effective_at_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX settings_change_requests_status_effective_at_idx ON public.settings_change_requests USING btree (status, effective_at);


--
-- Name: settlement_source_history_record; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX settlement_source_history_record ON public.settlement_source_history USING btree (source_kind, source_id, id);


--
-- Name: settlement_source_history_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX settlement_source_history_scope ON public.settlement_source_history USING btree (source_kind, scope_id, currency_code, id);


--
-- Name: signup_provisioning_decisions_request_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX signup_provisioning_decisions_request_idx ON public.signup_provisioning_decisions USING btree (request_id, created_at);


--
-- Name: signup_provisioning_requests_assigned_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX signup_provisioning_requests_assigned_idx ON public.signup_provisioning_requests USING btree (assigned_reviewer_id) WHERE (status = 'pending'::text);


--
-- Name: signup_provisioning_requests_credential_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX signup_provisioning_requests_credential_idx ON public.signup_provisioning_requests USING btree (service_account_credential_id) WHERE (service_account_credential_id IS NOT NULL);


--
-- Name: signup_provisioning_requests_duplicate_of_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX signup_provisioning_requests_duplicate_of_idx ON public.signup_provisioning_requests USING btree (duplicate_of_id) WHERE (duplicate_of_id IS NOT NULL);


--
-- Name: signup_provisioning_requests_open_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX signup_provisioning_requests_open_idx ON public.signup_provisioning_requests USING btree (user_id, kind) WHERE (status = 'pending'::text);


--
-- Name: signup_provisioning_requests_queue_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX signup_provisioning_requests_queue_idx ON public.signup_provisioning_requests USING btree (status, created_at DESC);


--
-- Name: statement_account_jobs_claim_expired; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_account_jobs_claim_expired ON public.statement_account_jobs USING btree (lease_expires_at) WHERE ((state)::text = 'leased'::text);


--
-- Name: statement_account_jobs_claim_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_account_jobs_claim_pending ON public.statement_account_jobs USING btree (run_id, state) WHERE ((state)::text = 'pending'::text);


--
-- Name: statement_account_jobs_claim_retry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_account_jobs_claim_retry ON public.statement_account_jobs USING btree (next_retry_at) WHERE ((state)::text = 'failed'::text);


--
-- Name: statement_account_jobs_run_state; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_account_jobs_run_state ON public.statement_account_jobs USING btree (run_id, state);


--
-- Name: statement_amendment_proposals_issuance_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_amendment_proposals_issuance_idx ON public.statement_amendment_proposals USING btree (issuance_key);


--
-- Name: statement_amendment_proposals_settlement_document_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_amendment_proposals_settlement_document_idx ON public.statement_amendment_proposals USING btree (settlement_document_id);


--
-- Name: statement_amendment_proposals_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_amendment_proposals_status_idx ON public.statement_amendment_proposals USING btree (status, proposed_at DESC);


--
-- Name: statement_amendment_publication_attempts_proposal_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_amendment_publication_attempts_proposal_idx ON public.statement_amendment_publication_attempts USING btree (proposal_id, attempt DESC);


--
-- Name: statement_amendment_versions_original_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_amendment_versions_original_idx ON public.statement_amendment_versions USING btree (original_document_id, revision_number);


--
-- Name: statement_amendment_versions_proposal_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_amendment_versions_proposal_idx ON public.statement_amendment_versions USING btree (proposal_id);


--
-- Name: statement_amendment_versions_settlement_original_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_amendment_versions_settlement_original_idx ON public.statement_amendment_versions USING btree (settlement_original_document_id, revision_number);


--
-- Name: statement_artifacts_active_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX statement_artifacts_active_identity ON public.statement_artifacts USING btree (snapshot_id, kind, language, rendition_label) WHERE (((state)::text <> 'failed'::text) AND (((kind)::text = 'original'::text) OR (storage_bucket IS NOT NULL)));


--
-- Name: statement_artifacts_settlement_document_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_artifacts_settlement_document_idx ON public.statement_artifacts USING btree (settlement_document_id);


--
-- Name: statement_artifacts_snapshot_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_artifacts_snapshot_idx ON public.statement_artifacts USING btree (snapshot_id, kind, language);


--
-- Name: statement_entry_notes_owner_entry_uidx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX statement_entry_notes_owner_entry_uidx ON public.statement_entry_notes USING btree (user_id, product, entry_id, COALESCE(document_id, ''::text));


--
-- Name: statement_entry_notes_owner_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_entry_notes_owner_idx ON public.statement_entry_notes USING btree (user_id, product, COALESCE(document_id, ''::text), entry_id);


--
-- Name: statement_export_claim_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_export_claim_idx ON public.statement_export_jobs USING btree (state, retry_at, created_at);


--
-- Name: statement_export_fairness_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_export_fairness_idx ON public.statement_export_jobs USING btree (product, account_id, currency_code, updated_at);


--
-- Name: statement_issuance_runs_state; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_issuance_runs_state ON public.statement_issuance_runs USING btree (state);


--
-- Name: statement_outbox_claim; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_outbox_claim ON public.statement_outbox USING btree (created_at) WHERE ((processed_at IS NULL) AND (claimed_at IS NULL));


--
-- Name: statement_outbox_unprocessed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_outbox_unprocessed ON public.statement_outbox USING btree (processed_at) WHERE (processed_at IS NULL);


--
-- Name: statement_publication_attempts_artifact_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_publication_attempts_artifact_idx ON public.statement_publication_attempts USING btree (artifact_id, attempt);


--
-- Name: statement_runs_recovery_scan; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_runs_recovery_scan ON public.statement_issuance_runs USING btree (product, period_from, created_at) WHERE ((state)::text = ANY ((ARRAY['discovering'::character varying, 'running'::character varying])::text[]));


--
-- Name: statement_snapshot_chunks_snapshot_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_snapshot_chunks_snapshot_idx ON public.statement_snapshot_chunks USING btree (snapshot_id, chunk_index);


--
-- Name: statement_snapshots_account_period_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_snapshots_account_period_idx ON public.statement_snapshots USING btree (product, account_id, currency_code, period_to DESC);


--
-- Name: statement_snapshots_approval_status_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX statement_snapshots_approval_status_idx ON public.statement_snapshots USING btree (approval_status, created_at DESC);


--
-- Name: subscriptions_user_active_uniq; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX subscriptions_user_active_uniq ON public.subscriptions USING btree (user_id) WHERE (status = ANY (ARRAY['active'::public.subscription_status, 'trialing'::public.subscription_status]));


--
-- Name: support_ai_pending_content_cache; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX support_ai_pending_content_cache ON public.support_ai_reply_drafts USING btree (business_id, conversation_id, requested_by, language, md5((source_content)::text), created_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: tool_rental_damage_claims_booking_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX tool_rental_damage_claims_booking_idx ON public.tool_rental_damage_claims USING btree (booking_id, created_at DESC);


--
-- Name: tool_rental_damage_claims_one_open_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX tool_rental_damage_claims_one_open_idx ON public.tool_rental_damage_claims USING btree (booking_id) WHERE (status = 'open'::text);


--
-- Name: tool_rental_damage_claims_open_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX tool_rental_damage_claims_open_idx ON public.tool_rental_damage_claims USING btree (booking_id) WHERE (status = 'open'::text);


--
-- Name: tool_rental_escalation_messages_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX tool_rental_escalation_messages_idx ON public.tool_rental_escalation_messages USING btree (escalation_id, created_at);


--
-- Name: tool_rental_escalations_booking_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX tool_rental_escalations_booking_idx ON public.tool_rental_escalations USING btree (booking_id, created_at DESC);


--
-- Name: tool_rental_escalations_one_open_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX tool_rental_escalations_one_open_idx ON public.tool_rental_escalations USING btree (booking_id, opened_by) WHERE (status = ANY (ARRAY['open'::text, 'in_review'::text]));


--
-- Name: tool_rental_followups_owner_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX tool_rental_followups_owner_idx ON public.tool_rental_followups USING btree (owner_id, created_at DESC);


--
-- Name: tool_rental_maintenance_events_tool_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX tool_rental_maintenance_events_tool_idx ON public.tool_rental_maintenance_events USING btree (tool_id, scheduled_date);


--
-- Name: tool_rental_report_evidence_report_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX tool_rental_report_evidence_report_idx ON public.tool_rental_report_evidence USING btree (report_id, created_at);


--
-- Name: tool_rental_safety_documents_tool_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX tool_rental_safety_documents_tool_idx ON public.tool_rental_safety_documents USING btree (tool_id, created_at DESC);


--
-- Name: tracking_consents_subject_key_purpose_id_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX tracking_consents_subject_key_purpose_id_idx ON public.tracking_consents USING btree (subject_key, purpose, id DESC);


--
-- Name: unique_primary_method_per_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX unique_primary_method_per_helper ON public.payout_methods USING btree (helper_id) WHERE (is_primary = true);


--
-- Name: uq_admin_audit_entry_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_admin_audit_entry_hash ON public.admin_audit_log USING btree (entry_hash) WHERE (entry_hash IS NOT NULL);


--
-- Name: uq_admin_passkeys_credential_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_admin_passkeys_credential_active ON public.admin_passkeys USING btree (credential_id) WHERE (revoked_at IS NULL);


--
-- Name: uq_affiliate_payouts_idempotency_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_affiliate_payouts_idempotency_key ON public.affiliate_payouts USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_bbs_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_bbs_email ON public.business_broadcast_suppressions USING btree (business_id, email) WHERE (email IS NOT NULL);


--
-- Name: uq_bbs_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_bbs_user ON public.business_broadcast_suppressions USING btree (business_id, user_id) WHERE (user_id IS NOT NULL);


--
-- Name: uq_booking_update_email_successor_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_booking_update_email_successor_scope ON public.booking_update_email_successor_indexes USING btree (booking_id, link_kind, generation_id, email_blind_index);


--
-- Name: uq_brand_menu_publications_idem; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_brand_menu_publications_idem ON public.brand_menu_publications USING btree (brand_id, idempotency_key);


--
-- Name: uq_brand_menu_publications_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_brand_menu_publications_target ON public.brand_menu_publications USING btree (source_menu_item_id, target_restaurant_id, target_location_id);


--
-- Name: uq_brand_menu_publish_batches_idem; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_brand_menu_publish_batches_idem ON public.brand_menu_publish_batches USING btree (brand_id, idempotency_key);


--
-- Name: uq_brand_menu_rollouts_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_brand_menu_rollouts_open ON public.restaurant_brand_menu_rollouts USING btree (brand_id) WHERE ((status)::text = 'pilot'::text);


--
-- Name: uq_bte_one_open_punch; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_bte_one_open_punch ON public.business_time_entries USING btree (business_id, user_id) WHERE ((clock_in_at IS NOT NULL) AND (clock_out_at IS NULL) AND (voided_at IS NULL));


--
-- Name: uq_btec_one_pending_per_entry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_btec_one_pending_per_entry ON public.business_time_entry_corrections USING btree (entry_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: uq_business_conversations_creator_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_business_conversations_creator_request ON public.business_conversations USING btree (business_id, created_by_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_business_invoices_stripe_payment_intent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_business_invoices_stripe_payment_intent ON public.business_invoices USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);


--
-- Name: uq_business_messages_conversation_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_business_messages_conversation_client_id ON public.business_messages USING btree (conversation_id, client_message_id) WHERE (client_message_id IS NOT NULL);


--
-- Name: uq_business_staff_shifts_career_run; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_business_staff_shifts_career_run ON public.business_staff_shifts USING btree (career_onboarding_run_id) WHERE (career_onboarding_run_id IS NOT NULL);


--
-- Name: uq_career_agency_links_live; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_agency_links_live ON public.career_agency_links USING btree (agency_business_id, client_business_id) WHERE (status = ANY (ARRAY['pending'::text, 'active'::text]));


--
-- Name: uq_career_ai_ranking_blocks_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_ai_ranking_blocks_open ON public.career_ai_ranking_blocks USING btree (scope_type, scope_ref) WHERE (reviewed_at IS NULL);


--
-- Name: uq_career_background_checks_offer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_background_checks_offer ON public.career_background_checks USING btree (offer_id) WHERE (status <> 'cancelled'::text);


--
-- Name: uq_career_background_checks_report; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_background_checks_report ON public.career_background_checks USING btree (provider, provider_report_id) WHERE (provider_report_id IS NOT NULL);


--
-- Name: uq_career_bgc_events_provider; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_bgc_events_provider ON public.career_background_check_events USING btree (provider_event_id) WHERE (provider_event_id IS NOT NULL);


--
-- Name: uq_career_boosts_idem; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_boosts_idem ON public.career_boosts USING btree (business_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_career_boosts_payment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_boosts_payment ON public.career_boosts USING btree (payment_ref) WHERE (payment_ref IS NOT NULL);


--
-- Name: uq_career_company_reviews_author; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_company_reviews_author ON public.career_company_reviews USING btree (business_id, author_user_id) WHERE ((author_user_id IS NOT NULL) AND (status <> 'removed'::text));


--
-- Name: uq_career_employer_follows; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_employer_follows ON public.career_employer_follows USING btree (user_id, COALESCE(business_id, 0), is_platform);


--
-- Name: uq_career_eor_assignment_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_eor_assignment_application ON public.career_eor_assignments USING btree (application_id) WHERE ((application_id IS NOT NULL) AND (status <> 'ended'::text));


--
-- Name: uq_career_hiring_scopes_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_hiring_scopes_active ON public.career_hiring_scopes USING btree (membership_id, scope_level, COALESCE(region_id, (0)::bigint)) WHERE (revoked_at IS NULL);


--
-- Name: uq_career_interviews_room; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_interviews_room ON public.career_interviews USING btree (video_room_key) WHERE (video_room_key IS NOT NULL);


--
-- Name: uq_career_message_reports; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_message_reports ON public.career_message_reports USING btree (message_id, reporter_user_id) WHERE (reporter_user_id IS NOT NULL);


--
-- Name: uq_career_opening_reports_ip; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_opening_reports_ip ON public.career_opening_reports USING btree (opening_id, reporter_ip_hash) WHERE ((reporter_user_id IS NULL) AND (reporter_ip_hash IS NOT NULL) AND (status = 'open'::text));


--
-- Name: uq_career_opening_reports_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_opening_reports_user ON public.career_opening_reports USING btree (opening_id, reporter_user_id) WHERE ((reporter_user_id IS NOT NULL) AND (status = 'open'::text));


--
-- Name: uq_career_retention_rules; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_retention_rules ON public.career_retention_rules USING btree (country, COALESCE(region, ''::text), applies_to);


--
-- Name: uq_career_salary_reports_author; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_career_salary_reports_author ON public.career_salary_reports USING btree (business_id, author_user_id, job_title_norm) WHERE ((author_user_id IS NOT NULL) AND (status = 'published'::text));


--
-- Name: uq_change_request_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_change_request_open ON public.consulting_change_requests USING btree (session_id, request_type, COALESCE(deliverable_id, (0)::bigint)) WHERE ((status)::text = 'pending'::text);


--
-- Name: uq_circle_entries_cycle_member_kind; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_circle_entries_cycle_member_kind ON public.credit_savings_circle_entries USING btree (circle_id, cycle, user_id, kind);


--
-- Name: uq_clinic_invoice_lines_dispense; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_clinic_invoice_lines_dispense ON public.clinic_invoice_lines USING btree (dispense_id) WHERE (dispense_id IS NOT NULL);


--
-- Name: uq_clinic_invoice_lines_lab_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_clinic_invoice_lines_lab_order ON public.clinic_invoice_lines USING btree (lab_order_id) WHERE (lab_order_id IS NOT NULL);


--
-- Name: uq_clinic_lab_tests_name; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_clinic_lab_tests_name ON public.clinic_lab_tests USING btree (clinic_id, lower(name)) WHERE ((deleted_at IS NULL) AND (is_active = true));


--
-- Name: uq_clinic_medications_catalog; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_clinic_medications_catalog ON public.clinic_medications USING btree (clinic_id, lower(name), lower(COALESCE(strength, ''::text)), form) WHERE ((deleted_at IS NULL) AND (is_active = true));


--
-- Name: uq_clinic_payments_credit_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_clinic_payments_credit_reference ON public.clinic_payments USING btree (clinic_id, reference) WHERE ((tender = 'oxsteed_credit'::text) AND (status = 'completed'::text) AND (reference IS NOT NULL));


--
-- Name: uq_consulting_acknowledgment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_consulting_acknowledgment ON public.consulting_confidentiality_acknowledgments USING btree (session_id, user_id);


--
-- Name: uq_consulting_document_share; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_consulting_document_share ON public.consulting_document_shares USING btree (document_id, user_id);


--
-- Name: uq_consulting_participant_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_consulting_participant_active ON public.consulting_session_participants USING btree (session_id, user_id) WHERE (removed_at IS NULL);


--
-- Name: uq_consulting_payments_active_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_consulting_payments_active_session ON public.consulting_payments USING btree (session_scheduled_id) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying])::text[]));


--
-- Name: uq_content_reports_reporter_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_content_reports_reporter_request ON public.content_reports USING btree (reporter_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_conversations_support_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_conversations_support_client_request ON public.conversations USING btree (customer_id, support_client_request_id) WHERE (support_client_request_id IS NOT NULL);


--
-- Name: uq_country_exception_open_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_country_exception_open_email ON public.platform_country_exceptions USING btree (lower(email), feature_key) WHERE ((status = ANY (ARRAY['pending'::text, 'active'::text])) AND (user_id IS NULL));


--
-- Name: uq_country_exception_open_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_country_exception_open_user ON public.platform_country_exceptions USING btree (user_id, feature_key) WHERE ((status = ANY (ARRAY['pending'::text, 'active'::text])) AND (user_id IS NOT NULL));


--
-- Name: uq_credit_card_security_notification; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_card_security_notification ON public.oxsteed_credit_notification_outbox USING btree (card_audit_event_id, user_id) WHERE (card_audit_event_id IS NOT NULL);


--
-- Name: uq_credit_cashout_dispute_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_cashout_dispute_active ON public.credit_cashout_disputes USING btree (cashout_id) WHERE ((status)::text = ANY ((ARRAY['open'::character varying, 'investigating'::character varying])::text[]));


--
-- Name: uq_credit_cashout_partner_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_cashout_partner_idempotency ON public.credit_cashout_requests USING btree (partner_idempotency_key);


--
-- Name: uq_credit_direction_freeze_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_direction_freeze_open ON public.oxsteed_credit_direction_freezes USING btree (direction) WHERE (cleared_at IS NULL);


--
-- Name: uq_credit_disclosure_current; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_disclosure_current ON public.credit_disclosure_versions USING btree (disclosure_kind, language) WHERE ((status)::text = 'published'::text);


--
-- Name: uq_credit_dormancy_case_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_dormancy_case_open ON public.credit_dormancy_cases USING btree (account_id) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'notified'::character varying, 'escheat_due'::character varying, 'escheated'::character varying])::text[]));


--
-- Name: uq_credit_fx_reference_rate_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_fx_reference_rate_day ON public.credit_fx_reference_rates USING btree (source, base_currency, quote_currency, rate_date);


--
-- Name: uq_credit_identity_verification_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_identity_verification_active ON public.oxsteed_credit_identity_verifications USING btree (customer_id) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'verified'::character varying])::text[]));


--
-- Name: uq_credit_kyc_requirement_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_kyc_requirement_open ON public.credit_kyc_requirements USING btree (user_id, trigger) WHERE ((status)::text = 'open'::text);


--
-- Name: uq_credit_limit_rules_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_limit_rules_scope ON public.credit_limit_rules USING btree (scope, scope_code, COALESCE((kyc_tier)::integer, '-1'::integer), limit_key);


--
-- Name: uq_credit_lots_originating_transaction; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_lots_originating_transaction ON public.oxsteed_credit_balance_lots USING btree (originating_transaction_id) WHERE (originating_transaction_id IS NOT NULL);


--
-- Name: uq_credit_lots_topup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_lots_topup ON public.oxsteed_credit_balance_lots USING btree (topup_id) WHERE (topup_id IS NOT NULL);


--
-- Name: uq_credit_notice_overrides_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_notice_overrides_active ON public.credit_notice_overrides USING btree (notice_key, language) WHERE (active = true);


--
-- Name: uq_credit_participants_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_participants_business ON public.credit_participants USING btree (participant_type, business_id) WHERE (business_id IS NOT NULL);


--
-- Name: uq_credit_participants_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_participants_restaurant ON public.credit_participants USING btree (participant_type, restaurant_id) WHERE (restaurant_id IS NOT NULL);


--
-- Name: uq_credit_participants_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_participants_user ON public.credit_participants USING btree (participant_type, user_id) WHERE (user_id IS NOT NULL);


--
-- Name: uq_credit_payout_destinations_live; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_payout_destinations_live ON public.credit_payout_destinations USING btree (user_id, account_fingerprint) WHERE ((status)::text = ANY (ARRAY[('pending_verification'::character varying)::text, ('verified'::character varying)::text, ('held_for_review'::character varying)::text]));


--
-- Name: uq_credit_rail_freeze_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_rail_freeze_open ON public.oxsteed_credit_rail_freezes USING btree ((1)) WHERE (cleared_at IS NULL);


--
-- Name: uq_credit_reservations_active_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_reservations_active_reference ON public.oxsteed_credit_reservations USING btree (reference_type, reference_id) WHERE ((status)::text = 'active'::text);


--
-- Name: uq_credit_sanctions_request_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_sanctions_request_open ON public.credit_sanctions_screening_requests USING btree (subject_type, subject_id) WHERE (processed_at IS NULL);


--
-- Name: uq_credit_savings_circles_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_savings_circles_idempotency ON public.credit_savings_circles USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_credit_wind_down_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_wind_down_active ON public.credit_wind_down_plans USING btree ((true)) WHERE ((status)::text = 'active'::text);


--
-- Name: uq_credit_wind_down_instruction; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_credit_wind_down_instruction ON public.credit_wind_down_holders USING btree (instruction_id) WHERE (instruction_id IS NOT NULL);


--
-- Name: uq_declared_cash_tips_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_declared_cash_tips_idempotency ON public.restaurant_declared_cash_tips USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_delivery_phone_relay_active_stop; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_delivery_phone_relay_active_stop ON public.delivery_phone_relays USING btree (delivery_job_id, stop_id, driver_user_id) WHERE (((status)::text = 'active'::text) AND (stop_id IS NOT NULL));


--
-- Name: uq_direct_customer_locations_default; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_direct_customer_locations_default ON public.direct_customer_locations USING btree (user_id) WHERE (is_default = true);


--
-- Name: uq_direct_request_messages_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_direct_request_messages_client_id ON public.direct_request_messages USING btree (quote_request_id, client_message_id) WHERE (client_message_id IS NOT NULL);


--
-- Name: uq_dispute_appeals_one_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_dispute_appeals_one_pending ON public.dispute_appeals USING btree (dispute_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: uq_dispute_evidence_submission_part; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_dispute_evidence_submission_part ON public.dispute_evidence USING btree (dispute_id, submitted_by, client_request_id, submission_part) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_dispute_messages_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_dispute_messages_client_id ON public.dispute_messages USING btree (dispute_id, client_message_id) WHERE (client_message_id IS NOT NULL);


--
-- Name: uq_dispute_messages_dispute_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_dispute_messages_dispute_key ON public.oxsteed_credit_dispute_messages USING btree (dispute_id, idempotency_key);


--
-- Name: uq_disputes_job_client_request_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_disputes_job_client_request_id ON public.disputes USING btree (job_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_expenses_user_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_expenses_user_client_id ON public.expenses USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: uq_food_order_quotes_payment_intent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_food_order_quotes_payment_intent ON public.food_order_quotes USING btree (payment_intent_id) WHERE (payment_intent_id IS NOT NULL);


--
-- Name: uq_food_orders_stripe_payment_intent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_food_orders_stripe_payment_intent ON public.food_orders USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);


--
-- Name: uq_food_restaurant_customer_messages_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_food_restaurant_customer_messages_client_id ON public.food_restaurant_customer_messages USING btree (restaurant_id, customer_user_id, client_message_id) WHERE (client_message_id IS NOT NULL);


--
-- Name: uq_food_restaurant_reports_client_request_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_food_restaurant_reports_client_request_id ON public.food_restaurant_reports USING btree (client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_food_wallet_hold_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_food_wallet_hold_idempotency ON public.food_customer_wallet_holds USING btree (account_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_franchise_contact_directory_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_franchise_contact_directory_user ON public.franchise_contact_directory USING btree (application_id, contact_user_id) WHERE (contact_user_id IS NOT NULL);


--
-- Name: uq_franchise_handoffs_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_franchise_handoffs_pending ON public.franchise_handoffs USING btree (application_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: uq_franchise_interview_booked_per_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_franchise_interview_booked_per_application ON public.franchise_interview_slots USING btree (application_id) WHERE ((status)::text = 'booked'::text);


--
-- Name: uq_franchise_standard_scope_guide; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_franchise_standard_scope_guide ON public.franchise_standards USING btree (COALESCE((application_id)::text, ''::text), guide_id);


--
-- Name: uq_franchise_territory_invitation_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_franchise_territory_invitation_pending ON public.franchise_territory_invitations USING btree (application_id, lower(email)) WHERE ((status)::text = 'invited'::text);


--
-- Name: uq_guest_profile_chat_inbound_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_guest_profile_chat_inbound_client_request ON public.guest_profile_chat_inbound USING btree (client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_guest_profile_chat_messages_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_guest_profile_chat_messages_client_id ON public.guest_profile_chat_messages USING btree (session_id, client_message_id) WHERE (client_message_id IS NOT NULL);


--
-- Name: uq_helper_business_records_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_helper_business_records_active ON public.helper_business_records USING btree (helper_id, business_id) WHERE (revoked_at IS NULL);


--
-- Name: uq_helper_skill_endorsements_client_skill; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_helper_skill_endorsements_client_skill ON public.helper_skill_endorsements USING btree (endorser_id, helper_skill_id);


--
-- Name: uq_invest_applications_live; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_invest_applications_live ON public.investment_participation_applications USING btree (user_id, opportunity_id) WHERE ((status)::text = ANY ((ARRAY['draft'::character varying, 'submitted'::character varying, 'under_review'::character varying, 'approved'::character varying])::text[]));


--
-- Name: uq_invoices_recurring_period; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_invoices_recurring_period ON public.business_invoices USING btree (recurring_billing_id, billing_period_start) WHERE ((recurring_billing_id IS NOT NULL) AND (billing_period_start IS NOT NULL) AND ((status)::text <> 'cancelled'::text));


--
-- Name: uq_job_change_requests_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_job_change_requests_client_request ON public.job_change_requests USING btree (job_id, proposed_by, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_job_change_requests_open_per_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_job_change_requests_open_per_job ON public.job_change_requests USING btree (job_id) WHERE (status = 'proposed'::text);


--
-- Name: uq_job_credit_payments_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_job_credit_payments_active ON public.job_credit_payments USING btree (job_id) WHERE ((status)::text = 'held'::text);


--
-- Name: uq_job_event_outbox_pending_coalesce; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_job_event_outbox_pending_coalesce ON public.job_event_outbox USING btree (coalesce_key) WHERE (((status)::text = 'pending'::text) AND (coalesce_key IS NOT NULL));


--
-- Name: uq_job_rail_switch_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_job_rail_switch_pending ON public.job_rail_switch_requests USING btree (job_id) WHERE ((status)::text = 'pending'::text);


--
-- Name: uq_job_reschedule_proposals_open_per_side; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_job_reschedule_proposals_open_per_side ON public.job_reschedule_proposals USING btree (job_id, proposed_by) WHERE (status = 'proposed'::text);


--
-- Name: uq_job_user_reports_reporter_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_job_user_reports_reporter_request ON public.job_user_reports USING btree (reporter_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_learner_revision_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_learner_revision_one_open ON public.learner_practice_revision_requests USING btree (submission_id) WHERE (status = 'open'::text);


--
-- Name: uq_lender_payout_sweep_failure_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_lender_payout_sweep_failure_open ON public.lender_payout_sweep_failures USING btree (scheduled_payout_id) WHERE (resolved_at IS NULL);


--
-- Name: uq_lgai_pending_dedupe; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_lgai_pending_dedupe ON public.learn_guide_ai_suggestions USING btree (guide_id, kind, lower(name)) WHERE (status = 'pending'::text);


--
-- Name: uq_lgv_guide_url; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_lgv_guide_url ON public.learn_guide_videos USING btree (guide_id, video_url);


--
-- Name: uq_lgvf_video_user_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_lgvf_video_user_open ON public.learn_guide_video_flags USING btree (video_id, user_id) WHERE (status = 'open'::text);


--
-- Name: uq_lgvs_guide_url_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_lgvs_guide_url_pending ON public.learn_guide_video_submissions USING btree (guide_id, video_url) WHERE (status = 'pending'::text);


--
-- Name: uq_logistics_buyer_quotes_subject_version; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_logistics_buyer_quotes_subject_version ON public.logistics_buyer_quotes USING btree (subject_type, COALESCE(purchase_order_id, 0), COALESCE(participant_id, 0), version);


--
-- Name: uq_logistics_payment_attempts_settled_quote; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_logistics_payment_attempts_settled_quote ON public.logistics_payment_attempts USING btree (subject_type, COALESCE(purchase_order_id, 0), COALESCE(participant_id, 0), installment, quote_id) WHERE (status = 'succeeded'::text);


--
-- Name: uq_logistics_review_exceptions_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_logistics_review_exceptions_open ON public.logistics_review_exceptions USING btree (pooled_order_id, exception_type) WHERE (status = 'open'::text);


--
-- Name: uq_main_app_payment_disputes_client_request_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_main_app_payment_disputes_client_request_id ON public.main_app_payment_disputes USING btree (client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_main_app_payout_requests_user_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_main_app_payout_requests_user_idempotency ON public.main_app_payout_requests USING btree (user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_marketplace_manual_confirmation_live; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_marketplace_manual_confirmation_live ON public.marketplace_manual_payments USING btree (confirmation_fingerprint) WHERE ((confirmation_fingerprint IS NOT NULL) AND ((status)::text = ANY ((ARRAY['pending_confirmation'::character varying, 'confirmed'::character varying])::text[])));


--
-- Name: uq_marketplace_manual_proof_live; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_marketplace_manual_proof_live ON public.marketplace_manual_payments USING btree (proof_fingerprint) WHERE ((proof_fingerprint IS NOT NULL) AND ((status)::text = ANY ((ARRAY['pending_confirmation'::character varying, 'confirmed'::character varying])::text[])));


--
-- Name: uq_marketplace_suborders_order_seller; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_marketplace_suborders_order_seller ON public.marketplace_suborders USING btree (order_id, seller_business_id) WHERE (seller_business_id IS NOT NULL);


--
-- Name: uq_marketplace_suborders_order_sellerless; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_marketplace_suborders_order_sellerless ON public.marketplace_suborders USING btree (order_id) WHERE (seller_business_id IS NULL);


--
-- Name: uq_media_creator_gigs_credit_transaction; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_creator_gigs_credit_transaction ON public.media_creator_gigs USING btree (credit_transaction_id) WHERE (credit_transaction_id IS NOT NULL);


--
-- Name: uq_media_creator_gigs_owner_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_creator_gigs_owner_idempotency ON public.media_creator_gigs USING btree (owner_user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_media_creator_sponsorships_credit_transaction; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_creator_sponsorships_credit_transaction ON public.media_creator_sponsorships USING btree (credit_transaction_id) WHERE (credit_transaction_id IS NOT NULL);


--
-- Name: uq_media_creator_sponsorships_sponsor_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_creator_sponsorships_sponsor_idempotency ON public.media_creator_sponsorships USING btree (sponsor_user_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_media_creator_tips_credit_transaction; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_creator_tips_credit_transaction ON public.media_creator_tips USING btree (credit_transaction_id) WHERE (credit_transaction_id IS NOT NULL);


--
-- Name: uq_media_creator_work_reviews_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_creator_work_reviews_open ON public.media_creator_work_reviews USING btree (kind, reference_id) WHERE (status = 'open'::text);


--
-- Name: uq_media_post_boosts_credit_transaction; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_post_boosts_credit_transaction ON public.media_post_boosts USING btree (credit_transaction_id) WHERE (credit_transaction_id IS NOT NULL);


--
-- Name: uq_media_posts_actor_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_posts_actor_client_request ON public.media_posts USING btree (actor_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_media_posts_restaurant_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_posts_restaurant_source ON public.media_posts USING btree (source_restaurant_media_id) WHERE (source_restaurant_media_id IS NOT NULL);


--
-- Name: uq_media_verification_requests_active_entity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_media_verification_requests_active_entity ON public.media_verification_requests USING btree (requester_user_id, entity_type, entity_id) WHERE ((status)::text = ANY ((ARRAY['submitted'::character varying, 'in_review'::character varying])::text[]));


--
-- Name: uq_messages_conversation_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_messages_conversation_client_id ON public.messages USING btree (conversation_id, client_message_id) WHERE (client_message_id IS NOT NULL);


--
-- Name: uq_notifications_delivery_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_notifications_delivery_key ON public.notifications USING btree (delivery_key) WHERE (delivery_key IS NOT NULL);


--
-- Name: uq_oxsteed_credit_account_number; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_account_number ON public.oxsteed_credit_accounts USING btree (account_number) WHERE (account_number IS NOT NULL);


--
-- Name: uq_oxsteed_credit_active_dispute; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_active_dispute ON public.oxsteed_credit_disputes USING btree (transaction_id) WHERE ((status)::text = ANY ((ARRAY['open'::character varying, 'in_review'::character varying])::text[]));


--
-- Name: uq_oxsteed_credit_agreement_creation_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_agreement_creation_idempotency ON public.oxsteed_credit_partner_agreements USING btree (creation_idempotency_key) WHERE (creation_idempotency_key IS NOT NULL);


--
-- Name: uq_oxsteed_credit_audit_event_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_audit_event_hash ON public.oxsteed_credit_audit_events USING btree (event_hash);


--
-- Name: uq_oxsteed_credit_currency_quote_provider_ref; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_currency_quote_provider_ref ON public.oxsteed_credit_currency_quotes USING btree (provider, provider_quote_reference);


--
-- Name: uq_oxsteed_credit_customer_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_customer_account ON public.oxsteed_credit_accounts USING btree (customer_id, currency_code) WHERE ((account_type)::text = 'customer_wallet'::text);


--
-- Name: uq_oxsteed_credit_dispute_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_dispute_idempotency ON public.oxsteed_credit_disputes USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_oxsteed_credit_fee_schedule_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_fee_schedule_active ON public.oxsteed_credit_fee_schedule USING btree (operation_type, currency_code) WHERE (is_active AND (effective_to IS NULL));


--
-- Name: uq_oxsteed_credit_food_order_purchase_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_food_order_purchase_reference ON public.oxsteed_credit_transactions USING btree (reference_type, reference_id) WHERE (((status)::text = 'posted'::text) AND ((transaction_type)::text = 'purchase'::text) AND ((reference_type)::text = 'food_order'::text) AND (NOT purchase_reference_uniqueness_legacy));


--
-- Name: uq_oxsteed_credit_hold_notification; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_hold_notification ON public.oxsteed_credit_notification_outbox USING btree (hold_id, user_id, event_type) WHERE (hold_id IS NOT NULL);


--
-- Name: uq_oxsteed_credit_member_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_member_code ON public.oxsteed_credit_member_codes USING btree (member_code);


--
-- Name: uq_oxsteed_credit_one_active_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_one_active_agreement ON public.oxsteed_credit_partner_agreements USING btree (partner_id) WHERE ((status)::text = 'active'::text);


--
-- Name: uq_oxsteed_credit_partner_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_partner_account ON public.oxsteed_credit_accounts USING btree (partner_id, currency_code) WHERE ((account_type)::text = 'partner_payable'::text);


--
-- Name: uq_oxsteed_credit_partner_reserve_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_partner_reserve_account ON public.oxsteed_credit_accounts USING btree (partner_id, currency_code) WHERE ((account_type)::text = 'partner_reserve'::text);


--
-- Name: uq_oxsteed_credit_platform_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_platform_account ON public.oxsteed_credit_accounts USING btree (account_type, currency_code) WHERE ((account_type)::text = ANY ((ARRAY['platform_treasury'::character varying, 'platform_revenue'::character varying])::text[]));


--
-- Name: uq_oxsteed_credit_reserve_default_policy; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_reserve_default_policy ON public.oxsteed_credit_reserve_policies USING btree (currency_code) WHERE (is_default AND (partner_id IS NULL));


--
-- Name: uq_oxsteed_credit_reserve_funding_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_reserve_funding_open ON public.oxsteed_credit_reserve_funding_requirements USING btree (partner_id, currency_code) WHERE ((status)::text = 'open'::text);


--
-- Name: uq_oxsteed_credit_restaurant_sub_bank; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_restaurant_sub_bank ON public.oxsteed_credit_accounts USING btree (restaurant_id, currency_code) WHERE ((account_type)::text = 'restaurant_sub_bank'::text);


--
-- Name: uq_oxsteed_credit_station_float_liability_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_station_float_liability_account ON public.oxsteed_credit_accounts USING btree (account_type, currency_code) WHERE ((account_type)::text = 'station_float_liability'::text);


--
-- Name: uq_oxsteed_credit_unclaimed_property_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_oxsteed_credit_unclaimed_property_account ON public.oxsteed_credit_accounts USING btree (account_type, currency_code) WHERE ((account_type)::text = 'unclaimed_property'::text);


--
-- Name: uq_pay_run_carry_forward_correction_hours; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_pay_run_carry_forward_correction_hours ON public.restaurant_pay_run_carry_forwards USING btree (source_pay_run_id, staff_user_id) WHERE ((input_type)::text = 'correction_hours'::text);


--
-- Name: uq_pay_run_disbursements_live_line; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_pay_run_disbursements_live_line ON public.restaurant_pay_run_disbursements USING btree (pay_run_line_id) WHERE ((status)::text = 'recorded'::text);


--
-- Name: uq_payout_transactions_idempotency_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_payout_transactions_idempotency_key ON public.payout_transactions USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_platform_feature_grants_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_platform_feature_grants_active ON public.platform_feature_grants USING btree (feature_key, user_id) WHERE (revoked_at IS NULL);


--
-- Name: uq_platform_feature_invite_requests_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_platform_feature_invite_requests_pending ON public.platform_feature_invite_requests USING btree (feature_key, user_id) WHERE (status = ANY (ARRAY['pending'::text, 'pending_second_approval'::text, 'awaiting_identity'::text]));


--
-- Name: uq_platform_feature_invites_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_platform_feature_invites_code ON public.platform_feature_invites USING btree (feature_key, code_hash);


--
-- Name: uq_platform_feature_legal_hold_clears_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_platform_feature_legal_hold_clears_pending ON public.platform_feature_legal_hold_clears USING btree (feature_key) WHERE (status = 'pending_second_approval'::text);


--
-- Name: uq_platform_feature_level_changes_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_platform_feature_level_changes_pending ON public.platform_feature_level_changes USING btree (feature_key) WHERE (status = 'pending_second_approval'::text);


--
-- Name: uq_platform_sector_grants_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_platform_sector_grants_active ON public.platform_sector_grants USING btree (sector_key, user_id) WHERE (revoked_at IS NULL);


--
-- Name: uq_platform_sector_invites_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_platform_sector_invites_code ON public.platform_sector_invites USING btree (code_hash);


--
-- Name: uq_platform_sector_level_changes_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_platform_sector_level_changes_pending ON public.platform_sector_level_changes USING btree (sector_key) WHERE (status = 'pending_second_approval'::text);


--
-- Name: uq_pricing_rules_channel_version_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_pricing_rules_channel_version_scope ON public.pricing_rules USING btree (channel, version, COALESCE(country, ''::character varying), COALESCE(currency, ''::character varying));


--
-- Name: uq_privacy_erasure_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_privacy_erasure_open ON public.privacy_erasure_requests USING btree (user_id) WHERE ((status)::text = ANY ((ARRAY['requested'::character varying, 'processing'::character varying])::text[]));


--
-- Name: uq_property_turnover_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_property_turnover_open ON public.property_turnovers USING btree (unit_id) WHERE ((status)::text = ANY ((ARRAY['open'::character varying, 'ready'::character varying])::text[]));


--
-- Name: uq_property_work_order_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_property_work_order_open ON public.property_work_orders USING btree (request_id) WHERE ((status)::text = 'issued'::text);


--
-- Name: uq_pulse_score_events_user_event_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_pulse_score_events_user_event_source ON public.pulse_score_events USING btree (user_id, event_type, source_id) WHERE (source_id IS NOT NULL);


--
-- Name: uq_quote_requests_public_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_quote_requests_public_reference ON public.quote_requests USING btree (public_reference);


--
-- Name: uq_recon_exceptions_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_recon_exceptions_open ON public.reconciliation_exceptions USING btree (domain, reference_id) WHERE (status = ANY (ARRAY['open'::text, 'acknowledged'::text]));


--
-- Name: uq_release_history_auto_deployed_sha; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_release_history_auto_deployed_sha ON public.release_history USING btree (commit_sha) WHERE ((status = 'deployed'::text) AND (source = 'auto'::text));


--
-- Name: uq_restaurant_brands_slug; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_brands_slug ON public.restaurant_brands USING btree (lower((slug)::text));


--
-- Name: uq_restaurant_channel_pauses_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_channel_pauses_active ON public.restaurant_channel_pauses USING btree (restaurant_id, channel, COALESCE(location_id, (0)::bigint)) WHERE (cleared_at IS NULL);


--
-- Name: uq_restaurant_daily_counters_location_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_daily_counters_location_date ON public.restaurant_daily_counters USING btree (restaurant_id, location_id, business_date) WHERE (location_id IS NOT NULL);


--
-- Name: uq_restaurant_daily_counters_restaurant_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_daily_counters_restaurant_date ON public.restaurant_daily_counters USING btree (restaurant_id, business_date) WHERE (location_id IS NULL);


--
-- Name: uq_restaurant_devices_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_devices_source ON public.restaurant_devices USING btree (restaurant_id, source_key);


--
-- Name: uq_restaurant_exception_snoozes_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_exception_snoozes_active ON public.restaurant_exception_snoozes USING btree (restaurant_id, exception_key) WHERE (cleared_at IS NULL);


--
-- Name: uq_restaurant_fx_policies_brand; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_fx_policies_brand ON public.restaurant_fx_policies USING btree (brand_id) WHERE (brand_id IS NOT NULL);


--
-- Name: uq_restaurant_fx_policies_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_fx_policies_restaurant ON public.restaurant_fx_policies USING btree (restaurant_id) WHERE (restaurant_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_adjustment_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_adjustment_operation ON public.restaurant_inventory_adjustments USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_areas_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_areas_operation ON public.restaurant_inventory_storage_areas USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_count_sessions_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_count_sessions_operation ON public.restaurant_inventory_count_sessions USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_issue_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_issue_operation ON public.restaurant_inventory_supplier_issues USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_items_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_items_operation ON public.restaurant_inventory_items USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_lots_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_lots_operation ON public.restaurant_inventory_lots USING btree (restaurant_id, lot_operation_id) WHERE (lot_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_recalls_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_recalls_operation ON public.restaurant_inventory_recalls USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_receipt_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_receipt_operation ON public.restaurant_inventory_receipts USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_receipts_supplier_invoice; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_receipts_supplier_invoice ON public.restaurant_inventory_receipts USING btree (restaurant_id, COALESCE((supplier_id)::text, ('name:'::text || lower(btrim((supplier_name)::text)))), lower(btrim((invoice_number)::text))) WHERE ((invoice_number IS NOT NULL) AND (btrim((invoice_number)::text) <> ''::text) AND ((status)::text <> ALL ((ARRAY['rejected'::character varying, 'cancelled'::character varying])::text[])));


--
-- Name: uq_restaurant_inventory_request_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_request_operation ON public.restaurant_inventory_purchase_requests USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_suppliers_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_suppliers_operation ON public.restaurant_inventory_suppliers USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_transfer_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_transfer_operation ON public.restaurant_inventory_transfers USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_inventory_transfer_receipt_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_inventory_transfer_receipt_operation ON public.restaurant_inventory_transfer_receipts USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: uq_restaurant_labor_jurisdictions_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_labor_jurisdictions_location ON public.restaurant_labor_jurisdictions USING btree (restaurant_id, location_id) WHERE is_active;


--
-- Name: uq_restaurant_location_closure_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_location_closure_open ON public.restaurant_location_closures USING btree (location_id) WHERE (reopened_at IS NULL);


--
-- Name: uq_restaurant_location_memberships_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_location_memberships_active ON public.restaurant_location_memberships USING btree (restaurant_id, location_id, membership_id) WHERE ((status)::text = 'active'::text);


--
-- Name: uq_restaurant_locations_store_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_locations_store_code ON public.restaurant_locations USING btree (restaurant_id, store_code) WHERE (store_code IS NOT NULL);


--
-- Name: uq_restaurant_media_flags_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_media_flags_open ON public.restaurant_media_flags USING btree (media_id, user_id) WHERE (status = 'open'::text);


--
-- Name: uq_restaurant_media_jobs_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_media_jobs_active ON public.restaurant_media_processing_jobs USING btree (media_id, job_type) WHERE (status = ANY (ARRAY['queued'::text, 'running'::text]));


--
-- Name: uq_restaurant_order_transfer_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_order_transfer_open ON public.restaurant_order_transfers USING btree (order_id) WHERE ((status)::text = 'requested'::text);


--
-- Name: uq_restaurant_purchase_requests_auto_reorder_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_purchase_requests_auto_reorder_open ON public.restaurant_inventory_purchase_requests USING btree (restaurant_id, auto_reorder_key) WHERE ((auto_reorder_key IS NOT NULL) AND ((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'ordered'::character varying, 'partially_received'::character varying])::text[])));


--
-- Name: uq_restaurant_regions_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_regions_code ON public.restaurant_regions USING btree (restaurant_id, lower((code)::text));


--
-- Name: uq_restaurant_regions_name; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_regions_name ON public.restaurant_regions USING btree (restaurant_id, lower((name)::text));


--
-- Name: uq_restaurant_reservation_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_reservation_idempotency ON public.restaurant_reservations USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_restaurant_shift_checkin_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_shift_checkin_open ON public.restaurant_shift_checkins USING btree (restaurant_id, user_id) WHERE (ended_at IS NULL);


--
-- Name: uq_restaurant_staff_pins_owner_store; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_staff_pins_owner_store ON public.restaurant_staff_pins USING btree (restaurant_id, staff_user_id, location_id) NULLS NOT DISTINCT WHERE (staff_user_id IS NOT NULL);


--
-- Name: uq_restaurant_staff_pins_store_digest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_staff_pins_store_digest ON public.restaurant_staff_pins USING btree (restaurant_id, pin_digest, location_id) NULLS NOT DISTINCT WHERE ((is_active = true) AND (pin_digest IS NOT NULL));


--
-- Name: uq_restaurant_support_attachment_shadow; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_support_attachment_shadow ON public.restaurant_support_case_attachments USING btree (encrypted_storage_key) WHERE (encrypted_storage_key IS NOT NULL);


--
-- Name: uq_restaurant_support_case_messages_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_support_case_messages_client_id ON public.restaurant_support_case_messages USING btree (case_id, client_message_id) WHERE (client_message_id IS NOT NULL);


--
-- Name: uq_restaurant_support_cases_client_request_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_support_cases_client_request_id ON public.restaurant_support_cases USING btree (client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_restaurant_tables_location_name; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_tables_location_name ON public.restaurant_tables USING btree (restaurant_id, location_id, lower((name)::text));


--
-- Name: uq_restaurant_tables_restaurant_id_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_restaurant_tables_restaurant_id_id ON public.restaurant_tables USING btree (restaurant_id, id);


--
-- Name: uq_review_reports_reporter_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_review_reports_reporter_request ON public.review_reports USING btree (reported_by, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_runner_tasks_delivery_per_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_runner_tasks_delivery_per_order ON public.restaurant_runner_tasks USING btree (restaurant_id, food_order_id) WHERE (((task_type)::text = 'Delivery'::text) AND (food_order_id IS NOT NULL));


--
-- Name: uq_settlement_statement_docs_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_settlement_statement_docs_business ON public.settlement_statement_documents USING btree (scope_business_id, currency_code, period_from, period_to) WHERE ((product)::text = 'business'::text);


--
-- Name: uq_settlement_statement_docs_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_settlement_statement_docs_helper ON public.settlement_statement_documents USING btree (scope_helper_user_id, currency_code, period_from, period_to) WHERE ((product)::text = 'helper_earnings'::text);


--
-- Name: uq_settlement_statement_docs_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_settlement_statement_docs_restaurant ON public.settlement_statement_documents USING btree (scope_restaurant_id, currency_code, period_from, period_to) WHERE ((product)::text = 'restaurant_settlement'::text);


--
-- Name: uq_shift_ledger_dispute_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_shift_ledger_dispute_open ON public.restaurant_shift_ledger_disputes USING btree (ledger_event_id) WHERE ((status)::text = 'open'::text);


--
-- Name: uq_shift_ledger_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_shift_ledger_idempotency ON public.restaurant_shift_ledger_events USING btree (business_id, idempotency_key);


--
-- Name: uq_statement_amendment_versions_settlement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_statement_amendment_versions_settlement ON public.statement_amendment_versions USING btree (settlement_original_document_id, revision_number) WHERE (settlement_original_document_id IS NOT NULL);


--
-- Name: uq_station_float_active_line; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_station_float_active_line ON public.credit_station_float_lines USING btree (station_id, currency_code) WHERE ((status)::text = 'active'::text);


--
-- Name: uq_store_hub_offline_sales_idem; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_store_hub_offline_sales_idem ON public.store_hub_offline_sales USING btree (restaurant_id, idempotency_key);


--
-- Name: uq_store_hub_offline_sales_uuid; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_store_hub_offline_sales_uuid ON public.store_hub_offline_sales USING btree (restaurant_id, hub_sale_uuid);


--
-- Name: uq_support_channel_external_message; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_support_channel_external_message ON public.support_conversation_messages USING btree (channel, external_message_id) WHERE (external_message_id IS NOT NULL);


--
-- Name: uq_support_conversation_messages_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_support_conversation_messages_client_id ON public.support_conversation_messages USING btree (conversation_id, client_message_id) WHERE (client_message_id IS NOT NULL);


--
-- Name: uq_support_conversations_case_number; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_support_conversations_case_number ON public.support_conversations USING btree (case_number);


--
-- Name: uq_support_conversations_client_request_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_support_conversations_client_request_id ON public.support_conversations USING btree (client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: uq_telematics_conn_provider_vehicle; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_telematics_conn_provider_vehicle ON public.delivery_telematics_connections USING btree (provider, vehicle_id) WHERE (vehicle_id IS NOT NULL);


--
-- Name: uq_tracking_assignment_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_tracking_assignment_active ON public.delivery_tracking_assignments USING btree (delivery_job_id) WHERE ((status)::text = 'active'::text);


--
-- Name: uq_tracking_consent_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_tracking_consent_active ON public.delivery_tracking_consent USING btree (delivery_job_id, driver_user_id) WHERE (revoked_at IS NULL);


--
-- Name: uq_tracking_events_provider; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_tracking_events_provider ON public.delivery_tracking_events USING btree (provider, provider_event_id) WHERE ((provider IS NOT NULL) AND (provider_event_id IS NOT NULL));


--
-- Name: uq_training_auto_assign_rule; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_training_auto_assign_rule ON public.restaurant_training_auto_assign_rules USING btree (module_id, COALESCE(target_role, ''::character varying));


--
-- Name: uq_treasury_journal_entries_idempotency_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_treasury_journal_entries_idempotency_key ON public.treasury_journal_entries USING btree (idempotency_key);


--
-- Name: uq_user_legal_acceptances_user_doc_version; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_user_legal_acceptances_user_doc_version ON public.user_legal_acceptances USING btree (user_id, document_type, version_number) WHERE (document_type IS NOT NULL);


--
-- Name: uq_user_passkeys_credential_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_user_passkeys_credential_active ON public.user_passkeys USING btree (credential_id) WHERE (revoked_at IS NULL);


--
-- Name: uq_user_vehicles_per_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_user_vehicles_per_user ON public.user_vehicles USING btree (user_id, make_id, model_id, COALESCE((year)::integer, 0));


--
-- Name: uq_user_vehicles_user_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_user_vehicles_user_client_id ON public.user_vehicles USING btree (user_id, client_id) WHERE (client_id IS NOT NULL);


--
-- Name: uq_users_contact_successor_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_users_contact_successor_email ON public.user_contact_successor_indexes USING btree (generation_id, email_blind_index);


--
-- Name: uq_users_email_blind_index_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_users_email_blind_index_active ON public.users USING btree (email_blind_index) WHERE ((email_blind_index IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: uq_users_email_lower; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_users_email_lower ON public.users USING btree (lower((email)::text));


--
-- Name: uq_verification_event_ledger_session_result; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_verification_event_ledger_session_result ON public.verification_event_ledger USING btree (provider, provider_session_hash, result) WHERE (provider_session_hash IS NOT NULL);


--
-- Name: uq_verify_embedding_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_verify_embedding_active ON public.verify_embeddings USING btree (identity_id, purpose, COALESCE(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE (deleted_at IS NULL);


--
-- Name: uq_verify_embedding_tenant_subject; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_verify_embedding_tenant_subject ON public.verify_embeddings USING btree (tenant_id, subject_ref_hash, purpose) WHERE ((subject_ref_hash IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: uq_verify_events_idem; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_verify_events_idem ON public.verify_events USING btree (tenant_id, idempotency_key) WHERE ((tenant_id IS NOT NULL) AND (idempotency_key IS NOT NULL));


--
-- Name: uq_verify_print_jobs_credential; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_verify_print_jobs_credential ON public.verify_print_jobs USING btree (credential_id);


--
-- Name: uq_verify_provider_sessions_idem; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_verify_provider_sessions_idem ON public.verify_provider_sessions USING btree (tenant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: uq_verify_provider_sessions_provider; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX uq_verify_provider_sessions_provider ON public.verify_provider_sessions USING btree (provider, provider_session_id) WHERE (provider_session_id IS NOT NULL);


--
-- Name: user_verification_records_in_person_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX user_verification_records_in_person_unique ON public.user_verification_records USING btree (user_id, verification_type) WHERE (method = 'in_person'::text);


--
-- Name: user_verification_records_legacy_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX user_verification_records_legacy_unique ON public.user_verification_records USING btree (user_id, verification_type) WHERE (method = 'legacy_backfill'::text);


--
-- Name: user_verification_records_user_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX user_verification_records_user_idx ON public.user_verification_records USING btree (user_id, created_at DESC);


--
-- Name: verify_events_tenant_sandbox_created_idx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX verify_events_tenant_sandbox_created_idx ON public.verify_events USING btree (tenant_id, sandbox, created_at DESC);


--
-- Name: wms_asn_containers; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_asn_containers ON public.wms_lpns USING btree (custody_id, asn_id) WHERE (asn_id IS NOT NULL);


--
-- Name: wms_billing_command; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_billing_command ON public.wms_movements USING btree (custody_id, command_id, kind, seq) WHERE (kind = ANY (ARRAY['pack'::text, 'ship'::text]));


--
-- Name: wms_billing_events; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_billing_events ON public.wms_outbox USING btree (custody_id, occurred_at, event_id);


--
-- Name: wms_client_charge_history; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_client_charge_history ON public.wms_unbilled USING btree (custody_id, seq DESC);


--
-- Name: wms_container_lines; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_container_lines ON public.wms_receipt_lines USING btree (custody_id, lpn_id);


--
-- Name: wms_container_page; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_container_page ON public.wms_lpns USING btree (custody_id, ((code)::text) COLLATE "C");


--
-- Name: wms_count_container; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_count_container ON public.wms_counts USING btree (custody_id, lpn_id);


--
-- Name: wms_distinct_line; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_distinct_line ON public.wms_receipt_lines USING btree (operation_id, sku_id, COALESCE((lot)::text, ''::text), COALESCE((serial)::text, ''::text), COALESCE(expires_on, 'infinity'::date));


--
-- Name: wms_erp_endpoint; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_erp_endpoint ON public.wms_connections USING btree (custody_id, partner) WHERE (provider = 'erp'::text);


--
-- Name: wms_export_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_export_order ON public.wms_integration_exports USING btree (connection_id, seq);


--
-- Name: wms_history; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_history ON public.wms_movements USING btree (custody_id, seq DESC);


--
-- Name: wms_hold_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_hold_lookup ON public.wms_movements USING btree (line_id) WHERE (line_id IS NOT NULL);


--
-- Name: wms_line_corrections; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_line_corrections ON public.wms_movements USING btree (adjustment_line) WHERE (adjustment_line IS NOT NULL);


--
-- Name: wms_one_house_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_one_house_owner ON public.wms_clients USING btree (tenant_id) WHERE (business_id IS NULL);


--
-- Name: wms_operator_scopes; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_operator_scopes ON public.wms_assignments USING btree (user_id);


--
-- Name: wms_out_book; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_out_book ON public.wms_movements USING btree (dispatch_line) WHERE (kind = 'ship'::text);


--
-- Name: wms_out_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_out_identity ON public.wms_out_lines USING btree (order_id, sku_id, COALESCE((lot)::text, ''::text), COALESCE((serial)::text, ''::text));


--
-- Name: wms_out_serial; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_out_serial ON public.wms_out_lines USING btree (order_id, serial) WHERE (serial IS NOT NULL);


--
-- Name: wms_position_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_position_lookup ON public.wms_movements USING btree (custody_id, lpn_id, seq DESC);


--
-- Name: wms_shop_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_shop_account ON public.wms_connections USING btree (partner) WHERE (provider = 'shopify'::text);


--
-- Name: wms_shop_variant_binding; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_shop_variant_binding ON public.wms_connection_items USING btree (external_item) WHERE (provider = 'shopify'::text);


--
-- Name: wms_single_receipt; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_single_receipt ON public.wms_movements USING btree (lpn_id) WHERE (kind = 'receive'::text);


--
-- Name: wms_task_once; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_task_once ON public.wms_movements USING btree (task_id, kind) WHERE (task_id IS NOT NULL);


--
-- Name: wms_tasks_by_line; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_tasks_by_line ON public.wms_pick_tasks USING btree (receipt_line);


--
-- Name: wms_tasks_by_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_tasks_by_order ON public.wms_pick_tasks USING btree (custody_id, order_id);


--
-- Name: wms_wave_path; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX wms_wave_path ON public.wms_pick_tasks USING btree (custody_id, wave_id, bin_id);


--
-- Name: wms_x12_endpoint; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX wms_x12_endpoint ON public.wms_connections USING btree (partner, receiver) WHERE (provider = 'x12'::text);


--
-- Name: job_revisions_2026_12_job_id_actor_id_idempotency_key_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_idempotency ATTACH PARTITION public.job_revisions_2026_12_job_id_actor_id_idempotency_key_idx;


--
-- Name: job_revisions_2026_12_job_id_created_at_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_created ATTACH PARTITION public.job_revisions_2026_12_job_id_created_at_idx;


--
-- Name: job_revisions_2026_12_job_id_id_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_id_id ATTACH PARTITION public.job_revisions_2026_12_job_id_id_idx;


--
-- Name: job_revisions_2026_12_pkey; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.job_revisions_pkey ATTACH PARTITION public.job_revisions_2026_12_pkey;


--
-- Name: job_revisions_2027_01_job_id_actor_id_idempotency_key_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_idempotency ATTACH PARTITION public.job_revisions_2027_01_job_id_actor_id_idempotency_key_idx;


--
-- Name: job_revisions_2027_01_job_id_created_at_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_created ATTACH PARTITION public.job_revisions_2027_01_job_id_created_at_idx;


--
-- Name: job_revisions_2027_01_job_id_id_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_id_id ATTACH PARTITION public.job_revisions_2027_01_job_id_id_idx;


--
-- Name: job_revisions_2027_01_pkey; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.job_revisions_pkey ATTACH PARTITION public.job_revisions_2027_01_pkey;


--
-- Name: job_revisions_2027_02_job_id_actor_id_idempotency_key_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_idempotency ATTACH PARTITION public.job_revisions_2027_02_job_id_actor_id_idempotency_key_idx;


--
-- Name: job_revisions_2027_02_job_id_created_at_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_created ATTACH PARTITION public.job_revisions_2027_02_job_id_created_at_idx;


--
-- Name: job_revisions_2027_02_job_id_id_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_id_id ATTACH PARTITION public.job_revisions_2027_02_job_id_id_idx;


--
-- Name: job_revisions_2027_02_pkey; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.job_revisions_pkey ATTACH PARTITION public.job_revisions_2027_02_pkey;


--
-- Name: job_revisions_2027_03_job_id_actor_id_idempotency_key_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_idempotency ATTACH PARTITION public.job_revisions_2027_03_job_id_actor_id_idempotency_key_idx;


--
-- Name: job_revisions_2027_03_job_id_created_at_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_created ATTACH PARTITION public.job_revisions_2027_03_job_id_created_at_idx;


--
-- Name: job_revisions_2027_03_job_id_id_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_id_id ATTACH PARTITION public.job_revisions_2027_03_job_id_id_idx;


--
-- Name: job_revisions_2027_03_pkey; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.job_revisions_pkey ATTACH PARTITION public.job_revisions_2027_03_pkey;


--
-- Name: job_revisions_default_job_id_actor_id_idempotency_key_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_idempotency ATTACH PARTITION public.job_revisions_default_job_id_actor_id_idempotency_key_idx;


--
-- Name: job_revisions_default_job_id_created_at_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_created ATTACH PARTITION public.job_revisions_default_job_id_created_at_idx;


--
-- Name: job_revisions_default_job_id_id_idx; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.idx_job_revisions_job_id_id ATTACH PARTITION public.job_revisions_default_job_id_id_idx;


--
-- Name: job_revisions_default_pkey; Type: INDEX ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER INDEX public.job_revisions_pkey ATTACH PARTITION public.job_revisions_default_pkey;


--
-- Name: fee_change_log fee_log_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE fee_log_no_delete AS
    ON DELETE TO public.fee_change_log DO INSTEAD NOTHING;


--
-- Name: food_customer_wallet_ledger food_customer_wallet_ledger_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE food_customer_wallet_ledger_no_delete AS
    ON DELETE TO public.food_customer_wallet_ledger DO INSTEAD NOTHING;


--
-- Name: food_customer_wallet_ledger food_customer_wallet_ledger_no_update; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE food_customer_wallet_ledger_no_update AS
    ON UPDATE TO public.food_customer_wallet_ledger DO INSTEAD NOTHING;


--
-- Name: food_customer_wallet_operator_audit_events food_customer_wallet_operator_audit_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE food_customer_wallet_operator_audit_no_delete AS
    ON DELETE TO public.food_customer_wallet_operator_audit_events DO INSTEAD NOTHING;


--
-- Name: food_customer_wallet_operator_audit_events food_customer_wallet_operator_audit_no_update; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE food_customer_wallet_operator_audit_no_update AS
    ON UPDATE TO public.food_customer_wallet_operator_audit_events DO INSTEAD NOTHING;


--
-- Name: helper_payment_policy_history helper_payment_policy_history_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE helper_payment_policy_history_no_delete AS
    ON DELETE TO public.helper_payment_policy_history DO INSTEAD NOTHING;


--
-- Name: helper_payment_policy_history helper_payment_policy_history_no_update; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE helper_payment_policy_history_no_update AS
    ON UPDATE TO public.helper_payment_policy_history DO INSTEAD NOTHING;


--
-- Name: platform_ledger ledger_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE ledger_no_delete AS
    ON DELETE TO public.platform_ledger DO INSTEAD NOTHING;


--
-- Name: platform_ledger ledger_no_update; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE ledger_no_update AS
    ON UPDATE TO public.platform_ledger DO INSTEAD NOTHING;


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversion_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE oxsteed_credit_currency_conversion_no_delete AS
    ON DELETE TO public.oxsteed_credit_currency_conversions DO INSTEAD NOTHING;


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversion_no_update; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE oxsteed_credit_currency_conversion_no_update AS
    ON UPDATE TO public.oxsteed_credit_currency_conversions DO INSTEAD NOTHING;


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_entries_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE oxsteed_credit_entries_no_delete AS
    ON DELETE TO public.oxsteed_credit_transaction_entries DO INSTEAD NOTHING;


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_entries_no_update; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE oxsteed_credit_entries_no_update AS
    ON UPDATE TO public.oxsteed_credit_transaction_entries DO INSTEAD NOTHING;


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE oxsteed_credit_partner_funding_no_delete AS
    ON DELETE TO public.oxsteed_credit_partner_funding_records DO INSTEAD NOTHING;


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_no_update; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE oxsteed_credit_partner_funding_no_update AS
    ON UPDATE TO public.oxsteed_credit_partner_funding_records DO INSTEAD NOTHING;


--
-- Name: main_app_payment_request_events payment_request_events_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE payment_request_events_no_delete AS
    ON DELETE TO public.main_app_payment_request_events DO INSTEAD NOTHING;


--
-- Name: main_app_payment_request_events payment_request_events_no_update; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE payment_request_events_no_update AS
    ON UPDATE TO public.main_app_payment_request_events DO INSTEAD NOTHING;


--
-- Name: pricing_quotes pricing_quotes_no_delete; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE pricing_quotes_no_delete AS
    ON DELETE TO public.pricing_quotes DO INSTEAD NOTHING;


--
-- Name: pricing_quotes pricing_quotes_no_update; Type: RULE; Schema: public; Owner: baseline_fixture_owner
--

CREATE RULE pricing_quotes_no_update AS
    ON UPDATE TO public.pricing_quotes DO INSTEAD NOTHING;


--
-- Name: activity_outbox activity_outbox_notify; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER activity_outbox_notify AFTER INSERT ON public.activity_outbox FOR EACH ROW EXECUTE FUNCTION public.oxsteed_outbox_notify('oxsteed_activity_outbox');


--
-- Name: admin_audit_log admin_audit_log_customer_event; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER admin_audit_log_customer_event AFTER INSERT ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.customer_event_capture();


--
-- Name: admin_audit_log admin_audit_log_no_delete; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER admin_audit_log_no_delete BEFORE DELETE ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.reject_audit_log_delete();


--
-- Name: admin_audit_log admin_audit_log_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER admin_audit_log_no_truncate BEFORE TRUNCATE ON public.admin_audit_log FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: admin_regions admin_regions_revoke_grants_on_delete; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER admin_regions_revoke_grants_on_delete BEFORE DELETE ON public.admin_regions FOR EACH ROW EXECUTE FUNCTION public.revoke_grants_for_deleted_region();


--
-- Name: admin_user_action_log admin_user_action_log_no_delete; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER admin_user_action_log_no_delete BEFORE DELETE ON public.admin_user_action_log FOR EACH ROW EXECUTE FUNCTION public.reject_audit_log_delete();


--
-- Name: admin_user_action_log admin_user_action_log_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER admin_user_action_log_no_truncate BEFORE TRUNCATE ON public.admin_user_action_log FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: analytics_query_audit analytics_query_audit_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER analytics_query_audit_append_only BEFORE DELETE OR UPDATE OR TRUNCATE ON public.analytics_query_audit FOR EACH STATEMENT EXECUTE FUNCTION public.prevent_analytics_query_audit_mutation();


--
-- Name: booking_requests booking_request_state_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER booking_request_state_integrity_guard BEFORE UPDATE OF status ON public.booking_requests FOR EACH ROW EXECUTE FUNCTION public.enforce_booking_request_state_integrity();


--
-- Name: business_expenses business_expense_currency_capture; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_expense_currency_capture BEFORE INSERT OR UPDATE ON public.business_expenses FOR EACH ROW EXECUTE FUNCTION public.capture_business_expense_currency();


--
-- Name: business_invoices business_invoice_payment_review_fence; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_invoice_payment_review_fence BEFORE UPDATE ON public.business_invoices FOR EACH ROW EXECUTE FUNCTION public.fence_business_invoice_payment_review();


--
-- Name: business_invoices business_invoice_proof_consume_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_invoice_proof_consume_guard BEFORE UPDATE OF mark_paid_confirmed_at, mark_paid_confirmed_by ON public.business_invoices FOR EACH ROW EXECUTE FUNCTION public.require_business_invoice_proof_consume();


--
-- Name: business_invoice_payment_proof_uses business_invoice_proof_use_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_invoice_proof_use_immutable BEFORE DELETE OR UPDATE OR TRUNCATE ON public.business_invoice_payment_proof_uses FOR EACH STATEMENT EXECUTE FUNCTION public.reject_business_invoice_proof_use_mutation();


--
-- Name: business_invoices business_invoice_source_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_invoice_source_history AFTER INSERT OR DELETE OR UPDATE ON public.business_invoices FOR EACH ROW EXECUTE FUNCTION public.capture_settlement_source_history('business_invoice');


--
-- Name: membership_permission_overrides business_member_override_version; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_member_override_version AFTER INSERT OR DELETE OR UPDATE ON public.membership_permission_overrides FOR EACH ROW EXECUTE FUNCTION public.touch_business_member_permission_version();


--
-- Name: business_members business_member_permission_version; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_member_permission_version BEFORE UPDATE ON public.business_members FOR EACH ROW EXECUTE FUNCTION public.bump_business_member_permission_version();


--
-- Name: business_members business_member_wage_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_member_wage_private_invalidate AFTER UPDATE OF id, business_id, hourly_wage_cents, pay_rate_cents ON public.business_members FOR EACH ROW EXECUTE FUNCTION public.invalidate_business_member_wage_private();


--
-- Name: business_quotes business_quote_currency_snapshot_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_quote_currency_snapshot_guard BEFORE INSERT OR UPDATE ON public.business_quotes FOR EACH ROW EXECUTE FUNCTION public.guard_business_quote_currency_snapshot();


--
-- Name: business_quotes business_quote_terms_snapshot; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER business_quote_terms_snapshot BEFORE INSERT OR UPDATE OF standard_terms ON public.business_quotes FOR EACH ROW EXECUTE FUNCTION public.snapshot_business_quote_terms();


--
-- Name: career_offers career_offer_compensation_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER career_offer_compensation_private_invalidate BEFORE UPDATE ON public.career_offers FOR EACH ROW EXECUTE FUNCTION public.invalidate_career_offer_compensation_private();


--
-- Name: career_openings career_opening_background_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER career_opening_background_private_invalidate AFTER UPDATE OF id, background_check_package, background_check_reason ON public.career_openings FOR EACH ROW EXECUTE FUNCTION public.invalidate_career_opening_background_private();


--
-- Name: career_openings career_openings_require_pay; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER career_openings_require_pay BEFORE INSERT OR UPDATE ON public.career_openings FOR EACH ROW EXECUTE FUNCTION public.career_openings_require_pay();


--
-- Name: career_profile_share_events career_share_events_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER career_share_events_append_only BEFORE DELETE OR UPDATE ON public.career_profile_share_events FOR EACH ROW EXECUTE FUNCTION public.career_share_events_append_only();


--
-- Name: clinic_dispenses clinic_dispense_operation_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER clinic_dispense_operation_guard BEFORE INSERT OR UPDATE ON public.clinic_dispenses FOR EACH ROW EXECUTE FUNCTION public.guard_clinic_recorded_operation_id();


--
-- Name: clinic_payments clinic_payment_operation_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER clinic_payment_operation_guard BEFORE INSERT OR UPDATE ON public.clinic_payments FOR EACH ROW EXECUTE FUNCTION public.guard_clinic_recorded_operation_id();


--
-- Name: consulting_payments consulting_payment_terminal_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER consulting_payment_terminal_integrity_guard BEFORE UPDATE OF status ON public.consulting_payments FOR EACH ROW EXECUTE FUNCTION public.enforce_consulting_payment_terminal_integrity();


--
-- Name: country_access_rules country_access_rules_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER country_access_rules_updated_at BEFORE UPDATE ON public.country_access_rules FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: credit_audit_anchors credit_audit_anchor_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER credit_audit_anchor_immutable BEFORE DELETE OR UPDATE ON public.credit_audit_anchors FOR EACH ROW EXECUTE FUNCTION public.credit_audit_anchor_immutable();


--
-- Name: credit_audit_anchors credit_audit_anchors_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER credit_audit_anchors_no_truncate BEFORE TRUNCATE ON public.credit_audit_anchors FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: oxsteed_credit_cards credit_card_retirement_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER credit_card_retirement_guard BEFORE UPDATE OF status ON public.oxsteed_credit_cards FOR EACH ROW EXECUTE FUNCTION public.guard_credit_card_retirement();


--
-- Name: oxsteed_credit_audit_events credit_card_security_notification; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER credit_card_security_notification AFTER INSERT ON public.oxsteed_credit_audit_events FOR EACH ROW EXECUTE FUNCTION public.enqueue_credit_card_security_notification();


--
-- Name: oxsteed_credit_disputes credit_dispute_clocks; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER credit_dispute_clocks BEFORE INSERT ON public.oxsteed_credit_disputes FOR EACH ROW EXECUTE FUNCTION public.set_credit_dispute_clocks();


--
-- Name: credit_saved_payment_methods credit_saved_method_bank_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER credit_saved_method_bank_private_invalidate AFTER UPDATE OF id, user_id, bank_name ON public.credit_saved_payment_methods FOR EACH ROW EXECUTE FUNCTION public.invalidate_credit_saved_method_bank_private();


--
-- Name: credit_statement_documents credit_statement_documents_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER credit_statement_documents_immutable BEFORE DELETE OR UPDATE ON public.credit_statement_documents FOR EACH ROW EXECUTE FUNCTION public.prevent_credit_statement_document_change();


--
-- Name: credit_wage_payment_consents credit_wage_consent_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER credit_wage_consent_append_only BEFORE DELETE OR UPDATE ON public.credit_wage_payment_consents FOR EACH ROW EXECUTE FUNCTION public.credit_wage_consent_append_only();


--
-- Name: customer_events customer_events_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER customer_events_no_truncate BEFORE TRUNCATE ON public.customer_events FOR EACH STATEMENT EXECUTE FUNCTION public.customer_events_reject_change();


--
-- Name: customer_events customer_events_no_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER customer_events_no_update BEFORE DELETE OR UPDATE ON public.customer_events FOR EACH ROW EXECUTE FUNCTION public.customer_events_reject_change();


--
-- Name: delivery_orders delivery_orders_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER delivery_orders_updated_at BEFORE UPDATE ON public.delivery_orders FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: delivery_payments delivery_payment_state_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER delivery_payment_state_integrity_guard BEFORE UPDATE OF status ON public.delivery_payments FOR EACH ROW EXECUTE FUNCTION public.enforce_delivery_payment_state_integrity();


--
-- Name: delivery_jobs delivery_price_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER delivery_price_immutable BEFORE UPDATE ON public.delivery_jobs FOR EACH ROW EXECUTE FUNCTION public.delivery_price_immutable();


--
-- Name: delivery_quotes delivery_quote_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER delivery_quote_immutable BEFORE UPDATE ON public.delivery_quotes FOR EACH ROW EXECUTE FUNCTION public.delivery_quote_immutable();


--
-- Name: delivery_jobs delivery_state_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER delivery_state_integrity_guard BEFORE UPDATE OF status, dispatch_state, fulfillment_source, helper_user_id, internal_driver_user_id, vehicle_id, delivered_at, returned_at, proof_verified_at ON public.delivery_jobs FOR EACH ROW EXECUTE FUNCTION public.enforce_local_delivery_state_integrity();


--
-- Name: quote_requests direct_schedule_overlap_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER direct_schedule_overlap_guard BEFORE INSERT OR UPDATE OF scheduled_start_at, scheduled_end_at, assigned_to, status, metadata ON public.quote_requests FOR EACH ROW EXECUTE FUNCTION public.prevent_direct_schedule_overlap();


--
-- Name: display_pairings display_pairings_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER display_pairings_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.display_pairings FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: tool_rentals_bookings equipment_booking_calendar_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER equipment_booking_calendar_guard BEFORE INSERT OR UPDATE OF start_date, end_date, status ON public.tool_rentals_bookings FOR EACH ROW EXECUTE FUNCTION public.equipment_booking_calendar_guard();


--
-- Name: tool_rentals_bookings equipment_booking_snapshot; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER equipment_booking_snapshot BEFORE INSERT ON public.tool_rentals_bookings FOR EACH ROW EXECUTE FUNCTION public.equipment_booking_snapshot();


--
-- Name: tool_rentals equipment_policy_version; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER equipment_policy_version BEFORE UPDATE OF accessories, condition_checklist, owner_rules ON public.tool_rentals FOR EACH ROW EXECUTE FUNCTION public.equipment_policy_version();


--
-- Name: users erase_message_notification_outbox_for_subject_on_user; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER erase_message_notification_outbox_for_subject_on_user AFTER UPDATE OF pseudonymized_at ON public.users FOR EACH ROW EXECUTE FUNCTION public.erase_message_notification_outbox_for_subject();


--
-- Name: fee_rules fee_rules_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER fee_rules_updated_at BEFORE UPDATE ON public.fee_rules FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: food_customer_wallet_ledger food_customer_wallet_ledger_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER food_customer_wallet_ledger_no_truncate BEFORE TRUNCATE ON public.food_customer_wallet_ledger FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: food_customer_wallet_operator_audit_events food_customer_wallet_operator_audit_events_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER food_customer_wallet_operator_audit_events_no_truncate BEFORE TRUNCATE ON public.food_customer_wallet_operator_audit_events FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: food_orders food_order_terminal_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER food_order_terminal_integrity_guard BEFORE UPDATE OF status, payment_status ON public.food_orders FOR EACH ROW EXECUTE FUNCTION public.enforce_food_order_terminal_integrity();


--
-- Name: food_orders food_orders_customer_event; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER food_orders_customer_event AFTER INSERT OR UPDATE OF status, payment_status ON public.food_orders FOR EACH ROW EXECUTE FUNCTION public.customer_event_capture();


--
-- Name: food_orders food_orders_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER food_orders_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.food_orders FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: fraud_cases fraud_case_terminal_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER fraud_case_terminal_integrity_guard BEFORE UPDATE OF status, resolved_at ON public.fraud_cases FOR EACH ROW EXECUTE FUNCTION public.enforce_fraud_case_terminal_integrity();


--
-- Name: tracking_consents growth_consent_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER growth_consent_append_only BEFORE DELETE OR UPDATE ON public.tracking_consents FOR EACH ROW EXECUTE FUNCTION public.growth_consent_append_only();


--
-- Name: guide_submissions gs_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER gs_updated_at BEFORE UPDATE ON public.guide_submissions FOR EACH ROW EXECUTE FUNCTION public.gs_touch_updated_at();


--
-- Name: jobs helper_job_source_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER helper_job_source_history AFTER INSERT OR DELETE OR UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.capture_settlement_source_history('helper_job');


--
-- Name: helper_payment_policy_history helper_payment_policy_history_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER helper_payment_policy_history_no_truncate BEFORE TRUNCATE ON public.helper_payment_policy_history FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: payments helper_payment_source_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER helper_payment_source_history AFTER INSERT OR DELETE OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION public.capture_settlement_source_history('helper_payment');


--
-- Name: chat_message_queue invalidate_chat_message_queue_on_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_chat_message_queue_on_update BEFORE UPDATE OF id, session_id, sender_type, sender_id, message ON public.chat_message_queue FOR EACH ROW WHEN (((old.id IS DISTINCT FROM new.id) OR (old.session_id IS DISTINCT FROM new.session_id) OR ((old.sender_type)::text IS DISTINCT FROM (new.sender_type)::text) OR (old.sender_id IS DISTINCT FROM new.sender_id) OR (old.message IS DISTINCT FROM new.message))) EXECUTE FUNCTION public.invalidate_chat_message_queue_envelope();


--
-- Name: direct_quote_lookup_challenges invalidate_direct_quote_challenge_zip_on_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_direct_quote_challenge_zip_on_update BEFORE UPDATE OF id, quote_request_id, challenge_token, code_hash, zip_code ON public.direct_quote_lookup_challenges FOR EACH ROW WHEN (((old.id IS DISTINCT FROM new.id) OR (old.quote_request_id IS DISTINCT FROM new.quote_request_id) OR ((old.challenge_token)::text IS DISTINCT FROM (new.challenge_token)::text) OR ((old.code_hash)::text IS DISTINCT FROM (new.code_hash)::text) OR ((old.zip_code)::text IS DISTINCT FROM (new.zip_code)::text))) EXECUTE FUNCTION public.invalidate_direct_quote_challenge_zip_envelope();


--
-- Name: email_digest_queue invalidate_email_digest_snapshot_on_edit; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_email_digest_snapshot_on_edit AFTER UPDATE OF title, body, user_id, notification_id, notification_type, delivery_key ON public.email_digest_queue FOR EACH ROW EXECUTE FUNCTION public.invalidate_email_digest_snapshot_envelope();


--
-- Name: guest_profile_chat_inbound invalidate_guest_inbound_body_on_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_guest_inbound_body_on_update AFTER UPDATE OF message, client_request_id ON public.guest_profile_chat_inbound FOR EACH ROW EXECUTE FUNCTION public.invalidate_guest_inbound_body_envelope();


--
-- Name: messages invalidate_message_content_envelope_on_body; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_message_content_envelope_on_body AFTER UPDATE OF content ON public.messages FOR EACH ROW EXECUTE FUNCTION public.invalidate_message_content_envelope();


--
-- Name: message_edit_history invalidate_message_edit_history_envelope_on_body; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_message_edit_history_envelope_on_body AFTER UPDATE OF previous_content ON public.message_edit_history FOR EACH ROW EXECUTE FUNCTION public.invalidate_message_edit_history_envelope();


--
-- Name: message_notification_outbox invalidate_message_notification_outbox_envelope_on_payload; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_message_notification_outbox_envelope_on_payload AFTER UPDATE OF payload ON public.message_notification_outbox FOR EACH ROW EXECUTE FUNCTION public.invalidate_message_notification_outbox_envelope();


--
-- Name: notifications invalidate_new_message_notification_on_edit; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_new_message_notification_on_edit AFTER UPDATE OF title, body, user_id, type, delivery_key, data ON public.notifications FOR EACH ROW EXECUTE FUNCTION public.invalidate_new_message_notification_envelope();


--
-- Name: msg_saved_searches invalidate_saved_search_content_on_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_saved_search_content_on_update AFTER UPDATE OF name, query, user_id ON public.msg_saved_searches FOR EACH ROW EXECUTE FUNCTION public.invalidate_saved_search_content_envelope();


--
-- Name: scheduled_messages invalidate_scheduled_message_envelope_on_body; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_scheduled_message_envelope_on_body AFTER UPDATE OF content ON public.scheduled_messages FOR EACH ROW EXECUTE FUNCTION public.invalidate_scheduled_message_envelope();


--
-- Name: support_ai_reply_drafts invalidate_support_ai_draft_body_on_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_support_ai_draft_body_on_update BEFORE UPDATE OF id, business_id, conversation_id, requested_by, language, source_content, draft_content ON public.support_ai_reply_drafts FOR EACH ROW WHEN (((old.id IS DISTINCT FROM new.id) OR (old.business_id IS DISTINCT FROM new.business_id) OR (old.conversation_id IS DISTINCT FROM new.conversation_id) OR (old.requested_by IS DISTINCT FROM new.requested_by) OR ((old.language)::text IS DISTINCT FROM (new.language)::text) OR ((old.source_content)::text IS DISTINCT FROM (new.source_content)::text) OR ((old.draft_content)::text IS DISTINCT FROM (new.draft_content)::text))) EXECUTE FUNCTION public.invalidate_support_ai_draft_body_envelope();


--
-- Name: msg_support_transcripts invalidate_support_transcript_content_on_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_support_transcript_content_on_update AFTER UPDATE OF redacted_text, conversation_id, created_by, message_count, expires_at ON public.msg_support_transcripts FOR EACH ROW EXECUTE FUNCTION public.invalidate_support_transcript_content_envelope();


--
-- Name: translations invalidate_translation_cache_content_on_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_translation_cache_content_on_update AFTER UPDATE OF normalized_source_text, translated_text, cache_key, source_language_code, target_language_code ON public.translations FOR EACH ROW EXECUTE FUNCTION public.invalidate_translation_cache_content_envelope();


--
-- Name: translation_requests invalidate_translation_request_content_on_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER invalidate_translation_request_content_on_update AFTER UPDATE OF source_text, normalized_source_text, requester_user_id ON public.translation_requests FOR EACH ROW EXECUTE FUNCTION public.invalidate_translation_request_content_envelope();


--
-- Name: inventory_allocations inventory_allocations_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER inventory_allocations_updated_at BEFORE UPDATE ON public.inventory_allocations FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: inventory_receipts inventory_receipts_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER inventory_receipts_updated_at BEFORE UPDATE ON public.inventory_receipts FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: investment_ledger_entries investment_ledger_entries_no_delete; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER investment_ledger_entries_no_delete BEFORE DELETE ON public.investment_ledger_entries FOR EACH ROW EXECUTE FUNCTION public.investment_ledger_entries_no_mutation();


--
-- Name: investment_ledger_entries investment_ledger_entries_no_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER investment_ledger_entries_no_update BEFORE UPDATE ON public.investment_ledger_entries FOR EACH ROW EXECUTE FUNCTION public.investment_ledger_entries_no_mutation();


--
-- Name: jobs jobs_stamp_accepted_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER jobs_stamp_accepted_at BEFORE INSERT OR UPDATE OF status ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.jobs_stamp_accepted_at();


--
-- Name: lead_quotes lead_quote_terms_snapshot; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER lead_quote_terms_snapshot BEFORE INSERT ON public.lead_quotes FOR EACH ROW EXECUTE FUNCTION public.snapshot_business_quote_terms();


--
-- Name: learn_guides lg_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER lg_updated_at BEFORE UPDATE ON public.learn_guides FOR EACH ROW EXECUTE FUNCTION public.lg_touch_updated_at();


--
-- Name: logistics_claims logistics_claims_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER logistics_claims_updated_at BEFORE UPDATE ON public.logistics_claims FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: logistics_lanes logistics_lanes_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER logistics_lanes_updated_at BEFORE UPDATE ON public.logistics_lanes FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: logistics_refund_cases logistics_refund_cases_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER logistics_refund_cases_updated_at BEFORE UPDATE ON public.logistics_refund_cases FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: main_app_payment_request_events main_app_payment_request_events_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER main_app_payment_request_events_no_truncate BEFORE TRUNCATE ON public.main_app_payment_request_events FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: marketplace_orders marketplace_order_state_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER marketplace_order_state_integrity_guard BEFORE UPDATE OF status ON public.marketplace_orders FOR EACH ROW EXECUTE FUNCTION public.enforce_marketplace_order_state_integrity();


--
-- Name: marketplace_orders marketplace_suborders_status_sync; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER marketplace_suborders_status_sync AFTER UPDATE OF status ON public.marketplace_orders FOR EACH ROW EXECUTE FUNCTION public.sync_marketplace_suborders_status();


--
-- Name: markup_rules markup_rules_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER markup_rules_updated_at BEFORE UPDATE ON public.markup_rules FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: messages msg_search_tsvector_trigger; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER msg_search_tsvector_trigger BEFORE INSERT OR UPDATE OF content ON public.messages FOR EACH ROW EXECUTE FUNCTION public.msg_search_tsvector_update();


--
-- Name: offer_campaigns offer_campaigns_force_personalized; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER offer_campaigns_force_personalized BEFORE INSERT OR UPDATE OF segment_version_id, is_personalized ON public.offer_campaigns FOR EACH ROW EXECUTE FUNCTION public.offer_campaign_force_personalized();


--
-- Name: ops_runbooks ops_runbook_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER ops_runbook_history AFTER INSERT OR UPDATE ON public.ops_runbooks FOR EACH ROW EXECUTE FUNCTION public.record_ops_runbook_version();


--
-- Name: ops_runbook_versions ops_runbook_versions_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER ops_runbook_versions_immutable BEFORE DELETE OR UPDATE ON public.ops_runbook_versions FOR EACH ROW EXECUTE FUNCTION public.protect_ops_runbook_history();


--
-- Name: oxsteed_credit_accounts oxsteed_credit_account_identity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_account_identity_guard BEFORE UPDATE OF account_type, customer_id, partner_id, currency_code ON public.oxsteed_credit_accounts FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_account_identity_stability();


--
-- Name: oxsteed_credit_accounts oxsteed_credit_account_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_account_integrity_guard BEFORE INSERT OR UPDATE OF account_type, customer_id, partner_id, currency_code, balance_cents, reserved_cents, status ON public.oxsteed_credit_accounts FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_account_integrity();


--
-- Name: oxsteed_credit_accounts oxsteed_credit_account_ledger_write_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_account_ledger_write_guard BEFORE INSERT OR UPDATE OF balance_cents, ledger_version, last_entry_hash, last_posted_at ON public.oxsteed_credit_accounts FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_account_ledger_write();


--
-- Name: oxsteed_credit_accounts oxsteed_credit_account_reservation_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER oxsteed_credit_account_reservation_guard AFTER INSERT OR DELETE OR UPDATE ON public.oxsteed_credit_accounts DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_reservation_total();


--
-- Name: oxsteed_credit_accounts oxsteed_credit_account_state_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_account_state_guard BEFORE UPDATE OF status ON public.oxsteed_credit_accounts FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_account_state();


--
-- Name: oxsteed_credit_accounts oxsteed_credit_account_status_guard_cards; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_account_status_guard_cards AFTER UPDATE OF status ON public.oxsteed_credit_accounts FOR EACH ROW WHEN (((new.account_type)::text = 'customer_wallet'::text)) EXECUTE FUNCTION public.propagate_oxsteed_credit_account_status_to_cards();


--
-- Name: oxsteed_credit_accounts oxsteed_credit_accounts_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_accounts_no_truncate BEFORE TRUNCATE ON public.oxsteed_credit_accounts FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_admin_refund_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_admin_refund_evidence_guard BEFORE INSERT OR UPDATE OF transaction_type, actor_type, actor_user_id, reason ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_admin_refund_evidence();


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_agreement_approval_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_agreement_approval_guard BEFORE INSERT OR UPDATE OF status, approved_by ON public.oxsteed_credit_partner_agreements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_agreement_approval();


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_agreement_creator_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_agreement_creator_guard BEFORE INSERT OR UPDATE OF created_by ON public.oxsteed_credit_partner_agreements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_admin_creator();


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_agreement_entitlement_status_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_agreement_entitlement_status_guard AFTER UPDATE OF status ON public.oxsteed_credit_partner_agreements FOR EACH ROW EXECUTE FUNCTION public.propagate_oxsteed_credit_agreement_status();


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_agreement_identity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_agreement_identity_guard BEFORE UPDATE OF partner_id ON public.oxsteed_credit_partner_agreements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_agreement_identity_stability();


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_agreement_state_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_agreement_state_guard BEFORE INSERT OR UPDATE OF status, partner_id ON public.oxsteed_credit_partner_agreements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_agreement_state();


--
-- Name: oxsteed_credit_partner_agreements oxsteed_credit_agreement_terms_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_agreement_terms_guard BEFORE UPDATE OF partner_id, version, starts_at, ends_at, customer_terms, allowed_order_types, allowed_categories, allowed_menu_item_ids, geography, max_transaction_cents, daily_customer_limit_cents, lifetime_customer_limit_cents, metadata, requires_customer_entitlement, creation_idempotency_key, creation_request_hash, created_by ON public.oxsteed_credit_partner_agreements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_agreement_terms();


--
-- Name: oxsteed_credit_audit_events oxsteed_credit_audit_events_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_audit_events_no_truncate BEFORE TRUNCATE ON public.oxsteed_credit_audit_events FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: oxsteed_credit_audit_events oxsteed_credit_audit_hash_chain_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_audit_hash_chain_guard BEFORE INSERT ON public.oxsteed_credit_audit_events FOR EACH ROW EXECUTE FUNCTION public.set_oxsteed_credit_audit_event_hash();


--
-- Name: oxsteed_credit_audit_events oxsteed_credit_audit_immutable_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_audit_immutable_guard BEFORE DELETE OR UPDATE ON public.oxsteed_credit_audit_events FOR EACH ROW EXECUTE FUNCTION public.reject_oxsteed_credit_audit_mutation();


--
-- Name: oxsteed_credit_cards oxsteed_credit_cards_set_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_cards_set_updated_at BEFORE UPDATE ON public.oxsteed_credit_cards FOR EACH ROW EXECUTE FUNCTION public.set_oxsteed_credit_cards_updated_at();


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversion_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_currency_conversion_guard BEFORE INSERT OR UPDATE ON public.oxsteed_credit_currency_conversions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_currency_conversion();


--
-- Name: oxsteed_credit_currency_conversions oxsteed_credit_currency_conversions_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_currency_conversions_no_truncate BEFORE TRUNCATE ON public.oxsteed_credit_currency_conversions FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: oxsteed_credit_currency_quotes oxsteed_credit_currency_quote_immutable_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_currency_quote_immutable_guard BEFORE UPDATE ON public.oxsteed_credit_currency_quotes FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_currency_quote_update();


--
-- Name: oxsteed_credit_accounts oxsteed_credit_customer_owner_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_customer_owner_guard BEFORE INSERT OR UPDATE ON public.oxsteed_credit_accounts FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_customer_owner();


--
-- Name: oxsteed_credit_disputes oxsteed_credit_dispute_actor_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_dispute_actor_evidence_guard BEFORE INSERT OR UPDATE OF opened_by, resolved_by, resolved_at, status, actor_evidence_legacy ON public.oxsteed_credit_disputes FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_dispute_actor_evidence();


--
-- Name: oxsteed_credit_disputes oxsteed_credit_dispute_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_dispute_integrity_guard BEFORE INSERT OR UPDATE ON public.oxsteed_credit_disputes FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_dispute_integrity();


--
-- Name: oxsteed_credit_disputes oxsteed_credit_dispute_status_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_dispute_status_evidence_guard BEFORE INSERT OR UPDATE OF status, resolution ON public.oxsteed_credit_disputes FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_dispute_status_evidence();


--
-- Name: oxsteed_credit_customer_entitlements oxsteed_credit_entitlement_agreement_state_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_entitlement_agreement_state_guard BEFORE INSERT OR UPDATE OF status, agreement_id, starts_at, ends_at ON public.oxsteed_credit_customer_entitlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_entitlement_agreement_state();


--
-- Name: oxsteed_credit_entitlement_bulk_requests oxsteed_credit_entitlement_bulk_request_immutable_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_entitlement_bulk_request_immutable_guard BEFORE DELETE OR UPDATE ON public.oxsteed_credit_entitlement_bulk_requests FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_entitlement_request();


--
-- Name: oxsteed_credit_customer_entitlements oxsteed_credit_entitlement_creator_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_entitlement_creator_guard BEFORE INSERT OR UPDATE OF created_by ON public.oxsteed_credit_customer_entitlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_admin_creator();


--
-- Name: oxsteed_credit_customer_entitlements oxsteed_credit_entitlement_customer_activity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_entitlement_customer_activity_guard BEFORE INSERT OR UPDATE OF customer_id, status ON public.oxsteed_credit_customer_entitlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_entitlement_customer_activity();


--
-- Name: oxsteed_credit_customer_entitlements oxsteed_credit_entitlement_owner_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_entitlement_owner_guard BEFORE INSERT OR UPDATE OF customer_id ON public.oxsteed_credit_customer_entitlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_entitlement_owner();


--
-- Name: oxsteed_credit_entitlement_requests oxsteed_credit_entitlement_request_immutable_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_entitlement_request_immutable_guard BEFORE DELETE OR UPDATE ON public.oxsteed_credit_entitlement_requests FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_entitlement_request();


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_entry_immutable_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_entry_immutable_guard BEFORE DELETE OR UPDATE ON public.oxsteed_credit_transaction_entries FOR EACH ROW EXECUTE FUNCTION public.reject_oxsteed_credit_entry_mutation();


--
-- Name: oxsteed_credit_holds oxsteed_credit_hold_account_state_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_hold_account_state_guard BEFORE INSERT OR UPDATE OF account_id, status ON public.oxsteed_credit_holds FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_hold_account_state();


--
-- Name: oxsteed_credit_holds oxsteed_credit_hold_actor_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_hold_actor_evidence_guard BEFORE INSERT OR UPDATE OF created_by, customer_id, status, capture_actor_type, captured_by, release_actor_type, released_by, actor_evidence_legacy ON public.oxsteed_credit_holds FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_hold_actor_evidence();


--
-- Name: oxsteed_credit_holds oxsteed_credit_hold_customer_activity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_hold_customer_activity_guard BEFORE INSERT OR UPDATE OF account_id, customer_id ON public.oxsteed_credit_holds FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_hold_customer_activity();


--
-- Name: oxsteed_credit_holds oxsteed_credit_hold_immutable_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_hold_immutable_guard BEFORE DELETE OR UPDATE ON public.oxsteed_credit_holds FOR EACH ROW EXECUTE FUNCTION public.reject_oxsteed_credit_hold_mutation();


--
-- Name: oxsteed_credit_holds oxsteed_credit_hold_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_hold_integrity_guard BEFORE INSERT OR UPDATE OF account_id, customer_id, partner_id, agreement_id, currency_code ON public.oxsteed_credit_holds FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_hold_integrity();


--
-- Name: oxsteed_credit_holds oxsteed_credit_hold_lifecycle_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_hold_lifecycle_guard BEFORE INSERT OR UPDATE ON public.oxsteed_credit_holds FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_hold_lifecycle();


--
-- Name: oxsteed_credit_holds oxsteed_credit_hold_notification_outbox_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_hold_notification_outbox_guard AFTER INSERT OR UPDATE OF status ON public.oxsteed_credit_holds FOR EACH ROW EXECUTE FUNCTION public.enqueue_oxsteed_credit_hold_notification();


--
-- Name: oxsteed_credit_holds oxsteed_credit_hold_reservation_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER oxsteed_credit_hold_reservation_guard AFTER INSERT OR DELETE OR UPDATE ON public.oxsteed_credit_holds DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_reservation_total();


--
-- Name: oxsteed_credit_holds oxsteed_credit_hold_terminal_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_hold_terminal_evidence_guard BEFORE INSERT OR UPDATE ON public.oxsteed_credit_holds FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_hold_terminal_evidence();


--
-- Name: oxsteed_credit_holds oxsteed_credit_holds_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_holds_no_truncate BEFORE TRUNCATE ON public.oxsteed_credit_holds FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_issuance_actor_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_issuance_actor_evidence_guard BEFORE INSERT OR UPDATE OF transaction_type, reason, actor_type, actor_user_id ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_issuance_actor_evidence();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_issuance_trace_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_issuance_trace_guard BEFORE INSERT OR UPDATE OF transaction_type, reference_id, description, metadata ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_issuance_trace();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_media_creator_settlement_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_media_creator_settlement_guard BEFORE INSERT OR UPDATE OF transaction_type, status, debit_account_id, credit_account_id, amount_cents, currency_code, partner_id, agreement_id, reference_type, reference_id ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_media_creator_settlement();


--
-- Name: oxsteed_credit_notification_outbox oxsteed_credit_notification_outbox_source_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_notification_outbox_source_guard BEFORE INSERT OR UPDATE OF transaction_id, hold_id, card_audit_event_id, user_id ON public.oxsteed_credit_notification_outbox FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_notification_outbox_source();


--
-- Name: oxsteed_credit_partners oxsteed_credit_partner_creator_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_partner_creator_guard BEFORE INSERT OR UPDATE OF created_by ON public.oxsteed_credit_partners FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_admin_creator();


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_partner_funding_guard BEFORE INSERT OR UPDATE OF partner_ledger_id, partner_id, reserve_account_id, transaction_id, direction, currency_code ON public.oxsteed_credit_partner_funding_records FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_partner_funding();


--
-- Name: oxsteed_credit_partner_funding_records oxsteed_credit_partner_funding_records_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_partner_funding_records_no_truncate BEFORE TRUNCATE ON public.oxsteed_credit_partner_funding_records FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: oxsteed_credit_partners oxsteed_credit_partner_identity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_partner_identity_guard BEFORE UPDATE OF restaurant_id, settlement_currency_code ON public.oxsteed_credit_partners FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_partner_identity_stability();


--
-- Name: oxsteed_credit_partner_ledgers oxsteed_credit_partner_ledger_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_partner_ledger_guard BEFORE INSERT OR UPDATE OF partner_id, currency_code, payable_account_id, reserve_account_id ON public.oxsteed_credit_partner_ledgers FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_partner_ledger();


--
-- Name: oxsteed_credit_partners oxsteed_credit_partner_status_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_partner_status_guard AFTER UPDATE OF status ON public.oxsteed_credit_partners FOR EACH ROW EXECUTE FUNCTION public.propagate_oxsteed_credit_partner_status();


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_posted_entry_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER oxsteed_credit_posted_entry_guard AFTER INSERT ON public.oxsteed_credit_transaction_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_posted_entry();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_purchase_actor_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_purchase_actor_evidence_guard BEFORE INSERT OR UPDATE OF transaction_type, actor_type, actor_user_id, debit_account_id, credit_account_id, amount_cents, currency_code, partner_id, agreement_id, metadata, purchase_actor_evidence_legacy ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_purchase_actor_evidence();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_purchase_boundary_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_purchase_boundary_guard BEFORE INSERT OR UPDATE OF transaction_type, partner_id, agreement_id, reference_id ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_purchase_boundary();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_purchase_reference_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_purchase_reference_guard BEFORE INSERT OR UPDATE OF transaction_type, reference_type, reference_id, debit_account_id, partner_id, purchase_reference_evidence_legacy ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_purchase_reference();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_purchase_reference_uniqueness_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_purchase_reference_uniqueness_guard BEFORE INSERT OR UPDATE OF status, transaction_type, reference_type, reference_id, purchase_reference_uniqueness_legacy ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_purchase_reference_uniqueness();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_refund_boundary_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_refund_boundary_guard BEFORE INSERT ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_refund_boundary();


--
-- Name: oxsteed_credit_reservations oxsteed_credit_reservation_total_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER oxsteed_credit_reservation_total_guard AFTER INSERT OR DELETE OR UPDATE ON public.oxsteed_credit_reservations DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_reservation_total();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_restaurant_staff_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_restaurant_staff_evidence_guard BEFORE INSERT OR UPDATE OF transaction_type, actor_type, actor_user_id, partner_id, restaurant_staff_evidence_legacy ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_restaurant_staff_evidence();


--
-- Name: food_restaurants oxsteed_credit_restaurant_status_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_restaurant_status_guard AFTER UPDATE OF status ON public.food_restaurants FOR EACH ROW EXECUTE FUNCTION public.propagate_oxsteed_credit_restaurant_status();


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlement_approval_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_approval_guard BEFORE INSERT OR UPDATE OF status, approved_by ON public.oxsteed_credit_settlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_approval();


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlement_creation_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_creation_evidence_guard BEFORE INSERT OR UPDATE OF creation_reason, creation_request_hash ON public.oxsteed_credit_settlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_creation_evidence();


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlement_creator_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_creator_guard BEFORE INSERT OR UPDATE OF created_by ON public.oxsteed_credit_settlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_admin_creator();


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlement_immutability_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_immutability_guard BEFORE INSERT OR UPDATE OF partner_id, agreement_id, currency_code, period_start, period_end, gross_cents, refund_cents, fee_cents, net_cents, idempotency_key, created_by, created_at, status, approved_by, cycle_id, value_date, settlement_date ON public.oxsteed_credit_settlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_immutability();


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlement_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_integrity_guard BEFORE INSERT OR UPDATE OF partner_id, agreement_id, currency_code, period_start, period_end ON public.oxsteed_credit_settlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_integrity();


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlement_overlap_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_overlap_guard BEFORE INSERT OR UPDATE OF status, partner_id, agreement_id, period_start, period_end ON public.oxsteed_credit_settlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_overlap();


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlement_payment_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER oxsteed_credit_settlement_payment_evidence_guard AFTER INSERT OR UPDATE OF status, net_cents, currency_code, partner_id, agreement_id, payment_reference ON public.oxsteed_credit_settlements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_payment_evidence();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_settlement_reference_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_reference_guard BEFORE INSERT OR UPDATE OF transaction_type, status, amount_cents, currency_code, partner_id, agreement_id, reference_type, reference_id ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_reference();


--
-- Name: oxsteed_credit_settlement_reversals oxsteed_credit_settlement_reversal_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_reversal_guard BEFORE INSERT OR UPDATE ON public.oxsteed_credit_settlement_reversals FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_reversal();


--
-- Name: oxsteed_credit_settlement_reversals oxsteed_credit_settlement_reversals_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_reversals_no_truncate BEFORE TRUNCATE ON public.oxsteed_credit_settlement_reversals FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlement_state_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlement_state_guard BEFORE INSERT OR UPDATE OF status, net_cents, payment_reference, paid_at ON public.oxsteed_credit_settlements FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_state();


--
-- Name: oxsteed_credit_settlements oxsteed_credit_settlements_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_settlements_no_truncate BEFORE TRUNCATE ON public.oxsteed_credit_settlements FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_account_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_account_guard BEFORE INSERT OR UPDATE OF debit_account_id, credit_account_id, currency_code, partner_id, agreement_id, transaction_type ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_transaction_accounts();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_actor_identity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_actor_identity_guard BEFORE INSERT OR UPDATE OF actor_type, actor_user_id ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_transaction_actor_identity();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_actor_owner_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_actor_owner_guard BEFORE INSERT OR UPDATE OF actor_type, actor_user_id, debit_account_id, actor_owner_evidence_legacy ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_transaction_actor_owner();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_currency_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_currency_guard BEFORE INSERT OR UPDATE OF agreement_id, currency_code ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_transaction_currency();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_customer_activity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_customer_activity_guard BEFORE INSERT OR UPDATE OF transaction_type, debit_account_id, credit_account_id ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_customer_activity();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_customer_owner_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_customer_owner_guard BEFORE INSERT OR UPDATE OF debit_account_id, credit_account_id ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_transaction_customer_owner();


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_transaction_entries_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER oxsteed_credit_transaction_entries_guard AFTER INSERT ON public.oxsteed_credit_transaction_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_transaction_entries();


--
-- Name: oxsteed_credit_transaction_entries oxsteed_credit_transaction_entries_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_entries_no_truncate BEFORE TRUNCATE ON public.oxsteed_credit_transaction_entries FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_immutable_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_immutable_guard BEFORE DELETE OR UPDATE ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.reject_oxsteed_credit_transaction_mutation();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_partner_account_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_partner_account_guard BEFORE INSERT OR UPDATE OF transaction_type, debit_account_id, credit_account_id, partner_id, agreement_id ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_transaction_partner_account();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_settlement_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER oxsteed_credit_transaction_settlement_evidence_guard AFTER INSERT ON public.oxsteed_credit_transactions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_settlement_payment_evidence();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_spend_account_state_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_spend_account_state_guard BEFORE INSERT OR UPDATE OF transaction_type, debit_account_id, credit_account_id ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_spend_account_state();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_status_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_status_guard BEFORE INSERT OR UPDATE OF status, posted_at, reversed_at ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_transaction_status();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transaction_type_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transaction_type_guard BEFORE INSERT OR UPDATE OF debit_account_id, credit_account_id, transaction_type, partner_id, agreement_id, metadata ON public.oxsteed_credit_transactions FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_transaction_types();


--
-- Name: oxsteed_credit_transactions oxsteed_credit_transactions_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_transactions_no_truncate BEFORE TRUNCATE ON public.oxsteed_credit_transactions FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: users oxsteed_credit_user_activity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_user_activity_guard AFTER UPDATE OF is_active ON public.users FOR EACH ROW EXECUTE FUNCTION public.suspend_oxsteed_credit_customer_access_on_deactivation();


--
-- Name: users oxsteed_credit_user_role_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER oxsteed_credit_user_role_guard BEFORE UPDATE OF role ON public.users FOR EACH ROW EXECUTE FUNCTION public.validate_oxsteed_credit_user_role_change();


--
-- Name: payments payments_customer_event; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER payments_customer_event AFTER INSERT OR UPDATE OF status ON public.payments FOR EACH ROW EXECUTE FUNCTION public.customer_event_capture();


--
-- Name: payout_transactions payout_transaction_state_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER payout_transaction_state_integrity_guard BEFORE UPDATE OF transaction_status ON public.payout_transactions FOR EACH ROW EXECUTE FUNCTION public.enforce_payout_transaction_state_integrity();


--
-- Name: platform_ledger platform_ledger_no_truncate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER platform_ledger_no_truncate BEFORE TRUNCATE ON public.platform_ledger FOR EACH STATEMENT EXECUTE FUNCTION public.oxsteed_credit_reject_truncate();


--
-- Name: policy_notice_campaigns policy_notice_campaigns_notify; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER policy_notice_campaigns_notify AFTER UPDATE OF status ON public.policy_notice_campaigns FOR EACH ROW WHEN ((new.status = 'sending'::text)) EXECUTE FUNCTION public.oxsteed_outbox_notify('oxsteed_policy_notice');


--
-- Name: pooled_order_participants pooled_order_participants_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER pooled_order_participants_updated_at BEFORE UPDATE ON public.pooled_order_participants FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: pooled_orders pooled_orders_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER pooled_orders_updated_at BEFORE UPDATE ON public.pooled_orders FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: pricing_rules pricing_scope_publication_fence; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER pricing_scope_publication_fence BEFORE INSERT OR DELETE OR UPDATE ON public.pricing_rules FOR EACH ROW EXECUTE FUNCTION public.guard_pricing_scope_publication();


--
-- Name: promo_redemption_adjustments promo_redemption_adjustments_no_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER promo_redemption_adjustments_no_update BEFORE DELETE OR UPDATE ON public.promo_redemption_adjustments FOR EACH ROW EXECUTE FUNCTION public.promo_redemption_adjustments_append_only();


--
-- Name: business_appointments promotion_conversion_reverse_appointment; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER promotion_conversion_reverse_appointment AFTER UPDATE OF status, payment_status ON public.business_appointments FOR EACH ROW WHEN (((((new.status)::text = 'cancelled'::text) AND ((old.status)::text IS DISTINCT FROM 'cancelled'::text)) OR (((new.payment_status)::text = 'refunded'::text) AND ((old.payment_status)::text IS DISTINCT FROM 'refunded'::text)))) EXECUTE FUNCTION public.promotion_conversion_reverse('appointment');


--
-- Name: booking_requests promotion_conversion_reverse_booking; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER promotion_conversion_reverse_booking AFTER UPDATE OF status, payment_status, refunded_at ON public.booking_requests FOR EACH ROW WHEN (((((new.status)::text = ANY (ARRAY['cancelled'::text, 'accepted_cancelled'::text])) AND ((old.status)::text IS DISTINCT FROM (new.status)::text)) OR (((new.payment_status)::text = 'refunded'::text) AND ((old.payment_status)::text IS DISTINCT FROM 'refunded'::text)) OR ((new.refunded_at IS NOT NULL) AND (old.refunded_at IS NULL)))) EXECUTE FUNCTION public.promotion_conversion_reverse('booking');


--
-- Name: jobs promotion_conversion_reverse_job; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER promotion_conversion_reverse_job AFTER UPDATE OF status ON public.jobs FOR EACH ROW WHEN ((((new.status)::text = 'cancelled'::text) AND ((old.status)::text IS DISTINCT FROM 'cancelled'::text))) EXECUTE FUNCTION public.promotion_conversion_reverse('job');


--
-- Name: food_orders promotion_conversion_reverse_order; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER promotion_conversion_reverse_order AFTER UPDATE OF status, payment_status, refunded_at ON public.food_orders FOR EACH ROW WHEN (((((new.status)::text = ANY (ARRAY['cancelled'::text, 'refunded'::text])) AND ((old.status)::text IS DISTINCT FROM (new.status)::text)) OR (((new.payment_status)::text = 'refunded'::text) AND ((old.payment_status)::text IS DISTINCT FROM 'refunded'::text)) OR ((new.refunded_at IS NOT NULL) AND (old.refunded_at IS NULL)))) EXECUTE FUNCTION public.promotion_conversion_reverse('order');


--
-- Name: purchase_orders purchase_order_state_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER purchase_order_state_integrity_guard BEFORE UPDATE OF status ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION public.enforce_purchase_order_state_integrity();


--
-- Name: purchase_orders purchase_orders_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER purchase_orders_updated_at BEFORE UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: messages purge_edit_history_for_erased_message_on_body; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER purge_edit_history_for_erased_message_on_body AFTER UPDATE OF content ON public.messages FOR EACH ROW EXECUTE FUNCTION public.purge_edit_history_for_erased_message();


--
-- Name: users redact_email_digest_snapshots_on_user; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER redact_email_digest_snapshots_on_user AFTER UPDATE OF pseudonymized_at ON public.users FOR EACH ROW EXECUTE FUNCTION public.redact_email_digest_snapshots_for_erased_recipient();


--
-- Name: users redact_new_message_notifications_on_user; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER redact_new_message_notifications_on_user AFTER UPDATE OF pseudonymized_at ON public.users FOR EACH ROW EXECUTE FUNCTION public.redact_new_message_notifications_for_erased_subject();


--
-- Name: users redact_scheduled_messages_for_erased_sender_on_user; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER redact_scheduled_messages_for_erased_sender_on_user AFTER UPDATE OF pseudonymized_at ON public.users FOR EACH ROW EXECUTE FUNCTION public.redact_scheduled_messages_for_erased_sender();


--
-- Name: restaurant_app_devices restaurant_app_devices_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_app_devices_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_app_devices FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: food_restaurants restaurant_brand_created; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_brand_created BEFORE INSERT ON public.food_restaurants FOR EACH ROW EXECUTE FUNCTION public.restaurant_brand_assign();


--
-- Name: restaurant_crew_shifts restaurant_crew_shifts_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_crew_shifts_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_crew_shifts FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: restaurant_crew_task_events restaurant_crew_task_events_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_crew_task_events_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_crew_task_events FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: restaurant_crew_tasks restaurant_crew_tasks_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_crew_tasks_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_crew_tasks FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: food_restaurants restaurant_default_region_created; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_default_region_created AFTER INSERT ON public.food_restaurants FOR EACH ROW EXECUTE FUNCTION public.restaurant_default_region_created();


--
-- Name: food_restaurants restaurant_default_store_created; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_default_store_created AFTER INSERT ON public.food_restaurants FOR EACH ROW EXECUTE FUNCTION public.restaurant_default_store_created();


--
-- Name: restaurant_delivery_marketplace_integrations restaurant_delivery_marketplace_integration_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_delivery_marketplace_integration_updated_at BEFORE UPDATE ON public.restaurant_delivery_marketplace_integrations FOR EACH ROW EXECUTE FUNCTION public.restaurant_delivery_marketplace_updated_at();


--
-- Name: restaurant_delivery_marketplace_orders restaurant_delivery_marketplace_order_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_delivery_marketplace_order_updated_at BEFORE UPDATE ON public.restaurant_delivery_marketplace_orders FOR EACH ROW EXECUTE FUNCTION public.restaurant_delivery_marketplace_updated_at();


--
-- Name: restaurant_app_devices restaurant_device_app_deleted; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_device_app_deleted AFTER DELETE ON public.restaurant_app_devices FOR EACH ROW EXECUTE FUNCTION public.restaurant_device_source_deleted();


--
-- Name: display_pairings restaurant_device_display_deleted; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_device_display_deleted AFTER DELETE ON public.display_pairings FOR EACH ROW EXECUTE FUNCTION public.restaurant_device_source_deleted();


--
-- Name: restaurant_app_devices restaurant_device_registry_app_device; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_device_registry_app_device AFTER INSERT OR UPDATE ON public.restaurant_app_devices FOR EACH ROW EXECUTE FUNCTION public.restaurant_device_registry_from_app_device();


--
-- Name: display_pairings restaurant_device_registry_display_pairing; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_device_registry_display_pairing AFTER INSERT OR UPDATE ON public.display_pairings FOR EACH ROW EXECUTE FUNCTION public.restaurant_device_registry_from_display_pairing();


--
-- Name: restaurant_gift_card_ledger restaurant_gift_card_ledger_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_gift_card_ledger_immutable BEFORE DELETE OR UPDATE ON public.restaurant_gift_card_ledger FOR EACH ROW EXECUTE FUNCTION public.restaurant_gift_card_evidence_immutable();


--
-- Name: restaurant_gift_card_products restaurant_gift_card_products_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_gift_card_products_updated_at BEFORE UPDATE ON public.restaurant_gift_card_products FOR EACH ROW EXECUTE FUNCTION public.restaurant_gift_card_products_updated_at();


--
-- Name: restaurant_gift_card_reconciliations restaurant_gift_card_reconciliation_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_gift_card_reconciliation_immutable BEFORE DELETE OR UPDATE ON public.restaurant_gift_card_reconciliations FOR EACH ROW EXECUTE FUNCTION public.restaurant_gift_card_evidence_immutable();


--
-- Name: restaurant_gift_cards restaurant_gift_card_value_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_gift_card_value_updated_at BEFORE UPDATE ON public.restaurant_gift_cards FOR EACH ROW EXECUTE FUNCTION public.restaurant_gift_card_value_updated_at();


--
-- Name: restaurant_inventory_adjustments restaurant_inventory_adjustments_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_inventory_adjustments_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_inventory_adjustments FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('item');


--
-- Name: restaurant_inventory_items restaurant_inventory_items_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_inventory_items_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_inventory_items FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: restaurant_inventory_order_reservations restaurant_inventory_order_reservations_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_inventory_order_reservations_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_inventory_order_reservations FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('order');


--
-- Name: restaurant_inventory_purchase_requests restaurant_inventory_purchase_requests_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_inventory_purchase_requests_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_inventory_purchase_requests FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: restaurant_inventory_receipts restaurant_inventory_receipts_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_inventory_receipts_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_inventory_receipts FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: restaurant_inventory_supplier_issues restaurant_inventory_supplier_issues_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_inventory_supplier_issues_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_inventory_supplier_issues FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: restaurant_inventory_transfers restaurant_inventory_transfers_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_inventory_transfers_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_inventory_transfers FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('item');


--
-- Name: restaurant_kitchen_events restaurant_kitchen_events_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_kitchen_events_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_kitchen_events FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('order');


--
-- Name: restaurant_kitchen_stations restaurant_kitchen_stations_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_kitchen_stations_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_kitchen_stations FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('device');


--
-- Name: restaurant_locations restaurant_location_default_region; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_location_default_region BEFORE INSERT OR UPDATE OF restaurant_id, region_id ON public.restaurant_locations FOR EACH ROW EXECUTE FUNCTION public.restaurant_location_default_region();


--
-- Name: restaurant_location_memberships restaurant_location_membership_tenant; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_location_membership_tenant BEFORE INSERT OR UPDATE OF restaurant_id, membership_id ON public.restaurant_location_memberships FOR EACH ROW EXECUTE FUNCTION public.validate_restaurant_location_membership_tenant();


--
-- Name: restaurant_locations restaurant_location_require_launch; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_location_require_launch BEFORE INSERT OR UPDATE OF status ON public.restaurant_locations FOR EACH ROW EXECUTE FUNCTION public.restaurant_location_require_launch();


--
-- Name: restaurant_loyalty_campaign_deliveries restaurant_loyalty_campaign_delivery_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_loyalty_campaign_delivery_updated_at BEFORE UPDATE ON public.restaurant_loyalty_campaign_deliveries FOR EACH ROW EXECUTE FUNCTION public.restaurant_loyalty_campaign_updated_at();


--
-- Name: restaurant_loyalty_campaigns restaurant_loyalty_campaign_location_ids_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_loyalty_campaign_location_ids_guard BEFORE INSERT OR UPDATE OF restaurant_id, location_ids ON public.restaurant_loyalty_campaigns FOR EACH ROW EXECUTE FUNCTION public.restaurant_loyalty_campaign_location_ids_guard();


--
-- Name: restaurant_loyalty_campaigns restaurant_loyalty_campaign_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_loyalty_campaign_updated_at BEFORE UPDATE ON public.restaurant_loyalty_campaigns FOR EACH ROW EXECUTE FUNCTION public.restaurant_loyalty_campaign_updated_at();


--
-- Name: restaurant_pos_approvals restaurant_pos_approvals_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_pos_approvals_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_pos_approvals FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('shift');


--
-- Name: restaurant_pos_drawer_events restaurant_pos_drawer_events_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_pos_drawer_events_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_pos_drawer_events FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('shift');


--
-- Name: restaurant_pos_payments restaurant_pos_payments_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_pos_payments_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_pos_payments FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('order');


--
-- Name: restaurant_pos_pending_operations restaurant_pos_pending_operations_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_pos_pending_operations_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_pos_pending_operations FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('device');


--
-- Name: restaurant_pos_receipt_events restaurant_pos_receipt_events_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_pos_receipt_events_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_pos_receipt_events FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('order');


--
-- Name: restaurant_pos_shifts restaurant_pos_shifts_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_pos_shifts_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_pos_shifts FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: restaurant_printer_jobs restaurant_printer_jobs_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_printer_jobs_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_printer_jobs FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('order');


--
-- Name: restaurant_printer_settings restaurant_printer_settings_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_printer_settings_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_printer_settings FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: restaurant_regions restaurant_regions_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_regions_updated_at BEFORE UPDATE ON public.restaurant_regions FOR EACH ROW EXECUTE FUNCTION public.restaurant_regions_updated_at();


--
-- Name: restaurant_runner_settlements restaurant_runner_settlements_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_runner_settlements_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_runner_settlements FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('primary');


--
-- Name: restaurant_runner_tasks restaurant_runner_tasks_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_runner_tasks_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_runner_tasks FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('order');


--
-- Name: food_menu_categories restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.food_menu_categories FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: food_menu_items restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.food_menu_items FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: food_modifier_groups restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.food_modifier_groups FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: food_modifiers restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.food_modifiers FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: food_order_item_modifiers restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.food_order_item_modifiers FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: food_order_items restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.food_order_items FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: food_orders restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.food_orders FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: food_restaurants restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.food_restaurants FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: restaurant_app_devices restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.restaurant_app_devices FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: restaurant_inventory_availability_events restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.restaurant_inventory_availability_events FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: restaurant_inventory_item_mappings restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.restaurant_inventory_item_mappings FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: restaurant_inventory_items restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.restaurant_inventory_items FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: restaurant_kitchen_stations restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.restaurant_kitchen_stations FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: restaurant_locations restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.restaurant_locations FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: restaurant_runner_tasks restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.restaurant_runner_tasks FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: restaurant_screen_tickets restaurant_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_change AFTER INSERT OR DELETE OR UPDATE ON public.restaurant_screen_tickets FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_change_trigger();


--
-- Name: restaurant_screen_events restaurant_screen_events_notify; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_events_notify AFTER INSERT ON public.restaurant_screen_events FOR EACH ROW EXECUTE FUNCTION public.oxsteed_outbox_notify('oxsteed_screen_events');


--
-- Name: food_order_items restaurant_screen_item_revision; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_item_revision BEFORE UPDATE ON public.food_order_items FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_revision_guard();


--
-- Name: food_orders restaurant_screen_order_revision; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_order_revision BEFORE UPDATE ON public.food_orders FOR EACH ROW EXECUTE FUNCTION public.restaurant_screen_revision_guard();


--
-- Name: restaurant_screen_tickets restaurant_screen_tickets_operational_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_screen_tickets_operational_location BEFORE INSERT OR UPDATE OF restaurant_id, location_id ON public.restaurant_screen_tickets FOR EACH ROW EXECUTE FUNCTION public.restaurant_fill_operational_location('device');


--
-- Name: restaurant_store_menu_overrides restaurant_store_menu_screen_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER restaurant_store_menu_screen_change AFTER INSERT OR UPDATE ON public.restaurant_store_menu_overrides FOR EACH ROW EXECUTE FUNCTION public.restaurant_store_menu_changed();


--
-- Name: credit_sanctions_custom_entries sanctions_custom_birth_dates_shadow_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER sanctions_custom_birth_dates_shadow_invalidate AFTER UPDATE OF birth_dates ON public.credit_sanctions_custom_entries FOR EACH ROW EXECUTE FUNCTION public.invalidate_sanctions_custom_birth_dates_shadow();


--
-- Name: credit_sanctions_list_entries sanctions_list_birth_dates_shadow_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER sanctions_list_birth_dates_shadow_invalidate AFTER UPDATE OF birth_dates, source_id, version_id ON public.credit_sanctions_list_entries FOR EACH ROW EXECUTE FUNCTION public.invalidate_sanctions_list_birth_dates_shadow();


--
-- Name: credit_sanctions_screening_matches sanctions_match_birth_dates_shadow_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER sanctions_match_birth_dates_shadow_invalidate AFTER UPDATE OF birth_dates, screening_id ON public.credit_sanctions_screening_matches FOR EACH ROW EXECUTE FUNCTION public.invalidate_sanctions_match_birth_dates_shadow();


--
-- Name: settings_change_requests settings_change_requests_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER settings_change_requests_updated_at BEFORE UPDATE ON public.settings_change_requests FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: settlement_source_history settlement_source_history_capture_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER settlement_source_history_capture_only BEFORE INSERT ON public.settlement_source_history FOR EACH ROW EXECUTE FUNCTION public.guard_settlement_source_history_insert();


--
-- Name: settlement_source_history settlement_source_history_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER settlement_source_history_immutable BEFORE DELETE OR UPDATE OR TRUNCATE ON public.settlement_source_history FOR EACH STATEMENT EXECUTE FUNCTION public.reject_settlement_source_history_mutation();


--
-- Name: settlement_statement_documents settlement_statement_documents_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER settlement_statement_documents_immutable BEFORE DELETE OR UPDATE ON public.settlement_statement_documents FOR EACH ROW EXECUTE FUNCTION public.prevent_settlement_statement_document_change();


--
-- Name: shipment_records shipment_records_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER shipment_records_updated_at BEFORE UPDATE ON public.shipment_records FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: sourcing_requests sourcing_requests_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER sourcing_requests_updated_at BEFORE UPDATE ON public.sourcing_requests FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: statement_amendment_proposals statement_amendment_proposals_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER statement_amendment_proposals_guard BEFORE UPDATE ON public.statement_amendment_proposals FOR EACH ROW EXECUTE FUNCTION public.guard_statement_amendment_transition();


--
-- Name: statement_amendment_versions statement_amendment_versions_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER statement_amendment_versions_immutable BEFORE DELETE OR UPDATE ON public.statement_amendment_versions FOR EACH ROW EXECUTE FUNCTION public.prevent_statement_amendment_version_change();


--
-- Name: statement_artifacts statement_artifact_ready_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER statement_artifact_ready_immutable BEFORE DELETE OR UPDATE ON public.statement_artifacts FOR EACH ROW EXECUTE FUNCTION public.protect_ready_statement_artifact();


--
-- Name: statement_export_files statement_export_files_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER statement_export_files_immutable BEFORE DELETE OR UPDATE ON public.statement_export_files FOR EACH ROW EXECUTE FUNCTION public.statement_export_evidence_immutable();


--
-- Name: statement_export_jobs statement_export_job_evidence_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER statement_export_job_evidence_guard BEFORE DELETE OR UPDATE ON public.statement_export_jobs FOR EACH ROW EXECUTE FUNCTION public.statement_export_job_evidence_guard();


--
-- Name: statement_export_rows statement_export_rows_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER statement_export_rows_immutable BEFORE DELETE OR UPDATE ON public.statement_export_rows FOR EACH ROW EXECUTE FUNCTION public.statement_export_evidence_immutable();


--
-- Name: statement_account_jobs statement_original_language_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER statement_original_language_immutable BEFORE UPDATE ON public.statement_account_jobs FOR EACH ROW EXECUTE FUNCTION public.protect_statement_issuance_language();


--
-- Name: statement_snapshots statement_snapshot_document_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER statement_snapshot_document_immutable BEFORE DELETE OR UPDATE ON public.statement_snapshots FOR EACH ROW EXECUTE FUNCTION public.statement_snapshot_document_immutable();


--
-- Name: store_hubs store_hub_device_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER store_hub_device_guard BEFORE INSERT OR UPDATE OF device_id, restaurant_id, location_id ON public.store_hubs FOR EACH ROW EXECUTE FUNCTION public.store_hub_device_guard();


--
-- Name: supplier_products supplier_products_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER supplier_products_updated_at BEFORE UPDATE ON public.supplier_products FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: supplier_profiles supplier_profiles_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER supplier_profiles_updated_at BEFORE UPDATE ON public.supplier_profiles FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: supplier_quotes supplier_quotes_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER supplier_quotes_updated_at BEFORE UPDATE ON public.supplier_quotes FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: support_conversations support_case_terminal_integrity_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER support_case_terminal_integrity_guard BEFORE UPDATE OF status ON public.support_conversations FOR EACH ROW EXECUTE FUNCTION public.enforce_support_case_terminal_integrity();


--
-- Name: support_conversations support_conversations_customer_event; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER support_conversations_customer_event AFTER INSERT OR UPDATE OF status ON public.support_conversations FOR EACH ROW EXECUTE FUNCTION public.customer_event_capture();


--
-- Name: trades_diagnostic_requests trades_diagnostic_address_shadow_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trades_diagnostic_address_shadow_invalidate AFTER UPDATE ON public.trades_diagnostic_requests FOR EACH ROW EXECUTE FUNCTION public.invalidate_trades_diagnostic_address_shadow();


--
-- Name: access_grant_changes trg_access_grant_changes_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_access_grant_changes_immutable BEFORE DELETE OR UPDATE ON public.access_grant_changes FOR EACH ROW WHEN ((pg_trigger_depth() = 0)) EXECUTE FUNCTION public.access_grant_changes_immutable();


--
-- Name: access_policy_rollback_plans trg_access_policy_rollback_plans_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_access_policy_rollback_plans_immutable BEFORE DELETE OR UPDATE ON public.access_policy_rollback_plans FOR EACH ROW WHEN ((pg_trigger_depth() = 0)) EXECUTE FUNCTION public.access_policy_rollback_plans_immutable();


--
-- Name: access_policy_versions trg_access_policy_versions_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_access_policy_versions_immutable BEFORE DELETE OR UPDATE ON public.access_policy_versions FOR EACH ROW WHEN ((pg_trigger_depth() = 0)) EXECUTE FUNCTION public.access_policy_versions_immutable();


--
-- Name: access_request_decisions trg_access_request_decisions_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_access_request_decisions_immutable BEFORE DELETE OR UPDATE ON public.access_request_decisions FOR EACH ROW WHEN ((pg_trigger_depth() = 0)) EXECUTE FUNCTION public.access_request_decisions_immutable();


--
-- Name: jobs trg_address_reveal_log; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_address_reveal_log AFTER UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.log_address_reveal();


--
-- Name: admin_audit_log trg_admin_audit_hash_chain; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_admin_audit_hash_chain BEFORE INSERT ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.set_admin_audit_hash_chain();


--
-- Name: admin_audit_log trg_admin_audit_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_admin_audit_immutable BEFORE UPDATE ON public.admin_audit_log FOR EACH ROW EXECUTE FUNCTION public.prevent_admin_audit_update();


--
-- Name: appointment_address_private trg_appointment_address_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_appointment_address_guard BEFORE INSERT OR UPDATE ON public.appointment_address_private FOR EACH ROW EXECUTE FUNCTION public.guard_appointment_address_private();


--
-- Name: appointments trg_appointment_address_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_appointment_address_invalidate AFTER UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.invalidate_appointment_address_private();


--
-- Name: appointments trg_appointments_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_appointments_updated BEFORE UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: availability_blocks trg_availability_blocks_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_availability_blocks_updated BEFORE UPDATE ON public.availability_blocks FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: background_candidate_successor_indexes trg_background_candidate_successor_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_background_candidate_successor_guard BEFORE INSERT OR UPDATE ON public.background_candidate_successor_indexes FOR EACH ROW EXECUTE FUNCTION public.guard_background_candidate_successor();


--
-- Name: background_checks trg_background_candidate_successor_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_background_candidate_successor_invalidate AFTER UPDATE ON public.background_checks FOR EACH ROW EXECUTE FUNCTION public.invalidate_background_candidate_successor();


--
-- Name: bids trg_bid_count; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_bid_count AFTER INSERT OR DELETE ON public.bids FOR EACH ROW EXECUTE FUNCTION public.update_bid_count();


--
-- Name: bids trg_bids_canonical_amount; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_bids_canonical_amount BEFORE INSERT OR UPDATE OF amount, amount_cents ON public.bids FOR EACH ROW EXECUTE FUNCTION public.bids_canonical_amount();


--
-- Name: bids trg_bids_currency_and_minor_units; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_bids_currency_and_minor_units BEFORE INSERT OR UPDATE OF amount, amount_cents, currency_code ON public.bids FOR EACH ROW EXECUTE FUNCTION public.bids_currency_and_minor_units();


--
-- Name: bids trg_bids_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_bids_updated BEFORE UPDATE ON public.bids FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: booking_update_email_successor_indexes trg_booking_update_email_successor_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_booking_update_email_successor_guard BEFORE INSERT OR UPDATE ON public.booking_update_email_successor_indexes FOR EACH ROW EXECUTE FUNCTION public.guard_booking_update_email_successor();


--
-- Name: booking_link_update_emails trg_booking_update_email_successor_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_booking_update_email_successor_invalidate AFTER UPDATE ON public.booking_link_update_emails FOR EACH ROW EXECUTE FUNCTION public.invalidate_booking_update_email_successor();


--
-- Name: business_clients trg_business_client_address_binding; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_business_client_address_binding BEFORE UPDATE OF id, business_id, address_line, address_line_encrypted ON public.business_clients FOR EACH ROW EXECUTE FUNCTION public.guard_business_client_address_binding();


--
-- Name: business_clients trg_business_clients_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_business_clients_updated_at BEFORE UPDATE ON public.business_clients FOR EACH ROW EXECUTE FUNCTION public.set_business_clients_updated_at();


--
-- Name: business_ein_successor_indexes trg_business_ein_successor_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_business_ein_successor_guard BEFORE INSERT OR UPDATE ON public.business_ein_successor_indexes FOR EACH ROW EXECUTE FUNCTION public.guard_business_ein_successor();


--
-- Name: businesses trg_business_ein_successor_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_business_ein_successor_invalidate AFTER UPDATE ON public.businesses FOR EACH ROW EXECUTE FUNCTION public.invalidate_business_ein_successor();


--
-- Name: business_events trg_business_events_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_business_events_updated_at BEFORE UPDATE ON public.business_events FOR EACH ROW EXECUTE FUNCTION public.set_business_events_updated_at();


--
-- Name: business_reviews trg_business_reviews_aggregates; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_business_reviews_aggregates AFTER INSERT OR DELETE OR UPDATE ON public.business_reviews FOR EACH ROW EXECUTE FUNCTION public.trg_business_reviews_sync_aggregates();


--
-- Name: business_staff_shifts trg_capture_shift_version; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_capture_shift_version AFTER INSERT OR UPDATE ON public.business_staff_shifts FOR EACH ROW EXECUTE FUNCTION public.capture_business_staff_shift_version();


--
-- Name: corporate_assignments trg_corp_assignments_touch; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_corp_assignments_touch BEFORE UPDATE ON public.corporate_assignments FOR EACH ROW EXECUTE FUNCTION public.corp_assignments_touch_updated_at();


--
-- Name: country_packs trg_country_packs_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_country_packs_updated_at BEFORE UPDATE ON public.country_packs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: credit_bank_payout_instructions trg_credit_bank_reference_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_credit_bank_reference_private_invalidate AFTER UPDATE ON public.credit_bank_payout_instructions FOR EACH ROW EXECUTE FUNCTION public.invalidate_credit_bank_reference_private();


--
-- Name: oxsteed_credit_cards trg_credit_card_shipping_address_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_credit_card_shipping_address_private_invalidate AFTER UPDATE ON public.oxsteed_credit_cards FOR EACH ROW EXECUTE FUNCTION public.invalidate_credit_card_shipping_address_private();


--
-- Name: users trg_credit_kyc_name_change; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_credit_kyc_name_change AFTER UPDATE OF first_name, last_name ON public.users FOR EACH ROW EXECUTE FUNCTION public.credit_kyc_name_change_trigger();


--
-- Name: credit_payout_destinations trg_credit_payout_bank_code_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_credit_payout_bank_code_private_invalidate AFTER UPDATE ON public.credit_payout_destinations FOR EACH ROW EXECUTE FUNCTION public.invalidate_credit_payout_bank_code_private();


--
-- Name: credit_payout_destinations trg_credit_payout_bank_name_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_credit_payout_bank_name_private_invalidate AFTER UPDATE OF user_id, bank_name ON public.credit_payout_destinations FOR EACH ROW EXECUTE FUNCTION public.invalidate_credit_payout_bank_name_private();


--
-- Name: payments trg_credit_sanctions_payments; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_credit_sanctions_payments AFTER INSERT OR UPDATE OF captured_at ON public.payments FOR EACH ROW EXECUTE FUNCTION public.credit_sanctions_payments_trigger();


--
-- Name: job_tips trg_credit_sanctions_tips; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_credit_sanctions_tips AFTER INSERT ON public.job_tips FOR EACH ROW EXECUTE FUNCTION public.credit_sanctions_tips_trigger();


--
-- Name: users trg_credit_sanctions_users; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_credit_sanctions_users AFTER INSERT OR UPDATE OF first_name, last_name, country ON public.users FOR EACH ROW EXECUTE FUNCTION public.credit_sanctions_users_trigger();


--
-- Name: customer_policy_acceptance trg_customer_policy_ip_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_customer_policy_ip_private_invalidate AFTER UPDATE ON public.customer_policy_acceptance FOR EACH ROW EXECUTE FUNCTION public.invalidate_customer_policy_ip_private();


--
-- Name: delivery_order_address_private trg_delivery_order_address_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_delivery_order_address_guard BEFORE INSERT OR UPDATE ON public.delivery_order_address_private FOR EACH ROW EXECUTE FUNCTION public.guard_delivery_order_address_private();


--
-- Name: delivery_orders trg_delivery_order_address_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_delivery_order_address_invalidate AFTER UPDATE ON public.delivery_orders FOR EACH ROW EXECUTE FUNCTION public.invalidate_delivery_order_address_private();


--
-- Name: delivery_jobs trg_delivery_parent_stop_addresses_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_delivery_parent_stop_addresses_invalidate AFTER UPDATE ON public.delivery_jobs FOR EACH ROW EXECUTE FUNCTION public.invalidate_delivery_parent_stop_addresses();


--
-- Name: delivery_stop_address_private trg_delivery_stop_address_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_delivery_stop_address_guard BEFORE INSERT OR UPDATE ON public.delivery_stop_address_private FOR EACH ROW EXECUTE FUNCTION public.guard_delivery_stop_address_private();


--
-- Name: delivery_job_stops trg_delivery_stop_address_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_delivery_stop_address_invalidate AFTER UPDATE ON public.delivery_job_stops FOR EACH ROW EXECUTE FUNCTION public.invalidate_delivery_stop_address_private();


--
-- Name: direct_customer_locations trg_direct_location_address_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_direct_location_address_private_invalidate AFTER UPDATE OF user_id, address_line1, address_line2, postal_code ON public.direct_customer_locations FOR EACH ROW EXECUTE FUNCTION public.invalidate_direct_location_address_private();


--
-- Name: feature_flags trg_feature_flags_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_feature_flags_updated BEFORE UPDATE ON public.feature_flags FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: food_credit_disputes trg_food_credit_disputes_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_credit_disputes_updated_at BEFORE UPDATE ON public.food_credit_disputes FOR EACH ROW EXECUTE FUNCTION public.trg_touch_food_credit_disputes();


--
-- Name: food_customer_profiles trg_food_customer_profiles_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_customer_profiles_updated_at BEFORE UPDATE ON public.food_customer_profiles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: food_customer_wallet_accounts trg_food_customer_wallet_accounts_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_customer_wallet_accounts_updated_at BEFORE UPDATE ON public.food_customer_wallet_accounts FOR EACH ROW EXECUTE FUNCTION public.trg_touch_food_customer_wallet_accounts();


--
-- Name: food_menu_categories trg_food_menu_categories_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_menu_categories_updated_at BEFORE UPDATE ON public.food_menu_categories FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: food_menu_items trg_food_menu_items_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_menu_items_updated_at BEFORE UPDATE ON public.food_menu_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: food_order_items trg_food_order_items_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_order_items_updated_at BEFORE UPDATE ON public.food_order_items FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: food_orders trg_food_orders_pickup_code; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_orders_pickup_code BEFORE INSERT ON public.food_orders FOR EACH ROW EXECUTE FUNCTION public.food_orders_pickup_code();


--
-- Name: food_orders trg_food_orders_refresh_restaurant_order_stats; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_orders_refresh_restaurant_order_stats AFTER INSERT OR DELETE OR UPDATE ON public.food_orders FOR EACH ROW EXECUTE FUNCTION public.trg_refresh_food_restaurant_order_stats();


--
-- Name: food_orders trg_food_orders_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_orders_updated_at BEFORE UPDATE ON public.food_orders FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: food_restaurant_customer_messages trg_food_restaurant_customer_messages_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_restaurant_customer_messages_updated_at BEFORE UPDATE ON public.food_restaurant_customer_messages FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: food_restaurant_reports trg_food_restaurant_reports_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_restaurant_reports_updated_at BEFORE UPDATE ON public.food_restaurant_reports FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: food_restaurants trg_food_restaurants_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_restaurants_updated_at BEFORE UPDATE ON public.food_restaurants FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: food_reviews trg_food_reviews_refresh_restaurant_rating; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_reviews_refresh_restaurant_rating AFTER INSERT OR DELETE OR UPDATE ON public.food_reviews FOR EACH ROW EXECUTE FUNCTION public.trg_refresh_food_restaurant_rating();


--
-- Name: food_customer_wallet_load_requests trg_food_wallet_load_requests_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_food_wallet_load_requests_updated_at BEFORE UPDATE ON public.food_customer_wallet_load_requests FOR EACH ROW EXECUTE FUNCTION public.trg_touch_food_customer_wallet_load_requests();


--
-- Name: appointments trg_helper_capacity_limits; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_helper_capacity_limits BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.enforce_helper_capacity_limits();


--
-- Name: helper_profiles trg_helper_profiles_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_helper_profiles_updated BEFORE UPDATE ON public.helper_profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: users trg_invalidate_user_legacy_background_archive; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_invalidate_user_legacy_background_archive AFTER UPDATE OF background_check_id, background_check_report_id, deleted_at, deletion_type, deletion_scheduled_at, deletion_finalized_at, original_email_hash ON public.users FOR EACH ROW EXECUTE FUNCTION public.invalidate_user_legacy_background_archive();


--
-- Name: jobs trg_job_completion_counter; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_job_completion_counter AFTER UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.increment_helper_jobs();


--
-- Name: job_creation_requests trg_job_creation_request_identity; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_job_creation_request_identity BEFORE INSERT OR UPDATE ON public.job_creation_requests FOR EACH ROW EXECUTE FUNCTION public.guard_job_creation_request_identity();


--
-- Name: jobs trg_jobs_canonical_fields; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_jobs_canonical_fields BEFORE INSERT OR UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.jobs_canonical_fields();


--
-- Name: jobs trg_jobs_timezone_and_minor_units; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_jobs_timezone_and_minor_units BEFORE INSERT OR UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.jobs_timezone_and_minor_units();


--
-- Name: jobs trg_jobs_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_jobs_updated BEFORE UPDATE ON public.jobs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: user_legal_acceptances trg_legal_acceptance_ip_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_legal_acceptance_ip_private_invalidate AFTER UPDATE ON public.user_legal_acceptances FOR EACH ROW EXECUTE FUNCTION public.invalidate_legal_acceptance_ip_private();


--
-- Name: life_habits trg_life_habits_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_life_habits_updated_at BEFORE UPDATE ON public.life_habits FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: login_agreements trg_login_agreement_ip_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_login_agreement_ip_private_invalidate AFTER UPDATE ON public.login_agreements FOR EACH ROW EXECUTE FUNCTION public.invalidate_login_agreement_ip_private();


--
-- Name: learn_product_links trg_lpl_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_lpl_updated_at BEFORE UPDATE ON public.learn_product_links FOR EACH ROW EXECUTE FUNCTION public.set_lpl_updated_at();


--
-- Name: main_app_data_export_requests trg_main_app_data_export_requests_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_main_app_data_export_requests_updated_at BEFORE UPDATE ON public.main_app_data_export_requests FOR EACH ROW EXECUTE FUNCTION public.trg_touch_main_app_money_surfaces();


--
-- Name: support_conversations trg_main_app_payment_dispute_sync_case; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_main_app_payment_dispute_sync_case AFTER UPDATE OF status ON public.support_conversations FOR EACH ROW EXECUTE FUNCTION public.main_app_payment_dispute_sync_case();


--
-- Name: main_app_payment_disputes trg_main_app_payment_disputes_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_main_app_payment_disputes_updated_at BEFORE UPDATE ON public.main_app_payment_disputes FOR EACH ROW EXECUTE FUNCTION public.trg_touch_main_app_money_surfaces();


--
-- Name: main_app_payment_requests trg_main_app_payment_requests_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_main_app_payment_requests_updated_at BEFORE UPDATE ON public.main_app_payment_requests FOR EACH ROW EXECUTE FUNCTION public.trg_touch_main_app_payment_requests();


--
-- Name: main_app_payout_requests trg_main_app_payout_requests_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_main_app_payout_requests_updated_at BEFORE UPDATE ON public.main_app_payout_requests FOR EACH ROW EXECUTE FUNCTION public.trg_touch_main_app_money_surfaces();


--
-- Name: credit_participants trg_mark_oxsteed_credit_helper_participant_accounts; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_mark_oxsteed_credit_helper_participant_accounts AFTER INSERT OR UPDATE OF participant_type, partner_id ON public.credit_participants FOR EACH ROW EXECUTE FUNCTION public.mark_oxsteed_credit_helper_participant_accounts();


--
-- Name: oxsteed_credit_accounts trg_mark_oxsteed_credit_helper_payable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_mark_oxsteed_credit_helper_payable BEFORE INSERT ON public.oxsteed_credit_accounts FOR EACH ROW EXECUTE FUNCTION public.mark_oxsteed_credit_helper_payable();


--
-- Name: marketplace_orders trg_marketplace_order_shipping_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_marketplace_order_shipping_private_invalidate AFTER UPDATE ON public.marketplace_orders FOR EACH ROW EXECUTE FUNCTION public.invalidate_marketplace_order_shipping_private();


--
-- Name: markets trg_markets_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_markets_updated BEFORE UPDATE ON public.markets FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: mode_platform_approvals trg_mode_approvals_touch; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_mode_approvals_touch BEFORE UPDATE ON public.mode_platform_approvals FOR EACH ROW EXECUTE FUNCTION public.touch_mode_policies_updated_at();


--
-- Name: mode_platform_approval_policies trg_mode_policies_touch; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_mode_policies_touch BEFORE UPDATE ON public.mode_platform_approval_policies FOR EACH ROW EXECUTE FUNCTION public.touch_mode_policies_updated_at();


--
-- Name: notification_preferences trg_notification_preferences_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_notification_preferences_updated BEFORE UPDATE ON public.notification_preferences FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: payout_methods trg_payout_method_display_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_payout_method_display_private_invalidate AFTER UPDATE OF helper_id, bank_name, routing_number_last_four ON public.payout_methods FOR EACH ROW EXECUTE FUNCTION public.invalidate_payout_method_display_private();


--
-- Name: payout_reconciliation trg_payout_reconciliation_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_payout_reconciliation_private_invalidate AFTER UPDATE ON public.payout_reconciliation FOR EACH ROW EXECUTE FUNCTION public.invalidate_payout_reconciliation_private();


--
-- Name: payout_transactions trg_payout_transactions_completed_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_payout_transactions_completed_at BEFORE INSERT OR UPDATE ON public.payout_transactions FOR EACH ROW EXECUTE FUNCTION public.payout_transactions_stamp_completed_at();


--
-- Name: pending_registrations trg_pending_registration_address_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_pending_registration_address_private_invalidate AFTER UPDATE OF address_line1, zip_code ON public.pending_registrations FOR EACH ROW EXECUTE FUNCTION public.invalidate_pending_registration_address_private();


--
-- Name: pending_registration_successor_indexes trg_pending_registration_successor_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_pending_registration_successor_guard BEFORE INSERT OR UPDATE ON public.pending_registration_successor_indexes FOR EACH ROW EXECUTE FUNCTION public.guard_pending_registration_successor();


--
-- Name: pending_registrations trg_pending_registration_successor_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_pending_registration_successor_invalidate AFTER UPDATE ON public.pending_registrations FOR EACH ROW EXECUTE FUNCTION public.invalidate_pending_registration_successor();


--
-- Name: planned_needs trg_planned_needs_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_planned_needs_updated_at BEFORE UPDATE ON public.planned_needs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: plans trg_plans_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_plans_updated BEFORE UPDATE ON public.plans FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: platform_ledger trg_platform_ledger_sync_type; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_platform_ledger_sync_type BEFORE INSERT ON public.platform_ledger FOR EACH ROW EXECUTE FUNCTION public.platform_ledger_sync_type();


--
-- Name: pooled_participant_destination_private trg_pooled_participant_destination_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_pooled_participant_destination_guard BEFORE INSERT OR UPDATE ON public.pooled_participant_destination_private FOR EACH ROW EXECUTE FUNCTION public.guard_pooled_participant_destination_private();


--
-- Name: pooled_order_participants trg_pooled_participant_destination_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_pooled_participant_destination_invalidate AFTER UPDATE ON public.pooled_order_participants FOR EACH ROW EXECUTE FUNCTION public.invalidate_pooled_participant_destination_private();


--
-- Name: purchase_order_destination_private trg_purchase_order_destination_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_purchase_order_destination_guard BEFORE INSERT OR UPDATE ON public.purchase_order_destination_private FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_order_destination_private();


--
-- Name: purchase_orders trg_purchase_order_destination_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_purchase_order_destination_invalidate AFTER UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION public.invalidate_purchase_order_destination_private();


--
-- Name: profile_visibility_scheduled_actions trg_pv_scheduled_actions_compat; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_pv_scheduled_actions_compat BEFORE INSERT ON public.profile_visibility_scheduled_actions FOR EACH ROW EXECUTE FUNCTION public.pv_scheduled_actions_compat();


--
-- Name: recommendation_dismissals trg_recommendation_dismissals_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_recommendation_dismissals_updated_at BEFORE UPDATE ON public.recommendation_dismissals FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_app_devices trg_restaurant_app_devices_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_app_devices_updated_at BEFORE UPDATE ON public.restaurant_app_devices FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: food_customer_wallet_accounts trg_restaurant_credit_exposure_delta; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_credit_exposure_delta AFTER INSERT OR DELETE OR UPDATE ON public.food_customer_wallet_accounts FOR EACH ROW EXECUTE FUNCTION public.trg_maintain_restaurant_credit_exposure();


--
-- Name: restaurant_crew_tasks trg_restaurant_crew_tasks_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_crew_tasks_updated_at BEFORE UPDATE ON public.restaurant_crew_tasks FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_inventory_operation_replays trg_restaurant_inventory_operation_replays_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_inventory_operation_replays_append_only BEFORE DELETE OR UPDATE ON public.restaurant_inventory_operation_replays FOR EACH ROW EXECUTE FUNCTION public.restaurant_inventory_operation_replays_append_only();


--
-- Name: restaurant_kitchen_stations trg_restaurant_kitchen_stations_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_kitchen_stations_updated_at BEFORE UPDATE ON public.restaurant_kitchen_stations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_location_memberships trg_restaurant_location_rate_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_location_rate_private_invalidate AFTER UPDATE ON public.restaurant_location_memberships FOR EACH ROW EXECUTE FUNCTION public.invalidate_restaurant_location_rate_private();


--
-- Name: food_menu_items trg_restaurant_menu_item_change_log; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_menu_item_change_log AFTER UPDATE ON public.food_menu_items FOR EACH ROW EXECUTE FUNCTION public.restaurant_menu_item_change_log();


--
-- Name: restaurant_pos_pending_operations trg_restaurant_pos_pending_operations_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_pos_pending_operations_updated_at BEFORE UPDATE ON public.restaurant_pos_pending_operations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_printer_jobs trg_restaurant_printer_jobs_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_printer_jobs_updated_at BEFORE UPDATE ON public.restaurant_printer_jobs FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_reservations trg_restaurant_reservations_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_reservations_updated_at BEFORE UPDATE ON public.restaurant_reservations FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_runner_settlements trg_restaurant_runner_settlements_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_runner_settlements_updated_at BEFORE UPDATE ON public.restaurant_runner_settlements FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_staff_pins trg_restaurant_staff_pins_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_staff_pins_updated_at BEFORE UPDATE ON public.restaurant_staff_pins FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_store_menu_overrides trg_restaurant_store_override_change_log; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_store_override_change_log AFTER INSERT OR UPDATE ON public.restaurant_store_menu_overrides FOR EACH ROW EXECUTE FUNCTION public.restaurant_store_override_change_log();


--
-- Name: restaurant_support_cases trg_restaurant_support_cases_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_support_cases_updated_at BEFORE UPDATE ON public.restaurant_support_cases FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_support_policies trg_restaurant_support_policies_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_support_policies_updated_at BEFORE UPDATE ON public.restaurant_support_policies FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_tables trg_restaurant_tables_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_tables_updated_at BEFORE UPDATE ON public.restaurant_tables FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: restaurant_waitlist_entries trg_restaurant_waitlist_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_restaurant_waitlist_updated_at BEFORE UPDATE ON public.restaurant_waitlist_entries FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: reviews trg_review_rating_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_review_rating_update AFTER INSERT OR UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.recalculate_helper_rating();


--
-- Name: restaurant_runner_cash_ledger_events trg_runner_cash_ledger_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_runner_cash_ledger_append_only BEFORE DELETE OR UPDATE ON public.restaurant_runner_cash_ledger_events FOR EACH ROW EXECUTE FUNCTION public.forbid_runner_cash_ledger_mutation();


--
-- Name: restaurant_runner_dispatch_events trg_runner_dispatch_events_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_runner_dispatch_events_append_only BEFORE DELETE OR UPDATE ON public.restaurant_runner_dispatch_events FOR EACH ROW EXECUTE FUNCTION public.forbid_runner_dispatch_event_mutation();


--
-- Name: restaurant_runner_offline_events trg_runner_offline_events_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_runner_offline_events_append_only BEFORE DELETE OR UPDATE ON public.restaurant_runner_offline_events FOR EACH ROW EXECUTE FUNCTION public.forbid_runner_offline_event_mutation();


--
-- Name: restaurant_runner_offline_conflict_resolutions trg_runner_offline_resolutions_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_runner_offline_resolutions_append_only BEFORE DELETE OR UPDATE ON public.restaurant_runner_offline_conflict_resolutions FOR EACH ROW EXECUTE FUNCTION public.forbid_runner_offline_event_mutation();


--
-- Name: restaurant_runner_settlement_events trg_runner_settlement_events_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_runner_settlement_events_append_only BEFORE DELETE OR UPDATE ON public.restaurant_runner_settlement_events FOR EACH ROW EXECUTE FUNCTION public.forbid_runner_settlement_event_mutation();


--
-- Name: business_staff_shifts trg_schedule_business_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_schedule_business_location BEFORE INSERT OR UPDATE ON public.business_staff_shifts FOR EACH ROW EXECUTE FUNCTION public.restaurant_payroll_business_location();


--
-- Name: sessions trg_session_device_context_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_session_device_context_private_invalidate AFTER UPDATE OF user_id, ip_address, user_agent, device_info ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.invalidate_session_device_context_private();


--
-- Name: restaurant_shift_ledger_events trg_shift_ledger_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_shift_ledger_append_only BEFORE DELETE OR UPDATE ON public.restaurant_shift_ledger_events FOR EACH ROW EXECUTE FUNCTION public.forbid_shift_ledger_mutation();


--
-- Name: business_staff_shift_versions trg_shift_versions_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_shift_versions_immutable BEFORE UPDATE ON public.business_staff_shift_versions FOR EACH ROW EXECUTE FUNCTION public.reject_shift_version_update();


--
-- Name: signup_provisioning_decisions trg_signup_provisioning_decisions_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_signup_provisioning_decisions_immutable BEFORE DELETE OR UPDATE ON public.signup_provisioning_decisions FOR EACH ROW WHEN ((pg_trigger_depth() = 0)) EXECUTE FUNCTION public.signup_provisioning_decisions_immutable();


--
-- Name: business_staff_offline_punch_events trg_staff_offline_punches_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_staff_offline_punches_append_only BEFORE DELETE OR UPDATE ON public.business_staff_offline_punch_events FOR EACH ROW EXECUTE FUNCTION public.forbid_staff_offline_punch_mutation();


--
-- Name: business_staff_offline_punch_resolutions trg_staff_offline_resolutions_append_only; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_staff_offline_resolutions_append_only BEFORE DELETE OR UPDATE ON public.business_staff_offline_punch_resolutions FOR EACH ROW EXECUTE FUNCTION public.forbid_staff_offline_punch_mutation();


--
-- Name: subscriptions trg_subscriptions_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_subscriptions_updated BEFORE UPDATE ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: support_conversations trg_support_conversation_lifecycle_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_support_conversation_lifecycle_history AFTER INSERT OR UPDATE OF status ON public.support_conversations FOR EACH ROW EXECUTE FUNCTION public.record_support_conversation_lifecycle_event();


--
-- Name: support_conversation_lifecycle_events trg_support_lifecycle_events_immutable; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_support_lifecycle_events_immutable BEFORE DELETE OR UPDATE ON public.support_conversation_lifecycle_events FOR EACH ROW EXECUTE FUNCTION public.prevent_support_conversation_lifecycle_mutation();


--
-- Name: business_time_entries trg_time_entry_business_location; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_time_entry_business_location BEFORE INSERT OR UPDATE ON public.business_time_entries FOR EACH ROW EXECUTE FUNCTION public.restaurant_payroll_business_location();


--
-- Name: tool_rentals trg_tool_rentals_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_tool_rentals_updated_at BEFORE UPDATE ON public.tool_rentals FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: tool_rental_terms_acceptance trg_tool_terms_ip_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_tool_terms_ip_private_invalidate AFTER UPDATE ON public.tool_rental_terms_acceptance FOR EACH ROW EXECUTE FUNCTION public.invalidate_tool_terms_ip_private();


--
-- Name: user_homes trg_user_home_address_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_user_home_address_private_invalidate AFTER UPDATE OF user_id, address, zip ON public.user_homes FOR EACH ROW EXECUTE FUNCTION public.invalidate_user_home_address_private();


--
-- Name: user_homes trg_user_homes_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_user_homes_updated_at BEFORE UPDATE ON public.user_homes FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: users trg_user_last_login_ip_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_user_last_login_ip_private_invalidate AFTER UPDATE OF last_login_ip ON public.users FOR EACH ROW EXECUTE FUNCTION public.invalidate_user_last_login_ip_private();


--
-- Name: user_profile_street_private trg_user_profile_street_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_user_profile_street_guard BEFORE INSERT OR UPDATE ON public.user_profile_street_private FOR EACH ROW EXECUTE FUNCTION public.guard_user_profile_street_private();


--
-- Name: users trg_user_profile_street_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_user_profile_street_invalidate AFTER UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.invalidate_user_profile_street_private();


--
-- Name: user_skills trg_user_skills_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_user_skills_updated_at BEFORE UPDATE ON public.user_skills FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: user_vehicles trg_user_vehicles_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_user_vehicles_updated_at BEFORE UPDATE ON public.user_vehicles FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();


--
-- Name: user_contact_successor_indexes trg_users_contact_successor_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_users_contact_successor_guard BEFORE INSERT OR UPDATE ON public.user_contact_successor_indexes FOR EACH ROW EXECUTE FUNCTION public.guard_users_contact_successor();


--
-- Name: users trg_users_contact_successor_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_users_contact_successor_invalidate AFTER UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.invalidate_users_contact_successor();


--
-- Name: users trg_users_country_confirmation; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_users_country_confirmation BEFORE INSERT OR UPDATE OF country, phone, zip_code, state ON public.users FOR EACH ROW EXECUTE FUNCTION public.users_country_confirmation();


--
-- Name: users trg_users_internal_system_classification; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_users_internal_system_classification BEFORE INSERT OR UPDATE OF id, email, is_internal_contact_domain ON public.users FOR EACH ROW EXECUTE FUNCTION public.derive_users_internal_system_classification();


--
-- Name: users trg_users_updated; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_users_updated BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: vehicle_plate_successor_indexes trg_vehicle_plate_successor_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_vehicle_plate_successor_guard BEFORE INSERT OR UPDATE ON public.vehicle_plate_successor_indexes FOR EACH ROW EXECUTE FUNCTION public.guard_vehicle_plate_successor();


--
-- Name: delivery_vehicles trg_vehicle_plate_successor_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_vehicle_plate_successor_invalidate AFTER UPDATE ON public.delivery_vehicles FOR EACH ROW EXECUTE FUNCTION public.invalidate_vehicle_plate_successor();


--
-- Name: w9_records trg_w9_address_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_w9_address_private_invalidate AFTER UPDATE OF address, user_id ON public.w9_records FOR EACH ROW EXECUTE FUNCTION public.invalidate_w9_address_private();


--
-- Name: w9_records trg_w9_ip_audit_private_invalidate; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trg_w9_ip_audit_private_invalidate AFTER UPDATE ON public.w9_records FOR EACH ROW EXECUTE FUNCTION public.invalidate_w9_ip_audit_private();


--
-- Name: business_reviews trigger_business_review_timestamp; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_business_review_timestamp BEFORE UPDATE ON public.business_reviews FOR EACH ROW EXECUTE FUNCTION public.update_business_review_timestamp();


--
-- Name: dispute_evidence trigger_evidence_immutability; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_evidence_immutability BEFORE INSERT OR UPDATE ON public.dispute_evidence FOR EACH ROW EXECUTE FUNCTION public.hash_dispute_evidence();


--
-- Name: guest_profile_chat_inbound trigger_guest_chat_activity; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_guest_chat_activity BEFORE UPDATE ON public.guest_profile_chat_inbound FOR EACH ROW EXECUTE FUNCTION public.update_guest_chat_activity();


--
-- Name: guest_profile_chat_inbound trigger_guest_chat_transition; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_guest_chat_transition AFTER UPDATE ON public.guest_profile_chat_inbound FOR EACH ROW EXECUTE FUNCTION public.log_guest_chat_transition();


--
-- Name: sessions trigger_invalidate_parent_token; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_invalidate_parent_token AFTER INSERT ON public.sessions FOR EACH ROW EXECUTE FUNCTION public.invalidate_parent_refresh_token();


--
-- Name: appointments trigger_prevent_overlap; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_prevent_overlap BEFORE INSERT OR UPDATE ON public.appointments FOR EACH ROW EXECUTE FUNCTION public.check_appointment_overlap();


--
-- Name: users trigger_require_reverify; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_require_reverify BEFORE UPDATE ON public.users FOR EACH ROW WHEN (((new.email)::text IS DISTINCT FROM (old.email)::text)) EXECUTE FUNCTION public.require_email_verification();


--
-- Name: helper_profiles trigger_reset_location_verify; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_reset_location_verify BEFORE UPDATE ON public.helper_profiles FOR EACH ROW WHEN (((new.service_lat IS DISTINCT FROM old.service_lat) OR (new.service_lng IS DISTINCT FROM old.service_lng))) EXECUTE FUNCTION public.validate_service_area_location();


--
-- Name: product_reviews trigger_sanitize_response; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_sanitize_response BEFORE INSERT OR UPDATE ON public.product_reviews FOR EACH ROW EXECUTE FUNCTION public.sanitize_review_response();


--
-- Name: skills_lookup trigger_sanitize_skill; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_sanitize_skill BEFORE INSERT OR UPDATE ON public.skills_lookup FOR EACH ROW EXECUTE FUNCTION public.sanitize_skill_input();


--
-- Name: business_leads trigger_set_lead_number; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_set_lead_number BEFORE INSERT ON public.business_leads FOR EACH ROW EXECUTE FUNCTION public.set_lead_number();


--
-- Name: lead_quotes trigger_set_quote_number; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_set_quote_number BEFORE INSERT ON public.lead_quotes FOR EACH ROW EXECUTE FUNCTION public.set_quote_number();


--
-- Name: business_invite_tokens trigger_validate_invite_reuse; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_validate_invite_reuse BEFORE UPDATE ON public.business_invite_tokens FOR EACH ROW WHEN ((new.is_used IS DISTINCT FROM old.is_used)) EXECUTE FUNCTION public.validate_invite_token_usage();


--
-- Name: business_members trigger_validate_member_role_update; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_validate_member_role_update BEFORE UPDATE ON public.business_members FOR EACH ROW WHEN (((old.role)::text IS DISTINCT FROM (new.role)::text)) EXECUTE FUNCTION public.validate_member_role_update();


--
-- Name: product_reviews trigger_verify_reviewer; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER trigger_verify_reviewer BEFORE INSERT ON public.product_reviews FOR EACH ROW EXECUTE FUNCTION public.validate_review_eligibility();


--
-- Name: business_skills update_business_skills_timestamp_trigger; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER update_business_skills_timestamp_trigger BEFORE UPDATE ON public.business_skills FOR EACH ROW EXECUTE FUNCTION public.update_business_skills_timestamp();


--
-- Name: user_login_history user_login_history_customer_event; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER user_login_history_customer_event AFTER INSERT ON public.user_login_history FOR EACH ROW EXECUTE FUNCTION public.customer_event_capture();


--
-- Name: users users_clear_terminal_didit_session_payload; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER users_clear_terminal_didit_session_payload BEFORE UPDATE OF didit_status ON public.users FOR EACH ROW EXECUTE FUNCTION public.clear_terminal_didit_session_payload();


--
-- Name: users users_revoke_disabled_delegations; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER users_revoke_disabled_delegations AFTER UPDATE OF is_active ON public.users FOR EACH ROW EXECUTE FUNCTION public.revoke_disabled_admin_delegations();


--
-- Name: warehouses warehouses_updated_at; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER warehouses_updated_at BEFORE UPDATE ON public.warehouses FOR EACH ROW EXECUTE FUNCTION public.logistics_touch_updated_at();


--
-- Name: wms_movements wms_check_movement; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_check_movement BEFORE INSERT ON public.wms_movements FOR EACH ROW WHEN ((new.kind <> ALL (ARRAY['inspect'::text, 'hold'::text, 'release'::text, 'adjust'::text, 'pick'::text, 'pack'::text, 'stage'::text, 'ship'::text]))) EXECUTE FUNCTION public.wms_guard_movement();


--
-- Name: wms_rate_cards wms_check_rate_approval; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_check_rate_approval BEFORE INSERT ON public.wms_rate_cards FOR EACH ROW EXECUTE FUNCTION public.wms_guard_rate();


--
-- Name: wms_rate_drafts wms_check_rate_draft; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_check_rate_draft BEFORE INSERT ON public.wms_rate_drafts FOR EACH ROW EXECUTE FUNCTION public.wms_guard_rate();


--
-- Name: wms_clients wms_client_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_client_history BEFORE UPDATE OF business_id, owner_kind, tenant_id, id ON public.wms_clients FOR EACH ROW EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_bins wms_cold_bin; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_cold_bin BEFORE INSERT ON public.wms_bins FOR EACH ROW WHEN (new.cold_chain) EXECUTE FUNCTION public.wms_check_cold_bin();


--
-- Name: wms_out_steps wms_complete_dispatch; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE CONSTRAINT TRIGGER wms_complete_dispatch AFTER INSERT ON public.wms_out_steps DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.wms_complete_step();


--
-- Name: wms_movements wms_event; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_event AFTER INSERT ON public.wms_movements FOR EACH ROW EXECUTE FUNCTION public.wms_enqueue();


--
-- Name: wms_connections wms_fixed_connection; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_fixed_connection BEFORE DELETE OR UPDATE OF id, custody_id, owner_id, country, provider, partner, receiver, created_at OR TRUNCATE ON public.wms_connections FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_movements wms_floor_guard; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_floor_guard BEFORE INSERT ON public.wms_movements FOR EACH ROW EXECUTE FUNCTION public.wms_check_floor();


--
-- Name: wms_inbound_windows wms_guard_window; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_guard_window BEFORE INSERT ON public.wms_inbound_windows FOR EACH ROW EXECUTE FUNCTION public.wms_check_window();


--
-- Name: wms_asn_lines wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_asn_lines FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_asns wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_asns FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_bins wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_bins FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_connection_items wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_connection_items FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_count_cancellations wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_count_cancellations FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_counts wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_counts FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_inbound_windows wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_inbound_windows FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_integration_documents wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_integration_documents FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_integration_exports wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_integration_exports FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_integration_lines wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_integration_lines FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_integration_receipts wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_integration_receipts FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_items wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_items FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_lpns wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_lpns FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_movements wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_movements FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_observations wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_observations FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_operations wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_operations FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_out_lines wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_out_lines FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_out_orders wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_out_orders FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_out_steps wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_out_steps FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_outbox wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_outbox FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_pick_tasks wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_pick_tasks FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_policies wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_policies FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_rate_cards wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_rate_cards FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_rate_drafts wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_rate_drafts FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_receipt_lines wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_receipt_lines FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_reconciliations wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_reconciliations FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_skus wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_skus FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_storage_contents wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_storage_contents FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_storage_days wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_storage_days FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


--
-- Name: wms_unbilled wms_immutable_history; Type: TRIGGER; Schema: public; Owner: baseline_fixture_owner
--

CREATE TRIGGER wms_immutable_history BEFORE DELETE OR UPDATE OR TRUNCATE ON public.wms_unbilled FOR EACH STATEMENT EXECUTE FUNCTION public.wms_immutable();


