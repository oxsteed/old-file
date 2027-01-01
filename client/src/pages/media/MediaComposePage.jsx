import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { currentAuthEpoch } from '../../api/authSessionEpoch';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import useDestructiveConfirm from '../../admin/hooks/useDestructiveConfirm';
import { getCreditMinorUnits } from '../../lib/creditCurrency';
import {
  AlertTriangle, ArrowDown, ArrowUp, Check, ChevronRight, CircleUserRound,
  FileText, Image as ImageIcon, Link2, Loader2, MapPin, Paperclip,
  Plus, RefreshCw, Save, ShieldCheck, Smile, Trash2, Upload, Video,
} from 'lucide-react';
import {
  createPost, deletePost, getCommunities, getDraft, getDrafts, getMediaVerification,
  linkAsset, publishPost, removeMediaAsset, reorderMediaAssets, searchMediaEntities,
  updateDraft, updateMediaAsset, uploadMediaCaption, uploadPhoto, uploadVideo,
} from '../../api/media';

const LINK_TYPES = ['restaurant', 'food_item', 'helper', 'business', 'job', 'tool_rental', 'direct_catalog', 'logistics_campaign'];
const EMOJIS = ['😀', '❤️', '👍', '🎉', '📍', '🏡', '🍽️', '🛠️'];
const DRAFT_STORAGE_KEY = 'oxsteed.media.compose.draft';
const REQUEST_STORAGE_KEY = 'oxsteed.media.compose.request';

function readPendingCreation(key) {
  try {
    const value = JSON.parse(window.localStorage.getItem(key));
    if (value?.draft !== true || !value.client_request_id) return null;
    const destination = normalizeComposerDestination(value.destination);
    return {
      ...value,
      destination: destination === 'space' && !value.community_id ? 'main' : destination,
    };
  } catch { return null; }
}

function newRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  globalThis.crypto?.getRandomValues?.(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function normalizeComposerDestination(value) {
  const aliases = { feed: 'main', main_feed: 'main', home: 'main', community: 'space' };
  const normalized = String(value || '').trim().toLowerCase();
  const destination = aliases[normalized] || normalized;
  return ['main', 'nearby', 'space'].includes(destination) ? destination : 'main';
}

const UPLOAD_STALL_MS = 60_000;
const UPLOAD_RECONCILE_TTL_MS = 10 * 60_000;
const UPLOAD_RECONCILE_POLL_MS = 2_000;
const MEDIA_FILE_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime';

function cancelledUpload() { return Object.assign(new Error('Upload cancelled'), { uploadAbortReason: 'cancelled' }); }

// Reading/hashing a browser File and sharing a draft-creation promise cannot
// be forcibly interrupted. Race the wait instead, and never start the next
// phase once this upload's intent has been cancelled.
function waitForUpload(promise, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => { signal.removeEventListener('abort', abort); reject(cancelledUpload()); };
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(value => {
      signal.removeEventListener('abort', abort);
      if (signal.aborted) reject(cancelledUpload()); else resolve(value);
    }, error => { signal.removeEventListener('abort', abort); reject(error); });
    if (signal.aborted) abort();
  });
}
function readUploadReconciliations(key) {
  try {
    const rows = JSON.parse(window.sessionStorage.getItem(key) || '[]');
    return Array.isArray(rows) ? rows.filter(row => row?.localId && Date.now() - row.startedAt < UPLOAD_RECONCILE_TTL_MS) : [];
  } catch { return []; }
}
function putUploadReconciliation(key, row, localId = row?.localId) {
  try {
    const rows = readUploadReconciliations(key).filter(item => item.localId !== localId);
    if (row) rows.push(row);
    if (rows.length) window.sessionStorage.setItem(key, JSON.stringify(rows)); else window.sessionStorage.removeItem(key);
  } catch { /* The authoritative private draft can still be reloaded. */ }
}
function hasDurableUpload(assets, marker) {
  return Boolean(marker.fileDigest && assets.some(asset => asset.content_sha256 === marker.fileDigest)
    && (!marker.targetAssetId || !assets.some(asset => asset.id === marker.targetAssetId && asset.content_sha256 !== marker.fileDigest)));
}


function assetState(asset) {
  if (asset.processing_status === 'blocked' || asset.csam_status === 'flagged') return 'blocked';
  if (asset.processing_status === 'failed') return 'failed';
  // P1-288: the server never writes processing_status 'waiting_configuration';
  // only an unavailable CSAM check means "waiting".
  if (asset.csam_status === 'unavailable') return 'waiting';
  if (asset.processing_status === 'quarantine' || asset.csam_status === 'pending') return 'scanning';
  if (asset.processing_status && asset.processing_status !== 'ready') return 'processing';
  return 'ready';
}

function attachmentIcon(asset) {
  if (asset.asset_type === 'image') return ImageIcon;
  if (asset.asset_type === 'video') return Video;
  return Link2;
}

function publisherVerificationHref(publisher) {
  const returnTo = encodeURIComponent('/media/compose');
  return publisher?.actor_type === 'user' || publisher?.actor_type === 'helper'
    ? `/media/verify-identity?returnTo=${returnTo}`
    : `/media/verification?returnTo=${returnTo}`;
}

export default function MediaComposePage() {
  const { user } = useAuth();
  const {search}=useLocation();
  return <MediaComposeEditor key={JSON.stringify([user?.id||'anonymous',currentAuthEpoch(),search])} user={user} search={search} />;
}

