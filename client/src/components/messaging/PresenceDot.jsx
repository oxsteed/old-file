import { useTranslation } from 'react-i18next';
import { lastSeenParts } from '../../utils/msgNotify';
import './MsgNotify.css';

// Slice H (item 71): online presence dot, with "last seen" text when the
// counterpart is offline. `presence` is one entry of the usePresence map:
// { online, lastSeenAt }. When presence is unknown entirely, nothing is
// rendered so the list never shows a misleading dot.
// Last-seen text on its own (thread header), without a second dot.
export function LastSeenText({ presence }) {
  const { t } = useTranslation();
  if (!presence || presence.online === true) return null;
  const parts = lastSeenParts(presence.lastSeenAt);
  if (!parts) return null;
  return (
    <span className="msg-notify-last-seen">
      {parts.unit === 'minutes' && t('msgNotify.lastSeenMinutes', { count: parts.value })}
      {parts.unit === 'hours' && t('msgNotify.lastSeenHours', { count: parts.value })}
      {parts.unit === 'days' && t('msgNotify.lastSeenDays', { count: parts.value })}
      {parts.unit === 'date' && t('msgNotify.lastSeenDate', { date: parts.value })}
    </span>
  );
}

export default function PresenceDot({ presence, showLastSeen = false }) {
  const { t } = useTranslation();

  if (!presence) return null;
  const online = presence.online === true;

  return (
    <span className="msg-notify-presence">
      <span
        className={`msg-notify-dot${online ? ' online' : ' offline'}`}
        role="status"
        aria-label={online ? t('msgNotify.online') : t('msgNotify.offline')}
        title={online ? t('msgNotify.online') : t('msgNotify.offline')}
      />
      {showLastSeen && !online ? <LastSeenText presence={presence} /> : null}
    </span>
  );
}
