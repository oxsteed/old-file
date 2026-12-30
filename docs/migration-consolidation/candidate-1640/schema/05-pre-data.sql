--
-- Name: user_homes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_homes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_homes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_homes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_homes_id_seq OWNED BY public.user_homes.id;


--
-- Name: user_impersonation_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_impersonation_log (
    id bigint NOT NULL,
    admin_id uuid NOT NULL,
    target_user_id uuid NOT NULL,
    token_jti character varying(128) NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    ip_address inet,
    user_agent text,
    notes text,
    exchange_code_hash text,
    exchange_code_expires_at timestamp with time zone,
    exchange_code_used_at timestamp with time zone,
    purpose text,
    ticket text
);


ALTER TABLE public.user_impersonation_log OWNER TO baseline_fixture_owner;

--
-- Name: user_impersonation_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_impersonation_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_impersonation_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_impersonation_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_impersonation_log_id_seq OWNED BY public.user_impersonation_log.id;


--
-- Name: user_interest_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_interest_profiles (
    user_id uuid NOT NULL,
    node_id integer NOT NULL,
    postal_ref integer,
    score numeric NOT NULL,
    last_seen timestamp with time zone NOT NULL,
    CONSTRAINT user_interest_profiles_score_check CHECK (((score >= (0)::numeric) AND (score <= (1)::numeric)))
);


ALTER TABLE public.user_interest_profiles OWNER TO baseline_fixture_owner;

--
-- Name: user_last_login_ip_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_last_login_ip_private (
    user_id uuid NOT NULL,
    ip_encrypted text NOT NULL,
    ip_bidx character varying(64),
    ip_index_key_id character varying(64) NOT NULL,
    CONSTRAINT user_last_login_ip_private_ip_bidx_check CHECK (((ip_bidx IS NULL) OR ((ip_bidx)::text ~ '^[0-9a-f]{64}$'::text)))
);


ALTER TABLE public.user_last_login_ip_private OWNER TO baseline_fixture_owner;

--
-- Name: user_legacy_background_identity; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_legacy_background_identity (
    user_id uuid NOT NULL,
    background_check_id_encrypted text NOT NULL,
    background_check_report_id_encrypted text NOT NULL,
    archived_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_legacy_background_ident_background_check_id_encrypte_check CHECK ((background_check_id_encrypted ~~ 'v2.%'::text)),
    CONSTRAINT user_legacy_background_ident_background_check_report_id_e_check CHECK ((background_check_report_id_encrypted ~~ 'v2.%'::text))
);


ALTER TABLE public.user_legacy_background_identity OWNER TO baseline_fixture_owner;

--
-- Name: user_legal_acceptances; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_legal_acceptances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    document_id uuid NOT NULL,
    version_number integer NOT NULL,
    accepted_at timestamp without time zone DEFAULT now(),
    ip_address character varying(45),
    user_agent text,
    signature_first_name character varying(100),
    signature_last_name character varying(100),
    signature_timestamp timestamp without time zone,
    cannot_delete_until timestamp without time zone,
    document_type character varying(100),
    first_name character varying(255),
    last_name character varying(255),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone,
    deleted_at timestamp with time zone,
    signature_first_name_encrypted text,
    signature_last_name_encrypted text,
    first_name_encrypted text,
    last_name_encrypted text,
    CONSTRAINT user_legal_acceptances_signature_cipher_format CHECK ((((signature_first_name_encrypted IS NULL) OR (signature_first_name_encrypted ~~ 'v2.%'::text)) AND ((signature_last_name_encrypted IS NULL) OR (signature_last_name_encrypted ~~ 'v2.%'::text)) AND ((first_name_encrypted IS NULL) OR (first_name_encrypted ~~ 'v2.%'::text)) AND ((last_name_encrypted IS NULL) OR (last_name_encrypted ~~ 'v2.%'::text))))
);


ALTER TABLE public.user_legal_acceptances OWNER TO baseline_fixture_owner;

--
-- Name: user_legal_acceptances_latest; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_legal_acceptances_latest (
    user_id uuid NOT NULL,
    document_id uuid NOT NULL,
    version_number integer NOT NULL,
    accepted_at timestamp without time zone
);


ALTER TABLE public.user_legal_acceptances_latest OWNER TO baseline_fixture_owner;

--
-- Name: user_login_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_login_history (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    ip_address inet,
    user_agent text,
    country_code character(2),
    login_at timestamp with time zone DEFAULT now() NOT NULL,
    success boolean DEFAULT true NOT NULL,
    failure_reason character varying(100),
    created_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.user_login_history OWNER TO baseline_fixture_owner;

--
-- Name: user_login_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_login_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_login_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_login_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_login_history_id_seq OWNED BY public.user_login_history.id;


--
-- Name: user_passkey_challenges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_passkey_challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    challenge text NOT NULL,
    purpose character varying(32) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_passkey_challenges_purpose_check CHECK (((purpose)::text = ANY ((ARRAY['registration'::character varying, 'authentication'::character varying])::text[])))
);


ALTER TABLE public.user_passkey_challenges OWNER TO baseline_fixture_owner;

--
-- Name: user_passkeys; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_passkeys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    credential_id text NOT NULL,
    public_key bytea NOT NULL,
    counter bigint DEFAULT 0 NOT NULL,
    transports text[] DEFAULT '{}'::text[] NOT NULL,
    device_name character varying(120) DEFAULT 'Passkey'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    revoked_at timestamp with time zone,
    backed_up boolean,
    device_type text,
    aaguid text
);


ALTER TABLE public.user_passkeys OWNER TO baseline_fixture_owner;

--
-- Name: user_profile_street_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_profile_street_private (
    user_id uuid NOT NULL,
    address_line1_encrypted text NOT NULL,
    address_line2_encrypted text NOT NULL
);


ALTER TABLE public.user_profile_street_private OWNER TO baseline_fixture_owner;

--
-- Name: TABLE user_profile_street_private; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.user_profile_street_private IS 'Source-disabled exact typed street sidecar; no ZIP, geography, reader or erasure policy change.';


--
-- Name: user_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_reports (
    id bigint NOT NULL,
    reporter_id uuid NOT NULL,
    reported_user_id uuid NOT NULL,
    booking_id bigint,
    report_type character varying(100) NOT NULL,
    description text NOT NULL,
    status character varying(50) DEFAULT 'open'::character varying,
    severity character varying(50) DEFAULT 'medium'::character varying,
    platform_action character varying(100),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    resolved_at timestamp without time zone,
    CONSTRAINT user_reports_severity_check CHECK (((severity)::text = ANY ((ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying, 'critical'::character varying])::text[]))),
    CONSTRAINT user_reports_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'investigating'::character varying, 'resolved'::character varying, 'dismissed'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.user_reports OWNER TO baseline_fixture_owner;

--
-- Name: user_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_reports_id_seq OWNED BY public.user_reports.id;


