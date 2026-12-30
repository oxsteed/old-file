-- Reviewed second static reference batch; isolated fixture only.
-- Source literals preserved, qualify public and strip empty-table conflict clause.
-- Exact reviewed source: 20261027110200_credit_limits_as_data.sql
INSERT INTO public.credit_limit_reference_rates (currency_code, units_per_usd, source, as_of) VALUES
  ('USD', 1, 'base', '2026-10-27'),
  ('AED', 3.6725, 'seed-approximate', '2026-10-27'), ('AUD', 1.52, 'seed-approximate', '2026-10-27'),
  ('BRL', 5.40, 'seed-approximate', '2026-10-27'), ('CAD', 1.39, 'seed-approximate', '2026-10-27'),
  ('CHF', 0.80, 'seed-approximate', '2026-10-27'), ('CNY', 7.10, 'seed-approximate', '2026-10-27'),
  ('CZK', 21.0, 'seed-approximate', '2026-10-27'), ('DOP', 63.0, 'seed-approximate', '2026-10-27'),
  ('EGP', 48.0, 'seed-approximate', '2026-10-27'), ('EUR', 0.86, 'seed-approximate', '2026-10-27'),
  ('GBP', 0.75, 'seed-approximate', '2026-10-27'), ('HKD', 7.78, 'seed-approximate', '2026-10-27'),
  ('HTG', 130.65, 'BRH taux de reference (seed)', '2026-10-27'), ('HUF', 335, 'seed-approximate', '2026-10-27'),
  ('ILS', 3.30, 'seed-approximate', '2026-10-27'), ('INR', 88.0, 'seed-approximate', '2026-10-27'),
  ('MAD', 9.20, 'seed-approximate', '2026-10-27'), ('MXN', 18.4, 'seed-approximate', '2026-10-27'),
  ('NGN', 1460, 'seed-approximate', '2026-10-27'), ('NOK', 10.1, 'seed-approximate', '2026-10-27'),
  ('NZD', 1.74, 'seed-approximate', '2026-10-27'), ('PHP', 58.0, 'seed-approximate', '2026-10-27'),
  ('PLN', 3.65, 'seed-approximate', '2026-10-27'), ('RON', 4.37, 'seed-approximate', '2026-10-27'),
  ('SAR', 3.75, 'seed-approximate', '2026-10-27'), ('SEK', 9.50, 'seed-approximate', '2026-10-27'),
  ('SGD', 1.30, 'seed-approximate', '2026-10-27'), ('THB', 32.5, 'seed-approximate', '2026-10-27'),
  ('TRY', 42.0, 'seed-approximate', '2026-10-27'), ('ZAR', 17.3, 'seed-approximate', '2026-10-27'),
  ('BHD', 0.376, 'seed-approximate', '2026-10-27'), ('IQD', 1310, 'seed-approximate', '2026-10-27'),
  ('JOD', 0.709, 'seed-approximate', '2026-10-27'), ('KWD', 0.306, 'seed-approximate', '2026-10-27'),
  ('LYD', 5.45, 'seed-approximate', '2026-10-27'), ('OMR', 0.3845, 'seed-approximate', '2026-10-27'),
  ('TND', 2.95, 'seed-approximate', '2026-10-27'), ('CLP', 950, 'seed-approximate', '2026-10-27'),
  ('ISK', 123, 'seed-approximate', '2026-10-27'), ('JPY', 152, 'seed-approximate', '2026-10-27'),
  ('KRW', 1430, 'seed-approximate', '2026-10-27'), ('PYG', 7100, 'seed-approximate', '2026-10-27'),
  ('UGX', 3450, 'seed-approximate', '2026-10-27'), ('VND', 26300, 'seed-approximate', '2026-10-27'),
  ('VUV', 120, 'seed-approximate', '2026-10-27'), ('XAF', 563, 'seed-approximate', '2026-10-27'),
  ('XOF', 563, 'seed-approximate', '2026-10-27'), ('XPF', 102.6, 'seed-approximate', '2026-10-27'),
  ('KES', 129, 'seed-approximate', '2026-10-27');

