import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../hooks/useAuth';

/**
 * H-8: helper work pages (My bids, Invoices, Clients) are open to a helper who
 * has not finished setup, but the API refuses their requests. Say so up front
 * instead of leaving a page that fails with no explanation.
 */
export default function HelperWorkNotice() {
  const { t } = useTranslation();
  const { hasHelperAccess, isHelperOnboardingComplete } = useAuth();
  const incomplete = Boolean(hasHelperAccess) && !isHelperOnboardingComplete;
  if (!incomplete) return null;
  return (
        <div role="status" className="mx-auto mt-4 max-w-5xl rounded-2xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-4 text-[var(--color-text)]">
          <h2 className="text-base font-semibold">{t('helperWorkNotice.title')}</h2>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">{t('helperWorkNotice.body')}</p>
          <Link to="/helper-dashboard" className="ox-btn ox-btn-primary ox-btn-sm mt-3 inline-flex">{t('helperWorkNotice.cta')}</Link>
        </div>
  );
}
