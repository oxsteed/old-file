import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import api from '../api/axios';

function money(value, language) {
  return new Intl.NumberFormat(language, { style: 'currency', currency: 'USD' }).format(Number(value || 0) / 100);
}

export default function TaxReportsPage() {
  const { t, i18n } = useTranslation();
  const [year, setYear] = useState(new Date().getUTCFullYear() - 1);
  const [state, setState] = useState({ status: 'loading', value: null });
  const language = i18n.resolvedLanguage || i18n.language || 'en';

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading', value: null });
    api.get('/tax/summary', { params: { year }, signal: controller.signal })
      .then(response => {
        if (!controller.signal.aborted) setState({ status: 'ready', value: response.data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error', value: null });
      });
    return () => controller.abort();
  }, [year]);

  const value = state.value;
  const cards = useMemo(() => value ? [
    ['helper_earnings', t('taxReports.helperEarnings'), money(value.helper_earnings?.gross_cents, language)],
    ['business_revenue', t('taxReports.businessRevenue'), money(value.business_revenue?.revenue_cents, language)],
    ['expenses', t('taxReports.expenses'), money(value.total_expense_cents, language)],
    ['net', t('taxReports.netIncome'), money(value.net_income_cents, language)],
  ] : [], [language, t, value]);

  return <PageShell>
    <PageMeta title={t('taxReports.title')} description={t('taxReports.description')} noIndex />
    <main className="statement-tax-page" dir={i18n.dir()}>
      <header className="statement-tax-header">
        <div>
          <Link to="/statements">{t('taxReports.backToStatements')}</Link>
          <h1>{t('taxReports.title')}</h1>
          <p>{t('taxReports.description')}</p>
        </div>
        <label>{t('taxReports.year')}
          <select value={year} onChange={event => setYear(Number(event.target.value))}>
            {[0, 1, 2, 3].map(offset => <option key={offset} value={new Date().getUTCFullYear() - offset - 1}>{new Date().getUTCFullYear() - offset - 1}</option>)}
          </select>
        </label>
      </header>
      {state.status === 'loading' && <p role="status">{t('taxReports.loading')}</p>}
      {state.status === 'error' && <p role="alert">{t('taxReports.error')}</p>}
      {state.status === 'ready' && value && <>
        <section className="statement-tax-grid" aria-label={t('taxReports.summary')}>
          {cards.map(([key, label, amount]) => <article key={key} className="statement-tax-card"><span>{label}</span><strong>{amount}</strong></article>)}
        </section>
        <p className="statement-tax-note">{value.form_1099_required ? t('taxReports.formRequired') : t('taxReports.formNotRequired')}</p>
        <p className="statement-tax-disclaimer">{value.disclaimer || t('taxReports.disclaimer')}</p>
      </>}
    </main>
  </PageShell>;
}
