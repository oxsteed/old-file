import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Loader2, Wallet } from 'lucide-react';
import invoicesApi from '../../api/invoices';
import {toMinor,isMinorAmount} from '../../shared/money.js';
import {createSubmitGuard} from '../../utils/submitGuard';

function formatMoneyFromCents(cents, language, currencyCode = 'USD') {
  const value = Number(cents || 0) / 100;
  const currency = String(currencyCode || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat(language || undefined, {
      style: 'currency',
      currency,
    }).format(value);
  } catch {
    return `${value} ${currency}`;
  }
}

function parseDollarsToCents(input) {
  const normalized=String(input||'').trim();
  return /^\d+(?:\.\d+)?$/.test(normalized)?toMinor(normalized,'USD'):null;
}
export default function InvoiceOxsteedCreditPay({
  invoiceId,
  balanceCents: balanceCentsProp,
  onPaid,
  className = '',
}) {
  const { t, i18n } = useTranslation();
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);
  const [eligibility, setEligibility] = useState(null);
  const [payMode, setPayMode] = useState('full');
  const [partialAmount, setPartialAmount] = useState('');
  const readSeq=useRef(0);
  const submitGuard=useRef(createSubmitGuard());
  const requests=useRef(new Map());
  const [eligibilityScope,setEligibilityScope]=useState(null);

  const loadEligibility = useCallback(async () => {
    if (!invoiceId) return;
    const seq=++readSeq.current;
    try {
      setLoading(true);setEligibilityScope(null);
      const { data } = await invoicesApi.getInvoiceCreditEligibility(invoiceId);
      if(seq===readSeq.current){setEligibility(data);setEligibilityScope(String(invoiceId));}
    } catch {
      if(seq===readSeq.current)setEligibility({ eligible: false });
    } finally {
      if(seq===readSeq.current)setLoading(false);
    }
  }, [invoiceId]);

  useEffect(() => {
    setPayMode('full');setPartialAmount('');
    loadEligibility();return()=>{readSeq.current+=1;};
  }, [loadEligibility,balanceCentsProp]);

  const balanceCents = useMemo(() => {
    if (eligibility?.balanceCents != null) return eligibility.balanceCents;
    return balanceCentsProp;
  }, [eligibility?.balanceCents, balanceCentsProp]);

  const payAmountCents = useMemo(() => {
    if (payMode === 'full') return balanceCents;
    const parsed = parseDollarsToCents(partialAmount);
    return parsed;
  }, [payMode, partialAmount, balanceCents]);

  const partialInvalid = payMode === 'partial' && (
    payAmountCents == null
    || payAmountCents < 1
    || payAmountCents > balanceCents
  );

  if (loading || eligibilityScope!==String(invoiceId) || !eligibility?.eligible) {
    return null;
  }

  const handlePay = async () => {
    if(submitGuard.current.isHeld || loading || eligibilityScope!==String(invoiceId) || !eligibility?.eligible)return;
    if (partialInvalid || !isMinorAmount(payAmountCents) || payAmountCents<=0 || payAmountCents>balanceCents) {
      toast.error(t('invoices.creditPayAmountInvalid', {
        defaultValue: 'Enter an amount greater than zero and no more than the balance due.',
      }));
      return;
    }
    if(!submitGuard.current.tryAcquire())return;
    const fingerprint=JSON.stringify([invoiceId,payAmountCents]);
    if(!requests.current.has(fingerprint))requests.current.set(fingerprint,
      typeof crypto!=='undefined'&&crypto.randomUUID?crypto.randomUUID():`invoice-credit-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    const idempotencyKey=requests.current.get(fingerprint);
    try {
      setPaying(true);
      const response=await invoicesApi.payInvoiceWithCredit(invoiceId, {
        idempotencyKey,
        amountCents: payAmountCents,
      });
      const updated=response?.data?.data?.invoice;
      if(response?.data?.success!==true)throw new Error(t('invoices.creditPayError'));
      requests.current.delete(fingerprint);
      const isPartial = updated?.status ? updated.status!=='paid' : true;
      toast.success(
        isPartial
          ? t('invoices.creditPayPartialSuccess')
          : t('invoices.creditPaySuccess'),
      );
      setPartialAmount('');
      setPayMode('full');
      await loadEligibility();
      onPaid?.();
    } catch (err) {
      const message =
        err?.response?.data?.error ||
        t('invoices.creditPayError');
      toast.error(message);
    } finally {
      submitGuard.current.release();setPaying(false);
    }
  };

  const ctaAmount = payMode === 'full' ? balanceCents : (payAmountCents || 0);
  const displayCurrency = eligibility?.currency || 'USD';

  return (
    <div className={`invoice-credit-pay ${className}`.trim()}>
      <p>{t('invoices.creditPayBody', {
        defaultValue: 'Pay with your OxSteed Credit wallet (full balance or a partial amount).',
      })}</p>

      <div className="invoice-credit-pay-modes" role="radiogroup" aria-label={t('invoices.creditPayModeAria')}>
        <label className="invoice-credit-pay-mode">
          <input
            type="radio"
            name={`credit-pay-mode-${invoiceId}`}
            checked={payMode === 'full'} disabled={paying}
            onChange={() => setPayMode('full')} data-track-private
          />
          <span>
            {t('invoices.creditPayFull', {
              amount: formatMoneyFromCents(balanceCents, i18n.language, displayCurrency),
              defaultValue: 'Pay full balance ({{amount}})',
            })}
          </span>
        </label>
        <label className="invoice-credit-pay-mode">
          <input
            type="radio"
            name={`credit-pay-mode-${invoiceId}`}
            checked={payMode === 'partial'} disabled={paying}
            onChange={() => setPayMode('partial')} data-track-private
          />
          <span>{t('invoices.creditPayPartial')}</span>
        </label>
      </div>

      {payMode === 'partial' && (
        <label className="invoice-credit-pay-partial-field">
          <span>{t('invoices.creditPayPartialLabel', {
            defaultValue: 'Amount ({{currency}})',
            currency: displayCurrency,
          })}</span>
          <input
            type="text"
            inputMode="decimal"
            value={partialAmount}
            disabled={paying}
            onChange={(event) => setPartialAmount(event.target.value)}
            placeholder={formatMoneyFromCents(Math.min(balanceCents, 1000), i18n.language, displayCurrency)}
            aria-invalid={partialInvalid}
          />
          <small>
            {t('invoices.creditPayPartialHint', {
              max: formatMoneyFromCents(balanceCents, i18n.language, displayCurrency),
              defaultValue: 'Maximum {{max}}',
            })}
          </small>
        </label>
      )}

      <button
        type="button"
        className="piv-button piv-button-primary invoice-credit-pay-btn"
        onClick={handlePay}
        disabled={paying || partialInvalid || !isMinorAmount(payAmountCents) || payAmountCents<=0 || payAmountCents>balanceCents} data-track-private
      >
        {paying ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Wallet size={16} aria-hidden="true" />}
        {paying
          ? t('invoices.creditPayProcessing')
          : t('invoices.creditPayCta', {
            amount: formatMoneyFromCents(ctaAmount, i18n.language, displayCurrency),
            defaultValue: 'Pay {{amount}} with OxSteed Credit',
          })}
      </button>
      <p className="invoice-credit-pay-note">
        {t('invoices.creditPayNote', {
          defaultValue: 'Credit payments settle on the same cycle as restaurant partners.',
        })}
      </p>
    </div>
  );
}

export function InvoiceCreditPaySignInPrompt({ className = '' }) {
  const { t } = useTranslation();
  return (
    <p className={className}>
      <Link to="/login" className="piv-button piv-button-secondary">
        {t('publicInvoice.loginToPayCredit')}
      </Link>
    </p>
  );
}
