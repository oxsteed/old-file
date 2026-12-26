import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, Check, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import useNotifications from '../../hooks/useNotifications';
import { openNotificationDestination } from '../../shared/notificationDestinations.js';

const ICONS = {
  new_bid: '🎯',
  bid_accepted: '✅',
  job_started: '🔨',
  job_completed: '🏁',
  payment_released: '💰',
  payout_deposited: '🏦',
  new_review: '⭐',
  dispute_update: '⚠️',
  new_job_nearby: '📍',
  onboarding_complete: '🎉',
  media_reply: '💬',
  media_like: '❤️',
};

function notificationTime(value, language) {
  if (!value) return '';
  try {
    const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
    const absolute = Math.abs(seconds);
    const unit = absolute < 60 ? 'second' : absolute < 3600 ? 'minute' : absolute < 86400 ? 'hour' : 'day';
    const divisor = unit === 'second' ? 1 : unit === 'minute' ? 60 : unit === 'hour' ? 3600 : 86400;
    return new Intl.RelativeTimeFormat(language || 'en', { numeric: 'auto' }).format(Math.round(seconds / divisor), unit);
  } catch {
    return '';
  }
}

export default function MediaNotificationsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const {
    notifications,
    loading,
    error,
    markAsRead,
    markAsReadOrThrow,
    markAllAsRead,
    refresh,
  } = useNotifications('media');
  const mediaNotifications = notifications || [];
  // One unread rule (D-2197/D-2743): is_read === false, the same
  // predicate the server count uses. read_at is not consulted.
  const mediaUnread = mediaNotifications.filter((item) => item.is_read === false).length;
  const [markFailed, setMarkFailed] = React.useState(false);

  return (
    <div className="media-activity-page media-notifications-page">
      <header className="media-activity-header">
        <div>
          <p className="media-page-kicker"><Bell size={14} aria-hidden="true" />{t('media.notifications.kicker')}</p>
          <h1>{t('media.shell.notifications')}</h1>
          <p>{t('media.notifications.description')}</p>
        </div>
        <button
          type="button"
          className="media-icon-button"
          onClick={refresh}
          disabled={loading}
          aria-label={t('media.notifications.refresh')} data-track="ui.5c2c9cae6c.1"
        >
          <RefreshCw size={18} aria-hidden="true" />
        </button>
      </header>

      {markFailed && <p role="alert">{t('notificationPanel.markReadFailed')}</p>}
      <div className="media-activity-toolbar">
        {!loading && !error && <span className="media-activity-count">
          {t('media.notifications.unread', { count: mediaUnread })}
        </span>}
        {!loading && !error && mediaUnread > 0 && (
          <button type="button" className="media-text-button" onClick={markAllAsRead} data-track="ui.5c2c9cae6c.2">
            <Check size={15} aria-hidden="true" />
            {t('media.notifications.markAllRead')}
          </button>
        )}
      </div>

      {loading ? (
        <div className="media-activity-empty" role="status"><p>{t('media.notifications.loading')}</p></div>
      ) : error ? <div className="media-error" role="alert"><p>{t('common.errorLoading')}</p><button type="button" onClick={refresh} data-track="ui.5c2c9cae6c.4">{t('common.retry')}</button></div> : mediaNotifications.length === 0 ? (
        <div className="media-activity-empty">
          <span className="media-activity-empty-icon" aria-hidden="true"><Bell size={27} /></span>
          <h2>{t('media.notifications.emptyHeading')}</h2>
          <p>{t('media.notifications.emptyDescription')}</p>
        </div>
      ) : (
        <div className="media-notification-list" role="list">
          {mediaNotifications.map((notification) => {
            const unread = notification.is_read === false;
            const bodyId = `media-notification-body-${notification.id}`;
            const activateNotification = async () => {
              // D-2743: confirm the mark before opening, same as the
              // bell; a failure keeps the row unread and says so.
              setMarkFailed(false);
              if (unread) {
                try { await (markAsReadOrThrow || markAsRead)(notification.id); }
                catch { setMarkFailed(true); return; }
              }
              openNotificationDestination(notification.action_url, { navigate });
            };
            return (
              <div
                key={notification.id}
                role="listitem"
              >
                <button
                  type="button"
                  className={`media-notification-row${unread ? ' unread' : ''}`}
                  aria-label={notification.title}
                  aria-describedby={notification.body ? bodyId : undefined}
                  onClick={activateNotification} data-track="ui.5c2c9cae6c.3"
                >
                  <span className="media-notification-icon" aria-hidden="true">
                    {ICONS[notification.type] || '🔔'}
                  </span>
                  <span className="media-notification-body">
                    <span className="media-notification-title">{notification.title}</span>
                    {notification.body && <span className="media-notification-description" id={bodyId}>{notification.body}</span>}
                    <time dateTime={notification.created_at}>{notificationTime(notification.created_at, i18n.language)}</time>
                  </span>
                  {unread && <span className="media-notification-dot" aria-label={t('media.notifications.unreadLabel')} />}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
