import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { loadStripe } from '@stripe/stripe-js';
import { CardElement, Elements, useElements, useStripe } from '@stripe/react-stripe-js';
import {
  createOxsteedCreditTopup,
  getOxsteedCreditTopup,
  getTopupCurrency,
  issueOxsteedCreditTopupStepup,
  listCreditPaymentMethods,
  retryOxsteedCreditTopup,
} from '../../api/oxsteedCredit';
import SavedPaymentMethods from './SavedPaymentMethods';
import { creditPayErrorMessage } from '../../lib/creditPayErrors';
import { finishServerConfirmedPayment } from '../../lib/creditPayConfirm';
import { createBusinessCreditTopup, getBusinessCreditTopup, getBusinessCreditTopupCurrency, listBusinessPaymentMethods, retryBusinessCreditTopup } from '../../api/businesses';
import { createStableIdempotencyKeyStore } from '../../lib/idempotency';
import { formatCreditMinorUnits, parseCreditMajorAmount,getCreditMinorUnits } from '../../lib/creditCurrency';
import { formatCreditDateTime } from '../../lib/creditDateTime';
import { safeCreditErrorMessage } from '../../lib/creditErrors';
import SectionLoadError from '../SectionLoadError';

// Review P2-549: add money to OxSteed Credit by card. Mirrors the restaurant
// top-up flow: amount -> optional step-up code -> card -> poll until the
// webhook credits the ledger (status 'completed').
const QUICK_AMOUNTS = [25, 50, 100, 250];
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_ATTEMPTS = 40;
const MIN_CENTS = 100;

const stripePromise = (() => {
  try {
    const key = import.meta.env?.VITE_STRIPE_PUBLISHABLE_KEY;
    return key ? loadStripe(key) : null;
  } catch {
    return null;
  }
})();

function errorCode(error) {
  return error?.response?.data?.code || null;
}

