import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Image, Loader2, Mic, Paperclip, Send, Smile, Square, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { uploadMessageAttachment } from '../../api/chat';
import { toStoredAttachment, attachmentLabel, isImageAttachment } from '../../utils/messageAttachments';
import { formatRecordingTime, pickVoiceMimeType } from './msgMobileUtils';
import { triggerHaptic } from './mobileHaptics';
import './MsgMobile.css';

const MAX_CHARS = 4000;
const MAX_VOICE_SECONDS = 120;
const MIN_VOICE_SECONDS = 1;

// Fixed common-emoji grid (D-1553): no search here; full emoji and GIF
// search stay with items 21 and 24.
const COMMON_EMOJIS = [
  '😀', '😄', '😂', '🙂', '😉', '😍', '🤔', '😅',
  '👍', '👏', '🙏', '❤️', '🔥', '✅', '🎉', '💪',
  '📅', '📍', '💰', '🔧', '🏠', '🚗', '📷', '⏰',
  '👋', '🤝', '💡', '⭐', '⚠️', '👀', '🙌', '💬',
];

/**
 * Slice J, item 91: bottom-sheet composer on mobile. The attach, emoji,
 * and voice actions sit in a thumb-reachable bar at the bottom of the
 * sheet. On desktop this component is hidden by CSS and the standard
 * ConversationComposer shows instead; both bind the same draft (D-1552).
 */
