import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { CreditCard, Loader2 } from 'lucide-react';
import { loadStripe } from '@stripe/stripe-js';
import { CardElement, Elements, useElements, useStripe } from '@stripe/react-stripe-js';
import invoicesApi from '../../api/invoices';
import {createSubmitGuard} from '../../utils/submitGuard';
import {formatMoney,isMinorAmount} from '../../shared/money.js';

function formatMoneyFromCents(cents, language) {
  return isMinorAmount(cents)?formatMoney(cents,'USD',language):'—';
}

function InvoiceCardForm({ clientSecret, amountCents, invoiceId, paymentIntentId, onPaid }) {
  const { t, i18n } = useTranslation();
  const stripe = useStripe();
  const elements = useElements();
  const [submitting, setSubmitting] = useState(false);
  const [cardError, setCardError] = useState('');
  const [needsConfirm,setNeedsConfirm]=useState(false);
  const [cardComplete,setCardComplete]=useState(false);
  const guard=useRef(createSubmitGuard());

  const submit = async (event) => {
    event.preventDefault();
    if ((!needsConfirm&&(!stripe||!elements||!cardComplete)) || !guard.current.tryAcquire()) return;
    setSubmitting(true);setCardError('');
    let providerSucceeded=needsConfirm;
    try {
      if(!providerSucceeded){
        const card=elements.getElement(CardElement);
        if(!card)throw new Error(t('invoices.stripeCardPayError'));
        const {error,paymentIntent}=await stripe.confirmCardPayment(clientSecret,{payment_method:{card}});
        if(error||paymentIntent?.status!=='succeeded'){
          setCardError(error?.message||t('invoices.stripeCardPayError'));return;
        }
        providerSucceeded=true;setNeedsConfirm(true);
      }
      // After provider success, retry only this exact server confirmation.
      const response=await invoicesApi.confirmInvoiceCardPayment(invoiceId,{paymentIntentId});
      if(response?.data?.success!==true||String(response.data?.data?.paymentIntentId)!==String(paymentIntentId)||response.data?.data?.status!=='paid')throw new Error(t('invoices.stripeConfirmRetry'));
      toast.success(t('invoices.stripeCardPaySuccess'));onPaid?.();
    }catch(err){
      setCardError(providerSucceeded?t('invoices.stripeConfirmRetry'):err.response?.data?.error||err.response?.data?.message||t('invoices.stripeCardPayError'));
    }finally{guard.current.release();setSubmitting(false);}
  };

  const amountLabel = formatMoneyFromCents(amountCents, i18n.language);

  return (
    <form className="invoice-stripe-card-pay-form" onSubmit={submit} data-track="ui.893f3d0d3e.1">
      {!needsConfirm&&<label className="invoice-stripe-card-label">
        <span>{t('invoices.stripeCardDetails')}</span>
        <div className="invoice-stripe-card-element">
          <CardElement onChange={event=>setCardComplete(event.complete===true)} options={{ style: { base: { fontSize: '16px',color:getComputedStyle(document.documentElement).getPropertyValue('--color-text').trim()||'#111827' } } }} />
        </div>
      </label>}
      {cardError && <p className="invoice-stripe-card-error" role="alert">{cardError}</p>}
      <button type="submit" className="invoice-stripe-card-cta" disabled={submitting || (!needsConfirm&&(!stripe||!elements||!cardComplete))} data-track="ui.893f3d0d3e.2">
        {submitting ? (
          <>
            <Loader2 className="invoice-spin" size={18} aria-hidden="true" />
            {t('invoices.stripeCardPayProcessing')}
          </>
        ) : needsConfirm ? t('checkout.cardPayConfirmRetryButton') : (
          t('invoices.stripeCardPayCta', {
            amount: amountLabel,
            defaultValue: 'Pay {{amount}} by card',
          })
        )}
      </button>
      <p className="invoice-stripe-card-note">
        {t('invoices.stripeCardPayNote', {
          defaultValue: 'Card payments are settled to the invoice issuer via Stripe Connect.',
        })}
      </p>
    </form>
  );
}

