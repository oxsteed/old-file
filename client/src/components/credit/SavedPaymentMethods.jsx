import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  confirmCreditPaymentMethodSetup,
  createCreditPaymentMethodSetup,
  removeCreditPaymentMethod,
} from '../../api/oxsteedCredit';
import { creditPayErrorMessage } from '../../lib/creditPayErrors';
import StripePaymentStep from './StripePaymentStep';
import './StripePaymentStep.css';

export function methodTitle(t, method) {
  if (method?.type === 'us_bank_account') {
    return t('creditPay.bankTitle', { bank: method.bankName || t('creditPay.bankFallback'), last4: method.last4 || '••••' });
  }
  return t('creditPay.cardTitle', { brand: method?.brand ? method.brand.toUpperCase() : t('creditPay.cardFallback'), last4: method?.last4 || '••••' });
}

function methodDetail(t, method) {
  if (method?.type === 'us_bank_account') return t('creditPay.bankDetail');
  if (method?.expMonth && method?.expYear) return t('creditPay.cardExpires', { month: String(method.expMonth).padStart(2, '0'), year: String(method.expYear).slice(-2) });
  return '';
}

// #5 (D-1476): pick a saved method or a new one, remove one, or save a new
// one through a SetupIntent (a bank account may be confirmed with small
// deposits; it shows up here once Stripe confirms it).
export default function SavedPaymentMethods({ stripePromise, methods, selectedId, onSelect, onChanged, currency, disabled }) {
  const { t } = useTranslation('credit');
  const [setup, setSetup] = useState(null);
  const [working, setWorking] = useState(false);

  const startSetup = async () => {
    setWorking(true);
    try {
      setSetup(await createCreditPaymentMethodSetup(currency));
    } catch (error) {
      toast.error(creditPayErrorMessage(t, error, t('creditPay.saveFailed')));
    } finally {
      setWorking(false);
    }
  };

  const finishSetup = async (status, intent) => {
    const setupIntentId = intent?.id || setup?.setupIntentId;
    try {
      const method = await confirmCreditPaymentMethodSetup(setupIntentId);
      toast.success(t('creditPay.saved'));
      setSetup(null);
      await onChanged?.();
      if (method?.id) onSelect?.(String(method.id));
    } catch (error) {
      if (status === 'processing' || error?.response?.data?.code === 'credit_setup_incomplete') {
        toast.success(t('creditPay.savePending'));
        setSetup(null);
      } else {
        toast.error(creditPayErrorMessage(t, error, t('creditPay.saveFailed')));
      }
    }
  };

  const remove = async (method) => {
    setWorking(true);
    try {
      await removeCreditPaymentMethod(method.id);
      if (String(selectedId) === String(method.id)) onSelect?.('');
      toast.success(t('creditPay.removed'));
      await onChanged?.();
    } catch (error) {
      toast.error(creditPayErrorMessage(t, error, t('creditPay.removeFailed')));
    } finally {
      setWorking(false);
    }
  };

  if (setup?.clientSecret) {
    return (
      <div className="ox-pay-step" data-testid="credit-save-method">
        <p className="ox-pay-note">{t('creditPay.saveIntro')}</p>
        <StripePaymentStep
          stripePromise={stripePromise}
          clientSecret={setup.clientSecret}
          mode="setup"
          submitLabel={t('creditPay.saveSubmit')}
          returnFlag="credit_method_return"
          onResult={finishSetup}
        />
        <button type="button" className="credit-secondary" onClick={() => setSetup(null)} data-track-private>{t('creditPay.cancel')}</button>
      </div>
    );
  }

  return (
    <fieldset className="ox-pay-methods" disabled={disabled} data-testid="credit-pay-methods">
      <legend>{t('creditPay.payWith')}</legend>
      {(methods || []).map((method) => (
        <div key={method.id} className="ox-pay-method">
          <label className="ox-pay-method-pick">
            <input type="radio" name="credit-pay-method" value={method.id} checked={String(selectedId) === String(method.id)} onChange={() => onSelect?.(String(method.id))} />
            <span className="ox-pay-method-label">
              <strong>{methodTitle(t, method)}</strong>
              {methodDetail(t, method) && <small>{methodDetail(t, method)}</small>}
            </span>
          </label>
          <button type="button" className="ox-pay-method-remove" onClick={() => remove(method)} disabled={working} aria-label={t('creditPay.removeLabel', { method: methodTitle(t, method) })} data-track-private>
            {t('creditPay.remove')}
          </button>
        </div>
      ))}
      <div className="ox-pay-method">
        <label className="ox-pay-method-pick">
          <input type="radio" name="credit-pay-method" value="" checked={!selectedId} onChange={() => onSelect?.('')} />
          <span className="ox-pay-method-label">
            <strong>{t('creditPay.newMethod')}</strong>
            <small>{t('creditPay.newMethodDetail')}</small>
          </span>
        </label>
      </div>
      {(methods || []).length < 5 && (
        <button type="button" className="ox-pay-link" onClick={startSetup} disabled={working} data-track-private>{t('creditPay.saveMethod')}</button>
      )}
    </fieldset>
  );
}
