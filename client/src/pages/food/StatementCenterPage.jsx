import '../../styles/FoodExperience.css';
import '../../styles/FoodFinanceExperience.css';
import './StatementFinanceExperience.css';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ArrowRight, FileText, Info, Search, ShieldCheck } from 'lucide-react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import PageMeta from '../../components/PageMeta';
import StatementSearch from '../../components/statements/StatementSearch';
import { useAuth } from '../../context/AuthContext';
import useAccessProjection from '../../hooks/useAccessProjection';
import { lenderAccessFromProjection } from '../../utils/lender';
import api from '../../api/axios';
import { downloadMonthlyStatementOverview, getMonthlyStatementOverview } from '../../api/creditStatements';
import { buildStatementAccounts, statementAccountPath, statementChoices, statementMonths, statementOwner } from '../../lib/statementAccounts';
import { formatPeriodMonth } from '../../lib/statementFreshness';
import { REPORT_DEFINITIONS } from '../../lib/reportDefinitions';
import MonthlyStatement, { MonthPicker } from './MonthlyStatement';
import { formatStatementMoney } from '../../lib/creditStatementFormat';
import './StatementCenterPage.css';

export default function StatementCenterPage() {
  const { t, i18n } = useTranslation('credit');
  const { user } = useAuth();
  const accessProjection = useAccessProjection(user);
  const lenderAccess = lenderAccessFromProjection(accessProjection);
  const userId = user?.id ? String(user.id) : '';
  const language = (i18n.resolvedLanguage || i18n.language || 'en').split(/[-_]/)[0];
  const [params, setParams] = useSearchParams();
  const text = (key, options = {}) => t(`statements.center.${key}`, options);
  const [center, setCenter] = useState({ owner: null, status: 'loading', products: null });
  const [retry, setRetry] = useState(0);
  const [overviewData, setOverviewData] = useState({ status: 'idle', value: null });
  const [overviewAction, setOverviewAction] = useState('');
  const heading = useRef(null);
  const accountButtons = useRef(new Map());
  const lastAccount = useRef(null);
  const searchPanel = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    setCenter({ owner: userId, status: 'loading', products: null });
    if (!userId) return () => controller.abort();
    api.get('/statements/center', { signal: controller.signal }).then(response => {
      if (controller.signal.aborted) return;
      const products = response.data?.products;
      if (!products || typeof products !== 'object' || Array.isArray(products)) throw new Error('Invalid statement center');
      setCenter({ owner: userId, status: 'ready', products });
    }).catch(() => {
      if (!controller.signal.aborted) setCenter({ owner: userId, status: 'error', products: null });
    });
    return () => controller.abort();
  }, [userId, retry]);

  const current = center.owner === userId ? center : { status: 'loading', products: null };
  const accounts = useMemo(() => buildStatementAccounts(current.products), [current.products]);
  const shortcut = ['statementAccount', 'statementRecord', 'statementScope', 'restaurantId', 'accountId', 'businessId']
    .some(key => params.has(key));
  const matches = shortcut ? statementChoices(accounts, params, userId) : [];
  const { account, record, scope } = matches.length === 1 ? matches[0] : {};
  const failures = Object.values(current.products || {}).some(item => item?.loadError);
  const accountLabel = item => item.labelKey ? text(item.labelKey) : item.label;
  const owners = accounts.filter(item => statementOwner(item) !== 'personal');
  const owner = account ? statementOwner(account)
    : owners.find(item => item.key === params.get('owner'))?.key || 'personal';
  const choosing = matches.length > 1;
  const choices = choosing ? matches : statementChoices(accounts, new URLSearchParams({ owner }), userId);
  const periods = statementMonths(choices.map(item => item.scope));
  const overview = periods.includes(params.get('overview')) ? params.get('overview') : periods[0];
  const overviewOwner = owner.startsWith('work:business:') ? `business:${owner.slice('work:business:'.length)}` : 'personal';
  const businessReportLinks = useMemo(() => [...new Map((current.products?.business?.scopes || [])
    .filter(item => item?.businessId)
    .map(item => [String(item.businessId), { id: String(item.businessId), label: item.label || text('business') }])).values()], [current.products, text]);
  const showWeeklyReport = Boolean(current.products?.helperEarnings?.hasAccount);
  const changeOwner = value => setParams(overview ? { owner: value, overview } : { owner: value });
  const label = (item, value) => [
    text(`record_${item.product}`),
    item.product === 'restaurant_settlement' && value.label,
    ...(value.locationNames || []), value.currency,
  ].filter(Boolean).join(' · ');

  useEffect(() => {
    if (current.status !== 'ready' || !overview) {
      setOverviewData({ status: 'idle', value: null });
      return undefined;
    }
    const controller = new AbortController();
    setOverviewData({ status: 'loading', value: null });
    getMonthlyStatementOverview(overview, overviewOwner, { signal: controller.signal })
      .then(value => {
        if (!controller.signal.aborted) setOverviewData({ status: 'ready', value });
      })
      .catch(() => {
        if (!controller.signal.aborted) setOverviewData({ status: 'error', value: null });
      });
    return () => controller.abort();
  }, [current.status, overview, overviewOwner, retry]);

  async function downloadOverview() {
    setOverviewAction('busy');
    try {
      const response = await downloadMonthlyStatementOverview(overview, overviewOwner);
      const blob = response.data;
      if (!(blob instanceof Blob) || !blob.size || !blob.type.startsWith('application/pdf')) throw new Error('Invalid PDF');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `monthly-overview-${overview}.pdf`;
      document.body.appendChild(link);
      try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
      setOverviewAction('');
    } catch { setOverviewAction('error'); }
  }

  const freshnessText = (freshness) => {
    if (!freshness || freshness.state === 'none') return '';
    const latest = formatPeriodMonth(freshness.latestPeriod, language);
    const expected = formatPeriodMonth(freshness.expectedPeriod, language);
    if (freshness.state === 'current') return text('freshnessCurrent', { latest });
    if (freshness.state === 'pending') return text('freshnessPending', { latest, expected });
    if (freshness.state === 'stale') return text('freshnessStale', { latest, expected });
    return '';
  };

  useEffect(() => {
    if (scope) heading.current?.focus();
    else if (lastAccount.current) accountButtons.current.get(lastAccount.current)?.focus();
    lastAccount.current = scope?.scopeKey;
  }, [scope?.scopeKey]);

  function choose(item, value, selected) {
    const next = new URLSearchParams({ owner: item ? statementOwner(item) : owner });
    if (params.has('overview')) next.set('overview', params.get('overview'));
    if (item) {
      next.set('statementAccount', item.key);
      next.set('statementRecord', value.key);
      next.set('statementScope', selected.scopeKey);
      if (choosing && params.has('period')) next.set('period', params.get('period'));
    }
    setParams(next);
  }

  return <div className="statement-center-shell" dir={i18n.dir()}>
    <PageMeta title={text('title')} description={text('accountFlowDescription')} noIndex />
    <Navbar />
    <main className="statement-center-page food-experience food-experience--finance statement-finance-page">
      <div className="statement-center-content">
        <div className="statement-center-breadcrumb"><FileText size={16} aria-hidden="true" />
          <span>{text('eyebrow')}</span><span aria-hidden="true">/</span><span aria-current="page">{text('title')}</span>
        </div>
        <header className="statement-center-header statement-finance-header">
          <div><h1>{text('title')}</h1><p>{text('accountFlowDescription')}</p></div>
          {!account && <div className="statement-center-header-actions">
            <Link className="statement-center-secondary" to="/statements/audit-requests"><ShieldCheck size={16} aria-hidden="true" />{text('auditRequestsLink')}</Link>
            <button type="button" className="statement-center-primary" disabled={current.status !== 'ready'} onClick={() => searchPanel.current?.querySelector('input')?.focus()}>
              <Search size={16} aria-hidden="true" />{text('searchAllRecords')}
            </button>
          </div>}
        </header>
        <div className="statement-center-scope" role="note">
          <div><Info size={16} aria-hidden="true" /><span>{text('separateAccountsNote')}</span></div>
        </div>
        {current.status === 'loading' && <div className="statement-center-state" role="status">{text('loading')}</div>}
        {(current.status === 'error' || failures) && <div className="statement-center-state" role="alert">
          <p>{text(current.status === 'error' ? 'loadError' : 'partialLoadError')}</p>
          <button type="button" className="statement-center-preview-btn" onClick={() => setRetry(value => value + 1)}>{text('retry')}</button>
        </div>}
        {current.status === 'ready' && !account && (
          <div className="statement-center-layout">
            <div className="statement-center-main">
              {shortcut && !matches.length && <p role="status">{text('accountUnavailable')}</p>}
              {choosing ? <button className="statement-center-preview-btn" onClick={() => choose(null)}>
                <ArrowLeft size={16} aria-hidden="true" />{text('changeAccount')}
              </button> : !!accounts.length && <section className="statement-overview food-finance-panel">
                <h2>{text('overview')}</h2>
                <div className="statement-month-filters">
                  <label className="statement-center-scope-picker">{text('owner')}
                    <select aria-label={text('owner')} value={owner} onChange={event => changeOwner(event.target.value)}>
                      <option value="personal">{text('personal')}</option>
                      {owners.map(item => <option key={item.key} value={item.key}>{accountLabel(item)}</option>)}
                    </select>
                  </label>
                  {!!periods.length && <MonthPicker periods={periods} language={language} period={overview}
                    onChange={value => setParams({ owner, overview: value })} />}
                </div>
                {overviewData.status === 'ready' && overviewData.value?.pdfReady && <button type="button" className="statement-center-primary statement-overview-download" disabled={overviewAction === 'busy'} onClick={downloadOverview}>
                  <FileText size={16} aria-hidden="true" />{text('downloadOverview')}
                </button>}
                {overviewData.status === 'loading' && <p role="status">{text('loading')}</p>}
                {overviewData.status === 'error' && <p role="alert">{text('overviewError')}</p>}
                {overviewData.status === 'ready' && overviewData.value?.spending && (
                  <section className="statement-spending-summary" aria-labelledby="statement-spending-heading">
                    <div className="statement-spending-summary-heading">
                      <div><h3 id="statement-spending-heading">{text('spendingTitle')}</h3><p>{text('spendingDescription')}</p></div>
                    </div>
                    {overviewData.value.spending.currencies.length ? overviewData.value.spending.currencies.map(item => (
                      <div className="statement-spending-row" key={item.currency}>
                        <strong><bdi>{item.currency}</bdi></strong>
                        <span>{text('spendingNet')} <bdi>{formatStatementMoney(item.netCents, item.currency, language)}</bdi></span>
                        <span>{text('spendingRefunds')} <bdi>{formatStatementMoney(item.refundsCents, item.currency, language)}</bdi></span>
                      </div>
                    )) : <p>{text('spendingEmpty')}</p>}
                  </section>
                )}
                {choices.map(({ account: item, record: value, scope: selected }) => {
                  if (!overview || selected.statementStatus === 'location_reports' || !selected.currency
                    || (selected.firstPeriod && selected.firstPeriod > overview)) return null;
                  const month = selected.months?.find(row => row.period === overview);
                  const figures = Object.entries(month?.figures || {}).filter(([, amount]) => Number.isSafeInteger(amount));
                  return <div className="statement-month-row" key={selected.scopeKey}>
                    <strong><bdi>{value.product === 'restaurant' ? [accountLabel(item), selected.currency].join(' · ') : label(value, selected)}</bdi></strong>
                    {month?.corrected && <span>{t('archive.corrected')}</span>}
                    {month?.preparing && <span>{text('statusPreparing')}</span>}
                    {figures.length ? <dl>{figures.map(([key, amount]) =>
                      <div key={key}><dt>{text(key)}</dt><dd><bdi>{formatStatementMoney(amount, selected.currency, language)}</bdi></dd></div>
                    )}</dl> : <span>{text(month ? 'unavailable' : 'missing')}</span>}
                  </div>;
                })}
              </section>}
              <h2 className="statement-center-section-title">{text('accountsTitle')}</h2>
              {!choices.length && !failures && <div className="statement-center-state" role="status"><p>{text('noAccountsYet')}</p></div>}
              <div className="statement-center-groups">
                {accounts.map(item => {
                  const entries = choices.filter(choice => choice.account === item);
                  return entries.length ? <section key={item.key} className="statement-center-group statement-finance-account-group">
                    <h3><bdi>{accountLabel(item)}</bdi></h3>
                    {entries.map(({ record: value, scope: selected }) => <button key={selected.scopeKey} type="button"
                      className="statement-center-account" onClick={() => choose(item, value, selected)}
                      ref={node => {
                        if (node) accountButtons.current.set(selected.scopeKey, node);
                        else accountButtons.current.delete(selected.scopeKey);
                      }}>
                      <span className="statement-center-account-top">
                        <span className="statement-center-card-icon"><FileText size={18} aria-hidden="true" /></span>
                        <span className="statement-center-account-name">
                          <strong><bdi>{label(value, selected)}</bdi></strong>
                          {!selected.readOnly && selected.freshness && selected.freshness.state !== 'none' && <span>{freshnessText(selected.freshness)}</span>}
                        </span>
                        <span className="statement-center-card-link"><ArrowRight size={18} aria-hidden="true" /></span>
                      </span>
                    </button>)}
                  </section> : null;
                })}
              </div>
            </div>
            <aside className="statement-center-sidebar">
              <div className="statement-center-side-card" id="statement-search" ref={searchPanel}>
                <StatementSearch key={`${userId}/${owner}`} compact />
              </div>
              <section className="statement-center-side-card">
                <h2><FileText size={18} aria-hidden="true" />{text('scheduledReportsHeading')}</h2>
                <p>{text('scheduledReportsDescription')}</p>
                <div className="statement-scheduled-reports">
                  {showWeeklyReport && <Link className="statement-center-secondary" to="/delivery/weekly-report">{text('weeklyDeliveryReport')} <ArrowRight size={16} aria-hidden="true" /></Link>}
                  {businessReportLinks.map(item => <Link key={item.id} className="statement-center-secondary" to={`/food/merchant?business=${encodeURIComponent(item.id)}&tab=settings&ops=reports`}>{text('restaurantScheduledReports', { business: item.label })} <ArrowRight size={16} aria-hidden="true" /></Link>)}
                  <Link className="statement-center-secondary" to="/affiliate">{text('affiliateReports')} <ArrowRight size={16} aria-hidden="true" /></Link>
                  <Link className="statement-center-secondary" to="/tax-reports">{text('annualTaxReports')} <ArrowRight size={16} aria-hidden="true" /></Link>
                  {lenderAccess.lenderEnabled && lenderAccess.canParticipate && <Link className="statement-center-secondary" to="/lender/dashboard">{text('lenderTaxStatements')} <ArrowRight size={16} aria-hidden="true" /></Link>}
                </div>
              </section>
              <section className="statement-center-side-card">
                <h2><ShieldCheck size={18} aria-hidden="true" />{text('auditRequestsLink')}</h2>
                <p>{text('auditRequestsDescription')}</p>
                <Link className="statement-center-secondary" to="/statements/audit-requests">
                  {text('auditRequestsLink')} <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </section>
              <section className="statement-center-side-card">
                <h2><FileText size={18} aria-hidden="true" />{text('definitionsHeading')}</h2>
                <dl className="statement-center-guide">
                  {REPORT_DEFINITIONS.slice(0, 5).map(definition => (
                    <div key={definition.id}>
                      <dt>{t(definition.titleKey)}</dt><dd>{t(definition.containsKey)}</dd>
                    </div>
                  ))}
                </dl>
                <details className="statement-center-definitions">
                  <summary>{text('definitionsHeading')}</summary>
                  <p>{text('definitionsDescription')}</p>
                  <ul className="statement-center-definitions-list">
                    {REPORT_DEFINITIONS.map(definition => (
                      <li key={definition.id}>
                        <h3>{definition.route.includes(':')
                          ? t(definition.titleKey)
                          : <Link to={definition.route}>{t(definition.titleKey)}</Link>}</h3>
                        <dl>
                          <dt>{t('statements.definitions.containsLabel')}</dt><dd>{t(definition.containsKey)}</dd>
                          <dt>{t('statements.definitions.sourceLabel')}</dt><dd>{t(definition.sourceKey)}</dd>
                          <dt>{t('statements.definitions.columnsLabel')}</dt><dd>{t(definition.columnsKey)}</dd>
                        </dl>
                      </li>
                    ))}
                  </ul>
                </details>
              </section>
            </aside>
          </div>
        )}
        {current.status === 'ready' && account && record && scope && <section className="statement-center-selected food-finance-panel" aria-labelledby="statement-account-heading">
          <button type="button" className="statement-center-preview-btn" onClick={() => choose(null)}><ArrowLeft size={16} aria-hidden="true" />{text('changeAccount')}</button>
          <div className="statement-center-selected-heading">
            <h2 id="statement-account-heading" tabIndex={-1} ref={heading}><bdi>{accountLabel(account)}</bdi></h2>
          </div>
          <p className="statement-center-currency"><bdi>{label(record, scope)}</bdi></p>
            {scope.statementStatus === 'location_reports' ? <div className="statement-center-location-reports" role="note">
              <h3>{text('locationReportsTitle')}</h3>
              <p>{text('locationReportsBody', { locations: (scope.locationNames || []).filter(Boolean).join(', ') })}</p>
              <p>{text('locationReportsSettlementNote')}</p>
              <Link className="statement-center-secondary" to={`/food/merchant?business=${scope.businessId}&tab=settings&ops=reports`}>{text('openLocationReports')}<ArrowRight size={16} aria-hidden="true" /></Link>
            </div>
              : <>
                <MonthlyStatement key={`${userId}/${scope.scopeKey}`} {...{ record, scope, userId, language }} refresh={() => setRetry(n => n + 1)} />
                <Link className="statement-center-secondary" to={statementAccountPath(record, scope, userId, true)}>
                  {text('archive')}<ArrowRight size={16} aria-hidden="true" />
                </Link>
              </>}
        </section>}
      </div>
    </main>
    <Footer />
  </div>;
}
