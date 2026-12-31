import { collectPaged, newestCreatedFirst } from '../utils/collectPaged.mjs';
import React, { useEffect, useMemo, useState, useRef } from 'react';
import { useAuth } from '../hooks/useAuth';
import {currentAuthEpoch} from '../api/authSessionEpoch';
import useLiveRefresh from '../hooks/useLiveRefresh';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import SectionLoadError from '../components/SectionLoadError';
import PageLoadingState from '../components/PageLoadingState';
import './MyQuotesPage.css';
import { formatMoney, normalizeCurrency, fromMinor } from '../shared/money.js';

/**
 * Group 1 (Customer), items 8/9/10 — My quotes.
 *
 * The customer's own quote requests: status, quoted amount when one
 * exists, the response deadline they set (with a passed badge once it
 * lapses), and the itemized service lines each request covers.
 * Selecting two or three requests opens a side-by-side comparison
 * (services, amount, deadline, status) so the customer can compare
 * quotes instead of opening each request in turn.
 */
// G1R3-A3: quote amounts are minor units in quote_currency_code.
// Render through the shared exponent-aware formatter (a zero-decimal
// quote is not divided by 100); when the currency is unknown, show
// the plain amount with no currency claim instead of assuming one.
function fmtMoney(cents, currency, locale) {
  if (cents == null || !Number.isSafeInteger(Math.round(Number(cents)))) return '—';
  const minor = Math.round(Number(cents));
  const code = normalizeCurrency(currency);
  if (!code) return fromMinor(minor, null) || '—';
  return formatMoney(minor, code, locale);
}

// G1R3-A3: every status the server can return (quoteRequestsController
// VALID_STATUSES) has a localized label; anything else reads as a
// generic other status, never the raw slug.
const STATUS_KEYS = {
  new: 'statusNew',
  reviewing: 'statusReviewing',
  quoted: 'statusQuoted',
  contacted: 'statusContacted',
  accepted: 'statusAccepted',
  scheduled: 'statusScheduled',
  en_route: 'statusEnRoute',
  started: 'statusStarted',
  waiting_customer: 'statusWaitingCustomer',
  completed: 'statusCompleted',
  closed: 'statusClosed',
  cancelled: 'statusCancelled',
};

function statusLabel(t, status) {
  return t(`myQuotes.${STATUS_KEYS[status] || 'statusUnknown'}`);
}

