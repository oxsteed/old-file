import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { CheckCircle2, Download, ShieldAlert } from 'lucide-react';
import Footer from '../components/Footer';

// Dec 2 audit batch (A11/D-1104): the CCPA access-download page. The
// emailed link carries the request id + download token; the export itself
// is served by the API as a file attachment (authenticated as the subject
// user, token-checked, 24-hour single-use expiry). No privacy data is ever rendered
// on this page or sent in an email body.
export default function PrivacyDataDownloadPage() {
  const [searchParams] = useSearchParams();
  const { user, initialized } = useAuth();
  const { t } = useTranslation();
  const [status, setStatus] = useState('idle'); // idle | downloading | downloaded | error
  const [detail, setDetail] = useState(null);
  const attemptedRef = useRef(false);

  const requestId = searchParams.get('request') || '';
  const token = searchParams.get('token') || '';
  const returnUrl = `/privacy/data-download?request=${encodeURIComponent(requestId)}&token=${encodeURIComponent(token)}`;

  useEffect(() => {
    if (!initialized || !user) return;
    if (!requestId || token.length !== 64) {
      setStatus('error');
      setDetail({ message: t('privacyDataDownload.errorInvalidLink') });
      return;
    }
    if (attemptedRef.current) return;
    attemptedRef.current = true;
    setStatus('downloading');
    api.get(`/legal/ccpa-requests/${encodeURIComponent(requestId)}/download`, {
      params: { token },
      responseType: 'blob',
    })
      .then((res) => {
        const url = window.URL.createObjectURL(res.data);
        const link = document.createElement('a');
        link.href = url;
        link.download = `oxsteed-privacy-data-${requestId}.json`;
        link.click();
        window.URL.revokeObjectURL(url);
        setStatus('downloaded');
        toast.success(t('privacyDataDownload.successToast'));
      })
      .catch((err) => {
        setStatus('error');
        const code = err.response?.data?.code;
        const message = code === 'ccpa_export_expired'
          ? t('privacyDataDownload.errorExpired')
          : code === 'ccpa_export_token_invalid' || code === 'forbidden'
            ? t('privacyDataDownload.errorInvalidLink')
            : (err.response?.data?.error || t('privacyDataDownload.errorInvalidLink'));
        setDetail({ message });
      });
  }, [initialized, user, requestId, token, t]);

  if (initialized && !user) {
    return <Navigate to={`/login?next=${encodeURIComponent(returnUrl)}`} replace />;
  }

  const heading = status === 'downloaded'
    ? t('privacyDataDownload.downloadedTitle')
    : status === 'error'
      ? t('privacyDataDownload.errorTitle')
      : t('privacyDataDownload.downloadingTitle');
  const body = status === 'downloaded'
    ? t('privacyDataDownload.downloadedBody')
    : status === 'error'
      ? (detail?.message || t('privacyDataDownload.errorInvalidLink'))
      : t('privacyDataDownload.downloadingBody');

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
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">{body}</p>
          {status === 'downloaded' && (
            <p className="mt-4 text-sm text-gray-600 dark:text-gray-400">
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
