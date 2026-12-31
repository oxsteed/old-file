import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../hooks/useAuth';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import useDestructiveConfirm from '../hooks/useDestructiveConfirm';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { adminDateTime } from '../lib/formatters';

// Guest reports identify a guest inquiry, not a user account. A moderator
// may triage/escalate the report without seeing the conversation. Opening
// text is a separate, explicit super-admin investigation with a logged
// reason, using the existing break-glass endpoint (no automatic read).
function GuestInquiryEvidence({ inquiryId, onInvestigated }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [reason, setReason] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const activeRequest = useRef(null);
  useEffect(() => {
    setReason(''); setResult(null); setBusy(false); setError('');
    return () => activeRequest.current?.abort();
  }, [user?.id, user?.role, inquiryId]);
  if (user?.role !== 'super_admin') return (
    <p className="mt-3 break-all text-xs text-fg-gray-muted">{t('adminReports.evidence')}: {inquiryId}</p>
  );
  const load = async (page) => {
    if (reason.trim().length < 10 || busy) return;
    activeRequest.current?.abort();
    const controller = new AbortController();
    activeRequest.current = controller;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const { data } = await adminApi.get(`/admin/super/guest-inquiries/${encodeURIComponent(inquiryId)}`, {
        headers: { 'x-break-glass-reason': reason.trim() },
        params: { limit: 50, ...(page ? { page } : {}) },
        signal: controller.signal,
      });
      if (controller.signal.aborted || activeRequest.current !== controller) return;
      // Render only conversation evidence; never display guest contact
      // addresses, token material or unrelated monetary artifacts here.
      setResult({ inbound: data.guest_inquiry?.message || '', messages: data.messages || [], total: data.messages_total, page: data.messages_page, limit: data.messages_limit });
      onInvestigated?.();
    } catch (err) {
      if (!controller.signal.aborted && activeRequest.current === controller) setError(err.response?.data?.error || t('superConversations.errorLoadThread'));
    } finally {
      if (!controller.signal.aborted && activeRequest.current === controller) setBusy(false);
    }
  };
  return (
    <section className="mt-4 space-y-3 rounded-xl border border-line-gray-700 p-4">
      <p className="break-all text-xs text-fg-gray-muted">{t('adminReports.evidence')}: {inquiryId}</p>
      <h3 className="text-sm font-semibold text-fg-gray">{t('superConversations.breakGlassTitle')}</h3>
      <p className="text-xs text-fg-gray-muted">{t('superConversations.breakGlassBody')}</p>
      <form className="space-y-2" onSubmit={event => { event.preventDefault(); void load(); }}>
        <label className="block text-xs text-fg-gray-muted" htmlFor="guest-report-review-reason">{t('superConversations.whyPlaceholder')}</label>
        <textarea id="guest-report-review-reason" className="w-full rounded-lg border border-line-gray-700 bg-surf-gray-700 p-2 text-sm text-fg-gray" value={reason} onChange={event => { setReason(event.target.value); setResult(null); }} maxLength={2000} rows={3} disabled={busy} />
        <button type="submit" className="rounded-lg bg-solid-orange px-3 py-2 text-xs font-semibold text-on-solid disabled:opacity-85" disabled={busy || reason.trim().length < 10}>
          {busy ? t('superConversations.loading') : t('superConversations.openWithAudit')}
        </button>
      </form>
      {error && <p role="alert" className="text-xs text-fg-red-muted">{error}</p>}
      {result && (
        <div className="space-y-2">
          <p className="text-xs text-fg-gray-muted">{t('superConversations.auditBanner', { reason: reason.trim() })}</p>
          {result.inbound && <p className="whitespace-pre-wrap break-words rounded-lg bg-surf-gray-700 p-2 text-sm text-fg-gray">{result.inbound}</p>}
          {result.messages.length === 0 && !result.inbound ? <p className="text-xs text-fg-gray-muted">{t('superConversations.noMessages')}</p> : (
            <ol className="max-h-96 space-y-2 overflow-auto">
              {result.messages.map(message => (
                <li key={message.id} className="rounded-lg bg-surf-gray-700 p-2">
                  <p className="text-xs text-fg-gray-muted">{message.sender_type} · {adminDateTime(message.created_at)}</p>
                  <p className="whitespace-pre-wrap break-words text-sm text-fg-gray">{message.content || ''}</p>
                </li>
              ))}
            </ol>
          )}
          <div className="flex items-center gap-2 text-xs text-fg-gray-muted">
            <button type="button" disabled={busy || result.page <= 1} onClick={() => void load(result.page - 1)} className="rounded border border-line-gray-700 px-2 py-1 disabled:opacity-85" aria-label={t('adminOpsAudit.previous')}>←</button>
            <span>{t('adminReports.pageOf', { page: result.page, total: Math.max(1, Math.ceil(result.total / result.limit)) })}</span>
            <button type="button" disabled={busy || result.page * result.limit >= result.total} onClick={() => void load(result.page + 1)} className="rounded border border-line-gray-700 px-2 py-1 disabled:opacity-85" aria-label={t('adminOpsAudit.next')}>→</button>
          </div>
          <button type="button" className="text-xs text-fg-gray-muted underline" onClick={() => { setResult(null); setReason(''); }}>{t('superConversations.cancel')}</button>
        </div>
      )}
    </section>
  );
}

