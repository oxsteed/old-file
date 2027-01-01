import { isImeComposing } from '../../utils/keyboardInput.js';
import InboxNavigation from './InboxNavigation';
import { DeliveryAssignmentInbox, useDeliveryAssignmentInbox } from './DeliveryAssignmentInbox';
import NewMessagePicker from './NewMessagePicker.jsx';
import { MessageCallProvider } from './MessageCalls';
import useAppResume from '../../hooks/useAppResume';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  Archive,
  CheckCheck,
  ChevronDown,
  FileText,
  MessageSquare,
  RefreshCw,
  Search,
  Settings,
  Star,
  UserCheck,
  UserRoundCheck,
  X,
} from 'lucide-react';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../hooks/useSocket';
import PageShell from '../PageShell';
import PageMeta from '../PageMeta';
import { parseConversationStartParams, conversationStartRequestBody } from '../../utils/conversationStart';
import {
  isGuestConversation,
  conversationSide,
  conversationMatchesSide,
  hasHelperInboxWork,
  resolveInboxPersona,
} from '../../utils/inboxRole';
import ConversationThread from './ConversationThread';
import ConversationList from './ConversationList';
import ConversationAvatarRail from './ConversationAvatarRail';
import useMessageShortcuts from '../../hooks/useMessageShortcuts';
import MessageContextPanel from './MessageContextPanel';
import useMoneyContext from './useMoneyContext';
import './MsgMoney.css';
import PresenceDot from './PresenceDot';
import MessageToast, { playMessageAlertSound } from './MessageToast';
import { usePresence } from './usePresence';
import { SuggestDropdown } from '../SuggestDropdown';
import QuoteHistoryPanel from './QuoteHistoryPanel';
import GuestInquiryPanel from './GuestInquiryPanel';
import MessagesStarredList from './MessagesStarredList';
import {
  applyIncomingConversationUpdate,
  applySentConversationUpdate,
  applyConversationFlagUpdate,
  loadConversationDraftPreview,
  countNeedsReply,
  countVisibleUnread,
  matchesListFilter,
  rowHasUnread,
  scopeCounts,
  detailsExceptionCount,
} from './messengerShellState';
import { useMessageKeyboardNav } from './useMessageKeyboardNav';
import { conversationMatchesQuery } from './msgSearchUtils';
import { stripQuoteMarkers } from '../helperProfile/chat/messengerQuotes.js';
import { useMessageDisplayPrefs } from './useMessageDisplayPrefs';
import MessageSettingsPanel from './MessageSettingsPanel';
import { displayPrefClasses, isRtlLanguage } from './messageKeyboardNav';
import './MsgA11y.css';
import './MsgRtl.css';// Slice J (items 92, 95, 96, 99): pull-to-refresh, skeleton rows,
// optimistic re-sort on send, compact list mode.
import MobilePullToRefresh from './MobilePullToRefresh';
import SkeletonRows from './SkeletonRows';
import './MsgMobile.css';

import {
  archiveBusinessConversation,
  getBusinessConversations,
  restoreBusinessConversation,
} from '../../api/businessMessaging';
import '../../pages/MessagesPage.css';
import './SharedMessengerShell.css';
import './MsgShellV2.css';
import './MsgEmbeddedBubbles.css';
import './MessagesInbox.css';
import { useMobileTypingFocus } from './MobileTypingFocus';
import './MobileTypingFocus.css';
import { isRateLimited, settleSections } from '../../lib/asyncState';

const ARCHIVE_PAGE_SIZE = 50;
const CONVERSATIONS_PAGE_SIZE = 25;

function sortConversationsByActivity(list) {
  return [...list].sort((a, b) => {
    const ta = new Date(a.last_message_at || a.created_at || 0).getTime();
    const tb = new Date(b.last_message_at || b.created_at || 0).getTime();
    return tb - ta;
  });
}

function normalizeBusinessConversation(conversation, labels = {}) {
  const name = conversation.customer_name
    || conversation.subject
    || (conversation.conversation_type === 'team' ? labels.team : labels.business);
  return {
    ...conversation,
    other_user_name: conversation.other_user_name || name,
    job_title: conversation.job_title || conversation.subject || null,
    last_message_preview: conversation.last_message_preview || conversation.last_message || '',
    archived_at: conversation.status === 'archived'
      ? conversation.archived_at || conversation.updated_at || conversation.created_at
      : null,
  };
}

