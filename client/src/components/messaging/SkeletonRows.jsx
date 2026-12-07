import { useTranslation } from 'react-i18next';
import './MsgMobile.css';

/**
 * Slice J, item 95: skeleton rows for the conversation list while the
 * first page loads, instead of a full-page spinner. Pure placeholder
 * chrome: avatar circle, name line, preview line, and time slot.
 */
export default function SkeletonRows({ count = 6, label = null }) {
  const { t } = useTranslation();
  const rows = Array.from({ length: Math.max(count, 1) }, (_, index) => index);
  return (
    <div
      className="msg-skeleton-list"
      role="status"
      aria-label={label || t('common.loading')}
      aria-busy="true"
    >
      {rows.map((index) => (
        <div key={index} className="msg-skeleton-row" aria-hidden="true">
          <span className="msg-skeleton-avatar" />
          <span className="msg-skeleton-main">
            <span className="msg-skeleton-line msg-skeleton-line-name" />
            <span className="msg-skeleton-line msg-skeleton-line-preview" />
          </span>
          <span className="msg-skeleton-time" />
        </div>
      ))}
      <span className="msg-sr-only">{t('common.loading')}</span>
    </div>
  );
}
