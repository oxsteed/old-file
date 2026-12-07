import { forwardRef, useImperativeHandle, useRef, useState } from 'react';
import { Image, Loader2, Paperclip, Send, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { uploadMessageAttachment } from '../../api/chat';
import { toStoredAttachment, attachmentLabel, isImageAttachment } from '../../utils/messageAttachments';
import {
  MSG_MEDIA_IMAGE_WARN_BYTES,
  MSG_MEDIA_UPLOAD_ERROR_KEYS,
  captionCheck,
  clientAttachmentCheck,
  formatFileSize,
  isCompressibleImage,
  needsSizeWarning,
  uploadErrorLocaleKey,
} from '../../utils/msgMedia';
import { compressImageFile } from '../../utils/msgMediaImage';
import './MsgMedia.css';

const MAX_CHARS = 4000;

const ConversationComposer = forwardRef(function ConversationComposer({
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
}, ref) {
  const { t } = useTranslation();
  const [pendingAttachment, setPendingAttachment] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [uploadName, setUploadName] = useState('');
  const [caption, setCaption] = useState('');
  // Slice D (item 37): a photo still over 5 MB after compression waits for
  // an explicit send-anyway before its upload starts.
  const [sizeWarning, setSizeWarning] = useState(null);
  const uploadAbortRef = useRef(null);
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
      textareaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }, 300);
  };

  const runUpload = async (file) => {
    const controller = new AbortController();
    uploadAbortRef.current = controller;
    setUploading(true);
    setUploadProgress(0);
    setUploadName(file.name || '');
    try {
      const meta = await uploadAttachment(conversationId, file, {
        onUploadProgress: (event) => {
          if (event?.total) setUploadProgress(Math.round((event.loaded / event.total) * 100));
        },
        signal: controller.signal,
      });
      setPendingAttachment(toStoredAttachment(meta) || meta);
      setCaption('');
    } catch (error) {
      if (error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError') {
        toast(t('msgMedia.errors.uploadCancelled'));
      } else {
        toast.error(t(uploadErrorLocaleKey(error)));
      }
    } finally {
      setUploading(false);
      setUploadProgress(null);
      setUploadName('');
      uploadAbortRef.current = null;
    }
  };

  const attachFile = async (file) => {
    if (!file) return;
    if (uploading) {
      toast.error(t('msgMedia.errors.uploadInProgress'));
      return;
    }
    if (pendingAttachment) {
      toast.error(t('msgMedia.errors.onlyOnePending'));
      return;
    }
    if (!conversationId) {
      toast.error(t('messages.attachNeedsConversation'));
      return;
    }
    // Slice D (item 40): refuse blocked types and oversize files locally
    // with a specific notice instead of a round trip and a generic failure.
    const check = clientAttachmentCheck(file);
    if (!check.ok) {
      toast.error(t(MSG_MEDIA_UPLOAD_ERROR_KEYS[check.code] || 'msgMedia.errors.uploadFailed'));
      return;
    }
    // Slice D (item 37): compress large photos before upload.
    let fileToUpload = file;
    let compressed = false;
    if (isCompressibleImage(file) && file.size > MSG_MEDIA_IMAGE_WARN_BYTES) {
      const result = await compressImageFile(file);
      if (result.compressed) {
        fileToUpload = result.file;
        compressed = true;
      }
    }
    if (needsSizeWarning(fileToUpload)) {
      setSizeWarning({ file: fileToUpload, originalSize: file.size, compressed });
      return;
    }
    await runUpload(fileToUpload);
  };

  // Slice D (item 35): the thread calls this when files are dropped onto it.
  useImperativeHandle(ref, () => ({
    attachFiles: async (files) => {
      const list = Array.from(files || []);
      if (!list.length) return;
      if (list.length > 1) toast.error(t('msgMedia.errors.onlyOnePending'));
      await attachFile(list[0]);
    },
  }));

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    await attachFile(file);
  };

  const cancelUpload = () => {
    uploadAbortRef.current?.abort();
  };

  const submit = () => {
    const trimmed = (value || '').trim();
    if (disabled || (!trimmed && !pendingAttachment) || sending || uploading) return;
    const captionResult = captionCheck(caption);
    if (!captionResult.ok) {
      toast.error(t('msgMedia.errors.captionTooLong'));
      return;
    }
    // Slice D (item 39): the caption travels on the attachment itself.
    const attachments = pendingAttachment
      ? [{ ...pendingAttachment, caption: caption.trim() || undefined }]
      : [];
    onSend({
      content: trimmed,
      attachments,
    });
    setPendingAttachment(null);
    setCaption('');
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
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
    <div className="messages-composer">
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

      {sizeWarning && (
        <div className="msg-media-size-warning" role="alert">
          <p>
            {sizeWarning.compressed
              ? t('msgMedia.sizeWarning.stillLarge', { size: formatFileSize(sizeWarning.file.size) })
              : t('msgMedia.sizeWarning.largePhoto', { size: formatFileSize(sizeWarning.originalSize) })}
          </p>
          <div className="msg-media-size-warning-actions">
            <button
              type="button"
              className="primary"
              onClick={() => {
                const file = sizeWarning.file;
                setSizeWarning(null);
                runUpload(file);
              }}
            >
              {t('msgMedia.sizeWarning.sendAnyway')}
            </button>
            <button type="button" onClick={() => setSizeWarning(null)}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}

      {uploading && (
        <div className="msg-media-upload" role="status" aria-label={t('msgMedia.upload.uploading', { name: uploadName })}>
          <div className="msg-media-upload-row">
            <span>{uploadName}</span>
            <progress max="100" value={uploadProgress ?? 0}>
              {uploadProgress ?? 0}
              %
            </progress>
            <span>
              {uploadProgress ?? 0}
              %
            </span>
            <button type="button" onClick={cancelUpload}>
              <X size={14} aria-hidden />
              {t('msgMedia.upload.cancel')}
            </button>
          </div>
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
          {pendingAttachment.size ? <span>{formatFileSize(pendingAttachment.size)}</span> : null}
          <button
            type="button"
            onClick={() => { setPendingAttachment(null); setCaption(''); }}
            aria-label={t('common.remove')} data-track="ui.ed6bf3c432.3"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {pendingAttachment && isImageAttachment(pendingAttachment) && (
        <input
          type="text"
          className="msg-media-caption-input"
          value={caption}
          maxLength={500}
          onChange={(event) => setCaption(event.target.value)}
          placeholder={t('msgMedia.caption.placeholder')}
          aria-label={t('msgMedia.caption.label')}
        />
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.doc,.docx,.mp4,.webm,.mov,.m4v,.3gp,.3g2"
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
});

export default ConversationComposer;
