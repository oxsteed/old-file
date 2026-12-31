import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { serverErrorMessage } from '../lib/RsdPager';
import { adminDateTime } from '../lib/formatters';
import { createMessageRequestId } from '../../lib/messageRequestId';
import { collectAdminActionStepup } from '../lib/adminActionStepup';
import { restaurantCaseStatusLabel, restaurantCaseStatusTone, restaurantOwnerLabel } from '../lib/restaurantAdminPresentation';
import '../../styles/FoodExperience.css';
import '../../styles/AdminRestaurantExperience.css';
import './RestaurantAdminOperations.css';

// Admin restaurant support case detail (findings 7, 19): the admin surface
// calls the admin endpoints, never the customer endpoints, and includes the
// admin reply control (sender type oxsteed) plus assign, escalate,
// deescalate, approve-resolution, close, and reopen.
const MONEY_RESOLUTIONS = new Set(['refund', 'partial_refund', 'store_credit']);

export default function RestaurantSupportCase() {
  const { caseId } = useParams();
  return <RestaurantSupportCaseBody key={caseId} caseId={caseId} />;
}

function RestaurantSupportCaseBody({ caseId }) {
  const { t } = useTranslation();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [reply, setReply] = useState('');
  const [assignTo, setAssignTo] = useState('');
  const [approveResolution, setApproveResolution] = useState('');
  const [approveAmount, setApproveAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(null);

  const { data, loading, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get(`/admin/restaurants/support/cases/${caseId}`, { signal, timeout: 15000 });
    return body;
  }, [caseId]);

  const supportCase = data?.case && String(data.case.id) === String(caseId) ? data.case : null;
  const messages = data?.messages || [];
  const events = data?.events || [];

  const runAction = async (path, body, successKey) => {
    setBusy(true);
    setActionError('');
    setNotice('');
    try {
      // Money resolutions are bound to this exact approved integer amount
      // by the existing server challenge, then queued for a second admin.
      // Non-money resolutions retain their original direct workflow.
      const isMoney = path === '/approve-resolution' && MONEY_RESOLUTIONS.has(body.resolution);
      let payload = body;
      if (isMoney) {
        if (!Number.isSafeInteger(body.amountCents) || body.amountCents <= 0) {
          setActionError(t('adminRestaurantSupportCase.validResolutionAmount'));
          return;
        }
        const stepup = await collectAdminActionStepup(adminApi,
          `/admin/restaurants/support/cases/${caseId}/stepup-challenges/approve-resolution`, t, body);
        if (!active.current) return;
        payload = { ...body, ...stepup };
      }
      if (!active.current) return;
      const result = await adminApi.post(`/admin/restaurants/support/cases/${caseId}${path}`, payload);
      if (!active.current) return;
      setNotice(isMoney && (result.status === 202 || result.data?.code === 'money_movement_pending_approval')
        ? t('adminRestaurantSupportCase.resolutionQueued') : t(successKey));
      reload();
    } catch (err) {
      if (active.current) setActionError(serverErrorMessage(err, t('adminRestaurantSupportCase.actionFailed')));
    } finally {
      if (active.current) setBusy(false);
    }
  };

  const sendReply = async () => {
    if (!reply.trim()) return;
    setBusy(true);
    setActionError('');
    try {
      await adminApi.post(`/admin/restaurants/support/cases/${caseId}/messages`, {
        message: reply.trim(),
        clientMessageId: createMessageRequestId(),
      });
      if (!active.current) return;
      setReply('');
      setNotice(t('adminRestaurantSupportCase.replySent'));
      reload();
    } catch (err) {
      if (active.current) setActionError(serverErrorMessage(err, t('adminRestaurantSupportCase.actionFailed')));
    } finally {
      if (active.current) setBusy(false);
    }
  };

  return (
    <div className="food-experience food-experience--admin restaurant-admin-operations p-6">
      <Link to="/admin/restaurants/support" className="food-button food-button--secondary admin-experience-control">
        {t('adminRestaurantSupportCase.backToQueue')}
      </Link>
      {loading && <p role="status" className="mt-4 admin-experience-muted">{t('common.loading')}</p>}
      {loadError && !loading && (
        <div className="mt-4">
          <AdminErrorState message={serverErrorMessage(loadError, t('adminRestaurantSupportCase.loadFailed'))} onRetry={reload} />
        </div>
      )}
      {!loading && !loadError && !supportCase && (
        <p className="mt-4 text-fg-gray-muted">{t('adminRestaurantSupportCase.empty')}</p>
      )}
      {!loading && !loadError && supportCase && (
        <div className="mt-4 space-y-6">
          <div>
            <h1 className="admin-experience-heading">
              {supportCase.public_case_number || `#${supportCase.id}`} · {supportCase.title || supportCase.issue_type}
            </h1>
            <p className="mt-1 text-sm text-fg-gray-muted">
              <span className="admin-experience-status" data-tone={restaurantCaseStatusTone(supportCase.status)}>{restaurantCaseStatusLabel(t,supportCase.status)}</span> · {restaurantOwnerLabel(t,supportCase.owner_type)} · {t('adminRestaurantSupportCase.restaurant', { id: supportCase.restaurant_id })}
              {supportCase.order_id ? ` · ${t('adminRestaurantSupportCase.order', { id: supportCase.order_id })}` : ''}
            </p>
            <p className="mt-2 text-sm text-fg-gray">{supportCase.description}</p>
            {supportCase.final_resolution && (
              <p className="mt-2 text-sm text-fg-amber">
                {t('adminRestaurantSupportCase.offeredResolution', { resolution: supportCase.final_resolution, amount: supportCase.resolution_amount_cents ?? '' })}
              </p>
            )}
          </div>

          {actionError && (
            <div className="rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">{actionError}</div>
          )}
          {notice && (
            <div className="rounded border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">{notice}</div>
          )}

          <section className="admin-experience-panel">
            <h2 className="admin-experience-section-title">{t('adminRestaurantSupportCase.messagesTitle')}</h2>
            {messages.length === 0 && <p className="text-sm text-fg-gray-muted">{t('adminRestaurantSupportCase.noMessages')}</p>}
            <div className="space-y-3">
              {messages.map((message) => (
                <div key={message.id} className="rounded-lg bg-surf-slate-800 p-3">
                  <p className="text-xs text-fg-gray-muted">
                    {message.sender_type} · {adminDateTime(message.created_at)}
                    {message.internal_note ? ` · ${t('adminRestaurantSupportCase.internalNote')}` : ''}
                  </p>
                  <p className="mt-1 text-sm text-fg-gray-strong">{message.message}</p>
                </div>
              ))}
            </div>
          </section>

          <section data-mobile-composer="dock" className="admin-experience-panel">
            <h2 className="admin-experience-section-title">{t('adminRestaurantSupportCase.replyTitle')}</h2>
            <p className="mb-2 text-xs text-fg-gray-muted">{t('adminRestaurantSupportCase.replyNote')}</p>
            <textarea
              aria-label={t('adminRestaurantSupportCase.replyTitle')}
              data-track-private
              value={reply}
              onChange={(event) => setReply(event.target.value)}
              rows={4}
              className="w-full rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white"
            />
            <button
              type="button"
              disabled={busy || !reply.trim()}
              onClick={sendReply}
              className="food-button food-button--primary mt-2"
            >
              {t('adminRestaurantSupportCase.sendReply')}
            </button>
          </section>

          <section className="admin-experience-panel">
            <h2 className="admin-experience-section-title">{t('adminRestaurantSupportCase.actionsTitle')}</h2>
            <div className="flex flex-wrap items-center gap-2">
              <input
                aria-label={t('adminRestaurantSupportCase.assignPlaceholder')}
                value={assignTo}
                onChange={(event) => setAssignTo(event.target.value)}
                placeholder={t('adminRestaurantSupportCase.assignPlaceholder')}
                className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white"
              />
              <button type="button" disabled={busy} onClick={() => runAction('/assign', { assignedToUserId: assignTo || null }, 'adminRestaurantSupportCase.assigned')} className="food-button food-button--secondary">
                {t('adminRestaurantSupportCase.assign')}
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirm({ action: 'escalate', title: t('adminRestaurantSupportCase.escalate'), body: { ownerType: 'oxsteed' } })} className="food-button food-button--secondary">
                {t('adminRestaurantSupportCase.escalate')}
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirm({ action: 'deescalate', title: t('adminRestaurantSupportCase.deescalate'), body: {} })} className="food-button food-button--secondary">
                {t('adminRestaurantSupportCase.deescalate')}
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirm({ action: 'close', title: t('adminRestaurantSupportCase.close'), body: {} })} className="food-button food-button--secondary">
                {t('adminRestaurantSupportCase.close')}
              </button>
              <button type="button" disabled={busy} onClick={() => runAction('/reopen', {}, 'adminRestaurantSupportCase.reopened')} className="food-button food-button--secondary">
                {t('adminRestaurantSupportCase.reopen')}
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <select aria-label={t('adminRestaurantSupportCase.approvePlaceholder')} value={approveResolution} onChange={(event) => { setApproveResolution(event.target.value); setApproveAmount(''); }} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white">
                <option value="">{t('adminRestaurantSupportCase.approvePlaceholder')}</option>
                {['refund', 'partial_refund', 'store_credit', 'apology_only', 'replacement'].map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
              </select>
              <input
                aria-label={t('adminRestaurantSupportCase.amountPlaceholder')}
                value={approveAmount}
                disabled={!MONEY_RESOLUTIONS.has(approveResolution)}
                onChange={(event) => setApproveAmount(event.target.value.replace(/[^0-9]/g, ''))}
                placeholder={t('adminRestaurantSupportCase.amountPlaceholder')}
                inputMode="numeric"
                className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white"
              />
              <button
                type="button"
                disabled={busy || !approveResolution || (MONEY_RESOLUTIONS.has(approveResolution) && (!Number.isSafeInteger(Number(approveAmount)) || Number(approveAmount) <= 0))}
                onClick={() => setConfirm({ action: 'approve', title: t('adminRestaurantSupportCase.approve'), body: { resolution: approveResolution, amountCents: MONEY_RESOLUTIONS.has(approveResolution) ? Number(approveAmount) : null } })}
                className="food-button food-button--secondary"
              >
                {t('adminRestaurantSupportCase.approve')}
              </button>
            </div>
            <p className="mt-2 text-xs text-fg-gray-muted">{t('adminRestaurantSupportCase.approveNote')}</p>
          </section>

          {events.length > 0 && (
            <section className="admin-experience-panel">
              <h2 className="admin-experience-section-title">{t('adminRestaurantSupportCase.eventsTitle')}</h2>
              <div className="space-y-2">
                {events.map((event) => (
                  <p key={event.id} className="text-xs text-fg-gray-muted">
                    {adminDateTime(event.created_at)} · {event.actor_type} · {event.event_type}
                  </p>
                ))}
              </div>
            </section>
          )}
        </div>
      )}
      {confirm && (
        <ConfirmDialog
          open
          title={confirm.title}
          message={t('adminRestaurantSupportCase.confirmAction')}
          confirmLabel={confirm.title}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            setConfirm(null);
            const path = confirm.action === 'approve' ? '/approve-resolution' : `/${confirm.action}`;
            await runAction(path, confirm.body, 'adminRestaurantSupportCase.actionDone');
          }}
        />
      )}
    </div>
  );
}
