--
-- Name: fee_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.fee_rules_id_seq OWNED BY public.fee_rules.id;


--
-- Name: feedback_trends; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.feedback_trends AS
 SELECT (date_trunc('week'::text, created_at))::date AS week_start,
    count(*) AS total_feedback,
    avg(feedback_rating) AS avg_rating,
    count(
        CASE
            WHEN (feedback_rating >= 4) THEN 1
            ELSE NULL::integer
        END) AS positive_count,
    count(
        CASE
            WHEN (feedback_rating < 4) THEN 1
            ELSE NULL::integer
        END) AS negative_count
   FROM public.consulting_session_followups csf
  WHERE (feedback_rating IS NOT NULL)
  GROUP BY ((date_trunc('week'::text, created_at))::date)
  ORDER BY ((date_trunc('week'::text, created_at))::date) DESC;


ALTER VIEW public.feedback_trends OWNER TO baseline_fixture_owner;

--
-- Name: food_card_payment_intents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_card_payment_intents (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    customer_id uuid,
    idempotency_key character varying(120) NOT NULL,
    stripe_payment_intent_id character varying(255) NOT NULL,
    amount_cents integer NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status character varying(24) DEFAULT 'created'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    gross_amount_cents bigint,
    bonus_paid_minor bigint,
    bonus_spend_reference character varying(200),
    quote_id uuid,
    CONSTRAINT food_card_payment_intents_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT food_card_payment_intents_bonus_paid_minor_check CHECK (((bonus_paid_minor IS NULL) OR (bonus_paid_minor >= 0))),
    CONSTRAINT food_card_payment_intents_gross_amount_cents_check CHECK (((gross_amount_cents IS NULL) OR (gross_amount_cents >= 0)))
);


ALTER TABLE public.food_card_payment_intents OWNER TO baseline_fixture_owner;

--
-- Name: food_card_payment_intents_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_card_payment_intents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_card_payment_intents_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_card_payment_intents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_card_payment_intents_id_seq OWNED BY public.food_card_payment_intents.id;


--
-- Name: food_credit_disputes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_credit_disputes (
    id bigint NOT NULL,
    load_request_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    reason character varying(500) NOT NULL,
    customer_evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    restaurant_evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(30) DEFAULT 'open'::character varying NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by uuid,
    resolution_note character varying(1000),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT food_credit_disputes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'under_review'::character varying, 'resolved_release'::character varying, 'resolved_deny'::character varying, 'resolved_info_needed'::character varying])::text[])))
);


ALTER TABLE public.food_credit_disputes OWNER TO baseline_fixture_owner;

--
-- Name: TABLE food_credit_disputes; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.food_credit_disputes IS 'Customer disputes for cancelled restaurant wallet credit load requests. One dispute per load request; resolution never auto-credits.';


--
-- Name: food_credit_disputes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_credit_disputes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_credit_disputes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_credit_disputes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_credit_disputes_id_seq OWNED BY public.food_credit_disputes.id;


--
-- Name: food_credit_fraud_signals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_credit_fraud_signals (
    id bigint NOT NULL,
    signal_type character varying(50) NOT NULL,
    customer_id uuid,
    restaurant_id bigint,
    load_request_id bigint,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    severity character varying(20) DEFAULT 'info'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed boolean DEFAULT false NOT NULL,
    CONSTRAINT food_credit_fraud_signals_severity_check CHECK (((severity)::text = ANY ((ARRAY['info'::character varying, 'warn'::character varying, 'block'::character varying])::text[])))
);


ALTER TABLE public.food_credit_fraud_signals OWNER TO baseline_fixture_owner;

--
-- Name: food_credit_fraud_signals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_credit_fraud_signals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_credit_fraud_signals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_credit_fraud_signals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_credit_fraud_signals_id_seq OWNED BY public.food_credit_fraud_signals.id;


--
-- Name: food_credit_refunds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_credit_refunds (
    id bigint NOT NULL,
    wallet_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    stripe_refund_id character varying(120),
    idempotency_key character varying(120) NOT NULL,
    reason character varying(500),
    initiated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    CONSTRAINT food_credit_refunds_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT food_credit_refunds_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processed'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.food_credit_refunds OWNER TO baseline_fixture_owner;

--
-- Name: food_credit_refunds_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_credit_refunds_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_credit_refunds_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_credit_refunds_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_credit_refunds_id_seq OWNED BY public.food_credit_refunds.id;


--
-- Name: food_customer_favorite_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_customer_favorite_items (
    id bigint NOT NULL,
    customer_id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    menu_item_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.food_customer_favorite_items OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_favorite_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_customer_favorite_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_customer_favorite_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_favorite_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_customer_favorite_items_id_seq OWNED BY public.food_customer_favorite_items.id;


--
-- Name: food_customer_favorite_restaurants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_customer_favorite_restaurants (
    user_id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.food_customer_favorite_restaurants OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_customer_profiles (
    user_id uuid NOT NULL,
    preferred_language character varying(24) DEFAULT 'english'::character varying NOT NULL,
    notifications_enabled boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT food_customer_profiles_preferred_language_check CHECK (((preferred_language)::text = ANY ((ARRAY['english'::character varying, 'spanish'::character varying, 'french'::character varying, 'haitian_creole'::character varying])::text[])))
);


ALTER TABLE public.food_customer_profiles OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_wallet_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_customer_wallet_accounts (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    balance_cents bigint DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    ledger_version bigint DEFAULT 0 NOT NULL,
    last_entry_hash character varying(128),
    last_posted_at timestamp with time zone,
    reserved_cents bigint DEFAULT 0 NOT NULL,
    CONSTRAINT chk_food_wallet_reserved_nonnegative CHECK ((reserved_cents >= 0)),
    CONSTRAINT food_customer_wallet_accounts_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.food_customer_wallet_accounts OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_wallet_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_customer_wallet_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_customer_wallet_accounts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_wallet_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_customer_wallet_accounts_id_seq OWNED BY public.food_customer_wallet_accounts.id;


--
-- Name: food_customer_wallet_holds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_customer_wallet_holds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    restaurant_id bigint NOT NULL,
    account_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character varying(3) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    purpose character varying(80),
    reference_type character varying(60),
    reference_id character varying(120),
    idempotency_key character varying(120),
    correlation_id character varying(120),
    captured_ledger_entry_id bigint,
    created_by_user_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    captured_at timestamp with time zone,
    released_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT food_customer_wallet_holds_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT food_customer_wallet_holds_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'captured'::character varying, 'released'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.food_customer_wallet_holds OWNER TO baseline_fixture_owner;

--
-- Name: TABLE food_customer_wallet_holds; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.food_customer_wallet_holds IS 'Temporary reservations against the available balance of a restaurant-scoped customer wallet.';


--
-- Name: food_customer_wallet_ledger; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_customer_wallet_ledger (
    id bigint NOT NULL,
    account_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    entry_type character varying(20) NOT NULL,
    amount_cents bigint NOT NULL,
    balance_after_cents bigint NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    description character varying(255),
    reference_type character varying(60),
    reference_id character varying(120),
    idempotency_key character varying(120),
    created_by_user_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    entry_sequence bigint,
    previous_entry_hash character varying(128),
    entry_hash character varying(128),
    correlation_id character varying(120),
    actor_type character varying(40) DEFAULT 'system'::character varying NOT NULL,
    posted_at timestamp with time zone DEFAULT now() NOT NULL,
    hash_algorithm character varying(40) DEFAULT 'hmac_sha256_v1'::character varying,
    CONSTRAINT food_customer_wallet_ledger_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT food_customer_wallet_ledger_entry_type_check CHECK (((entry_type)::text = ANY ((ARRAY['credit'::character varying, 'debit'::character varying, 'refund'::character varying, 'adjustment'::character varying])::text[])))
);


ALTER TABLE public.food_customer_wallet_ledger OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_wallet_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_customer_wallet_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_customer_wallet_ledger_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_wallet_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_customer_wallet_ledger_id_seq OWNED BY public.food_customer_wallet_ledger.id;


--
-- Name: food_customer_wallet_load_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_customer_wallet_load_requests (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    business_id bigint,
    customer_id uuid NOT NULL,
    requested_by_user_id uuid,
    approved_by_user_id uuid,
    cancelled_by_user_id uuid,
    amount_cents bigint NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    note character varying(255),
    reference_id character varying(120),
    idempotency_key character varying(120),
    correlation_id character varying(120),
    request_ip inet,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    approved_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    proof_upload_id uuid,
    CONSTRAINT chk_food_wallet_load_requests_currency_code CHECK (((currency_code)::text ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT chk_food_wallet_load_requests_distinct_approver CHECK (((approved_by_user_id IS NULL) OR (requested_by_user_id IS NULL) OR (approved_by_user_id <> requested_by_user_id))),
    CONSTRAINT chk_food_wallet_load_requests_status_consistency CHECK (((((status)::text = 'pending'::text) AND (approved_by_user_id IS NULL) AND (approved_at IS NULL) AND (cancelled_by_user_id IS NULL) AND (cancelled_at IS NULL)) OR (((status)::text = 'approved'::text) AND (approved_by_user_id IS NOT NULL) AND (approved_at IS NOT NULL) AND (cancelled_by_user_id IS NULL) AND (cancelled_at IS NULL)) OR (((status)::text = 'cancelled'::text) AND (approved_by_user_id IS NULL) AND (approved_at IS NULL) AND (cancelled_by_user_id IS NOT NULL) AND (cancelled_at IS NOT NULL)) OR (((status)::text = 'expired'::text) AND (approved_by_user_id IS NULL) AND (approved_at IS NULL) AND (cancelled_by_user_id IS NULL) AND (cancelled_at IS NULL)))),
    CONSTRAINT food_customer_wallet_load_requests_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT food_customer_wallet_load_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'cancelled'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.food_customer_wallet_load_requests OWNER TO baseline_fixture_owner;

--
-- Name: TABLE food_customer_wallet_load_requests; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.food_customer_wallet_load_requests IS 'Maker-checker queue for high-value customer restaurant wallet credit loads before immutable ledger posting.';


--
-- Name: food_customer_wallet_load_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_customer_wallet_load_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_customer_wallet_load_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_wallet_load_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_customer_wallet_load_requests_id_seq OWNED BY public.food_customer_wallet_load_requests.id;


--
-- Name: food_customer_wallet_operator_audit_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_customer_wallet_operator_audit_events (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    business_id bigint,
    wallet_account_id bigint,
    customer_id uuid,
    operator_user_id uuid,
    action_type character varying(80) NOT NULL,
    amount_cents bigint,
    currency_code character varying(3),
    correlation_id character varying(120),
    request_ip inet,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.food_customer_wallet_operator_audit_events OWNER TO baseline_fixture_owner;

--
-- Name: TABLE food_customer_wallet_operator_audit_events; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.food_customer_wallet_operator_audit_events IS 'Append-only audit stream for privileged customer wallet actions such as merchant loads and integrity checks.';


--
-- Name: food_customer_wallet_operator_audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_customer_wallet_operator_audit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_customer_wallet_operator_audit_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_customer_wallet_operator_audit_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_customer_wallet_operator_audit_events_id_seq OWNED BY public.food_customer_wallet_operator_audit_events.id;


--
-- Name: food_customer_wallet_transfers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_customer_wallet_transfers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    restaurant_id bigint NOT NULL,
    sender_customer_id uuid NOT NULL,
    recipient_customer_id uuid NOT NULL,
    sender_account_id bigint NOT NULL,
    recipient_account_id bigint NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character varying(3) NOT NULL,
    status character varying(20) DEFAULT 'completed'::character varying NOT NULL,
    memo character varying(255),
    idempotency_key character varying(120) NOT NULL,
    correlation_id character varying(120),
    debit_ledger_entry_id bigint,
    credit_ledger_entry_id bigint,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reversed_at timestamp with time zone,
    CONSTRAINT food_customer_wallet_transfers_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT food_customer_wallet_transfers_check CHECK ((sender_customer_id <> recipient_customer_id)),
    CONSTRAINT food_customer_wallet_transfers_check1 CHECK ((sender_account_id <> recipient_account_id)),
    CONSTRAINT food_customer_wallet_transfers_status_check CHECK (((status)::text = ANY ((ARRAY['completed'::character varying, 'reversed'::character varying])::text[])))
);


ALTER TABLE public.food_customer_wallet_transfers OWNER TO baseline_fixture_owner;

--
-- Name: TABLE food_customer_wallet_transfers; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.food_customer_wallet_transfers IS 'Atomic same-restaurant customer credit gifts/transfers with linked debit and credit ledger entries.';


--
-- Name: food_loyalty_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_loyalty_accounts (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    points_balance integer DEFAULT 0 NOT NULL,
    lifetime_points integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.food_loyalty_accounts OWNER TO baseline_fixture_owner;

--
-- Name: food_loyalty_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_loyalty_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_loyalty_accounts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_loyalty_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_loyalty_accounts_id_seq OWNED BY public.food_loyalty_accounts.id;


--
-- Name: food_loyalty_ledger; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_loyalty_ledger (
    id bigint NOT NULL,
    account_id bigint NOT NULL,
    order_id bigint,
    delta_points integer NOT NULL,
    reason character varying(80) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.food_loyalty_ledger OWNER TO baseline_fixture_owner;

--
-- Name: food_loyalty_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_loyalty_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_loyalty_ledger_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_loyalty_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_loyalty_ledger_id_seq OWNED BY public.food_loyalty_ledger.id;


--
-- Name: food_menu_categories; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_menu_categories (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    name character varying(120) NOT NULL,
    description text,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.food_menu_categories OWNER TO baseline_fixture_owner;

--
-- Name: food_menu_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_menu_categories_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_menu_categories_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_menu_categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_menu_categories_id_seq OWNED BY public.food_menu_categories.id;


--
-- Name: food_menu_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_menu_items (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    category_id bigint,
    name character varying(160) NOT NULL,
    description text,
    image_url text,
    price_cents integer NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    is_available boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    tags text[] DEFAULT ARRAY[]::text[] NOT NULL,
    allergens text[] DEFAULT ARRAY[]::text[] NOT NULL,
    nutrition jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    manual_available boolean DEFAULT true NOT NULL,
    inventory_available boolean DEFAULT true NOT NULL,
    inventory_availability_state character varying(24) DEFAULT 'available'::character varying NOT NULL,
    publication_status character varying(16) DEFAULT 'published'::character varying NOT NULL,
    archived_at timestamp with time zone,
    availability_schedule jsonb DEFAULT '{}'::jsonb NOT NULL,
    tax_rate_bps integer,
    tax_exempt boolean DEFAULT false NOT NULL,
    tax_category character varying(40),
    brand_source_item_id bigint,
    CONSTRAINT food_menu_items_inventory_availability_state_check CHECK (((inventory_availability_state)::text = ANY ((ARRAY['available'::character varying, 'limited'::character varying, 'unavailable'::character varying])::text[]))),
    CONSTRAINT food_menu_items_price_cents_check CHECK ((price_cents >= 0)),
    CONSTRAINT food_menu_items_publication_status_check CHECK (((publication_status)::text = ANY ((ARRAY['draft'::character varying, 'published'::character varying])::text[]))),
    CONSTRAINT food_menu_items_tax_rate_bps_valid CHECK (((tax_rate_bps IS NULL) OR ((tax_rate_bps >= 0) AND (tax_rate_bps <= 10000))))
);


ALTER TABLE public.food_menu_items OWNER TO baseline_fixture_owner;

--
-- Name: food_menu_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_menu_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_menu_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_menu_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_menu_items_id_seq OWNED BY public.food_menu_items.id;


--
-- Name: food_modifier_groups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_modifier_groups (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    menu_item_id bigint NOT NULL,
    name character varying(120) NOT NULL,
    min_select integer DEFAULT 0 NOT NULL,
    max_select integer DEFAULT 1 NOT NULL,
    is_required boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT food_modifier_groups_max_select_check CHECK ((max_select >= 0)),
    CONSTRAINT food_modifier_groups_min_select_check CHECK ((min_select >= 0))
);


ALTER TABLE public.food_modifier_groups OWNER TO baseline_fixture_owner;

--
-- Name: food_modifier_groups_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_modifier_groups_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_modifier_groups_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_modifier_groups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_modifier_groups_id_seq OWNED BY public.food_modifier_groups.id;


--
-- Name: food_modifiers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_modifiers (
    id bigint NOT NULL,
    modifier_group_id bigint NOT NULL,
    name character varying(120) NOT NULL,
    price_delta_cents integer DEFAULT 0 NOT NULL,
    is_available boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.food_modifiers OWNER TO baseline_fixture_owner;

--
-- Name: food_modifiers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_modifiers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_modifiers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_modifiers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_modifiers_id_seq OWNED BY public.food_modifiers.id;


--
-- Name: food_order_item_modifiers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_order_item_modifiers (
    id bigint NOT NULL,
    order_item_id bigint NOT NULL,
    modifier_id bigint,
    modifier_name character varying(120) NOT NULL,
    price_delta_cents integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.food_order_item_modifiers OWNER TO baseline_fixture_owner;

--
-- Name: food_order_item_modifiers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_order_item_modifiers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_order_item_modifiers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_order_item_modifiers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_order_item_modifiers_id_seq OWNED BY public.food_order_item_modifiers.id;


--
-- Name: food_order_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_order_items (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    menu_item_id bigint,
    item_name character varying(160) NOT NULL,
    quantity integer NOT NULL,
    unit_price_cents integer NOT NULL,
    modifier_total_cents integer DEFAULT 0 NOT NULL,
    line_total_cents integer NOT NULL,
    special_instructions text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    kitchen_status character varying(32) DEFAULT 'queued'::character varying NOT NULL,
    station_label character varying(80),
    bumped_at timestamp with time zone,
    kitchen_started_at timestamp with time zone,
    delayed_at timestamp with time zone,
    delay_reason text,
    target_prep_seconds integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    screen_revision bigint DEFAULT 1 NOT NULL,
    course_number integer DEFAULT 1 NOT NULL,
    seat_number integer,
    CONSTRAINT food_order_items_course_number_check CHECK (((course_number >= 1) AND (course_number <= 20))),
    CONSTRAINT food_order_items_kitchen_status_check CHECK (((kitchen_status)::text = ANY ((ARRAY['queued'::character varying, 'preparing'::character varying, 'ready'::character varying, 'held'::character varying, 'bumped'::character varying, 'delayed'::character varying, 'problem'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT food_order_items_line_total_cents_check CHECK ((line_total_cents >= 0)),
    CONSTRAINT food_order_items_modifier_total_cents_check CHECK ((modifier_total_cents >= 0)),
    CONSTRAINT food_order_items_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT food_order_items_seat_number_check CHECK (((seat_number IS NULL) OR ((seat_number >= 1) AND (seat_number <= 99)))),
    CONSTRAINT food_order_items_target_prep_seconds_check CHECK (((target_prep_seconds IS NULL) OR (target_prep_seconds >= 0))),
    CONSTRAINT food_order_items_unit_price_cents_check CHECK ((unit_price_cents >= 0))
);


ALTER TABLE public.food_order_items OWNER TO baseline_fixture_owner;

--
-- Name: food_order_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_order_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_order_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_order_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_order_items_id_seq OWNED BY public.food_order_items.id;


--
-- Name: food_order_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_order_quotes (
    id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    customer_id uuid,
    payment_mode character varying(40) NOT NULL,
    fulfillment_type character varying(24) NOT NULL,
    order_source character varying(24) NOT NULL,
    total_cents bigint NOT NULL,
    currency_code character varying(3) NOT NULL,
    request_fingerprint character varying(64) NOT NULL,
    snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    payment_intent_id character varying(255),
    consumed_order_id bigint,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT food_order_quotes_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'payment_started'::character varying, 'consumed'::character varying, 'expired'::character varying])::text[]))),
    CONSTRAINT food_order_quotes_total_cents_check CHECK ((total_cents >= 0))
);


ALTER TABLE public.food_order_quotes OWNER TO baseline_fixture_owner;

--
-- Name: food_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_orders (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    business_id bigint NOT NULL,
    customer_id uuid,
    guest_name character varying(140),
    guest_phone character varying(40),
    guest_email character varying(255),
    order_source character varying(24) DEFAULT 'mobile'::character varying NOT NULL,
    fulfillment_type character varying(24) DEFAULT 'pickup'::character varying NOT NULL,
    status character varying(24) DEFAULT 'received'::character varying NOT NULL,
    payment_status character varying(24) DEFAULT 'unpaid'::character varying NOT NULL,
    subtotal_cents integer DEFAULT 0 NOT NULL,
    tax_cents integer DEFAULT 0 NOT NULL,
    tip_cents integer DEFAULT 0 NOT NULL,
    discount_cents integer DEFAULT 0 NOT NULL,
    total_cents integer DEFAULT 0 NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    table_label character varying(80),
    queue_number integer NOT NULL,
    promised_at timestamp with time zone,
    stripe_payment_intent_id character varying(255),
    notes text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone,
    ready_at timestamp with time zone,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    pos_ticket_state character varying(24) DEFAULT 'open'::character varying NOT NULL,
    pos_parent_order_id bigint,
    pos_hold_reason text,
    voided_at timestamp with time zone,
    refunded_at timestamp with time zone,
    service_fee_cents integer DEFAULT 0 NOT NULL,
    delivery_fee_cents integer DEFAULT 0 NOT NULL,
    tax_rate_bps integer DEFAULT 0 NOT NULL,
    service_fee_bps integer DEFAULT 0 NOT NULL,
    kitchen_stage character varying(32) DEFAULT 'new'::character varying NOT NULL,
    kitchen_acknowledged_at timestamp with time zone,
    preparation_started_at timestamp with time zone,
    quality_check_at timestamp with time zone,
    handed_off_at timestamp with time zone,
    handed_off_by uuid,
    kitchen_notes text,
    pickup_contact_name character varying(120),
    pickup_contact_phone character varying(40),
    scheduled_for timestamp with time zone,
    screen_revision bigint DEFAULT 1 NOT NULL,
    location_id bigint NOT NULL,
    client_order_id text,
    acting_staff_user_id uuid,
    tax_exempt boolean DEFAULT false NOT NULL,
    tax_exempt_reason character varying(160),
    tax_rule_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    kitchen_ticket_fired_at timestamp with time zone,
    table_id bigint,
    covers integer,
    pickup_code character varying(6),
    pickup_code_verified_at timestamp with time zone,
    kitchen_owner_user_id uuid,
    pack_checklist jsonb,
    cancel_follow_up_status character varying(12),
    cancel_follow_up_note text,
    cancel_follow_up_by uuid,
    cancel_follow_up_at timestamp with time zone,
    unclaimed_alerted_at timestamp with time zone,
    late_alerted_at timestamp with time zone,
    platform_fee_cents bigint,
    bonus_paid_minor bigint,
    bonus_spend_reference character varying(200),
    CONSTRAINT food_orders_bonus_paid_minor_check CHECK (((bonus_paid_minor IS NULL) OR (bonus_paid_minor >= 0))),
    CONSTRAINT food_orders_covers_check CHECK (((covers IS NULL) OR ((covers > 0) AND (covers <= 1000)))),
    CONSTRAINT food_orders_delivery_fee_cents_check CHECK ((delivery_fee_cents >= 0)),
    CONSTRAINT food_orders_discount_cents_check CHECK ((discount_cents >= 0)),
    CONSTRAINT food_orders_fulfillment_type_check CHECK (((fulfillment_type)::text = ANY ((ARRAY['pickup'::character varying, 'dine_in'::character varying, 'delivery'::character varying, 'kiosk'::character varying])::text[]))),
    CONSTRAINT food_orders_kitchen_stage_check CHECK (((kitchen_stage)::text = ANY ((ARRAY['new'::character varying, 'acknowledged'::character varying, 'preparing'::character varying, 'quality_check'::character varying, 'ready'::character varying, 'handed_off'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT food_orders_order_source_check CHECK (((order_source)::text = ANY ((ARRAY['mobile'::character varying, 'web'::character varying, 'kiosk'::character varying, 'counter'::character varying, 'tablet'::character varying])::text[]))),
    CONSTRAINT food_orders_payment_status_check CHECK (((payment_status)::text = ANY ((ARRAY['unpaid'::character varying, 'requires_payment'::character varying, 'paid'::character varying, 'failed'::character varying, 'refunded'::character varying, 'partially_refunded'::character varying])::text[]))),
    CONSTRAINT food_orders_platform_fee_cents_check CHECK (((platform_fee_cents IS NULL) OR (platform_fee_cents >= 0))),
    CONSTRAINT food_orders_pos_ticket_state_check CHECK (((pos_ticket_state)::text = ANY ((ARRAY['open'::character varying, 'held'::character varying, 'voided'::character varying, 'refunded'::character varying, 'closed'::character varying])::text[]))),
    CONSTRAINT food_orders_service_fee_bps_check CHECK (((service_fee_bps >= 0) AND (service_fee_bps <= 10000))),
    CONSTRAINT food_orders_service_fee_cents_check CHECK ((service_fee_cents >= 0)),
    CONSTRAINT food_orders_status_check CHECK (((status)::text = ANY ((ARRAY['received'::character varying, 'accepted'::character varying, 'preparing'::character varying, 'ready'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'refunded'::character varying])::text[]))),
    CONSTRAINT food_orders_subtotal_cents_check CHECK ((subtotal_cents >= 0)),
    CONSTRAINT food_orders_tax_cents_check CHECK ((tax_cents >= 0)),
    CONSTRAINT food_orders_tax_rate_bps_check CHECK (((tax_rate_bps >= 0) AND (tax_rate_bps <= 10000))),
    CONSTRAINT food_orders_tip_cents_check CHECK ((tip_cents >= 0)),
    CONSTRAINT food_orders_total_cents_check CHECK ((total_cents >= 0))
);


ALTER TABLE public.food_orders OWNER TO baseline_fixture_owner;

--
-- Name: food_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_orders_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_orders_id_seq OWNED BY public.food_orders.id;


--
-- Name: food_restaurant_customer_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_restaurant_customer_messages (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    business_id bigint,
    customer_user_id uuid NOT NULL,
    subject character varying(160) NOT NULL,
    message text NOT NULL,
    status character varying(24) DEFAULT 'open'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    conversation_id uuid,
    chat_message_id uuid,
    client_message_id uuid,
    CONSTRAINT food_restaurant_customer_messages_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'read'::character varying, 'replied'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.food_restaurant_customer_messages OWNER TO baseline_fixture_owner;

--
-- Name: food_restaurant_customer_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_restaurant_customer_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_restaurant_customer_messages_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_restaurant_customer_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_restaurant_customer_messages_id_seq OWNED BY public.food_restaurant_customer_messages.id;


--
-- Name: food_restaurant_promotions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_restaurant_promotions (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    code character varying(40) NOT NULL,
    title character varying(120) NOT NULL,
    description text,
    discount_percent numeric(5,2),
    discount_cents integer,
    min_subtotal_cents integer DEFAULT 0 NOT NULL,
    valid_from date,
    valid_until date,
    max_uses integer,
    use_count integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.food_restaurant_promotions OWNER TO baseline_fixture_owner;

--
-- Name: food_restaurant_promotions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_restaurant_promotions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_restaurant_promotions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_restaurant_promotions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_restaurant_promotions_id_seq OWNED BY public.food_restaurant_promotions.id;


--
-- Name: food_restaurant_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_restaurant_reports (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    business_id bigint,
    reporter_user_id uuid NOT NULL,
    reason character varying(40) NOT NULL,
    description text,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    support_ticket_id uuid,
    client_request_id uuid,
    CONSTRAINT food_restaurant_reports_reason_check CHECK (((reason)::text = ANY ((ARRAY['menu_inaccurate'::character varying, 'wrong_hours_location'::character varying, 'food_safety'::character varying, 'fraud'::character varying, 'inappropriate'::character varying, 'order_issue'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT food_restaurant_reports_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'reviewing'::character varying, 'resolved'::character varying, 'dismissed'::character varying])::text[])))
);


ALTER TABLE public.food_restaurant_reports OWNER TO baseline_fixture_owner;

--
-- Name: food_restaurant_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_restaurant_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_restaurant_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_restaurant_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_restaurant_reports_id_seq OWNED BY public.food_restaurant_reports.id;


--
-- Name: food_restaurants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_restaurants (
    id bigint NOT NULL,
    business_id bigint NOT NULL,
    owner_user_id uuid NOT NULL,
    slug character varying(140),
    display_name character varying(160) NOT NULL,
    cuisine_tags text[] DEFAULT ARRAY[]::text[] NOT NULL,
    description text,
    phone character varying(40),
    website character varying(255),
    cover_photo_url text,
    logo_url text,
    address_street character varying(255),
    address_city character varying(120),
    address_state character varying(120),
    address_zip character varying(40),
    address_country character(2) DEFAULT 'US'::bpchar NOT NULL,
    latitude double precision,
    longitude double precision,
    timezone character varying(80) DEFAULT 'UTC'::character varying NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    fulfillment_modes text[] DEFAULT ARRAY['pickup'::text, 'dine_in'::text, 'kiosk'::text] NOT NULL,
    accepts_online_orders boolean DEFAULT true NOT NULL,
    accepts_in_store_orders boolean DEFAULT true NOT NULL,
    kitchen_display_enabled boolean DEFAULT true NOT NULL,
    status character varying(24) DEFAULT 'draft'::character varying NOT NULL,
    prep_time_min integer DEFAULT 15 NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    brand_accent_hex character varying(7),
    operating_hours jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_verified boolean DEFAULT false NOT NULL,
    delivery_radius_meters integer,
    tax_rate_bps integer DEFAULT 0 NOT NULL,
    service_fee_bps integer DEFAULT 0 NOT NULL,
    online_order_pause_reason text,
    dietary_tags text[] DEFAULT '{}'::text[] NOT NULL,
    avg_rating numeric(3,2) DEFAULT 0 NOT NULL,
    rating_count integer DEFAULT 0 NOT NULL,
    price_level character varying(16) DEFAULT 'mid'::character varying NOT NULL,
    estimated_delivery_minutes integer,
    is_featured boolean DEFAULT false NOT NULL,
    featured_rank integer DEFAULT 1000 NOT NULL,
    discovery_status character varying(24) DEFAULT 'visible'::character varying NOT NULL,
    is_accepting_orders_now boolean DEFAULT true NOT NULL,
    temporarily_closed_until timestamp with time zone,
    minimum_order_cents integer DEFAULT 0 NOT NULL,
    delivery_fee_cents integer DEFAULT 0 NOT NULL,
    service_area_radius_meters integer,
    order_count integer DEFAULT 0 NOT NULL,
    last_ordered_at timestamp with time zone,
    last_reviewed_at timestamp with time zone,
    is_hidden_by_admin boolean DEFAULT false NOT NULL,
    hidden_reason text,
    hidden_at timestamp with time zone,
    hidden_by uuid,
    featured_until timestamp with time zone,
    screens_v2_enabled boolean DEFAULT false NOT NULL,
    brand_id bigint NOT NULL,
    credit_load_policy text DEFAULT 'manual'::text NOT NULL,
    CONSTRAINT food_restaurants_avg_rating_range CHECK (((avg_rating >= (0)::numeric) AND (avg_rating <= (5)::numeric))),
    CONSTRAINT food_restaurants_credit_load_policy_check CHECK ((credit_load_policy = ANY (ARRAY['manual'::text, 'card'::text, 'both'::text]))),
    CONSTRAINT food_restaurants_delivery_fee_nonnegative CHECK ((delivery_fee_cents >= 0)),
    CONSTRAINT food_restaurants_delivery_minutes_range CHECK (((estimated_delivery_minutes IS NULL) OR ((estimated_delivery_minutes >= 1) AND (estimated_delivery_minutes <= 240)))),
    CONSTRAINT food_restaurants_delivery_radius_meters_check CHECK (((delivery_radius_meters IS NULL) OR (delivery_radius_meters >= 0))),
    CONSTRAINT food_restaurants_delivery_radius_nonnegative CHECK (((delivery_radius_meters IS NULL) OR (delivery_radius_meters >= 0))),
    CONSTRAINT food_restaurants_discovery_status_allowed CHECK (((discovery_status)::text = ANY ((ARRAY['visible'::character varying, 'hidden'::character varying, 'waitlist'::character varying, 'internal_only'::character varying])::text[]))),
    CONSTRAINT food_restaurants_featured_rank_nonnegative CHECK ((featured_rank >= 0)),
    CONSTRAINT food_restaurants_minimum_order_nonnegative CHECK ((minimum_order_cents >= 0)),
    CONSTRAINT food_restaurants_order_count_nonnegative CHECK ((order_count >= 0)),
    CONSTRAINT food_restaurants_prep_time_min_check CHECK ((prep_time_min >= 0)),
    CONSTRAINT food_restaurants_price_level_allowed CHECK (((price_level)::text = ANY ((ARRAY['cheap'::character varying, 'mid'::character varying, 'expensive'::character varying])::text[]))),
    CONSTRAINT food_restaurants_rating_count_nonnegative CHECK ((rating_count >= 0)),
    CONSTRAINT food_restaurants_service_area_radius_range CHECK (((service_area_radius_meters IS NULL) OR ((service_area_radius_meters >= 0) AND (service_area_radius_meters <= 200000)))),
    CONSTRAINT food_restaurants_service_fee_bps_check CHECK ((service_fee_bps >= 0)),
    CONSTRAINT food_restaurants_service_fee_bps_nonnegative CHECK ((service_fee_bps >= 0)),
    CONSTRAINT food_restaurants_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'active'::character varying, 'paused'::character varying, 'suspended'::character varying])::text[]))),
    CONSTRAINT food_restaurants_tax_rate_bps_check CHECK ((tax_rate_bps >= 0)),
    CONSTRAINT food_restaurants_tax_rate_bps_nonnegative CHECK ((tax_rate_bps >= 0))
);


ALTER TABLE public.food_restaurants OWNER TO baseline_fixture_owner;

--
-- Name: food_restaurants_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_restaurants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_restaurants_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_restaurants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_restaurants_id_seq OWNED BY public.food_restaurants.id;


--
-- Name: food_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_reviews (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    order_id bigint NOT NULL,
    customer_id uuid,
    rating smallint NOT NULL,
    body text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    response text,
    responded_at timestamp with time zone,
    is_hidden boolean DEFAULT false NOT NULL,
    report_count integer DEFAULT 0 NOT NULL,
    moderation_reason character varying(255),
    CONSTRAINT food_reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.food_reviews OWNER TO baseline_fixture_owner;

--
-- Name: food_reviews_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.food_reviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.food_reviews_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: food_reviews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.food_reviews_id_seq OWNED BY public.food_reviews.id;


--
-- Name: food_wallet_load_proofs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_wallet_load_proofs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    restaurant_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    storage_key text NOT NULL,
    mime_type character varying(80) NOT NULL,
    size_bytes integer NOT NULL,
    file_name character varying(200),
    sha256 character(64) NOT NULL,
    request_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    encrypted_storage_key text,
    encrypted_payload_format text,
    encrypted_at timestamp with time zone,
    CONSTRAINT food_wallet_load_proof_shadow_check CHECK ((((encrypted_storage_key IS NULL) AND (encrypted_payload_format IS NULL) AND (encrypted_at IS NULL)) OR ((encrypted_storage_key IS NOT NULL) AND (encrypted_payload_format IS NOT NULL) AND (encrypted_storage_key ~ '^private/encrypted-food-wallet-load-proofs/[a-f0-9]{64}\.enc$'::text) AND (encrypted_payload_format = 'food-wallet-load-proof-v2'::text) AND (encrypted_at IS NOT NULL)))),
    CONSTRAINT food_wallet_load_proofs_size_bytes_check CHECK ((size_bytes > 0))
);


ALTER TABLE public.food_wallet_load_proofs OWNER TO baseline_fixture_owner;

--
-- Name: food_wallet_payment_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.food_wallet_payment_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token_hash character varying(96) NOT NULL,
    restaurant_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    wallet_account_id bigint,
    food_order_id bigint,
    amount_cents bigint,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    redeemed_at timestamp with time zone,
    redeemed_by_user_id uuid,
    redeemed_pos_order_id bigint,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    wallet_hold_id uuid,
    CONSTRAINT food_wallet_payment_sessions_amount_cents_check CHECK (((amount_cents IS NULL) OR (amount_cents > 0))),
    CONSTRAINT food_wallet_payment_sessions_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'redeemed'::character varying, 'cancelled'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.food_wallet_payment_sessions OWNER TO baseline_fixture_owner;

--
-- Name: franchise_access_removals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_access_removals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    user_id uuid,
    membership_kind character varying(20) NOT NULL,
    reason text NOT NULL,
    removed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_access_removals_membership_kind_check CHECK (((membership_kind)::text = ANY ((ARRAY['invitee'::character varying, 'helper'::character varying, 'manager'::character varying])::text[])))
);


ALTER TABLE public.franchise_access_removals OWNER TO baseline_fixture_owner;

--
-- Name: franchise_action_evidence; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_action_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    ticket_id uuid NOT NULL,
    action_id uuid NOT NULL,
    storage_key text NOT NULL,
    file_name character varying(255),
    content_type character varying(100),
    file_size_bytes integer,
    note text,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_action_evidence OWNER TO baseline_fixture_owner;

--
-- Name: franchise_activity_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_activity_log (
    id bigint NOT NULL,
    application_id uuid NOT NULL,
    actor_id uuid,
    event_type character varying(80) NOT NULL,
    event_summary text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_activity_log OWNER TO baseline_fixture_owner;

--
-- Name: franchise_activity_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.franchise_activity_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.franchise_activity_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: franchise_activity_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.franchise_activity_log_id_seq OWNED BY public.franchise_activity_log.id;


--
-- Name: franchise_agreements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_agreements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    agreement_version character varying(80),
    document_url text,
    initial_fee_cents integer,
    royalty_bps integer,
    marketing_fee_bps integer,
    territory_exclusive boolean DEFAULT false NOT NULL,
    term_years integer,
    signed_by_name character varying(255),
    signed_by_email character varying(255),
    signed_at timestamp with time zone,
    countersigned_by uuid,
    countersigned_at timestamp with time zone,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    initial_fee_collected_cents integer DEFAULT 0 NOT NULL,
    initial_fee_collected_at timestamp with time zone,
    initial_fee_collection_reference text,
    initial_fee_waived boolean DEFAULT false NOT NULL,
    initial_fee_waived_reason text,
    initial_fee_waived_by uuid,
    initial_fee_waived_at timestamp with time zone,
    marketing_fee_accrued_cents integer DEFAULT 0 NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL
);


ALTER TABLE public.franchise_agreements OWNER TO baseline_fixture_owner;

--
-- Name: franchise_announcement_reads; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_announcement_reads (
    announcement_id uuid NOT NULL,
    user_id uuid NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_announcement_reads OWNER TO baseline_fixture_owner;

--
-- Name: franchise_announcements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_announcements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    expires_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_announcements OWNER TO baseline_fixture_owner;

--
-- Name: franchise_application_checklist_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_application_checklist_items (
    id bigint NOT NULL,
    application_id uuid NOT NULL,
    code character varying(80) NOT NULL,
    label character varying(255) NOT NULL,
    owner_role character varying(80),
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    notes text,
    due_at timestamp with time zone,
    completed_at timestamp with time zone,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_application_checklist_items_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'blocked'::character varying, 'waived'::character varying])::text[])))
);


ALTER TABLE public.franchise_application_checklist_items OWNER TO baseline_fixture_owner;

--
-- Name: franchise_application_checklist_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.franchise_application_checklist_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.franchise_application_checklist_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: franchise_application_checklist_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.franchise_application_checklist_items_id_seq OWNED BY public.franchise_application_checklist_items.id;


--
-- Name: franchise_application_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_application_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    category character varying(20) NOT NULL,
    file_name character varying(255) NOT NULL,
    storage_key text NOT NULL,
    mime_type character varying(120),
    file_size_bytes integer,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    review_reason text,
    uploaded_by uuid,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    encrypted_storage_key text,
    encrypted_payload_format text,
    encrypted_at timestamp with time zone,
    CONSTRAINT franchise_application_document_shadow_check CHECK ((((encrypted_storage_key IS NULL) AND (encrypted_payload_format IS NULL) AND (encrypted_at IS NULL)) OR ((encrypted_storage_key IS NOT NULL) AND (encrypted_payload_format IS NOT NULL) AND (encrypted_storage_key ~ '^private/encrypted-franchise-application-documents/[a-f0-9]{64}\.enc$'::text) AND (encrypted_payload_format = 'franchise-application-document-v2'::text) AND (encrypted_at IS NOT NULL)))),
    CONSTRAINT franchise_application_documents_category_check CHECK (((category)::text = ANY ((ARRAY['identity'::character varying, 'entity'::character varying, 'financials'::character varying, 'territory_plan'::character varying])::text[]))),
    CONSTRAINT franchise_application_documents_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.franchise_application_documents OWNER TO baseline_fixture_owner;

--
-- Name: franchise_application_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_application_notes (
    id bigint NOT NULL,
    application_id uuid NOT NULL,
    admin_id uuid,
    visibility character varying(20) DEFAULT 'internal'::character varying NOT NULL,
    note_text text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_application_notes_visibility_check CHECK (((visibility)::text = ANY ((ARRAY['internal'::character varying, 'shared'::character varying])::text[])))
);


ALTER TABLE public.franchise_application_notes OWNER TO baseline_fixture_owner;

--
-- Name: franchise_application_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.franchise_application_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.franchise_application_notes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: franchise_application_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.franchise_application_notes_id_seq OWNED BY public.franchise_application_notes.id;


--
-- Name: franchise_applications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    program_id bigint NOT NULL,
    applicant_user_id uuid,
    owner_user_id uuid,
    linked_consulting_request_id uuid,
    linked_business_id integer,
    first_name character varying(120) NOT NULL,
    last_name character varying(120) NOT NULL,
    email character varying(255) NOT NULL,
    phone character varying(40),
    lead_source character varying(100),
    current_company_name character varying(255),
    desired_brand_name character varying(255),
    desired_country character varying(2) NOT NULL,
    desired_region character varying(120),
    desired_city character varying(120),
    territory_summary text,
    business_background text,
    operations_background text,
    local_market_overview text,
    available_capital_cents bigint,
    liquid_capital_cents bigint,
    preferred_store_count integer DEFAULT 1 NOT NULL,
    timeline_window character varying(80),
    status character varying(40) DEFAULT 'inquiry'::character varying NOT NULL,
    agreement_status character varying(30) DEFAULT 'draft'::character varying NOT NULL,
    training_status character varying(30) DEFAULT 'not_started'::character varying NOT NULL,
    launch_readiness_status character varying(30) DEFAULT 'not_ready'::character varying NOT NULL,
    market_assessment text,
    hq_recommendation text,
    risk_notes text,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    approved_at timestamp with time zone,
    launched_at timestamp with time zone,
    last_contacted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    acceptance_status character varying(20) DEFAULT 'not_offered'::character varying NOT NULL,
    acceptance_reason text,
    acceptance_decided_at timestamp with time zone,
    acceptance_decided_by uuid,
    launch_requested_by uuid,
    launch_requested_at timestamp with time zone,
    launch_approved_by uuid,
    launch_approved_at timestamp with time zone,
    capital_currency character(3),
    CONSTRAINT franchise_applications_acceptance_status_check CHECK (((acceptance_status)::text = ANY ((ARRAY['not_offered'::character varying, 'offered'::character varying, 'accepted'::character varying, 'declined'::character varying])::text[]))),
    CONSTRAINT franchise_applications_agreement_status_check CHECK (((agreement_status)::text = ANY ((ARRAY['draft'::character varying, 'sent'::character varying, 'signed'::character varying, 'waived'::character varying])::text[]))),
    CONSTRAINT franchise_applications_capital_currency_check CHECK (((capital_currency IS NULL) OR (capital_currency ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT franchise_applications_launch_readiness_status_check CHECK (((launch_readiness_status)::text = ANY ((ARRAY['not_ready'::character varying, 'planning'::character varying, 'ready'::character varying, 'launched'::character varying])::text[]))),
    CONSTRAINT franchise_applications_status_check CHECK (((status)::text = ANY ((ARRAY['inquiry'::character varying, 'screening'::character varying, 'application_review'::character varying, 'diligence'::character varying, 'agreement_pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'archived'::character varying, 'launched'::character varying])::text[]))),
    CONSTRAINT franchise_applications_training_status_check CHECK (((training_status)::text = ANY ((ARRAY['not_started'::character varying, 'scheduled'::character varying, 'in_progress'::character varying, 'completed'::character varying])::text[])))
);


ALTER TABLE public.franchise_applications OWNER TO baseline_fixture_owner;

--
-- Name: franchise_brand_assets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_brand_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid,
    name text NOT NULL,
    description text,
    storage_key text NOT NULL,
    file_name text NOT NULL,
    content_type text,
    file_size_bytes integer,
    uploaded_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_brand_assets OWNER TO baseline_fixture_owner;

--
-- Name: franchise_candidate_locations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_candidate_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    proposed_name text NOT NULL,
    city text,
    region text,
    country character(2),
    status character varying(20) DEFAULT 'scouting'::character varying NOT NULL,
    notes text,
    proposed_by uuid,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    promoted_location_id uuid,
    CONSTRAINT franchise_candidate_locations_status_check CHECK (((status)::text = ANY ((ARRAY['scouting'::character varying, 'shortlisted'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.franchise_candidate_locations OWNER TO baseline_fixture_owner;

--
-- Name: franchise_capacity_targets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_capacity_targets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    area_id uuid NOT NULL,
    target_locations integer NOT NULL,
    set_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_capacity_targets_target_locations_check CHECK (((target_locations > 0) AND (target_locations <= 1000)))
);


ALTER TABLE public.franchise_capacity_targets OWNER TO baseline_fixture_owner;

--
-- Name: franchise_contact_directory; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_contact_directory (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    contact_user_id uuid,
    name text,
    email text,
    phone character varying(50),
    role character varying(100),
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_contact_directory_check CHECK (((contact_user_id IS NOT NULL) OR ((name IS NOT NULL) AND (email IS NOT NULL))))
);


ALTER TABLE public.franchise_contact_directory OWNER TO baseline_fixture_owner;

--
-- Name: franchise_corrective_actions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_corrective_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    ticket_id uuid NOT NULL,
    remediation_id uuid,
    title text NOT NULL,
    description text,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    review_reason text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    resolved_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_corrective_actions_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'in_progress'::character varying, 'resolved'::character varying, 'verified'::character varying])::text[])))
);


ALTER TABLE public.franchise_corrective_actions OWNER TO baseline_fixture_owner;

--
-- Name: franchise_expansion_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_expansion_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    location_id uuid,
    author_user_id uuid,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_expansion_notes OWNER TO baseline_fixture_owner;

--
-- Name: franchise_followup_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_followup_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    author_role character varying(20) NOT NULL,
    author_id uuid,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_followup_messages_author_role_check CHECK (((author_role)::text = ANY ((ARRAY['applicant'::character varying, 'admin'::character varying])::text[])))
);


ALTER TABLE public.franchise_followup_messages OWNER TO baseline_fixture_owner;

--
-- Name: franchise_handoff_transfers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_handoff_transfers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    handoff_id uuid NOT NULL,
    application_id uuid NOT NULL,
    kind character varying(30) NOT NULL,
    ticket_id uuid,
    remediation_id uuid,
    action_id uuid,
    from_user_id uuid,
    to_user_id uuid,
    due_date date,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_handoff_transfers_kind_check CHECK (((kind)::text = ANY ((ARRAY['remediation'::character varying, 'corrective_action'::character varying, 'escalation'::character varying])::text[])))
);


ALTER TABLE public.franchise_handoff_transfers OWNER TO baseline_fixture_owner;

--
-- Name: franchise_handoffs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_handoffs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    outgoing_operator_id uuid NOT NULL,
    incoming_operator_id uuid NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    reason text,
    checklist_snapshot jsonb,
    records_snapshot jsonb,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    completed_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    incoming_accepted_at timestamp with time zone,
    incoming_accepted_by uuid,
    CONSTRAINT franchise_handoffs_check CHECK ((outgoing_operator_id <> incoming_operator_id)),
    CONSTRAINT franchise_handoffs_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.franchise_handoffs OWNER TO baseline_fixture_owner;

--
-- Name: franchise_interview_slots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_interview_slots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    proposed_by uuid,
    interviewer_name character varying(255),
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    note text,
    status character varying(20) DEFAULT 'proposed'::character varying NOT NULL,
    booked_by uuid,
    booked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_interview_slots_status_check CHECK (((status)::text = ANY ((ARRAY['proposed'::character varying, 'booked'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.franchise_interview_slots OWNER TO baseline_fixture_owner;

--
-- Name: franchise_launch_plan_steps; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_launch_plan_steps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    code character varying(80),
    title text NOT NULL,
    description text,
    due_date date,
    owner_role character varying(80) DEFAULT 'operator'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    milestone_id uuid,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_launch_plan_steps_owner_role_check CHECK (((owner_role)::text = ANY ((ARRAY['operator'::character varying, 'hq'::character varying, 'shared'::character varying])::text[]))),
    CONSTRAINT franchise_launch_plan_steps_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'blocked'::character varying])::text[])))
);


ALTER TABLE public.franchise_launch_plan_steps OWNER TO baseline_fixture_owner;

--
-- Name: franchise_location_agreements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_location_agreements (
    id bigint NOT NULL,
    location_id bigint NOT NULL,
    agreement_id uuid NOT NULL,
    source character varying(16) DEFAULT 'manual'::character varying NOT NULL,
    ambiguous boolean DEFAULT false NOT NULL,
    ambiguous_candidate_count integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_location_agreements_source_check CHECK (((source)::text = ANY ((ARRAY['backfill'::character varying, 'manual'::character varying])::text[])))
);


ALTER TABLE public.franchise_location_agreements OWNER TO baseline_fixture_owner;

--
-- Name: franchise_location_agreements_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.franchise_location_agreements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.franchise_location_agreements_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: franchise_location_agreements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.franchise_location_agreements_id_seq OWNED BY public.franchise_location_agreements.id;


--
-- Name: franchise_location_managers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_location_managers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    location_id uuid NOT NULL,
    manager_user_id uuid NOT NULL,
    assigned_by uuid,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_location_managers OWNER TO baseline_fixture_owner;

--
-- Name: franchise_location_milestones; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_location_milestones (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    location_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    due_date date,
    owner_role character varying(80) DEFAULT 'operator'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    completed_by uuid,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_location_milestones_owner_role_check CHECK (((owner_role)::text = ANY ((ARRAY['operator'::character varying, 'hq'::character varying, 'shared'::character varying])::text[]))),
    CONSTRAINT franchise_location_milestones_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'blocked'::character varying])::text[])))
);


ALTER TABLE public.franchise_location_milestones OWNER TO baseline_fixture_owner;

--
-- Name: franchise_location_services; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_location_services (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    location_id uuid NOT NULL,
    application_id uuid NOT NULL,
    service_id integer,
    service_name text NOT NULL,
    available boolean DEFAULT true NOT NULL,
    reason text,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_location_services OWNER TO baseline_fixture_owner;

--
-- Name: franchise_locations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    name text NOT NULL,
    city text,
    region text,
    country character(2),
    status character varying(20) DEFAULT 'planned'::character varying NOT NULL,
    launched_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    candidate_location_id uuid,
    CONSTRAINT franchise_locations_status_check CHECK (((status)::text = ANY ((ARRAY['planned'::character varying, 'launched'::character varying])::text[])))
);


ALTER TABLE public.franchise_locations OWNER TO baseline_fixture_owner;

--
-- Name: franchise_marketing_fee_accruals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_marketing_fee_accruals (
    id bigint NOT NULL,
    agreement_id uuid NOT NULL,
    source_type text NOT NULL,
    source_id text NOT NULL,
    marketing_cents integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_marketing_fee_accruals_marketing_cents_check CHECK ((marketing_cents > 0))
);


ALTER TABLE public.franchise_marketing_fee_accruals OWNER TO baseline_fixture_owner;

--
-- Name: franchise_marketing_fee_accruals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.franchise_marketing_fee_accruals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.franchise_marketing_fee_accruals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: franchise_marketing_fee_accruals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.franchise_marketing_fee_accruals_id_seq OWNED BY public.franchise_marketing_fee_accruals.id;


--
-- Name: franchise_opening_confirmations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_opening_confirmations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    location_id uuid NOT NULL,
    confirmed_by uuid,
    opened_date date NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_opening_confirmations OWNER TO baseline_fixture_owner;

--
-- Name: franchise_opening_team_members; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_opening_team_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    location_id uuid,
    helper_user_id uuid NOT NULL,
    role character varying(20) DEFAULT 'member'::character varying NOT NULL,
    assigned_by uuid,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_opening_team_members_role_check CHECK (((role)::text = ANY ((ARRAY['lead'::character varying, 'member'::character varying])::text[])))
);


ALTER TABLE public.franchise_opening_team_members OWNER TO baseline_fixture_owner;

--
-- Name: franchise_ops_appointment_slots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_ops_appointment_slots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    title character varying(255),
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    note text,
    status character varying(20) DEFAULT 'proposed'::character varying NOT NULL,
    created_by uuid,
    booked_by uuid,
    booked_at timestamp with time zone,
    confirmed_by uuid,
    confirmed_at timestamp with time zone,
    completed_by uuid,
    completed_at timestamp with time zone,
    cancelled_by uuid,
    cancelled_at timestamp with time zone,
    cancel_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_ops_appointment_slots_status_check CHECK (((status)::text = ANY ((ARRAY['proposed'::character varying, 'booked'::character varying, 'confirmed'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.franchise_ops_appointment_slots OWNER TO baseline_fixture_owner;

--
-- Name: franchise_programs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_programs (
    id bigint NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    default_currency character varying(10) DEFAULT 'USD'::character varying NOT NULL,
    initial_fee_cents integer DEFAULT 0 NOT NULL,
    royalty_bps integer DEFAULT 0 NOT NULL,
    marketing_fee_bps integer DEFAULT 0 NOT NULL,
    term_years integer DEFAULT 5 NOT NULL,
    renewal_term_years integer DEFAULT 5 NOT NULL,
    territory_policy text,
    training_summary text,
    support_summary text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_programs OWNER TO baseline_fixture_owner;

--
-- Name: franchise_programs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.franchise_programs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.franchise_programs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: franchise_programs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.franchise_programs_id_seq OWNED BY public.franchise_programs.id;


--
-- Name: franchise_readiness_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_readiness_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    reviewer_id uuid,
    outcome character varying(20) NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_readiness_reviews_outcome_check CHECK (((outcome)::text = ANY ((ARRAY['passed'::character varying, 'changes_requested'::character varying])::text[])))
);


ALTER TABLE public.franchise_readiness_reviews OWNER TO baseline_fixture_owner;

--
-- Name: franchise_remediations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_remediations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    ticket_id uuid NOT NULL,
    owner_user_id uuid NOT NULL,
    due_date date NOT NULL,
    assigned_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_remediations OWNER TO baseline_fixture_owner;

--
-- Name: franchise_responsibility_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_responsibility_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    code character varying(80) NOT NULL,
    label text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    acknowledged_by uuid,
    acknowledged_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_responsibility_items_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'acknowledged'::character varying])::text[])))
);


ALTER TABLE public.franchise_responsibility_items OWNER TO baseline_fixture_owner;

--
-- Name: franchise_royalty_failures; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_royalty_failures (
    id bigint NOT NULL,
    source_type text NOT NULL,
    source_id text NOT NULL,
    agreement_id uuid,
    amount_cents integer NOT NULL,
    location_id bigint,
    city text,
    region text,
    description text,
    error text,
    attempts integer DEFAULT 0 NOT NULL,
    next_retry_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    parked_at timestamp with time zone,
    country character varying(2),
    CONSTRAINT franchise_royalty_failures_amount_cents_check CHECK ((amount_cents > 0))
);


ALTER TABLE public.franchise_royalty_failures OWNER TO baseline_fixture_owner;

--
-- Name: franchise_royalty_failures_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.franchise_royalty_failures_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.franchise_royalty_failures_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: franchise_royalty_failures_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.franchise_royalty_failures_id_seq OWNED BY public.franchise_royalty_failures.id;


--
-- Name: franchise_standard_acknowledgments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_standard_acknowledgments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    standard_id uuid NOT NULL,
    user_id uuid NOT NULL,
    version integer NOT NULL,
    signature_storage_key text NOT NULL,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    signature_encrypted_storage_key text,
    signature_encrypted_payload_format text,
    signature_encrypted_at timestamp with time zone,
    signature_size_bytes integer,
    CONSTRAINT franchise_standard_acknowledgments_version_check CHECK ((version >= 1)),
    CONSTRAINT franchise_standard_signature_shadow_check CHECK ((((signature_encrypted_storage_key IS NULL) AND (signature_encrypted_payload_format IS NULL) AND (signature_encrypted_at IS NULL) AND (signature_size_bytes IS NULL)) OR ((signature_storage_key IS NOT NULL) AND (signature_encrypted_storage_key IS NOT NULL) AND (signature_encrypted_payload_format IS NOT NULL) AND (signature_encrypted_at IS NOT NULL) AND (signature_size_bytes IS NOT NULL) AND (signature_encrypted_storage_key ~ '^private/encrypted-franchise-standard-signatures/[a-f0-9]{64}[.]enc$'::text) AND (signature_encrypted_payload_format = 'franchise-standard-signature-v2'::text) AND ((signature_size_bytes >= 8) AND (signature_size_bytes <= 2097152)))))
);


ALTER TABLE public.franchise_standard_acknowledgments OWNER TO baseline_fixture_owner;

--
-- Name: franchise_standard_reminders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_standard_reminders (
    standard_id uuid NOT NULL,
    user_id uuid NOT NULL,
    version integer NOT NULL,
    reminded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_standard_reminders_version_check CHECK ((version >= 1))
);


ALTER TABLE public.franchise_standard_reminders OWNER TO baseline_fixture_owner;

--
-- Name: franchise_standards; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_standards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid,
    guide_id text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    curated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_standards_version_check CHECK ((version >= 1))
);


ALTER TABLE public.franchise_standards OWNER TO baseline_fixture_owner;

--
-- Name: franchise_territory_areas; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_territory_areas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    country character varying(2) NOT NULL,
    region character varying(120),
    city character varying(120),
    area_type character varying(20) DEFAULT 'included'::character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_territory_areas_area_type_check CHECK (((area_type)::text = ANY ((ARRAY['included'::character varying, 'excluded'::character varying])::text[])))
);


ALTER TABLE public.franchise_territory_areas OWNER TO baseline_fixture_owner;

--
-- Name: franchise_territory_invitations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_territory_invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    email text NOT NULL,
    role character varying(20) DEFAULT 'member'::character varying NOT NULL,
    status character varying(20) DEFAULT 'invited'::character varying NOT NULL,
    invite_token text NOT NULL,
    invited_by uuid,
    expires_at timestamp with time zone,
    responded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_territory_invitations_role_check CHECK (((role)::text = ANY ((ARRAY['member'::character varying, 'manager'::character varying])::text[]))),
    CONSTRAINT franchise_territory_invitations_status_check CHECK (((status)::text = ANY ((ARRAY['invited'::character varying, 'accepted'::character varying, 'declined'::character varying, 'cancelled'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.franchise_territory_invitations OWNER TO baseline_fixture_owner;

--
-- Name: franchise_ticket_escalations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_ticket_escalations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    ticket_id uuid NOT NULL,
    escalated_by uuid,
    reason text NOT NULL,
    priority_before character varying(20) NOT NULL,
    priority_after character varying(20) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.franchise_ticket_escalations OWNER TO baseline_fixture_owner;

--
-- Name: franchise_training_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_training_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    location_id uuid,
    assignee_user_id uuid NOT NULL,
    module_id bigint,
    module_title text NOT NULL,
    category text,
    due_date date,
    status character varying(20) DEFAULT 'assigned'::character varying NOT NULL,
    assigned_by uuid,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_training_assignments_status_check CHECK (((status)::text = ANY ((ARRAY['assigned'::character varying, 'in_progress'::character varying, 'completed'::character varying])::text[])))
);


ALTER TABLE public.franchise_training_assignments OWNER TO baseline_fixture_owner;

--
-- Name: franchise_training_escalations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.franchise_training_escalations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    assignment_id uuid,
    member_user_id uuid,
    module_title character varying(255),
    location_id uuid,
    reason text NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    escalated_by uuid,
    resolved_by uuid,
    resolution text,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT franchise_training_escalations_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'in_progress'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.franchise_training_escalations OWNER TO baseline_fixture_owner;

--
-- Name: fraud_cases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.fraud_cases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subject_type text NOT NULL,
    subject_id text NOT NULL,
    category text NOT NULL,
    severity text DEFAULT 'medium'::text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    owner_admin_id uuid,
    source text NOT NULL,
    source_ref text,
    summary text NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT fraud_cases_category_check CHECK ((category = ANY (ARRAY['affiliate_fraud'::text, 'collusion'::text, 'account_takeover'::text, 'chargeback'::text, 'abuse_report'::text, 'other'::text]))),
    CONSTRAINT fraud_cases_severity_check CHECK ((severity = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'critical'::text]))),
    CONSTRAINT fraud_cases_source_check CHECK ((source = ANY (ARRAY['auto_rule'::text, 'user_report'::text, 'stripe_webhook'::text, 'manual'::text]))),
    CONSTRAINT fraud_cases_status_check CHECK ((status = ANY (ARRAY['open'::text, 'investigating'::text, 'resolved'::text, 'dismissed'::text]))),
    CONSTRAINT fraud_cases_subject_type_check CHECK ((subject_type = ANY (ARRAY['user'::text, 'business'::text, 'restaurant'::text])))
);


ALTER TABLE public.fraud_cases OWNER TO baseline_fixture_owner;

--
-- Name: frequently_bought_together; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.frequently_bought_together (
    id integer NOT NULL,
    product_id uuid NOT NULL,
    related_product_id uuid NOT NULL,
    frequency integer DEFAULT 1,
    co_purchase_count integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT frequently_bought_together_check CHECK ((product_id <> related_product_id))
);


ALTER TABLE public.frequently_bought_together OWNER TO baseline_fixture_owner;

--
-- Name: frequently_bought_together_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.frequently_bought_together_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.frequently_bought_together_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: frequently_bought_together_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.frequently_bought_together_id_seq OWNED BY public.frequently_bought_together.id;


--
-- Name: geo_admin1_names; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.geo_admin1_names (
    country character(2) NOT NULL,
    admin1_code text NOT NULL,
    name text NOT NULL,
    ascii_name text,
    source_version text NOT NULL
);


ALTER TABLE public.geo_admin1_names OWNER TO baseline_fixture_owner;

--
-- Name: geo_postal_centroids; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.geo_postal_centroids (
    id integer NOT NULL,
    country character(2) NOT NULL,
    postal_code text NOT NULL,
    place_name text NOT NULL,
    admin1 text,
    admin2 text,
    lat double precision NOT NULL,
    lng double precision NOT NULL,
    geog public.geography(Point,4326) NOT NULL,
    h3_r5 text NOT NULL,
    h3_r7 text NOT NULL,
    source text DEFAULT 'GeoNames CC BY 4.0'::text NOT NULL,
    source_version text NOT NULL,
    CONSTRAINT geo_postal_centroids_lat_check CHECK (((lat >= ('-90'::integer)::double precision) AND (lat <= (90)::double precision))),
    CONSTRAINT geo_postal_centroids_lng_check CHECK (((lng >= ('-180'::integer)::double precision) AND (lng <= (180)::double precision)))
);


ALTER TABLE public.geo_postal_centroids OWNER TO baseline_fixture_owner;

--
-- Name: geo_postal_centroids_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.geo_postal_centroids_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.geo_postal_centroids_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: geo_postal_centroids_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.geo_postal_centroids_id_seq OWNED BY public.geo_postal_centroids.id;


--
-- Name: glossaries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.glossaries (
    id uuid NOT NULL,
    owner_user_id uuid,
    name text NOT NULL,
    domain text,
    source_language_code character varying(16),
    target_language_code character varying(16),
    description text,
    status character varying(16) DEFAULT 'active'::character varying NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT glossaries_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.glossaries OWNER TO baseline_fixture_owner;

--
-- Name: glossary_terms; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.glossary_terms (
    id uuid NOT NULL,
    glossary_id uuid NOT NULL,
    source_term text NOT NULL,
    target_term text NOT NULL,
    locale_pair character varying(40) NOT NULL,
    is_locked boolean DEFAULT true NOT NULL,
    notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.glossary_terms OWNER TO baseline_fixture_owner;

--
-- Name: goals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.goals (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    title character varying(120) NOT NULL,
    goal_type character varying(20) DEFAULT 'financial'::character varying NOT NULL,
    target_value numeric(12,2),
    current_value numeric(12,2) DEFAULT 0,
    is_completed boolean DEFAULT false NOT NULL,
    due_date date,
    icon character varying(10) DEFAULT '🎯'::character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT goals_goal_type_check CHECK (((goal_type)::text = ANY ((ARRAY['financial'::character varying, 'task'::character varying, 'career'::character varying])::text[])))
);


ALTER TABLE public.goals OWNER TO baseline_fixture_owner;

--
-- Name: goals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.goals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.goals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: goals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.goals_id_seq OWNED BY public.goals.id;


--
-- Name: growth_age_verification_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_age_verification_events (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    method text NOT NULL,
    provider text,
    outcome text NOT NULL,
    reference_hash character(64),
    attestation_version text,
    actor_id uuid,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT growth_age_verification_events_method_check CHECK ((method = ANY (ARRAY['admin_review'::text, 'provider'::text, 'self_attestation'::text, 'revocation'::text, 'backfill'::text]))),
    CONSTRAINT growth_age_verification_events_outcome_check CHECK ((outcome = ANY (ARRAY['adult'::text, 'not_adult'::text, 'unknown'::text, 'revoked'::text])))
);


ALTER TABLE public.growth_age_verification_events OWNER TO baseline_fixture_owner;

--
-- Name: growth_age_verification_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_age_verification_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_age_verification_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_age_verification_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_age_verification_events_id_seq OWNED BY public.growth_age_verification_events.id;


--
-- Name: growth_anomaly_flags; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_anomaly_flags (
    id bigint NOT NULL,
    day date NOT NULL,
    postal_ref integer NOT NULL,
    node_id integer NOT NULL,
    subjects_current integer NOT NULL,
    subjects_prior integer NOT NULL,
    ratio numeric NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.growth_anomaly_flags OWNER TO baseline_fixture_owner;

--
-- Name: growth_anomaly_flags_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_anomaly_flags_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_anomaly_flags_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_anomaly_flags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_anomaly_flags_id_seq OWNED BY public.growth_anomaly_flags.id;


--
-- Name: growth_approval_proofs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_approval_proofs (
    proof_hash character(64) NOT NULL,
    expires_at timestamp with time zone NOT NULL
);


ALTER TABLE public.growth_approval_proofs OWNER TO baseline_fixture_owner;

--
-- Name: growth_clusters; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_clusters (
    id bigint NOT NULL,
    cluster_key text NOT NULL,
    intent_code text NOT NULL,
    role text NOT NULL,
    country character(2) NOT NULL,
    anchor_postal_ref integer NOT NULL,
    place_name text,
    member_count integer NOT NULL,
    radius_miles numeric NOT NULL,
    postal_refs integer[] DEFAULT '{}'::integer[] NOT NULL,
    definition jsonb DEFAULT '{}'::jsonb NOT NULL,
    segment_id bigint,
    created_by uuid,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    run_date date DEFAULT CURRENT_DATE NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT growth_clusters_member_count_check CHECK ((member_count >= 3)),
    CONSTRAINT growth_clusters_radius_miles_check CHECK ((radius_miles > (0)::numeric)),
    CONSTRAINT growth_clusters_role_check CHECK ((role = ANY (ARRAY['customer'::text, 'helper'::text, 'business'::text, 'restaurant'::text])))
);


ALTER TABLE public.growth_clusters OWNER TO baseline_fixture_owner;

--
-- Name: growth_clusters_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_clusters_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_clusters_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_clusters_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_clusters_id_seq OWNED BY public.growth_clusters.id;


--
-- Name: growth_consent_audit_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_consent_audit_runs (
    id bigint NOT NULL,
    window_start timestamp with time zone NOT NULL,
    window_end timestamp with time zone NOT NULL,
    subjects_checked integer DEFAULT 0 NOT NULL,
    events_checked bigint DEFAULT 0 NOT NULL,
    violations integer DEFAULT 0 NOT NULL,
    status text NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT growth_consent_audit_runs_events_checked_check CHECK ((events_checked >= 0)),
    CONSTRAINT growth_consent_audit_runs_status_check CHECK ((status = ANY (ARRAY['complete'::text, 'skipped'::text, 'failed'::text]))),
    CONSTRAINT growth_consent_audit_runs_subjects_checked_check CHECK ((subjects_checked >= 0)),
    CONSTRAINT growth_consent_audit_runs_violations_check CHECK ((violations >= 0))
);


ALTER TABLE public.growth_consent_audit_runs OWNER TO baseline_fixture_owner;

--
-- Name: growth_consent_audit_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_consent_audit_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_consent_audit_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_consent_audit_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_consent_audit_runs_id_seq OWNED BY public.growth_consent_audit_runs.id;


--
-- Name: growth_device_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_device_links (
    subject_key character(64) NOT NULL,
    device_key character(64) NOT NULL,
    linked_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.growth_device_links OWNER TO baseline_fixture_owner;

--
-- Name: growth_erasure_queue; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_erasure_queue (
    id bigint NOT NULL,
    subject_key character(64) NOT NULL,
    device_keys text[] DEFAULT '{}'::text[] NOT NULL,
    reason text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    masked_at timestamp with time zone,
    completed_at timestamp with time zone,
    verification jsonb,
    verification_attempts integer DEFAULT 0 NOT NULL,
    CONSTRAINT growth_erasure_queue_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'masked'::text, 'complete'::text, 'parked'::text])))
);


ALTER TABLE public.growth_erasure_queue OWNER TO baseline_fixture_owner;

--
-- Name: growth_erasure_queue_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_erasure_queue_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_erasure_queue_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_erasure_queue_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_erasure_queue_id_seq OWNED BY public.growth_erasure_queue.id;


--
-- Name: growth_financing_prequalifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_financing_prequalifications (
    id integer NOT NULL,
    user_id text NOT NULL,
    loan_type character varying(60) NOT NULL,
    amount_needed numeric(12,2) NOT NULL,
    months_in_business integer,
    annual_revenue numeric(14,2),
    credit_score_band character varying(40),
    business_type character varying(60),
    status character varying(40) DEFAULT 'submitted'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.growth_financing_prequalifications OWNER TO baseline_fixture_owner;

--
-- Name: growth_financing_prequalifications_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_financing_prequalifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_financing_prequalifications_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_financing_prequalifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_financing_prequalifications_id_seq OWNED BY public.growth_financing_prequalifications.id;


--
-- Name: growth_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_grants (
    id character varying(80) NOT NULL,
    name character varying(240) NOT NULL,
    sponsor character varying(160) NOT NULL,
    amount character varying(120) NOT NULL,
    eligibility text NOT NULL,
    deadline character varying(80),
    apply_url text,
    category character varying(40) NOT NULL,
    persona_filter text[],
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT growth_grants_category_check CHECK (((category)::text = ANY ((ARRAY['federal'::character varying, 'state'::character varying, 'nonprofit'::character varying])::text[])))
);


ALTER TABLE public.growth_grants OWNER TO baseline_fixture_owner;

--
-- Name: growth_intent_dismissals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_intent_dismissals (
    user_id uuid NOT NULL,
    node_id integer NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.growth_intent_dismissals OWNER TO baseline_fixture_owner;

--
-- Name: growth_ops_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_ops_runs (
    id bigint NOT NULL,
    operation text NOT NULL,
    status text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    backup_ref text,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    backup_kind text,
    base_backup_ref text,
    CONSTRAINT growth_ops_runs_backup_kind_check CHECK (((backup_kind IS NULL) OR (backup_kind = ANY (ARRAY['full'::text, 'incremental'::text])))),
    CONSTRAINT growth_ops_runs_operation_check CHECK ((operation = ANY (ARRAY['backup'::text, 'restore_check'::text, 'upgrade'::text, 'health'::text]))),
    CONSTRAINT growth_ops_runs_status_check CHECK ((status = ANY (ARRAY['started'::text, 'complete'::text, 'failed'::text, 'skipped'::text])))
);


ALTER TABLE public.growth_ops_runs OWNER TO baseline_fixture_owner;

--
-- Name: growth_ops_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_ops_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_ops_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_ops_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_ops_runs_id_seq OWNED BY public.growth_ops_runs.id;


--
-- Name: growth_partner_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_partner_receipts (
    partner_id integer NOT NULL,
    event_id text NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.growth_partner_receipts OWNER TO baseline_fixture_owner;

--
-- Name: growth_programs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_programs (
    id integer NOT NULL,
    title character varying(200) NOT NULL,
    subtitle text,
    icon_name character varying(100) DEFAULT 'checkmark.seal.fill'::character varying NOT NULL,
    color_key character varying(40) DEFAULT 'accent'::character varying NOT NULL,
    cta_label character varying(80) DEFAULT 'Learn more'::character varying NOT NULL,
    cta_url text,
    cta_type character varying(30) DEFAULT 'external'::character varying NOT NULL,
    persona_filter text[],
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.growth_programs OWNER TO baseline_fixture_owner;

--
-- Name: growth_programs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_programs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_programs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_programs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_programs_id_seq OWNED BY public.growth_programs.id;


--
-- Name: growth_rollup_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_rollup_runs (
    id bigint NOT NULL,
    day date NOT NULL,
    status text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    counts jsonb
);


ALTER TABLE public.growth_rollup_runs OWNER TO baseline_fixture_owner;

--
-- Name: growth_rollup_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_rollup_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_rollup_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_rollup_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_rollup_runs_id_seq OWNED BY public.growth_rollup_runs.id;


--
-- Name: growth_segment_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_segment_versions (
    id bigint NOT NULL,
    segment_id bigint NOT NULL,
    version integer NOT NULL,
    definition jsonb NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    is_personalized boolean GENERATED ALWAYS AS (public.growth_segment_is_personalized(definition)) STORED
);


ALTER TABLE public.growth_segment_versions OWNER TO baseline_fixture_owner;

--
-- Name: growth_segment_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_segment_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_segment_versions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_segment_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_segment_versions_id_seq OWNED BY public.growth_segment_versions.id;


--
-- Name: growth_segments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_segments (
    id bigint NOT NULL,
    name text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT growth_segments_name_check CHECK (((length(name) >= 1) AND (length(name) <= 120)))
);


ALTER TABLE public.growth_segments OWNER TO baseline_fixture_owner;

--
-- Name: growth_segments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_segments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_segments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_segments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_segments_id_seq OWNED BY public.growth_segments.id;


--
-- Name: growth_subject_eligibility; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_subject_eligibility (
    user_id uuid NOT NULL,
    adult_confirmed boolean DEFAULT false NOT NULL,
    is_internal boolean DEFAULT false NOT NULL,
    evidence_ref text,
    reviewed_at timestamp with time zone,
    subject_key character(64),
    verification_method text,
    verification_provider text,
    attestation_version text,
    verified_at timestamp with time zone,
    revoked_at timestamp with time zone,
    CONSTRAINT growth_subject_eligibility_method_chk CHECK (((verification_method IS NULL) OR (verification_method = ANY (ARRAY['admin_review'::text, 'provider'::text, 'self_attestation'::text]))))
);


ALTER TABLE public.growth_subject_eligibility OWNER TO baseline_fixture_owner;

--
-- Name: growth_suggestion_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.growth_suggestion_runs (
    id bigint NOT NULL,
    day date NOT NULL,
    status text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    counts jsonb
);


ALTER TABLE public.growth_suggestion_runs OWNER TO baseline_fixture_owner;

--
-- Name: growth_suggestion_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.growth_suggestion_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.growth_suggestion_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: growth_suggestion_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.growth_suggestion_runs_id_seq OWNED BY public.growth_suggestion_runs.id;


--
-- Name: guest_inbound_body_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.guest_inbound_body_envelopes (
    session_id uuid NOT NULL,
    message_encrypted text NOT NULL,
    message_present boolean NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT guest_inbound_body_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.guest_inbound_body_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: guest_profile_chat_inbound; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.guest_profile_chat_inbound (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid,
    business_id integer,
    guest_name character varying(200) NOT NULL,
    guest_email character varying(254) NOT NULL,
    message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    session_status character varying(50) DEFAULT 'waiting_for_helper'::character varying NOT NULL,
    helper_invitation_sent_at timestamp with time zone,
    helper_response_deadline timestamp with time zone,
    ai_fallback_triggered_at timestamp with time zone,
    helper_claimed_from_ai_at timestamp with time zone,
    last_guest_message_at timestamp with time zone,
    last_helper_message_at timestamp with time zone,
    last_activity_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    guest_abandoned_at timestamp with time zone,
    guest_consent_monitoring boolean DEFAULT false,
    consent_requested_at timestamp with time zone,
    consent_accepted_at timestamp with time zone,
    ai_messages_count integer DEFAULT 0,
    helper_messages_count integer DEFAULT 0,
    guest_messages_count integer DEFAULT 0,
    total_resolution_time_seconds integer,
    ai_summary text,
    suggested_next_step text,
    guest_id uuid,
    claimed_user_id uuid,
    claimed_conversation_id uuid,
    claimed_at timestamp with time zone,
    guest_access_token_hash character(64),
    guest_token_expires_at timestamp with time zone,
    guest_verified_at timestamp with time zone,
    verification_status character varying(32) DEFAULT 'unverified'::character varying NOT NULL,
    client_request_id uuid,
    guest_history_access_code_hash character(64),
    guest_history_access_code_expires_at timestamp with time zone,
    guest_history_access_code_used_at timestamp with time zone,
    verification_last_sent_at timestamp with time zone,
    verification_send_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT guest_profile_chat_inbound_session_status_check CHECK (((session_status)::text = ANY ((ARRAY['waiting_for_helper'::character varying, 'ai_fallback_pending'::character varying, 'ai_support_active'::character varying, 'helper_takeover_requested'::character varying, 'helper_assigned'::character varying, 'resolved'::character varying, 'abandoned'::character varying])::text[]))),
    CONSTRAINT guest_profile_chat_inbound_verification_status_check CHECK (((verification_status)::text = ANY ((ARRAY['unverified'::character varying, 'pending'::character varying, 'verified'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.guest_profile_chat_inbound OWNER TO baseline_fixture_owner;

--
-- Name: guest_profile_chat_intakes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.guest_profile_chat_intakes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    business_id integer,
    title character varying(160) NOT NULL,
    description character varying(1000),
    fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    responses jsonb,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT guest_profile_chat_intakes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'completed'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.guest_profile_chat_intakes OWNER TO baseline_fixture_owner;

--
-- Name: guest_profile_chat_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.guest_profile_chat_messages (
    id bigint NOT NULL,
    session_id uuid NOT NULL,
    sender_type character varying(20) NOT NULL,
    sender_name character varying(255),
    message text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    client_message_id uuid,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    message_encrypted text,
    message_encryption_version smallint,
    CONSTRAINT guest_profile_chat_messages_envelope_consistent CHECK ((((message_encryption_version IS NULL) AND (message_encrypted IS NULL)) OR ((NOT (message_encryption_version IS DISTINCT FROM 2)) AND (message_encrypted IS NOT NULL)))),
    CONSTRAINT guest_profile_chat_messages_sender_type_check CHECK (((sender_type)::text = ANY ((ARRAY['guest'::character varying, 'helper'::character varying, 'system_ai'::character varying])::text[])))
);


ALTER TABLE public.guest_profile_chat_messages OWNER TO baseline_fixture_owner;

--
-- Name: guest_profile_chat_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.guest_profile_chat_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.guest_profile_chat_messages_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: guest_profile_chat_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.guest_profile_chat_messages_id_seq OWNED BY public.guest_profile_chat_messages.id;


--
-- Name: guest_profile_chat_read_cursors; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.guest_profile_chat_read_cursors (
    session_id uuid NOT NULL,
    reader_id uuid NOT NULL,
    last_read_message_id bigint DEFAULT 0 NOT NULL,
    last_read_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.guest_profile_chat_read_cursors OWNER TO baseline_fixture_owner;

--
-- Name: guest_profile_chat_verifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.guest_profile_chat_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    email character varying(254) NOT NULL,
    code_hash character(64) NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.guest_profile_chat_verifications OWNER TO baseline_fixture_owner;

--
-- Name: guide_submissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.guide_submissions (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    title character varying(200) NOT NULL,
    category character varying(50) NOT NULL,
    difficulty character varying(20) NOT NULL,
    estimated_minutes integer NOT NULL,
    intro text NOT NULL,
    steps jsonb NOT NULL,
    skills jsonb NOT NULL,
    tools jsonb,
    video_url character varying(500),
    license_note text,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    reviewer_id uuid,
    reviewed_at timestamp with time zone,
    reviewer_note text,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT guide_submissions_difficulty_check CHECK (((difficulty)::text = ANY ((ARRAY['Easy'::character varying, 'Medium'::character varying, 'Hard'::character varying])::text[]))),
    CONSTRAINT guide_submissions_estimated_minutes_check CHECK (((estimated_minutes > 0) AND (estimated_minutes <= 1440))),
    CONSTRAINT guide_submissions_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.guide_submissions OWNER TO baseline_fixture_owner;

--
-- Name: guide_submissions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.guide_submissions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.guide_submissions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: guide_submissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.guide_submissions_id_seq OWNED BY public.guide_submissions.id;


--
-- Name: guide_view_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.guide_view_events (
    id integer NOT NULL,
    guide_id character varying(100) NOT NULL,
    user_id uuid,
    viewed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.guide_view_events OWNER TO baseline_fixture_owner;

--
-- Name: guide_view_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.guide_view_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.guide_view_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: guide_view_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.guide_view_events_id_seq OWNED BY public.guide_view_events.id;


--
-- Name: helper_availability; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_availability (
    id integer NOT NULL,
    helper_id uuid NOT NULL,
    day_of_week smallint NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_ha_time_order CHECK ((end_time > start_time)),
    CONSTRAINT helper_availability_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6)))
);


ALTER TABLE public.helper_availability OWNER TO baseline_fixture_owner;

--
-- Name: helper_availability_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_availability_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_availability_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_availability_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_availability_id_seq OWNED BY public.helper_availability.id;


--
-- Name: helper_availability_overrides; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_availability_overrides (
    id integer NOT NULL,
    helper_id uuid NOT NULL,
    override_date date NOT NULL,
    is_blocked boolean DEFAULT true NOT NULL,
    start_time time without time zone,
    end_time time without time zone,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_hao_time_order CHECK (((start_time IS NULL) OR (end_time IS NULL) OR (end_time > start_time)))
);


ALTER TABLE public.helper_availability_overrides OWNER TO baseline_fixture_owner;

--
-- Name: helper_availability_overrides_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_availability_overrides_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_availability_overrides_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_availability_overrides_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_availability_overrides_id_seq OWNED BY public.helper_availability_overrides.id;


--
-- Name: helper_business_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_business_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid NOT NULL,
    business_id integer NOT NULL,
    snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    intro_dismissed_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.helper_business_records OWNER TO baseline_fixture_owner;

--
-- Name: helper_cancellation_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_cancellation_policies (
    id integer NOT NULL,
    helper_id uuid NOT NULL,
    oxsteed_enabled boolean DEFAULT false,
    custom_enabled boolean DEFAULT true,
    custom_policy jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.helper_cancellation_policies OWNER TO baseline_fixture_owner;

--
-- Name: helper_cancellation_policies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_cancellation_policies_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_cancellation_policies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_cancellation_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_cancellation_policies_id_seq OWNED BY public.helper_cancellation_policies.id;


--
-- Name: helper_cancellation_stats; Type: MATERIALIZED VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE MATERIALIZED VIEW public.helper_cancellation_stats AS
 SELECT assigned_helper_id,
    count(*) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (assigned_helper_id IS NOT NULL))) AS accepted_job_cancellations,
    count(*) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (assigned_helper_id IS NOT NULL) AND (created_at > (now() - '6 mons'::interval)))) AS accepted_job_cancellations_6m,
    count(*) FILTER (WHERE (assigned_helper_id = assigned_helper_id)) AS total_jobs_accepted,
    count(*) FILTER (WHERE ((assigned_helper_id = assigned_helper_id) AND (created_at > (now() - '6 mons'::interval)))) AS jobs_accepted_6m,
    round(((100.0 * (count(*) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (assigned_helper_id IS NOT NULL))))::numeric) / (NULLIF(count(*) FILTER (WHERE (assigned_helper_id IS NOT NULL)), 0))::numeric), 1) AS accepted_job_cancellation_rate,
    round(avg(EXTRACT(day FROM (cancelled_at - assigned_at))) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (assigned_helper_id IS NOT NULL) AND (assigned_at IS NOT NULL) AND (cancelled_at IS NOT NULL))), 1) AS avg_days_from_acceptance_to_cancel,
    max(cancelled_at) AS last_cancellation
   FROM public.jobs j
  WHERE ((deleted_at IS NULL) AND (assigned_helper_id IS NOT NULL))
  GROUP BY assigned_helper_id
  WITH NO DATA;


ALTER MATERIALIZED VIEW public.helper_cancellation_stats OWNER TO baseline_fixture_owner;

--
-- Name: helper_chat_monitoring; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_chat_monitoring (
    id bigint NOT NULL,
    helper_id uuid NOT NULL,
    is_monitoring boolean DEFAULT false,
    monitoring_started_at timestamp with time zone,
    last_activity_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    region_preference character varying(50)
);


ALTER TABLE public.helper_chat_monitoring OWNER TO baseline_fixture_owner;

--
-- Name: helper_chat_monitoring_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_chat_monitoring_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_chat_monitoring_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_chat_monitoring_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_chat_monitoring_id_seq OWNED BY public.helper_chat_monitoring.id;


--
-- Name: helper_checklist_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_checklist_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid NOT NULL,
    name text NOT NULL,
    items jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT helper_checklist_templates_items_check CHECK ((jsonb_typeof(items) = 'array'::text)),
    CONSTRAINT helper_checklist_templates_name_check CHECK (((length(name) >= 1) AND (length(name) <= 100)))
);


ALTER TABLE public.helper_checklist_templates OWNER TO baseline_fixture_owner;

--
-- Name: helper_credential_removals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_credential_removals (
    id integer NOT NULL,
    helper_id uuid NOT NULL,
    credential_type character varying(50) NOT NULL,
    removal_reason character varying(255) NOT NULL,
    notes text,
    removed_by_admin_id uuid NOT NULL,
    removed_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT helper_credential_removals_credential_type_check CHECK (((credential_type)::text = ANY ((ARRAY['license'::character varying, 'insurance'::character varying])::text[]))),
    CONSTRAINT helper_credential_removals_removal_reason_check CHECK (((removal_reason)::text = ANY ((ARRAY['unverified'::character varying, 'expired'::character varying, 'false_claim'::character varying, 'user_report'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.helper_credential_removals OWNER TO baseline_fixture_owner;

--
-- Name: helper_credential_removals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_credential_removals_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_credential_removals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_credential_removals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_credential_removals_id_seq OWNED BY public.helper_credential_removals.id;


--
-- Name: helper_faqs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_faqs (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    question character varying(280) NOT NULL,
    answer text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_legacy boolean DEFAULT false NOT NULL
);


ALTER TABLE public.helper_faqs OWNER TO baseline_fixture_owner;

--
-- Name: TABLE helper_faqs; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.helper_faqs IS 'LEGACY: Use business_faqs instead. Kept for backwards compatibility.';


--
-- Name: helper_faqs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_faqs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_faqs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_faqs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_faqs_id_seq OWNED BY public.helper_faqs.id;


--
-- Name: helper_gallery; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_gallery (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    url text NOT NULL,
    caption character varying(200),
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    is_legacy boolean DEFAULT false NOT NULL,
    permission_request_id uuid
);


ALTER TABLE public.helper_gallery OWNER TO baseline_fixture_owner;

--
-- Name: TABLE helper_gallery; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.helper_gallery IS 'LEGACY: Use business_gallery instead. Kept for backwards compatibility.';


--
-- Name: helper_gallery_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_gallery_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_gallery_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_gallery_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_gallery_id_seq OWNED BY public.helper_gallery.id;


--
-- Name: helper_job_work; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_job_work (
    job_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    checklist jsonb DEFAULT '[]'::jsonb NOT NULL,
    private_notes text DEFAULT ''::text NOT NULL,
    handover text DEFAULT ''::text NOT NULL,
    aftercare text DEFAULT ''::text NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT helper_job_work_checklist_check CHECK ((jsonb_typeof(checklist) = 'array'::text)),
    CONSTRAINT helper_job_work_version_check CHECK ((version >= 0))
);


ALTER TABLE public.helper_job_work OWNER TO baseline_fixture_owner;

--
-- Name: helper_job_work_materials; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_job_work_materials (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    description text NOT NULL,
    quantity numeric(12,3) NOT NULL,
    unit character varying(20),
    cost_cents integer,
    note text,
    recorded_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT helper_job_work_materials_cost_cents_check CHECK (((cost_cents IS NULL) OR ((cost_cents >= 0) AND (cost_cents <= 1000000000)))),
    CONSTRAINT helper_job_work_materials_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 200))),
    CONSTRAINT helper_job_work_materials_note_check CHECK (((note IS NULL) OR (char_length(note) <= 300))),
    CONSTRAINT helper_job_work_materials_quantity_check CHECK (((quantity > (0)::numeric) AND (quantity <= (1000000)::numeric)))
);


ALTER TABLE public.helper_job_work_materials OWNER TO baseline_fixture_owner;

--
-- Name: helper_job_work_materials_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.helper_job_work_materials ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.helper_job_work_materials_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: helper_material_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_material_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid NOT NULL,
    name text NOT NULL,
    currency_code character varying(3) NOT NULL,
    line_items jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT helper_material_templates_line_items_check CHECK ((jsonb_typeof(line_items) = 'array'::text)),
    CONSTRAINT helper_material_templates_name_check CHECK (((length(name) >= 1) AND (length(name) <= 100)))
);


ALTER TABLE public.helper_material_templates OWNER TO baseline_fixture_owner;

--
-- Name: helper_payment_policy_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_payment_policy_history (
    id bigint NOT NULL,
    helper_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    changes jsonb DEFAULT '[]'::jsonb NOT NULL,
    snapshot jsonb
);


ALTER TABLE public.helper_payment_policy_history OWNER TO baseline_fixture_owner;

--
-- Name: helper_payment_policy_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_payment_policy_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_payment_policy_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_payment_policy_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_payment_policy_history_id_seq OWNED BY public.helper_payment_policy_history.id;


--
-- Name: helper_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_policies (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    title character varying(140) NOT NULL,
    content text NOT NULL,
    icon character varying(40) DEFAULT 'file-text'::character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_legacy boolean DEFAULT false NOT NULL
);


ALTER TABLE public.helper_policies OWNER TO baseline_fixture_owner;

--
-- Name: TABLE helper_policies; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.helper_policies IS 'LEGACY: Use business_policies instead. Kept for backwards compatibility.';


--
-- Name: helper_policies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_policies_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_policies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_policies_id_seq OWNED BY public.helper_policies.id;


--
-- Name: helper_portfolio_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_portfolio_events (
    id bigint NOT NULL,
    request_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.helper_portfolio_events OWNER TO baseline_fixture_owner;

--
-- Name: helper_portfolio_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_portfolio_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_portfolio_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_portfolio_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_portfolio_events_id_seq OWNED BY public.helper_portfolio_events.id;


--
-- Name: helper_portfolio_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_portfolio_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    media_url text NOT NULL,
    caption character varying(200) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    request_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    storage_key text,
    CONSTRAINT helper_portfolio_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text, 'revoked'::text, 'withdrawn'::text])))
);


ALTER TABLE public.helper_portfolio_requests OWNER TO baseline_fixture_owner;

--
-- Name: helper_products; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_products (
    id integer NOT NULL,
    helper_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    price_cents integer NOT NULL,
    category character varying(50) DEFAULT 'food'::character varying NOT NULL,
    image_url text,
    is_available boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT helper_products_category_check CHECK (((category)::text = ANY ((ARRAY['food'::character varying, 'supply'::character varying, 'gear'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT helper_products_price_cents_check CHECK ((price_cents > 0))
);


ALTER TABLE public.helper_products OWNER TO baseline_fixture_owner;

--
-- Name: helper_products_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_products_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_products_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_products_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_products_id_seq OWNED BY public.helper_products.id;


--
-- Name: helper_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_profiles (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    tier character varying(20) DEFAULT 'free'::character varying NOT NULL,
    bio_short character varying(280),
    bio_long text,
    profile_photo_url text,
    service_city character varying(100),
    service_state character(2),
    service_zip character varying(10),
    service_radius_miles integer,
    service_lat numeric(10,7),
    service_lng numeric(10,7),
    service_location public.geography(Point,4326),
    hourly_rate_min numeric(8,2),
    hourly_rate_max numeric(8,2),
    flat_rate_available boolean DEFAULT false NOT NULL,
    contact_for_pricing boolean DEFAULT false NOT NULL,
    avg_rating numeric(3,2) DEFAULT 0.00 NOT NULL,
    total_reviews integer DEFAULT 0 NOT NULL,
    completed_jobs_count integer DEFAULT 0 NOT NULL,
    response_time_hours numeric(5,2),
    is_background_checked boolean DEFAULT false NOT NULL,
    is_identity_verified boolean DEFAULT false NOT NULL,
    is_insured boolean DEFAULT false NOT NULL,
    is_licensed boolean DEFAULT false NOT NULL,
    insurance_details text,
    license_details text,
    availability_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_available_now boolean DEFAULT false NOT NULL,
    stripe_account_id character varying(255),
    stripe_charges_enabled boolean DEFAULT false NOT NULL,
    stripe_payouts_enabled boolean DEFAULT false NOT NULL,
    stripe_onboarded_at timestamp with time zone,
    market_id integer,
    profile_views integer DEFAULT 0 NOT NULL,
    search_rank_boost numeric(3,2) DEFAULT 1.00 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    profile_headline character varying(280),
    rate_preference character varying(20) DEFAULT 'per_job'::character varying,
    cover_photo_url text,
    response_rate integer DEFAULT 0 NOT NULL,
    is_listed boolean DEFAULT true NOT NULL,
    available_since timestamp with time zone,
    primary_business_id integer,
    show_services boolean DEFAULT true NOT NULL,
    show_faqs boolean DEFAULT true NOT NULL,
    show_policies boolean DEFAULT true NOT NULL,
    show_gallery boolean DEFAULT true NOT NULL,
    show_hours boolean DEFAULT true NOT NULL,
    allow_guest_contact boolean DEFAULT true NOT NULL,
    allow_booking boolean DEFAULT true NOT NULL,
    allow_scheduling boolean DEFAULT true NOT NULL,
    allow_live_chat boolean DEFAULT true NOT NULL,
    active_template character varying(64) DEFAULT 'default'::character varying NOT NULL,
    ai_knowledge text,
    cover_image_url character varying(2048),
    service_area_verified boolean DEFAULT false,
    service_area_verified_at timestamp without time zone,
    service_area_verification_method character varying(50),
    booking_buffer_minutes integer DEFAULT 0 NOT NULL,
    response_time_minutes integer,
    rating_distribution jsonb DEFAULT '{}'::jsonb NOT NULL,
    verified_badges text[] DEFAULT '{}'::text[] NOT NULL,
    service_area_radius_miles integer,
    profile_slug public.citext,
    profile_slug_updated_at timestamp with time zone,
    is_available_now_updated_at timestamp with time zone,
    is_hidden_by_admin boolean DEFAULT false NOT NULL,
    hidden_reason text,
    hidden_at timestamp with time zone,
    hidden_by uuid,
    daily_job_limit integer,
    travel_buffer_minutes integer DEFAULT 0 NOT NULL,
    capacity_version integer DEFAULT 1 NOT NULL,
    opportunity_radius_miles integer DEFAULT 25 NOT NULL,
    discovery_version integer DEFAULT 1 NOT NULL,
    currency_code character(3),
    service_country character(2),
    show_reviews boolean DEFAULT true NOT NULL,
    CONSTRAINT chk_helper_profiles_ai_knowledge_len CHECK (((ai_knowledge IS NULL) OR (char_length(ai_knowledge) <= 8000))),
    CONSTRAINT helper_profiles_booking_buffer_minutes_range CHECK (((booking_buffer_minutes >= 0) AND (booking_buffer_minutes <= 240))),
    CONSTRAINT helper_profiles_daily_job_limit_check CHECK (((daily_job_limit >= 1) AND (daily_job_limit <= 30))),
    CONSTRAINT helper_profiles_opportunity_radius_miles_check CHECK (((opportunity_radius_miles >= 1) AND (opportunity_radius_miles <= 250))),
    CONSTRAINT helper_profiles_profile_slug_format CHECK (((profile_slug IS NULL) OR ((profile_slug)::text ~ '^[a-z0-9]([a-z0-9-]{1,62}[a-z0-9])?$'::text))),
    CONSTRAINT helper_profiles_response_time_nonnegative CHECK (((response_time_minutes IS NULL) OR (response_time_minutes >= 0))),
    CONSTRAINT helper_profiles_service_area_radius_range CHECK (((service_area_radius_miles IS NULL) OR ((service_area_radius_miles >= 0) AND (service_area_radius_miles <= 500)))),
    CONSTRAINT helper_profiles_travel_buffer_minutes_check CHECK (((travel_buffer_minutes >= 0) AND (travel_buffer_minutes <= 240)))
);


ALTER TABLE public.helper_profiles OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN helper_profiles.allow_guest_contact; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.helper_profiles.allow_guest_contact IS 'When true, visitors without an account can start a guest message thread from the public profile.';


--
-- Name: COLUMN helper_profiles.cover_image_url; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.helper_profiles.cover_image_url IS 'S3 URL to the helper profile cover/background image. Displayed at top of public profile. Max 1 per helper.';


--
-- Name: helper_profiles_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_profiles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_profiles_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_profiles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_profiles_id_seq OWNED BY public.helper_profiles.id;


--
-- Name: helper_quote_counters; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_quote_counters (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    quote_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    line_items jsonb NOT NULL,
    tax_basis_points integer NOT NULL,
    valid_days integer NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    request_id uuid NOT NULL,
    request_hash text NOT NULL,
    result_quote_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT helper_quote_counters_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text, 'superseded'::text]))),
    CONSTRAINT helper_quote_counters_tax_basis_points_check CHECK (((tax_basis_points >= 0) AND (tax_basis_points <= 10000))),
    CONSTRAINT helper_quote_counters_valid_days_check CHECK (((valid_days >= 1) AND (valid_days <= 90)))
);


ALTER TABLE public.helper_quote_counters OWNER TO baseline_fixture_owner;

--
-- Name: helper_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_quotes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid,
    helper_id uuid NOT NULL,
    line_items jsonb DEFAULT '[]'::jsonb NOT NULL,
    tax_rate numeric(6,5) DEFAULT 0 NOT NULL,
    subtotal_cents integer DEFAULT 0 NOT NULL,
    tax_cents integer DEFAULT 0 NOT NULL,
    total_cents integer DEFAULT 0 NOT NULL,
    notes text,
    status text DEFAULT 'sent'::text NOT NULL,
    valid_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    conversation_id uuid,
    guest_session_id uuid,
    client_user_id uuid,
    client_name character varying(200),
    client_email character varying(255),
    title character varying(300),
    token character varying(80),
    parent_quote_id uuid,
    version integer DEFAULT 1 NOT NULL,
    superseded_at timestamp with time zone,
    booking_request_id uuid,
    appointment_id uuid,
    decline_reason text,
    amount_paid_cents integer DEFAULT 0 NOT NULL,
    payment_status text,
    last_payment_method character varying(80),
    last_payment_at timestamp with time zone,
    last_credit_txn_id character varying(80),
    client_request_id uuid,
    response_client_request_id uuid,
    response_action character varying(24),
    negotiation_managed boolean DEFAULT false NOT NULL,
    job_revision integer,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    request_hash text,
    CONSTRAINT helper_quotes_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'accepted'::text, 'declined'::text, 'expired'::text, 'withdrawn'::text])))
);


ALTER TABLE public.helper_quotes OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN helper_quotes.token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.helper_quotes.token IS 'Stored bearer-token hash v1.<sha256> (D-2822); chat access is authenticated/guest, legacy plaintext dual-read until swept.';


--
-- Name: helper_rebook_invites; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_rebook_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    message text,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT helper_rebook_invites_message_check CHECK (((message IS NULL) OR (char_length(message) <= 500))),
    CONSTRAINT helper_rebook_invites_not_self CHECK ((helper_id <> customer_id))
);


ALTER TABLE public.helper_rebook_invites OWNER TO baseline_fixture_owner;

--
-- Name: helper_services; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_services (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    name character varying(140) NOT NULL,
    description text,
    price numeric(10,2) DEFAULT 0 NOT NULL,
    price_unit character varying(20) DEFAULT 'flat'::character varying NOT NULL,
    duration character varying(60),
    popular boolean DEFAULT false NOT NULL,
    category character varying(80) DEFAULT 'General'::character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_legacy boolean DEFAULT false NOT NULL,
    CONSTRAINT helper_services_price_unit_check CHECK (((price_unit)::text = ANY ((ARRAY['flat'::character varying, 'hour'::character varying, 'starting_at'::character varying, 'quote'::character varying])::text[])))
);


ALTER TABLE public.helper_services OWNER TO baseline_fixture_owner;

--
-- Name: TABLE helper_services; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.helper_services IS 'LEGACY: Use business_services instead. Kept for backwards compatibility.';


--
-- Name: helper_services_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_services_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_services_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_services_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_services_id_seq OWNED BY public.helper_services.id;


--
-- Name: helper_skill_endorsements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_skill_endorsements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid NOT NULL,
    helper_skill_id integer NOT NULL,
    endorser_id uuid NOT NULL,
    job_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT helper_skill_endorsements_not_self CHECK ((helper_id <> endorser_id))
);


ALTER TABLE public.helper_skill_endorsements OWNER TO baseline_fixture_owner;

--
-- Name: helper_skills; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_skills (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    category_id integer NOT NULL,
    skill_name character varying(100) NOT NULL,
    years_exp integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.helper_skills OWNER TO baseline_fixture_owner;

--
-- Name: helper_skills_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.helper_skills_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.helper_skills_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: helper_skills_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.helper_skills_id_seq OWNED BY public.helper_skills.id;


--
-- Name: helper_work_updates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.helper_work_updates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    body text NOT NULL,
    request_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT helper_work_updates_body_check CHECK (((length(body) >= 1) AND (length(body) <= 2000)))
);


ALTER TABLE public.helper_work_updates OWNER TO baseline_fixture_owner;

--
-- Name: home_tasks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.home_tasks (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    title character varying(120) NOT NULL,
    description character varying(500),
    due_date date,
    recurrence_days integer,
    is_completed boolean DEFAULT false NOT NULL,
    completed_at timestamp with time zone,
    urgency character varying(10) DEFAULT 'low'::character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    section character varying(50) DEFAULT 'home'::character varying NOT NULL,
    frequency character varying(20),
    is_recurring boolean DEFAULT false NOT NULL,
    estimated_cost numeric(12,2),
    recurring_start_date date,
    recurring_end_date date,
    vehicle_id bigint,
    home_id bigint,
    CONSTRAINT home_tasks_frequency_check CHECK (((frequency IS NULL) OR ((frequency)::text = ANY ((ARRAY['one_time'::character varying, 'daily'::character varying, 'weekly'::character varying, 'bi_weekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'yearly'::character varying])::text[])))),
    CONSTRAINT home_tasks_urgency_check CHECK (((urgency)::text = ANY ((ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying])::text[])))
);


ALTER TABLE public.home_tasks OWNER TO baseline_fixture_owner;

--
-- Name: home_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.home_tasks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.home_tasks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: home_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.home_tasks_id_seq OWNED BY public.home_tasks.id;


--
-- Name: household_contacts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.household_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    name character varying(200) NOT NULL,
    phone character varying(40),
    email character varying(255),
    relationship character varying(100),
    role character varying(20) DEFAULT 'alternate'::character varying NOT NULL,
    is_emergency boolean DEFAULT false NOT NULL,
    is_archived boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT household_contacts_role_check CHECK (((role)::text = ANY ((ARRAY['alternate'::character varying, 'emergency'::character varying, 'family'::character varying, 'neighbor'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.household_contacts OWNER TO baseline_fixture_owner;

--
-- Name: household_delegation_activity; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.household_delegation_activity (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    delegation_id uuid NOT NULL,
    actor_id uuid,
    action character varying(60) NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.household_delegation_activity OWNER TO baseline_fixture_owner;

--
-- Name: household_delegations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.household_delegations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    delegate_user_id uuid,
    delegate_email character varying(255) NOT NULL,
    delegate_name character varying(200),
    scopes jsonb DEFAULT '[]'::jsonb NOT NULL,
    status character varying(20) DEFAULT 'invited'::character varying NOT NULL,
    invite_token character varying(64) NOT NULL,
    invited_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    declined_at timestamp with time zone,
    revoked_at timestamp with time zone,
    revoked_reason character varying(500),
    closed_at timestamp with time zone,
    closure_receipt jsonb,
    is_coordinator boolean DEFAULT false NOT NULL,
    coordinator_until timestamp with time zone,
    handoff_note text,
    handoff_from_delegation_id uuid,
    handoff_acknowledged_at timestamp with time zone,
    last_reminder_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    spending_threshold_cents integer,
    spending_threshold_currency character varying(10),
    CONSTRAINT household_delegations_delegate_not_owner_check CHECK (((delegate_user_id IS NULL) OR (delegate_user_id <> owner_id))),
    CONSTRAINT household_delegations_spending_threshold_check CHECK (((spending_threshold_cents IS NULL) OR (spending_threshold_cents >= 0))),
    CONSTRAINT household_delegations_status_check CHECK (((status)::text = ANY ((ARRAY['invited'::character varying, 'accepted'::character varying, 'declined'::character varying, 'revoked'::character varying, 'expired'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.household_delegations OWNER TO baseline_fixture_owner;

--
-- Name: household_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.household_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    created_by uuid,
    booking_id uuid,
    kind character varying(20) NOT NULL,
    title character varying(200) NOT NULL,
    body text,
    shared_with_delegation_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    forwarded_from uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT household_documents_kind_check CHECK (((kind)::text = ANY ((ARRAY['visit_summary'::character varying, 'receipt'::character varying, 'document'::character varying])::text[])))
);


ALTER TABLE public.household_documents OWNER TO baseline_fixture_owner;

--
-- Name: household_spending_approvals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.household_spending_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    delegation_id uuid,
    requested_by uuid NOT NULL,
    booking_id uuid,
    amount_cents integer NOT NULL,
    currency character varying(10) DEFAULT 'USD'::character varying NOT NULL,
    reason text NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    consumed_at timestamp with time zone,
    consumed_booking_id uuid,
    CONSTRAINT household_spending_amount_check CHECK ((amount_cents > 0)),
    CONSTRAINT household_spending_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'denied'::character varying])::text[])))
);


ALTER TABLE public.household_spending_approvals OWNER TO baseline_fixture_owner;

--
-- Name: household_tasks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.household_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    created_by uuid,
    kind character varying(20) NOT NULL,
    title character varying(200) NOT NULL,
    vehicle_id_legacy_uuid uuid,
    due_date date,
    recurrence_days integer,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    notes text,
    completed_at timestamp with time zone,
    completed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    vehicle_id bigint,
    CONSTRAINT household_tasks_kind_check CHECK (((kind)::text = ANY ((ARRAY['vehicle'::character varying, 'household'::character varying, 'personal_care'::character varying])::text[]))),
    CONSTRAINT household_tasks_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'done'::character varying])::text[])))
);


ALTER TABLE public.household_tasks OWNER TO baseline_fixture_owner;

--
-- Name: household_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.household_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id uuid NOT NULL,
    created_by uuid,
    name character varying(120) NOT NULL,
    service_name character varying(200) NOT NULL,
    frequency character varying(20) DEFAULT 'weekly'::character varying NOT NULL,
    preferred_day character varying(20),
    preferred_time character varying(10),
    service_location text,
    recipient_name character varying(200),
    recipient_phone character varying(40),
    description text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT household_templates_frequency_check CHECK (((frequency)::text = ANY ((ARRAY['weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying])::text[])))
);


ALTER TABLE public.household_templates OWNER TO baseline_fixture_owner;

--
-- Name: household_visit_preps; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.household_visit_preps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    assigned_delegate_user_id uuid,
    checklist jsonb DEFAULT '[]'::jsonb NOT NULL,
    supplies jsonb DEFAULT '[]'::jsonb NOT NULL,
    accessibility_needs text,
    arrival_instructions text,
    readiness_confirmed_at timestamp with time zone,
    readiness_confirmed_by uuid,
    availability jsonb DEFAULT '[]'::jsonb NOT NULL,
    summary text,
    follow_up jsonb,
    disruption jsonb,
    handoff_note text,
    handoff_acknowledged_at timestamp with time zone,
    reminder_sent_at timestamp with time zone,
    supplies_reminder_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.household_visit_preps OWNER TO baseline_fixture_owner;

--
-- Name: identity_verifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.identity_verifications (
    id integer NOT NULL,
    user_id uuid,
    stripe_verification_session_id character varying(255),
    status character varying(30) DEFAULT 'requires_input'::character varying,
    type character varying(20) DEFAULT 'document'::character varying,
    verified_name character varying(255),
    verified_dob date,
    document_type character varying(50),
    last_error text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    didit_session_id character varying(255),
    person_public_id text,
    provider text DEFAULT 'stripe'::text NOT NULL,
    provider_session_id text,
    provider_identity_hash text,
    last_event_created_at timestamp with time zone,
    document_country character(2),
    CONSTRAINT chk_iv_status CHECK (((status)::text = ANY ((ARRAY['requires_input'::character varying, 'processing'::character varying, 'verified'::character varying, 'canceled'::character varying, 'pending'::character varying, 'failed'::character varying, 'duplicate'::character varying])::text[])))
);


ALTER TABLE public.identity_verifications OWNER TO baseline_fixture_owner;

--
-- Name: identity_verifications_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.identity_verifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.identity_verifications_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: identity_verifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.identity_verifications_id_seq OWNED BY public.identity_verifications.id;


--
-- Name: incident_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.incident_log (
    id bigint NOT NULL,
    type character varying(100) NOT NULL,
    severity character varying(20) NOT NULL,
    message text NOT NULL,
    details jsonb,
    created_at timestamp without time zone DEFAULT now(),
    resolved_at timestamp without time zone,
    resolution_notes text,
    dedupe_key character varying(128),
    occurrence_count integer DEFAULT 1 NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    acknowledged_at timestamp with time zone,
    acknowledged_by uuid,
    last_notified_at timestamp with time zone,
    notification_count integer DEFAULT 0 NOT NULL,
    notification_claimed_at timestamp with time zone,
    dispatch_lease_token uuid,
    dispatch_lease_until timestamp with time zone,
    commander_id uuid,
    verified_by uuid,
    verified_at timestamp with time zone
);


ALTER TABLE public.incident_log OWNER TO baseline_fixture_owner;

--
-- Name: incident_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.incident_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.incident_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: incident_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.incident_log_id_seq OWNED BY public.incident_log.id;


--
-- Name: incident_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.incident_notes (
    id bigint NOT NULL,
    incident_id bigint NOT NULL,
    author_user_id uuid,
    note text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT incident_notes_note_check CHECK (((char_length(note) >= 1) AND (char_length(note) <= 5000)))
);


ALTER TABLE public.incident_notes OWNER TO baseline_fixture_owner;

--
-- Name: incident_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.incident_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.incident_notes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: incident_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.incident_notes_id_seq OWNED BY public.incident_notes.id;


--
-- Name: incident_watermarks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.incident_watermarks (
    consumer text NOT NULL,
    watermark timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.incident_watermarks OWNER TO baseline_fixture_owner;

--
-- Name: instant_payouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.instant_payouts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    stripe_account_id character varying(255) NOT NULL,
    stripe_payout_id character varying(255),
    amount_cents integer NOT NULL,
    currency character varying(3) DEFAULT 'usd'::character varying NOT NULL,
    status character varying(32) DEFAULT 'requested'::character varying NOT NULL,
    failure_message text,
    idempotency_key character varying(255) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT instant_payouts_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT instant_payouts_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'pending'::character varying, 'in_transit'::character varying, 'paid'::character varying, 'failed'::character varying, 'canceled'::character varying])::text[])))
);


ALTER TABLE public.instant_payouts OWNER TO baseline_fixture_owner;

--
-- Name: intro_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.intro_requests (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    customer_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    job_description text NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    accepted_at timestamp with time zone,
    declined_at timestamp with time zone,
    contact_revealed_at timestamp with time zone,
    expires_at timestamp with time zone DEFAULT (now() + '48:00:00'::interval) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    scheduled_date date,
    customer_budget numeric(10,2),
    customer_phone_sent boolean DEFAULT false,
    helper_phone_sent boolean DEFAULT false
);


ALTER TABLE public.intro_requests OWNER TO baseline_fixture_owner;

--
-- Name: inventory_allocations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.inventory_allocations (
    id integer NOT NULL,
    inventory_receipt_id integer NOT NULL,
    pooled_order_id integer,
    participant_id integer,
    buyer_user_id uuid,
    buyer_business_id integer,
    allocated_qty integer NOT NULL,
    status character varying(30) DEFAULT 'pending'::character varying,
    release_method character varying(40) DEFAULT 'warehouse_pickup'::character varying,
    released_by uuid,
    released_at timestamp with time zone,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.inventory_allocations OWNER TO baseline_fixture_owner;

--
-- Name: inventory_allocations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.inventory_allocations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.inventory_allocations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: inventory_allocations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.inventory_allocations_id_seq OWNED BY public.inventory_allocations.id;


--
-- Name: inventory_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.inventory_receipts (
    id integer NOT NULL,
    reference character varying(40) NOT NULL,
    shipment_id integer,
    purchase_order_id integer,
    pooled_order_id integer,
    warehouse_id integer NOT NULL,
    status public.inventory_receipt_status DEFAULT 'expected'::public.inventory_receipt_status,
    expected_qty integer,
    received_qty integer DEFAULT 0,
    shortage_qty integer DEFAULT 0,
    damaged_qty integer DEFAULT 0,
    storage_location character varying(100),
    received_by uuid,
    received_at timestamp with time zone,
    reconciled_at timestamp with time zone,
    discrepancy_notes text,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.inventory_receipts OWNER TO baseline_fixture_owner;

--
-- Name: inventory_receipts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.inventory_receipts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.inventory_receipts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: inventory_receipts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.inventory_receipts_id_seq OWNED BY public.inventory_receipts.id;


--
-- Name: investigation_access_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investigation_access_grants (
    id bigint NOT NULL,
    investigation_ref text NOT NULL,
    requester_admin_id uuid NOT NULL,
    approver_admin_id uuid NOT NULL,
    purpose text NOT NULL,
    scope_user_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    decided_by uuid,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    revoke_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    grant_scope text DEFAULT 'user_investigation'::text NOT NULL,
    CONSTRAINT investigation_access_grants_grant_scope_check CHECK ((grant_scope = ANY (ARRAY['user_investigation'::text, 'fraud_analyst'::text]))),
    CONSTRAINT investigation_access_grants_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'revoked'::text, 'expired'::text]))),
    CONSTRAINT investigation_grants_no_self_approval CHECK ((requester_admin_id <> approver_admin_id)),
    CONSTRAINT investigation_grants_scope_bounded CHECK (((cardinality(scope_user_ids) >= 1) AND (cardinality(scope_user_ids) <= 25)))
);


ALTER TABLE public.investigation_access_grants OWNER TO baseline_fixture_owner;

--
-- Name: investigation_access_grants_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.investigation_access_grants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.investigation_access_grants_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: investigation_access_grants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.investigation_access_grants_id_seq OWNED BY public.investigation_access_grants.id;


--
-- Name: investment_agreement_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_agreement_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    opportunity_id uuid NOT NULL,
    version_number integer NOT NULL,
    content_hash character varying(128) NOT NULL,
    body text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_agreement_versions_version_number_check CHECK ((version_number >= 1))
);


ALTER TABLE public.investment_agreement_versions OWNER TO baseline_fixture_owner;

--
-- Name: investment_amendments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_amendments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    opportunity_id uuid NOT NULL,
    status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    changes jsonb DEFAULT '{}'::jsonb NOT NULL,
    previous_agreement_version_id uuid,
    new_agreement_version_id uuid,
    notice_sent_at timestamp with time zone,
    reconfirmation_deadline_at timestamp with time zone,
    created_by uuid NOT NULL,
    reviewed_by uuid,
    expected_version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    review_note text,
    CONSTRAINT investment_amendments_expected_version_check CHECK ((expected_version >= 1)),
    CONSTRAINT investment_amendments_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'proposed'::character varying, 'effective'::character varying, 'withdrawn'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.investment_amendments OWNER TO baseline_fixture_owner;

--
-- Name: investment_closing_approvals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_closing_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    opportunity_id uuid NOT NULL,
    stage character varying(20) NOT NULL,
    approver_user_id uuid NOT NULL,
    decision character varying(20) DEFAULT 'approved'::character varying NOT NULL,
    note text,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_closing_approvals_decision_check CHECK (((decision)::text = ANY ((ARRAY['approved'::character varying, 'rejected'::character varying])::text[]))),
    CONSTRAINT investment_closing_approvals_stage_check CHECK (((stage)::text = ANY ((ARRAY['review'::character varying, 'execution'::character varying])::text[])))
);


ALTER TABLE public.investment_closing_approvals OWNER TO baseline_fixture_owner;

--
-- Name: investment_commitment_lots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_commitment_lots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commitment_id uuid NOT NULL,
    lot_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_commitment_lots_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT investment_commitment_lots_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'released'::character varying, 'captured'::character varying])::text[])))
);


ALTER TABLE public.investment_commitment_lots OWNER TO baseline_fixture_owner;

--
-- Name: investment_commitments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_commitments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    opportunity_id uuid NOT NULL,
    application_id uuid,
    amount_cents bigint NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status character varying(32) DEFAULT 'reserved'::character varying NOT NULL,
    agreement_version_id uuid NOT NULL,
    agreement_version_number integer NOT NULL,
    credit_reservation_id uuid,
    journal_transaction_id uuid,
    credit_reference_rate numeric(18,6),
    eligibility_rechecked_at timestamp with time zone,
    idempotency_key character varying(160) NOT NULL,
    expected_version integer DEFAULT 1 NOT NULL,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_commitments_agreement_version_number_check CHECK ((agreement_version_number >= 1)),
    CONSTRAINT investment_commitments_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT investment_commitments_check CHECK ((((status)::text <> 'cancelled'::text) OR (cancelled_at IS NOT NULL))),
    CONSTRAINT investment_commitments_check1 CHECK ((((status)::text <> 'completed'::text) OR (completed_at IS NOT NULL))),
    CONSTRAINT investment_commitments_check2 CHECK ((((status)::text <> 'completed'::text) OR (journal_transaction_id IS NOT NULL))),
    CONSTRAINT investment_commitments_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT investment_commitments_expected_version_check CHECK ((expected_version >= 1)),
    CONSTRAINT investment_commitments_status_check CHECK (((status)::text = ANY ((ARRAY['reserved'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.investment_commitments OWNER TO baseline_fixture_owner;

--
-- Name: investment_distributions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_distributions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    opportunity_id uuid NOT NULL,
    position_id uuid,
    user_id uuid NOT NULL,
    settlement_id uuid,
    amount_cents bigint NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    journal_transaction_id uuid,
    lot_id uuid,
    idempotency_key character varying(160) NOT NULL,
    failure_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_distributions_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT investment_distributions_check CHECK ((((status)::text <> 'credited'::text) OR (journal_transaction_id IS NOT NULL))),
    CONSTRAINT investment_distributions_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT investment_distributions_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'credited'::character varying, 'failed'::character varying, 'reversed'::character varying])::text[])))
);


ALTER TABLE public.investment_distributions OWNER TO baseline_fixture_owner;

--
-- Name: investment_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    opportunity_id uuid NOT NULL,
    uploaded_by uuid NOT NULL,
    title character varying(255) NOT NULL,
    storage_ref character varying(512) NOT NULL,
    visibility character varying(20) DEFAULT 'committed'::character varying NOT NULL,
    confidential boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_documents_visibility_check CHECK (((visibility)::text = ANY ((ARRAY['public'::character varying, 'applicants'::character varying, 'committed'::character varying, 'reviewers'::character varying])::text[])))
);


ALTER TABLE public.investment_documents OWNER TO baseline_fixture_owner;

--
-- Name: investment_ledger_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_ledger_entries (
    id bigint NOT NULL,
    entry_type character varying(32) NOT NULL,
    category character varying(40) NOT NULL,
    opportunity_id uuid,
    commitment_id uuid,
    user_id uuid,
    amount_cents bigint NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    reference_type character varying(80),
    reference_id character varying(160),
    idempotency_key character varying(160) NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_ledger_entries_amount_cents_check CHECK ((amount_cents <> 0)),
    CONSTRAINT investment_ledger_entries_category_check CHECK (((category)::text = ANY ((ARRAY['pending_reservations'::character varying, 'cancelled_released'::character varying, 'completed_contributions'::character varying, 'proceeds_awaiting_release'::character varying, 'released_proceeds'::character varying, 'distributions'::character varying, 'corrections_reversals'::character varying])::text[]))),
    CONSTRAINT investment_ledger_entries_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT investment_ledger_entries_entry_type_check CHECK (((entry_type)::text = ANY ((ARRAY['reservation'::character varying, 'release'::character varying, 'completion'::character varying, 'proceeds_awaiting'::character varying, 'proceeds_released'::character varying, 'distribution_credit'::character varying, 'correction'::character varying, 'reversal'::character varying])::text[])))
);


ALTER TABLE public.investment_ledger_entries OWNER TO baseline_fixture_owner;

--
-- Name: investment_ledger_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.investment_ledger_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.investment_ledger_entries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: investment_ledger_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.investment_ledger_entries_id_seq OWNED BY public.investment_ledger_entries.id;


--
-- Name: investment_opportunities; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_opportunities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    created_by uuid NOT NULL,
    title character varying(255) NOT NULL,
    purpose text NOT NULL,
    target_cents bigint NOT NULL,
    minimum_cents bigint DEFAULT 0 NOT NULL,
    deadline_at timestamp with time zone NOT NULL,
    status character varying(32) DEFAULT 'draft'::character varying NOT NULL,
    structure character varying(32) DEFAULT 'revenue_share'::character varying NOT NULL,
    country_code character(2) DEFAULT 'US'::bpchar NOT NULL,
    valuation_rule text,
    use_of_proceeds text,
    intermediary_ref character varying(160),
    current_agreement_version_id uuid,
    closing_conditions jsonb DEFAULT '[]'::jsonb NOT NULL,
    closing_conditions_approved_at timestamp with time zone,
    closing_conditions_approved_by uuid,
    closed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    expected_version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    verification_summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    verified_at timestamp with time zone,
    verified_by uuid,
    published_at timestamp with time zone,
    CONSTRAINT investment_opportunities_check CHECK ((minimum_cents <= target_cents)),
    CONSTRAINT investment_opportunities_check1 CHECK ((((status)::text <> 'closed'::text) OR (closed_at IS NOT NULL))),
    CONSTRAINT investment_opportunities_check2 CHECK ((((status)::text <> 'cancelled'::text) OR (cancelled_at IS NOT NULL))),
    CONSTRAINT investment_opportunities_country_code_check CHECK ((country_code = 'US'::bpchar)),
    CONSTRAINT investment_opportunities_expected_version_check CHECK ((expected_version >= 1)),
    CONSTRAINT investment_opportunities_minimum_cents_check CHECK ((minimum_cents >= 0)),
    CONSTRAINT investment_opportunities_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'submitted'::character varying, 'under_review'::character varying, 'approved'::character varying, 'published'::character varying, 'paused'::character varying, 'closing'::character varying, 'closed'::character varying, 'cancelled'::character varying, 'withdrawn'::character varying, 'unsuccessful'::character varying])::text[]))),
    CONSTRAINT investment_opportunities_structure_check CHECK (((structure)::text = 'revenue_share'::text)),
    CONSTRAINT investment_opportunities_target_cents_check CHECK ((target_cents > 0)),
    CONSTRAINT investment_opportunities_unsuccessful_check CHECK ((((status)::text <> 'unsuccessful'::text) OR (cancelled_at IS NOT NULL)))
);


ALTER TABLE public.investment_opportunities OWNER TO baseline_fixture_owner;

--
-- Name: investment_opportunity_questions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_opportunity_questions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    opportunity_id uuid NOT NULL,
    user_id uuid NOT NULL,
    question text NOT NULL,
    answer text,
    answered_by uuid,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_opportunity_questions_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'answered'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.investment_opportunity_questions OWNER TO baseline_fixture_owner;

--
-- Name: investment_opportunity_updates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_opportunity_updates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    opportunity_id uuid NOT NULL,
    title character varying(255) NOT NULL,
    body text NOT NULL,
    status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    due_at timestamp with time zone,
    published_at timestamp with time zone,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_opportunity_updates_check CHECK ((((status)::text <> 'published'::text) OR (published_at IS NOT NULL))),
    CONSTRAINT investment_opportunity_updates_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'published'::character varying, 'overdue'::character varying])::text[])))
);


ALTER TABLE public.investment_opportunity_updates OWNER TO baseline_fixture_owner;

--
-- Name: investment_participation_applications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_participation_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    opportunity_id uuid NOT NULL,
    status character varying(32) DEFAULT 'draft'::character varying NOT NULL,
    identity_verified boolean DEFAULT false NOT NULL,
    authority_verified boolean DEFAULT false NOT NULL,
    eligibility jsonb DEFAULT '{}'::jsonb NOT NULL,
    agreement_version_id uuid,
    agreement_accepted_at timestamp with time zone,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_note text,
    idempotency_key character varying(160) NOT NULL,
    expected_version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_participation_applications_check CHECK ((((status)::text <> 'approved'::text) OR (identity_verified AND authority_verified))),
    CONSTRAINT investment_participation_applications_check1 CHECK (((agreement_accepted_at IS NULL) OR (agreement_version_id IS NOT NULL))),
    CONSTRAINT investment_participation_applications_expected_version_check CHECK ((expected_version >= 1)),
    CONSTRAINT investment_participation_applications_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'submitted'::character varying, 'under_review'::character varying, 'needs_information'::character varying, 'approved'::character varying, 'rejected'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.investment_participation_applications OWNER TO baseline_fixture_owner;

--
-- Name: investment_positions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_positions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    opportunity_id uuid NOT NULL,
    commitment_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    agreement_version_id uuid NOT NULL,
    agreement_version_number integer NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    acquired_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_positions_agreement_version_number_check CHECK ((agreement_version_number >= 1)),
    CONSTRAINT investment_positions_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT investment_positions_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT investment_positions_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'exited'::character varying, 'written_off'::character varying])::text[])))
);


ALTER TABLE public.investment_positions OWNER TO baseline_fixture_owner;

--
-- Name: investment_proceeds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_proceeds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    opportunity_id uuid NOT NULL,
    settlement_id uuid,
    amount_cents bigint NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status character varying(20) DEFAULT 'awaiting_release'::character varying NOT NULL,
    released_at timestamp with time zone,
    released_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_proceeds_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT investment_proceeds_check CHECK ((((status)::text <> 'released'::text) OR (released_at IS NOT NULL))),
    CONSTRAINT investment_proceeds_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT investment_proceeds_status_check CHECK (((status)::text = ANY ((ARRAY['awaiting_release'::character varying, 'released'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.investment_proceeds OWNER TO baseline_fixture_owner;

--
-- Name: investment_settlements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investment_settlements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    opportunity_id uuid NOT NULL,
    commitment_id uuid,
    kind character varying(32) NOT NULL,
    status character varying(40) DEFAULT 'pending_partner_confirmation'::character varying NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    credit_reference_rate numeric(18,6),
    partner_ref character varying(160),
    note text,
    created_by uuid,
    confirmed_at timestamp with time zone,
    released_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investment_settlements_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT investment_settlements_check CHECK ((((status)::text <> 'confirmed'::text) OR (confirmed_at IS NOT NULL))),
    CONSTRAINT investment_settlements_check1 CHECK ((((status)::text <> 'released'::text) OR (released_at IS NOT NULL))),
    CONSTRAINT investment_settlements_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT investment_settlements_kind_check CHECK (((kind)::text = ANY ((ARRAY['escrow_expectation'::character varying, 'proceeds_release'::character varying, 'distribution'::character varying])::text[]))),
    CONSTRAINT investment_settlements_status_check CHECK (((status)::text = ANY ((ARRAY['pending_partner_confirmation'::character varying, 'confirmed'::character varying, 'released'::character varying, 'cancelled'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.investment_settlements OWNER TO baseline_fixture_owner;

--
-- Name: investor_admissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investor_admissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invitation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    email character varying(255) NOT NULL,
    status character varying(24) DEFAULT 'pending_review'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investor_admissions_status_check CHECK (((status)::text = ANY ((ARRAY['pending_review'::character varying, 'approved'::character varying, 'rejected'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.investor_admissions OWNER TO baseline_fixture_owner;

--
-- Name: investor_invitations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investor_invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email character varying(255) NOT NULL,
    invite_code_hash character(64) NOT NULL,
    proof_hash character(64),
    proof_expires_at timestamp with time zone,
    verification_code_hash character(64),
    verification_expires_at timestamp with time zone,
    verification_sent_at timestamp with time zone,
    invite_attempts integer DEFAULT 0 NOT NULL,
    verification_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    expires_at timestamp with time zone NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    consumed_at timestamp with time zone,
    accepted_by_user_id uuid,
    CONSTRAINT investor_invitations_email_normalized CHECK (((email)::text = lower(TRIM(BOTH FROM email))))
);


ALTER TABLE public.investor_invitations OWNER TO baseline_fixture_owner;

--
-- Name: investor_reporting_audience_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investor_reporting_audience_events (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    grant_id bigint NOT NULL,
    kind character varying(16) NOT NULL,
    datasets jsonb DEFAULT '[]'::jsonb NOT NULL,
    entity_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    reason_code character varying(80),
    decision_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT investor_reporting_audience_events_kind_check CHECK (((kind)::text = ANY ((ARRAY['granted'::character varying, 'changed'::character varying, 'removed'::character varying, 'suspended'::character varying, 'reinstated'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.investor_reporting_audience_events OWNER TO baseline_fixture_owner;

--
-- Name: investor_reporting_audience_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.investor_reporting_audience_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.investor_reporting_audience_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: investor_reporting_audiences; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.investor_reporting_audiences (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    grant_id bigint NOT NULL,
    audience_key character varying(160) NOT NULL,
    datasets text[] DEFAULT ARRAY['overview'::text] NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    entity_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
    opportunity_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    CONSTRAINT investor_reporting_audiences_audience_key CHECK (((length(btrim((audience_key)::text)) >= 1) AND (length(btrim((audience_key)::text)) <= 160))),
    CONSTRAINT investor_reporting_audiences_datasets_nonempty CHECK ((cardinality(datasets) > 0)),
    CONSTRAINT investor_reporting_audiences_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying, 'revoked'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.investor_reporting_audiences OWNER TO baseline_fixture_owner;

--
-- Name: invoice_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.invoice_audit_log (
    id bigint NOT NULL,
    invoice_id bigint NOT NULL,
    previous_status character varying(50),
    new_status character varying(50) NOT NULL,
    changed_by uuid,
    changed_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    change_reason text
);


ALTER TABLE public.invoice_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: invoice_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.invoice_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.invoice_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: invoice_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.invoice_audit_log_id_seq OWNED BY public.invoice_audit_log.id;


--
-- Name: invoice_delivery_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.invoice_delivery_log (
    id bigint NOT NULL,
    invoice_id bigint NOT NULL,
    delivery_method character varying(50) NOT NULL,
    recipient_email character varying(255),
    sender_email character varying(255),
    sent_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    read_at timestamp without time zone,
    delivery_status character varying(50) DEFAULT 'pending'::character varying,
    email_sent_at timestamp without time zone,
    email_delivery_errors text,
    CONSTRAINT invoice_delivery_log_delivery_method_check CHECK (((delivery_method)::text = ANY ((ARRAY['in_platform'::character varying, 'email'::character varying])::text[]))),
    CONSTRAINT invoice_delivery_log_delivery_status_check CHECK (((delivery_status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'failed'::character varying, 'delivered'::character varying])::text[])))
);


ALTER TABLE public.invoice_delivery_log OWNER TO baseline_fixture_owner;

--
-- Name: invoice_delivery_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.invoice_delivery_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.invoice_delivery_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: invoice_delivery_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.invoice_delivery_log_id_seq OWNED BY public.invoice_delivery_log.id;


--
-- Name: invoice_idempotency_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.invoice_idempotency_log (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    idempotency_key uuid NOT NULL,
    resource_type character varying(50) NOT NULL,
    resource_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.invoice_idempotency_log OWNER TO baseline_fixture_owner;

--
-- Name: TABLE invoice_idempotency_log; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.invoice_idempotency_log IS 'Tracks idempotency keys per user to prevent replay attacks across different users';


--
-- Name: invoice_idempotency_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.invoice_idempotency_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.invoice_idempotency_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: invoice_idempotency_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.invoice_idempotency_log_id_seq OWNED BY public.invoice_idempotency_log.id;


--
-- Name: job_change_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_change_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    thread_id uuid NOT NULL,
    version integer NOT NULL,
    parent_id uuid,
    proposed_by uuid NOT NULL,
    description text NOT NULL,
    line_items jsonb,
    price_change_cents bigint DEFAULT 0 NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    applied_job_value_cents bigint,
    payment_adjustment jsonb,
    client_request_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    agreement_id uuid,
    CONSTRAINT job_change_requests_client_request_id_check CHECK (((client_request_id IS NULL) OR (char_length(client_request_id) <= 100))),
    CONSTRAINT job_change_requests_description_check CHECK (((char_length(description) >= 10) AND (char_length(description) <= 4000))),
    CONSTRAINT job_change_requests_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'countered'::text, 'accepted'::text, 'declined'::text, 'withdrawn'::text]))),
    CONSTRAINT job_change_requests_version_check CHECK ((version >= 1))
);


ALTER TABLE public.job_change_requests OWNER TO baseline_fixture_owner;

--
-- Name: job_checklist_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_checklist_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    job_id uuid,
    kind text NOT NULL,
    label text NOT NULL,
    detail text,
    done boolean DEFAULT false NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT job_checklist_items_detail_check CHECK (((detail IS NULL) OR (char_length(detail) <= 1000))),
    CONSTRAINT job_checklist_items_kind_check CHECK ((kind = ANY (ARRAY['parts_ordered'::text, 'arrival_time'::text, 'completion_photo'::text, 'note'::text]))),
    CONSTRAINT job_checklist_items_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 300)))
);


ALTER TABLE public.job_checklist_items OWNER TO baseline_fixture_owner;

--
-- Name: job_creation_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_creation_requests (
    client_id uuid NOT NULL,
    client_request_id uuid NOT NULL,
    request_hash character(64) NOT NULL,
    job_id uuid,
    match_count integer,
    notify_count integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_creation_requests_match_count_check CHECK ((match_count >= 0)),
    CONSTRAINT job_creation_requests_notify_count_check CHECK ((notify_count >= 0)),
    CONSTRAINT job_creation_requests_request_hash_check CHECK ((request_hash ~ '^[a-f0-9]{64}$'::text))
);


ALTER TABLE public.job_creation_requests OWNER TO baseline_fixture_owner;

--
-- Name: job_credit_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_credit_payments (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    credit_hold_id uuid NOT NULL,
    amount_minor bigint NOT NULL,
    currency character(3) NOT NULL,
    settlement_amount_minor bigint NOT NULL,
    settlement_currency character(3) NOT NULL,
    fx_quote_id uuid,
    platform_fee_minor bigint DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'held'::character varying NOT NULL,
    captured_at timestamp with time zone,
    released_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    refunded_minor bigint DEFAULT 0 NOT NULL,
    CONSTRAINT job_credit_payments_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT job_credit_payments_platform_fee_minor_check CHECK ((platform_fee_minor >= 0)),
    CONSTRAINT job_credit_payments_refunded_minor_check CHECK ((refunded_minor >= 0)),
    CONSTRAINT job_credit_payments_settlement_amount_minor_check CHECK ((settlement_amount_minor > 0)),
    CONSTRAINT job_credit_payments_status_check CHECK (((status)::text = ANY ((ARRAY['held'::character varying, 'captured'::character varying, 'released'::character varying, 'superseded'::character varying])::text[])))
);


ALTER TABLE public.job_credit_payments OWNER TO baseline_fixture_owner;

--
-- Name: job_credit_payments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.job_credit_payments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.job_credit_payments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: job_credit_payments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.job_credit_payments_id_seq OWNED BY public.job_credit_payments.id;


--
-- Name: job_drafts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_drafts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id uuid NOT NULL,
    wizard_step integer DEFAULT 1 NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.job_drafts OWNER TO baseline_fixture_owner;

--
-- Name: job_event_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_event_outbox (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    event_type character varying(60) NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    coalesce_key character varying(200),
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_at timestamp with time zone,
    lease_token uuid,
    last_error text,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_event_outbox_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sending'::character varying, 'sent'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.job_event_outbox OWNER TO baseline_fixture_owner;

--
-- Name: job_event_outbox_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.job_event_outbox ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.job_event_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: job_exceptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_exceptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    raised_by uuid NOT NULL,
    routed_to uuid,
    kind text NOT NULL,
    category text NOT NULL,
    severity text DEFAULT 'normal'::text NOT NULL,
    description text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    resolution text,
    request_id text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    acknowledged_at timestamp with time zone,
    resolved_at timestamp with time zone,
    CONSTRAINT job_exceptions_description_check CHECK (((char_length(description) >= 5) AND (char_length(description) <= 2000))),
    CONSTRAINT job_exceptions_kind_check CHECK ((kind = ANY (ARRAY['exception'::text, 'missing_instruction'::text, 'incident'::text, 'access_denied'::text, 'reassignment_request'::text]))),
    CONSTRAINT job_exceptions_resolution_check CHECK (((resolution IS NULL) OR ((char_length(resolution) >= 1) AND (char_length(resolution) <= 1000)))),
    CONSTRAINT job_exceptions_severity_check CHECK ((severity = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'critical'::text]))),
    CONSTRAINT job_exceptions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'resolved'::text, 'dismissed'::text])))
);


ALTER TABLE public.job_exceptions OWNER TO baseline_fixture_owner;

--
-- Name: job_handbacks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_handbacks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    bid_id uuid,
    appointment_id bigint,
    reason_code text NOT NULL,
    note text,
    reopened_bid_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_handbacks_note_check CHECK (((note IS NULL) OR (char_length(note) <= 1000))),
    CONSTRAINT job_handbacks_reason_code_check CHECK ((reason_code = ANY (ARRAY['schedule_conflict'::text, 'illness'::text, 'outside_skills'::text, 'travel'::text, 'other'::text]))),
    CONSTRAINT job_handbacks_reopened_bid_count_check CHECK ((reopened_bid_count >= 0))
);


ALTER TABLE public.job_handbacks OWNER TO baseline_fixture_owner;

--
-- Name: job_kit_definitions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_kit_definitions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_type character varying(100) NOT NULL,
    sku character varying(50) NOT NULL,
    quantity smallint DEFAULT 1 NOT NULL,
    notes text,
    sort_order smallint DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT job_kit_definitions_quantity_check CHECK ((quantity > 0))
);


ALTER TABLE public.job_kit_definitions OWNER TO baseline_fixture_owner;

--
-- Name: job_matches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_matches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    match_score numeric(5,2) DEFAULT 0 NOT NULL,
    score_breakdown jsonb DEFAULT '{}'::jsonb,
    notified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.job_matches OWNER TO baseline_fixture_owner;

--
-- Name: job_no_show_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_no_show_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    reporter_id uuid NOT NULL,
    subject_id uuid NOT NULL,
    reason text,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_no_show_reports_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'rejected'::text, 'superseded'::text])))
);


ALTER TABLE public.job_no_show_reports OWNER TO baseline_fixture_owner;

--
-- Name: job_payment_reauthorizations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_payment_reauthorizations (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    payment_id integer,
    change_order_id uuid,
    requested_by uuid,
    method text NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempt integer NOT NULL,
    amount_cents integer NOT NULL,
    previous_authorized_cents integer,
    stripe_payment_intent_id text,
    stripe_account_id text,
    previous_payment_intent_id text,
    previous_intent_canceled_at timestamp with time zone,
    credit_hold_id uuid,
    failure_code text,
    failure_message text,
    expires_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    charge_model character varying(20) DEFAULT 'direct'::character varying NOT NULL,
    CONSTRAINT job_payment_reauthorizations_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT job_payment_reauthorizations_attempt_check CHECK ((attempt > 0)),
    CONSTRAINT job_payment_reauthorizations_kind_check CHECK ((kind = ANY (ARRAY['replacement'::text, 'reprice'::text, 'credit_hold'::text]))),
    CONSTRAINT job_payment_reauthorizations_method_check CHECK ((method = ANY (ARRAY['card'::text, 'credit'::text]))),
    CONSTRAINT job_payment_reauthorizations_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'authorized'::text, 'failed'::text, 'canceled'::text, 'expired'::text])))
);


ALTER TABLE public.job_payment_reauthorizations OWNER TO baseline_fixture_owner;

--
-- Name: job_payment_reauthorizations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.job_payment_reauthorizations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.job_payment_reauthorizations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: job_payment_reauthorizations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.job_payment_reauthorizations_id_seq OWNED BY public.job_payment_reauthorizations.id;


--
-- Name: job_rail_switch_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_rail_switch_requests (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    from_rail public.job_payment_rail NOT NULL,
    to_rail public.job_payment_rail NOT NULL,
    requested_by uuid NOT NULL,
    responded_by uuid,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    offline_ack_requester boolean DEFAULT false NOT NULL,
    offline_ack_responder boolean DEFAULT false NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    responded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_rail_switch_requests_check CHECK ((from_rail <> to_rail)),
    CONSTRAINT job_rail_switch_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'declined'::character varying, 'canceled'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.job_rail_switch_requests OWNER TO baseline_fixture_owner;

--
-- Name: job_rail_switch_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.job_rail_switch_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.job_rail_switch_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: job_rail_switch_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.job_rail_switch_requests_id_seq OWNED BY public.job_rail_switch_requests.id;


--
-- Name: job_reschedule_proposals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_reschedule_proposals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    proposed_by uuid NOT NULL,
    proposed_time timestamp with time zone NOT NULL,
    previous_time timestamp with time zone,
    reason text,
    status text DEFAULT 'proposed'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_reschedule_proposals_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 1000))),
    CONSTRAINT job_reschedule_proposals_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'accepted'::text, 'declined'::text, 'withdrawn'::text, 'superseded'::text])))
);


ALTER TABLE public.job_reschedule_proposals OWNER TO baseline_fixture_owner;

--
-- Name: job_revisions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_revisions (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    version integer NOT NULL,
    revision integer NOT NULL,
    is_material boolean DEFAULT false NOT NULL,
    source character varying(20) NOT NULL,
    actor_id uuid,
    actor_role character varying(30),
    reason text,
    changes jsonb NOT NULL,
    snapshot jsonb,
    request_id character varying(120),
    idempotency_key uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    private_stripped_at timestamp with time zone,
    CONSTRAINT job_revisions_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 1000))),
    CONSTRAINT job_revisions_source_check CHECK (((source)::text = ANY ((ARRAY['owner'::character varying, 'admin'::character varying, 'rollback'::character varying, 'change_order'::character varying, 'system'::character varying])::text[])))
)
PARTITION BY RANGE (created_at);


ALTER TABLE public.job_revisions OWNER TO baseline_fixture_owner;

--
-- Name: job_revisions_2026_12; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_revisions_2026_12 (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    version integer NOT NULL,
    revision integer NOT NULL,
    is_material boolean DEFAULT false NOT NULL,
    source character varying(20) NOT NULL,
    actor_id uuid,
    actor_role character varying(30),
    reason text,
    changes jsonb NOT NULL,
    snapshot jsonb,
    request_id character varying(120),
    idempotency_key uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    private_stripped_at timestamp with time zone,
    CONSTRAINT job_revisions_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 1000))),
    CONSTRAINT job_revisions_source_check CHECK (((source)::text = ANY ((ARRAY['owner'::character varying, 'admin'::character varying, 'rollback'::character varying, 'change_order'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.job_revisions_2026_12 OWNER TO baseline_fixture_owner;

--
-- Name: job_revisions_2027_01; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_revisions_2027_01 (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    version integer NOT NULL,
    revision integer NOT NULL,
    is_material boolean DEFAULT false NOT NULL,
    source character varying(20) NOT NULL,
    actor_id uuid,
    actor_role character varying(30),
    reason text,
    changes jsonb NOT NULL,
    snapshot jsonb,
    request_id character varying(120),
    idempotency_key uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    private_stripped_at timestamp with time zone,
    CONSTRAINT job_revisions_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 1000))),
    CONSTRAINT job_revisions_source_check CHECK (((source)::text = ANY ((ARRAY['owner'::character varying, 'admin'::character varying, 'rollback'::character varying, 'change_order'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.job_revisions_2027_01 OWNER TO baseline_fixture_owner;

--
-- Name: job_revisions_2027_02; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_revisions_2027_02 (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    version integer NOT NULL,
    revision integer NOT NULL,
    is_material boolean DEFAULT false NOT NULL,
    source character varying(20) NOT NULL,
    actor_id uuid,
    actor_role character varying(30),
    reason text,
    changes jsonb NOT NULL,
    snapshot jsonb,
    request_id character varying(120),
    idempotency_key uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    private_stripped_at timestamp with time zone,
    CONSTRAINT job_revisions_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 1000))),
    CONSTRAINT job_revisions_source_check CHECK (((source)::text = ANY ((ARRAY['owner'::character varying, 'admin'::character varying, 'rollback'::character varying, 'change_order'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.job_revisions_2027_02 OWNER TO baseline_fixture_owner;

--
-- Name: job_revisions_2027_03; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_revisions_2027_03 (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    version integer NOT NULL,
    revision integer NOT NULL,
    is_material boolean DEFAULT false NOT NULL,
    source character varying(20) NOT NULL,
    actor_id uuid,
    actor_role character varying(30),
    reason text,
    changes jsonb NOT NULL,
    snapshot jsonb,
    request_id character varying(120),
    idempotency_key uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    private_stripped_at timestamp with time zone,
    CONSTRAINT job_revisions_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 1000))),
    CONSTRAINT job_revisions_source_check CHECK (((source)::text = ANY ((ARRAY['owner'::character varying, 'admin'::character varying, 'rollback'::character varying, 'change_order'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.job_revisions_2027_03 OWNER TO baseline_fixture_owner;

--
-- Name: job_revisions_default; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_revisions_default (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    version integer NOT NULL,
    revision integer NOT NULL,
    is_material boolean DEFAULT false NOT NULL,
    source character varying(20) NOT NULL,
    actor_id uuid,
    actor_role character varying(30),
    reason text,
    changes jsonb NOT NULL,
    snapshot jsonb,
    request_id character varying(120),
    idempotency_key uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    private_stripped_at timestamp with time zone,
    CONSTRAINT job_revisions_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 1000))),
    CONSTRAINT job_revisions_source_check CHECK (((source)::text = ANY ((ARRAY['owner'::character varying, 'admin'::character varying, 'rollback'::character varying, 'change_order'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.job_revisions_default OWNER TO baseline_fixture_owner;

--
-- Name: job_revisions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.job_revisions ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.job_revisions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: job_sweep_cursors; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_sweep_cursors (
    job_name text NOT NULL,
    last_id bigint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.job_sweep_cursors OWNER TO baseline_fixture_owner;

--
-- Name: job_tips; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_tips (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    rail public.job_payment_rail NOT NULL,
    amount_minor bigint NOT NULL,
    currency character(3) NOT NULL,
    processing_cost_minor bigint DEFAULT 0 NOT NULL,
    platform_fee_minor bigint DEFAULT 0 NOT NULL,
    helper_net_minor bigint NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    stripe_payment_intent_id character varying(255),
    credit_hold_id uuid,
    idempotency_key character varying(160) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_tips_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT job_tips_helper_net_minor_check CHECK ((helper_net_minor >= 0)),
    CONSTRAINT job_tips_platform_fee_minor_check CHECK ((platform_fee_minor = 0)),
    CONSTRAINT job_tips_processing_cost_minor_check CHECK ((processing_cost_minor >= 0)),
    CONSTRAINT job_tips_rail_check CHECK ((rail = ANY (ARRAY['stripe'::public.job_payment_rail, 'credit'::public.job_payment_rail]))),
    CONSTRAINT job_tips_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'canceled'::character varying])::text[])))
);


ALTER TABLE public.job_tips OWNER TO baseline_fixture_owner;

--
-- Name: job_tips_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.job_tips_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.job_tips_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: job_tips_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.job_tips_id_seq OWNED BY public.job_tips.id;


--
-- Name: job_user_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.job_user_reports (
    id bigint NOT NULL,
    reporter_id uuid NOT NULL,
    reported_user_id uuid NOT NULL,
    reason character varying(50) NOT NULL,
    description text NOT NULL,
    evidence_urls text[],
    job_id uuid,
    conversation_id uuid,
    status character varying(20) DEFAULT 'submitted'::character varying,
    admin_notes text,
    reviewed_by uuid,
    resolution character varying(50),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    resolved_at timestamp without time zone,
    client_request_id uuid
);


ALTER TABLE public.job_user_reports OWNER TO baseline_fixture_owner;

--
-- Name: job_user_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.job_user_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.job_user_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: job_user_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.job_user_reports_id_seq OWNED BY public.job_user_reports.id;


--
-- Name: jurisdiction_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.jurisdiction_rules (
    code text NOT NULL,
    activity_basis text NOT NULL,
    offers_basis text NOT NULL,
    sale_share_control boolean DEFAULT false NOT NULL,
    reviewed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    b2b_email_basis text DEFAULT 'unset'::text NOT NULL,
    b2b_sole_trader_email_basis text DEFAULT 'unset'::text NOT NULL,
    b2b_phone_basis text DEFAULT 'unset'::text NOT NULL,
    b2b_requires_postal_address boolean DEFAULT true NOT NULL,
    b2b_requires_art14_notice boolean DEFAULT false NOT NULL,
    b2b_law text,
    b2b_rules_reviewed_at timestamp with time zone,
    b2b_rules_legal_ref text,
    CONSTRAINT jurisdiction_rules_activity_basis_check CHECK ((activity_basis = ANY (ARRAY['notice'::text, 'consent'::text]))),
    CONSTRAINT jurisdiction_rules_b2b_basis_check CHECK (((b2b_email_basis = ANY (ARRAY['unset'::text, 'prohibited'::text, 'consent'::text, 'implied_or_consent'::text, 'opt_out'::text])) AND (b2b_sole_trader_email_basis = ANY (ARRAY['unset'::text, 'prohibited'::text, 'consent'::text, 'implied_or_consent'::text, 'opt_out'::text])) AND (b2b_phone_basis = ANY (ARRAY['unset'::text, 'prohibited'::text, 'consent'::text, 'implied_or_consent'::text, 'opt_out'::text])))),
    CONSTRAINT jurisdiction_rules_b2b_review_check CHECK (((b2b_rules_reviewed_at IS NULL) OR (b2b_rules_legal_ref IS NOT NULL))),
    CONSTRAINT jurisdiction_rules_offers_basis_check CHECK ((offers_basis = ANY (ARRAY['notice'::text, 'consent'::text])))
);


ALTER TABLE public.jurisdiction_rules OWNER TO baseline_fixture_owner;

--
-- Name: knowledge_base_articles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.knowledge_base_articles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    category_id uuid NOT NULL,
    title character varying(500) NOT NULL,
    slug character varying(500) NOT NULL,
    content text NOT NULL,
    excerpt text,
    author_id uuid,
    keywords text[],
    language character varying(10) DEFAULT 'en'::character varying,
    is_published boolean DEFAULT false,
    is_featured boolean DEFAULT false,
    view_count integer DEFAULT 0,
    helpful_count integer DEFAULT 0,
    unhelpful_count integer DEFAULT 0,
    estimated_read_time_minutes integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    published_at timestamp without time zone
);


ALTER TABLE public.knowledge_base_articles OWNER TO baseline_fixture_owner;

--
-- Name: knowledge_base_categories; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.knowledge_base_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    category_name character varying(100) NOT NULL,
    slug character varying(100) NOT NULL,
    description text,
    display_order integer DEFAULT 0,
    is_public boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.knowledge_base_categories OWNER TO baseline_fixture_owner;

--
-- Name: knowledge_base_feedback; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.knowledge_base_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    article_id uuid NOT NULL,
    user_id uuid,
    helpful boolean,
    comment text,
    email character varying(255),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.knowledge_base_feedback OWNER TO baseline_fixture_owner;

--
-- Name: knowledge_base_search_index; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.knowledge_base_search_index (
    id bigint NOT NULL,
    article_id uuid NOT NULL,
    business_id integer NOT NULL,
    search_text text,
    last_indexed timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.knowledge_base_search_index OWNER TO baseline_fixture_owner;

--
-- Name: knowledge_base_search_index_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.knowledge_base_search_index_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.knowledge_base_search_index_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: knowledge_base_search_index_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.knowledge_base_search_index_id_seq OWNED BY public.knowledge_base_search_index.id;


--
-- Name: languages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.languages (
    code character varying(16) NOT NULL,
    display_name text NOT NULL,
    native_name text NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    is_ui_locale boolean DEFAULT false NOT NULL,
    is_runtime_locale boolean DEFAULT true NOT NULL,
    fallback_language_code character varying(16),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.languages OWNER TO baseline_fixture_owner;

--
-- Name: le_alert_acks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_alert_acks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    alert_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.le_alert_acks OWNER TO baseline_fixture_owner;

--
-- Name: le_appointments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_appointments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    offering_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    slot_id uuid,
    consent_id uuid,
    status text DEFAULT 'booked'::text NOT NULL,
    reason_ciphertext text,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    CONSTRAINT le_appointments_quantity_check CHECK (((quantity >= 1) AND (quantity <= 1000))),
    CONSTRAINT le_appointments_status_check CHECK ((status = ANY (ARRAY['booked'::text, 'cancelled'::text, 'completed'::text, 'no_show'::text])))
);


ALTER TABLE public.le_appointments OWNER TO baseline_fixture_owner;

--
-- Name: le_audit_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_audit_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_user_id uuid,
    entity_kind text NOT NULL,
    entity_id uuid NOT NULL,
    action text NOT NULL,
    amount_minor bigint,
    currency_code character(3),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.le_audit_events OWNER TO baseline_fixture_owner;

--
-- Name: le_capacity_slots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_capacity_slots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    offering_id uuid NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    capacity integer NOT NULL,
    booked_count integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_capacity_slots_booked_count_check CHECK ((booked_count >= 0)),
    CONSTRAINT le_capacity_slots_capacity_check CHECK ((capacity > 0)),
    CONSTRAINT le_capacity_slots_check CHECK ((ends_at > starts_at)),
    CONSTRAINT le_capacity_slots_check1 CHECK ((booked_count <= capacity)),
    CONSTRAINT le_capacity_slots_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);


ALTER TABLE public.le_capacity_slots OWNER TO baseline_fixture_owner;

--
-- Name: le_care_plans; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_care_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    offering_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    consent_id uuid,
    charge_id uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    needs_ciphertext text,
    review_on date,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_care_plans_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'paused'::text, 'closed'::text, 'cancelled'::text])))
);


ALTER TABLE public.le_care_plans OWNER TO baseline_fixture_owner;

--
-- Name: le_charges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_charges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    offering_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    meter_account_id uuid,
    appointment_id uuid,
    subsidy_id uuid,
    kind text NOT NULL,
    amount_minor bigint NOT NULL,
    subsidy_minor bigint DEFAULT 0 NOT NULL,
    due_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    tariff_snapshot_minor bigint,
    usage_quantity integer,
    status text DEFAULT 'due'::text NOT NULL,
    settlement_kind text,
    receipt_ref text,
    settled_by uuid,
    settled_at timestamp with time zone,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    milestone_id uuid,
    savings_plan_id uuid,
    savings_minor bigint DEFAULT 0 NOT NULL,
    CONSTRAINT le_charges_amount_minor_check CHECK ((amount_minor >= 0)),
    CONSTRAINT le_charges_check CHECK ((subsidy_minor <= amount_minor)),
    CONSTRAINT le_charges_check2 CHECK (((status <> 'paid'::text) OR (settlement_kind IS NOT NULL))),
    CONSTRAINT le_charges_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_charges_due_math_check CHECK ((((subsidy_minor + savings_minor) <= amount_minor) AND (due_minor = ((amount_minor - subsidy_minor) - savings_minor)))),
    CONSTRAINT le_charges_due_minor_check CHECK ((due_minor >= 0)),
    CONSTRAINT le_charges_kind_check CHECK ((kind = ANY (ARRAY['utility_bill'::text, 'education_fee'::text, 'pharmacy'::text, 'health_fee'::text, 'childcare_fee'::text, 'rent'::text, 'construction_milestone'::text, 'materials'::text, 'farm_input'::text, 'produce'::text, 'storage_fee'::text, 'group_buy'::text, 'civic_ticket'::text, 'hall_fee'::text, 'permit_fee'::text, 'elder_care_fee'::text, 'caregiver_fee'::text, 'funeral_fee'::text, 'cemetery_fee'::text, 'funeral_savings_contribution'::text]))),
    CONSTRAINT le_charges_savings_minor_check CHECK ((savings_minor >= 0)),
    CONSTRAINT le_charges_settlement_kind_check CHECK (((settlement_kind IS NULL) OR (settlement_kind = ANY (ARRAY['cash_attested'::text, 'subsidy_zero_due'::text, 'savings_zero_due'::text, 'waived'::text])))),
    CONSTRAINT le_charges_status_check CHECK ((status = ANY (ARRAY['due'::text, 'paid'::text, 'waived'::text, 'refunded'::text, 'cancelled'::text]))),
    CONSTRAINT le_charges_subsidy_minor_check CHECK ((subsidy_minor >= 0)),
    CONSTRAINT le_charges_tariff_snapshot_minor_check CHECK (((tariff_snapshot_minor IS NULL) OR (tariff_snapshot_minor >= 0))),
    CONSTRAINT le_charges_usage_quantity_check CHECK (((usage_quantity IS NULL) OR (usage_quantity >= 0)))
);


ALTER TABLE public.le_charges OWNER TO baseline_fixture_owner;

--
-- Name: le_consent_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_consent_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    offering_id uuid NOT NULL,
    consent_kind text NOT NULL,
    consent_version_code text DEFAULT 'v1'::text NOT NULL,
    status text DEFAULT 'granted'::text NOT NULL,
    detail_ciphertext text,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_consent_records_consent_kind_check CHECK ((consent_kind = ANY (ARRAY['health_care'::text, 'pharmacy'::text, 'education'::text, 'utility'::text, 'childcare'::text, 'housing'::text, 'agriculture'::text, 'safety'::text, 'civic'::text, 'elder_care'::text, 'funeral'::text]))),
    CONSTRAINT le_consent_records_status_check CHECK ((status = ANY (ARRAY['granted'::text, 'revoked'::text])))
);


ALTER TABLE public.le_consent_records OWNER TO baseline_fixture_owner;

--
-- Name: le_contract_milestones; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_contract_milestones (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    offering_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    subsidy_id uuid,
    charge_id uuid,
    amount_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    detail_ciphertext text,
    due_on date,
    confirmed_at timestamp with time zone,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_contract_milestones_amount_minor_check CHECK ((amount_minor >= 0)),
    CONSTRAINT le_contract_milestones_check CHECK (((status <> 'confirmed'::text) OR (charge_id IS NOT NULL))),
    CONSTRAINT le_contract_milestones_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_contract_milestones_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'approved'::text, 'in_progress'::text, 'completed'::text, 'confirmed'::text, 'rejected'::text, 'cancelled'::text])))
);


ALTER TABLE public.le_contract_milestones OWNER TO baseline_fixture_owner;

--
-- Name: le_document_shares; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_document_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    user_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    scope text DEFAULT 'view_reference'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_document_shares_check CHECK ((expires_at > created_at)),
    CONSTRAINT le_document_shares_scope_check CHECK ((scope = ANY (ARRAY['view_reference'::text, 'verify_only'::text]))),
    CONSTRAINT le_document_shares_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text, 'expired'::text])))
);


ALTER TABLE public.le_document_shares OWNER TO baseline_fixture_owner;

--
-- Name: le_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    title_ciphertext text,
    reference_ciphertext text NOT NULL,
    reference_hash text NOT NULL,
    expires_on date,
    status text DEFAULT 'active'::text NOT NULL,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_documents_kind_check CHECK ((kind = ANY (ARRAY['identity'::text, 'health'::text, 'education'::text, 'permit'::text, 'housing'::text, 'agriculture'::text, 'elder_care'::text, 'funeral'::text, 'other'::text]))),
    CONSTRAINT le_documents_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text, 'archived'::text])))
);


ALTER TABLE public.le_documents OWNER TO baseline_fixture_owner;

--
-- Name: le_emergency_alerts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_emergency_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    town_id uuid NOT NULL,
    facility_id uuid,
    operator_id uuid,
    kind text NOT NULL,
    severity text DEFAULT 'info'::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    title text NOT NULL,
    detail_ciphertext text,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_emergency_alerts_check CHECK (((starts_at IS NULL) OR (ends_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT le_emergency_alerts_kind_check CHECK ((kind = ANY (ARRAY['weather'::text, 'fire'::text, 'flood'::text, 'security'::text, 'health'::text, 'outage'::text, 'missing_person'::text, 'shelter_open'::text, 'other'::text]))),
    CONSTRAINT le_emergency_alerts_severity_check CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'critical'::text]))),
    CONSTRAINT le_emergency_alerts_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'resolved'::text, 'archived'::text]))),
    CONSTRAINT le_emergency_alerts_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))
);


ALTER TABLE public.le_emergency_alerts OWNER TO baseline_fixture_owner;

--
-- Name: le_facilities; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_facilities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    town_id uuid NOT NULL,
    operator_id uuid NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    opens_minute integer,
    closes_minute integer,
    capacity integer,
    emergency_mode boolean DEFAULT false NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_facilities_capacity_check CHECK (((capacity IS NULL) OR (capacity >= 0))),
    CONSTRAINT le_facilities_check CHECK (((opens_minute IS NULL) OR (closes_minute IS NULL) OR (closes_minute > opens_minute))),
    CONSTRAINT le_facilities_closes_minute_check CHECK (((closes_minute >= 0) AND (closes_minute <= 1439))),
    CONSTRAINT le_facilities_kind_check CHECK ((kind = ANY (ARRAY['service_center'::text, 'clinic'::text, 'pharmacy'::text, 'lab'::text, 'dental'::text, 'maternal'::text, 'school'::text, 'childcare'::text, 'library'::text, 'computer_center'::text, 'utility_office'::text, 'water_point'::text, 'power_station'::text, 'housing_office'::text, 'construction_yard'::text, 'materials_depot'::text, 'farm'::text, 'cooperative_store'::text, 'cold_storage'::text, 'market'::text, 'shelter'::text, 'emergency_station'::text, 'community_hall'::text, 'plaza'::text, 'sports_field'::text, 'faith_center'::text, 'elder_center'::text, 'care_home'::text, 'funeral_home'::text, 'cemetery'::text, 'partner_office'::text, 'relief_center'::text]))),
    CONSTRAINT le_facilities_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT le_facilities_opens_minute_check CHECK (((opens_minute >= 0) AND (opens_minute <= 1439))),
    CONSTRAINT le_facilities_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'open'::text, 'closed'::text, 'emergency'::text, 'archived'::text])))
);


ALTER TABLE public.le_facilities OWNER TO baseline_fixture_owner;

--
-- Name: le_inventory_lots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_inventory_lots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    stock_item_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    lot_code text NOT NULL,
    quantity_received integer NOT NULL,
    quantity_on_hand integer NOT NULL,
    expires_on date,
    cold_chain_ok boolean DEFAULT true NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    received_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_inventory_lots_check CHECK ((quantity_on_hand <= quantity_received)),
    CONSTRAINT le_inventory_lots_lot_code_check CHECK (((char_length(lot_code) >= 1) AND (char_length(lot_code) <= 80))),
    CONSTRAINT le_inventory_lots_quantity_on_hand_check CHECK ((quantity_on_hand >= 0)),
    CONSTRAINT le_inventory_lots_quantity_received_check CHECK ((quantity_received > 0)),
    CONSTRAINT le_inventory_lots_status_check CHECK ((status = ANY (ARRAY['active'::text, 'quarantined'::text, 'depleted'::text, 'archived'::text])))
);


ALTER TABLE public.le_inventory_lots OWNER TO baseline_fixture_owner;

--
-- Name: le_lot_allocations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_lot_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lot_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    quantity integer NOT NULL,
    status text DEFAULT 'allocated'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_lot_allocations_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT le_lot_allocations_status_check CHECK ((status = ANY (ARRAY['allocated'::text, 'restored'::text])))
);


ALTER TABLE public.le_lot_allocations OWNER TO baseline_fixture_owner;

--
-- Name: le_market_prices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_market_prices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    town_id uuid NOT NULL,
    facility_id uuid,
    item_code text NOT NULL,
    name text NOT NULL,
    unit_kind text DEFAULT 'item'::text NOT NULL,
    price_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    effective_to timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_market_prices_check CHECK (((effective_to IS NULL) OR (effective_to > effective_from))),
    CONSTRAINT le_market_prices_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_market_prices_item_code_check CHECK (((char_length(item_code) >= 1) AND (char_length(item_code) <= 80))),
    CONSTRAINT le_market_prices_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT le_market_prices_price_minor_check CHECK ((price_minor >= 0)),
    CONSTRAINT le_market_prices_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'archived'::text])))
);


ALTER TABLE public.le_market_prices OWNER TO baseline_fixture_owner;

--
-- Name: le_meter_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_meter_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    offering_id uuid NOT NULL,
    tariff_id uuid,
    subsidy_id uuid,
    utility_kind text NOT NULL,
    meter_ref_hash text,
    meter_ref_last4 text,
    status text DEFAULT 'pending'::text NOT NULL,
    balance_minor bigint DEFAULT 0 NOT NULL,
    currency_code character(3) NOT NULL,
    shutoff_protected boolean DEFAULT true NOT NULL,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_meter_accounts_balance_minor_check CHECK ((balance_minor >= 0)),
    CONSTRAINT le_meter_accounts_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_meter_accounts_meter_ref_last4_check CHECK (((meter_ref_last4 IS NULL) OR (char_length(meter_ref_last4) <= 4))),
    CONSTRAINT le_meter_accounts_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'suspended'::text, 'closed'::text]))),
    CONSTRAINT le_meter_accounts_utility_kind_check CHECK ((utility_kind = ANY (ARRAY['water'::text, 'power'::text, 'internet'::text, 'fuel'::text, 'waste'::text])))
);


ALTER TABLE public.le_meter_accounts OWNER TO baseline_fixture_owner;

--
-- Name: le_notification_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_notification_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recipient_user_id uuid NOT NULL,
    event_kind text NOT NULL,
    entity_kind text NOT NULL,
    entity_id uuid NOT NULL,
    dedupe_key text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_at timestamp with time zone,
    sent_at timestamp with time zone,
    last_error_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_notification_outbox_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT le_notification_outbox_dedupe_key_check CHECK (((char_length(dedupe_key) >= 1) AND (char_length(dedupe_key) <= 200))),
    CONSTRAINT le_notification_outbox_entity_kind_check CHECK (((char_length(entity_kind) >= 1) AND (char_length(entity_kind) <= 40))),
    CONSTRAINT le_notification_outbox_event_kind_check CHECK ((event_kind = ANY (ARRAY['appointment_booked'::text, 'appointment_cancelled'::text, 'appointment_status'::text, 'ticket_opened'::text, 'ticket_status'::text, 'charge_created'::text, 'charge_settled'::text, 'milestone_status'::text, 'milestone_confirmed'::text, 'care_plan_status'::text, 'alert_published'::text, 'referral_created'::text, 'referral_status'::text, 'document_shared'::text, 'savings_withdrawal_status'::text, 'settlement_status'::text, 'meter_account_status'::text]))),
    CONSTRAINT le_notification_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text])))
);


ALTER TABLE public.le_notification_outbox OWNER TO baseline_fixture_owner;

--
-- Name: le_offline_submissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_offline_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    client_submission_id text NOT NULL,
    kind text NOT NULL,
    status text NOT NULL,
    entity_id uuid,
    error_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_offline_submissions_client_submission_id_check CHECK (((char_length(client_submission_id) >= 1) AND (char_length(client_submission_id) <= 120))),
    CONSTRAINT le_offline_submissions_kind_check CHECK ((kind = ANY (ARRAY['ticket'::text, 'appointment'::text, 'alert_ack'::text]))),
    CONSTRAINT le_offline_submissions_status_check CHECK ((status = ANY (ARRAY['accepted'::text, 'rejected'::text])))
);


ALTER TABLE public.le_offline_submissions OWNER TO baseline_fixture_owner;

--
-- Name: le_operators; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_operators (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    town_id uuid NOT NULL,
    user_id uuid,
    name text NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    credential_status text DEFAULT 'unverified'::text NOT NULL,
    credential_expires_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_operators_credential_status_check CHECK ((credential_status = ANY (ARRAY['unverified'::text, 'verified'::text, 'expired'::text]))),
    CONSTRAINT le_operators_kind_check CHECK ((kind = ANY (ARRAY['utility'::text, 'health'::text, 'education'::text, 'municipal'::text, 'cooperative'::text, 'private'::text, 'housing'::text, 'agriculture'::text, 'safety'::text, 'civic'::text, 'elder_care'::text, 'funeral'::text, 'ngo'::text]))),
    CONSTRAINT le_operators_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT le_operators_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'suspended'::text, 'archived'::text])))
);


ALTER TABLE public.le_operators OWNER TO baseline_fixture_owner;

--
-- Name: le_partner_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_partner_grants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    town_id uuid NOT NULL,
    operator_id uuid,
    scope text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    expires_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_partner_grants_scope_check CHECK ((scope = ANY (ARRAY['permits_review'::text, 'subsidies_manage'::text, 'reports_read'::text, 'records_read'::text]))),
    CONSTRAINT le_partner_grants_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text])))
);


ALTER TABLE public.le_partner_grants OWNER TO baseline_fixture_owner;

--
-- Name: le_partner_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_partner_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    appointment_id uuid NOT NULL,
    grant_id uuid NOT NULL,
    partner_user_id uuid NOT NULL,
    decision text NOT NULL,
    detail_ciphertext text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_partner_reviews_decision_check CHECK ((decision = ANY (ARRAY['approved'::text, 'rejected'::text])))
);


ALTER TABLE public.le_partner_reviews OWNER TO baseline_fixture_owner;

--
-- Name: le_referrals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_referrals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text DEFAULT 'referral'::text NOT NULL,
    source_facility_id uuid,
    destination_offering_id uuid NOT NULL,
    destination_facility_id uuid NOT NULL,
    consent_id uuid,
    document_id uuid,
    transport_needed boolean DEFAULT false NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reason_ciphertext text,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_referrals_kind_check CHECK ((kind = ANY (ARRAY['referral'::text, 'transport'::text]))),
    CONSTRAINT le_referrals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text, 'completed'::text, 'cancelled'::text])))
);


ALTER TABLE public.le_referrals OWNER TO baseline_fixture_owner;

--
-- Name: le_safety_checkins; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_safety_checkins (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    town_id uuid NOT NULL,
    alert_id uuid,
    status text NOT NULL,
    detail_ciphertext text,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_safety_checkins_status_check CHECK ((status = ANY (ARRAY['safe'::text, 'needs_help'::text])))
);


ALTER TABLE public.le_safety_checkins OWNER TO baseline_fixture_owner;

--
-- Name: le_savings_plans; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_savings_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    offering_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    target_minor bigint NOT NULL,
    saved_minor bigint DEFAULT 0 NOT NULL,
    currency_code character(3) NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_savings_plans_check CHECK ((saved_minor <= target_minor)),
    CONSTRAINT le_savings_plans_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_savings_plans_saved_minor_check CHECK ((saved_minor >= 0)),
    CONSTRAINT le_savings_plans_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'closed'::text]))),
    CONSTRAINT le_savings_plans_target_minor_check CHECK ((target_minor > 0))
);


ALTER TABLE public.le_savings_plans OWNER TO baseline_fixture_owner;

--
-- Name: le_savings_withdrawals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_savings_withdrawals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    savings_plan_id uuid NOT NULL,
    user_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    amount_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    receipt_ref text,
    attested_by uuid,
    attested_at timestamp with time zone,
    resolved_by uuid,
    dispute_detail_ciphertext text,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_savings_withdrawals_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT le_savings_withdrawals_check CHECK (((status <> ALL (ARRAY['paid_pending_confirm'::text, 'completed'::text, 'disputed'::text])) OR ((receipt_ref IS NOT NULL) AND (attested_by IS NOT NULL)))),
    CONSTRAINT le_savings_withdrawals_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_savings_withdrawals_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text, 'paid_pending_confirm'::text, 'completed'::text, 'disputed'::text])))
);


ALTER TABLE public.le_savings_withdrawals OWNER TO baseline_fixture_owner;

--
-- Name: le_service_offerings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_service_offerings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    stock_item_id uuid,
    name text NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    price_minor bigint,
    currency_code character(3),
    requires_consent boolean DEFAULT false NOT NULL,
    requires_appointment boolean DEFAULT false NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_service_offerings_check CHECK (((price_minor IS NULL) = (currency_code IS NULL))),
    CONSTRAINT le_service_offerings_currency_code_check CHECK (((currency_code IS NULL) OR (currency_code ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT le_service_offerings_kind_check CHECK ((kind = ANY (ARRAY['utility_account'::text, 'utility_ticket'::text, 'health_appointment'::text, 'pharmacy_order'::text, 'education_fee'::text, 'childcare_booking'::text, 'housing_rent'::text, 'housing_maintenance'::text, 'construction_project'::text, 'materials_order'::text, 'farm_input'::text, 'produce_contract'::text, 'storage_booking'::text, 'group_buy'::text, 'shelter_booking'::text, 'incident_report'::text, 'civic_event'::text, 'hall_booking'::text, 'volunteer_shift'::text, 'permit_application'::text, 'elder_care_plan'::text, 'caregiver_visit'::text, 'accessibility_support'::text, 'funeral_service'::text, 'funeral_savings'::text, 'cemetery_plot'::text, 'disaster_relief'::text]))),
    CONSTRAINT le_service_offerings_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT le_service_offerings_price_minor_check CHECK (((price_minor IS NULL) OR (price_minor >= 0))),
    CONSTRAINT le_service_offerings_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'archived'::text])))
);


ALTER TABLE public.le_service_offerings OWNER TO baseline_fixture_owner;

--
-- Name: le_settlement_batch_charges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_settlement_batch_charges (
    batch_id uuid NOT NULL,
    charge_id uuid NOT NULL,
    collected_minor bigint NOT NULL,
    subsidy_minor bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_settlement_batch_charges_collected_minor_check CHECK ((collected_minor >= 0)),
    CONSTRAINT le_settlement_batch_charges_subsidy_minor_check CHECK ((subsidy_minor >= 0))
);


ALTER TABLE public.le_settlement_batch_charges OWNER TO baseline_fixture_owner;

--
-- Name: le_settlement_batches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_settlement_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    operator_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    collected_minor bigint DEFAULT 0 NOT NULL,
    subsidy_receivable_minor bigint DEFAULT 0 NOT NULL,
    charge_count integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    approved_by uuid,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_settlement_batches_charge_count_check CHECK ((charge_count >= 0)),
    CONSTRAINT le_settlement_batches_check CHECK ((period_end >= period_start)),
    CONSTRAINT le_settlement_batches_collected_minor_check CHECK ((collected_minor >= 0)),
    CONSTRAINT le_settlement_batches_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_settlement_batches_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'approved'::text, 'completed'::text, 'cancelled'::text]))),
    CONSTRAINT le_settlement_batches_subsidy_receivable_minor_check CHECK ((subsidy_receivable_minor >= 0))
);


ALTER TABLE public.le_settlement_batches OWNER TO baseline_fixture_owner;

--
-- Name: le_settlement_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_settlement_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    batch_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    kind text NOT NULL,
    payee_user_id uuid NOT NULL,
    amount_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    receipt_ref text,
    attested_by uuid,
    attested_at timestamp with time zone,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_settlement_lines_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT le_settlement_lines_check CHECK (((status <> 'paid'::text) OR ((receipt_ref IS NOT NULL) AND (attested_by IS NOT NULL) AND (attested_by <> payee_user_id)))),
    CONSTRAINT le_settlement_lines_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_settlement_lines_kind_check CHECK ((kind = ANY (ARRAY['payroll'::text, 'merchant'::text]))),
    CONSTRAINT le_settlement_lines_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'cancelled'::text])))
);


ALTER TABLE public.le_settlement_lines OWNER TO baseline_fixture_owner;

--
-- Name: le_stock_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_stock_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    facility_id uuid NOT NULL,
    item_code text NOT NULL,
    name text NOT NULL,
    quantity_on_hand integer DEFAULT 0 NOT NULL,
    unit_kind text DEFAULT 'item'::text NOT NULL,
    cold_chain_required boolean DEFAULT false NOT NULL,
    expires_on date,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_stock_items_item_code_check CHECK (((char_length(item_code) >= 1) AND (char_length(item_code) <= 80))),
    CONSTRAINT le_stock_items_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT le_stock_items_quantity_on_hand_check CHECK ((quantity_on_hand >= 0)),
    CONSTRAINT le_stock_items_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'archived'::text])))
);


ALTER TABLE public.le_stock_items OWNER TO baseline_fixture_owner;

--
-- Name: le_subsidies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_subsidies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    town_id uuid NOT NULL,
    name text NOT NULL,
    funder_kind text DEFAULT 'municipal'::text NOT NULL,
    percent_bps integer NOT NULL,
    cap_minor bigint,
    currency_code character(3) NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_subsidies_cap_minor_check CHECK (((cap_minor IS NULL) OR (cap_minor >= 0))),
    CONSTRAINT le_subsidies_check CHECK (((starts_at IS NULL) OR (ends_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT le_subsidies_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_subsidies_funder_kind_check CHECK ((funder_kind = ANY (ARRAY['municipal'::text, 'ngo'::text, 'cooperative'::text, 'platform'::text, 'private'::text]))),
    CONSTRAINT le_subsidies_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 200))),
    CONSTRAINT le_subsidies_percent_bps_check CHECK (((percent_bps >= 0) AND (percent_bps <= 10000))),
    CONSTRAINT le_subsidies_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'archived'::text])))
);


ALTER TABLE public.le_subsidies OWNER TO baseline_fixture_owner;

--
-- Name: le_tariffs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_tariffs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    offering_id uuid NOT NULL,
    utility_kind text,
    unit_kind text DEFAULT 'month'::text NOT NULL,
    unit_price_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    effective_to timestamp with time zone,
    status text DEFAULT 'active'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_tariffs_check CHECK (((effective_to IS NULL) OR (effective_to > effective_from))),
    CONSTRAINT le_tariffs_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_tariffs_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text]))),
    CONSTRAINT le_tariffs_unit_price_minor_check CHECK ((unit_price_minor >= 0)),
    CONSTRAINT le_tariffs_utility_kind_check CHECK (((utility_kind IS NULL) OR (utility_kind = ANY (ARRAY['water'::text, 'power'::text, 'internet'::text, 'fuel'::text, 'waste'::text]))))
);


ALTER TABLE public.le_tariffs OWNER TO baseline_fixture_owner;

--
-- Name: le_tickets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_tickets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    facility_id uuid NOT NULL,
    offering_id uuid,
    meter_account_id uuid,
    kind text NOT NULL,
    priority text DEFAULT 'normal'::text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    detail_ciphertext text,
    idempotency_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_tickets_kind_check CHECK ((kind = ANY (ARRAY['outage'::text, 'leak'::text, 'meter_fault'::text, 'billing'::text, 'connection'::text, 'maintenance'::text, 'inspection'::text, 'safety_hazard'::text, 'incident'::text, 'missing_person'::text, 'permit'::text, 'accessibility'::text, 'caregiver'::text, 'funeral'::text, 'disaster_need'::text, 'welfare_check'::text, 'relief'::text, 'other'::text]))),
    CONSTRAINT le_tickets_priority_check CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]))),
    CONSTRAINT le_tickets_status_check CHECK ((status = ANY (ARRAY['open'::text, 'assigned'::text, 'in_progress'::text, 'resolved'::text, 'closed'::text, 'cancelled'::text])))
);


ALTER TABLE public.le_tickets OWNER TO baseline_fixture_owner;

--
-- Name: le_towns; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.le_towns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    country_code character(2) NOT NULL,
    region_code text,
    name text NOT NULL,
    slug text NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    currency_code character(3) NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT le_towns_country_code_check CHECK ((country_code ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT le_towns_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT le_towns_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 160))),
    CONSTRAINT le_towns_slug_check CHECK ((slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'::text)),
    CONSTRAINT le_towns_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'emergency'::text, 'archived'::text])))
);


ALTER TABLE public.le_towns OWNER TO baseline_fixture_owner;

--
-- Name: lead_quote_number_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.lead_quote_number_seq
    START WITH 5001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.lead_quote_number_seq OWNER TO baseline_fixture_owner;

--
-- Name: lead_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lead_quotes (
    id bigint NOT NULL,
    lead_id bigint NOT NULL,
    business_id integer NOT NULL,
    quote_number character varying(20),
    amount numeric(10,2) NOT NULL,
    currency character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    description text,
    timeline character varying(100),
    expires_at timestamp with time zone,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    accepted_at timestamp with time zone,
    accepted_by_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    standard_terms text,
    CONSTRAINT quote_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'accepted'::character varying, 'rejected'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.lead_quotes OWNER TO baseline_fixture_owner;

--
-- Name: lead_quotes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.lead_quotes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.lead_quotes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: lead_quotes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.lead_quotes_id_seq OWNED BY public.lead_quotes.id;


--
-- Name: learn_enrollments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_enrollments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    program_id uuid NOT NULL,
    status text DEFAULT 'enrolled'::text NOT NULL,
    enrolled_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    exited_at timestamp with time zone,
    CONSTRAINT learn_enrollments_exited_check CHECK ((((status = 'exited'::text) AND (exited_at IS NOT NULL) AND (completed_at IS NULL)) OR ((status <> 'exited'::text) AND (exited_at IS NULL)))),
    CONSTRAINT learn_enrollments_status_check CHECK ((status = ANY (ARRAY['enrolled'::text, 'completed'::text, 'exited'::text])))
);


ALTER TABLE public.learn_enrollments OWNER TO baseline_fixture_owner;

--
-- Name: learn_guide_ai_suggestions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_guide_ai_suggestions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    guide_id text NOT NULL,
    kind text NOT NULL,
    name text NOT NULL,
    detail text,
    suggested_rent_url text,
    suggested_buy_url text,
    matched_rental_slug text,
    matched_direct_category text,
    confidence numeric(4,3),
    status text DEFAULT 'pending'::text NOT NULL,
    raw_json jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    reviewed_by uuid,
    CONSTRAINT learn_guide_ai_suggestions_kind_check CHECK ((kind = ANY (ARRAY['tool'::text, 'material'::text, 'service'::text]))),
    CONSTRAINT learn_guide_ai_suggestions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


ALTER TABLE public.learn_guide_ai_suggestions OWNER TO baseline_fixture_owner;

--
-- Name: learn_guide_prerequisites; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_guide_prerequisites (
    guide_id text NOT NULL,
    prerequisite_guide_id text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learn_guide_prerequisites_no_self_check CHECK ((guide_id <> prerequisite_guide_id))
);


ALTER TABLE public.learn_guide_prerequisites OWNER TO baseline_fixture_owner;

--
-- Name: learn_guide_translations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_guide_translations (
    guide_id text NOT NULL,
    locale text NOT NULL,
    title text NOT NULL,
    intro text,
    steps jsonb DEFAULT '[]'::jsonb NOT NULL,
    skills text[] DEFAULT '{}'::text[] NOT NULL,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learn_guide_translations_intro_check CHECK (((intro IS NULL) OR (char_length(intro) <= 4000))),
    CONSTRAINT learn_guide_translations_locale_check CHECK ((locale = ANY (ARRAY['en'::text, 'es'::text, 'fr'::text, 'ht'::text, 'ar'::text]))),
    CONSTRAINT learn_guide_translations_title_check CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 300)))
);


ALTER TABLE public.learn_guide_translations OWNER TO baseline_fixture_owner;

--
-- Name: learn_guide_video_flags; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_guide_video_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    video_id uuid NOT NULL,
    user_id uuid,
    reason text NOT NULL,
    note text,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    decided_by uuid,
    CONSTRAINT learn_guide_video_flags_reason_check CHECK ((reason = ANY (ARRAY['unrelated'::text, 'spam'::text, 'broken'::text, 'inappropriate'::text]))),
    CONSTRAINT learn_guide_video_flags_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text, 'dismissed'::text])))
);


ALTER TABLE public.learn_guide_video_flags OWNER TO baseline_fixture_owner;

--
-- Name: learn_guide_video_moderation_blocks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_guide_video_moderation_blocks (
    guide_id text NOT NULL,
    video_identity text NOT NULL,
    video_url text NOT NULL,
    reason text NOT NULL,
    decided_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learn_guide_video_moderation_blocks_reason_check CHECK ((reason = ANY (ARRAY['blocked'::text, 'flag_deleted'::text])))
);


ALTER TABLE public.learn_guide_video_moderation_blocks OWNER TO baseline_fixture_owner;

--
-- Name: learn_guide_video_submissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_guide_video_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    guide_id text NOT NULL,
    video_url text NOT NULL,
    video_provider text,
    submitted_by uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    decided_by uuid,
    CONSTRAINT learn_guide_video_submissions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'live'::text, 'blocked'::text, 'superseded'::text])))
);


ALTER TABLE public.learn_guide_video_submissions OWNER TO baseline_fixture_owner;

--
-- Name: learn_guide_video_votes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_guide_video_votes (
    video_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.learn_guide_video_votes OWNER TO baseline_fixture_owner;

--
-- Name: learn_guide_videos; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_guide_videos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    guide_id text NOT NULL,
    video_url text NOT NULL,
    video_provider text,
    source text DEFAULT 'community'::text NOT NULL,
    submitted_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learn_guide_videos_source_check CHECK ((source = ANY (ARRAY['admin'::text, 'community'::text])))
);


ALTER TABLE public.learn_guide_videos OWNER TO baseline_fixture_owner;

--
-- Name: learn_guides; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_guides (
    id text NOT NULL,
    title text NOT NULL,
    category text NOT NULL,
    difficulty text DEFAULT 'Easy'::text NOT NULL,
    minutes integer,
    featured boolean DEFAULT false NOT NULL,
    intro text,
    steps jsonb DEFAULT '[]'::jsonb NOT NULL,
    skills text[] DEFAULT '{}'::text[] NOT NULL,
    tools jsonb DEFAULT '[]'::jsonb NOT NULL,
    xp integer DEFAULT 10 NOT NULL,
    video_url text,
    video_provider text,
    status text DEFAULT 'published'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    ai_tagging_content_hash text,
    CONSTRAINT learn_guides_status_check CHECK ((status = ANY (ARRAY['published'::text, 'draft'::text])))
);


ALTER TABLE public.learn_guides OWNER TO baseline_fixture_owner;

--
-- Name: learn_marketplace_clicks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_marketplace_clicks (
    id bigint NOT NULL,
    guide_id text NOT NULL,
    kind text NOT NULL,
    target text,
    user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learn_marketplace_clicks_kind_check CHECK ((kind = ANY (ARRAY['rent'::text, 'buy'::text, 'direct'::text, 'quote'::text, 'helper'::text])))
);


ALTER TABLE public.learn_marketplace_clicks OWNER TO baseline_fixture_owner;

--
-- Name: learn_marketplace_clicks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.learn_marketplace_clicks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.learn_marketplace_clicks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: learn_marketplace_clicks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.learn_marketplace_clicks_id_seq OWNED BY public.learn_marketplace_clicks.id;


--
-- Name: learn_mentors; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_mentors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    bio text,
    skills text[] DEFAULT '{}'::text[] NOT NULL,
    categories text[] DEFAULT '{}'::text[] NOT NULL,
    languages text[] DEFAULT '{en}'::text[] NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    approval_status text DEFAULT 'pending_approval'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_note text,
    CONSTRAINT learn_mentors_approval_status_check CHECK ((approval_status = ANY (ARRAY['pending_approval'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT learn_mentors_bio_check CHECK (((bio IS NULL) OR ((char_length(btrim(bio)) >= 1) AND (char_length(btrim(bio)) <= 1000)))),
    CONSTRAINT learn_mentors_review_note_check CHECK (((review_note IS NULL) OR (char_length(btrim(review_note)) <= 500)))
);


ALTER TABLE public.learn_mentors OWNER TO baseline_fixture_owner;

--
-- Name: learn_product_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_product_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    guide_id text,
    tool_name text NOT NULL,
    link_type text NOT NULL,
    buy_url text,
    rent_url text,
    affiliate_tag text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    CONSTRAINT learn_product_links_link_type_check CHECK ((link_type = ANY (ARRAY['amazon_affiliate'::text, 'own_inventory'::text, 'partner'::text, 'rental'::text])))
);


ALTER TABLE public.learn_product_links OWNER TO baseline_fixture_owner;

--
-- Name: learn_programs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_programs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    category text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.learn_programs OWNER TO baseline_fixture_owner;

--
-- Name: learn_skill_goal_mappings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_skill_goal_mappings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    skill text NOT NULL,
    skill_key text NOT NULL,
    guide_ids text[] DEFAULT '{}'::text[] NOT NULL,
    created_by uuid,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learn_skill_goal_mappings_skill_check CHECK (((char_length(btrim(skill)) >= 1) AND (char_length(btrim(skill)) <= 200))),
    CONSTRAINT learn_skill_goal_mappings_skill_key_check CHECK ((skill_key = lower(btrim(skill_key))))
);


ALTER TABLE public.learn_skill_goal_mappings OWNER TO baseline_fixture_owner;

--
-- Name: learn_video_review_notice_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learn_video_review_notice_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    submission_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    kind text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    delivered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learn_video_review_notice_jobs_kind_check CHECK ((kind = ANY (ARRAY['submitted'::text, 'overdue'::text])))
);


ALTER TABLE public.learn_video_review_notice_jobs OWNER TO baseline_fixture_owner;

--
-- Name: learner_application_handoffs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_application_handoffs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    opening_id bigint NOT NULL,
    application_id bigint NOT NULL,
    portfolio_id uuid,
    verified_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    missing_required_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    released_at timestamp with time zone,
    CONSTRAINT learner_application_handoffs_missing_required_count_check CHECK ((missing_required_count >= 0))
);


ALTER TABLE public.learner_application_handoffs OWNER TO baseline_fixture_owner;

--
-- Name: learner_application_result_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_application_result_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id bigint NOT NULL,
    learner_id uuid NOT NULL,
    token text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_application_result_links_revoked_check CHECK (((revoked_at IS NULL) OR (revoked_at >= created_at))),
    CONSTRAINT learner_application_result_links_token_stored_shape CHECK ((token ~ '^(v1\.)?[0-9a-f]{64}$'::text))
);


ALTER TABLE public.learner_application_result_links OWNER TO baseline_fixture_owner;

--
-- Name: learner_assessment_appeals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_assessment_appeals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assessment_id uuid NOT NULL,
    learner_id uuid NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    decision text,
    decision_note text,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_assessment_appeals_decision_check CHECK (((decision IS NULL) OR (decision = ANY (ARRAY['upheld'::text, 'overturned'::text])))),
    CONSTRAINT learner_assessment_appeals_decision_note_check CHECK (((decision_note IS NULL) OR ((char_length(btrim(decision_note)) >= 1) AND (char_length(btrim(decision_note)) <= 500)))),
    CONSTRAINT learner_assessment_appeals_reason_check CHECK (((char_length(btrim(reason)) >= 1) AND (char_length(btrim(reason)) <= 1000))),
    CONSTRAINT learner_assessment_appeals_state_check CHECK ((((status = 'open'::text) AND (decision IS NULL) AND (decision_note IS NULL) AND (decided_by IS NULL) AND (decided_at IS NULL)) OR ((status = 'resolved'::text) AND (decision IS NOT NULL) AND (decision_note IS NOT NULL) AND (decided_by IS NOT NULL) AND (decided_at IS NOT NULL)))),
    CONSTRAINT learner_assessment_appeals_status_check CHECK ((status = ANY (ARRAY['open'::text, 'resolved'::text])))
);


ALTER TABLE public.learner_assessment_appeals OWNER TO baseline_fixture_owner;

--
-- Name: learner_assessment_decisions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_assessment_decisions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assessment_id uuid NOT NULL,
    assessor_id uuid NOT NULL,
    outcome text NOT NULL,
    levels jsonb DEFAULT '{}'::jsonb NOT NULL,
    note text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_assessment_decisions_levels_check CHECK ((jsonb_typeof(levels) = 'object'::text)),
    CONSTRAINT learner_assessment_decisions_note_check CHECK (((char_length(btrim(note)) >= 1) AND (char_length(btrim(note)) <= 1000))),
    CONSTRAINT learner_assessment_decisions_outcome_check CHECK ((outcome = ANY (ARRAY['not_yet'::text, 'developing'::text, 'proficient'::text, 'exemplary'::text])))
);


ALTER TABLE public.learner_assessment_decisions OWNER TO baseline_fixture_owner;

--
-- Name: learner_assessment_rubric_criteria; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_assessment_rubric_criteria (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rubric_id uuid NOT NULL,
    "position" integer NOT NULL,
    name text NOT NULL,
    description text,
    levels jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_assessment_rubric_criteria_description_check CHECK (((description IS NULL) OR ((char_length(btrim(description)) >= 1) AND (char_length(btrim(description)) <= 500)))),
    CONSTRAINT learner_assessment_rubric_criteria_levels_check CHECK (((jsonb_typeof(levels) = 'array'::text) AND ((jsonb_array_length(levels) >= 2) AND (jsonb_array_length(levels) <= 6)))),
    CONSTRAINT learner_assessment_rubric_criteria_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 100))),
    CONSTRAINT learner_assessment_rubric_criteria_position_check CHECK (("position" >= 0))
);


ALTER TABLE public.learner_assessment_rubric_criteria OWNER TO baseline_fixture_owner;

--
-- Name: learner_assessment_rubrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_assessment_rubrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    skill_name text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_assessment_rubrics_skill_name_check CHECK (((char_length(btrim(skill_name)) >= 1) AND (char_length(btrim(skill_name)) <= 200)))
);


ALTER TABLE public.learner_assessment_rubrics OWNER TO baseline_fixture_owner;

--
-- Name: learner_business_plan_steps; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_business_plan_steps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    plan_id uuid NOT NULL,
    label text NOT NULL,
    done boolean DEFAULT false NOT NULL,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_business_plan_steps_label_check CHECK (((char_length(btrim(label)) >= 1) AND (char_length(btrim(label)) <= 200))),
    CONSTRAINT learner_business_plan_steps_position_check CHECK (("position" >= 0))
);


ALTER TABLE public.learner_business_plan_steps OWNER TO baseline_fixture_owner;

--
-- Name: learner_business_plans; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_business_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    business_name text,
    target_date date,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_business_plans_business_name_check CHECK (((business_name IS NULL) OR ((char_length(btrim(business_name)) >= 1) AND (char_length(btrim(business_name)) <= 200)))),
    CONSTRAINT learner_business_plans_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);


ALTER TABLE public.learner_business_plans OWNER TO baseline_fixture_owner;

--
-- Name: learner_cohort_announcements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_cohort_announcements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cohort_id uuid NOT NULL,
    author_id uuid NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_cohort_announcements_body_check CHECK (((char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 5000))),
    CONSTRAINT learner_cohort_announcements_title_check CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 200)))
);


ALTER TABLE public.learner_cohort_announcements OWNER TO baseline_fixture_owner;

--
-- Name: learner_cohort_attendance; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_cohort_attendance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    learner_id uuid NOT NULL,
    status text NOT NULL,
    note text,
    marked_by uuid NOT NULL,
    marked_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_cohort_attendance_note_check CHECK (((note IS NULL) OR ((char_length(btrim(note)) >= 1) AND (char_length(btrim(note)) <= 500)))),
    CONSTRAINT learner_cohort_attendance_status_check CHECK ((status = ANY (ARRAY['present'::text, 'late'::text, 'absent'::text, 'excused'::text])))
);


ALTER TABLE public.learner_cohort_attendance OWNER TO baseline_fixture_owner;

--
-- Name: learner_cohort_enrollments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_cohort_enrollments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cohort_id uuid NOT NULL,
    learner_id uuid NOT NULL,
    status text DEFAULT 'enrolled'::text NOT NULL,
    enrolled_at timestamp with time zone DEFAULT now() NOT NULL,
    withdrawn_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_cohort_enrollments_status_check CHECK ((status = ANY (ARRAY['enrolled'::text, 'withdrawn'::text]))),
    CONSTRAINT learner_cohort_enrollments_withdrawn_check CHECK ((((status = 'enrolled'::text) AND (withdrawn_at IS NULL)) OR ((status = 'withdrawn'::text) AND (withdrawn_at IS NOT NULL))))
);


ALTER TABLE public.learner_cohort_enrollments OWNER TO baseline_fixture_owner;

--
-- Name: learner_cohort_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_cohort_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cohort_id uuid NOT NULL,
    title text NOT NULL,
    scheduled_at timestamp with time zone NOT NULL,
    duration_minutes integer DEFAULT 60 NOT NULL,
    mode text DEFAULT 'online'::text NOT NULL,
    location text,
    facilitator_id uuid,
    status text DEFAULT 'scheduled'::text NOT NULL,
    cancelled_reason text,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_cohort_sessions_cancelled_reason_check CHECK (((cancelled_reason IS NULL) OR ((char_length(btrim(cancelled_reason)) >= 1) AND (char_length(btrim(cancelled_reason)) <= 500)))),
    CONSTRAINT learner_cohort_sessions_duration_minutes_check CHECK (((duration_minutes >= 15) AND (duration_minutes <= 240))),
    CONSTRAINT learner_cohort_sessions_location_check CHECK (((location IS NULL) OR ((char_length(btrim(location)) >= 1) AND (char_length(btrim(location)) <= 200)))),
    CONSTRAINT learner_cohort_sessions_mode_check CHECK ((mode = ANY (ARRAY['in-person'::text, 'online'::text]))),
    CONSTRAINT learner_cohort_sessions_state_check CHECK ((((status = 'scheduled'::text) AND (completed_at IS NULL) AND (cancelled_at IS NULL) AND (cancelled_reason IS NULL)) OR ((status = 'completed'::text) AND (completed_at IS NOT NULL) AND (cancelled_at IS NULL) AND (cancelled_reason IS NULL)) OR ((status = 'cancelled'::text) AND (cancelled_at IS NOT NULL) AND (cancelled_reason IS NOT NULL) AND (completed_at IS NULL)))),
    CONSTRAINT learner_cohort_sessions_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'completed'::text, 'cancelled'::text]))),
    CONSTRAINT learner_cohort_sessions_title_check CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 200)))
);


ALTER TABLE public.learner_cohort_sessions OWNER TO baseline_fixture_owner;

--
-- Name: learner_cohorts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_cohorts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    program_id uuid NOT NULL,
    name text NOT NULL,
    description text,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    capacity integer NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_cohorts_capacity_check CHECK (((capacity >= 1) AND (capacity <= 1000))),
    CONSTRAINT learner_cohorts_dates_check CHECK ((ends_on >= starts_on)),
    CONSTRAINT learner_cohorts_description_check CHECK (((description IS NULL) OR ((char_length(btrim(description)) >= 1) AND (char_length(btrim(description)) <= 1000)))),
    CONSTRAINT learner_cohorts_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 100))),
    CONSTRAINT learner_cohorts_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);


ALTER TABLE public.learner_cohorts OWNER TO baseline_fixture_owner;

--
-- Name: learner_equipment_goals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_equipment_goals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    title text NOT NULL,
    note text,
    estimated_cost numeric(10,2) NOT NULL,
    saved_amount numeric(10,2) DEFAULT 0 NOT NULL,
    target_date date,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_equipment_goals_estimated_cost_check CHECK (((estimated_cost > (0)::numeric) AND (estimated_cost <= (1000000)::numeric))),
    CONSTRAINT learner_equipment_goals_note_check CHECK (((note IS NULL) OR ((char_length(btrim(note)) >= 1) AND (char_length(btrim(note)) <= 500)))),
    CONSTRAINT learner_equipment_goals_saved_amount_check CHECK (((saved_amount >= (0)::numeric) AND (saved_amount <= (1000000)::numeric))),
    CONSTRAINT learner_equipment_goals_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text]))),
    CONSTRAINT learner_equipment_goals_title_check CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 200)))
);


ALTER TABLE public.learner_equipment_goals OWNER TO baseline_fixture_owner;

--
-- Name: learner_first_assignment_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_first_assignment_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    assignment_id uuid NOT NULL,
    label text NOT NULL,
    is_starter boolean DEFAULT false NOT NULL,
    done boolean DEFAULT false NOT NULL,
    done_at timestamp with time zone,
    sort integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_first_assignment_items_done_check CHECK ((((done = false) AND (done_at IS NULL)) OR ((done = true) AND (done_at IS NOT NULL)))),
    CONSTRAINT learner_first_assignment_items_label_check CHECK (((char_length(btrim(label)) >= 1) AND (char_length(btrim(label)) <= 200)))
);


ALTER TABLE public.learner_first_assignment_items OWNER TO baseline_fixture_owner;

--
-- Name: learner_first_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_first_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    application_id bigint NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    mentor_id uuid,
    mentor_checkin_note text,
    mentor_checkin_requested_at timestamp with time zone,
    mentor_checkin_completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    mentor_checkin_confirmed_by uuid,
    CONSTRAINT learner_first_assignments_checkin_check CHECK ((((mentor_checkin_requested_at IS NULL) AND (mentor_checkin_completed_at IS NULL) AND (mentor_id IS NULL)) OR ((mentor_checkin_requested_at IS NOT NULL) AND (mentor_id IS NOT NULL)))),
    CONSTRAINT learner_first_assignments_completed_check CHECK ((((status = 'active'::text) AND (completed_at IS NULL)) OR ((status = 'completed'::text) AND (completed_at IS NOT NULL)))),
    CONSTRAINT learner_first_assignments_mentor_checkin_note_check CHECK (((mentor_checkin_note IS NULL) OR ((char_length(btrim(mentor_checkin_note)) >= 1) AND (char_length(btrim(mentor_checkin_note)) <= 500)))),
    CONSTRAINT learner_first_assignments_status_check CHECK ((status = ANY (ARRAY['active'::text, 'completed'::text])))
);


ALTER TABLE public.learner_first_assignments OWNER TO baseline_fixture_owner;

--
-- Name: learner_goals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_goals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    program_id uuid,
    category text,
    is_current boolean DEFAULT false NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    skill text,
    CONSTRAINT learner_goals_kind_check CHECK ((kind = ANY (ARRAY['program'::text, 'category'::text, 'skill'::text]))),
    CONSTRAINT learner_goals_kind_target_check CHECK ((((kind = 'program'::text) AND (program_id IS NOT NULL) AND (category IS NULL) AND (skill IS NULL)) OR ((kind = 'category'::text) AND (category IS NOT NULL) AND (program_id IS NULL) AND (skill IS NULL)) OR ((kind = 'skill'::text) AND (skill IS NOT NULL) AND (program_id IS NULL) AND (category IS NULL)))),
    CONSTRAINT learner_goals_skill_check CHECK (((skill IS NULL) OR ((char_length(btrim(skill)) >= 1) AND (char_length(btrim(skill)) <= 200)))),
    CONSTRAINT learner_goals_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text])))
);


ALTER TABLE public.learner_goals OWNER TO baseline_fixture_owner;

--
-- Name: learner_growth_goals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_growth_goals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    kind text NOT NULL,
    category text,
    skill_name text,
    program_id uuid,
    target_count integer,
    target_date date,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_growth_goals_category_check CHECK (((category IS NULL) OR ((char_length(btrim(category)) >= 1) AND (char_length(btrim(category)) <= 100)))),
    CONSTRAINT learner_growth_goals_kind_check CHECK ((kind = ANY (ARRAY['complete_guides'::text, 'earn_verified_skill'::text, 'complete_program'::text]))),
    CONSTRAINT learner_growth_goals_kind_target_check CHECK ((((kind = 'complete_guides'::text) AND (category IS NOT NULL) AND (target_count IS NOT NULL) AND (skill_name IS NULL) AND (program_id IS NULL)) OR ((kind = 'earn_verified_skill'::text) AND (skill_name IS NOT NULL) AND (category IS NULL) AND (target_count IS NULL) AND (program_id IS NULL)) OR ((kind = 'complete_program'::text) AND (program_id IS NOT NULL) AND (category IS NULL) AND (skill_name IS NULL) AND (target_count IS NULL)))),
    CONSTRAINT learner_growth_goals_skill_name_check CHECK (((skill_name IS NULL) OR ((char_length(btrim(skill_name)) >= 1) AND (char_length(btrim(skill_name)) <= 200)))),
    CONSTRAINT learner_growth_goals_status_check CHECK ((status = ANY (ARRAY['active'::text, 'archived'::text]))),
    CONSTRAINT learner_growth_goals_target_count_check CHECK (((target_count IS NULL) OR ((target_count >= 1) AND (target_count <= 100))))
);


ALTER TABLE public.learner_growth_goals OWNER TO baseline_fixture_owner;

--
-- Name: learner_languages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_languages (
    user_id uuid NOT NULL,
    language text NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_languages_language_check CHECK ((language = ANY (ARRAY['en'::text, 'es'::text, 'fr'::text, 'ht'::text, 'ar'::text])))
);


ALTER TABLE public.learner_languages OWNER TO baseline_fixture_owner;

--
-- Name: learner_mentor_consents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_mentor_consents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    mentor_id uuid NOT NULL,
    scope text[] NOT NULL,
    status text DEFAULT 'granted'::text NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    revoked_reason text,
    CONSTRAINT learner_mentor_consents_not_self CHECK ((learner_id <> mentor_id)),
    CONSTRAINT learner_mentor_consents_revoked_check CHECK ((((status = 'granted'::text) AND (revoked_at IS NULL)) OR ((status = 'revoked'::text) AND (revoked_at IS NOT NULL)))),
    CONSTRAINT learner_mentor_consents_revoked_reason_check CHECK (((revoked_reason IS NULL) OR ((char_length(btrim(revoked_reason)) >= 1) AND (char_length(btrim(revoked_reason)) <= 100)))),
    CONSTRAINT learner_mentor_consents_scope_check CHECK ((array_length(scope, 1) >= 1)),
    CONSTRAINT learner_mentor_consents_status_check CHECK ((status = ANY (ARRAY['granted'::text, 'revoked'::text])))
);


ALTER TABLE public.learner_mentor_consents OWNER TO baseline_fixture_owner;

--
-- Name: learner_mentor_feedback; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_mentor_feedback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    mentor_id uuid NOT NULL,
    learner_id uuid NOT NULL,
    submission_id uuid,
    session_id uuid,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_mentor_feedback_anchor_check CHECK (((submission_id IS NOT NULL) OR (session_id IS NOT NULL))),
    CONSTRAINT learner_mentor_feedback_body_check CHECK (((char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 2000))),
    CONSTRAINT learner_mentor_feedback_not_self CHECK ((mentor_id <> learner_id))
);


ALTER TABLE public.learner_mentor_feedback OWNER TO baseline_fixture_owner;

--
-- Name: learner_mentor_matches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_mentor_matches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    mentor_id uuid NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    closed_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_mentor_matches_closed_check CHECK ((((status = 'active'::text) AND (closed_at IS NULL) AND (closed_reason IS NULL)) OR ((status = 'closed'::text) AND (closed_at IS NOT NULL) AND (closed_reason IS NOT NULL)))),
    CONSTRAINT learner_mentor_matches_closed_reason_check CHECK (((closed_reason IS NULL) OR ((char_length(btrim(closed_reason)) >= 1) AND (char_length(btrim(closed_reason)) <= 500)))),
    CONSTRAINT learner_mentor_matches_not_self CHECK ((learner_id <> mentor_id)),
    CONSTRAINT learner_mentor_matches_status_check CHECK ((status = ANY (ARRAY['active'::text, 'closed'::text])))
);


ALTER TABLE public.learner_mentor_matches OWNER TO baseline_fixture_owner;

--
-- Name: learner_mentor_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_mentor_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    match_id uuid NOT NULL,
    learner_id uuid NOT NULL,
    mentor_id uuid NOT NULL,
    scheduled_at timestamp with time zone NOT NULL,
    duration_minutes integer DEFAULT 30 NOT NULL,
    status text DEFAULT 'scheduled'::text NOT NULL,
    cancelled_reason text,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_mentor_sessions_cancelled_reason_check CHECK (((cancelled_reason IS NULL) OR ((char_length(btrim(cancelled_reason)) >= 1) AND (char_length(btrim(cancelled_reason)) <= 500)))),
    CONSTRAINT learner_mentor_sessions_duration_minutes_check CHECK (((duration_minutes >= 15) AND (duration_minutes <= 180))),
    CONSTRAINT learner_mentor_sessions_state_check CHECK ((((status = 'scheduled'::text) AND (completed_at IS NULL) AND (cancelled_at IS NULL) AND (cancelled_reason IS NULL)) OR ((status = 'completed'::text) AND (completed_at IS NOT NULL) AND (cancelled_at IS NULL) AND (cancelled_reason IS NULL)) OR ((status = 'cancelled'::text) AND (cancelled_at IS NOT NULL) AND (cancelled_reason IS NOT NULL) AND (completed_at IS NULL)))),
    CONSTRAINT learner_mentor_sessions_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'completed'::text, 'cancelled'::text])))
);


ALTER TABLE public.learner_mentor_sessions OWNER TO baseline_fixture_owner;

--
-- Name: learner_opportunity_filters; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_opportunity_filters (
    learner_id uuid NOT NULL,
    country_code character(2),
    region text,
    city text,
    workplace_types text[] DEFAULT ARRAY[]::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_opportunity_filters_city_check CHECK (((city IS NULL) OR ((char_length(btrim(city)) >= 1) AND (char_length(btrim(city)) <= 100)))),
    CONSTRAINT learner_opportunity_filters_region_check CHECK (((region IS NULL) OR ((char_length(btrim(region)) >= 1) AND (char_length(btrim(region)) <= 100)))),
    CONSTRAINT learner_opportunity_filters_workplace_check CHECK ((workplace_types <@ ARRAY['onsite'::text, 'hybrid'::text, 'remote'::text]))
);


ALTER TABLE public.learner_opportunity_filters OWNER TO baseline_fixture_owner;

--
-- Name: learner_opportunity_reminders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_opportunity_reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    opening_id bigint NOT NULL,
    remind_at timestamp with time zone NOT NULL,
    note text,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    notified_at timestamp with time zone,
    CONSTRAINT learner_opportunity_reminders_future_check CHECK ((remind_at > created_at)),
    CONSTRAINT learner_opportunity_reminders_note_check CHECK (((note IS NULL) OR ((char_length(btrim(note)) >= 1) AND (char_length(btrim(note)) <= 500)))),
    CONSTRAINT learner_opportunity_reminders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'done'::text, 'dismissed'::text])))
);


ALTER TABLE public.learner_opportunity_reminders OWNER TO baseline_fixture_owner;

--
-- Name: learner_opportunity_shortlist; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_opportunity_shortlist (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    opening_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.learner_opportunity_shortlist OWNER TO baseline_fixture_owner;

--
-- Name: learner_portfolio_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_portfolio_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    portfolio_id uuid NOT NULL,
    kind text NOT NULL,
    work_sample_id uuid,
    skill_name text,
    "position" integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_portfolio_items_kind_check CHECK ((kind = ANY (ARRAY['work_sample'::text, 'verified_skill'::text]))),
    CONSTRAINT learner_portfolio_items_position_check CHECK (("position" >= 0)),
    CONSTRAINT learner_portfolio_items_shape_check CHECK ((((kind = 'work_sample'::text) AND (work_sample_id IS NOT NULL) AND (skill_name IS NULL)) OR ((kind = 'verified_skill'::text) AND (work_sample_id IS NULL) AND (skill_name IS NOT NULL)))),
    CONSTRAINT learner_portfolio_items_skill_name_check CHECK (((skill_name IS NULL) OR ((char_length(btrim(skill_name)) >= 1) AND (char_length(btrim(skill_name)) <= 200))))
);


ALTER TABLE public.learner_portfolio_items OWNER TO baseline_fixture_owner;

--
-- Name: learner_portfolio_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_portfolio_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    portfolio_id uuid NOT NULL,
    token text NOT NULL,
    items jsonb DEFAULT '{"skillNames": [], "workSampleIds": []}'::jsonb NOT NULL,
    created_by uuid,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_portfolio_links_items_check CHECK (((jsonb_typeof(items) = 'object'::text) AND (jsonb_typeof((items -> 'workSampleIds'::text)) = 'array'::text) AND (jsonb_typeof((items -> 'skillNames'::text)) = 'array'::text))),
    CONSTRAINT learner_portfolio_links_token_stored_shape CHECK ((token ~ '^(v1\.)?[0-9a-f]{64}$'::text))
);


ALTER TABLE public.learner_portfolio_links OWNER TO baseline_fixture_owner;

--
-- Name: learner_portfolio_shares; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_portfolio_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    portfolio_id uuid NOT NULL,
    viewer_id uuid NOT NULL,
    items jsonb DEFAULT '{"skillNames": [], "workSampleIds": []}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT learner_portfolio_shares_items_check CHECK (((jsonb_typeof(items) = 'object'::text) AND (jsonb_typeof((items -> 'workSampleIds'::text)) = 'array'::text) AND (jsonb_typeof((items -> 'skillNames'::text)) = 'array'::text))),
    CONSTRAINT learner_portfolio_shares_not_self CHECK ((viewer_id IS DISTINCT FROM created_by))
);


ALTER TABLE public.learner_portfolio_shares OWNER TO baseline_fixture_owner;

--
-- Name: learner_portfolios; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_portfolios (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    title text NOT NULL,
    summary text,
    status text DEFAULT 'draft'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT learner_portfolios_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT learner_portfolios_summary_check CHECK (((summary IS NULL) OR ((char_length(btrim(summary)) >= 1) AND (char_length(btrim(summary)) <= 2000)))),
    CONSTRAINT learner_portfolios_title_check CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 200)))
);


ALTER TABLE public.learner_portfolios OWNER TO baseline_fixture_owner;

--
-- Name: learner_practice_revision_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_practice_revision_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    submission_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT learner_practice_revision_requests_reason_check CHECK (((char_length(btrim(reason)) >= 1) AND (char_length(btrim(reason)) <= 1000))),
    CONSTRAINT learner_practice_revision_requests_resolved_check CHECK ((((status = 'open'::text) AND (resolved_at IS NULL)) OR ((status <> 'open'::text) AND (resolved_at IS NOT NULL)))),
    CONSTRAINT learner_practice_revision_requests_status_check CHECK ((status = ANY (ARRAY['open'::text, 'withdrawn'::text, 'superseded'::text])))
);


ALTER TABLE public.learner_practice_revision_requests OWNER TO baseline_fixture_owner;

--
-- Name: learner_practice_submissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_practice_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    guide_id text NOT NULL,
    body text NOT NULL,
    link_url text,
    version integer DEFAULT 1 NOT NULL,
    revision_of_id uuid,
    status text DEFAULT 'submitted'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    attachment_key text,
    attachment_name text,
    attachment_mime text,
    attachment_size integer,
    moderation_status text DEFAULT 'pending'::text NOT NULL,
    moderation_note text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    CONSTRAINT learner_practice_submissions_attachment_mime_check CHECK (((attachment_mime IS NULL) OR ((char_length(attachment_mime) >= 1) AND (char_length(attachment_mime) <= 100)))),
    CONSTRAINT learner_practice_submissions_attachment_name_check CHECK (((attachment_name IS NULL) OR ((char_length(attachment_name) >= 1) AND (char_length(attachment_name) <= 255)))),
    CONSTRAINT learner_practice_submissions_attachment_size_check CHECK (((attachment_size IS NULL) OR ((attachment_size >= 1) AND (attachment_size <= 10485760)))),
    CONSTRAINT learner_practice_submissions_body_check CHECK (((char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 5000))),
    CONSTRAINT learner_practice_submissions_link_url_check CHECK (((link_url IS NULL) OR (link_url ~ '^https?://'::text))),
    CONSTRAINT learner_practice_submissions_moderation_note_check CHECK (((moderation_note IS NULL) OR (char_length(btrim(moderation_note)) <= 500))),
    CONSTRAINT learner_practice_submissions_moderation_status_check CHECK ((moderation_status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT learner_practice_submissions_status_check CHECK ((status = 'submitted'::text)),
    CONSTRAINT learner_practice_submissions_version_check CHECK ((((revision_of_id IS NULL) AND (version = 1)) OR ((revision_of_id IS NOT NULL) AND (version >= 2))))
);


ALTER TABLE public.learner_practice_submissions OWNER TO baseline_fixture_owner;

--
-- Name: learner_program_exits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_program_exits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    program_id uuid NOT NULL,
    reason text NOT NULL,
    plan jsonb DEFAULT '{}'::jsonb NOT NULL,
    exited_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_program_exits_reason_check CHECK (((char_length(btrim(reason)) >= 1) AND (char_length(btrim(reason)) <= 500)))
);


ALTER TABLE public.learner_program_exits OWNER TO baseline_fixture_owner;

--
-- Name: learner_reminder_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_reminder_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    period_key text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_reminder_deliveries_kind_check CHECK ((kind = ANY (ARRAY['continue'::text, 'milestone'::text])))
);


ALTER TABLE public.learner_reminder_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: learner_reminder_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_reminder_settings (
    user_id uuid NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    cadence text DEFAULT 'daily'::text NOT NULL,
    continue_nudges boolean DEFAULT true NOT NULL,
    milestone_reminders boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_reminder_settings_cadence_check CHECK ((cadence = ANY (ARRAY['daily'::text, 'weekly'::text])))
);


ALTER TABLE public.learner_reminder_settings OWNER TO baseline_fixture_owner;

--
-- Name: learner_skill_assessments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_skill_assessments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    assessor_id uuid NOT NULL,
    match_id uuid NOT NULL,
    skill_name text NOT NULL,
    rubric_id uuid NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    decline_reason text,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    declined_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_skill_assessments_decline_reason_check CHECK (((decline_reason IS NULL) OR ((char_length(btrim(decline_reason)) >= 1) AND (char_length(btrim(decline_reason)) <= 500)))),
    CONSTRAINT learner_skill_assessments_not_self CHECK ((learner_id <> assessor_id)),
    CONSTRAINT learner_skill_assessments_skill_name_check CHECK (((char_length(btrim(skill_name)) >= 1) AND (char_length(btrim(skill_name)) <= 200))),
    CONSTRAINT learner_skill_assessments_state_check CHECK ((((status = 'requested'::text) AND (decided_at IS NULL) AND (decline_reason IS NULL) AND (declined_at IS NULL)) OR ((status = 'decided'::text) AND (decided_at IS NOT NULL) AND (decline_reason IS NULL) AND (declined_at IS NULL)) OR ((status = 'appealed'::text) AND (decided_at IS NOT NULL) AND (decline_reason IS NULL) AND (declined_at IS NULL)) OR ((status = 'declined'::text) AND (decided_at IS NULL) AND (declined_at IS NOT NULL) AND (decline_reason IS NOT NULL)) OR ((status = 'withdrawn'::text) AND (decided_at IS NULL) AND (decline_reason IS NULL) AND (declined_at IS NULL)))),
    CONSTRAINT learner_skill_assessments_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'decided'::text, 'appealed'::text, 'declined'::text, 'withdrawn'::text])))
);


ALTER TABLE public.learner_skill_assessments OWNER TO baseline_fixture_owner;

--
-- Name: learner_skill_baseline; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_skill_baseline (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    skill_name text NOT NULL,
    level text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_skill_baseline_level_check CHECK ((level = ANY (ARRAY['know'::text, 'learning'::text]))),
    CONSTRAINT learner_skill_baseline_skill_name_check CHECK (((char_length(btrim(skill_name)) >= 1) AND (char_length(btrim(skill_name)) <= 200)))
);


ALTER TABLE public.learner_skill_baseline OWNER TO baseline_fixture_owner;

--
-- Name: learner_training_corrections; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_training_corrections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    guide_id text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_training_corrections_decision_note_check CHECK (((decision_note IS NULL) OR ((char_length(btrim(decision_note)) >= 1) AND (char_length(btrim(decision_note)) <= 500)))),
    CONSTRAINT learner_training_corrections_guide_id_check CHECK (((char_length(btrim(guide_id)) >= 1) AND (char_length(btrim(guide_id)) <= 100))),
    CONSTRAINT learner_training_corrections_reason_check CHECK (((char_length(btrim(reason)) >= 1) AND (char_length(btrim(reason)) <= 500))),
    CONSTRAINT learner_training_corrections_reject_note_check CHECK (((status <> 'rejected'::text) OR (decision_note IS NOT NULL))),
    CONSTRAINT learner_training_corrections_state_check CHECK ((((status = ANY (ARRAY['open'::text, 'withdrawn'::text])) AND (decided_at IS NULL) AND (decided_by IS NULL)) OR ((status = ANY (ARRAY['approved'::text, 'rejected'::text])) AND (decided_at IS NOT NULL) AND (decided_by IS NOT NULL)))),
    CONSTRAINT learner_training_corrections_status_check CHECK ((status = ANY (ARRAY['open'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text])))
);


ALTER TABLE public.learner_training_corrections OWNER TO baseline_fixture_owner;

--
-- Name: learner_work_samples; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.learner_work_samples (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    learner_id uuid NOT NULL,
    submission_id uuid NOT NULL,
    title text NOT NULL,
    caption text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT learner_work_samples_caption_check CHECK (((caption IS NULL) OR ((char_length(btrim(caption)) >= 1) AND (char_length(btrim(caption)) <= 500)))),
    CONSTRAINT learner_work_samples_title_check CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 100)))
);


ALTER TABLE public.learner_work_samples OWNER TO baseline_fixture_owner;

--
-- Name: legal_acceptance_ip_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_acceptance_ip_private (
    acceptance_id uuid NOT NULL,
    ip_address_encrypted text NOT NULL
);


ALTER TABLE public.legal_acceptance_ip_private OWNER TO baseline_fixture_owner;

--
-- Name: legal_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action_type character varying(50) NOT NULL,
    resource_type character varying(50) NOT NULL,
    resource_id character varying(255),
    document_id uuid,
    section_id uuid,
    user_id uuid,
    old_values jsonb,
    new_values jsonb,
    change_description text,
    ip_address character varying(45),
    user_agent text,
    session_id character varying(255),
    created_at timestamp without time zone DEFAULT now(),
    document_type character varying(100),
    actor_id uuid,
    actor_role character varying(50),
    status character varying(30),
    metadata jsonb
);


ALTER TABLE public.legal_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: legal_change_notifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_change_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    notification_type character varying(50) NOT NULL,
    subject_line character varying(255),
    email_body text,
    sent_at timestamp without time zone,
    recipients_count integer DEFAULT 0,
    delivered_count integer DEFAULT 0,
    failed_count integer DEFAULT 0,
    send_to_segment character varying(50),
    requires_user_action boolean DEFAULT false,
    created_by uuid,
    created_at timestamp without time zone DEFAULT now(),
    CONSTRAINT valid_notification_type CHECK (((notification_type)::text = ANY ((ARRAY['update_notification'::character varying, 'reacceptance_required'::character varying, 'critical_change'::character varying])::text[])))
);


ALTER TABLE public.legal_change_notifications OWNER TO baseline_fixture_owner;

--
-- Name: legal_compliance_holds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_compliance_holds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    hold_reason character varying(100) NOT NULL,
    held_until timestamp without time zone NOT NULL,
    description text,
    placed_by uuid NOT NULL,
    placed_at timestamp without time zone DEFAULT now(),
    notify_admins boolean DEFAULT true,
    CONSTRAINT valid_hold_reason CHECK (((hold_reason)::text = ANY ((ARRAY['litigation'::character varying, 'regulatory_review'::character varying, 'dispute_resolution'::character varying, 'policy_review'::character varying])::text[])))
);


ALTER TABLE public.legal_compliance_holds OWNER TO baseline_fixture_owner;

--
-- Name: legal_data_retention; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_data_retention (
    document_id uuid NOT NULL,
    retain_until timestamp without time zone,
    archive_method character varying(50) DEFAULT 'cold_storage'::character varying NOT NULL,
    backup_location character varying(255),
    backup_created_at timestamp without time zone,
    archived_at timestamp without time zone,
    archived_by uuid,
    CONSTRAINT valid_archive_method CHECK (((archive_method)::text = ANY ((ARRAY['cold_storage'::character varying, 'delete'::character varying, 'anonymize'::character varying])::text[])))
);


ALTER TABLE public.legal_data_retention OWNER TO baseline_fixture_owner;

--
-- Name: legal_dispute_references; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_dispute_references (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    version_number integer NOT NULL,
    dispute_id uuid NOT NULL,
    dispute_reason character varying(255),
    resolved_at timestamp without time zone,
    resolution_notes text,
    created_at timestamp without time zone DEFAULT now(),
    resolved_by uuid
);


ALTER TABLE public.legal_dispute_references OWNER TO baseline_fixture_owner;

--
-- Name: legal_document_approvals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_document_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    requested_at timestamp without time zone DEFAULT now(),
    change_summary text,
    changed_sections character varying(100)[],
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp without time zone,
    review_comments text,
    scheduled_publish_date timestamp without time zone,
    CONSTRAINT valid_approval_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'revisions_requested'::character varying])::text[])))
);


ALTER TABLE public.legal_document_approvals OWNER TO baseline_fixture_owner;

--
-- Name: legal_document_drafts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_document_drafts (
    id text NOT NULL,
    title text NOT NULL,
    category text NOT NULL,
    description text,
    version integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    sections jsonb DEFAULT '[]'::jsonb NOT NULL,
    change_summary text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid,
    approval_requested_by uuid,
    approval_requested_at timestamp with time zone,
    approved_by uuid,
    approved_at timestamp with time zone
);


ALTER TABLE public.legal_document_drafts OWNER TO baseline_fixture_owner;

--
-- Name: legal_document_sections; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_document_sections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    section_key character varying(100) NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    content text NOT NULL,
    content_html text,
    section_order integer DEFAULT 0,
    is_collapsible boolean DEFAULT false,
    requires_explicit_acceptance boolean DEFAULT false,
    is_critical boolean DEFAULT false,
    affects_transactions boolean DEFAULT false,
    created_by uuid,
    created_at timestamp without time zone DEFAULT now(),
    updated_by uuid,
    updated_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.legal_document_sections OWNER TO baseline_fixture_owner;

--
-- Name: legal_document_translations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_document_translations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    language_code character varying(10) NOT NULL,
    language_name character varying(50) NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    content text NOT NULL,
    version_number integer NOT NULL,
    effective_date timestamp without time zone,
    status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    needs_review boolean DEFAULT false,
    translated_by uuid,
    translated_at timestamp without time zone DEFAULT now(),
    reviewed_by uuid,
    reviewed_at timestamp without time zone,
    published_by uuid,
    published_at timestamp without time zone,
    CONSTRAINT valid_translation_status CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'pending_review'::character varying, 'scheduled'::character varying, 'live'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.legal_document_translations OWNER TO baseline_fixture_owner;

--
-- Name: legal_document_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_document_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    version_number integer NOT NULL,
    title character varying(255) NOT NULL,
    content text NOT NULL,
    change_summary text,
    changed_sections character varying(100)[],
    status character varying(20) NOT NULL,
    effective_date timestamp without time zone,
    created_by uuid,
    created_at timestamp without time zone DEFAULT now(),
    published_by uuid,
    published_at timestamp without time zone,
    CONSTRAINT valid_version_status CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'pending_review'::character varying, 'scheduled'::character varying, 'live'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.legal_document_versions OWNER TO baseline_fixture_owner;

--
-- Name: legal_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category character varying(50) NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    current_version integer DEFAULT 1,
    current_content text NOT NULL,
    status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    effective_date timestamp without time zone,
    archived_at timestamp without time zone,
    requires_reacceptance boolean DEFAULT false,
    is_critical boolean DEFAULT false,
    notify_users boolean DEFAULT false,
    grandfather_existing boolean DEFAULT true,
    languages character varying(20)[] DEFAULT ARRAY['en'::text],
    default_language character varying(10) DEFAULT 'en'::character varying,
    created_by uuid,
    created_at timestamp without time zone DEFAULT now(),
    updated_by uuid,
    updated_at timestamp without time zone DEFAULT now(),
    published_by uuid,
    published_at timestamp without time zone,
    awaiting_review_since timestamp without time zone,
    reviewed_by uuid,
    reviewed_at timestamp without time zone,
    review_notes text,
    CONSTRAINT valid_category CHECK (((category)::text = ANY ((ARRAY['terms_of_service'::character varying, 'privacy_policy'::character varying, 'helper_agreement'::character varying, 'seller_agreement'::character varying, 'payment_terms'::character varying, 'dispute_resolution'::character varying, 'data_retention'::character varying, 'background_check_policy'::character varying, 'fcra_compliance'::character varying, 'incident_response'::character varying, 'accessibility_policy'::character varying])::text[]))),
    CONSTRAINT valid_status CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'pending_review'::character varying, 'scheduled'::character varying, 'live'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.legal_documents OWNER TO baseline_fixture_owner;

--
-- Name: legal_notification_tracking; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_notification_tracking (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    notification_id uuid NOT NULL,
    user_id uuid NOT NULL,
    sent_at timestamp without time zone,
    delivered_at timestamp without time zone,
    opened_at timestamp without time zone,
    clicked_at timestamp without time zone,
    failed_reason text,
    user_accepted_at timestamp without time zone,
    user_dismissed_at timestamp without time zone
);


ALTER TABLE public.legal_notification_tracking OWNER TO baseline_fixture_owner;

--
-- Name: legal_section_translations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_section_translations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    section_id uuid NOT NULL,
    language_code character varying(10) NOT NULL,
    language_name character varying(50) NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    content text NOT NULL,
    content_html text,
    version_number integer NOT NULL,
    effective_date timestamp without time zone,
    status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    needs_review boolean DEFAULT false,
    translated_by uuid,
    translated_at timestamp without time zone DEFAULT now(),
    reviewed_by uuid,
    reviewed_at timestamp without time zone,
    CONSTRAINT valid_section_translation_status CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'pending_review'::character varying, 'scheduled'::character varying, 'live'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.legal_section_translations OWNER TO baseline_fixture_owner;

--
-- Name: legal_section_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_section_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    section_id uuid NOT NULL,
    document_id uuid NOT NULL,
    version_number integer NOT NULL,
    title character varying(255) NOT NULL,
    content text NOT NULL,
    content_html text,
    change_summary text,
    diff_html text,
    status character varying(20) NOT NULL,
    effective_date timestamp without time zone,
    created_by uuid,
    created_at timestamp without time zone DEFAULT now(),
    published_by uuid,
    published_at timestamp without time zone,
    CONSTRAINT valid_section_status CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'pending_review'::character varying, 'scheduled'::character varying, 'live'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.legal_section_versions OWNER TO baseline_fixture_owner;

--
-- Name: legal_translation_status; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.legal_translation_status (
    document_id uuid NOT NULL,
    language_code character varying(10) NOT NULL,
    is_complete boolean DEFAULT false,
    percent_complete integer DEFAULT 0,
    due_date timestamp without time zone,
    assigned_to uuid
);


ALTER TABLE public.legal_translation_status OWNER TO baseline_fixture_owner;

--
-- Name: lender_agreement_signatures; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_agreement_signatures (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    agreement_version character varying(64) NOT NULL,
    document_hash character(64) NOT NULL,
    ip_address text,
    user_agent text,
    signed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.lender_agreement_signatures OWNER TO baseline_fixture_owner;

--
-- Name: lender_agreement_signatures_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.lender_agreement_signatures_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.lender_agreement_signatures_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: lender_agreement_signatures_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.lender_agreement_signatures_id_seq OWNED BY public.lender_agreement_signatures.id;


--
-- Name: lender_audit_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_audit_events (
    id bigint NOT NULL,
    event_type character varying(64) NOT NULL,
    entity_type character varying(64) NOT NULL,
    entity_id uuid,
    actor_user_id uuid,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.lender_audit_events OWNER TO baseline_fixture_owner;

--
-- Name: lender_audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.lender_audit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.lender_audit_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: lender_audit_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.lender_audit_events_id_seq OWNED BY public.lender_audit_events.id;


--
-- Name: lender_commitments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_commitments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    raise_id uuid NOT NULL,
    lender_user_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    payout_interval_months integer NOT NULL,
    status character varying(32) DEFAULT 'pending_payment'::character varying NOT NULL,
    payment_method character varying(16),
    idempotency_key character varying(255) NOT NULL,
    interest_starts_at timestamp with time zone,
    stripe_payment_intent_id character varying(255),
    stripe_charge_id character varying(255),
    proof_media_id uuid,
    proof_reference character varying(200),
    proof_submitted_at timestamp with time zone,
    proof_first_confirmed_by uuid,
    proof_second_confirmed_by uuid,
    proof_confirmed_at timestamp with time zone,
    failure_code character varying(64),
    failure_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    proof_storage_key character varying(512),
    proof_rejected_by uuid,
    proof_rejected_at timestamp with time zone,
    proof_reject_reason text,
    proof_encrypted_storage_key text,
    proof_encrypted_payload_format text,
    proof_encrypted_at timestamp with time zone,
    proof_mime_type text,
    proof_size_bytes integer,
    CONSTRAINT lender_commitments_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT lender_commitments_payment_method_check CHECK (((payment_method)::text = ANY ((ARRAY['card'::character varying, 'ach'::character varying, 'proof'::character varying])::text[]))),
    CONSTRAINT lender_commitments_payout_interval_months_check CHECK (((payout_interval_months > 0) AND (payout_interval_months <= 600))),
    CONSTRAINT lender_commitments_proof_approvers_distinct CHECK (((proof_first_confirmed_by IS NULL) OR (proof_second_confirmed_by IS NULL) OR (proof_first_confirmed_by <> proof_second_confirmed_by))),
    CONSTRAINT lender_commitments_proof_reject_distinct CHECK (((proof_rejected_by IS NULL) OR (proof_first_confirmed_by IS NULL) OR (proof_rejected_by <> proof_first_confirmed_by))),
    CONSTRAINT lender_commitments_proof_storage_key_len CHECK (((proof_storage_key IS NULL) OR (length((proof_storage_key)::text) <= 512))),
    CONSTRAINT lender_commitments_status_check CHECK (((status)::text = ANY ((ARRAY['pending_payment'::character varying, 'reserved'::character varying, 'awaiting_proof_review'::character varying, 'active'::character varying, 'failed'::character varying, 'cancelled'::character varying, 'refunded'::character varying, 'disputed'::character varying, 'matured'::character varying])::text[]))),
    CONSTRAINT lender_proof_shadow_check CHECK ((((proof_encrypted_storage_key IS NULL) AND (proof_encrypted_payload_format IS NULL) AND (proof_encrypted_at IS NULL) AND (proof_mime_type IS NULL) AND (proof_size_bytes IS NULL)) OR ((proof_storage_key IS NOT NULL) AND (proof_encrypted_storage_key IS NOT NULL) AND (proof_encrypted_payload_format IS NOT NULL) AND (proof_encrypted_at IS NOT NULL) AND (proof_mime_type IS NOT NULL) AND (proof_size_bytes IS NOT NULL) AND (proof_encrypted_storage_key ~ '^private/encrypted-lender-proofs/[a-f0-9]{64}[.]enc$'::text) AND (proof_encrypted_payload_format = 'lender-proof-v2'::text) AND (proof_mime_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'application/pdf'::text])) AND ((proof_size_bytes >= 1) AND (proof_size_bytes <= 10485760)))))
);


ALTER TABLE public.lender_commitments OWNER TO baseline_fixture_owner;

--
-- Name: lender_invitations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_invitations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email character varying(255) NOT NULL,
    invite_code_hash character(64) NOT NULL,
    proof_hash character(64),
    proof_expires_at timestamp with time zone,
    verification_code_hash character(64),
    verification_expires_at timestamp with time zone,
    verification_sent_at timestamp with time zone,
    invite_attempts integer DEFAULT 0 NOT NULL,
    verification_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    expires_at timestamp with time zone NOT NULL,
    status character varying(24) DEFAULT 'pending_send_approval'::character varying NOT NULL,
    created_by uuid NOT NULL,
    send_approved_by uuid,
    send_approved_at timestamp with time zone,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    consumed_at timestamp with time zone,
    accepted_by_user_id uuid,
    CONSTRAINT lender_invitations_consumed_requires_send_approval CHECK ((((status)::text <> 'consumed'::text) OR (send_approved_by IS NOT NULL))),
    CONSTRAINT lender_invitations_email_normalized CHECK (((email)::text = lower(TRIM(BOTH FROM email)))),
    CONSTRAINT lender_invitations_send_checker_distinct CHECK (((send_approved_by IS NULL) OR (send_approved_by <> created_by))),
    CONSTRAINT lender_invitations_status_check CHECK (((status)::text = ANY ((ARRAY['pending_send_approval'::character varying, 'approved_to_send'::character varying, 'sent'::character varying, 'expired'::character varying, 'revoked'::character varying, 'consumed'::character varying])::text[])))
);


ALTER TABLE public.lender_invitations OWNER TO baseline_fixture_owner;

--
-- Name: lender_payout_releases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_payout_releases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    scheduled_payout_id uuid NOT NULL,
    status character varying(24) DEFAULT 'pending_first_approval'::character varying NOT NULL,
    first_approved_by uuid,
    first_approved_at timestamp with time zone,
    second_approved_by uuid,
    second_approved_at timestamp with time zone,
    released_at timestamp with time zone,
    reject_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    requested_by uuid,
    payout_destination_ref character varying(255),
    stripe_outbound_ref character varying(255),
    stripe_transfer_id character varying(255),
    rejected_by uuid,
    rejected_at timestamp with time zone,
    transfer_status character varying(24),
    transfer_confirmed_at timestamp with time zone,
    transfer_reversed_at timestamp with time zone,
    CONSTRAINT lender_payout_releases_approvers_distinct CHECK (((first_approved_by IS NULL) OR (second_approved_by IS NULL) OR (first_approved_by <> second_approved_by))),
    CONSTRAINT lender_payout_releases_reject_distinct CHECK (((rejected_by IS NULL) OR (first_approved_by IS NULL) OR (rejected_by <> first_approved_by))),
    CONSTRAINT lender_payout_releases_released_dual_approval CHECK ((((status)::text <> 'released'::text) OR ((first_approved_by IS NOT NULL) AND (second_approved_by IS NOT NULL)))),
    CONSTRAINT lender_payout_releases_status_check CHECK (((status)::text = ANY ((ARRAY['pending_first_approval'::character varying, 'pending_second_approval'::character varying, 'approved'::character varying, 'rejected'::character varying, 'released'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.lender_payout_releases OWNER TO baseline_fixture_owner;

--
-- Name: lender_payout_sweep_failures; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_payout_sweep_failures (
    id bigint NOT NULL,
    scheduled_payout_id uuid NOT NULL,
    error_code character varying(80) NOT NULL,
    error_message text,
    attempts integer DEFAULT 1 NOT NULL,
    first_failed_at timestamp with time zone DEFAULT now() NOT NULL,
    last_failed_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone
);


ALTER TABLE public.lender_payout_sweep_failures OWNER TO baseline_fixture_owner;

--
-- Name: lender_payout_sweep_failures_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.lender_payout_sweep_failures_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.lender_payout_sweep_failures_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: lender_payout_sweep_failures_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.lender_payout_sweep_failures_id_seq OWNED BY public.lender_payout_sweep_failures.id;


--
-- Name: lender_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_profiles (
    user_id uuid NOT NULL,
    status character varying(24) DEFAULT 'pending_activation'::character varying NOT NULL,
    agreement_version character varying(64),
    agreement_signed_at timestamp with time zone,
    bank_account_linked_at timestamp with time zone,
    bank_account_label character varying(200),
    bank_account_last_four character varying(4),
    invitation_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    stripe_customer_id character varying(255),
    stripe_fc_account_id character varying(255),
    stripe_bank_payment_method_id character varying(255),
    agreement_document_hash character(64),
    agreement_ip text,
    agreement_user_agent text,
    CONSTRAINT lender_profiles_status_check CHECK (((status)::text = ANY ((ARRAY['pending_activation'::character varying, 'active'::character varying, 'suspended'::character varying])::text[])))
);


ALTER TABLE public.lender_profiles OWNER TO baseline_fixture_owner;

--
-- Name: lender_raises; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_raises (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title character varying(200) NOT NULL,
    goal_cents bigint NOT NULL,
    annual_rate_bps integer NOT NULL,
    term_months integer NOT NULL,
    deadline_at timestamp with time zone,
    minimum_slice_cents bigint,
    status character varying(24) DEFAULT 'draft'::character varying NOT NULL,
    reserved_cents bigint DEFAULT 0 NOT NULL,
    funded_cents bigint DEFAULT 0 NOT NULL,
    created_by uuid NOT NULL,
    open_requested_by uuid,
    open_first_approved_by uuid,
    open_first_approved_at timestamp with time zone,
    open_second_approved_by uuid,
    open_second_approved_at timestamp with time zone,
    opened_at timestamp with time zone,
    closed_at timestamp with time zone,
    close_early_kept boolean DEFAULT false NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lender_raises_annual_rate_bps_check CHECK (((annual_rate_bps >= 0) AND (annual_rate_bps <= 100000))),
    CONSTRAINT lender_raises_funded_cents_check CHECK ((funded_cents >= 0)),
    CONSTRAINT lender_raises_funded_within_goal CHECK (((funded_cents + reserved_cents) <= goal_cents)),
    CONSTRAINT lender_raises_goal_cents_check CHECK ((goal_cents > 0)),
    CONSTRAINT lender_raises_minimum_slice_cents_check CHECK (((minimum_slice_cents IS NULL) OR (minimum_slice_cents > 0))),
    CONSTRAINT lender_raises_open_approvers_distinct CHECK (((open_first_approved_by IS NULL) OR (open_second_approved_by IS NULL) OR (open_first_approved_by <> open_second_approved_by))),
    CONSTRAINT lender_raises_open_requester_distinct CHECK (((open_first_approved_by IS NULL) OR (open_requested_by IS NULL) OR (open_first_approved_by <> open_requested_by))),
    CONSTRAINT lender_raises_reserved_cents_check CHECK ((reserved_cents >= 0)),
    CONSTRAINT lender_raises_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'pending_open_approval'::character varying, 'open'::character varying, 'fully_funded'::character varying, 'closed'::character varying])::text[]))),
    CONSTRAINT lender_raises_term_months_check CHECK (((term_months > 0) AND (term_months <= 600)))
);


ALTER TABLE public.lender_raises OWNER TO baseline_fixture_owner;

--
-- Name: lender_scheduled_payouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_scheduled_payouts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    commitment_id uuid NOT NULL,
    sequence integer NOT NULL,
    kind character varying(16) NOT NULL,
    period_months integer DEFAULT 0 NOT NULL,
    due_date date NOT NULL,
    amount_cents bigint NOT NULL,
    status character varying(24) DEFAULT 'scheduled'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lender_scheduled_payouts_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT lender_scheduled_payouts_kind_check CHECK (((kind)::text = ANY ((ARRAY['interest'::character varying, 'principal'::character varying])::text[]))),
    CONSTRAINT lender_scheduled_payouts_status_check CHECK (((status)::text = ANY ((ARRAY['scheduled'::character varying, 'pending_release'::character varying, 'released'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.lender_scheduled_payouts OWNER TO baseline_fixture_owner;

--
-- Name: lender_tax_statements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_tax_statements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lender_user_id uuid NOT NULL,
    tax_year integer NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    total_interest_cents bigint DEFAULT 0 NOT NULL,
    total_principal_returned_cents bigint DEFAULT 0 NOT NULL,
    payload_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT lender_tax_statements_tax_year_check CHECK (((tax_year >= 2000) AND (tax_year <= 2100)))
);


ALTER TABLE public.lender_tax_statements OWNER TO baseline_fixture_owner;

--
-- Name: lender_withdrawal_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.lender_withdrawal_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lender_user_id uuid NOT NULL,
    commitment_id uuid,
    kind character varying(24) NOT NULL,
    amount_cents bigint NOT NULL,
    status character varying(32) DEFAULT 'notice_period'::character varying NOT NULL,
    notice_started_at timestamp with time zone DEFAULT now() NOT NULL,
    earliest_release_at timestamp with time zone NOT NULL,
    first_approved_by uuid,
    first_approved_at timestamp with time zone,
    second_approved_by uuid,
    second_approved_at timestamp with time zone,
    released_at timestamp with time zone,
    idempotency_key character varying(255) NOT NULL,
    reject_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    scheduled_payout_id uuid,
    stripe_transfer_id character varying(255),
    rejected_by uuid,
    rejected_at timestamp with time zone,
    transfer_status character varying(24),
    transfer_confirmed_at timestamp with time zone,
    transfer_reversed_at timestamp with time zone,
    CONSTRAINT lender_withdrawal_approvers_distinct CHECK (((first_approved_by IS NULL) OR (second_approved_by IS NULL) OR (first_approved_by <> second_approved_by))),
    CONSTRAINT lender_withdrawal_requests_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT lender_withdrawal_requests_kind_check CHECK (((kind)::text = ANY ((ARRAY['early'::character varying, 'maturity'::character varying])::text[]))),
    CONSTRAINT lender_withdrawal_requests_status_check CHECK (((status)::text = ANY ((ARRAY['notice_period'::character varying, 'pending_first_approval'::character varying, 'pending_second_approval'::character varying, 'approved'::character varying, 'rejected'::character varying, 'released'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT lender_withdrawals_reject_distinct CHECK (((rejected_by IS NULL) OR (first_approved_by IS NULL) OR (rejected_by <> first_approved_by)))
);


ALTER TABLE public.lender_withdrawal_requests OWNER TO baseline_fixture_owner;

--
-- Name: licenses_lookup; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.licenses_lookup (
    id integer NOT NULL,
    name character varying(200) NOT NULL,
    category character varying(100),
    is_active boolean DEFAULT true
);


ALTER TABLE public.licenses_lookup OWNER TO baseline_fixture_owner;

--
-- Name: licenses_lookup_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.licenses_lookup_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.licenses_lookup_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: licenses_lookup_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.licenses_lookup_id_seq OWNED BY public.licenses_lookup.id;


--
-- Name: life_habits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.life_habits (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    client_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    icon character varying(80) DEFAULT 'circle.fill'::character varying NOT NULL,
    streak integer DEFAULT 0 NOT NULL,
    completed_today boolean DEFAULT false NOT NULL,
    target_days_per_week integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT life_habits_streak_check CHECK ((streak >= 0)),
    CONSTRAINT life_habits_target_days_per_week_check CHECK (((target_days_per_week >= 1) AND (target_days_per_week <= 7)))
);


ALTER TABLE public.life_habits OWNER TO baseline_fixture_owner;

--
-- Name: life_habits_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.life_habits_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.life_habits_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: life_habits_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.life_habits_id_seq OWNED BY public.life_habits.id;


--
-- Name: login_agreement_ip_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.login_agreement_ip_private (
    agreement_id bigint NOT NULL,
    ip_address_encrypted text NOT NULL
);


ALTER TABLE public.login_agreement_ip_private OWNER TO baseline_fixture_owner;

--
-- Name: login_agreements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.login_agreements (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    full_name character varying(255) NOT NULL,
    ip_address character varying(45),
    user_agent text,
    agreed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.login_agreements OWNER TO baseline_fixture_owner;

--
-- Name: login_agreements_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.login_agreements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.login_agreements_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: login_agreements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.login_agreements_id_seq OWNED BY public.login_agreements.id;


--
-- Name: logistics_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_audit_log (
    id bigint NOT NULL,
    entity_type character varying(60) NOT NULL,
    entity_id integer NOT NULL,
    action character varying(80) NOT NULL,
    actor_user_id uuid,
    before_state jsonb,
    after_state jsonb,
    notes text,
    ip_address inet,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.logistics_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: logistics_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_audit_log_id_seq OWNED BY public.logistics_audit_log.id;


--
-- Name: logistics_buyer_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_buyer_quotes (
    id integer NOT NULL,
    reference text NOT NULL,
    subject_type text NOT NULL,
    purchase_order_id integer,
    participant_id integer,
    version integer NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    line_items jsonb DEFAULT '[]'::jsonb NOT NULL,
    subtotal_cents integer NOT NULL,
    fees_cents integer DEFAULT 0 NOT NULL,
    tax_cents integer DEFAULT 0 NOT NULL,
    total_cents integer NOT NULL,
    deposit_cents integer NOT NULL,
    final_cents integer NOT NULL,
    deposit_pct numeric(5,4),
    deposit_due_at timestamp with time zone,
    final_due_at timestamp with time zone,
    cancellation_terms text,
    valid_until timestamp with time zone,
    accepted_by_user_id uuid,
    accepted_at timestamp with time zone,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT logistics_buyer_quotes_currency_check CHECK ((currency = 'USD'::bpchar)),
    CONSTRAINT logistics_buyer_quotes_deposit_cents_check CHECK ((deposit_cents >= 0)),
    CONSTRAINT logistics_buyer_quotes_fees_cents_check CHECK ((fees_cents >= 0)),
    CONSTRAINT logistics_buyer_quotes_final_cents_check CHECK ((final_cents >= 0)),
    CONSTRAINT logistics_buyer_quotes_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'accepted'::text, 'rejected'::text, 'superseded'::text, 'expired'::text]))),
    CONSTRAINT logistics_buyer_quotes_subject_type_check CHECK ((subject_type = ANY (ARRAY['purchase_order'::text, 'pooled_participant'::text]))),
    CONSTRAINT logistics_buyer_quotes_subtotal_cents_check CHECK ((subtotal_cents >= 0)),
    CONSTRAINT logistics_buyer_quotes_tax_cents_check CHECK ((tax_cents >= 0)),
    CONSTRAINT logistics_buyer_quotes_total_cents_check CHECK ((total_cents > 0)),
    CONSTRAINT logistics_buyer_quotes_version_check CHECK ((version > 0)),
    CONSTRAINT logistics_quote_installments_sum CHECK (((deposit_cents + final_cents) = total_cents)),
    CONSTRAINT logistics_quote_single_subject CHECK ((((purchase_order_id IS NOT NULL) AND (participant_id IS NULL)) OR ((purchase_order_id IS NULL) AND (participant_id IS NOT NULL))))
);


ALTER TABLE public.logistics_buyer_quotes OWNER TO baseline_fixture_owner;

--
-- Name: logistics_buyer_quotes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_buyer_quotes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_buyer_quotes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_buyer_quotes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_buyer_quotes_id_seq OWNED BY public.logistics_buyer_quotes.id;


--
-- Name: logistics_campaign_approval_decisions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_campaign_approval_decisions (
    id integer NOT NULL,
    pooled_order_id integer NOT NULL,
    decision text NOT NULL,
    from_state text,
    to_state text,
    decided_by_user_id uuid,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_campaign_approval_decision CHECK ((decision = ANY (ARRAY['submitted_for_review'::text, 'withdrawn'::text, 'approved'::text, 'revisions_requested'::text, 'rejected'::text, 'placement_approved'::text])))
);


ALTER TABLE public.logistics_campaign_approval_decisions OWNER TO baseline_fixture_owner;

--
-- Name: logistics_campaign_approval_decisions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_campaign_approval_decisions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_campaign_approval_decisions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_campaign_approval_decisions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_campaign_approval_decisions_id_seq OWNED BY public.logistics_campaign_approval_decisions.id;


--
-- Name: logistics_claims; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_claims (
    id integer NOT NULL,
    reference character varying(40) NOT NULL,
    claim_type character varying(40) NOT NULL,
    purchase_order_id integer,
    shipment_id integer,
    pooled_order_id integer,
    participant_id integer,
    claimant_user_id uuid NOT NULL,
    status public.claim_status DEFAULT 'open'::public.claim_status,
    description text NOT NULL,
    claimed_amount_usd numeric(12,2),
    approved_amount_usd numeric(12,2),
    evidence_urls text[] DEFAULT '{}'::text[],
    resolution_notes text,
    assigned_to uuid,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.logistics_claims OWNER TO baseline_fixture_owner;

--
-- Name: logistics_claims_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_claims_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_claims_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_claims_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_claims_id_seq OWNED BY public.logistics_claims.id;


--
-- Name: logistics_custody_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_custody_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    shipment_id uuid NOT NULL,
    event_type character varying(32) NOT NULL,
    actor_user_id uuid,
    actor_role character varying(24) DEFAULT 'system'::character varying NOT NULL,
    station_id uuid,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT logistics_custody_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['created'::character varying, 'intake'::character varying, 'driver_accepted'::character varying, 'dispatched'::character varying, 'arrived_dest'::character varying, 'out_for_delivery'::character varying, 'delivered'::character varying, 'exception'::character varying, 'returned'::character varying, 'cancelled'::character varying, 'storage_fee_paid'::character varying, 'claim_opened'::character varying, 'recipient_consent'::character varying, 'prepaid_funded'::character varying, 'handoff_pending'::character varying, 'handoff_confirmed'::character varying, 'exception_resolved'::character varying, 'reweighed'::character varying, 'sender_consent'::character varying, 'lost'::character varying, 'escrow_resolved'::character varying, 'bond_slashed'::character varying])::text[])))
);


ALTER TABLE public.logistics_custody_events OWNER TO baseline_fixture_owner;

--
-- Name: logistics_driver_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_driver_profiles (
    user_id uuid NOT NULL,
    vehicle_type character varying(20) DEFAULT 'moto'::character varying NOT NULL,
    service_area character varying(160),
    bond_minor bigint DEFAULT 0 NOT NULL,
    bond_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    rating_sum integer DEFAULT 0 NOT NULL,
    rating_count integer DEFAULT 0 NOT NULL,
    completed_runs integer DEFAULT 0 NOT NULL,
    custody_breaks integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    bond_idempotency_key character varying(160),
    bond_idempotency_fingerprint character varying(64),
    CONSTRAINT logistics_driver_profiles_bond_minor_check CHECK ((bond_minor >= 0)),
    CONSTRAINT logistics_driver_profiles_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying, 'closed'::character varying])::text[]))),
    CONSTRAINT logistics_driver_profiles_vehicle_type_check CHECK (((vehicle_type)::text = ANY ((ARRAY['moto'::character varying, 'car'::character varying, 'truck'::character varying, 'bicycle'::character varying, 'foot'::character varying])::text[])))
);


ALTER TABLE public.logistics_driver_profiles OWNER TO baseline_fixture_owner;

--
-- Name: logistics_escrow_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_escrow_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    shipment_id uuid NOT NULL,
    kind character varying(32) NOT NULL,
    amount_minor bigint NOT NULL,
    currency character(3) NOT NULL,
    payee_user_id uuid,
    idempotency_key character varying(200) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT logistics_escrow_entries_amount_minor_check CHECK ((amount_minor >= 0)),
    CONSTRAINT logistics_escrow_entries_kind_check CHECK (((kind)::text = ANY ((ARRAY['hold'::character varying, 'recipient_hold'::character varying, 'release_driver'::character varying, 'release_origin_station'::character varying, 'release_dest_station'::character varying, 'platform_fee'::character varying, 'insurance_pool'::character varying, 'refund'::character varying, 'storage_fee'::character varying, 'claim_payout'::character varying, 'prepaid_funding'::character varying, 'partner_refund'::character varying, 'bond_forfeiture'::character varying])::text[])))
);


ALTER TABLE public.logistics_escrow_entries OWNER TO baseline_fixture_owner;

--
-- Name: logistics_fresh_auth_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_fresh_auth_events (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    method character varying(20) DEFAULT 'totp'::character varying NOT NULL,
    purpose character varying(80) DEFAULT 'logistics_refund_approve'::character varying NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL,
    ip_hash character varying(128),
    auth_hash character varying(128) NOT NULL,
    consumed_at timestamp with time zone
);


ALTER TABLE public.logistics_fresh_auth_events OWNER TO baseline_fixture_owner;

--
-- Name: logistics_fresh_auth_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_fresh_auth_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_fresh_auth_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_fresh_auth_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_fresh_auth_events_id_seq OWNED BY public.logistics_fresh_auth_events.id;


--
-- Name: logistics_internal_access_credentials; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_internal_access_credentials (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    internal_name character varying(80) NOT NULL,
    security_key_hash text NOT NULL,
    operations_enabled boolean DEFAULT false NOT NULL,
    compliance_enabled boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    last_verified_at timestamp with time zone,
    last_verified_route character varying(32),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    admin_portal_enabled boolean DEFAULT false NOT NULL
);


ALTER TABLE public.logistics_internal_access_credentials OWNER TO baseline_fixture_owner;

--
-- Name: logistics_internal_access_credentials_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_internal_access_credentials_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_internal_access_credentials_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_internal_access_credentials_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_internal_access_credentials_id_seq OWNED BY public.logistics_internal_access_credentials.id;


--
-- Name: logistics_lanes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_lanes (
    id integer NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(200) NOT NULL,
    description text,
    origin_country character(2) NOT NULL,
    destination_country character(2) NOT NULL,
    allowed_buyer_countries character(2)[] DEFAULT '{}'::bpchar[],
    allowed_buyer_roles public.logistics_user_role[] DEFAULT '{}'::public.logistics_user_role[],
    restricted_categories text[] DEFAULT '{}'::text[],
    doc_requirements jsonb DEFAULT '[]'::jsonb,
    freight_options public.freight_option[] DEFAULT '{}'::public.freight_option[],
    customs_complexity smallint DEFAULT 1,
    risk_tier public.logistics_risk_tier DEFAULT 'low'::public.logistics_risk_tier,
    fulfillment_model public.logistics_fulfillment_model DEFAULT 'direct'::public.logistics_fulfillment_model,
    default_markup_pct numeric(6,4) DEFAULT 0.15,
    default_sourcing_fee_cents integer DEFAULT 0,
    default_freight_est_cents integer DEFAULT 0,
    default_customs_fee_cents integer DEFAULT 0,
    default_warehouse_fee_cents integer DEFAULT 0,
    default_last_mile_cents integer DEFAULT 0,
    min_order_value_cents integer DEFAULT 0,
    max_order_value_cents integer,
    requires_business_verification boolean DEFAULT false,
    requires_manual_approval boolean DEFAULT false,
    requires_reseller_approval boolean DEFAULT false,
    is_active boolean DEFAULT true,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT logistics_lanes_customs_complexity_check CHECK (((customs_complexity >= 1) AND (customs_complexity <= 5)))
);


ALTER TABLE public.logistics_lanes OWNER TO baseline_fixture_owner;

--
-- Name: logistics_lanes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_lanes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_lanes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_lanes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_lanes_id_seq OWNED BY public.logistics_lanes.id;


--
-- Name: logistics_parcel_claims; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_parcel_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    shipment_id uuid NOT NULL,
    claimant_user_id uuid NOT NULL,
    kind character varying(16) NOT NULL,
    amount_minor bigint NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    evidence text,
    status character varying(16) DEFAULT 'open'::character varying NOT NULL,
    decided_by uuid,
    decision_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    loss_attribution character varying(24),
    bond_slash_minor bigint DEFAULT 0 NOT NULL,
    bond_slash_currency character(3),
    attributed_driver_user_id uuid,
    CONSTRAINT logistics_parcel_claims_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT logistics_parcel_claims_bond_slash_minor_check CHECK ((bond_slash_minor >= 0)),
    CONSTRAINT logistics_parcel_claims_kind_check CHECK (((kind)::text = ANY ((ARRAY['loss'::character varying, 'damage'::character varying, 'delay'::character varying])::text[]))),
    CONSTRAINT logistics_parcel_claims_loss_attribution_check CHECK (((loss_attribution IS NULL) OR ((loss_attribution)::text = ANY ((ARRAY['driver_custody'::character varying, 'station_custody'::character varying, 'unattributed'::character varying, 'exculpated'::character varying])::text[])))),
    CONSTRAINT logistics_parcel_claims_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'approved'::character varying, 'denied'::character varying, 'paid'::character varying])::text[])))
);


ALTER TABLE public.logistics_parcel_claims OWNER TO baseline_fixture_owner;

--
-- Name: logistics_parcel_config; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_parcel_config (
    key character varying(80) NOT NULL,
    value jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.logistics_parcel_config OWNER TO baseline_fixture_owner;

--
-- Name: logistics_payment_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_payment_attempts (
    id integer NOT NULL,
    idempotency_key text NOT NULL,
    buyer_user_id uuid NOT NULL,
    subject_type text NOT NULL,
    purchase_order_id integer,
    participant_id integer,
    quote_id integer,
    installment text NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    method text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    stripe_payment_intent_id text,
    failure_code text,
    failure_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    stripe_client_secret text,
    CONSTRAINT logistics_attempt_single_subject CHECK ((((purchase_order_id IS NOT NULL) AND (participant_id IS NULL)) OR ((purchase_order_id IS NULL) AND (participant_id IS NOT NULL)))),
    CONSTRAINT logistics_attempts_client_secret_never_stored CHECK ((stripe_client_secret IS NULL)),
    CONSTRAINT logistics_payment_attempts_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT logistics_payment_attempts_currency_check CHECK ((currency = 'USD'::bpchar)),
    CONSTRAINT logistics_payment_attempts_installment_check CHECK ((installment = ANY (ARRAY['deposit'::text, 'final'::text]))),
    CONSTRAINT logistics_payment_attempts_method_check CHECK ((method = ANY (ARRAY['stripe'::text, 'credit'::text]))),
    CONSTRAINT logistics_payment_attempts_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'succeeded'::text, 'failed'::text, 'canceled'::text, 'superseded'::text]))),
    CONSTRAINT logistics_payment_attempts_subject_type_check CHECK ((subject_type = ANY (ARRAY['purchase_order'::text, 'pooled_participant'::text])))
);


ALTER TABLE public.logistics_payment_attempts OWNER TO baseline_fixture_owner;

--
-- Name: logistics_payment_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_payment_attempts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_payment_attempts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_payment_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_payment_attempts_id_seq OWNED BY public.logistics_payment_attempts.id;


--
-- Name: logistics_reconciliation_queue; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_reconciliation_queue (
    id bigint NOT NULL,
    source character varying(40) NOT NULL,
    entity_id integer NOT NULL,
    reason character varying(200) NOT NULL,
    payload jsonb,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    claimed_by uuid,
    claimed_at timestamp with time zone,
    resolved_at timestamp with time zone,
    resolution_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_recon_queue_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'claimed'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.logistics_reconciliation_queue OWNER TO baseline_fixture_owner;

--
-- Name: logistics_reconciliation_queue_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_reconciliation_queue_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_reconciliation_queue_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_reconciliation_queue_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_reconciliation_queue_id_seq OWNED BY public.logistics_reconciliation_queue.id;


--
-- Name: logistics_recurring_procurement_programs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_recurring_procurement_programs (
    id integer NOT NULL,
    business_id integer,
    owner_user_id uuid NOT NULL,
    lane_id integer,
    sourcing_request_id integer,
    title character varying(240) NOT NULL,
    category character varying(120),
    description text,
    cadence character varying(40) DEFAULT 'monthly'::character varying NOT NULL,
    target_qty integer,
    target_unit character varying(40) DEFAULT 'unit'::character varying,
    preferred_freight public.freight_option,
    destination_country character(2),
    destination_city character varying(100),
    budget_max_usd numeric(12,2),
    status character varying(30) DEFAULT 'draft'::character varying NOT NULL,
    next_run_date date,
    last_run_date date,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.logistics_recurring_procurement_programs OWNER TO baseline_fixture_owner;

--
-- Name: logistics_recurring_procurement_programs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_recurring_procurement_programs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_recurring_procurement_programs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_recurring_procurement_programs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_recurring_procurement_programs_id_seq OWNED BY public.logistics_recurring_procurement_programs.id;


--
-- Name: logistics_recurring_routes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_recurring_routes (
    id integer NOT NULL,
    owner_user_id uuid NOT NULL,
    title character varying(240) NOT NULL,
    origin_label character varying(240) NOT NULL,
    destination_label character varying(240) NOT NULL,
    cadence character varying(20) DEFAULT 'weekly'::character varying NOT NULL,
    weekday smallint,
    window_start time without time zone,
    window_end time without time zone,
    vehicle_type character varying(30) DEFAULT 'moto'::character varying NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT logistics_recurring_routes_cadence_check CHECK (((cadence)::text = ANY ((ARRAY['daily'::character varying, 'weekly'::character varying, 'biweekly'::character varying, 'monthly'::character varying])::text[]))),
    CONSTRAINT logistics_recurring_routes_check CHECK (((window_start IS NULL) OR (window_end IS NULL) OR (window_end > window_start))),
    CONSTRAINT logistics_recurring_routes_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'paused'::character varying, 'archived'::character varying])::text[]))),
    CONSTRAINT logistics_recurring_routes_vehicle_type_check CHECK (((vehicle_type)::text = ANY ((ARRAY['moto'::character varying, 'van'::character varying, 'truck'::character varying])::text[]))),
    CONSTRAINT logistics_recurring_routes_weekday_check CHECK (((weekday IS NULL) OR ((weekday >= 0) AND (weekday <= 6))))
);


ALTER TABLE public.logistics_recurring_routes OWNER TO baseline_fixture_owner;

--
-- Name: logistics_recurring_routes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_recurring_routes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_recurring_routes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_recurring_routes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_recurring_routes_id_seq OWNED BY public.logistics_recurring_routes.id;


--
-- Name: logistics_refund_cases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_refund_cases (
    id integer NOT NULL,
    reference character varying(40) NOT NULL,
    claim_id integer,
    purchase_order_id integer,
    pooled_order_id integer,
    participant_id integer,
    user_id uuid NOT NULL,
    refund_reason character varying(200) NOT NULL,
    requested_amount_usd numeric(12,2) NOT NULL,
    approved_amount_usd numeric(12,2),
    status character varying(30) DEFAULT 'pending'::character varying,
    stripe_refund_id character varying(100),
    processed_by uuid,
    processed_at timestamp with time zone,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    proposed_by uuid,
    approved_by uuid,
    approved_at timestamp with time zone,
    rejection_reason text,
    refund_method character varying(20),
    original_payment_attempt_id character varying(100),
    amount_cents integer,
    fresh_auth_at timestamp with time zone,
    processor_ref character varying(100),
    CONSTRAINT chk_refund_cases_amount_cents CHECK (((amount_cents IS NULL) OR (amount_cents > 0))),
    CONSTRAINT chk_refund_cases_method CHECK (((refund_method IS NULL) OR ((refund_method)::text = ANY ((ARRAY['stripe'::character varying, 'credit'::character varying])::text[])))),
    CONSTRAINT chk_refund_cases_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'reviewing'::character varying, 'approved'::character varying, 'processed'::character varying, 'rejected'::character varying, 'proposed'::character varying, 'executing'::character varying, 'failed'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.logistics_refund_cases OWNER TO baseline_fixture_owner;

--
-- Name: logistics_refund_cases_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_refund_cases_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_refund_cases_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_refund_cases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_refund_cases_id_seq OWNED BY public.logistics_refund_cases.id;


--
-- Name: logistics_refund_decisions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_refund_decisions (
    id bigint NOT NULL,
    refund_case_id integer NOT NULL,
    actor_user_id uuid,
    action character varying(30) NOT NULL,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    reason text,
    fresh_auth_ref character varying(128),
    metadata jsonb
);


ALTER TABLE public.logistics_refund_decisions OWNER TO baseline_fixture_owner;

--
-- Name: logistics_refund_decisions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_refund_decisions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_refund_decisions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_refund_decisions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_refund_decisions_id_seq OWNED BY public.logistics_refund_decisions.id;


--
-- Name: logistics_return_cases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_return_cases (
    id integer NOT NULL,
    reference character varying(60) NOT NULL,
    owner_user_id uuid NOT NULL,
    purchase_order_id integer,
    supplier_product_id integer,
    reason character varying(60) NOT NULL,
    condition_notes text,
    quantity integer DEFAULT 1 NOT NULL,
    status character varying(30) DEFAULT 'requested'::character varying NOT NULL,
    disposition character varying(30),
    custody_scanned_at timestamp with time zone,
    inspected_at timestamp with time zone,
    restocked_at timestamp with time zone,
    handled_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT logistics_return_cases_disposition_check CHECK (((disposition IS NULL) OR ((disposition)::text = ANY ((ARRAY['restock'::character varying, 'resale'::character varying, 'dispose'::character varying, 'return_to_seller'::character varying])::text[])))),
    CONSTRAINT logistics_return_cases_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT logistics_return_cases_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'dropped_off'::character varying, 'in_custody'::character varying, 'inspected'::character varying, 'restocked'::character varying, 'rejected'::character varying, 'refund_pending'::character varying, 'closed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.logistics_return_cases OWNER TO baseline_fixture_owner;

--
-- Name: logistics_return_cases_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_return_cases_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_return_cases_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_return_cases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_return_cases_id_seq OWNED BY public.logistics_return_cases.id;


--
-- Name: logistics_review_exceptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_review_exceptions (
    id bigint NOT NULL,
    reference text NOT NULL,
    pooled_order_id integer NOT NULL,
    exception_type text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    raised_at timestamp with time zone DEFAULT now() NOT NULL,
    acknowledged_by uuid,
    acknowledged_at timestamp with time zone,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    resolution_notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT logistics_review_exceptions_exception_type_check CHECK ((exception_type = ANY (ARRAY['funding_shortfall'::text, 'min_demand_unmet'::text]))),
    CONSTRAINT logistics_review_exceptions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'resolved'::text])))
);


ALTER TABLE public.logistics_review_exceptions OWNER TO baseline_fixture_owner;

--
-- Name: logistics_review_exceptions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_review_exceptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_review_exceptions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_review_exceptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_review_exceptions_id_seq OWNED BY public.logistics_review_exceptions.id;


--
-- Name: logistics_shipments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_shipments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tracking_code character varying(24) NOT NULL,
    sender_user_id uuid NOT NULL,
    recipient_user_id uuid,
    recipient_name character varying(160) NOT NULL,
    recipient_phone character varying(40),
    origin_station_id uuid,
    dest_station_id uuid,
    service_type character varying(24) DEFAULT 'station_station'::character varying NOT NULL,
    contents_category character varying(60) NOT NULL,
    weight_grams integer NOT NULL,
    declared_value_minor bigint DEFAULT 0 NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    price_breakdown jsonb DEFAULT '{}'::jsonb NOT NULL,
    total_minor bigint NOT NULL,
    insurance_minor bigint DEFAULT 0 NOT NULL,
    payment_mode character varying(24) NOT NULL,
    partner_reference character varying(160),
    escrow_state character varying(24) DEFAULT 'held'::character varying NOT NULL,
    status character varying(24) DEFAULT 'created'::character varying NOT NULL,
    driver_user_id uuid,
    pickup_code_hash character varying(128) NOT NULL,
    pickup_attempts integer DEFAULT 0 NOT NULL,
    pickup_locked_until timestamp with time zone,
    prohibited_attested boolean DEFAULT false NOT NULL,
    fragile boolean DEFAULT false NOT NULL,
    cold_chain boolean DEFAULT false NOT NULL,
    landmark_note text,
    storage_fee_minor bigint DEFAULT 0 NOT NULL,
    storage_fee_paid boolean DEFAULT false NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    arrived_dest_at timestamp with time zone,
    delivered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_fingerprint character varying(64),
    recipient_fee_keys jsonb DEFAULT '[]'::jsonb NOT NULL,
    recipient_fee_minor bigint DEFAULT 0 NOT NULL,
    recipient_consent_at timestamp with time zone,
    recipient_consent_minor bigint,
    sender_paid_minor bigint DEFAULT 0 NOT NULL,
    prepaid_funded_minor bigint DEFAULT 0 NOT NULL,
    prepaid_funded_at timestamp with time zone,
    prepaid_funded_by uuid,
    driver_bond_hold_minor bigint DEFAULT 0 NOT NULL,
    exception_from_status character varying(24),
    pending_handoff character varying(24),
    pending_handoff_by uuid,
    pending_handoff_at timestamp with time zone,
    actual_weight_grams integer,
    storage_fee_paid_minor bigint DEFAULT 0 NOT NULL,
    sender_consent_at timestamp with time zone,
    sender_consent_minor bigint,
    CONSTRAINT logistics_shipments_actual_weight_grams_check CHECK (((actual_weight_grams IS NULL) OR ((actual_weight_grams > 0) AND (actual_weight_grams <= 500000)))),
    CONSTRAINT logistics_shipments_check CHECK ((((payment_mode)::text <> 'prepaid_partner'::text) OR (partner_reference IS NOT NULL))),
    CONSTRAINT logistics_shipments_check1 CHECK (((origin_station_id IS NOT NULL) OR (dest_station_id IS NOT NULL))),
    CONSTRAINT logistics_shipments_declared_value_minor_check CHECK ((declared_value_minor >= 0)),
    CONSTRAINT logistics_shipments_driver_bond_hold_minor_check CHECK ((driver_bond_hold_minor >= 0)),
    CONSTRAINT logistics_shipments_escrow_state_check CHECK (((escrow_state)::text = ANY ((ARRAY['held'::character varying, 'pending_recipient'::character varying, 'pending_funding'::character varying, 'prepaid'::character varying, 'released'::character varying, 'refunded'::character varying, 'disputed'::character varying])::text[]))),
    CONSTRAINT logistics_shipments_exception_from_status_check CHECK (((exception_from_status IS NULL) OR ((exception_from_status)::text = ANY ((ARRAY['created'::character varying, 'dropped_off'::character varying, 'in_transit'::character varying, 'at_dest_station'::character varying, 'out_for_delivery'::character varying])::text[])))),
    CONSTRAINT logistics_shipments_insurance_minor_check CHECK ((insurance_minor >= 0)),
    CONSTRAINT logistics_shipments_payment_mode_check CHECK (((payment_mode)::text = ANY ((ARRAY['credit_escrow'::character varying, 'recipient_credit'::character varying, 'prepaid_partner'::character varying])::text[]))),
    CONSTRAINT logistics_shipments_pending_handoff_check CHECK (((pending_handoff IS NULL) OR ((pending_handoff)::text = ANY ((ARRAY['dispatch'::character varying, 'dest_receipt'::character varying, 'last_mile_release'::character varying])::text[])))),
    CONSTRAINT logistics_shipments_prepaid_funded_minor_check CHECK ((prepaid_funded_minor >= 0)),
    CONSTRAINT logistics_shipments_recipient_consent_minor_check CHECK (((recipient_consent_minor IS NULL) OR (recipient_consent_minor >= 0))),
    CONSTRAINT logistics_shipments_recipient_fee_minor_check CHECK ((recipient_fee_minor >= 0)),
    CONSTRAINT logistics_shipments_sender_consent_minor_check CHECK (((sender_consent_minor IS NULL) OR (sender_consent_minor >= 0))),
    CONSTRAINT logistics_shipments_sender_paid_minor_check CHECK ((sender_paid_minor >= 0)),
    CONSTRAINT logistics_shipments_service_type_check CHECK (((service_type)::text = ANY ((ARRAY['station_station'::character varying, 'last_mile'::character varying, 'diaspora_barrel'::character varying, 'merchant'::character varying, 'document'::character varying, 'cold_chain'::character varying])::text[]))),
    CONSTRAINT logistics_shipments_status_check CHECK (((status)::text = ANY ((ARRAY['created'::character varying, 'dropped_off'::character varying, 'in_transit'::character varying, 'at_dest_station'::character varying, 'out_for_delivery'::character varying, 'delivered'::character varying, 'exception'::character varying, 'returned'::character varying, 'cancelled'::character varying, 'lost'::character varying])::text[]))),
    CONSTRAINT logistics_shipments_storage_fee_minor_check CHECK ((storage_fee_minor >= 0)),
    CONSTRAINT logistics_shipments_storage_fee_paid_minor_check CHECK ((storage_fee_paid_minor >= 0)),
    CONSTRAINT logistics_shipments_total_minor_check CHECK ((total_minor >= 0)),
    CONSTRAINT logistics_shipments_weight_grams_check CHECK (((weight_grams > 0) AND (weight_grams <= 500000)))
);


ALTER TABLE public.logistics_shipments OWNER TO baseline_fixture_owner;

--
-- Name: logistics_stripe_webhook_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.logistics_stripe_webhook_events (
    id integer NOT NULL,
    stripe_event_id text NOT NULL,
    event_type text NOT NULL,
    payment_attempt_id integer,
    payload_hash text,
    processed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.logistics_stripe_webhook_events OWNER TO baseline_fixture_owner;

--
-- Name: logistics_stripe_webhook_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.logistics_stripe_webhook_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.logistics_stripe_webhook_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: logistics_stripe_webhook_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.logistics_stripe_webhook_events_id_seq OWNED BY public.logistics_stripe_webhook_events.id;


--
-- Name: logistics_verified_funding; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.logistics_verified_funding AS
 SELECT a.subject_type,
    COALESCE(a.purchase_order_id, a.participant_id) AS subject_id,
    a.installment,
    (sum(GREATEST((0)::bigint, (a.amount_cents - COALESCE(r.amount_cents, (0)::bigint)))))::bigint AS net_paid_cents
   FROM (public.logistics_payment_attempts a
     LEFT JOIN LATERAL ( SELECT sum(logistics_refund_cases.amount_cents) AS amount_cents
           FROM public.logistics_refund_cases
          WHERE (((logistics_refund_cases.original_payment_attempt_id)::text = (a.id)::text) AND ((logistics_refund_cases.status)::text = ANY ((ARRAY['proposed'::character varying, 'approved'::character varying, 'executing'::character varying, 'processed'::character varying])::text[])))) r ON (true))
  WHERE (a.status = 'succeeded'::text)
  GROUP BY a.subject_type, COALESCE(a.purchase_order_id, a.participant_id), a.installment;


ALTER VIEW public.logistics_verified_funding OWNER TO baseline_fixture_owner;

--
-- Name: loyalty_tier_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.loyalty_tier_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    tier_name character varying(50) NOT NULL,
    min_bookings integer DEFAULT 0,
    min_lifetime_spent_cents bigint DEFAULT 0,
    min_days_as_customer integer DEFAULT 0,
    discount_percent integer DEFAULT 0,
    discount_cents bigint,
    extra_benefits text,
    priority integer DEFAULT 100 NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT loyalty_tier_rules_discount_percent_check CHECK (((discount_percent >= '-100'::integer) AND (discount_percent <= 100)))
);


ALTER TABLE public.loyalty_tier_rules OWNER TO baseline_fixture_owner;

--
-- Name: main_app_data_export_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.main_app_data_export_requests (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    status character varying(24) DEFAULT 'queued'::character varying NOT NULL,
    requested_sections text[] DEFAULT ARRAY['profile'::text, 'jobs'::text, 'food_orders'::text, 'messages'::text, 'reviews'::text, 'payments'::text] NOT NULL,
    delivery_email character varying(255),
    download_url text,
    expires_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT main_app_data_export_requests_status_check CHECK (((status)::text = ANY ((ARRAY['queued'::character varying, 'processing'::character varying, 'ready'::character varying, 'failed'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.main_app_data_export_requests OWNER TO baseline_fixture_owner;

--
-- Name: main_app_data_export_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.main_app_data_export_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.main_app_data_export_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: main_app_data_export_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.main_app_data_export_requests_id_seq OWNED BY public.main_app_data_export_requests.id;


--
-- Name: main_app_payment_disputes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.main_app_payment_disputes (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    source_type character varying(32) NOT NULL,
    source_id character varying(120),
    transaction_reference character varying(160),
    reason character varying(100) NOT NULL,
    details text NOT NULL,
    refund_method character varying(32) DEFAULT 'original'::character varying NOT NULL,
    requested_refund_cents bigint,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(24) DEFAULT 'open'::character varying NOT NULL,
    support_ticket_id bigint,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    support_ticket_uuid uuid,
    client_request_id uuid,
    CONSTRAINT main_app_payment_disputes_refund_method_check CHECK (((refund_method)::text = ANY ((ARRAY['original'::character varying, 'wallet'::character varying])::text[]))),
    CONSTRAINT main_app_payment_disputes_requested_refund_cents_check CHECK (((requested_refund_cents IS NULL) OR (requested_refund_cents >= 0))),
    CONSTRAINT main_app_payment_disputes_source_type_check CHECK (((source_type)::text = ANY ((ARRAY['job'::character varying, 'food_order'::character varying, 'service_booking'::character varying, 'wallet'::character varying, 'payment'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT main_app_payment_disputes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'under_review'::character varying, 'approved'::character varying, 'denied'::character varying, 'resolved'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.main_app_payment_disputes OWNER TO baseline_fixture_owner;

--
-- Name: main_app_payment_disputes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.main_app_payment_disputes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.main_app_payment_disputes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: main_app_payment_disputes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.main_app_payment_disputes_id_seq OWNED BY public.main_app_payment_disputes.id;


--
-- Name: main_app_payment_request_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.main_app_payment_request_events (
    id bigint NOT NULL,
    payment_request_id bigint NOT NULL,
    actor_user_id uuid,
    event_type character varying(40) NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT main_app_payment_request_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['created'::character varying, 'proof_submitted'::character varying, 'confirmed'::character varying, 'cancelled'::character varying, 'expired'::character varying, 'note_added'::character varying, 'viewed'::character varying])::text[])))
);


ALTER TABLE public.main_app_payment_request_events OWNER TO baseline_fixture_owner;

--
-- Name: main_app_payment_request_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.main_app_payment_request_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.main_app_payment_request_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: main_app_payment_request_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.main_app_payment_request_events_id_seq OWNED BY public.main_app_payment_request_events.id;


--
-- Name: main_app_payment_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.main_app_payment_requests (
    id bigint NOT NULL,
    requester_id uuid NOT NULL,
    payer_id uuid,
    payee_id uuid,
    business_id integer,
    source_type character varying(32) NOT NULL,
    source_id character varying(120),
    amount_cents bigint NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(32) DEFAULT 'requested'::character varying NOT NULL,
    settlement_mode character varying(32) DEFAULT 'external_pending'::character varying NOT NULL,
    external_provider character varying(40),
    processor_payment_id character varying(160),
    description text,
    idempotency_key character varying(160),
    expires_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT main_app_payment_requests_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT main_app_payment_requests_check CHECK ((((status)::text <> ALL ((ARRAY['authorized'::character varying, 'settled'::character varying])::text[])) OR (processor_payment_id IS NOT NULL))),
    CONSTRAINT main_app_payment_requests_currency_code_check CHECK (((currency_code)::text ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT main_app_payment_requests_settlement_mode_check CHECK (((settlement_mode)::text = ANY ((ARRAY['external_pending'::character varying, 'processor_pending'::character varying, 'manual_direct'::character varying])::text[]))),
    CONSTRAINT main_app_payment_requests_source_type_check CHECK (((source_type)::text = ANY ((ARRAY['job'::character varying, 'service_booking'::character varying, 'business_service'::character varying, 'quote'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT main_app_payment_requests_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'viewed'::character varying, 'cancelled'::character varying, 'expired'::character varying, 'processor_pending'::character varying, 'authorized'::character varying, 'settled'::character varying, 'failed'::character varying, 'confirmed'::character varying])::text[])))
);


ALTER TABLE public.main_app_payment_requests OWNER TO baseline_fixture_owner;

--
-- Name: main_app_payment_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.main_app_payment_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.main_app_payment_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: main_app_payment_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.main_app_payment_requests_id_seq OWNED BY public.main_app_payment_requests.id;


--
-- Name: main_app_payout_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.main_app_payout_requests (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    payout_method character varying(40) DEFAULT 'bank_transfer'::character varying NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    note text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    external_payout_id character varying(160),
    ledger_entry_id bigint,
    cancelled_at timestamp with time zone,
    idempotency_key character varying(160),
    CONSTRAINT main_app_payout_requests_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT main_app_payout_requests_payout_method_check CHECK (((payout_method)::text = ANY ((ARRAY['bank_transfer'::character varying, 'instant_debit'::character varying, 'wallet_credit'::character varying])::text[]))),
    CONSTRAINT main_app_payout_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'paid'::character varying, 'failed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.main_app_payout_requests OWNER TO baseline_fixture_owner;

--
-- Name: main_app_payout_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.main_app_payout_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.main_app_payout_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: main_app_payout_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.main_app_payout_requests_id_seq OWNED BY public.main_app_payout_requests.id;


--
-- Name: main_app_user_vouchers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.main_app_user_vouchers (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    discount_code_id bigint,
    code character varying(50) NOT NULL,
    source character varying(32) DEFAULT 'manual'::character varying NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    redeemed_at timestamp with time zone DEFAULT now() NOT NULL,
    used_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT main_app_user_vouchers_source_check CHECK (((source)::text = ANY ((ARRAY['manual'::character varying, 'referral'::character varying, 'admin'::character varying, 'campaign'::character varying, 'loyalty'::character varying])::text[]))),
    CONSTRAINT main_app_user_vouchers_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'used'::character varying, 'expired'::character varying, 'revoked'::character varying])::text[])))
);


ALTER TABLE public.main_app_user_vouchers OWNER TO baseline_fixture_owner;

--
-- Name: main_app_user_vouchers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.main_app_user_vouchers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.main_app_user_vouchers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: main_app_user_vouchers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.main_app_user_vouchers_id_seq OWNED BY public.main_app_user_vouchers.id;


--
-- Name: marketing_contact_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketing_contact_log (
    id bigint NOT NULL,
    user_id uuid,
    campaign_id bigint,
    source text NOT NULL,
    channel text NOT NULL,
    contacted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT marketing_contact_log_channel_check CHECK ((channel = ANY (ARRAY['in_app'::text, 'push'::text, 'email'::text])))
);


ALTER TABLE public.marketing_contact_log OWNER TO baseline_fixture_owner;

--
-- Name: marketing_contact_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.marketing_contact_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.marketing_contact_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: marketing_contact_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.marketing_contact_log_id_seq OWNED BY public.marketing_contact_log.id;


--
-- Name: marketing_suppressions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketing_suppressions (
    subject_key character(64) NOT NULL,
    source text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.marketing_suppressions OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_credit_allocations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_credit_allocations (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    suborder_id bigint NOT NULL,
    seller_business_id integer NOT NULL,
    amount_minor bigint NOT NULL,
    refunded_minor bigint DEFAULT 0 NOT NULL,
    status character varying(32) DEFAULT 'hold_pending'::character varying NOT NULL,
    hold_id uuid,
    purchase_transaction_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT marketplace_credit_allocations_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT marketplace_credit_allocations_check CHECK (((refunded_minor >= 0) AND (refunded_minor <= amount_minor))),
    CONSTRAINT marketplace_credit_allocations_status_check CHECK (((status)::text = ANY ((ARRAY['hold_pending'::character varying, 'held'::character varying, 'captured'::character varying, 'released'::character varying, 'partially_refunded'::character varying, 'refunded'::character varying])::text[])))
);


ALTER TABLE public.marketplace_credit_allocations OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_credit_allocations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.marketplace_credit_allocations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.marketplace_credit_allocations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_credit_allocations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.marketplace_credit_allocations_id_seq OWNED BY public.marketplace_credit_allocations.id;


--
-- Name: marketplace_manual_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_manual_payments (
    id bigint NOT NULL,
    payment_request_id bigint NOT NULL,
    order_id bigint NOT NULL,
    payer_id uuid NOT NULL,
    payee_id uuid,
    provider character varying(40),
    amount_minor bigint NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    guarantee_status character varying(32) DEFAULT 'not_guaranteed'::character varying NOT NULL,
    status character varying(32) DEFAULT 'pending_confirmation'::character varying NOT NULL,
    proof_fingerprint character(64),
    confirmation_fingerprint character(64),
    confirmed_by_user_id uuid,
    confirmed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT marketplace_manual_payments_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT marketplace_manual_payments_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT marketplace_manual_payments_guarantee_status_check CHECK (((guarantee_status)::text = 'not_guaranteed'::text)),
    CONSTRAINT marketplace_manual_payments_status_check CHECK (((status)::text = ANY ((ARRAY['pending_confirmation'::character varying, 'confirmed'::character varying, 'cancelled'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.marketplace_manual_payments OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_manual_payments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.marketplace_manual_payments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.marketplace_manual_payments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_manual_payments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.marketplace_manual_payments_id_seq OWNED BY public.marketplace_manual_payments.id;


--
-- Name: marketplace_order_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_order_items (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    product_id uuid NOT NULL,
    quantity integer DEFAULT 1 NOT NULL,
    unit_price_cents bigint NOT NULL,
    total_price_cents bigint NOT NULL,
    affiliate_link_id uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    status character varying(50) DEFAULT 'pending'::character varying,
    fulfilled_quantity integer DEFAULT 0 NOT NULL,
    affiliate_helper_id uuid,
    affiliate_program_id bigint,
    attribution_kind text,
    referral_link_id bigint,
    suborder_id bigint,
    CONSTRAINT marketplace_order_items_attribution_kind_check CHECK (((attribution_kind IS NULL) OR (attribution_kind = ANY (ARRAY['referrer'::text, 'legacy_buyer_rebate'::text])))),
    CONSTRAINT marketplace_order_items_fulfilled_quantity_range CHECK (((fulfilled_quantity >= 0) AND (fulfilled_quantity <= quantity))),
    CONSTRAINT positive_price CHECK ((unit_price_cents > 0)),
    CONSTRAINT positive_quantity CHECK ((quantity > 0))
);


ALTER TABLE public.marketplace_order_items OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_order_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.marketplace_order_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.marketplace_order_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_order_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.marketplace_order_items_id_seq OWNED BY public.marketplace_order_items.id;


--
-- Name: marketplace_order_shipping_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_order_shipping_private (
    order_id bigint NOT NULL,
    street_encrypted text NOT NULL,
    unit_encrypted text NOT NULL
);


ALTER TABLE public.marketplace_order_shipping_private OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_orders (
    id bigint NOT NULL,
    customer_id uuid NOT NULL,
    cart_id uuid,
    total_cents bigint NOT NULL,
    subtotal_cents bigint NOT NULL,
    tax_cents bigint DEFAULT 0,
    shipping_cents bigint DEFAULT 0,
    discount_cents bigint DEFAULT 0,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    payment_method character varying(50),
    shipping_address jsonb,
    notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    completed_at timestamp without time zone,
    shipped_at timestamp without time zone,
    tracking_number character varying(255),
    refund_reason text,
    refunded_at timestamp without time zone,
    delivered_at timestamp without time zone,
    fulfillment_method text DEFAULT 'shipping'::text NOT NULL,
    pickup_code character varying(12),
    pickup_window_start timestamp with time zone,
    pickup_window_end timestamp with time zone,
    pickup_ready_at timestamp with time zone,
    platform_fee_cents bigint,
    currency_code character(3),
    bonus_paid_minor bigint,
    bonus_spend_reference character varying(200),
    credit_paid_minor bigint,
    tax_snapshot jsonb,
    CONSTRAINT marketplace_orders_bonus_paid_minor_check CHECK (((bonus_paid_minor IS NULL) OR (bonus_paid_minor >= 0))),
    CONSTRAINT marketplace_orders_credit_paid_minor_check CHECK (((credit_paid_minor IS NULL) OR (credit_paid_minor >= 0))),
    CONSTRAINT marketplace_orders_currency_code_check CHECK (((currency_code IS NULL) OR (currency_code ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT marketplace_orders_fulfillment_method_check CHECK ((fulfillment_method = ANY (ARRAY['shipping'::text, 'pickup'::text]))),
    CONSTRAINT marketplace_orders_pickup_window_check CHECK ((((pickup_window_start IS NULL) AND (pickup_window_end IS NULL)) OR ((pickup_window_start IS NOT NULL) AND (pickup_window_end IS NOT NULL) AND (pickup_window_end > pickup_window_start)))),
    CONSTRAINT marketplace_orders_platform_fee_cents_check CHECK (((platform_fee_cents IS NULL) OR (platform_fee_cents >= 0))),
    CONSTRAINT valid_status CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'paid'::character varying, 'processing'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'refunded'::character varying])::text[])))
);


ALTER TABLE public.marketplace_orders OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN marketplace_orders.tax_snapshot; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.marketplace_orders.tax_snapshot IS 'checkoutTaxEngine snapshot that priced this order (funding-source gross/net base, jurisdiction, rate, collectible vs estimate)';


--
-- Name: marketplace_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.marketplace_orders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.marketplace_orders_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.marketplace_orders_id_seq OWNED BY public.marketplace_orders.id;


--
-- Name: marketplace_product_skills; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_product_skills (
    id integer NOT NULL,
    product_id uuid NOT NULL,
    skill_id bigint NOT NULL,
    relevance_score smallint DEFAULT 50,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.marketplace_product_skills OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_product_skills_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.marketplace_product_skills_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.marketplace_product_skills_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_product_skills_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.marketplace_product_skills_id_seq OWNED BY public.marketplace_product_skills.id;


--
-- Name: marketplace_products; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source character varying(20) DEFAULT 'internal'::character varying NOT NULL,
    external_id character varying(100),
    name character varying(255) NOT NULL,
    description text,
    category character varying(100),
    sku character varying(50),
    upc character varying(20),
    price_cents integer,
    currency character varying(3) DEFAULT 'USD'::character varying,
    affiliate_url text,
    product_image_url text,
    is_active boolean DEFAULT true,
    is_available boolean DEFAULT true,
    home_depot_updated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    avg_rating numeric(2,1),
    rating_count integer DEFAULT 0,
    in_carts_count integer DEFAULT 0,
    helper_review_count integer DEFAULT 0,
    quantity_available integer DEFAULT 999999,
    quantity_sold integer DEFAULT 0,
    business_product_id uuid,
    source_business_id integer,
    reserved_quantity integer DEFAULT 0 NOT NULL,
    partner_id integer,
    feed_item_id text,
    country_codes text[],
    last_seen_at timestamp with time zone,
    brand text,
    gtin text,
    category_path text,
    feed_absent_runs integer DEFAULT 0 NOT NULL,
    taxonomy_node_id integer,
    partner_refreshed_at timestamp with time zone,
    is_digital boolean DEFAULT false NOT NULL,
    CONSTRAINT chk_avg_rating CHECK (((avg_rating >= (0)::numeric) AND (avg_rating <= (5)::numeric))),
    CONSTRAINT chk_quantity_available CHECK ((quantity_available >= 0)),
    CONSTRAINT marketplace_products_source_check CHECK (((source)::text = ANY ((ARRAY['homedepot'::character varying, 'internal'::character varying, 'business'::character varying])::text[])))
);


ALTER TABLE public.marketplace_products OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN marketplace_products.is_digital; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.marketplace_products.is_digital IS 'Digital line marker; digital into Haiti is counsel-gated at checkout';


--
-- Name: marketplace_stock_reservations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_stock_reservations (
    order_id bigint NOT NULL,
    product_id uuid NOT NULL,
    quantity integer NOT NULL,
    status text DEFAULT 'reserved'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    catalog_stock_applied_at timestamp with time zone,
    CONSTRAINT marketplace_stock_reservations_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT marketplace_stock_reservations_status_check CHECK ((status = ANY (ARRAY['reserved'::text, 'committed'::text, 'released'::text, 'restocked'::text])))
);


ALTER TABLE public.marketplace_stock_reservations OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_suborders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_suborders (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    seller_business_id integer,
    seller_owner_id uuid,
    status character varying(32) DEFAULT 'pending'::character varying NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    subtotal_cents bigint DEFAULT 0 NOT NULL,
    tax_cents bigint DEFAULT 0 NOT NULL,
    shipping_cents bigint DEFAULT 0 NOT NULL,
    discount_cents bigint DEFAULT 0 NOT NULL,
    bonus_paid_minor bigint DEFAULT 0 NOT NULL,
    credit_paid_minor bigint DEFAULT 0 NOT NULL,
    manual_paid_minor bigint DEFAULT 0 NOT NULL,
    total_cents bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT marketplace_suborders_bonus_paid_minor_check CHECK ((bonus_paid_minor >= 0)),
    CONSTRAINT marketplace_suborders_check CHECK ((total_cents = (((subtotal_cents + tax_cents) + shipping_cents) - discount_cents))),
    CONSTRAINT marketplace_suborders_check1 CHECK ((((bonus_paid_minor + credit_paid_minor) + manual_paid_minor) <= total_cents)),
    CONSTRAINT marketplace_suborders_credit_paid_minor_check CHECK ((credit_paid_minor >= 0)),
    CONSTRAINT marketplace_suborders_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT marketplace_suborders_discount_cents_check CHECK ((discount_cents >= 0)),
    CONSTRAINT marketplace_suborders_manual_paid_minor_check CHECK ((manual_paid_minor >= 0)),
    CONSTRAINT marketplace_suborders_shipping_cents_check CHECK ((shipping_cents >= 0)),
    CONSTRAINT marketplace_suborders_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'paid'::character varying, 'processing'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'refunded'::character varying])::text[]))),
    CONSTRAINT marketplace_suborders_subtotal_cents_check CHECK ((subtotal_cents >= 0)),
    CONSTRAINT marketplace_suborders_tax_cents_check CHECK ((tax_cents >= 0)),
    CONSTRAINT marketplace_suborders_total_cents_check CHECK ((total_cents >= 0))
);


ALTER TABLE public.marketplace_suborders OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_suborders_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.marketplace_suborders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.marketplace_suborders_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_suborders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.marketplace_suborders_id_seq OWNED BY public.marketplace_suborders.id;


--
-- Name: marketplace_transaction_refunds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_transaction_refunds (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    transaction_id bigint NOT NULL,
    payment_intent_id character varying(255) NOT NULL,
    amount_cents bigint NOT NULL,
    reason text NOT NULL,
    idempotency_key character varying(255) NOT NULL,
    provider_refund_id character varying(255),
    status character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    provider_payload jsonb,
    reconciliation_attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp without time zone,
    last_error text,
    actor_user_id uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    settled_at timestamp without time zone,
    CONSTRAINT marketplace_transaction_refunds_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT marketplace_transaction_refunds_reconciliation_attempts_check CHECK ((reconciliation_attempts >= 0)),
    CONSTRAINT marketplace_transaction_refunds_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'canceled'::character varying])::text[])))
);


ALTER TABLE public.marketplace_transaction_refunds OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_transaction_refunds_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.marketplace_transaction_refunds_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.marketplace_transaction_refunds_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_transaction_refunds_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.marketplace_transaction_refunds_id_seq OWNED BY public.marketplace_transaction_refunds.id;


--
-- Name: marketplace_transactions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.marketplace_transactions (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    payment_intent_id character varying(255) NOT NULL,
    amount_cents bigint NOT NULL,
    currency character varying(3) DEFAULT 'usd'::character varying NOT NULL,
    status character varying(50) NOT NULL,
    client_secret character varying(255),
    receipt_email character varying(255),
    last_payment_error jsonb,
    metadata jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    completed_at timestamp without time zone,
    refunded_amount_cents bigint DEFAULT 0 NOT NULL,
    last_refund_at timestamp without time zone,
    CONSTRAINT marketplace_transactions_client_secret_never_stored CHECK ((client_secret IS NULL)),
    CONSTRAINT marketplace_transactions_refunded_amount_check CHECK (((refunded_amount_cents >= 0) AND (refunded_amount_cents <= amount_cents)))
);


ALTER TABLE public.marketplace_transactions OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_transactions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.marketplace_transactions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.marketplace_transactions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: marketplace_transactions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.marketplace_transactions_id_seq OWNED BY public.marketplace_transactions.id;


--
-- Name: markets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.markets (
    id integer NOT NULL,
    name character varying(100) NOT NULL,
    slug character varying(100) NOT NULL,
    city character varying(100) NOT NULL,
    state character(2) NOT NULL,
    zip_codes text[] DEFAULT '{}'::text[] NOT NULL,
    is_active boolean DEFAULT false NOT NULL,
    launched_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    license_operator_id integer,
    license_fee_monthly numeric(10,2)
);


ALTER TABLE public.markets OWNER TO baseline_fixture_owner;

--
-- Name: markets_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.markets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.markets_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: markets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.markets_id_seq OWNED BY public.markets.id;


--
-- Name: markup_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.markup_rules (
    id integer NOT NULL,
    scope character varying(30) NOT NULL,
    scope_id integer,
    category character varying(120),
    markup_pct numeric(6,4),
    markup_fixed_cents integer,
    priority smallint DEFAULT 0,
    description text,
    is_active boolean DEFAULT true,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.markup_rules OWNER TO baseline_fixture_owner;

--
-- Name: markup_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.markup_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.markup_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: markup_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.markup_rules_id_seq OWNED BY public.markup_rules.id;


--
-- Name: media_actors; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_actors (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_type text NOT NULL,
    owner_user_id uuid NOT NULL,
    business_id bigint,
    restaurant_id bigint,
    handle public.citext NOT NULL,
    display_name text NOT NULL,
    avatar_url text,
    verified_kind text DEFAULT 'none'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_actors_actor_type_check CHECK ((actor_type = ANY (ARRAY['user'::text, 'helper'::text, 'business'::text, 'restaurant'::text]))),
    CONSTRAINT media_actors_verified_kind_check CHECK ((verified_kind = ANY (ARRAY['none'::text, 'identity'::text, 'business'::text, 'restaurant'::text])))
);


ALTER TABLE public.media_actors OWNER TO baseline_fixture_owner;

--
-- Name: media_asset_cleanup_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_asset_cleanup_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    asset_id uuid NOT NULL,
    post_id uuid NOT NULL,
    storage_keys jsonb DEFAULT '[]'::jsonb NOT NULL,
    public_urls jsonb DEFAULT '[]'::jsonb NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_asset_cleanup_jobs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'failed'::text])))
);


ALTER TABLE public.media_asset_cleanup_jobs OWNER TO baseline_fixture_owner;

--
-- Name: media_bookmarks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_bookmarks (
    post_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.media_bookmarks OWNER TO baseline_fixture_owner;

--
-- Name: media_communities; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_communities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug public.citext NOT NULL,
    title text NOT NULL,
    geo_scope text,
    category text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    description text,
    rules text,
    created_by uuid,
    CONSTRAINT media_communities_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'archived'::text])))
);


ALTER TABLE public.media_communities OWNER TO baseline_fixture_owner;

--
-- Name: media_community_members; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_community_members (
    community_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.media_community_members OWNER TO baseline_fixture_owner;

--
-- Name: media_community_suggestions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_community_suggestions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requested_by uuid NOT NULL,
    title character varying(120) NOT NULL,
    geo_scope character varying(160) NOT NULL,
    category character varying(80) NOT NULL,
    description text,
    status text DEFAULT 'pending'::text NOT NULL,
    reviewed_by uuid,
    review_note text,
    approved_community_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    CONSTRAINT media_community_suggestions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])))
);


ALTER TABLE public.media_community_suggestions OWNER TO baseline_fixture_owner;

--
-- Name: media_counter_notices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_counter_notices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    reference text NOT NULL,
    statement text DEFAULT ''::text NOT NULL,
    recorded_by uuid NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.media_counter_notices OWNER TO baseline_fixture_owner;

--
-- Name: media_creator_applications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_creator_applications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    gig_id uuid NOT NULL,
    applicant_user_id uuid NOT NULL,
    applicant_actor_id uuid NOT NULL,
    pitch text NOT NULL,
    proposed_cents integer NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_at timestamp with time zone,
    CONSTRAINT media_creator_applications_pitch_check CHECK (((char_length(pitch) >= 3) AND (char_length(pitch) <= 3000))),
    CONSTRAINT media_creator_applications_proposed_cents_check CHECK ((proposed_cents > 0)),
    CONSTRAINT media_creator_applications_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'shortlisted'::text, 'awarded'::text, 'rejected'::text, 'withdrawn'::text, 'delivered'::text, 'approved'::text])))
);


ALTER TABLE public.media_creator_applications OWNER TO baseline_fixture_owner;

--
-- Name: media_creator_deliverables; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_creator_deliverables (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    application_id uuid NOT NULL,
    post_id uuid NOT NULL,
    note text,
    status text DEFAULT 'submitted'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    CONSTRAINT media_creator_deliverables_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'approved'::text, 'changes_requested'::text, 'rejected'::text])))
);


ALTER TABLE public.media_creator_deliverables OWNER TO baseline_fixture_owner;

--
-- Name: media_creator_gigs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_creator_gigs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_user_id uuid NOT NULL,
    owner_actor_id uuid NOT NULL,
    linked_post_id uuid,
    title text NOT NULL,
    brief text NOT NULL,
    budget_cents integer NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    max_applications integer DEFAULT 25 NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    award_amount_cents integer,
    credit_reservation_id uuid,
    credit_transaction_id uuid,
    idempotency_key character varying(160),
    awarded_application_id uuid,
    CONSTRAINT media_creator_gigs_award_amount_check CHECK (((award_amount_cents IS NULL) OR (award_amount_cents > 0))),
    CONSTRAINT media_creator_gigs_brief_check CHECK (((char_length(brief) >= 3) AND (char_length(brief) <= 5000))),
    CONSTRAINT media_creator_gigs_budget_cents_check CHECK ((budget_cents > 0)),
    CONSTRAINT media_creator_gigs_max_applications_check CHECK (((max_applications >= 1) AND (max_applications <= 100))),
    CONSTRAINT media_creator_gigs_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'open'::text, 'awarded'::text, 'in_progress'::text, 'submitted'::text, 'completed'::text, 'cancelled'::text]))),
    CONSTRAINT media_creator_gigs_title_check CHECK (((char_length(title) >= 3) AND (char_length(title) <= 160)))
);


ALTER TABLE public.media_creator_gigs OWNER TO baseline_fixture_owner;

--
-- Name: media_creator_sponsorships; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_creator_sponsorships (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sponsor_user_id uuid NOT NULL,
    creator_actor_id uuid NOT NULL,
    post_id uuid,
    brief text NOT NULL,
    amount_cents integer NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status text DEFAULT 'pending_credit'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    credit_reservation_id uuid,
    credit_transaction_id uuid,
    delivery_post_id uuid,
    delivery_note text,
    idempotency_key character varying(160),
    review_note text,
    CONSTRAINT media_creator_sponsorships_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT media_creator_sponsorships_brief_check CHECK (((char_length(brief) >= 3) AND (char_length(brief) <= 3000))),
    CONSTRAINT media_creator_sponsorships_status_check CHECK ((status = ANY (ARRAY['pending_credit'::text, 'offered'::text, 'accepted'::text, 'delivered'::text, 'completed'::text, 'declined'::text, 'cancelled'::text])))
);


ALTER TABLE public.media_creator_sponsorships OWNER TO baseline_fixture_owner;

--
-- Name: media_creator_tips; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_creator_tips (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    from_user_id uuid NOT NULL,
    creator_actor_id uuid NOT NULL,
    post_id uuid,
    amount_cents integer NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status text DEFAULT 'pending_credit'::text NOT NULL,
    idempotency_key text NOT NULL,
    credit_transaction_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_creator_tips_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT media_creator_tips_status_check CHECK ((status = ANY (ARRAY['pending_credit'::text, 'posted'::text, 'failed'::text, 'refunded'::text])))
);


ALTER TABLE public.media_creator_tips OWNER TO baseline_fixture_owner;

--
-- Name: media_creator_work_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_creator_work_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    reference_id uuid NOT NULL,
    requester_user_id uuid NOT NULL,
    payer_user_id uuid NOT NULL,
    creator_user_id uuid NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    decision_reason text,
    resolved_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT media_creator_work_reviews_kind_check CHECK ((kind = ANY (ARRAY['gig'::text, 'sponsorship'::text]))),
    CONSTRAINT media_creator_work_reviews_reason_check CHECK (((char_length(reason) >= 3) AND (char_length(reason) <= 4000))),
    CONSTRAINT media_creator_work_reviews_status_check CHECK ((status = ANY (ARRAY['open'::text, 'released'::text, 'resumed'::text])))
);


ALTER TABLE public.media_creator_work_reviews OWNER TO baseline_fixture_owner;

--
-- Name: media_follows; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_follows (
    follower_user_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.media_follows OWNER TO baseline_fixture_owner;

--
-- Name: media_likes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_likes (
    post_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.media_likes OWNER TO baseline_fixture_owner;

--
-- Name: media_post_appeals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_post_appeals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    appellant_user_id uuid NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    reviewer_user_id uuid,
    review_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    CONSTRAINT media_post_appeals_reason_check CHECK (((char_length(reason) >= 3) AND (char_length(reason) <= 2000))),
    CONSTRAINT media_post_appeals_status_check CHECK ((status = ANY (ARRAY['open'::text, 'under_review'::text, 'accepted'::text, 'rejected'::text])))
);


ALTER TABLE public.media_post_appeals OWNER TO baseline_fixture_owner;

--
-- Name: media_post_assets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_post_assets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    asset_type text NOT NULL,
    provider text DEFAULT 'upload'::text NOT NULL,
    storage_key text,
    thumbnail_key text,
    renditions jsonb DEFAULT '{}'::jsonb NOT NULL,
    external_url text,
    external_video_id text,
    sort_order integer DEFAULT 0 NOT NULL,
    width integer,
    height integer,
    duration_ms integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    processing_status text DEFAULT 'ready'::text NOT NULL,
    csam_status text DEFAULT 'not_required'::text NOT NULL,
    content_sha256 text,
    published_without_csam boolean DEFAULT false NOT NULL,
    csam_mode text,
    delivery_revoked_at timestamp with time zone,
    delivery_revoke_reason text,
    alt_text character varying(1000),
    caption_storage_key text,
    caption_language character varying(35),
    CONSTRAINT media_post_assets_asset_type_check CHECK ((asset_type = ANY (ARRAY['image'::text, 'video'::text, 'video_link'::text]))),
    CONSTRAINT media_post_assets_csam_status_check CHECK ((csam_status = ANY (ARRAY['not_required'::text, 'pending'::text, 'passed'::text, 'flagged'::text, 'unavailable'::text, 'cloudflare_deferred'::text, 'public_without_csam'::text]))),
    CONSTRAINT media_post_assets_processing_status_check CHECK ((processing_status = ANY (ARRAY['ready'::text, 'quarantine'::text, 'failed'::text, 'blocked'::text]))),
    CONSTRAINT media_post_assets_provider_check CHECK ((provider = ANY (ARRAY['upload'::text, 'youtube'::text, 'vimeo'::text])))
);


ALTER TABLE public.media_post_assets OWNER TO baseline_fixture_owner;

--
-- Name: media_post_boosts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_post_boosts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    purchaser_user_id uuid NOT NULL,
    amount_cents integer NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    status text DEFAULT 'pending_credit'::text NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    credit_transaction_id uuid,
    CONSTRAINT media_post_boosts_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT media_post_boosts_status_check CHECK ((status = ANY (ARRAY['pending_credit'::text, 'scheduled'::text, 'active'::text, 'completed'::text, 'cancelled'::text])))
);


ALTER TABLE public.media_post_boosts OWNER TO baseline_fixture_owner;

--
-- Name: media_post_flags; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_post_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    user_id uuid NOT NULL,
    reason text NOT NULL,
    note text,
    status text DEFAULT 'open'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_post_flags_status_check CHECK ((status = ANY (ARRAY['open'::text, 'dismissed'::text, 'removed'::text, 'dmca'::text])))
);


ALTER TABLE public.media_post_flags OWNER TO baseline_fixture_owner;

--
-- Name: media_post_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_post_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    link_type text NOT NULL,
    target_id text NOT NULL,
    label text,
    name_snapshot text NOT NULL,
    price_snapshot_cents integer,
    currency_code character(3),
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_post_links_link_type_check CHECK ((link_type = ANY (ARRAY['restaurant'::text, 'food_item'::text, 'helper'::text, 'business'::text, 'job'::text, 'tool_rental'::text, 'direct_catalog'::text, 'logistics_campaign'::text]))),
    CONSTRAINT media_post_links_price_snapshot_cents_check CHECK (((price_snapshot_cents IS NULL) OR (price_snapshot_cents >= 0)))
);


ALTER TABLE public.media_post_links OWNER TO baseline_fixture_owner;

--
-- Name: media_post_views; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_post_views (
    post_id uuid NOT NULL,
    viewer_user_id uuid,
    viewer_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.media_post_views OWNER TO baseline_fixture_owner;

--
-- Name: media_posts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid NOT NULL,
    body text NOT NULL,
    parent_id uuid,
    quoted_post_id uuid,
    root_id uuid,
    visibility text DEFAULT 'public'::text NOT NULL,
    processing_status text DEFAULT 'ready'::text NOT NULL,
    csam_status text DEFAULT 'passed'::text NOT NULL,
    reply_count integer DEFAULT 0 NOT NULL,
    repost_count integer DEFAULT 0 NOT NULL,
    like_count integer DEFAULT 0 NOT NULL,
    bookmark_count integer DEFAULT 0 NOT NULL,
    view_count integer DEFAULT 0 NOT NULL,
    quote_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    edited_at timestamp with time zone,
    deleted_at timestamp with time zone,
    community_id uuid,
    admin_override_by uuid,
    admin_override_at timestamp with time zone,
    admin_override_reason text,
    source_restaurant_media_id uuid,
    share_count integer DEFAULT 0 NOT NULL,
    moderation_state text DEFAULT 'clear'::text NOT NULL,
    moderation_reason text,
    moderation_updated_by uuid,
    moderation_updated_at timestamp with time zone,
    client_request_id uuid,
    creation_request_hash character(64),
    location_city character varying(120),
    location_region character varying(120),
    destination character varying(20) DEFAULT 'main'::character varying NOT NULL,
    content_warning character varying(240),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_media_posts_destination CHECK (((destination)::text = ANY ((ARRAY['main'::character varying, 'nearby'::character varying, 'space'::character varying])::text[]))),
    CONSTRAINT chk_media_reply_not_repost CHECK (((parent_id IS NULL) OR (quoted_post_id IS NULL))),
    CONSTRAINT media_posts_body_check CHECK ((char_length(body) <= 2000)),
    CONSTRAINT media_posts_moderation_state_check CHECK ((moderation_state = ANY (ARRAY['clear'::text, 'report_hold'::text, 'admin_removed'::text, 'dmca_removed'::text, 'safety_blocked'::text]))),
    CONSTRAINT media_posts_processing_status_check CHECK ((processing_status = ANY (ARRAY['draft'::text, 'ready'::text, 'quarantine'::text, 'failed'::text, 'blocked'::text]))),
    CONSTRAINT media_posts_visibility_check CHECK ((visibility = ANY (ARRAY['public'::text, 'followers'::text, 'unlisted'::text, 'removed'::text])))
);


ALTER TABLE public.media_posts OWNER TO baseline_fixture_owner;

--
-- Name: media_processing_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_processing_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid,
    asset_id uuid,
    job_type text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    max_attempts integer DEFAULT 5 NOT NULL,
    CONSTRAINT media_processing_jobs_job_type_check CHECK ((job_type = ANY (ARRAY['transcode'::text, 'csam_check'::text])))
);


ALTER TABLE public.media_processing_jobs OWNER TO baseline_fixture_owner;

--
-- Name: media_reposts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_reposts (
    post_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.media_reposts OWNER TO baseline_fixture_owner;

--
-- Name: media_shares; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_shares (
    post_id uuid NOT NULL,
    user_id uuid,
    viewer_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.media_shares OWNER TO baseline_fixture_owner;

--
-- Name: media_verification_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.media_verification_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    requester_user_id uuid NOT NULL,
    entity_type character varying(16) NOT NULL,
    entity_id text NOT NULL,
    status character varying(20) DEFAULT 'submitted'::character varying NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    reviewer_note text,
    reviewed_by uuid,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_verification_requests_entity_type_check CHECK (((entity_type)::text = ANY ((ARRAY['business'::character varying, 'restaurant'::character varying])::text[]))),
    CONSTRAINT media_verification_requests_status_check CHECK (((status)::text = ANY ((ARRAY['submitted'::character varying, 'in_review'::character varying, 'needs_changes'::character varying, 'approved'::character varying, 'rejected'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.media_verification_requests OWNER TO baseline_fixture_owner;

--
-- Name: membership_permission_overrides; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.membership_permission_overrides (
    id bigint NOT NULL,
    membership_id bigint NOT NULL,
    permission_id integer NOT NULL,
    effect character varying(10) NOT NULL,
    reason text,
    granted_by_user_id uuid,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT membership_permission_overrides_effect_check CHECK (((effect)::text = ANY ((ARRAY['allow'::character varying, 'deny'::character varying])::text[])))
);


ALTER TABLE public.membership_permission_overrides OWNER TO baseline_fixture_owner;

--
-- Name: membership_permission_overrides_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.membership_permission_overrides_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.membership_permission_overrides_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: membership_permission_overrides_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.membership_permission_overrides_id_seq OWNED BY public.membership_permission_overrides.id;


--
-- Name: message_content_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_content_envelopes (
    message_id uuid NOT NULL,
    content_encrypted text NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT message_content_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.message_content_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: message_deletion_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_deletion_log (
    id bigint NOT NULL,
    message_id uuid NOT NULL,
    deleted_by_user_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    deleted_at timestamp without time zone DEFAULT now(),
    deletion_reason character varying(50)
);


ALTER TABLE public.message_deletion_log OWNER TO baseline_fixture_owner;

--
-- Name: message_deletion_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.message_deletion_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.message_deletion_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: message_deletion_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.message_deletion_log_id_seq OWNED BY public.message_deletion_log.id;


--
-- Name: message_display_prefs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_display_prefs (
    user_id uuid NOT NULL,
    larger_text boolean DEFAULT false NOT NULL,
    high_contrast_bubbles boolean DEFAULT false NOT NULL,
    reduced_motion boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.message_display_prefs OWNER TO baseline_fixture_owner;

--
-- Name: message_edit_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_edit_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    message_id uuid NOT NULL,
    user_id uuid NOT NULL,
    previous_content text NOT NULL,
    edited_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.message_edit_history OWNER TO baseline_fixture_owner;

--
-- Name: message_edit_history_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_edit_history_envelopes (
    history_id uuid NOT NULL,
    previous_content_encrypted text NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT message_edit_history_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.message_edit_history_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: message_notification_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_notification_outbox (
    id bigint NOT NULL,
    message_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_at timestamp with time zone,
    sent_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token text,
    CONSTRAINT message_notification_outbox_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT message_notification_outbox_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sending'::character varying, 'sent'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.message_notification_outbox OWNER TO baseline_fixture_owner;

--
-- Name: message_notification_outbox_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_notification_outbox_envelopes (
    outbox_id bigint NOT NULL,
    payload_encrypted jsonb NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT message_notification_outbox_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.message_notification_outbox_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: message_notification_outbox_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.message_notification_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.message_notification_outbox_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: message_notification_outbox_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.message_notification_outbox_id_seq OWNED BY public.message_notification_outbox.id;


--
-- Name: message_reactions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_reactions (
    id bigint NOT NULL,
    message_id uuid NOT NULL,
    user_id uuid NOT NULL,
    reaction character varying(50) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.message_reactions OWNER TO baseline_fixture_owner;

--
-- Name: message_reactions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.message_reactions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.message_reactions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: message_reactions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.message_reactions_id_seq OWNED BY public.message_reactions.id;


--
-- Name: message_stars; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_stars (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    message_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.message_stars OWNER TO baseline_fixture_owner;

--
-- Name: message_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.message_templates (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    body text NOT NULL,
    category character varying(60) DEFAULT 'general'::character varying NOT NULL,
    use_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.message_templates OWNER TO baseline_fixture_owner;

--
-- Name: messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    content text NOT NULL,
    message_type character varying(20) DEFAULT 'text'::character varying,
    is_read boolean DEFAULT false,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    edited_at timestamp with time zone,
    deleted_at timestamp with time zone,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    source_language character varying(16),
    detected_language character varying(16),
    translation_cache_key text,
    client_message_id uuid,
    reply_to_message_id uuid,
    delivered_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    content_tsv tsvector,
    CONSTRAINT messages_message_type_check CHECK (((message_type)::text = ANY ((ARRAY['text'::character varying, 'system'::character varying, 'attachment'::character varying])::text[])))
);


ALTER TABLE public.messages OWNER TO baseline_fixture_owner;

--
-- Name: metric_alert_fires; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.metric_alert_fires (
    id bigint NOT NULL,
    rule_id uuid NOT NULL,
    rule_updated_at timestamp with time zone NOT NULL,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL,
    value numeric,
    status text DEFAULT 'claimed'::text NOT NULL,
    resolved_at timestamp with time zone,
    CONSTRAINT metric_alert_fires_status_check CHECK ((status = ANY (ARRAY['claimed'::text, 'delivered'::text, 'not_delivered'::text])))
);


ALTER TABLE public.metric_alert_fires OWNER TO baseline_fixture_owner;

--
-- Name: metric_alert_fires_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.metric_alert_fires_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.metric_alert_fires_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: metric_alert_fires_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.metric_alert_fires_id_seq OWNED BY public.metric_alert_fires.id;


--
-- Name: metric_alert_observations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.metric_alert_observations (
    id bigint NOT NULL,
    rule_id uuid NOT NULL,
    observed_at timestamp with time zone DEFAULT now() NOT NULL,
    value numeric,
    previous_value numeric,
    compared_value numeric,
    crossed boolean DEFAULT false NOT NULL,
    metric_name text,
    params jsonb,
    rule_updated_at timestamp with time zone,
    scope_kind text,
    region_ids integer[]
);


ALTER TABLE public.metric_alert_observations OWNER TO baseline_fixture_owner;

--
-- Name: metric_alert_observations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.metric_alert_observations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.metric_alert_observations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: metric_alert_observations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.metric_alert_observations_id_seq OWNED BY public.metric_alert_observations.id;


--
-- Name: metric_alert_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.metric_alert_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admin_id uuid NOT NULL,
    metric_name text NOT NULL,
    operator text NOT NULL,
    threshold numeric NOT NULL,
    params jsonb DEFAULT '{}'::jsonb NOT NULL,
    cooldown_minutes integer DEFAULT 60 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    channel_in_app boolean DEFAULT true NOT NULL,
    channel_email boolean DEFAULT true NOT NULL,
    channel_sms boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_evaluated_at timestamp with time zone,
    last_fired_at timestamp with time zone,
    last_value numeric,
    CONSTRAINT metric_alert_rules_cooldown_minutes_check CHECK (((cooldown_minutes >= 5) AND (cooldown_minutes <= 43200))),
    CONSTRAINT metric_alert_rules_operator_check CHECK ((operator = ANY (ARRAY['>'::text, '<'::text, '=='::text])))
);


ALTER TABLE public.metric_alert_rules OWNER TO baseline_fixture_owner;

--
-- Name: metric_alert_sms_claims; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.metric_alert_sms_claims (
    delivery_key text NOT NULL,
    rule_id uuid NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT metric_alert_sms_claims_status_check CHECK ((status = ANY (ARRAY['sending'::text, 'sent'::text, 'uncertain'::text, 'failed'::text])))
);


ALTER TABLE public.metric_alert_sms_claims OWNER TO baseline_fixture_owner;

--
-- Name: metric_daily_snapshots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.metric_daily_snapshots (
    id bigint NOT NULL,
    snapshot_date date NOT NULL,
    metric_name text NOT NULL,
    scope_key text NOT NULL,
    region_ids integer[],
    dimension_key text DEFAULT ''::text NOT NULL,
    value numeric,
    components jsonb DEFAULT '{}'::jsonb NOT NULL,
    value_kind text NOT NULL,
    source text NOT NULL,
    definition_hash text NOT NULL,
    run_id bigint NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT metric_daily_snapshots_definition_hash_check CHECK ((definition_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT metric_daily_snapshots_dimension_key_check CHECK (((dimension_key = ''::text) OR (dimension_key ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT metric_daily_snapshots_metric_name_check CHECK ((metric_name ~ '^[a-z][a-z0-9_]{1,63}$'::text)),
    CONSTRAINT metric_daily_snapshots_scope_key_check CHECK (((scope_key = 'global'::text) OR (scope_key ~ '^regions:[0-9]+(,[0-9]+)*$'::text))),
    CONSTRAINT metric_daily_snapshots_scope_regions CHECK (((scope_key = 'global'::text) = (region_ids IS NULL))),
    CONSTRAINT metric_daily_snapshots_source_check CHECK ((source = ANY (ARRAY['nightly'::text, 'backfill'::text]))),
    CONSTRAINT metric_daily_snapshots_value_kind_check CHECK ((value_kind = ANY (ARRAY['daily_cohort'::text, 'point_in_time'::text])))
);


ALTER TABLE public.metric_daily_snapshots OWNER TO baseline_fixture_owner;

--
-- Name: metric_daily_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.metric_daily_snapshots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.metric_daily_snapshots_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: metric_daily_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.metric_daily_snapshots_id_seq OWNED BY public.metric_daily_snapshots.id;


--
-- Name: metric_snapshot_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.metric_snapshot_runs (
    id bigint NOT NULL,
    kind text NOT NULL,
    from_date date NOT NULL,
    to_date date NOT NULL,
    status text DEFAULT 'running'::text NOT NULL,
    recompute boolean DEFAULT false NOT NULL,
    rows_written integer DEFAULT 0 NOT NULL,
    error_code text,
    requested_by uuid,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT metric_snapshot_runs_check CHECK ((to_date >= from_date)),
    CONSTRAINT metric_snapshot_runs_check1 CHECK (((status = 'running'::text) = (finished_at IS NULL))),
    CONSTRAINT metric_snapshot_runs_kind_check CHECK ((kind = ANY (ARRAY['nightly'::text, 'backfill'::text]))),
    CONSTRAINT metric_snapshot_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'succeeded'::text, 'failed'::text])))
);


ALTER TABLE public.metric_snapshot_runs OWNER TO baseline_fixture_owner;

--
-- Name: metric_snapshot_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.metric_snapshot_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.metric_snapshot_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: metric_snapshot_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.metric_snapshot_runs_id_seq OWNED BY public.metric_snapshot_runs.id;


--
-- Name: mobile_offline_actions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.mobile_offline_actions (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    client_action_id character varying(120) NOT NULL,
    action_type character varying(80) NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(32) DEFAULT 'queued'::character varying NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    CONSTRAINT mobile_offline_actions_status_check CHECK (((status)::text = ANY ((ARRAY['queued'::character varying, 'processed'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.mobile_offline_actions OWNER TO baseline_fixture_owner;

--
-- Name: mobile_offline_actions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.mobile_offline_actions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.mobile_offline_actions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: mobile_offline_actions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.mobile_offline_actions_id_seq OWNED BY public.mobile_offline_actions.id;


--
-- Name: mobile_push_tokens; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.mobile_push_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token text,
    provider character varying(20) NOT NULL,
    platform character varying(20),
    device_id text,
    app_version character varying(64),
    device jsonb DEFAULT '{}'::jsonb NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    disabled_at timestamp with time zone,
    token_encrypted text,
    token_hash text,
    CONSTRAINT mobile_push_tokens_platform_check CHECK (((platform)::text = ANY ((ARRAY['ios'::character varying, 'android'::character varying, 'web'::character varying])::text[]))),
    CONSTRAINT mobile_push_tokens_provider_check CHECK (((provider)::text = ANY ((ARRAY['apns'::character varying, 'fcm'::character varying])::text[])))
);


ALTER TABLE public.mobile_push_tokens OWNER TO baseline_fixture_owner;

--
-- Name: mode_platform_approval_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.mode_platform_approval_policies (
    mode character varying(40) NOT NULL,
    requires_approval boolean DEFAULT false NOT NULL,
    auto_approve boolean DEFAULT false NOT NULL,
    gated_actions text[] DEFAULT ARRAY[]::text[] NOT NULL,
    application_schema jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_by_user_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.mode_platform_approval_policies OWNER TO baseline_fixture_owner;

--
-- Name: mode_platform_approvals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.mode_platform_approvals (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    mode character varying(40) NOT NULL,
    status character varying(20) DEFAULT 'requested'::character varying NOT NULL,
    application_data jsonb DEFAULT '{}'::jsonb NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    reviewer_user_id uuid,
    approval_notes text,
    rejection_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    policy_updated_at timestamp with time zone,
    CONSTRAINT mode_platform_approvals_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'approved'::character varying, 'rejected'::character varying, 'revoked'::character varying])::text[])))
);


ALTER TABLE public.mode_platform_approvals OWNER TO baseline_fixture_owner;

--
-- Name: mode_platform_approvals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.mode_platform_approvals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.mode_platform_approvals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: mode_platform_approvals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.mode_platform_approvals_id_seq OWNED BY public.mode_platform_approvals.id;


--
-- Name: mode_platform_policy_revisions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.mode_platform_policy_revisions (
    id bigint NOT NULL,
    mode character varying(40) NOT NULL,
    policy_updated_at timestamp with time zone NOT NULL,
    requires_approval boolean NOT NULL,
    auto_approve boolean NOT NULL,
    gated_actions text[] DEFAULT ARRAY[]::text[] NOT NULL,
    application_schema jsonb DEFAULT '{}'::jsonb NOT NULL,
    changed_by_user_id uuid,
    change_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.mode_platform_policy_revisions OWNER TO baseline_fixture_owner;

--
-- Name: mode_platform_policy_revisions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.mode_platform_policy_revisions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.mode_platform_policy_revisions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: mode_platform_policy_revisions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.mode_platform_policy_revisions_id_seq OWNED BY public.mode_platform_policy_revisions.id;


--
-- Name: moderation_queue; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.moderation_queue (
    id integer NOT NULL,
    type character varying(50) NOT NULL,
    target_id text NOT NULL,
    target_type character varying(50) NOT NULL,
    reported_by uuid,
    reason text NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying,
    assigned_to uuid,
    resolution text,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    priority character varying(10) DEFAULT 'normal'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.moderation_queue OWNER TO baseline_fixture_owner;

--
-- Name: moderation_queue_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.moderation_queue_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.moderation_queue_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: moderation_queue_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.moderation_queue_id_seq OWNED BY public.moderation_queue.id;


--
-- Name: money_movement_approvals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.money_movement_approvals (
    id bigint NOT NULL,
    movement_type text NOT NULL,
    reference_key text NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    requested_by uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    executed_at timestamp with time zone,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT money_movement_approvals_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT money_movement_approvals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'executed'::text, 'failed'::text]))),
    CONSTRAINT money_movement_no_self_approval CHECK (((decided_by IS NULL) OR (decided_by <> requested_by)))
);


ALTER TABLE public.money_movement_approvals OWNER TO baseline_fixture_owner;

--
-- Name: money_movement_approvals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.money_movement_approvals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.money_movement_approvals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: money_movement_approvals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.money_movement_approvals_id_seq OWNED BY public.money_movement_approvals.id;


--
-- Name: msg_conversation_blocks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_conversation_blocks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    blocker_id uuid NOT NULL,
    blocked_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    reason character varying(60) NOT NULL,
    duration character varying(20) NOT NULL,
    expires_at timestamp with time zone,
    ended_at timestamp with time zone,
    ended_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT msg_conversation_blocks_duration_check CHECK (((duration)::text = ANY ((ARRAY['job_end'::character varying, 'days_7'::character varying, 'days_30'::character varying, 'permanent'::character varying])::text[]))),
    CONSTRAINT msg_conversation_blocks_no_self_block CHECK ((blocker_id <> blocked_id)),
    CONSTRAINT msg_conversation_blocks_reason_check CHECK (((reason)::text = ANY ((ARRAY['spam'::character varying, 'harassment'::character varying, 'fraud'::character varying, 'scam'::character varying, 'inappropriate'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.msg_conversation_blocks OWNER TO baseline_fixture_owner;

--
-- Name: msg_conversation_leaves; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_conversation_leaves (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    left_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_conversation_leaves OWNER TO baseline_fixture_owner;

--
-- Name: msg_conversation_pauses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_conversation_pauses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    paused_by uuid NOT NULL,
    paused_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    resumed_at timestamp with time zone,
    resumed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_conversation_pauses OWNER TO baseline_fixture_owner;

--
-- Name: msg_media_scan_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_media_scan_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id text NOT NULL,
    filename text NOT NULL,
    mime_type text,
    size_bytes bigint,
    provider text NOT NULL,
    clean boolean NOT NULL,
    signature text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_media_scan_records OWNER TO baseline_fixture_owner;

--
-- Name: msg_message_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_message_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reporter_id uuid NOT NULL,
    message_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    reported_user_id uuid,
    reason character varying(60) NOT NULL,
    description text,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT msg_message_reports_reason_check CHECK (((reason)::text = ANY ((ARRAY['spam'::character varying, 'harassment'::character varying, 'fraud'::character varying, 'scam'::character varying, 'inappropriate'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT msg_message_reports_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'reviewed'::character varying, 'dismissed'::character varying, 'actioned'::character varying])::text[])))
);


ALTER TABLE public.msg_message_reports OWNER TO baseline_fixture_owner;

--
-- Name: msg_moderation_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_moderation_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_id uuid,
    action character varying(60) NOT NULL,
    conversation_id uuid,
    message_id uuid,
    target_user_id uuid,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_moderation_log OWNER TO baseline_fixture_owner;

--
-- Name: msg_mute_words; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_mute_words (
    user_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    words text[] DEFAULT '{}'::text[] NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_mute_words OWNER TO baseline_fixture_owner;

--
-- Name: msg_notify_away_reply_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_notify_away_reply_log (
    id bigint NOT NULL,
    conversation_id uuid NOT NULL,
    sender_user_id uuid NOT NULL,
    recipient_user_id uuid NOT NULL,
    period_key text NOT NULL,
    message_id uuid,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_notify_away_reply_log OWNER TO baseline_fixture_owner;

--
-- Name: msg_notify_away_reply_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.msg_notify_away_reply_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.msg_notify_away_reply_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: msg_notify_away_reply_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.msg_notify_away_reply_log_id_seq OWNED BY public.msg_notify_away_reply_log.id;


--
-- Name: msg_notify_away_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_notify_away_settings (
    user_id uuid NOT NULL,
    away boolean DEFAULT false NOT NULL,
    message text DEFAULT ''::text NOT NULL,
    away_since timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_notify_away_settings OWNER TO baseline_fixture_owner;

--
-- Name: msg_notify_conversation_prefs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_notify_conversation_prefs (
    user_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    level text DEFAULT 'all'::text NOT NULL,
    email_digest boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT msg_notify_conversation_prefs_level_check CHECK ((level = ANY (ARRAY['all'::text, 'mentions'::text, 'none'::text])))
);


ALTER TABLE public.msg_notify_conversation_prefs OWNER TO baseline_fixture_owner;

--
-- Name: msg_notify_dnd_schedule; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_notify_dnd_schedule (
    user_id uuid NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    start_time time without time zone DEFAULT '22:00:00'::time without time zone NOT NULL,
    end_time time without time zone DEFAULT '08:00:00'::time without time zone NOT NULL,
    timezone text DEFAULT 'America/New_York'::text NOT NULL,
    auto_reply_enabled boolean DEFAULT false NOT NULL,
    auto_reply_text text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_notify_dnd_schedule OWNER TO baseline_fixture_owner;

--
-- Name: msg_notify_presence_last_seen; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_notify_presence_last_seen (
    user_id uuid NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_notify_presence_last_seen OWNER TO baseline_fixture_owner;

--
-- Name: msg_saved_searches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_saved_searches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    query text DEFAULT ''::text NOT NULL,
    filters jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_saved_searches OWNER TO baseline_fixture_owner;

--
-- Name: msg_support_transcripts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.msg_support_transcripts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    created_by uuid NOT NULL,
    redacted_text text NOT NULL,
    message_count integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.msg_support_transcripts OWNER TO baseline_fixture_owner;

--
-- Name: mv_refresh_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.mv_refresh_log (
    id integer NOT NULL,
    view_name character varying(255) NOT NULL,
    last_refreshed_at timestamp with time zone DEFAULT now(),
    next_refresh_at timestamp with time zone DEFAULT (now() + '01:00:00'::interval),
    refresh_duration_ms integer
);


ALTER TABLE public.mv_refresh_log OWNER TO baseline_fixture_owner;

--
-- Name: mv_refresh_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.mv_refresh_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.mv_refresh_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: mv_refresh_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.mv_refresh_log_id_seq OWNED BY public.mv_refresh_log.id;


--
-- Name: new_message_notification_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.new_message_notification_envelopes (
    notification_id bigint NOT NULL,
    title_encrypted text NOT NULL,
    body_encrypted text NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT new_message_notification_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.new_message_notification_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: newsletter_subscribers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.newsletter_subscribers (
    id bigint NOT NULL,
    email text NOT NULL,
    subscribed_at timestamp with time zone DEFAULT now() NOT NULL,
    source text,
    locale text,
    unsubscribed_at timestamp with time zone,
    unsubscribe_token text NOT NULL
);


ALTER TABLE public.newsletter_subscribers OWNER TO baseline_fixture_owner;

--
-- Name: newsletter_subscribers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.newsletter_subscribers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.newsletter_subscribers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: newsletter_subscribers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.newsletter_subscribers_id_seq OWNED BY public.newsletter_subscribers.id;


--
-- Name: notification_delivery_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.notification_delivery_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    appointment_id uuid NOT NULL,
    notification_type character varying(100) NOT NULL,
    channel character varying(50) NOT NULL,
    recipient_email character varying(255),
    recipient_phone character varying(20),
    subject character varying(500),
    body text,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    error_message text,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT notification_delivery_log_channel_check CHECK (((channel)::text = ANY ((ARRAY['sms'::character varying, 'email'::character varying])::text[]))),
    CONSTRAINT notification_delivery_log_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'failed'::character varying, 'bounced'::character varying, 'blocked'::character varying])::text[])))
);


ALTER TABLE public.notification_delivery_log OWNER TO baseline_fixture_owner;

--
-- Name: notification_preferences; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.notification_preferences (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    appointment_confirmed_channels text[] DEFAULT ARRAY['in_app'::text, 'email'::text] NOT NULL,
    appointment_cancelled_channels text[] DEFAULT ARRAY['in_app'::text, 'email'::text] NOT NULL,
    reminder_24h_channels text[] DEFAULT ARRAY['in_app'::text, 'email'::text] NOT NULL,
    reminder_2h_channels text[] DEFAULT ARRAY['in_app'::text] NOT NULL,
    reminder_same_day_channels text[] DEFAULT ARRAY['in_app'::text, 'sms'::text] NOT NULL,
    quiet_hours_start time without time zone,
    quiet_hours_end time without time zone,
    timezone character varying(50) DEFAULT 'UTC'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    web_push_enabled boolean DEFAULT true NOT NULL,
    in_app_new_bid boolean DEFAULT true NOT NULL,
    in_app_bid_accepted boolean DEFAULT true NOT NULL,
    in_app_job_started boolean DEFAULT true NOT NULL,
    in_app_job_completed boolean DEFAULT true NOT NULL,
    in_app_payment_released boolean DEFAULT true NOT NULL,
    in_app_new_review boolean DEFAULT true NOT NULL,
    in_app_dispute_update boolean DEFAULT true NOT NULL,
    in_app_subscription boolean DEFAULT true NOT NULL,
    in_app_new_message boolean DEFAULT true NOT NULL,
    in_app_message_mention boolean DEFAULT true NOT NULL,
    push_new_job_nearby boolean DEFAULT true NOT NULL,
    push_new_bid boolean DEFAULT true NOT NULL,
    push_bid_accepted boolean DEFAULT true NOT NULL,
    push_payment_released boolean DEFAULT true NOT NULL,
    push_dispute_update boolean DEFAULT true NOT NULL,
    push_new_message boolean DEFAULT true NOT NULL,
    push_message_mention boolean DEFAULT true NOT NULL,
    email_bid_accepted boolean DEFAULT true NOT NULL,
    email_payment_released boolean DEFAULT true NOT NULL,
    email_subscription boolean DEFAULT true NOT NULL,
    email_dispute_update boolean DEFAULT true NOT NULL,
    email_weekly_summary boolean DEFAULT true NOT NULL,
    email_new_message boolean DEFAULT true NOT NULL,
    email_frequency character varying(20) DEFAULT 'real-time'::character varying,
    unsubscribe_all boolean DEFAULT false,
    unsubscribed_from_bulk_emails boolean DEFAULT false,
    email_updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    sms_enabled boolean DEFAULT true,
    sms_order_created boolean DEFAULT true,
    sms_payment_confirmed boolean DEFAULT true,
    sms_order_shipped boolean DEFAULT true,
    sms_order_cancelled boolean DEFAULT true,
    sms_order_refunded boolean DEFAULT true,
    push_notifications boolean DEFAULT true NOT NULL,
    sms_notifications boolean DEFAULT true NOT NULL,
    email_notifications boolean DEFAULT true NOT NULL,
    marketing_emails boolean DEFAULT true NOT NULL,
    sms_support_replies boolean DEFAULT true,
    in_app_staff_time_entry_system_closed boolean DEFAULT true NOT NULL,
    in_app_staff_time_entry_missing_punch boolean DEFAULT true NOT NULL,
    in_app_restaurant_temperature_breach boolean DEFAULT true NOT NULL,
    in_app_restaurant_scheduled_report boolean DEFAULT true NOT NULL,
    sms_careers boolean DEFAULT false NOT NULL,
    in_app_staff_time_entry_closeout_failed boolean DEFAULT true NOT NULL,
    in_app_restaurant_erasure_requested boolean DEFAULT true NOT NULL,
    in_app_restaurant_erasure_decided boolean DEFAULT true NOT NULL,
    in_app_restaurant_erasure_completed boolean DEFAULT true NOT NULL,
    quiet_hours_enabled boolean DEFAULT false NOT NULL,
    in_app_notifications boolean DEFAULT true NOT NULL,
    in_app_media_creator_update boolean DEFAULT true NOT NULL
);


ALTER TABLE public.notification_preferences OWNER TO baseline_fixture_owner;

--
-- Name: notification_preferences_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.notification_preferences_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.notification_preferences_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: notification_preferences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.notification_preferences_id_seq OWNED BY public.notification_preferences.id;


--
-- Name: notification_push_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.notification_push_deliveries (
    delivery_key text NOT NULL,
    user_id uuid NOT NULL,
    notification_type character varying(100) NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.notification_push_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: notification_type_opt_outs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.notification_type_opt_outs (
    user_id uuid NOT NULL,
    notification_type text NOT NULL,
    channel text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notification_type_opt_outs_channel_check CHECK ((channel = ANY (ARRAY['in_app'::text, 'push'::text, 'email'::text])))
);


ALTER TABLE public.notification_type_opt_outs OWNER TO baseline_fixture_owner;

--
-- Name: notifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.notifications (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    type character varying(100) NOT NULL,
    title character varying(255) NOT NULL,
    body text NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_read boolean DEFAULT false NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now(),
    is_push_sent boolean DEFAULT false NOT NULL,
    is_email_sent boolean DEFAULT false NOT NULL,
    action_url text,
    delivery_key character varying(255),
    is_promotional boolean DEFAULT false NOT NULL
);


ALTER TABLE public.notifications OWNER TO baseline_fixture_owner;

--
-- Name: notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.notifications_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.notifications_id_seq OWNED BY public.notifications.id;


--
-- Name: offer_campaign_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offer_campaign_deliveries (
    id bigint NOT NULL,
    campaign_id bigint NOT NULL,
    recipient_id bigint NOT NULL,
    channel text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    skip_reason text,
    notification_id bigint,
    sent_at timestamp with time zone,
    opened_at timestamp with time zone,
    clicked_at timestamp with time zone,
    CONSTRAINT offer_campaign_deliveries_channel_check CHECK ((channel = ANY (ARRAY['in_app'::text, 'push'::text]))),
    CONSTRAINT offer_campaign_deliveries_check CHECK (((status = 'sending'::text) = (lease_token IS NOT NULL))),
    CONSTRAINT offer_campaign_deliveries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'skipped'::text, 'failed'::text])))
);


ALTER TABLE public.offer_campaign_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: offer_campaign_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.offer_campaign_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.offer_campaign_deliveries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: offer_campaign_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.offer_campaign_deliveries_id_seq OWNED BY public.offer_campaign_deliveries.id;


--
-- Name: offer_campaign_recipients; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offer_campaign_recipients (
    id bigint NOT NULL,
    campaign_id bigint NOT NULL,
    user_id uuid,
    is_holdout boolean DEFAULT false NOT NULL
);


ALTER TABLE public.offer_campaign_recipients OWNER TO baseline_fixture_owner;

--
-- Name: offer_campaign_recipients_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.offer_campaign_recipients_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.offer_campaign_recipients_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: offer_campaign_recipients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.offer_campaign_recipients_id_seq OWNED BY public.offer_campaign_recipients.id;


--
-- Name: offer_campaigns; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offer_campaigns (
    id bigint NOT NULL,
    name text NOT NULL,
    offer_id bigint NOT NULL,
    segment_version_id bigint NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    channels text[] NOT NULL,
    copy jsonb NOT NULL,
    holdout_pct integer DEFAULT 10 NOT NULL,
    created_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    scheduled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_personalized boolean DEFAULT true NOT NULL,
    amazon_tracking_tag text,
    CONSTRAINT offer_campaigns_amazon_tracking_tag_check CHECK (((amazon_tracking_tag IS NULL) OR (amazon_tracking_tag ~ '^[A-Za-z0-9-]{1,64}$'::text))),
    CONSTRAINT offer_campaigns_channels_check CHECK (((cardinality(channels) > 0) AND (channels <@ ARRAY['in_app'::text, 'push'::text]))),
    CONSTRAINT offer_campaigns_holdout_pct_check CHECK (((holdout_pct >= 0) AND (holdout_pct <= 50))),
    CONSTRAINT offer_campaigns_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'in_review'::text, 'changes_requested'::text, 'approved'::text, 'scheduled'::text, 'queued'::text, 'sending'::text, 'paused'::text, 'sent'::text, 'cancelled'::text])))
);


ALTER TABLE public.offer_campaigns OWNER TO baseline_fixture_owner;

--
-- Name: offer_campaigns_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.offer_campaigns_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.offer_campaigns_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: offer_campaigns_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.offer_campaigns_id_seq OWNED BY public.offer_campaigns.id;


--
-- Name: offer_clicks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offer_clicks (
    click_id uuid NOT NULL,
    delivery_id bigint NOT NULL,
    offer_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.offer_clicks OWNER TO baseline_fixture_owner;

--
-- Name: offer_feedback_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offer_feedback_events (
    id bigint NOT NULL,
    delivery_id bigint NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT offer_feedback_events_kind_check CHECK ((kind = ANY (ARRAY['impression'::text, 'feedback'::text]))),
    CONSTRAINT offer_feedback_events_reason_check CHECK ((reason = ANY (ARRAY['not_relevant'::text, 'too_many'::text])))
);


ALTER TABLE public.offer_feedback_events OWNER TO baseline_fixture_owner;

--
-- Name: offer_feedback_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.offer_feedback_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.offer_feedback_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: offer_feedback_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.offer_feedback_events_id_seq OWNED BY public.offer_feedback_events.id;


--
-- Name: offer_intent_map; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offer_intent_map (
    offer_id bigint NOT NULL,
    node_id integer NOT NULL,
    relevance numeric NOT NULL,
    CONSTRAINT offer_intent_map_relevance_check CHECK (((relevance >= (0)::numeric) AND (relevance <= (1)::numeric)))
);


ALTER TABLE public.offer_intent_map OWNER TO baseline_fixture_owner;

--
-- Name: offer_pair_penalties; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offer_pair_penalties (
    id bigint NOT NULL,
    offer_id bigint NOT NULL,
    node_id integer,
    segment_version_id bigint,
    reason text,
    penalty_until timestamp with time zone NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.offer_pair_penalties OWNER TO baseline_fixture_owner;

--
-- Name: offer_pair_penalties_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.offer_pair_penalties_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.offer_pair_penalties_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: offer_pair_penalties_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.offer_pair_penalties_id_seq OWNED BY public.offer_pair_penalties.id;


--
-- Name: offer_preferences; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offer_preferences (
    user_id uuid NOT NULL,
    offer_push boolean DEFAULT false NOT NULL,
    offer_in_app boolean DEFAULT true NOT NULL,
    offer_email boolean DEFAULT false NOT NULL,
    timezone text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT offer_preferences_offer_email_check CHECK ((offer_email = false))
);


ALTER TABLE public.offer_preferences OWNER TO baseline_fixture_owner;

--
-- Name: offer_suggestions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offer_suggestions (
    id bigint NOT NULL,
    offer_id bigint NOT NULL,
    segment_version_id bigint NOT NULL,
    predicted_reach integer NOT NULL,
    score numeric NOT NULL,
    rationale text NOT NULL,
    model text,
    prompt_version text,
    status text DEFAULT 'pending_review'::text NOT NULL,
    rejection_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT offer_suggestions_status_check CHECK ((status = ANY (ARRAY['pending_review'::text, 'accepted'::text, 'rejected'::text])))
);


ALTER TABLE public.offer_suggestions OWNER TO baseline_fixture_owner;

--
-- Name: offer_suggestions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.offer_suggestions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.offer_suggestions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: offer_suggestions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.offer_suggestions_id_seq OWNED BY public.offer_suggestions.id;


--
-- Name: offers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offers (
    id bigint NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    intent_codes text[] DEFAULT '{}'::text[] NOT NULL,
    countries text[] NOT NULL,
    currency character(3) NOT NULL,
    value_minor bigint NOT NULL,
    channels text[] NOT NULL,
    copy jsonb DEFAULT '{}'::jsonb NOT NULL,
    destination_url text,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    partner_id integer,
    CONSTRAINT offers_channels_check CHECK (((cardinality(channels) > 0) AND (channels <@ ARRAY['in_app'::text, 'push'::text]))),
    CONSTRAINT offers_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'retired'::text]))),
    CONSTRAINT offers_type_check CHECK ((type = ANY (ARRAY['affiliate_product'::text, 'promo'::text, 'plan'::text]))),
    CONSTRAINT offers_value_minor_check CHECK ((value_minor >= 0))
);


ALTER TABLE public.offers OWNER TO baseline_fixture_owner;

--
-- Name: offers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.offers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.offers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: offers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.offers_id_seq OWNED BY public.offers.id;


--
-- Name: offline_payment_confirmations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.offline_payment_confirmations (
    job_id uuid NOT NULL,
    amount_minor bigint,
    currency character(3),
    customer_confirmed_at timestamp with time zone,
    helper_confirmed_at timestamp with time zone,
    customer_ack_not_covered_at timestamp with time zone,
    helper_ack_not_covered_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.offline_payment_confirmations OWNER TO baseline_fixture_owner;

--
-- Name: one_truth_pair_confirmations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.one_truth_pair_confirmations (
    id integer NOT NULL,
    pair_key text NOT NULL,
    admin_id uuid NOT NULL,
    action text NOT NULL,
    notes text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT one_truth_pair_confirmations_action_check CHECK ((action = ANY (ARRAY['confirm'::text, 'dismiss'::text])))
);


ALTER TABLE public.one_truth_pair_confirmations OWNER TO baseline_fixture_owner;

--
-- Name: one_truth_pair_confirmations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.one_truth_pair_confirmations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.one_truth_pair_confirmations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: one_truth_pair_confirmations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.one_truth_pair_confirmations_id_seq OWNED BY public.one_truth_pair_confirmations.id;


--
-- Name: one_truth_pair_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.one_truth_pair_reviews (
    pair_key text NOT NULL,
    user_a_id uuid NOT NULL,
    user_b_id uuid NOT NULL,
    status text NOT NULL,
    reviewed_by uuid,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT one_truth_pair_reviews_ordered CHECK ((user_a_id < user_b_id)),
    CONSTRAINT one_truth_pair_reviews_status_check CHECK ((status = ANY (ARRAY['reviewed'::text, 'confirmed'::text, 'dismissed'::text])))
);


ALTER TABLE public.one_truth_pair_reviews OWNER TO baseline_fixture_owner;

--
-- Name: ops_runbook_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ops_runbook_versions (
    id bigint NOT NULL,
    runbook_id bigint NOT NULL,
    version integer NOT NULL,
    snapshot jsonb NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.ops_runbook_versions OWNER TO baseline_fixture_owner;

--
-- Name: ops_runbook_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.ops_runbook_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.ops_runbook_versions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: ops_runbook_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.ops_runbook_versions_id_seq OWNED BY public.ops_runbook_versions.id;


--
-- Name: ops_runbooks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ops_runbooks (
    id bigint NOT NULL,
    code text NOT NULL,
    title text NOT NULL,
    category text NOT NULL,
    body text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ops_runbooks_category_check CHECK ((category = ANY (ARRAY['incident'::text, 'deployment'::text, 'safety'::text, 'vendor'::text, 'compliance'::text])))
);


ALTER TABLE public.ops_runbooks OWNER TO baseline_fixture_owner;

--
-- Name: ops_runbooks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.ops_runbooks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.ops_runbooks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: ops_runbooks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.ops_runbooks_id_seq OWNED BY public.ops_runbooks.id;


--
-- Name: order_action_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.order_action_log (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    action_type character varying(50) NOT NULL,
    action_details jsonb,
    performed_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.order_action_log OWNER TO baseline_fixture_owner;

--
-- Name: order_action_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.order_action_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.order_action_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: order_action_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.order_action_log_id_seq OWNED BY public.order_action_log.id;


--
-- Name: order_discount_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.order_discount_history (
    id bigint NOT NULL,
    order_id bigint NOT NULL,
    discount_code_id bigint NOT NULL,
    code character varying(50) NOT NULL,
    discount_applied_cents bigint NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.order_discount_history OWNER TO baseline_fixture_owner;

--
-- Name: order_discount_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.order_discount_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.order_discount_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: order_discount_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.order_discount_history_id_seq OWNED BY public.order_discount_history.id;


--
-- Name: order_return_replacements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.order_return_replacements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    return_request_id uuid NOT NULL,
    affiliate_program_id bigint NOT NULL,
    replacement_type character varying(20) NOT NULL,
    product_id uuid,
    kit_id bigint,
    quantity integer NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    tracking_number character varying(255),
    shipped_at timestamp with time zone,
    delivered_at timestamp with time zone,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_return_replacements_one_target_check CHECK (((product_id IS NOT NULL) <> (kit_id IS NOT NULL))),
    CONSTRAINT order_return_replacements_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT order_return_replacements_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'shipped'::character varying, 'delivered'::character varying])::text[]))),
    CONSTRAINT order_return_replacements_type_check CHECK (((replacement_type)::text = ANY ((ARRAY['product'::character varying, 'kit'::character varying])::text[])))
);


ALTER TABLE public.order_return_replacements OWNER TO baseline_fixture_owner;

--
-- Name: order_return_request_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.order_return_request_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    return_request_id uuid NOT NULL,
    event character varying(40) NOT NULL,
    actor_id uuid,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_return_request_events_event_check CHECK (((event)::text = ANY ((ARRAY['requested'::character varying, 'approved'::character varying, 'declined'::character varying, 'cancelled'::character varying, 'return_shipped'::character varying, 'received'::character varying, 'replacement_recorded'::character varying, 'replacement_shipped'::character varying, 'replacement_delivered'::character varying, 'refunded'::character varying])::text[])))
);


ALTER TABLE public.order_return_request_events OWNER TO baseline_fixture_owner;

--
-- Name: order_return_request_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.order_return_request_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    return_request_id uuid NOT NULL,
    order_item_id bigint NOT NULL,
    quantity integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_return_request_lines_quantity_check CHECK ((quantity > 0))
);


ALTER TABLE public.order_return_request_lines OWNER TO baseline_fixture_owner;

--
-- Name: order_return_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.order_return_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    order_id bigint NOT NULL,
    user_id uuid NOT NULL,
    reason text NOT NULL,
    status character varying(20) DEFAULT 'requested'::character varying NOT NULL,
    admin_note text,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    supplier_note text,
    return_tracking_number character varying(255),
    approved_nudge_sent_at timestamp with time zone,
    CONSTRAINT order_return_requests_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'approved'::character varying, 'declined'::character varying, 'refunded'::character varying, 'cancelled'::character varying, 'return_shipped'::character varying, 'received'::character varying, 'replacement_shipped'::character varying])::text[])))
);


ALTER TABLE public.order_return_requests OWNER TO baseline_fixture_owner;

--
-- Name: order_sms_budgets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.order_sms_budgets (
    user_id uuid NOT NULL,
    order_key text NOT NULL,
    day date DEFAULT CURRENT_DATE NOT NULL,
    reserved integer DEFAULT 0 NOT NULL
);


ALTER TABLE public.order_sms_budgets OWNER TO baseline_fixture_owner;

--
-- Name: owner_payment_methods; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.owner_payment_methods (
    id bigint NOT NULL,
    owner_id uuid NOT NULL,
    payment_type character varying(50) NOT NULL,
    payment_identifier character varying(255) NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    payment_identifier_encrypted character varying(512),
    CONSTRAINT owner_payment_methods_payment_type_check CHECK (((payment_type)::text = ANY ((ARRAY['cash_app'::character varying, 'venmo'::character varying, 'bank_transfer'::character varying])::text[]))),
    CONSTRAINT payment_identifier_not_empty CHECK (((payment_identifier IS NOT NULL) OR (payment_identifier_encrypted IS NOT NULL)))
);


ALTER TABLE public.owner_payment_methods OWNER TO baseline_fixture_owner;

--
-- Name: owner_payment_methods_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.owner_payment_methods_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.owner_payment_methods_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: owner_payment_methods_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.owner_payment_methods_id_seq OWNED BY public.owner_payment_methods.id;


--
-- Name: oxsteed_credit_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_accounts (
    id bigint NOT NULL,
    account_type character varying(32) NOT NULL,
    customer_id uuid,
    partner_id bigint,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    balance_cents bigint DEFAULT 0 NOT NULL,
    reserved_cents bigint DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    ledger_version bigint DEFAULT 0 NOT NULL,
    last_entry_hash text,
    last_posted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    restaurant_id bigint,
    non_negative_balance boolean DEFAULT false NOT NULL,
    account_number character varying(16),
    CONSTRAINT oxsteed_credit_accounts_account_type_check CHECK (((account_type)::text = ANY ((ARRAY['customer_wallet'::character varying, 'partner_payable'::character varying, 'partner_reserve'::character varying, 'platform_treasury'::character varying, 'platform_revenue'::character varying, 'restaurant_sub_bank'::character varying, 'unclaimed_property'::character varying, 'station_float_liability'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_accounts_balance_cents_check CHECK (((balance_cents >= 0) OR ((account_type)::text = ANY ((ARRAY['partner_payable'::character varying, 'partner_reserve'::character varying, 'platform_treasury'::character varying, 'platform_revenue'::character varying])::text[])))),
    CONSTRAINT oxsteed_credit_accounts_balance_owner_check CHECK (((balance_cents >= 0) OR ((account_type)::text = ANY ((ARRAY['partner_payable'::character varying, 'partner_reserve'::character varying, 'platform_treasury'::character varying, 'platform_revenue'::character varying])::text[])))),
    CONSTRAINT oxsteed_credit_accounts_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_accounts_ledger_version_check CHECK ((ledger_version >= 0)),
    CONSTRAINT oxsteed_credit_accounts_non_negative_check CHECK (((NOT non_negative_balance) OR (balance_cents >= 0))),
    CONSTRAINT oxsteed_credit_accounts_owner_check CHECK (((((account_type)::text = 'customer_wallet'::text) AND (customer_id IS NOT NULL) AND (partner_id IS NULL) AND (restaurant_id IS NULL)) OR (((account_type)::text = ANY ((ARRAY['partner_payable'::character varying, 'partner_reserve'::character varying])::text[])) AND (customer_id IS NULL) AND (partner_id IS NOT NULL) AND (restaurant_id IS NULL)) OR (((account_type)::text = ANY ((ARRAY['platform_treasury'::character varying, 'platform_revenue'::character varying, 'unclaimed_property'::character varying, 'station_float_liability'::character varying])::text[])) AND (customer_id IS NULL) AND (partner_id IS NULL) AND (restaurant_id IS NULL)) OR (((account_type)::text = 'restaurant_sub_bank'::text) AND (restaurant_id IS NOT NULL) AND (customer_id IS NULL) AND (partner_id IS NULL)))),
    CONSTRAINT oxsteed_credit_accounts_reserved_cents_check CHECK ((reserved_cents >= 0)),
    CONSTRAINT oxsteed_credit_accounts_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_accounts OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_credit_accounts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_credit_accounts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_credit_accounts_id_seq OWNED BY public.oxsteed_credit_accounts.id;


--
-- Name: oxsteed_credit_audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_credit_audit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_credit_audit_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_audit_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_credit_audit_events_id_seq OWNED BY public.oxsteed_credit_audit_events.id;


--
-- Name: oxsteed_credit_balance_lots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_balance_lots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    source character varying(32) NOT NULL,
    amount_cents bigint NOT NULL,
    remaining_cents bigint NOT NULL,
    settled_at timestamp with time zone,
    approval_ref character varying(160),
    dispute_status character varying(20) DEFAULT 'none'::character varying NOT NULL,
    encumbered_cents bigint DEFAULT 0 NOT NULL,
    originating_transaction_id uuid,
    topup_id uuid,
    reference_type character varying(80),
    reference_id character varying(160),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_balance_lots_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_balance_lots_check CHECK ((remaining_cents <= amount_cents)),
    CONSTRAINT oxsteed_credit_balance_lots_check1 CHECK ((encumbered_cents <= remaining_cents)),
    CONSTRAINT oxsteed_credit_balance_lots_check2 CHECK ((((source)::text <> 'earned'::text) OR (approval_ref IS NOT NULL))),
    CONSTRAINT oxsteed_credit_balance_lots_check3 CHECK ((((source)::text <> 'purchased'::text) OR (settled_at IS NOT NULL))),
    CONSTRAINT oxsteed_credit_balance_lots_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_balance_lots_dispute_status_check CHECK (((dispute_status)::text = ANY ((ARRAY['none'::character varying, 'encumbered'::character varying, 'resolved'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_balance_lots_encumbered_cents_check CHECK ((encumbered_cents >= 0)),
    CONSTRAINT oxsteed_credit_balance_lots_remaining_cents_check CHECK ((remaining_cents >= 0)),
    CONSTRAINT oxsteed_credit_balance_lots_source_check CHECK (((source)::text = ANY ((ARRAY['purchased'::character varying, 'earned'::character varying, 'promotional'::character varying, 'referral'::character varying, 'borrowed'::character varying, 'adjustment'::character varying, 'distribution'::character varying, 'unknown'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_balance_lots OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_card_replacement_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_card_replacement_requests (
    retired_card_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    replacement_card_id uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_card_replacement_requests_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT oxsteed_credit_card_replacement_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'ready'::text, 'failed'::text])))
);


ALTER TABLE public.oxsteed_credit_card_replacement_requests OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_card_security_challenges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_card_security_challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    card_id uuid NOT NULL,
    action text NOT NULL,
    binding_hash character(64) NOT NULL,
    code_hash character(64) NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    delivered_at timestamp with time zone,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_card_security_challenges_action_check CHECK ((action = ANY (ARRAY['unfreeze'::text, 'activate'::text, 'pin_set'::text, 'reveal'::text, 'security_code_reset'::text, 'limits_set'::text]))),
    CONSTRAINT oxsteed_credit_card_security_challenges_attempts_check CHECK (((attempts >= 0) AND (attempts <= 5)))
);


ALTER TABLE public.oxsteed_credit_card_security_challenges OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_card_security_limits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_card_security_limits (
    customer_id uuid NOT NULL,
    failures integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    last_sent_at timestamp with time zone
);


ALTER TABLE public.oxsteed_credit_card_security_limits OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_card_security_operations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_card_security_operations (
    customer_id uuid NOT NULL,
    request_key character varying(160) NOT NULL,
    card_id uuid NOT NULL,
    action text NOT NULL,
    payload_hash character(64) NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.oxsteed_credit_card_security_operations OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_cards; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_cards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    account_id bigint NOT NULL,
    card_type character varying(16) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    fulfillment_status character varying(20) DEFAULT 'not_applicable'::character varying NOT NULL,
    credential_hash character(64),
    credential_last4 character varying(8),
    activation_code_hash character(64),
    activation_code_expires_at timestamp with time zone,
    pin_hash text,
    pin_salt character varying(32),
    failed_pin_attempts integer DEFAULT 0 NOT NULL,
    pin_locked_until timestamp with time zone,
    nickname character varying(80),
    shipping_address jsonb,
    replaces_card_id uuid,
    idempotency_key character varying(160),
    issued_by uuid,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    activated_at timestamp with time zone,
    frozen_at timestamp with time zone,
    revoked_at timestamp with time zone,
    last_used_at timestamp with time zone,
    expires_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    freeze_origin text,
    found_at timestamp with time zone,
    status_reason text,
    credential_encrypted text,
    security_code_hash text,
    security_code_salt character varying(32),
    daily_limit_cents bigint,
    merchant_type_limits jsonb,
    CONSTRAINT oxsteed_credit_cards_card_type_check CHECK (((card_type)::text = ANY ((ARRAY['virtual'::character varying, 'physical'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_cards_check CHECK (((credential_hash IS NULL) = (credential_last4 IS NULL))),
    CONSTRAINT oxsteed_credit_cards_check1 CHECK (((pin_hash IS NULL) = (pin_salt IS NULL))),
    CONSTRAINT oxsteed_credit_cards_daily_limit_positive CHECK (((daily_limit_cents IS NULL) OR (daily_limit_cents > 0))),
    CONSTRAINT oxsteed_credit_cards_failed_pin_attempts_check CHECK ((failed_pin_attempts >= 0)),
    CONSTRAINT oxsteed_credit_cards_freeze_origin_check CHECK ((freeze_origin = ANY (ARRAY['customer'::text, 'admin'::text, 'system'::text]))),
    CONSTRAINT oxsteed_credit_cards_fulfillment_status_check CHECK (((fulfillment_status)::text = ANY ((ARRAY['not_applicable'::character varying, 'pending'::character varying, 'printed'::character varying, 'shipped'::character varying, 'delivered'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_cards_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'active'::character varying, 'frozen'::character varying, 'lost'::character varying, 'stolen'::character varying, 'revoked'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_cards OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_cash_out_dispenses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_cash_out_dispenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transaction_id uuid NOT NULL,
    kiosk_device_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    amount_cents integer NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    dispensed_cents integer DEFAULT 0 NOT NULL,
    reversal_transaction_id uuid,
    confirmed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_cash_out_dispenses_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_cash_out_dispenses_dispensed_cents_check CHECK ((dispensed_cents >= 0)),
    CONSTRAINT oxsteed_credit_cash_out_dispenses_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'dispensed'::character varying, 'failed'::character varying, 'partial'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_cash_out_dispenses OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_compliance_cases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_compliance_cases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    case_type character varying(40) NOT NULL,
    subject_type character varying(20) NOT NULL,
    subject_id text NOT NULL,
    severity character varying(20) DEFAULT 'medium'::character varying NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    sla_due_at timestamp with time zone NOT NULL,
    assigned_to uuid,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    resolution_note text,
    dedupe_key character varying(200) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_compliance_cases_case_type_check CHECK (((case_type)::text = ANY ((ARRAY['structuring'::character varying, 'velocity_spike'::character varying, 'rapid_fund_out'::character varying, 'new_destination_payout'::character varying, 'sanctions_hit'::character varying, 'manual'::character varying, 'payout_destination_review'::character varying, 'cashout_review'::character varying, 'helper_balance_anomaly'::character varying, 'cross_border_pattern'::character varying, 'device_linkage'::character varying, 'shared_destination'::character varying, 'large_payout'::character varying, 'kyc_reverification'::character varying, 'safeguarding_shortfall'::character varying, 'sar_candidate'::character varying, 'dispute_pattern'::character varying, 'access_review_revocation'::character varying, 'audit_anchor_mismatch'::character varying, 'dispute_deadline'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_compliance_cases_severity_check CHECK (((severity)::text = ANY ((ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying, 'critical'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_compliance_cases_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'investigating'::character varying, 'resolved'::character varying, 'escalated'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_compliance_cases_subject_type_check CHECK (((subject_type)::text = ANY ((ARRAY['customer'::character varying, 'partner'::character varying, 'platform'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_compliance_cases OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_currency_conversions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_currency_conversions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    quote_id bigint NOT NULL,
    source_currency_code character(3) NOT NULL,
    target_currency_code character(3) NOT NULL,
    source_amount_minor_units bigint NOT NULL,
    target_amount_minor_units bigint NOT NULL,
    fee_amount_minor_units bigint DEFAULT 0 NOT NULL,
    debit_transaction_id uuid NOT NULL,
    fee_transaction_id uuid,
    credit_transaction_id uuid NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    status character varying(20) DEFAULT 'posted'::character varying NOT NULL,
    actor_user_id uuid NOT NULL,
    correlation_id character varying(160),
    request_ip inet,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_currency_convers_source_amount_minor_units_check CHECK ((source_amount_minor_units > 0)),
    CONSTRAINT oxsteed_credit_currency_convers_target_amount_minor_units_check CHECK ((target_amount_minor_units > 0)),
    CONSTRAINT oxsteed_credit_currency_conversion_fee_amount_minor_units_check CHECK ((fee_amount_minor_units >= 0)),
    CONSTRAINT oxsteed_credit_currency_conversions_check CHECK ((source_currency_code <> target_currency_code)),
    CONSTRAINT oxsteed_credit_currency_conversions_check1 CHECK ((debit_transaction_id <> credit_transaction_id)),
    CONSTRAINT oxsteed_credit_currency_conversions_check2 CHECK (((fee_transaction_id IS NULL) OR ((fee_transaction_id <> debit_transaction_id) AND (fee_transaction_id <> credit_transaction_id)))),
    CONSTRAINT oxsteed_credit_currency_conversions_source_currency_code_check CHECK ((source_currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_currency_conversions_status_check CHECK (((status)::text = 'posted'::text)),
    CONSTRAINT oxsteed_credit_currency_conversions_target_currency_code_check CHECK ((target_currency_code ~ '^[A-Z]{3}$'::text))
);


ALTER TABLE public.oxsteed_credit_currency_conversions OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_currency_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_currency_quotes (
    id bigint NOT NULL,
    source_currency_code character(3) NOT NULL,
    target_currency_code character(3) NOT NULL,
    source_amount_minor_units bigint NOT NULL,
    target_amount_minor_units bigint NOT NULL,
    fee_amount_minor_units bigint DEFAULT 0 NOT NULL,
    rate_numerator numeric(38,0) NOT NULL,
    rate_denominator numeric(38,0) NOT NULL,
    rounding_mode character varying(20) DEFAULT 'half_up'::character varying NOT NULL,
    provider character varying(80) NOT NULL,
    provider_quote_reference character varying(160) NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_by uuid,
    reason text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    customer_id uuid,
    CONSTRAINT oxsteed_credit_currency_quotes_check CHECK ((source_currency_code <> target_currency_code)),
    CONSTRAINT oxsteed_credit_currency_quotes_check1 CHECK ((expires_at > created_at)),
    CONSTRAINT oxsteed_credit_currency_quotes_fee_amount_minor_units_check CHECK ((fee_amount_minor_units >= 0)),
    CONSTRAINT oxsteed_credit_currency_quotes_provider_check CHECK (((provider)::text <> ''::text)),
    CONSTRAINT oxsteed_credit_currency_quotes_provider_quote_reference_check CHECK (((provider_quote_reference)::text <> ''::text)),
    CONSTRAINT oxsteed_credit_currency_quotes_rate_denominator_check CHECK ((rate_denominator > (0)::numeric)),
    CONSTRAINT oxsteed_credit_currency_quotes_rate_numerator_check CHECK ((rate_numerator > (0)::numeric)),
    CONSTRAINT oxsteed_credit_currency_quotes_reason_check CHECK ((reason <> ''::text)),
    CONSTRAINT oxsteed_credit_currency_quotes_rounding_mode_check CHECK (((rounding_mode)::text = 'half_up'::text)),
    CONSTRAINT oxsteed_credit_currency_quotes_source_amount_minor_units_check CHECK ((source_amount_minor_units > 0)),
    CONSTRAINT oxsteed_credit_currency_quotes_source_currency_code_check CHECK ((source_currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_currency_quotes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'consumed'::character varying, 'expired'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_currency_quotes_target_amount_minor_units_check CHECK ((target_amount_minor_units > 0)),
    CONSTRAINT oxsteed_credit_currency_quotes_target_currency_code_check CHECK ((target_currency_code ~ '^[A-Z]{3}$'::text))
);


ALTER TABLE public.oxsteed_credit_currency_quotes OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_currency_quotes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_credit_currency_quotes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_credit_currency_quotes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_currency_quotes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_credit_currency_quotes_id_seq OWNED BY public.oxsteed_credit_currency_quotes.id;


--
-- Name: oxsteed_credit_customer_entitlements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_customer_entitlements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    agreement_id uuid NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    max_transaction_cents bigint,
    daily_limit_cents bigint,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    reason text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_customer_entitlement_max_transaction_cents_check CHECK (((max_transaction_cents IS NULL) OR (max_transaction_cents > 0))),
    CONSTRAINT oxsteed_credit_customer_entitlements_check CHECK (((ends_at IS NULL) OR (starts_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT oxsteed_credit_customer_entitlements_daily_limit_cents_check CHECK (((daily_limit_cents IS NULL) OR (daily_limit_cents > 0))),
    CONSTRAINT oxsteed_credit_customer_entitlements_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying, 'revoked'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_customer_entitlements OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_direction_freezes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_direction_freezes (
    id bigint NOT NULL,
    direction text NOT NULL,
    reason text NOT NULL,
    frozen_by uuid,
    frozen_at timestamp with time zone DEFAULT now() NOT NULL,
    cleared_by uuid,
    cleared_at timestamp with time zone,
    clear_reason text,
    CONSTRAINT oxsteed_credit_direction_freezes_direction_check CHECK ((direction = ANY (ARRAY['money_in'::text, 'cash_out'::text]))),
    CONSTRAINT oxsteed_credit_direction_freezes_reason_check CHECK ((length(btrim(reason)) >= 3))
);


ALTER TABLE public.oxsteed_credit_direction_freezes OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_direction_freezes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_credit_direction_freezes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_credit_direction_freezes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_direction_freezes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_credit_direction_freezes_id_seq OWNED BY public.oxsteed_credit_direction_freezes.id;


--
-- Name: oxsteed_credit_dispute_evidence; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_dispute_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    submitted_by uuid NOT NULL,
    kind text NOT NULL,
    note text,
    storage_key text,
    original_filename text,
    content_type text,
    size_bytes bigint,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    encrypted_storage_key text,
    encrypted_payload_format text,
    encrypted_at timestamp with time zone,
    CONSTRAINT credit_dispute_evidence_encrypted_shadow_check CHECK ((((encrypted_storage_key IS NULL) AND (encrypted_payload_format IS NULL) AND (encrypted_at IS NULL)) OR ((kind = 'file'::text) AND (encrypted_storage_key IS NOT NULL) AND (NOT (encrypted_payload_format IS DISTINCT FROM 'credit-dispute-evidence-v2'::text)) AND (encrypted_at IS NOT NULL) AND (encrypted_storage_key ~ '^private/encrypted-credit-dispute-evidence/[a-f0-9]{64}\.enc$'::text)))),
    CONSTRAINT oxsteed_credit_dispute_evidence_file_needs_key CHECK (((kind <> 'file'::text) OR (storage_key IS NOT NULL))),
    CONSTRAINT oxsteed_credit_dispute_evidence_kind_check CHECK ((kind = ANY (ARRAY['file'::text, 'note'::text]))),
    CONSTRAINT oxsteed_credit_dispute_evidence_note_check CHECK (((note IS NULL) OR (char_length(note) <= 2000))),
    CONSTRAINT oxsteed_credit_dispute_evidence_note_needs_text CHECK (((kind <> 'note'::text) OR ((note IS NOT NULL) AND (char_length(note) > 0)))),
    CONSTRAINT oxsteed_credit_dispute_evidence_size_bytes_check CHECK (((size_bytes IS NULL) OR (size_bytes > 0)))
);


ALTER TABLE public.oxsteed_credit_dispute_evidence OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_dispute_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_dispute_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id uuid NOT NULL,
    author_id uuid NOT NULL,
    author_role text NOT NULL,
    message text NOT NULL,
    evidence_text text,
    evidence_file_url text,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_dispute_messages_evidence_text_check CHECK (((evidence_text IS NULL) OR (char_length(evidence_text) <= 2000))),
    CONSTRAINT oxsteed_credit_dispute_messages_key_check CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 160))),
    CONSTRAINT oxsteed_credit_dispute_messages_message_check CHECK (((char_length(message) >= 1) AND (char_length(message) <= 5000)))
);


ALTER TABLE public.oxsteed_credit_dispute_messages OWNER TO baseline_fixture_owner;

--
-- Name: TABLE oxsteed_credit_dispute_messages; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.oxsteed_credit_dispute_messages IS 'In-statement follow-up messages on credit disputes. Conversation only: never money movement, never dispute-state mutation.';


--
-- Name: oxsteed_credit_disputes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_disputes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transaction_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    partner_id bigint,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    reason_code character varying(60) NOT NULL,
    description text NOT NULL,
    resolution text,
    opened_by uuid,
    resolved_by uuid,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key character varying(160),
    actor_evidence_legacy boolean DEFAULT false NOT NULL,
    dispute_type character varying(40),
    sla_due_at timestamp with time zone,
    resolution_entries jsonb DEFAULT '{}'::jsonb NOT NULL,
    provisional_credit_cents bigint DEFAULT 0 NOT NULL,
    statement_document_id uuid,
    statement_revision integer,
    statement_entry_id character varying(120),
    statement_product character varying(20),
    statement_account_id bigint,
    statement_period_from date,
    statement_period_to date,
    notified_at timestamp with time zone,
    business_calendar character(2),
    extended_window boolean DEFAULT false NOT NULL,
    provisional_due_at timestamp with time zone,
    resolution_due_at timestamp with time zone,
    provisional_overdue_flagged_at timestamp with time zone,
    provisional_auto_issued_at timestamp with time zone,
    final_deadline_flagged_at timestamp with time zone,
    results_notice_sent_at timestamp with time zone,
    results_notice_result jsonb,
    provisional_reversal_notice_at timestamp with time zone,
    provisional_reversal_effective_at timestamp with time zone,
    provisional_reversed_at timestamp with time zone,
    provisional_reversal_flagged_at timestamp with time zone,
    CONSTRAINT oxsteed_credit_disputes_dispute_type_check CHECK (((dispute_type IS NULL) OR ((dispute_type)::text = ANY ((ARRAY['unauthorized_topup'::character varying, 'failed_payout'::character varying, 'duplicate_charge'::character varying, 'incorrect_amount'::character varying, 'chargeback'::character varying, 'unauthorized_transfer'::character varying, 'cashout_not_received'::character varying])::text[])))),
    CONSTRAINT oxsteed_credit_disputes_idempotency_key_nonblank CHECK (((idempotency_key IS NULL) OR (NULLIF(btrim((idempotency_key)::text), ''::text) IS NOT NULL))),
    CONSTRAINT oxsteed_credit_disputes_provisional_credit_cents_check CHECK ((provisional_credit_cents >= 0)),
    CONSTRAINT oxsteed_credit_disputes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'in_review'::character varying, 'resolved'::character varying, 'rejected'::character varying, 'resolved_customer'::character varying, 'resolved_merchant'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_disputes OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_entitlement_bulk_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_entitlement_bulk_requests (
    idempotency_key character varying(160) NOT NULL,
    request_hash character(64) NOT NULL,
    customer_id uuid NOT NULL,
    agreement_ids uuid[] NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    response_payload jsonb,
    CONSTRAINT oxsteed_credit_entitlement_bulk_request_key_nonblank CHECK ((NULLIF(btrim((idempotency_key)::text), ''::text) IS NOT NULL)),
    CONSTRAINT oxsteed_credit_entitlement_bulk_requests_agreement_ids_check CHECK ((cardinality(agreement_ids) > 0))
);


ALTER TABLE public.oxsteed_credit_entitlement_bulk_requests OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_entitlement_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_entitlement_requests (
    idempotency_key character varying(160) NOT NULL,
    request_hash character(64) NOT NULL,
    customer_id uuid NOT NULL,
    agreement_id uuid NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    response_payload jsonb,
    CONSTRAINT oxsteed_credit_entitlement_request_key_nonblank CHECK ((NULLIF(btrim((idempotency_key)::text), ''::text) IS NOT NULL))
);


ALTER TABLE public.oxsteed_credit_entitlement_requests OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_external_reconciliation_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_external_reconciliation_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    currency_code character(3) NOT NULL,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    scope character varying(32) DEFAULT 'period'::character varying NOT NULL,
    status character varying(20) DEFAULT 'running'::character varying NOT NULL,
    topups_checked integer DEFAULT 0 NOT NULL,
    topups_matched integer DEFAULT 0 NOT NULL,
    topups_missing_in_stripe integer DEFAULT 0 NOT NULL,
    topups_missing_in_ledger integer DEFAULT 0 NOT NULL,
    payouts_checked integer DEFAULT 0 NOT NULL,
    payouts_matched integer DEFAULT 0 NOT NULL,
    payouts_missing_in_stripe integer DEFAULT 0 NOT NULL,
    payouts_reversed_in_stripe integer DEFAULT 0 NOT NULL,
    partner_checks integer DEFAULT 0 NOT NULL,
    partner_mismatches integer DEFAULT 0 NOT NULL,
    material boolean DEFAULT false NOT NULL,
    freeze_engaged boolean DEFAULT false NOT NULL,
    error_message text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    completed_by uuid,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT oxsteed_credit_external_reconciliation_runs_check CHECK ((period_end > period_start)),
    CONSTRAINT oxsteed_credit_external_reconciliation_runs_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_external_reconciliation_runs_status_check CHECK (((status)::text = ANY ((ARRAY['running'::character varying, 'matched'::character varying, 'mismatch'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_external_reconciliation_runs OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_fee_schedule; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_fee_schedule (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    operation_type character varying(32) NOT NULL,
    currency_code character(3) NOT NULL,
    fixed_cents bigint DEFAULT 0 NOT NULL,
    percentage_bps integer DEFAULT 0 NOT NULL,
    min_fee_cents bigint DEFAULT 0 NOT NULL,
    max_fee_cents bigint,
    effective_from timestamp with time zone DEFAULT now() NOT NULL,
    effective_to timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_fee_schedule_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_fee_schedule_fixed_cents_check CHECK ((fixed_cents >= 0)),
    CONSTRAINT oxsteed_credit_fee_schedule_max_fee_cents_check CHECK (((max_fee_cents IS NULL) OR (max_fee_cents >= 0))),
    CONSTRAINT oxsteed_credit_fee_schedule_min_fee_cents_check CHECK ((min_fee_cents >= 0)),
    CONSTRAINT oxsteed_credit_fee_schedule_min_within_max CHECK (((max_fee_cents IS NULL) OR (min_fee_cents <= max_fee_cents))),
    CONSTRAINT oxsteed_credit_fee_schedule_operation_type_check CHECK (((operation_type)::text = ANY ((ARRAY['withdrawal'::character varying, 'transfer'::character varying, 'conversion'::character varying, 'top_up'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_fee_schedule_percentage_bps_check CHECK (((percentage_bps >= 0) AND (percentage_bps <= 10000)))
);


ALTER TABLE public.oxsteed_credit_fee_schedule OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_holds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_holds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    partner_id bigint NOT NULL,
    agreement_id uuid NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    purpose character varying(100),
    reference_type character varying(80),
    reference_id character varying(160),
    idempotency_key character varying(160) NOT NULL,
    correlation_id character varying(160),
    captured_transaction_id uuid,
    capture_idempotency_key character varying(160),
    created_by uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    captured_at timestamp with time zone,
    released_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    capture_actor_type character varying(20),
    captured_by uuid,
    capture_reason character varying(500),
    release_actor_type character varying(20),
    released_by uuid,
    release_reason character varying(500),
    terminal_evidence_legacy boolean DEFAULT false NOT NULL,
    actor_evidence_legacy boolean DEFAULT false NOT NULL,
    CONSTRAINT oxsteed_credit_holds_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_holds_capture_idempotency_key_nonblank CHECK (((capture_idempotency_key IS NULL) OR (NULLIF(btrim((capture_idempotency_key)::text), ''::text) IS NOT NULL))),
    CONSTRAINT oxsteed_credit_holds_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_holds_idempotency_key_nonblank CHECK ((NULLIF(btrim((idempotency_key)::text), ''::text) IS NOT NULL)),
    CONSTRAINT oxsteed_credit_holds_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'captured'::character varying, 'released'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_holds OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_identity_verifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_identity_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    requested_tier smallint NOT NULL,
    tier smallint DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    provider character varying(64) DEFAULT 'manual_review'::character varying NOT NULL,
    provider_reference character varying(255),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_reason text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    sla_due_at timestamp with time zone,
    appeal_status character varying(20),
    appeal_reason text,
    appealed_at timestamp with time zone,
    appeal_reviewed_by uuid,
    appeal_reviewed_at timestamp with time zone,
    appeal_review_reason text,
    appeal_sla_due_at timestamp with time zone,
    CONSTRAINT credit_identity_appeal_status_check CHECK (((appeal_status IS NULL) OR ((appeal_status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))),
    CONSTRAINT oxsteed_credit_identity_verifications_requested_tier_check CHECK ((requested_tier = ANY (ARRAY[1, 2]))),
    CONSTRAINT oxsteed_credit_identity_verifications_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'verified'::character varying, 'rejected'::character varying, 'expired'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_identity_verifications_tier_check CHECK ((tier = ANY (ARRAY[0, 1, 2])))
);


ALTER TABLE public.oxsteed_credit_identity_verifications OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_kiosk_shifts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_kiosk_shifts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    device_id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint,
    status character varying(16) DEFAULT 'open'::character varying NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    closeout jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    opening_cash_cents integer,
    opened_by_user_id uuid,
    closed_by_user_id uuid,
    CONSTRAINT oxsteed_credit_kiosk_shifts_check CHECK ((((status)::text = 'open'::text) OR (closed_at IS NOT NULL))),
    CONSTRAINT oxsteed_credit_kiosk_shifts_check1 CHECK ((((status)::text = 'closed'::text) OR (closed_at IS NULL))),
    CONSTRAINT oxsteed_credit_kiosk_shifts_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_kiosk_shifts OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_location_period_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_location_period_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    restaurant_id bigint NOT NULL,
    location_id bigint NOT NULL,
    currency_code character(3) NOT NULL,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    reviewed_by_type character varying(16) NOT NULL,
    reviewed_by_user_id uuid,
    reviewed_by_device_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_location_period_reviews_reviewer_shape CHECK (((((reviewed_by_type)::text = 'cashier'::text) AND (reviewed_by_device_id IS NOT NULL)) OR (((reviewed_by_type)::text = 'participant'::text) AND (reviewed_by_user_id IS NOT NULL) AND (reviewed_by_device_id IS NULL)))),
    CONSTRAINT oxsteed_credit_location_period_reviews_check CHECK ((period_end > period_start)),
    CONSTRAINT oxsteed_credit_location_period_reviews_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_location_period_reviews_reviewed_by_type_check CHECK (((reviewed_by_type)::text = ANY ((ARRAY['cashier'::character varying, 'participant'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_location_period_reviews OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_lot_reclassifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_lot_reclassifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lot_id uuid NOT NULL,
    from_source character varying(32) NOT NULL,
    to_source character varying(32) NOT NULL,
    actor_user_id uuid,
    reason text NOT NULL,
    evidence_ref character varying(160),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_lot_reclassifications_check CHECK (((from_source)::text <> (to_source)::text)),
    CONSTRAINT oxsteed_credit_lot_reclassifications_check1 CHECK ((((to_source)::text <> 'purchased'::text) OR (evidence_ref IS NOT NULL)))
);


ALTER TABLE public.oxsteed_credit_lot_reclassifications OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_member_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_member_codes (
    customer_id uuid NOT NULL,
    member_code character varying(8) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.oxsteed_credit_member_codes OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_notification_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_notification_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transaction_id uuid,
    user_id uuid NOT NULL,
    event_type character varying(60) DEFAULT 'transaction_posted'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_at timestamp with time zone,
    sent_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    hold_id uuid,
    card_audit_event_id bigint,
    lease_token text,
    CONSTRAINT oxsteed_credit_notification_outbox_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT oxsteed_credit_notification_outbox_source_check CHECK ((num_nonnulls(transaction_id, hold_id, card_audit_event_id) = 1)),
    CONSTRAINT oxsteed_credit_notification_outbox_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sending'::character varying, 'sent'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_notification_outbox OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_partner_agreements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_partner_agreements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    partner_id bigint NOT NULL,
    version integer NOT NULL,
    status character varying(24) DEFAULT 'draft'::character varying NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    customer_terms text,
    allowed_order_types text[] DEFAULT ARRAY['pickup'::text, 'delivery'::text, 'dine_in'::text] NOT NULL,
    allowed_categories text[] DEFAULT ARRAY[]::text[] NOT NULL,
    allowed_menu_item_ids bigint[],
    geography jsonb DEFAULT '{}'::jsonb NOT NULL,
    max_transaction_cents bigint,
    daily_customer_limit_cents bigint,
    lifetime_customer_limit_cents bigint,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    approved_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    creation_idempotency_key character varying(160),
    creation_request_hash character(64),
    requires_customer_entitlement boolean DEFAULT false NOT NULL,
    allowed_surfaces text[] DEFAULT ARRAY[]::text[] NOT NULL,
    CONSTRAINT oxsteed_credit_agreements_creation_key_nonblank CHECK (((creation_idempotency_key IS NULL) OR (NULLIF(btrim((creation_idempotency_key)::text), ''::text) IS NOT NULL))),
    CONSTRAINT oxsteed_credit_partner_agree_lifetime_customer_limit_cent_check CHECK (((lifetime_customer_limit_cents IS NULL) OR (lifetime_customer_limit_cents > 0))),
    CONSTRAINT oxsteed_credit_partner_agreeme_daily_customer_limit_cents_check CHECK (((daily_customer_limit_cents IS NULL) OR (daily_customer_limit_cents > 0))),
    CONSTRAINT oxsteed_credit_partner_agreements_check CHECK (((ends_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT oxsteed_credit_partner_agreements_max_transaction_cents_check CHECK (((max_transaction_cents IS NULL) OR (max_transaction_cents > 0))),
    CONSTRAINT oxsteed_credit_partner_agreements_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'pending_approval'::character varying, 'active'::character varying, 'suspended'::character varying, 'expired'::character varying, 'terminated'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_partner_agreements_version_check CHECK ((version > 0))
);


ALTER TABLE public.oxsteed_credit_partner_agreements OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_partner_funding_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_partner_funding_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    partner_ledger_id bigint NOT NULL,
    partner_id bigint NOT NULL,
    reserve_account_id bigint NOT NULL,
    transaction_id uuid NOT NULL,
    direction character varying(20) NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) NOT NULL,
    external_reference character varying(160) NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    reason text NOT NULL,
    actor_user_id uuid,
    correlation_id character varying(160),
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_partner_funding_records_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_partner_funding_records_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_partner_funding_records_direction_check CHECK (((direction)::text = ANY ((ARRAY['fund'::character varying, 'release'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_partner_funding_records_external_reference_check CHECK (((external_reference)::text <> ''::text)),
    CONSTRAINT oxsteed_credit_partner_funding_records_reason_check CHECK ((reason <> ''::text))
);


ALTER TABLE public.oxsteed_credit_partner_funding_records OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_partner_ledgers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_partner_ledgers (
    id bigint NOT NULL,
    partner_id bigint NOT NULL,
    ledger_code character varying(100) NOT NULL,
    currency_code character(3) NOT NULL,
    payable_account_id bigint NOT NULL,
    reserve_account_id bigint NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_partner_ledgers_check CHECK ((payable_account_id <> reserve_account_id)),
    CONSTRAINT oxsteed_credit_partner_ledgers_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_partner_ledgers_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_partner_ledgers OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_partner_ledgers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_credit_partner_ledgers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_credit_partner_ledgers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_partner_ledgers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_credit_partner_ledgers_id_seq OWNED BY public.oxsteed_credit_partner_ledgers.id;


--
-- Name: oxsteed_credit_partners; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_partners (
    id bigint NOT NULL,
    restaurant_id bigint,
    business_id bigint,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    settlement_currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    settlement_terms jsonb DEFAULT '{}'::jsonb NOT NULL,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    auto_provisioned boolean DEFAULT false NOT NULL,
    CONSTRAINT oxsteed_credit_partners_settlement_currency_code_check CHECK ((settlement_currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_partners_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'active'::character varying, 'suspended'::character varying, 'terminated'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_partners OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN oxsteed_credit_partners.auto_provisioned; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.oxsteed_credit_partners.auto_provisioned IS 'TRUE only for rows created by dual-posting auto-provision (ensureRestaurantPartner); the sole input to the migration 488 creator-guard carve-out.';


--
-- Name: oxsteed_credit_partners_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_credit_partners_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_credit_partners_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_partners_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_credit_partners_id_seq OWNED BY public.oxsteed_credit_partners.id;


--
-- Name: oxsteed_credit_pending_actions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_pending_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action_type character varying(60) NOT NULL,
    payload jsonb NOT NULL,
    requested_by uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    expires_at timestamp with time zone NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    execution_refs jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT oxsteed_credit_pending_actions_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_pending_actions OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_rail_freezes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_rail_freezes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reason text NOT NULL,
    incident_ref text,
    frozen_by uuid,
    frozen_at timestamp with time zone DEFAULT now() NOT NULL,
    cleared_at timestamp with time zone,
    cleared_by uuid,
    clear_reason text
);


ALTER TABLE public.oxsteed_credit_rail_freezes OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_reconciliation_annotations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_reconciliation_annotations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    exception_id uuid NOT NULL,
    author_type character varying(16) NOT NULL,
    author_user_id uuid,
    author_device_id bigint,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_recon_annotations_author_shape CHECK (((((author_type)::text = 'cashier'::text) AND (author_device_id IS NOT NULL)) OR (((author_type)::text = 'participant'::text) AND (author_user_id IS NOT NULL) AND (author_device_id IS NULL)))),
    CONSTRAINT oxsteed_credit_reconciliation_annotations_author_type_check CHECK (((author_type)::text = ANY ((ARRAY['cashier'::character varying, 'participant'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_reconciliation_annotations_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 2000)))
);


ALTER TABLE public.oxsteed_credit_reconciliation_annotations OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_reconciliation_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_reconciliation_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    currency_code character(3) NOT NULL,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    status character varying(20) DEFAULT 'running'::character varying NOT NULL,
    account_balance_cents bigint DEFAULT 0 NOT NULL,
    journal_balance_cents bigint DEFAULT 0 NOT NULL,
    difference_cents bigint DEFAULT 0 NOT NULL,
    account_count integer DEFAULT 0 NOT NULL,
    entry_count integer DEFAULT 0 NOT NULL,
    error_message text,
    completed_by uuid,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT oxsteed_credit_reconciliation_runs_check CHECK ((period_end > period_start)),
    CONSTRAINT oxsteed_credit_reconciliation_runs_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_reconciliation_runs_status_check CHECK (((status)::text = ANY ((ARRAY['running'::character varying, 'balanced'::character varying, 'difference'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_reconciliation_runs OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_reservations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_reservations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id bigint NOT NULL,
    reservation_type character varying(40) NOT NULL,
    reference_type character varying(60) NOT NULL,
    reference_id text NOT NULL,
    amount_cents bigint NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    released_at timestamp with time zone,
    released_reason text,
    CONSTRAINT oxsteed_credit_reservations_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_reservations_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'released'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_reservations OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_reserve_funding_requirements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_reserve_funding_requirements (
    id bigint NOT NULL,
    partner_id bigint NOT NULL,
    currency_code character(3) NOT NULL,
    required_cents bigint NOT NULL,
    reason character varying(80) NOT NULL,
    status character varying(16) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_reserve_funding_requirement_required_cents_check CHECK ((required_cents >= 0)),
    CONSTRAINT oxsteed_credit_reserve_funding_requirements_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_reserve_funding_requirements_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'fulfilled'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_reserve_funding_requirements OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_reserve_funding_requirements_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_credit_reserve_funding_requirements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_credit_reserve_funding_requirements_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_reserve_funding_requirements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_credit_reserve_funding_requirements_id_seq OWNED BY public.oxsteed_credit_reserve_funding_requirements.id;


--
-- Name: oxsteed_credit_reserve_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_reserve_policies (
    id bigint NOT NULL,
    partner_id bigint,
    currency_code character(3) NOT NULL,
    ratio_bps integer NOT NULL,
    floor_cents bigint NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_reserve_policies_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_reserve_policies_floor_cents_check CHECK ((floor_cents >= 0)),
    CONSTRAINT oxsteed_credit_reserve_policies_ratio_bps_check CHECK (((ratio_bps >= 0) AND (ratio_bps <= 10000)))
);


ALTER TABLE public.oxsteed_credit_reserve_policies OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_reserve_policies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_credit_reserve_policies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_credit_reserve_policies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_reserve_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_credit_reserve_policies_id_seq OWNED BY public.oxsteed_credit_reserve_policies.id;


--
-- Name: oxsteed_credit_restaurant_conversions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_restaurant_conversions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    restaurant_id bigint NOT NULL,
    direction character varying(24) NOT NULL,
    source_amount_cents bigint NOT NULL,
    converted_amount_cents bigint NOT NULL,
    fee_cents bigint DEFAULT 0 NOT NULL,
    currency_code character(3) NOT NULL,
    rate numeric(18,9) NOT NULL,
    status character varying(24) DEFAULT 'completed'::character varying NOT NULL,
    wallet_ledger_entry_id bigint,
    journal_transaction_id uuid,
    journal_fee_transaction_id uuid,
    idempotency_key character varying(160) NOT NULL,
    actor_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_restaurant_conversi_converted_amount_cents_check CHECK ((converted_amount_cents > 0)),
    CONSTRAINT oxsteed_credit_restaurant_conversions_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_restaurant_conversions_direction_check CHECK (((direction)::text = ANY ((ARRAY['to_restaurant'::character varying, 'from_restaurant'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_restaurant_conversions_fee_cents_check CHECK ((fee_cents >= 0)),
    CONSTRAINT oxsteed_credit_restaurant_conversions_rate_check CHECK (((rate > (0)::numeric) AND (rate <= (1)::numeric))),
    CONSTRAINT oxsteed_credit_restaurant_conversions_source_amount_cents_check CHECK ((source_amount_cents > 0)),
    CONSTRAINT oxsteed_credit_restaurant_conversions_status_check CHECK (((status)::text = ANY ((ARRAY['completed'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_restaurant_conversions OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_sanctions_screenings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_sanctions_screenings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subject_type character varying(20) NOT NULL,
    subject_id text NOT NULL,
    provider character varying(64) DEFAULT 'manual_review'::character varying NOT NULL,
    result character varying(20) NOT NULL,
    hit_context text,
    payload_hash character varying(128),
    screened_at timestamp with time zone DEFAULT now() NOT NULL,
    cleared_at timestamp with time zone,
    cleared_by uuid,
    clear_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sla_due_at timestamp with time zone,
    list_versions jsonb,
    trigger_reason character varying(40),
    screened_name text,
    top_score numeric(5,4),
    confirmed_at timestamp with time zone,
    confirmed_by uuid,
    CONSTRAINT oxsteed_credit_sanctions_screenings_result_check CHECK (((result)::text = ANY ((ARRAY['clear'::character varying, 'hit'::character varying, 'error'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_sanctions_screenings_subject_type_check CHECK (((subject_type)::text = ANY ((ARRAY['customer'::character varying, 'partner'::character varying, 'counterparty'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_sanctions_screenings OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_settlement_cycles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_settlement_cycles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cycle_type character varying(16) NOT NULL,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    cutoff_at timestamp with time zone NOT NULL,
    value_date date NOT NULL,
    settlement_date date NOT NULL,
    status character varying(16) DEFAULT 'scheduled'::character varying NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_settlement_cycles_cycle_type_check CHECK (((cycle_type)::text = ANY ((ARRAY['daily'::character varying, 'weekly'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_settlement_cycles_period_check CHECK ((period_end > period_start)),
    CONSTRAINT oxsteed_credit_settlement_cycles_status_check CHECK (((status)::text = ANY ((ARRAY['scheduled'::character varying, 'processing'::character varying, 'completed'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_settlement_cycles OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN oxsteed_credit_settlement_cycles.value_date; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.oxsteed_credit_settlement_cycles.value_date IS 'DATE of period_end: when the settled activity occurred.';


--
-- Name: COLUMN oxsteed_credit_settlement_cycles.settlement_date; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.oxsteed_credit_settlement_cycles.settlement_date IS 'Next business day on/after period_end: when the obligation is due to be paid.';


--
-- Name: oxsteed_credit_settlement_reversals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_settlement_reversals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    settlement_id uuid NOT NULL,
    transaction_id uuid NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    recovery_reference character varying(160) NOT NULL,
    reason text NOT NULL,
    actor_user_id uuid NOT NULL,
    correlation_id character varying(160),
    request_ip inet,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.oxsteed_credit_settlement_reversals OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_settlements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_settlements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    partner_id bigint NOT NULL,
    agreement_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    gross_cents bigint DEFAULT 0 NOT NULL,
    refund_cents bigint DEFAULT 0 NOT NULL,
    fee_cents bigint DEFAULT 0 NOT NULL,
    net_cents bigint DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    payment_reference character varying(160),
    idempotency_key character varying(160) NOT NULL,
    approved_by uuid,
    paid_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    creation_reason text,
    creation_request_hash character varying(64),
    stripe_transfer_id character varying(255),
    payout_status character varying(24) DEFAULT 'none'::character varying NOT NULL,
    payout_initiated_by uuid,
    payout_initiated_at timestamp with time zone,
    cycle_id uuid,
    value_date date,
    settlement_date date,
    payout_destination_account character varying(255),
    CONSTRAINT oxsteed_credit_settlements_check CHECK ((period_end > period_start)),
    CONSTRAINT oxsteed_credit_settlements_check1 CHECK (((net_cents = GREATEST((0)::bigint, ((gross_cents - refund_cents) - fee_cents))) OR ((status)::text = ANY ((ARRAY['pending'::character varying, 'voided'::character varying])::text[])))),
    CONSTRAINT oxsteed_credit_settlements_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_settlements_fee_cents_check CHECK ((fee_cents >= 0)),
    CONSTRAINT oxsteed_credit_settlements_gross_cents_check CHECK ((gross_cents >= 0)),
    CONSTRAINT oxsteed_credit_settlements_idempotency_key_nonblank CHECK ((NULLIF(btrim((idempotency_key)::text), ''::text) IS NOT NULL)),
    CONSTRAINT oxsteed_credit_settlements_net_cents_check CHECK ((net_cents >= 0)),
    CONSTRAINT oxsteed_credit_settlements_payout_status_check CHECK (((payout_status)::text = ANY ((ARRAY['none'::character varying, 'initiated'::character varying, 'paid'::character varying, 'failed'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_settlements_refund_cents_check CHECK ((refund_cents >= 0)),
    CONSTRAINT oxsteed_credit_settlements_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'paid'::character varying, 'reversed'::character varying, 'disputed'::character varying, 'voided'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_settlements OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN oxsteed_credit_settlements.cycle_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.oxsteed_credit_settlements.cycle_id IS 'Settlement cycle that created this snapshot; NULL for manually created settlements.';


--
-- Name: COLUMN oxsteed_credit_settlements.value_date; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.oxsteed_credit_settlements.value_date IS 'DATE of period_end: when the settled activity occurred (snapshot fact).';


--
-- Name: COLUMN oxsteed_credit_settlements.settlement_date; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.oxsteed_credit_settlements.settlement_date IS 'Next business day on/after period_end: when the obligation is due (snapshot fact).';


--
-- Name: oxsteed_credit_stepup_challenges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_stepup_challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_user_id uuid NOT NULL,
    action_type character varying(40) NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) NOT NULL,
    code_hash character varying(128),
    attempts smallint DEFAULT 0 NOT NULL,
    max_attempts smallint DEFAULT 5 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    method character varying(8) DEFAULT 'email'::character varying NOT NULL,
    subject_type character varying(64),
    subject_id character varying(128),
    CONSTRAINT oxsteed_credit_stepup_challenges_action_type_check CHECK (((action_type)::text = ANY ((ARRAY['topup'::character varying, 'restaurant_topup'::character varying, 'settlement_payout'::character varying, 'withdrawal'::character varying, 'instant_payout'::character varying, 'agent_job_cancel'::character varying, 'customer_transfer'::character varying, 'restaurant_conversion'::character varying, 'pending_action_approve'::character varying, 'pending_action_request'::character varying, 'agent_credit_adjustment_approve'::character varying, 'compliance_verification_decision'::character varying, 'compliance_sanction_decision'::character varying, 'compliance_case_transition'::character varying, 'credit_account_status_update'::character varying, 'credit_agreement_create'::character varying, 'credit_agreement_transition'::character varying, 'credit_entitlement_upsert'::character varying, 'restaurant_payout_approve'::character varying, 'manual_refund'::character varying, 'food_refund'::character varying, 'restaurant_topup_approve'::character varying, 'fee_config_update'::character varying, 'money_movement_approve'::character varying, 'settings_change_approve'::character varying, 'affiliate_payout_process'::character varying, 'credit_rail_unfreeze'::character varying, 'credit_card_issue'::character varying, 'helper_cashout'::character varying, 'account_letter'::character varying, 'support_resolution_approve'::character varying, 'subscription_cancel'::character varying, 'payment_dispute_decision'::character varying, 'restaurant_credit_hold_release'::character varying, 'restaurant_credit_wallet_status_update'::character varying, 'restaurant_credit_load_approve'::character varying, 'restaurant_credit_load_decline'::character varying, 'restaurant_credit_funding_verify'::character varying, 'restaurant_funding_instructions_update'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_stepup_challenges_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_stepup_challenges_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_stepup_challenges_method_check CHECK (((method)::text = ANY ((ARRAY['email'::character varying, 'totp'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_stepup_challenges OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_topups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_topups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    account_id bigint,
    amount_cents bigint NOT NULL,
    currency_code character(3) NOT NULL,
    status character varying(32) DEFAULT 'pending'::character varying NOT NULL,
    stripe_payment_intent_id character varying(255),
    idempotency_key character varying(160) NOT NULL,
    journal_transaction_id uuid,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    funded_by_user_id uuid,
    funded_by_business_id bigint,
    funding_reason text,
    retried_from_topup_id uuid,
    business_payment_method_id uuid,
    payment_method_type character varying(32),
    processing_at timestamp with time zone,
    failure_code character varying(64),
    saved_payment_method_id bigint,
    return_url character varying(2048),
    CONSTRAINT oxsteed_credit_topups_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_topups_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_topups_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'completed'::character varying, 'failed'::character varying, 'requires_attention'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_topups OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_transaction_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_transaction_entries (
    id bigint NOT NULL,
    transaction_id uuid NOT NULL,
    account_id bigint NOT NULL,
    entry_side character varying(8) NOT NULL,
    amount_cents bigint NOT NULL,
    balance_after_cents bigint NOT NULL,
    sequence bigint NOT NULL,
    previous_entry_hash text,
    entry_hash text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    hash_key_version character varying(64) DEFAULT 'v1'::character varying NOT NULL,
    CONSTRAINT oxsteed_credit_entry_hash_key_version_check CHECK (((hash_key_version)::text ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'::text)),
    CONSTRAINT oxsteed_credit_transaction_entries_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_transaction_entries_entry_side_check CHECK (((entry_side)::text = ANY ((ARRAY['debit'::character varying, 'credit'::character varying])::text[]))),
    CONSTRAINT oxsteed_credit_transaction_entries_sequence_check CHECK ((sequence > 0))
);


ALTER TABLE public.oxsteed_credit_transaction_entries OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_transaction_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_credit_transaction_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_credit_transaction_entries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_transaction_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_credit_transaction_entries_id_seq OWNED BY public.oxsteed_credit_transaction_entries.id;


--
-- Name: oxsteed_credit_transactions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transaction_type character varying(32) NOT NULL,
    status character varying(20) DEFAULT 'posted'::character varying NOT NULL,
    debit_account_id bigint NOT NULL,
    credit_account_id bigint NOT NULL,
    amount_cents bigint NOT NULL,
    currency_code character(3) NOT NULL,
    partner_id bigint,
    agreement_id uuid,
    idempotency_key character varying(160) NOT NULL,
    correlation_id character varying(160),
    reference_type character varying(80),
    reference_id character varying(160),
    description character varying(255),
    actor_type character varying(32) DEFAULT 'system'::character varying NOT NULL,
    actor_user_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    posted_at timestamp with time zone,
    reversed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    reason character varying(500) DEFAULT 'Legacy transaction: reason unavailable'::character varying,
    actor_owner_evidence_legacy boolean DEFAULT false NOT NULL,
    purchase_reference_evidence_legacy boolean DEFAULT false NOT NULL,
    restaurant_staff_evidence_legacy boolean DEFAULT false NOT NULL,
    purchase_reference_uniqueness_legacy boolean DEFAULT false NOT NULL,
    purchase_actor_evidence_legacy boolean DEFAULT false NOT NULL,
    CONSTRAINT oxsteed_credit_transactions_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_transactions_check CHECK ((debit_account_id <> credit_account_id)),
    CONSTRAINT oxsteed_credit_transactions_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_transactions_idempotency_key_nonblank CHECK ((NULLIF(btrim((idempotency_key)::text), ''::text) IS NOT NULL)),
    CONSTRAINT oxsteed_credit_transactions_status_posted_check CHECK (((status)::text = 'posted'::text)),
    CONSTRAINT oxsteed_credit_transactions_transaction_type_check CHECK (((transaction_type)::text = ANY ((ARRAY['load'::character varying, 'purchase'::character varying, 'refund'::character varying, 'transfer'::character varying, 'adjustment'::character varying, 'settlement'::character varying, 'media_creator_settlement'::character varying, 'settlement_reversal'::character varying, 'fee'::character varying, 'expiration'::character varying, 'chargeback'::character varying, 'funding'::character varying, 'reserve_release'::character varying, 'conversion_debit'::character varying, 'conversion_fee'::character varying, 'conversion_credit'::character varying, 'cash_out'::character varying, 'cash_out_reversal'::character varying, 'sub_bank_load'::character varying, 'sub_bank_redemption'::character varying, 'sub_bank_refund'::character varying, 'sub_bank_opening_balance'::character varying, 'withdrawal_fee'::character varying, 'transfer_fee'::character varying, 'sub_bank_conversion'::character varying, 'sub_bank_payout'::character varying, 'sub_bank_payout_reversal'::character varying, 'sub_bank_load_reversal'::character varying, 'escheatment'::character varying, 'escheat_reclaim'::character varying, 'escheat_remittance'::character varying, 'bonus_topup'::character varying, 'bonus_topup_reversal'::character varying, 'station_float_draw'::character varying, 'station_float_repay'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_transactions OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_withdrawals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_withdrawals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    account_id bigint,
    amount_cents bigint NOT NULL,
    fee_cents bigint DEFAULT 0 NOT NULL,
    net_cents bigint NOT NULL,
    currency_code character(3) NOT NULL,
    status character varying(32) DEFAULT 'requested'::character varying NOT NULL,
    stripe_transfer_id character varying(255),
    destination_account_ref character varying(255),
    idempotency_key character varying(160) NOT NULL,
    journal_transaction_id uuid,
    journal_fee_transaction_id uuid,
    journal_reversal_transaction_id uuid,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_reason character varying(500),
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_withdrawals_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT oxsteed_credit_withdrawals_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT oxsteed_credit_withdrawals_fee_cents_check CHECK ((fee_cents >= 0)),
    CONSTRAINT oxsteed_credit_withdrawals_fee_within_amount CHECK ((fee_cents < amount_cents)),
    CONSTRAINT oxsteed_credit_withdrawals_net_cents_check CHECK ((net_cents > 0)),
    CONSTRAINT oxsteed_credit_withdrawals_net_math CHECK ((net_cents = (amount_cents - fee_cents))),
    CONSTRAINT oxsteed_credit_withdrawals_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'approved'::character varying, 'processing'::character varying, 'paid'::character varying, 'failed'::character varying, 'rejected'::character varying, 'cancelled'::character varying, 'requires_attention'::character varying])::text[])))
);


ALTER TABLE public.oxsteed_credit_withdrawals OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_credit_worker_heartbeats; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_credit_worker_heartbeats (
    job_name text NOT NULL,
    last_run_at timestamp with time zone,
    last_success_at timestamp with time zone,
    last_error text,
    last_result jsonb DEFAULT '{}'::jsonb NOT NULL,
    run_count integer DEFAULT 0 NOT NULL,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_credit_worker_heartbeats_consecutive_failures_check CHECK ((consecutive_failures >= 0)),
    CONSTRAINT oxsteed_credit_worker_heartbeats_run_count_check CHECK ((run_count >= 0))
);


ALTER TABLE public.oxsteed_credit_worker_heartbeats OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_funding_instructions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.oxsteed_funding_instructions (
    id bigint NOT NULL,
    country_code character(2) NOT NULL,
    currency_code character(3) NOT NULL,
    instructions text NOT NULL,
    qr_url character varying(2000),
    reference_hint character varying(500),
    is_active boolean DEFAULT true NOT NULL,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oxsteed_funding_instructions_instructions_check CHECK ((char_length(instructions) > 0))
);


ALTER TABLE public.oxsteed_funding_instructions OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_funding_instructions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.oxsteed_funding_instructions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.oxsteed_funding_instructions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: oxsteed_funding_instructions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.oxsteed_funding_instructions_id_seq OWNED BY public.oxsteed_funding_instructions.id;


--
-- Name: page_visibility_audit; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.page_visibility_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action text NOT NULL,
    pattern text NOT NULL,
    scope text NOT NULL,
    reason text,
    note text,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT page_visibility_audit_action_check CHECK ((action = ANY (ARRAY['hide'::text, 'restore'::text])))
);


ALTER TABLE public.page_visibility_audit OWNER TO baseline_fixture_owner;

--
-- Name: page_visibility_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.page_visibility_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    pattern text NOT NULL,
    scope text NOT NULL,
    is_hidden boolean DEFAULT true NOT NULL,
    hidden_reason text,
    hidden_note text,
    hidden_by uuid,
    hidden_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT page_visibility_rules_scope_check CHECK ((scope = ANY (ARRAY['exact'::text, 'section'::text])))
);


ALTER TABLE public.page_visibility_rules OWNER TO baseline_fixture_owner;

--
-- Name: partner_category_map; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.partner_category_map (
    partner_id integer NOT NULL,
    category_path text NOT NULL,
    node_id integer NOT NULL,
    approved_by uuid
);


ALTER TABLE public.partner_category_map OWNER TO baseline_fixture_owner;

--
-- Name: partner_feed_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.partner_feed_runs (
    id bigint NOT NULL,
    feed_id integer NOT NULL,
    partner_id integer NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    status text DEFAULT 'running'::text NOT NULL,
    rows_seen integer DEFAULT 0 NOT NULL,
    rows_upserted integer DEFAULT 0 NOT NULL,
    rows_deactivated integer DEFAULT 0 NOT NULL,
    error text,
    rows_quarantined integer DEFAULT 0 NOT NULL,
    quarantine_report jsonb DEFAULT '[]'::jsonb NOT NULL,
    CONSTRAINT partner_feed_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'succeeded'::text, 'failed'::text])))
);


ALTER TABLE public.partner_feed_runs OWNER TO baseline_fixture_owner;

--
-- Name: partner_feed_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.partner_feed_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.partner_feed_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: partner_feed_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.partner_feed_runs_id_seq OWNED BY public.partner_feed_runs.id;


--
-- Name: partner_feeds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.partner_feeds (
    id integer NOT NULL,
    partner_id integer NOT NULL,
    url text NOT NULL,
    format text NOT NULL,
    field_mapping jsonb DEFAULT '{}'::jsonb NOT NULL,
    last_run_at timestamp with time zone,
    counts jsonb,
    schedule_hours integer DEFAULT 24 NOT NULL,
    last_error text,
    CONSTRAINT partner_feeds_format_check CHECK ((format = ANY (ARRAY['csv'::text, 'json'::text, 'xml'::text, 'google_merchant'::text]))),
    CONSTRAINT partner_feeds_schedule_hours_check CHECK (((schedule_hours >= 1) AND (schedule_hours <= 168)))
);


ALTER TABLE public.partner_feeds OWNER TO baseline_fixture_owner;

--
-- Name: partner_feeds_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.partner_feeds_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.partner_feeds_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: partner_feeds_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.partner_feeds_id_seq OWNED BY public.partner_feeds.id;


--
-- Name: password_reset_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.password_reset_attempts (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    ip_address character varying(45),
    attempted_at timestamp without time zone DEFAULT now(),
    success boolean
);


ALTER TABLE public.password_reset_attempts OWNER TO baseline_fixture_owner;

--
-- Name: password_reset_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.password_reset_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.password_reset_attempts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: password_reset_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.password_reset_attempts_id_seq OWNED BY public.password_reset_attempts.id;


--
-- Name: payment_country_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.payment_country_policies (
    country_code character(2) NOT NULL,
    default_currency character(3) NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    tax_review_cleared boolean DEFAULT false NOT NULL,
    tax_review_note text,
    stripe_rail_enabled boolean DEFAULT false NOT NULL,
    stripe_connect_supported boolean DEFAULT false NOT NULL,
    credit_rail_enabled boolean DEFAULT false NOT NULL,
    credit_payment_legal_cleared boolean DEFAULT true NOT NULL,
    offline_rail_enabled boolean DEFAULT false NOT NULL,
    local_methods_legal_cleared boolean DEFAULT false NOT NULL,
    local_payment_methods text[] DEFAULT '{}'::text[] NOT NULL,
    platform_hold_legal_cleared boolean DEFAULT false NOT NULL,
    card_auth_window_days smallint DEFAULT 7 NOT NULL,
    platform_fee_bps integer DEFAULT 1000 NOT NULL,
    platform_fee_min_minor bigint DEFAULT 0 NOT NULL,
    credit_fee_discount_bps integer DEFAULT 0 NOT NULL,
    tip_processing_bps integer DEFAULT 290 NOT NULL,
    tip_processing_fixed_minor bigint DEFAULT 30 NOT NULL,
    offline_first_job_cap_minor bigint,
    credit_fx_spread_bps integer DEFAULT 100 NOT NULL,
    cashout_partner character varying(40),
    cashout_hold_days smallint DEFAULT 7 NOT NULL,
    cashout_daily_cap_minor bigint,
    cashout_monthly_cap_minor bigint,
    sms_sender_id character varying(20),
    phone_calling_code character varying(5),
    privacy_regime character varying(20) DEFAULT 'default'::character varying NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_country_policies_card_auth_window_days_check CHECK (((card_auth_window_days >= 1) AND (card_auth_window_days <= 30))),
    CONSTRAINT payment_country_policies_cashout_daily_cap_minor_check CHECK (((cashout_daily_cap_minor IS NULL) OR (cashout_daily_cap_minor > 0))),
    CONSTRAINT payment_country_policies_cashout_hold_days_check CHECK (((cashout_hold_days >= 0) AND (cashout_hold_days <= 60))),
    CONSTRAINT payment_country_policies_cashout_monthly_cap_minor_check CHECK (((cashout_monthly_cap_minor IS NULL) OR (cashout_monthly_cap_minor > 0))),
    CONSTRAINT payment_country_policies_country_code_check CHECK ((country_code ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT payment_country_policies_credit_fee_discount_bps_check CHECK (((credit_fee_discount_bps >= 0) AND (credit_fee_discount_bps <= 5000))),
    CONSTRAINT payment_country_policies_credit_fx_spread_bps_check CHECK (((credit_fx_spread_bps >= 0) AND (credit_fx_spread_bps <= 100))),
    CONSTRAINT payment_country_policies_offline_first_job_cap_minor_check CHECK (((offline_first_job_cap_minor IS NULL) OR (offline_first_job_cap_minor > 0))),
    CONSTRAINT payment_country_policies_platform_fee_bps_check CHECK (((platform_fee_bps >= 0) AND (platform_fee_bps <= 5000))),
    CONSTRAINT payment_country_policies_platform_fee_min_minor_check CHECK ((platform_fee_min_minor >= 0)),
    CONSTRAINT payment_country_policies_privacy_regime_check CHECK (((privacy_regime)::text = ANY ((ARRAY['default'::character varying, 'gdpr'::character varying, 'uk_gdpr'::character varying])::text[]))),
    CONSTRAINT payment_country_policies_tip_processing_bps_check CHECK (((tip_processing_bps >= 0) AND (tip_processing_bps <= 1000))),
    CONSTRAINT payment_country_policies_tip_processing_fixed_minor_check CHECK ((tip_processing_fixed_minor >= 0)),
    CONSTRAINT payment_country_policy_tax_gate CHECK (((NOT enabled) OR tax_review_cleared))
);


ALTER TABLE public.payment_country_policies OWNER TO baseline_fixture_owner;

--
-- Name: payment_fx_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.payment_fx_quotes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    job_id uuid,
    bid_id uuid,
    purpose character varying(30) NOT NULL,
    source_currency character(3) NOT NULL,
    target_currency character(3) NOT NULL,
    source_amount_minor bigint NOT NULL,
    target_amount_minor bigint NOT NULL,
    rate_numerator text NOT NULL,
    rate_denominator text NOT NULL,
    spread_bps integer NOT NULL,
    provider character varying(80) NOT NULL,
    quoted_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_fx_quotes_purpose_check CHECK (((purpose)::text = ANY ((ARRAY['credit_payment'::character varying, 'tip'::character varying])::text[]))),
    CONSTRAINT payment_fx_quotes_source_amount_minor_check CHECK ((source_amount_minor > 0)),
    CONSTRAINT payment_fx_quotes_source_currency_check CHECK ((source_currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT payment_fx_quotes_spread_bps_check CHECK (((spread_bps >= 0) AND (spread_bps <= 100))),
    CONSTRAINT payment_fx_quotes_target_amount_minor_check CHECK ((target_amount_minor > 0)),
    CONSTRAINT payment_fx_quotes_target_currency_check CHECK ((target_currency ~ '^[A-Z]{3}$'::text))
);


ALTER TABLE public.payment_fx_quotes OWNER TO baseline_fixture_owner;

--
-- Name: payment_refund_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.payment_refund_attempts (
    id bigint NOT NULL,
    payment_id integer NOT NULL,
    amount_cents bigint NOT NULL,
    reason text,
    reverse_application_fee boolean DEFAULT false NOT NULL,
    idempotency_key character varying(255) NOT NULL,
    stripe_refund_id character varying(255),
    status character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    provider_payload jsonb,
    reconciliation_attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    last_error text,
    actor_user_id uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    settled_at timestamp with time zone,
    kind character varying(10) DEFAULT 'refund'::character varying NOT NULL,
    impersonated_by uuid,
    CONSTRAINT payment_refund_attempts_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT payment_refund_attempts_kind_check CHECK (((kind)::text = ANY ((ARRAY['refund'::character varying, 'void'::character varying])::text[]))),
    CONSTRAINT payment_refund_attempts_reconciliation_attempts_check CHECK ((reconciliation_attempts >= 0)),
    CONSTRAINT payment_refund_attempts_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'canceled'::character varying])::text[])))
);


ALTER TABLE public.payment_refund_attempts OWNER TO baseline_fixture_owner;

--
-- Name: payment_refund_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.payment_refund_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.payment_refund_attempts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: payment_refund_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.payment_refund_attempts_id_seq OWNED BY public.payment_refund_attempts.id;


--
-- Name: payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.payments (
    id integer NOT NULL,
    job_id uuid NOT NULL,
    payer_id uuid NOT NULL,
    payee_id uuid NOT NULL,
    stripe_payment_intent_id character varying(255),
    stripe_transfer_id character varying(255),
    stripe_charge_id character varying(255),
    amount numeric(10,2) NOT NULL,
    platform_fee numeric(10,2) DEFAULT 0 NOT NULL,
    platform_fee_percent numeric(5,2) DEFAULT 15.00,
    helper_payout numeric(10,2),
    currency character varying(3) DEFAULT 'usd'::character varying,
    status character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    escrow_status character varying(30) DEFAULT 'none'::character varying,
    authorized_at timestamp with time zone,
    captured_at timestamp with time zone,
    released_at timestamp with time zone,
    refunded_at timestamp with time zone,
    refund_amount numeric(10,2),
    refund_reason text,
    failure_reason text,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    payment_hold_status character varying(30),
    stripe_account_id character varying(255),
    stripe_refund_id character varying(255),
    refunded_amount numeric(10,2) DEFAULT 0 NOT NULL,
    stripe_dispute_id text,
    dispute_status text,
    capture_amount_cents integer,
    pending_increase_cents integer DEFAULT 0 NOT NULL,
    charge_model character varying(20) DEFAULT 'direct'::character varying NOT NULL,
    destination_account_id character varying(255),
    authorization_expires_at timestamp with time zone,
    fee_country character(2),
    CONSTRAINT payments_charge_model_check CHECK (((charge_model)::text = ANY ((ARRAY['direct'::character varying, 'destination'::character varying, 'platform_hold'::character varying])::text[]))),
    CONSTRAINT payments_refunded_amount_check CHECK (((refunded_amount >= (0)::numeric) AND (refunded_amount <= amount)))
);


ALTER TABLE public.payments OWNER TO baseline_fixture_owner;

--
-- Name: payments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.payments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.payments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: payments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.payments_id_seq OWNED BY public.payments.id;


--
-- Name: payout_method_display_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.payout_method_display_private (
    method_id uuid NOT NULL,
    bank_name_encrypted text NOT NULL,
    routing_number_last_four_encrypted text NOT NULL
);


ALTER TABLE public.payout_method_display_private OWNER TO baseline_fixture_owner;

--
-- Name: payout_methods; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.payout_methods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid NOT NULL,
    method_type character varying(50) NOT NULL,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    is_primary boolean DEFAULT false,
    account_holder_name character varying(255),
    bank_name character varying(255),
    account_last_four character varying(4),
    routing_number_last_four character varying(4),
    account_type character varying(50),
    paypal_email character varying(255),
    stripe_account_id character varying(255),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    verified_at timestamp with time zone,
    CONSTRAINT method_type_check CHECK (((method_type)::text = ANY ((ARRAY['bank_account'::character varying, 'paypal'::character varying, 'stripe_connect'::character varying])::text[])))
);


ALTER TABLE public.payout_methods OWNER TO baseline_fixture_owner;

--
-- Name: payout_reconciliation; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.payout_reconciliation (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    helper_id uuid NOT NULL,
    payout_id bigint,
    bank_amount_cents bigint NOT NULL,
    bank_date date NOT NULL,
    bank_reference character varying(255),
    reconciled boolean DEFAULT false,
    reconciled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.payout_reconciliation OWNER TO baseline_fixture_owner;

--
-- Name: payout_reconciliation_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.payout_reconciliation_private (
    reconciliation_id uuid NOT NULL,
    bank_reference_encrypted text NOT NULL,
    bank_amount_cents_encrypted text NOT NULL
);


ALTER TABLE public.payout_reconciliation_private OWNER TO baseline_fixture_owner;

--
-- Name: payout_transactions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.payout_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    payout_id bigint NOT NULL,
    transaction_status character varying(50) NOT NULL,
    external_transaction_id character varying(255),
    failure_reason text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    idempotency_key text,
    completed_at timestamp with time zone
);


ALTER TABLE public.payout_transactions OWNER TO baseline_fixture_owner;

--
-- Name: pending_registration_address_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pending_registration_address_private (
    registration_id uuid NOT NULL,
    address_line1_encrypted text NOT NULL,
    zip_code_encrypted text NOT NULL
);


ALTER TABLE public.pending_registration_address_private OWNER TO baseline_fixture_owner;

--
-- Name: pending_registration_successor_indexes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pending_registration_successor_indexes (
    registration_id uuid NOT NULL,
    generation_id text NOT NULL,
    email_blind_index text NOT NULL,
    phone_blind_index text,
    CONSTRAINT pending_registration_successor_indexes_email_blind_index_check CHECK ((email_blind_index ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT pending_registration_successor_indexes_generation_id_check CHECK (((generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'::text) AND (generation_id <> ALL (ARRAY['bi-legacy'::text, 'bi-legacy-unversioned'::text])))),
    CONSTRAINT pending_registration_successor_indexes_phone_blind_index_check CHECK (((phone_blind_index IS NULL) OR (phone_blind_index ~ '^[a-f0-9]{64}$'::text)))
);


ALTER TABLE public.pending_registration_successor_indexes OWNER TO baseline_fixture_owner;

--
-- Name: TABLE pending_registration_successor_indexes; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.pending_registration_successor_indexes IS 'Source-disabled derivative of physical pending-registration rows; no writer, resume selector or expiry policy changed.';


--
-- Name: pending_registrations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pending_registrations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token character varying(80) NOT NULL,
    email character varying(255) NOT NULL,
    password_hash character varying(255) NOT NULL,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    phone character varying(20) NOT NULL,
    zip_code character varying(20) NOT NULL,
    age_confirmed boolean DEFAULT false NOT NULL,
    terms_accepted_at timestamp with time zone,
    terms_version character varying(20),
    terms_acceptance_ip character varying(45),
    terms_acceptance_ua text,
    otp_code text,
    otp_expires_at timestamp with time zone,
    otp_attempts integer DEFAULT 0 NOT NULL,
    otp_locked_until timestamp with time zone,
    expires_at timestamp with time zone DEFAULT (now() + '00:30:00'::interval) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    role character varying(20) DEFAULT 'customer'::character varying NOT NULL,
    profile_headline character varying(280),
    bio text,
    service_categories text[],
    availability_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    service_radius integer DEFAULT 10,
    rate_preference character varying(20) DEFAULT 'per_job'::character varying,
    hourly_rate numeric(8,2),
    selected_tier character varying(20) DEFAULT 'free'::character varying,
    user_id uuid,
    account_created boolean DEFAULT false NOT NULL,
    referral_ref character varying(50),
    address_line1 character varying(255),
    city character varying(100),
    state character varying(100),
    country character varying(2) DEFAULT 'US'::character varying NOT NULL,
    updated_at timestamp with time zone DEFAULT now(),
    default_mode character varying(40),
    otp_last_sent_at timestamp with time zone,
    signup_device_fingerprint character varying(128),
    signup_intent character varying(40),
    signup_return_to character varying(500),
    investor_invitation_id uuid,
    referral_link_code character varying(32),
    email_blind_index text,
    phone_blind_index text,
    CONSTRAINT pending_registrations_default_mode_check CHECK (((default_mode IS NULL) OR ((default_mode)::text = ANY ((ARRAY['customer'::character varying, 'investor'::character varying, 'helper'::character varying, 'logistics'::character varying, 'business_owner'::character varying, 'restaurant_customer'::character varying, 'restaurant_owner'::character varying, 'restaurant_manager'::character varying, 'restaurant_staff'::character varying, 'restaurant_runner'::character varying, 'consultant'::character varying, 'tool_owner'::character varying, 'franchise_applicant'::character varying, 'life_only'::character varying])::text[])))),
    CONSTRAINT pending_registrations_email_blind_index_hex CHECK (((email_blind_index IS NULL) OR (email_blind_index ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT pending_registrations_phone_blind_index_hex CHECK (((phone_blind_index IS NULL) OR (phone_blind_index ~ '^[0-9a-f]{64}$'::text)))
);


ALTER TABLE public.pending_registrations OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN pending_registrations.token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.pending_registrations.token IS 'Stored bearer-token hash v1.<sha256> (D-2640); plaintext shown once at issuance, legacy plaintext dual-read until swept.';


--
-- Name: COLUMN pending_registrations.email_blind_index; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.pending_registrations.email_blind_index IS 'HMAC blind index (contact-email purpose) for resume/dedupe lookup without reading plaintext email (D-2642).';


--
-- Name: COLUMN pending_registrations.phone_blind_index; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.pending_registrations.phone_blind_index IS 'HMAC blind index (contact-phone purpose) for lookup without reading plaintext phone (D-2642).';


--
-- Name: planned_need_cost_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.planned_need_cost_history (
    id integer NOT NULL,
    planned_need_id integer NOT NULL,
    user_id uuid NOT NULL,
    actual_cost numeric(10,2) NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.planned_need_cost_history OWNER TO baseline_fixture_owner;

--
-- Name: planned_need_cost_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.planned_need_cost_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.planned_need_cost_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: planned_need_cost_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.planned_need_cost_history_id_seq OWNED BY public.planned_need_cost_history.id;


--
-- Name: planned_need_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.planned_need_templates (
    id integer NOT NULL,
    name character varying(100) NOT NULL,
    category character varying(50) DEFAULT 'other'::character varying NOT NULL,
    default_title character varying(200) NOT NULL,
    default_description text,
    default_estimated_cost numeric(10,2),
    default_recurrence_type character varying(20) DEFAULT 'none'::character varying,
    default_recurrence_interval_days integer,
    default_lead_time_days smallint DEFAULT 7,
    icon character varying(50),
    sort_order integer DEFAULT 0,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.planned_need_templates OWNER TO baseline_fixture_owner;

--
-- Name: planned_need_templates_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.planned_need_templates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.planned_need_templates_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: planned_need_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.planned_need_templates_id_seq OWNED BY public.planned_need_templates.id;


--
-- Name: planned_needs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.planned_needs (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    title character varying(200) NOT NULL,
    description text,
    category character varying(50) DEFAULT 'other'::character varying NOT NULL,
    status character varying(30) DEFAULT 'planned'::character varying NOT NULL,
    due_date date NOT NULL,
    estimated_cost numeric(10,2),
    actual_cost numeric(10,2),
    lead_time_days smallint DEFAULT 7 NOT NULL,
    recurrence_type character varying(20) DEFAULT 'none'::character varying NOT NULL,
    recurrence_interval_days integer,
    published_job_id uuid,
    parent_need_id integer,
    reserved_amount numeric(10,2) DEFAULT 0 NOT NULL,
    notes text,
    cancelled_at timestamp with time zone,
    completed_at timestamp with time zone,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    preferred_helper_id uuid,
    preferred_helper_status character varying(20) DEFAULT NULL::character varying,
    helper_notified_at timestamp with time zone,
    vehicle_id bigint,
    home_id bigint,
    is_paused boolean DEFAULT false NOT NULL
);


ALTER TABLE public.planned_needs OWNER TO baseline_fixture_owner;

--
-- Name: planned_needs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.planned_needs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.planned_needs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: planned_needs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.planned_needs_id_seq OWNED BY public.planned_needs.id;


--
-- Name: plans; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.plans (
    id integer NOT NULL,
    slug character varying(50) NOT NULL,
    name character varying(100) NOT NULL,
    description text,
    amount_cents integer DEFAULT 0 NOT NULL,
    currency character(3) DEFAULT 'usd'::bpchar NOT NULL,
    "interval" character varying(20) DEFAULT 'month'::character varying NOT NULL,
    stripe_price_id character varying(255),
    stripe_product_id character varying(255),
    tier character varying(50),
    active boolean DEFAULT true NOT NULL,
    features jsonb DEFAULT '[]'::jsonb NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.plans OWNER TO baseline_fixture_owner;

--
-- Name: plans_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.plans_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.plans_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: plans_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.plans_id_seq OWNED BY public.plans.id;


--
-- Name: platform_config; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_config (
    id integer NOT NULL,
    key character varying(100) NOT NULL,
    value text NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.platform_config OWNER TO baseline_fixture_owner;

--
-- Name: platform_config_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.platform_config_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.platform_config_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: platform_config_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.platform_config_id_seq OWNED BY public.platform_config.id;


--
-- Name: platform_country_exceptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_country_exceptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    email text,
    feature_key text NOT NULL,
    reason text NOT NULL,
    source text DEFAULT 'admin'::text NOT NULL,
    source_id uuid,
    expires_at timestamp with time zone,
    status text DEFAULT 'pending'::text NOT NULL,
    requires_second_approval boolean DEFAULT false NOT NULL,
    requested_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    decision_note text,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    revoke_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_country_exceptions_maker_checker CHECK (((approved_by IS NULL) OR (requires_second_approval = false) OR (approved_by <> requested_by))),
    CONSTRAINT platform_country_exceptions_reason_check CHECK ((length(btrim(reason)) >= 3)),
    CONSTRAINT platform_country_exceptions_source_check CHECK ((source = ANY (ARRAY['invite'::text, 'grant'::text, 'admin'::text]))),
    CONSTRAINT platform_country_exceptions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'rejected'::text, 'revoked'::text]))),
    CONSTRAINT platform_country_exceptions_subject CHECK (((user_id IS NOT NULL) OR (email IS NOT NULL)))
);


ALTER TABLE public.platform_country_exceptions OWNER TO baseline_fixture_owner;

--
-- Name: platform_feature_countries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_feature_countries (
    feature_key text NOT NULL,
    countries text[] DEFAULT '{}'::text[] NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_feature_countries_codes CHECK ((array_to_string(countries, ','::text) ~ '^([A-Z]{2}(,[A-Z]{2})*)?$'::text))
);


ALTER TABLE public.platform_feature_countries OWNER TO baseline_fixture_owner;

--
-- Name: platform_feature_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_feature_grants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    feature_key text NOT NULL,
    user_id uuid NOT NULL,
    source text NOT NULL,
    source_id uuid,
    granted_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    expires_at timestamp with time zone,
    CONSTRAINT platform_feature_grants_source_check CHECK ((source = ANY (ARRAY['invite'::text, 'request'::text, 'admin'::text, 'sector_invite'::text, 'pilot'::text, 'bundle'::text])))
);


ALTER TABLE public.platform_feature_grants OWNER TO baseline_fixture_owner;

--
-- Name: platform_feature_invite_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_feature_invite_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    feature_key text NOT NULL,
    user_id uuid NOT NULL,
    note text,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    first_approved_by uuid,
    first_approved_at timestamp with time zone,
    second_approved_by uuid,
    second_approved_at timestamp with time zone,
    identity_block_reason text,
    CONSTRAINT platform_feature_invite_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'pending_second_approval'::text, 'awaiting_identity'::text, 'approved'::text, 'denied'::text])))
);


ALTER TABLE public.platform_feature_invite_requests OWNER TO baseline_fixture_owner;

--
-- Name: platform_feature_invites; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_feature_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    feature_key text NOT NULL,
    email text,
    user_id uuid,
    code_hash text NOT NULL,
    status text DEFAULT 'sent'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    redeemed_by uuid,
    redeemed_at timestamp with time zone,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    request_id uuid,
    CONSTRAINT platform_feature_invites_email_normalized CHECK (((email IS NULL) OR (email = lower(TRIM(BOTH FROM email))))),
    CONSTRAINT platform_feature_invites_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'redeemed'::text, 'revoked'::text, 'locked'::text]))),
    CONSTRAINT platform_feature_invites_target_check CHECK (((email IS NOT NULL) OR (user_id IS NOT NULL)))
);


ALTER TABLE public.platform_feature_invites OWNER TO baseline_fixture_owner;

--
-- Name: platform_feature_legal_hold_clears; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_feature_legal_hold_clears (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    feature_key text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending_second_approval'::text NOT NULL,
    requested_by uuid,
    first_approved_by uuid,
    first_approved_at timestamp with time zone,
    second_approved_by uuid,
    second_approved_at timestamp with time zone,
    decided_by uuid,
    decision_note text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT platform_feature_legal_hold_clears_status_check CHECK ((status = ANY (ARRAY['pending_second_approval'::text, 'applied'::text, 'rejected'::text, 'cancelled'::text, 'expired'::text])))
);


ALTER TABLE public.platform_feature_legal_hold_clears OWNER TO baseline_fixture_owner;

--
-- Name: platform_feature_level_changes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_feature_level_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    feature_key text NOT NULL,
    from_level text NOT NULL,
    to_level text NOT NULL,
    reason text NOT NULL,
    status text NOT NULL,
    requested_by uuid,
    decided_by uuid,
    decision_note text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    batch_id uuid,
    first_approved_by uuid,
    first_approved_at timestamp with time zone,
    second_approved_by uuid,
    second_approved_at timestamp with time zone,
    CONSTRAINT platform_feature_level_changes_level_check CHECK (((from_level = ANY (ARRAY['public'::text, 'pro'::text, 'invite_only'::text, 'off'::text])) AND (to_level = ANY (ARRAY['public'::text, 'pro'::text, 'invite_only'::text, 'off'::text])))),
    CONSTRAINT platform_feature_level_changes_status_check CHECK ((status = ANY (ARRAY['pending_second_approval'::text, 'applied'::text, 'rejected'::text, 'cancelled'::text, 'expired'::text])))
);


ALTER TABLE public.platform_feature_level_changes OWNER TO baseline_fixture_owner;

--
-- Name: platform_feature_licenses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_feature_licenses (
    feature_key text NOT NULL,
    license_type text NOT NULL,
    license_number text NOT NULL,
    region text NOT NULL,
    expires_at date,
    document_ref text,
    notes text,
    recorded_by uuid,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    license_number_encrypted text,
    CONSTRAINT platform_feature_license_number_v2 CHECK (((license_number_encrypted IS NULL) OR (license_number_encrypted ~~ 'v2.%'::text)))
);


ALTER TABLE public.platform_feature_licenses OWNER TO baseline_fixture_owner;

--
-- Name: platform_features; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_features (
    key text NOT NULL,
    sector text NOT NULL,
    access_level text DEFAULT 'public'::text NOT NULL,
    requires_license boolean DEFAULT false NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sector_key text,
    legal_hold boolean DEFAULT false NOT NULL,
    legal_hold_reason text,
    CONSTRAINT platform_features_access_level_check CHECK ((access_level = ANY (ARRAY['public'::text, 'pro'::text, 'invite_only'::text, 'off'::text])))
);


ALTER TABLE public.platform_features OWNER TO baseline_fixture_owner;

--
-- Name: platform_ledger; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_ledger (
    id bigint NOT NULL,
    source_type character varying(50) NOT NULL,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'usd'::bpchar NOT NULL,
    user_id uuid,
    job_id uuid,
    stripe_payment_intent_id character varying(255),
    stripe_transfer_id character varying(255),
    stripe_charge_id character varying(255),
    description text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    type character varying(50),
    idempotency_key text
);


ALTER TABLE public.platform_ledger OWNER TO baseline_fixture_owner;

--
-- Name: platform_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.platform_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.platform_ledger_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: platform_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.platform_ledger_id_seq OWNED BY public.platform_ledger.id;


--
-- Name: platform_sector_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_sector_grants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sector_key text NOT NULL,
    user_id uuid NOT NULL,
    source text NOT NULL,
    source_id uuid,
    granted_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    CONSTRAINT platform_sector_grants_source_check CHECK ((source = ANY (ARRAY['invite'::text, 'admin'::text])))
);


ALTER TABLE public.platform_sector_grants OWNER TO baseline_fixture_owner;

--
-- Name: platform_sector_invites; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_sector_invites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sector_keys text[] NOT NULL,
    email text,
    user_id uuid,
    code_hash text NOT NULL,
    note text,
    status text DEFAULT 'sent'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    redeemed_by uuid,
    redeemed_at timestamp with time zone,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    CONSTRAINT platform_sector_invites_sectors_check CHECK ((cardinality(sector_keys) > 0)),
    CONSTRAINT platform_sector_invites_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'redeemed'::text, 'revoked'::text, 'locked'::text]))),
    CONSTRAINT platform_sector_invites_target_check CHECK (((email IS NOT NULL) OR (user_id IS NOT NULL)))
);


ALTER TABLE public.platform_sector_invites OWNER TO baseline_fixture_owner;

--
-- Name: platform_sector_level_changes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_sector_level_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sector_key text NOT NULL,
    from_level text NOT NULL,
    to_level text NOT NULL,
    reason text NOT NULL,
    status text NOT NULL,
    batch_id uuid,
    requested_by uuid,
    decided_by uuid,
    decision_note text,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT platform_sector_level_changes_level_check CHECK (((from_level = ANY (ARRAY['public'::text, 'pro'::text, 'invite_only'::text, 'off'::text])) AND (to_level = ANY (ARRAY['public'::text, 'pro'::text, 'invite_only'::text, 'off'::text])))),
    CONSTRAINT platform_sector_level_changes_status_check CHECK ((status = ANY (ARRAY['pending_second_approval'::text, 'applied'::text, 'rejected'::text, 'cancelled'::text, 'expired'::text])))
);


ALTER TABLE public.platform_sector_level_changes OWNER TO baseline_fixture_owner;

--
-- Name: platform_sectors; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_sectors (
    key text NOT NULL,
    access_level text DEFAULT 'public'::text NOT NULL,
    staff_only boolean DEFAULT false NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_sectors_access_level_check CHECK ((access_level = ANY (ARRAY['public'::text, 'pro'::text, 'invite_only'::text, 'off'::text])))
);


ALTER TABLE public.platform_sectors OWNER TO baseline_fixture_owner;

--
-- Name: platform_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_settings (
    key character varying(80) NOT NULL,
    value text NOT NULL,
    value_type character varying(20) DEFAULT 'string'::character varying,
    description text,
    is_public boolean DEFAULT false,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now(),
    id integer NOT NULL,
    min_numeric_value numeric,
    max_numeric_value numeric,
    validation_pattern text,
    version integer DEFAULT 1 NOT NULL
);


ALTER TABLE public.platform_settings OWNER TO baseline_fixture_owner;

--
-- Name: platform_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.platform_settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.platform_settings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: platform_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.platform_settings_id_seq OWNED BY public.platform_settings.id;


--
-- Name: platform_starter_set; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.platform_starter_set (
    id smallint DEFAULT 1 NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    sector_keys text[] DEFAULT '{}'::text[] NOT NULL,
    new_user_days integer DEFAULT 30 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_starter_set_days_check CHECK (((new_user_days >= 1) AND (new_user_days <= 365))),
    CONSTRAINT platform_starter_set_singleton CHECK ((id = 1))
);


ALTER TABLE public.platform_starter_set OWNER TO baseline_fixture_owner;

--
-- Name: policy_notice_acknowledgements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.policy_notice_acknowledgements (
    user_id uuid NOT NULL,
    policy_version text NOT NULL,
    dismissed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.policy_notice_acknowledgements OWNER TO baseline_fixture_owner;

--
-- Name: policy_notice_batches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.policy_notice_batches (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    campaign_id bigint NOT NULL,
    delivery_ids bigint[] NOT NULL,
    payload jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT policy_notice_batches_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text])))
);


ALTER TABLE public.policy_notice_batches OWNER TO baseline_fixture_owner;

--
-- Name: policy_notice_campaigns; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.policy_notice_campaigns (
    id bigint NOT NULL,
    policy_version text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    planned_last_send_at timestamp with time zone NOT NULL,
    daily_cap integer DEFAULT 750000 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    content_digest character(64),
    CONSTRAINT policy_notice_campaigns_daily_cap_check CHECK (((daily_cap >= 1) AND (daily_cap <= 750000))),
    CONSTRAINT policy_notice_campaigns_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'scheduled'::text, 'sending'::text, 'complete'::text, 'paused'::text])))
);


ALTER TABLE public.policy_notice_campaigns OWNER TO baseline_fixture_owner;

--
-- Name: policy_notice_campaigns_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.policy_notice_campaigns_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.policy_notice_campaigns_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: policy_notice_campaigns_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.policy_notice_campaigns_id_seq OWNED BY public.policy_notice_campaigns.id;


--
-- Name: policy_notice_daily_budget; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.policy_notice_daily_budget (
    day date NOT NULL,
    attempts integer NOT NULL,
    CONSTRAINT policy_notice_daily_budget_attempts_check CHECK ((attempts >= 0))
);


ALTER TABLE public.policy_notice_daily_budget OWNER TO baseline_fixture_owner;

--
-- Name: policy_notice_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.policy_notice_deliveries (
    id bigint NOT NULL,
    campaign_id bigint NOT NULL,
    user_id uuid,
    language text DEFAULT 'en'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    provider_message_id text,
    sent_at timestamp with time zone,
    delivered_at timestamp with time zone,
    bounced_at timestamp with time zone,
    complained_at timestamp with time zone,
    batch_id uuid,
    CONSTRAINT policy_notice_deliveries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'suppressed'::text])))
);


ALTER TABLE public.policy_notice_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: policy_notice_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.policy_notice_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.policy_notice_deliveries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: policy_notice_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.policy_notice_deliveries_id_seq OWNED BY public.policy_notice_deliveries.id;


--
-- Name: policy_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.policy_rules (
    id bigint NOT NULL,
    code text NOT NULL,
    title text NOT NULL,
    category text NOT NULL,
    body text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    effective_from date,
    created_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT policy_rules_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'retired'::text])))
);


ALTER TABLE public.policy_rules OWNER TO baseline_fixture_owner;

--
-- Name: policy_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.policy_rules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.policy_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: policy_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.policy_rules_id_seq OWNED BY public.policy_rules.id;


--
-- Name: pooled_order_participants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pooled_order_participants (
    id integer NOT NULL,
    pooled_order_id integer NOT NULL,
    user_id uuid NOT NULL,
    business_id integer,
    status public.participant_status DEFAULT 'invited'::public.participant_status,
    committed_qty integer DEFAULT 0,
    unit_price_usd numeric(12,4),
    subtotal_usd numeric(14,2),
    deposit_amount_usd numeric(12,2),
    deposit_paid_at timestamp with time zone,
    final_payment_usd numeric(12,2),
    final_paid_at timestamp with time zone,
    destination_country character(2),
    destination_address text,
    delivery_preference character varying(40) DEFAULT 'warehouse_pickup'::character varying,
    notes text,
    invited_at timestamp with time zone DEFAULT now(),
    confirmed_at timestamp with time zone,
    fulfilled_at timestamp with time zone,
    refunded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deposit_paid_cents integer DEFAULT 0 NOT NULL,
    final_paid_cents integer DEFAULT 0 NOT NULL,
    CONSTRAINT pooled_participants_paid_cents_nonneg CHECK (((deposit_paid_cents >= 0) AND (final_paid_cents >= 0)))
);


ALTER TABLE public.pooled_order_participants OWNER TO baseline_fixture_owner;

--
-- Name: pooled_order_participants_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.pooled_order_participants_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.pooled_order_participants_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: pooled_order_participants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.pooled_order_participants_id_seq OWNED BY public.pooled_order_participants.id;


--
-- Name: pooled_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pooled_orders (
    id integer NOT NULL,
    reference character varying(40) NOT NULL,
    title character varying(300) NOT NULL,
    description text,
    lane_id integer NOT NULL,
    supplier_product_id integer,
    supplier_quote_id integer,
    organizer_user_id uuid NOT NULL,
    organizer_business_id integer,
    status public.pooled_order_status DEFAULT 'draft'::public.pooled_order_status,
    target_moq integer NOT NULL,
    current_committed_qty integer DEFAULT 0,
    unit_product_cost_usd numeric(12,4),
    unit_freight_est_usd numeric(10,4),
    unit_markup_usd numeric(10,4),
    unit_fees_usd numeric(10,4),
    unit_landed_cost_usd numeric(12,4),
    deposit_pct numeric(5,4) DEFAULT 0.30,
    final_payment_pct numeric(5,4) DEFAULT 0.70,
    open_date timestamp with time zone DEFAULT now(),
    close_date timestamp with time zone,
    lock_date timestamp with time zone,
    expected_ship_date date,
    expected_arrival_date date,
    cancellation_policy text,
    product_spec_version character varying(40),
    max_participants integer,
    destination_warehouse_id integer,
    notes text,
    internal_notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    approval_state text DEFAULT 'draft'::text NOT NULL,
    deposit_deadline timestamp with time zone,
    CONSTRAINT valid_approval_state CHECK ((approval_state = ANY (ARRAY['draft'::text, 'pending_review'::text, 'revisions_requested'::text, 'approved'::text, 'rejected'::text])))
);


ALTER TABLE public.pooled_orders OWNER TO baseline_fixture_owner;

--
-- Name: pooled_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.pooled_orders_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.pooled_orders_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: pooled_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.pooled_orders_id_seq OWNED BY public.pooled_orders.id;


--
-- Name: pooled_participant_destination_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pooled_participant_destination_private (
    participant_id integer NOT NULL,
    destination_address_encrypted text NOT NULL
);


ALTER TABLE public.pooled_participant_destination_private OWNER TO baseline_fixture_owner;

--
-- Name: TABLE pooled_participant_destination_private; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.pooled_participant_destination_private IS 'Source-disabled exact scoped address sidecar; no access, money or historical retention policy change.';


--
-- Name: practice_account_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.practice_account_links (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    user_id uuid NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    deleted_at timestamp with time zone,
    deletion_requested_at timestamp with time zone,
    deletion_sent_at timestamp with time zone,
    deletion_attempts integer DEFAULT 0 NOT NULL,
    deletion_last_error text,
    CONSTRAINT practice_account_links_status_check CHECK ((status = ANY (ARRAY['active'::text, 'pending_deletion'::text, 'deleted'::text])))
);


ALTER TABLE public.practice_account_links OWNER TO baseline_fixture_owner;

--
-- Name: practice_handoff_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.practice_handoff_codes (
    code_hash character(64) NOT NULL,
    link_id uuid NOT NULL,
    practice_host text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    redeemed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT practice_handoff_codes_code_hash_check CHECK ((code_hash ~ '^[0-9a-f]{64}$'::text))
);


ALTER TABLE public.practice_handoff_codes OWNER TO baseline_fixture_owner;

--
-- Name: practice_inbox_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.practice_inbox_messages (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    recipient_user_id uuid,
    channel text NOT NULL,
    to_address text NOT NULL,
    subject text,
    body text NOT NULL,
    context text NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT practice_inbox_messages_body_check CHECK ((body ~~ 'v2.%'::text)),
    CONSTRAINT practice_inbox_messages_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'sms'::text]))),
    CONSTRAINT practice_inbox_messages_context_check CHECK ((context ~~ 'v2.%'::text)),
    CONSTRAINT practice_inbox_messages_subject_check CHECK (((subject IS NULL) OR (subject ~~ 'v2.%'::text))),
    CONSTRAINT practice_inbox_messages_to_address_check CHECK ((to_address ~~ 'v2.%'::text))
);


ALTER TABLE public.practice_inbox_messages OWNER TO baseline_fixture_owner;

--
-- Name: practice_world_personas; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.practice_world_personas (
    practice_world_id uuid NOT NULL,
    persona text NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT practice_world_personas_persona_check CHECK ((persona = ANY (ARRAY['customer'::text, 'helper'::text, 'business_owner'::text, 'restaurant_owner'::text, 'restaurant_manager'::text, 'restaurant_staff'::text, 'consultant'::text, 'tool_owner'::text, 'logistics'::text, 'restaurant_runner'::text, 'investor'::text, 'lender'::text])))
);


ALTER TABLE public.practice_world_personas OWNER TO baseline_fixture_owner;

--
-- Name: practice_world_seed_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.practice_world_seed_versions (
    practice_world_id uuid NOT NULL,
    seed_version integer NOT NULL,
    seeded_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.practice_world_seed_versions OWNER TO baseline_fixture_owner;

--
-- Name: practice_worlds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.practice_worlds (
    practice_world_id uuid NOT NULL,
    link_id uuid NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    display_name text NOT NULL,
    language text DEFAULT 'en'::text NOT NULL,
    country character(2) DEFAULT 'US'::bpchar NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone,
    reset_requested_at timestamp with time zone,
    deleted_at timestamp with time zone,
    CONSTRAINT practice_worlds_display_name_check CHECK ((display_name ~~ 'v2.%'::text)),
    CONSTRAINT practice_worlds_language_check CHECK ((language = ANY (ARRAY['en'::text, 'fr'::text, 'es'::text, 'ht'::text, 'ar'::text]))),
    CONSTRAINT practice_worlds_status_check CHECK ((status = ANY (ARRAY['active'::text, 'retired'::text, 'deleted'::text])))
);


ALTER TABLE public.practice_worlds OWNER TO baseline_fixture_owner;

--
-- Name: pre_chat_forms; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pre_chat_forms (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid,
    customer_id uuid NOT NULL,
    business_id integer NOT NULL,
    customer_name character varying(255),
    customer_email character varying(255),
    customer_phone character varying(20),
    issue_category character varying(100),
    issue_description text,
    attachment_url text,
    form_data jsonb,
    submitted_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.pre_chat_forms OWNER TO baseline_fixture_owner;

--
-- Name: pricing_override_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.pricing_override_log (
    id bigint NOT NULL,
    country_code character varying(2) NOT NULL,
    old_price_cents bigint,
    new_price_cents bigint,
    currency_code character varying(3),
    changed_by uuid,
    reason text,
    ip_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.pricing_override_log OWNER TO baseline_fixture_owner;

