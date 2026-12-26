// Shared post-order confirmation: live status via socket + poll, optional review.
import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { formatFoodMoney, submitFoodOrderReview } from '../../api/food';
import '../../styles/FoodExperience.css';
import '../../styles/FoodDeviceExperience.css';
import '../FoodOrderJourney.css';
import { FOOD_STATUS_KEYS } from './foodShared';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';
import { useLiveFoodOrder } from './useLiveFoodOrder';

export default function FoodOrderConfirmation({
  restaurantId,
  order: initialOrder,
  trackingToken,
  currency = 'USD',
  variant = 'page',
  managedShell = false,
  managedTenantVisible = false,
  onDismiss,
  dismissLabel,
  children,
}) {
  const { t } = useTranslation();
  const { order } = useLiveFoodOrder({
    restaurantId,
    trackingToken,
    initialOrder,
    enabled: Boolean(trackingToken && restaurantId),
  });
  const [rating, setRating] = useState(5);
  const [body, setBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reviewed, setReviewed] = useState(Boolean(initialOrder?.has_review));

  useEffect(() => {
    setReviewed(Boolean(order?.has_review));
  }, [order?.has_review]);

  if (!order) return null;

  const statusKey = FOOD_STATUS_KEYS[order.status];
  const showReview = order.status === 'completed' && !reviewed;
  const wrapperClass = variant === 'kiosk' ? 'fd-kiosk-start food-experience food-experience--device food-confirmation-device' : 'fd-page fd-confirm food-experience food-confirmation';
  const isReady = order.status === 'ready';

  const submitReview = async () => {
    setSubmitting(true);
    try {
      await submitFoodOrderReview(order.id, {
        rating,
        body: body.trim() || undefined,
        trackingToken,
      });
      setReviewed(true);
      toast.success(t('food.order.reviewThanks'));
    } catch (err) {
      const message = err?.response?.data?.error?.message || err?.response?.data?.message;
      toast.error(typeof message === 'string' ? message : t('food.order.reviewError'));
    } finally {
      setSubmitting(false);
    }
  };

  const content = (
    <>
      {!managedTenantVisible && (order.restaurant_name || order.restaurant_logo_url) && (
        <TenantIdentity
          name={order.restaurant_name}
          logoUrl={order.restaurant_logo_url}
          size={variant === 'kiosk' ? 'lg' : 'md'}
          headingLevel={null}
        />
      )}
      <h2>{variant === 'kiosk' ? t('food.kiosk.thanks') : t('food.order.confirmedTitle')}</h2>
      <p>{t('food.order.yourNumber')}</p>
      <div className="fd-queue-big">#{order.queue_number}</div>

      <div className={`fd-live-status fd-live-status-${order.status}`} role="status">
        <span className="fd-live-dot" aria-hidden="true" />
        <span>{t('food.order.liveStatus')}: {statusKey ? t(statusKey) : order.status}</span>
      </div>

      {isReady && (
        <p className="fd-ready-callout">{t('food.order.readyForPickup')}</p>
      )}

      {order.fulfillment_type === 'pickup' && order.pickup_code && !['completed', 'cancelled', 'refunded'].includes(order.status) && (
        <p className="fd-pickup-code">
          {t('food.order.pickupCode')}: <strong dir="ltr">{order.pickup_code}</strong>
          {' '}{t('food.order.pickupCodeHint')}
        </p>
      )}

      {(variant === 'kiosk' || ['pay_at_counter', 'pay_at_restaurant'].includes(order.payment_mode)) && order.payment_status === 'unpaid' && !['cancelled', 'refunded'].includes(order.status) && <p className="fd-pay-note">{t('food.order.payInStoreNote')}</p>}
      {order.payment_status === 'paid' && <p className="fd-pay-note">{t('food.payment.paid')}</p>}
      <p>
        {t('food.order.total')}: <strong>{formatFoodMoney(order.total_cents, order.currency_code || currency)}</strong>
      </p>

      {showReview && (
        <div className="fd-review-prompt">
          <h3>{t('food.order.rateExperience')}</h3>
          <p className="fd-kds-meta">{t('food.order.rateHint')}</p>
          <div className="fd-star-row" role="group" aria-label={t('food.order.rateExperience')}>
            {[1, 2, 3, 4, 5].map((star) => (
              <button
                key={star}
                type="button"
                className={`fd-star-btn${star <= rating ? ' fd-star-on' : ''}`}
                onClick={() => setRating(star)}
                aria-pressed={star <= rating} data-track="ui.bd869f102b.1"
              >
                ★
              </button>
            ))}
          </div>
          <textarea
            className="fd-review-text"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t('food.order.reviewOptional')}
            maxLength={500}
            rows={3}
          />
          <button
            type="button"
            className="fd-btn"
            disabled={submitting}
            onClick={submitReview} data-track="ui.bd869f102b.2"
          >
            {submitting ? t('food.common.saving') : t('food.order.submitReview')}
          </button>
        </div>
      )}

      {children}

      {!managedShell && <PoweredByOxSteed />}

      {onDismiss && (
        <p style={{ fontSize: '0.95rem', color: '#94a3b8', marginTop: '1rem' }}>
          <button type="button" className="fd-btn fd-btn-secondary" onClick={onDismiss} data-track="ui.bd869f102b.3">
            {dismissLabel || t('food.order.orderAgain')}
          </button>
        </p>
      )}
    </>
  );

  if (variant === 'kiosk') {
    return (
      <div
        className={wrapperClass}
        onClick={showReview ? undefined : (event) => {
          // The dedicated Start over button is keyboard-accessible. Do not
          // duplicate its click or intercept a nested control's interaction.
          if (!event.target.closest('button, a, input, textarea, select, [role=button]')) onDismiss?.();
        }}
      >
        {content}
        {!showReview && (
          <p style={{ fontSize: '0.95rem', color: '#94a3b8' }}>{t('food.kiosk.tapForNext')}</p>
        )}
      </div>
    );
  }

  return <div className={wrapperClass}>{content}</div>;
}