export default function MessagingWorkspace({ role = 'auto', businessId = null, embedded = false, avatarRail = true }) {
  const { t, i18n } = useTranslation();
  const { user, hasHelperAccess } = useAuth();
  const shellUserKey = user?.id || 'anon';
  const location = useLocation();
  const helperRoute = Boolean(businessId) || location.pathname.startsWith('/helper/messages') || role === 'helper';
  const basePath = businessId ? `/business/${businessId}/workspace/messages` : helperRoute ? '/helper/messages' : '/messages';
  const { conversationId: routeConversationId, inquiryId } = useParams();
  const navigate = useNavigate();
  const { socket, connected } = useSocket();
  // Ref mirror so socket handlers can check list membership without
  // re-subscribing on every render.
  const conversationsRef = useRef([]);
  const muteRequestsRef = useRef(new Set());
  // Last known socket state: a false->true transition means a reconnect.
  const wasConnectedRef = useRef(connected);

  const [embeddedConversationId, setEmbeddedConversationId] = useState(null);
  const [embeddedInquiryId, setEmbeddedInquiryId] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [archivedConversations, setArchivedConversations] = useState([]);
  const [archivedTotal, setArchivedTotal] = useState(0);
  const [embeddedArchived, setEmbeddedArchived] = useState(false);
  const [archivedLoading, setArchivedLoading] = useState(false);
  const [archivedError, setArchivedError] = useState('');
  const [archivedHasMore, setArchivedHasMore] = useState(false);
  const [archivedOffset, setArchivedOffset] = useState(0);
  const [archiveActionId, setArchiveActionId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // Pagination internals live in a ref so fetchConversations keeps a stable
  // identity; the button only needs the rendered hasMore/loading flags.
  const convPageRef = useRef({ offset: 0, guestOffset:0, regularMore:false, guestMore:false, hasMore: false, loadingMore: false });
  // D-2465: latest fetch wins. Resume, socket fallback, filter change,
  // and manual refresh can overlap; a slower earlier response must
  // never overwrite the newer list or clear its loading state.
  const convFetchSeqRef = useRef(0);
  const archivedFetchSeqRef = useRef(0);
  const fetchArchivedRef = useRef(null);
  const [businessCanReply, setBusinessCanReply] = useState(false);
  const canManageThreads = !businessId || businessCanReply;
  const [convHasMore, setConvHasMore] = useState(false);
  const [convLoadingMore, setConvLoadingMore] = useState(false);
  // Only non-sensitive filters belong in shareable URLs. Keep names
  // and search text in this account's workspace while switching threads.
  const [searchParams, setSearchParams] = useSearchParams();
  const showArchived = embedded ? embeddedArchived : searchParams.get('archive') === '1';
  const [query, setQueryState] = useState(() => (embedded ? '' : searchParams.get('q') || ''));
  const [filter, setFilterState] = useState(() => {
    const value = embedded ? 'all' : searchParams.get('filter') || 'all';
    return ['all', 'unread', 'needs-reply', 'bookings', 'active-jobs', 'guests', 'pinned', 'starred', 'muted'].includes(value) ? value : 'all';
  });
  const [sideFilter, setSideFilterState] = useState(() => {
    const value = embedded ? 'all' : searchParams.get('side') || 'all';
    return ['all', 'helper', 'customer'].includes(value) ? value : 'all';
  });
  const [newInbound, setNewInbound] = useState(new Set());
  // Slice A (item 9): bulk select mode for triaging many leads.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [showQuoteHistory, setShowQuoteHistory] = useState(false);
  // Slice I (item 83): server-persisted display prefs; the workspace root
  // carries the pref classes and the settings panel lives in the toolbar.
  const { prefs: displayPrefs, loading: displayPrefsLoading, savePrefs: saveDisplayPrefs, loadError: displayPrefsError, retry: retryDisplayPrefs } = useMessageDisplayPrefs();
  const [showWorkspaceSettings, setShowWorkspaceSettings] = useState(false);  // Slice H (items 79, 80): mark-all-read + new-message toasts.
  const [messageToasts, setMessageToasts] = useState([]);
  const [businessFilter, setBusinessFilter] = useState('all');
  const [managedBusinesses, setManagedBusinesses] = useState([]);
  const [starting, setStarting] = useState(false);
  // Slice J, item 99: compact list mode, persisted per browser.
  const [compactListMode, setCompactListMode] = useState(() => {
    try { return localStorage.getItem('oxs:msg-compact-list') === 'on'; } catch { return false; }
  });
  // v2 slice 3 (D-1657): the advanced/saved-search drawer (the existing
  // ConversationListSearch panel: date/sender/attachment filters plus the
  // server-side saved searches) is closed until the filter icon opens it.
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [railExpanded, setRailExpanded] = useState(() => {
    try { return localStorage.getItem(`oxs:msg-rail-expanded:${shellUserKey}`) === 'on'; } catch { return false; }
  });
  const [railMobileOpen, setRailMobileOpen] = useState(false);
  const [newMessageOpen, setNewMessageOpen] = useState(false);
  // v2 slice 3 (D-1667): right-panel collapse, persisted per browser; when
  // collapsed the center pane expands into the freed column.
  const [contextPanelCollapsed, setContextPanelCollapsed] = useState(() => {
    try { return localStorage.getItem('oxs:msg-context-collapsed') === 'on'; } catch { return false; }
  });
  // v2 slice 3 (D-1666): Ctrl/Cmd+K focuses the left-pane search input.
  // The hook falls back to the advanced-search input when this ref is empty.
  const listSearchInputRef = useRef(null);
  // Mobile refactor v2 shell state. The expand arrow state is remembered
  // per user; the search row and the single-open accordion sections are
  // session state. The gesture hint shows once per user.
  const [filtersOpen, setFiltersOpen] = useState(() => {
    try { return localStorage.getItem(`oxs:msg-filters-open:${shellUserKey}`) === 'on'; } catch { return false; }
  });
  const [searchOpen, setSearchOpen] = useState(!embedded);
  const [openSection, setOpenSection] = useState(null); // advanced | archived | starred | settings
  const [hintSeen, setHintSeen] = useState(() => {
    try { return localStorage.getItem(`oxs:msg-hint-seen:${shellUserKey}`) === 'on'; } catch { return false; }
  });
  const [detailsOpen, setDetailsOpen] = useState(() => {
    try { return localStorage.getItem(`oxs:msg-details-open:${shellUserKey}`) === 'on'; } catch { return false; }
  });
  const [wideInbox, setWideInbox] = useState(() => typeof window !== 'undefined'
    && Boolean(window.matchMedia?.('(min-width: 1280px)').matches));
  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 1280px)');
    if (!media) return undefined;
    const update = () => {
      setWideInbox(media.matches);
      if (!media.matches) setDetailsOpen(false);
    };
    media.addEventListener('change', update);
    update();
    return () => media.removeEventListener('change', update);
  }, []);
  const [focusMode, setFocusMode] = useState(() => {
    try { return localStorage.getItem(`oxs:msg-focus-mode:${shellUserKey}`) === 'on'; } catch { return false; }
  });
  useEffect(() => {
    try { localStorage.setItem(`oxs:msg-details-open:${shellUserKey}`, detailsOpen ? 'on' : 'off'); } catch { /* ignore */ }
  }, [detailsOpen, shellUserKey]);
  // D-3213: Escape closes Details; opening Details always uncollapses
  // the panel so a remembered collapsed rail never reads as blank.
  useEffect(() => {
    if (!detailsOpen) return undefined;
    const onKey = (event) => { if (!isImeComposing(event) && event.key === 'Escape') setDetailsOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [detailsOpen]);
  useEffect(() => { if (detailsOpen) setContextPanelCollapsed(false); }, [detailsOpen]);
  useEffect(() => {
    try { localStorage.setItem(`oxs:msg-focus-mode:${shellUserKey}`, focusMode ? 'on' : 'off'); } catch { /* ignore */ }
  }, [focusMode, shellUserKey]);
  useEffect(() => {
    try { localStorage.setItem(`oxs:msg-filters-open:${shellUserKey}`, filtersOpen ? 'on' : 'off'); } catch { /* ignore */ }
  }, [filtersOpen, shellUserKey]);
  useEffect(() => {
    try { localStorage.setItem(`oxs:msg-rail-expanded:${shellUserKey}`, railExpanded ? 'on' : 'off'); } catch { /* ignore */ }
  }, [railExpanded, shellUserKey]);
  const dismissHint = () => {
    setHintSeen(true);
    try { localStorage.setItem(`oxs:msg-hint-seen:${shellUserKey}`, 'on'); } catch { /* ignore */ }
  };
  const toggleSection = (section) => {
    const next = openSection === section ? null : section;
    setOpenSection(next);
    setShowAdvancedFilters(next === 'advanced');
  };
  // URL-held list state writers (replace, never push, so typing in
  // search does not flood history; opening a thread pushes one entry).
  const writeListParams = (patch) => {
    if (embedded) return;
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(patch)) {
        if (!value || value === 'all') next.delete(key);
        else next.set(key, value);
      }
      return next;
    }, { replace: true });
  };
  const setQuery = setQueryState;
  const setFilter = (value) => { setFilterState(value); writeListParams({ filter: value }); };
  const setSideFilter = (value) => { setSideFilterState(value); writeListParams({ side: value }); };
  const setShowArchived = (value) => {
    if (embedded) setEmbeddedArchived(value);
    else writeListParams({ archive: value ? '1' : null });
  };
  // Picking a rail item closes the mobile drawer; the expanded desktop
  // rail stays open until the user collapses it (it only overlays the
  // inbox below the desktop breakpoint).
  const closeRailAfterPick = () => {
    setRailMobileOpen(false);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) setRailExpanded(false);
  };
  const selectRailView = (value) => {
    if (value === 'archived') {
      setShowArchived(true);
    } else {
      setShowArchived(false);
      setFilter(value);
    }
    closeRailAfterPick();
  };
  const selectRailScope = (value) => {
    setSideFilter(value);
    closeRailAfterPick();
  };
  const selectRailBusiness = (value) => {
    setBusinessFilter(value);
    setLoading(true);
    closeRailAfterPick();
  };
  const listSearchString = (archive = showArchived) => {
    if (embedded) return '';
    const params = new URLSearchParams();
    if (filter !== 'all') params.set('filter', filter);
    if (sideFilter !== 'all') params.set('side', sideFilter);
    if (archive) params.set('archive', '1');
    const text = params.toString();
    return text ? `?${text}` : '';
  };

  // Back/forward re-drives filters and side without serializing the search.
  useEffect(() => {
    if (embedded) return;
    if (searchParams.has('q')) {
      // Consume legacy deep links once and scrub the address bar.
      setQueryState(searchParams.get('q') || '');
      writeListParams({ q: null });
    }
    const nextFilter = searchParams.get('filter') || 'all';
    const nextSide = searchParams.get('side') || 'all';
    setFilterState((value) => {
      const valid = ['all', 'unread', 'needs-reply', 'bookings', 'active-jobs', 'guests', 'pinned', 'starred', 'muted'].includes(nextFilter) ? nextFilter : 'all';
      return value === valid ? value : valid;
    });
    setSideFilterState((value) => {
      const valid = ['all', 'helper', 'customer'].includes(nextSide) ? nextSide : 'all';
      return value === valid ? value : valid;
    });
  }, [embedded, searchParams]);

  useEffect(() => {
    try { localStorage.setItem('oxs:msg-context-collapsed', contextPanelCollapsed ? 'on' : 'off'); } catch { /* ignore */ }
  }, [contextPanelCollapsed]);

  // The app-wide observeMobileViewport publishes --msg-visual-height and
  // --msg-keyboard-inset; this workspace must not install a competing observer.
  useEffect(() => {
    try { localStorage.setItem('oxs:msg-compact-list', compactListMode ? 'on' : 'off'); } catch { /* ignore */ }
  }, [compactListMode]);

  // Dependencies are evaluated during render, so initialize the list state
  // before registering its ref mirror effect.
  useEffect(() => { conversationsRef.current = conversations; }, [conversations]);

  const conversationId = embedded ? embeddedConversationId : routeConversationId;
  const selectedInquiryId = embedded ? embeddedInquiryId : inquiryId;
  const selectedGuestId = selectedInquiryId || (String(conversationId || '').startsWith('guest-')
    ? String(conversationId).replace(/^guest-/i, '')
    : null);
  const selectedId = selectedGuestId ? `guest-${selectedGuestId}` : conversationId || null;
  const hasThread = Boolean(conversationId || selectedInquiryId);
  const typingWorkspaceRef = useRef(null);
  const exitTypingFocus = useMobileTypingFocus(typingWorkspaceRef, selectedId);
  useEffect(() => {
    setDetailsOpen(!embedded && wideInbox && hasThread);
  }, [conversationId, selectedInquiryId, embedded, wideInbox, hasThread]);
  // Slice G (item 70): Ctrl/Cmd+K focuses the list search, Ctrl/Cmd+F
  // opens in-thread search (dispatched as an event; the thread owns its
  // panel). v2 slice 3 (D-1666): the hook now takes the left-pane search
  // input ref, so Ctrl/Cmd+K focuses the visible search even while the
  // advanced-search drawer is closed; it falls back to that input's id.
  useMessageShortcuts({
    threadOpen: hasThread,
    listSearchRef: listSearchInputRef,
    onOpenThreadSearch: () => window.dispatchEvent(new CustomEvent('oxs:msg-open-thread-search')),
    onOpenListSearch: () => setSearchOpen(true),
  });
  const userId = user?.id || null;
  const muteScopeRef = useRef(null);
  muteScopeRef.current = JSON.stringify([userId, businessId]);
  const inboxMoney = useMoneyContext(
    userId && !businessId && !selectedGuestId ? conversationId : null, userId,
  );
  const showHelperInbox = hasHelperInboxWork(userId, conversations, hasHelperAccess || helperRoute);
  const dualRole = showHelperInbox && conversations.some((conv) => conversationSide(userId, conv) === 'customer');
  // v2 (D-1641): the inbox list groups by the workspace persona.
  const inboxPersona = resolveInboxPersona({ businessId, helperRoute, sideFilter, showHelperInbox });

  useEffect(() => {
    if (businessId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const settled = await settleSections({
          owned: api.get('/businesses'),
          managed: api.get('/businesses/managed'),
        });
        if (settled.hasFailure && !cancelled) {
          // A failed business list must not read as "no businesses":
          // the filter would silently vanish. Keep what loaded and
          // surface the partial failure with the list error banner.
          setLoadError(t('messages.businessListFailed'));
        }
        const all = [
          ...(settled.values.owned?.data.businesses || []).map((b) => ({ id: b.id, name: b.business_name })),
          ...(settled.values.managed?.data.businesses || []).map((b) => ({ id: b.id, name: b.business_name })),
        ];
        const seen = new Set();
        if (cancelled) return;
        setManagedBusinesses(all.filter((b) => {
          if (seen.has(b.id)) return false;
          seen.add(b.id);
          return true;
        }));
      } catch {
        // ignore
      }
    })();
    return () => { cancelled = true; };
  }, [businessId, t]);

  // Paginated conversation list (server limit/offset + hasMore). `append`
  // loads the next page; otherwise the list resets to the first page.
  const fetchConversations = useCallback(async ({ append = false } = {}) => {
    const page = convPageRef.current;
    if (append && (page.loadingMore || !page.hasMore)) return;
    const fetchSeq = ++convFetchSeqRef.current;
    const isCurrentFetch = () => convFetchSeqRef.current === fetchSeq;
    try {
      setLoadError('');
      if (append) {
        page.loadingMore = true;
        setConvLoadingMore(true);
      } else {
        setLoading(true);
      }
      if (businessId) {
        const offset=append?page.offset:0,guestOffset=append?page.guestOffset:0;
        const readRegular=!append||page.regularMore,readGuests=!append||page.guestMore;
        const settled=await settleSections({
          conversations:readRegular?getBusinessConversations(businessId,{limit:50,offset,search:query||undefined}).then(value=>{if(!Array.isArray(value?.conversations)||!Number.isSafeInteger(Number(value?.total))||value.total==null||Number(value.total)<0)throw new Error('Invalid scoped conversation page');return value;}):Promise.resolve(null),
          guestInquiries:readGuests?api.get('/messages/guest-inquiries',{params:{business_id:businessId,limit:50,offset:guestOffset,search:query||undefined}}).then(value=>{if(!Array.isArray(value?.data))throw new Error('Invalid scoped guest page');return value;}):Promise.resolve(null)
        });
        if(!isCurrentFetch())return;
        if(settled.allFailed)throw settled.errors.conversations||settled.errors.guestInquiries;
        const payload=settled.values.conversations;
        if(readRegular&&!settled.errors.conversations)setBusinessCanReply(payload?.permissions?.canReply===true);
        if(settled.hasFailure)setLoadError(isRateLimited(settled.errors.guestInquiries||settled.errors.conversations)?t('messages.rateLimitedWait'):t('messages.partialLoadFailed'));
        const regular=(payload?.conversations||[]).map(conversation=>normalizeBusinessConversation(conversation,{team:t('messages.teamConversation'),business:t('messages.businessConversation')}));
        const guest=Array.isArray(settled.values.guestInquiries?.data)?settled.values.guestInquiries.data:[];
        setConversations(previous=>{const initial=append?previous:[];const seen=new Set(initial.map(item=>String(item.id)));return sortConversationsByActivity([...initial,...[...guest,...regular].filter(item=>!seen.has(String(item.id)))]);});
        if(readRegular&&!settled.errors.conversations){page.offset=offset+regular.length;page.regularMore=page.offset<Number(payload?.total)&&regular.length>0;}else if(!append){page.offset=0;page.regularMore=true;}
        if(readGuests&&!settled.errors.guestInquiries){page.guestOffset=guestOffset+guest.length;page.guestMore=guest.length===50;}else if(!append){page.guestOffset=0;page.guestMore=true;}
        page.hasMore=page.regularMore||page.guestMore;setConvHasMore(page.hasMore);
        return;
      }
      const baseParams = businessFilter !== 'all' ? { business_id: businessFilter } : undefined;
      const offset = append ? page.offset : 0;
      const params = { ...(baseParams || {}), limit: CONVERSATIONS_PAGE_SIZE, offset };
      const settled = await settleSections({
        conversations: api.get('/messages/conversations', { params }),
        guestInquiries: append
          ? Promise.resolve({ data: [] })
          : api.get('/messages/guest-inquiries', { params: baseParams }),
      });
      if (settled.errors.conversations) throw settled.errors.conversations;
      if (settled.hasFailure && isCurrentFetch()) {
        setLoadError(isRateLimited(settled.errors.guestInquiries || settled.errors.conversations)
          ? t('messages.rateLimitedWait') : t('messages.partialLoadFailed'));
      }
      const convRes = settled.values.conversations || { data: { conversations: [], hasMore: false } };
      const guestRes = settled.values.guestInquiries || { data: [] };
      // The paginated shape is { conversations, hasMore }; a bare array is the
      // legacy full-list shape (treated as a single complete page).
      if (!isCurrentFetch()) return;
      const payload = convRes.data;
      const convList = Array.isArray(payload) ? payload : (payload?.conversations || []);
      const pageHasMore = Array.isArray(payload) ? false : Boolean(payload?.hasMore);
      const guestList = Array.isArray(guestRes.data) ? guestRes.data : [];
      if (append) {
        setConversations((previous) => {
          const seen = new Set(previous.map((conv) => String(conv.id)));
          const fresh = convList.filter((conv) => !seen.has(String(conv.id)));
          return sortConversationsByActivity([...previous, ...fresh]);
        });
        page.offset = offset + convList.length;
      } else {
        setConversations(sortConversationsByActivity([...guestList, ...convList]));
        page.offset = convList.length;
      }
      page.hasMore = pageHasMore;
      setConvHasMore(pageHasMore);
    } catch (err) {
      if (!isCurrentFetch()) return;
      console.error('Failed to load conversations:', err?.response?.status);
      setLoadError(isRateLimited(err) ? t('messages.rateLimitedWait') : t('messages.loadFailed'));
    } finally {
      if (isCurrentFetch()) {
        setLoading(false);
        page.loadingMore = false;
        setConvLoadingMore(false);
      }
    }
  }, [businessId, businessFilter, businessId?query:'', t]);

  const fetchArchived = useCallback(async ({ append = false } = {}) => {
    // D-2465: a refresh after archive/restore supersedes an in-flight
    // archived fetch instead of being dropped by the loading guard,
    // which left the restored row sitting in the archived list.
    const fetchSeq = ++archivedFetchSeqRef.current;
    const isCurrentFetch = () => archivedFetchSeqRef.current === fetchSeq;
    const nextOffset = append ? archivedOffset : 0;
    try {
      setArchivedLoading(true);
      setArchivedError('');
      if (businessId) {
        const data = await getBusinessConversations(businessId, {
          archived_only: 'true',
          limit: ARCHIVE_PAGE_SIZE,
          offset: nextOffset,
        });
        if (!isCurrentFetch()) return;
        setBusinessCanReply(data?.permissions?.canReply === true);
        const incoming = (data?.conversations || []).map((conversation) => normalizeBusinessConversation(conversation, { team: t('messages.teamConversation'), business: t('messages.businessConversation') }));
        setArchivedConversations((previous) => {
          if (!append) return incoming;
          const seen = new Set(previous.map((item) => String(item.id)));
          return [...previous, ...incoming.filter((item) => !seen.has(String(item.id)))];
        });
        setArchivedOffset(nextOffset + incoming.length);
        setArchivedHasMore(nextOffset + incoming.length < (Number(data?.total) || 0));
        setArchivedTotal(Number(data?.total) || incoming.length);
      } else {
        const { data } = await api.get('/messages/archived', {
          params: { limit: ARCHIVE_PAGE_SIZE, offset: nextOffset },
        });
        if (!isCurrentFetch()) return;
        const incoming = Array.isArray(data?.archived) ? data.archived : [];
        setArchivedConversations((previous) => {
          if (!append) return incoming;
          const seen = new Set(previous.map((item) => String(item.id)));
          return [...previous, ...incoming.filter((item) => !seen.has(String(item.id)))];
        });
        setArchivedOffset(nextOffset + incoming.length);
        setArchivedHasMore(Boolean(data?.hasMore));
        setArchivedTotal(Number(data?.total) || incoming.length);
      }
    } catch (err) {
      if (!isCurrentFetch()) return;
      setArchivedError(isRateLimited(err) ? t('messages.rateLimitedWait') : t('messages.loadFailed'));
      toast.error(isRateLimited(err) ? t('messages.rateLimitedWait') : t('messages.loadFailed'));
    } finally {
      if (isCurrentFetch()) setArchivedLoading(false);
    }
  }, [archivedOffset, businessId, t]);

  useEffect(() => { fetchArchivedRef.current = fetchArchived; }, [fetchArchived]);
  useEffect(() => {
    if (!embedded || showArchived) void fetchArchivedRef.current?.();
  }, [embedded, showArchived]);

  useAppResume(fetchConversations);

  useEffect(() => {
    setLoading(true);
    fetchConversations();
  }, [fetchConversations]);

  useEffect(() => {
    const refreshAfterRead = (event) => {
      const conversationId = String(event?.detail?.conversationId || '');
      if (conversationId) {
        setNewInbound((previous) => {
          if (!previous.has(conversationId)) return previous;
          const next = new Set(previous);
          next.delete(conversationId);
          return next;
        });
      }
      void fetchConversations();
    };
    window.addEventListener('oxsteed:messages-read', refreshAfterRead);
    return () => window.removeEventListener('oxsteed:messages-read', refreshAfterRead);
  }, [fetchConversations]);

  // Slice J, item 96: optimistic re-sort on send. The thread dispatches
  // oxs:conversation-sent the moment the user sends; the list jumps to
  // the top immediately instead of waiting for the socket echo.
  useEffect(() => {
    const handleSent = (event) => {
      if (String(event?.detail?.workspaceBusinessId || '') !== String(businessId || '')) return;
      const id = String(event?.detail?.conversationId || '');
      if (!id) return;
      const updated = applySentConversationUpdate(conversationsRef.current, id, {
        lastMessage: event?.detail?.message?.content,
        lastMessageAt: event?.detail?.message?.created_at,
      });
      if (updated) { conversationsRef.current = updated; setConversations(updated); }
    };
    window.addEventListener('oxs:conversation-sent', handleSent);
    return () => window.removeEventListener('oxs:conversation-sent', handleSent);
  }, [businessId]);

  // Targeted list update for an inbound socket message: refresh the
  // conversation's snippet/timestamp and re-sort. Falls back to a full
  // refetch only when the conversation is unknown (brand-new thread).
  // Slice A (item 6, D-1458): an inbound message for a conversation that is
  // not open bumps that row's unread_count by one so the badge shows the
  // real number; muted rows stay silent.
  // The personal room, conversation room and profile channel can all
  // deliver the same durable row. Deduplicate before badges AND sound.
  const recentDeliveries = useRef(new Set());
  const applyInboundMessage = useCallback(({ conversationId: id, message, notificationAllowed }) => {
    if (!id) {
      void fetchConversations();
      return;
    }
    const targetId = String(id);
    if (message?.id != null) {
      const key = JSON.stringify([userId, businessId, targetId, String(message.id)]);
      const recent = recentDeliveries.current;
      if (recent.has(key)) return;
      recent.add(key);
      if (recent.size > 512) recent.delete(recent.values().next().value);
    }
    const target = conversationsRef.current.find((conv) => String(conv.id) === targetId);
    const senderId = message?.sender_id ?? message?.senderId;
    const isOwn = senderId != null
      ? String(senderId) === String(userId)
      : message?.sender_type === 'helper';
    const isOpen = targetId === String(selectedId) && document.visibilityState === 'visible';
    const muted = Boolean(target?.is_muted);
    const inboundUnread = !isOwn && !isOpen;
    const canNotify = !muted && notificationAllowed !== false && message?.notificationAllowed !== false;
    const updated = applyIncomingConversationUpdate(conversationsRef.current, targetId, {
      lastMessage: message?.content ?? message?.last_message ?? message?.message,
      lastMessageAt: message?.created_at,
      lastMessageSenderId: senderId ?? null,
      viewerId: userId,
      unreadDelta: inboundUnread ? 1 : 0,
    });
    if (updated) {
      conversationsRef.current = updated;
      setConversations(updated);
    } else {
      void fetchConversations();
    }
    if (inboundUnread) {
      setNewInbound((prev) => {
        const next = new Set(prev);
        next.add(targetId);
        return next;
      });
      if (!canNotify) return;
      // Slice H (items 75, 80): toast with preview + Reply shortcut when
      // the user is elsewhere on the page, plus the alert sound.
      playMessageAlertSound();
      const toastId = message?.id ? `msg-${message.id}` : `msg-${targetId}-${Date.now()}`;
      setMessageToasts((prev) => {
        if (prev.some((item) => item.id === toastId)) return prev;
        const next = [...prev, {
          id: toastId,
          conversationId: targetId,
          messageId: message?.id || null,
          senderName: message?.sender_name || message?.senderName || '',
          // D-1633: a toast for a quote-status message shows its label,
          // never the raw [quote_status:...] marker or quote id.
          preview: stripQuoteMarkers(String(message?.content ?? message?.last_message ?? message?.message ?? '')).slice(0, 140),
        }];
        return next.slice(-3);
      });
    } else if (!isOwn && canNotify) {
      playMessageAlertSound();
    }
  }, [fetchConversations, selectedId, userId, businessId]);

  useEffect(() => {
    if (!socket) return undefined;
    const handleMessageNew = (payload) => {
      if (businessId) return;
      applyInboundMessage(payload || {});
    };
    const handleProfileChat = (payload) => {
      if (businessId) {
        if (payload?.guestInquiry) void fetchConversations();
        return;
      }
      const guestId = payload?.guestInquiryId ?? payload?.guestSessionId;
      if (payload?.guestInquiry && guestId != null) {
        applyInboundMessage({ conversationId: `guest-${guestId}`, message: payload?.message, notificationAllowed: payload?.notificationAllowed });
        return;
      }
      if (payload?.conversationId) applyInboundMessage(payload);
    };
    const handleMessagesRead = (payload) => {
      if (businessId) return;
      if (String(payload?.readBy) !== String(userId)) return;
      const id = String(payload?.conversationId || '');
      if (!id) return;
      // Targeted: clear the unread state instead of refetching the list.
      setNewInbound((previous) => {
        if (!previous.has(id)) return previous;
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
      setConversations((previous) =>
        previous.map((conv) => (String(conv.id) === id ? { ...conv, unread_count: 0 } : conv))
      );
    };
    let businessRefresh;
    const handleBusinessConversation = (payload) => {
      if (!businessId || String(payload?.business_id) !== String(businessId)) return;
      clearTimeout(businessRefresh);
      businessRefresh = setTimeout(() => {
        void fetchConversations();
        if (showArchived) void fetchArchived();
      }, 100);
    };
    const handleArchiveUpdated = (payload) => {
      const changedId = payload?.conversationId;
      if (!changedId || businessId) return;
      if (payload?.status === 'archived') {
        // Targeted: drop the archived thread from the active list.
        setConversations((previous) =>
          previous.filter((conv) => String(conv.id) !== String(changedId))
        );
      } else {
        void fetchConversations();
      }
      if (showArchived) fetchArchived();
    };
    const handleListFlag = (payload) => {
      if (businessId) return;
      const field = { pinned: 'is_pinned', muted: 'is_muted', starred: 'is_starred' }[payload?.flag];
      if (!field || !payload?.conversationId) return;
      const apply = (previous) => previous.map((item) => (
        String(item.id) === String(payload.conversationId) ? { ...item, [field]: Boolean(payload.value) } : item
      ));
      setConversations(apply);
      setArchivedConversations(apply);
    };
    socket.on('conversation:list_flag_updated', handleListFlag);
    socket.on('message:new', handleMessageNew);
    socket.on('profile_chat:new_message', handleProfileChat);
    socket.on('messages:read', handleMessagesRead);
    if (businessId) socket.on('business_inbox:conversation', handleBusinessConversation);
    if (businessId) socket.on('business_inbox:message', handleBusinessConversation);
    if (!businessId) socket.on('conversation:archive_updated', handleArchiveUpdated);
    return () => {
      clearTimeout(businessRefresh);
      socket.off('conversation:list_flag_updated', handleListFlag);
      socket.off('message:new', handleMessageNew);
      socket.off('profile_chat:new_message', handleProfileChat);
      socket.off('messages:read', handleMessagesRead);
      if (businessId) socket.off('business_inbox:conversation', handleBusinessConversation);
      if (businessId) socket.off('business_inbox:message', handleBusinessConversation);
      if (!businessId) socket.off('conversation:archive_updated', handleArchiveUpdated);
    };
  }, [businessId, fetchArchived, fetchConversations, showArchived, socket, userId, applyInboundMessage]);

  // Full refetch only as a fallback: after a socket reconnect we may have
  // missed events, so re-sync the first page once.
  useEffect(() => {
    const wasConnected = wasConnectedRef.current;
    wasConnectedRef.current = connected;
    if (connected && !wasConnected && conversationsRef.current.length > 0) {
      void fetchConversations();
    }
  }, [connected, fetchConversations]);

  useEffect(() => {
    const start = parseConversationStartParams(location.search);
    if (businessId) return undefined;
    const body = conversationStartRequestBody(start);
    if (!body) return undefined;
    let cancelled = false;
    setStarting(true);
    api.post('/messages/conversations', body)
      .then((res) => {
        if (cancelled || !res.data?.id) return;
        navigate(`${basePath}/${res.data.id}`, { replace: true });
      })
      .catch((err) => {
        const message = isRateLimited(err) ? t('messages.rateLimitedWait') : t('messages.startFailed');
        toast.error(message);
      })
      .finally(() => {
        if (!cancelled) setStarting(false);
      });
    return () => { cancelled = true; };
  }, [location.search, basePath, businessId, navigate, t]);

  const seededId=embedded&&businessId?searchParams.get('conversationId'):null;
  const clearSeed=()=>{if(seededId)setSearchParams(prev=>{const next=new URLSearchParams(prev);next.delete('conversationId');return next;},{replace:true});};
  useEffect(()=>{
    if(!seededId||!businessId||!embedded)return;
    let current=true;const abort=new AbortController();
    if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(seededId)){setLoadError(t('messages.loadFailed'));return;}
    api.get(`/businesses/${businessId}/messages/${seededId}`,{params:{limit:1,markRead:false},signal:abort.signal}).then(({data})=>{
      if(!current)return;
      if(String(data?.id)!==seededId||String(data?.business_id)!==String(businessId))throw Error('scope mismatch');
      const row=normalizeBusinessConversation(data,{team:t('messages.teamConversation'),business:t('messages.businessConversation')});
      setConversations(prev=>prev.some(x=>String(x.id)===seededId)?prev:[row,...prev]);
      setEmbeddedInquiryId(null);setEmbeddedConversationId(seededId);
    }).catch(()=>{if(current){setEmbeddedConversationId(null);setLoadError(t('messages.loadFailed'));}});
    return()=>{current=false;abort.abort();};
  },[seededId,businessId,embedded,userId,t]);

  // Slice A (item 4, D-1457): muted rows show no badge and count toward no
  // unread total. Slice A (item 1): the needs-reply total drives the filter chip.
  const unreadCount = useMemo(
    () => countVisibleUnread(conversations, newInbound),
    [conversations, newInbound]
  );

  const needsReplyCount = useMemo(
    () => countNeedsReply(conversations, userId, newInbound),
    [conversations, newInbound, userId]
  );

  const guestCount = useMemo(
    () => conversations.filter(isGuestConversation).length,
    [conversations]
  );

  // v2 slice 3 (D-1658): the Bookings pill shows its live count, same as
  // the unread / needs-reply / guest pills. It reuses matchesListFilter
  // with the 'bookings' filter, so the count can never disagree with what
  // the pill itself shows.
  const bookingsCount = useMemo(
    () => conversations.filter((conv) => matchesListFilter(conv, 'bookings', { userId, newInbound })).length,
    [conversations, userId, newInbound]
  );

  const sideCounts = useMemo(
    () => scopeCounts(conversations, (conv) => conversationSide(userId, conv)),
    [conversations, userId]
  );

  const filteredConversations = useMemo(() => {
    const visible = conversations.filter((conv) => (
      matchesListFilter(conv, filter, { userId, newInbound })
      && conversationMatchesSide(userId, conv, sideFilter)
      && (businessFilter === 'all' || String(conv.business_id) === String(businessFilter))
      && (businessId || conversationMatchesQuery(conv, query))
    ));
    // Keep keyboard navigation in the same order as the flat customer inbox.
    if (!embedded && inboxPersona === 'customer') {
      visible.sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned)));
    }
    return visible;
  }, [conversations, query, filter, sideFilter, businessFilter, newInbound, userId, embedded, inboxPersona, businessId]);

  const filteredArchivedConversations = useMemo(
    () => archivedConversations.filter((conv) => conversationMatchesQuery(conv, query)),
    [archivedConversations, query],
  );
  // D-2414: selection cannot outlive the filter/query that produced it.
  useEffect(() => { setSelectedIds(new Set()); }, [query, filter, sideFilter]);

  // Typeahead items for the conversation search: participant names and subjects,
  // deduped so repeated conversations with the same person show once.
  const conversationSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    const push = (id, title, meta) => {
      if (!title) return;
      const key = String(title).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      items.push({ id, title: String(title), meta });
    };
    for (const conv of conversations) {
      const participant = conv.other_user_name
        || conv.conversation_business_name
        || conv.helper_business_name
        || conv.guest_email;
      push(`conv:${conv.id}`, participant, conv.job_title || undefined);
      if (conv.job_title) push(`subject:${conv.id}`, conv.job_title, participant);
    }
    return items;
  }, [conversations]);

  // Slice H (item 71): presence for every visible counterpart.
  const presenceUserIds = useMemo(
    () => conversations.map((conv) => conv.other_user_id).filter(Boolean),
    [conversations]
  );
  const presence = usePresence(presenceUserIds);

  // Slice H (item 79): mark every direct conversation read.
  const handleMarkAllRead = async () => {
    if (businessId) return;
    try {
      await api.post('/messages/notify/read-all');
      setNewInbound(new Set());
      setConversations((previous) => previous.map((conv) => ({ ...conv, unread_count: 0 })));
      toast.success(t('msgNotify.markedAllRead'));
    } catch (err) {
      toast.error(isRateLimited(err) ? t('messages.rateLimitedWait') : t('messages.loadFailed'));
    }
  };

  const dismissMessageToast = useCallback(
    (toastId) => setMessageToasts((prev) => prev.filter((item) => item.id !== toastId)),
    []
  );

  // Slice H (items 78, 80): the toast Reply shortcut opens the exact
  // conversation at the new message (#msg-<messageId>).
  const replyToMessageToast = (toastItem) => {
    dismissMessageToast(toastItem.id);
    const convId = String(toastItem.conversationId || '');
    const hash = toastItem.messageId ? `#msg-${toastItem.messageId}` : '';
    if (convId.startsWith('guest-')) {
      navigate(`${basePath}/guest/${convId.replace(/^guest-/i, '')}${listSearchString()}${hash}`);
    } else if (convId) {
      navigate(`${basePath}/${convId}${listSearchString()}${hash}`);
    }
  };

    // Slice G (item 64): opts.messageId opens the thread at that bubble via
  // the shared #msg-<messageId> deep link (slice B renders the element id).
  const handleOpen = (conv, opts = {}) => {
    clearSeed();
    const convId = conv.id;
    const messageId = opts?.messageId || null;
    setNewInbound((prev) => {
      const next = new Set(prev);
      next.delete(String(convId));
      return next;
    });
    patchConversation(convId, { unread_count: 0 });
    window.dispatchEvent(new CustomEvent('oxsteed:messages-read', { detail: { conversationId: String(convId) } }));
    if (isGuestConversation(conv)) {
      const uuid = String(convId).replace(/^guest-/i, '');
      if (embedded) {
        setEmbeddedConversationId(null);
        setEmbeddedInquiryId(uuid);
      } else if (businessId) {
        navigate(`/helper/messages/guest/${uuid}`);
      } else {
        // Route-aware: customer inbox rows land on /messages/guest/:id (the
        // customer workspace) and helper inbox rows on /helper/messages/guest/:id.
        navigate(`${basePath}/guest/${uuid}${listSearchString()}`);
      }
      return;
    }
    if (embedded) {
      setEmbeddedInquiryId(null);
      setEmbeddedConversationId(String(convId));
      if (messageId) {
        try { window.history.replaceState(null, '', `#msg-${messageId}`); } catch { /* hash is best-effort */ }
      }
    } else {
      navigate(`${basePath}/${convId}${listSearchString()}${messageId ? `#msg-${messageId}` : ''}`);
    }
  };

  const openQuoteHistoryItem = (quote) => {
    setShowQuoteHistory(false);
    if (businessId && quote?.business_workspace_conversation_id) {
      handleOpen({ id: quote.business_workspace_conversation_id });
    } else if (quote?.conversation_id) {
      handleOpen({ id: quote.conversation_id });
    } else if (quote?.guest_session_id) {
      handleOpen({ id: `guest-${quote.guest_session_id}` });
    } else if (quote?.job_id) {
      navigate(`/jobs/${quote.job_id}`);
    }
  };
  const restoreArchived = async (conversationId) => {
    if (archiveActionId) return;
    setArchiveActionId(String(conversationId));
    try {
      if (businessId) {
        await restoreBusinessConversation(businessId, conversationId);
      } else {
        await api.post(`/messages/conversations/${conversationId}/restore`);
      }
      toast.success(t('messages.restored'));
      await Promise.all([fetchArchived(), fetchConversations()]);
      if (String(selectedId) === String(conversationId)) {
        setShowArchived(false);
        if (embedded) {
          setEmbeddedConversationId(null);
          setEmbeddedInquiryId(null);
        }
        else navigate(`${basePath}${listSearchString(false)}`);
      }
    } catch (err) {
      toast.error(isRateLimited(err) ? t('messages.rateLimitedWait') : t('messages.restoreFailed'));
    } finally {
      setArchiveActionId(null);
    }
  };

  const archiveConversation = async (conversationId) => {
    if (archiveActionId) return;
    setArchiveActionId(String(conversationId));
    try {
      if (businessId) {
        await archiveBusinessConversation(businessId, conversationId);
      } else {
        await api.post(`/messages/conversations/${conversationId}/archive`);
      }
      toast.success(t('messages.archived'));
      await fetchConversations();
      if (String(selectedId) === String(conversationId)) {
        if (embedded) {
          setEmbeddedConversationId(null);
          setEmbeddedInquiryId(null);
        }
        else navigate(`${basePath}${listSearchString()}`);
      }
    } catch (err) {
      toast.error(isRateLimited(err) ? t('messages.rateLimitedWait') : t('messages.archiveFailed'));
    } finally {
      setArchiveActionId(null);
    }
  };

  // ── Slice A: list triage actions (items 3, 4, 9) ─────────────────────────
  // Pin/mute/read run against the personal inbox endpoints. Business
  // workspace rows are business_conversations, not conversations, so the
  // row actions are not offered there; bulk archive still works via the
  // business archive call.
  // D-2464: one row truth across the active and archived lists. Patching
  // only the active list left an archived thread's mute state stale, so
  // the next toggle repeated the same direction and toast.
  const patchConversation = (conversationId, patch) => {
    setConversations((previous) => applyConversationFlagUpdate(previous, conversationId, patch));
    setArchivedConversations((previous) => applyConversationFlagUpdate(previous, conversationId, patch));
  };

  const togglePin = async (conv) => {
    const id = String(conv.id);
    const next = !conv.is_pinned;
    patchConversation(id, { is_pinned: next });
    try {
      const { data } = next
        ? await api.post(`/messages/conversations/${encodeURIComponent(id)}/pin`)
        : await api.delete(`/messages/conversations/${encodeURIComponent(id)}/pin`);
      // D-2464: the server response names the resulting state; the
      // toast follows it, never the optimistic guess.
      const confirmed = typeof data?.pinned === 'boolean' ? data.pinned : next;
      patchConversation(id, { is_pinned: confirmed });
      toast.success(t(confirmed ? 'msgList.pinnedToast' : 'msgList.unpinnedToast'));
    } catch (err) {
      patchConversation(id, { is_pinned: !next });
      toast.error(isRateLimited(err) ? t('messages.rateLimitedWait') : t(next ? 'msgList.pinFailed' : 'msgList.unpinFailed'));
    }
  };

  const toggleStar = async (conv) => {
    const id = String(conv.id);
    const next = !conv.is_starred;
    patchConversation(id, { is_starred: next });
    try {
      const { data } = next
        ? await api.post(`/messages/conversations/${encodeURIComponent(id)}/star-conversation`)
        : await api.delete(`/messages/conversations/${encodeURIComponent(id)}/star-conversation`);
      // D-2464: the server response names the resulting state; the
      // toast follows it, never the optimistic guess.
      const confirmed = typeof data?.starred === 'boolean' ? data.starred : next;
      patchConversation(id, { is_starred: confirmed });
      toast.success(t(confirmed ? 'msgShell.starredToast' : 'msgShell.unstarredToast'));
    } catch (err) {
      patchConversation(id, { is_starred: !next });
      toast.error(isRateLimited(err) ? t('messages.rateLimitedWait') : t(next ? 'msgList.starFailed' : 'msgList.unstarFailed'));
    }
  };

  const setConversationMute = async (conv, next) => {
    const id = String(conv.id);
    const scope = muteScopeRef.current;
    const lock = JSON.stringify([scope, id]);
    if (muteRequestsRef.current.has(lock)) throw new Error('Mute update already pending');
    muteRequestsRef.current.add(lock);
    try {
      const { data } = next
        ? await api.post(`/messages/conversations/${encodeURIComponent(id)}/mute`)
        : await api.delete(`/messages/conversations/${encodeURIComponent(id)}/mute`);
      if (typeof data?.muted !== 'boolean' || data.muted !== next || scope !== muteScopeRef.current) throw new Error('Mute state unconfirmed');
      patchConversation(id, { is_muted: data.muted });
      return data.muted;
    } finally {
      muteRequestsRef.current.delete(lock);
    }
  };

  const toggleMute = async (conv) => {
    const next = !conv.is_muted;
    try {
      const confirmed = await setConversationMute(conv, next);
      toast.success(t(confirmed ? 'msgList.mutedToast' : 'msgList.unmutedToast'));
    } catch (err) {
      toast.error(isRateLimited(err) ? t('messages.rateLimitedWait') : t(next ? 'msgList.muteFailed' : 'msgList.unmuteFailed'));
    }
  };

  const markReadRow = async (conv) => {
    const id = String(conv.id);
    try {
      await api.post(`/messages/conversations/${encodeURIComponent(id)}/read`);
      patchConversation(id, { unread_count: 0 });
      setNewInbound((previous) => {
        if (!previous.has(id)) return previous;
        const next = new Set(previous);
        next.delete(id);
        return next;
      });
    } catch (err) {
      toast.error(isRateLimited(err) ? t('messages.rateLimitedWait') : t('messages.loadFailed'));
    }
  };

  const toggleSelect = (conv) => {
    const id = String(conv.id);
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectModeChange = (next) => {
    setSelectMode(next);
    if (!next) setSelectedIds(new Set());
  };

  // Bulk actions (D-1460) reuse the per-conversation endpoints. A partial
  // failure leaves the rest applied and reports the count.
  const runBulk = async (ids, action, toastKey) => {
    const results = await Promise.allSettled(ids.map((id) => action(id)));
    const failed = results.filter((r) => r.status === 'rejected').length;
    const rateLimited = results.some((r) => r.status === 'rejected' && r.reason?.response?.status === 429);
    const done = ids.length - failed;
    if (done > 0) {
      toast.success(t(toastKey, { count: done }));
      setSelectedIds(new Set());
      await fetchConversations();
    }
    if (failed > 0) toast.error(rateLimited ? t('messages.rateLimitedWait') : t('msgList.bulk.failed'));
  };

  const bulkMarkRead = (ids) => runBulk(
    ids,
    (id) => api.post(`/messages/conversations/${encodeURIComponent(id)}/read`),
    'msgList.bulk.markedRead',
  );

  const bulkMute = (ids) => runBulk(
    ids,
    (id) => api.post(`/messages/conversations/${encodeURIComponent(id)}/mute`),
    'msgList.bulk.muted',
  );

  const bulkArchive = (ids) => runBulk(
    ids,
    (id) => (businessId
      ? archiveBusinessConversation(businessId, id)
      : api.post(`/messages/conversations/${encodeURIComponent(id)}/archive`)),
    'msgList.bulk.archived',
  );

  // Row archive: business workspace rows archive through the business API.
  const archiveRow = async (conv) => {
    if (businessId) {
      try {
        await archiveBusinessConversation(businessId, conv.id);
        toast.success(t('messages.archived'));
        await fetchConversations();
      } catch (err) {
        toast.error(isRateLimited(err) ? t('messages.rateLimitedWait') : t('messages.archiveFailed'));
      }
      return;
    }
    await archiveConversation(conv.id);
  };

  const closeThread = (archiveOverride) => {
    clearSeed();
    if (embedded) {
      setEmbeddedConversationId(null);
      setEmbeddedInquiryId(null);
    }
    else navigate(`${basePath}${listSearchString(typeof archiveOverride === 'boolean' ? archiveOverride : showArchived)}`);
  };

  // v2 slice 3 (D-1659): the archived toggle and the quote-history toggle
  // moved from the removed full-width toolbar into the left pane; the
  // behavior is unchanged (opening either clears the open thread, D-1645).
  const toggleArchived = () => {
    const next = !showArchived;
    if (next && hasThread && !embedded) {
      closeThread(true);
      return;
    }
    setShowArchived(next);
    if (next && hasThread) closeThread();
  };

  const toggleQuoteHistory = () => {
    const next = !showQuoteHistory;
    setShowQuoteHistory(next);
    setShowArchived(false);
    if (next && hasThread) closeThread(false);
  };

  // Slice I (item 81): arrow keys move between conversations, Enter opens,
  // Esc returns to the list. Owned by useMessageKeyboardNav; Ctrl/Cmd+K and
  // Ctrl/Cmd+F stay with slice G's shortcuts hook.
  const keyboardNav = useMessageKeyboardNav({
    items: filteredConversations,
    selectedId,
    hasThread,
    onSelect: handleOpen,
    onCloseThread: closeThread,
  });
  const workspaceDir = isRtlLanguage(i18n.language) ? 'rtl' : 'ltr';
  const selectedConversation = [...conversations, ...archivedConversations]
    .find((conv) => String(conv.id) === String(selectedId));
  const jobActionRef = useRef(null);
  const newMessageBtnRef = useRef(null);
  const checklistInDetails = !embedded && !businessId && (!wideInbox || (detailsOpen && !contextPanelCollapsed));
  const sidebarChecklistJobId = checklistInDetails ? selectedConversation?.job_id : null;
  // v2 slice 3 (D-1670): the thread refuses the provider-only panels on
  // archived threads (canUseProviderTools needs !isArchived), so the panel
  // hides its create buttons there instead of rendering dead ones.
  // Archive/restore refetch both lists, so membership stays in sync with
  // the thread's fetch-based isArchived.
  const isSelectedArchived = archivedConversations
    .some((conv) => String(conv.id) === String(selectedId));
  const threadRole = conversationSide(userId, selectedConversation);
  const activeFilterCount = (filter !== 'all' ? 1 : 0)
    + (sideFilter !== 'all' ? 1 : 0)
    + (businessFilter !== 'all' ? 1 : 0)
    + (showArchived ? 1 : 0);
  const deliveryInboxEnabled = import.meta.env.VITE_DELIVERY_ASSIGNMENT_CHAT_INBOX_ENABLED === 'true' &&
    !embedded && !businessId && !showArchived && !showQuoteHistory && filter === 'all' &&
    businessFilter === 'all' && !query.trim();
  const deliveryInbox = useDeliveryAssignmentInbox({
    enabled: deliveryInboxEnabled, userId, side: sideFilter === 'helper' ? 'driver' : sideFilter, socket,
  });
  const hasDeliveryInbox = deliveryInbox.assignments.length > 0 || deliveryInbox.hasMore || deliveryInbox.loading || deliveryInbox.error;
  const showStandaloneEmpty = !businessId && !loading && !starting && !hasThread && !showArchived && conversations.length === 0 && !hasDeliveryInbox;

  const workspaceContent = (
    <div
      ref={typingWorkspaceRef}
      className={`messages-page workspace${!embedded ? ' messages-page--inbox' : ''}${hasThread ? ' has-thread' : ''}${showStandaloneEmpty ? ' inbox-empty' : ''} ${displayPrefClasses(displayPrefs)}`.trim()}
      dir={workspaceDir}
    >
        {!embedded && <InboxNavigation
          conversations={conversations}
          archivedConversations={archivedConversations}
          archivedCount={archivedTotal}
          managedBusinesses={managedBusinesses}
          userId={userId}
          newInbound={newInbound}
          filter={filter}
          sideFilter={sideFilter}
          businessFilter={businessFilter}
          showArchived={showArchived}
          expanded={railExpanded}
          mobileOpen={railMobileOpen}
          onToggleExpanded={() => setRailExpanded((value) => !value)}
          onClose={() => setRailMobileOpen(false)}
          onSelectView={selectRailView}
          onSelectScope={selectRailScope}
          onSelectBusiness={selectRailBusiness}
          onOpenSettings={() => setShowWorkspaceSettings(true)}
        />}
        {showWorkspaceSettings && (
          <MessageSettingsPanel
            open={showWorkspaceSettings}
            onClose={() => setShowWorkspaceSettings(false)}
            showInboxNotifications
            displayPrefsLoading={displayPrefsLoading}
            displayPrefs={displayPrefs}
            onDisplayPrefsChange={saveDisplayPrefs}
            displayPrefsError={displayPrefsError}
            onRetryDisplayPrefs={retryDisplayPrefs}
          />
        )}

        <div className={`messages-workspace${showStandaloneEmpty ? ' messages-workspace--empty' : ''}${showQuoteHistory ? ' messages-workspace--quotes' : ''}${embedded && avatarRail && !showStandaloneEmpty && conversations.length > 0 ? ' has-avatar-rail' : ''}${embedded && focusMode && hasThread ? ' is-focus-mode' : ''}${hasThread && conversationId && !selectedGuestId && detailsOpen ? ' has-context-panel' : ''}${hasThread && conversationId && !selectedGuestId && detailsOpen && contextPanelCollapsed ? ' messages-workspace--panel-collapsed' : ''}`}>

          {showStandaloneEmpty ? (
            loadError ? (
              <section className="messages-empty messages-empty--error" role="alert">
                <div className="messages-empty-main">
                  <div className="messages-empty-icon"><MessageSquare size={30} aria-hidden /></div>
                  <p className="messages-kicker">{t('messages.kicker')}</p>
                  <h2>{t('messages.loadFailedTitle')}</h2>
                  <p>{t('messages.loadFailedHint')}</p>
                  <div className="messages-empty-actions">
                    <button type="button" onClick={fetchConversations} disabled={loading} data-track="ui.ff5a46a66a.9">
                      <RefreshCw size={16} aria-hidden />
                      {t('messages.retry')}
                    </button>
                    <Link to="/support/escalation">{t('messages.contactSupport')}</Link>
                  </div>
                </div>
              </section>
            ) : showHelperInbox ? <EmptyHelperInbox t={t} /> : <EmptyMessages t={t} />
          ) : (
            <>
          {embedded && avatarRail && conversations.length > 0 && (
            <ConversationAvatarRail
              items={conversations}
              selectedId={selectedId}
              onSelect={handleOpen}
              userId={userId}
              newInbound={newInbound}
              presence={presence}
              focusMode={focusMode}
              onToggleFocusMode={hasThread ? () => setFocusMode((value) => !value) : null}
            />
          )}
          <div className="messages-inbox-pane">
            {/* v2 slice 3 (D-1657/D-1658/D-1659/D-1660/D-1666): the picture
                shell moves the search and filters into the left pane. The
                full-width toolbar above the workspace is gone; its controls
                live here, with their data-track ids and handlers unchanged.
                Pills filter, the v2 persona grouping (slice 1) still
                organizes the rows inside the filtered list. */}
            {/* Mobile refactor v2 list head: title, expand arrow with the
                active-filter badge, mark-all-read beside search. Search
                and filters are separate doors; both areas start closed
                (arrow state remembered per user). */}
            <div className="msg-inbox-head">
              <div className="msg-list-title-row">
                {!embedded && <button type="button" className="msg-mobile-filter-btn" onClick={() => setRailMobileOpen(true)} data-track-private>{t('messages.filterAriaLabel')}</button>}
                <h1>{dualRole ? t('messages.unifiedTitle') : showHelperInbox ? t('messages.helperTitle') : t('messages.title')}</h1>
                {embedded && <button
                  type="button"
                  className="msg-list-expand-btn"
                  aria-expanded={filtersOpen}
                  aria-controls="msg-list-expand-area"
                  aria-label={filtersOpen ? t('msgShell.collapseFilters') : t('msgShell.expandFilters')}
                  title={filtersOpen ? t('msgShell.collapseFilters') : t('msgShell.expandFilters')}
                  onClick={() => setFiltersOpen((value) => !value)}
                  data-track-private
                >
                  <ChevronDown size={18} aria-hidden className={filtersOpen ? 'is-open' : ''} />
                  {activeFilterCount > 0 && (
                    <span className="msg-list-filter-badge" aria-label={t('msgShell.activeFilters', { count: activeFilterCount })}>
                      {activeFilterCount}
                    </span>
                  )}
                </button>}
                <span className="msg-list-title-spacer" />
                {!businessId && unreadCount > 0 && (
                  <button
                    type="button"
                    className="msg-list-mark-read-btn"
                    aria-label={t('msgNotify.markAllRead')}
                    title={t('msgNotify.markAllRead')}
                    onClick={handleMarkAllRead}
                    disabled={loading}
                    data-track="ui.ff5a46a66a.8a"
                  >
                    <CheckCheck size={15} aria-hidden />
                    {embedded && t('msgNotify.markAllRead')}
                  </button>
                )}
                {embedded && <button
                  type="button"
                  className={`msg-list-search-btn${searchOpen ? ' on' : ''}`}
                  aria-expanded={searchOpen}
                  aria-label={searchOpen ? t('msgShell.closeSearch') : t('msgShell.openSearch')}
                  title={searchOpen ? t('msgShell.closeSearch') : t('msgShell.openSearch')}
                  onClick={() => {
                    setSearchOpen((value) => !value);
                    if (!searchOpen) setTimeout(() => listSearchInputRef.current?.focus(), 0);
                  }}
                  data-track-private
                >
                  <Search size={17} aria-hidden />
                  {query.trim() && <span className="msg-list-filter-badge" aria-hidden>1</span>}
                </button>}
                {!embedded && (
                  <span className="msg-new-message-wrap">
                    <button ref={newMessageBtnRef} type="button" className="msg-new-message-btn" aria-expanded={newMessageOpen} onClick={() => setNewMessageOpen((value) => !value)} data-track-private>
                      <MessageSquare size={15} aria-hidden /> {t('messages.newMessage')}
                    </button>
                    {newMessageOpen && (
                      <NewMessagePicker
                        anchorRef={newMessageBtnRef}
                        conversations={conversations}
                        basePath={basePath}
                        onClose={() => setNewMessageOpen(false)}
                      />
                    )}
                  </span>
                )}
              </div>
              {(showArchived || filter !== 'all' || sideFilter !== 'all' || businessFilter !== 'all') && (
              <p className="msg-current-view-line">{showArchived ? t('messages.viewArchived') : ({
                all: t('messages.allFilter'),
                unread: t('messages.unreadFilter'),
                'needs-reply': t('msgList.filterNeedsReply'),
                'active-jobs': t('msgShell.inbox.active'),
                guests: t('msgList.filterGuestLeads'),
                bookings: t('msgShell.jobsFilter'),
                pinned: t('msgList.pin'),
                starred: t('msgThread.starred'),
                muted: t('msgList.muted'),
              }[filter] || t('messages.allFilter'))}{sideFilter !== 'all' ? ` · ${t(sideFilter === 'helper' ? 'messages.sideHelper' : 'messages.sideCustomer')}` : ''}</p>
              )}
              {(!embedded || searchOpen) && (
                <div className="msg-inbox-search-row">
                  <label
                    className="messages-search"
                    ref={(element) => { listSearchInputRef.current = element?.querySelector('input') || null; }}
                  >
                    <Search size={18} aria-hidden />
                    <SuggestDropdown
                      id="messages-conversation-search"
                      items={conversationSuggestItems}
                      value={query}
                      onQueryChange={setQuery}
                      onSelect={(item) => setQuery(item?.title || '')}
                      recentsKey="oxsteed_messages_search_recents"
                      placeholder={t(embedded ? 'msgShell.searchAllMessages' : 'msgShell.inbox.search')}
                      ariaLabel={t('msgShell.searchAllMessages')}
                      className="messages-search-suggest"
                    />
                  </label>
                  {query && (
                    <button
                      type="button"
                      className="msg-list-search-clear"
                      aria-label={t('msgShell.closeSearch')}
                      onClick={() => setQuery('')}
                      data-track-private
                    >
                      <X size={15} aria-hidden />
                    </button>
                  )}
                </div>
              )}
              {embedded && !hintSeen && (!businessId || conversations.length > 0) && (
                <div className="msg-gesture-hint" role="note">
                  <p>{t('msgShell.gestureHint')}</p>
                  <button type="button" onClick={dismissHint} aria-label={t('msgShell.dismissHint')} data-track-private>
                    <X size={14} aria-hidden />
                  </button>
                </div>
              )}
              {embedded && filtersOpen && (
                <div className="msg-list-expand-area" id="msg-list-expand-area">
                  {(dualRole || (!businessId && managedBusinesses.length > 0)) && (
                    <div className="msg-list-scope" role="group" aria-label={t('msgShell.allWork')}>
                      {dualRole && (
                        <>
                          <button type="button" className={sideFilter === 'all' ? 'active' : ''} aria-pressed={sideFilter === 'all'} onClick={() => setSideFilter('all')} data-track="ui.ff5a46a66a.4">
                            {t('msgShell.allWork')}
                            <em>{sideCounts.all}</em>
                          </button>
                          <button type="button" className={sideFilter === 'helper' ? 'active' : ''} aria-pressed={sideFilter === 'helper'} onClick={() => setSideFilter('helper')} data-track="ui.ff5a46a66a.5">
                            {t('messages.sideHelper')}
                            <em>{sideCounts.helper}</em>
                          </button>
                          <button type="button" className={sideFilter === 'customer' ? 'active' : ''} aria-pressed={sideFilter === 'customer'} onClick={() => setSideFilter('customer')} data-track="ui.ff5a46a66a.6">
                            {t('messages.sideCustomer')}
                            <em>{sideCounts.customer}</em>
                          </button>
                        </>
                      )}
                      {!businessId && managedBusinesses.length > 0 && (
                        <>
                          <button type="button" className={businessFilter === 'all' ? 'active' : ''} aria-pressed={businessFilter === 'all'} onClick={() => { setBusinessFilter('all'); setLoading(true); }} data-track="ui.ff5a46a66a.22">
                            {t('messages.allConversations')}
                          </button>
                          {managedBusinesses.map((business) => (
                            <button key={business.id} type="button" className={businessFilter === business.id ? 'active' : ''} aria-pressed={businessFilter === business.id} onClick={() => { setBusinessFilter(business.id); setLoading(true); }} data-track="ui.ff5a46a66a.23">
                              {business.name}
                            </button>
                          ))}
                        </>
                      )}
                    </div>
                  )}
                  <div className="messages-filter" role="group" aria-label={t('messages.filterAriaLabel')}>
                    <button type="button" className={filter === 'all' ? 'active' : ''} aria-pressed={filter === 'all'} onClick={() => setFilter('all')} data-track="ui.ff5a46a66a.1">
                      {t('messages.allFilter')}
                      <em>{conversations.length}</em>
                    </button>
                    <button type="button" className={filter === 'needs-reply' ? 'active' : ''} aria-pressed={filter === 'needs-reply'} onClick={() => setFilter('needs-reply')} data-track="ui.ff5a46a66a.13">
                      {t('msgList.filterNeedsReply')}
                      <em>{needsReplyCount}</em>
                    </button>
                    <button type="button" className={filter === 'guests' ? 'active' : ''} aria-pressed={filter === 'guests'} onClick={() => setFilter('guests')} data-track="ui.ff5a46a66a.18">
                      {t('msgList.filterGuestLeads')}
                      <em>{guestCount}</em>
                    </button>
                    <button type="button" className={filter === 'bookings' ? 'active' : ''} aria-pressed={filter === 'bookings'} onClick={() => setFilter('bookings')} data-track="ui.ff5a46a66a.17">
                      {t('msgShell.jobsFilter')}
                      <em>{bookingsCount}</em>
                    </button>
                    <button type="button" className={filter === 'unread' ? 'active' : ''} aria-pressed={filter === 'unread'} onClick={() => setFilter('unread')} data-track="ui.ff5a46a66a.2">
                      {t('messages.unreadFilter')}
                      <em>{unreadCount}</em>
                    </button>
                  </div>
                  <div className="msg-list-sections">
                    {!businessId && <section>
                      <button type="button" className="msg-list-section-btn" aria-expanded={openSection === 'advanced'} onClick={() => toggleSection('advanced')} data-track="ui.ff5a46a66a.20">
                        <span>{t('msgShell.moreFilters')}</span>
                        <ChevronDown size={15} aria-hidden className={openSection === 'advanced' ? 'is-open' : ''} />
                      </button>
                    </section>}
                    <section>
                      <button type="button" className="msg-list-section-btn" aria-expanded={openSection === 'archived'} aria-pressed={showArchived} onClick={() => { if (showArchived && openSection === 'archived') toggleArchived(); toggleSection('archived'); if (!showArchived) toggleArchived(); }} data-track="ui.ff5a46a66a.7">
                        <span><Archive size={15} aria-hidden /> {t('messages.viewArchived')}</span>
                        <ChevronDown size={15} aria-hidden className={openSection === 'archived' ? 'is-open' : ''} />
                      </button>
                      {openSection === 'archived' && showArchived && (
                        <button type="button" className="msg-list-section-action" onClick={toggleArchived} data-track-private>
                          {t('messages.allFilter')}
                        </button>
                      )}
                    </section>
                    <section>
                      <button type="button" className="msg-list-section-btn" aria-expanded={openSection === 'starred'} onClick={() => toggleSection('starred')} data-track-private>
                        <span><Star size={15} aria-hidden /> {t('msgThread.starred')}</span>
                        <ChevronDown size={15} aria-hidden className={openSection === 'starred' ? 'is-open' : ''} />
                      </button>
                      {openSection === 'starred' && (
                        <MessagesStarredList onOpen={handleOpen} />
                      )}
                    </section>
                    <section>
                      <button type="button" className="msg-list-section-btn" aria-expanded={openSection === 'settings'} onClick={() => toggleSection('settings')} data-track-private>
                        <span><Settings size={15} aria-hidden /> {t('msgShell.settingsSection')}</span>
                        <ChevronDown size={15} aria-hidden className={openSection === 'settings' ? 'is-open' : ''} />
                      </button>
                      {openSection === 'settings' && (
                        <div className="msg-list-settings-actions">
                          <button type="button" aria-pressed={showWorkspaceSettings} onClick={() => setShowWorkspaceSettings((value) => !value)} data-track="ui.ff5a46a66a.16">
                            <Settings size={14} aria-hidden /> {t('msgA11y.settingsButton')}
                          </button>
                          {(showHelperInbox || businessId) && (
                            <button type="button" aria-pressed={showQuoteHistory} onClick={toggleQuoteHistory} data-track="ui.ff5a46a66a.3">
                              <FileText size={14} aria-hidden /> {t('messages.quoteHistory.button')}
                            </button>
                          )}
                          {canManageThreads && <button type="button" aria-pressed={selectMode} onClick={() => handleSelectModeChange(!selectMode)} data-track="ui.ff5a46a66a.21">
                            {selectMode ? t('msgList.selectDone') : t('msgShell.selectBulk')}
                          </button>}
                          <button type="button" aria-pressed={compactListMode} onClick={() => setCompactListMode((value) => !value)} data-track="ui.ff5a46a66a.19">
                            {compactListMode ? t('msgMobile.comfortableList') : t('msgMobile.compactList')}
                          </button>
                          <button type="button" onClick={() => fetchConversations()} disabled={loading} data-track="ui.ff5a46a66a.8">
                            <RefreshCw size={14} aria-hidden /> {t('messages.refresh')}
                          </button>
                          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('oxs:msg-expand-legal'))} data-track-private>
                            {t('msgShell.legal')}
                          </button>
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}
            </div>
            {deliveryInboxEnabled && <DeliveryAssignmentInbox {...deliveryInbox} />}
            {showQuoteHistory ? (
              <QuoteHistoryPanel
                mode="provider"
                kind={businessId || businessFilter !== 'all' ? 'business' : 'all'}
                businessId={businessId || (businessFilter !== 'all' ? businessFilter : null)}
                onOpenQuote={openQuoteHistoryItem}
              />
            ) : (
              <>
            {loadError && (
              <div className="messages-inline-alert" role="alert">
                <p>{loadError}</p>
                <button type="button" onClick={() => fetchConversations()} disabled={loading} data-track="ui.ff5a46a66a.10">
                  <RefreshCw size={14} />
                  {t('messages.retry')}
                </button>
              </div>
            )}
            {showArchived ? (
              archivedLoading ? (
                <div className="messages-loading" role="status">
                  <SkeletonRows count={6} />
                  <p>{t('common.loading')}</p>
                </div>
              ) : archivedError ? (
                <div className="messages-empty compact messages-empty--error" role="alert">
                  <Archive size={30} />
                  <h2>{t('messages.loadFailedTitle')}</h2>
                  <p>{archivedError}</p>
                  <button type="button" onClick={() => fetchArchived()} disabled={archivedLoading} data-track="ui.ff5a46a66a.11">
                    <RefreshCw size={15} aria-hidden />
                    {t('messages.retry')}
                  </button>
                </div>
              ) : filteredArchivedConversations.length === 0 ? (
                <div className="messages-empty compact">
                  <Archive size={30} />
                  <h2>{t('messages.noArchivedConversations')}</h2>
                </div>
              ) : (
                <>
                  <ConversationList
                    items={filteredArchivedConversations}
                    inbox={!embedded}
                    selectedId={selectedId}
                    onSelect={handleOpen}
                    getDraftPreview={(conv) => loadConversationDraftPreview({
                      userId, conversationId: conv.id, businessId,
                    })}                    className={compactListMode ? 'msg-compact' : ''}
                    onRestore={canManageThreads ? (conversation) => restoreArchived(conversation.id) : null}
                    restorePendingId={archiveActionId}
                    restoreLabel={t('messages.restore')}
                    ariaLabel={t('messages.viewArchived')}
                    userId={userId}
                    dualRole={dualRole}
                    newInbound={newInbound}
                  />
                  {archivedHasMore && (
                    <button
                      type="button"
                      className="messages-archive-more"
                      onClick={() => fetchArchived({ append: true })}
                      disabled={archivedLoading} data-track="ui.ff5a46a66a.12"
                    >
                      {archivedLoading ? t('common.loading') : t('messages.loadMoreArchived')}
                    </button>
                  )}
                </>
              )
            ) : loading || starting ? (
              starting ? (
                <div className="messages-loading" role="status">
                  <SkeletonRows count={6} />
                  <p>{t('messages.startingConversation')}</p>
                </div>
              ) : (
                /* Slice J, item 95: skeleton rows while the first page loads. */
                <SkeletonRows count={6} />
              )
            ) : conversations.length === 0 && loadError ? (
              <div className="messages-empty compact">
                <MessageSquare size={30} />
                <h2>{t('messages.loadFailedTitle')}</h2>
                <p>{t('messages.loadFailedHint')}</p>
                <Link to="/support/escalation">{t('messages.contactSupport')}</Link>
              </div>
            ) : conversations.length === 0 ? (
              hasDeliveryInbox ? null : hasThread ? <ConversationRailEmpty t={t} onClose={closeThread} />
                : businessId ? <div className="business-inbox-empty"><MessageSquare size={24} aria-hidden/><h2>{t('messages.businessEmptyTitle')}</h2><p>{t('messages.businessEmptyDescription')}</p><button type="button" className="bh-btn" onClick={()=>fetchConversations()} data-track-private>{t('common.refresh')}</button></div>
                : showHelperInbox ? <EmptyHelperInbox t={t} /> : <EmptyMessages t={t} />
            ) : filteredConversations.length === 0 ? (
              <div className="messages-empty compact">
                <MessageSquare size={30} />
                <h2>
                  {filter === 'unread'
                    ? t('messages.filteredUnreadEmpty.title')
                    : ['needs-reply', 'bookings', 'active-jobs', 'guests'].includes(filter)
                      ? t('msgList.filteredEmpty.title')
                      : t(showHelperInbox ? 'messages.helperFilteredEmpty.title' : 'messages.filteredEmpty.title')}
                </h2>
                <p>
                  {filter === 'unread'
                    ? t('messages.filteredUnreadEmpty.text')
                    : ['needs-reply', 'bookings', 'active-jobs', 'guests'].includes(filter)
                      ? t('msgList.filteredEmpty.text')
                      : t(showHelperInbox ? 'messages.helperFilteredEmpty.text' : 'messages.filteredEmpty.text')}
                </p>
              </div>
            ) : (
              <>
                <p className="msg-a11y-sr-only">{t('msgA11y.keyboardHint')}</p>                {/* Slice J, item 92: pull-to-refresh on the conversation list. */}
                <MobilePullToRefresh
                  onRefresh={() => fetchConversations()}
                  refreshing={loading}
                >
                <ConversationList
                  items={filteredConversations}
                  selectedId={selectedId}
                  onSelect={handleOpen}
                  persona={inboxPersona}
                  inbox={!embedded}
                  focusedIndex={keyboardNav.focusedIndex}
                  className={compactListMode ? 'msg-compact' : ''}
                  onFocusIndexChange={keyboardNav.setFocusedIndex}
                  listRef={keyboardNav.listRef}
                  onListKeyDown={keyboardNav.handleListKeyDown}
                  // v2 slice 3 (D-1657/D-1660): the advanced/saved-search
                  // drawer renders only while the filter icon has it open,
                  // and the list's own Select toggle is hidden because the
                  // pane header owns the one Select button.
                  showSearch={showAdvancedFilters}
                  searchQuery={query}
                  onSearchQueryChange={setQuery}
                  hideSelectToggle
                  getUnread={(conv) => rowHasUnread(conv, newInbound)}
                  getDraftPreview={(conv) => loadConversationDraftPreview({
                    userId, conversationId: conv.id, businessId,
                  })}
                  userId={userId}
                  dualRole={dualRole}
                  newInbound={newInbound}
                  onTogglePin={businessId ? null : togglePin}
                  onToggleMute={businessId ? null : toggleMute}
                  onToggleStar={businessId ? null : toggleStar}
                  onMarkRead={businessId ? null : markReadRow}
                  onArchive={canManageThreads ? archiveRow : null}
                  selectMode={canManageThreads && selectMode}
                  onSelectModeChange={canManageThreads ? handleSelectModeChange : null}
                  selectedIds={selectedIds}
                  onToggleSelect={toggleSelect}
                  onBulkMarkRead={businessId ? null : bulkMarkRead}
                  onBulkArchive={canManageThreads ? bulkArchive : null}
                  onBulkMute={businessId ? null : bulkMute}
                  presence={presence}
                />                </MobilePullToRefresh>

              {convHasMore && (
                <button
                  type="button"
                  className="messages-archive-more"
                  onClick={() => fetchConversations({ append: true })}
                  disabled={convLoadingMore} data-track="ui.ff5a46a66a.14"
                >
                  {convLoadingMore ? t('common.loading') : t('messages.loadMoreConversations')}
                </button>
              )}
            </>
            )}
              </>
            )}
          </div>

          <div className="messages-thread-pane" onKeyDown={keyboardNav.handleThreadKeyDown}>
            {inquiryId || selectedGuestId ? (
              <GuestInquiryPanel
                key={JSON.stringify([userId, businessId, 'guest', selectedGuestId])}
                inquiryId={selectedGuestId}
                embedded
                onBack={closeThread}
                onExitTypingFocus={exitTypingFocus}
                isPinned={Boolean(selectedConversation?.is_pinned)}
                onTogglePin={businessId || !selectedConversation ? null : () => togglePin(selectedConversation)}
                isStarred={Boolean(selectedConversation?.is_starred)}
                onToggleStar={businessId || !selectedConversation ? null : () => toggleStar(selectedConversation)}
                displayPrefs={displayPrefs}
                displayPrefsLoading={displayPrefsLoading}
                onDisplayPrefsChange={saveDisplayPrefs}
                displayPrefsError={displayPrefsError}
                onRetryDisplayPrefs={retryDisplayPrefs}
                isMuted={Boolean(selectedConversation?.is_muted)}
                onMuteChange={businessId || !selectedConversation ? null : (next) => setConversationMute(selectedConversation, next)}
              />
            ) : conversationId ? (
              <ConversationThread
                sharedMoney={businessId ? null : inboxMoney}
                inbox={!embedded}
                jobActionRef={jobActionRef}
                key={JSON.stringify([userId, businessId, conversationId])}
                conversationId={conversationId}
                role={threadRole}
                providerMode={Boolean(businessId || (selectedConversation && threadRole === 'helper'))}
                onBack={closeThread}
                onExitTypingFocus={exitTypingFocus}
                onArchive={canManageThreads ? () => archiveConversation(conversationId) : null}
                onRestore={canManageThreads ? () => restoreArchived(conversationId) : null}
                businessId={businessId}
                displayPrefsLoading={displayPrefsLoading}
                displayPrefs={displayPrefs}
                onDisplayPrefsChange={saveDisplayPrefs}
                displayPrefsError={displayPrefsError}
                onRetryDisplayPrefs={retryDisplayPrefs}
                onOpenDetails={() => { setContextPanelCollapsed(false); setDetailsOpen(true); }}
                detailsExceptionCount={detailsOpen ? 0 : detailsExceptionCount(selectedConversation, { userId, newInbound })}
                checklistInDetails={checklistInDetails}
                isMuted={Boolean(selectedConversation?.is_muted)}
                onMuteChange={businessId || !selectedConversation ? null : (next) => setConversationMute(selectedConversation, next)}
                conversationPinned={Boolean(selectedConversation?.is_pinned)}
                onTogglePin={businessId || !selectedConversation ? null : () => togglePin(selectedConversation)}
                conversationStarred={Boolean(selectedConversation?.is_starred)}
                onToggleStar={businessId || !selectedConversation ? null : () => toggleStar(selectedConversation)}
              />
            ) : showArchived ? (
              <div className="messages-thread-empty desktop-only">
                <Archive size={32} />
                {filteredArchivedConversations.length === 0 ? (
                  <>
                    <h2>{t('messages.noArchivedConversations')}</h2>
                    <p>{t('messages.archivedEmptyHint')}</p>
                  </>
                ) : (
                  <>
                    <h2>{t('messages.selectConversation')}</h2>
                    <p>{t('messages.selectConversationHint')}</p>
                  </>
                )}
              </div>
            ) : businessId && conversations.length === 0 ? null : (
              <div className="messages-thread-empty desktop-only">
                <MessageSquare size={32} />
                <h2>{t('messages.selectConversation')}</h2>
                <p>{t('messages.selectConversationHint')}</p>
              </div>
            )}
          </div>

          {/* Slice E (item 41): persistent right-hand context panel. */}
          {hasThread && conversationId && !selectedGuestId && detailsOpen ? (
            <div className="msg-details-pane is-open">
              <button
                type="button"
                className="msg-details-sheet-close"
                aria-label={t('common.close')}
                onClick={() => setDetailsOpen(false)}
                data-track-private
              >
                <X size={16} aria-hidden />
              </button>
            <MessageContextPanel
              sharedMoney={businessId ? null : inboxMoney}
              key={JSON.stringify([userId, businessId, 'details', conversationId])}
              conversationId={conversationId}
              role={threadRole}
              collapsed={contextPanelCollapsed}
              exceptionCount={contextPanelCollapsed ? detailsExceptionCount(selectedConversation, { userId, newInbound }) : 0}
              onToggleCollapsed={() => setContextPanelCollapsed((value) => !value)}
              providerMode={Boolean(businessId || (selectedConversation && threadRole === 'helper'))}
              isBusinessConversation={Boolean(businessId)}
              isArchived={isSelectedArchived}
              showInboxSummary={!embedded && !businessId}
              checklistJobId={sidebarChecklistJobId}
              onJobAction={(action) => {
                if (!wideInbox) setDetailsOpen(false);
                jobActionRef.current?.(action);
              }}
              // D-1639: the panel's "View quote history" link opens the
              // existing quote-history view, same as the More-menu button
              // (which also closes the open thread).
              onOpenQuoteHistory={() => {
                setShowQuoteHistory(true);
                setShowArchived(false);
                if (hasThread) closeThread(false);
              }}
            />
            </div>
          ) : null}
            </>
          )}
        </div>
        {showStandaloneEmpty && (
          <>
            <h1 className="msg-sr-only">{dualRole ? t('messages.unifiedTitle') : showHelperInbox ? t('messages.helperTitle') : t('messages.title')}</h1>
          </>
        )}
    </div>
  );

  return (
    <>
      <PageMeta
        title={dualRole ? t('messages.unifiedMetaTitle') : showHelperInbox ? t('messages.helperMetaTitle') : t('messages.title')}
        description={dualRole ? t('messages.unifiedMetaDesc') : showHelperInbox ? t('messages.helperMetaDesc') : t('messages.metaDesc')}
        noIndex
      />
      {embedded ? (
        <div className="messages-embedded-workspace">{workspaceContent}</div>
      ) : (
        <PageShell>
          <MessageCallProvider socket={socket} connected={connected} enabled={Boolean(userId && !businessId)} onReturn={(id) => {
            if (id !== conversationId) navigate(`${basePath}/${id}${listSearchString()}`);
          }}>
            {workspaceContent}
          </MessageCallProvider>
        </PageShell>
      )}
      <MessageToast toasts={messageToasts} onReply={replyToMessageToast} onDismiss={dismissMessageToast} />
    </>
  );
}

function EmptyMessages({ t }) {
  return (
    <section className="messages-empty">
      <div className="messages-empty-main">
        <div className="messages-empty-icon">
          <MessageSquare size={34} />
        </div>
        <p className="messages-kicker">{t('messages.empty.kicker')}</p>
        <h2>{t('messages.empty.title')}</h2>
        <p>{t('messages.empty.text')}</p>
        <div className="messages-empty-actions">
          <Link to="/helpers">{t('messages.empty.findHelper')}</Link>
          <Link to="/post-job">{t('messages.postJob')}</Link>
          <Link to="/support/escalation">{t('messages.contactSupport')}</Link>
        </div>
      </div>
      <div className="messages-empty-side">
        <h3>{t('messages.empty.helpTitle')}</h3>
        <ul>
          <li>{t('messages.empty.helpShareDetails')}</li>
          <li>{t('messages.empty.helpExpectations')}</li>
          <li>{t('messages.empty.helpContext')}</li>
          <li>{t('messages.empty.helpRepeat')}</li>
        </ul>
        <Link to="/features#messages" className="messages-learn-link">
          {t('messages.empty.learnLink')}
          <UserCheck size={15} />
        </Link>
      </div>
    </section>
  );
}

function ConversationRailEmpty({ t, onClose }) {
  return (
    <div className="messages-rail-empty">
      <div className="messages-rail-empty-icon">
        <MessageSquare size={20} aria-hidden />
      </div>
      <p className="messages-kicker">
        {t('messages.currentConversation')}
      </p>
      <h2>{t('messages.noOtherConversations')}</h2>
      <p>
        {t('messages.noOtherConversationsHint')}
      </p>
      <button type="button" onClick={onClose} data-track="ui.ff5a46a66a.15">
        {t('messages.backToInbox')}
      </button>
    </div>
  );
}

function EmptyHelperInbox({ t }) {
  return (
    <section className="messages-empty">
      <div className="messages-empty-main">
        <div className="messages-empty-icon">
          <MessageSquare size={34} />
        </div>
        <p className="messages-kicker">{t('messages.helperEmpty.kicker')}</p>
        <h2>{t('messages.helperEmpty.title')}</h2>
        <p>{t('messages.helperEmpty.text')}</p>
        <div className="messages-empty-actions">
          <Link to="/dashboard?tab=editprofile">{t('messages.improveProfile')}</Link>
          <Link to="/jobs">{t('messages.findJobs')}</Link>
          <Link to="/support/escalation">{t('messages.contactSupport')}</Link>
        </div>
      </div>
      <div className="messages-empty-side">
        <h3>{t('messages.helperEmpty.helpTitle')}</h3>
        <ul>
          <li>{t('messages.helperEmpty.helpProfile')}</li>
          <li>{t('messages.helperEmpty.helpShare')}</li>
          <li>{t('messages.helperEmpty.helpBid')}</li>
          <li>{t('messages.helperEmpty.helpReply')}</li>
        </ul>
        <Link to="/features#messages" className="messages-learn-link">
          {t('messages.empty.learnLink')}
          <UserRoundCheck size={15} />
        </Link>
      </div>
    </section>
  );
}
