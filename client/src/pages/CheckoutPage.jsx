import { useEffect, useRef, useState } from 'react';
import { useParams, useNavigate, Link, useSearchParams } from 'react-router-dom';
import { loadStripe } from '@stripe/stripe-js';
import { CardElement, Elements, useElements, useStripe } from '@stripe/react-stripe-js';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import PageMeta from '../components/PageMeta';
import { useAuth } from '../context/AuthContext';
import OrderErrorBoundary from '../components/OrderErrorBoundary';
import DirectPaymentRecordModal from '../components/DirectPaymentRecordModal';
import { createSubmitGuard } from '../utils/submitGuard';
import { formatMoney } from '../shared/money.js';
import { resolveCheckoutCurrency } from '../utils/checkoutCurrency';
import BonusTenderToggle from '../components/BonusTenderToggle.jsx';

function CardPaymentForm({ cartId, intent, onPaid, onPayingChange, onCardConfirmed }) {
  const { t } = useTranslation();
  const stripe = useStripe();
  const elements = useElements();
  const [paying, setPaying] = useState(false);
  const [cardError, setCardError] = useState('');
  // Synchronous guard: the Pay button disables on `paying`, but that
  // state update is async, so a rapid double-tap could submit twice
  // before the re-render. The ref closes that window. (The server
  // confirm is idempotent per order, so this guards UX/retry friction,
  // not a double charge.)
  const submitGuardRef = useRef(null);
  if (!submitGuardRef.current) submitGuardRef.current = createSubmitGuard();

  const pay = async (event) => {
    event.preventDefault();
    if (!stripe || !elements) return;
    if (!submitGuardRef.current.tryAcquire()) return;
    setPaying(true);
    onPayingChange?.(true);
    setCardError('');
    try {
      const card = elements.getElement(CardElement);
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
      onCardConfirmed?.();
      // Server re-verifies the PaymentIntent (amount, currency, ownership)
      // before marking the order paid; a client-side success alone never pays.
      const response = await api.post(`/carts/${cartId}/confirm`, {
        paymentIntentId: intent.paymentIntentId,
        orderId: intent.orderId,
      });
      onPaid(response.data);
    } catch (error) {
      setCardError(error?.response?.data?.message || error?.response?.data?.error || error?.message || t('checkout.cardPayConfirmFailed'));
    } finally {
      submitGuardRef.current.release();
      setPaying(false);
      onPayingChange?.(false);
    }
  };

  return (
    <form onSubmit={pay} className="space-y-4" data-track="ui.137ad6cada.5">
      <div className="border border-[var(--color-border)] rounded-xl px-4 py-3 bg-[var(--color-surface)]">
        <CardElement options={{ hidePostalCode: false }} />
      </div>
      {cardError && <p className="text-[var(--color-error)] text-sm" role="alert">{cardError}</p>}
      <button type="submit" className="bg-primary text-white px-5 py-3 rounded-xl font-semibold hover:bg-primary-dark disabled:opacity-50" disabled={!stripe || paying} data-track="ui.137ad6cada.6">
        {paying ? t('checkout.cardPayProcessing') : t('checkout.cardPayButton', { total: formatMoney(intent.charge_total ?? intent.total, resolveCheckoutCurrency({ intent })) })}
      </button>
    </form>
  );
}

export default function CheckoutPage() {
  return (
    <OrderErrorBoundary componentNameKey="orderErrorBoundary.componentNames.checkout">
      <CheckoutPageContent />
    </OrderErrorBoundary>
  );
}

