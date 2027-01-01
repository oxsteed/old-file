import { fromMinor, normalizeCurrency } from '../../../shared/money';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import ConfirmDialog from '../../lib/ConfirmDialog';
import { requestStepUpCode } from '../../../components/stepup/stepUpPrompt';

function formatPreviewAmount(preview, unknown) {
  if (preview?.amountCents == null) return unknown;
  const currency = normalizeCurrency(preview.currency);
  const amount = currency && fromMinor(Number(preview.amountCents), currency);
  if (amount == null) return unknown;
  return preview.interval ? `${amount} ${currency} / ${preview.interval}` : `${amount} ${currency}`;
}

function SubscriptionPreview({ preview, t }) {
  if (!preview) return null;
  return (
    <dl className="mt-4 space-y-1 rounded-xl border border-line-slate-700 bg-surf-slate-900 p-4 text-sm text-fg-gray">
      <div>
        <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.resultId')} </dt>
        <dd className="inline font-mono">{String(preview.id)}</dd>
      </div>
      <div>
        <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.resultUser')} </dt>
        <dd className="inline">{preview.userDisplayName || t('adminSubscriptions.previewUnknown')}{preview.userEmail ? ` (${preview.userEmail})` : ''}</dd>
      </div>
      <div>
        <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.previewPlan')} </dt>
        <dd className="inline">{preview.planName || t('adminSubscriptions.previewUnknown')}</dd>
      </div>
      <div>
        <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.resultStatus')} </dt>
        <dd className="inline">{String(preview.status || '')}</dd>
      </div>
      <div>
        <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.previewAmount')} </dt>
        <dd className="inline">{formatPreviewAmount(preview, t('adminSubscriptions.previewUnknown'))}</dd>
      </div>
      {preview.stripeCustomerId && (
        <div>
          <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.previewStripeCustomer')} </dt>
          <dd className="inline font-mono">{String(preview.stripeCustomerId)}</dd>
        </div>
      )}
    </dl>
  );
}

