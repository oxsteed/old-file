import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { BellOff, ChevronRight, Cloud, Contrast, Globe, Languages, Mail, Monitor, Type, Wind, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { TRANSLATE_LANGUAGES } from './messageKeyboardNav';
import NotificationSettingsPanel from './NotificationSettingsPanel';
import './MsgA11y.css';
import SectionLoadError from '../SectionLoadError';

const LEVELS = ['all', 'mentions', 'none'];
const MODES = ['off', 'incoming', 'all'];
const REQUEST_OPTIONS = { timeout: 15000 };
const validTranslation = (data) => {
  const prefs = data?.prefs;
  return prefs && TRANSLATE_LANGUAGES.some(({ code }) => code === prefs.targetLanguage)
    && typeof prefs.translateAll === 'boolean' && (prefs.mode == null || MODES.includes(prefs.mode))
    ? prefs : null;
};
const validNotification = (data) => LEVELS.includes(data?.level)
  && typeof data.email_digest === 'boolean' ? data : null;

// The component using this hook is keyed by conversation kind/id. Never allow
// a late GET or mutation response from one dialog to update a different chat.
function useConfirmedPreference(path, method, parse, onConfirmed) {
  const [value, setValue] = useState(null);
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const active = useRef(false);
  const pending = useRef(false);
  const callback = useRef(onConfirmed);
  callback.current = onConfirmed;
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!path) return undefined;
    let cancelled = false;
    setError(false);
    setValue(null);
    api.get(path, REQUEST_OPTIONS).then(({ data }) => {
      if (cancelled) return;
      const confirmed = parse(data);
      if (!confirmed) { setError(true); return; }
      setValue(confirmed);
      callback.current?.(confirmed);
    }).catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [path, parse, retry]);

  const save = async (patch) => {
    if (!path || !value || error || pending.current) return;
    pending.current = true;
    setSaving(true);
    try {
      const { data } = await api[method](path, patch, REQUEST_OPTIONS);
      if (!active.current) return;
      const confirmed = parse(data);
      if (!confirmed) throw new Error('Unconfirmed preference');
      setValue(confirmed);
      callback.current?.(confirmed);
    } catch {
      // No optimistic mutation: the last confirmed value remains unchanged.
      // An uncertain failure requires a fresh read before another write.
      if (active.current) setError(true);
    } finally {
      pending.current = false;
      if (active.current) setSaving(false);
    }
  };
  return { value, error, saving, save, retry: () => setRetry((n) => n + 1) };
}

function Group({ title, scope, children }) {
  return <fieldset className="msg-a11y-settings-group">
    <legend><span>{title}</span><span className="msg-a11y-scope">{scope}</span></legend>
    <div className="msg-a11y-settings-card">{children}</div>
  </fieldset>;
}

function Toggle({ icon: Icon, label, hint, value, disabled, onChange }) {
  return <label className="msg-a11y-row msg-a11y-toggle">
    <Icon size={21} aria-hidden />
    <span className="msg-a11y-row-label">{label}{hint && <small>{hint}</small>}</span>
    <input type="checkbox" role="switch" checked={Boolean(value)} disabled={disabled}
      onChange={(event) => onChange(event.target.checked)} data-track-private />
    <span className="msg-a11y-switch" aria-hidden />
  </label>;
}

function SelectRow({ icon: Icon, label, value, options, disabled, onChange }) {
  return <label className="msg-a11y-row msg-a11y-select-row">
    <Icon size={21} aria-hidden /><span className="msg-a11y-row-label">{label}</span>
    <span className="msg-a11y-select-wrap">
      <select aria-label={label} className="msg-a11y-select" value={value || ''}
        disabled={disabled} onChange={(event) => onChange(event.target.value)} data-track-private>
        {!value && <option value="">—</option>}
        {options.map(({ value: optionValue, label: optionLabel }) => <option key={optionValue} value={optionValue}>{optionLabel}</option>)}
      </select>
      <ChevronRight size={16} aria-hidden />
    </span>
  </label>;
}

function PreferenceStatus({ preference, failureMessage, t }) {
  if (preference.error) return <div className="msg-a11y-preference-status">
    <p className="msg-a11y-settings-error" role="alert">{failureMessage}</p>
    <SectionLoadError compact onRetry={preference.retry} />
  </div>;
  if (!preference.value || preference.saving) return <p className="msg-a11y-preference-status" role="status">{t('common.loading')}</p>;
  return null;
}

export default function MessageSettingsPanel({ open = false, conversationId = null, conversationKind = 'regular', ...props }) {
  // Remount the scoped state only when opening or changing chat. The all-chat
  // display prefs remain in the workspace, not in this dialog.
  return open ? <SettingsContent key={`${conversationKind}:${conversationId || 'inbox'}`}
    conversationId={conversationId} conversationKind={conversationKind} {...props} /> : null;
}