-- Exact reviewed source: 20261027120000_credit_sanctions_lists.sql
INSERT INTO public.credit_sanctions_list_sources (id, display_name, authority, format, url, aux_url, required, max_age_hours) VALUES
  ('ofac_sdn', 'OFAC Specially Designated Nationals', 'US Treasury OFAC', 'ofac_csv',
   'https://sanctionslistservice.ofac.treas.gov/api/publicationpreview/exports/sdn.csv',
   'https://sanctionslistservice.ofac.treas.gov/api/publicationpreview/exports/alt.csv', TRUE, 72),
  ('ofac_cons', 'OFAC Consolidated (non-SDN)', 'US Treasury OFAC', 'ofac_csv',
   'https://sanctionslistservice.ofac.treas.gov/api/publicationpreview/exports/cons_prim.csv',
   'https://sanctionslistservice.ofac.treas.gov/api/publicationpreview/exports/cons_alt.csv', TRUE, 72),
  ('un', 'UN Security Council Consolidated List (incl. Haiti 2653 regime)', 'United Nations', 'un_xml',
   'https://scsanctions.un.org/resources/xml/en/consolidated.xml', NULL, TRUE, 72),
  ('eu', 'EU Financial Sanctions (consolidated)', 'European Commission', 'eu_xml',
   'https://webgate.ec.europa.eu/fsd/fsf/public/files/xmlFullSanctionsList_1_1/content?token=dG9rZW4tMjAxNw', NULL, TRUE, 96),
  ('uk', 'UK Sanctions List', 'UK FCDO', 'uk_xml',
   'https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.xml', NULL, TRUE, 96),
  ('ca_sema', 'Canada Consolidated Autonomous Sanctions (SEMA)', 'Global Affairs Canada', 'sema_xml',
   'https://www.international.gc.ca/world-monde/assets/office_docs/international_relations-relations_internationales/sanctions/sema-lmes.xml', NULL, TRUE, 168),
  ('custom_ht', 'OxSteed custom list (Haiti designations and internal)', 'OxSteed compliance (two administrators)', 'custom',
   NULL, NULL, FALSE, 2160);

-- Exact reviewed source: 20261103120800_customer360_queues.sql
INSERT INTO public.customer360_queues (queue_key, name, description, sla_minutes, feed) VALUES
  ('anomalies', 'Anomaly alerts', 'Open anomaly alerts, fed automatically.', 240, 'anomalies'),
  ('link_reviews', 'Duplicate reviews', 'Duplicate findings waiting for a second admin.', 1440, 'link_reviews'),
  ('general', 'General follow-up', 'Customers added by staff for follow-up.', 1440, NULL);

-- Exact reviewed source: 247_oxsteed_logistics.sql
INSERT INTO public.logistics_lanes
  (code, name, origin_country, destination_country, freight_options, customs_complexity, risk_tier, default_markup_pct, requires_business_verification)
VALUES
  ('cn_us_wholesale',         'China → US Wholesale',              'CN','US', ARRAY['sea_fcl','sea_lcl','air']::public.freight_option[], 3, 'managed',    0.20, true),
  ('cn_ht_pooled',            'China → Haiti Pooled Import',       'CN','HT', ARRAY['sea_lcl','sea_fcl']::public.freight_option[],       4, 'managed',    0.25, false),
  ('us_ht_diaspora',          'US → Haiti Diaspora Distribution',  'US','HT', ARRAY['air','courier','sea_lcl']::public.freight_option[],  3, 'managed',    0.18, false),
  ('us_domestic_wholesale',   'US Domestic Pooled Wholesale',      'US','US', ARRAY['road','courier']::public.freight_option[],           1, 'low',        0.12, false),
  ('cn_ca_business',          'China → Canada Business',           'CN','CA', ARRAY['sea_fcl','sea_lcl']::public.freight_option[],        3, 'managed',    0.20, true),
  ('us_mx_wholesale',         'US → Mexico Wholesale',             'US','MX', ARRAY['road','sea_lcl']::public.freight_option[],           2, 'managed',    0.15, true),
  ('cn_uk_wholesale',         'China → UK Wholesale',              'CN','GB', ARRAY['sea_fcl','sea_lcl','air']::public.freight_option[],  3, 'managed',    0.20, true),
  ('us_caribbean_distribution','US → Caribbean Distribution',      'US','*',  ARRAY['sea_lcl','air','courier']::public.freight_option[],  3, 'managed',    0.18, false);