function CheckoutPageContent() {
  const { t, i18n } = useTranslation();
  const [searchParams] = useSearchParams();
  const { cartId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [orderDetails, setOrderDetails] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [paymentRecordOpen, setPaymentRecordOpen] = useState(false);
  const [paymentRecorded, setPaymentRecorded] = useState(false);
  const [intent, setIntent] = useState(null);
  const [intentLoading, setIntentLoading] = useState(false);
  const [intentError, setIntentError] = useState('');
  const [cardPaid, setCardPaid] = useState(null);
  const [cardPaying, setCardPaying] = useState(false);
  const [cardConfirmed, setCardConfirmed] = useState(false);
  const [stripePromise, setStripePromise] = useState(null);
  // MK-04: explicit fulfillment choice. Shipping collects the real
  // address tax and shipping are computed from; pickup collects an
  // optional window and charges no shipping.
  const [fulfillmentMethod, setFulfillmentMethod] = useState('shipping');
  const [address, setAddress] = useState({ street: '', city: '', state: '', zip: '', country: '' });
  const [pickupWindow, setPickupWindow] = useState({ start: '', end: '' });
  const [fulfillmentError, setFulfillmentError] = useState('');
  const [bonus, setBonus] = useState({ useBonus: true, appliedMinor: 0 });

  const startCardPayment = async () => {
    if (fulfillmentMethod === 'shipping'
      && (!address.street.trim() || !address.city.trim() || !address.zip.trim()
        || address.country.trim().length !== 2
        || (address.country.trim().toUpperCase() === 'US' && !address.state.trim()))) {
      setFulfillmentError(t('checkout.addressRequired'));
      return;
    }
    if (fulfillmentMethod === 'pickup'
      && ((pickupWindow.start && !pickupWindow.end)
        || (!pickupWindow.start && pickupWindow.end)
        || (pickupWindow.start && pickupWindow.end
          && new Date(pickupWindow.end) <= new Date(pickupWindow.start)))) {
      setFulfillmentError(t('checkout.pickupWindowInvalid'));
      return;
    }
    setFulfillmentError('');
    setIntentLoading(true);
    setIntentError('');
    try {
      const referralLinkCode = searchParams.get('aff') || undefined;
      const response = await api.post(`/carts/${cartId}/payment-intent`, {
        cartId,
        fulfillmentMethod,
        ...(fulfillmentMethod === 'shipping'
          ? { shippingAddress: { ...address, country: address.country.trim().toUpperCase() } }
          : {}),
        ...(fulfillmentMethod === 'pickup' && pickupWindow.start
          ? {
              pickupWindowStart: new Date(pickupWindow.start).toISOString(),
              pickupWindowEnd: new Date(pickupWindow.end).toISOString(),
            }
          : {}),
        ...(referralLinkCode ? { referralLinkCode } : {}),
        ...(user?.email ? { email: user.email } : {}),
        useBonus: bonus.useBonus,
        bonusAmountMinor: bonus.useBonus && bonus.appliedMinor > 0 ? bonus.appliedMinor : undefined,
      });
      const created = response.data?.data;
      if (created?.paidByBonus && created?.orderId) {
        setIntent(created);
        setCardPaid({ orderId: created.orderId, status: 'paid', paidByBonus: true });
        return;
      }
      if (!created?.clientSecret || !created?.orderId || !created?.paymentIntentId) {
        throw new Error(t('checkout.cardPayIntentFailed'));
      }
      // The intent total is authoritative: shipping, discount, and dynamic
      // pricing can move it away from the session total shown above.
      setIntent(created);
      setCardConfirmed(false);
      const publishableKey = created.publishableKey || import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY;
      if (!publishableKey) {
        setIntentError(t('checkout.cardPayUnavailable'));
        setIntent(null);
        return;
      }
      setStripePromise(loadStripe(publishableKey));
    } catch (err) {
      // Server gates stay authoritative: email-unverified, terms, and
      // checkout restrictions all surface here as 403s and block the card form.
      setIntentError(err.response?.data?.message || err.response?.data?.error || err.message || t('checkout.cardPayIntentFailed'));
    } finally {
      setIntentLoading(false);
    }
  };

  useEffect(() => {
    async function loadSession() {
      try {
        setLoading(true);
        const response = await api.get(`/carts/${cartId}/session`);
        const session = response.data?.data;
        if (!session || !Array.isArray(session.items)) {
          throw new Error(t('checkout.sessionMissing'));
        }
        setOrderDetails(session);
      } catch (err) {
        setError(err.response?.data?.error || err.message || t('checkout.loadFailed'));
      } finally {
        setLoading(false);
      }
    }

    if (cartId) {
      loadSession();
    }
  }, [cartId]);

  if (loading) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto" />
          <p>{t('common.loading')}</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center px-4">
        <div className="max-w-md w-full bg-[var(--color-error-bg)] border border-[var(--color-error)] rounded-2xl p-6">
          <h1 className="text-lg font-semibold text-[var(--color-error)] mb-2">{t('common.error')}</h1>
          <p className="text-[var(--color-text)] mb-4">{error}</p>
          <button
            onClick={() => navigate(cartId ? `/cart/${cartId}` : '/products')}
            className="w-full bg-primary text-white py-2.5 rounded-xl hover:bg-primary-dark" data-track="ui.137ad6cada.1"
          >
            {t('common.backToCart')}
          </button>
        </div>
      </div>
    );
  }

  const items = orderDetails?.items || [];
  const subtotalCents = intent?.subtotal ?? orderDetails?.subtotal ?? 0;
  const taxCents = intent?.tax ?? orderDetails?.tax ?? 0;
  const shippingCents = intent?.shipping ?? orderDetails?.shipping ?? 0;
  const discountCents = intent?.discount ?? 0;
  const totalCents = intent?.total ?? orderDetails?.total ?? 0;
  // The intent total is authoritative, so its currency wins when an
  // intent exists; otherwise the session currency, else USD (M19).
  const checkoutCurrency = resolveCheckoutCurrency({ intent, session: orderDetails });

  return (
    <>
      <PageMeta title={t('checkout.title')} description={t('checkout.pageDescription')} />
      <div className="min-h-[70vh] bg-[var(--color-bg)] py-12 px-4 sm:px-6 lg:px-8">
        <div className="max-w-2xl mx-auto space-y-6">
          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-3xl font-bold">{t('checkout.title')}</h1>
                <p className="text-sm text-[var(--color-text-muted)] mt-2">
                  {t('checkout.subtitleClear')}
                </p>
              </div>
              <button
                onClick={() => navigate(cartId ? `/cart/${cartId}` : '/products')}
                className="shrink-0 bg-[var(--color-surface-2)] text-[var(--color-text)] px-4 py-2 rounded-xl hover:bg-[var(--color-surface-3)]" data-track="ui.137ad6cada.2"
              >
                {t('common.back')}
              </button>
            </div>

            {paymentRecorded && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900">
                {t('checkout.paymentSaved')}
              </div>
            )}

            {cardPaid && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900" role="status">
                {t('checkout.cardPaySuccess', { order: cardPaid.orderId || cardPaid.order?.id || '' })}
              </div>
            )}
          </div>

          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow p-6 space-y-4">
            <h2 className="text-lg font-semibold">{t('checkout.orderSummary')}</h2>
            {items.length === 0 ? (
              <p className="text-[var(--color-text-muted)]">{t('checkout.emptyCart')}</p>
            ) : (
                <div className="space-y-3">
                  {items.map(item => (
                    <div key={item.id} className="flex items-center justify-between gap-4 border-b border-[var(--color-border)] pb-3">
                    <div>
                      <div className="font-medium text-[var(--color-text)]">{item.name} × {item.quantity}</div>
                      {item.notes && <div className="text-sm text-[var(--color-text-muted)]">{item.notes}</div>}
                    </div>
                    <div className="font-semibold text-[var(--color-text)]">{formatMoney(item.totalPrice, checkoutCurrency, i18n.language)}</div>
                  </div>
                ))}
                <div className="pt-3 space-y-2">
                  <div className="flex justify-between text-[var(--color-text-muted)]">
                    <span>{t('checkout.subtotal')}</span>
                    <span>{formatMoney(subtotalCents, checkoutCurrency, i18n.language)}</span>
                  </div>
                  <div className="flex justify-between text-[var(--color-text-muted)]">
                    <span>{t('checkout.tax')}{!intent && orderDetails?.taxIsEstimate ? ` (${t('checkout.taxEstimate')})` : ''}</span>
                    <span>{formatMoney(taxCents, checkoutCurrency, i18n.language)}</span>
                  </div>
                  <div className="flex justify-between text-[var(--color-text-muted)]">
                    <span>{t('checkout.shipping')}</span>
                    <span>{fulfillmentMethod === 'pickup' && !intent
                      ? t('checkout.pickupNoShipping')
                      : formatMoney(shippingCents, checkoutCurrency, i18n.language)}</span>
                  </div>
                  {discountCents > 0 && (
                    <div className="flex justify-between text-[var(--color-text-muted)]">
                      <span>{t('checkout.discount')}</span>
                      <span>-{formatMoney(discountCents, checkoutCurrency, i18n.language)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-lg font-bold pt-2 border-t border-[var(--color-border)]">
                    <span>{t('checkout.total')}</span>
                    <span>{formatMoney(totalCents, checkoutCurrency, i18n.language)}</span>
                  </div>
                  {(intent?.bonus_paid_minor > 0) && (
                    <>
                      <div className="flex justify-between text-[var(--color-text-muted)]">
                        <span>{t('bonusTender.summaryLine')}</span>
                        <span>-{formatMoney(intent.bonus_paid_minor, checkoutCurrency, i18n.language)}</span>
                      </div>
                      <div className="flex justify-between font-semibold">
                        <span>{t('bonusTender.dueLabel')}</span>
                        <span>{formatMoney(intent.charge_total ?? Math.max(0, totalCents - intent.bonus_paid_minor), checkoutCurrency, i18n.language)}</span>
                      </div>
                    </>
                  )}
                  {!intent && !cardPaid && (
                    <BonusTenderToggle
                      currency={checkoutCurrency}
                      totalMinor={totalCents}
                      onChange={setBonus}
                    />
                  )}
                  {(intent?.cashback_preview?.bonus_minor > 0 || orderDetails?.cashback_preview?.bonus_minor > 0) && (
                    <div className="text-sm text-green-700 dark:text-green-300">
                      {t('paymentRail.cashbackRetailPreview', {
                        amount: formatMoney(
                          (intent?.cashback_preview || orderDetails.cashback_preview).bonus_minor,
                          (intent?.cashback_preview || orderDetails.cashback_preview).currency_code || checkoutCurrency,
                          i18n.language,
                        ),
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow p-6 space-y-4">
            <h2 className="text-lg font-semibold">{t('checkout.fulfillmentTitle')}</h2>
            <div className="flex gap-3" role="radiogroup" aria-label={t('checkout.fulfillmentTitle')}>
              <button
                type="button"
                role="radio"
                aria-checked={fulfillmentMethod === 'shipping'}
                onClick={() => { setFulfillmentMethod('shipping'); setIntent(null); }}
                className={`flex-1 px-4 py-3 rounded-xl border font-semibold ${fulfillmentMethod === 'shipping' ? 'border-orange-500 text-orange-500' : 'border-[var(--color-border)] text-[var(--color-text-muted)]'}`} data-track="ui.137ad6cada.9"
              >
                {t('checkout.fulfillmentShipping')}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={fulfillmentMethod === 'pickup'}
                onClick={() => { setFulfillmentMethod('pickup'); setIntent(null); }}
                className={`flex-1 px-4 py-3 rounded-xl border font-semibold ${fulfillmentMethod === 'pickup' ? 'border-orange-500 text-orange-500' : 'border-[var(--color-border)] text-[var(--color-text-muted)]'}`} data-track="ui.137ad6cada.10"
              >
                {t('checkout.fulfillmentPickup')}
              </button>
            </div>
            {fulfillmentMethod === 'shipping' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="sm:col-span-2 text-sm">
                  <span className="block mb-1 text-[var(--color-text-muted)]">{t('checkout.addressStreet')}</span>
                  <input value={address.street} onChange={(e) => setAddress({ ...address, street: e.target.value })} autoComplete="street-address" className="w-full border border-[var(--color-border)] rounded-xl px-3 py-2 bg-[var(--color-surface)]" />
                </label>
                <label className="text-sm">
                  <span className="block mb-1 text-[var(--color-text-muted)]">{t('checkout.addressCity')}</span>
                  <input value={address.city} onChange={(e) => setAddress({ ...address, city: e.target.value })} autoComplete="address-level2" className="w-full border border-[var(--color-border)] rounded-xl px-3 py-2 bg-[var(--color-surface)]" />
                </label>
                <label className="text-sm">
                  <span className="block mb-1 text-[var(--color-text-muted)]">{t('checkout.addressState')}</span>
                  <input value={address.state} onChange={(e) => setAddress({ ...address, state: e.target.value })} autoComplete="address-level1" className="w-full border border-[var(--color-border)] rounded-xl px-3 py-2 bg-[var(--color-surface)]" />
                </label>
                <label className="text-sm">
                  <span className="block mb-1 text-[var(--color-text-muted)]">{t('checkout.addressZip')}</span>
                  <input value={address.zip} onChange={(e) => setAddress({ ...address, zip: e.target.value })} autoComplete="postal-code" className="w-full border border-[var(--color-border)] rounded-xl px-3 py-2 bg-[var(--color-surface)]" />
                </label>
                <label className="text-sm">
                  <span className="block mb-1 text-[var(--color-text-muted)]">{t('checkout.addressCountry')}</span>
                  <input value={address.country} onChange={(e) => setAddress({ ...address, country: e.target.value.toUpperCase().slice(0, 2) })} autoComplete="country" maxLength={2} placeholder={t('checkout.addressCountryPlaceholder')} className="w-full border border-[var(--color-border)] rounded-xl px-3 py-2 bg-[var(--color-surface)]" />
                </label>
                <p className="sm:col-span-2 text-sm text-[var(--color-text-muted)]">{t('checkout.shippingTaxNote')}</p>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm text-[var(--color-text-muted)]">{t('checkout.pickupNote')}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="text-sm">
                    <span className="block mb-1 text-[var(--color-text-muted)]">{t('checkout.pickupWindowStart')}</span>
                    <input type="datetime-local" value={pickupWindow.start} onChange={(e) => setPickupWindow({ ...pickupWindow, start: e.target.value })} className="w-full border border-[var(--color-border)] rounded-xl px-3 py-2 bg-[var(--color-surface)]" />
                  </label>
                  <label className="text-sm">
                    <span className="block mb-1 text-[var(--color-text-muted)]">{t('checkout.pickupWindowEnd')}</span>
                    <input type="datetime-local" value={pickupWindow.end} onChange={(e) => setPickupWindow({ ...pickupWindow, end: e.target.value })} className="w-full border border-[var(--color-border)] rounded-xl px-3 py-2 bg-[var(--color-surface)]" />
                  </label>
                </div>
                {intent?.pickupCode && (
                  <p className="text-sm font-semibold">{t('checkout.pickupCode', { code: intent.pickupCode })}</p>
                )}
              </div>
            )}
            {fulfillmentError && <p className="text-[var(--color-error)] text-sm" role="alert">{fulfillmentError}</p>}
          </div>

          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow p-6 space-y-4">
            <h2 className="text-lg font-semibold">{t('checkout.cardPayTitle')}</h2>
            <p className="text-[var(--color-text-muted)] leading-relaxed">
              {t('checkout.cardPayBodyClear')}
            </p>
            {intentError && <p className="text-[var(--color-error)] text-sm" role="alert">{intentError}</p>}
            {!intent && !cardPaid && (
              <button
                onClick={startCardPayment}
                className="bg-primary text-white px-5 py-3 rounded-xl font-semibold hover:bg-primary-dark disabled:opacity-50"
                disabled={intentLoading || items.length === 0} data-track="ui.137ad6cada.7"
              >
                {intentLoading ? t('checkout.cardPayPreparing') : t('checkout.cardPayStart')}
              </button>
            )}
            {intent && stripePromise && !cardPaid && (
              <div className="space-y-3">
                <p className="text-sm text-[var(--color-text-muted)]">
                  {t('checkout.cardPayIntentTotal', { total: formatMoney(intent.charge_total ?? intent.total, checkoutCurrency, i18n.language) })}
                </p>
                <Elements stripe={stripePromise}>
                  <CardPaymentForm
                    cartId={cartId}
                    intent={intent}
                    onPayingChange={setCardPaying}
                    onCardConfirmed={() => setCardConfirmed(true)}
                    onPaid={(data) => {
                      setCardPaid(data?.data || data || {});
                      setIntent(null);
                    }}
                  />
                </Elements>
                {!cardConfirmed && (
                  <button
                    onClick={() => setIntent(null)}
                    disabled={cardPaying}
                    className="text-sm text-[var(--color-text-muted)] underline disabled:opacity-50" data-track="ui.137ad6cada.8"
                  >
                    {t('checkout.cardPayCancel')}
                  </button>
                )}
              </div>
            )}
            {!intent && !intentError && (
              <p className="text-sm text-[var(--color-text-muted)]">
                {t('checkout.cardPayFallbackNote')}
              </p>
            )}
          </div>

          <div className="bg-[var(--color-surface)] border border-[var(--color-border)] rounded-2xl shadow p-6 space-y-4">
            <h2 className="text-lg font-semibold">{t('checkout.whatNextTitleClear')}</h2>
            {/* UI gaps item 7: once the card is paid, stop offering a
                second payment-proof record for the same cart. The server
                does not reject a duplicate record for one cart, so this
                UI guard is the protection; card processing itself is
                untouched. The paid note now links to the buyer marketplace
                order detail page (/marketplace/orders/:id), not to /orders,
                which is food-order history. */}
            {cardPaid ? (
              <p className="text-[var(--color-text-muted)] leading-relaxed">
                {t('checkout.cardPaidNext', { order: cardPaid.orderId || cardPaid.order?.id || '' })}{' '}
                {(cardPaid.orderId || cardPaid.order?.id) && (
                  <Link to={`/marketplace/orders/${cardPaid.orderId || cardPaid.order?.id}`} className="font-semibold text-orange-500 underline">
                    {t('checkout.viewOrder')}
                  </Link>
                )}
              </p>
            ) : (
              <p className="text-[var(--color-text-muted)] leading-relaxed">
                {t('checkout.whatNextBodyClear')}
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-3">
              {!cardPaid && (
                <button
                  onClick={() => setPaymentRecordOpen(true)}
                  className="bg-primary text-white px-5 py-3 rounded-xl font-semibold hover:bg-primary-dark" data-track="ui.137ad6cada.3"
                >
                  {t('checkout.recordPaymentProofClear')}
                </button>
              )}
              <button
                onClick={() => navigate(cartId ? `/cart/${cartId}` : '/products')}
                className="bg-[var(--color-surface-2)] text-[var(--color-text)] px-5 py-3 rounded-xl font-semibold hover:bg-[var(--color-surface-3)]" data-track="ui.137ad6cada.4"
              >
                {t('checkout.returnToCart')}
              </button>
            </div>
          </div>
        </div>
      </div>

      <DirectPaymentRecordModal
        isOpen={paymentRecordOpen}
        title={t('checkout.recordPaymentTitle')}
        subtitle={t('checkout.recordPaymentSubtitle')}
        sourceType="other"
        sourceId={cartId}
        sourceLabel={orderDetails?.cartId ? `${t('checkout.cartCheckout')} · ${orderDetails.cartId}` : t('checkout.cartCheckout')}
        amountCents={totalCents}
        currencyCode={checkoutCurrency}
        payerId={null}
        payeeId={null}
        businessId={null}
        onClose={() => setPaymentRecordOpen(false)}
        onSuccess={() => {
          setPaymentRecordOpen(false);
          setPaymentRecorded(true);
        }}
      />
    </>
  );
}
