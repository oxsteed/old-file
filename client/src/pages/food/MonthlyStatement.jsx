import '../../styles/FoodExperience.css';
import '../../styles/FoodFinanceExperience.css';
import './StatementFinanceExperience.css';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Download, Eye } from 'lucide-react';
import api from '../../api/axios';
import { downloadArchiveDocument, downloadStatementRendition, getCreditStatement, getStatementHtml, listArchive } from '../../api/creditStatements';
import { monthRange, statementMonths, statementScopeAccountId, statementVersions } from '../../lib/statementAccounts';
import { formatPeriodMonth } from '../../lib/statementFreshness';
import './StatementArchivePage.css';

const CreditStatementsPage = lazy(() => import('./CreditStatementsPage'));
const StatementExportPanel = lazy(() => import('./StatementExportPanel'));

function StatementPreview({ id, language }) {
  const { t } = useTranslation('credit');
  const [html, setHtml] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    getStatementHtml(id, language, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setHtml(typeof value === 'string' && value.includes('<html') ? value : '');
    }).catch(() => { if (!controller.signal.aborted) setHtml(''); });
    return () => controller.abort();
  }, [id, language]);
  if (html == null) return <p role="status">{t('statements.center.loading')}</p>;
  if (!html) return <p role="alert">{t('statementCenter.htmlError')}</p>;
  return <iframe title={t('statements.accessible.htmlTitle')} srcDoc={html} sandbox="" className="statement-month-preview" />;
}

export function MonthPicker({ periods, period, language, onChange, scope }) {
  const { t } = useTranslation('credit');
  return <label className="statement-center-scope-picker">
    {t('archive.month')}
    <select aria-label={t('archive.month')} value={period} onChange={event => onChange(event.target.value)}>
      {periods.map(value => <option key={value} value={value}>
        {formatPeriodMonth(value, language)}
        {scope?.months && !scope.months.some(item => item.period === value) && ` · ${t('statements.center.missing')}`}
      </option>)}
    </select>
  </label>;
}

