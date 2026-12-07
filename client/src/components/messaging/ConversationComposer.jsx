import { useRef, useState } from 'react';
import { Image, Loader2, Paperclip, Send, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { uploadMessageAttachment } from '../../api/chat';
import { toStoredAttachment, attachmentLabel, isImageAttachment } from '../../utils/messageAttachments';
import './MsgA11y.css';
import SafetyCheckBanner from './SafetyCheckBanner';
import { detectContactDetails, stripContactDetails } from './msgTrustUtils';

const MAX_CHARS = 4000;
const MAX_ALT_TEXT = 200;

export default function ConversationComposer({
  conversationId,
  value,
  onChange,
  onBlur,
  onSend,
  sending,
  inputRef,
  starters = [],
  showStarters = false,
  quickReplies = [],
  placeholder,
  disabled = false,
  uploadAttachment = uploadMessageAttachment,
  // Slice I (item 86): thread direction; 'rtl' for Arabic threads.
  dir = 'ltr',
  // Slice I (item 88): instant scroll when reduced motion is on.
  reducedMotion = false,
}) {
  const { t } = useTranslation();
  const [pendingAttachment, setPendingAttachment] = useState(null);
  // Slice I (item 90): screen-reader description for a pending image.
  const [altText, setAltText] = useState('');
  const [uploading, setUploading] = useState(false);
  // Slice F (item 57): pre-send safety check state. Holds the intercepted
  // draft until the sender picks "keep it in OxSteed" or "send anyway".
  const [safetyCheck, setSafetyCheck] = useState(null);
  const fileInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const textareaRef = inputRef;

  const autoResize = (el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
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

  const handleFocus = () => {
    setTimeout(() => {
      textareaRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' });
    }, 300);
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
      setAltText('');
    } catch {
      toast.error(t('messages.attachUploadFailed'));
    } finally {
      setUploading(false);
    }
  };

  const submit = () => {
    const trimmed = (value || '').trim();
    if (disabled || (!trimmed && !pendingAttachment) || sending || uploading) return;
    // While the safety check is open the banner owns the decision; Enter
    // does not silently send the intercepted draft.
    if (safetyCheck) return;
    const attachment = pendingAttachment
      ? { ...pendingAttachment, ...(altText.trim() && isImageAttachment(pendingAttachment) ? { altText: altText.trim().slice(0, MAX_ALT_TEXT) } : {}) }
      : null;
    // Slice F (item 57): intercept a phone number or street address before
    // it leaves the platform and offer the keep-it-in-OxSteed alternative.
    const detected = detectContactDetails(trimmed);
    if (detected.hasContactDetails) {
      setSafetyCheck({
        detected,
        content: trimmed,
        attachments: attachment ? [attachment] : [],
      });
      return;
    }
    onSend({
      content: trimmed,
      attachments: attachment ? [attachment] : [],
    });
    setPendingAttachment(null);
    setAltText('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const sendFromSafetyCheck = (keepInOxSteed) => {
    if (!safetyCheck) return;
    const content = keepInOxSteed
      ? stripContactDetails(safetyCheck.content)
      : safetyCheck.content;
    const attachments = safetyCheck.attachments || [];
    setSafetyCheck(null);
    setPendingAttachment(null);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    if (!content && attachments.length === 0) return;
    onSend({ content, attachments });
  };

  const insertQuickReply = (text) => {
    if (disabled || sending || uploading) return;
    const current = value || '';
    const next = current.trim() ? `${current.trimEnd()} ${text}` : text;
    // Reuse the controlled onChange path so drafts and the parent stay in sync.
    onChange({ target: { value: next } });
    if (textareaRef.current) {
      textareaRef.current.focus();
      setTimeout(() => autoResize(textareaRef.current), 0);
    }
  };

  const remaining = MAX_CHARS - (value || '').length;
  const canSend = !disabled && Boolean((value || '').trim() || pendingAttachment) && !sending && !uploading;

  return (
    <div className="messages-composer" dir={dir}>
      {showStarters && starters.length > 0 && (
        <div className="messages-starters" aria-label={t('messages.starters.title')}>
          <p>{t('messages.starters.title')}</p>
          <div>
            {starters.map((starter) => (
              <button
                key={starter}
                type="button"
                onClick={() => onSend({ content: starter, attachments: [] })} data-track="ui.ed6bf3c432.1"
              >
                {starter}
              </button>
            ))}
          </div>
        </div>
      )}

      {quickReplies.length > 0 && !disabled && (
        <div className="messages-quick-replies" role="group" aria-label={t('messages.quickReplies.title')}>
          {quickReplies.map((reply, index) => (
            <button
              key={`${index}-${reply}`}
              type="button"
              className="messages-quick-reply"
              onClick={() => insertQuickReply(reply)} data-track="ui.ed6bf3c432.2"
            >
              {reply}
            </button>
          ))}
        </div>
      )}

      {pendingAttachment && (
        <div className="messages-pending-attachment">
          {isImageAttachment(pendingAttachment) ? (
            <img src={pendingAttachment.url} alt={pendingAttachment.altText || attachmentLabel(pendingAttachment)} />
          ) : (
            <Paperclip size={16} aria-hidden />
          )}
          <span>{attachmentLabel(pendingAttachment)}</span>
          <button
            type="button"
            onClick={() => { setPendingAttachment(null); setAltText(''); }}
            aria-label={t('common.remove')} data-track="ui.ed6bf3c432.3"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {pendingAttachment && isImageAttachment(pendingAttachment) && (
        <div className="msg-a11y-alt-text-field">
          <label htmlFor="msg-a11y-alt-text">{t('msgA11y.altTextLabel')}</label>
          <input
            id="msg-a11y-alt-text"
            type="text"
            value={altText}
            maxLength={MAX_ALT_TEXT}
            onChange={(event) => setAltText(event.target.value)}
            placeholder={t('msgA11y.altTextPlaceholder')}
          />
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

      <div className="messages-composer-tools">
        <button
          type="button"
          onClick={() => imageInputRef.current?.click()}
          disabled={disabled || uploading || !conversationId}
          aria-label={t('messages.attachImage')}
          title={t('messages.attachImage')} data-track="ui.ed6bf3c432.4"
        >
          {uploading ? <Loader2 size={16} className="animate-spin" /> : <Image size={16} />}
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled || uploading || !conversationId}
          aria-label={t('messages.attachFile')}
          title={t('messages.attachFile')} data-track="ui.ed6bf3c432.5"
        >
          <Paperclip size={16} />
        </button>
        <span>{t('messages.shiftEnter')}</span>
        {remaining < 500 && (
          <span className={remaining < 0 ? 'over' : ''}>
            {t('messages.characterCount', { count: remaining })}
          </span>
        )}
      </div>

      {safetyCheck ? (
        <SafetyCheckBanner
          detected={safetyCheck.detected}
          onKeepInOxSteed={() => sendFromSafetyCheck(true)}
          onSendAnyway={() => sendFromSafetyCheck(false)}
          onCancel={() => setSafetyCheck(null)}
        />
      ) : null}

      <form
        className="messages-composer-row"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }} data-track="ui.ed6bf3c432.6"
      >
        <textarea
          ref={textareaRef}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={onBlur}
          onFocus={handleFocus}
          placeholder={placeholder}
          maxLength={MAX_CHARS}
          rows={1}
          disabled={disabled}
          aria-label={t('messages.messageInput')}
          aria-multiline="true"
        />
        <button type="submit" disabled={!canSend} aria-label={t('messages.sendMessage')} data-track="ui.ed6bf3c432.7">
          {sending || uploading ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
        </button>
      </form>
    </div>
  );
}