// C10 (D-1025, P2-10): the standalone report detail route. The list queue
// had no single-report read, so this page is backed by the new
// GET /admin/reports/:reportId endpoint; actions reuse the review PUT.
export default function ReportDetailPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { id } = useParams();
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();
  const [acting, setActing] = useState(null);
  const [message, setMessage] = useState(null);
  const [investigated, setInvestigated] = useState(false);
  const [closureReason, setClosureReason] = useState('');

  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data: res } = await adminApi.get(`/admin/reports/${id}`, { signal });
    return { report: res.report || null };
  }, [id]);
  const report = data?.report || null;
  useEffect(() => { setInvestigated(false); setClosureReason(''); }, [report?.id, report?.status, user?.id, user?.role]);

  const handleAction = async (action, reason) => {
    const actionLabel = t(`adminReports.action.${action}`, { defaultValue: action });
    const ok = await confirmDestructive({
      description: `${actionLabel}?`,
      confirmLabel: actionLabel,
    });
    if (!ok) return;
    setActing(action);
    setMessage(null);
    try {
      await adminApi.put(`/admin/reports/${id}`, { action, action_taken: reason?.trim() || actionLabel });
      setMessage({ type: 'success', text: t('adminReports.actionSuccess', { action: t(`adminReports.actionShort.${action}`, { defaultValue: action }) }) });
      reload();
    } catch (err) {
      setMessage({ type: 'error', text: err.response?.data?.error || t('adminReports.actionFailed') });
    } finally {
      setActing(null);
    }
  };

  return (
    <div className="p-8">
      {confirmDialog}
      <Link
        to="/admin/reports"
        className="inline-flex items-center gap-2 text-sm font-medium text-fg-gray-muted hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
      >
        ← {t('adminReports.detailBack')}
      </Link>
      {loading ? (
        <div className="py-16 text-center text-fg-gray-muted">{t('adminReports.detailLoading')}</div>
      ) : error ? (
        <AdminErrorState
          title={t('adminReports.detailLoadFailed')}
          message={error?.response?.data?.error || t('adminReports.detailLoadFailed')}
          onRetry={reload}
        />
      ) : !report ? (
        <div className="py-16 text-center text-fg-gray-muted">{t('adminReports.detailNotFound')}</div>
      ) : (
        <div className="mt-6 rounded-2xl border border-line-gray-700 bg-surf-gray-800 p-5">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="rounded bg-surf-gray-700 px-2 py-0.5 text-xs font-semibold uppercase tracking-wider text-fg-gray">
              {report.target_type}
            </span>
            <span className="rounded-full px-2 py-0.5 text-xs font-medium capitalize">
              {report.reason}
            </span>
            <span className="text-xs text-fg-gray-muted">{adminDateTime(report.created_at)}</span>
            <span className="text-xs capitalize text-fg-gray-muted">{report.status}</span>
          </div>
          <p className="text-sm text-fg-gray">{report.description || t('adminReports.noDescription')}</p>
          {report.target_id && report.target_type === 'job' && (
            <Link to={`/admin/jobs/${report.target_id}`} className="mt-2 inline-flex text-xs font-medium text-fg-orange-muted hover:text-fg-orange">
              {t('adminReports.viewReportedJob')} →
            </Link>
          )}
          {report.target_id && report.target_type === 'user' && (
            <Link to={`/admin/users/${report.target_id}`} className="mt-2 inline-flex text-xs font-medium text-fg-orange-muted hover:text-fg-orange">
              {t('adminReports.viewReportedUser')} →
            </Link>
          )}
          {report.target_type === 'guest_inquiry' && report.target_id && (
            <GuestInquiryEvidence key={`${report.target_id}:${report.status}`} inquiryId={report.target_id} onInvestigated={() => setInvestigated(true)} />
          )}
          <p className="mt-2 text-xs text-fg-gray-muted">
            {t('adminReports.reportedBy')} <span className="text-fg-gray-muted">{report.reporter_name || t('adminReports.anonymous')} - {report.reporter_email || ''}</span>
          </p>
          {report.reviewed_by_name && (
            <p className="mt-1 text-xs text-fg-gray-muted">
              {t('adminReports.reviewedBy')} <span className="text-fg-gray-muted">{report.reviewed_by_name}</span>
            </p>
          )}
          {message && (
            <div className={`mt-4 rounded-xl px-4 py-3 text-sm ${message.type === 'success' ? 'border border-line-green-700 bg-surf-green-900 text-fg-green' : 'border border-line-red-700 bg-surf-red-900 text-fg-red'}`}>
              {message.text}
            </div>
          )}
          {report.target_type === 'guest_inquiry' && report.status === 'escalated' && user?.role === 'super_admin' && (
            <form className="mt-4 space-y-2 border-t border-line-gray-700 pt-3" onSubmit={event => {
              event.preventDefault();
              if (investigated && closureReason.trim().length >= 10) void handleAction('dismiss', closureReason);
            }}>
              <label className="block text-xs text-fg-gray-muted" htmlFor="guest-report-closure-reason">{t('adminReports.adminNotes')}</label>
              <textarea id="guest-report-closure-reason" className="w-full rounded-lg border border-line-gray-700 bg-surf-gray-700 p-2 text-sm text-fg-gray" value={closureReason} maxLength={2000} onChange={event => setClosureReason(event.target.value)} disabled={!investigated || acting === 'dismiss'} rows={3} placeholder={t('adminReports.adminNotesPlaceholder')} />
              <button type="submit" className="rounded-lg bg-surf-gray-700 px-3 py-2 text-xs font-semibold text-fg-gray disabled:opacity-85" disabled={!investigated || closureReason.trim().length < 10 || acting === 'dismiss'}>
                {t('adminReports.dismiss')}
              </button>
            </form>
          )}
          {String(report.status || '').toLowerCase() === 'pending' && (
            <div className="mt-4 flex flex-wrap gap-2">
              {[
                { action: 'dismiss', label: t('adminReports.dismiss'), cls: 'bg-surf-gray-700 text-fg-gray hover:bg-surf-gray-600' },
                { action: 'warn_user', label: t('adminReports.actionShort.warn_user'), cls: 'bg-surf-yellow-900 text-fg-yellow hover:bg-surf-yellow-800' },
                { action: 'remove_content', label: t('adminReports.actionShort.remove_content'), cls: 'bg-surf-red-900 text-fg-red hover:bg-surf-red-800' },
                { action: 'escalate', label: t('adminReports.actionShort.escalate'), cls: 'bg-surf-orange-900 text-fg-orange hover:bg-surf-orange-800' },
              ].filter(({ action }) => report.target_type !== 'guest_inquiry' || ['dismiss', 'escalate'].includes(action)).map(({ action, label, cls }) => (
                <button
                  key={action}
                  onClick={() => handleAction(action)}
                  disabled={acting === action}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition disabled:opacity-85 ${cls}`}
                >
                  {acting === action ? '...' : label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
