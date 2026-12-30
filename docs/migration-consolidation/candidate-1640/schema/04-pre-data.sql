--
-- Name: pricing_override_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.pricing_override_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.pricing_override_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: pricing_override_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.pricing_override_log_id_seq OWNED BY public.pricing_override_log.id;


--
-- Name: pricing_overrides; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pricing_overrides (
    id integer NOT NULL,
    country_code character varying(2) NOT NULL,
    price_cents bigint NOT NULL,
    currency_code character varying(3) NOT NULL,
    min_price_cents bigint,
    max_price_cents bigint,
    stripe_price_id character varying(255),
    is_active boolean DEFAULT true NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.pricing_overrides OWNER TO baseline_fixture_owner;

--
-- Name: pricing_overrides_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.pricing_overrides_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.pricing_overrides_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: pricing_overrides_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.pricing_overrides_id_seq OWNED BY public.pricing_overrides.id;


--
-- Name: pricing_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pricing_quotes (
    id bigint NOT NULL,
    channel character varying(64) NOT NULL,
    subject_type character varying(64),
    subject_id character varying(128),
    currency character varying(3) NOT NULL,
    country character varying(2),
    amount_minor bigint NOT NULL,
    fee_minor bigint NOT NULL,
    customer_pays_minor bigint NOT NULL,
    seller_receives_minor bigint NOT NULL,
    cashback_minor bigint DEFAULT 0 NOT NULL,
    stripe_tax_code character varying(32) NOT NULL,
    rule_id bigint,
    rule_version integer NOT NULL,
    quote jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pricing_quotes_amount_minor_check CHECK ((amount_minor >= 0)),
    CONSTRAINT pricing_quotes_cashback_minor_check CHECK ((cashback_minor >= 0)),
    CONSTRAINT pricing_quotes_customer_pays_minor_check CHECK ((customer_pays_minor >= 0)),
    CONSTRAINT pricing_quotes_fee_minor_check CHECK ((fee_minor >= 0)),
    CONSTRAINT pricing_quotes_seller_receives_minor_check CHECK ((seller_receives_minor >= 0))
);


ALTER TABLE public.pricing_quotes OWNER TO baseline_fixture_owner;

--
-- Name: pricing_quotes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.pricing_quotes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.pricing_quotes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: pricing_quotes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.pricing_quotes_id_seq OWNED BY public.pricing_quotes.id;


--
-- Name: pricing_rule_audit; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pricing_rule_audit (
    id bigint NOT NULL,
    rule_id bigint,
    action character varying(32) NOT NULL,
    actor_id uuid,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.pricing_rule_audit OWNER TO baseline_fixture_owner;

--
-- Name: pricing_rule_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.pricing_rule_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.pricing_rule_audit_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: pricing_rule_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.pricing_rule_audit_id_seq OWNED BY public.pricing_rule_audit.id;


--
-- Name: pricing_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pricing_rules (
    id bigint NOT NULL,
    channel character varying(64) NOT NULL,
    persona character varying(32) NOT NULL,
    tax_category character varying(32) NOT NULL,
    stripe_tax_code character varying(32) NOT NULL,
    fee_type character varying(16) NOT NULL,
    rate_bps integer,
    max_rate_bps integer,
    flat_minor_usd bigint,
    min_minor_usd bigint,
    max_minor_usd bigint,
    payer character varying(16) NOT NULL,
    country character varying(2),
    currency character varying(3),
    invite_only boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    status character varying(16) DEFAULT 'draft'::character varying NOT NULL,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    effective_to timestamp with time zone,
    created_by uuid,
    approved_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pricing_rules_check CHECK (((effective_to IS NULL) OR (effective_to > effective_from))),
    CONSTRAINT pricing_rules_check1 CHECK (((approved_by IS NULL) OR (created_by IS NULL) OR (approved_by <> created_by))),
    CONSTRAINT pricing_rules_fee_type_check CHECK (((fee_type)::text = ANY ((ARRAY['commission'::character varying, 'flat'::character varying, 'band'::character varying])::text[]))),
    CONSTRAINT pricing_rules_flat_minor_usd_check CHECK (((flat_minor_usd IS NULL) OR (flat_minor_usd >= 0))),
    CONSTRAINT pricing_rules_max_minor_usd_check CHECK (((max_minor_usd IS NULL) OR (max_minor_usd >= 0))),
    CONSTRAINT pricing_rules_max_rate_bps_check CHECK (((max_rate_bps IS NULL) OR ((max_rate_bps >= 0) AND (max_rate_bps <= 10000)))),
    CONSTRAINT pricing_rules_min_minor_usd_check CHECK (((min_minor_usd IS NULL) OR (min_minor_usd >= 0))),
    CONSTRAINT pricing_rules_payer_check CHECK (((payer)::text = ANY ((ARRAY['customer'::character varying, 'seller'::character varying])::text[]))),
    CONSTRAINT pricing_rules_rate_bps_check CHECK (((rate_bps IS NULL) OR ((rate_bps >= 0) AND (rate_bps <= 10000)))),
    CONSTRAINT pricing_rules_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'active'::character varying, 'superseded'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.pricing_rules OWNER TO baseline_fixture_owner;

--
-- Name: pricing_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.pricing_rules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.pricing_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: pricing_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.pricing_rules_id_seq OWNED BY public.pricing_rules.id;


--
-- Name: privacy_erasure_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.privacy_erasure_requests (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    status character varying(20) DEFAULT 'requested'::character varying NOT NULL,
    blocked_reason character varying(80),
    summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    CONSTRAINT privacy_erasure_requests_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'processing'::character varying, 'completed'::character varying, 'blocked'::character varying])::text[])))
);


ALTER TABLE public.privacy_erasure_requests OWNER TO baseline_fixture_owner;

--
-- Name: privacy_erasure_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.privacy_erasure_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.privacy_erasure_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: privacy_erasure_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.privacy_erasure_requests_id_seq OWNED BY public.privacy_erasure_requests.id;


--
-- Name: privacy_export_verifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.privacy_export_verifications (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    challenge_token_hash character(64) NOT NULL,
    export_token_hash character(64),
    code_hash character(64) NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    locked_until timestamp with time zone,
    verified_at timestamp with time zone,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT privacy_export_verifications_attempts_check CHECK ((attempts >= 0))
);


ALTER TABLE public.privacy_export_verifications OWNER TO baseline_fixture_owner;

--
-- Name: product_bulk_tiers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.product_bulk_tiers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    min_quantity integer NOT NULL,
    discount_percent numeric(5,2),
    discount_fixed_cents bigint,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.product_bulk_tiers OWNER TO baseline_fixture_owner;

--
-- Name: product_bundle_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.product_bundle_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    bundle_id uuid NOT NULL,
    product_id uuid NOT NULL,
    quantity integer DEFAULT 1,
    created_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.product_bundle_items OWNER TO baseline_fixture_owner;

--
-- Name: product_bundles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.product_bundles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    bundle_name character varying(200) NOT NULL,
    description text,
    bundle_price_cents bigint,
    discount_percent numeric(5,2),
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.product_bundles OWNER TO baseline_fixture_owner;

--
-- Name: product_pricing_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.product_pricing_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    old_price_cents bigint,
    new_price_cents bigint,
    change_reason character varying(255),
    changed_by uuid,
    created_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.product_pricing_history OWNER TO baseline_fixture_owner;

--
-- Name: product_pricing_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.product_pricing_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    rule_name character varying(200) NOT NULL,
    rule_type character varying(50) NOT NULL,
    description text,
    priority integer DEFAULT 50,
    is_active boolean DEFAULT true,
    applies_to character varying(50) NOT NULL,
    applies_to_id text,
    conditions_json jsonb,
    pricing_adjustment jsonb NOT NULL,
    start_date timestamp without time zone,
    end_date timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    CONSTRAINT product_pricing_rules_applies_to_check CHECK (((applies_to)::text = ANY ((ARRAY['product'::character varying, 'category'::character varying, 'all'::character varying])::text[]))),
    CONSTRAINT product_pricing_rules_priority_check CHECK (((priority >= 1) AND (priority <= 100))),
    CONSTRAINT product_pricing_rules_rule_type_check CHECK (((rule_type)::text = ANY ((ARRAY['volume'::character varying, 'promotion'::character varying, 'bundle'::character varying, 'segment'::character varying, 'seasonal'::character varying])::text[])))
);


ALTER TABLE public.product_pricing_rules OWNER TO baseline_fixture_owner;

--
-- Name: product_promo_code_usage; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.product_promo_code_usage (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    promo_code_id uuid NOT NULL,
    customer_id uuid,
    order_id bigint,
    discount_amount_cents bigint,
    used_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.product_promo_code_usage OWNER TO baseline_fixture_owner;

--
-- Name: product_promo_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.product_promo_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    code character varying(50) NOT NULL,
    description text,
    discount_type character varying(50) NOT NULL,
    discount_value numeric(10,2) NOT NULL,
    min_purchase_cents bigint,
    max_uses integer,
    uses_count integer DEFAULT 0,
    eligible_products jsonb,
    eligible_categories jsonb,
    start_date timestamp without time zone,
    end_date timestamp without time zone,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    CONSTRAINT product_promo_codes_discount_type_check CHECK (((discount_type)::text = ANY ((ARRAY['percentage'::character varying, 'fixed'::character varying])::text[])))
);


ALTER TABLE public.product_promo_codes OWNER TO baseline_fixture_owner;

--
-- Name: product_promotions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.product_promotions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    promotion_name character varying(200) NOT NULL,
    description text,
    discount_type character varying(50) NOT NULL,
    discount_value numeric(10,2),
    start_date timestamp without time zone NOT NULL,
    end_date timestamp without time zone NOT NULL,
    products_json jsonb,
    categories_json jsonb,
    minimum_purchase_cents bigint,
    maximum_uses integer,
    uses_count integer DEFAULT 0,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    CONSTRAINT product_promotions_discount_type_check CHECK (((discount_type)::text = ANY ((ARRAY['percentage'::character varying, 'fixed'::character varying, 'bogo'::character varying])::text[])))
);


ALTER TABLE public.product_promotions OWNER TO baseline_fixture_owner;

--
-- Name: product_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.product_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    rating smallint NOT NULL,
    review_text text,
    helpful_count integer DEFAULT 0,
    is_verified_purchase boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    is_hidden boolean DEFAULT false,
    is_removed boolean DEFAULT false,
    moderation_reason character varying(255),
    report_count integer DEFAULT 0,
    hidden_at timestamp with time zone,
    removed_at timestamp with time zone,
    verified_purchase boolean DEFAULT false,
    reviewer_ip_address character varying(45),
    reviewer_user_agent text,
    seller_response_sanitized text,
    CONSTRAINT product_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.product_reviews OWNER TO baseline_fixture_owner;

--
-- Name: professional_compliance_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.professional_compliance_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    engagement_request_id uuid,
    record_type character varying(40) NOT NULL,
    title character varying(180) NOT NULL,
    status character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    due_at timestamp with time zone,
    document_url text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT professional_compliance_records_record_type_check CHECK (((record_type)::text = ANY ((ARRAY['license'::character varying, 'document'::character varying, 'deadline'::character varying, 'deliverable'::character varying, 'compliance'::character varying, 'follow_up'::character varying])::text[]))),
    CONSTRAINT professional_compliance_records_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'ready'::character varying, 'completed'::character varying, 'expired'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.professional_compliance_records OWNER TO baseline_fixture_owner;

--
-- Name: professional_engagement_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.professional_engagement_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    requester_id uuid,
    linked_quote_id bigint,
    status character varying(32) DEFAULT 'new'::character varying NOT NULL,
    workflow_stage character varying(32) DEFAULT 'intake'::character varying NOT NULL,
    template_slug character varying(60) DEFAULT 'consulting_coaching'::character varying NOT NULL,
    service_need character varying(180) NOT NULL,
    business_context text,
    timeline_notes character varying(255),
    document_summary text,
    package_interest character varying(180),
    budget_notes character varying(255),
    contact_name character varying(160),
    contact_email character varying(255),
    contact_phone character varying(60),
    preferred_contact_channel character varying(30),
    internal_notes text,
    customer_visible_note text,
    follow_up_due_at timestamp with time zone,
    obligation_due_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT professional_engagement_requests_status_check CHECK (((status)::text = ANY ((ARRAY['new'::character varying, 'discovery_scheduled'::character varying, 'proposal_sent'::character varying, 'active'::character varying, 'waiting_on_client'::character varying, 'completed'::character varying, 'archived'::character varying])::text[]))),
    CONSTRAINT professional_engagement_requests_workflow_stage_check CHECK (((workflow_stage)::text = ANY ((ARRAY['intake'::character varying, 'scoping'::character varying, 'documents'::character varying, 'delivery'::character varying, 'follow_up'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.professional_engagement_requests OWNER TO baseline_fixture_owner;

--
-- Name: professional_operation_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.professional_operation_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    response_promise_hours integer DEFAULT 24 NOT NULL,
    consultation_label character varying(120) DEFAULT 'Engagement intake and consultation planning'::character varying NOT NULL,
    recurring_reminder_days integer DEFAULT 30 NOT NULL,
    document_checklist text[] DEFAULT ARRAY['Core documents'::text, 'Scope notes'::text, 'Deadlines'::text] NOT NULL,
    obligation_types text[] DEFAULT ARRAY['Monthly check-in'::text, 'Filing deadline'::text, 'Follow-up review'::text] NOT NULL,
    trust_artifacts text[] DEFAULT ARRAY['Confidentiality-forward process'::text, 'Document discipline'::text, 'Recurring obligation tracking'::text] NOT NULL,
    follow_up_prompt text,
    engagement_policy text,
    preferred_contact_channel character varying(30) DEFAULT 'email'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT professional_operation_settings_preferred_contact_channel_check CHECK (((preferred_contact_channel)::text = ANY ((ARRAY['email'::character varying, 'call'::character varying, 'meeting'::character varying, 'message'::character varying])::text[])))
);


ALTER TABLE public.professional_operation_settings OWNER TO baseline_fixture_owner;

--
-- Name: professional_service_packages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.professional_service_packages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    package_name character varying(180) NOT NULL,
    package_type character varying(30) DEFAULT 'engagement'::character varying NOT NULL,
    target_templates text[] DEFAULT ARRAY['consulting_coaching'::text] NOT NULL,
    description text,
    price_cents integer DEFAULT 0 NOT NULL,
    cadence_label character varying(120),
    deliverables text[] DEFAULT '{}'::text[] NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT professional_service_packages_package_type_check CHECK (((package_type)::text = ANY ((ARRAY['session'::character varying, 'engagement'::character varying, 'retainer'::character varying, 'filing'::character varying])::text[]))),
    CONSTRAINT professional_service_packages_price_cents_check CHECK ((price_cents >= 0))
);


ALTER TABLE public.professional_service_packages OWNER TO baseline_fixture_owner;

--
-- Name: profile_slug_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.profile_slug_history (
    id bigint NOT NULL,
    profile_type text NOT NULL,
    profile_key text NOT NULL,
    slug public.citext NOT NULL,
    replaced_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profile_slug_history_profile_type_check CHECK ((profile_type = ANY (ARRAY['helper'::text, 'business'::text])))
);


ALTER TABLE public.profile_slug_history OWNER TO baseline_fixture_owner;

--
-- Name: profile_slug_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.profile_slug_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.profile_slug_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: profile_slug_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.profile_slug_history_id_seq OWNED BY public.profile_slug_history.id;


--
-- Name: profile_visibility_appeals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.profile_visibility_appeals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_type text NOT NULL,
    profile_id text NOT NULL,
    hide_audit_id bigint,
    appellant_id uuid NOT NULL,
    message text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profile_visibility_appeals_message_check CHECK (((char_length(message) >= 10) AND (char_length(message) <= 5000))),
    CONSTRAINT profile_visibility_appeals_profile_type_check CHECK ((profile_type = ANY (ARRAY['helper'::text, 'business'::text, 'restaurant'::text]))),
    CONSTRAINT profile_visibility_appeals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'denied'::text])))
);


ALTER TABLE public.profile_visibility_appeals OWNER TO baseline_fixture_owner;

--
-- Name: profile_visibility_approvals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.profile_visibility_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action_type text NOT NULL,
    payload jsonb NOT NULL,
    fingerprint text NOT NULL,
    idempotency_key text NOT NULL,
    requested_by uuid NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    consumed_at timestamp with time zone,
    CONSTRAINT profile_visibility_approvals_action_type_check CHECK ((action_type = ANY (ARRAY['single'::text, 'bulk'::text, 'scheduled'::text]))),
    CONSTRAINT profile_visibility_approvals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'consumed'::text, 'expired'::text])))
);


ALTER TABLE public.profile_visibility_approvals OWNER TO baseline_fixture_owner;

--
-- Name: profile_visibility_owner_notifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.profile_visibility_owner_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_type text NOT NULL,
    profile_id text NOT NULL,
    action text NOT NULL,
    recipient_user_id uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    sent_at timestamp with time zone,
    delivery_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profile_visibility_owner_notifications_action_check CHECK ((action = ANY (ARRAY['hidden'::text, 'restored'::text]))),
    CONSTRAINT profile_visibility_owner_notifications_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text])))
);


ALTER TABLE public.profile_visibility_owner_notifications OWNER TO baseline_fixture_owner;

--
-- Name: profile_visibility_scheduled_actions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.profile_visibility_scheduled_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_type text NOT NULL,
    profile_id text NOT NULL,
    is_visible boolean NOT NULL,
    scheduled_for timestamp with time zone NOT NULL,
    scheduled_at timestamp with time zone,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    idempotency_key text NOT NULL,
    approval_id uuid,
    reason text,
    note text,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_at timestamp with time zone,
    cancelled_by uuid,
    cancelled_at timestamp with time zone,
    failure_reason text,
    CONSTRAINT profile_visibility_scheduled_actions_profile_type_check CHECK ((profile_type = ANY (ARRAY['helper'::text, 'business'::text, 'restaurant'::text]))),
    CONSTRAINT profile_visibility_scheduled_actions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'applied'::text, 'cancelled'::text, 'failed'::text])))
);


ALTER TABLE public.profile_visibility_scheduled_actions OWNER TO baseline_fixture_owner;

--
-- Name: promo_redemption_adjustments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.promo_redemption_adjustments (
    id bigint NOT NULL,
    redemption_id bigint NOT NULL,
    kind text NOT NULL,
    amount_cents bigint NOT NULL,
    cumulative_reversed_cents bigint NOT NULL,
    final_reversed_cents bigint NOT NULL,
    held_reversed_cents bigint NOT NULL,
    cumulative_value_cents bigint,
    original_value_cents bigint,
    currency_code character(3) NOT NULL,
    reason text,
    source_reference text,
    actor_user_id uuid,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT promo_redemption_adjustments_check CHECK (((cumulative_value_cents IS NULL) = (original_value_cents IS NULL))),
    CONSTRAINT promo_redemption_adjustments_cumulative_reversed_cents_check CHECK ((cumulative_reversed_cents >= 0)),
    CONSTRAINT promo_redemption_adjustments_cumulative_value_cents_check CHECK (((cumulative_value_cents IS NULL) OR (cumulative_value_cents >= 0))),
    CONSTRAINT promo_redemption_adjustments_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT promo_redemption_adjustments_final_reversed_cents_check CHECK ((final_reversed_cents >= 0)),
    CONSTRAINT promo_redemption_adjustments_held_reversed_cents_check CHECK ((held_reversed_cents >= 0)),
    CONSTRAINT promo_redemption_adjustments_kind_check CHECK ((kind = ANY (ARRAY['refund'::text, 'dispute_hold'::text, 'dispute_lost'::text, 'dispute_reinstate'::text, 'full_reversal'::text, 'manual_proof_reserve'::text, 'manual_proof_redeem'::text, 'manual_proof_release'::text]))),
    CONSTRAINT promo_redemption_adjustments_original_value_cents_check CHECK (((original_value_cents IS NULL) OR (original_value_cents > 0)))
);


ALTER TABLE public.promo_redemption_adjustments OWNER TO baseline_fixture_owner;

--
-- Name: promo_redemption_adjustments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.promo_redemption_adjustments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.promo_redemption_adjustments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: promo_redemption_adjustments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.promo_redemption_adjustments_id_seq OWNED BY public.promo_redemption_adjustments.id;


--
-- Name: promo_redemptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.promo_redemptions (
    id bigint NOT NULL,
    discount_code_id bigint NOT NULL,
    code text NOT NULL,
    user_id uuid NOT NULL,
    surface text NOT NULL,
    reference_id text NOT NULL,
    idempotency_key text NOT NULL,
    currency_code character(3) NOT NULL,
    gross_cents bigint NOT NULL,
    discount_cents bigint NOT NULL,
    funded_by text NOT NULL,
    status text DEFAULT 'reserved'::text NOT NULL,
    provider_reference text,
    reversal_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    redeemed_at timestamp with time zone,
    reversed_at timestamp with time zone,
    reversed_cents bigint DEFAULT 0 NOT NULL,
    final_reversed_cents bigint DEFAULT 0 NOT NULL,
    held_reversed_cents bigint DEFAULT 0 NOT NULL,
    dispute_state text,
    last_adjustment_at timestamp with time zone,
    CONSTRAINT promo_redemptions_check CHECK (((discount_cents > 0) AND (discount_cents <= gross_cents))),
    CONSTRAINT promo_redemptions_check2 CHECK (((status = 'reversed'::text) = (reversed_at IS NOT NULL))),
    CONSTRAINT promo_redemptions_check3 CHECK (((status <> 'redeemed'::text) OR (redeemed_at IS NOT NULL))),
    CONSTRAINT promo_redemptions_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT promo_redemptions_funded_by_check CHECK ((funded_by = ANY (ARRAY['platform'::text, 'restaurant'::text]))),
    CONSTRAINT promo_redemptions_funding_surface_check CHECK (((surface = 'food'::text) = (funded_by = 'restaurant'::text))),
    CONSTRAINT promo_redemptions_gross_cents_check CHECK ((gross_cents > 0)),
    CONSTRAINT promo_redemptions_status_check CHECK ((status = ANY (ARRAY['reserved'::text, 'redeemed'::text, 'reversed'::text]))),
    CONSTRAINT promo_redemptions_surface_check CHECK ((surface = ANY (ARRAY['job'::text, 'booking'::text, 'food'::text, 'marketplace'::text])))
);


ALTER TABLE public.promo_redemptions OWNER TO baseline_fixture_owner;

--
-- Name: promo_redemptions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.promo_redemptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.promo_redemptions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: promo_redemptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.promo_redemptions_id_seq OWNED BY public.promo_redemptions.id;


--
-- Name: promotion_link_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.promotion_link_events (
    id bigint NOT NULL,
    owner_type text NOT NULL,
    owner_user_id uuid,
    business_id integer,
    event_type text NOT NULL,
    source text NOT NULL,
    medium text,
    campaign text,
    content text,
    actor_key text,
    dedupe_key text,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    conversion_type text,
    attributed_visit_id bigint,
    account_key text,
    reversed_at timestamp with time zone,
    reversal_reason text,
    CONSTRAINT promotion_link_events_account_key_check CHECK (((account_key IS NULL) OR ((event_type = 'visit'::text) AND (account_key ~ '^[0-9a-f]{64}$'::text)))),
    CONSTRAINT promotion_link_events_campaign_check CHECK (((campaign IS NULL) OR (char_length(campaign) <= 80))),
    CONSTRAINT promotion_link_events_content_check CHECK (((content IS NULL) OR (content ~ '^[a-z0-9_-]{1,60}$'::text))),
    CONSTRAINT promotion_link_events_conversion_check CHECK ((((event_type = 'conversion'::text) AND (conversion_type = ANY (ARRAY['booking'::text, 'appointment'::text, 'order'::text, 'job'::text])) AND (dedupe_key IS NOT NULL) AND (account_key IS NULL)) OR ((event_type <> 'conversion'::text) AND (conversion_type IS NULL) AND (attributed_visit_id IS NULL) AND (reversed_at IS NULL) AND (reversal_reason IS NULL)))),
    CONSTRAINT promotion_link_events_event_type_check CHECK ((event_type = ANY (ARRAY['share'::text, 'visit'::text, 'conversion'::text]))),
    CONSTRAINT promotion_link_events_medium_check CHECK (((medium IS NULL) OR (medium ~ '^[a-z0-9_-]{1,60}$'::text))),
    CONSTRAINT promotion_link_events_owner_check CHECK ((((owner_type = 'helper'::text) AND (owner_user_id IS NOT NULL) AND (business_id IS NULL)) OR ((owner_type = 'business'::text) AND (business_id IS NOT NULL) AND (owner_user_id IS NULL)))),
    CONSTRAINT promotion_link_events_owner_type_check CHECK ((owner_type = ANY (ARRAY['helper'::text, 'business'::text]))),
    CONSTRAINT promotion_link_events_reversal_check CHECK ((((reversed_at IS NULL) AND (reversal_reason IS NULL)) OR ((reversed_at IS NOT NULL) AND (reversal_reason = ANY (ARRAY['cancelled'::text, 'refunded'::text]))))),
    CONSTRAINT promotion_link_events_source_check CHECK ((source ~ '^[a-z0-9_-]{1,60}$'::text))
);


ALTER TABLE public.promotion_link_events OWNER TO baseline_fixture_owner;

--
-- Name: promotion_link_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.promotion_link_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.promotion_link_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: promotion_link_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.promotion_link_events_id_seq OWNED BY public.promotion_link_events.id;


--
-- Name: propensity_calibration_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.propensity_calibration_reports (
    id bigint NOT NULL,
    model text NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    report jsonb NOT NULL
);


ALTER TABLE public.propensity_calibration_reports OWNER TO baseline_fixture_owner;

--
-- Name: propensity_calibration_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.propensity_calibration_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.propensity_calibration_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: propensity_calibration_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.propensity_calibration_reports_id_seq OWNED BY public.propensity_calibration_reports.id;


--
-- Name: propensity_scores; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.propensity_scores (
    user_id uuid NOT NULL,
    model text NOT NULL,
    score numeric NOT NULL,
    reasons jsonb NOT NULL,
    model_version text NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT propensity_scores_score_check CHECK (((score >= (0)::numeric) AND (score <= (1)::numeric)))
);


ALTER TABLE public.propensity_scores OWNER TO baseline_fixture_owner;

--
-- Name: properties; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.properties (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    label character varying(200) NOT NULL,
    address text,
    address_city character varying(120),
    address_state character varying(80),
    address_zip character varying(20),
    address_country character varying(80),
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    property_type character varying(30),
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    archived_at timestamp with time zone,
    archived_reason text,
    owner_user_id uuid,
    owner_name character varying(160),
    approval_threshold_cents integer DEFAULT 0,
    monthly_budget_cents integer,
    reserve_target_cents integer,
    reserve_balance_cents integer,
    notes text,
    CONSTRAINT properties_status_chk CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.properties OWNER TO baseline_fixture_owner;

--
-- Name: property_common_areas; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_common_areas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    property_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    kind character varying(30) DEFAULT 'other'::character varying NOT NULL,
    access_notes text,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.property_common_areas OWNER TO baseline_fixture_owner;

--
-- Name: property_compliance_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_compliance_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    unit_id uuid,
    record_type character varying(80) NOT NULL,
    title character varying(180) NOT NULL,
    status character varying(32) DEFAULT 'pending'::character varying NOT NULL,
    due_date date,
    completed_at timestamp with time zone,
    vendor_name character varying(180),
    document_url text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    request_id uuid,
    CONSTRAINT property_compliance_records_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'in_progress'::character varying, 'complete'::character varying, 'overdue'::character varying])::text[])))
);


ALTER TABLE public.property_compliance_records OWNER TO baseline_fixture_owner;

--
-- Name: property_entry_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_entry_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    request_id uuid NOT NULL,
    consent character varying(10),
    consent_method character varying(12),
    consent_given_by character varying(160),
    consent_recorded_by uuid,
    consent_recorded_at timestamp with time zone,
    offered_windows jsonb DEFAULT '[]'::jsonb NOT NULL,
    selected_start timestamp with time zone,
    selected_end timestamp with time zone,
    selected_by uuid,
    occupant_notified_at timestamp with time zone,
    instructions text,
    instructions_expire_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_entry_records_consent_check CHECK (((consent)::text = ANY ((ARRAY['granted'::character varying, 'denied'::character varying])::text[]))),
    CONSTRAINT property_entry_records_consent_method_check CHECK (((consent_method)::text = ANY ((ARRAY['portal'::character varying, 'phone'::character varying, 'email'::character varying, 'in_person'::character varying, 'written'::character varying])::text[])))
);


ALTER TABLE public.property_entry_records OWNER TO baseline_fixture_owner;

--
-- Name: property_incidents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_incidents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    property_id uuid NOT NULL,
    unit_id uuid,
    request_id uuid,
    title character varying(160) NOT NULL,
    severity character varying(10) DEFAULT 'major'::character varying NOT NULL,
    status character varying(10) DEFAULT 'open'::character varying NOT NULL,
    relocation_note text,
    relocation_until date,
    follow_up_on date,
    follow_up_done_at timestamp with time zone,
    evidence jsonb DEFAULT '[]'::jsonb NOT NULL,
    owner_summary text,
    owner_shared_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    category character varying(80),
    assigned_to uuid,
    CONSTRAINT property_incidents_severity_check CHECK (((severity)::text = ANY ((ARRAY['minor'::character varying, 'major'::character varying, 'critical'::character varying])::text[]))),
    CONSTRAINT property_incidents_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.property_incidents OWNER TO baseline_fixture_owner;

--
-- Name: property_key_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_key_events (
    id bigint NOT NULL,
    key_id uuid NOT NULL,
    action character varying(12) NOT NULL,
    holder_name character varying(160),
    request_id uuid,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_key_events_action_check CHECK (((action)::text = ANY ((ARRAY['check_out'::character varying, 'return'::character varying, 'lost'::character varying])::text[])))
);


ALTER TABLE public.property_key_events OWNER TO baseline_fixture_owner;

--
-- Name: property_key_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.property_key_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.property_key_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: property_key_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.property_key_events_id_seq OWNED BY public.property_key_events.id;


--
-- Name: property_keys; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    property_id uuid NOT NULL,
    unit_id uuid,
    label character varying(80) NOT NULL,
    status character varying(10) DEFAULT 'in'::character varying NOT NULL,
    holder_user_id uuid,
    holder_name character varying(160),
    checked_out_at timestamp with time zone,
    due_back_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_keys_status_check CHECK (((status)::text = ANY ((ARRAY['in'::character varying, 'out'::character varying, 'lost'::character varying])::text[])))
);


ALTER TABLE public.property_keys OWNER TO baseline_fixture_owner;

--
-- Name: property_maintenance_request_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_maintenance_request_events (
    id bigint NOT NULL,
    request_id uuid NOT NULL,
    actor_id uuid,
    event_type character varying(60) NOT NULL,
    from_status character varying(32),
    to_status character varying(32),
    note text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.property_maintenance_request_events OWNER TO baseline_fixture_owner;

--
-- Name: property_maintenance_request_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.property_maintenance_request_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.property_maintenance_request_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: property_maintenance_request_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.property_maintenance_request_events_id_seq OWNED BY public.property_maintenance_request_events.id;


--
-- Name: property_maintenance_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_maintenance_requests (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    business_id integer NOT NULL,
    owner_id uuid NOT NULL,
    requester_id uuid,
    assigned_helper_id uuid,
    job_id uuid,
    status character varying(32) DEFAULT 'reported'::character varying NOT NULL,
    urgency character varying(32) DEFAULT 'normal'::character varying NOT NULL,
    issue_category character varying(80) NOT NULL,
    title character varying(200) NOT NULL,
    description text NOT NULL,
    property_label character varying(200),
    unit_label character varying(100),
    access_notes text,
    preferred_times text,
    permission_to_enter boolean DEFAULT false NOT NULL,
    contact_name character varying(160),
    contact_email character varying(255),
    contact_phone character varying(60),
    photo_urls text[] DEFAULT '{}'::text[] NOT NULL,
    scheduled_start_at timestamp with time zone,
    scheduled_end_at timestamp with time zone,
    estimated_cost numeric(12,2),
    actual_cost numeric(12,2),
    vendor_name character varying(180),
    owner_notes text,
    tenant_visible_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    status_updated_at timestamp with time zone DEFAULT now() NOT NULL,
    workflow_stage character varying(32) DEFAULT 'intake'::character varying NOT NULL,
    intake_channel character varying(32) DEFAULT 'tenant_portal'::character varying NOT NULL,
    billable_party character varying(24),
    template_intake jsonb DEFAULT '{}'::jsonb NOT NULL,
    sla_target_at timestamp with time zone,
    follow_up_due_at timestamp with time zone,
    resolution_summary text,
    property_id uuid,
    duplicate_of_id uuid,
    unit_id uuid,
    common_area_id uuid,
    approval_status character varying(16) DEFAULT 'not_required'::character varying NOT NULL,
    approval_amount_cents integer,
    approval_requested_at timestamp with time zone,
    approval_decided_by uuid,
    approval_decided_at timestamp with time zone,
    approval_note text,
    sla_alerted_at timestamp with time zone,
    relocation_note text,
    relocation_until date,
    follow_up_done_at timestamp with time zone,
    sla_realerted_at timestamp with time zone,
    sla_realert_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT property_maintenance_requests_billable_party_check CHECK (((billable_party)::text = ANY ((ARRAY['owner'::character varying, 'tenant'::character varying, 'hoa'::character varying, 'internal'::character varying])::text[]))),
    CONSTRAINT property_maintenance_requests_intake_channel_check CHECK (((intake_channel)::text = ANY ((ARRAY['tenant_portal'::character varying, 'phone'::character varying, 'email'::character varying, 'internal'::character varying])::text[]))),
    CONSTRAINT property_maintenance_requests_status_check CHECK (((status)::text = ANY ((ARRAY['reported'::character varying, 'accepted'::character varying, 'scheduled'::character varying, 'assigned'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'rejected'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT property_maintenance_requests_urgency_check CHECK (((urgency)::text = ANY ((ARRAY['emergency'::character varying, 'urgent'::character varying, 'normal'::character varying, 'low'::character varying])::text[]))),
    CONSTRAINT property_maintenance_requests_workflow_stage_check CHECK (((workflow_stage)::text = ANY ((ARRAY['intake'::character varying, 'triage'::character varying, 'dispatch'::character varying, 'scheduled'::character varying, 'repair'::character varying, 'follow_up'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.property_maintenance_requests OWNER TO baseline_fixture_owner;

--
-- Name: property_maintenance_schedules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_maintenance_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    property_id uuid NOT NULL,
    unit_id uuid,
    kind character varying(12) NOT NULL,
    title character varying(160) NOT NULL,
    equipment_name character varying(160),
    vendor_id uuid,
    interval_days integer,
    months smallint[],
    next_due_on date NOT NULL,
    last_done_on date,
    active boolean DEFAULT true NOT NULL,
    alerted_for date,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_maintenance_schedules_interval_days_check CHECK (((interval_days >= 1) AND (interval_days <= 3660))),
    CONSTRAINT property_maintenance_schedules_kind_check CHECK (((kind)::text = ANY ((ARRAY['inspection'::character varying, 'equipment'::character varying, 'seasonal'::character varying, 'vendor'::character varying])::text[])))
);


ALTER TABLE public.property_maintenance_schedules OWNER TO baseline_fixture_owner;

--
-- Name: property_management_packages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_management_packages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    name character varying(160) NOT NULL,
    description text,
    pricing_model character varying(32) DEFAULT 'flat'::character varying NOT NULL,
    bill_to_party character varying(24) DEFAULT 'owner'::character varying NOT NULL,
    base_price_cents integer DEFAULT 0 NOT NULL,
    after_hours_surcharge_cents integer DEFAULT 0 NOT NULL,
    target_turnaround_hours integer,
    includes jsonb DEFAULT '[]'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_management_packages_after_hours_surcharge_cents_check CHECK ((after_hours_surcharge_cents >= 0)),
    CONSTRAINT property_management_packages_base_price_cents_check CHECK ((base_price_cents >= 0)),
    CONSTRAINT property_management_packages_bill_to_party_check CHECK (((bill_to_party)::text = ANY ((ARRAY['owner'::character varying, 'tenant'::character varying, 'hoa'::character varying, 'internal'::character varying])::text[]))),
    CONSTRAINT property_management_packages_pricing_model_check CHECK (((pricing_model)::text = ANY ((ARRAY['flat'::character varying, 'hourly'::character varying, 'inspection'::character varying, 'turnover'::character varying, 'retainer'::character varying])::text[])))
);


ALTER TABLE public.property_management_packages OWNER TO baseline_fixture_owner;

--
-- Name: property_operation_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_operation_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    intake_enabled boolean DEFAULT true NOT NULL,
    emergency_phone character varying(60),
    emergency_instructions text,
    after_hours_policy text,
    response_promise_hours integer DEFAULT 24 NOT NULL,
    follow_up_interval_hours integer DEFAULT 24 NOT NULL,
    default_bill_to character varying(24) DEFAULT 'owner'::character varying NOT NULL,
    supported_issue_categories text[] DEFAULT ARRAY['Plumbing'::text, 'Electrical'::text, 'Appliance'::text, 'Heating / Cooling'::text, 'Doors / Locks'::text, 'Pest concern'::text, 'Safety concern'::text, 'General repair'::text] NOT NULL,
    trust_artifacts text[] DEFAULT ARRAY['Insured vendors'::text, 'Documented repair history'::text, 'Tenant-visible updates'::text] NOT NULL,
    managed_property_types text[] DEFAULT ARRAY['Apartment'::text, 'Single-family'::text, 'Multi-unit'::text] NOT NULL,
    service_area_notes text,
    tenant_portal_intro text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_operation_settings_default_bill_to_check CHECK (((default_bill_to)::text = ANY ((ARRAY['owner'::character varying, 'tenant'::character varying, 'hoa'::character varying, 'internal'::character varying])::text[])))
);


ALTER TABLE public.property_operation_settings OWNER TO baseline_fixture_owner;

--
-- Name: property_portfolio_units; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_portfolio_units (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    property_label character varying(200) NOT NULL,
    unit_label character varying(100),
    property_type character varying(80) DEFAULT 'Apartment'::character varying NOT NULL,
    occupancy_status character varying(32) DEFAULT 'occupied'::character varying NOT NULL,
    contact_name character varying(160),
    contact_phone character varying(60),
    contact_email character varying(255),
    access_summary text,
    priority_tier character varying(24) DEFAULT 'standard'::character varying NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    property_id uuid,
    CONSTRAINT property_portfolio_units_occupancy_status_check CHECK (((occupancy_status)::text = ANY ((ARRAY['occupied'::character varying, 'vacant'::character varying, 'turnover'::character varying, 'owner_hold'::character varying])::text[]))),
    CONSTRAINT property_portfolio_units_priority_tier_check CHECK (((priority_tier)::text = ANY ((ARRAY['standard'::character varying, 'priority'::character varying, 'vip'::character varying])::text[])))
);


ALTER TABLE public.property_portfolio_units OWNER TO baseline_fixture_owner;

--
-- Name: property_reserve_movements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_reserve_movements (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    property_id uuid NOT NULL,
    direction character varying(16) NOT NULL,
    amount_cents integer NOT NULL,
    reason text NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_reserve_movements_amount_check CHECK ((amount_cents > 0)),
    CONSTRAINT property_reserve_movements_direction_check CHECK (((direction)::text = ANY ((ARRAY['contribution'::character varying, 'withdrawal'::character varying])::text[])))
);


ALTER TABLE public.property_reserve_movements OWNER TO baseline_fixture_owner;

--
-- Name: property_staff_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_staff_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    property_id uuid NOT NULL,
    unit_id uuid,
    user_id uuid,
    contact_name character varying(160),
    contact_email character varying(255),
    contact_phone character varying(40),
    role character varying(20) NOT NULL,
    starts_at timestamp with time zone DEFAULT now() NOT NULL,
    ends_at timestamp with time zone,
    status character varying(12) DEFAULT 'active'::character varying NOT NULL,
    assigned_by uuid,
    reviewed_at timestamp with time zone,
    reviewed_by uuid,
    ended_at timestamp with time zone,
    ended_by uuid,
    end_reason character varying(30),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    invite_email character varying(255),
    CONSTRAINT property_staff_assignments_check CHECK (((user_id IS NOT NULL) OR (contact_name IS NOT NULL) OR (invite_email IS NOT NULL))),
    CONSTRAINT property_staff_assignments_role_check CHECK (((role)::text = ANY ((ARRAY['manager'::character varying, 'building_staff'::character varying, 'coverage'::character varying, 'unit_contact'::character varying])::text[]))),
    CONSTRAINT property_staff_assignments_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'ended'::character varying, 'invited'::character varying])::text[])))
);


ALTER TABLE public.property_staff_assignments OWNER TO baseline_fixture_owner;

--
-- Name: property_turnovers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_turnovers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    property_id uuid NOT NULL,
    unit_id uuid NOT NULL,
    move_out_on date,
    move_in_on date,
    status character varying(12) DEFAULT 'open'::character varying NOT NULL,
    steps jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_turnovers_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'ready'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.property_turnovers OWNER TO baseline_fixture_owner;

--
-- Name: property_vendor_invoices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_vendor_invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    vendor_id uuid NOT NULL,
    work_order_id uuid,
    property_id uuid,
    unit_id uuid,
    invoice_number character varying(60) NOT NULL,
    amount_cents integer NOT NULL,
    invoice_date date DEFAULT CURRENT_DATE NOT NULL,
    match_status character varying(12) DEFAULT 'unmatched'::character varying NOT NULL,
    match_note text,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_vendor_invoices_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT property_vendor_invoices_match_status_check CHECK (((match_status)::text = ANY ((ARRAY['unmatched'::character varying, 'matched'::character varying, 'over'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.property_vendor_invoices OWNER TO baseline_fixture_owner;

--
-- Name: property_vendors; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_vendors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    name character varying(160) NOT NULL,
    trade character varying(40) DEFAULT 'general'::character varying NOT NULL,
    contact_name character varying(160),
    email character varying(255),
    phone character varying(40),
    insurance_expires_on date,
    license_number character varying(80),
    status character varying(12) DEFAULT 'approved'::character varying NOT NULL,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    license_number_encrypted text,
    license_number_present boolean,
    CONSTRAINT property_vendor_license_presence_check CHECK (((license_number_present IS NULL) OR ((license_number_present = (license_number IS NOT NULL)) AND (license_number_encrypted IS NOT NULL) AND (license_number_encrypted ~~ 'v2.%'::text)))),
    CONSTRAINT property_vendors_status_check CHECK (((status)::text = ANY ((ARRAY['approved'::character varying, 'pending'::character varying, 'inactive'::character varying])::text[])))
);


ALTER TABLE public.property_vendors OWNER TO baseline_fixture_owner;

--
-- Name: property_work_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_work_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    request_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    quote_id uuid,
    number character varying(30) NOT NULL,
    scope text NOT NULL,
    not_to_exceed_cents integer NOT NULL,
    status character varying(12) DEFAULT 'issued'::character varying NOT NULL,
    issued_by uuid,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT property_work_orders_not_to_exceed_cents_check CHECK ((not_to_exceed_cents >= 0)),
    CONSTRAINT property_work_orders_status_check CHECK (((status)::text = ANY ((ARRAY['issued'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.property_work_orders OWNER TO baseline_fixture_owner;

--
-- Name: property_work_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.property_work_quotes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    request_id uuid NOT NULL,
    vendor_id uuid NOT NULL,
    amount_cents integer NOT NULL,
    scope text,
    available_on date,
    status character varying(12) DEFAULT 'submitted'::character varying NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT property_work_quotes_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT property_work_quotes_status_check CHECK (((status)::text = ANY ((ARRAY['submitted'::character varying, 'selected'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.property_work_quotes OWNER TO baseline_fixture_owner;

--
-- Name: prospect_businesses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.prospect_businesses (
    id bigint NOT NULL,
    source text NOT NULL,
    source_record_id text NOT NULL,
    business_name text NOT NULL,
    country character(2) NOT NULL,
    region text,
    postal_code text,
    license_ref text NOT NULL,
    license_expires_at date,
    provenance jsonb NOT NULL,
    outreach_country character(2),
    outreach_allowed boolean DEFAULT false NOT NULL,
    outreach_status text DEFAULT 'not_started'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    permitted_uses text[] DEFAULT '{}'::text[] NOT NULL,
    license_version text,
    acquired_at date,
    category_code text,
    postal_ref integer,
    entity_type text DEFAULT 'unknown'::text NOT NULL,
    contact_email text,
    contact_phone text,
    website text,
    matched_business_id integer,
    usable boolean DEFAULT true NOT NULL,
    unusable_reason text,
    last_import_id bigint,
    CONSTRAINT prospect_businesses_entity_type_check CHECK ((entity_type = ANY (ARRAY['corporate'::text, 'sole_trader'::text, 'partnership'::text, 'unknown'::text]))),
    CONSTRAINT prospect_businesses_outreach_licence_check CHECK (((NOT outreach_allowed) OR (usable AND ('marketing_outreach'::text = ANY (permitted_uses))))),
    CONSTRAINT prospect_businesses_outreach_status_check CHECK ((outreach_status = ANY (ARRAY['not_started'::text, 'eligible'::text, 'suppressed'::text, 'contacted'::text, 'closed'::text]))),
    CONSTRAINT prospect_businesses_permitted_uses_check CHECK ((permitted_uses <@ ARRAY['supply_maps'::text, 'analytics'::text, 'internal_research'::text, 'marketing_outreach'::text]))
);


ALTER TABLE public.prospect_businesses OWNER TO baseline_fixture_owner;

--
-- Name: prospect_businesses_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.prospect_businesses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.prospect_businesses_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: prospect_businesses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.prospect_businesses_id_seq OWNED BY public.prospect_businesses.id;


--
-- Name: prospect_imports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.prospect_imports (
    id bigint NOT NULL,
    source text NOT NULL,
    license_ref text NOT NULL,
    license_version text NOT NULL,
    permitted_uses text[] NOT NULL,
    license_expires_at date,
    acquired_at date NOT NULL,
    content_sha256 character(64) NOT NULL,
    imported integer DEFAULT 0 NOT NULL,
    suppressed integer DEFAULT 0 NOT NULL,
    matched_existing integer DEFAULT 0 NOT NULL,
    marked_unusable integer DEFAULT 0 NOT NULL,
    rejected integer DEFAULT 0 NOT NULL,
    imported_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT prospect_imports_permitted_uses_check CHECK ((permitted_uses <@ ARRAY['supply_maps'::text, 'analytics'::text, 'internal_research'::text, 'marketing_outreach'::text]))
);


ALTER TABLE public.prospect_imports OWNER TO baseline_fixture_owner;

--
-- Name: prospect_imports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.prospect_imports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.prospect_imports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: prospect_imports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.prospect_imports_id_seq OWNED BY public.prospect_imports.id;


--
-- Name: prospect_suppressions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.prospect_suppressions (
    id bigint NOT NULL,
    source text,
    source_record_id text,
    normalized_name text,
    country character(2),
    reason text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    email_hash character(64),
    phone_hash character(64),
    CONSTRAINT prospect_suppressions_key_check CHECK (((source_record_id IS NOT NULL) OR (normalized_name IS NOT NULL) OR (email_hash IS NOT NULL) OR (phone_hash IS NOT NULL)))
);


ALTER TABLE public.prospect_suppressions OWNER TO baseline_fixture_owner;

--
-- Name: prospect_suppressions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.prospect_suppressions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.prospect_suppressions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: prospect_suppressions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.prospect_suppressions_id_seq OWNED BY public.prospect_suppressions.id;


--
-- Name: provisioning_exceptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.provisioning_exceptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    reason text NOT NULL,
    detail text,
    status text DEFAULT 'open'::text NOT NULL,
    reported_by uuid,
    reported_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    resolution text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT provisioning_exceptions_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 200))),
    CONSTRAINT provisioning_exceptions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text])))
);


ALTER TABLE public.provisioning_exceptions OWNER TO baseline_fixture_owner;

--
-- Name: pulse_score_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pulse_score_events (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    event_type character varying(64) NOT NULL,
    source character varying(64),
    source_id character varying(128),
    xp_awarded integer DEFAULT 0 NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.pulse_score_events OWNER TO baseline_fixture_owner;

--
-- Name: pulse_score_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.pulse_score_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.pulse_score_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: pulse_score_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.pulse_score_events_id_seq OWNED BY public.pulse_score_events.id;


--
-- Name: pulse_score_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pulse_score_settings (
    user_id uuid NOT NULL,
    include_manual_income boolean DEFAULT true NOT NULL,
    include_manual_expenses boolean DEFAULT true NOT NULL,
    include_recurring_income boolean DEFAULT true NOT NULL,
    include_recurring_expenses boolean DEFAULT true NOT NULL,
    include_oxsteed_income boolean DEFAULT true NOT NULL,
    include_predicted_jobs boolean DEFAULT true NOT NULL,
    include_business_pl boolean DEFAULT true NOT NULL,
    include_pending_invoices boolean DEFAULT true NOT NULL,
    include_tax_obligations boolean DEFAULT true NOT NULL,
    include_home_maintenance boolean DEFAULT true NOT NULL,
    include_car_care boolean DEFAULT true NOT NULL,
    include_personal_care boolean DEFAULT true NOT NULL,
    include_tool_rentals boolean DEFAULT true NOT NULL,
    include_planned_needs boolean DEFAULT true NOT NULL,
    include_debt_obligations boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.pulse_score_settings OWNER TO baseline_fixture_owner;

--
-- Name: purchase_order_destination_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.purchase_order_destination_private (
    purchase_order_id integer NOT NULL,
    destination_address_encrypted text NOT NULL
);


ALTER TABLE public.purchase_order_destination_private OWNER TO baseline_fixture_owner;

--
-- Name: TABLE purchase_order_destination_private; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.purchase_order_destination_private IS 'Source-disabled typed direct buyer PO address; linked scope/financial retention and all readers pending.';


--
-- Name: purchase_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.purchase_orders (
    id integer NOT NULL,
    reference character varying(40) NOT NULL,
    sourcing_request_id integer,
    pooled_order_id integer,
    supplier_id integer NOT NULL,
    supplier_product_id integer,
    supplier_quote_id integer,
    lane_id integer NOT NULL,
    buyer_user_id uuid,
    buyer_business_id integer,
    status public.purchase_order_status DEFAULT 'draft'::public.purchase_order_status,
    qty_ordered integer NOT NULL,
    unit_cost_usd numeric(12,4) NOT NULL,
    total_product_usd numeric(14,2),
    origin_handling_usd numeric(10,2) DEFAULT 0,
    sourcing_fee_usd numeric(10,2) DEFAULT 0,
    oxsteed_markup_usd numeric(10,2) DEFAULT 0,
    freight_est_usd numeric(10,2) DEFAULT 0,
    customs_admin_usd numeric(10,2) DEFAULT 0,
    warehouse_fee_usd numeric(10,2) DEFAULT 0,
    last_mile_usd numeric(10,2) DEFAULT 0,
    risk_surcharge_usd numeric(10,2) DEFAULT 0,
    total_landed_usd numeric(14,2),
    deposit_due_usd numeric(12,2),
    deposit_paid_usd numeric(12,2) DEFAULT 0,
    deposit_paid_at timestamp with time zone,
    final_due_usd numeric(12,2),
    final_paid_usd numeric(12,2) DEFAULT 0,
    final_paid_at timestamp with time zone,
    currency character(3) DEFAULT 'USD'::bpchar,
    freight_option public.freight_option,
    incoterms character varying(10),
    payment_terms character varying(100),
    production_notes text,
    shipping_notes text,
    expected_production_complete date,
    expected_ship_date date,
    expected_arrival_date date,
    destination_country character(2),
    destination_address text,
    assigned_coordinator uuid,
    approved_by uuid,
    approved_at timestamp with time zone,
    placed_with_supplier_at timestamp with time zone,
    notes text,
    internal_notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deposit_paid_cents integer DEFAULT 0 NOT NULL,
    final_paid_cents integer DEFAULT 0 NOT NULL,
    CONSTRAINT purchase_orders_paid_cents_nonneg CHECK (((deposit_paid_cents >= 0) AND (final_paid_cents >= 0)))
);


ALTER TABLE public.purchase_orders OWNER TO baseline_fixture_owner;

--
-- Name: purchase_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.purchase_orders_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.purchase_orders_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: purchase_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.purchase_orders_id_seq OWNED BY public.purchase_orders.id;


--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    active boolean DEFAULT true,
    expiration_time bigint,
    device_label text,
    failure_count integer DEFAULT 0 NOT NULL,
    last_failure_at timestamp with time zone
);


ALTER TABLE public.push_subscriptions OWNER TO baseline_fixture_owner;

--
-- Name: qr_code_downloads; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.qr_code_downloads (
    id bigint NOT NULL,
    qr_code_id bigint NOT NULL,
    user_id uuid NOT NULL,
    download_format character varying(10) NOT NULL,
    ip_hash character varying(64),
    user_agent_hash character varying(64),
    downloaded_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT valid_download_format CHECK (((download_format)::text = ANY ((ARRAY['png'::character varying, 'svg'::character varying])::text[])))
);


ALTER TABLE public.qr_code_downloads OWNER TO baseline_fixture_owner;

--
-- Name: qr_code_downloads_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.qr_code_downloads_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.qr_code_downloads_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: qr_code_downloads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.qr_code_downloads_id_seq OWNED BY public.qr_code_downloads.id;


--
-- Name: qr_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.qr_codes (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    title character varying(255) NOT NULL,
    url text NOT NULL,
    logo_url text,
    dot_color character varying(7) DEFAULT '#000000'::character varying,
    background_color character varying(7) DEFAULT '#ffffff'::character varying,
    dot_style character varying(50) DEFAULT 'square'::character varying,
    size integer DEFAULT 300,
    image_url text,
    image_format character varying(10) DEFAULT 'png'::character varying,
    download_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    workspace character varying(32) DEFAULT 'custom'::character varying NOT NULL,
    template_key character varying(64) DEFAULT 'custom'::character varying NOT NULL,
    label_data jsonb DEFAULT '{}'::jsonb NOT NULL,
    code_type character varying(16) DEFAULT 'qr'::character varying NOT NULL,
    CONSTRAINT valid_dot_style CHECK (((dot_style)::text = ANY ((ARRAY['square'::character varying, 'rounded'::character varying, 'dots'::character varying, 'classy'::character varying, 'classy-rounded'::character varying])::text[]))),
    CONSTRAINT valid_format CHECK (((image_format)::text = ANY ((ARRAY['png'::character varying, 'svg'::character varying])::text[]))),
    CONSTRAINT valid_size CHECK (((size >= 100) AND (size <= 1000)))
);


ALTER TABLE public.qr_codes OWNER TO baseline_fixture_owner;

--
-- Name: qr_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.qr_codes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.qr_codes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: qr_codes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.qr_codes_id_seq OWNED BY public.qr_codes.id;


--
-- Name: qr_export_purchases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.qr_export_purchases (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    qr_key character varying(64) NOT NULL,
    format character varying(32) NOT NULL,
    stripe_checkout_session_id character varying(255) NOT NULL,
    stripe_payment_intent_id character varying(255),
    amount_cents integer DEFAULT 100 NOT NULL,
    currency character varying(3) DEFAULT 'usd'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT qr_export_purchases_amount CHECK ((amount_cents = 100)),
    CONSTRAINT qr_export_purchases_currency CHECK (((currency)::text = 'usd'::text)),
    CONSTRAINT qr_export_purchases_format CHECK (((format)::text = ANY ((ARRAY['png'::character varying, 'svg'::character varying, 'promo-png'::character varying, 'promo-svg'::character varying])::text[]))),
    CONSTRAINT qr_export_purchases_qr_key_format CHECK (((qr_key)::text ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT qr_export_purchases_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'paid'::character varying, 'expired'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.qr_export_purchases OWNER TO baseline_fixture_owner;

--
-- Name: qr_export_purchases_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.qr_export_purchases_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.qr_export_purchases_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: qr_export_purchases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.qr_export_purchases_id_seq OWNED BY public.qr_export_purchases.id;


--
-- Name: qr_payment_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.qr_payment_codes (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    owner_user_id uuid NOT NULL,
    code text NOT NULL,
    label character varying(80) NOT NULL,
    amount_cents integer,
    currency character varying(3) DEFAULT 'usd'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deactivated_at timestamp with time zone,
    CONSTRAINT qr_payment_codes_amount_ck CHECK (((amount_cents IS NULL) OR (amount_cents >= 100)))
);


ALTER TABLE public.qr_payment_codes OWNER TO baseline_fixture_owner;

--
-- Name: qr_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.qr_payments (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    qr_code_id uuid NOT NULL,
    stripe_checkout_session_id text,
    stripe_payment_intent_id text,
    amount_cents integer NOT NULL,
    platform_fee_cents integer DEFAULT 0 NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    payer_email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    succeeded_at timestamp with time zone,
    client_request_id text,
    checkout_url text,
    request_fingerprint text,
    payment_method text DEFAULT 'stripe'::text NOT NULL,
    CONSTRAINT qr_payments_payment_method_check CHECK ((payment_method = ANY (ARRAY['stripe'::text, 'oxsteed_credit'::text]))),
    CONSTRAINT qr_payments_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'succeeded'::character varying, 'expired'::character varying, 'failed'::character varying, 'paid'::character varying])::text[])))
);


ALTER TABLE public.qr_payments OWNER TO baseline_fixture_owner;

--
-- Name: queue_analytics_snapshots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.queue_analytics_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    snapshot_time timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    queue_length integer DEFAULT 0,
    avg_wait_time_seconds integer,
    longest_wait_time_seconds integer,
    conversations_waiting_by_priority jsonb,
    agents_available integer DEFAULT 0,
    agents_busy integer DEFAULT 0,
    agents_on_break integer DEFAULT 0,
    agents_offline integer DEFAULT 0,
    estimated_wait_next_customer_seconds integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.queue_analytics_snapshots OWNER TO baseline_fixture_owner;

--
-- Name: queue_closure_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.queue_closure_events (
    id bigint NOT NULL,
    queue character varying(20) NOT NULL,
    item_id text NOT NULL,
    event_type character varying(40) NOT NULL,
    actor_id uuid,
    from_owner_id uuid,
    to_owner_id uuid,
    reason text,
    closing_note text,
    money_reference text,
    band smallint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    root_cause text,
    CONSTRAINT queue_closure_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['closed'::character varying, 'reopened'::character varying, 'reassigned'::character varying, 'escalated'::character varying, 'verified'::character varying, 'owner_action'::character varying])::text[]))),
    CONSTRAINT queue_closure_events_queue_check CHECK (((queue)::text = ANY ((ARRAY['support'::character varying, 'incident'::character varying, 'compliance'::character varying])::text[])))
);


ALTER TABLE public.queue_closure_events OWNER TO baseline_fixture_owner;

--
-- Name: queue_closure_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.queue_closure_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.queue_closure_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: queue_closure_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.queue_closure_events_id_seq OWNED BY public.queue_closure_events.id;


--
-- Name: queue_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.queue_events (
    id bigint NOT NULL,
    queue_id uuid NOT NULL,
    business_id integer,
    conversation_id uuid NOT NULL,
    event_type character varying(50),
    from_agent_id uuid,
    to_agent_id uuid,
    event_reason text,
    routing_rule_applied character varying(100),
    wait_time_seconds integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.queue_events OWNER TO baseline_fixture_owner;

--
-- Name: queue_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.queue_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.queue_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: queue_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.queue_events_id_seq OWNED BY public.queue_events.id;


--
-- Name: quote_request_crew; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.quote_request_crew (
    quote_request_id bigint NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.quote_request_crew OWNER TO baseline_fixture_owner;

--
-- Name: quote_request_services; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.quote_request_services (
    id bigint NOT NULL,
    quote_request_id bigint NOT NULL,
    service_id uuid NOT NULL,
    service_name character varying(120) NOT NULL,
    category_slug character varying(100) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.quote_request_services OWNER TO baseline_fixture_owner;

--
-- Name: quote_request_services_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.quote_request_services_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.quote_request_services_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: quote_request_services_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.quote_request_services_id_seq OWNED BY public.quote_request_services.id;


--
-- Name: quote_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.quote_requests (
    id bigint NOT NULL,
    user_id uuid,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    email character varying(255) NOT NULL,
    phone character varying(40),
    company_name character varying(200),
    service_category character varying(120) NOT NULL,
    service_location character varying(200) NOT NULL,
    budget_range character varying(80),
    timeline character varying(120),
    preferred_contact_method character varying(20) DEFAULT 'email'::character varying NOT NULL,
    details text NOT NULL,
    status character varying(32) DEFAULT 'new'::character varying NOT NULL,
    admin_notes text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    quote_amount_cents integer,
    quote_currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    preferred_date date,
    preferred_time_window character varying(80),
    service_address text,
    service_city character varying(120),
    on_site_contact_name character varying(120),
    on_site_contact_phone character varying(40),
    access_notes text,
    scheduled_start_at timestamp with time zone,
    scheduled_end_at timestamp with time zone,
    payment_status character varying(24) DEFAULT 'unpaid'::character varying NOT NULL,
    payment_method character varying(40),
    payment_reference character varying(120),
    proof_attachment jsonb,
    proof_link text,
    proof_received_at timestamp with time zone,
    accepted_at timestamp with time zone,
    completed_at timestamp with time zone,
    closed_at timestamp with time zone,
    public_reference character varying(40) DEFAULT ('DQ-'::text || upper(substr(md5(((random())::text || (clock_timestamp())::text)), 1, 24))) NOT NULL,
    service_zip_code character varying(20),
    assigned_to uuid,
    assigned_at timestamp with time zone,
    response_deadline timestamp with time zone,
    deadline_notice_sent_at timestamp with time zone,
    CONSTRAINT quote_requests_payment_status_check CHECK (((payment_status)::text = ANY ((ARRAY['unpaid'::character varying, 'proof_submitted'::character varying, 'confirmed'::character varying, 'partially_paid'::character varying, 'paid'::character varying, 'disputed'::character varying, 'refunded'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT quote_requests_preferred_contact_method_check CHECK (((preferred_contact_method)::text = ANY ((ARRAY['email'::character varying, 'phone'::character varying, 'text'::character varying, 'either'::character varying])::text[]))),
    CONSTRAINT quote_requests_status_check CHECK (((status)::text = ANY ((ARRAY['new'::character varying, 'reviewing'::character varying, 'quoted'::character varying, 'contacted'::character varying, 'accepted'::character varying, 'scheduled'::character varying, 'en_route'::character varying, 'started'::character varying, 'waiting_customer'::character varying, 'completed'::character varying, 'closed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.quote_requests OWNER TO baseline_fixture_owner;

--
-- Name: quote_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.quote_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.quote_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: quote_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.quote_requests_id_seq OWNED BY public.quote_requests.id;


--
-- Name: recommendation_dismissals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.recommendation_dismissals (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    recommendation_id character varying(160) NOT NULL,
    dismissed_until timestamp with time zone DEFAULT (now() + '14 days'::interval) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.recommendation_dismissals OWNER TO baseline_fixture_owner;

--
-- Name: recommendation_dismissals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.recommendation_dismissals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.recommendation_dismissals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: recommendation_dismissals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.recommendation_dismissals_id_seq OWNED BY public.recommendation_dismissals.id;


--
-- Name: reconciliation_exceptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.reconciliation_exceptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    domain text NOT NULL,
    reference_id text NOT NULL,
    severity text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    owner_admin_id uuid,
    summary text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    source_run_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT reconciliation_exceptions_domain_check CHECK ((domain = ANY (ARRAY['credit'::text, 'payment_refund'::text, 'marketplace_refund'::text, 'external_refund'::text, 'payout_settlement'::text, 'credit_external'::text, 'chargeback_evidence'::text, 'webhook_receipt'::text, 'payment_capture'::text, 'payment_authorization'::text, 'dispute_financials'::text]))),
    CONSTRAINT reconciliation_exceptions_severity_check CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'critical'::text]))),
    CONSTRAINT reconciliation_exceptions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'resolved'::text])))
);


ALTER TABLE public.reconciliation_exceptions OWNER TO baseline_fixture_owner;

--
-- Name: recurring_booking_subscriptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.recurring_booking_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    service_name character varying(255) NOT NULL,
    frequency character varying(20) NOT NULL,
    preferred_day character varying(20),
    preferred_time time without time zone,
    notes text,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    next_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT recurring_booking_subscriptions_frequency_check CHECK (((frequency)::text = ANY ((ARRAY['weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying])::text[]))),
    CONSTRAINT recurring_booking_subscriptions_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'paused'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.recurring_booking_subscriptions OWNER TO baseline_fixture_owner;

--
-- Name: recurring_service_schedules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.recurring_service_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id integer NOT NULL,
    staff_id uuid,
    recurrence_pattern character varying(50) NOT NULL,
    day_of_week integer,
    day_of_month integer,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    repeat_until date,
    is_active boolean DEFAULT true,
    max_attendees integer,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT recurring_service_schedules_day_of_month_check CHECK (((day_of_month >= 1) AND (day_of_month <= 31))),
    CONSTRAINT recurring_service_schedules_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6))),
    CONSTRAINT recurring_service_schedules_recurrence_pattern_check CHECK (((recurrence_pattern)::text = ANY ((ARRAY['weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying, 'daily'::character varying])::text[]))),
    CONSTRAINT valid_time_range CHECK ((start_time < end_time))
);


ALTER TABLE public.recurring_service_schedules OWNER TO baseline_fixture_owner;

--
-- Name: reengagement_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.reengagement_log (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    trigger_job_id uuid,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.reengagement_log OWNER TO baseline_fixture_owner;

--
-- Name: reengagement_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.reengagement_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.reengagement_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: reengagement_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.reengagement_log_id_seq OWNED BY public.reengagement_log.id;


--
-- Name: region_geo_source_switches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.region_geo_source_switches (
    id bigint NOT NULL,
    from_source text NOT NULL,
    to_source text NOT NULL,
    mode text NOT NULL,
    diff jsonb NOT NULL,
    coverage jsonb NOT NULL,
    source_version text,
    notice_id bigint,
    performed_by uuid,
    performed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT region_geo_source_switches_mode_check CHECK ((mode = ANY (ARRAY['dry_run'::text, 'switch'::text, 'rollback'::text]))),
    CONSTRAINT region_geo_source_switches_to_source_check CHECK ((to_source = ANY (ARRAY['direct_geocode_cache'::text, 'geo_postal_centroids'::text])))
);


ALTER TABLE public.region_geo_source_switches OWNER TO baseline_fixture_owner;

--
-- Name: region_geo_source_switches_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.region_geo_source_switches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.region_geo_source_switches_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: region_geo_source_switches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.region_geo_source_switches_id_seq OWNED BY public.region_geo_source_switches.id;


--
-- Name: release_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.release_history (
    id bigint NOT NULL,
    version text NOT NULL,
    commit_sha text NOT NULL,
    status text DEFAULT 'deployed'::text NOT NULL,
    deployed_at timestamp with time zone DEFAULT now() NOT NULL,
    deployed_by uuid,
    notes text,
    source text DEFAULT 'manual'::text NOT NULL,
    CONSTRAINT release_history_source_check CHECK ((source = ANY (ARRAY['manual'::text, 'auto'::text]))),
    CONSTRAINT release_history_status_check CHECK ((status = ANY (ARRAY['deployed'::text, 'rolled_back'::text, 'failed'::text])))
);


ALTER TABLE public.release_history OWNER TO baseline_fixture_owner;

--
-- Name: release_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.release_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.release_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: release_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.release_history_id_seq OWNED BY public.release_history.id;


--
-- Name: restaurant_accounting_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_accounting_documents (
    id uuid NOT NULL,
    export_id bigint NOT NULL,
    document_date date NOT NULL,
    payload jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    external_id text,
    attempted_at timestamp with time zone,
    posted_at timestamp with time zone,
    error_code text,
    CONSTRAINT restaurant_accounting_documents_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'posted'::text, 'requires_reconciliation'::text, 'failed'::text])))
);


ALTER TABLE public.restaurant_accounting_documents OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_accounting_exports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_accounting_exports (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    integration_id bigint NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    currency_code character varying(3) NOT NULL,
    idempotency_key character varying(180) NOT NULL,
    status character varying(28) DEFAULT 'pending'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    external_batch_id character varying(180),
    last_error text,
    attempts integer DEFAULT 0 NOT NULL,
    lease_token uuid,
    leased_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_accounting_exports_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT restaurant_accounting_exports_check CHECK ((period_from <= period_to)),
    CONSTRAINT restaurant_accounting_exports_currency_code_check CHECK (((currency_code)::text ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT restaurant_accounting_exports_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sending'::character varying, 'posted'::character varying, 'failed'::character varying, 'requires_reconciliation'::character varying])::text[])))
);


ALTER TABLE public.restaurant_accounting_exports OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_accounting_exports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_accounting_exports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_accounting_exports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_accounting_exports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_accounting_exports_id_seq OWNED BY public.restaurant_accounting_exports.id;


--
-- Name: restaurant_accounting_integrations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_accounting_integrations (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    provider character varying(20) NOT NULL,
    status character varying(20) DEFAULT 'disconnected'::character varying NOT NULL,
    external_company_id character varying(180),
    access_token_ref text,
    refresh_token_ref text,
    token_expires_at timestamp with time zone,
    account_mapping jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_export_at timestamp with time zone,
    last_error text,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    credentials_ciphertext text,
    credential_version integer DEFAULT 0 NOT NULL,
    credential_lease uuid,
    credential_lease_until timestamp with time zone,
    CONSTRAINT restaurant_accounting_integrations_provider_check CHECK (((provider)::text = ANY ((ARRAY['quickbooks'::character varying, 'xero'::character varying])::text[]))),
    CONSTRAINT restaurant_accounting_integrations_status_check CHECK (((status)::text = ANY ((ARRAY['disconnected'::character varying, 'configured'::character varying, 'active'::character varying, 'paused'::character varying, 'error'::character varying])::text[])))
);


ALTER TABLE public.restaurant_accounting_integrations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_accounting_integrations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_accounting_integrations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_accounting_integrations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_accounting_integrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_accounting_integrations_id_seq OWNED BY public.restaurant_accounting_integrations.id;


--
-- Name: restaurant_accounting_oauth_states; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_accounting_oauth_states (
    state_hash text NOT NULL,
    integration_id bigint NOT NULL,
    user_id uuid NOT NULL,
    redirect_uri text NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '00:10:00'::interval) NOT NULL,
    consumed_at timestamp with time zone
);


ALTER TABLE public.restaurant_accounting_oauth_states OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_announcement_acks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_announcement_acks (
    announcement_id bigint NOT NULL,
    user_id uuid NOT NULL,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_announcement_acks OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_announcements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_announcements (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    author_user_id uuid NOT NULL,
    title text NOT NULL,
    body text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_announcements OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_announcements_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_announcements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_announcements_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_announcements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_announcements_id_seq OWNED BY public.restaurant_announcements.id;


--
-- Name: restaurant_app_devices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_app_devices (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    app_key character varying(32) NOT NULL,
    device_name character varying(160) NOT NULL,
    mode character varying(64),
    pairing_code character varying(24),
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    paired_by uuid,
    last_seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL,
    last_kitchen_event_id bigint DEFAULT 0 NOT NULL,
    last_sync_at timestamp with time zone,
    sync_status character varying(24) DEFAULT 'healthy'::character varying NOT NULL,
    sync_error text,
    pairing_code_expires_at timestamp with time zone,
    paired_at timestamp with time zone,
    device_token_hash character varying(64),
    config_version integer DEFAULT 1 NOT NULL,
    app_version character varying(80),
    platform character varying(80),
    telemetry jsonb DEFAULT '{}'::jsonb NOT NULL,
    device_token_expires_at timestamp with time zone DEFAULT (now() + '90 days'::interval),
    applied_config_version integer DEFAULT 0 NOT NULL,
    screen_cursor bigint DEFAULT 0 NOT NULL,
    pending_operations integer DEFAULT 0 NOT NULL,
    pairing_code_hash character varying(64),
    last_seen_ip_hash character varying(64),
    last_seen_platform character varying(80),
    CONSTRAINT restaurant_app_devices_app_key_check CHECK (((app_key)::text = ANY ((ARRAY['manager'::character varying, 'pos'::character varying, 'kitchen'::character varying, 'display'::character varying, 'inventory'::character varying, 'crew'::character varying, 'runner'::character varying, 'restaurant'::character varying, 'credit_kiosk'::character varying, 'hub'::character varying, 'printer'::character varying])::text[]))),
    CONSTRAINT restaurant_app_devices_config_version_check CHECK ((config_version >= 1)),
    CONSTRAINT restaurant_app_devices_last_kitchen_event_id_check CHECK ((last_kitchen_event_id >= 0)),
    CONSTRAINT restaurant_app_devices_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'paired'::character varying, 'disabled'::character varying])::text[]))),
    CONSTRAINT restaurant_app_devices_sync_status_check CHECK (((sync_status)::text = ANY ((ARRAY['healthy'::character varying, 'degraded'::character varying, 'error'::character varying])::text[])))
);


ALTER TABLE public.restaurant_app_devices OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_app_devices_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_app_devices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_app_devices_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_app_devices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_app_devices_id_seq OWNED BY public.restaurant_app_devices.id;


--
-- Name: restaurant_audit_findings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_audit_findings (
    id bigint NOT NULL,
    audit_id bigint NOT NULL,
    item_id bigint,
    severity character varying(20) DEFAULT 'medium'::character varying NOT NULL,
    note text NOT NULL,
    photo_url text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    client_key text,
    CONSTRAINT restaurant_audit_findings_severity_check CHECK (((severity)::text = ANY ((ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying, 'critical'::character varying])::text[])))
);


ALTER TABLE public.restaurant_audit_findings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audit_findings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_audit_findings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_audit_findings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audit_findings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_audit_findings_id_seq OWNED BY public.restaurant_audit_findings.id;


--
-- Name: restaurant_audit_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_audit_items (
    id bigint NOT NULL,
    template_id bigint NOT NULL,
    label character varying(255) NOT NULL,
    instructions text,
    max_score integer DEFAULT 5 NOT NULL,
    weight numeric DEFAULT 1 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    CONSTRAINT restaurant_audit_items_max_score_check CHECK ((max_score > 0)),
    CONSTRAINT restaurant_audit_items_weight_check CHECK ((weight > (0)::numeric))
);


ALTER TABLE public.restaurant_audit_items OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audit_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_audit_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_audit_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audit_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_audit_items_id_seq OWNED BY public.restaurant_audit_items.id;


--
-- Name: restaurant_audit_scores; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_audit_scores (
    id bigint NOT NULL,
    audit_id bigint NOT NULL,
    item_id bigint,
    label character varying(255) NOT NULL,
    score integer DEFAULT 0 NOT NULL,
    max_score integer DEFAULT 5 NOT NULL,
    weight numeric DEFAULT 1 NOT NULL,
    note text,
    CONSTRAINT restaurant_audit_scores_max_score_check CHECK ((max_score > 0)),
    CONSTRAINT restaurant_audit_scores_score_check CHECK ((score >= 0)),
    CONSTRAINT restaurant_audit_scores_weight_check CHECK ((weight > (0)::numeric))
);


ALTER TABLE public.restaurant_audit_scores OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audit_scores_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_audit_scores_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_audit_scores_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audit_scores_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_audit_scores_id_seq OWNED BY public.restaurant_audit_scores.id;


--
-- Name: restaurant_audit_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_audit_templates (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    name character varying(160) NOT NULL,
    category character varying(40) DEFAULT 'general'::character varying NOT NULL,
    description text,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    CONSTRAINT restaurant_audit_templates_category_check CHECK (((category)::text = ANY ((ARRAY['general'::character varying, 'kitchen'::character varying, 'front_of_house'::character varying, 'cleaning'::character varying, 'food_safety'::character varying, 'safety'::character varying])::text[])))
);


ALTER TABLE public.restaurant_audit_templates OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audit_templates_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_audit_templates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_audit_templates_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audit_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_audit_templates_id_seq OWNED BY public.restaurant_audit_templates.id;


--
-- Name: restaurant_audits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_audits (
    id bigint NOT NULL,
    template_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    status character varying(20) DEFAULT 'in_progress'::character varying NOT NULL,
    business_day date DEFAULT CURRENT_DATE NOT NULL,
    auditor_id uuid,
    total_score numeric DEFAULT 0 NOT NULL,
    max_score numeric DEFAULT 0 NOT NULL,
    notes text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    location_id bigint,
    snapshot_items jsonb,
    CONSTRAINT audit_snapshot_array_check CHECK (((snapshot_items IS NULL) OR (jsonb_typeof(snapshot_items) = 'array'::text))),
    CONSTRAINT restaurant_audits_status_check CHECK (((status)::text = ANY ((ARRAY['in_progress'::character varying, 'completed'::character varying, 'abandoned'::character varying])::text[])))
);


ALTER TABLE public.restaurant_audits OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audits_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_audits_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_audits_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_audits_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_audits_id_seq OWNED BY public.restaurant_audits.id;


--
-- Name: restaurant_brand_menu_rollouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_brand_menu_rollouts (
    id bigint NOT NULL,
    brand_id bigint NOT NULL,
    source_restaurant_id bigint NOT NULL,
    status character varying(24) DEFAULT 'pilot'::character varying NOT NULL,
    pilot_restaurant_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    target_restaurant_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    source_menu_item_ids bigint[],
    price_cents integer,
    is_available boolean,
    idempotency_key character varying(200) NOT NULL,
    stage_results jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_brand_menu_rollouts_pilot_restaurant_ids_check CHECK ((cardinality(pilot_restaurant_ids) >= 1)),
    CONSTRAINT restaurant_brand_menu_rollouts_status_check CHECK (((status)::text = ANY ((ARRAY['pilot'::character varying, 'rolled_out'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT restaurant_brand_menu_rollouts_target_restaurant_ids_check CHECK ((cardinality(target_restaurant_ids) >= 1))
);


ALTER TABLE public.restaurant_brand_menu_rollouts OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_brand_menu_rollouts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_brand_menu_rollouts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_brand_menu_rollouts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_brand_menu_rollouts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_brand_menu_rollouts_id_seq OWNED BY public.restaurant_brand_menu_rollouts.id;


--
-- Name: restaurant_brands; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_brands (
    id bigint NOT NULL,
    name character varying(160) NOT NULL,
    slug character varying(120) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    logo_url text,
    owner_user_id uuid,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_brands_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.restaurant_brands OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_brands_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_brands_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_brands_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_brands_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_brands_id_seq OWNED BY public.restaurant_brands.id;


--
-- Name: restaurant_break_attestations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_break_attestations (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    time_entry_id bigint NOT NULL,
    entry_date date NOT NULL,
    location_id bigint,
    meal_break_taken boolean NOT NULL,
    rest_break_taken boolean DEFAULT false NOT NULL,
    waived boolean DEFAULT false NOT NULL,
    waiver_reason text,
    attested_at timestamp with time zone DEFAULT now() NOT NULL,
    attested_by uuid,
    disputed boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_break_attestations_check CHECK ((NOT (meal_break_taken AND waived))),
    CONSTRAINT restaurant_break_attestations_check1 CHECK (((NOT waived) OR ((waiver_reason IS NOT NULL) AND (length(TRIM(BOTH FROM waiver_reason)) > 0))))
);


ALTER TABLE public.restaurant_break_attestations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_break_attestations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_break_attestations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_break_attestations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_break_attestations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_break_attestations_id_seq OWNED BY public.restaurant_break_attestations.id;


--
-- Name: restaurant_channel_pauses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_channel_pauses (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    channel character varying(16) NOT NULL,
    reason text NOT NULL,
    paused_until timestamp with time zone NOT NULL,
    open_order_count integer DEFAULT 0 NOT NULL,
    open_orders_acknowledged boolean DEFAULT false NOT NULL,
    created_by uuid,
    cleared_at timestamp with time zone,
    cleared_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_channel_pauses_channel_check CHECK (((channel)::text = ANY ((ARRAY['online'::character varying, 'in_store'::character varying, 'marketplace'::character varying])::text[]))),
    CONSTRAINT restaurant_channel_pauses_open_order_count_check CHECK ((open_order_count >= 0)),
    CONSTRAINT restaurant_channel_pauses_reason_check CHECK (((char_length(btrim(reason)) >= 3) AND (char_length(btrim(reason)) <= 500)))
);


ALTER TABLE public.restaurant_channel_pauses OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_channel_pauses_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_channel_pauses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_channel_pauses_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_channel_pauses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_channel_pauses_id_seq OWNED BY public.restaurant_channel_pauses.id;


--
-- Name: restaurant_checklist_run_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_checklist_run_items (
    id bigint NOT NULL,
    run_id bigint NOT NULL,
    task_id bigint,
    label character varying(255) NOT NULL,
    requires_note boolean DEFAULT false NOT NULL,
    is_done boolean DEFAULT false NOT NULL,
    note text,
    done_by uuid,
    done_at timestamp with time zone,
    sort_order integer DEFAULT 0 NOT NULL,
    instructions text
);


ALTER TABLE public.restaurant_checklist_run_items OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_checklist_run_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_checklist_run_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_checklist_run_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_checklist_run_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_checklist_run_items_id_seq OWNED BY public.restaurant_checklist_run_items.id;


--
-- Name: restaurant_checklist_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_checklist_runs (
    id bigint NOT NULL,
    checklist_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    status character varying(20) DEFAULT 'in_progress'::character varying NOT NULL,
    business_day date DEFAULT CURRENT_DATE NOT NULL,
    started_by uuid,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    completed_by uuid,
    total_tasks integer DEFAULT 0 NOT NULL,
    completed_tasks integer DEFAULT 0 NOT NULL,
    notes text,
    location_id bigint,
    idempotency_key character varying(180),
    CONSTRAINT restaurant_checklist_runs_status_check CHECK (((status)::text = ANY ((ARRAY['in_progress'::character varying, 'completed'::character varying, 'abandoned'::character varying])::text[])))
);


ALTER TABLE public.restaurant_checklist_runs OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_checklist_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_checklist_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_checklist_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_checklist_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_checklist_runs_id_seq OWNED BY public.restaurant_checklist_runs.id;


--
-- Name: restaurant_checklist_tasks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_checklist_tasks (
    id bigint NOT NULL,
    checklist_id bigint NOT NULL,
    label character varying(255) NOT NULL,
    instructions text,
    requires_note boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_checklist_tasks OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_checklist_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_checklist_tasks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_checklist_tasks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_checklist_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_checklist_tasks_id_seq OWNED BY public.restaurant_checklist_tasks.id;


--
-- Name: restaurant_checklists; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_checklists (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    name character varying(160) NOT NULL,
    checklist_type character varying(24) DEFAULT 'opening'::character varying NOT NULL,
    description text,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    CONSTRAINT restaurant_checklists_checklist_type_check CHECK (((checklist_type)::text = ANY ((ARRAY['opening'::character varying, 'closing'::character varying, 'cleaning'::character varying, 'food_safety'::character varying, 'custom'::character varying])::text[])))
);


ALTER TABLE public.restaurant_checklists OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_checklists_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_checklists_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_checklists_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_checklists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_checklists_id_seq OWNED BY public.restaurant_checklists.id;


--
-- Name: restaurant_closure_order_dispositions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_closure_order_dispositions (
    id bigint NOT NULL,
    closure_id bigint NOT NULL,
    order_id bigint NOT NULL,
    disposition character varying(20) NOT NULL,
    note text,
    decided_by uuid,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_closure_order_dispositions_disposition_check CHECK (((disposition)::text = ANY ((ARRAY['hand_off'::character varying, 'finish'::character varying, 'transfer'::character varying, 'cancel'::character varying])::text[])))
);


ALTER TABLE public.restaurant_closure_order_dispositions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_closure_order_dispositions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_closure_order_dispositions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_closure_order_dispositions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_closure_order_dispositions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_closure_order_dispositions_id_seq OWNED BY public.restaurant_closure_order_dispositions.id;


--
-- Name: restaurant_connect_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_connect_accounts (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    stripe_account_id character varying(255) NOT NULL,
    charges_enabled boolean DEFAULT false NOT NULL,
    payouts_enabled boolean DEFAULT false NOT NULL,
    onboarding_complete boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_connect_accounts OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_connect_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_connect_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_connect_accounts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_connect_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_connect_accounts_id_seq OWNED BY public.restaurant_connect_accounts.id;


--
-- Name: restaurant_corrective_actions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_corrective_actions (
    id bigint NOT NULL,
    finding_id bigint NOT NULL,
    audit_id bigint NOT NULL,
    description text NOT NULL,
    assignee_id uuid,
    due_at timestamp with time zone,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    resolved_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_corrective_actions_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'in_progress'::character varying, 'resolved'::character varying, 'verified'::character varying])::text[])))
);


ALTER TABLE public.restaurant_corrective_actions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_corrective_actions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_corrective_actions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_corrective_actions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_corrective_actions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_corrective_actions_id_seq OWNED BY public.restaurant_corrective_actions.id;


--
-- Name: restaurant_credit_approvals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_credit_approvals (
    restaurant_id bigint NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    approved_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revocation_reason character varying(500),
    grace_period_ends_at timestamp with time zone,
    migrated_at timestamp with time zone,
    updated_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    funding_method character varying(20),
    funding_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    funding_proof_url character varying(2000),
    funding_reference character varying(160),
    funded_at timestamp with time zone,
    CONSTRAINT restaurant_credit_approvals_funding_method_check CHECK (((funding_method)::text = ANY ((ARRAY['stripe'::character varying, 'manual'::character varying])::text[]))),
    CONSTRAINT restaurant_credit_approvals_funding_status_check CHECK (((funding_status)::text = ANY ((ARRAY['pending'::character varying, 'funded'::character varying])::text[]))),
    CONSTRAINT restaurant_credit_approvals_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'suspended'::character varying, 'revoked'::character varying])::text[])))
);


ALTER TABLE public.restaurant_credit_approvals OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_conversion_policy; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_credit_conversion_policy (
    restaurant_id bigint NOT NULL,
    allow_restaurant_to_oxsteed boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by_user_id bigint
);


ALTER TABLE public.restaurant_credit_conversion_policy OWNER TO baseline_fixture_owner;

--
-- Name: TABLE restaurant_credit_conversion_policy; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.restaurant_credit_conversion_policy IS 'Per-restaurant allowlist for from_restaurant credit conversions (restaurant credit -> OxSteed Credit). A missing row or FALSE denies the conversion; only OxSteed-controlled restaurants are enabled, via maker-checker admin approval.';


--
-- Name: restaurant_credit_derisks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_credit_derisks (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    derisked_at timestamp with time zone DEFAULT now() NOT NULL,
    operator_id uuid,
    CONSTRAINT restaurant_credit_derisks_amount_cents_check CHECK ((amount_cents > 0))
);


ALTER TABLE public.restaurant_credit_derisks OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_derisks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_credit_derisks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_credit_derisks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_derisks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_credit_derisks_id_seq OWNED BY public.restaurant_credit_derisks.id;


--
-- Name: restaurant_credit_exposure; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_credit_exposure (
    restaurant_id bigint NOT NULL,
    outstanding_cents bigint DEFAULT 0 NOT NULL,
    cap_cents bigint DEFAULT 10000 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_credit_exposure_cap_cents_check CHECK ((cap_cents > 0)),
    CONSTRAINT restaurant_credit_exposure_outstanding_cents_check CHECK ((outstanding_cents >= 0))
);


ALTER TABLE public.restaurant_credit_exposure OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_funding_submissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_credit_funding_submissions (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) NOT NULL,
    proof_url character varying(2000),
    reference character varying(160),
    note character varying(500),
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    verified_by_user_id uuid,
    verified_at timestamp with time zone,
    rejection_reason character varying(500),
    idempotency_key character varying(120) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_credit_funding_submissions_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_credit_funding_submissions_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'verified'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.restaurant_credit_funding_submissions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_funding_submissions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_credit_funding_submissions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_credit_funding_submissions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_funding_submissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_credit_funding_submissions_id_seq OWNED BY public.restaurant_credit_funding_submissions.id;


--
-- Name: restaurant_credit_migrations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_credit_migrations (
    id bigint NOT NULL,
    customer_id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    wallet_ledger_entry_id bigint,
    status character varying(20) DEFAULT 'completed'::character varying NOT NULL,
    failure_code character varying(80),
    failure_message character varying(500),
    idempotency_key character varying(160) NOT NULL,
    migrated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_credit_migrations_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_credit_migrations_status_check CHECK (((status)::text = ANY ((ARRAY['completed'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.restaurant_credit_migrations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_credit_migrations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_credit_migrations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_credit_migrations_id_seq OWNED BY public.restaurant_credit_migrations.id;


--
-- Name: restaurant_credit_reserve_ledger; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_credit_reserve_ledger (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    amount_cents bigint NOT NULL,
    balance_after_cents bigint NOT NULL,
    reference_type character varying(50) NOT NULL,
    reference_id character varying(120),
    stripe_payment_intent_id character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_credit_reserve_ledger_balance_after_cents_check CHECK ((balance_after_cents >= 0)),
    CONSTRAINT restaurant_credit_reserve_ledger_reference_type_check CHECK (((reference_type)::text = ANY ((ARRAY['purchase'::character varying, 'issuance'::character varying, 'refund_reversal'::character varying, 'admin_adjustment'::character varying])::text[])))
);


ALTER TABLE public.restaurant_credit_reserve_ledger OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_reserve_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_credit_reserve_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_credit_reserve_ledger_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_reserve_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_credit_reserve_ledger_id_seq OWNED BY public.restaurant_credit_reserve_ledger.id;


--
-- Name: restaurant_credit_reserve_purchases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_credit_reserve_purchases (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    amount_cents bigint NOT NULL,
    fee_cents bigint NOT NULL,
    issuable_cents bigint NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    stripe_payment_intent_id character varying(120),
    idempotency_key character varying(120) NOT NULL,
    initiated_by uuid,
    confirmed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_credit_reserve_purchases_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_credit_reserve_purchases_fee_cents_check CHECK ((fee_cents >= 0)),
    CONSTRAINT restaurant_credit_reserve_purchases_issuable_cents_check CHECK ((issuable_cents > 0)),
    CONSTRAINT restaurant_credit_reserve_purchases_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'canceled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_credit_reserve_purchases OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_reserve_purchases_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_credit_reserve_purchases_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_credit_reserve_purchases_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_credit_reserve_purchases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_credit_reserve_purchases_id_seq OWNED BY public.restaurant_credit_reserve_purchases.id;


--
-- Name: restaurant_credit_reserves; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_credit_reserves (
    restaurant_id bigint NOT NULL,
    balance_cents bigint DEFAULT 0 NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    lifetime_purchased_cents bigint DEFAULT 0 NOT NULL,
    lifetime_issued_cents bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_credit_reserves_balance_cents_check CHECK ((balance_cents >= 0))
);


ALTER TABLE public.restaurant_credit_reserves OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_badges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_crew_badges (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    title character varying(160) NOT NULL,
    detail text NOT NULL,
    awarded boolean DEFAULT false NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_crew_badges OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_badges_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_crew_badges_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_crew_badges_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_badges_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_crew_badges_id_seq OWNED BY public.restaurant_crew_badges.id;


--
-- Name: restaurant_crew_quiz_results; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_crew_quiz_results (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    title character varying(200) NOT NULL,
    score_percent integer DEFAULT 0 NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    passed boolean DEFAULT false NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_crew_quiz_results_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT restaurant_crew_quiz_results_score_percent_check CHECK (((score_percent >= 0) AND (score_percent <= 100)))
);


ALTER TABLE public.restaurant_crew_quiz_results OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_quiz_results_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_crew_quiz_results_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_crew_quiz_results_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_quiz_results_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_crew_quiz_results_id_seq OWNED BY public.restaurant_crew_quiz_results.id;


--
-- Name: restaurant_crew_shifts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_crew_shifts (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    label character varying(160) NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    status character varying(24) DEFAULT 'scheduled'::character varying NOT NULL,
    notes text,
    opened_by uuid,
    closed_by uuid,
    created_by uuid,
    opened_at timestamp with time zone,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL,
    CONSTRAINT restaurant_crew_shifts_check CHECK ((ends_at > starts_at)),
    CONSTRAINT restaurant_crew_shifts_status_check CHECK (((status)::text = ANY ((ARRAY['scheduled'::character varying, 'open'::character varying, 'closed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_crew_shifts OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_shifts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_crew_shifts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_crew_shifts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_shifts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_crew_shifts_id_seq OWNED BY public.restaurant_crew_shifts.id;


--
-- Name: restaurant_crew_task_comments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_crew_task_comments (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    task_id bigint NOT NULL,
    author_user_id uuid,
    comment text NOT NULL,
    attachment_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_crew_task_comments OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_task_comments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_crew_task_comments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_crew_task_comments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_task_comments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_crew_task_comments_id_seq OWNED BY public.restaurant_crew_task_comments.id;


--
-- Name: restaurant_crew_task_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_crew_task_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    task_id bigint NOT NULL,
    actor_user_id uuid,
    event_type character varying(64) NOT NULL,
    old_status character varying(32),
    new_status character varying(32),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL
);


ALTER TABLE public.restaurant_crew_task_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_task_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_crew_task_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_crew_task_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_task_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_crew_task_events_id_seq OWNED BY public.restaurant_crew_task_events.id;


--
-- Name: restaurant_crew_task_proofs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_crew_task_proofs (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    task_id bigint NOT NULL,
    submitted_by uuid,
    proof_type character varying(32) DEFAULT 'photo'::character varying NOT NULL,
    file_url text NOT NULL,
    file_name character varying(255),
    file_size integer,
    note text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    storage_key text,
    content_type character varying(160),
    checksum_sha256 character varying(64),
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_crew_task_proofs_file_size_check CHECK (((file_size IS NULL) OR (file_size >= 0))),
    CONSTRAINT restaurant_crew_task_proofs_proof_type_check CHECK (((proof_type)::text = ANY ((ARRAY['photo'::character varying, 'document'::character varying, 'signature'::character varying, 'note'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.restaurant_crew_task_proofs OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_task_proofs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_crew_task_proofs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_crew_task_proofs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_task_proofs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_crew_task_proofs_id_seq OWNED BY public.restaurant_crew_task_proofs.id;


--
-- Name: restaurant_crew_tasks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_crew_tasks (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    assigned_to uuid,
    title character varying(200) NOT NULL,
    detail text,
    role_label character varying(120),
    priority character varying(24) DEFAULT 'normal'::character varying NOT NULL,
    status character varying(32) DEFAULT 'not_started'::character varying NOT NULL,
    due_at timestamp with time zone,
    requires_photo boolean DEFAULT false NOT NULL,
    requires_approval boolean DEFAULT false NOT NULL,
    proof_url text,
    completion_note text,
    approved_by uuid,
    created_by uuid,
    completed_at timestamp with time zone,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    shift_id bigint,
    location_id bigint NOT NULL,
    CONSTRAINT restaurant_crew_tasks_priority_check CHECK (((priority)::text = ANY ((ARRAY['low'::character varying, 'normal'::character varying, 'high'::character varying, 'urgent'::character varying])::text[]))),
    CONSTRAINT restaurant_crew_tasks_status_check CHECK (((status)::text = ANY ((ARRAY['not_started'::character varying, 'in_progress'::character varying, 'needs_approval'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_crew_tasks OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_crew_tasks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_crew_tasks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_crew_tasks_id_seq OWNED BY public.restaurant_crew_tasks.id;


--
-- Name: restaurant_crew_training_modules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_crew_training_modules (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    title character varying(200) NOT NULL,
    role character varying(80) NOT NULL,
    duration_minutes integer DEFAULT 0 NOT NULL,
    is_complete boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_crew_training_modules OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_training_modules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_crew_training_modules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_crew_training_modules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_crew_training_modules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_crew_training_modules_id_seq OWNED BY public.restaurant_crew_training_modules.id;


--
-- Name: restaurant_daily_counters; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_daily_counters (
    restaurant_id bigint NOT NULL,
    business_date date NOT NULL,
    last_queue_number integer DEFAULT 0 NOT NULL,
    location_id bigint,
    id bigint NOT NULL,
    CONSTRAINT restaurant_daily_counters_last_queue_number_check CHECK ((last_queue_number >= 0))
);


ALTER TABLE public.restaurant_daily_counters OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_daily_counters_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.restaurant_daily_counters ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.restaurant_daily_counters_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: restaurant_daily_rollups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_daily_rollups (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    from_date date NOT NULL,
    to_date date NOT NULL,
    kind text NOT NULL,
    currency_code text,
    payload jsonb NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT restaurant_daily_rollups_check CHECK ((from_date <= to_date)),
    CONSTRAINT restaurant_daily_rollups_kind_check CHECK ((kind = 'hq_labor'::text))
);


ALTER TABLE public.restaurant_daily_rollups OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_daily_rollups_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_daily_rollups_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_daily_rollups_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_daily_rollups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_daily_rollups_id_seq OWNED BY public.restaurant_daily_rollups.id;


--
-- Name: restaurant_declared_cash_tips; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_declared_cash_tips (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    staff_user_id uuid NOT NULL,
    business_date date NOT NULL,
    amount_cents integer NOT NULL,
    declared_by uuid,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint,
    idempotency_key text,
    status text DEFAULT 'confirmed'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    currency_code character(3),
    CONSTRAINT restaurant_declared_cash_tips_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_declared_cash_tips_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'rejected'::text])))
);


ALTER TABLE public.restaurant_declared_cash_tips OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_declared_cash_tips_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_declared_cash_tips_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_declared_cash_tips_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_declared_cash_tips_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_declared_cash_tips_id_seq OWNED BY public.restaurant_declared_cash_tips.id;


--
-- Name: restaurant_delivery_marketplace_integrations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_delivery_marketplace_integrations (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    provider character varying(24) NOT NULL,
    external_location_id character varying(180) NOT NULL,
    status character varying(16) DEFAULT 'disabled'::character varying NOT NULL,
    credential_secret_ref text,
    webhook_secret_ref text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_menu_sync_at timestamp with time zone,
    last_error text,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL,
    CONSTRAINT restaurant_delivery_marketplace_integrations_provider_check CHECK (((provider)::text = ANY ((ARRAY['doordash'::character varying, 'uber_eats'::character varying, 'grubhub'::character varying])::text[]))),
    CONSTRAINT restaurant_delivery_marketplace_integrations_status_check CHECK (((status)::text = ANY ((ARRAY['enabled'::character varying, 'disabled'::character varying, 'error'::character varying])::text[])))
);


ALTER TABLE public.restaurant_delivery_marketplace_integrations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_delivery_marketplace_integrations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_delivery_marketplace_integrations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_delivery_marketplace_integrations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_delivery_marketplace_integrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_delivery_marketplace_integrations_id_seq OWNED BY public.restaurant_delivery_marketplace_integrations.id;


--
-- Name: restaurant_delivery_marketplace_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_delivery_marketplace_orders (
    id bigint NOT NULL,
    integration_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    external_order_id character varying(180) NOT NULL,
    local_food_order_id bigint,
    status character varying(24) DEFAULT 'received'::character varying NOT NULL,
    currency_code character(3) NOT NULL,
    total_cents integer NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint,
    CONSTRAINT restaurant_delivery_marketplace_orders_status_check CHECK (((status)::text = ANY ((ARRAY['received'::character varying, 'accepted'::character varying, 'rejected'::character varying, 'preparing'::character varying, 'ready'::character varying, 'picked_up'::character varying, 'cancelled'::character varying, 'failed'::character varying])::text[]))),
    CONSTRAINT restaurant_delivery_marketplace_orders_total_cents_check CHECK ((total_cents >= 0))
);


ALTER TABLE public.restaurant_delivery_marketplace_orders OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_delivery_marketplace_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_delivery_marketplace_orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_delivery_marketplace_orders_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_delivery_marketplace_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_delivery_marketplace_orders_id_seq OWNED BY public.restaurant_delivery_marketplace_orders.id;


--
-- Name: restaurant_devices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_devices (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    device_role character varying(32) NOT NULL,
    capabilities jsonb DEFAULT '{}'::jsonb NOT NULL,
    pairing_source character varying(32) NOT NULL,
    source_app_device_id bigint,
    source_display_pairing_id bigint,
    source_key text NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    last_seen_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_devices_device_role_check CHECK (((device_role)::text = ANY ((ARRAY['pos'::character varying, 'kitchen'::character varying, 'display'::character varying, 'kiosk'::character varying, 'printer'::character varying, 'runner'::character varying, 'manager'::character varying, 'hub'::character varying, 'inventory'::character varying, 'crew'::character varying])::text[]))),
    CONSTRAINT restaurant_devices_pairing_source_check CHECK (((pairing_source)::text = ANY ((ARRAY['app_device'::character varying, 'display_pairing'::character varying, 'hub'::character varying, 'manual'::character varying])::text[]))),
    CONSTRAINT restaurant_devices_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'disabled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_devices OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_devices_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_devices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_devices_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_devices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_devices_id_seq OWNED BY public.restaurant_devices.id;


--
-- Name: restaurant_discount_definitions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_discount_definitions (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(160) NOT NULL,
    kind character varying(16) NOT NULL,
    value integer NOT NULL,
    max_discount_cents integer,
    min_subtotal_cents integer DEFAULT 0 NOT NULL,
    requires_approval boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_discount_definitions_kind_check CHECK (((kind)::text = ANY ((ARRAY['percent'::character varying, 'fixed'::character varying])::text[]))),
    CONSTRAINT restaurant_discount_definitions_max_discount_cents_check CHECK (((max_discount_cents IS NULL) OR (max_discount_cents >= 0))),
    CONSTRAINT restaurant_discount_definitions_min_subtotal_cents_check CHECK ((min_subtotal_cents >= 0)),
    CONSTRAINT restaurant_discount_definitions_value_check CHECK ((value >= 1))
);


ALTER TABLE public.restaurant_discount_definitions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_discount_definitions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_discount_definitions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_discount_definitions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_discount_definitions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_discount_definitions_id_seq OWNED BY public.restaurant_discount_definitions.id;


--
-- Name: restaurant_equipment_downtime; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_equipment_downtime (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    station_id bigint,
    equipment character varying(120) NOT NULL,
    note text,
    affected_item_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    status character varying(10) DEFAULT 'down'::character varying NOT NULL,
    reopen_checks jsonb,
    reported_by uuid,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    restored_by uuid,
    restored_at timestamp with time zone,
    CONSTRAINT restaurant_equipment_downtime_status_check CHECK (((status)::text = ANY ((ARRAY['down'::character varying, 'restored'::character varying])::text[])))
);


ALTER TABLE public.restaurant_equipment_downtime OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_equipment_downtime_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_equipment_downtime_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_equipment_downtime_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_equipment_downtime_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_equipment_downtime_id_seq OWNED BY public.restaurant_equipment_downtime.id;


--
-- Name: restaurant_erasure_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_erasure_requests (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    restaurant_id bigint,
    user_id uuid NOT NULL,
    requested_by uuid,
    status text DEFAULT 'requested'::text NOT NULL,
    reason text,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    completed_at timestamp with time zone,
    outcome jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_erasure_requests_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'completed'::text, 'rejected'::text])))
);


ALTER TABLE public.restaurant_erasure_requests OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_erasure_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_erasure_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_erasure_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_erasure_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_erasure_requests_id_seq OWNED BY public.restaurant_erasure_requests.id;


--
-- Name: restaurant_exception_snoozes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_exception_snoozes (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    exception_key character varying(160) NOT NULL,
    reason text NOT NULL,
    snoozed_until timestamp with time zone NOT NULL,
    created_by uuid,
    cleared_at timestamp with time zone,
    cleared_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_exception_snoozes_exception_key_check CHECK (((exception_key)::text ~ '^[a-z][a-z0-9_]*:(all|unassigned|[0-9]+)(:[a-z_]+)?$'::text)),
    CONSTRAINT restaurant_exception_snoozes_reason_check CHECK (((char_length(btrim(reason)) >= 3) AND (char_length(btrim(reason)) <= 500)))
);


ALTER TABLE public.restaurant_exception_snoozes OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_exception_snoozes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_exception_snoozes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_exception_snoozes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_exception_snoozes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_exception_snoozes_id_seq OWNED BY public.restaurant_exception_snoozes.id;


--
-- Name: restaurant_fx_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_fx_policies (
    id bigint NOT NULL,
    restaurant_id bigint,
    brand_id bigint,
    reporting_currency character(3) NOT NULL,
    rate_source text DEFAULT 'stored'::text NOT NULL,
    rate_date_mode text DEFAULT 'period_end'::text NOT NULL,
    rate_date date,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_fx_policies_check CHECK (((restaurant_id IS NOT NULL) OR (brand_id IS NOT NULL))),
    CONSTRAINT restaurant_fx_policies_check1 CHECK ((NOT ((restaurant_id IS NOT NULL) AND (brand_id IS NOT NULL)))),
    CONSTRAINT restaurant_fx_policies_check2 CHECK (((rate_date_mode <> 'rate_date'::text) OR (rate_date IS NOT NULL))),
    CONSTRAINT restaurant_fx_policies_rate_date_mode_check CHECK ((rate_date_mode = ANY (ARRAY['period_end'::text, 'rate_date'::text]))),
    CONSTRAINT restaurant_fx_policies_rate_source_check CHECK ((rate_source = ANY (ARRAY['stored'::text, 'admin_entered'::text, 'import'::text])))
);


ALTER TABLE public.restaurant_fx_policies OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_fx_policies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_fx_policies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_fx_policies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_fx_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_fx_policies_id_seq OWNED BY public.restaurant_fx_policies.id;


--
-- Name: restaurant_fx_rates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_fx_rates (
    id bigint NOT NULL,
    base_currency character(3) NOT NULL,
    quote_currency character(3) NOT NULL,
    rate numeric(20,10) NOT NULL,
    rate_date date NOT NULL,
    source text DEFAULT 'admin_entered'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_fx_rates_check CHECK ((base_currency <> quote_currency)),
    CONSTRAINT restaurant_fx_rates_rate_check CHECK ((rate > (0)::numeric)),
    CONSTRAINT restaurant_fx_rates_source_check CHECK ((source = ANY (ARRAY['admin_entered'::text, 'import'::text])))
);


ALTER TABLE public.restaurant_fx_rates OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_fx_rates_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_fx_rates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_fx_rates_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_fx_rates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_fx_rates_id_seq OWNED BY public.restaurant_fx_rates.id;


--
-- Name: restaurant_gift_card_fulfillments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_gift_card_fulfillments (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    gift_card_id bigint NOT NULL,
    kind text NOT NULL,
    status text NOT NULL,
    payload_ciphertext text,
    payload_expires_at timestamp with time zone DEFAULT (now() + '30 days'::interval) NOT NULL,
    request_hash character(64) NOT NULL,
    resolution_hash character(64),
    provider_key uuid DEFAULT gen_random_uuid() NOT NULL,
    provider_id text,
    provider_event text,
    attempts integer DEFAULT 0 NOT NULL,
    first_attempt_at timestamp with time zone,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    last_error text,
    handoff_reference character varying(160),
    handed_out_by uuid,
    handed_out_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    status_poll_count integer DEFAULT 0 NOT NULL,
    provider_event_at timestamp with time zone,
    CONSTRAINT restaurant_gift_card_fulfillments_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT restaurant_gift_card_fulfillments_kind_check CHECK ((kind = ANY (ARRAY['e_gift'::text, 'physical'::text]))),
    CONSTRAINT restaurant_gift_card_fulfillments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'accepted'::text, 'delivered'::text, 'failed'::text, 'needs_review'::text, 'ready'::text, 'handed_out'::text])))
);


ALTER TABLE public.restaurant_gift_card_fulfillments OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_fulfillments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_gift_card_fulfillments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_gift_card_fulfillments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_fulfillments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_gift_card_fulfillments_id_seq OWNED BY public.restaurant_gift_card_fulfillments.id;


--
-- Name: restaurant_gift_card_ledger; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_gift_card_ledger (
    id bigint NOT NULL,
    gift_card_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    event_type character varying(16) NOT NULL,
    delta_cents integer NOT NULL,
    balance_before_cents integer NOT NULL,
    balance_after_cents integer NOT NULL,
    food_order_id bigint,
    idempotency_key character varying(200) NOT NULL,
    actor_user_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_gift_card_ledger_balance_after_cents_check CHECK ((balance_after_cents >= 0)),
    CONSTRAINT restaurant_gift_card_ledger_balance_before_cents_check CHECK ((balance_before_cents >= 0)),
    CONSTRAINT restaurant_gift_card_ledger_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['issue'::character varying, 'redeem'::character varying, 'refund'::character varying, 'void'::character varying, 'adjust'::character varying])::text[])))
);


ALTER TABLE public.restaurant_gift_card_ledger OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_gift_card_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_gift_card_ledger_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_gift_card_ledger_id_seq OWNED BY public.restaurant_gift_card_ledger.id;


--
-- Name: restaurant_gift_card_products; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_gift_card_products (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    sku character varying(64) NOT NULL,
    name character varying(160) NOT NULL,
    amount_cents integer NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    delivery_type character varying(16) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_gift_card_products_amount_cents_check CHECK (((amount_cents >= 1) AND (amount_cents <= 1000000))),
    CONSTRAINT restaurant_gift_card_products_delivery_type_check CHECK (((delivery_type)::text = ANY ((ARRAY['physical'::character varying, 'e_gift'::character varying])::text[])))
);


ALTER TABLE public.restaurant_gift_card_products OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_products_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_gift_card_products_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_gift_card_products_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_products_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_gift_card_products_id_seq OWNED BY public.restaurant_gift_card_products.id;


--
-- Name: restaurant_gift_card_reconciliations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_gift_card_reconciliations (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    gift_card_id bigint NOT NULL,
    source character varying(80) NOT NULL,
    external_reference character varying(160) NOT NULL,
    currency_code character(3) NOT NULL,
    external_balance_cents bigint NOT NULL,
    internal_balance_cents bigint NOT NULL,
    ledger_balance_cents bigint NOT NULL,
    ledger_through_id bigint,
    variance_cents bigint NOT NULL,
    note character varying(500) DEFAULT ''::character varying NOT NULL,
    actor_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_gift_card_reconciliatio_external_balance_cents_check CHECK ((external_balance_cents >= 0)),
    CONSTRAINT restaurant_gift_card_reconciliatio_internal_balance_cents_check CHECK ((internal_balance_cents >= 0))
);


ALTER TABLE public.restaurant_gift_card_reconciliations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_reconciliations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_gift_card_reconciliations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_gift_card_reconciliations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_card_reconciliations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_gift_card_reconciliations_id_seq OWNED BY public.restaurant_gift_card_reconciliations.id;


--
-- Name: restaurant_gift_cards; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_gift_cards (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    product_id bigint NOT NULL,
    code_hash character(64) NOT NULL,
    code_last4 character(4) NOT NULL,
    delivery_type character varying(16) NOT NULL,
    currency_code character(3) NOT NULL,
    initial_balance_cents integer NOT NULL,
    balance_cents integer NOT NULL,
    status character varying(16) DEFAULT 'active'::character varying NOT NULL,
    issued_to_customer_id uuid,
    expires_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_gift_cards_balance_cents_check CHECK ((balance_cents >= 0)),
    CONSTRAINT restaurant_gift_cards_delivery_type_check CHECK (((delivery_type)::text = ANY ((ARRAY['physical'::character varying, 'e_gift'::character varying])::text[]))),
    CONSTRAINT restaurant_gift_cards_initial_balance_cents_check CHECK ((initial_balance_cents > 0)),
    CONSTRAINT restaurant_gift_cards_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'depleted'::character varying, 'blocked'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.restaurant_gift_cards OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_cards_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_gift_cards_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_gift_cards_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_gift_cards_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_gift_cards_id_seq OWNED BY public.restaurant_gift_cards.id;


--
-- Name: restaurant_help_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_help_requests (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    title character varying(200) NOT NULL,
    detail text NOT NULL,
    urgency character varying(16) DEFAULT 'High'::character varying NOT NULL,
    status character varying(32) DEFAULT 'open'::character varying NOT NULL,
    linked_location character varying(200),
    resolution_note text,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    category character varying(20) DEFAULT 'general'::character varying NOT NULL,
    assigned_to_user_id uuid,
    follow_up_at timestamp with time zone,
    location_id bigint,
    order_id bigint,
    CONSTRAINT restaurant_help_requests_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'in_progress'::character varying, 'resolved'::character varying])::text[]))),
    CONSTRAINT restaurant_help_requests_urgency_check CHECK (((urgency)::text = ANY ((ARRAY['Low'::character varying, 'Medium'::character varying, 'High'::character varying])::text[])))
);


ALTER TABLE public.restaurant_help_requests OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_help_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_help_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_help_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_help_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_help_requests_id_seq OWNED BY public.restaurant_help_requests.id;


--
-- Name: restaurant_inventory_adjustments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_adjustments (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    item_id bigint,
    item_name character varying(160) NOT NULL,
    adjustment_type character varying(20) NOT NULL,
    quantity_delta numeric(12,3) DEFAULT 0 NOT NULL,
    quantity_after numeric(12,3) DEFAULT 0 NOT NULL,
    note text,
    adjusted_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reason character varying(120),
    client_operation_id uuid,
    source_type character varying(40),
    source_id bigint,
    location_id bigint NOT NULL,
    payload_hash character varying(64),
    CONSTRAINT restaurant_inventory_adjustments_adjustment_type_check CHECK (((adjustment_type)::text = ANY ((ARRAY['count'::character varying, 'receive'::character varying, 'waste'::character varying, 'usage'::character varying, 'correction'::character varying, 'write_off'::character varying, 'transfer_out'::character varying, 'transfer_in'::character varying, 'transfer_discrepancy'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_adjustments_after_nonnegative CHECK ((quantity_after >= (0)::numeric))
);


ALTER TABLE public.restaurant_inventory_adjustments OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_adjustments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_adjustments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_adjustments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_adjustments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_adjustments_id_seq OWNED BY public.restaurant_inventory_adjustments.id;


--
-- Name: restaurant_inventory_audit_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_audit_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    business_id bigint,
    event_type character varying(80) NOT NULL,
    entity_type character varying(60) NOT NULL,
    entity_id bigint,
    actor_user_id uuid,
    client_operation_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint
);


ALTER TABLE public.restaurant_inventory_audit_events OWNER TO baseline_fixture_owner;

--
-- Name: TABLE restaurant_inventory_audit_events; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.restaurant_inventory_audit_events IS 'Restaurant-scoped Inventory app activity stream for stock, receiving, transfers, suppliers, and setup changes.';


--
-- Name: restaurant_inventory_audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_audit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_audit_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_audit_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_audit_events_id_seq OWNED BY public.restaurant_inventory_audit_events.id;


--
-- Name: restaurant_inventory_availability_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_availability_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    inventory_item_id bigint,
    menu_item_id bigint,
    previous_available boolean,
    next_available boolean NOT NULL,
    reason text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint
);


ALTER TABLE public.restaurant_inventory_availability_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_availability_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_availability_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_availability_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_availability_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_availability_events_id_seq OWNED BY public.restaurant_inventory_availability_events.id;


--
-- Name: restaurant_inventory_count_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_count_lines (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    session_id bigint NOT NULL,
    inventory_item_id bigint NOT NULL,
    item_name character varying(160) NOT NULL,
    unit character varying(24) DEFAULT 'ea'::character varying NOT NULL,
    location_id bigint,
    expected_quantity numeric(12,3) NOT NULL,
    counted_quantity numeric(12,3),
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    counted_by uuid,
    counted_at timestamp with time zone,
    recount_requested_by uuid,
    recount_requested_at timestamp with time zone,
    adjustment_id bigint,
    client_operation_id uuid,
    payload_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_inventory_count_lines_counted_quantity_check CHECK (((counted_quantity IS NULL) OR (counted_quantity >= (0)::numeric))),
    CONSTRAINT restaurant_inventory_count_lines_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'counted'::character varying, 'recount'::character varying, 'posted'::character varying, 'skipped'::character varying])::text[])))
);


ALTER TABLE public.restaurant_inventory_count_lines OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_count_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_count_lines_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_count_lines_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_count_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_count_lines_id_seq OWNED BY public.restaurant_inventory_count_lines.id;


--
-- Name: restaurant_inventory_count_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_count_sessions (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    storage_area_id bigint,
    name character varying(160) NOT NULL,
    scope_category character varying(40),
    status character varying(20) DEFAULT 'in_progress'::character varying NOT NULL,
    blind boolean DEFAULT true NOT NULL,
    tolerance_pct numeric(6,2) DEFAULT 5 NOT NULL,
    requires_approval boolean DEFAULT false NOT NULL,
    due_at timestamp with time zone,
    created_by uuid,
    submitted_by uuid,
    submitted_at timestamp with time zone,
    approved_by uuid,
    approved_at timestamp with time zone,
    posted_by uuid,
    posted_at timestamp with time zone,
    cancelled_by uuid,
    cancelled_at timestamp with time zone,
    client_operation_id uuid,
    payload_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_inventory_count_sessions_status_check CHECK (((status)::text = ANY ((ARRAY['in_progress'::character varying, 'submitted'::character varying, 'approved'::character varying, 'posted'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_count_sessions_tolerance_pct_check CHECK (((tolerance_pct >= (0)::numeric) AND (tolerance_pct <= (100)::numeric)))
);


ALTER TABLE public.restaurant_inventory_count_sessions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_count_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_count_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_count_sessions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_count_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_count_sessions_id_seq OWNED BY public.restaurant_inventory_count_sessions.id;


--
-- Name: restaurant_inventory_item_mappings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_item_mappings (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    inventory_item_id bigint NOT NULL,
    menu_item_id bigint NOT NULL,
    usage_label character varying(120) NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    required_quantity numeric(12,3) DEFAULT 0.001 NOT NULL,
    auto_manage boolean DEFAULT true NOT NULL,
    required_unit character varying(24),
    conversion_factor numeric(12,6) DEFAULT 1 NOT NULL,
    yield_percent numeric(5,2) DEFAULT 100 NOT NULL,
    CONSTRAINT restaurant_inventory_item_mappings_conversion_factor_check CHECK ((conversion_factor > (0)::numeric)),
    CONSTRAINT restaurant_inventory_item_mappings_required_quantity_check CHECK ((required_quantity >= (0)::numeric)),
    CONSTRAINT restaurant_inventory_item_mappings_yield_percent_check CHECK (((yield_percent > (0)::numeric) AND (yield_percent <= (100)::numeric)))
);


ALTER TABLE public.restaurant_inventory_item_mappings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_item_mappings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_item_mappings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_item_mappings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_item_mappings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_item_mappings_id_seq OWNED BY public.restaurant_inventory_item_mappings.id;


--
-- Name: restaurant_inventory_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_items (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    name character varying(160) NOT NULL,
    category character varying(40) DEFAULT 'general'::character varying NOT NULL,
    unit character varying(24) DEFAULT 'ea'::character varying NOT NULL,
    quantity numeric(12,3) DEFAULT 0 NOT NULL,
    low_stock_threshold numeric(12,3) DEFAULT 0 NOT NULL,
    sku character varying(60),
    supplier_name character varying(160),
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    storage_area_id bigint,
    supplier_id bigint,
    par_level numeric(12,3) DEFAULT 0 NOT NULL,
    reorder_point numeric(12,3) DEFAULT 0 NOT NULL,
    critical_level numeric(12,3) DEFAULT 0 NOT NULL,
    unit_cost numeric(14,3) DEFAULT 0 NOT NULL,
    last_counted_at timestamp with time zone,
    location_id bigint NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    unit_cost_currency_code character varying(3),
    client_operation_id uuid,
    payload_hash character varying(64),
    lead_time_days integer,
    count_interval_days integer,
    CONSTRAINT restaurant_inventory_items_category_check CHECK (((category)::text = ANY ((ARRAY['general'::character varying, 'produce'::character varying, 'meat'::character varying, 'dairy'::character varying, 'dry_goods'::character varying, 'frozen'::character varying, 'beverage'::character varying, 'packaging'::character varying, 'cleaning'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_items_count_interval_days_check CHECK (((count_interval_days IS NULL) OR ((count_interval_days >= 1) AND (count_interval_days <= 365)))),
    CONSTRAINT restaurant_inventory_items_lead_time_days_check CHECK (((lead_time_days IS NULL) OR ((lead_time_days >= 0) AND (lead_time_days <= 365)))),
    CONSTRAINT restaurant_inventory_items_quantity_nonnegative CHECK ((quantity >= (0)::numeric)),
    CONSTRAINT restaurant_inventory_items_threshold_nonnegative CHECK ((low_stock_threshold >= (0)::numeric))
);


ALTER TABLE public.restaurant_inventory_items OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_items_id_seq OWNED BY public.restaurant_inventory_items.id;


--
-- Name: restaurant_inventory_lot_consumptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_lot_consumptions (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    lot_id bigint NOT NULL,
    inventory_item_id bigint NOT NULL,
    food_order_id bigint NOT NULL,
    quantity numeric(12,3) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    restored_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    CONSTRAINT restaurant_inventory_lot_consumptions_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT restaurant_inventory_lot_consumptions_restored_bound_check CHECK ((restored_quantity <= quantity)),
    CONSTRAINT restaurant_inventory_lot_consumptions_restored_quantity_check CHECK ((restored_quantity >= (0)::numeric))
);


ALTER TABLE public.restaurant_inventory_lot_consumptions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_lot_consumptions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_lot_consumptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_lot_consumptions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_lot_consumptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_lot_consumptions_id_seq OWNED BY public.restaurant_inventory_lot_consumptions.id;


--
-- Name: restaurant_inventory_lots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_lots (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    inventory_item_id bigint NOT NULL,
    location_id bigint,
    lot_number character varying(120),
    quantity numeric(12,3) DEFAULT 0 NOT NULL,
    received_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone,
    receipt_id bigint,
    received_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    quarantine_reason text,
    quarantined_at timestamp with time zone,
    quarantined_by uuid,
    written_off_at timestamp with time zone,
    written_off_by uuid,
    lot_operation_id uuid,
    lot_operation_hash character varying(64),
    transfer_id bigint,
    CONSTRAINT restaurant_inventory_lots_quantity_check CHECK ((quantity >= (0)::numeric)),
    CONSTRAINT restaurant_inventory_lots_received_quantity_check CHECK ((received_quantity >= (0)::numeric)),
    CONSTRAINT restaurant_inventory_lots_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'quarantined'::character varying, 'written_off'::character varying, 'in_transit'::character varying])::text[])))
);


ALTER TABLE public.restaurant_inventory_lots OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_lots_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_lots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_lots_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_lots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_lots_id_seq OWNED BY public.restaurant_inventory_lots.id;


--
-- Name: restaurant_inventory_modifier_mappings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_modifier_mappings (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    modifier_id bigint NOT NULL,
    inventory_item_id bigint NOT NULL,
    usage_label character varying(120) NOT NULL,
    required_quantity numeric(12,6) DEFAULT 0 NOT NULL,
    required_unit character varying(24),
    conversion_factor numeric(12,6) DEFAULT 1 NOT NULL,
    yield_percent numeric(5,2) DEFAULT 100 NOT NULL,
    auto_manage boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_inventory_modifier_mappings_conversion_factor_check CHECK ((conversion_factor > (0)::numeric)),
    CONSTRAINT restaurant_inventory_modifier_mappings_required_quantity_check CHECK ((required_quantity > (0)::numeric)),
    CONSTRAINT restaurant_inventory_modifier_mappings_yield_percent_check CHECK (((yield_percent > (0)::numeric) AND (yield_percent <= (100)::numeric)))
);


ALTER TABLE public.restaurant_inventory_modifier_mappings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_modifier_mappings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_modifier_mappings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_modifier_mappings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_modifier_mappings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_modifier_mappings_id_seq OWNED BY public.restaurant_inventory_modifier_mappings.id;


--
-- Name: restaurant_inventory_operation_replays; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_operation_replays (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    client_operation_id uuid NOT NULL,
    operation_type character varying(60) NOT NULL,
    payload_hash character varying(64) NOT NULL,
    entity_type character varying(60) NOT NULL,
    entity_id bigint,
    location_id bigint,
    actor_user_id uuid,
    response jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_inventory_operation_replays OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_operation_replays_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_operation_replays_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_operation_replays_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_operation_replays_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_operation_replays_id_seq OWNED BY public.restaurant_inventory_operation_replays.id;


--
-- Name: restaurant_inventory_order_reservations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_order_reservations (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    food_order_id bigint NOT NULL,
    food_order_item_id bigint NOT NULL,
    inventory_item_id bigint NOT NULL,
    menu_item_id bigint,
    quantity numeric(12,3) NOT NULL,
    status character varying(16) DEFAULT 'reserved'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    consumed_at timestamp with time zone,
    released_at timestamp with time zone,
    expires_at timestamp with time zone,
    location_id bigint NOT NULL,
    restored_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    CONSTRAINT restaurant_inventory_order_reservations_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT restaurant_inventory_order_reservations_restored_quantity_check CHECK ((restored_quantity >= (0)::numeric)),
    CONSTRAINT restaurant_inventory_order_reservations_status_check CHECK (((status)::text = ANY ((ARRAY['reserved'::character varying, 'consumed'::character varying, 'released'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_reservations_restored_bound_check CHECK ((restored_quantity <= quantity))
);


ALTER TABLE public.restaurant_inventory_order_reservations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_order_reservations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_order_reservations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_order_reservations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_order_reservations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_order_reservations_id_seq OWNED BY public.restaurant_inventory_order_reservations.id;


--
-- Name: restaurant_inventory_purchase_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_purchase_requests (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    item_name character varying(160) NOT NULL,
    requested_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    unit character varying(24) DEFAULT 'ea'::character varying NOT NULL,
    supplier_name character varying(160),
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    eta_window character varying(80),
    note text,
    requested_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    estimated_cost numeric(12,2),
    urgency character varying(16) DEFAULT 'medium'::character varying NOT NULL,
    client_operation_id uuid,
    location_id bigint NOT NULL,
    estimated_unit_cost_cents integer,
    estimated_currency_code character varying(3),
    approved_by uuid,
    approved_at timestamp with time zone,
    source character varying(24) DEFAULT 'manual'::character varying NOT NULL,
    inventory_item_id bigint,
    auto_reorder_key character varying(180),
    supplier_id bigint,
    received_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    payload_hash character varying(64),
    replenishment_basis jsonb,
    CONSTRAINT restaurant_inventory_purchase_r_estimated_unit_cost_cents_check CHECK (((estimated_unit_cost_cents IS NULL) OR (estimated_unit_cost_cents >= 0))),
    CONSTRAINT restaurant_inventory_purchase_requests_source_check CHECK (((source)::text = ANY ((ARRAY['manual'::character varying, 'auto_reorder'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_purchase_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'ordered'::character varying, 'partially_received'::character varying, 'received'::character varying, 'delivered'::character varying, 'rejected'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_purchase_requests_urgency_check CHECK (((urgency)::text = ANY ((ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying, 'urgent'::character varying])::text[])))
);


ALTER TABLE public.restaurant_inventory_purchase_requests OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_purchase_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_purchase_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_purchase_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_purchase_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_purchase_requests_id_seq OWNED BY public.restaurant_inventory_purchase_requests.id;


--
-- Name: restaurant_inventory_recall_lots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_recall_lots (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    recall_id bigint NOT NULL,
    lot_id bigint NOT NULL,
    inventory_item_id bigint NOT NULL,
    item_name character varying(160) NOT NULL,
    lot_number character varying(120),
    quantity_at_hold numeric(12,3) DEFAULT 0 NOT NULL,
    was_quarantined boolean DEFAULT false NOT NULL,
    disposition character varying(20) DEFAULT 'held'::character varying NOT NULL,
    disposition_by uuid,
    disposition_at timestamp with time zone,
    disposition_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_inventory_recall_lots_disposition_check CHECK (((disposition)::text = ANY ((ARRAY['held'::character varying, 'released'::character varying, 'written_off'::character varying, 'consumed'::character varying])::text[])))
);


ALTER TABLE public.restaurant_inventory_recall_lots OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_recall_lots_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_recall_lots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_recall_lots_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_recall_lots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_recall_lots_id_seq OWNED BY public.restaurant_inventory_recall_lots.id;


--
-- Name: restaurant_inventory_recalls; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_recalls (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    title character varying(200) NOT NULL,
    reason text,
    source character varying(24) DEFAULT 'internal'::character varying NOT NULL,
    supplier_id bigint,
    inventory_item_id bigint,
    lot_number character varying(120),
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    created_by uuid,
    closed_by uuid,
    closed_at timestamp with time zone,
    client_operation_id uuid,
    payload_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_inventory_recalls_source_check CHECK (((source)::text = ANY ((ARRAY['supplier_notice'::character varying, 'internal'::character varying, 'authority'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_recalls_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'contained'::character varying, 'closed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_inventory_recalls OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_recalls_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_recalls_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_recalls_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_recalls_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_recalls_id_seq OWNED BY public.restaurant_inventory_recalls.id;


--
-- Name: restaurant_inventory_receipt_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_receipt_lines (
    id bigint NOT NULL,
    receipt_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    item_id bigint,
    item_name character varying(160) NOT NULL,
    expected_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    received_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    accepted_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    unit character varying(24) DEFAULT 'ea'::character varying NOT NULL,
    issue_type character varying(32),
    issue_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    unit_cost_cents integer,
    lot_number character varying(120),
    expires_at timestamp with time zone,
    CONSTRAINT restaurant_inventory_receipt_lines_unit_cost_cents_check CHECK (((unit_cost_cents IS NULL) OR (unit_cost_cents >= 0)))
);


ALTER TABLE public.restaurant_inventory_receipt_lines OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_receipt_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_receipt_lines_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_receipt_lines_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_receipt_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_receipt_lines_id_seq OWNED BY public.restaurant_inventory_receipt_lines.id;


--
-- Name: restaurant_inventory_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_receipts (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    supplier_id bigint,
    supplier_name character varying(160) NOT NULL,
    invoice_number character varying(120),
    status character varying(24) DEFAULT 'received'::character varying NOT NULL,
    general_note text,
    received_by uuid,
    received_at timestamp with time zone,
    client_operation_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL,
    purchase_request_id bigint,
    invoice_match_status character varying(24) DEFAULT 'unmatched'::character varying NOT NULL,
    invoice_total_cents integer,
    invoice_currency_code character varying(3),
    matched_at timestamp with time zone,
    matched_by uuid,
    payload_hash character varying(64),
    expected_supplier_id bigint,
    expected_supplier_name text,
    supplier_mismatch_reason text,
    supplier_mismatch_approved_by uuid,
    invoice_expected_total_cents integer,
    invoice_variance_cents integer,
    invoice_variance_bps integer,
    CONSTRAINT restaurant_inventory_receipts_invoice_match_status_check CHECK (((invoice_match_status)::text = ANY ((ARRAY['unmatched'::character varying, 'matched'::character varying, 'exception'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_receipts_invoice_total_cents_check CHECK (((invoice_total_cents IS NULL) OR (invoice_total_cents >= 0))),
    CONSTRAINT restaurant_inventory_receipts_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'received'::character varying, 'partial'::character varying, 'cancelled'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.restaurant_inventory_receipts OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_receipts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_receipts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_receipts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_receipts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_receipts_id_seq OWNED BY public.restaurant_inventory_receipts.id;


--
-- Name: restaurant_inventory_refund_restores; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_refund_restores (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    food_order_id bigint NOT NULL,
    food_order_item_id bigint NOT NULL,
    dish_quantity integer NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    payload_hash character varying(64) NOT NULL,
    actor_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_inventory_refund_restores_dish_quantity_check CHECK ((dish_quantity > 0))
);


ALTER TABLE public.restaurant_inventory_refund_restores OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_refund_restores_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_refund_restores_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_refund_restores_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_refund_restores_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_refund_restores_id_seq OWNED BY public.restaurant_inventory_refund_restores.id;


--
-- Name: restaurant_inventory_storage_areas; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_storage_areas (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    name character varying(160) NOT NULL,
    area_type character varying(32) DEFAULT 'dry_storage'::character varying NOT NULL,
    temperature_range character varying(80),
    responsible_user_id uuid,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    temperature_min_c numeric(5,2),
    temperature_max_c numeric(5,2),
    client_operation_id uuid,
    payload_hash character varying(64),
    CONSTRAINT restaurant_inventory_storage_areas_area_type_check CHECK (((area_type)::text = ANY ((ARRAY['dry_storage'::character varying, 'walk_in_cooler'::character varying, 'freezer'::character varying, 'bar'::character varying, 'packaging'::character varying, 'receiving'::character varying, 'prep'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.restaurant_inventory_storage_areas OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_storage_areas_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_storage_areas_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_storage_areas_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_storage_areas_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_storage_areas_id_seq OWNED BY public.restaurant_inventory_storage_areas.id;


--
-- Name: restaurant_inventory_supplier_catalog; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_supplier_catalog (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    supplier_id bigint NOT NULL,
    inventory_item_id bigint NOT NULL,
    supplier_sku character varying(80),
    pack_quantity numeric(12,3) DEFAULT 1 NOT NULL,
    pack_unit character varying(24) NOT NULL,
    unit_cost numeric(14,3) DEFAULT 0 NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    lead_time_days integer,
    is_preferred boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_inventory_supplier_catalog_lead_time_days_check CHECK (((lead_time_days IS NULL) OR ((lead_time_days >= 0) AND (lead_time_days <= 365)))),
    CONSTRAINT restaurant_inventory_supplier_catalog_pack_quantity_check CHECK ((pack_quantity > (0)::numeric)),
    CONSTRAINT restaurant_inventory_supplier_catalog_unit_cost_check CHECK ((unit_cost >= (0)::numeric))
);


ALTER TABLE public.restaurant_inventory_supplier_catalog OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_supplier_catalog_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_supplier_catalog_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_supplier_catalog_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_supplier_catalog_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_supplier_catalog_id_seq OWNED BY public.restaurant_inventory_supplier_catalog.id;


--
-- Name: restaurant_inventory_supplier_issues; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_supplier_issues (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    supplier_name character varying(160) NOT NULL,
    issue text NOT NULL,
    status character varying(24) DEFAULT 'open'::character varying NOT NULL,
    related_purchase_request_id bigint,
    reported_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    issue_type character varying(32) DEFAULT 'other'::character varying NOT NULL,
    delivery_reference character varying(120),
    affected_item_names jsonb DEFAULT '[]'::jsonb NOT NULL,
    client_operation_id uuid,
    location_id bigint NOT NULL,
    payload_hash character varying(64),
    CONSTRAINT restaurant_inventory_supplier_issues_issue_type_check CHECK (((issue_type)::text = ANY ((ARRAY['short_delivery'::character varying, 'wrong_item'::character varying, 'poor_quality'::character varying, 'late_delivery'::character varying, 'damaged'::character varying, 'billing'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_supplier_issues_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'monitoring'::character varying, 'in_progress'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.restaurant_inventory_supplier_issues OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_supplier_issues_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_supplier_issues_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_supplier_issues_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_supplier_issues_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_supplier_issues_id_seq OWNED BY public.restaurant_inventory_supplier_issues.id;


--
-- Name: restaurant_inventory_suppliers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_suppliers (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    name character varying(160) NOT NULL,
    category character varying(160),
    contact_name character varying(160),
    phone character varying(40),
    email character varying(320),
    lead_time_days integer DEFAULT 0 NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    rating numeric(2,1),
    last_delivery_at timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    client_operation_id uuid,
    payload_hash character varying(64),
    CONSTRAINT restaurant_inventory_suppliers_lead_time_days_check CHECK ((lead_time_days >= 0)),
    CONSTRAINT restaurant_inventory_suppliers_rating_check CHECK (((rating IS NULL) OR ((rating >= (0)::numeric) AND (rating <= (5)::numeric)))),
    CONSTRAINT restaurant_inventory_suppliers_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'inactive'::character varying, 'issue_reported'::character varying])::text[])))
);


ALTER TABLE public.restaurant_inventory_suppliers OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_suppliers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_suppliers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_suppliers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_suppliers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_suppliers_id_seq OWNED BY public.restaurant_inventory_suppliers.id;


--
-- Name: restaurant_inventory_transfer_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_transfer_receipts (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    transfer_id bigint NOT NULL,
    quantity numeric(12,3) DEFAULT 0 NOT NULL,
    discrepancy_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    note text,
    received_by uuid,
    client_operation_id uuid,
    payload_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_inventory_transfer_receip_discrepancy_quantity_check CHECK ((discrepancy_quantity >= (0)::numeric)),
    CONSTRAINT restaurant_inventory_transfer_receipts_check CHECK (((quantity + discrepancy_quantity) > (0)::numeric)),
    CONSTRAINT restaurant_inventory_transfer_receipts_quantity_check CHECK ((quantity >= (0)::numeric))
);


ALTER TABLE public.restaurant_inventory_transfer_receipts OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_transfer_receipts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_transfer_receipts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_transfer_receipts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_transfer_receipts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_transfer_receipts_id_seq OWNED BY public.restaurant_inventory_transfer_receipts.id;


--
-- Name: restaurant_inventory_transfers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_transfers (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    item_id bigint,
    item_name character varying(160) NOT NULL,
    quantity numeric(12,3) NOT NULL,
    unit character varying(24) DEFAULT 'ea'::character varying NOT NULL,
    from_area_id bigint,
    to_area_id bigint,
    from_area_name character varying(160) NOT NULL,
    to_area_name character varying(160) NOT NULL,
    status character varying(24) DEFAULT 'completed'::character varying NOT NULL,
    note text,
    transferred_by uuid,
    client_operation_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL,
    payload_hash character varying(64),
    kind character varying(16) DEFAULT 'area'::character varying NOT NULL,
    destination_item_id bigint,
    from_location_id bigint,
    to_location_id bigint,
    lot_quantity numeric(12,3),
    completed_at timestamp with time zone,
    received_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    discrepancy_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    received_lot_quantity numeric(12,3) DEFAULT 0 NOT NULL,
    dispatched_at timestamp with time zone,
    received_at timestamp with time zone,
    received_by uuid,
    CONSTRAINT restaurant_inventory_transfers_check CHECK (((from_area_name)::text <> (to_area_name)::text)),
    CONSTRAINT restaurant_inventory_transfers_discrepancy_quantity_check CHECK ((discrepancy_quantity >= (0)::numeric)),
    CONSTRAINT restaurant_inventory_transfers_kind_check CHECK (((kind)::text = ANY ((ARRAY['area'::character varying, 'store'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_transfers_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT restaurant_inventory_transfers_received_bound_check CHECK (((received_quantity + discrepancy_quantity) <= quantity)),
    CONSTRAINT restaurant_inventory_transfers_received_lot_quantity_check CHECK ((received_lot_quantity >= (0)::numeric)),
    CONSTRAINT restaurant_inventory_transfers_received_quantity_check CHECK ((received_quantity >= (0)::numeric)),
    CONSTRAINT restaurant_inventory_transfers_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'in_transit'::character varying, 'partially_received'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_transfers_store_shape_check CHECK ((((kind)::text = 'area'::text) OR ((destination_item_id IS NOT NULL) AND (from_location_id IS NOT NULL) AND (to_location_id IS NOT NULL) AND (from_location_id <> to_location_id))))
);


ALTER TABLE public.restaurant_inventory_transfers OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_transfers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_transfers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_transfers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_transfers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_transfers_id_seq OWNED BY public.restaurant_inventory_transfers.id;


--
-- Name: restaurant_inventory_vendor_price_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_inventory_vendor_price_history (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    supplier_id bigint,
    inventory_item_id bigint NOT NULL,
    unit character varying(24) DEFAULT 'ea'::character varying NOT NULL,
    unit_cost_cents integer NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    source_type character varying(24) DEFAULT 'manual'::character varying NOT NULL,
    source_id bigint,
    recorded_by uuid,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_inventory_vendor_price_history_source_type_check CHECK (((source_type)::text = ANY ((ARRAY['manual'::character varying, 'receipt'::character varying, 'purchase_order'::character varying])::text[]))),
    CONSTRAINT restaurant_inventory_vendor_price_history_unit_cost_cents_check CHECK ((unit_cost_cents >= 0))
);


ALTER TABLE public.restaurant_inventory_vendor_price_history OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_vendor_price_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_inventory_vendor_price_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_inventory_vendor_price_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_inventory_vendor_price_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_inventory_vendor_price_history_id_seq OWNED BY public.restaurant_inventory_vendor_price_history.id;


--
-- Name: restaurant_kiosk_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_kiosk_settings (
    restaurant_id bigint NOT NULL,
    preferred_language character varying(32) DEFAULT 'English'::character varying NOT NULL,
    locked_mode boolean DEFAULT true NOT NULL,
    auto_reset_seconds integer DEFAULT 8 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_kiosk_settings_auto_reset_seconds_check CHECK (((auto_reset_seconds >= 3) AND (auto_reset_seconds <= 60)))
);


ALTER TABLE public.restaurant_kiosk_settings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_kitchen_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_kitchen_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    food_order_id bigint,
    food_order_item_id bigint,
    event_type character varying(48) NOT NULL,
    from_status character varying(48),
    to_status character varying(48),
    station_label character varying(80),
    reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key character varying(160),
    location_id bigint NOT NULL
);


ALTER TABLE public.restaurant_kitchen_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_kitchen_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_kitchen_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_kitchen_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_kitchen_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_kitchen_events_id_seq OWNED BY public.restaurant_kitchen_events.id;


--
-- Name: restaurant_kitchen_stations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_kitchen_stations (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    name character varying(120) NOT NULL,
    device_id bigint,
    printer_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL
);


ALTER TABLE public.restaurant_kitchen_stations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_kitchen_stations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_kitchen_stations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_kitchen_stations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_kitchen_stations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_kitchen_stations_id_seq OWNED BY public.restaurant_kitchen_stations.id;


--
-- Name: restaurant_labor_borrows; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_labor_borrows (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    staff_user_id uuid NOT NULL,
    home_location_id bigint NOT NULL,
    borrow_location_id bigint NOT NULL,
    shift_date date NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    role_label character varying(100),
    status character varying(24) DEFAULT 'requested'::character varying NOT NULL,
    requested_by uuid,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_labor_borrows_check CHECK ((home_location_id <> borrow_location_id)),
    CONSTRAINT restaurant_labor_borrows_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'approved'::character varying, 'declined'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_labor_borrows OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_labor_borrows_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_labor_borrows_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_labor_borrows_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_labor_borrows_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_labor_borrows_id_seq OWNED BY public.restaurant_labor_borrows.id;


--
-- Name: restaurant_labor_jurisdictions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_labor_jurisdictions (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    jurisdiction_code character varying(16) DEFAULT 'US-FED'::character varying NOT NULL,
    weekly_overtime_hours numeric(5,2),
    daily_overtime_hours numeric(5,2),
    daily_doubletime_hours numeric(5,2),
    seventh_day_overtime boolean,
    min_rest_between_shifts_hours numeric(5,2),
    meal_break_after_minutes integer,
    meal_break_duration_minutes integer,
    minor_max_daily_hours numeric(5,2),
    minor_max_weekly_hours numeric(5,2),
    minor_latest_end_time time without time zone,
    schedule_notice_hours integer,
    is_active boolean DEFAULT true NOT NULL,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    predictability_premium_hours numeric(5,2),
    meal_break_premium_hours numeric(5,2),
    workweek_start_day integer,
    predictability_premium_tiers jsonb,
    CONSTRAINT restaurant_labor_jurisdictions_code_check CHECK (((jurisdiction_code)::text = ANY ((ARRAY['US-FED'::character varying, 'US-CA'::character varying, 'US-NYC'::character varying, 'US-SFO'::character varying, 'US-SEA'::character varying, 'US-CHI'::character varying, 'US-OR'::character varying, 'GB-UK'::character varying, 'CA-ON'::character varying, 'HT'::character varying, 'CUSTOM'::character varying])::text[]))),
    CONSTRAINT restaurant_labor_jurisdictions_workweek_start_day_check CHECK (((workweek_start_day IS NULL) OR ((workweek_start_day >= 0) AND (workweek_start_day <= 6))))
);


ALTER TABLE public.restaurant_labor_jurisdictions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_labor_jurisdictions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_labor_jurisdictions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_labor_jurisdictions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_labor_jurisdictions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_labor_jurisdictions_id_seq OWNED BY public.restaurant_labor_jurisdictions.id;


--
-- Name: restaurant_labor_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_labor_policies (
    restaurant_id bigint NOT NULL,
    overtime_threshold_hours numeric(5,2) DEFAULT 40.00 NOT NULL,
    overtime_multiplier_bps integer DEFAULT 15000 NOT NULL,
    break_after_minutes integer DEFAULT 360 NOT NULL,
    break_duration_minutes integer DEFAULT 30 NOT NULL,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    doubletime_multiplier_bps integer DEFAULT 20000 NOT NULL,
    CONSTRAINT restaurant_labor_policies_break_after_minutes_check CHECK (((break_after_minutes > 0) AND (break_after_minutes <= 1440))),
    CONSTRAINT restaurant_labor_policies_break_duration_minutes_check CHECK (((break_duration_minutes >= 0) AND (break_duration_minutes <= 240))),
    CONSTRAINT restaurant_labor_policies_doubletime_multiplier_bps_check CHECK (((doubletime_multiplier_bps >= 10000) AND (doubletime_multiplier_bps <= 50000))),
    CONSTRAINT restaurant_labor_policies_overtime_multiplier_bps_check CHECK (((overtime_multiplier_bps >= 10000) AND (overtime_multiplier_bps <= 50000))),
    CONSTRAINT restaurant_labor_policies_overtime_threshold_hours_check CHECK (((overtime_threshold_hours > (0)::numeric) AND (overtime_threshold_hours <= (168)::numeric)))
);


ALTER TABLE public.restaurant_labor_policies OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_closures; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_location_closures (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    reason character varying(20) NOT NULL,
    note text,
    previous_status character varying(30),
    closed_by uuid,
    closed_at timestamp with time zone DEFAULT now() NOT NULL,
    reopen_checklist jsonb DEFAULT '{}'::jsonb NOT NULL,
    reopened_by uuid,
    reopened_at timestamp with time zone,
    customer_notice_message text,
    customer_notice_at timestamp with time zone,
    CONSTRAINT restaurant_location_closures_reason_check CHECK (((reason)::text = ANY ((ARRAY['power'::character varying, 'water'::character varying, 'weather'::character varying, 'equipment'::character varying, 'staffing'::character varying, 'safety'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.restaurant_location_closures OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_closures_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_location_closures_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_location_closures_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_closures_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_location_closures_id_seq OWNED BY public.restaurant_location_closures.id;


--
-- Name: restaurant_location_labor_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_location_labor_policies (
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    overtime_threshold_hours numeric(5,2) DEFAULT 40.00 NOT NULL,
    overtime_multiplier_bps integer DEFAULT 15000 NOT NULL,
    break_after_minutes integer DEFAULT 360 NOT NULL,
    break_duration_minutes integer DEFAULT 30 NOT NULL,
    country_code character varying(2),
    region_code character varying(80),
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    doubletime_multiplier_bps integer DEFAULT 20000 NOT NULL,
    CONSTRAINT restaurant_location_labor_polic_doubletime_multiplier_bps_check CHECK (((doubletime_multiplier_bps >= 10000) AND (doubletime_multiplier_bps <= 50000))),
    CONSTRAINT restaurant_location_labor_polici_overtime_threshold_hours_check CHECK (((overtime_threshold_hours > (0)::numeric) AND (overtime_threshold_hours <= (168)::numeric))),
    CONSTRAINT restaurant_location_labor_policie_overtime_multiplier_bps_check CHECK (((overtime_multiplier_bps >= 10000) AND (overtime_multiplier_bps <= 50000))),
    CONSTRAINT restaurant_location_labor_policies_break_after_minutes_check CHECK (((break_after_minutes > 0) AND (break_after_minutes <= 1440))),
    CONSTRAINT restaurant_location_labor_policies_break_duration_minutes_check CHECK (((break_duration_minutes >= 0) AND (break_duration_minutes <= 240)))
);


ALTER TABLE public.restaurant_location_labor_policies OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_memberships; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_location_memberships (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    membership_id bigint NOT NULL,
    role_override character varying(30),
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    pay_rate_cents integer,
    pay_rate_period character varying(10),
    CONSTRAINT restaurant_location_memberships_pay_rate_cents_check CHECK (((pay_rate_cents IS NULL) OR (pay_rate_cents >= 0))),
    CONSTRAINT restaurant_location_memberships_pay_rate_period_check CHECK (((pay_rate_period IS NULL) OR ((pay_rate_period)::text = ANY ((ARRAY['hour'::character varying, 'week'::character varying, 'month'::character varying, 'year'::character varying])::text[])))),
    CONSTRAINT restaurant_location_memberships_role_check CHECK (((role_override IS NULL) OR ((role_override)::text = ANY ((ARRAY['manager'::character varying, 'representative'::character varying, 'employee'::character varying, 'support_agent'::character varying])::text[])))),
    CONSTRAINT restaurant_location_memberships_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'revoked'::character varying])::text[])))
);


ALTER TABLE public.restaurant_location_memberships OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_memberships_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_location_memberships_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_location_memberships_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_memberships_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_location_memberships_id_seq OWNED BY public.restaurant_location_memberships.id;


--
-- Name: restaurant_location_rate_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_location_rate_private (
    assignment_id bigint NOT NULL,
    pay_rate_cents_encrypted text NOT NULL
);


ALTER TABLE public.restaurant_location_rate_private OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_readiness; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_location_readiness (
    location_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    checks jsonb DEFAULT '{}'::jsonb NOT NULL,
    launched_at timestamp with time zone,
    launched_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_location_readiness OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_special_hours; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_location_special_hours (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    on_date date NOT NULL,
    closed boolean DEFAULT false NOT NULL,
    opens_at time without time zone,
    closes_at time without time zone,
    label character varying(80),
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_location_special_hours_check CHECK ((closed OR ((opens_at IS NOT NULL) AND (closes_at IS NOT NULL))))
);


ALTER TABLE public.restaurant_location_special_hours OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_special_hours_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_location_special_hours_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_location_special_hours_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_location_special_hours_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_location_special_hours_id_seq OWNED BY public.restaurant_location_special_hours.id;


--
-- Name: restaurant_location_tip_pool_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_location_tip_pool_settings (
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    pooling_enabled boolean DEFAULT false NOT NULL,
    tip_out_rules jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_location_tip_pool_settings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_locations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_locations (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    name character varying(160) NOT NULL,
    address_street character varying(255),
    address_city character varying(120),
    address_state character varying(120),
    address_zip character varying(40),
    address_country character varying(2) DEFAULT 'US'::character varying NOT NULL,
    latitude double precision,
    longitude double precision,
    timezone character varying(80) DEFAULT 'UTC'::character varying NOT NULL,
    phone character varying(40),
    is_primary boolean DEFAULT false NOT NULL,
    status character varying(24) DEFAULT 'paused'::character varying NOT NULL,
    operating_hours jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    tax_rate_bps integer,
    service_fee_bps integer,
    tax_inclusive boolean DEFAULT false NOT NULL,
    tax_jurisdiction character varying(160),
    online_order_pacing_max_per_15_min integer,
    in_store_order_pacing_max_per_15_min integer,
    prep_time_extension_min integer DEFAULT 0 NOT NULL,
    region_id bigint,
    service_fee_taxable boolean DEFAULT false NOT NULL,
    delivery_fee_taxable boolean DEFAULT false NOT NULL,
    prep_time_auto_extend_max_min integer DEFAULT 0 NOT NULL,
    prep_time_auto_extend_threshold_orders integer DEFAULT 0 NOT NULL,
    prep_time_auto_extend_per_order_min integer DEFAULT 0 NOT NULL,
    store_code character varying(24),
    kitchen_fire_mode character varying(16),
    day_start_hour integer DEFAULT 0 NOT NULL,
    currency_code character varying(3),
    scheduled_slot_minutes smallint DEFAULT 15 NOT NULL,
    scheduled_slot_max_orders smallint,
    pickup_area_label character varying(120),
    pickup_instructions text,
    pickup_parking_note text,
    curbside_enabled boolean DEFAULT false NOT NULL,
    substitution_policy character varying(20) DEFAULT 'contact_customer'::character varying NOT NULL,
    unclaimed_pickup_minutes smallint DEFAULT 30 NOT NULL,
    CONSTRAINT restaurant_locations_auto_extend_valid CHECK ((((prep_time_auto_extend_max_min >= 0) AND (prep_time_auto_extend_max_min <= 240)) AND ((prep_time_auto_extend_threshold_orders >= 0) AND (prep_time_auto_extend_threshold_orders <= 1000)) AND ((prep_time_auto_extend_per_order_min >= 0) AND (prep_time_auto_extend_per_order_min <= 60)))),
    CONSTRAINT restaurant_locations_currency_code_check CHECK (((currency_code IS NULL) OR ((currency_code)::text ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT restaurant_locations_day_start_hour_valid CHECK (((day_start_hour >= 0) AND (day_start_hour <= 23))),
    CONSTRAINT restaurant_locations_in_store_pacing_valid CHECK (((in_store_order_pacing_max_per_15_min IS NULL) OR ((in_store_order_pacing_max_per_15_min >= 0) AND (in_store_order_pacing_max_per_15_min <= 1000)))),
    CONSTRAINT restaurant_locations_kitchen_fire_mode_valid CHECK (((kitchen_fire_mode IS NULL) OR ((kitchen_fire_mode)::text = ANY ((ARRAY['on_send'::character varying, 'on_pay'::character varying])::text[])))),
    CONSTRAINT restaurant_locations_online_pacing_valid CHECK (((online_order_pacing_max_per_15_min IS NULL) OR ((online_order_pacing_max_per_15_min >= 0) AND (online_order_pacing_max_per_15_min <= 1000)))),
    CONSTRAINT restaurant_locations_prep_extension_valid CHECK (((prep_time_extension_min >= 0) AND (prep_time_extension_min <= 240))),
    CONSTRAINT restaurant_locations_service_fee_bps_valid CHECK (((service_fee_bps IS NULL) OR ((service_fee_bps >= 0) AND (service_fee_bps <= 10000)))),
    CONSTRAINT restaurant_locations_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'paused'::character varying, 'closed'::character varying])::text[]))),
    CONSTRAINT restaurant_locations_substitution_policy_chk CHECK (((substitution_policy)::text = ANY ((ARRAY['contact_customer'::character varying, 'substitute_similar'::character varying, 'refund_item'::character varying, 'cancel_order'::character varying])::text[]))),
    CONSTRAINT restaurant_locations_tax_rate_bps_valid CHECK (((tax_rate_bps IS NULL) OR ((tax_rate_bps >= 0) AND (tax_rate_bps <= 10000))))
);


ALTER TABLE public.restaurant_locations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_locations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_locations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_locations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_locations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_locations_id_seq OWNED BY public.restaurant_locations.id;


--
-- Name: restaurant_logbook_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_logbook_entries (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    author_user_id uuid NOT NULL,
    shift_id bigint,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint
);


ALTER TABLE public.restaurant_logbook_entries OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_logbook_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_logbook_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_logbook_entries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_logbook_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_logbook_entries_id_seq OWNED BY public.restaurant_logbook_entries.id;


--
-- Name: restaurant_loyalty_campaign_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_loyalty_campaign_deliveries (
    id bigint NOT NULL,
    campaign_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    channel character varying(16) NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    notification_id bigint,
    provider_message_id text,
    last_error text,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint,
    CONSTRAINT restaurant_loyalty_campaign_deliveries_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT restaurant_loyalty_campaign_deliveries_channel_check CHECK (((channel)::text = ANY ((ARRAY['in_app'::character varying, 'email'::character varying])::text[]))),
    CONSTRAINT restaurant_loyalty_campaign_deliveries_check CHECK ((((status)::text = 'sending'::text) = (lease_token IS NOT NULL))),
    CONSTRAINT restaurant_loyalty_campaign_deliveries_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sending'::character varying, 'sent'::character varying, 'failed'::character varying, 'skipped'::character varying])::text[])))
);


ALTER TABLE public.restaurant_loyalty_campaign_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_loyalty_campaign_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_loyalty_campaign_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_loyalty_campaign_deliveries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_loyalty_campaign_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_loyalty_campaign_deliveries_id_seq OWNED BY public.restaurant_loyalty_campaign_deliveries.id;


--
-- Name: restaurant_loyalty_campaigns; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_loyalty_campaigns (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    segment_id bigint NOT NULL,
    name character varying(120) NOT NULL,
    channel character varying(16) NOT NULL,
    subject character varying(180),
    body text NOT NULL,
    status character varying(16) DEFAULT 'draft'::character varying NOT NULL,
    scheduled_at timestamp with time zone,
    approved_by uuid,
    approved_at timestamp with time zone,
    queued_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_ids bigint[],
    CONSTRAINT restaurant_loyalty_campaigns_channel_check CHECK (((channel)::text = ANY ((ARRAY['in_app'::character varying, 'email'::character varying])::text[]))),
    CONSTRAINT restaurant_loyalty_campaigns_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'approved'::character varying, 'queued'::character varying, 'sending'::character varying, 'completed'::character varying, 'paused'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_loyalty_campaigns OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_loyalty_campaigns_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_loyalty_campaigns_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_loyalty_campaigns_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_loyalty_campaigns_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_loyalty_campaigns_id_seq OWNED BY public.restaurant_loyalty_campaigns.id;


--
-- Name: restaurant_loyalty_segments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_loyalty_segments (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    name character varying(120) NOT NULL,
    criteria jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_loyalty_segments OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_loyalty_segments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_loyalty_segments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_loyalty_segments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_loyalty_segments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_loyalty_segments_id_seq OWNED BY public.restaurant_loyalty_segments.id;


--
-- Name: restaurant_marketplace_webhook_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_marketplace_webhook_receipts (
    integration_id bigint NOT NULL,
    event_id text NOT NULL,
    body_hash text NOT NULL,
    event_type text NOT NULL,
    payload_ciphertext text NOT NULL,
    status text DEFAULT 'requires_provider_mapping'::text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_marketplace_webhook_receipts OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_media; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_media (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    restaurant_id bigint NOT NULL,
    user_id uuid NOT NULL,
    video_url text,
    provider text NOT NULL,
    external_video_id text,
    caption text,
    status text DEFAULT 'visible'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    media_type text DEFAULT 'video_link'::text NOT NULL,
    storage_key text,
    thumbnail_key text,
    processing_status text DEFAULT 'ready'::text NOT NULL,
    processing_error text,
    quarantined_at timestamp with time zone,
    csam_status text DEFAULT 'not_required'::text NOT NULL,
    renditions jsonb,
    CONSTRAINT restaurant_media_csam_status_check CHECK ((csam_status = ANY (ARRAY['not_required'::text, 'pending'::text, 'pass'::text, 'flagged'::text]))),
    CONSTRAINT restaurant_media_media_type_check CHECK ((media_type = ANY (ARRAY['video_link'::text, 'photo_upload'::text, 'video_upload'::text]))),
    CONSTRAINT restaurant_media_processing_status_check CHECK ((processing_status = ANY (ARRAY['ready'::text, 'quarantine'::text, 'processing'::text, 'failed'::text]))),
    CONSTRAINT restaurant_media_provider_check CHECK ((provider = ANY (ARRAY['youtube'::text, 'vimeo'::text, 'upload'::text]))),
    CONSTRAINT restaurant_media_status_check CHECK ((status = ANY (ARRAY['visible'::text, 'hidden'::text]))),
    CONSTRAINT restaurant_media_upload_link_check CHECK ((((media_type = 'video_link'::text) AND (video_url IS NOT NULL) AND (storage_key IS NULL)) OR ((media_type = ANY (ARRAY['photo_upload'::text, 'video_upload'::text])) AND (storage_key IS NOT NULL))))
);


ALTER TABLE public.restaurant_media OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_media_flags; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_media_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    media_id uuid NOT NULL,
    user_id uuid NOT NULL,
    reason text NOT NULL,
    note text,
    status text DEFAULT 'open'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_media_flags_reason_check CHECK ((reason = ANY (ARRAY['unrelated'::text, 'spam'::text, 'broken'::text, 'inappropriate'::text]))),
    CONSTRAINT restaurant_media_flags_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text, 'dismissed'::text])))
);


ALTER TABLE public.restaurant_media_flags OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_media_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_media_items (
    media_id uuid NOT NULL,
    menu_item_id bigint NOT NULL,
    item_name_snapshot text NOT NULL,
    item_price_snapshot_cents integer,
    currency_code character(3),
    CONSTRAINT restaurant_media_items_item_price_snapshot_cents_check CHECK (((item_price_snapshot_cents IS NULL) OR (item_price_snapshot_cents >= 0)))
);


ALTER TABLE public.restaurant_media_items OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_media_likes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_media_likes (
    media_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_media_likes OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_media_processing_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_media_processing_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    media_id uuid NOT NULL,
    job_type text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_media_processing_jobs_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT restaurant_media_processing_jobs_job_type_check CHECK ((job_type = ANY (ARRAY['transcode'::text, 'csam_check'::text]))),
    CONSTRAINT restaurant_media_processing_jobs_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'done'::text, 'failed'::text])))
);


ALTER TABLE public.restaurant_media_processing_jobs OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_menu_change_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_menu_change_log (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    menu_item_id bigint NOT NULL,
    field character varying(30) NOT NULL,
    old_value text,
    new_value text,
    changed_by uuid,
    source character varying(20) DEFAULT 'edit'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_menu_change_log OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_menu_change_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_menu_change_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_menu_change_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_menu_change_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_menu_change_log_id_seq OWNED BY public.restaurant_menu_change_log.id;


--
-- Name: restaurant_menu_item_station_routes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_menu_item_station_routes (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    menu_item_id bigint NOT NULL,
    station_id bigint NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_menu_item_station_routes OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_menu_item_station_routes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_menu_item_station_routes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_menu_item_station_routes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_menu_item_station_routes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_menu_item_station_routes_id_seq OWNED BY public.restaurant_menu_item_station_routes.id;


--
-- Name: restaurant_order_issues; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_order_issues (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    order_id bigint NOT NULL,
    order_item_id bigint,
    kind character varying(16) NOT NULL,
    detail text,
    proposed_substitute character varying(160),
    customer_response character varying(12),
    customer_responded_at timestamp with time zone,
    status character varying(10) DEFAULT 'open'::character varying NOT NULL,
    escalated_to uuid,
    resolution text,
    created_by uuid,
    resolved_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT restaurant_order_issues_customer_response_check CHECK (((customer_response)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'declined'::character varying, 'no_response'::character varying])::text[]))),
    CONSTRAINT restaurant_order_issues_kind_check CHECK (((kind)::text = ANY ((ARRAY['missing_item'::character varying, 'substitution'::character varying, 'wrong_order'::character varying, 'late'::character varying])::text[]))),
    CONSTRAINT restaurant_order_issues_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'escalated'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.restaurant_order_issues OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_order_issues_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_order_issues_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_order_issues_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_order_issues_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_order_issues_id_seq OWNED BY public.restaurant_order_issues.id;


--
-- Name: restaurant_order_transfers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_order_transfers (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    order_id bigint NOT NULL,
    from_location_id bigint NOT NULL,
    to_location_id bigint NOT NULL,
    reason text,
    status character varying(10) DEFAULT 'requested'::character varying NOT NULL,
    requested_by uuid,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_order_transfers_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'accepted'::character varying, 'declined'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_order_transfers OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_order_transfers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_order_transfers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_order_transfers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_order_transfers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_order_transfers_id_seq OWNED BY public.restaurant_order_transfers.id;


--
-- Name: restaurant_pay_run_carry_forwards; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pay_run_carry_forwards (
    id bigint NOT NULL,
    source_pay_run_id bigint NOT NULL,
    target_pay_run_id bigint NOT NULL,
    input_type character varying(32) NOT NULL,
    input_id bigint,
    staff_user_id uuid,
    amount_cents integer DEFAULT 0 NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_pay_run_carry_forwards_input_type_check CHECK (((input_type)::text = ANY ((ARRAY['premium'::character varying, 'cash_tip'::character varying, 'correction_hours'::character varying])::text[])))
);


ALTER TABLE public.restaurant_pay_run_carry_forwards OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_carry_forwards_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pay_run_carry_forwards_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pay_run_carry_forwards_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_carry_forwards_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pay_run_carry_forwards_id_seq OWNED BY public.restaurant_pay_run_carry_forwards.id;


--
-- Name: restaurant_pay_run_consolidation_members; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pay_run_consolidation_members (
    id bigint NOT NULL,
    consolidation_id bigint NOT NULL,
    pay_run_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    totals jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_pay_run_consolidation_members OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_consolidation_members_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pay_run_consolidation_members_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pay_run_consolidation_members_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_consolidation_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pay_run_consolidation_members_id_seq OWNED BY public.restaurant_pay_run_consolidation_members.id;


--
-- Name: restaurant_pay_run_consolidations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pay_run_consolidations (
    id bigint NOT NULL,
    brand_id bigint,
    anchor_restaurant_id bigint NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    status character varying(24) DEFAULT 'draft'::character varying NOT NULL,
    totals jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    finalized_by uuid,
    finalized_at timestamp with time zone,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    void_requested_by uuid,
    void_requested_at timestamp with time zone,
    void_approved_by uuid,
    void_approved_at timestamp with time zone,
    CONSTRAINT restaurant_pay_run_consolidations_check CHECK ((period_from <= period_to)),
    CONSTRAINT restaurant_pay_run_consolidations_check1 CHECK (((approved_by IS NULL) OR (approved_by <> finalized_by))),
    CONSTRAINT restaurant_pay_run_consolidations_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'finalized'::character varying, 'approved'::character varying, 'voided'::character varying])::text[]))),
    CONSTRAINT restaurant_pay_run_consolidations_void_approval_check CHECK (((void_approved_by IS NULL) OR ((void_requested_by IS NOT NULL) AND (void_approved_by <> void_requested_by) AND ((finalized_by IS NULL) OR (void_approved_by <> finalized_by)))))
);


ALTER TABLE public.restaurant_pay_run_consolidations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_consolidations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pay_run_consolidations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pay_run_consolidations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_consolidations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pay_run_consolidations_id_seq OWNED BY public.restaurant_pay_run_consolidations.id;


--
-- Name: restaurant_pay_run_disbursements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pay_run_disbursements (
    id bigint NOT NULL,
    pay_run_id bigint NOT NULL,
    pay_run_line_id bigint NOT NULL,
    staff_user_id uuid,
    staff_label character varying(160),
    amount_cents integer NOT NULL,
    currency_code character varying(3) NOT NULL,
    method character varying(32) DEFAULT 'bank_transfer'::character varying NOT NULL,
    reference character varying(160),
    note character varying(500),
    recorded_by uuid,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status character varying(16) DEFAULT 'recorded'::character varying NOT NULL,
    voided_by uuid,
    voided_at timestamp with time zone,
    void_reason text,
    CONSTRAINT restaurant_pay_run_disbursements_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT restaurant_pay_run_disbursements_method_check CHECK (((method)::text = ANY ((ARRAY['bank_transfer'::character varying, 'cash'::character varying, 'check'::character varying, 'provider_export'::character varying])::text[]))),
    CONSTRAINT restaurant_pay_run_disbursements_status_check CHECK (((status)::text = ANY ((ARRAY['recorded'::character varying, 'voided'::character varying])::text[])))
);


ALTER TABLE public.restaurant_pay_run_disbursements OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_disbursements_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pay_run_disbursements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pay_run_disbursements_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_disbursements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pay_run_disbursements_id_seq OWNED BY public.restaurant_pay_run_disbursements.id;


--
-- Name: restaurant_pay_run_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pay_run_lines (
    id bigint NOT NULL,
    pay_run_id bigint NOT NULL,
    staff_user_id uuid,
    staff_label character varying(160),
    regular_hours numeric(10,2) DEFAULT 0 NOT NULL,
    overtime_hours numeric(10,2) DEFAULT 0 NOT NULL,
    hourly_wage_cents integer,
    regular_wages_cents integer,
    overtime_wages_cents integer,
    wages_cents integer,
    gross_tips_cents integer DEFAULT 0 NOT NULL,
    net_tips_cents integer DEFAULT 0 NOT NULL,
    total_pay_cents integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    doubletime_hours numeric(10,2) DEFAULT 0 NOT NULL,
    doubletime_wages_cents integer,
    meal_break_premium_cents integer DEFAULT 0 NOT NULL,
    predictability_premium_cents integer DEFAULT 0 NOT NULL,
    unpriced_premium_hours numeric(5,2) DEFAULT 0 NOT NULL,
    tip_out_cents integer DEFAULT 0 NOT NULL,
    tip_in_cents integer DEFAULT 0 NOT NULL,
    location_id bigint,
    carry_forward_source_run_id bigint,
    carry_forward_kind character varying(32),
    hourly_wage_cents_encrypted text,
    CONSTRAINT pay_run_line_hourly_wage_v2 CHECK (((hourly_wage_cents_encrypted IS NULL) OR (hourly_wage_cents_encrypted ~~ 'v2.%'::text))),
    CONSTRAINT restaurant_pay_run_lines_carry_forward_kind_check CHECK (((carry_forward_kind IS NULL) OR ((carry_forward_kind)::text = ANY ((ARRAY['premium'::character varying, 'cash_tip'::character varying, 'correction_hours'::character varying, 'mixed'::character varying])::text[]))))
);


ALTER TABLE public.restaurant_pay_run_lines OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pay_run_lines_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pay_run_lines_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pay_run_lines_id_seq OWNED BY public.restaurant_pay_run_lines.id;


--
-- Name: restaurant_pay_run_payout_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pay_run_payout_links (
    id bigint NOT NULL,
    pay_run_id bigint NOT NULL,
    restaurant_payout_id uuid NOT NULL,
    amount_cents integer NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    linked_by uuid,
    note character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_pay_run_payout_links_amount_cents_check CHECK ((amount_cents > 0))
);


ALTER TABLE public.restaurant_pay_run_payout_links OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_payout_links_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pay_run_payout_links_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pay_run_payout_links_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_run_payout_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pay_run_payout_links_id_seq OWNED BY public.restaurant_pay_run_payout_links.id;


--
-- Name: restaurant_pay_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pay_runs (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    status character varying(24) DEFAULT 'draft'::character varying NOT NULL,
    totals jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    finalized_by uuid,
    finalized_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    location_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar,
    void_requested_by uuid,
    void_requested_at timestamp with time zone,
    void_approved_by uuid,
    void_approved_at timestamp with time zone,
    unpay_requested_by uuid,
    unpay_requested_at timestamp with time zone,
    unpay_requested_disbursement_id bigint,
    CONSTRAINT restaurant_pay_runs_approval_check CHECK (((approved_by IS NULL) OR (approved_by <> finalized_by))),
    CONSTRAINT restaurant_pay_runs_check CHECK ((period_from <= period_to)),
    CONSTRAINT restaurant_pay_runs_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'finalized'::character varying, 'voided'::character varying, 'paid'::character varying])::text[]))),
    CONSTRAINT restaurant_pay_runs_void_approval_check CHECK (((void_approved_by IS NULL) OR ((void_requested_by IS NOT NULL) AND (void_approved_by <> void_requested_by) AND ((finalized_by IS NULL) OR (void_approved_by <> finalized_by)))))
);


ALTER TABLE public.restaurant_pay_runs OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pay_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pay_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pay_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pay_runs_id_seq OWNED BY public.restaurant_pay_runs.id;


--
-- Name: restaurant_payout_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_payout_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    payout_id uuid NOT NULL,
    event_type character varying(40) DEFAULT 'create_stripe_transfer'::character varying NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    available_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_at timestamp with time zone,
    lease_token uuid,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_payout_outbox_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT restaurant_payout_outbox_event_type_check CHECK (((event_type)::text = 'create_stripe_transfer'::text)),
    CONSTRAINT restaurant_payout_outbox_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'completed'::character varying, 'attention'::character varying])::text[])))
);


ALTER TABLE public.restaurant_payout_outbox OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_payouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_payouts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    restaurant_id bigint NOT NULL,
    currency_code character(3) NOT NULL,
    amount_cents integer NOT NULL,
    status character varying(24) DEFAULT 'requested'::character varying NOT NULL,
    stripe_transfer_id character varying(255),
    stripe_account_id character varying(255) NOT NULL,
    idempotency_key character varying(120) NOT NULL,
    requested_by uuid NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_note text,
    ledger_transaction_id uuid,
    failure_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    provider_status character varying(32),
    stripe_transfer_created_at timestamp with time zone,
    provider_event_at timestamp with time zone,
    completed_at timestamp with time zone,
    reversal_ledger_transaction_id uuid,
    transfer_attempts integer DEFAULT 0 NOT NULL,
    last_transfer_attempt_at timestamp with time zone,
    next_transfer_attempt_at timestamp with time zone,
    funds_settled boolean DEFAULT false NOT NULL,
    confirmed_by_user_id uuid,
    confirmed_at timestamp with time zone,
    CONSTRAINT restaurant_payouts_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_payouts_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'requested'::character varying, 'approved'::character varying, 'rejected'::character varying, 'processing'::character varying, 'completed'::character varying, 'failed'::character varying, 'cancelled'::character varying, 'reversed'::character varying])::text[])))
);


ALTER TABLE public.restaurant_payouts OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_approvals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pos_approvals (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    action character varying(32) NOT NULL,
    amount_cents integer DEFAULT 0 NOT NULL,
    requester_user_id uuid,
    requester_staff_user_id uuid,
    approver_user_id uuid,
    approver_staff_pin_id bigint,
    reason_code character varying(60),
    reason text,
    shift_id bigint,
    food_order_id bigint,
    payment_id bigint,
    drawer_event_id bigint,
    status character varying(24) DEFAULT 'approved'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL,
    CONSTRAINT restaurant_pos_approvals_action_check CHECK (((action)::text = ANY ((ARRAY['payout'::character varying, 'cash_out'::character varying, 'no_sale'::character varying, 'void'::character varying, 'refund'::character varying, 'comp'::character varying, 'discount'::character varying])::text[]))),
    CONSTRAINT restaurant_pos_approvals_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT restaurant_pos_approvals_status_check CHECK (((status)::text = ANY ((ARRAY['approved'::character varying, 'denied'::character varying, 'consumed'::character varying, 'self_approved'::character varying])::text[])))
);


ALTER TABLE public.restaurant_pos_approvals OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_approvals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pos_approvals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pos_approvals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_approvals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pos_approvals_id_seq OWNED BY public.restaurant_pos_approvals.id;


--
-- Name: restaurant_pos_drawer_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pos_drawer_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    shift_id bigint NOT NULL,
    event_type character varying(32) NOT NULL,
    amount_cents integer DEFAULT 0 NOT NULL,
    reason character varying(160),
    note text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    acting_staff_user_id uuid,
    location_id bigint NOT NULL,
    CONSTRAINT restaurant_pos_drawer_events_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT restaurant_pos_drawer_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['cash_in'::character varying, 'cash_out'::character varying, 'cash_drop'::character varying, 'no_sale'::character varying, 'drawer_count'::character varying, 'payout'::character varying])::text[])))
);


ALTER TABLE public.restaurant_pos_drawer_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_drawer_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pos_drawer_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pos_drawer_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_drawer_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pos_drawer_events_id_seq OWNED BY public.restaurant_pos_drawer_events.id;


--
-- Name: restaurant_pos_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pos_payments (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    food_order_id bigint NOT NULL,
    shift_id bigint,
    payment_type character varying(24) NOT NULL,
    amount_cents integer NOT NULL,
    status character varying(24) DEFAULT 'recorded'::character varying NOT NULL,
    reference character varying(160),
    note text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    provider character varying(40),
    provider_payment_intent_id character varying(255),
    provider_charge_id character varying(255),
    provider_refund_id character varying(255),
    idempotency_key character varying(200),
    refunded_amount_cents integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    acting_staff_user_id uuid,
    location_id bigint NOT NULL,
    provider_account_id text,
    CONSTRAINT restaurant_pos_payments_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT restaurant_pos_payments_check CHECK (((refunded_amount_cents >= 0) AND (refunded_amount_cents <= amount_cents))),
    CONSTRAINT restaurant_pos_payments_payment_type_check CHECK (((payment_type)::text = ANY ((ARRAY['cash'::character varying, 'card'::character varying, 'external'::character varying, 'gift_card'::character varying, 'wallet_credit'::character varying, 'oxsteed_credit'::character varying, 'comp'::character varying, 'refund'::character varying])::text[]))),
    CONSTRAINT restaurant_pos_payments_status_check CHECK (((status)::text = ANY ((ARRAY['recorded'::character varying, 'pending'::character varying, 'captured'::character varying, 'failed'::character varying, 'refunded'::character varying, 'voided'::character varying])::text[])))
);


ALTER TABLE public.restaurant_pos_payments OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_payments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pos_payments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pos_payments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_payments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pos_payments_id_seq OWNED BY public.restaurant_pos_payments.id;


--
-- Name: restaurant_pos_pending_operations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pos_pending_operations (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    device_id bigint,
    client_operation_id character varying(200) NOT NULL,
    operation_type character varying(80) DEFAULT 'unknown'::character varying NOT NULL,
    entity_type character varying(80),
    entity_id character varying(120),
    status character varying(24) DEFAULT 'acked'::character varying NOT NULL,
    error_code character varying(80),
    error_message text,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL,
    CONSTRAINT restaurant_pos_pending_operations_status_check CHECK (((status)::text = ANY ((ARRAY['received'::character varying, 'acked'::character varying, 'applied'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.restaurant_pos_pending_operations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_pending_operations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pos_pending_operations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pos_pending_operations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_pending_operations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pos_pending_operations_id_seq OWNED BY public.restaurant_pos_pending_operations.id;


--
-- Name: restaurant_pos_receipt_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pos_receipt_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    food_order_id bigint NOT NULL,
    queue_number integer NOT NULL,
    guest_name character varying(140),
    total_cents integer DEFAULT 0 NOT NULL,
    payment_status character varying(32) NOT NULL,
    channel character varying(32) NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    event_type character varying(64) DEFAULT 'receipt'::character varying NOT NULL,
    reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    idempotency_key character varying(200),
    acting_staff_user_id uuid,
    location_id bigint NOT NULL,
    CONSTRAINT restaurant_pos_receipt_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['receipt'::character varying, 'order_created'::character varying, 'payment_recorded'::character varying, 'payment_refunded'::character varying, 'ticket_voided'::character varying, 'ticket_held'::character varying, 'ticket_reopened'::character varying, 'receipt_reprinted'::character varying])::text[]))),
    CONSTRAINT restaurant_pos_receipt_events_total_cents_check CHECK ((total_cents >= 0))
);


ALTER TABLE public.restaurant_pos_receipt_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_receipt_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pos_receipt_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pos_receipt_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_receipt_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pos_receipt_events_id_seq OWNED BY public.restaurant_pos_receipt_events.id;


--
-- Name: restaurant_pos_shifts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_pos_shifts (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    staff_user_id uuid,
    staff_label character varying(160),
    drawer_name character varying(120),
    status character varying(24) DEFAULT 'open'::character varying NOT NULL,
    opening_cash_cents integer DEFAULT 0 NOT NULL,
    closing_cash_cents integer,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    flagged_for_close_at timestamp with time zone,
    flagged_for_close_reason text,
    location_id bigint NOT NULL,
    CONSTRAINT restaurant_pos_shifts_closing_cash_cents_check CHECK (((closing_cash_cents IS NULL) OR (closing_cash_cents >= 0))),
    CONSTRAINT restaurant_pos_shifts_opening_cash_cents_check CHECK ((opening_cash_cents >= 0)),
    CONSTRAINT restaurant_pos_shifts_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.restaurant_pos_shifts OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_shifts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_pos_shifts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_pos_shifts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_pos_shifts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_pos_shifts_id_seq OWNED BY public.restaurant_pos_shifts.id;


--
-- Name: restaurant_printer_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_printer_jobs (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    station_id bigint,
    food_order_id bigint,
    job_type character varying(40) DEFAULT 'kitchen_ticket'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(24) DEFAULT 'queued'::character varying NOT NULL,
    error_message text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_by_device_id bigint,
    claimed_at timestamp with time zone,
    printed_at timestamp with time zone,
    attempt_count integer DEFAULT 0 NOT NULL,
    idempotency_key character varying(200),
    location_id bigint NOT NULL,
    CONSTRAINT restaurant_printer_jobs_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT restaurant_printer_jobs_job_type_check CHECK (((job_type)::text = ANY ((ARRAY['kitchen_ticket'::character varying, 'receipt'::character varying, 'expo_label'::character varying, 'runner_handoff'::character varying])::text[]))),
    CONSTRAINT restaurant_printer_jobs_status_check CHECK (((status)::text = ANY ((ARRAY['queued'::character varying, 'sent'::character varying, 'printed'::character varying, 'failed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_printer_jobs OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_printer_jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_printer_jobs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_printer_jobs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_printer_jobs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_printer_jobs_id_seq OWNED BY public.restaurant_printer_jobs.id;


--
-- Name: restaurant_printer_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_printer_settings (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    host text,
    port integer DEFAULT 9100 NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    drawer_kick_on_cash boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    location_id bigint NOT NULL
);


ALTER TABLE public.restaurant_printer_settings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_printer_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_printer_settings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_printer_settings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_printer_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_printer_settings_id_seq OWNED BY public.restaurant_printer_settings.id;


--
-- Name: restaurant_punch_closeout_notices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_punch_closeout_notices (
    id bigint NOT NULL,
    entry_id bigint NOT NULL,
    business_id integer NOT NULL,
    manager_user_id uuid NOT NULL,
    delivery_key text NOT NULL,
    status text NOT NULL,
    error text,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_punch_closeout_notices_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'failed'::text, 'skipped'::text])))
);


ALTER TABLE public.restaurant_punch_closeout_notices OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_punch_closeout_notices_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_punch_closeout_notices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_punch_closeout_notices_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_punch_closeout_notices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_punch_closeout_notices_id_seq OWNED BY public.restaurant_punch_closeout_notices.id;


--
-- Name: restaurant_regions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_regions (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    parent_region_id bigint,
    code character varying(48) NOT NULL,
    name character varying(160) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_regions_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.restaurant_regions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_regions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_regions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_regions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_regions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_regions_id_seq OWNED BY public.restaurant_regions.id;


--
-- Name: restaurant_reservations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_reservations (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    table_id bigint,
    guest_name character varying(160) NOT NULL,
    guest_phone character varying(40),
    guest_email character varying(320),
    party_size integer NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    status character varying(24) DEFAULT 'confirmed'::character varying NOT NULL,
    source character varying(32) DEFAULT 'host'::character varying NOT NULL,
    notes text,
    idempotency_key character varying(180),
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    notified_at timestamp with time zone,
    notification_claimed_at timestamp with time zone,
    notification_claim_token text,
    CONSTRAINT restaurant_reservations_check CHECK ((ends_at > starts_at)),
    CONSTRAINT restaurant_reservations_party_size_check CHECK (((party_size > 0) AND (party_size <= 1000))),
    CONSTRAINT restaurant_reservations_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'confirmed'::character varying, 'seated'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'no_show'::character varying])::text[])))
);


ALTER TABLE public.restaurant_reservations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_reservations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_reservations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_reservations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_reservations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_reservations_id_seq OWNED BY public.restaurant_reservations.id;


--
-- Name: restaurant_retention_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_retention_policies (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    record_class text NOT NULL,
    retention_years integer NOT NULL,
    jurisdiction_code text,
    source text DEFAULT 'default'::text NOT NULL,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_retention_policies_record_class_check CHECK ((record_class = ANY (ARRAY['time_entries'::text, 'pay_runs'::text, 'schedule_versions'::text, 'staff_documents'::text, 'tip_records'::text, 'audit_events'::text]))),
    CONSTRAINT restaurant_retention_policies_retention_years_check CHECK (((retention_years >= 1) AND (retention_years <= 30))),
    CONSTRAINT restaurant_retention_policies_source_check CHECK ((source = ANY (ARRAY['default'::text, 'jurisdiction'::text, 'operator'::text])))
);


ALTER TABLE public.restaurant_retention_policies OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_retention_policies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_retention_policies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_retention_policies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_retention_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_retention_policies_id_seq OWNED BY public.restaurant_retention_policies.id;


--
-- Name: restaurant_runner_bond_reservations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_bond_reservations (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    task_id bigint NOT NULL,
    runner_user_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    slashed_cents bigint DEFAULT 0 NOT NULL,
    currency_code character(3) NOT NULL,
    status character varying(24) DEFAULT 'reserved'::character varying NOT NULL,
    release_reason text,
    reserved_at timestamp with time zone DEFAULT now() NOT NULL,
    released_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_bond_reservations_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_runner_bond_reservations_slashed_cents_check CHECK ((slashed_cents >= 0)),
    CONSTRAINT restaurant_runner_bond_reservations_status_check CHECK (((status)::text = ANY ((ARRAY['reserved'::character varying, 'released'::character varying, 'slashed'::character varying])::text[]))),
    CONSTRAINT runner_bond_reservation_slash_bounds CHECK ((slashed_cents <= amount_cents))
);


ALTER TABLE public.restaurant_runner_bond_reservations OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_bond_reservations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_bond_reservations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_bond_reservations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_bond_reservations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_bond_reservations_id_seq OWNED BY public.restaurant_runner_bond_reservations.id;


--
-- Name: restaurant_runner_bond_slash_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_bond_slash_requests (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    reservation_id bigint NOT NULL,
    runner_user_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) NOT NULL,
    reason text NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    requested_by uuid,
    decided_by uuid,
    decision_reason text,
    idempotency_key character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT restaurant_runner_bond_slash_requests_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_runner_bond_slash_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.restaurant_runner_bond_slash_requests OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_bond_slash_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_bond_slash_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_bond_slash_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_bond_slash_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_bond_slash_requests_id_seq OWNED BY public.restaurant_runner_bond_slash_requests.id;


--
-- Name: restaurant_runner_cash_ledger_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_cash_ledger_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    settlement_id bigint,
    task_id bigint,
    food_order_id bigint,
    runner_user_id uuid,
    actor_user_id uuid,
    event_type character varying(40) NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character varying(3) NOT NULL,
    reference character varying(200),
    reason text,
    corrects_event_id bigint,
    idempotency_key character varying(200),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_cash_ledger_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['cash_expected'::character varying, 'cash_collected'::character varying, 'cash_remitted'::character varying, 'cash_adjustment'::character varying, 'fee_earned'::character varying, 'tip_earned'::character varying, 'fee_adjusted'::character varying, 'tip_adjusted'::character varying, 'settlement_approved'::character varying, 'settlement_paid'::character varying, 'settlement_reversed'::character varying, 'settlement_disputed'::character varying, 'settlement_voided'::character varying, 'proof_dispute_opened'::character varying, 'proof_dispute_resolved'::character varying, 'single_manager_exception'::character varying, 'bond_deposited'::character varying, 'bond_withdrawn'::character varying, 'bond_reserved'::character varying, 'bond_released'::character varying, 'bond_slashed'::character varying])::text[])))
);


ALTER TABLE public.restaurant_runner_cash_ledger_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_cash_ledger_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_cash_ledger_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_cash_ledger_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_cash_ledger_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_cash_ledger_events_id_seq OWNED BY public.restaurant_runner_cash_ledger_events.id;


--
-- Name: restaurant_runner_contact_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_contact_rules (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    title character varying(160) NOT NULL,
    detail text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_runner_contact_rules OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_contact_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_contact_rules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_contact_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_contact_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_contact_rules_id_seq OWNED BY public.restaurant_runner_contact_rules.id;


--
-- Name: restaurant_runner_devices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_devices (
    id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    runner_user_id uuid NOT NULL,
    public_key_jwk jsonb NOT NULL,
    label character varying(120),
    last_sequence bigint DEFAULT 0 NOT NULL,
    last_event_hash character varying(64),
    revoked_at timestamp with time zone,
    revoked_by uuid,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_runner_devices OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_dispatch_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_dispatch_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    task_id bigint,
    actor_user_id uuid,
    event_type character varying(40) NOT NULL,
    from_assigned_to uuid,
    to_assigned_to uuid,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_dispatch_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['assigned'::character varying, 'reassigned'::character varying, 'unassigned'::character varying, 'cancelled'::character varying, 'issue_owner_assigned'::character varying, 'issue_resolved'::character varying])::text[])))
);


ALTER TABLE public.restaurant_runner_dispatch_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_dispatch_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_dispatch_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_dispatch_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_dispatch_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_dispatch_events_id_seq OWNED BY public.restaurant_runner_dispatch_events.id;


--
-- Name: restaurant_runner_independent_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_independent_profiles (
    user_id uuid NOT NULL,
    status character varying(24) DEFAULT 'invited'::character varying NOT NULL,
    vehicle_type character varying(24),
    vehicle_verified_at timestamp with time zone,
    vehicle_verified_by uuid,
    bond_currency character(3),
    bond_available_cents bigint DEFAULT 0 NOT NULL,
    bond_reserved_cents bigint DEFAULT 0 NOT NULL,
    max_active_jobs smallint DEFAULT 2 NOT NULL,
    max_cash_cents bigint DEFAULT 0 NOT NULL,
    invited_by uuid,
    invited_at timestamp with time zone DEFAULT now() NOT NULL,
    suspended_reason text,
    appeal_text text,
    appeal_status character varying(24),
    appeal_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_independent_profil_bond_available_cents_check CHECK ((bond_available_cents >= 0)),
    CONSTRAINT restaurant_runner_independent_profile_bond_reserved_cents_check CHECK ((bond_reserved_cents >= 0)),
    CONSTRAINT restaurant_runner_independent_profiles_appeal_status_check CHECK (((appeal_status IS NULL) OR ((appeal_status)::text = ANY ((ARRAY['open'::character varying, 'upheld'::character varying, 'overturned'::character varying])::text[])))),
    CONSTRAINT restaurant_runner_independent_profiles_max_active_jobs_check CHECK (((max_active_jobs >= 1) AND (max_active_jobs <= 10))),
    CONSTRAINT restaurant_runner_independent_profiles_max_cash_cents_check CHECK ((max_cash_cents >= 0)),
    CONSTRAINT restaurant_runner_independent_profiles_status_check CHECK (((status)::text = ANY ((ARRAY['invited'::character varying, 'active'::character varying, 'suspended'::character varying, 'revoked'::character varying])::text[]))),
    CONSTRAINT restaurant_runner_independent_profiles_vehicle_type_check CHECK (((vehicle_type IS NULL) OR ((vehicle_type)::text = ANY ((ARRAY['bicycle'::character varying, 'moto'::character varying, 'car'::character varying, 'van'::character varying, 'on_foot'::character varying])::text[])))),
    CONSTRAINT runner_independent_bond_reserve_bounds CHECK ((bond_reserved_cents <= bond_available_cents))
);


ALTER TABLE public.restaurant_runner_independent_profiles OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_independent_store_optins; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_independent_store_optins (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    user_id uuid NOT NULL,
    status character varying(24) DEFAULT 'invited'::character varying NOT NULL,
    invited_by uuid,
    invited_at timestamp with time zone DEFAULT now() NOT NULL,
    status_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_independent_store_optins_status_check CHECK (((status)::text = ANY ((ARRAY['invited'::character varying, 'active'::character varying, 'paused'::character varying, 'revoked'::character varying])::text[])))
);


ALTER TABLE public.restaurant_runner_independent_store_optins OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_independent_store_optins_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_independent_store_optins_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_independent_store_optins_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_independent_store_optins_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_independent_store_optins_id_seq OWNED BY public.restaurant_runner_independent_store_optins.id;


--
-- Name: restaurant_runner_independent_store_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_independent_store_settings (
    restaurant_id bigint NOT NULL,
    independent_offers_enabled boolean DEFAULT false NOT NULL,
    max_cash_cents bigint,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_independent_store_settin_max_cash_cents_check CHECK (((max_cash_cents IS NULL) OR (max_cash_cents >= 0)))
);


ALTER TABLE public.restaurant_runner_independent_store_settings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_issue_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_issue_reports (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    task_id bigint NOT NULL,
    severity character varying(40) DEFAULT 'Needs follow-up'::character varying NOT NULL,
    note text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    issue_type character varying(40) DEFAULT 'other'::character varying NOT NULL,
    owner_user_id uuid,
    resolved_at timestamp with time zone,
    resolved_by uuid,
    CONSTRAINT restaurant_runner_issue_reports_issue_type_check CHECK (((issue_type)::text = ANY ((ARRAY['customer_unreachable'::character varying, 'wrong_address'::character varying, 'customer_absent'::character varying, 'damaged'::character varying, 'delivery_failure'::character varying, 'vehicle_failure'::character varying, 'unsafe_location'::character varying, 'accident'::character varying, 'cash_dispute'::character varying, 'app_failure'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.restaurant_runner_issue_reports OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_issue_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_issue_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_issue_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_issue_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_issue_reports_id_seq OWNED BY public.restaurant_runner_issue_reports.id;


--
-- Name: restaurant_runner_location_pings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_location_pings (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    task_id bigint,
    runner_user_id uuid,
    latitude double precision NOT NULL,
    longitude double precision NOT NULL,
    accuracy_meters double precision,
    captured_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_runner_location_pings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_location_pings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_location_pings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_location_pings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_location_pings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_location_pings_id_seq OWNED BY public.restaurant_runner_location_pings.id;


--
-- Name: restaurant_runner_offline_conflict_resolutions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_offline_conflict_resolutions (
    event_id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    resolved_by uuid NOT NULL,
    resolution character varying(24) DEFAULT 'acknowledged'::character varying NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_offline_conflict_resolutions_resolution_check CHECK (((resolution)::text = 'acknowledged'::text))
);


ALTER TABLE public.restaurant_runner_offline_conflict_resolutions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_offline_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_offline_events (
    event_id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    device_id uuid NOT NULL,
    runner_user_id uuid NOT NULL,
    task_id bigint,
    action character varying(24) NOT NULL,
    payload jsonb NOT NULL,
    payload_hash character varying(64) NOT NULL,
    prev_hash character varying(64),
    event_hash character varying(64) NOT NULL,
    sequence bigint NOT NULL,
    client_ts timestamp with time zone NOT NULL,
    result character varying(16) NOT NULL,
    conflict_reason character varying(64),
    applied_status character varying(24),
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_offline_events_action_check CHECK (((action)::text = ANY ((ARRAY['status'::character varying, 'proof'::character varying, 'issue'::character varying])::text[]))),
    CONSTRAINT restaurant_runner_offline_events_result_check CHECK (((result)::text = ANY ((ARRAY['applied'::character varying, 'conflict'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.restaurant_runner_offline_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_payment_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_payment_notes (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    task_id bigint NOT NULL,
    amount numeric(12,2) DEFAULT 0 NOT NULL,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_runner_payment_notes OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_payment_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_payment_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_payment_notes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_payment_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_payment_notes_id_seq OWNED BY public.restaurant_runner_payment_notes.id;


--
-- Name: restaurant_runner_presence; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_presence (
    restaurant_id bigint NOT NULL,
    location_id bigint,
    runner_user_id uuid NOT NULL,
    is_online boolean DEFAULT true NOT NULL,
    gps_status character varying(24) DEFAULT 'unknown'::character varying NOT NULL,
    online_since timestamp with time zone,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_presence_gps_status_check CHECK (((gps_status)::text = ANY ((ARRAY['unknown'::character varying, 'granted'::character varying, 'denied'::character varying, 'unavailable'::character varying])::text[])))
);


ALTER TABLE public.restaurant_runner_presence OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_proofs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_proofs (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    task_id bigint NOT NULL,
    method character varying(40) DEFAULT 'Photo / signature'::character varying NOT NULL,
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    recipient_name character varying(200),
    artifact_reference character varying(500),
    artifact_hash character varying(128),
    dispute_state character varying(16) DEFAULT 'none'::character varying NOT NULL,
    dispute_reason text,
    disputed_by uuid,
    disputed_at timestamp with time zone,
    dispute_resolved_by uuid,
    dispute_resolved_at timestamp with time zone,
    dispute_resolution text,
    CONSTRAINT restaurant_runner_proofs_dispute_state_check CHECK (((dispute_state)::text = ANY ((ARRAY['none'::character varying, 'open'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.restaurant_runner_proofs OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_proofs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_proofs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_proofs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_proofs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_proofs_id_seq OWNED BY public.restaurant_runner_proofs.id;


--
-- Name: restaurant_runner_settlement_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_settlement_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    settlement_id bigint,
    task_id bigint,
    runner_user_id uuid,
    actor_user_id uuid,
    event_type character varying(40) NOT NULL,
    previous_status character varying(24),
    new_status character varying(24) NOT NULL,
    cash_collected_cents integer DEFAULT 0 NOT NULL,
    cash_remitted_cents integer DEFAULT 0 NOT NULL,
    delivery_fee_cents integer DEFAULT 0 NOT NULL,
    tip_cents integer DEFAULT 0 NOT NULL,
    payment_reference character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_runner_settlement_events_cash_collected_cents_check CHECK ((cash_collected_cents >= 0)),
    CONSTRAINT restaurant_runner_settlement_events_cash_remitted_cents_check CHECK ((cash_remitted_cents >= 0)),
    CONSTRAINT restaurant_runner_settlement_events_delivery_fee_cents_check CHECK ((delivery_fee_cents >= 0)),
    CONSTRAINT restaurant_runner_settlement_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['created'::character varying, 'status_changed'::character varying, 'cash_reported'::character varying, 'remittance_recorded'::character varying, 'updated'::character varying])::text[]))),
    CONSTRAINT restaurant_runner_settlement_events_tip_cents_check CHECK ((tip_cents >= 0))
);


ALTER TABLE public.restaurant_runner_settlement_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_settlement_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_settlement_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_settlement_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_settlement_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_settlement_events_id_seq OWNED BY public.restaurant_runner_settlement_events.id;


--
-- Name: restaurant_runner_settlements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_settlements (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    task_id bigint,
    food_order_id bigint,
    runner_user_id uuid,
    delivery_fee_cents integer DEFAULT 0 NOT NULL,
    tip_cents integer DEFAULT 0 NOT NULL,
    cash_collected_cents integer DEFAULT 0 NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    note text,
    approved_by uuid,
    approved_at timestamp with time zone,
    paid_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    payment_reference text,
    cash_remitted_cents integer DEFAULT 0 NOT NULL,
    remitted_at timestamp with time zone,
    remitted_by uuid,
    location_id bigint NOT NULL,
    paid_by uuid,
    single_manager_exception boolean DEFAULT false NOT NULL,
    exception_reason text,
    reversed_at timestamp with time zone,
    reversed_by uuid,
    reversal_reason text,
    CONSTRAINT restaurant_runner_settlements_cash_collected_cents_check CHECK ((cash_collected_cents >= 0)),
    CONSTRAINT restaurant_runner_settlements_delivery_fee_cents_check CHECK ((delivery_fee_cents >= 0)),
    CONSTRAINT restaurant_runner_settlements_remitted_ck CHECK ((cash_remitted_cents >= 0)),
    CONSTRAINT restaurant_runner_settlements_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'paid'::character varying, 'disputed'::character varying, 'voided'::character varying])::text[]))),
    CONSTRAINT restaurant_runner_settlements_tip_cents_check CHECK ((tip_cents >= 0))
);


ALTER TABLE public.restaurant_runner_settlements OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_settlements_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_settlements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_settlements_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_settlements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_settlements_id_seq OWNED BY public.restaurant_runner_settlements.id;


--
-- Name: restaurant_runner_task_declines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_task_declines (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    task_id bigint NOT NULL,
    runner_user_id uuid NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_runner_task_declines OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_task_declines_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_task_declines_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_task_declines_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_task_declines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_task_declines_id_seq OWNED BY public.restaurant_runner_task_declines.id;


--
-- Name: restaurant_runner_tasks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_runner_tasks (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    food_order_id bigint,
    order_reference character varying(80) NOT NULL,
    stop_name character varying(200) NOT NULL,
    task_type character varying(40) DEFAULT 'Delivery'::character varying NOT NULL,
    status character varying(24) DEFAULT 'Assigned'::character varying NOT NULL,
    route_window character varying(80),
    customer_contact_rule text,
    requires_proof boolean DEFAULT false NOT NULL,
    cash_collection_required boolean DEFAULT false NOT NULL,
    notes text,
    assigned_to uuid,
    created_by uuid,
    picked_up_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    pickup_eta_at timestamp with time zone,
    delivery_eta_at timestamp with time zone,
    handoff_at timestamp with time zone,
    last_latitude double precision,
    last_longitude double precision,
    last_location_at timestamp with time zone,
    offered_at timestamp with time zone,
    offer_expires_at timestamp with time zone,
    assignment_source character varying(24),
    accepted_at timestamp with time zone,
    location_id bigint NOT NULL,
    proof_code_hash character varying(128),
    proof_code_expires_at timestamp with time zone,
    proof_code_attempts integer DEFAULT 0 NOT NULL,
    proof_code_issued_by uuid,
    proof_code_issued_at timestamp with time zone,
    proof_code_verified_at timestamp with time zone,
    CONSTRAINT restaurant_runner_tasks_assignment_source_check CHECK (((assignment_source)::text = ANY ((ARRAY['manager'::character varying, 'self_claim'::character varying, 'automatic'::character varying, 'system'::character varying])::text[]))),
    CONSTRAINT restaurant_runner_tasks_status_check CHECK (((status)::text = ANY ((ARRAY['Queued'::character varying, 'Assigned'::character varying, 'Ready'::character varying, 'Picked up'::character varying, 'En route'::character varying, 'Completed'::character varying, 'Issue'::character varying, 'Cancelled'::character varying])::text[]))),
    CONSTRAINT restaurant_runner_tasks_task_type_check CHECK (((task_type)::text = ANY ((ARRAY['Delivery'::character varying, 'Customer pickup'::character varying, 'Catering'::character varying, 'Logistics'::character varying, 'Supplier return'::character varying])::text[])))
);


ALTER TABLE public.restaurant_runner_tasks OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_runner_tasks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_runner_tasks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_runner_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_runner_tasks_id_seq OWNED BY public.restaurant_runner_tasks.id;


--
-- Name: restaurant_schedule_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_schedule_versions (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    restaurant_id bigint,
    location_id bigint,
    published_by uuid,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    shift_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    shift_count integer DEFAULT 0 NOT NULL,
    week_start date,
    week_end date,
    rule_warnings jsonb DEFAULT '[]'::jsonb NOT NULL,
    notes text
);


ALTER TABLE public.restaurant_schedule_versions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_schedule_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_schedule_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_schedule_versions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_schedule_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_schedule_versions_id_seq OWNED BY public.restaurant_schedule_versions.id;


--
-- Name: restaurant_scheduled_menu_changes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_scheduled_menu_changes (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    menu_item_id bigint NOT NULL,
    price_cents integer,
    is_available boolean,
    effective_at timestamp with time zone NOT NULL,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    applied_at timestamp with time zone,
    failure text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_scheduled_menu_changes_check CHECK (((price_cents IS NOT NULL) OR (is_available IS NOT NULL))),
    CONSTRAINT restaurant_scheduled_menu_changes_price_cents_check CHECK ((price_cents >= 0)),
    CONSTRAINT restaurant_scheduled_menu_changes_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'applied'::character varying, 'cancelled'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.restaurant_scheduled_menu_changes OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_scheduled_menu_changes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_scheduled_menu_changes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_scheduled_menu_changes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_scheduled_menu_changes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_scheduled_menu_changes_id_seq OWNED BY public.restaurant_scheduled_menu_changes.id;


--
-- Name: restaurant_scheduled_report_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_scheduled_report_deliveries (
    id bigint NOT NULL,
    scheduled_report_id bigint NOT NULL,
    business_date date NOT NULL,
    report_type text NOT NULL,
    as_of timestamp with time zone NOT NULL,
    snapshot boolean DEFAULT true NOT NULL,
    locked_close boolean DEFAULT false NOT NULL,
    channel text NOT NULL,
    status text DEFAULT 'sent'::text NOT NULL,
    recipient_count integer DEFAULT 0 NOT NULL,
    error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_at timestamp with time zone,
    CONSTRAINT restaurant_scheduled_report_deliveries_recipient_count_check CHECK ((recipient_count >= 0)),
    CONSTRAINT restaurant_scheduled_report_deliveries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'failed'::text])))
);


ALTER TABLE public.restaurant_scheduled_report_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_scheduled_report_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_scheduled_report_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_scheduled_report_deliveries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_scheduled_report_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_scheduled_report_deliveries_id_seq OWNED BY public.restaurant_scheduled_report_deliveries.id;


--
-- Name: restaurant_scheduled_report_recipient_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_scheduled_report_recipient_deliveries (
    id bigint NOT NULL,
    delivery_id bigint NOT NULL,
    scheduled_report_id bigint NOT NULL,
    business_date date NOT NULL,
    recipient_type text NOT NULL,
    recipient text NOT NULL,
    channel text NOT NULL,
    status text NOT NULL,
    error text,
    attempts integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_scheduled_report_recipient_deli_recipient_type_check CHECK ((recipient_type = ANY (ARRAY['user'::text, 'email'::text]))),
    CONSTRAINT restaurant_scheduled_report_recipient_deliveries_attempts_check CHECK ((attempts >= 1)),
    CONSTRAINT restaurant_scheduled_report_recipient_deliveries_channel_check CHECK ((channel = ANY (ARRAY['in_app'::text, 'email'::text]))),
    CONSTRAINT restaurant_scheduled_report_recipient_deliveries_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'failed'::text])))
);


ALTER TABLE public.restaurant_scheduled_report_recipient_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_scheduled_report_recipient_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_scheduled_report_recipient_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_scheduled_report_recipient_deliveries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_scheduled_report_recipient_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_scheduled_report_recipient_deliveries_id_seq OWNED BY public.restaurant_scheduled_report_recipient_deliveries.id;


--
-- Name: restaurant_scheduled_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_scheduled_reports (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    report_type text NOT NULL,
    frequency text DEFAULT 'daily'::text NOT NULL,
    delivery_channel text DEFAULT 'in_app'::text NOT NULL,
    recipients jsonb DEFAULT '[]'::jsonb NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    last_run_at timestamp with time zone,
    last_business_date date,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    brand_id bigint,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    CONSTRAINT restaurant_scheduled_reports_delivery_channel_check CHECK ((delivery_channel = ANY (ARRAY['in_app'::text, 'email'::text, 'both'::text]))),
    CONSTRAINT restaurant_scheduled_reports_digest_brand_check CHECK (((report_type <> ALL (ARRAY['hq_digest'::text, 'franchise_digest'::text])) OR (brand_id IS NOT NULL))),
    CONSTRAINT restaurant_scheduled_reports_frequency_check CHECK ((frequency = ANY (ARRAY['daily'::text, 'weekly'::text]))),
    CONSTRAINT restaurant_scheduled_reports_report_type_check CHECK ((report_type = ANY (ARRAY['daily_close'::text, 'labor'::text, 'exceptions'::text, 'hq_digest'::text, 'franchise_digest'::text])))
);


ALTER TABLE public.restaurant_scheduled_reports OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_scheduled_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_scheduled_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_scheduled_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_scheduled_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_scheduled_reports_id_seq OWNED BY public.restaurant_scheduled_reports.id;


--
-- Name: restaurant_screen_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_screen_events (
    restaurant_id bigint NOT NULL,
    revision bigint NOT NULL,
    location_id bigint,
    kind text NOT NULL,
    entity_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone
);


ALTER TABLE public.restaurant_screen_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_screen_streams; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_screen_streams (
    restaurant_id bigint NOT NULL,
    revision bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_screen_streams OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_screen_tickets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_screen_tickets (
    id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    device_id bigint,
    created_by uuid,
    payload jsonb NOT NULL,
    request_hash text NOT NULL,
    expected_total_cents bigint,
    status text DEFAULT 'pending'::text NOT NULL,
    order_id bigint,
    conflict_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_screen_tickets_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'conflict'::text, 'dismissed'::text])))
);


ALTER TABLE public.restaurant_screen_tickets OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_shift_checkins; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_shift_checkins (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    user_id uuid NOT NULL,
    shift_id bigint,
    station_id bigint,
    station_assigned_by uuid,
    location_confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    handoff_seen_at timestamp with time zone,
    readiness_ack_at timestamp with time zone,
    readiness_items jsonb,
    break_started_at timestamp with time zone,
    last_break_ended_at timestamp with time zone,
    ended_at timestamp with time zone,
    end_summary jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_shift_checkins OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_shift_checkins_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_shift_checkins_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_shift_checkins_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_shift_checkins_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_shift_checkins_id_seq OWNED BY public.restaurant_shift_checkins.id;


--
-- Name: restaurant_shift_ledger_disputes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_shift_ledger_disputes (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    location_id bigint,
    employee_user_id uuid NOT NULL,
    ledger_event_id bigint NOT NULL,
    category character varying(24) NOT NULL,
    reason text NOT NULL,
    status character varying(16) DEFAULT 'open'::character varying NOT NULL,
    resolved_by uuid,
    resolution_note text,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_shift_ledger_disputes_category_check CHECK (((category)::text = ANY ((ARRAY['wrong_time'::character varying, 'missing_punch'::character varying, 'break'::character varying, 'schedule'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT restaurant_shift_ledger_disputes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'resolved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.restaurant_shift_ledger_disputes OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_shift_ledger_disputes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_shift_ledger_disputes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_shift_ledger_disputes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_shift_ledger_disputes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_shift_ledger_disputes_id_seq OWNED BY public.restaurant_shift_ledger_disputes.id;


--
-- Name: restaurant_shift_ledger_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_shift_ledger_events (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    restaurant_id bigint,
    location_id bigint,
    employee_user_id uuid NOT NULL,
    shift_id bigint,
    time_entry_id bigint,
    event_type character varying(32) NOT NULL,
    actor_user_id uuid,
    actor_role character varying(16) DEFAULT 'employee'::character varying NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    work_date date,
    store_timezone character varying(64),
    before_clock_in_at timestamp with time zone,
    before_clock_out_at timestamp with time zone,
    after_clock_in_at timestamp with time zone,
    after_clock_out_at timestamp with time zone,
    hours_worked numeric(6,2),
    reason text,
    source character varying(16) DEFAULT 'portal'::character varying NOT NULL,
    client_event_id uuid,
    idempotency_key character varying(160) NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    prev_event_hash character varying(64),
    event_hash character varying(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_shift_ledger_events_actor_role_check CHECK (((actor_role)::text = ANY ((ARRAY['employee'::character varying, 'manager'::character varying, 'system'::character varying])::text[]))),
    CONSTRAINT restaurant_shift_ledger_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['shift_published'::character varying, 'clock_in'::character varying, 'clock_out'::character varying, 'break_start'::character varying, 'break_end'::character varying, 'attestation'::character varying, 'correction_requested'::character varying, 'correction_approved'::character varying, 'correction_rejected'::character varying, 'manager_edit'::character varying, 'void'::character varying, 'dispute_opened'::character varying, 'dispute_resolved'::character varying])::text[]))),
    CONSTRAINT restaurant_shift_ledger_events_source_check CHECK (((source)::text = ANY ((ARRAY['portal'::character varying, 'manager'::character varying, 'offline_sync'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.restaurant_shift_ledger_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_shift_ledger_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_shift_ledger_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_shift_ledger_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_shift_ledger_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_shift_ledger_events_id_seq OWNED BY public.restaurant_shift_ledger_events.id;


--
-- Name: restaurant_sop_acknowledgements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_sop_acknowledgements (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    sop_id bigint NOT NULL,
    user_id uuid NOT NULL,
    sop_version integer NOT NULL,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL,
    signature_storage_key text,
    signature_encrypted_storage_key text,
    signature_encrypted_payload_format text,
    signature_encrypted_at timestamp with time zone,
    signature_size_bytes integer,
    CONSTRAINT restaurant_sop_signature_shadow_check CHECK ((((signature_encrypted_storage_key IS NULL) AND (signature_encrypted_payload_format IS NULL) AND (signature_encrypted_at IS NULL) AND (signature_size_bytes IS NULL)) OR ((signature_storage_key IS NOT NULL) AND (signature_encrypted_storage_key IS NOT NULL) AND (signature_encrypted_payload_format IS NOT NULL) AND (signature_encrypted_at IS NOT NULL) AND (signature_size_bytes IS NOT NULL) AND (signature_encrypted_storage_key ~ '^private/encrypted-restaurant-sop-signatures/[a-f0-9]{64}[.]enc$'::text) AND (signature_encrypted_payload_format = 'restaurant-sop-signature-v2'::text) AND ((signature_size_bytes >= 8) AND (signature_size_bytes <= 2097152)))))
);


ALTER TABLE public.restaurant_sop_acknowledgements OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_sop_acknowledgements_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_sop_acknowledgements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_sop_acknowledgements_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_sop_acknowledgements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_sop_acknowledgements_id_seq OWNED BY public.restaurant_sop_acknowledgements.id;


--
-- Name: restaurant_sop_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_sop_versions (
    sop_id bigint NOT NULL,
    version integer NOT NULL,
    title text NOT NULL,
    body text,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_sop_versions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_sops; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_sops (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    title character varying(200) NOT NULL,
    category character varying(40) DEFAULT 'general'::character varying NOT NULL,
    body text,
    version integer DEFAULT 1 NOT NULL,
    is_published boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    CONSTRAINT restaurant_sops_category_check CHECK (((category)::text = ANY ((ARRAY['general'::character varying, 'kitchen'::character varying, 'front_of_house'::character varying, 'cleaning'::character varying, 'food_safety'::character varying, 'opening'::character varying, 'closing'::character varying, 'safety'::character varying])::text[])))
);


ALTER TABLE public.restaurant_sops OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_sops_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_sops_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_sops_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_sops_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_sops_id_seq OWNED BY public.restaurant_sops.id;


--
-- Name: restaurant_staff_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_staff_documents (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    user_id uuid,
    doc_type character varying(40) NOT NULL,
    title character varying(200) NOT NULL,
    storage_key text NOT NULL,
    original_filename character varying(255),
    content_type character varying(120),
    size_bytes bigint,
    issued_on date,
    expires_on date,
    verification_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    verified_by uuid,
    verified_at timestamp with time zone,
    uploaded_by uuid,
    expiry_alert_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    idempotency_key character varying(180),
    request_hash text,
    encrypted_storage_key text,
    encrypted_payload_format text,
    encrypted_at timestamp with time zone,
    CONSTRAINT restaurant_staff_documents_doc_type_check CHECK (((doc_type)::text = ANY ((ARRAY['certificate_food_handler'::character varying, 'certificate_allergen'::character varying, 'certificate_manager'::character varying, 'certificate_other'::character varying, 'id_document'::character varying, 'policy_handbook'::character varying, 'sop_document'::character varying, 'work_permit'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT restaurant_staff_documents_encrypted_shadow_check CHECK ((((encrypted_storage_key IS NULL) AND (encrypted_payload_format IS NULL) AND (encrypted_at IS NULL)) OR ((encrypted_storage_key IS NOT NULL) AND (NOT (encrypted_payload_format IS DISTINCT FROM 'staff-document-v2'::text)) AND (encrypted_at IS NOT NULL) AND (encrypted_storage_key ~ '^private/encrypted-staff-documents/[a-f0-9]{64}\.enc$'::text)))),
    CONSTRAINT restaurant_staff_documents_verification_status_check CHECK (((verification_status)::text = ANY ((ARRAY['pending'::character varying, 'verified'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.restaurant_staff_documents OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_staff_documents_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_staff_documents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_staff_documents_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_staff_documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_staff_documents_id_seq OWNED BY public.restaurant_staff_documents.id;


--
-- Name: restaurant_staff_pin_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_staff_pin_attempts (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    device_id bigint,
    staff_pin_id bigint,
    success boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_staff_pin_attempts OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_staff_pin_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_staff_pin_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_staff_pin_attempts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_staff_pin_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_staff_pin_attempts_id_seq OWNED BY public.restaurant_staff_pin_attempts.id;


--
-- Name: restaurant_staff_pins; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_staff_pins (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    staff_user_id uuid,
    staff_label character varying(160),
    pin_hash text NOT NULL,
    role_label character varying(120),
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    pin_digest text,
    location_id bigint
);


ALTER TABLE public.restaurant_staff_pins OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_staff_pins_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_staff_pins_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_staff_pins_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_staff_pins_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_staff_pins_id_seq OWNED BY public.restaurant_staff_pins.id;


--
-- Name: restaurant_staff_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_staff_sessions (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    device_id bigint,
    staff_pin_id bigint NOT NULL,
    staff_user_id uuid,
    token_hash text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_activity_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    end_reason character varying(40),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


ALTER TABLE public.restaurant_staff_sessions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_staff_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_staff_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_staff_sessions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_staff_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_staff_sessions_id_seq OWNED BY public.restaurant_staff_sessions.id;


--
-- Name: restaurant_stock_notices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_stock_notices (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    menu_item_id bigint,
    kind character varying(16) NOT NULL,
    note text,
    substitutes jsonb DEFAULT '[]'::jsonb NOT NULL,
    status character varying(12) DEFAULT 'open'::character varying NOT NULL,
    created_by uuid,
    resolved_by uuid,
    resolution text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT restaurant_stock_notices_kind_check CHECK (((kind)::text = ANY ((ARRAY['low_stock'::character varying, 'substitution'::character varying, 'menu_correction'::character varying])::text[]))),
    CONSTRAINT restaurant_stock_notices_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'acknowledged'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.restaurant_stock_notices OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_stock_notices_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_stock_notices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_stock_notices_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_stock_notices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_stock_notices_id_seq OWNED BY public.restaurant_stock_notices.id;


--
-- Name: restaurant_store_forward_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_store_forward_settings (
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    max_transaction_cents integer DEFAULT 5000 NOT NULL,
    max_daily_cents integer DEFAULT 50000 NOT NULL,
    allowed_card_brands text[] DEFAULT ARRAY[]::text[] NOT NULL,
    require_manager_pin_above_cents integer,
    settlement_mode character varying(24) DEFAULT 'manual_review'::character varying NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_store_forward_set_require_manager_pin_above_ce_check CHECK (((require_manager_pin_above_cents IS NULL) OR (require_manager_pin_above_cents > 0))),
    CONSTRAINT restaurant_store_forward_settings_max_daily_cents_check CHECK ((max_daily_cents > 0)),
    CONSTRAINT restaurant_store_forward_settings_max_transaction_cents_check CHECK ((max_transaction_cents > 0)),
    CONSTRAINT restaurant_store_forward_settings_settlement_mode_check CHECK (((settlement_mode)::text = ANY ((ARRAY['manual_review'::character varying, 'automatic'::character varying])::text[])))
);


ALTER TABLE public.restaurant_store_forward_settings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_store_menu_overrides; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_store_menu_overrides (
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    menu_item_id bigint NOT NULL,
    price_cents integer,
    is_available boolean,
    available_again_at timestamp with time zone,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    inventory_available boolean,
    inventory_availability_state character varying(24),
    CONSTRAINT restaurant_store_menu_overrides_check CHECK (((available_again_at IS NULL) OR (is_available IS FALSE))),
    CONSTRAINT restaurant_store_menu_overrides_inventory_state_check CHECK (((inventory_availability_state IS NULL) OR ((inventory_availability_state)::text = ANY ((ARRAY['available'::character varying, 'limited'::character varying, 'unavailable'::character varying])::text[])))),
    CONSTRAINT restaurant_store_menu_overrides_price_cents_check CHECK ((price_cents >= 0))
);


ALTER TABLE public.restaurant_store_menu_overrides OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_case_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_support_case_assignments (
    id bigint NOT NULL,
    case_id bigint NOT NULL,
    assigned_to_type character varying(24) NOT NULL,
    assigned_to_user_id uuid,
    assigned_to_restaurant_id bigint,
    assigned_by_user_id uuid,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_support_case_assignments_assigned_to_type_check CHECK (((assigned_to_type)::text = ANY ((ARRAY['restaurant'::character varying, 'oxsteed'::character varying, 'runner'::character varying, 'shared'::character varying])::text[])))
);


ALTER TABLE public.restaurant_support_case_assignments OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_case_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_support_case_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_support_case_assignments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_case_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_support_case_assignments_id_seq OWNED BY public.restaurant_support_case_assignments.id;


--
-- Name: restaurant_support_case_attachments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_support_case_attachments (
    id bigint NOT NULL,
    case_id bigint NOT NULL,
    uploaded_by_user_id uuid,
    file_url text NOT NULL,
    file_type character varying(120),
    file_name character varying(255),
    file_size integer,
    attachment_type character varying(32) DEFAULT 'photo'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    file_key text,
    encrypted_storage_key text,
    encrypted_payload_format text,
    encrypted_at timestamp with time zone,
    CONSTRAINT restaurant_support_attachment_shadow_shape CHECK ((((encrypted_storage_key IS NULL) AND (encrypted_payload_format IS NULL) AND (encrypted_at IS NULL)) OR ((encrypted_storage_key IS NOT NULL) AND (encrypted_payload_format IS NOT NULL) AND (encrypted_at IS NOT NULL) AND (encrypted_storage_key ~ '^private/encrypted-restaurant-support-attachments/[a-f0-9]{64}\.enc$'::text) AND (encrypted_payload_format = 'restaurant-support-attachment-v2'::text)))),
    CONSTRAINT restaurant_support_case_attachments_attachment_type_check CHECK (((attachment_type)::text = ANY ((ARRAY['photo'::character varying, 'receipt'::character varying, 'document'::character varying, 'proof'::character varying])::text[]))),
    CONSTRAINT restaurant_support_case_attachments_file_size_check CHECK (((file_size IS NULL) OR (file_size >= 0)))
);


ALTER TABLE public.restaurant_support_case_attachments OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_case_attachments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_support_case_attachments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_support_case_attachments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_case_attachments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_support_case_attachments_id_seq OWNED BY public.restaurant_support_case_attachments.id;


--
-- Name: restaurant_support_case_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_support_case_events (
    id bigint NOT NULL,
    case_id bigint NOT NULL,
    actor_user_id uuid,
    actor_type character varying(24) DEFAULT 'system'::character varying NOT NULL,
    event_type character varying(64) NOT NULL,
    old_value text,
    new_value text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_support_case_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_case_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_support_case_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_support_case_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_case_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_support_case_events_id_seq OWNED BY public.restaurant_support_case_events.id;


--
-- Name: restaurant_support_case_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_support_case_messages (
    id bigint NOT NULL,
    case_id bigint NOT NULL,
    sender_user_id uuid,
    sender_type character varying(24) NOT NULL,
    message text NOT NULL,
    internal_note boolean DEFAULT false NOT NULL,
    language character varying(12) DEFAULT 'en'::character varying NOT NULL,
    translated_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    client_message_id uuid,
    message_encrypted text,
    translated_message_encrypted text,
    translated_message_present boolean,
    message_encryption_version smallint,
    CONSTRAINT restaurant_support_case_message_envelope_consistent CHECK ((((message_encryption_version IS NULL) AND (message_encrypted IS NULL) AND (translated_message_encrypted IS NULL) AND (translated_message_present IS NULL)) OR ((NOT (message_encryption_version IS DISTINCT FROM 2)) AND (message_encrypted IS NOT NULL) AND (translated_message_present IS NOT NULL) AND (translated_message_present = (translated_message IS NOT NULL)) AND (translated_message_present = (translated_message_encrypted IS NOT NULL))))),
    CONSTRAINT restaurant_support_case_messages_sender_type_check CHECK (((sender_type)::text = ANY ((ARRAY['customer'::character varying, 'restaurant'::character varying, 'oxsteed'::character varying, 'runner'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.restaurant_support_case_messages OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_case_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_support_case_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_support_case_messages_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_case_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_support_case_messages_id_seq OWNED BY public.restaurant_support_case_messages.id;


--
-- Name: restaurant_support_cases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_support_cases (
    id bigint NOT NULL,
    public_case_number character varying(32) NOT NULL,
    order_id bigint,
    restaurant_id bigint NOT NULL,
    customer_user_id uuid,
    issue_type character varying(48) NOT NULL,
    issue_subtype character varying(120),
    title character varying(240) NOT NULL,
    description text NOT NULL,
    status character varying(40) DEFAULT 'new'::character varying NOT NULL,
    priority character varying(16) DEFAULT 'normal'::character varying NOT NULL,
    severity character varying(32) DEFAULT 'moderate'::character varying NOT NULL,
    owner_type character varying(24) DEFAULT 'restaurant'::character varying NOT NULL,
    owner_restaurant_user_id uuid,
    owner_oxsteed_user_id uuid,
    assigned_to_user_id uuid,
    source character varying(40) DEFAULT 'customer_app'::character varying NOT NULL,
    language character varying(12) DEFAULT 'en'::character varying NOT NULL,
    customer_locale character varying(32),
    country_code character(2) DEFAULT 'US'::bpchar NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    requested_resolution character varying(48),
    final_resolution character varying(48),
    resolution_amount_cents integer,
    requested_refund_amount_cents integer,
    approved_refund_amount_cents integer,
    refund_status character varying(32),
    refund_reason text,
    refund_approved_by uuid,
    refund_approved_at timestamp with time zone,
    credit_status character varying(32),
    store_credit_amount_cents integer,
    replacement_order_id bigint,
    payment_transaction_id character varying(255),
    order_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    involved_order_items jsonb DEFAULT '[]'::jsonb NOT NULL,
    delivery_runner_id uuid,
    is_escalated boolean DEFAULT false NOT NULL,
    escalated_at timestamp with time zone,
    escalation_reason text,
    due_at timestamp with time zone,
    first_response_at timestamp with time zone,
    resolved_at timestamp with time zone,
    closed_at timestamp with time zone,
    reopened_at timestamp with time zone,
    archived_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    client_request_id uuid,
    CONSTRAINT restaurant_support_cases_approved_refund_amount_cents_check CHECK (((approved_refund_amount_cents IS NULL) OR (approved_refund_amount_cents >= 0))),
    CONSTRAINT restaurant_support_cases_credit_status_check CHECK (((credit_status IS NULL) OR ((credit_status)::text = ANY ((ARRAY['not_requested'::character varying, 'offered'::character varying, 'accepted'::character varying, 'issued'::character varying, 'declined'::character varying])::text[])))),
    CONSTRAINT restaurant_support_cases_issue_type_check CHECK (((issue_type)::text = ANY ((ARRAY['missing_item'::character varying, 'wrong_item'::character varying, 'food_quality'::character varying, 'late_order'::character varying, 'payment_problem'::character varying, 'restaurant_closed'::character varying, 'delivery_issue'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT restaurant_support_cases_owner_type_check CHECK (((owner_type)::text = ANY ((ARRAY['restaurant'::character varying, 'oxsteed'::character varying, 'runner'::character varying, 'shared'::character varying])::text[]))),
    CONSTRAINT restaurant_support_cases_priority_check CHECK (((priority)::text = ANY ((ARRAY['low'::character varying, 'normal'::character varying, 'high'::character varying, 'urgent'::character varying])::text[]))),
    CONSTRAINT restaurant_support_cases_refund_status_check CHECK (((refund_status IS NULL) OR ((refund_status)::text = ANY ((ARRAY['not_requested'::character varying, 'requested'::character varying, 'pending_approval'::character varying, 'approved'::character varying, 'denied'::character varying, 'processed'::character varying, 'failed'::character varying])::text[])))),
    CONSTRAINT restaurant_support_cases_requested_refund_amount_cents_check CHECK (((requested_refund_amount_cents IS NULL) OR (requested_refund_amount_cents >= 0))),
    CONSTRAINT restaurant_support_cases_requested_resolution_check CHECK (((requested_resolution)::text = ANY ((ARRAY['refund'::character varying, 'partial_refund'::character varying, 'store_credit'::character varying, 'replacement_item'::character varying, 'remake_order'::character varying, 'discount_code'::character varying, 'apology_only'::character varying, 'no_action'::character varying, 'escalate_to_oxsteed'::character varying])::text[]))),
    CONSTRAINT restaurant_support_cases_resolution_amount_cents_check CHECK (((resolution_amount_cents IS NULL) OR (resolution_amount_cents >= 0))),
    CONSTRAINT restaurant_support_cases_severity_check CHECK (((severity)::text = ANY ((ARRAY['minor'::character varying, 'moderate'::character varying, 'serious'::character varying, 'safety_sensitive'::character varying, 'payment_sensitive'::character varying, 'fraud_sensitive'::character varying])::text[]))),
    CONSTRAINT restaurant_support_cases_status_check CHECK (((status)::text = ANY ((ARRAY['new'::character varying, 'awaiting_restaurant'::character varying, 'awaiting_customer'::character varying, 'awaiting_oxsteed'::character varying, 'awaiting_runner'::character varying, 'investigating'::character varying, 'resolution_offered'::character varying, 'resolved'::character varying, 'closed'::character varying, 'reopened'::character varying, 'escalated'::character varying, 'canceled'::character varying])::text[]))),
    CONSTRAINT restaurant_support_cases_store_credit_amount_cents_check CHECK (((store_credit_amount_cents IS NULL) OR (store_credit_amount_cents >= 0)))
);


ALTER TABLE public.restaurant_support_cases OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_cases_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_support_cases_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_support_cases_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_cases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_support_cases_id_seq OWNED BY public.restaurant_support_cases.id;


--
-- Name: restaurant_support_notification_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_support_notification_events (
    id bigint NOT NULL,
    case_id bigint NOT NULL,
    recipient_user_id uuid,
    recipient_type character varying(24) NOT NULL,
    event_type character varying(64) NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    delivery_status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    claimed_at timestamp with time zone,
    last_error text,
    CONSTRAINT restaurant_support_notification_events_delivery_status_ck CHECK (((delivery_status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'sent'::character varying, 'skipped'::character varying, 'failed'::character varying])::text[]))),
    CONSTRAINT restaurant_support_notification_events_recipient_type_check CHECK (((recipient_type)::text = ANY ((ARRAY['customer'::character varying, 'restaurant'::character varying, 'oxsteed'::character varying, 'runner'::character varying])::text[])))
);


ALTER TABLE public.restaurant_support_notification_events OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_notification_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_support_notification_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_support_notification_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_notification_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_support_notification_events_id_seq OWNED BY public.restaurant_support_notification_events.id;


--
-- Name: restaurant_support_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_support_policies (
    id bigint NOT NULL,
    restaurant_id bigint,
    issue_type character varying(48) NOT NULL,
    restaurant_can_resolve boolean DEFAULT true NOT NULL,
    max_refund_amount_cents integer,
    requires_oxsteed_approval boolean DEFAULT false NOT NULL,
    auto_escalate_after_minutes integer DEFAULT 30 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_support_policies_auto_escalate_after_minutes_check CHECK ((auto_escalate_after_minutes > 0)),
    CONSTRAINT restaurant_support_policies_max_refund_amount_cents_check CHECK (((max_refund_amount_cents IS NULL) OR (max_refund_amount_cents >= 0)))
);


ALTER TABLE public.restaurant_support_policies OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_policies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_support_policies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_support_policies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_support_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_support_policies_id_seq OWNED BY public.restaurant_support_policies.id;


--
-- Name: restaurant_table_seatings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_table_seatings (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    table_id bigint NOT NULL,
    order_id bigint,
    waitlist_id bigint,
    reservation_id bigint,
    party_size integer NOT NULL,
    seated_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    CONSTRAINT restaurant_table_seatings_party_size_check CHECK ((party_size > 0))
);


ALTER TABLE public.restaurant_table_seatings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_table_seatings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_table_seatings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_table_seatings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_table_seatings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_table_seatings_id_seq OWNED BY public.restaurant_table_seatings.id;


--
-- Name: restaurant_tables; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_tables (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    name character varying(120) NOT NULL,
    capacity integer NOT NULL,
    section character varying(120),
    "position" jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_tables_capacity_check CHECK (((capacity > 0) AND (capacity <= 1000))),
    CONSTRAINT restaurant_tables_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'disabled'::character varying])::text[])))
);


ALTER TABLE public.restaurant_tables OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_tables_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_tables_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_tables_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_tables_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_tables_id_seq OWNED BY public.restaurant_tables.id;


--
-- Name: restaurant_tax_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_tax_rules (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    name character varying(120) NOT NULL,
    rate_bps integer NOT NULL,
    applies_to character varying(24) DEFAULT 'items'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    tax_category character varying(40),
    CONSTRAINT restaurant_tax_rules_applies_to_check CHECK (((applies_to)::text = ANY ((ARRAY['items'::character varying, 'delivery_fee'::character varying, 'service_fee'::character varying])::text[]))),
    CONSTRAINT restaurant_tax_rules_rate_bps_check CHECK (((rate_bps >= 0) AND (rate_bps <= 10000)))
);


ALTER TABLE public.restaurant_tax_rules OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_tax_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_tax_rules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_tax_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_tax_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_tax_rules_id_seq OWNED BY public.restaurant_tax_rules.id;


--
-- Name: restaurant_temperature_logs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_temperature_logs (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    area_id bigint,
    area_name character varying(160) NOT NULL,
    station_label character varying(120),
    reading_celsius numeric(5,2) NOT NULL,
    threshold_min_c numeric(5,2),
    threshold_max_c numeric(5,2),
    breach boolean DEFAULT false NOT NULL,
    recorded_by uuid,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    business_date date DEFAULT CURRENT_DATE NOT NULL,
    corrective_action_id bigint,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_temperature_logs OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_temperature_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_temperature_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_temperature_logs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_temperature_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_temperature_logs_id_seq OWNED BY public.restaurant_temperature_logs.id;


--
-- Name: restaurant_terminal_offline_leases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_terminal_offline_leases (
    id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    device_id bigint NOT NULL,
    shift_id bigint NOT NULL,
    provider_account_id text NOT NULL,
    currency_code character varying(3) NOT NULL,
    business_date date NOT NULL,
    budget_cents integer NOT NULL,
    max_transaction_cents integer NOT NULL,
    allowed_card_brands text[] NOT NULL,
    consumed_cents integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_by uuid NOT NULL,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_terminal_offline_leases_budget_cents_check CHECK ((budget_cents > 0)),
    CONSTRAINT restaurant_terminal_offline_leases_consumed_cents_check CHECK ((consumed_cents >= 0)),
    CONSTRAINT restaurant_terminal_offline_leases_max_transaction_cents_check CHECK ((max_transaction_cents > 0)),
    CONSTRAINT restaurant_terminal_offline_leases_status_check CHECK ((status = ANY (ARRAY['active'::text, 'closed'::text, 'expired'::text])))
);


ALTER TABLE public.restaurant_terminal_offline_leases OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_terminal_offline_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_terminal_offline_payments (
    offline_id uuid NOT NULL,
    lease_id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    screen_ticket_id uuid,
    food_order_id bigint,
    provider_payment_intent_id text,
    amount_cents integer NOT NULL,
    collected_at timestamp with time zone NOT NULL,
    status text DEFAULT 'recorded'::text NOT NULL,
    review_reasons text[] DEFAULT '{}'::text[] NOT NULL,
    resolved_by uuid,
    resolution_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_terminal_offline_payments_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_terminal_offline_payments_status_check CHECK ((status = ANY (ARRAY['recorded'::text, 'attached'::text, 'requires_reconciliation'::text, 'declined'::text, 'voided'::text])))
);


ALTER TABLE public.restaurant_terminal_offline_payments OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_terminal_offline_permits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_terminal_offline_permits (
    id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    device_id bigint NOT NULL,
    food_order_id bigint NOT NULL,
    shift_id bigint NOT NULL,
    amount_cents integer NOT NULL,
    currency_code character varying(3) NOT NULL,
    provider_account_id text NOT NULL,
    business_date date NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    policy_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid NOT NULL,
    provider_payment_intent_id text,
    pos_payment_id bigint,
    status text DEFAULT 'issued'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_id uuid,
    last_checked_at timestamp with time zone,
    CONSTRAINT restaurant_terminal_offline_permits_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_terminal_offline_permits_status_check CHECK ((status = ANY (ARRAY['issued'::text, 'forwarded'::text, 'captured'::text, 'declined'::text, 'requires_reconciliation'::text])))
);


ALTER TABLE public.restaurant_terminal_offline_permits OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_ticket_handoffs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_ticket_handoffs (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    order_id bigint NOT NULL,
    kind character varying(12) NOT NULL,
    from_user_id uuid,
    to_user_id uuid,
    from_station character varying(80),
    to_station character varying(80),
    order_item_ids bigint[],
    note text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_ticket_handoffs_kind_check CHECK (((kind)::text = ANY ((ARRAY['owner'::character varying, 'station'::character varying, 'prep'::character varying])::text[])))
);


ALTER TABLE public.restaurant_ticket_handoffs OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_ticket_handoffs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_ticket_handoffs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_ticket_handoffs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_ticket_handoffs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_ticket_handoffs_id_seq OWNED BY public.restaurant_ticket_handoffs.id;


--
-- Name: restaurant_tip_pool_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_tip_pool_settings (
    restaurant_id bigint NOT NULL,
    pooling_enabled boolean DEFAULT false NOT NULL,
    tip_out_rules jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_tip_pool_settings OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_topup_eligibility; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_topup_eligibility (
    restaurant_id bigint NOT NULL,
    status character varying(24) DEFAULT 'not_applied'::character varying NOT NULL,
    applied_at timestamp with time zone,
    decided_at timestamp with time zone,
    decided_by uuid,
    decision_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    CONSTRAINT restaurant_topup_eligibility_status_check CHECK (((status)::text = ANY ((ARRAY['not_applied'::character varying, 'pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'suspended'::character varying])::text[]))),
    CONSTRAINT restaurant_topup_eligibility_version_check CHECK ((version >= 1))
);


ALTER TABLE public.restaurant_topup_eligibility OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_topups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_topups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    restaurant_id bigint NOT NULL,
    user_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    currency character(3) NOT NULL,
    stripe_payment_intent_id character varying(255),
    status character varying(32) DEFAULT 'pending'::character varying NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    wallet_ledger_entry_id bigint,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    payment_method_type character varying(32),
    processing_at timestamp with time zone,
    failure_code character varying(80),
    return_url character varying(2048),
    CONSTRAINT restaurant_topups_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT restaurant_topups_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT restaurant_topups_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'canceled'::character varying, 'requires_attention'::character varying, 'clawed_back'::character varying])::text[])))
);


ALTER TABLE public.restaurant_topups OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_training_assignments (
    id bigint NOT NULL,
    module_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    user_id uuid,
    assigned_by uuid,
    due_at timestamp with time zone,
    status character varying(20) DEFAULT 'assigned'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts_used integer DEFAULT 0 NOT NULL,
    started_version integer,
    CONSTRAINT restaurant_training_assignments_status_check CHECK (((status)::text = ANY ((ARRAY['assigned'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'overdue'::character varying])::text[])))
);


ALTER TABLE public.restaurant_training_assignments OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_training_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_training_assignments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_training_assignments_id_seq OWNED BY public.restaurant_training_assignments.id;


--
-- Name: restaurant_training_auto_assign_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_training_auto_assign_rules (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    module_id bigint NOT NULL,
    target_role character varying(30),
    on_hire boolean DEFAULT true NOT NULL,
    due_days integer,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_training_auto_assign_rules OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_auto_assign_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_training_auto_assign_rules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_training_auto_assign_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_auto_assign_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_training_auto_assign_rules_id_seq OWNED BY public.restaurant_training_auto_assign_rules.id;


--
-- Name: restaurant_training_completions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_training_completions (
    id bigint NOT NULL,
    assignment_id bigint NOT NULL,
    score_pct integer NOT NULL,
    passed boolean NOT NULL,
    answers jsonb DEFAULT '[]'::jsonb NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL,
    module_version integer DEFAULT 1 NOT NULL,
    attempt_number integer DEFAULT 1 NOT NULL,
    expires_at timestamp with time zone,
    CONSTRAINT restaurant_training_completions_score_pct_check CHECK (((score_pct >= 0) AND (score_pct <= 100)))
);


ALTER TABLE public.restaurant_training_completions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_completions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_training_completions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_training_completions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_completions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_training_completions_id_seq OWNED BY public.restaurant_training_completions.id;


--
-- Name: restaurant_training_module_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_training_module_versions (
    id bigint NOT NULL,
    module_id bigint NOT NULL,
    version integer NOT NULL,
    title character varying(200) NOT NULL,
    description text,
    content text,
    category character varying(40) DEFAULT 'general'::character varying NOT NULL,
    pass_score_pct integer DEFAULT 80 NOT NULL,
    questions jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restaurant_training_module_versions_version_check CHECK ((version >= 1))
);


ALTER TABLE public.restaurant_training_module_versions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_module_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_training_module_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_training_module_versions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_module_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_training_module_versions_id_seq OWNED BY public.restaurant_training_module_versions.id;


--
-- Name: restaurant_training_modules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_training_modules (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    title character varying(200) NOT NULL,
    description text,
    content text,
    category character varying(40) DEFAULT 'general'::character varying NOT NULL,
    pass_score_pct integer DEFAULT 80 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    current_version integer DEFAULT 1 NOT NULL,
    valid_for_days integer,
    max_attempts integer DEFAULT 3 NOT NULL,
    archived_at timestamp with time zone,
    CONSTRAINT restaurant_training_modules_category_check CHECK (((category)::text = ANY ((ARRAY['general'::character varying, 'kitchen'::character varying, 'front_of_house'::character varying, 'cleaning'::character varying, 'food_safety'::character varying, 'customer_service'::character varying, 'safety'::character varying])::text[]))),
    CONSTRAINT restaurant_training_modules_max_attempts_check CHECK (((max_attempts >= 1) AND (max_attempts <= 20))),
    CONSTRAINT restaurant_training_modules_pass_score_pct_check CHECK (((pass_score_pct >= 0) AND (pass_score_pct <= 100))),
    CONSTRAINT restaurant_training_modules_valid_for_days_check CHECK (((valid_for_days IS NULL) OR (valid_for_days > 0)))
);


ALTER TABLE public.restaurant_training_modules OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_modules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_training_modules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_training_modules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_modules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_training_modules_id_seq OWNED BY public.restaurant_training_modules.id;


--
-- Name: restaurant_training_questions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_training_questions (
    id bigint NOT NULL,
    module_id bigint NOT NULL,
    question text NOT NULL,
    options jsonb DEFAULT '[]'::jsonb NOT NULL,
    correct_index integer DEFAULT 0 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.restaurant_training_questions OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_questions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_training_questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_training_questions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_training_questions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_training_questions_id_seq OWNED BY public.restaurant_training_questions.id;


--
-- Name: restaurant_waitlist_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.restaurant_waitlist_entries (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    guest_name character varying(160) NOT NULL,
    guest_phone character varying(40),
    guest_email character varying(320),
    party_size integer NOT NULL,
    quoted_wait_min integer,
    status character varying(24) DEFAULT 'waiting'::character varying NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    notified_at timestamp with time zone,
    seated_at timestamp with time zone,
    table_id bigint,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    notification_claimed_at timestamp with time zone,
    notification_claim_token uuid,
    idempotency_key character varying(180),
    CONSTRAINT restaurant_waitlist_entries_party_size_check CHECK (((party_size > 0) AND (party_size <= 1000))),
    CONSTRAINT restaurant_waitlist_entries_quoted_wait_min_check CHECK (((quoted_wait_min IS NULL) OR (quoted_wait_min >= 0))),
    CONSTRAINT restaurant_waitlist_entries_status_check CHECK (((status)::text = ANY ((ARRAY['waiting'::character varying, 'notified'::character varying, 'seated'::character varying, 'cancelled'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.restaurant_waitlist_entries OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_waitlist_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.restaurant_waitlist_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.restaurant_waitlist_entries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: restaurant_waitlist_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.restaurant_waitlist_entries_id_seq OWNED BY public.restaurant_waitlist_entries.id;


--
-- Name: review_case_private_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.review_case_private_notes (
    case_kind character varying(20) NOT NULL,
    case_id text NOT NULL,
    note character varying(2000) NOT NULL,
    updated_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    CONSTRAINT review_case_private_notes_case_kind_check CHECK (((case_kind)::text = ANY ((ARRAY['access'::character varying, 'provisioning'::character varying])::text[])))
);


ALTER TABLE public.review_case_private_notes OWNER TO baseline_fixture_owner;

--
-- Name: review_moderation_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.review_moderation_log (
    id bigint NOT NULL,
    review_id uuid,
    action character varying(50) NOT NULL,
    reason text,
    performed_by uuid NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    review_type character varying(20) DEFAULT 'product'::character varying NOT NULL,
    business_review_id bigint,
    food_review_id bigint,
    job_review_id uuid
);


ALTER TABLE public.review_moderation_log OWNER TO baseline_fixture_owner;

--
-- Name: review_moderation_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.review_moderation_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.review_moderation_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: review_moderation_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.review_moderation_log_id_seq OWNED BY public.review_moderation_log.id;


--
-- Name: review_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.review_reports (
    id bigint NOT NULL,
    review_id uuid,
    reported_by uuid NOT NULL,
    reason character varying(50) NOT NULL,
    description text,
    status character varying(20) DEFAULT 'open'::character varying,
    reviewed_by uuid,
    admin_notes text,
    resolution_action character varying(50),
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    client_request_id uuid,
    review_type character varying(20) DEFAULT 'product'::character varying NOT NULL,
    business_review_id bigint,
    food_review_id bigint,
    job_review_id uuid,
    CONSTRAINT chk_review_reports_single_target CHECK ((num_nonnulls(review_id, business_review_id, food_review_id, job_review_id) = 1)),
    CONSTRAINT chk_review_reports_type CHECK (((review_type)::text = ANY ((ARRAY['product'::character varying, 'business'::character varying, 'food'::character varying, 'job'::character varying])::text[])))
);


ALTER TABLE public.review_reports OWNER TO baseline_fixture_owner;

--
-- Name: review_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.review_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.review_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: review_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.review_reports_id_seq OWNED BY public.review_reports.id;


--
-- Name: reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.reviews (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    job_id uuid NOT NULL,
    reviewer_id uuid NOT NULL,
    reviewee_id uuid NOT NULL,
    rating smallint NOT NULL,
    comment text,
    is_public boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    flagged boolean DEFAULT false,
    flagged_reason text,
    removed boolean DEFAULT false,
    removed_reason text,
    removed_by uuid,
    response text,
    response_at timestamp with time zone,
    is_hidden boolean DEFAULT false NOT NULL,
    report_count integer DEFAULT 0 NOT NULL,
    moderation_reason character varying(255),
    CONSTRAINT reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.reviews OWNER TO baseline_fixture_owner;

--
-- Name: routing_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.routing_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    rule_name character varying(100) NOT NULL,
    rule_type character varying(50),
    description text,
    priority integer DEFAULT 0,
    condition jsonb,
    action jsonb,
    is_active boolean DEFAULT true,
    created_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.routing_rules OWNER TO baseline_fixture_owner;

--
-- Name: safety_sos_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.safety_sos_events (
    id bigint NOT NULL,
    user_id uuid,
    lat double precision,
    lng double precision,
    contact_name text,
    contact_phone text,
    job_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    acknowledged_at timestamp with time zone,
    acknowledged_by uuid,
    last_escalated_at timestamp with time zone,
    escalation_count integer DEFAULT 0 NOT NULL
);


ALTER TABLE public.safety_sos_events OWNER TO baseline_fixture_owner;

--
-- Name: safety_sos_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.safety_sos_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.safety_sos_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: safety_sos_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.safety_sos_events_id_seq OWNED BY public.safety_sos_events.id;


--
-- Name: satisfaction_surveys; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.satisfaction_surveys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    business_id integer NOT NULL,
    customer_id uuid NOT NULL,
    agent_id uuid,
    rating integer,
    nps_score integer,
    categories jsonb,
    comment text,
    follow_up_email_sent boolean DEFAULT false,
    responded_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.satisfaction_surveys OWNER TO baseline_fixture_owner;

--
-- Name: saved_helpers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.saved_helpers (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    note character varying(255),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.saved_helpers OWNER TO baseline_fixture_owner;

--
-- Name: saved_helpers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.saved_helpers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.saved_helpers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: saved_helpers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.saved_helpers_id_seq OWNED BY public.saved_helpers.id;


--
-- Name: saved_search_alerts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.saved_search_alerts (
    id integer NOT NULL,
    saved_search_id uuid NOT NULL,
    item_type text NOT NULL,
    item_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.saved_search_alerts OWNER TO baseline_fixture_owner;

--
-- Name: saved_search_alerts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.saved_search_alerts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.saved_search_alerts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: saved_search_alerts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.saved_search_alerts_id_seq OWNED BY public.saved_search_alerts.id;


--
-- Name: saved_search_content_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.saved_search_content_envelopes (
    saved_search_id uuid NOT NULL,
    name_encrypted text NOT NULL,
    query_encrypted text NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT saved_search_content_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.saved_search_content_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: saved_searches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.saved_searches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    keyword text,
    category text,
    city text,
    state text,
    radius_miles integer,
    min_budget integer,
    max_budget integer,
    notify boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    search_type text DEFAULT 'job'::text NOT NULL,
    query text,
    filters jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT chk_saved_searches_search_type CHECK ((search_type = ANY (ARRAY['job'::text, 'helper'::text, 'tool'::text, 'food'::text])))
);


ALTER TABLE public.saved_searches OWNER TO baseline_fixture_owner;

--
-- Name: scheduled_message_content_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.scheduled_message_content_envelopes (
    scheduled_message_id uuid NOT NULL,
    content_encrypted text NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scheduled_message_content_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.scheduled_message_content_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: scheduled_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.scheduled_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    content text NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    scheduled_for timestamp with time zone NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    client_message_id uuid DEFAULT gen_random_uuid() NOT NULL,
    sent_message_id uuid,
    failure_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scheduled_messages_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'cancelled'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.scheduled_messages OWNER TO baseline_fixture_owner;

--
-- Name: schema_audit; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.schema_audit (
    id integer NOT NULL,
    migration_version integer NOT NULL,
    table_name character varying(100) NOT NULL,
    change_description text NOT NULL,
    fixed_at timestamp with time zone DEFAULT now(),
    verified boolean DEFAULT false
);


ALTER TABLE public.schema_audit OWNER TO baseline_fixture_owner;

--
-- Name: schema_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.schema_audit_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.schema_audit_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: schema_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.schema_audit_id_seq OWNED BY public.schema_audit.id;


--
-- Name: security_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.security_audit_log (
    id bigint NOT NULL,
    user_id uuid,
    action character varying(100) NOT NULL,
    resource_type character varying(50),
    resource_id character varying(100),
    details jsonb,
    ip_address character varying(45),
    user_agent text,
    status character varying(20) DEFAULT 'success'::character varying,
    created_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.security_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: TABLE security_audit_log; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.security_audit_log IS 'Security audit trail for compliance and forensics';


--
-- Name: COLUMN security_audit_log.action; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.security_audit_log.action IS 'Action type: password_reset, email_change, payment_capture, job_cancel, account_suspend, etc.';


--
-- Name: COLUMN security_audit_log.resource_type; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.security_audit_log.resource_type IS 'Type of resource affected: job, payment, user_account, helper_profile, etc.';


--
-- Name: COLUMN security_audit_log.status; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.security_audit_log.status IS 'Outcome: success, failure, denied';


--
-- Name: security_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.security_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.security_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: security_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.security_audit_log_id_seq OWNED BY public.security_audit_log.id;


--
-- Name: service_account_credentials; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_account_credentials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provisioning_request_id uuid,
    business_id integer,
    owner_user_id uuid NOT NULL,
    credential_type text NOT NULL,
    scope text NOT NULL,
    reference text,
    reference_fingerprint text NOT NULL,
    key_hash text,
    key_last4 text,
    status text DEFAULT 'active'::text NOT NULL,
    expires_at timestamp with time zone,
    last_used_at timestamp with time zone,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    issued_by uuid,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    revoke_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT service_account_credentials_anchor_check CHECK (((provisioning_request_id IS NOT NULL) OR (business_id IS NOT NULL))),
    CONSTRAINT service_account_credentials_credential_type_check CHECK ((credential_type = ANY (ARRAY['service_account'::text, 'device'::text, 'partner'::text, 'staff_account'::text, 'business_api_key'::text]))),
    CONSTRAINT service_account_credentials_identity_check CHECK ((((reference IS NOT NULL) AND (key_hash IS NULL)) OR ((reference IS NULL) AND (key_hash IS NOT NULL)))),
    CONSTRAINT service_account_credentials_key_last4_check CHECK (((key_last4 IS NULL) OR (char_length(key_last4) = 4))),
    CONSTRAINT service_account_credentials_reference_check CHECK (((reference IS NULL) OR ((char_length(reference) >= 1) AND (char_length(reference) <= 200)))),
    CONSTRAINT service_account_credentials_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text])))
);


ALTER TABLE public.service_account_credentials OWNER TO baseline_fixture_owner;

--
-- Name: service_cancellation_policy; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_cancellation_policy (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id integer NOT NULL,
    cancellation_window_hours integer DEFAULT 24 NOT NULL,
    cancellation_fee_percent integer,
    cancellation_fee_fixed_cents bigint,
    free_cancellation_up_to_hours integer,
    no_show_fee_percent integer,
    no_show_fee_fixed_cents bigint,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT service_cancellation_policy_cancellation_fee_percent_check CHECK (((cancellation_fee_percent >= 0) AND (cancellation_fee_percent <= 100))),
    CONSTRAINT service_cancellation_policy_no_show_fee_percent_check CHECK (((no_show_fee_percent >= 0) AND (no_show_fee_percent <= 100)))
);


ALTER TABLE public.service_cancellation_policy OWNER TO baseline_fixture_owner;

--
-- Name: service_no_show_policy; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_no_show_policy (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id integer NOT NULL,
    grace_period_minutes integer DEFAULT 15,
    fee_percent integer,
    fee_fixed_cents bigint,
    max_no_shows_before_block integer,
    auto_cancel_after_no_show boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.service_no_show_policy OWNER TO baseline_fixture_owner;

--
-- Name: service_price_calculations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_price_calculations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    appointment_id uuid,
    service_id integer NOT NULL,
    customer_id uuid,
    booking_date date NOT NULL,
    booking_time time without time zone NOT NULL,
    base_price_cents bigint NOT NULL,
    final_price_cents bigint NOT NULL,
    calculation_details jsonb NOT NULL,
    applied_rules uuid[] DEFAULT ARRAY[]::uuid[],
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.service_price_calculations OWNER TO baseline_fixture_owner;

--
-- Name: service_price_constraints; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_price_constraints (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id integer NOT NULL,
    min_price_cents bigint,
    max_price_cents bigint,
    apply_to_all_rules boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT valid_price_range CHECK (((min_price_cents IS NULL) OR (max_price_cents IS NULL) OR (min_price_cents <= max_price_cents)))
);


ALTER TABLE public.service_price_constraints OWNER TO baseline_fixture_owner;

--
-- Name: service_price_customer_segment_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_price_customer_segment_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid NOT NULL,
    segment_name character varying(100) NOT NULL,
    segment_type character varying(50) NOT NULL,
    segment_criteria jsonb NOT NULL,
    price_multiplier numeric(5,2),
    price_modifier_cents bigint,
    min_customer_bookings integer DEFAULT 0,
    max_customer_bookings integer,
    description character varying(255),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT service_price_customer_segment_rules_segment_type_check CHECK (((segment_type)::text = ANY ((ARRAY['loyalty_tier'::character varying, 'first_time'::character varying, 'returning'::character varying, 'vip'::character varying, 'custom'::character varying])::text[])))
);


ALTER TABLE public.service_price_customer_segment_rules OWNER TO baseline_fixture_owner;

--
-- Name: service_price_demand_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_price_demand_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid NOT NULL,
    availability_threshold_percent integer NOT NULL,
    price_multiplier numeric(5,2) NOT NULL,
    price_modifier_cents bigint,
    description character varying(255),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT service_price_demand_rules_availability_threshold_percent_check CHECK (((availability_threshold_percent >= 0) AND (availability_threshold_percent <= 100))),
    CONSTRAINT service_price_demand_rules_price_multiplier_check CHECK ((price_multiplier > (0)::numeric))
);


ALTER TABLE public.service_price_demand_rules OWNER TO baseline_fixture_owner;

--
-- Name: service_price_rule_changes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_price_rule_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid NOT NULL,
    change_type character varying(50) NOT NULL,
    old_values jsonb,
    new_values jsonb,
    changed_by_id uuid NOT NULL,
    change_reason character varying(500),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT service_price_rule_changes_change_type_check CHECK (((change_type)::text = ANY ((ARRAY['created'::character varying, 'enabled'::character varying, 'disabled'::character varying, 'updated'::character varying, 'deleted'::character varying])::text[])))
);


ALTER TABLE public.service_price_rule_changes OWNER TO baseline_fixture_owner;

--
-- Name: service_price_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_price_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    service_id integer,
    rule_type character varying(50) NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    is_enabled boolean DEFAULT true,
    priority integer DEFAULT 100 NOT NULL,
    rule_config jsonb NOT NULL,
    created_by_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT service_price_rules_priority_check CHECK (((priority >= 1) AND (priority <= 1000))),
    CONSTRAINT service_price_rules_rule_type_check CHECK (((rule_type)::text = ANY ((ARRAY['base'::character varying, 'time'::character varying, 'demand'::character varying, 'volume'::character varying, 'segment'::character varying, 'seasonal'::character varying])::text[]))),
    CONSTRAINT service_rule_or_business_wide CHECK (((service_id IS NOT NULL) OR ((rule_type)::text = 'base'::text)))
);


ALTER TABLE public.service_price_rules OWNER TO baseline_fixture_owner;

--
-- Name: service_price_seasonal_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_price_seasonal_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid NOT NULL,
    season_name character varying(100) NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    price_multiplier numeric(5,2),
    fixed_price_cents bigint,
    price_modifier_cents bigint,
    apply_to_all_services boolean DEFAULT false,
    priority_override integer,
    description character varying(255),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT price_config CHECK (((fixed_price_cents IS NOT NULL) OR (price_multiplier IS NOT NULL) OR (price_modifier_cents IS NOT NULL))),
    CONSTRAINT valid_date_range CHECK ((start_date <= end_date))
);


ALTER TABLE public.service_price_seasonal_rules OWNER TO baseline_fixture_owner;

--
-- Name: service_price_time_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_price_time_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid NOT NULL,
    day_of_week integer,
    start_time time without time zone,
    end_time time without time zone,
    price_multiplier numeric(5,2) NOT NULL,
    price_modifier_cents bigint,
    is_peak boolean DEFAULT false,
    description character varying(255),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT service_price_time_rules_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6))),
    CONSTRAINT service_price_time_rules_price_multiplier_check CHECK ((price_multiplier > (0)::numeric)),
    CONSTRAINT time_multiplier_or_modifier CHECK ((((price_multiplier IS NOT NULL) AND (price_modifier_cents IS NULL)) OR ((price_multiplier IS NULL) AND (price_modifier_cents IS NOT NULL)) OR (price_multiplier IS NOT NULL)))
);


ALTER TABLE public.service_price_time_rules OWNER TO baseline_fixture_owner;

--
-- Name: service_price_volume_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_price_volume_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid NOT NULL,
    min_quantity integer NOT NULL,
    max_quantity integer,
    price_multiplier numeric(5,2),
    price_modifier_cents bigint,
    period character varying(50) DEFAULT 'month'::character varying,
    description character varying(255),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT max_gte_min CHECK (((max_quantity IS NULL) OR (max_quantity >= min_quantity))),
    CONSTRAINT service_price_volume_rules_min_quantity_check CHECK ((min_quantity > 0)),
    CONSTRAINT service_price_volume_rules_period_check CHECK (((period)::text = ANY ((ARRAY['order'::character varying, 'day'::character varying, 'week'::character varying, 'month'::character varying])::text[])))
);


ALTER TABLE public.service_price_volume_rules OWNER TO baseline_fixture_owner;

--
-- Name: service_pricing_analytics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.service_pricing_analytics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    service_id integer NOT NULL,
    date date NOT NULL,
    total_bookings integer DEFAULT 0,
    average_base_price_cents bigint,
    average_final_price_cents bigint,
    price_variance_percent numeric(5,2),
    peak_hour_bookings integer DEFAULT 0,
    off_peak_bookings integer DEFAULT 0,
    surge_pricing_applied_count integer DEFAULT 0,
    discount_applied_count integer DEFAULT 0,
    total_revenue_cents bigint DEFAULT 0,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.service_pricing_analytics OWNER TO baseline_fixture_owner;

--
-- Name: service_tier_analytics; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.service_tier_analytics AS
 SELECT cs.service_tier,
    count(DISTINCT css.id) AS total_requests,
    count(DISTINCT
        CASE
            WHEN ((css.status)::text = 'scheduled'::text) THEN css.id
            ELSE NULL::bigint
        END) AS scheduled_count,
    count(DISTINCT
        CASE
            WHEN ((css.status)::text = 'completed'::text) THEN css.id
            ELSE NULL::bigint
        END) AS completed_count,
    count(DISTINCT
        CASE
            WHEN ((css.status)::text = 'no_show'::text) THEN css.id
            ELSE NULL::bigint
        END) AS no_show_count,
    round(((100.0 * (count(DISTINCT
        CASE
            WHEN ((css.status)::text = 'completed'::text) THEN css.id
            ELSE NULL::bigint
        END))::numeric) / (NULLIF(count(DISTINCT css.id), 0))::numeric), 1) AS completion_rate,
    round(avg(
        CASE
            WHEN (csf.feedback_rating IS NOT NULL) THEN csf.feedback_rating
            ELSE NULL::integer
        END), 2) AS avg_rating,
    min(css.created_at) AS earliest_request,
    max(
        CASE
            WHEN ((css.status)::text = 'completed'::text) THEN css.updated_at
            ELSE NULL::timestamp without time zone
        END) AS latest_completion
   FROM ((public.consulting_sessions cs
     LEFT JOIN public.consulting_sessions_scheduled css ON ((cs.id = css.session_id)))
     LEFT JOIN public.consulting_session_followups csf ON ((css.id = csf.session_scheduled_id)))
  GROUP BY cs.service_tier;


ALTER VIEW public.service_tier_analytics OWNER TO baseline_fixture_owner;

--
-- Name: session_device_context_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.session_device_context_private (
    session_id integer NOT NULL,
    context_encrypted text NOT NULL,
    device_bidx character varying(64),
    device_index_key_id character varying(64) NOT NULL,
    CONSTRAINT session_device_context_private_device_bidx_check CHECK (((device_bidx IS NULL) OR ((device_bidx)::text ~ '^[0-9a-f]{64}$'::text)))
);


ALTER TABLE public.session_device_context_private OWNER TO baseline_fixture_owner;

--
-- Name: sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.sessions (
    id integer NOT NULL,
    user_id uuid,
    refresh_token character varying(255) NOT NULL,
    is_valid boolean DEFAULT true NOT NULL,
    device_info text,
    ip_address character varying(45),
    created_at timestamp with time zone DEFAULT now(),
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    parent_session_id bigint,
    is_revoked boolean DEFAULT false,
    regenerated_from_session_id bigint,
    absolute_expires_at timestamp with time zone,
    last_used_at timestamp with time zone,
    user_agent text,
    access_token_hash character varying(64),
    remember_me boolean DEFAULT false NOT NULL,
    refresh_replay_noted_at timestamp with time zone,
    csrf_sid text,
    business_id integer,
    last_activity_at timestamp with time zone
);


ALTER TABLE public.sessions OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN sessions.is_revoked; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.sessions.is_revoked IS 'Token has been revoked and cannot be used for refresh';


--
-- Name: sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.sessions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.sessions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.sessions_id_seq OWNED BY public.sessions.id;


--
-- Name: settings_change_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.settings_change_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    key text NOT NULL,
    proposed_value jsonb NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    proposed_by uuid NOT NULL,
    reviewed_by uuid,
    decided_at timestamp with time zone,
    effective_at timestamp with time zone,
    rollout_percent integer,
    rollout_segment jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    apply_attempts integer DEFAULT 0 NOT NULL,
    apply_last_error text,
    CONSTRAINT settings_change_requests_kind_check CHECK ((kind = ANY (ARRAY['setting'::text, 'flag'::text]))),
    CONSTRAINT settings_change_requests_rollout_percent_check CHECK (((rollout_percent >= 0) AND (rollout_percent <= 100))),
    CONSTRAINT settings_change_requests_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'approved'::text, 'rejected'::text, 'scheduled'::text, 'applied'::text, 'cancelled'::text, 'failed'::text])))
);


ALTER TABLE public.settings_change_requests OWNER TO baseline_fixture_owner;

--
-- Name: settlement_source_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.settlement_source_history (
    id bigint NOT NULL,
    source_kind text NOT NULL,
    source_id text NOT NULL,
    scope_id text,
    currency_code text,
    operation text NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    source jsonb NOT NULL,
    CONSTRAINT settlement_source_history_operation_check CHECK ((operation = ANY (ARRAY['baseline'::text, 'insert'::text, 'update'::text, 'delete'::text]))),
    CONSTRAINT settlement_source_history_source_check CHECK ((jsonb_typeof(source) = 'object'::text)),
    CONSTRAINT settlement_source_history_source_kind_check CHECK ((source_kind = ANY (ARRAY['business_invoice'::text, 'helper_job'::text, 'helper_payment'::text])))
);


ALTER TABLE public.settlement_source_history OWNER TO baseline_fixture_owner;

--
-- Name: settlement_source_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.settlement_source_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.settlement_source_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: settlement_source_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.settlement_source_history_id_seq OWNED BY public.settlement_source_history.id;


--
-- Name: settlement_statement_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.settlement_statement_documents (
    id uuid NOT NULL,
    product character varying(32) NOT NULL,
    scope_restaurant_id bigint,
    scope_business_id bigint,
    scope_helper_user_id uuid,
    currency_code character(3) NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    generated_at timestamp with time zone NOT NULL,
    generated_by uuid,
    document jsonb NOT NULL,
    content_hash character(64) NOT NULL,
    CONSTRAINT settlement_statement_documents_check CHECK ((period_to >= period_from)),
    CONSTRAINT settlement_statement_documents_content_hash_check CHECK ((content_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT settlement_statement_documents_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT settlement_statement_documents_product_check CHECK (((product)::text = ANY ((ARRAY['restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[]))),
    CONSTRAINT settlement_statement_documents_scope_shape_check CHECK (((((product)::text = 'restaurant_settlement'::text) AND (scope_restaurant_id IS NOT NULL) AND (scope_business_id IS NULL) AND (scope_helper_user_id IS NULL)) OR (((product)::text = 'helper_earnings'::text) AND (scope_helper_user_id IS NOT NULL) AND (scope_restaurant_id IS NULL) AND (scope_business_id IS NULL)) OR (((product)::text = 'business'::text) AND (scope_business_id IS NOT NULL) AND (scope_restaurant_id IS NULL) AND (scope_helper_user_id IS NULL))))
);


ALTER TABLE public.settlement_statement_documents OWNER TO baseline_fixture_owner;

--
-- Name: TABLE settlement_statement_documents; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.settlement_statement_documents IS 'On-demand immutable monthly settlement/earnings statements for restaurant_settlement, helper_earnings, and business products. Separate from credit_statement_documents: merchant money and customer stored value never share an archive scope.';


--
-- Name: shared_cart_views; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.shared_cart_views (
    id integer NOT NULL,
    shared_cart_id uuid NOT NULL,
    viewed_by_id uuid,
    view_timestamp timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    user_agent text,
    ip_hash character varying(64),
    action character varying(30),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.shared_cart_views OWNER TO baseline_fixture_owner;

--
-- Name: shared_cart_views_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.shared_cart_views_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.shared_cart_views_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: shared_cart_views_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.shared_cart_views_id_seq OWNED BY public.shared_cart_views.id;


--
-- Name: shared_carts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.shared_carts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cart_id uuid NOT NULL,
    share_token character varying(80) NOT NULL,
    shared_by uuid NOT NULL,
    customer_id uuid,
    can_modify boolean DEFAULT true,
    expires_at timestamp with time zone,
    view_count integer DEFAULT 0,
    last_viewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.shared_carts OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN shared_carts.share_token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.shared_carts.share_token IS 'Stored bearer-token hash v1.<sha256> (D-2821); plaintext shown once at share, legacy plaintext dual-read until swept.';


--
-- Name: shift_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.shift_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    agent_id uuid NOT NULL,
    day_of_week integer,
    start_time time without time zone,
    end_time time without time zone,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.shift_templates OWNER TO baseline_fixture_owner;

--
-- Name: shipment_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.shipment_documents (
    id integer NOT NULL,
    shipment_id integer NOT NULL,
    purchase_order_id integer,
    doc_type character varying(60) NOT NULL,
    file_url text NOT NULL,
    filename character varying(300),
    notes text,
    uploaded_by uuid,
    uploaded_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.shipment_documents OWNER TO baseline_fixture_owner;

--
-- Name: shipment_documents_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.shipment_documents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.shipment_documents_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: shipment_documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.shipment_documents_id_seq OWNED BY public.shipment_documents.id;


--
-- Name: shipment_milestones; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.shipment_milestones (
    id integer NOT NULL,
    shipment_id integer NOT NULL,
    milestone public.shipment_status NOT NULL,
    occurred_at timestamp with time zone DEFAULT now(),
    location character varying(200),
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.shipment_milestones OWNER TO baseline_fixture_owner;

--
-- Name: shipment_milestones_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.shipment_milestones_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.shipment_milestones_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: shipment_milestones_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.shipment_milestones_id_seq OWNED BY public.shipment_milestones.id;


--
-- Name: shipment_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.shipment_records (
    id integer NOT NULL,
    reference character varying(40) NOT NULL,
    purchase_order_id integer,
    pooled_order_id integer,
    lane_id integer NOT NULL,
    status public.shipment_status DEFAULT 'planned'::public.shipment_status,
    freight_option public.freight_option NOT NULL,
    carrier character varying(120),
    carrier_booking_ref character varying(100),
    tracking_number character varying(150),
    container_number character varying(60),
    vessel_name character varying(120),
    voyage_number character varying(60),
    bl_number character varying(80),
    awb_number character varying(80),
    origin_port character varying(100),
    destination_port character varying(100),
    origin_country character(2),
    destination_country character(2),
    total_cartons integer,
    total_weight_kg numeric(10,3),
    total_cbm numeric(10,4),
    estimated_value_usd numeric(14,2),
    freight_cost_usd numeric(12,2),
    customs_duty_usd numeric(12,2),
    insurance_usd numeric(10,2),
    booked_at timestamp with time zone,
    departed_at timestamp with time zone,
    arrived_at timestamp with time zone,
    customs_filed_at timestamp with time zone,
    customs_cleared_at timestamp with time zone,
    delivered_to_wh_at timestamp with time zone,
    eta timestamp with time zone,
    exception_reason text,
    assigned_coordinator uuid,
    notes text,
    internal_notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.shipment_records OWNER TO baseline_fixture_owner;

--
-- Name: shipment_records_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.shipment_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.shipment_records_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: shipment_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.shipment_records_id_seq OWNED BY public.shipment_records.id;


--
-- Name: shopping_cart_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.shopping_cart_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cart_id uuid NOT NULL,
    product_id uuid NOT NULL,
    quantity smallint DEFAULT 1 NOT NULL,
    unit_price_cents integer,
    notes text,
    sort_order smallint DEFAULT 0,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT shopping_cart_items_quantity_check CHECK ((quantity > 0))
);


ALTER TABLE public.shopping_cart_items OWNER TO baseline_fixture_owner;

--
-- Name: shopping_carts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.shopping_carts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid NOT NULL,
    job_id uuid,
    name character varying(255),
    description text,
    is_template boolean DEFAULT false,
    subtotal_cents integer DEFAULT 0,
    tax_cents integer DEFAULT 0,
    total_cents integer DEFAULT 0,
    currency character varying(3) DEFAULT 'USD'::character varying,
    status character varying(20) DEFAULT 'draft'::character varying,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    total_cents_verified_at timestamp without time zone
);


ALTER TABLE public.shopping_carts OWNER TO baseline_fixture_owner;

--
-- Name: signup_provisioning_decisions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.signup_provisioning_decisions (
    id bigint NOT NULL,
    request_id uuid NOT NULL,
    action character varying(40) NOT NULL,
    from_status character varying(30),
    to_status character varying(30) NOT NULL,
    request_version integer NOT NULL,
    actor_id uuid,
    actor_type character varying(20) NOT NULL,
    decision_note character varying(2000),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT signup_provisioning_decisions_actor_type_check CHECK (((actor_type)::text = ANY ((ARRAY['applicant'::character varying, 'reviewer'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.signup_provisioning_decisions OWNER TO baseline_fixture_owner;

--
-- Name: signup_provisioning_decisions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.signup_provisioning_decisions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.signup_provisioning_decisions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: signup_provisioning_decisions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.signup_provisioning_decisions_id_seq OWNED BY public.signup_provisioning_decisions.id;


--
-- Name: signup_provisioning_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.signup_provisioning_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    intent text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    note text,
    decision_note text,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    assigned_reviewer_id uuid,
    assigned_at timestamp with time zone,
    escalated_at timestamp with time zone,
    escalation_reason character varying(1000),
    escalated_by uuid,
    duplicate_of_id uuid,
    version integer DEFAULT 1 NOT NULL,
    owning_team text,
    handoff_at timestamp with time zone,
    handoff_by uuid,
    handoff_note text,
    issuance_status text DEFAULT 'not_started'::text NOT NULL,
    issued_at timestamp with time zone,
    issued_by uuid,
    issued_reference text,
    acknowledged_at timestamp with time zone,
    acknowledged_by uuid,
    acknowledgement_note text,
    service_account_credential_id uuid,
    use_case text,
    target_system text,
    data_accessed text,
    justification text,
    capability_summary text,
    environment text,
    approved_scope jsonb,
    owner_acknowledged_at timestamp with time zone,
    owner_acknowledged_by uuid,
    owner_acknowledgement_note text,
    activation_verified_at timestamp with time zone,
    activation_verified_by uuid,
    activation_verification_method text,
    activation_verification_note text,
    CONSTRAINT signup_provisioning_requests_activation_verification_meth_check CHECK (((activation_verification_method IS NULL) OR (activation_verification_method = ANY (ARRAY['applicant_attestation'::text, 'team_attestation'::text])))),
    CONSTRAINT signup_provisioning_requests_duplicate_of_not_self CHECK (((duplicate_of_id IS NULL) OR (duplicate_of_id <> id))),
    CONSTRAINT signup_provisioning_requests_environment_check CHECK (((environment IS NULL) OR (environment = ANY (ARRAY['test'::text, 'production'::text])))),
    CONSTRAINT signup_provisioning_requests_issuance_status_check CHECK ((issuance_status = ANY (ARRAY['not_started'::text, 'pending'::text, 'issued'::text, 'failed'::text]))),
    CONSTRAINT signup_provisioning_requests_kind_check CHECK ((kind = ANY (ARRAY['staff_reviewer'::text, 'staff_support'::text, 'staff_operations'::text, 'device'::text, 'service_account'::text, 'partner_application'::text]))),
    CONSTRAINT signup_provisioning_requests_owning_team_check CHECK (((owning_team IS NULL) OR (owning_team = ANY (ARRAY['admin_accounts'::text, 'platform_credentials'::text, 'partnerships'::text, 'operations'::text])))),
    CONSTRAINT signup_provisioning_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text]))),
    CONSTRAINT signup_provisioning_requests_target_system_check CHECK (((target_system IS NULL) OR ((char_length(target_system) >= 1) AND (char_length(target_system) <= 200))))
);


ALTER TABLE public.signup_provisioning_requests OWNER TO baseline_fixture_owner;

--
-- Name: sinking_funds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.sinking_funds (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    client_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    target_amount numeric(12,2) DEFAULT 0 NOT NULL,
    saved_amount numeric(12,2) DEFAULT 0 NOT NULL,
    target_date date,
    paycheck_interval character varying(20) DEFAULT 'biweekly'::character varying NOT NULL,
    icon character varying(80) DEFAULT 'banknote.fill'::character varying NOT NULL,
    color character varying(80) DEFAULT 'pillarSinking'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sinking_funds_paycheck_interval_check CHECK (((paycheck_interval)::text = ANY ((ARRAY['weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying])::text[])))
);


ALTER TABLE public.sinking_funds OWNER TO baseline_fixture_owner;

--
-- Name: sinking_funds_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.sinking_funds_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.sinking_funds_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: sinking_funds_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.sinking_funds_id_seq OWNED BY public.sinking_funds.id;


--
-- Name: site_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.site_links (
    key text NOT NULL,
    url text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    CONSTRAINT site_links_key_check CHECK ((key = ANY (ARRAY['facebook'::text, 'instagram'::text, 'linkedin'::text, 'x'::text, 'googlePlay'::text, 'appStore'::text])))
);


ALTER TABLE public.site_links OWNER TO baseline_fixture_owner;

--
-- Name: site_visits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.site_visits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    visited_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    path text NOT NULL,
    referrer text,
    ip_hash text NOT NULL,
    country_code character(2),
    country_name text,
    region_name text,
    city text,
    user_agent text,
    device_type text DEFAULT 'unknown'::text NOT NULL,
    is_bot boolean DEFAULT false NOT NULL,
    user_id uuid
);


ALTER TABLE public.site_visits OWNER TO baseline_fixture_owner;

--
-- Name: skill_badges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.skill_badges (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    category character varying(50) NOT NULL,
    awarded_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.skill_badges OWNER TO baseline_fixture_owner;

--
-- Name: skill_badges_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.skill_badges_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.skill_badges_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: skill_badges_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.skill_badges_id_seq OWNED BY public.skill_badges.id;


--
-- Name: skills_lookup; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.skills_lookup (
    id integer NOT NULL,
    name character varying(150) NOT NULL,
    category character varying(100),
    is_active boolean DEFAULT true,
    sanitized_name character varying(255)
);


ALTER TABLE public.skills_lookup OWNER TO baseline_fixture_owner;

--
-- Name: skills_lookup_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.skills_lookup_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.skills_lookup_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: skills_lookup_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.skills_lookup_id_seq OWNED BY public.skills_lookup.id;


--
-- Name: sms_logs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.sms_logs (
    id bigint NOT NULL,
    user_id uuid,
    phone_number character varying(20),
    message_body text,
    notification_type character varying(50),
    twilio_sid character varying(255),
    status character varying(50),
    error_message text,
    sent_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    message_hash character varying(64),
    message_preview character varying(60)
);


ALTER TABLE public.sms_logs OWNER TO baseline_fixture_owner;

--
-- Name: sms_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.sms_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.sms_logs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: sms_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.sms_logs_id_seq OWNED BY public.sms_logs.id;


--
-- Name: sms_opt_in_tokens; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.sms_opt_in_tokens (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    phone_number character varying(20) NOT NULL,
    token character varying(80),
    verified boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamp without time zone DEFAULT (CURRENT_TIMESTAMP + '00:15:00'::interval),
    verified_at timestamp without time zone
);


ALTER TABLE public.sms_opt_in_tokens OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN sms_opt_in_tokens.token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.sms_opt_in_tokens.token IS 'HMAC hash of the 6-digit opt-in code (D-2641); never a bare hash of a low-entropy code.';


--
-- Name: sms_opt_in_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.sms_opt_in_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.sms_opt_in_tokens_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: sms_opt_in_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.sms_opt_in_tokens_id_seq OWNED BY public.sms_opt_in_tokens.id;


--
-- Name: sms_opt_outs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.sms_opt_outs (
    phone_number character varying(20) NOT NULL,
    source character varying(50) DEFAULT 'api'::character varying NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.sms_opt_outs OWNER TO baseline_fixture_owner;

--
-- Name: sourcing_request_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.sourcing_request_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.sourcing_request_seq OWNER TO baseline_fixture_owner;

--
-- Name: sourcing_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.sourcing_requests (
    id integer NOT NULL,
    reference character varying(40) NOT NULL,
    user_id uuid NOT NULL,
    business_id integer,
    lane_id integer,
    title character varying(300) NOT NULL,
    category character varying(120),
    description text,
    specs jsonb DEFAULT '{}'::jsonb,
    target_qty integer,
    target_unit character varying(40) DEFAULT 'unit'::character varying,
    target_price_usd numeric(12,2),
    budget_max_usd numeric(12,2),
    destination_country character(2),
    destination_city character varying(100),
    preferred_freight public.freight_option,
    private_label boolean DEFAULT false,
    custom_mfg boolean DEFAULT false,
    deadline date,
    status public.sourcing_request_status DEFAULT 'draft'::public.sourcing_request_status,
    assigned_operator uuid,
    converted_to character varying(20),
    converted_ref character varying(40),
    notes text,
    internal_notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.sourcing_requests OWNER TO baseline_fixture_owner;

--
-- Name: sourcing_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.sourcing_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.sourcing_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: sourcing_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.sourcing_requests_id_seq OWNED BY public.sourcing_requests.id;


--
-- Name: staff_offboarding_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.staff_offboarding_records (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    membership_id bigint,
    user_id uuid,
    removed_by uuid,
    reason text,
    removed_at timestamp with time zone DEFAULT now() NOT NULL,
    pins_deactivated integer DEFAULT 0 NOT NULL,
    sessions_ended integer DEFAULT 0 NOT NULL,
    drawers_flagged integer DEFAULT 0 NOT NULL,
    crew_tasks_reassigned integer DEFAULT 0 NOT NULL,
    corrective_actions_reassigned integer DEFAULT 0 NOT NULL,
    reassigned_to_user_id uuid,
    retain_until date NOT NULL,
    rehired_at timestamp with time zone,
    rehired_membership_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    rehire_eligible boolean DEFAULT true NOT NULL,
    rehire_note_code text,
    bookings_reassigned integer DEFAULT 0 NOT NULL,
    appointments_reassigned integer DEFAULT 0 NOT NULL,
    team_tasks_reassigned integer DEFAULT 0 NOT NULL,
    former_access_until timestamp with time zone,
    jobs_reassigned integer DEFAULT 0 NOT NULL,
    CONSTRAINT staff_offboarding_rehire_note_code_check CHECK (((rehire_note_code IS NULL) OR (rehire_note_code = ANY (ARRAY['policy_violation'::text, 'attendance'::text, 'performance'::text, 'other'::text]))))
);


ALTER TABLE public.staff_offboarding_records OWNER TO baseline_fixture_owner;

--
-- Name: staff_offboarding_records_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.staff_offboarding_records_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.staff_offboarding_records_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: staff_offboarding_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.staff_offboarding_records_id_seq OWNED BY public.staff_offboarding_records.id;


--
-- Name: staff_performance_metrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.staff_performance_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    staff_id uuid NOT NULL,
    date date NOT NULL,
    total_appointments integer DEFAULT 0,
    completed_appointments integer DEFAULT 0,
    cancelled_appointments integer DEFAULT 0,
    no_show_count integer DEFAULT 0,
    average_customer_rating numeric(3,2),
    average_booking_value_cents bigint,
    total_revenue_cents bigint DEFAULT 0,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.staff_performance_metrics OWNER TO baseline_fixture_owner;

--
-- Name: statement_account_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_account_jobs (
    id uuid NOT NULL,
    run_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    product character varying(32) NOT NULL,
    account_id bigint,
    currency_code character(3) NOT NULL,
    state character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 8 NOT NULL,
    lease_owner character varying(100),
    lease_expires_at timestamp with time zone,
    fencing_token bigint DEFAULT 0 NOT NULL,
    issuance_key character varying(200) NOT NULL,
    last_error text,
    next_retry_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    account_uuid uuid,
    issuance_language character varying(10),
    CONSTRAINT statement_account_jobs_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT statement_account_jobs_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT statement_account_jobs_fencing_token_check CHECK ((fencing_token >= 0)),
    CONSTRAINT statement_account_jobs_issuance_language_check CHECK (((issuance_language)::text = ANY ((ARRAY['en'::character varying, 'es'::character varying, 'fr'::character varying, 'ht'::character varying, 'ar'::character varying])::text[]))),
    CONSTRAINT statement_account_jobs_max_attempts_check CHECK ((max_attempts > 0)),
    CONSTRAINT statement_account_jobs_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying, 'restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[]))),
    CONSTRAINT statement_account_jobs_scope_shape_check CHECK (((account_id IS NULL) <> (account_uuid IS NULL))),
    CONSTRAINT statement_account_jobs_state_check CHECK (((state)::text = ANY ((ARRAY['pending'::character varying, 'leased'::character varying, 'snapshotted'::character varying, 'artifact_ready'::character varying, 'notified'::character varying, 'complete'::character varying, 'failed'::character varying, 'dead_letter'::character varying])::text[])))
);


ALTER TABLE public.statement_account_jobs OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_account_jobs; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_account_jobs IS 'Per-account issuance jobs with DB-level leases and fencing tokens. One job per (run, issuance_key); scopes preserve product/tenant/account/currency.';


--
-- Name: COLUMN statement_account_jobs.account_uuid; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.statement_account_jobs.account_uuid IS 'Account scope for UUID-keyed products (helper_earnings). Exactly one of account_id / account_uuid is set.';


--
-- Name: statement_amendment_proposals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_amendment_proposals (
    id uuid NOT NULL,
    issuance_key character varying(200) NOT NULL,
    product character varying(32) NOT NULL,
    account_id bigint,
    currency_code character(3) NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    document_id uuid,
    reason text NOT NULL,
    status character varying(20) DEFAULT 'proposed'::character varying NOT NULL,
    proposed_by uuid NOT NULL,
    proposed_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    amendment_type character varying(20) DEFAULT 'clerical'::character varying NOT NULL,
    presentation character varying(20) DEFAULT 'restated'::character varying NOT NULL,
    evidence_refs jsonb DEFAULT '[]'::jsonb NOT NULL,
    compensating_transaction_refs jsonb DEFAULT '[]'::jsonb NOT NULL,
    restate_forward boolean DEFAULT false NOT NULL,
    original_document_hash character(64),
    ledger_fingerprint character(64),
    base_revision_number integer DEFAULT 0 NOT NULL,
    settlement_document_id uuid,
    account_uuid uuid,
    CONSTRAINT statement_amendment_decision_consistent CHECK (((((status)::text = 'proposed'::text) AND (decided_by IS NULL) AND (decided_at IS NULL)) OR (((status)::text = ANY ((ARRAY['approved'::character varying, 'rejected'::character varying])::text[])) AND (decided_by IS NOT NULL) AND (decided_at IS NOT NULL)))),
    CONSTRAINT statement_amendment_proposals_amendment_type_check CHECK (((amendment_type)::text = ANY ((ARRAY['clerical'::character varying, 'accounting'::character varying])::text[]))),
    CONSTRAINT statement_amendment_proposals_base_revision_number_check CHECK ((base_revision_number >= 0)),
    CONSTRAINT statement_amendment_proposals_check CHECK ((period_to >= period_from)),
    CONSTRAINT statement_amendment_proposals_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT statement_amendment_proposals_decision_reason_check CHECK (((decision_reason IS NULL) OR (char_length(decision_reason) <= 2000))),
    CONSTRAINT statement_amendment_proposals_ledger_fingerprint_check CHECK (((ledger_fingerprint IS NULL) OR (ledger_fingerprint ~ '^[a-f0-9]{64}$'::text))),
    CONSTRAINT statement_amendment_proposals_original_document_hash_check CHECK (((original_document_hash IS NULL) OR (original_document_hash ~ '^[a-f0-9]{64}$'::text))),
    CONSTRAINT statement_amendment_proposals_presentation_check CHECK (((presentation)::text = ANY ((ARRAY['restated'::character varying, 'later_period'::character varying])::text[]))),
    CONSTRAINT statement_amendment_proposals_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying, 'restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[]))),
    CONSTRAINT statement_amendment_proposals_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 2000))),
    CONSTRAINT statement_amendment_proposals_settlement_scope_check CHECK (((NOT ((document_id IS NOT NULL) AND (settlement_document_id IS NOT NULL))) AND ((account_id IS NULL) <> (account_uuid IS NULL)))),
    CONSTRAINT statement_amendment_proposals_status_check CHECK (((status)::text = ANY ((ARRAY['proposed'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.statement_amendment_proposals OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_amendment_proposals; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_amendment_proposals IS 'Review queue for statement amendment proposals (maker-checker). A proposal never mutates the issued original; approval routes the correction through the authoritative ledgers as a new labeled rendition.';


--
-- Name: COLUMN statement_amendment_proposals.amendment_type; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.statement_amendment_proposals.amendment_type IS 'clerical: presentation/label corrections with no accounting change. accounting: references posted compensating ledger transactions; the amended statement is re-derived from the ledger after those post.';


--
-- Name: COLUMN statement_amendment_proposals.presentation; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.statement_amendment_proposals.presentation IS 'restated: the period is re-derived including the corrections (backdated corrections are explicitly dated and disclosed). later_period: the correction takes effect in a later period; this period''s balances are unchanged and the adjustment is disclosed, never double counted.';


--
-- Name: COLUMN statement_amendment_proposals.compensating_transaction_refs; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.statement_amendment_proposals.compensating_transaction_refs IS 'JSONB array of {id, amountCents, direction, postedAt, kind} for the authoritative ledger transactions this amendment references. Each id may be referenced by at most one amendment per original statement.';


--
-- Name: COLUMN statement_amendment_proposals.settlement_document_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.statement_amendment_proposals.settlement_document_id IS 'Issued original in settlement_statement_documents (migration 688) this proposal corrects. Exactly one of document_id / settlement_document_id is set; scopes never mix.';


--
-- Name: COLUMN statement_amendment_proposals.account_uuid; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.statement_amendment_proposals.account_uuid IS 'Account scope for UUID-keyed products (helper_earnings). Exactly one of account_id / account_uuid is set.';


--
-- Name: statement_amendment_publication_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_amendment_publication_attempts (
    id uuid NOT NULL,
    proposal_id uuid NOT NULL,
    attempt integer NOT NULL,
    outcome character varying(40) NOT NULL,
    version_id uuid,
    error text,
    created_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    CONSTRAINT statement_amendment_publication_attempts_attempt_check CHECK ((attempt >= 1))
);


ALTER TABLE public.statement_amendment_publication_attempts OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_amendment_publication_attempts; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_amendment_publication_attempts IS 'Per-attempt publication trail for approved statement amendments. Mirrors statement_publication_attempts; a version row is only ever inserted once per proposal.';


--
-- Name: statement_amendment_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_amendment_versions (
    id uuid NOT NULL,
    original_document_id uuid,
    proposal_id uuid NOT NULL,
    revision_number integer NOT NULL,
    amendment_type character varying(20) NOT NULL,
    presentation character varying(20) NOT NULL,
    document jsonb NOT NULL,
    content_hash character(64) NOT NULL,
    artifact_id uuid,
    supersedes_version_id uuid,
    prior_version_closing_minor bigint NOT NULL,
    revised_closing_minor bigint NOT NULL,
    continuity_status character varying(20) NOT NULL,
    next_period_document_id uuid,
    next_period_issued_opening_minor bigint,
    created_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    settlement_original_document_id uuid,
    settlement_next_period_document_id uuid,
    CONSTRAINT statement_amendment_version_chain CHECK ((((revision_number = 1) AND (supersedes_version_id IS NULL)) OR ((revision_number > 1) AND (supersedes_version_id IS NOT NULL)))),
    CONSTRAINT statement_amendment_version_continuity CHECK (((((continuity_status)::text = 'continuous'::text) AND (next_period_document_id IS NULL) AND (settlement_next_period_document_id IS NULL)) OR (((continuity_status)::text = 'restated_forward'::text) AND ((next_period_document_id IS NULL) <> (settlement_next_period_document_id IS NULL))))),
    CONSTRAINT statement_amendment_versions_amendment_type_check CHECK (((amendment_type)::text = ANY ((ARRAY['clerical'::character varying, 'accounting'::character varying])::text[]))),
    CONSTRAINT statement_amendment_versions_content_hash_check CHECK ((content_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT statement_amendment_versions_continuity_status_check CHECK (((continuity_status)::text = ANY ((ARRAY['continuous'::character varying, 'restated_forward'::character varying])::text[]))),
    CONSTRAINT statement_amendment_versions_presentation_check CHECK (((presentation)::text = ANY ((ARRAY['restated'::character varying, 'later_period'::character varying])::text[]))),
    CONSTRAINT statement_amendment_versions_revision_number_check CHECK ((revision_number >= 1)),
    CONSTRAINT statement_amendment_versions_settlement_scope_check CHECK (((original_document_id IS NULL) <> (settlement_original_document_id IS NULL)))
);


ALTER TABLE public.statement_amendment_versions OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_amendment_versions; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_amendment_versions IS 'Immutable corrected versions of issued credit statements. Each approved amendment inserts one row; originals are never edited. revision_number orders the chain per original; proposal_id is unique so retried publications never duplicate.';


--
-- Name: COLUMN statement_amendment_versions.settlement_original_document_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.statement_amendment_versions.settlement_original_document_id IS 'Issued original in settlement_statement_documents this version corrects. Exactly one of original_document_id / settlement_original_document_id is set.';


--
-- Name: statement_artifacts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_artifacts (
    id uuid NOT NULL,
    snapshot_id uuid NOT NULL,
    document_id uuid,
    kind character varying(20) NOT NULL,
    language character varying(10) NOT NULL,
    renderer_version character varying(40) NOT NULL,
    template_version character varying(40) NOT NULL,
    font_version character varying(40) NOT NULL,
    byte_length bigint NOT NULL,
    sha256 character(64) NOT NULL,
    media_type character varying(80) NOT NULL,
    object_key character varying(400) NOT NULL,
    state character varying(20) DEFAULT 'staged'::character varying NOT NULL,
    created_at timestamp with time zone NOT NULL,
    settlement_document_id uuid,
    storage_bucket text,
    publication_token uuid,
    rendition_label text DEFAULT ''::text NOT NULL,
    CONSTRAINT statement_artifacts_byte_length_check CHECK ((byte_length >= 0)),
    CONSTRAINT statement_artifacts_document_scope_check CHECK ((NOT ((document_id IS NOT NULL) AND (settlement_document_id IS NOT NULL)))),
    CONSTRAINT statement_artifacts_kind_check CHECK (((kind)::text = ANY ((ARRAY['original'::character varying, 'rendition'::character varying])::text[]))),
    CONSTRAINT statement_artifacts_sha256_check CHECK ((sha256 ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT statement_artifacts_state_check CHECK (((state)::text = ANY ((ARRAY['staged'::character varying, 'verifying'::character varying, 'ready'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.statement_artifacts OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_artifacts; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_artifacts IS 'Private statement PDF artifacts (originals and labeled renditions) in the statement-only object namespace. Rows are staged, then verified by reading the stored object back, and only then marked ready. Never served before ready.';


--
-- Name: COLUMN statement_artifacts.settlement_document_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.statement_artifacts.settlement_document_id IS 'Issued original in settlement_statement_documents (migration 688) this artifact was published from. At most one of document_id / settlement_document_id is set; amendment renditions may set neither.';


--
-- Name: statement_entry_annotations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_entry_annotations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product character varying(32) NOT NULL,
    document_id uuid NOT NULL,
    entry_id text NOT NULL,
    author_user_id uuid NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT statement_entry_annotations_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000))),
    CONSTRAINT statement_entry_annotations_entry_id_check CHECK (((char_length(entry_id) >= 1) AND (char_length(entry_id) <= 128))),
    CONSTRAINT statement_entry_annotations_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying, 'restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[])))
);


ALTER TABLE public.statement_entry_annotations OWNER TO baseline_fixture_owner;

--
-- Name: statement_entry_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_entry_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    product character varying(24) NOT NULL,
    document_id text,
    entry_id text NOT NULL,
    note text NOT NULL,
    attachment_url text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT statement_entry_notes_entry_id_check CHECK (((char_length(entry_id) >= 1) AND (char_length(entry_id) <= 128))),
    CONSTRAINT statement_entry_notes_note_check CHECK (((char_length(note) >= 1) AND (char_length(note) <= 2000))),
    CONSTRAINT statement_entry_notes_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying, 'restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[])))
);


ALTER TABLE public.statement_entry_notes OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_entry_notes; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_entry_notes IS 'Private per-user notes and receipt attachments on statement entries. Owner-only; attachment_url holds a private storage key resolved to a signed URL at read time.';


--
-- Name: statement_export_cancellations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_export_cancellations (
    job_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.statement_export_cancellations OWNER TO baseline_fixture_owner;

--
-- Name: statement_export_files; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_export_files (
    id uuid NOT NULL,
    job_id uuid NOT NULL,
    part integer NOT NULL,
    kind character varying(6) NOT NULL,
    row_from bigint NOT NULL,
    row_to bigint NOT NULL,
    opening_minor bigint NOT NULL,
    closing_minor bigint NOT NULL,
    credits_minor bigint NOT NULL,
    debits_minor bigint NOT NULL,
    row_hash character(64) NOT NULL,
    sha256 character(64) NOT NULL,
    byte_length bigint NOT NULL,
    media_type character varying(80) NOT NULL,
    storage_bucket character varying(100) NOT NULL,
    object_key character varying(400) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT statement_export_files_byte_length_check CHECK (((byte_length >= 1) AND (byte_length <= 536870912))),
    CONSTRAINT statement_export_files_kind_check CHECK (((kind)::text = ANY ((ARRAY['csv'::character varying, 'volume'::character varying])::text[]))),
    CONSTRAINT statement_export_files_part_check CHECK ((part > 0))
);


ALTER TABLE public.statement_export_files OWNER TO baseline_fixture_owner;

--
-- Name: statement_export_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_export_jobs (
    id uuid NOT NULL,
    requested_by uuid NOT NULL,
    product character varying(24) NOT NULL,
    account_id text NOT NULL,
    scope_id text NOT NULL,
    currency_code character(3) NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    format character varying(3) NOT NULL,
    language character varying(2) NOT NULL,
    idempotency_key character varying(128) NOT NULL,
    request_hash character(64) NOT NULL,
    state character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    lease_owner uuid,
    fence bigint DEFAULT 0 NOT NULL,
    lease_until timestamp with time zone,
    cancel_requested boolean DEFAULT false NOT NULL,
    retry_at timestamp with time zone DEFAULT now() NOT NULL,
    frozen_header jsonb,
    frozen_at timestamp with time zone,
    row_count bigint,
    rows_rendered bigint DEFAULT 0 NOT NULL,
    source_hash character(64),
    manifest jsonb,
    error_code character varying(80),
    notification_state character varying(12) DEFAULT 'pending'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    expires_at timestamp with time zone,
    objects_purged_at timestamp with time zone,
    CONSTRAINT statement_export_jobs_attempts_check CHECK (((attempts >= 0) AND (attempts <= 5))),
    CONSTRAINT statement_export_jobs_check CHECK (((period_to >= period_from) AND ((period_to - period_from) < 366))),
    CONSTRAINT statement_export_jobs_check1 CHECK ((((frozen_header IS NULL) AND (frozen_at IS NULL) AND (row_count IS NULL)) OR ((frozen_header IS NOT NULL) AND (frozen_at IS NOT NULL) AND (row_count IS NOT NULL)))),
    CONSTRAINT statement_export_jobs_check2 CHECK ((((state)::text <> 'complete'::text) OR ((manifest IS NOT NULL) AND (source_hash IS NOT NULL) AND (rows_rendered = row_count)))),
    CONSTRAINT statement_export_jobs_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT statement_export_jobs_format_check CHECK (((format)::text = ANY ((ARRAY['csv'::character varying, 'pdf'::character varying])::text[]))),
    CONSTRAINT statement_export_jobs_language_check CHECK (((language)::text = ANY ((ARRAY['en'::character varying, 'es'::character varying, 'fr'::character varying, 'ht'::character varying, 'ar'::character varying])::text[]))),
    CONSTRAINT statement_export_jobs_notification_state_check CHECK (((notification_state)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying])::text[]))),
    CONSTRAINT statement_export_jobs_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying, 'restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[]))),
    CONSTRAINT statement_export_jobs_row_count_check CHECK (((row_count >= 0) AND (row_count <= 1000000))),
    CONSTRAINT statement_export_jobs_rows_rendered_check CHECK ((rows_rendered >= 0)),
    CONSTRAINT statement_export_jobs_state_check CHECK (((state)::text = ANY ((ARRAY['pending'::character varying, 'freezing'::character varying, 'rendering'::character varying, 'complete'::character varying, 'failed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.statement_export_jobs OWNER TO baseline_fixture_owner;

--
-- Name: statement_export_rows; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_export_rows (
    job_id uuid NOT NULL,
    ordinal bigint NOT NULL,
    source_id text NOT NULL,
    source_date timestamp with time zone NOT NULL,
    source_sequence bigint,
    row_data jsonb NOT NULL,
    credit_minor bigint NOT NULL,
    debit_minor bigint NOT NULL,
    balance_minor bigint NOT NULL,
    CONSTRAINT statement_export_rows_ordinal_check CHECK ((ordinal > 0))
);


ALTER TABLE public.statement_export_rows OWNER TO baseline_fixture_owner;

--
-- Name: statement_issuance_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_issuance_runs (
    id uuid NOT NULL,
    product character varying(32) NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    state character varying(20) DEFAULT 'discovering'::character varying NOT NULL,
    discovered_count integer DEFAULT 0 NOT NULL,
    issued_count integer DEFAULT 0 NOT NULL,
    failed_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    completed_at timestamp with time zone,
    discovery_phase text DEFAULT 'discovering'::text NOT NULL,
    discovery_cursor text,
    discovery_generation bigint DEFAULT 0 NOT NULL,
    CONSTRAINT statement_issuance_runs_check CHECK ((period_to >= period_from)),
    CONSTRAINT statement_issuance_runs_discovered_count_check CHECK ((discovered_count >= 0)),
    CONSTRAINT statement_issuance_runs_discovery_phase_check CHECK ((discovery_phase = ANY (ARRAY['discovering'::text, 'running'::text]))),
    CONSTRAINT statement_issuance_runs_failed_count_check CHECK ((failed_count >= 0)),
    CONSTRAINT statement_issuance_runs_issued_count_check CHECK ((issued_count >= 0)),
    CONSTRAINT statement_issuance_runs_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying, 'restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[]))),
    CONSTRAINT statement_issuance_runs_state_check CHECK (((state)::text = ANY ((ARRAY['discovering'::character varying, 'running'::character varying, 'paused'::character varying, 'complete'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.statement_issuance_runs OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_issuance_runs; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_issuance_runs IS 'Monthly statement issuance runs. Durable coordination only; workers issue documents into credit_statement_documents.';


--
-- Name: statement_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_outbox (
    id uuid NOT NULL,
    event_type character varying(80) NOT NULL,
    aggregate_type character varying(40) NOT NULL,
    aggregate_id character varying(200) NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    claimed_at timestamp with time zone,
    claimed_by character varying(100),
    processed_at timestamp with time zone,
    attempt_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT statement_outbox_attempt_count_check CHECK ((attempt_count >= 0))
);


ALTER TABLE public.statement_outbox OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_outbox; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_outbox IS 'Transactional outbox for statement domain events (issued, notify, export ready). No PII in aggregate_id or payload keys.';


--
-- Name: statement_publication_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_publication_attempts (
    id uuid NOT NULL,
    artifact_id uuid NOT NULL,
    attempt integer NOT NULL,
    outcome character varying(20),
    verified_bytes bigint,
    verified_hash character(64),
    error text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT statement_publication_attempts_attempt_check CHECK ((attempt >= 1)),
    CONSTRAINT statement_publication_attempts_verified_hash_check CHECK (((verified_hash IS NULL) OR (verified_hash ~ '^[a-f0-9]{64}$'::text)))
);


ALTER TABLE public.statement_publication_attempts OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_publication_attempts; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_publication_attempts IS 'Audit trail of every artifact publication attempt: upload outcome, reconciled bytes/hash, and failure detail. An attempt alone never marks an artifact ready.';


--
-- Name: statement_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    product character varying(32) NOT NULL,
    document_id uuid,
    report_type character varying(32) NOT NULL,
    description text NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    updated_at timestamp with time zone DEFAULT transaction_timestamp() NOT NULL,
    resolution_note text,
    decided_by uuid,
    decided_at timestamp with time zone,
    CONSTRAINT statement_reports_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 2000))),
    CONSTRAINT statement_reports_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying, 'restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[]))),
    CONSTRAINT statement_reports_report_type_check CHECK (((report_type)::text = ANY ((ARRAY['missing_transaction'::character varying, 'wrong_opening_balance'::character varying, 'incomplete_period'::character varying, 'other_statement_problem'::character varying])::text[]))),
    CONSTRAINT statement_reports_resolution_note_check CHECK (((resolution_note IS NULL) OR ((char_length(resolution_note) >= 1) AND (char_length(resolution_note) <= 2000)))),
    CONSTRAINT statement_reports_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'under_review'::character varying, 'resolved'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.statement_reports OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_reports; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_reports IS 'Statement-level problem reports: missing transaction, wrong opening balance, incomplete period, or other statement-wide problem. Read-only observations; status transitions belong to support tooling.';


--
-- Name: statement_saved_views; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_saved_views (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    name character varying(80) NOT NULL,
    product character varying(32) NOT NULL,
    filters jsonb DEFAULT '{}'::jsonb NOT NULL,
    sort jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT statement_saved_views_name_check CHECK (((char_length((name)::text) >= 1) AND (char_length((name)::text) <= 80))),
    CONSTRAINT statement_saved_views_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying, 'restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[])))
);


ALTER TABLE public.statement_saved_views OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_saved_views; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_saved_views IS 'User-named filter+sort presets for statement tables. Owner-scoped; no cross-user reads.';


--
-- Name: statement_snapshot_chunks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_snapshot_chunks (
    snapshot_id uuid NOT NULL,
    chunk_index integer NOT NULL,
    cursor_from text NOT NULL,
    cursor_to text,
    row_count integer NOT NULL,
    credits_minor bigint NOT NULL,
    debits_minor bigint NOT NULL,
    chunk_hash character(64) NOT NULL,
    CONSTRAINT statement_snapshot_chunks_chunk_hash_check CHECK ((chunk_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT statement_snapshot_chunks_chunk_index_check CHECK ((chunk_index >= 0)),
    CONSTRAINT statement_snapshot_chunks_row_count_check CHECK ((row_count >= 0))
);


ALTER TABLE public.statement_snapshot_chunks OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_snapshot_chunks; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_snapshot_chunks IS 'Chunk descriptors partitioning a snapshot row list with stable (created_at, id) keyset cursors, per-chunk counts/totals/hashes for reconciliation.';


--
-- Name: statement_snapshots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.statement_snapshots (
    id uuid NOT NULL,
    issuance_key character varying(200) NOT NULL,
    product character varying(32) NOT NULL,
    account_id bigint,
    currency_code character(3) NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    cutoff_at timestamp with time zone NOT NULL,
    schema_version integer DEFAULT 1 NOT NULL,
    row_count integer NOT NULL,
    total_credits_minor bigint NOT NULL,
    total_debits_minor bigint NOT NULL,
    opening_minor bigint NOT NULL,
    closing_minor bigint NOT NULL,
    source_hash character(64) NOT NULL,
    chunk_count integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone NOT NULL,
    account_uuid uuid,
    frozen_document jsonb,
    approval_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason character varying(2000),
    CONSTRAINT statement_snapshots_approval_status_check CHECK (((approval_status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[]))),
    CONSTRAINT statement_snapshots_check CHECK ((period_to >= period_from)),
    CONSTRAINT statement_snapshots_chunk_count_check CHECK ((chunk_count >= 1)),
    CONSTRAINT statement_snapshots_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT statement_snapshots_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying, 'restaurant_settlement'::character varying, 'helper_earnings'::character varying, 'business'::character varying])::text[]))),
    CONSTRAINT statement_snapshots_row_count_check CHECK ((row_count >= 0)),
    CONSTRAINT statement_snapshots_scope_shape_check CHECK (((account_id IS NULL) <> (account_uuid IS NULL))),
    CONSTRAINT statement_snapshots_source_hash_check CHECK ((source_hash ~ '^[a-f0-9]{64}$'::text))
);


ALTER TABLE public.statement_snapshots OWNER TO baseline_fixture_owner;

--
-- Name: TABLE statement_snapshots; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.statement_snapshots IS 'Frozen, money-neutral evidence for one statement issuance: exact row list, minor-unit totals and running balances as of the issuance cutoff. Append-only manifest; keyed by the deterministic issuance key.';


--
-- Name: COLUMN statement_snapshots.account_uuid; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.statement_snapshots.account_uuid IS 'Account scope for UUID-keyed products (helper_earnings). Exactly one of account_id / account_uuid is set.';


--
-- Name: storage_deletion_queue; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.storage_deletion_queue (
    id bigint NOT NULL,
    storage_key text NOT NULL,
    reason text NOT NULL,
    not_before timestamp with time zone DEFAULT (now() + '24:00:00'::interval) NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.storage_deletion_queue OWNER TO baseline_fixture_owner;

--
-- Name: storage_deletion_queue_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.storage_deletion_queue_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.storage_deletion_queue_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: storage_deletion_queue_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.storage_deletion_queue_id_seq OWNED BY public.storage_deletion_queue.id;


--
-- Name: store_hub_offline_sales; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.store_hub_offline_sales (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    hub_id bigint,
    hub_sale_uuid uuid NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    shift_id bigint,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    total_cents integer NOT NULL,
    cash_tendered_cents integer NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status character varying(24) DEFAULT 'queued'::character varying NOT NULL,
    food_order_id bigint,
    pos_payment_id bigint,
    replay_error text,
    replayed_at timestamp with time zone,
    replay_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT store_hub_offline_sales_cash_tendered_cents_check CHECK ((cash_tendered_cents >= 0)),
    CONSTRAINT store_hub_offline_sales_status_check CHECK (((status)::text = ANY ((ARRAY['queued'::character varying, 'replayed'::character varying, 'held'::character varying, 'failed'::character varying, 'voided'::character varying])::text[]))),
    CONSTRAINT store_hub_offline_sales_tender CHECK ((cash_tendered_cents >= total_cents)),
    CONSTRAINT store_hub_offline_sales_total_cents_check CHECK ((total_cents >= 0))
);


ALTER TABLE public.store_hub_offline_sales OWNER TO baseline_fixture_owner;

--
-- Name: store_hub_offline_sales_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.store_hub_offline_sales_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.store_hub_offline_sales_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: store_hub_offline_sales_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.store_hub_offline_sales_id_seq OWNED BY public.store_hub_offline_sales.id;


--
-- Name: store_hubs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.store_hubs (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    device_id bigint,
    name character varying(160) NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    last_heartbeat_at timestamp with time zone,
    last_pull_revision bigint,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT store_hubs_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'disabled'::character varying])::text[])))
);


ALTER TABLE public.store_hubs OWNER TO baseline_fixture_owner;

--
-- Name: store_hubs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.store_hubs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.store_hubs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: store_hubs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.store_hubs_id_seq OWNED BY public.store_hubs.id;


--
-- Name: stripe_chargebacks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.stripe_chargebacks (
    id bigint NOT NULL,
    stripe_dispute_id text NOT NULL,
    stripe_account_id text,
    stripe_charge_id text,
    stripe_payment_intent_id text,
    amount_cents bigint DEFAULT 0 NOT NULL,
    currency_code text DEFAULT 'USD'::text NOT NULL,
    reason text,
    stripe_status text NOT NULL,
    evidence_due_by timestamp with time zone,
    has_evidence boolean DEFAULT false NOT NULL,
    submission_count integer DEFAULT 0 NOT NULL,
    evidence_staged_at timestamp with time zone,
    evidence_submitted_at timestamp with time zone,
    submitted_by uuid,
    auto_submitted boolean DEFAULT false NOT NULL,
    evidence_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_error text,
    attempts integer DEFAULT 0 NOT NULL,
    payment_id bigint,
    food_order_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.stripe_chargebacks OWNER TO baseline_fixture_owner;

--
-- Name: stripe_chargebacks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.stripe_chargebacks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.stripe_chargebacks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: stripe_chargebacks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.stripe_chargebacks_id_seq OWNED BY public.stripe_chargebacks.id;


--
-- Name: subscription_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.subscription_events (
    id integer NOT NULL,
    user_id uuid,
    event_type character varying(30) NOT NULL,
    from_tier character varying(50),
    to_tier character varying(50),
    stripe_subscription_id character varying(255),
    stripe_event_id character varying(255),
    mrr_impact numeric(10,2),
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.subscription_events OWNER TO baseline_fixture_owner;

--
-- Name: subscription_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.subscription_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.subscription_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: subscription_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.subscription_events_id_seq OWNED BY public.subscription_events.id;


--
-- Name: subscriptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.subscriptions (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    plan_id integer NOT NULL,
    status public.subscription_status DEFAULT 'trialing'::public.subscription_status NOT NULL,
    stripe_subscription_id character varying(255),
    stripe_customer_id character varying(255),
    current_period_start timestamp with time zone,
    current_period_end timestamp with time zone,
    trial_start timestamp with time zone,
    trial_end timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    payment_method text DEFAULT 'stripe'::text NOT NULL,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    CONSTRAINT subscriptions_payment_method_check CHECK ((payment_method = ANY (ARRAY['stripe'::text, 'oxsteed_credit'::text])))
);


ALTER TABLE public.subscriptions OWNER TO baseline_fixture_owner;

--
-- Name: supplier_products; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.supplier_products (
    id integer NOT NULL,
    supplier_id integer NOT NULL,
    internal_sku character varying(100) NOT NULL,
    supplier_sku character varying(100),
    title character varying(300) NOT NULL,
    category character varying(120) NOT NULL,
    subcategory character varying(120),
    description text,
    specs jsonb DEFAULT '{}'::jsonb,
    unit_of_measure character varying(40) DEFAULT 'unit'::character varying,
    units_per_carton integer DEFAULT 1,
    cartons_per_pallet integer,
    pallets_per_container integer,
    container_type character varying(20),
    estimated_weight_kg numeric(10,3),
    freight_class character varying(20),
    moq integer DEFAULT 1,
    moq_unit character varying(40) DEFAULT 'unit'::character varying,
    estimated_production_days integer DEFAULT 0,
    price_tiers jsonb DEFAULT '[]'::jsonb,
    sample_price_usd numeric(12,2),
    private_label_available boolean DEFAULT false,
    custom_manufacturing boolean DEFAULT false,
    restricted_markets character(2)[] DEFAULT '{}'::bpchar[],
    compliance_flags text[] DEFAULT '{}'::text[],
    image_urls text[] DEFAULT '{}'::text[],
    sample_urls text[] DEFAULT '{}'::text[],
    is_active boolean DEFAULT true,
    is_approved boolean DEFAULT false,
    approved_by uuid,
    approved_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.supplier_products OWNER TO baseline_fixture_owner;

--
-- Name: supplier_products_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.supplier_products_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.supplier_products_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: supplier_products_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.supplier_products_id_seq OWNED BY public.supplier_products.id;


--
-- Name: supplier_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.supplier_profiles (
    id integer NOT NULL,
    code character varying(80) NOT NULL,
    company_name character varying(200) NOT NULL,
    legal_name character varying(200),
    country character(2) NOT NULL,
    city character varying(100),
    address text,
    website character varying(300),
    contact_name character varying(120),
    contact_email character varying(200),
    contact_phone character varying(40),
    approved_categories text[] DEFAULT '{}'::text[],
    moq_profile jsonb DEFAULT '{}'::jsonb,
    lead_time_profile jsonb DEFAULT '{}'::jsonb,
    freight_terms text[],
    quality_score numeric(3,2) DEFAULT 0,
    communication_score numeric(3,2) DEFAULT 0,
    on_time_rate numeric(5,4) DEFAULT 0,
    dispute_count integer DEFAULT 0,
    dispute_notes text,
    compliance_notes text,
    internal_trust_rating smallint DEFAULT 3,
    payment_terms character varying(100),
    bank_details_on_file boolean DEFAULT false,
    kyb_verified boolean DEFAULT false,
    kyb_verified_at timestamp with time zone,
    kyb_doc_urls text[] DEFAULT '{}'::text[],
    is_active boolean DEFAULT true,
    approved_by uuid,
    approved_at timestamp with time zone,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT supplier_profiles_communication_score_check CHECK (((communication_score >= (0)::numeric) AND (communication_score <= (5)::numeric))),
    CONSTRAINT supplier_profiles_internal_trust_rating_check CHECK (((internal_trust_rating >= 1) AND (internal_trust_rating <= 5))),
    CONSTRAINT supplier_profiles_on_time_rate_check CHECK (((on_time_rate >= (0)::numeric) AND (on_time_rate <= (1)::numeric))),
    CONSTRAINT supplier_profiles_quality_score_check CHECK (((quality_score >= (0)::numeric) AND (quality_score <= (5)::numeric)))
);


ALTER TABLE public.supplier_profiles OWNER TO baseline_fixture_owner;

--
-- Name: supplier_profiles_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.supplier_profiles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.supplier_profiles_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: supplier_profiles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.supplier_profiles_id_seq OWNED BY public.supplier_profiles.id;


--
-- Name: supplier_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.supplier_quotes (
    id integer NOT NULL,
    reference character varying(40) NOT NULL,
    sourcing_request_id integer,
    supplier_id integer NOT NULL,
    supplier_product_id integer,
    lane_id integer,
    qty_quoted integer NOT NULL,
    unit_price_usd numeric(12,4) NOT NULL,
    total_product_usd numeric(14,2),
    freight_est_usd numeric(12,2),
    lead_time_days integer,
    valid_until date,
    payment_terms character varying(100),
    freight_terms character varying(40),
    sample_available boolean DEFAULT false,
    sample_price_usd numeric(10,2),
    notes text,
    doc_urls text[] DEFAULT '{}'::text[],
    status character varying(30) DEFAULT 'submitted'::character varying,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.supplier_quotes OWNER TO baseline_fixture_owner;

--
-- Name: supplier_quotes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.supplier_quotes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.supplier_quotes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: supplier_quotes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.supplier_quotes_id_seq OWNED BY public.supplier_quotes.id;


--
-- Name: supply_daily; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.supply_daily (
    day date NOT NULL,
    postal_ref integer NOT NULL,
    node_id integer NOT NULL,
    role text NOT NULL,
    providers integer NOT NULL,
    capacity numeric DEFAULT 0 NOT NULL,
    CONSTRAINT supply_daily_providers_check CHECK ((providers >= 5))
);


ALTER TABLE public.supply_daily OWNER TO baseline_fixture_owner;

--
-- Name: supply_subject_daily; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.supply_subject_daily (
    day date NOT NULL,
    postal_ref integer NOT NULL,
    node_id integer NOT NULL,
    role text NOT NULL,
    user_id uuid NOT NULL
);


ALTER TABLE public.supply_subject_daily OWNER TO baseline_fixture_owner;

--
-- Name: support_admin_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_admin_settings (
    business_id integer NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.support_admin_settings OWNER TO baseline_fixture_owner;

--
-- Name: support_agent_hiring_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_agent_hiring_profiles (
    business_id integer NOT NULL,
    is_accepting_applications boolean DEFAULT false NOT NULL,
    hiring_title character varying(200),
    hiring_description text,
    desired_languages text[],
    desired_shift_coverage text,
    remote_allowed boolean DEFAULT true NOT NULL,
    compensation_summary text,
    response_time_expectation character varying(200),
    created_by uuid,
    updated_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.support_agent_hiring_profiles OWNER TO baseline_fixture_owner;

--
-- Name: support_agents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_agents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer,
    user_id uuid NOT NULL,
    hire_date timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    status character varying(20) DEFAULT 'active'::character varying,
    role character varying(20) DEFAULT 'agent'::character varying,
    department character varying(100),
    max_concurrent_chats integer DEFAULT 3,
    is_available boolean DEFAULT false,
    total_conversations_handled integer DEFAULT 0,
    total_resolved_count integer DEFAULT 0,
    avg_rating numeric(3,2),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    employer_id uuid NOT NULL
);


ALTER TABLE public.support_agents OWNER TO baseline_fixture_owner;

--
-- Name: support_ai_reply_drafts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_ai_reply_drafts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    conversation_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    source_content character varying(5000) NOT NULL,
    draft_content character varying(5000) NOT NULL,
    language character varying(10) DEFAULT 'en'::character varying NOT NULL,
    ai_model character varying(100) DEFAULT 'openrouter'::character varying NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    applied_by uuid,
    applied_message_id uuid,
    applied_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    source_content_encrypted text,
    draft_content_encrypted text,
    source_content_blind_index character(64),
    source_content_index_generation character varying(64),
    source_content_index_probe character(64),
    content_encryption_version smallint,
    CONSTRAINT support_ai_draft_body_envelope_consistent CHECK ((((source_content_encrypted IS NULL) AND (draft_content_encrypted IS NULL) AND (source_content_blind_index IS NULL) AND (source_content_index_generation IS NULL) AND (source_content_index_probe IS NULL) AND (content_encryption_version IS NULL)) OR ((source_content_encrypted IS NOT NULL) AND (draft_content_encrypted IS NOT NULL) AND (source_content_blind_index IS NOT NULL) AND (source_content_blind_index ~ '^[0-9a-f]{64}$'::text) AND (source_content_index_generation IS NOT NULL) AND ((source_content_index_generation)::text ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'::text) AND (source_content_index_probe IS NOT NULL) AND (source_content_index_probe ~ '^[0-9a-f]{64}$'::text) AND (NOT (content_encryption_version IS DISTINCT FROM 2))))),
    CONSTRAINT support_ai_reply_drafts_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'applied'::character varying, 'discarded'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.support_ai_reply_drafts OWNER TO baseline_fixture_owner;

--
-- Name: support_callback_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_callback_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    phone character varying(40) NOT NULL,
    timezone character varying(80) NOT NULL,
    requested_window character varying(120) NOT NULL,
    channel character varying(20) DEFAULT 'in_app'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    conversation_id uuid,
    agent_id uuid,
    notes text,
    contacted_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_callback_requests_channel_check CHECK (((channel)::text = ANY ((ARRAY['in_app'::character varying, 'phone'::character varying])::text[]))),
    CONSTRAINT support_callback_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'contacted'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.support_callback_requests OWNER TO baseline_fixture_owner;

--
-- Name: support_channel_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_channel_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    message_id uuid,
    channel character varying(20) NOT NULL,
    provider character varying(40) NOT NULL,
    recipient character varying(320) NOT NULL,
    status character varying(24) DEFAULT 'sending'::character varying NOT NULL,
    provider_message_id character varying(255),
    idempotency_key uuid NOT NULL,
    attempt_count integer DEFAULT 1 NOT NULL,
    error_code character varying(80),
    error_message character varying(2000),
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_channel_deliveries_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT support_channel_deliveries_channel_check CHECK (((channel)::text = ANY ((ARRAY['email'::character varying, 'sms'::character varying, 'phone'::character varying, 'social'::character varying])::text[]))),
    CONSTRAINT support_channel_deliveries_status_check CHECK (((status)::text = ANY ((ARRAY['sending'::character varying, 'sent'::character varying, 'failed'::character varying, 'not_configured'::character varying, 'unsupported'::character varying])::text[])))
);


ALTER TABLE public.support_channel_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: support_channel_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_channel_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    channel character varying(20) NOT NULL,
    event_id character varying(255) NOT NULL,
    external_thread_id character varying(255) NOT NULL,
    external_message_id character varying(255),
    business_id integer NOT NULL,
    conversation_id uuid,
    payload_hash character(64) NOT NULL,
    status character varying(20) DEFAULT 'processed'::character varying NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    CONSTRAINT support_channel_events_channel_check CHECK (((channel)::text = ANY ((ARRAY['email'::character varying, 'sms'::character varying, 'phone'::character varying, 'social'::character varying])::text[]))),
    CONSTRAINT support_channel_events_status_check CHECK (((status)::text = ANY ((ARRAY['processed'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.support_channel_events OWNER TO baseline_fixture_owner;

--
-- Name: support_chat_actions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_chat_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    action_type character varying(40) NOT NULL,
    params jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(20) DEFAULT 'proposed'::character varying NOT NULL,
    page character varying(200),
    reject_reason character varying(60),
    result_code integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    confirmed_at timestamp with time zone,
    completed_at timestamp with time zone,
    expires_at timestamp with time zone DEFAULT (now() + '00:15:00'::interval) NOT NULL,
    CONSTRAINT support_chat_actions_status_check CHECK (((status)::text = ANY ((ARRAY['proposed'::character varying, 'confirmed'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'dismissed'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.support_chat_actions OWNER TO baseline_fixture_owner;

--
-- Name: support_chat_replies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_chat_replies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    page character varying(200),
    locale character varying(10) DEFAULT 'en'::character varying NOT NULL,
    provider character varying(20),
    model character varying(120),
    guide_revision character varying(40),
    cached boolean DEFAULT false NOT NULL,
    handoff_suggested boolean DEFAULT false NOT NULL,
    handoff_reason character varying(60),
    handoff_followed boolean DEFAULT false NOT NULL,
    reply_preview character varying(160),
    feedback smallint,
    feedback_reason character varying(40),
    feedback_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_chat_replies_feedback_check CHECK ((feedback = ANY (ARRAY['-1'::integer, 1])))
);


ALTER TABLE public.support_chat_replies OWNER TO baseline_fixture_owner;

--
-- Name: support_conversation_lifecycle_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_conversation_lifecycle_events (
    id bigint NOT NULL,
    conversation_id uuid NOT NULL,
    status_from character varying(40),
    status_to character varying(40) NOT NULL,
    changed_by uuid,
    change_reason character varying(255),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    changed_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.support_conversation_lifecycle_events OWNER TO baseline_fixture_owner;

--
-- Name: support_conversation_lifecycle_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.support_conversation_lifecycle_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.support_conversation_lifecycle_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: support_conversation_lifecycle_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.support_conversation_lifecycle_events_id_seq OWNED BY public.support_conversation_lifecycle_events.id;


--
-- Name: support_conversation_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_conversation_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    sender_id uuid,
    message_type character varying(20) DEFAULT 'text'::character varying,
    content text NOT NULL,
    attachment_url text,
    attachment_name character varying(255),
    is_agent boolean DEFAULT false,
    is_ai boolean DEFAULT false,
    ai_model character varying(50),
    status character varying(20) DEFAULT 'sent'::character varying,
    read_by_recipient boolean DEFAULT false,
    read_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    email_subject character varying(200),
    email_request_id uuid,
    email_provider_id character varying(255),
    original_content text,
    edited_at timestamp with time zone,
    edit_count integer DEFAULT 0 NOT NULL,
    client_message_id uuid,
    redacted_at timestamp with time zone,
    redacted_by uuid,
    redaction_reason character varying(1000),
    channel character varying(20) DEFAULT 'web_chat'::character varying NOT NULL,
    external_message_id character varying(255),
    expires_at timestamp with time zone DEFAULT (CURRENT_TIMESTAMP + '180 days'::interval) NOT NULL,
    sender_name character varying(255),
    sender_email character varying(255),
    CONSTRAINT support_conversation_messages_channel_check CHECK (((channel)::text = ANY ((ARRAY['web_chat'::character varying, 'email'::character varying, 'sms'::character varying, 'phone'::character varying, 'social'::character varying])::text[])))
);


ALTER TABLE public.support_conversation_messages OWNER TO baseline_fixture_owner;

--
-- Name: support_conversation_qa_review_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_conversation_qa_review_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    reviewer_id uuid NOT NULL,
    score smallint NOT NULL,
    notes character varying(2000),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_conversation_qa_review_history_score_check CHECK (((score >= 0) AND (score <= 100)))
);


ALTER TABLE public.support_conversation_qa_review_history OWNER TO baseline_fixture_owner;

--
-- Name: support_conversation_qa_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_conversation_qa_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    reviewer_id uuid NOT NULL,
    score smallint NOT NULL,
    notes character varying(2000),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_conversation_qa_reviews_score_check CHECK (((score >= 0) AND (score <= 100)))
);


ALTER TABLE public.support_conversation_qa_reviews OWNER TO baseline_fixture_owner;

--
-- Name: support_conversation_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_conversation_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    customer_id uuid,
    guest_email character varying(320),
    rating smallint NOT NULL,
    comment character varying(1000),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    nps_score smallint,
    CONSTRAINT support_conversation_reviews_check CHECK (((customer_id IS NOT NULL) OR (guest_email IS NOT NULL))),
    CONSTRAINT support_conversation_reviews_nps_score_check CHECK (((nps_score IS NULL) OR ((nps_score >= 0) AND (nps_score <= 10)))),
    CONSTRAINT support_conversation_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.support_conversation_reviews OWNER TO baseline_fixture_owner;

--
-- Name: support_ticket_number_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.support_ticket_number_seq
    START WITH 1001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.support_ticket_number_seq OWNER TO baseline_fixture_owner;

--
-- Name: support_conversations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer,
    customer_id uuid,
    agent_id uuid,
    subject character varying(255) NOT NULL,
    description text,
    category character varying(50),
    priority character varying(20) DEFAULT 'normal'::character varying,
    status character varying(20) DEFAULT 'open'::character varying,
    resolution_status character varying(20),
    assigned_at timestamp without time zone,
    first_response_at timestamp without time zone,
    resolved_at timestamp without time zone,
    closed_at timestamp without time zone,
    message_count integer DEFAULT 0,
    customer_message_count integer DEFAULT 0,
    agent_message_count integer DEFAULT 0,
    ai_handled boolean DEFAULT false,
    escalated_from uuid,
    escalation_reason text,
    escalated_at timestamp without time zone,
    estimated_resolution_time timestamp without time zone,
    sla_first_response_target timestamp without time zone,
    sla_resolution_target timestamp without time zone,
    sla_first_response_breached boolean DEFAULT false,
    sla_resolution_breached boolean DEFAULT false,
    internal_notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    conversation_started_at timestamp without time zone DEFAULT now(),
    last_message_at timestamp without time zone DEFAULT now(),
    guest_name character varying(255),
    guest_email character varying(320),
    guest_access_token_hash character(64),
    guest_token_expires_at timestamp with time zone,
    guest_verified_at timestamp with time zone,
    live_wait_started_at timestamp with time zone,
    live_wait_expires_at timestamp with time zone,
    founder_alert_sent_at timestamp with time zone,
    live_wait_ended_at timestamp with time zone,
    resolution_summary text,
    merged_into_conversation_id uuid,
    merged_at timestamp with time zone,
    merged_by uuid,
    merge_reason character varying(1000),
    resolution_reason_code character varying(50),
    channel character varying(20) DEFAULT 'web_chat'::character varying NOT NULL,
    external_thread_id character varying(255),
    channel_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_channel_message_at timestamp with time zone,
    client_request_id uuid,
    access_request_id bigint,
    case_number integer DEFAULT nextval('public.support_ticket_number_seq'::regclass) NOT NULL,
    area text,
    sla_due_at timestamp with time zone,
    sla_escalated_at timestamp with time zone,
    linked_type text,
    linked_id text,
    access_token_hash text,
    reopened_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    franchise_application_id uuid,
    franchise_location_id uuid,
    CONSTRAINT support_conversations_channel_check CHECK (((channel)::text = ANY ((ARRAY['web_chat'::character varying, 'email'::character varying, 'sms'::character varying, 'phone'::character varying, 'social'::character varying])::text[])))
);


ALTER TABLE public.support_conversations OWNER TO baseline_fixture_owner;

--
-- Name: support_email_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_email_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid,
    kind character varying(40) NOT NULL,
    recipient character varying(320) NOT NULL,
    subject character varying(200) NOT NULL,
    payload jsonb NOT NULL,
    idempotency_key character varying(255) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_at timestamp with time zone,
    sent_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token text,
    CONSTRAINT support_email_outbox_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT support_email_outbox_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sending'::character varying, 'sent'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.support_email_outbox OWNER TO baseline_fixture_owner;

--
-- Name: support_employers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_employers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind character varying(20) NOT NULL,
    business_id integer,
    helper_user_id uuid,
    display_name character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_employers_kind_check CHECK (((kind)::text = ANY ((ARRAY['business'::character varying, 'helper'::character varying, 'platform'::character varying])::text[]))),
    CONSTRAINT support_employers_kind_shape CHECK (((((kind)::text = 'business'::text) AND (business_id IS NOT NULL) AND (helper_user_id IS NULL)) OR (((kind)::text = 'helper'::text) AND (helper_user_id IS NOT NULL) AND (business_id IS NULL)) OR (((kind)::text = 'platform'::text) AND (business_id IS NULL) AND (helper_user_id IS NULL))))
);


ALTER TABLE public.support_employers OWNER TO baseline_fixture_owner;

--
-- Name: support_follow_up_reminders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_follow_up_reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    created_by uuid NOT NULL,
    assigned_to uuid,
    due_at timestamp with time zone NOT NULL,
    note character varying(2000),
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    completed_at timestamp with time zone,
    completed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    notified_at timestamp with time zone,
    CONSTRAINT support_follow_up_reminders_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.support_follow_up_reminders OWNER TO baseline_fixture_owner;

--
-- Name: support_guest_verifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_guest_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    email character varying(320) NOT NULL,
    code_hash character(64) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.support_guest_verifications OWNER TO baseline_fixture_owner;

--
-- Name: support_queue; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_queue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer,
    conversation_id uuid NOT NULL,
    queue_position integer,
    priority character varying(20) DEFAULT 'normal'::character varying,
    required_skills text[],
    routed_to_agent_id uuid,
    routing_strategy character varying(20) DEFAULT 'round_robin'::character varying,
    queued_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    claimed_at timestamp without time zone,
    removed_at timestamp without time zone,
    reason_removed character varying(100),
    time_in_queue_seconds integer,
    status character varying(20) DEFAULT 'waiting'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.support_queue OWNER TO baseline_fixture_owner;

--
-- Name: support_shift_definitions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_shift_definitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    name character varying(120) NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    days text[] DEFAULT ARRAY['monday'::text, 'tuesday'::text, 'wednesday'::text, 'thursday'::text, 'friday'::text] NOT NULL,
    max_agents integer DEFAULT 10 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT support_shift_definitions_max_agents_check CHECK (((max_agents >= 0) AND (max_agents <= 10000)))
);


ALTER TABLE public.support_shift_definitions OWNER TO baseline_fixture_owner;

--
-- Name: support_sla_targets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_sla_targets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    priority character varying(20) NOT NULL,
    first_response_target_minutes integer NOT NULL,
    resolution_target_hours integer NOT NULL,
    escalation_threshold_minutes integer,
    active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.support_sla_targets OWNER TO baseline_fixture_owner;

--
-- Name: support_teams; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_teams (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    team_name character varying(100) NOT NULL,
    team_type character varying(50),
    description text,
    max_queue_length integer DEFAULT 50,
    manager_id uuid,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.support_teams OWNER TO baseline_fixture_owner;

--
-- Name: support_transcript_content_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.support_transcript_content_envelopes (
    transcript_id uuid NOT NULL,
    redacted_text_encrypted text NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_transcript_content_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.support_transcript_content_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: team_daily_performance; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.team_daily_performance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_id uuid NOT NULL,
    business_id integer NOT NULL,
    performance_date date NOT NULL,
    conversations_handled integer DEFAULT 0,
    conversations_resolved integer DEFAULT 0,
    avg_resolution_time_seconds integer,
    avg_csat_score numeric(3,2),
    escalations_received integer DEFAULT 0,
    escalations_sent_to_next_level integer DEFAULT 0,
    sla_compliance_percent numeric(3,2),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.team_daily_performance OWNER TO baseline_fixture_owner;

--
-- Name: team_job_roles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.team_job_roles (
    id integer NOT NULL,
    code character varying(40) NOT NULL,
    name character varying(80) NOT NULL,
    description text,
    base_role character varying(30) DEFAULT 'employee'::character varying NOT NULL,
    permission_codes text[] DEFAULT '{}'::text[] NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_job_roles_base_role_check CHECK (((base_role)::text = ANY ((ARRAY['manager'::character varying, 'representative'::character varying, 'employee'::character varying, 'support_agent'::character varying])::text[])))
);


ALTER TABLE public.team_job_roles OWNER TO baseline_fixture_owner;

--
-- Name: team_job_roles_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.team_job_roles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_job_roles_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: team_job_roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.team_job_roles_id_seq OWNED BY public.team_job_roles.id;


--
-- Name: team_members; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.team_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    role character varying(50),
    joined_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    left_at timestamp without time zone,
    is_active boolean DEFAULT true
);


ALTER TABLE public.team_members OWNER TO baseline_fixture_owner;

--
-- Name: team_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.team_notes (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    customer_user_id uuid,
    job_id uuid,
    created_by_membership_id bigint,
    created_by_user_id uuid,
    visibility_scope character varying(20) DEFAULT 'team'::character varying NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_notes_visibility_scope_check CHECK (((visibility_scope)::text = ANY ((ARRAY['owner_only'::character varying, 'managers'::character varying, 'team'::character varying])::text[])))
);


ALTER TABLE public.team_notes OWNER TO baseline_fixture_owner;

--
-- Name: team_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.team_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_notes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: team_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.team_notes_id_seq OWNED BY public.team_notes.id;


--
-- Name: team_permissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.team_permissions (
    id integer NOT NULL,
    code character varying(80) NOT NULL,
    group_key character varying(40) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.team_permissions OWNER TO baseline_fixture_owner;

--
-- Name: team_permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.team_permissions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_permissions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: team_permissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.team_permissions_id_seq OWNED BY public.team_permissions.id;


--
-- Name: team_role_permissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.team_role_permissions (
    role_id integer NOT NULL,
    permission_id integer NOT NULL,
    allow boolean DEFAULT true NOT NULL
);


ALTER TABLE public.team_role_permissions OWNER TO baseline_fixture_owner;

--
-- Name: team_roles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.team_roles (
    id integer NOT NULL,
    code character varying(40) NOT NULL,
    name character varying(80) NOT NULL,
    description text,
    is_system boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.team_roles OWNER TO baseline_fixture_owner;

--
-- Name: team_roles_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.team_roles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.team_roles_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: team_roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.team_roles_id_seq OWNED BY public.team_roles.id;


--
-- Name: team_skills; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.team_skills (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    team_id uuid NOT NULL,
    skill_name character varying(100) NOT NULL,
    min_proficiency_level character varying(20) DEFAULT 'intermediate'::character varying,
    is_primary boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.team_skills OWNER TO baseline_fixture_owner;

--
-- Name: template_access; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.template_access (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    template_slug character varying(64) NOT NULL,
    access_type character varying(32) DEFAULT 'purchase'::character varying NOT NULL,
    grant_type character varying(16) DEFAULT NULL::character varying,
    granted_by uuid,
    internal_note text,
    start_date timestamp with time zone DEFAULT now() NOT NULL,
    expiry_date timestamp with time zone,
    status character varying(16) DEFAULT 'active'::character varying NOT NULL,
    stripe_sub_id character varying(128) DEFAULT NULL::character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT template_access_grant_type_check CHECK (((grant_type IS NULL) OR ((grant_type)::text = ANY ((ARRAY['timed'::character varying, 'permanent'::character varying])::text[])))),
    CONSTRAINT template_access_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'expired'::character varying, 'revoked'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT template_access_type_check CHECK (((access_type)::text = ANY ((ARRAY['purchase_monthly'::character varying, 'purchase_lifetime'::character varying, 'admin_grant'::character varying, 'bundle_monthly'::character varying, 'bundle_lifetime'::character varying, 'free_trial'::character varying])::text[])))
);


ALTER TABLE public.template_access OWNER TO baseline_fixture_owner;

--
-- Name: template_access_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.template_access_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.template_access_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: template_access_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.template_access_id_seq OWNED BY public.template_access.id;


--
-- Name: template_pricing; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.template_pricing (
    id integer NOT NULL,
    slug character varying(64) NOT NULL,
    name character varying(128) NOT NULL,
    category character varying(64) DEFAULT 'general'::character varying NOT NULL,
    is_free boolean DEFAULT false NOT NULL,
    monthly_price_cents integer DEFAULT 0 NOT NULL,
    lifetime_price_cents integer DEFAULT 0 NOT NULL,
    bundle_monthly_cents integer DEFAULT 0 NOT NULL,
    bundle_lifetime_cents integer DEFAULT 0 NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.template_pricing OWNER TO baseline_fixture_owner;

--
-- Name: template_pricing_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.template_pricing_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.template_pricing_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: template_pricing_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.template_pricing_id_seq OWNED BY public.template_pricing.id;


--
-- Name: tool_contact_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_contact_history (
    id bigint NOT NULL,
    tool_id bigint NOT NULL,
    inquirer_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    last_contact timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    contact_count integer DEFAULT 1,
    viewed_at timestamp without time zone
);


ALTER TABLE public.tool_contact_history OWNER TO baseline_fixture_owner;

--
-- Name: tool_contact_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tool_contact_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tool_contact_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tool_contact_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tool_contact_history_id_seq OWNED BY public.tool_contact_history.id;


--
-- Name: tool_rental_cancellation_recoveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_cancellation_recoveries (
    id integer NOT NULL,
    booking_id bigint NOT NULL,
    refund_amount numeric(10,2) DEFAULT 0 NOT NULL,
    refund_direction character varying(24) DEFAULT 'none'::character varying NOT NULL,
    refund_status character varying(24) DEFAULT 'proposed'::character varying NOT NULL,
    refund_note text,
    proposed_by uuid,
    agreed_at timestamp with time zone,
    settled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_reference character varying(200),
    settled_by uuid,
    CONSTRAINT tool_rental_cancellation_recoveries_amount_check CHECK (((refund_amount >= (0)::numeric) AND ((refund_amount = (0)::numeric) OR ((refund_direction)::text <> 'none'::text)) AND ((refund_amount <> (0)::numeric) OR ((refund_direction)::text = 'none'::text)))),
    CONSTRAINT tool_rental_cancellation_recoveries_direction_check CHECK (((refund_direction)::text = ANY ((ARRAY['owner_to_renter'::character varying, 'renter_to_owner'::character varying, 'none'::character varying])::text[]))),
    CONSTRAINT tool_rental_cancellation_recoveries_status_check CHECK (((refund_status)::text = ANY ((ARRAY['proposed'::character varying, 'agreed'::character varying, 'settled'::character varying])::text[])))
);


ALTER TABLE public.tool_rental_cancellation_recoveries OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_cancellation_recoveries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tool_rental_cancellation_recoveries_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tool_rental_cancellation_recoveries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_cancellation_recoveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tool_rental_cancellation_recoveries_id_seq OWNED BY public.tool_rental_cancellation_recoveries.id;


--
-- Name: tool_rental_damage_claims; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_damage_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id bigint NOT NULL,
    tool_id bigint NOT NULL,
    filed_by uuid NOT NULL,
    amount numeric(12,2) NOT NULL,
    description text NOT NULL,
    evidence_report_id uuid,
    status text DEFAULT 'open'::text NOT NULL,
    agreed_amount numeric(12,2),
    resolution_reason text,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    ack_status text DEFAULT 'pending'::text NOT NULL,
    acknowledged_by uuid,
    acknowledged_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tool_rental_damage_claims_ack_status_check CHECK ((ack_status = ANY (ARRAY['pending'::text, 'acknowledged'::text, 'disputed'::text]))),
    CONSTRAINT tool_rental_damage_claims_agreed_amount_check CHECK (((agreed_amount IS NULL) OR (agreed_amount >= (0)::numeric))),
    CONSTRAINT tool_rental_damage_claims_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT tool_rental_damage_claims_description_check CHECK (((length(description) >= 1) AND (length(description) <= 2000))),
    CONSTRAINT tool_rental_damage_claims_resolution_reason_check CHECK (((resolution_reason IS NULL) OR ((length(resolution_reason) >= 1) AND (length(resolution_reason) <= 2000)))),
    CONSTRAINT tool_rental_damage_claims_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text, 'declined'::text])))
);


ALTER TABLE public.tool_rental_damage_claims OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_escalation_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_escalation_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    escalation_id uuid NOT NULL,
    author_id uuid NOT NULL,
    author_role text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tool_rental_escalation_messages_author_role_check CHECK ((author_role = ANY (ARRAY['owner'::text, 'renter'::text, 'admin'::text]))),
    CONSTRAINT tool_rental_escalation_messages_body_check CHECK (((length(body) >= 1) AND (length(body) <= 2000)))
);


ALTER TABLE public.tool_rental_escalation_messages OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_escalations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_escalations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id bigint NOT NULL,
    tool_id bigint NOT NULL,
    opened_by uuid NOT NULL,
    category text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    ack_status text DEFAULT 'pending'::text NOT NULL,
    acknowledged_by uuid,
    acknowledged_at timestamp with time zone,
    CONSTRAINT tool_rental_escalations_ack_status_check CHECK ((ack_status = ANY (ARRAY['pending'::text, 'acknowledged'::text, 'disputed'::text]))),
    CONSTRAINT tool_rental_escalations_category_check CHECK ((category = ANY (ARRAY['damage'::text, 'deposit'::text, 'condition'::text, 'other'::text]))),
    CONSTRAINT tool_rental_escalations_status_check CHECK ((status = ANY (ARRAY['open'::text, 'in_review'::text, 'resolved'::text])))
);


ALTER TABLE public.tool_rental_escalations OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_followups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_followups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    renter_id uuid NOT NULL,
    tool_id bigint,
    booking_id bigint,
    note text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tool_rental_followups_note_check CHECK (((length(note) >= 1) AND (length(note) <= 2000)))
);


ALTER TABLE public.tool_rental_followups OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_invoices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_invoices (
    id bigint NOT NULL,
    booking_id bigint NOT NULL,
    invoice_number character varying(50) NOT NULL,
    customer_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    tool_id bigint NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    daily_rate numeric(10,2) NOT NULL,
    total_amount numeric(10,2) NOT NULL,
    payment_type character varying(50) NOT NULL,
    payment_identifier character varying(255) NOT NULL,
    status character varying(50) DEFAULT 'draft'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    payment_confirmed_at timestamp without time zone,
    idempotency_key character varying(64),
    owner_payment_method_id bigint,
    payment_identifier_encrypted character varying(512),
    rental_amount numeric(10,2),
    deposit_amount numeric(10,2) DEFAULT 0 NOT NULL,
    payment_proof_reference character varying(200),
    payment_proof_amount numeric(10,2),
    payment_proof_submitted_at timestamp without time zone,
    payment_proof_submitted_by uuid,
    currency character(3),
    CONSTRAINT tool_rental_invoices_currency_check CHECK (((currency IS NULL) OR (currency ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT tool_rental_invoices_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'sent'::character varying, 'viewed'::character varying, 'payment_confirmed'::character varying])::text[])))
);


ALTER TABLE public.tool_rental_invoices OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_invoices_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tool_rental_invoices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tool_rental_invoices_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_invoices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tool_rental_invoices_id_seq OWNED BY public.tool_rental_invoices.id;


--
-- Name: tool_rental_maintenance_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_maintenance_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tool_id bigint NOT NULL,
    owner_id uuid NOT NULL,
    title text NOT NULL,
    scheduled_date date NOT NULL,
    notes text,
    status text DEFAULT 'scheduled'::text NOT NULL,
    repair_record_id uuid,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tool_rental_maintenance_events_notes_check CHECK (((notes IS NULL) OR (length(notes) <= 2000))),
    CONSTRAINT tool_rental_maintenance_events_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'completed'::text, 'cancelled'::text]))),
    CONSTRAINT tool_rental_maintenance_events_title_check CHECK (((length(title) >= 1) AND (length(title) <= 200)))
);


ALTER TABLE public.tool_rental_maintenance_events OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_notifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_notifications (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    notify_new_tools boolean DEFAULT true,
    notify_bookings boolean DEFAULT true,
    notify_messages boolean DEFAULT true,
    notify_price_drop boolean DEFAULT true,
    saved_filters jsonb,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.tool_rental_notifications OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tool_rental_notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tool_rental_notifications_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tool_rental_notifications_id_seq OWNED BY public.tool_rental_notifications.id;


--
-- Name: tool_rental_report_evidence; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_report_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    booking_id bigint NOT NULL,
    uploaded_by uuid NOT NULL,
    image_url text NOT NULL,
    storage_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.tool_rental_report_evidence OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_safety_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_safety_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tool_id bigint NOT NULL,
    owner_id uuid NOT NULL,
    title text NOT NULL,
    file_url text NOT NULL,
    storage_key text,
    mime_type text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tool_rental_safety_documents_title_check CHECK (((length(title) >= 1) AND (length(title) <= 200)))
);


ALTER TABLE public.tool_rental_safety_documents OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_terms_acceptance; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rental_terms_acceptance (
    id bigint NOT NULL,
    booking_id bigint NOT NULL,
    user_id uuid NOT NULL,
    user_role character varying(50) NOT NULL,
    terms_version character varying(20) NOT NULL,
    accepted_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    ip_address character varying(64),
    user_agent text,
    CONSTRAINT tool_rental_terms_acceptance_user_role_check CHECK (((user_role)::text = ANY ((ARRAY['customer'::character varying, 'owner'::character varying])::text[])))
);


ALTER TABLE public.tool_rental_terms_acceptance OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_terms_acceptance_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tool_rental_terms_acceptance_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tool_rental_terms_acceptance_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tool_rental_terms_acceptance_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tool_rental_terms_acceptance_id_seq OWNED BY public.tool_rental_terms_acceptance.id;


--
-- Name: tool_rentals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rentals (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    category character varying(100),
    description text,
    daily_rate numeric(10,2),
    hourly_rate numeric(10,2),
    deposit_amount numeric(10,2),
    condition character varying(50),
    brand character varying(100),
    model character varying(100),
    is_available boolean DEFAULT true NOT NULL,
    requires_deposit boolean DEFAULT false NOT NULL,
    delivery_available boolean DEFAULT false NOT NULL,
    pickup_only boolean DEFAULT true NOT NULL,
    location_city character varying(100),
    location_state character varying(50),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    image_gallery text[] DEFAULT '{}'::text[],
    avg_rating numeric(3,2) DEFAULT 0,
    review_count integer DEFAULT 0,
    views_count integer DEFAULT 0,
    favorites_count integer DEFAULT 0,
    seo_slug character varying(255),
    seo_keywords text,
    owner_rules text,
    owner_custom_terms text,
    owner_custom_terms_hash character varying(64),
    replacement_value numeric(10,2),
    owner_attested_at timestamp with time zone,
    owner_attestation_version character varying(50),
    moderation_hold boolean DEFAULT false NOT NULL,
    accessories jsonb DEFAULT '[]'::jsonb NOT NULL,
    condition_checklist jsonb DEFAULT '[]'::jsonb NOT NULL,
    equipment_version integer DEFAULT 1 NOT NULL,
    capacity_value numeric(12,2),
    capacity_unit character varying(20),
    weight_kg numeric(10,2),
    size_length_cm numeric(10,2),
    size_width_cm numeric(10,2),
    size_height_cm numeric(10,2),
    location_lat numeric(10,7),
    location_lng numeric(11,7),
    pickup_window_start time without time zone,
    pickup_window_end time without time zone,
    cleaning_instructions text,
    return_window_start time without time zone,
    return_window_end time without time zone,
    currency character(3),
    timezone character varying(64),
    CONSTRAINT tool_rentals_capacity_nonneg_check CHECK (((capacity_value IS NULL) OR (capacity_value >= (0)::numeric))),
    CONSTRAINT tool_rentals_capacity_pair_check CHECK (((capacity_value IS NULL) = (capacity_unit IS NULL))),
    CONSTRAINT tool_rentals_capacity_unit_check CHECK (((capacity_unit IS NULL) OR ((capacity_unit)::text = ANY ((ARRAY['kg'::character varying, 'lb'::character varying, 'L'::character varying, 'gal'::character varying, 'W'::character varying, 'kW'::character varying, 'hp'::character varying])::text[])))),
    CONSTRAINT tool_rentals_condition_check CHECK (((condition)::text = ANY ((ARRAY['excellent'::character varying, 'good'::character varying, 'fair'::character varying, 'poor'::character varying])::text[]))),
    CONSTRAINT tool_rentals_currency_check CHECK (((currency IS NULL) OR (currency ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT tool_rentals_location_lat_check CHECK (((location_lat IS NULL) OR ((location_lat >= ('-90'::integer)::numeric) AND (location_lat <= (90)::numeric)))),
    CONSTRAINT tool_rentals_location_lng_check CHECK (((location_lng IS NULL) OR ((location_lng >= ('-180'::integer)::numeric) AND (location_lng <= (180)::numeric)))),
    CONSTRAINT tool_rentals_location_pair_check CHECK (((location_lat IS NULL) = (location_lng IS NULL))),
    CONSTRAINT tool_rentals_pickup_window_check CHECK ((((pickup_window_start IS NULL) AND (pickup_window_end IS NULL)) OR ((pickup_window_start IS NOT NULL) AND (pickup_window_end IS NOT NULL) AND (pickup_window_end > pickup_window_start)))),
    CONSTRAINT tool_rentals_return_window_check CHECK ((((return_window_start IS NULL) AND (return_window_end IS NULL)) OR ((return_window_start IS NOT NULL) AND (return_window_end IS NOT NULL) AND (return_window_end > return_window_start)))),
    CONSTRAINT tool_rentals_size_nonneg_check CHECK ((((weight_kg IS NULL) OR (weight_kg >= (0)::numeric)) AND ((size_length_cm IS NULL) OR (size_length_cm >= (0)::numeric)) AND ((size_width_cm IS NULL) OR (size_width_cm >= (0)::numeric)) AND ((size_height_cm IS NULL) OR (size_height_cm >= (0)::numeric))))
);


ALTER TABLE public.tool_rentals OWNER TO baseline_fixture_owner;

--
-- Name: tool_rentals_analytics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rentals_analytics (
    id bigint NOT NULL,
    user_id uuid,
    tool_id bigint,
    event_type character varying(50) NOT NULL,
    metadata jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT tool_rentals_analytics_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['view'::character varying, 'favorite'::character varying, 'inquire'::character varying, 'book'::character varying, 'review'::character varying])::text[])))
);


ALTER TABLE public.tool_rentals_analytics OWNER TO baseline_fixture_owner;

--
-- Name: tool_rentals_analytics_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tool_rentals_analytics_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tool_rentals_analytics_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tool_rentals_analytics_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tool_rentals_analytics_id_seq OWNED BY public.tool_rentals_analytics.id;


--
-- Name: tool_rentals_bookings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_rentals_bookings (
    id bigint NOT NULL,
    tool_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    status character varying(50) DEFAULT 'pending'::character varying,
    total_price numeric(10,2),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    invoice_sent_at timestamp without time zone,
    payment_confirmed_at timestamp without time zone,
    agreement_snapshot jsonb,
    renter_acknowledged_at timestamp with time zone,
    renter_agreement_version character varying(50),
    deposit_amount numeric(10,2) DEFAULT 0 NOT NULL,
    deposit_status character varying(24) DEFAULT 'none'::character varying NOT NULL,
    deposit_withheld_amount numeric(10,2),
    deposit_resolution_note text,
    deposit_received_at timestamp with time zone,
    deposit_resolved_at timestamp with time zone,
    returned_at timestamp with time zone,
    return_condition_note text,
    equipment_snapshot jsonb,
    owner_approval character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    owner_approval_at timestamp with time zone,
    owner_decline_reason text,
    pickup_time time without time zone,
    checkout_acknowledged_at timestamp with time zone,
    checkout_acknowledged_by uuid,
    checkout_report_id uuid,
    return_time time without time zone,
    return_reschedule_status character varying(24) DEFAULT 'none'::character varying NOT NULL,
    return_reschedule_proposed_end_date date,
    return_reschedule_proposed_time time without time zone,
    return_reschedule_proposed_by uuid,
    return_reschedule_proposed_at timestamp with time zone,
    return_reschedule_decided_at timestamp with time zone,
    return_reschedule_reason text,
    deposit_ack_status text DEFAULT 'pending'::text NOT NULL,
    deposit_acknowledged_by uuid,
    deposit_acknowledged_at timestamp with time zone,
    completed_at timestamp with time zone,
    expired_at timestamp with time zone,
    currency character(3),
    CONSTRAINT end_after_start CHECK ((end_date > start_date)),
    CONSTRAINT tool_rentals_bookings_currency_check CHECK (((currency IS NULL) OR (currency ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT tool_rentals_bookings_deposit_ack_status_check CHECK ((deposit_ack_status = ANY (ARRAY['pending'::text, 'acknowledged'::text, 'disputed'::text]))),
    CONSTRAINT tool_rentals_bookings_deposit_status_check CHECK (((deposit_status)::text = ANY ((ARRAY['none'::character varying, 'due'::character varying, 'held'::character varying, 'returned'::character varying, 'partially_withheld'::character varying, 'withheld'::character varying])::text[]))),
    CONSTRAINT tool_rentals_bookings_deposit_withheld_check CHECK (((deposit_withheld_amount IS NULL) OR ((deposit_withheld_amount >= (0)::numeric) AND (deposit_withheld_amount <= deposit_amount)))),
    CONSTRAINT tool_rentals_bookings_owner_approval_check CHECK (((owner_approval)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'declined'::character varying])::text[]))),
    CONSTRAINT tool_rentals_bookings_return_reschedule_status_check CHECK (((return_reschedule_status)::text = ANY ((ARRAY['none'::character varying, 'proposed'::character varying, 'approved'::character varying, 'declined'::character varying])::text[]))),
    CONSTRAINT tool_rentals_bookings_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'invoice_sent'::character varying, 'payment_confirmed'::character varying, 'returned'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.tool_rentals_bookings OWNER TO baseline_fixture_owner;

--
-- Name: tool_rentals_bookings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tool_rentals_bookings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tool_rentals_bookings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tool_rentals_bookings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tool_rentals_bookings_id_seq OWNED BY public.tool_rentals_bookings.id;


--
-- Name: tool_rentals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tool_rentals_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tool_rentals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tool_rentals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tool_rentals_id_seq OWNED BY public.tool_rentals.id;


--
-- Name: tool_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_reviews (
    id bigint NOT NULL,
    tool_id bigint NOT NULL,
    user_id uuid NOT NULL,
    rating integer NOT NULL,
    review_text text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT tool_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.tool_reviews OWNER TO baseline_fixture_owner;

--
-- Name: tool_reviews_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tool_reviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tool_reviews_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tool_reviews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tool_reviews_id_seq OWNED BY public.tool_reviews.id;


--
-- Name: tool_terms_ip_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tool_terms_ip_private (
    acceptance_id bigint NOT NULL,
    ip_address_encrypted text NOT NULL
);


ALTER TABLE public.tool_terms_ip_private OWNER TO baseline_fixture_owner;

--
-- Name: totp_used_counters; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.totp_used_counters (
    user_id uuid NOT NULL,
    max_counter bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.totp_used_counters OWNER TO baseline_fixture_owner;

--
-- Name: tracking_consent_current; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tracking_consent_current (
    subject_key character(64) NOT NULL,
    purpose text NOT NULL,
    consent_id bigint NOT NULL,
    granted boolean NOT NULL
);


ALTER TABLE public.tracking_consent_current OWNER TO baseline_fixture_owner;

--
-- Name: tracking_consents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.tracking_consents (
    id bigint NOT NULL,
    subject_key character(64) NOT NULL,
    purpose text NOT NULL,
    granted boolean NOT NULL,
    jurisdiction text NOT NULL,
    source text NOT NULL,
    consent_text_version text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    ip_hash character(64),
    CONSTRAINT tracking_consents_purpose_check CHECK ((purpose = ANY (ARRAY['activity'::text, 'activity_offers'::text, 'offer_push'::text, 'offer_email'::text, 'sale_share_optout'::text]))),
    CONSTRAINT tracking_consents_source_check CHECK ((source = ANY (ARRAY['banner'::text, 'settings'::text, 'signup'::text, 'gpc'::text, 'do_not_sell_page'::text, 'unsubscribe_link'::text])))
);


ALTER TABLE public.tracking_consents OWNER TO baseline_fixture_owner;

--
-- Name: tracking_consents_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.tracking_consents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.tracking_consents_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: tracking_consents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.tracking_consents_id_seq OWNED BY public.tracking_consents.id;


--
-- Name: trade_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.trade_rules (
    id integer NOT NULL,
    lane_id integer,
    rule_type character varying(40) NOT NULL,
    country_code character(2),
    category character varying(120),
    description text,
    severity public.logistics_risk_tier DEFAULT 'managed'::public.logistics_risk_tier,
    doc_required text,
    notes text,
    is_active boolean DEFAULT true,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.trade_rules OWNER TO baseline_fixture_owner;

--
-- Name: trade_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.trade_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.trade_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: trade_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.trade_rules_id_seq OWNED BY public.trade_rules.id;


--
-- Name: trades_diagnostic_address_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.trades_diagnostic_address_private (
    diagnostic_request_id uuid NOT NULL,
    service_address_encrypted text NOT NULL
);


ALTER TABLE public.trades_diagnostic_address_private OWNER TO baseline_fixture_owner;

--
-- Name: trades_diagnostic_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.trades_diagnostic_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    requester_id uuid,
    assigned_helper_id uuid,
    linked_quote_id bigint,
    status character varying(32) DEFAULT 'new'::character varying NOT NULL,
    workflow_stage character varying(32) DEFAULT 'intake'::character varying NOT NULL,
    request_channel character varying(24) DEFAULT 'public_profile'::character varying NOT NULL,
    template_slug character varying(60) DEFAULT 'trades_pro'::character varying NOT NULL,
    urgency character varying(24) DEFAULT 'normal'::character varying NOT NULL,
    issue_type character varying(120) NOT NULL,
    title character varying(200) NOT NULL,
    description text NOT NULL,
    contact_name character varying(160),
    contact_email character varying(255),
    contact_phone character varying(60),
    service_address text,
    preferred_times text,
    asset_label character varying(200),
    asset_year character varying(20),
    vin character varying(32),
    mileage character varying(40),
    safety_sensitive boolean DEFAULT false NOT NULL,
    symptoms_started_at character varying(160),
    current_status_note text,
    internal_notes text,
    photo_urls text[] DEFAULT '{}'::text[] NOT NULL,
    template_intake jsonb DEFAULT '{}'::jsonb NOT NULL,
    diagnostic_fee_cents integer DEFAULT 0 NOT NULL,
    estimated_repair_cents integer,
    sla_target_at timestamp with time zone,
    follow_up_due_at timestamp with time zone,
    scheduled_start_at timestamp with time zone,
    scheduled_end_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trades_diagnostic_requests_diagnostic_fee_cents_check CHECK ((diagnostic_fee_cents >= 0)),
    CONSTRAINT trades_diagnostic_requests_estimated_repair_cents_check CHECK ((estimated_repair_cents >= 0)),
    CONSTRAINT trades_diagnostic_requests_request_channel_check CHECK (((request_channel)::text = ANY ((ARRAY['public_profile'::character varying, 'phone'::character varying, 'message'::character varying, 'internal'::character varying])::text[]))),
    CONSTRAINT trades_diagnostic_requests_status_check CHECK (((status)::text = ANY ((ARRAY['new'::character varying, 'triaged'::character varying, 'scheduled'::character varying, 'diagnosing'::character varying, 'quoted'::character varying, 'approved'::character varying, 'completed'::character varying, 'declined'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT trades_diagnostic_requests_urgency_check CHECK (((urgency)::text = ANY ((ARRAY['emergency'::character varying, 'urgent'::character varying, 'normal'::character varying, 'low'::character varying])::text[]))),
    CONSTRAINT trades_diagnostic_requests_workflow_stage_check CHECK (((workflow_stage)::text = ANY ((ARRAY['intake'::character varying, 'triage'::character varying, 'visit_scheduled'::character varying, 'diagnostic'::character varying, 'estimate'::character varying, 'repair'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.trades_diagnostic_requests OWNER TO baseline_fixture_owner;

--
-- Name: trades_operation_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.trades_operation_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    diagnostics_enabled boolean DEFAULT true NOT NULL,
    emergency_service_enabled boolean DEFAULT true NOT NULL,
    response_promise_hours integer DEFAULT 12 NOT NULL,
    estimate_turnaround_hours integer DEFAULT 24 NOT NULL,
    booking_style character varying(24) DEFAULT 'diagnostic_first'::character varying NOT NULL,
    primary_quote_label character varying(120) DEFAULT 'Diagnostic and estimate'::character varying NOT NULL,
    supported_issue_types text[] DEFAULT ARRAY['System failure'::text, 'Safety concern'::text, 'Intermittent issue'::text, 'Install or replacement'::text, 'Maintenance request'::text] NOT NULL,
    service_asset_types text[] DEFAULT ARRAY['Residential'::text, 'Commercial'::text, 'Vehicle'::text] NOT NULL,
    trust_artifacts text[] DEFAULT ARRAY['Licensed or certified work'::text, 'Documented diagnostics'::text, 'Written recommendations'::text] NOT NULL,
    dispatch_notes text,
    intake_instructions text,
    emergency_phone character varying(60),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trades_operation_settings_booking_style_check CHECK (((booking_style)::text = ANY ((ARRAY['diagnostic_first'::character varying, 'quote_first'::character varying, 'direct_service'::character varying])::text[])))
);


ALTER TABLE public.trades_operation_settings OWNER TO baseline_fixture_owner;

--
-- Name: trades_service_recommendations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.trades_service_recommendations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    diagnostic_request_id uuid,
    quote_id bigint,
    title character varying(180) NOT NULL,
    recommendation_type character varying(40) DEFAULT 'repair'::character varying NOT NULL,
    priority character varying(24) DEFAULT 'recommended'::character varying NOT NULL,
    description text,
    estimated_cents integer,
    status character varying(24) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trades_service_recommendations_estimated_cents_check CHECK ((estimated_cents >= 0)),
    CONSTRAINT trades_service_recommendations_priority_check CHECK (((priority)::text = ANY ((ARRAY['critical'::character varying, 'recommended'::character varying, 'optional'::character varying])::text[]))),
    CONSTRAINT trades_service_recommendations_recommendation_type_check CHECK (((recommendation_type)::text = ANY ((ARRAY['repair'::character varying, 'upgrade'::character varying, 'maintenance'::character varying, 'replacement'::character varying, 'safety'::character varying])::text[]))),
    CONSTRAINT trades_service_recommendations_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'quoted'::character varying, 'approved'::character varying, 'completed'::character varying, 'declined'::character varying])::text[])))
);


ALTER TABLE public.trades_service_recommendations OWNER TO baseline_fixture_owner;

--
-- Name: trades_trust_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.trades_trust_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    record_type character varying(60) NOT NULL,
    title character varying(180) NOT NULL,
    issuer character varying(180),
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    expires_on date,
    document_url text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trades_trust_records_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'expiring'::character varying, 'expired'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.trades_trust_records OWNER TO baseline_fixture_owner;

--
-- Name: translation_cache_content_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.translation_cache_content_envelopes (
    translation_id uuid NOT NULL,
    normalized_source_text_encrypted text NOT NULL,
    translated_text_encrypted text NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT translation_cache_content_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.translation_cache_content_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: translation_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.translation_jobs (
    id uuid NOT NULL,
    requester_user_id uuid,
    status character varying(16) DEFAULT 'queued'::character varying NOT NULL,
    source_language_code character varying(16),
    target_language_code character varying(16) NOT NULL,
    tone character varying(40),
    glossary_id uuid,
    glossary_version integer,
    provider character varying(64),
    model character varying(128),
    item_count integer DEFAULT 0 NOT NULL,
    completed_count integer DEFAULT 0 NOT NULL,
    retry_count integer DEFAULT 0 NOT NULL,
    progress numeric(5,2) DEFAULT 0 NOT NULL,
    input_payload jsonb DEFAULT '[]'::jsonb NOT NULL,
    result_payload jsonb DEFAULT '[]'::jsonb NOT NULL,
    error_message text,
    started_at timestamp without time zone,
    completed_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT translation_jobs_status_check CHECK (((status)::text = ANY ((ARRAY['queued'::character varying, 'processing'::character varying, 'completed'::character varying, 'failed'::character varying, 'partial'::character varying])::text[])))
);


ALTER TABLE public.translation_jobs OWNER TO baseline_fixture_owner;

--
-- Name: translation_request_content_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.translation_request_content_envelopes (
    request_id uuid NOT NULL,
    source_text_encrypted text NOT NULL,
    normalized_source_text_encrypted text NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT translation_request_content_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.translation_request_content_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: translation_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.translation_requests (
    id uuid NOT NULL,
    requester_user_id uuid,
    request_type character varying(16) DEFAULT 'sync'::character varying NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    source_text text,
    normalized_source_text text,
    source_language_code character varying(16),
    target_language_code character varying(16),
    tone character varying(40),
    glossary_id uuid,
    glossary_version integer,
    provider character varying(64),
    model character varying(128),
    latency_ms integer,
    token_cost_estimate numeric(12,6),
    cache_key text,
    cached boolean DEFAULT false NOT NULL,
    confidence numeric(5,4),
    warnings jsonb DEFAULT '[]'::jsonb NOT NULL,
    error_code character varying(64),
    error_message text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT translation_requests_request_type_check CHECK (((request_type)::text = ANY ((ARRAY['sync'::character varying, 'batch'::character varying, 'detect'::character varying, 'legacy_batch'::character varying])::text[]))),
    CONSTRAINT translation_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'cached'::character varying, 'completed'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.translation_requests OWNER TO baseline_fixture_owner;

--
-- Name: translations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.translations (
    id uuid NOT NULL,
    translation_request_id uuid,
    normalized_source_text text NOT NULL,
    source_language_code character varying(16) NOT NULL,
    target_language_code character varying(16) NOT NULL,
    translated_text text NOT NULL,
    tone character varying(40),
    quality_score numeric(5,4),
    cache_key text NOT NULL,
    glossary_id uuid,
    glossary_version integer,
    provider character varying(64),
    model character varying(128),
    review_status character varying(16) DEFAULT 'approved'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT translations_review_status_check CHECK (((review_status)::text = ANY ((ARRAY['approved'::character varying, 'needs_review'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.translations OWNER TO baseline_fixture_owner;

--
-- Name: treasury_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.treasury_accounts (
    id bigint NOT NULL,
    entity_id bigint NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    currency character(3) NOT NULL,
    account_type text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT treasury_accounts_account_type_check CHECK ((account_type = ANY (ARRAY['asset'::text, 'liability'::text, 'equity'::text, 'revenue'::text, 'expense'::text])))
);


ALTER TABLE public.treasury_accounts OWNER TO baseline_fixture_owner;

--
-- Name: treasury_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.treasury_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.treasury_accounts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: treasury_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.treasury_accounts_id_seq OWNED BY public.treasury_accounts.id;


--
-- Name: treasury_entities; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.treasury_entities (
    id bigint NOT NULL,
    code text NOT NULL,
    name text NOT NULL,
    country_code character(2),
    base_currency character(3) NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.treasury_entities OWNER TO baseline_fixture_owner;

--
-- Name: treasury_entities_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.treasury_entities_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.treasury_entities_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: treasury_entities_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.treasury_entities_id_seq OWNED BY public.treasury_entities.id;


--
-- Name: treasury_journal_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.treasury_journal_entries (
    id bigint NOT NULL,
    entity_id bigint NOT NULL,
    period_id bigint NOT NULL,
    debit_account_id bigint NOT NULL,
    credit_account_id bigint NOT NULL,
    amount_minor bigint NOT NULL,
    currency character(3) NOT NULL,
    description text NOT NULL,
    reference text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key text NOT NULL,
    CONSTRAINT treasury_journal_distinct_accounts CHECK ((debit_account_id <> credit_account_id)),
    CONSTRAINT treasury_journal_entries_amount_minor_check CHECK ((amount_minor > 0))
);


ALTER TABLE public.treasury_journal_entries OWNER TO baseline_fixture_owner;

--
-- Name: treasury_journal_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.treasury_journal_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.treasury_journal_entries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: treasury_journal_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.treasury_journal_entries_id_seq OWNED BY public.treasury_journal_entries.id;


--
-- Name: treasury_periods; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.treasury_periods (
    id bigint NOT NULL,
    entity_id bigint NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    closed_at timestamp with time zone,
    closed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT treasury_periods_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text]))),
    CONSTRAINT treasury_periods_valid_range CHECK ((period_end >= period_start))
);


ALTER TABLE public.treasury_periods OWNER TO baseline_fixture_owner;

--
-- Name: treasury_periods_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.treasury_periods_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.treasury_periods_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: treasury_periods_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.treasury_periods_id_seq OWNED BY public.treasury_periods.id;


--
-- Name: two_factor_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.two_factor_audit_log (
    id integer NOT NULL,
    user_id uuid,
    action character varying(50) NOT NULL,
    ip_address character varying(128),
    user_agent text,
    success boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.two_factor_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: two_factor_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.two_factor_audit_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.two_factor_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: two_factor_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.two_factor_audit_log_id_seq OWNED BY public.two_factor_audit_log.id;


--
-- Name: ui_locale_keys; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ui_locale_keys (
    id bigint NOT NULL,
    namespace character varying(80) NOT NULL,
    key_path text NOT NULL,
    source_copy text NOT NULL,
    description text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.ui_locale_keys OWNER TO baseline_fixture_owner;

--
-- Name: ui_locale_keys_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.ui_locale_keys_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.ui_locale_keys_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: ui_locale_keys_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.ui_locale_keys_id_seq OWNED BY public.ui_locale_keys.id;


--
-- Name: upload_daily_quotas; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.upload_daily_quotas (
    user_key text NOT NULL,
    day date NOT NULL,
    bytes_used bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.upload_daily_quotas OWNER TO baseline_fixture_owner;

--
-- Name: user_blocks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_blocks (
    id integer NOT NULL,
    blocker_id uuid NOT NULL,
    blocked_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT no_self_block CHECK ((blocker_id <> blocked_id))
);


ALTER TABLE public.user_blocks OWNER TO baseline_fixture_owner;

--
-- Name: user_blocks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_blocks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_blocks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_blocks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_blocks_id_seq OWNED BY public.user_blocks.id;


--
-- Name: user_consents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_consents (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    consent_type public.consent_type NOT NULL,
    version character varying(20) NOT NULL,
    ip_hash character varying(64) NOT NULL,
    user_agent text,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    content_version text
);


ALTER TABLE public.user_consents OWNER TO baseline_fixture_owner;

--
-- Name: user_contact_successor_indexes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_contact_successor_indexes (
    user_id uuid NOT NULL,
    generation_id text NOT NULL,
    email_blind_index text NOT NULL,
    phone_blind_index text,
    CONSTRAINT user_contact_successor_indexes_email_blind_index_check CHECK ((email_blind_index ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT user_contact_successor_indexes_generation_id_check CHECK (((generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'::text) AND (generation_id <> ALL (ARRAY['bi-legacy'::text, 'bi-legacy-unversioned'::text])))),
    CONSTRAINT user_contact_successor_indexes_phone_blind_index_check CHECK (((phone_blind_index IS NULL) OR (phone_blind_index ~ '^[a-f0-9]{64}$'::text)))
);


ALTER TABLE public.user_contact_successor_indexes OWNER TO baseline_fixture_owner;

--
-- Name: TABLE user_contact_successor_indexes; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.user_contact_successor_indexes IS 'Source-disabled generation sidecar for exact users-contact BI proof; no active reader or product writer switched.';


--
-- Name: COLUMN user_contact_successor_indexes.generation_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.user_contact_successor_indexes.generation_id IS 'Public operational successor generation ID, cryptographically domain-separated by staged helper.';


--
-- Name: user_effective_tier; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.user_effective_tier AS
 SELECT id,
    email,
    role,
    membership_tier,
    trial_ends_at,
    didit_status,
    didit_verified_at,
        CASE
            WHEN (membership_tier = 'pro'::text) THEN 'pro'::text
            WHEN ((trial_ends_at IS NOT NULL) AND (trial_ends_at > now())) THEN 'pro'::text
            ELSE COALESCE(membership_tier, 'free'::text)
        END AS effective_tier,
        CASE
            WHEN ((trial_ends_at IS NOT NULL) AND (trial_ends_at > now()) AND ((membership_tier IS NULL) OR (membership_tier <> 'pro'::text))) THEN true
            ELSE false
        END AS is_trial_active,
        CASE
            WHEN ((trial_ends_at IS NOT NULL) AND (trial_ends_at > now())) THEN GREATEST(0, (EXTRACT(day FROM (trial_ends_at - now())))::integer)
            ELSE 0
        END AS trial_days_left
   FROM public.users;


ALTER VIEW public.user_effective_tier OWNER TO baseline_fixture_owner;

--
-- Name: user_guide_completions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_guide_completions (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    guide_id character varying(100) NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.user_guide_completions OWNER TO baseline_fixture_owner;

--
-- Name: user_guide_completions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_guide_completions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_guide_completions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_guide_completions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_guide_completions_id_seq OWNED BY public.user_guide_completions.id;


--
-- Name: user_home_address_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_home_address_private (
    home_id bigint NOT NULL,
    address_encrypted text NOT NULL,
    zip_encrypted text NOT NULL
);


ALTER TABLE public.user_home_address_private OWNER TO baseline_fixture_owner;

--
-- Name: user_homes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_homes (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    address character varying(300) NOT NULL,
    city character varying(80),
    state character varying(20),
    zip character varying(20),
    lat numeric(10,7),
    lng numeric(10,7),
    nickname character varying(80),
    home_type character varying(50),
    year_built smallint,
    sqft integer,
    bedrooms smallint,
    bathrooms numeric(3,1),
    notes text,
    flood_zone character varying(20),
    osm_building_levels smallint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.user_homes OWNER TO baseline_fixture_owner;