-- Exact reviewed source: 247_oxsteed_logistics.sql
INSERT INTO public.fee_rules (fee_type, scope, pct_of_product, priority, is_active)
VALUES
  ('origin_handling',   'global', 0.005, 0, true),
  ('sourcing',          'global', 0.025, 0, true),
  ('oxsteed_markup',    'global', 0.150, 0, true),
  ('customs_admin',     'global', 0.010, 0, true),
  ('warehouse',         'global', 0.008, 0, true),
  ('risk_surcharge',    'global', 0.000, 0, true);

-- Exact reviewed source: 20261217110000_oxsteed_logistics_parcels.sql
INSERT INTO public.logistics_parcel_config (key, value) VALUES
  ('enabled', 'true'::jsonb),
  ('station_parcels_enabled', 'true'::jsonb),
  ('last_mile_enabled', 'true'::jsonb),
  ('diaspora_enabled', 'true'::jsonb),
  ('merchant_enabled', 'true'::jsonb),
  ('base_minor_usd', '300'::jsonb),
  ('per_km_minor_usd', '12'::jsonb),
  ('per_kg_minor_usd', '150'::jsonb),
  ('urgent_multiplier_bps', '15000'::jsonb),
  ('handling_fee_minor_usd', '75'::jsonb),
  ('insurance_rate_bps', '300'::jsonb),
  ('insurance_pool_cap_minor_usd', '10000000'::jsonb),
  ('driver_share_bps', '7000'::jsonb),
  ('storage_free_days', '7'::jsonb),
  ('storage_fee_per_day_minor_usd', '50'::jsonb),
  ('storage_hold_days', '30'::jsonb),
  ('cold_chain_max_hours', '12'::jsonb),
  ('no_bond_declared_cap_minor_usd', '20000'::jsonb),
  ('prohibited_categories', '["weapons","explosives","illegal_drugs","live_animals","hazardous_chemicals","counterfeit_goods"]'::jsonb);

-- Exact reviewed source: 001_initial_schema.sql
INSERT INTO public.markets (name, slug, city, state, zip_codes, is_active, launched_at)
VALUES (
  'Springfield, OH',
  'springfield-oh',
  'Springfield',
  'OH',
  ARRAY['45501','45502','45503','45504','45505',
        '45506'],
  true,
  now()
);

-- Exact reviewed source: 043_preferred_helper_hold_and_fk.sql
INSERT INTO public.planned_need_templates (name, category, default_title, default_estimated_cost, default_recurrence_type, default_recurrence_interval_days, icon, sort_order)
VALUES
  ('Oil Change', 'car_care', 'Oil Change', 75.00, 'floating', 90, 'oil-can', 1),
  ('Tire Rotation', 'car_care', 'Tire Rotation', 40.00, 'fixed', 180, 'tire', 2),
  ('Brake Inspection', 'car_care', 'Brake Inspection', 150.00, 'fixed', 365, 'brake', 3),
  ('Dentist Visit', 'personal_care', 'Dentist Cleaning', 200.00, 'fixed', 180, 'tooth', 4),
  ('Annual Checkup', 'personal_care', 'Annual Physical', 250.00, 'fixed', 365, 'heart', 5),
  ('Haircut', 'personal_care', 'Haircut', 35.00, 'floating', 30, 'scissors', 6),
  ('HVAC Service', 'other', 'HVAC Maintenance', 150.00, 'fixed', 365, 'thermometer', 7),
  ('Lawn Care', 'other', 'Lawn Mowing', 50.00, 'floating', 14, 'leaf', 8);

-- Exact reviewed source: 160_location_based_pricing.sql
INSERT INTO public.pricing_overrides
  (country_code, price_cents, currency_code, is_active, created_at)
