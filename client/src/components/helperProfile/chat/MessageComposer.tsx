import { isImeComposing } from '../../../utils/keyboardInput.js';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Send, Paperclip, Image, X, Loader2, Plus } from 'lucide-react';
import { MSG_MEDIA_FILE_PICKER_ACCEPT, clientAttachmentCheck, uploadErrorLocaleKey } from '../../../utils/msgMedia';
import VoiceRecorder from '../../messaging/VoiceRecorder.jsx';
import { voiceNoteFileName } from '../../messaging/msgComposerUtils.js';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import type { ChatStatus } from '../../../types/helperProfile';

export interface AttachmentMeta {
  url: string;
  key: string | null;
  name: string;
  size: number;
  mimeType: string;
}

interface MessageComposerProps {
  status: ChatStatus;
  onSend: (text: string, attachment?: AttachmentMeta) => void;
  placeholder?: string;
  /** Hide attachment/emoji row for a lighter composer (e.g. guest profile chat) */
  compact?: boolean;
  roomy?: boolean;
  /** Extra hint above the textarea (e.g. guest flow: contact saved) */
  hint?: React.ReactNode;
  disabled?: boolean;
  sendLocked?: boolean;
  /** A closed dock must never keep a hidden microphone or preview active. */
  voiceEnabled?: boolean;
  /** conversationId needed for server-side upload; omit to disable upload */
  conversationId?: string | null;
  /** External ref to control textarea focus/scroll */
  textareaRef?: React.RefObject<HTMLTextAreaElement>;
  /** Deal tools revealed behind the composer + button (item 14). Empty hides the +. */
  dealTools?: Array<{ id: string; label: string; onSelect: () => void }>;
}

const DISABLED_STATUSES: ChatStatus[] = ['offline'];

