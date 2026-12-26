import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { TRANSLATE_LANGUAGES } from './messageKeyboardNav';
import NotificationSettingsPanel from './NotificationSettingsPanel';
import './MsgA11y.css';
import SectionLoadError from '../SectionLoadError';

/**
 * Slice I (items 83, 84, 85): message settings panel.
 * Display prefs (larger text, high-contrast bubbles, reduced motion) are
 * server-persisted per user and controlled by the parent. Per-conversation
 * translate prefs (target language, translate-all) are loaded and saved
 * here for the open conversation.
 */
export default function MessageSettingsPanel({
  open = false,
  onClose,
  conversationId = null,
  showInboxNotifications = false,
  displayPrefs,
  onDisplayPrefsChange,
  displayPrefsError = false,
  onRetryDisplayPrefs = null,
  translatePrefs = null,
  onTranslatePrefsChange,
}) {
  const { t } = useTranslation();
  const [translate, setTranslate] = useState(translatePrefs || { targetLanguage: 'auto', translateAll: false });
  const [translateSaving, setTranslateSaving] = useState(false);
  const [translateError, setTranslateError] = useState('');
  const [translateLoadError, setTranslateLoadError] = useState(false);
  const [translateRetry, setTranslateRetry] = useState(0);

  useEffect(() => {
    if (!open || !conversationId) return undefined;
    let cancelled = false;
    setTranslateError('');
    api.get(`/messages/conversations/${conversationId}/translate-prefs`)
      .then(({ data }) => {
        if (!cancelled && data?.prefs) { setTranslate(data.prefs); setTranslateLoadError(false); }
      })
      .catch(() => { if (!cancelled) setTranslateLoadError(true); });
    return () => { cancelled = true; };
  }, [open, conversationId, t, translateRetry]);

  useEffect(() => {
    if (translatePrefs) setTranslate(translatePrefs);
  }, [translatePrefs]);

  // The panel is a dialog: Escape closes it, like the backdrop click.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const saveTranslate = async (next) => {
    const previous = translate;
    setTranslate(next);
    onTranslatePrefsChange?.(next);
    if (!conversationId) return;
    setTranslateSaving(true);
    setTranslateError('');
    try {
      const { data } = await api.put(`/messages/conversations/${conversationId}/translate-prefs`, next);
      if (data?.prefs) {
        setTranslate(data.prefs);
        onTranslatePrefsChange?.(data.prefs);
      }
    } catch {
      // D-2467: a failed save rolls back. Keeping the optimistic value
      // showed a language the server never stored.
      setTranslate(previous);
      onTranslatePrefsChange?.(previous);
      setTranslateError(t('msgA11y.translatePrefsFailed'));
    } finally {
      setTranslateSaving(false);
    }
  };

  const prefs = displayPrefs || {};
  const toggleDisplay = (key) => {
    onDisplayPrefsChange?.({ ...prefs, [key]: !prefs[key] });
  };

  return (
    <div
      className="msg-a11y-settings-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
    <section className="msg-a11y-settings" role="dialog" aria-modal="true" aria-label={t('msgA11y.settingsTitle')}>
      <div className="msg-a11y-settings-head">
        <h2>{t('msgA11y.settingsTitle')}</h2>
        <button
          type="button"
          className="msg-a11y-settings-close"
          onClick={onClose}
          aria-label={t('common.close')}
          data-track-private
        >
          <X size={16} aria-hidden />
        </button>
      </div>

      {showInboxNotifications && (
        <fieldset className="msg-a11y-settings-group">
          <legend>{t('msgNotify.notifications')}</legend>
          <NotificationSettingsPanel mode="inbox" embedded />
        </fieldset>
      )}

      <fieldset className="msg-a11y-settings-group">
        <legend>{t('msgA11y.displayTitle')}</legend>
        <label className="msg-a11y-toggle">
          <input
            type="checkbox"
            checked={Boolean(prefs.largerText)}
            disabled={displayPrefsError}
            onChange={() => toggleDisplay('largerText')} data-track-private
          />
          <span>{t('msgA11y.largerText')}</span>
        </label>
        <label className="msg-a11y-toggle">
          <input
            type="checkbox"
            checked={Boolean(prefs.highContrastBubbles)}
            disabled={displayPrefsError}
            onChange={() => toggleDisplay('highContrastBubbles')} data-track-private
          />
          <span>{t('msgA11y.highContrast')}</span>
        </label>
        <label className="msg-a11y-toggle">
          <input
            type="checkbox"
            checked={Boolean(prefs.reducedMotion)}
            disabled={displayPrefsError}
            onChange={() => toggleDisplay('reducedMotion')} data-track-private
          />
          <span>{t('msgA11y.reducedMotion')}</span>
        </label>
        <p className="msg-a11y-settings-hint">{t('msgA11y.displayHint')}</p>
        {displayPrefsError ? <SectionLoadError compact onRetry={onRetryDisplayPrefs} /> : null}
      </fieldset>

      {conversationId && (
        <fieldset className="msg-a11y-settings-group">
          <legend>{t('msgA11y.translateTitle')}</legend>
          <label className="msg-a11y-field" htmlFor="msg-a11y-translate-lang">
            {t('msgA11y.translateLanguage')}
          </label>
          <select
            id="msg-a11y-translate-lang"
            className="msg-a11y-select"
            value={translate.targetLanguage || 'auto'}
            disabled={translateSaving || translateLoadError}
            onChange={(event) => saveTranslate({ ...translate, targetLanguage: event.target.value })}
          >
            {TRANSLATE_LANGUAGES.map((entry) => (
              <option key={entry.code} value={entry.code}>{t(entry.labelKey)}</option>
            ))}
          </select>
          <label className="msg-a11y-toggle">
            <input
              type="checkbox"
              checked={Boolean(translate.translateAll)}
              disabled={translateSaving || translateLoadError}
              onChange={(event) => saveTranslate({ ...translate, translateAll: event.target.checked })} data-track-private
            />
            <span>{t('msgA11y.translateAll')}</span>
          </label>
          <p className="msg-a11y-settings-hint">{t('msgA11y.translateAllHint')}</p>
          {translateLoadError ? <SectionLoadError compact onRetry={() => setTranslateRetry((n) => n + 1)} /> : null}
          {translateError && <p className="msg-a11y-settings-error" role="alert">{translateError}</p>}
        </fieldset>
      )}
    </section>
    </div>
  );
}