function MediaComposeEditor({ user, search }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  // Dec 2 audit batch (B15, P2-11): destructive guards go through the app's
  // confirmDestructive dialog, not a native browser confirm.
  const { confirmDestructive, dialog: destructiveDialog } = useDestructiveConfirm();
  const draftStorageKey = `${DRAFT_STORAGE_KEY}:${user?.id || 'anonymous'}`;
  const requestStorageKey = `${REQUEST_STORAGE_KEY}:${user?.id || 'anonymous'}`;
  const recoveredCreation = useRef(readPendingCreation(requestStorageKey));
  const [body, setBody] = useState(recoveredCreation.current?.body || '');
  const [links, setLinks] = useState(recoveredCreation.current?.links || []);
  const [contentWarningEnabled, setContentWarningEnabled] = useState(Boolean(recoveredCreation.current?.content_warning));
  const [contentWarning, setContentWarning] = useState(recoveredCreation.current?.content_warning || '');
  const [destination, setDestination] = useState(normalizeComposerDestination(recoveredCreation.current?.destination));
  const [communityId, setCommunityId] = useState(recoveredCreation.current?.community_id || '');
  const [communities, setCommunities] = useState([]);
  const [publishers, setPublishers] = useState([]);
  const [publisherKey, setPublisherKey] = useState('');
  const [publisherStatus, setPublisherStatus] = useState('loading');
  const [drafts, setDrafts] = useState([]);
  const [draftCursor, setDraftCursor] = useState(null);
  const [draftId, setDraftId] = useState('');
  const [assets, setAssets] = useState([]);
  const [uploads, setUploads] = useState([]);
  const [saveState, setSaveState] = useState('idle');
  const [dirty, setDirty] = useState(Boolean(recoveredCreation.current));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [externalUrl, setExternalUrl] = useState('');
  const [linkType, setLinkType] = useState('restaurant');
  const [linkQuery, setLinkQuery] = useState('');
  const [entitySuggestions, setEntitySuggestions] = useState([]);
  const [searchingEntities, setSearchingEntities] = useState(false);
  const replaceAssetIdRef = useRef(null);
  const [dragActive, setDragActive] = useState(false);
  const [loadedDraft, setLoadedDraft] = useState(null);
  const [processingNotice, setProcessingNotice] = useState('');
  const [processingStatus, setProcessingStatus] = useState('');
  const fileInputRef = useRef(null);
  const replaceInputRef = useRef(null);
  const bodyRef = useRef(null);
  const publishersRef = useRef([]);
  const creatingRef = useRef(null);
  const creationPayloadRef = useRef(recoveredCreation.current);
  const requestIdRef = useRef(recoveredCreation.current?.client_request_id || newRequestId());
  const draftIdRef = useRef('');
  const saveQueueRef = useRef(Promise.resolve());
  const sessionRef = useRef(0);
  const mountedRef = useRef(true);

  const [transitioning, setTransitioning] = useState(false);
  const uploadBusyRef = useRef(false);
  // P1-286: one AbortController per in-flight upload, plus a stall watchdog,
  // so a hung XHR can be cancelled (or self-aborts) instead of wedging the
  // composer with Publish disabled.
  const uploadControllersRef = useRef(new Map());
  const [reconcileRevision, setReconcileRevision] = useState(0);
  const reconciliationKey = useCallback(id => `oxsteed.media.compose.uploads:${user?.id || 'anonymous'}:${id}`, [user?.id]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current += 1;
      for (const controller of uploadControllersRef.current.values()) controller.abort();
      uploadControllersRef.current.clear();
    };
  }, []);
  const assetRevisionRef = useRef(0);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const metadataRef = useRef(new Map());

  const selectedPublisher = publishers.find(item => item.key === publisherKey) || null;
  const locationLabel = loadedDraft
    ? [loadedDraft.location_city, loadedDraft.location_region].filter(Boolean).join(', ')
    : [selectedPublisher?.location?.city, selectedPublisher?.location?.region].filter(Boolean).join(', ');
  const pendingUpload = attachmentBusy || uploads.some(item => item.state === 'uploading');
  const attachmentCount = assets.length + uploads.filter(item => item.state === 'uploading').length;
  const pollingProcessing = assets.some(asset => ['scanning', 'processing', 'waiting'].includes(assetState(asset)));

  const payload = useCallback(() => ({
    body,
    links,
    community_id: destination === 'space' ? communityId || null : null,
    destination: normalizeComposerDestination(destination),
    content_warning: contentWarningEnabled ? contentWarning : null,
  }), [body, links, communityId, destination, contentWarningEnabled, contentWarning]);
  const latestPayloadRef = useRef(payload());
  latestPayloadRef.current = payload();
  const latestAssetsRef = useRef(assets);
  latestAssetsRef.current = assets;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  const publisherPayload = useCallback(() => {
    if (!selectedPublisher) return {};
    return {
      publisher_type: selectedPublisher.actor_type,
      actor_id: selectedPublisher.actor_id || undefined,
      ...(selectedPublisher.actor_type === 'business' ? { business_id: selectedPublisher.entity_id } : {}),
      ...(selectedPublisher.actor_type === 'restaurant' ? { restaurant_id: selectedPublisher.entity_id } : {}),
    };
  }, [selectedPublisher]);

  const applyDraft = useCallback((draft) => {
    if (!draft) return;
    setLoadedDraft(draft);
    draftIdRef.current = draft.id;
    setDraftId(draft.id);
    setBody(draft.body || '');
    setLinks(draft.links || []);
    setAssets(draft.assets || []);
    setDestination(normalizeComposerDestination(draft.destination || (draft.community_id ? 'space' : 'main')));
    setCommunityId(draft.community_id || '');
    setContentWarningEnabled(Boolean(draft.content_warning));
    setContentWarning(draft.content_warning || '');
    setPublisherKey(current => {
      const match = publishersRef.current.find(item => item.actor_type === draft.actor_type
        && (!draft.actor_id || String(item.actor_id || '') === String(draft.actor_id)));
      return match?.key || `unavailable:${draft.actor_id}`;
    });
    setDirty(false);
    setSaveState('saved');
    window.localStorage.setItem(draftStorageKey, draft.id);
  }, [draftStorageKey]);

  const refreshDrafts = useCallback(async (append = false, cursor = null) => {
    const session = sessionRef.current;
    const data = await getDrafts({ limit: 12, ...(cursor ? { cursor } : {}) });
    if (!mountedRef.current || session !== sessionRef.current) return data.drafts || [];
    setDrafts(current => append ? [...current, ...(data.drafts || []).filter(draft => !current.some(item => item.id === draft.id))] : (data.drafts || []));
    setDraftCursor(data.has_more ? data.next_cursor : null);
    return data.drafts || [];
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getCommunities(), getMediaVerification(), getDrafts({ limit: 12 })]).then(([spaceData, verification, draftData]) => {
      if (cancelled) return;
      setCommunities(spaceData.communities || []);
      const options = verification.publishers || [];
      publishersRef.current = options;
      setPublishers(options);
      const pending = creationPayloadRef.current;
      const query=new URLSearchParams(search);
      const requestedBusiness=query.get('business');
      const requestedDraft=query.get('draft');
      const businessPublisher=requestedBusiness&&options.find(option=>option.actor_type==='business'&&String(option.entity_id)===requestedBusiness);
      const draftMatchesBusiness=draft=>Boolean(businessPublisher&&draft?.actor_type==='business'&&String(draft.actor_id)===String(businessPublisher.actor_id));
      const pendingPublisher = pending && options.find(option => option.actor_type === pending.publisher_type
        && (!pending.actor_id || String(option.actor_id) === String(pending.actor_id))
        && (!pending.business_id || String(option.entity_id) === String(pending.business_id))
        && (!pending.restaurant_id || String(option.entity_id) === String(pending.restaurant_id)));
      setPublisherKey(current => current || (pending ? pendingPublisher?.key || 'unavailable:pending' : requestedBusiness ? businessPublisher?.key || 'unavailable:business' : options[0]?.key) || '');
      setDrafts(draftData.drafts || []);
      setDraftCursor(draftData.has_more ? draftData.next_cursor : null);
      if(requestedBusiness&&!pending){
        if(!businessPublisher){setPublisherStatus('error');return;}
        if(requestedDraft){
          const session=sessionRef.current;
          const current=()=>!cancelled&&mountedRef.current&&session===sessionRef.current;
          getDraft(requestedDraft).then(result=>{
            if(!current())return;
            if(!draftMatchesBusiness(result.draft)){setPublisherStatus('error');return;}
            applyDraft(result.draft);setPublisherStatus('ready');
          }).catch(()=>{if(current())setPublisherStatus('error');});
          return;
        }
        // Open a new business draft. Existing saved drafts remain in the
        // sidebar and uncertain creation recovery always takes precedence.
        setPublisherStatus('ready');return;
      }
      const storedId = window.localStorage.getItem(draftStorageKey);
      const stored = (draftData.drafts || []).find(item => item.id === storedId);
      if (stored) { applyDraft(stored); setPublisherStatus('ready'); }
      else if (storedId) {
        const session = sessionRef.current;
        const current = () => !cancelled && mountedRef.current && session === sessionRef.current;
        getDraft(storedId).then(data => { if (current()) { applyDraft(data.draft); setPublisherStatus('ready'); } }).catch(err => {
          if (!current()) return;
          if (err.response?.status === 404) {
            if (window.localStorage.getItem(draftStorageKey) === storedId) window.localStorage.removeItem(draftStorageKey);
            setPublisherStatus('ready');
          } else setPublisherStatus('error');
        });
      } else setPublisherStatus('ready');
    }).catch(() => { if (!cancelled) setPublisherStatus('error'); });
    return () => { cancelled = true; };
  }, [applyDraft, draftStorageKey,search]);

  useEffect(() => {
    let cancelled = false;
    if (!linkQuery.trim()) { setEntitySuggestions([]); return undefined; }
    const timer = window.setTimeout(() => {
      setSearchingEntities(true);
      searchMediaEntities({ type: linkType, q: linkQuery.trim() })
        .then(data => { if (!cancelled) setEntitySuggestions(data.entities || []); })
        .catch(() => { if (!cancelled) setEntitySuggestions([]); })
        .finally(() => { if (!cancelled) setSearchingEntities(false); });
    }, 250);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [linkQuery, linkType]);

  useEffect(() => {
    const offline = () => setSaveState('offline');
    const online = () => setSaveState(dirty ? 'error' : 'saved');
    window.addEventListener('offline', offline); window.addEventListener('online', online);
    return () => { window.removeEventListener('offline', offline); window.removeEventListener('online', online); };
  }, [dirty]);

  useEffect(() => {
    const warn = event => {
      if (!dirty && !uploads.length && !pendingUpload) return;
      event.preventDefault(); event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, uploads.length, pendingUpload]);

  useEffect(() => {
    const warnLinkNavigation = async (event) => {
      if ((!dirtyRef.current && !uploads.length && !pendingUpload) || event.defaultPrevented || event.button !== 0) return;
      const link = event.target.closest?.('a[href]');
      if (!link || link.hasAttribute('download')) return;
      const target = new URL(link.href, window.location.href);
      if (target.origin === window.location.origin && target.pathname === window.location.pathname && target.search === window.location.search) return;
      // A modifier click opens a new tab and leaves this tab's draft intact,
      // so it needs no guard. A plain click must be stopped first: the
      // confirm dialog is async, so the original click cannot be resumed;
      // on confirm, navigate to the link's destination directly.
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const leave = await confirmDestructive({
        title: t('media.compose.unsavedChangesTitle'),
        description: t('media.compose.switchDraftConfirm'),
        confirmLabel: t('media.compose.leaveWithoutSaving'),
      });
      if (leave) window.location.assign(link.href);
    };
    document.addEventListener('click', warnLinkNavigation, true);
    return () => document.removeEventListener('click', warnLinkNavigation, true);
  }, [pendingUpload, uploads.length, t, confirmDestructive]);

  useEffect(() => {
    if (!draftId || !pollingProcessing) {
      if (!pollingProcessing) {
        setProcessingNotice('');
        setProcessingStatus('');
      }
      return undefined;
    }
    let cancelled = false;
    let pollCount = 0;
    let timer;
    const refreshProcessingDraft = async () => {
      pollCount += 1;
      if (pollCount > 90) {
        setProcessingNotice(t('media.compose.processingDelayedRemove'));
        setProcessingStatus('delayed');
        window.clearInterval(timer);
        return;
      }
      try {
        const revision = assetRevisionRef.current;
        const data = await getDraft(draftId);
        if (cancelled || !data.draft || uploadBusyRef.current || revision !== assetRevisionRef.current) return;
        const nextAssets = data.draft.assets || [];
        setAssets(nextAssets.map(asset => metadataRef.current.has(asset.id) ? { ...asset, alt_text: metadataRef.current.get(asset.id) } : asset));
        setLoadedDraft(data.draft);
        const stillProcessing = nextAssets.some(item => ['scanning', 'processing', 'waiting'].includes(assetState(item)));
        if (!stillProcessing) {
          setProcessingNotice(t('media.compose.processingReady'));
          setProcessingStatus('ready');
          window.clearInterval(timer);
        } else if (nextAssets.some(item => ['failed', 'blocked'].includes(assetState(item)))) {
          setProcessingStatus('failed');
          window.clearInterval(timer);
        }
      } catch {
        // Keep the current private-draft status visible through transient polls.
      }
    };
    timer = window.setInterval(refreshProcessingDraft, 4000);
    refreshProcessingDraft();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [draftId, pollingProcessing, t]);

  const ensureDraft = useCallback(async () => {
    if (publisherStatus !== 'ready' || !selectedPublisher || selectedPublisher.available === false) {
      setError(t(publisherStatus === 'loading' ? 'media.compose.publisherLoading' : 'media.compose.publisherUnavailable'));
      setErrorCode('media_publisher_unavailable');
      throw new Error('media_publisher_unavailable');
    }
    if (destination === 'space' && !communityId) {
      setError(t('media.compose.selectSpace'));
      setErrorCode('media_space_required');
      throw new Error('media_space_required');
    }
    if (draftIdRef.current) return draftIdRef.current;
    if (creatingRef.current) return creatingRef.current;
    if (!creationPayloadRef.current) creationPayloadRef.current = { ...payload(), draft: true, client_request_id: requestIdRef.current, ...publisherPayload() };
    // Persist the exact initial request, not just its ID: after a lost response
    // and reload, replay must match the server's creation hash.
    window.localStorage.setItem(requestStorageKey, JSON.stringify(creationPayloadRef.current));
    setSaveState(navigator.onLine ? 'saving' : 'offline');
    const session = sessionRef.current;
    const request = creationPayloadRef.current;
    const current = () => mountedRef.current && session === sessionRef.current && creationPayloadRef.current === request;
    const creating = createPost(request).then(async data => {
      const id = data.post.id;
      if (!current()) return id;
      draftIdRef.current = id;
      setDraftId(id); setLoadedDraft(data.post); setAssets(data.post.assets || []);
      if (!dirtyRef.current) setSaveState('saved');
      // A different tab may have started a newer request meanwhile.
      if (readPendingCreation(requestStorageKey)?.client_request_id === request.client_request_id) {
        window.localStorage.setItem(draftStorageKey, id);
        window.localStorage.removeItem(requestStorageKey);
      }
      creationPayloadRef.current = null;
      recoveredCreation.current = null;
      return id;
    }).catch(err => {
      if (current()) setSaveState(navigator.onLine ? 'error' : 'offline');
      throw err;
    }).finally(() => { if (creatingRef.current === creating) creatingRef.current = null; });
    creatingRef.current = creating;
    return creating;
  }, [communityId, destination, draftStorageKey, requestStorageKey, payload, publisherPayload, publisherStatus, selectedPublisher, t]);

  const saveDraft = useCallback(({ createIfNeeded = true } = {}) => {
    const session = sessionRef.current;
    // Autosave, explicit save and publish all share this queue. An earlier
    // response must never acknowledge (or overwrite) a later edit.
    const operation = saveQueueRef.current.then(async () => {
      if (session !== sessionRef.current) return null;
      setError(''); setErrorCode('');
      try {
        const current = latestPayloadRef.current;
        const hasMeaning = current.body.trim() || current.links.length || latestAssetsRef.current.length || current.content_warning?.trim() || creationPayloadRef.current;
        if (!draftIdRef.current && (!createIfNeeded || !hasMeaning)) return null;
        setSaveState(navigator.onLine ? 'saving' : 'offline');
        const id = draftIdRef.current || await ensureDraft();
        if (!mountedRef.current || session !== sessionRef.current) return null;
        const snapshot = latestPayloadRef.current;
        const data = await updateDraft(id, snapshot);
        if (session !== sessionRef.current) return null;
        setLoadedDraft(data.post);
        for (const [assetId, value] of [...metadataRef.current]) {
          if (!mountedRef.current || session !== sessionRef.current) return null;
          await updateMediaAsset(id, assetId, { alt_text: value });
          if (metadataRef.current.get(assetId) === value) metadataRef.current.delete(assetId);
        }
        const acknowledged = JSON.stringify(snapshot) === JSON.stringify(latestPayloadRef.current) && metadataRef.current.size === 0;
        dirtyRef.current = !acknowledged;
        setDirty(!acknowledged); setSaveState(acknowledged ? 'saved' : 'idle');
        setDrafts(currentDrafts => [data.post, ...currentDrafts.filter(item => item.id !== data.post.id)]);
        return id;
      } catch (err) {
        setSaveState(navigator.onLine ? 'error' : 'offline');
        setError(err.response?.data?.error || t('media.compose.saveFailed'));
        setErrorCode(err.response?.data?.code || '');
        return null;
      }
    });
    saveQueueRef.current = operation.then(() => undefined);
    return operation;
  }, [ensureDraft, t]);

  useEffect(() => {
    if (!dirty || submitting || pendingUpload || publisherStatus !== 'ready' || saveState === 'error' || saveState === 'offline' || saveState === 'saving') return undefined;
    const timer = window.setTimeout(() => { void saveDraft(); }, 1100);
    return () => window.clearTimeout(timer);
  }, [dirty, pendingUpload, publisherStatus, saveDraft, saveState, submitting]);

  const change = setter => value => { setter(value); setDirty(true); setSaveState(navigator.onLine ? 'idle' : 'offline'); };

  // A cancelled/disconnected upload can have committed server-side. Keep a
  // short-lived, per-user/per-draft fingerprint (no file bytes or names) and
  // reconcile it on return without issuing another upload.
  useEffect(() => {
    if (!draftId) return undefined;
    const key = reconciliationKey(draftId);
    if (!readUploadReconciliations(key).length) return undefined;
    const session = sessionRef.current;
    let stopped = false;
    let timer;
    let attempts = 0;
    const poll = async () => {
      if (stopped || ++attempts > 10) return;
      if (!uploadBusyRef.current) {
        const revision = assetRevisionRef.current;
        try {
          const data = await getDraft(draftId);
          if (stopped || !mountedRef.current || draftIdRef.current !== draftId || session !== sessionRef.current) return;
          const durable = data.draft?.assets || [];
          const resolved = uploadBusyRef.current || revision !== assetRevisionRef.current ? [] :
            readUploadReconciliations(key).filter(marker => hasDurableUpload(durable, marker));
          if (resolved.length) {
            setAssets(durable.map(asset => metadataRef.current.has(asset.id) ? { ...asset, alt_text: metadataRef.current.get(asset.id) } : asset));
            setUploads(current => current.filter(item => !resolved.some(marker => marker.localId === item.id)));
            for (const marker of resolved) putUploadReconciliation(key, null, marker.localId);
          }
        } catch { /* Uncertain result remains private; user can retry/reopen. */ }
      }
      if (!stopped && readUploadReconciliations(key).length) timer = window.setTimeout(poll, Math.min(8_000, UPLOAD_RECONCILE_POLL_MS * 2 ** attempts));
    };
    timer = window.setTimeout(poll, UPLOAD_RECONCILE_POLL_MS);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [draftId, reconciliationKey, reconcileRevision]);

  const uploadFiles = async (files, targetAssetId = null, retryId = null) => {
    if (uploadBusyRef.current || transitioning || submitting) return;
    const selected = Array.from(files || []);
    if (!selected.length) return;
    if (targetAssetId && selected.length !== 1) { setError(t('media.compose.replaceOneFile')); return; }
    const allowed = selected.filter(file => file.type.startsWith('image/') || file.type.startsWith('video/'));
    if (!allowed.length) { setError(t('media.compose.fileTypeError')); return; }
    if (targetAssetId && !assets.some(asset => asset.id === targetAssetId && assetState(asset) !== 'blocked')) return;
    const available = Math.max(0, 4 - assets.length + (targetAssetId ? 1 : 0));
    if (allowed.length > available) { setError(t('media.compose.maxAttachments', { count: 4 })); return; }
    const session = sessionRef.current;
    const currentScope = () => mountedRef.current && session === sessionRef.current;
    setError(''); setErrorCode('');
    uploadBusyRef.current = true; assetRevisionRef.current += 1; setAttachmentBusy(true);
    try { for (let index = 0; index < allowed.length; index += 1) {
      if (!currentScope()) return;
      const file = allowed[index];
      const localId = retryId || newRequestId();
      const controller = new AbortController();
      uploadControllersRef.current.set(localId, controller);
      const currentIntent = () => currentScope() && !controller.signal.aborted;
      const checkIntent = () => { if (!currentIntent()) throw cancelledUpload(); };
      setUploads(current => [...current.filter(item => item.id !== localId), { id: localId, name: file.name, type: file.type, progress: 0, state: 'uploading', file, replaceAssetId: targetAssetId }]);
      let id, fileDigest, markerKey;
      let networkStarted = false;
      let stalled = false;
      let watchdog;
      try {
        checkIntent();
        id = await waitForUpload(ensureDraft(), controller.signal);
        checkIntent();
        if (globalThis.crypto?.subtle) {
          const bytes = await waitForUpload(file.arrayBuffer(), controller.signal);
          checkIntent();
          const digest = await waitForUpload(globalThis.crypto.subtle.digest('SHA-256', bytes), controller.signal);
          checkIntent();
          fileDigest = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
        }
        const armWatchdog = () => {
          window.clearTimeout(watchdog);
          watchdog = window.setTimeout(() => { stalled = true; controller.abort(); }, UPLOAD_STALL_MS);
        };
        const progress = event => {
          if (!currentIntent()) return;
          armWatchdog();
          setUploads(current => current.map(item => item.id === localId ? { ...item, progress: event.total ? Math.round(event.loaded / event.total * 100) : item.progress } : item));
        };
        const options = { ...(targetAssetId ? { replaceAssetId: targetAssetId } : {}), signal: controller.signal };
        checkIntent();
        markerKey = reconciliationKey(id);
        putUploadReconciliation(markerKey, { localId, fileDigest, targetAssetId, startedAt: Date.now() });
        networkStarted = true;
        armWatchdog();
        const result = await waitForUpload(file.type.startsWith('video/') ? uploadVideo(id, file, progress, options) : uploadPhoto(id, file, progress, options), controller.signal);
        checkIntent();
        putUploadReconciliation(markerKey, null, localId);
        setAssets(current => [...current.filter(asset => asset.id !== result.asset.id && !(targetAssetId && asset.id === targetAssetId)), result.asset].sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)));
        setUploads(current => current.filter(item => item.id !== localId));
        setSaveState(dirtyRef.current ? 'idle' : 'saved');
      } catch (err) {
        if (!currentScope()) return;
        const failure = stalled ? t('media.compose.uploadStalled')
          : controller.signal.aborted || err.uploadAbortReason === 'cancelled' ? t('media.compose.uploadCancelled')
          : err.response?.data?.code === 'media_video_unavailable' ? t('media.compose.videoUnavailable')
          : err.response?.data?.error || t('media.compose.uploadFailed');
        setUploads(current => current.map(item => item.id === localId ? { ...item, state: 'failed', error: failure } : item));
        if (networkStarted && id) {
          // Do not assume abort rolled back the server. A failed/late read leaves
          // the marker intact for bounded polling (or the next mounted editor).
          setReconcileRevision(value => value + 1);

        }
      } finally {
        window.clearTimeout(watchdog);
        if (uploadControllersRef.current.get(localId) === controller) uploadControllersRef.current.delete(localId);
      }
    } } finally {
      if (currentScope()) {
        uploadBusyRef.current = false; assetRevisionRef.current += 1; setAttachmentBusy(false);
        if (draftIdRef.current && readUploadReconciliations(reconciliationKey(draftIdRef.current)).length) setReconcileRevision(value => value + 1);
      }
    }
    if (!currentScope()) return;
    replaceAssetIdRef.current = null;
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (replaceInputRef.current) replaceInputRef.current.value = '';
    await refreshDrafts().catch(() => {});
  };

  const addExternalVideo = async () => {
    if (uploadBusyRef.current || transitioning || submitting) return;
    if (!externalUrl.trim()) return;
    if (assets.length >= 4) { setError(t('media.compose.maxAttachments', { count: 4 })); return; }
    uploadBusyRef.current = true; assetRevisionRef.current += 1; setAttachmentBusy(true);
    try {
      const id = await ensureDraft();
      if (!mountedRef.current) return;
      const result = await linkAsset(id, externalUrl.trim());
      setAssets(current => [...current.filter(asset => asset.id !== result.asset.id), result.asset]);
      setExternalUrl(''); setSaveState(dirtyRef.current ? 'idle' : 'saved'); await refreshDrafts().catch(() => {});
    } catch (err) { setError(err.response?.data?.error || t('media.compose.attachFailed')); }
    finally { uploadBusyRef.current = false; assetRevisionRef.current += 1; setAttachmentBusy(false); }
  };

  const removeAsset = async asset => {
    if (assetState(asset) === 'blocked' || uploadBusyRef.current || transitioning || submitting) return;
    uploadBusyRef.current = true; assetRevisionRef.current += 1; setAttachmentBusy(true);
    try {
      await removeMediaAsset(draftId, asset.id);
      metadataRef.current.delete(asset.id);
      setAssets(current => current.filter(item => item.id !== asset.id));
      setSaveState(dirtyRef.current ? 'idle' : 'saved'); await refreshDrafts();
    } catch (err) { setError(err.response?.data?.error || t('media.compose.removeFailed')); }
    finally { uploadBusyRef.current = false; assetRevisionRef.current += 1; setAttachmentBusy(false); }
  };

  const moveAsset = async (assetId, delta) => {
    if (uploadBusyRef.current || transitioning || submitting) return;
    const from = assets.findIndex(item => item.id === assetId);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= assets.length) return;
    uploadBusyRef.current = true; assetRevisionRef.current += 1; setAttachmentBusy(true);
    const next = [...assets]; [next[from], next[to]] = [next[to], next[from]];
    setAssets(next);
    try { await reorderMediaAssets(draftId, next.map(item => item.id)); }
    catch (err) { setAssets(assets); setError(err.response?.data?.error || t('media.compose.reorderFailed')); }
    finally { uploadBusyRef.current = false; assetRevisionRef.current += 1; setAttachmentBusy(false); }
  };

  const updateAltText = async (asset, value) => {
    metadataRef.current.set(asset.id, value);
    await saveDraft();
  };

  const attachCaption = async (asset, file) => {
    if (!file || uploadBusyRef.current || transitioning || submitting) return;
    uploadBusyRef.current = true; assetRevisionRef.current += 1; setAttachmentBusy(true);
    try {
      const result = await uploadMediaCaption(draftId, asset.id, file, i18n.language?.split('-')[0] || 'en');
      setAssets(current => current.map(item => item.id === asset.id ? result.asset : item));
    } catch (err) { setError(err.response?.data?.error || t('media.compose.captionFailed')); }
    finally { uploadBusyRef.current = false; assetRevisionRef.current += 1; setAttachmentBusy(false); }
  };

  const addEntity = entity => {
    if (links.length >= 5) { setError(t('media.compose.maxLinks')); return; }
    if (links.some(link => link.link_type === linkType && String(link.target_id) === String(entity.target_id))) return;
    setLinks(current => [...current, {
      link_type: linkType, target_id: entity.target_id, name_snapshot: entity.name,
      price_snapshot_cents: entity.price_snapshot_cents, currency_code: entity.currency_code,
      thumbnail_url: entity.thumbnail_url,
    }]);
    setLinkQuery(''); setEntitySuggestions([]); setDirty(true);
  };

  const money = (cents, currency) => {
    if (cents == null || !currency) return '';
    const units = getCreditMinorUnits(currency);
    const amount = Number(cents) / (10 ** units);
    try { return new Intl.NumberFormat(i18n.language, { style: 'currency', currency }).format(amount); }
    catch { return `${currency} ${amount.toFixed(units)}`; }
  };

  const resetDraft = () => {
    sessionRef.current += 1; draftIdRef.current = ''; dirtyRef.current = false; creatingRef.current = null;
    metadataRef.current.clear();
    setBody(''); setLinks([]); setAssets([]); setUploads([]); setCommunityId(''); setDestination('main');
    setContentWarning(''); setContentWarningEnabled(false); setDraftId(''); setLoadedDraft(null); setDirty(false); setError(''); setSaveState('idle');
    requestIdRef.current = newRequestId(); creationPayloadRef.current = null;
    window.localStorage.removeItem(draftStorageKey); window.localStorage.removeItem(requestStorageKey);
    bodyRef.current?.focus();
  };

  const startNew = async () => {
    if (pendingUpload || submitting || transitioning) return;
    if (uploads.length && !(await confirmDestructive({
      title: t('media.compose.switchDraftTitle'),
      description: t('media.compose.switchDraftConfirm'),
      confirmLabel: t('media.compose.switchDraftConfirmLabel'),
    }))) return;
    setTransitioning(true);
    try {
      if ((dirty || creatingRef.current) && (!await saveDraft() || dirtyRef.current)
          && !(await confirmDestructive({
            title: t('media.compose.switchDraftTitle'),
            description: t('media.compose.switchDraftConfirm'),
            confirmLabel: t('media.compose.switchDraftConfirmLabel'),
          }))) return;
      await saveQueueRef.current;
      resetDraft();
    } finally { setTransitioning(false); }
  };

  const discard = async () => {
    if (!draftId || pendingUpload || transitioning) return;
    const confirmed = await confirmDestructive({
      title: t('media.compose.discardTitle'),
      description: t('media.compose.discardConfirm'),
      confirmLabel: t('media.compose.discardConfirmLabel'),
    });
    if (!confirmed) return;
    setTransitioning(true);
    try { await saveQueueRef.current; await deletePost(draftId); resetDraft(); await refreshDrafts(); }
    catch (err) { setError(err.response?.data?.error || t('media.compose.discardFailed')); }
    finally { setTransitioning(false); }
  };

  const selectDraft = async id => {
    if (pendingUpload || submitting || transitioning) return;
    if ((dirty || uploads.length) && !(await confirmDestructive({
      title: t('media.compose.switchDraftTitle'),
      description: t('media.compose.switchDraftConfirm'),
      confirmLabel: t('media.compose.switchDraftConfirmLabel'),
    }))) return;
    setTransitioning(true);
    try {
      await saveQueueRef.current;
      const data = await getDraft(id);
      sessionRef.current += 1;
      creatingRef.current = null;
      metadataRef.current.clear();
      creationPayloadRef.current = null;
      window.localStorage.removeItem(requestStorageKey);
      applyDraft(data.draft); setUploads([]); setError('');
    }
    catch (err) { setError(err.response?.data?.error || t('media.compose.draftLoadFailed')); }
    finally { setTransitioning(false); }
  };

  const submit = async event => {
    event.preventDefault(); setError(''); setErrorCode('');
    if (submitting || transitioning) return;
    if (publisherStatus !== 'ready' || selectedPublisher?.available === false) {
      setError(t(publisherStatus === 'loading' ? 'media.compose.publisherLoading' : 'media.compose.publisherUnavailable'));
      setErrorCode('media_publisher_unavailable');
      return;
    }
    if (!body.trim() && !assets.length && !links.length) { setError(t('media.compose.contentRequired')); bodyRef.current?.focus(); return; }
    if (pendingUpload || uploads.length) { setError(t('media.compose.uploadsPending')); return; }
    if (destination === 'space' && !communityId) { setError(t('media.compose.selectSpace')); setErrorCode('media_space_required'); return; }
    if (destination === 'nearby' && !locationLabel) { setError(t('media.compose.locationRequired')); return; }
    setSubmitting(true);
    try {
      const id = await saveDraft();
      if (!id || dirtyRef.current) return;
      if (!mountedRef.current) return;
      const result = await publishPost(id);
      window.localStorage.removeItem(draftStorageKey); window.localStorage.removeItem(requestStorageKey);
      navigate(`/media/post/${result.post.id}`);
    } catch (err) {
      const details = err.response?.data || {};
      setError(details.error || t('media.compose.createError')); setErrorCode(details.code || '');
      if (details.code === 'media_safety_pending') setSaveState('saved');
    } finally { setSubmitting(false); }
  };

  const stateText = saveState === 'saving' ? t('media.compose.saving')
    : saveState === 'saved' ? t('media.compose.saved')
      : saveState === 'offline' ? t('media.compose.offline')
        : saveState === 'error' ? t('media.compose.saveRetry') : t('media.compose.draftPrivate');
  const publisherLocation = locationLabel || t('media.compose.noLocation');
  const canVideo = selectedPublisher?.eligibility?.video === true;
  const publisherNeedsVerification = selectedPublisher && (selectedPublisher.available === false || selectedPublisher.verified !== true);

  return (
    <div className="media-compose-page">
      {destructiveDialog}
      <header className="media-compose-page-heading">
        <div><p className="media-page-kicker">{t('media.compose.kicker')}</p><h1>{t('media.compose.title')}</h1><p>{t('media.compose.subtitle')}</p></div>
        <button type="button" className="media-icon-button" onClick={() => refreshDrafts()} aria-label={t('media.compose.refreshDrafts')} data-track="ui.404e9b230a.1"><RefreshCw size={19} /></button>
      </header>
      <div className="media-compose-workspace">
        <aside className="media-drafts-panel" aria-label={t('media.compose.yourDrafts')}>
          <div className="media-drafts-heading"><div><h2>{t('media.compose.yourDrafts')}</h2><span>{drafts.length}</span></div><button type="button" onClick={startNew} data-track="ui.404e9b230a.2"><Plus size={17} />{t('media.compose.newDraft')}</button></div>
          <div className="media-drafts-list">
            {drafts.map(draft => <button type="button" key={draft.id} className={draft.id === draftId ? 'active' : ''} onClick={() => selectDraft(draft.id)} data-track="ui.404e9b230a.3"><span className="media-draft-icon"><FileText size={17} /></span><span><strong>{draft.body?.trim() || t('media.compose.untitledDraft')}</strong><small>{draft.display_name} · {draft.destination || 'main'} · {draft.assets?.length || 0} {t('media.compose.attachments')}</small><time>{new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(draft.updated_at || draft.created_at))}</time></span></button>)}
            {!drafts.length && <p>{t('media.compose.noDrafts')}</p>}
          </div>
          {draftCursor && <button type="button" className="media-drafts-more" onClick={() => refreshDrafts(true, draftCursor)} data-track="ui.404e9b230a.4">{t('media.compose.loadOlder')}</button>}
        </aside>

        <form data-mobile-composer="media-editor" className="media-compose-card" onSubmit={submit} noValidate data-track="ui.404e9b230a.5">
          <fieldset className="media-compose-fields" disabled={submitting || transitioning} aria-label={t('media.compose.title')}>
          <section className="media-publisher-row">
            <span className="media-publisher-avatar">{selectedPublisher?.avatar_url ? <img src={selectedPublisher.avatar_url} alt="" /> : <CircleUserRound size={27} />}</span>
            <div><span>{t('media.compose.postingAs')}</span><strong>{selectedPublisher?.display_name || t('media.compose.loadingPublisher')}</strong><small><MapPin size={13} />{publisherLocation}</small></div>
            {selectedPublisher?.verified && <ShieldCheck className="media-publisher-verified" size={20} aria-label={t('media.compose.verifiedPublisher')} />}
            <div className="media-publisher-picker">
              <select className="media-publisher-select" aria-label={t('media.compose.publisherLabel')} value={publisherKey} disabled={Boolean(draftId) || Boolean(creationPayloadRef.current) || publisherStatus !== 'ready'} onChange={event => setPublisherKey(event.target.value)}>
                {!selectedPublisher && <option value={publisherKey}>{t('media.compose.publisherUnavailable')}</option>}
                {publishers.map(publisher => <option key={publisher.key} value={publisher.key}>{publisher.display_name} · {publisher.actor_type}{publisher.verified === true ? ' · verified' : ` · ${t('media.compose.verificationRequired', 'verification required')}`}</option>)}
              </select>
              {publisherNeedsVerification && <div className="media-publisher-verification-state" role="status"><span><AlertTriangle size={15} aria-hidden="true" />{selectedPublisher.available === false ? t('media.compose.verificationRequired', 'Verification required') : t('media.compose.notVerified', 'Not verified')}</span><Link to={publisherVerificationHref(selectedPublisher)}>{t('media.verification.request')}</Link></div>}
              {selectedPublisher?.verified === true && <span className="media-publisher-verified-label"><ShieldCheck size={14} aria-hidden="true" />{t('media.compose.verifiedPublisher')}</span>}
            </div>
          </section>

          <section className="media-compose-editor">
            <label htmlFor="media-compose-body" className="sr-only">{t('media.compose.placeholder')}</label>
            <textarea id="media-compose-body" ref={bodyRef} value={body} onChange={event => change(setBody)(event.target.value)} placeholder={t('media.compose.placeholder')} maxLength={2000} rows={5} />
            <div className="media-editor-toolbar"><div className="media-emoji-control"><button type="button" aria-expanded={emojiOpen} onClick={() => setEmojiOpen(value => !value)} data-track="ui.404e9b230a.6"><Smile size={19} /><span className="sr-only">{t('media.compose.emoji')}</span></button>{emojiOpen && <div className="media-emoji-picker" role="group" aria-label={t('media.compose.emoji')}>{EMOJIS.map(emoji => <button type="button" key={emoji} onClick={() => { setBody(value => `${value}${emoji}`.slice(0, 2000)); setDirty(true); setEmojiOpen(false); bodyRef.current?.focus(); }} data-track="ui.404e9b230a.7">{emoji}</button>)}</div>}</div><button type="button" onClick={() => { replaceAssetIdRef.current = null; fileInputRef.current?.click(); }} data-track="ui.404e9b230a.8"><Paperclip size={19} /><span className="sr-only">{t('media.compose.addAttachment')}</span></button><span>{body.length}/2000</span></div>
          </section>

          <section className="media-compose-section">
            <div className="media-compose-section-heading"><div><h2>{t('media.compose.photosVideos')}</h2><p>{t('media.compose.uploadHint')}</p></div><span>{attachmentCount}/4</span></div>
            <div className={`media-drop-zone ${dragActive ? 'active' : ''}`} onDragOver={event => { event.preventDefault(); setDragActive(true); }} onDragLeave={() => setDragActive(false)} onDrop={event => { event.preventDefault(); setDragActive(false); void uploadFiles(event.dataTransfer.files); }}><Upload size={27} /><strong>{t('media.compose.dropFiles')}</strong><span>{t('media.compose.browseFiles')}</span><button type="button" onClick={() => { replaceAssetIdRef.current = null; fileInputRef.current?.click(); }} data-track="ui.404e9b230a.9">{t('media.compose.chooseFiles')}</button><input ref={fileInputRef} className="sr-only" type="file" aria-label={t('media.compose.chooseFiles')} multiple accept={MEDIA_FILE_ACCEPT} onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; void uploadFiles(files); }} /><input ref={replaceInputRef} hidden type="file" aria-label={t('media.compose.replaceAttachment')} accept={MEDIA_FILE_ACCEPT} onChange={event => { const files = Array.from(event.target.files || []); const target = replaceAssetIdRef.current; event.target.value = ''; replaceAssetIdRef.current = null; if (target) void uploadFiles(files, target); }} /></div>
            <p className="media-safety-note"><ShieldCheck size={15} />{t('media.compose.safetyNote')}</p>
            {(assets.length > 0 || uploads.length > 0) && <div className="media-attachment-list" aria-live="polite">
              {assets.map((asset, index) => { const Icon = attachmentIcon(asset); const state = assetState(asset); return <article key={asset.id} className={`media-attachment-card state-${state}`}><div className="media-attachment-preview">{asset.asset_type === 'image' && (asset.thumbnail_url || asset.url) ? <img src={asset.thumbnail_url || asset.url} alt="" /> : <Icon size={24} />}</div><div className="media-attachment-details"><strong>{asset.asset_type === 'video_link' ? asset.provider : t(`media.compose.assetTypes.${asset.asset_type}`)}</strong><span className="media-asset-state">{state === 'ready' && <Check size={14} />}{state === 'blocked' && <AlertTriangle size={14} />}{['scanning', 'processing'].includes(state) && <Loader2 className="media-spin" size={14} />}{t(`media.compose.assetStates.${state}`)}</span>{asset.asset_type === 'image' && <label>{t('media.compose.altText')}<input value={asset.alt_text || ''} maxLength={1000} onChange={event => { const value = event.target.value; metadataRef.current.set(asset.id, value); setAssets(current => current.map(item => item.id === asset.id ? { ...item, alt_text: value } : item)); setDirty(true); setSaveState('idle'); }} onBlur={event => void updateAltText(asset, event.target.value)} placeholder={t('media.compose.altTextPlaceholder')} /></label>}{asset.asset_type === 'video' && <label className="media-caption-upload">{t('media.compose.captionTrack')}<input type="file" accept="text/vtt,.vtt" onChange={event => void attachCaption(asset, event.target.files?.[0])} /><small>{asset.caption_storage_key ? t('media.compose.captionAttached') : t('media.compose.captionHint')}</small></label>}</div><div className="media-attachment-actions"><button type="button" disabled={index === 0} onClick={() => moveAsset(asset.id, -1)} aria-label={t('media.compose.moveEarlier')} data-track="ui.404e9b230a.10"><ArrowUp size={16} /></button><button type="button" disabled={index === assets.length - 1} onClick={() => moveAsset(asset.id, 1)} aria-label={t('media.compose.moveLater')} data-track="ui.404e9b230a.11"><ArrowDown size={16} /></button><button type="button" disabled={state === 'blocked'} onClick={() => { replaceAssetIdRef.current = asset.id; replaceInputRef.current?.click(); }} aria-label={t('media.compose.replaceAttachment')} data-track="ui.404e9b230a.12"><RefreshCw size={16} /></button><button type="button" disabled={state === 'blocked'} onClick={() => removeAsset(asset)} aria-label={t('media.compose.remove')} data-track="ui.404e9b230a.13"><Trash2 size={16} /></button></div></article>; })}
              {uploads.map(upload => <article key={upload.id} className={`media-attachment-card state-${upload.state}`}><div className="media-attachment-preview"><Loader2 className={upload.state === 'uploading' ? 'media-spin' : ''} size={24} /></div><div className="media-attachment-details"><strong>{upload.name}</strong><span>{upload.state === 'uploading' ? `${upload.progress}%` : upload.error}</span><progress max="100" value={upload.progress} /></div>{upload.state === 'uploading' && <button type="button" onClick={() => uploadControllersRef.current.get(upload.id)?.abort()} data-track="ui.404e9b230a.14">{t('media.compose.cancelUpload')}</button>}{upload.state === 'failed' && <button type="button" onClick={() => void uploadFiles([upload.file], upload.replaceAssetId, upload.id)} data-track="ui.404e9b230a.15">{t('media.compose.retry')}</button>}{upload.state === 'failed' && <button type="button" aria-label={t('media.compose.remove')} onClick={() => setUploads(current => current.filter(item => item.id !== upload.id))} data-track="ui.404e9b230a.16"><Trash2 size={16} /></button>}</article>)}
            </div>}
            <div className="media-external-video"><Link2 size={18} /><label><span>{t('media.compose.videoLabel')}</span><input type="url" value={externalUrl} onChange={event => setExternalUrl(event.target.value)} placeholder={t('media.compose.videoPlaceholder')} /></label><button type="button" onClick={addExternalVideo} disabled={!externalUrl.trim() || attachmentCount >= 4} data-track="ui.404e9b230a.17">{t('media.compose.attach')}</button></div>
            {!canVideo && <p className="media-inline-guidance"><ShieldCheck size={16} />{t('media.compose.videoVerification')} <Link to="/media/verification?returnTo=/media/compose">{t('media.compose.verifyNow')}</Link></p>}
          </section>

          <section className="media-compose-section">
            <div className="media-compose-section-heading"><div><h2>{t('media.compose.linkedOn')}</h2><p>{t('media.compose.linkHint')}</p></div><span>{links.length}/5</span></div>
            <div className="media-listing-picker"><select aria-label={t('media.compose.linkTypeLabel')} value={linkType} onChange={event => { setLinkType(event.target.value); setLinkQuery(''); setEntitySuggestions([]); }}>{LINK_TYPES.map(type => <option key={type} value={type}>{t(`media.compose.linkTypes.${type}`)}</option>)}</select><div><input aria-label={t('media.compose.entitySearchPlaceholder')} value={linkQuery} onChange={event => setLinkQuery(event.target.value)} placeholder={t('media.compose.entitySearchPlaceholder')} />{(searchingEntities || entitySuggestions.length > 0) && <div className="media-entity-suggestions" role="listbox">{searchingEntities && <span className="media-entity-suggestion-status">{t('media.compose.searchingEntities')}</span>}{entitySuggestions.map(entity => <button type="button" role="option" key={entity.target_id} onClick={() => addEntity(entity)} data-track="ui.404e9b230a.18">{entity.thumbnail_url ? <img src={entity.thumbnail_url} alt="" /> : <Link2 size={18} />}<span><strong>{entity.name}</strong><small>{t(`media.compose.linkTypes.${entity.link_type}`)}{entity.price_snapshot_cents != null ? ` · ${money(entity.price_snapshot_cents, entity.currency_code)}` : ''}</small></span><Plus size={16} /></button>)}</div>}</div></div>
            {links.length > 0 && <div className="media-selected-listings">{links.map((link, index) => <div key={`${link.link_type}:${link.target_id}`}><span><strong>{link.name_snapshot}</strong><small>{t(`media.compose.linkTypes.${link.link_type}`)}{link.price_snapshot_cents != null ? ` · ${money(link.price_snapshot_cents, link.currency_code)}` : ''}</small></span><button type="button" onClick={() => { setLinks(current => current.filter((_, itemIndex) => itemIndex !== index)); setDirty(true); }} aria-label={t('media.compose.remove')} data-track="ui.404e9b230a.19"><Trash2 size={16} /></button></div>)}</div>}
          </section>

          <section className="media-compose-section media-destination-section"><div className="media-compose-section-heading"><div><h2>{t('media.compose.postTo')}</h2><p>{t('media.compose.destinationHint')}</p></div></div><div className="media-destination-options" role="radiogroup" aria-label={t('media.compose.postTo')}>{['main', 'nearby', 'space'].map(value => <label key={value}><input type="radio" name="destination" value={value} checked={destination === value} onChange={() => change(setDestination)(value)} data-track="ui.404e9b230a.20" /><span><strong>{t(`media.compose.destinations.${value}.title`)}</strong><small>{value === 'nearby' ? t('media.compose.destinations.nearby.description', { location: publisherLocation }) : t(`media.compose.destinations.${value}.description`)}</small></span></label>)}</div>{destination === 'space' && <label className="media-compose-select">{t('media.compose.chooseSpace')}<select value={communityId} onChange={event => change(setCommunityId)(event.target.value)}><option value="">{t('media.compose.selectSpace')}</option>{communities.map(community => <option key={community.id} value={community.id}>{community.title}</option>)}</select></label>}</section>

          <section className="media-compose-section media-warning-section"><label><input type="checkbox" checked={contentWarningEnabled} onChange={event => { setContentWarningEnabled(event.target.checked); setDirty(true); }} data-track="ui.404e9b230a.21" /><span><strong>{t('media.compose.contentWarning')}</strong><small>{t('media.compose.contentWarningHint')}</small></span></label>{contentWarningEnabled && <input aria-label={t('media.compose.contentWarning')} value={contentWarning} maxLength={240} onChange={event => change(setContentWarning)(event.target.value)} placeholder={t('media.compose.contentWarningPlaceholder')} />}</section>
          {publisherStatus === 'error' && <div className="media-compose-error" role="alert">{t('media.compose.publisherUnavailable')}</div>}
          {processingNotice && <p className="media-status" role="status" data-processing-status={processingStatus || undefined}>{processingNotice}</p>}
          {error && <div className="media-compose-error" role="alert"><AlertTriangle size={18} /><span>{error}</span>{saveState === 'error' && <button type="button" onClick={() => saveDraft()} data-track="ui.404e9b230a.22">{t('media.compose.retry')}</button>}{(errorCode === 'media_video_didit_required' || errorCode === 'media_not_verified_poster') && <Link to="/media/verification?returnTo=/media/compose">{t(errorCode === 'media_video_didit_required' ? 'media.compose.resolve' : 'media.verification.request', { defaultValue: errorCode === 'media_video_didit_required' ? 'Resolve verification' : 'Request verification' })}</Link>}{errorCode === 'media_nearby_location_required' && <Link to="/media/verification?returnTo=/media/compose">{t('media.compose.resolve')}</Link>}</div>}

          <footer className="media-compose-actions"><span className={`media-save-state state-${saveState}`} aria-live="polite">{saveState === 'saving' ? <Loader2 className="media-spin" size={15} /> : saveState === 'saved' ? <Check size={15} /> : saveState === 'offline' || saveState === 'error' ? <AlertTriangle size={15} /> : <Save size={15} />}{stateText}</span><div><button type="button" className="media-secondary-button" onClick={() => saveDraft()} disabled={submitting || pendingUpload} data-track="ui.404e9b230a.23">{t('media.compose.saveDraft')}</button>{draftId && <button type="button" className="media-text-button media-danger-button" onClick={discard} disabled={submitting || pendingUpload} data-track="ui.404e9b230a.24">{t('media.compose.discardDraft')}</button>}<button type="button" className="media-text-button" onClick={startNew} disabled={submitting || pendingUpload} data-track="ui.404e9b230a.25">{t('media.compose.startNew')}</button><button type="submit" className="media-primary-button" disabled={submitting || pendingUpload || uploads.length > 0 || !selectedPublisher || selectedPublisher.available === false || publisherStatus !== 'ready'} data-track="ui.404e9b230a.26">{submitting ? <Loader2 className="media-spin" size={17} /> : null}{submitting ? t('media.compose.posting') : t('media.compose.publishPost')}<ChevronRight size={18} /></button></div></footer>
          </fieldset>
        </form>
      </div>
    </div>
  );
}
