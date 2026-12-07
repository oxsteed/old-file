import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { stripeAppearance, stripeLocale } from './stripeAppearance';
import './StripePaymentStep.css';

// #1/#17 (D-1475, D-1478): one payment step for every Credit load. The
// PaymentIntent names its payment methods on the server (card, plus US
// bank account for USD), and PaymentElement shows exactly those. A bank
// payment comes back 'processing'; the caller shows that state instead of
// waiting for the money to land. 3-D Secure and bank redirects stay in the
// page when they can (redirect: 'if_required').
export function returnUrlFor(flag = 'credit_return') {
  try {
    const url = new URL(globalThis.location.href);
    url.searchParams.set(flag, '1');
    return url.toString();
  } catch {
    return undefined;
  }
}

function PaymentForm({ mode, amountLabel, intro, submitLabel, onResult, returnFlag, showBankNote }) {
  const { t } = useTranslation('credit');
  const stripe = useStripe();
  const elements = useElements();
  const [ready, setReady] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event) => {
    event.preventDefault();
    if (!stripe || !elements || submitting) return;
    setSubmitting(true);
    setError('');
    try {
      const { error: submitError } = await elements.submit();
      if (submitError) {
        setError(submitError.message || t('creditPay.paymentFailed'));
        return;
      }
      const confirmParams = { return_url: returnUrlFor(returnFlag) };
      const result = mode === 'setup'
        ? await stripe.confirmSetup({ elements, redirect: 'if_required', confirmParams })
        : await stripe.confirmPayment({ elements, redirect: 'if_required', confirmParams });
      if (result.error) {
        setError(result.error.message || t('creditPay.paymentFailed'));
        return;
      }
      const intent = mode === 'setup' ? result.setupIntent : result.paymentIntent;
      const status = intent?.status;
      if (['succeeded', 'requires_capture'].includes(status)) onResult?.('succeeded', intent);
      else if (status === 'processing') onResult?.('processing', intent);
      else setError(t('creditPay.paymentFailed'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="ox-pay-step" onSubmit={submit} data-track-private>
      {intro && <p className="ox-pay-note">{intro}</p>}
      <div className="ox-pay-element" data-loading={ready ? 'false' : 'true'}>
        <PaymentElement options={{ layout: 'tabs' }} onReady={() => setReady(true)} />
      </div>
      {error && <p role="alert" className="ox-pay-error">{error}</p>}
      <button type="submit" className="credit-primary ox-pay-submit" disabled={submitting || !stripe || !ready} data-track-private>
        {submitting
          ? t('creditPay.working')
          : submitLabel || (amountLabel ? t('creditPay.payAmount', { amount: amountLabel }) : t('creditPay.continue'))}
      </button>
      {mode !== 'setup' && showBankNote && <p className="ox-pay-note">{t('creditPay.bankNote')}</p>}
    </form>
  );
}

export default function StripePaymentStep({
  stripePromise, clientSecret, mode = 'payment', amountLabel, intro, submitLabel, onResult, returnFlag, showBankNote = false,
}) {
  const { i18n } = useTranslation();
  const language = i18n.resolvedLanguage || i18n.language;
  const options = useMemo(
    () => ({ clientSecret, appearance: stripeAppearance(), locale: stripeLocale(language) }),
    [clientSecret, language],
  );
  if (!stripePromise || !clientSecret) return null;
  return (
    <Elements key={clientSecret} stripe={stripePromise} options={options}>
      <PaymentForm mode={mode} amountLabel={amountLabel} intro={intro} submitLabel={submitLabel} onResult={onResult} returnFlag={returnFlag} showBankNote={showBankNote} />
    </Elements>
  );
}

/**
 * Saved method charged on the server (D-1476): the PaymentIntent was
 * confirmed there. If the bank or card asks for one more step (3-D
 * Secure), finish it here; otherwise just report the state.
 */
export async function finishServerConfirmedPayment(stripePromise, clientSecret) {
  const stripe = await stripePromise;
  if (!stripe || !clientSecret) return { status: 'unknown' };
  const { paymentIntent, error } = await stripe.retrievePaymentIntent(clientSecret);
  if (error) return { status: 'failed', error };
  if (paymentIntent?.status === 'requires_action') {
    const next = await stripe.handleNextAction({ clientSecret });
    if (next.error) return { status: 'failed', error: next.error };
    return { status: next.paymentIntent?.status || 'unknown' };
  }
  return { status: paymentIntent?.status || 'unknown' };
}
