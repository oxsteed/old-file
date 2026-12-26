import { useEffect, useState } from 'react';
import { Volume2, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  getSpeakingId,
  readAloudSupported,
  startReadAloud,
  stopReadAloud,
  subscribeReadAloud,
} from './readAloudController';

/**
 * Read-aloud action for a message (Slice I, item 89), now a view on the
 * shared readAloudController: the speech state lives in the controller, so
 * starting a reading from the per-message context menu keeps playing after
 * the menu closes, and the same button shows Stop while this message is
 * the one speaking. Browser SpeechSynthesis only; unsupported browsers get
 * a disabled button, never an error toast.
 */
export default function ReadAloudButton({ id, text, lang, className = 'messages-bubble-action-btn msg-a11y-read-aloud' }) {
  const { t } = useTranslation();
  const [speakingId, setSpeakingId] = useState(getSpeakingId());
  const supported = readAloudSupported();
  const speaking = speakingId !== null && speakingId === id;

  useEffect(() => subscribeReadAloud(setSpeakingId), []);

  if (speaking) {
    return (
      <button
        type="button"
        className={className}
        onClick={stopReadAloud}
        aria-label={t('msgA11y.stopReading')}
        data-track-private
      >
        <Square size={12} aria-hidden />
        {t('msgA11y.stopReading')}
      </button>
    );
  }

  return (
    <button
      type="button"
      className={className}
      onClick={() => startReadAloud(id, text, lang)}
      disabled={!supported}
      aria-label={supported ? t('msgA11y.readAloud') : t('msgA11y.readAloudUnsupported')}
      title={supported ? t('msgA11y.readAloud') : t('msgA11y.readAloudUnsupported')}
      data-track-private
    >
      <Volume2 size={12} aria-hidden />
      {t('msgA11y.readAloud')}
    </button>
  );
}
