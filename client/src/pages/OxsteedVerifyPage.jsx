import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import './OxsteedVerifyPage.css';
import QRCodeStyling from 'qr-code-styling';
import PinSettingsSection from '../components/pins/PinSettingsSection';
import { Link } from 'react-router-dom';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';

// OxSteed Verify identity center (approved spec 2026-12-15).
// Tier, credential, consent receipts, revoke and delete, trusted
// person, recovery. Plainly not government identification, stated
// on the page and in every credential claim. Assisted mode speaks
// the summary before confirming, Creole first via the ht locale.
export default function OxsteedVerifyPage() {
  const { t, i18n } = useTranslation();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [assisted, setAssisted] = useState(false);
  // D-2968: no false country default; the person states their own.
  const [form, setForm] = useState({ dateOfBirth: '', displayName: '', countryCode: '' });
  const [issued, setIssued] = useState(null);
  const [verifyToken, setVerifyToken] = useState('');
  const [verifyResult, setVerifyResult] = useState(null);
  const [trustedId, setTrustedId] = useState('');
  const [recovery, setRecovery] = useState({ oxsteedId: '', method: 'station_procedure', pin: '' });
  const [decideCred, setDecideCred] = useState({ currentPassword: '', totpCode: '' });
  const [recoveryRequests, setRecoveryRequests] = useState([]);
  const [secondaryError, setSecondaryError] = useState(false);
  const [stationQueue, setStationQueue] = useState({ stations: [], requests: [] });
  const [stationLookupId, setStationLookupId] = useState('');
  const [stationSearched, setStationSearched] = useState(false);
  const [stationDecide, setStationDecide] = useState({
    stationId: '', note: '', currentPassword: '', totpCode: '',
  });
  const [printStationId, setPrintStationId] = useState('');
  const [printJobs, setPrintJobs] = useState([]);
  const [printQueue, setPrintQueue] = useState({ stations: [], jobs: [] });
  const [printCred, setPrintCred] = useState({ currentPassword: '', totpCode: '' });
  const [paymentCollected, setPaymentCollected] = useState({});
  const [assistedSettle, setAssistedSettle] = useState({
    sessionId: '', referralCode: '', oxsteedId: '',
  });
  const [tier3, setTier3] = useState({
    kind: 'business', evidenceRef: '', stationId: '',
    bondAttested: false, trainingAttested: false,
  });

  const load = useCallback(async () => {
    try {
      const res = await api.get('/verify/me');
      setData(res.data);
      let secondaryFailed = false;
      const rec = await api.get('/verify/recovery').catch(() => { secondaryFailed = true; return null; });
      setRecoveryRequests(rec?.data?.requests || []);
      const jobs = await api.get('/verify/print-jobs').catch(() => { secondaryFailed = true; return null; });
      setPrintJobs(jobs?.data?.jobs || []);
      const queue = await api.get('/verify/print-jobs/station-queue').catch(() => { secondaryFailed = true; return null; });
      if (queue?.data) setPrintQueue({
        stations: queue.data.stations || [], jobs: queue.data.jobs || [],
      });
      const station = await api.get('/verify/recovery/station-pending').catch(() => { secondaryFailed = true; return null; });
      if (station?.data) {
        setStationQueue({ stations: station.data.stations || [], requests: [] });
        setStationDecide((prev) => ({
          ...prev,
          stationId: prev.stationId || station.data.stations?.[0]?.id || '',
        }));
      }
      setSecondaryError(secondaryFailed);
    } catch { setError(t('oxsteedVerify.error')); }
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const speak = (text) => {
    if (!assisted || !window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = i18n.language === 'ht' ? 'fr-HT' : i18n.language;
    window.speechSynthesis.speak(u);
  };
  const run = async (fn, spoken) => {
    setError(''); setNotice('');
    try {
      const out = await fn();
      setNotice(t('oxsteedVerify.success'));
      if (spoken) speak(spoken);
      await load();
      return out;
    } catch (e) {
      setError(e?.response?.data?.error || t('oxsteedVerify.error'));
      return null;
    }
  };

  const identity = data?.identity;
  // D-2968: enrollment validates age on the client exactly as the server
  // age gate does (adults only, plausible date), and the submit stays
  // disabled until the form can actually complete.
  const dobDate = form.dateOfBirth ? new Date(`${form.dateOfBirth}T00:00:00Z`) : null;
  const dobAge = dobDate && !Number.isNaN(dobDate.getTime()) ? (() => {
    const now = new Date();
    let age = now.getUTCFullYear() - dobDate.getUTCFullYear();
    const monthDelta = now.getUTCMonth() - dobDate.getUTCMonth();
    if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < dobDate.getUTCDate())) age -= 1;
    return age;
  })() : null;
  const dobInvalid = form.dateOfBirth !== '' && (dobAge === null || dobAge < 18 || dobAge > 130);
  const enrollReady = dobAge !== null && dobAge >= 18 && dobAge <= 130
    && /^[A-Za-z]{2}$/.test(form.countryCode);
  const tierLabel = [0, 1, 2, 3].includes(identity?.tier)
    ? t(`oxsteedVerify.tier${identity.tier}`) : t('oxsteedVerify.tierUnknown');
  const capabilities = data?.capabilities || {};
  const faceConsent = (data?.consents || []).some(
    (c) => c.purpose === 'face_dedup' && !c.revoked_at);

  return (
    <PageShell>
    <PageMeta title={t('oxsteedVerify.title')} description={t('oxsteedVerify.subtitle')} />
    <main className={`oxsteed-verify-page${assisted ? ' assisted' : ''}`}>
      <h1>{t('oxsteedVerify.title')}</h1>
      <p>{t('oxsteedVerify.subtitle')}</p>
      <p><strong>{t('oxsteedVerify.notGov')}</strong></p>
      <p><Link to="/verify/products">{t('oxsteedVerify.viewProducts')}</Link></p>
      <label>
        <input type="checkbox" checked={assisted} onChange={(e) => setAssisted(e.target.checked)} />
        {' '}{t('oxsteedVerify.assistedMode')}
      </label>
      {error && (
        <div role="alert" className="verify-actions">
          <p>{error}</p>
          {!data && <button type="button" onClick={load}>{t('common.retry')}</button>}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {data && secondaryError && (
        <div role="alert" className="verify-actions">
          <p>{t('oxsteedVerify.secondaryLoadError')}</p>
          <button type="button" onClick={load}>{t('common.retry')}</button>
        </div>
      )}
      {!data && !error && <p role="status">{t('oxsteedVerify.loading')}</p>}

      {data && !identity && (
        <section className="verify-card">
          <h2>{t('oxsteedVerify.enrollTitle')}</h2>
          <p>{t('oxsteedVerify.enrollBody')}</p>
          <form className="verify-form" onSubmit={(e) => {
            e.preventDefault();
            run(() => api.post('/verify/enroll', form), t('oxsteedVerify.enrollTitle'));
          }}
          >
            <label>{t('oxsteedVerify.dob')}
              <input type="date" required value={form.dateOfBirth} aria-invalid={dobInvalid || undefined}
                onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} />
            </label>
            {dobInvalid && <p role="alert">{t('oxsteedVerify.enrollAgeError')}</p>}
            <p>{t('oxsteedVerify.enrollAgeHint')}</p>
            <label>{t('oxsteedVerify.displayName')}
              <input value={form.displayName}
                onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
            </label>
            <label>{t('oxsteedVerify.country')}
              <input value={form.countryCode} maxLength={2} minLength={2} pattern="[A-Za-z]{2}" required autoComplete="country" placeholder={t('oxsteedVerify.countryPlaceholder')} 
                onChange={(e) => setForm({ ...form, countryCode: e.target.value.toUpperCase() })} />
            </label>
            <button type="submit" disabled={!enrollReady}>{t('oxsteedVerify.enrollButton')}</button>
          </form>
        </section>
      )}

      <PinSettingsSection
        identity={identity || null}
        identityKnown={Boolean(data)}
        onReload={load}
        onAnnounce={speak}
      />

      {identity && (
        <>
          <section className="verify-card">
            <p>{t('oxsteedVerify.yourId')}</p>
            <p className="verify-id-number">{identity.oxsteedId}</p>
            <p>{tierLabel} · {t('oxsteedVerify.status')}: {['active', 'suspended', 'revoked'].includes(identity.status) ? t(`oxsteedVerify.adminIdentityStatus_${identity.status}`) : t('oxsteedVerify.stationPinUnknownStatus')}</p>
            <p>{t('oxsteedVerify.notGov')}</p>
            {identity.status !== 'active' && (
              <p role="alert">{t('oxsteedVerify.identityDegradedWarning')}</p>
            )}
          </section>

          <section className="verify-card">
            <h2>{t('oxsteedVerify.consentTitle')}</h2>
            <p>{t('oxsteedVerify.consentBody')}</p>
            <div className="verify-actions">
              {!faceConsent && (
                <button type="button" onClick={() => run(async () => {
                  await api.post('/verify/consent', { purpose: 'face_dedup', locale: i18n.language });
                  await api.post('/verify/consent', { purpose: 'face_match', locale: i18n.language });
                }, t('oxsteedVerify.consentTitle'))}>
                  {t('oxsteedVerify.grant')}
                </button>
              )}
              {faceConsent && (
                <>
                  <button type="button" onClick={() => run(
                    () => api.post('/verify/consent/revoke', { purpose: 'face_dedup' }))}>
                    {t('oxsteedVerify.revoke')}
                  </button>
                  <button type="button" onClick={() => run(
                    () => api.post('/verify/embeddings/delete', {}))}>
                    {t('oxsteedVerify.deleteFace')}
                  </button>
                </>
              )}
            </div>
            <h3>{t('oxsteedVerify.faceTitle')}</h3>
            <p>{capabilities.faceEnrollmentAvailable
              ? t('oxsteedVerify.faceBody') : t('oxsteedVerify.faceUnavailable')}</p>
            <h3>{t('oxsteedVerify.documentTitle')}</h3>
            <p>{t('oxsteedVerify.documentBody')}</p>
            <div className="verify-actions">
              <button type="button" onClick={() => run(async () => {
                await api.post('/verify/consent', { purpose: 'document_check', locale: i18n.language });
                await api.post('/verify/document-tier', {});
              })}>
                {t('oxsteedVerify.documentButton')}
              </button>
            </div>
          </section>

          <section className="verify-card">
            <h2>{t('oxsteedVerify.credentialsTitle')}</h2>
            <p>{capabilities.printedCardNextFree
              ? t('oxsteedVerify.printedFree')
              : ((capabilities.printedCardNextPriceMinor ?? capabilities.printedCardPriceMinor) > 0
                ? t('oxsteedVerify.printedPaidStation', {
                  price: ((capabilities.printedCardNextPriceMinor
                    ?? capabilities.printedCardPriceMinor) / 100).toFixed(2),
                  currency: capabilities.printedCardCurrency || 'USD',
                })
                : t('oxsteedVerify.printedReissueFree'))}</p>
            {!capabilities.printedCardNextFree
              && (capabilities.printedCardNextPriceMinor ?? 0) > 0 && (
              <div className="verify-form">
                <label>{t('oxsteedVerify.printedStationId')}
                  <input value={printStationId} required
                    onChange={(e) => setPrintStationId(e.target.value)} />
                </label>
              </div>
            )}
            <div className="verify-actions">
              {[['qr', 'issueQr'],
                ...(capabilities.walletAppleAvailable
                  ? [['wallet_apple', 'issueWalletApple']] : []),
                ...(capabilities.walletGoogleAvailable
                  ? [['wallet_google', 'issueWalletGoogle']] : []),
                ...(capabilities.printedCardAvailable
                  ? [['printed_card', 'issuePrinted']] : [])]
                .map(([kind, label]) => (
                  <button key={kind} type="button" onClick={async () => {
                    const out = await run(async () => {
                      const res = await api.post('/verify/credentials', {
                        kind,
                        stationId: kind === 'printed_card' && printStationId
                          ? printStationId : null,
                      });
                      return res.data;
                    }, identity.oxsteedId);
                    if (!out) return;
                    if (out.walletPass?.passBase64) {
                      const bytes = Uint8Array.from(
                        atob(out.walletPass.passBase64), (c) => c.charCodeAt(0));
                      const url = URL.createObjectURL(new Blob([bytes], {
                        type: out.walletPass.contentType,
                      }));
                      const a = document.createElement('a');
                      a.href = url; a.download = out.walletPass.fileName;
                      a.click(); URL.revokeObjectURL(url);
                      setNotice(t('oxsteedVerify.walletDownloaded'));
                    } else if (out.walletPass?.saveUrl) {
                      window.open(out.walletPass.saveUrl, '_blank', 'noopener');
                      setNotice(t('oxsteedVerify.walletDownloaded'));
                    } else if (out.printJob?.paymentStatus === 'due') {
                      setNotice(t('oxsteedVerify.printedOrdered'));
                    } else if (out.token) {
                      setIssued(out);
                    }
                  }}>
                    {t(`oxsteedVerify.${label}`)}
                  </button>
                ))}
            </div>
            {issued && issued.token && (
              <div>
                <div ref={(el) => {
                  if (el && !el.firstChild) {
                    new QRCodeStyling({ width: 220, height: 220, data: issued.token }).append(el);
                  }
                }} />
                <p className="verify-id-number">{identity.oxsteedId}</p>
                <p>{tierLabel} · {t('oxsteedVerify.notGov')}</p>
                <p className="verify-token">{issued.token}</p>
              </div>
            )}
            {printJobs.length > 0 && (
              <>
                <h3>{t('oxsteedVerify.printJobsTitle')}</h3>
                <ul className="verify-list">
                  {printJobs.map((job) => (
                    <li key={job.id}>
                      <span>
                        {job.status === 'queued' && t('oxsteedVerify.printJobQueued')}
                        {job.status === 'printed' && t('oxsteedVerify.printJobPrinted')}
                        {job.status === 'cancelled' && t('oxsteedVerify.printJobCancelled')}
                        {' · '}
                        {job.paymentStatus === 'due' && t('oxsteedVerify.paymentDue')}
                        {job.paymentStatus === 'paid_at_station' && t('oxsteedVerify.paymentPaid')}
                        {(job.paymentStatus === 'free' || job.paymentStatus === 'waived')
                          && t('oxsteedVerify.paymentFree')}
                        {job.priceMinor > 0
                          ? ` · ${(job.priceMinor / 100).toFixed(2)} ${job.currencyCode}` : ''}
                      </span>
                      {job.status === 'queued' && (
                        <button type="button" onClick={() => run(
                          () => api.post(`/verify/print-jobs/${job.id}/cancel`, {}))}>
                          {t('oxsteedVerify.cancelPrintJob')}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <ul className="verify-list">
              {(data.credentials || []).map((c) => (
                <li key={c.id}>
                  <span>{c.kind} · {t('oxsteedVerify.expires', {
                    date: new Date(c.expires_at).toLocaleDateString(i18n.language),
                  })}{c.revoked_at ? ` · ${t('oxsteedVerify.revokeCredential')}` : ''}</span>
                  {!c.revoked_at && (
                    <button type="button" onClick={() => run(
                      () => api.post(`/verify/credentials/${c.id}/revoke`, {}))}>
                      {t('oxsteedVerify.revokeCredential')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {identity.tier >= 2 && (
            <section className="verify-card">
              <h2>{t('oxsteedVerify.tier3Title')}</h2>
              <p>{t('oxsteedVerify.tier3Body')}</p>
              <form className="verify-form" onSubmit={(e) => {
                e.preventDefault();
                run(() => api.post('/verify/tier3/request', { evidence: tier3 }));
              }}
              >
                <label>{t('oxsteedVerify.evidenceKind')}
                  <select value={tier3.kind}
                    onChange={(e) => setTier3({ ...tier3, kind: e.target.value })}>
                    <option value="business">{t('oxsteedVerify.evidenceBusiness')}</option>
                    <option value="station">{t('oxsteedVerify.evidenceStation')}</option>
                  </select>
                </label>
                <label>{t('oxsteedVerify.evidenceRef')}
                  <input required value={tier3.evidenceRef}
                    onChange={(e) => setTier3({ ...tier3, evidenceRef: e.target.value })} />
                </label>
                {tier3.kind === 'station' && (
                  <label>{t('oxsteedVerify.stationId')}
                    <input required value={tier3.stationId}
                      onChange={(e) => setTier3({ ...tier3, stationId: e.target.value })} />
                  </label>
                )}
                <label>
                  <input type="checkbox" checked={tier3.bondAttested}
                    onChange={(e) => setTier3({ ...tier3, bondAttested: e.target.checked })} />
                  {' '}{t('oxsteedVerify.bondAttested')}
                </label>
                <label>
                  <input type="checkbox" checked={tier3.trainingAttested}
                    onChange={(e) => setTier3({ ...tier3, trainingAttested: e.target.checked })} />
                  {' '}{t('oxsteedVerify.trainingAttested')}
                </label>
                <button type="submit">{t('oxsteedVerify.requestTier3')}</button>
              </form>
            </section>
          )}

          <section className="verify-card">
            <h2>{t('oxsteedVerify.trustedTitle')}</h2>
            <p>{t('oxsteedVerify.trustedBody')}</p>
            <form className="verify-form" onSubmit={(e) => {
              e.preventDefault();
              run(() => api.post('/verify/trusted-persons', { trustedOxsteedId: trustedId }));
            }}
            >
              <label>{t('oxsteedVerify.trustedTitle')}
                <input value={trustedId} placeholder={t('oxsteedVerify.trustedPlaceholder')}
                  onChange={(e) => setTrustedId(e.target.value)} required />
              </label>
              <button type="submit">{t('oxsteedVerify.addTrusted')}</button>
            </form>
          </section>
        </>
      )}

      <section className="verify-card">
        <h2>{t('oxsteedVerify.recoveryTitle')}</h2>
        <p>{t('oxsteedVerify.recoveryBody')}</p>
        <form className="verify-form" onSubmit={(e) => {
          e.preventDefault();
          run(() => api.post('/verify/recovery', {
            oxsteedId: recovery.oxsteedId, method: recovery.method,
            pin: recovery.method === 'face_pin' ? recovery.pin : null,
          }));
        }}
        >
          <label>{t('oxsteedVerify.yourId')}
            <input value={recovery.oxsteedId} placeholder={t('oxsteedVerify.trustedPlaceholder')}
              onChange={(e) => setRecovery({ ...recovery, oxsteedId: e.target.value })} required />
          </label>
          <label>{t('oxsteedVerify.recoveryTitle')}
            <select value={recovery.method}
              onChange={(e) => setRecovery({ ...recovery, method: e.target.value })}>
              <option value="station_procedure">{t('oxsteedVerify.methodStation')}</option>
            </select>
          </label>
          {recovery.method === 'face_pin' && (
            <label>{t('oxsteedVerify.pinLabel')}
              <input type="password" inputMode="numeric" required value={recovery.pin}
                onChange={(e) => setRecovery({ ...recovery, pin: e.target.value })} />
            </label>
          )}
          <p>{t('oxsteedVerify.recoveryWebNote')}</p>
          <button type="submit">{t('oxsteedVerify.requestRecovery')}</button>
        </form>
      </section>

      {recoveryRequests.length > 0 && (
        <section className="verify-card">
          <h2>{t('oxsteedVerify.myRecovery')}</h2>
          {recoveryRequests.some((r) => r.awaiting_me && r.status === 'pending') && (
            <div className="verify-form">
              <label>{t('oxsteedVerify.currentPassword')}
                <input type="password" required value={decideCred.currentPassword}
                  onChange={(e) => setDecideCred({ ...decideCred, currentPassword: e.target.value })} />
              </label>
              <label>{t('oxsteedVerify.totpCode')}
                <input inputMode="numeric" value={decideCred.totpCode}
                  onChange={(e) => setDecideCred({ ...decideCred, totpCode: e.target.value })} />
              </label>
            </div>
          )}
          <ul className="verify-list">
            {recoveryRequests.map((r) => (
              <li key={r.id}>
                <span>{t({ face_pin: 'oxsteedVerify.methodFacePin', trusted_person: 'oxsteedVerify.methodTrusted', station_procedure: 'oxsteedVerify.methodStation' }[r.method] || 'oxsteedVerify.methodTrusted')} · {['pending', 'approved', 'rejected', 'expired'].includes(r.status) ? t(`oxsteedVerify.recoveryStatus_${r.status}`) : t('oxsteedVerify.stationPinUnknownStatus')}
                  {r.awaiting_me ? ` · ${t('oxsteedVerify.awaitingYou')}` : ''}</span>
                {r.awaiting_me && r.status === 'pending' && (
                  <span className="verify-actions">
                    <button type="button" onClick={() => run(() => api.post(
                      `/verify/recovery/${r.id}/trusted-decide`,
                      { approve: true, currentPassword: decideCred.currentPassword, totpCode: decideCred.totpCode }))}>
                      {t('oxsteedVerify.adminApprove')}
                    </button>
                    <button type="button" onClick={() => run(() => api.post(
                      `/verify/recovery/${r.id}/trusted-decide`,
                      { approve: false, currentPassword: decideCred.currentPassword, totpCode: decideCred.totpCode }))}>
                      {t('oxsteedVerify.adminReject')}
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {stationQueue.stations.length > 0 && (
        <section className="verify-card">
          <h2>{t('oxsteedVerify.stationRecoveryTitle')}</h2>
          <p>{t('oxsteedVerify.stationRecoveryBody')}</p>
          <form className="verify-form" onSubmit={async (e) => {
            e.preventDefault(); setError(''); setNotice('');
            try {
              const res = await api.get('/verify/recovery/station-pending', {
                params: { oxsteedId: stationLookupId },
              });
              setStationQueue({
                stations: res.data.stations || [],
                requests: res.data.requests || [],
              });
              setStationSearched(true);
            } catch (err) {
              setError(err?.response?.data?.error || t('oxsteedVerify.error'));
            }
          }}
          >
            <label>{t('oxsteedVerify.yourId')}
              <input value={stationLookupId} placeholder={t('oxsteedVerify.trustedPlaceholder')}
                onChange={(e) => setStationLookupId(e.target.value)} required />
            </label>
            <button type="submit">{t('oxsteedVerify.stationFindButton')}</button>
          </form>
          {stationSearched && stationQueue.requests.length === 0 && (
            <p>{t('oxsteedVerify.stationNoPending')}</p>
          )}
          {stationQueue.requests.length > 0 && (
            <>
              <div className="verify-form">
                <label>{t('oxsteedVerify.stationId')}
                  <select value={stationDecide.stationId}
                    onChange={(e) => setStationDecide({ ...stationDecide, stationId: e.target.value })}>
                    {stationQueue.stations.map((station) => (
                      <option key={station.id} value={station.id}>{station.name}</option>
                    ))}
                  </select>
                </label>
                <label>{t('oxsteedVerify.decisionNote')}
                  <input value={stationDecide.note}
                    onChange={(e) => setStationDecide({ ...stationDecide, note: e.target.value })} />
                </label>
                <label>{t('oxsteedVerify.currentPassword')}
                  <input type="password" required value={stationDecide.currentPassword}
                    onChange={(e) => setStationDecide({ ...stationDecide, currentPassword: e.target.value })} />
                </label>
                <label>{t('oxsteedVerify.totpCode')}
                  <input inputMode="numeric" value={stationDecide.totpCode}
                    onChange={(e) => setStationDecide({ ...stationDecide, totpCode: e.target.value })} />
                </label>
              </div>
              <ul className="verify-list">
                {stationQueue.requests.map((r) => (
                  <li key={r.id}>
                    <span>{r.oxsteedId} · {t({ face_pin: 'oxsteedVerify.methodFacePin', trusted_person: 'oxsteedVerify.methodTrusted', station_procedure: 'oxsteedVerify.methodStation' }[r.method] || 'oxsteedVerify.methodStation')} · {['pending', 'approved', 'rejected', 'expired'].includes(r.status) ? t(`oxsteedVerify.recoveryStatus_${r.status}`) : t('oxsteedVerify.stationPinUnknownStatus')}
                      {r.requesterEmailMasked
                        ? ` · ${t('oxsteedVerify.stationRequester', { email: r.requesterEmailMasked })}` : ''}
                      {r.requestedByMe ? ` · ${t('oxsteedVerify.stationSelfRequest')}` : ''}</span>
                    <span className="verify-actions">
                      <button type="button" onClick={() => run(async () => {
                        await api.post(`/verify/recovery/${r.id}/station-decide`, {
                          approve: true, stationId: stationDecide.stationId,
                          note: stationDecide.note,
                          currentPassword: stationDecide.currentPassword,
                          totpCode: stationDecide.totpCode,
                        });
                        setStationQueue((prev) => ({
                          ...prev,
                          requests: prev.requests.filter((item) => item.id !== r.id),
                        }));
                      })}>
                        {t('oxsteedVerify.adminApprove')}
                      </button>
                      <button type="button" onClick={() => run(async () => {
                        await api.post(`/verify/recovery/${r.id}/station-decide`, {
                          approve: false, stationId: stationDecide.stationId,
                          note: stationDecide.note,
                          currentPassword: stationDecide.currentPassword,
                          totpCode: stationDecide.totpCode,
                        });
                        setStationQueue((prev) => ({
                          ...prev,
                          requests: prev.requests.filter((item) => item.id !== r.id),
                        }));
                      })}>
                        {t('oxsteedVerify.adminReject')}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {printQueue.stations.length > 0 && (
        <section className="verify-card">
          <h2>{t('oxsteedVerify.stationPrintTitle')}</h2>
          <p>{t('oxsteedVerify.stationPrintBody')}</p>
          <div className="verify-form">
            <label>{t('oxsteedVerify.currentPassword')}
              <input type="password" required value={printCred.currentPassword}
                onChange={(e) => setPrintCred({ ...printCred, currentPassword: e.target.value })} />
            </label>
            <label>{t('oxsteedVerify.totpCode')}
              <input inputMode="numeric" value={printCred.totpCode}
                onChange={(e) => setPrintCred({ ...printCred, totpCode: e.target.value })} />
            </label>
          </div>
          <ul className="verify-list">
            {printQueue.jobs.map((job) => (
              <li key={job.id}>
                <span>{job.oxsteedId} · {t(`oxsteedVerify.tier${job.tier}`)}
                  {job.priceMinor > 0
                    ? ` · ${(job.priceMinor / 100).toFixed(2)} ${job.currencyCode}` : ''}
                  {' · '}{job.paymentStatus === 'due'
                    ? t('oxsteedVerify.paymentDue') : t('oxsteedVerify.paymentFree')}</span>
                <span className="verify-actions">
                  {job.paymentStatus === 'due' && (
                    <label>
                      <input type="checkbox"
                        checked={Boolean(paymentCollected[job.id])}
                        onChange={(e) => setPaymentCollected({
                          ...paymentCollected, [job.id]: e.target.checked,
                        })} />
                      {' '}{t('oxsteedVerify.paymentCollected')}
                    </label>
                  )}
                  <button type="button" onClick={async () => {
                    const out = await run(async () => {
                      const res = await api.post(`/verify/print-jobs/${job.id}/printed`, {
                        paymentCollected: Boolean(paymentCollected[job.id]),
                        currentPassword: printCred.currentPassword,
                        totpCode: printCred.totpCode,
                      });
                      return res.data;
                    });
                    if (out?.printedCard?.qrToken) {
                      setIssued({ token: out.printedCard.qrToken });
                    }
                  }}>
                    {t('oxsteedVerify.markPrinted')}
                  </button>
                </span>
              </li>
            ))}
          </ul>
          <h3>{t('oxsteedVerify.assistedSettleTitle')}</h3>
          <form className="verify-form" onSubmit={(e) => e.preventDefault()}>
            <label>{t('oxsteedVerify.stationId')}
              <input value={assistedSettle.sessionId} required
                onChange={(e) => setAssistedSettle({
                  ...assistedSettle, sessionId: e.target.value,
                })} />
            </label>
            <label>{t('oxsteedVerify.referralCode')}
              <input value={assistedSettle.referralCode} required
                onChange={(e) => setAssistedSettle({
                  ...assistedSettle, referralCode: e.target.value,
                })} />
            </label>
            <label>{t('oxsteedVerify.yourId')}
              <input value={assistedSettle.oxsteedId}
                onChange={(e) => setAssistedSettle({
                  ...assistedSettle, oxsteedId: e.target.value,
                })} />
            </label>
            <div className="verify-actions">
              {[['pass', 'settlePass'], ['fail', 'settleFail'], ['review', 'settleReview']]
                .map(([verdict, label]) => (
                  <button key={verdict} type="button" onClick={() => run(
                    () => api.post(
                      `/verify/assisted-sessions/${assistedSettle.sessionId}/settle`, {
                        referralCode: assistedSettle.referralCode,
                        verdict,
                        oxsteedId: assistedSettle.oxsteedId || null,
                        currentPassword: printCred.currentPassword,
                        totpCode: printCred.totpCode,
                      }))}>
                    {t(`oxsteedVerify.${label}`)}
                  </button>
                ))}
            </div>
          </form>
        </section>
      )}

      <section className="verify-card">
        <h2>{t('oxsteedVerify.verifyTitle')}</h2>
        <p>{t('oxsteedVerify.verifyBody')}</p>
        <form className="verify-form" onSubmit={async (e) => {
          e.preventDefault(); setError(''); setVerifyResult(null);
          try {
            const res = await api.post('/verify/credentials/verify', { token: verifyToken });
            setVerifyResult(res.data);
          } catch (err) { setError(err?.response?.data?.error || t('oxsteedVerify.error')); }
        }}
        >
          <label>{t('oxsteedVerify.verifyTitle')}
            <textarea value={verifyToken} placeholder={t('oxsteedVerify.tokenPlaceholder')}
              onChange={(e) => setVerifyToken(e.target.value)} required />
          </label>
          <button type="submit">{t('oxsteedVerify.verifyButton')}</button>
        </form>
        {verifyResult && (
          <p role="status">{verifyResult.valid
            ? `${t('oxsteedVerify.valid')} · ${verifyResult.claims.sub} · ${t('oxsteedVerify.tierLabel', { tier: verifyResult.currentTier })}`
            : t('oxsteedVerify.invalid', { reason: verifyResult.reason })}</p>
        )}
      </section>
    </main>
    </PageShell>
  );
}