import { MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isLiveLocationActive, locationMapUrl } from './msgComposerUtils';

/**
 * Slice C (msg 25): location card inside a bubble. Static pins link out to
 * OpenStreetMap; live pins show a live badge with the expiry time and a
 * stop action for the sender.
 */
export default function LocationMessageCard({ metadata, isOwn = false, onStop }) {
  const { t } = useTranslation();
  const location = metadata?.location;
  if (!location) return null;
  const live = isLiveLocationActive(metadata);
  const url = locationMapUrl(location.latitude, location.longitude);
  const liveUntil = location.liveUntil ? new Date(location.liveUntil) : null;
  return (
    <span className="msg-location-card">
      <span className="msg-location-card-icon" aria-hidden>
        <MapPin size={18} />
      </span>
      <span className="msg-location-card-body">
        <strong>{location.label || t('msgComposer.locationShared')}</strong>
        <span className="msg-location-coords">
          {Number(location.latitude).toFixed(5)}, {Number(location.longitude).toFixed(5)}
        </span>
        {live && liveUntil && (
          <span className="msg-location-live">
            {t('msgComposer.locationLiveUntil', {
              time: liveUntil.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            })}
          </span>
        )}
        {location.live && !live && (
          <span className="msg-location-expired">{t('msgComposer.locationLiveEnded')}</span>
        )}
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" data-track-private>
            {t('msgComposer.locationOpenMap')}
          </a>
        )}
        {isOwn && live && onStop && (
          <button type="button" className="msg-location-stop" onClick={onStop} data-track-private>
            {t('msgComposer.locationStopSharing')}
          </button>
        )}
      </span>
    </span>
  );
}