--
-- Name: user_reputation_scores; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_reputation_scores (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    total_jobs integer DEFAULT 0,
    completed_jobs integer DEFAULT 0,
    cancelled_jobs integer DEFAULT 0,
    cancellation_rate numeric(5,2) DEFAULT 0,
    cancelled_24h_or_less integer DEFAULT 0,
    cancelled_24h_to_3d integer DEFAULT 0,
    cancelled_3d_plus integer DEFAULT 0,
    reliability_score integer DEFAULT 100,
    caution_level character varying(20) DEFAULT 'none'::character varying,
    last_calculated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.user_reputation_scores OWNER TO baseline_fixture_owner;

--
-- Name: user_reputation_scores_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_reputation_scores_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_reputation_scores_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_reputation_scores_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_reputation_scores_id_seq OWNED BY public.user_reputation_scores.id;


--
-- Name: user_restrictions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_restrictions (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    enforcement_id bigint,
    restriction_type character varying(50) NOT NULL,
    is_active boolean DEFAULT true,
    starts_at timestamp with time zone DEFAULT now(),
    expires_at timestamp with time zone,
    issued_by_id uuid,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.user_restrictions OWNER TO baseline_fixture_owner;

--
-- Name: user_restrictions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_restrictions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_restrictions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_restrictions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_restrictions_id_seq OWNED BY public.user_restrictions.id;


--
-- Name: user_skills; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_skills (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    skill_name character varying(200) NOT NULL,
    category character varying(100),
    hourly_rate numeric(10,2),
    description text,
    years_exp smallint,
    is_available boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    skill_notes_sanitized text,
    CONSTRAINT user_skills_years_exp_check CHECK (((years_exp >= 0) AND (years_exp <= 99)))
);


ALTER TABLE public.user_skills OWNER TO baseline_fixture_owner;

--
-- Name: user_skills_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_skills_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_skills_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_skills_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_skills_id_seq OWNED BY public.user_skills.id;


--
-- Name: user_tool_favorites; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_tool_favorites (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    tool_id bigint NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.user_tool_favorites OWNER TO baseline_fixture_owner;

--
-- Name: user_tool_favorites_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_tool_favorites_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_tool_favorites_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_tool_favorites_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_tool_favorites_id_seq OWNED BY public.user_tool_favorites.id;


--
-- Name: user_vehicles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_vehicles (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    make_id integer NOT NULL,
    make_name character varying(80) NOT NULL,
    model_id integer NOT NULL,
    model_name character varying(120) NOT NULL,
    year smallint,
    nickname character varying(80),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    client_id uuid,
    vin character varying(17),
    mileage integer DEFAULT 0 NOT NULL,
    last_oil_change_mile integer DEFAULT 0 NOT NULL,
    last_service_date date
);


ALTER TABLE public.user_vehicles OWNER TO baseline_fixture_owner;

--
-- Name: user_vehicles_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.user_vehicles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.user_vehicles_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: user_vehicles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.user_vehicles_id_seq OWNED BY public.user_vehicles.id;


--
-- Name: user_verification_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_verification_records (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    verification_type text NOT NULL,
    method text NOT NULL,
    verified_by uuid,
    verified_at timestamp with time zone,
    id_document_type text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_verification_records_check CHECK (((method <> 'in_person'::text) OR ((verified_by IS NOT NULL) AND (verified_at IS NOT NULL) AND (id_document_type IS NOT NULL)))),
    CONSTRAINT user_verification_records_check1 CHECK (((method <> 'legacy_backfill'::text) OR ((verified_by IS NULL) AND (verified_at IS NULL) AND (id_document_type IS NULL)))),
    CONSTRAINT user_verification_records_id_document_type_check CHECK (((id_document_type IS NULL) OR (id_document_type = ANY (ARRAY['passport'::text, 'drivers_license'::text, 'national_id'::text, 'other'::text])))),
    CONSTRAINT user_verification_records_method_check CHECK ((method = ANY (ARRAY['in_person'::text, 'legacy_backfill'::text]))),
    CONSTRAINT user_verification_records_verification_type_check CHECK ((verification_type = ANY (ARRAY['email'::text, 'identity'::text, 'background_check'::text])))
);


ALTER TABLE public.user_verification_records OWNER TO baseline_fixture_owner;

--
-- Name: user_verification_records_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.user_verification_records ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME public.user_verification_records_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: user_workspace_contexts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.user_workspace_contexts (
    user_id uuid NOT NULL,
    business_id integer NOT NULL,
    membership_id bigint,
    last_selected_at timestamp with time zone DEFAULT now() NOT NULL,
    restaurant_id bigint
);


ALTER TABLE public.user_workspace_contexts OWNER TO baseline_fixture_owner;

--
-- Name: vehicle_plate_successor_indexes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.vehicle_plate_successor_indexes (
    vehicle_id bigint NOT NULL,
    owner_user_id uuid NOT NULL,
    generation_id text NOT NULL,
    plate_blind_index text NOT NULL,
    CONSTRAINT vehicle_plate_successor_indexes_generation_id_check CHECK (((generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'::text) AND (generation_id <> ALL (ARRAY['bi-legacy'::text, 'bi-legacy-unversioned'::text])))),
    CONSTRAINT vehicle_plate_successor_indexes_plate_blind_index_check CHECK ((plate_blind_index ~ '^[a-f0-9]{64}$'::text))
);


ALTER TABLE public.vehicle_plate_successor_indexes OWNER TO baseline_fixture_owner;

--
-- Name: TABLE vehicle_plate_successor_indexes; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.vehicle_plate_successor_indexes IS 'Inactive owner-bound vehicle plate successor HMAC; no fleet lookup or driver eligibility change.';


--
-- Name: verification_event_ledger; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verification_event_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    provider character varying(30) DEFAULT 'didit'::character varying NOT NULL,
    workflow_tier character varying(10) DEFAULT 'base'::character varying NOT NULL,
    purpose character varying(60) DEFAULT 'base'::character varying NOT NULL,
    result character varying(20) NOT NULL,
    provider_session_hash character(64),
    detail_ciphertext text NOT NULL,
    event_at timestamp with time zone DEFAULT now() NOT NULL,
    retain_until timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT verification_event_ledger_check CHECK ((retain_until > event_at)),
    CONSTRAINT verification_event_ledger_result_check CHECK (((result)::text = ANY ((ARRAY['pending'::character varying, 'verified'::character varying, 'declined'::character varying, 'duplicate'::character varying, 'expired'::character varying, 'abandoned'::character varying, 'canceled'::character varying, 'failed'::character varying, 'in_review'::character varying])::text[]))),
    CONSTRAINT verification_event_ledger_workflow_tier_check CHECK (((workflow_tier)::text = ANY ((ARRAY['base'::character varying, 'money'::character varying])::text[])))
);


ALTER TABLE public.verification_event_ledger OWNER TO baseline_fixture_owner;

--
-- Name: verify_adapter_nonces; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_adapter_nonces (
    nonce_hash character varying(64) NOT NULL,
    purpose character varying(60) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.verify_adapter_nonces OWNER TO baseline_fixture_owner;

--
-- Name: verify_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    actor_user_id uuid,
    identity_id uuid,
    tenant_id uuid,
    action character varying(60) NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.verify_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: verify_audit_tenant_name_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_audit_tenant_name_private (
    audit_id uuid NOT NULL,
    name_encrypted jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT verify_audit_tenant_name_private_shape CHECK (((jsonb_typeof(name_encrypted) = 'object'::text) AND (name_encrypted ? 'name'::text) AND ((name_encrypted - 'name'::text) = '{}'::jsonb) AND (jsonb_typeof((name_encrypted -> 'name'::text)) = 'object'::text) AND ((name_encrypted -> 'name'::text) ? '$encPath'::text) AND (((name_encrypted -> 'name'::text) - '$encPath'::text) = '{}'::jsonb) AND (jsonb_typeof(((name_encrypted -> 'name'::text) -> '$encPath'::text)) = 'string'::text)))
);


ALTER TABLE public.verify_audit_tenant_name_private OWNER TO baseline_fixture_owner;

--
-- Name: verify_config; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_config (
    key character varying(80) NOT NULL,
    value jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.verify_config OWNER TO baseline_fixture_owner;

--
-- Name: verify_consent_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_consent_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid NOT NULL,
    purpose character varying(60) NOT NULL,
    locale character varying(10) DEFAULT 'en'::character varying NOT NULL,
    policy_version character varying(40) NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    consumed_at timestamp with time zone,
    expires_at timestamp with time zone,
    CONSTRAINT verify_consent_receipts_purpose_check CHECK (((purpose)::text = ANY ((ARRAY['face_dedup'::character varying, 'face_match'::character varying, 'document_check'::character varying, 'tier_attestation'::character varying, 'assisted_enrollment'::character varying])::text[])))
);


ALTER TABLE public.verify_consent_receipts OWNER TO baseline_fixture_owner;

--
-- Name: verify_credentials; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_credentials (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid NOT NULL,
    kind character varying(20) NOT NULL,
    claims jsonb DEFAULT '{}'::jsonb NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    revoke_reason character varying(120),
    printed_free boolean DEFAULT false NOT NULL,
    station_id uuid,
    CONSTRAINT verify_credentials_kind_check CHECK (((kind)::text = ANY ((ARRAY['qr'::character varying, 'wallet_apple'::character varying, 'wallet_google'::character varying, 'printed_card'::character varying])::text[])))
);


ALTER TABLE public.verify_credentials OWNER TO baseline_fixture_owner;

--
-- Name: verify_deletion_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_deletion_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid NOT NULL,
    scope character varying(60) NOT NULL,
    deleted_count integer DEFAULT 0 NOT NULL,
    receipt_hash character varying(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.verify_deletion_receipts OWNER TO baseline_fixture_owner;

--
-- Name: verify_embeddings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_embeddings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid,
    tenant_id uuid,
    purpose character varying(60) DEFAULT 'face_dedup'::character varying NOT NULL,
    model_id character varying(120) NOT NULL,
    dimensions integer NOT NULL,
    ciphertext text,
    iv text,
    auth_tag text,
    key_version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    subject_ref_hash character varying(64),
    consent_ref_hash character varying(64),
    CONSTRAINT verify_embeddings_check CHECK ((((deleted_at IS NULL) AND (ciphertext IS NOT NULL) AND (iv IS NOT NULL) AND (auth_tag IS NOT NULL)) OR ((deleted_at IS NOT NULL) AND (ciphertext IS NULL) AND (iv IS NULL) AND (auth_tag IS NULL)))),
    CONSTRAINT verify_embeddings_dimensions_check CHECK (((dimensions >= 8) AND (dimensions <= 4096))),
    CONSTRAINT verify_embeddings_purpose_check CHECK (((purpose)::text = ANY ((ARRAY['face_dedup'::character varying, 'face_dedup_pending'::character varying])::text[]))),
    CONSTRAINT verify_embeddings_subject_check CHECK (((identity_id IS NOT NULL) OR (subject_ref_hash IS NOT NULL)))
);


ALTER TABLE public.verify_embeddings OWNER TO baseline_fixture_owner;

--
-- Name: verify_enrollment_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_enrollment_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid,
    kind character varying(20) NOT NULL,
    station_id uuid,
    sponsor_user_id uuid,
    tenant_id uuid,
    status character varying(20) DEFAULT 'started'::character varying NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    created_by_user_id uuid,
    CONSTRAINT verify_enrollment_sessions_kind_check CHECK (((kind)::text = ANY ((ARRAY['self'::character varying, 'assisted'::character varying, 'diaspora_sponsor'::character varying])::text[]))),
    CONSTRAINT verify_enrollment_sessions_status_check CHECK (((status)::text = ANY ((ARRAY['started'::character varying, 'completed'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.verify_enrollment_sessions OWNER TO baseline_fixture_owner;

--
-- Name: verify_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid,
    identity_id uuid,
    product character varying(40) NOT NULL,
    verdict character varying(30) NOT NULL,
    score numeric(6,4),
    tier_answer smallint,
    price_minor bigint DEFAULT 0 NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    consent_receipt_id uuid,
    idempotency_key character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    request_hash character varying(64),
    sandbox boolean DEFAULT false NOT NULL,
    CONSTRAINT verify_events_price_minor_check CHECK ((price_minor >= 0)),
    CONSTRAINT verify_events_product_check CHECK (((product)::text = ANY ((ARRAY['document_check'::character varying, 'liveness_face_match'::character varying, 'dedup_check'::character varying, 'dedup_enroll'::character varying, 'tier_attestation'::character varying, 'assisted_enrollment'::character varying])::text[]))),
    CONSTRAINT verify_events_tier_answer_check CHECK (((tier_answer >= 0) AND (tier_answer <= 3)))
);


ALTER TABLE public.verify_events OWNER TO baseline_fixture_owner;

--
-- Name: verify_identities; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_identities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    oxsteed_id character varying(24) NOT NULL,
    entity_type character varying(20) DEFAULT 'person'::character varying NOT NULL,
    tier smallint DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    display_name character varying(160),
    birth_year smallint,
    age_attested_at timestamp with time zone,
    country_code character(2),
    enrolled_via character varying(20) DEFAULT 'self'::character varying NOT NULL,
    station_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    recovery_pin_hash text,
    recovery_pin_set_at timestamp with time zone,
    birth_year_encrypted text,
    CONSTRAINT verify_identities_birth_year_check CHECK (((birth_year >= 1900) AND (birth_year <= 2100))),
    CONSTRAINT verify_identities_enrolled_via_check CHECK (((enrolled_via)::text = ANY ((ARRAY['self'::character varying, 'assisted'::character varying, 'diaspora_sponsor'::character varying])::text[]))),
    CONSTRAINT verify_identities_entity_type_check CHECK (((entity_type)::text = ANY ((ARRAY['person'::character varying, 'business'::character varying, 'restaurant'::character varying, 'helper'::character varying, 'station'::character varying, 'circle'::character varying])::text[]))),
    CONSTRAINT verify_identities_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying, 'revoked'::character varying])::text[]))),
    CONSTRAINT verify_identities_tier_check CHECK (((tier >= 0) AND (tier <= 3)))
);


ALTER TABLE public.verify_identities OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN verify_identities.birth_year; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.verify_identities.birth_year IS 'Legacy plaintext birth year, dual-read only (D-2507). New writes use birth_year_encrypted; sweeper nulls this column.';


--
-- Name: verify_print_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_print_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    credential_id uuid NOT NULL,
    identity_id uuid NOT NULL,
    station_id uuid,
    status character varying(20) DEFAULT 'queued'::character varying NOT NULL,
    payment_status character varying(20) DEFAULT 'free'::character varying NOT NULL,
    price_minor bigint DEFAULT 0 NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    reissue_of_credential_id uuid,
    requested_by uuid,
    printed_by uuid,
    printed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT verify_print_jobs_currency_code_check CHECK ((currency_code = ANY (ARRAY['USD'::bpchar, 'HTG'::bpchar]))),
    CONSTRAINT verify_print_jobs_payment_status_check CHECK (((payment_status)::text = ANY ((ARRAY['free'::character varying, 'due'::character varying, 'paid_at_station'::character varying, 'waived'::character varying])::text[]))),
    CONSTRAINT verify_print_jobs_price_minor_check CHECK ((price_minor >= 0)),
    CONSTRAINT verify_print_jobs_status_check CHECK (((status)::text = ANY ((ARRAY['queued'::character varying, 'printed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.verify_print_jobs OWNER TO baseline_fixture_owner;

--
-- Name: verify_provider_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_provider_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    product character varying(40) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    subject_ref_hash character varying(64) NOT NULL,
    consent_ref_hash character varying(64) NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    price_minor bigint DEFAULT 0 NOT NULL,
    idempotency_key character varying(200),
    request_hash character varying(64) NOT NULL,
    provider character varying(30) DEFAULT 'didit'::character varying NOT NULL,
    provider_session_id character varying(200),
    hosted_url_ciphertext text,
    station_id uuid,
    referral_code_hash character varying(64),
    identity_id uuid,
    event_id uuid,
    expires_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT verify_provider_sessions_currency_code_check CHECK ((currency_code = ANY (ARRAY['USD'::bpchar, 'HTG'::bpchar]))),
    CONSTRAINT verify_provider_sessions_price_minor_check CHECK ((price_minor >= 0)),
    CONSTRAINT verify_provider_sessions_product_check CHECK (((product)::text = ANY ((ARRAY['document_check'::character varying, 'liveness_face_match'::character varying, 'assisted_enrollment'::character varying])::text[]))),
    CONSTRAINT verify_provider_sessions_provider_check CHECK (((provider)::text = ANY ((ARRAY['didit'::character varying, 'station'::character varying])::text[]))),
    CONSTRAINT verify_provider_sessions_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'pass'::character varying, 'fail'::character varying, 'review'::character varying, 'expired'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.verify_provider_sessions OWNER TO baseline_fixture_owner;

--
-- Name: verify_recovery_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_recovery_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid,
    method character varying(30) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    trusted_user_id uuid,
    decided_by uuid,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    requester_user_id uuid,
    target_id_hash character varying(64),
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT verify_recovery_requests_method_check CHECK (((method)::text = ANY ((ARRAY['face_pin'::character varying, 'trusted_person'::character varying, 'station_procedure'::character varying])::text[]))),
    CONSTRAINT verify_recovery_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.verify_recovery_requests OWNER TO baseline_fixture_owner;

--
-- Name: verify_review_queue; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_review_queue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid,
    kind character varying(30) NOT NULL,
    verdict character varying(30) NOT NULL,
    score numeric(6,4),
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    tenant_id uuid,
    subject_ref_hash character varying(64),
    CONSTRAINT verify_review_queue_kind_check CHECK (((kind)::text = ANY ((ARRAY['dedup_borderline'::character varying, 'dedup_duplicate'::character varying, 'document'::character varying, 'liveness'::character varying, 'recovery'::character varying, 'tier3'::character varying])::text[]))),
    CONSTRAINT verify_review_queue_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.verify_review_queue OWNER TO baseline_fixture_owner;

--
-- Name: verify_tenant_keys; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_tenant_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    key_prefix character varying(16) NOT NULL,
    key_hash character varying(64) NOT NULL,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    revoked_at timestamp with time zone,
    last_used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.verify_tenant_keys OWNER TO baseline_fixture_owner;

--
-- Name: verify_tenants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(160) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    pricing jsonb DEFAULT '{}'::jsonb NOT NULL,
    retention_days integer DEFAULT 30 NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    sandbox boolean DEFAULT false NOT NULL,
    webhook_url text,
    webhook_secret_ciphertext text,
    webhook_enabled boolean DEFAULT false NOT NULL,
    CONSTRAINT verify_tenants_retention_days_check CHECK (((retention_days >= 0) AND (retention_days <= 3650))),
    CONSTRAINT verify_tenants_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'suspended'::character varying])::text[])))
);


ALTER TABLE public.verify_tenants OWNER TO baseline_fixture_owner;

--
-- Name: verify_tier_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_tier_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    identity_id uuid NOT NULL,
    from_tier smallint NOT NULL,
    to_tier smallint NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    actor_user_id uuid,
    prev_hash character varying(64),
    event_hash character varying(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT verify_tier_events_from_tier_check CHECK (((from_tier >= 0) AND (from_tier <= 3))),
    CONSTRAINT verify_tier_events_to_tier_check CHECK (((to_tier >= 0) AND (to_tier <= 3)))
);


ALTER TABLE public.verify_tier_events OWNER TO baseline_fixture_owner;

--
-- Name: verify_trusted_persons; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_trusted_persons (
    identity_id uuid NOT NULL,
    trusted_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.verify_trusted_persons OWNER TO baseline_fixture_owner;

--
-- Name: verify_webhook_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.verify_webhook_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    event_id uuid,
    session_id uuid,
    product character varying(40) NOT NULL,
    verdict character varying(30) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_status_code integer,
    last_error_code character varying(60),
    delivered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT verify_webhook_deliveries_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT verify_webhook_deliveries_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'delivered'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.verify_webhook_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: w9_address_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.w9_address_private (
    w9_record_id integer NOT NULL,
    address_encrypted text NOT NULL
);


ALTER TABLE public.w9_address_private OWNER TO baseline_fixture_owner;

--
-- Name: w9_ip_audit_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.w9_ip_audit_private (
    w9_record_id integer NOT NULL,
    ip_address_encrypted text NOT NULL
);


ALTER TABLE public.w9_ip_audit_private OWNER TO baseline_fixture_owner;

--
-- Name: w9_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.w9_records (
    id integer NOT NULL,
    user_id uuid,
    legal_name character varying(255) NOT NULL,
    business_name character varying(255),
    tax_classification character varying(50) NOT NULL,
    ssn_last4 character varying(4),
    tin_encrypted text NOT NULL,
    tin_verified boolean DEFAULT false,
    address text NOT NULL,
    signature_data text,
    signed_at timestamp with time zone NOT NULL,
    ip_address character varying(64) NOT NULL,
    user_agent text,
    year_applicable integer NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    signature_data_encrypted text
);


ALTER TABLE public.w9_records OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN w9_records.signature_data; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.w9_records.signature_data IS 'Legacy plaintext drawn signature, dual-read only (D-2507). New writes use signature_data_encrypted; sweeper nulls this column.';


--
-- Name: w9_records_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.w9_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.w9_records_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: w9_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.w9_records_id_seq OWNED BY public.w9_records.id;


--
-- Name: waitlist; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.waitlist (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email character varying(255) NOT NULL,
    zip_code character varying(10) NOT NULL,
    source character varying(50) DEFAULT 'registration'::character varying NOT NULL,
    ip_hash character varying(64),
    notified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.waitlist OWNER TO baseline_fixture_owner;

--
-- Name: waitlist_notifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.waitlist_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    waitlist_id uuid NOT NULL,
    notification_type character varying(50) NOT NULL,
    channel character varying(50) NOT NULL,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT waitlist_notifications_channel_check CHECK (((channel)::text = ANY ((ARRAY['sms'::character varying, 'email'::character varying, 'both'::character varying])::text[]))),
    CONSTRAINT waitlist_notifications_notification_type_check CHECK (((notification_type)::text = ANY ((ARRAY['slot_available'::character varying, 'offer_expiring_soon'::character varying, 'offer_expired'::character varying, 'position_improved'::character varying])::text[])))
);


ALTER TABLE public.waitlist_notifications OWNER TO baseline_fixture_owner;

--
-- Name: warehouses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.warehouses (
    id integer NOT NULL,
    code character varying(40) NOT NULL,
    name character varying(200) NOT NULL,
    country character(2) NOT NULL,
    city character varying(100),
    address text,
    contact_name character varying(120),
    contact_email character varying(200),
    contact_phone character varying(40),
    total_sqft numeric(10,2),
    available_sqft numeric(10,2),
    is_bonded boolean DEFAULT false,
    is_cold_storage boolean DEFAULT false,
    is_active boolean DEFAULT true,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.warehouses OWNER TO baseline_fixture_owner;

--
-- Name: warehouses_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.warehouses_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.warehouses_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: warehouses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.warehouses_id_seq OWNED BY public.warehouses.id;


--
-- Name: webhook_delivery_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.webhook_delivery_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    webhook_id uuid NOT NULL,
    event_type character varying(100) NOT NULL,
    payload jsonb NOT NULL,
    http_status_code integer,
    response_body text,
    attempt_number integer DEFAULT 1,
    error_message text,
    next_retry_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    is_test boolean DEFAULT false NOT NULL,
    error_category character varying(20),
    CONSTRAINT webhook_delivery_log_error_category_check CHECK (((error_category IS NULL) OR ((error_category)::text = ANY ((ARRAY['auth'::character varying, 'provider'::character varying, 'payload'::character varying, 'timeout'::character varying, 'config'::character varying])::text[]))))
);


ALTER TABLE public.webhook_delivery_log OWNER TO baseline_fixture_owner;

--
-- Name: webhook_event_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.webhook_event_receipts (
    id bigint NOT NULL,
    provider character varying(50) NOT NULL,
    event_id character varying(255) NOT NULL,
    event_type character varying(255),
    status character varying(30) DEFAULT 'processing'::character varying NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    last_error text,
    object_type character varying(80),
    object_id character varying(255),
    event_created bigint,
    account_id text,
    resolved_by uuid,
    resolution_note text,
    destination text,
    next_attempt_at timestamp with time zone,
    dead_letter_at timestamp with time zone
);


ALTER TABLE public.webhook_event_receipts OWNER TO baseline_fixture_owner;

--
-- Name: webhook_event_receipts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.webhook_event_receipts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.webhook_event_receipts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: webhook_event_receipts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.webhook_event_receipts_id_seq OWNED BY public.webhook_event_receipts.id;


--
-- Name: webhook_event_watermarks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.webhook_event_watermarks (
    provider character varying(50) NOT NULL,
    object_type character varying(80) NOT NULL,
    object_id character varying(255) NOT NULL,
    event_created bigint NOT NULL,
    event_id character varying(255) NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.webhook_event_watermarks OWNER TO baseline_fixture_owner;

--
-- Name: wholesale_joins; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wholesale_joins (
    user_id uuid NOT NULL,
    listing_id integer NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.wholesale_joins OWNER TO baseline_fixture_owner;

--
-- Name: wholesale_listings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wholesale_listings (
    id integer NOT NULL,
    title character varying(200) NOT NULL,
    subtitle text,
    icon_name character varying(100) DEFAULT 'shippingbox.fill'::character varying NOT NULL,
    save_percent numeric(5,1),
    joined_count integer DEFAULT 0 NOT NULL,
    category character varying(100),
    external_url text,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.wholesale_listings OWNER TO baseline_fixture_owner;

--
-- Name: wholesale_listings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.wholesale_listings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.wholesale_listings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: wholesale_listings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.wholesale_listings_id_seq OWNED BY public.wholesale_listings.id;


--
-- Name: wms_rate_cards; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_rate_cards (
    draft_id uuid NOT NULL,
    custody_id uuid NOT NULL,
    version integer NOT NULL,
    approval_id uuid NOT NULL,
    approved_by uuid NOT NULL,
    approved_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    pricing_rule_id bigint NOT NULL,
    pricing_rule_version integer NOT NULL,
    registry_version integer NOT NULL,
    CONSTRAINT wms_rate_cards_pricing_rule_version_check CHECK ((pricing_rule_version > 0)),
    CONSTRAINT wms_rate_cards_registry_version_check CHECK ((registry_version > 0)),
    CONSTRAINT wms_rate_cards_version_check CHECK ((version > 0))
);


ALTER TABLE public.wms_rate_cards OWNER TO baseline_fixture_owner;

--
-- Name: wms_rate_drafts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_rate_drafts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    request_id uuid NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    country text NOT NULL,
    currency text NOT NULL,
    decimals smallint NOT NULL,
    valid_from date NOT NULL,
    valid_until date NOT NULL,
    receive_lpn bigint NOT NULL,
    putaway_lpn bigint NOT NULL,
    pick_unit bigint NOT NULL,
    pack_order bigint NOT NULL,
    ship_order bigint NOT NULL,
    on_hand_lpn_day bigint NOT NULL,
    CONSTRAINT wms_rate_drafts_check CHECK ((isfinite(valid_from) AND isfinite(valid_until) AND (valid_from < valid_until))),
    CONSTRAINT wms_rate_drafts_country_check CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT wms_rate_drafts_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT wms_rate_drafts_decimals_check CHECK ((decimals = ANY (ARRAY[0, 2, 3]))),
    CONSTRAINT wms_rate_drafts_on_hand_lpn_day_check CHECK ((on_hand_lpn_day >= 0)),
    CONSTRAINT wms_rate_drafts_pack_order_check CHECK ((pack_order >= 0)),
    CONSTRAINT wms_rate_drafts_pick_unit_check CHECK ((pick_unit >= 0)),
    CONSTRAINT wms_rate_drafts_putaway_lpn_check CHECK ((putaway_lpn >= 0)),
    CONSTRAINT wms_rate_drafts_receive_lpn_check CHECK ((receive_lpn >= 0)),
    CONSTRAINT wms_rate_drafts_ship_order_check CHECK ((ship_order >= 0))
);


ALTER TABLE public.wms_rate_drafts OWNER TO baseline_fixture_owner;

--
-- Name: wms_approved_rates; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_approved_rates AS
 SELECT d.id,
    d.custody_id,
    d.request_id,
    d.created_by,
    d.created_at,
    d.country,
    d.currency,
    d.decimals,
    d.valid_from,
    d.valid_until,
    d.receive_lpn,
    d.putaway_lpn,
    d.pick_unit,
    d.pack_order,
    d.ship_order,
    d.on_hand_lpn_day,
    a.version,
    a.approved_by,
    a.approved_at,
    a.pricing_rule_id,
    a.pricing_rule_version,
    a.registry_version
   FROM (public.wms_rate_cards a
     JOIN public.wms_rate_drafts d ON (((a.draft_id = d.id) AND (a.custody_id = d.custody_id))));


ALTER VIEW public.wms_approved_rates OWNER TO baseline_fixture_owner;

--
-- Name: wms_asn_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_asn_lines (
    asn_id uuid NOT NULL,
    custody_id uuid NOT NULL,
    sku_id uuid NOT NULL,
    expected bigint NOT NULL,
    extra bigint NOT NULL,
    lot public.wms_code,
    expires_on date,
    CONSTRAINT wms_asn_lines_check CHECK ((((expected)::numeric + (extra)::numeric) <= ('9223372036854775807'::bigint)::numeric)),
    CONSTRAINT wms_asn_lines_expected_check CHECK ((expected > 0)),
    CONSTRAINT wms_asn_lines_extra_check CHECK ((extra >= 0))
);


ALTER TABLE public.wms_asn_lines OWNER TO baseline_fixture_owner;

--
-- Name: wms_lpns; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_lpns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    policy_version integer NOT NULL,
    receipt_id uuid NOT NULL,
    receipt_kind text GENERATED ALWAYS AS ('receive'::text) STORED,
    code public.wms_code NOT NULL,
    container text NOT NULL,
    asn_id uuid,
    CONSTRAINT wms_lpns_container_check CHECK ((container = ANY (ARRAY['pallet'::text, 'tote'::text, 'carton'::text])))
);


ALTER TABLE public.wms_lpns OWNER TO baseline_fixture_owner;

--
-- Name: wms_receipt_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_receipt_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    warehouse_id integer NOT NULL,
    lpn_id uuid NOT NULL,
    operation_id uuid NOT NULL,
    kind text GENERATED ALWAYS AS ('receive'::text) STORED,
    sku_id uuid NOT NULL,
    uom public.wms_code NOT NULL,
    entered_quantity text NOT NULL,
    book_delta bigint NOT NULL,
    lot public.wms_code,
    serial public.wms_code,
    expires_on date,
    CONSTRAINT wms_receipt_lines_book_delta_check CHECK ((book_delta > 0)),
    CONSTRAINT wms_receipt_lines_entered_quantity_check CHECK ((entered_quantity ~ '^(0|[1-9][0-9]{0,18})([.][0-9]{1,6})?$'::text))
);


ALTER TABLE public.wms_receipt_lines OWNER TO baseline_fixture_owner;

--
-- Name: wms_asn_status; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_asn_status AS
 SELECT a.asn_id,
    a.custody_id,
    a.sku_id,
    a.expected,
    a.extra,
    a.lot,
    a.expires_on,
    COALESCE(r.received, (0)::numeric) AS received
   FROM (public.wms_asn_lines a
     CROSS JOIN LATERAL ( SELECT sum(l.book_delta) AS received
           FROM (public.wms_lpns p
             JOIN public.wms_receipt_lines l ON (((l.lpn_id = p.id) AND (l.custody_id = p.custody_id))))
          WHERE ((p.custody_id = a.custody_id) AND (p.asn_id = a.asn_id) AND (l.sku_id = a.sku_id))) r);


ALTER VIEW public.wms_asn_status OWNER TO baseline_fixture_owner;

--
-- Name: wms_asns; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_asns (
    id uuid NOT NULL,
    custody_id uuid NOT NULL,
    code public.wms_code NOT NULL
);


ALTER TABLE public.wms_asns OWNER TO baseline_fixture_owner;

--
-- Name: wms_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_assignments (
    custody_id uuid NOT NULL,
    user_id uuid NOT NULL,
    can_adjust boolean DEFAULT false NOT NULL,
    can_review boolean DEFAULT false NOT NULL,
    can_configure boolean DEFAULT false NOT NULL
);


ALTER TABLE public.wms_assignments OWNER TO baseline_fixture_owner;

--
-- Name: wms_bins; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_bins (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    warehouse_id integer NOT NULL,
    custody_id uuid NOT NULL,
    zone_id uuid NOT NULL,
    zone_code public.wms_code NOT NULL,
    aisle public.wms_code NOT NULL,
    rack public.wms_code NOT NULL,
    level_code public.wms_code NOT NULL,
    code public.wms_code NOT NULL,
    bucket text NOT NULL,
    cold_chain boolean NOT NULL,
    fast_pick boolean NOT NULL,
    min_c numeric,
    max_c numeric,
    CONSTRAINT wms_bins_bucket_check CHECK ((bucket = ANY (ARRAY['receiving'::text, 'stock'::text, 'quarantine'::text, 'staging'::text]))),
    CONSTRAINT wms_bins_check CHECK ((((min_c IS NULL) AND (max_c IS NULL)) OR (cold_chain AND (min_c IS NOT NULL) AND (max_c IS NOT NULL) AND ((min_c >= ('-100'::integer)::numeric) AND (min_c <= max_c)) AND (max_c <= (100)::numeric))))
);


ALTER TABLE public.wms_bins OWNER TO baseline_fixture_owner;

--
-- Name: wms_movements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_movements (
    id uuid NOT NULL,
    seq bigint NOT NULL,
    custody_id uuid NOT NULL,
    lpn_id uuid NOT NULL,
    kind text NOT NULL,
    source_bin uuid,
    destination_bin uuid NOT NULL,
    reason text NOT NULL,
    line_id uuid,
    reserve_delta bigint DEFAULT 0 NOT NULL,
    reservation_id uuid,
    temperature_c numeric,
    adjustment_line uuid,
    adjustment_delta bigint,
    count_id uuid,
    task_id uuid,
    command_id uuid,
    dispatch_line uuid,
    ship_units bigint,
    CONSTRAINT wms_movements_adjustment_delta_check CHECK ((adjustment_delta <> 0)),
    CONSTRAINT wms_movements_check CHECK (((kind = 'receive'::text) = (source_bin IS NULL))),
    CONSTRAINT wms_movements_check1 CHECK (((kind = ANY (ARRAY['reserve'::text, 'unreserve'::text])) = (line_id IS NOT NULL))),
    CONSTRAINT wms_movements_check2 CHECK (((kind = 'unreserve'::text) = (reservation_id IS NOT NULL))),
    CONSTRAINT wms_movements_check3 CHECK (
CASE kind
    WHEN 'reserve'::text THEN (reserve_delta > 0)
    WHEN 'unreserve'::text THEN (reserve_delta < 0)
    ELSE (reserve_delta = 0)
END),
    CONSTRAINT wms_movements_check4 CHECK (((kind = 'adjust'::text) = (adjustment_line IS NOT NULL))),
    CONSTRAINT wms_movements_check5 CHECK (((kind = 'adjust'::text) = (adjustment_delta IS NOT NULL))),
    CONSTRAINT wms_movements_check6 CHECK (((count_id IS NULL) OR (kind = 'adjust'::text))),
    CONSTRAINT wms_movements_check7 CHECK ((((task_id IS NULL) = (command_id IS NULL)) AND ((task_id IS NULL) = (dispatch_line IS NULL)))),
    CONSTRAINT wms_movements_check8 CHECK (
CASE
    WHEN (kind = ANY (ARRAY['reserve'::text, 'unreserve'::text])) THEN ((task_id IS NULL) OR (line_id = dispatch_line))
    WHEN (kind = ANY (ARRAY['pick'::text, 'pack'::text, 'stage'::text, 'ship'::text])) THEN (task_id IS NOT NULL)
    ELSE (task_id IS NULL)
END),
    CONSTRAINT wms_movements_check9 CHECK ((((kind = 'ship'::text) = (ship_units IS NOT NULL)) AND ((ship_units IS NULL) OR (ship_units > 0)))),
    CONSTRAINT wms_movements_kind_check CHECK ((kind = ANY (ARRAY['receive'::text, 'putaway'::text, 'transfer'::text, 'reserve'::text, 'unreserve'::text, 'pick'::text, 'adjust'::text, 'ship'::text, 'inspect'::text, 'hold'::text, 'release'::text, 'pack'::text, 'stage'::text]))),
    CONSTRAINT wms_movements_temperature_c_check CHECK (((temperature_c >= ('-100'::integer)::numeric) AND (temperature_c <= (100)::numeric)))
);


ALTER TABLE public.wms_movements OWNER TO baseline_fixture_owner;

--
-- Name: wms_out_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_out_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    import_id uuid NOT NULL,
    code public.wms_code NOT NULL,
    policy_version integer NOT NULL,
    line_count smallint NOT NULL,
    CONSTRAINT wms_out_orders_line_count_check CHECK (((line_count >= 1) AND (line_count <= 50)))
);


ALTER TABLE public.wms_out_orders OWNER TO baseline_fixture_owner;

--
-- Name: wms_pick_tasks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_pick_tasks (
    id uuid NOT NULL,
    custody_id uuid NOT NULL,
    wave_id uuid NOT NULL,
    order_id uuid NOT NULL,
    order_line uuid NOT NULL,
    receipt_line uuid NOT NULL,
    lpn_id uuid NOT NULL,
    bin_id uuid NOT NULL,
    reserve_kind text GENERATED ALWAYS AS ('reserve'::text) STORED
);


ALTER TABLE public.wms_pick_tasks OWNER TO baseline_fixture_owner;

--
-- Name: wms_unbilled; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_unbilled (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    custody_id uuid NOT NULL,
    card_id uuid NOT NULL,
    event_id uuid,
    storage_day date,
    meter text NOT NULL,
    quantity bigint NOT NULL,
    unit_minor bigint NOT NULL,
    amount_minor numeric(38,0) GENERATED ALWAYS AS (((quantity)::numeric * (unit_minor)::numeric)) STORED,
    service_day date NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT wms_unbilled_check CHECK (((event_id IS NULL) <> (storage_day IS NULL))),
    CONSTRAINT wms_unbilled_check1 CHECK (((meter = 'on_hand_lpn_day'::text) = (storage_day IS NOT NULL))),
    CONSTRAINT wms_unbilled_check2 CHECK (((storage_day IS NULL) OR (service_day = storage_day))),
    CONSTRAINT wms_unbilled_check3 CHECK (((quantity > 0) OR (storage_day IS NOT NULL))),
    CONSTRAINT wms_unbilled_meter_check CHECK ((meter = ANY (ARRAY['receive_lpn'::text, 'putaway_lpn'::text, 'pick_unit'::text, 'pack_order'::text, 'ship_order'::text, 'on_hand_lpn_day'::text]))),
    CONSTRAINT wms_unbilled_quantity_check CHECK ((quantity >= 0)),
    CONSTRAINT wms_unbilled_unit_minor_check CHECK ((unit_minor >= 0))
);


ALTER TABLE public.wms_unbilled OWNER TO baseline_fixture_owner;

--
-- Name: wms_charge_history; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_charge_history AS
 SELECT u.id,
    u.custody_id,
    u.seq,
    u.meter,
    u.quantity,
    u.service_day,
    u.unit_minor,
    u.amount_minor,
    r.country,
    r.currency,
    r.decimals,
    r.version,
    u.recorded_at,
        CASE
            WHEN (m.kind = ANY (ARRAY['pick'::text, 'pack'::text, 'ship'::text])) THEN o.code
            ELSE a.code
        END AS reference
   FROM ((((((public.wms_unbilled u
     JOIN public.wms_approved_rates r ON (((r.id = u.card_id) AND (r.custody_id = u.custody_id))))
     LEFT JOIN public.wms_movements m ON (((m.id = u.event_id) AND (m.custody_id = u.custody_id))))
     LEFT JOIN public.wms_pick_tasks t ON (((t.id = m.task_id) AND (t.custody_id = u.custody_id))))
     LEFT JOIN public.wms_out_orders o ON (((o.id = t.order_id) AND (o.custody_id = u.custody_id))))
     LEFT JOIN public.wms_lpns l ON (((l.id = m.lpn_id) AND (l.custody_id = u.custody_id))))
     LEFT JOIN public.wms_asns a ON (((a.id = l.asn_id) AND (a.custody_id = u.custody_id))));


ALTER VIEW public.wms_charge_history OWNER TO baseline_fixture_owner;

--
-- Name: wms_clients; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_clients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    owner_kind text NOT NULL,
    business_id integer,
    active boolean DEFAULT true NOT NULL,
    CONSTRAINT wms_clients_check CHECK (((owner_kind = 'merchant'::text) = (business_id IS NOT NULL))),
    CONSTRAINT wms_clients_owner_kind_check CHECK ((owner_kind = ANY (ARRAY['oxsteed'::text, 'merchant'::text])))
);


ALTER TABLE public.wms_clients OWNER TO baseline_fixture_owner;

--
-- Name: wms_custodies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_custodies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    warehouse_id integer NOT NULL,
    active boolean DEFAULT true NOT NULL
);


ALTER TABLE public.wms_custodies OWNER TO baseline_fixture_owner;

--
-- Name: wms_tenants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_tenants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    operator_business_id integer NOT NULL,
    active boolean DEFAULT true NOT NULL
);


ALTER TABLE public.wms_tenants OWNER TO baseline_fixture_owner;

--
-- Name: wms_merchant_scopes; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_merchant_scopes AS
 SELECT c.id,
    c.tenant_id,
    c.client_id,
    c.warehouse_id,
    b.user_id AS owner_id,
    b.business_name,
    op.business_name AS operator_name,
    w.code AS warehouse_code,
    w.name AS warehouse_name,
    (w.country)::text AS country
   FROM (((((public.wms_custodies c
     JOIN public.wms_clients cl ON (((cl.id = c.client_id) AND (cl.tenant_id = c.tenant_id))))
     JOIN public.businesses b ON (((b.id = cl.business_id) AND b.is_active AND (b.deleted_at IS NULL))))
     JOIN public.wms_tenants t ON (((t.id = c.tenant_id) AND t.active)))
     JOIN public.businesses op ON (((op.id = t.operator_business_id) AND op.is_active AND (op.deleted_at IS NULL))))
     JOIN public.warehouses w ON (((w.id = c.warehouse_id) AND w.is_active)))
  WHERE (c.active AND cl.active AND (cl.owner_kind = 'merchant'::text));


ALTER VIEW public.wms_merchant_scopes OWNER TO baseline_fixture_owner;

--
-- Name: wms_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_outbox (
    event_id uuid NOT NULL,
    custody_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    warehouse_id integer NOT NULL,
    event_type text NOT NULL,
    schema_version integer NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    CONSTRAINT wms_outbox_schema_version_check CHECK ((schema_version = 1))
);


ALTER TABLE public.wms_outbox OWNER TO baseline_fixture_owner;

--
-- Name: wms_charge_sources; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_charge_sources AS
 SELECT e.custody_id,
    e.event_id,
    e.occurred_at,
        CASE m.kind
            WHEN 'receive'::text THEN 'receive_lpn'::text
            WHEN 'putaway'::text THEN 'putaway_lpn'::text
            WHEN 'pick'::text THEN 'pick_unit'::text
            WHEN 'pack'::text THEN 'pack_order'::text
            WHEN 'ship'::text THEN 'ship_order'::text
            ELSE NULL::text
        END AS meter,
        CASE
            WHEN (m.kind = 'pick'::text) THEN r.reserve_delta
            ELSE (1)::bigint
        END AS quantity
   FROM ((((public.wms_outbox e
     JOIN public.wms_movements m ON (((m.id = e.event_id) AND (m.custody_id = e.custody_id))))
     JOIN public.wms_merchant_scopes s ON (((s.id = e.custody_id) AND (s.tenant_id = e.tenant_id) AND (s.client_id = e.client_id) AND (s.warehouse_id = e.warehouse_id))))
     JOIN public.wms_bins b ON (((b.id = m.destination_bin) AND (b.custody_id = e.custody_id))))
     LEFT JOIN public.wms_movements r ON (((r.id = m.task_id) AND (r.kind = 'reserve'::text) AND (r.custody_id = m.custody_id))))
  WHERE ((e.schema_version = 1) AND (e.event_type = (('wms.inventory.'::text || m.kind) || '.v1'::text)) AND ((m.kind = ANY (ARRAY['receive'::text, 'pick'::text])) OR ((m.kind = 'putaway'::text) AND (b.bucket = 'stock'::text)) OR ((m.kind = ANY (ARRAY['pack'::text, 'ship'::text])) AND (NOT (EXISTS ( SELECT 1
           FROM public.wms_movements prev
          WHERE ((prev.custody_id = m.custody_id) AND (prev.command_id = m.command_id) AND (prev.kind = m.kind) AND (prev.seq < m.seq))))))));


ALTER VIEW public.wms_charge_sources OWNER TO baseline_fixture_owner;

--
-- Name: wms_connection_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_connection_items (
    connection_id uuid NOT NULL,
    custody_id uuid NOT NULL,
    provider text NOT NULL,
    external_item public.wms_code NOT NULL,
    sku_id uuid NOT NULL,
    CONSTRAINT wms_connection_items_check CHECK (((provider <> 'shopify'::text) OR ((external_item)::text ~ '^[1-9][0-9]{0,18}$'::text)))
);


ALTER TABLE public.wms_connection_items OWNER TO baseline_fixture_owner;

--
-- Name: wms_count_cancellations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_count_cancellations (
    id uuid NOT NULL,
    custody_id uuid NOT NULL,
    count_id uuid NOT NULL,
    reason text NOT NULL,
    CONSTRAINT wms_count_cancellations_reason_check CHECK ((reason = ANY (ARRAY['recount'::text, 'interrupted'::text])))
);


ALTER TABLE public.wms_count_cancellations OWNER TO baseline_fixture_owner;

--
-- Name: wms_counts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_counts (
    id uuid NOT NULL,
    custody_id uuid NOT NULL,
    lpn_id uuid NOT NULL,
    line_id uuid NOT NULL,
    position_event uuid NOT NULL,
    expected bigint NOT NULL,
    CONSTRAINT wms_counts_expected_check CHECK ((expected >= 0))
);


ALTER TABLE public.wms_counts OWNER TO baseline_fixture_owner;

--
-- Name: wms_observations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_observations (
    id uuid NOT NULL,
    custody_id uuid NOT NULL,
    count_id uuid NOT NULL,
    observed bigint NOT NULL,
    CONSTRAINT wms_observations_observed_check CHECK ((observed >= 0))
);


ALTER TABLE public.wms_observations OWNER TO baseline_fixture_owner;

