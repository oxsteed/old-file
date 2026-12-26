import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { loadStripe } from '@stripe/stripe-js';
import { CardElement, Elements, useElements, useStripe } from '@stripe/react-stripe-js';
import PageShell from '../../components/PageShell';
import { useAuth } from '../../context/AuthContext';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import QuoteAcceptanceGate from '../../components/logistics/QuoteAcceptanceGate';
import PaymentStatusPanel from '../../components/logistics/PaymentStatusPanel';
import CountryRequiredPanel from '../../components/logistics/CountryRequiredPanel';
import { createPaymentAttempt, getCheckoutContext, cancelLogisticsPayment } from '../../api/logistics';
import { formatCreditMinorUnits } from '../../lib/creditCurrency';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/LogisticsBuyerExperience.css';
import '../../styles/logistics/LogisticsCheckout.css';

/**
 * CheckoutPage - full-page buyer checkout for one logistics installment (Phase 3).
 *
 * URL: /logistics/checkout?purchase_order_id=123&installment=deposit&return=/logistics/orders/123
 *   or ?participant_id=456 for pooled-campaign participations.
 *
 * Flow:
 *   1. Load checkout context (order summary, versioned quote, payment
 *      schedule, cancellation terms, Credit rail state) via the LIVE
 *      GET /logistics/finance/checkout-context.
 *   2. If quote.pending_version is non-null, the QuoteAcceptanceGate blocks
 *      payment entirely (never pay against a superseded quote). Acceptance
 *      posts to the LIVE POST /logistics/finance/quotes/:id/accept.
 *   3. Buyer picks exactly ONE method per installment: Stripe card or
 *      OxSteed Credit. No mixed funding, no saved-card auto-charge.
 *   4. Dedicated confirmation step: checkbox + explicit confirm button.
 *   5. Payment attempt via the LIVE POST /logistics/checkout/attempt with a
 *      per-session idempotency UUID in the body. The server resolves the
 *      accepted quote itself and verifies amount_cents (never trusts ours).
 *      Stripe: confirmCardPayment with the server-issued client_secret.
 *      Credit: the server debits and settles atomically in the same transaction. 503 + code 'logistics_payments_disabled' while the
 *      LOGISTICS_PAYMENTS_ENABLED gate is off.
 *   6. PaymentStatusPanel distinguishes "confirmation received" from
 *      "funds settled" — settled shows only for status 'succeeded', which
 *      the server sets exclusively via the signed webhook / committed
 *      Credit settlement.
 *
 * Money: all amounts are integer minor units (USD cents) from the server.
 * The client never computes money amounts; it only displays server values
 * and does integer subtraction for the Credit shortfall.
 */

function sanitizeReturnPath(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  // Only same-origin relative paths; reject protocol-relative and absolute URLs.
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('\\')) return null;
  return trimmed;
}

function newIdempotencyKey() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function CardDetailsField({ disabled, onReady, onChange }) {
  const { t } = useTranslation();
  const readTheme = () => document.documentElement.classList.contains('dark') || document.documentElement.dataset.theme === 'dark';
  const [dark, setDark] = useState(readTheme);
  useEffect(() => { const observer = new MutationObserver(() => setDark(readTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    return () => observer.disconnect(); }, []);
  return (
    <div className="lx-form-group logistics-card-input">
      <span id="lx-checkout-card-label" className="lx-label">{t('logistics.checkout.method.cardDetails')}</span>
      <div id="lx-checkout-card" className="lx-input" role="group" aria-labelledby="lx-checkout-card-label">
        <CardElement onReady={onReady} onChange={onChange} options={{ style: { base: { fontSize: '16px', color: dark ? '#f1f5f9' : '#16213e', '::placeholder': { color: dark ? '#c0cedd' : '#64748b' } } }, disabled }} />
      </div>
      <p className="lx-t-xs lx-t-faint">{t('logistics.checkout.method.cardNote')}</p>
    </div>
  );
}

function checkoutSubject(search) {
  const po = ['purchase_order_id', 'po_id', 'orderId'].flatMap(key => search.getAll(key));
  const participant = search.getAll('participant_id');
  const ids = [...po, ...participant];
  const validId = value => /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));
  if (!ids.length || ids.some(value => !validId(value)) || (po.length && participant.length)
    || new Set(ids).size !== 1) return null;
  return { kind: po.length ? 'purchase_order' : 'pooled_participant', id: ids[0] };
}

function matchesAttempt(attempt, { subject, installment, method, amountCents, userId, activeAttempt }) {
  return Boolean(attempt?.id && attempt.subject_type === subject.kind
    && String(subject.kind === 'purchase_order' ? attempt.purchase_order_id : attempt.participant_id) === String(subject.id)
    && attempt.installment === installment && attempt.method === method
    && Number(attempt.amount_cents) === amountCents && attempt.currency === 'USD'
    && userId != null && String(attempt.buyer_user_id) === String(userId)
    && (!activeAttempt || String(attempt.id) === String(activeAttempt.id)));
}

