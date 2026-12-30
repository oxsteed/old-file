-- Four source-derived static reference tables; isolated fixture only.
-- Exactly qualify public and remove ON CONFLICT DO NOTHING because pre-data
-- has no post-data uniqueness constraints; empty preflight required.
-- Exact reviewed source: 762_payment_rails_foundation.sql
INSERT INTO public.currency_minor_units (currency_code, exponent, stripe_amount_divisor) VALUES
  ('USD',2,1),('CAD',2,1),('GBP',2,1),('EUR',2,1),('AUD',2,1),('NZD',2,1),('CHF',2,1),
  ('MXN',2,1),('BRL',2,1),('KES',2,1),('HTG',2,1),('DOP',2,1),('JMD',2,1),('NGN',2,1),
  ('GHS',2,1),('ZAR',2,1),('INR',2,1),('PHP',2,1),('SGD',2,1),('HKD',2,1),('SEK',2,1),
  ('NOK',2,1),('DKK',2,1),('PLN',2,1),('CZK',2,1),('MAD',2,1),('XOF',0,1),('XAF',0,1),
  ('JPY',0,1),('KRW',0,1),('VND',0,1),('CLP',0,1),('PYG',0,1),('RWF',0,1),('UGX',0,100),
  ('HUF',2,100),('TWD',2,100),('ISK',0,1),
  ('KWD',3,10),('BHD',3,10),('OMR',3,10),('JOD',3,10),('TND',3,10);

-- Exact reviewed source: 20261103100000_credit_consumer_protection.sql
INSERT INTO public.credit_business_holidays (country_code, holiday_date, name) VALUES
  ('US', '2026-01-01', 'New Year''s Day'), ('US', '2026-01-19', 'Martin Luther King Jr. Day'),
  ('US', '2026-02-16', 'Washington''s Birthday'), ('US', '2026-05-25', 'Memorial Day'),
  ('US', '2026-06-19', 'Juneteenth'), ('US', '2026-07-03', 'Independence Day (observed)'),
  ('US', '2026-09-07', 'Labor Day'), ('US', '2026-10-12', 'Columbus Day'),
  ('US', '2026-11-11', 'Veterans Day'), ('US', '2026-11-26', 'Thanksgiving Day'),
  ('US', '2026-12-25', 'Christmas Day'),
  ('US', '2027-01-01', 'New Year''s Day'), ('US', '2027-01-18', 'Martin Luther King Jr. Day'),
  ('US', '2027-02-15', 'Washington''s Birthday'), ('US', '2027-05-31', 'Memorial Day'),
  ('US', '2027-06-18', 'Juneteenth (observed)'), ('US', '2027-07-05', 'Independence Day (observed)'),
  ('US', '2027-09-06', 'Labor Day'), ('US', '2027-10-11', 'Columbus Day'),
  ('US', '2027-11-11', 'Veterans Day'), ('US', '2027-11-25', 'Thanksgiving Day'),
  ('US', '2027-12-24', 'Christmas Day (observed)'),
  ('HT', '2026-01-01', 'Independence Day'), ('HT', '2026-01-02', 'Ancestors'' Day'),
  ('HT', '2026-02-16', 'Carnival Monday'), ('HT', '2026-02-17', 'Carnival Tuesday'),
  ('HT', '2026-04-03', 'Good Friday'), ('HT', '2026-05-01', 'Labour Day'),
  ('HT', '2026-05-18', 'Flag Day'), ('HT', '2026-06-04', 'Corpus Christi'),
  ('HT', '2026-08-15', 'Assumption'), ('HT', '2026-10-17', 'Dessalines Day'),
  ('HT', '2026-11-01', 'All Saints'' Day'), ('HT', '2026-11-02', 'Day of the Dead'),
  ('HT', '2026-11-18', 'Battle of Vertières'), ('HT', '2026-12-25', 'Christmas Day'),
  ('HT', '2027-01-01', 'Independence Day'), ('HT', '2027-01-02', 'Ancestors'' Day'),
  ('HT', '2027-02-08', 'Carnival Monday'), ('HT', '2027-02-09', 'Carnival Tuesday'),
  ('HT', '2027-03-26', 'Good Friday'), ('HT', '2027-05-01', 'Labour Day'),
  ('HT', '2027-05-18', 'Flag Day'), ('HT', '2027-05-27', 'Corpus Christi'),
  ('HT', '2027-08-15', 'Assumption'), ('HT', '2027-10-17', 'Dessalines Day'),
  ('HT', '2027-11-01', 'All Saints'' Day'), ('HT', '2027-11-02', 'Day of the Dead'),
  ('HT', '2027-11-18', 'Battle of Vertières'), ('HT', '2027-12-25', 'Christmas Day');

-- Exact reviewed source: 917_activity_tracking_rollout.sql
INSERT INTO public.activity_tracking_rollout(id,policy_version) VALUES(1,'growth-v1');

-- Exact reviewed source: 20261213151000_country_access_allowlist.sql
INSERT INTO public.country_access (country_code, is_open, reason)
VALUES
  ('US', TRUE, 'Seeded open: launch country (item 28 allowlist)'),
  ('HT', TRUE, 'Seeded open: launch country (item 28 allowlist)');