function fmtDate(value, locale) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function MyQuotesPage() {
  const {user}=useAuth();
  return user?.id?<ScopedQuotes key={`${user.id}:${currentAuthEpoch()}`}/>:null;
}
function ScopedQuotes() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'en';
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState([]);
  const [comparing, setComparing] = useState(false);

  const generation=useRef(0);
  const load = React.useCallback(async ({silent=false}={}) => {
    const current=++generation.current;
    if(!silent)setLoading(true);
    try {
      const rows=await collectPaged(params=>api.get('/quote-requests/my',{params}),r=>r.data?.requests,50,{keyset:true,sort:newestCreatedFirst});
      if(current!==generation.current)return;
      setRequests(rows);
      setFailed(false);
      setSelected(prev=>prev.filter(id=>rows.some(r=>r.id===id)));
    }catch{
      if(current===generation.current)setFailed(true);
    }finally{
      if(current===generation.current)setLoading(false);
    }
  },[]);
  useLiveRefresh(()=>load({silent:true}),{notificationTypes:['quote_*','quote']});
  useEffect(()=>{load();return()=>{generation.current++;};},[load]);

  const toggleSelect = (id) => {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 3) return prev;
      return [...prev, id];
    });
  };

  const compared = useMemo(
    () => requests.filter((r) => selected.includes(r.id)),
    [requests, selected],
  );

  return (
    <div className="min-h-screen flex flex-col mq-page">
      <Navbar />
      <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-8">
        <PageMeta title={t('myQuotes.pageTitle')} description={t('myQuotes.pageDescription')} />
        <h1 className="text-3xl font-bold tracking-tight">{t('myQuotes.title')}</h1>
        <p className="text-sm mt-1 text-muted">
          {t('myQuotes.intro')}
        </p>

        {loading ? (
          <PageLoadingState />
        ) : failed ? (
          <div className="mt-6"><SectionLoadError onRetry={load} /></div>
        ) : requests.length === 0 ? (
          <div className="mt-6">
            <p className="text-sm text-muted">{t('myQuotes.empty')}</p>
            <Link to="/request-quote" className="text-sm text-fg-orange-muted underline mt-2 inline-block">
              {t('myQuotes.requestQuote')}
            </Link>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 mt-6 mb-3">
              <button
                type="button"
                className="text-sm font-semibold px-3 py-2 rounded-lg border disabled:opacity-85"
                disabled={selected.length < 2 || comparing}
                onClick={() => setComparing(true)}
              >
                {t('myQuotes.compare', { count: selected.length })}
              </button>
              {comparing && (
                <button
                  type="button"
                  className="text-sm px-3 py-2 rounded-lg border"
                  onClick={() => { setComparing(false); setSelected([]); }}
                >
                  {t('myQuotes.clearComparison')}
                </button>
              )}
              <span id="mq-compare-limit" className="text-xs text-muted">
                {t('myQuotes.selectHint')}
              </span>
            </div>

            {comparing && compared.length >= 2 ? (
              <section aria-label={t('myQuotes.comparisonTitle')} className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="mq-row">
                      <th className="text-left p-3 font-semibold">{t('myQuotes.compareField')}</th>
                      {compared.map((r) => (
                        <th key={r.id} className="text-left p-3 font-semibold">
                          {r.service_category || t('myQuotes.untitledRequest')}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="mq-row">
                      <td className="p-3 text-muted">{t('myQuotes.services')}</td>
                      {compared.map((r) => (
                        <td key={r.id} className="p-3">
                          {(r.services || []).length
                            ? r.services.map((s) => s.serviceName).join(', ')
                            : (r.metadata?.catalogServices || []).map((s) => s.name).join(', ') || '—'}
                        </td>
                      ))}
                    </tr>
                    <tr className="mq-row">
                      <td className="p-3 text-muted">{t('myQuotes.amount')}</td>
                      {compared.map((r) => (
                        <td key={r.id} className="p-3 font-semibold">{fmtMoney(r.quote_amount_cents, r.quote_currency_code, locale)}</td>
                      ))}
                    </tr>
                    <tr className="mq-row">
                      <td className="p-3 text-muted">{t('myQuotes.deadline')}</td>
                      {compared.map((r) => (
                        <td key={r.id} className="p-3">
                          {fmtDate(r.response_deadline, locale)}
                          {r.deadline_passed ? ` (${t('myQuotes.deadlinePassed')})` : ''}
                        </td>
                      ))}
                    </tr>
                    <tr>
                      <td className="p-3 text-muted">{t('myQuotes.status')}</td>
                      {compared.map((r) => (
                        <td key={r.id} className="p-3">{statusLabel(t, r.status)}</td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </section>
            ) : null}

            <ul className="space-y-3 mt-2">
              {requests.map((r) => (
                <li key={r.id} className="rounded-xl border border-border p-4">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      checked={selected.includes(r.id)}
                      onChange={() => toggleSelect(r.id)}
                      aria-label={t('myQuotes.selectForComparisonNamed',{name:r.service_category||t('myQuotes.untitledRequest'),id:r.id})}
                      aria-describedby="mq-compare-limit"
                      disabled={!selected.includes(r.id)&&selected.length>=3}
                      className="mt-1"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-semibold">{r.service_category || t('myQuotes.untitledRequest')}</h2>
                        <span className="text-xs px-2 py-0.5 rounded bg-surf-gray-800 text-fg-gray">{statusLabel(t, r.status)}</span>
                        {r.deadline_passed && (
                          <span className="text-xs px-2 py-0.5 rounded bg-red-500/14 text-fg-red">
                            {t('myQuotes.deadlinePassed')}
                          </span>
                        )}
                      </div>
                      <p className="text-xs mt-1 text-muted">
                        {r.service_location} · {fmtDate(r.created_at, locale)}
                      </p>
                      {(r.services || []).length > 0 && (
                        <p className="text-sm mt-2">
                          {t('myQuotes.services')}: {r.services.map((s) => s.serviceName).join(', ')}
                        </p>
                      )}
                      <p className="text-sm mt-1">
                        {t('myQuotes.amount')}: <strong>{fmtMoney(r.quote_amount_cents, r.quote_currency_code, locale)}</strong>
                        {' · '}{t('myQuotes.deadline')}: {fmtDate(r.response_deadline, locale)}
                      </p>
                    </div>
                    <Link
                      to={`/direct/quotes/${r.id}`}
                      className="text-sm text-fg-orange-muted underline shrink-0"
                    >
                      {t('myQuotes.view')}
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
      <Footer />
    </div>
  );
}
