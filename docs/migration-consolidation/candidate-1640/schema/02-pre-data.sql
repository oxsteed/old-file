--
-- Name: business_shift_handovers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_shift_handovers_id_seq OWNED BY public.business_shift_handovers.id;


--
-- Name: business_shift_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_shift_reviews (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    review_date date NOT NULL,
    notes text,
    unresolved jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_shift_reviews_notes_check CHECK (((notes IS NULL) OR (char_length(notes) <= 2000)))
);


ALTER TABLE public.business_shift_reviews OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_reviews_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_shift_reviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_shift_reviews_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_reviews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_shift_reviews_id_seq OWNED BY public.business_shift_reviews.id;


--
-- Name: business_shift_swap_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_shift_swap_requests (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    shift_id bigint NOT NULL,
    requester_user_id uuid,
    target_user_id uuid,
    status text DEFAULT 'requested'::text NOT NULL,
    note text,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    target_responded_at timestamp with time zone,
    CONSTRAINT business_shift_swap_requests_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'target_accepted'::text, 'approved'::text, 'rejected'::text, 'declined'::text, 'cancelled'::text])))
);


ALTER TABLE public.business_shift_swap_requests OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_swap_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_shift_swap_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_shift_swap_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_swap_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_shift_swap_requests_id_seq OWNED BY public.business_shift_swap_requests.id;


--
-- Name: business_shift_template_shifts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_shift_template_shifts (
    id bigint NOT NULL,
    template_id bigint NOT NULL,
    user_id uuid NOT NULL,
    day_of_week integer NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    role_label character varying(120),
    notes text,
    location_id bigint,
    restaurant_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_shift_template_shifts_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6)))
);


ALTER TABLE public.business_shift_template_shifts OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_template_shifts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_shift_template_shifts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_shift_template_shifts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_template_shifts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_shift_template_shifts_id_seq OWNED BY public.business_shift_template_shifts.id;


--
-- Name: business_shift_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_shift_templates (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    name character varying(120) NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_shift_templates OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_templates_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_shift_templates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_shift_templates_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_shift_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_shift_templates_id_seq OWNED BY public.business_shift_templates.id;


--
-- Name: business_shift_version_wage_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_shift_version_wage_private (
    version_id bigint NOT NULL,
    hourly_wage_cents_encrypted text NOT NULL
);


ALTER TABLE public.business_shift_version_wage_private OWNER TO baseline_fixture_owner;

--
-- Name: business_skills; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_skills (
    id integer NOT NULL,
    business_id integer NOT NULL,
    skill_id integer NOT NULL,
    is_required boolean DEFAULT true NOT NULL,
    min_years_experience smallint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_skills OWNER TO baseline_fixture_owner;

--
-- Name: business_skills_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_skills_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_skills_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_skills_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_skills_id_seq OWNED BY public.business_skills.id;


--
-- Name: business_staff_availability; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_staff_availability (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid,
    day_of_week smallint NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_staff_availability_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6))),
    CONSTRAINT business_staff_availability_window_check CHECK ((end_time > start_time))
);


ALTER TABLE public.business_staff_availability OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_availability_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_staff_availability_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_staff_availability_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_availability_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_staff_availability_id_seq OWNED BY public.business_staff_availability.id;


--
-- Name: business_staff_labor_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_staff_labor_profiles (
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    minor_band text,
    minor_until date,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_staff_labor_profiles_check CHECK (((minor_band IS NULL) = (minor_until IS NULL))),
    CONSTRAINT business_staff_labor_profiles_minor_band_check CHECK ((minor_band = ANY (ARRAY['under_16'::text, 'age_16_17'::text])))
);


ALTER TABLE public.business_staff_labor_profiles OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_offline_devices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_staff_offline_devices (
    id uuid NOT NULL,
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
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


ALTER TABLE public.business_staff_offline_devices OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_offline_punch_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_staff_offline_punch_events (
    event_id uuid NOT NULL,
    business_id integer NOT NULL,
    location_id bigint,
    device_id uuid NOT NULL,
    user_id uuid NOT NULL,
    action character varying(16) NOT NULL,
    payload jsonb NOT NULL,
    payload_hash character varying(64) NOT NULL,
    prev_hash character varying(64),
    event_hash character varying(64) NOT NULL,
    sequence bigint NOT NULL,
    client_ts timestamp with time zone NOT NULL,
    result character varying(16) NOT NULL,
    conflict_reason character varying(64),
    time_entry_id bigint,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_staff_offline_punch_events_action_check CHECK (((action)::text = ANY ((ARRAY['clock_in'::character varying, 'clock_out'::character varying, 'break_start'::character varying, 'break_end'::character varying])::text[]))),
    CONSTRAINT business_staff_offline_punch_events_result_check CHECK (((result)::text = ANY ((ARRAY['applied'::character varying, 'conflict'::character varying])::text[])))
);


ALTER TABLE public.business_staff_offline_punch_events OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_offline_punch_resolutions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_staff_offline_punch_resolutions (
    event_id uuid NOT NULL,
    business_id integer NOT NULL,
    resolved_by uuid NOT NULL,
    resolution character varying(24) DEFAULT 'acknowledged'::character varying NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_staff_offline_punch_resolutions_resolution_check CHECK (((resolution)::text = 'acknowledged'::text))
);


ALTER TABLE public.business_staff_offline_punch_resolutions OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_schedule_changes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_staff_schedule_changes (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    shift_id bigint NOT NULL,
    user_id uuid,
    restaurant_id bigint,
    location_id bigint,
    change_type text NOT NULL,
    before_state jsonb NOT NULL,
    after_state jsonb,
    hours_before_start numeric(8,2),
    notice_hours integer,
    jurisdiction_code text,
    employee_requested boolean DEFAULT false NOT NULL,
    premium_due boolean DEFAULT false NOT NULL,
    changed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    premium_hours numeric(5,2),
    premium_cents integer,
    premium_currency_code character varying(3),
    CONSTRAINT business_staff_schedule_changes_change_type_check CHECK ((change_type = ANY (ARRAY['edited'::text, 'deleted'::text]))),
    CONSTRAINT business_staff_schedule_changes_premium_currency_code_check CHECK (((premium_currency_code IS NULL) OR ((premium_currency_code)::text ~ '^[A-Z]{3}$'::text)))
);


ALTER TABLE public.business_staff_schedule_changes OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_schedule_changes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_staff_schedule_changes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_staff_schedule_changes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_schedule_changes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_staff_schedule_changes_id_seq OWNED BY public.business_staff_schedule_changes.id;


--
-- Name: business_staff_shift_acknowledgements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_staff_shift_acknowledgements (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    restaurant_id bigint,
    shift_id bigint NOT NULL,
    user_id uuid NOT NULL,
    shift_fingerprint text NOT NULL,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL,
    shift_version_id bigint
);


ALTER TABLE public.business_staff_shift_acknowledgements OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_shift_acknowledgements_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_staff_shift_acknowledgements_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_staff_shift_acknowledgements_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_shift_acknowledgements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_staff_shift_acknowledgements_id_seq OWNED BY public.business_staff_shift_acknowledgements.id;


--
-- Name: business_staff_shift_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_staff_shift_versions (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    restaurant_id bigint,
    location_id bigint,
    shift_id bigint NOT NULL,
    user_id uuid,
    version_number integer NOT NULL,
    source text NOT NULL,
    shift_date date NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    role_label character varying(100),
    shift_fingerprint text NOT NULL,
    hourly_wage_cents integer,
    currency_code text,
    jurisdiction_code character varying(16),
    rule_snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    published_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    captured_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_staff_shift_versions_hourly_wage_cents_check CHECK (((hourly_wage_cents IS NULL) OR (hourly_wage_cents >= 0))),
    CONSTRAINT business_staff_shift_versions_source_check CHECK ((source = ANY (ARRAY['published'::text, 'edited'::text, 'cancelled'::text, 'reassigned'::text, 'backfill'::text]))),
    CONSTRAINT business_staff_shift_versions_version_number_check CHECK ((version_number > 0))
);


ALTER TABLE public.business_staff_shift_versions OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_shift_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_staff_shift_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_staff_shift_versions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_shift_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_staff_shift_versions_id_seq OWNED BY public.business_staff_shift_versions.id;


--
-- Name: business_staff_shifts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_staff_shifts (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid,
    shift_date date NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    role_label character varying(100),
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    restaurant_id bigint,
    location_id bigint,
    published_at timestamp with time zone,
    published_by uuid,
    career_onboarding_run_id bigint,
    cancelled_at timestamp with time zone,
    missing_punch_notified_at timestamp with time zone
);


ALTER TABLE public.business_staff_shifts OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_shifts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_staff_shifts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_staff_shifts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_staff_shifts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_staff_shifts_id_seq OWNED BY public.business_staff_shifts.id;


--
-- Name: business_tax_estimates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_tax_estimates (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    business_id integer,
    tax_year smallint NOT NULL,
    quarter smallint NOT NULL,
    estimated_net_income numeric(12,2) DEFAULT 0 NOT NULL,
    tax_rate_used numeric(5,2) DEFAULT 25.00 NOT NULL,
    estimated_tax numeric(12,2) DEFAULT 0 NOT NULL,
    due_date date NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    paid_amount numeric(12,2) DEFAULT 0 NOT NULL,
    paid_at timestamp with time zone,
    notes character varying(500),
    last_refreshed_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_tax_estimates_quarter_check CHECK (((quarter >= 1) AND (quarter <= 4))),
    CONSTRAINT business_tax_estimates_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'paid'::character varying, 'overpaid'::character varying, 'waived'::character varying])::text[])))
);


ALTER TABLE public.business_tax_estimates OWNER TO baseline_fixture_owner;

--
-- Name: business_tax_estimates_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_tax_estimates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_tax_estimates_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_tax_estimates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_tax_estimates_id_seq OWNED BY public.business_tax_estimates.id;


--
-- Name: business_team_acknowledgments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_team_acknowledgments (
    document_id uuid NOT NULL,
    user_id uuid,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL,
    id bigint NOT NULL
);


ALTER TABLE public.business_team_acknowledgments OWNER TO baseline_fixture_owner;

--
-- Name: business_team_acknowledgments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_team_acknowledgments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_team_acknowledgments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_team_acknowledgments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_team_acknowledgments_id_seq OWNED BY public.business_team_acknowledgments.id;


--
-- Name: business_team_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_team_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    kind text NOT NULL,
    version integer NOT NULL,
    title character varying(200) NOT NULL,
    body text NOT NULL,
    published_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    job_id uuid,
    assignee_id uuid,
    CONSTRAINT business_team_documents_body_check CHECK (((length(body) >= 1) AND (length(body) <= 4000))),
    CONSTRAINT business_team_documents_kind_check CHECK ((kind = ANY (ARRAY['guide'::text, 'policy'::text])))
);


ALTER TABLE public.business_team_documents OWNER TO baseline_fixture_owner;

--
-- Name: business_team_task_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_team_task_events (
    id bigint NOT NULL,
    task_id uuid NOT NULL,
    business_id integer NOT NULL,
    from_user_id uuid,
    to_user_id uuid,
    actor_id uuid,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_team_task_events_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 300)))
);


ALTER TABLE public.business_team_task_events OWNER TO baseline_fixture_owner;

--
-- Name: business_team_task_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_team_task_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_team_task_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_team_task_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_team_task_events_id_seq OWNED BY public.business_team_task_events.id;


--
-- Name: business_team_tasks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_team_tasks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    assignee_id uuid,
    created_by uuid,
    request_id uuid NOT NULL,
    kind text NOT NULL,
    title character varying(200) NOT NULL,
    due_at timestamp with time zone NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    job_id uuid,
    due_notified_at timestamp with time zone,
    CONSTRAINT business_team_tasks_kind_check CHECK ((kind = ANY (ARRAY['task'::text, 'reminder'::text]))),
    CONSTRAINT business_team_tasks_status_check CHECK ((status = ANY (ARRAY['open'::text, 'completed'::text])))
);


ALTER TABLE public.business_team_tasks OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN business_team_tasks.due_notified_at; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.business_team_tasks.due_notified_at IS 'Set by the team-task due sweeper when the one-shot due notice is sent; NULL means no due notice has been sent yet.';


--
-- Name: business_time_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_time_entries (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid,
    entry_date date DEFAULT CURRENT_DATE NOT NULL,
    hours_worked numeric(5,2),
    description text,
    approved_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    clock_in_at timestamp with time zone,
    clock_out_at timestamp with time zone,
    breaks jsonb DEFAULT '[]'::jsonb NOT NULL,
    punch_meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    source character varying(32) DEFAULT 'manual'::character varying NOT NULL,
    voided_at timestamp with time zone,
    voided_by uuid,
    void_reason text,
    location_id bigint,
    system_closed_at timestamp with time zone,
    system_closed_reason text,
    CONSTRAINT business_time_entries_hours_worked_check CHECK (((hours_worked IS NULL) OR (hours_worked > (0)::numeric)))
);


ALTER TABLE public.business_time_entries OWNER TO baseline_fixture_owner;

--
-- Name: business_time_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_time_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_time_entries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_time_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_time_entries_id_seq OWNED BY public.business_time_entries.id;


--
-- Name: business_time_entry_corrections; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_time_entry_corrections (
    id bigint NOT NULL,
    entry_id bigint NOT NULL,
    business_id integer NOT NULL,
    requester_user_id uuid,
    requested_clock_in_at timestamp with time zone,
    requested_clock_out_at timestamp with time zone,
    clears_clock_out boolean DEFAULT false NOT NULL,
    requested_description text,
    reason text NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_time_entry_corrections_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.business_time_entry_corrections OWNER TO baseline_fixture_owner;

--
-- Name: business_time_entry_corrections_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_time_entry_corrections_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_time_entry_corrections_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_time_entry_corrections_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_time_entry_corrections_id_seq OWNED BY public.business_time_entry_corrections.id;


--
-- Name: business_time_entry_edits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_time_entry_edits (
    id bigint NOT NULL,
    entry_id bigint NOT NULL,
    business_id integer NOT NULL,
    editor_user_id uuid,
    approved_by uuid,
    field character varying(40) NOT NULL,
    old_value text,
    new_value text,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_time_entry_edits OWNER TO baseline_fixture_owner;

--
-- Name: business_time_entry_edits_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_time_entry_edits_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_time_entry_edits_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_time_entry_edits_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_time_entry_edits_id_seq OWNED BY public.business_time_entry_edits.id;


--
-- Name: business_time_off_accrual_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_time_off_accrual_events (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    request_type character varying(24) NOT NULL,
    amount numeric(10,2) NOT NULL,
    unit character varying(8) NOT NULL,
    event_type character varying(16) NOT NULL,
    request_id bigint,
    balance_after numeric(10,2) NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_time_off_accrual_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['accrual'::character varying, 'approval'::character varying, 'reversal'::character varying, 'adjustment'::character varying, 'initial'::character varying])::text[]))),
    CONSTRAINT business_time_off_accrual_events_request_type_check CHECK (((request_type)::text = ANY ((ARRAY['vacation'::character varying, 'sick'::character varying, 'personal'::character varying, 'unpaid'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT business_time_off_accrual_events_unit_check CHECK (((unit)::text = ANY ((ARRAY['hours'::character varying, 'days'::character varying])::text[])))
);


ALTER TABLE public.business_time_off_accrual_events OWNER TO baseline_fixture_owner;

--
-- Name: business_time_off_accrual_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_time_off_accrual_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_time_off_accrual_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_time_off_accrual_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_time_off_accrual_events_id_seq OWNED BY public.business_time_off_accrual_events.id;


--
-- Name: business_time_off_balances; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_time_off_balances (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    request_type character varying(24) NOT NULL,
    balance numeric(10,2) DEFAULT 0 NOT NULL,
    unit character varying(8) DEFAULT 'days'::character varying NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_time_off_balances_balance_check CHECK ((balance >= (0)::numeric)),
    CONSTRAINT business_time_off_balances_request_type_check CHECK (((request_type)::text = ANY ((ARRAY['vacation'::character varying, 'sick'::character varying, 'personal'::character varying, 'unpaid'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT business_time_off_balances_unit_check CHECK (((unit)::text = ANY ((ARRAY['hours'::character varying, 'days'::character varying])::text[])))
);


ALTER TABLE public.business_time_off_balances OWNER TO baseline_fixture_owner;

--
-- Name: business_time_off_balances_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_time_off_balances_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_time_off_balances_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_time_off_balances_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_time_off_balances_id_seq OWNED BY public.business_time_off_balances.id;


--
-- Name: business_time_off_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_time_off_policies (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    request_type character varying(24) NOT NULL,
    accrual_amount numeric(10,2) NOT NULL,
    accrual_unit character varying(8) DEFAULT 'days'::character varying NOT NULL,
    accrual_period character varying(16) DEFAULT 'monthly'::character varying NOT NULL,
    carryover_cap numeric(10,2),
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_time_off_policies_accrual_amount_check CHECK ((accrual_amount >= (0)::numeric)),
    CONSTRAINT business_time_off_policies_accrual_period_check CHECK (((accrual_period)::text = ANY ((ARRAY['weekly'::character varying, 'monthly'::character varying, 'yearly'::character varying, 'once'::character varying])::text[]))),
    CONSTRAINT business_time_off_policies_accrual_unit_check CHECK (((accrual_unit)::text = ANY ((ARRAY['hours'::character varying, 'days'::character varying])::text[]))),
    CONSTRAINT business_time_off_policies_carryover_cap_check CHECK (((carryover_cap IS NULL) OR (carryover_cap >= (0)::numeric))),
    CONSTRAINT business_time_off_policies_request_type_check CHECK (((request_type)::text = ANY ((ARRAY['vacation'::character varying, 'sick'::character varying, 'personal'::character varying, 'unpaid'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.business_time_off_policies OWNER TO baseline_fixture_owner;

--
-- Name: business_time_off_policies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_time_off_policies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_time_off_policies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_time_off_policies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_time_off_policies_id_seq OWNED BY public.business_time_off_policies.id;


--
-- Name: business_time_off_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_time_off_requests (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid,
    restaurant_id bigint,
    request_type character varying(24) DEFAULT 'vacation'::character varying NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    reason text,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_time_off_requests_dates_check CHECK ((end_date >= start_date)),
    CONSTRAINT business_time_off_requests_request_type_check CHECK (((request_type)::text = ANY ((ARRAY['vacation'::character varying, 'sick'::character varying, 'personal'::character varying, 'unpaid'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT business_time_off_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'denied'::character varying, 'cancelled'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.business_time_off_requests OWNER TO baseline_fixture_owner;

--
-- Name: business_time_off_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_time_off_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_time_off_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_time_off_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_time_off_requests_id_seq OWNED BY public.business_time_off_requests.id;


--
-- Name: business_webhooks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_webhooks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    webhook_url character varying(2048) NOT NULL,
    webhook_secret character varying(500),
    event_types character varying(100)[] NOT NULL,
    is_active boolean DEFAULT true,
    max_retries integer DEFAULT 3,
    timeout_seconds integer DEFAULT 30,
    custom_headers jsonb,
    created_by_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    pinned_ip inet,
    webhook_secret_encrypted text,
    webhook_secret_hash character varying(64),
    webhook_secret_last4 character varying(4),
    environment character varying(20) DEFAULT 'production'::character varying NOT NULL,
    CONSTRAINT business_webhooks_environment_check CHECK (((environment)::text = ANY ((ARRAY['test'::character varying, 'production'::character varying])::text[])))
);


ALTER TABLE public.business_webhooks OWNER TO baseline_fixture_owner;

--
-- Name: business_work_exceptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_work_exceptions (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    appointment_id uuid,
    task_id uuid,
    raised_by uuid NOT NULL,
    request_id text NOT NULL,
    kind text NOT NULL,
    category text NOT NULL,
    severity text DEFAULT 'normal'::text NOT NULL,
    description text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    routed_to uuid,
    escalation_level integer DEFAULT 0 NOT NULL,
    escalated_at timestamp with time zone,
    acknowledged_by uuid,
    acknowledged_at timestamp with time zone,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    resolution text,
    version integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    conversation_id uuid,
    CONSTRAINT business_work_exceptions_description_check CHECK (((char_length(description) >= 5) AND (char_length(description) <= 2000))),
    CONSTRAINT business_work_exceptions_kind_check CHECK ((kind = ANY (ARRAY['exception'::text, 'missing_instruction'::text, 'incident'::text, 'access_denied'::text, 'reassignment_request'::text]))),
    CONSTRAINT business_work_exceptions_resolution_check CHECK (((resolution IS NULL) OR (char_length(resolution) <= 1000))),
    CONSTRAINT business_work_exceptions_severity_check CHECK ((severity = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'critical'::text]))),
    CONSTRAINT business_work_exceptions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'resolved'::text, 'dismissed'::text])))
);


ALTER TABLE public.business_work_exceptions OWNER TO baseline_fixture_owner;

--
-- Name: business_work_exceptions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.business_work_exceptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.business_work_exceptions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: business_work_exceptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.business_work_exceptions_id_seq OWNED BY public.business_work_exceptions.id;


--
-- Name: business_work_inbox_state; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.business_work_inbox_state (
    business_id integer NOT NULL,
    user_id uuid NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.business_work_inbox_state OWNER TO baseline_fixture_owner;

--
-- Name: businesses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.businesses (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    business_name character varying(255) NOT NULL,
    ein character varying(20),
    business_type character varying(50),
    address_street character varying(255),
    address_city character varying(100),
    address_state character varying(100),
    address_zip character varying(20),
    is_primary boolean DEFAULT false,
    is_active boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    description character varying(500),
    website character varying(255),
    phone character varying(30),
    logo_url character varying(500),
    tax_rate numeric(5,2) DEFAULT 25.00 NOT NULL,
    invoice_seq integer DEFAULT 0 NOT NULL,
    cover_photo_url text,
    profile_headline character varying(280),
    color_scheme_primary character varying(7),
    color_scheme_secondary character varying(7),
    service_radius_miles integer DEFAULT 10 NOT NULL,
    availability_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    industry_category character varying(50),
    response_rate integer DEFAULT 0 NOT NULL,
    address_country character varying(2) DEFAULT 'US'::character varying NOT NULL,
    active_template character varying(64) DEFAULT 'default'::character varying NOT NULL,
    admin_notes character varying(2000),
    deleted_at timestamp without time zone,
    ai_knowledge text,
    cover_image_url character varying(2048),
    is_business_verified boolean DEFAULT false NOT NULL,
    service_lat numeric(10,7),
    service_lng numeric(10,7),
    service_city character varying(120),
    service_state character varying(120),
    avg_rating numeric(3,2) DEFAULT 0 NOT NULL,
    total_reviews integer DEFAULT 0 NOT NULL,
    completed_jobs_count integer DEFAULT 0 NOT NULL,
    stripe_account_id character varying(255),
    stripe_charges_enabled boolean DEFAULT false NOT NULL,
    stripe_payouts_enabled boolean DEFAULT false NOT NULL,
    stripe_account_status character varying(40),
    is_listed boolean DEFAULT true NOT NULL,
    timezone character varying(100) DEFAULT 'America/Chicago'::character varying,
    business_hours_json jsonb,
    permissions jsonb DEFAULT '{}'::jsonb NOT NULL,
    business_mode character varying(50),
    business_kind character varying(20),
    setup_status character varying(30) DEFAULT 'draft'::character varying NOT NULL,
    currency_code character varying(3),
    creation_idempotency_key character varying(100),
    published_at timestamp with time zone,
    profile_version integer DEFAULT 1 NOT NULL,
    profile_slug public.citext,
    profile_slug_updated_at timestamp with time zone,
    is_hidden_by_admin boolean DEFAULT false NOT NULL,
    hidden_reason text,
    hidden_at timestamp with time zone,
    hidden_by uuid,
    show_services boolean DEFAULT true NOT NULL,
    show_faqs boolean DEFAULT true NOT NULL,
    show_policies boolean DEFAULT true NOT NULL,
    show_gallery boolean DEFAULT true NOT NULL,
    show_hours boolean DEFAULT true NOT NULL,
    admin_review_reason text,
    admin_reviewed_at timestamp with time zone,
    staff_record_retention_years integer DEFAULT 7 NOT NULL,
    ein_encrypted text,
    ein_blind_index text,
    ein_last4 character varying(4),
    tca_registered boolean,
    CONSTRAINT businesses_business_kind_check CHECK (((business_kind IS NULL) OR ((business_kind)::text = ANY ((ARRAY['restaurant'::character varying, 'service'::character varying])::text[])))),
    CONSTRAINT businesses_currency_code_check CHECK (((currency_code IS NULL) OR ((currency_code)::text ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT businesses_ein_blind_index_hex CHECK (((ein_blind_index IS NULL) OR (ein_blind_index ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT businesses_ein_last4_shape CHECK (((ein_last4 IS NULL) OR ((ein_last4)::text ~ '^[A-Za-z0-9]{1,4}$'::text))),
    CONSTRAINT businesses_profile_slug_format CHECK (((profile_slug IS NULL) OR ((profile_slug)::text ~ '^[a-z0-9]([a-z0-9-]{1,62}[a-z0-9])?$'::text))),
    CONSTRAINT businesses_setup_status_check CHECK (((setup_status)::text = ANY ((ARRAY['draft'::character varying, 'in_progress'::character varying, 'ready_for_review'::character varying, 'active'::character varying, 'paused'::character varying, 'archived'::character varying])::text[]))),
    CONSTRAINT businesses_staff_record_retention_years_check CHECK (((staff_record_retention_years >= 1) AND (staff_record_retention_years <= 10))),
    CONSTRAINT chk_businesses_ai_knowledge_len CHECK (((ai_knowledge IS NULL) OR (char_length(ai_knowledge) <= 8000)))
);


ALTER TABLE public.businesses OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN businesses.ein; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.ein IS 'Legacy plaintext tax id, dual-read only (D-2447). New writes use ein_encrypted + ein_blind_index + ein_last4; sweeper nulls this column, later checkpoint drops it.';


--
-- Name: COLUMN businesses.cover_image_url; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.cover_image_url IS 'S3 URL to the business profile cover/background image. Displayed at top of public profile. Max 1 per business.';


--
-- Name: COLUMN businesses.is_business_verified; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.is_business_verified IS 'Set by admin once the business entity has been verified. Replaces the individual background-check / ID-verify badges shown on the public profile.';


--
-- Name: COLUMN businesses.avg_rating; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.avg_rating IS 'Average rating across business_reviews. Kept in sync by trg_business_reviews_aggregates.';


--
-- Name: COLUMN businesses.stripe_account_id; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.stripe_account_id IS 'Per-business Stripe Connect account. Independent of the owner''s personal Connect account.';


--
-- Name: COLUMN businesses.is_listed; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.is_listed IS 'Whether the business appears in public discovery. Independent of the owner''s helper_profiles.is_listed.';


--
-- Name: COLUMN businesses.ein_encrypted; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.ein_encrypted IS 'v2 envelope ciphertext of the business tax id (purpose tax, AAD bound to business id).';


--
-- Name: COLUMN businesses.ein_blind_index; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.ein_blind_index IS 'HMAC blind index of the normalized tax id for dedupe/lookup without decryption.';


--
-- Name: COLUMN businesses.ein_last4; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.ein_last4 IS 'Last 4 alphanumeric characters of the tax id, display only.';


--
-- Name: COLUMN businesses.tca_registered; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.businesses.tca_registered IS 'Declared Haiti TCA status: true charges 10% TCA, false franchise (no TCA), null unknown (domestic HT checkout fails closed)';


--
-- Name: businesses_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.businesses_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.businesses_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: businesses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.businesses_id_seq OWNED BY public.businesses.id;


--
-- Name: calendar_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.calendar_audit_log (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    appointment_id bigint,
    action character varying(50) NOT NULL,
    details jsonb,
    ip_hash character varying(64),
    user_agent_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.calendar_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: calendar_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.calendar_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.calendar_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: calendar_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.calendar_audit_log_id_seq OWNED BY public.calendar_audit_log.id;


--
-- Name: calendar_notifications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.calendar_notifications (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    appointment_id bigint NOT NULL,
    notification_type character varying(30) NOT NULL,
    channel character varying(20) NOT NULL,
    scheduled_send_at timestamp with time zone NOT NULL,
    sent_at timestamp with time zone,
    opened_at timestamp with time zone,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    next_attempt_at timestamp with time zone,
    CONSTRAINT calendar_notifications_channel_check CHECK (((channel)::text = ANY ((ARRAY['in_app'::character varying, 'email'::character varying, 'sms'::character varying, 'push'::character varying])::text[]))),
    CONSTRAINT calendar_notifications_notification_type_check CHECK (((notification_type)::text = ANY ((ARRAY['appointment_requested'::character varying, 'appointment_confirmed'::character varying, 'appointment_cancelled'::character varying, 'appointment_rescheduled'::character varying, 'reminder_24h'::character varying, 'reminder_2h'::character varying, 'reminder_same_day'::character varying, 'appointment_completed'::character varying])::text[]))),
    CONSTRAINT calendar_notifications_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'sent'::character varying, 'failed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.calendar_notifications OWNER TO baseline_fixture_owner;

--
-- Name: calendar_notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.calendar_notifications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.calendar_notifications_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: calendar_notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.calendar_notifications_id_seq OWNED BY public.calendar_notifications.id;


--
-- Name: campaign_analytics_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.campaign_analytics_events (
    id bigint NOT NULL,
    campaign_id bigint NOT NULL,
    campaign_type text DEFAULT 'featured_placement'::text NOT NULL,
    event_type text NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    actor_key text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    dedupe_key text,
    CONSTRAINT campaign_analytics_events_event_type_check CHECK ((event_type = ANY (ARRAY['impression'::text, 'click'::text, 'conversion'::text])))
);


ALTER TABLE public.campaign_analytics_events OWNER TO baseline_fixture_owner;

--
-- Name: campaign_analytics_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.campaign_analytics_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.campaign_analytics_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: campaign_analytics_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.campaign_analytics_events_id_seq OWNED BY public.campaign_analytics_events.id;


--
-- Name: cancellation_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.cancellation_audit_log (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    cancelled_by_id uuid,
    cancelled_by_role character varying(10) NOT NULL,
    counterparty_id uuid,
    fee_reason character varying(50) DEFAULT NULL::character varying,
    fee_amount_cents integer DEFAULT 0,
    fee_status character varying(20) DEFAULT 'none'::character varying,
    hours_before_start numeric(8,2) DEFAULT NULL::numeric,
    cancellation_reason text,
    payment_method character varying(50) DEFAULT NULL::character varying,
    created_at timestamp with time zone DEFAULT now(),
    impersonated_by uuid,
    CONSTRAINT cancellation_audit_log_actor_check CHECK (((cancelled_by_id IS NOT NULL) OR ((cancelled_by_role)::text = 'system'::text))),
    CONSTRAINT cancellation_audit_log_role_check CHECK (((cancelled_by_role)::text = ANY ((ARRAY['customer'::character varying, 'helper'::character varying, 'admin'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.cancellation_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: cancellation_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.cancellation_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.cancellation_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: cancellation_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.cancellation_audit_log_id_seq OWNED BY public.cancellation_audit_log.id;


--
-- Name: cancellation_fees; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.cancellation_fees (
    id bigint NOT NULL,
    job_id uuid NOT NULL,
    audit_log_id bigint,
    payer_id uuid NOT NULL,
    payee_id uuid NOT NULL,
    gross_fee_cents integer NOT NULL,
    helper_gets_cents integer NOT NULL,
    platform_cut_cents integer NOT NULL,
    stripe_fee_cents integer DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying,
    stripe_charge_id character varying(255) DEFAULT NULL::character varying,
    failure_reason text,
    created_at timestamp with time zone DEFAULT now(),
    collected_at timestamp with time zone,
    refunded_at timestamp with time zone,
    stripe_transfer_id character varying(255) DEFAULT NULL::character varying,
    notes text,
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.cancellation_fees OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN cancellation_fees.status; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.cancellation_fees.status IS 'pending | collected | failed | refunded | waived | transfer_pending';


--
-- Name: cancellation_fees_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.cancellation_fees_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.cancellation_fees_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: cancellation_fees_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.cancellation_fees_id_seq OWNED BY public.cancellation_fees.id;


--
-- Name: canned_responses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.canned_responses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    category character varying(100),
    title character varying(255) NOT NULL,
    content text NOT NULL,
    shortcut character varying(50),
    language character varying(10) DEFAULT 'en'::character varying,
    usage_count integer DEFAULT 0,
    is_active boolean DEFAULT true,
    created_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.canned_responses OWNER TO baseline_fixture_owner;

--
-- Name: career_agency_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_agency_links (
    id bigint NOT NULL,
    agency_business_id integer NOT NULL,
    client_business_id integer NOT NULL,
    permissions text[] DEFAULT ARRAY['post_openings'::text, 'manage_pipeline'::text] NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    requested_by uuid,
    decided_by uuid,
    decided_at timestamp with time zone,
    revoked_by uuid,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_agency_links_check CHECK ((agency_business_id <> client_business_id)),
    CONSTRAINT career_agency_links_permissions_check CHECK ((permissions <@ ARRAY['post_openings'::text, 'manage_pipeline'::text, 'source_talent'::text])),
    CONSTRAINT career_agency_links_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'declined'::text, 'revoked'::text])))
);


ALTER TABLE public.career_agency_links OWNER TO baseline_fixture_owner;

--
-- Name: career_agency_links_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_agency_links_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_agency_links_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_agency_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_agency_links_id_seq OWNED BY public.career_agency_links.id;


--
-- Name: career_ai_match_scores; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_ai_match_scores (
    application_id bigint NOT NULL,
    run_id bigint,
    score smallint NOT NULL,
    met text[] DEFAULT ARRAY[]::text[] NOT NULL,
    gaps text[] DEFAULT ARRAY[]::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_ai_match_scores_score_check CHECK (((score >= 0) AND (score <= 100)))
);


ALTER TABLE public.career_ai_match_scores OWNER TO baseline_fixture_owner;

--
-- Name: career_ai_ranking_blocks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_ai_ranking_blocks (
    id bigint NOT NULL,
    scope_type text NOT NULL,
    scope_ref text NOT NULL,
    impact_ratio numeric(6,4),
    reason text NOT NULL,
    report_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    CONSTRAINT career_ai_ranking_blocks_scope_type_check CHECK ((scope_type = ANY (ARRAY['platform'::text, 'market'::text, 'business'::text, 'opening'::text])))
);


ALTER TABLE public.career_ai_ranking_blocks OWNER TO baseline_fixture_owner;

--
-- Name: career_ai_ranking_blocks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_ai_ranking_blocks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_ai_ranking_blocks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_ai_ranking_blocks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_ai_ranking_blocks_id_seq OWNED BY public.career_ai_ranking_blocks.id;


--
-- Name: career_ai_ranking_markets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_ai_ranking_markets (
    market text NOT NULL,
    is_eu boolean DEFAULT false NOT NULL,
    bias_audit_passed_at timestamp with time zone,
    bias_audit_expires_at timestamp with time zone,
    bias_audit_ref text,
    bias_audit_summary_url text,
    ai_act_signed_off_at timestamp with time zone,
    dpia_covers_ranking_at timestamp with time zone,
    enabled boolean DEFAULT false NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_ai_ranking_markets_market_check CHECK ((market ~ '^[A-Z]{2}(-[A-Z0-9]{1,6}){0,2}$'::text))
);


ALTER TABLE public.career_ai_ranking_markets OWNER TO baseline_fixture_owner;

--
-- Name: career_ai_ranking_notices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_ai_ranking_notices (
    opening_id bigint NOT NULL,
    noticed_at timestamp with time zone DEFAULT now() NOT NULL,
    rank_allowed_from timestamp with time zone NOT NULL
);


ALTER TABLE public.career_ai_ranking_notices OWNER TO baseline_fixture_owner;

--
-- Name: career_ai_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_ai_runs (
    id bigint NOT NULL,
    purpose text NOT NULL,
    opening_id bigint,
    model text,
    model_digest text,
    input_hash character(64) NOT NULL,
    output jsonb,
    used boolean DEFAULT false NOT NULL,
    fallback_reason text,
    accepted_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_ai_runs_purpose_check CHECK ((purpose = ANY (ARRAY['extract_opening_requirements'::text, 'extract_profile_skills'::text, 'explain_match'::text, 'rank_applicants'::text, 'translate_draft'::text, 'parse_resume'::text, 'match_resume'::text])))
);


ALTER TABLE public.career_ai_runs OWNER TO baseline_fixture_owner;

--
-- Name: career_ai_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_ai_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_ai_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_ai_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_ai_runs_id_seq OWNED BY public.career_ai_runs.id;


--
-- Name: career_application_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_application_events (
    id bigint NOT NULL,
    application_id bigint NOT NULL,
    actor_user_id uuid,
    from_stage text,
    to_stage text NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reason_code text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL
);


ALTER TABLE public.career_application_events OWNER TO baseline_fixture_owner;

--
-- Name: career_application_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_application_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_application_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_application_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_application_events_id_seq OWNED BY public.career_application_events.id;


--
-- Name: career_applications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_applications (
    id bigint NOT NULL,
    opening_id bigint NOT NULL,
    user_id uuid,
    applicant_email text NOT NULL,
    first_name text NOT NULL,
    last_name text NOT NULL,
    phone text,
    country_code character(2),
    city text,
    timezone text,
    locale text DEFAULT 'en'::text NOT NULL,
    resume_url text,
    cover_letter text,
    work_authorization_status text DEFAULT 'local_authorized'::text NOT NULL,
    willing_to_relocate boolean DEFAULT false NOT NULL,
    languages text[] DEFAULT ARRAY[]::text[] NOT NULL,
    stage text DEFAULT 'received'::text NOT NULL,
    source text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    profile_snapshot jsonb,
    share_event_id bigint,
    invitation_id bigint,
    preferred_location_ids bigint[] DEFAULT ARRAY[]::bigint[] NOT NULL,
    work_auth_country character(2),
    authorized_to_work boolean,
    needs_sponsorship boolean,
    rejection_reason_code text,
    rejection_requirement text,
    rejection_fact_type text,
    decided_by uuid,
    decided_at timestamp with time zone,
    retention_until date,
    retention_rule_id bigint,
    legal_hold boolean DEFAULT false NOT NULL,
    anonymized_at timestamp with time zone,
    resume_storage_key text,
    is_guest boolean DEFAULT false NOT NULL,
    guest_email_verified_at timestamp with time zone,
    guest_age_attested boolean DEFAULT false NOT NULL,
    ai_rank_run_id bigint,
    ai_notice_shown boolean DEFAULT false NOT NULL,
    accommodation_requested boolean DEFAULT false NOT NULL,
    human_review_requested_at timestamp with time zone,
    applicant_number integer,
    hiring_event_id bigint,
    screener_answers jsonb,
    screener_passed boolean,
    employer_viewed_at timestamp with time zone,
    CONSTRAINT career_applications_guest_verified CHECK (((NOT is_guest) OR (guest_email_verified_at IS NOT NULL))),
    CONSTRAINT career_applications_reason_code_check CHECK (((rejection_reason_code IS NULL) OR (rejection_reason_code = ANY (ARRAY['requirements_not_met'::text, 'schedule_mismatch'::text, 'position_filled'::text, 'location_mismatch'::text, 'withdrew_interest'::text, 'no_response'::text, 'other_business_reason'::text])))),
    CONSTRAINT career_applications_stage_check CHECK ((stage = ANY (ARRAY['received'::text, 'screening'::text, 'interview'::text, 'assessment'::text, 'offer'::text, 'hired'::text, 'rejected'::text, 'withdrawn'::text, 'offer_declined'::text, 'closed_unfilled'::text]))),
    CONSTRAINT career_applications_work_authorization_status_check CHECK ((work_authorization_status = ANY (ARRAY['local_authorized'::text, 'visa_sponsorship'::text, 'any'::text, 'not_authorized'::text])))
);


ALTER TABLE public.career_applications OWNER TO baseline_fixture_owner;

--
-- Name: career_applications_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_applications_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_applications_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_applications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_applications_id_seq OWNED BY public.career_applications.id;


--
-- Name: career_background_check_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_background_check_events (
    id bigint NOT NULL,
    background_check_id bigint NOT NULL,
    provider_event_id text,
    event_type text NOT NULL,
    status text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_background_check_events OWNER TO baseline_fixture_owner;

--
-- Name: career_background_check_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_background_check_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_background_check_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_background_check_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_background_check_events_id_seq OWNED BY public.career_background_check_events.id;


--
-- Name: career_background_checks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_background_checks (
    id bigint NOT NULL,
    application_id bigint NOT NULL,
    offer_id bigint NOT NULL,
    business_id integer NOT NULL,
    user_id uuid,
    provider text DEFAULT 'checkr'::text NOT NULL,
    provider_candidate_id text,
    provider_invitation_id text,
    provider_report_id text,
    invitation_url text,
    package text NOT NULL,
    status text DEFAULT 'invited'::text NOT NULL,
    consent_at timestamp with time zone,
    pre_adverse_at timestamp with time zone,
    adverse_at timestamp with time zone,
    completed_at timestamp with time zone,
    requested_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_background_checks_provider_check CHECK ((provider = 'checkr'::text)),
    CONSTRAINT career_background_checks_status_check CHECK ((status = ANY (ARRAY['invited'::text, 'consented'::text, 'pending'::text, 'clear'::text, 'consider'::text, 'pre_adverse_sent'::text, 'disputed'::text, 'adverse_sent'::text, 'cancelled'::text])))
);


ALTER TABLE public.career_background_checks OWNER TO baseline_fixture_owner;

--
-- Name: career_background_checks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_background_checks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_background_checks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_background_checks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_background_checks_id_seq OWNED BY public.career_background_checks.id;


--
-- Name: career_boosts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_boosts (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    opening_id bigint NOT NULL,
    plan text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    price_cents bigint NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    payment_ref text,
    status text DEFAULT 'pending_payment'::text NOT NULL,
    idempotency_key text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_boosts_price_cents_check CHECK ((price_cents >= 0)),
    CONSTRAINT career_boosts_status_check CHECK ((status = ANY (ARRAY['pending_payment'::text, 'active'::text, 'ended'::text, 'cancelled'::text, 'refunded'::text]))),
    CONSTRAINT career_boosts_window CHECK ((ends_at > starts_at))
);


ALTER TABLE public.career_boosts OWNER TO baseline_fixture_owner;

--
-- Name: career_boosts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_boosts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_boosts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_boosts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_boosts_id_seq OWNED BY public.career_boosts.id;


--
-- Name: career_business_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_business_settings (
    business_id integer NOT NULL,
    default_employer_model text DEFAULT 'direct'::text NOT NULL,
    allow_guest_applications_default boolean DEFAULT false NOT NULL,
    hide_identity_default boolean DEFAULT false NOT NULL,
    ai_ranking_default boolean DEFAULT false NOT NULL,
    background_checks_enabled boolean DEFAULT false NOT NULL,
    checkr_account_ref text,
    shift_nudge_threshold smallint DEFAULT 6 NOT NULL,
    clock_in_grace_minutes smallint DEFAULT 7 NOT NULL,
    employer_digest_opt_out boolean DEFAULT false NOT NULL,
    permissible_purpose_certified_at timestamp with time zone,
    permissible_purpose_certified_by uuid,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_business_settings_clock_in_grace_minutes_check CHECK (((clock_in_grace_minutes >= 0) AND (clock_in_grace_minutes <= 60))),
    CONSTRAINT career_business_settings_default_employer_model_check CHECK ((default_employer_model = ANY (ARRAY['direct'::text, 'oxsteed_eor'::text]))),
    CONSTRAINT career_business_settings_shift_nudge_threshold_check CHECK (((shift_nudge_threshold >= 1) AND (shift_nudge_threshold <= 100)))
);


ALTER TABLE public.career_business_settings OWNER TO baseline_fixture_owner;

--
-- Name: career_calendar_connections; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_calendar_connections (
    user_id uuid NOT NULL,
    provider text NOT NULL,
    refresh_token_enc text NOT NULL,
    access_token_enc text,
    access_expires_at timestamp with time zone,
    scope text,
    connected_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone,
    last_error text,
    CONSTRAINT career_calendar_connections_provider_check CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])))
);


ALTER TABLE public.career_calendar_connections OWNER TO baseline_fixture_owner;

--
-- Name: career_calendar_oauth_states; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_calendar_oauth_states (
    state_hash text NOT NULL,
    user_id uuid NOT NULL,
    provider text NOT NULL,
    code_verifier_enc text NOT NULL,
    return_to text,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_calendar_oauth_states_provider_check CHECK ((provider = ANY (ARRAY['google'::text, 'microsoft'::text])))
);


ALTER TABLE public.career_calendar_oauth_states OWNER TO baseline_fixture_owner;

--
-- Name: career_candidate_alert_hits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_candidate_alert_hits (
    alert_id bigint NOT NULL,
    user_id uuid NOT NULL,
    notified_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_candidate_alert_hits OWNER TO baseline_fixture_owner;

--
-- Name: career_candidate_alerts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_candidate_alerts (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    opening_id bigint,
    created_by uuid,
    name character varying(80) NOT NULL,
    criteria jsonb DEFAULT '{}'::jsonb NOT NULL,
    paused boolean DEFAULT false NOT NULL,
    last_run_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_run_truncated boolean DEFAULT false NOT NULL,
    last_run_hits integer DEFAULT 0 NOT NULL
);


ALTER TABLE public.career_candidate_alerts OWNER TO baseline_fixture_owner;

--
-- Name: career_candidate_alerts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_candidate_alerts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_candidate_alerts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_candidate_alerts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_candidate_alerts_id_seq OWNED BY public.career_candidate_alerts.id;


--
-- Name: career_company_answers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_company_answers (
    id bigint NOT NULL,
    question_id bigint NOT NULL,
    author_user_id uuid,
    as_employer boolean DEFAULT false NOT NULL,
    body character varying(1500) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    moderated_by uuid,
    moderated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_company_answers_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'published'::text, 'removed'::text])))
);


ALTER TABLE public.career_company_answers OWNER TO baseline_fixture_owner;

--
-- Name: career_company_answers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_company_answers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_company_answers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_company_answers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_company_answers_id_seq OWNED BY public.career_company_answers.id;


--
-- Name: career_company_questions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_company_questions (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    author_user_id uuid,
    body character varying(500) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    moderated_by uuid,
    moderated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_company_questions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'published'::text, 'removed'::text])))
);


ALTER TABLE public.career_company_questions OWNER TO baseline_fixture_owner;

--
-- Name: career_company_questions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_company_questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_company_questions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_company_questions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_company_questions_id_seq OWNED BY public.career_company_questions.id;


--
-- Name: career_company_review_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_company_review_reports (
    review_id bigint NOT NULL,
    reporter_user_id uuid NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_company_review_reports_reason_check CHECK ((reason = ANY (ARRAY['false_information'::text, 'discriminatory'::text, 'harassment'::text, 'private_information'::text, 'spam'::text, 'conflict_of_interest'::text, 'other'::text])))
);


ALTER TABLE public.career_company_review_reports OWNER TO baseline_fixture_owner;

--
-- Name: career_company_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_company_reviews (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    author_user_id uuid,
    relationship text NOT NULL,
    job_title character varying(120),
    overall smallint NOT NULL,
    work_life smallint,
    pay_benefits smallint,
    security_advancement smallint,
    management smallint,
    culture smallint,
    headline character varying(140) NOT NULL,
    pros character varying(2000),
    cons character varying(2000),
    status text DEFAULT 'pending'::text NOT NULL,
    moderation_reason text,
    moderated_by uuid,
    moderated_at timestamp with time zone,
    employer_response character varying(2000),
    employer_response_by uuid,
    employer_response_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_company_reviews_culture_check CHECK (((culture IS NULL) OR ((culture >= 1) AND (culture <= 5)))),
    CONSTRAINT career_company_reviews_management_check CHECK (((management IS NULL) OR ((management >= 1) AND (management <= 5)))),
    CONSTRAINT career_company_reviews_overall_check CHECK (((overall >= 1) AND (overall <= 5))),
    CONSTRAINT career_company_reviews_pay_benefits_check CHECK (((pay_benefits IS NULL) OR ((pay_benefits >= 1) AND (pay_benefits <= 5)))),
    CONSTRAINT career_company_reviews_relationship_check CHECK ((relationship = ANY (ARRAY['current'::text, 'former'::text]))),
    CONSTRAINT career_company_reviews_security_advancement_check CHECK (((security_advancement IS NULL) OR ((security_advancement >= 1) AND (security_advancement <= 5)))),
    CONSTRAINT career_company_reviews_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'published'::text, 'rejected'::text, 'removed'::text]))),
    CONSTRAINT career_company_reviews_work_life_check CHECK (((work_life IS NULL) OR ((work_life >= 1) AND (work_life <= 5))))
);


ALTER TABLE public.career_company_reviews OWNER TO baseline_fixture_owner;

--
-- Name: career_company_reviews_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_company_reviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_company_reviews_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_company_reviews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_company_reviews_id_seq OWNED BY public.career_company_reviews.id;


--
-- Name: career_email_outbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_email_outbox (
    id bigint NOT NULL,
    delivery_key text NOT NULL,
    notification_id bigint,
    user_id uuid NOT NULL,
    email text NOT NULL,
    language text DEFAULT 'en'::text NOT NULL,
    type text NOT NULL,
    params jsonb DEFAULT '{}'::jsonb NOT NULL,
    action_url text,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT career_email_outbox_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT career_email_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text])))
);


ALTER TABLE public.career_email_outbox OWNER TO baseline_fixture_owner;

--
-- Name: career_email_outbox_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_email_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_email_outbox_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_email_outbox_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_email_outbox_id_seq OWNED BY public.career_email_outbox.id;


--
-- Name: career_employer_follows; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_employer_follows (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    business_id integer,
    is_platform boolean DEFAULT false NOT NULL,
    notify boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_employer_follows_check CHECK (((is_platform AND (business_id IS NULL)) OR ((NOT is_platform) AND (business_id IS NOT NULL))))
);


ALTER TABLE public.career_employer_follows OWNER TO baseline_fixture_owner;

--
-- Name: career_employer_follows_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_employer_follows_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_employer_follows_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_employer_follows_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_employer_follows_id_seq OWNED BY public.career_employer_follows.id;


--
-- Name: career_employer_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_employer_profiles (
    business_id integer NOT NULL,
    about character varying(4000),
    why_join character varying(4000),
    show_phone boolean DEFAULT false NOT NULL,
    show_map boolean DEFAULT false NOT NULL,
    same_day_hiring boolean DEFAULT false NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_employer_profiles OWNER TO baseline_fixture_owner;

--
-- Name: career_employer_subscriptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_employer_subscriptions (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    plan text NOT NULL,
    status text NOT NULL,
    stripe_customer_id text,
    stripe_subscription_id text,
    checkout_session_id text,
    trial_ends_at timestamp with time zone,
    current_period_end timestamp with time zone,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    referral_code_id bigint,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_employer_subscriptions_plan_check CHECK ((plan = ANY (ARRAY['starter'::text, 'growth'::text, 'pro'::text]))),
    CONSTRAINT career_employer_subscriptions_status_check CHECK ((status = ANY (ARRAY['checkout_pending'::text, 'trialing'::text, 'active'::text, 'past_due'::text, 'canceled'::text, 'incomplete'::text, 'unpaid'::text])))
);


ALTER TABLE public.career_employer_subscriptions OWNER TO baseline_fixture_owner;

--
-- Name: career_employer_subscriptions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_employer_subscriptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_employer_subscriptions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_employer_subscriptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_employer_subscriptions_id_seq OWNED BY public.career_employer_subscriptions.id;


--
-- Name: career_eor_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_eor_assignments (
    id bigint NOT NULL,
    member_id bigint,
    business_id integer NOT NULL,
    user_id uuid,
    application_id bigint,
    partner text NOT NULL,
    partner_worker_ref text,
    state_or_country text NOT NULL,
    status text DEFAULT 'enrolling'::text NOT NULL,
    workers_comp_class text,
    started_at timestamp with time zone,
    ended_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_eor_assignments_status_check CHECK ((status = ANY (ARRAY['enrolling'::text, 'ready'::text, 'active'::text, 'ended'::text, 'failed'::text])))
);


ALTER TABLE public.career_eor_assignments OWNER TO baseline_fixture_owner;

--
-- Name: career_eor_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_eor_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_eor_assignments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_eor_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_eor_assignments_id_seq OWNED BY public.career_eor_assignments.id;


--
-- Name: career_eor_markets; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_eor_markets (
    country character(2) NOT NULL,
    region text DEFAULT ''::text NOT NULL,
    licence_ref text NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone
);


ALTER TABLE public.career_eor_markets OWNER TO baseline_fixture_owner;

--
-- Name: career_fact_disputes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_fact_disputes (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    fact_type text NOT NULL,
    fact_id bigint,
    source_ref jsonb DEFAULT '{}'::jsonb NOT NULL,
    reason text NOT NULL,
    hide_while_reviewing boolean DEFAULT true NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    resolution_note text,
    resolved_by uuid,
    due_at timestamp with time zone DEFAULT (now() + '30 days'::interval) NOT NULL,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_fact_disputes_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 1000))),
    CONSTRAINT career_fact_disputes_status_check CHECK ((status = ANY (ARRAY['open'::text, 'upheld'::text, 'rejected'::text])))
);


ALTER TABLE public.career_fact_disputes OWNER TO baseline_fixture_owner;

--
-- Name: career_fact_disputes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_fact_disputes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_fact_disputes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_fact_disputes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_fact_disputes_id_seq OWNED BY public.career_fact_disputes.id;


--
-- Name: career_fairness_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_fairness_reports (
    id bigint NOT NULL,
    scope_type text NOT NULL,
    scope_ref text NOT NULL,
    period_start date NOT NULL,
    period_end date NOT NULL,
    kind text DEFAULT 'quarterly'::text NOT NULL,
    metrics jsonb NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    CONSTRAINT career_fairness_reports_kind_check CHECK ((kind = ANY (ARRAY['quarterly'::text, 'monthly_ranking'::text]))),
    CONSTRAINT career_fairness_reports_scope_type_check CHECK ((scope_type = ANY (ARRAY['platform'::text, 'business'::text, 'opening'::text])))
);


ALTER TABLE public.career_fairness_reports OWNER TO baseline_fixture_owner;

--
-- Name: career_fairness_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_fairness_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_fairness_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_fairness_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_fairness_reports_id_seq OWNED BY public.career_fairness_reports.id;


--
-- Name: career_follow_notify_progress; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_follow_notify_progress (
    opening_id bigint NOT NULL,
    last_user_id uuid,
    completed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_follow_notify_progress OWNER TO baseline_fixture_owner;

--
-- Name: career_guest_apply_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_guest_apply_requests (
    id bigint NOT NULL,
    opening_id bigint NOT NULL,
    email text NOT NULL,
    token_hash character(64) NOT NULL,
    ip_hash character(64),
    payload jsonb NOT NULL,
    locale text DEFAULT 'en'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    confirmed_at timestamp with time zone,
    application_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_guest_apply_requests OWNER TO baseline_fixture_owner;

--
-- Name: career_guest_apply_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_guest_apply_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_guest_apply_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_guest_apply_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_guest_apply_requests_id_seq OWNED BY public.career_guest_apply_requests.id;


--
-- Name: career_hiring_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_hiring_events (
    id bigint NOT NULL,
    business_id integer,
    brand_id bigint,
    name character varying(160) NOT NULL,
    location_ids bigint[] DEFAULT ARRAY[]::bigint[] NOT NULL,
    opening_ids bigint[] DEFAULT ARRAY[]::bigint[] NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    plan text NOT NULL,
    price_cents bigint DEFAULT 0 NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    payment_ref text,
    status text DEFAULT 'pending_payment'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_hiring_events_owner CHECK (((business_id IS NOT NULL) OR (brand_id IS NOT NULL))),
    CONSTRAINT career_hiring_events_price_cents_check CHECK ((price_cents >= 0)),
    CONSTRAINT career_hiring_events_status_check CHECK ((status = ANY (ARRAY['pending_payment'::text, 'active'::text, 'ended'::text, 'cancelled'::text]))),
    CONSTRAINT career_hiring_events_window CHECK ((ends_at > starts_at))
);


ALTER TABLE public.career_hiring_events OWNER TO baseline_fixture_owner;

--
-- Name: career_hiring_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_hiring_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_hiring_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_hiring_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_hiring_events_id_seq OWNED BY public.career_hiring_events.id;


--
-- Name: career_hiring_scopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_hiring_scopes (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    membership_id bigint NOT NULL,
    scope_level text NOT NULL,
    region_id bigint,
    granted_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT career_hiring_scopes_scope_level_check CHECK ((scope_level = ANY (ARRAY['brand'::text, 'region'::text]))),
    CONSTRAINT career_hiring_scopes_shape CHECK ((((scope_level = 'brand'::text) AND (region_id IS NULL)) OR ((scope_level = 'region'::text) AND (region_id IS NOT NULL))))
);


ALTER TABLE public.career_hiring_scopes OWNER TO baseline_fixture_owner;

--
-- Name: career_hiring_scopes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_hiring_scopes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_hiring_scopes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_hiring_scopes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_hiring_scopes_id_seq OWNED BY public.career_hiring_scopes.id;


--
-- Name: career_interview_availability; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_interview_availability (
    id bigint NOT NULL,
    business_id integer,
    is_platform boolean DEFAULT false NOT NULL,
    user_id uuid NOT NULL,
    weekday smallint NOT NULL,
    start_minute smallint NOT NULL,
    end_minute smallint NOT NULL,
    timezone text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_interview_availability_check CHECK ((end_minute > start_minute)),
    CONSTRAINT career_interview_availability_check1 CHECK (((is_platform AND (business_id IS NULL)) OR ((NOT is_platform) AND (business_id IS NOT NULL)))),
    CONSTRAINT career_interview_availability_end_minute_check CHECK (((end_minute >= 1) AND (end_minute <= 1440))),
    CONSTRAINT career_interview_availability_start_minute_check CHECK (((start_minute >= 0) AND (start_minute <= 1439))),
    CONSTRAINT career_interview_availability_weekday_check CHECK (((weekday >= 0) AND (weekday <= 6)))
);


ALTER TABLE public.career_interview_availability OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_availability_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_interview_availability_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_interview_availability_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_availability_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_interview_availability_id_seq OWNED BY public.career_interview_availability.id;


--
-- Name: career_interview_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_interview_notes (
    id bigint NOT NULL,
    interview_id bigint NOT NULL,
    author_user_id uuid,
    rating smallint,
    recommendation text,
    note character varying(4000),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_interview_notes_rating_check CHECK (((rating IS NULL) OR ((rating >= 1) AND (rating <= 5)))),
    CONSTRAINT career_interview_notes_recommendation_check CHECK (((recommendation IS NULL) OR (recommendation = ANY (ARRAY['advance'::text, 'hold'::text, 'decline'::text]))))
);


ALTER TABLE public.career_interview_notes OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_interview_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_interview_notes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_interview_notes_id_seq OWNED BY public.career_interview_notes.id;


--
-- Name: career_interview_proposal_slots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_interview_proposal_slots (
    id bigint NOT NULL,
    proposal_id bigint NOT NULL,
    starts_at timestamp with time zone NOT NULL
);


ALTER TABLE public.career_interview_proposal_slots OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_proposal_slots_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_interview_proposal_slots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_interview_proposal_slots_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_proposal_slots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_interview_proposal_slots_id_seq OWNED BY public.career_interview_proposal_slots.id;


--
-- Name: career_interview_proposals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_interview_proposals (
    id bigint NOT NULL,
    application_id bigint NOT NULL,
    interviewer_user_id uuid,
    created_by uuid,
    mode text NOT NULL,
    duration_minutes smallint NOT NULL,
    timezone text NOT NULL,
    location text,
    notes text,
    use_video_room boolean DEFAULT false NOT NULL,
    sms_reminder boolean DEFAULT false NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    candidate_message character varying(500),
    expires_at timestamp with time zone NOT NULL,
    booked_interview_id bigint,
    reschedule_of_interview_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_interview_proposals_duration_minutes_check CHECK (((duration_minutes >= 10) AND (duration_minutes <= 240))),
    CONSTRAINT career_interview_proposals_mode_check CHECK ((mode = ANY (ARRAY['video'::text, 'phone'::text, 'onsite'::text]))),
    CONSTRAINT career_interview_proposals_status_check CHECK ((status = ANY (ARRAY['open'::text, 'booked'::text, 'cancelled'::text, 'expired'::text, 'declined'::text])))
);


ALTER TABLE public.career_interview_proposals OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_proposals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_interview_proposals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_interview_proposals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_proposals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_interview_proposals_id_seq OWNED BY public.career_interview_proposals.id;


--
-- Name: career_interview_slots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_interview_slots (
    id bigint NOT NULL,
    hiring_event_id bigint NOT NULL,
    location_id bigint,
    starts_at timestamp with time zone NOT NULL,
    duration_minutes smallint DEFAULT 30 NOT NULL,
    capacity smallint DEFAULT 10 NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_interview_slots_capacity_check CHECK (((capacity >= 1) AND (capacity <= 200)))
);


ALTER TABLE public.career_interview_slots OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_slots_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_interview_slots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_interview_slots_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_interview_slots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_interview_slots_id_seq OWNED BY public.career_interview_slots.id;


--
-- Name: career_interviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_interviews (
    id bigint NOT NULL,
    application_id bigint NOT NULL,
    scheduled_at timestamp with time zone NOT NULL,
    timezone text DEFAULT 'UTC'::text NOT NULL,
    mode text DEFAULT 'video'::text NOT NULL,
    location text,
    status text DEFAULT 'scheduled'::text NOT NULL,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    duration_minutes smallint DEFAULT 30 NOT NULL,
    ics_uid text,
    cancelled_at timestamp with time zone,
    reminder_sent_at timestamp with time zone,
    group_slot_id bigint,
    interviewer_user_id uuid,
    proposal_id bigint,
    candidate_confirmed_at timestamp with time zone,
    reschedule_requested_at timestamp with time zone,
    reschedule_reason text,
    rescheduled_from_id bigint,
    ics_sequence integer DEFAULT 0 NOT NULL,
    video_room_key text,
    sms_reminder boolean DEFAULT false NOT NULL,
    CONSTRAINT career_interviews_mode_check CHECK ((mode = ANY (ARRAY['video'::text, 'phone'::text, 'onsite'::text]))),
    CONSTRAINT career_interviews_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'completed'::text, 'cancelled'::text, 'no_show'::text])))
);


ALTER TABLE public.career_interviews OWNER TO baseline_fixture_owner;

--
-- Name: career_interviews_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_interviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_interviews_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_interviews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_interviews_id_seq OWNED BY public.career_interviews.id;


--
-- Name: career_invitation_locks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_invitation_locks (
    business_id integer NOT NULL
);


ALTER TABLE public.career_invitation_locks OWNER TO baseline_fixture_owner;

--
-- Name: career_invitations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_invitations (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    opening_id bigint,
    user_id uuid NOT NULL,
    sent_by uuid,
    source text NOT NULL,
    reason_code text NOT NULL,
    message text,
    status text DEFAULT 'sent'::text NOT NULL,
    permissible_purpose_certified boolean DEFAULT false NOT NULL,
    expires_at timestamp with time zone DEFAULT (now() + '14 days'::interval) NOT NULL,
    responded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_invitations_message_check CHECK (((message IS NULL) OR (char_length(message) <= 500))),
    CONSTRAINT career_invitations_reason_code_check CHECK ((reason_code = ANY (ARRAY['worked_with_us'::text, 'great_reviews'::text, 'certified'::text, 'skills_match'::text, 'nearby'::text]))),
    CONSTRAINT career_invitations_source_check CHECK ((source = ANY (ARRAY['talent_you_know'::text, 'talent_search'::text]))),
    CONSTRAINT career_invitations_status_check CHECK ((status = ANY (ARRAY['sent'::text, 'viewed'::text, 'applied'::text, 'declined'::text, 'expired'::text])))
);


ALTER TABLE public.career_invitations OWNER TO baseline_fixture_owner;

--
-- Name: career_invitations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_invitations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_invitations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_invitations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_invitations_id_seq OWNED BY public.career_invitations.id;


--
-- Name: career_job_alert_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_job_alert_deliveries (
    alert_id bigint NOT NULL,
    opening_id bigint NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_job_alert_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: career_job_alerts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_job_alerts (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    name character varying(80) NOT NULL,
    criteria jsonb DEFAULT '{}'::jsonb NOT NULL,
    frequency text DEFAULT 'daily'::text NOT NULL,
    channels text[] DEFAULT ARRAY['email'::text, 'in_app'::text] NOT NULL,
    paused boolean DEFAULT false NOT NULL,
    last_checked_at timestamp with time zone DEFAULT now() NOT NULL,
    last_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_job_alerts_channels_check CHECK ((channels <@ ARRAY['email'::text, 'in_app'::text, 'push'::text, 'sms'::text])),
    CONSTRAINT career_job_alerts_frequency_check CHECK ((frequency = ANY (ARRAY['instant'::text, 'daily'::text, 'weekly'::text])))
);


ALTER TABLE public.career_job_alerts OWNER TO baseline_fixture_owner;

--
-- Name: career_job_alerts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_job_alerts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_job_alerts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_job_alerts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_job_alerts_id_seq OWNED BY public.career_job_alerts.id;


--
-- Name: career_message_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_message_reports (
    id bigint NOT NULL,
    message_id bigint NOT NULL,
    reporter_user_id uuid,
    reason text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_message_reports_reason_check CHECK ((reason = ANY (ARRAY['harassment'::text, 'scam'::text, 'discrimination'::text, 'spam'::text, 'asks_for_payment'::text, 'other'::text]))),
    CONSTRAINT career_message_reports_status_check CHECK ((status = ANY (ARRAY['open'::text, 'dismissed'::text, 'actioned'::text])))
);


ALTER TABLE public.career_message_reports OWNER TO baseline_fixture_owner;

--
-- Name: career_message_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_message_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_message_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_message_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_message_reports_id_seq OWNED BY public.career_message_reports.id;


--
-- Name: career_message_templates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_message_templates (
    id bigint NOT NULL,
    business_id integer,
    is_platform boolean DEFAULT false NOT NULL,
    name character varying(80) NOT NULL,
    body character varying(2000) NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT career_message_templates_check CHECK (((is_platform AND (business_id IS NULL)) OR ((NOT is_platform) AND (business_id IS NOT NULL))))
);


ALTER TABLE public.career_message_templates OWNER TO baseline_fixture_owner;

--
-- Name: career_message_templates_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_message_templates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_message_templates_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_message_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_message_templates_id_seq OWNED BY public.career_message_templates.id;


--
-- Name: career_message_threads; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_message_threads (
    id bigint NOT NULL,
    application_id bigint NOT NULL,
    last_message_at timestamp with time zone,
    candidate_last_read_at timestamp with time zone,
    team_last_read_at timestamp with time zone,
    closed_at timestamp with time zone,
    closed_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_message_threads OWNER TO baseline_fixture_owner;

--
-- Name: career_message_threads_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_message_threads_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_message_threads_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_message_threads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_message_threads_id_seq OWNED BY public.career_message_threads.id;


--
-- Name: career_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_messages (
    id bigint NOT NULL,
    thread_id bigint NOT NULL,
    sender_user_id uuid,
    sender_side text NOT NULL,
    body text NOT NULL,
    contact_flags jsonb DEFAULT '{}'::jsonb NOT NULL,
    template_id bigint,
    hidden_at timestamp with time zone,
    hidden_by uuid,
    hidden_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_messages_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 4000))),
    CONSTRAINT career_messages_sender_side_check CHECK ((sender_side = ANY (ARRAY['candidate'::text, 'employer'::text])))
);


ALTER TABLE public.career_messages OWNER TO baseline_fixture_owner;

--
-- Name: career_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_messages_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_messages_id_seq OWNED BY public.career_messages.id;


--
-- Name: career_offer_compensation_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_offer_compensation_private (
    offer_id bigint NOT NULL,
    compensation_encrypted text NOT NULL,
    pay_cents_encrypted text NOT NULL,
    snapshot_pay_encrypted text NOT NULL,
    CONSTRAINT career_offer_compensation_private_v2 CHECK (((compensation_encrypted ~~ 'v2.%'::text) AND (pay_cents_encrypted ~~ 'v2.%'::text) AND (snapshot_pay_encrypted ~~ 'v2.%'::text)))
);


ALTER TABLE public.career_offer_compensation_private OWNER TO baseline_fixture_owner;

--
-- Name: career_offers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_offers (
    id bigint NOT NULL,
    application_id bigint NOT NULL,
    title text NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    compensation numeric(12,2),
    compensation_period text DEFAULT 'yearly'::text NOT NULL,
    start_date date,
    expires_at timestamp with time zone,
    team_role text,
    status text DEFAULT 'pending'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    location_id bigint,
    job_role_code text,
    pay_cents bigint,
    pay_period text,
    outside_posted_range_reason text,
    first_shift jsonb,
    conditions text[] DEFAULT ARRAY['identity_verified'::text] NOT NULL,
    employer_model text DEFAULT 'direct'::text NOT NULL,
    above_range boolean DEFAULT false NOT NULL,
    above_range_approved_by uuid,
    above_range_approved_at timestamp with time zone,
    letter_storage_key text,
    accepted_terms_snapshot jsonb,
    is_conditional boolean DEFAULT false NOT NULL,
    expiry_warned_at timestamp with time zone,
    withdrawn_reason text,
    CONSTRAINT career_offers_compensation_period_check CHECK ((compensation_period = ANY (ARRAY['hourly'::text, 'daily'::text, 'per_shift'::text, 'monthly'::text, 'yearly'::text]))),
    CONSTRAINT career_offers_pay_nonneg CHECK (((pay_cents IS NULL) OR (pay_cents >= 0))),
    CONSTRAINT career_offers_pay_period_check CHECK (((pay_period IS NULL) OR (pay_period = ANY (ARRAY['hourly'::text, 'daily'::text, 'per_shift'::text, 'monthly'::text, 'yearly'::text])))),
    CONSTRAINT career_offers_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'awaiting_approval'::text, 'accepted'::text, 'declined'::text, 'withdrawn'::text, 'expired'::text]))),
    CONSTRAINT career_offers_team_role_check CHECK (((team_role IS NULL) OR (team_role = ANY (ARRAY['employee'::text, 'manager'::text, 'representative'::text, 'support_agent'::text]))))
);


ALTER TABLE public.career_offers OWNER TO baseline_fixture_owner;

--
-- Name: career_offers_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_offers_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_offers_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_offers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_offers_id_seq OWNED BY public.career_offers.id;


--
-- Name: career_onboarding_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_onboarding_runs (
    id bigint NOT NULL,
    application_id bigint NOT NULL,
    offer_id bigint NOT NULL,
    business_id integer,
    member_id bigint,
    user_id uuid,
    acting_user_id uuid,
    status text DEFAULT 'running'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT career_onboarding_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'done'::text, 'needs_action'::text, 'failed'::text])))
);


ALTER TABLE public.career_onboarding_runs OWNER TO baseline_fixture_owner;

--
-- Name: career_onboarding_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_onboarding_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_onboarding_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_onboarding_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_onboarding_runs_id_seq OWNED BY public.career_onboarding_runs.id;


--
-- Name: career_onboarding_steps; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_onboarding_steps (
    run_id bigint NOT NULL,
    step text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_onboarding_steps_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'done'::text, 'skipped'::text, 'failed'::text, 'needs_action'::text]))),
    CONSTRAINT career_onboarding_steps_step_check CHECK ((step = ANY (ARRAY['membership'::text, 'location'::text, 'pin'::text, 'training'::text, 'documents'::text, 'age_confirmed'::text, 'eor_enrollment'::text, 'first_shift'::text, 'payroll_handoff'::text, 'notify'::text])))
);


ALTER TABLE public.career_onboarding_steps OWNER TO baseline_fixture_owner;

--
-- Name: career_opening_background_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_opening_background_private (
    opening_id bigint NOT NULL,
    background_check_package_encrypted text NOT NULL,
    background_check_reason_encrypted text NOT NULL
);


ALTER TABLE public.career_opening_background_private OWNER TO baseline_fixture_owner;

--
-- Name: career_opening_metric_marks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_opening_metric_marks (
    opening_id bigint NOT NULL,
    day date NOT NULL,
    metric text NOT NULL,
    viewer_hash text NOT NULL
);


ALTER TABLE public.career_opening_metric_marks OWNER TO baseline_fixture_owner;

--
-- Name: career_opening_metrics_daily; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_opening_metrics_daily (
    opening_id bigint NOT NULL,
    day date NOT NULL,
    impressions integer DEFAULT 0 NOT NULL,
    views integer DEFAULT 0 NOT NULL,
    apply_starts integer DEFAULT 0 NOT NULL,
    applications integer DEFAULT 0 NOT NULL,
    saves integer DEFAULT 0 NOT NULL,
    shares integer DEFAULT 0 NOT NULL
);


ALTER TABLE public.career_opening_metrics_daily OWNER TO baseline_fixture_owner;

--
-- Name: career_opening_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_opening_reports (
    id bigint NOT NULL,
    opening_id bigint NOT NULL,
    reporter_user_id uuid,
    reporter_ip_hash text,
    reason text NOT NULL,
    details character varying(1000),
    status text DEFAULT 'open'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    resolution_note character varying(500),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_opening_reports_reason_check CHECK ((reason = ANY (ARRAY['scam'::text, 'asks_for_payment'::text, 'discriminatory'::text, 'misleading_pay'::text, 'fake_employer'::text, 'offensive'::text, 'not_a_job'::text, 'other'::text]))),
    CONSTRAINT career_opening_reports_status_check CHECK ((status = ANY (ARRAY['open'::text, 'dismissed'::text, 'actioned'::text])))
);


ALTER TABLE public.career_opening_reports OWNER TO baseline_fixture_owner;

--
-- Name: career_opening_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_opening_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_opening_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_opening_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_opening_reports_id_seq OWNED BY public.career_opening_reports.id;


--
-- Name: career_openings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_openings (
    id bigint NOT NULL,
    employer_type text NOT NULL,
    business_id integer,
    slug text NOT NULL,
    title text NOT NULL,
    department text DEFAULT 'other'::text NOT NULL,
    employment_type text DEFAULT 'full_time'::text NOT NULL,
    workplace_type text DEFAULT 'hybrid'::text NOT NULL,
    country_code character(2),
    region text,
    city text,
    timezone text,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    compensation_min numeric(12,2),
    compensation_max numeric(12,2),
    compensation_period text DEFAULT 'yearly'::text NOT NULL,
    work_authorization text DEFAULT 'local_authorized'::text NOT NULL,
    languages text[] DEFAULT ARRAY['en'::text] NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    requirements text DEFAULT ''::text NOT NULL,
    benefits text DEFAULT ''::text NOT NULL,
    team_role text,
    status text DEFAULT 'draft'::text NOT NULL,
    opens_at timestamp with time zone,
    closes_at timestamp with time zone,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    path_stage text,
    job_role_code text,
    brand_id bigint,
    restaurant_id bigint,
    region_id bigint,
    location_ids bigint[] DEFAULT ARRAY[]::bigint[] NOT NULL,
    postal_centroid_id integer,
    employer_model text DEFAULT 'direct'::text NOT NULL,
    allow_guest_applications boolean DEFAULT false NOT NULL,
    hide_identity_until_offer boolean DEFAULT false NOT NULL,
    ai_ranking_enabled boolean DEFAULT false NOT NULL,
    background_check_required boolean DEFAULT false NOT NULL,
    background_check_package text,
    background_check_reason text,
    promoted_until timestamp with time zone,
    boost_id bigint,
    benefits_summary text,
    schedule_summary text,
    required_credentials text[] DEFAULT ARRAY[]::text[] NOT NULL,
    preferred_credentials text[] DEFAULT ARRAY[]::text[] NOT NULL,
    required_languages text[] DEFAULT ARRAY[]::text[] NOT NULL,
    min_age smallint DEFAULT 18 NOT NULL,
    min_age_reason text,
    applications_close_at timestamp with time zone,
    pay_required_reason text,
    content_locale text DEFAULT 'en'::text NOT NULL,
    translations jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_internal boolean DEFAULT false NOT NULL,
    sponsorship_available boolean DEFAULT false NOT NULL,
    requirement_tags jsonb DEFAULT '{}'::jsonb NOT NULL,
    moderation_status text DEFAULT 'ok'::text NOT NULL,
    removed_reason text,
    removed_by uuid,
    removed_at timestamp with time zone,
    hiring_event_id bigint,
    published_at timestamp with time zone,
    filled_at timestamp with time zone,
    closed_at timestamp with time zone,
    search_tsv tsvector GENERATED ALWAYS AS (((setweight(to_tsvector('simple'::regconfig, COALESCE(title, ''::text)), 'A'::"char") || setweight(to_tsvector('simple'::regconfig, COALESCE(description, ''::text)), 'B'::"char")) || setweight(to_tsvector('simple'::regconfig, COALESCE(requirements, ''::text)), 'C'::"char"))) STORED,
    industry text,
    experience_level text,
    same_day_hire boolean DEFAULT false NOT NULL,
    urgently_hiring boolean DEFAULT false NOT NULL,
    screener_auto_reject boolean DEFAULT false NOT NULL,
    posted_by_agency_id integer,
    CONSTRAINT career_openings_compensation_period_check CHECK ((compensation_period = ANY (ARRAY['hourly'::text, 'daily'::text, 'per_shift'::text, 'monthly'::text, 'yearly'::text]))),
    CONSTRAINT career_openings_employer_model_check CHECK (((employer_model = 'direct'::text) OR ((employer_model = 'oxsteed_eor'::text) AND (path_stage = ANY (ARRAY['shift'::text, 'seasonal'::text, 'temporary'::text])) AND (employer_type = 'business'::text)))),
    CONSTRAINT career_openings_employer_shape CHECK ((((employer_type = 'platform'::text) AND (business_id IS NULL)) OR ((employer_type = 'business'::text) AND (business_id IS NOT NULL)))),
    CONSTRAINT career_openings_employer_type_check CHECK ((employer_type = ANY (ARRAY['platform'::text, 'business'::text]))),
    CONSTRAINT career_openings_employment_type_check CHECK ((employment_type = ANY (ARRAY['full_time'::text, 'part_time'::text, 'contract'::text, 'intern'::text, 'seasonal'::text, 'temporary'::text]))),
    CONSTRAINT career_openings_experience_level_check CHECK (((experience_level IS NULL) OR (experience_level = ANY (ARRAY['no_experience'::text, 'entry'::text, 'mid'::text, 'senior'::text, 'manager'::text, 'executive'::text, 'internship'::text])))),
    CONSTRAINT career_openings_industry_check CHECK (((industry IS NULL) OR (industry = ANY (ARRAY['food_service'::text, 'hospitality'::text, 'retail'::text, 'healthcare'::text, 'construction'::text, 'skilled_trades'::text, 'transportation'::text, 'warehouse_logistics'::text, 'cleaning_facilities'::text, 'manufacturing'::text, 'education'::text, 'technology'::text, 'finance'::text, 'professional_services'::text, 'beauty_wellness'::text, 'security'::text, 'agriculture'::text, 'nonprofit'::text, 'government'::text, 'other'::text])))),
    CONSTRAINT career_openings_min_age_floor CHECK (((min_age >= 18) AND (min_age <= 25))),
    CONSTRAINT career_openings_moderation_check CHECK ((moderation_status = ANY (ARRAY['ok'::text, 'flagged'::text, 'removed'::text]))),
    CONSTRAINT career_openings_path_stage_check CHECK (((path_stage IS NULL) OR (path_stage = ANY (ARRAY['shift'::text, 'part_time'::text, 'full_time'::text, 'seasonal'::text, 'temporary'::text, 'contract'::text, 'intern'::text])))),
    CONSTRAINT career_openings_pay_sane CHECK ((((compensation_min IS NULL) OR (compensation_min >= (0)::numeric)) AND ((compensation_max IS NULL) OR (compensation_max >= (0)::numeric)) AND ((compensation_min IS NULL) OR (compensation_max IS NULL) OR (compensation_min <= compensation_max)))),
    CONSTRAINT career_openings_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'open'::text, 'paused'::text, 'closed'::text, 'filled'::text]))),
    CONSTRAINT career_openings_team_role_check CHECK (((team_role IS NULL) OR (team_role = ANY (ARRAY['employee'::text, 'manager'::text, 'representative'::text, 'support_agent'::text])))),
    CONSTRAINT career_openings_work_authorization_check CHECK ((work_authorization = ANY (ARRAY['local_authorized'::text, 'visa_sponsorship'::text, 'any'::text]))),
    CONSTRAINT career_openings_workplace_type_check CHECK ((workplace_type = ANY (ARRAY['onsite'::text, 'hybrid'::text, 'remote'::text])))
);


ALTER TABLE public.career_openings OWNER TO baseline_fixture_owner;

--
-- Name: career_openings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_openings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_openings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_openings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_openings_id_seq OWNED BY public.career_openings.id;


--
-- Name: career_pay_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_pay_rules (
    code text NOT NULL,
    pay_range_required boolean DEFAULT true NOT NULL,
    benefits_required boolean DEFAULT false NOT NULL,
    close_date_required boolean DEFAULT false NOT NULL,
    pay_history_banned boolean DEFAULT true NOT NULL,
    gender_neutral_titles boolean DEFAULT false NOT NULL,
    internal_promotion_notice boolean DEFAULT false NOT NULL,
    min_employees smallint,
    in_force_from date,
    legal_ref text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_pay_rules_code_check CHECK ((code ~ '^[A-Z]{2}(-[A-Z0-9]{1,3})?$'::text))
);


ALTER TABLE public.career_pay_rules OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_access_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profile_access_log (
    id bigint NOT NULL,
    viewer_user_id uuid,
    business_id integer,
    subject_user_id uuid NOT NULL,
    context text NOT NULL,
    application_id bigint,
    fact_types text[] DEFAULT ARRAY[]::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_profile_access_log_context_check CHECK ((context = ANY (ARRAY['application'::text, 'invitation_list'::text, 'talent_pool'::text, 'talent_search'::text])))
);


ALTER TABLE public.career_profile_access_log OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_access_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_profile_access_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_profile_access_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_access_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_profile_access_log_id_seq OWNED BY public.career_profile_access_log.id;


--
-- Name: career_profile_education; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profile_education (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    school character varying(160) NOT NULL,
    credential character varying(160),
    field_of_study character varying(160),
    start_year smallint,
    end_year smallint,
    "position" smallint DEFAULT 0 NOT NULL,
    source text DEFAULT 'self'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_profile_education_end_year_check CHECK (((end_year IS NULL) OR ((end_year >= 1940) AND (end_year <= 2100)))),
    CONSTRAINT career_profile_education_source_check CHECK ((source = ANY (ARRAY['self'::text, 'resume_parse'::text]))),
    CONSTRAINT career_profile_education_start_year_check CHECK (((start_year IS NULL) OR ((start_year >= 1940) AND (start_year <= 2100))))
);


ALTER TABLE public.career_profile_education OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_education_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_profile_education_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_profile_education_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_education_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_profile_education_id_seq OWNED BY public.career_profile_education.id;


--
-- Name: career_profile_facts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profile_facts (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    fact_type text NOT NULL,
    category text,
    value jsonb NOT NULL,
    sample_size integer DEFAULT 0 NOT NULL,
    source text NOT NULL,
    source_ref jsonb DEFAULT '{}'::jsonb NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    valid_until timestamp with time zone,
    CONSTRAINT career_profile_facts_fact_type_check CHECK ((fact_type = ANY (ARRAY['completed_jobs'::text, 'avg_rating'::text, 'on_time_rate'::text, 'response_rate'::text, 'training_completed'::text, 'certificate'::text, 'badge'::text, 'shifts_worked'::text, 'tenure'::text, 'id_verified'::text])))
);


ALTER TABLE public.career_profile_facts OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_facts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_profile_facts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_profile_facts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_facts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_profile_facts_id_seq OWNED BY public.career_profile_facts.id;


--
-- Name: career_profile_licenses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profile_licenses (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    name character varying(160) NOT NULL,
    issuer character varying(160),
    region character varying(80),
    issued_on date,
    expires_on date,
    "position" smallint DEFAULT 0 NOT NULL,
    source text DEFAULT 'self'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_profile_licenses_source_check CHECK ((source = ANY (ARRAY['self'::text, 'resume_parse'::text])))
);


ALTER TABLE public.career_profile_licenses OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_licenses_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_profile_licenses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_profile_licenses_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_licenses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_profile_licenses_id_seq OWNED BY public.career_profile_licenses.id;


--
-- Name: career_profile_mutes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profile_mutes (
    user_id uuid NOT NULL,
    business_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_profile_mutes OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_screener_defaults; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profile_screener_defaults (
    user_id uuid NOT NULL,
    preset_code text NOT NULL,
    answer jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_profile_screener_defaults OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_share_current; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profile_share_current (
    user_id uuid NOT NULL,
    visibility text DEFAULT 'private'::text NOT NULL,
    hidden_fact_types text[] DEFAULT ARRAY[]::text[] NOT NULL,
    career_offers_opt_in boolean DEFAULT false NOT NULL,
    last_event_id bigint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_profile_share_current OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_share_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profile_share_events (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    action text NOT NULL,
    audience jsonb DEFAULT '{}'::jsonb NOT NULL,
    fact_types text[] DEFAULT ARRAY[]::text[] NOT NULL,
    policy_version text NOT NULL,
    ip_hash character(64),
    user_agent_hash character(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_profile_share_events_action_check CHECK ((action = ANY (ARRAY['set_visibility'::text, 'share_with_application'::text, 'revoke'::text, 'mute_business'::text, 'unmute'::text, 'career_offers_opt_in'::text, 'career_offers_opt_out'::text, 'hide_facts'::text])))
);


ALTER TABLE public.career_profile_share_events OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_share_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_profile_share_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_profile_share_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_share_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_profile_share_events_id_seq OWNED BY public.career_profile_share_events.id;


--
-- Name: career_profile_work_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profile_work_history (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    employer_name character varying(160) NOT NULL,
    title character varying(160) NOT NULL,
    city character varying(120),
    start_month date NOT NULL,
    end_month date,
    is_current boolean DEFAULT false NOT NULL,
    description character varying(2000),
    "position" smallint DEFAULT 0 NOT NULL,
    source text DEFAULT 'self'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_profile_work_history_check CHECK (((end_month IS NULL) OR (end_month >= start_month))),
    CONSTRAINT career_profile_work_history_source_check CHECK ((source = ANY (ARRAY['self'::text, 'resume_parse'::text])))
);


ALTER TABLE public.career_profile_work_history OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_work_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_profile_work_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_profile_work_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_profile_work_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_profile_work_history_id_seq OWNED BY public.career_profile_work_history.id;


--
-- Name: career_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_profiles (
    user_id uuid NOT NULL,
    headline character varying(120),
    summary text,
    desired_roles text[] DEFAULT ARRAY[]::text[] NOT NULL,
    desired_employment text[] DEFAULT ARRAY[]::text[] NOT NULL,
    availability jsonb DEFAULT '[]'::jsonb NOT NULL,
    postal_centroid_id integer,
    travel_radius_km smallint,
    languages text[] DEFAULT ARRAY[]::text[] NOT NULL,
    skill_codes text[] DEFAULT ARRAY[]::text[] NOT NULL,
    min_pay_cents bigint,
    min_pay_period text,
    resume_storage_key text,
    resume_filename text,
    visibility text DEFAULT 'private'::text NOT NULL,
    hidden_fact_types text[] DEFAULT ARRAY[]::text[] NOT NULL,
    open_to_work boolean DEFAULT false NOT NULL,
    profile_locale text DEFAULT 'en'::text NOT NULL,
    career_offers_opt_in boolean DEFAULT false NOT NULL,
    email_invitations boolean DEFAULT false NOT NULL,
    privacy_notice_version text,
    last_active_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    available_now_until timestamp with time zone,
    show_online_status boolean DEFAULT false NOT NULL,
    sms_opt_in boolean DEFAULT false NOT NULL,
    sms_opt_in_at timestamp with time zone,
    CONSTRAINT career_profiles_min_pay_cents_check CHECK (((min_pay_cents IS NULL) OR (min_pay_cents >= 0))),
    CONSTRAINT career_profiles_summary_check CHECK (((summary IS NULL) OR (char_length(summary) <= 1500))),
    CONSTRAINT career_profiles_travel_radius_km_check CHECK (((travel_radius_km IS NULL) OR ((travel_radius_km >= 1) AND (travel_radius_km <= 500)))),
    CONSTRAINT career_profiles_visibility_check CHECK ((visibility = ANY (ARRAY['private'::text, 'apply_only'::text, 'known_businesses'::text, 'searchable'::text])))
);


ALTER TABLE public.career_profiles OWNER TO baseline_fixture_owner;

--
-- Name: career_referral_attributions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_referral_attributions (
    id bigint NOT NULL,
    code_id bigint NOT NULL,
    business_id integer NOT NULL,
    attributed_by uuid,
    attributed_at timestamp with time zone DEFAULT now() NOT NULL,
    commission_ends_at timestamp with time zone NOT NULL,
    voided_at timestamp with time zone,
    void_reason text
);


ALTER TABLE public.career_referral_attributions OWNER TO baseline_fixture_owner;

--
-- Name: career_referral_attributions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_referral_attributions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_referral_attributions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_referral_attributions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_referral_attributions_id_seq OWNED BY public.career_referral_attributions.id;


--
-- Name: career_referral_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_referral_codes (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    disabled_at timestamp with time zone,
    CONSTRAINT career_referral_codes_code_check CHECK ((code ~ '^[A-Z0-9]{8}$'::text))
);


ALTER TABLE public.career_referral_codes OWNER TO baseline_fixture_owner;

--
-- Name: career_referral_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_referral_codes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_referral_codes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_referral_codes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_referral_codes_id_seq OWNED BY public.career_referral_codes.id;


--
-- Name: career_referral_commissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_referral_commissions (
    id bigint NOT NULL,
    attribution_id bigint NOT NULL,
    stripe_invoice_id text NOT NULL,
    invoice_amount_cents bigint NOT NULL,
    amount_cents bigint NOT NULL,
    currency character(3) NOT NULL,
    rate_bps integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    first_approver uuid,
    first_approved_at timestamp with time zone,
    second_approver uuid,
    approved_at timestamp with time zone,
    paid_reference text,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_referral_commissions_amount_cents_check CHECK ((amount_cents >= 0)),
    CONSTRAINT career_referral_commissions_check CHECK (((second_approver IS NULL) OR (second_approver <> first_approver))),
    CONSTRAINT career_referral_commissions_invoice_amount_cents_check CHECK ((invoice_amount_cents >= 0)),
    CONSTRAINT career_referral_commissions_rate_bps_check CHECK (((rate_bps >= 0) AND (rate_bps <= 5000))),
    CONSTRAINT career_referral_commissions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'paid'::text, 'void'::text])))
);


ALTER TABLE public.career_referral_commissions OWNER TO baseline_fixture_owner;

--
-- Name: career_referral_commissions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_referral_commissions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_referral_commissions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_referral_commissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_referral_commissions_id_seq OWNED BY public.career_referral_commissions.id;


--
-- Name: career_resume_objects; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_resume_objects (
    source_fingerprint text NOT NULL,
    source_owner_id uuid NOT NULL,
    encrypted_storage_key text NOT NULL,
    content_type text NOT NULL,
    size_bytes integer NOT NULL,
    encrypted_payload_format text NOT NULL,
    encrypted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_resume_objects_content_type_check CHECK ((content_type = ANY (ARRAY['application/pdf'::text, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'::text]))),
    CONSTRAINT career_resume_objects_encrypted_payload_format_check CHECK ((encrypted_payload_format = 'career-resume-v2'::text)),
    CONSTRAINT career_resume_objects_encrypted_storage_key_check CHECK ((encrypted_storage_key ~ '^private/encrypted-career-resumes/[a-f0-9]{64}\.enc$'::text)),
    CONSTRAINT career_resume_objects_size_bytes_check CHECK (((size_bytes >= 1) AND (size_bytes <= 5242880))),
    CONSTRAINT career_resume_objects_source_fingerprint_check CHECK ((source_fingerprint ~ '^[a-f0-9]{64}$'::text))
);


ALTER TABLE public.career_resume_objects OWNER TO baseline_fixture_owner;

--
-- Name: career_retention_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_retention_rules (
    id bigint NOT NULL,
    country character(2) NOT NULL,
    region text,
    applies_to text NOT NULL,
    keep_months smallint NOT NULL,
    legal_source text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_retention_rules_applies_to_check CHECK ((applies_to = ANY (ARRAY['application'::text, 'eeo'::text, 'ai_run'::text, 'background_check'::text]))),
    CONSTRAINT career_retention_rules_keep_months_check CHECK (((keep_months >= 1) AND (keep_months <= 120)))
);


ALTER TABLE public.career_retention_rules OWNER TO baseline_fixture_owner;

--
-- Name: career_retention_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_retention_rules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_retention_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_retention_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_retention_rules_id_seq OWNED BY public.career_retention_rules.id;


--
-- Name: career_salary_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_salary_reports (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    author_user_id uuid,
    job_title character varying(120) NOT NULL,
    job_title_norm character varying(120) NOT NULL,
    pay_amount numeric(12,2) NOT NULL,
    pay_period text NOT NULL,
    currency_code character(3) NOT NULL,
    country_code character(2),
    region character varying(80),
    status text DEFAULT 'published'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_salary_reports_pay_amount_check CHECK ((pay_amount > (0)::numeric)),
    CONSTRAINT career_salary_reports_pay_period_check CHECK ((pay_period = ANY (ARRAY['hourly'::text, 'daily'::text, 'per_shift'::text, 'monthly'::text, 'yearly'::text]))),
    CONSTRAINT career_salary_reports_status_check CHECK ((status = ANY (ARRAY['published'::text, 'removed'::text])))
);


ALTER TABLE public.career_salary_reports OWNER TO baseline_fixture_owner;

--
-- Name: career_salary_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_salary_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_salary_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_salary_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_salary_reports_id_seq OWNED BY public.career_salary_reports.id;


--
-- Name: career_saved_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_saved_jobs (
    user_id uuid NOT NULL,
    opening_id bigint NOT NULL,
    status text DEFAULT 'saved'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_saved_jobs_status_check CHECK ((status = ANY (ARRAY['saved'::text, 'archived'::text])))
);


ALTER TABLE public.career_saved_jobs OWNER TO baseline_fixture_owner;

--
-- Name: career_screener_questions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_screener_questions (
    id bigint NOT NULL,
    opening_id bigint NOT NULL,
    "position" smallint DEFAULT 0 NOT NULL,
    kind text NOT NULL,
    preset_code text,
    prompt character varying(300) NOT NULL,
    answer_type text NOT NULL,
    choices jsonb DEFAULT '[]'::jsonb NOT NULL,
    required boolean DEFAULT true NOT NULL,
    dealbreaker boolean DEFAULT false NOT NULL,
    expected jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT career_screener_questions_answer_type_check CHECK ((answer_type = ANY (ARRAY['yes_no'::text, 'number'::text, 'choice'::text, 'text'::text]))),
    CONSTRAINT career_screener_questions_check CHECK (((NOT dealbreaker) OR ((kind = 'preset'::text) AND (expected IS NOT NULL)))),
    CONSTRAINT career_screener_questions_kind_check CHECK ((kind = ANY (ARRAY['preset'::text, 'custom'::text])))
);


ALTER TABLE public.career_screener_questions OWNER TO baseline_fixture_owner;

--
-- Name: career_screener_questions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_screener_questions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_screener_questions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_screener_questions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_screener_questions_id_seq OWNED BY public.career_screener_questions.id;


--
-- Name: career_stripe_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_stripe_events (
    event_id text NOT NULL,
    type text NOT NULL,
    processed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_stripe_events OWNER TO baseline_fixture_owner;

--
-- Name: career_talent_search_locks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_talent_search_locks (
    business_id integer NOT NULL,
    reason text NOT NULL,
    locked_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_by uuid,
    released_at timestamp with time zone
);


ALTER TABLE public.career_talent_search_locks OWNER TO baseline_fixture_owner;

--
-- Name: career_talent_shortlist_members; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_talent_shortlist_members (
    shortlist_id bigint NOT NULL,
    user_id uuid NOT NULL,
    added_by uuid,
    note character varying(500),
    added_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.career_talent_shortlist_members OWNER TO baseline_fixture_owner;

--
-- Name: career_talent_shortlists; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.career_talent_shortlists (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    name character varying(80) NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


ALTER TABLE public.career_talent_shortlists OWNER TO baseline_fixture_owner;

--
-- Name: career_talent_shortlists_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.career_talent_shortlists_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.career_talent_shortlists_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: career_talent_shortlists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.career_talent_shortlists_id_seq OWNED BY public.career_talent_shortlists.id;


--
-- Name: cart_approvals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.cart_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cart_id uuid NOT NULL,
    shared_cart_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying,
    customer_notes text,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.cart_approvals OWNER TO baseline_fixture_owner;

--
-- Name: catalog_status_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.catalog_status_history (
    id bigint NOT NULL,
    item_type text NOT NULL,
    item_id uuid NOT NULL,
    from_status text,
    to_status text NOT NULL,
    changed_by uuid,
    changed_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    reason text,
    CONSTRAINT catalog_status_history_from_status_check CHECK (((from_status IS NULL) OR (from_status = ANY (ARRAY['planned'::text, 'coming_soon'::text, 'live'::text, 'paused'::text, 'retired'::text])))),
    CONSTRAINT catalog_status_history_item_type_check CHECK ((item_type = ANY (ARRAY['category'::text, 'service'::text, 'tool'::text]))),
    CONSTRAINT catalog_status_history_to_status_check CHECK ((to_status = ANY (ARRAY['planned'::text, 'coming_soon'::text, 'live'::text, 'paused'::text, 'retired'::text])))
);


ALTER TABLE public.catalog_status_history OWNER TO baseline_fixture_owner;

--
-- Name: catalog_status_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.catalog_status_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.catalog_status_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: catalog_status_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.catalog_status_history_id_seq OWNED BY public.catalog_status_history.id;


--
-- Name: categories; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.categories (
    id integer NOT NULL,
    name character varying(100) NOT NULL,
    slug character varying(100) NOT NULL,
    parent_id integer,
    icon character varying(50),
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    category_group character varying(50),
    requires_license boolean DEFAULT false,
    suggested_reqs jsonb DEFAULT '[]'::jsonb
);


ALTER TABLE public.categories OWNER TO baseline_fixture_owner;

--
-- Name: categories_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.categories_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.categories_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.categories_id_seq OWNED BY public.categories.id;


--
-- Name: ccpa_data_exports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ccpa_data_exports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id bigint NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    content_sha256 text NOT NULL,
    content text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    downloaded_at timestamp with time zone,
    download_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.ccpa_data_exports OWNER TO baseline_fixture_owner;

--
-- Name: ccpa_data_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ccpa_data_requests (
    id bigint NOT NULL,
    user_id uuid,
    request_type character varying(20) NOT NULL,
    email character varying(255) NOT NULL,
    status character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    submitted_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    due_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    fulfilled_by_id uuid,
    admin_notes text,
    fulfillment_date timestamp with time zone,
    data_provided jsonb DEFAULT '{}'::jsonb,
    denial_reason character varying(500),
    request_notes text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    erasure_verified_subject_id uuid,
    erasure_verified_at timestamp with time zone,
    erasure_verification_method text,
    CONSTRAINT ccpa_data_requests_request_type_check CHECK (((request_type)::text = ANY ((ARRAY['access'::character varying, 'deletion'::character varying, 'opt_out'::character varying])::text[]))),
    CONSTRAINT ccpa_data_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'awaiting_user'::character varying, 'completed'::character varying, 'expired'::character varying, 'denied'::character varying])::text[]))),
    CONSTRAINT ccpa_erasure_proof_consistent CHECK ((((erasure_verified_subject_id IS NULL) AND (erasure_verified_at IS NULL) AND (erasure_verification_method IS NULL)) OR (((request_type)::text = 'deletion'::text) AND (erasure_verified_subject_id IS NOT NULL) AND (erasure_verified_at IS NOT NULL) AND (erasure_verified_at >= submitted_at) AND (erasure_verification_method IS NOT NULL) AND (erasure_verification_method = 'account_reauth'::text) AND ((user_id IS NULL) OR (user_id = erasure_verified_subject_id)))))
);


ALTER TABLE public.ccpa_data_requests OWNER TO baseline_fixture_owner;

--
-- Name: ccpa_data_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.ccpa_data_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.ccpa_data_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: ccpa_data_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.ccpa_data_requests_id_seq OWNED BY public.ccpa_data_requests.id;


--
-- Name: ccpa_erasure_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.ccpa_erasure_jobs (
    request_id bigint NOT NULL,
    subject_id uuid NOT NULL,
    language text DEFAULT 'en'::text NOT NULL,
    requested_by uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_token uuid,
    lease_until timestamp with time zone,
    last_error text,
    completed_at timestamp with time zone,
    notification_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT ccpa_erasure_jobs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'needs_review'::text])))
);


ALTER TABLE public.ccpa_erasure_jobs OWNER TO baseline_fixture_owner;

--
-- Name: chat_agreement_responses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.chat_agreement_responses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agreement_id uuid NOT NULL,
    action text NOT NULL,
    actor_user_id uuid,
    actor_guest_session_id uuid,
    actor_name character varying(200),
    actor_email character varying(255),
    ip_hash character varying(64),
    user_agent text,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chat_agreement_responses_action_check CHECK ((action = ANY (ARRAY['acknowledge'::text, 'accept'::text, 'decline'::text])))
);


ALTER TABLE public.chat_agreement_responses OWNER TO baseline_fixture_owner;

--
-- Name: chat_agreements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.chat_agreements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid,
    guest_session_id uuid,
    business_id bigint,
    helper_id uuid,
    title character varying(300) NOT NULL,
    body_text text,
    version integer DEFAULT 1 NOT NULL,
    parent_agreement_id uuid,
    token character varying(80),
    status text DEFAULT 'shared'::text NOT NULL,
    required_before_schedule boolean DEFAULT false NOT NULL,
    attachment_key text,
    attachment_name character varying(300),
    attachment_mime character varying(120),
    attachment_size integer,
    message_id text,
    shared_by uuid,
    superseded_at timestamp with time zone,
    decline_reason text,
    sensitive boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    client_request_id uuid,
    CONSTRAINT chat_agreements_attachment_size_check CHECK (((attachment_size IS NULL) OR ((attachment_size >= 0) AND (attachment_size <= 20971520)))),
    CONSTRAINT chat_agreements_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'shared'::text, 'acknowledged'::text, 'accepted'::text, 'declined'::text, 'superseded'::text]))),
    CONSTRAINT chat_agreements_version_check CHECK ((version >= 1))
);


ALTER TABLE public.chat_agreements OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN chat_agreements.token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.chat_agreements.token IS 'Stored bearer-token hash v1.<sha256> (D-2861); markers and cards carry no token, participant/guest access is the read path, legacy plaintext dual-read until swept.';


--
-- Name: chat_credit_refunds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.chat_credit_refunds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid,
    guest_session_id uuid,
    payment_request_id uuid,
    pop_id uuid,
    purchase_txn_id character varying(80) NOT NULL,
    refund_txn_id character varying(80),
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'posted'::text NOT NULL,
    requested_by uuid NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    message_id text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chat_credit_refund_target_chk CHECK (((conversation_id IS NOT NULL) OR (guest_session_id IS NOT NULL))),
    CONSTRAINT chat_credit_refunds_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT chat_credit_refunds_status_check CHECK ((status = ANY (ARRAY['posted'::text, 'failed'::text])))
);


ALTER TABLE public.chat_credit_refunds OWNER TO baseline_fixture_owner;

--
-- Name: chat_message_queue; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.chat_message_queue (
    id bigint NOT NULL,
    session_id uuid NOT NULL,
    sender_type character varying(20) NOT NULL,
    sender_id uuid,
    message text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    processed_at timestamp with time zone,
    message_encrypted text,
    message_encryption_version smallint,
    CONSTRAINT chat_message_queue_envelope_consistent CHECK ((((message_encrypted IS NULL) AND (message_encryption_version IS NULL)) OR ((message_encrypted IS NOT NULL) AND (NOT (message_encryption_version IS DISTINCT FROM 2))))),
    CONSTRAINT chat_message_queue_sender_type_check CHECK (((sender_type)::text = ANY ((ARRAY['guest'::character varying, 'helper'::character varying, 'system'::character varying])::text[])))
);


ALTER TABLE public.chat_message_queue OWNER TO baseline_fixture_owner;

--
-- Name: chat_message_queue_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.chat_message_queue_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.chat_message_queue_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: chat_message_queue_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.chat_message_queue_id_seq OWNED BY public.chat_message_queue.id;


--
-- Name: chat_monitoring_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.chat_monitoring_log (
    id bigint NOT NULL,
    session_id uuid NOT NULL,
    event_type character varying(50) NOT NULL,
    helper_id uuid,
    triggered_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    triggered_by_user_id uuid,
    metadata jsonb,
    CONSTRAINT chat_monitoring_log_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['session_created'::character varying, 'helper_invited'::character varying, 'helper_accepted'::character varying, 'ai_fallback_triggered'::character varying, 'ai_fallback_triggered_timeout'::character varying, 'ai_fallback_triggered_no_helpers'::character varying, 'helper_claimed_from_ai'::character varying, 'helper_assigned'::character varying, 'session_resolved'::character varying, 'guest_abandoned'::character varying, 'transition_queue_drained'::character varying, 'error_occurred'::character varying, 'status_changed'::character varying])::text[])))
);


ALTER TABLE public.chat_monitoring_log OWNER TO baseline_fixture_owner;

--
-- Name: chat_monitoring_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.chat_monitoring_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.chat_monitoring_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: chat_monitoring_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.chat_monitoring_log_id_seq OWNED BY public.chat_monitoring_log.id;


--
-- Name: chat_payment_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.chat_payment_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid,
    guest_session_id uuid,
    business_id integer,
    helper_id uuid,
    quote_kind text,
    quote_id text,
    amount_cents integer NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    memo character varying(500),
    status text DEFAULT 'open'::text NOT NULL,
    message_id text,
    requested_by uuid NOT NULL,
    paid_pop_id uuid,
    paid_at timestamp with time zone,
    credit_txn_id character varying(80),
    idempotency_key character varying(160),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    refunded_amount_cents integer DEFAULT 0 NOT NULL,
    refund_credit_txn_id character varying(80),
    refunded_at timestamp with time zone,
    expires_at timestamp with time zone,
    request_type text DEFAULT 'payment'::text NOT NULL,
    CONSTRAINT chat_payment_requests_amount_cents_check CHECK (((amount_cents > 0) AND (amount_cents <= 1000000000))),
    CONSTRAINT chat_payment_requests_quote_kind_check CHECK (((quote_kind IS NULL) OR (quote_kind = ANY (ARRAY['business'::text, 'helper'::text])))),
    CONSTRAINT chat_payment_requests_request_type_check CHECK ((request_type = ANY (ARRAY['payment'::text, 'tip'::text]))),
    CONSTRAINT chat_payment_requests_status_check CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text, 'cancelled'::text, 'refunded'::text, 'expired'::text]))),
    CONSTRAINT chat_payreq_target_chk CHECK (((conversation_id IS NOT NULL) OR (guest_session_id IS NOT NULL)))
);


ALTER TABLE public.chat_payment_requests OWNER TO baseline_fixture_owner;

--
-- Name: chat_proof_of_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.chat_proof_of_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid,
    guest_session_id uuid,
    business_id bigint,
    helper_id uuid,
    quote_kind text,
    quote_id text,
    booking_request_id uuid,
    appointment_id uuid,
    amount_cents integer DEFAULT 0 NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    payment_method character varying(80),
    transaction_id character varying(200),
    paid_on date,
    status text DEFAULT 'submitted'::text NOT NULL,
    notes text,
    attachment_key text,
    attachment_name character varying(300),
    attachment_mime character varying(120),
    attachment_size integer,
    message_id text,
    submitted_by uuid,
    submitted_by_guest boolean DEFAULT false NOT NULL,
    confirmed_by uuid,
    confirmed_at timestamp with time zone,
    reject_reason text,
    sensitive boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    payment_request_id uuid,
    credit_txn_id character varying(80),
    refunded_amount_cents integer DEFAULT 0 NOT NULL,
    refund_credit_txn_id character varying(80),
    refunded_at timestamp with time zone,
    refund_reason text,
    client_request_id uuid,
    CONSTRAINT chat_proof_of_payments_amount_cents_check CHECK (((amount_cents >= 0) AND (amount_cents <= 1000000000))),
    CONSTRAINT chat_proof_of_payments_attachment_size_check CHECK (((attachment_size IS NULL) OR ((attachment_size >= 0) AND (attachment_size <= 20971520)))),
    CONSTRAINT chat_proof_of_payments_quote_kind_check CHECK (((quote_kind IS NULL) OR (quote_kind = ANY (ARRAY['business'::text, 'helper'::text])))),
    CONSTRAINT chat_proof_of_payments_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'confirmed'::text, 'rejected'::text, 'refunded'::text, 'partially_refunded'::text])))
);


ALTER TABLE public.chat_proof_of_payments OWNER TO baseline_fixture_owner;

--
-- Name: chat_quote_shares; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.chat_quote_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    quote_kind text NOT NULL,
    quote_id text NOT NULL,
    conversation_id uuid,
    guest_session_id uuid,
    message_id text,
    shared_by uuid,
    status_at_share text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    client_request_id uuid,
    CONSTRAINT chat_quote_shares_quote_kind_check CHECK ((quote_kind = ANY (ARRAY['business'::text, 'helper'::text])))
);


ALTER TABLE public.chat_quote_shares OWNER TO baseline_fixture_owner;

--
-- Name: checklist_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.checklist_items (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    title character varying(200) NOT NULL,
    due_date date,
    is_completed boolean DEFAULT false NOT NULL,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.checklist_items OWNER TO baseline_fixture_owner;

--
-- Name: checklist_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.checklist_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.checklist_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: checklist_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.checklist_items_id_seq OWNED BY public.checklist_items.id;


--
-- Name: classification_review_queue; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.classification_review_queue (
    id bigint NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    proposed_node_id integer,
    reason text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_note text
);


ALTER TABLE public.classification_review_queue OWNER TO baseline_fixture_owner;

--
-- Name: classification_review_queue_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.classification_review_queue_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.classification_review_queue_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: classification_review_queue_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.classification_review_queue_id_seq OWNED BY public.classification_review_queue.id;


--
-- Name: clinic_access_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_access_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    actor_user_id uuid NOT NULL,
    actor_role text NOT NULL,
    action text DEFAULT 'chart_open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.clinic_access_log OWNER TO baseline_fixture_owner;

--
-- Name: clinic_appointments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_appointments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    appointment_date date NOT NULL,
    appointment_time time without time zone,
    reason_encrypted text,
    status text DEFAULT 'scheduled'::text NOT NULL,
    arrived_visit_id uuid,
    created_by_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT clinic_appointments_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'arrived'::text, 'cancelled'::text, 'no_show'::text])))
);


ALTER TABLE public.clinic_appointments OWNER TO baseline_fixture_owner;

--
-- Name: clinic_daily_counters; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_daily_counters (
    clinic_id uuid NOT NULL,
    counter_date date NOT NULL,
    last_token integer DEFAULT 0 NOT NULL,
    CONSTRAINT clinic_daily_counters_last_token_check CHECK ((last_token >= 0))
);


ALTER TABLE public.clinic_daily_counters OWNER TO baseline_fixture_owner;

--
-- Name: clinic_dispense_allocations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_dispense_allocations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispense_id uuid NOT NULL,
    lot_id uuid NOT NULL,
    quantity integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT clinic_dispense_allocations_quantity_check CHECK ((quantity > 0))
);


ALTER TABLE public.clinic_dispense_allocations OWNER TO baseline_fixture_owner;

--
-- Name: clinic_dispenses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_dispenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    prescription_id uuid,
    patient_id uuid NOT NULL,
    quantity integer NOT NULL,
    status text DEFAULT 'completed'::text NOT NULL,
    dispensed_by_user_id uuid,
    voided_by_user_id uuid,
    void_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    operation_id uuid,
    CONSTRAINT clinic_dispenses_quantity_check CHECK ((quantity > 0)),
    CONSTRAINT clinic_dispenses_status_check CHECK ((status = ANY (ARRAY['completed'::text, 'voided'::text])))
);


ALTER TABLE public.clinic_dispenses OWNER TO baseline_fixture_owner;

--
-- Name: clinic_invoice_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_invoice_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    line_type text NOT NULL,
    description text NOT NULL,
    quantity numeric(10,2) DEFAULT 1 NOT NULL,
    unit_amount numeric(12,2) NOT NULL,
    line_total numeric(12,2) NOT NULL,
    dispense_id uuid,
    medication_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    lab_order_id uuid,
    CONSTRAINT clinic_invoice_lines_line_total_check CHECK ((line_total >= (0)::numeric)),
    CONSTRAINT clinic_invoice_lines_line_type_check CHECK ((line_type = ANY (ARRAY['consultation'::text, 'medication'::text, 'lab'::text, 'other'::text]))),
    CONSTRAINT clinic_invoice_lines_quantity_check CHECK ((quantity > (0)::numeric)),
    CONSTRAINT clinic_invoice_lines_unit_amount_check CHECK ((unit_amount >= (0)::numeric))
);


ALTER TABLE public.clinic_invoice_lines OWNER TO baseline_fixture_owner;

--
-- Name: clinic_invoices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    visit_id uuid,
    invoice_number text NOT NULL,
    currency character(3) NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    subtotal numeric(12,2) DEFAULT 0 NOT NULL,
    discount_percent numeric(5,2) DEFAULT 0 NOT NULL,
    discount_amount numeric(12,2) DEFAULT 0 NOT NULL,
    discount_reason text,
    total numeric(12,2) DEFAULT 0 NOT NULL,
    amount_paid numeric(12,2) DEFAULT 0 NOT NULL,
    void_reason text,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT clinic_invoices_amount_paid_check CHECK ((amount_paid >= (0)::numeric)),
    CONSTRAINT clinic_invoices_currency_check CHECK ((currency = ANY (ARRAY['HTG'::bpchar, 'USD'::bpchar]))),
    CONSTRAINT clinic_invoices_discount_amount_check CHECK ((discount_amount >= (0)::numeric)),
    CONSTRAINT clinic_invoices_discount_percent_check CHECK (((discount_percent >= (0)::numeric) AND (discount_percent <= (100)::numeric))),
    CONSTRAINT clinic_invoices_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'issued'::text, 'partially_paid'::text, 'paid'::text, 'voided'::text]))),
    CONSTRAINT clinic_invoices_subtotal_check CHECK ((subtotal >= (0)::numeric)),
    CONSTRAINT clinic_invoices_total_check CHECK ((total >= (0)::numeric))
);


ALTER TABLE public.clinic_invoices OWNER TO baseline_fixture_owner;

--
-- Name: clinic_lab_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_lab_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    visit_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    lab_test_id uuid NOT NULL,
    status text DEFAULT 'ordered'::text NOT NULL,
    sample_code text,
    result_value_encrypted text,
    result_flag_encrypted text,
    result_notes_encrypted text,
    ordered_by_user_id uuid,
    collected_by_user_id uuid,
    resulted_by_user_id uuid,
    collected_at timestamp with time zone,
    resulted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT clinic_lab_orders_check CHECK ((((status = 'resulted'::text) AND (result_value_encrypted IS NOT NULL) AND (result_flag_encrypted IS NOT NULL)) OR ((status <> 'resulted'::text) AND (result_value_encrypted IS NULL) AND (result_flag_encrypted IS NULL) AND (result_notes_encrypted IS NULL)))),
    CONSTRAINT clinic_lab_orders_result_flag_encrypted_check CHECK (((result_flag_encrypted IS NULL) OR (result_flag_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'::text))),
    CONSTRAINT clinic_lab_orders_result_notes_encrypted_check CHECK (((result_notes_encrypted IS NULL) OR (result_notes_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'::text))),
    CONSTRAINT clinic_lab_orders_result_value_encrypted_check CHECK (((result_value_encrypted IS NULL) OR (result_value_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'::text))),
    CONSTRAINT clinic_lab_orders_status_check CHECK ((status = ANY (ARRAY['ordered'::text, 'sample_collected'::text, 'resulted'::text, 'cancelled'::text])))
);


ALTER TABLE public.clinic_lab_orders OWNER TO baseline_fixture_owner;

--
-- Name: clinic_lab_result_amendments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_lab_result_amendments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    lab_order_id uuid NOT NULL,
    revision integer NOT NULL,
    previous_value_encrypted text NOT NULL,
    previous_flag_encrypted text NOT NULL,
    previous_notes_encrypted text,
    reason_encrypted text NOT NULL,
    amended_by_user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT clinic_lab_result_amendments_previous_flag_encrypted_check CHECK ((previous_flag_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'::text)),
    CONSTRAINT clinic_lab_result_amendments_previous_notes_encrypted_check CHECK (((previous_notes_encrypted IS NULL) OR (previous_notes_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'::text))),
    CONSTRAINT clinic_lab_result_amendments_previous_value_encrypted_check CHECK ((previous_value_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'::text)),
    CONSTRAINT clinic_lab_result_amendments_reason_encrypted_check CHECK ((reason_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'::text)),
    CONSTRAINT clinic_lab_result_amendments_revision_check CHECK ((revision > 0))
);


ALTER TABLE public.clinic_lab_result_amendments OWNER TO baseline_fixture_owner;

--
-- Name: clinic_lab_tests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_lab_tests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    name text NOT NULL,
    code text,
    unit_label text,
    reference_range text,
    price numeric(12,2),
    price_currency character(3),
    is_active boolean DEFAULT true NOT NULL,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT clinic_lab_tests_price_check CHECK (((price IS NULL) OR (price >= (0)::numeric))),
    CONSTRAINT clinic_lab_tests_price_currency_check CHECK (((price_currency IS NULL) OR (price_currency = ANY (ARRAY['HTG'::bpchar, 'USD'::bpchar]))))
);


ALTER TABLE public.clinic_lab_tests OWNER TO baseline_fixture_owner;

--
-- Name: clinic_medications; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_medications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    name text NOT NULL,
    generic_name text,
    strength text,
    form text DEFAULT 'tablet'::text NOT NULL,
    unit_label text DEFAULT 'unit'::text NOT NULL,
    reorder_threshold integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    sale_price numeric(12,2),
    sale_currency character(3),
    CONSTRAINT clinic_medications_form_check CHECK ((form = ANY (ARRAY['tablet'::text, 'capsule'::text, 'syrup'::text, 'injection'::text, 'cream'::text, 'drops'::text, 'inhaler'::text, 'suppository'::text, 'other'::text]))),
    CONSTRAINT clinic_medications_reorder_threshold_check CHECK ((reorder_threshold >= 0)),
    CONSTRAINT clinic_medications_sale_currency_check CHECK (((sale_currency IS NULL) OR (sale_currency = ANY (ARRAY['HTG'::bpchar, 'USD'::bpchar])))),
    CONSTRAINT clinic_medications_sale_price_check CHECK (((sale_price IS NULL) OR (sale_price >= (0)::numeric)))
);


ALTER TABLE public.clinic_medications OWNER TO baseline_fixture_owner;

--
-- Name: clinic_patients; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_patients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    patient_code text NOT NULL,
    identity_encrypted text NOT NULL,
    phone_blind_index text,
    clinical_profile_encrypted text,
    sex text DEFAULT 'unknown'::text NOT NULL,
    date_of_birth date,
    age_years integer,
    blood_type text,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    merged_into_patient_id uuid,
    CONSTRAINT clinic_patient_age_empty_only CHECK ((age_years IS NULL)),
    CONSTRAINT clinic_patient_blood_empty_only CHECK ((blood_type IS NULL)),
    CONSTRAINT clinic_patient_dob_empty_only CHECK ((date_of_birth IS NULL)),
    CONSTRAINT clinic_patient_sex_empty_only CHECK ((sex = 'unknown'::text)),
    CONSTRAINT clinic_patients_age_years_check CHECK (((age_years IS NULL) OR ((age_years >= 0) AND (age_years <= 130)))),
    CONSTRAINT clinic_patients_blood_type_check CHECK (((blood_type IS NULL) OR (blood_type = ANY (ARRAY['A+'::text, 'A-'::text, 'B+'::text, 'B-'::text, 'AB+'::text, 'AB-'::text, 'O+'::text, 'O-'::text, 'unknown'::text])))),
    CONSTRAINT clinic_patients_sex_check CHECK ((sex = ANY (ARRAY['female'::text, 'male'::text, 'other'::text, 'unknown'::text])))
);


ALTER TABLE public.clinic_patients OWNER TO baseline_fixture_owner;

--
-- Name: clinic_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    tender text NOT NULL,
    tender_amount numeric(12,2) NOT NULL,
    tender_currency character(3) NOT NULL,
    rate_used numeric(12,4) DEFAULT 1 NOT NULL,
    invoice_amount numeric(12,2) NOT NULL,
    reference text,
    status text DEFAULT 'completed'::text NOT NULL,
    void_reason text,
    received_by_user_id uuid,
    voided_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    operation_id uuid,
    CONSTRAINT clinic_payments_invoice_amount_check CHECK ((invoice_amount > (0)::numeric)),
    CONSTRAINT clinic_payments_rate_used_check CHECK ((rate_used > (0)::numeric)),
    CONSTRAINT clinic_payments_status_check CHECK ((status = ANY (ARRAY['completed'::text, 'voided'::text]))),
    CONSTRAINT clinic_payments_tender_amount_check CHECK ((tender_amount > (0)::numeric)),
    CONSTRAINT clinic_payments_tender_check CHECK ((tender = ANY (ARRAY['cash_htg'::text, 'cash_usd'::text, 'oxsteed_credit'::text]))),
    CONSTRAINT clinic_payments_tender_currency_check CHECK ((tender_currency = ANY (ARRAY['HTG'::bpchar, 'USD'::bpchar])))
);


ALTER TABLE public.clinic_payments OWNER TO baseline_fixture_owner;

--
-- Name: clinic_prescriptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_prescriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    visit_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    medication_id uuid NOT NULL,
    quantity_prescribed integer NOT NULL,
    quantity_dispensed integer DEFAULT 0 NOT NULL,
    instructions_encrypted text,
    status text DEFAULT 'pending'::text NOT NULL,
    prescribed_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT clinic_prescriptions_check CHECK (((quantity_dispensed >= 0) AND (quantity_dispensed <= quantity_prescribed))),
    CONSTRAINT clinic_prescriptions_quantity_prescribed_check CHECK ((quantity_prescribed > 0)),
    CONSTRAINT clinic_prescriptions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'partially_dispensed'::text, 'dispensed'::text, 'cancelled'::text])))
);


ALTER TABLE public.clinic_prescriptions OWNER TO baseline_fixture_owner;

--
-- Name: clinic_reminders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    visit_id uuid,
    appointment_id uuid,
    kind text DEFAULT 'follow_up'::text NOT NULL,
    due_date date NOT NULL,
    message_encrypted text,
    status text DEFAULT 'scheduled'::text NOT NULL,
    channel text,
    sent_at timestamp with time zone,
    sent_by_user_id uuid,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT clinic_reminders_channel_check CHECK (((channel IS NULL) OR (channel = ANY (ARRAY['whatsapp'::text, 'phone_call'::text, 'in_person'::text])))),
    CONSTRAINT clinic_reminders_kind_check CHECK ((kind = ANY (ARRAY['appointment'::text, 'follow_up'::text, 'medication'::text, 'lab_result'::text, 'custom'::text]))),
    CONSTRAINT clinic_reminders_status_check CHECK ((status = ANY (ARRAY['scheduled'::text, 'sent'::text, 'done'::text, 'cancelled'::text])))
);


ALTER TABLE public.clinic_reminders OWNER TO baseline_fixture_owner;

--
-- Name: clinic_staff; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_staff (
    clinic_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT clinic_staff_role_check CHECK ((role = ANY (ARRAY['owner'::text, 'admin'::text, 'clinician'::text, 'nurse'::text, 'receptionist'::text, 'pharmacist'::text, 'cashier'::text, 'lab'::text])))
);


ALTER TABLE public.clinic_staff OWNER TO baseline_fixture_owner;

--
-- Name: clinic_stock_lots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_stock_lots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    medication_id uuid NOT NULL,
    batch_number text,
    expires_on date,
    quantity_on_hand integer DEFAULT 0 NOT NULL,
    quantity_received integer NOT NULL,
    unit_cost numeric(12,2),
    cost_currency character(3),
    received_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT clinic_stock_lots_cost_currency_check CHECK (((cost_currency IS NULL) OR (cost_currency = ANY (ARRAY['HTG'::bpchar, 'USD'::bpchar])))),
    CONSTRAINT clinic_stock_lots_quantity_on_hand_check CHECK ((quantity_on_hand >= 0)),
    CONSTRAINT clinic_stock_lots_quantity_received_check CHECK ((quantity_received > 0))
);


ALTER TABLE public.clinic_stock_lots OWNER TO baseline_fixture_owner;

--
-- Name: clinic_stock_movements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_stock_movements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    medication_id uuid NOT NULL,
    lot_id uuid,
    movement_type text NOT NULL,
    quantity_delta integer NOT NULL,
    reason text,
    dispense_id uuid,
    actor_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT clinic_stock_movements_movement_type_check CHECK ((movement_type = ANY (ARRAY['receive'::text, 'dispense'::text, 'void_return'::text, 'adjust'::text, 'waste_expired'::text, 'waste_other'::text]))),
    CONSTRAINT clinic_stock_movements_quantity_delta_check CHECK ((quantity_delta <> 0))
);


ALTER TABLE public.clinic_stock_movements OWNER TO baseline_fixture_owner;

--
-- Name: clinic_visits; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinic_visits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    clinic_id uuid NOT NULL,
    patient_id uuid NOT NULL,
    visit_date date NOT NULL,
    queue_token integer,
    visit_type text DEFAULT 'walk_in'::text NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    encounter_encrypted text,
    vitals jsonb DEFAULT '{}'::jsonb NOT NULL,
    clinician_user_id uuid,
    checked_in_by_user_id uuid,
    checked_in_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT clinic_visits_status_check CHECK ((status = ANY (ARRAY['waiting'::text, 'in_consultation'::text, 'completed'::text, 'cancelled'::text, 'no_show'::text]))),
    CONSTRAINT clinic_visits_visit_type_check CHECK ((visit_type = ANY (ARRAY['walk_in'::text, 'appointment'::text, 'follow_up'::text, 'emergency'::text]))),
    CONSTRAINT clinic_visits_vitals_empty_only CHECK ((vitals = '{}'::jsonb))
);


ALTER TABLE public.clinic_visits OWNER TO baseline_fixture_owner;

--
-- Name: clinics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.clinics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_user_id uuid NOT NULL,
    name text NOT NULL,
    commune text,
    department text,
    phone_blind_index text,
    default_currency character(3) DEFAULT 'HTG'::bpchar NOT NULL,
    timezone text DEFAULT 'America/Port-au-Prince'::text NOT NULL,
    next_patient_seq integer DEFAULT 1 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    next_invoice_seq integer DEFAULT 0 NOT NULL,
    credit_usd_htg_rate numeric(12,4),
    next_lab_seq integer DEFAULT 0 NOT NULL,
    CONSTRAINT clinics_default_currency_check CHECK ((default_currency = ANY (ARRAY['HTG'::bpchar, 'USD'::bpchar]))),
    CONSTRAINT clinics_next_patient_seq_check CHECK ((next_patient_seq >= 1))
);


ALTER TABLE public.clinics OWNER TO baseline_fixture_owner;

--
-- Name: connect_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.connect_accounts (
    id integer NOT NULL,
    user_id uuid NOT NULL,
    stripe_account_id character varying(255) NOT NULL,
    charges_enabled boolean DEFAULT false,
    payouts_enabled boolean DEFAULT false,
    onboarding_complete boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.connect_accounts OWNER TO baseline_fixture_owner;

--
-- Name: connect_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.connect_accounts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.connect_accounts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: connect_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.connect_accounts_id_seq OWNED BY public.connect_accounts.id;


--
-- Name: consultant_availability; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consultant_availability (
    id bigint NOT NULL,
    consultant_id uuid NOT NULL,
    day_of_week integer NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    CONSTRAINT consultant_availability_check CHECK ((end_time > start_time)),
    CONSTRAINT consultant_availability_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6)))
);


ALTER TABLE public.consultant_availability OWNER TO baseline_fixture_owner;

--
-- Name: consultant_availability_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consultant_availability_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consultant_availability_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consultant_availability_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consultant_availability_id_seq OWNED BY public.consultant_availability.id;


--
-- Name: consultant_blocked_dates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consultant_blocked_dates (
    id bigint NOT NULL,
    consultant_id uuid NOT NULL,
    blocked_date date NOT NULL,
    reason character varying(255),
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consultant_blocked_dates OWNER TO baseline_fixture_owner;

--
-- Name: consultant_blocked_dates_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consultant_blocked_dates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consultant_blocked_dates_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consultant_blocked_dates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consultant_blocked_dates_id_seq OWNED BY public.consultant_blocked_dates.id;


--
-- Name: consultant_contractor_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consultant_contractor_profiles (
    user_id uuid NOT NULL,
    headline character varying(180),
    bio text,
    home_country character varying(2),
    home_region character varying(120),
    home_city character varying(120),
    coverage_countries text[] DEFAULT '{}'::text[] NOT NULL,
    coverage_regions text[] DEFAULT '{}'::text[] NOT NULL,
    languages text[] DEFAULT '{}'::text[] NOT NULL,
    specialties text[] DEFAULT '{}'::text[] NOT NULL,
    years_experience integer,
    default_oxsteed_cut_bps integer DEFAULT 2000 NOT NULL,
    minimum_package_price_cents integer DEFAULT 0 NOT NULL,
    active_referral_limit integer DEFAULT 12 NOT NULL,
    accepts_new_referrals boolean DEFAULT true NOT NULL,
    accepts_virtual_consulting boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    timezone character varying(80),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    approval_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    approval_decided_at timestamp with time zone,
    approval_decided_by uuid,
    approval_note text,
    cut_below_floor_approved_bps integer,
    default_meeting_link character varying(500),
    minimum_package_price_currency character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    CONSTRAINT consultant_contractor_profil_cut_below_floor_approved_bps_check CHECK (((cut_below_floor_approved_bps IS NULL) OR ((cut_below_floor_approved_bps >= 0) AND (cut_below_floor_approved_bps <= 10000)))),
    CONSTRAINT consultant_contractor_profile_minimum_package_price_cents_check CHECK ((minimum_package_price_cents >= 0)),
    CONSTRAINT consultant_contractor_profiles_active_referral_limit_check CHECK ((active_referral_limit >= 0)),
    CONSTRAINT consultant_contractor_profiles_approval_status_check CHECK (((approval_status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'declined'::character varying])::text[]))),
    CONSTRAINT consultant_contractor_profiles_default_oxsteed_cut_bps_check CHECK (((default_oxsteed_cut_bps >= 0) AND (default_oxsteed_cut_bps <= 10000)))
);


ALTER TABLE public.consultant_contractor_profiles OWNER TO baseline_fixture_owner;

--
-- Name: consultant_cut_audit; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consultant_cut_audit (
    id bigint NOT NULL,
    consultant_id uuid NOT NULL,
    actor_id uuid,
    actor_role character varying(20) NOT NULL,
    action character varying(40) NOT NULL,
    previous_bps integer,
    new_bps integer,
    note text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT consultant_cut_audit_action_check CHECK (((action)::text = ANY ((ARRAY['cut_set'::character varying, 'cut_requested'::character varying, 'cut_approved'::character varying, 'cut_denied'::character varying])::text[]))),
    CONSTRAINT consultant_cut_audit_actor_role_check CHECK (((actor_role)::text = ANY ((ARRAY['consultant'::character varying, 'admin'::character varying, 'system'::character varying])::text[]))),
    CONSTRAINT consultant_cut_audit_new_bps_check CHECK (((new_bps IS NULL) OR ((new_bps >= 0) AND (new_bps <= 10000)))),
    CONSTRAINT consultant_cut_audit_previous_bps_check CHECK (((previous_bps IS NULL) OR ((previous_bps >= 0) AND (previous_bps <= 10000))))
);


ALTER TABLE public.consultant_cut_audit OWNER TO baseline_fixture_owner;

--
-- Name: consultant_cut_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consultant_cut_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consultant_cut_audit_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consultant_cut_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consultant_cut_audit_id_seq OWNED BY public.consultant_cut_audit.id;


--
-- Name: consultant_cut_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consultant_cut_requests (
    id bigint NOT NULL,
    consultant_id uuid NOT NULL,
    requested_cut_bps integer NOT NULL,
    reason text,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note text,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT consultant_cut_requests_requested_cut_bps_check CHECK (((requested_cut_bps >= 0) AND (requested_cut_bps <= 10000))),
    CONSTRAINT consultant_cut_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'denied'::character varying])::text[])))
);


ALTER TABLE public.consultant_cut_requests OWNER TO baseline_fixture_owner;

--
-- Name: consultant_cut_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consultant_cut_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consultant_cut_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consultant_cut_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consultant_cut_requests_id_seq OWNED BY public.consultant_cut_requests.id;


--
-- Name: consultant_monthly_stats; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consultant_monthly_stats (
    id bigint NOT NULL,
    consultant_id uuid NOT NULL,
    year integer NOT NULL,
    month integer NOT NULL,
    sessions_count integer DEFAULT 0,
    completed_count integer DEFAULT 0,
    no_show_count integer DEFAULT 0,
    avg_rating numeric(3,2),
    feedback_count integer DEFAULT 0,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consultant_monthly_stats OWNER TO baseline_fixture_owner;

--
-- Name: consultant_monthly_stats_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consultant_monthly_stats_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consultant_monthly_stats_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consultant_monthly_stats_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consultant_monthly_stats_id_seq OWNED BY public.consultant_monthly_stats.id;


--
-- Name: consulting_session_followups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_session_followups (
    id bigint NOT NULL,
    session_scheduled_id bigint,
    followup_type character varying(50) NOT NULL,
    feedback_rating integer,
    feedback_text text,
    sent_at timestamp without time zone NOT NULL,
    received_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    session_id bigint,
    CONSTRAINT consulting_session_followups_feedback_rating_check CHECK (((feedback_rating >= 1) AND (feedback_rating <= 5))),
    CONSTRAINT consulting_session_followups_followup_type_check CHECK (((followup_type)::text = ANY ((ARRAY['post_session'::character varying, 'reminder'::character varying, 'no_show'::character varying, 'custom'::character varying, 'feedback'::character varying])::text[]))),
    CONSTRAINT consulting_session_followups_one_key_check CHECK (((session_scheduled_id IS NULL) <> (session_id IS NULL)))
);


ALTER TABLE public.consulting_session_followups OWNER TO baseline_fixture_owner;

--
-- Name: consulting_sessions_scheduled; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_sessions_scheduled (
    id bigint NOT NULL,
    session_id bigint NOT NULL,
    scheduled_date date NOT NULL,
    scheduled_time time without time zone NOT NULL,
    duration_minutes integer DEFAULT 120,
    meeting_url character varying(500),
    meeting_type character varying(50),
    status character varying(50) DEFAULT 'pending_confirmation'::character varying,
    reminder_sent_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    consultant_assigned_id uuid,
    meeting_link character varying(512),
    timezone character varying(50) DEFAULT 'America/New_York'::character varying,
    feedback_token_hash character(64),
    feedback_token_expires_at timestamp with time zone,
    feedback_token_used_at timestamp with time zone,
    cancellation_reason text,
    refund_requested boolean DEFAULT false NOT NULL,
    cancelled_by uuid,
    cancelled_at timestamp with time zone,
    CONSTRAINT consulting_sessions_scheduled_meeting_type_check CHECK (((meeting_type)::text = ANY ((ARRAY['zoom'::character varying, 'google_meet'::character varying, 'phone'::character varying, 'in_person'::character varying])::text[]))),
    CONSTRAINT consulting_sessions_scheduled_status_check CHECK (((status)::text = ANY ((ARRAY['pending_confirmation'::character varying, 'confirmed'::character varying, 'completed'::character varying, 'no_show'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.consulting_sessions_scheduled OWNER TO baseline_fixture_owner;

--
-- Name: users; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.users (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    email character varying(255) NOT NULL,
    phone character varying(20),
    password_hash character varying(255) NOT NULL,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    username character varying(50),
    role public.user_role DEFAULT 'customer'::public.user_role NOT NULL,
    subscription_status public.subscription_status DEFAULT 'none'::public.subscription_status NOT NULL,
    email_verified boolean DEFAULT false NOT NULL,
    email_verify_token character varying(255),
    email_verify_expires timestamp with time zone,
    reset_token character varying(255),
    reset_token_expires timestamp with time zone,
    background_check_status public.background_check_status DEFAULT 'not_submitted'::public.background_check_status NOT NULL,
    background_check_id character varying(255),
    background_check_report_id character varying(255),
    background_check_passed_at timestamp with time zone,
    background_check_expiry timestamp with time zone,
    w9_on_file boolean DEFAULT false NOT NULL,
    w9_submitted_at timestamp with time zone,
    tax_id_last4 character(4),
    stripe_1099_issued boolean DEFAULT false NOT NULL,
    stripe_identity_session_id character varying(255),
    identity_verified boolean DEFAULT false NOT NULL,
    identity_verified_at timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    is_banned boolean DEFAULT false NOT NULL,
    ban_reason text,
    banned_at timestamp with time zone,
    banned_by uuid,
    last_known_ip_hash character varying(64),
    preferred_language character varying(10) DEFAULT 'en'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_login_at timestamp with time zone,
    deleted_at timestamp with time zone,
    zip_code character varying(20),
    age_confirmed boolean DEFAULT false NOT NULL,
    otp_attempts integer DEFAULT 0 NOT NULL,
    otp_locked_until timestamp with time zone,
    terms_accepted_at timestamp with time zone,
    terms_version character varying(20),
    terms_acceptance_ip character varying(45),
    terms_acceptance_ua text,
    totp_secret character varying(255),
    totp_enabled boolean DEFAULT false NOT NULL,
    totp_verified_at timestamp with time zone,
    backup_codes text[],
    totp_recovery_email character varying(255),
    community_score numeric(3,1) DEFAULT 5.0,
    gl_insurance_verified boolean DEFAULT false,
    referral_reward_given boolean DEFAULT false,
    referrals_count integer DEFAULT 0,
    referral_conversions_count integer DEFAULT 0,
    admin_role character varying(20) DEFAULT NULL::character varying,
    is_verified boolean DEFAULT false,
    city character varying(100),
    state character varying(100),
    otp_code text,
    otp_expires_at timestamp with time zone,
    referral_code character varying(50),
    tier character varying(20) DEFAULT 'free'::character varying NOT NULL,
    onboarding_status text DEFAULT 'verified_pending_onboarding'::text NOT NULL,
    onboarding_completed boolean DEFAULT false NOT NULL,
    contact_completed boolean DEFAULT false NOT NULL,
    profile_completed boolean DEFAULT false NOT NULL,
    tier_selected boolean DEFAULT false NOT NULL,
    w9_completed boolean DEFAULT false NOT NULL,
    terms_accepted boolean DEFAULT false NOT NULL,
    membership_tier text DEFAULT 'tier1'::text,
    id_verified boolean DEFAULT false NOT NULL,
    background_check_passed boolean DEFAULT false NOT NULL,
    trial_started_at timestamp with time zone DEFAULT now(),
    trial_ends_at timestamp with time zone DEFAULT (now() + '365 days'::interval),
    didit_identity_hash character varying(255),
    didit_session_id character varying(255),
    didit_verified_at timestamp with time zone,
    didit_status character varying(30) DEFAULT 'pending'::character varying,
    display_name_preference character varying(20) DEFAULT 'first_name'::character varying,
    referred_by uuid,
    avg_response_time_hours integer DEFAULT 24,
    didit_enforcement_required boolean DEFAULT false NOT NULL,
    address_line1 character varying(255),
    country character varying(2) DEFAULT 'US'::character varying NOT NULL,
    preferred_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    timezone character varying(64),
    phone_number character varying(20),
    phone_verified boolean DEFAULT false,
    phone_verified_at timestamp without time zone,
    is_suspended boolean DEFAULT false NOT NULL,
    suspended_until timestamp with time zone,
    suspension_reason text,
    suspended_by uuid,
    is_restricted boolean DEFAULT false NOT NULL,
    restriction_reason text,
    restricted_by uuid,
    warning_count integer DEFAULT 0 NOT NULL,
    last_login_ip inet,
    bio text,
    profile_photo_url text,
    deletion_scheduled_at timestamp with time zone,
    deletion_type character varying(10),
    deletion_reason text,
    deletion_admin_id uuid,
    was_banned_at_deletion boolean DEFAULT false,
    original_email_hash character varying(64),
    suspended_reason text,
    totp_enforced_at timestamp without time zone,
    email_verification_token character varying(255),
    email_verification_expires timestamp without time zone,
    email_verified_at timestamp without time zone,
    reset_token_hash character varying(255),
    default_mode character varying(40),
    logistics_role text,
    is_available_for_support boolean DEFAULT false NOT NULL,
    support_available_at timestamp with time zone,
    address_line2 character varying(255),
    failed_login_attempts integer DEFAULT 0 NOT NULL,
    login_locked_until timestamp with time zone,
    otp_last_sent_at timestamp with time zone,
    phone_e164 character varying(20),
    pseudonymized_at timestamp with time zone,
    signup_device_fingerprint character varying(128),
    country_confirmed boolean DEFAULT false NOT NULL,
    country_confirmed_at timestamp with time zone,
    country_confirmation_source text,
    didit_session_payload_ciphertext text,
    deletion_finalized_at timestamp with time zone,
    latitude double precision,
    longitude double precision,
    pending_email character varying(254),
    email_change_old_token character varying(64),
    email_change_new_token character varying(64),
    email_change_requested_at timestamp with time zone,
    email_change_old_confirmed_at timestamp with time zone,
    email_change_new_confirmed_at timestamp with time zone,
    didit_document_country character(2),
    email_blind_index text,
    phone_blind_index text,
    email_encrypted text,
    phone_encrypted text,
    is_internal_contact_domain boolean,
    CONSTRAINT users_default_mode_check CHECK (((default_mode)::text = ANY ((ARRAY['customer'::character varying, 'investor'::character varying, 'helper'::character varying, 'logistics'::character varying, 'business_owner'::character varying, 'restaurant_customer'::character varying, 'restaurant_owner'::character varying, 'restaurant_manager'::character varying, 'restaurant_staff'::character varying, 'restaurant_runner'::character varying, 'consultant'::character varying, 'tool_owner'::character varying, 'franchise_applicant'::character varying, 'life_only'::character varying, 'business_manager'::character varying, 'business_representative'::character varying, 'business_employee'::character varying, 'business_support_agent'::character varying, 'admin'::character varying])::text[]))),
    CONSTRAINT users_deletion_type_check CHECK (((deletion_type)::text = ANY ((ARRAY['self'::character varying, 'admin'::character varying])::text[]))),
    CONSTRAINT users_email_blind_index_hex CHECK (((email_blind_index IS NULL) OR (email_blind_index ~ '^[a-f0-9]{64}$'::text))),
    CONSTRAINT users_logistics_role_check CHECK (((logistics_role IS NULL) OR (logistics_role = ANY (ARRAY['individual_buyer'::text, 'business_buyer'::text, 'organizer'::text, 'reseller'::text, 'franchise_buyer'::text, 'sourcing_operator'::text, 'logistics_coordinator'::text, 'warehouse_operator'::text, 'compliance_reviewer'::text, 'admin'::text, 'super_admin'::text])))),
    CONSTRAINT users_membership_tier_check CHECK (((membership_tier IS NULL) OR (membership_tier = ANY (ARRAY['tier1'::text, 'tier2'::text])))),
    CONSTRAINT users_onboarding_status_check CHECK ((onboarding_status = ANY (ARRAY['verified_pending_onboarding'::text, 'onboarding_in_progress'::text, 'onboarding_complete'::text, 'suspended'::text]))),
    CONSTRAINT users_phone_blind_index_hex CHECK (((phone_blind_index IS NULL) OR (phone_blind_index ~ '^[a-f0-9]{64}$'::text)))
);


ALTER TABLE public.users OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN users.email_verify_token; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.email_verify_token IS 'Stored bearer-token hash v1.<sha256> (D-2640); legacy plaintext dual-read until swept or consumed.';


--
-- Name: COLUMN users.display_name_preference; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.display_name_preference IS 'Controls public display name: full_name, first_name, or business_name';


--
-- Name: COLUMN users.didit_enforcement_required; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.didit_enforcement_required IS 'When true, user must complete Didit (didit_status=verified); skipped is not sufficient.';


--
-- Name: COLUMN users.country; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.country IS 'ISO-3166 alpha-2 country code. Default ''US''.';


--
-- Name: COLUMN users.preferred_currency; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.preferred_currency IS 'ISO-4217 currency code (e.g. USD, EUR, GBP).';


--
-- Name: COLUMN users.timezone; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.timezone IS 'IANA timezone (e.g. America/New_York). Optional.';


--
-- Name: COLUMN users.totp_enforced_at; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.totp_enforced_at IS 'Timestamp when 2FA was enforced for this admin. If NULL, admin must set up 2FA immediately.';


--
-- Name: COLUMN users.is_available_for_support; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.is_available_for_support IS 'When true, this admin/super_admin is opted in to receive live support chat routing. Defaults to false so new admins must explicitly go online.';


--
-- Name: COLUMN users.support_available_at; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.support_available_at IS 'Last admin live-support heartbeat. Availability expires when this becomes stale.';


--
-- Name: COLUMN users.email_blind_index; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.email_blind_index IS 'HMAC blind index (contact-email purpose) for login/contact lookup (D-2862), unique among active rows (D-3102); plaintext email dual-reads until leg 2.';


--
-- Name: COLUMN users.phone_blind_index; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.phone_blind_index IS 'HMAC blind index (contact-phone purpose) for phone lookup (D-2862), deliberately non-unique (D-3102); plaintext phone dual-reads until leg 2.';


--
-- Name: COLUMN users.email_encrypted; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.email_encrypted IS 'v2 envelope ciphertext of the normalized email (D-3100), contact DEK, AAD bound to users.id; plaintext email dual-reads until leg 2.';


--
-- Name: COLUMN users.phone_encrypted; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.users.phone_encrypted IS 'v2 envelope ciphertext of the canonical profile phone (D-3100/D-3101), contact DEK, AAD bound to users.id; plaintext phone dual-reads until leg 2.';


--
-- Name: consultant_performance; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.consultant_performance AS
 SELECT u.id AS consultant_id,
    u.first_name,
    u.last_name,
    count(DISTINCT css.id) AS total_sessions,
    count(DISTINCT
        CASE
            WHEN ((css.status)::text = 'completed'::text) THEN css.id
            ELSE NULL::bigint
        END) AS completed_sessions,
    count(DISTINCT
        CASE
            WHEN ((css.status)::text = 'no_show'::text) THEN css.id
            ELSE NULL::bigint
        END) AS no_show_sessions,
    round(avg(
        CASE
            WHEN (csf.feedback_rating IS NOT NULL) THEN csf.feedback_rating
            ELSE NULL::integer
        END), 2) AS avg_rating,
    count(DISTINCT csf.id) AS feedback_count,
    count(DISTINCT
        CASE
            WHEN (csf.feedback_rating >= 4) THEN csf.id
            ELSE NULL::bigint
        END) AS positive_feedback_count,
    min(css.created_at) AS first_session_date,
    max(
        CASE
            WHEN ((css.status)::text = 'completed'::text) THEN css.updated_at
            ELSE NULL::timestamp without time zone
        END) AS last_completed_date,
    round(((100.0 * (count(DISTINCT
        CASE
            WHEN ((css.status)::text = 'completed'::text) THEN css.id
            ELSE NULL::bigint
        END))::numeric) / (NULLIF(count(DISTINCT css.id), 0))::numeric), 1) AS completion_rate
   FROM ((public.users u
     LEFT JOIN public.consulting_sessions_scheduled css ON ((u.id = css.consultant_assigned_id)))
     LEFT JOIN public.consulting_session_followups csf ON ((css.id = csf.session_scheduled_id)))
  WHERE (u.role = ANY (ARRAY['helper'::public.user_role, 'helper_pro'::public.user_role, 'broker'::public.user_role]))
  GROUP BY u.id, u.first_name, u.last_name;


ALTER VIEW public.consultant_performance OWNER TO baseline_fixture_owner;

--
-- Name: consultant_portfolio_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consultant_portfolio_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title character varying(180) NOT NULL,
    description text,
    link_url character varying(500),
    image_url character varying(500),
    visibility character varying(20) DEFAULT 'hidden'::character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consultant_portfolio_items_visibility_check CHECK (((visibility)::text = ANY ((ARRAY['public'::character varying, 'hidden'::character varying])::text[])))
);


ALTER TABLE public.consultant_portfolio_items OWNER TO baseline_fixture_owner;

--
-- Name: consultant_schedule_exceptions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consultant_schedule_exceptions (
    id bigint NOT NULL,
    consultant_id uuid NOT NULL,
    exception_date date NOT NULL,
    start_time time without time zone,
    end_time time without time zone,
    is_available boolean DEFAULT false NOT NULL,
    reason character varying(255),
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consultant_schedule_exceptions OWNER TO baseline_fixture_owner;

--
-- Name: consultant_schedule_exceptions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consultant_schedule_exceptions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consultant_schedule_exceptions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consultant_schedule_exceptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consultant_schedule_exceptions_id_seq OWNED BY public.consultant_schedule_exceptions.id;


--
-- Name: consultants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consultants (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    role character varying(50) NOT NULL,
    bio text,
    expertise_areas text[] DEFAULT '{}'::text[],
    specializations jsonb DEFAULT '{}'::jsonb,
    availability_hours_per_week integer DEFAULT 20,
    rate_per_hour integer DEFAULT 0,
    client_limit integer DEFAULT 10,
    current_clients_count integer DEFAULT 0,
    status character varying(20) DEFAULT 'active'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT consultants_role_check CHECK (((role)::text = ANY ((ARRAY['phase_guide'::character varying, 'strategist'::character varying, 'advisor'::character varying, 'specialist'::character varying])::text[]))),
    CONSTRAINT consultants_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'inactive'::character varying])::text[])))
);


ALTER TABLE public.consultants OWNER TO baseline_fixture_owner;

--
-- Name: consultants_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consultants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consultants_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consultants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consultants_id_seq OWNED BY public.consultants.id;


--
-- Name: consulting_action_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_action_items (
    id bigint NOT NULL,
    session_id bigint NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    assigned_to_type character varying(20),
    assigned_to_user_id uuid,
    due_date date,
    status character varying(50) DEFAULT 'pending'::character varying,
    priority character varying(20) DEFAULT 'medium'::character varying,
    client_visible boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT consulting_action_items_assigned_to_type_check CHECK (((assigned_to_type)::text = ANY ((ARRAY['consultant'::character varying, 'client'::character varying])::text[]))),
    CONSTRAINT consulting_action_items_priority_check CHECK (((priority)::text = ANY ((ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying, 'critical'::character varying])::text[]))),
    CONSTRAINT consulting_action_items_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'overdue'::character varying])::text[])))
);


ALTER TABLE public.consulting_action_items OWNER TO baseline_fixture_owner;

--
-- Name: consulting_action_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_action_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_action_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_action_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_action_items_id_seq OWNED BY public.consulting_action_items.id;


--
-- Name: consulting_change_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_change_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id bigint NOT NULL,
    deliverable_id bigint,
    requested_by uuid NOT NULL,
    request_type character varying(50) NOT NULL,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    title character varying(255),
    reason text NOT NULL,
    new_title character varying(255),
    new_description text,
    new_due_date date,
    amount_cents integer,
    currency character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    invoice_id bigint,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consulting_change_requests_request_type_check CHECK (((request_type)::text = ANY ((ARRAY['scope_revision'::character varying, 'deadline_adjustment'::character varying, 'additional_fee'::character varying, 'engagement_deadline'::character varying])::text[]))),
    CONSTRAINT consulting_change_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.consulting_change_requests OWNER TO baseline_fixture_owner;

--
-- Name: consulting_client_preferences; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_client_preferences (
    user_id uuid NOT NULL,
    preferred_contact_method character varying(50) DEFAULT 'email'::character varying,
    timezone character varying(50) DEFAULT 'UTC'::character varying,
    communication_frequency character varying(50) DEFAULT 'weekly'::character varying,
    newsletter_opt_in boolean DEFAULT true,
    reminder_preferences jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.consulting_client_preferences OWNER TO baseline_fixture_owner;

--
-- Name: consulting_closeouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_closeouts (
    session_id bigint NOT NULL,
    consultant_confirmed_at timestamp with time zone,
    consultant_confirmed_by uuid,
    client_confirmed_at timestamp with time zone,
    client_confirmed_by uuid,
    closed_at timestamp with time zone,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consulting_closeouts OWNER TO baseline_fixture_owner;

--
-- Name: consulting_confidentiality_acknowledgments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_confidentiality_acknowledgments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id bigint NOT NULL,
    user_id uuid NOT NULL,
    role character varying(20) NOT NULL,
    terms_version character varying(50) NOT NULL,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consulting_confidentiality_acknowledgments_role_check CHECK (((role)::text = ANY ((ARRAY['client'::character varying, 'consultant'::character varying, 'site_contact'::character varying, 'observer'::character varying])::text[])))
);


ALTER TABLE public.consulting_confidentiality_acknowledgments OWNER TO baseline_fixture_owner;

--
-- Name: consulting_consultant_payouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_consultant_payouts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    consulting_request_id uuid NOT NULL,
    consultant_user_id uuid NOT NULL,
    amount_cents integer NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    reason_code character varying(100),
    reason_detail text,
    credit_transaction_id uuid,
    idempotency_key character varying(200) NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    last_attempted_at timestamp with time zone,
    paid_at timestamp with time zone,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consulting_consultant_payouts_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT consulting_consultant_payouts_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'paid'::character varying, 'parked'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.consulting_consultant_payouts OWNER TO baseline_fixture_owner;

--
-- Name: consulting_deliverable_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_deliverable_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    deliverable_id bigint NOT NULL,
    uploaded_by uuid NOT NULL,
    storage_key text NOT NULL,
    original_name character varying(255) NOT NULL,
    content_type character varying(255),
    size_bytes bigint,
    sha256 character(64),
    visibility character varying(20) DEFAULT 'shared'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    deleted_by uuid,
    expires_at timestamp with time zone,
    CONSTRAINT consulting_deliverable_documents_visibility_check CHECK (((visibility)::text = ANY ((ARRAY['shared'::character varying, 'client_only'::character varying, 'consultant_only'::character varying, 'internal'::character varying, 'limited'::character varying])::text[])))
);


ALTER TABLE public.consulting_deliverable_documents OWNER TO baseline_fixture_owner;

--
-- Name: consulting_deliverables; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_deliverables (
    id bigint NOT NULL,
    session_id bigint NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    deliverable_type character varying(100),
    due_date date,
    status character varying(50) DEFAULT 'pending'::character varying,
    file_url character varying(500),
    completed_date timestamp without time zone,
    notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    accepted_by uuid,
    accepted_at timestamp with time zone,
    draft_note text,
    source_proposal_id bigint,
    source_proposal_deliverable_id bigint,
    CONSTRAINT consulting_deliverables_deliverable_type_check CHECK (((deliverable_type)::text = ANY ((ARRAY['sop'::character varying, 'contract'::character varying, 'financial_tracker'::character varying, 'marketing_plan'::character varying, 'team_structure'::character varying, 'operational_manual'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT consulting_deliverables_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'in_progress'::character varying, 'draft_delivered'::character varying, 'completed'::character varying, 'accepted'::character varying, 'overdue'::character varying])::text[])))
);


ALTER TABLE public.consulting_deliverables OWNER TO baseline_fixture_owner;

--
-- Name: consulting_deliverables_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_deliverables_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_deliverables_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_deliverables_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_deliverables_id_seq OWNED BY public.consulting_deliverables.id;


--
-- Name: consulting_document_shares; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_document_shares (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    document_id uuid NOT NULL,
    user_id uuid NOT NULL,
    shared_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consulting_document_shares OWNER TO baseline_fixture_owner;

--
-- Name: consulting_engagement_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_engagement_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id bigint NOT NULL,
    event_type character varying(100) NOT NULL,
    actor_id uuid,
    actor_role character varying(50),
    summary text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consulting_engagement_events OWNER TO baseline_fixture_owner;

--
-- Name: consulting_engagement_proposals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_engagement_proposals (
    id bigint NOT NULL,
    request_id uuid NOT NULL,
    consultant_id uuid NOT NULL,
    version integer NOT NULL,
    title character varying(255) NOT NULL,
    scope_summary text,
    price_cents integer,
    currency character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    created_by uuid,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    is_free boolean DEFAULT false NOT NULL,
    CONSTRAINT consulting_engagement_proposals_free_price_check CHECK ((((price_cents IS NULL) AND (NOT is_free)) OR ((price_cents > 0) AND (NOT is_free)) OR ((price_cents = 0) AND is_free))),
    CONSTRAINT consulting_engagement_proposals_price_cents_check CHECK (((price_cents IS NULL) OR (price_cents >= 0))),
    CONSTRAINT consulting_engagement_proposals_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'sent'::character varying, 'approved'::character varying, 'rejected'::character varying, 'withdrawn'::character varying, 'superseded'::character varying])::text[]))),
    CONSTRAINT consulting_engagement_proposals_version_check CHECK ((version >= 1))
);


ALTER TABLE public.consulting_engagement_proposals OWNER TO baseline_fixture_owner;

--
-- Name: consulting_engagement_proposals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_engagement_proposals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_engagement_proposals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_engagement_proposals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_engagement_proposals_id_seq OWNED BY public.consulting_engagement_proposals.id;


--
-- Name: consulting_feedback_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_feedback_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id bigint NOT NULL,
    requested_by uuid NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consulting_feedback_requests OWNER TO baseline_fixture_owner;

--
-- Name: consulting_follow_ups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_follow_ups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id bigint NOT NULL,
    due_at timestamp with time zone NOT NULL,
    kind character varying(50) NOT NULL,
    note text,
    status character varying(50) DEFAULT 'scheduled'::character varying NOT NULL,
    created_by uuid NOT NULL,
    completed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consulting_follow_ups_kind_check CHECK (((kind)::text = ANY ((ARRAY['check_in'::character varying, 'review'::character varying, 'renewal'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT consulting_follow_ups_status_check CHECK (((status)::text = ANY ((ARRAY['scheduled'::character varying, 'done'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.consulting_follow_ups OWNER TO baseline_fixture_owner;

--
-- Name: consulting_invoice_number_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_invoice_number_seq
    START WITH 1001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_invoice_number_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_invoices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_invoices (
    id bigint NOT NULL,
    purchase_id bigint,
    user_id uuid,
    invoice_number character varying(50) NOT NULL,
    amount_cents integer NOT NULL,
    issued_date date NOT NULL,
    due_date date,
    status character varying(50) DEFAULT 'draft'::character varying,
    file_url character varying(500),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    consulting_payment_id bigint,
    session_scheduled_id bigint,
    customer_email character varying(255),
    customer_name character varying(255),
    consultant_name character varying(255),
    service_tier character varying(50),
    notes text,
    idempotency_key text,
    paid_at timestamp with time zone,
    paid_method character varying(30),
    paid_reference character varying(200),
    paid_by uuid,
    mark_paid_first_approver uuid,
    mark_paid_first_approved_at timestamp with time zone,
    mark_paid_second_approver uuid,
    mark_paid_second_approved_at timestamp with time zone,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    CONSTRAINT consulting_invoices_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT consulting_invoices_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'sent'::character varying, 'paid'::character varying, 'overdue'::character varying])::text[])))
);


ALTER TABLE public.consulting_invoices OWNER TO baseline_fixture_owner;

--
-- Name: consulting_invoices_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_invoices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_invoices_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_invoices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_invoices_id_seq OWNED BY public.consulting_invoices.id;


--
-- Name: consulting_metrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_metrics (
    id bigint NOT NULL,
    consulting_purchase_id bigint,
    metric_type character varying(100),
    baseline_value numeric(12,2),
    current_value numeric(12,2),
    target_value numeric(12,2),
    measurement_date date NOT NULL,
    notes jsonb DEFAULT '{}'::jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT consulting_metrics_metric_type_check CHECK (((metric_type)::text = ANY ((ARRAY['phase_advancement'::character varying, 'revenue_growth'::character varying, 'satisfaction'::character varying, 'goal_completion'::character varying, 'time_to_phase'::character varying])::text[])))
);


ALTER TABLE public.consulting_metrics OWNER TO baseline_fixture_owner;

--
-- Name: consulting_metrics_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_metrics_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_metrics_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_metrics_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_metrics_id_seq OWNED BY public.consulting_metrics.id;


--
-- Name: consulting_package_prices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_package_prices (
    package_id bigint NOT NULL,
    currency character(3) NOT NULL,
    amount_minor bigint NOT NULL,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consulting_package_prices_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT consulting_package_prices_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text))
);


ALTER TABLE public.consulting_package_prices OWNER TO baseline_fixture_owner;

--
-- Name: consulting_packages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_packages (
    id bigint NOT NULL,
    tier character varying(50) NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    price_cents integer NOT NULL,
    duration_hours integer,
    session_count integer DEFAULT 1,
    includes_features jsonb DEFAULT '{}'::jsonb,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    service_tier character varying(50),
    package_name character varying(100),
    base_price integer,
    includes_deliverables boolean DEFAULT false,
    max_revisions integer DEFAULT 0,
    CONSTRAINT consulting_packages_tier_check CHECK (((tier)::text = ANY ((ARRAY['initial'::character varying, 'foundation'::character varying, 'implementation'::character varying, 'transformation'::character varying])::text[])))
);


ALTER TABLE public.consulting_packages OWNER TO baseline_fixture_owner;

--
-- Name: consulting_packages_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_packages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_packages_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_packages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_packages_id_seq OWNED BY public.consulting_packages.id;


--
-- Name: consulting_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_payments (
    id bigint NOT NULL,
    session_scheduled_id bigint,
    amount_cents integer NOT NULL,
    service_tier character varying(50) NOT NULL,
    status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    payment_method character varying(50),
    stripe_payment_intent_id character varying(255),
    refund_reason character varying(255),
    refunded_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    access_blocked_at timestamp with time zone,
    access_blocked_reason character varying(100),
    charge_currency_fallback character varying(40),
    CONSTRAINT consulting_payments_currency_check CHECK ((currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT consulting_payments_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'completed'::character varying, 'refunded'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.consulting_payments OWNER TO baseline_fixture_owner;

--
-- Name: consulting_payments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_payments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_payments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_payments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_payments_id_seq OWNED BY public.consulting_payments.id;


--
-- Name: consulting_prompts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_prompts (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    prompt_type character varying(100),
    activity_metric character varying(100),
    activity_threshold integer,
    triggered_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    dismissed_at timestamp without time zone,
    converted_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT consulting_prompts_prompt_type_check CHECK (((prompt_type)::text = ANY ((ARRAY['skill_monetizer'::character varying, 'early_operator'::character varying, 'growth_builder'::character varying, 'strategic_owner'::character varying])::text[])))
);


ALTER TABLE public.consulting_prompts OWNER TO baseline_fixture_owner;

--
-- Name: consulting_prompts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_prompts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_prompts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_prompts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_prompts_id_seq OWNED BY public.consulting_prompts.id;


--
-- Name: consulting_proposal_deliverables; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_proposal_deliverables (
    id bigint NOT NULL,
    proposal_id bigint NOT NULL,
    title character varying(255) NOT NULL,
    description text,
    deliverable_type character varying(100),
    due_date date,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consulting_proposal_deliverables_deliverable_type_check CHECK (((deliverable_type)::text = ANY ((ARRAY['sop'::character varying, 'contract'::character varying, 'financial_tracker'::character varying, 'marketing_plan'::character varying, 'team_structure'::character varying, 'operational_manual'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.consulting_proposal_deliverables OWNER TO baseline_fixture_owner;

--
-- Name: consulting_proposal_deliverables_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_proposal_deliverables_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_proposal_deliverables_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_proposal_deliverables_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_proposal_deliverables_id_seq OWNED BY public.consulting_proposal_deliverables.id;


--
-- Name: consulting_proposal_exclusions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_proposal_exclusions (
    id bigint NOT NULL,
    proposal_id bigint NOT NULL,
    exclusion_text text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consulting_proposal_exclusions OWNER TO baseline_fixture_owner;

--
-- Name: consulting_proposal_exclusions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_proposal_exclusions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_proposal_exclusions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_proposal_exclusions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_proposal_exclusions_id_seq OWNED BY public.consulting_proposal_exclusions.id;


--
-- Name: consulting_purchases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_purchases (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    package_id bigint NOT NULL,
    purchase_date timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    payment_intent_id character varying(255),
    status character varying(50) DEFAULT 'pending'::character varying,
    total_cost_cents integer NOT NULL,
    sessions_used integer DEFAULT 0,
    sessions_remaining integer NOT NULL,
    expires_at timestamp without time zone,
    notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT consulting_purchases_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'completed'::character varying, 'refunded'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.consulting_purchases OWNER TO baseline_fixture_owner;

--
-- Name: consulting_purchases_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_purchases_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_purchases_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_purchases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_purchases_id_seq OWNED BY public.consulting_purchases.id;


--
-- Name: consulting_referrals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_referrals (
    id bigint NOT NULL,
    referrer_id uuid NOT NULL,
    referred_user_id uuid,
    status character varying(50) DEFAULT 'pending'::character varying,
    referral_credit_amount_cents integer DEFAULT 0,
    credited_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT consulting_referrals_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'completed'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.consulting_referrals OWNER TO baseline_fixture_owner;

--
-- Name: consulting_referrals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_referrals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_referrals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_referrals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_referrals_id_seq OWNED BY public.consulting_referrals.id;


--
-- Name: consulting_request_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_request_audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    admin_id uuid,
    old_status character varying(50),
    new_status character varying(50) NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.consulting_request_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: consulting_request_conflict_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_request_conflict_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    consultant_id uuid NOT NULL,
    actor_id uuid,
    previous_has_conflict boolean,
    has_conflict boolean NOT NULL,
    description text,
    clearance_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consulting_request_conflict_history OWNER TO baseline_fixture_owner;

--
-- Name: consulting_request_conflicts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_request_conflicts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    consultant_id uuid NOT NULL,
    has_conflict boolean DEFAULT false NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consulting_request_conflicts OWNER TO baseline_fixture_owner;

--
-- Name: consulting_request_fit_assessments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_request_fit_assessments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    consultant_id uuid NOT NULL,
    budget_fit smallint,
    scope_fit smallint,
    timing_fit smallint,
    overall_fit smallint,
    decision character varying(20) NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consulting_request_fit_assessments_budget_fit_check CHECK (((budget_fit >= 1) AND (budget_fit <= 5))),
    CONSTRAINT consulting_request_fit_assessments_decision_check CHECK (((decision)::text = ANY ((ARRAY['fit'::character varying, 'no_fit'::character varying, 'needs_info'::character varying])::text[]))),
    CONSTRAINT consulting_request_fit_assessments_overall_fit_check CHECK (((overall_fit >= 1) AND (overall_fit <= 5))),
    CONSTRAINT consulting_request_fit_assessments_scope_fit_check CHECK (((scope_fit >= 1) AND (scope_fit <= 5))),
    CONSTRAINT consulting_request_fit_assessments_timing_fit_check CHECK (((timing_fit >= 1) AND (timing_fit <= 5)))
);


ALTER TABLE public.consulting_request_fit_assessments OWNER TO baseline_fixture_owner;

--
-- Name: consulting_request_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_request_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    admin_id uuid,
    recipient_email character varying(255) NOT NULL,
    subject character varying(255) NOT NULL,
    message_html text NOT NULL,
    message_plain text,
    status character varying(50) DEFAULT 'pending'::character varying,
    sent_at timestamp with time zone,
    error_message text,
    created_at timestamp with time zone DEFAULT now(),
    author_role character varying(20) DEFAULT 'admin'::character varying NOT NULL,
    template_id character varying(50),
    CONSTRAINT consulting_request_messages_author_role_check CHECK (((author_role)::text = ANY ((ARRAY['admin'::character varying, 'consultant'::character varying])::text[])))
);


ALTER TABLE public.consulting_request_messages OWNER TO baseline_fixture_owner;

--
-- Name: consulting_request_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_request_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    admin_id uuid,
    note_text text NOT NULL,
    is_internal boolean DEFAULT true,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.consulting_request_notes OWNER TO baseline_fixture_owner;

--
-- Name: consulting_request_referral_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_request_referral_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    actor_id uuid,
    event_type character varying(80) NOT NULL,
    note_text text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consulting_request_referral_log OWNER TO baseline_fixture_owner;

--
-- Name: consulting_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    email character varying(255) NOT NULL,
    first_name character varying(100) NOT NULL,
    last_name character varying(100) NOT NULL,
    phone character varying(20) NOT NULL,
    referral_source character varying(100),
    skill_description text NOT NULL,
    target_market text NOT NULL,
    has_revenue character varying(50),
    business_name_decided boolean DEFAULT false,
    business_name character varying(255),
    operating_state character varying(100),
    setup_items_selected jsonb DEFAULT '[]'::jsonb,
    select_all_chosen boolean DEFAULT false,
    current_phase integer,
    additional_notes text,
    urgency character varying(100),
    package_selected character varying(50),
    package_price numeric(10,2),
    status character varying(50) DEFAULT 'pending'::character varying,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    operating_country character varying(100),
    consultant_assigned_id uuid,
    consultant_assignment_status character varying(40) DEFAULT 'unassigned'::character varying NOT NULL,
    consultant_assigned_at timestamp with time zone,
    consultant_follow_up_at timestamp with time zone,
    consultant_last_contacted_at timestamp with time zone,
    consultant_intro_sent_at timestamp with time zone,
    consultant_status_notes text,
    assigned_oxsteed_cut_bps integer DEFAULT 0 NOT NULL,
    assigned_consultant_cut_bps integer DEFAULT 10000 NOT NULL,
    estimated_total_price_cents integer,
    estimated_oxsteed_share_cents integer,
    estimated_consultant_share_cents integer,
    access_request_id bigint,
    CONSTRAINT consulting_requests_consultant_assignment_status_check CHECK (((consultant_assignment_status)::text = ANY ((ARRAY['unassigned'::character varying, 'assigned'::character varying, 'intro_pending'::character varying, 'intro_sent'::character varying, 'discovery_scheduled'::character varying, 'proposal_sent'::character varying, 'engaged'::character varying, 'won'::character varying, 'lost'::character varying, 'completed'::character varying, 'paused'::character varying, 'declined'::character varying])::text[]))),
    CONSTRAINT consulting_requests_current_phase_check CHECK (((current_phase >= 1) AND (current_phase <= 25))),
    CONSTRAINT consulting_requests_package_selected_check CHECK (((package_selected)::text = ANY ((ARRAY['initial'::character varying, 'foundation'::character varying, 'launch'::character varying, 'accelerator'::character varying])::text[]))),
    CONSTRAINT consulting_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'contacted'::character varying, 'kickoff_scheduled'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.consulting_requests OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN consulting_requests.operating_state; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.consulting_requests.operating_state IS 'State, province, region, or city name (flexible for worldwide use)';


--
-- Name: COLUMN consulting_requests.package_selected; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.consulting_requests.package_selected IS 'Package tier: initial ($100/2hr), foundation ($750), launch ($1500), accelerator ($3000)';


--
-- Name: COLUMN consulting_requests.operating_country; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.consulting_requests.operating_country IS 'Country where business will operate (e.g., US, CA, AU, etc.)';


--
-- Name: consulting_resources; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_resources (
    id bigint NOT NULL,
    package_id bigint,
    resource_type character varying(50),
    name character varying(255) NOT NULL,
    description text,
    file_url character varying(500),
    category character varying(100),
    is_public boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT consulting_resources_resource_type_check CHECK (((resource_type)::text = ANY ((ARRAY['template'::character varying, 'guide'::character varying, 'tool'::character varying, 'checklist'::character varying, 'worksheet'::character varying])::text[])))
);


ALTER TABLE public.consulting_resources OWNER TO baseline_fixture_owner;

--
-- Name: consulting_resources_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_resources_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_resources_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_resources_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_resources_id_seq OWNED BY public.consulting_resources.id;


--
-- Name: consulting_session_attendance; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_session_attendance (
    id bigint NOT NULL,
    scheduled_session_id bigint NOT NULL,
    user_id uuid NOT NULL,
    role character varying(20) NOT NULL,
    confirmed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consulting_session_attendance_role_check CHECK (((role)::text = ANY ((ARRAY['client'::character varying, 'consultant'::character varying])::text[])))
);


ALTER TABLE public.consulting_session_attendance OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_attendance_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_session_attendance_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_session_attendance_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_attendance_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_session_attendance_id_seq OWNED BY public.consulting_session_attendance.id;


--
-- Name: consulting_session_feedback; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_session_feedback (
    id bigint NOT NULL,
    session_id bigint NOT NULL,
    user_id uuid NOT NULL,
    nps_score integer,
    feedback_text text,
    session_quality_rating integer,
    would_recommend boolean,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    deliverable_id bigint,
    CONSTRAINT consulting_session_feedback_nps_score_check CHECK (((nps_score >= 0) AND (nps_score <= 10))),
    CONSTRAINT consulting_session_feedback_session_quality_rating_check CHECK (((session_quality_rating >= 1) AND (session_quality_rating <= 5)))
);


ALTER TABLE public.consulting_session_feedback OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_feedback_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_session_feedback_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_session_feedback_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_feedback_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_session_feedback_id_seq OWNED BY public.consulting_session_feedback.id;


--
-- Name: consulting_session_followups_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_session_followups_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_session_followups_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_followups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_session_followups_id_seq OWNED BY public.consulting_session_followups.id;


--
-- Name: consulting_session_notes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_session_notes (
    id bigint NOT NULL,
    session_id bigint NOT NULL,
    consultant_id bigint,
    note_type character varying(50),
    content text NOT NULL,
    is_internal boolean DEFAULT false,
    created_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT consulting_session_notes_note_type_check CHECK (((note_type)::text = ANY ((ARRAY['phase_assessment'::character varying, 'deliverable'::character varying, 'action_items'::character varying, 'general'::character varying])::text[])))
);


ALTER TABLE public.consulting_session_notes OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_session_notes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_session_notes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_session_notes_id_seq OWNED BY public.consulting_session_notes.id;


--
-- Name: consulting_session_participants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_session_participants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id bigint NOT NULL,
    user_id uuid NOT NULL,
    role character varying(20) NOT NULL,
    added_by uuid,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    removed_by uuid,
    note text,
    CONSTRAINT consulting_session_participants_role_check CHECK (((role)::text = ANY ((ARRAY['site_contact'::character varying, 'observer'::character varying])::text[])))
);


ALTER TABLE public.consulting_session_participants OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_payout_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_session_payout_payments (
    payout_id uuid NOT NULL,
    consulting_payment_id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.consulting_session_payout_payments OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_payouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_session_payouts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id bigint NOT NULL,
    consulting_payment_id bigint,
    consultant_user_id uuid NOT NULL,
    gross_cents integer NOT NULL,
    oxsteed_cut_bps integer NOT NULL,
    consultant_share_cents integer NOT NULL,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    settlement_type character varying(20) DEFAULT 'manual'::character varying NOT NULL,
    mark_paid_first_approver uuid,
    mark_paid_first_approved_at timestamp with time zone,
    mark_paid_second_approver uuid,
    mark_paid_second_approved_at timestamp with time zone,
    paid_method character varying(50),
    paid_reference character varying(200),
    paid_by uuid,
    paid_at timestamp with time zone,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    voided_by uuid,
    voided_at timestamp with time zone,
    void_reason text,
    refund_review_required_at timestamp with time zone,
    refund_review_reason text,
    payout_kind character varying(20) DEFAULT 'initial'::character varying NOT NULL,
    CONSTRAINT consulting_session_payouts_consultant_share_cents_check CHECK ((consultant_share_cents > 0)),
    CONSTRAINT consulting_session_payouts_gross_cents_check CHECK ((gross_cents > 0)),
    CONSTRAINT consulting_session_payouts_oxsteed_cut_bps_check CHECK (((oxsteed_cut_bps >= 0) AND (oxsteed_cut_bps <= 10000))),
    CONSTRAINT consulting_session_payouts_payout_kind_check CHECK (((payout_kind)::text = ANY ((ARRAY['initial'::character varying, 'supplemental'::character varying])::text[]))),
    CONSTRAINT consulting_session_payouts_settlement_type_check CHECK (((settlement_type)::text = 'manual'::text)),
    CONSTRAINT consulting_session_payouts_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'paid'::character varying, 'void'::character varying])::text[])))
);


ALTER TABLE public.consulting_session_payouts OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_phases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_session_phases (
    id bigint NOT NULL,
    session_id bigint NOT NULL,
    current_phase integer NOT NULL,
    phase_name character varying(255),
    progress_pct integer DEFAULT 0,
    phase_notes jsonb DEFAULT '{}'::jsonb,
    completed_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT consulting_session_phases_current_phase_check CHECK (((current_phase >= 1) AND (current_phase <= 30))),
    CONSTRAINT consulting_session_phases_progress_pct_check CHECK (((progress_pct >= 0) AND (progress_pct <= 100)))
);


ALTER TABLE public.consulting_session_phases OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_phases_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_session_phases_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_session_phases_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_phases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_session_phases_id_seq OWNED BY public.consulting_session_phases.id;


--
-- Name: consulting_session_reschedules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_session_reschedules (
    id bigint NOT NULL,
    scheduled_session_id bigint NOT NULL,
    proposed_by uuid NOT NULL,
    proposed_by_role character varying(20) NOT NULL,
    proposed_date date NOT NULL,
    proposed_time time without time zone NOT NULL,
    proposed_duration_minutes integer DEFAULT 120 NOT NULL,
    reason text,
    status character varying(20) DEFAULT 'proposed'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT consulting_session_reschedules_proposed_by_role_check CHECK (((proposed_by_role)::text = ANY ((ARRAY['client'::character varying, 'consultant'::character varying, 'admin'::character varying])::text[]))),
    CONSTRAINT consulting_session_reschedules_proposed_duration_minutes_check CHECK (((proposed_duration_minutes >= 1) AND (proposed_duration_minutes <= 480))),
    CONSTRAINT consulting_session_reschedules_status_check CHECK (((status)::text = ANY ((ARRAY['proposed'::character varying, 'accepted'::character varying, 'declined'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.consulting_session_reschedules OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_reschedules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_session_reschedules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_session_reschedules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_session_reschedules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_session_reschedules_id_seq OWNED BY public.consulting_session_reschedules.id;


--
-- Name: consulting_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.consulting_sessions (
    id bigint NOT NULL,
    user_id uuid,
    email character varying(255) NOT NULL,
    first_name character varying(255) NOT NULL,
    last_name character varying(255) NOT NULL,
    business_name character varying(255),
    phone character varying(20),
    current_phase integer,
    service_tier character varying(50),
    areas_of_help text[] DEFAULT '{}'::text[],
    description text,
    preferred_date date,
    preferred_time_slot character varying(50),
    status character varying(50) DEFAULT 'pending'::character varying,
    booking_confirmed boolean DEFAULT false,
    consultant_assigned_id uuid,
    scheduled_at timestamp without time zone,
    completed_at timestamp without time zone,
    notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    consultant_id bigint,
    assigned_at timestamp without time zone,
    claimed_at timestamp without time zone,
    consultant_notes jsonb DEFAULT '{}'::jsonb,
    meeting_url text,
    reminder_sent boolean DEFAULT false,
    referral_id uuid,
    paused_at timestamp with time zone,
    paused_by uuid,
    pause_reason text,
    status_before_pause character varying(50),
    archived_at timestamp with time zone,
    archived_by uuid,
    status_before_archive character varying(50),
    feedback_token_hash character(64),
    feedback_token_expires_at timestamp with time zone,
    feedback_token_used_at timestamp with time zone,
    CONSTRAINT consulting_sessions_preferred_time_slot_check CHECK (((preferred_time_slot)::text = ANY ((ARRAY['morning'::character varying, 'afternoon'::character varying, 'evening'::character varying, 'flexible'::character varying])::text[]))),
    CONSTRAINT consulting_sessions_service_tier_check CHECK (((service_tier)::text = ANY ((ARRAY['foundation'::character varying, 'implementation'::character varying, 'transformation'::character varying, 'initial'::character varying])::text[]))),
    CONSTRAINT consulting_sessions_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'contacted'::character varying, 'scheduled'::character varying, 'in_progress'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'no_show'::character varying, 'archived'::character varying, 'paused'::character varying])::text[])))
);


ALTER TABLE public.consulting_sessions OWNER TO baseline_fixture_owner;

--
-- Name: consulting_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_sessions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_sessions_id_seq OWNED BY public.consulting_sessions.id;


--
-- Name: consulting_sessions_scheduled_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.consulting_sessions_scheduled_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.consulting_sessions_scheduled_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: consulting_sessions_scheduled_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.consulting_sessions_scheduled_id_seq OWNED BY public.consulting_sessions_scheduled.id;


--
-- Name: content_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.content_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    reporter_id uuid,
    target_type character varying(20),
    target_id uuid,
    reason character varying(60) NOT NULL,
    description text,
    status character varying(20) DEFAULT 'pending'::character varying,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    action_taken text,
    created_at timestamp with time zone DEFAULT now(),
    content_type character varying(50) NOT NULL,
    content_id character varying(100),
    reported_user_id uuid,
    client_request_id uuid
);


ALTER TABLE public.content_reports OWNER TO baseline_fixture_owner;

--
-- Name: continuity_intake_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.continuity_intake_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    requester_id uuid,
    linked_appointment_id uuid,
    assigned_staff_id uuid,
    status character varying(32) DEFAULT 'new'::character varying NOT NULL,
    workflow_stage character varying(32) DEFAULT 'intake'::character varying NOT NULL,
    template_slug character varying(60) DEFAULT 'wellness_therapy'::character varying NOT NULL,
    relationship_type character varying(40) DEFAULT 'client'::character varying NOT NULL,
    primary_goal character varying(180) NOT NULL,
    support_context text,
    schedule_notes character varying(255),
    package_interest character varying(180),
    age_or_level character varying(120),
    guardian_name character varying(160),
    guardian_phone character varying(60),
    special_considerations text,
    current_routine text,
    progress_target text,
    budget_notes character varying(255),
    contact_name character varying(160),
    contact_email character varying(255),
    contact_phone character varying(60),
    preferred_contact_channel character varying(30),
    consent_flags jsonb DEFAULT '{}'::jsonb NOT NULL,
    internal_notes text,
    customer_visible_note text,
    follow_up_due_at timestamp with time zone,
    next_session_recommended_at timestamp with time zone,
    scheduled_start_at timestamp with time zone,
    scheduled_end_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT continuity_intake_requests_relationship_type_check CHECK (((relationship_type)::text = ANY ((ARRAY['client'::character varying, 'student'::character varying, 'family'::character varying, 'pet'::character varying, 'patient'::character varying, 'athlete'::character varying])::text[]))),
    CONSTRAINT continuity_intake_requests_status_check CHECK (((status)::text = ANY ((ARRAY['new'::character varying, 'qualified'::character varying, 'scheduled'::character varying, 'active'::character varying, 'progress_review'::character varying, 'continuing'::character varying, 'completed'::character varying, 'paused'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT continuity_intake_requests_workflow_stage_check CHECK (((workflow_stage)::text = ANY ((ARRAY['intake'::character varying, 'qualification'::character varying, 'scheduling'::character varying, 'session'::character varying, 'progress'::character varying, 'retention'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.continuity_intake_requests OWNER TO baseline_fixture_owner;

--
-- Name: continuity_operation_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.continuity_operation_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    response_promise_hours integer DEFAULT 12 NOT NULL,
    intake_label character varying(120) DEFAULT 'Guided intake and continuity planning'::character varying NOT NULL,
    follow_up_window_days integer DEFAULT 14 NOT NULL,
    next_session_window_days integer DEFAULT 14 NOT NULL,
    preferred_contact_channel character varying(30) DEFAULT 'message'::character varying NOT NULL,
    intake_focuses text[] DEFAULT ARRAY['Goals and concerns'::text, 'Recurring cadence'::text, 'Progress checkpoints'::text] NOT NULL,
    trust_artifacts text[] DEFAULT ARRAY['Clear expectations'::text, 'Safety-aware intake'::text, 'Progress-minded follow-up'::text] NOT NULL,
    plan_focuses text[] DEFAULT ARRAY['Session packs'::text, 'Memberships'::text, 'Recurring support'::text] NOT NULL,
    progress_prompts text[] DEFAULT ARRAY['Next-step recommendation'::text, 'Progress reflection'::text, 'Retention follow-up'::text] NOT NULL,
    consent_requirements text[] DEFAULT ARRAY['Intake acknowledgement'::text, 'Communication preferences'::text] NOT NULL,
    guardian_policy text,
    prep_expectations text,
    continuity_pitch text,
    emergency_contact_phone character varying(60),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT continuity_operation_settings_preferred_contact_channel_check CHECK (((preferred_contact_channel)::text = ANY ((ARRAY['message'::character varying, 'email'::character varying, 'call'::character varying, 'text'::character varying, 'meeting'::character varying])::text[])))
);


ALTER TABLE public.continuity_operation_settings OWNER TO baseline_fixture_owner;

--
-- Name: continuity_service_plans; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.continuity_service_plans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    plan_name character varying(180) NOT NULL,
    plan_type character varying(32) DEFAULT 'membership'::character varying NOT NULL,
    target_templates text[] DEFAULT ARRAY['wellness_therapy'::text] NOT NULL,
    description text,
    price_cents integer DEFAULT 0 NOT NULL,
    session_count integer,
    cadence_label character varying(120),
    focus_areas text[] DEFAULT '{}'::text[] NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT continuity_service_plans_plan_type_check CHECK (((plan_type)::text = ANY ((ARRAY['session_pack'::character varying, 'membership'::character varying, 'care_plan'::character varying, 'learning_plan'::character varying, 'wellness_plan'::character varying])::text[]))),
    CONSTRAINT continuity_service_plans_price_cents_check CHECK ((price_cents >= 0))
);


ALTER TABLE public.continuity_service_plans OWNER TO baseline_fixture_owner;

--
-- Name: continuity_trust_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.continuity_trust_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    record_type character varying(60) NOT NULL,
    title character varying(180) NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    issuer character varying(180),
    expires_on date,
    document_url text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT continuity_trust_records_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'expiring'::character varying, 'expired'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.continuity_trust_records OWNER TO baseline_fixture_owner;

--
-- Name: contracts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.contracts (
    id bigint NOT NULL,
    counterparty text NOT NULL,
    contract_type text NOT NULL,
    title text NOT NULL,
    signed_at date,
    expires_at date,
    status text DEFAULT 'draft'::text NOT NULL,
    storage_ref text,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contracts_expiry_not_before_signature CHECK (((expires_at IS NULL) OR (signed_at IS NULL) OR (expires_at >= signed_at))),
    CONSTRAINT contracts_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'expired'::text, 'terminated'::text])))
);


ALTER TABLE public.contracts OWNER TO baseline_fixture_owner;

--
-- Name: contracts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.contracts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.contracts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: contracts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.contracts_id_seq OWNED BY public.contracts.id;


--
-- Name: conversation_archive_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversation_archive_log (
    id bigint NOT NULL,
    conversation_id uuid NOT NULL,
    user_id uuid NOT NULL,
    action character varying(20) NOT NULL,
    reason character varying(255),
    created_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.conversation_archive_log OWNER TO baseline_fixture_owner;

--
-- Name: conversation_archive_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.conversation_archive_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.conversation_archive_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: conversation_archive_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.conversation_archive_log_id_seq OWNED BY public.conversation_archive_log.id;


--
-- Name: conversation_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversation_assignments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    business_id integer,
    assigned_by uuid,
    assignment_type character varying(20) DEFAULT 'auto'::character varying,
    claimed_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    released_at timestamp without time zone,
    duration_seconds integer,
    status character varying(20) DEFAULT 'active'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.conversation_assignments OWNER TO baseline_fixture_owner;

--
-- Name: conversation_metrics; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversation_metrics (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    business_id integer NOT NULL,
    agent_id uuid,
    first_response_time_seconds integer,
    resolution_time_seconds integer,
    total_customer_messages integer DEFAULT 0,
    total_agent_messages integer DEFAULT 0,
    total_message_exchanges integer DEFAULT 0,
    customer_satisfaction_score integer,
    customer_sentiment character varying(20),
    sla_first_response_met boolean,
    sla_resolution_met boolean,
    agent_efficiency_rating numeric(3,2),
    reopened_count integer DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.conversation_metrics OWNER TO baseline_fixture_owner;

--
-- Name: conversation_mutes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversation_mutes (
    user_id uuid NOT NULL,
    conversation_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT conversation_mutes_conversation_key_check CHECK ((conversation_key <> ''::text))
);


ALTER TABLE public.conversation_mutes OWNER TO baseline_fixture_owner;

--
-- Name: conversation_pins; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversation_pins (
    user_id uuid NOT NULL,
    conversation_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT conversation_pins_conversation_key_check CHECK ((conversation_key <> ''::text))
);


ALTER TABLE public.conversation_pins OWNER TO baseline_fixture_owner;

--
-- Name: conversation_retention_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversation_retention_settings (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    retention_days integer DEFAULT 90,
    auto_delete boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);


ALTER TABLE public.conversation_retention_settings OWNER TO baseline_fixture_owner;

--
-- Name: conversation_retention_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.conversation_retention_settings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.conversation_retention_settings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: conversation_retention_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.conversation_retention_settings_id_seq OWNED BY public.conversation_retention_settings.id;


--
-- Name: conversation_stars; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversation_stars (
    user_id uuid NOT NULL,
    conversation_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT conversation_stars_conversation_key_check CHECK ((conversation_key <> ''::text))
);


ALTER TABLE public.conversation_stars OWNER TO baseline_fixture_owner;

--
-- Name: conversation_team_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversation_team_assignments (
    id bigint NOT NULL,
    business_id integer NOT NULL,
    conversation_id uuid NOT NULL,
    membership_id bigint,
    queue_type character varying(30) DEFAULT 'general'::character varying NOT NULL,
    assigned_by_user_id uuid,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    released_at timestamp with time zone,
    CONSTRAINT conversation_team_assignments_queue_type_check CHECK (((queue_type)::text = ANY ((ARRAY['general'::character varying, 'sales'::character varying, 'support'::character varying, 'operations'::character varying])::text[])))
);


ALTER TABLE public.conversation_team_assignments OWNER TO baseline_fixture_owner;

--
-- Name: conversation_team_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.conversation_team_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.conversation_team_assignments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: conversation_team_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.conversation_team_assignments_id_seq OWNED BY public.conversation_team_assignments.id;


--
-- Name: conversation_translate_prefs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversation_translate_prefs (
    user_id uuid NOT NULL,
    conversation_id uuid NOT NULL,
    target_language character varying(10) DEFAULT 'auto'::character varying NOT NULL,
    translate_all boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT conversation_translate_prefs_target_language_check CHECK (((target_language)::text = ANY ((ARRAY['auto'::character varying, 'en'::character varying, 'es'::character varying, 'fr'::character varying, 'ht'::character varying, 'ar'::character varying])::text[])))
);


ALTER TABLE public.conversation_translate_prefs OWNER TO baseline_fixture_owner;

--
-- Name: conversations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    job_id uuid,
    customer_id uuid NOT NULL,
    helper_id uuid NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying,
    last_message_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    business_id integer,
    archived_at timestamp without time zone,
    archived_by uuid,
    support_client_request_id uuid,
    CONSTRAINT conversations_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'archived'::character varying, 'blocked'::character varying])::text[])))
);


ALTER TABLE public.conversations OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN conversations.archived_at; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.conversations.archived_at IS 'Timestamp when conversation was archived; NULL = not archived. Archived conversations are hidden from inbox but can be restored.';


--
-- Name: conversion_funnel; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.conversion_funnel AS
 SELECT (date_trunc('day'::text, cs.created_at))::date AS date,
    count(DISTINCT cs.id) AS intake_forms,
    count(DISTINCT
        CASE
            WHEN (css.scheduled_date IS NOT NULL) THEN cs.id
            ELSE NULL::bigint
        END) AS scheduled_sessions,
    count(DISTINCT
        CASE
            WHEN ((css.status)::text = 'completed'::text) THEN cs.id
            ELSE NULL::bigint
        END) AS completed_sessions,
    round(((100.0 * (count(DISTINCT
        CASE
            WHEN (css.scheduled_date IS NOT NULL) THEN cs.id
            ELSE NULL::bigint
        END))::numeric) / (NULLIF(count(DISTINCT cs.id), 0))::numeric), 1) AS scheduling_rate,
    round(((100.0 * (count(DISTINCT
        CASE
            WHEN ((css.status)::text = 'completed'::text) THEN cs.id
            ELSE NULL::bigint
        END))::numeric) / (NULLIF(count(DISTINCT cs.id), 0))::numeric), 1) AS completion_rate
   FROM (public.consulting_sessions cs
     LEFT JOIN public.consulting_sessions_scheduled css ON ((cs.id = css.session_id)))
  GROUP BY ((date_trunc('day'::text, cs.created_at))::date)
  ORDER BY ((date_trunc('day'::text, cs.created_at))::date) DESC;


ALTER VIEW public.conversion_funnel OWNER TO baseline_fixture_owner;

--
-- Name: conversion_metrics_snapshots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.conversion_metrics_snapshots (
    id bigint NOT NULL,
    snapshot_date date NOT NULL,
    intake_forms integer DEFAULT 0,
    scheduled_sessions integer DEFAULT 0,
    completed_sessions integer DEFAULT 0,
    scheduling_rate numeric(5,2),
    completion_rate numeric(5,2),
    created_at timestamp without time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.conversion_metrics_snapshots OWNER TO baseline_fixture_owner;

--
-- Name: conversion_metrics_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.conversion_metrics_snapshots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.conversion_metrics_snapshots_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: conversion_metrics_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.conversion_metrics_snapshots_id_seq OWNED BY public.conversion_metrics_snapshots.id;


--
-- Name: corporate_assignment_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.corporate_assignment_audit_log (
    id bigint NOT NULL,
    assignment_id bigint,
    action character varying(40) NOT NULL,
    performed_by uuid,
    target_user_id uuid,
    before_state jsonb,
    after_state jsonb,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.corporate_assignment_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: corporate_assignment_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.corporate_assignment_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.corporate_assignment_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: corporate_assignment_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.corporate_assignment_audit_log_id_seq OWNED BY public.corporate_assignment_audit_log.id;


--
-- Name: corporate_assignment_permission_overrides; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.corporate_assignment_permission_overrides (
    id bigint NOT NULL,
    assignment_id bigint NOT NULL,
    permission_id integer NOT NULL,
    effect character varying(10) NOT NULL,
    reason text,
    granted_by_user_id uuid,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT corporate_assignment_permission_overrides_effect_check CHECK (((effect)::text = ANY ((ARRAY['allow'::character varying, 'deny'::character varying])::text[])))
);


ALTER TABLE public.corporate_assignment_permission_overrides OWNER TO baseline_fixture_owner;

--
-- Name: corporate_assignment_permission_overrides_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.corporate_assignment_permission_overrides_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.corporate_assignment_permission_overrides_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: corporate_assignment_permission_overrides_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.corporate_assignment_permission_overrides_id_seq OWNED BY public.corporate_assignment_permission_overrides.id;


--
-- Name: corporate_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.corporate_assignments (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    title_id integer NOT NULL,
    department_id integer NOT NULL,
    country_code character(2),
    region_id integer,
    reports_to_user_id uuid,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    assigned_by_user_id uuid NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.corporate_assignments OWNER TO baseline_fixture_owner;

--
-- Name: corporate_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.corporate_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.corporate_assignments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: corporate_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.corporate_assignments_id_seq OWNED BY public.corporate_assignments.id;


--
-- Name: corporate_department_permissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.corporate_department_permissions (
    department_id integer NOT NULL,
    permission_id integer NOT NULL,
    allow boolean DEFAULT true NOT NULL
);


ALTER TABLE public.corporate_department_permissions OWNER TO baseline_fixture_owner;

--
-- Name: corporate_departments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.corporate_departments (
    id integer NOT NULL,
    code character varying(40) NOT NULL,
    name character varying(120) NOT NULL,
    description text,
    icon character varying(60),
    color character varying(20),
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.corporate_departments OWNER TO baseline_fixture_owner;

--
-- Name: corporate_departments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.corporate_departments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.corporate_departments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: corporate_departments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.corporate_departments_id_seq OWNED BY public.corporate_departments.id;


--
-- Name: corporate_permissions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.corporate_permissions (
    id integer NOT NULL,
    code character varying(100) NOT NULL,
    group_key character varying(40) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.corporate_permissions OWNER TO baseline_fixture_owner;

--
-- Name: corporate_permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.corporate_permissions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.corporate_permissions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: corporate_permissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.corporate_permissions_id_seq OWNED BY public.corporate_permissions.id;


--
-- Name: corporate_titles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.corporate_titles (
    id integer NOT NULL,
    department_id integer NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(180) NOT NULL,
    description text,
    seniority_level integer DEFAULT 4 NOT NULL,
    is_csuite boolean DEFAULT false NOT NULL,
    is_system boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    reports_to_title_id integer,
    CONSTRAINT chk_corp_titles_no_self_report CHECK (((reports_to_title_id IS NULL) OR (reports_to_title_id <> id))),
    CONSTRAINT corporate_titles_seniority_level_check CHECK (((seniority_level >= 1) AND (seniority_level <= 10)))
);


ALTER TABLE public.corporate_titles OWNER TO baseline_fixture_owner;

--
-- Name: corporate_titles_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.corporate_titles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.corporate_titles_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: corporate_titles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.corporate_titles_id_seq OWNED BY public.corporate_titles.id;


--
-- Name: country_access; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.country_access (
    country_code character(2) NOT NULL,
    is_open boolean DEFAULT false NOT NULL,
    reason text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT country_access_code_shape CHECK ((country_code ~ '^[A-Z]{2}$'::text))
);


ALTER TABLE public.country_access OWNER TO baseline_fixture_owner;

--
-- Name: country_access_audit; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.country_access_audit (
    id bigint NOT NULL,
    country_code character(2) NOT NULL,
    action text NOT NULL,
    previous_is_open boolean DEFAULT false NOT NULL,
    reason text NOT NULL,
    actor_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT country_access_audit_action_check CHECK ((action = ANY (ARRAY['open'::text, 'close'::text]))),
    CONSTRAINT country_access_audit_code_shape CHECK ((country_code ~ '^[A-Z]{2}$'::text))
);


ALTER TABLE public.country_access_audit OWNER TO baseline_fixture_owner;

--
-- Name: country_access_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.country_access_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.country_access_audit_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: country_access_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.country_access_audit_id_seq OWNED BY public.country_access_audit.id;


--
-- Name: country_access_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.country_access_rules (
    id integer NOT NULL,
    category character varying(120) NOT NULL,
    country_code character(2) NOT NULL,
    is_visible boolean DEFAULT true,
    is_purchasable boolean DEFAULT true,
    allowed_buyer_types public.logistics_user_role[] DEFAULT '{}'::public.logistics_user_role[],
    requires_approval boolean DEFAULT false,
    risk_tier public.logistics_risk_tier DEFAULT 'low'::public.logistics_risk_tier,
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.country_access_rules OWNER TO baseline_fixture_owner;

--
-- Name: country_access_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.country_access_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.country_access_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: country_access_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.country_access_rules_id_seq OWNED BY public.country_access_rules.id;


--
-- Name: country_packs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.country_packs (
    code character(2) NOT NULL,
    name character varying(80) NOT NULL,
    flag_emoji character varying(8) DEFAULT ''::character varying NOT NULL,
    status character varying(16) DEFAULT 'coming_soon'::character varying NOT NULL,
    sort_order integer DEFAULT 100 NOT NULL,
    default_locale character varying(8) DEFAULT 'en'::character varying NOT NULL,
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    config jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT country_packs_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'coming_soon'::character varying, 'disabled'::character varying])::text[])))
);


ALTER TABLE public.country_packs OWNER TO baseline_fixture_owner;

--
-- Name: creative_approval_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.creative_approval_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    intake_request_id uuid,
    record_type character varying(40) NOT NULL,
    title character varying(180) NOT NULL,
    status character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    due_at timestamp with time zone,
    asset_url text,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT creative_approval_records_record_type_check CHECK (((record_type)::text = ANY ((ARRAY['brief'::character varying, 'proof'::character varying, 'approval'::character varying, 'delivery'::character varying, 'usage_rights'::character varying, 'testimonial'::character varying])::text[]))),
    CONSTRAINT creative_approval_records_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'revisions_requested'::character varying, 'delivered'::character varying, 'archived'::character varying])::text[])))
);


ALTER TABLE public.creative_approval_records OWNER TO baseline_fixture_owner;

--
-- Name: creative_intake_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.creative_intake_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    requester_id uuid,
    linked_quote_id bigint,
    status character varying(32) DEFAULT 'new'::character varying NOT NULL,
    workflow_stage character varying(32) DEFAULT 'intake'::character varying NOT NULL,
    template_slug character varying(60) DEFAULT 'creative_studio'::character varying NOT NULL,
    project_type character varying(180) NOT NULL,
    project_goal text,
    style_direction text,
    deadline_notes character varying(255),
    asset_needs text,
    revision_scope character varying(255),
    package_interest character varying(180),
    budget_notes character varying(255),
    contact_name character varying(160),
    contact_email character varying(255),
    contact_phone character varying(60),
    preferred_contact_channel character varying(30),
    reference_links text[] DEFAULT '{}'::text[] NOT NULL,
    photo_urls text[] DEFAULT '{}'::text[] NOT NULL,
    internal_notes text,
    customer_visible_note text,
    follow_up_due_at timestamp with time zone,
    delivery_target_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT creative_intake_requests_status_check CHECK (((status)::text = ANY ((ARRAY['new'::character varying, 'discovery_scheduled'::character varying, 'proposal_sent'::character varying, 'active'::character varying, 'in_review'::character varying, 'approved'::character varying, 'delivered'::character varying, 'archived'::character varying])::text[]))),
    CONSTRAINT creative_intake_requests_workflow_stage_check CHECK (((workflow_stage)::text = ANY ((ARRAY['intake'::character varying, 'discovery'::character varying, 'proposal'::character varying, 'production'::character varying, 'review'::character varying, 'delivery'::character varying, 'follow_up'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.creative_intake_requests OWNER TO baseline_fixture_owner;

--
-- Name: creative_operation_settings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.creative_operation_settings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    response_promise_hours integer DEFAULT 12 NOT NULL,
    discovery_call_label character varying(120) DEFAULT 'Creative discovery intake'::character varying NOT NULL,
    delivery_window_days integer DEFAULT 14 NOT NULL,
    approval_turnaround_hours integer DEFAULT 48 NOT NULL,
    revision_policy text,
    approval_policy text,
    follow_up_prompt text,
    testimonial_prompt text,
    gallery_focus_tags text[] DEFAULT ARRAY['Brand work'::text, 'Sessions'::text, 'Before/after'::text] NOT NULL,
    deliverable_types text[] DEFAULT ARRAY['Concepts'::text, 'Final assets'::text, 'Retouched images'::text] NOT NULL,
    trust_artifacts text[] DEFAULT ARRAY['Clear revision policy'::text, 'Approval checkpoints'::text, 'Commercial-use clarity'::text] NOT NULL,
    preferred_contact_channel character varying(30) DEFAULT 'email'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT creative_operation_settings_preferred_contact_channel_check CHECK (((preferred_contact_channel)::text = ANY ((ARRAY['email'::character varying, 'call'::character varying, 'meeting'::character varying, 'message'::character varying])::text[])))
);


ALTER TABLE public.creative_operation_settings OWNER TO baseline_fixture_owner;

--
-- Name: creative_project_packages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.creative_project_packages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    package_name character varying(180) NOT NULL,
    package_type character varying(30) DEFAULT 'project'::character varying NOT NULL,
    target_templates text[] DEFAULT ARRAY['creative_studio'::text] NOT NULL,
    description text,
    price_cents integer DEFAULT 0 NOT NULL,
    revision_rounds integer,
    deliverables text[] DEFAULT '{}'::text[] NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT creative_project_packages_package_type_check CHECK (((package_type)::text = ANY ((ARRAY['session'::character varying, 'project'::character varying, 'campaign'::character varying, 'retainer'::character varying])::text[]))),
    CONSTRAINT creative_project_packages_price_cents_check CHECK ((price_cents >= 0))
);


ALTER TABLE public.creative_project_packages OWNER TO baseline_fixture_owner;

--
-- Name: credit_access_review_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_access_review_items (
    id bigint NOT NULL,
    review_id bigint NOT NULL,
    subject_type character varying(30) NOT NULL,
    subject_ref character varying(80) NOT NULL,
    user_id uuid NOT NULL,
    snapshot jsonb NOT NULL,
    decision character varying(10),
    note character varying(1000),
    decided_by uuid,
    decided_at timestamp with time zone,
    applied_at timestamp with time zone,
    CONSTRAINT credit_access_review_decision_evidence CHECK (((decision IS NULL) OR ((decided_by IS NOT NULL) AND (decided_at IS NOT NULL)))),
    CONSTRAINT credit_access_review_items_decision_check CHECK (((decision IS NULL) OR ((decision)::text = ANY ((ARRAY['keep'::character varying, 'revoke'::character varying])::text[])))),
    CONSTRAINT credit_access_review_items_subject_type_check CHECK (((subject_type)::text = ANY ((ARRAY['admin_role'::character varying, 'permission_grant'::character varying, 'api_key'::character varying])::text[]))),
    CONSTRAINT credit_access_review_not_self CHECK (((decided_by IS NULL) OR (decided_by <> user_id))),
    CONSTRAINT credit_access_review_revoke_note CHECK ((((decision)::text IS DISTINCT FROM 'revoke'::text) OR (NULLIF(btrim((note)::text), ''::text) IS NOT NULL)))
);


ALTER TABLE public.credit_access_review_items OWNER TO baseline_fixture_owner;

--
-- Name: credit_access_review_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_access_review_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_access_review_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_access_review_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_access_review_items_id_seq OWNED BY public.credit_access_review_items.id;


--
-- Name: credit_access_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_access_reviews (
    id bigint NOT NULL,
    period_label character varying(20) NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    due_at timestamp with time zone NOT NULL,
    item_count integer DEFAULT 0 NOT NULL,
    overdue_flagged_at timestamp with time zone,
    completed_requested_by uuid,
    completed_approved_by uuid,
    completed_at timestamp with time zone,
    summary jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_access_review_completion CHECK ((((status)::text <> 'completed'::text) OR ((completed_at IS NOT NULL) AND (completed_requested_by IS NOT NULL) AND (completed_approved_by IS NOT NULL) AND (completed_requested_by <> completed_approved_by)))),
    CONSTRAINT credit_access_reviews_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'completed'::character varying])::text[])))
);


ALTER TABLE public.credit_access_reviews OWNER TO baseline_fixture_owner;

--
-- Name: credit_access_reviews_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_access_reviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_access_reviews_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_access_reviews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_access_reviews_id_seq OWNED BY public.credit_access_reviews.id;


--
-- Name: credit_adjustments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_adjustments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    amount_cents integer NOT NULL,
    currency_code text DEFAULT 'USD'::text NOT NULL,
    reason text NOT NULL,
    proposed_by uuid NOT NULL,
    approved_by uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    idempotency_key text NOT NULL,
    before_balance_cents bigint,
    after_balance_cents bigint,
    proposed_at timestamp with time zone DEFAULT now() NOT NULL,
    approved_at timestamp with time zone,
    applied_at timestamp with time zone,
    decided_at timestamp with time zone,
    reject_reason text,
    ledger_transaction_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    dispute_id uuid,
    reconciliation_exception_id uuid,
    CONSTRAINT credit_adjustments_amount_cents_check CHECK ((amount_cents <> 0)),
    CONSTRAINT credit_adjustments_reason_check CHECK ((char_length(reason) <= 2000)),
    CONSTRAINT credit_adjustments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'applied'::text, 'rejected'::text, 'cancelled'::text])))
);


ALTER TABLE public.credit_adjustments OWNER TO baseline_fixture_owner;

--
-- Name: credit_audit_anchors; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_audit_anchors (
    id bigint NOT NULL,
    anchor_date date NOT NULL,
    payload jsonb NOT NULL,
    payload_sha256 character(64) NOT NULL,
    previous_anchor_sha256 character(64),
    email_status character varying(20) DEFAULT 'skipped'::character varying NOT NULL,
    email_provider_id character varying(160),
    r2_status character varying(20) DEFAULT 'skipped'::character varying NOT NULL,
    r2_key character varying(300),
    errors jsonb,
    last_verified_at timestamp with time zone,
    last_verification jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_audit_anchors_email_status_check CHECK (((email_status)::text = ANY ((ARRAY['sent'::character varying, 'failed'::character varying, 'skipped'::character varying])::text[]))),
    CONSTRAINT credit_audit_anchors_r2_status_check CHECK (((r2_status)::text = ANY ((ARRAY['stored'::character varying, 'failed'::character varying, 'skipped'::character varying])::text[])))
);


ALTER TABLE public.credit_audit_anchors OWNER TO baseline_fixture_owner;

--
-- Name: credit_audit_anchors_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_audit_anchors_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_audit_anchors_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_audit_anchors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_audit_anchors_id_seq OWNED BY public.credit_audit_anchors.id;


--
-- Name: credit_bank_payout_batches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_bank_payout_batches (
    id bigint NOT NULL,
    country_code character(2) NOT NULL,
    currency_code character(3) NOT NULL,
    instruction_count integer NOT NULL,
    total_minor bigint NOT NULL,
    file_sha256 character(64) NOT NULL,
    exported_by uuid NOT NULL,
    exported_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_bank_payout_batches_instruction_count_check CHECK ((instruction_count >= 0)),
    CONSTRAINT credit_bank_payout_batches_total_minor_check CHECK ((total_minor >= 0))
);


ALTER TABLE public.credit_bank_payout_batches OWNER TO baseline_fixture_owner;

--
-- Name: credit_bank_payout_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_bank_payout_batches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_bank_payout_batches_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_bank_payout_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_bank_payout_batches_id_seq OWNED BY public.credit_bank_payout_batches.id;


--
-- Name: credit_bank_payout_instructions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_bank_payout_instructions (
    id bigint NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    purpose character varying(30) NOT NULL,
    cashout_id bigint,
    destination_id bigint NOT NULL,
    user_id uuid NOT NULL,
    country_code character(2) NOT NULL,
    currency_code character(3) NOT NULL,
    amount_minor bigint NOT NULL,
    payment_reference character varying(60) NOT NULL,
    status character varying(20) DEFAULT 'pending_export'::character varying NOT NULL,
    batch_id bigint,
    bank_reference character varying(120),
    failure_code character varying(80),
    first_confirmed_by uuid,
    first_confirmed_at timestamp with time zone,
    first_confirmed_outcome character varying(20),
    second_confirmed_by uuid,
    second_confirmed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_bank_payout_instructions_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_bank_payout_instructions_first_confirmed_outcome_check CHECK (((first_confirmed_outcome)::text = ANY ((ARRAY['paid'::character varying, 'returned'::character varying])::text[]))),
    CONSTRAINT credit_bank_payout_instructions_purpose_check CHECK (((purpose)::text = ANY ((ARRAY['cashout'::character varying, 'micro_deposit'::character varying, 'verification_code'::character varying, 'redemption'::character varying, 'cashout_reissue'::character varying])::text[]))),
    CONSTRAINT credit_bank_payout_instructions_status_check CHECK (((status)::text = ANY ((ARRAY['pending_export'::character varying, 'exported'::character varying, 'paid'::character varying, 'returned'::character varying, 'canceled'::character varying])::text[]))),
    CONSTRAINT credit_bank_payout_purpose_link CHECK ((((purpose)::text <> ALL ((ARRAY['cashout'::character varying, 'cashout_reissue'::character varying])::text[])) OR (cashout_id IS NOT NULL))),
    CONSTRAINT credit_bank_payout_two_person CHECK ((((status)::text <> ALL ((ARRAY['paid'::character varying, 'returned'::character varying])::text[])) OR ((first_confirmed_by IS NOT NULL) AND (second_confirmed_by IS NOT NULL) AND (first_confirmed_by <> second_confirmed_by))))
);


ALTER TABLE public.credit_bank_payout_instructions OWNER TO baseline_fixture_owner;

--
-- Name: credit_bank_payout_instructions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_bank_payout_instructions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_bank_payout_instructions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_bank_payout_instructions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_bank_payout_instructions_id_seq OWNED BY public.credit_bank_payout_instructions.id;


--
-- Name: credit_bank_reference_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_bank_reference_private (
    instruction_id bigint NOT NULL,
    bank_reference_encrypted text NOT NULL
);


ALTER TABLE public.credit_bank_reference_private OWNER TO baseline_fixture_owner;

--
-- Name: credit_bonus_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_bonus_accounts (
    user_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    negative_offset_minor bigint DEFAULT 0 NOT NULL,
    last_activity_at timestamp with time zone DEFAULT now() NOT NULL,
    expiry_warned_days integer[] DEFAULT ARRAY[]::integer[] NOT NULL,
    legal_freeze_at timestamp with time zone,
    closure_grace_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_bonus_accounts_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_bonus_accounts_negative_offset_minor_check CHECK ((negative_offset_minor >= 0))
);


ALTER TABLE public.credit_bonus_accounts OWNER TO baseline_fixture_owner;

--
-- Name: credit_bonus_earn_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_bonus_earn_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    vertical character varying(24),
    merchant_business_id bigint,
    reference_type character varying(80),
    reference_id character varying(160),
    eligible_base_minor bigint DEFAULT 0 NOT NULL,
    commission_minor bigint DEFAULT 0 NOT NULL,
    platform_bonus_minor bigint DEFAULT 0 NOT NULL,
    merchant_bonus_minor bigint DEFAULT 0 NOT NULL,
    outcome character varying(16) NOT NULL,
    reason character varying(48),
    idempotency_key character varying(200) NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_bonus_earn_events_commission_minor_check CHECK ((commission_minor >= 0)),
    CONSTRAINT credit_bonus_earn_events_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_bonus_earn_events_eligible_base_minor_check CHECK ((eligible_base_minor >= 0)),
    CONSTRAINT credit_bonus_earn_events_merchant_bonus_minor_check CHECK ((merchant_bonus_minor >= 0)),
    CONSTRAINT credit_bonus_earn_events_outcome_check CHECK (((outcome)::text = ANY ((ARRAY['earned'::character varying, 'zero'::character varying])::text[]))),
    CONSTRAINT credit_bonus_earn_events_platform_bonus_minor_check CHECK ((platform_bonus_minor >= 0))
);


ALTER TABLE public.credit_bonus_earn_events OWNER TO baseline_fixture_owner;

--
-- Name: credit_bonus_ledger; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_bonus_ledger (
    id bigint NOT NULL,
    account_name character varying(48) NOT NULL,
    entry_side character varying(8) NOT NULL,
    amount_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    user_id uuid,
    lot_id uuid,
    reason_code character varying(64) NOT NULL,
    reference_type character varying(80),
    reference_id character varying(160),
    idempotency_key character varying(220) NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_bonus_ledger_account_name_check CHECK (((account_name)::text = ANY ((ARRAY['bonus_pending'::character varying, 'bonus_liability'::character varying, 'bonus_expense_platform'::character varying, 'bonus_expense_merchant'::character varying, 'bonus_breakage'::character varying, 'bonus_clawback_offset'::character varying])::text[]))),
    CONSTRAINT credit_bonus_ledger_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_bonus_ledger_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_bonus_ledger_entry_side_check CHECK (((entry_side)::text = ANY ((ARRAY['debit'::character varying, 'credit'::character varying])::text[])))
);


ALTER TABLE public.credit_bonus_ledger OWNER TO baseline_fixture_owner;

--
-- Name: credit_bonus_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_bonus_ledger_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_bonus_ledger_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_bonus_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_bonus_ledger_id_seq OWNED BY public.credit_bonus_ledger.id;


--
-- Name: credit_bonus_lots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_bonus_lots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    source character varying(32) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    amount_minor bigint NOT NULL,
    remaining_minor bigint NOT NULL,
    eligible_base_minor bigint DEFAULT 0 NOT NULL,
    commission_minor bigint DEFAULT 0 NOT NULL,
    rate_bps integer DEFAULT 0 NOT NULL,
    vertical character varying(24),
    merchant_business_id bigint,
    reference_type character varying(80),
    reference_id character varying(160),
    idempotency_key character varying(200) NOT NULL,
    vest_at timestamp with time zone DEFAULT now() NOT NULL,
    vested_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_bonus_lots_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_bonus_lots_check CHECK ((remaining_minor <= amount_minor)),
    CONSTRAINT credit_bonus_lots_commission_minor_check CHECK ((commission_minor >= 0)),
    CONSTRAINT credit_bonus_lots_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_bonus_lots_eligible_base_minor_check CHECK ((eligible_base_minor >= 0)),
    CONSTRAINT credit_bonus_lots_rate_bps_check CHECK ((rate_bps >= 0)),
    CONSTRAINT credit_bonus_lots_remaining_minor_check CHECK ((remaining_minor >= 0)),
    CONSTRAINT credit_bonus_lots_source_check CHECK (((source)::text = ANY ((ARRAY['cashback'::character varying, 'merchant_boost'::character varying, 'payout_boost'::character varying, 'restore'::character varying])::text[]))),
    CONSTRAINT credit_bonus_lots_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'vested'::character varying, 'cancelled'::character varying, 'expired'::character varying, 'forfeited'::character varying])::text[])))
);


ALTER TABLE public.credit_bonus_lots OWNER TO baseline_fixture_owner;

--
-- Name: credit_bonus_restore_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_bonus_restore_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    reference_type character varying(80) NOT NULL,
    reference_id character varying(160) NOT NULL,
    target_restored_minor bigint DEFAULT 0 NOT NULL,
    restored_minor bigint DEFAULT 0 NOT NULL,
    cumulative_restored_minor bigint DEFAULT 0 NOT NULL,
    reason character varying(48),
    idempotency_key character varying(200) NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_bonus_restore_events_cumulative_restored_minor_check CHECK ((cumulative_restored_minor >= 0)),
    CONSTRAINT credit_bonus_restore_events_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_bonus_restore_events_restored_minor_check CHECK ((restored_minor >= 0)),
    CONSTRAINT credit_bonus_restore_events_target_restored_minor_check CHECK ((target_restored_minor >= 0))
);


ALTER TABLE public.credit_bonus_restore_events OWNER TO baseline_fixture_owner;

--
-- Name: credit_bonus_spend_allocations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_bonus_spend_allocations (
    id bigint NOT NULL,
    lot_id uuid NOT NULL,
    user_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    amount_minor bigint NOT NULL,
    restored_minor bigint DEFAULT 0 NOT NULL,
    reference_type character varying(80) NOT NULL,
    reference_id character varying(160) NOT NULL,
    spend_idempotency_key character varying(200) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_bonus_spend_allocations_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_bonus_spend_allocations_check CHECK ((restored_minor <= amount_minor)),
    CONSTRAINT credit_bonus_spend_allocations_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_bonus_spend_allocations_restored_minor_check CHECK ((restored_minor >= 0))
);


ALTER TABLE public.credit_bonus_spend_allocations OWNER TO baseline_fixture_owner;

--
-- Name: credit_bonus_spend_allocations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_bonus_spend_allocations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_bonus_spend_allocations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_bonus_spend_allocations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_bonus_spend_allocations_id_seq OWNED BY public.credit_bonus_spend_allocations.id;


--
-- Name: credit_business_holidays; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_business_holidays (
    country_code character(2) NOT NULL,
    holiday_date date NOT NULL,
    name character varying(120) NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_business_holidays_country_code_check CHECK ((country_code ~ '^[A-Z]{2}$'::text))
);


ALTER TABLE public.credit_business_holidays OWNER TO baseline_fixture_owner;

--
-- Name: credit_card_shipping_address_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_card_shipping_address_private (
    card_id uuid NOT NULL,
    shipping_address_encrypted text NOT NULL
);


ALTER TABLE public.credit_card_shipping_address_private OWNER TO baseline_fixture_owner;

--
-- Name: credit_cashback_config; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_cashback_config (
    key character varying(80) NOT NULL,
    value jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.credit_cashback_config OWNER TO baseline_fixture_owner;

--
-- Name: credit_cashout_disputes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_cashout_disputes (
    id bigint NOT NULL,
    cashout_id bigint NOT NULL,
    user_id uuid NOT NULL,
    description text NOT NULL,
    status character varying(30) DEFAULT 'open'::character varying NOT NULL,
    notified_at timestamp with time zone DEFAULT now() NOT NULL,
    business_calendar character(2) DEFAULT 'US'::bpchar NOT NULL,
    acknowledge_due_at timestamp with time zone NOT NULL,
    resolution_due_at timestamp with time zone NOT NULL,
    final_deadline_flagged_at timestamp with time zone,
    resolution text,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    reissue_instruction_id bigint,
    results_notice_sent_at timestamp with time zone,
    results_notice_result jsonb,
    idempotency_key character varying(160) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_cashout_dispute_reissue_link CHECK ((((status)::text <> 'resolved_reissued'::text) OR (reissue_instruction_id IS NOT NULL))),
    CONSTRAINT credit_cashout_dispute_resolution_evidence CHECK ((((status)::text = ANY ((ARRAY['open'::character varying, 'investigating'::character varying])::text[])) OR ((resolved_by IS NOT NULL) AND (resolved_at IS NOT NULL) AND (NULLIF(btrim(resolution), ''::text) IS NOT NULL)))),
    CONSTRAINT credit_cashout_disputes_description_check CHECK (((length(btrim(description)) >= 1) AND (length(btrim(description)) <= 4000))),
    CONSTRAINT credit_cashout_disputes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'investigating'::character varying, 'resolved_paid_confirmed'::character varying, 'resolved_reissued'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.credit_cashout_disputes OWNER TO baseline_fixture_owner;

--
-- Name: credit_cashout_disputes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_cashout_disputes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_cashout_disputes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_cashout_disputes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_cashout_disputes_id_seq OWNED BY public.credit_cashout_disputes.id;


--
-- Name: credit_cashout_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_cashout_requests (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    credit_partner_id bigint NOT NULL,
    country_code character(2) NOT NULL,
    partner_name character varying(40) NOT NULL,
    amount_minor bigint NOT NULL,
    currency character(3) NOT NULL,
    destination_ref character varying(160) NOT NULL,
    status character varying(20) DEFAULT 'requested'::character varying NOT NULL,
    available_at timestamp with time zone NOT NULL,
    partner_reference character varying(160),
    failure_code character varying(80),
    journal_transaction_id uuid,
    idempotency_key character varying(160) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    legacy_journal_transaction_ref bigint,
    reservation_id uuid,
    partner_idempotency_key character varying(200) NOT NULL,
    lease_token uuid,
    lease_expires_at timestamp with time zone,
    submit_attempts integer DEFAULT 0 NOT NULL,
    submitted_at timestamp with time zone,
    request_fingerprint character(64),
    destination_id bigint,
    kyc_tier smallint,
    review_reason character varying(80),
    released_at timestamp with time zone,
    CONSTRAINT credit_cashout_requests_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_cashout_requests_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'held_for_review'::character varying, 'submitting'::character varying, 'submitted'::character varying, 'paid'::character varying, 'failed'::character varying, 'canceled'::character varying, 'rejected'::character varying])::text[]))),
    CONSTRAINT credit_cashout_submitting_has_lease CHECK ((((status)::text <> 'submitting'::text) OR ((lease_token IS NOT NULL) AND (lease_expires_at IS NOT NULL))))
);


ALTER TABLE public.credit_cashout_requests OWNER TO baseline_fixture_owner;

--
-- Name: credit_cashout_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_cashout_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_cashout_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_cashout_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_cashout_requests_id_seq OWNED BY public.credit_cashout_requests.id;


--
-- Name: credit_diaspora_topups; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_diaspora_topups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sender_user_id uuid NOT NULL,
    recipient_user_id uuid NOT NULL,
    amount_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    purpose character varying(24) DEFAULT 'family'::character varying NOT NULL,
    status character varying(20) DEFAULT 'completed'::character varying NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_diaspora_topups_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_diaspora_topups_purpose_check CHECK (((purpose)::text = ANY ((ARRAY['family'::character varying, 'merchant'::character varying, 'helper'::character varying])::text[]))),
    CONSTRAINT credit_diaspora_topups_status_check CHECK (((status)::text = ANY ((ARRAY['completed'::character varying, 'failed'::character varying, 'reversed'::character varying])::text[])))
);


ALTER TABLE public.credit_diaspora_topups OWNER TO baseline_fixture_owner;

--
-- Name: credit_disclosure_acceptances; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_disclosure_acceptances (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    disclosure_kind character varying(40) NOT NULL,
    language character varying(5) NOT NULL,
    disclosure_version_id bigint,
    content_sha256 character(64) NOT NULL,
    context character varying(40) DEFAULT 'pre_acquisition'::character varying NOT NULL,
    request_ip character varying(64),
    user_agent character varying(300),
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_disclosure_acceptances_context_check CHECK (((context)::text = ANY ((ARRAY['pre_acquisition'::character varying, 'wage_consent'::character varying, 'update'::character varying, 'cashout'::character varying])::text[])))
);


ALTER TABLE public.credit_disclosure_acceptances OWNER TO baseline_fixture_owner;

--
-- Name: credit_disclosure_acceptances_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_disclosure_acceptances_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_disclosure_acceptances_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_disclosure_acceptances_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_disclosure_acceptances_id_seq OWNED BY public.credit_disclosure_acceptances.id;


--
-- Name: credit_disclosure_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_disclosure_versions (
    id bigint NOT NULL,
    disclosure_kind character varying(40) NOT NULL,
    language character varying(5) NOT NULL,
    version integer NOT NULL,
    title character varying(200) NOT NULL,
    body text NOT NULL,
    status character varying(20) DEFAULT 'published'::character varying NOT NULL,
    approved_reference character varying(160) NOT NULL,
    requested_by uuid NOT NULL,
    published_by uuid NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone,
    CONSTRAINT credit_disclosure_two_person CHECK ((requested_by <> published_by)),
    CONSTRAINT credit_disclosure_versions_body_check CHECK (((length(body) >= 1) AND (length(body) <= 20000))),
    CONSTRAINT credit_disclosure_versions_disclosure_kind_check CHECK (((disclosure_kind)::text = ANY ((ARRAY['short_form'::character varying, 'long_form'::character varying, 'fee_schedule'::character varying, 'not_insured'::character varying, 'safeguarding'::character varying, 'wage_payment_terms'::character varying, 'error_resolution'::character varying])::text[]))),
    CONSTRAINT credit_disclosure_versions_language_check CHECK (((language)::text = ANY ((ARRAY['en'::character varying, 'es'::character varying, 'fr'::character varying, 'ht'::character varying, 'ar'::character varying])::text[]))),
    CONSTRAINT credit_disclosure_versions_status_check CHECK (((status)::text = ANY ((ARRAY['published'::character varying, 'retired'::character varying])::text[]))),
    CONSTRAINT credit_disclosure_versions_version_check CHECK ((version > 0))
);


ALTER TABLE public.credit_disclosure_versions OWNER TO baseline_fixture_owner;

--
-- Name: credit_disclosure_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_disclosure_versions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_disclosure_versions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_disclosure_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_disclosure_versions_id_seq OWNED BY public.credit_disclosure_versions.id;


--
-- Name: credit_dormancy_cases; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_dormancy_cases (
    id bigint NOT NULL,
    account_id bigint NOT NULL,
    holder_user_id uuid,
    account_type character varying(32) NOT NULL,
    partner_id bigint,
    country_code character(2) NOT NULL,
    currency_code character(3) NOT NULL,
    balance_minor bigint NOT NULL,
    last_activity_at timestamp with time zone,
    source character varying(20) DEFAULT 'dormancy'::character varying NOT NULL,
    status character varying(20) DEFAULT 'notified'::character varying NOT NULL,
    notice_sent_at timestamp with time zone,
    notice_result jsonb,
    deadline_at timestamp with time zone,
    escheated_minor bigint,
    escheat_transaction_id uuid,
    escheated_at timestamp with time zone,
    reclaim_transaction_id uuid,
    reclaimed_at timestamp with time zone,
    remittance_id bigint,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_dormancy_cases_account_type_check CHECK (((account_type)::text = ANY ((ARRAY['customer_wallet'::character varying, 'partner_payable'::character varying])::text[]))),
    CONSTRAINT credit_dormancy_cases_balance_minor_check CHECK ((balance_minor >= 0)),
    CONSTRAINT credit_dormancy_cases_escheated_minor_check CHECK (((escheated_minor IS NULL) OR (escheated_minor > 0))),
    CONSTRAINT credit_dormancy_cases_source_check CHECK (((source)::text = ANY ((ARRAY['dormancy'::character varying, 'erasure'::character varying, 'wind_down'::character varying])::text[]))),
    CONSTRAINT credit_dormancy_cases_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'notified'::character varying, 'reactivated'::character varying, 'escheat_due'::character varying, 'escheated'::character varying, 'reclaimed'::character varying, 'remitted'::character varying, 'closed_zero'::character varying])::text[]))),
    CONSTRAINT credit_dormancy_escheat_evidence CHECK ((((status)::text <> ALL ((ARRAY['escheated'::character varying, 'reclaimed'::character varying, 'remitted'::character varying])::text[])) OR ((escheat_transaction_id IS NOT NULL) AND (escheated_minor IS NOT NULL) AND (escheated_at IS NOT NULL)))),
    CONSTRAINT credit_dormancy_reclaim_evidence CHECK ((((status)::text <> 'reclaimed'::text) OR (reclaim_transaction_id IS NOT NULL))),
    CONSTRAINT credit_dormancy_remit_evidence CHECK ((((status)::text <> 'remitted'::text) OR (remittance_id IS NOT NULL)))
);


ALTER TABLE public.credit_dormancy_cases OWNER TO baseline_fixture_owner;

--
-- Name: credit_dormancy_cases_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_dormancy_cases_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_dormancy_cases_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_dormancy_cases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_dormancy_cases_id_seq OWNED BY public.credit_dormancy_cases.id;


--
-- Name: credit_dormancy_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_dormancy_policies (
    country_code character(2) NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    dormant_after_days integer NOT NULL,
    notice_period_days integer NOT NULL,
    authority_name character varying(200) NOT NULL,
    legal_reference character varying(300) NOT NULL,
    requested_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_dormancy_policies_country_code_check CHECK ((country_code ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT credit_dormancy_policies_dormant_after_days_check CHECK (((dormant_after_days >= 180) AND (dormant_after_days <= 7300))),
    CONSTRAINT credit_dormancy_policies_notice_period_days_check CHECK (((notice_period_days >= 30) AND (notice_period_days <= 730))),
    CONSTRAINT credit_dormancy_policy_two_person CHECK ((requested_by <> approved_by))
);


ALTER TABLE public.credit_dormancy_policies OWNER TO baseline_fixture_owner;

--
-- Name: credit_dual_posting_backfill; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_dual_posting_backfill (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    ledger_entry_id text NOT NULL,
    restaurant_id text NOT NULL,
    customer_id text,
    currency_code text NOT NULL,
    amount_cents bigint NOT NULL,
    entry_type text NOT NULL,
    reference_type text NOT NULL,
    reference_id text,
    actor_type text DEFAULT 'system'::text NOT NULL,
    actor_user_id uuid,
    created_by_user_id uuid,
    correlation_id text,
    request_ip text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    CONSTRAINT credit_dual_posting_backfill_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT credit_dual_posting_backfill_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processed'::text, 'failed'::text])))
);


ALTER TABLE public.credit_dual_posting_backfill OWNER TO baseline_fixture_owner;

--
-- Name: credit_escheat_remittances; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_escheat_remittances (
    id bigint NOT NULL,
    country_code character(2) NOT NULL,
    currency_code character(3) NOT NULL,
    authority_name character varying(200) NOT NULL,
    authority_reference character varying(160) NOT NULL,
    total_minor bigint NOT NULL,
    case_count integer NOT NULL,
    transaction_id uuid NOT NULL,
    requested_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_escheat_remittance_two_person CHECK ((requested_by <> approved_by)),
    CONSTRAINT credit_escheat_remittances_case_count_check CHECK ((case_count > 0)),
    CONSTRAINT credit_escheat_remittances_total_minor_check CHECK ((total_minor > 0))
);


ALTER TABLE public.credit_escheat_remittances OWNER TO baseline_fixture_owner;

--
-- Name: credit_escheat_remittances_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_escheat_remittances_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_escheat_remittances_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_escheat_remittances_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_escheat_remittances_id_seq OWNED BY public.credit_escheat_remittances.id;


--
-- Name: credit_fx_reference_rates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_fx_reference_rates (
    id bigint NOT NULL,
    source character varying(20) NOT NULL,
    base_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    quote_currency character(3) NOT NULL,
    units_per_base numeric(20,8) NOT NULL,
    rate_date date NOT NULL,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    source_url text,
    evidence_sha256 character(64),
    entered_by uuid,
    approved_by uuid,
    note text,
    CONSTRAINT credit_fx_reference_manual_two_person CHECK ((((source)::text <> 'manual'::text) OR ((entered_by IS NOT NULL) AND (approved_by IS NOT NULL) AND (entered_by <> approved_by)))),
    CONSTRAINT credit_fx_reference_rates_base_currency_check CHECK ((base_currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_fx_reference_rates_quote_currency_check CHECK ((quote_currency ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_fx_reference_rates_source_check CHECK (((source)::text = ANY ((ARRAY['brh'::character varying, 'manual'::character varying])::text[]))),
    CONSTRAINT credit_fx_reference_rates_units_per_base_check CHECK ((units_per_base > (0)::numeric))
);


ALTER TABLE public.credit_fx_reference_rates OWNER TO baseline_fixture_owner;

--
-- Name: credit_fx_reference_rates_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_fx_reference_rates_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_fx_reference_rates_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_fx_reference_rates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_fx_reference_rates_id_seq OWNED BY public.credit_fx_reference_rates.id;


--
-- Name: credit_guest_spend_tracking; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_guest_spend_tracking (
    id bigint NOT NULL,
    session_fingerprint text NOT NULL,
    spend_date date DEFAULT CURRENT_DATE NOT NULL,
    daily_spent_cents bigint DEFAULT 0 NOT NULL,
    lifetime_spent_cents bigint DEFAULT 0 NOT NULL,
    last_spend_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_guest_spend_tracking_daily_spent_cents_check CHECK ((daily_spent_cents >= 0)),
    CONSTRAINT credit_guest_spend_tracking_lifetime_spent_cents_check CHECK ((lifetime_spent_cents >= 0))
);


ALTER TABLE public.credit_guest_spend_tracking OWNER TO baseline_fixture_owner;

--
-- Name: credit_guest_spend_tracking_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_guest_spend_tracking_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_guest_spend_tracking_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_guest_spend_tracking_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_guest_spend_tracking_id_seq OWNED BY public.credit_guest_spend_tracking.id;


--
-- Name: credit_kyc_requirements; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_kyc_requirements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    trigger character varying(40) NOT NULL,
    source_id text,
    required_tier smallint DEFAULT 2 NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    satisfied_at timestamp with time zone,
    satisfied_by_verification uuid,
    waived_by uuid,
    waive_approved_by uuid,
    waive_reason text,
    notified_at timestamp with time zone,
    CONSTRAINT credit_kyc_requirements_required_tier_check CHECK (((required_tier >= 1) AND (required_tier <= 3))),
    CONSTRAINT credit_kyc_requirements_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'satisfied'::character varying, 'waived'::character varying])::text[]))),
    CONSTRAINT credit_kyc_requirements_trigger_check CHECK (((trigger)::text = ANY ((ARRAY['identity_expiry'::character varying, 'periodic_review'::character varying, 'new_payout_destination'::character varying, 'legal_name_change'::character varying, 'aml_case'::character varying, 'manual'::character varying])::text[]))),
    CONSTRAINT credit_kyc_waive_two_person CHECK ((((status)::text <> 'waived'::text) OR ((waived_by IS NOT NULL) AND (waive_approved_by IS NOT NULL) AND (waived_by <> waive_approved_by) AND (waive_reason IS NOT NULL))))
);


ALTER TABLE public.credit_kyc_requirements OWNER TO baseline_fixture_owner;

--
-- Name: credit_limit_reference_rates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_limit_reference_rates (
    currency_code character(3) NOT NULL,
    units_per_usd numeric(24,8) NOT NULL,
    source character varying(120) NOT NULL,
    as_of date NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_limit_reference_rates_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_limit_reference_rates_units_per_usd_check CHECK ((units_per_usd > (0)::numeric))
);


ALTER TABLE public.credit_limit_reference_rates OWNER TO baseline_fixture_owner;

--
-- Name: credit_limit_rule_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_limit_rule_history (
    id bigint NOT NULL,
    rule_id bigint NOT NULL,
    scope character varying(10) NOT NULL,
    scope_code character varying(3) NOT NULL,
    kyc_tier smallint,
    limit_key character varying(60) NOT NULL,
    before_state jsonb,
    after_state jsonb NOT NULL,
    changed_by uuid,
    approved_by uuid,
    pending_action_id uuid,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.credit_limit_rule_history OWNER TO baseline_fixture_owner;

--
-- Name: credit_limit_rule_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_limit_rule_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_limit_rule_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_limit_rule_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_limit_rule_history_id_seq OWNED BY public.credit_limit_rule_history.id;


--
-- Name: credit_limit_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_limit_rules (
    id bigint NOT NULL,
    scope character varying(10) NOT NULL,
    scope_code character varying(3) DEFAULT '*'::character varying NOT NULL,
    kyc_tier smallint,
    limit_key character varying(60) NOT NULL,
    amount_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    active boolean DEFAULT true NOT NULL,
    note text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_limit_rules_amount_minor_check CHECK ((amount_minor >= 0)),
    CONSTRAINT credit_limit_rules_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_limit_rules_kyc_tier_check CHECK (((kyc_tier IS NULL) OR ((kyc_tier >= 0) AND (kyc_tier <= 3)))),
    CONSTRAINT credit_limit_rules_limit_key_check CHECK (((limit_key)::text ~ '^[a-z0-9_]+$'::text)),
    CONSTRAINT credit_limit_rules_scope_check CHECK (((scope)::text = ANY ((ARRAY['default'::character varying, 'currency'::character varying, 'country'::character varying])::text[]))),
    CONSTRAINT credit_limit_rules_scope_code CHECK (((((scope)::text = 'default'::text) AND ((scope_code)::text = '*'::text)) OR (((scope)::text = 'currency'::text) AND ((scope_code)::text ~ '^[A-Z]{3}$'::text)) OR (((scope)::text = 'country'::text) AND ((scope_code)::text ~ '^[A-Z]{2}$'::text))))
);


ALTER TABLE public.credit_limit_rules OWNER TO baseline_fixture_owner;

--
-- Name: credit_limit_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_limit_rules_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_limit_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_limit_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_limit_rules_id_seq OWNED BY public.credit_limit_rules.id;


--
-- Name: credit_merchant_boosts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_merchant_boosts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id bigint NOT NULL,
    owner_user_id uuid NOT NULL,
    rate_bps integer NOT NULL,
    currency_code character(3) NOT NULL,
    budget_minor bigint NOT NULL,
    spent_minor bigint DEFAULT 0 NOT NULL,
    held_minor bigint DEFAULT 0 NOT NULL,
    starts_at timestamp with time zone DEFAULT now() NOT NULL,
    ends_at timestamp with time zone,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    funded_minor bigint DEFAULT 0 NOT NULL,
    CONSTRAINT credit_merchant_boosts_budget_minor_check CHECK ((budget_minor >= 0)),
    CONSTRAINT credit_merchant_boosts_check CHECK (((spent_minor + held_minor) <= budget_minor)),
    CONSTRAINT credit_merchant_boosts_check1 CHECK (((ends_at IS NULL) OR (ends_at > starts_at))),
    CONSTRAINT credit_merchant_boosts_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_merchant_boosts_funded_minor_check CHECK ((funded_minor >= 0)),
    CONSTRAINT credit_merchant_boosts_held_minor_check CHECK ((held_minor >= 0)),
    CONSTRAINT credit_merchant_boosts_rate_bps_check CHECK (((rate_bps > 0) AND (rate_bps <= 10000))),
    CONSTRAINT credit_merchant_boosts_spent_minor_check CHECK ((spent_minor >= 0)),
    CONSTRAINT credit_merchant_boosts_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'paused'::character varying, 'ended'::character varying])::text[])))
);


ALTER TABLE public.credit_merchant_boosts OWNER TO baseline_fixture_owner;

--
-- Name: credit_notice_overrides; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_notice_overrides (
    id bigint NOT NULL,
    notice_key character varying(60) NOT NULL,
    language character varying(5) NOT NULL,
    subject character varying(200) NOT NULL,
    body text NOT NULL,
    active boolean DEFAULT true NOT NULL,
    approved_reference character varying(160),
    updated_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_notice_overrides_body_check CHECK (((length(body) >= 1) AND (length(body) <= 8000))),
    CONSTRAINT credit_notice_overrides_language_check CHECK (((language)::text = ANY ((ARRAY['en'::character varying, 'es'::character varying, 'fr'::character varying, 'ht'::character varying, 'ar'::character varying])::text[])))
);


ALTER TABLE public.credit_notice_overrides OWNER TO baseline_fixture_owner;

--
-- Name: credit_notice_overrides_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_notice_overrides_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_notice_overrides_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_notice_overrides_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_notice_overrides_id_seq OWNED BY public.credit_notice_overrides.id;


--
-- Name: credit_participants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_participants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    partner_id bigint NOT NULL,
    participant_type text NOT NULL,
    restaurant_id bigint,
    business_id integer,
    user_id uuid,
    status text DEFAULT 'pending'::text NOT NULL,
    didit_verified boolean DEFAULT false NOT NULL,
    didit_verified_at timestamp with time zone,
    allowed_surfaces text[] DEFAULT ARRAY[]::text[] NOT NULL,
    max_ticket_cents bigint,
    daily_cap_cents bigint,
    lifetime_cap_cents bigint,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_participants_allowed_surfaces_check CHECK ((allowed_surfaces <@ ARRAY['food_online'::text, 'food_pos'::text, 'chat'::text, 'jobs'::text, 'direct'::text, 'qr'::text, 'subscriptions'::text, 'delivery'::text, 'consulting'::text, 'invoices'::text, 'products'::text, 'rentals'::text, 'logistics'::text])),
    CONSTRAINT credit_participants_check CHECK ((((participant_type = 'restaurant'::text) AND (restaurant_id IS NOT NULL) AND (business_id IS NULL) AND (user_id IS NULL)) OR ((participant_type = ANY (ARRAY['business'::text, 'delivery_merchant'::text, 'logistics'::text])) AND (business_id IS NOT NULL) AND (restaurant_id IS NULL) AND (user_id IS NULL)) OR ((participant_type = ANY (ARRAY['helper'::text, 'consulting_seller'::text])) AND (user_id IS NOT NULL) AND (restaurant_id IS NULL) AND (business_id IS NULL)) OR ((participant_type = ANY (ARRAY['subscription_merchant'::text, 'qr_merchant'::text, 'invoice_seller'::text, 'product_seller'::text, 'rental_seller'::text])) AND (((business_id IS NOT NULL) AND (restaurant_id IS NULL) AND (user_id IS NULL)) OR ((user_id IS NOT NULL) AND (restaurant_id IS NULL) AND (business_id IS NULL)))))),
    CONSTRAINT credit_participants_check1 CHECK (((didit_verified = false) OR (didit_verified_at IS NOT NULL))),
    CONSTRAINT credit_participants_daily_cap_cents_check CHECK (((daily_cap_cents IS NULL) OR (daily_cap_cents > 0))),
    CONSTRAINT credit_participants_lifetime_cap_cents_check CHECK (((lifetime_cap_cents IS NULL) OR (lifetime_cap_cents > 0))),
    CONSTRAINT credit_participants_max_ticket_cents_check CHECK (((max_ticket_cents IS NULL) OR (max_ticket_cents > 0))),
    CONSTRAINT credit_participants_participant_type_check CHECK ((participant_type = ANY (ARRAY['restaurant'::text, 'business'::text, 'helper'::text, 'subscription_merchant'::text, 'qr_merchant'::text, 'delivery_merchant'::text, 'consulting_seller'::text, 'invoice_seller'::text, 'product_seller'::text, 'rental_seller'::text, 'logistics'::text]))),
    CONSTRAINT credit_participants_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'suspended'::text, 'revoked'::text])))
);


ALTER TABLE public.credit_participants OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN credit_participants.participant_type; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.credit_participants.participant_type IS 'logistics = the admin-enrolled OxSteed logistics collection entity (business_id). Never a restaurant participant; no default merchant.';


--
-- Name: credit_payout_bank_code_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_payout_bank_code_private (
    destination_id bigint NOT NULL,
    bank_code_encrypted text NOT NULL
);


ALTER TABLE public.credit_payout_bank_code_private OWNER TO baseline_fixture_owner;

--
-- Name: credit_payout_bank_name_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_payout_bank_name_private (
    destination_id bigint NOT NULL,
    bank_name_encrypted text NOT NULL
);


ALTER TABLE public.credit_payout_bank_name_private OWNER TO baseline_fixture_owner;

--
-- Name: credit_payout_destinations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_payout_destinations (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    country_code character(2) NOT NULL,
    currency_code character(3) NOT NULL,
    destination_type character varying(20) DEFAULT 'bank_account'::character varying NOT NULL,
    holder_name character varying(160) NOT NULL,
    bank_name character varying(160) NOT NULL,
    bank_code character varying(40),
    account_last4 character varying(4) NOT NULL,
    account_fingerprint character varying(128) NOT NULL,
    encrypted_details text NOT NULL,
    verification_method character varying(20) NOT NULL,
    status character varying(30) DEFAULT 'pending_verification'::character varying NOT NULL,
    verification_secret_hash character varying(128),
    verification_attempts smallint DEFAULT 0 NOT NULL,
    verification_sent_at timestamp with time zone,
    verification_expires_at timestamp with time zone,
    verified_at timestamp with time zone,
    cooling_off_until timestamp with time zone,
    first_payout_at timestamp with time zone,
    holder_name_match_score numeric(5,4),
    review_reason character varying(80),
    disabled_at timestamp with time zone,
    disabled_reason character varying(160),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_payout_destination_verified_shape CHECK ((((status)::text <> 'verified'::text) OR ((verified_at IS NOT NULL) AND (cooling_off_until IS NOT NULL)))),
    CONSTRAINT credit_payout_destinations_country_code_check CHECK ((country_code ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT credit_payout_destinations_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_payout_destinations_destination_type_check CHECK (((destination_type)::text = 'bank_account'::text)),
    CONSTRAINT credit_payout_destinations_status_check CHECK (((status)::text = ANY ((ARRAY['pending_verification'::character varying, 'verified'::character varying, 'failed'::character varying, 'disabled'::character varying, 'held_for_review'::character varying])::text[]))),
    CONSTRAINT credit_payout_destinations_verification_attempts_check CHECK (((verification_attempts >= 0) AND (verification_attempts <= 10))),
    CONSTRAINT credit_payout_destinations_verification_method_check CHECK (((verification_method)::text = ANY ((ARRAY['micro_deposit'::character varying, 'one_time_code'::character varying])::text[])))
);


ALTER TABLE public.credit_payout_destinations OWNER TO baseline_fixture_owner;

--
-- Name: credit_payout_destinations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_payout_destinations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_payout_destinations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_payout_destinations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_payout_destinations_id_seq OWNED BY public.credit_payout_destinations.id;


--
-- Name: credit_provisional_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_provisional_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    phone character varying(32) NOT NULL,
    user_id uuid,
    country_code character(2),
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.credit_provisional_accounts OWNER TO baseline_fixture_owner;

--
-- Name: credit_report_packs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_report_packs (
    id bigint NOT NULL,
    pack_type character varying(40) NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    parameters jsonb DEFAULT '{}'::jsonb NOT NULL,
    summary jsonb NOT NULL,
    files jsonb NOT NULL,
    sha256 character(64) NOT NULL,
    generated_by uuid NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_report_packs_check CHECK ((period_to >= period_from)),
    CONSTRAINT credit_report_packs_pack_type_check CHECK (((pack_type)::text = ANY ((ARRAY['msb_call_report'::character varying, 'safeguarding_attestation'::character varying, 'complaint_log'::character varying, 'aml_summary'::character varying, 'large_transactions'::character varying, 'dormancy_escheat'::character varying])::text[])))
);


ALTER TABLE public.credit_report_packs OWNER TO baseline_fixture_owner;

--
-- Name: credit_report_packs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_report_packs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_report_packs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_report_packs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_report_packs_id_seq OWNED BY public.credit_report_packs.id;


--
-- Name: credit_safeguarding_accounts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_safeguarding_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    label text NOT NULL,
    institution_name text NOT NULL,
    account_reference_masked character varying(40) NOT NULL,
    currency_code character(3) NOT NULL,
    account_kind character varying(30) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    acknowledgement_reference text,
    created_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    CONSTRAINT credit_safeguarding_account_two_person CHECK ((created_by <> approved_by)),
    CONSTRAINT credit_safeguarding_accounts_account_kind_check CHECK (((account_kind)::text = ANY ((ARRAY['segregated_bank'::character varying, 'trust'::character varying, 'central_bank'::character varying, 'insured_deposit'::character varying])::text[]))),
    CONSTRAINT credit_safeguarding_accounts_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_safeguarding_accounts_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.credit_safeguarding_accounts OWNER TO baseline_fixture_owner;

--
-- Name: credit_safeguarding_balance_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_safeguarding_balance_entries (
    id bigint NOT NULL,
    account_id uuid NOT NULL,
    as_of_date date NOT NULL,
    balance_minor bigint NOT NULL,
    statement_reference text NOT NULL,
    evidence_sha256 character(64),
    entered_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_safeguarding_balance_entries_balance_minor_check CHECK ((balance_minor >= 0)),
    CONSTRAINT credit_safeguarding_balance_two_person CHECK ((entered_by <> approved_by))
);


ALTER TABLE public.credit_safeguarding_balance_entries OWNER TO baseline_fixture_owner;

--
-- Name: credit_safeguarding_balance_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_safeguarding_balance_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_safeguarding_balance_entries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_safeguarding_balance_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_safeguarding_balance_entries_id_seq OWNED BY public.credit_safeguarding_balance_entries.id;


--
-- Name: credit_safeguarding_reconciliations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_safeguarding_reconciliations (
    id bigint NOT NULL,
    run_date date NOT NULL,
    currency_code character(3) NOT NULL,
    liabilities_minor bigint NOT NULL,
    safeguarded_minor bigint NOT NULL,
    difference_minor bigint NOT NULL,
    status character varying(20) NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_safeguarding_reconciliations_status_check CHECK (((status)::text = ANY ((ARRAY['ok'::character varying, 'shortfall'::character varying, 'excess'::character varying, 'missing_balance'::character varying])::text[])))
);


ALTER TABLE public.credit_safeguarding_reconciliations OWNER TO baseline_fixture_owner;

--
-- Name: credit_safeguarding_reconciliations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_safeguarding_reconciliations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_safeguarding_reconciliations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_safeguarding_reconciliations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_safeguarding_reconciliations_id_seq OWNED BY public.credit_safeguarding_reconciliations.id;


--
-- Name: credit_sanctions_custom_birth_dates_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_custom_birth_dates_private (
    entry_id uuid NOT NULL,
    birth_dates_encrypted text NOT NULL
);


ALTER TABLE public.credit_sanctions_custom_birth_dates_private OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_custom_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_custom_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entry_type character varying(20) NOT NULL,
    primary_name text NOT NULL,
    aliases text[] DEFAULT '{}'::text[] NOT NULL,
    countries text[] DEFAULT '{}'::text[] NOT NULL,
    birth_dates text[] DEFAULT '{}'::text[] NOT NULL,
    legal_basis text NOT NULL,
    source_reference text,
    added_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    removed_by uuid,
    removal_approved_by uuid,
    removal_reason text,
    CONSTRAINT credit_sanctions_custom_entries_entry_type_check CHECK (((entry_type)::text = ANY ((ARRAY['individual'::character varying, 'entity'::character varying, 'vessel'::character varying, 'aircraft'::character varying, 'unknown'::character varying])::text[]))),
    CONSTRAINT credit_sanctions_custom_entries_primary_name_check CHECK ((length(TRIM(BOTH FROM primary_name)) >= 2)),
    CONSTRAINT credit_sanctions_custom_removal_two_person CHECK (((removed_at IS NULL) OR ((removed_by IS NOT NULL) AND (removal_approved_by IS NOT NULL) AND (removed_by <> removal_approved_by) AND (removal_reason IS NOT NULL)))),
    CONSTRAINT credit_sanctions_custom_two_person CHECK ((added_by <> approved_by))
);


ALTER TABLE public.credit_sanctions_custom_entries OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_list_birth_dates_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_list_birth_dates_private (
    entry_id bigint NOT NULL,
    birth_dates_encrypted text NOT NULL
);


ALTER TABLE public.credit_sanctions_list_birth_dates_private OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_list_deltas; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_list_deltas (
    version_id uuid NOT NULL,
    normalized text NOT NULL
);


ALTER TABLE public.credit_sanctions_list_deltas OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_list_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_list_entries (
    id bigint NOT NULL,
    source_id character varying(40) NOT NULL,
    version_id uuid NOT NULL,
    external_id text NOT NULL,
    entry_type character varying(20) DEFAULT 'unknown'::character varying NOT NULL,
    primary_name text NOT NULL,
    programs text[] DEFAULT '{}'::text[] NOT NULL,
    countries text[] DEFAULT '{}'::text[] NOT NULL,
    birth_dates text[] DEFAULT '{}'::text[] NOT NULL,
    remarks text,
    CONSTRAINT credit_sanctions_list_entries_entry_type_check CHECK (((entry_type)::text = ANY ((ARRAY['individual'::character varying, 'entity'::character varying, 'vessel'::character varying, 'aircraft'::character varying, 'unknown'::character varying])::text[])))
);


ALTER TABLE public.credit_sanctions_list_entries OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_list_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_sanctions_list_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_sanctions_list_entries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_list_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_sanctions_list_entries_id_seq OWNED BY public.credit_sanctions_list_entries.id;


--
-- Name: credit_sanctions_list_names; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_list_names (
    id bigint NOT NULL,
    entry_id bigint NOT NULL,
    source_id character varying(40) NOT NULL,
    name text NOT NULL,
    normalized text NOT NULL,
    is_primary boolean DEFAULT false NOT NULL,
    strength character varying(10) DEFAULT 'strong'::character varying NOT NULL,
    CONSTRAINT credit_sanctions_list_names_strength_check CHECK (((strength)::text = ANY ((ARRAY['strong'::character varying, 'weak'::character varying])::text[])))
);


ALTER TABLE public.credit_sanctions_list_names OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_list_names_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_sanctions_list_names_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_sanctions_list_names_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_list_names_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_sanctions_list_names_id_seq OWNED BY public.credit_sanctions_list_names.id;


--
-- Name: credit_sanctions_list_sources; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_list_sources (
    id character varying(40) NOT NULL,
    display_name text NOT NULL,
    authority text NOT NULL,
    format character varying(30) NOT NULL,
    url text,
    aux_url text,
    enabled boolean DEFAULT true NOT NULL,
    required boolean DEFAULT true NOT NULL,
    max_age_hours integer DEFAULT 72 NOT NULL,
    last_attempt_at timestamp with time zone,
    last_success_at timestamp with time zone,
    last_error text,
    active_version_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_sanctions_list_sources_format_check CHECK (((format)::text = ANY ((ARRAY['ofac_csv'::character varying, 'un_xml'::character varying, 'eu_xml'::character varying, 'uk_xml'::character varying, 'sema_xml'::character varying, 'custom'::character varying])::text[]))),
    CONSTRAINT credit_sanctions_list_sources_max_age_hours_check CHECK (((max_age_hours >= 1) AND (max_age_hours <= 2160)))
);


ALTER TABLE public.credit_sanctions_list_sources OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_list_versions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_list_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_id character varying(40) NOT NULL,
    sha256 character(64) NOT NULL,
    entry_count integer NOT NULL,
    name_count integer NOT NULL,
    added_name_count integer DEFAULT 0 NOT NULL,
    removed_name_count integer DEFAULT 0 NOT NULL,
    published_at timestamp with time zone,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    ingested_via character varying(20) DEFAULT 'fetch'::character varying NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    rejection_reason text,
    rescreened_at timestamp with time zone,
    CONSTRAINT credit_sanctions_list_versions_entry_count_check CHECK ((entry_count >= 0)),
    CONSTRAINT credit_sanctions_list_versions_ingested_via_check CHECK (((ingested_via)::text = ANY ((ARRAY['fetch'::character varying, 'file'::character varying, 'custom'::character varying])::text[]))),
    CONSTRAINT credit_sanctions_list_versions_name_count_check CHECK ((name_count >= 0)),
    CONSTRAINT credit_sanctions_list_versions_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'superseded'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.credit_sanctions_list_versions OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_match_birth_dates_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_match_birth_dates_private (
    match_id bigint NOT NULL,
    birth_dates_encrypted text NOT NULL
);


ALTER TABLE public.credit_sanctions_match_birth_dates_private OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_screening_matches; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_screening_matches (
    id bigint NOT NULL,
    screening_id uuid NOT NULL,
    source_id character varying(40) NOT NULL,
    version_id uuid,
    entry_id bigint,
    external_id text NOT NULL,
    query_name text NOT NULL,
    matched_name text NOT NULL,
    score numeric(5,4) NOT NULL,
    entry_type character varying(20),
    programs text[] DEFAULT '{}'::text[] NOT NULL,
    countries text[] DEFAULT '{}'::text[] NOT NULL,
    birth_dates text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.credit_sanctions_screening_matches OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_screening_matches_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_sanctions_screening_matches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_sanctions_screening_matches_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_screening_matches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_sanctions_screening_matches_id_seq OWNED BY public.credit_sanctions_screening_matches.id;


--
-- Name: credit_sanctions_screening_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_screening_requests (
    id bigint NOT NULL,
    subject_type character varying(20) NOT NULL,
    subject_id text NOT NULL,
    reason character varying(40) NOT NULL,
    source_ref text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    processed_at timestamp with time zone,
    outcome character varying(30),
    CONSTRAINT credit_sanctions_screening_requests_subject_type_check CHECK (((subject_type)::text = ANY ((ARRAY['customer'::character varying, 'partner'::character varying])::text[])))
);


ALTER TABLE public.credit_sanctions_screening_requests OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_screening_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_sanctions_screening_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_sanctions_screening_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_sanctions_screening_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_sanctions_screening_requests_id_seq OWNED BY public.credit_sanctions_screening_requests.id;


--
-- Name: credit_sanctions_subject_names; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sanctions_subject_names (
    subject_type character varying(20) NOT NULL,
    subject_id text NOT NULL,
    normalized text NOT NULL,
    name text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_sanctions_subject_names_subject_type_check CHECK (((subject_type)::text = ANY ((ARRAY['customer'::character varying, 'partner'::character varying, 'counterparty'::character varying])::text[])))
);


ALTER TABLE public.credit_sanctions_subject_names OWNER TO baseline_fixture_owner;

--
-- Name: credit_sar_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_sar_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subject_type character varying(20) NOT NULL,
    subject_id text NOT NULL,
    case_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    regulator character varying(40) DEFAULT 'UCREF'::character varying NOT NULL,
    narrative text DEFAULT ''::text NOT NULL,
    activity_from date,
    activity_to date,
    amount_minor bigint,
    currency_code character(3),
    detected_at timestamp with time zone DEFAULT now() NOT NULL,
    due_at timestamp with time zone NOT NULL,
    prepared_by uuid NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    filed_by uuid,
    filed_at timestamp with time zone,
    filing_reference text,
    withdrawn_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_sar_filed_needs_approval CHECK ((((status)::text <> 'filed'::text) OR ((approved_by IS NOT NULL) AND (filed_at IS NOT NULL) AND (filing_reference IS NOT NULL)))),
    CONSTRAINT credit_sar_reports_status_check CHECK (((status)::text = ANY ((ARRAY['draft'::character varying, 'pending_approval'::character varying, 'approved'::character varying, 'filed'::character varying, 'withdrawn'::character varying])::text[]))),
    CONSTRAINT credit_sar_reports_subject_type_check CHECK (((subject_type)::text = ANY ((ARRAY['customer'::character varying, 'partner'::character varying])::text[]))),
    CONSTRAINT credit_sar_two_person CHECK (((approved_by IS NULL) OR (approved_by <> prepared_by)))
);


ALTER TABLE public.credit_sar_reports OWNER TO baseline_fixture_owner;

--
-- Name: credit_saved_method_bank_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_saved_method_bank_private (
    method_id bigint NOT NULL,
    bank_name_encrypted text NOT NULL
);


ALTER TABLE public.credit_saved_method_bank_private OWNER TO baseline_fixture_owner;

--
-- Name: credit_saved_payment_methods; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_saved_payment_methods (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    stripe_customer_id character varying(255) NOT NULL,
    stripe_payment_method_id character varying(255) NOT NULL,
    method_type character varying(32) NOT NULL,
    brand character varying(40),
    last4 character varying(4),
    bank_name character varying(120),
    exp_month smallint,
    exp_year smallint,
    stripe_mandate_id character varying(255),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    CONSTRAINT credit_saved_payment_methods_method_type_check CHECK (((method_type)::text = ANY ((ARRAY['card'::character varying, 'us_bank_account'::character varying])::text[])))
);


ALTER TABLE public.credit_saved_payment_methods OWNER TO baseline_fixture_owner;

--
-- Name: credit_saved_payment_methods_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_saved_payment_methods_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_saved_payment_methods_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_saved_payment_methods_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_saved_payment_methods_id_seq OWNED BY public.credit_saved_payment_methods.id;


--
-- Name: credit_savings_circle_entries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_savings_circle_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    circle_id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind character varying(20) NOT NULL,
    cycle integer NOT NULL,
    amount_minor bigint NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_savings_circle_entries_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_savings_circle_entries_key_namespace_check CHECK (((((kind)::text = 'contribution'::text) AND ((idempotency_key)::text ~ '^contrib:[0-9a-f]{64}$'::text)) OR (((kind)::text = 'payout'::text) AND ((idempotency_key)::text ~~ 'circle-payout:%'::text)) OR (((kind)::text = 'refund'::text) AND ((idempotency_key)::text ~~ 'circle-refund:%'::text)))),
    CONSTRAINT credit_savings_circle_entries_kind_check CHECK (((kind)::text = ANY ((ARRAY['contribution'::character varying, 'payout'::character varying, 'refund'::character varying])::text[])))
);


ALTER TABLE public.credit_savings_circle_entries OWNER TO baseline_fixture_owner;

--
-- Name: credit_savings_circle_members; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_savings_circle_members (
    circle_id uuid NOT NULL,
    user_id uuid NOT NULL,
    payout_order integer NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    invited_at timestamp with time zone,
    responded_at timestamp with time zone,
    CONSTRAINT credit_savings_circle_members_payout_order_check CHECK ((payout_order > 0)),
    CONSTRAINT credit_savings_circle_members_status_check CHECK (((status)::text = ANY ((ARRAY['invited'::character varying, 'active'::character varying, 'declined'::character varying, 'left'::character varying])::text[])))
);


ALTER TABLE public.credit_savings_circle_members OWNER TO baseline_fixture_owner;

--
-- Name: credit_savings_circles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_savings_circles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(160) NOT NULL,
    currency_code character(3) NOT NULL,
    contribution_minor bigint NOT NULL,
    cycle_days integer DEFAULT 30 NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_by uuid NOT NULL,
    current_cycle integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key character varying(200),
    CONSTRAINT credit_savings_circles_contribution_minor_check CHECK ((contribution_minor > 0)),
    CONSTRAINT credit_savings_circles_cycle_days_check CHECK ((cycle_days > 0)),
    CONSTRAINT credit_savings_circles_status_check CHECK (((status)::text = ANY ((ARRAY['forming'::character varying, 'active'::character varying, 'paused'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.credit_savings_circles OWNER TO baseline_fixture_owner;

--
-- Name: credit_statement_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_statement_documents (
    id uuid NOT NULL,
    customer_id uuid NOT NULL,
    product character varying(20) NOT NULL,
    account_id bigint NOT NULL,
    currency_code character(3) NOT NULL,
    period_from date NOT NULL,
    period_to date NOT NULL,
    generated_at timestamp with time zone NOT NULL,
    document jsonb NOT NULL,
    content_hash character(64) NOT NULL,
    CONSTRAINT credit_statement_documents_check CHECK ((period_to >= period_from)),
    CONSTRAINT credit_statement_documents_content_hash_check CHECK ((content_hash ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT credit_statement_documents_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_statement_documents_product_check CHECK (((product)::text = ANY ((ARRAY['oxsteed'::character varying, 'restaurant'::character varying])::text[])))
);


ALTER TABLE public.credit_statement_documents OWNER TO baseline_fixture_owner;

--
-- Name: TABLE credit_statement_documents; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.credit_statement_documents IS 'On-demand immutable monthly customer credit reports. Corrections post through authoritative ledgers; originals are retained.';


--
-- Name: credit_station_aml_flags; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_aml_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    station_id uuid,
    customer_user_id uuid,
    reason_code character varying(64) NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    reviewed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    CONSTRAINT credit_station_aml_flags_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'reviewed'::character varying, 'dismissed'::character varying, 'escalated'::character varying])::text[])))
);


ALTER TABLE public.credit_station_aml_flags OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_claim_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_claim_codes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    station_id uuid NOT NULL,
    issued_by_user_id uuid NOT NULL,
    amount_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    code_hash character varying(64) NOT NULL,
    status character varying(20) DEFAULT 'issued'::character varying NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    issue_transaction_id uuid,
    redeem_transaction_id uuid,
    redeemed_by_user_id uuid,
    redeemed_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_station_claim_codes_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_station_claim_codes_status_check CHECK (((status)::text = ANY ((ARRAY['issued'::character varying, 'redeemed'::character varying, 'cancelled'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.credit_station_claim_codes OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_complaints; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_complaints (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    station_id uuid NOT NULL,
    customer_user_id uuid,
    transaction_id uuid,
    category character varying(48) NOT NULL,
    body text,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_station_complaints_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'reviewed'::character varying, 'upheld'::character varying, 'dismissed'::character varying])::text[])))
);


ALTER TABLE public.credit_station_complaints OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_float_lines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_float_lines (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    station_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    limit_minor bigint NOT NULL,
    drawn_minor bigint DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    liability_posted_minor bigint DEFAULT 0 NOT NULL,
    frozen_reason character varying(20),
    CONSTRAINT credit_station_float_lines_check CHECK ((drawn_minor <= limit_minor)),
    CONSTRAINT credit_station_float_lines_drawn_minor_check CHECK ((drawn_minor >= 0)),
    CONSTRAINT credit_station_float_lines_liability_posted_check CHECK (((liability_posted_minor >= 0) AND (liability_posted_minor <= drawn_minor))),
    CONSTRAINT credit_station_float_lines_limit_minor_check CHECK ((limit_minor >= 0)),
    CONSTRAINT credit_station_float_lines_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'frozen'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.credit_station_float_lines OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_fx_rates; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_fx_rates (
    base_currency character(3) NOT NULL,
    quote_currency character(3) NOT NULL,
    rate_micros bigint NOT NULL,
    spread_bps integer DEFAULT 0 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_station_fx_rates_rate_micros_check CHECK ((rate_micros > 0)),
    CONSTRAINT credit_station_fx_rates_spread_bps_check CHECK ((spread_bps >= 0))
);


ALTER TABLE public.credit_station_fx_rates OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_inventory; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_inventory (
    station_id uuid NOT NULL,
    currency_code character(3) NOT NULL,
    balance_minor bigint DEFAULT 0 NOT NULL,
    reserved_minor bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_station_inventory_balance_minor_check CHECK ((balance_minor >= 0)),
    CONSTRAINT credit_station_inventory_check CHECK ((reserved_minor <= balance_minor)),
    CONSTRAINT credit_station_inventory_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_station_inventory_reserved_minor_check CHECK ((reserved_minor >= 0))
);


ALTER TABLE public.credit_station_inventory OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_mystery_checks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_mystery_checks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    station_id uuid NOT NULL,
    scheduled_by_user_id uuid NOT NULL,
    kind character varying(16) DEFAULT 'cash_in'::character varying NOT NULL,
    status character varying(20) DEFAULT 'scheduled'::character varying NOT NULL,
    par_pricing_honored boolean,
    receipt_given boolean,
    pin_not_requested boolean,
    availability_honest boolean,
    note text,
    recorded_by_user_id uuid,
    recorded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_station_mystery_checks_kind_check CHECK (((kind)::text = ANY ((ARRAY['cash_in'::character varying, 'cash_out'::character varying])::text[]))),
    CONSTRAINT credit_station_mystery_checks_status_check CHECK (((status)::text = ANY ((ARRAY['scheduled'::character varying, 'passed'::character varying, 'failed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.credit_station_mystery_checks OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_ratings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_ratings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transaction_id uuid NOT NULL,
    station_id uuid NOT NULL,
    customer_user_id uuid NOT NULL,
    rating integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_station_ratings_rating_check CHECK (((rating >= 1) AND (rating <= 5)))
);


ALTER TABLE public.credit_station_ratings OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_reservations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_reservations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    station_id uuid NOT NULL,
    customer_user_id uuid NOT NULL,
    kind character varying(16) NOT NULL,
    amount_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    fulfilled_transaction_id uuid,
    CONSTRAINT credit_station_reservations_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_station_reservations_kind_check CHECK (((kind)::text = ANY ((ARRAY['cash_in'::character varying, 'cash_out'::character varying])::text[]))),
    CONSTRAINT credit_station_reservations_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'fulfilled'::character varying, 'expired'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.credit_station_reservations OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_reversal_confirmations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_reversal_confirmations (
    transaction_id uuid NOT NULL,
    user_id uuid NOT NULL,
    party_role character varying(16) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_station_reversal_confirmations_party_role_check CHECK (((party_role)::text = ANY ((ARRAY['customer'::character varying, 'station_owner'::character varying])::text[])))
);


ALTER TABLE public.credit_station_reversal_confirmations OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_sessions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    station_id uuid NOT NULL,
    kind character varying(16) NOT NULL,
    amount_minor bigint NOT NULL,
    currency_code character(3) NOT NULL,
    spread_bps integer DEFAULT 0 NOT NULL,
    token_hash character(64) NOT NULL,
    agent_code_hash character(64) NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    customer_user_id uuid,
    transaction_id uuid,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT credit_station_sessions_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_station_sessions_kind_check CHECK (((kind)::text = ANY ((ARRAY['cash_in'::character varying, 'cash_out'::character varying])::text[]))),
    CONSTRAINT credit_station_sessions_spread_bps_check CHECK ((spread_bps >= 0)),
    CONSTRAINT credit_station_sessions_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'completed'::character varying, 'cancelled'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.credit_station_sessions OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_transactions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    station_id uuid NOT NULL,
    customer_user_id uuid,
    kind character varying(24) NOT NULL,
    amount_minor bigint NOT NULL,
    fee_minor bigint DEFAULT 0 NOT NULL,
    currency_code character(3) NOT NULL,
    status character varying(20) DEFAULT 'completed'::character varying NOT NULL,
    idempotency_key character varying(200) NOT NULL,
    reversal_of uuid,
    counterfeit_claim boolean DEFAULT false NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_station_transactions_amount_minor_check CHECK ((amount_minor > 0)),
    CONSTRAINT credit_station_transactions_fee_minor_check CHECK ((fee_minor >= 0)),
    CONSTRAINT credit_station_transactions_kind_check CHECK (((kind)::text = ANY ((ARRAY['cash_in'::character varying, 'cash_out'::character varying, 'wholesale_buy'::character varying, 'master_wholesale'::character varying, 'float_draw'::character varying, 'float_repay'::character varying, 'reversal'::character varying, 'volume_bonus'::character varying, 'claim_issue'::character varying, 'claim_redeem'::character varying, 'claim_return'::character varying])::text[]))),
    CONSTRAINT credit_station_transactions_status_check CHECK (((status)::text = ANY ((ARRAY['completed'::character varying, 'reversed'::character varying, 'flagged'::character varying])::text[])))
);


ALTER TABLE public.credit_station_transactions OWNER TO baseline_fixture_owner;

--
-- Name: credit_station_volume_bonuses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_station_volume_bonuses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    station_id uuid NOT NULL,
    period_month date NOT NULL,
    currency_code character(3) NOT NULL,
    volume_minor bigint NOT NULL,
    bonus_minor bigint NOT NULL,
    rate_bps integer NOT NULL,
    status character varying(16) DEFAULT 'paid'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    held_reason character varying(64),
    CONSTRAINT credit_station_volume_bonuses_bonus_minor_check CHECK ((bonus_minor > 0)),
    CONSTRAINT credit_station_volume_bonuses_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT credit_station_volume_bonuses_rate_bps_check CHECK ((rate_bps >= 0)),
    CONSTRAINT credit_station_volume_bonuses_status_check CHECK (((status)::text = ANY ((ARRAY['paid'::character varying, 'held'::character varying, 'void'::character varying])::text[]))),
    CONSTRAINT credit_station_volume_bonuses_volume_minor_check CHECK ((volume_minor >= 0))
);


ALTER TABLE public.credit_station_volume_bonuses OWNER TO baseline_fixture_owner;

--
-- Name: credit_stations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_stations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_user_id uuid NOT NULL,
    master_station_id uuid,
    name character varying(160) NOT NULL,
    country_code character(2) NOT NULL,
    address text,
    latitude double precision,
    longitude double precision,
    hours jsonb DEFAULT '{}'::jsonb NOT NULL,
    tier character varying(20) DEFAULT 'starter'::character varying NOT NULL,
    status character varying(24) DEFAULT 'pending_training'::character varying NOT NULL,
    bond_minor bigint DEFAULT 0 NOT NULL,
    bond_currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    territory character varying(160),
    cash_in_available boolean DEFAULT true NOT NULL,
    cash_out_available boolean DEFAULT true NOT NULL,
    discreet_branding boolean DEFAULT false NOT NULL,
    identity_verified_at timestamp with time zone,
    training_completed_at timestamp with time zone,
    rating_sum integer DEFAULT 0 NOT NULL,
    rating_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    bond_verified_at timestamp with time zone,
    bond_verified_by uuid,
    training_verified_by uuid,
    identity_verified_by uuid,
    tier_granted_by uuid,
    bond_state character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    bond_collected_minor bigint DEFAULT 0 NOT NULL,
    bond_forfeited_minor bigint DEFAULT 0 NOT NULL,
    bond_forfeit_reason text,
    bond_collection_seq integer DEFAULT 0 NOT NULL,
    master_consent_state character varying(16) DEFAULT 'none'::character varying NOT NULL,
    CONSTRAINT credit_stations_bond_collected_minor_check CHECK ((bond_collected_minor >= 0)),
    CONSTRAINT credit_stations_bond_collection_seq_check CHECK ((bond_collection_seq >= 0)),
    CONSTRAINT credit_stations_bond_forfeited_minor_check CHECK ((bond_forfeited_minor >= 0)),
    CONSTRAINT credit_stations_bond_minor_check CHECK ((bond_minor >= 0)),
    CONSTRAINT credit_stations_bond_state_check CHECK (((bond_state)::text = ANY ((ARRAY['pending'::character varying, 'collected'::character varying, 'released'::character varying, 'forfeited'::character varying])::text[]))),
    CONSTRAINT credit_stations_country_code_check CHECK ((country_code ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT credit_stations_latitude_check CHECK (((latitude IS NULL) OR ((latitude >= ('-90'::integer)::double precision) AND (latitude <= (90)::double precision)))),
    CONSTRAINT credit_stations_longitude_check CHECK (((longitude IS NULL) OR ((longitude >= ('-180'::integer)::double precision) AND (longitude <= (180)::double precision)))),
    CONSTRAINT credit_stations_master_consent_state_check CHECK (((master_consent_state)::text = ANY ((ARRAY['none'::character varying, 'pending'::character varying, 'approved'::character varying, 'rejected'::character varying])::text[]))),
    CONSTRAINT credit_stations_status_check CHECK (((status)::text = ANY ((ARRAY['pending_training'::character varying, 'active'::character varying, 'suspended'::character varying, 'closed'::character varying])::text[]))),
    CONSTRAINT credit_stations_tier_check CHECK (((tier)::text = ANY ((ARRAY['starter'::character varying, 'station'::character varying, 'master'::character varying])::text[])))
);


ALTER TABLE public.credit_stations OWNER TO baseline_fixture_owner;

--
-- Name: credit_stripe_customers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_stripe_customers (
    user_id uuid NOT NULL,
    stripe_customer_id character varying(255) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.credit_stripe_customers OWNER TO baseline_fixture_owner;

--
-- Name: credit_user_pins; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_user_pins (
    user_id uuid NOT NULL,
    pin_hash text NOT NULL,
    failed_attempts integer DEFAULT 0 NOT NULL,
    locked_until timestamp with time zone,
    trusted_person_user_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.credit_user_pins OWNER TO baseline_fixture_owner;

--
-- Name: credit_wage_payment_consents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_wage_payment_consents (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    decision character varying(20) NOT NULL,
    alternative_method character varying(40),
    terms_content_sha256 character(64) NOT NULL,
    terms_version_id bigint,
    language character varying(5) NOT NULL,
    request_ip character varying(64),
    user_agent character varying(300),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_wage_payment_consents_alternative_method_check CHECK (((alternative_method IS NULL) OR ((alternative_method)::text = ANY ((ARRAY['bank_transfer'::character varying, 'cash'::character varying, 'check'::character varying, 'other'::character varying])::text[])))),
    CONSTRAINT credit_wage_payment_consents_decision_check CHECK (((decision)::text = ANY ((ARRAY['granted'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.credit_wage_payment_consents OWNER TO baseline_fixture_owner;

--
-- Name: credit_wage_payment_consents_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_wage_payment_consents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_wage_payment_consents_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_wage_payment_consents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_wage_payment_consents_id_seq OWNED BY public.credit_wage_payment_consents.id;


--
-- Name: credit_wind_down_holders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_wind_down_holders (
    id bigint NOT NULL,
    plan_id bigint NOT NULL,
    account_id bigint NOT NULL,
    account_type character varying(32) NOT NULL,
    holder_user_id uuid,
    partner_id bigint,
    currency_code character(3) NOT NULL,
    snapshot_balance_minor bigint NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    notice_sent_at timestamp with time zone,
    notice_result jsonb,
    destination_id bigint,
    instruction_id bigint,
    reservation_id uuid,
    redeemed_minor bigint DEFAULT 0 NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    journal_transaction_id uuid,
    paid_at timestamp with time zone,
    dormancy_case_id bigint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT credit_wind_down_holders_account_type_check CHECK (((account_type)::text = ANY ((ARRAY['customer_wallet'::character varying, 'partner_payable'::character varying])::text[]))),
    CONSTRAINT credit_wind_down_holders_redeemed_minor_check CHECK ((redeemed_minor >= 0)),
    CONSTRAINT credit_wind_down_holders_snapshot_balance_minor_check CHECK ((snapshot_balance_minor >= 0)),
    CONSTRAINT credit_wind_down_holders_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'notified'::character varying, 'instructed'::character varying, 'paid'::character varying, 'returned'::character varying, 'unclaimed'::character varying, 'zero'::character varying])::text[]))),
    CONSTRAINT credit_wind_down_paid_evidence CHECK ((((status)::text <> 'paid'::text) OR ((journal_transaction_id IS NOT NULL) AND (paid_at IS NOT NULL))))
);


ALTER TABLE public.credit_wind_down_holders OWNER TO baseline_fixture_owner;

--
-- Name: credit_wind_down_holders_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_wind_down_holders_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_wind_down_holders_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_wind_down_holders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_wind_down_holders_id_seq OWNED BY public.credit_wind_down_holders.id;


--
-- Name: credit_wind_down_plans; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.credit_wind_down_plans (
    id bigint NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    reason text NOT NULL,
    redemption_deadline date NOT NULL,
    requested_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    holder_count integer DEFAULT 0 NOT NULL,
    totals jsonb DEFAULT '{}'::jsonb NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    completed_requested_by uuid,
    completed_approved_by uuid,
    cancel_reason text,
    CONSTRAINT credit_wind_down_cancel_reason CHECK ((((status)::text <> 'cancelled'::text) OR (length(btrim(COALESCE(cancel_reason, ''::text))) >= 10))),
    CONSTRAINT credit_wind_down_completion CHECK ((((status)::text = 'active'::text) OR ((completed_at IS NOT NULL) AND (completed_requested_by IS NOT NULL) AND (completed_approved_by IS NOT NULL) AND (completed_requested_by <> completed_approved_by)))),
    CONSTRAINT credit_wind_down_plans_reason_check CHECK (((length(btrim(reason)) >= 10) AND (length(btrim(reason)) <= 4000))),
    CONSTRAINT credit_wind_down_plans_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT credit_wind_down_two_person CHECK ((requested_by <> approved_by))
);


ALTER TABLE public.credit_wind_down_plans OWNER TO baseline_fixture_owner;

--
-- Name: credit_wind_down_plans_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.credit_wind_down_plans_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.credit_wind_down_plans_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: credit_wind_down_plans_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.credit_wind_down_plans_id_seq OWNED BY public.credit_wind_down_plans.id;


--
-- Name: cron_job_locks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.cron_job_locks (
    lock_id text NOT NULL,
    lock_value text NOT NULL,
    acquired_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT cron_job_locks_check CHECK ((expires_at > acquired_at))
);


ALTER TABLE public.cron_job_locks OWNER TO baseline_fixture_owner;

--
-- Name: currency_minor_units; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.currency_minor_units (
    currency_code character(3) NOT NULL,
    exponent smallint NOT NULL,
    stripe_amount_divisor integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT currency_minor_units_currency_code_check CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT currency_minor_units_exponent_check CHECK (((exponent >= 0) AND (exponent <= 3))),
    CONSTRAINT currency_minor_units_stripe_amount_divisor_check CHECK ((stripe_amount_divisor > 0))
);


ALTER TABLE public.currency_minor_units OWNER TO baseline_fixture_owner;

--
-- Name: customer360_event_consumers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer360_event_consumers (
    consumer character varying(60) NOT NULL,
    last_event_id bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.customer360_event_consumers OWNER TO baseline_fixture_owner;

--
-- Name: customer360_queue_items; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer360_queue_items (
    id bigint NOT NULL,
    queue_id bigint NOT NULL,
    customer_id uuid NOT NULL,
    topic character varying(40) NOT NULL,
    source character varying(20) NOT NULL,
    source_ref character varying(80),
    reason character varying(300),
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    assigned_to uuid,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    due_at timestamp with time zone NOT NULL,
    first_claimed_at timestamp with time zone,
    sla_breached_at timestamp with time zone,
    resolved_at timestamp with time zone,
    resolved_by uuid,
    resolution character varying(30),
    resolution_note character varying(1000),
    revision integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer360_queue_items_claim_shape CHECK ((((status)::text <> 'claimed'::text) OR (assigned_to IS NOT NULL))),
    CONSTRAINT customer360_queue_items_resolution_check CHECK (((resolution IS NULL) OR ((resolution)::text = ANY ((ARRAY['handled'::character varying, 'no_action'::character varying, 'source_closed'::character varying])::text[])))),
    CONSTRAINT customer360_queue_items_resolved_shape CHECK ((((status)::text <> 'resolved'::text) OR ((resolved_at IS NOT NULL) AND (resolution IS NOT NULL)))),
    CONSTRAINT customer360_queue_items_source_check CHECK (((source)::text = ANY ((ARRAY['manual'::character varying, 'anomaly'::character varying, 'link_review'::character varying])::text[]))),
    CONSTRAINT customer360_queue_items_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'claimed'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.customer360_queue_items OWNER TO baseline_fixture_owner;

--
-- Name: customer360_queue_items_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.customer360_queue_items_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customer360_queue_items_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: customer360_queue_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.customer360_queue_items_id_seq OWNED BY public.customer360_queue_items.id;


--
-- Name: customer360_queues; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer360_queues (
    id bigint NOT NULL,
    queue_key character varying(40) NOT NULL,
    name character varying(80) NOT NULL,
    description character varying(300),
    sla_minutes integer NOT NULL,
    feed character varying(20),
    active boolean DEFAULT true NOT NULL,
    created_by uuid,
    revision integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer360_queues_feed_check CHECK (((feed IS NULL) OR ((feed)::text = ANY ((ARRAY['anomalies'::character varying, 'link_reviews'::character varying])::text[])))),
    CONSTRAINT customer360_queues_queue_key_check CHECK (((queue_key)::text ~ '^[a-z0-9_]{2,40}$'::text)),
    CONSTRAINT customer360_queues_sla_minutes_check CHECK (((sla_minutes >= 5) AND (sla_minutes <= 43200)))
);


ALTER TABLE public.customer360_queues OWNER TO baseline_fixture_owner;

--
-- Name: customer360_queues_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.customer360_queues_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customer360_queues_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: customer360_queues_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.customer360_queues_id_seq OWNED BY public.customer360_queues.id;


--
-- Name: customer360_saved_views; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer360_saved_views (
    id bigint NOT NULL,
    owner_id uuid NOT NULL,
    name character varying(80) NOT NULL,
    scope character varying(10) DEFAULT 'private'::character varying NOT NULL,
    filters jsonb NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer360_saved_views_filters_check CHECK (((jsonb_typeof(filters) = 'object'::text) AND (pg_column_size(filters) <= 2048))),
    CONSTRAINT customer360_saved_views_name_check CHECK ((char_length(btrim((name)::text)) > 0)),
    CONSTRAINT customer360_saved_views_scope_check CHECK (((scope)::text = ANY ((ARRAY['private'::character varying, 'team'::character varying])::text[])))
);


ALTER TABLE public.customer360_saved_views OWNER TO baseline_fixture_owner;

--
-- Name: customer360_saved_views_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.customer360_saved_views_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customer360_saved_views_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: customer360_saved_views_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.customer360_saved_views_id_seq OWNED BY public.customer360_saved_views.id;


--
-- Name: customer360_summaries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer360_summaries (
    customer_id uuid NOT NULL,
    model_version character varying(40) NOT NULL,
    summary jsonb NOT NULL,
    event_watermark bigint DEFAULT 0 NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    compute_ms integer DEFAULT 0 NOT NULL,
    failed_sources text[] DEFAULT '{}'::text[] NOT NULL,
    dirty_since timestamp with time zone,
    claimed_until timestamp with time zone,
    CONSTRAINT customer360_summaries_compute_ms_check CHECK ((compute_ms >= 0)),
    CONSTRAINT customer360_summaries_summary_check CHECK (((jsonb_typeof(summary) = 'object'::text) AND (pg_column_size(summary) <= 16384)))
)
WITH (fillfactor='80');


ALTER TABLE public.customer360_summaries OWNER TO baseline_fixture_owner;

--
-- Name: customer360_worker_heartbeats; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer360_worker_heartbeats (
    task character varying(60) NOT NULL,
    every_ms integer NOT NULL,
    last_started_at timestamp with time zone NOT NULL,
    last_finished_at timestamp with time zone,
    last_ok_at timestamp with time zone,
    last_error_at timestamp with time zone,
    last_error_code character varying(80),
    last_duration_ms integer,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    runs bigint DEFAULT 0 NOT NULL,
    failures bigint DEFAULT 0 NOT NULL,
    instance character varying(120),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer360_worker_heartbeats_consecutive_failures_check CHECK ((consecutive_failures >= 0)),
    CONSTRAINT customer360_worker_heartbeats_every_ms_check CHECK ((every_ms > 0)),
    CONSTRAINT customer360_worker_heartbeats_last_duration_ms_check CHECK (((last_duration_ms IS NULL) OR (last_duration_ms >= 0)))
);


ALTER TABLE public.customer360_worker_heartbeats OWNER TO baseline_fixture_owner;

--
-- Name: customer_anomalies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_anomalies (
    id bigint NOT NULL,
    customer_id uuid NOT NULL,
    kind character varying(40) NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    occurrences integer DEFAULT 1 NOT NULL,
    first_detected_at timestamp with time zone DEFAULT now() NOT NULL,
    last_detected_at timestamp with time zone DEFAULT now() NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    detection_keys text[] DEFAULT '{}'::text[] NOT NULL,
    snoozed_until timestamp with time zone,
    snoozed_by uuid,
    handled_by uuid,
    handled_at timestamp with time zone,
    revision integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_anomalies_evidence_check CHECK (((jsonb_typeof(evidence) = 'object'::text) AND (pg_column_size(evidence) <= 4096))),
    CONSTRAINT customer_anomalies_kind_check CHECK (((kind)::text = ANY ((ARRAY['refund_spike'::character varying, 'payout_failures'::character varying, 'new_country_login'::character varying])::text[]))),
    CONSTRAINT customer_anomalies_occurrences_check CHECK ((occurrences >= 1)),
    CONSTRAINT customer_anomalies_snooze_shape CHECK ((((status)::text <> 'snoozed'::text) OR (snoozed_until IS NOT NULL))),
    CONSTRAINT customer_anomalies_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'snoozed'::character varying, 'acknowledged'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.customer_anomalies OWNER TO baseline_fixture_owner;

--
-- Name: customer_anomalies_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.customer_anomalies_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customer_anomalies_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: customer_anomalies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.customer_anomalies_id_seq OWNED BY public.customer_anomalies.id;


--
-- Name: customer_business_profile; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_business_profile (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    customer_id uuid NOT NULL,
    lifetime_bookings integer DEFAULT 0,
    lifetime_spent_cents bigint DEFAULT 0,
    last_booking_date date,
    first_booking_date date,
    loyalty_tier character varying(50) DEFAULT 'new'::character varying,
    is_blocked boolean DEFAULT false,
    blocked_reason character varying(500),
    blocked_until timestamp with time zone,
    notes text,
    tags character varying(100)[],
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT customer_business_profile_loyalty_tier_check CHECK (((loyalty_tier)::text = ANY ((ARRAY['new'::character varying, 'returning'::character varying, 'regular'::character varying, 'vip'::character varying])::text[])))
);


ALTER TABLE public.customer_business_profile OWNER TO baseline_fixture_owner;

--
-- Name: jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.jobs (
    id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
    client_id uuid NOT NULL,
    assigned_helper_id uuid,
    broker_id uuid,
    title character varying(255) NOT NULL,
    description text NOT NULL,
    category_id integer,
    category_name character varying(100),
    job_type public.job_type DEFAULT 'tier1_intro'::public.job_type NOT NULL,
    status public.job_status DEFAULT 'draft'::public.job_status NOT NULL,
    is_urgent boolean DEFAULT false NOT NULL,
    location_address text,
    location_city character varying(100),
    location_state character varying(100),
    location_zip character varying(10),
    location_lat numeric(10,7),
    location_lng numeric(10,7),
    location_point public.geography(Point,4326),
    location_approx_lat numeric(10,7),
    location_approx_lng numeric(10,7),
    market_id integer,
    budget_min numeric(10,2),
    budget_max numeric(10,2),
    job_value numeric(10,2),
    customer_total numeric(10,2),
    platform_fee numeric(10,2),
    protection_fee numeric(10,2),
    broker_fee numeric(10,2),
    helper_payout numeric(10,2),
    is_broker_mediated boolean DEFAULT false NOT NULL,
    escrow_status public.escrow_status DEFAULT 'none'::public.escrow_status NOT NULL,
    stripe_payment_intent_id character varying(255),
    escrow_held_at timestamp with time zone,
    escrow_released_at timestamp with time zone,
    auto_release_at timestamp with time zone,
    scheduled_start_at timestamp with time zone,
    scheduled_end_at timestamp with time zone,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    completion_confirmed_at timestamp with time zone,
    completion_confirmed_by uuid,
    dispute_status public.dispute_status DEFAULT 'none'::public.dispute_status NOT NULL,
    dispute_filed_at timestamp with time zone,
    dispute_filed_by uuid,
    dispute_reason text,
    dispute_resolved_at timestamp with time zone,
    dispute_resolved_by uuid,
    dispute_resolution_notes text,
    address_revealed_at timestamp with time zone,
    address_revealed_to uuid,
    attendance_confirmed_at timestamp with time zone,
    bid_count integer DEFAULT 0 NOT NULL,
    max_bids integer DEFAULT 10 NOT NULL,
    media_urls text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone,
    deleted_at timestamp with time zone,
    category character varying(100),
    subcategory character varying(100),
    priority character varying(20) DEFAULT 'normal'::character varying,
    scheduled_time_start time without time zone,
    scheduled_time_end time without time zone,
    estimated_duration_hours numeric(5,2),
    actual_duration_hours numeric(5,2),
    assigned_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancellation_reason text,
    poster_confirmed boolean DEFAULT false,
    helper_confirmed boolean DEFAULT false,
    transaction_mode text DEFAULT 'direct'::text NOT NULL,
    tier3_requested_by_customer boolean DEFAULT false NOT NULL,
    tier3_accepted_by_helper boolean DEFAULT false NOT NULL,
    estimate_acknowledged_by_customer boolean DEFAULT false NOT NULL,
    estimate_acknowledged_by_helper boolean DEFAULT false NOT NULL,
    scope_acknowledged_by_customer boolean DEFAULT false NOT NULL,
    scope_acknowledged_by_helper boolean DEFAULT false NOT NULL,
    waiver_acknowledged_by_customer boolean DEFAULT false NOT NULL,
    waiver_acknowledged_by_helper boolean DEFAULT false NOT NULL,
    best_practice_warning_shown boolean DEFAULT false NOT NULL,
    budget_type character varying(20) DEFAULT 'open'::character varying,
    urgency character varying(20) DEFAULT 'flexible'::character varying,
    site_access character varying(30) DEFAULT 'easy'::character varying,
    job_type_label character varying(30) DEFAULT 'one_time'::character varying,
    notes text,
    draft_saved_at timestamp with time zone,
    held_for_helper_id uuid,
    held_at timestamp with time zone,
    hold_expires_at timestamp with time zone,
    planned_need_id integer,
    scheduled_time timestamp with time zone,
    recurrence character varying(50),
    preferred_helper_id uuid,
    preferred_helper_name character varying(255),
    private_notes text,
    required_skills jsonb DEFAULT '[]'::jsonb,
    skill_ids integer[] DEFAULT '{}'::integer[],
    requirements jsonb DEFAULT '[]'::jsonb,
    scheduled_date date,
    location_country character varying(100),
    final_price numeric(10,2),
    currency_code character(3) DEFAULT 'USD'::bpchar NOT NULL,
    budget_min_cents integer,
    budget_max_cents integer,
    final_price_cents integer,
    job_value_cents integer,
    customer_total_cents integer,
    helper_payout_cents integer,
    platform_fee_cents integer,
    protection_fee_cents integer,
    broker_fee_cents integer,
    payout_status character varying(24) DEFAULT 'not_ready'::character varying NOT NULL,
    payout_available_at timestamp with time zone,
    paid_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    material_edit_count integer DEFAULT 0 NOT NULL,
    last_material_edit_at timestamp with time zone,
    scheduled_precision character varying(10),
    search_document tsvector,
    payment_rail public.job_payment_rail,
    payment_rail_locked_at timestamp with time zone,
    settlement_currency character(3),
    location_country_code character(2),
    timezone character varying(64),
    offline_ack_at timestamp with time zone,
    accepted_at timestamp with time zone,
    completion_requested_at timestamp with time zone,
    completion_requested_by uuid,
    expiry_warning_sent_at timestamp with time zone,
    source_booking_request_id uuid,
    source_booking_deposit_cents integer,
    arrived_at timestamp with time zone,
    no_show_at timestamp with time zone,
    no_show_by uuid,
    no_show_reason character varying(500),
    change_request_reason text,
    change_requested_at timestamp with time zone,
    change_requested_by uuid,
    property_id uuid,
    site_contact_name character varying(200),
    site_contact_phone character varying(40),
    site_contact_user_id uuid,
    recipient_user_id uuid,
    recipient_name character varying(200),
    recipient_phone character varying(40),
    aftercare_instructions text,
    parent_job_id uuid,
    no_show_subject_id uuid,
    bonus_paid_minor bigint,
    bonus_spend_reference character varying(200),
    CONSTRAINT chk_job_not_cancelled_after_complete CHECK ((NOT ((status = 'cancelled'::public.job_status) AND (completed_at IS NOT NULL)))),
    CONSTRAINT chk_job_not_completed_after_cancel CHECK ((NOT ((status = 'completed'::public.job_status) AND (cancelled_at IS NOT NULL)))),
    CONSTRAINT chk_jobs_scheduled_precision CHECK (((scheduled_precision IS NULL) OR ((scheduled_precision)::text = ANY ((ARRAY['date'::character varying, 'datetime'::character varying])::text[])))),
    CONSTRAINT chk_jobs_version_positive CHECK (((version >= 1) AND (revision >= 1))),
    CONSTRAINT jobs_bonus_paid_minor_check CHECK (((bonus_paid_minor IS NULL) OR (bonus_paid_minor >= 0))),
    CONSTRAINT jobs_currency_code_iso4217 CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT jobs_location_country_code_iso CHECK (((location_country_code IS NULL) OR (location_country_code ~ '^[A-Z]{2}$'::text))),
    CONSTRAINT jobs_money_cents_nonnegative CHECK ((((budget_min_cents IS NULL) OR (budget_min_cents >= 0)) AND ((budget_max_cents IS NULL) OR (budget_max_cents >= 0)) AND ((final_price_cents IS NULL) OR (final_price_cents >= 0)) AND ((job_value_cents IS NULL) OR (job_value_cents >= 0)) AND ((customer_total_cents IS NULL) OR (customer_total_cents >= 0)) AND ((helper_payout_cents IS NULL) OR (helper_payout_cents >= 0)) AND ((platform_fee_cents IS NULL) OR (platform_fee_cents >= 0)) AND ((protection_fee_cents IS NULL) OR (protection_fee_cents >= 0)) AND ((broker_fee_cents IS NULL) OR (broker_fee_cents >= 0)))),
    CONSTRAINT jobs_payout_status_check CHECK (((payout_status)::text = ANY ((ARRAY['not_ready'::character varying, 'earned'::character varying, 'pending'::character varying, 'processing'::character varying, 'paid'::character varying, 'failed'::character varying, 'reversed'::character varying, 'cancelled'::character varying])::text[]))),
    CONSTRAINT jobs_required_skills_check CHECK ((jsonb_typeof(required_skills) = 'array'::text)),
    CONSTRAINT jobs_settlement_currency_iso CHECK (((settlement_currency IS NULL) OR (settlement_currency ~ '^[A-Z]{3}$'::text))),
    CONSTRAINT jobs_source_booking_deposit_cents_check CHECK (((source_booking_deposit_cents IS NULL) OR (source_booking_deposit_cents >= 0))),
    CONSTRAINT jobs_transaction_mode_check CHECK ((transaction_mode = ANY (ARRAY['direct'::text, 'guided_protected'::text])))
);


ALTER TABLE public.jobs OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN jobs.location_state; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.jobs.location_state IS 'Full state/region name (e.g., "Texas", "California"), not 2-letter abbreviation';


--
-- Name: COLUMN jobs.required_skills; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.jobs.required_skills IS 'Array of {id, name, min_years_experience, is_required} objects';


--
-- Name: COLUMN jobs.skill_ids; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.jobs.skill_ids IS 'Array of skill_lookup.id values for efficient filtering; mirrors required_skills[].id';


--
-- Name: customer_cancellation_stats; Type: MATERIALIZED VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE MATERIALIZED VIEW public.customer_cancellation_stats AS
 SELECT client_id,
    count(*) FILTER (WHERE (status = 'cancelled'::public.job_status)) AS cancellations_total,
    count(*) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (created_at > (now() - '6 mons'::interval)))) AS cancellations_6m,
    count(*) AS total_jobs_posted,
    count(*) FILTER (WHERE (created_at > (now() - '6 mons'::interval))) AS jobs_posted_6m,
    round(((100.0 * (count(*) FILTER (WHERE (status = 'cancelled'::public.job_status)))::numeric) / (NULLIF(count(*), 0))::numeric), 1) AS cancellation_rate_percent,
    round(((100.0 * (count(*) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (created_at > (now() - '6 mons'::interval)))))::numeric) / (NULLIF(count(*) FILTER (WHERE (created_at > (now() - '6 mons'::interval))), 0))::numeric), 1) AS cancellation_rate_6m_percent,
    round(avg(EXTRACT(day FROM (cancelled_at - created_at))) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (cancelled_at IS NOT NULL))), 1) AS avg_days_before_cancel,
    min(created_at) AS first_job_posted,
    max(created_at) AS last_job_posted,
    max(cancelled_at) AS last_cancellation,
    count(*) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (scheduled_date IS NOT NULL) AND (cancelled_at IS NOT NULL) AND (cancelled_at > (scheduled_date - '24:00:00'::interval)))) AS cancellations_within_24h_of_start,
    count(*) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (scheduled_date IS NOT NULL) AND (cancelled_at IS NOT NULL) AND ((cancelled_at > (scheduled_date - '7 days'::interval)) AND (cancelled_at <= (scheduled_date - '24:00:00'::interval))))) AS cancellations_1_to_7_days_before,
    count(*) FILTER (WHERE ((status = 'cancelled'::public.job_status) AND (scheduled_date IS NOT NULL) AND (cancelled_at IS NOT NULL) AND (cancelled_at <= (scheduled_date - '7 days'::interval)))) AS cancellations_7plus_days_before
   FROM public.jobs j
  WHERE (deleted_at IS NULL)
  GROUP BY client_id
  WITH NO DATA;


ALTER MATERIALIZED VIEW public.customer_cancellation_stats OWNER TO baseline_fixture_owner;

--
-- Name: customer_cohort_stats; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_cohort_stats (
    country character varying(2) NOT NULL,
    cohort_month date NOT NULL,
    stage character varying(20) NOT NULL,
    customers integer NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_cohort_stats_customers_check CHECK ((customers >= 0))
);


ALTER TABLE public.customer_cohort_stats OWNER TO baseline_fixture_owner;

--
-- Name: customer_event_inbox; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_event_inbox (
    id bigint NOT NULL,
    customer_id uuid NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    source character varying(40) NOT NULL,
    event_type character varying(120) NOT NULL,
    actor_type character varying(20) NOT NULL,
    actor_id uuid,
    entity_type character varying(60),
    entity_id character varying(160),
    changes jsonb DEFAULT '{}'::jsonb NOT NULL,
    dedupe_key character varying(255) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.customer_event_inbox OWNER TO baseline_fixture_owner;

--
-- Name: customer_event_inbox_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.customer_event_inbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customer_event_inbox_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: customer_event_inbox_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.customer_event_inbox_id_seq OWNED BY public.customer_event_inbox.id;


--
-- Name: customer_event_ingest_cursors; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_event_ingest_cursors (
    source character varying(40) NOT NULL,
    last_key text,
    completed_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.customer_event_ingest_cursors OWNER TO baseline_fixture_owner;

--
-- Name: customer_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_events (
    id bigint NOT NULL,
    customer_id uuid NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    source character varying(40) NOT NULL,
    event_type character varying(120) NOT NULL,
    actor_type character varying(20) NOT NULL,
    actor_id uuid,
    entity_type character varying(60),
    entity_id character varying(160),
    changes jsonb DEFAULT '{}'::jsonb NOT NULL,
    dedupe_key character varying(255) NOT NULL,
    previous_hash character(64),
    event_hash character(64) NOT NULL,
    CONSTRAINT customer_events_actor_type_check CHECK (((actor_type)::text = ANY ((ARRAY['admin'::character varying, 'customer'::character varying, 'system'::character varying, 'business'::character varying])::text[]))),
    CONSTRAINT customer_events_changes_check CHECK (((jsonb_typeof(changes) = 'object'::text) AND (pg_column_size(changes) <= 16384)))
);


ALTER TABLE public.customer_events OWNER TO baseline_fixture_owner;

--
-- Name: customer_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.customer_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customer_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: customer_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.customer_events_id_seq OWNED BY public.customer_events.id;


--
-- Name: customer_health_scores; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_health_scores (
    customer_id uuid NOT NULL,
    model_version character varying(40) NOT NULL,
    churn_score smallint NOT NULL,
    payment_score smallint NOT NULL,
    support_score smallint NOT NULL,
    churn_band character varying(10) NOT NULL,
    payment_band character varying(10) NOT NULL,
    support_band character varying(10) NOT NULL,
    factors jsonb NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_health_scores_churn_band_check CHECK (((churn_band)::text = ANY ((ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying])::text[]))),
    CONSTRAINT customer_health_scores_churn_score_check CHECK (((churn_score >= 0) AND (churn_score <= 100))),
    CONSTRAINT customer_health_scores_factors_object CHECK ((jsonb_typeof(factors) = 'object'::text)),
    CONSTRAINT customer_health_scores_payment_band_check CHECK (((payment_band)::text = ANY ((ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying])::text[]))),
    CONSTRAINT customer_health_scores_payment_score_check CHECK (((payment_score >= 0) AND (payment_score <= 100))),
    CONSTRAINT customer_health_scores_support_band_check CHECK (((support_band)::text = ANY ((ARRAY['low'::character varying, 'medium'::character varying, 'high'::character varying])::text[]))),
    CONSTRAINT customer_health_scores_support_score_check CHECK (((support_score >= 0) AND (support_score <= 100)))
);


ALTER TABLE public.customer_health_scores OWNER TO baseline_fixture_owner;

--
-- Name: customer_identity_signals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_identity_signals (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    kind character varying(10) NOT NULL,
    value_hash character(64) NOT NULL,
    source character varying(40) NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_identity_signals_kind_check CHECK (((kind)::text = ANY ((ARRAY['device'::character varying, 'card'::character varying, 'bank'::character varying, 'address'::character varying])::text[]))),
    CONSTRAINT customer_identity_signals_value_hash_check CHECK ((value_hash ~ '^[0-9a-f]{64}$'::text))
);


ALTER TABLE public.customer_identity_signals OWNER TO baseline_fixture_owner;

--
-- Name: customer_identity_signals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.customer_identity_signals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customer_identity_signals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: customer_identity_signals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.customer_identity_signals_id_seq OWNED BY public.customer_identity_signals.id;


--
-- Name: customer_lifecycle; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_lifecycle (
    customer_id uuid NOT NULL,
    model_version character varying(40) NOT NULL,
    stage character varying(20) NOT NULL,
    country character varying(2) NOT NULL,
    cohort_month date NOT NULL,
    first_transaction_at timestamp with time zone,
    last_transaction_at timestamp with time zone,
    transactions_90d integer DEFAULT 0 NOT NULL,
    stage_since timestamp with time zone DEFAULT now() NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_lifecycle_month CHECK ((cohort_month = (date_trunc('month'::text, (cohort_month)::timestamp with time zone))::date)),
    CONSTRAINT customer_lifecycle_stage_check CHECK (((stage)::text = ANY ((ARRAY['new'::character varying, 'never_activated'::character varying, 'active'::character varying, 'lapsing'::character varying, 'dormant'::character varying, 'closed'::character varying])::text[]))),
    CONSTRAINT customer_lifecycle_transactions_90d_check CHECK ((transactions_90d >= 0))
);


ALTER TABLE public.customer_lifecycle OWNER TO baseline_fixture_owner;

--
-- Name: customer_link_reviews; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_link_reviews (
    id bigint NOT NULL,
    user_a uuid NOT NULL,
    user_b uuid NOT NULL,
    score numeric(4,3) NOT NULL,
    signal_kinds text[] DEFAULT '{}'::text[] NOT NULL,
    status character varying(30) DEFAULT 'in_review'::character varying NOT NULL,
    checklist jsonb DEFAULT '{}'::jsonb NOT NULL,
    opened_by uuid NOT NULL,
    proposed_by uuid,
    proposed_at timestamp with time zone,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_reason character varying(500),
    revision integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_link_reviews_checklist_check CHECK ((jsonb_typeof(checklist) = 'object'::text)),
    CONSTRAINT customer_link_reviews_ordered CHECK ((user_a < user_b)),
    CONSTRAINT customer_link_reviews_score_check CHECK (((score >= (0)::numeric) AND (score <= (1)::numeric))),
    CONSTRAINT customer_link_reviews_status_check CHECK (((status)::text = ANY ((ARRAY['in_review'::character varying, 'awaiting_second_review'::character varying, 'confirmed_duplicate'::character varying, 'confirmed_distinct'::character varying, 'dismissed'::character varying])::text[]))),
    CONSTRAINT customer_link_reviews_two_admins CHECK ((((status)::text <> 'confirmed_duplicate'::text) OR ((proposed_by IS NOT NULL) AND (decided_by IS NOT NULL) AND (proposed_by <> decided_by))))
);


ALTER TABLE public.customer_link_reviews OWNER TO baseline_fixture_owner;

--
-- Name: customer_link_reviews_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.customer_link_reviews_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customer_link_reviews_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: customer_link_reviews_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.customer_link_reviews_id_seq OWNED BY public.customer_link_reviews.id;


--
-- Name: customer_offers; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_offers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    customer_id uuid,
    offer_type character varying(50) NOT NULL,
    discount_percent integer,
    discount_cents bigint,
    max_uses integer,
    times_used integer DEFAULT 0,
    valid_from date NOT NULL,
    valid_until date NOT NULL,
    is_active boolean DEFAULT true,
    apply_to_services uuid[],
    created_by_id uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT customer_offers_offer_type_check CHECK (((offer_type)::text = ANY ((ARRAY['loyalty_discount'::character varying, 'referral_bonus'::character varying, 'reactivation'::character varying, 'anniversary'::character varying, 'custom'::character varying])::text[]))),
    CONSTRAINT offer_applies_to_customer_or_all CHECK (((customer_id IS NOT NULL) OR ((offer_type)::text = ANY ((ARRAY['loyalty_discount'::character varying, 'reactivation'::character varying])::text[]))))
);


ALTER TABLE public.customer_offers OWNER TO baseline_fixture_owner;

--
-- Name: customer_outbound_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_outbound_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    admin_id uuid NOT NULL,
    channel character varying(10) NOT NULL,
    template_key character varying(60),
    language character varying(5) NOT NULL,
    subject character varying(200),
    body text,
    body_hash character(64) NOT NULL,
    body_preview character varying(40) NOT NULL,
    recipient_masked character varying(80) NOT NULL,
    status character varying(12) NOT NULL,
    status_reason character varying(60),
    outbox_id uuid,
    client_message_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    erased_at timestamp with time zone,
    CONSTRAINT customer_outbound_messages_body_rule CHECK ((((erased_at IS NOT NULL) AND (body IS NULL) AND (subject IS NULL)) OR ((erased_at IS NULL) AND ((((channel)::text = 'email'::text) AND (body IS NOT NULL) AND (subject IS NOT NULL)) OR (((channel)::text = 'sms'::text) AND (body IS NULL)))))),
    CONSTRAINT customer_outbound_messages_channel_check CHECK (((channel)::text = ANY ((ARRAY['email'::character varying, 'sms'::character varying])::text[]))),
    CONSTRAINT customer_outbound_messages_language_check CHECK (((language)::text = ANY ((ARRAY['en'::character varying, 'es'::character varying, 'fr'::character varying, 'ht'::character varying, 'ar'::character varying])::text[]))),
    CONSTRAINT customer_outbound_messages_status_check CHECK (((status)::text = ANY ((ARRAY['queued'::character varying, 'sent'::character varying, 'not_sent'::character varying])::text[])))
);


ALTER TABLE public.customer_outbound_messages OWNER TO baseline_fixture_owner;

--
-- Name: customer_playbook_run_steps; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_playbook_run_steps (
    run_id bigint NOT NULL,
    step_key character varying(60) NOT NULL,
    "position" smallint NOT NULL,
    kind character varying(20) NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    result jsonb DEFAULT '{}'::jsonb NOT NULL,
    note text,
    actor_id uuid,
    completed_at timestamp with time zone,
    CONSTRAINT customer_playbook_money_never_done CHECK ((((kind)::text <> 'money_handoff'::text) OR ((status)::text = ANY ((ARRAY['pending'::character varying, 'handed_off'::character varying, 'skipped'::character varying])::text[])))),
    CONSTRAINT customer_playbook_run_steps_kind_check CHECK (((kind)::text = ANY ((ARRAY['check'::character varying, 'safe_action'::character varying, 'manual'::character varying, 'money_handoff'::character varying])::text[]))),
    CONSTRAINT customer_playbook_run_steps_note_check CHECK (((note IS NULL) OR (char_length(note) <= 1000))),
    CONSTRAINT customer_playbook_run_steps_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'done'::character varying, 'failed'::character varying, 'skipped'::character varying, 'handed_off'::character varying])::text[])))
);


ALTER TABLE public.customer_playbook_run_steps OWNER TO baseline_fixture_owner;

--
-- Name: customer_playbook_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_playbook_runs (
    id bigint NOT NULL,
    customer_id uuid NOT NULL,
    playbook_key character varying(60) NOT NULL,
    playbook_version integer NOT NULL,
    status character varying(20) DEFAULT 'open'::character varying NOT NULL,
    started_by uuid NOT NULL,
    client_request_id uuid NOT NULL,
    closed_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    CONSTRAINT customer_playbook_runs_playbook_version_check CHECK ((playbook_version > 0)),
    CONSTRAINT customer_playbook_runs_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.customer_playbook_runs OWNER TO baseline_fixture_owner;

--
-- Name: customer_playbook_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.customer_playbook_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.customer_playbook_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: customer_playbook_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.customer_playbook_runs_id_seq OWNED BY public.customer_playbook_runs.id;


--
-- Name: customer_policy_acceptance; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_policy_acceptance (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    policy_id uuid NOT NULL,
    accepted_at timestamp with time zone NOT NULL,
    ip_address character varying(50),
    user_agent character varying(500),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.customer_policy_acceptance OWNER TO baseline_fixture_owner;

--
-- Name: customer_policy_ip_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_policy_ip_private (
    acceptance_id uuid NOT NULL,
    ip_address_encrypted text NOT NULL
);


ALTER TABLE public.customer_policy_ip_private OWNER TO baseline_fixture_owner;

--
-- Name: customer_saved_locations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.customer_saved_locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    label character varying(100) NOT NULL,
    address text NOT NULL,
    entry_instructions text,
    is_default boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    shared_with_household boolean DEFAULT false NOT NULL,
    entry_preset character varying(30),
    private_notes text,
    is_archived boolean DEFAULT false NOT NULL,
    label_encrypted text,
    address_encrypted text,
    entry_instructions_encrypted text,
    private_notes_encrypted text,
    entry_instructions_present boolean,
    private_notes_present boolean,
    location_encryption_version smallint,
    CONSTRAINT customer_saved_locations_entry_preset_check CHECK (((entry_preset IS NULL) OR ((entry_preset)::text = ANY ((ARRAY['gate_code'::character varying, 'parking'::character varying, 'pets'::character varying, 'stairs'::character varying, 'key_location'::character varying, 'none'::character varying])::text[])))),
    CONSTRAINT saved_location_envelope_consistent CHECK ((((location_encryption_version IS NULL) AND (label_encrypted IS NULL) AND (address_encrypted IS NULL) AND (entry_instructions_encrypted IS NULL) AND (private_notes_encrypted IS NULL) AND (entry_instructions_present IS NULL) AND (private_notes_present IS NULL)) OR ((NOT (location_encryption_version IS DISTINCT FROM 2)) AND (label_encrypted IS NOT NULL) AND (address_encrypted IS NOT NULL) AND (entry_instructions_present IS NOT NULL) AND (private_notes_present IS NOT NULL) AND (entry_instructions_encrypted IS NOT NULL) AND (private_notes_encrypted IS NOT NULL) AND (entry_instructions_present = (entry_instructions IS NOT NULL)) AND (private_notes_present = (private_notes IS NOT NULL)))))
);


ALTER TABLE public.customer_saved_locations OWNER TO baseline_fixture_owner;

--
-- Name: delegation_grants; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delegation_grants (
    id bigint NOT NULL,
    grantor_admin_id uuid NOT NULL,
    grantee_admin_id uuid NOT NULL,
    scopes text[] NOT NULL,
    reason text,
    status text DEFAULT 'active'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by uuid,
    revoked_at timestamp with time zone,
    revoked_by uuid,
    revoke_reason text,
    CONSTRAINT delegation_grants_no_self_grant CHECK ((grantor_admin_id <> grantee_admin_id)),
    CONSTRAINT delegation_grants_scopes_bounded CHECK (((cardinality(scopes) >= 1) AND (cardinality(scopes) <= 20))),
    CONSTRAINT delegation_grants_status_check CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text, 'expired'::text])))
);


ALTER TABLE public.delegation_grants OWNER TO baseline_fixture_owner;

--
-- Name: delegation_grants_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delegation_grants_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delegation_grants_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delegation_grants_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delegation_grants_id_seq OWNED BY public.delegation_grants.id;


--
-- Name: delivery_action_idempotency; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_action_idempotency (
    delivery_job_id bigint NOT NULL,
    actor_user_id uuid NOT NULL,
    action character varying(48) NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    request_hash character(64) NOT NULL,
    response_snapshot jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.delivery_action_idempotency OWNER TO baseline_fixture_owner;

--
-- Name: delivery_activity; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_activity (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    actor_user_id uuid,
    event_type character varying(64) NOT NULL,
    customer_visible boolean DEFAULT true NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.delivery_activity OWNER TO baseline_fixture_owner;

--
-- Name: delivery_activity_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_activity_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_activity_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_activity_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_activity_id_seq OWNED BY public.delivery_activity.id;


--
-- Name: delivery_assignment_reservations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_assignment_reservations (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    driver_user_id uuid,
    vehicle_id bigint,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_assignment_reservations_check CHECK ((ends_at > starts_at)),
    CONSTRAINT delivery_assignment_reservations_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'released'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.delivery_assignment_reservations OWNER TO baseline_fixture_owner;

--
-- Name: delivery_assignment_reservations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_assignment_reservations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_assignment_reservations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_assignment_reservations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_assignment_reservations_id_seq OWNED BY public.delivery_assignment_reservations.id;


--
-- Name: delivery_device_transfer_strands; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_device_transfer_strands (
    id bigint NOT NULL,
    driver_user_id uuid NOT NULL,
    old_device_id bigint NOT NULL,
    new_device_id bigint,
    delivery_job_id bigint NOT NULL,
    job_reference text,
    queued_actions integer DEFAULT 0 NOT NULL,
    unsynced_points integer DEFAULT 0 NOT NULL,
    source text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reconcile_note text,
    reconciled_by_user_id uuid,
    reconciled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_device_transfer_strands_queued_actions_check CHECK ((queued_actions >= 0)),
    CONSTRAINT delivery_device_transfer_strands_source_check CHECK ((source = ANY (ARRAY['transfer'::text, 'lost'::text]))),
    CONSTRAINT delivery_device_transfer_strands_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'reconciled'::text]))),
    CONSTRAINT delivery_device_transfer_strands_unsynced_points_check CHECK ((unsynced_points >= 0))
);


ALTER TABLE public.delivery_device_transfer_strands OWNER TO baseline_fixture_owner;

--
-- Name: delivery_device_transfer_strands_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.delivery_device_transfer_strands ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.delivery_device_transfer_strands_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: delivery_dispatch_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_dispatch_attempts (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    source character varying(24) NOT NULL,
    driver_user_id uuid,
    vehicle_id bigint,
    action character varying(32) NOT NULL,
    reason text,
    actor_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_dispatch_attempts_source_check CHECK (((source)::text = ANY ((ARRAY['internal'::character varying, 'marketplace'::character varying])::text[])))
);


ALTER TABLE public.delivery_dispatch_attempts OWNER TO baseline_fixture_owner;

--
-- Name: delivery_dispatch_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_dispatch_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_dispatch_attempts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_dispatch_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_dispatch_attempts_id_seq OWNED BY public.delivery_dispatch_attempts.id;


--
-- Name: delivery_driver_disputes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_driver_disputes (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    payout_id bigint,
    driver_user_id uuid NOT NULL,
    subject character varying(32) NOT NULL,
    description text NOT NULL,
    status character varying(24) DEFAULT 'open'::character varying NOT NULL,
    support_ticket_id uuid,
    resolution text,
    resolved_by_user_id uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_driver_disputes_description_check CHECK ((btrim(description) <> ''::text)),
    CONSTRAINT delivery_driver_disputes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'under_review'::character varying, 'resolved'::character varying])::text[]))),
    CONSTRAINT delivery_driver_disputes_subject_check CHECK (((subject)::text = ANY ((ARRAY['payout_amount'::character varying, 'assignment_facts'::character varying, 'rating'::character varying])::text[])))
);


ALTER TABLE public.delivery_driver_disputes OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_disputes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_driver_disputes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_driver_disputes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_disputes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_driver_disputes_id_seq OWNED BY public.delivery_driver_disputes.id;


--
-- Name: delivery_driver_payout_external_evidence; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_driver_payout_external_evidence (
    id bigint NOT NULL,
    payout_id bigint NOT NULL,
    method character varying(24) NOT NULL,
    destination character varying(200) NOT NULL,
    reference character varying(200) NOT NULL,
    note text,
    status character varying(24) DEFAULT 'pending_attestation'::character varying NOT NULL,
    recorded_by_user_id uuid NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    attested_by_user_id uuid,
    attested_at timestamp with time zone,
    withdrawn_by_user_id uuid,
    withdrawn_at timestamp with time zone,
    amount_cents bigint,
    CONSTRAINT delivery_driver_payout_external_evidence_amount_cents_check CHECK (((amount_cents IS NULL) OR (amount_cents > 0))),
    CONSTRAINT delivery_driver_payout_external_evidence_attestor_ck CHECK (((((status)::text = 'attested'::text) AND (attested_by_user_id IS NOT NULL) AND (attested_by_user_id <> recorded_by_user_id) AND (attested_at IS NOT NULL)) OR (((status)::text <> 'attested'::text) AND (attested_by_user_id IS NULL)))),
    CONSTRAINT delivery_driver_payout_external_evidence_destination_check CHECK ((btrim((destination)::text) <> ''::text)),
    CONSTRAINT delivery_driver_payout_external_evidence_method_check CHECK (((method)::text = ANY ((ARRAY['bank'::character varying, 'venmo'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT delivery_driver_payout_external_evidence_reference_check CHECK ((btrim((reference)::text) <> ''::text)),
    CONSTRAINT delivery_driver_payout_external_evidence_status_check CHECK (((status)::text = ANY ((ARRAY['pending_attestation'::character varying, 'attested'::character varying, 'withdrawn'::character varying])::text[])))
);


ALTER TABLE public.delivery_driver_payout_external_evidence OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_payout_external_evidence_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_driver_payout_external_evidence_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_driver_payout_external_evidence_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_payout_external_evidence_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_driver_payout_external_evidence_id_seq OWNED BY public.delivery_driver_payout_external_evidence.id;


--
-- Name: delivery_driver_payouts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_driver_payouts (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    driver_user_id uuid NOT NULL,
    payout_cents integer NOT NULL,
    status character varying(24) DEFAULT 'accrued'::character varying NOT NULL,
    note text,
    approved_by_user_id uuid,
    approved_at timestamp with time zone,
    paid_at timestamp with time zone,
    paid_by_user_id uuid,
    payment_reference character varying(200),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    stripe_destination_account_id character varying(255),
    voided_at timestamp with time zone,
    voided_by_user_id uuid,
    void_reason text,
    CONSTRAINT delivery_driver_payouts_paid_reference_ck CHECK ((((status)::text <> 'paid'::text) OR ((payment_reference IS NOT NULL) AND (btrim((payment_reference)::text) <> ''::text)))),
    CONSTRAINT delivery_driver_payouts_payout_cents_check CHECK ((payout_cents > 0)),
    CONSTRAINT delivery_driver_payouts_status_check CHECK (((status)::text = ANY ((ARRAY['accrued'::character varying, 'approved'::character varying, 'paid'::character varying, 'voided'::character varying])::text[])))
);


ALTER TABLE public.delivery_driver_payouts OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_payouts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_driver_payouts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_driver_payouts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_payouts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_driver_payouts_id_seq OWNED BY public.delivery_driver_payouts.id;


--
-- Name: delivery_driver_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_driver_profiles (
    user_id uuid NOT NULL,
    approved boolean DEFAULT false NOT NULL,
    active boolean DEFAULT true NOT NULL,
    vehicle_type character varying(32),
    max_payload_lbs numeric(10,2),
    cargo_length_in numeric(10,2),
    cargo_width_in numeric(10,2),
    cargo_height_in numeric(10,2),
    equipment jsonb DEFAULT '{}'::jsonb NOT NULL,
    service_area jsonb DEFAULT '{}'::jsonb NOT NULL,
    insurance_acknowledged boolean DEFAULT false NOT NULL,
    updated_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    max_pieces integer DEFAULT 1 NOT NULL,
    fragile_supported boolean DEFAULT false NOT NULL,
    perishable_supported boolean DEFAULT false NOT NULL,
    insurance_expires_at timestamp with time zone,
    available_from timestamp with time zone,
    available_until timestamp with time zone,
    available boolean DEFAULT false NOT NULL,
    active_vehicle_id bigint,
    approval_requested_by_user_id uuid,
    approval_requested_at timestamp with time zone,
    approved_by_user_id uuid,
    approved_at timestamp with time zone,
    CONSTRAINT delivery_driver_profiles_max_pieces_check CHECK ((max_pieces > 0))
);


ALTER TABLE public.delivery_driver_profiles OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_shifts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_driver_shifts (
    id bigint NOT NULL,
    driver_user_id uuid NOT NULL,
    status character varying(24) DEFAULT 'open'::character varying NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    closeout_summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_driver_shifts_closed_ck CHECK ((((status)::text = 'open'::text) OR (ended_at IS NOT NULL))),
    CONSTRAINT delivery_driver_shifts_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'closed'::character varying])::text[])))
);


ALTER TABLE public.delivery_driver_shifts OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_shifts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_driver_shifts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_driver_shifts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_shifts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_driver_shifts_id_seq OWNED BY public.delivery_driver_shifts.id;


--
-- Name: delivery_driver_weekly_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_driver_weekly_reports (
    id bigint NOT NULL,
    driver_user_id uuid NOT NULL,
    week_start date NOT NULL,
    week_end date NOT NULL,
    timezone character varying(64) DEFAULT 'UTC'::character varying NOT NULL,
    jobs_completed integer DEFAULT 0 NOT NULL,
    jobs_cancelled integer DEFAULT 0 NOT NULL,
    distance_miles numeric(10,2) DEFAULT 0 NOT NULL,
    pieces integer DEFAULT 0 NOT NULL,
    earnings_accrued_cents integer DEFAULT 0 NOT NULL,
    earnings_paid_cents integer DEFAULT 0 NOT NULL,
    adjustments_count integer DEFAULT 0 NOT NULL,
    exceptions_count integer DEFAULT 0 NOT NULL,
    worked_minutes integer DEFAULT 0 NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_driver_weekly_reports_adjustments_count_check CHECK ((adjustments_count >= 0)),
    CONSTRAINT delivery_driver_weekly_reports_distance_miles_check CHECK ((distance_miles >= (0)::numeric)),
    CONSTRAINT delivery_driver_weekly_reports_earnings_accrued_cents_check CHECK ((earnings_accrued_cents >= 0)),
    CONSTRAINT delivery_driver_weekly_reports_earnings_paid_cents_check CHECK ((earnings_paid_cents >= 0)),
    CONSTRAINT delivery_driver_weekly_reports_exceptions_count_check CHECK ((exceptions_count >= 0)),
    CONSTRAINT delivery_driver_weekly_reports_jobs_cancelled_check CHECK ((jobs_cancelled >= 0)),
    CONSTRAINT delivery_driver_weekly_reports_jobs_completed_check CHECK ((jobs_completed >= 0)),
    CONSTRAINT delivery_driver_weekly_reports_pieces_check CHECK ((pieces >= 0)),
    CONSTRAINT delivery_driver_weekly_reports_week_ck CHECK ((week_end >= week_start)),
    CONSTRAINT delivery_driver_weekly_reports_worked_minutes_check CHECK ((worked_minutes >= 0))
);


ALTER TABLE public.delivery_driver_weekly_reports OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_weekly_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_driver_weekly_reports_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_driver_weekly_reports_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_driver_weekly_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_driver_weekly_reports_id_seq OWNED BY public.delivery_driver_weekly_reports.id;


--
-- Name: delivery_eta_snapshots; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_eta_snapshots (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    eta_at timestamp with time zone,
    source character varying(24) NOT NULL,
    confidence character varying(24) DEFAULT 'medium'::character varying NOT NULL,
    basis jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_eta_snapshots_confidence_check CHECK (((confidence)::text = ANY ((ARRAY['high'::character varying, 'medium'::character varying, 'low'::character varying, 'unavailable'::character varying])::text[]))),
    CONSTRAINT delivery_eta_snapshots_source_check CHECK (((source)::text = ANY ((ARRAY['route_estimate'::character varying, 'live_tracking'::character varying, 'provider'::character varying])::text[])))
);


ALTER TABLE public.delivery_eta_snapshots OWNER TO baseline_fixture_owner;

--
-- Name: delivery_eta_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_eta_snapshots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_eta_snapshots_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_eta_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_eta_snapshots_id_seq OWNED BY public.delivery_eta_snapshots.id;


--
-- Name: delivery_event_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_event_deliveries (
    event_id bigint NOT NULL,
    consumer character varying(80) NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    delivered_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_event_deliveries_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'processing'::character varying, 'delivered'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.delivery_event_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: delivery_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_events (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    event_type character varying(80) NOT NULL,
    event_version integer DEFAULT 1 NOT NULL,
    actor_user_id uuid,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    customer_visible boolean DEFAULT true NOT NULL
);


ALTER TABLE public.delivery_events OWNER TO baseline_fixture_owner;

--
-- Name: delivery_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_events_id_seq OWNED BY public.delivery_events.id;


--
-- Name: delivery_extras; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_extras (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    category character varying(48) NOT NULL,
    amount_cents integer NOT NULL,
    notes text NOT NULL,
    evidence_url text,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    requested_by_user_id uuid,
    reviewed_by_user_id uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    idempotency_key character varying(160),
    payment_status character varying(24) DEFAULT 'not_required'::character varying NOT NULL,
    payment_intent_id character varying(160),
    payment_idempotency_key character varying(160),
    approved_amount_cents integer,
    CONSTRAINT delivery_extras_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT delivery_extras_payment_status_ck CHECK (((payment_status)::text = ANY ((ARRAY['not_required'::character varying, 'requires_action'::character varying, 'authorized'::character varying, 'captured'::character varying, 'refunded'::character varying, 'failed'::character varying])::text[]))),
    CONSTRAINT delivery_extras_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'voided'::character varying])::text[])))
);


ALTER TABLE public.delivery_extras OWNER TO baseline_fixture_owner;

--
-- Name: delivery_extras_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_extras_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_extras_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_extras_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_extras_id_seq OWNED BY public.delivery_extras.id;


--
-- Name: delivery_geofence_observations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_geofence_observations (
    id bigint NOT NULL,
    geofence_id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    observation character varying(24) NOT NULL,
    observed_at timestamp with time zone DEFAULT now() NOT NULL,
    notified boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_geofence_observations_observation_check CHECK (((observation)::text = ANY ((ARRAY['arrival'::character varying, 'departure'::character varying])::text[])))
);


ALTER TABLE public.delivery_geofence_observations OWNER TO baseline_fixture_owner;

--
-- Name: delivery_geofence_observations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_geofence_observations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_geofence_observations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_geofence_observations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_geofence_observations_id_seq OWNED BY public.delivery_geofence_observations.id;


--
-- Name: delivery_geofences; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_geofences (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    kind character varying(24) NOT NULL,
    center_lat numeric(9,6) NOT NULL,
    center_lng numeric(9,6) NOT NULL,
    radius_meters integer DEFAULT 150 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_geofences_center_lat_check CHECK (((center_lat >= ('-90'::integer)::numeric) AND (center_lat <= (90)::numeric))),
    CONSTRAINT delivery_geofences_center_lng_check CHECK (((center_lng >= ('-180'::integer)::numeric) AND (center_lng <= (180)::numeric))),
    CONSTRAINT delivery_geofences_kind_check CHECK (((kind)::text = ANY ((ARRAY['pickup'::character varying, 'destination'::character varying])::text[]))),
    CONSTRAINT delivery_geofences_radius_meters_check CHECK ((radius_meters > 0))
);


ALTER TABLE public.delivery_geofences OWNER TO baseline_fixture_owner;

--
-- Name: delivery_geofences_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_geofences_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_geofences_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_geofences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_geofences_id_seq OWNED BY public.delivery_geofences.id;


--
-- Name: delivery_issues; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_issues (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    code character varying(64) NOT NULL,
    description text NOT NULL,
    evidence_url text,
    status character varying(24) DEFAULT 'open'::character varying NOT NULL,
    reported_by_user_id uuid,
    resolution text,
    resolved_by_user_id uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    support_ticket_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT delivery_issues_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'resolved'::character varying])::text[])))
);


ALTER TABLE public.delivery_issues OWNER TO baseline_fixture_owner;

--
-- Name: delivery_issues_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_issues_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_issues_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_issues_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_issues_id_seq OWNED BY public.delivery_issues.id;


--
-- Name: delivery_job_declines; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_job_declines (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    driver_user_id uuid NOT NULL,
    reason_code character varying(32) NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_job_declines_reason_code_check CHECK (((reason_code)::text = ANY ((ARRAY['too_far'::character varying, 'schedule_conflict'::character varying, 'capacity'::character varying, 'vehicle'::character varying, 'pay'::character varying, 'other'::character varying])::text[])))
);


ALTER TABLE public.delivery_job_declines OWNER TO baseline_fixture_owner;

--
-- Name: delivery_job_declines_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_job_declines_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_job_declines_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_job_declines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_job_declines_id_seq OWNED BY public.delivery_job_declines.id;


--
-- Name: delivery_job_item_photos; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_job_item_photos (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    delivery_job_id bigint NOT NULL,
    owner_user_id uuid NOT NULL,
    object_key text NOT NULL,
    content_type text NOT NULL,
    size_bytes integer NOT NULL,
    sha256 character(64) NOT NULL,
    scan_status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_job_item_photos_content_type_check CHECK ((content_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text]))),
    CONSTRAINT delivery_job_item_photos_scan_status_check CHECK ((scan_status = 'clean'::text)),
    CONSTRAINT delivery_job_item_photos_size_bytes_check CHECK (((size_bytes > 0) AND (size_bytes <= 10485760)))
);


ALTER TABLE public.delivery_job_item_photos OWNER TO baseline_fixture_owner;

--
-- Name: delivery_job_piece_conditions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_job_piece_conditions (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    piece_index integer NOT NULL,
    acknowledged boolean DEFAULT true NOT NULL,
    note text,
    acknowledged_by_user_id uuid NOT NULL,
    acknowledged_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_job_piece_conditions_piece_index_check CHECK ((piece_index >= 1))
);


ALTER TABLE public.delivery_job_piece_conditions OWNER TO baseline_fixture_owner;

--
-- Name: delivery_job_piece_conditions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_job_piece_conditions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_job_piece_conditions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_job_piece_conditions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_job_piece_conditions_id_seq OWNED BY public.delivery_job_piece_conditions.id;


--
-- Name: delivery_job_stops; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_job_stops (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    stop_order integer NOT NULL,
    stop_type character varying(16) NOT NULL,
    address text,
    city character varying(120),
    state character varying(120),
    country character varying(3),
    lat numeric(9,6),
    lng numeric(9,6),
    contact_name character varying(160),
    contact_phone character varying(40),
    instructions text,
    window_start timestamp with time zone,
    window_end timestamp with time zone,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    completed_at timestamp with time zone,
    completed_by_user_id uuid,
    window_closing_notice_sent_at timestamp with time zone,
    window_expired_notice_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    confirmed_pieces integer,
    pieces_mismatch boolean DEFAULT false NOT NULL,
    condition_acknowledged boolean DEFAULT false NOT NULL,
    condition_note text,
    condition_acknowledged_at timestamp with time zone,
    condition_acknowledged_by_user_id uuid,
    driver_note text,
    driver_note_updated_at timestamp with time zone,
    driver_note_updated_by_user_id uuid,
    is_core boolean DEFAULT false NOT NULL,
    CONSTRAINT delivery_job_stops_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'completed'::character varying, 'skipped'::character varying])::text[]))),
    CONSTRAINT delivery_job_stops_stop_order_check CHECK ((stop_order >= 1)),
    CONSTRAINT delivery_job_stops_stop_type_check CHECK (((stop_type)::text = ANY ((ARRAY['pickup'::character varying, 'dropoff'::character varying])::text[])))
);


ALTER TABLE public.delivery_job_stops OWNER TO baseline_fixture_owner;

--
-- Name: delivery_job_stops_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_job_stops_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_job_stops_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_job_stops_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_job_stops_id_seq OWNED BY public.delivery_job_stops.id;


--
-- Name: delivery_jobs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_jobs (
    id bigint NOT NULL,
    reference character varying(40) NOT NULL,
    customer_user_id uuid NOT NULL,
    helper_user_id uuid,
    status public.local_delivery_status DEFAULT 'posted'::public.local_delivery_status NOT NULL,
    origin_address text NOT NULL,
    origin_city character varying(120),
    origin_state character varying(120),
    origin_country character varying(3),
    origin_lat numeric(9,6) NOT NULL,
    origin_lng numeric(9,6) NOT NULL,
    destination_address text NOT NULL,
    destination_city character varying(120),
    destination_state character varying(120),
    destination_country character varying(3),
    destination_lat numeric(9,6) NOT NULL,
    destination_lng numeric(9,6) NOT NULL,
    distance_miles numeric(10,2) NOT NULL,
    duration_minutes integer,
    package_type character varying(20) NOT NULL,
    weight_lbs numeric(10,2) DEFAULT 0 NOT NULL,
    service_level character varying(20) DEFAULT 'standard'::character varying NOT NULL,
    notes text,
    price_snapshot jsonb NOT NULL,
    customer_total_cents integer NOT NULL,
    driver_payout_cents integer NOT NULL,
    quote_expires_at timestamp with time zone,
    assigned_at timestamp with time zone,
    picked_up_at timestamp with time zone,
    delivered_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    pieces integer DEFAULT 1 NOT NULL,
    package_length_in numeric(10,2),
    package_width_in numeric(10,2),
    package_height_in numeric(10,2),
    contents_category character varying(80) DEFAULT 'general'::character varying NOT NULL,
    declared_value_cents integer DEFAULT 0 NOT NULL,
    fragile boolean DEFAULT false NOT NULL,
    perishable boolean DEFAULT false NOT NULL,
    hazmat_declared boolean DEFAULT false NOT NULL,
    origin_contact_name character varying(160),
    origin_contact_phone character varying(40),
    origin_contact_company character varying(160),
    origin_instructions text,
    destination_contact_name character varying(160),
    destination_contact_phone character varying(40),
    destination_contact_company character varying(160),
    destination_instructions text,
    pickup_window_start timestamp with time zone,
    pickup_window_end timestamp with time zone,
    delivery_window_start timestamp with time zone,
    delivery_window_end timestamp with time zone,
    handling_requirements jsonb DEFAULT '{}'::jsonb NOT NULL,
    proof_preference character varying(32) DEFAULT 'recipient_confirmation'::character varying NOT NULL,
    fulfillment_source character varying(24) DEFAULT 'marketplace'::character varying NOT NULL,
    dispatch_state character varying(32) DEFAULT 'marketplace_posted'::character varying NOT NULL,
    internal_driver_user_id uuid,
    vehicle_id bigint,
    assigned_by_user_id uuid,
    internal_assigned_at timestamp with time zone,
    marketplace_released_at timestamp with time zone,
    marketplace_release_reason text,
    marketplace_released_by_user_id uuid,
    estimated_arrival_at timestamp with time zone,
    exception_code character varying(64),
    cancellation_reason text,
    client_request_id character varying(120),
    quote_id bigint,
    quote_version integer DEFAULT 1 NOT NULL,
    quote_accepted_at timestamp with time zone,
    quote_accepted_by_user_id uuid,
    returned_at timestamp with time zone,
    return_reason text,
    support_ticket_id bigint,
    proof_verified_at timestamp with time zone,
    proof_verified_by_user_id uuid,
    proof_pin_digest text,
    proof_pin_attempts integer DEFAULT 0 NOT NULL,
    proof_pin_locked_until timestamp with time zone,
    proof_pin_consumed_at timestamp with time zone,
    support_case_id uuid,
    eta_updated_at timestamp with time zone,
    approaching_at timestamp with time zone,
    item_description text,
    offer_expires_at timestamp with time zone,
    offer_expired_at timestamp with time zone,
    offer_expiry_notice_sent_at timestamp with time zone,
    offer_deadline_hours integer,
    pickup_confirmed_pieces integer,
    pickup_pieces_mismatch boolean DEFAULT false NOT NULL,
    pickup_confirmed_at timestamp with time zone,
    pickup_confirmed_by_user_id uuid,
    pickup_condition_acknowledged boolean DEFAULT false NOT NULL,
    pickup_condition_acknowledged_at timestamp with time zone,
    pickup_condition_acknowledged_by_user_id uuid,
    pickup_condition_note text,
    delay_escalated_at timestamp with time zone,
    CONSTRAINT delivery_jobs_coordinates_ck CHECK ((((origin_lat >= ('-90'::integer)::numeric) AND (origin_lat <= (90)::numeric)) AND ((origin_lng >= ('-180'::integer)::numeric) AND (origin_lng <= (180)::numeric)) AND ((destination_lat >= ('-90'::integer)::numeric) AND (destination_lat <= (90)::numeric)) AND ((destination_lng >= ('-180'::integer)::numeric) AND (destination_lng <= (180)::numeric)))),
    CONSTRAINT delivery_jobs_declared_value_ck CHECK ((declared_value_cents >= 0)),
    CONSTRAINT delivery_jobs_dimensions_ck CHECK ((((package_length_in IS NULL) OR (package_length_in > (0)::numeric)) AND ((package_width_in IS NULL) OR (package_width_in > (0)::numeric)) AND ((package_height_in IS NULL) OR (package_height_in > (0)::numeric)))),
    CONSTRAINT delivery_jobs_dispatch_state_ck CHECK (((dispatch_state)::text = ANY ((ARRAY['internal_review'::character varying, 'internal_assignment_attempt'::character varying, 'internal_assigned'::character varying, 'marketplace_posted'::character varying, 'assigned'::character varying, 'exception'::character varying, 'completed'::character varying, 'returned'::character varying])::text[]))),
    CONSTRAINT delivery_jobs_fulfillment_source_ck CHECK (((fulfillment_source)::text = ANY ((ARRAY['internal'::character varying, 'marketplace'::character varying])::text[]))),
    CONSTRAINT delivery_jobs_hazmat_ck CHECK ((hazmat_declared = false)),
    CONSTRAINT delivery_jobs_offer_deadline_hours_check CHECK (((offer_deadline_hours IS NULL) OR ((offer_deadline_hours >= 1) AND (offer_deadline_hours <= 168)))),
    CONSTRAINT delivery_jobs_package_type_ck CHECK (((package_type)::text = ANY ((ARRAY['small'::character varying, 'medium'::character varying, 'large'::character varying, 'oversized'::character varying])::text[]))),
    CONSTRAINT delivery_jobs_pieces_ck CHECK (((pieces > 0) AND (pieces <= 1000))),
    CONSTRAINT delivery_jobs_positive_amounts_ck CHECK (((customer_total_cents > 0) AND (driver_payout_cents > 0))),
    CONSTRAINT delivery_jobs_proof_preference_ck CHECK (((proof_preference)::text = ANY ((ARRAY['pin'::character varying, 'signature'::character varying, 'photo'::character varying, 'recipient_confirmation'::character varying])::text[]))),
    CONSTRAINT delivery_jobs_service_level_ck CHECK (((service_level)::text = ANY ((ARRAY['standard'::character varying, 'same_day'::character varying, 'rush'::character varying])::text[])))
);


ALTER TABLE public.delivery_jobs OWNER TO baseline_fixture_owner;

--
-- Name: delivery_jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_jobs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_jobs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_jobs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_jobs_id_seq OWNED BY public.delivery_jobs.id;


--
-- Name: delivery_location_points; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_location_points (
    id bigint NOT NULL,
    assignment_id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    source character varying(40) NOT NULL,
    latitude numeric(9,6) NOT NULL,
    longitude numeric(9,6) NOT NULL,
    accuracy_meters numeric(10,2),
    speed_mps numeric(10,2),
    heading_degrees numeric(6,2),
    recorded_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    sequence bigint,
    validation_state character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    validation_notes text,
    idempotency_key character varying(160),
    retention_expires_at timestamp with time zone DEFAULT (now() + '90 days'::interval) NOT NULL,
    CONSTRAINT delivery_location_points_latitude_check CHECK (((latitude >= ('-90'::integer)::numeric) AND (latitude <= (90)::numeric))),
    CONSTRAINT delivery_location_points_longitude_check CHECK (((longitude >= ('-180'::integer)::numeric) AND (longitude <= (180)::numeric))),
    CONSTRAINT delivery_location_points_source_check CHECK (((source)::text = ANY ((ARRAY['driver_gps'::character varying, 'geotab'::character varying, 'samsara'::character varying, 'motive'::character varying, 'verizon_connect'::character varying])::text[]))),
    CONSTRAINT delivery_location_points_validation_state_check CHECK (((validation_state)::text = ANY ((ARRAY['pending'::character varying, 'valid'::character varying, 'suspicious'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.delivery_location_points OWNER TO baseline_fixture_owner;

--
-- Name: delivery_location_points_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_location_points_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_location_points_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_location_points_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_location_points_id_seq OWNED BY public.delivery_location_points.id;


--
-- Name: delivery_order_address_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_order_address_private (
    delivery_order_id integer NOT NULL,
    delivery_address_encrypted text NOT NULL
);


ALTER TABLE public.delivery_order_address_private OWNER TO baseline_fixture_owner;

--
-- Name: TABLE delivery_order_address_private; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.delivery_order_address_private IS 'Source-disabled exact scoped address sidecar; no access, money or historical retention policy change.';


--
-- Name: delivery_orders; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_orders (
    id integer NOT NULL,
    reference character varying(40) NOT NULL,
    allocation_id integer,
    shipment_id integer,
    recipient_user_id uuid,
    recipient_business_id integer,
    recipient_name character varying(200),
    recipient_phone character varying(40),
    delivery_address text,
    delivery_country character(2),
    delivery_city character varying(100),
    status public.delivery_order_status DEFAULT 'pending'::public.delivery_order_status,
    method character varying(40),
    carrier character varying(120),
    tracking_number character varying(150),
    scheduled_date date,
    delivered_at timestamp with time zone,
    delivery_notes text,
    proof_of_delivery_url text,
    assigned_to uuid,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.delivery_orders OWNER TO baseline_fixture_owner;

--
-- Name: delivery_orders_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_orders_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_orders_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_orders_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_orders_id_seq OWNED BY public.delivery_orders.id;


--
-- Name: delivery_payment_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_payment_attempts (
    id bigint NOT NULL,
    payment_id bigint NOT NULL,
    generation integer NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    request_snapshot jsonb NOT NULL,
    checkout_session_id character varying(255),
    payment_intent_id character varying(255),
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_payment_attempts_generation_check CHECK ((generation > 0)),
    CONSTRAINT delivery_payment_attempts_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'open'::character varying, 'complete'::character varying, 'expired'::character varying])::text[])))
);


ALTER TABLE public.delivery_payment_attempts OWNER TO baseline_fixture_owner;

--
-- Name: delivery_payment_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_payment_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_payment_attempts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_payment_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_payment_attempts_id_seq OWNED BY public.delivery_payment_attempts.id;


--
-- Name: delivery_payment_refunds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_payment_refunds (
    id bigint NOT NULL,
    payment_id bigint NOT NULL,
    target_refunded_cents integer NOT NULL,
    amount_cents integer NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    provider_refund_id character varying(255),
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    actor_user_id uuid NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_payment_refunds_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT delivery_payment_refunds_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'canceled'::character varying])::text[]))),
    CONSTRAINT delivery_payment_refunds_target_refunded_cents_check CHECK ((target_refunded_cents > 0))
);


ALTER TABLE public.delivery_payment_refunds OWNER TO baseline_fixture_owner;

--
-- Name: delivery_payment_refunds_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_payment_refunds_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_payment_refunds_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_payment_refunds_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_payment_refunds_id_seq OWNED BY public.delivery_payment_refunds.id;


--
-- Name: delivery_payments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_payments (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    delivery_extra_id bigint,
    customer_user_id uuid NOT NULL,
    amount_cents integer NOT NULL,
    currency character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    provider character varying(24) DEFAULT 'stripe'::character varying NOT NULL,
    checkout_session_id character varying(255),
    payment_intent_id character varying(255),
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    receipt_url text,
    idempotency_key character varying(160) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    service_version integer,
    charge_id character varying(255),
    captured_at timestamp with time zone,
    refunded_amount_cents integer DEFAULT 0 NOT NULL,
    CONSTRAINT delivery_payments_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT delivery_payments_check CHECK (((refunded_amount_cents >= 0) AND (refunded_amount_cents <= amount_cents))),
    CONSTRAINT delivery_payments_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'paid'::character varying, 'failed'::character varying, 'refunded'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.delivery_payments OWNER TO baseline_fixture_owner;

--
-- Name: delivery_payments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_payments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_payments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_payments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_payments_id_seq OWNED BY public.delivery_payments.id;


--
-- Name: delivery_payout_adjustments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_payout_adjustments (
    id bigint NOT NULL,
    payout_id bigint NOT NULL,
    previous_payout_cents integer NOT NULL,
    new_payout_cents integer NOT NULL,
    reason text NOT NULL,
    adjusted_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reset_approval boolean DEFAULT false NOT NULL,
    previous_approved_by_user_id uuid,
    CONSTRAINT delivery_payout_adjustments_new_payout_cents_check CHECK ((new_payout_cents > 0)),
    CONSTRAINT delivery_payout_adjustments_previous_payout_cents_check CHECK ((previous_payout_cents >= 0)),
    CONSTRAINT delivery_payout_adjustments_reason_check CHECK ((btrim(reason) <> ''::text))
);


ALTER TABLE public.delivery_payout_adjustments OWNER TO baseline_fixture_owner;

--
-- Name: delivery_payout_adjustments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_payout_adjustments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_payout_adjustments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_payout_adjustments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_payout_adjustments_id_seq OWNED BY public.delivery_payout_adjustments.id;


--
-- Name: delivery_phone_relays; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_phone_relays (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    delivery_job_id bigint NOT NULL,
    stop_key text NOT NULL,
    driver_user_id uuid NOT NULL,
    relay_number text NOT NULL,
    target_phone text NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    ended_reason character varying(40),
    stop_id bigint,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_phone_relays_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'ended'::character varying])::text[]))),
    CONSTRAINT delivery_phone_relays_stop_key_check CHECK ((stop_key = ANY (ARRAY['pickup'::text, 'dropoff'::text])))
);


ALTER TABLE public.delivery_phone_relays OWNER TO baseline_fixture_owner;

--
-- Name: delivery_proof_uploads; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_proof_uploads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    delivery_job_id bigint NOT NULL,
    owner_user_id uuid NOT NULL,
    object_key text NOT NULL,
    content_type text NOT NULL,
    size_bytes integer NOT NULL,
    sha256 character(64) NOT NULL,
    scan_status text NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_proof_uploads_content_type_check CHECK ((content_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'application/pdf'::text]))),
    CONSTRAINT delivery_proof_uploads_scan_status_check CHECK ((scan_status = 'clean'::text)),
    CONSTRAINT delivery_proof_uploads_size_bytes_check CHECK (((size_bytes > 0) AND (size_bytes <= 10485760)))
);


ALTER TABLE public.delivery_proof_uploads OWNER TO baseline_fixture_owner;

--
-- Name: delivery_proofs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_proofs (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    proof_type character varying(32) NOT NULL,
    proof_value text,
    media_url text,
    submitted_by_user_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    verification_status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    verified_at timestamp with time zone,
    verified_by_user_id uuid,
    object_key text,
    recipient_name character varying(160),
    pin_digest character(64),
    idempotency_key character varying(160),
    upload_id uuid,
    CONSTRAINT delivery_proofs_proof_type_check CHECK (((proof_type)::text = ANY ((ARRAY['pin'::character varying, 'signature'::character varying, 'photo'::character varying, 'recipient_confirmation'::character varying])::text[]))),
    CONSTRAINT delivery_proofs_verification_status_ck CHECK (((verification_status)::text = ANY ((ARRAY['pending'::character varying, 'verified'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.delivery_proofs OWNER TO baseline_fixture_owner;

--
-- Name: delivery_proofs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_proofs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_proofs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_proofs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_proofs_id_seq OWNED BY public.delivery_proofs.id;


--
-- Name: delivery_quotes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_quotes (
    id bigint NOT NULL,
    delivery_job_id bigint,
    customer_user_id uuid NOT NULL,
    request_hash character(64) NOT NULL,
    input_snapshot jsonb NOT NULL,
    price_snapshot jsonb NOT NULL,
    customer_total_cents integer NOT NULL,
    driver_payout_cents integer NOT NULL,
    currency character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    pricing_version character varying(40) DEFAULT 'local-delivery-v1'::character varying NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    accepted_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_quotes_customer_total_cents_check CHECK ((customer_total_cents > 0)),
    CONSTRAINT delivery_quotes_driver_payout_cents_check CHECK ((driver_payout_cents > 0))
);


ALTER TABLE public.delivery_quotes OWNER TO baseline_fixture_owner;

--
-- Name: delivery_quotes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_quotes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_quotes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_quotes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_quotes_id_seq OWNED BY public.delivery_quotes.id;


--
-- Name: delivery_redelivery_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_redelivery_requests (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    requested_by_user_id uuid NOT NULL,
    delivery_window_start timestamp with time zone NOT NULL,
    delivery_window_end timestamp with time zone NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    reviewed_by_user_id uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_redelivery_requests_check CHECK ((delivery_window_end > delivery_window_start)),
    CONSTRAINT delivery_redelivery_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.delivery_redelivery_requests OWNER TO baseline_fixture_owner;

--
-- Name: delivery_redelivery_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_redelivery_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_redelivery_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_redelivery_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_redelivery_requests_id_seq OWNED BY public.delivery_redelivery_requests.id;


--
-- Name: delivery_request_idempotency; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_request_idempotency (
    customer_user_id uuid NOT NULL,
    idempotency_key character varying(160) NOT NULL,
    request_hash character(64) NOT NULL,
    delivery_job_id bigint,
    response_snapshot jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.delivery_request_idempotency OWNER TO baseline_fixture_owner;

--
-- Name: delivery_reschedule_requests; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_reschedule_requests (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    requested_by_user_id uuid NOT NULL,
    pickup_window_start timestamp with time zone,
    pickup_window_end timestamp with time zone,
    delivery_window_start timestamp with time zone,
    delivery_window_end timestamp with time zone,
    reason text NOT NULL,
    status character varying(24) DEFAULT 'pending'::character varying NOT NULL,
    reviewed_by_user_id uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_reschedule_requests_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'rejected'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.delivery_reschedule_requests OWNER TO baseline_fixture_owner;

--
-- Name: delivery_reschedule_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_reschedule_requests_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_reschedule_requests_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_reschedule_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_reschedule_requests_id_seq OWNED BY public.delivery_reschedule_requests.id;


--
-- Name: delivery_returns; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_returns (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    requested_by_user_id uuid NOT NULL,
    reason text NOT NULL,
    status character varying(24) DEFAULT 'requested'::character varying NOT NULL,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    previous_status text,
    reviewed_by_user_id uuid,
    reviewed_at timestamp with time zone,
    CONSTRAINT delivery_returns_status_check CHECK (((status)::text = ANY ((ARRAY['requested'::character varying, 'approved'::character varying, 'in_transit'::character varying, 'completed'::character varying, 'cancelled'::character varying])::text[])))
);


ALTER TABLE public.delivery_returns OWNER TO baseline_fixture_owner;

--
-- Name: delivery_returns_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_returns_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_returns_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_returns_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_returns_id_seq OWNED BY public.delivery_returns.id;


--
-- Name: delivery_scan_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_scan_events (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    scan_type character varying(24) NOT NULL,
    scanned_by_user_id uuid,
    code_value text NOT NULL,
    code_format character varying(40),
    idempotency_key character varying(160),
    scanned_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_scan_events_scan_type_check CHECK (((scan_type)::text = ANY ((ARRAY['pickup'::character varying, 'handoff'::character varying, 'arrival'::character varying, 'return'::character varying, 'exception'::character varying])::text[])))
);


ALTER TABLE public.delivery_scan_events OWNER TO baseline_fixture_owner;

--
-- Name: delivery_scan_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_scan_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_scan_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_scan_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_scan_events_id_seq OWNED BY public.delivery_scan_events.id;


--
-- Name: delivery_stop_address_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_stop_address_private (
    stop_id bigint NOT NULL,
    address_encrypted text NOT NULL
);


ALTER TABLE public.delivery_stop_address_private OWNER TO baseline_fixture_owner;

--
-- Name: TABLE delivery_stop_address_private; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON TABLE public.delivery_stop_address_private IS 'Source-disabled exact stored stop address sidecar; parent and virtual source mirrors remain.';


--
-- Name: delivery_telematics_connections; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_telematics_connections (
    id bigint NOT NULL,
    provider character varying(40) NOT NULL,
    vehicle_id bigint,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    cursor text,
    webhook_subscription_id character varying(160),
    webhook_secret_ref character varying(160),
    credential_ref character varying(160),
    last_sync_at timestamp with time zone,
    last_error text,
    error_count integer DEFAULT 0 NOT NULL,
    sync_state jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_telematics_connections_provider_check CHECK (((provider)::text = ANY ((ARRAY['geotab'::character varying, 'samsara'::character varying, 'motive'::character varying, 'verizon_connect'::character varying])::text[]))),
    CONSTRAINT delivery_telematics_connections_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'paused'::character varying, 'revoked'::character varying, 'error'::character varying])::text[])))
);


ALTER TABLE public.delivery_telematics_connections OWNER TO baseline_fixture_owner;

--
-- Name: delivery_telematics_connections_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_telematics_connections_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_telematics_connections_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_telematics_connections_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_telematics_connections_id_seq OWNED BY public.delivery_telematics_connections.id;


--
-- Name: delivery_tracking_assignments; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_tracking_assignments (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    device_id bigint NOT NULL,
    driver_user_id uuid,
    vehicle_id bigint,
    source_policy character varying(40) DEFAULT 'driver_gps'::character varying NOT NULL,
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    ended_reason character varying(80),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_tracking_assignments_source_policy_check CHECK (((source_policy)::text = ANY ((ARRAY['driver_gps'::character varying, 'telematics'::character varying, 'telematics_with_gps_fallback'::character varying])::text[]))),
    CONSTRAINT delivery_tracking_assignments_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'paused'::character varying, 'completed'::character varying, 'revoked'::character varying])::text[])))
);


ALTER TABLE public.delivery_tracking_assignments OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_tracking_assignments_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_tracking_assignments_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_tracking_assignments_id_seq OWNED BY public.delivery_tracking_assignments.id;


--
-- Name: delivery_tracking_consent; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_tracking_consent (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    driver_user_id uuid NOT NULL,
    device_id bigint,
    consent_version character varying(24) DEFAULT 'v1'::character varying NOT NULL,
    consented_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    revoke_reason character varying(120),
    retention_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.delivery_tracking_consent OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_consent_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_tracking_consent_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_tracking_consent_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_consent_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_tracking_consent_id_seq OWNED BY public.delivery_tracking_consent.id;


--
-- Name: delivery_tracking_devices; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_tracking_devices (
    id bigint NOT NULL,
    kind character varying(24) NOT NULL,
    driver_user_id uuid,
    vehicle_id bigint,
    device_label character varying(120),
    platform character varying(60),
    app_version character varying(40),
    status character varying(24) DEFAULT 'active'::character varying NOT NULL,
    last_seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_tracking_devices_kind_check CHECK (((kind)::text = ANY ((ARRAY['driver_phone'::character varying, 'vehicle_tracker'::character varying])::text[]))),
    CONSTRAINT delivery_tracking_devices_owner_ck CHECK (((((kind)::text = 'driver_phone'::text) AND (driver_user_id IS NOT NULL)) OR (((kind)::text = 'vehicle_tracker'::text) AND (vehicle_id IS NOT NULL)))),
    CONSTRAINT delivery_tracking_devices_status_check CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'paused'::character varying, 'revoked'::character varying])::text[])))
);


ALTER TABLE public.delivery_tracking_devices OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_devices_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_tracking_devices_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_tracking_devices_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_devices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_tracking_devices_id_seq OWNED BY public.delivery_tracking_devices.id;


--
-- Name: delivery_tracking_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_tracking_events (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    assignment_id bigint,
    event_type character varying(60) NOT NULL,
    event_version integer DEFAULT 1 NOT NULL,
    actor_user_id uuid,
    provider character varying(40),
    provider_event_id character varying(160),
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT delivery_tracking_events_event_type_check CHECK (((event_type)::text = ANY ((ARRAY['tracking_started'::character varying, 'tracking_stopped'::character varying, 'tracking_paused'::character varying, 'tracking_resumed'::character varying, 'location_batch'::character varying, 'geofence_arrival'::character varying, 'geofence_departure'::character varying, 'scan_recorded'::character varying, 'eta_updated'::character varying, 'tracking_stale'::character varying, 'tracking_reconnected'::character varying, 'tracking_exception'::character varying, 'provider_receipt'::character varying])::text[])))
);


ALTER TABLE public.delivery_tracking_events OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_tracking_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_tracking_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_tracking_events_id_seq OWNED BY public.delivery_tracking_events.id;


--
-- Name: delivery_tracking_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_tracking_links (
    id bigint NOT NULL,
    delivery_job_id bigint NOT NULL,
    token_hash character varying(128) NOT NULL,
    token_prefix character varying(16) NOT NULL,
    created_by_user_id uuid,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    revoked_reason character varying(120),
    use_count integer DEFAULT 0 NOT NULL,
    last_used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.delivery_tracking_links OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_links_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_tracking_links_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_tracking_links_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_tracking_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_tracking_links_id_seq OWNED BY public.delivery_tracking_links.id;


--
-- Name: delivery_vehicles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.delivery_vehicles (
    id bigint NOT NULL,
    label character varying(120) NOT NULL,
    vehicle_type character varying(32) NOT NULL,
    max_payload_lbs numeric(10,2) NOT NULL,
    cargo_length_in numeric(10,2),
    cargo_width_in numeric(10,2),
    cargo_height_in numeric(10,2),
    equipment jsonb DEFAULT '{}'::jsonb NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_by_user_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    max_pieces integer DEFAULT 1 NOT NULL,
    fragile_supported boolean DEFAULT false NOT NULL,
    perishable_supported boolean DEFAULT false NOT NULL,
    service_area jsonb DEFAULT '{}'::jsonb NOT NULL,
    insurance_acknowledged boolean DEFAULT false NOT NULL,
    insurance_expires_at timestamp with time zone,
    available_from timestamp with time zone,
    available_until timestamp with time zone,
    owner_user_id uuid,
    plate character varying(32),
    make character varying(80),
    model character varying(80),
    year integer,
    plate_encrypted text,
    plate_blind_index text,
    plate_last4 character varying(4),
    CONSTRAINT delivery_vehicles_max_pieces_check CHECK ((max_pieces > 0)),
    CONSTRAINT delivery_vehicles_plate_blind_index_hex CHECK (((plate_blind_index IS NULL) OR (plate_blind_index ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT delivery_vehicles_plate_last4_shape CHECK (((plate_last4 IS NULL) OR ((plate_last4)::text ~ '^[A-Za-z0-9]{1,4}$'::text))),
    CONSTRAINT delivery_vehicles_year_check CHECK (((year IS NULL) OR ((year >= 1900) AND (year <= 2100))))
);


ALTER TABLE public.delivery_vehicles OWNER TO baseline_fixture_owner;

--
-- Name: COLUMN delivery_vehicles.plate; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.delivery_vehicles.plate IS 'Legacy plaintext plate, dual-read only (D-2507). New writes use plate_encrypted + plate_blind_index + plate_last4; sweeper nulls this column, later checkpoint drops it.';


--
-- Name: COLUMN delivery_vehicles.plate_encrypted; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.delivery_vehicles.plate_encrypted IS 'v2 envelope ciphertext of the vehicle plate (purpose background, AAD bound to owner_user_id).';


--
-- Name: COLUMN delivery_vehicles.plate_blind_index; Type: COMMENT; Schema: public; Owner: baseline_fixture_owner
--

COMMENT ON COLUMN public.delivery_vehicles.plate_blind_index IS 'HMAC blind index of the normalized plate for lookup/dedupe without decryption.';


--
-- Name: delivery_vehicles_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.delivery_vehicles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.delivery_vehicles_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: delivery_vehicles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.delivery_vehicles_id_seq OWNED BY public.delivery_vehicles.id;


--
-- Name: demand_daily; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.demand_daily (
    day date NOT NULL,
    postal_ref integer NOT NULL,
    node_id integer NOT NULL,
    signal_type text NOT NULL,
    subjects integer NOT NULL,
    events bigint NOT NULL,
    CONSTRAINT demand_daily_subjects_check CHECK ((subjects >= 5))
);


ALTER TABLE public.demand_daily OWNER TO baseline_fixture_owner;

--
-- Name: demand_subject_daily; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.demand_subject_daily (
    day date NOT NULL,
    postal_ref integer NOT NULL,
    node_id integer NOT NULL,
    signal_type text NOT NULL,
    user_id uuid NOT NULL
);


ALTER TABLE public.demand_subject_daily OWNER TO baseline_fixture_owner;

--
-- Name: demand_taxonomy_nodes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.demand_taxonomy_nodes (
    id integer NOT NULL,
    code text NOT NULL,
    parent_id integer,
    labels jsonb NOT NULL,
    sensitive boolean DEFAULT false NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT demand_taxonomy_nodes_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'active'::text, 'retired'::text])))
);


ALTER TABLE public.demand_taxonomy_nodes OWNER TO baseline_fixture_owner;

--
-- Name: demand_taxonomy_nodes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.demand_taxonomy_nodes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.demand_taxonomy_nodes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: demand_taxonomy_nodes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.demand_taxonomy_nodes_id_seq OWNED BY public.demand_taxonomy_nodes.id;


--
-- Name: demand_taxonomy_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.demand_taxonomy_rules (
    id integer NOT NULL,
    node_id integer NOT NULL,
    locale text NOT NULL,
    kind text NOT NULL,
    pattern text NOT NULL,
    weight numeric NOT NULL,
    CONSTRAINT demand_taxonomy_rules_kind_check CHECK ((kind = ANY (ARRAY['category_id'::text, 'skill_id'::text, 'job_type'::text, 'cuisine_tag'::text, 'menu_tag'::text, 'keyword'::text, 'regex'::text]))),
    CONSTRAINT demand_taxonomy_rules_weight_check CHECK (((weight >= (0)::numeric) AND (weight <= (1)::numeric)))
);


ALTER TABLE public.demand_taxonomy_rules OWNER TO baseline_fixture_owner;

--
-- Name: demand_taxonomy_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.demand_taxonomy_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.demand_taxonomy_rules_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: demand_taxonomy_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.demand_taxonomy_rules_id_seq OWNED BY public.demand_taxonomy_rules.id;


--
-- Name: didit_session_mints; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.didit_session_mints (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    session_id text NOT NULL,
    minted_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.didit_session_mints OWNER TO baseline_fixture_owner;

--
-- Name: didit_session_mints_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

ALTER TABLE public.didit_session_mints ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.didit_session_mints_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: direct_calendar_audit_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_calendar_audit_history (
    id bigint NOT NULL,
    request_id bigint,
    block_id bigint,
    action character varying(48) NOT NULL,
    actor_id uuid,
    before_data jsonb DEFAULT '{}'::jsonb NOT NULL,
    after_data jsonb DEFAULT '{}'::jsonb NOT NULL,
    reason character varying(500),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT direct_calendar_audit_history_check CHECK (((request_id IS NOT NULL) OR (block_id IS NOT NULL)))
);


ALTER TABLE public.direct_calendar_audit_history OWNER TO baseline_fixture_owner;

--
-- Name: direct_calendar_audit_history_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.direct_calendar_audit_history_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.direct_calendar_audit_history_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: direct_calendar_audit_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.direct_calendar_audit_history_id_seq OWNED BY public.direct_calendar_audit_history.id;


--
-- Name: direct_calendar_blocks; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_calendar_blocks (
    id bigint NOT NULL,
    block_type character varying(24) DEFAULT 'unavailable'::character varying NOT NULL,
    title character varying(200) NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    city character varying(120),
    notes text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT direct_calendar_blocks_block_type_check CHECK (((block_type)::text = ANY ((ARRAY['availability'::character varying, 'unavailable'::character varying, 'holiday'::character varying, 'blackout'::character varying])::text[]))),
    CONSTRAINT direct_calendar_blocks_check CHECK ((ends_at > starts_at))
);


ALTER TABLE public.direct_calendar_blocks OWNER TO baseline_fixture_owner;

--
-- Name: direct_calendar_blocks_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.direct_calendar_blocks_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.direct_calendar_blocks_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: direct_calendar_blocks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.direct_calendar_blocks_id_seq OWNED BY public.direct_calendar_blocks.id;


--
-- Name: direct_calendar_reminder_deliveries; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_calendar_reminder_deliveries (
    id bigint NOT NULL,
    request_id bigint NOT NULL,
    reminder_type character varying(24) NOT NULL,
    recipient_email character varying(255) NOT NULL,
    status character varying(16) DEFAULT 'processing'::character varying NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    last_error character varying(500),
    sent_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT direct_calendar_reminder_deliveries_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT direct_calendar_reminder_deliveries_reminder_type_check CHECK (((reminder_type)::text = ANY ((ARRAY['24_hour'::character varying, '2_hour'::character varying])::text[]))),
    CONSTRAINT direct_calendar_reminder_deliveries_status_check CHECK (((status)::text = ANY ((ARRAY['processing'::character varying, 'sent'::character varying, 'failed'::character varying])::text[])))
);


ALTER TABLE public.direct_calendar_reminder_deliveries OWNER TO baseline_fixture_owner;

--
-- Name: direct_calendar_reminder_deliveries_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.direct_calendar_reminder_deliveries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.direct_calendar_reminder_deliveries_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: direct_calendar_reminder_deliveries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.direct_calendar_reminder_deliveries_id_seq OWNED BY public.direct_calendar_reminder_deliveries.id;


--
-- Name: direct_catalog_audit_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_catalog_audit_events (
    id bigint NOT NULL,
    actor_user_id uuid,
    action character varying(40) NOT NULL,
    entity_type character varying(40) NOT NULL,
    entity_id uuid,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.direct_catalog_audit_events OWNER TO baseline_fixture_owner;

--
-- Name: direct_catalog_audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.direct_catalog_audit_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.direct_catalog_audit_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: direct_catalog_audit_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.direct_catalog_audit_events_id_seq OWNED BY public.direct_catalog_audit_events.id;


--
-- Name: direct_catalog_categories; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_catalog_categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug character varying(100) NOT NULL,
    name_i18n jsonb DEFAULT '{}'::jsonb NOT NULL,
    icon_key character varying(40) DEFAULT 'wrench'::character varying NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    is_published boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    lifecycle_status text DEFAULT 'planned'::text NOT NULL,
    display_order integer DEFAULT 0 NOT NULL,
    is_operationally_available boolean DEFAULT false NOT NULL,
    is_bookable boolean DEFAULT false NOT NULL,
    published_at timestamp without time zone,
    CONSTRAINT direct_catalog_categories_lifecycle_status_check CHECK ((lifecycle_status = ANY (ARRAY['planned'::text, 'coming_soon'::text, 'live'::text, 'paused'::text, 'retired'::text])))
);


ALTER TABLE public.direct_catalog_categories OWNER TO baseline_fixture_owner;

--
-- Name: direct_catalog_services; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_catalog_services (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category_id uuid NOT NULL,
    slug character varying(140) NOT NULL,
    name_i18n jsonb DEFAULT '{}'::jsonb NOT NULL,
    description_i18n jsonb DEFAULT '{}'::jsonb NOT NULL,
    price_cents integer,
    currency_code character varying(3) DEFAULT 'USD'::character varying NOT NULL,
    availability_days jsonb DEFAULT '[]'::jsonb NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    is_published boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    lifecycle_status text DEFAULT 'planned'::text NOT NULL,
    is_operationally_available boolean DEFAULT false NOT NULL,
    is_bookable boolean DEFAULT false NOT NULL,
    available_days text[],
    service_area text,
    paused_reason text,
    published_at timestamp without time zone,
    paused_at timestamp without time zone,
    display_order integer DEFAULT 0 NOT NULL,
    is_featured boolean DEFAULT false NOT NULL,
    booking_slot_minutes integer DEFAULT 120 NOT NULL,
    required_crew_size integer DEFAULT 1 NOT NULL,
    CONSTRAINT direct_catalog_services_booking_slot_minutes_check CHECK (((booking_slot_minutes >= 15) AND (booking_slot_minutes <= 480))),
    CONSTRAINT direct_catalog_services_lifecycle_status_check CHECK ((lifecycle_status = ANY (ARRAY['planned'::text, 'coming_soon'::text, 'live'::text, 'paused'::text, 'retired'::text]))),
    CONSTRAINT direct_catalog_services_price_cents_check CHECK (((price_cents IS NULL) OR (price_cents >= 0))),
    CONSTRAINT direct_catalog_services_required_crew_size_check CHECK (((required_crew_size >= 1) AND (required_crew_size <= 20)))
);


ALTER TABLE public.direct_catalog_services OWNER TO baseline_fixture_owner;

--
-- Name: direct_catalog_tools; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_catalog_tools (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug character varying(140) NOT NULL,
    name_i18n jsonb DEFAULT '{}'::jsonb NOT NULL,
    description_i18n jsonb DEFAULT '{}'::jsonb NOT NULL,
    icon_key character varying(40) DEFAULT 'wrench'::character varying NOT NULL,
    availability_days jsonb DEFAULT '[]'::jsonb NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    is_published boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    lifecycle_status text DEFAULT 'planned'::text NOT NULL,
    is_operationally_available boolean DEFAULT false NOT NULL,
    is_bookable boolean DEFAULT false NOT NULL,
    available_days text[],
    service_area text,
    paused_reason text,
    published_at timestamp without time zone,
    paused_at timestamp without time zone,
    display_order integer DEFAULT 0 NOT NULL,
    is_featured boolean DEFAULT false NOT NULL,
    category_slug character varying(100),
    booking_slot_minutes integer DEFAULT 120 NOT NULL,
    required_crew_size integer DEFAULT 1 NOT NULL,
    CONSTRAINT direct_catalog_tools_booking_slot_minutes_check CHECK (((booking_slot_minutes >= 15) AND (booking_slot_minutes <= 480))),
    CONSTRAINT direct_catalog_tools_lifecycle_status_check CHECK ((lifecycle_status = ANY (ARRAY['planned'::text, 'coming_soon'::text, 'live'::text, 'paused'::text, 'retired'::text]))),
    CONSTRAINT direct_catalog_tools_required_crew_size_check CHECK (((required_crew_size >= 1) AND (required_crew_size <= 20)))
);


ALTER TABLE public.direct_catalog_tools OWNER TO baseline_fixture_owner;

--
-- Name: direct_catalog_orphans_report; Type: VIEW; Schema: public; Owner: baseline_fixture_owner
--

CREATE VIEW public.direct_catalog_orphans_report AS
 SELECT 'live_child_nonlive_parent'::text AS issue,
    s.id AS service_id,
    s.slug AS service_slug,
    s.lifecycle_status AS service_lifecycle,
    c.id AS category_id,
    c.slug AS category_slug,
    c.lifecycle_status AS category_lifecycle
   FROM (public.direct_catalog_services s
     JOIN public.direct_catalog_categories c ON ((c.id = s.category_id)))
  WHERE ((s.lifecycle_status = 'live'::text) AND (c.lifecycle_status <> 'live'::text))
UNION ALL
 SELECT 'tool_missing_category'::text AS issue,
    t.id AS service_id,
    t.slug AS service_slug,
    t.lifecycle_status AS service_lifecycle,
    NULL::uuid AS category_id,
    NULL::character varying AS category_slug,
    NULL::text AS category_lifecycle
   FROM public.direct_catalog_tools t
  WHERE ((t.category_slug IS NULL) AND (t.lifecycle_status = ANY (ARRAY['coming_soon'::text, 'live'::text, 'paused'::text])))
UNION ALL
 SELECT 'bookable_not_operational'::text AS issue,
    s.id AS service_id,
    s.slug AS service_slug,
    s.lifecycle_status AS service_lifecycle,
    s.category_id,
    NULL::character varying AS category_slug,
    NULL::text AS category_lifecycle
   FROM public.direct_catalog_services s
  WHERE ((s.is_bookable = true) AND (s.is_operationally_available = false))
UNION ALL
 SELECT 'live_not_operational'::text AS issue,
    s.id AS service_id,
    s.slug AS service_slug,
    s.lifecycle_status AS service_lifecycle,
    s.category_id,
    NULL::character varying AS category_slug,
    NULL::text AS category_lifecycle
   FROM public.direct_catalog_services s
  WHERE ((s.lifecycle_status = 'live'::text) AND (s.is_operationally_available = false));


ALTER VIEW public.direct_catalog_orphans_report OWNER TO baseline_fixture_owner;

--
-- Name: direct_customer_locations; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_customer_locations (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    label character varying(120) NOT NULL,
    address_line1 text NOT NULL,
    address_line2 text,
    city character varying(120) NOT NULL,
    region character varying(120),
    postal_code character varying(20),
    country_code character varying(2) DEFAULT 'US'::character varying NOT NULL,
    notes text,
    is_default boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.direct_customer_locations OWNER TO baseline_fixture_owner;

--
-- Name: direct_customer_locations_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.direct_customer_locations_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.direct_customer_locations_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: direct_customer_locations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.direct_customer_locations_id_seq OWNED BY public.direct_customer_locations.id;


--
-- Name: direct_geocode_cache; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_geocode_cache (
    query character varying(300) NOT NULL,
    label text,
    zip_code character varying(20),
    lat numeric(9,6) NOT NULL,
    lng numeric(9,6) NOT NULL,
    provider character varying(80) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.direct_geocode_cache OWNER TO baseline_fixture_owner;

--
-- Name: direct_location_address_private; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_location_address_private (
    location_id bigint NOT NULL,
    address_line1_encrypted text NOT NULL,
    address_line2_encrypted text NOT NULL,
    postal_code_encrypted text NOT NULL
);


ALTER TABLE public.direct_location_address_private OWNER TO baseline_fixture_owner;

--
-- Name: direct_quote_lookup_challenges; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_quote_lookup_challenges (
    id bigint NOT NULL,
    quote_request_id bigint NOT NULL,
    challenge_token character varying(120) NOT NULL,
    code_hash character varying(128) NOT NULL,
    zip_code character varying(20) NOT NULL,
    email_address character varying(255) NOT NULL,
    code_expires_at timestamp with time zone NOT NULL,
    verified_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    zip_code_encrypted text,
    zip_code_encryption_version smallint,
    CONSTRAINT direct_quote_challenge_zip_envelope_consistent CHECK ((((zip_code_encrypted IS NULL) AND (zip_code_encryption_version IS NULL)) OR ((zip_code_encrypted IS NOT NULL) AND (NOT (zip_code_encryption_version IS DISTINCT FROM 2)))))
);


ALTER TABLE public.direct_quote_lookup_challenges OWNER TO baseline_fixture_owner;

--
-- Name: direct_quote_lookup_challenges_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.direct_quote_lookup_challenges_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.direct_quote_lookup_challenges_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: direct_quote_lookup_challenges_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.direct_quote_lookup_challenges_id_seq OWNED BY public.direct_quote_lookup_challenges.id;


--
-- Name: direct_request_events; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_request_events (
    id bigint NOT NULL,
    quote_request_id bigint NOT NULL,
    actor_user_id uuid,
    actor_role character varying(40) DEFAULT 'system'::character varying NOT NULL,
    event_type character varying(60) NOT NULL,
    title character varying(200) NOT NULL,
    details text,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.direct_request_events OWNER TO baseline_fixture_owner;

--
-- Name: direct_request_events_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.direct_request_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.direct_request_events_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: direct_request_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.direct_request_events_id_seq OWNED BY public.direct_request_events.id;


--
-- Name: direct_request_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_request_messages (
    id bigint NOT NULL,
    quote_request_id bigint NOT NULL,
    sender_user_id uuid,
    sender_role character varying(40) DEFAULT 'customer'::character varying NOT NULL,
    message text NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    client_message_id uuid
);


ALTER TABLE public.direct_request_messages OWNER TO baseline_fixture_owner;

--
-- Name: direct_request_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.direct_request_messages_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.direct_request_messages_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: direct_request_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.direct_request_messages_id_seq OWNED BY public.direct_request_messages.id;


--
-- Name: direct_service_areas; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_service_areas (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    label character varying(160) NOT NULL,
    anchor_zip character varying(20) NOT NULL,
    anchor_lat numeric(9,6) NOT NULL,
    anchor_lng numeric(9,6) NOT NULL,
    radius_miles numeric(7,2) DEFAULT 60 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    notes text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT direct_service_areas_radius_miles_check CHECK ((radius_miles > (0)::numeric))
);


ALTER TABLE public.direct_service_areas OWNER TO baseline_fixture_owner;

--
-- Name: direct_service_assignee_roles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_service_assignee_roles (
    service_id uuid NOT NULL,
    role character varying(40) NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT direct_service_assignee_roles_role_check CHECK (((role)::text = ANY ((ARRAY['helper'::character varying, 'helper_pro'::character varying, 'broker'::character varying, 'admin'::character varying, 'super_admin'::character varying])::text[])))
);


ALTER TABLE public.direct_service_assignee_roles OWNER TO baseline_fixture_owner;

--
-- Name: direct_service_assignees; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_service_assignees (
    service_id uuid NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.direct_service_assignees OWNER TO baseline_fixture_owner;

--
-- Name: direct_service_profiles; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_service_profiles (
    id bigint NOT NULL,
    company_name character varying(200) DEFAULT 'OxSteed'::character varying NOT NULL,
    headline character varying(240) DEFAULT 'Food, tools, and local service work under one company.'::character varying NOT NULL,
    minimum_price_cents integer DEFAULT 10000 NOT NULL,
    availability_text character varying(200) DEFAULT 'Monday through Thursday'::character varying NOT NULL,
    base_city character varying(120) DEFAULT 'Springfield, OH'::character varying NOT NULL,
    public_note text,
    service_areas jsonb DEFAULT '[]'::jsonb NOT NULL,
    tools jsonb DEFAULT '[]'::jsonb NOT NULL,
    travel_days jsonb DEFAULT '[]'::jsonb NOT NULL,
    travel_cities jsonb DEFAULT '[]'::jsonb NOT NULL,
    support_email character varying(255),
    support_phone character varying(40),
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


ALTER TABLE public.direct_service_profiles OWNER TO baseline_fixture_owner;

--
-- Name: direct_service_profiles_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.direct_service_profiles_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.direct_service_profiles_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: direct_service_profiles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.direct_service_profiles_id_seq OWNED BY public.direct_service_profiles.id;


--
-- Name: direct_slot_holds; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.direct_slot_holds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    service_id uuid NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    reserved_user_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    hold_token character varying(64) NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    hold_group_token character varying(64),
    crew_index integer DEFAULT 0,
    CONSTRAINT direct_slot_holds_check CHECK ((ends_at > starts_at)),
    CONSTRAINT direct_slot_holds_check1 CHECK ((expires_at > created_at))
);


ALTER TABLE public.direct_slot_holds OWNER TO baseline_fixture_owner;

--
-- Name: discount_codes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.discount_codes (
    id bigint NOT NULL,
    code character varying(50) NOT NULL,
    description character varying(255),
    discount_type character varying(20) NOT NULL,
    discount_amount bigint NOT NULL,
    max_discount_cents bigint,
    usage_limit integer,
    usage_count integer DEFAULT 0,
    min_order_cents bigint DEFAULT 0,
    max_order_cents bigint,
    applicable_categories character varying(255)[],
    applicable_products uuid[],
    status character varying(50) DEFAULT 'active'::character varying NOT NULL,
    start_date timestamp without time zone,
    end_date timestamp without time zone,
    created_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    per_user_limit integer,
    currency_code character(3),
    applicable_surfaces text[],
    offer_campaign_id bigint,
    CONSTRAINT discount_codes_discount_amount_check CHECK ((discount_amount > 0)),
    CONSTRAINT discount_codes_surfaces_check CHECK (((applicable_surfaces IS NULL) OR (applicable_surfaces <@ ARRAY['job'::text, 'booking'::text, 'food'::text, 'marketplace'::text])))
);


ALTER TABLE public.discount_codes OWNER TO baseline_fixture_owner;

--
-- Name: discount_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.discount_codes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.discount_codes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: discount_codes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.discount_codes_id_seq OWNED BY public.discount_codes.id;


--
-- Name: discover_search_alerts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.discover_search_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    query text NOT NULL,
    radius_miles integer DEFAULT 25 NOT NULL,
    lat double precision,
    lng double precision,
    fingerprint character varying(64) NOT NULL,
    last_signature text,
    last_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_checked_at timestamp with time zone,
    CONSTRAINT discover_search_alerts_radius_miles_check CHECK (((radius_miles >= 1) AND (radius_miles <= 200)))
);


ALTER TABLE public.discover_search_alerts OWNER TO baseline_fixture_owner;

--
-- Name: discover_search_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.discover_search_log (
    id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    query_normalized text NOT NULL,
    result_count integer DEFAULT 0 NOT NULL,
    radius_miles integer,
    lat double precision,
    lng double precision,
    ip_hash character varying(64),
    user_id uuid,
    postal_ref integer
);


ALTER TABLE public.discover_search_log OWNER TO baseline_fixture_owner;

--
-- Name: discover_search_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.discover_search_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.discover_search_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: discover_search_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.discover_search_log_id_seq OWNED BY public.discover_search_log.id;


--
-- Name: display_pairings; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.display_pairings (
    id bigint NOT NULL,
    restaurant_id bigint NOT NULL,
    code_hash text NOT NULL,
    pairing_token_hash text,
    pairing_token_encrypted text,
    token_delivered_at timestamp with time zone,
    label text,
    expires_at timestamp with time zone NOT NULL,
    paired_at timestamp with time zone,
    last_seen_at timestamp with time zone,
    refresh_requested_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    device_role text DEFAULT 'kiosk'::text NOT NULL,
    pairing_token_expires_at timestamp with time zone,
    pairing_token_hash_prev text,
    pairing_token_prev_expires_at timestamp with time zone,
    location_id bigint NOT NULL,
    CONSTRAINT display_pairings_claim_state CHECK ((((paired_at IS NULL) AND (pairing_token_hash IS NULL) AND (pairing_token_encrypted IS NULL) AND (token_delivered_at IS NULL)) OR ((paired_at IS NOT NULL) AND (pairing_token_hash IS NOT NULL) AND ((token_delivered_at IS NULL) OR (pairing_token_encrypted IS NULL))))),
    CONSTRAINT display_pairings_code_hash_format CHECK ((code_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT display_pairings_device_role_check CHECK ((device_role = ANY (ARRAY['kitchen'::text, 'kiosk'::text, 'queue_board'::text]))),
    CONSTRAINT display_pairings_token_hash_format CHECK (((pairing_token_hash IS NULL) OR (pairing_token_hash ~ '^[0-9a-f]{64}$'::text)))
);


ALTER TABLE public.display_pairings OWNER TO baseline_fixture_owner;

--
-- Name: display_pairings_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.display_pairings_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.display_pairings_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: display_pairings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.display_pairings_id_seq OWNED BY public.display_pairings.id;


--
-- Name: dispute_appeals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.dispute_appeals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id integer NOT NULL,
    appellant_id uuid NOT NULL,
    reason text NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dispute_appeals_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'approved'::character varying, 'denied'::character varying])::text[])))
);


ALTER TABLE public.dispute_appeals OWNER TO baseline_fixture_owner;

--
-- Name: dispute_evidence; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.dispute_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id integer NOT NULL,
    submitted_by uuid NOT NULL,
    submitter_role character varying(20) NOT NULL,
    type character varying(20) DEFAULT 'text'::character varying,
    content text,
    file_url text,
    file_name text,
    created_at timestamp with time zone DEFAULT now(),
    content_hash character varying(64),
    submitted_at timestamp without time zone,
    is_final boolean DEFAULT false,
    client_request_id uuid,
    submission_part character varying(80) DEFAULT 'text'::character varying NOT NULL,
    visibility character varying(20) DEFAULT 'admin_only'::character varying NOT NULL,
    shared_at timestamp with time zone,
    shared_by uuid,
    CONSTRAINT dispute_evidence_visibility_check CHECK (((visibility)::text = ANY ((ARRAY['shared'::character varying, 'admin_only'::character varying])::text[])))
);


ALTER TABLE public.dispute_evidence OWNER TO baseline_fixture_owner;

--
-- Name: dispute_messages; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.dispute_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id integer NOT NULL,
    sender_id uuid NOT NULL,
    sender_role character varying(20) NOT NULL,
    message text NOT NULL,
    is_admin_only boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    client_message_id uuid
);


ALTER TABLE public.dispute_messages OWNER TO baseline_fixture_owner;

--
-- Name: disputes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.disputes (
    id integer NOT NULL,
    job_id uuid NOT NULL,
    payment_id integer,
    raised_by uuid NOT NULL,
    against_user uuid NOT NULL,
    reason character varying(100) NOT NULL,
    description text NOT NULL,
    evidence jsonb DEFAULT '[]'::jsonb,
    status character varying(30) DEFAULT 'open'::character varying NOT NULL,
    resolution text,
    resolution_type character varying(30),
    resolved_by uuid,
    refund_amount numeric(10,2),
    admin_notes text,
    opened_at timestamp with time zone DEFAULT now(),
    reviewed_at timestamp with time zone,
    resolved_at timestamp with time zone,
    metadata jsonb DEFAULT '{}'::jsonb,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    support_ticket_id uuid,
    client_request_id uuid,
    job_type character varying(50),
    opened_by uuid,
    opened_by_name text,
    opened_by_role character varying(20),
    evidence_poster jsonb DEFAULT '[]'::jsonb,
    evidence_helper jsonb DEFAULT '[]'::jsonb,
    reopen_reason text,
    reopened_by uuid,
    reopened_at timestamp with time zone,
    refund_state text,
    refund_state_confirmed_at timestamp with time zone,
    resolution_summary text,
    CONSTRAINT disputes_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'under_review'::character varying, 'in_progress'::character varying, 'resolved'::character varying, 'closed'::character varying, 'appeal_pending'::character varying])::text[])))
);


ALTER TABLE public.disputes OWNER TO baseline_fixture_owner;

--
-- Name: disputes_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.disputes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.disputes_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: disputes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.disputes_id_seq OWNED BY public.disputes.id;


--
-- Name: driver_documents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.driver_documents (
    id bigint NOT NULL,
    driver_user_id uuid NOT NULL,
    document_type character varying(32) NOT NULL,
    title character varying(160) NOT NULL,
    expires_at timestamp with time zone,
    notes text,
    reminder_30_sent_at timestamp with time zone,
    reminder_7_sent_at timestamp with time zone,
    reminder_1_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    verification_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    verified_by_user_id uuid,
    verified_at timestamp with time zone,
    verification_note text,
    CONSTRAINT driver_documents_document_type_check CHECK (((document_type)::text = ANY ((ARRAY['license'::character varying, 'insurance'::character varying, 'registration'::character varying, 'vehicle_registration'::character varying, 'other'::character varying])::text[]))),
    CONSTRAINT driver_documents_verification_status_check CHECK (((verification_status)::text = ANY ((ARRAY['pending'::character varying, 'verified'::character varying, 'rejected'::character varying])::text[])))
);


ALTER TABLE public.driver_documents OWNER TO baseline_fixture_owner;

--
-- Name: driver_documents_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.driver_documents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.driver_documents_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: driver_documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.driver_documents_id_seq OWNED BY public.driver_documents.id;


--
-- Name: email_digest_queue; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.email_digest_queue (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    notification_id bigint,
    digest_type character varying(20),
    queued_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    sent_at timestamp without time zone,
    notification_type text,
    title text,
    body text,
    delivery_key text,
    attempt_count integer DEFAULT 0 NOT NULL,
    dead_lettered_at timestamp with time zone,
    CONSTRAINT email_digest_queue_payload_check CHECK (((notification_id IS NOT NULL) OR ((title IS NOT NULL) AND (delivery_key IS NOT NULL))))
);


ALTER TABLE public.email_digest_queue OWNER TO baseline_fixture_owner;

--
-- Name: email_digest_queue_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.email_digest_queue_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.email_digest_queue_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: email_digest_queue_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.email_digest_queue_id_seq OWNED BY public.email_digest_queue.id;


--
-- Name: email_digest_snapshot_envelopes; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.email_digest_snapshot_envelopes (
    queue_id bigint NOT NULL,
    title_encrypted text NOT NULL,
    body_encrypted text NOT NULL,
    encryption_version smallint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT email_digest_snapshot_envelopes_encryption_version_check CHECK ((encryption_version = 2))
);


ALTER TABLE public.email_digest_snapshot_envelopes OWNER TO baseline_fixture_owner;

--
-- Name: email_unsubscribe_tokens; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.email_unsubscribe_tokens (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    token character varying(255) NOT NULL,
    category character varying(100),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    used_at timestamp without time zone
);


ALTER TABLE public.email_unsubscribe_tokens OWNER TO baseline_fixture_owner;

--
-- Name: email_unsubscribe_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.email_unsubscribe_tokens_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.email_unsubscribe_tokens_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: email_unsubscribe_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.email_unsubscribe_tokens_id_seq OWNED BY public.email_unsubscribe_tokens.id;


--
-- Name: encryption_rotation_runs; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.encryption_rotation_runs (
    id bigint NOT NULL,
    mode character varying(20) DEFAULT 'sweep'::character varying NOT NULL,
    actor_user_id uuid,
    converted integer DEFAULT 0 NOT NULL,
    skipped_concurrent integer DEFAULT 0 NOT NULL,
    errors integer DEFAULT 0 NOT NULL,
    report jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.encryption_rotation_runs OWNER TO baseline_fixture_owner;

--
-- Name: encryption_rotation_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.encryption_rotation_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.encryption_rotation_runs_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: encryption_rotation_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.encryption_rotation_runs_id_seq OWNED BY public.encryption_rotation_runs.id;


--
-- Name: enforcement_actions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.enforcement_actions (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    action_type character varying(20) NOT NULL,
    reason character varying(50) NOT NULL,
    report_id bigint,
    description text,
    restrictions json,
    effective_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    expires_at timestamp without time zone,
    is_active boolean DEFAULT true,
    issued_by uuid,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.enforcement_actions OWNER TO baseline_fixture_owner;

--
-- Name: enforcement_actions_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.enforcement_actions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.enforcement_actions_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: enforcement_actions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.enforcement_actions_id_seq OWNED BY public.enforcement_actions.id;


--
-- Name: enforcement_appeals; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.enforcement_appeals (
    id bigint NOT NULL,
    enforcement_id bigint NOT NULL,
    user_id uuid NOT NULL,
    appeal_text text NOT NULL,
    evidence jsonb DEFAULT '[]'::jsonb,
    status character varying(20) DEFAULT 'pending'::character varying,
    reviewed_by uuid,
    admin_notes text,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.enforcement_appeals OWNER TO baseline_fixture_owner;

--
-- Name: enforcement_appeals_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.enforcement_appeals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.enforcement_appeals_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: enforcement_appeals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.enforcement_appeals_id_seq OWNED BY public.enforcement_appeals.id;


--
-- Name: enforcement_audit_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.enforcement_audit_log (
    id bigint NOT NULL,
    admin_id uuid NOT NULL,
    action character varying(50) NOT NULL,
    target_user_id uuid,
    report_id bigint,
    enforcement_id bigint,
    changes json,
    reason_for_action text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.enforcement_audit_log OWNER TO baseline_fixture_owner;

--
-- Name: enforcement_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.enforcement_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.enforcement_audit_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: enforcement_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.enforcement_audit_log_id_seq OWNED BY public.enforcement_audit_log.id;


--
-- Name: entity_ids; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.entity_ids (
    public_id text NOT NULL,
    entity_type text NOT NULL,
    entity_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone
);


ALTER TABLE public.entity_ids OWNER TO baseline_fixture_owner;

--
-- Name: entity_intents; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.entity_intents (
    id bigint NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    node_id integer NOT NULL,
    confidence numeric NOT NULL,
    source text NOT NULL,
    model text,
    model_digest text,
    prompt_version text,
    prompt_hash character(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    superseded_at timestamp with time zone,
    CONSTRAINT entity_intents_confidence_check CHECK (((confidence >= (0)::numeric) AND (confidence <= (1)::numeric))),
    CONSTRAINT entity_intents_source_check CHECK ((source = ANY (ARRAY['rules'::text, 'ollama'::text, 'admin'::text])))
);


ALTER TABLE public.entity_intents OWNER TO baseline_fixture_owner;

--
-- Name: entity_intents_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.entity_intents_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.entity_intents_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: entity_intents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.entity_intents_id_seq OWNED BY public.entity_intents.id;


--
-- Name: entity_links; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.entity_links (
    id bigint NOT NULL,
    subject_id text NOT NULL,
    object_id text NOT NULL,
    relation text NOT NULL,
    share numeric,
    granted_by text,
    valid_from timestamp with time zone DEFAULT now() NOT NULL,
    valid_to timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chk_entity_links_relation CHECK ((relation = ANY (ARRAY['owns'::text, 'belongs_to'::text, 'acts_as'::text, 'manages'::text, 'represents'::text, 'duplicate_of'::text]))),
    CONSTRAINT entity_links_check CHECK ((subject_id <> object_id)),
    CONSTRAINT entity_links_share_check CHECK (((share IS NULL) OR ((share >= (0)::numeric) AND (share <= (100)::numeric))))
);


ALTER TABLE public.entity_links OWNER TO baseline_fixture_owner;

--
-- Name: entity_links_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.entity_links_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.entity_links_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: entity_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.entity_links_id_seq OWNED BY public.entity_links.id;


--
-- Name: equipment_extensions; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.equipment_extensions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id bigint NOT NULL,
    requested_by uuid NOT NULL,
    old_end date NOT NULL,
    requested_end date NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    request_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    decided_by uuid,
    CONSTRAINT equipment_extensions_check CHECK ((requested_end > old_end)),
    CONSTRAINT equipment_extensions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'declined'::text, 'cancelled'::text])))
);


ALTER TABLE public.equipment_extensions OWNER TO baseline_fixture_owner;

--
-- Name: equipment_missing_accessories; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.equipment_missing_accessories (
    report_id uuid NOT NULL,
    items jsonb NOT NULL,
    resolved_at timestamp with time zone,
    resolution text,
    version integer DEFAULT 1 NOT NULL,
    ack_status text DEFAULT 'pending'::text NOT NULL,
    acknowledged_by uuid,
    acknowledged_at timestamp with time zone,
    CONSTRAINT equipment_missing_accessories_ack_status_check CHECK ((ack_status = ANY (ARRAY['pending'::text, 'acknowledged'::text, 'disputed'::text])))
);


ALTER TABLE public.equipment_missing_accessories OWNER TO baseline_fixture_owner;

--
-- Name: equipment_records; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.equipment_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tool_id bigint NOT NULL,
    booking_id bigint,
    actor_id uuid NOT NULL,
    kind text NOT NULL,
    notes text NOT NULL,
    occurred_on date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT equipment_records_kind_check CHECK ((kind = ANY (ARRAY['repair'::text, 'late_return_followup'::text]))),
    CONSTRAINT equipment_records_notes_check CHECK (((length(notes) >= 1) AND (length(notes) <= 2000)))
);


ALTER TABLE public.equipment_records OWNER TO baseline_fixture_owner;

--
-- Name: equipment_reports; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.equipment_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    booking_id bigint NOT NULL,
    actor_id uuid NOT NULL,
    phase text NOT NULL,
    version integer NOT NULL,
    counts jsonb NOT NULL,
    checklist jsonb NOT NULL,
    notes text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT equipment_reports_notes_check CHECK (((length(notes) >= 1) AND (length(notes) <= 2000))),
    CONSTRAINT equipment_reports_phase_check CHECK ((phase = ANY (ARRAY['pickup'::text, 'return'::text])))
);


ALTER TABLE public.equipment_reports OWNER TO baseline_fixture_owner;

--
-- Name: escalation_history; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.escalation_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    conversation_id uuid NOT NULL,
    business_id integer NOT NULL,
    escalation_policy_id uuid,
    from_agent_id uuid,
    to_agent_id uuid,
    from_team_id uuid,
    to_team_id uuid,
    escalation_step_number integer,
    escalation_reason text,
    resolved_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    execution_source character varying(20) DEFAULT 'manual'::character varying NOT NULL,
    CONSTRAINT escalation_history_execution_source_check CHECK (((execution_source)::text = ANY ((ARRAY['manual'::character varying, 'sweeper'::character varying])::text[])))
);


ALTER TABLE public.escalation_history OWNER TO baseline_fixture_owner;

--
-- Name: escalation_policies; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.escalation_policies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_id integer NOT NULL,
    policy_name character varying(100) NOT NULL,
    description text,
    trigger_condition character varying(100),
    escalation_delay_minutes integer DEFAULT 5,
    max_escalation_steps integer DEFAULT 3,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.escalation_policies OWNER TO baseline_fixture_owner;

--
-- Name: escalation_steps; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.escalation_steps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    policy_id uuid NOT NULL,
    step_number integer NOT NULL,
    escalate_to_team_id uuid,
    escalate_to_agent_id uuid,
    escalate_to_manager boolean DEFAULT false,
    wait_minutes integer DEFAULT 5,
    notify_method character varying(50),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


ALTER TABLE public.escalation_steps OWNER TO baseline_fixture_owner;

--
-- Name: expenses; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.expenses (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    type character varying(10) DEFAULT 'expense'::character varying NOT NULL,
    amount numeric(12,2) NOT NULL,
    category character varying(60) NOT NULL,
    description character varying(255),
    occurred_at date DEFAULT CURRENT_DATE NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    frequency character varying(20) DEFAULT 'one_time'::character varying,
    is_recurring boolean DEFAULT false NOT NULL,
    recurring_start_date date,
    recurring_end_date date,
    business_id integer,
    client_id uuid,
    CONSTRAINT expenses_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT expenses_frequency_check CHECK (((frequency)::text = ANY ((ARRAY['one_time'::character varying, 'daily'::character varying, 'weekly'::character varying, 'bi_weekly'::character varying, 'monthly'::character varying, 'quarterly'::character varying, 'yearly'::character varying])::text[]))),
    CONSTRAINT expenses_type_check CHECK (((type)::text = ANY ((ARRAY['income'::character varying, 'expense'::character varying])::text[])))
);


ALTER TABLE public.expenses OWNER TO baseline_fixture_owner;

--
-- Name: expenses_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.expenses_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.expenses_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: expenses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.expenses_id_seq OWNED BY public.expenses.id;


--
-- Name: external_refund_attempts; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.external_refund_attempts (
    id bigint NOT NULL,
    rail character varying(64) NOT NULL,
    reference_id character varying(255) NOT NULL,
    provider_payment_intent_id character varying(255) NOT NULL,
    provider_account_id character varying(255),
    amount_cents bigint NOT NULL,
    currency character(3) DEFAULT 'USD'::bpchar NOT NULL,
    reason text,
    idempotency_key character varying(255) NOT NULL,
    provider_refund_id character varying(255),
    status character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    provider_payload jsonb,
    reconciliation_attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    last_error text,
    actor_user_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT external_refund_attempts_amount_cents_check CHECK ((amount_cents > 0)),
    CONSTRAINT external_refund_attempts_reconciliation_attempts_check CHECK ((reconciliation_attempts >= 0)),
    CONSTRAINT external_refund_attempts_status_check CHECK (((status)::text = ANY ((ARRAY['pending'::character varying, 'succeeded'::character varying, 'failed'::character varying, 'canceled'::character varying])::text[])))
);


ALTER TABLE public.external_refund_attempts OWNER TO baseline_fixture_owner;

--
-- Name: external_refund_attempts_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.external_refund_attempts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.external_refund_attempts_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: external_refund_attempts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.external_refund_attempts_id_seq OWNED BY public.external_refund_attempts.id;


--
-- Name: feature_flags; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.feature_flags (
    id integer NOT NULL,
    key character varying(100) NOT NULL,
    is_enabled boolean DEFAULT false NOT NULL,
    description text,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.feature_flags OWNER TO baseline_fixture_owner;

--
-- Name: feature_flags_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.feature_flags_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.feature_flags_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: feature_flags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.feature_flags_id_seq OWNED BY public.feature_flags.id;


--
-- Name: fee_change_log; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.fee_change_log (
    id bigint NOT NULL,
    config_key character varying(100) NOT NULL,
    old_value numeric(10,4) NOT NULL,
    new_value numeric(10,4) NOT NULL,
    changed_by uuid,
    reason text,
    ip_hash character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.fee_change_log OWNER TO baseline_fixture_owner;

--
-- Name: fee_change_log_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.fee_change_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.fee_change_log_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: fee_change_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.fee_change_log_id_seq OWNED BY public.fee_change_log.id;


--
-- Name: fee_config; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.fee_config (
    id integer NOT NULL,
    key character varying(100) NOT NULL,
    value numeric(10,4) NOT NULL,
    value_type character varying(20) DEFAULT 'percentage'::character varying NOT NULL,
    label character varying(255) NOT NULL,
    description text,
    min_value numeric(10,4),
    max_value numeric(10,4),
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


ALTER TABLE public.fee_config OWNER TO baseline_fixture_owner;

--
-- Name: fee_config_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.fee_config_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.fee_config_id_seq OWNER TO baseline_fixture_owner;

--
-- Name: fee_config_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: baseline_fixture_owner
--

ALTER SEQUENCE public.fee_config_id_seq OWNED BY public.fee_config.id;


--
-- Name: fee_rules; Type: TABLE; Schema: public; Owner: baseline_fixture_owner
--

CREATE TABLE public.fee_rules (
    id integer NOT NULL,
    fee_type character varying(60) NOT NULL,
    scope character varying(30) NOT NULL,
    scope_id integer,
    lane_id integer,
    category character varying(120),
    amount_cents integer DEFAULT 0,
    pct_of_product numeric(6,4) DEFAULT 0,
    min_cents integer DEFAULT 0,
    max_cents integer,
    priority smallint DEFAULT 0,
    is_active boolean DEFAULT true,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now()
);


ALTER TABLE public.fee_rules OWNER TO baseline_fixture_owner;

--
-- Name: fee_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: baseline_fixture_owner
--

CREATE SEQUENCE public.fee_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE public.fee_rules_id_seq OWNER TO baseline_fixture_owner;

