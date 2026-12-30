--
-- Name: idx_logistics_buyer_quotes_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_buyer_quotes_reference ON public.logistics_buyer_quotes USING btree (reference);


--
-- Name: idx_logistics_buyer_quotes_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_buyer_quotes_status ON public.logistics_buyer_quotes USING btree (status);


--
-- Name: idx_logistics_internal_access_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_internal_access_active ON public.logistics_internal_access_credentials USING btree (is_active);


--
-- Name: idx_logistics_internal_access_admin_portal; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_internal_access_admin_portal ON public.logistics_internal_access_credentials USING btree (admin_portal_enabled);


--
-- Name: idx_logistics_internal_access_name_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_logistics_internal_access_name_unique ON public.logistics_internal_access_credentials USING btree (lower((internal_name)::text));


--
-- Name: idx_logistics_internal_access_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_internal_access_user ON public.logistics_internal_access_credentials USING btree (user_id);


--
-- Name: idx_logistics_lanes_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_lanes_active ON public.logistics_lanes USING btree (is_active);


--
-- Name: idx_logistics_lanes_dest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_lanes_dest ON public.logistics_lanes USING btree (destination_country);


--
-- Name: idx_logistics_lanes_origin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_lanes_origin ON public.logistics_lanes USING btree (origin_country);


--
-- Name: idx_logistics_lanes_risk; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_lanes_risk ON public.logistics_lanes USING btree (risk_tier);


--
-- Name: idx_logistics_recurring_procurement_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_recurring_procurement_business ON public.logistics_recurring_procurement_programs USING btree (business_id);


--
-- Name: idx_logistics_recurring_procurement_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_recurring_procurement_owner ON public.logistics_recurring_procurement_programs USING btree (owner_user_id);


--
-- Name: idx_logistics_recurring_procurement_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_recurring_procurement_status ON public.logistics_recurring_procurement_programs USING btree (status, next_run_date);


--
-- Name: idx_logistics_recurring_routes_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_recurring_routes_owner ON public.logistics_recurring_routes USING btree (owner_user_id, status);


--
-- Name: idx_logistics_return_cases_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_return_cases_owner ON public.logistics_return_cases USING btree (owner_user_id, created_at DESC);


--
-- Name: idx_logistics_return_cases_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_return_cases_status ON public.logistics_return_cases USING btree (status, created_at DESC);


--
-- Name: idx_logistics_review_exceptions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_review_exceptions_status ON public.logistics_review_exceptions USING btree (status, raised_at DESC);


--
-- Name: idx_logistics_webhook_events_attempt; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_webhook_events_attempt ON public.logistics_stripe_webhook_events USING btree (payment_attempt_id);


--
-- Name: idx_logistics_webhook_events_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_logistics_webhook_events_type ON public.logistics_stripe_webhook_events USING btree (event_type, processed_at DESC);


--
-- Name: idx_loyalty_tier_rules_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_loyalty_tier_rules_business_id ON public.loyalty_tier_rules USING btree (business_id);


--
-- Name: idx_lpl_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lpl_active ON public.learn_product_links USING btree (is_active) WHERE (is_active = true);


--
-- Name: idx_lpl_guide_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lpl_guide_id ON public.learn_product_links USING btree (guide_id) WHERE (guide_id IS NOT NULL);


--
-- Name: idx_lpl_tool_name; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_lpl_tool_name ON public.learn_product_links USING btree (lower(tool_name));


--
-- Name: idx_main_app_data_export_requests_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_data_export_requests_user ON public.main_app_data_export_requests USING btree (user_id, requested_at DESC);


--
-- Name: idx_main_app_payment_disputes_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_payment_disputes_source ON public.main_app_payment_disputes USING btree (source_type, source_id);


--
-- Name: idx_main_app_payment_disputes_status_opened; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_payment_disputes_status_opened ON public.main_app_payment_disputes USING btree (status, opened_at DESC);


--
-- Name: idx_main_app_payment_disputes_support_ticket; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_payment_disputes_support_ticket ON public.main_app_payment_disputes USING btree (support_ticket_uuid) WHERE (support_ticket_uuid IS NOT NULL);


--
-- Name: idx_main_app_payment_disputes_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_payment_disputes_user ON public.main_app_payment_disputes USING btree (user_id, opened_at DESC);


--
-- Name: idx_main_app_payment_requests_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_main_app_payment_requests_idempotency ON public.main_app_payment_requests USING btree (requester_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_main_app_payment_requests_participants; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_payment_requests_participants ON public.main_app_payment_requests USING btree (payer_id, payee_id, created_at DESC);


--
-- Name: idx_main_app_payment_requests_requester; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_payment_requests_requester ON public.main_app_payment_requests USING btree (requester_id, created_at DESC);


--
-- Name: idx_main_app_payment_requests_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_payment_requests_source ON public.main_app_payment_requests USING btree (source_type, source_id);


--
-- Name: idx_main_app_payout_requests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_payout_requests_status ON public.main_app_payout_requests USING btree (user_id, status, requested_at DESC);


--
-- Name: idx_main_app_payout_requests_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_payout_requests_user ON public.main_app_payout_requests USING btree (user_id, requested_at DESC);


--
-- Name: idx_main_app_user_vouchers_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_main_app_user_vouchers_user ON public.main_app_user_vouchers USING btree (user_id, status, redeemed_at DESC);


--
-- Name: idx_marketplace_credit_allocations_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_credit_allocations_order ON public.marketplace_credit_allocations USING btree (order_id, status);


--
-- Name: idx_marketplace_order_items_order_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_order_items_order_id ON public.marketplace_order_items USING btree (order_id);


--
-- Name: idx_marketplace_order_items_product_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_order_items_product_id ON public.marketplace_order_items USING btree (product_id);


--
-- Name: idx_marketplace_order_items_suborder; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_order_items_suborder ON public.marketplace_order_items USING btree (suborder_id);


--
-- Name: idx_marketplace_orders_bonus_tender_sweep; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_orders_bonus_tender_sweep ON public.marketplace_orders USING btree (created_at) WHERE ((bonus_paid_minor IS NOT NULL) AND (bonus_paid_minor > 0));


--
-- Name: idx_marketplace_orders_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_orders_created_at ON public.marketplace_orders USING btree (created_at DESC);


--
-- Name: idx_marketplace_orders_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_orders_customer_id ON public.marketplace_orders USING btree (customer_id);


--
-- Name: idx_marketplace_orders_paid_cashback_sweep; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_orders_paid_cashback_sweep ON public.marketplace_orders USING btree (completed_at) WHERE (((status)::text = ANY ((ARRAY['paid'::character varying, 'processing'::character varying, 'completed'::character varying])::text[])) AND (completed_at IS NOT NULL));


--
-- Name: idx_marketplace_orders_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_orders_status ON public.marketplace_orders USING btree (status);


--
-- Name: idx_marketplace_products_active_available; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_active_available ON public.marketplace_products USING btree (is_active, is_available) WHERE ((is_active = true) AND (is_available = true));


--
-- Name: idx_marketplace_products_avg_rating_desc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_avg_rating_desc ON public.marketplace_products USING btree (avg_rating DESC NULLS LAST) WHERE ((is_active = true) AND (is_available = true));


--
-- Name: idx_marketplace_products_biz_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_biz_product ON public.marketplace_products USING btree (business_product_id) WHERE (business_product_id IS NOT NULL);


--
-- Name: idx_marketplace_products_browse; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_browse ON public.marketplace_products USING btree (category, avg_rating DESC NULLS LAST, in_carts_count DESC) WHERE ((is_active = true) AND (is_available = true));


--
-- Name: idx_marketplace_products_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_category ON public.marketplace_products USING btree (category);


--
-- Name: idx_marketplace_products_category_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_category_active ON public.marketplace_products USING btree (category, is_active, is_available) WHERE ((is_active = true) AND (is_available = true));


--
-- Name: idx_marketplace_products_in_carts_desc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_in_carts_desc ON public.marketplace_products USING btree (in_carts_count DESC) WHERE ((is_active = true) AND (is_available = true));


--
-- Name: idx_marketplace_products_is_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_is_active ON public.marketplace_products USING btree (is_active);


--
-- Name: idx_marketplace_products_name_gin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_name_gin ON public.marketplace_products USING gin (to_tsvector('english'::regconfig, (((name)::text || ' '::text) || COALESCE(description, ''::text))));


--
-- Name: idx_marketplace_products_quantity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_quantity ON public.marketplace_products USING btree (quantity_available);


--
-- Name: idx_marketplace_products_rating_count_desc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_rating_count_desc ON public.marketplace_products USING btree (rating_count DESC) WHERE ((is_active = true) AND (is_available = true));


--
-- Name: idx_marketplace_products_source_biz; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_source_biz ON public.marketplace_products USING btree (source_business_id) WHERE (source_business_id IS NOT NULL);


--
-- Name: idx_marketplace_products_source_external_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_products_source_external_id ON public.marketplace_products USING btree (source, external_id);


--
-- Name: idx_marketplace_refunds_order_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_refunds_order_created ON public.marketplace_transaction_refunds USING btree (order_id, created_at DESC);


--
-- Name: idx_marketplace_refunds_provider_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_marketplace_refunds_provider_id ON public.marketplace_transaction_refunds USING btree (provider_refund_id) WHERE (provider_refund_id IS NOT NULL);


--
-- Name: idx_marketplace_refunds_transaction_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_refunds_transaction_status ON public.marketplace_transaction_refunds USING btree (transaction_id, status);


--
-- Name: idx_marketplace_stock_reservations_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_stock_reservations_status ON public.marketplace_stock_reservations USING btree (status, created_at);


--
-- Name: idx_marketplace_suborders_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_suborders_order ON public.marketplace_suborders USING btree (order_id);


--
-- Name: idx_marketplace_suborders_seller; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_suborders_seller ON public.marketplace_suborders USING btree (seller_business_id, status, created_at DESC);


--
-- Name: idx_marketplace_transactions_order_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_transactions_order_id ON public.marketplace_transactions USING btree (order_id);


--
-- Name: idx_marketplace_transactions_payment_intent_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_transactions_payment_intent_id ON public.marketplace_transactions USING btree (payment_intent_id);


--
-- Name: idx_marketplace_transactions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_marketplace_transactions_status ON public.marketplace_transactions USING btree (status);


--
-- Name: idx_markup_rules_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_markup_rules_scope ON public.markup_rules USING btree (scope, scope_id);


--
-- Name: idx_media_actors_handle; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_actors_handle ON public.media_actors USING btree (handle);


--
-- Name: idx_media_actors_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_actors_owner ON public.media_actors USING btree (owner_user_id);


--
-- Name: idx_media_asset_cleanup_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_asset_cleanup_queue ON public.media_asset_cleanup_jobs USING btree (status, next_attempt_at);


--
-- Name: idx_media_asset_cleanup_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_media_asset_cleanup_unique ON public.media_asset_cleanup_jobs USING btree (asset_id, reason);


--
-- Name: idx_media_assets_content_identity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_media_assets_content_identity ON public.media_post_assets USING btree (post_id, content_sha256) WHERE (content_sha256 IS NOT NULL);


--
-- Name: idx_media_community_members_last_seen; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_community_members_last_seen ON public.media_community_members USING btree (user_id, last_seen_at DESC);


--
-- Name: idx_media_counter_notices_post; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_counter_notices_post ON public.media_counter_notices USING btree (post_id);


--
-- Name: idx_media_creator_apps_gig; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_creator_apps_gig ON public.media_creator_applications USING btree (gig_id, status, created_at DESC);


--
-- Name: idx_media_creator_gigs_credit_reservation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_creator_gigs_credit_reservation ON public.media_creator_gigs USING btree (credit_reservation_id) WHERE (credit_reservation_id IS NOT NULL);


--
-- Name: idx_media_creator_gigs_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_creator_gigs_open ON public.media_creator_gigs USING btree (status, created_at DESC);


--
-- Name: idx_media_creator_gigs_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_creator_gigs_owner ON public.media_creator_gigs USING btree (owner_user_id, updated_at DESC);


--
-- Name: idx_media_creator_sponsorships_creator; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_creator_sponsorships_creator ON public.media_creator_sponsorships USING btree (creator_actor_id, status, created_at DESC);


--
-- Name: idx_media_creator_sponsorships_delivery; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_creator_sponsorships_delivery ON public.media_creator_sponsorships USING btree (delivery_post_id) WHERE (delivery_post_id IS NOT NULL);


--
-- Name: idx_media_creator_sponsorships_reservation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_creator_sponsorships_reservation ON public.media_creator_sponsorships USING btree (credit_reservation_id) WHERE (credit_reservation_id IS NOT NULL);


--
-- Name: idx_media_creator_tips_creator; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_creator_tips_creator ON public.media_creator_tips USING btree (creator_actor_id, created_at DESC);


--
-- Name: idx_media_creator_work_reviews_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_creator_work_reviews_queue ON public.media_creator_work_reviews USING btree (status, created_at);


--
-- Name: idx_media_follows_actor_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_follows_actor_created ON public.media_follows USING btree (actor_id, created_at DESC);


--
-- Name: idx_media_post_appeals_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_media_post_appeals_open ON public.media_post_appeals USING btree (post_id, appellant_user_id) WHERE (status = ANY (ARRAY['open'::text, 'under_review'::text]));


--
-- Name: idx_media_post_appeals_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_appeals_review ON public.media_post_appeals USING btree (status, created_at DESC);


--
-- Name: idx_media_post_assets_csam_mode; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_assets_csam_mode ON public.media_post_assets USING btree (csam_mode) WHERE (csam_mode IS NOT NULL);


--
-- Name: idx_media_post_assets_delivery; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_assets_delivery ON public.media_post_assets USING btree (delivery_revoked_at, post_id);


--
-- Name: idx_media_post_assets_post; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_assets_post ON public.media_post_assets USING btree (post_id, sort_order);


--
-- Name: idx_media_post_assets_published_without_csam; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_assets_published_without_csam ON public.media_post_assets USING btree (published_without_csam) WHERE (published_without_csam = true);


--
-- Name: idx_media_post_assets_safety; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_assets_safety ON public.media_post_assets USING btree (processing_status, csam_status);


--
-- Name: idx_media_post_boosts_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_boosts_active ON public.media_post_boosts USING btree (status, starts_at, ends_at);


--
-- Name: idx_media_post_flags_post_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_flags_post_status ON public.media_post_flags USING btree (post_id, status, created_at DESC);


--
-- Name: idx_media_post_flags_reporter_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_flags_reporter_day ON public.media_post_flags USING btree (user_id, created_at DESC);


--
-- Name: idx_media_post_flags_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_flags_status ON public.media_post_flags USING btree (status, created_at DESC);


--
-- Name: idx_media_post_links_post; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_links_post ON public.media_post_links USING btree (post_id, sort_order);


--
-- Name: idx_media_post_views_post; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_post_views_post ON public.media_post_views USING btree (post_id, created_at DESC);


--
-- Name: idx_media_posts_actor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_actor ON public.media_posts USING btree (actor_id, created_at DESC);


--
-- Name: idx_media_posts_admin_override; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_admin_override ON public.media_posts USING btree (admin_override_at DESC) WHERE (admin_override_at IS NOT NULL);


--
-- Name: idx_media_posts_community; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_community ON public.media_posts USING btree (community_id, created_at DESC) WHERE ((community_id IS NOT NULL) AND (deleted_at IS NULL));


--
-- Name: idx_media_posts_draft_updated; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_draft_updated ON public.media_posts USING btree (actor_id, updated_at DESC, id DESC) WHERE ((visibility = 'unlisted'::text) AND (deleted_at IS NULL));


--
-- Name: idx_media_posts_drafts; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_drafts ON public.media_posts USING btree (actor_id, created_at DESC) WHERE ((processing_status = 'draft'::text) AND (deleted_at IS NULL));


--
-- Name: idx_media_posts_feed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_feed ON public.media_posts USING btree (created_at DESC) WHERE ((visibility = 'public'::text) AND (deleted_at IS NULL));


--
-- Name: idx_media_posts_moderation_state; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_moderation_state ON public.media_posts USING btree (moderation_state, created_at DESC);


--
-- Name: idx_media_posts_parent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_parent ON public.media_posts USING btree (parent_id, created_at DESC) WHERE (parent_id IS NOT NULL);


--
-- Name: idx_media_posts_quoted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_quoted ON public.media_posts USING btree (quoted_post_id) WHERE (quoted_post_id IS NOT NULL);


--
-- Name: idx_media_posts_restaurant_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_posts_restaurant_source ON public.media_posts USING btree (source_restaurant_media_id) WHERE (source_restaurant_media_id IS NOT NULL);


--
-- Name: idx_media_processing_jobs_claim; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_processing_jobs_claim ON public.media_processing_jobs USING btree (status, next_attempt_at, lease_expires_at, created_at);


--
-- Name: idx_media_reposts_actor_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_reposts_actor_created ON public.media_reposts USING btree (actor_id, created_at DESC);


--
-- Name: idx_media_reposts_post_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_reposts_post_created ON public.media_reposts USING btree (post_id, created_at DESC);


--
-- Name: idx_media_shares_post; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_shares_post ON public.media_shares USING btree (post_id, created_at DESC);


--
-- Name: idx_media_verification_requests_requester; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_verification_requests_requester ON public.media_verification_requests USING btree (requester_user_id, updated_at DESC);


--
-- Name: idx_media_verification_requests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_media_verification_requests_status ON public.media_verification_requests USING btree (status, submitted_at DESC);


--
-- Name: idx_menu_change_log_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_menu_change_log_item ON public.restaurant_menu_change_log USING btree (restaurant_id, menu_item_id, created_at DESC);


--
-- Name: idx_merchant_boosts_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_merchant_boosts_business ON public.credit_merchant_boosts USING btree (business_id, status);


--
-- Name: idx_message_edit_history_message; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_edit_history_message ON public.message_edit_history USING btree (message_id, edited_at DESC);


--
-- Name: idx_message_notification_outbox_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_notification_outbox_due ON public.message_notification_outbox USING btree (next_attempt_at, created_at, id) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_message_notification_outbox_lease; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_notification_outbox_lease ON public.message_notification_outbox USING btree (id, lease_token) WHERE ((status)::text = 'sending'::text);


--
-- Name: idx_message_notification_outbox_locks; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_notification_outbox_locks ON public.message_notification_outbox USING btree (locked_at, created_at, id) WHERE ((status)::text = 'sending'::text);


--
-- Name: idx_message_reactions_message_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_reactions_message_id ON public.message_reactions USING btree (message_id);


--
-- Name: idx_message_reactions_message_reaction; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_reactions_message_reaction ON public.message_reactions USING btree (message_id, reaction);


--
-- Name: idx_message_reactions_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_reactions_user_created ON public.message_reactions USING btree (user_id, created_at DESC);


--
-- Name: idx_message_reactions_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_reactions_user_id ON public.message_reactions USING btree (user_id);


--
-- Name: idx_message_stars_message; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_stars_message ON public.message_stars USING btree (message_id);


--
-- Name: idx_message_stars_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_message_stars_user ON public.message_stars USING btree (user_id, created_at DESC);


--
-- Name: idx_messages_content_trgm; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_content_trgm ON public.messages USING gin (content public.gin_trgm_ops);


--
-- Name: idx_messages_content_tsv; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_content_tsv ON public.messages USING gin (content_tsv);


--
-- Name: idx_messages_conv_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_conv_created ON public.messages USING btree (conversation_id, created_at DESC NULLS LAST) WHERE (deleted_at IS NULL);


--
-- Name: idx_messages_conv_search; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_conv_search ON public.messages USING btree (conversation_id, sender_id, created_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: idx_messages_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_conversation ON public.messages USING btree (conversation_id);


--
-- Name: idx_messages_conversation_attachments_recent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_conversation_attachments_recent ON public.messages USING btree (conversation_id, created_at DESC, id DESC) WHERE ((deleted_at IS NULL) AND (attachments <> '[]'::jsonb));


--
-- Name: idx_messages_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_created ON public.messages USING btree (conversation_id, created_at DESC);


--
-- Name: idx_messages_edited; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_edited ON public.messages USING btree (conversation_id, edited_at DESC) WHERE (edited_at IS NOT NULL);


--
-- Name: idx_messages_not_deleted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_not_deleted ON public.messages USING btree (conversation_id, created_at DESC) WHERE (deleted_at IS NULL);


--
-- Name: idx_messages_reply_to; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_reply_to ON public.messages USING btree (reply_to_message_id) WHERE (reply_to_message_id IS NOT NULL);


--
-- Name: idx_messages_sender; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_sender ON public.messages USING btree (sender_id);


--
-- Name: idx_messages_source_language; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_source_language ON public.messages USING btree (source_language, created_at DESC) WHERE (source_language IS NOT NULL);


--
-- Name: idx_messages_translation_cache; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_translation_cache ON public.messages USING btree (translation_cache_key) WHERE (translation_cache_key IS NOT NULL);


--
-- Name: idx_messages_unread; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_messages_unread ON public.messages USING btree (conversation_id, is_read) WHERE (is_read = false);


--
-- Name: idx_metric_alert_rules_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_metric_alert_rules_admin ON public.metric_alert_rules USING btree (admin_id);


--
-- Name: idx_metric_alert_rules_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_metric_alert_rules_due ON public.metric_alert_rules USING btree (last_evaluated_at) WHERE is_active;


--
-- Name: idx_mobile_offline_actions_user_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_mobile_offline_actions_user_status ON public.mobile_offline_actions USING btree (user_id, status, created_at DESC);


--
-- Name: idx_mobile_push_tokens_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_mobile_push_tokens_token ON public.mobile_push_tokens USING btree (token);


--
-- Name: idx_mobile_push_tokens_token_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_mobile_push_tokens_token_hash ON public.mobile_push_tokens USING btree (token_hash) WHERE (token_hash IS NOT NULL);


--
-- Name: idx_mobile_push_tokens_user_enabled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_mobile_push_tokens_user_enabled ON public.mobile_push_tokens USING btree (user_id, enabled) WHERE (enabled = true);


--
-- Name: idx_mode_approvals_mode_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_mode_approvals_mode_status ON public.mode_platform_approvals USING btree (mode, status);


--
-- Name: idx_mode_approvals_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_mode_approvals_status ON public.mode_platform_approvals USING btree (status, requested_at DESC);


--
-- Name: idx_mode_policy_revisions_mode_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_mode_policy_revisions_mode_created ON public.mode_platform_policy_revisions USING btree (mode, created_at DESC);


--
-- Name: idx_moderation_priority; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_moderation_priority ON public.moderation_queue USING btree (priority);


--
-- Name: idx_moderation_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_moderation_status ON public.moderation_queue USING btree (status);


--
-- Name: idx_moderation_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_moderation_type ON public.moderation_queue USING btree (type);


--
-- Name: idx_money_movement_approvals_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_money_movement_approvals_reference ON public.money_movement_approvals USING btree (movement_type, reference_key);


--
-- Name: idx_money_movement_approvals_requested_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_money_movement_approvals_requested_by ON public.money_movement_approvals USING btree (requested_by);


--
-- Name: idx_money_movement_approvals_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_money_movement_approvals_status ON public.money_movement_approvals USING btree (status, requested_at DESC);


--
-- Name: idx_mpo_membership; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_mpo_membership ON public.membership_permission_overrides USING btree (membership_id);


--
-- Name: idx_msg_conversation_blocks_conv; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_conversation_blocks_conv ON public.msg_conversation_blocks USING btree (conversation_id, created_at DESC);


--
-- Name: idx_msg_conversation_blocks_pair; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_conversation_blocks_pair ON public.msg_conversation_blocks USING btree (blocker_id, blocked_id);


--
-- Name: idx_msg_conversation_leaves_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_conversation_leaves_user ON public.msg_conversation_leaves USING btree (user_id, left_at DESC);


--
-- Name: idx_msg_conversation_pauses_conv; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_conversation_pauses_conv ON public.msg_conversation_pauses USING btree (conversation_id, expires_at DESC);


--
-- Name: idx_msg_media_scan_records_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_media_scan_records_conversation ON public.msg_media_scan_records USING btree (conversation_id, created_at DESC);


--
-- Name: idx_msg_message_reports_message; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_message_reports_message ON public.msg_message_reports USING btree (message_id, created_at DESC);


--
-- Name: idx_msg_message_reports_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_message_reports_status ON public.msg_message_reports USING btree (status, created_at DESC);


--
-- Name: idx_msg_moderation_log_action; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_moderation_log_action ON public.msg_moderation_log USING btree (action, created_at DESC);


--
-- Name: idx_msg_moderation_log_conv; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_moderation_log_conv ON public.msg_moderation_log USING btree (conversation_id, created_at DESC);


--
-- Name: idx_msg_saved_searches_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_saved_searches_user ON public.msg_saved_searches USING btree (user_id, created_at DESC);


--
-- Name: idx_msg_support_transcripts_conv; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_support_transcripts_conv ON public.msg_support_transcripts USING btree (conversation_id, created_at DESC);


--
-- Name: idx_msg_templates_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_msg_templates_user ON public.message_templates USING btree (user_id, updated_at DESC);


--
-- Name: idx_notif_prefs_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notif_prefs_user ON public.notification_preferences USING btree (user_id);


--
-- Name: idx_notification_delivery_log_appointment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notification_delivery_log_appointment_id ON public.notification_delivery_log USING btree (appointment_id);


--
-- Name: idx_notification_delivery_log_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notification_delivery_log_created_at ON public.notification_delivery_log USING btree (created_at DESC);


--
-- Name: idx_notification_delivery_log_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notification_delivery_log_status ON public.notification_delivery_log USING btree (status);


--
-- Name: idx_notification_prefs_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_notification_prefs_user ON public.tool_rental_notifications USING btree (user_id);


--
-- Name: idx_notification_push_deliveries_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notification_push_deliveries_user ON public.notification_push_deliveries USING btree (user_id);


--
-- Name: idx_notification_type_opt_outs_user_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notification_type_opt_outs_user_type ON public.notification_type_opt_outs USING btree (user_id, notification_type);


--
-- Name: idx_notifications_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notifications_created ON public.notifications USING btree (created_at DESC);


--
-- Name: idx_notifications_promo_cap; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notifications_promo_cap ON public.notifications USING btree (user_id, created_at DESC) WHERE (is_promotional = true);


--
-- Name: idx_notifications_unread; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notifications_unread ON public.notifications USING btree (user_id, is_read) WHERE (is_read = false);


--
-- Name: idx_notifications_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_notifications_user ON public.notifications USING btree (user_id);


--
-- Name: idx_one_truth_pair_confirmations_pair; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_one_truth_pair_confirmations_pair ON public.one_truth_pair_confirmations USING btree (pair_key, action);


--
-- Name: idx_one_truth_pair_reviews_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_one_truth_pair_reviews_status ON public.one_truth_pair_reviews USING btree (status);


--
-- Name: idx_one_truth_pair_reviews_users; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_one_truth_pair_reviews_users ON public.one_truth_pair_reviews USING btree (user_a_id, user_b_id);


--
-- Name: idx_ops_runbooks_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ops_runbooks_category ON public.ops_runbooks USING btree (category) WHERE (is_active = true);


--
-- Name: idx_ops_runbooks_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ops_runbooks_code ON public.ops_runbooks USING btree (code) WHERE (is_active = true);


--
-- Name: idx_order_action_log_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_order_action_log_created_at ON public.order_action_log USING btree (created_at DESC);


--
-- Name: idx_order_action_log_order_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_order_action_log_order_id ON public.order_action_log USING btree (order_id);


--
-- Name: idx_order_discount_history_code_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_order_discount_history_code_id ON public.order_discount_history USING btree (discount_code_id);


--
-- Name: idx_order_discount_history_order_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_order_discount_history_order_id ON public.order_discount_history USING btree (order_id);


--
-- Name: idx_order_return_replacements_one_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_order_return_replacements_one_active ON public.order_return_replacements USING btree (return_request_id) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'shipped'::character varying])::text[]));


