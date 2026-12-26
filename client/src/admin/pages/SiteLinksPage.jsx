import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../lib/adminApi';
import AdminErrorState from '../lib/AdminErrorState';
import {
  Link2, Save, CheckCircle, AlertCircle,
} from 'lucide-react';

// Admin: footer site links (D-1797..D-1802). Six URL fields for the
// social icons and app-store badges the footer renders. Each field
// saves on its own so one bad URL never blocks the other five; clearing
// a field hides that link in the footer (the row is deleted, so the
// public read omits the key entirely and never returns a placeholder).
const LINK_FIELDS = [
  { key: 'facebook', labelKey: 'fieldFacebook', placeholder: 'https://www.facebook.com/oxsteed' },
  { key: 'instagram', labelKey: 'fieldInstagram', placeholder: 'https://www.instagram.com/oxsteed' },
  { key: 'linkedin', labelKey: 'fieldLinkedin', placeholder: 'https://www.linkedin.com/company/oxsteed' },
  { key: 'x', labelKey: 'fieldX', placeholder: 'https://x.com/oxsteed' },
  { key: 'googlePlay', labelKey: 'fieldGooglePlay', placeholder: 'https://play.google.com/store/apps/details?id=com.oxsteed' },
  { key: 'appStore', labelKey: 'fieldAppStore', placeholder: 'https://apps.apple.com/us/app/oxsteed-marketplace/id6784977367' },
];

const EMPTY_LINKS = {
  facebook: '', instagram: '', linkedin: '', x: '', googlePlay: '', appStore: '',
};

export default function SiteLinksPage() {
  const { t } = useTranslation();
  const [links, setLinks] = useState(EMPTY_LINKS);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  // Per-field save state: { [key]: 'idle' | 'saving' | 'saved' | 'error' }.
  const [fieldStatus, setFieldStatus] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});

  const loadLinks = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.get('/admin/site-links');
      const loaded = { ...EMPTY_LINKS };
      for (const field of LINK_FIELDS) {
        loaded[field.key] = res.data?.links?.[field.key] || '';
      }
      setLinks(loaded);
      setLoadError(null);
    } catch (err) {
      // Never fall back to editable defaults after a failed fetch: saving
      // from empty defaults would silently delete the real links.
      console.error('Failed to load site links:', err);
      setLoadError(err);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadLinks();
  }, [loadLinks]);

  const handleSaveField = async (key) => {
    setFieldStatus((prev) => ({ ...prev, [key]: 'saving' }));
    setFieldErrors((prev) => ({ ...prev, [key]: '' }));
    try {
      await adminApi.put('/admin/site-links', { links: { [key]: links[key] } });
      setFieldStatus((prev) => ({ ...prev, [key]: 'saved' }));
      setTimeout(() => setFieldStatus((prev) => ({ ...prev, [key]: 'idle' })), 3000);
    } catch (err) {
      console.error('Failed to save site link:', err);
      setFieldStatus((prev) => ({ ...prev, [key]: 'error' }));
      setFieldErrors((prev) => ({
        ...prev,
        [key]: err?.response?.data?.error || t('siteLinks.saveError'),
      }));
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="animate-spin w-8 h-8 border-4 border-line-orange-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="p-6 max-w-5xl mx-auto">
        <AdminErrorState
          title={t('siteLinks.loadErrorTitle')}
          message={loadError?.response?.data?.error || t('siteLinks.loadErrorMessage')}
          onRetry={loadLinks}
        />
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="flex items-start justify-between mb-8">
        <div>
          <h1 className="text-fg-white font-bold text-3xl mb-2 flex items-center gap-2">
            <Link2 size={28} className="text-fg-orange-muted" />
            {t('siteLinks.pageTitle')}
          </h1>
          <p className="text-fg-gray-muted text-sm">{t('siteLinks.pageSubtitle')}</p>
          <p className="text-fg-gray-muted text-sm mt-1">{t('siteLinks.clearHint')}</p>
        </div>
      </div>

      <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-6 space-y-6">
        {LINK_FIELDS.map((field) => {
          const status = fieldStatus[field.key] || 'idle';
          return (
            <div key={field.key}>
              <label className="block text-fg-gray-muted text-sm mb-2">{t(`siteLinks.${field.labelKey}`)}</label>
              <div className="flex items-center gap-2">
                <input
                  type="url"
                  value={links[field.key]}
                  onChange={(e) => setLinks({ ...links, [field.key]: e.target.value })}
                  placeholder={field.placeholder}
                  className="flex-1 px-4 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-fg-white
                             focus:outline-none focus:border-line-orange-500 text-sm"
                />
                <button
                  onClick={() => handleSaveField(field.key)}
                  disabled={status === 'saving'}
                  className="flex items-center gap-2 px-4 py-2 bg-orange-600 hover:bg-surf-orange-700
                             text-fg-white rounded-lg transition font-medium disabled:opacity-85 shrink-0"
                >
                  {status === 'saved' ? <CheckCircle size={16} /> : <Save size={16} />}
                  {status === 'saving' ? t('siteLinks.saving') : t('siteLinks.save')}
                </button>
              </div>
              {status === 'saved' && (
                <p className="text-fg-green-muted text-xs mt-2 flex items-center gap-1">
                  <CheckCircle size={14} />
                  {t('siteLinks.savedSuccessfully')}
                </p>
              )}
              {status === 'error' && (
                <p className="text-fg-red-muted text-xs mt-2 flex items-center gap-1">
                  <AlertCircle size={14} />
                  {fieldErrors[field.key] || t('siteLinks.saveError')}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
