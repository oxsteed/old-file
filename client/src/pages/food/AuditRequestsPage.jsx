import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import PageMeta from '../../components/PageMeta';
import AuditRequestDetail from '../../components/statements/AuditRequestDetail';
import api from '../../api/axios';
import { safeCreditErrorMessage } from '../../lib/creditErrors';
import '../../styles/FoodExperience.css';
import '../../styles/FoodFinanceExperience.css';
import './AuditFinanceExperience.css';

// Group 14 Slice 5d (716-720): the requester's audit-request home — file
// a request, watch the queue of your own requests, and open a request to
// approve evidence, share it with an auditor, follow up, and see receipts.
// Admins reach the same workflow from the admin audit-requests queue;
// auditors see only requests where they hold an active grant.
export default function AuditRequestsPage() {
  const { t, i18n } = useTranslation('credit');
  const text = (key, options = {}) => t(`statements.auditRequests.${key}`, options);
  const [requests, setRequests] = useState([]);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [title, setTitle] = useState('');
  const [auditType, setAuditType] = useState('financial');
  const [scope, setScope] = useState('');
  const [auditorEmail, setAuditorEmail] = useState('');

  const load = useCallback(async () => {
    setStatus('loading');
    setError('');
    try {
      const res = await api.get('/audit-requests', { params: { page: 1, pageSize: 20 } });
      setRequests(res.data?.requests || []);
      setStatus('ready');
    } catch (err) {
      setError(safeCreditErrorMessage(err, text('loadError')));
      setStatus('error');
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const create = async (event) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api.post('/audit-requests', {
        title: title.trim(),
        auditType,
        scope: scope.trim(),
        auditorEmail: auditorEmail.trim() || undefined,
      });
      setTitle('');
      setScope('');
      setAuditorEmail('');
      setNotice(text('requestCreated'));
      setSelectedId(res.data?.request?.id || null);
      await load();
    } catch (err) {
      setError(safeCreditErrorMessage(err, text('loadError')));
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = (value) => {
    const key = { open: 'statusOpen', in_review: 'statusInReview', closed: 'statusClosed' }[value];
    return key ? text(key) : (value || '—');
  };
  const statusTone = (value) => value === 'closed' ? 'ok' : value === 'in_review' ? 'pending' : 'info';
  const typeLabel = (value) => {
    const key = { financial: 'typeFinancial', compliance: 'typeCompliance', tax: 'typeTax', operational: 'typeOperational', other: 'typeOther' }[value];
    return key ? text(key) : (value || '—');
  };
  const formatDate = (value) => {
    if (!value) return '';
    try {
      return new Intl.DateTimeFormat(i18n.language || 'en', { dateStyle: 'medium' }).format(new Date(value));
    } catch {
      return String(value);
    }
  };

  return <div dir={i18n.dir()}>
    <PageMeta title={text('title')} description={text('description')} noIndex />
    <Navbar />
    <main className="food-experience food-experience--finance food-audit-experience food-audit-requests mx-auto w-full max-w-6xl px-4 py-8">
      <header>
        <p className="audit-finance-kicker text-xs font-semibold uppercase tracking-wide">{text('eyebrow')}</p>
        <h1 className="food-finance-heading mt-1">{text('title')}</h1>
        <p className="food-finance-muted mt-1">{text('description')}</p>
        <p className="mt-2 text-sm"><Link className="food-button food-button--secondary" to="/statements">{text('backToStatements')}</Link></p>
      </header>
      {notice && <p role="status" className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">{notice}</p>}
      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-200">{error}</p>}
      {selectedId ? <div className="food-audit-detail mt-6">
        <AuditRequestDetail apiClient={api} requestId={selectedId} onBack={() => { setSelectedId(null); load(); }} />
      </div> : <div className="food-audit-grid">
        <section aria-labelledby="audit-queue-heading" className="food-finance-panel">
          <h2 id="audit-queue-heading" className="food-finance-section">{text('queueTitle')}</h2>
          {status === 'loading' && <p role="status" className="mt-3 text-sm text-fg-gray-muted">{text('loading')}</p>}
          {status === 'error' && <button type="button" onClick={load} className="food-button food-button--secondary mt-3">{text('retry')}</button>}
          {status === 'ready' && !requests.length && <p className="mt-3 text-sm text-fg-gray-muted">{text('noRequests')}</p>}
          {status === 'ready' && requests.length > 0 && <ul className="mt-3 space-y-2">
            {requests.map((item) => <li key={item.id}>
              <button type="button" onClick={() => setSelectedId(item.id)}
                className="food-audit-request-row" data-track-private>
                <span><strong><bdi>{item.title}</bdi></strong><span className="block text-xs text-fg-gray-muted">{typeLabel(item.auditType)} · {formatDate(item.createdAt)}{item.viaGrant ? ` · ${text('viaGrant')}` : ''}</span></span>
                <span className="food-audit-row-meta"><span className="food-finance-status" data-tone={statusTone(item.status)}>{statusLabel(item.status)}</span><span className="food-finance-muted">{item.approvedCount != null && item.evidenceCount != null ? `${item.approvedCount}/${item.evidenceCount}` : '—'} {text('evidenceApprovedShort')}</span></span>
              </button>
            </li>)}
          </ul>}
        </section>
        <section aria-labelledby="audit-create-heading" className="food-finance-panel">
          <h2 id="audit-create-heading" className="food-finance-section">{text('createTitle')}</h2>
          <form className="audit-finance-form mt-3 space-y-3" onSubmit={create} data-track-private>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">{text('titleLabel')}
              <input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal dark:border-gray-700 dark:bg-gray-900" />
            </label>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">{text('typeLabel')}
              <select value={auditType} onChange={(event) => setAuditType(event.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal dark:border-gray-700 dark:bg-gray-900">
                <option value="financial">{text('typeFinancial')}</option>
                <option value="compliance">{text('typeCompliance')}</option>
                <option value="tax">{text('typeTax')}</option>
                <option value="operational">{text('typeOperational')}</option>
                <option value="other">{text('typeOther')}</option>
              </select>
            </label>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">{text('scopeLabel')}
              <textarea value={scope} onChange={(event) => setScope(event.target.value)} required maxLength={2000} rows={3}
                placeholder={text('scopePlaceholder')}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal dark:border-gray-700 dark:bg-gray-900" />
            </label>
            <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">{text('auditorEmailLabel')}
              <input type="email" value={auditorEmail} onChange={(event) => setAuditorEmail(event.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-normal dark:border-gray-700 dark:bg-gray-900" />
              <span className="mt-1 block font-normal text-fg-gray-muted">{text('auditorEmailHelp')}</span>
            </label>
            <button type="submit" disabled={busy || !title.trim() || !scope.trim()} className="food-button food-button--primary">{text('create')}</button>
          </form>
        </section>
      </div>}
    </main>
    <Footer />
  </div>;
}
