import {createMessageRequestId} from '../../lib/messageRequestId';
import { isImeComposing } from '../../utils/keyboardInput.js';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import {
  CalendarClock, Check, Clock, Image, Loader2, Paperclip, Plus, Send, Smile, X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { uploadMessageAttachment } from '../../api/chat';
import api from '../../api/axios';
import { toStoredAttachment, attachmentLabel, isImageAttachment } from '../../utils/messageAttachments';
import './MsgA11y.css';
import SafetyCheckBanner from './SafetyCheckBanner';
import { detectContactDetails, stripContactDetails } from './msgTrustUtils';
import EmojiPicker from './EmojiPicker';
import GifPicker from './GifPicker';
import MentionPicker from './MentionPicker';
import MessageTemplates from './MessageTemplates';
import VoiceRecorder from './VoiceRecorder';
import LocationShare from './LocationShare';
import {
  buildSendMetadata,
  composerFooterState,
  defaultScheduleTime,
  extractMentions,
  filterMembers,
  fromLocalInputValue,
  insertAtCaret,
  parseMentionQuery,
  toLocalInputValue,
  voiceNoteFileName,
} from './msgComposerUtils';
import './MsgComposer.css';import {
  MSG_MEDIA_IMAGE_WARN_BYTES,
  MSG_MEDIA_FILE_PICKER_ACCEPT,
  MSG_MEDIA_UPLOAD_ERROR_KEYS,
  clientAttachmentCheck,
  formatFileSize,
  isCompressibleImage,
  needsSizeWarning,
  uploadErrorLocaleKey,
} from '../../utils/msgMedia';
import { compressImageFile } from '../../utils/msgMediaImage';
import './MsgMedia.css';
import WritingAssistant from '../writing/WritingAssistant';
import SectionLoadError from '../SectionLoadError';

const MAX_CHARS = 4000;
const MAX_ALT_TEXT = 200;

/**
 * Slice C (msg 21-30): composer with emoji, GIFs, voice notes, location
 * sharing, scheduled send, @mentions, templates, multi-attach, and
 * paste-to-attach. The controlled draft value still lives in the parent
 * (useConversationChat), so drafts, typing emits, and send stay in sync.
 */
const ConversationComposer = forwardRef(function ConversationComposer({
  conversationId,
  /** When business workspace threads use business_conversations ids, scheduled
   *  rows still live on legacy conversations.id — pass that id for scheduled APIs. */
  scheduledConversationId = null,
  value,
  onChange,
  onBlur,
  onSend,
  sending,
  inputRef,
  starters = [],
  showStarters = false,
  inbox = false,
  hasBooking = false,
  quickReplies = [],
  // v2 slice 4: persona job actions, rendered first when a job exists
  // (thread-owned: [{ id, label }]); onJobAction(id) runs the existing
  // flow for that action (reschedule, Pay modal, quote panel, attach
  // picker) or inserts text. Nothing sends until Send is pressed.
  jobActions = [],
  onJobAction = null,
  placeholder,
  disabled = false,
  uploadAttachment = uploadMessageAttachment,
  // Slice I (item 86): thread direction; 'rtl' for Arabic threads.
  dir = 'ltr',
  // Slice I (item 88): instant scroll when reduced motion is on.
  reducedMotion = false,
  enableTemplates = false,
}, ref) {
  const { t } = useTranslation();
  // Slice C (msg 23): several pending attachments, each uploaded on pick,
  // with a thumbnail strip and per-item remove.
  const [pendingAttachments, setPendingAttachments] = useState([]);
  // Slice I (item 90): screen-reader descriptions for pending images,
  // keyed by attachment so they survive in the multi-attach strip.
  const [altTexts, setAltTexts] = useState({});
  const [uploadingCount, setUploadingCount] = useState(0);
  const [popover, setPopover] = useState(null); // emoji | gif | templates | schedule | null
  // Mobile refactor v2: quick replies and job (deal) tools live behind
  // the + door, closed by default; attach stays pinned beside the field.
  const [plusOpen, setPlusOpen] = useState(false);
  const [mention, setMention] = useState(null); // { query, start, activeIndex }
  const [members, setMembers] = useState(null);
  const [scheduled, setScheduled] = useState([]);
  const [scheduledError, setScheduledError] = useState(false);
  const [membersError, setMembersError] = useState(false);
  const [scheduleText, setScheduleText] = useState('');
  const [scheduleTime, setScheduleTime] = useState('');
  const [editingScheduledId, setEditingScheduledId] = useState(null);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  // Slice F (item 57): pre-send safety check state. Holds the intercepted
  // draft until the sender picks "keep it in OxSteed" or "send anyway".
  const [safetyCheck, setSafetyCheck] = useState(null);
  // Alt text for a pending image, keyed by attachment identity.
  const altTextKey = (att) => `${att.url || ''}|${att.filename || ''}`;
  const withAltText = (list) => list.map((att) => {
    const text = (altTexts[altTextKey(att)] || '').trim();
    return isImageAttachment(att) && text ? { ...att, altText: text.slice(0, MAX_ALT_TEXT) } : att;
  });  const [uploadProgress, setUploadProgress] = useState(null);
  const [uploadName, setUploadName] = useState('');
  // Slice D (item 39): per-image captions, keyed like the alt-text map.
  const [captions, setCaptions] = useState({});
  const withCaptions = (list) => list.map((att) => {
    const caption = (captions[altTextKey(att)] || '').trim();
    return caption ? { ...att, caption: caption.slice(0, 500) } : att;
  });
  // Slice D (item 37): a photo still over 5 MB after compression waits for
  // an explicit send-anyway before its upload starts.
  const [sizeWarning, setSizeWarning] = useState(null);
  // D-2466: every in-flight upload owns a controller. One shared ref
  // meant cancel and thread-switch abort reached only the last upload.
  const uploadAbortRef = useRef(new Set());
  const fileInputRef = useRef(null);
  const imageInputRef = useRef(null);
  const textareaRef = inputRef;
  const uploading = uploadingCount > 0;

  const closePopovers = useCallback(() => {
    setPopover(null);
    setMention(null);
  }, []);

  // Scheduled tray (msg 26): the sender's pending scheduled messages.
  const scheduleReadVersion=useRef(0);
  const scheduleLock=useRef(false);
  const pendingScheduleRef=useRef(null);
  const latestScheduleDraft=useRef(null);
  latestScheduleDraft.current={value,pendingAttachments,altTexts,captions};
  const loadScheduled = useCallback(async () => {
    const version=++scheduleReadVersion.current;
    if (!conversationId) {
      setScheduled([]);
      return;
    }
    const requestedConversationId = conversationId;
    try {
      const scheduledId = scheduledConversationRef.current;
      if (!scheduledId) {
        setScheduled([]);
        return;
      }
      const { data } = await api.get(`/messages/conversations/${scheduledId}/scheduled`);
      if (conversationIdRef.current !== requestedConversationId || version!==scheduleReadVersion.current) return;
      setScheduled(Array.isArray(data) ? data : []);
      setScheduledError(false);
    } catch {
      // D-3142: stale scheduled tray stays under a named warning.
      if (conversationIdRef.current === requestedConversationId && version===scheduleReadVersion.current) setScheduledError(true);
    }
  }, [conversationId]);

  // Wrong-person leak guard: every piece of composer state is per thread.
  // Switching threads aborts an in-flight upload and clears attachments,
  // captions, alt text, the safety intercept, the schedule draft, and the
  // size warning, so nothing composed for one person can surface (or send)
  // in another person's thread. Async completions re-check the thread id
  // they started in before touching state (see runUpload).
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  const scheduledConversationKey = scheduledConversationId || conversationId;
  const scheduledConversationRef = useRef(scheduledConversationKey);
  scheduledConversationRef.current = scheduledConversationKey;
  useEffect(() => {
    for (const controller of uploadAbortRef.current) controller.abort();
    uploadAbortRef.current.clear();
    setPendingAttachments([]);
    setAltTexts({});
    setCaptions({});
    setSafetyCheck(null);
    setSizeWarning(null);
    setScheduleText('');
    setScheduleTime('');
    setEditingScheduledId(null);
    setUploadProgress(null);
    setUploadName('');
    setPlusOpen(false);
    setMembers(null);
    setMembersError(false);
    setScheduled([]);
    setScheduledError(false);
    closePopovers();
    loadScheduled();
    return () => {
      for (const controller of uploadAbortRef.current) controller.abort();
      uploadAbortRef.current.clear();
    };
  }, [conversationId, loadScheduled, closePopovers]);

  const autoResize = (el) => {
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el || el.getBoundingClientRect().height === 0) return;
    autoResize(el);
  }, [placeholder, conversationId]);

  const setValueAndCaret = (next, caret) => {
    onChange({ target: { value: next } });
    if (textareaRef.current) {
      textareaRef.current.focus();
      setTimeout(() => {
        if (!textareaRef.current) return;
        textareaRef.current.setSelectionRange(caret, caret);
        autoResize(textareaRef.current);
      }, 0);
    }
  };

  const loadMembers = useCallback(() => {
    if (!conversationId) return;
    const requestedConversationId = conversationId;
    api.get(`/messages/conversations/${conversationId}/members`)
      .then(({ data }) => {
        if (conversationIdRef.current === requestedConversationId) {
          setMembers(Array.isArray(data) ? data : []);
          setMembersError(false);
        }
      })
      .catch(() => {
        // D-3142: unknown member list is named with retry; it never
        // renders as nobody to mention.
        if (conversationIdRef.current === requestedConversationId) setMembersError(true);
      });
  }, [conversationId]);

  const handleChange = (event) => {
    onChange(event);
    autoResize(event.target);
    const caret = event.target.selectionStart;
    const found = parseMentionQuery(event.target.value, caret);
    if (found) {
      setMention({ ...found, activeIndex: 0 });
      if (members === null && conversationId) loadMembers();

    } else {
      setMention(null);
    }
  };

  const handleKeyDown = (event) => {
    if (isImeComposing(event)) return;
    if (mention) {
      const filtered = filterMembers(members, mention.query);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!filtered.length) return;
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        setMention((prev) => ({
          ...prev,
          activeIndex: (prev.activeIndex + delta + filtered.length) % filtered.length,
        }));
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && filtered.length) {
        event.preventDefault();
        selectMention(filtered[mention.activeIndex] || filtered[0]);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        setMention(null);
        return;
      }
    }
    if (event.key === 'Escape' && (popover || plusOpen)) {
      event.preventDefault();
      closePopovers();
      setPlusOpen(false);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  };

  const selectMention = (member) => {
    if (!member || !mention) return;
    const current = value || '';
    const caret = textareaRef.current?.selectionStart ?? current.length;
    const insertion = `@${member.name} `;
    const { text, caret: nextCaret } = insertAtCaret(current, mention.start, caret, insertion);
    setMention(null);
    setValueAndCaret(text, nextCaret);
  };

  const handleFocus = () => {
    setTimeout(() => {
      textareaRef.current?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'nearest' });
    }, 300);
  };

  const runUpload = async (file) => {
    const uploadConversationId = conversationId;
    const controller = new AbortController();
    uploadAbortRef.current.add(controller);
    setUploadingCount((count) => count + 1);
    setUploadProgress(0);
    setUploadName(file.name || '');
    try {
      const meta = await uploadAttachment(conversationId, file, {
        onUploadProgress: (event) => {
          if (event?.total) setUploadProgress(Math.round((event.loaded / event.total) * 100));
        },
        signal: controller.signal,
      });
      const stored = toStoredAttachment(meta) || meta;
      // The upload finished after a thread switch: it belongs to the old
      // thread and must never land in the new thread's composer.
      if (stored && conversationIdRef.current === uploadConversationId) {
        setPendingAttachments((prev) => [...prev, stored]);
      }
    } catch (error) {
      if (conversationIdRef.current !== uploadConversationId) return;
      if (error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError') {
        toast(t('msgMedia.errors.uploadCancelled'));
      } else {
        toast.error(t(uploadErrorLocaleKey(error)));
      }
    } finally {
      setUploadingCount((count) => Math.max(0, count - 1));
      setUploadProgress(null);
      setUploadName('');
      uploadAbortRef.current.delete(controller);
    }
  };

  const addPendingFile = async (file) => {
    if (!file) return;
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
      for (const file of list) {
        await addPendingFile(file);
      }
    },
    // v2 slice 4: the thread's "Send a photo" job action opens the same
    // image picker as the toolbar button.
    openImagePicker: () => {
      imageInputRef.current?.click();
    },
  }));

  const cancelUpload = () => {
    for (const controller of uploadAbortRef.current) controller.abort();
    uploadAbortRef.current.clear();
  };

  const handleFileChange = async (event) => {
    const files = [...(event.target.files || [])];
    event.target.value = '';
    for (const file of files) {
      await addPendingFile(file);
    }
  };

  // Slice C (msg 30): pasting an image attaches it directly.
  const handlePaste = async (event) => {
    const items = [...(event.clipboardData?.items || [])];
    const images = items
      .filter((item) => item.type?.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!images.length || !conversationId) return;
    event.preventDefault();
    for (const file of images) {
      await addPendingFile(file);
    }
  };

  const handleVoiceAttach = async (blob, durationSeconds, { signal, mimeType = 'video/webm', extension = 'webm' } = {}) => {
    const file = new File([blob], voiceNoteFileName(extension), { type: mimeType });
    if (!conversationId || signal?.aborted) return false;
    const uploadConversationId = conversationId;
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    uploadAbortRef.current.add(controller);
    setUploadingCount((count) => count + 1);
    try {
      const meta = await uploadAttachment(uploadConversationId, file, { signal: controller.signal });
      const stored = toStoredAttachment(meta);
      if (conversationIdRef.current !== uploadConversationId || controller.signal.aborted) return false;
      if (!stored) throw new Error('voice_upload_not_confirmed');
      setPendingAttachments((prev) => [
        ...prev,
        { ...stored, durationSeconds, filename: stored.filename || `voice-note.${extension}` },
      ]);
      return true;
    } catch {
      if (conversationIdRef.current === uploadConversationId && !controller.signal.aborted) {
        toast.error(t('messages.attachUploadFailed'));
      }
      return false;
    } finally {
      signal?.removeEventListener('abort', abort);
      uploadAbortRef.current.delete(controller);
      setUploadingCount((count) => Math.max(0, count - 1));
    }
  };

  const handleGifInsert = (gif) => {
    setPendingAttachments((prev) => [
      ...prev,
      { url: gif.url, type: 'image/gif', filename: `${gif.title || 'GIF'}.gif` },
    ]);
    setPopover(null);
    textareaRef.current?.focus();
  };

  const handleLocationShare = ({ latitude, longitude, label, live, liveUntil }) => {
    onSend({
      content: label,
      attachments: [],
      metadata: {
        kind: 'location',
        location: { latitude, longitude, label, live, liveUntil },
      },
    });
  };

  const submit = () => {
    const trimmed = (value || '').trim();
    if (disabled || (!trimmed && pendingAttachments.length === 0) || sending || uploading) return;
    // While the safety check is open the banner owns the decision; Enter
    // does not silently send the intercepted draft.
    if (safetyCheck) return;
    const attachments = withCaptions(withAltText(pendingAttachments));
    // Slice F (item 57): intercept a phone number or street address before
    // it leaves the platform and offer the keep-it-in-OxSteed alternative.
    const detected = detectContactDetails(trimmed);
    if (detected.hasContactDetails) {
      setSafetyCheck({
        detected,
        content: trimmed,
        attachments,
      });
      return;
    }
    const metadata = buildSendMetadata({
      attachments,
      mentions: extractMentions(value || '', members || []),
    });
    onSend({
      content: trimmed,
      attachments,
      metadata,
    });
    setPendingAttachments([]);
    setAltTexts({});
    setCaptions({});
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const sendFromSafetyCheck = (keepInOxSteed) => {
    if (!safetyCheck) return;
    const content = keepInOxSteed
      ? stripContactDetails(safetyCheck.content)
      : safetyCheck.content;
    const attachments = safetyCheck.attachments || [];
    setSafetyCheck(null);
    setPendingAttachments([]);
    setAltTexts({});
    setCaptions({});
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    if (!content && attachments.length === 0) return;
    onSend({
      content,
      attachments,
      metadata: buildSendMetadata({
        attachments,
        mentions: extractMentions(content, members || []),
      }),
    });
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

  const insertTemplateBody = (body) => {
    const current = value || '';
    const next = current.trim() ? `${current.trimEnd()} ${body}` : body;
    setPopover(null);
    setValueAndCaret(next, next.length);
  };

  const insertEmoji = (emoji) => {
    const current = value || '';
    const caret = textareaRef.current?.selectionStart ?? current.length;
    const { text, caret: nextCaret } = insertAtCaret(
      current,
      textareaRef.current?.selectionStart ?? current.length,
      textareaRef.current?.selectionEnd ?? caret,
      emoji,
    );
    setPopover(null);
    setValueAndCaret(text, nextCaret);
  };

  // ── Scheduled send (msg 26) ──────────────────────────────────────

  const openSchedule = (item = null) => {
    if (item) {
      setEditingScheduledId(item.id);
      setScheduleText(item.content || '');
      setScheduleTime(toLocalInputValue(new Date(item.scheduled_for)));
    } else {
      setEditingScheduledId(null);
      setScheduleText(value || '');
      setScheduleTime(toLocalInputValue(defaultScheduleTime()));
    }
    setPopover('schedule');
  };

  const saveScheduled = async () => {
    if(scheduleLock.current) return;
    const when = fromLocalInputValue(scheduleTime);
    if (!scheduleText.trim() && pendingAttachments.length === 0 && !editingScheduledId) {
      toast.error(t('msgComposer.scheduleNeedsText'));
      return;
    }
    if (!when || when.getTime() <= Date.now() + 30 * 1000) {
      toast.error(t('msgComposer.scheduleNeedsFuture'));
      return;
    }
    scheduleLock.current=true;
    const submitted = latestScheduleDraft.current;
    const requestedConversation=conversationIdRef.current;
    const target=scheduledConversationRef.current;
    const identity=pendingScheduleRef.current;
    const key=identity?.target===target?identity.key:createMessageRequestId();
    if (!editingScheduledId) pendingScheduleRef.current={target,key};
    setScheduleSaving(true);
    try {
      if (editingScheduledId) {
        await api.patch(
          `/messages/conversations/${scheduledConversationRef.current}/scheduled/${editingScheduledId}`,
          { content: scheduleText.trim(), scheduled_for: when.toISOString() },
        );
        toast.success(t('msgComposer.scheduleUpdated'));
      } else {
        const {data:created}=await api.post(`/messages/conversations/${scheduledConversationRef.current}/scheduled`, {
          clientRequestId:key,
          content: scheduleText.trim(),
          attachments: withCaptions(withAltText(pendingAttachments)),
          metadata: buildSendMetadata({
            attachments: pendingAttachments,
            mentions: extractMentions(scheduleText, members || []),
          }),
          scheduled_for: when.toISOString(),
        });
        if(!created?.id)throw Error('schedule_not_confirmed');
        pendingScheduleRef.current=null;
        if(conversationIdRef.current!==requestedConversation)return;
        const current=latestScheduleDraft.current;
        if(current.value===submitted.value) onChange({ target: { value: '' } });
        if(current.pendingAttachments===submitted.pendingAttachments && current.altTexts===submitted.altTexts && current.captions===submitted.captions){
          setPendingAttachments([]);setAltTexts({});setCaptions({});
        }
        toast.success(t('msgComposer.scheduleCreated'));
      }
      if(conversationIdRef.current!==requestedConversation)return;
      setPopover(null);
      setEditingScheduledId(null);
      loadScheduled();
    } catch (err) {
      if(err?.response?.data?.code==='idempotency_conflict') {pendingScheduleRef.current=null;void loadScheduled();}
      toast.error(t(err?.response?.data?.code === 'idempotency_conflict' ? 'messages.retrySavedConflict' : 'msgComposer.scheduleFailed'));
    } finally {
      scheduleLock.current=false;
      setScheduleSaving(false);
    }
  };

  const cancelScheduled = async (item) => {
    try {
      await api.delete(`/messages/conversations/${scheduledConversationRef.current}/scheduled/${item.id}`);
      loadScheduled();
      toast.success(t('msgComposer.scheduleCancelled'));
    } catch {
      toast.error(t('msgComposer.scheduleCancelFailed'));
    }
  };

  // D-1632: footer rule lives in composerFooterState (msgComposerUtils.js);
  // the value is the draft restored from localStorage on mount, so a
  // non-empty trimmed value means a draft is persisted for this thread.
  const footer = composerFooterState(value, MAX_CHARS);
  const remaining = footer.remaining;
  const canSend = !disabled
    && Boolean((value || '').trim() || pendingAttachments.length > 0)
    && !sending && !uploading;
  const mentionResults = mention ? filterMembers(members, mention.query) : [];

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

      {inbox && !plusOpen && !disabled && !showStarters && !(value || '').trim() && (
        <div className="inbox-replies" role="group" aria-label={t('messages.quickReplies.title')}>
          {['thanks', hasBooking ? 'gateCode' : 'update', 'soundsGood'].map((key) => (
            <button type="button" key={key} onClick={() => insertQuickReply(t(`msgShell.inbox.${key}`).replace(/…$/, ' '))} data-track-private>
              <Check size={12} aria-hidden />{t(`msgShell.inbox.${key}`)}
            </button>
          ))}
        </div>
      )}
      {plusOpen && !disabled && (
        <div className="msg-plus-panel" role="group" aria-label={t('messages.shell.moreActions')}>
          {jobActions.length > 0 && (
            <section className="msg-plus-section" aria-label={t('msgShell.dealTools')}>
              <h3>{t('msgShell.dealTools')}</h3>
              <div className="messages-quick-replies messages-job-actions">
                {jobActions.map((action, index) => (
                  <button key={action.id} type="button"
                    className={`messages-quick-reply${index === 0 ? ' messages-quick-reply--primary' : ''}`}
                    onClick={() => onJobAction?.(action.id)} data-track-private>
                    {action.label}
                  </button>
                ))}
              </div>
            </section>
          )}
          {quickReplies.length > 0 && (
            <section className="msg-plus-section" aria-label={t('messages.quickReplies.title')}>
              <h3>{t('messages.quickReplies.title')}</h3>
              <div className="messages-quick-replies">
                {quickReplies.map((reply, index) => (
                  <button key={`${index}-${reply}`} type="button" className="messages-quick-reply"
                    onClick={() => insertQuickReply(reply)} data-track="ui.ed6bf3c432.2">
                    {reply}
                  </button>
                ))}
              </div>
            </section>
          )}
          {enableTemplates && (
            <section className="msg-plus-section" aria-label={t('msgComposer.templatesTitle')}>
              <h3>{t('msgComposer.templatesTitle')}</h3>
              <MessageTemplates onUse={insertTemplateBody} onClose={() => setPlusOpen(false)} />
            </section>
          )}
          <section className="msg-plus-section" aria-label={t('msgShell.writingTools')}>
            <h3>{t('msgShell.writingTools')}</h3>
            <WritingAssistant value={value}
              onChange={(next) => onChange({ target: { value: next } })}
              surface="messages" disabled={disabled} />
          </section>
        </div>
      )}

      {scheduledError ? <SectionLoadError compact onRetry={loadScheduled} /> : null}
      {mention && membersError ? <SectionLoadError compact onRetry={loadMembers} /> : null}
      {scheduled.length > 0 && (
        <div className="msg-scheduled-tray" aria-label={t('msgComposer.scheduledTitle')}>
          <p className="msg-scheduled-tray-title">{t('msgComposer.scheduledTitle')}</p>
          {scheduled.map((item) => (
            <div key={item.id} className="msg-scheduled-item">
              <Clock size={14} aria-hidden />
              <span className="msg-scheduled-item-time">
                {new Date(item.scheduled_for).toLocaleString([], {
                  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
                })}
              </span>
              <span className="msg-scheduled-item-text">{item.content || t('msgComposer.scheduledAttachmentOnly')}</span>
              {item.status === 'failed' && (
                <span className="msg-voice-error">{t('msgComposer.scheduledFailed')}</span>
              )}
              {item.status !== 'failed' && <button type="button" onClick={() => openSchedule(item)} data-track="ui.ed6bf3c432.8">
                {t('msgComposer.scheduledEdit')}
              </button>}
              <button type="button" onClick={() => cancelScheduled(item)} data-track="ui.ed6bf3c432.9">
                {t('msgComposer.scheduledCancel')}
              </button>
            </div>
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
              }} data-track="ui.ed6bf3c432.10"
            >
              {t('msgMedia.sizeWarning.sendAnyway')}
            </button>
            <button type="button" onClick={() => setSizeWarning(null)} data-track="ui.ed6bf3c432.11">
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
            <button type="button" onClick={cancelUpload} data-track="ui.ed6bf3c432.12">
              <X size={14} aria-hidden />
              {t('msgMedia.upload.cancel')}
            </button>
          </div>
        </div>
      )}

      {pendingAttachments.length > 0 && (
        <div className="msg-pending-attachments" aria-label={t('msgComposer.pendingAttachments')}>
          {pendingAttachments.map((att, index) => (
            <div key={`${att.url}-${index}`} className="msg-pending-attachment">
              {isImageAttachment(att) ? (
                <img src={att.url} alt={attachmentLabel(att)} />
              ) : (
                <Paperclip size={16} aria-hidden />
              )}
              <span>{attachmentLabel(att)}</span>
              {att.size ? <span>{formatFileSize(att.size)}</span> : null}
              <button
                type="button"
                onClick={() => setPendingAttachments((prev) => prev.filter((_, i) => i !== index))}
                aria-label={t('msgComposer.removeAttachment', { name: attachmentLabel(att) })} data-track="ui.ed6bf3c432.13"
              >
                <X size={14} aria-hidden />
              </button>
              {isImageAttachment(att) ? (
                <label className="msg-a11y-alt-text-field">
                  <span>{t('msgA11y.altTextLabel')}</span>
                  <input
                    type="text"
                    value={altTexts[altTextKey(att)] || ''}
                    maxLength={MAX_ALT_TEXT}
                    onChange={(event) => setAltTexts((prev) => ({ ...prev, [altTextKey(att)]: event.target.value }))}
                    placeholder={t('msgA11y.altTextPlaceholder')}
                  />
                </label>
              ) : null}
              {isImageAttachment(att) ? (
                <label className="msg-media-caption-field">
                  <span>{t('msgMedia.caption.label')}</span>
                  <input
                    type="text"
                    className="msg-media-caption-input"
                    value={captions[altTextKey(att)] || ''}
                    maxLength={500}
                    onChange={(event) => setCaptions((prev) => ({ ...prev, [altTextKey(att)]: event.target.value }))}
                    placeholder={t('msgMedia.caption.placeholder')}
                    aria-label={t('msgMedia.caption.label')}
                  />
                </label>
              ) : null}
            </div>
          ))}
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept={MSG_MEDIA_FILE_PICKER_ACCEPT}
        multiple
        className="hidden"
        onChange={handleFileChange}
        aria-hidden="true"
      />
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleFileChange}
        aria-hidden="true"
      />

      <form className="messages-composer-row" onSubmit={(event) => { event.preventDefault(); submit(); }} data-track="ui.ed6bf3c432.6">
      <div className="messages-composer-tools">
        <button
          type="button"
          onClick={() => setPlusOpen((value) => !value)}
          disabled={disabled}
          aria-expanded={plusOpen}
          aria-label={t('messages.shell.moreActions')}
          title={t('messages.shell.moreActions')} data-track-private
        >
          <Plus size={16} aria-hidden className={plusOpen ? 'msg-plus-open' : ''} />
        </button>
        <button
          type="button"
          onClick={() => imageInputRef.current?.click()}
          disabled={disabled || uploading || !conversationId}
          aria-label={t('messages.attachImage')}
          title={t('messages.attachImage')} data-track="ui.ed6bf3c432.4"
        >
          {uploading ? <Loader2 size={16} className="animate-spin" /> : <Image size={16} />}
        </button>
        {(!inbox || plusOpen) && <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={disabled || uploading || !conversationId}
          aria-label={t('messages.attachFile')}
          title={t('messages.attachFile')} data-track="ui.ed6bf3c432.5"
        >
          <Paperclip size={16} />
        </button>}
        {(inbox || plusOpen) && (
        <span className="msg-composer-extra-tools">
          <VoiceRecorder key={conversationId} disabled={disabled || sending || uploading || !conversationId} onAttach={handleVoiceAttach} />
          <button
            type="button"
            onClick={() => setPopover(popover === 'emoji' ? null : 'emoji')}
            disabled={disabled}
            aria-label={t('msgComposer.emojiPickerTitle')}
            title={t('msgComposer.emojiPickerTitle')}
            aria-expanded={popover === 'emoji'} data-track="ui.ed6bf3c432.14"
          >
            <Smile size={16} aria-hidden />
          </button>
          {plusOpen && <>
          <button
            type="button"
            onClick={() => setPopover(popover === 'gif' ? null : 'gif')}
            disabled={disabled}
            aria-label={t('msgComposer.gifPickerTitle')}
            title={t('msgComposer.gifPickerTitle')}
            aria-expanded={popover === 'gif'} data-track="ui.ed6bf3c432.15"
          >
            <span aria-hidden>GIF</span>
          </button>
          <LocationShare disabled={disabled || !conversationId} onShare={handleLocationShare} />
          <button
            type="button"
            onClick={() => openSchedule(null)}
            disabled={disabled || !conversationId}
            aria-label={t('msgComposer.scheduleSend')}
            title={t('msgComposer.scheduleSend')}
            aria-expanded={popover === 'schedule'} data-track="ui.ed6bf3c432.16"
          >
            <CalendarClock size={16} aria-hidden />
          </button>
          </>}
          {popover === 'emoji' && <EmojiPicker onInsert={insertEmoji} onClose={() => setPopover(null)} />}
          {popover === 'gif' && <GifPicker onInsert={handleGifInsert} onClose={() => setPopover(null)} />}
          {popover === 'schedule' && (
            <div className="msg-composer-popover" role="dialog" aria-label={t('msgComposer.scheduleSend')}>
              <div className="msg-composer-popover-head">
                <strong>
                  {editingScheduledId
                    ? t('msgComposer.scheduleEditTitle')
                    : t('msgComposer.scheduleSend')}
                </strong>
                <button type="button" onClick={() => setPopover(null)} aria-label={t('common.close')} data-track="ui.ed6bf3c432.18">
                  ×
                </button>
              </div>
              <label className="msg-composer-field">
                <span>{t('msgComposer.scheduleText')}</span>
                <textarea
                  value={scheduleText}
                  maxLength={MAX_CHARS}
                  rows={2}
                  onChange={(event) => setScheduleText(event.target.value)}
                  placeholder={t('msgComposer.scheduleTextPlaceholder')}
                />
              </label>
              <label className="msg-composer-field">
                <span>{t('msgComposer.scheduleTime')}</span>
                <input
                  type="datetime-local"
                  value={scheduleTime}
                  onChange={(event) => setScheduleTime(event.target.value)}
                />
              </label>
              <button
                type="button"
                className="msg-composer-primary-button"
                onClick={saveScheduled}
                disabled={scheduleSaving} data-track="ui.ed6bf3c432.19"
              >
                {editingScheduledId
                  ? t('msgComposer.scheduleUpdate')
                  : t('msgComposer.scheduleCreate')}
              </button>
            </div>
          )}
          {mention && mentionResults.length > 0 && (
            <MentionPicker
              members={mentionResults}
              activeIndex={mention.activeIndex}
              onSelect={selectMention}
              onClose={() => setMention(null)}
            />
          )}
        </span>
        )}
        <span className="msg-a11y-sr-only">{t('messages.shiftEnter')}</span>
        {footer.showDraftSaved && (
          <span className="msg-draft-saved">{t('msgComposer.draftSaved')}</span>
        )}
        {footer.characterHint.kind === 'remaining' ? (
          <span className={`msg-composer-char-hint${remaining < 0 ? ' over' : ''}`}>
            {t('messages.characterCount', { count: remaining })}
          </span>
        ) : (
          <span className={inbox ? 'msg-a11y-sr-only' : 'msg-composer-char-hint'}>{t('messages.characterMax', { max: footer.characterHint.max.toLocaleString() })}</span>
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

        <textarea
          ref={textareaRef}
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onBlur={onBlur}
          onFocus={handleFocus}
          onPaste={handlePaste}
          placeholder={placeholder}
          maxLength={MAX_CHARS}
          rows={1}
          disabled={disabled}
          aria-label={t('messages.messageInput')}
          aria-multiline="true"
        />
        <button type="submit" disabled={!canSend} aria-label={t('messages.sendMessage')} data-track="ui.ed6bf3c432.7">
          {sending || uploading ? <Loader2 size={18} className="animate-spin" /> : <Send size={16} />}
          {inbox && <span>{t('common.send')}</span>}
        </button>
      </form>
    </div>
  );
});

export default ConversationComposer;