const MessageComposer: React.FC<MessageComposerProps> = ({
  status,
  onSend,
  placeholder,
  compact = false,
  roomy = false,
  hint,
  disabled: disabledProp = false,
  sendLocked = false,
  voiceEnabled = true,
  conversationId,
  textareaRef: externalTextareaRef,
  dealTools = [],
}) => {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<AttachmentMeta | null>(null);
  const [uploading, setUploading] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const internalTextareaRef = useRef<HTMLTextAreaElement>(null);
  const textareaRef = externalTextareaRef || internalTextareaRef;
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const isDisabled = disabledProp || DISABLED_STATUSES.includes(status);
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const uploadControllerRef = useRef<AbortController | null>(null);
  useEffect(() => {
    setPendingAttachment(null);
    setUploading(false);
    return () => {
      uploadControllerRef.current?.abort();
      uploadControllerRef.current = null;
    };
  }, [conversationId]);

  const autoResize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, roomy ? 220 : 120)}px`;
  };

  useLayoutEffect(() => {
    autoResize();
  }, [placeholder, roomy, conversationId]);

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setText(e.target.value);
    autoResize();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeComposing(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };

  const handleFocus = () => {
    autoResize();
  };

  const uploadFile = async (file: File, signal?: AbortSignal): Promise<boolean> => {
    if (!conversationId || signal?.aborted || uploadControllerRef.current) return false;
    const requestedConversationId = conversationId;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    uploadControllerRef.current = controller;
    setUploading(true);
    try {
      const { uploadMessageAttachment } = await import('../../../api/chat');
      const meta = await uploadMessageAttachment(requestedConversationId, file, { signal: controller.signal });
      if (conversationIdRef.current !== requestedConversationId || controller.signal.aborted) return false;
      if (typeof meta?.url !== 'string' || !meta.url.trim() || typeof meta.mimeType !== 'string') {
        throw new Error('upload_not_confirmed');
      }
      setPendingAttachment(meta);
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

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const check=clientAttachmentCheck(file);
    if(!check.ok){toast.error(t(uploadErrorLocaleKey(check)));return;}
    void uploadFile(file);
  };

  const handleVoiceAttach = (blob: Blob, _duration: number, { signal, mimeType = 'video/webm', extension = 'webm' }: { signal?: AbortSignal; mimeType?: string; extension?: string } = {}) => {
    const file = new File([blob], voiceNoteFileName(extension), { type: mimeType });
    return uploadFile(file, signal);
  };

  const canAttach = Boolean(conversationId) && !isDisabled;
  const canVoice = canAttach && voiceEnabled
    && typeof navigator !== 'undefined'
    && Boolean(navigator.mediaDevices?.getUserMedia)
    && typeof MediaRecorder !== 'undefined';

  const submit = () => {
    const trimmed = text.trim();
    if ((!trimmed && !pendingAttachment) || isDisabled || uploading || sendLocked) return;
    onSend(trimmed, pendingAttachment ?? undefined);
    setText('');
    setPendingAttachment(null);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const defaultPlaceholder =
    status === 'offline'
      ? t('messages.offlinePlaceholder')
      : status === 'message_mode'
      ? t('messages.leaveMessagePlaceholder')
      : t('messages.typeMessage');

  return (
    <div
      className={`${roomy ? 'px-4 py-4' : 'px-3 py-3'} bg-surf-gray-900 border-t border-line-gray-800 ${
        isDisabled ? 'opacity-60' : ''
      }`}
      aria-label={t('helperProfile.chat.messageComposer')}
      data-compact={compact ? 'true' : 'false'}
    >
      {hint && (
        <div className="mb-2 text-xs text-fg-gray-muted px-0.5" role="status">
          {hint}
        </div>
      )}

      {/* Pending attachment preview */}
      {pendingAttachment && (
        <div className="flex items-center gap-2 mb-2 px-1 py-1.5 bg-surf-gray-800 border border-line-gray-700 rounded-lg text-xs text-fg-gray">
          {pendingAttachment.mimeType.startsWith('image/') ? (
            <img
              src={pendingAttachment.url}
              alt={pendingAttachment.name}
              className="w-10 h-10 rounded object-cover flex-shrink-0"
            />
          ) : (
            <Paperclip className="w-4 h-4 flex-shrink-0 text-fg-gray-muted" />
          )}
          <span className="flex-1 truncate">{pendingAttachment.name}</span>
          <button
            onClick={() => setPendingAttachment(null)}
            className="p-0.5 rounded text-fg-gray-muted hover:text-fg-red-muted transition-colors"
            aria-label={t('common.remove') || 'Remove'} data-track-private
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Hidden file inputs */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
        aria-hidden="true"
      />
      <input
        ref={fileInputRef}
        type="file"
        accept={MSG_MEDIA_FILE_PICKER_ACCEPT}
        className="hidden"
        onChange={handleFileChange}
        aria-hidden="true"
      />

      {toolsOpen && dealTools.length > 0 && (
        <div className="helper-chat-tools" role="menu" aria-label={t('helperProfile.messenger.v2MoreActions')}>
          {dealTools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              role="menuitem"
              className="helper-chat-tools__item"
              onClick={() => { setToolsOpen(false); tool.onSelect(); }} data-track-private
            >
              {tool.label}
            </button>
          ))}
        </div>
      )}

      {/* Pill composer: + deal tools, attach and voice only when the
          capability really works (a conversation exists to upload into);
          never a disabled fake button. */}
      <div className="helper-chat-composer">
        {dealTools.length > 0 && (
          <button
            type="button"
            className="helper-chat-composer__btn"
            aria-label={t('helperProfile.messenger.v2MoreActions')}
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((v) => !v)} data-track-private
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
        {canAttach && (
          <>
            <button
              type="button"
              className="helper-chat-composer__btn"
              aria-label={t('messages.attachImage')}
              title={t('messages.attachImage')}
              disabled={uploading}
              onClick={() => imageInputRef.current?.click()} data-track-private
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Image className="w-4 h-4" aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="helper-chat-composer__btn"
              aria-label={t('messages.attachFile')}
              title={t('messages.attachFile')}
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()} data-track-private
            >
              <Paperclip className="w-4 h-4" aria-hidden="true" />
            </button>
          </>
        )}
        <textarea
          ref={textareaRef}
          value={text}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onFocus={handleFocus}
          placeholder={placeholder ?? defaultPlaceholder}
          disabled={isDisabled}
          rows={1}
          className="helper-chat-composer__input"
          aria-label={t('messages.messageInput')}
          aria-multiline="true"
          style={{ maxHeight: roomy ? '220px' : '120px', fontSize: '16px' }}
        />
        {canVoice && !text.trim() && (
          <VoiceRecorder key={conversationId} disabled={uploading} onAttach={handleVoiceAttach} onCancel={() => {}} />
        )}
        <button
          onClick={submit}
          disabled={(!text.trim() && !pendingAttachment) || isDisabled || uploading || sendLocked}
          className="helper-chat-composer__send"
          aria-label={t('messages.sendMessage')} data-track-private
        >
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" aria-hidden="true" />}
        </button>
      </div>
    </div>
  );
};

export default MessageComposer;
