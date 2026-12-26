import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { resolveTrustCheckStates } from '../../utils/profileStudio';

/**
 * TrustChecksCard (Slice B, mockup Visibility panel)
 *
 * Renders the ID / background-check rows from the real /me flags. Member
 * since is deliberately not shown: the auth user object carries no join
 * date, and a date must not be fabricated (see D-1207).
 */
export default function TrustChecksCard({ idVerified = false, bgChecked = false }) {
  const { t } = useTranslation();
  const checks = resolveTrustCheckStates({
    isIdentityVerified: idVerified,
    isBackgroundChecked: bgChecked,
  });

  return (
    <div className="mb-5 rounded-xl border border-line-gray-800 bg-surf-gray-900/60 p-4">
      <p className="text-sm font-semibold text-fg-white mb-3">{t('profileStudio.trustTitle')}</p>
      <ul className="space-y-2 text-sm">
        <li className="flex items-center justify-between gap-3">
          <span className="text-fg-gray">
            {checks.id === 'verified'
              ? t('profileStudio.trustIdVerified')
              : t('profileStudio.trustIdNotVerified')}
          </span>
          {checks.id === 'verified' ? (
            <span className="font-semibold text-fg-emerald-muted" aria-label={t('profileStudio.trustIdVerified')}>✓</span>
          ) : (
            <Link to="/verify-identity" data-track="ui.a2689a9b2f.1" className="font-semibold text-fg-orange-muted underline hover:text-fg-orange">
              {t('helperDashboard.verifyId')}
            </Link>
          )}
        </li>
        <li className="flex items-center justify-between gap-3">
          <span className="text-fg-gray">
            {checks.background === 'verified'
              ? t('profileStudio.trustBgChecked')
              : t('profileStudio.trustBgPending')}
          </span>
          <span className={`font-semibold ${checks.background === 'verified' ? 'text-fg-emerald-muted' : 'text-fg-amber-muted'}`}>
            {checks.background === 'verified' ? '✓' : '…'}
          </span>
        </li>
      </ul>
    </div>
  );
}