function SettingsContent({
  onClose, conversationId, conversationKind, conversationName = '', avatarUrl = '', isOnline = false,
  isMuted = false, onMuteChange, showEmailDigest = true,
  showInboxNotifications = false, displayPrefs, onDisplayPrefsChange, displayPrefsError = false,
  displayPrefsLoading = false, onRetryDisplayPrefs = null, onTranslatePrefsChange, translateEnabled = false,
}) {
  const { t } = useTranslation();
  const id = useId();
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [muteSaving, setMuteSaving] = useState(false);
  const [muteError, setMuteError] = useState(false);
  const [displaySaving, setDisplaySaving] = useState(false);
  const [displayError, setDisplayError] = useState(false);
  const mutePending = useRef(false);
  const displayPending = useRef(false);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const guest = conversationKind === 'guest';
  const escaped = conversationId ? encodeURIComponent(conversationId) : '';
  const chatPath = escaped ? guest ? `/messages/guest-inquiries/${escaped}` : `/messages/conversations/${escaped}` : null;
  const method = guest ? 'patch' : 'put';
  const translation = useConfirmedPreference(chatPath && `${chatPath}/translate-prefs`, method, validTranslation, onTranslatePrefsChange);
  const notification = useConfirmedPreference(chatPath && (guest
    ? `${chatPath}/notification-prefs`
    : `/messages/notify/conversations/${escaped}/prefs`), method, validNotification);
  const busy = translation.saving || notification.saving || muteSaving || displaySaving;
  const close = () => { if (!busy && !mutePending.current && !displayPending.current) onClose?.(); };
  const dialogRef = useRef(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    const viewport = window.visualViewport;
    const fit = () => {
      if (viewport) Object.assign(dialog.style, {
        top: viewport.offsetTop + 'px', left: viewport.offsetLeft + 'px',
        width: viewport.width + 'px', height: viewport.height + 'px',
      });
    };
    dialog.showModal();
    fit();
    viewport?.addEventListener('resize', fit);
    viewport?.addEventListener('scroll', fit);
    return () => {
      viewport?.removeEventListener('resize', fit);
      viewport?.removeEventListener('scroll', fit);
      dialog.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  const saveMute = async (next) => {
    if (!onMuteChange || mutePending.current) return;
    mutePending.current = true;
    setMuteSaving(true);
    setMuteError(false);
    try {
      const confirmed = await onMuteChange(next);
      if ((typeof confirmed === 'boolean' ? confirmed : confirmed?.muted) !== next) throw new Error('Mute rejected');
    } catch {
      if (active.current) setMuteError(true);
    } finally {
      mutePending.current = false;
      if (active.current) setMuteSaving(false);
    }
  };
  const saveDisplay = async (key, next) => {
    if (!onDisplayPrefsChange || displayPending.current || displayPrefsLoading || displayPrefsError) return;
    displayPending.current = true;
    setDisplaySaving(true);
    setDisplayError(false);
    try {
      const confirmed = await onDisplayPrefsChange({ [key]: next });
      if (confirmed === false) throw new Error('Display preference rejected');
    } catch {
      if (active.current) setDisplayError(true);
    } finally {
      displayPending.current = false;
      if (active.current) setDisplaySaving(false);
    }
  };
  // Native modal makes the background inert; explicit wrapping also keeps
  // keyboard focus inside when a browser would otherwise move to its chrome.
  const handleDialogKey = (event) => {
    event.stopPropagation();
    if (event.key !== 'Tab') return;
    const node = dialogRef.current;
    const controls = [...node.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href]')]
      .filter((el) => el.getClientRects().length && (el.type !== 'radio' || el.checked || !node.querySelector(`input[name="${el.name}"]:checked`)));
    if (!controls.length) { event.preventDefault(); return; }
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && (document.activeElement === first || !node.contains(document.activeElement))) {
      event.preventDefault(); last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !node.contains(document.activeElement))) {
      event.preventDefault(); first.focus();
    }
  };
  const prefs = displayPrefs || {};
  const translate = translation.value;
  const mode = translate?.mode ?? (translate ? (translate.translateAll ? 'all' : translateEnabled ? 'incoming' : 'off') : null);
  const thisChat = t('msgA11y.thisChat');
  const allChats = t('msgA11y.allChats');
  const initials = String(conversationName || '').trim().split(/\s+/).slice(0, 2).map((name) => Array.from(name)[0] || '').join('').toUpperCase();

  return <dialog ref={dialogRef} className="msg-a11y-settings-backdrop" aria-modal="true" aria-labelledby={`${id}-title`}
    onCancel={(event) => { event.preventDefault(); close(); }} onKeyDown={handleDialogKey}
    onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="msg-a11y-settings" aria-busy={busy}>
      <div className="msg-a11y-sheet-handle" aria-hidden />
      <div className="msg-a11y-settings-head">
        {conversationId && <span className={`msg-a11y-avatar${guest ? ' msg-a11y-avatar--guest' : ''}`} aria-hidden>
          {avatarUrl && !avatarFailed ? <img src={avatarUrl} alt="" onError={() => setAvatarFailed(true)} /> : initials || '?'}
          {isOnline && <span className="msg-a11y-online-dot" />}
        </span>}
        <div className="msg-a11y-settings-heading">
          <h2 id={`${id}-title`}>{t('msgA11y.settingsTitle')}</h2>
          {conversationId && <p>{conversationName && <>{conversationName} · </>}{guest ? t('msgA11y.guestConversation') : t('msgA11y.regularConversation')}</p>}
        </div>
        <button type="button" className="msg-a11y-settings-close" onClick={close}
          disabled={busy} aria-label={t('common.close')} data-track-private><X size={22} aria-hidden /></button>
      </div>

      {conversationId && <>
        <Group title={t('msgNotify.notifications')} scope={thisChat}>
          <Toggle icon={BellOff} label={t('msgNotify.muteNotifications')} value={isMuted}
            disabled={!onMuteChange || muteSaving} onChange={saveMute} />
          {muteError && <p className="msg-a11y-preference-status msg-a11y-settings-error" role="alert">{t('msgNotify.saveFailed')}</p>}
          <SelectRow icon={Monitor} label={t('msgNotify.desktopAlerts')} value={notification.value?.level}
            disabled={!notification.value || notification.saving || notification.error}
            options={LEVELS.map((level) => ({ value: level, label: t(level === 'all' ? 'msgNotify.allActivity' : level === 'mentions' ? 'msgNotify.levelMentions' : 'msgNotify.levelNone') }))}
            onChange={(level) => notification.save({ level })} />
          {showEmailDigest && <Toggle icon={Mail} label={t('msgNotify.emailDigestTitle')} hint={t('msgNotify.emailDigestHour')}
            value={notification.value?.email_digest} disabled={!notification.value || notification.saving || notification.error}
            onChange={(email_digest) => notification.save({ email_digest })} />}
          <PreferenceStatus preference={notification} failureMessage={t('msgNotify.saveFailed')} t={t} />
        </Group>

        <Group title={t('msgA11y.translateTitle')} scope={thisChat}>
          <div className="msg-a11y-mode">
            <div className="msg-a11y-row"><Languages size={21} aria-hidden /><span className="msg-a11y-row-label">{t('msgA11y.autoTranslate')}</span></div>
            <div className="msg-a11y-segments" role="radiogroup" aria-label={t('msgA11y.autoTranslate')}>
              {MODES.map((value, i) => <label key={value} className="msg-a11y-segment">
                <input type="radio" name={`${id}-mode`} checked={mode === value} value={value}
                  disabled={!translate || translation.saving || translation.error}
                  onChange={() => translation.save({ mode: value })} data-track-private />
                <span>{t(['msgA11y.translateOff', 'msgA11y.translateIncoming', 'msgA11y.translateEntire'][i])}</span>
              </label>)}
            </div>
          </div>
          <SelectRow icon={Globe} label={t('msgA11y.translateTo')} value={translate?.targetLanguage}
            disabled={!translate || translation.saving || translation.error}
            options={TRANSLATE_LANGUAGES.map(({ code, labelKey }) => ({ value: code, label: t(labelKey) }))}
            onChange={(targetLanguage) => translation.save({ targetLanguage })} />
          <PreferenceStatus preference={translation} failureMessage={t('msgA11y.translatePrefsFailed')} t={t} />
        </Group>
      </>}

      {showInboxNotifications && <Group title={t('msgNotify.inboxSettings')} scope={allChats}>
        <NotificationSettingsPanel mode="inbox" embedded />
      </Group>}

      <Group title={t('msgA11y.displayAccessibility')} scope={allChats}>
        {[[Type, 'largerText', 'msgA11y.largerText'], [Contrast, 'highContrastBubbles', 'msgA11y.highContrast'], [Wind, 'reducedMotion', 'msgA11y.reducedMotion']].map(([icon, key, labelKey]) =>
          <Toggle key={key} icon={icon} label={t(labelKey)} value={prefs[key]}
            disabled={!onDisplayPrefsChange || displayPrefsError || displayPrefsLoading || displaySaving}
            onChange={(next) => saveDisplay(key, next)} />)}
        {displayPrefsError || displayError ? <SectionLoadError compact onRetry={() => {
          setDisplayError(false); onRetryDisplayPrefs?.();
        }} /> : null}
        {displayPrefsLoading || displaySaving ? <p className="msg-a11y-preference-status" role="status">{t('common.loading')}</p> : null}
      </Group>
      <p className="msg-a11y-settings-sync"><Cloud size={19} aria-hidden />{t('msgA11y.displaySync')}</p>
    </section>
  </dialog>;
}
