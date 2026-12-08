import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  removeCreditPaymentMethod,
} from '../../api/oxsteedCredit';
import { creditPayErrorMessage } from '../../lib/creditPayErrors';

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

// D-1570: pick a saved method or a new one, or remove one. Saving a new
// method (SetupIntent + PaymentElement) arrives with the PaymentElement
// step after mockup approval: the parent passes onStartSetup then, and
// the button only renders while it is provided.
export default function SavedPaymentMethods({ methods, selectedId, onSelect, onChanged, onStartSetup, disabled }) {
  const { t } = useTranslation('credit');
  const [working, setWorking] = useState(false);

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

  return (
    <fieldset className="ox-pay-methods" disabled={disabled} data-testid="credit-pay-methods">
      <legend>{t('creditPay.payWith')}</legend>
      {(methods || []).map((method) => (
        <div key={method.id} className="ox-pay-method">
          <label className="ox-pay-method-pick">
            <input type="radio" name="credit-pay-method" value={method.id} checked={String(selectedId) === String(method.id)} onChange={() => onSelect?.(String(method.id))} data-track-private />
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
          <input type="radio" name="credit-pay-method" value="" checked={!selectedId} onChange={() => onSelect?.('')} data-track-private />
          <span className="ox-pay-method-label">
            <strong>{t('creditPay.newMethod')}</strong>
            <small>{t('creditPay.newMethodDetail')}</small>
          </span>
        </label>
      </div>
      {onStartSetup && (methods || []).length < 5 && (
        <button type="button" className="ox-pay-link" onClick={onStartSetup} disabled={working} data-track-private>{t('creditPay.saveMethod')}</button>
      )}
    </fieldset>
  );
}
