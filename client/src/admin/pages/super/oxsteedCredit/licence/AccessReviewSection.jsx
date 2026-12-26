import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { exactAdminInteger } from '../../../../lib/creditAdminAmounts';
import adminApi from '../../../../../lib/adminApi';
import { AdminActionDialog, useCreditDialog } from '../shared';
import {
  ActionButton, LICENCE_API, LicenceTable, Notices, Panel, useOversightRequest, useLicenceAction, useLicenceGet,
} from './licenceShared';

/**
 * Quarterly access review (§9): every admin role, permission grant and API
 * key is kept or revoked by an admin who is not the subject; completing the
 * review (which applies the revocations) needs a second admin.
 */
export default function AccessReviewSection() {
  const { t } = useTranslation('credit');
  const reviews = useLicenceGet('/access-reviews', undefined, data => Array.isArray(data.reviews));
  const [openId, setOpenId] = useState(null);
  const action = useLicenceAction();
  const requestOversight = useOversightRequest();
  const { dialog, requestDialog, resolveDialog } = useCreditDialog();

  const ensure = async () => {
    const result = await action.run(() => adminApi.post(`${LICENCE_API}/access-reviews/ensure`), 'adminLicence.done');
    if (result) reviews.reload();
  };

  return (
    <div className="space-y-4">
      <Notices notice={action.notice} error={action.error || reviews.error} />
      <Panel
        title={t('adminLicence.reviewsTitle')}
        detail={t('adminLicence.reviewsDetail')}
        actions={<ActionButton disabled={action.busy || !action.canWrite || !reviews.ready} onClick={ensure}>{t('adminLicence.ensureReview')}</ActionButton>}
      >
        <LicenceTable
          loading={reviews.loading}
          error={reviews.error}
          onRetry={reviews.reload}
          rows={reviews.data?.reviews || []}
          columns={[
            { key: 'period_label', label: 'period' },
            { key: 'status' },
            { key: 'item_count', label: 'count' },
            { key: 'undecided' },
            { key: 'due_at', label: 'due', kind: 'date' },
            { key: 'completed_at', label: 'date', kind: 'date' },
          ]}
          actions={(row) => (
            <>
              <ActionButton disabled={action.busy || !reviews.ready} onClick={() => setOpenId(openId === row.id ? null : row.id)}>{openId === row.id ? t('adminLicence.hide') : t('adminLicence.open')}</ActionButton>
              {row.status === 'open' && exactAdminInteger(row.undecided) === 0n && (
                <ActionButton tone="primary" disabled={action.busy || !action.canWrite || !reviews.ready} onClick={() => action.run(() => reviews.isCurrent() && action.guard() ? requestOversight('credit_access_review_complete', { reviewId: row.id }) : null, 'adminLicence.requested')}>{t('adminLicence.requestCompletion')}</ActionButton>
              )}
            </>
          )}
        />
      </Panel>
      {openId && reviews.ready && reviews.data.reviews.some(row => String(row.id) === String(openId)) && <ReviewItems key={openId} reviewId={openId} action={action} requestDialog={requestDialog} onChanged={reviews.reload} />}
      <AdminActionDialog redesigned dialog={dialog} onResolve={resolveDialog} />
    </div>
  );
}

function ReviewItems({ reviewId, action, requestDialog, onChanged }) {
  const { t } = useTranslation('credit');
  const review = useLicenceGet(`/access-reviews/${encodeURIComponent(reviewId)}`, undefined,
    data => String(data.review?.id) === String(reviewId) && Array.isArray(data.items) && data.items.every(item => String(item.review_id) === String(reviewId)));
  const decide = (item, decision) => action.run(async () => {
    if (!review.isCurrent() || !action.guard() || !item.user_id || String(item.user_id) === String(action.actorId)) return null;
    let note = null;
    if (decision === 'revoke') {
      note = await requestDialog({ kind: 'text', title: t('adminLicence.revoke'), description: t('adminLicence.revokeHelp'), label: t('adminLicence.col.reason'), maxLength: 1000 });
      if (!note || !review.isCurrent() || !action.guard()) return null;
      if (note.trim().length < 5) { action.setError(t('adminLicence.revokeHelp')); return null; }
    }
    if (!review.isCurrent() || !action.guard()) return null;
    const result = await adminApi.post(`${LICENCE_API}/access-reviews/${encodeURIComponent(reviewId)}/items/${encodeURIComponent(item.id)}/decision`, { decision, note });
    if (result && action.guard()) { review.reload(); onChanged(); }
    return result;
  }, 'adminLicence.done');
  const open = review.ready && review.data?.review?.status === 'open';
  return (
    <Panel title={t('adminLicence.reviewItemsTitle', { period: review.data?.review?.period_label || '' })}>
      <LicenceTable
          loading={review.loading}
          error={review.error}
          onRetry={review.reload}
        rows={review.data?.items || []}
        columns={[
          { key: 'subject_type', label: 'type' },
          { key: 'subject_email', label: 'user' },
          { key: 'snapshot', label: 'access', render: (v) => <code dir="ltr" className="break-all">{v?.role || v?.permission || v?.name || JSON.stringify(v)}</code> },
          { key: 'decision' },
          { key: 'note', label: 'reason' },
          { key: 'decided_at', label: 'date', kind: 'date' },
        ]}
        actions={(item) => open && (String(item.user_id) === String(action.actorId) ? <span className="ca-muted">{t('adminLicence.ownAccessReview')}</span> : (
          <>
            <ActionButton disabled={action.busy || !action.canWrite || !item.user_id || !review.ready} onClick={() => decide(item, 'keep')}>{t('adminLicence.keep')}</ActionButton>
            <ActionButton tone="danger" disabled={action.busy || !action.canWrite || !item.user_id || !review.ready} onClick={() => decide(item, 'revoke')}>{t('adminLicence.revoke')}</ActionButton>
          </>
        ))}
      />
    </Panel>
  );
}
