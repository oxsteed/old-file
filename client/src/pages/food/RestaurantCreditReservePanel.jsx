import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { loadStripe } from '@stripe/stripe-js';
import { CardElement, Elements, useElements, useStripe } from '@stripe/react-stripe-js';
import {
  confirmCreditReservePurchase,
  createCreditReservePurchase,
  formatFoodMoney,
  getCreditReserveBalance,
  listCreditReserveLedger,
} from '../../api/food';
import { apiErrorMessage } from './foodShared';
import { formatCreditDateTime } from '../../lib/creditDateTime';
import { parseCreditMajorAmount } from '../../lib/creditCurrency';
import { useTranslation } from 'react-i18next';
import { createStableIdempotencyKeyStore } from '../../lib/idempotency';
import {reservePricingText} from './restaurantReservePricingText';

// Phase 4: restaurant credit pre-purchase reserve ("gift card inventory"
// model). The restaurant buys OxSteed Credit up front; customer credit
// issuance is then capped at the reserve balance. 2.5% platform fee is taken
// at purchase time; the reserve is credited with the net amount.

const LEDGER_PAGE_SIZE = 20;

const stripePromise = (() => {
  try {
    const key = import.meta.env?.VITE_STRIPE_PUBLISHABLE_KEY;
    return key ? loadStripe(key) : null;
  } catch {
    return null;
  }
})();

function parseAmountCents(value, currency) {
  return parseCreditMajorAmount(value, currency) || 0;
}

function feeCentsFor(amountCents,rate) {
  return Number((BigInt(amountCents)*BigInt(rate)+5000n)/10000n);
}

function referenceLabel(entry, t) {
  switch (entry.referenceType) {
    case 'purchase':
      return t('food.creditCenter.reserve.refPurchase');
    case 'issuance':
      return t('food.creditCenter.reserve.refIssuance');
    case 'refund_reversal':
      return t('food.creditCenter.reserve.refRefundReversal');
    case 'admin_adjustment':
      return t('food.creditCenter.reserve.refAdminAdjustment');
    default:
      return entry.referenceType || t('food.creditCenter.reserve.refMovement');
  }
}

const modalBackdropStyle = {
  position: 'fixed',
  inset: 0,
  zIndex: 10000,
  display: 'grid',
  placeItems: 'center',
  padding: 18,
  background: 'rgba(7,20,35,.68)',
};

const modalStyle = {
  width: 'min(480px, 100%)',
  maxHeight: '90vh',
  overflowY: 'auto',
  background: '#fff',
  borderRadius: 16,
  padding: '1.25rem 1.25rem 1.5rem',
  boxShadow: '0 24px 60px rgba(0,0,0,.35)',
};

function ReserveCardForm({ clientSecret, amountCents, currency, onConfirmed }) {
  const { t } = useTranslation();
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
      const { error, paymentIntent } = await stripe.confirmCardPayment(clientSecret, {
        payment_method: { card: elements.getElement(CardElement) },
      });
      if (error) {
        setCardError(t('food.creditCenter.reserve.cardFailed'));
        return;
      }
      if (paymentIntent && ['succeeded', 'processing', 'requires_capture'].includes(paymentIntent.status)) {
        onConfirmed();
      } else {
        setCardError(t('food.creditCenter.reserve.cardFailed'));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} data-track-private>
      <p className="fd-card-meta" style={{ marginBottom: '0.75rem' }}>
        {t('food.creditCenter.reserve.cardIntro', { amount: formatFoodMoney(amountCents, currency) })}
      </p>
      <label style={{ display: 'block', marginBottom: '0.75rem' }}>
        <span className="fd-card-meta">{t('food.creditCenter.reserve.cardDetails')}</span>
        <div style={{ border: '1px solid #d7dce3', borderRadius: 8, padding: '0.85rem 1rem', background: '#fff', marginTop: 4 }}>
          <CardElement options={{ style: { base: { fontSize: '16px', color: '#10253f' } } }} />
        </div>
      </label>
      {cardError && <p role="alert" style={{ color: '#b42318', fontSize: '0.9rem' }}>{cardError}</p>}
      <button type="submit" className="fd-btn" disabled={submitting || !stripe} style={{ width: '100%' }} data-track-private>
        {submitting ? t('food.creditCenter.reserve.processing') : t('food.creditCenter.reserve.pay', { amount: formatFoodMoney(amountCents, currency) })}
      </button>
    </form>
  );
}

