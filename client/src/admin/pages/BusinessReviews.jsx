import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import adminApi from '../../lib/adminApi';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { adminDateTime } from '../lib/formatters';

/**
 * BO-B3 + BO-A6 (G5 audit-fix): the two business-owner admin queues had
 * server APIs and no client caller, so Stripe-linked ownership transfers
 * stalled in awaiting_admin and listing claims waited unseen. One page
 * carries both queues; both sit behind the same manage_operations grant
 * the server requires. Claim approval only queues for a second admin
 * (BO-5 two-admin rule) and the UI says so; transfer approval completes
 * the transfer, which clears the former owner's payout account.
 */

const RELATIONSHIPS = ['owner', 'officer', 'authorized_manager'];

function SectionShell({ title, subtitle, count, children }) {
  return (
    <section className="mb-6 rounded-xl border border-gray-300 dark:border-gray-700 bg-gray-100/50 dark:bg-gray-800/50 p-4 sm:p-5">
      <h2 className="text-base font-semibold text-gray-900 dark:text-white">
        {title}
        {typeof count === 'number' && (
          <span className="ml-2 rounded-full bg-yellow-500/15 px-2 py-0.5 text-xs font-medium text-yellow-700 dark:text-yellow-300">
            {count}
          </span>
        )}
      </h2>
      <p className="mt-0.5 text-sm text-fg-gray dark:text-gray-400">{subtitle}</p>
      {children}
    </section>
  );
}

function QueueState({ loading, error, empty, emptyText, loadingText, onRetry }) {
  if (error) return <div className="mt-3"><AdminErrorState onRetry={onRetry} /></div>;
  if (loading) return <p className="mt-3 text-sm text-fg-gray dark:text-gray-400" role="status">{loadingText}</p>;
  if (empty) return <p className="mt-3 text-sm text-fg-gray dark:text-gray-400">{emptyText}</p>;
  return null;
}

function DecisionButtons({ onApprove, onReject, approveLabel, rejectLabel }) {
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      <button
        type="button"
        onClick={onApprove}
        className="rounded-md bg-solid-green px-3 py-1.5 text-sm font-medium text-on-solid hover:bg-solid-green-hover"
        data-track-private
      >
        {approveLabel}
      </button>
      <button
        type="button"
        onClick={onReject}
        className="rounded-md border border-line-red-400 px-3 py-1.5 text-sm font-medium text-red-600 hover:bg-red-500/10 dark:border-red-500 dark:text-red-400"
        data-track-private
      >
        {rejectLabel}
      </button>
    </div>
  );
}

function ListingClaimsSection() {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState(null);
  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const { data: payload } = await adminApi.get('/admin/business-listing-claims', {
      params: { status: 'pending' }, signal,
    });
    return { claims: payload.claims || [] };
  }, []);
  const claims = data?.claims ?? [];

  async function decide(reason) {
    const { claim, decision } = dialog;
    const { data: result } = await adminApi.post(
      `/admin/business-listing-claims/${claim.id}/decision`,
      { decision, ...(reason ? { reason } : {}) },
    );
    toast.success(t(result?.queued
      ? 'adminBusinessReviews.claims.queuedToast'
      : 'adminBusinessReviews.claims.rejectedToast'));
    await reload();
  }

  return (
    <SectionShell
      title={t('adminBusinessReviews.claims.title')}
      subtitle={t('adminBusinessReviews.claims.subtitle')}
      count={data ? claims.length : undefined}
    >
      <QueueState
        loading={loading && !data}
        error={error}
        empty={Boolean(data) && claims.length === 0}
        emptyText={t('adminBusinessReviews.claims.empty')}
        loadingText={t('adminBusinessReviews.loading')}
        onRetry={reload}
      />
      {claims.length > 0 && (
        <ul className="mt-3 space-y-3">
          {claims.map((claim) => {
            const claimant = [claim.first_name, claim.last_name].filter(Boolean).join(' ') || claim.claimant_email;
            const place = [claim.region, claim.postal_code].filter(Boolean).join(' ');
            return (
              <li key={claim.id} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 p-4">
                <p className="font-medium text-gray-900 dark:text-white">
                  {t('adminBusinessReviews.claims.claimLine', {
                    listing: claim.listing_name, business: claim.business_name,
                  })}
                </p>
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-fg-gray dark:text-gray-400">
                  <span>{t('adminBusinessReviews.claims.claimant', { name: claimant, email: claim.claimant_email })}</span>
                  <span>
                    {RELATIONSHIPS.includes(claim.relationship)
                      ? t(`adminBusinessReviews.claims.relationship.${claim.relationship}`)
                      : claim.relationship}
                  </span>
                  {place && <span>{place}</span>}
                  <span className={claim.contact_match
                    ? 'font-medium text-green-700 dark:text-green-400'
                    : 'font-medium text-yellow-700 dark:text-yellow-300'}
                  >
                    {t(claim.contact_match
                      ? 'adminBusinessReviews.claims.contactMatch'
                      : 'adminBusinessReviews.claims.contactNoMatch')}
                  </span>
                  <span>{t('adminBusinessReviews.submittedAt', { date: adminDateTime(claim.created_at) })}</span>
                </div>
                <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">
                  <span className="font-medium">{t('adminBusinessReviews.claims.evidence')}: </span>
                  {claim.evidence}
                </p>
                <DecisionButtons
                  approveLabel={t('adminBusinessReviews.approve')}
                  rejectLabel={t('adminBusinessReviews.reject')}
                  onApprove={() => setDialog({ claim, decision: 'approve' })}
                  onReject={() => setDialog({ claim, decision: 'reject' })}
                />
              </li>
            );
          })}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(dialog)}
        title={t(dialog?.decision === 'reject'
          ? 'adminBusinessReviews.claims.rejectTitle'
          : 'adminBusinessReviews.claims.approveTitle')}
        message={dialog && t(dialog.decision === 'reject'
          ? 'adminBusinessReviews.claims.rejectMessage'
          : 'adminBusinessReviews.claims.approveMessage', {
          listing: dialog.claim.listing_name, business: dialog.claim.business_name,
        })}
        confirmLabel={t(dialog?.decision === 'reject'
          ? 'adminBusinessReviews.reject'
          : 'adminBusinessReviews.approve')}
        danger={dialog?.decision === 'reject'}
        requireReason={dialog?.decision === 'reject'}
        reasonLabel={t('adminBusinessReviews.reasonLabel')}
        reasonPlaceholder={t('adminBusinessReviews.claims.reasonPlaceholder')}
        onConfirm={decide}
        onClose={() => setDialog(null)}
      />
    </SectionShell>
  );
}

