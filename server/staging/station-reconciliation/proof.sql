-- Source-only S11/C06 proof. The only new tables here are disposable,
-- owner-supplied *evidence/control* records, not financial ledgers or
-- a live site/currency, payment, drawer, proof writer or settlement policy.
CREATE SCHEMA station_close_review;
REVOKE ALL ON SCHEMA station_close_review FROM PUBLIC;
CREATE TABLE station_close_review.scope (
  id uuid PRIMARY KEY, link_id uuid NOT NULL REFERENCES staffed_station.links,
  open_event uuid NOT NULL UNIQUE REFERENCES staffed_station.events,
  close_event uuid NOT NULL UNIQUE REFERENCES staffed_station.events,
  pos_shift_id bigint NOT NULL UNIQUE REFERENCES public.restaurant_pos_shifts,
  currency_code char(3) NOT NULL CHECK(currency_code ~ '^[A-Z]{3}$'),
  reviewer name NOT NULL,
  UNIQUE(link_id,pos_shift_id,currency_code)
);
-- Owner fixtures stand in for genuine independent count authorities. A POS
-- shift scalar has no native currency/drawer evidence on its own.
CREATE TABLE station_close_review.count_proof (
  scope_id uuid NOT NULL REFERENCES station_close_review.scope,
  phase text NOT NULL CHECK(phase IN ('opening','closing')),
  proof_id uuid NOT NULL UNIQUE, count_by uuid NOT NULL,
  counted_at timestamptz NOT NULL, currency_code char(3) NOT NULL,
  PRIMARY KEY(scope_id,phase)
);
CREATE TABLE station_close_review.count_notes (
  proof_id uuid NOT NULL REFERENCES station_close_review.count_proof(proof_id),
  denomination_minor bigint NOT NULL CHECK(denomination_minor>0),
  note_quantity bigint NOT NULL CHECK(note_quantity>=0),
  PRIMARY KEY(proof_id,denomination_minor)
);
-- An explicit, independent bank receipt anchor is necessary; a POS cash
-- drop itself isn't proof that any bank accepted the money.
CREATE TABLE station_close_review.bank_receipt (
  drawer_event_id bigint PRIMARY KEY REFERENCES public.restaurant_pos_drawer_events,
  scope_id uuid NOT NULL REFERENCES station_close_review.scope,
  proof_id uuid NOT NULL UNIQUE, currency_code char(3) NOT NULL,
  amount_minor bigint NOT NULL CHECK(amount_minor>0),
  accepted_at timestamptz NOT NULL
);
-- Physical handoff evidence is intentionally simulated: no runtime can mint
-- it. Customer acknowledgment must be distinct from lead and verifier.
CREATE TABLE station_close_review.handoff (
  station_tx_id uuid PRIMARY KEY REFERENCES public.credit_station_transactions,
  scope_id uuid NOT NULL REFERENCES station_close_review.scope,
  proof_id uuid NOT NULL UNIQUE, currency_code char(3) NOT NULL,
  lead_user_id uuid NOT NULL, customer_user_id uuid NOT NULL, verified_by uuid NOT NULL,
  acknowledged boolean NOT NULL, observed_at timestamptz NOT NULL,
  CHECK(lead_user_id<>customer_user_id AND verified_by<>lead_user_id AND verified_by<>customer_user_id)
);
CREATE TABLE station_close_review.handoff_notes (
  proof_id uuid NOT NULL REFERENCES station_close_review.handoff(proof_id),
  denomination_minor bigint NOT NULL CHECK(denomination_minor>0),
  note_quantity bigint NOT NULL CHECK(note_quantity>=0),
  PRIMARY KEY(proof_id,denomination_minor)
);
-- A fixture-only historical opening snapshot and an independent closing
-- observation; the existing inventory row supplies the digital closing
-- balance. These are not additional inventory balances or a treasury.
CREATE TABLE station_close_review.digital_observation (
  scope_id uuid PRIMARY KEY REFERENCES station_close_review.scope,
  currency_code char(3) NOT NULL, opening_proof_id uuid NOT NULL UNIQUE, closing_proof_id uuid NOT NULL UNIQUE,
  opening_at timestamptz NOT NULL, closing_at timestamptz NOT NULL,
  opening_balance_minor bigint NOT NULL CHECK(opening_balance_minor>=0),
  closing_balance_minor bigint NOT NULL CHECK(closing_balance_minor>=0),
  opening_reserved_minor bigint NOT NULL CHECK(opening_reserved_minor>=0),
  closing_reserved_minor bigint NOT NULL CHECK(closing_reserved_minor>=0),
  CHECK(opening_proof_id<>closing_proof_id AND opening_at<closing_at)
);
-- Other sectors (receivables/escrow/taxes/merchant settlement) must not be
-- silently considered reconciled in this limited counter slice.
CREATE TABLE station_close_review.exception (
  scope_id uuid NOT NULL REFERENCES station_close_review.scope,
  code text NOT NULL, state text NOT NULL CHECK(state IN ('open','acknowledged','resolved')),
  PRIMARY KEY(scope_id,code)
);

