import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import api from '../api/axios';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { useAuth } from '../hooks/useAuth';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { CheckCircle2, Download, ShieldAlert } from 'lucide-react';
import Footer from '../components/Footer';
import SessionRecoveryPanel from '../components/SessionRecoveryPanel';

// Dec 2 audit batch (A11/D-1104): the CCPA access-download page. The
// emailed link carries the request id + download token; the export itself
// is served by the API as a file attachment (authenticated as the subject
// user, token-checked, 24-hour single-use expiry). No privacy data is ever rendered
// on this page or sent in an email body.
const INVALID_LINK = 'privacyDataDownload.errorInvalidLink';
const EXPIRED_LINK = 'privacyDataDownload.errorExpired';
const DOWNLOAD_FAILED = 'privacyDataDownload.downloadFailed';

function validLink(requestId, token) {
  // The existing endpoint addresses BIGSERIAL requests and issues 32-byte
  // lowercase hex tokens. Never coerce the ID through a JS Number.
  return /^\d{1,19}$/.test(requestId) && BigInt(requestId) > 0n
    && BigInt(requestId) <= 9223372036854775807n && /^[a-f0-9]{64}$/.test(token);
}

async function downloadErrorKey(error) {
  // Axios responseType:blob also wraps JSON errors from the existing endpoint
  // in a Blob. Never display raw server text or read the successful export.
  let body = error?.response?.data;
  if (body instanceof Blob) {
    if (body.size > 64 * 1024) return DOWNLOAD_FAILED;
    try { body = JSON.parse(await body.text()); }
    catch { return DOWNLOAD_FAILED; }
  }
  const code = body?.code;
  if (code === 'ccpa_export_expired' || code === 'ccpa_export_already_downloaded') return EXPIRED_LINK;
  if (['ccpa_export_token_invalid', 'forbidden', 'not_found'].includes(code)) return INVALID_LINK;
  return DOWNLOAD_FAILED;
}

function isExportAttachment(response) {
  const data = response?.data;
  const contentType = response?.headers?.['content-type'] || data?.type || '';
  const disposition = response?.headers?.['content-disposition'] || '';
  return data instanceof Blob && data.size > 0
    && /^application\/json(?:\s*;|$)/i.test(contentType)
    && (!disposition || /^attachment(?:\s*;|$)/i.test(disposition)); // Cross-origin API config may not expose this header.
}

