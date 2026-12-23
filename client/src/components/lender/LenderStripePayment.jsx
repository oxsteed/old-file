import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';

const stripePromise = (() => {
  try {
    const key = import.meta.env?.VITE_STRIPE_PUBLISHABLE_KEY;
    return key ? loadStripe(key) : null;
  } catch {
    return null;
  }
})();

function ConfirmPayment({ clientSecret, onComplete, onError }) {
  const { t } = useTranslation();
  const stripe = useStripe();
  const elements = useElements();
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!stripe || !elements || busy) return;
    setBusy(true);
    try {
      const { error, paymentIntent } = await stripe.confirmPayment({
        elements,
        clientSecret,
        redirect: 'if_required',
      });
      if (error) {
        onError(error.message || t('lender.payment.failed'));
        return;
      }
      if (paymentIntent && ['succeeded', 'processing'].includes(paymentIntent.status)) {
        onComplete(paymentIntent);
      } else {
        onError(t('lender.payment.failed'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 space-y-3" data-track-private>
      <PaymentElement />
      <button
        type="submit"
        className="rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid disabled:opacity-85"
        disabled={busy || !stripe}
      >
        {busy ? t('lender.common.loading') : t('lender.payment.confirm')}
      </button>
    </form>
  );
}

export default function LenderStripePayment({ clientSecret, onComplete, onError }) {
  const { t } = useTranslation();
  if (!clientSecret) return null;
  if (!stripePromise) {
    return <p className="mt-3 text-sm text-fg-amber">{t('lender.payment.stripeUnavailable')}</p>;
  }
  return (
    <Elements stripe={stripePromise} options={{ clientSecret }}>
      <ConfirmPayment clientSecret={clientSecret} onComplete={onComplete} onError={onError} />
    </Elements>
  );
}