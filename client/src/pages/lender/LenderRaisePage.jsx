import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../hooks/useAuth';
import useAccessProjection from '../../hooks/useAccessProjection';
import PageShell from '../../components/PageShell';
import { lenderAccessFromProjection } from '../../utils/lender';
import NotFoundPage from '../NotFoundPage';
import { fundLenderRaise, getLenderRaise } from '../../api/lender';
import LenderReturnCalculator from './LenderReturnCalculator';
import { formatUsdCents, LenderNotice, lenderButtonClassName } from './LenderShared';
import LenderStripePayment from '../../components/lender/LenderStripePayment';
import LenderProofUpload from '../../components/lender/LenderProofUpload';

export default function LenderRaisePage() {
  const { id } = useParams();
  const { t } = useTranslation();
  const { user } = useAuth();
  const projection = useAccessProjection(user);
  const access = lenderAccessFromProjection(projection);
  const [raise, setRaise] = useState(null);
  const [amountText, setAmountText] = useState('100000');
  const [intervalMonths, setIntervalMonths] = useState(1);
  const [interestStartDate, setInterestStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState('card');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [pendingPayment, setPendingPayment] = useState(null);
  const [pendingCommitment, setPendingCommitment] = useState(null);

  useEffect(() => {
    if (!access.lenderEnabled || !access.canParticipate) return;
    getLenderRaise(id).then((data) => setRaise(data.raise)).catch(() => setRaise(null));
  }, [id, access.lenderEnabled, access.canParticipate]);

  const fund = async () => {
    setBusy(true);
    setMessage(null);
    setPendingPayment(null);
    setPendingCommitment(null);
    try {
      const amountCents = Math.round(Number(amountText.replace(/[^\d.]/g, '')) * 100);
      const result = await fundLenderRaise(
        id,
        { amountCents, payoutIntervalMonths: intervalMonths, paymentMethod },
        crypto.randomUUID(),
      );
      setPendingCommitment(result.commitment);
      if (paymentMethod === 'proof') {
        setMessage(t('lender.raise.proofNext'));
      } else if (result.payment?.clientSecret) {
        setPendingPayment(result.payment);
        setMessage(t('lender.raise.payNext'));
      } else {
        setMessage(t('lender.raise.fundReserved', { id: result.commitment?.id }));
      }
    } catch (e) {
      setMessage(e?.response?.data?.error || e.message);
    } finally {
      setBusy(false);
    }
  };

  // #69 (D-1560): a closed Lender page is absent, not explained.
  if (access.settled && !(access.lenderEnabled && access.canParticipate)) return <NotFoundPage />;

  if (!raise) {
    return (
      <PageShell>
        <p className="px-4 py-16 text-sm text-fg-gray-muted">{t('lender.common.loading')}</p>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="mx-auto max-w-6xl px-4 py-8">
        <h1 className="text-2xl font-bold text-fg-white">{raise.title}</h1>
        <p className="mt-2 text-sm text-fg-gray-muted">
          {t('lender.raise.terms', {
            rate: (Number(raise.annual_rate_bps) / 100).toFixed(2),
            term: raise.term_months,
            goal: formatUsdCents(raise.goal_cents),
          })}
        </p>

        <div className="mt-6">
          <LenderReturnCalculator
            raise={raise}
            amountText={amountText}
            onAmountTextChange={setAmountText}
            intervalMonths={intervalMonths}
            onIntervalMonthsChange={setIntervalMonths}
            interestStartDate={interestStartDate}
            onInterestStartDateChange={setInterestStartDate}
          />
        </div>

        <section className="mt-8 rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5">
          <h2 className="text-base font-semibold text-fg-white">{t('lender.raise.fundTitle')}</h2>
          <LenderNotice tone="info">{t('lender.raise.fundNotice')}</LenderNotice>
          <label className="mt-4 block text-sm text-fg-gray-strong">
            {t('lender.raise.paymentMethod')}
            <select className="mt-2 w-full max-w-xs rounded-lg border border-line-gray-600 bg-surf-gray-800 px-3 py-2 text-fg-white" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
              <option value="card">{t('lender.raise.methods.card')}</option>
              <option value="ach">{t('lender.raise.methods.ach')}</option>
              <option value="proof">{t('lender.raise.methods.proof')}</option>
            </select>
          </label>
          {!pendingCommitment ? (
            <button type="button" className={`${lenderButtonClassName} mt-4`} disabled={busy || raise.status !== 'open'} onClick={fund}>
              {busy ? t('lender.common.loading') : t('lender.raise.reserveSlice')}
            </button>
          ) : null}
          {message ? <p className="mt-3 text-sm text-fg-gray" role="status">{message}</p> : null}
          {pendingPayment?.clientSecret ? (
            <LenderStripePayment
              clientSecret={pendingPayment.clientSecret}
              onComplete={() => setMessage(t('lender.payment.success'))}
              onError={(err) => setMessage(err)}
            />
          ) : null}
          {pendingCommitment && paymentMethod === 'proof' ? (
            <LenderProofUpload
              commitmentId={pendingCommitment.id}
              onSubmitted={() => setMessage(t('lender.proof.submitted'))}
              onError={(err) => setMessage(err)}
            />
          ) : null}
        </section>
      </div>
    </PageShell>
  );
}