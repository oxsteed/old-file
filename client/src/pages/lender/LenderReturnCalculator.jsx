import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { computeLenderInterestOnlyReturn } from '../../shared/lenderInterestOnlyReturn.js';
import { formatUsdCents, lenderInputClassName, LenderNotice } from './LenderShared';

function parseAmountToCents(text) {
  const cleaned = String(text || '').trim().replace(/[,\s$]/g, '');
  if (!cleaned) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  const cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return Number.isSafeInteger(cents) ? cents : null;
}

export default function LenderReturnCalculator({
  raise,
  amountText,
  onAmountTextChange,
  intervalMonths,
  onIntervalMonthsChange,
  interestStartDate,
  onInterestStartDateChange,
}) {
  const { t } = useTranslation();
  const principalCents = parseAmountToCents(amountText);
  const remaining = raise
    ? Number(raise.goal_cents) - Number(raise.funded_cents) - Number(raise.reserved_cents)
    : null;

  const result = useMemo(() => {
    if (!raise || principalCents == null) return null;
    return computeLenderInterestOnlyReturn({
      principalCents,
      annualRateBps: Number(raise.annual_rate_bps),
      termMonths: Number(raise.term_months),
      payoutIntervalMonths: Number(intervalMonths),
      interestStartDate,
      remainingRaiseCents: remaining,
      minimumSliceCents: raise.minimum_slice_cents != null ? Number(raise.minimum_slice_cents) : null,
    });
  }, [raise, principalCents, intervalMonths, interestStartDate, remaining]);

  return (
    <div className="flex flex-col gap-6">
      <LenderNotice tone="info">
        {t('lender.calculator.interestStartNotice')}
      </LenderNotice>
      <LenderNotice tone="warn">
        {t('lender.calculator.withdrawalNotice')}
      </LenderNotice>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium text-fg-gray-strong">{t('lender.calculator.amountLabel')}</span>
          <input
            className={`${lenderInputClassName} mt-2`}
            inputMode="decimal"
            value={amountText}
            onChange={(e) => onAmountTextChange(e.target.value)}
            aria-describedby="lender-amount-hint"
          />
          <span id="lender-amount-hint" className="mt-1 block text-xs text-fg-gray-muted">
            {t('lender.calculator.amountHint', {
              remaining: formatUsdCents(remaining),
              minimum: raise?.minimum_slice_cents ? formatUsdCents(raise.minimum_slice_cents) : t('lender.calculator.noMinimum'),
            })}
          </span>
        </label>
        <label className="block">
          <span className="text-sm font-medium text-fg-gray-strong">{t('lender.calculator.intervalLabel')}</span>
          <input
            className={`${lenderInputClassName} mt-2`}
            type="number"
            min={1}
            max={raise?.term_months || 600}
            value={intervalMonths}
            onChange={(e) => onIntervalMonthsChange(Number(e.target.value))}
          />
        </label>
        <label className="block md:col-span-2">
          <span className="text-sm font-medium text-fg-gray-strong">{t('lender.calculator.interestStartLabel')}</span>
          <input
            className={`${lenderInputClassName} mt-2`}
            type="date"
            value={interestStartDate}
            onChange={(e) => onInterestStartDateChange(e.target.value)}
          />
        </label>
      </div>

      {result && !result.ok ? (
        <LenderNotice tone="warn">{t(`lender.calculator.errors.${result.errors[0]}`, { defaultValue: result.errors[0] })}</LenderNotice>
      ) : null}

      {result?.ok ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5">
            <h3 className="text-base font-semibold text-fg-white">{t('lender.calculator.summaryTitle')}</h3>
            <dl className="mt-3 space-y-2 text-sm text-fg-gray">
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.paymentPerPayout')}</dt><dd>{formatUsdCents(result.schedule.paymentPerFullPeriodCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.payoutCount')}</dt><dd>{result.schedule.interestPayoutCount}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.totalInterest')}</dt><dd>{formatUsdCents(result.schedule.totalInterestCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.totalReturned')}</dt><dd>{formatUsdCents(result.schedule.totalReturnedCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.effectiveYield')}</dt><dd>{(result.schedule.effectiveAnnualYieldBps / 100).toFixed(2)}%</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.maturityDate')}</dt><dd>{result.schedule.maturityDate}</dd></div>
            </dl>
          </section>
          <section className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 p-5">
            <h3 className="text-base font-semibold text-fg-white">{t('lender.calculator.scheduleTitle')}</h3>
            <div className="mt-3 max-h-80 overflow-auto">
              <table className="w-full text-left text-sm text-fg-gray">
                <thead className="sticky top-0 bg-surf-gray-900 text-xs uppercase text-fg-gray-muted">
                  <tr>
                    <th className="py-2 pr-2">{t('lender.calculator.table.date')}</th>
                    <th className="py-2 pr-2">{t('lender.calculator.table.kind')}</th>
                    <th className="py-2 text-right">{t('lender.calculator.table.amount')}</th>
                  </tr>
                </thead>
                <tbody>
                  {result.schedule.payouts.map((row) => (
                    <tr key={`${row.sequence}-${row.kind}`} className="border-t border-line-gray-800">
                      <td className="py-2 pr-2">{row.paymentDate}</td>
                      <td className="py-2 pr-2">{t(`lender.calculator.kind.${row.kind}`)}</td>
                      <td className="py-2 text-right">{formatUsdCents(row.amountCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <MotionBars payouts={result.schedule.payouts} />
          </section>
        </div>
      ) : null}
    </div>
  );
}

function MotionBars({ payouts }) {
  const max = Math.max(...payouts.map((p) => p.amountCents), 1);
  return (
    <div className="mt-4 flex h-24 items-end gap-1" aria-hidden="true">
      {payouts.map((p) => {
        const barHeight = Math.max(8, Math.round((p.amountCents / max) * 96));
        return (
          <svg
            key={`bar-${p.sequence}-${p.kind}`}
            className="flex-1 text-fg-orange-muted/70"
            viewBox={`0 0 1 ${barHeight}`}
            preserveAspectRatio="none"
            role="img"
            aria-label={`${p.paymentDate}: ${p.amountCents}`}
          >
            <rect width="1" height={barHeight} className="fill-current" rx="0.15" />
          </svg>
        );
      })}
    </div>
  );
}