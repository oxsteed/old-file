import { useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import PageShell from '../components/PageShell';
import PageLoadingState from '../components/PageLoadingState';
import HelperBusinessProfilePage from './HelperBusinessProfilePage';
import BusinessProfilePage from './BusinessProfilePage';

/**
 * RootSlugPage — canonical /:slug public profile (D-2361).
 *
 * Resolves the slug through the one server resolver, then renders the owning
 * profile page in place at the root URL. A replaced (history) slug redirects
 * forever to the current slug. A slug that pre-exists on both a helper and a
 * business renders a chooser instead of guessing (D-2363). Unknown slugs get
 * an honest not-found with a way forward, never a silent home bounce.
 */
export default function RootSlugPage() {
  const { slug } = useParams();
  const location = useLocation();
  const { t } = useTranslation();
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: 'loading' });
    api.get(`/profile-slugs/resolve/${encodeURIComponent(slug || '')}`)
      .then(({ data }) => {
        if (cancelled) return;
        if (data.status === 'ambiguous') {
          setState({ status: 'ambiguous', candidates: data.candidates || [] });
        } else if (data.status === 'found') {
          setState({
            status: 'found',
            profile: data.profile,
            canonicalPath: data.canonicalPath,
            redirectPath: data.redirectPath,
          });
        } else {
          setState({ status: 'not_found' });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setState({ status: err?.response?.status === 404 ? 'not_found' : 'error' });
      });
    return () => { cancelled = true; };
  }, [slug, attempt]);

  if (state.status === 'loading') {
    return <PageShell><PageLoadingState /></PageShell>;
  }

  if (state.status === 'found') {
    if (state.redirectPath && state.redirectPath !== location.pathname) {
      return (
        <Navigate
          to={{ pathname: state.redirectPath, search: location.search, hash: location.hash }}
          replace
        />
      );
    }
    return state.profile?.type === 'business'
      ? <BusinessProfilePage />
      : <HelperBusinessProfilePage />;
  }

  if (state.status === 'ambiguous') {
    return (
      <PageShell>
        <main className="mx-auto w-full max-w-xl px-4 py-16">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
            {t('rootSlug.ambiguousTitle')}
          </h1>
          <p className="mt-2 text-sm text-fg-gray dark:text-gray-300">
            {t('rootSlug.ambiguousDescription', { slug })}
          </p>
          <div className="mt-6 flex flex-col gap-3">
            {state.candidates.map((candidate) => (
              <Link
                key={`${candidate.type}:${candidate.id}`}
                to={{ pathname: candidate.canonicalPath, search: location.search }}
                className="rounded-xl border border-gray-200 bg-white px-4 py-3 text-left shadow-sm transition hover:border-line-teal-500 dark:border-gray-700 dark:bg-gray-900"
              >
                <span className="block font-semibold text-gray-900 dark:text-white">
                  {candidate.displayName || candidate.slug}
                </span>
                <span className="mt-0.5 block text-sm text-fg-gray-muted dark:text-gray-400">
                  {candidate.type === 'business'
                    ? t('rootSlug.businessProfile')
                    : t('rootSlug.helperProfile')}
                  {' · '}
                  {candidate.canonicalPath}
                </span>
              </Link>
            ))}
          </div>
        </main>
      </PageShell>
    );
  }

  const isError = state.status === 'error';
  return (
    <PageShell>
      <main className="mx-auto w-full max-w-xl px-4 py-16 text-center">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">
          {isError ? t('rootSlug.errorTitle') : t('rootSlug.notFoundTitle')}
        </h1>
        <p className="mt-2 text-sm text-fg-gray dark:text-gray-300">
          {isError
            ? t('rootSlug.errorDescription')
            : t('rootSlug.notFoundDescription', { slug })}
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {isError && (
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="ox-btn ox-btn-primary" data-track="ui.86496a3359.1"
            >
              {t('rootSlug.retry')}
            </button>
          )}
          <Link to="/helpers" className="ox-btn ox-btn-outline">
            {t('rootSlug.browseHelpers')}
          </Link>
          <Link to="/" className="ox-btn ox-btn-outline">
            {t('rootSlug.goHome')}
          </Link>
        </div>
      </main>
    </PageShell>
  );
}