--
-- Name: idx_order_return_replacements_return; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_order_return_replacements_return ON public.order_return_replacements USING btree (return_request_id, created_at);


--
-- Name: idx_order_return_request_events_return; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_order_return_request_events_return ON public.order_return_request_events USING btree (return_request_id, created_at);


--
-- Name: idx_order_return_request_lines_return; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_order_return_request_lines_return ON public.order_return_request_lines USING btree (return_request_id);


--
-- Name: idx_order_return_requests_one_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_order_return_requests_one_open ON public.order_return_requests USING btree (order_id) WHERE ((status)::text = ANY ((ARRAY['requested'::character varying, 'approved'::character varying, 'return_shipped'::character varying, 'received'::character varying])::text[]));


--
-- Name: idx_order_return_requests_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_order_return_requests_user ON public.order_return_requests USING btree (user_id, created_at DESC);


--
-- Name: idx_orders_customer_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_orders_customer_created ON public.marketplace_orders USING btree (customer_id, created_at DESC);


--
-- Name: idx_orders_status_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_orders_status_created ON public.marketplace_orders USING btree (status, created_at DESC);


--
-- Name: idx_orders_status_shipped; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_orders_status_shipped ON public.marketplace_orders USING btree (status, shipped_at DESC);


--
-- Name: idx_owner_payment_methods_encrypted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_owner_payment_methods_encrypted ON public.owner_payment_methods USING btree (owner_id, payment_identifier_encrypted);


--
-- Name: idx_oxsteed_credit_accounts_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_accounts_customer ON public.oxsteed_credit_accounts USING btree (customer_id, status, updated_at DESC) WHERE ((account_type)::text = 'customer_wallet'::text);


--
-- Name: idx_oxsteed_credit_accounts_partner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_accounts_partner ON public.oxsteed_credit_accounts USING btree (partner_id, status, updated_at DESC) WHERE ((account_type)::text = 'partner_payable'::text);


--
-- Name: idx_oxsteed_credit_agreements_partner_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_agreements_partner_status ON public.oxsteed_credit_partner_agreements USING btree (partner_id, status, starts_at, ends_at);


--
-- Name: idx_oxsteed_credit_audit_action_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_audit_action_created ON public.oxsteed_credit_audit_events USING btree (action_type, created_at DESC, id DESC);


--
-- Name: idx_oxsteed_credit_audit_correlation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_audit_correlation ON public.oxsteed_credit_audit_events USING btree (correlation_id, created_at DESC, id DESC) WHERE (correlation_id IS NOT NULL);


