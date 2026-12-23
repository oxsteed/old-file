import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { adminListServiceAccountCredentials, adminRevokeServiceAccountCredential } from '../../api/serviceAccountCredentials';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import ConfirmDialog from '../lib/ConfirmDialog';
import { serverErrorMessage } from '../lib/RsdPager';
import { adminDateTime } from '../lib/formatters';

// Service-account credential inventory (Group 19 slice 4, 961/G19-A8):
// every issued credential in one list with revoke. Rows come from the
// issuance reports (provisioning) and from API-key (re)generation; a
// row with no expiry was reported with none and shows Unknown, never
// an invented date. A revoked row stays listed so the revocation
// itself stays visible. Revoke needs a reason and is audit-logged
// server-side; for a business API key it also clears the live key, so
// the key stops working at once.
const CREDENTIAL_TYPES = ['service_account', 'device', 'partner', 'staff_account', 'business_api_key'];

export default function ServiceAccountCredentials() {
  const { t } = useTranslation();
  const [status, setStatus] = useState('');
  const [credentialType, setCredentialType] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(null);

  const { data, loading, error: loadError, reload } = useAbortableFetch(async () => {
    const body = await adminListServiceAccountCredentials({
      ...(status ? { status } : {}),
      ...(credentialType ? { credential_type: credentialType } : {}),
    });
    return { credentials: body?.credentials || [] };
  }, [status, credentialType]);

  const credentials = data?.credentials || [];

  const revoke = async (credential, reason) => {
    setBusyId(credential.id);
    setActionError('');
    setNotice('');
    try {
      await adminRevokeServiceAccountCredential(credential.id, reason);
      setNotice(t('adminServiceAccountCredentials.revokeDone'));
      reload();
    } catch (err) {
      setActionError(serverErrorMessage(err, t('adminServiceAccountCredentials.actionFailed')));
    } finally {
      setBusyId(null);
    }
  };

  const formatExpiry = (credential) => {
    if (credential.expiresAt) return adminDateTime(credential.expiresAt);
    return t('adminServiceAccountCredentials.expiryUnknown');
  };

  return (
    <div className="p-6">
      <h1 className="mb-1 text-xl font-bold text-fg-white">{t('adminServiceAccountCredentials.title')}</h1>
      <p className="mb-4 text-sm text-fg-gray-muted">{t('adminServiceAccountCredentials.subtitle')}</p>
      {notice && <p className="mb-4 text-sm text-fg-emerald" role="status">{notice}</p>}
      {actionError && <p className="mb-4 text-sm text-fg-red" role="alert">{actionError}</p>}

      <div className="mb-4 flex flex-wrap gap-2">
        <select value={status} onChange={(event) => setStatus(event.target.value)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" aria-label={t('adminServiceAccountCredentials.statusFilter')}>
          <option value="">{t('adminServiceAccountCredentials.allStatuses')}</option>
          <option value="active">{t('adminServiceAccountCredentials.statusActive')}</option>
          <option value="revoked">{t('adminServiceAccountCredentials.statusRevoked')}</option>
        </select>
        <select value={credentialType} onChange={(event) => setCredentialType(event.target.value)} className="rounded-lg bg-surf-slate-800 px-3 py-2 text-sm text-fg-white" aria-label={t('adminServiceAccountCredentials.typeFilter')}>
          <option value="">{t('adminServiceAccountCredentials.allTypes')}</option>
          {CREDENTIAL_TYPES.map((value) => (
            <option key={value} value={value}>{t(`adminServiceAccountCredentials.types.${value}`)}</option>
          ))}
        </select>
      </div>

      {loading ? (
        <p className="text-sm text-fg-gray-muted">{t('adminServiceAccountCredentials.loading')}</p>
      ) : loadError ? (
        <AdminErrorState error={loadError} onRetry={reload} />
      ) : credentials.length === 0 ? (
        <p className="text-sm text-fg-gray-muted">{t('adminServiceAccountCredentials.empty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line-slate-700">
          <table className="w-full text-left text-sm text-fg-gray-strong">
            <thead className="bg-surf-slate-800 text-xs uppercase tracking-wide text-fg-gray-muted">
              <tr>
                <th className="px-3 py-2">{t('adminServiceAccountCredentials.fingerprint')}</th>
                <th className="px-3 py-2">{t('adminServiceAccountCredentials.type')}</th>
                <th className="px-3 py-2">{t('adminServiceAccountCredentials.scope')}</th>
                <th className="px-3 py-2">{t('adminServiceAccountCredentials.owner')}</th>
                <th className="px-3 py-2">{t('adminServiceAccountCredentials.status')}</th>
                <th className="px-3 py-2">{t('adminServiceAccountCredentials.expires')}</th>
                <th className="px-3 py-2">{t('adminServiceAccountCredentials.lastUsed')}</th>
                <th className="px-3 py-2">{t('adminServiceAccountCredentials.issued')}</th>
                <th className="px-3 py-2">{t('adminServiceAccountCredentials.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {credentials.map((credential) => (
                <tr key={credential.id} className="border-t border-line-slate-700">
                  <td className="px-3 py-2 font-mono text-xs">{credential.fingerprintPrefix || '—'}{credential.keyLast4 ? ` ••••${credential.keyLast4}` : ''}</td>
                  <td className="px-3 py-2">{t(`adminServiceAccountCredentials.types.${credential.credentialType}`)}</td>
                  <td className="px-3 py-2">{credential.scope}</td>
                  <td className="px-3 py-2">{credential.applicantName || credential.applicantEmail || credential.ownerUserId}{credential.businessId != null ? ` (${t('adminServiceAccountCredentials.business', { id: credential.businessId })})` : ''}</td>
                  <td className="px-3 py-2">{credential.status === 'revoked' ? t('adminServiceAccountCredentials.statusRevoked') : t('adminServiceAccountCredentials.statusActive')}</td>
                  <td className="px-3 py-2">{formatExpiry(credential)}</td>
                  <td className="px-3 py-2">{credential.lastUsedAt ? adminDateTime(credential.lastUsedAt) : t('adminServiceAccountCredentials.neverUsed')}</td>
                  <td className="px-3 py-2">{credential.issuedAt ? adminDateTime(credential.issuedAt) : '—'}</td>
                  <td className="px-3 py-2">
                    {credential.status === 'active' && (
                      <button
                        type="button"
                        disabled={busyId === credential.id}
                        onClick={() => setConfirm(credential)}
                        className="rounded-lg bg-surf-red-900 px-3 py-1 text-xs font-semibold text-fg-red-strong disabled:opacity-85"
                      >
                        {t('adminServiceAccountCredentials.revoke')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={!!confirm}
        title={t('adminServiceAccountCredentials.confirmRevokeTitle')}
        message={t('adminServiceAccountCredentials.confirmRevokeMessage', { fingerprint: confirm?.fingerprintPrefix || '' })}
        confirmLabel={t('adminServiceAccountCredentials.revoke')}
        danger
        requireReason
        reasonLabel={t('adminServiceAccountCredentials.revokeReason')}
        reasonPlaceholder={t('adminServiceAccountCredentials.revokeReasonPlaceholder')}
        onConfirm={(reason) => confirm && revoke(confirm, reason)}
        onClose={() => setConfirm(null)}
      />
    </div>
  );
}