export default function SubscriptionsAdminPage() {
  const { t } = useTranslation();
  const [subscriptionId, setSubscriptionId] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [result, setResult] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');

  // Domain 7 #6: never confirm blind. The subscription is looked up and
  // previewed (user, plan, status, amount) before the confirm can proceed,
  // and the confirm stays disabled until a preview for the exact id entered
  // has loaded. A transposed id that matches a different subscription shows
  // that subscription's owner, so the admin can catch it.
  const lookupSubscription = async (id) => {
    const normalizedId = String(id || '').trim();
    if (!normalizedId) {
      setPreview(null);
      setPreviewError('');
      return null;
    }
    setPreview(null);
    setPreviewError('');
    setPreviewLoading(true);
    try {
      const { data: body } = await adminApi.get(`/admin/super/subscriptions/${encodeURIComponent(normalizedId)}`);
      const found = body?.subscription || null;
      if (!found || String(found.id) !== normalizedId) {
        setPreview(null);
        setPreviewError(t('adminSubscriptions.previewFailed'));
        return null;
      }
      setPreview(found);
      return found;
    } catch (err) {
      setPreview(null);
      const serverMessage = err?.response?.data?.error?.message
        || err?.response?.data?.message
        || err?.response?.data?.error;
      setPreviewError(typeof serverMessage === 'string' && serverMessage
        ? serverMessage
        : t('adminSubscriptions.previewFailed'));
      return null;
    } finally {
      setPreviewLoading(false);
    }
  };

  const openConfirm = async (event) => {
    event.preventDefault();
    setError('');
    setNotice('');
    if (!subscriptionId.trim()) {
      setError(t('adminSubscriptions.idRequired'));
      return;
    }
    const found = preview && String(preview.id) === subscriptionId.trim()
      ? preview
      : await lookupSubscription(subscriptionId.trim());
    if (!found) return;
    setConfirmOpen(true);
  };

  const cancelSubscription = async (reason) => {
    const id = subscriptionId.trim();
    // Defense in depth (clawback pattern): no step-up is issued without a
    // loaded preview for this exact id, even if the dialog state is bypassed.
    if (!preview || String(preview.id) !== id) {
      throw new Error(t('adminSubscriptions.previewRequired'));
    }
    setBusy(true);
    setError('');
    setNotice('');
    setResult(null);
    try {
      // POST /api/admin/super/subscriptions/:id/cancel. The server requires
      // a non-empty reason, a fresh step-up challenge, ends credit
      // subscriptions immediately, and cancels Stripe subscriptions at
      // Stripe first. No admin list endpoint exists, so the id is entered
      // by hand.
      const challengeResponse = await adminApi.post('/admin/super/subscriptions/stepup-challenges', { subscriptionId: id });
      const challengeId = challengeResponse?.data?.challenge?.id;
      if (!challengeId) throw new Error(t('adminSubscriptions.stepupFailed'));
      const code = await requestStepUpCode({ body: t('adminSubscriptions.stepupPrompt') });
      if (!code?.trim()) throw new Error(t('adminSubscriptions.stepupRequired'));
      const { data: body } = await adminApi.post(
        `/admin/super/subscriptions/${encodeURIComponent(id)}/cancel`,
        { reason, stepupChallengeId: challengeId, stepupCode: code.trim() },
      );
      setResult(body?.subscription || null);
      setNotice(body?.alreadyCancelled
        ? t('adminSubscriptions.alreadyCancelledNotice')
        : t('adminSubscriptions.cancelledNotice'));
    } catch (err) {
      const serverMessage = err?.response?.data?.error?.message
        || err?.response?.data?.message
        || err?.response?.data?.error;
      // A thrown Error without a server response (e.g. the preview guard
      // above) already carries the message to show; axios failures fall back
      // to the generic text instead of the axios status line.
      const message = typeof serverMessage === 'string' && serverMessage
        ? serverMessage
        : (!err?.response && typeof err?.message === 'string' && err.message
          ? err.message
          : t('adminSubscriptions.failed'));
      setError(message);
      // Throw an Error carrying only the string message so the confirm
      // dialog can render it; the raw axios error may carry an object.
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  };

  const previewMatchesId = preview && String(preview.id) === subscriptionId.trim();

  return (
    <div className="p-6">
      <h1 className="text-fg-white text-xl font-bold mb-1">
        {t('adminSubscriptions.title')}
      </h1>
      <p className="text-fg-gray-muted text-sm mb-4">
        {t('adminSubscriptions.subtitle')}
      </p>
      <p className="text-fg-amber text-sm mb-4">
        {t('adminSubscriptions.noListNote')}
      </p>

      {error && (
        <div role="alert" className="mb-4 rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded border border-line-emerald-500/65 bg-emerald-500/10 px-4 py-3 text-sm text-fg-emerald">
          {notice}
        </div>
      )}

      <form onSubmit={openConfirm} className="max-w-xl space-y-4">
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-fg-gray-muted">
            {t('adminSubscriptions.idLabel')}
          </span>
          <input
            type="text"
            value={subscriptionId}
            onChange={(event) => { setSubscriptionId(event.target.value); setPreview(null); setPreviewError(''); }}
            onBlur={() => { if (subscriptionId.trim() && !previewMatchesId) lookupSubscription(subscriptionId.trim()); }}
            placeholder={t('adminSubscriptions.idPlaceholder')}
            className="w-full rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-3 text-sm text-fg-white outline-none focus:border-line-orange-400"
          />
        </label>
        {previewLoading && (
          <p role="status" className="text-sm text-fg-gray-muted">{t('adminSubscriptions.previewLoading')}</p>
        )}
        {previewError && (
          <p role="alert" className="text-sm text-fg-red">{previewError}</p>
        )}
        {preview && (
          <div>
            <h2 className="text-fg-white font-semibold">
              {t('adminSubscriptions.previewTitle')}
            </h2>
            <SubscriptionPreview preview={preview} t={t} />
          </div>
        )}
        <button
          type="submit"
          disabled={busy || previewLoading}
          className="rounded-lg bg-solid-red px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-red-hover disabled:opacity-85"
        >
          {t('adminSubscriptions.reviewButton')}
        </button>
      </form>

      {result && (
        <div className="mt-6 max-w-xl rounded-xl border border-line-slate-700 bg-surf-slate-900 p-4">
          <h2 className="text-fg-white font-semibold mb-2">
            {t('adminSubscriptions.resultTitle')}
          </h2>
          <dl className="space-y-1 text-sm text-fg-gray">
            <div>
              <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.resultId')} </dt>
              <dd className="inline font-mono">{String(result.id)}</dd>
            </div>
            <div>
              <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.resultUser')} </dt>
              <dd className="inline font-mono">{String(result.user_id || '')}</dd>
            </div>
            <div>
              <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.resultStatus')} </dt>
              <dd className="inline">{String(result.status || '')}</dd>
            </div>
            {result.payment_method && (
              <div>
                <dt className="inline text-fg-gray-muted">{t('adminSubscriptions.resultPaymentMethod')} </dt>
                <dd className="inline">{String(result.payment_method)}</dd>
              </div>
            )}
          </dl>
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        title={t('adminSubscriptions.confirmTitle')}
        message={(
          <>
            <p>{t('adminSubscriptions.confirmMessage', { id: subscriptionId.trim() })}</p>
            <SubscriptionPreview preview={previewMatchesId ? preview : null} t={t} />
          </>
        )}
        confirmLabel={t('adminSubscriptions.confirmLabel')}
        cancelLabel={t('adminSubscriptions.cancelLabel')}
        danger
        requireReason
        reasonLabel={t('adminSubscriptions.reasonLabel')}
        reasonPlaceholder={t('adminSubscriptions.reasonPlaceholder')}
        confirmDisabled={!previewMatchesId || previewLoading}
        onConfirm={cancelSubscription}
        onClose={() => { if (!busy) setConfirmOpen(false); }}
      />
    </div>
  );
}