function CardStep({ clientSecret, amountCents, currency, returnUrl, onConfirmed }) {
  const { t } = useTranslation('credit');
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [cardError, setCardError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    if (!stripe || !elements || submitting) return;
    setSubmitting(true);
    setCardError('');
    try {
      // D-1586: the server-pinned return URL rides the confirm, so a
      // 3-D Secure step or a redirect method lands back on the Credit
      // page. The method list itself is unchanged (PaymentElement UI
      // still waits on mockup approval).
      const { error, paymentIntent } = await stripe.confirmCardPayment(clientSecret, {
        payment_method: { card: elements.getElement(CardElement) },
        ...(returnUrl ? { return_url: returnUrl } : {}),
      });
      if (error) {
        setCardError(error.message || t('restaurantTopups.cardFailed'));
      } else if (paymentIntent && ['succeeded', 'processing'].includes(paymentIntent.status)) {
        onConfirmed();
      } else {
        setCardError(t('restaurantTopups.cardFailed'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="credit-form" onSubmit={submit} data-track-private>
      <label>
        <span>{t('restaurantTopups.cardDetails')}</span>
        <div className="ox-credit-card-element" style={{ direction: 'ltr' }}>
          <CardElement options={{ style: { base: { fontSize: '16px' } } }} />
        </div>
      </label>
      {cardError && <p role="alert" className="credit-field-error">{cardError}</p>}
      <button type="submit" className="credit-primary" disabled={submitting || !stripe} data-track-private>
        {submitting ? t('restaurantTopups.processing') : t('restaurantTopups.pay', { amount: formatCreditMinorUnits(amountCents, currency) })}
      </button>
    </form>
  );
}

// Group 13 Slice 4b (657): when businessFunding ({ businessId, members }) is passed, the panel
// funds a named member's Credit from the business payment method. G-22
// (D-1317): the funder selects one of the business's registered,
// enabled Stripe payment methods; a personal card cannot fund a
// business-funded top-up. The self-service flow (no businessFunding)
// is unchanged.
// initialTopupId deep-links to one top-up record (from the Credit page's
// pending top-ups list): the panel loads that record through the existing
// GET /topups/:id read path and shows it read-only instead of the amount
// form. A record the caller cannot read (another customer's top-up)
// falls through to the amount form with a notice, never an error page.
export default function OxsteedCreditTopupPanel({ currency = 'USD', disabled = false, onCredited, businessFunding = null, initialTopupId = null,readOnlyRecord=false }) {
  const { t } = useTranslation('credit');
  const [step, setStep] = useState(initialTopupId ? 'viewing' : 'amount');
  const [viewedTopup, setViewedTopup] = useState(null);
  const [viewedTopupError, setViewedTopupError] = useState(false);
  const [amount, setAmount] = useState('');
  const [amountCents, setAmountCents] = useState(0);
  const [memberId, setMemberId] = useState('');
  const [reason, setReason] = useState('');
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [paymentMethodsLoaded, setPaymentMethodsLoaded] = useState(false);
  const [paymentMethodId, setPaymentMethodId] = useState('');
  // D-1570: the member's saved cards/bank accounts for one-tap reloads.
  const [savedMethods, setSavedMethods] = useState([]);
  const [savedMethodId, setSavedMethodId] = useState('');
  const [challengeId, setChallengeId] = useState(null);
  const [code, setCode] = useState('');
  const [intent, setIntent] = useState(null);
  // D-1589: the server-resolved top-up currency (verified country).
  // The wallet currency the page passes in can differ from it, and the
  // server 400s a mismatched create; the resolved currency is the one
  // the amount is parsed in and the create is sent with. Null until the
  // read lands (or when it fails), in which case the prop is used and
  // the server still enforces. US members resolve to USD, so nothing
  // changes for them.
  const [resolvedCurrency, setResolvedCurrency] = useState(null);
  const [currencyMember,setCurrencyMember]=useState(null);
  const activeFunding=useRef(null),recordGeneration=useRef(0),alive=useRef(true),submitLock=useRef(false);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;recordGeneration.current++;};},[]);
  // D-3140: secondary reads fail named per section; stale rows stay
  // and blind money actions block while their state is unknown.
  const [sectionErrors, setSectionErrors] = useState({});
  const [sectionRetry, setSectionRetry] = useState(0);
  const markSectionError = (section) => setSectionErrors((prev) => ({ ...prev, [section]: true }));
  const clearSectionError = (section) => setSectionErrors((prev) => (prev[section] ? { ...prev, [section]: false } : prev));
  const verifiedBusinessCurrency=!!businessFunding&&!!memberId&&currencyMember===memberId&&!!resolvedCurrency;
  const effectiveCurrency=businessFunding?(verifiedBusinessCurrency?resolvedCurrency:null):(resolvedCurrency||currency);
  const [submitting, setSubmitting] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [message, setMessage] = useState(null);
  const keysRef = useRef(createStableIdempotencyKeyStore());
  const timerRef = useRef(null);
  const pollGeneration=useRef(0);

  const stopPolling = useCallback(() => {
    pollGeneration.current++;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  useEffect(() => stopPolling, [stopPolling]);

  function dateTime(value) {
    return formatCreditDateTime(value, t('noDate'), t.lng);
  }

  function topupStatusLabel(status) {
    return {
      pending: t('walletTopup.status.pending'),
      processing: t('walletTopup.status.processing'),
      completed: t('walletTopup.status.completed'),
      failed: t('walletTopup.status.failed'),
      requires_attention: t('walletTopup.status.requires_attention'),
    }[status] || t('walletTopup.status.pending');
  }

  // Group 13 Slice 4f (679): what each top-up status means for this
  // record — when the value lands and what happens while it is pending.
  // Derived from the status alone; the record's own facts (amount, expiry)
  // sit beside it.
  function topupStatusExplanation(status) {
    return {
      pending: t('walletTopup.statusExplanation.pending'),
      processing: t('walletTopup.statusExplanation.processing'),
      completed: t('walletTopup.statusExplanation.completed'),
      failed: t('walletTopup.statusExplanation.failed'),
      requires_attention: t('walletTopup.statusExplanation.requires_attention'),
    }[status] || t('walletTopup.statusExplanation.pending');
  }

  // Load one top-up record into the read-only view (657 deep link, 680
  // retry/original links). A record the caller cannot read falls through
  // to the amount form with a notice, never an error page.
  const loadRecord = useCallback(async (recordId) => {
    const generation=++recordGeneration.current;setViewedTopup(null);
    try {
      const record = businessFunding
        ? (await getBusinessCreditTopup(businessFunding.businessId, recordId))?.topup || null
        : (await getOxsteedCreditTopup(recordId))?.topup || null;
      if(!alive.current||generation!==recordGeneration.current)return false;
      if (record&&String(record.id)===String(recordId)) {
        setViewedTopup(record);
        setViewedTopupError(false);
        setStep('viewing');
        return true;
      }
      setViewedTopupError(true);
      setStep('amount');
      return false;
    } catch {
      if(!alive.current||generation!==recordGeneration.current)return false;
      setViewedTopupError(true);
      setStep('amount');
      return false;
    }
  }, [businessFunding]);

  // Deep-linked record view (657): load the named top-up once. The fetch
  // reuses the same owner-scoped read the panel already polls after a
  // creation, so a record belonging to someone else is simply not found.
  useEffect(() => {
    if (!initialTopupId) return;
    loadRecord(initialTopupId);
  }, [initialTopupId, loadRecord]);

  // D-1570: load the member's saved methods (self-service only; the
  // business-funded flow uses the business's own methods instead).
  const loadSavedMethods = useCallback(async () => {
    if (businessFunding) return;
    try {
      const list = await listCreditPaymentMethods();
      setSavedMethods(Array.isArray(list) ? list : []);
      clearSectionError('savedMethods');
    } catch {
      markSectionError('savedMethods');
    }
  }, [businessFunding]);
  useEffect(() => { loadSavedMethods(); }, [loadSavedMethods]);

  // D-1589: resolve the top-up currency from the server. Self-service
  // reads the member's own resolved currency once; the business-funded
  // flow reads the selected RECIPIENT's resolved currency whenever the
  // member changes, since the recipient's country governs the create.
  useEffect(() => {
    if (businessFunding) return;
    let live = true;
    getTopupCurrency()
      .then((data) => { if(!data?.currencyCode)throw Error('Unresolved recipient currency');if (live) { setResolvedCurrency(String(data.currencyCode).toUpperCase());setCurrencyMember(memberId);clearSectionError('currency'); } })
      .catch(() => { if (live) markSectionError('currency'); });
    return () => { live = false; };
  }, [businessFunding, sectionRetry]);
  useEffect(() => {
    if (!businessFunding) return;
    setResolvedCurrency(null);setCurrencyMember(null);
    if (!memberId) return;
    let live = true;
    getBusinessCreditTopupCurrency(businessFunding.businessId, memberId)
      .then((data) => { if (live && data?.currencyCode) { setResolvedCurrency(String(data.currencyCode).toUpperCase()); clearSectionError('currency'); } })
      .catch(() => { if (live) markSectionError('currency'); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessFunding, memberId, sectionRetry]);

  // G-22 (D-1317): load the business's registered payment methods so
  // the funder picks one. A business with none registered cannot fund:
  // the form says so instead of letting the funder pay with a personal
  // card. D-3140: a failed load is named with retry, keeps stale
  // methods, and blocks submit; it never reads as none registered.
  useEffect(() => {
    if (!businessFunding) return;
    let live = true;
    setPaymentMethodsLoaded(false);
    listBusinessPaymentMethods(businessFunding.businessId)
      .then((methods) => {
        if (!live) return;
        const list = Array.isArray(methods) ? methods : [];
        setPaymentMethods(list);
        setPaymentMethodId(old=>list.some(m=>String(m.id)===old)?old:list.length===1?String(list[0].id):'');
        setPaymentMethodsLoaded(true);
        clearSectionError('paymentMethods');
      })
      .catch(() => { if (live) { markSectionError('paymentMethods'); setPaymentMethodsLoaded(true); } });
    return () => { live = false; };
  }, [businessFunding, sectionRetry]);

  const clearViewing = () => {
    recordGeneration.current++;stopPolling();
    setViewedTopup(null);
    setViewedTopupError(false);
    setStep('amount');
  };

  const reset = () => {
    stopPolling();
    setViewedTopup(null);
    setViewedTopupError(false);
    setStep('amount');
    setIntent(null);
    setChallengeId(null);
    setCode('');
  };

  const poll = useCallback((topupId, cents) => {
    stopPolling();
    setStep('processing');
    const generation=pollGeneration.current;
    let attempts = 0;
    const tick = async () => {
      attempts += 1;
      let status = null;
      try {
        // G-22: a business-funded top-up is read as the funder, not the recipient.
        status = businessFunding
          ? (await getBusinessCreditTopup(businessFunding.businessId, topupId))?.topup?.status || null
          : (await getOxsteedCreditTopup(topupId))?.topup?.status || null;
      } catch {
        status = null;
      }
      if(!alive.current||generation!==pollGeneration.current)return;
      if (status === 'completed') {
        if(activeFunding.current)keysRef.current.clear(activeFunding.current.kind,activeFunding.current.fields);activeFunding.current=null;
        toast.success(t(businessFunding ? 'walletTopup.businessCredited' : 'walletTopup.credited'));
        setMessage({ tone: 'success', text: t(businessFunding ? 'walletTopup.businessCredited' : 'walletTopup.credited') });
        reset();
        onCredited?.();
        return;
      }
      if (status === 'processing') {
        // D-1568: a bank payment clears in a few business days. Stop
        // polling and say so; the webhook credits the wallet later.
        // Processing is not a confirmed credit; retain the operation key
        // until authoritative completion/recovery prevents double funding.
        setMessage({ tone: 'info', text: t('creditPay.bankProcessing') });
        reset();onCredited?.();
        return;
      }
      if (status === 'failed' || status === 'expired') {
        setMessage({ tone: 'error', text: t('restaurantTopups.failed') });
        reset();onCredited?.();
        return;
      }
      if (attempts >= POLL_MAX_ATTEMPTS) {
        setMessage({ tone: 'info', text: t('restaurantTopups.timeout') });
        reset();onCredited?.();
        return;
      }
      timerRef.current = setTimeout(tick, POLL_INTERVAL_MS);
    };
    timerRef.current = setTimeout(tick, POLL_INTERVAL_MS);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveCurrency, onCredited, stopPolling, t, businessFunding]);

  const begin = async (cents, stepup) => {
    if(!stripePromise||disabled||readOnlyRecord||submitLock.current||!effectiveCurrency)return;
    if(businessFunding&&(!verifiedBusinessCurrency||!paymentMethodsLoaded||sectionErrors.paymentMethods||!paymentMethods.some(m=>String(m.id)===paymentMethodId)))return;
    submitLock.current=true;setSubmitting(true);
    try {
      const kind=businessFunding?'business-credit-topup':'credit-topup';
      const fields={amountCents:cents,currency:effectiveCurrency,...(businessFunding?{businessId:businessFunding.businessId,memberId,reason:reason.trim(),paymentMethodId}:{savedMethodId})};
      const key=keysRef.current.get(kind,fields);activeFunding.current={kind,fields};
      const payload = { amountCents: cents, currencyCode: effectiveCurrency, ...(stepup || {}) };
      // G-22: the business-funded create names the member, records the reason,
      // and names the business payment method that funds it.
      const result = businessFunding
        ? await createBusinessCreditTopup(businessFunding.businessId, { ...payload, memberId, reason: reason.trim(), businessPaymentMethodId: paymentMethodId }, key)
        : await createOxsteedCreditTopup(
          // D-1570: a saved method is charged on the server; the card
          // step is skipped and the intent is polled instead.
          savedMethodId ? { ...payload, savedPaymentMethodId: savedMethodId } : payload,
          key,
        );
      const topupId = result?.topup?.id;
      if(!alive.current)return;
      if (!topupId||businessFunding&&(Number(result?.topup?.amountCents)!==cents||result?.topup?.currencyCode!==effectiveCurrency||String(result?.topup?.recipientCustomerId)!==String(memberId)))throw Error('topup-missing');
      setIntent({ topupId, clientSecret: result.clientSecret || null, returnUrl: result?.topup?.returnUrl || null,currencyCode:effectiveCurrency });
      onCredited?.();
      if (result.confirmedServerSide) {
        // D-1570: the server already confirmed the charge. Finish any
        // 3-D Secure step in the browser, then poll for the webhook.
        const finished = await finishServerConfirmedPayment(stripePromise, result.clientSecret);
        if (finished.status === 'failed') {
          setMessage({ tone: 'error', text: finished.error?.message || t('restaurantTopups.cardFailed') });
          return;
        }
        poll(topupId, cents);
        return;
      }
      if(!result.clientSecret||['completed','processing'].includes(result.topup.status))poll(topupId,cents);
      else setStep('card');
    } catch (error) {
      if (errorCode(error) === 'credit_stepup_challenge_required' && !stepup) {
        try {
          const issued = await issueOxsteedCreditTopupStepup({ amountCents: cents, currencyCode: effectiveCurrency });
          setChallengeId(issued?.challenge?.id || null);
          setStep('stepup');
          toast.success(t('restaurantTopups.challengeSent'));
        } catch (issueError) {
          toast.error(safeCreditErrorMessage(issueError, t('restaurantTopups.challengeFailed')));
        }
      } else {
        toast.error(creditPayErrorMessage(t, error, t('restaurantTopups.createFailed')));
      }
    } finally {
      submitLock.current=false;if(alive.current)setSubmitting(false);
    }
  };

  const submitAmount = (event) => {
    event.preventDefault();
    if(!stripePromise||disabled||readOnlyRecord||businessFunding&&!verifiedBusinessCurrency)return;
    const cents = parseCreditMajorAmount(amount, effectiveCurrency) || 0;
    if (cents < MIN_CENTS) {
      setMessage({ tone: 'error', text: t('walletTopup.invalidAmount', { min: formatCreditMinorUnits(MIN_CENTS, effectiveCurrency) }) });
      return;
    }
    if (businessFunding) {
      if (!memberId) { setMessage({ tone: 'error', text: t('walletTopup.businessMemberRequired') }); return; }
      if (!reason.trim()) { setMessage({ tone: 'error', text: t('walletTopup.businessReasonRequired') }); return; }
      if (!paymentMethodId) {
        setMessage({ tone: 'error', text: paymentMethodsLoaded && paymentMethods.length === 0 ? t('walletTopup.businessPaymentMethodEmpty') : t('walletTopup.businessPaymentMethodRequired') });
        return;
      }
    }
    setMessage(null);
    setAmountCents(cents);
    begin(cents, null);
  };

  const submitStepup = (event) => {
    event.preventDefault();
    if (!challengeId || !code.trim()) {
      toast.error(t('restaurantTopups.invalidCode'));
      return;
    }
    begin(amountCents, { stepupChallengeId: challengeId, stepupCode: code.trim() });
  };

  // Group 13 Slice 4f (680): retry the failed record being viewed. The
  // key is fresh per attempt (a random UUID, never the creation key); the
  // server links the new attempt to this record and replays an existing
  // retry instead of starting a second one. On a fresh attempt the card
  // step collects payment exactly like a new top-up; a replayed attempt
  // just polls until the webhook credits it.
  const retryViewedTopup = async () => {
    if (!stripePromise||disabled||readOnlyRecord||!viewedTopup || viewedTopup.status !== 'failed' || retrying) return;
    setRetrying(true);
    try {
      const key = globalThis.crypto?.randomUUID
        ? `credit-topup-retry:${globalThis.crypto.randomUUID()}`
        : `credit-topup-retry:${Date.now()}:${Math.random().toString(36).slice(2)}`;
      const result = businessFunding
        ? await retryBusinessCreditTopup(businessFunding.businessId, viewedTopup.id, key)
        : await retryOxsteedCreditTopup(viewedTopup.id, key);
      const retryId = result?.topup?.id;
      if(!alive.current)return;
      if (!retryId) throw new Error('topup-retry-missing');
      const cents = Number(result.topup.amountCents) || 0;
      setAmountCents(cents);
      setViewedTopup(result.topup);
      if (!result.clientSecret||['completed','processing'].includes(result.topup.status)) {
        if (result.replayed) setMessage({ tone: 'info', text: t('walletTopup.retryExists') });
        poll(retryId, cents);
      } else {
        setIntent({ topupId: retryId, clientSecret: result.clientSecret, returnUrl: result?.topup?.returnUrl || null,currencyCode:result.topup.currencyCode });
        setStep('card');
      }
    } catch (error) {
      toast.error(creditPayErrorMessage(t, error, t('restaurantTopups.createFailed')));
    } finally {
      setRetrying(false);
    }
  };

  const viewingTopup = step === 'viewing' ? viewedTopup : null;
  // C8 (D-1023, P2-3): when the Stripe publishable key is missing the
  // drawer rendered an empty panel. Show a real error instead.
  if (!stripePromise && step !== 'viewing' && !readOnlyRecord) {
    return (
      <section className="ox-credit-panel" aria-labelledby="wallet-topup-heading" data-testid="wallet-topup">
        <div className="ox-credit-panel-heading">
          <div>
            <h2 id="wallet-topup-heading">{t('walletTopup.title')}</h2>
            <p className="ox-credit-panel-copy">{t('walletTopup.intro')}</p>
          </div>
        </div>
        {viewedTopupError && <p role="alert" className="credit-field-error">{t('walletTopup.viewingNotFound')}</p>}
        <p role="alert" className="credit-field-error">{t('walletTopup.unavailableTitle')}</p>
        <p className="credit-modal-subtitle">{t('walletTopup.unavailableCopy')}</p>
      </section>
    );
  }

  return (
    <section className="ox-credit-panel" aria-labelledby="wallet-topup-heading" data-testid="wallet-topup">
      <div className="ox-credit-panel-heading">
        <div>
          <h2 id="wallet-topup-heading">{viewingTopup ? t('walletTopup.viewingTitle') : businessFunding ? t('walletTopup.businessTitle') : t('walletTopup.title')}</h2>
          <p className="ox-credit-panel-copy">{viewingTopup ? t('walletTopup.viewingCopy') : businessFunding ? t('walletTopup.businessIntro') : t('walletTopup.intro')}</p>
        </div>
      </div>
      {viewedTopupError && <p role="alert" className="credit-field-error">{t('walletTopup.viewingNotFound')}</p>}
      {message && <p role={message.tone === 'error' ? 'alert' : 'status'} className="credit-modal-subtitle">{message.text}</p>}
      {step === 'viewing' && !viewingTopup && <p role="status" className="credit-modal-subtitle">{t('walletTopup.viewingLoading')}</p>}
      {viewingTopup && (
        <div>
          <div className="ox-credit-hold-list">
            <article>
              <div><strong>{formatCreditMinorUnits(viewingTopup.amountCents, viewingTopup.currencyCode || currency)}</strong><span>{topupStatusLabel(viewingTopup.status)}</span><small>{t('requestedAt', { date: dateTime(viewingTopup.createdAt) })}{viewingTopup.expiresAt ? ` · ${t('expiresAt', { date: dateTime(viewingTopup.expiresAt) })}` : ''}</small></div>
              <div className="ox-credit-hold-end"><span className={`ox-credit-hold-status ${viewingTopup.status}`}>{topupStatusLabel(viewingTopup.status)}</span></div>
            </article>
          </div>
          <p className="ox-credit-panel-copy">{topupStatusExplanation(viewingTopup.status)}</p>
          {viewingTopup.fundedByBusinessId && (
            <>
              <p className="ox-credit-panel-copy">{t('walletTopup.fundedByBusiness', { business: viewingTopup.fundedByBusinessName || viewingTopup.fundedByBusinessId })}</p>
              {viewingTopup.fundedByName && <p className="ox-credit-panel-copy">{t('walletTopup.fundedByPerson', { name: viewingTopup.fundedByName })}</p>}
              {viewingTopup.fundingReason && <p className="ox-credit-panel-copy">{t('walletTopup.fundingReason', { reason: viewingTopup.fundingReason })}</p>}
              {viewingTopup.fundingAuthorizedAt && <p className="ox-credit-panel-copy">{t('walletTopup.fundingAuthorizedAt', { date: dateTime(viewingTopup.fundingAuthorizedAt) })}</p>}
              {viewingTopup.fundingState && <p className="ox-credit-panel-copy">{t(`walletTopup.fundingState_${viewingTopup.fundingState}`)}</p>}
            </>
          )}
          {viewingTopup.journalTransactionId && (
            <p className="ox-credit-panel-copy">{t('walletTopup.journalTransaction', { id: viewingTopup.journalTransactionId })}</p>
          )}
          {viewingTopup.retriedFromTopupId && (
            <p className="ox-credit-panel-copy">{t('walletTopup.retriedFrom')} <button type="button" className="ox-credit-detail-link" onClick={() => loadRecord(viewingTopup.retriedFromTopupId)} data-track-private>{t('walletTopup.viewOriginal')}</button></p>
          )}
          {!disabled&&!readOnlyRecord&&viewingTopup.status === 'failed' && viewingTopup.failureCode !== 'paid_but_expired' && (
            viewingTopup.retryTopupId ? (
              <p className="ox-credit-panel-copy">{t('walletTopup.retryExists')} <button type="button" className="ox-credit-detail-link" onClick={() => loadRecord(viewingTopup.retryTopupId)} data-track-private>{t('walletTopup.viewRetry')}</button></p>
            ) : (
              <button type="button" className="credit-primary" onClick={retryViewedTopup} disabled={retrying||!stripePromise} data-track-private>
                {retrying ? t('walletTopup.retryingTopup') : t('walletTopup.retryTopup')}
              </button>
            )
          )}
          {!readOnlyRecord&&<button type="button" className="credit-secondary" onClick={clearViewing} data-track-private>{t('walletTopup.viewNewTopup')}</button>}
        </div>
      )}
      {step === 'amount' && !readOnlyRecord && (
        <form className="credit-form" onSubmit={submitAmount} data-track-private>
          {sectionErrors.currency && !resolvedCurrency ? <SectionLoadError compact onRetry={() => setSectionRetry((n) => n + 1)} /> : null}
          {sectionErrors.paymentMethods ? <SectionLoadError compact onRetry={() => setSectionRetry((n) => n + 1)} /> : null}
          {sectionErrors.savedMethods ? <SectionLoadError compact onRetry={loadSavedMethods} /> : null}
          {businessFunding && <>
            <label>
              <span>{t('walletTopup.businessMemberLabel')}</span>
              <select value={memberId} onChange={(e)=>{setMemberId(e.target.value);setResolvedCurrency(null);setCurrencyMember(null);setAmount('');}} disabled={submitting}>
                <option value="">{t('walletTopup.businessMemberPlaceholder')}</option>
                {(businessFunding.members || []).filter((m) => m.status === 'active' && m.user_id).map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {[m.first_name, m.last_name].filter(Boolean).join(' ') || m.member_email || m.user_id} ({m.role})
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>{t('walletTopup.businessReasonLabel')}</span>
              <textarea rows={2} maxLength={500} disabled={submitting} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('walletTopup.businessReasonPlaceholder')} />
            </label>
            <label>
              <span>{t('walletTopup.businessPaymentMethodLabel')}</span>
              <select value={paymentMethodId} onChange={(e) => setPaymentMethodId(e.target.value)} disabled={!paymentMethodsLoaded||submitting}>
                <option value="">{t('walletTopup.businessPaymentMethodPlaceholder')}</option>
                {paymentMethods.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName || t('walletTopup.businessPaymentMethodFallback')}{m.isPrimary ? ` · ${t('walletTopup.businessPaymentMethodPrimary')}` : ''}
                  </option>
                ))}
              </select>
              {paymentMethodsLoaded && paymentMethods.length === 0 && !sectionErrors.paymentMethods && (
                <span className="credit-field-error">{t('walletTopup.businessPaymentMethodEmpty')}</span>
              )}
            </label>
          </>}
          <label>
            <span>{t('restaurantTopups.amount')}</span>
            <div className="credit-money-input">
              <span>{effectiveCurrency||'—'}</span>
              <input inputMode="decimal" value={amount} disabled={disabled||submitting||businessFunding&&!verifiedBusinessCurrency} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
            </div>
          </label>
          <div className="credit-quick-amounts" role="group" aria-label={t('restaurantTopups.quickAmounts')}>
            {effectiveCurrency&&QUICK_AMOUNTS.map((quick) => (
              <button key={quick} type="button" className="credit-chip" disabled={disabled} onClick={() => setAmount(String(quick))} data-track-private>
                {formatCreditMinorUnits(quick*10**getCreditMinorUnits(effectiveCurrency),effectiveCurrency)}
              </button>
            ))}
          </div>
          {!businessFunding && (
            <SavedPaymentMethods
              methods={savedMethods}
              selectedId={savedMethodId}
              onSelect={setSavedMethodId}
              onChanged={loadSavedMethods}
              disabled={disabled}
            />
          )}
          <p className="ox-credit-panel-copy">{t('walletTopup.pendingVsPosted')}</p>
          <button type="submit" className="credit-primary" disabled={disabled||submitting||sectionErrors.paymentMethods||(businessFunding&&(!verifiedBusinessCurrency||!paymentMethodsLoaded||!paymentMethodId))||(sectionErrors.currency&&!resolvedCurrency)} data-track-private>
            {submitting ? t('restaurantTopups.processing') : t('restaurantTopups.continue')}
          </button>
        </form>
      )}
      {step === 'stepup' && (
        <form className="credit-form" onSubmit={submitStepup} data-track-private>
          <p className="credit-modal-subtitle"><strong>{t('restaurantTopups.stepupTitle')}</strong><br />{t('restaurantTopups.stepupCopy')}</p>
          <label>
            <span>{t('restaurantTopups.stepupCode')}</span>
            <input inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 12))} placeholder={t('restaurantTopups.stepupCodePlaceholder')} />
          </label>
          <button type="submit" className="credit-primary" disabled={submitting} data-track-private>{t('restaurantTopups.verifyAndContinue')}</button>
          <button type="button" className="credit-secondary" onClick={reset} data-track-private>{t('restaurantTopups.close')}</button>
        </form>
      )}
      {step === 'card' && intent?.clientSecret && (
        <Elements stripe={stripePromise}>
          <CardStep clientSecret={intent.clientSecret} amountCents={amountCents} currency={intent.currencyCode||effectiveCurrency} returnUrl={intent.returnUrl} onConfirmed={() => poll(intent.topupId, amountCents)} />
        </Elements>
      )}
      {step === 'processing' && <p role="status" className="credit-modal-subtitle">{t('restaurantTopups.confirming')}</p>}
    </section>
  );
}
