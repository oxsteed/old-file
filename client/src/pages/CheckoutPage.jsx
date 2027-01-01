import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import { loadStripe } from '@stripe/stripe-js';
import { CardElement, Elements, ExpressCheckoutElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import PageMeta from '../components/PageMeta';
import { useAuth } from '../context/AuthContext';
import OrderErrorBoundary from '../components/OrderErrorBoundary';
import DirectPaymentRecordModal from '../components/DirectPaymentRecordModal';
import { createSubmitGuard } from '../utils/submitGuard';
import { formatMoney } from '../shared/money.js';
import { resolveCheckoutCurrency } from '../utils/checkoutCurrency';
import { checkoutErrorMessage, checkoutCurrencyError } from '../utils/checkoutErrors.js';
import BonusTenderToggle from '../components/BonusTenderToggle.jsx';
import AddressAutocomplete from '../components/AddressAutocomplete';
import MarketplaceCourierEstimate from '../components/MarketplaceCourierEstimate';
import {
  attachCheckoutIntent,
  cancelCheckoutIntent,
  checkoutSnapshotHash,
  createCheckoutSession,
  deriveCheckoutState,
  editCheckoutSession,
  pickupWindowPayload,
  restoreCheckoutInputs,
  serializeCheckoutInputs,
  shippingAddressPayload,
} from '../utils/checkoutSession';
import { legalLinksForSurface } from '../shared/legalLinks.js';
import { isPageHiddenCached } from '../utils/pageVisibilityMatch.js';
import './CheckoutPage.css';
import '../styles/CreditCustomerExperience.css';
import '../styles/CreditPaymentPages.css';
import {useKeyboardOpen} from '../utils/keyboardOpen';

// D-2468..D-2470: checkout after-fixes. One session state machine owns
// phase truth; an intent is valid only for the snapshot hash of the inputs
// that created it, so any fulfillment, address, pickup, promo, or Bonus
// Credit edit clears it. The server session and PaymentIntent remain the
// money authority and re-verify amount, currency, and ownership.

function CardPaymentForm({ cartId, intent, disabled, onPaid, onPayingChange, onCardConfirmed, onCardReadyChange }) {
  const { t, i18n } = useTranslation();
  const stripe = useStripe();
  const elements = useElements();
  const [paying, setPaying] = useState(false);
  const [cardError, setCardError] = useState('');
  const [needsServerConfirm, setNeedsServerConfirm] = useState(false);
  const [cardComplete,setCardComplete]=useState(false);
  const cardReady=Boolean(stripe && elements && cardComplete);
  useEffect(()=>{onCardReadyChange?.(cardReady||needsServerConfirm);return()=>onCardReadyChange?.(false);},[cardReady,needsServerConfirm,onCardReadyChange]);
  // Express Checkout (Apple Pay / Google Pay, batch C): rendered
  // only when Stripe itself reports a wallet available on this
  // device/browser (onReady). No wallet, no button, no claim.
  const [expressAvailable, setExpressAvailable] = useState(false);
  // Synchronous guard: the Pay button disables on `paying`, but that
  // state update is async, so a rapid double-tap could submit twice
  // before the re-render. The ref closes that window. (The server
  // confirm is idempotent per order, so this guards UX/retry friction,
  // not a double charge.)
  const submitGuardRef = useRef(null);
  if (!submitGuardRef.current) submitGuardRef.current = createSubmitGuard();

  const confirmWithServer = async () => {
    const response = await api.post(`/carts/${cartId}/confirm`, {
      paymentIntentId: intent.paymentIntentId,
      orderId: intent.orderId,
    });
    const result=response.data?.data;
    if(response.data?.success!==true||String(result?.orderId)!==String(intent.orderId)||!['paid','processing','completed'].includes(result?.status))throw new Error(t('checkout.cardPayConfirmRetry',{order:intent.orderId}));
    onPaid(response.data);
  };

  const pay = async (event) => {
    event.preventDefault();
    if (needsServerConfirm) {
      // Card already charged; retry only the server confirm, never
      // the card. Session expiry keeps the order id visible.
      if (!submitGuardRef.current.tryAcquire()) return;
      setPaying(true); onPayingChange?.(true); setCardError('');
      try { await confirmWithServer(); }
      catch (error) {
        setCardError(error?.response?.status === 401
          ? t('checkout.sessionExpiredConfirm', { order: intent.orderId })
          : t('checkout.cardPayConfirmRetry', { order: intent.orderId }));
      } finally {
        submitGuardRef.current.release(); setPaying(false); onPayingChange?.(false);
      }
      return;
    }
    if (!cardReady || disabled) return;
    if (!submitGuardRef.current.tryAcquire()) return;
    setPaying(true);
    onPayingChange?.(true);
    setCardError('');
    let providerSucceeded=false;
    try {
      const card = elements.getElement(CardElement);
      if (!card) {setCardError(t('checkout.cardPayUnavailable'));return;}
      const confirmed = await stripe.confirmCardPayment(intent.clientSecret, {
        payment_method: { card },
      });
      if (confirmed.error) {
        setCardError(confirmed.error.message || t('checkout.cardPayFailed'));
        return;
      }
      if (confirmed.paymentIntent?.status !== 'succeeded') {
        setCardError(t('checkout.cardPayNotSucceeded'));
        return;
      }
      // Card confirmed with the provider: from here on the user must not
      // be able to cancel back to "start payment" while the server
      // confirm is still in flight.
      providerSucceeded=true;
      onCardConfirmed?.();
      setNeedsServerConfirm(true);
      // Server re-verifies the PaymentIntent (amount, currency, ownership)
      // before marking the order paid; a client-side success alone never pays.
      await confirmWithServer();
    } catch (error) {
      setCardError(providerSucceeded || needsServerConfirm || error?.response
        ? t('checkout.cardPayConfirmRetry', { order: intent.orderId })
        : error?.message || t('checkout.cardPayConfirmFailed'));
    } finally {
      submitGuardRef.current.release();
      setPaying(false);
      onPayingChange?.(false);
    }
  };

  // Same money path as card: confirm the server-minted intent
  // (amount is the server recompute, never a client total), then
  // the server re-verifies amount/currency/ownership before paid.
  const expressConfirm = async (event) => {
    if (!stripe || !elements || disabled || needsServerConfirm) {
      event?.paymentFailed?.({ reason: 'fail' });
      return;
    }
    if (!submitGuardRef.current.tryAcquire()) {
      event?.paymentFailed?.({ reason: 'fail' });
      return;
    }
    setPaying(true);
    onPayingChange?.(true);
    setCardError('');
    let providerSucceeded=false;
    try {
      const confirmed = await stripe.confirmPayment({
        elements,
        clientSecret: intent.clientSecret,
        confirmParams: { return_url: window.location.href },
        redirect: 'if_required',
      });
      if (confirmed.error || confirmed.paymentIntent?.status !== 'succeeded') {
        event?.paymentFailed?.({ reason: 'fail' });
        setCardError(confirmed.error?.message || t('checkout.expressPayFailed'));
        return;
      }
      providerSucceeded=true;
      onCardConfirmed?.();
      setNeedsServerConfirm(true);
      await confirmWithServer();
    } catch (error) {
      if(!providerSucceeded)event?.paymentFailed?.({ reason: 'fail' });
      setCardError(providerSucceeded||error?.response
        ? t('checkout.cardPayConfirmRetry', { order: intent.orderId })
        : t('checkout.expressPayFailed'));
    } finally {
      submitGuardRef.current.release();
      setPaying(false);
      onPayingChange?.(false);
    }
  };

  const amount = formatMoney(
    intent.charge_total ?? intent.total,
    resolveCheckoutCurrency({ intent }),
    i18n.language,
  );
  return (
    <form id="ox-checkout-card-form" onSubmit={pay} data-track="ui.137ad6cada.5">
      {!needsServerConfirm && (
        <div
          className="ox-checkout__express"
          aria-label={expressAvailable ? t('checkout.expressPayTitle') : undefined}
          aria-hidden={!expressAvailable}
        >
          <ExpressCheckoutElement
            options={{
              paymentMethods: { applePay: 'auto', googlePay: 'auto', link: 'never' },
            }}
            onReady={({ availablePaymentMethods }) => {
              setExpressAvailable(Boolean(
                availablePaymentMethods?.applePay || availablePaymentMethods?.googlePay,
              ));
            }}
            onConfirm={expressConfirm}
            onCancel={() => setCardError('')}
          />
          {expressAvailable && (
            <p className="ox-checkout__muted">{t('checkout.expressPayOrCard')}</p>
          )}
        </div>
      )}
      <div className="ox-checkout__card-element" hidden={needsServerConfirm}>
        <CardElement onChange={event=>{setCardComplete(event.complete===true);if(event.error?.message)setCardError(event.error.message);else setCardError('');}} options={{
          hidePostalCode: false,
          style: {
            base: {
              color: getComputedStyle(document.documentElement).getPropertyValue('--color-text').trim() || '#111827',
              '::placeholder': { color: '#6b7280' },
              fontSize: '16px',
            },
          },
        }} />
      </div>
      {cardError && <p className="ox-checkout__error" role="alert">{cardError}</p>}
      <button
        type="submit"
        className="ox-checkout__pay-btn ox-checkout__mt-4"
        disabled={paying || disabled || (!needsServerConfirm && !cardReady)}
        data-track="ui.137ad6cada.6"
      >
        {paying ? t('checkout.cardPayProcessing')
          : needsServerConfirm ? t('checkout.cardPayConfirmRetryButton')
            : t('checkout.cardPayButton', { total: amount })}
      </button>
    </form>
  );
}

function PracticeSimulationButton({ cartId, intent, disabled, onPaid }) {
  const { t } = useTranslation();
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState('');
  const simulate = async () => {
    if (disabled || paying) return;
    setPaying(true);
    setError('');
    try {
      const response = await api.post(`/carts/${cartId}/confirm`, {
        paymentIntentId: intent.paymentIntentId,
        orderId: intent.orderId,
      });
      onPaid(response.data);
    } catch (requestError) {
      setError(requestError?.response?.data?.message || requestError?.response?.data?.error || t('checkout.cardPayConfirmFailed'));
    } finally {
      setPaying(false);
    }
  };
  return (
    <div className="ox-checkout__card-element">
      <p className="ox-checkout__muted">{t('checkout.practicePaymentNotice')}</p>
      <button type="button" className="ox-checkout__pay-btn" disabled={disabled || paying} onClick={simulate} data-track="ui.137ad6cada.13">
        {paying ? t('checkout.simulatingPracticePayment') : t('checkout.simulatePracticePayment')}
      </button>
      {error && <p className="ox-checkout__error" role="alert">{error}</p>}
    </div>
  );
}

export default function CheckoutPage() {
  const {cartId}=useParams();const {user}=useAuth();
  return (
    <OrderErrorBoundary componentNameKey="orderErrorBoundary.componentNames.checkout">
      <CheckoutPageContent key={JSON.stringify([cartId,user?.id||'guest'])}/>
    </OrderErrorBoundary>
  );
}

function CheckoutPageContent() {
  const { t, i18n } = useTranslation();
  const [searchParams] = useSearchParams();
  const { cartId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const storageKey=`ox-checkout:${encodeURIComponent(cartId||'')}:${encodeURIComponent(user?.id||'guest')}`;
  const keyboardOpen=useKeyboardOpen();
  const activeRef=useRef(true);
  useEffect(()=>{activeRef.current=true;return()=>{activeRef.current=false;};},[]);
  const prepareGuard=useRef(createSubmitGuard());
  const promoGuard=useRef(createSubmitGuard());
  const manualGuard=useRef(createSubmitGuard());
  const snapshotRef=useRef(null);
  const [cardReady,setCardReady]=useState(false);
  const [orderDetails, setOrderDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [paymentRecordOpen, setPaymentRecordOpen] = useState(false);
  const [manualQuote, setManualQuote] = useState(null);
  const [promoPreview, setPromoPreview] = useState(null);
  const [promoBusy, setPromoBusy] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [manualRecord, setManualRecord] = useState(null);
  const [manualBusy, setManualBusy] = useState(false);
  const [manualError, setManualError] = useState('');
  const [intentLoading, setIntentLoading] = useState(false);
  const [shippingConflictOrder,setShippingConflictOrder]=useState(null);
  const [fulfillmentError, setFulfillmentError] = useState('');
  const [editedAfterIntent, setEditedAfterIntent] = useState(false);
  const [session, setSession] = useState(() => {
    let restored = null;
    try {
      restored = restoreCheckoutInputs(
        window.sessionStorage.getItem(storageKey), cartId);
    } catch (_) { restored = null; }
    return createCheckoutSession(restored || { cartId });
  });
  useEffect(() => {
    try {
      if (session.cardPaid) window.sessionStorage.removeItem(storageKey);
      else window.sessionStorage.setItem(storageKey, serializeCheckoutInputs(session));
    } catch (_) { /* persistence is best-effort */ }
  }, [session, storageKey]);

  snapshotRef.current=session.snapshotHash;
  const { inputs } = session;
  const { fulfillmentMethod, address, pickupWindow, bonus, credit } = inputs;
  const items = orderDetails?.items || [];
  const pickupLocations = orderDetails?.pickupLocations || [];
  const pickupAvailable = orderDetails?.pickupAvailable === true;
  const pickupLocationList = (compact) => pickupLocations.filter((l) => l.known).map((loc) => {
    const addr = [loc.address?.street, loc.address?.city, loc.address?.state, loc.address?.zip, loc.address?.country].filter(Boolean).join(', ');
    const days = Array.from({ length: 7 }, (_, d) => new Intl.DateTimeFormat(i18n.language, { weekday: 'short' }).format(new Date(Date.UTC(2024, 0, 7 + d))));
    return (
      <div key={String(loc.sellerBusinessId)} className="ox-checkout__pickup-location">
        <strong>{t('checkout.pickupAt', { name: loc.name })}</strong>
        <span>{addr}</span>
        {loc.itemNames?.length > 0 && <span className="ox-checkout__muted">{loc.itemNames.join(', ')}</span>}
        {!compact && loc.hours?.length > 0 && (
          <span>{t('checkout.pickupHours')}: {loc.hours.map((h) => `${days[h.dayOfWeek] || ''} ${h.isClosed ? t('checkout.pickupClosed') : `${String(h.startTime || '').slice(0, 5)}-${String(h.endTime || '').slice(0, 5)}`}`).join(' · ')}</span>
        )}
        <span>
          <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${loc.name} ${addr}`)}`} target="_blank" rel="noreferrer" data-track="ui.137ad6cada.15">{t('checkout.pickupDirections')}</a>
          {loc.phone && <> · <a href={`tel:${loc.phone}`} data-track="ui.137ad6cada.16">{loc.phone}</a></>}
        </span>
      </div>
    );
  });
  const derived = deriveCheckoutState(session, { items, loading, error, intentLoading, unavailableCount: orderDetails?.unavailableItems?.length || 0 });
  const intent = derived.intentValid ? session.intent : null;
  const cardPaid = session.cardPaid;
  const cardPaying = session.cardPaying;
  const cardConfirmed = session.cardConfirmed;

  // The only edit path: every input change flows through the state
  // machine, which invalidates a stale intent by snapshot hash.
  const edit = useCallback((patch) => {
    if(prepareGuard.current.isHeld||manualGuard.current.isHeld)return;
    setSession((current) => {
      const next = editCheckoutSession(current, patch);
      if (current.intent && !next.intent) setEditedAfterIntent(true);
      return next;
    });
  }, []);

  const onBonusChange = useCallback((nextBonus) => {
    if(prepareGuard.current.isHeld||manualGuard.current.isHeld)return;
    setSession((current) => {
      const candidate = { ...current.inputs, bonus: nextBonus };
      if (checkoutSnapshotHash(candidate) === current.snapshotHash) return current;
      const next = editCheckoutSession(current, { bonus: nextBonus });
      if (current.intent && !next.intent) setEditedAfterIntent(true);
      return next;
    });
  }, []);

  useEffect(() => {
    let active = true;
    async function loadSession() {
      try {
        setLoading(true);
        lastDestinationRef.current='';
        setOrderDetails(null);
        setError(null);
        const response = await api.get(`/carts/${cartId}/session`);
        const data = response.data?.data;
        if (!data || !Array.isArray(data.items)) {
          throw new Error(t('checkout.sessionMissing'));
        }
        if (active) setOrderDetails(data);
      } catch (err) {
        if (!active) return;
        if (err?.response?.data?.code === 'cart_empty') {
          setOrderDetails({ cartId, items: [], subtotal: 0, tax: 0, shipping: 0, total: 0, currency: 'USD' });
          setError(null);
        } else {
          setError(checkoutErrorMessage(err, t, t('checkout.loadFailed')));
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    if (cartId) loadSession();
    return () => { active = false; };
    // t is stable enough for the load error; reloading on language change
    // would refetch the cart for no money reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartId, reloadKey]);

  // Re-price the session once a destination exists so tax/shipping
  // in the summary are the intent amounts, not estimates that jump.
  const destinationKey = fulfillmentMethod === 'pickup'
    ? 'pickup'
    : derived.prerequisites.complete ? `shipping:${address.state}:${address.country}` : '';
  const lastDestinationRef = useRef('');
  useEffect(() => {
    if (loading || error || !destinationKey || !cartId || lastDestinationRef.current === destinationKey) return;
    lastDestinationRef.current = destinationKey;
    let active = true;
    const params = fulfillmentMethod === 'pickup'
      ? { fulfillmentMethod: 'pickup' }
      : { fulfillmentMethod: 'shipping', state: address.state, country: address.country };
    api.get(`/carts/${cartId}/session`, { params })
      .then((response) => { if (active && response.data?.data) setOrderDetails(response.data.data); })
      .catch(() => { if(active)lastDestinationRef.current = ''; });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [destinationKey, cartId, loading, error, reloadKey]);

  const startCardPayment = async () => {
    if (!derived.canPrepare || taxBlocked || paymentRecordOpen || manualBusy || promoBusy || manualGuard.current.isHeld || promoGuard.current.isHeld) {
      if (!derived.prerequisites.complete) {
        setFulfillmentError(t(
          derived.prerequisites.reason === 'pickupWindowInvalid'
            ? 'checkout.pickupWindowInvalid'
            : 'checkout.addressRequired',
        ));
      }
      return;
    }
    if(!prepareGuard.current.tryAcquire())return;
    setFulfillmentError('');
    setEditedAfterIntent(false);
    setIntentLoading(true);
    setSession((current) => ({ ...current, intentError: '' }));
    const snapshotHash = session.snapshotHash;
    try {
      const referralLinkCode = searchParams.get('aff') || undefined;
      const response = await api.post(`/carts/${cartId}/payment-intent`, {
        cartId,
        fulfillmentMethod,
        ...(fulfillmentMethod === 'shipping' ? shippingAddressPayload(inputs) : {}),
        ...pickupWindowPayload(inputs),
        ...(inputs.promoCode.trim() ? { discountCode: inputs.promoCode.trim() } : {}),
        ...(referralLinkCode ? { referralLinkCode } : {}),
        ...(user?.email ? { email: user.email } : {}),
        useBonus: bonus.useBonus,
        useCredit: credit.useCredit,
        bonusAmountMinor: bonus.useBonus && bonus.appliedMinor > 0 ? bonus.appliedMinor : undefined,
      });
      if(!activeRef.current)return;
      setShippingConflictOrder(null);
      const created = response.data?.data;
      if ((created?.paidByBonus || created?.paidInFull) && created?.orderId) {
        setSession((current) => (current.snapshotHash === snapshotHash
          ? attachCheckoutIntent(current, created)
          : current));
        return;
      }
      if (!created?.clientSecret || !created?.orderId || !created?.paymentIntentId) {
        throw new Error(t('checkout.cardPayIntentFailed'));
      }
      if (created.practiceSimulation) {
        setSession((current) => (current.snapshotHash === snapshotHash
          ? attachCheckoutIntent(current, created, null)
          : current));
        return;
      }
      const publishableKey = created.publishableKey || import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
      if (!publishableKey) {
        setSession((current) => ({ ...current, intentError: t('checkout.cardPayUnavailable') }));
        return;
      }
      // Attach only if the inputs did not change while preparing; a stale
      // intent for edited inputs is dropped, never offered for payment.
      setSession((current) => (current.snapshotHash === snapshotHash
        ? attachCheckoutIntent(current, created, loadStripe(publishableKey))
        : current));
    } catch (err) {
      if(!activeRef.current)return;
      if(err.response?.data?.code==='checkout_shipping_terms_changed'&&/^\d+$/.test(String(err.response.data.pendingOrderId)))setShippingConflictOrder(String(err.response.data.pendingOrderId));
      setSession((current) => ({
        ...current,
        intentError: checkoutCurrencyError(err, t) || (err.response?.data?.fields?.discountCode
          ? t('checkout.promoInvalid')
          : checkoutErrorMessage(err, t, t('checkout.cardPayIntentFailed'))),
      }));
    } finally {
      prepareGuard.current.release();
      setIntentLoading(false);
    }
  };

  const cancelPreviousShippingCheckout=async()=>{
    if(!shippingConflictOrder||!prepareGuard.current.tryAcquire())return;
    setIntentLoading(true);
    const orderId=shippingConflictOrder;
    try{
      const result=(await api.post(`/carts/${cartId}/payment-intent/cancel`,{orderId})).data;
      if(!activeRef.current)return;
      if(result?.success!==true||String(result.data?.orderId)!==orderId||result.data.status!=='cancelled')throw new Error(t('checkout.cardPayIntentFailed'));
      setShippingConflictOrder(null);setSession(current=>({...current,intentError:''}));lastDestinationRef.current='';setReloadKey(key=>key+1);
    }catch(err){if(activeRef.current)setSession(current=>({...current,intentError:checkoutErrorMessage(err,t,t('checkout.cardPayIntentFailed'))}));}
    finally{prepareGuard.current.release();if(activeRef.current)setIntentLoading(false);}
  };

  const subtotalCents = intent?.subtotal ?? orderDetails?.subtotal ?? 0;
  const taxCents = intent?.tax ?? orderDetails?.tax ?? null;
  const shippingCents = intent?.shipping ?? orderDetails?.shipping ?? null;
  const previewDiscount = promoPreview && promoPreview.snapshotHash === session.snapshotHash
    && promoPreview.code === inputs.promoCode.trim() ? promoPreview.discount : 0;
  const discountCents = intent?.discount ?? (previewDiscount || orderDetails?.discount || 0);
  const feesCents = intent?.fees ?? orderDetails?.fees ?? 0;
  const totalCents = intent?.total ?? orderDetails?.total ?? 0;
  const bonusAppliedCents = intent?.bonus_paid_minor
    ?? (bonus.useBonus ? Math.min(bonus.appliedMinor, totalCents) : 0);
  const creditAvailableMinor = orderDetails?.credit_tender?.eligible
    ? Math.max(0, Number(orderDetails.credit_tender.available_minor) || 0) : 0;
  const creditAppliedCents = intent?.credit_paid_minor
    ?? (credit.useCredit ? Math.min(creditAvailableMinor, Math.max(0, totalCents - bonusAppliedCents)) : 0);
  const dueCents = intent
    ? (intent.charge_total ?? Math.max(0, totalCents - bonusAppliedCents - creditAppliedCents))
    : Math.max(0, totalCents - bonusAppliedCents - creditAppliedCents);
  const taxIsEstimate = intent ? intent.taxIsEstimate === true : orderDetails?.taxIsEstimate !== false;
  const taxSnapshot = intent?.tax_snapshot || orderDetails?.tax_snapshot || null;
  const taxBlockedCode = !intent ? (orderDetails?.taxBlockedCode || null) : null;
  const taxEstimateOnly = taxSnapshot?.collectible === false;
  const taxBlocked = Boolean(taxBlockedCode) || taxEstimateOnly;
  const taxBlockedNote = taxBlockedCode === 'checkout_digital_tax_counsel_gated'
    ? t('checkout.taxDigitalBlocked')
    : taxBlockedCode === 'checkout_tax_seller_status_unknown'
      ? t('checkout.taxSellerStatusUnknown')
      : t('checkout.taxBlockedNote');
  const shippingIsEstimate = intent
    ? intent.shippingIsEstimate === true
    : fulfillmentMethod === 'shipping' && orderDetails?.shippingIsEstimate !== false;
  const cashbackPreview = intent?.cashback_preview || orderDetails?.cashback_preview || null;
  const checkoutCurrency = resolveCheckoutCurrency({ intent, session: orderDetails });
  const money = (cents) => error&&!intent?'—':formatMoney(cents, checkoutCurrency, i18n.language)||'—';
  const legalLinks = legalLinksForSurface('checkout', { isHidden: isPageHiddenCached });
  const footerLinks = legalLinksForSurface('footer', { isHidden: isPageHiddenCached })
    .filter((link) => ['terms', 'creditTerms', 'privacy'].includes(link.key));
  const payWhy = taxBlocked && derived.prerequisites.complete
    ? (taxEstimateOnly ? t('checkout.taxCrossBorderNote') : taxBlockedNote)
    : error
    ? t('checkout.payWhyError')
    : items.length === 0 && !loading
      ? t('checkout.payWhyEmpty')
      : !derived.prerequisites.complete
        ? t(fulfillmentMethod === 'pickup' ? 'checkout.payWhyPickup' : 'checkout.payWhyAddress')
        : intent
          ? t('checkout.intentReady')
          : t('checkout.payWhyReady');
  const totalsFinal = Boolean(intent) || (taxCents != null && shippingCents != null && !taxIsEstimate && !shippingIsEstimate);
  const primaryLabel = intentLoading
    ? t('checkout.cardPayPreparing')
    : totalsFinal
      ? t('checkout.cardPayStart', { total: money(dueCents) })
      : t('checkout.cardPayStart', { total: t('checkout.subtotal') + ' ' + money(subtotalCents) });

  const onMobilePrimary = () => {
    if(taxBlocked && !cardConfirmed)return;
    if (intent) {
      if(cardPaying||(!cardConfirmed&&!cardReady))return;
      document.getElementById('ox-checkout-card-form')?.requestSubmit();
    } else {
      startCardPayment();
    }
  };

  // D-3165: Apply previews the exact server discount before Continue.
  // The quote reserves nothing; intent re-evaluates and must match.
  const applyPromo = async () => {
    setPromoError('');
    if (!derived.prerequisites.complete) {
      setPromoError(t(fulfillmentMethod === 'pickup' ? 'checkout.pickupWindowInvalid' : 'checkout.addressRequired'));
      return;
    }
    if(!promoGuard.current.tryAcquire())return;
    const snapshot=session.snapshotHash;
    setPromoBusy(true);
    try {
      const response = await api.post(`/carts/${cartId}/promo-quote`, {
        cartId, fulfillmentMethod,
        ...(fulfillmentMethod === 'shipping' ? shippingAddressPayload(inputs) : {}),
        ...pickupWindowPayload(inputs),
        discountCode: inputs.promoCode.trim(),
      });
      const quote = response.data?.data;
      if (!quote || !Number.isSafeInteger(quote.discount)) throw new Error(t('checkout.promoInvalid'));
      if(activeRef.current&&snapshotRef.current===snapshot)setPromoPreview({ code: inputs.promoCode.trim(), discount: quote.discount, snapshotHash: snapshot });
    } catch (err) {
      if(activeRef.current&&snapshotRef.current===snapshot){setPromoPreview(null);setPromoError(checkoutCurrencyError(err, t) || t('checkout.promoInvalid'));}
    } finally { promoGuard.current.release();setPromoBusy(false); }
  };

  // D-2581: a manual proof with a promo code records the discounted
  // total the server quotes for this exact snapshot and reserves the
  // code while the proof is pending. No quote, no record: an invalid
  // code stops here instead of recording unpriced terms.
  const openManualProof = async () => {
    setManualError('');
    if(!derived.canRecordManual||prepareGuard.current.isHeld||paymentRecordOpen||promoBusy)return;
    if (!derived.prerequisites.complete) {
      setManualError(t(fulfillmentMethod === 'pickup'
        ? 'checkout.pickupWindowInvalid' : 'checkout.addressRequired'));
      return;
    }
    if (!inputs.promoCode.trim()) {
      setManualQuote(null);
      setPaymentRecordOpen(true);
      return;
    }
    if(!manualGuard.current.tryAcquire())return;
    const snapshot=session.snapshotHash;
    setManualBusy(true);
    try {
      const response = await api.post(`/carts/${cartId}/promo-quote`, {
        cartId,
        fulfillmentMethod,
        ...(fulfillmentMethod === 'shipping' ? shippingAddressPayload(inputs) : {}),
        ...pickupWindowPayload(inputs),
        discountCode: inputs.promoCode.trim(),
      });
      const quote = response.data?.data;
      if (!quote || !Number.isSafeInteger(quote.discountedTotal)) {
        throw new Error(t('checkout.promoInvalid'));
      }
      if(activeRef.current&&snapshotRef.current===snapshot){setManualQuote({ ...quote, snapshotHash: snapshot });setPaymentRecordOpen(true);}
    } catch (err) {
      setManualError(checkoutCurrencyError(err, t) || (err.response?.data?.fields?.discountCode
        ? t('checkout.promoInvalid')
        : checkoutErrorMessage(err, t, t('checkout.promoInvalid'))));
    } finally {
      manualGuard.current.release();setManualBusy(false);
    }
  };

  const cancelManualRecord = async () => {
    if (!manualRecord?.id || manualBusy) return;
    setManualBusy(true);
    setManualError('');
    try {
      const response = await api.post(`/main-app/payment-requests/${manualRecord.id}/cancel`, {});
      const updated = response.data?.paymentRequest;
      if(response.data?.contract?.cancelled!==true||String(updated?.id)!==String(manualRecord.id))throw new Error(t('checkout.promoInvalid'));
      setManualRecord((current) => ({ ...current, ...updated }));
      setSession((current) => ({ ...current, paymentRecorded: false }));
    } catch (err) {
      setManualError(err.response?.data?.error?.message
        || err.response?.data?.message || err.message || t('checkout.promoInvalid'));
    } finally {
      setManualBusy(false);
    }
  };

  return (
    <>
      <PageMeta title={t('checkout.title')} description={t('checkout.pageDescription')} />
      <div className={`ox-checkout credit-customer-experience${keyboardOpen?' credit-keyboard-open':''}`} data-checkout-phase={derived.phase}>
        <div className="ox-checkout__wrap">
          <p className="ox-checkout__crumbs">
            <span className="is-done">✓ {t('checkout.crumbCart')}</span>
            <span aria-hidden="true">›</span>
            <span className="is-current" aria-current="page">{t('checkout.title')}</span>
            <span aria-hidden="true">›</span>
            <span>{t('checkout.crumbConfirmation')}</span>
          </p>
          <div className="ox-checkout__title-row">
            <div>
              <h1>{t('checkout.title')}</h1>
              <p className="ox-checkout__sub">{t('checkout.subtitleClear')}</p>
            </div>
            <button
              type="button"
              onClick={() => navigate(cartId ? `/cart/${cartId}` : '/products')}
              className="ox-checkout__ghost"
              data-track="ui.137ad6cada.2"
            >
              {t('common.back')}
            </button>
          </div>

          {error && (
            <div className="ox-checkout__banner" role="alert">
              <span aria-hidden="true">⚠</span>
              <div>
                <h2>{t('checkout.errorTitle')}</h2>
                <p>{t('checkout.errorBody')}</p>
                <p className="ox-checkout__muted">{error}</p>
                <div className="acts">
                  <button
                    type="button"
                    className="ox-checkout__ghost"
                    onClick={() => setReloadKey((key) => key + 1)}
                    data-track="ui.137ad6cada.1"
                  >
                    {t('checkout.retry')}
                  </button>
                  <a className="ox-checkout__ghost" href="mailto:support@oxsteed.com" data-track="ui.137ad6cada.11">
                    {t('checkout.contactSupport')}
                  </a>
                </div>
              </div>
            </div>
          )}

          {session.paymentRecorded && (
            <div className="ox-checkout__notice" role="status">
              {t('checkout.paymentSaved')}
              {manualRecord?.promoCode && manualRecord.promoStatus === 'reserved' && (
                <>
                  {' '}{t('checkout.promoManualHeld', {
                    code: manualRecord.promoCode,
                    amount: money(manualRecord.promoDiscountCents || 0),
                  })}
                  {' '}
                  <button
                    type="button"
                    className="ox-checkout__ghost"
                    disabled={manualBusy}
                    onClick={cancelManualRecord} data-track="ui.137ad6cada.14"
                  >
                    {t('checkout.promoManualCancel')}
                  </button>
                </>
              )}
            </div>
          )}
          {manualRecord?.promoCode && manualRecord.promoStatus === 'released' && (
            <div className="ox-checkout__notice" role="status">
              {t('checkout.promoManualReleased', { code: manualRecord.promoCode })}
            </div>
          )}
          {manualError && (
            <div className="ox-checkout__banner" role="alert">{manualError}</div>
          )}
          {cardPaid && (
            <div className="ox-checkout__notice" role="status">
              {t('checkout.cardPaySuccess', { order: cardPaid.orderId || cardPaid.order?.id || '' })}{' '}
              {(cardPaid.orderId || cardPaid.order?.id) && (
                <Link to={`/marketplace/orders/${cardPaid.orderId || cardPaid.order?.id}`}>
                  {t('checkout.viewOrder')}
                </Link>
              )}
            </div>
          )}
          {editedAfterIntent && !intent && !cardPaid && (
            <div className="ox-checkout__notice" role="status">{t('checkout.editInvalidates')}</div>
          )}

          {loading ? (
            <div className="ox-checkout__skeleton" aria-busy="true">
              <p role="status">{t('checkout.loadingCheckout')}</p>
              <div className="ox-checkout__sk" />
              <div className="ox-checkout__sk" />
              <div className="ox-checkout__sk" />
            </div>
          ) : (
            <div className="ox-checkout__grid">
              <div className="ox-checkout__col">
                <section className="ox-checkout__card" aria-labelledby="ox-checkout-fulfillment">
                  <h2 id="ox-checkout-fulfillment">
                    <span className="ox-checkout__step" aria-hidden="true">1</span>
                    {t('checkout.fulfillmentTitle')}
                  </h2>
                  <p className="ox-checkout__hint">{t('checkout.shippingTaxNote')}</p>
                  <fieldset className="ox-checkout__body ox-checkout__fieldset" disabled={cardPaying || cardConfirmed || intentLoading || manualBusy || paymentRecordOpen}>
                    <div className="ox-checkout__choices" role="radiogroup" aria-label={t('checkout.fulfillmentTitle')}
                      onKeyDown={(e) => {
                        if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
                        e.preventDefault();
                        edit({ fulfillmentMethod: fulfillmentMethod === 'shipping' ? 'pickup' : 'shipping' });
                      }}>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={fulfillmentMethod === 'shipping'}
                        onClick={() => edit({ fulfillmentMethod: 'shipping' })}
                        className="ox-checkout__choice"
                        data-track="ui.137ad6cada.9"
                      >
                        <span className="ox-checkout__choice-title">
                          {t('checkout.fulfillmentShipping')}
                          <span className="ox-checkout__radio" aria-hidden="true" />
                        </span>
                        <span className="ox-checkout__choice-desc">{t('checkout.shippingDesc')}</span>
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={fulfillmentMethod === 'pickup'}
                        disabled={Boolean(orderDetails) && !pickupAvailable}
                        aria-describedby={Boolean(orderDetails) && !pickupAvailable ? 'ox-checkout-pickup-unavailable' : undefined}
                        onClick={() => edit({ fulfillmentMethod: 'pickup' })}
                        className="ox-checkout__choice"
                        data-track="ui.137ad6cada.10"
                      >
                        <span className="ox-checkout__choice-title">
                          {t('checkout.fulfillmentPickup')}
                          <span className="ox-checkout__radio" aria-hidden="true" />
                        </span>
                        <span className="ox-checkout__choice-desc">{t('checkout.pickupDesc')}</span>
                      </button>
                    </div>
                    {Boolean(orderDetails) && !pickupAvailable && (
                      <p id="ox-checkout-pickup-unavailable" className="ox-checkout__error" role="status">{t('checkout.pickupUnavailable')}</p>
                    )}

                    {fulfillmentMethod === 'shipping' ? (
                      <div className="ox-checkout__panel">
                        <div className="ox-checkout__fields">
                          <label className="ox-checkout__field ox-checkout__field--full">
                            <span>{t('checkout.addressStreet')} *</span>
                            <AddressAutocomplete
                              value={address.street}
                              onChange={(street) => edit({ address: { ...address, street } })}
                              onSelect={(place) => edit({ address: {
                                ...address,
                                street: place.addressLine1 || address.street,
                                city: place.city || address.city,
                                state: place.state || address.state,
                                zip: place.zip || address.zip,
                                country: (place.country || address.country || '').slice(0, 2),
                              } })}
                              autoComplete="street-address"
                              required
                            />
                          </label>
                          <label className="ox-checkout__field">
                            <span>{t('checkout.addressUnit')} ({t('checkout.optional')})</span>
                            <input value={address.unit || ''} onChange={(e) => edit({ address: { ...address, unit: e.target.value } })} autoComplete="address-line2" />
                          </label>
                          <label className="ox-checkout__field">
                            <span>{t('checkout.addressCity')} *</span>
                            <input value={address.city} onChange={(e) => edit({ address: { ...address, city: e.target.value } })} autoComplete="address-level2" required />
                          </label>
                          <label className="ox-checkout__field">
                            <span>{t('checkout.addressState')} *</span>
                            <input value={address.state} onChange={(e) => edit({ address: { ...address, state: e.target.value.toUpperCase().slice(0, 2) } })} autoComplete="address-level1" maxLength={2} required />
                          </label>
                          <label className="ox-checkout__field">
                            <span>{t('checkout.addressZip')} *</span>
                            <input value={address.zip} onChange={(e) => edit({ address: { ...address, zip: e.target.value } })} autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{5}(-[0-9]{4})?" required />
                          </label>
                          <label className="ox-checkout__field">
                            <span>{t('checkout.addressCountry')} *</span>
                            <select value={address.country || 'US'} onChange={(e) => edit({ address: { ...address, country: e.target.value } })} autoComplete="country" required aria-describedby="ox-checkout-country-note">
                              <option value="US">{t('checkout.addressCountryUS')}</option>
                            </select>
                            <small id="ox-checkout-country-note" className="ox-checkout__muted">{t('checkout.shippingCountryNote')}</small>
                          </label>
                        </div>
                        <div className="ox-checkout__progress">
                          <span role="status">
                            {derived.prerequisites.complete
                              ? t('checkout.addressComplete')
                              : t('checkout.addressProgress', {
                                done: derived.prerequisites.completedFields,
                                total: derived.prerequisites.requiredFields,
                              })}
                          </span>
                          <span className="ox-checkout__bar" aria-hidden="true">
                            <i style={{ width: String((derived.prerequisites.completedFields / derived.prerequisites.requiredFields) * 100) + '%' }} />
                          </span>
                        </div>
                        {import.meta.env.VITE_MARKETPLACE_COURIER_ESTIMATE_ENABLED==='true' &&
                          import.meta.env.VITE_DELIVERY_SOURCE_BINDINGS_ENABLED==='true' &&
                          user?.id && derived.prerequisites.complete && !intent && !cardPaid &&
                          pickupAvailable && pickupLocations.length===1 && !orderDetails?.unavailableItems?.length &&
                          <MarketplaceCourierEstimate key={JSON.stringify([cartId,user.id,address,items.map(i=>[i.id,i.quantity,i.business_variant_id])])}
                            cartId={cartId} shippingAddress={shippingAddressPayload(inputs).shippingAddress}/>}
                      </div>
                    ) : (
                      <div className="ox-checkout__panel">
                        <p className="ox-checkout__muted">{t('checkout.pickupNote')}</p>
                        {pickupLocationList(false)}
                        <p className="ox-checkout__muted">{t('checkout.pickupInstructions')}</p>
                        <div className="ox-checkout__fields">
                          <label className="ox-checkout__field">
                            <span>{t('checkout.pickupWindowStart')}</span>
                            <input type="datetime-local" value={pickupWindow.start} aria-invalid={!derived.prerequisites.complete} aria-describedby={!derived.prerequisites.complete ? 'ox-checkout-pickup-error' : undefined} onChange={(e) => edit({ pickupWindow: { ...pickupWindow, start: e.target.value } })} />
                          </label>
                          <label className="ox-checkout__field">
                            <span>{t('checkout.pickupWindowEnd')}</span>
                            <input type="datetime-local" value={pickupWindow.end} aria-invalid={!derived.prerequisites.complete} aria-describedby={!derived.prerequisites.complete ? 'ox-checkout-pickup-error' : undefined} onChange={(e) => edit({ pickupWindow: { ...pickupWindow, end: e.target.value } })} />
                          </label>
                        </div>
                        {!derived.prerequisites.complete && (
                          <p id="ox-checkout-pickup-error" className="ox-checkout__error" role="alert">{t('checkout.pickupWindowInvalid')}</p>
                        )}
                        {cardPaid?.pickupCode && (
                          <p><strong>{t('checkout.pickupCode', { code: cardPaid.pickupCode })}</strong></p>
                        )}
                      </div>
                    )}
                    {fulfillmentError && <p className="ox-checkout__error" role="alert">{fulfillmentError}</p>}
                  </fieldset>
                </section>

                <section className="ox-checkout__card" aria-labelledby="ox-checkout-payment">
                  <h2 id="ox-checkout-payment">
                    <span className="ox-checkout__step" aria-hidden="true">2</span>
                    {t('checkout.cardPayTitle')}
                  </h2>
                  <p className="ox-checkout__hint">{t('checkout.cardPrivacy')}</p>
                  <div className="ox-checkout__body">
                    <div className="ox-checkout__pay-total">
                      <span className="k">{totalsFinal ? t('checkout.totalDueToday') : t('checkout.subtotal')}</span>
                      <span className="v">{money(totalsFinal ? dueCents : subtotalCents)}</span>
                    </div>
                    {!intent?.practiceSimulation && (
                      <>
                        <p className="ox-checkout__secure">
                          <span aria-hidden="true">🔒</span>
                          {t('checkout.secureStripe')}
                        </p>
                        <ul className="ox-checkout__brands" aria-label={t('checkout.acceptedMethods')}>
                          <li>VISA</li><li>MASTERCARD</li><li>AMEX</li><li>DISCOVER</li>
                        </ul>
                      </>
                    )}

                    <p className="ox-checkout__muted">{t('checkout.cardPayBodyClear')}</p>
                    {session.intentError && <p className="ox-checkout__error" role="alert">{session.intentError}</p>}
                    {shippingConflictOrder&&<button type="button" className="ox-checkout__ghost ox-checkout__mt-3" disabled={intentLoading||cardPaying} onClick={cancelPreviousShippingCheckout} data-track-private>{t('checkout.cardPayCancel')}</button>}

                    {!intent && !cardPaid && (
                      <button
                        type="button"
                        onClick={startCardPayment}
                        className="ox-checkout__pay-btn"
                        disabled={!derived.canPrepare || taxBlocked || manualBusy || paymentRecordOpen || promoBusy}
                        aria-describedby="ox-checkout-pay-why"
                        data-track="ui.137ad6cada.7"
                      >
                        {primaryLabel}
                      </button>
                    )}
                    {intent && (intent.practiceSimulation || session.stripePromise) && !cardPaid && (
                      <div>
                        <p className="ox-checkout__muted">
                          {t('checkout.cardPayIntentTotal', { total: money(dueCents) })}
                        </p>
                        {intent.practiceSimulation ? (
                          <PracticeSimulationButton
                            cartId={cartId}
                            intent={intent}
                            disabled={!derived.canPay}
                            onPaid={(data) => {
                              const paid = data?.data || data || {};
                              setSession((current) => ({
                                ...cancelCheckoutIntent({ ...current, cardConfirmed: false }),
                                cardPaid: paid,
                                phase: 'paid',
                              }));
                            }}
                          />
                        ) : (
                          <Elements stripe={session.stripePromise} options={{
                                                    clientSecret: intent.clientSecret,
                                                    locale: ['en', 'es', 'fr', 'ar'].includes(i18n.language?.slice(0, 2)) ? i18n.language.slice(0, 2) : 'auto',
                                                    appearance: {
                                                      theme: document.documentElement.dataset.theme === 'dark' ? 'night' : 'stripe',
                                                    },
                                                  }}>
                                                    <CardPaymentForm
                                                      cartId={cartId}
                                                      intent={intent}
                                                      disabled={!derived.canPay && !cardPaying && !cardConfirmed}
                                                      onCardReadyChange={setCardReady}
                                                      onPayingChange={(paying) => setSession((current) => ({ ...current, cardPaying: paying }))}
                                                      onCardConfirmed={() => setSession((current) => ({ ...current, cardConfirmed: true }))}
                                                      onPaid={(data) => {
                                                        const paid = data?.data || data || {};
                                                        setSession((current) => ({
                                                          ...cancelCheckoutIntent({ ...current, cardConfirmed: false }),
                                                          cardPaid: paid,
                                                          phase: 'paid',
                                                        }));
                                                      }}
                                                    />
                                                  </Elements>
                        )}
                        {!cardConfirmed && (
                          !intent.practiceSimulation && (
                          <button
                            type="button"
                            onClick={async () => {
                              const orderId = intent?.orderId;
                              setSession((current) => cancelCheckoutIntent(current));
                              if (orderId) {
                                try { await api.post(`/carts/${cartId}/payment-intent/cancel`, { orderId }); }
                                catch (_) { /* retire-all on next intent is the backstop */ }
                              }
                            }}
                            disabled={cardPaying}
                            className="ox-checkout__ghost ox-checkout__mt-3"
                            data-track="ui.137ad6cada.8"
                          >
                            {t('checkout.cardPayCancel')}
                          </button>
                          )
                        )}
                      </div>
                    )}
                    <p id="ox-checkout-pay-why" className={`ox-checkout__pay-why${derived.canPrepare || derived.canPay ? ' is-ok' : ''}`} role="status">
                      {cardPaid ? t('checkout.whatNextBodyClear') : payWhy}
                    </p>
                    <p className="ox-checkout__refund">{t('checkout.refundNote')}</p>
                    <p className="ox-checkout__legal">
                      {t('checkout.legalAgree')}{' '}
                      {legalLinks.map((link, index) => (
                        <span key={link.key}>
                          {index > 0 && ` ${t('checkout.legalAnd')} `}
                          <Link to={link.path}>{t(link.labelKey)}</Link>
                        </span>
                      ))}
                      .
                    </p>

                    {!cardPaid && (
                      <details className="ox-checkout__manual">
                        <summary>{t('checkout.manualSummary')}</summary>
                        <div className="warn">{t('checkout.manualWarning')}</div>
                        <p className="ox-checkout__muted">{t('checkout.manualNotGuaranteed')}</p>
                        <button
                          type="button"
                          className="ox-checkout__ghost"
                          disabled={manualBusy || promoBusy || paymentRecordOpen || !derived.canRecordManual || !derived.prerequisites.complete}
                          aria-describedby={!derived.canRecordManual || !derived.prerequisites.complete ? 'ox-checkout-manual-why' : undefined}
                          onClick={openManualProof}
                          data-track="ui.137ad6cada.3"
                        >
                          {t('checkout.recordPaymentProofClear')}
                        </button>
                        {(!derived.canRecordManual || !derived.prerequisites.complete) && (
                          <p id="ox-checkout-manual-why" className="ox-checkout__muted" role="status">{t(!derived.canRecordManual ? 'checkout.manualDisabled' : fulfillmentMethod === 'pickup' ? 'checkout.pickupWindowInvalid' : 'checkout.addressRequired')}</p>
                        )}
                      </details>
                    )}
                  </div>
                </section>
              </div>

              <aside className="ox-checkout__summary" aria-labelledby="ox-checkout-summary">
                <section className="ox-checkout__card">
                  <h2 id="ox-checkout-summary">{t('checkout.orderSummary')}</h2>
                  {items.length === 0 ? (
                    <div>
                      <h3>{t('checkout.emptyTitle')}</h3>
                      <p className="ox-checkout__muted">{t('checkout.emptyBody')}</p>
                      <button
                        type="button"
                        className="ox-checkout__ghost"
                        onClick={() => navigate('/products')}
                        data-track="ui.137ad6cada.4"
                      >
                        {t('checkout.returnToCart')}
                      </button>
                    </div>
                  ) : (
                    <>
                      {orderDetails?.unavailableItems?.length > 0 && (
                        <div className="ox-checkout__banner" role="alert">
                          <div>
                            <h3>{t('checkout.unavailableTitle')}</h3>
                            <ul>
                              {orderDetails.unavailableItems.map((item) => (
                                <li key={item.id}>{item.name}</li>
                              ))}
                            </ul>
                            <p>{t('checkout.unavailableBody')}</p>
                            <button type="button" className="ox-checkout__ghost"
                              onClick={() => navigate(cartId ? `/cart/${cartId}` : '/products')}
                              data-track="ui.137ad6cada.2">
                              {t('checkout.returnToCart')}
                            </button>
                          </div>
                        </div>
                      )}
                      <ul className="ox-checkout__items" aria-label={t('checkout.orderSummary')}>
                        {items.map((item, index) => (
                          <li key={item.id}>
                            <span className="ox-checkout__thumb" aria-hidden="true">{index + 1}</span>
                            <span>
                              <span className="ox-checkout__item-name">{item.name}</span>
                              <br />
                              <span className="ox-checkout__item-qty">
                                {t('checkout.quantity', { count: item.quantity })}
                              </span>
                              {item.notes && <><br /><span className="ox-checkout__item-qty">{item.notes}</span></>}
                            </span>
                            <span className="ox-checkout__item-price">{money(item.totalPrice)}</span>
                          </li>
                        ))}
                      </ul>
                      {fulfillmentMethod === 'pickup' && pickupLocationList(true)}
                      {!cardPaid && (
                        <div className="ox-checkout__promo">
                          <label className="ox-checkout__field" htmlFor="ox-checkout-promo">
                            <span>{t('checkout.promo')}</span>
                            <input
                              id="ox-checkout-promo"
                              value={inputs.promoCode}
                              onChange={(e) => edit({ promoCode: e.target.value.toUpperCase().slice(0, 50) })}
                              placeholder={t('checkout.promoPlaceholder')}
                              autoComplete="off"
                              autoCapitalize="characters"
                              spellCheck={false}
                              maxLength={50}
                              disabled={cardPaying || cardConfirmed || intentLoading || manualBusy || paymentRecordOpen}
                              aria-describedby="ox-checkout-promo-hint"
                            />
                          </label>
                          <button type="button" className="ox-checkout__ghost ox-checkout__promo-apply" onClick={applyPromo} disabled={!inputs.promoCode.trim() || promoBusy || cardPaying || cardConfirmed || intentLoading || manualBusy || paymentRecordOpen} data-track-private>
                            {t('checkout.promoApply')}
                          </button>
                          {promoError && <p className="ox-checkout__error" role="alert">{promoError}</p>}
                          <p id="ox-checkout-promo-hint" className="ox-checkout__promo-hint" role="status">
                            {discountCents > 0 && (intent || previewDiscount)
                              ? t('checkout.promoApplied', { amount: money(discountCents) })
                              : inputs.promoCode
                                ? t('checkout.promoPending')
                                : t('checkout.promoHint')}
                          </p>
                          {inputs.promoCode && (
                            <button
                              type="button"
                              className="ox-checkout__ghost ox-checkout__promo-remove"
                              onClick={() => edit({ promoCode: '' })}
                              disabled={cardPaying || cardConfirmed || intentLoading || manualBusy || paymentRecordOpen} data-track="ui.137ad6cada.13"
                            >
                              {t('checkout.promoRemove')}
                            </button>
                          )}
                        </div>
                      )}
                      <div className="ox-checkout__rows">
                        <div className="ox-checkout__row">
                          <span className="k">{t('checkout.subtotal')} ({t('checkout.itemsCount', { count: items.reduce((sum, item) => sum + Number(item.quantity || 0), 0) })})</span>
                          <span className="v">{money(subtotalCents)}</span>
                        </div>
                        <div className="ox-checkout__row">
                          <span className="k">
                            {fulfillmentMethod === 'pickup' ? t('checkout.fulfillmentPickup') : t('checkout.shipping')}
                            <small>{fulfillmentMethod === 'pickup'
                              ? t('checkout.pickupNote')
                              : shippingIsEstimate
                                ? t('checkout.shippingEstimateNote')
                                : t('checkout.shippingFinalNote')}</small>
                          </span>
                          <span className="v">{fulfillmentMethod === 'pickup' && !intent
                            ? t('checkout.pickupNoShipping')
                            : shippingCents == null
                              ? t('checkout.shippingEstimateNote')
                              : money(shippingCents)}</span>
                        </div>
                        <div className="ox-checkout__row">
                          <span className="k">
                            {taxSnapshot?.kind === 'haiti_tca_domestic'
                              ? t('checkout.taxHaitiTca')
                              : taxSnapshot?.kind === 'haiti_tca_cross_border_estimate'
                                ? t('checkout.taxCrossBorderEstimate')
                                : taxIsEstimate ? t('checkout.taxEstimate') : t('checkout.tax')}
                            <small>{taxBlockedCode
                              ? taxBlockedNote
                              : taxSnapshot?.kind === 'haiti_tca_domestic'
                                ? t('checkout.taxHaitiTcaNote')
                                : taxSnapshot?.kind === 'haiti_tca_cross_border_estimate'
                                  ? t('checkout.taxCrossBorderNote')
                                  : fulfillmentMethod === 'pickup' && !intent
                                    ? t('checkout.pickupTaxNote')
                                    : taxIsEstimate
                                      ? t('checkout.taxEstimateNote')
                                      : t('checkout.taxFinalNote')}</small>
                          </span>
                          <span className="v">{taxCents == null ? taxBlockedNote : money(taxCents)}</span>
                        </div>
                        <div className="ox-checkout__row">
                          <span className="k">{t('checkout.fees')}</span>
                          <span className="v">{feesCents > 0 ? money(feesCents) : t('checkout.feesNone', { amount: money(0) })}</span>
                        </div>
                        <div className="ox-checkout__row">
                          <span className="k">{t('checkout.promo')}</span>
                          <span className="v">{discountCents > 0
                            ? t('checkout.promoApplied', { amount: money(discountCents) })
                            : t('checkout.promoNone')}</span>
                        </div>
                        <div className="ox-checkout__row">
                          <span className="k">{t('bonusTender.summaryLine')}</span>
                          <span className="v">{bonusAppliedCents > 0 ? `-${money(bonusAppliedCents)}` : t('checkout.bonusNone')}</span>
                        </div>
                        <div className="ox-checkout__row">
                          <span className="k">{t('checkout.creditTenderTitle')}</span>
                          <span className="v">{creditAppliedCents > 0 ? `-${money(creditAppliedCents)}` : t('checkout.creditTenderNone')}</span>
                        </div>
                      </div>
                      <div className="ox-checkout__total">
                        <span className="k">{totalsFinal ? t('checkout.total') : t('checkout.subtotalBeforeTaxShipping')}</span>
                        <span className="v">{money(totalCents)}</span>
                      </div>
                      {bonusAppliedCents > 0 && (
                        <div className="ox-checkout__row ox-checkout__mt-2">
                          <span className="k">{t('bonusTender.dueLabel')}</span>
                          <span className="v">{money(dueCents)}</span>
                        </div>
                      )}
                      {!intent && !cardPaid && (
                        <fieldset className="ox-checkout__mt-4 ox-checkout__fieldset" disabled={intentLoading||manualBusy||paymentRecordOpen}>
                          <BonusTenderToggle
                            currency={checkoutCurrency}
                            totalMinor={totalCents}
                            onChange={onBonusChange}
                          />
                        </fieldset>
                      )}
                      <div className="ox-checkout__credit">
                        <h3>{t('checkout.creditTenderTitle')}</h3>
                        {creditAvailableMinor > 0 ? (
                          <>
                            <p>{t('checkout.creditTenderAvailable', { amount: money(creditAvailableMinor) })}</p>
                            {(orderDetails?.credit_tender?.seller_business_ids?.length || 0) > 1 && (
                              <p>{t('checkout.multiSellerCredit', {
                                count: orderDetails.credit_tender.seller_business_ids.length,
                              })}</p>
                            )}
                            <label>
                              <input type="checkbox" checked={credit.useCredit} disabled={cardPaying || cardConfirmed || intentLoading || manualBusy || paymentRecordOpen}
                                onChange={(e) => edit({ credit: { useCredit: e.target.checked } })} data-track-private />
                              {' '}{t('checkout.creditTenderUse')}
                            </label>
                          </>
                        ) : <p>{t('checkout.creditTenderUnavailable')}</p>}
                        <p>{bonusAppliedCents > 0
                          ? t('bonusTender.summaryLine')
                          : t('checkout.creditNone')}</p>
                        <p className={cashbackPreview?.bonus_minor > 0 ? 'earn' : undefined}>
                          {cashbackPreview?.bonus_minor > 0
                            ? t('paymentRail.cashbackRetailPreview', {
                              amount: formatMoney(
                                cashbackPreview.bonus_minor,
                                cashbackPreview.currency_code || checkoutCurrency,
                                i18n.language,
                              ),
                            })
                            : t('checkout.cashbackNone')}
                        </p>
                        <Link to="/legal/credit-terms">{t('footer.creditTerms')}</Link>
                      </div>
                    </>
                  )}
                </section>
              </aside>
            </div>
          )}
        </div>

        <footer className="ox-checkout__footer">
          <div className="ox-checkout__footer-in">
            <span>© {new Date().getFullYear()} {t('footer.copyrightSuffix')}</span>
            <nav aria-label={t('footer.legal')}>
              {footerLinks.map((link) => (
                <Link key={link.key} to={link.path}>{t(link.labelKey)}</Link>
              ))}
              <a href="mailto:support@oxsteed.com" data-track="ui.137ad6cada.12">support@oxsteed.com</a>
            </nav>
          </div>
        </footer>

        {!loading && !cardPaid && (
          <div className="ox-checkout__mobile-bar">
            <span className="mt">
              <small>{totalsFinal ? t('checkout.totalDueToday') : t('checkout.subtotalBeforeTaxShipping')}</small>
              <b>{money(totalsFinal ? dueCents : subtotalCents)}</b>
            </span>
            <button
              type="button"
              disabled={cardPaying || (cardConfirmed?false:derived.primaryDisabled || taxBlocked || manualBusy || paymentRecordOpen || promoBusy || (Boolean(intent)&&!cardReady))}
              onClick={onMobilePrimary}
              data-track="ui.137ad6cada.7"
            >
              {cardConfirmed ? t('checkout.cardPayConfirmRetryButton') : intent
                ? t('checkout.cardPayButton', { total: money(dueCents) })
                : primaryLabel}
            </button>
          </div>
        )}
      </div>

      <DirectPaymentRecordModal
        isOpen={paymentRecordOpen}
        title={t('checkout.recordPaymentTitle')}
        subtitle={t('checkout.recordPaymentSubtitle')}
        sourceType="other"
        sourceId={cartId}
        sourceLabel={orderDetails?.cartId ? `${t('checkout.cartCheckout')} · ${orderDetails.cartId}` : t('checkout.cartCheckout')}
        amountCents={manualQuote && manualQuote.snapshotHash === session.snapshotHash
          ? manualQuote.discountedTotal : totalCents}
        promoCode={inputs.promoCode.trim() || null}
        promoDiscountCents={manualQuote && manualQuote.snapshotHash === session.snapshotHash
          ? manualQuote.discount : null}
        checkoutCart
        formatRecordError={(err) => checkoutErrorMessage(err, t, t('payment.directRecordFailed'))}
        requireProof
        checkoutBody={{
          fulfillmentMethod,
          ...(fulfillmentMethod === 'shipping' ? shippingAddressPayload(inputs) : {}),
          ...pickupWindowPayload(inputs),
        }}
        currencyCode={checkoutCurrency}
        payerId={null}
        payeeId={null}
        businessId={null}
        onClose={() => setPaymentRecordOpen(false)}
        onSuccess={(data) => {
          setPaymentRecordOpen(false);
          setManualRecord(data?.paymentRequest || null);
          setSession((current) => ({ ...current, paymentRecorded: true }));
        }}
      />
    </>
  );
}
