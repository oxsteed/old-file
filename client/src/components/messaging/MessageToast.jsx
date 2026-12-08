import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { isMessageSoundEnabled } from '../../utils/msgNotify';
import './MsgNotify.css';

// Slice H (item 75): short WebAudio beep for new-message alerts. No audio
// asset, no autoplay of media: the beep only fires from a socket event
// handler after the user has interacted with the page, and only when the
// sound toggle is on (localStorage oxs:msg-sound, default on).
export function playMessageAlertSound() {
  if (!isMessageSoundEnabled()) return;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const context = new AudioContextClass();
    const playTone = (delaySeconds) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.value = 880;
      gain.gain.setValueAtTime(0.0001, context.currentTime + delaySeconds);
      gain.gain.exponentialRampToValueAtTime(0.12, context.currentTime + delaySeconds + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + delaySeconds + 0.16);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(context.currentTime + delaySeconds);
      oscillator.stop(context.currentTime + delaySeconds + 0.18);
    };
    playTone(0);
    playTone(0.22);
    oscillatorCleanup(context);
  } catch {
    // Sound is a nicety: never throw out of a socket handler.
  }
}

function oscillatorCleanup(context) {
  setTimeout(() => {
    try {
      if (context.state !== 'closed') void context.close();
    } catch { /* already closed */ }
  }, 1000);
}

// Slice H (item 80): new-message toast with a preview and a Reply shortcut,
// shown when the user is elsewhere on the page (a different conversation
// or the list). Each toast auto-dismisses after 8 seconds.
export default function MessageToast({ toasts = [], onReply, onDismiss }) {
  const { t } = useTranslation();

  if (!toasts.length) return null;

  return (
    <div className="msg-notify-toasts" role="status" aria-live="polite">
      {toasts.map((toastItem) => (
        <ToastCard
          key={toastItem.id}
          toastItem={toastItem}
          onReply={onReply}
          onDismiss={onDismiss}
        />
      ))}
    </div>
  );
}

function ToastCard({ toastItem, onReply, onDismiss }) {
  const { t } = useTranslation();

  useEffect(() => {
    const timer = setTimeout(() => onDismiss?.(toastItem.id), 8000);
    return () => clearTimeout(timer);
  }, [toastItem.id, onDismiss]);

  return (
    <article className="msg-notify-toast">
      <div className="msg-notify-toast-body">
        <p className="msg-notify-toast-sender">
          {t('msgNotify.newMessageFrom', { name: toastItem.senderName })}
        </p>
        <p className="msg-notify-toast-preview">{toastItem.preview}</p>
      </div>
      <div className="msg-notify-toast-actions">
        <button
          type="button"
          className="msg-notify-toast-reply"
          onClick={() => onReply?.(toastItem)} data-track-private
        >
          {t('msgNotify.reply')}
        </button>
        <button
          type="button"
          className="msg-notify-toast-close"
          onClick={() => onDismiss?.(toastItem.id)}
          aria-label={t('msgNotify.dismiss')} data-track-private
        >
          <X size={14} aria-hidden />
        </button>
      </div>
    </article>
  );
}