export default function MonthlyStatement({ scope, record, userId, language, refresh }) {
  const [params, setParams] = useSearchParams();
  const { t } = useTranslation('credit');
  const text = (key, options) => t(`statements.center.${key}`, options);
  const periods = statementMonths([scope]);
  const requested = params.get('period');
  const period = periods.includes(requested) ? requested
    : periods.includes(scope.latestPeriod) ? scope.latestPeriod : periods[0];
  const range = monthRange(period);
  const { product } = record;
  const accountId = statementScopeAccountId(record, scope, userId);
  const currency = scope.currency;
  const [request, setRequest] = useState(null);
  const [retry, setRetry] = useState(0);
  const activeAction = useRef(null);
  const [action, setAction] = useState('');
  const [panel, setPanel] = useState('');
  const [preview, setPreview] = useState(null);
  const current = request?.period === period ? request : null;
  const [latest, ...history] = current?.versions || [];
  const readOnly = scope.readOnly || current?.readOnly;
  const pending = latest?.readiness === 'pending' && (latest.kind === 'amendment' || latest.downloadStatus === 'pending');
  const supported = ['en', 'es', 'fr', 'ht', 'ar'].includes(language) ? language : 'en';
  // The UTC day after the last day of the month, plus the issuance grace.
  const available = range && new Date(Date.parse(range.to) + 86400000 + 72 * 3600000);
  const waiting = available && Date.now() < available.getTime();

  useEffect(() => {
    setPanel('');
    setPreview(null);
    setAction('');
    setRequest(null);
    if (!period || !currency || !accountId) return undefined;
    const controller = new AbortController();
    const [year, month] = period.split('-');
    const expected = monthRange(period);
    listArchive({ product, accountId, currency, year, month: Number(month), perPage: 1 }, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        const item = result?.items?.[0];
        if (!Array.isArray(result?.items) || result.items.length > 1 || result.total !== result.items.length || (item && (item.product !== product
          || String(item.accountId) !== String(accountId) || item.currency !== currency
          || item.period?.from !== expected.from || item.period?.to !== expected.to))) {
          throw new Error('Unexpected statement scope');
        }
        setRequest({ period, versions: statementVersions(item), readOnly: item?.readOnly });
      }).catch(() => {
        if (!controller.signal.aborted) setRequest({ period, error: true });
      });
    return () => {
      controller.abort();
      activeAction.current?.abort();
    };
  }, [accountId, currency, period, product, retry]);

  async function createStatement() {
    activeAction.current?.abort();
    const controller = new AbortController();
    activeAction.current = controller;
    const { signal } = controller;
    setAction('busy');
    try {
      if (record.personal) {
        await getCreditStatement(product, scope.restaurantId, { ...range, currencyCode: currency, language: supported }, { signal });
      } else {
        await api.get('/settlement-statements/issue', { signal, params: {
          ...range, product, currency, restaurantId: scope.restaurantId,
          businessId: product === 'business' ? scope.businessId : undefined,
        } });
      }
      if (signal.aborted) return;
      const next = new URLSearchParams(params);
      next.set('period', period);
      setParams(next, { replace: true });
      refresh();
    } catch { if (!signal.aborted) setAction('error'); }
  }

  async function download(item) {
    activeAction.current?.abort();
    const controller = new AbortController();
    activeAction.current = controller;
    const { signal } = controller;
    setAction('busy');
    try {
      // On-demand originals may have no stored artifact. Render only that
      // immutable ID. A correction must use its own published artifact.
      const response = item.kind !== 'amendment' && item.readiness !== 'ready'
        ? await downloadStatementRendition(item.id, supported, { signal })
        : await downloadArchiveDocument(item.id, { language: supported }, { signal });
      if (signal.aborted) return;
      const blob = response.data;
      if (!(blob instanceof Blob) || !blob.size || !blob.type.startsWith('application/pdf')) throw new Error('Invalid PDF');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `${product}-${currency}-${period}-v${item.revision}.pdf`;
      document.body.appendChild(link);
      try { link.click(); } finally { link.remove(); setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
      setAction('');
    } catch { if (!signal.aborted) setAction('error'); }
  }

  function actions(item) {
    if (item.kind === 'amendment' && item.readiness !== 'ready') return <span>{text('statusPreparing')}</span>;
    return <>
      <div className="statement-center-header-actions">
        <button type="button" aria-expanded={preview === item.id} onClick={() => setPreview(preview === item.id ? null : item.id)}>
          <Eye size={16} aria-hidden="true" />{text('view')}
        </button>
        <button type="button" className="statement-center-primary" disabled={action === 'busy'} onClick={() => download(item)}>
          <Download size={16} aria-hidden="true" />{text('pdf')}
        </button>
      </div>
      {preview === item.id && <StatementPreview key={`${item.id}/${supported}`} id={item.id} language={supported} />}
    </>;
  }

  if (!currency || !accountId) return <p role="status">{text('statusNone')}</p>;
  const today = new Date().toISOString().slice(0, 10);
  const activity = { from: `${today.slice(0, 7)}-01`, to: today };
  return <div className="statement-month statement-finance-month">
    {period && <MonthPicker {...{ periods, period, language, scope }} onChange={value => {
      const next = new URLSearchParams(params);
      next.set('period', value);
      for (const key of ['exportJob', 'from', 'to', 'view']) next.delete(key);
      setParams(next);
    }} />}
    {!period && <p role="status">{text('statusNone')}</p>}
    {period && (!current ? <p role="status">{text('loading')}</p> : current.error ? <div role="alert">
      <p>{text('loadError')}</p><button className="statement-center-preview-btn" onClick={() => setRetry(n => n + 1)}>{text('retry')}</button>
    </div> : <>
      {latest?.corrected && <strong className="statement-center-pill statement-center-pill-ready">{t('archive.corrected')}</strong>}
      {pending ? <p role="status">{text('statusPreparing')} <button className="statement-center-preview-btn" onClick={() => setRetry(n => n + 1)}>{text('retry')}</button></p>
        : latest ? actions(latest)
          : readOnly ? <p>{text('missing')}</p>
            : waiting ? <p>{text('eligible', { date: available.toLocaleString(language, { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) })}</p>
              : <button type="button" className="statement-center-preview-btn" disabled={action === 'busy'} onClick={createStatement}>{text('create')}</button>}
      {action === 'error' && <p role="alert">{text('actionError')}</p>}
    </>)}
    {!readOnly && (!period || (current && !current.error)) && <>
      <button className="statement-month-link" type="button" aria-expanded={panel === 'activity'}
        onClick={() => setPanel(panel === 'activity' ? '' : 'activity')}>{text('activityLink')}</button>
      {panel === 'activity' && <p>{text('activityHint')}</p>}
      {latest && !latest.corrected && <button className="statement-month-link" type="button" aria-expanded={panel === 'formats'}
        onClick={() => setPanel(panel === 'formats' ? '' : 'formats')}>{text('moreFormats')}</button>}
      <Suspense fallback={<p role="status">{text('loading')}</p>}>
        {panel === 'activity' && record.personal ? <CreditStatementsPage embedded product={product} accountScope={scope} />
          : panel && <div className="statement-archive-shell statement-center-embedded">
            <div className="statement-archive-page food-experience food-experience--finance statement-finance-page">
              <StatementExportPanel key={panel} product={product} initialPeriod={panel === 'activity' ? activity : range}
                accounts={[{ accountId, restaurantId: scope.restaurantId, currencyCode: currency, name: scope.label }]} />
            </div>
          </div>}
      </Suspense>
    </>}
    {!!history.length && <details>
      <summary>{text('history')}</summary>
      {history.map(item => <div key={item.id}>
        <p>{t('archive.revision', { revision: item.revision })} · {new Date(item.issuedAt).toLocaleDateString(language)}</p>
        {actions(item)}
      </div>)}
    </details>}
  </div>;
}
