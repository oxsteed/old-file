import { isImeComposing } from '../../utils/keyboardInput.js';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Image, Loader2, Paperclip, Send, Smile, X, Zap } from 'lucide-react';
import toast from 'react-hot-toast';
import { uploadMessageAttachment } from '../../api/chat';
import { toStoredAttachment, attachmentLabel, isImageAttachment } from '../../utils/messageAttachments';
import { MSG_MEDIA_FILE_PICKER_ACCEPT, clientAttachmentCheck, uploadErrorLocaleKey } from '../../utils/msgMedia';
import VoiceRecorder from './VoiceRecorder';
import { voiceNoteFileName } from './msgComposerUtils';
import { triggerHaptic } from './mobileHaptics';
import './MsgMobile.css';

const MAX_CHARS = 4000;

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
  quickReplyLabels = {},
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
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(true);
  const quickRepliesId = useId();
  const showQuickTray = quickReplies.length > 0 && !disabled;
  const [voiceState, setVoiceState] = useState('idle');
  const voiceBusy = voiceState !== 'idle';
  const fileInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const textareaRef = useRef(null);
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const uploadControllerRef = useRef(null);
  useEffect(() => {
    setPendingAttachment(null);
    setUploading(false);
    setVoiceState('idle');
    setQuickRepliesOpen(true);
    setExpanded(false);
    return () => {
      uploadControllerRef.current?.abort();
      uploadControllerRef.current = null;
    };
  }, [conversationId]);

  const autoResize = (el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, expanded ? 320 : 160)}px`;
  };

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || el.getBoundingClientRect().height === 0) return;
    autoResize(el);
  }, [placeholder, expanded, conversationId]);

  const handleChange = (event) => {
    onChange(event);
    autoResize(event.target);
  };

  const handleKeyDown = (event) => {
    if (isImeComposing(event)) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  const uploadFile = async (file, { signal, durationSeconds } = {}) => {
    if (!conversationId || signal?.aborted || uploadControllerRef.current) return false;
    const requestedConversationId = conversationId;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    uploadControllerRef.current = controller;
    setUploading(true);
    try {
      const meta = await uploadAttachment(requestedConversationId, file, { signal: controller.signal });
      if (conversationIdRef.current !== requestedConversationId || controller.signal.aborted) return false;
      const stored = toStoredAttachment(meta);
      if (!stored) throw new Error('upload_not_confirmed');
      setPendingAttachment(durationSeconds ? { ...stored, durationSeconds } : stored);
      return true;
    } catch {
      if (conversationIdRef.current === requestedConversationId && !controller.signal.aborted) {
        toast.error(t('messages.attachUploadFailed'));
      }
      return false;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (uploadControllerRef.current === controller) {
        uploadControllerRef.current = null;
        setUploading(false);
      }
    }
  };

  const handleFileChange = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const check=clientAttachmentCheck(file);
    if(!check.ok){toast.error(t(uploadErrorLocaleKey(check)));return;}
    if (!conversationId) {
      toast.error(t('messages.attachNeedsConversation'));
      return;
    }
    void uploadFile(file);
  };

  const handleVoiceAttach = (blob, durationSeconds, { signal, mimeType = 'video/webm', extension = 'webm' } = {}) => {
    const file = new File([blob], voiceNoteFileName(extension), { type: mimeType });
    return uploadFile(file, { signal, durationSeconds });
  };

  const submit = () => {
    const trimmed = (value || '').trim();
    if (disabled || (!trimmed && !pendingAttachment) || sending || uploading || voiceBusy) return;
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

  const remaining = MAX_CHARS - (value || '').length;
  const canSend = !disabled
    && Boolean((value || '').trim() || pendingAttachment)
    && !sending && !uploading && !voiceBusy;

  return (
    <div className={`msg-mobile-sheet${expanded ? ' msg-mobile-sheet--expanded' : ''}`} aria-label={t('msgMobile.composerSheet')}>
      {showQuickTray ? (
        <button
          type="button"
          className="msg-mobile-quick-disclosure"
          onClick={() => { const next = !quickRepliesOpen; setQuickRepliesOpen(next); setExpanded(next); }}
          aria-expanded={quickRepliesOpen}
          aria-controls={quickRepliesId}
          data-track-private
        >
          <Zap size={17} aria-hidden="true" />
          <span>{t('messages.quickReplies.title')}</span>
          {quickRepliesOpen ? <ChevronDown size={18} aria-hidden="true" /> : <ChevronUp size={18} aria-hidden="true" />}
        </button>
      ) : (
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
      )}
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

      <div id={quickRepliesId} className="msg-mobile-quick-tray" hidden={showQuickTray && !quickRepliesOpen}>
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

      {quickRepliesOpen && showQuickTray && (
        <div className="messages-quick-replies msg-mobile-quick-replies-v2" role="group" aria-label={t('messages.quickReplies.title')}>
          {quickReplies.filter(reply => !expanded || !jobActions.some(action => action.label === reply)).map((reply, index) => (
            <button
              key={`${index}-${reply}`}
              type="button"
              className="messages-quick-reply"
              onClick={() => insertQuickReply(reply)}
            data-track="ui.4aa71a6c2b.2">
              {quickReplyLabels[reply] || reply}
            </button>
          ))}
        </div>
      )}
      </div>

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

      {showEmoji && !voiceBusy && (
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
        accept={MSG_MEDIA_FILE_PICKER_ACCEPT}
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
            disabled={disabled || uploading || voiceBusy || !conversationId}
            aria-label={t('msgMobile.attachPhoto')}
            title={t('msgMobile.attachPhoto')}
          data-track="ui.4aa71a6c2b.8">
            {uploading ? <Loader2 size={20} className="animate-spin" /> : <Image size={20} />}
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={disabled || uploading || voiceBusy || !conversationId}
            aria-label={t('msgMobile.attachFile')}
            title={t('msgMobile.attachFile')}
          data-track="ui.4aa71a6c2b.9">
            <Paperclip size={20} />
          </button>
          <button
            type="button"
            className={showEmoji ? 'on' : ''}
            onClick={() => setShowEmoji((value) => !value)}
            disabled={disabled || voiceBusy}
            aria-label={t('msgMobile.emojiPicker')}
            aria-pressed={showEmoji}
            title={t('msgMobile.emojiPicker')}
          data-track="ui.4aa71a6c2b.10">
            <Smile size={20} />
          </button>
          <VoiceRecorder
            key={conversationId}
            disabled={disabled || sending || uploading || !conversationId}
            onAttach={handleVoiceAttach}
            onStateChange={setVoiceState}
            onRecordingStart={() => triggerHaptic('send')}
            minDurationSeconds={1}
          />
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

    </div>
  );
}
