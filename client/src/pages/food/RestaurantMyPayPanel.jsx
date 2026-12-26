// My pay — Phase 3 Track B. The employee's own pay for a period
// (hours by tier, wages, premiums, tips, total) and their pay stubs.
// A stub renders only from a FINALIZED (or paid) pay run's frozen
// lines: draft runs never appear in the list, so what the worker sees
// is the pay that was actually approved, not a work in progress.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getMyPay, getMyPayStub, listMyPayStubs } from '../../api/restaurants';
import { apiErrorMessage, formatMinorUnits } from './foodShared';
import {
  EpRow, formatPortalDay, periodOptionsFromStubs, periodRangeForKey,
} from './RestaurantEmployeePortalShared';
import EmployedByRestaurant from './EmployedByRestaurant';
import '../../styles/FoodExperience.css';
import '../../styles/FoodWorkforceExperience.css';
import './PersonalWorkforcePanels.css';

export default function RestaurantMyPayPanel({ restaurant }) {
  const { t, i18n } = useTranslation();
  const restaurantId = restaurant?.id;
  const [periodKey, setPeriodKey] = useState('current');
  const [pay, setPay] = useState(null);
  const [stubs, setStubs] = useState([]);
  const [stubsError, setStubsError] = useState('');
  const [stubsLoaded, setStubsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedStubId, setSelectedStubId] = useState(null);
  const [stub, setStub] = useState(null);
  const [stubLoading, setStubLoading] = useState(false);
  const [stubError, setStubError] = useState('');
  const [showAllStubs, setShowAllStubs] = useState(false);

  const loadSequence = useRef(0);
  const stubSequence = useRef(0);
  useEffect(() => () => { stubSequence.current++; }, [restaurantId]);
  const options = periodOptionsFromStubs(stubs);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError('');
    try {
      const { from, to } = periodRangeForKey(options, periodKey);
      // allSettled: a stubs failure must not blank the pay summary.
      const [mineResult, stubResult] = await Promise.allSettled([
        getMyPay(restaurantId, { from, to }),
        listMyPayStubs(restaurantId),
      ]);
      if (sequence !== loadSequence.current) return;
      if (mineResult.status === 'fulfilled') setPay(mineResult.value);
      else setError(apiErrorMessage(mineResult.reason, t('food.employeePortal.shared.loadError')));
      if (stubResult.status === 'fulfilled') {
        const rows = Array.isArray(stubResult.value) ? stubResult.value : [];
        setStubs(rows);
        setStubsLoaded(true);
        setStubsError('');
        if (periodKey !== 'current' && !periodOptionsFromStubs(rows).some((o) => o.key === periodKey)) {
          setPeriodKey('current');
        }
      } else {
        setStubsError(apiErrorMessage(stubResult.reason, t('food.employeePortal.shared.loadError')));
      }
    } catch (err) {
      if (sequence === loadSequence.current) setError(apiErrorMessage(err, t('food.employeePortal.shared.loadError')));
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
    // Period options depend on the stubs list; reloading when the
    // selected period changes keeps the summary in step with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restaurantId, periodKey]);

  useEffect(() => { load(); return () => { loadSequence.current++; }; }, [load]);

  const openStub = async (payRunId) => {
    const sequence = ++stubSequence.current;
    setSelectedStubId(payRunId);
    setStub(null);
    setStubError('');
    setStubLoading(true);
    try {
      const result = await getMyPayStub(restaurantId, payRunId);
      if (sequence === stubSequence.current) setStub(result);
    } catch (err) {
      if (sequence === stubSequence.current) setStubError(apiErrorMessage(err, t('food.employeePortal.shared.loadError')));
    } finally {
      if (sequence === stubSequence.current) setStubLoading(false);
    }
  };

  const { from, to } = periodRangeForKey(options, periodKey);
  const rangeLabel = pay
    ? `${formatPortalDay(pay.from_date, i18n.language)} - ${formatPortalDay(pay.to_date, i18n.language)}`
    : `${formatPortalDay(from, i18n.language)} - ${formatPortalDay(to, i18n.language)}`;
  // D-2336: unknown amounts read as unknown, never as zero.
  const money = (cents, code = pay?.currency) => {
    if (cents == null || !Number.isFinite(Number(cents))) return t('food.employeePortal.myPay.unknownValue');
    if (!/^[A-Z]{3}$/i.test(String(code || ''))) {
      return t('customerWorkspace.unknownCurrency', { value: new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 }).format(Number(cents)) });
    }
    return formatMinorUnits(cents, code, i18n.language);
  };
  // The employee-scoped detail contains the finalized run's currency; the
  // summary list deliberately omits it. Never borrow today's currency.
  const stubCurrency = stub?.pay_run?.totals?.currency || null;
  const stubMoney = (cents) => money(cents, stubCurrency);
  const comparisonCurrency = Number(stub?.pay_run?.id) === Number(pay?.final_comparison?.pay_run_id) ? stubCurrency : null;
  const hours = (value) => value == null || !Number.isFinite(Number(value))
    ? t('food.employeePortal.myPay.unknownValue')
    : new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 }).format(Number(value));
  const employee = pay?.employee || null;

  return (
    <div className="ep-panel food-experience food-experience--workforce personal-workforce personal-workforce--pay">
      <h2 className="food-workforce-heading">{t('food.employeePortal.tabs.mypay')}</h2>
      <div className="ep-period-card food-workforce-panel">
      <label className="ep-field">
        <span>{t('food.employeePortal.shared.period')}</span>
        <select value={periodKey} onChange={(event) => { setPay(null); setPeriodKey(event.target.value); }}>
          {options.map((option) => (
            <option key={option.key} value={option.key}>
              {option.key === 'current'
                ? t('food.employeePortal.shared.currentPeriod')
                : `${formatPortalDay(option.from, i18n.language)} - ${formatPortalDay(option.to, i18n.language)}`}
            </option>
          ))}
        </select>
      </label>
      <p className="ep-period-label">{rangeLabel}</p>
      <p className="ep-note">
        {periodKey === 'current'
          ? t('food.employeePortal.shared.currentPeriodNote')
          : t('food.employeePortal.shared.stubPeriodNote')}
      </p>

      </div>
      {loading ? (
        <p className="ep-empty" role="status">{t('food.common.loading')}</p>
      ) : error ? (
        <p className="ep-empty" role="alert">
          {error}{' '}
          <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={load}>
            {t('food.common.retry')}
          </button>
        </p>
      ) : !employee ? (
        <p className="ep-empty">{t('food.employeePortal.myPay.noPay')}</p>
      ) : (
        <section className="ep-section food-workforce-panel ep-pay-estimate">
          <div className="ep-finance-hero">
            <div><span className="food-workforce-status" data-tone="info">{t('food.employeePortal.myPay.estimateLabel')}</span>
              <h2>{t('food.employeePortal.myPay.totalPay')}</h2><strong>{money(employee.total_pay_cents)}</strong>
            </div>
            {pay?.currency && <span className="ep-currency-tag">{pay.currency}</span>}
          </div>
          <p className="ep-note">{t('food.employeePortal.myPay.estimateNote')}</p>
          <div className="ep-finance-groups">
          <div className="ep-finance-group">
          <EpRow
            label={t('food.employeePortal.myPay.hourlyRate')}
            value={pay?.transparency?.hourly_wage_cents == null
              ? t('food.employeePortal.myPay.rateUnknown')
              : money(pay.transparency.hourly_wage_cents)}
          />
          {pay?.transparency?.scheduled_hours != null && (
            <EpRow label={t('food.employeePortal.myPay.scheduledHours')} value={hours(pay.transparency.scheduled_hours)} />
          )}
          <EpRow label={t('food.employeePortal.myPay.hours')} value={hours(employee.hours)} />
          <EpRow label={t('food.employeePortal.myPay.regularHours')} value={hours(employee.regular_hours)} />
          <EpRow label={t('food.employeePortal.myPay.overtimeHours')} value={hours(employee.overtime_hours)} />
          <EpRow label={t('food.employeePortal.myPay.doubletimeHours')} value={hours(employee.doubletime_hours)} />
          </div><div className="ep-finance-group">
          <EpRow label={t('food.employeePortal.myPay.regularWages')} value={money(employee.regular_wages_cents)} />
          <EpRow label={t('food.employeePortal.myPay.overtimeWages')} value={money(employee.overtime_wages_cents)} />
          <EpRow label={t('food.employeePortal.myPay.doubletimeWages')} value={money(employee.doubletime_wages_cents)} />
          <EpRow label={t('food.employeePortal.myPay.mealBreakPremium')} value={money(employee.meal_break_premium_cents)} />
          <EpRow label={t('food.employeePortal.myPay.predictabilityPremium')} value={money(employee.predictability_premium_cents)} />
          </div><div className="ep-finance-group">
          <EpRow label={t('food.employeePortal.myPay.grossTips')} value={money(employee.gross_tips_cents)} />
          <EpRow label={t('food.employeePortal.myPay.tipOut')} value={money(employee.tip_out_cents)} />
          <EpRow label={t('food.employeePortal.myPay.tipIn')} value={money(employee.tip_in_cents)} />
          <EpRow label={t('food.employeePortal.myPay.netTips')} value={money(employee.net_tips_cents)} />
          {Object.entries(employee.tips_by_currency || {}).filter(([code]) => code !== pay?.currency).map(([code, bucket]) => (
            <EpRow key={code} label={t('food.employeePortal.myPay.netTipsInCurrency', { currency: code })} value={money(bucket.net_tips_cents, code)} />
          ))}
          </div></div>
          {pay?.tip_pool_formula && (
            <>
              <h3>{t('food.employeePortal.myPay.tipPoolTitle')}</h3>
              {!pay.tip_pool_formula.pooling_enabled && (
                <p className="ep-note">{t('food.employeePortal.myPay.tipPoolOff')}</p>
              )}
              <ul className="ep-list">
                {(pay.tip_pool_formula.rules || []).map((rule, index) => (
                  <li key={`${rule.target_type}-${rule.target_key || index}`} className="ep-list-row">
                    {t('food.employeePortal.myPay.tipPoolRule', {
                      percent: hours(Number(rule.percent_bps) / 100),
                      target: rule.target_type === 'pool'
                        ? t('food.employeePortal.myPay.tipPoolTargetPool')
                        : rule.target_key,
                      basis: t(`food.employeePortal.myPay.basis${rule.weight_basis === 'hours' ? 'Hours' : rule.weight_basis === 'gross_tips' ? 'GrossTips' : 'Equal'}`),
                    })}
                  </li>
                ))}
              </ul>
            </>
          )}
          {pay?.final_comparison && (
            <>
              <h3>{t('food.employeePortal.myPay.estimateFinalTitle')}</h3>
              {pay.final_comparison.available ? (
                <>
                  <p className="ep-note">{t('food.employeePortal.myPay.estimateFinalNote')}</p>
                  <ul className="ep-list">
                    {(pay.final_comparison.lines || []).filter((line) => line.difference !== 0).map((line) => (
                      <li key={line.key} className="ep-list-row">
                        <span>{t(`food.employeePortal.myPay.${line.key.replace(/_cents$/, '').replace(/_([a-z])/g, (_, c) => c.toUpperCase())}`)}</span>
                        <span>
                          {t('food.employeePortal.myPay.estimateLabel')}: {line.kind === 'money' ? money(line.estimate) : hours(line.estimate)}
                          {' · '}{t('food.employeePortal.myPay.finalLabel')}: {line.kind === 'money' ? money(line.final, comparisonCurrency) : hours(line.final)}
                          {' · '}{t('food.employeePortal.myPay.differenceLabel')}: {line.kind === 'money' ? money(line.difference, comparisonCurrency && comparisonCurrency === pay?.currency ? comparisonCurrency : null) : hours(line.difference)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="ep-note">{t('food.employeePortal.myPay.noFinal')}</p>
              )}
            </>
          )}
          {(pay?.transparency?.unknowns || []).length > 0 && (
            <>
              <h3>{t('food.employeePortal.myPay.unknownTitle')}</h3>
              <ul className="ep-list">
                {pay.transparency.unknowns.map((code) => (
                  <li key={code} className="ep-list-row">
                    {t(`food.employeePortal.myPay.unknown.${code}`)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      <section className="ep-section food-workforce-panel ep-pay-stubs">
        <h2>{t('food.employeePortal.myPay.stubsTitle')}{stubsLoaded ? ` (${stubs.length})` : ''}</h2>
        {stubsError && <p className="ep-empty" role="alert">{stubsError}</p>}
        {stubsLoaded && stubs.length === 0 ? (
          <p className="ep-empty">{t('food.employeePortal.myPay.noStubs')}</p>
        ) : (
          <ul className="ep-list">
            {(showAllStubs ? stubs : stubs.slice(0, 10)).map((row) => (
              <li key={row.pay_run_id} className="ep-list-row ep-pay-stub-row">
                <div className="ep-record-main">
                  <strong>{formatPortalDay(row.period_from, i18n.language)} - {formatPortalDay(row.period_to, i18n.language)}</strong>
                  <span className="food-workforce-status" data-tone={row.status === 'paid' ? 'ok' : 'info'}>
                    {row.status === 'paid' ? t('food.employeePortal.myPay.statusPaid') : row.status === 'finalized' ? t('food.employeePortal.myPay.statusFinalized') : row.status}
                  </span>
                  <span className="ep-stub-amount">{money(row.total_pay_cents, row.currency_code || row.currency || null)}</span>
                </div>
                <button
                  type="button"
                  className="fd-btn fd-btn-secondary fd-btn-sm"
                  onClick={() => openStub(row.pay_run_id)}
                >
                  {t('food.employeePortal.myPay.viewStub')}
                </button>
              </li>
            ))}
          </ul>
        )}
        {stubs.length > 10 && (
          <div>
            <button
              type="button"
              className="fd-btn fd-btn-sm fd-btn-secondary"
              onClick={() => setShowAllStubs((value) => !value)}
            >
              {showAllStubs
                ? t('food.employeePortal.shared.showFewer')
                : t('food.employeePortal.shared.showAll', { count: stubs.length })}
            </button>
          </div>
        )}
      </section>

      {selectedStubId != null && (
        <section className="ep-section food-workforce-panel ep-pay-stub-detail" aria-label={t('food.employeePortal.myPay.stubTitle')}>
          <h2>{t('food.employeePortal.myPay.stubTitle')}</h2>
          {stubLoading ? (
            <p className="ep-empty" role="status">{t('food.common.loading')}</p>
          ) : stubError ? (
            <p className="ep-empty" role="alert">{stubError}</p>
          ) : stub ? (
            <>
              <p className="ep-period-label">{restaurant?.display_name}</p>
              <p className="ep-period-label">
                {formatPortalDay(stub.pay_run.period_from, i18n.language)} - {formatPortalDay(stub.pay_run.period_to, i18n.language)}
              </p>
              <div className="ep-finance-hero">
                <div><span className="food-workforce-status" data-tone={stub.pay_run.status === 'paid' ? 'ok' : 'info'}>
                  {stub.pay_run.status === 'paid' ? t('food.employeePortal.myPay.statusPaid') : stub.pay_run.status === 'finalized' ? t('food.employeePortal.myPay.statusFinalized') : stub.pay_run.status}
                </span><h3>{t('food.employeePortal.myPay.totalPay')}</h3><strong>{stubMoney(stub.line.total_pay_cents)}</strong></div>
                {stubCurrency && <span className="ep-currency-tag">{stubCurrency}</span>}
              </div>
              {stub.pay_run.finalized_at && (
                <p className="ep-note">
                  {t('food.employeePortal.myPay.finalizedOn', { date: formatPortalDay(stub.pay_run.finalized_at, i18n.language) })}
                </p>
              )}
              <EpRow label={t('food.employeePortal.myPay.regularHours')} value={hours(stub.line.regular_hours)} />
              <EpRow label={t('food.employeePortal.myPay.overtimeHours')} value={hours(stub.line.overtime_hours)} />
              <EpRow label={t('food.employeePortal.myPay.doubletimeHours')} value={hours(stub.line.doubletime_hours)} />
              <EpRow label={t('food.employeePortal.myPay.regularWages')} value={stubMoney(stub.line.regular_wages_cents)} />
              <EpRow label={t('food.employeePortal.myPay.overtimeWages')} value={stubMoney(stub.line.overtime_wages_cents)} />
              <EpRow label={t('food.employeePortal.myPay.doubletimeWages')} value={stubMoney(stub.line.doubletime_wages_cents)} />
              <EpRow label={t('food.employeePortal.myPay.mealBreakPremium')} value={stubMoney(stub.line.meal_break_premium_cents)} />
              <EpRow label={t('food.employeePortal.myPay.predictabilityPremium')} value={stubMoney(stub.line.predictability_premium_cents)} />
              <EpRow label={t('food.employeePortal.myPay.grossTips')} value={stubMoney(stub.line.gross_tips_cents)} />
              <EpRow label={t('food.employeePortal.myPay.tipOut')} value={stubMoney(stub.line.tip_out_cents)} />
              <EpRow label={t('food.employeePortal.myPay.tipIn')} value={stubMoney(stub.line.tip_in_cents)} />
              <EpRow label={t('food.employeePortal.myPay.netTips')} value={stubMoney(stub.line.net_tips_cents)} />
              <EmployedByRestaurant restaurantName={restaurant?.display_name} />
            </>
          ) : null}
        </section>
      )}
      <EmployedByRestaurant restaurantName={restaurant?.display_name} />
    </div>
  );
}
