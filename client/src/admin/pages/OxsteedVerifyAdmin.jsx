import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import '../../pages/OxsteedVerifyPage.css';
import useDestructiveConfirm from '../hooks/useDestructiveConfirm';

// OxSteed Verify admin (approved spec 2026-12-15). Review queue
// carries verdicts and scores only; there is no gallery to browse
// and no candidate list to show staff, by schema design.
export default function OxsteedVerifyAdmin() {
  const { t } = useTranslation();
  const [overview, setOverview] = useState(null);
  const [queue, setQueue] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [tenantSandbox, setTenantSandbox] = useState(false);
  const [keyScopes, setKeyScopes] = useState(['tier_attestation', 'dedup_check', 'dedup_enroll']);
  const [issuedKey, setIssuedKey] = useState('');
  const [recovery, setRecovery] = useState([]);
  const [note, setNote] = useState('');
  const [stationId, setStationId] = useState('');
  const [identityStatus, setIdentityStatus] = useState({});
  const [webhookUrls, setWebhookUrls] = useState({});
  const [webhookSecret, setWebhookSecret] = useState('');
  const { confirmDestructive, dialog } = useDestructiveConfirm();

  const load = useCallback(async () => {
    try {
      const [o, q, rec] = await Promise.all([
        api.get('/verify/admin/overview').then((r) => r.data),
        api.get('/verify/admin/review-queue').then((r) => r.data.items || []),
        api.get('/verify/admin/recovery').then((r) => r.data.items || []),
      ]);
      setOverview(o); setQueue(q); setRecovery(rec);
    } catch { setError(t('oxsteedVerify.error')); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const run = async (fn) => {
    setError(''); setNotice('');
    try { await fn(); setNotice(t('oxsteedVerify.success')); await load(); }
    catch (e) { setError(e?.response?.data?.error || t('oxsteedVerify.error')); }
  };
  const setSwitch = (key, value) => run(
    () => api.put('/verify/admin/config', { key, value }));

  const cfg = overview?.config || {};
  return (
    <main className="oxsteed-verify-admin">
      <h1>{t('oxsteedVerify.adminTitle')}</h1>
      {dialog}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!overview && <p>{t('oxsteedVerify.loading')}</p>}
      {overview && (
        <>
          <section className="verify-card">
            <p>{t('oxsteedVerify.adminPendingReview')}: {overview.pendingReview}
              {' · '}{t('oxsteedVerify.adminRecovery')}: {overview.pendingRecovery || 0}</p>
            <div className="verify-form">
              <label>{t('oxsteedVerify.decisionNote')}
                <input value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              <label>{t('oxsteedVerify.stationId')}
                <input value={stationId} onChange={(e) => setStationId(e.target.value)} />
              </label>
            </div>
            <ul className="verify-list">
              {(overview.tiers || []).map((row) => (
                <li key={`${row.tier}-${row.status}`}>
                  <span>{t(`oxsteedVerify.tier${row.tier}`)} · {row.status}</span>
                  <strong>{row.n}</strong>
                </li>
              ))}
            </ul>
            <h2>{t('oxsteedVerify.adminCapabilities')}</h2>
            <ul className="verify-list">
              {Object.entries(overview.capabilities || {}).map(([k, v]) => (
                <li key={k}><span>{k}</span><strong>{String(Boolean(v))}</strong></li>
              ))}
            </ul>
            <div className="verify-form">
              {[['enrollment_enabled', 'adminKillEnrollment'],
                ['dedup_enabled', 'adminKillDedup'],
                ['external_api_enabled', 'adminKillExternal'],
                ['credential_issuance_enabled', 'adminKillCredential'],
                ['wallet_pass_enabled', 'adminKillWallet'],
                ['provider_sessions_enabled', 'adminKillProviderSessions'],
                ['tenant_webhooks_enabled', 'adminKillWebhooks']]
                .map(([key, label]) => (
                  <label key={key}>
                    <input type="checkbox" checked={Boolean(cfg[key])}
                      onChange={(e) => setSwitch(key, e.target.checked)} />
                    {' '}{t(`oxsteedVerify.${label}`)}
                  </label>
                ))}
            </div>
          </section>

          <section className="verify-card">
            <h2>{t('oxsteedVerify.adminReview')}</h2>
            {queue.length === 0 && <p>{t('oxsteedVerify.adminNoReview')}</p>}
            <ul className="verify-list">
              {queue.map((item) => (
                <li key={item.id}>
                  <span>{item.kind} · {item.verdict}
                    {item.score !== null && item.score !== undefined ? ` · ${item.score}` : ''}
                    {item.oxsteed_id ? ` · ${item.oxsteed_id}` : ''}
                    {item.tenant_name ? ` · ${item.tenant_name}` : ''}
                    {item.evidence?.kind ? ` · ${item.evidence.kind}` : ''}
                    {item.evidence?.evidenceRef
                      ? ` · ${t('oxsteedVerify.evidenceRef')}: ${item.evidence.evidenceRef}` : ''}
                    {item.evidence?.stationId
                      ? ` · ${t('oxsteedVerify.stationId')}: ${item.evidence.stationId}` : ''}
                    {item.evidence?.bondAttested ? ` · ${t('oxsteedVerify.bondAttested')}` : ''}
                    {item.evidence?.trainingAttested ? ` · ${t('oxsteedVerify.trainingAttested')}` : ''}
                    {item.evidence?.modelId ? ` · ${item.evidence.modelId}` : ''}
                    {item.evidence?.scanned !== null && item.evidence?.scanned !== undefined
                      ? ` · ${t('oxsteedVerify.adminScanned', { count: item.evidence.scanned })}` : ''}
                    {item.evidence?.incomparable
                      ? ` · ${t('oxsteedVerify.adminIncomparable', { count: item.evidence.incomparable })}` : ''}
                    {item.evidence?.replacing ? ` · ${t('oxsteedVerify.adminReplacing')}` : ''}</span>
                  <span className="verify-actions">
                    <button type="button" onClick={() => run(() => api.post(
                      `/verify/admin/review-queue/${item.id}/decide`, { approve: true, note }))}>
                      {t('oxsteedVerify.adminApprove')}
                    </button>
                    <button type="button" onClick={() => run(() => api.post(
                      `/verify/admin/review-queue/${item.id}/decide`, { approve: false, note }))}>
                      {t('oxsteedVerify.adminReject')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="verify-card">
            <h2>{t('oxsteedVerify.adminRecovery')}</h2>
            {recovery.length === 0 && <p>{t('oxsteedVerify.adminNoRecovery')}</p>}
            <ul className="verify-list">
              {recovery.map((item) => (
                <li key={item.id}>
                  <span>{item.method}
                    {item.oxsteed_id ? ` · ${item.oxsteed_id}` : ''}
                    {item.requester_email ? ` · ${item.requester_email}` : ''}
                    {item.evidence?.faceMatch ? ' · face' : ''}
                    {item.evidence?.pinVerified ? ' · PIN' : ''}</span>
                  <span className="verify-actions">
                    <button type="button" onClick={() => run(() => api.post(
                      `/verify/admin/recovery/${item.id}/decide`,
                      { approve: true, note, stationId: stationId || null }))}>
                      {t('oxsteedVerify.adminApprove')}
                    </button>
                    <button type="button" onClick={() => run(() => api.post(
                      `/verify/admin/recovery/${item.id}/decide`,
                      { approve: false, note }))}>
                      {t('oxsteedVerify.adminReject')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <section className="verify-card">
            <h2>{t('oxsteedVerify.adminEvents')}</h2>
            <ul className="verify-list">
              {(overview.events30d || []).map((row) => (
                <li key={`${row.product}-${row.verdict}`}>
                  <span>{row.product} · {row.verdict}</span>
                  <strong>{row.n}</strong>
                </li>
              ))}
            </ul>
          </section>

          <section className="verify-card">
            <h2>{t('oxsteedVerify.adminProviderSessions')}</h2>
            <ul className="verify-list">
              {(overview.providerSessions30d || []).map((row) => (
                <li key={`${row.product}-${row.status}`}>
                  <span>{row.product} · {row.status}</span><strong>{row.n}</strong>
                </li>
              ))}
            </ul>
            <h2>{t('oxsteedVerify.adminPrintJobs')}</h2>
            <ul className="verify-list">
              {(overview.printJobs30d || []).map((row) => (
                <li key={`${row.status}-${row.payment_status}`}>
                  <span>{row.status} · {row.payment_status}</span><strong>{row.n}</strong>
                </li>
              ))}
            </ul>
            <h2>{t('oxsteedVerify.adminWebhookDeliveries')}</h2>
            <ul className="verify-list">
              {(overview.webhookDeliveries30d || []).map((row) => (
                <li key={row.status}>
                  <span>{row.status}</span><strong>{row.n}</strong>
                </li>
              ))}
            </ul>
            <div className="verify-actions">
              <button type="button" onClick={() => run(
                () => api.post('/verify/admin/webhook-deliveries/retry-due', {}))}>
                {t('oxsteedVerify.adminRetryDeliveries')}
              </button>
            </div>
            {webhookSecret && (
              <p>{t('oxsteedVerify.adminWebhookSecretOnce')}{' '}
                <span className="verify-token">{webhookSecret}</span></p>
            )}
          </section>

          <section className="verify-card">
            <h2>{t('oxsteedVerify.adminProducts')}</h2>
            <ul className="verify-list">
              {(overview.products?.products || []).map((product) => (
                <li key={product.product}>
                  <span>{product.product} · {product.endpoint}</span>
                  <strong>{product.productionAvailable
                    ? t('oxsteedVerify.adminProductProduction')
                    : t('oxsteedVerify.adminProductSandboxOnly')}
                    {' · '}{product.pricingMinor?.USD ?? 0} USD
                    {' · '}{product.pricingMinor?.HTG ?? 0} HTG</strong>
                </li>
              ))}
            </ul>
          </section>

          <section className="verify-card">
            <h2>{t('oxsteedVerify.adminTenants')}</h2>
            <form className="verify-form" onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await api.post('/verify/admin/tenants', { name: tenantName, sandbox: tenantSandbox });
                setTenantName(''); setTenantSandbox(false);
              });
            }}
            >
              <label>{t('oxsteedVerify.adminTenantName')}
                <input value={tenantName} onChange={(e) => setTenantName(e.target.value)} required />
              </label>
              <label>
                <input type="checkbox" checked={tenantSandbox}
                  onChange={(e) => setTenantSandbox(e.target.checked)} />
                {' '}{t('oxsteedVerify.adminSandboxTenant')}
              </label>
              <button type="submit">{t('oxsteedVerify.adminCreateTenant')}</button>
            </form>
            <div className="verify-form">
              <span>{t('oxsteedVerify.adminKeyScopes')}</span>
              {['document_check', 'liveness_face_match', 'dedup_check', 'dedup_enroll', 'tier_attestation', 'assisted_enrollment'].map((scope) => (
                <label key={scope}>
                  <input type="checkbox" checked={keyScopes.includes(scope)}
                    onChange={(e) => setKeyScopes((prev) => (e.target.checked
                      ? [...prev, scope] : prev.filter((x) => x !== scope)))} />
                  {' '}{scope}
                </label>
              ))}
            </div>
            {issuedKey && (
              <p>{t('oxsteedVerify.keyShownOnce')} <span className="verify-token">{issuedKey}</span></p>
            )}
            <ul className="verify-list">
              {(overview.tenants || []).map((tenant) => (
                <li key={tenant.id}>
                  <span>{tenant.name} · {tenant.status} · {tenant.active_keys}{tenant.sandbox ? ` · ${t('oxsteedVerify.adminSandbox')}` : ''}</span>
                  <button type="button" onClick={() => run(async () => {
                    const res = await api.post(`/verify/admin/tenants/${tenant.id}/keys`, {
                      scopes: keyScopes,
                    });
                    setIssuedKey(res.data.key);
                  })}>
                    {t('oxsteedVerify.adminIssueKey')}
                  </button>
                  <span className="verify-actions">
                    <label>{t('oxsteedVerify.adminWebhookUrl')}
                      <input value={webhookUrls[tenant.id] ?? tenant.webhook_url ?? ''}
                        onChange={(e) => setWebhookUrls({
                          ...webhookUrls, [tenant.id]: e.target.value,
                        })} />
                    </label>
                    <button type="button" onClick={() => run(async () => {
                      const res = await api.put(
                        `/verify/admin/tenants/${tenant.id}/webhook`, {
                          webhookUrl: webhookUrls[tenant.id]
                            ?? tenant.webhook_url ?? null,
                        });
                      setWebhookSecret(res.data.webhookSecret || '');
                    })}>
                      {t('oxsteedVerify.adminSetWebhook')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
            <h3>{t('oxsteedVerify.adminTenantKeys')}</h3>
            {(overview.tenantKeys || []).length === 0 && (
              <p>{t('oxsteedVerify.adminNoTenantKeys')}</p>)}
            <ul className="verify-list">
              {(overview.tenantKeys || []).map((key) => (
                <li key={key.id}>
                  <span>{key.tenant_name} · {key.key_prefix}
                    {' · '}{(key.scopes || []).join(', ')}
                    {' · '}{key.revoked_at
                      ? t('oxsteedVerify.adminKeyRevoked')
                      : t('oxsteedVerify.adminKeyActive')}
                    {' · '}{key.last_used_at
                      ? t('oxsteedVerify.adminKeyLastUsed', {
                        date: new Date(key.last_used_at).toLocaleDateString(),
                      })
                      : t('oxsteedVerify.adminKeyNeverUsed')}</span>
                  {!key.revoked_at && (
                    <button type="button" onClick={async () => {
                      if (!(await confirmDestructive({
                        title: t('oxsteedVerify.adminRevokeKey'),
                        description: t('oxsteedVerify.adminRevokeKeyConfirm', {
                          tenant: key.tenant_name, prefix: key.key_prefix,
                        }),
                        confirmLabel: t('oxsteedVerify.adminRevokeKey'),
                      }))) return;
                      run(() => api.post(
                        `/verify/admin/tenant-keys/${key.id}/revoke`, {}));
                    }}>
                      {t('oxsteedVerify.adminRevokeKey')}
                    </button>)}
                </li>
              ))}
            </ul>
          </section>

          <section className="verify-card">
            <h2>{t('oxsteedVerify.adminIdentities')}</h2>
            {(overview.identities || []).length === 0 && (
              <p>{t('oxsteedVerify.adminNoIdentities')}</p>)}
            <ul className="verify-list">
              {(overview.identities || []).map((identity) => {
                const next = identityStatus[identity.id] || identity.status;
                return (
                  <li key={identity.id}>
                    <span>{identity.oxsteed_id}
                      {' · '}{t(`oxsteedVerify.tier${identity.tier}`)}
                      {' · '}{t(`oxsteedVerify.adminIdentityStatus_${identity.status}`)}</span>
                    <span className="verify-actions">
                      <label>{t('oxsteedVerify.adminIdentityStatus')}
                        <select value={next}
                          onChange={(e) => setIdentityStatus(
                            (p) => ({ ...p, [identity.id]: e.target.value }))}>
                          {['active', 'suspended', 'revoked'].map((status) => (
                            <option key={status} value={status}>
                              {t(`oxsteedVerify.adminIdentityStatus_${status}`)}
                            </option>))}
                        </select>
                      </label>
                      <button type="button" disabled={next === identity.status}
                        onClick={async () => {
                          if (!(await confirmDestructive({
                            title: t('oxsteedVerify.adminSetIdentityStatus'),
                            description: t('oxsteedVerify.adminIdentityStatusConfirm', {
                              id: identity.oxsteed_id,
                              status: t(`oxsteedVerify.adminIdentityStatus_${next}`),
                            }),
                            confirmLabel: t('oxsteedVerify.adminSetIdentityStatus'),
                          }))) return;
                          run(() => api.post(
                            `/verify/admin/identities/${identity.id}/status`,
                            { status: next }));
                        }}>
                        {t('oxsteedVerify.adminSetIdentityStatus')}
                      </button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        </>
      )}
    </main>
  );
}