export default function MobileComposerSheet({
  conversationId,
  value,
  onChange,
  onBlur,
  onSend,
  sending,
  starters = [],
  showStarters = false,
  quickReplies = [],
  // v2 slice 4: same persona job actions as the desktop composer.
  jobActions = [],
  onJobAction = null,
  placeholder,
  disabled = false,
  uploadAttachment = uploadMessageAttachment,
}) {
  const { t } = useTranslation();
  const [pendingAttachment, setPendingAttachment] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [showEmoji, setShowEmoji] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const fileInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const textareaRef = useRef(null);
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const recordingChunksRef = useRef([]);
  const recordingStartedAtRef = useRef(0);
  const recordingTimerRef = useRef(null);

  useEffect(() => () => {
    clearInterval(recordingTimerRef.current);
    try { mediaRecorderRef.current?.stop(); } catch { /* already stopped */ }
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const autoResize = (el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, expanded ? 320 : 160)}px`;
  };

  const handleChange = (event) => {
    onChange(event);
    autoResize(event.target);
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!conversationId) {
      toast.error(t('messages.attachNeedsConversation'));
      return;
    }
    setUploading(true);
    try {
      const meta = await uploadAttachment(conversationId, file);
      setPendingAttachment(toStoredAttachment(meta) || meta);
    } catch {
      toast.error(t('messages.attachUploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  const submit = () => {
    const trimmed = (value || '').trim();
    if (disabled || (!trimmed && !pendingAttachment) || sending || uploading || recording) return;
    // Haptic on send lives in useConversationChat (covers starters too).
    onSend({
      content: trimmed,
      attachments: pendingAttachment ? [pendingAttachment] : [],
    });
    setPendingAttachment(null);
    setShowEmoji(false);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.focus();
    }
  };

  const insertEmoji = (emoji) => {
    if (disabled) return;
    const el = textareaRef.current;
    const current = value || '';
    const start = el ? el.selectionStart ?? current.length : current.length;
    const end = el ? el.selectionEnd ?? current.length : current.length;
    const next = `${current.slice(0, start)}${emoji}${current.slice(end)}`;
    onChange({ target: { value: next } });
    if (el) {
      el.focus();
      const caret = start + emoji.length;
      requestAnimationFrame(() => {
        try { el.setSelectionRange(caret, caret); } catch { /* ignore */ }
        autoResize(el);
      });
    }
  };

  const insertQuickReply = (text) => {
    if (disabled || sending || uploading) return;
    const current = value || '';
    const next = current.trim() ? `${current.trimEnd()} ${text}` : text;
    onChange({ target: { value: next } });
    if (textareaRef.current) {
      textareaRef.current.focus();
      setTimeout(() => autoResize(textareaRef.current), 0);
    }
  };

  const stopRecordingTracks = () => {
    mediaStreamRef.current?.getTracks().forEach((track) => track.stop());
    mediaStreamRef.current = null;
    mediaRecorderRef.current = null;
    clearInterval(recordingTimerRef.current);
    setRecording(false);
    setRecordingSeconds(0);
  };

  const startRecording = async () => {
    if (disabled || recording || !conversationId) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error(t('msgMobile.voiceNotSupported'));
      return;
    }
    const picked = pickVoiceMimeType(
      (mimeType) => MediaRecorder.isTypeSupported(mimeType),
    );
    if (!picked) {
      toast.error(t('msgMobile.voiceNotSupported'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      recordingChunksRef.current = [];
      const recorder = new MediaRecorder(stream, { mimeType: picked.mimeType });
      recorder.ondataavailable = (event) => {
        if (event.data?.size) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = async () => {
        const seconds = (Date.now() - recordingStartedAtRef.current) / 1000;
        const chunks = recordingChunksRef.current;
        stopRecordingTracks();
        if (seconds < MIN_VOICE_SECONDS || chunks.length === 0) {
          toast.error(t('msgMobile.voiceTooShort'));
          return;
        }
        const blob = new Blob(chunks, { type: picked.mimeType });
        const file = new File([blob], `voice-note.${picked.extension}`, { type: picked.mimeType });
        setUploading(true);
        try {
          const meta = await uploadAttachment(conversationId, file);
          setPendingAttachment(toStoredAttachment(meta) || meta);
          toast.success(t('msgMobile.voiceNote'));
        } catch {
          toast.error(t('messages.attachUploadFailed'));
        } finally {
          setUploading(false);
        }
      };
      mediaRecorderRef.current = recorder;
      recordingStartedAtRef.current = Date.now();
      recorder.start();
      setRecording(true);
      setRecordingSeconds(0);
      triggerHaptic('send');
      recordingTimerRef.current = setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordingStartedAtRef.current) / 1000);
        setRecordingSeconds(elapsed);
        if (elapsed >= MAX_VOICE_SECONDS) {
          try { recorder.stop(); } catch { /* already stopped */ }
        }
      }, 500);
    } catch {
      toast.error(t('msgMobile.voiceNotSupported'));
    }
  };

  const stopRecording = () => {
    try { mediaRecorderRef.current?.stop(); } catch { /* already stopped */ }
  };

  const cancelRecording = () => {
    recordingChunksRef.current = [];
    recordingStartedAtRef.current = 0;
    try {
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.onstop = null;
        recorder.stop();
      }
    } catch { /* already stopped */ }
    stopRecordingTracks();
  };

  const remaining = MAX_CHARS - (value || '').length;
  const canSend = !disabled
    && Boolean((value || '').trim() || pendingAttachment)
    && !sending && !uploading && !recording;

  return (
    <div className={`msg-mobile-sheet${expanded ? ' msg-mobile-sheet--expanded' : ''}`} aria-label={t('msgMobile.composerSheet')}>
      <div className="msg-mobile-sheet-header">
        <div className="msg-mobile-sheet-handle" aria-hidden="true" />
        <button
          type="button"
          className="msg-mobile-sheet-expand"
          onClick={() => setExpanded((value) => !value)}
          aria-expanded={expanded}
          aria-label={expanded ? t('msgMobile.collapseComposer') : t('msgMobile.expandComposer')}
          title={expanded ? t('msgMobile.collapseComposer') : t('msgMobile.expandComposer')}
          data-track="ui.4aa71a6c2b.13"
        >
          {expanded ? <ChevronDown size={20} /> : <ChevronUp size={20} />}
        </button>
      </div>
      {showStarters && starters.length > 0 && (
        <div className="messages-starters" aria-label={t('messages.starters.title')}>
          <p>{t('messages.starters.title')}</p>
          <div>
            {starters.map((starter) => (
              <button
                key={starter}
                type="button"
                onClick={() => onSend({ content: starter, attachments: [] })}
              data-track="ui.4aa71a6c2b.1">
                {starter}
              </button>
            ))}
          </div>
        </div>
      )}

      {expanded && jobActions.length > 0 && !disabled && (
        <div className="messages-quick-replies messages-job-actions" role="group" aria-label={t('messages.quickReplies.title')}>
          {jobActions.map((action, index) => (
            <button
              key={action.id}
              type="button"
              className={`messages-quick-reply${index === 0 ? ' messages-quick-reply--primary' : ''}`}
              onClick={() => onJobAction?.(action.id)}
            data-track-private>
              {action.label}
            </button>
          ))}
        </div>
      )}

      {expanded && quickReplies.length > 0 && !disabled && (
        <div className="messages-quick-replies" role="group" aria-label={t('messages.quickReplies.title')}>
          {quickReplies.map((reply, index) => (
            <button
              key={`${index}-${reply}`}
              type="button"
              className="messages-quick-reply"
              onClick={() => insertQuickReply(reply)}
            data-track="ui.4aa71a6c2b.2">
              {reply}
            </button>
          ))}
        </div>
      )}

      {pendingAttachment && (
        <div className="messages-pending-attachment">
          {isImageAttachment(pendingAttachment) ? (
            <img src={pendingAttachment.url} alt={attachmentLabel(pendingAttachment)} />
          ) : (
            <Paperclip size={16} aria-hidden />
          )}
          <span>{attachmentLabel(pendingAttachment)}</span>
          <button
            type="button"
            onClick={() => setPendingAttachment(null)}
            aria-label={t('common.remove')}
          data-track="ui.4aa71a6c2b.3">
            <X size={14} />
          </button>
        </div>
      )}

      {showEmoji && !recording && (
        <div className="msg-emoji-grid" role="group" aria-label={t('msgMobile.emojiPicker')}>
          {COMMON_EMOJIS.map((emoji) => (
            <button key={emoji} type="button" onClick={() => insertEmoji(emoji)} aria-label={emoji} data-track="ui.4aa71a6c2b.12">
              {emoji}
            </button>
          ))}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.doc,.docx"
        className="hidden"
        onChange={handleFileChange}
        aria-hidden="true"
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
        aria-hidden="true"
      />

      {recording ? (
        <div className="msg-voice-recording" role="status" aria-label={t('msgMobile.recording')}>
          <span className="msg-voice-dot" aria-hidden="true" />
          <span>{t('msgMobile.recording')} {formatRecordingTime(recordingSeconds)}</span>
          <button type="button" onClick={cancelRecording} aria-label={t('msgMobile.cancelRecording')} data-track="ui.4aa71a6c2b.5">
            <X size={16} aria-hidden />
            {t('msgMobile.cancelRecording')}
          </button>
          <button
            type="button"
            className="msg-voice-stop"
            onClick={stopRecording}
            aria-label={t('msgMobile.stopRecording')}
           data-track="ui.4aa71a6c2b.6">
            <Square size={16} aria-hidden />
            {t('msgMobile.sendVoiceNote')}
          </button>
        </div>
      ) : (
        <form
          className="messages-composer-row msg-mobile-sheet-row"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        data-track="ui.4aa71a6c2b.4">
        <div className="msg-mobile-action-bar" role="group" aria-label={t('msgMobile.composerSheet')}>
          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            disabled={disabled || uploading || recording || !conversationId}
            aria-label={t('msgMobile.attachPhoto')}
            title={t('msgMobile.attachPhoto')}
          data-track="ui.4aa71a6c2b.8">
            {uploading ? <Loader2 size={20} className="animate-spin" /> : <Image size={20} />}
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled || uploading || recording || !conversationId}
            aria-label={t('msgMobile.attachFile')}
            title={t('msgMobile.attachFile')}
          data-track="ui.4aa71a6c2b.9">
            <Paperclip size={20} />
          </button>
          <button
            type="button"
            className={showEmoji ? 'on' : ''}
            onClick={() => setShowEmoji((value) => !value)}
            disabled={disabled || recording}
            aria-label={t('msgMobile.emojiPicker')}
            aria-pressed={showEmoji}
            title={t('msgMobile.emojiPicker')}
          data-track="ui.4aa71a6c2b.10">
            <Smile size={20} />
          </button>
          <button
            type="button"
            onClick={startRecording}
            disabled={disabled || uploading || recording || !conversationId}
            aria-label={t('msgMobile.startRecording')}
            title={t('msgMobile.startRecording')}
           data-track="ui.4aa71a6c2b.11">
            <Mic size={20} />
          </button>
          <span className="msg-mobile-action-hint">
            {remaining < 500 && (
              <span className={remaining < 0 ? 'over' : ''}>
                {t('messages.characterCount', { count: remaining })}
              </span>
            )}
          </span>
        </div>
          <textarea
            ref={textareaRef}
            value={value}
            onChange={handleChange}
            onKeyDown={handleKeyDown}
            onBlur={onBlur}
            placeholder={placeholder}
            maxLength={MAX_CHARS}
            rows={1}
            disabled={disabled}
            aria-label={t('messages.messageInput')}
            aria-multiline="true"
          />
          <button type="submit" disabled={!canSend} aria-label={t('messages.sendMessage')} data-track="ui.4aa71a6c2b.7">
            {sending || uploading ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
          </button>
        </form>
      )}

    </div>
  );
}