--
-- Name: wms_operations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_operations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    request_id uuid NOT NULL,
    fingerprint bytea NOT NULL,
    kind text NOT NULL,
    receipt_ref public.wms_code,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT wms_operations_check CHECK (((kind = 'receive'::text) = (receipt_ref IS NOT NULL))),
    CONSTRAINT wms_operations_fingerprint_check CHECK ((octet_length(fingerprint) = 32)),
    CONSTRAINT wms_operations_kind_check CHECK ((kind = ANY (ARRAY['zone'::text, 'bin'::text, 'sku'::text, 'receive'::text, 'putaway'::text, 'transfer'::text, 'reserve'::text, 'unreserve'::text, 'pick'::text, 'adjust'::text, 'ship'::text, 'asn'::text, 'reconcile'::text, 'policy'::text, 'inspect'::text, 'hold'::text, 'release'::text, 'count'::text, 'observe'::text, 'cancel_count'::text, 'out_import'::text, 'out_wave'::text, 'out_pick'::text, 'out_pack'::text, 'out_stage'::text, 'out_ship'::text, 'out_cancel'::text, 'pack'::text, 'stage'::text])))
);


ALTER TABLE public.wms_operations OWNER TO baseline_fixture_owner;

--
-- Name: wms_count_status; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_count_status AS
 SELECT c.id,
    c.custody_id,
    c.lpn_id,
    c.line_id,
    c.position_event,
    c.expected,
    o.observed,
    o.id AS observation_id,
    op.actor_id AS observer_id,
        CASE
            WHEN (x.id IS NOT NULL) THEN 'cancelled'::text
            WHEN (a.id IS NOT NULL) THEN 'posted'::text
            WHEN (o.observed IS NULL) THEN 'counting'::text
            WHEN (o.observed = c.expected) THEN 'matched'::text
            ELSE 'variance'::text
        END AS status,
    COALESCE(a.id, x.id) AS review_id
   FROM ((((public.wms_counts c
     LEFT JOIN public.wms_observations o ON ((o.count_id = c.id)))
     LEFT JOIN public.wms_operations op ON ((op.id = o.id)))
     LEFT JOIN public.wms_count_cancellations x ON ((x.count_id = c.id)))
     LEFT JOIN public.wms_movements a ON ((a.count_id = c.id)));


ALTER VIEW public.wms_count_status OWNER TO baseline_fixture_owner;

--
-- Name: wms_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    variant_id uuid,
    sku character varying(100) NOT NULL,
    barcode character varying(80) NOT NULL,
    length_mm integer NOT NULL,
    width_mm integer NOT NULL,
    height_mm integer NOT NULL,
    weight_g integer NOT NULL,
    base_uom public.wms_code NOT NULL,
    track_lot boolean NOT NULL,
    track_serial boolean NOT NULL,
    track_expiry boolean NOT NULL,
    CONSTRAINT wms_items_barcode_check CHECK (((barcode)::text ~ '^[A-Z0-9][A-Z0-9._/-]*$'::text)),
    CONSTRAINT wms_items_check CHECK (((variant_id IS NULL) OR ((sku)::text = ('V-'::text || upper((variant_id)::text))))),
    CONSTRAINT wms_items_check1 CHECK (((NOT track_serial) OR ((base_uom)::text = 'EA'::text))),
    CONSTRAINT wms_items_height_mm_check CHECK ((height_mm > 0)),
    CONSTRAINT wms_items_length_mm_check CHECK ((length_mm > 0)),
    CONSTRAINT wms_items_sku_check CHECK (((sku)::text ~ '^[A-Z0-9][A-Z0-9._/-]*$'::text)),
    CONSTRAINT wms_items_weight_g_check CHECK ((weight_g > 0)),
    CONSTRAINT wms_items_width_mm_check CHECK ((width_mm > 0))
);


ALTER TABLE public.wms_items OWNER TO baseline_fixture_owner;

--
-- Name: wms_skus; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_skus (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    warehouse_id integer NOT NULL,
    item_id uuid NOT NULL
);


ALTER TABLE public.wms_skus OWNER TO baseline_fixture_owner;

--
-- Name: wms_custody_items; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_custody_items AS
 SELECT s.id,
    s.custody_id,
    s.item_id,
    i.variant_id,
    i.sku,
    i.barcode,
    i.length_mm,
    i.width_mm,
    i.height_mm,
    i.weight_g,
    i.base_uom,
    i.track_lot,
    i.track_serial,
    i.track_expiry
   FROM (public.wms_skus s
     JOIN public.wms_items i ON ((i.id = s.item_id)));


ALTER VIEW public.wms_custody_items OWNER TO baseline_fixture_owner;

--
-- Name: wms_lpn_positions; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_lpn_positions AS
 SELECT DISTINCT ON (custody_id, lpn_id) custody_id,
    lpn_id,
        CASE
            WHEN (kind = 'ship'::text) THEN source_bin
            ELSE destination_bin
        END AS bin_id,
    id AS position_event
   FROM public.wms_movements
  WHERE (kind = ANY (ARRAY['receive'::text, 'putaway'::text, 'transfer'::text, 'hold'::text, 'release'::text, 'inspect'::text, 'adjust'::text, 'ship'::text]))
  ORDER BY custody_id, lpn_id, seq DESC;


ALTER VIEW public.wms_lpn_positions OWNER TO baseline_fixture_owner;

--
-- Name: wms_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_policies (
    custody_id uuid NOT NULL,
    version integer NOT NULL,
    contract_version integer DEFAULT 1 NOT NULL,
    strategy text NOT NULL,
    cold_chain boolean NOT NULL,
    fast_pick boolean NOT NULL,
    operation_id uuid,
    directed boolean DEFAULT false NOT NULL,
    stock_zone uuid,
    require_lot boolean DEFAULT false NOT NULL,
    minimum_days integer,
    min_c numeric,
    max_c numeric,
    CONSTRAINT wms_policies_check CHECK ((((min_c IS NULL) AND (max_c IS NULL)) OR (cold_chain AND (min_c IS NOT NULL) AND (max_c IS NOT NULL) AND ((min_c >= ('-100'::integer)::numeric) AND (min_c <= max_c)) AND (max_c <= (100)::numeric)))),
    CONSTRAINT wms_policies_contract_version_check CHECK ((contract_version = 1)),
    CONSTRAINT wms_policies_minimum_days_check CHECK (((minimum_days >= 0) AND (minimum_days <= 3650))),
    CONSTRAINT wms_policies_strategy_check CHECK ((strategy = ANY (ARRAY['FIFO'::text, 'FEFO'::text, 'LIFO'::text, 'exact_lot'::text]))),
    CONSTRAINT wms_policies_version_check CHECK ((version > 0))
);


ALTER TABLE public.wms_policies OWNER TO baseline_fixture_owner;

--
-- Name: wms_line_balances; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_line_balances AS
 SELECT l.custody_id,
    l.lpn_id,
    l.id AS line_id,
    l.sku_id,
    l.lot,
    l.serial,
    l.expires_on,
    p.bin_id,
    p.position_event,
    b.bucket,
    q.on_hand,
    r.reserved,
        CASE
            WHEN ((b.bucket = 'stock'::text) AND ((NOT policy.cold_chain) OR w.is_cold_storage) AND ((l.expires_on IS NULL) OR (l.expires_on > ((CURRENT_TIMESTAMP AT TIME ZONE 'UTC'::text))::date)) AND (NOT (EXISTS ( SELECT 1
               FROM public.wms_count_status c
              WHERE ((c.lpn_id = l.lpn_id) AND (c.custody_id = l.custody_id) AND (c.status = ANY (ARRAY['counting'::text, 'variance'::text]))))))) THEN ((q.on_hand)::numeric - r.reserved)
            ELSE (0)::numeric
        END AS available,
    r.picked,
    ((q.on_hand)::numeric - r.picked) AS at_bin
   FROM (((((((public.wms_receipt_lines l
     JOIN public.wms_lpn_positions p USING (custody_id, lpn_id))
     JOIN public.wms_bins b ON (((b.id = p.bin_id) AND (b.custody_id = l.custody_id))))
     JOIN public.warehouses w ON ((w.id = b.warehouse_id)))
     JOIN public.wms_lpns container ON ((container.id = l.lpn_id)))
     JOIN public.wms_policies policy ON (((policy.custody_id = l.custody_id) AND (policy.version = container.policy_version))))
     CROSS JOIN LATERAL ( SELECT COALESCE(sum(m.reserve_delta), (0)::numeric) AS reserved,
            COALESCE(sum(m.reserve_delta) FILTER (WHERE (EXISTS ( SELECT 1
                   FROM public.wms_movements k
                  WHERE ((k.task_id = m.task_id) AND (k.kind = 'pick'::text))))), (0)::numeric) AS picked
           FROM public.wms_movements m
          WHERE (m.line_id = l.id)) r)
     CROSS JOIN LATERAL ( SELECT ((((l.book_delta)::numeric + COALESCE(( SELECT sum(m.adjustment_delta) AS sum
                   FROM public.wms_movements m
                  WHERE (m.adjustment_line = l.id)), (0)::numeric)) - COALESCE(( SELECT sum(m.ship_units) AS sum
                   FROM public.wms_movements m
                  WHERE ((m.dispatch_line = l.id) AND (m.kind = 'ship'::text))), (0)::numeric)))::bigint AS on_hand) q);


ALTER VIEW public.wms_line_balances OWNER TO baseline_fixture_owner;

--
-- Name: wms_out_stock; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_out_stock AS
 SELECT b.custody_id,
    b.lpn_id,
    b.line_id,
    b.sku_id,
    b.lot,
    b.serial,
    b.expires_on,
    b.bin_id,
    b.position_event,
    b.bucket,
    b.on_hand,
    b.reserved,
    b.available,
    b.picked,
    b.at_bin,
    received.seq AS received_seq,
    pol.min_c,
    pol.max_c,
    pol.cold_chain,
    loc.fast_pick,
    loc.zone_id
   FROM (((((public.wms_line_balances b
     JOIN public.wms_lpns l ON ((l.id = b.lpn_id)))
     JOIN public.wms_movements received ON ((received.id = l.receipt_id)))
     JOIN public.wms_policies pol ON (((pol.custody_id = l.custody_id) AND (pol.version = l.policy_version))))
     JOIN public.wms_bins loc ON ((loc.id = b.bin_id)))
     JOIN public.warehouses w ON ((w.id = loc.warehouse_id)))
  WHERE ((b.bucket = 'stock'::text) AND w.is_active AND ((NOT pol.cold_chain) OR (w.is_cold_storage AND loc.cold_chain)) AND ((pol.min_c IS NULL) OR ((loc.min_c <= pol.min_c) AND (loc.max_c >= pol.max_c))) AND ((pol.stock_zone IS NULL) OR (loc.zone_id = pol.stock_zone)) AND ((NOT pol.require_lot) OR (b.lot IS NOT NULL)) AND ((pol.minimum_days IS NULL) OR (b.expires_on IS NOT NULL)) AND ((b.expires_on IS NULL) OR (b.expires_on >= (((CURRENT_TIMESTAMP AT TIME ZONE 'UTC'::text))::date + GREATEST(pol.minimum_days, 1)))) AND (NOT (EXISTS ( SELECT 1
           FROM public.wms_count_status c
          WHERE ((c.custody_id = b.custody_id) AND (c.lpn_id = b.lpn_id) AND (c.status = ANY (ARRAY['counting'::text, 'variance'::text])))))));


ALTER VIEW public.wms_out_stock OWNER TO baseline_fixture_owner;

--
-- Name: wms_dispatch_candidates; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_dispatch_candidates AS
 SELECT s.custody_id,
    s.lpn_id,
    s.line_id,
    s.sku_id,
    s.lot,
    s.serial,
    s.expires_on,
    s.bin_id,
    s.position_event,
    s.bucket,
    s.on_hand,
    s.reserved,
    s.available,
    s.picked,
    s.at_bin,
    s.received_seq,
    s.min_c,
    s.max_c,
    s.cold_chain,
    s.fast_pick,
    s.zone_id,
    p.version AS dispatch_policy
   FROM (public.wms_out_stock s
     JOIN public.wms_policies p ON ((p.custody_id = s.custody_id)))
  WHERE (((NOT p.cold_chain) OR s.cold_chain) AND ((p.min_c IS NULL) OR ((s.min_c >= p.min_c) AND (s.max_c <= p.max_c))) AND ((p.stock_zone IS NULL) OR (s.zone_id = p.stock_zone)) AND ((NOT p.require_lot) OR (s.lot IS NOT NULL)) AND ((p.minimum_days IS NULL) OR (s.expires_on >= (((CURRENT_TIMESTAMP AT TIME ZONE 'UTC'::text))::date + GREATEST(p.minimum_days, 1)))));


ALTER VIEW public.wms_dispatch_candidates OWNER TO baseline_fixture_owner;

--
-- Name: wms_dispatch_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_dispatch_grants (
    custody_id uuid NOT NULL,
    user_id uuid NOT NULL,
    can_plan boolean DEFAULT false NOT NULL,
    can_pick boolean DEFAULT false NOT NULL,
    can_ship boolean DEFAULT false NOT NULL
);


ALTER TABLE public.wms_dispatch_grants OWNER TO baseline_fixture_owner;

--
-- Name: wms_inbound_windows; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_inbound_windows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    asn_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    request_id uuid NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    requested_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT wms_inbound_windows_check CHECK ((isfinite(starts_at) AND isfinite(ends_at) AND (starts_at > requested_at) AND (ends_at > starts_at)))
);


ALTER TABLE public.wms_inbound_windows OWNER TO baseline_fixture_owner;

--
-- Name: wms_integration_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_integration_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    connection_id uuid NOT NULL,
    custody_id uuid NOT NULL,
    provider text NOT NULL,
    schema_version smallint DEFAULT 1 NOT NULL,
    kind text NOT NULL,
    reference public.wms_code NOT NULL,
    related public.wms_code,
    interchange text,
    group_control text,
    transaction_control text,
    body_digest text NOT NULL,
    received_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT wms_integration_documents_body_digest_check CHECK ((body_digest ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT wms_integration_documents_check CHECK ((((provider = 'shopify'::text) AND (kind = 'orders/create'::text)) OR ((provider = 'erp'::text) AND (kind = ANY (ARRAY['order.created'::text, 'asn.created'::text]))) OR ((provider = 'x12'::text) AND (kind = ANY (ARRAY['850'::text, '856'::text, '940'::text, '945'::text]))))),
    CONSTRAINT wms_integration_documents_check1 CHECK (((kind = ANY (ARRAY['856'::text, '945'::text])) = (related IS NOT NULL))),
    CONSTRAINT wms_integration_documents_check2 CHECK ((((provider = 'x12'::text) = (interchange IS NOT NULL)) AND ((provider = 'x12'::text) = (group_control IS NOT NULL)) AND ((provider = 'x12'::text) = (transaction_control IS NOT NULL)))),
    CONSTRAINT wms_integration_documents_check3 CHECK (((interchange ~ '^[0-9]{9}$'::text) AND (group_control ~ '^[0-9]{1,9}$'::text) AND (transaction_control ~ '^[0-9]{4,9}$'::text))),
    CONSTRAINT wms_integration_documents_schema_version_check CHECK ((schema_version = 1))
);


ALTER TABLE public.wms_integration_documents OWNER TO baseline_fixture_owner;

--
-- Name: wms_integration_exports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_integration_exports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    connection_id uuid NOT NULL,
    custody_id uuid NOT NULL,
    provider text NOT NULL,
    source_id uuid NOT NULL,
    seq bigint NOT NULL,
    schema_version smallint DEFAULT 1 NOT NULL,
    prepared_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT wms_integration_exports_provider_check CHECK ((provider = ANY (ARRAY['shopify'::text, 'erp'::text]))),
    CONSTRAINT wms_integration_exports_schema_version_check CHECK ((schema_version = 1))
);


ALTER TABLE public.wms_integration_exports OWNER TO baseline_fixture_owner;

--
-- Name: wms_integration_exports_seq_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.wms_integration_exports ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.wms_integration_exports_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: wms_integration_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_integration_lines (
    document_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    custody_id uuid NOT NULL,
    line_no smallint NOT NULL,
    external_item public.wms_code NOT NULL,
    sku_id uuid NOT NULL,
    base_uom public.wms_code NOT NULL,
    quantity bigint NOT NULL,
    CONSTRAINT wms_integration_lines_line_no_check CHECK (((line_no >= 1) AND (line_no <= 50))),
    CONSTRAINT wms_integration_lines_quantity_check CHECK ((quantity > 0))
);


ALTER TABLE public.wms_integration_lines OWNER TO baseline_fixture_owner;

--
-- Name: wms_integration_receipts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_integration_receipts (
    document_id uuid NOT NULL,
    connection_id uuid NOT NULL,
    custody_id uuid NOT NULL,
    delivery_id text NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT wms_integration_receipts_delivery_id_check CHECK ((delivery_id ~ '^[A-Za-z0-9_-]{1,100}$'::text))
);


ALTER TABLE public.wms_integration_receipts OWNER TO baseline_fixture_owner;

--
-- Name: wms_integration_sources; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_integration_sources AS
 SELECT e.event_id,
    e.custody_id,
    e.occurred_at,
    m.kind,
    m.command_id,
        CASE
            WHEN (m.kind = 'ship'::text) THEN (o.code)::text
            WHEN (m.kind = 'receive'::text) THEN (op.receipt_ref)::text
            ELSE NULL::text
        END AS reference
   FROM ((((public.wms_outbox e
     JOIN public.wms_movements m ON (((m.id = e.event_id) AND (m.custody_id = e.custody_id))))
     JOIN public.wms_operations op ON (((op.id = m.id) AND (op.custody_id = m.custody_id))))
     LEFT JOIN public.wms_pick_tasks t ON (((t.id = m.task_id) AND (t.custody_id = e.custody_id))))
     LEFT JOIN public.wms_out_orders o ON (((o.id = t.order_id) AND (o.custody_id = e.custody_id))))
  WHERE ((e.schema_version = 1) AND (e.event_type = (('wms.inventory.'::text || m.kind) || '.v1'::text)) AND ((m.kind = ANY (ARRAY['receive'::text, 'adjust'::text])) OR ((m.kind = 'ship'::text) AND (o.id IS NOT NULL) AND (NOT (EXISTS ( SELECT 1
           FROM public.wms_movements prev
          WHERE ((prev.custody_id = m.custody_id) AND (prev.kind = m.kind) AND (prev.command_id = m.command_id) AND (prev.seq < m.seq))))))));


ALTER VIEW public.wms_integration_sources OWNER TO baseline_fixture_owner;

--
-- Name: wms_inventory_ledger; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_inventory_ledger AS
 SELECT m.id,
    m.seq,
    m.custody_id,
    m.lpn_id,
    m.kind,
    m.source_bin,
    m.destination_bin,
    m.reason,
    o.created_at,
    o.actor_id,
    o.receipt_ref,
    l.id AS line_id,
    l.sku_id,
    l.lot,
    l.serial,
    l.expires_on,
        CASE
            WHEN (m.kind = 'receive'::text) THEN l.book_delta
            WHEN (m.kind = 'ship'::text) THEN (- m.ship_units)
            ELSE COALESCE(m.adjustment_delta, (0)::bigint)
        END AS book_delta,
    m.reserve_delta,
    m.temperature_c,
    m.count_id,
    m.task_id,
    m.command_id
   FROM ((public.wms_movements m
     JOIN public.wms_operations o ON ((o.id = m.id)))
     JOIN public.wms_receipt_lines l ON (((l.lpn_id = m.lpn_id) AND (l.custody_id = m.custody_id) AND ((COALESCE(m.line_id, m.adjustment_line, m.dispatch_line) IS NULL) OR (COALESCE(m.line_id, m.adjustment_line, m.dispatch_line) = l.id)))));


ALTER VIEW public.wms_inventory_ledger OWNER TO baseline_fixture_owner;

--
-- Name: wms_movements_seq_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.wms_movements ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.wms_movements_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: wms_next_pick; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_next_pick AS
 SELECT DISTINCT ON (t.custody_id, t.wave_id) t.id,
    t.custody_id,
    t.wave_id,
    t.order_id,
    t.order_line,
    t.receipt_line,
    t.lpn_id,
    t.bin_id,
    t.reserve_kind,
    m.reserve_delta AS units,
    o.code AS order_code,
    l.code AS lpn,
    i.barcode,
    i.base_uom,
    r.lot,
    r.serial,
    r.expires_on,
    concat_ws('|'::text, b.zone_code, b.aisle, b.rack, b.level_code, b.code) AS path,
    p.min_c,
    p.max_c
   FROM (((((((public.wms_pick_tasks t
     JOIN public.wms_movements m ON ((m.id = t.id)))
     JOIN public.wms_out_orders o ON ((o.id = t.order_id)))
     JOIN public.wms_lpns l ON ((l.id = t.lpn_id)))
     JOIN public.wms_policies p ON (((p.custody_id = l.custody_id) AND (p.version = l.policy_version))))
     JOIN public.wms_receipt_lines r ON ((r.id = t.receipt_line)))
     JOIN public.wms_custody_items i ON ((i.id = r.sku_id)))
     JOIN public.wms_bins b ON ((b.id = t.bin_id)))
  WHERE (NOT (EXISTS ( SELECT 1
           FROM public.wms_movements done
          WHERE ((done.task_id = t.id) AND (done.kind = ANY (ARRAY['pick'::text, 'unreserve'::text]))))))
  ORDER BY t.custody_id, t.wave_id, b.zone_code, b.aisle, b.rack, b.level_code, b.code, l.code, i.barcode, o.code, t.id;


ALTER VIEW public.wms_next_pick OWNER TO baseline_fixture_owner;

--
-- Name: wms_out_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_out_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    order_id uuid NOT NULL,
    sku_id uuid NOT NULL,
    units bigint NOT NULL,
    lot public.wms_code,
    serial public.wms_code,
    CONSTRAINT wms_out_lines_check CHECK (((serial IS NULL) OR (units = 1))),
    CONSTRAINT wms_out_lines_units_check CHECK ((units > 0))
);


ALTER TABLE public.wms_out_lines OWNER TO baseline_fixture_owner;

--
-- Name: wms_out_steps; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_out_steps (
    order_id uuid NOT NULL,
    custody_id uuid NOT NULL,
    command_id uuid NOT NULL,
    phase text NOT NULL,
    package_code public.wms_code,
    stage_bin uuid,
    reason text,
    CONSTRAINT wms_out_steps_check CHECK (((phase = 'packed'::text) = (package_code IS NOT NULL))),
    CONSTRAINT wms_out_steps_check1 CHECK (((phase = 'staged'::text) = (stage_bin IS NOT NULL))),
    CONSTRAINT wms_out_steps_check2 CHECK (((phase = 'cancelled'::text) = (reason IS NOT NULL))),
    CONSTRAINT wms_out_steps_phase_check CHECK ((phase = ANY (ARRAY['allocated'::text, 'packed'::text, 'staged'::text, 'shipped'::text, 'cancelled'::text]))),
    CONSTRAINT wms_out_steps_reason_check CHECK ((reason = ANY (ARRAY['duplicate'::text, 'withdrawn'::text, 'shortage'::text])))
);


ALTER TABLE public.wms_out_steps OWNER TO baseline_fixture_owner;

--
-- Name: wms_waves; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_waves (
    id uuid NOT NULL,
    custody_id uuid NOT NULL,
    code public.wms_code NOT NULL
);


ALTER TABLE public.wms_waves OWNER TO baseline_fixture_owner;

--
-- Name: wms_out_status; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_out_status AS
 SELECT o.id,
    o.custody_id,
    o.import_id,
    o.code,
    o.policy_version,
    o.line_count,
    a.command_id AS wave_id,
    w.code AS wave_code,
    p.package_code,
    s.stage_bin,
        CASE
            WHEN (x.order_id IS NOT NULL) THEN 'cancelled'::text
            WHEN (h.order_id IS NOT NULL) THEN 'shipped'::text
            WHEN (s.order_id IS NOT NULL) THEN 'staged'::text
            WHEN (p.order_id IS NOT NULL) THEN 'packed'::text
            WHEN (a.order_id IS NULL) THEN 'new'::text
            WHEN (z.picked = 0) THEN 'allocated'::text
            WHEN (z.picked = z.tasks) THEN 'picked'::text
            ELSE 'picking'::text
        END AS state
   FROM (((((((public.wms_out_orders o
     LEFT JOIN public.wms_out_steps a ON (((a.order_id = o.id) AND (a.phase = 'allocated'::text))))
     LEFT JOIN public.wms_waves w ON ((w.id = a.command_id)))
     LEFT JOIN public.wms_out_steps p ON (((p.order_id = o.id) AND (p.phase = 'packed'::text))))
     LEFT JOIN public.wms_out_steps s ON (((s.order_id = o.id) AND (s.phase = 'staged'::text))))
     LEFT JOIN public.wms_out_steps h ON (((h.order_id = o.id) AND (h.phase = 'shipped'::text))))
     LEFT JOIN public.wms_out_steps x ON (((x.order_id = o.id) AND (x.phase = 'cancelled'::text))))
     CROSS JOIN LATERAL ( SELECT count(*) AS tasks,
            count(pick.id) AS picked
           FROM (public.wms_pick_tasks t
             LEFT JOIN public.wms_movements pick ON (((pick.task_id = t.id) AND (pick.kind = 'pick'::text))))
          WHERE ((t.order_id = o.id) AND (t.custody_id = o.custody_id))) z);


ALTER VIEW public.wms_out_status OWNER TO baseline_fixture_owner;

--
-- Name: wms_pending_charges; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_pending_charges AS
 SELECT custody_id,
    event_id
   FROM public.wms_charge_sources e
  WHERE (NOT (EXISTS ( SELECT 1
           FROM public.wms_unbilled u
          WHERE (u.event_id = e.event_id))));


ALTER VIEW public.wms_pending_charges OWNER TO baseline_fixture_owner;

--
-- Name: wms_portal_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_portal_grants (
    custody_id uuid NOT NULL,
    user_id uuid NOT NULL,
    can_request boolean DEFAULT false NOT NULL,
    can_read_charges boolean DEFAULT false NOT NULL
);


ALTER TABLE public.wms_portal_grants OWNER TO baseline_fixture_owner;

--
-- Name: wms_portal_scopes; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.wms_portal_scopes AS
 SELECT m.id,
    m.tenant_id,
    m.client_id,
    m.warehouse_id,
    m.owner_id,
    m.business_name,
    m.operator_name,
    m.warehouse_code,
    m.warehouse_name,
    m.country,
    g.can_request,
    g.can_read_charges
   FROM ((public.wms_merchant_scopes m
     JOIN public.wms_portal_grants g ON (((g.custody_id = m.id) AND (g.user_id = m.owner_id))))
     JOIN public.users u ON (((u.id = g.user_id) AND u.is_active AND (u.deleted_at IS NULL) AND (upper(TRIM(BOTH FROM u.country)) = m.country))));


ALTER VIEW public.wms_portal_scopes OWNER TO baseline_fixture_owner;

--
-- Name: wms_rate_reviewers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_rate_reviewers (
    custody_id uuid NOT NULL,
    user_id uuid NOT NULL,
    can_draft boolean DEFAULT false NOT NULL,
    can_approve boolean DEFAULT false NOT NULL
);


ALTER TABLE public.wms_rate_reviewers OWNER TO baseline_fixture_owner;

