import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { computeLenderInterestOnlyReturn } from '../../shared/lenderInterestOnlyReturn.js';
import { formatUsdCents, lenderInputClassName, LenderNotice, parseLenderUsdCents, lenderRemaining, lenderScheduleInputs } from './LenderShared';

export default function LenderReturnCalculator({
  raise,
  amountText,
  onAmountTextChange,
  intervalMonths,
  onIntervalMonthsChange,
  interestStartDate,
  onInterestStartDateChange,
  disabled=false,
}) {
  const { t } = useTranslation();
  const principalCents=parseLenderUsdCents(amountText);
  const remaining=lenderRemaining(raise);
  const inputs=lenderScheduleInputs(raise,principalCents,intervalMonths,interestStartDate);
  const result=useMemo(()=>inputs&&principalCents!==null?computeLenderInterestOnlyReturn(inputs):null,[raise,principalCents,intervalMonths,interestStartDate,remaining]);
  return (
    <div className="lender-stack">
      <LenderNotice>{t('lender.calculator.illustrationNotice')}</LenderNotice>
      <LenderNotice tone="info">
        {t('lender.calculator.interestStartNotice')}
      </LenderNotice>
      <LenderNotice tone="warn">
        {t('lender.calculator.withdrawalNotice')}
      </LenderNotice>

      <div className="lender-card grid gap-4 md:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium">{t('lender.calculator.amountLabel')}</span>
          <input
            className={`${lenderInputClassName} mt-2`}
            inputMode="decimal" disabled={disabled} placeholder="1000.00"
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
          <span className="text-sm font-medium">{t('lender.calculator.intervalLabel')}</span>
          <input
            className={`${lenderInputClassName} mt-2`}
            type="number"
            min={1}
            max={Math.min(Number(raise?.term_months)||120,120)} disabled={disabled}
            value={intervalMonths}
            onChange={(e) => onIntervalMonthsChange(e.target.value)}
          />
        </label>
        <label className="block md:col-span-2">
          <span className="text-sm font-medium">{t('lender.calculator.interestStartLabel')}</span>
          <input
            className={`${lenderInputClassName} mt-2`}
            type="date" disabled={disabled}
            value={interestStartDate}
            onChange={(e) => onInterestStartDateChange(e.target.value)}
          />
        </label>
      </div>

      {amountText.trim()&&principalCents===null?<LenderNotice tone="warn">{t('lender.calculator.errors.invalid_principal')}</LenderNotice>:null}
      {!inputs?<LenderNotice tone="warn">{t('lender.calculator.invalidTerms')}</LenderNotice>:null}
      {result && !result.ok ? (
        <LenderNotice tone="warn">{t(`lender.calculator.errors.${result.errors[0]}`, { defaultValue: result.errors[0] })}</LenderNotice>
      ) : null}

      {result?.ok ? (
        <div className="lender-grid">
          <section className="lender-card">
            <h3 className="">{t('lender.calculator.summaryTitle')}</h3>
            <dl className="lender-terms">
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.paymentPerPayout')}</dt><dd>{formatUsdCents(result.schedule.paymentPerFullPeriodCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.payoutCount')}</dt><dd>{result.schedule.interestPayoutCount}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.totalInterest')}</dt><dd>{formatUsdCents(result.schedule.totalInterestCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.totalReturned')}</dt><dd>{formatUsdCents(result.schedule.totalReturnedCents)}</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.effectiveYield')}</dt><dd>{(result.schedule.effectiveAnnualYieldBps / 100).toFixed(2)}%</dd></div>
              <div className="flex justify-between gap-3"><dt>{t('lender.calculator.maturityDate')}</dt><dd>{result.schedule.maturityDate}</dd></div>
            </dl>
          </section>
          <section className="lender-card">
            <h3 className="">{t('lender.calculator.scheduleTitle')}</h3>
            <div className="mt-3 max-h-80 overflow-auto">
              <table className="lender-table">
                <thead className="text-xs uppercase">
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
        const barHeight = Math.max(0, Math.round((p.amountCents / max) * 96));
        return (
          <svg
            key={`bar-${p.sequence}-${p.kind}`}
            className="flex-1 text-fg-orange-muted/70"
            viewBox="0 0 1 96"
            preserveAspectRatio="none"
            role="img"
            aria-label={`${p.paymentDate}: ${p.amountCents}`}
          >
            <rect width="1" height={barHeight} y={96-barHeight} className="fill-current" rx="0.15" />
          </svg>
        );
      })}
    </div>
  );
}