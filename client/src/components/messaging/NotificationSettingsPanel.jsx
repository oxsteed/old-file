import { useEffect, useRef, useState } from 'react';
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
import SectionLoadError from '../SectionLoadError';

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
export default function NotificationSettingsPanel({ mode = 'conversation', conversationId = null, onClose, embedded = false }) {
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
  const [loadError, setLoadError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const active = useRef(false);
  const pending = useRef(false);
  const confirmedDnd = useRef(null);
  const confirmedAway = useRef(null);
  const requestOptions = { timeout: 15000 };
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);


  useEffect(() => {
    let cancelled = false;
    setLoaded(false);
    setSaveError(false);
    (async () => {
      try {
        if (isConversation && conversationId) {
          const { data } = await api.get(`/messages/notify/conversations/${conversationId}/prefs`, requestOptions);
          if (cancelled) return;
          if (!['all', 'mentions', 'none'].includes(data?.level) || typeof data?.email_digest !== 'boolean') throw Error('Unconfirmed preferences');
          setLevel(data.level);
          setEmailDigest(data.email_digest);
        } else {
          const settle = (promise) => promise
            .then((value) => ({ value, error: false }))
            .catch(() => ({ value: null, error: true }));
          const [dndSettled, awaySettled] = await Promise.all([
            settle(api.get('/messages/notify/dnd', requestOptions)),
            settle(api.get('/messages/notify/away', requestOptions)),
          ]);
          if (cancelled) return;
          setLoadError(dndSettled.error || awaySettled.error);
          const dndValue = dndSettled.value?.data;
          const awayValue = awaySettled.value?.data;
          if (typeof dndValue?.enabled === 'boolean') { confirmedDnd.current = dndValue; setDnd(dndValue); }
          else setLoadError(true);
          if (typeof awayValue?.away === 'boolean') { confirmedAway.current = awayValue; setAway(awayValue); }
          else setLoadError(true);
          return;
        }
        if (!cancelled) setLoadError(false);
      } catch {
        // D-3142: unknown notification state is named in the panel and
        // its controls stay blocked; defaults never pose as saved.
        if (!cancelled) setLoadError(true);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, [isConversation, conversationId, t, retry]);

  const save = async (path, body, accept, rollback) => {
    if (pending.current || loadError || saveError || !loaded) return;
    pending.current = true;
    setSaving(true);
    setSaveError(false);
    try {
      const { data } = await api.put(path, body, requestOptions);
      if (active.current && !accept(data)) throw Error('Unconfirmed preferences');
    } catch {
      if (active.current) {
        rollback?.();
        setSaveError(true);
        toast.error(t('msgNotify.saveFailed'));
      }
    } finally {
      pending.current = false;
      if (active.current) setSaving(false);
    }
  };
  const savePrefs = (nextLevel, nextDigest) => save(
    `/messages/notify/conversations/${conversationId}/prefs`,
    { ...(nextLevel !== level && { level: nextLevel }), ...(nextDigest !== emailDigest && { email_digest: nextDigest }) },
    (data) => {
      if (!['all', 'mentions', 'none'].includes(data?.level) || typeof data?.email_digest !== 'boolean') return false;
      setLevel(data.level); setEmailDigest(data.email_digest); return true;
    },
  );
  const saveDnd = (next) => save('/messages/notify/dnd', next, (data) => {
    if (typeof data?.enabled !== 'boolean') return false;
    confirmedDnd.current = data; setDnd(data); return true;
  }, () => { if (confirmedDnd.current) setDnd(confirmedDnd.current); });
  const saveAway = (next) => save('/messages/notify/away', { away: next.away, message: next.message }, (data) => {
    if (typeof data?.away !== 'boolean') return false;
    confirmedAway.current = data; setAway(data); return true;
  }, () => { if (confirmedAway.current) setAway(confirmedAway.current); });

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    setMessageSoundEnabled(next);
    try {
      localStorage.setItem(MSG_SOUND_STORAGE_KEY, next ? 'on' : 'off');
    } catch { /* storage unavailable */ }
  };

  return (
    <section className={`msg-notify-panel${embedded ? ' msg-notify-panel--embedded' : ''}`} aria-label={t('msgNotify.notifications')}>
      {!embedded && (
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
      )}

      {loadError || saveError ? <SectionLoadError compact onRetry={() => { setLoaded(false); setRetry((n) => n + 1); }} /> : null}
      {saving && <p role="status" className="msg-notify-panel-loading">{t('common.loading')}</p>}
      {!loaded ? (
        <p className="msg-notify-panel-loading">{t('common.loading')}</p>
      ) : loadError && isConversation ? null : isConversation ? (
        <div className="msg-notify-panel-body">
          <fieldset className="msg-notify-fieldset" disabled={saving || saveError}>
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
              disabled={saving || saveError}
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

          <fieldset className="msg-notify-fieldset" disabled={loadError || saving || saveError}>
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

          <fieldset className="msg-notify-fieldset" disabled={loadError || saving || saveError}>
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