--
-- Name: wms_reconciliations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_reconciliations (
    id uuid NOT NULL,
    custody_id uuid NOT NULL,
    asn_id uuid NOT NULL,
    outcome text NOT NULL,
    CONSTRAINT wms_reconciliations_outcome_check CHECK ((outcome = ANY (ARRAY['exact'::text, 'short'::text, 'over'::text, 'mixed'::text])))
);


ALTER TABLE public.wms_reconciliations OWNER TO baseline_fixture_owner;

--
-- Name: wms_storage_contents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_storage_contents (
    custody_id uuid NOT NULL,
    storage_day date NOT NULL,
    lpn_id uuid NOT NULL,
    line_id uuid NOT NULL,
    on_hand bigint NOT NULL,
    CONSTRAINT wms_storage_contents_on_hand_check CHECK ((on_hand > 0))
);


ALTER TABLE public.wms_storage_contents OWNER TO baseline_fixture_owner;

--
-- Name: wms_storage_days; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_storage_days (
    custody_id uuid NOT NULL,
    storage_day date NOT NULL,
    through_seq bigint NOT NULL,
    captured_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT wms_storage_days_check CHECK ((isfinite(storage_day) AND (storage_day < ((captured_at AT TIME ZONE 'UTC'::text))::date))),
    CONSTRAINT wms_storage_days_through_seq_check CHECK ((through_seq >= 0))
);


ALTER TABLE public.wms_storage_days OWNER TO baseline_fixture_owner;

--
-- Name: wms_unbilled_seq_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.wms_unbilled ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.wms_unbilled_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: wms_uoms; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_uoms (
    tenant_id uuid NOT NULL,
    client_id uuid NOT NULL,
    item_id uuid NOT NULL,
    code public.wms_code NOT NULL,
    numerator integer NOT NULL,
    denominator integer NOT NULL,
    CONSTRAINT wms_uoms_denominator_check CHECK ((denominator > 0)),
    CONSTRAINT wms_uoms_numerator_check CHECK ((numerator > 0))
);


ALTER TABLE public.wms_uoms OWNER TO baseline_fixture_owner;

--
-- Name: wms_zones; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.wms_zones (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    custody_id uuid NOT NULL,
    code public.wms_code NOT NULL
);


ALTER TABLE public.wms_zones OWNER TO baseline_fixture_owner;

--
-- Name: work_agreement_change_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.work_agreement_change_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    version_id uuid NOT NULL,
    description text NOT NULL,
    price_change_cents integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'proposed'::text NOT NULL,
    proposed_by uuid NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decider_signature_data text,
    proposer_signature_data text,
    applied_at timestamp with time zone,
    applied_job_value_cents integer,
    payment_adjustment jsonb,
    proposer_signature_data_encrypted text,
    decider_signature_data_encrypted text,
    CONSTRAINT work_agreement_change_orders_description_check CHECK (((char_length(description) >= 10) AND (char_length(description) <= 10000))),
    CONSTRAINT work_agreement_change_orders_status_check CHECK ((status = ANY (ARRAY['proposed'::text, 'approved'::text, 'rejected'::text])))
);


ALTER TABLE public.work_agreement_change_orders OWNER TO baseline_fixture_owner;

--
-- Name: work_agreement_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.work_agreement_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    file_url text,
    file_name text NOT NULL,
    uploaded_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    storage_key text,
    content_type text,
    CONSTRAINT work_agreement_documents_file_name_check CHECK (((char_length(file_name) >= 1) AND (char_length(file_name) <= 255))),
    CONSTRAINT work_agreement_documents_file_url_check CHECK (((char_length(file_url) >= 1) AND (char_length(file_url) <= 2048)))
);


ALTER TABLE public.work_agreement_documents OWNER TO baseline_fixture_owner;

--
-- Name: work_agreement_evidence; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.work_agreement_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    evidence_type text NOT NULL,
    file_url text,
    description text,
    uploaded_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    storage_key text,
    content_type text,
    CONSTRAINT work_agreement_evidence_evidence_type_check CHECK ((evidence_type = ANY (ARRAY['before_photo'::text, 'after_photo'::text, 'testing_record'::text]))),
    CONSTRAINT work_agreement_evidence_file_url_check CHECK (((char_length(file_url) >= 1) AND (char_length(file_url) <= 2048)))
);


ALTER TABLE public.work_agreement_evidence OWNER TO baseline_fixture_owner;

--
-- Name: work_agreement_signatures; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.work_agreement_signatures (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    version_id uuid NOT NULL,
    signer_id uuid NOT NULL,
    signer_role text NOT NULL,
    signature_data text,
    signed_at timestamp with time zone DEFAULT now() NOT NULL,
    signature_data_encrypted text,
    CONSTRAINT work_agreement_signatures_signature_data_check CHECK (((char_length(signature_data) >= 100) AND (char_length(signature_data) <= 2000000))),
    CONSTRAINT work_agreement_signatures_signer_role_check CHECK ((signer_role = ANY (ARRAY['helper'::text, 'customer'::text])))
);


ALTER TABLE public.work_agreement_signatures OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN work_agreement_signatures.signature_data; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.work_agreement_signatures.signature_data IS 'Legacy plaintext drawn signature, dual-read only (D-2507). New writes use signature_data_encrypted; sweeper nulls this column.';


--
-- Name: work_agreement_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.work_agreement_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    version_number integer NOT NULL,
    content jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT work_agreement_versions_version_number_check CHECK ((version_number >= 1))
);


ALTER TABLE public.work_agreement_versions OWNER TO baseline_fixture_owner;

--
-- Name: work_agreement_warranty_claims; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.work_agreement_warranty_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    description text NOT NULL,
    status text DEFAULT 'filed'::text NOT NULL,
    filed_by uuid NOT NULL,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    resolution_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT work_agreement_warranty_claims_description_check CHECK (((char_length(description) >= 10) AND (char_length(description) <= 10000))),
    CONSTRAINT work_agreement_warranty_claims_status_check CHECK ((status = ANY (ARRAY['filed'::text, 'under_review'::text, 'resolved'::text, 'denied'::text])))
);


ALTER TABLE public.work_agreement_warranty_claims OWNER TO baseline_fixture_owner;

--
-- Name: work_agreements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.work_agreements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    status text DEFAULT 'pending_signatures'::text NOT NULL,
    warranty_months integer DEFAULT 6 NOT NULL,
    warranty_terms text,
    reimbursement_terms text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    helper_completed_at timestamp with time zone,
    customer_completed_at timestamp with time zone,
    CONSTRAINT work_agreements_status_check CHECK ((status = ANY (ARRAY['pending_signatures'::text, 'active'::text, 'completed'::text]))),
    CONSTRAINT work_agreements_warranty_months_check CHECK (((warranty_months >= 0) AND (warranty_months <= 60)))
);


ALTER TABLE public.work_agreements OWNER TO baseline_fixture_owner;

