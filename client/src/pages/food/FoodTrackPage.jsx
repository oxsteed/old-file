import useAppResume from '../../hooks/useAppResume';
import React, { useEffect, useState, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import axios from 'axios';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { subscribeRestaurantDisplay } from '../../api/restaurantDisplaySocket';
import { deleteFoodOrderReview, submitFoodOrderReview, updateFoodOrderReview } from '../../api/food';
import { trackedItemDisplay } from './foodOrderingHelpers';
import { formatMinorUnits } from './foodShared';
import PageShell from '../../components/PageShell';
import PageMeta from '../../components/PageMeta';
import '../../styles/FoodPages.css';
import '../../styles/FoodExperience.css';
import '../FoodOrderJourney.css';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';
import { Check, CircleDot } from 'lucide-react';

const STATUS_STEPS = ['received', 'accepted', 'preparing', 'ready', 'completed'];
const STEP_TIMES = { received: 'created_at', accepted: 'accepted_at', ready: 'ready_at', completed: 'completed_at' };
const PAYMENT_LABELS = { paid: 'food.payment.paid', unpaid: 'directPortal.paymentStatus.unpaid', refunded: 'food.merchant.orderCenter.paymentRefunded', failed: 'food.merchant.orderCenter.paymentFailed', requires_payment: 'food.merchant.orderCenter.paymentPending', partially_refunded: 'msgMoney.refund.partially_refunded' };

export default function FoodTrackPage() {
  const { t, i18n } = useTranslation();
  const { token } = useParams();
  const [order, setOrder] = useState(null);
  const [cashback, setCashback] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const { data } = await axios.get(`/api/food/orders/track/${token}`);
      setOrder(data.order);
    } catch (e) {
      setError(e.response?.data?.error || t('food.track.notFound', 'Order not found'));
    } finally {
      setLoading(false);
    }
  }, [token, t]);

  const active = !order || ['received','accepted','preparing','ready'].includes(order.status);
  const refreshActive = useCallback(() => { if (document.visibilityState !== 'hidden' && active) return load(); }, [load, active]);
  useAppResume(refreshActive, active);
  useEffect(() => { load(); }, [load]);
  // Bonus Credit receipt: payer-only endpoint, so a guest tracking
  // link simply gets nothing back and the line stays hidden.
  useEffect(() => {
    if (!order?.id) return undefined;
    let cancelled = false;
    api.get(`/food/orders/${order.id}/cashback`)
      .then((r) => { if (!cancelled) setCashback(r.data?.cashback || null); })
      .catch(() => { if (!cancelled) setCashback(null); });
    return () => { cancelled = true; };
  }, [order?.id, order?.status]);
  useEffect(() => {
    if (!active) return undefined;
    const interval = setInterval(refreshActive, 30000);
    return () => clearInterval(interval);
  }, [refreshActive, active]);
  useEffect(() => active && order?.restaurant_id ? subscribeRestaurantDisplay(order.restaurant_id, refreshActive) : undefined,
    [order?.restaurant_id, refreshActive, active]);

  const handlePrint = () => window.print();
  const handleRetry = () => {
    setLoading(true);
    load();
  };

  // Review entry: the server accepts one review per completed order, and a
  // guest proves ownership with the same tracking token that opened this
  // page (signed-in customers prove it with their session).
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewBody, setReviewBody] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewDone, setReviewDone] = useState(false);

  useEffect(() => {
    setReviewDone(Boolean(order?.has_review));
  }, [order?.has_review]);

  const submitReview = async () => {
    if (!order || reviewSubmitting) return;
    if (!Number.isInteger(reviewRating) || reviewRating < 1 || reviewRating > 5) return;
    setReviewSubmitting(true);
    try {
      if (order.has_review || reviewDone) {
        await updateFoodOrderReview(order.id, { rating: reviewRating, body: reviewBody.trim() || undefined, trackingToken: token });
      } else {
        await submitFoodOrderReview(order.id, { rating: reviewRating, body: reviewBody.trim() || undefined, trackingToken: token });
      }
      setReviewDone(true);
      toast.success(t('food.order.reviewThanks'));
      load();
    } catch (err) {
      const message = err?.response?.data?.error?.message || err?.response?.data?.message;
      toast.error(typeof message === 'string' ? message : t('food.order.reviewError'));
    } finally {
      setReviewSubmitting(false);
    }
  };

  const removeReview = async () => {
    if (!order || reviewSubmitting) return;
    setReviewSubmitting(true);
    try {
      await deleteFoodOrderReview(order.id, { trackingToken: token });
      setReviewDone(false);
      setReviewBody('');
      toast.success(t('food.order.reviewDeleted'));
      load();
    } catch (err) {
      const message = err?.response?.data?.error?.message || err?.response?.data?.message;
      toast.error(typeof message === 'string' ? message : t('food.order.reviewError'));
    } finally {
      setReviewSubmitting(false);
    }
  };

  // G8-N7: answer a substitution question from the tracking page. The
  // tracking token is the guest credential; signed-in customers holding
  // the link use the same path.
  const [submittingQuestion, setSubmittingQuestion] = useState(null);
  const answerSubstitution = async (question, response) => {
    setSubmittingQuestion(question.id);
    try {
      await axios.post(`/api/restaurants/tracked/order-questions/${question.id}`, {
        response,
        tracking_token: token,
      });
      toast.success(t('food.track.substitutionThanks'));
      load();
    } catch (err) {
      const message = err?.response?.data?.error?.message || err?.response?.data?.message;
      toast.error(typeof message === 'string' ? message : t('food.track.substitutionError'));
    } finally {
      setSubmittingQuestion(null);
    }
  };

  const currentIdx = STATUS_STEPS.indexOf(order?.status);

  return (
    <PageShell>
      <PageMeta title={t('food.track.title', 'Track Order')} />
      <div className="food-experience food-track-shell"><div className="food-track-page">
        {loading && (
          <div className="food-track-skeleton">
            <div className="skeleton-line" />
            <div className="skeleton-line" />
            <div className="skeleton-line" />
          </div>
        )}
        {error && !loading && (
          <div className="food-track-error">
            <p>{error}</p>
            <button onClick={handleRetry} data-track="ui.225e02a1a4.1">{t('common.retry', 'Retry')}</button>
          </div>
        )}
        {order && !loading && (
          <>
            <h1>{t('food.track.title', 'Track Order')}</h1>
            <p className="food-track-restaurant">{t('food.track.order', 'Order')} #{order.queue_number || order.id}</p>
            {currentIdx >= 0 && <ol className="food-track-timeline" aria-label={t('food.track.status', 'Status')}>
              {STATUS_STEPS.map((step, i) => (
                <li key={step} aria-current={i === currentIdx ? 'step' : undefined} className={`food-track-step ${i <= currentIdx ? 'done' : ''} ${i === currentIdx ? 'current' : ''}`}>
                  <span className="food-track-dot" aria-hidden="true">{i < currentIdx ? <Check size={13} /> : i === currentIdx ? <CircleDot size={13} /> : null}</span>
                  <span>{t(`food.status.${step}`, step)}</span>
                  {i <= currentIdx && STEP_TIMES[step] && order[STEP_TIMES[step]] && Number.isFinite(new Date(order[STEP_TIMES[step]]).getTime()) && <time dateTime={order[STEP_TIMES[step]]}>{new Date(order[STEP_TIMES[step]]).toLocaleTimeString(i18n.resolvedLanguage, { hour: 'numeric', minute: '2-digit' })}</time>}
                </li>
              ))}
            </ol>}
            <div className="food-track-status" role="status">
              <p><strong>{t('food.track.status', 'Status')}:</strong> {t(`food.status.${order.status}`, order.status)}</p>
              {order.estimated_ready_at && (
                <p><strong>{t('food.track.readyAround', 'Ready around')}:</strong> {new Date(order.estimated_ready_at).toLocaleTimeString()}</p>
              )}
              {order.fulfillment_type === 'pickup' && order.pickup_code && !['completed', 'cancelled', 'refunded'].includes(order.status) && (
                <p className="food-track-pickup-code">
                  <strong>{t('food.track.pickupCode')}:</strong>{' '}
                  <span dir="ltr">{order.pickup_code}</span>
                  {' '}{t('food.track.pickupCodeHint')}
                </p>
              )}
              {order.runner_location && (
                <p className="food-track-runner">
                  <strong>{t('food.track.runnerNearby', 'Runner nearby')}:</strong>{' '}
                  {t('food.track.runnerUpdatedAgo', 'location updated {{seconds}}s ago', {
                    seconds: Math.max(0, Math.round((Date.now() - new Date(order.runner_location.capturedAt).getTime()) / 1000)),
                  })}
                </p>
              )}
            </div>
            {(order.restaurant_name || order.restaurant_logo_url) && <div className="food-track-tenant"><TenantIdentity name={order.restaurant_name} logoUrl={order.restaurant_logo_url} headingLevel={null} /></div>}
            {(order.pending_substitution_questions || []).length > 0 && (
              <div className="food-track-substitution" role="alert">
                <h2>{t('food.track.substitutionTitle')}</h2>
                {order.pending_substitution_questions.map((q) => (
                  <div key={q.id} className="food-track-substitution-q">
                    <p>{t('food.track.substitutionQuestion', { item: q.item_name || '', substitute: q.proposed_substitute || '' })}</p>
                    <button type="button" disabled={submittingQuestion === q.id}
                      onClick={() => answerSubstitution(q, 'accepted')} data-track="ui.225e02a1a4.6">
                      {t('food.track.substitutionAccept')}
                    </button>
                    {' '}
                    <button type="button" disabled={submittingQuestion === q.id}
                      onClick={() => answerSubstitution(q, 'declined')} data-track="ui.225e02a1a4.7">
                      {t('food.track.substitutionDecline')}
                    </button>
                  </div>
                ))}
              </div>
            )}
            {order.items && order.items.length > 0 && (
              <div className="food-track-items">
                <h2>{t('food.track.items', 'Items')}</h2>
                {order.items.map((item, i) => {
                  const shown = trackedItemDisplay(item);
                  return (
                    <div key={i} className="food-track-item">
                      <span>{shown.quantity}x {shown.name}</span>
                      <span>{formatMinorUnits(shown.lineTotalCents, order.currency_code, i18n.resolvedLanguage)}</span>
                    </div>
                  );
                })}
                <dl className="food-track-receipt">
                  {[
                    ['subtotal_cents', 'checkout.subtotal'],
                    ['tax_cents', 'checkout.tax'],
                    ['delivery_fee_cents', 'orders.shipping'],
                    ['service_fee_cents', 'orders.serviceFee'],
                    ['tip_cents', 'orders.tip'],
                    ['discount_cents', 'orders.discount'],
                  ].filter(([key]) => order[key] != null && (key === 'subtotal_cents' || Number(order[key]) > 0)).map(([key, label]) => (
                    <div key={key}><dt>{t(label)}</dt><dd>{key === 'discount_cents' ? '−' : ''}{formatMinorUnits(order[key], order.currency_code, i18n.resolvedLanguage)}</dd></div>
                  ))}
                  <div className="food-track-total"><dt>{t('food.track.total', 'Total')}</dt><dd>{formatMinorUnits(order.total_cents, order.currency_code, i18n.resolvedLanguage)}</dd></div>
                </dl>
                {cashback?.pending_minor > 0 && (
                  <p className="food-track-cashback">
                    {t('paymentRail.cashbackOrderPending', {
                      amount: formatMinorUnits(cashback.pending_minor, cashback.currency_code || order.currency_code, i18n.resolvedLanguage),
                      date: cashback.vest_at ? new Date(cashback.vest_at).toLocaleDateString(i18n.resolvedLanguage) : '',
                    })}
                  </p>
                )}
                {cashback?.vested_minor > 0 && (
                  <p className="food-track-cashback">
                    {t('paymentRail.cashbackOrderVested', {
                      amount: formatMinorUnits(cashback.vested_minor, cashback.currency_code || order.currency_code, i18n.resolvedLanguage),
                    })}
                  </p>
                )}
              </div>
            )}
            {order.payment_status && (
              <div className="food-track-payment">
                <strong>{t('food.track.payment', 'Payment')}</strong>
                <span>{PAYMENT_LABELS[order.payment_status] ? t(PAYMENT_LABELS[order.payment_status]) : order.payment_status.replace(/_/g, ' ')}</span>
              </div>
            )}
            {order.status === 'completed' && (
              <div className="food-track-review">
                <h2>{reviewDone ? t('food.track.reviewDone') : t('food.track.reviewTitle')}</h2>
                {reviewDone ? (
                  <>
                    <p>{t('food.track.reviewThanks')}</p>
                    <button type="button" onClick={removeReview} disabled={reviewSubmitting} data-track="ui.225e02a1a4.3">
                      {t('food.track.reviewDelete')}
                    </button>
                  </>
                ) : (
                  <>
                    <div className="food-track-stars" role="radiogroup" aria-label={t('food.track.reviewTitle')}>
                      {[1, 2, 3, 4, 5].map((star) => (
                        <button
                          key={star}
                          type="button"
                          role="radio"
                          aria-checked={reviewRating === star}
                          onClick={() => setReviewRating(star)}
                          data-track="ui.225e02a1a4.4"
                        >
                          {star <= reviewRating ? '★' : '☆'}
                        </button>
                      ))}
                    </div>
                    <textarea
                      value={reviewBody}
                      onChange={(e) => setReviewBody(e.target.value)}
                      aria-label={t('food.track.reviewPlaceholder')}
                      placeholder={t('food.track.reviewPlaceholder')}
                      rows={3}
                      maxLength={2000}
                    />
                    <button type="button" onClick={submitReview} disabled={reviewSubmitting} data-track="ui.225e02a1a4.5">
                      {reviewSubmitting ? t('common.sending') : t('food.track.reviewSubmit')}
                    </button>
                  </>
                )}
              </div>
            )}
            <button onClick={handlePrint} className="food-track-print" data-track="ui.225e02a1a4.2">
              {t('food.track.printReceipt', 'Print Receipt')}
            </button>
            <PoweredByOxSteed />
          </>
        )}
      </div></div>
    </PageShell>
  );
}
