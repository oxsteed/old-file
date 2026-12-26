import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import '../components/paymentLayers/CreditLicencePanels.css';
import '../styles/CreditCustomerExperience.css';
import { CREDIT_TERMS_CURRENCIES, pendingLegalApproval } from '../lib/creditTerms';
import { useAuth } from '../hooks/useAuth';

const STAFF_ROLES = new Set(['admin', 'super_admin']);

/**
 * Gap fill 13: OxSteed Credit terms readable before signing in, from the
 * public GET /payment-layers/credit/disclosures (no account, nothing
 * recorded). The page stays out of search engines until every item is
 * approved. #70 (D-1561): approval state (the "pending" note and "Draft"
 * badges) is staff information and is shown to admins only; members read
 * the terms as they are.
 */
export default function CreditTermsPage({ embedded = false } = {}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const isStaff = STAFF_ROLES.has(user?.role);
  const [currency, setCurrency] = useState('USD');
  const [loaded, setState] = useState({ scope:null,status: 'loading', items: [] });
  const [retryNonce, setRetryNonce] = useState(0);
  const lang = i18n.resolvedLanguage || i18n.language || 'en';
  const scope=JSON.stringify([lang,currency,retryNonce]);
  const state=loaded.scope===scope?loaded:{scope,status:'loading',items:[]};

  useEffect(() => {
    const controller = new AbortController();
    const requestScope=JSON.stringify([lang,currency,retryNonce]);
    setState({scope:requestScope,status:'loading',items:[]});
    api.get('/payment-layers/credit/disclosures', { params: { lang, currency }, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) { if(!Array.isArray(data?.disclosures))throw Error('Unavailable terms');setState({scope:requestScope,status:'ready',items:data.disclosures}); } })
      .catch(() => { if (!controller.signal.aborted) setState({scope:requestScope,status:'error',items:[]}); });
    return () => controller.abort();
  }, [lang, currency, retryNonce]);

  const pending = pendingLegalApproval(state.items);
  const body = (
      <article className="ox-licence-panel credit-customer-experience credit-terms-experience mx-auto max-w-3xl px-4 py-10" dir={i18n.dir?.()} data-page="credit-terms">
        <h1 className="credit-experience-heading">{t('creditTermsPage.title')}</h1>
        <p className="ox-licence-copy">{t('creditTermsPage.intro')}</p>
        <label className="mt-4 inline-flex flex-wrap items-center gap-2 credit-experience-label">
          {t('creditTermsPage.currency')}
          <select className="credit-experience-select credit-terms-currency" value={currency} onChange={(e) => setCurrency(e.target.value)} dir="ltr">
            {CREDIT_TERMS_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        {state.status === 'loading' && <p role="status" className="ox-licence-copy">{t('creditTermsPage.loading')}</p>}
        {state.status === 'error' && (
          <div>
            <p role="alert" className="ox-licence-copy">{t('creditTermsPage.loadFailed')}</p>
            <button type="button" className="credit-experience-secondary" onClick={() => setRetryNonce((n) => n + 1)}>{t('creditTermsPage.retry')}</button>
          </div>
        )}
        {isStaff && state.status === 'ready' && pending && (
          <p role="note" data-pending-legal="true" className="ox-licence-terms mt-4">
            <strong>{t('creditTermsPage.pendingTitle')}</strong> {t('creditTermsPage.pendingBody')}
          </p>
        )}
        {state.status === 'ready' && (
          <div className="ox-licence-body ox-licence-body--flush mt-4">
            {state.items.length === 0 && <p role="status" className="ox-licence-copy">{t('creditTermsPage.noTerms')}</p>}
            {state.items.map((item) => (
              <section key={item.kind} className="ox-licence-terms credit-experience-card" lang={item.language} data-kind={item.kind}>
                <h2 className="credit-experience-section-title">
                  {item.title}
                  {isStaff && (item.placeholder || !item.approved_reference) && <span className="ox-licence-status">{t('creditTermsPage.draftBadge')}</span>}
                </h2>
                <p>{item.body}</p>
                {item.version > 0 && <small className="ox-licence-copy">{t('creditTermsPage.version', { version: item.version })}</small>}
              </section>
            ))}
          </div>
        )}
        <p className="ox-licence-copy mt-6">
          {t('creditTermsPage.acceptNote')} <Link to="/login">{t('creditTermsPage.signIn')}</Link>
        </p>
      </article>
  );
  if (embedded) return body;
  return (
    <PageShell>
      <PageMeta title={t('creditTermsPage.metaTitle')} description={t('creditTermsPage.metaDescription')} noIndex={state.status !== 'ready' || state.items.length===0 || pending} />
      {body}
    </PageShell>
  );
}
