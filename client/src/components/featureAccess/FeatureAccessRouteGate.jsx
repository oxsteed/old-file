import React, { Suspense, useEffect } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useFeatureAccess } from './FeatureAccessContext';
import { decideRoute, PREVIEW_AUDIENCES } from '../../utils/featureAccess';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import PageShell from '../PageShell';
import PageLoadingState from '../PageLoadingState';

// Lazy so the early-access pages stay out of the PWA startup bundle; they
// render only when a gated route actually resolves to them.
const EarlyAccessPage = lazyWithRetry(() => import('../../pages/EarlyAccessPage'));
const SectorEarlyAccessPage = lazyWithRetry(() => import('../../pages/SectorEarlyAccessPage'));

/**
 * Renders the Pro upgrade or home for client routes owned by a gated
 * feature; invite-only routes go home unseen unless invited. Everything
 * else renders untouched.
 */
export default function FeatureAccessRouteGate({ children }) {
  const { pathname, search } = useLocation();
  const access = useFeatureAccess();

  // ?previewAs=guest|free|pro|invited from the admin "Preview as" control.
  useEffect(() => {
    if (!access?.setPreviewAs) return;
    const value = new URLSearchParams(search).get('previewAs');
    if (value && (PREVIEW_AUDIENCES.includes(value) || value === 'off')) {
      access.setPreviewAs(value === 'off' ? null : value);
    }
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  const decision = decideRoute(pathname, access);
  let content = children;
  if (decision.action === 'loading') content = <PageShell><PageLoadingState /></PageShell>;
  else if (decision.action === 'early_access') {
    content = (
      <Suspense fallback={<PageShell><PageLoadingState /></PageShell>}>
        {decision.sectorKey
          ? <SectorEarlyAccessPage sectorKey={decision.sectorKey} embedded />
          : <EarlyAccessPage featureKey={decision.featureKey} embedded />}
      </Suspense>
    );
  } else if (decision.action === 'upgrade') {
    const target = decision.sectorKey ? `sector=${encodeURIComponent(decision.sectorKey)}` : `feature=${encodeURIComponent(decision.featureKey)}`;
    content = <Navigate to={`/upgrade?${target}`} replace />;
  }
  else if (decision.action === 'home') content = <Navigate to="/" replace />;

  return (
    <>
      {access?.previewAs ? <PreviewAsBanner previewAs={access.previewAs} onExit={() => access.setPreviewAs(null)} /> : null}
      {content}
    </>
  );
}

function PreviewAsBanner({ previewAs, onExit }) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      className="sticky top-0 z-[60] flex flex-wrap items-center justify-center gap-3 border-b border-orange-700 bg-solid-orange px-4 py-2 text-sm font-medium text-on-solid"
      data-testid="preview-as-banner"
    >
      <span>{t('accessControl.preview.banner', { audience: t(`accessControl.audience.${previewAs}`) })}</span>
      <button
        type="button"
        onClick={onExit}
        className="rounded-md border border-white/70 px-2.5 py-0.5 text-xs font-semibold hover:bg-veil/15"
      >
        {t('accessControl.preview.exit')}
      </button>
    </div>
  );
}