export default function InvoiceStripeCardPay({ invoiceId, balanceCents: balanceCentsProp, onPaid, className = '' }) {
  const { t, i18n } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [eligibility, setEligibility] = useState(null);
  const [intent, setIntent] = useState(null);
  const [intentError, setIntentError] = useState('');
  const [eligibilityScope,setEligibilityScope]=useState(null);
  const seq=useRef(0);

  const loadEligibility = useCallback(async () => {
    if (!invoiceId) return;
    const request=++seq.current;
    try {
      setLoading(true);setEligibilityScope(null);setIntent(null);
      const { data } = await invoicesApi.getInvoiceCardEligibility(invoiceId);
      if(request===seq.current){setEligibility(data);setEligibilityScope(String(invoiceId));}
    } catch {
      if(request===seq.current)setEligibility({ eligible: false });
    } finally {
      if(request===seq.current)setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    loadEligibility();return()=>{seq.current+=1;};
  }, [loadEligibility, balanceCentsProp]);

  const balanceCents = useMemo(() => {
    if (eligibility?.balanceCents != null) return eligibility.balanceCents;
    if (balanceCentsProp != null) return balanceCentsProp;
    return 0;
  }, [balanceCentsProp, eligibility?.balanceCents]);

  const stripePromise = useMemo(() => {
    const key = intent?.publishableKey || import.meta.env?.VITE_STRIPE_PUBLISHABLE_KEY;
    return key ? loadStripe(key) : null;
  }, [intent?.publishableKey]);

  useEffect(() => {
    if (loading||eligibilityScope!==String(invoiceId)||!eligibility?.eligible || !invoiceId || !isMinorAmount(balanceCents)||balanceCents<=0) {
      setIntent(null);
      return undefined;
    }
    let cancelled = false;
    setIntent(null);
    (async () => {
      try {
        setIntentError('');
        const { data } = await invoicesApi.createInvoiceCardPaymentIntent(invoiceId);
        const payload = data?.data || data;
        if (!cancelled) {
          if(String(payload?.invoiceId)!==String(invoiceId)||!payload?.clientSecret||!payload?.paymentIntentId||!isMinorAmount(payload?.amountCents)||payload.amountCents<=0)throw new Error('Invalid payment intent');
          setIntent(payload);
        }
      } catch (err) {
        if (!cancelled) {
          setIntentError(
            err.response?.data?.error
            || t('invoices.stripeCardPayError'),
          );
        }
      }
    })();
    return () => { cancelled = true; };
  }, [loading, eligibilityScope, eligibility?.eligible, invoiceId, balanceCents]);

  if (loading || eligibilityScope!==String(invoiceId) || !eligibility?.eligible) {
    return null;
  }

  const amountLabel = formatMoneyFromCents(intent?.amountCents ?? balanceCents, i18n.language);

  return (
    <div className={`invoice-stripe-card-pay ${className}`.trim()}>
      <div className="invoice-stripe-card-pay-header">
        <CreditCard size={20} aria-hidden="true" />
        <h3>{t('invoices.stripeCardPayTitle')}</h3>
      </div>
      <p className="invoice-stripe-card-pay-body">
        {t('invoices.stripeCardPayBody', {
          amount: amountLabel,
          defaultValue: 'Pay {{amount}} securely with your card.',
        })}
      </p>
      {(intentError||intent&&!stripePromise)&&<p className="invoice-stripe-card-error" role="alert">{intentError||t('checkout.cardPayUnavailable')}</p>}
      {intent?.clientSecret && stripePromise && (
        <Elements key={intent.paymentIntentId} stripe={stripePromise}>
          <InvoiceCardForm
            clientSecret={intent.clientSecret}
            amountCents={intent.amountCents}
            invoiceId={invoiceId}
            paymentIntentId={intent.paymentIntentId}
            onPaid={onPaid}
          />
        </Elements>
      )}
      {!intent?.clientSecret && !intentError && (
        <p className="invoice-stripe-card-loading">
          <Loader2 className="invoice-spin" size={18} aria-hidden="true" />
          {t('invoices.stripeCardPayLoading')}
        </p>
      )}
    </div>
  );
}
