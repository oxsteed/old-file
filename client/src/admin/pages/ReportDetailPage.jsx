import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import useDestructiveConfirm from '../hooks/useDestructiveConfirm';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { adminDateTime } from '../lib/formatters';

// C10 (D-1025, P2-10): the standalone report detail route. The list queue
// had no single-report read, so this page is backed by the new
// GET /admin/reports/:reportId endpoint; actions reuse the review PUT.
export default function ReportDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();
  const [acting, setActing] = useState(null);
  const [message, setMessage] = useState(null);

  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    const { data: res } = await adminApi.get(`/admin/reports/${id}`, { signal });
    return { report: res.report || null };
  }, [id]);
  const report = data?.report || null;

  const handleAction = async (action) => {
    const actionLabel = t(`adminReports.action.${action}`, { defaultValue: action });
    const ok = await confirmDestructive({
      description: `${actionLabel}?`,
      confirmLabel: actionLabel,
    });
    if (!ok) return;
    setActing(action);
    setMessage(null);
    try {
      await adminApi.put(`/admin/reports/${id}`, { action, action_taken: actionLabel });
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
          {String(report.status || '').toLowerCase() === 'pending' && (
            <div className="mt-4 flex flex-wrap gap-2">
              {[
                { action: 'dismiss', label: t('adminReports.dismiss'), cls: 'bg-surf-gray-700 text-fg-gray hover:bg-surf-gray-600' },
                { action: 'warn_user', label: t('adminReports.actionShort.warn_user'), cls: 'bg-surf-yellow-900 text-fg-yellow hover:bg-surf-yellow-800' },
                { action: 'remove_content', label: t('adminReports.actionShort.remove_content'), cls: 'bg-surf-red-900 text-fg-red hover:bg-surf-red-800' },
                { action: 'escalate', label: t('adminReports.actionShort.escalate'), cls: 'bg-surf-orange-900 text-fg-orange hover:bg-surf-orange-800' },
              ].map(({ action, label, cls }) => (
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