function CheckoutFlow({ context, returnPath, returnLabel, onQuoteAccepted, selectedByBuyer, onSelectInstallment }) {
  const { t, i18n } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });

  const { user } = useAuth();
  const { subject, quote, credit } = context;
  const schedule = quote.schedule || [];
  const money = (minor) => minor == null || minor === '' || !Number.isSafeInteger(Number(minor)) ? '—' : formatCreditMinorUnits(Number(minor), 'USD');

  // Which installment is being paid: explicit param wins, else first unpaid.
  const [searchParams] = useSearchParams();
  const requestedInstallment = searchParams.get('installment');
  const initialInstallment = useMemo(() => {
    const valid = ['deposit', 'final'];
    if (selectedByBuyer) {
      return schedule.some(row => row.installment === selectedByBuyer && row.status !== 'settled') ? selectedByBuyer : '';
    }
    if (searchParams.has('installment')) {
      // A stale/deep link never selects a different payable installment.
      if (searchParams.getAll('installment').length !== 1 || !valid.includes(requestedInstallment)) return '';
      const row = schedule.find(s => s.installment === requestedInstallment);
      return row && row.status !== 'settled' ? requestedInstallment : '';
    }
    return schedule.find(s => valid.includes(s.installment) && s.status !== 'settled')?.installment || '';
  }, [requestedInstallment, schedule, searchParams, selectedByBuyer]);
  const [installment, setInstallment] = useState(initialInstallment);
  const activeRow = schedule.find(s => s.installment === installment && s.status !== 'settled');
  const activeAttempt = activeRow && context.active_attempts?.find(a => a.installment === installment);
  const ownsAttempt = !activeAttempt || (user?.id != null && String(activeAttempt.buyer_user_id) === String(user.id));
  const activeAttemptScoped = !activeAttempt || (activeAttempt.subject_type === subject.kind
    && String(subject.kind === 'purchase_order' ? activeAttempt.purchase_order_id : activeAttempt.participant_id) === String(subject.id)
    && activeAttempt.currency === 'USD' && Boolean(activeAttempt.idempotency_key));
  const rawAmount = activeAttempt?.amount_cents ?? activeRow?.outstanding_cents;
  const amountCents = rawAmount == null || rawAmount === '' ? null : Number(rawAmount);
  const validAmount = Number.isSafeInteger(amountCents) && amountCents > 0;

  const [method, setMethod] = useState(activeAttempt?.method || null); // 'stripe' | 'credit'
  const [step, setStep] = useState('method'); // method | confirm | status
  const [confirmed, setConfirmed] = useState(false);
  const [mustCheckError, setMustCheckError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [attempt, setAttempt] = useState(null);
  const [cardReady, setCardReady] = useState(false);
  const [cardComplete, setCardComplete] = useState(false);
  const [cardError, setCardError] = useState(false);
  const submitLock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const stripe = useStripe();
  const elements = useElements();

  // Resume a durable attempt with its original key. A terminal failure can
  // start a new attempt; the server still reserves the installment.
  const idempotencyKeyRef = useRef(activeAttempt?.idempotency_key || newIdempotencyKey());

  const creditRailOn = credit?.rail_enabled === true;
  const creditEligible = credit?.eligible === true;
  // balance_cents is null when the server cannot report a balance (no
  // per-user balance probe exists yet); null means "unknown", never zero.
  // The client only warns/blocks on a KNOWN shortfall; the server enforces
  // the balance at execution time either way.
  const balanceKnown = credit?.balance_cents !== null && credit?.balance_cents !== undefined && Number.isSafeInteger(Number(credit.balance_cents));
  const balanceCents = balanceKnown ? Number(credit.balance_cents) : 0;
  const creditBlocked = !creditRailOn || !creditEligible;
  const shortfallCents = balanceKnown && validAmount ? Math.max(0, amountCents - balanceCents) : 0; // integer math only

  useEffect(()=>{
    idempotencyKeyRef.current=activeAttempt?.idempotency_key||newIdempotencyKey();
    setMethod(activeAttempt?.method||null);setStep('method');setConfirmed(false);setAttempt(null);setSubmitError(null);
  },[installment,activeAttempt?.id]);
  const stripeKeyConfigured = Boolean(import.meta.env?.VITE_STRIPE_PUBLISHABLE_KEY);
  const stripeAvailable = Boolean(stripeKeyConfigured && stripe && elements && context.methods?.stripe?.enabled === true);
  const methodReady = method === 'stripe' ? stripeAvailable && cardReady && cardComplete && !cardError
    : method === 'credit' && !creditBlocked && shortfallCents === 0;
  const canConfirm = Boolean(activeRow && validAmount && ownsAttempt && methodReady && activeAttemptScoped
    && (!activeAttempt || activeAttempt.method === method));

  const installmentLabel = (name) => (name === 'final'
    ? tx('logistics.checkout.schedule.final', 'Final balance')
    : tx('logistics.checkout.schedule.deposit', 'Deposit'));
  const methodLabel = (m) => (m === 'credit'
    ? tx('logistics.checkout.method.credit', 'OxSteed Credit')
    : tx('logistics.checkout.method.stripe', 'Card via Stripe'));

  const chooseMethod = (next) => {
    if (next !== method) { setCardReady(false); setCardComplete(false); setCardError(false); }
    setMethod(next);
  };

  const startConfirm = () => {
    if (!canConfirm) return;
    setMustCheckError(false);
    setConfirmed(false);
    setStep('confirm');
  };

  const retryWithNewKey = () => {
    idempotencyKeyRef.current = newIdempotencyKey();
    setAttempt(null);
    setSubmitError(null);
    setConfirmed(false);
    setStep('method');
    // A terminal server result releases the reservation; refetch the actual
    // current schedule before offering a new, explicitly confirmed attempt.
    onQuoteAccepted(null, true);
  };

  const submitPayment = async () => {
    if (submitting || submitLock.current || !canConfirm) return;
    if (!confirmed) {
      setMustCheckError(true);
      return;
    }
    // A Stripe-hosted card must actually be mounted and complete before
    // reserving this installment with a server payment attempt.
    const cardElement = method === 'stripe' ? elements?.getElement(CardElement) : null;
    if (method === 'stripe' && !cardElement) {
      setSubmitError(tx('logistics.checkout.method.stripeUnavailable', 'Card payments are unavailable.'));
      return;
    }
    submitLock.current = true;
    setMustCheckError(false);
    setSubmitting(true);
    setSubmitError(null);
    try {
      // Live server contract: POST /logistics/checkout/attempt with the
      // idempotency UUID in the body. Server resolves the accepted quote
      // itself and verifies amount_cents against it (never trusts ours).
      const payload = {
        subject_type: subject.kind,
        purchase_order_id: subject.kind === 'purchase_order' ? subject.id : undefined,
        participant_id: subject.kind === 'pooled_participant' ? subject.id : undefined,
        installment,
        method,
        amount_cents: amountCents,
      };
      const res = await createPaymentAttempt(payload, idempotencyKeyRef.current);
      const created = res?.data?.attempt || res?.attempt;
      if (!mounted.current) return;
      if (!matchesAttempt(created, { subject, installment, method, amountCents, userId: user?.id, activeAttempt })) {
        throw new Error(tx('logistics.checkout.errors.generic', 'Something went wrong. Please try again.'));
      }

      // Replays of terminal attempts converge on the server status. A Stripe
      // replay with a current nonterminal intent and its returned secret can
      // resume that SAME attempt; never mint a different key or create another.
      if (method === 'stripe' && ['pending', 'processing'].includes(created.status)) {
        const clientSecret = res?.data?.client_secret;
        if (!clientSecret || typeof clientSecret !== 'string' || !stripeAvailable || !cardElement) {
          setSubmitError(tx('logistics.checkout.errors.cardConfirmation', 'Card confirmation could not be completed. Check this attempt’s status before trying again.'));
          setAttempt(created); setStep('status');
          return;
        }
        try {
          const result = await stripe.confirmCardPayment(clientSecret, { payment_method: { card: cardElement } });
          if (!mounted.current) return;
          if (result?.error) setSubmitError(tx('logistics.checkout.errors.cardConfirmation', 'Card confirmation could not be completed. Check this attempt’s status before trying again.'));
        } catch {
          if (!mounted.current) return;
          setSubmitError(tx('logistics.checkout.errors.cardConfirmation', 'Card confirmation could not be completed. Check this attempt’s status before trying again.'));
        }
        // Only the actual server status is rendered; the processor result
        // cannot establish settlement or failure. Poll the exact attempt.
        setAttempt(created); setStep('status');
        return;
      }
      if (res?.idempotent_replay || method === 'stripe') {
        setAttempt(created); setStep('status');
        return;
      }

      // Credit: server records the attempt as pending_execution; the Credit
      // workstream settles it. Poll until settled.
      setAttempt(created);
      setStep('status');
    } catch (err) {
      const code = err.response?.data?.code;
      const status = err.response?.status;
      if (code === 'country_required') {
        // Refetch: the context now reports country_required and the page
        // shows the country prompt instead of the payment form.
        onQuoteAccepted(null, true);
        setSubmitError(tx('logistics.checkout.countryRequired.title', 'Add your country to continue'));
      } else if (code === 'logistics_payments_disabled' || status === 503) {
        setSubmitError(tx(
          'logistics.checkout.errors.paymentsDisabled',
          'Online payments are not enabled yet. Please try again later.'
        ));
      } else if (code === 'stripe_not_configured') {
        setSubmitError(tx(
          'logistics.checkout.method.stripeUnavailable',
          'Card payments are not available right now. Please try again later or use OxSteed Credit.'
        ));
      } else if (code === 'quote_not_accepted' || code === 'quote_expired' || code === 'quote_missing') {
        // The quote moved under us: refetch so the gate/expired panel
        // reflects the current server state.
        onQuoteAccepted(null, true);
        setSubmitError(tx('logistics.checkout.errors.quoteChanged', 'The quote changed while you were checking out. Review the new version before paying.'));
      } else if (status === 409) {
        setSubmitError(tx('logistics.checkout.errors.duplicate', 'This payment was already submitted. Check the payment status instead of paying again.'));
      } else {
        setSubmitError(
          err.response?.data?.error
          || err.response?.data?.message
          || tx('logistics.checkout.errors.generic', 'Something went wrong. Please try again.')
        );
      }
    } finally {
      submitLock.current = false; setSubmitting(false);
    }
  };

  const dateOf = (value) => (value ? new Date(value).toLocaleDateString(i18n.language) : '—');

  const stepIndex = step === 'method' ? 0 : step === 'confirm' ? 1 : 2;
  const stepLabels = [
    tx('logistics.checkout.sections.method', 'Payment method'),
    tx('logistics.checkout.sections.confirm', 'Confirm payment'),
    tx('logistics.checkout.sections.status', 'Payment status'),
  ];

  return (
    <div className="lx-checkout-grid">
      <div>
        {/* Stepper */}
        <div className="lx-stepper" role="list" aria-label={tx('logistics.checkout.title', 'Secure checkout')}>
          {stepLabels.map((label, idx) => (
            <div
              key={label}
              role="listitem"
              aria-current={idx === stepIndex ? 'step' : undefined}
              className={`lx-step${idx < stepIndex ? ' lx-step--done' : ''}${idx === stepIndex ? ' lx-step--current' : ''}`}
              title={label}
            >{label}</div>
          ))}
        </div>

        {activeAttempt && <div className="lx-card" role="status"><p>{tx('logistics.staff.resume','Resume payment')}</p>
          <button className="lx-btn-secondary" type="button" disabled={submitting} onClick={async()=>{setSubmitting(true);try{await cancelLogisticsPayment(activeAttempt.id);onQuoteAccepted(null,true);}catch(e){setSubmitError(tx('logistics.checkout.errors.generic','Please try again'));}finally{setSubmitting(false);}}} data-track="ui.09102903a3.1">{tx('logistics.staff.cancelPayment','Cancel unconfirmed payment')}</button></div>}
        {step === 'method' && (
          <section className="lx-card" aria-labelledby="lx-method-title">
            <h2 id="lx-method-title" className="lx-card-title lx-mb-4">
              {tx('logistics.checkout.method.choose', 'Choose how to pay this installment')}
            </h2>
            <p className="lx-t-small lx-t-faint lx-mb-6" style={{ lineHeight: 1.7 }}>
              {tx(
                'logistics.checkout.method.oneMethodNote',
                'Each installment is paid with exactly one method. No mixed funding, and nothing is charged without your explicit confirmation.'
              )}
            </p>

            {/* Installment picker when both are payable */}
            {(schedule.length > 1 || !activeRow) && (
              <div className="lx-form-group">
                <label className="lx-label" htmlFor="lx-checkout-installment">
                  {tx('logistics.checkout.status.installment', 'Installment')}
                </label>
                <select
                  id="lx-checkout-installment"
                  className="lx-select"
                  value={installment}
                  onChange={(e) => { setInstallment(e.target.value); onSelectInstallment?.(e.target.value); chooseMethod(null); }}
                >
                  {!activeRow && <option value="" disabled>{t('logistics.checkout.schedule.chooseInstallment')}</option>}
                  {schedule.map((row) => (
                    <option key={row.installment} value={row.installment} disabled={row.status === 'settled'}>
                      {installmentLabel(row.installment)} — {money(row.outstanding_cents)}
                      {row.status === 'settled' ? ` (${tx('logistics.checkout.schedule.settled', 'Settled')})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!activeRow && <p role="alert">{t('logistics.checkout.schedule.chooseInstallment')}</p>}
            {!ownsAttempt && <p role="status">{t('logistics.checkout.schedule.processing')}</p>}
            <div className="lx-method-list" role="radiogroup" aria-label={tx('logistics.checkout.sections.method', 'Payment method')}>
              {/* Stripe card */}
              <label className={`lx-method-option${method === 'stripe' ? ' lx-method-option--selected' : ''}`}>
                <input
                  type="radio"
                  name="lx-checkout-method"
                  value="stripe"
                  checked={method === 'stripe'}
                  disabled={!activeRow || !ownsAttempt || !stripeAvailable || Boolean(activeAttempt && activeAttempt.method!=='stripe')} onChange={() => chooseMethod('stripe')} data-track="ui.09102903a3.2" data-track-private
                />
                <span className="lx-method-body">
                  <span className="lx-method-title">{tx('logistics.checkout.method.stripe', 'Card via Stripe')}</span>
                  <span className="lx-method-desc">
                    {tx(
                      'logistics.checkout.method.stripeDesc',
                      'Pay with a debit or credit card. You enter card details each time; nothing is saved or auto-charged.'
                    )}
                  </span>
                  {!stripeAvailable && <span className="lx-method-desc" role="note">{t('logistics.checkout.method.stripeUnavailable')}</span>}
                </span>
              </label>

              {/* OxSteed Credit */}
              <label className={`lx-method-option${method === 'credit' ? ' lx-method-option--selected' : ''}${creditBlocked ? ' lx-method-option--disabled' : ''}`}>
                <input
                  type="radio"
                  name="lx-checkout-method"
                  value="credit"
                  checked={method === 'credit'}
                  disabled={!activeRow || !ownsAttempt || creditBlocked || (activeAttempt && activeAttempt.method!=='credit')}
                  onChange={() => chooseMethod('credit')}
                  aria-describedby="lx-credit-method-note" data-track="ui.09102903a3.3" data-track-private
                />
                <span className="lx-method-body">
                  <span className="lx-method-title">
                    {tx('logistics.checkout.method.credit', 'OxSteed Credit')}
                  </span>
                  <span className="lx-method-desc">
                    {tx('logistics.checkout.method.creditDesc', 'Pay from your OxSteed Credit balance.')}
                  </span>
                  <span id="lx-credit-method-note">
                    {!creditRailOn && (
                      <span className="lx-method-desc" role="note">
                        <strong>{tx('logistics.checkout.method.creditDisabled', 'OxSteed Credit is temporarily unavailable')}</strong>
                        <br />
                        {tx(
                          'logistics.checkout.method.creditDisabledDetail',
                          'Credit payments are disabled right now, so this installment cannot be taken from Credit. You can still pay by card.'
                        )}
                      </span>
                    )}
                    {creditRailOn && !creditEligible && (
                      <span className="lx-method-desc" role="note">
                        {tx('logistics.checkout.method.creditNotEligible', 'This order is not eligible for Credit payment.')}
                      </span>
                    )}
                    {creditRailOn && creditEligible && balanceKnown && (
                      <span className="lx-method-balance">
                        {tx('logistics.checkout.method.creditBalance', 'Available Credit balance: {{amount}}', { amount: money(balanceCents) })}
                      </span>
                    )}
                    {creditRailOn && creditEligible && !balanceKnown && (
                      <span className="lx-method-desc" role="note">
                        {tx(
                          'logistics.checkout.method.creditBalanceUnknown',
                          'Your Credit balance will be checked when you confirm the payment.'
                        )}
                      </span>
                    )}
                    {creditRailOn && creditEligible && balanceKnown && shortfallCents > 0 && (
                      <span className="lx-method-desc" role="alert" style={{ color: 'var(--color-error)', fontWeight: 700 }}>
                        {tx('logistics.checkout.method.creditInsufficient', 'Insufficient Credit balance')}
                        {' — '}
                        {tx('logistics.checkout.method.creditShortfall', 'You are {{amount}} short of the {{installment}} amount.', {
                          amount: money(shortfallCents),
                          installment: installmentLabel(installment).toLowerCase(),
                        })}
                      </span>
                    )}
                  </span>
                </span>
              </label>
            </div>

            {method === 'credit' && shortfallCents > 0 && (
              <div className="lx-callout lx-callout--warning lx-mt-6" role="alert">
                <p>
                  {tx('logistics.checkout.method.creditTopUpHint', 'Top up your Credit balance or continue with a card instead.')}
                </p>
                <div className="lx-btn-row lx-mt-6">
                  <button type="button" className="lx-action-secondary" disabled={!stripeAvailable || Boolean(activeAttempt && activeAttempt.method !== 'stripe')} onClick={() => chooseMethod('stripe')} data-track="ui.09102903a3.4">
                    {tx('logistics.checkout.method.payWithCardInstead', 'Pay with card instead')}
                  </button>
                </div>
              </div>
            )}

          </section>
        )}
        {method === 'stripe' && stripeAvailable && (step === 'method' || step === 'confirm') && (
          <section className="lx-card logistics-checkout-card-section">
            <CardDetailsField disabled={step === 'confirm' || submitting} onReady={() => { setCardReady(true); setCardComplete(false); setCardError(false); }}
              onChange={(event) => { setCardComplete(event.complete === true); setCardError(Boolean(event.error)); }} />
            {cardError && <p role="alert" className="lx-callout lx-callout--danger">{t('logistics.checkout.errors.generic')}</p>}
          </section>
        )}
        {step === 'method' && <section className="lx-card logistics-checkout-continue">
          <button type="button" className="lx-action-primary" onClick={startConfirm}
            disabled={!canConfirm} data-track="ui.09102903a3.5" data-track-private>{tx('logistics.checkout.confirm.continue', 'Continue to confirmation')}</button>
          <p className="lx-t-xs lx-t-faint">{tx('logistics.checkout.confirm.noAutoCharge', 'No saved cards. Every charge needs your explicit confirmation here.')}</p>
        </section>}

        {step === 'confirm' && (
          <section className="lx-card" aria-labelledby="lx-confirm-title">
            <h2 id="lx-confirm-title" className="lx-card-title lx-mb-4">
              {tx('logistics.checkout.confirm.reviewTitle', 'Review and confirm')}
            </h2>
            <div className="lx-confirm-box">
              <p className="lx-confirm-line">
                {tx(
                  'logistics.checkout.confirm.line',
                  'You are about to pay {{amount}} ({{installment}}) for order {{reference}} using {{method}}.',
                  {
                    amount: money(amountCents),
                    installment: installmentLabel(installment),
                    reference: subject.reference || `#${subject.id}`,
                    method: methodLabel(method),
                  }
                )}
              </p>
              <label className="lx-checkbox-row">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => { setConfirmed(e.target.checked); setMustCheckError(false); }}
                  aria-describedby={mustCheckError ? 'lx-confirm-error' : undefined} data-track="ui.09102903a3.6"
                />
                <span>
                  {tx(
                    'logistics.checkout.confirm.checkbox',
                    'I confirm I want OxSteed to charge {{amount}} to {{method}} for the {{installment}} of order {{reference}}.',
                    {
                      amount: money(amountCents),
                      method: methodLabel(method),
                      installment: installmentLabel(installment).toLowerCase(),
                      reference: subject.reference || `#${subject.id}`,
                    }
                  )}
                </span>
              </label>
              {mustCheckError && (
                <p id="lx-confirm-error" className="lx-t-small lx-mt-6" role="alert" style={{ color: 'var(--color-error)', fontWeight: 700 }}>
                  {tx('logistics.checkout.confirm.mustCheck', 'Please tick the confirmation box to continue.')}
                </p>
              )}
              {submitError && (
                <div className="lx-callout lx-callout--danger lx-mt-6" role="alert">
                  <p>{submitError}</p>
                </div>
              )}
              <div className="lx-btn-row lx-mt-6">
                <button
                  type="button"
                  className="lx-action-primary"
                  onClick={submitPayment}
                  disabled={submitting || !canConfirm}
                  aria-busy={submitting} data-track="ui.09102903a3.7" data-track-private
                >
                  {submitting
                    ? tx('logistics.checkout.confirm.submitting', 'Submitting payment…')
                    : tx('logistics.checkout.confirm.button', 'Confirm and pay {{amount}}', { amount: money(amountCents) })}
                </button>
                <button
                  type="button"
                  className="lx-action-secondary"
                  onClick={() => setStep('method')}
                  disabled={submitting} data-track="ui.09102903a3.8"
                >
                  {tx('logistics.checkout.confirm.back', 'Back to payment method')}
                </button>
              </div>
            </div>
          </section>
        )}

        {step === 'status' && attempt && (
          <>
            <PaymentStatusPanel attempt={attempt} onRetry={retryWithNewKey} showViewAll confirmationError={submitError} />
            {returnPath && (
              <div className="lx-btn-row lx-mt-6">
                <Link to={returnPath} className="lx-action-primary">
                  {tx('logistics.checkout.returnTo', 'Return to {{label}}', { label: returnLabel })}
                </Link>
              </div>
            )}
          </>
        )}
      </div>

      {/* Summary sidebar */}
      <aside className="lx-checkout-summary" aria-label={tx('logistics.checkout.sections.summary', 'Order summary')}>
        <div className="lx-card lx-mb-6">
          <h2 className="lx-card-title lx-mb-4">{tx('logistics.checkout.sections.summary', 'Order summary')}</h2>
          <div className="lx-kv-list">
            <div className="lx-kv-row">
              <span className="lx-kv-label">{tx('logistics.checkout.summary.reference', 'Reference')}</span>
              <span className="lx-kv-value lx-t-bold">{subject.reference || '—'}</span>
            </div>
            {subject.title && (
              <div className="lx-kv-row">
                <span className="lx-kv-label">{tx('logistics.checkout.summary.product', 'Product')}</span>
                <span className="lx-kv-value">{subject.title}</span>
              </div>
            )}
            {subject.qty != null && (
              <div className="lx-kv-row">
                <span className="lx-kv-label">{tx('logistics.checkout.summary.quantity', 'Quantity')}</span>
                <span className="lx-kv-value">{subject.qty}</span>
              </div>
            )}
            {subject.lane_name && (
              <div className="lx-kv-row">
                <span className="lx-kv-label">{tx('logistics.checkout.summary.lane', 'Lane')}</span>
                <span className="lx-kv-value">{subject.lane_name}</span>
              </div>
            )}
            {subject.supplier_name && (
              <div className="lx-kv-row">
                <span className="lx-kv-label">{tx('logistics.checkout.summary.supplier', 'Supplier')}</span>
                <span className="lx-kv-value">{subject.supplier_name}</span>
              </div>
            )}
            {subject.expected_arrival_date && (
              <div className="lx-kv-row">
                <span className="lx-kv-label">{tx('logistics.checkout.summary.expectedArrival', 'Expected arrival')}</span>
                <span className="lx-kv-value">{dateOf(subject.expected_arrival_date)}</span>
              </div>
            )}
            <div className="lx-kv-row">
              <span className="lx-kv-label">{tx('logistics.checkout.summary.status', 'Status')}</span>
              <LogisticsStatusPill status={subject.status} />
            </div>
          </div>
        </div>

        <div className="lx-card lx-mb-6">
          <h2 className="lx-card-title lx-mb-4">
            {tx('logistics.checkout.sections.quote', 'Quote')} ·{' '}
            {tx('logistics.checkout.quote.version', 'Quote version {{version}}', { version: quote.version })}
          </h2>
          {quote.accepted_at && (
            <p className="lx-t-xs lx-t-faint lx-mb-4">
              {tx('logistics.checkout.quote.acceptedOn', 'Accepted {{date}}', { date: dateOf(quote.accepted_at) })}
            </p>
          )}
          <div className="lx-kv-list">
            {(quote.line_items || []).map((item, idx) => (
              <div className="lx-kv-row" key={`${item.label}-${idx}`}>
                <span className="lx-kv-label">{item.label}</span>
                <span className="lx-kv-value">{money(item.amount_cents)}</span>
              </div>
            ))}
          </div>
          <div className="lx-checkout-total-row">
            <span className="lx-t-bold">{tx('logistics.checkout.quote.total', 'Quote total')}</span>
            <span className="lx-checkout-total-amount">{money(quote.total_cents)}</span>
          </div>
          <p className="lx-t-xs lx-t-faint lx-mt-6" style={{ lineHeight: 1.7 }}>
            {tx(
              'logistics.checkout.quote.depositPercent',
              'Deposit is {{percent}}% of the quote total, set in the approved quote.',
              { percent: quote.deposit_pct == null || !Number.isFinite(Number(quote.deposit_pct)) ? '—' : new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }).format(Number(quote.deposit_pct) * 100) }
            )}
            <br />
            {tx('logistics.checkout.usdOnly', 'All amounts are in USD.')}
          </p>
        </div>

        <div className="lx-card lx-mb-6">
          <h2 className="lx-card-title lx-mb-4">{tx('logistics.checkout.sections.schedule', 'Payment schedule')}</h2>
          <div className="lx-kv-list">
            {schedule.map((row) => (
              <div className="lx-kv-row" key={row.installment}>
                <span className="lx-kv-label">
                  {installmentLabel(row.installment)}
                  <br />
                  <span className="lx-t-xs lx-t-faint">
                    {row.due_at
                      ? tx('logistics.checkout.schedule.dueOn', 'Due {{date}}', { date: dateOf(row.due_at) })
                      : tx('logistics.checkout.schedule.dueNow', 'Due now')}
                  </span>
                </span>
                <span className="lx-kv-value" style={{ textAlign: 'end' }}>
                  <strong>{money(row.outstanding_cents)}</strong>
                  <span className="lx-t-xs lx-t-faint logistics-checkout-original-amount">{t('logistics.checkout.schedule.paid')}: {money(row.paid_cents)} · {t('logistics.checkout.status.amount')}: {money(row.amount_cents)}</span>
                  <br />
                  <span className={`lx-settle-badge ${row.status === 'settled' ? 'lx-settle-badge--settled' : 'lx-settle-badge--awaiting'} lx-mt-6`}>
                    {row.status === 'settled'
                      ? tx('logistics.checkout.schedule.settled', 'Settled')
                      : row.status === 'paid'
                        ? tx('logistics.checkout.schedule.paid', 'Paid')
                        : row.status === 'processing'
                          ? tx('logistics.checkout.schedule.processing', 'Payment processing')
                          : tx('logistics.checkout.schedule.unpaid', 'Awaiting payment')}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>

        {quote.cancellation_terms && (
          <div className="lx-card">
            <h2 className="lx-card-title lx-mb-4">{tx('logistics.checkout.sections.terms', 'Cancellation terms')}</h2>
            <p className="lx-t-small lx-t-muted" style={{ lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>
              {quote.cancellation_terms}
            </p>
          </div>
        )}
      </aside>
    </div>
  );
}

function CheckoutPageInner() {
  const { t } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const [searchParams] = useSearchParams();
  const [context, setContext] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [quoteRefreshKey, setQuoteRefreshKey] = useState(0);
  const [selectedByBuyer, setSelectedByBuyer] = useState(null);
  const loadSequence = useRef(0);

  const selectedSubject = checkoutSubject(searchParams);
  const poId = selectedSubject?.kind === 'purchase_order' ? selectedSubject.id : null;
  const participantId = selectedSubject?.kind === 'pooled_participant' ? selectedSubject.id : null;
  const returnPath = sanitizeReturnPath(searchParams.get('return'));

  const load = useCallback(() => {
    const sequence = ++loadSequence.current;
    if (!poId && !participantId) {
      setContext(null); setLoading(false);
      setError(tx('logistics.checkout.invalidSubject', 'Choose exactly one order or campaign participant before continuing.'));
      return;
    }
    setLoading(true);
    setContext(null); setError(null);
    getCheckoutContext(poId ? { orderId: poId } : { participant_id: participantId })
      .then((res) => { if (sequence !== loadSequence.current) return; const data = res?.data;
        if (data?.subject?.kind !== (poId ? 'purchase_order' : 'pooled_participant') || String(data?.subject?.id) !== String(poId || participantId)) throw new Error('Checkout subject unavailable');
        setContext(data);
      })
      .catch((err) => { if (sequence === loadSequence.current) setError(
        err.response?.data?.error
        || err.response?.data?.message
        || tx('logistics.checkout.loadError', 'We could not load this checkout. Please try again.')
      ); })
      .finally(() => { if (sequence === loadSequence.current) setLoading(false); });
  }, [poId, participantId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); return () => { loadSequence.current += 1; }; }, [load, quoteRefreshKey]);

  // Called by the quote gate (accepted quote) or on a quote_changed 409
  // during payment (null quote + refetch => gate reappears if still pending).
  const handleQuoteAccepted = useCallback((nextQuote, refetchOnly = false) => {
    if (nextQuote || refetchOnly) setQuoteRefreshKey(k => k + 1);
  }, []);

  const renderBody = () => {
    if (loading) {
      return (
        <div className="lx-loading" role="status" aria-live="polite">
          <span className="lx-spinner" aria-hidden="true" />
          {tx('logistics.checkout.loading', 'Loading checkout…')}
        </div>
      );
    }
    if (error || !context) {
      return (
        <div className="lx-empty" role="alert">
          <p>{error || tx('logistics.checkout.loadError', 'We could not load this checkout. Please try again.')}</p>
          <div className="lx-btn-row lx-mt-6" style={{ justifyContent: 'center' }}>
            <button type="button" onClick={load} className="lx-action-secondary" data-track="ui.09102903a3.9">
              {tx('logistics.workspace.dataError.retry', 'Try again')}
            </button>
            <Link to="/logistics/buyer" className="lx-action-ghost">
              {tx('logistics.checkout.backToDashboard', 'Back to buyer dashboard')}
            </Link>
          </div>
        </div>
      );
    }

    // No country on file: the server refuses checkout (428 country_required)
    // and never trusts a client-supplied country, so collect it first.
    if (context.country_required) {
      return <CountryRequiredPanel onSaved={load} />;
    }

    const { quote } = context;
    // No payable quote yet (none published, or only a staff draft): there
    // is nothing to pay against, so show an informative state instead of
    // the payment flow.
    if (!quote) {
      return (
        <div className="lx-empty" role="status">
          <p>
            <strong>
              {tx('logistics.checkout.noQuote.title', 'No quote is ready yet')}
            </strong>
          </p>
          <p>
            {tx(
              'logistics.checkout.noQuote.body',
              'Operations has not published a payable quote for this order. You will be notified when it is ready. No payment is due right now.'
            )}
          </p>
          <div className="lx-btn-row lx-mt-6" style={{ justifyContent: 'center' }}>
            <button type="button" onClick={load} className="lx-action-secondary" data-track="ui.09102903a3.10">
              {tx('logistics.workspace.dataError.retry', 'Try again')}
            </button>
            <Link to="/logistics/buyer" className="lx-action-ghost">
              {tx('logistics.checkout.backToDashboard', 'Back to buyer dashboard')}
            </Link>
          </div>
        </div>
      );
    }
    if (quote.currency !== 'USD') return <p role="alert">{t('logistics.checkout.loadError')}</p>;
    if(quote.status==='accepted' && quote.pending_version == null && quote.schedule?.length && quote.schedule.every(row=>row.status==='settled'))
      return <section className="lx-card" role="status"><h2>{t('logistics.checkout.schedule.alreadySettled')}</h2><Link className="lx-btn-secondary" to="/logistics/payments">{t('logistics.checkout.status.viewAll')}</Link></section>;
    // A non-null pending_version means a newer quote needs acceptance
    // before any payment (never pay against a superseded quote).
    const needsAcceptance = quote?.pending_version != null;
    const expired = quote?.status === 'expired';

    return (
      <>
        {needsAcceptance && (
          <div className="lx-mb-6">
            <QuoteAcceptanceGate
              quote={quote}
              onAccepted={(next) => handleQuoteAccepted(next)}
            />
          </div>
        )}
        {!needsAcceptance && !expired && quote.status !== 'accepted' && <p role="status">{t('logistics.checkout.noQuote.body')}</p>}
        {expired && (
          <div className="lx-callout lx-callout--danger lx-mb-6" role="alert">
            <p>
              <strong>
                {tx(
                  'logistics.checkout.quote.expired',
                  'This quote expired on {{date}}. Ask operations for a new quote before paying.',
                  { date: quote?.valid_until ? new Date(quote.valid_until).toLocaleDateString() : '—' }
                )}
              </strong>
            </p>
          </div>
        )}
        {!needsAcceptance && !expired && quote.status === 'accepted' && (
          <CheckoutFlow
            context={context}
            returnPath={returnPath}
            returnLabel={context.return_label || tx('logistics.checkout.backToOrder', 'Back to order')}
            onQuoteAccepted={handleQuoteAccepted}
            selectedByBuyer={selectedByBuyer}
            onSelectInstallment={setSelectedByBuyer}
          />
        )}
      </>
    );
  };

  return (
    <PageShell>
      <LogisticsLayout
        className="logistics-experience logistics-buyer-experience logistics-checkout-experience"
        showNav={false}
        title={tx('logistics.checkout.title', 'Secure checkout')}
        subtitle={tx('logistics.checkout.subtitle', 'Review your quote and confirm each installment separately.')}
      >
        <div className="lx-workspaces">
          {returnPath && (
            <div className="lx-back-row lx-mb-6">
              <Link to={returnPath} className="lx-link">
                ← {tx('logistics.checkout.backToOrder', 'Back to order')}
              </Link>
            </div>
          )}
          {renderBody()}
        </div>
      </LogisticsLayout>
    </PageShell>
  );
}

/**
 * Default export: the checkout flow uses useStripe()/useElements(), so the
 * page renders inside <Elements>. When no publishable key is configured,
 * stripe resolves to null and card payment is blocked with a clear message
 * instead of crashing.
 */
export default function CheckoutPage(props) {
  const stripeKey = import.meta.env?.VITE_STRIPE_PUBLISHABLE_KEY;
  const stripePromise = useMemo(
    () => (stripeKey ? loadStripe(stripeKey) : Promise.resolve(null)),
    [stripeKey]
  );
  return (
    <Elements stripe={stripePromise}>
      <CheckoutPageInner {...props} />
    </Elements>
  );
}
