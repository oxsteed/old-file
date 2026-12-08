import { useTranslation } from 'react-i18next';
import { formatVoiceDuration } from './msgComposerUtils';

/**
 * Slice C (msg 22): playback for a voice-note attachment inside a bubble.
 * The file is a WebM recording uploaded through the normal attachments
 * endpoint (D-1475); the audio element plays it directly.
 */
export default function VoiceNotePlayer({ src, durationSeconds, label }) {
  const { t } = useTranslation();
  if (!src) return null;
  return (
    <span className="msg-voice-note">
      <audio src={src} controls preload="metadata" aria-label={label || t('msgComposer.voiceNote')} />
      {Number.isFinite(durationSeconds) && (
        <span className="msg-voice-note-duration">{formatVoiceDuration(durationSeconds)}</span>
      )}
    </span>
  );
}