--
-- Name: idx_oxsteed_credit_audit_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_audit_customer ON public.oxsteed_credit_audit_events USING btree (customer_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_audit_partner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_audit_partner ON public.oxsteed_credit_audit_events USING btree (partner_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_audit_resource; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_audit_resource ON public.oxsteed_credit_audit_events USING btree (resource_type, resource_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_audit_resource_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_audit_resource_created ON public.oxsteed_credit_audit_events USING btree (resource_type, created_at DESC, id DESC);


--
-- Name: idx_oxsteed_credit_cards_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_cards_account ON public.oxsteed_credit_cards USING btree (account_id, status);


--
-- Name: idx_oxsteed_credit_cards_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_cards_customer ON public.oxsteed_credit_cards USING btree (customer_id, status, created_at DESC);


--
-- Name: idx_oxsteed_credit_cards_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_oxsteed_credit_cards_idempotency ON public.oxsteed_credit_cards USING btree (idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_oxsteed_credit_currency_conversions_currencies; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_currency_conversions_currencies ON public.oxsteed_credit_currency_conversions USING btree (source_currency_code, target_currency_code, created_at DESC);


--
-- Name: idx_oxsteed_credit_currency_conversions_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_currency_conversions_customer ON public.oxsteed_credit_currency_conversions USING btree (customer_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_currency_quotes_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_currency_quotes_customer ON public.oxsteed_credit_currency_quotes USING btree (customer_id);


--
-- Name: idx_oxsteed_credit_currency_quotes_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_currency_quotes_open ON public.oxsteed_credit_currency_quotes USING btree (status, expires_at);


--
-- Name: idx_oxsteed_credit_disputes_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_disputes_customer ON public.oxsteed_credit_disputes USING btree (customer_id, opened_at DESC);


--
-- Name: idx_oxsteed_credit_disputes_customer_history; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_disputes_customer_history ON public.oxsteed_credit_disputes USING btree (customer_id, opened_at DESC, id DESC);


--
-- Name: idx_oxsteed_credit_disputes_partner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_disputes_partner ON public.oxsteed_credit_disputes USING btree (partner_id, status, opened_at DESC);


--
-- Name: idx_oxsteed_credit_disputes_statement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_disputes_statement ON public.oxsteed_credit_disputes USING btree (statement_document_id, statement_entry_id);


--
-- Name: idx_oxsteed_credit_disputes_status_history; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_disputes_status_history ON public.oxsteed_credit_disputes USING btree (status, opened_at DESC, id DESC);


--
-- Name: idx_oxsteed_credit_entitlement_bulk_requests_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_entitlement_bulk_requests_customer ON public.oxsteed_credit_entitlement_bulk_requests USING btree (customer_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_entitlement_requests_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_entitlement_requests_agreement ON public.oxsteed_credit_entitlement_requests USING btree (agreement_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_entitlement_requests_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_entitlement_requests_customer ON public.oxsteed_credit_entitlement_requests USING btree (customer_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_entitlements_agreement_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_entitlements_agreement_status ON public.oxsteed_credit_customer_entitlements USING btree (agreement_id, status, starts_at, ends_at);


--
-- Name: idx_oxsteed_credit_entitlements_customer_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_entitlements_customer_status ON public.oxsteed_credit_customer_entitlements USING btree (customer_id, status, starts_at, ends_at);


--
-- Name: idx_oxsteed_credit_entries_account; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_entries_account ON public.oxsteed_credit_transaction_entries USING btree (account_id, sequence DESC);


--
-- Name: idx_oxsteed_credit_entries_transaction; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_entries_transaction ON public.oxsteed_credit_transaction_entries USING btree (transaction_id);


--
-- Name: idx_oxsteed_credit_holds_account_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_holds_account_status ON public.oxsteed_credit_holds USING btree (account_id, status, expires_at);


--
-- Name: idx_oxsteed_credit_holds_customer_agreement_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_holds_customer_agreement_active ON public.oxsteed_credit_holds USING btree (customer_id, partner_id, agreement_id, id) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_oxsteed_credit_holds_customer_currency_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_holds_customer_currency_active ON public.oxsteed_credit_holds USING btree (customer_id, currency_code, id) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_oxsteed_credit_holds_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_holds_idempotency ON public.oxsteed_credit_holds USING btree (idempotency_key);


--
-- Name: idx_oxsteed_credit_holds_partner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_holds_partner ON public.oxsteed_credit_holds USING btree (partner_id, status, created_at DESC);


--
-- Name: idx_oxsteed_credit_notification_outbox_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_notification_outbox_due ON public.oxsteed_credit_notification_outbox USING btree (next_attempt_at, created_at) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'sending'::character varying])::text[]));


--
-- Name: idx_oxsteed_credit_notification_outbox_failed_history; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_notification_outbox_failed_history ON public.oxsteed_credit_notification_outbox USING btree (created_at DESC, id DESC) WHERE ((status)::text = 'failed'::text);


--
-- Name: idx_oxsteed_credit_notification_outbox_lease; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_notification_outbox_lease ON public.oxsteed_credit_notification_outbox USING btree (id, lease_token) WHERE ((status)::text = 'sending'::text);


--
-- Name: idx_oxsteed_credit_notification_outbox_pending_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_notification_outbox_pending_due ON public.oxsteed_credit_notification_outbox USING btree (next_attempt_at, created_at, id) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_oxsteed_credit_notification_outbox_sending_lock; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_notification_outbox_sending_lock ON public.oxsteed_credit_notification_outbox USING btree (locked_at, created_at, id) WHERE ((status)::text = 'sending'::text);


--
-- Name: idx_oxsteed_credit_notification_outbox_sent_retention; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_notification_outbox_sent_retention ON public.oxsteed_credit_notification_outbox USING btree (sent_at, id) WHERE (((status)::text = 'sent'::text) AND (sent_at IS NOT NULL));


--
-- Name: idx_oxsteed_credit_notification_outbox_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_notification_outbox_user ON public.oxsteed_credit_notification_outbox USING btree (user_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_partner_funding_ledger; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_partner_funding_ledger ON public.oxsteed_credit_partner_funding_records USING btree (partner_ledger_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_partner_funding_partner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_partner_funding_partner ON public.oxsteed_credit_partner_funding_records USING btree (partner_id, currency_code, created_at DESC);


--
-- Name: idx_oxsteed_credit_partner_ledgers_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_partner_ledgers_status ON public.oxsteed_credit_partner_ledgers USING btree (status, updated_at DESC);


--
-- Name: idx_oxsteed_credit_partners_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_partners_status ON public.oxsteed_credit_partners USING btree (status, updated_at DESC);


--
-- Name: idx_oxsteed_credit_reconciliation_history; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_reconciliation_history ON public.oxsteed_credit_reconciliation_runs USING btree (currency_code, started_at DESC, id DESC);


--
-- Name: idx_oxsteed_credit_reserve_funding_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_reserve_funding_status ON public.oxsteed_credit_reserve_funding_requirements USING btree (status, created_at);


--
-- Name: idx_oxsteed_credit_restaurant_conversions_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_restaurant_conversions_customer ON public.oxsteed_credit_restaurant_conversions USING btree (customer_id, created_at);


--
-- Name: idx_oxsteed_credit_settlement_cycles_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_settlement_cycles_status ON public.oxsteed_credit_settlement_cycles USING btree (status, period_start);


--
-- Name: idx_oxsteed_credit_settlement_reversals_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_settlement_reversals_created ON public.oxsteed_credit_settlement_reversals USING btree (created_at DESC);


--
-- Name: idx_oxsteed_credit_settlements_created_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_settlements_created_by ON public.oxsteed_credit_settlements USING btree (created_by, created_at DESC);


--
-- Name: idx_oxsteed_credit_settlements_partner_period; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_settlements_partner_period ON public.oxsteed_credit_settlements USING btree (partner_id, period_end DESC);


--
-- Name: idx_oxsteed_credit_topups_business_payment_method; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_topups_business_payment_method ON public.oxsteed_credit_topups USING btree (business_payment_method_id);


--
-- Name: idx_oxsteed_credit_topups_customer_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_topups_customer_status ON public.oxsteed_credit_topups USING btree (customer_id, status);


--
-- Name: idx_oxsteed_credit_topups_expires_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_topups_expires_at ON public.oxsteed_credit_topups USING btree (expires_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_oxsteed_credit_topups_funded_by_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_topups_funded_by_business ON public.oxsteed_credit_topups USING btree (funded_by_business_id, created_at DESC) WHERE (funded_by_business_id IS NOT NULL);


--
-- Name: idx_oxsteed_credit_topups_retried_from; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_topups_retried_from ON public.oxsteed_credit_topups USING btree (retried_from_topup_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_topups_retried_from_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_oxsteed_credit_topups_retried_from_unique ON public.oxsteed_credit_topups USING btree (retried_from_topup_id) WHERE (retried_from_topup_id IS NOT NULL);


--
-- Name: idx_oxsteed_credit_transactions_agreement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_transactions_agreement ON public.oxsteed_credit_transactions USING btree (agreement_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_transactions_credit_accounts; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_transactions_credit_accounts ON public.oxsteed_credit_transactions USING btree (credit_account_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_transactions_credit_posted_history; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_transactions_credit_posted_history ON public.oxsteed_credit_transactions USING btree (credit_account_id, COALESCE(posted_at, created_at) DESC, id DESC) WHERE ((status)::text = 'posted'::text);


--
-- Name: idx_oxsteed_credit_transactions_customer_accounts; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_transactions_customer_accounts ON public.oxsteed_credit_transactions USING btree (debit_account_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_transactions_debit_posted_history; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_transactions_debit_posted_history ON public.oxsteed_credit_transactions USING btree (debit_account_id, COALESCE(posted_at, created_at) DESC, id DESC) WHERE ((status)::text = 'posted'::text);


--
-- Name: idx_oxsteed_credit_transactions_debit_velocity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_transactions_debit_velocity ON public.oxsteed_credit_transactions USING btree (debit_account_id, currency_code, created_at DESC) WHERE (((status)::text = 'posted'::text) AND ((transaction_type)::text = ANY ((ARRAY['purchase'::character varying, 'transfer'::character varying])::text[])));


--
-- Name: idx_oxsteed_credit_transactions_partner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_transactions_partner ON public.oxsteed_credit_transactions USING btree (partner_id, created_at DESC);


--
-- Name: idx_oxsteed_credit_transactions_partner_reporting; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_transactions_partner_reporting ON public.oxsteed_credit_transactions USING btree (partner_id, agreement_id, currency_code, status, transaction_type, created_at DESC);


--
-- Name: idx_oxsteed_credit_transactions_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_transactions_reference ON public.oxsteed_credit_transactions USING btree (reference_type, reference_id);


--
-- Name: idx_oxsteed_credit_withdrawals_customer_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_withdrawals_customer_status ON public.oxsteed_credit_withdrawals USING btree (customer_id, status);


--
-- Name: idx_oxsteed_credit_withdrawals_status_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_withdrawals_status_created ON public.oxsteed_credit_withdrawals USING btree (status, created_at);


--
-- Name: idx_oxsteed_credit_worker_heartbeats_last_run; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_credit_worker_heartbeats_last_run ON public.oxsteed_credit_worker_heartbeats USING btree (last_run_at, job_name);


--
-- Name: idx_oxsteed_funding_instructions_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_oxsteed_funding_instructions_active ON public.oxsteed_funding_instructions USING btree (country_code, currency_code) WHERE (is_active = true);


--
-- Name: idx_page_visibility_audit_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_page_visibility_audit_created_at ON public.page_visibility_audit USING btree (created_at DESC);


--
-- Name: idx_page_visibility_rules_hidden; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_page_visibility_rules_hidden ON public.page_visibility_rules USING btree (is_hidden) WHERE (is_hidden = true);


--
-- Name: idx_parcel_claims_attributed_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_claims_attributed_driver ON public.logistics_parcel_claims USING btree (attributed_driver_user_id, decided_at DESC) WHERE (bond_slash_minor > 0);


--
-- Name: idx_parcel_claims_one_open_per_kind; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_parcel_claims_one_open_per_kind ON public.logistics_parcel_claims USING btree (shipment_id, kind) WHERE ((status)::text = 'open'::text);


--
-- Name: idx_parcel_claims_open_loss; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_claims_open_loss ON public.logistics_parcel_claims USING btree (shipment_id) WHERE (((kind)::text = 'loss'::text) AND ((status)::text = ANY ((ARRAY['open'::character varying, 'approved'::character varying])::text[])));


--
-- Name: idx_parcel_claims_shipment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_claims_shipment ON public.logistics_parcel_claims USING btree (shipment_id);


--
-- Name: idx_parcel_claims_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_claims_status ON public.logistics_parcel_claims USING btree (status, created_at);


--
-- Name: idx_parcel_custody_shipment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_custody_shipment ON public.logistics_custody_events USING btree (shipment_id, created_at);


--
-- Name: idx_parcel_escrow_shipment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_escrow_shipment ON public.logistics_escrow_entries USING btree (shipment_id, created_at);


--
-- Name: idx_parcel_shipments_awaiting_funding; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_shipments_awaiting_funding ON public.logistics_shipments USING btree (created_at) WHERE (((payment_mode)::text = 'prepaid_partner'::text) AND (prepaid_funded_minor < total_minor));


--
-- Name: idx_parcel_shipments_dest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_shipments_dest ON public.logistics_shipments USING btree (dest_station_id, status);


--
-- Name: idx_parcel_shipments_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_shipments_driver ON public.logistics_shipments USING btree (driver_user_id, status);


--
-- Name: idx_parcel_shipments_escrow_exit; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_shipments_escrow_exit ON public.logistics_shipments USING btree (updated_at) WHERE (((status)::text = ANY ((ARRAY['returned'::character varying, 'lost'::character varying])::text[])) AND ((escrow_state)::text = 'disputed'::text));


--
-- Name: idx_parcel_shipments_pending_handoff; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_shipments_pending_handoff ON public.logistics_shipments USING btree (pending_handoff) WHERE (pending_handoff IS NOT NULL);


--
-- Name: idx_parcel_shipments_recipient; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_shipments_recipient ON public.logistics_shipments USING btree (recipient_user_id, created_at DESC);


--
-- Name: idx_parcel_shipments_sender; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_shipments_sender ON public.logistics_shipments USING btree (sender_user_id, created_at DESC);


--
-- Name: idx_parcel_shipments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_parcel_shipments_status ON public.logistics_shipments USING btree (status, created_at);


--
-- Name: idx_pay_run_carry_forwards_source; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pay_run_carry_forwards_source ON public.restaurant_pay_run_carry_forwards USING btree (source_pay_run_id, staff_user_id);


--
-- Name: idx_pay_run_carry_forwards_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pay_run_carry_forwards_target ON public.restaurant_pay_run_carry_forwards USING btree (target_pay_run_id);


--
-- Name: idx_pay_run_consolidation_members_consolidation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pay_run_consolidation_members_consolidation ON public.restaurant_pay_run_consolidation_members USING btree (consolidation_id);


--
-- Name: idx_pay_run_consolidations_anchor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pay_run_consolidations_anchor ON public.restaurant_pay_run_consolidations USING btree (anchor_restaurant_id, period_from DESC, period_to DESC);


--
-- Name: idx_pay_run_consolidations_brand; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pay_run_consolidations_brand ON public.restaurant_pay_run_consolidations USING btree (brand_id, period_from DESC, period_to DESC);


--
-- Name: idx_pay_run_disbursements_run; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pay_run_disbursements_run ON public.restaurant_pay_run_disbursements USING btree (pay_run_id);


--
-- Name: idx_pay_run_disbursements_staff; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pay_run_disbursements_staff ON public.restaurant_pay_run_disbursements USING btree (pay_run_id, staff_user_id);


--
-- Name: idx_pay_run_payout_links_payout; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pay_run_payout_links_payout ON public.restaurant_pay_run_payout_links USING btree (restaurant_payout_id);


--
-- Name: idx_pay_run_payout_links_run; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pay_run_payout_links_run ON public.restaurant_pay_run_payout_links USING btree (pay_run_id);


--
-- Name: idx_payment_fx_quotes_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payment_fx_quotes_user ON public.payment_fx_quotes USING btree (user_id, created_at DESC);


--
-- Name: idx_payment_methods_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payment_methods_owner ON public.owner_payment_methods USING btree (owner_id);


--
-- Name: idx_payment_refund_attempts_impersonated_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payment_refund_attempts_impersonated_by ON public.payment_refund_attempts USING btree (impersonated_by);


--
-- Name: idx_payment_refund_attempts_payment_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payment_refund_attempts_payment_created ON public.payment_refund_attempts USING btree (payment_id, created_at DESC);


--
-- Name: idx_payment_refund_attempts_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payment_refund_attempts_pending ON public.payment_refund_attempts USING btree (status, updated_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_payment_refund_attempts_stripe_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_payment_refund_attempts_stripe_id ON public.payment_refund_attempts USING btree (stripe_refund_id) WHERE (stripe_refund_id IS NOT NULL);


--
-- Name: idx_payment_request_events_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payment_request_events_request ON public.main_app_payment_request_events USING btree (payment_request_id, created_at DESC);


--
-- Name: idx_payments_authorization_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_authorization_expiry ON public.payments USING btree (authorization_expires_at) WHERE (((status)::text = 'authorized'::text) AND (authorization_expires_at IS NOT NULL));


--
-- Name: idx_payments_escrow; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_escrow ON public.payments USING btree (escrow_status);


--
-- Name: idx_payments_job_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_job_id ON public.payments USING btree (job_id);


--
-- Name: idx_payments_payee_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_payee_id ON public.payments USING btree (payee_id);


--
-- Name: idx_payments_payer_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_payer_created ON public.payments USING btree (payer_id, created_at DESC);


--
-- Name: idx_payments_payer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_payer_id ON public.payments USING btree (payer_id);


--
-- Name: idx_payments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_status ON public.payments USING btree (status);


--
-- Name: idx_payments_stripe_account_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_stripe_account_id ON public.payments USING btree (stripe_account_id) WHERE (stripe_account_id IS NOT NULL);


--
-- Name: idx_payments_stripe_dispute_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_stripe_dispute_id ON public.payments USING btree (stripe_dispute_id) WHERE (stripe_dispute_id IS NOT NULL);


--
-- Name: idx_payments_stripe_payment_intent_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_payments_stripe_payment_intent_unique ON public.payments USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);


--
-- Name: idx_payments_stripe_pi; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_stripe_pi ON public.payments USING btree (stripe_payment_intent_id);


--
-- Name: idx_payments_stripe_refund_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payments_stripe_refund_id ON public.payments USING btree (stripe_refund_id) WHERE (stripe_refund_id IS NOT NULL);


--
-- Name: idx_payout_methods_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payout_methods_helper_id ON public.payout_methods USING btree (helper_id);


--
-- Name: idx_payout_methods_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payout_methods_status ON public.payout_methods USING btree (status);


--
-- Name: idx_payout_reconciliation_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payout_reconciliation_helper_id ON public.payout_reconciliation USING btree (helper_id);


--
-- Name: idx_payout_reconciliation_reconciled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payout_reconciliation_reconciled ON public.payout_reconciliation USING btree (reconciled);


--
-- Name: idx_payout_transactions_payout_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payout_transactions_payout_id ON public.payout_transactions USING btree (payout_id);


--
-- Name: idx_payout_transactions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_payout_transactions_status ON public.payout_transactions USING btree (transaction_status);


--
-- Name: idx_pending_reg_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pending_reg_email ON public.pending_registrations USING btree (email);


--
-- Name: idx_pending_reg_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pending_reg_expiry ON public.pending_registrations USING btree (expires_at);


--
-- Name: idx_pending_reg_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pending_reg_token ON public.pending_registrations USING btree (token);


--
-- Name: idx_pending_reg_updated; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pending_reg_updated ON public.pending_registrations USING btree (updated_at);


--
-- Name: idx_pending_registration_successor_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pending_registration_successor_email ON public.pending_registration_successor_indexes USING btree (generation_id, email_blind_index);


--
-- Name: idx_pending_registration_successor_phone; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pending_registration_successor_phone ON public.pending_registration_successor_indexes USING btree (generation_id, phone_blind_index) WHERE (phone_blind_index IS NOT NULL);


--
-- Name: idx_pending_registrations_email_blind_index; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pending_registrations_email_blind_index ON public.pending_registrations USING btree (email_blind_index) WHERE (email_blind_index IS NOT NULL);


--
-- Name: idx_pending_registrations_otp_expires; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pending_registrations_otp_expires ON public.pending_registrations USING btree (otp_expires_at) WHERE (otp_expires_at IS NOT NULL);


--
-- Name: idx_pending_registrations_phone_blind_index; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pending_registrations_phone_blind_index ON public.pending_registrations USING btree (phone_blind_index) WHERE (phone_blind_index IS NOT NULL);


--
-- Name: idx_perm_grants_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_perm_grants_active ON public.admin_permission_grants USING btree (grantee_id, expires_at) WHERE (revoked_at IS NULL);


--
-- Name: idx_perm_grants_grantee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_perm_grants_grantee ON public.admin_permission_grants USING btree (grantee_id);


--
-- Name: idx_perm_grants_region; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_perm_grants_region ON public.admin_permission_grants USING btree (region_id) WHERE (region_id IS NOT NULL);


--
-- Name: idx_planned_needs_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_planned_needs_due ON public.planned_needs USING btree (due_date);


--
-- Name: idx_planned_needs_home_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_planned_needs_home_id ON public.planned_needs USING btree (home_id) WHERE (home_id IS NOT NULL);


--
-- Name: idx_planned_needs_pref_hold; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_planned_needs_pref_hold ON public.planned_needs USING btree (preferred_helper_status, helper_notified_at) WHERE ((preferred_helper_status)::text = 'pending'::text);


--
-- Name: idx_planned_needs_sched; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_planned_needs_sched ON public.planned_needs USING btree (user_id, status, due_date) WHERE ((status)::text = ANY ((ARRAY['planned'::character varying, 'funding'::character varying, 'activating_soon'::character varying])::text[]));


--
-- Name: idx_planned_needs_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_planned_needs_status ON public.planned_needs USING btree (status);


--
-- Name: idx_planned_needs_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_planned_needs_user ON public.planned_needs USING btree (user_id);


--
-- Name: idx_planned_needs_user_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_planned_needs_user_active ON public.planned_needs USING btree (user_id, status) WHERE (((status)::text = ANY ((ARRAY['planned'::character varying, 'funding'::character varying, 'activating_soon'::character varying])::text[])) AND (COALESCE(is_paused, false) = false));


--
-- Name: idx_planned_needs_vehicle_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_planned_needs_vehicle_id ON public.planned_needs USING btree (vehicle_id) WHERE (vehicle_id IS NOT NULL);


--
-- Name: idx_platform_feature_grants_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_feature_grants_expiry ON public.platform_feature_grants USING btree (expires_at) WHERE ((revoked_at IS NULL) AND (expires_at IS NOT NULL));


--
-- Name: idx_platform_feature_grants_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_feature_grants_user ON public.platform_feature_grants USING btree (user_id) WHERE (revoked_at IS NULL);


--
-- Name: idx_platform_feature_invite_requests_first_approver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_feature_invite_requests_first_approver ON public.platform_feature_invite_requests USING btree (first_approved_by) WHERE (first_approved_by IS NOT NULL);


--
-- Name: idx_platform_feature_invite_requests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_feature_invite_requests_status ON public.platform_feature_invite_requests USING btree (status, created_at DESC);


--
-- Name: idx_platform_feature_invites_email_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_feature_invites_email_status ON public.platform_feature_invites USING btree (email, status, expires_at);


--
-- Name: idx_platform_feature_invites_feature; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_feature_invites_feature ON public.platform_feature_invites USING btree (feature_key, created_at DESC);


--
-- Name: idx_platform_feature_legal_hold_clears_feature; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_feature_legal_hold_clears_feature ON public.platform_feature_legal_hold_clears USING btree (feature_key, created_at DESC);


--
-- Name: idx_platform_feature_level_changes_batch; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_feature_level_changes_batch ON public.platform_feature_level_changes USING btree (batch_id) WHERE (batch_id IS NOT NULL);


--
-- Name: idx_platform_feature_level_changes_feature; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_feature_level_changes_feature ON public.platform_feature_level_changes USING btree (feature_key, created_at DESC);


--
-- Name: idx_platform_features_sector_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_features_sector_key ON public.platform_features USING btree (sector_key);


--
-- Name: idx_platform_ledger_user_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_ledger_user_type ON public.platform_ledger USING btree (user_id, type);


--
-- Name: idx_platform_sector_grants_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_sector_grants_user ON public.platform_sector_grants USING btree (user_id) WHERE (revoked_at IS NULL);


--
-- Name: idx_platform_sector_invites_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_sector_invites_created ON public.platform_sector_invites USING btree (created_at DESC);


--
-- Name: idx_platform_sector_invites_sectors; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_sector_invites_sectors ON public.platform_sector_invites USING gin (sector_keys);


--
-- Name: idx_platform_sector_level_changes_batch; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_sector_level_changes_batch ON public.platform_sector_level_changes USING btree (batch_id) WHERE (batch_id IS NOT NULL);


--
-- Name: idx_platform_sector_level_changes_sector; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_platform_sector_level_changes_sector ON public.platform_sector_level_changes USING btree (sector_key, created_at DESC);


--
-- Name: idx_pmr_duplicate; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pmr_duplicate ON public.property_maintenance_requests USING btree (duplicate_of_id) WHERE (duplicate_of_id IS NOT NULL);


--
-- Name: idx_pmr_property; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pmr_property ON public.property_maintenance_requests USING btree (property_id);


--
-- Name: idx_pn_cost_history_need; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pn_cost_history_need ON public.planned_need_cost_history USING btree (planned_need_id);


--
-- Name: idx_po_buyer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_po_buyer ON public.purchase_orders USING btree (buyer_user_id);


--
-- Name: idx_po_lane; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_po_lane ON public.purchase_orders USING btree (lane_id);


--
-- Name: idx_po_pooled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_po_pooled ON public.purchase_orders USING btree (pooled_order_id);


--
-- Name: idx_po_reference; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_po_reference ON public.purchase_orders USING btree (reference);


--
-- Name: idx_po_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_po_status ON public.purchase_orders USING btree (status);


--
-- Name: idx_po_supplier; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_po_supplier ON public.purchase_orders USING btree (supplier_id);


--
-- Name: idx_policy_rules_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_policy_rules_status ON public.policy_rules USING btree (status);


--
-- Name: idx_pooled_orders_approval_state; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pooled_orders_approval_state ON public.pooled_orders USING btree (approval_state);


--
-- Name: idx_pooled_orders_lane; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pooled_orders_lane ON public.pooled_orders USING btree (lane_id);


--
-- Name: idx_pooled_orders_organizer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pooled_orders_organizer ON public.pooled_orders USING btree (organizer_user_id);


--
-- Name: idx_pooled_orders_ref; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pooled_orders_ref ON public.pooled_orders USING btree (reference);


--
-- Name: idx_pooled_orders_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pooled_orders_status ON public.pooled_orders USING btree (status);


--
-- Name: idx_pop_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pop_order ON public.pooled_order_participants USING btree (pooled_order_id);


--
-- Name: idx_pop_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pop_status ON public.pooled_order_participants USING btree (status);


--
-- Name: idx_pop_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pop_user ON public.pooled_order_participants USING btree (user_id);


--
-- Name: idx_portfolio_units_property; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_portfolio_units_property ON public.property_portfolio_units USING btree (property_id);


--
-- Name: idx_pos_payments_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pos_payments_location ON public.restaurant_pos_payments USING btree (location_id) WHERE (location_id IS NOT NULL);


--
-- Name: idx_pos_shifts_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pos_shifts_location ON public.restaurant_pos_shifts USING btree (location_id) WHERE (location_id IS NOT NULL);


--
-- Name: idx_pre_chat_forms_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pre_chat_forms_business ON public.pre_chat_forms USING btree (business_id);


--
-- Name: idx_pre_chat_forms_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pre_chat_forms_conversation ON public.pre_chat_forms USING btree (conversation_id);


--
-- Name: idx_pre_chat_forms_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pre_chat_forms_customer ON public.pre_chat_forms USING btree (customer_id);


--
-- Name: idx_pricing_override_log_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pricing_override_log_country ON public.pricing_override_log USING btree (country_code);


--
-- Name: idx_pricing_override_log_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pricing_override_log_created_at ON public.pricing_override_log USING btree (created_at DESC);


--
-- Name: idx_pricing_overrides_country_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pricing_overrides_country_active ON public.pricing_overrides USING btree (country_code, is_active);


--
-- Name: idx_pricing_overrides_updated_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pricing_overrides_updated_at ON public.pricing_overrides USING btree (updated_at DESC);


--
-- Name: idx_pricing_quotes_subject; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pricing_quotes_subject ON public.pricing_quotes USING btree (subject_type, subject_id);


--
-- Name: idx_pricing_rule_audit_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pricing_rule_audit_created ON public.pricing_rule_audit USING btree (created_at DESC);


--
-- Name: idx_pricing_rules_channel_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pricing_rules_channel_status ON public.pricing_rules USING btree (channel, status, effective_from DESC);


--
-- Name: idx_printer_jobs_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_printer_jobs_location ON public.restaurant_printer_jobs USING btree (location_id) WHERE (location_id IS NOT NULL);


--
-- Name: idx_privacy_export_verifications_export_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_privacy_export_verifications_export_token ON public.privacy_export_verifications USING btree (export_token_hash) WHERE (export_token_hash IS NOT NULL);


--
-- Name: idx_privacy_export_verifications_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_privacy_export_verifications_user ON public.privacy_export_verifications USING btree (user_id, created_at DESC);


--
-- Name: idx_product_bulk_tiers_min_qty; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_bulk_tiers_min_qty ON public.product_bulk_tiers USING btree (min_quantity);


--
-- Name: idx_product_bulk_tiers_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_bulk_tiers_product ON public.product_bulk_tiers USING btree (product_id);


--
-- Name: idx_product_bundle_items_bundle; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_bundle_items_bundle ON public.product_bundle_items USING btree (bundle_id);


--
-- Name: idx_product_bundle_items_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_bundle_items_product ON public.product_bundle_items USING btree (product_id);


--
-- Name: idx_product_bundles_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_bundles_active ON public.product_bundles USING btree (is_active);


--
-- Name: idx_product_bundles_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_bundles_business ON public.product_bundles USING btree (business_id);


--
-- Name: idx_product_pricing_history_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_pricing_history_date ON public.product_pricing_history USING btree (created_at DESC);


--
-- Name: idx_product_pricing_history_product; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_pricing_history_product ON public.product_pricing_history USING btree (product_id);


--
-- Name: idx_product_pricing_rules_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_pricing_rules_active ON public.product_pricing_rules USING btree (is_active);


--
-- Name: idx_product_pricing_rules_applies_to; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_pricing_rules_applies_to ON public.product_pricing_rules USING btree (applies_to);


--
-- Name: idx_product_pricing_rules_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_pricing_rules_business ON public.product_pricing_rules USING btree (business_id);


--
-- Name: idx_product_pricing_rules_priority; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_pricing_rules_priority ON public.product_pricing_rules USING btree (priority);


--
-- Name: idx_product_promo_code_usage_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_promo_code_usage_code ON public.product_promo_code_usage USING btree (promo_code_id);


--
-- Name: idx_product_promo_code_usage_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_promo_code_usage_customer ON public.product_promo_code_usage USING btree (customer_id);


--
-- Name: idx_product_promo_code_usage_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_promo_code_usage_date ON public.product_promo_code_usage USING btree (used_at DESC);


--
-- Name: idx_product_promo_codes_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_promo_codes_active ON public.product_promo_codes USING btree (is_active);


--
-- Name: idx_product_promo_codes_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_promo_codes_business ON public.product_promo_codes USING btree (business_id);


--
-- Name: idx_product_promo_codes_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_promo_codes_code ON public.product_promo_codes USING btree (code);


--
-- Name: idx_product_promotions_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_promotions_active ON public.product_promotions USING btree (is_active);


--
-- Name: idx_product_promotions_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_promotions_business ON public.product_promotions USING btree (business_id);


--
-- Name: idx_product_promotions_dates; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_promotions_dates ON public.product_promotions USING btree (start_date, end_date);


--
-- Name: idx_product_reviews_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_reviews_created ON public.product_reviews USING btree (created_at DESC);


--
-- Name: idx_product_reviews_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_reviews_helper_id ON public.product_reviews USING btree (helper_id);


--
-- Name: idx_product_reviews_helpful; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_reviews_helpful ON public.product_reviews USING btree (helpful_count DESC);


--
-- Name: idx_product_reviews_hidden; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_reviews_hidden ON public.product_reviews USING btree (is_hidden) WHERE (is_hidden = true);


--
-- Name: idx_product_reviews_product_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_reviews_product_id ON public.product_reviews USING btree (product_id);


--
-- Name: idx_product_reviews_rating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_reviews_rating ON public.product_reviews USING btree (rating DESC);


--
-- Name: idx_product_reviews_removed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_reviews_removed ON public.product_reviews USING btree (is_removed) WHERE (is_removed = true);


--
-- Name: idx_product_skills_product_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_skills_product_id ON public.marketplace_product_skills USING btree (product_id);


--
-- Name: idx_product_skills_skill_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_product_skills_skill_id ON public.marketplace_product_skills USING btree (skill_id);


--
-- Name: idx_professional_compliance_records_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_professional_compliance_records_business ON public.professional_compliance_records USING btree (business_id, status, due_at);


--
-- Name: idx_professional_engagement_requests_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_professional_engagement_requests_business ON public.professional_engagement_requests USING btree (business_id, status, workflow_stage, created_at DESC);


--
-- Name: idx_professional_service_packages_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_professional_service_packages_business ON public.professional_service_packages USING btree (business_id, active, created_at DESC);


--
-- Name: idx_profile_slug_history_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_profile_slug_history_key ON public.profile_slug_history USING btree (profile_type, profile_key);


--
-- Name: idx_promotions_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_promotions_business ON public.business_integration_promotions USING btree (business_id, created_at DESC);


--
-- Name: idx_properties_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_properties_business_id ON public.properties USING btree (business_id, label);


--
-- Name: idx_property_assign_invite_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_assign_invite_email ON public.property_staff_assignments USING btree (business_id, invite_email) WHERE ((status)::text = 'invited'::text);


--
-- Name: idx_property_assign_property; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_assign_property ON public.property_staff_assignments USING btree (property_id);


--
-- Name: idx_property_assign_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_assign_user ON public.property_staff_assignments USING btree (user_id) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_property_compliance_records_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_compliance_records_business ON public.property_compliance_records USING btree (business_id, status, due_date);


--
-- Name: idx_property_compliance_records_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_compliance_records_request ON public.property_compliance_records USING btree (request_id);


--
-- Name: idx_property_incidents_assigned_to; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_incidents_assigned_to ON public.property_incidents USING btree (assigned_to);


--
-- Name: idx_property_incidents_property; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_incidents_property ON public.property_incidents USING btree (property_id);


--
-- Name: idx_property_maintenance_assigned_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_maintenance_assigned_helper ON public.property_maintenance_requests USING btree (assigned_helper_id, status, scheduled_start_at) WHERE (assigned_helper_id IS NOT NULL);


--
-- Name: idx_property_maintenance_business_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_maintenance_business_status ON public.property_maintenance_requests USING btree (business_id, status, created_at DESC);


--
-- Name: idx_property_maintenance_events_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_maintenance_events_request ON public.property_maintenance_request_events USING btree (request_id, created_at);


--
-- Name: idx_property_maintenance_requester; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_maintenance_requester ON public.property_maintenance_requests USING btree (requester_id, created_at DESC) WHERE (requester_id IS NOT NULL);


--
-- Name: idx_property_maintenance_requests_property_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_maintenance_requests_property_id ON public.property_maintenance_requests USING btree (property_id) WHERE (property_id IS NOT NULL);


--
-- Name: idx_property_maintenance_sla_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_maintenance_sla_target ON public.property_maintenance_requests USING btree (business_id, sla_target_at) WHERE (sla_target_at IS NOT NULL);


--
-- Name: idx_property_maintenance_workflow_stage; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_maintenance_workflow_stage ON public.property_maintenance_requests USING btree (business_id, workflow_stage, status, follow_up_due_at);


--
-- Name: idx_property_management_packages_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_management_packages_business ON public.property_management_packages USING btree (business_id, is_active, sort_order, created_at DESC);


--
-- Name: idx_property_portfolio_units_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_portfolio_units_business ON public.property_portfolio_units USING btree (business_id, property_label, unit_label);


--
-- Name: idx_property_quotes_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_quotes_request ON public.property_work_quotes USING btree (request_id);


--
-- Name: idx_property_reserve_movements_property; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_reserve_movements_property ON public.property_reserve_movements USING btree (property_id);


--
-- Name: idx_property_schedules_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_schedules_due ON public.property_maintenance_schedules USING btree (business_id, next_due_on) WHERE active;


--
-- Name: idx_property_vendors_biz; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_property_vendors_biz ON public.property_vendors USING btree (business_id);


--
-- Name: idx_pulse_score_events_type_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pulse_score_events_type_created ON public.pulse_score_events USING btree (event_type, created_at DESC);


--
-- Name: idx_pulse_score_events_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pulse_score_events_user_created ON public.pulse_score_events USING btree (user_id, created_at DESC);


--
-- Name: idx_pulse_score_settings_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pulse_score_settings_user ON public.pulse_score_settings USING btree (user_id);


--
-- Name: idx_push_subs_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_push_subs_active ON public.push_subscriptions USING btree (user_id) WHERE (active = true);


--
-- Name: idx_push_subs_active_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_push_subs_active_user ON public.push_subscriptions USING btree (user_id, active) WHERE (active = true);


--
-- Name: idx_push_subs_endpoint; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_push_subs_endpoint ON public.push_subscriptions USING btree (endpoint);


--
-- Name: idx_push_subs_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_push_subs_user ON public.push_subscriptions USING btree (user_id);


--
-- Name: idx_pv_appeals_appellant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pv_appeals_appellant ON public.profile_visibility_appeals USING btree (appellant_id, created_at DESC);


--
-- Name: idx_pv_appeals_one_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_pv_appeals_one_pending ON public.profile_visibility_appeals USING btree (profile_type, profile_id) WHERE (status = 'pending'::text);


--
-- Name: idx_pv_appeals_profile; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pv_appeals_profile ON public.profile_visibility_appeals USING btree (profile_type, profile_id);


--
-- Name: idx_pv_appeals_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pv_appeals_status ON public.profile_visibility_appeals USING btree (status, created_at DESC);


--
-- Name: idx_pv_approvals_status_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pv_approvals_status_created ON public.profile_visibility_approvals USING btree (status, created_at);


--
-- Name: idx_pv_owner_notif_recipient; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pv_owner_notif_recipient ON public.profile_visibility_owner_notifications USING btree (recipient_user_id, created_at);


--
-- Name: idx_pv_owner_notif_status_attempts_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pv_owner_notif_status_attempts_created ON public.profile_visibility_owner_notifications USING btree (status, attempts, created_at);


--
-- Name: idx_pv_scheduled_profile; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pv_scheduled_profile ON public.profile_visibility_scheduled_actions USING btree (profile_type, profile_id);


--
-- Name: idx_pv_scheduled_status_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_pv_scheduled_status_due ON public.profile_visibility_scheduled_actions USING btree (status, scheduled_for);


--
-- Name: idx_qr_code_downloads_qr_code_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_code_downloads_qr_code_id ON public.qr_code_downloads USING btree (qr_code_id, downloaded_at DESC);


--
-- Name: idx_qr_code_downloads_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_code_downloads_user_id ON public.qr_code_downloads USING btree (user_id, downloaded_at DESC);


--
-- Name: idx_qr_codes_user_code_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_codes_user_code_type ON public.qr_codes USING btree (user_id, code_type, created_at DESC);


--
-- Name: idx_qr_codes_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_codes_user_id ON public.qr_codes USING btree (user_id, created_at DESC);


--
-- Name: idx_qr_codes_user_template; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_codes_user_template ON public.qr_codes USING btree (user_id, template_key, created_at DESC);


--
-- Name: idx_qr_codes_user_title; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_codes_user_title ON public.qr_codes USING btree (user_id, title);


--
-- Name: idx_qr_codes_user_workspace; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_codes_user_workspace ON public.qr_codes USING btree (user_id, workspace, created_at DESC);


--
-- Name: idx_qr_export_purchases_user_qr_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_qr_export_purchases_user_qr_key ON public.qr_export_purchases USING btree (user_id, qr_key);


--
-- Name: idx_qr_export_purchases_user_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_export_purchases_user_status ON public.qr_export_purchases USING btree (user_id, status, created_at DESC);


--
-- Name: idx_qr_payment_codes_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_payment_codes_code ON public.qr_payment_codes USING btree (code);


--
-- Name: idx_qr_payment_codes_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_payment_codes_owner ON public.qr_payment_codes USING btree (owner_user_id);


--
-- Name: idx_qr_payments_client_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_qr_payments_client_request ON public.qr_payments USING btree (qr_code_id, client_request_id) WHERE (client_request_id IS NOT NULL);


--
-- Name: idx_qr_payments_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_payments_code ON public.qr_payments USING btree (qr_code_id);


--
-- Name: idx_qr_payments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_qr_payments_status ON public.qr_payments USING btree (status);


--
-- Name: idx_queue_analytics_snapshots_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_queue_analytics_snapshots_business ON public.queue_analytics_snapshots USING btree (business_id);


--
-- Name: idx_queue_analytics_snapshots_snapshot_time; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_queue_analytics_snapshots_snapshot_time ON public.queue_analytics_snapshots USING btree (snapshot_time DESC);


--
-- Name: idx_queue_closure_events_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_queue_closure_events_item ON public.queue_closure_events USING btree (queue, item_id, created_at DESC);


--
-- Name: idx_queue_events_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_queue_events_business ON public.queue_events USING btree (business_id);


--
-- Name: idx_queue_events_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_queue_events_conversation ON public.queue_events USING btree (conversation_id);


--
-- Name: idx_queue_events_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_queue_events_created ON public.queue_events USING btree (created_at DESC);


--
-- Name: idx_queue_events_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_queue_events_queue ON public.queue_events USING btree (queue_id);


--
-- Name: idx_queue_events_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_queue_events_type ON public.queue_events USING btree (event_type);


--
-- Name: idx_quote_request_crew_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_request_crew_user ON public.quote_request_crew USING btree (user_id);


--
-- Name: idx_quote_request_services_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_request_services_request ON public.quote_request_services USING btree (quote_request_id, created_at);


--
-- Name: idx_quote_request_services_service; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_request_services_service ON public.quote_request_services USING btree (service_id, created_at);


--
-- Name: idx_quote_requests_client_req_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_quote_requests_client_req_id ON public.quote_requests USING btree (user_id, ((metadata ->> 'clientRequestId'::text))) WHERE ((metadata ->> 'clientRequestId'::text) IS NOT NULL);


--
-- Name: idx_quote_requests_deadline_notice; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_deadline_notice ON public.quote_requests USING btree (response_deadline) WHERE ((response_deadline IS NOT NULL) AND (deadline_notice_sent_at IS NULL));


--
-- Name: idx_quote_requests_direct_assignment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_direct_assignment ON public.quote_requests USING btree (assigned_to, scheduled_start_at) WHERE (assigned_to IS NOT NULL);


--
-- Name: idx_quote_requests_email_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_email_created ON public.quote_requests USING btree (email, created_at DESC);


--
-- Name: idx_quote_requests_flow; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_flow ON public.quote_requests USING btree (((metadata ->> 'flow'::text))) WHERE ((metadata ->> 'flow'::text) IS NOT NULL);


--
-- Name: idx_quote_requests_payment_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_payment_status ON public.quote_requests USING btree (payment_status, created_at DESC);


--
-- Name: idx_quote_requests_public_reference_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_public_reference_created ON public.quote_requests USING btree (public_reference, created_at DESC);


--
-- Name: idx_quote_requests_scheduled_start; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_scheduled_start ON public.quote_requests USING btree (scheduled_start_at) WHERE (scheduled_start_at IS NOT NULL);


--
-- Name: idx_quote_requests_service_zip_code; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_service_zip_code ON public.quote_requests USING btree (service_zip_code);


--
-- Name: idx_quote_requests_status_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_status_created ON public.quote_requests USING btree (status, created_at DESC);


--
-- Name: idx_quote_requests_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_quote_requests_user_created ON public.quote_requests USING btree (user_id, created_at DESC) WHERE (user_id IS NOT NULL);


--
-- Name: idx_recommendation_dismissals_user_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recommendation_dismissals_user_active ON public.recommendation_dismissals USING btree (user_id, dismissed_until);


--
-- Name: idx_recon_exceptions_domain; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recon_exceptions_domain ON public.reconciliation_exceptions USING btree (domain, status);


--
-- Name: idx_recon_exceptions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recon_exceptions_status ON public.reconciliation_exceptions USING btree (status, severity);


--
-- Name: idx_recon_queue_source_entity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recon_queue_source_entity ON public.logistics_reconciliation_queue USING btree (source, entity_id);


--
-- Name: idx_recon_queue_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recon_queue_status ON public.logistics_reconciliation_queue USING btree (status, created_at);


--
-- Name: idx_recurring_booking_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recurring_booking_customer ON public.recurring_booking_subscriptions USING btree (customer_id, status);


--
-- Name: idx_recurring_booking_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recurring_booking_helper ON public.recurring_booking_subscriptions USING btree (helper_id, status);


--
-- Name: idx_recurring_service_schedules_is_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recurring_service_schedules_is_active ON public.recurring_service_schedules USING btree (is_active);


--
-- Name: idx_recurring_service_schedules_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recurring_service_schedules_service_id ON public.recurring_service_schedules USING btree (service_id);


--
-- Name: idx_recurring_service_schedules_staff_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_recurring_service_schedules_staff_id ON public.recurring_service_schedules USING btree (staff_id);


--
-- Name: idx_reengagement_log_user_sent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reengagement_log_user_sent ON public.reengagement_log USING btree (user_id, sent_at DESC);


--
-- Name: idx_refund_cases_payment_attempt; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_refund_cases_payment_attempt ON public.logistics_refund_cases USING btree (original_payment_attempt_id);


--
-- Name: idx_refund_cases_proposed_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_refund_cases_proposed_by ON public.logistics_refund_cases USING btree (proposed_by);


--
-- Name: idx_refund_cases_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_refund_cases_status ON public.logistics_refund_cases USING btree (status);


--
-- Name: idx_refund_cases_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_refund_cases_user ON public.logistics_refund_cases USING btree (user_id);


--
-- Name: idx_refund_decisions_actor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_refund_decisions_actor ON public.logistics_refund_decisions USING btree (actor_user_id);


--
-- Name: idx_refund_decisions_case; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_refund_decisions_case ON public.logistics_refund_decisions USING btree (refund_case_id);


--
-- Name: idx_refund_decisions_ts; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_refund_decisions_ts ON public.logistics_refund_decisions USING btree (decided_at DESC);


--
-- Name: idx_regions_created_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_regions_created_by ON public.admin_regions USING btree (created_by);


--
-- Name: idx_regions_name; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_regions_name ON public.admin_regions USING btree (name);


--
-- Name: idx_release_history_deployed_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_release_history_deployed_at ON public.release_history USING btree (deployed_at DESC);


--
-- Name: idx_reports_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reports_booking ON public.user_reports USING btree (booking_id);


--
-- Name: idx_reports_reporter; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reports_reporter ON public.user_reports USING btree (reporter_id);


--
-- Name: idx_reports_severity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reports_severity ON public.user_reports USING btree (severity);


--
-- Name: idx_reports_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reports_status ON public.content_reports USING btree (status);


--
-- Name: idx_reports_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reports_target ON public.content_reports USING btree (target_type, target_id);


--
-- Name: idx_reports_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reports_user ON public.user_reports USING btree (reported_user_id);


--
-- Name: idx_reset_attempts_user_time; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reset_attempts_user_time ON public.password_reset_attempts USING btree (user_id, attempted_at DESC);


--
-- Name: idx_restaurant_accounting_exports_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_accounting_exports_queue ON public.restaurant_accounting_exports USING btree (status, leased_at, created_at);


--
-- Name: idx_restaurant_accounting_exports_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_accounting_exports_restaurant ON public.restaurant_accounting_exports USING btree (restaurant_id, period_from, period_to);


--
-- Name: idx_restaurant_accounting_integrations_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_accounting_integrations_status ON public.restaurant_accounting_integrations USING btree (restaurant_id, status);


--
-- Name: idx_restaurant_announcements_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_announcements_restaurant_created ON public.restaurant_announcements USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_app_devices_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_app_devices_location ON public.restaurant_app_devices USING btree (restaurant_id, location_id, app_key, status);


--
-- Name: idx_restaurant_app_devices_pairing_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_app_devices_pairing_hash ON public.restaurant_app_devices USING btree (restaurant_id, pairing_code_hash) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_restaurant_app_devices_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_app_devices_restaurant ON public.restaurant_app_devices USING btree (restaurant_id, app_key, status, updated_at DESC);


--
-- Name: idx_restaurant_audit_findings_audit; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_audit_findings_audit ON public.restaurant_audit_findings USING btree (audit_id, severity);


--
-- Name: idx_restaurant_audit_findings_client_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_audit_findings_client_key ON public.restaurant_audit_findings USING btree (audit_id, client_key) WHERE (client_key IS NOT NULL);


--
-- Name: idx_restaurant_audit_items_template; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_audit_items_template ON public.restaurant_audit_items USING btree (template_id, sort_order);


--
-- Name: idx_restaurant_audit_scores_audit; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_audit_scores_audit ON public.restaurant_audit_scores USING btree (audit_id);


--
-- Name: idx_restaurant_audit_templates_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_audit_templates_restaurant ON public.restaurant_audit_templates USING btree (restaurant_id, is_active, sort_order);


--
-- Name: idx_restaurant_audits_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_audits_restaurant ON public.restaurant_audits USING btree (restaurant_id, business_day DESC, started_at DESC);


--
-- Name: idx_restaurant_audits_template; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_audits_template ON public.restaurant_audits USING btree (template_id, status);


--
-- Name: idx_restaurant_brands_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_brands_owner ON public.restaurant_brands USING btree (owner_user_id, status);


--
-- Name: idx_restaurant_channel_pauses_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_channel_pauses_lookup ON public.restaurant_channel_pauses USING btree (restaurant_id, channel, paused_until) WHERE (cleared_at IS NULL);


--
-- Name: idx_restaurant_checklist_run_items_run; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_checklist_run_items_run ON public.restaurant_checklist_run_items USING btree (run_id, sort_order);


--
-- Name: idx_restaurant_checklist_runs_checklist; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_checklist_runs_checklist ON public.restaurant_checklist_runs USING btree (checklist_id, status);


--
-- Name: idx_restaurant_checklist_runs_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_checklist_runs_restaurant ON public.restaurant_checklist_runs USING btree (restaurant_id, business_day DESC, started_at DESC);


--
-- Name: idx_restaurant_checklist_tasks_checklist; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_checklist_tasks_checklist ON public.restaurant_checklist_tasks USING btree (checklist_id, is_active, sort_order);


--
-- Name: idx_restaurant_checklists_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_checklists_restaurant ON public.restaurant_checklists USING btree (restaurant_id, is_active, sort_order);


--
-- Name: idx_restaurant_connect_accounts_stripe; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_connect_accounts_stripe ON public.restaurant_connect_accounts USING btree (stripe_account_id);


--
-- Name: idx_restaurant_corrective_actions_assignee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_corrective_actions_assignee ON public.restaurant_corrective_actions USING btree (assignee_id, status);


--
-- Name: idx_restaurant_corrective_actions_audit; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_corrective_actions_audit ON public.restaurant_corrective_actions USING btree (audit_id, status);


--
-- Name: idx_restaurant_credit_approvals_due_migration; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_credit_approvals_due_migration ON public.restaurant_credit_approvals USING btree (status, grace_period_ends_at) WHERE (migrated_at IS NULL);


--
-- Name: idx_restaurant_credit_derisks_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_credit_derisks_restaurant ON public.restaurant_credit_derisks USING btree (restaurant_id, derisked_at DESC);


--
-- Name: idx_restaurant_credit_migrations_restaurant_migrated; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_credit_migrations_restaurant_migrated ON public.restaurant_credit_migrations USING btree (restaurant_id, migrated_at);


--
-- Name: idx_restaurant_credit_reserve_ledger_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_credit_reserve_ledger_restaurant_created ON public.restaurant_credit_reserve_ledger USING btree (restaurant_id, created_at DESC, id DESC);


--
-- Name: idx_restaurant_credit_reserve_purchases_pi; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_credit_reserve_purchases_pi ON public.restaurant_credit_reserve_purchases USING btree (stripe_payment_intent_id);


--
-- Name: idx_restaurant_crew_badges_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_badges_restaurant ON public.restaurant_crew_badges USING btree (restaurant_id, awarded, id);


--
-- Name: idx_restaurant_crew_proofs_storage_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_crew_proofs_storage_key ON public.restaurant_crew_task_proofs USING btree (storage_key) WHERE (storage_key IS NOT NULL);


--
-- Name: idx_restaurant_crew_quiz_results_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_quiz_results_restaurant ON public.restaurant_crew_quiz_results USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_crew_shifts_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_shifts_location ON public.restaurant_crew_shifts USING btree (restaurant_id, location_id, starts_at DESC);


--
-- Name: idx_restaurant_crew_shifts_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_shifts_restaurant ON public.restaurant_crew_shifts USING btree (restaurant_id, starts_at DESC, status);


--
-- Name: idx_restaurant_crew_task_comments_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_task_comments_task ON public.restaurant_crew_task_comments USING btree (task_id, created_at);


--
-- Name: idx_restaurant_crew_task_events_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_task_events_task ON public.restaurant_crew_task_events USING btree (task_id, created_at);


--
-- Name: idx_restaurant_crew_task_proofs_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_task_proofs_restaurant ON public.restaurant_crew_task_proofs USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_crew_task_proofs_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_task_proofs_task ON public.restaurant_crew_task_proofs USING btree (task_id, created_at);


--
-- Name: idx_restaurant_crew_tasks_assigned; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_tasks_assigned ON public.restaurant_crew_tasks USING btree (assigned_to, status, due_at);


--
-- Name: idx_restaurant_crew_tasks_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_tasks_restaurant ON public.restaurant_crew_tasks USING btree (restaurant_id, status, due_at, created_at DESC);


--
-- Name: idx_restaurant_crew_tasks_shift; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_tasks_shift ON public.restaurant_crew_tasks USING btree (restaurant_id, shift_id, status, due_at);


--
-- Name: idx_restaurant_crew_training_modules_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_crew_training_modules_restaurant ON public.restaurant_crew_training_modules USING btree (restaurant_id, role, sort_order, id);


--
-- Name: idx_restaurant_delivery_marketplace_orders_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_delivery_marketplace_orders_queue ON public.restaurant_delivery_marketplace_orders USING btree (restaurant_id, status, received_at DESC);


--
-- Name: idx_restaurant_device_pairing_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_device_pairing_expiry ON public.restaurant_app_devices USING btree (pairing_code, pairing_code_expires_at) WHERE (((status)::text = 'pending'::text) AND (pairing_code IS NOT NULL));


--
-- Name: idx_restaurant_device_token_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_device_token_expiry ON public.restaurant_app_devices USING btree (device_token_expires_at) WHERE (((status)::text = 'paired'::text) AND (device_token_hash IS NOT NULL));


--
-- Name: idx_restaurant_devices_last_seen; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_devices_last_seen ON public.restaurant_devices USING btree (restaurant_id, last_seen_at DESC);


--
-- Name: idx_restaurant_devices_store_role; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_devices_store_role ON public.restaurant_devices USING btree (restaurant_id, location_id, device_role, status);


--
-- Name: idx_restaurant_discount_definitions_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_discount_definitions_restaurant ON public.restaurant_discount_definitions USING btree (restaurant_id, is_active);


--
-- Name: idx_restaurant_exception_snoozes_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_exception_snoozes_lookup ON public.restaurant_exception_snoozes USING btree (restaurant_id, snoozed_until) WHERE (cleared_at IS NULL);


--
-- Name: idx_restaurant_fx_rates_pair; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_fx_rates_pair ON public.restaurant_fx_rates USING btree (base_currency, quote_currency, rate_date DESC);


--
-- Name: idx_restaurant_gift_card_ledger_card; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_gift_card_ledger_card ON public.restaurant_gift_card_ledger USING btree (gift_card_id, created_at DESC, id DESC);


--
-- Name: idx_restaurant_gift_card_products_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_gift_card_products_active ON public.restaurant_gift_card_products USING btree (restaurant_id, is_active, delivery_type, id);


--
-- Name: idx_restaurant_gift_cards_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_gift_cards_lookup ON public.restaurant_gift_cards USING btree (restaurant_id, code_last4, status, created_at DESC);


--
-- Name: idx_restaurant_help_requests_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_help_requests_restaurant_created ON public.restaurant_help_requests USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_help_requests_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_help_requests_restaurant_status ON public.restaurant_help_requests USING btree (restaurant_id, status);


--
-- Name: idx_restaurant_inventory_adjustments_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_adjustments_item ON public.restaurant_inventory_adjustments USING btree (item_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_adjustments_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_adjustments_restaurant ON public.restaurant_inventory_adjustments USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_areas_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_areas_restaurant ON public.restaurant_inventory_storage_areas USING btree (restaurant_id, is_active, name);


--
-- Name: idx_restaurant_inventory_audit_actor; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_audit_actor ON public.restaurant_inventory_audit_events USING btree (restaurant_id, actor_user_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_audit_entity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_audit_entity ON public.restaurant_inventory_audit_events USING btree (restaurant_id, entity_type, entity_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_audit_location_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_audit_location_created ON public.restaurant_inventory_audit_events USING btree (restaurant_id, location_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_audit_operation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_audit_operation ON public.restaurant_inventory_audit_events USING btree (restaurant_id, client_operation_id) WHERE (client_operation_id IS NOT NULL);


--
-- Name: idx_restaurant_inventory_audit_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_audit_restaurant_created ON public.restaurant_inventory_audit_events USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_availability_events_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_availability_events_location ON public.restaurant_inventory_availability_events USING btree (restaurant_id, location_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_availability_events_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_availability_events_restaurant ON public.restaurant_inventory_availability_events USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_count_lines_session; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_count_lines_session ON public.restaurant_inventory_count_lines USING btree (session_id, status);


--
-- Name: idx_restaurant_inventory_count_sessions_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_count_sessions_restaurant ON public.restaurant_inventory_count_sessions USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_restaurant_inventory_item_mappings_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_item_mappings_restaurant ON public.restaurant_inventory_item_mappings USING btree (restaurant_id, inventory_item_id, menu_item_id);


--
-- Name: idx_restaurant_inventory_items_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_items_restaurant ON public.restaurant_inventory_items USING btree (restaurant_id, is_active, category);


--
-- Name: idx_restaurant_inventory_lot_consumptions_lot; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_lot_consumptions_lot ON public.restaurant_inventory_lot_consumptions USING btree (lot_id, created_at);


--
-- Name: idx_restaurant_inventory_lot_consumptions_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_lot_consumptions_order ON public.restaurant_inventory_lot_consumptions USING btree (food_order_id, inventory_item_id);


--
-- Name: idx_restaurant_inventory_lots_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_lots_expiry ON public.restaurant_inventory_lots USING btree (restaurant_id, expires_at) WHERE ((quantity > (0)::numeric) AND (expires_at IS NOT NULL));


--
-- Name: idx_restaurant_inventory_lots_item_fefo; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_lots_item_fefo ON public.restaurant_inventory_lots USING btree (restaurant_id, inventory_item_id, expires_at, created_at, id) WHERE (quantity > (0)::numeric);


--
-- Name: idx_restaurant_inventory_lots_lot_number; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_lots_lot_number ON public.restaurant_inventory_lots USING btree (restaurant_id, lower((lot_number)::text)) WHERE (lot_number IS NOT NULL);


--
-- Name: idx_restaurant_inventory_lots_status_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_lots_status_expiry ON public.restaurant_inventory_lots USING btree (restaurant_id, inventory_item_id, status, expires_at) WHERE (quantity > (0)::numeric);


--
-- Name: idx_restaurant_inventory_lots_transfer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_lots_transfer ON public.restaurant_inventory_lots USING btree (transfer_id, status) WHERE (transfer_id IS NOT NULL);


--
-- Name: idx_restaurant_inventory_modifier_mappings_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_modifier_mappings_restaurant ON public.restaurant_inventory_modifier_mappings USING btree (restaurant_id, modifier_id, inventory_item_id);


--
-- Name: idx_restaurant_inventory_operation_replays_entity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_operation_replays_entity ON public.restaurant_inventory_operation_replays USING btree (restaurant_id, entity_type, entity_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_purchase_requests_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_purchase_requests_location ON public.restaurant_inventory_purchase_requests USING btree (restaurant_id, location_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_purchase_requests_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_purchase_requests_restaurant ON public.restaurant_inventory_purchase_requests USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_recall_lots_recall; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_recall_lots_recall ON public.restaurant_inventory_recall_lots USING btree (recall_id, disposition);


--
-- Name: idx_restaurant_inventory_recalls_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_recalls_restaurant ON public.restaurant_inventory_recalls USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_restaurant_inventory_receipt_lines_receipt; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_receipt_lines_receipt ON public.restaurant_inventory_receipt_lines USING btree (receipt_id, id);


--
-- Name: idx_restaurant_inventory_receipts_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_receipts_location ON public.restaurant_inventory_receipts USING btree (restaurant_id, location_id, received_at DESC);


--
-- Name: idx_restaurant_inventory_receipts_purchase_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_receipts_purchase_request ON public.restaurant_inventory_receipts USING btree (restaurant_id, purchase_request_id);


--
-- Name: idx_restaurant_inventory_receipts_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_receipts_restaurant ON public.restaurant_inventory_receipts USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_refund_restores_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_refund_restores_order ON public.restaurant_inventory_refund_restores USING btree (restaurant_id, food_order_id, food_order_item_id);


--
-- Name: idx_restaurant_inventory_reservations_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_reservations_location ON public.restaurant_inventory_order_reservations USING btree (restaurant_id, location_id, status);


--
-- Name: idx_restaurant_inventory_supplier_catalog_store; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_supplier_catalog_store ON public.restaurant_inventory_supplier_catalog USING btree (restaurant_id, inventory_item_id, is_active);


--
-- Name: idx_restaurant_inventory_supplier_issues_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_supplier_issues_location ON public.restaurant_inventory_supplier_issues USING btree (restaurant_id, location_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_supplier_issues_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_supplier_issues_restaurant ON public.restaurant_inventory_supplier_issues USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_suppliers_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_suppliers_restaurant ON public.restaurant_inventory_suppliers USING btree (restaurant_id, is_active, name);


--
-- Name: idx_restaurant_inventory_transfer_receipts_transfer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_transfer_receipts_transfer ON public.restaurant_inventory_transfer_receipts USING btree (transfer_id, created_at);


--
-- Name: idx_restaurant_inventory_transfers_destination; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_transfers_destination ON public.restaurant_inventory_transfers USING btree (restaurant_id, destination_item_id, created_at DESC) WHERE (destination_item_id IS NOT NULL);


--
-- Name: idx_restaurant_inventory_transfers_in_transit; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_transfers_in_transit ON public.restaurant_inventory_transfers USING btree (restaurant_id, to_location_id, dispatched_at) WHERE ((status)::text = ANY ((ARRAY['in_transit'::character varying, 'partially_received'::character varying])::text[]));


--
-- Name: idx_restaurant_inventory_transfers_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_transfers_location ON public.restaurant_inventory_transfers USING btree (restaurant_id, location_id, created_at DESC);


--
-- Name: idx_restaurant_inventory_transfers_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_inventory_transfers_restaurant ON public.restaurant_inventory_transfers USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_kitchen_devices_sync; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_kitchen_devices_sync ON public.restaurant_app_devices USING btree (restaurant_id, sync_status, last_sync_at) WHERE (((app_key)::text = 'kitchen'::text) AND ((status)::text = 'paired'::text));


--
-- Name: idx_restaurant_kitchen_events_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_kitchen_events_idempotency ON public.restaurant_kitchen_events USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_restaurant_kitchen_events_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_kitchen_events_order ON public.restaurant_kitchen_events USING btree (restaurant_id, food_order_id, created_at DESC);


--
-- Name: idx_restaurant_kitchen_stations_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_kitchen_stations_restaurant ON public.restaurant_kitchen_stations USING btree (restaurant_id, is_active, name);


--
-- Name: idx_restaurant_location_memberships_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_location_memberships_location ON public.restaurant_location_memberships USING btree (restaurant_id, location_id, status);


--
-- Name: idx_restaurant_location_memberships_member; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_location_memberships_member ON public.restaurant_location_memberships USING btree (restaurant_id, membership_id, status);


--
-- Name: idx_restaurant_locations_one_primary; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_locations_one_primary ON public.restaurant_locations USING btree (restaurant_id) WHERE (is_primary = true);


--
-- Name: idx_restaurant_locations_order_pacing; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_locations_order_pacing ON public.restaurant_locations USING btree (restaurant_id, id, online_order_pacing_max_per_15_min, in_store_order_pacing_max_per_15_min);


--
-- Name: idx_restaurant_locations_region; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_locations_region ON public.restaurant_locations USING btree (restaurant_id, region_id, status, name);


--
-- Name: idx_restaurant_locations_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_locations_restaurant ON public.restaurant_locations USING btree (restaurant_id, status, is_primary DESC, name);


--
-- Name: idx_restaurant_locations_tax_policy; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_locations_tax_policy ON public.restaurant_locations USING btree (restaurant_id, id, tax_rate_bps, service_fee_bps);


--
-- Name: idx_restaurant_logbook_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_logbook_restaurant_created ON public.restaurant_logbook_entries USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_logbook_restaurant_location_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_logbook_restaurant_location_created ON public.restaurant_logbook_entries USING btree (restaurant_id, location_id, created_at DESC);


--
-- Name: idx_restaurant_loyalty_campaign_deliveries_campaign; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_loyalty_campaign_deliveries_campaign ON public.restaurant_loyalty_campaign_deliveries USING btree (campaign_id, status);


--
-- Name: idx_restaurant_loyalty_campaign_deliveries_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_loyalty_campaign_deliveries_due ON public.restaurant_loyalty_campaign_deliveries USING btree (next_attempt_at, id) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_restaurant_loyalty_campaign_deliveries_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_loyalty_campaign_deliveries_location ON public.restaurant_loyalty_campaign_deliveries USING btree (campaign_id, location_id);


--
-- Name: idx_restaurant_loyalty_campaigns_locations; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_loyalty_campaigns_locations ON public.restaurant_loyalty_campaigns USING gin (location_ids);


--
-- Name: idx_restaurant_loyalty_campaigns_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_loyalty_campaigns_queue ON public.restaurant_loyalty_campaigns USING btree (status, scheduled_at, id);


--
-- Name: idx_restaurant_loyalty_segments_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_loyalty_segments_restaurant ON public.restaurant_loyalty_segments USING btree (restaurant_id, is_active, updated_at DESC);


--
-- Name: idx_restaurant_media_flags_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_media_flags_status ON public.restaurant_media_flags USING btree (status, created_at DESC);


--
-- Name: idx_restaurant_media_items_menu_item; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_media_items_menu_item ON public.restaurant_media_items USING btree (menu_item_id);


--
-- Name: idx_restaurant_media_jobs_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_media_jobs_queue ON public.restaurant_media_processing_jobs USING btree (status, created_at) WHERE (status = 'queued'::text);


--
-- Name: idx_restaurant_media_processing; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_media_processing ON public.restaurant_media USING btree (restaurant_id, processing_status, created_at DESC) WHERE (status = 'visible'::text);


--
-- Name: idx_restaurant_media_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_media_restaurant ON public.restaurant_media USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_media_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_media_user ON public.restaurant_media USING btree (user_id, created_at DESC);


--
-- Name: idx_restaurant_menu_item_station_routes_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_menu_item_station_routes_restaurant ON public.restaurant_menu_item_station_routes USING btree (restaurant_id, station_id);


--
-- Name: idx_restaurant_operational_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_operational_location ON public.food_orders USING btree (restaurant_id, location_id, created_at DESC);


--
-- Name: idx_restaurant_order_issues_loc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_order_issues_loc ON public.restaurant_order_issues USING btree (restaurant_id, location_id, status);


--
-- Name: idx_restaurant_order_issues_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_order_issues_order ON public.restaurant_order_issues USING btree (order_id);


--
-- Name: idx_restaurant_pay_run_lines_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pay_run_lines_location ON public.restaurant_pay_run_lines USING btree (pay_run_id, location_id);


--
-- Name: idx_restaurant_pay_run_lines_run; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pay_run_lines_run ON public.restaurant_pay_run_lines USING btree (pay_run_id, id);


--
-- Name: idx_restaurant_pay_runs_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pay_runs_restaurant ON public.restaurant_pay_runs USING btree (restaurant_id, period_from DESC, period_to DESC);


--
-- Name: idx_restaurant_payout_outbox_claim; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_payout_outbox_claim ON public.restaurant_payout_outbox USING btree (status, available_at, created_at) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying])::text[]));


--
-- Name: idx_restaurant_payouts_funds_settled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_payouts_funds_settled ON public.restaurant_payouts USING btree (funds_settled) WHERE (funds_settled = false);


--
-- Name: idx_restaurant_payouts_reconcile; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_payouts_reconcile ON public.restaurant_payouts USING btree (status, updated_at) WHERE ((status)::text = ANY ((ARRAY['approved'::character varying, 'processing'::character varying])::text[]));


--
-- Name: idx_restaurant_payouts_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_payouts_restaurant ON public.restaurant_payouts USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_payouts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_payouts_status ON public.restaurant_payouts USING btree (status, created_at) WHERE ((status)::text = ANY ((ARRAY['requested'::character varying, 'approved'::character varying, 'processing'::character varying])::text[]));


--
-- Name: idx_restaurant_pos_approvals_requester; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_approvals_requester ON public.restaurant_pos_approvals USING btree (restaurant_id, requester_staff_user_id, created_at DESC);


--
-- Name: idx_restaurant_pos_approvals_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_approvals_restaurant ON public.restaurant_pos_approvals USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_pos_drawer_events_shift; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_drawer_events_shift ON public.restaurant_pos_drawer_events USING btree (restaurant_id, shift_id, created_at DESC);


--
-- Name: idx_restaurant_pos_one_open_shift_per_staff; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_pos_one_open_shift_per_staff ON public.restaurant_pos_shifts USING btree (restaurant_id, staff_user_id) WHERE (((status)::text = 'open'::text) AND (staff_user_id IS NOT NULL));


--
-- Name: idx_restaurant_pos_payments_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_pos_payments_idempotency ON public.restaurant_pos_payments USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_restaurant_pos_payments_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_payments_order ON public.restaurant_pos_payments USING btree (food_order_id, created_at DESC);


--
-- Name: idx_restaurant_pos_payments_provider_intent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_pos_payments_provider_intent ON public.restaurant_pos_payments USING btree (provider, provider_payment_intent_id) WHERE ((provider_payment_intent_id IS NOT NULL) AND ((payment_type)::text <> 'refund'::text));


--
-- Name: idx_restaurant_pos_payments_shift; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_payments_shift ON public.restaurant_pos_payments USING btree (restaurant_id, shift_id, created_at DESC);


--
-- Name: idx_restaurant_pos_pending_operations_device; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_pending_operations_device ON public.restaurant_pos_pending_operations USING btree (restaurant_id, device_id, acknowledged_at DESC) WHERE (device_id IS NOT NULL);


--
-- Name: idx_restaurant_pos_pending_operations_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_pending_operations_location ON public.restaurant_pos_pending_operations USING btree (restaurant_id, location_id, status, acknowledged_at DESC);


--
-- Name: idx_restaurant_pos_pending_operations_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_pending_operations_restaurant ON public.restaurant_pos_pending_operations USING btree (restaurant_id, status, acknowledged_at DESC);


--
-- Name: idx_restaurant_pos_receipt_events_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_pos_receipt_events_idempotency ON public.restaurant_pos_receipt_events USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_restaurant_pos_receipt_events_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_receipt_events_order ON public.restaurant_pos_receipt_events USING btree (food_order_id, created_at DESC);


--
-- Name: idx_restaurant_pos_receipt_events_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_receipt_events_restaurant_created ON public.restaurant_pos_receipt_events USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_pos_receipt_events_type_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_receipt_events_type_created ON public.restaurant_pos_receipt_events USING btree (restaurant_id, event_type, created_at DESC);


--
-- Name: idx_restaurant_pos_shifts_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_pos_shifts_restaurant ON public.restaurant_pos_shifts USING btree (restaurant_id, status, opened_at DESC);


--
-- Name: idx_restaurant_printer_jobs_device_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_printer_jobs_device_queue ON public.restaurant_printer_jobs USING btree (claimed_by_device_id, status, created_at);


--
-- Name: idx_restaurant_printer_jobs_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_printer_jobs_idempotency ON public.restaurant_printer_jobs USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_restaurant_printer_jobs_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_printer_jobs_restaurant_status ON public.restaurant_printer_jobs USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_restaurant_printer_settings_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_printer_settings_location ON public.restaurant_printer_settings USING btree (restaurant_id, location_id);


--
-- Name: idx_restaurant_purchase_requests_item_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_purchase_requests_item_open ON public.restaurant_inventory_purchase_requests USING btree (restaurant_id, inventory_item_id, status) WHERE (inventory_item_id IS NOT NULL);


--
-- Name: idx_restaurant_regions_parent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_regions_parent ON public.restaurant_regions USING btree (restaurant_id, parent_region_id, status, name);


--
-- Name: idx_restaurant_reservations_guest; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_reservations_guest ON public.restaurant_reservations USING btree (restaurant_id, location_id, guest_phone, starts_at DESC);


--
-- Name: idx_restaurant_reservations_notification; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_reservations_notification ON public.restaurant_reservations USING btree (restaurant_id, location_id, status, notified_at);


--
-- Name: idx_restaurant_reservations_notification_claim; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_reservations_notification_claim ON public.restaurant_reservations USING btree (restaurant_id, id, notification_claimed_at) WHERE (notified_at IS NULL);


--
-- Name: idx_restaurant_reservations_window; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_reservations_window ON public.restaurant_reservations USING btree (restaurant_id, location_id, starts_at, status);


--
-- Name: idx_restaurant_runner_contact_rules_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_contact_rules_restaurant ON public.restaurant_runner_contact_rules USING btree (restaurant_id, is_active, sort_order);


--
-- Name: idx_restaurant_runner_issue_reports_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_issue_reports_task ON public.restaurant_runner_issue_reports USING btree (task_id, created_at DESC);


--
-- Name: idx_restaurant_runner_location_pings_runner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_location_pings_runner ON public.restaurant_runner_location_pings USING btree (runner_user_id, captured_at DESC);


--
-- Name: idx_restaurant_runner_location_pings_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_location_pings_task ON public.restaurant_runner_location_pings USING btree (task_id, captured_at DESC);


--
-- Name: idx_restaurant_runner_payment_notes_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_payment_notes_task ON public.restaurant_runner_payment_notes USING btree (task_id, created_at DESC);


--
-- Name: idx_restaurant_runner_proofs_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_proofs_task ON public.restaurant_runner_proofs USING btree (task_id, created_at DESC);


--
-- Name: idx_restaurant_runner_settlements_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_settlements_restaurant ON public.restaurant_runner_settlements USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_restaurant_runner_settlements_runner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_settlements_runner ON public.restaurant_runner_settlements USING btree (runner_user_id, status, created_at DESC);


--
-- Name: idx_restaurant_runner_settlements_task_unique; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_restaurant_runner_settlements_task_unique ON public.restaurant_runner_settlements USING btree (restaurant_id, task_id) WHERE (task_id IS NOT NULL);


--
-- Name: idx_restaurant_runner_task_declines_runner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_task_declines_runner ON public.restaurant_runner_task_declines USING btree (restaurant_id, runner_user_id, created_at DESC);


--
-- Name: idx_restaurant_runner_tasks_assigned; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_tasks_assigned ON public.restaurant_runner_tasks USING btree (assigned_to, created_at DESC);


--
-- Name: idx_restaurant_runner_tasks_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_tasks_location ON public.restaurant_runner_tasks USING btree (restaurant_id, location_id, status, created_at DESC);


--
-- Name: idx_restaurant_runner_tasks_open_offers; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_tasks_open_offers ON public.restaurant_runner_tasks USING btree (restaurant_id, offer_expires_at, created_at DESC) WHERE ((assigned_to IS NULL) AND ((status)::text = ANY ((ARRAY['Queued'::character varying, 'Ready'::character varying])::text[])));


--
-- Name: idx_restaurant_runner_tasks_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_runner_tasks_restaurant ON public.restaurant_runner_tasks USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_restaurant_schedule_versions_scope; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_schedule_versions_scope ON public.restaurant_schedule_versions USING btree (business_id, restaurant_id, published_at DESC);


--
-- Name: idx_restaurant_screen_tickets_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_screen_tickets_location ON public.restaurant_screen_tickets USING btree (restaurant_id, location_id, status, created_at);


--
-- Name: idx_restaurant_shift_checkins_loc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_shift_checkins_loc ON public.restaurant_shift_checkins USING btree (location_id, created_at DESC);


--
-- Name: idx_restaurant_sops_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_sops_restaurant ON public.restaurant_sops USING btree (restaurant_id, is_published, category);


--
-- Name: idx_restaurant_staff_pin_attempts_device; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_staff_pin_attempts_device ON public.restaurant_staff_pin_attempts USING btree (restaurant_id, device_id, created_at DESC);


--
-- Name: idx_restaurant_staff_pin_attempts_pin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_staff_pin_attempts_pin ON public.restaurant_staff_pin_attempts USING btree (restaurant_id, staff_pin_id, created_at DESC);


--
-- Name: idx_restaurant_staff_pins_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_staff_pins_location ON public.restaurant_staff_pins USING btree (restaurant_id, location_id) WHERE (is_active = true);


--
-- Name: idx_restaurant_staff_pins_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_staff_pins_restaurant ON public.restaurant_staff_pins USING btree (restaurant_id, is_active, staff_label);


--
-- Name: idx_restaurant_staff_sessions_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_staff_sessions_restaurant ON public.restaurant_staff_sessions USING btree (restaurant_id, staff_pin_id, created_at DESC);


--
-- Name: idx_restaurant_stock_notices_loc; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_stock_notices_loc ON public.restaurant_stock_notices USING btree (location_id, status);


--
-- Name: idx_restaurant_support_case_assignments_case; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_case_assignments_case ON public.restaurant_support_case_assignments USING btree (case_id, created_at DESC);


--
-- Name: idx_restaurant_support_case_attachments_case; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_case_attachments_case ON public.restaurant_support_case_attachments USING btree (case_id, created_at);


--
-- Name: idx_restaurant_support_case_events_case; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_case_events_case ON public.restaurant_support_case_events USING btree (case_id, created_at);


--
-- Name: idx_restaurant_support_case_events_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_case_events_type ON public.restaurant_support_case_events USING btree (event_type, created_at DESC);


--
-- Name: idx_restaurant_support_case_messages_case; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_case_messages_case ON public.restaurant_support_case_messages USING btree (case_id, created_at);


--
-- Name: idx_restaurant_support_cases_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_cases_customer ON public.restaurant_support_cases USING btree (customer_user_id, created_at DESC);


--
-- Name: idx_restaurant_support_cases_escalated; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_cases_escalated ON public.restaurant_support_cases USING btree (is_escalated, created_at DESC) WHERE (is_escalated = true);


--
-- Name: idx_restaurant_support_cases_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_cases_order ON public.restaurant_support_cases USING btree (order_id);


--
-- Name: idx_restaurant_support_cases_owner_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_cases_owner_due ON public.restaurant_support_cases USING btree (owner_type, due_at) WHERE ((status)::text <> ALL ((ARRAY['resolved'::character varying, 'closed'::character varying, 'canceled'::character varying])::text[]));


--
-- Name: idx_restaurant_support_cases_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_cases_restaurant_status ON public.restaurant_support_cases USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_restaurant_support_notification_events_case; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_notification_events_case ON public.restaurant_support_notification_events USING btree (case_id, created_at DESC);


--
-- Name: idx_restaurant_support_notification_events_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_notification_events_pending ON public.restaurant_support_notification_events USING btree (delivery_status, created_at) WHERE ((delivery_status)::text = 'pending'::text);


--
-- Name: idx_restaurant_support_policies_issue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_support_policies_issue ON public.restaurant_support_policies USING btree (restaurant_id, issue_type);


--
-- Name: idx_restaurant_tables_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_tables_location ON public.restaurant_tables USING btree (restaurant_id, location_id, status, name);


--
-- Name: idx_restaurant_tax_rules_store; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_tax_rules_store ON public.restaurant_tax_rules USING btree (restaurant_id, location_id, is_active, sort_order, id);


--
-- Name: idx_restaurant_ticket_handoffs_order; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_ticket_handoffs_order ON public.restaurant_ticket_handoffs USING btree (order_id);


--
-- Name: idx_restaurant_topup_eligibility_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_topup_eligibility_status ON public.restaurant_topup_eligibility USING btree (status, applied_at DESC);


--
-- Name: idx_restaurant_topups_restaurant_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_topups_restaurant_status ON public.restaurant_topups USING btree (restaurant_id, status);


--
-- Name: idx_restaurant_topups_stripe_intent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_topups_stripe_intent ON public.restaurant_topups USING btree (stripe_payment_intent_id);


--
-- Name: idx_restaurant_topups_user_restaurant_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_topups_user_restaurant_created ON public.restaurant_topups USING btree (user_id, restaurant_id, created_at DESC);


--
-- Name: idx_restaurant_training_assignments_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_training_assignments_restaurant ON public.restaurant_training_assignments USING btree (restaurant_id, status);


--
-- Name: idx_restaurant_training_assignments_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_training_assignments_user ON public.restaurant_training_assignments USING btree (user_id, status);


--
-- Name: idx_restaurant_training_completions_assignment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_training_completions_assignment ON public.restaurant_training_completions USING btree (assignment_id, completed_at);


--
-- Name: idx_restaurant_training_completions_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_training_completions_expiry ON public.restaurant_training_completions USING btree (passed, expires_at) WHERE (passed = true);


--
-- Name: idx_restaurant_training_modules_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_training_modules_restaurant ON public.restaurant_training_modules USING btree (restaurant_id, is_active, sort_order);


--
-- Name: idx_restaurant_training_questions_module; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_training_questions_module ON public.restaurant_training_questions USING btree (module_id, sort_order);


--
-- Name: idx_restaurant_training_versions_module; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_training_versions_module ON public.restaurant_training_module_versions USING btree (module_id, version);


--
-- Name: idx_restaurant_waitlist_queue; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_restaurant_waitlist_queue ON public.restaurant_waitlist_entries USING btree (restaurant_id, location_id, status, joined_at);


--
-- Name: idx_review_moderation_log_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_moderation_log_created ON public.review_moderation_log USING btree (created_at DESC);


--
-- Name: idx_review_moderation_log_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_moderation_log_review ON public.review_moderation_log USING btree (review_id);


--
-- Name: idx_review_reports_business_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_reports_business_review ON public.review_reports USING btree (business_review_id) WHERE (business_review_id IS NOT NULL);


--
-- Name: idx_review_reports_food_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_reports_food_review ON public.review_reports USING btree (food_review_id) WHERE (food_review_id IS NOT NULL);


--
-- Name: idx_review_reports_job_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_reports_job_review ON public.review_reports USING btree (job_review_id) WHERE (job_review_id IS NOT NULL);


--
-- Name: idx_review_reports_reporter; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_reports_reporter ON public.review_reports USING btree (reported_by);


--
-- Name: idx_review_reports_review; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_reports_review ON public.review_reports USING btree (review_id);


--
-- Name: idx_review_reports_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_reports_status ON public.review_reports USING btree (status) WHERE ((status)::text = ANY ((ARRAY['open'::character varying, 'under_review'::character varying])::text[]));


--
-- Name: idx_review_reports_submitted; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_reports_submitted ON public.review_reports USING btree (submitted_at DESC);


--
-- Name: idx_review_reports_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_review_reports_type ON public.review_reports USING btree (review_type);


--
-- Name: idx_reviews_hidden; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reviews_hidden ON public.reviews USING btree (reviewee_id) WHERE (is_hidden = true);


--
-- Name: idx_reviews_ip; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reviews_ip ON public.product_reviews USING btree (reviewer_ip_address);


--
-- Name: idx_reviews_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reviews_job ON public.reviews USING btree (job_id);


--
-- Name: idx_reviews_public; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reviews_public ON public.reviews USING btree (is_public, created_at DESC) WHERE (is_public = true);


--
-- Name: idx_reviews_rating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reviews_rating ON public.reviews USING btree (rating);


--
-- Name: idx_reviews_reviewee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reviews_reviewee ON public.reviews USING btree (reviewee_id);


--
-- Name: idx_reviews_reviewer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_reviews_reviewer ON public.reviews USING btree (reviewer_id);


--
-- Name: idx_routing_rules_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_routing_rules_active ON public.routing_rules USING btree (is_active);


--
-- Name: idx_routing_rules_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_routing_rules_business ON public.routing_rules USING btree (business_id);


--
-- Name: idx_routing_rules_priority; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_routing_rules_priority ON public.routing_rules USING btree (priority DESC);


--
-- Name: idx_runner_bond_reservation_live_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_runner_bond_reservation_live_task ON public.restaurant_runner_bond_reservations USING btree (task_id) WHERE ((status)::text = 'reserved'::text);


--
-- Name: idx_runner_bond_reservation_runner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_bond_reservation_runner ON public.restaurant_runner_bond_reservations USING btree (runner_user_id, status, reserved_at DESC);


--
-- Name: idx_runner_bond_reservation_store; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_bond_reservation_store ON public.restaurant_runner_bond_reservations USING btree (restaurant_id, status, reserved_at DESC);


--
-- Name: idx_runner_bond_slash_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_runner_bond_slash_idempotency ON public.restaurant_runner_bond_slash_requests USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_runner_bond_slash_pending; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_bond_slash_pending ON public.restaurant_runner_bond_slash_requests USING btree (restaurant_id, status, created_at DESC);


--
-- Name: idx_runner_bond_slash_runner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_bond_slash_runner ON public.restaurant_runner_bond_slash_requests USING btree (runner_user_id, status, created_at DESC);


--
-- Name: idx_runner_cash_ledger_idempotency; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_runner_cash_ledger_idempotency ON public.restaurant_runner_cash_ledger_events USING btree (restaurant_id, idempotency_key) WHERE (idempotency_key IS NOT NULL);


--
-- Name: idx_runner_cash_ledger_runner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_cash_ledger_runner ON public.restaurant_runner_cash_ledger_events USING btree (restaurant_id, runner_user_id, currency_code, created_at DESC);


--
-- Name: idx_runner_cash_ledger_settlement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_cash_ledger_settlement ON public.restaurant_runner_cash_ledger_events USING btree (settlement_id, created_at);


--
-- Name: idx_runner_cash_ledger_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_cash_ledger_task ON public.restaurant_runner_cash_ledger_events USING btree (task_id, created_at);


--
-- Name: idx_runner_devices_runner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_devices_runner ON public.restaurant_runner_devices USING btree (restaurant_id, runner_user_id, revoked_at);


--
-- Name: idx_runner_dispatch_events_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_dispatch_events_restaurant ON public.restaurant_runner_dispatch_events USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_runner_dispatch_events_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_dispatch_events_task ON public.restaurant_runner_dispatch_events USING btree (task_id, created_at);


--
-- Name: idx_runner_independent_optins_store; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_independent_optins_store ON public.restaurant_runner_independent_store_optins USING btree (restaurant_id, status);


--
-- Name: idx_runner_independent_optins_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_independent_optins_user ON public.restaurant_runner_independent_store_optins USING btree (user_id, status);


--
-- Name: idx_runner_issue_reports_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_issue_reports_open ON public.restaurant_runner_issue_reports USING btree (restaurant_id, resolved_at, created_at DESC);


--
-- Name: idx_runner_offline_events_conflicts; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_offline_events_conflicts ON public.restaurant_runner_offline_events USING btree (restaurant_id, result, received_at DESC);


--
-- Name: idx_runner_offline_events_device; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_offline_events_device ON public.restaurant_runner_offline_events USING btree (device_id, sequence);


--
-- Name: idx_runner_offline_events_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_offline_events_restaurant ON public.restaurant_runner_offline_events USING btree (restaurant_id, received_at DESC);


--
-- Name: idx_runner_offline_events_task; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_offline_events_task ON public.restaurant_runner_offline_events USING btree (task_id, received_at DESC);


--
-- Name: idx_runner_offline_resolutions_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_offline_resolutions_restaurant ON public.restaurant_runner_offline_conflict_resolutions USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_runner_presence_online; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_presence_online ON public.restaurant_runner_presence USING btree (restaurant_id, is_online, last_seen_at DESC);


--
-- Name: idx_runner_proofs_dispute_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_proofs_dispute_open ON public.restaurant_runner_proofs USING btree (restaurant_id, dispute_state, created_at DESC);


--
-- Name: idx_runner_settlement_events_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_settlement_events_restaurant ON public.restaurant_runner_settlement_events USING btree (restaurant_id, created_at DESC);


--
-- Name: idx_runner_settlement_events_settlement; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_runner_settlement_events_settlement ON public.restaurant_runner_settlement_events USING btree (settlement_id, created_at);


--
-- Name: idx_satisfaction_surveys_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_satisfaction_surveys_agent ON public.satisfaction_surveys USING btree (agent_id);


--
-- Name: idx_satisfaction_surveys_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_satisfaction_surveys_business ON public.satisfaction_surveys USING btree (business_id);


--
-- Name: idx_satisfaction_surveys_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_satisfaction_surveys_conversation ON public.satisfaction_surveys USING btree (conversation_id);


--
-- Name: idx_satisfaction_surveys_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_satisfaction_surveys_customer ON public.satisfaction_surveys USING btree (customer_id);


--
-- Name: idx_satisfaction_surveys_rating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_satisfaction_surveys_rating ON public.satisfaction_surveys USING btree (rating);


--
-- Name: idx_satisfaction_surveys_responded; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_satisfaction_surveys_responded ON public.satisfaction_surveys USING btree (responded_at DESC);


--
-- Name: idx_saved_helpers_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_saved_helpers_user ON public.saved_helpers USING btree (user_id);


--
-- Name: idx_saved_search_alerts_search; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_saved_search_alerts_search ON public.saved_search_alerts USING btree (saved_search_id);


--
-- Name: idx_saved_searches_notify; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_saved_searches_notify ON public.saved_searches USING btree (notify) WHERE (notify = true);


--
-- Name: idx_saved_searches_search_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_saved_searches_search_type ON public.saved_searches USING btree (search_type) WHERE (notify = true);


--
-- Name: idx_saved_searches_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_saved_searches_user_id ON public.saved_searches USING btree (user_id);


--
-- Name: idx_scan_events_delivery; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_scan_events_delivery ON public.delivery_scan_events USING btree (delivery_job_id, scanned_at DESC);


--
-- Name: idx_sched_menu_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sched_menu_due ON public.restaurant_scheduled_menu_changes USING btree (effective_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_sched_msgs_client_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_sched_msgs_client_id ON public.scheduled_messages USING btree (client_message_id);


--
-- Name: idx_sched_msgs_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sched_msgs_conversation ON public.scheduled_messages USING btree (conversation_id, scheduled_for DESC);


--
-- Name: idx_sched_msgs_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sched_msgs_due ON public.scheduled_messages USING btree (scheduled_for) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_scheduled_deliveries_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_scheduled_deliveries_date ON public.restaurant_scheduled_report_deliveries USING btree (business_date DESC);


--
-- Name: idx_scheduled_report_recipient_deliveries; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_scheduled_report_recipient_deliveries ON public.restaurant_scheduled_report_recipient_deliveries USING btree (delivery_id, status);


--
-- Name: idx_scheduled_reports_brand; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_scheduled_reports_brand ON public.restaurant_scheduled_reports USING btree (brand_id, enabled);


--
-- Name: idx_scheduled_reports_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_scheduled_reports_restaurant ON public.restaurant_scheduled_reports USING btree (restaurant_id, enabled);


--
-- Name: idx_service_cancellation_policy_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_cancellation_policy_service_id ON public.service_cancellation_policy USING btree (service_id);


--
-- Name: idx_service_no_show_policy_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_no_show_policy_service_id ON public.service_no_show_policy USING btree (service_id);


--
-- Name: idx_service_price_calculations_appointment_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_calculations_appointment_id ON public.service_price_calculations USING btree (appointment_id);


--
-- Name: idx_service_price_calculations_booking_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_calculations_booking_date ON public.service_price_calculations USING btree (booking_date);


--
-- Name: idx_service_price_calculations_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_calculations_created_at ON public.service_price_calculations USING btree (created_at DESC);


--
-- Name: idx_service_price_calculations_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_calculations_customer_id ON public.service_price_calculations USING btree (customer_id);


--
-- Name: idx_service_price_calculations_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_calculations_service_id ON public.service_price_calculations USING btree (service_id);


--
-- Name: idx_service_price_constraints_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_constraints_service_id ON public.service_price_constraints USING btree (service_id);


--
-- Name: idx_service_price_customer_segment_rules_rule_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_customer_segment_rules_rule_id ON public.service_price_customer_segment_rules USING btree (rule_id);


--
-- Name: idx_service_price_demand_rules_rule_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_demand_rules_rule_id ON public.service_price_demand_rules USING btree (rule_id);


--
-- Name: idx_service_price_rule_changes_changed_by_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_rule_changes_changed_by_id ON public.service_price_rule_changes USING btree (changed_by_id);


--
-- Name: idx_service_price_rule_changes_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_rule_changes_created_at ON public.service_price_rule_changes USING btree (created_at DESC);


--
-- Name: idx_service_price_rule_changes_rule_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_rule_changes_rule_id ON public.service_price_rule_changes USING btree (rule_id);


--
-- Name: idx_service_price_rules_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_rules_business_id ON public.service_price_rules USING btree (business_id);


--
-- Name: idx_service_price_rules_is_enabled; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_rules_is_enabled ON public.service_price_rules USING btree (is_enabled);


--
-- Name: idx_service_price_rules_priority; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_rules_priority ON public.service_price_rules USING btree (priority);


--
-- Name: idx_service_price_rules_rule_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_rules_rule_type ON public.service_price_rules USING btree (rule_type);


--
-- Name: idx_service_price_rules_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_rules_service_id ON public.service_price_rules USING btree (service_id);


--
-- Name: idx_service_price_seasonal_rules_date_range; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_seasonal_rules_date_range ON public.service_price_seasonal_rules USING btree (start_date, end_date);


--
-- Name: idx_service_price_seasonal_rules_rule_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_seasonal_rules_rule_id ON public.service_price_seasonal_rules USING btree (rule_id);


--
-- Name: idx_service_price_time_rules_day_of_week; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_time_rules_day_of_week ON public.service_price_time_rules USING btree (day_of_week);


--
-- Name: idx_service_price_time_rules_rule_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_time_rules_rule_id ON public.service_price_time_rules USING btree (rule_id);


--
-- Name: idx_service_price_volume_rules_rule_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_price_volume_rules_rule_id ON public.service_price_volume_rules USING btree (rule_id);


--
-- Name: idx_service_pricing_analytics_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_pricing_analytics_business_id ON public.service_pricing_analytics USING btree (business_id);


--
-- Name: idx_service_pricing_analytics_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_pricing_analytics_date ON public.service_pricing_analytics USING btree (date DESC);


--
-- Name: idx_service_pricing_analytics_service_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_pricing_analytics_service_id ON public.service_pricing_analytics USING btree (service_id);


--
-- Name: idx_service_tier_analytics; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_service_tier_analytics ON public.consulting_sessions USING btree (service_tier);


--
-- Name: idx_session_device_context_bidx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_session_device_context_bidx ON public.session_device_context_private USING btree (device_index_key_id, device_bidx) WHERE (device_bidx IS NOT NULL);


--
-- Name: idx_sessions_absolute_expires_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sessions_absolute_expires_at ON public.sessions USING btree (absolute_expires_at) WHERE (absolute_expires_at IS NOT NULL);


--
-- Name: idx_sessions_access_token_hash; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sessions_access_token_hash ON public.sessions USING btree (access_token_hash) WHERE (access_token_hash IS NOT NULL);


--
-- Name: idx_sessions_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sessions_business_id ON public.sessions USING btree (business_id);


--
-- Name: idx_sessions_expires_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sessions_expires_at ON public.sessions USING btree (expires_at) WHERE (expires_at IS NOT NULL);


--
-- Name: idx_sessions_parent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sessions_parent ON public.sessions USING btree (parent_session_id);


--
-- Name: idx_sessions_refresh_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sessions_refresh_token ON public.sessions USING btree (refresh_token);


--
-- Name: idx_sessions_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sessions_token ON public.sessions USING btree (refresh_token);


--
-- Name: idx_sessions_user_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sessions_user_active ON public.sessions USING btree (user_id, last_used_at DESC) WHERE ((is_valid = true) AND (is_revoked = false));


--
-- Name: idx_sessions_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sessions_user_id ON public.sessions USING btree (user_id);


--
-- Name: idx_settlement_statement_docs_business_archive; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_settlement_statement_docs_business_archive ON public.settlement_statement_documents USING btree (scope_business_id, currency_code, period_to DESC) WHERE ((product)::text = 'business'::text);


--
-- Name: idx_settlement_statement_docs_helper_archive; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_settlement_statement_docs_helper_archive ON public.settlement_statement_documents USING btree (scope_helper_user_id, currency_code, period_to DESC) WHERE ((product)::text = 'helper_earnings'::text);


--
-- Name: idx_settlement_statement_docs_restaurant_archive; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_settlement_statement_docs_restaurant_archive ON public.settlement_statement_documents USING btree (scope_restaurant_id, currency_code, period_to DESC) WHERE ((product)::text = 'restaurant_settlement'::text);


--
-- Name: idx_shared_cart_views_shared_cart; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shared_cart_views_shared_cart ON public.shared_cart_views USING btree (shared_cart_id, view_timestamp DESC);


--
-- Name: idx_shared_cart_views_viewed_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shared_cart_views_viewed_by ON public.shared_cart_views USING btree (viewed_by_id);


--
-- Name: idx_shared_carts_cart_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shared_carts_cart_id ON public.shared_carts USING btree (cart_id);


--
-- Name: idx_shared_carts_customer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shared_carts_customer_id ON public.shared_carts USING btree (customer_id);


--
-- Name: idx_shared_carts_shared_by; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shared_carts_shared_by ON public.shared_carts USING btree (shared_by);


--
-- Name: idx_shared_carts_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shared_carts_token ON public.shared_carts USING btree (share_token);


--
-- Name: idx_shift_acks_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_acks_user ON public.business_staff_shift_acknowledgements USING btree (user_id, acknowledged_at DESC);


--
-- Name: idx_shift_ledger_disputes_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_ledger_disputes_business ON public.restaurant_shift_ledger_disputes USING btree (business_id, status, created_at DESC);


--
-- Name: idx_shift_ledger_disputes_employee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_ledger_disputes_employee ON public.restaurant_shift_ledger_disputes USING btree (business_id, employee_user_id, created_at DESC);


--
-- Name: idx_shift_ledger_employee; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_ledger_employee ON public.restaurant_shift_ledger_events USING btree (business_id, employee_user_id, id DESC);


--
-- Name: idx_shift_ledger_entry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_ledger_entry ON public.restaurant_shift_ledger_events USING btree (business_id, time_entry_id, id DESC);


--
-- Name: idx_shift_ledger_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_ledger_location ON public.restaurant_shift_ledger_events USING btree (business_id, location_id, id DESC);


--
-- Name: idx_shift_templates_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_templates_agent ON public.shift_templates USING btree (agent_id);


--
-- Name: idx_shift_templates_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_templates_business ON public.shift_templates USING btree (business_id);


--
-- Name: idx_shift_versions_business_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_versions_business_date ON public.business_staff_shift_versions USING btree (business_id, shift_date);


--
-- Name: idx_shift_versions_shift; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shift_versions_shift ON public.business_staff_shift_versions USING btree (shift_id, version_number DESC);


--
-- Name: idx_shipment_docs_shipment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shipment_docs_shipment ON public.shipment_documents USING btree (shipment_id);


--
-- Name: idx_shipment_milestones_shipment; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shipment_milestones_shipment ON public.shipment_milestones USING btree (shipment_id);


--
-- Name: idx_shipments_lane; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shipments_lane ON public.shipment_records USING btree (lane_id);


--
-- Name: idx_shipments_po; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shipments_po ON public.shipment_records USING btree (purchase_order_id);


--
-- Name: idx_shipments_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shipments_status ON public.shipment_records USING btree (status);


--
-- Name: idx_shipments_tracking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shipments_tracking ON public.shipment_records USING btree (tracking_number);


--
-- Name: idx_shopping_carts_helper_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shopping_carts_helper_id ON public.shopping_carts USING btree (helper_id);


--
-- Name: idx_shopping_carts_helper_template; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shopping_carts_helper_template ON public.shopping_carts USING btree (helper_id) WHERE (is_template = true);


--
-- Name: idx_shopping_carts_job_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shopping_carts_job_id ON public.shopping_carts USING btree (job_id);


--
-- Name: idx_shopping_carts_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_shopping_carts_status ON public.shopping_carts USING btree (status);


--
-- Name: idx_sinking_funds_user_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sinking_funds_user_target ON public.sinking_funds USING btree (user_id, target_date);


--
-- Name: idx_site_visits_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_site_visits_country ON public.site_visits USING btree (country_code, visited_at DESC);


--
-- Name: idx_site_visits_path; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_site_visits_path ON public.site_visits USING btree (path, visited_at DESC);


--
-- Name: idx_site_visits_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_site_visits_user ON public.site_visits USING btree (user_id, visited_at DESC) WHERE (user_id IS NOT NULL);


--
-- Name: idx_site_visits_visited_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_site_visits_visited_at ON public.site_visits USING btree (visited_at DESC);


--
-- Name: idx_skill_badges_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_skill_badges_category ON public.skill_badges USING btree (category);


--
-- Name: idx_skill_badges_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_skill_badges_user ON public.skill_badges USING btree (user_id);


--
-- Name: idx_skills_lookup_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_skills_lookup_category ON public.skills_lookup USING btree (category);


--
-- Name: idx_skills_lookup_search; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_skills_lookup_search ON public.skills_lookup USING gin (to_tsvector('english'::regconfig, (name)::text));


--
-- Name: idx_sms_logs_sent_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sms_logs_sent_at ON public.sms_logs USING btree (sent_at DESC);


--
-- Name: idx_sms_logs_user_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sms_logs_user_date ON public.sms_logs USING btree (user_id, sent_at DESC);


--
-- Name: idx_sms_logs_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sms_logs_user_id ON public.sms_logs USING btree (user_id);


--
-- Name: idx_sms_opt_in_tokens_expires; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sms_opt_in_tokens_expires ON public.sms_opt_in_tokens USING btree (expires_at);


--
-- Name: idx_sms_opt_in_tokens_phone; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sms_opt_in_tokens_phone ON public.sms_opt_in_tokens USING btree (phone_number);


--
-- Name: idx_sms_opt_in_tokens_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sms_opt_in_tokens_user ON public.sms_opt_in_tokens USING btree (user_id);


--
-- Name: idx_sms_opt_outs_created_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sms_opt_outs_created_at ON public.sms_opt_outs USING btree (created_at DESC);


--
-- Name: idx_sop_acknowledgements_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sop_acknowledgements_restaurant ON public.restaurant_sop_acknowledgements USING btree (restaurant_id, sop_id);


--
-- Name: idx_sop_acknowledgements_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sop_acknowledgements_user ON public.restaurant_sop_acknowledgements USING btree (user_id, sop_id);


--
-- Name: idx_sourcing_requests_lane; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sourcing_requests_lane ON public.sourcing_requests USING btree (lane_id);


--
-- Name: idx_sourcing_requests_ref; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sourcing_requests_ref ON public.sourcing_requests USING btree (reference);


--
-- Name: idx_sourcing_requests_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sourcing_requests_status ON public.sourcing_requests USING btree (status);


--
-- Name: idx_sourcing_requests_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sourcing_requests_user ON public.sourcing_requests USING btree (user_id);


--
-- Name: idx_staff_documents_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_documents_expiry ON public.restaurant_staff_documents USING btree (restaurant_id, expires_on) WHERE (expires_on IS NOT NULL);


--
-- Name: idx_staff_documents_restaurant_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_documents_restaurant_user ON public.restaurant_staff_documents USING btree (restaurant_id, user_id);


--
-- Name: idx_staff_offboarding_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_offboarding_business ON public.staff_offboarding_records USING btree (business_id, removed_at DESC);


--
-- Name: idx_staff_offboarding_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_offboarding_user ON public.staff_offboarding_records USING btree (user_id) WHERE (user_id IS NOT NULL);


--
-- Name: idx_staff_offline_devices_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_offline_devices_user ON public.business_staff_offline_devices USING btree (business_id, user_id, revoked_at);


--
-- Name: idx_staff_offline_punches_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_offline_punches_business ON public.business_staff_offline_punch_events USING btree (business_id, received_at DESC);


--
-- Name: idx_staff_offline_punches_conflicts; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_offline_punches_conflicts ON public.business_staff_offline_punch_events USING btree (business_id, result, client_ts DESC);


--
-- Name: idx_staff_offline_punches_device; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_offline_punches_device ON public.business_staff_offline_punch_events USING btree (device_id, sequence);


--
-- Name: idx_staff_offline_punches_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_offline_punches_user ON public.business_staff_offline_punch_events USING btree (business_id, user_id, received_at DESC);


--
-- Name: idx_staff_offline_resolutions_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_offline_resolutions_business ON public.business_staff_offline_punch_resolutions USING btree (business_id, created_at DESC);


--
-- Name: idx_staff_performance_metrics_business_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_performance_metrics_business_id ON public.staff_performance_metrics USING btree (business_id);


--
-- Name: idx_staff_performance_metrics_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_performance_metrics_date ON public.staff_performance_metrics USING btree (date DESC);


--
-- Name: idx_staff_performance_metrics_staff_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_performance_metrics_staff_id ON public.staff_performance_metrics USING btree (staff_id);


--
-- Name: idx_staff_shifts_store_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_staff_shifts_store_date ON public.business_staff_shifts USING btree (location_id, shift_date);


--
-- Name: idx_statement_entry_annotations_entry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_statement_entry_annotations_entry ON public.statement_entry_annotations USING btree (product, document_id, entry_id, created_at DESC);


--
-- Name: idx_statement_reports_document_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_statement_reports_document_user ON public.statement_reports USING btree (document_id, user_id, created_at DESC);


--
-- Name: idx_statement_reports_user_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_statement_reports_user_status ON public.statement_reports USING btree (user_id, status, created_at DESC);


--
-- Name: idx_statement_saved_views_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_statement_saved_views_user ON public.statement_saved_views USING btree (user_id, product, created_at DESC);


--
-- Name: idx_station_claim_codes_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_claim_codes_expiry ON public.credit_station_claim_codes USING btree (expires_at) WHERE ((status)::text = 'issued'::text);


--
-- Name: idx_station_claim_codes_station; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_claim_codes_station ON public.credit_station_claim_codes USING btree (station_id, created_at DESC);


--
-- Name: idx_station_complaints_station; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_complaints_station ON public.credit_station_complaints USING btree (station_id, created_at DESC);


--
-- Name: idx_station_complaints_transaction; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_complaints_transaction ON public.credit_station_complaints USING btree (transaction_id, category) WHERE ((status)::text = 'open'::text);


--
-- Name: idx_station_mystery_checks_station; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_mystery_checks_station ON public.credit_station_mystery_checks USING btree (station_id, created_at DESC);


--
-- Name: idx_station_ratings_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_ratings_customer ON public.credit_station_ratings USING btree (customer_user_id, created_at DESC);


--
-- Name: idx_station_ratings_station; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_ratings_station ON public.credit_station_ratings USING btree (station_id, created_at DESC);


--
-- Name: idx_station_reservations_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_reservations_expiry ON public.credit_station_reservations USING btree (expires_at) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_station_sessions_open; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_sessions_open ON public.credit_station_sessions USING btree (station_id, kind, expires_at) WHERE ((status)::text = 'open'::text);


--
-- Name: idx_station_sessions_station; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_sessions_station ON public.credit_station_sessions USING btree (station_id, created_at DESC);


--
-- Name: idx_station_tx_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_tx_customer ON public.credit_station_transactions USING btree (customer_user_id, created_at DESC);


--
-- Name: idx_station_tx_station; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_station_tx_station ON public.credit_station_transactions USING btree (station_id, created_at DESC);


--
-- Name: idx_stations_owner; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_stations_owner ON public.credit_stations USING btree (owner_user_id);


--
-- Name: idx_stations_status_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_stations_status_country ON public.credit_stations USING btree (status, country_code);


--
-- Name: idx_storage_deletion_queue_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_storage_deletion_queue_due ON public.storage_deletion_queue USING btree (not_before) WHERE (deleted_at IS NULL);


--
-- Name: idx_store_hub_offline_sales_replay; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_store_hub_offline_sales_replay ON public.store_hub_offline_sales USING btree (restaurant_id, location_id, status, created_at);


--
-- Name: idx_store_hubs_device; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_store_hubs_device ON public.store_hubs USING btree (restaurant_id, device_id);


--
-- Name: idx_store_hubs_heartbeat; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_store_hubs_heartbeat ON public.store_hubs USING btree (restaurant_id, status, last_heartbeat_at DESC);


--
-- Name: idx_stripe_chargebacks_open_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_stripe_chargebacks_open_due ON public.stripe_chargebacks USING btree (evidence_due_by) WHERE ((evidence_submitted_at IS NULL) AND (stripe_status = ANY (ARRAY['needs_response'::text, 'warning_needs_response'::text])));


--
-- Name: idx_stripe_chargebacks_payment_intent_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_stripe_chargebacks_payment_intent_id ON public.stripe_chargebacks USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL);


--
-- Name: idx_sub_events_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sub_events_created ON public.subscription_events USING btree (created_at DESC);


--
-- Name: idx_sub_events_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sub_events_type ON public.subscription_events USING btree (event_type);


--
-- Name: idx_sub_events_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_sub_events_user ON public.subscription_events USING btree (user_id);


--
-- Name: idx_subscriptions_credit_renewal; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_subscriptions_credit_renewal ON public.subscriptions USING btree (current_period_end) WHERE ((status = 'active'::public.subscription_status) AND (payment_method = 'oxsteed_credit'::text));


--
-- Name: idx_subscriptions_period; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_subscriptions_period ON public.subscriptions USING btree (current_period_end) WHERE (status = 'active'::public.subscription_status);


--
-- Name: idx_subscriptions_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_subscriptions_status ON public.subscriptions USING btree (status);


--
-- Name: idx_subscriptions_stripe; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_subscriptions_stripe ON public.subscriptions USING btree (stripe_subscription_id);


--
-- Name: idx_subscriptions_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_subscriptions_user ON public.subscriptions USING btree (user_id);


--
-- Name: idx_supplier_products_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_products_active ON public.supplier_products USING btree (is_active, is_approved);


--
-- Name: idx_supplier_products_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_products_category ON public.supplier_products USING btree (category);


--
-- Name: idx_supplier_products_sku; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_products_sku ON public.supplier_products USING btree (internal_sku);


--
-- Name: idx_supplier_products_supplier; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_products_supplier ON public.supplier_products USING btree (supplier_id);


--
-- Name: idx_supplier_profiles_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_profiles_active ON public.supplier_profiles USING btree (is_active);


--
-- Name: idx_supplier_profiles_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_profiles_country ON public.supplier_profiles USING btree (country);


--
-- Name: idx_supplier_profiles_trust; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_profiles_trust ON public.supplier_profiles USING btree (internal_trust_rating);


--
-- Name: idx_supplier_quotes_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_quotes_request ON public.supplier_quotes USING btree (sourcing_request_id);


--
-- Name: idx_supplier_quotes_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_quotes_status ON public.supplier_quotes USING btree (status);


--
-- Name: idx_supplier_quotes_supplier; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_supplier_quotes_supplier ON public.supplier_quotes USING btree (supplier_id);


--
-- Name: idx_support_agent_hiring_profiles_accepting; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_agent_hiring_profiles_accepting ON public.support_agent_hiring_profiles USING btree (is_accepting_applications);


--
-- Name: idx_support_agents_available; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_agents_available ON public.support_agents USING btree (is_available);


--
-- Name: idx_support_agents_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_agents_business ON public.support_agents USING btree (business_id);


--
-- Name: idx_support_agents_employer_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_agents_employer_id ON public.support_agents USING btree (employer_id);


--
-- Name: idx_support_agents_employer_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_support_agents_employer_user ON public.support_agents USING btree (employer_id, user_id);


--
-- Name: idx_support_agents_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_agents_status ON public.support_agents USING btree (status);


--
-- Name: idx_support_agents_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_agents_user ON public.support_agents USING btree (user_id);


--
-- Name: idx_support_ai_draft_scoped_body_cache; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_ai_draft_scoped_body_cache ON public.support_ai_reply_drafts USING btree (business_id, conversation_id, language, source_content_index_generation, source_content_blind_index, created_at DESC) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_support_ai_reply_drafts_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_ai_reply_drafts_business ON public.support_ai_reply_drafts USING btree (business_id, status, created_at DESC);


--
-- Name: idx_support_ai_reply_drafts_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_ai_reply_drafts_conversation ON public.support_ai_reply_drafts USING btree (conversation_id, status, created_at DESC);


--
-- Name: idx_support_channel_deliveries_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_channel_deliveries_conversation ON public.support_channel_deliveries USING btree (conversation_id, created_at DESC);


--
-- Name: idx_support_channel_deliveries_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_channel_deliveries_status ON public.support_channel_deliveries USING btree (status, updated_at DESC) WHERE ((status)::text = ANY ((ARRAY['sending'::character varying, 'failed'::character varying, 'not_configured'::character varying])::text[]));


--
-- Name: idx_support_channel_events_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_channel_events_conversation ON public.support_channel_events USING btree (conversation_id, received_at DESC);


--
-- Name: idx_support_channel_events_thread; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_channel_events_thread ON public.support_channel_events USING btree (business_id, channel, external_thread_id, received_at DESC);


--
-- Name: idx_support_chat_actions_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_chat_actions_user_created ON public.support_chat_actions USING btree (user_id, created_at DESC);


--
-- Name: idx_support_chat_replies_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_chat_replies_created ON public.support_chat_replies USING btree (created_at DESC);


--
-- Name: idx_support_chat_replies_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_chat_replies_user ON public.support_chat_replies USING btree (user_id, created_at DESC) WHERE (user_id IS NOT NULL);


--
-- Name: idx_support_conversation_email_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_support_conversation_email_request ON public.support_conversation_messages USING btree (email_request_id) WHERE (email_request_id IS NOT NULL);


--
-- Name: idx_support_conversation_messages_channel; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_messages_channel ON public.support_conversation_messages USING btree (conversation_id, channel, created_at DESC);


--
-- Name: idx_support_conversation_messages_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_messages_conversation ON public.support_conversation_messages USING btree (conversation_id);


--
-- Name: idx_support_conversation_messages_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_messages_created ON public.support_conversation_messages USING btree (created_at DESC);


--
-- Name: idx_support_conversation_messages_edited; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_messages_edited ON public.support_conversation_messages USING btree (edited_at DESC) WHERE (edited_at IS NOT NULL);


--
-- Name: idx_support_conversation_messages_retention; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_messages_retention ON public.support_conversation_messages USING btree (expires_at) WHERE (redacted_at IS NULL);


--
-- Name: idx_support_conversation_messages_sender; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_messages_sender ON public.support_conversation_messages USING btree (sender_id);


--
-- Name: idx_support_conversation_messages_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_messages_type ON public.support_conversation_messages USING btree (message_type);


--
-- Name: idx_support_conversation_reviews_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_reviews_customer ON public.support_conversation_reviews USING btree (customer_id) WHERE (customer_id IS NOT NULL);


--
-- Name: idx_support_conversation_reviews_guest_email; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_reviews_guest_email ON public.support_conversation_reviews USING btree (guest_email) WHERE (guest_email IS NOT NULL);


--
-- Name: idx_support_conversation_reviews_nps; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversation_reviews_nps ON public.support_conversation_reviews USING btree (created_at DESC) WHERE (nps_score IS NOT NULL);


--
-- Name: idx_support_conversations_access_request; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_access_request ON public.support_conversations USING btree (access_request_id) WHERE (access_request_id IS NOT NULL);


--
-- Name: idx_support_conversations_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_agent ON public.support_conversations USING btree (agent_id);


--
-- Name: idx_support_conversations_area; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_area ON public.support_conversations USING btree (area);


--
-- Name: idx_support_conversations_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_business ON public.support_conversations USING btree (business_id);


--
-- Name: idx_support_conversations_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_created ON public.support_conversations USING btree (created_at DESC);


--
-- Name: idx_support_conversations_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_customer ON public.support_conversations USING btree (customer_id);


--
-- Name: idx_support_conversations_external_thread; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_support_conversations_external_thread ON public.support_conversations USING btree (business_id, channel, external_thread_id) WHERE (external_thread_id IS NOT NULL);


--
-- Name: idx_support_conversations_franchise_application; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_franchise_application ON public.support_conversations USING btree (franchise_application_id, created_at DESC);


--
-- Name: idx_support_conversations_franchise_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_franchise_location ON public.support_conversations USING btree (franchise_location_id, created_at DESC);


--
-- Name: idx_support_conversations_guest_token; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_guest_token ON public.support_conversations USING btree (guest_access_token_hash) WHERE (guest_access_token_hash IS NOT NULL);


--
-- Name: idx_support_conversations_last_message; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_last_message ON public.support_conversations USING btree (last_message_at DESC);


--
-- Name: idx_support_conversations_merged_into; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_merged_into ON public.support_conversations USING btree (merged_into_conversation_id) WHERE (merged_into_conversation_id IS NOT NULL);


--
-- Name: idx_support_conversations_priority; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_priority ON public.support_conversations USING btree (priority);


--
-- Name: idx_support_conversations_resolution_reason; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_resolution_reason ON public.support_conversations USING btree (business_id, resolution_reason_code, resolved_at) WHERE (resolution_reason_code IS NOT NULL);


--
-- Name: idx_support_conversations_resolved; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_resolved ON public.support_conversations USING btree (resolved_at DESC);


--
-- Name: idx_support_conversations_sla_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_sla_due ON public.support_conversations USING btree (sla_due_at) WHERE ((sla_due_at IS NOT NULL) AND (sla_escalated_at IS NULL) AND ((status)::text = 'open'::text) AND (agent_id IS NULL));


--
-- Name: idx_support_conversations_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_conversations_status ON public.support_conversations USING btree (status);


--
-- Name: idx_support_email_outbox_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_email_outbox_due ON public.support_email_outbox USING btree (next_attempt_at, created_at) WHERE ((status)::text = ANY ((ARRAY['pending'::character varying, 'sending'::character varying])::text[]));


--
-- Name: idx_support_email_outbox_lease; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_email_outbox_lease ON public.support_email_outbox USING btree (id, lease_token) WHERE ((status)::text = 'sending'::text);


--
-- Name: idx_support_employers_kind; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_employers_kind ON public.support_employers USING btree (kind);


--
-- Name: idx_support_employers_unique_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_support_employers_unique_business ON public.support_employers USING btree (business_id) WHERE ((kind)::text = 'business'::text);


--
-- Name: idx_support_employers_unique_helper; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_support_employers_unique_helper ON public.support_employers USING btree (helper_user_id) WHERE ((kind)::text = 'helper'::text);


--
-- Name: idx_support_employers_unique_platform; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_support_employers_unique_platform ON public.support_employers USING btree (kind) WHERE ((kind)::text = 'platform'::text);


--
-- Name: idx_support_follow_up_reminders_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_follow_up_reminders_conversation ON public.support_follow_up_reminders USING btree (conversation_id, status, due_at);


--
-- Name: idx_support_follow_up_reminders_due; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_follow_up_reminders_due ON public.support_follow_up_reminders USING btree (status, due_at);


--
-- Name: idx_support_follow_up_reminders_due_unnotified; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_follow_up_reminders_due_unnotified ON public.support_follow_up_reminders USING btree (due_at, notified_at) WHERE ((status)::text = 'pending'::text);


--
-- Name: idx_support_guest_verifications_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_guest_verifications_lookup ON public.support_guest_verifications USING btree (conversation_id, email, created_at DESC);


--
-- Name: idx_support_lifecycle_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_lifecycle_conversation ON public.support_conversation_lifecycle_events USING btree (conversation_id, changed_at DESC, id DESC);


--
-- Name: idx_support_live_waiting; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_live_waiting ON public.support_conversations USING btree (live_wait_started_at) WHERE ((live_wait_started_at IS NOT NULL) AND (agent_id IS NULL));


--
-- Name: idx_support_message_redactions; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_message_redactions ON public.support_conversation_messages USING btree (redacted_at) WHERE (redacted_at IS NOT NULL);


--
-- Name: idx_support_qa_review_history_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_qa_review_history_conversation ON public.support_conversation_qa_review_history USING btree (conversation_id, created_at DESC);


--
-- Name: idx_support_qa_reviews_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_qa_reviews_conversation ON public.support_conversation_qa_reviews USING btree (conversation_id);


--
-- Name: idx_support_qa_reviews_reviewer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_qa_reviews_reviewer ON public.support_conversation_qa_reviews USING btree (reviewer_id, updated_at DESC);


--
-- Name: idx_support_queue_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_queue_agent ON public.support_queue USING btree (routed_to_agent_id);


--
-- Name: idx_support_queue_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_queue_business ON public.support_queue USING btree (business_id);


--
-- Name: idx_support_queue_conversation; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_queue_conversation ON public.support_queue USING btree (conversation_id);


--
-- Name: idx_support_queue_priority; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_queue_priority ON public.support_queue USING btree (priority);


--
-- Name: idx_support_queue_queued; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_queue_queued ON public.support_queue USING btree (queued_at DESC);


--
-- Name: idx_support_queue_skills; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_queue_skills ON public.support_queue USING gin (required_skills);


--
-- Name: idx_support_queue_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_queue_status ON public.support_queue USING btree (status);


--
-- Name: idx_support_shift_definitions_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_shift_definitions_business ON public.support_shift_definitions USING btree (business_id, is_active, start_time);


--
-- Name: idx_support_sla_targets_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_sla_targets_business ON public.support_sla_targets USING btree (business_id);


--
-- Name: idx_support_teams_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_teams_business ON public.support_teams USING btree (business_id);


--
-- Name: idx_support_teams_manager; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_support_teams_manager ON public.support_teams USING btree (manager_id);


--
-- Name: idx_team_daily_performance_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_daily_performance_business ON public.team_daily_performance USING btree (business_id);


--
-- Name: idx_team_daily_performance_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_daily_performance_date ON public.team_daily_performance USING btree (performance_date DESC);


--
-- Name: idx_team_daily_performance_team; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_daily_performance_team ON public.team_daily_performance USING btree (team_id);


--
-- Name: idx_team_members_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_members_active ON public.team_members USING btree (is_active);


--
-- Name: idx_team_members_agent; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_members_agent ON public.team_members USING btree (agent_id);


--
-- Name: idx_team_members_team; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_members_team ON public.team_members USING btree (team_id);


--
-- Name: idx_team_notes_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_notes_business ON public.team_notes USING btree (business_id, created_at DESC);


--
-- Name: idx_team_notes_customer; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_notes_customer ON public.team_notes USING btree (customer_user_id) WHERE (customer_user_id IS NOT NULL);


--
-- Name: idx_team_notes_job; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_notes_job ON public.team_notes USING btree (job_id) WHERE (job_id IS NOT NULL);


--
-- Name: idx_team_permissions_group; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_permissions_group ON public.team_permissions USING btree (group_key);


--
-- Name: idx_team_skills_skill; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_skills_skill ON public.team_skills USING btree (skill_name);


--
-- Name: idx_team_skills_team; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_team_skills_team ON public.team_skills USING btree (team_id);


--
-- Name: idx_temp_logs_breach; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_temp_logs_breach ON public.restaurant_temperature_logs USING btree (restaurant_id, breach, recorded_at DESC) WHERE breach;


--
-- Name: idx_temp_logs_restaurant_day; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_temp_logs_restaurant_day ON public.restaurant_temperature_logs USING btree (restaurant_id, business_date DESC);


--
-- Name: idx_template_access_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_template_access_expiry ON public.template_access USING btree (expiry_date) WHERE (((status)::text = 'active'::text) AND (expiry_date IS NOT NULL));


--
-- Name: idx_template_access_slug; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_template_access_slug ON public.template_access USING btree (template_slug);


--
-- Name: idx_template_access_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_template_access_user_id ON public.template_access USING btree (user_id);


--
-- Name: idx_template_access_user_slug_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_template_access_user_slug_status ON public.template_access USING btree (user_id, template_slug, status);


--
-- Name: idx_terms_booking; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_terms_booking ON public.tool_rental_terms_acceptance USING btree (booking_id);


--
-- Name: idx_terms_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_terms_user ON public.tool_rental_terms_acceptance USING btree (user_id);


--
-- Name: idx_test_runs_integration; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_test_runs_integration ON public.business_integration_test_runs USING btree (integration_id, created_at DESC);


--
-- Name: idx_time_entries_store_date; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_time_entries_store_date ON public.business_time_entries USING btree (location_id, entry_date);


--
-- Name: idx_tool_avg_rating; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_avg_rating ON public.tool_rentals USING btree (avg_rating DESC);


--
-- Name: idx_tool_bookings_renter_ack; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_bookings_renter_ack ON public.tool_rentals_bookings USING btree (renter_acknowledged_at) WHERE (renter_acknowledged_at IS NOT NULL);


--
-- Name: idx_tool_rental_invoices_payment_method; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_rental_invoices_payment_method ON public.tool_rental_invoices USING btree (owner_payment_method_id) WHERE (owner_payment_method_id IS NOT NULL);


--
-- Name: idx_tool_rentals_avail; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_rentals_avail ON public.tool_rentals USING btree (is_available) WHERE (is_available = true);


--
-- Name: idx_tool_rentals_capacity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_rentals_capacity ON public.tool_rentals USING btree (capacity_value);


--
-- Name: idx_tool_rentals_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_rentals_category ON public.tool_rentals USING btree (category);


--
-- Name: idx_tool_rentals_location; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_rentals_location ON public.tool_rentals USING btree (location_lat, location_lng);


--
-- Name: idx_tool_rentals_owner_attested; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_rentals_owner_attested ON public.tool_rentals USING btree (owner_attested_at) WHERE (owner_attested_at IS NOT NULL);


--
-- Name: idx_tool_rentals_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_rentals_user ON public.tool_rentals USING btree (user_id);


--
-- Name: idx_tool_rentals_weight; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_rentals_weight ON public.tool_rentals USING btree (weight_kg);


--
-- Name: idx_tool_reviews_tool_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_reviews_tool_id ON public.tool_reviews USING btree (tool_id);


--
-- Name: idx_tool_reviews_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_reviews_user_id ON public.tool_reviews USING btree (user_id);


--
-- Name: idx_tool_views; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tool_views ON public.tool_rentals USING btree (views_count DESC);


--
-- Name: idx_tracking_assignments_device; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tracking_assignments_device ON public.delivery_tracking_assignments USING btree (device_id, status);


--
-- Name: idx_tracking_devices_driver; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tracking_devices_driver ON public.delivery_tracking_devices USING btree (driver_user_id) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_tracking_devices_vehicle; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tracking_devices_vehicle ON public.delivery_tracking_devices USING btree (vehicle_id) WHERE ((status)::text = 'active'::text);


--
-- Name: idx_tracking_events_delivery; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tracking_events_delivery ON public.delivery_tracking_events USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_tracking_events_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tracking_events_type ON public.delivery_tracking_events USING btree (event_type, created_at DESC);


--
-- Name: idx_tracking_links_delivery; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tracking_links_delivery ON public.delivery_tracking_links USING btree (delivery_job_id, created_at DESC);


--
-- Name: idx_tracking_links_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_tracking_links_expiry ON public.delivery_tracking_links USING btree (expires_at) WHERE (revoked_at IS NULL);


--
-- Name: idx_trade_rules_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_trade_rules_category ON public.trade_rules USING btree (category);


--
-- Name: idx_trade_rules_country; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_trade_rules_country ON public.trade_rules USING btree (country_code);


--
-- Name: idx_trade_rules_lane; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_trade_rules_lane ON public.trade_rules USING btree (lane_id);


--
-- Name: idx_trades_diagnostic_requests_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_trades_diagnostic_requests_business ON public.trades_diagnostic_requests USING btree (business_id, status, workflow_stage, created_at DESC);


--
-- Name: idx_trades_diagnostic_requests_follow_up; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_trades_diagnostic_requests_follow_up ON public.trades_diagnostic_requests USING btree (business_id, follow_up_due_at) WHERE (follow_up_due_at IS NOT NULL);


--
-- Name: idx_trades_service_recommendations_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_trades_service_recommendations_business ON public.trades_service_recommendations USING btree (business_id, status, priority, created_at DESC);


--
-- Name: idx_trades_trust_records_business; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_trades_trust_records_business ON public.trades_trust_records USING btree (business_id, status, expires_on);


--
-- Name: idx_training_auto_assign_rules_restaurant; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_training_auto_assign_rules_restaurant ON public.restaurant_training_auto_assign_rules USING btree (restaurant_id, is_active);


--
-- Name: idx_translation_jobs_requester_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_translation_jobs_requester_created ON public.translation_jobs USING btree (requester_user_id, created_at DESC);


--
-- Name: idx_translation_jobs_status_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_translation_jobs_status_created ON public.translation_jobs USING btree (status, created_at);


--
-- Name: idx_translation_requests_cache_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_translation_requests_cache_key ON public.translation_requests USING btree (cache_key);


--
-- Name: idx_translation_requests_requester_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_translation_requests_requester_created ON public.translation_requests USING btree (requester_user_id, created_at DESC);


--
-- Name: idx_translations_cache_key; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE UNIQUE INDEX idx_translations_cache_key ON public.translations USING btree (cache_key);


--
-- Name: idx_translations_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_translations_lookup ON public.translations USING btree (source_language_code, target_language_code, created_at DESC);


--
-- Name: idx_treasury_accounts_entity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_treasury_accounts_entity ON public.treasury_accounts USING btree (entity_id);


--
-- Name: idx_treasury_journal_accounts; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_treasury_journal_accounts ON public.treasury_journal_entries USING btree (debit_account_id, credit_account_id);


--
-- Name: idx_treasury_journal_entity; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_treasury_journal_entity ON public.treasury_journal_entries USING btree (entity_id);


--
-- Name: idx_treasury_journal_period; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_treasury_journal_period ON public.treasury_journal_entries USING btree (period_id);


--
-- Name: idx_treasury_periods_entity_status; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_treasury_periods_entity_status ON public.treasury_periods USING btree (entity_id, status);


--
-- Name: idx_ugc_completed; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ugc_completed ON public.user_guide_completions USING btree (completed_at DESC);


--
-- Name: idx_ugc_guide_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ugc_guide_id ON public.user_guide_completions USING btree (guide_id);


--
-- Name: idx_ugc_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_ugc_user_id ON public.user_guide_completions USING btree (user_id);


--
-- Name: idx_user_action_log_action_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_action_log_action_type ON public.admin_user_action_log USING btree (action_type);


--
-- Name: idx_user_action_log_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_action_log_admin ON public.admin_user_action_log USING btree (admin_id);


--
-- Name: idx_user_action_log_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_action_log_created ON public.admin_user_action_log USING btree (created_at DESC);


--
-- Name: idx_user_action_log_region; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_action_log_region ON public.admin_user_action_log USING btree (region_id);


--
-- Name: idx_user_action_log_target; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_action_log_target ON public.admin_user_action_log USING btree (target_user_id);


--
-- Name: idx_user_action_log_time_admin; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_action_log_time_admin ON public.admin_user_action_log USING btree (created_at DESC, admin_id);


--
-- Name: idx_user_blocks_blocked; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_blocks_blocked ON public.user_blocks USING btree (blocked_id);


--
-- Name: idx_user_blocks_blocker; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_blocks_blocker ON public.user_blocks USING btree (blocker_id);


--
-- Name: idx_user_consents_type_version; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_consents_type_version ON public.user_consents USING btree (consent_type, version);


--
-- Name: idx_user_consents_user_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_consents_user_type ON public.user_consents USING btree (user_id, consent_type, accepted_at DESC);


--
-- Name: idx_user_homes_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_homes_user ON public.user_homes USING btree (user_id);


--
-- Name: idx_user_last_login_ip_private_bidx; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_last_login_ip_private_bidx ON public.user_last_login_ip_private USING btree (ip_index_key_id, ip_bidx) WHERE (ip_bidx IS NOT NULL);


--
-- Name: idx_user_legal_acceptances_accepted_at; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_legal_acceptances_accepted_at ON public.user_legal_acceptances USING btree (accepted_at);


--
-- Name: idx_user_legal_acceptances_document_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_legal_acceptances_document_id ON public.user_legal_acceptances USING btree (document_id);


--
-- Name: idx_user_legal_acceptances_document_type; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_legal_acceptances_document_type ON public.user_legal_acceptances USING btree (document_type);


--
-- Name: idx_user_legal_acceptances_document_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_legal_acceptances_document_user ON public.user_legal_acceptances USING btree (document_type, user_id);


--
-- Name: idx_user_legal_acceptances_latest_document; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_legal_acceptances_latest_document ON public.user_legal_acceptances_latest USING btree (document_id);


--
-- Name: idx_user_legal_acceptances_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_legal_acceptances_user_id ON public.user_legal_acceptances USING btree (user_id);


--
-- Name: idx_user_login_history_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_login_history_created ON public.user_login_history USING btree (created_at DESC);


--
-- Name: idx_user_login_history_user_created; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_login_history_user_created ON public.user_login_history USING btree (user_id, created_at DESC);


--
-- Name: idx_user_login_history_user_success; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_login_history_user_success ON public.user_login_history USING btree (user_id, success, created_at DESC);


--
-- Name: idx_user_passkey_challenges_expiry; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_passkey_challenges_expiry ON public.user_passkey_challenges USING btree (expires_at);


--
-- Name: idx_user_passkey_challenges_lookup; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_passkey_challenges_lookup ON public.user_passkey_challenges USING btree (user_id, purpose, created_at DESC);


--
-- Name: idx_user_passkeys_user_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_passkeys_user_active ON public.user_passkeys USING btree (user_id, created_at DESC) WHERE (revoked_at IS NULL);


--
-- Name: idx_user_reputation_scores_caution_level; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_reputation_scores_caution_level ON public.user_reputation_scores USING btree (caution_level);


--
-- Name: idx_user_reputation_scores_user_id; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_reputation_scores_user_id ON public.user_reputation_scores USING btree (user_id);


--
-- Name: idx_user_restrictions_active; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_restrictions_active ON public.user_restrictions USING btree (user_id, is_active) WHERE (is_active = true);


--
-- Name: idx_user_restrictions_expires; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_restrictions_expires ON public.user_restrictions USING btree (expires_at) WHERE ((is_active = true) AND (expires_at IS NOT NULL));


--
-- Name: idx_user_restrictions_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_restrictions_user ON public.user_restrictions USING btree (user_id);


--
-- Name: idx_user_skills_avail; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_skills_avail ON public.user_skills USING btree (is_available) WHERE (is_available = true);


--
-- Name: idx_user_skills_category; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_skills_category ON public.user_skills USING btree (category);


--
-- Name: idx_user_skills_user; Type: INDEX; Schema: public; Owner: baseline_fixture_owner
--

CREATE INDEX idx_user_skills_user ON public.user_skills USING btree (user_id);