function ReservePurchaseModal({ restaurantId, currency, pricing, onClose, onPurchased }) {
  const { t,i18n } = useTranslation();
  const text=reservePricingText(i18n.language);
  const [step, setStep] = useState('amount');
  const [amount, setAmount] = useState('');
  const [amountError, setAmountError] = useState('');
  const [intent, setIntent] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const idempotencyKeysRef = useRef(createStableIdempotencyKeyStore());

  const close = () => {
    if (submitting) return;
    onClose();
  };

  const beginIntent = async (event) => {
    event.preventDefault();
    const cents = parseAmountCents(amount, currency);
    if (!cents || cents < pricing.minPurchaseMinor || cents > pricing.maxPurchaseMinor) {
      setAmountError(
        t('food.creditCenter.reserve.amountRange', { min: formatFoodMoney(pricing.minPurchaseMinor, currency), max: formatFoodMoney(pricing.maxPurchaseMinor, currency) })
      );
      return;
    }
    setAmountError('');
    setSubmitting(true);
    try {
      const expectedPricing={pricingPolicyVersion:pricing.version,feeCents:feeCentsFor(cents,pricing.feeBps),issuableCents:cents-feeCentsFor(cents,pricing.feeBps)};
      const idempotencyKey = idempotencyKeysRef.current.get('credit-reserve-purchase', { restaurantId, amountCents: cents,expectedPricing });
      const result = await createCreditReservePurchase(restaurantId, { amountCents: cents,expectedPricing }, idempotencyKey);
      if(result?.feeCents!==expectedPricing.feeCents||result?.issuableCents!==expectedPricing.issuableCents)throw new Error('reserve-pricing-mismatch');
      const purchaseId = result?.purchase?.id;
      if (!purchaseId) throw new Error('purchase-intent-missing');
      setIntent({
        purchaseId,
        clientSecret: result?.clientSecret || null,
        feeCents: Number(result?.feeCents || 0),
        issuableCents: Number(result?.issuableCents || 0),
        amountCents: Number(result?.purchase?.amountCents || cents),
        alreadySucceeded: result?.purchase?.status === 'succeeded' || (!result?.clientSecret && result?.replayed),
      });
      if (result?.purchase?.status === 'succeeded' || (!result?.clientSecret && result?.replayed)) {
        // Replayed an already-paid purchase: nothing to charge, refresh.
        await onPurchased();
        setStep('done');
      } else {
        setStep('card');
      }
    } catch (error) {
      toast.error(apiErrorMessage(error, t('food.creditCenter.reserve.startError')));
      if(error?.response?.data?.code==='credit_reserve_terms_changed'){await onPurchased();onClose();}
    } finally {
      setSubmitting(false);
    }
  };

  const confirmPurchase = async () => {
    setStep('processing');
    setConfirmError('');
    try {
      const result = await confirmCreditReservePurchase(restaurantId, intent.purchaseId);
      if (result?.reserve) {
        await onPurchased();
        setStep('done');
        toast.success(t('food.creditCenter.reserve.fundedToast'));
      } else {
        throw new Error('confirm-missing');
      }
    } catch (error) {
      setConfirmError(apiErrorMessage(error, t('food.creditCenter.reserve.confirmPending')));
      setStep('card');
    }
  };

  const cents = parseAmountCents(amount, currency);
  const feePreview = cents > 0 ? feeCentsFor(cents,pricing.feeBps) : 0;

  return (
    <div style={modalBackdropStyle} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
      <section style={modalStyle} role="dialog" aria-modal="true" aria-label={t('food.creditCenter.reserve.buy')}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
          <strong style={{ fontSize: '1.05rem' }}>{t('food.creditCenter.reserve.buy')}</strong>
          <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={close} data-track-private>{t('food.common.close')}</button>
        </div>

        {step === 'amount' && (
          <form onSubmit={beginIntent} data-track-private>
            <p className="fd-card-meta" style={{ marginBottom: '0.75rem' }}>
              {text.intro}
            </p>
            <label style={{ display: 'block', marginBottom: '0.75rem' }}>
              <span className="fd-card-meta">{t('food.creditCenter.reserve.amount', { currency })}</span>
              <input
                autoFocus
                inputMode="decimal"
                value={amount}
                onChange={(event) => { setAmount(event.target.value); setAmountError(''); }}
                placeholder="0.00"
                style={{ display: 'block', width: '100%', marginTop: 4, padding: '0.6rem 0.75rem', border: '1px solid #d7dce3', borderRadius: 8, fontSize: '1rem' }}
                aria-invalid={amountError ? 'true' : undefined}
              />
            </label>
            {amountError && <p role="alert" style={{ color: '#b42318', fontSize: '0.9rem' }}>{amountError}</p>}
            {cents > 0 && !amountError && (
              <p className="fd-card-meta" style={{ marginBottom: '0.75rem' }}>
                {text.fee} ({pricing.feeBps/100}%): <bdi>{formatFoodMoney(feePreview,currency)}</bdi> · {text.net}: <bdi>{formatFoodMoney(cents-feePreview,currency)}</bdi>
              </p>
            )}
            <button type="submit" className="fd-btn" disabled={submitting} style={{ width: '100%' }} data-track-private>
              {submitting ? t('food.creditCenter.reserve.starting') : t('food.creditCenter.reserve.continuePayment')}
            </button>
          </form>
        )}

        {step === 'card' && intent?.clientSecret && stripePromise && (
          <Elements stripe={stripePromise}>
            <ReserveCardForm
              clientSecret={intent.clientSecret}
              amountCents={intent.amountCents}
              currency={currency}
              onConfirmed={confirmPurchase}
            />
          </Elements>
        )}

        {step === 'card' && (!intent?.clientSecret || !stripePromise) && (
          <div>
            <p className="fd-card-meta">{t('food.creditCenter.reserve.cardUnavailable')}</p>
            <button type="button" className="fd-btn fd-btn-secondary" onClick={close} style={{ width: '100%', marginTop: '0.75rem' }} data-track-private>{t('food.common.close')}</button>
          </div>
        )}

        {step === 'processing' && (
          <div>
            <p role="status" className="fd-card-meta">{t('food.creditCenter.reserve.confirming')}</p>
            {confirmError && <p role="alert" style={{ color: '#b42318', fontSize: '0.9rem' }}>{confirmError}</p>}
          </div>
        )}

        {step === 'done' && (
          <div>
            <p className="fd-card-meta">{t('food.creditCenter.reserve.doneText')}</p>
            <button type="button" className="fd-btn" onClick={onClose} style={{ width: '100%', marginTop: '0.75rem' }} data-track-private>{t('common.done')}</button>
          </div>
        )}
      </section>
    </div>
  );
}