VALUES
  -- Default (fallback to US pricing)
  ('US', 2900, 'USD', TRUE, NOW()),
  ('CA', 3500, 'CAD', TRUE, NOW()),
  ('GB', 2300, 'GBP', TRUE, NOW()),
  ('DE', 2700, 'EUR', TRUE, NOW()),
  ('FR', 2700, 'EUR', TRUE, NOW()),
  ('ES', 2700, 'EUR', TRUE, NOW()),
  ('IT', 2700, 'EUR', TRUE, NOW()),
  ('NL', 2700, 'EUR', TRUE, NOW()),
  ('SE', 2900, 'SEK', TRUE, NOW()),
  ('CH', 3200, 'CHF', TRUE, NOW()),
  ('AU', 4500, 'AUD', TRUE, NOW()),
  ('NZ', 4700, 'NZD', TRUE, NOW()),
  ('JP', 3200, 'JPY', TRUE, NOW()),
  ('SG', 4200, 'SGD', TRUE, NOW()),
  ('HK', 2300, 'HKD', TRUE, NOW()),
  ('IN', 25000, 'INR', TRUE, NOW()),  -- PPP adjusted (~$3 USD equivalent)
  ('BR', 15000, 'BRL', TRUE, NOW()),  -- PPP adjusted (~$3 USD equivalent)
  ('MX', 59000, 'MXN', TRUE, NOW()), -- PPP adjusted (~$3 USD equivalent)
  ('AR', 10000, 'ARS', TRUE, NOW()), -- PPP adjusted (~$3 USD equivalent)
  ('ZA', 5500, 'ZAR', TRUE, NOW()),  -- PPP adjusted (~$3 USD equivalent)
  ('NG', 14000, 'NGN', TRUE, NOW()), -- PPP adjusted (~$3 USD equivalent)
  ('PH', 1600, 'PHP', TRUE, NOW()),  -- PPP adjusted (~$3 USD equivalent)
  ('TH', 10500, 'THB', TRUE, NOW()), -- PPP adjusted (~$3 USD equivalent)
  ('VN', 670000, 'VND', TRUE, NOW()) -- PPP adjusted (~$3 USD equivalent)
;

-- Exact reviewed source: 20261209133310_site_links.sql
INSERT INTO public.site_links (key, url) VALUES
  ('appStore', 'https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367');

-- Exact reviewed source: 245_team_roles_permissions_access_codes.sql
INSERT INTO public.team_roles (code, name, description, sort_order) VALUES
  ('owner',          'Owner',          'Full control of the business workspace.',         10),
  ('manager',        'Manager',        'Day-to-day operations without true ownership.',    20),
  ('representative', 'Representative', 'Handles leads, follow-ups, and sales conversion.', 30),
  ('employee',       'Employee',       'Handles assigned work only.',                       40),
  ('support_agent',  'Support Agent',  'Handles support chat, ticketing, and triage.',     50);

-- Exact reviewed source: 946_staff_invites_onboarding.sql
INSERT INTO public.team_job_roles (code, name, description, base_role, permission_codes, sort_order) VALUES
  ('cashier',    'Cashier',    'Runs the register: takes orders and payments.', 'employee',
   ARRAY['orders.view', 'pos.use', 'display.view'], 10),
  ('server',     'Server',     'Takes table orders and follows them through the kitchen.', 'employee',
   ARRAY['orders.view', 'pos.use', 'kitchen.view', 'display.view'], 20),
  ('cook',       'Cook',       'Works the kitchen queue and advances preparation states.', 'employee',
   ARRAY['orders.view', 'kitchen.view', 'kitchen.update', 'display.view'], 30),
  ('shift_lead', 'Shift lead', 'Runs a shift: orders, POS and displays, without menu or settings access.', 'employee',
   ARRAY['orders.view', 'orders.manage', 'pos.use', 'pos.manage', 'kitchen.view', 'kitchen.update', 'display.view', 'display.manage'], 40);

