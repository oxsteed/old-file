// My tips — Phase 3 Track B. The employee's own tips for a period
// (gross, tip-out, tip-in, net, per currency), their declared cash
// tips with the manager-review state, and the self-declare form. A
// declaration enters review as pending and counts toward pay only
// after a manager confirms it; the panel says so next to the form
// instead of letting a pending amount read as paid.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { declareMyCashTip, getMyTips, listMyPayStubs } from '../../api/restaurants';
import { apiErrorMessage, formatMinorUnits, majorToMinorUnits, minorUnitDecimals } from './foodShared';
import {
  EpRow, formatPortalDay, periodOptionsFromStubs,
  periodRangeForKey, todayIso,
} from './RestaurantEmployeePortalShared';
import EmployedByRestaurant from './EmployedByRestaurant';
import '../../styles/FoodExperience.css';
import '../../styles/FoodWorkforceExperience.css';
import './PersonalWorkforcePanels.css';

export default function RestaurantMyTipsPanel({ restaurant }) {
  const { t, i18n } = useTranslation();
  const restaurantId = restaurant?.id;
  const currency = restaurant?.currency_code || 'USD';
  const [periodKey, setPeriodKey] = useState('current');
  const [tips, setTips] = useState(null);
  const [stubs, setStubs] = useState([]);
  const [stubsError, setStubsError] = useState('');
  const [stubsLoaded, setStubsLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ amount: '', date: todayIso(), note: '' });
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState('');
  const [showAllDeclared, setShowAllDeclared] = useState(false);

  const loadSequence = useRef(0);
  const options = periodOptionsFromStubs(stubs);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError('');
    try {
      const { from, to } = periodRangeForKey(options, periodKey);
      const [mineResult, stubResult] = await Promise.allSettled([
        getMyTips(restaurantId, { from, to }),
        listMyPayStubs(restaurantId),
      ]);
      if (sequence !== loadSequence.current) return;
      if (mineResult.status === 'fulfilled') setTips(mineResult.value);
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

  const submitDeclaration = async (event) => {
    event.preventDefault();
    const amountCents = majorToMinorUnits(form.amount, currency);
    if (amountCents == null || !form.date) {
      setError(t('food.employeePortal.myTips.declareInvalid'));
      return;
    }
    setSubmitting(true);
    setNotice('');
    setError('');
    try {
      await declareMyCashTip(restaurantId, {
        amountCents,
        date: form.date,
        note: form.note.trim() || undefined,
        idempotencyKey: `portal-${crypto.randomUUID()}`,
      });
      setForm({ amount: '', date: todayIso(), note: '' });
      setNotice(t('food.employeePortal.myTips.declareSuccess'));
      await load();
    } catch (err) {
      setError(apiErrorMessage(err, t('food.employeePortal.myTips.declareError')));
    } finally {
      setSubmitting(false);
    }
  };

  const { from, to } = periodRangeForKey(options, periodKey);
  const rangeLabel = tips
    ? `${formatPortalDay(tips.from_date, i18n.language)} - ${formatPortalDay(tips.to_date, i18n.language)}`
    : `${formatPortalDay(from, i18n.language)} - ${formatPortalDay(to, i18n.language)}`;
  const money = (cents, code) => {
    if (cents == null || !Number.isFinite(Number(cents))) return t('food.employeePortal.myPay.unknownValue');
    if (!/^[A-Z]{3}$/i.test(String(code || ''))) {
      return t('customerWorkspace.unknownCurrency', { value: new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 0 }).format(Number(cents)) });
    }
    return formatMinorUnits(cents, code, i18n.language);
  };

  return (
    <div className="ep-panel food-experience food-experience--workforce personal-workforce personal-workforce--tips">
      <h2 className="food-workforce-heading">{t('food.employeePortal.tabs.mytips')}</h2>
      <div className="ep-period-card food-workforce-panel">
      <label className="ep-field">
        <span>{t('food.employeePortal.shared.period')}</span>
        <select value={periodKey} onChange={(event) => { setTips(null); setPeriodKey(event.target.value); }}>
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
      {stubsError && <p className="ep-empty" role="alert">{stubsError}</p>}
      {loading ? (
        <p className="ep-empty" role="status">{t('food.common.loading')}</p>
      ) : error ? (
        <p className="ep-empty" role="alert">
          {error}{' '}
          <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={load}>
            {t('food.common.retry')}
          </button>
        </p>
      ) : (
        <>
          {(tips?.currencies || []).length === 0 ? (
            <p className="ep-empty">{t('food.employeePortal.myTips.noTips')}</p>
          ) : (
            (tips.currencies || []).map((bucket) => (
              <section className="ep-section food-workforce-panel ep-tip-bucket" key={bucket.currency} aria-label={bucket.currency}>
                <div className="ep-finance-hero"><div><h2>{t('food.employeePortal.myTips.netTips')}</h2>
                  <strong>{money(bucket.net_tips_cents, bucket.currency)}</strong></div>
                  <span className="ep-currency-tag">{bucket.currency}</span>
                </div>
                <EpRow label={t('food.employeePortal.myTips.grossTips')} value={money(bucket.gross_tips_cents, bucket.currency)} />
                <EpRow label={t('food.employeePortal.myTips.tipOut')} value={money(bucket.tip_out_cents, bucket.currency)} />
                <EpRow label={t('food.employeePortal.myTips.tipIn')} value={money(bucket.tip_in_cents, bucket.currency)} />
              </section>
            ))
          )}

          <section className="ep-section food-workforce-panel">
            <h2>
              {t('food.employeePortal.myTips.declaredCashTips')} ({(tips?.cash_tips || []).length})
            </h2>
            {(tips?.cash_tips || []).length === 0 ? (
              <p className="ep-empty">{t('food.employeePortal.myTips.noDeclaredCashTips')}</p>
            ) : (
              <ul className="ep-list">
                {(showAllDeclared ? (tips.cash_tips || []) : (tips.cash_tips || []).slice(0, 10)).map((declaration) => (
                  <li key={declaration.id} className="ep-list-row ep-tip-declaration">
                    <div className="ep-record-main">
                      <strong>{formatPortalDay(declaration.business_date, i18n.language)}</strong>
                      <span className="ep-stub-amount">{money(declaration.amount_cents, declaration.currency_code)}</span>
                    </div>
                    <span className="food-workforce-status" data-tone={declaration.status === 'confirmed' ? 'ok' : declaration.status === 'pending' ? 'warn' : declaration.status === 'rejected' ? 'error' : 'info'}>
                      {t(`food.employeePortal.myTips.status.${declaration.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {(tips?.cash_tips || []).length > 10 && (
              <div>
                <button
                  type="button"
                  className="fd-btn fd-btn-sm fd-btn-secondary"
                  onClick={() => setShowAllDeclared((value) => !value)}
                >
                  {showAllDeclared
                    ? t('food.employeePortal.shared.showFewer')
                    : t('food.employeePortal.shared.showAll', { count: (tips.cash_tips || []).length })}
                </button>
              </div>
            )}
            {((tips?.cash_tips || []).some((d) => d.status === 'pending')) && (
              <p className="ep-note">{t('food.employeePortal.myTips.pendingReview')}</p>
            )}
          </section>

          <section className="ep-section food-workforce-panel">
            <h2>{t('food.employeePortal.myTips.declareTitle')}</h2>
            <form onSubmit={submitDeclaration} className="ep-form ep-tip-form" data-track-private>
              <p className="ep-note">{t('food.employeePortal.myTips.declareReviewHint')}</p>
              <label className="ep-field">
                <span>{t('food.employeePortal.myTips.amount')} ({currency})</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step={minorUnitDecimals(currency) === 0 ? '1' : '0.01'}
                  value={form.amount}
                  onChange={(event) => setForm((prev) => ({ ...prev, amount: event.target.value }))}
                  required
                />
              </label>
              <label className="ep-field">
                <span>{t('food.employeePortal.myTips.date')}</span>
                <input
                  type="date"
                  value={form.date}
                  max={todayIso()}
                  onChange={(event) => setForm((prev) => ({ ...prev, date: event.target.value }))}
                  required
                />
              </label>
              <label className="ep-field">
                <span>{t('food.employeePortal.myTips.note')}</span>
                <input
                  type="text"
                  value={form.note}
                  maxLength={500}
                  onChange={(event) => setForm((prev) => ({ ...prev, note: event.target.value }))}
                />
              </label>
              <button type="submit" className="fd-btn" disabled={submitting}>
                {t('food.employeePortal.myTips.declareSubmit')}
              </button>
            </form>
            {notice && <p className="ep-notice" role="status">{notice}</p>}
          </section>
        </>
      )}
      <EmployedByRestaurant restaurantName={restaurant?.display_name} />
    </div>
  );
}