export default function RestaurantCreditReservePanel({ restaurant, onFinanceSnapshot }) {
  const { t } = useTranslation();
  const restaurantId = restaurant?.id;
  const currency = restaurant?.currency_code || 'USD';
  const [balance, setBalance] = useState(null);
  const [ledger, setLedger] = useState({ entries: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const pricing=balance?.pricing;const pricingReady=pricing&&pricing.currencyCode===currency&&Number.isInteger(pricing.version)&&Number.isInteger(pricing.feeBps)&&Number.isInteger(pricing.minPurchaseMinor)&&Number.isInteger(pricing.maxPurchaseMinor);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      const [balanceResult, ledgerResult] = await Promise.all([
        getCreditReserveBalance(restaurantId),
        listCreditReserveLedger(restaurantId, { limit: LEDGER_PAGE_SIZE, offset: 0 }),
      ]);
      setBalance(balanceResult || null);
      setLoadError(false);
      setLedger({
        entries: Array.isArray(ledgerResult?.entries) ? ledgerResult.entries : [],
        total: Number(ledgerResult?.total || 0),
      });
    } catch (error) {
      setLoadError(true);
      toast.error(apiErrorMessage(error, t('food.creditCenter.reserve.loadError')));
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    onFinanceSnapshot?.({status:loading?'loading':loadError||typeof balance?.optedIn!=='boolean'?'unavailable':balance.optedIn===false?'not_applicable':'ready',amountCents:balance?.balanceCents??null,currencyCode:balance?.currencyCode??null});
  }, [balance, loading, loadError, onFinanceSnapshot]);

  return (
    <section className="fd-section fd-finance-reserve" aria-label={t('food.creditCenter.reserve.kicker')}>
      <div className="fd-credit-manager-head" style={{ marginBottom: '0.75rem' }}>
        <div>
          <p className="fd-credit-manager-kicker">{t('food.creditCenter.reserve.kicker')}</p>
          <p className="fd-card-meta">
            {t('food.creditCenter.reserve.intro')}
          </p>
        </div>
        <button type="button" className="fd-btn fd-btn-sm" onClick={() => setPurchaseOpen(true)} disabled={loading || loadError || typeof balance?.optedIn !== 'boolean' || !pricingReady} data-track-private>
          {t('food.creditCenter.reserve.buy')}
        </button>
      </div>

      {loading ? (
        <div className="fd-empty" role="status">{t('food.creditCenter.reserve.loading')}</div>
      ) : loadError || typeof balance?.optedIn !== 'boolean' ? (<div className="fd-finance-notice" role="alert">{t('food.creditCenter.reserve.loadError')} <button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track-private>{t('food.common.retry')}</button></div>) : (
        <>
          <div className="food-finance-summary fd-finance-submetrics">
            <div className="food-finance-metric">
              <p className="fd-card-meta">{t('food.creditCenter.reserve.availableBalance')}</p>
              <strong style={{ fontSize: '1.35rem' }}>{balance?.balanceCents == null ? '—' : formatFoodMoney(Number(balance.balanceCents), balance.currencyCode || currency)}</strong>
            </div>
            <div className="food-finance-metric">
              <p className="fd-card-meta">{t('food.creditCenter.reserve.lifetimePurchased')}</p>
              <strong style={{ fontSize: '1.35rem' }}>{balance?.lifetimePurchasedCents == null ? '—' : formatFoodMoney(Number(balance.lifetimePurchasedCents), balance.currencyCode || currency)}</strong>
            </div>
            <div className="food-finance-metric">
              <p className="fd-card-meta">{t('food.creditCenter.reserve.lifetimeIssued')}</p>
              <strong style={{ fontSize: '1.35rem' }}>{balance?.lifetimeIssuedCents == null ? '—' : formatFoodMoney(Number(balance.lifetimeIssuedCents), balance.currencyCode || currency)}</strong>
            </div>
          </div>

          {balance?.optedIn === false && (
            <p className="fd-card-meta" style={{ marginBottom: '1rem' }}>
              {t('food.creditCenter.reserve.notEnrolled')}
            </p>
          )}

          <p className="fd-section-label">{t('food.creditCenter.reserve.history')}</p>
          {ledger.entries.length === 0 ? (
            <div className="fd-empty">{t('food.creditCenter.reserve.historyEmpty')}</div>
          ) : (
            <div className="fd-credit-request-list">
              {ledger.entries.map((entry) => {
                const cents = Number(entry.amountCents || 0);
                const positive = cents >= 0;
                return (
                  <article key={entry.id} className="fd-credit-request-card">
                    <div className="fd-credit-request-main">
                      <div>
                        <strong>{referenceLabel(entry, t)}</strong>
                        <span>{formatCreditDateTime(entry.createdAt, t('food.creditCenter.recentFallback'))} · {t('food.creditCenter.reserve.balanceAfter', { amount: formatFoodMoney(Number(entry.balanceAfterCents || 0), currency) })}</span>
                      </div>
                      <strong className="fd-credit-request-amount" style={{ color: positive ? '#15803d' : '#b42318' }}>
                        {positive ? '+' : '−'}{formatFoodMoney(Math.abs(cents), currency)}
                      </strong>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {ledger.total > ledger.entries.length && (
            <p className="fd-card-meta" style={{ marginTop: '0.5rem' }}>
              {t('food.creditCenter.reserve.showingMovements', { shown: ledger.entries.length, total: ledger.total })}
            </p>
          )}
        </>
      )}

      {purchaseOpen && pricingReady && (
        <ReservePurchaseModal
          restaurantId={restaurantId}
          currency={currency}
          pricing={pricing}
          onClose={() => setPurchaseOpen(false)}
          onPurchased={load}
        />
      )}
    </section>
  );
}
