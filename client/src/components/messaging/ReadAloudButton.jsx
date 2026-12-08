import { useEffect, useRef, useState } from 'react';
import { Volume2, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * Slice I (item 89): text-to-speech "read message aloud" action for bubbles.
 * Uses the browser SpeechSynthesis API only; no server audio, no network
 * call. Unsupported browsers get a disabled button, never an error toast.
 * Reading stops when the component unmounts or the user taps Stop.
 */
export default function ReadAloudButton({ text, lang }) {
  const { t } = useTranslation();
  const [speaking, setSpeaking] = useState(false);
  const supported = typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && typeof window.speechSynthesis?.speak === 'function';
  const utteranceRef = useRef(null);

  useEffect(() => () => {
    try {
      if (speaking) window.speechSynthesis.cancel();
    } catch { /* ignore */ }
  }, [speaking]);

  const stop = () => {
    try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    setSpeaking(false);
  };

  const readAloud = () => {
    if (!supported) return;
    const plain = String(text || '').replace(/\s+/g, ' ').trim();
    if (!plain) return;
    try { window.speechSynthesis.cancel(); } catch { /* ignore */ }
    const utterance = new SpeechSynthesisUtterance(plain);
    if (lang) utterance.lang = lang;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    utteranceRef.current = utterance;
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  };

  if (speaking) {
    return (
      <button
        type="button"
        className="messages-bubble-action-btn msg-a11y-read-aloud"
        onClick={stop}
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
      className="messages-bubble-action-btn msg-a11y-read-aloud"
      onClick={readAloud}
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