--
-- Name: writing_assistant_preferences; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.writing_assistant_preferences (
    user_id uuid NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.writing_assistant_preferences OWNER TO baseline_fixture_owner;

--
-- Name: writing_assistant_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.writing_assistant_settings (
    id smallint NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT writing_assistant_settings_id_check CHECK ((id = 1))
);


ALTER TABLE public.writing_assistant_settings OWNER TO baseline_fixture_owner;

--
-- Name: writing_assistant_usage; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.writing_assistant_usage (
    id bigint NOT NULL,
    user_id uuid,
    surface character varying(30) NOT NULL,
    action character varying(30) NOT NULL,
    locale character varying(5) NOT NULL,
    issue_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT writing_assistant_usage_issue_count_check CHECK ((issue_count >= 0))
);


ALTER TABLE public.writing_assistant_usage OWNER TO baseline_fixture_owner;

--
-- Name: writing_assistant_usage_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.writing_assistant_usage_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.writing_assistant_usage_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: writing_assistant_usage_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.writing_assistant_usage_id_seq OWNED BY public.writing_assistant_usage.id;


--
-- Name: writing_style_guides; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.writing_style_guides (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    business_id integer,
    terms jsonb DEFAULT '[]'::jsonb NOT NULL,
    tone character varying(40),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    terms_strict_encrypted jsonb
);


ALTER TABLE public.writing_style_guides OWNER TO baseline_fixture_owner;

--
-- Name: writing_style_guides_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.writing_style_guides_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.writing_style_guides_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: writing_style_guides_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.writing_style_guides_id_seq OWNED BY public.writing_style_guides.id;


--
-- Name: job_revisions_2026_12; Type: TABLE ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions ATTACH PARTITION public.job_revisions_2026_12 FOR VALUES FROM ('2026-12-01 00:00:00+00') TO ('2027-01-01 00:00:00+00');


--
-- Name: job_revisions_2027_01; Type: TABLE ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions ATTACH PARTITION public.job_revisions_2027_01 FOR VALUES FROM ('2027-01-01 00:00:00+00') TO ('2027-02-01 00:00:00+00');


--
-- Name: job_revisions_2027_02; Type: TABLE ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions ATTACH PARTITION public.job_revisions_2027_02 FOR VALUES FROM ('2027-02-01 00:00:00+00') TO ('2027-03-01 00:00:00+00');


--
-- Name: job_revisions_2027_03; Type: TABLE ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions ATTACH PARTITION public.job_revisions_2027_03 FOR VALUES FROM ('2027-03-01 00:00:00+00') TO ('2027-04-01 00:00:00+00');


--
-- Name: job_revisions_default; Type: TABLE ATTACH; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_revisions ATTACH PARTITION public.job_revisions_default DEFAULT;


--
-- Name: career_eeo_responses id; Type: DEFAULT; Schema: careers_private; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY careers_private.career_eeo_responses ALTER COLUMN id SET DEFAULT nextval('careers_private.career_eeo_responses_id_seq'::regclass);


--
-- Name: _migrations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public._migrations ALTER COLUMN id SET DEFAULT nextval('public._migrations_id_seq'::regclass);


--
-- Name: access_backfill_exceptions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_backfill_exceptions ALTER COLUMN id SET DEFAULT nextval('public.access_backfill_exceptions_id_seq'::regclass);


--
-- Name: access_backfill_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_backfill_runs ALTER COLUMN id SET DEFAULT nextval('public.access_backfill_runs_id_seq'::regclass);


--
-- Name: access_decision_quality_samples id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_decision_quality_samples ALTER COLUMN id SET DEFAULT nextval('public.access_decision_quality_samples_id_seq'::regclass);


--
-- Name: access_gate_attempts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_gate_attempts ALTER COLUMN id SET DEFAULT nextval('public.access_gate_attempts_id_seq'::regclass);


--
-- Name: access_gate_lockouts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_gate_lockouts ALTER COLUMN id SET DEFAULT nextval('public.access_gate_lockouts_id_seq'::regclass);


--
-- Name: access_grant_change_followups id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_change_followups ALTER COLUMN id SET DEFAULT nextval('public.access_grant_change_followups_id_seq'::regclass);


--
-- Name: access_grant_changes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grant_changes ALTER COLUMN id SET DEFAULT nextval('public.access_grant_changes_id_seq'::regclass);


--
-- Name: access_grants id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_grants ALTER COLUMN id SET DEFAULT nextval('public.access_grants_id_seq'::regclass);


--
-- Name: access_information_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_information_requests ALTER COLUMN id SET DEFAULT nextval('public.access_information_requests_id_seq'::regclass);


--
-- Name: access_outbox id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_outbox ALTER COLUMN id SET DEFAULT nextval('public.access_outbox_id_seq'::regclass);


--
-- Name: access_policy_rollback_plans id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_policy_rollback_plans ALTER COLUMN id SET DEFAULT nextval('public.access_policy_rollback_plans_id_seq'::regclass);


--
-- Name: access_policy_versions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_policy_versions ALTER COLUMN id SET DEFAULT nextval('public.access_policy_versions_id_seq'::regclass);


--
-- Name: access_request_attachments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_request_attachments ALTER COLUMN id SET DEFAULT nextval('public.access_request_attachments_id_seq'::regclass);


--
-- Name: access_request_decisions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_request_decisions ALTER COLUMN id SET DEFAULT nextval('public.access_request_decisions_id_seq'::regclass);


--
-- Name: access_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_requests ALTER COLUMN id SET DEFAULT nextval('public.access_requests_id_seq'::regclass);


--
-- Name: access_signup_intents id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.access_signup_intents ALTER COLUMN id SET DEFAULT nextval('public.access_signup_intents_id_seq'::regclass);


--
-- Name: activity_outbox id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.activity_outbox ALTER COLUMN id SET DEFAULT nextval('public.activity_outbox_id_seq'::regclass);


--
-- Name: admin_account_request_break_glass id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_account_request_break_glass ALTER COLUMN id SET DEFAULT nextval('public.admin_account_request_break_glass_id_seq'::regclass);


--
-- Name: admin_activity_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_activity_log ALTER COLUMN id SET DEFAULT nextval('public.admin_activity_log_id_seq'::regclass);


--
-- Name: admin_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_audit_log ALTER COLUMN id SET DEFAULT nextval('public.admin_audit_log_id_seq'::regclass);


--
-- Name: admin_chat_access_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_chat_access_log ALTER COLUMN id SET DEFAULT nextval('public.admin_chat_access_log_id_seq'::regclass);


--
-- Name: admin_conversation_access_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_conversation_access_log ALTER COLUMN id SET DEFAULT nextval('public.admin_conversation_access_log_id_seq'::regclass);


--
-- Name: admin_operational_notices id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_operational_notices ALTER COLUMN id SET DEFAULT nextval('public.admin_operational_notices_id_seq'::regclass);


--
-- Name: admin_permission_grants id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_permission_grants ALTER COLUMN id SET DEFAULT nextval('public.admin_permission_grants_id_seq'::regclass);


--
-- Name: admin_regions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_regions ALTER COLUMN id SET DEFAULT nextval('public.admin_regions_id_seq'::regclass);


--
-- Name: admin_search_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_search_log ALTER COLUMN id SET DEFAULT nextval('public.admin_search_log_id_seq'::regclass);


--
-- Name: admin_session_allowlist id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_session_allowlist ALTER COLUMN id SET DEFAULT nextval('public.admin_session_allowlist_id_seq'::regclass);


--
-- Name: admin_user_action_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_action_log ALTER COLUMN id SET DEFAULT nextval('public.admin_user_action_log_id_seq'::regclass);


--
-- Name: admin_user_notes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_notes ALTER COLUMN id SET DEFAULT nextval('public.admin_user_notes_id_seq'::regclass);


--
-- Name: admin_user_watchlist id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.admin_user_watchlist ALTER COLUMN id SET DEFAULT nextval('public.admin_user_watchlist_id_seq'::regclass);


--
-- Name: affiliate_clicks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_clicks ALTER COLUMN id SET DEFAULT nextval('public.affiliate_clicks_id_seq'::regclass);


--
-- Name: affiliate_commissions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_commissions ALTER COLUMN id SET DEFAULT nextval('public.affiliate_commissions_id_seq'::regclass);


--
-- Name: affiliate_conversions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_conversions ALTER COLUMN id SET DEFAULT nextval('public.affiliate_conversions_id_seq'::regclass);


--
-- Name: affiliate_metrics id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_metrics ALTER COLUMN id SET DEFAULT nextval('public.affiliate_metrics_id_seq'::regclass);


--
-- Name: affiliate_partners id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_partners ALTER COLUMN id SET DEFAULT nextval('public.affiliate_partners_id_seq'::regclass);


--
-- Name: affiliate_payouts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_payouts ALTER COLUMN id SET DEFAULT nextval('public.affiliate_payouts_id_seq'::regclass);


--
-- Name: affiliate_program_catalog_item_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_item_events ALTER COLUMN id SET DEFAULT nextval('public.affiliate_program_catalog_item_events_id_seq'::regclass);


--
-- Name: affiliate_program_catalog_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_catalog_items ALTER COLUMN id SET DEFAULT nextval('public.affiliate_program_catalog_items_id_seq'::regclass);


--
-- Name: affiliate_program_closures id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_closures ALTER COLUMN id SET DEFAULT nextval('public.affiliate_program_closures_id_seq'::regclass);


--
-- Name: affiliate_program_order_handoffs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_program_order_handoffs ALTER COLUMN id SET DEFAULT nextval('public.affiliate_program_order_handoffs_id_seq'::regclass);


--
-- Name: affiliate_programs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_programs ALTER COLUMN id SET DEFAULT nextval('public.affiliate_programs_id_seq'::regclass);


--
-- Name: affiliate_referral_attributions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_attributions ALTER COLUMN id SET DEFAULT nextval('public.affiliate_referral_attributions_id_seq'::regclass);


--
-- Name: affiliate_referral_correction_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_correction_requests ALTER COLUMN id SET DEFAULT nextval('public.affiliate_referral_correction_requests_id_seq'::regclass);


--
-- Name: affiliate_referral_links id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_referral_links ALTER COLUMN id SET DEFAULT nextval('public.affiliate_referral_links_id_seq'::regclass);


--
-- Name: affiliate_statement_disputes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_statement_disputes ALTER COLUMN id SET DEFAULT nextval('public.affiliate_statement_disputes_id_seq'::regclass);


--
-- Name: affiliate_supplier_kit_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_items ALTER COLUMN id SET DEFAULT nextval('public.affiliate_supplier_kit_items_id_seq'::regclass);


--
-- Name: affiliate_supplier_kit_substitutions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kit_substitutions ALTER COLUMN id SET DEFAULT nextval('public.affiliate_supplier_kit_substitutions_id_seq'::regclass);


--
-- Name: affiliate_supplier_kits id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_kits ALTER COLUMN id SET DEFAULT nextval('public.affiliate_supplier_kits_id_seq'::regclass);


--
-- Name: affiliate_supplier_order_decisions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_decisions ALTER COLUMN id SET DEFAULT nextval('public.affiliate_supplier_order_decisions_id_seq'::regclass);


--
-- Name: affiliate_supplier_order_delays id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_delays ALTER COLUMN id SET DEFAULT nextval('public.affiliate_supplier_order_delays_id_seq'::regclass);


--
-- Name: affiliate_supplier_order_escalations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.affiliate_supplier_order_escalations ALTER COLUMN id SET DEFAULT nextval('public.affiliate_supplier_order_escalations_id_seq'::regclass);


--
-- Name: agent_availability_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.agent_availability_log ALTER COLUMN id SET DEFAULT nextval('public.agent_availability_log_id_seq'::regclass);


--
-- Name: amazon_associate_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_associate_reports ALTER COLUMN id SET DEFAULT nextval('public.amazon_associate_reports_id_seq'::regclass);


--
-- Name: amazon_campaign_results id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.amazon_campaign_results ALTER COLUMN id SET DEFAULT nextval('public.amazon_campaign_results_id_seq'::regclass);


--
-- Name: api_product_keys id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_keys ALTER COLUMN id SET DEFAULT nextval('public.api_product_keys_id_seq'::regclass);


--
-- Name: api_product_subscriptions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_subscriptions ALTER COLUMN id SET DEFAULT nextval('public.api_product_subscriptions_id_seq'::regclass);


--
-- Name: api_product_usage_logs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_product_usage_logs ALTER COLUMN id SET DEFAULT nextval('public.api_product_usage_logs_id_seq'::regclass);


--
-- Name: api_products id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.api_products ALTER COLUMN id SET DEFAULT nextval('public.api_products_id_seq'::regclass);


--
-- Name: appointment_attachments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_attachments ALTER COLUMN id SET DEFAULT nextval('public.appointment_attachments_id_seq'::regclass);


--
-- Name: appointment_payment_agreements id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_payment_agreements ALTER COLUMN id SET DEFAULT nextval('public.appointment_payment_agreements_id_seq'::regclass);


--
-- Name: appointment_recurrence_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_recurrence_rules ALTER COLUMN id SET DEFAULT nextval('public.appointment_recurrence_rules_id_seq'::regclass);


--
-- Name: appointment_reschedule_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointment_reschedule_requests ALTER COLUMN id SET DEFAULT nextval('public.appointment_reschedule_requests_id_seq'::regclass);


--
-- Name: appointments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.appointments ALTER COLUMN id SET DEFAULT nextval('public.appointments_id_seq'::regclass);


--
-- Name: availability_blocks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.availability_blocks ALTER COLUMN id SET DEFAULT nextval('public.availability_blocks_id_seq'::regclass);


--
-- Name: background_checks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.background_checks ALTER COLUMN id SET DEFAULT nextval('public.background_checks_id_seq'::regclass);


--
-- Name: backup_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.backup_log ALTER COLUMN id SET DEFAULT nextval('public.backup_log_id_seq'::regclass);


--
-- Name: badges id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.badges ALTER COLUMN id SET DEFAULT nextval('public.badges_id_seq'::regclass);


--
-- Name: booking_request_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_request_audit_log ALTER COLUMN id SET DEFAULT nextval('public.booking_request_audit_log_id_seq'::regclass);


--
-- Name: booking_request_preferences id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.booking_request_preferences ALTER COLUMN id SET DEFAULT nextval('public.booking_request_preferences_id_seq'::regclass);


--
-- Name: brand_menu_publications id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publications ALTER COLUMN id SET DEFAULT nextval('public.brand_menu_publications_id_seq'::regclass);


--
-- Name: brand_menu_publish_batches id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.brand_menu_publish_batches ALTER COLUMN id SET DEFAULT nextval('public.brand_menu_publish_batches_id_seq'::regclass);


--
-- Name: budget_categories id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.budget_categories ALTER COLUMN id SET DEFAULT nextval('public.budget_categories_id_seq'::regclass);


--
-- Name: business_absence_delegations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_absence_delegations ALTER COLUMN id SET DEFAULT nextval('public.business_absence_delegations_id_seq'::regclass);


--
-- Name: business_access_code_redemptions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_access_code_redemptions ALTER COLUMN id SET DEFAULT nextval('public.business_access_code_redemptions_id_seq'::regclass);


--
-- Name: business_access_codes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_access_codes ALTER COLUMN id SET DEFAULT nextval('public.business_access_codes_id_seq'::regclass);


--
-- Name: business_appointment_assignment_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_assignment_events ALTER COLUMN id SET DEFAULT nextval('public.business_appointment_assignment_events_id_seq'::regclass);


--
-- Name: business_appointment_checklist_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_checklist_items ALTER COLUMN id SET DEFAULT nextval('public.business_appointment_checklist_items_id_seq'::regclass);


--
-- Name: business_appointment_documents id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_documents ALTER COLUMN id SET DEFAULT nextval('public.business_appointment_documents_id_seq'::regclass);


--
-- Name: business_appointment_materials id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_materials ALTER COLUMN id SET DEFAULT nextval('public.business_appointment_materials_id_seq'::regclass);


--
-- Name: business_appointment_progress id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_appointment_progress ALTER COLUMN id SET DEFAULT nextval('public.business_appointment_progress_id_seq'::regclass);


--
-- Name: business_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_audit_log ALTER COLUMN id SET DEFAULT nextval('public.business_audit_log_id_seq'::regclass);


--
-- Name: business_broadcast_deliveries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_deliveries ALTER COLUMN id SET DEFAULT nextval('public.business_broadcast_deliveries_id_seq'::regclass);


--
-- Name: business_broadcast_recipients id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_recipients ALTER COLUMN id SET DEFAULT nextval('public.business_broadcast_recipients_id_seq'::regclass);


--
-- Name: business_broadcast_suppressions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcast_suppressions ALTER COLUMN id SET DEFAULT nextval('public.business_broadcast_suppressions_id_seq'::regclass);


--
-- Name: business_broadcasts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_broadcasts ALTER COLUMN id SET DEFAULT nextval('public.business_broadcasts_id_seq'::regclass);


--
-- Name: business_client_packages id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_client_packages ALTER COLUMN id SET DEFAULT nextval('public.business_client_packages_id_seq'::regclass);


--
-- Name: business_clients id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_clients ALTER COLUMN id SET DEFAULT nextval('public.business_clients_id_seq'::regclass);


--
-- Name: business_cost_snapshots id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_cost_snapshots ALTER COLUMN id SET DEFAULT nextval('public.business_cost_snapshots_id_seq'::regclass);


--
-- Name: business_crews id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_crews ALTER COLUMN id SET DEFAULT nextval('public.business_crews_id_seq'::regclass);


--
-- Name: business_deputies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_deputies ALTER COLUMN id SET DEFAULT nextval('public.business_deputies_id_seq'::regclass);


--
-- Name: business_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_events ALTER COLUMN id SET DEFAULT nextval('public.business_events_id_seq'::regclass);


--
-- Name: business_expense_categories id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expense_categories ALTER COLUMN id SET DEFAULT nextval('public.business_expense_categories_id_seq'::regclass);


--
-- Name: business_expenses id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_expenses ALTER COLUMN id SET DEFAULT nextval('public.business_expenses_id_seq'::regclass);


--
-- Name: business_faqs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_faqs ALTER COLUMN id SET DEFAULT nextval('public.business_faqs_id_seq'::regclass);


--
-- Name: business_featured_placement_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_featured_placement_requests ALTER COLUMN id SET DEFAULT nextval('public.business_featured_placement_requests_id_seq'::regclass);


--
-- Name: business_feedback_followups id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_feedback_followups ALTER COLUMN id SET DEFAULT nextval('public.business_feedback_followups_id_seq'::regclass);


--
-- Name: business_gallery id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_gallery ALTER COLUMN id SET DEFAULT nextval('public.business_gallery_id_seq'::regclass);


--
-- Name: business_goals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_goals ALTER COLUMN id SET DEFAULT nextval('public.business_goals_id_seq'::regclass);


--
-- Name: business_handoff_acknowledgments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_handoff_acknowledgments ALTER COLUMN id SET DEFAULT nextval('public.business_handoff_acknowledgments_id_seq'::regclass);


--
-- Name: business_health_alerts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_health_alerts ALTER COLUMN id SET DEFAULT nextval('public.business_health_alerts_id_seq'::regclass);


--
-- Name: business_hours id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_hours ALTER COLUMN id SET DEFAULT nextval('public.business_hours_id_seq'::regclass);


--
-- Name: business_invite_tokens id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invite_tokens ALTER COLUMN id SET DEFAULT nextval('public.business_invite_tokens_id_seq'::regclass);


--
-- Name: business_invoices id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_invoices ALTER COLUMN id SET DEFAULT nextval('public.business_invoices_id_seq'::regclass);


--
-- Name: business_leads id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_leads ALTER COLUMN id SET DEFAULT nextval('public.business_leads_id_seq'::regclass);


--
-- Name: business_location_checklist_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_location_checklist_items ALTER COLUMN id SET DEFAULT nextval('public.business_location_checklist_items_id_seq'::regclass);


--
-- Name: business_member_onboarding_confirmations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_member_onboarding_confirmations ALTER COLUMN id SET DEFAULT nextval('public.business_member_onboarding_confirmations_id_seq'::regclass);


--
-- Name: business_members id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_members ALTER COLUMN id SET DEFAULT nextval('public.business_members_id_seq'::regclass);


--
-- Name: business_membership_expiry_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_membership_expiry_history ALTER COLUMN id SET DEFAULT nextval('public.business_membership_expiry_history_id_seq'::regclass);


--
-- Name: business_message_templates id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_message_templates ALTER COLUMN id SET DEFAULT nextval('public.business_message_templates_id_seq'::regclass);


--
-- Name: business_operating_policy_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_operating_policy_history ALTER COLUMN id SET DEFAULT nextval('public.business_operating_policy_history_id_seq'::regclass);


--
-- Name: business_ownership_transfers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_ownership_transfers ALTER COLUMN id SET DEFAULT nextval('public.business_ownership_transfers_id_seq'::regclass);


--
-- Name: business_payout_deposit_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payout_deposit_items ALTER COLUMN id SET DEFAULT nextval('public.business_payout_deposit_items_id_seq'::regclass);


--
-- Name: business_payout_deposits id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_payout_deposits ALTER COLUMN id SET DEFAULT nextval('public.business_payout_deposits_id_seq'::regclass);


--
-- Name: business_permission_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_permission_requests ALTER COLUMN id SET DEFAULT nextval('public.business_permission_requests_id_seq'::regclass);


--
-- Name: business_policies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_policies ALTER COLUMN id SET DEFAULT nextval('public.business_policies_id_seq'::regclass);


--
-- Name: business_promo_codes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_promo_codes ALTER COLUMN id SET DEFAULT nextval('public.business_promo_codes_id_seq'::regclass);


--
-- Name: business_quotes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_quotes ALTER COLUMN id SET DEFAULT nextval('public.business_quotes_id_seq'::regclass);


--
-- Name: business_recurring_billing id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_recurring_billing ALTER COLUMN id SET DEFAULT nextval('public.business_recurring_billing_id_seq'::regclass);


--
-- Name: business_review_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_review_requests ALTER COLUMN id SET DEFAULT nextval('public.business_review_requests_id_seq'::regclass);


--
-- Name: business_reviews id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_reviews ALTER COLUMN id SET DEFAULT nextval('public.business_reviews_id_seq'::regclass);


--
-- Name: business_role_template_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_role_template_history ALTER COLUMN id SET DEFAULT nextval('public.business_role_template_history_id_seq'::regclass);


--
-- Name: business_service_locations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_locations ALTER COLUMN id SET DEFAULT nextval('public.business_service_locations_id_seq'::regclass);


--
-- Name: business_service_offering_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_offering_history ALTER COLUMN id SET DEFAULT nextval('public.business_service_offering_history_id_seq'::regclass);


--
-- Name: business_service_packages id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_service_packages ALTER COLUMN id SET DEFAULT nextval('public.business_service_packages_id_seq'::regclass);


--
-- Name: business_services id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_services ALTER COLUMN id SET DEFAULT nextval('public.business_services_id_seq'::regclass);


--
-- Name: business_shift_coverage_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_coverage_requests ALTER COLUMN id SET DEFAULT nextval('public.business_shift_coverage_requests_id_seq'::regclass);


--
-- Name: business_shift_handovers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_handovers ALTER COLUMN id SET DEFAULT nextval('public.business_shift_handovers_id_seq'::regclass);


--
-- Name: business_shift_reviews id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_reviews ALTER COLUMN id SET DEFAULT nextval('public.business_shift_reviews_id_seq'::regclass);


--
-- Name: business_shift_swap_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_swap_requests ALTER COLUMN id SET DEFAULT nextval('public.business_shift_swap_requests_id_seq'::regclass);


--
-- Name: business_shift_template_shifts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_template_shifts ALTER COLUMN id SET DEFAULT nextval('public.business_shift_template_shifts_id_seq'::regclass);


--
-- Name: business_shift_templates id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_shift_templates ALTER COLUMN id SET DEFAULT nextval('public.business_shift_templates_id_seq'::regclass);


--
-- Name: business_skills id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_skills ALTER COLUMN id SET DEFAULT nextval('public.business_skills_id_seq'::regclass);


--
-- Name: business_staff_availability id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_availability ALTER COLUMN id SET DEFAULT nextval('public.business_staff_availability_id_seq'::regclass);


--
-- Name: business_staff_schedule_changes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_schedule_changes ALTER COLUMN id SET DEFAULT nextval('public.business_staff_schedule_changes_id_seq'::regclass);


--
-- Name: business_staff_shift_acknowledgements id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_acknowledgements ALTER COLUMN id SET DEFAULT nextval('public.business_staff_shift_acknowledgements_id_seq'::regclass);


--
-- Name: business_staff_shift_versions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shift_versions ALTER COLUMN id SET DEFAULT nextval('public.business_staff_shift_versions_id_seq'::regclass);


--
-- Name: business_staff_shifts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_staff_shifts ALTER COLUMN id SET DEFAULT nextval('public.business_staff_shifts_id_seq'::regclass);


--
-- Name: business_tax_estimates id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_tax_estimates ALTER COLUMN id SET DEFAULT nextval('public.business_tax_estimates_id_seq'::regclass);


--
-- Name: business_team_acknowledgments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_acknowledgments ALTER COLUMN id SET DEFAULT nextval('public.business_team_acknowledgments_id_seq'::regclass);


--
-- Name: business_team_task_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_team_task_events ALTER COLUMN id SET DEFAULT nextval('public.business_team_task_events_id_seq'::regclass);


--
-- Name: business_time_entries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entries ALTER COLUMN id SET DEFAULT nextval('public.business_time_entries_id_seq'::regclass);


--
-- Name: business_time_entry_corrections id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_corrections ALTER COLUMN id SET DEFAULT nextval('public.business_time_entry_corrections_id_seq'::regclass);


--
-- Name: business_time_entry_edits id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_entry_edits ALTER COLUMN id SET DEFAULT nextval('public.business_time_entry_edits_id_seq'::regclass);


--
-- Name: business_time_off_accrual_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_accrual_events ALTER COLUMN id SET DEFAULT nextval('public.business_time_off_accrual_events_id_seq'::regclass);


--
-- Name: business_time_off_balances id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_balances ALTER COLUMN id SET DEFAULT nextval('public.business_time_off_balances_id_seq'::regclass);


--
-- Name: business_time_off_policies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_policies ALTER COLUMN id SET DEFAULT nextval('public.business_time_off_policies_id_seq'::regclass);


--
-- Name: business_time_off_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_time_off_requests ALTER COLUMN id SET DEFAULT nextval('public.business_time_off_requests_id_seq'::regclass);


--
-- Name: business_work_exceptions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.business_work_exceptions ALTER COLUMN id SET DEFAULT nextval('public.business_work_exceptions_id_seq'::regclass);


--
-- Name: businesses id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.businesses ALTER COLUMN id SET DEFAULT nextval('public.businesses_id_seq'::regclass);


--
-- Name: calendar_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.calendar_audit_log ALTER COLUMN id SET DEFAULT nextval('public.calendar_audit_log_id_seq'::regclass);


--
-- Name: calendar_notifications id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.calendar_notifications ALTER COLUMN id SET DEFAULT nextval('public.calendar_notifications_id_seq'::regclass);


--
-- Name: campaign_analytics_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.campaign_analytics_events ALTER COLUMN id SET DEFAULT nextval('public.campaign_analytics_events_id_seq'::regclass);


--
-- Name: cancellation_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_audit_log ALTER COLUMN id SET DEFAULT nextval('public.cancellation_audit_log_id_seq'::regclass);


--
-- Name: cancellation_fees id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.cancellation_fees ALTER COLUMN id SET DEFAULT nextval('public.cancellation_fees_id_seq'::regclass);


--
-- Name: career_agency_links id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_agency_links ALTER COLUMN id SET DEFAULT nextval('public.career_agency_links_id_seq'::regclass);


--
-- Name: career_ai_ranking_blocks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_ranking_blocks ALTER COLUMN id SET DEFAULT nextval('public.career_ai_ranking_blocks_id_seq'::regclass);


--
-- Name: career_ai_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_ai_runs ALTER COLUMN id SET DEFAULT nextval('public.career_ai_runs_id_seq'::regclass);


--
-- Name: career_application_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_application_events ALTER COLUMN id SET DEFAULT nextval('public.career_application_events_id_seq'::regclass);


--
-- Name: career_applications id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_applications ALTER COLUMN id SET DEFAULT nextval('public.career_applications_id_seq'::regclass);


--
-- Name: career_background_check_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_check_events ALTER COLUMN id SET DEFAULT nextval('public.career_background_check_events_id_seq'::regclass);


--
-- Name: career_background_checks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_background_checks ALTER COLUMN id SET DEFAULT nextval('public.career_background_checks_id_seq'::regclass);


--
-- Name: career_boosts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_boosts ALTER COLUMN id SET DEFAULT nextval('public.career_boosts_id_seq'::regclass);


--
-- Name: career_candidate_alerts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_candidate_alerts ALTER COLUMN id SET DEFAULT nextval('public.career_candidate_alerts_id_seq'::regclass);


--
-- Name: career_company_answers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_answers ALTER COLUMN id SET DEFAULT nextval('public.career_company_answers_id_seq'::regclass);


--
-- Name: career_company_questions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_questions ALTER COLUMN id SET DEFAULT nextval('public.career_company_questions_id_seq'::regclass);


--
-- Name: career_company_reviews id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_company_reviews ALTER COLUMN id SET DEFAULT nextval('public.career_company_reviews_id_seq'::regclass);


--
-- Name: career_email_outbox id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_email_outbox ALTER COLUMN id SET DEFAULT nextval('public.career_email_outbox_id_seq'::regclass);


--
-- Name: career_employer_follows id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_follows ALTER COLUMN id SET DEFAULT nextval('public.career_employer_follows_id_seq'::regclass);


--
-- Name: career_employer_subscriptions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_employer_subscriptions ALTER COLUMN id SET DEFAULT nextval('public.career_employer_subscriptions_id_seq'::regclass);


--
-- Name: career_eor_assignments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_eor_assignments ALTER COLUMN id SET DEFAULT nextval('public.career_eor_assignments_id_seq'::regclass);


--
-- Name: career_fact_disputes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_fact_disputes ALTER COLUMN id SET DEFAULT nextval('public.career_fact_disputes_id_seq'::regclass);


--
-- Name: career_fairness_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_fairness_reports ALTER COLUMN id SET DEFAULT nextval('public.career_fairness_reports_id_seq'::regclass);


--
-- Name: career_guest_apply_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_guest_apply_requests ALTER COLUMN id SET DEFAULT nextval('public.career_guest_apply_requests_id_seq'::regclass);


--
-- Name: career_hiring_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_events ALTER COLUMN id SET DEFAULT nextval('public.career_hiring_events_id_seq'::regclass);


--
-- Name: career_hiring_scopes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_hiring_scopes ALTER COLUMN id SET DEFAULT nextval('public.career_hiring_scopes_id_seq'::regclass);


--
-- Name: career_interview_availability id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_availability ALTER COLUMN id SET DEFAULT nextval('public.career_interview_availability_id_seq'::regclass);


--
-- Name: career_interview_notes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_notes ALTER COLUMN id SET DEFAULT nextval('public.career_interview_notes_id_seq'::regclass);


--
-- Name: career_interview_proposal_slots id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposal_slots ALTER COLUMN id SET DEFAULT nextval('public.career_interview_proposal_slots_id_seq'::regclass);


--
-- Name: career_interview_proposals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_proposals ALTER COLUMN id SET DEFAULT nextval('public.career_interview_proposals_id_seq'::regclass);


--
-- Name: career_interview_slots id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interview_slots ALTER COLUMN id SET DEFAULT nextval('public.career_interview_slots_id_seq'::regclass);


--
-- Name: career_interviews id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_interviews ALTER COLUMN id SET DEFAULT nextval('public.career_interviews_id_seq'::regclass);


--
-- Name: career_invitations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_invitations ALTER COLUMN id SET DEFAULT nextval('public.career_invitations_id_seq'::regclass);


--
-- Name: career_job_alerts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_job_alerts ALTER COLUMN id SET DEFAULT nextval('public.career_job_alerts_id_seq'::regclass);


--
-- Name: career_message_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_reports ALTER COLUMN id SET DEFAULT nextval('public.career_message_reports_id_seq'::regclass);


--
-- Name: career_message_templates id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_templates ALTER COLUMN id SET DEFAULT nextval('public.career_message_templates_id_seq'::regclass);


--
-- Name: career_message_threads id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_message_threads ALTER COLUMN id SET DEFAULT nextval('public.career_message_threads_id_seq'::regclass);


--
-- Name: career_messages id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_messages ALTER COLUMN id SET DEFAULT nextval('public.career_messages_id_seq'::regclass);


--
-- Name: career_offers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_offers ALTER COLUMN id SET DEFAULT nextval('public.career_offers_id_seq'::regclass);


--
-- Name: career_onboarding_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_onboarding_runs ALTER COLUMN id SET DEFAULT nextval('public.career_onboarding_runs_id_seq'::regclass);


--
-- Name: career_opening_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_opening_reports ALTER COLUMN id SET DEFAULT nextval('public.career_opening_reports_id_seq'::regclass);


--
-- Name: career_openings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_openings ALTER COLUMN id SET DEFAULT nextval('public.career_openings_id_seq'::regclass);


--
-- Name: career_profile_access_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_access_log ALTER COLUMN id SET DEFAULT nextval('public.career_profile_access_log_id_seq'::regclass);


--
-- Name: career_profile_education id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_education ALTER COLUMN id SET DEFAULT nextval('public.career_profile_education_id_seq'::regclass);


--
-- Name: career_profile_facts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_facts ALTER COLUMN id SET DEFAULT nextval('public.career_profile_facts_id_seq'::regclass);


--
-- Name: career_profile_licenses id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_licenses ALTER COLUMN id SET DEFAULT nextval('public.career_profile_licenses_id_seq'::regclass);


--
-- Name: career_profile_share_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_share_events ALTER COLUMN id SET DEFAULT nextval('public.career_profile_share_events_id_seq'::regclass);


--
-- Name: career_profile_work_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_profile_work_history ALTER COLUMN id SET DEFAULT nextval('public.career_profile_work_history_id_seq'::regclass);


--
-- Name: career_referral_attributions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_attributions ALTER COLUMN id SET DEFAULT nextval('public.career_referral_attributions_id_seq'::regclass);


--
-- Name: career_referral_codes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_codes ALTER COLUMN id SET DEFAULT nextval('public.career_referral_codes_id_seq'::regclass);


--
-- Name: career_referral_commissions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_referral_commissions ALTER COLUMN id SET DEFAULT nextval('public.career_referral_commissions_id_seq'::regclass);


--
-- Name: career_retention_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_retention_rules ALTER COLUMN id SET DEFAULT nextval('public.career_retention_rules_id_seq'::regclass);


--
-- Name: career_salary_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_salary_reports ALTER COLUMN id SET DEFAULT nextval('public.career_salary_reports_id_seq'::regclass);


--
-- Name: career_screener_questions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_screener_questions ALTER COLUMN id SET DEFAULT nextval('public.career_screener_questions_id_seq'::regclass);


--
-- Name: career_talent_shortlists id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.career_talent_shortlists ALTER COLUMN id SET DEFAULT nextval('public.career_talent_shortlists_id_seq'::regclass);


--
-- Name: catalog_status_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.catalog_status_history ALTER COLUMN id SET DEFAULT nextval('public.catalog_status_history_id_seq'::regclass);


--
-- Name: categories id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.categories ALTER COLUMN id SET DEFAULT nextval('public.categories_id_seq'::regclass);


--
-- Name: ccpa_data_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ccpa_data_requests ALTER COLUMN id SET DEFAULT nextval('public.ccpa_data_requests_id_seq'::regclass);


--
-- Name: chat_message_queue id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_message_queue ALTER COLUMN id SET DEFAULT nextval('public.chat_message_queue_id_seq'::regclass);


--
-- Name: chat_monitoring_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.chat_monitoring_log ALTER COLUMN id SET DEFAULT nextval('public.chat_monitoring_log_id_seq'::regclass);


--
-- Name: checklist_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.checklist_items ALTER COLUMN id SET DEFAULT nextval('public.checklist_items_id_seq'::regclass);


--
-- Name: classification_review_queue id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.classification_review_queue ALTER COLUMN id SET DEFAULT nextval('public.classification_review_queue_id_seq'::regclass);


--
-- Name: connect_accounts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.connect_accounts ALTER COLUMN id SET DEFAULT nextval('public.connect_accounts_id_seq'::regclass);


--
-- Name: consultant_availability id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_availability ALTER COLUMN id SET DEFAULT nextval('public.consultant_availability_id_seq'::regclass);


--
-- Name: consultant_blocked_dates id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_blocked_dates ALTER COLUMN id SET DEFAULT nextval('public.consultant_blocked_dates_id_seq'::regclass);


--
-- Name: consultant_cut_audit id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_cut_audit ALTER COLUMN id SET DEFAULT nextval('public.consultant_cut_audit_id_seq'::regclass);


--
-- Name: consultant_cut_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_cut_requests ALTER COLUMN id SET DEFAULT nextval('public.consultant_cut_requests_id_seq'::regclass);


--
-- Name: consultant_monthly_stats id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_monthly_stats ALTER COLUMN id SET DEFAULT nextval('public.consultant_monthly_stats_id_seq'::regclass);


--
-- Name: consultant_schedule_exceptions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultant_schedule_exceptions ALTER COLUMN id SET DEFAULT nextval('public.consultant_schedule_exceptions_id_seq'::regclass);


--
-- Name: consultants id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consultants ALTER COLUMN id SET DEFAULT nextval('public.consultants_id_seq'::regclass);


--
-- Name: consulting_action_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_action_items ALTER COLUMN id SET DEFAULT nextval('public.consulting_action_items_id_seq'::regclass);


--
-- Name: consulting_deliverables id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_deliverables ALTER COLUMN id SET DEFAULT nextval('public.consulting_deliverables_id_seq'::regclass);


--
-- Name: consulting_engagement_proposals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_engagement_proposals ALTER COLUMN id SET DEFAULT nextval('public.consulting_engagement_proposals_id_seq'::regclass);


--
-- Name: consulting_invoices id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_invoices ALTER COLUMN id SET DEFAULT nextval('public.consulting_invoices_id_seq'::regclass);


--
-- Name: consulting_metrics id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_metrics ALTER COLUMN id SET DEFAULT nextval('public.consulting_metrics_id_seq'::regclass);


--
-- Name: consulting_packages id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_packages ALTER COLUMN id SET DEFAULT nextval('public.consulting_packages_id_seq'::regclass);


--
-- Name: consulting_payments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_payments ALTER COLUMN id SET DEFAULT nextval('public.consulting_payments_id_seq'::regclass);


--
-- Name: consulting_prompts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_prompts ALTER COLUMN id SET DEFAULT nextval('public.consulting_prompts_id_seq'::regclass);


--
-- Name: consulting_proposal_deliverables id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_proposal_deliverables ALTER COLUMN id SET DEFAULT nextval('public.consulting_proposal_deliverables_id_seq'::regclass);


--
-- Name: consulting_proposal_exclusions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_proposal_exclusions ALTER COLUMN id SET DEFAULT nextval('public.consulting_proposal_exclusions_id_seq'::regclass);


--
-- Name: consulting_purchases id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_purchases ALTER COLUMN id SET DEFAULT nextval('public.consulting_purchases_id_seq'::regclass);


--
-- Name: consulting_referrals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_referrals ALTER COLUMN id SET DEFAULT nextval('public.consulting_referrals_id_seq'::regclass);


--
-- Name: consulting_resources id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_resources ALTER COLUMN id SET DEFAULT nextval('public.consulting_resources_id_seq'::regclass);


--
-- Name: consulting_session_attendance id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_attendance ALTER COLUMN id SET DEFAULT nextval('public.consulting_session_attendance_id_seq'::regclass);


--
-- Name: consulting_session_feedback id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_feedback ALTER COLUMN id SET DEFAULT nextval('public.consulting_session_feedback_id_seq'::regclass);


--
-- Name: consulting_session_followups id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_followups ALTER COLUMN id SET DEFAULT nextval('public.consulting_session_followups_id_seq'::regclass);


--
-- Name: consulting_session_notes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_notes ALTER COLUMN id SET DEFAULT nextval('public.consulting_session_notes_id_seq'::regclass);


--
-- Name: consulting_session_phases id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_phases ALTER COLUMN id SET DEFAULT nextval('public.consulting_session_phases_id_seq'::regclass);


--
-- Name: consulting_session_reschedules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_session_reschedules ALTER COLUMN id SET DEFAULT nextval('public.consulting_session_reschedules_id_seq'::regclass);


--
-- Name: consulting_sessions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions ALTER COLUMN id SET DEFAULT nextval('public.consulting_sessions_id_seq'::regclass);


--
-- Name: consulting_sessions_scheduled id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.consulting_sessions_scheduled ALTER COLUMN id SET DEFAULT nextval('public.consulting_sessions_scheduled_id_seq'::regclass);


--
-- Name: contracts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.contracts ALTER COLUMN id SET DEFAULT nextval('public.contracts_id_seq'::regclass);


--
-- Name: conversation_archive_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_archive_log ALTER COLUMN id SET DEFAULT nextval('public.conversation_archive_log_id_seq'::regclass);


--
-- Name: conversation_retention_settings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_retention_settings ALTER COLUMN id SET DEFAULT nextval('public.conversation_retention_settings_id_seq'::regclass);


--
-- Name: conversation_team_assignments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversation_team_assignments ALTER COLUMN id SET DEFAULT nextval('public.conversation_team_assignments_id_seq'::regclass);


--
-- Name: conversion_metrics_snapshots id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.conversion_metrics_snapshots ALTER COLUMN id SET DEFAULT nextval('public.conversion_metrics_snapshots_id_seq'::regclass);


--
-- Name: corporate_assignment_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_audit_log ALTER COLUMN id SET DEFAULT nextval('public.corporate_assignment_audit_log_id_seq'::regclass);


--
-- Name: corporate_assignment_permission_overrides id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignment_permission_overrides ALTER COLUMN id SET DEFAULT nextval('public.corporate_assignment_permission_overrides_id_seq'::regclass);


--
-- Name: corporate_assignments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_assignments ALTER COLUMN id SET DEFAULT nextval('public.corporate_assignments_id_seq'::regclass);


--
-- Name: corporate_departments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_departments ALTER COLUMN id SET DEFAULT nextval('public.corporate_departments_id_seq'::regclass);


--
-- Name: corporate_permissions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_permissions ALTER COLUMN id SET DEFAULT nextval('public.corporate_permissions_id_seq'::regclass);


--
-- Name: corporate_titles id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.corporate_titles ALTER COLUMN id SET DEFAULT nextval('public.corporate_titles_id_seq'::regclass);


--
-- Name: country_access_audit id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_access_audit ALTER COLUMN id SET DEFAULT nextval('public.country_access_audit_id_seq'::regclass);


--
-- Name: country_access_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.country_access_rules ALTER COLUMN id SET DEFAULT nextval('public.country_access_rules_id_seq'::regclass);


--
-- Name: credit_access_review_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_review_items ALTER COLUMN id SET DEFAULT nextval('public.credit_access_review_items_id_seq'::regclass);


--
-- Name: credit_access_reviews id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_access_reviews ALTER COLUMN id SET DEFAULT nextval('public.credit_access_reviews_id_seq'::regclass);


--
-- Name: credit_audit_anchors id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_audit_anchors ALTER COLUMN id SET DEFAULT nextval('public.credit_audit_anchors_id_seq'::regclass);


--
-- Name: credit_bank_payout_batches id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_batches ALTER COLUMN id SET DEFAULT nextval('public.credit_bank_payout_batches_id_seq'::regclass);


--
-- Name: credit_bank_payout_instructions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bank_payout_instructions ALTER COLUMN id SET DEFAULT nextval('public.credit_bank_payout_instructions_id_seq'::regclass);


--
-- Name: credit_bonus_ledger id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_ledger ALTER COLUMN id SET DEFAULT nextval('public.credit_bonus_ledger_id_seq'::regclass);


--
-- Name: credit_bonus_spend_allocations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_bonus_spend_allocations ALTER COLUMN id SET DEFAULT nextval('public.credit_bonus_spend_allocations_id_seq'::regclass);


--
-- Name: credit_cashout_disputes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_disputes ALTER COLUMN id SET DEFAULT nextval('public.credit_cashout_disputes_id_seq'::regclass);


--
-- Name: credit_cashout_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_cashout_requests ALTER COLUMN id SET DEFAULT nextval('public.credit_cashout_requests_id_seq'::regclass);


--
-- Name: credit_disclosure_acceptances id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_acceptances ALTER COLUMN id SET DEFAULT nextval('public.credit_disclosure_acceptances_id_seq'::regclass);


--
-- Name: credit_disclosure_versions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_disclosure_versions ALTER COLUMN id SET DEFAULT nextval('public.credit_disclosure_versions_id_seq'::regclass);


--
-- Name: credit_dormancy_cases id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_dormancy_cases ALTER COLUMN id SET DEFAULT nextval('public.credit_dormancy_cases_id_seq'::regclass);


--
-- Name: credit_escheat_remittances id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_escheat_remittances ALTER COLUMN id SET DEFAULT nextval('public.credit_escheat_remittances_id_seq'::regclass);


--
-- Name: credit_fx_reference_rates id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_fx_reference_rates ALTER COLUMN id SET DEFAULT nextval('public.credit_fx_reference_rates_id_seq'::regclass);


--
-- Name: credit_guest_spend_tracking id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_guest_spend_tracking ALTER COLUMN id SET DEFAULT nextval('public.credit_guest_spend_tracking_id_seq'::regclass);


--
-- Name: credit_limit_rule_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_limit_rule_history ALTER COLUMN id SET DEFAULT nextval('public.credit_limit_rule_history_id_seq'::regclass);


--
-- Name: credit_limit_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_limit_rules ALTER COLUMN id SET DEFAULT nextval('public.credit_limit_rules_id_seq'::regclass);


--
-- Name: credit_notice_overrides id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_notice_overrides ALTER COLUMN id SET DEFAULT nextval('public.credit_notice_overrides_id_seq'::regclass);


--
-- Name: credit_payout_destinations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_payout_destinations ALTER COLUMN id SET DEFAULT nextval('public.credit_payout_destinations_id_seq'::regclass);


--
-- Name: credit_report_packs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_report_packs ALTER COLUMN id SET DEFAULT nextval('public.credit_report_packs_id_seq'::regclass);


--
-- Name: credit_safeguarding_balance_entries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_balance_entries ALTER COLUMN id SET DEFAULT nextval('public.credit_safeguarding_balance_entries_id_seq'::regclass);


--
-- Name: credit_safeguarding_reconciliations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_safeguarding_reconciliations ALTER COLUMN id SET DEFAULT nextval('public.credit_safeguarding_reconciliations_id_seq'::regclass);


--
-- Name: credit_sanctions_list_entries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_entries ALTER COLUMN id SET DEFAULT nextval('public.credit_sanctions_list_entries_id_seq'::regclass);


--
-- Name: credit_sanctions_list_names id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_list_names ALTER COLUMN id SET DEFAULT nextval('public.credit_sanctions_list_names_id_seq'::regclass);


--
-- Name: credit_sanctions_screening_matches id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_screening_matches ALTER COLUMN id SET DEFAULT nextval('public.credit_sanctions_screening_matches_id_seq'::regclass);


--
-- Name: credit_sanctions_screening_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_sanctions_screening_requests ALTER COLUMN id SET DEFAULT nextval('public.credit_sanctions_screening_requests_id_seq'::regclass);


--
-- Name: credit_saved_payment_methods id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_saved_payment_methods ALTER COLUMN id SET DEFAULT nextval('public.credit_saved_payment_methods_id_seq'::regclass);


--
-- Name: credit_wage_payment_consents id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wage_payment_consents ALTER COLUMN id SET DEFAULT nextval('public.credit_wage_payment_consents_id_seq'::regclass);


--
-- Name: credit_wind_down_holders id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_holders ALTER COLUMN id SET DEFAULT nextval('public.credit_wind_down_holders_id_seq'::regclass);


--
-- Name: credit_wind_down_plans id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.credit_wind_down_plans ALTER COLUMN id SET DEFAULT nextval('public.credit_wind_down_plans_id_seq'::regclass);


--
-- Name: customer360_queue_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queue_items ALTER COLUMN id SET DEFAULT nextval('public.customer360_queue_items_id_seq'::regclass);


--
-- Name: customer360_queues id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_queues ALTER COLUMN id SET DEFAULT nextval('public.customer360_queues_id_seq'::regclass);


--
-- Name: customer360_saved_views id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer360_saved_views ALTER COLUMN id SET DEFAULT nextval('public.customer360_saved_views_id_seq'::regclass);


--
-- Name: customer_anomalies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_anomalies ALTER COLUMN id SET DEFAULT nextval('public.customer_anomalies_id_seq'::regclass);


--
-- Name: customer_event_inbox id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_event_inbox ALTER COLUMN id SET DEFAULT nextval('public.customer_event_inbox_id_seq'::regclass);


--
-- Name: customer_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_events ALTER COLUMN id SET DEFAULT nextval('public.customer_events_id_seq'::regclass);


--
-- Name: customer_identity_signals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_identity_signals ALTER COLUMN id SET DEFAULT nextval('public.customer_identity_signals_id_seq'::regclass);


--
-- Name: customer_link_reviews id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_link_reviews ALTER COLUMN id SET DEFAULT nextval('public.customer_link_reviews_id_seq'::regclass);


--
-- Name: customer_playbook_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.customer_playbook_runs ALTER COLUMN id SET DEFAULT nextval('public.customer_playbook_runs_id_seq'::regclass);


--
-- Name: delegation_grants id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delegation_grants ALTER COLUMN id SET DEFAULT nextval('public.delegation_grants_id_seq'::regclass);


--
-- Name: delivery_activity id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_activity ALTER COLUMN id SET DEFAULT nextval('public.delivery_activity_id_seq'::regclass);


--
-- Name: delivery_assignment_reservations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_assignment_reservations ALTER COLUMN id SET DEFAULT nextval('public.delivery_assignment_reservations_id_seq'::regclass);


--
-- Name: delivery_dispatch_attempts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_dispatch_attempts ALTER COLUMN id SET DEFAULT nextval('public.delivery_dispatch_attempts_id_seq'::regclass);


--
-- Name: delivery_driver_disputes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_disputes ALTER COLUMN id SET DEFAULT nextval('public.delivery_driver_disputes_id_seq'::regclass);


--
-- Name: delivery_driver_payout_external_evidence id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payout_external_evidence ALTER COLUMN id SET DEFAULT nextval('public.delivery_driver_payout_external_evidence_id_seq'::regclass);


--
-- Name: delivery_driver_payouts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_payouts ALTER COLUMN id SET DEFAULT nextval('public.delivery_driver_payouts_id_seq'::regclass);


--
-- Name: delivery_driver_shifts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_shifts ALTER COLUMN id SET DEFAULT nextval('public.delivery_driver_shifts_id_seq'::regclass);


--
-- Name: delivery_driver_weekly_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_driver_weekly_reports ALTER COLUMN id SET DEFAULT nextval('public.delivery_driver_weekly_reports_id_seq'::regclass);


--
-- Name: delivery_eta_snapshots id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_eta_snapshots ALTER COLUMN id SET DEFAULT nextval('public.delivery_eta_snapshots_id_seq'::regclass);


--
-- Name: delivery_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_events ALTER COLUMN id SET DEFAULT nextval('public.delivery_events_id_seq'::regclass);


--
-- Name: delivery_extras id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_extras ALTER COLUMN id SET DEFAULT nextval('public.delivery_extras_id_seq'::regclass);


--
-- Name: delivery_geofence_observations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_geofence_observations ALTER COLUMN id SET DEFAULT nextval('public.delivery_geofence_observations_id_seq'::regclass);


--
-- Name: delivery_geofences id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_geofences ALTER COLUMN id SET DEFAULT nextval('public.delivery_geofences_id_seq'::regclass);


--
-- Name: delivery_issues id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_issues ALTER COLUMN id SET DEFAULT nextval('public.delivery_issues_id_seq'::regclass);


--
-- Name: delivery_job_declines id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_declines ALTER COLUMN id SET DEFAULT nextval('public.delivery_job_declines_id_seq'::regclass);


--
-- Name: delivery_job_piece_conditions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_piece_conditions ALTER COLUMN id SET DEFAULT nextval('public.delivery_job_piece_conditions_id_seq'::regclass);


--
-- Name: delivery_job_stops id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_job_stops ALTER COLUMN id SET DEFAULT nextval('public.delivery_job_stops_id_seq'::regclass);


--
-- Name: delivery_jobs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_jobs ALTER COLUMN id SET DEFAULT nextval('public.delivery_jobs_id_seq'::regclass);


--
-- Name: delivery_location_points id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_location_points ALTER COLUMN id SET DEFAULT nextval('public.delivery_location_points_id_seq'::regclass);


--
-- Name: delivery_orders id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_orders ALTER COLUMN id SET DEFAULT nextval('public.delivery_orders_id_seq'::regclass);


--
-- Name: delivery_payment_attempts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_attempts ALTER COLUMN id SET DEFAULT nextval('public.delivery_payment_attempts_id_seq'::regclass);


--
-- Name: delivery_payment_refunds id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payment_refunds ALTER COLUMN id SET DEFAULT nextval('public.delivery_payment_refunds_id_seq'::regclass);


--
-- Name: delivery_payments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payments ALTER COLUMN id SET DEFAULT nextval('public.delivery_payments_id_seq'::regclass);


--
-- Name: delivery_payout_adjustments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_payout_adjustments ALTER COLUMN id SET DEFAULT nextval('public.delivery_payout_adjustments_id_seq'::regclass);


--
-- Name: delivery_proofs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_proofs ALTER COLUMN id SET DEFAULT nextval('public.delivery_proofs_id_seq'::regclass);


--
-- Name: delivery_quotes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_quotes ALTER COLUMN id SET DEFAULT nextval('public.delivery_quotes_id_seq'::regclass);


--
-- Name: delivery_redelivery_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_redelivery_requests ALTER COLUMN id SET DEFAULT nextval('public.delivery_redelivery_requests_id_seq'::regclass);


--
-- Name: delivery_reschedule_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_reschedule_requests ALTER COLUMN id SET DEFAULT nextval('public.delivery_reschedule_requests_id_seq'::regclass);


--
-- Name: delivery_returns id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_returns ALTER COLUMN id SET DEFAULT nextval('public.delivery_returns_id_seq'::regclass);


--
-- Name: delivery_scan_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_scan_events ALTER COLUMN id SET DEFAULT nextval('public.delivery_scan_events_id_seq'::regclass);


--
-- Name: delivery_telematics_connections id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_telematics_connections ALTER COLUMN id SET DEFAULT nextval('public.delivery_telematics_connections_id_seq'::regclass);


--
-- Name: delivery_tracking_assignments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_assignments ALTER COLUMN id SET DEFAULT nextval('public.delivery_tracking_assignments_id_seq'::regclass);


--
-- Name: delivery_tracking_consent id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_consent ALTER COLUMN id SET DEFAULT nextval('public.delivery_tracking_consent_id_seq'::regclass);


--
-- Name: delivery_tracking_devices id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_devices ALTER COLUMN id SET DEFAULT nextval('public.delivery_tracking_devices_id_seq'::regclass);


--
-- Name: delivery_tracking_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_events ALTER COLUMN id SET DEFAULT nextval('public.delivery_tracking_events_id_seq'::regclass);


--
-- Name: delivery_tracking_links id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_tracking_links ALTER COLUMN id SET DEFAULT nextval('public.delivery_tracking_links_id_seq'::regclass);


--
-- Name: delivery_vehicles id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.delivery_vehicles ALTER COLUMN id SET DEFAULT nextval('public.delivery_vehicles_id_seq'::regclass);


--
-- Name: demand_taxonomy_nodes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_taxonomy_nodes ALTER COLUMN id SET DEFAULT nextval('public.demand_taxonomy_nodes_id_seq'::regclass);


--
-- Name: demand_taxonomy_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.demand_taxonomy_rules ALTER COLUMN id SET DEFAULT nextval('public.demand_taxonomy_rules_id_seq'::regclass);


--
-- Name: direct_calendar_audit_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_audit_history ALTER COLUMN id SET DEFAULT nextval('public.direct_calendar_audit_history_id_seq'::regclass);


--
-- Name: direct_calendar_blocks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_blocks ALTER COLUMN id SET DEFAULT nextval('public.direct_calendar_blocks_id_seq'::regclass);


--
-- Name: direct_calendar_reminder_deliveries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_calendar_reminder_deliveries ALTER COLUMN id SET DEFAULT nextval('public.direct_calendar_reminder_deliveries_id_seq'::regclass);


--
-- Name: direct_catalog_audit_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_catalog_audit_events ALTER COLUMN id SET DEFAULT nextval('public.direct_catalog_audit_events_id_seq'::regclass);


--
-- Name: direct_customer_locations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_customer_locations ALTER COLUMN id SET DEFAULT nextval('public.direct_customer_locations_id_seq'::regclass);


--
-- Name: direct_quote_lookup_challenges id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_quote_lookup_challenges ALTER COLUMN id SET DEFAULT nextval('public.direct_quote_lookup_challenges_id_seq'::regclass);


--
-- Name: direct_request_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_request_events ALTER COLUMN id SET DEFAULT nextval('public.direct_request_events_id_seq'::regclass);


--
-- Name: direct_request_messages id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_request_messages ALTER COLUMN id SET DEFAULT nextval('public.direct_request_messages_id_seq'::regclass);


--
-- Name: direct_service_profiles id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.direct_service_profiles ALTER COLUMN id SET DEFAULT nextval('public.direct_service_profiles_id_seq'::regclass);


--
-- Name: discount_codes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discount_codes ALTER COLUMN id SET DEFAULT nextval('public.discount_codes_id_seq'::regclass);


--
-- Name: discover_search_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.discover_search_log ALTER COLUMN id SET DEFAULT nextval('public.discover_search_log_id_seq'::regclass);


--
-- Name: display_pairings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.display_pairings ALTER COLUMN id SET DEFAULT nextval('public.display_pairings_id_seq'::regclass);


--
-- Name: disputes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.disputes ALTER COLUMN id SET DEFAULT nextval('public.disputes_id_seq'::regclass);


--
-- Name: driver_documents id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.driver_documents ALTER COLUMN id SET DEFAULT nextval('public.driver_documents_id_seq'::regclass);


--
-- Name: email_digest_queue id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_digest_queue ALTER COLUMN id SET DEFAULT nextval('public.email_digest_queue_id_seq'::regclass);


--
-- Name: email_unsubscribe_tokens id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.email_unsubscribe_tokens ALTER COLUMN id SET DEFAULT nextval('public.email_unsubscribe_tokens_id_seq'::regclass);


--
-- Name: encryption_rotation_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.encryption_rotation_runs ALTER COLUMN id SET DEFAULT nextval('public.encryption_rotation_runs_id_seq'::regclass);


--
-- Name: enforcement_actions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_actions ALTER COLUMN id SET DEFAULT nextval('public.enforcement_actions_id_seq'::regclass);


--
-- Name: enforcement_appeals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_appeals ALTER COLUMN id SET DEFAULT nextval('public.enforcement_appeals_id_seq'::regclass);


--
-- Name: enforcement_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.enforcement_audit_log ALTER COLUMN id SET DEFAULT nextval('public.enforcement_audit_log_id_seq'::regclass);


--
-- Name: entity_intents id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_intents ALTER COLUMN id SET DEFAULT nextval('public.entity_intents_id_seq'::regclass);


--
-- Name: entity_links id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.entity_links ALTER COLUMN id SET DEFAULT nextval('public.entity_links_id_seq'::regclass);


--
-- Name: expenses id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.expenses ALTER COLUMN id SET DEFAULT nextval('public.expenses_id_seq'::regclass);


--
-- Name: external_refund_attempts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.external_refund_attempts ALTER COLUMN id SET DEFAULT nextval('public.external_refund_attempts_id_seq'::regclass);


--
-- Name: feature_flags id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.feature_flags ALTER COLUMN id SET DEFAULT nextval('public.feature_flags_id_seq'::regclass);


--
-- Name: fee_change_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_change_log ALTER COLUMN id SET DEFAULT nextval('public.fee_change_log_id_seq'::regclass);


--
-- Name: fee_config id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_config ALTER COLUMN id SET DEFAULT nextval('public.fee_config_id_seq'::regclass);


--
-- Name: fee_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.fee_rules ALTER COLUMN id SET DEFAULT nextval('public.fee_rules_id_seq'::regclass);


--
-- Name: food_card_payment_intents id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_card_payment_intents ALTER COLUMN id SET DEFAULT nextval('public.food_card_payment_intents_id_seq'::regclass);


--
-- Name: food_credit_disputes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_disputes ALTER COLUMN id SET DEFAULT nextval('public.food_credit_disputes_id_seq'::regclass);


--
-- Name: food_credit_fraud_signals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_fraud_signals ALTER COLUMN id SET DEFAULT nextval('public.food_credit_fraud_signals_id_seq'::regclass);


--
-- Name: food_credit_refunds id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_credit_refunds ALTER COLUMN id SET DEFAULT nextval('public.food_credit_refunds_id_seq'::regclass);


--
-- Name: food_customer_favorite_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_favorite_items ALTER COLUMN id SET DEFAULT nextval('public.food_customer_favorite_items_id_seq'::regclass);


--
-- Name: food_customer_wallet_accounts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_accounts ALTER COLUMN id SET DEFAULT nextval('public.food_customer_wallet_accounts_id_seq'::regclass);


--
-- Name: food_customer_wallet_ledger id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_ledger ALTER COLUMN id SET DEFAULT nextval('public.food_customer_wallet_ledger_id_seq'::regclass);


--
-- Name: food_customer_wallet_load_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_load_requests ALTER COLUMN id SET DEFAULT nextval('public.food_customer_wallet_load_requests_id_seq'::regclass);


--
-- Name: food_customer_wallet_operator_audit_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_customer_wallet_operator_audit_events ALTER COLUMN id SET DEFAULT nextval('public.food_customer_wallet_operator_audit_events_id_seq'::regclass);


--
-- Name: food_loyalty_accounts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_loyalty_accounts ALTER COLUMN id SET DEFAULT nextval('public.food_loyalty_accounts_id_seq'::regclass);


--
-- Name: food_loyalty_ledger id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_loyalty_ledger ALTER COLUMN id SET DEFAULT nextval('public.food_loyalty_ledger_id_seq'::regclass);


--
-- Name: food_menu_categories id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_menu_categories ALTER COLUMN id SET DEFAULT nextval('public.food_menu_categories_id_seq'::regclass);


--
-- Name: food_menu_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_menu_items ALTER COLUMN id SET DEFAULT nextval('public.food_menu_items_id_seq'::regclass);


--
-- Name: food_modifier_groups id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_modifier_groups ALTER COLUMN id SET DEFAULT nextval('public.food_modifier_groups_id_seq'::regclass);


--
-- Name: food_modifiers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_modifiers ALTER COLUMN id SET DEFAULT nextval('public.food_modifiers_id_seq'::regclass);


--
-- Name: food_order_item_modifiers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_item_modifiers ALTER COLUMN id SET DEFAULT nextval('public.food_order_item_modifiers_id_seq'::regclass);


--
-- Name: food_order_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_order_items ALTER COLUMN id SET DEFAULT nextval('public.food_order_items_id_seq'::regclass);


--
-- Name: food_orders id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_orders ALTER COLUMN id SET DEFAULT nextval('public.food_orders_id_seq'::regclass);


--
-- Name: food_restaurant_customer_messages id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_customer_messages ALTER COLUMN id SET DEFAULT nextval('public.food_restaurant_customer_messages_id_seq'::regclass);


--
-- Name: food_restaurant_promotions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_promotions ALTER COLUMN id SET DEFAULT nextval('public.food_restaurant_promotions_id_seq'::regclass);


--
-- Name: food_restaurant_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurant_reports ALTER COLUMN id SET DEFAULT nextval('public.food_restaurant_reports_id_seq'::regclass);


--
-- Name: food_restaurants id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_restaurants ALTER COLUMN id SET DEFAULT nextval('public.food_restaurants_id_seq'::regclass);


--
-- Name: food_reviews id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.food_reviews ALTER COLUMN id SET DEFAULT nextval('public.food_reviews_id_seq'::regclass);


--
-- Name: franchise_activity_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_activity_log ALTER COLUMN id SET DEFAULT nextval('public.franchise_activity_log_id_seq'::regclass);


--
-- Name: franchise_application_checklist_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_checklist_items ALTER COLUMN id SET DEFAULT nextval('public.franchise_application_checklist_items_id_seq'::regclass);


--
-- Name: franchise_application_notes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_application_notes ALTER COLUMN id SET DEFAULT nextval('public.franchise_application_notes_id_seq'::regclass);


--
-- Name: franchise_location_agreements id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_location_agreements ALTER COLUMN id SET DEFAULT nextval('public.franchise_location_agreements_id_seq'::regclass);


--
-- Name: franchise_marketing_fee_accruals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_marketing_fee_accruals ALTER COLUMN id SET DEFAULT nextval('public.franchise_marketing_fee_accruals_id_seq'::regclass);


--
-- Name: franchise_programs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_programs ALTER COLUMN id SET DEFAULT nextval('public.franchise_programs_id_seq'::regclass);


--
-- Name: franchise_royalty_failures id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.franchise_royalty_failures ALTER COLUMN id SET DEFAULT nextval('public.franchise_royalty_failures_id_seq'::regclass);


--
-- Name: frequently_bought_together id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.frequently_bought_together ALTER COLUMN id SET DEFAULT nextval('public.frequently_bought_together_id_seq'::regclass);


--
-- Name: geo_postal_centroids id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.geo_postal_centroids ALTER COLUMN id SET DEFAULT nextval('public.geo_postal_centroids_id_seq'::regclass);


--
-- Name: goals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.goals ALTER COLUMN id SET DEFAULT nextval('public.goals_id_seq'::regclass);


--
-- Name: growth_age_verification_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_age_verification_events ALTER COLUMN id SET DEFAULT nextval('public.growth_age_verification_events_id_seq'::regclass);


--
-- Name: growth_anomaly_flags id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_anomaly_flags ALTER COLUMN id SET DEFAULT nextval('public.growth_anomaly_flags_id_seq'::regclass);


--
-- Name: growth_clusters id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_clusters ALTER COLUMN id SET DEFAULT nextval('public.growth_clusters_id_seq'::regclass);


--
-- Name: growth_consent_audit_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_consent_audit_runs ALTER COLUMN id SET DEFAULT nextval('public.growth_consent_audit_runs_id_seq'::regclass);


--
-- Name: growth_erasure_queue id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_erasure_queue ALTER COLUMN id SET DEFAULT nextval('public.growth_erasure_queue_id_seq'::regclass);


--
-- Name: growth_financing_prequalifications id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_financing_prequalifications ALTER COLUMN id SET DEFAULT nextval('public.growth_financing_prequalifications_id_seq'::regclass);


--
-- Name: growth_ops_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_ops_runs ALTER COLUMN id SET DEFAULT nextval('public.growth_ops_runs_id_seq'::regclass);


--
-- Name: growth_programs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_programs ALTER COLUMN id SET DEFAULT nextval('public.growth_programs_id_seq'::regclass);


--
-- Name: growth_rollup_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_rollup_runs ALTER COLUMN id SET DEFAULT nextval('public.growth_rollup_runs_id_seq'::regclass);


--
-- Name: growth_segment_versions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_segment_versions ALTER COLUMN id SET DEFAULT nextval('public.growth_segment_versions_id_seq'::regclass);


--
-- Name: growth_segments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_segments ALTER COLUMN id SET DEFAULT nextval('public.growth_segments_id_seq'::regclass);


--
-- Name: growth_suggestion_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.growth_suggestion_runs ALTER COLUMN id SET DEFAULT nextval('public.growth_suggestion_runs_id_seq'::regclass);


--
-- Name: guest_profile_chat_messages id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guest_profile_chat_messages ALTER COLUMN id SET DEFAULT nextval('public.guest_profile_chat_messages_id_seq'::regclass);


--
-- Name: guide_submissions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guide_submissions ALTER COLUMN id SET DEFAULT nextval('public.guide_submissions_id_seq'::regclass);


--
-- Name: guide_view_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.guide_view_events ALTER COLUMN id SET DEFAULT nextval('public.guide_view_events_id_seq'::regclass);


--
-- Name: helper_availability id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_availability ALTER COLUMN id SET DEFAULT nextval('public.helper_availability_id_seq'::regclass);


--
-- Name: helper_availability_overrides id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_availability_overrides ALTER COLUMN id SET DEFAULT nextval('public.helper_availability_overrides_id_seq'::regclass);


--
-- Name: helper_cancellation_policies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_cancellation_policies ALTER COLUMN id SET DEFAULT nextval('public.helper_cancellation_policies_id_seq'::regclass);


--
-- Name: helper_chat_monitoring id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_chat_monitoring ALTER COLUMN id SET DEFAULT nextval('public.helper_chat_monitoring_id_seq'::regclass);


--
-- Name: helper_credential_removals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_credential_removals ALTER COLUMN id SET DEFAULT nextval('public.helper_credential_removals_id_seq'::regclass);


--
-- Name: helper_faqs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_faqs ALTER COLUMN id SET DEFAULT nextval('public.helper_faqs_id_seq'::regclass);


--
-- Name: helper_gallery id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_gallery ALTER COLUMN id SET DEFAULT nextval('public.helper_gallery_id_seq'::regclass);


--
-- Name: helper_payment_policy_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_payment_policy_history ALTER COLUMN id SET DEFAULT nextval('public.helper_payment_policy_history_id_seq'::regclass);


--
-- Name: helper_policies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_policies ALTER COLUMN id SET DEFAULT nextval('public.helper_policies_id_seq'::regclass);


--
-- Name: helper_portfolio_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_portfolio_events ALTER COLUMN id SET DEFAULT nextval('public.helper_portfolio_events_id_seq'::regclass);


--
-- Name: helper_products id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_products ALTER COLUMN id SET DEFAULT nextval('public.helper_products_id_seq'::regclass);


--
-- Name: helper_profiles id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_profiles ALTER COLUMN id SET DEFAULT nextval('public.helper_profiles_id_seq'::regclass);


--
-- Name: helper_services id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_services ALTER COLUMN id SET DEFAULT nextval('public.helper_services_id_seq'::regclass);


--
-- Name: helper_skills id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.helper_skills ALTER COLUMN id SET DEFAULT nextval('public.helper_skills_id_seq'::regclass);


--
-- Name: home_tasks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.home_tasks ALTER COLUMN id SET DEFAULT nextval('public.home_tasks_id_seq'::regclass);


--
-- Name: identity_verifications id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.identity_verifications ALTER COLUMN id SET DEFAULT nextval('public.identity_verifications_id_seq'::regclass);


--
-- Name: incident_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_log ALTER COLUMN id SET DEFAULT nextval('public.incident_log_id_seq'::regclass);


--
-- Name: incident_notes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.incident_notes ALTER COLUMN id SET DEFAULT nextval('public.incident_notes_id_seq'::regclass);


--
-- Name: inventory_allocations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_allocations ALTER COLUMN id SET DEFAULT nextval('public.inventory_allocations_id_seq'::regclass);


--
-- Name: inventory_receipts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.inventory_receipts ALTER COLUMN id SET DEFAULT nextval('public.inventory_receipts_id_seq'::regclass);


--
-- Name: investigation_access_grants id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investigation_access_grants ALTER COLUMN id SET DEFAULT nextval('public.investigation_access_grants_id_seq'::regclass);


--
-- Name: investment_ledger_entries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.investment_ledger_entries ALTER COLUMN id SET DEFAULT nextval('public.investment_ledger_entries_id_seq'::regclass);


--
-- Name: invoice_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_audit_log ALTER COLUMN id SET DEFAULT nextval('public.invoice_audit_log_id_seq'::regclass);


--
-- Name: invoice_delivery_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_delivery_log ALTER COLUMN id SET DEFAULT nextval('public.invoice_delivery_log_id_seq'::regclass);


--
-- Name: invoice_idempotency_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.invoice_idempotency_log ALTER COLUMN id SET DEFAULT nextval('public.invoice_idempotency_log_id_seq'::regclass);


--
-- Name: job_credit_payments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_credit_payments ALTER COLUMN id SET DEFAULT nextval('public.job_credit_payments_id_seq'::regclass);


--
-- Name: job_payment_reauthorizations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_payment_reauthorizations ALTER COLUMN id SET DEFAULT nextval('public.job_payment_reauthorizations_id_seq'::regclass);


--
-- Name: job_rail_switch_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_rail_switch_requests ALTER COLUMN id SET DEFAULT nextval('public.job_rail_switch_requests_id_seq'::regclass);


--
-- Name: job_tips id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_tips ALTER COLUMN id SET DEFAULT nextval('public.job_tips_id_seq'::regclass);


--
-- Name: job_user_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.job_user_reports ALTER COLUMN id SET DEFAULT nextval('public.job_user_reports_id_seq'::regclass);


--
-- Name: knowledge_base_search_index id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.knowledge_base_search_index ALTER COLUMN id SET DEFAULT nextval('public.knowledge_base_search_index_id_seq'::regclass);


--
-- Name: lead_quotes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lead_quotes ALTER COLUMN id SET DEFAULT nextval('public.lead_quotes_id_seq'::regclass);


--
-- Name: learn_marketplace_clicks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.learn_marketplace_clicks ALTER COLUMN id SET DEFAULT nextval('public.learn_marketplace_clicks_id_seq'::regclass);


--
-- Name: lender_agreement_signatures id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_agreement_signatures ALTER COLUMN id SET DEFAULT nextval('public.lender_agreement_signatures_id_seq'::regclass);


--
-- Name: lender_audit_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_audit_events ALTER COLUMN id SET DEFAULT nextval('public.lender_audit_events_id_seq'::regclass);


--
-- Name: lender_payout_sweep_failures id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.lender_payout_sweep_failures ALTER COLUMN id SET DEFAULT nextval('public.lender_payout_sweep_failures_id_seq'::regclass);


--
-- Name: licenses_lookup id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.licenses_lookup ALTER COLUMN id SET DEFAULT nextval('public.licenses_lookup_id_seq'::regclass);


--
-- Name: life_habits id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.life_habits ALTER COLUMN id SET DEFAULT nextval('public.life_habits_id_seq'::regclass);


--
-- Name: login_agreements id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.login_agreements ALTER COLUMN id SET DEFAULT nextval('public.login_agreements_id_seq'::regclass);


--
-- Name: logistics_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_audit_log ALTER COLUMN id SET DEFAULT nextval('public.logistics_audit_log_id_seq'::regclass);


--
-- Name: logistics_buyer_quotes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_buyer_quotes ALTER COLUMN id SET DEFAULT nextval('public.logistics_buyer_quotes_id_seq'::regclass);


--
-- Name: logistics_campaign_approval_decisions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_campaign_approval_decisions ALTER COLUMN id SET DEFAULT nextval('public.logistics_campaign_approval_decisions_id_seq'::regclass);


--
-- Name: logistics_claims id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_claims ALTER COLUMN id SET DEFAULT nextval('public.logistics_claims_id_seq'::regclass);


--
-- Name: logistics_fresh_auth_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_fresh_auth_events ALTER COLUMN id SET DEFAULT nextval('public.logistics_fresh_auth_events_id_seq'::regclass);


--
-- Name: logistics_internal_access_credentials id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_internal_access_credentials ALTER COLUMN id SET DEFAULT nextval('public.logistics_internal_access_credentials_id_seq'::regclass);


--
-- Name: logistics_lanes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_lanes ALTER COLUMN id SET DEFAULT nextval('public.logistics_lanes_id_seq'::regclass);


--
-- Name: logistics_payment_attempts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_payment_attempts ALTER COLUMN id SET DEFAULT nextval('public.logistics_payment_attempts_id_seq'::regclass);


--
-- Name: logistics_reconciliation_queue id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_reconciliation_queue ALTER COLUMN id SET DEFAULT nextval('public.logistics_reconciliation_queue_id_seq'::regclass);


--
-- Name: logistics_recurring_procurement_programs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_recurring_procurement_programs ALTER COLUMN id SET DEFAULT nextval('public.logistics_recurring_procurement_programs_id_seq'::regclass);


--
-- Name: logistics_recurring_routes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_recurring_routes ALTER COLUMN id SET DEFAULT nextval('public.logistics_recurring_routes_id_seq'::regclass);


--
-- Name: logistics_refund_cases id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_cases ALTER COLUMN id SET DEFAULT nextval('public.logistics_refund_cases_id_seq'::regclass);


--
-- Name: logistics_refund_decisions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_refund_decisions ALTER COLUMN id SET DEFAULT nextval('public.logistics_refund_decisions_id_seq'::regclass);


--
-- Name: logistics_return_cases id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_return_cases ALTER COLUMN id SET DEFAULT nextval('public.logistics_return_cases_id_seq'::regclass);


--
-- Name: logistics_review_exceptions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_review_exceptions ALTER COLUMN id SET DEFAULT nextval('public.logistics_review_exceptions_id_seq'::regclass);


--
-- Name: logistics_stripe_webhook_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.logistics_stripe_webhook_events ALTER COLUMN id SET DEFAULT nextval('public.logistics_stripe_webhook_events_id_seq'::regclass);


--
-- Name: main_app_data_export_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_data_export_requests ALTER COLUMN id SET DEFAULT nextval('public.main_app_data_export_requests_id_seq'::regclass);


--
-- Name: main_app_payment_disputes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_disputes ALTER COLUMN id SET DEFAULT nextval('public.main_app_payment_disputes_id_seq'::regclass);


--
-- Name: main_app_payment_request_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_request_events ALTER COLUMN id SET DEFAULT nextval('public.main_app_payment_request_events_id_seq'::regclass);


--
-- Name: main_app_payment_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payment_requests ALTER COLUMN id SET DEFAULT nextval('public.main_app_payment_requests_id_seq'::regclass);


--
-- Name: main_app_payout_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_payout_requests ALTER COLUMN id SET DEFAULT nextval('public.main_app_payout_requests_id_seq'::regclass);


--
-- Name: main_app_user_vouchers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.main_app_user_vouchers ALTER COLUMN id SET DEFAULT nextval('public.main_app_user_vouchers_id_seq'::regclass);


--
-- Name: marketing_contact_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketing_contact_log ALTER COLUMN id SET DEFAULT nextval('public.marketing_contact_log_id_seq'::regclass);


--
-- Name: marketplace_credit_allocations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_credit_allocations ALTER COLUMN id SET DEFAULT nextval('public.marketplace_credit_allocations_id_seq'::regclass);


--
-- Name: marketplace_manual_payments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_manual_payments ALTER COLUMN id SET DEFAULT nextval('public.marketplace_manual_payments_id_seq'::regclass);


--
-- Name: marketplace_order_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_order_items ALTER COLUMN id SET DEFAULT nextval('public.marketplace_order_items_id_seq'::regclass);


--
-- Name: marketplace_orders id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_orders ALTER COLUMN id SET DEFAULT nextval('public.marketplace_orders_id_seq'::regclass);


--
-- Name: marketplace_product_skills id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_product_skills ALTER COLUMN id SET DEFAULT nextval('public.marketplace_product_skills_id_seq'::regclass);


--
-- Name: marketplace_suborders id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_suborders ALTER COLUMN id SET DEFAULT nextval('public.marketplace_suborders_id_seq'::regclass);


--
-- Name: marketplace_transaction_refunds id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transaction_refunds ALTER COLUMN id SET DEFAULT nextval('public.marketplace_transaction_refunds_id_seq'::regclass);


--
-- Name: marketplace_transactions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.marketplace_transactions ALTER COLUMN id SET DEFAULT nextval('public.marketplace_transactions_id_seq'::regclass);


--
-- Name: markets id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.markets ALTER COLUMN id SET DEFAULT nextval('public.markets_id_seq'::regclass);


--
-- Name: markup_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.markup_rules ALTER COLUMN id SET DEFAULT nextval('public.markup_rules_id_seq'::regclass);


--
-- Name: membership_permission_overrides id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.membership_permission_overrides ALTER COLUMN id SET DEFAULT nextval('public.membership_permission_overrides_id_seq'::regclass);


--
-- Name: message_deletion_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_deletion_log ALTER COLUMN id SET DEFAULT nextval('public.message_deletion_log_id_seq'::regclass);


--
-- Name: message_notification_outbox id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_notification_outbox ALTER COLUMN id SET DEFAULT nextval('public.message_notification_outbox_id_seq'::regclass);


--
-- Name: message_reactions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.message_reactions ALTER COLUMN id SET DEFAULT nextval('public.message_reactions_id_seq'::regclass);


--
-- Name: metric_alert_fires id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_fires ALTER COLUMN id SET DEFAULT nextval('public.metric_alert_fires_id_seq'::regclass);


--
-- Name: metric_alert_observations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_alert_observations ALTER COLUMN id SET DEFAULT nextval('public.metric_alert_observations_id_seq'::regclass);


--
-- Name: metric_daily_snapshots id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_daily_snapshots ALTER COLUMN id SET DEFAULT nextval('public.metric_daily_snapshots_id_seq'::regclass);


--
-- Name: metric_snapshot_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.metric_snapshot_runs ALTER COLUMN id SET DEFAULT nextval('public.metric_snapshot_runs_id_seq'::regclass);


--
-- Name: mobile_offline_actions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mobile_offline_actions ALTER COLUMN id SET DEFAULT nextval('public.mobile_offline_actions_id_seq'::regclass);


--
-- Name: mode_platform_approvals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_approvals ALTER COLUMN id SET DEFAULT nextval('public.mode_platform_approvals_id_seq'::regclass);


--
-- Name: mode_platform_policy_revisions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mode_platform_policy_revisions ALTER COLUMN id SET DEFAULT nextval('public.mode_platform_policy_revisions_id_seq'::regclass);


--
-- Name: moderation_queue id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.moderation_queue ALTER COLUMN id SET DEFAULT nextval('public.moderation_queue_id_seq'::regclass);


--
-- Name: money_movement_approvals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.money_movement_approvals ALTER COLUMN id SET DEFAULT nextval('public.money_movement_approvals_id_seq'::regclass);


--
-- Name: msg_notify_away_reply_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.msg_notify_away_reply_log ALTER COLUMN id SET DEFAULT nextval('public.msg_notify_away_reply_log_id_seq'::regclass);


--
-- Name: mv_refresh_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.mv_refresh_log ALTER COLUMN id SET DEFAULT nextval('public.mv_refresh_log_id_seq'::regclass);


--
-- Name: newsletter_subscribers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.newsletter_subscribers ALTER COLUMN id SET DEFAULT nextval('public.newsletter_subscribers_id_seq'::regclass);


--
-- Name: notification_preferences id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notification_preferences ALTER COLUMN id SET DEFAULT nextval('public.notification_preferences_id_seq'::regclass);


--
-- Name: notifications id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.notifications ALTER COLUMN id SET DEFAULT nextval('public.notifications_id_seq'::regclass);


--
-- Name: offer_campaign_deliveries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_deliveries ALTER COLUMN id SET DEFAULT nextval('public.offer_campaign_deliveries_id_seq'::regclass);


--
-- Name: offer_campaign_recipients id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaign_recipients ALTER COLUMN id SET DEFAULT nextval('public.offer_campaign_recipients_id_seq'::regclass);


--
-- Name: offer_campaigns id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_campaigns ALTER COLUMN id SET DEFAULT nextval('public.offer_campaigns_id_seq'::regclass);


--
-- Name: offer_feedback_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_feedback_events ALTER COLUMN id SET DEFAULT nextval('public.offer_feedback_events_id_seq'::regclass);


--
-- Name: offer_pair_penalties id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_pair_penalties ALTER COLUMN id SET DEFAULT nextval('public.offer_pair_penalties_id_seq'::regclass);


--
-- Name: offer_suggestions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offer_suggestions ALTER COLUMN id SET DEFAULT nextval('public.offer_suggestions_id_seq'::regclass);


--
-- Name: offers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.offers ALTER COLUMN id SET DEFAULT nextval('public.offers_id_seq'::regclass);


--
-- Name: one_truth_pair_confirmations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.one_truth_pair_confirmations ALTER COLUMN id SET DEFAULT nextval('public.one_truth_pair_confirmations_id_seq'::regclass);


--
-- Name: ops_runbook_versions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ops_runbook_versions ALTER COLUMN id SET DEFAULT nextval('public.ops_runbook_versions_id_seq'::regclass);


--
-- Name: ops_runbooks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ops_runbooks ALTER COLUMN id SET DEFAULT nextval('public.ops_runbooks_id_seq'::regclass);


--
-- Name: order_action_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_action_log ALTER COLUMN id SET DEFAULT nextval('public.order_action_log_id_seq'::regclass);


--
-- Name: order_discount_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.order_discount_history ALTER COLUMN id SET DEFAULT nextval('public.order_discount_history_id_seq'::regclass);


--
-- Name: owner_payment_methods id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.owner_payment_methods ALTER COLUMN id SET DEFAULT nextval('public.owner_payment_methods_id_seq'::regclass);


--
-- Name: oxsteed_credit_accounts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_accounts ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_credit_accounts_id_seq'::regclass);


--
-- Name: oxsteed_credit_audit_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_audit_events ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_credit_audit_events_id_seq'::regclass);


--
-- Name: oxsteed_credit_currency_quotes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_currency_quotes ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_credit_currency_quotes_id_seq'::regclass);


--
-- Name: oxsteed_credit_direction_freezes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_direction_freezes ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_credit_direction_freezes_id_seq'::regclass);


--
-- Name: oxsteed_credit_partner_ledgers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partner_ledgers ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_credit_partner_ledgers_id_seq'::regclass);


--
-- Name: oxsteed_credit_partners id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_partners ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_credit_partners_id_seq'::regclass);


--
-- Name: oxsteed_credit_reserve_funding_requirements id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reserve_funding_requirements ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_credit_reserve_funding_requirements_id_seq'::regclass);


--
-- Name: oxsteed_credit_reserve_policies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_reserve_policies ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_credit_reserve_policies_id_seq'::regclass);


--
-- Name: oxsteed_credit_transaction_entries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_credit_transaction_entries ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_credit_transaction_entries_id_seq'::regclass);


--
-- Name: oxsteed_funding_instructions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.oxsteed_funding_instructions ALTER COLUMN id SET DEFAULT nextval('public.oxsteed_funding_instructions_id_seq'::regclass);


--
-- Name: partner_feed_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_feed_runs ALTER COLUMN id SET DEFAULT nextval('public.partner_feed_runs_id_seq'::regclass);


--
-- Name: partner_feeds id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.partner_feeds ALTER COLUMN id SET DEFAULT nextval('public.partner_feeds_id_seq'::regclass);


--
-- Name: password_reset_attempts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.password_reset_attempts ALTER COLUMN id SET DEFAULT nextval('public.password_reset_attempts_id_seq'::regclass);


--
-- Name: payment_refund_attempts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payment_refund_attempts ALTER COLUMN id SET DEFAULT nextval('public.payment_refund_attempts_id_seq'::regclass);


--
-- Name: payments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.payments ALTER COLUMN id SET DEFAULT nextval('public.payments_id_seq'::regclass);


--
-- Name: planned_need_cost_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_need_cost_history ALTER COLUMN id SET DEFAULT nextval('public.planned_need_cost_history_id_seq'::regclass);


--
-- Name: planned_need_templates id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_need_templates ALTER COLUMN id SET DEFAULT nextval('public.planned_need_templates_id_seq'::regclass);


--
-- Name: planned_needs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.planned_needs ALTER COLUMN id SET DEFAULT nextval('public.planned_needs_id_seq'::regclass);


--
-- Name: plans id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.plans ALTER COLUMN id SET DEFAULT nextval('public.plans_id_seq'::regclass);


--
-- Name: platform_config id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_config ALTER COLUMN id SET DEFAULT nextval('public.platform_config_id_seq'::regclass);


--
-- Name: platform_ledger id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_ledger ALTER COLUMN id SET DEFAULT nextval('public.platform_ledger_id_seq'::regclass);


--
-- Name: platform_settings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.platform_settings ALTER COLUMN id SET DEFAULT nextval('public.platform_settings_id_seq'::regclass);


--
-- Name: policy_notice_campaigns id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_campaigns ALTER COLUMN id SET DEFAULT nextval('public.policy_notice_campaigns_id_seq'::regclass);


--
-- Name: policy_notice_deliveries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_notice_deliveries ALTER COLUMN id SET DEFAULT nextval('public.policy_notice_deliveries_id_seq'::regclass);


--
-- Name: policy_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.policy_rules ALTER COLUMN id SET DEFAULT nextval('public.policy_rules_id_seq'::regclass);


--
-- Name: pooled_order_participants id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_order_participants ALTER COLUMN id SET DEFAULT nextval('public.pooled_order_participants_id_seq'::regclass);


--
-- Name: pooled_orders id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pooled_orders ALTER COLUMN id SET DEFAULT nextval('public.pooled_orders_id_seq'::regclass);


--
-- Name: pricing_override_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_override_log ALTER COLUMN id SET DEFAULT nextval('public.pricing_override_log_id_seq'::regclass);


--
-- Name: pricing_overrides id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_overrides ALTER COLUMN id SET DEFAULT nextval('public.pricing_overrides_id_seq'::regclass);


--
-- Name: pricing_quotes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_quotes ALTER COLUMN id SET DEFAULT nextval('public.pricing_quotes_id_seq'::regclass);


--
-- Name: pricing_rule_audit id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_rule_audit ALTER COLUMN id SET DEFAULT nextval('public.pricing_rule_audit_id_seq'::regclass);


--
-- Name: pricing_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pricing_rules ALTER COLUMN id SET DEFAULT nextval('public.pricing_rules_id_seq'::regclass);


--
-- Name: privacy_erasure_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.privacy_erasure_requests ALTER COLUMN id SET DEFAULT nextval('public.privacy_erasure_requests_id_seq'::regclass);


--
-- Name: profile_slug_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.profile_slug_history ALTER COLUMN id SET DEFAULT nextval('public.profile_slug_history_id_seq'::regclass);


--
-- Name: promo_redemption_adjustments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promo_redemption_adjustments ALTER COLUMN id SET DEFAULT nextval('public.promo_redemption_adjustments_id_seq'::regclass);


--
-- Name: promo_redemptions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promo_redemptions ALTER COLUMN id SET DEFAULT nextval('public.promo_redemptions_id_seq'::regclass);


--
-- Name: promotion_link_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.promotion_link_events ALTER COLUMN id SET DEFAULT nextval('public.promotion_link_events_id_seq'::regclass);


--
-- Name: propensity_calibration_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.propensity_calibration_reports ALTER COLUMN id SET DEFAULT nextval('public.propensity_calibration_reports_id_seq'::regclass);


--
-- Name: property_key_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_key_events ALTER COLUMN id SET DEFAULT nextval('public.property_key_events_id_seq'::regclass);


--
-- Name: property_maintenance_request_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.property_maintenance_request_events ALTER COLUMN id SET DEFAULT nextval('public.property_maintenance_request_events_id_seq'::regclass);


--
-- Name: prospect_businesses id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_businesses ALTER COLUMN id SET DEFAULT nextval('public.prospect_businesses_id_seq'::regclass);


--
-- Name: prospect_imports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_imports ALTER COLUMN id SET DEFAULT nextval('public.prospect_imports_id_seq'::regclass);


--
-- Name: prospect_suppressions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.prospect_suppressions ALTER COLUMN id SET DEFAULT nextval('public.prospect_suppressions_id_seq'::regclass);


--
-- Name: pulse_score_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.pulse_score_events ALTER COLUMN id SET DEFAULT nextval('public.pulse_score_events_id_seq'::regclass);


--
-- Name: purchase_orders id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.purchase_orders ALTER COLUMN id SET DEFAULT nextval('public.purchase_orders_id_seq'::regclass);


--
-- Name: qr_code_downloads id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_code_downloads ALTER COLUMN id SET DEFAULT nextval('public.qr_code_downloads_id_seq'::regclass);


--
-- Name: qr_codes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_codes ALTER COLUMN id SET DEFAULT nextval('public.qr_codes_id_seq'::regclass);


--
-- Name: qr_export_purchases id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.qr_export_purchases ALTER COLUMN id SET DEFAULT nextval('public.qr_export_purchases_id_seq'::regclass);


--
-- Name: queue_closure_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_closure_events ALTER COLUMN id SET DEFAULT nextval('public.queue_closure_events_id_seq'::regclass);


--
-- Name: queue_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.queue_events ALTER COLUMN id SET DEFAULT nextval('public.queue_events_id_seq'::regclass);


--
-- Name: quote_request_services id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_request_services ALTER COLUMN id SET DEFAULT nextval('public.quote_request_services_id_seq'::regclass);


--
-- Name: quote_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.quote_requests ALTER COLUMN id SET DEFAULT nextval('public.quote_requests_id_seq'::regclass);


--
-- Name: recommendation_dismissals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.recommendation_dismissals ALTER COLUMN id SET DEFAULT nextval('public.recommendation_dismissals_id_seq'::regclass);


--
-- Name: reengagement_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.reengagement_log ALTER COLUMN id SET DEFAULT nextval('public.reengagement_log_id_seq'::regclass);


--
-- Name: region_geo_source_switches id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.region_geo_source_switches ALTER COLUMN id SET DEFAULT nextval('public.region_geo_source_switches_id_seq'::regclass);


--
-- Name: release_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.release_history ALTER COLUMN id SET DEFAULT nextval('public.release_history_id_seq'::regclass);


--
-- Name: restaurant_accounting_exports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_exports ALTER COLUMN id SET DEFAULT nextval('public.restaurant_accounting_exports_id_seq'::regclass);


--
-- Name: restaurant_accounting_integrations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_accounting_integrations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_accounting_integrations_id_seq'::regclass);


--
-- Name: restaurant_announcements id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_announcements ALTER COLUMN id SET DEFAULT nextval('public.restaurant_announcements_id_seq'::regclass);


--
-- Name: restaurant_app_devices id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_app_devices ALTER COLUMN id SET DEFAULT nextval('public.restaurant_app_devices_id_seq'::regclass);


--
-- Name: restaurant_audit_findings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_findings ALTER COLUMN id SET DEFAULT nextval('public.restaurant_audit_findings_id_seq'::regclass);


--
-- Name: restaurant_audit_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_items ALTER COLUMN id SET DEFAULT nextval('public.restaurant_audit_items_id_seq'::regclass);


--
-- Name: restaurant_audit_scores id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_scores ALTER COLUMN id SET DEFAULT nextval('public.restaurant_audit_scores_id_seq'::regclass);


--
-- Name: restaurant_audit_templates id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audit_templates ALTER COLUMN id SET DEFAULT nextval('public.restaurant_audit_templates_id_seq'::regclass);


--
-- Name: restaurant_audits id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_audits ALTER COLUMN id SET DEFAULT nextval('public.restaurant_audits_id_seq'::regclass);


--
-- Name: restaurant_brand_menu_rollouts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brand_menu_rollouts ALTER COLUMN id SET DEFAULT nextval('public.restaurant_brand_menu_rollouts_id_seq'::regclass);


--
-- Name: restaurant_brands id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_brands ALTER COLUMN id SET DEFAULT nextval('public.restaurant_brands_id_seq'::regclass);


--
-- Name: restaurant_break_attestations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_break_attestations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_break_attestations_id_seq'::regclass);


--
-- Name: restaurant_channel_pauses id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_channel_pauses ALTER COLUMN id SET DEFAULT nextval('public.restaurant_channel_pauses_id_seq'::regclass);


--
-- Name: restaurant_checklist_run_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_run_items ALTER COLUMN id SET DEFAULT nextval('public.restaurant_checklist_run_items_id_seq'::regclass);


--
-- Name: restaurant_checklist_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_runs ALTER COLUMN id SET DEFAULT nextval('public.restaurant_checklist_runs_id_seq'::regclass);


--
-- Name: restaurant_checklist_tasks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklist_tasks ALTER COLUMN id SET DEFAULT nextval('public.restaurant_checklist_tasks_id_seq'::regclass);


--
-- Name: restaurant_checklists id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_checklists ALTER COLUMN id SET DEFAULT nextval('public.restaurant_checklists_id_seq'::regclass);


--
-- Name: restaurant_closure_order_dispositions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_closure_order_dispositions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_closure_order_dispositions_id_seq'::regclass);


--
-- Name: restaurant_connect_accounts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_connect_accounts ALTER COLUMN id SET DEFAULT nextval('public.restaurant_connect_accounts_id_seq'::regclass);


--
-- Name: restaurant_corrective_actions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_corrective_actions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_corrective_actions_id_seq'::regclass);


--
-- Name: restaurant_credit_derisks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_derisks ALTER COLUMN id SET DEFAULT nextval('public.restaurant_credit_derisks_id_seq'::regclass);


--
-- Name: restaurant_credit_funding_submissions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_funding_submissions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_credit_funding_submissions_id_seq'::regclass);


--
-- Name: restaurant_credit_migrations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_migrations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_credit_migrations_id_seq'::regclass);


--
-- Name: restaurant_credit_reserve_ledger id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserve_ledger ALTER COLUMN id SET DEFAULT nextval('public.restaurant_credit_reserve_ledger_id_seq'::regclass);


--
-- Name: restaurant_credit_reserve_purchases id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_credit_reserve_purchases ALTER COLUMN id SET DEFAULT nextval('public.restaurant_credit_reserve_purchases_id_seq'::regclass);


--
-- Name: restaurant_crew_badges id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_badges ALTER COLUMN id SET DEFAULT nextval('public.restaurant_crew_badges_id_seq'::regclass);


--
-- Name: restaurant_crew_quiz_results id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_quiz_results ALTER COLUMN id SET DEFAULT nextval('public.restaurant_crew_quiz_results_id_seq'::regclass);


--
-- Name: restaurant_crew_shifts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_shifts ALTER COLUMN id SET DEFAULT nextval('public.restaurant_crew_shifts_id_seq'::regclass);


--
-- Name: restaurant_crew_task_comments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_comments ALTER COLUMN id SET DEFAULT nextval('public.restaurant_crew_task_comments_id_seq'::regclass);


--
-- Name: restaurant_crew_task_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_crew_task_events_id_seq'::regclass);


--
-- Name: restaurant_crew_task_proofs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_task_proofs ALTER COLUMN id SET DEFAULT nextval('public.restaurant_crew_task_proofs_id_seq'::regclass);


--
-- Name: restaurant_crew_tasks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_tasks ALTER COLUMN id SET DEFAULT nextval('public.restaurant_crew_tasks_id_seq'::regclass);


--
-- Name: restaurant_crew_training_modules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_crew_training_modules ALTER COLUMN id SET DEFAULT nextval('public.restaurant_crew_training_modules_id_seq'::regclass);


--
-- Name: restaurant_daily_rollups id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_daily_rollups ALTER COLUMN id SET DEFAULT nextval('public.restaurant_daily_rollups_id_seq'::regclass);


--
-- Name: restaurant_declared_cash_tips id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_declared_cash_tips ALTER COLUMN id SET DEFAULT nextval('public.restaurant_declared_cash_tips_id_seq'::regclass);


--
-- Name: restaurant_delivery_marketplace_integrations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_integrations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_delivery_marketplace_integrations_id_seq'::regclass);


--
-- Name: restaurant_delivery_marketplace_orders id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_delivery_marketplace_orders ALTER COLUMN id SET DEFAULT nextval('public.restaurant_delivery_marketplace_orders_id_seq'::regclass);


--
-- Name: restaurant_devices id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_devices ALTER COLUMN id SET DEFAULT nextval('public.restaurant_devices_id_seq'::regclass);


--
-- Name: restaurant_discount_definitions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_discount_definitions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_discount_definitions_id_seq'::regclass);


--
-- Name: restaurant_equipment_downtime id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_equipment_downtime ALTER COLUMN id SET DEFAULT nextval('public.restaurant_equipment_downtime_id_seq'::regclass);


--
-- Name: restaurant_erasure_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_erasure_requests ALTER COLUMN id SET DEFAULT nextval('public.restaurant_erasure_requests_id_seq'::regclass);


--
-- Name: restaurant_exception_snoozes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_exception_snoozes ALTER COLUMN id SET DEFAULT nextval('public.restaurant_exception_snoozes_id_seq'::regclass);


--
-- Name: restaurant_fx_policies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_policies ALTER COLUMN id SET DEFAULT nextval('public.restaurant_fx_policies_id_seq'::regclass);


--
-- Name: restaurant_fx_rates id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_fx_rates ALTER COLUMN id SET DEFAULT nextval('public.restaurant_fx_rates_id_seq'::regclass);


--
-- Name: restaurant_gift_card_fulfillments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_fulfillments ALTER COLUMN id SET DEFAULT nextval('public.restaurant_gift_card_fulfillments_id_seq'::regclass);


--
-- Name: restaurant_gift_card_ledger id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_ledger ALTER COLUMN id SET DEFAULT nextval('public.restaurant_gift_card_ledger_id_seq'::regclass);


--
-- Name: restaurant_gift_card_products id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_products ALTER COLUMN id SET DEFAULT nextval('public.restaurant_gift_card_products_id_seq'::regclass);


--
-- Name: restaurant_gift_card_reconciliations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_card_reconciliations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_gift_card_reconciliations_id_seq'::regclass);


--
-- Name: restaurant_gift_cards id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_gift_cards ALTER COLUMN id SET DEFAULT nextval('public.restaurant_gift_cards_id_seq'::regclass);


--
-- Name: restaurant_help_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_help_requests ALTER COLUMN id SET DEFAULT nextval('public.restaurant_help_requests_id_seq'::regclass);


--
-- Name: restaurant_inventory_adjustments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_adjustments ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_adjustments_id_seq'::regclass);


--
-- Name: restaurant_inventory_audit_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_audit_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_audit_events_id_seq'::regclass);


--
-- Name: restaurant_inventory_availability_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_availability_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_availability_events_id_seq'::regclass);


--
-- Name: restaurant_inventory_count_lines id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_lines ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_count_lines_id_seq'::regclass);


--
-- Name: restaurant_inventory_count_sessions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_count_sessions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_count_sessions_id_seq'::regclass);


--
-- Name: restaurant_inventory_item_mappings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_item_mappings ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_item_mappings_id_seq'::regclass);


--
-- Name: restaurant_inventory_items id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_items ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_items_id_seq'::regclass);


--
-- Name: restaurant_inventory_lot_consumptions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lot_consumptions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_lot_consumptions_id_seq'::regclass);


--
-- Name: restaurant_inventory_lots id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_lots ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_lots_id_seq'::regclass);


--
-- Name: restaurant_inventory_modifier_mappings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_modifier_mappings ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_modifier_mappings_id_seq'::regclass);


--
-- Name: restaurant_inventory_operation_replays id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_operation_replays ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_operation_replays_id_seq'::regclass);


--
-- Name: restaurant_inventory_order_reservations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_order_reservations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_order_reservations_id_seq'::regclass);


--
-- Name: restaurant_inventory_purchase_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_purchase_requests ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_purchase_requests_id_seq'::regclass);


--
-- Name: restaurant_inventory_recall_lots id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recall_lots ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_recall_lots_id_seq'::regclass);


--
-- Name: restaurant_inventory_recalls id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_recalls ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_recalls_id_seq'::regclass);


--
-- Name: restaurant_inventory_receipt_lines id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipt_lines ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_receipt_lines_id_seq'::regclass);


--
-- Name: restaurant_inventory_receipts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_receipts ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_receipts_id_seq'::regclass);


--
-- Name: restaurant_inventory_refund_restores id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_refund_restores ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_refund_restores_id_seq'::regclass);


--
-- Name: restaurant_inventory_storage_areas id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_storage_areas ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_storage_areas_id_seq'::regclass);


--
-- Name: restaurant_inventory_supplier_catalog id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_catalog ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_supplier_catalog_id_seq'::regclass);


--
-- Name: restaurant_inventory_supplier_issues id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_supplier_issues ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_supplier_issues_id_seq'::regclass);


--
-- Name: restaurant_inventory_suppliers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_suppliers ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_suppliers_id_seq'::regclass);


--
-- Name: restaurant_inventory_transfer_receipts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfer_receipts ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_transfer_receipts_id_seq'::regclass);


--
-- Name: restaurant_inventory_transfers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_transfers ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_transfers_id_seq'::regclass);


--
-- Name: restaurant_inventory_vendor_price_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_inventory_vendor_price_history ALTER COLUMN id SET DEFAULT nextval('public.restaurant_inventory_vendor_price_history_id_seq'::regclass);


--
-- Name: restaurant_kitchen_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_kitchen_events_id_seq'::regclass);


--
-- Name: restaurant_kitchen_stations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_kitchen_stations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_kitchen_stations_id_seq'::regclass);


--
-- Name: restaurant_labor_borrows id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_borrows ALTER COLUMN id SET DEFAULT nextval('public.restaurant_labor_borrows_id_seq'::regclass);


--
-- Name: restaurant_labor_jurisdictions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_labor_jurisdictions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_labor_jurisdictions_id_seq'::regclass);


--
-- Name: restaurant_location_closures id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_closures ALTER COLUMN id SET DEFAULT nextval('public.restaurant_location_closures_id_seq'::regclass);


--
-- Name: restaurant_location_memberships id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_memberships ALTER COLUMN id SET DEFAULT nextval('public.restaurant_location_memberships_id_seq'::regclass);


--
-- Name: restaurant_location_special_hours id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_location_special_hours ALTER COLUMN id SET DEFAULT nextval('public.restaurant_location_special_hours_id_seq'::regclass);


--
-- Name: restaurant_locations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_locations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_locations_id_seq'::regclass);


--
-- Name: restaurant_logbook_entries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_logbook_entries ALTER COLUMN id SET DEFAULT nextval('public.restaurant_logbook_entries_id_seq'::regclass);


--
-- Name: restaurant_loyalty_campaign_deliveries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaign_deliveries ALTER COLUMN id SET DEFAULT nextval('public.restaurant_loyalty_campaign_deliveries_id_seq'::regclass);


--
-- Name: restaurant_loyalty_campaigns id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_campaigns ALTER COLUMN id SET DEFAULT nextval('public.restaurant_loyalty_campaigns_id_seq'::regclass);


--
-- Name: restaurant_loyalty_segments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_loyalty_segments ALTER COLUMN id SET DEFAULT nextval('public.restaurant_loyalty_segments_id_seq'::regclass);


--
-- Name: restaurant_menu_change_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_menu_change_log ALTER COLUMN id SET DEFAULT nextval('public.restaurant_menu_change_log_id_seq'::regclass);


--
-- Name: restaurant_menu_item_station_routes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_menu_item_station_routes ALTER COLUMN id SET DEFAULT nextval('public.restaurant_menu_item_station_routes_id_seq'::regclass);


--
-- Name: restaurant_order_issues id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_issues ALTER COLUMN id SET DEFAULT nextval('public.restaurant_order_issues_id_seq'::regclass);


--
-- Name: restaurant_order_transfers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_order_transfers ALTER COLUMN id SET DEFAULT nextval('public.restaurant_order_transfers_id_seq'::regclass);


--
-- Name: restaurant_pay_run_carry_forwards id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_carry_forwards ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pay_run_carry_forwards_id_seq'::regclass);


--
-- Name: restaurant_pay_run_consolidation_members id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidation_members ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pay_run_consolidation_members_id_seq'::regclass);


--
-- Name: restaurant_pay_run_consolidations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_consolidations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pay_run_consolidations_id_seq'::regclass);


--
-- Name: restaurant_pay_run_disbursements id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_disbursements ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pay_run_disbursements_id_seq'::regclass);


--
-- Name: restaurant_pay_run_lines id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_lines ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pay_run_lines_id_seq'::regclass);


--
-- Name: restaurant_pay_run_payout_links id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_run_payout_links ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pay_run_payout_links_id_seq'::regclass);


--
-- Name: restaurant_pay_runs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pay_runs ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pay_runs_id_seq'::regclass);


--
-- Name: restaurant_pos_approvals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_approvals ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pos_approvals_id_seq'::regclass);


--
-- Name: restaurant_pos_drawer_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_drawer_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pos_drawer_events_id_seq'::regclass);


--
-- Name: restaurant_pos_payments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_payments ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pos_payments_id_seq'::regclass);


--
-- Name: restaurant_pos_pending_operations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_pending_operations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pos_pending_operations_id_seq'::regclass);


--
-- Name: restaurant_pos_receipt_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_receipt_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pos_receipt_events_id_seq'::regclass);


--
-- Name: restaurant_pos_shifts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_pos_shifts ALTER COLUMN id SET DEFAULT nextval('public.restaurant_pos_shifts_id_seq'::regclass);


--
-- Name: restaurant_printer_jobs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_jobs ALTER COLUMN id SET DEFAULT nextval('public.restaurant_printer_jobs_id_seq'::regclass);


--
-- Name: restaurant_printer_settings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_printer_settings ALTER COLUMN id SET DEFAULT nextval('public.restaurant_printer_settings_id_seq'::regclass);


--
-- Name: restaurant_punch_closeout_notices id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_punch_closeout_notices ALTER COLUMN id SET DEFAULT nextval('public.restaurant_punch_closeout_notices_id_seq'::regclass);


--
-- Name: restaurant_regions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_regions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_regions_id_seq'::regclass);


--
-- Name: restaurant_reservations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_reservations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_reservations_id_seq'::regclass);


--
-- Name: restaurant_retention_policies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_retention_policies ALTER COLUMN id SET DEFAULT nextval('public.restaurant_retention_policies_id_seq'::regclass);


--
-- Name: restaurant_runner_bond_reservations id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_reservations ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_bond_reservations_id_seq'::regclass);


--
-- Name: restaurant_runner_bond_slash_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_bond_slash_requests ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_bond_slash_requests_id_seq'::regclass);


--
-- Name: restaurant_runner_cash_ledger_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_cash_ledger_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_cash_ledger_events_id_seq'::regclass);


--
-- Name: restaurant_runner_contact_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_contact_rules ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_contact_rules_id_seq'::regclass);


--
-- Name: restaurant_runner_dispatch_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_dispatch_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_dispatch_events_id_seq'::regclass);


--
-- Name: restaurant_runner_independent_store_optins id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_independent_store_optins ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_independent_store_optins_id_seq'::regclass);


--
-- Name: restaurant_runner_issue_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_issue_reports ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_issue_reports_id_seq'::regclass);


--
-- Name: restaurant_runner_location_pings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_location_pings ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_location_pings_id_seq'::regclass);


--
-- Name: restaurant_runner_payment_notes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_payment_notes ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_payment_notes_id_seq'::regclass);


--
-- Name: restaurant_runner_proofs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_proofs ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_proofs_id_seq'::regclass);


--
-- Name: restaurant_runner_settlement_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlement_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_settlement_events_id_seq'::regclass);


--
-- Name: restaurant_runner_settlements id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_settlements ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_settlements_id_seq'::regclass);


--
-- Name: restaurant_runner_task_declines id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_task_declines ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_task_declines_id_seq'::regclass);


--
-- Name: restaurant_runner_tasks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_runner_tasks ALTER COLUMN id SET DEFAULT nextval('public.restaurant_runner_tasks_id_seq'::regclass);


--
-- Name: restaurant_schedule_versions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_schedule_versions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_schedule_versions_id_seq'::regclass);


--
-- Name: restaurant_scheduled_menu_changes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_menu_changes ALTER COLUMN id SET DEFAULT nextval('public.restaurant_scheduled_menu_changes_id_seq'::regclass);


--
-- Name: restaurant_scheduled_report_deliveries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_report_deliveries ALTER COLUMN id SET DEFAULT nextval('public.restaurant_scheduled_report_deliveries_id_seq'::regclass);


--
-- Name: restaurant_scheduled_report_recipient_deliveries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_report_recipient_deliveries ALTER COLUMN id SET DEFAULT nextval('public.restaurant_scheduled_report_recipient_deliveries_id_seq'::regclass);


--
-- Name: restaurant_scheduled_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_scheduled_reports ALTER COLUMN id SET DEFAULT nextval('public.restaurant_scheduled_reports_id_seq'::regclass);


--
-- Name: restaurant_shift_checkins id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_checkins ALTER COLUMN id SET DEFAULT nextval('public.restaurant_shift_checkins_id_seq'::regclass);


--
-- Name: restaurant_shift_ledger_disputes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_disputes ALTER COLUMN id SET DEFAULT nextval('public.restaurant_shift_ledger_disputes_id_seq'::regclass);


--
-- Name: restaurant_shift_ledger_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_shift_ledger_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_shift_ledger_events_id_seq'::regclass);


--
-- Name: restaurant_sop_acknowledgements id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sop_acknowledgements ALTER COLUMN id SET DEFAULT nextval('public.restaurant_sop_acknowledgements_id_seq'::regclass);


--
-- Name: restaurant_sops id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_sops ALTER COLUMN id SET DEFAULT nextval('public.restaurant_sops_id_seq'::regclass);


--
-- Name: restaurant_staff_documents id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_documents ALTER COLUMN id SET DEFAULT nextval('public.restaurant_staff_documents_id_seq'::regclass);


--
-- Name: restaurant_staff_pin_attempts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pin_attempts ALTER COLUMN id SET DEFAULT nextval('public.restaurant_staff_pin_attempts_id_seq'::regclass);


--
-- Name: restaurant_staff_pins id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_pins ALTER COLUMN id SET DEFAULT nextval('public.restaurant_staff_pins_id_seq'::regclass);


--
-- Name: restaurant_staff_sessions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_staff_sessions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_staff_sessions_id_seq'::regclass);


--
-- Name: restaurant_stock_notices id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_stock_notices ALTER COLUMN id SET DEFAULT nextval('public.restaurant_stock_notices_id_seq'::regclass);


--
-- Name: restaurant_support_case_assignments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_assignments ALTER COLUMN id SET DEFAULT nextval('public.restaurant_support_case_assignments_id_seq'::regclass);


--
-- Name: restaurant_support_case_attachments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_attachments ALTER COLUMN id SET DEFAULT nextval('public.restaurant_support_case_attachments_id_seq'::regclass);


--
-- Name: restaurant_support_case_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_support_case_events_id_seq'::regclass);


--
-- Name: restaurant_support_case_messages id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_case_messages ALTER COLUMN id SET DEFAULT nextval('public.restaurant_support_case_messages_id_seq'::regclass);


--
-- Name: restaurant_support_cases id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_cases ALTER COLUMN id SET DEFAULT nextval('public.restaurant_support_cases_id_seq'::regclass);


--
-- Name: restaurant_support_notification_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_notification_events ALTER COLUMN id SET DEFAULT nextval('public.restaurant_support_notification_events_id_seq'::regclass);


--
-- Name: restaurant_support_policies id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_support_policies ALTER COLUMN id SET DEFAULT nextval('public.restaurant_support_policies_id_seq'::regclass);


--
-- Name: restaurant_table_seatings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_table_seatings ALTER COLUMN id SET DEFAULT nextval('public.restaurant_table_seatings_id_seq'::regclass);


--
-- Name: restaurant_tables id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tables ALTER COLUMN id SET DEFAULT nextval('public.restaurant_tables_id_seq'::regclass);


--
-- Name: restaurant_tax_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_tax_rules ALTER COLUMN id SET DEFAULT nextval('public.restaurant_tax_rules_id_seq'::regclass);


--
-- Name: restaurant_temperature_logs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_temperature_logs ALTER COLUMN id SET DEFAULT nextval('public.restaurant_temperature_logs_id_seq'::regclass);


--
-- Name: restaurant_ticket_handoffs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_ticket_handoffs ALTER COLUMN id SET DEFAULT nextval('public.restaurant_ticket_handoffs_id_seq'::regclass);


--
-- Name: restaurant_training_assignments id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_assignments ALTER COLUMN id SET DEFAULT nextval('public.restaurant_training_assignments_id_seq'::regclass);


--
-- Name: restaurant_training_auto_assign_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_auto_assign_rules ALTER COLUMN id SET DEFAULT nextval('public.restaurant_training_auto_assign_rules_id_seq'::regclass);


--
-- Name: restaurant_training_completions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_completions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_training_completions_id_seq'::regclass);


--
-- Name: restaurant_training_module_versions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_module_versions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_training_module_versions_id_seq'::regclass);


--
-- Name: restaurant_training_modules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_modules ALTER COLUMN id SET DEFAULT nextval('public.restaurant_training_modules_id_seq'::regclass);


--
-- Name: restaurant_training_questions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_training_questions ALTER COLUMN id SET DEFAULT nextval('public.restaurant_training_questions_id_seq'::regclass);


--
-- Name: restaurant_waitlist_entries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.restaurant_waitlist_entries ALTER COLUMN id SET DEFAULT nextval('public.restaurant_waitlist_entries_id_seq'::regclass);


--
-- Name: review_moderation_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_moderation_log ALTER COLUMN id SET DEFAULT nextval('public.review_moderation_log_id_seq'::regclass);


--
-- Name: review_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.review_reports ALTER COLUMN id SET DEFAULT nextval('public.review_reports_id_seq'::regclass);


--
-- Name: safety_sos_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.safety_sos_events ALTER COLUMN id SET DEFAULT nextval('public.safety_sos_events_id_seq'::regclass);


--
-- Name: saved_helpers id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_helpers ALTER COLUMN id SET DEFAULT nextval('public.saved_helpers_id_seq'::regclass);


--
-- Name: saved_search_alerts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.saved_search_alerts ALTER COLUMN id SET DEFAULT nextval('public.saved_search_alerts_id_seq'::regclass);


--
-- Name: schema_audit id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.schema_audit ALTER COLUMN id SET DEFAULT nextval('public.schema_audit_id_seq'::regclass);


--
-- Name: security_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.security_audit_log ALTER COLUMN id SET DEFAULT nextval('public.security_audit_log_id_seq'::regclass);


--
-- Name: sessions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sessions ALTER COLUMN id SET DEFAULT nextval('public.sessions_id_seq'::regclass);


--
-- Name: settlement_source_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.settlement_source_history ALTER COLUMN id SET DEFAULT nextval('public.settlement_source_history_id_seq'::regclass);


--
-- Name: shared_cart_views id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shared_cart_views ALTER COLUMN id SET DEFAULT nextval('public.shared_cart_views_id_seq'::regclass);


--
-- Name: shipment_documents id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_documents ALTER COLUMN id SET DEFAULT nextval('public.shipment_documents_id_seq'::regclass);


--
-- Name: shipment_milestones id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_milestones ALTER COLUMN id SET DEFAULT nextval('public.shipment_milestones_id_seq'::regclass);


--
-- Name: shipment_records id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.shipment_records ALTER COLUMN id SET DEFAULT nextval('public.shipment_records_id_seq'::regclass);


--
-- Name: signup_provisioning_decisions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.signup_provisioning_decisions ALTER COLUMN id SET DEFAULT nextval('public.signup_provisioning_decisions_id_seq'::regclass);


--
-- Name: sinking_funds id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sinking_funds ALTER COLUMN id SET DEFAULT nextval('public.sinking_funds_id_seq'::regclass);


--
-- Name: skill_badges id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.skill_badges ALTER COLUMN id SET DEFAULT nextval('public.skill_badges_id_seq'::regclass);


--
-- Name: skills_lookup id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.skills_lookup ALTER COLUMN id SET DEFAULT nextval('public.skills_lookup_id_seq'::regclass);


--
-- Name: sms_logs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sms_logs ALTER COLUMN id SET DEFAULT nextval('public.sms_logs_id_seq'::regclass);


--
-- Name: sms_opt_in_tokens id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sms_opt_in_tokens ALTER COLUMN id SET DEFAULT nextval('public.sms_opt_in_tokens_id_seq'::regclass);


--
-- Name: sourcing_requests id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.sourcing_requests ALTER COLUMN id SET DEFAULT nextval('public.sourcing_requests_id_seq'::regclass);


--
-- Name: staff_offboarding_records id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.staff_offboarding_records ALTER COLUMN id SET DEFAULT nextval('public.staff_offboarding_records_id_seq'::regclass);


--
-- Name: storage_deletion_queue id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.storage_deletion_queue ALTER COLUMN id SET DEFAULT nextval('public.storage_deletion_queue_id_seq'::regclass);


--
-- Name: store_hub_offline_sales id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hub_offline_sales ALTER COLUMN id SET DEFAULT nextval('public.store_hub_offline_sales_id_seq'::regclass);


--
-- Name: store_hubs id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.store_hubs ALTER COLUMN id SET DEFAULT nextval('public.store_hubs_id_seq'::regclass);


--
-- Name: stripe_chargebacks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.stripe_chargebacks ALTER COLUMN id SET DEFAULT nextval('public.stripe_chargebacks_id_seq'::regclass);


--
-- Name: subscription_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.subscription_events ALTER COLUMN id SET DEFAULT nextval('public.subscription_events_id_seq'::regclass);


--
-- Name: supplier_products id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_products ALTER COLUMN id SET DEFAULT nextval('public.supplier_products_id_seq'::regclass);


--
-- Name: supplier_profiles id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_profiles ALTER COLUMN id SET DEFAULT nextval('public.supplier_profiles_id_seq'::regclass);


--
-- Name: supplier_quotes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.supplier_quotes ALTER COLUMN id SET DEFAULT nextval('public.supplier_quotes_id_seq'::regclass);


--
-- Name: support_conversation_lifecycle_events id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.support_conversation_lifecycle_events ALTER COLUMN id SET DEFAULT nextval('public.support_conversation_lifecycle_events_id_seq'::regclass);


--
-- Name: team_job_roles id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_job_roles ALTER COLUMN id SET DEFAULT nextval('public.team_job_roles_id_seq'::regclass);


--
-- Name: team_notes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_notes ALTER COLUMN id SET DEFAULT nextval('public.team_notes_id_seq'::regclass);


--
-- Name: team_permissions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_permissions ALTER COLUMN id SET DEFAULT nextval('public.team_permissions_id_seq'::regclass);


--
-- Name: team_roles id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.team_roles ALTER COLUMN id SET DEFAULT nextval('public.team_roles_id_seq'::regclass);


--
-- Name: template_access id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.template_access ALTER COLUMN id SET DEFAULT nextval('public.template_access_id_seq'::regclass);


--
-- Name: template_pricing id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.template_pricing ALTER COLUMN id SET DEFAULT nextval('public.template_pricing_id_seq'::regclass);


--
-- Name: tool_contact_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_contact_history ALTER COLUMN id SET DEFAULT nextval('public.tool_contact_history_id_seq'::regclass);


--
-- Name: tool_rental_cancellation_recoveries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_cancellation_recoveries ALTER COLUMN id SET DEFAULT nextval('public.tool_rental_cancellation_recoveries_id_seq'::regclass);


--
-- Name: tool_rental_invoices id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_invoices ALTER COLUMN id SET DEFAULT nextval('public.tool_rental_invoices_id_seq'::regclass);


--
-- Name: tool_rental_notifications id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_notifications ALTER COLUMN id SET DEFAULT nextval('public.tool_rental_notifications_id_seq'::regclass);


--
-- Name: tool_rental_terms_acceptance id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rental_terms_acceptance ALTER COLUMN id SET DEFAULT nextval('public.tool_rental_terms_acceptance_id_seq'::regclass);


--
-- Name: tool_rentals id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals ALTER COLUMN id SET DEFAULT nextval('public.tool_rentals_id_seq'::regclass);


--
-- Name: tool_rentals_analytics id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_analytics ALTER COLUMN id SET DEFAULT nextval('public.tool_rentals_analytics_id_seq'::regclass);


--
-- Name: tool_rentals_bookings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_rentals_bookings ALTER COLUMN id SET DEFAULT nextval('public.tool_rentals_bookings_id_seq'::regclass);


--
-- Name: tool_reviews id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tool_reviews ALTER COLUMN id SET DEFAULT nextval('public.tool_reviews_id_seq'::regclass);


--
-- Name: tracking_consents id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.tracking_consents ALTER COLUMN id SET DEFAULT nextval('public.tracking_consents_id_seq'::regclass);


--
-- Name: trade_rules id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.trade_rules ALTER COLUMN id SET DEFAULT nextval('public.trade_rules_id_seq'::regclass);


--
-- Name: treasury_accounts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_accounts ALTER COLUMN id SET DEFAULT nextval('public.treasury_accounts_id_seq'::regclass);


--
-- Name: treasury_entities id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_entities ALTER COLUMN id SET DEFAULT nextval('public.treasury_entities_id_seq'::regclass);


--
-- Name: treasury_journal_entries id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_journal_entries ALTER COLUMN id SET DEFAULT nextval('public.treasury_journal_entries_id_seq'::regclass);


--
-- Name: treasury_periods id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.treasury_periods ALTER COLUMN id SET DEFAULT nextval('public.treasury_periods_id_seq'::regclass);


--
-- Name: two_factor_audit_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.two_factor_audit_log ALTER COLUMN id SET DEFAULT nextval('public.two_factor_audit_log_id_seq'::regclass);


--
-- Name: ui_locale_keys id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.ui_locale_keys ALTER COLUMN id SET DEFAULT nextval('public.ui_locale_keys_id_seq'::regclass);


--
-- Name: user_blocks id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_blocks ALTER COLUMN id SET DEFAULT nextval('public.user_blocks_id_seq'::regclass);


--
-- Name: user_guide_completions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_guide_completions ALTER COLUMN id SET DEFAULT nextval('public.user_guide_completions_id_seq'::regclass);


--
-- Name: user_homes id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_homes ALTER COLUMN id SET DEFAULT nextval('public.user_homes_id_seq'::regclass);


--
-- Name: user_impersonation_log id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_impersonation_log ALTER COLUMN id SET DEFAULT nextval('public.user_impersonation_log_id_seq'::regclass);


--
-- Name: user_login_history id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_login_history ALTER COLUMN id SET DEFAULT nextval('public.user_login_history_id_seq'::regclass);


--
-- Name: user_reports id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_reports ALTER COLUMN id SET DEFAULT nextval('public.user_reports_id_seq'::regclass);


--
-- Name: user_reputation_scores id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_reputation_scores ALTER COLUMN id SET DEFAULT nextval('public.user_reputation_scores_id_seq'::regclass);


--
-- Name: user_restrictions id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_restrictions ALTER COLUMN id SET DEFAULT nextval('public.user_restrictions_id_seq'::regclass);


--
-- Name: user_skills id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_skills ALTER COLUMN id SET DEFAULT nextval('public.user_skills_id_seq'::regclass);


--
-- Name: user_tool_favorites id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_tool_favorites ALTER COLUMN id SET DEFAULT nextval('public.user_tool_favorites_id_seq'::regclass);


--
-- Name: user_vehicles id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.user_vehicles ALTER COLUMN id SET DEFAULT nextval('public.user_vehicles_id_seq'::regclass);


--
-- Name: w9_records id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.w9_records ALTER COLUMN id SET DEFAULT nextval('public.w9_records_id_seq'::regclass);


--
-- Name: warehouses id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.warehouses ALTER COLUMN id SET DEFAULT nextval('public.warehouses_id_seq'::regclass);


--
-- Name: webhook_event_receipts id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.webhook_event_receipts ALTER COLUMN id SET DEFAULT nextval('public.webhook_event_receipts_id_seq'::regclass);


--
-- Name: wholesale_listings id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.wholesale_listings ALTER COLUMN id SET DEFAULT nextval('public.wholesale_listings_id_seq'::regclass);


--
-- Name: writing_assistant_usage id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_assistant_usage ALTER COLUMN id SET DEFAULT nextval('public.writing_assistant_usage_id_seq'::regclass);


--
-- Name: writing_style_guides id; Type: DEFAULT; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE ONLY public.writing_style_guides ALTER COLUMN id SET DEFAULT nextval('public.writing_style_guides_id_seq'::regclass);


