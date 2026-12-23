import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { loadStripe } from '@stripe/stripe-js';
import {
  completeLenderBankSession,
  getLenderAgreement,
  linkLenderBank,
  requestLenderWithdrawal,
  signLenderAgreement,
  startLenderBankSession,
} from '../../api/lender';
import { LenderNotice } from '../../pages/lender/LenderShared';

export default function LenderSetupPanel({ positions = [], onRefresh }) {
  const { t } = useTranslation();
  const [bankLastFour, setBankLastFour] = useState('');
  const [bankLabel, setBankLabel] = useState('');
  const [withdrawCommitment, setWithdrawCommitment] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawKind, setWithdrawKind] = useState('early');
  const [message, setMessage] = useState(null);
  const [busy, setBusy] = useState(null);

  const run = async (key, fn) => {
    setBusy(key);
    setMessage(null);
    try {
      await fn();
      setMessage({ ok: true, text: t('lender.setup.saved') });
      onRefresh?.();
    } catch (e) {
      setMessage({ ok: false, text: e?.response?.data?.error || e.message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {message ? (
        <LenderNotice tone={message.ok ? 'info' : 'warn'}>{message.text}</LenderNotice>
      ) : null}

      <section className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5">
        <h2 className="text-base font-semibold text-fg-white">{t('lender.setup.agreementTitle')}</h2>
        <p className="mt-2 text-sm text-fg-gray-muted">{t('lender.setup.agreementIntro')}</p>
        <button
          type="button"
          className="mt-4 rounded-lg border border-line-orange-500/85 px-4 py-2 text-sm text-fg-orange-strong hover:bg-orange-500/10 disabled:opacity-85"
          disabled={busy === 'agreement'}
          onClick={() => run('agreement', async () => {
            const { agreement } = await getLenderAgreement();
            await signLenderAgreement({ agreementVersion: agreement.version, documentHash: agreement.documentHash });
          })}
        >
          {t('lender.setup.agreementSign')}
        </button>
      </section>

      <section className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5">
        <h2 className="text-base font-semibold text-fg-white">{t('lender.setup.bankTitle')}</h2>
        <p className="mt-2 text-sm text-fg-gray-muted">{t('lender.setup.bankIntro')}</p>
        <label className="mt-3 block text-sm text-fg-gray-strong">
          {t('lender.setup.bankLabel')}
          <input
            className="mt-1 w-full rounded-lg border border-line-gray-600 bg-surf-gray-800 px-3 py-2 text-fg-white"
            value={bankLabel}
            onChange={(e) => setBankLabel(e.target.value)}
          />
        </label>
        <label className="mt-3 block text-sm text-fg-gray-strong">
          {t('lender.setup.bankLastFour')}
          <input
            className="mt-1 w-full max-w-[8rem] rounded-lg border border-line-gray-600 bg-surf-gray-800 px-3 py-2 text-fg-white"
            inputMode="numeric"
            maxLength={4}
            pattern="\d{4}"
            value={bankLastFour}
            onChange={(e) => setBankLastFour(e.target.value.replace(/\D/g, '').slice(0, 4))}
          />
        </label>
        {import.meta.env?.VITE_STRIPE_PUBLISHABLE_KEY ? (
          <button
            type="button"
            className="mt-4 rounded-lg border border-line-orange-500/85 px-4 py-2 text-sm text-fg-orange-strong hover:bg-orange-500/10 disabled:opacity-85"
            disabled={busy === 'bank'}
            onClick={() => run('bank', async () => {
              const { clientSecret, sessionId } = await startLenderBankSession();
              const stripe = await loadStripe(import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY);
              if (!stripe) throw new Error(t('lender.payment.stripeUnavailable'));
              await stripe.collectFinancialConnectionsAccounts({ clientSecret });
              await completeLenderBankSession(sessionId);
            })}
          >
            {t('lender.setup.bankStripeLink')}
          </button>
        ) : (
          <button
            type="button"
            className="mt-4 rounded-lg border border-line-orange-500/85 px-4 py-2 text-sm text-fg-orange-strong hover:bg-orange-500/10 disabled:opacity-85"
            disabled={busy === 'bank' || bankLastFour.length !== 4}
            onClick={() => run('bank', () => linkLenderBank({ label: bankLabel, lastFour: bankLastFour }))}
          >
            {t('lender.setup.bankLink')}
          </button>
        )}
      </section>

      <section className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5 lg:col-span-2">
        <h2 className="text-base font-semibold text-fg-white">{t('lender.setup.withdrawalTitle')}</h2>
        <p className="mt-2 text-sm text-fg-gray-muted">{t('lender.setup.withdrawalIntro')}</p>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <label className="block text-sm text-fg-gray-strong">
            {t('lender.setup.withdrawalPosition')}
            <select
              className="mt-1 w-full rounded-lg border border-line-gray-600 bg-surf-gray-800 px-3 py-2 text-fg-white"
              value={withdrawCommitment}
              onChange={(e) => setWithdrawCommitment(e.target.value)}
            >
              <option value="">{t('lender.setup.withdrawalPick')}</option>
              {positions.filter((p) => p.status === 'active').map((p) => (
                <option key={p.commitment_id} value={p.commitment_id}>{p.raise_title}</option>
              ))}
            </select>
          </label>
          <label className="block text-sm text-fg-gray-strong">
            {t('lender.setup.withdrawalKind')}
            <select
              className="mt-1 w-full rounded-lg border border-line-gray-600 bg-surf-gray-800 px-3 py-2 text-fg-white"
              value={withdrawKind}
              onChange={(e) => setWithdrawKind(e.target.value)}
            >
              <option value="early">{t('lender.setup.withdrawalEarly')}</option>
              <option value="maturity">{t('lender.setup.withdrawalMaturity')}</option>
            </select>
          </label>
          <label className="block text-sm text-fg-gray-strong">
            {t('lender.setup.withdrawalAmount')}
            <input
              className="mt-1 w-full rounded-lg border border-line-gray-600 bg-surf-gray-800 px-3 py-2 text-fg-white"
              inputMode="decimal"
              value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(e.target.value)}
              placeholder="1000"
            />
          </label>
        </div>
        <button
          type="button"
          className="mt-4 rounded-lg border border-line-orange-500/85 px-4 py-2 text-sm text-fg-orange-strong hover:bg-orange-500/10 disabled:opacity-85"
          disabled={busy === 'withdraw' || !withdrawCommitment}
          onClick={() => run('withdraw', () => {
            const amountCents = Math.round(Number(withdrawAmount) * 100);
            return requestLenderWithdrawal({
              commitmentId: withdrawCommitment,
              kind: withdrawKind,
              amountCents,
            }, crypto.randomUUID());
          })}
        >
          {t('lender.setup.withdrawalSubmit')}
        </button>
      </section>
    </div>
  );
}