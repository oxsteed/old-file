import { useState } from 'react';
import { MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { LIVE_LOCATION_MINUTES, locationMessageText } from './msgComposerUtils';

/**
 * Slice C (msg 25): location sharing. Sends a static pin, or a live pin
 * that the open thread keeps updating until its window ends (D-1478).
 * Uses the browser geolocation API; nothing is sent until the user picks
 * a mode and confirms.
 */
export default function LocationShare({ disabled = false, onShare }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState('static');
  const [minutes, setMinutes] = useState(30);
  const [label, setLabel] = useState('');
  const [error, setError] = useState(null);
  const [locating, setLocating] = useState(false);

  const share = () => {
    if (disabled || locating) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setError(t('msgComposer.locationUnsupported'));
      return;
    }
    setError(null);
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setLocating(false);
        const live = mode === 'live';
        onShare?.({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          label: locationMessageText({ live, label }),
          live,
          liveUntil: live ? new Date(Date.now() + minutes * 60 * 1000).toISOString() : null,
        });
        setOpen(false);
        setLabel('');
      },
      () => {
        setLocating(false);
        setError(t('msgComposer.locationDenied'));
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  };

  return (
    <span className="msg-location-share">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        disabled={disabled}
        aria-label={t('msgComposer.locationShare')}
        title={t('msgComposer.locationShare')}
        aria-expanded={open} data-track="ui.fabb2c1f2e.1"
      >
        <MapPin size={16} aria-hidden />
      </button>
      {open && (
        <span className="msg-composer-popover" role="dialog" aria-label={t('msgComposer.locationShare')}>
          <span className="msg-composer-popover-head">
            <strong>{t('msgComposer.locationShare')}</strong>
            <button type="button" onClick={() => setOpen(false)} aria-label={t('common.close')} data-track="ui.fabb2c1f2e.2">
              ×
            </button>
          </span>
          <label className="msg-composer-field">
            <span>{t('msgComposer.locationLabel')}</span>
            <input
              type="text"
              value={label}
              maxLength={200}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={t('msgComposer.locationLabelPlaceholder')}
            />
          </label>
          <span className="msg-composer-radio-row" role="radiogroup" aria-label={t('msgComposer.locationMode')}>
            <label>
              <input
                type="radio"
                name="msg-location-mode"
                checked={mode === 'static'}
                onChange={() => setMode('static')} data-track="ui.fabb2c1f2e.3"
              />
              {t('msgComposer.locationStatic')}
            </label>
            <label>
              <input
                type="radio"
                name="msg-location-mode"
                checked={mode === 'live'}
                onChange={() => setMode('live')} data-track="ui.fabb2c1f2e.4"
              />
              {t('msgComposer.locationLive')}
            </label>
          </span>
          {mode === 'live' && (
            <label className="msg-composer-field">
              <span>{t('msgComposer.locationLiveFor')}</span>
              <select value={minutes} onChange={(event) => setMinutes(Number(event.target.value))}>
                {LIVE_LOCATION_MINUTES.map((value) => (
                  <option key={value} value={value}>
                    {t('msgComposer.locationMinutes', { count: value })}
                  </option>
                ))}
              </select>
            </label>
          )}
          {error && <span className="msg-voice-error" role="alert">{error}</span>}
          <button
            type="button"
            className="msg-composer-primary-button"
            onClick={share}
            disabled={locating} data-track="ui.fabb2c1f2e.5"
          >
            {locating ? t('msgComposer.locationLocating') : t('msgComposer.locationSend')}
          </button>
        </span>
      )}
    </span>
  );
}