-- Exact reviewed source: 246_corporate_hierarchy.sql
INSERT INTO public.corporate_permissions (code, group_key, description) VALUES
  -- platform.* (cross-cutting OxSteed product surface)
  ('platform.view_dashboard',        'platform',   'View admin dashboard.'),
  ('platform.view_users',            'platform',   'View user records.'),
  ('platform.edit_users',            'platform',   'Edit user records.'),
  ('platform.suspend_users',         'platform',   'Suspend or restrict users.'),
  ('platform.view_jobs',             'platform',   'View jobs across the platform.'),
  ('platform.moderate_jobs',         'platform',   'Edit or delete jobs.'),
  ('platform.view_businesses',       'platform',   'View businesses.'),
  ('platform.moderate_businesses',   'platform',   'Edit, flag, or deactivate businesses.'),
  ('platform.view_audit_log',        'platform',   'View the admin audit log.'),
  -- engineering.*
  ('engineering.feature_flags',      'engineering','Toggle feature flags.'),
  ('engineering.run_migrations',     'engineering','Run database migrations.'),
  ('engineering.view_logs',          'engineering','View server logs.'),
  ('engineering.view_metrics',       'engineering','View infrastructure metrics.'),
  ('engineering.deploy',             'engineering','Trigger or approve deploys.'),
  ('engineering.manage_api_keys',    'engineering','Create or revoke API keys.'),
  -- operations.*
  ('operations.view_marketplace_ops','operations', 'View marketplace operations queue.'),
  ('operations.manage_marketplace_ops','operations','Action on marketplace operations queue.'),
  ('operations.onboard_helpers',     'operations', 'Onboard new helpers.'),
  ('operations.verify_helpers',      'operations', 'Approve or reject helper verification.'),
  ('operations.handle_disputes',     'operations', 'Resolve disputes between parties.'),
  ('operations.escrow_actions',      'operations', 'Capture or release escrow funds.'),
  ('operations.support_tickets',     'operations', 'View and respond to support tickets.'),
  -- finance.*
  ('finance.view_financials',        'finance',    'View revenue, fees, and financial reports.'),
  ('finance.view_payouts',           'finance',    'View payout queue.'),
  ('finance.process_payouts',        'finance',    'Initiate or approve payouts.'),
  ('finance.issue_refunds',          'finance',    'Issue refunds to customers.'),
  ('finance.view_payroll',           'finance',    'View payroll information.'),
  ('finance.manage_pricing',         'finance',    'Edit pricing or fees.'),
  ('finance.export_financials',      'finance',    'Export financial data.'),
  -- legal.*
  ('legal.view_contracts',           'legal',      'View contracts and signed agreements.'),
  ('legal.manage_contracts',         'legal',      'Create or edit contracts.'),
  ('legal.view_legal_audit',         'legal',      'View legal audit log.'),
  ('legal.handle_ccpa_gdpr',         'legal',      'Handle CCPA / GDPR requests.'),
  ('legal.compliance_reports',       'legal',      'Generate compliance reports.'),
  -- marketing.*
  ('marketing.view_campaigns',       'marketing',  'View marketing campaigns.'),
  ('marketing.manage_campaigns',     'marketing',  'Create or edit marketing campaigns.'),
  ('marketing.send_broadcast',       'marketing',  'Send broadcast emails or SMS.'),
  ('marketing.view_analytics',       'marketing',  'View marketing analytics.'),
  ('marketing.manage_content',       'marketing',  'Manage marketing content and copy.'),
  ('marketing.manage_seo',           'marketing',  'Manage SEO and SEM settings.'),
  -- people.*
  ('people.view_team',               'people',     'View internal team roster.'),
  ('people.manage_team',             'people',     'Assign corporate titles and manage staff.'),
  ('people.view_pii',                'people',     'View internal staff PII.'),
  -- data.*
  ('data.view_analytics',            'data',       'View product analytics.'),
  ('data.export_data',               'data',       'Export platform data.'),
  ('data.manage_pipelines',          'data',       'Manage data pipelines.'),
  ('data.user_research',             'data',       'Run user research studies.'),
  -- corporate.* (self-management of the corporate hierarchy)
  ('corporate.view_org_chart',       'corporate',  'View the corporate org chart.'),
  ('corporate.assign_titles',        'corporate',  'Assign corporate titles to admins.'),
  ('corporate.manage_departments',   'corporate',  'Manage corporate departments and titles.'),
  ('corporate.set_overrides',        'corporate',  'Set per-assignment permission overrides.');

-- Exact reviewed source: 20261222191000_writing_assistant.sql
INSERT INTO public.writing_assistant_settings (id, enabled)
VALUES (1, TRUE);

