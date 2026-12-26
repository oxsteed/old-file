import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

// C10 (D-1025, P2-10): a real admin 404. Unknown /admin/* URLs used to
// redirect silently to the dashboard, so a mistyped deep link looked like
// a successful load of the wrong page.
export default function AdminNotFound() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center justify-center px-8 py-24 text-center">
      <p className="text-6xl font-bold text-fg-gray dark:text-gray-700">404</p>
      <h1 className="mt-4 text-2xl font-bold text-gray-900 dark:text-white">{t('adminNotFound.title')}</h1>
      <p className="mt-2 max-w-md text-sm text-fg-gray dark:text-gray-400">{t('adminNotFound.message')}</p>
      <Link
        to="/admin/dashboard"
        className="mt-6 inline-flex items-center gap-2 rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover"
      >
        {t('adminNotFound.backToDashboard')}
      </Link>
    </div>
  );
}