export default function PrivacyDataDownloadPage() {
  const [searchParams] = useSearchParams();
  const { user, initialized, sessionRecovering, verificationUnavailable } = useAuth();
  const { t } = useTranslation();
  const [result, setResult] = useState(null);
  const currentScopeRef = useRef(null);
  const attemptsRef = useRef(new Set());
  const translationRef = useRef(t);

  const requestId = searchParams.get('request') || '';
  const token = searchParams.get('token') || '';
  const returnUrl = `/privacy/data-download?request=${encodeURIComponent(requestId)}&token=${encodeURIComponent(token)}`;
  const actorId = user?.id == null ? null : String(user.id);
  const epoch = currentAuthEpoch();
  const canonicalRequestId = validLink(requestId, token) ? String(BigInt(requestId)) : requestId;
  const attemptKey = initialized && !sessionRecovering && !verificationUnavailable && actorId
    ? JSON.stringify([actorId, canonicalRequestId, token]) : null;
  const scope = attemptKey === null ? null : JSON.stringify([attemptKey, requestId, epoch]);

  // Layout cleanup fences already resolving promises before the passive effect
  // cleanup. Never persist or log the link/actor keys.
  useLayoutEffect(() => {
    currentScopeRef.current = scope;
    return () => { if (currentScopeRef.current === scope) currentScopeRef.current = null; };
  }, [scope]);
  useLayoutEffect(() => { translationRef.current = t; }, [t]);

  useEffect(() => {
    if (scope === null) return;
    const controller = new AbortController();
    const isMountedScope = () => !controller.signal.aborted && currentScopeRef.current === scope;
    const isCurrent = () => {
      const params = new URLSearchParams(window.location.search);
      return isMountedScope() && isCurrentAuthEpoch(epoch)
        && window.location.pathname.replace(/\/+$/, '') === '/privacy/data-download'
        && params.get('request') === requestId && params.get('token') === token;
    };
    const report = (status, errorKey) => {
      if (isCurrent()) setResult({ scope, status, errorKey });
      else if (isMountedScope()) setResult({ scope, status: 'error', errorKey: DOWNLOAD_FAILED });
    };

    // StrictMode's setup/cleanup rehearsal must not consume a one-time link.
    // No GET is dispatched until the first live effect survives that turn.
    void Promise.resolve().then(async () => {
      if (!isCurrent()) return;
      if (!validLink(requestId, token)) { report('error', INVALID_LINK); return; }
      if (attemptsRef.current.has(attemptKey)) {
        // An abandoned request may already have claimed the export on the
        // server. Do not silently try the same single-use link again.
        report('error', DOWNLOAD_FAILED);
        return;
      }
      attemptsRef.current.add(attemptKey);
      report('downloading');
      try {
        const res = await api.get(`/legal/ccpa-requests/${encodeURIComponent(requestId)}/download`, {
          params: { token },
          responseType: 'blob',
          signal: controller.signal,
        });
        if (!isCurrent()) { report('error', DOWNLOAD_FAILED); return; }
        if (!isExportAttachment(res)) { report('error', DOWNLOAD_FAILED); return; }
        const url = window.URL.createObjectURL(res.data);
        try {
          const link = document.createElement('a');
          link.href = url;
          link.download = `oxsteed-privacy-data-${requestId}.json`;
          // Clicking the browser download link is a scoped synchronous action.
          // It must never run after the actor, token, session or route changes.
          if (!isCurrent()) { report('error', DOWNLOAD_FAILED); return; }
          link.click();
          report('downloaded');
          toast.success(translationRef.current('privacyDataDownload.successToast'));
        } finally {
          // Let the click reach the browser before releasing the transient URL.
          setTimeout(() => window.URL.revokeObjectURL(url), 0);
        }
      } catch (error) {
        if (!isCurrent()) { report('error', DOWNLOAD_FAILED); return; }
        const errorKey = await downloadErrorKey(error);
        report('error', errorKey);
      }
    });
    return () => controller.abort();
  }, [scope, attemptKey, requestId, token, epoch]);

  if (verificationUnavailable) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
        <main className="mx-auto max-w-lg px-4 py-16"><SessionRecoveryPanel /></main>
        <Footer />
      </div>
    );
  }
  if (initialized && !user && !sessionRecovering) {
    return <Navigate to={`/login?next=${encodeURIComponent(returnUrl)}`} replace />;
  }

  const current = result?.scope === scope && scope !== null ? result : null;
  const status = current?.status || (scope === null ? 'idle' : 'downloading');
  const errorKey = current?.errorKey || DOWNLOAD_FAILED;
  const heading = status === 'downloaded'
    ? t('privacyDataDownload.downloadedTitle')
    : status === 'error'
      ? t(errorKey === DOWNLOAD_FAILED ? 'common.errorLoading' : 'privacyDataDownload.errorTitle')
      : status === 'idle' ? t('common.loading') : t('privacyDataDownload.downloadingTitle');
  const body = status === 'downloaded'
    ? t('privacyDataDownload.downloadStartedBody')
    : status === 'error'
      ? t(errorKey)
      : status === 'idle' ? '' : t('privacyDataDownload.downloadingBody');

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <main className="mx-auto max-w-lg px-4 py-16">
        <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-8 text-center shadow-sm">
          {status === 'downloaded' ? (
            <CheckCircle2 className="mx-auto h-12 w-12 text-fg-emerald-muted" />
          ) : status === 'error' ? (
            <ShieldAlert className="mx-auto h-12 w-12 text-fg-red-muted" />
          ) : (
            <Download className="mx-auto h-12 w-12 text-fg-orange-muted" />
          )}
          <h1 className="mt-4 text-xl font-bold text-gray-900 dark:text-white">{heading}</h1>
          <p role={status === 'error' ? 'alert' : 'status'} className="mt-2 text-sm text-fg-gray dark:text-gray-400">{body}</p>
          {status === 'downloaded' && (
            <p className="mt-4 text-sm text-fg-gray dark:text-gray-400">
              <Link to="/settings/privacy" className="text-orange-600 hover:underline">
                {t('privacyDataDownload.backToPrivacy')}
              </Link>
            </p>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}
