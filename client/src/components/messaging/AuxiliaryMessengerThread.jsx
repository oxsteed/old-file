/**
 * Lightweight inbox-aligned thread chrome for satellites (careers,
 * disputes, tool-rental escalations) that keep their own APIs and flows.
 */
import { Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import './MsgThread.css';
import './MsgComposer.css';

export function formatAuxiliaryThreadTime(ts, locale) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString(locale || undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AuxiliaryThreadDaySeparator({ label }) {
  return (
    <div className="msg-date-separator" role="separator">
      <span>{label}</span>
    </div>
  );
}

export function AuxiliaryThreadBubble({
  mine = false,
  children,
  time,
  locale,
  senderLabel = null,
  badge = null,
  messageId = undefined,
}) {
  return (
    <div data-career-message-id={messageId} className={`messages-bubble-wrap ${mine ? 'mine' : 'theirs'}`}>
      {senderLabel && !mine ? (
        <p className="messages-aux-sender">
          {senderLabel}
          {badge ? <span className="messages-aux-badge">{badge}</span> : null}
        </p>
      ) : null}
      <div className={`messages-bubble ${mine ? 'mine' : 'theirs'}`}>{children}</div>
      {time ? (
        <div className="messages-bubble-meta">
          <time dateTime={time}>{formatAuxiliaryThreadTime(time, locale)}</time>
        </div>
      ) : null}
    </div>
  );
}

export function AuxiliaryThreadPanel({
  className = '',
  titleId = undefined,
  title = undefined,
  subtitle = undefined,
  loadEarlier = undefined,
  loadEarlierLabel = undefined,
  loadingEarlier = false,
  children,
  footer = undefined,
  scrollMinHeight = undefined,
  scrollRef = undefined,
}) {
  return (
    <section
      className={`messages-aux-thread messages-panel ${className}`.trim()}
      aria-labelledby={titleId}
    >
      {title ? (
        <header className="messages-aux-thread-head">
          <h3 id={titleId}>{title}</h3>
          {subtitle ? <p className="messages-aux-thread-sub">{subtitle}</p> : null}
        </header>
      ) : null}
      {loadEarlier ? (
        <button
          type="button"
          className="messages-aux-load-earlier"
          disabled={loadingEarlier}
          onClick={loadEarlier}
          data-track-private
        >
          {loadEarlierLabel}
        </button>
      ) : null}
      <div
        ref={scrollRef}
        className="messages-thread-scroll messages-aux-thread-scroll"
        style={scrollMinHeight ? { minHeight: scrollMinHeight } : undefined}
      >
        {children}
      </div>
      {footer}
    </section>
  );
}

export function AuxiliaryThreadComposer({
  value,
  onChange,
  onSubmit,
  sending = false,
  disabled = false,
  placeholder = undefined,
  sendLabel = undefined,
  error = null,
  onRetry = undefined,
  maxLength = 4000,
  inputId = 'aux-thread-composer',
  multiline = false,
  canSubmit = null,
}) {
  const { t } = useTranslation();
  const label = sendLabel || t('messages.sendMessage');
  const submitOk = typeof canSubmit === 'function'
    ? canSubmit()
    : Boolean(String(value || '').trim());
  const Input = multiline ? 'textarea' : 'input';
  return (
    <form
      className="messages-composer-host messages-aux-composer"
      onSubmit={onSubmit}
      data-track-private
    >
      <Input
        id={inputId}
        className="messages-aux-composer-input"
        value={value}
        onChange={onChange}
        maxLength={maxLength}
        disabled={disabled || sending}
        placeholder={placeholder}
        {...(multiline ? { rows: 3 } : { type: 'text' })}
      />
      <button
        type="submit"
        className="messages-aux-composer-send"
        disabled={sending || disabled || !submitOk}
        aria-label={label}
      >
        <Send size={16} aria-hidden="true" />
      </button>
      {error ? (
        <div className="messages-aux-composer-error" role="alert">
          <span>{error}</span>
          {onRetry ? (
            <button type="button" className="messages-aux-composer-retry" onClick={onRetry}>
              {t('messages.retry')}
            </button>
          ) : null}
        </div>
      ) : null}
    </form>
  );
}