CREATE FUNCTION station_close_review.assess(p_scope_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,station_close_review
AS $$
DECLARE
  sc record; sh record; lk record; op record; cl record; duty record;
  p record; parent_payment record; x record; h record; j record; obs record; inv record;
  opening numeric; closing numeric; sales numeric:=0; refunds numeric:=0;
  bank numeric:=0; cashin numeric:=0; cashout numeric:=0; spread numeric:=0;
  customer_delta numeric:=0; treasury_delta numeric:=0;
  expected numeric; actual numeric; total numeric;
  open_counter uuid; close_counter uuid; n integer; debit_rows integer; credit_rows integer;
BEGIN
  -- Callers cannot choose a reviewer, location, time, amounts, currency,
  -- shift or source rows. True owner-issued fixture identity is session_user.
  IF current_database()<>'station_close_fixture' OR inet_server_addr() IS NOT NULL
     OR current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'disposable read committed fixture only' USING ERRCODE='42501';
  END IF;
  SELECT * INTO sc FROM station_close_review.scope WHERE id=p_scope_id AND reviewer=session_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'review not available' USING ERRCODE='42501'; END IF;
  -- Fixture-wide stable snapshots, including phantom prevention. A live
  -- implementation needs scoped immutable upstream fence, not these global
  -- locks. No function in this schema writes any financial/evidence rows.
  LOCK TABLE station_close_review.scope,station_close_review.count_proof,station_close_review.count_notes,
    station_close_review.bank_receipt,station_close_review.handoff,station_close_review.handoff_notes,station_close_review.digital_observation,station_close_review.exception,
    staffed_station.links,staffed_station.duties,staffed_station.events,
    public.businesses,public.le_towns,public.le_operators,public.le_facilities,public.credit_stations,public.restaurant_pos_shifts,public.restaurant_locations,public.food_restaurants,public.food_orders,public.restaurant_pos_payments,
    public.restaurant_pos_drawer_events,public.credit_station_inventory,public.credit_station_reservations,public.credit_station_transactions,public.credit_station_complaints,
    public.oxsteed_credit_accounts,public.oxsteed_credit_transactions,public.oxsteed_credit_transaction_entries IN SHARE MODE;
  SELECT * INTO sc FROM station_close_review.scope WHERE id=p_scope_id AND reviewer=session_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'review not available' USING ERRCODE='42501'; END IF;
  SELECT * INTO sh FROM public.restaurant_pos_shifts WHERE id=sc.pos_shift_id;
  SELECT * INTO lk FROM staffed_station.links WHERE id=sc.link_id;
  SELECT * INTO op FROM staffed_station.events WHERE request_id=sc.open_event;
  SELECT * INTO cl FROM staffed_station.events WHERE request_id=sc.close_event;
  SELECT * INTO duty FROM staffed_station.duties WHERE id=cl.lead_id;
  -- Only a single lead, direct open -> close chain in this narrow proof;
  -- handover/intervening private guest phase needs a subsequent exact chain.
  IF sh.status IS DISTINCT FROM 'closed' OR sh.closed_at IS NULL OR sh.opened_at>=sh.closed_at
    OR lk.location_id IS DISTINCT FROM sh.location_id
    OR NOT EXISTS(SELECT FROM public.restaurant_locations l JOIN public.food_restaurants r ON r.id=l.restaurant_id
       JOIN public.businesses biz ON biz.id=r.business_id AND biz.user_id=lk.owner_id
       JOIN public.le_facilities f ON f.id=lk.facility_id AND f.kind='service_center'
       JOIN public.le_towns t ON t.id=f.town_id AND t.country_code=l.address_country
       JOIN public.le_operators o ON o.id=f.operator_id AND o.town_id=t.id AND o.user_id=lk.owner_id
       JOIN public.credit_stations cs ON cs.id=lk.station_id AND cs.owner_user_id=lk.owner_id AND cs.country_code=t.country_code
       WHERE l.id=sh.location_id AND r.id=sh.restaurant_id AND r.business_id=lk.business_id)
    OR NOT lk.effective @> tstzrange(sh.opened_at,sh.closed_at,'[]')
    OR op.link_id IS DISTINCT FROM lk.id OR cl.link_id IS DISTINCT FROM lk.id
    OR op.action IS DISTINCT FROM 'open' OR op.phase IS DISTINCT FROM 'ready'
    OR cl.action IS DISTINCT FROM 'close' OR cl.phase IS DISTINCT FROM 'closed'
    OR cl.previous_id IS DISTINCT FROM op.request_id OR cl.lead_id IS DISTINCT FROM op.lead_id
    OR duty.link_id IS DISTINCT FROM lk.id OR NOT duty.can_lead OR duty.user_id IS DISTINCT FROM sh.staff_user_id
    OR op.observed_at IS DISTINCT FROM sh.opened_at OR cl.observed_at IS DISTINCT FROM sh.closed_at
    OR EXISTS (SELECT FROM staffed_station.events e WHERE e.link_id=lk.id AND e.observed_at>=sh.opened_at AND e.observed_at<=sh.closed_at AND e.request_id NOT IN(op.request_id,cl.request_id))
    OR EXISTS (SELECT 1 FROM station_close_review.exception e WHERE e.scope_id=sc.id AND e.state<>'resolved')
  THEN RAISE EXCEPTION 'shift identity or unresolved exception' USING ERRCODE='23514'; END IF;
  -- Scope must not overlap another same-currency shift for the Station.
  IF EXISTS(SELECT 1 FROM station_close_review.scope q JOIN staffed_station.links l ON l.id=q.link_id
    JOIN public.restaurant_pos_shifts s ON s.id=q.pos_shift_id WHERE q.id<>sc.id
    AND l.station_id=lk.station_id AND q.currency_code=sc.currency_code
    AND tstzrange(s.opened_at,s.closed_at,'[)') && tstzrange(sh.opened_at,sh.closed_at,'[)'))
  THEN RAISE EXCEPTION 'ambiguous station shift scope' USING ERRCODE='23514'; END IF;

  SELECT count(*),max(count_by::text)::uuid INTO n,open_counter FROM station_close_review.count_proof
    WHERE scope_id=sc.id AND phase='opening' AND currency_code=sc.currency_code AND counted_at=sh.opened_at;
  IF n<>1 OR open_counter=sh.staff_user_id THEN RAISE EXCEPTION 'opening count not independently attested' USING ERRCODE='23514'; END IF;
  SELECT count(*),max(count_by::text)::uuid INTO n,close_counter FROM station_close_review.count_proof
    WHERE scope_id=sc.id AND phase='closing' AND currency_code=sc.currency_code AND counted_at=sh.closed_at;
  IF n<>1 OR close_counter=sh.staff_user_id OR close_counter=open_counter THEN RAISE EXCEPTION 'closing count not independently attested' USING ERRCODE='23514'; END IF;
  SELECT count(*),sum(z.denomination_minor::numeric*z.note_quantity) INTO n,opening
    FROM station_close_review.count_proof c JOIN station_close_review.count_notes z USING(proof_id)
    WHERE c.scope_id=sc.id AND c.phase='opening';
  IF n=0 OR opening IS DISTINCT FROM sh.opening_cash_cents::numeric THEN RAISE EXCEPTION 'opening count discrepancy' USING ERRCODE='23514'; END IF;
  SELECT count(*),sum(z.denomination_minor::numeric*z.note_quantity) INTO n,closing
    FROM station_close_review.count_proof c JOIN station_close_review.count_notes z USING(proof_id)
    WHERE c.scope_id=sc.id AND c.phase='closing';
  IF n=0 OR closing IS DISTINCT FROM sh.closing_cash_cents::numeric THEN RAISE EXCEPTION 'closing count discrepancy' USING ERRCODE='23514'; END IF;

  -- All payments for this shift, not selected caller-chosen rows. This
  -- proof handles only explicit recorded physical cash and same-shift
  -- exact original-linked cash refunds. Unknown/cross-currency/online
  -- tender, unsupported tax/platform settlement and pending fail closed.
  FOR p IN SELECT q.*,o.restaurant_id as order_restaurant,o.location_id as order_location,o.currency_code as order_currency,o.platform_fee_cents as order_fee,o.tax_cents as order_tax,o.tip_cents as order_tip,o.total_cents as order_total
     FROM public.restaurant_pos_payments q LEFT JOIN public.food_orders o ON o.id=q.food_order_id
     WHERE q.shift_id=sh.id OR (q.restaurant_id=sh.restaurant_id AND q.location_id=sh.location_id AND q.shift_id IS NULL AND q.created_at>=sh.opened_at AND q.created_at<sh.closed_at)
  LOOP
    IF p.shift_id IS DISTINCT FROM sh.id OR p.restaurant_id IS DISTINCT FROM sh.restaurant_id
       OR p.location_id IS DISTINCT FROM sh.location_id OR p.order_restaurant IS DISTINCT FROM sh.restaurant_id
       OR p.order_location IS DISTINCT FROM sh.location_id OR p.order_currency IS DISTINCT FROM sc.currency_code
       OR p.order_fee IS DISTINCT FROM 0 OR p.order_tax<>0 OR p.order_tip<>0 OR p.created_at<sh.opened_at OR p.created_at>=sh.closed_at
       OR p.amount_cents<=0 OR p.payment_type NOT IN ('cash','refund')
       OR p.provider IS NOT NULL THEN
       RAISE EXCEPTION 'unproved or unattributed POS payment' USING ERRCODE='23514';
    END IF;
    IF p.payment_type='cash' THEN
      IF p.status NOT IN ('recorded','captured') OR EXISTS(SELECT FROM public.restaurant_pos_payments z WHERE z.food_order_id=p.food_order_id AND (z.shift_id IS DISTINCT FROM sh.id OR z.payment_type NOT IN ('cash','refund'))) OR (SELECT COALESCE(sum(z.amount_cents),0) FROM public.restaurant_pos_payments z WHERE z.food_order_id=p.food_order_id AND z.payment_type='cash') IS DISTINCT FROM p.order_total::numeric THEN RAISE EXCEPTION 'unsettled POS payment' USING ERRCODE='23514'; END IF;
      SELECT coalesce(sum(r.amount_cents),0) INTO total FROM public.restaurant_pos_payments r
       WHERE r.payment_type='refund' AND r.metadata->>'originalPaymentId'=p.id::text;
      IF total IS DISTINCT FROM p.refunded_amount_cents::numeric OR total>p.amount_cents
         OR EXISTS(SELECT FROM public.restaurant_pos_payments r WHERE r.payment_type='refund' AND r.metadata->>'originalPaymentId'=p.id::text AND r.shift_id IS DISTINCT FROM sh.id)
      THEN RAISE EXCEPTION 'refund amount or shift not proven' USING ERRCODE='23514'; END IF;
      sales:=sales+p.amount_cents;
    ELSE
      SELECT * INTO parent_payment FROM public.restaurant_pos_payments
        WHERE id::text=p.metadata->>'originalPaymentId';
      IF NOT FOUND OR parent_payment.payment_type<>'cash' OR parent_payment.provider IS DISTINCT FROM p.provider
         OR parent_payment.shift_id IS DISTINCT FROM sh.id OR parent_payment.food_order_id IS DISTINCT FROM p.food_order_id
         OR parent_payment.created_at>p.created_at OR p.metadata->>'amountBasis' IS DISTINCT FROM 'cash' OR p.status NOT IN ('recorded','captured','refunded')
      THEN RAISE EXCEPTION 'refund not bound to cash original' USING ERRCODE='23514'; END IF;
      refunds:=refunds+p.amount_cents;
    END IF;
  END LOOP;
  -- A shift's cash drops count only after independent bank acceptance.
  FOR p IN SELECT * FROM public.restaurant_pos_drawer_events WHERE shift_id=sh.id LOOP
    IF p.restaurant_id IS DISTINCT FROM sh.restaurant_id OR p.created_at<sh.opened_at OR p.created_at>=sh.closed_at
      THEN RAISE EXCEPTION 'drawer scope changed' USING ERRCODE='23514'; END IF;
    IF p.event_type='cash_drop' THEN
      SELECT * INTO h FROM station_close_review.bank_receipt WHERE drawer_event_id=p.id AND scope_id=sc.id;
      IF NOT FOUND OR h.currency_code IS DISTINCT FROM sc.currency_code OR h.amount_minor IS DISTINCT FROM p.amount_cents
         OR h.accepted_at<p.created_at OR h.accepted_at>sh.closed_at
      THEN RAISE EXCEPTION 'bank acceptance missing or mismatched' USING ERRCODE='23514'; END IF;
      bank:=bank+p.amount_cents;
    ELSIF p.event_type='no_sale' AND p.amount_cents=0 THEN NULL;
    ELSE RAISE EXCEPTION 'unproved drawer movement' USING ERRCODE='23514'; END IF;
  END LOOP;
  IF EXISTS(SELECT FROM station_close_review.bank_receipt b JOIN public.restaurant_pos_drawer_events d ON d.id=b.drawer_event_id
    WHERE b.scope_id=sc.id AND (d.shift_id<>sh.id OR d.event_type<>'cash_drop'))
  THEN RAISE EXCEPTION 'foreign bank receipt' USING ERRCODE='23514'; END IF;

  -- Station transactions are native currency and shift time-scoped. No
  -- inferred digital cash: each has independent counted physical handoff.
  FOR x IN SELECT * FROM public.credit_station_transactions WHERE station_id=lk.station_id
      AND currency_code=sc.currency_code AND created_at>=sh.opened_at AND created_at<sh.closed_at
  LOOP
    IF x.kind NOT IN ('cash_in','cash_out') OR x.status<>'completed' OR x.customer_user_id IS NULL
       OR x.amount_minor<=0 OR x.fee_minor<0 OR x.fee_minor>=x.amount_minor
       OR x.reversal_of IS NOT NULL OR EXISTS(SELECT FROM public.credit_station_transactions r WHERE r.reversal_of=x.id)
       OR EXISTS(SELECT FROM public.credit_station_complaints c WHERE c.station_id=lk.station_id AND (c.transaction_id=x.id OR c.transaction_id IS NULL) AND c.status IN ('open','reviewed'))
    THEN RAISE EXCEPTION 'unresolved credit station movement' USING ERRCODE='23514'; END IF;
    SELECT * INTO h FROM station_close_review.handoff WHERE station_tx_id=x.id AND scope_id=sc.id;
    IF NOT FOUND OR h.currency_code IS DISTINCT FROM sc.currency_code OR h.lead_user_id IS DISTINCT FROM sh.staff_user_id
       OR h.customer_user_id IS DISTINCT FROM x.customer_user_id OR NOT h.acknowledged
       OR h.observed_at<x.created_at OR h.observed_at>=sh.closed_at
    THEN RAISE EXCEPTION 'physical handoff not independently acknowledged' USING ERRCODE='23514'; END IF;
    SELECT count(*),sum(denomination_minor::numeric*note_quantity) INTO n,actual
      FROM station_close_review.handoff_notes WHERE proof_id=h.proof_id;
    expected:=x.amount_minor::numeric-x.fee_minor;
    -- C06: never infer that quoted or posted amount was dispensed. Actual
    -- partial / failed / timed-out dispense remains an explicit blocker.
    -- Existing service supports full same-day reversal only; this proof
    -- does not invent a partial compensation or allow settlement.
    IF n=0 OR actual IS DISTINCT FROM expected OR (x.kind='cash_in' AND x.fee_minor<>0)
    THEN RAISE EXCEPTION 'physical handoff discrepancy; recovery required' USING ERRCODE='23514'; END IF;
    SELECT count(*) INTO n FROM public.oxsteed_credit_transactions
      WHERE reference_type='station_transaction' AND reference_id=x.id::text;
    IF n<>1 THEN RAISE EXCEPTION 'missing or duplicate credit journal' USING ERRCODE='23514'; END IF;
    SELECT q.*,d.account_type AS debit_type,d.customer_id AS debit_customer,d.currency_code AS debit_currency,
      c.account_type AS credit_type,c.customer_id AS credit_customer,c.currency_code AS credit_currency
      INTO j FROM public.oxsteed_credit_transactions q JOIN public.oxsteed_credit_accounts d ON d.id=q.debit_account_id
      JOIN public.oxsteed_credit_accounts c ON c.id=q.credit_account_id
      WHERE q.reference_type='station_transaction' AND q.reference_id=x.id::text;
    IF j.status<>'posted' OR j.amount_cents IS DISTINCT FROM x.amount_minor OR j.currency_code IS DISTINCT FROM sc.currency_code
       OR j.debit_currency IS DISTINCT FROM sc.currency_code OR j.credit_currency IS DISTINCT FROM sc.currency_code
       OR j.posted_at IS NULL OR j.posted_at<x.created_at OR j.posted_at>=sh.closed_at
       OR EXISTS(SELECT FROM public.oxsteed_credit_transactions q WHERE q.reference_type='station_reversal' AND q.reference_id=x.id::text)
    THEN RAISE EXCEPTION 'credit journal mismatch' USING ERRCODE='23514'; END IF;
    SELECT count(*),
      count(*) FILTER(WHERE e.account_id=j.debit_account_id AND e.entry_side='debit' AND e.amount_cents=j.amount_cents),
      count(*) FILTER(WHERE e.account_id=j.credit_account_id AND e.entry_side='credit' AND e.amount_cents=j.amount_cents)
      INTO n,debit_rows,credit_rows FROM public.oxsteed_credit_transaction_entries e WHERE e.transaction_id=j.id;
    IF n<>2 OR debit_rows<>1 OR credit_rows<>1 THEN RAISE EXCEPTION 'credit journal entries incomplete' USING ERRCODE='23514'; END IF;
    IF x.kind='cash_in' THEN
      IF j.transaction_type<>'load' OR j.debit_type<>'platform_treasury' OR j.credit_type<>'customer_wallet' OR j.credit_customer IS DISTINCT FROM x.customer_user_id
      THEN RAISE EXCEPTION 'cash-in journal parties mismatch' USING ERRCODE='23514'; END IF;
      cashin:=cashin+actual; customer_delta:=customer_delta+x.amount_minor; treasury_delta:=treasury_delta-x.amount_minor;
    ELSE
      IF j.transaction_type<>'cash_out' OR j.debit_type<>'customer_wallet' OR j.credit_type<>'platform_treasury' OR j.debit_customer IS DISTINCT FROM x.customer_user_id
      THEN RAISE EXCEPTION 'cash-out journal parties mismatch' USING ERRCODE='23514'; END IF;
      cashout:=cashout+actual; spread:=spread+x.fee_minor;
      customer_delta:=customer_delta-x.amount_minor; treasury_delta:=treasury_delta+x.amount_minor;
    END IF;
  END LOOP;
  IF EXISTS(SELECT FROM station_close_review.handoff hh JOIN public.credit_station_transactions tx ON tx.id=hh.station_tx_id
    WHERE hh.scope_id=sc.id AND (tx.station_id<>lk.station_id OR tx.currency_code<>sc.currency_code OR tx.created_at<sh.opened_at OR tx.created_at>=sh.closed_at))
  THEN RAISE EXCEPTION 'foreign station handoff' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT FROM public.credit_station_complaints c WHERE c.station_id=lk.station_id AND c.status IN ('open','reviewed') AND (c.transaction_id IS NULL OR c.transaction_id IN(SELECT tx.id FROM public.credit_station_transactions tx WHERE tx.station_id=lk.station_id AND tx.currency_code=sc.currency_code)))
  THEN RAISE EXCEPTION 'unresolved station exception' USING ERRCODE='23514'; END IF;
  SELECT * INTO obs FROM station_close_review.digital_observation WHERE scope_id=sc.id;
  IF NOT FOUND OR obs.currency_code IS DISTINCT FROM sc.currency_code
     OR obs.opening_at IS DISTINCT FROM sh.opened_at OR obs.closing_at IS DISTINCT FROM sh.closed_at
     OR obs.opening_reserved_minor<>0 OR obs.closing_reserved_minor<>0
  THEN RAISE EXCEPTION 'digital inventory snapshot or outstanding holds unproved' USING ERRCODE='23514'; END IF;
  SELECT * INTO inv FROM public.credit_station_inventory WHERE station_id=lk.station_id AND currency_code=sc.currency_code;
  IF NOT FOUND OR inv.balance_minor IS DISTINCT FROM obs.closing_balance_minor
     OR inv.reserved_minor<>0 OR inv.updated_at>sh.closed_at
     OR obs.opening_balance_minor::numeric-customer_delta IS DISTINCT FROM obs.closing_balance_minor::numeric
     OR EXISTS(SELECT FROM public.credit_station_reservations r WHERE r.station_id=lk.station_id AND r.currency_code=sc.currency_code AND r.status='active')
  THEN RAISE EXCEPTION 'digital inventory discrepancy or unresolved hold' USING ERRCODE='23514'; END IF;
  expected:=opening+sales-refunds+cashin-cashout-bank;
  IF expected IS DISTINCT FROM closing OR customer_delta+treasury_delta<>0
  THEN RAISE EXCEPTION 'physical or digital reconciliation discrepancy' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('currency',sc.currency_code,'opening_minor',opening::text,
    'cash_sales_minor',sales::text,'cash_refunds_minor',refunds::text,'bank_deposits_minor',bank::text,
    'credit_cash_in_minor',cashin::text,'credit_cash_out_minor',cashout::text,
    'operator_spread_minor',spread::text,'customer_wallet_delta_minor',customer_delta::text,
    'platform_treasury_delta_minor',treasury_delta::text,'closing_minor',closing::text,
    'digital_inventory_delta_minor',(-customer_delta)::text,
    'result','counter_evidence_consistent_fixture_only','site_closed',false,
    'platform_income_verified',false,'merchant_payables_verified',false,'taxes_verified',false,
    'receivables_verified',false,'escrow_verified',false,'financial_authority',false);
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA station_close_review FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA station_close_review FROM PUBLIC;
GRANT USAGE ON SCHEMA station_close_review TO finance_fixture,foreign_fixture,clerk_fixture;
GRANT EXECUTE ON FUNCTION station_close_review.assess(uuid) TO finance_fixture,foreign_fixture;