function OwnershipTransfersSection() {
  const { t } = useTranslation();
  const [dialog, setDialog] = useState(null);
  const { data, error, loading, reload } = useAbortableFetch(async (signal) => {
    const { data: payload } = await adminApi.get('/admin/business-ownership-transfers', { signal });
    return { transfers: payload.transfers || [] };
  }, []);
  const transfers = data?.transfers ?? [];

  async function decide(reason) {
    const { transfer, decision } = dialog;
    await adminApi.post(
      `/admin/business-ownership-transfers/${transfer.id}/decision`,
      { decision, ...(reason ? { note: reason } : {}) },
    );
    toast.success(t(decision === 'approve'
      ? 'adminBusinessReviews.transfers.approvedToast'
      : 'adminBusinessReviews.transfers.rejectedToast'));
    await reload();
  }

  return (
    <SectionShell
      title={t('adminBusinessReviews.transfers.title')}
      subtitle={t('adminBusinessReviews.transfers.subtitle')}
      count={data ? transfers.length : undefined}
    >
      <QueueState
        loading={loading && !data}
        error={error}
        empty={Boolean(data) && transfers.length === 0}
        emptyText={t('adminBusinessReviews.transfers.empty')}
        loadingText={t('adminBusinessReviews.loading')}
        onRetry={reload}
      />
      {transfers.length > 0 && (
        <ul className="mt-3 space-y-3">
          {transfers.map((transfer) => (
            <li key={transfer.id} className="rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 p-4">
              <p className="font-medium text-gray-900 dark:text-white">{transfer.business_name}</p>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-fg-gray dark:text-gray-400">
                <span>{t('adminBusinessReviews.transfers.fromTo', { from: transfer.from_email, to: transfer.to_email })}</span>
                {transfer.responded_at && (
                  <span>{t('adminBusinessReviews.transfers.acceptedAt', { date: adminDateTime(transfer.responded_at) })}</span>
                )}
                {transfer.expires_at && (
                  <span>{t('adminBusinessReviews.transfers.expiresAt', { date: adminDateTime(transfer.expires_at) })}</span>
                )}
              </div>
              {transfer.note && (
                <p className="mt-2 text-sm text-gray-700 dark:text-gray-300">
                  <span className="font-medium">{t('adminBusinessReviews.transfers.note')}: </span>
                  {transfer.note}
                </p>
              )}
              <DecisionButtons
                approveLabel={t('adminBusinessReviews.approve')}
                rejectLabel={t('adminBusinessReviews.reject')}
                onApprove={() => setDialog({ transfer, decision: 'approve' })}
                onReject={() => setDialog({ transfer, decision: 'reject' })}
              />
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(dialog)}
        title={t(dialog?.decision === 'reject'
          ? 'adminBusinessReviews.transfers.rejectTitle'
          : 'adminBusinessReviews.transfers.approveTitle')}
        message={dialog && t(dialog.decision === 'reject'
          ? 'adminBusinessReviews.transfers.rejectMessage'
          : 'adminBusinessReviews.transfers.approveMessage', {
          business: dialog.transfer.business_name,
          from: dialog.transfer.from_email,
          to: dialog.transfer.to_email,
        })}
        confirmLabel={t(dialog?.decision === 'reject'
          ? 'adminBusinessReviews.reject'
          : 'adminBusinessReviews.approve')}
        danger={dialog?.decision === 'reject'}
        requireReason={dialog?.decision === 'reject'}
        reasonLabel={t('adminBusinessReviews.reasonLabel')}
        reasonPlaceholder={t('adminBusinessReviews.transfers.reasonPlaceholder')}
        onConfirm={decide}
        onClose={() => setDialog(null)}
      />
    </SectionShell>
  );
}

export default function BusinessReviews() {
  const { t } = useTranslation();
  return (
    <div className="p-4 sm:p-8">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
        {t('adminBusinessReviews.title')}
      </h1>
      <p className="mt-1 mb-6 text-sm text-fg-gray dark:text-gray-400">
        {t('adminBusinessReviews.subtitle')}
      </p>
      <ListingClaimsSection />
      <OwnershipTransfersSection />
    </div>
  );
}
