import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../lib/adminApi';
import {sellerEvidenceText} from '../retail/sellerEvidenceText';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import ConfirmDialog from '../../lib/ConfirmDialog';
import { requestStepUpCode } from '../../../components/stepup/stepUpPrompt';
import { reportMinor, reportCount, recordScope, statusTone } from '../../lib/creditPaymentAdminView';
import { adminLocale } from '../../lib/formatters';
import '../../../styles/CreditAdminExperience.css';
import '../../../styles/CreditAdminPaymentPages.css';

const TABS = ['all', 'pending', 'processing', 'completed', 'failed', 'reversed'];
const PAGE_SIZE = 20;

function formatDate(value) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleDateString(undefined, { timeZone: 'UTC' });
  } catch {
    return String(value);
  }
}

export default function AffiliatePayouts() {
  const { t, i18n } = useTranslation();
  const formatMoney = value => reportMinor(value, 'USD', adminLocale(i18n.language));
  const lock = useRef(false);
  const [tab, setTab] = useState('pending');
  const [offset, setOffset] = useState(0);
  const [confirm, setConfirm] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState('');
  const [actionError, setActionError] = useState('');

  const { data, loading: fetching, error: loadError, reload } = useAbortableFetch(async (signal) => {
    const { data: body } = await adminApi.get('/affiliate/payouts', {
      signal,
      params: { ...(tab !== 'all' ? { status: tab } : {}), limit: PAGE_SIZE, offset },
    });
    if (!Array.isArray(body?.payouts)) throw new Error(t('affiliatePayouts.loadFailed'));
    return {
      scope: `${tab}:${offset}`,
      payouts: body.payouts,
      total: reportCount(body?.pagination?.total),
    };
  }, [tab, offset]);

  const current = data?.scope === `${tab}:${offset}`;
  const loading = fetching || (!current && !loadError);
  const payouts = current && !loading && !loadError ? data.payouts : [];
  const total = current && !loading && !loadError ? data.total : null;
  const fields = ['id', 'status', 'payable_cents', 'affiliate_program_id', 'period_start', 'period_end'];
  const confirmed = confirm && payouts.find(p => p.status === 'pending' && recordScope(p, fields) === recordScope(confirm, fields));
  const switchTab = useCallback((next) => {
    if (lock.current) return;
    setTab(next);
    setOffset(0);
    setConfirm(null);
    setNotice('');
    setActionError('');
  }, []);

  const process = async (payout) => {
    if (lock.current || !confirmed || payout !== confirmed || !payout.id || !/^\d+$/.test(String(payout.payable_cents)) || BigInt(payout.payable_cents) <= 0n) return;
    lock.current = true;
    setBusyId(payout.id);
    setNotice('');
    setActionError('');
    try {
      // Auth audit item 6: the server binds the challenge to this payout's
      // payable amount, so the issue call must name the payout. Domain 6
      // finding 6 (2026-11-13): affiliate_payout_process is a TOTP
      // action, so the challenge is proven with the current code from
      // the admin's authenticator app, not an emailed code.
      const challengeResponse = await adminApi.post(`/affiliate/${payout.id}/stepup-challenges`, {});
      const challengeId = challengeResponse.data?.challenge?.id;
      if (!challengeId) throw new Error(t('affiliatePayouts.stepupFailed'));
      const code = await requestStepUpCode({ body: t('affiliatePayouts.stepupPrompt') });
      if (!code?.trim()) throw new Error(t('affiliatePayouts.stepupRequired'));
      const { data: body } = await adminApi.post(`/affiliate/${payout.id}/process`, {
        stepupChallengeId: challengeId,
        stepupCode: code.trim(),
      });
      setConfirm(null);
      // ADM-016: above-threshold payouts queue for a second admin (202)
      // instead of executing immediately.
      if (body?.code === 'money_movement_pending_approval') {
        setNotice(t('affiliatePayouts.queuedNotice'));
      } else if (body?.success === true && String(body?.data?.id) === String(payout.id) && body.data.status === 'completed') {
        setNotice(t('affiliatePayouts.processedNotice'));
      } else if (body?.success === true && String(body?.data?.id) === String(payout.id)) {
        setNotice(t('affiliatePayouts.submittedNotice'));
      } else {
        setActionError(t('affiliatePayouts.loadFailed'));
      }
      reload();
    } catch (err) {
      setActionError(err?.response?.data?.error?.message || err?.message || t('affiliatePayouts.loadFailed'));
    } finally {
      lock.current = false;
      setBusyId(null);
    }
  };

  return (
    <div className="credit-admin-experience ca-payment-workspace">
      <h1 className="ca-heading">
        {t('affiliatePayouts.title')}
      </h1>
      <p className="ca-muted">
        {t('affiliatePayouts.subtitle')}
      </p>

      <div className="ca-tab-bar">
        {TABS.map((key) => (
          <button
            key={key}
            onClick={() => switchTab(key)} aria-pressed={tab === key} disabled={busyId !== null}
            className="ca-secondary"
          >
            {t(`affiliatePayouts.tab.${key}`)}
          </button>
        ))}
      </div>

      {loading && <p className="ca-loading" role="status">{t('common.loading')}</p>}
      {loadError && !loading && (
        <AdminErrorState message={loadError?.message || t('affiliatePayouts.loadFailed')} onRetry={reload} />
      )}
      {actionError && (
        <div className="mb-4 rounded border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red">
          {actionError}
        </div>
      )}
      {notice && (
        <div className="mb-4 rounded border border-line-amber-500/65 bg-amber-500/10 px-4 py-3 text-sm text-fg-amber">
          {notice}
        </div>
      )}
      {!loading && !loadError && payouts.length === 0 && (
        <p className="ca-card ca-empty ca-muted">{t('affiliatePayouts.empty')}</p>
      )}

      {!loading && !loadError && payouts.length > 0 && (
        <div className="space-y-2">
          {payouts.map((p) => {
            const affiliateName = `${p.affiliate_first_name || ''} ${p.affiliate_last_name || ''}`.trim()
              || `#${p.affiliate_program_id}`;
            return (
              <div key={p.id} className="ca-card ca-record-head">
                <div>
                  <p className="ca-record-title">{affiliateName}</p>
                  <p className="text-fg-gray-muted text-sm">
                    <span className="ca-amount">{formatMoney(p.payable_cents)}</span>
                    {' · '}
                    <span className="ca-badge" data-tone={statusTone(p.status)}>{t(`affiliatePayouts.status.${p.status}`)}</span>
                    {' · '}
                    {formatDate(p.period_start)}
                    {' – '}
                    {formatDate(p.period_end)}
                    {p.created_at ? ` · ${new Date(p.created_at).toLocaleString()}` : ''}
                    {p.reconciliation_required===true&&<span className="text-fg-red-muted" role="status"> · {sellerEvidenceText(i18n?.language)[6]}</span>}
                    {p.failed_reason && <span className="text-fg-red-muted"> · {p.failed_reason}</span>}
                  </p>
                </div>
                {p.status === 'pending' && (
                  <button
                    onClick={() => setConfirm(p)}
                    disabled={p.reconciliation_required===true || busyId !== null || !/^\d+$/.test(String(p.payable_cents)) || BigInt(p.payable_cents) <= 0n}
                    className="ca-primary"
                  >
                    {busyId === p.id ? t('affiliatePayouts.processing') : t('affiliatePayouts.process')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!loading && !loadError && total > 0 && (
        <div className="flex items-center gap-3 mt-4">
          <button
            onClick={() => { setConfirm(null); setOffset(Math.max(0, offset - PAGE_SIZE)); }}
            disabled={offset === 0 || busyId !== null}
            className="ca-secondary"
          >
            {t('affiliatePayouts.prev')}
          </button>
          <span className="text-fg-gray-muted text-sm">{t('affiliatePayouts.total', { total })}</span>
          <button
            onClick={() => { setConfirm(null); setOffset(offset + PAGE_SIZE); }}
            disabled={offset + payouts.length >= total || busyId !== null}
            className="ca-secondary"
          >
            {t('affiliatePayouts.next')}
          </button>
        </div>
      )}

      <ConfirmDialog
        open={!!confirmed}
        title={t('affiliatePayouts.confirmTitle')}
        message={confirmed ? <div><p>{t('affiliatePayouts.confirmBody', { amount: formatMoney(confirmed.payable_cents) })}</p><p>{`${confirmed.affiliate_first_name || ''} ${confirmed.affiliate_last_name || ''}`.trim() || `#${confirmed.affiliate_program_id}`} · #{confirmed.id}</p></div> : ''}
        confirmLabel={t('affiliatePayouts.process')}
        onConfirm={() => process(confirmed)}
        onClose={() => { if (!lock.current) setConfirm(null); }}
      />
    </div>
  );
}
