import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Bell, Moon, Volume2, VolumeX, X } from 'lucide-react';
import api from '../../api/axios';
import {
  MSG_SOUND_STORAGE_KEY,
  isMessageSoundEnabled,
  setMessageSoundEnabled,
} from '../../utils/msgNotify';
import './MsgNotify.css';

const TIMEZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Port-au-Prince',
  'UTC',
];

// Slice H (items 73-77): notification settings.
// - mode="conversation": per-conversation desktop level (All / Mentions
//   only / None) plus the 1-hour email digest toggle.
// - mode="inbox": message-page sound toggle, do-not-disturb schedule with
//   away auto-reply, and the provider away auto-reply.
export default function NotificationSettingsPanel({ mode = 'conversation', conversationId = null, onClose }) {
  const { t } = useTranslation();
  const isConversation = mode === 'conversation';

  const [level, setLevel] = useState('all');
  const [emailDigest, setEmailDigest] = useState(false);
  const [soundOn, setSoundOn] = useState(() => isMessageSoundEnabled());
  const [dnd, setDnd] = useState({
    enabled: false,
    start_time: '22:00',
    end_time: '08:00',
    timezone: 'America/New_York',
    auto_reply_enabled: false,
    auto_reply_text: '',
  });
  const [away, setAway] = useState({ away: false, message: '' });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (isConversation && conversationId) {
          const { data } = await api.get(`/messages/notify/conversations/${conversationId}/prefs`);
          if (cancelled) return;
          setLevel(data?.level || 'all');
          setEmailDigest(Boolean(data?.email_digest));
        } else {
          const [dndRes, awayRes] = await Promise.all([
            api.get('/messages/notify/dnd'),
            api.get('/messages/notify/away'),
          ]);
          if (cancelled) return;
          if (dndRes.data) setDnd((prev) => ({ ...prev, ...dndRes.data }));
          if (awayRes.data) setAway({ away: Boolean(awayRes.data.away), message: awayRes.data.message || '' });
        }
      } catch {
        if (!cancelled) toast.error(t('msgNotify.loadFailed'));
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [isConversation, conversationId, t]);

  const savePrefs = async (nextLevel, nextDigest) => {
    setLevel(nextLevel);
    setEmailDigest(nextDigest);
    try {
      await api.put(`/messages/notify/conversations/${conversationId}/prefs`, {
        level: nextLevel,
        email_digest: nextDigest,
      });
    } catch (err) {
      toast.error(err.response?.data?.error || t('msgNotify.saveFailed'));
    }
  };

  const saveDnd = async (next) => {
    setDnd(next);
    try {
      await api.put('/messages/notify/dnd', next);
    } catch (err) {
      toast.error(err.response?.data?.error || t('msgNotify.saveFailed'));
    }
  };

  const saveAway = async (next) => {
    setAway(next);
    try {
      await api.put('/messages/notify/away', {
        away: next.away,
        message: next.message,
      });
    } catch (err) {
      toast.error(err.response?.data?.error || t('msgNotify.saveFailed'));
    }
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setMessageSoundEnabled(next);
    try {
      localStorage.setItem(MSG_SOUND_STORAGE_KEY, next ? 'on' : 'off');
    } catch { /* storage unavailable */ }
  };

  return (
    <section className="msg-notify-panel" aria-label={t('msgNotify.notifications')}>
      <header className="msg-notify-panel-head">
        <h2>
          <Bell size={16} aria-hidden />
          {isConversation ? t('msgNotify.conversationNotifications') : t('msgNotify.inboxSettings')}
        </h2>
        {onClose ? (
          <button type="button" onClick={onClose} aria-label={t('msgNotify.dismiss')} data-track="ui.453a852546.1">
            <X size={16} aria-hidden />
          </button>
        ) : null}
      </header>

      {!loaded ? (
        <p className="msg-notify-panel-loading">{t('common.loading')}</p>
      ) : isConversation ? (
        <div className="msg-notify-panel-body">
          <fieldset className="msg-notify-fieldset">
            <legend>{t('msgNotify.desktopNotifications')}</legend>
            {['all', 'mentions', 'none'].map((option) => (
              <label key={option} className="msg-notify-radio">
                <input
                  type="radio"
                  name={`msg-notify-level-${conversationId}`}
                  value={option}
                  checked={level === option}
                  onChange={() => savePrefs(option, emailDigest)} data-track="ui.453a852546.2"
                />
                <span>
                  {option === 'all' && t('msgNotify.levelAll')}
                  {option === 'mentions' && t('msgNotify.levelMentions')}
                  {option === 'none' && t('msgNotify.levelNone')}
                </span>
              </label>
            ))}
          </fieldset>
          <label className="msg-notify-check">
            <input
              type="checkbox"
              checked={emailDigest}
              onChange={(event) => savePrefs(level, event.target.checked)} data-track="ui.453a852546.3"
            />
            <span>
              {t('msgNotify.emailDigest')}
              <small>{t('msgNotify.emailDigestHint')}</small>
            </span>
          </label>
        </div>
      ) : (
        <div className="msg-notify-panel-body">
          <button
            type="button"
            className="msg-notify-sound-toggle"
            onClick={toggleSound}
            aria-pressed={soundOn} data-track="ui.453a852546.4"
          >
            {soundOn ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />}
            {soundOn ? t('msgNotify.soundOn') : t('msgNotify.soundOff')}
          </button>

          <fieldset className="msg-notify-fieldset">
            <legend>
              <Moon size={14} aria-hidden />
              {t('msgNotify.dnd')}
            </legend>
            <label className="msg-notify-check">
              <input
                type="checkbox"
                checked={dnd.enabled}
                onChange={(event) => saveDnd({ ...dnd, enabled: event.target.checked })} data-track="ui.453a852546.5"
              />
              <span>{t('msgNotify.dndEnabled')}</span>
            </label>
            <div className="msg-notify-time-row">
              <label>
                {t('msgNotify.dndStart')}
                <input
                  type="time"
                  value={dnd.start_time}
                  disabled={!dnd.enabled}
                  onChange={(event) => saveDnd({ ...dnd, start_time: event.target.value })}
                />
              </label>
              <label>
                {t('msgNotify.dndEnd')}
                <input
                  type="time"
                  value={dnd.end_time}
                  disabled={!dnd.enabled}
                  onChange={(event) => saveDnd({ ...dnd, end_time: event.target.value })}
                />
              </label>
              <label>
                {t('msgNotify.dndTimezone')}
                <select
                  value={dnd.timezone}
                  disabled={!dnd.enabled}
                  onChange={(event) => saveDnd({ ...dnd, timezone: event.target.value })}
                >
                  {TIMEZONES.map((zone) => (
                    <option key={zone} value={zone}>{zone.replace('America/', '').replace(/_/g, ' ')}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="msg-notify-check">
              <input
                type="checkbox"
                checked={dnd.auto_reply_enabled}
                disabled={!dnd.enabled}
                onChange={(event) => saveDnd({ ...dnd, auto_reply_enabled: event.target.checked })} data-track="ui.453a852546.6"
              />
              <span>{t('msgNotify.dndAutoReply')}</span>
            </label>
            {dnd.enabled && dnd.auto_reply_enabled ? (
              <label className="msg-notify-text-label">
                {t('msgNotify.dndAutoReplyText')}
                <textarea
                  rows={2}
                  value={dnd.auto_reply_text}
                  placeholder={t('msgNotify.dndAutoReplyPlaceholder')}
                  onChange={(event) => setDnd((prev) => ({ ...prev, auto_reply_text: event.target.value }))}
                  onBlur={() => saveDnd(dnd)}
                />
              </label>
            ) : null}
          </fieldset>

          <fieldset className="msg-notify-fieldset">
            <legend>{t('msgNotify.away')}</legend>
            <label className="msg-notify-check">
              <input
                type="checkbox"
                checked={away.away}
                onChange={(event) => saveAway({
                  away: event.target.checked,
                  message: event.target.checked && !away.message ? t('msgNotify.awayDefaultMessage') : away.message,
                })} data-track="ui.453a852546.7"
              />
              <span>{t('msgNotify.awayEnabled')}</span>
            </label>
            <p className="msg-notify-hint">{t('msgNotify.awayHint')}</p>
            {away.away ? (
              <label className="msg-notify-text-label">
                {t('msgNotify.awayMessage')}
                <textarea
                  rows={2}
                  value={away.message}
                  placeholder={t('msgNotify.awayMessagePlaceholder')}
                  onChange={(event) => setAway((prev) => ({ ...prev, message: event.target.value }))}
                  onBlur={() => saveAway(away)}
                />
              </label>
            ) : null}
          </fieldset>
        </div>
      )}
    </section>
  );
}
