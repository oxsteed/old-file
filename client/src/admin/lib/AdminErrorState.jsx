import { AlertCircle, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * AdminErrorState — error panel with a retry button.
 *
 * Use instead of rendering an empty list/queue when a fetch fails, so
 * staff never mistake an outage for "all clear".
 *
 * Props:
 *  - title: string (optional)
 *  - message: string (optional, defaults to a generic load-failure line)
 *  - onRetry(): void (optional — hides the button when absent)
 */
export default function AdminErrorState({ title, message, onRetry }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-lg border border-red-900/60 bg-red-500/12 p-6 text-center">
      <AlertCircle size={28} className="mx-auto text-fg-red-muted" />
      {title && <h3 className="mt-2 text-base font-semibold text-fg-white">{title}</h3>}
      <p className="mt-1 text-sm text-fg-gray">
        {message || t('common.failedToLoad')}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium text-on-solid bg-solid-blue hover:bg-solid-blue-hover" data-track-private
        >
          <RefreshCw size={15} />
          {t('common.retry')}
        </button>
      )}
    </div>
  );
}