-- Exact reviewed source: 286_growth_programs_wholesale.sql
INSERT INTO public.wholesale_listings (title, subtitle, icon_name, save_percent, joined_count, category, external_url, sort_order)
VALUES
  (
    'Pressure washer bundle',
    'Commercial grade 3200 PSI kit with hoses and surface cleaner',
    'shippingbox.fill',
    22.0,
    14,
    'equipment',
    'https://oxsteed.com/wholesale/pressure-washer',
    10
  ),
  (
    'Commercial cleaning supplies',
    'Industrial-grade concentrates — bulk pricing for helpers and businesses',
    'shippingbox.fill',
    18.0,
    9,
    'supplies',
    'https://oxsteed.com/wholesale/cleaning-supplies',
    20
  );

-- Exact reviewed source: 286_growth_programs_wholesale.sql
INSERT INTO public.growth_programs (title, subtitle, icon_name, color_key, cta_label, cta_url, cta_type, persona_filter, sort_order)
VALUES
  (
    'Business Ascension',
    'Side income → licensed business in 6 weeks',
    'checkmark.seal.fill',
    'accent',
    'Apply',
    'https://oxsteed.com/programs/business-ascension',
    'external',
    ARRAY['helper', 'business'],
    10
  ),
  (
    'Micro-loan pre-qualify',
    'Up to $5,000 for tools and equipment',
    'creditcard.fill',
    'money',
    'Check',
    'https://oxsteed.com/programs/micro-loan',
    'external',
    NULL,
    20
  ),
  (
    'Local grants',
    'Matched grants for your trade and location',
    'gift.fill',
    'goals',
    'View',
    'https://oxsteed.com/programs/grants',
    'external',
    NULL,
    30
  );

-- Exact reviewed source: 293_growth_financing_grants.sql
INSERT INTO public.growth_grants
  (id, name, sponsor, amount, eligibility, deadline, apply_url, category, persona_filter, sort_order)
VALUES
  ('wioa-training', 'Workforce Innovation & Opportunity Act (WIOA)', 'U.S. Dept. of Labor',
   'Up to $10,000', 'Unemployed or underemployed adults seeking vocational training',
   NULL, 'https://www.careeronestop.org/LocalHelp/find-american-job-centers.aspx', 'federal',
   NULL, 10),
  ('sbir', 'Small Business Innovation Research (SBIR)', 'SBA',
   'Up to $275,000', 'Small businesses with innovative product or service ideas',
   NULL, 'https://www.sbir.gov', 'federal',
   ARRAY['business', 'helper'], 20),
  ('mbda', 'Minority Business Development Agency Grants', 'MBDA',
   'Varies by program', 'Minority-owned businesses and entrepreneurs',
   NULL, 'https://www.mbda.gov/grants', 'federal',
   ARRAY['business', 'helper'], 30),
  ('apprenticeship-building-america', 'Apprenticeship Building America', 'U.S. Dept. of Labor',
   'Varies', 'Training programs and employers building apprenticeship pathways',
   NULL, 'https://www.dol.gov/agencies/eta/apprenticeship/grants', 'federal',
   ARRAY['helper', 'business'], 40),
  ('kiva-us', 'Kiva U.S. Microloans', 'Kiva',
   'Up to $15,000', 'Small businesses and entrepreneurs seeking zero-interest community-backed capital',
   NULL, 'https://www.kiva.org/borrow', 'nonprofit',
   NULL, 50),
  ('accion-opportunity-fund', 'Accion Opportunity Fund', 'Accion Opportunity Fund',
   'Loans and advising', 'Small businesses seeking capital, coaching, and financial support',
   NULL, 'https://aofund.org', 'nonprofit',
   NULL, 60);

-- Exact reviewed source: 247_franchise_programs.sql
INSERT INTO public.franchise_programs (
  code,
  name,
  description,
  default_currency,
  initial_fee_cents,
  royalty_bps,
  marketing_fee_bps,
  term_years,
  renewal_term_years,
  territory_policy,
  training_summary,
  support_summary
) VALUES (
  'oxsteed-global',
  'OxSteed Global Franchise Program',
  'Default program for evaluating, approving, and launching franchise stores in any supported country.',
  'USD',
  2500000,
  600,
  200,
  5,
  5,
  'Territories are reviewed case-by-case by country, region, and launch density.',
  'Includes launch planning, operations enablement, support playbooks, and local-market setup.',
  'Includes onboarding, launch readiness reviews, and post-opening operational support.'
);
