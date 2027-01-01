import { activeSupportSlaTargets, relativeSlaTime } from './supportSlaPresentation.mjs';
import { isImeComposing } from '../../utils/keyboardInput.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import io from 'socket.io-client';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock3,
  Copy,
  Download,
  Headphones,
  History,
  Inbox,
  Lock,
  MessageSquare,
  Paperclip,
  Pencil,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  Unlock,
  UserRound,
  Wifi,
  WifiOff,
} from 'lucide-react';
import api from '../../api/axios';
import { useAuth } from '../../hooks/useAuth';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';
import { realtimeNamespaceUrl } from '../../lib/realtime';
import { createMessageRequestId } from '../../lib/messageRequestId';
import {actualTotal} from '../../lib/creditCustomerRead';
import Customer360Panel from './Customer360Panel';
import { SuggestDropdown } from '../SuggestDropdown';
import SectionLoadError from '../SectionLoadError';

const STATUS = {
  open: ['Open', 'border-line-blue-500/65 bg-blue-500/10 text-fg-blue-strong'],
  pending: ['Pending', 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber-strong'],
  reopened: ['Reopened', 'border-line-orange-500/65 bg-orange-500/10 text-fg-orange-strong'],
  in_progress: ['In progress', 'border-line-orange-500/65 bg-orange-500/10 text-fg-orange-strong'],
  waiting_for_customer: ['Waiting for customer', 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber-strong'],
  waiting_for_agent: ['Waiting for agent', 'border-line-purple-500/65 bg-purple-500/10 text-fg-purple-strong'],
  escalated: ['Escalated', 'border-line-red-500/65 bg-red-500/10 text-fg-red-strong'],
  resolved: ['Resolved', 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald-strong'],
  closed: ['Closed', 'border-slate-500/30 bg-slate-500/10 text-fg-slate'],
  merged: ['Merged', 'border-line-violet-500/65 bg-violet-500/10 text-fg-violet-strong'],
};

const PRIORITY = {
  urgent: 'text-fg-red',
  high: 'text-fg-orange',
  normal: 'text-fg-slate',
  low: 'text-fg-slate-muted',
};

const CONVERSATION_PAGE_SIZE = 100;

function statusBadge(status, t) {
  const [label, className] = STATUS[status] || [status || 'Unknown', 'border-line-slate-700 bg-surf-slate-800 text-fg-slate'];
  return <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${className}`}>{t ? t(`support.workspace.status.${status}`, { defaultValue: label }) : label}</span>;
}

function formatWhen(value) {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function messageBody(message) {
  return message.content || message.text || '';
}

function SlaTimer({ kind, target, label, locale, overdueLabel }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [target]);
  const timing = relativeSlaTime(target, now, locale);
  if (!timing) return null;
  return (
    <span data-sla-obligation={kind} className={timing.overdue ? 'font-semibold text-fg-red' : 'font-semibold text-fg-emerald'}>
      {label} · {timing.overdue && <>{overdueLabel} · </>}<time dateTime={target} title={formatWhen(target)}>{timing.text}</time>
    </span>
  );
}

export default function SupportConversationWorkspace(props) {
  const {user}=useAuth();
  return user?.id?<SupportConversationWorkspaceContent key={JSON.stringify([user.id,user.role,currentAuthEpoch(),props.businessId??null,Boolean(props.embedded)])} {...props}/>:null;
}
function SupportConversationWorkspaceContent({ businessId = null, embedded = false }) {
  const { t, i18n } = useTranslation();
  const copy = (key, options) => t(`support.workspace.${key}`, options);
  const { user } = useAuth();
  const [conversations, setConversations] = useState([]);
  // Deep links from search and user detail arrive as
  // /admin/support?ticket=<case id>: open that case on mount. The
  // embedded business workspace never preselects.
  const [selectedId, setSelectedId] = useState(() => {
    if (embedded || typeof window === 'undefined') return null;
    const id=new URLSearchParams(window.location.search).get('ticket');
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id||'')?id:null;
  });
  const linkedTicket=useRef(selectedId);
  const [detail, setDetail] = useState(null);
  const selectedScope=useRef(selectedId),active=useRef(false),epoch=currentAuthEpoch();
  selectedScope.current=selectedId;
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  const current=useCallback(()=>active.current&&isCurrentAuthEpoch(epoch),[epoch]);
  const currentSelection=useCallback(id=>current()&&String(id??'')===String(selectedScope.current??''),[current]);
  // G1-B7: the booking linked to the open conversation (channel_metadata),
  // loaded through the same redacted read admins use.
  const [linkedBooking, setLinkedBooking] = useState(null);
  const [linkedBookingError, setLinkedBookingError] = useState(false);
  // G1-D14: the tool-rental booking linked to the open conversation
  // (channel_metadata.tool_booking_id), loaded through the same redacted
  // read admins use.
  const [linkedToolBooking, setLinkedToolBooking] = useState(null);
  const [linkedToolBookingError, setLinkedToolBookingError] = useState(false);
  const [linkedRetryNonce, setLinkedRetryNonce] = useState(0);
  const [agents, setAgents] = useState([]);
  const [search, setSearch] = useState('');
  const [exactContactSearch,setExactContactSearch]=useState(false);
  const [statusFilter, setStatusFilter] = useState('active');
  const [ownershipFilter, setOwnershipFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [messageFilter, setMessageFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [channelFilter, setChannelFilter] = useState('all');
  const [reply, setReply] = useState('');
  const [quickReply, setQuickReply] = useState('');
  const [responseTemplates, setResponseTemplates] = useState([]);
  const [templatesLoading, setTemplatesLoading] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [knowledgeSearch, setKnowledgeSearch] = useState('');
  const [knowledgeArticles, setKnowledgeArticles] = useState([]);
  const [knowledgeLoading, setKnowledgeLoading] = useState(false);
  const [aiDraft, setAiDraft] = useState(null);
  const [aiDraftBusy, setAiDraftBusy] = useState(false);
  const [internalNote, setInternalNote] = useState(false);
  const [resolutionSummary, setResolutionSummary] = useState('');
  const [resolutionReasonCode, setResolutionReasonCode] = useState('other');
  const [followUpReminders, setFollowUpReminders] = useState([]);
  const [followUpDueAt, setFollowUpDueAt] = useState('');
  const [followUpNote, setFollowUpNote] = useState('');
  const [followUpBusy, setFollowUpBusy] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState(null);
  const [editingContent, setEditingContent] = useState('');
  const [attachment, setAttachment] = useState(null);
  const [sendError, setSendError] = useState('');
  const [loading, setLoading] = useState(true);
  const [queueError, setQueueError] = useState(null);
  // D-3152: every secondary read fails named by section with exact
  // retry; stale rows for the same conversation stay, wrong-context
  // rows clear on selection change, false-empty/zero suppress.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = useCallback((section) => {
    setSectionErrors((prev) => (prev[section] ? prev : { ...prev, [section]: true }));
  }, []);
  const clearSectionError = useCallback((section) => {
    setSectionErrors((prev) => (prev[section] ? { ...prev, [section]: false } : prev));
  }, []);
  const [queueUpdatedAt, setQueueUpdatedAt] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [slaRefreshing, setSlaRefreshing] = useState(false);
  const [customer360, setCustomer360] = useState(null);
  const [customer360Loading, setCustomer360Loading] = useState(false);
  const [lifecycle, setLifecycle] = useState([]);
  const [lifecycleLoading, setLifecycleLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [downloadBusy, setDownloadBusy] = useState(false);
  const [emailRetryBusy, setEmailRetryBusy] = useState(false);
  const [channelDeliveries, setChannelDeliveries] = useState([]);
  // 289 (D-929): escalation status for the open conversation.
  const [escalationHistory, setEscalationHistory] = useState([]);
  const [escalationLoading, setEscalationLoading] = useState(false);
  // 290 (D-930): the member's own exceptions (for the reassignment
  // categories and the open request on this conversation) plus the
  // raise form.
  const [exceptionKinds, setExceptionKinds] = useState(null);
  const [myRaisedExceptions, setMyRaisedExceptions] = useState([]);
  const [reassignForm, setReassignForm] = useState({ category: '', description: '' });
  const [reassignBusy, setReassignBusy] = useState(false);
  const [channelCapabilities, setChannelCapabilities] = useState(null);
  const [channelCapabilitiesLoading, setChannelCapabilitiesLoading] = useState(false);
  const [channelRetryBusy, setChannelRetryBusy] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState('');
  const [mergeReason, setMergeReason] = useState('');
  const [mergeBusy, setMergeBusy] = useState(false);
  const [showNewMessages, setShowNewMessages] = useState(false);
  const [customerTyping, setCustomerTyping] = useState(false);
  const [ticketViewerCount, setTicketViewerCount] = useState(0);
  const [ticketViewers, setTicketViewers] = useState([]);
  const [realtimeStatus, setRealtimeStatus] = useState('offline');
  const [agentEmployment, setAgentEmployment] = useState(null);
  const [availabilityBusy, setAvailabilityBusy] = useState(false);
  const agentSocketRef = useRef(null);
  const typingTimerRef = useRef(null);
  const customerTypingTimerRef = useRef(null);
  const messageListRef = useRef(null);
  const queueSearchRef = useRef(null);
  const replyInputRef = useRef(null);
  const stickToBottomRef = useRef(true);
  const pendingMessageIdRef = useRef(null);
  const sendingRef = useRef(false);
  const renderedConversationRef = useRef({ id: null, messageCount: 0 });
  const conversationRequestRef = useRef(0);
  const detailRequestRef = useRef(0);
  const customer360RequestRef = useRef(0);
  const conversationLoadingRequestRef = useRef(null);
  const detailLoadingRequestRef = useRef(null);
  const conversationOffsetRef = useRef(0);

  const isPlatformAdmin = ['admin', 'super_admin'].includes(user?.role);

  const loadConversations = useCallback(async ({ quiet = false, append = false } = {}) => {
    if(!current())return;
    const requestId = conversationRequestRef.current + 1;
    conversationRequestRef.current = requestId;
    if (append) {
      setLoadingMore(true);
    } else if (!quiet) {
      conversationLoadingRequestRef.current = requestId;
      setLoading(true);
    }
    if (!quiet && !append) setQueueError(null);
    try {
      const params = {
        ...(businessId ? { business_id: businessId } : {}),
        limit: CONVERSATION_PAGE_SIZE,
        offset: append ? conversationOffsetRef.current : 0,
        ...(search.trim() ? { search: search.trim() } : {}),
        ...(channelFilter !== 'all' ? { channel: channelFilter } : {}),
      };
      const { data } = await api.get('/support/conversations', { params });
      if (!current()||requestId !== conversationRequestRef.current) return;
      const rows = data?.conversations ?? data?.data;
      if(data?.degraded||!Array.isArray(rows))throw new Error('Invalid queue response');
      setExactContactSearch(data.contact_search?.mode==='exact_email');
      const nextRows=rows;
      if (append) {
        setConversations((currentRows) => {
          const byId = new Map(currentRows.map((row) => [row.id, row]));
          nextRows.forEach((row) => byId.set(row.id, row));
          return Array.from(byId.values());
        });
        conversationOffsetRef.current += nextRows.length;
      } else {
        setConversations(nextRows);
        conversationOffsetRef.current = nextRows.length;
        setSelectedId((current) => {
          if (current && (current===linkedTicket.current||nextRows.some((row) => row.id === current))) return current;
          return nextRows[0]?.id || null;
        });
      }
      setHasMoreConversations(nextRows.length === CONVERSATION_PAGE_SIZE);
      if (!append) setQueueUpdatedAt(new Date());
      setQueueError(null);
    } catch {
      if (current()&&requestId === conversationRequestRef.current) {
        setQueueError(t('common.sectionLoadFailed'));
        if(!append){setConversations([]);setSelectedId(null);setDetail(null);setHasMoreConversations(false);}
      }
    } finally {
      if (append) {
        setLoadingMore(false);
      }
      if (!append && !quiet && conversationLoadingRequestRef.current === requestId) {
        conversationLoadingRequestRef.current = null;
        setLoading(false);
      }
    }
  }, [businessId, channelFilter, search, t,current]);

  const loadDetail = useCallback(async (conversationId, { quiet = false, refreshObligations = false } = {}) => {
    if(!currentSelection(conversationId))return;
    const requestId = detailRequestRef.current + 1;
    detailRequestRef.current = requestId;
    if (refreshObligations) setSlaRefreshing(true);
    if (!conversationId) {
      setDetail(null);
      detailLoadingRequestRef.current = null;
      setDetailLoading(false);
      setSlaRefreshing(false);
      return;
    }
    if (!quiet) {
      detailLoadingRequestRef.current = requestId;
      setDetailLoading(true);
    }
    try {
      const { data } = await api.get(`/support/conversations/${conversationId}`);
      if (!currentSelection(conversationId)||requestId !== detailRequestRef.current) return;
      if(String(data?.data?.id)!==String(conversationId)||!Array.isArray(data?.data?.messages))throw new Error('Invalid conversation detail');
      setDetail(data.data);
      clearSectionError('detail');
    } catch {
      if (currentSelection(conversationId)&&requestId === detailRequestRef.current){setDetail(null);markSectionError('detail');}
    } finally {
      if (currentSelection(conversationId)&&requestId===detailRequestRef.current) setSlaRefreshing(false);
      if (!quiet && detailLoadingRequestRef.current === requestId) {
        detailLoadingRequestRef.current = null;
        setDetailLoading(false);
      }
    }
  }, [clearSectionError, markSectionError,currentSelection]);

  const loadCustomer360 = useCallback(async (conversationId) => {
    if(!currentSelection(conversationId))return;
    const requestId = customer360RequestRef.current + 1;
    customer360RequestRef.current = requestId;
    if (!conversationId) {
      setCustomer360(null);
      setLifecycle([]);
      setCustomer360Loading(false);
      setLifecycleLoading(false);
      return;
    }
    setCustomer360Loading(true);
    setLifecycleLoading(true);
    try {
      const [customerResult, lifecycleResult] = await Promise.allSettled([
        api.get(`/support/conversations/${conversationId}/customer-360`),
        api.get(`/support/conversations/${conversationId}/lifecycle`),
      ]);
      if (!currentSelection(conversationId)||requestId !== customer360RequestRef.current) return;
      if (customerResult.status === 'fulfilled') {
        setCustomer360(customerResult.value.data?.data || null);
        clearSectionError('customer360');
      } else markSectionError('customer360');
      if (lifecycleResult.status === 'fulfilled') {
        setLifecycle(Array.isArray(lifecycleResult.value.data?.data) ? lifecycleResult.value.data.data : []);
        clearSectionError('lifecycle');
      } else markSectionError('lifecycle');
    } catch {
      if (!currentSelection(conversationId)||requestId !== customer360RequestRef.current) return;
      markSectionError('customer360');
      markSectionError('lifecycle');
    } finally {
      if (requestId === customer360RequestRef.current) {
        setCustomer360Loading(false);
        setLifecycleLoading(false);
      }
    }
  }, [clearSectionError, markSectionError,currentSelection]);

  const loadFollowUpReminders = useCallback(async (conversationId) => {
    if (!conversationId) {
      setFollowUpReminders([]);
      return;
    }
    try {
      const { data } = await api.get('/support/follow-up-reminders', {
        params: { conversation_id: conversationId, status: 'all' },
      });
      if(!currentSelection(conversationId))return;
      setFollowUpReminders(Array.isArray(data?.reminders) ? data.reminders : []);
      clearSectionError('followUps');
    } catch {
      if(currentSelection(conversationId))markSectionError('followUps');
    }
  }, [clearSectionError, markSectionError,currentSelection]);

  const loadChannelDeliveries = useCallback(async (conversationId) => {
    if (!conversationId) {
      setChannelDeliveries([]);
      return;
    }
    try {
      const { data } = await api.get(`/support/conversations/${conversationId}/channel-deliveries`);
      if(!currentSelection(conversationId))return;
      setChannelDeliveries(Array.isArray(data?.data) ? data.data : []);
      clearSectionError('channelDeliveries');
    } catch {
      if(currentSelection(conversationId))markSectionError('channelDeliveries');
    }
  }, [clearSectionError, markSectionError,currentSelection]);

  // 289 (D-929): the escalation history for the open conversation, from
  // getEscalationHistory. Silent empty state when the conversation has
  // no support business or the reader lacks conversations access.
  // 290 (D-930): the member's own work exceptions — the reassignment
  // categories come from the server, and the raised list shows whether
  // a reassignment request is already open on this conversation.
  const loadMyExceptions = useCallback(async (businessIdOverride) => {
    const targetBusinessId = businessIdOverride || businessId;
    if (!targetBusinessId) {
      setExceptionKinds(null);
      setMyRaisedExceptions([]);
      return;
    }
    try {
      const { data } = await api.get(`/businesses/${targetBusinessId}/work/exceptions`);
      setExceptionKinds(data?.kinds || null);
      setMyRaisedExceptions(Array.isArray(data?.raised) ? data.raised : []);
      clearSectionError('exceptions');
    } catch {
      markSectionError('exceptions');
    }
  }, [businessId, clearSectionError, markSectionError]);

  const raiseReassignment = async () => {
    const targetBusinessId = selected?.business_id || businessId;
    if (!selected?.id || !targetBusinessId || reassignBusy) return;
    if (!reassignForm.category || reassignForm.description.trim().length < 5) return;
    setReassignBusy(true);
    try {
      await api.post(`/businesses/${targetBusinessId}/work/exceptions`, {
        kind: 'reassignment_request',
        category: reassignForm.category,
        description: reassignForm.description.trim(),
        conversation_id: selected.id,
        request_id: crypto.randomUUID(),
      });
      toast.success(copy('reassignRaised'));
      setReassignForm({ category: '', description: '' });
      await loadMyExceptions(selected?.business_id);
    } catch (error) {
      toast.error(copy('reassignFailed'));
    } finally {
      setReassignBusy(false);
    }
  };

  const loadEscalationHistory = useCallback(async (conversationId, businessIdOverride) => {
    if (!conversationId) {
      setEscalationHistory([]);
      return;
    }
    const targetBusinessId = businessIdOverride || businessId;
    if (!targetBusinessId) {
      setEscalationHistory([]);
      return;
    }
    setEscalationLoading(true);
    try {
      const { data } = await api.get(`/support/${targetBusinessId}/escalations/${conversationId}`);
      if(!currentSelection(conversationId))return;
      setEscalationHistory(Array.isArray(data?.data) ? data.data : []);
      clearSectionError('escalationHistory');
    } catch {
      if(currentSelection(conversationId))markSectionError('escalationHistory');
    } finally {
      if(currentSelection(conversationId))setEscalationLoading(false);
    }
  }, [businessId, clearSectionError, markSectionError,currentSelection]);

  const loadChannelCapabilities = useCallback(async () => {
    setChannelCapabilitiesLoading(true);
    try {
      const { data } = await api.get('/support/channel-capabilities', {
        params: businessId ? { business_id: businessId } : undefined,
      });
      setChannelCapabilities(data?.data || null);
      clearSectionError('channelCapabilities');
    } catch {
      markSectionError('channelCapabilities');
    } finally {
      setChannelCapabilitiesLoading(false);
    }
  }, [businessId, clearSectionError, markSectionError]);

  const loadAgents = useCallback(async () => {
    if (!isPlatformAdmin) return;
    try {
      const params = businessId ? { business_id: businessId } : {};
      const { data } = await api.get('/support/agents', { params });
      setAgents(Array.isArray(data?.agents) ? data.agents : []);
      clearSectionError('agents');
    } catch {
      markSectionError('agents');
    }
  }, [businessId, clearSectionError, isPlatformAdmin, markSectionError]);

  const loadAgentEmployment = useCallback(async () => {
    if (isPlatformAdmin) return;
    try {
      const { data } = await api.get('/support/agent/me');
      if(data?.degraded||!Array.isArray(data?.data))throw new Error('Employment unavailable');
      const rows=data.data;
      const activeRows = rows.filter((row) => row.status === 'active');
      const matching = businessId
        ? activeRows.find((row) => String(row.business_id) === String(businessId))
        : activeRows.find((row) => row.employer_kind === 'platform');
      if(!current())return;
      setAgentEmployment(matching || null);
      clearSectionError('agentEmployment');
    } catch {
      if(current()){setAgentEmployment(null);markSectionError('agentEmployment');}
    }
  }, [businessId, clearSectionError, isPlatformAdmin, markSectionError,current]);

  const loadResponseTemplates = useCallback(async () => {
    setTemplatesLoading(true);
    try {
      const { data } = await api.get(
        businessId ? '/support/templates/available' : '/support/templates',
        { params: businessId ? { business_id: businessId } : { active: 'true' } }
      );
      const rows = data?.templates || data?.data || [];
      setResponseTemplates(Array.isArray(rows) ? rows.filter((row) => row.is_active !== false) : []);
      clearSectionError('templates');
    } catch {
      markSectionError('templates');
    } finally {
      setTemplatesLoading(false);
    }
  }, [businessId, clearSectionError, markSectionError]);

  const loadKnowledgeArticles = useCallback(async () => {
    setKnowledgeLoading(true);
    try {
      const { data } = await api.get('/support/kb/available', {
        params: { ...(businessId ? { business_id: businessId } : {}), search: knowledgeSearch.trim() },
      });
      const rows = data?.articles || data?.data || [];
      setKnowledgeArticles(Array.isArray(rows) ? rows : []);
      clearSectionError('knowledge');
    } catch {
      markSectionError('knowledge');
    } finally {
      setKnowledgeLoading(false);
    }
  }, [businessId, clearSectionError, knowledgeSearch, markSectionError]);

  useEffect(() => {
    loadAgents();
    loadAgentEmployment();
    loadResponseTemplates();
    loadChannelCapabilities();
  }, [loadAgentEmployment, loadAgents, loadChannelCapabilities, loadResponseTemplates]);

  useEffect(() => {
    const timer = window.setTimeout(() => loadConversations(), search.trim() ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [loadConversations, search]);

  // 289 (D-929): moved above the selection effect — the effect's
  // dependency array reads selected.business_id at render time, and a
  // later declaration would throw a TDZ ReferenceError.
  const selectedRow=conversations.find(row=>String(row.id)===String(selectedId));
  const selected=detail&&String(detail.id)===String(selectedId)&&!sectionErrors.detail?detail:null;
  const selectionBusinessId=selectedRow?.business_id??selected?.business_id;

  useEffect(() => {
    loadDetail(selectedId);
    loadCustomer360(selectedId);
    loadFollowUpReminders(selectedId);
    loadChannelDeliveries(selectedId);
    loadEscalationHistory(selectedId, selectionBusinessId);
    loadMyExceptions(selectionBusinessId);
    setAiDraft(null);
    stickToBottomRef.current = true;
  }, [loadChannelDeliveries, loadCustomer360, loadDetail, loadEscalationHistory, loadFollowUpReminders, loadMyExceptions, selectionBusinessId, selectedId]);

  // G1-B7: load the booking linked to the open conversation, when the
  // customer filed it from a booking or job detail page. The fetch fails
  // closed: a 403/404 leaves the panel on its error line, never on a
  // partial or foreign booking.
  const linkedBookingId = selected?.channel_metadata?.booking_id || null;
  useEffect(() => {
    if (!linkedBookingId) {
      setLinkedBooking(null);
      setLinkedBookingError(false);
      return;
    }
    let active = true;
    setLinkedBooking(null);
    setLinkedBookingError(false);
    // G18-A2: the booking read is case-scoped for platform agents; pass
    // the open conversation as the case context.
    api.get(`/support/bookings/${linkedBookingId}`, { params: { conversation_id: selectedId } })
      .then(({ data }) => { if (active) setLinkedBooking(data || null); })
      .catch(() => { if (active) setLinkedBookingError(true); });
    return () => { active = false; };
  }, [linkedBookingId, linkedRetryNonce, selectedId]);

  // G1-D14: load the tool-rental booking linked to the open conversation,
  // when the customer filed it from a tool-rental booking card. Same
  // fail-closed fetch as the helper-booking leg above.
  const linkedToolBookingId = selected?.channel_metadata?.tool_booking_id || null;
  useEffect(() => {
    if (!linkedToolBookingId) {
      setLinkedToolBooking(null);
      setLinkedToolBookingError(false);
      return;
    }
    let active = true;
    setLinkedToolBooking(null);
    setLinkedToolBookingError(false);
    // ADMIN-B6: the tool-booking read is case-scoped for platform
    // agents, like the booking read above.
    api.get(`/support/tool-bookings/${linkedToolBookingId}`, { params: { conversation_id: selectedId } })
      .then(({ data }) => { if (active) setLinkedToolBooking(data || null); })
      .catch(() => { if (active) setLinkedToolBookingError(true); });
    return () => { active = false; };
  }, [linkedRetryNonce, linkedToolBookingId, selectedId]);

  useEffect(() => {
    if (!selectedId || detailLoading || !selected || !currentSelection(selectedId)) return;
    // Mark only customer-visible messages as read for this authorized operator.
    api.post(`/support/conversations/${selectedId}/mark-all-read`)
      .then(() => clearSectionError('markRead'))
      .catch(() => markSectionError('markRead'));
  }, [clearSectionError, detailLoading, markSectionError, selectedId, selected?.id,currentSelection]);

  useEffect(() => {
    const messageList = messageListRef.current;
    const conversationId = detail?.id || null;
    const messageCount = detail?.messages?.length || 0;
    const previous = renderedConversationRef.current;
    const sameConversation = previous.id === conversationId;
    renderedConversationRef.current = { id: conversationId, messageCount };
    if (!messageList || !conversationId) return;

    if (stickToBottomRef.current) {
      messageList.scrollTo({ top: messageList.scrollHeight, behavior: 'smooth' });
      setShowNewMessages(false);
    } else if (sameConversation && messageCount > previous.messageCount) {
      setShowNewMessages(true);
    }
  }, [detail?.id, detail?.messages?.length]);

  // Each conversation starts in public-reply mode so a prior private note
  // selection cannot silently carry over to the next customer.
  useEffect(() => {
    pendingMessageIdRef.current = null;
    setReply('');
    setCustomer360(null);
    setQuickReply('');
    setAttachment(null);
    setSendError('');
    setInternalNote(false);
    setKnowledgeOpen(false);
    setKnowledgeSearch('');
    setKnowledgeArticles([]);
    setResolutionSummary('');
    setResolutionReasonCode('other');
    setFollowUpReminders([]);
    setChannelDeliveries([]);
    setEscalationHistory([]);
    setLifecycle([]);
    setSectionErrors((prev) => ({
      ...prev,
      detail: false, customer360: false, lifecycle: false, followUps: false,
      channelDeliveries: false, escalationHistory: false, exceptions: false, markRead: false,
    }));
    setFollowUpDueAt('');
    setFollowUpNote('');
    setEditingMessageId(null);
    setEditingContent('');
    setMergeTargetId('');
    setMergeReason('');
    setCustomerTyping(false);
    setTicketViewers([]);
    setShowNewMessages(false);
    stickToBottomRef.current = true;
    renderedConversationRef.current = { id: selectedId, messageCount: 0 };
    window.clearTimeout(customerTypingTimerRef.current);
  }, [selectedId]);

  useEffect(() => {
    const refresh = () => {
      loadConversations({ quiet: true });
      if (selectedId) loadDetail(selectedId, { quiet: true });
    };
    const timer = window.setInterval(refresh, 5_000);
    window.addEventListener('oxs:admin-support-ticket', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('oxs:admin-support-ticket', refresh);
    };
  }, [loadConversations, loadDetail, selectedId]);

  useEffect(() => {
    setTicketViewerCount(0);
    setTicketViewers([]);
    setRealtimeStatus('connecting');
    if (!isPlatformAdmin && (!agentEmployment?.is_available || !agentEmployment?.agent_id)) {
      agentSocketRef.current?.disconnect();
      agentSocketRef.current = null;
      setRealtimeStatus('offline');
      return undefined;
    }

    let active = true;
    const heartbeat = async () => {
      try {
        await api.patch('/support/agent/me/availability', {
          agent_id: agentEmployment.agent_id,
          is_available: true,
        });
      } catch {
        if (active) setAgentEmployment((current) => current ? { ...current, is_available: false } : current);
      }
    };

    heartbeat();
    const heartbeatTimer = window.setInterval(heartbeat, 45_000);
    const socket = io(realtimeNamespaceUrl('support'), {
      transports: ['websocket', 'polling'],
      reconnection: true,
      // Auth via the httpOnly oxsteed_access cookie (sent on the handshake).
      auth: {},
    });
    const setActiveRealtimeStatus = (status) => {
      if (active) setRealtimeStatus(status);
    };
    socket.on('connect', () => {
      setActiveRealtimeStatus('connected');
      socket.emit(isPlatformAdmin ? 'admin:join' : 'agent:join');
      if (selectedId) socket.emit('ticket:join', { ticketId: selectedId });
    });
    socket.on('connect_error', () => setActiveRealtimeStatus('reconnecting'));
    socket.on('disconnect', (reason) => {
      setActiveRealtimeStatus(reason === 'io client disconnect' ? 'offline' : 'reconnecting');
    });
    socket.io.on('reconnect_attempt', () => setActiveRealtimeStatus('reconnecting'));
    const refreshWorkspace = () => {
      loadConversations({ quiet: true });
      if (selectedId) loadDetail(selectedId, { quiet: true });
    };
    socket.on('ticket:new-assignment', refreshWorkspace);
    socket.on('ticket:created', refreshWorkspace);
    socket.on('message:new', refreshWorkspace);
    socket.on('support:conversation-updated', refreshWorkspace);
    socket.on('ticket:viewer-presence', (data) => {
      if (data?.ticketId !== selectedId) return;
      setTicketViewerCount(Number(data.viewerCount) || 0);
    });
    socket.on('ticket:viewer-details', (data) => {
      if (data?.ticketId !== selectedId) return;
      setTicketViewers(Array.isArray(data.viewers) ? data.viewers : []);
    });
    socket.on('customer:typing-indicator', (data) => {
      if (data?.ticketId !== selectedId) return;
      const isTyping = Boolean(data.isTyping);
      setCustomerTyping(isTyping);
      window.clearTimeout(customerTypingTimerRef.current);
      if (isTyping) {
        customerTypingTimerRef.current = window.setTimeout(() => setCustomerTyping(false), 4_000);
      }
    });
    socket.on('ticket:read', (data) => {
      if (data.ticketId !== selectedId) return;
      setDetail((current) => current ? {
        ...current,
        messages: (current.messages || []).map((message) => message.is_agent
          ? { ...message, read_by_recipient: true, read_at: data.readAt || new Date().toISOString(), status: 'read' }
          : message),
      } : current);
    });
    agentSocketRef.current = socket;

    return () => {
      active = false;
      window.clearInterval(heartbeatTimer);
      window.clearTimeout(customerTypingTimerRef.current);
      socket.disconnect();
      setRealtimeStatus('offline');
      if (agentSocketRef.current === socket) agentSocketRef.current = null;
    };
  }, [agentEmployment?.agent_id, agentEmployment?.is_available, isPlatformAdmin, loadConversations, loadDetail, selectedId]);

  useEffect(() => () => {
    window.clearTimeout(typingTimerRef.current);
    if (selectedId) agentSocketRef.current?.emit('agent:typing', { ticketId: selectedId, isTyping: false });
  }, [selectedId]);

  const isAssignedToMe = selected?.agent_user_id === user?.id;
  const isClosed = ['resolved', 'closed', 'merged'].includes(selected?.status);
  // 290 (D-930): an open reassignment request on this conversation, if
  // the member already raised one.
  const openReassignRequest = myRaisedExceptions.find((e) => e.kind === 'reassignment_request' && String(e.conversation_id) === String(selected?.id) && ['open', 'acknowledged'].includes(e.status));
  const canReply = Boolean(selected) && !isClosed && (isPlatformAdmin || isAssignedToMe);
  const isExternalChannel = Boolean(selected?.channel && selected.channel !== 'web_chat');
  const channelCapability = isExternalChannel ? channelCapabilities?.[selected.channel] : null;
  const channelNotReady = Boolean(
    !internalNote
      && isExternalChannel
      && channelCapability
      && (!channelCapability.supported || !channelCapability.configured)
  );
  const channelDeliveryByMessageId = useMemo(
    () => new Map(channelDeliveries.map((delivery) => [delivery.message_id, delivery])),
    [channelDeliveries]
  );
  const mergeTargets = useMemo(() => {
    if (!selected?.customer_email || isClosed) return [];
    const email = String(selected.customer_email).trim().toLowerCase();
    return conversations.filter((conversation) => (
      conversation.id !== selected.id
      && String(conversation.customer_email || '').trim().toLowerCase() === email
      && String(conversation.business_id ?? '') === String(selected.business_id ?? '')
      && !['resolved', 'closed', 'merged'].includes(conversation.status)
    ));
  }, [conversations, isClosed, selected]);

  const visibleConversations = useMemo(() => conversations.filter((conversation) => {
    const haystack = [
      conversation.customer_name,
      conversation.customer_email,
      conversation.subject,
      conversation.last_message,
      conversation.description,
    ].filter(Boolean).join(' ').toLowerCase();
    if (statusFilter === 'active' && ['resolved', 'closed', 'merged'].includes(conversation.status)) return false;
    if (statusFilter !== 'all' && statusFilter !== 'active' && conversation.status !== statusFilter) return false;
    if (ownershipFilter === 'mine' && conversation.agent_user_id !== user?.id) return false;
    if (ownershipFilter === 'unassigned' && conversation.agent_id) return false;
    if (priorityFilter !== 'all' && conversation.priority !== priorityFilter) return false;
    if (messageFilter === 'unread' && Number(conversation.unread_count || 0) < 1) return false;
    if (categoryFilter !== 'all' && (conversation.category || 'general') !== categoryFilter) return false;
    if (channelFilter !== 'all' && (conversation.channel || copy('channels.webChat')) !== channelFilter) return false;
    return true;
  }), [categoryFilter, channelFilter, conversations, messageFilter, ownershipFilter, priorityFilter, search, statusFilter, user?.id]);

  // Typeahead items for the queue search: every conversation by subject
  // with the customer as the secondary line.
  const queueSuggestItems = useMemo(
    () =>
      conversations.map((conversation) => ({
        id: conversation.id,
        searchValue:conversation.customer_id,
        title: conversation.subject || conversation.customer_name || conversation.customer_email || String(conversation.id),
        meta: [conversation.customer_name || conversation.customer_email, conversation.channel]
          .filter(Boolean)
          .join(' · '),
      })),
    [conversations]
  );

  // Typeahead items for the knowledge-base search: loaded article titles.
  const knowledgeSuggestItems = useMemo(
    () =>
      knowledgeArticles.map((article) => ({
        id: article.id,
        title: article.title || '',
        meta: article.excerpt || '',
      })),
    [knowledgeArticles]
  );

  useEffect(() => {
    const handleShortcut = (event) => {
      const tagName = event.target?.tagName;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName) || event.target?.isContentEditable) return;
      if (event.key === '/') {
        event.preventDefault();
        queueSearchRef.current?.focus();
        return;
      }
      if (event.key === 'r' && canReply) {
        event.preventDefault();
        replyInputRef.current?.focus();
        return;
      }
      if (!['j', 'k'].includes(event.key) || visibleConversations.length === 0) return;
      const currentIndex = visibleConversations.findIndex((conversation) => conversation.id === selectedId);
      const nextIndex = event.key === 'j'
        ? Math.min(visibleConversations.length - 1, currentIndex < 0 ? 0 : currentIndex + 1)
        : Math.max(0, currentIndex <= 0 ? visibleConversations.length - 1 : currentIndex - 1);
      setSelectedId(visibleConversations[nextIndex].id);
    };
    window.addEventListener('keydown', handleShortcut);
    return () => window.removeEventListener('keydown', handleShortcut);
  }, [canReply, selectedId, visibleConversations]);

  const runAction = async (request, successMessage) => {
    if(!selected||!currentSelection(selected.id)||sendingRef.current)return;
    sendingRef.current=true;setBusy(true);
    try {
      await request();
      if(!currentSelection(selected.id))return;
      if (successMessage) toast.success(successMessage);
      await Promise.all([
        loadConversations({ quiet: true }),
        selectedId ? loadDetail(selectedId, { quiet: true }) : Promise.resolve(),
        selectedId ? loadCustomer360(selectedId) : Promise.resolve(),
      ]);
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      sendingRef.current=false;setBusy(false);
    }
  };

  const claim = () => runAction(
    () => api.post(`/support/conversations/${selected.id}/claim`),
    'Conversation claimed.'
  );

  const release = () => runAction(
    () => api.post(`/support/conversations/${selected.id}/release`, { reason: 'Released from operator workspace' }),
    'Conversation returned to the queue.'
  );

  const assign = (agentId) => {
    if (!agentId) return;
    const path = selected.agent_id ? 'reassign' : 'assign';
    runAction(
      () => api.post(`/support/conversations/${selected.id}/${path}`, { agentId }),
      selected.agent_id ? 'Conversation reassigned.' : 'Conversation assigned.'
    );
  };

  const updateStatus = (status, extra = {}) => runAction(
    () => api.put(`/support/conversations/${selected.id}/status`, { status, ...extra }),
    'Conversation status updated.'
  );

  const createFollowUpReminder = async (event) => {
    event.preventDefault();
    if (!selected?.id || !followUpDueAt || followUpBusy) return;
    const dueAt = new Date(followUpDueAt);
    if (Number.isNaN(dueAt.getTime())) return;
    setFollowUpBusy(true);
    try {
      await api.post(`/support/conversations/${selected.id}/follow-up-reminders`, {
        dueAt: dueAt.toISOString(),
        note: followUpNote.trim() || null,
        assignedTo: selected.agent_user_id || null,
      });
      setFollowUpDueAt('');
      setFollowUpNote('');
      await loadFollowUpReminders(selected.id);
      toast.success(copy('followUpCreated'));
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setFollowUpBusy(false);
    }
  };

  const updateFollowUpReminder = async (reminderId, status) => {
    if (!reminderId || followUpBusy) return;
    setFollowUpBusy(true);
    try {
      await api.patch(`/support/follow-up-reminders/${reminderId}`, { status });
      await loadFollowUpReminders(selected.id);
      toast.success(status === 'completed' ? 'Follow-up marked complete.' : 'Follow-up cancelled.');
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setFollowUpBusy(false);
    }
  };

  const downloadTranscript = async (includeInternal = false) => {
    if (!selected?.id || downloadBusy) return;
    setDownloadBusy(true);
    try {
      const response = await api.get(`/support/conversations/${selected.id}/download`, {
        params: includeInternal ? { include_internal: 'true' } : undefined,
        responseType: 'blob',
      });
      const blobUrl = URL.createObjectURL(response.data);
      const disposition = response.headers?.['content-disposition'] || '';
      const filename = disposition.match(/filename="?([^";]+)"?/i)?.[1] || `oxsteed-support-${selected.id}${includeInternal ? '-case-record' : ''}.txt`;
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(blobUrl);
      toast.success(includeInternal ? 'Full case record downloaded.' : 'Transcript downloaded.');
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setDownloadBusy(false);
    }
  };

  const retryFailedEmails = async () => {
    if (!selected?.id || emailRetryBusy || Number(selected.emailDelivery?.failed || 0) < 1) return;
    setEmailRetryBusy(true);
    try {
      const response = await api.post(`/support/conversations/${selected.id}/email/retry-failed`);
      await loadDetail(selected.id, { quiet: true });
      const queued = Number(response.data?.data?.queued || 0);
      toast.success(queued ? `${queued} customer notification${queued === 1 ? '' : 's'} queued for retry.` : 'No failed customer notifications need a retry.');
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setEmailRetryBusy(false);
    }
  };

  const retryChannelDelivery = async (deliveryId) => {
    if (!selected?.id || !deliveryId || channelRetryBusy) return;
    setChannelRetryBusy(true);
    try {
      await api.post(`/support/conversations/${selected.id}/channel-deliveries/${deliveryId}/retry`);
      await Promise.all([
        loadChannelDeliveries(selected.id),
        loadDetail(selected.id, { quiet: true }),
      ]);
      toast.success(copy('channelReplyDelivered'));
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
      await loadChannelDeliveries(selected.id);
    } finally {
      setChannelRetryBusy(false);
    }
  };

  const mergeSelectedConversation = async () => {
    if (!selected?.id || !mergeTargetId || mergeBusy) return;
    setMergeBusy(true);
    try {
      await api.post(`/support/conversations/${selected.id}/merge`, {
        targetConversationId: mergeTargetId,
        reason: mergeReason.trim(),
      });
      const targetId = mergeTargetId;
      setMergeTargetId('');
      setMergeReason('');
      await loadConversations({ quiet: true });
      setSelectedId(targetId);
      toast.success(copy('conversationsMerged'));
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setMergeBusy(false);
    }
  };

  const copyContextValue = async (value, label) => {
    if (!value || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(String(value));
      toast.success(`${label} copied.`);
    } catch {
      toast.error(`Could not copy ${label.toLowerCase()}.`);
    }
  };

  const toggleAvailability = async () => {
    if (!agentEmployment) return;
    setAvailabilityBusy(true);
    try {
      const next = !agentEmployment.is_available;
      await api.patch('/support/agent/me/availability', {
        agent_id: agentEmployment.agent_id,
        is_available: next,
      });
      setAgentEmployment((current) => current ? { ...current, is_available: next } : current);
      toast.success(next ? 'You are online for live support.' : 'You are offline for new conversations.');
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setAvailabilityBusy(false);
    }
  };

  const handleAgentReplyChange = (event) => {
    const value = event.target.value;
    setReply(value);
    if (!selectedId || !canReply || internalNote) return;
    agentSocketRef.current?.emit('agent:typing', { ticketId: selectedId, isTyping: Boolean(value.trim()) });
    window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      agentSocketRef.current?.emit('agent:typing', { ticketId: selectedId, isTyping: false });
    }, 1500);
  };

  const sendMessage = async (event) => {
    event?.preventDefault?.();
    const content = reply.trim();
    if (busy || sendingRef.current || (!content && !attachment) || !selected || !currentSelection(selected.id) || !canReply || channelNotReady) return;
    sendingRef.current = true;
    setBusy(true);
    setSendError('');
    stickToBottomRef.current = true;
    const clientMessageId = pendingMessageIdRef.current || createMessageRequestId();
    pendingMessageIdRef.current = clientMessageId;
    try {
      if (!internalNote && isExternalChannel) {
        await api.post(`/support/conversations/${selected.id}/channel-message`, {
          channel: selected.channel,
          content,
          subject: selected.subject,
          requestId: clientMessageId,
        });
      } else {
        const body = new FormData();
        if (content) body.append('content', content);
        if (attachment) body.append('file', attachment);
        body.append('isInternal', String(internalNote));
        body.append('clientMessageId', clientMessageId);
        await api.post(`/support/conversations/${selected.id}/message`, body);
      }
      // The POST confirms the send. The independent readers handle their
      // own errors and stale responses, so don't block the composer on them.
      if(!currentSelection(selected.id))return;
      void loadConversations({ quiet: true });
      if (pendingMessageIdRef.current !== clientMessageId) return;
      pendingMessageIdRef.current = null;
      setReply('');
      setAttachment(null);
      void loadDetail(selected.id, { quiet: true, refreshObligations: !internalNote });
      void loadCustomer360(selected.id);
      agentSocketRef.current?.emit('agent:typing', { ticketId: selected.id, isTyping: false });
      window.clearTimeout(typingTimerRef.current);
      toast.success(internalNote ? 'Internal note saved.' : 'Reply sent to the customer.');
    } catch (error) {
      if (!currentSelection(selected.id)||pendingMessageIdRef.current !== clientMessageId) return;
      if (isExternalChannel && !internalNote) pendingMessageIdRef.current = null;
      const message = t('common.sectionLoadFailed');
      setSendError(message);
      toast.error(message);
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };

  const generateAIDraft = async () => {
    if (!selected?.id || (!canReply && !isPlatformAdmin) || isClosed || aiDraftBusy) return;
    const sourceMessage = [...(detail?.messages || [])]
      .reverse()
      .find((message) => !message.is_agent && message.message_type !== 'internal_note');
    const sourceContent = String(sourceMessage?.content || selected.description || '').trim();
    if (!sourceContent) {
      toast.error(copy('noCustomerMessageToDraft'));
      return;
    }
    const targetBusinessId = selected.business_id || businessId;
    if (!targetBusinessId) {
      toast.error(copy('missingSupportBusiness'));
      return;
    }
    setAiDraftBusy(true);
    try {
      const { data } = await api.post(`/support/${targetBusinessId}/ai/message`, {
        conversationId: selected.id,
        content: sourceContent,
        language: user?.preferred_language || 'en',
      });
      setAiDraft(data?.data || null);
      toast.success(copy('aiDraftReady'));
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setAiDraftBusy(false);
    }
  };

  const applyAIDraft = async () => {
    if (!aiDraft?.id || aiDraftBusy || !selected?.business_id && !businessId) return;
    const targetBusinessId = selected.business_id || businessId;
    setAiDraftBusy(true);
    try {
      await api.post(`/support/${targetBusinessId}/ai/drafts/${aiDraft.id}/apply`);
      setAiDraft(null);
      await Promise.all([
        loadConversations({ quiet: true }),
        loadDetail(selected.id, { quiet: true }),
        loadCustomer360(selected.id),
      ]);
      toast.success(copy('aiDraftSent'));
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setAiDraftBusy(false);
    }
  };

  const discardAIDraft = async () => {
    if (!aiDraft?.id || aiDraftBusy || !selected?.business_id && !businessId) return;
    const targetBusinessId = selected.business_id || businessId;
    setAiDraftBusy(true);
    try {
      await api.post(`/support/${targetBusinessId}/ai/drafts/${aiDraft.id}/discard`);
      setAiDraft(null);
      toast.success(copy('aiDraftDiscarded'));
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setAiDraftBusy(false);
    }
  };

  const editAgentMessage = async (messageId) => {
    const content = editingContent.trim();
    if (!content || !selected?.id || busy) return;
    setBusy(true);
    try {
      await api.put(`/support/conversations/${selected.id}/agent-messages/${messageId}`, { content });
      await loadDetail(selected.id, { quiet: true });
      setEditingMessageId(null);
      setEditingContent('');
      toast.success(copy('replyUpdated'));
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setBusy(false);
    }
  };

  const redactMessage = async (message) => {
    if (!selected?.id || !message?.id || busy || message.redacted_at) return;
    const reason = window.prompt(copy('redactReasonPrompt'), copy('redactReasonDefault'));
    if (reason === null) return;
    setBusy(true);
    try {
      await api.post(`/support/conversations/${selected.id}/messages/${message.id}/redact`, { reason });
      await Promise.all([
        loadDetail(selected.id, { quiet: true }),
        loadCustomer360(selected.id),
      ]);
      toast.success(copy('messageRedacted'));
    } catch (error) {
      toast.error(t('common.sectionLoadFailed'));
    } finally {
      setBusy(false);
    }
  };

  const openCount = conversations.filter((row) => !['resolved', 'closed', 'merged'].includes(row.status)).length;
  const unassignedCount = conversations.filter((row) => !row.agent_id && !['resolved', 'closed', 'merged'].includes(row.status)).length;
  const mineCount = conversations.filter((row) => row.agent_user_id === user?.id && !['resolved', 'closed', 'merged'].includes(row.status)).length;
  const queueCount=n=>loading||queueError?'—':hasMoreConversations?(n>0?`≥${n}`:'—'):n;
  const categories = useMemo(() => Array.from(new Set(conversations.map((row) => row.category || 'general'))).sort(), [conversations]);

  return (
    <section className={`${embedded ? 'ox-support-workspace' : 'min-h-[72vh]'} overflow-hidden rounded-[28px] border border-line-slate-800 bg-surf-slate-950/90 text-fg-white shadow-2xl`}>
      <div className="border-b border-line-slate-800 bg-gradient-to-r from-surf-slate-950 via-surf-slate-900 to-surf-slate-950 p-5 sm:p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-fg-orange">
              <Headphones size={16} /> {copy('title')}
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-medium ${
                  realtimeStatus === 'connected'
                    ? 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald-strong'
                    : realtimeStatus === 'reconnecting' || realtimeStatus === 'connecting'
                      ? 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber-strong'
                      : 'border-line-slate-700 bg-surf-slate-900 text-fg-slate-muted'
                }`}
                aria-live="polite"
                title={copy('connectionTitle')}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${
                  realtimeStatus === 'connected' ? 'bg-emerald-400' : realtimeStatus === 'offline' ? 'bg-slate-500' : 'bg-amber-400'
                }`} />
                {realtimeStatus === 'connected' ? copy('liveOn') : realtimeStatus === 'offline' ? copy('liveOff') : copy('reconnecting')}
              </span>
            </div>
            <h2 className="mt-2 text-2xl font-semibold">{copy('headline')}</h2>
            <p className="mt-2 max-w-3xl text-sm leading-6 text-fg-slate-muted">
              {copy('description')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {!isPlatformAdmin && agentEmployment && (
              <button
                type="button"
                onClick={toggleAvailability}
                disabled={availabilityBusy || sectionErrors.agentEmployment}
                className={`inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2 text-sm font-semibold disabled:opacity-85 ${agentEmployment.is_available ? 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald-strong' : 'border-line-slate-700 bg-surf-slate-900 text-fg-slate'}`}
              >
                {agentEmployment.is_available ? <Wifi size={15} /> : <WifiOff size={15} />}
                {agentEmployment.is_available ? copy('onlineForSupport') : copy('goOnline')}
              </button>
            )}
            <button
              type="button"
              onClick={() => loadConversations()}
              disabled={loading}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-line-slate-700 bg-surf-slate-900 px-4 py-2 text-sm text-fg-slate-strong hover:border-line-orange-500/85 disabled:opacity-85"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> {copy('refresh')}
            </button>
          </div>
        </div>
        {queueError && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red-strong" role="alert">
            <span>{queueError}</span>
            <button type="button" onClick={() => loadConversations()} disabled={loading} className="rounded-lg border border-line-red-400/65 px-3 py-1.5 text-xs font-semibold hover:bg-red-500/10 disabled:opacity-85">{copy('tryAgain')}</button>
          </div>
        )}
        {(sectionErrors.agents || sectionErrors.agentEmployment || sectionErrors.markRead) && (
          <div className="mt-3">
            <SectionLoadError
              compact
              onRetry={() => { loadAgents(); loadAgentEmployment(); if (selectedId) loadDetail(selectedId); }}
            />
          </div>
        )}
        {queueUpdatedAt && !queueError && <div className="mt-2 text-end text-[11px] text-fg-slate">{copy('queueUpdated')} {queueUpdatedAt.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>}
        <div className="mt-5 grid grid-cols-3 gap-3">
          {[
            [copy('stats.active'), queueCount(openCount), Inbox],
            [copy('stats.unassigned'), queueCount(unassignedCount), AlertTriangle],
            [copy('stats.mine'), queueCount(mineCount), Lock],
          ].map(([label, value, Icon]) => (
            <div key={label} className="rounded-2xl border border-line-slate-800 bg-surf-slate-900/70 p-3 sm:p-4">
              <Icon size={15} className="text-fg-orange" />
              <div className="mt-2 text-xl font-semibold">{value}</div>
              <div className="text-xs text-fg-slate-muted">{label}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="grid min-h-[620px] grid-cols-1 xl:grid-cols-[390px_minmax(0,1fr)]">
        <aside className="border-b border-line-slate-800 p-4 xl:border-b-0 xl:border-e">
          <div
            className="relative"
            ref={(el) => { queueSearchRef.current = el ? el.querySelector('input') : null; }}
          >
            <SuggestDropdown
              id="support-queue-search"
              className={embedded?"":"sd-theme-dark"}
              items={queueSuggestItems}
              value={search}
              onQueryChange={setSearch}
              onSelect={(item) => { setSearch(exactContactSearch&&item.searchValue?String(item.searchValue):item.title||''); setSelectedId(item.id); }}
              recentsKey={`oxsteed_support_queue_search_recents:${user.id}:${businessId??"platform"}`}
              placeholder={exactContactSearch?t('adminMessages.exactContactSearchPlaceholder'):copy('searchPlaceholder')}
              ariaLabel={exactContactSearch?t('adminMessages.exactContactSearchPlaceholder'):copy('searchPlaceholder')}
            />
          </div>
          <p className="mt-2 text-[11px] text-fg-slate">{copy('shortcuts')}: <span className="text-fg-slate-muted">/</span> {copy('shortcutSearch')} · <span className="text-fg-slate-muted">j/k</span> {copy('shortcutMove')} · <span className="text-fg-slate-muted">r</span> {copy('shortcutReply')}</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs">
              <option value="active">{copy('status.active')}</option>
              <option value="all">{copy('allStatuses')}</option>
              <option value="pending">{copy('status.pending')}</option>
              <option value="reopened">{copy('status.reopened')}</option>
              <option value="waiting_for_agent">{copy('status.waitingForAgent')}</option>
              <option value="in_progress">{copy('status.inProgress')}</option>
              <option value="waiting_for_customer">{copy('status.waitingForCustomer')}</option>
              <option value="escalated">{copy('status.escalated')}</option>
              <option value="resolved">{copy('status.resolved')}</option>
              <option value="merged">{copy('status.merged')}</option>
            </select>
            <select value={ownershipFilter} onChange={(event) => setOwnershipFilter(event.target.value)} className="rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs">
              <option value="all">{copy('allOwners')}</option>
              <option value="mine">{copy('assignedToMe')}</option>
              <option value="unassigned">{copy('stats.unassigned')}</option>
            </select>
            <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)} className="col-span-2 rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs">
              <option value="all">{copy('allPriorities')}</option>
              <option value="urgent">{copy('priority.urgent')}</option>
              <option value="high">{copy('priority.high')}</option>
              <option value="normal">{copy('priority.normal')}</option>
              <option value="low">{copy('priority.low')}</option>
            </select>
            <select value={messageFilter} onChange={(event) => setMessageFilter(event.target.value)} className="col-span-2 rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs">
              <option value="all">{copy('allMessages')}</option>
              <option value="unread">{copy('unreadCustomer')}</option>
            </select>
            <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="col-span-2 rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs">
              <option value="all">{copy('allCategories')}</option>
              {categories.map((category) => <option key={category} value={category}>{category.replace(/_/g, ' ')}</option>)}
            </select>
            <select value={channelFilter} onChange={(event) => setChannelFilter(event.target.value)} className="col-span-2 rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs">
              <option value="all">{copy('allChannels')}</option>
              <option value="web_chat">{copy('channels.webChat')}</option>
              <option value="email">{copy('channels.email')}</option>
              <option value="sms">{copy('channels.sms')}</option>
              <option value="phone">{copy('channels.phone')}</option>
              <option value="social">{copy('channels.social')}</option>
            </select>
          </div>

          <div className="mt-4 max-h-[520px] space-y-2 overflow-y-auto pe-1">
            {!loading && visibleConversations.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line-slate-700 p-6 text-center text-sm text-fg-slate-muted">
                {queueError ? copy('queueUnavailable') : copy('noMatches')}
              </div>
            )}
            {visibleConversations.map((conversation) => (
              <button
                type="button"
                key={conversation.id}
                onClick={() => setSelectedId(conversation.id)}
                className={`w-full rounded-2xl border p-4 text-start transition ${selectedId === conversation.id ? 'border-line-orange-500/85 bg-orange-500/10' : 'border-line-slate-800 bg-surf-slate-900/65 hover:border-line-slate-700'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold">{conversation.customer_name || conversation.customer_email || copy('customer')}</div>
                    <div className="mt-1 truncate text-xs text-fg-slate-muted">{conversation.subject}</div>
                  </div>
                  <span className={`text-[11px] font-semibold uppercase ${PRIORITY[conversation.priority] || 'text-fg-slate-muted'}`}>{conversation.priority || copy('priority.normal')}</span>
                </div>
                <div className="mt-3 line-clamp-2 text-xs leading-5 text-fg-slate-muted">{conversation.last_message || conversation.description || copy('noPreview')}</div>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {statusBadge(conversation.status, t)}
                    <span className="rounded-full border border-line-slate-700 px-2 py-1 text-[10px] font-semibold uppercase tracking-wide text-fg-slate-muted">{conversation.channel || copy('channels.webChat')}</span>
                    {Number(conversation.unread_count || 0) > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-line-orange-500/65 bg-orange-500/10 px-2 py-1 text-[11px] font-semibold text-fg-orange-strong" aria-label={copy('unreadAria', { count: conversation.unread_count })}>
                        <MessageSquare size={11} /> {copy('newCount', { count: conversation.unread_count })}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] text-fg-slate">{formatWhen(conversation.updated_at || conversation.created_at)}</span>
                </div>
              </button>
            ))}
            {hasMoreConversations && (
              <button
                type="button"
                onClick={() => loadConversations({ quiet: true, append: true })}
                disabled={loadingMore}
                className="w-full rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs font-semibold text-fg-slate transition hover:border-line-orange-500/85 disabled:opacity-85"
              >
                {loadingMore ? copy('loadingMore') : copy('loadMore')}
              </button>
            )}
          </div>
        </aside>

        <div className="flex min-h-0 flex-col">
          {!selected ? (selectedId ? <div className="p-5">{sectionErrors.detail?<SectionLoadError onRetry={()=>loadDetail(selectedId)}/>:<p role="status">{t('common.loading')}</p>}</div>:(
            <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
              <UserRound size={42} className="text-slate-700" />
              <h3 className="mt-4 text-lg font-semibold">{copy('selectConversation')}</h3>
              <p className="mt-2 max-w-md text-sm text-fg-slate-muted">{copy('selectDescription')}</p>
            </div>
          )) : (
            <>
              <header className="border-b border-line-slate-800 p-5">
                <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {statusBadge(selected.status, t)}
                      <span className={`text-xs font-semibold uppercase ${PRIORITY[selected.priority] || 'text-fg-slate-muted'}`}>{t(`support.workspace.priority.${selected.priority}`, { defaultValue: selected.priority || 'normal' })} {copy('prioritySuffix')}</span>
                    </div>
                    <h3 className="mt-3 text-xl font-semibold">{selected.subject}</h3>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-fg-slate-muted">
                      <span>{selected.customer_name || copy('customer')} · {selected.customer_email || copy('noEmail')}</span>
                      {selected.customer_email && <button type="button" onClick={() => copyContextValue(selected.customer_email, copy('email'))} className="inline-flex items-center gap-1 rounded-lg border border-line-slate-700 px-2 py-1 text-[11px] text-fg-slate hover:border-line-orange-500/85" title={copy('copyCustomerEmail')}><Copy size={11} /> {copy('email')}</button>}
                      <button type="button" onClick={() => copyContextValue(selected.id, copy('conversationId'))} className="inline-flex items-center gap-1 rounded-lg border border-line-slate-700 px-2 py-1 text-[11px] text-fg-slate hover:border-line-orange-500/85" title={copy('copyConversationId')}><Copy size={11} /> {copy('id')}</button>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full border border-line-slate-700 bg-surf-slate-900/80 px-2.5 py-1 text-fg-slate">
                        {selected.customerHistory?.previousConversationCount > 0
                          ? copy('returningCustomer', { count: selected.customerHistory.previousConversationCount })
                          : copy('noPriorConversations')}
                      </span>
                      <span className="rounded-full border border-line-slate-700 bg-surf-slate-900/80 px-2.5 py-1 text-fg-slate">
                        {selected.category || 'general'}
                      </span>
                      <span className="rounded-full border border-line-blue-500/65 bg-blue-500/10 px-2.5 py-1 text-fg-blue-strong">
                        {copy('channel')} · {selected.channel || copy('channels.webChat')}
                      </span>
                      <span className="rounded-full border border-line-slate-700 bg-surf-slate-900/80 px-2.5 py-1 text-fg-slate">
                        {actualTotal(selected.customer_message_count)??'—'} {copy('customerMessages')} · {actualTotal(selected.agent_message_count)??'—'} {copy('supportMessages')}
                      </span>
                      {selected.review && (
                        <span className="rounded-full border border-line-emerald-500/65 bg-emerald-500/10 px-2.5 py-1 text-fg-emerald-strong">
                          {copy('reviewed')} · {selected.review.rating}/5
                        </span>
                      )}
                      {selected.emailDelivery && Number(selected.emailDelivery.failed || 0) > 0 && (
                        <span className="rounded-full border border-line-red-500/65 bg-red-500/10 px-2.5 py-1 text-fg-red-strong" title={copy('emailDeliveryAttention')}>
                          {copy('emailDeliveryIssue')} · {selected.emailDelivery.failed} {copy('failed')}
                        </span>
                      )}
                      {selected.emailDelivery && Number(selected.emailDelivery.pending || 0) > 0 && (
                        <span className="rounded-full border border-line-amber-500/65 bg-amber-500/10 px-2.5 py-1 text-fg-amber-strong" title={copy('emailQueued')}>
                          {copy('emailRetryQueued')} · {selected.emailDelivery.pending} {copy('pending')}
                        </span>
                      )}
                      {channelDeliveries.filter((delivery) => ['failed', 'not_configured'].includes(delivery.status)).map((delivery) => (
                        <span key={delivery.id} className="inline-flex items-center gap-2 rounded-full border border-line-red-500/65 bg-red-500/10 px-2.5 py-1 text-fg-red-strong" title={delivery.error_message || copy('channelDeliveryAttention')}>
                          {delivery.channel.toUpperCase()} {copy('delivery')} {delivery.status === 'not_configured' ? copy('notConfigured') : copy('failed')}
                          <button type="button" onClick={() => retryChannelDelivery(delivery.id)} disabled={channelRetryBusy} className="font-semibold underline disabled:opacity-85">{copy('retry')}</button>
                        </span>
                      ))}
                    </div>
                    <div className="mt-2 flex flex-wrap gap-4 text-xs text-fg-slate">
                      <span>{copy('opened')} {formatWhen(selected.created_at)}</span>
                      <span>{selected.agent_name ? copy('assignedTo', { name: selected.agent_name }) : selected.agent_id?'—':copy('stats.unassigned')}</span>
                      {selected.first_response_at && <span>{copy('firstResponse')} {formatWhen(selected.first_response_at)}</span>}
                      {!busy && !slaRefreshing && !detailLoading && activeSupportSlaTargets(selected, { includeClaim: true }).map(({kind,target}) => <SlaTimer key={kind} kind={kind} target={target} label={copy(kind)} locale={i18n.language} overdueLabel={t('common.overdue')} />)}
                    </div>
                    {(sectionErrors.detail || sectionErrors.channelDeliveries) && (
                      <div className="mt-3">
                        <SectionLoadError
                          compact
                          onRetry={() => { if (selectedId) { loadDetail(selectedId); loadChannelDeliveries(selectedId); } }}
                        />
                      </div>
                    )}
                    {/* G1-B7: booking linked to this conversation, filed from
                        the customer booking/job detail. Same redacted read
                        admins use; never shown when the conversation links
                        no booking. */}
                    {linkedBookingId && (
                      <div className="mt-3 rounded-xl border border-line-orange-500/65 bg-orange-500/5 p-3" data-track-private>
                        <p className="text-xs font-semibold uppercase tracking-wide text-fg-orange-strong">{copy('linkedBookingTitle')}</p>
                        {linkedBookingError && <div className="mt-2"><SectionLoadError compact onRetry={() => setLinkedRetryNonce((n) => n + 1)} /></div>}
                        {!linkedBooking && !linkedBookingError && <p className="mt-1 text-xs text-fg-slate-muted">{t('adminSupportBooking.loading')}</p>}
                        {linkedBooking?.booking && (
                          <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-fg-slate sm:grid-cols-2">
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.service')}</dt><dd className="font-medium text-fg-slate-strong">{linkedBooking.booking.serviceName || '—'}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.status')}</dt><dd>{linkedBooking.booking.status}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.requestedDate')}</dt><dd>{linkedBooking.booking.requestedDate ? new Date(`${linkedBooking.booking.requestedDate}T12:00:00`).toLocaleDateString(i18n.language) : '—'}{linkedBooking.booking.requestedStartTime ? ` · ${linkedBooking.booking.requestedStartTime}` : ''}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.customer')}</dt><dd>{linkedBooking.booking.customer?.name || linkedBooking.booking.customer?.email || '—'}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.helper')}</dt><dd>{linkedBooking.booking.helper?.name || linkedBooking.booking.helper?.email || t('adminSupportBooking.unassigned')}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.paymentStatus')}</dt><dd>{linkedBooking.payment?.status || '—'}{linkedBooking.payment?.amountCents != null ? ` · ${new Intl.NumberFormat(i18n.language || 'en', { style: 'currency', currency: 'USD' }).format(linkedBooking.payment.amountCents / 100)}` : ''}</dd></div>
                            {linkedBooking.job && <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.convertedJob')}</dt><dd>{linkedBooking.job.title || linkedBooking.job.id} · {linkedBooking.job.status}</dd></div>}
                          </dl>
                        )}
                      </div>
                    )}
                    {/* G1-D14: tool-rental booking linked to this
                        conversation, filed from the renter's booking card.
                        Same redacted read admins use; never shown when
                        the conversation links no tool booking. */}
                    {linkedToolBookingId && (
                      <div className="mt-3 rounded-xl border border-line-orange-500/65 bg-orange-500/5 p-3" data-track-private>
                        <p className="text-xs font-semibold uppercase tracking-wide text-fg-orange-strong">{copy('linkedToolBookingTitle')}</p>
                        {linkedToolBookingError && <div className="mt-2"><SectionLoadError compact onRetry={() => setLinkedRetryNonce((n) => n + 1)} /></div>}
                        {!linkedToolBooking && !linkedToolBookingError && <p className="mt-1 text-xs text-fg-slate-muted">{t('adminSupportBooking.loading')}</p>}
                        {linkedToolBooking?.toolBooking && (
                          <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs text-fg-slate sm:grid-cols-2">
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.tool')}</dt><dd className="font-medium text-fg-slate-strong">{linkedToolBooking.toolBooking.toolName || '—'}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.status')}</dt><dd>{linkedToolBooking.toolBooking.status}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.rentalDates')}</dt><dd>{linkedToolBooking.toolBooking.startDate ? new Date(`${linkedToolBooking.toolBooking.startDate}T12:00:00`).toLocaleDateString(i18n.language) : '—'}{linkedToolBooking.toolBooking.endDate ? ` - ${new Date(`${linkedToolBooking.toolBooking.endDate}T12:00:00`).toLocaleDateString(i18n.language)}` : ''}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.renter')}</dt><dd>{linkedToolBooking.toolBooking.renter?.name || linkedToolBooking.toolBooking.renter?.email || '—'}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.owner')}</dt><dd>{linkedToolBooking.toolBooking.owner?.name || linkedToolBooking.toolBooking.owner?.email || '—'}</dd></div>
                            <div><dt className="text-fg-slate-muted">{t('adminSupportBooking.totalPrice')}</dt><dd>{linkedToolBooking.toolBooking.totalPrice != null ? new Intl.NumberFormat(i18n.language || 'en', { style: 'currency', currency: 'USD' }).format(Number(linkedToolBooking.toolBooking.totalPrice)) : '—'}</dd></div>
                          </dl>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" onClick={downloadTranscript} disabled={downloadBusy} className="inline-flex items-center gap-2 rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs text-fg-slate hover:border-line-orange-500/85 disabled:opacity-85" title={copy('downloadTranscript')}>
                      <Download size={13} /> {downloadBusy ? copy('preparing') : copy('download')}
                    </button>
                    <button type="button" onClick={() => downloadTranscript(true)} disabled={downloadBusy} className="inline-flex items-center gap-2 rounded-xl border border-line-amber-500/65 bg-amber-500/5 px-3 py-2 text-xs text-fg-amber-strong hover:border-line-amber-400/90 disabled:opacity-85" title={copy('downloadCaseRecord')}>
                      <Download size={13} /> {copy('caseRecord')}
                    </button>
                    {Number(selected.emailDelivery?.failed || 0) > 0 && (
                      <button type="button" onClick={retryFailedEmails} disabled={emailRetryBusy} className="inline-flex items-center gap-2 rounded-xl border border-line-red-500/65 bg-red-500/5 px-3 py-2 text-xs text-fg-red-strong hover:border-line-red-400/90 disabled:opacity-85" title={copy('retryFailedNotifications')}>
                        <RefreshCw size={13} className={emailRetryBusy ? 'animate-spin' : ''} /> {emailRetryBusy ? copy('retrying') : copy('retryEmail')}
                      </button>
                    )}
                    {!selected.agent_id && !isClosed && (
                      <button type="button" onClick={claim} disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-orange-600 px-3 py-2 text-xs font-semibold hover:bg-orange-500 disabled:opacity-85">
                        <Lock size={13} /> {copy('claim')}
                      </button>
                    )}
                    {selected.agent_id && (isAssignedToMe || isPlatformAdmin) && !isClosed && (
                      <button type="button" onClick={release} disabled={busy} className="inline-flex items-center gap-2 rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs text-fg-slate hover:border-line-slate-600 disabled:opacity-85">
                        <Unlock size={13} /> {copy('release')}
                      </button>
                    )}
                    {isPlatformAdmin && !isClosed && (
                      <select value={selected.agent_id || ''} onChange={(event) => assign(event.target.value)} disabled={busy || sectionErrors.agents} className="rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs">
                        <option value="">{copy('assignAgent')}</option>
                        {agents.filter((agent) => agent.status === 'active').map((agent) => (
                          <option key={agent.id} value={agent.id}>{agent.name}{agent.is_available ? ' · online' : ''}</option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                {/* 289 (D-929): escalation status for this conversation —
                    the current status plus the recorded escalation history. */}
                <div className="mt-4 rounded-xl border border-line-slate-800 bg-surf-slate-950/60 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-fg-slate-muted">{copy('escalationTitle')}</div>
                    {statusBadge(selected.status, t)}
                  </div>
                  {sectionErrors.escalationHistory && (
                    <div className="mt-2"><SectionLoadError compact onRetry={() => loadEscalationHistory(selectedId, selected?.business_id)} /></div>
                  )}
                  {escalationLoading ? (
                    <p className="mt-2 text-xs text-fg-slate-muted">{copy('escalationLoading')}</p>
                  ) : escalationHistory.length === 0 && !sectionErrors.escalationHistory ? (
                    <p className="mt-2 text-xs text-fg-slate-muted">{selected.status === 'escalated' ? copy('escalationCurrentNoHistory') : copy('escalationNone')}</p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {escalationHistory.map((entry) => (
                        <li key={entry.id} className="text-xs text-fg-slate">
                          <span className="font-medium text-fg-slate-strong">{entry.from_agent_name || copy('escalationUnassigned')} → {entry.to_agent_name || copy('escalationUnassigned')}</span>
                          {entry.escalation_reason && <span className="text-fg-slate-muted"> · {entry.escalation_reason}</span>}
                          <span className="ms-2 text-fg-slate-muted">{formatWhen(entry.created_at)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* 290 (D-930): the assigned agent asks for this conversation
                    to be reassigned. One open request per conversation; the
                    move itself goes through the workspace reassign path. */}
                {isAssignedToMe && !isClosed && (
                  <div className="mt-4 rounded-xl border border-line-slate-800 bg-surf-slate-950/60 p-3">
                    <div className="text-xs font-semibold uppercase tracking-wider text-fg-slate-muted">{copy('reassignTitle')}</div>
                    {sectionErrors.exceptions && (
                      <div className="mt-2"><SectionLoadError compact onRetry={() => loadMyExceptions(selected?.business_id)} /></div>
                    )}
                    {openReassignRequest ? (
                      <p className="mt-2 text-xs text-fg-slate">{copy('reassignOpen')} · {copy(`reassignCat.${openReassignRequest.category}`)} · {openReassignRequest.description}</p>
                    ) : (
                      <div className="mt-2 grid gap-2 sm:grid-cols-[180px_1fr_auto] sm:items-end">
                        <label className="text-[11px] font-medium uppercase tracking-wider text-fg-slate-muted">{copy('reassignCategory')}
                          <select value={reassignForm.category} onChange={(event) => setReassignForm({ ...reassignForm, category: event.target.value })} disabled={reassignBusy} className="mt-1 w-full rounded-lg border border-line-slate-700 bg-surf-slate-900 px-2 py-2 text-xs text-fg-slate-strong">
                            <option value="">{copy('reassignChoose')}</option>
                            {(exceptionKinds?.reassignment_request || []).map((cat) => <option key={cat} value={cat}>{copy(`reassignCat.${cat}`)}</option>)}
                          </select>
                        </label>
                        <label className="text-[11px] font-medium uppercase tracking-wider text-fg-slate-muted">{copy('reassignDescribe')}
                          <input value={reassignForm.description} onChange={(event) => setReassignForm({ ...reassignForm, description: event.target.value })} maxLength={2000} disabled={reassignBusy} placeholder={copy('reassignDescribePlaceholder')} className="mt-1 w-full rounded-lg border border-line-slate-700 bg-surf-slate-900 px-2 py-2 text-xs text-fg-slate-strong" />
                        </label>
                        <button type="button" onClick={raiseReassignment} disabled={reassignBusy || sectionErrors.exceptions || !reassignForm.category || reassignForm.description.trim().length < 5} className="rounded-lg bg-solid-blue px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-blue-hover disabled:opacity-85">{reassignBusy ? copy('reassignRaising') : copy('reassignSubmit')}</button>
                      </div>
                    )}
                  </div>
                )}

                {(isPlatformAdmin || isAssignedToMe) && mergeTargets.length > 0 && !isClosed && (
                  <div className="mt-4 flex flex-wrap items-end gap-2 rounded-xl border border-line-violet-500/55 bg-violet-500/5 p-3">
                    <label className="min-w-[220px] flex-1 text-xs text-fg-slate-muted">{copy('mergeDuplicateInto')}
                      <select value={mergeTargetId} onChange={(event) => setMergeTargetId(event.target.value)} disabled={mergeBusy} className="mt-1 w-full rounded-lg border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs text-fg-slate-strong">
                        <option value="">{copy('chooseConversation')}</option>
                        {mergeTargets.map((conversation) => <option key={conversation.id} value={conversation.id}>{conversation.subject} · {conversation.status}</option>)}
                      </select>
                    </label>
                    <label className="min-w-[220px] flex-1 text-xs text-fg-slate-muted">{copy('reasonOptional')}
                      <input value={mergeReason} onChange={(event) => setMergeReason(event.target.value)} maxLength={1000} disabled={mergeBusy} placeholder={copy('duplicateRequest')} className="mt-1 w-full rounded-lg border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-xs text-fg-slate-strong" />
                    </label>
                    <button type="button" onClick={mergeSelectedConversation} disabled={mergeBusy || !mergeTargetId} className="rounded-lg border border-line-violet-500/75 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-fg-violet-strong hover:bg-violet-500/20 disabled:opacity-85">{mergeBusy ? copy('merging') : copy('mergeSafely')}</button>
                  </div>
                )}

                {(canReply || isPlatformAdmin) && !isClosed && (
                  <div className="mt-4 rounded-xl border border-line-blue-500/55 bg-blue-500/5 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wider text-fg-blue-strong">{copy('nextActions')}</div>
                        <div className="mt-1 text-xs text-fg-slate-muted">{copy('followUpDescription')}</div>
                      </div>
                      {followUpReminders.filter((reminder) => reminder.status === 'pending').length > 0 && <span className="rounded-full border border-line-blue-500/65 px-2 py-1 text-xs text-fg-blue-strong">{copy('pendingCount', { count: followUpReminders.filter((reminder) => reminder.status === 'pending').length })}</span>}
                    </div>
                    {sectionErrors.followUps && (
                      <div className="mt-3"><SectionLoadError compact onRetry={() => loadFollowUpReminders(selectedId)} /></div>
                    )}
                    {followUpReminders.length > 0 && (
                      <div className="mt-3 space-y-2">
                        {followUpReminders.map((reminder) => (
                          <div key={reminder.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line-slate-800 bg-surf-slate-950/60 px-3 py-2 text-xs">
                            <div className="min-w-0"><span className="font-medium text-fg-slate-strong">{formatWhen(reminder.due_at)}</span><span className="ms-2 capitalize text-fg-slate-muted">{reminder.status}</span>{reminder.note && <div className="mt-1 truncate text-fg-slate-muted">{reminder.note}</div>}</div>
                            {reminder.status === 'pending' && <div className="flex gap-2"><button type="button" disabled={followUpBusy} onClick={() => updateFollowUpReminder(reminder.id, 'completed')} className="rounded-lg border border-line-emerald-500/65 px-2 py-1 text-fg-emerald-strong hover:bg-emerald-500/10">{copy('complete')}</button><button type="button" disabled={followUpBusy} onClick={() => updateFollowUpReminder(reminder.id, 'cancelled')} className="rounded-lg border border-line-slate-700 px-2 py-1 text-fg-slate-muted hover:text-fg-slate-strong">{copy('cancel')}</button></div>}
                          </div>
                        ))}
                      </div>
                    )}
                    <form onSubmit={createFollowUpReminder} className="mt-3 grid gap-2 sm:grid-cols-[180px_1fr_auto] sm:items-end">
                      <label className="text-[11px] font-medium uppercase tracking-wider text-fg-slate-muted">{copy('dueAt')}<input type="datetime-local" required value={followUpDueAt} onChange={(event) => setFollowUpDueAt(event.target.value)} disabled={followUpBusy} className="mt-1 w-full rounded-lg border border-line-slate-700 bg-surf-slate-900 px-2 py-2 text-xs text-fg-slate-strong" /></label>
                      <label className="text-[11px] font-medium uppercase tracking-wider text-fg-slate-muted">{copy('note')}<input value={followUpNote} onChange={(event) => setFollowUpNote(event.target.value)} maxLength={2000} disabled={followUpBusy} placeholder={copy('callCustomerNextSteps')} className="mt-1 w-full rounded-lg border border-line-slate-700 bg-surf-slate-900 px-2 py-2 text-xs text-fg-slate-strong" /></label>
                      <button type="submit" disabled={followUpBusy || sectionErrors.followUps || !followUpDueAt} className="rounded-lg bg-solid-blue px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-blue-hover disabled:opacity-85">{followUpBusy ? copy('saving') : copy('addFollowUp')}</button>
                    </form>
                  </div>
                )}

                {(canReply || isPlatformAdmin || (selected.status === 'resolved' && isAssignedToMe)) && (
                  <div className="mt-4 space-y-3">
                    {!isClosed && <label className="block max-w-2xl text-xs text-fg-slate-muted">{copy('resolutionSummary')} <span className="text-fg-slate-muted">{copy('shownWhenResolved')}</span>
                      <textarea value={resolutionSummary} onChange={(event) => setResolutionSummary(event.target.value)} maxLength={2000} rows={2} className="mt-1 w-full resize-none rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-sm text-fg-slate-strong outline-none focus:border-line-orange-500" placeholder={copy('resolutionSummaryPlaceholder')} />
                    </label>}
                    {selected.resolution_summary && isClosed && <div className="max-w-2xl rounded-xl border border-line-orange-500/60 bg-orange-500/10 px-3 py-2 text-xs text-fg-orange-strong"><span className="font-semibold">{copy('resolutionSummary')}:</span> {selected.resolution_summary}{selected.resolution_reason_code && <span className="ms-2 text-fg-orange-strong/70">({selected.resolution_reason_code})</span>}</div>}
                    {!isClosed && <label className="block max-w-2xl text-xs text-fg-slate-muted">{copy('resolutionReason')}
                      <select value={resolutionReasonCode} onChange={(event) => setResolutionReasonCode(event.target.value)} disabled={busy} className="mt-1 w-full rounded-xl border border-line-slate-700 bg-surf-slate-900 px-3 py-2 text-sm text-fg-slate-strong outline-none focus:border-line-orange-500">
                        <option value="resolved">{copy('status.resolved')}</option>
                        <option value="bug_fixed">{copy('resolutionReasons.bugFixed')}</option>
                        <option value="billing">{copy('resolutionReasons.billing')}</option>
                        <option value="how_to">{copy('resolutionReasons.howTo')}</option>
                        <option value="duplicate">{copy('resolutionReasons.duplicate')}</option>
                        <option value="customer_no_response">{copy('resolutionReasons.customerNoResponse')}</option>
                        <option value="not_supported">{copy('resolutionReasons.notSupported')}</option>
                        <option value="spam">{copy('resolutionReasons.spam')}</option>
                        <option value="other">{copy('resolutionReasons.other')}</option>
                      </select>
                    </label>}
                    <div className="flex flex-wrap gap-2">
                    {!isClosed && <button type="button" disabled={busy} onClick={() => updateStatus('waiting_for_customer')} className="rounded-xl border border-line-slate-700 px-3 py-2 text-xs text-fg-slate hover:border-line-amber-500/85">{copy('waitingForCustomer')}</button>}
                    {!isClosed && <button type="button" disabled={busy} onClick={() => updateStatus('escalated')} className="rounded-xl border border-line-red-500/65 px-3 py-2 text-xs text-fg-red-strong hover:bg-red-500/10">{copy('escalate')}</button>}
                    {!isClosed && <button type="button" disabled={busy} onClick={() => updateStatus('resolved', { resolutionSummary: resolutionSummary.trim(), resolutionReasonCode })} className="inline-flex items-center gap-1.5 rounded-xl border border-line-emerald-500/65 px-3 py-2 text-xs text-fg-emerald-strong hover:bg-emerald-500/10"><CheckCircle2 size={13} /> {copy('resolve')}</button>}
                    {selected.status === 'resolved' && <button type="button" disabled={busy} onClick={() => updateStatus('closed', { resolutionSummary: selected.resolution_summary || resolutionSummary.trim(), resolutionReasonCode: selected.resolution_reason_code || resolutionReasonCode })} className="rounded-xl border border-slate-500/40 px-3 py-2 text-xs text-fg-slate-strong hover:bg-slate-500/10">{copy('closeCase')}</button>}
                    {isClosed && <button type="button" disabled={busy} onClick={() => updateStatus('open')} className="rounded-xl border border-line-blue-500/65 px-3 py-2 text-xs text-fg-blue-strong hover:bg-blue-500/10">{copy('reopen')}</button>}
                    </div>
                  </div>
                )}
              </header>

              <div
                ref={messageListRef}
                onScroll={(event) => {
                  const element = event.currentTarget;
                  const nearBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 120;
                  stickToBottomRef.current = nearBottom;
                  if (nearBottom) setShowNewMessages(false);
                }}
                className="flex-1 overflow-y-auto bg-[radial-gradient(circle_at_top,rgba(249,115,22,0.05),transparent_30%)] p-5"
              >
                {showNewMessages && <button type="button" role="status" aria-live="polite" aria-atomic="true" onClick={() => { stickToBottomRef.current = true; setShowNewMessages(false); messageListRef.current?.scrollTo({ top: messageListRef.current.scrollHeight, behavior: 'smooth' }); }} className="sticky top-2 z-10 mx-auto block rounded-full border border-line-orange-500/75 bg-surf-slate-900 px-3 py-1.5 text-xs font-semibold text-fg-orange-strong shadow-lg">{copy('newMessages')} ↓</button>}
                {customerTyping && <div className="sticky top-2 z-10 mx-auto mb-3 w-fit rounded-full border border-line-slate-700 bg-surf-slate-900 px-3 py-1.5 text-xs text-fg-slate shadow-lg" role="status" aria-live="polite">{copy('customerTyping')}</div>}
                {detailLoading ? (
                  <div className="flex h-full items-center justify-center"><RefreshCw className="animate-spin text-fg-orange-muted" /></div>
                ) : (
                  <div className="space-y-4">
                    {ticketViewerCount > 1 && (
                      <div className="rounded-xl border border-line-amber-500/65 bg-amber-500/10 px-3 py-2 text-xs font-medium text-fg-amber-strong" role="status" aria-live="polite">
                        {copy('otherStaffViewing', { count: ticketViewerCount })}
                        {ticketViewers.length > 0 && <span className="mt-1 block font-normal text-fg-amber-strong/80">{copy('currentlyViewing')}: {ticketViewers.map((viewer) => viewer.name).filter(Boolean).join(', ')}</span>}
                      </div>
                    )}
                    {(sectionErrors.customer360 || sectionErrors.lifecycle) && (
                      <SectionLoadError compact onRetry={() => { if (selectedId) loadCustomer360(selectedId); }} />
                    )}
                    <Customer360Panel
                      data={customer360}
                      loading={customer360Loading}
                      lifecycle={lifecycle}
                      lifecycleLoading={lifecycleLoading}
                      canIssueRefunds={isPlatformAdmin}
                      canAdjustCredit={isPlatformAdmin}
                      onResolutionAction={() => { if (selectedId) loadCustomer360(selectedId); }}
                    />
                    {selected.review && (
                      <section className="rounded-2xl border border-line-emerald-500/60 bg-emerald-500/10 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-fg-emerald-strong">{copy('customerReview')}</span>
                          <span className="text-lg text-fg-orange" aria-label={copy('ratingAria', { rating: selected.review.rating })}>
                            {'★'.repeat(Number(selected.review.rating || 0))}{'☆'.repeat(Math.max(0, 5 - Number(selected.review.rating || 0)))}
                          </span>
                        </div>
                        {selected.review.comment && <p className="mt-2 text-sm text-fg-slate-strong">{selected.review.comment}</p>}
                        {selected.review.nps_score != null && <p className="mt-2 text-xs text-fg-slate">{copy('npsLabel')}: <span className="font-semibold text-fg-orange-strong">{selected.review.nps_score}/10</span></p>}
                        <p className="mt-2 text-[11px] text-fg-slate-muted">{copy('submitted')} {formatWhen(selected.review.updated_at || selected.review.created_at)}</p>
                      </section>
                    )}
                    {selected.customerHistory?.previousConversationCount > 0 && (
                      <section className="rounded-2xl border border-line-slate-700 bg-surf-slate-900/80 p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-sm font-semibold text-fg-orange-strong">
                            <History size={16} /> {copy('customerHistory')}
                          </div>
                          <span className="rounded-full border border-line-orange-500/65 px-2.5 py-1 text-[11px] font-semibold text-fg-orange-strong">
                            {copy('previousConversations', { count: selected.customerHistory.previousConversationCount })}
                          </span>
                        </div>
                        <p className="mt-2 text-xs text-fg-slate-muted">
                          {copy('verifiedSupportHistory', { email: selected.customerHistory.email || selected.customer_email })}
                        </p>
                        <div className="mt-3 space-y-2">
                          {selected.customerHistory.conversations.map((history) => (
                            <details key={history.id} className="rounded-xl border border-line-slate-800 bg-surf-slate-950/70">
                              <summary className="cursor-pointer list-none px-3 py-3 text-sm">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-fg-slate-strong">{history.subject}</span>
                                  <span className="text-xs text-fg-slate-muted">{statusBadge(history.status, t)} · {formatWhen(history.created_at)}</span>
                                </div>
                                <div className="mt-1 text-xs text-fg-slate-muted">
                                  {actualTotal(history.customer_message_count)??'—'} {copy('customerMessages')} · {actualTotal(history.agent_message_count)??'—'} {copy('supportMessages')}
                                </div>
                              </summary>
                              <div className="space-y-2 border-t border-line-slate-800 px-3 py-3">
                                {history.messages.length === 0 && <p className="text-xs text-fg-slate-muted">{copy('noMessagesRecorded')}</p>}
                                {history.messages.map((message) => {
                                  const fromAgent = Boolean(message.is_agent || message.is_from_agent);
                                  const isNote = message.message_type === 'internal_note';
                                  return (
                                    <div key={message.id} className={`rounded-xl border px-3 py-2 text-xs ${isNote ? 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber-strong' : fromAgent ? 'border-line-orange-500/55 bg-orange-500/10 text-fg-orange-strong' : 'border-line-slate-800 bg-surf-slate-900 text-fg-slate'}`}>
                                      <div className="mb-1 flex items-center gap-2 text-[10px] opacity-70">
                                        <span>{message.sender_name || (fromAgent ? copy('supportTeam') : history.customer_name || copy('customer'))}</span>
                                        {isNote && <span className="rounded-full border border-line-amber-400/65 px-1.5 py-0.5">{copy('internalNote')}</span>}
                                        <span className="ms-auto">{formatWhen(message.created_at)}</span>
                                      </div>
                                      {message.attachment_url && <a href={message.attachment_url} download={message.attachment_name || undefined} target="_blank" rel="noreferrer" className="group relative mb-2 block w-fit" aria-label={copy('downloadAttachment', { name: message.attachment_name || copy('supportAttachment') })}><img src={message.attachment_url} alt={message.attachment_name || copy('supportAttachment')} className="max-h-40 max-w-full rounded-lg object-contain transition group-hover:opacity-90" /><span className="absolute bottom-2 end-2 inline-flex items-center gap-1 rounded-lg bg-surf-slate-950/85 px-2 py-1 text-[11px] font-semibold text-fg-white opacity-0 shadow transition group-hover:opacity-100 group-focus-visible:opacity-100"><Download size={12} /> {copy('download')}</span></a>}
                                      {messageBody(message) && <div className="whitespace-pre-wrap leading-5">{messageBody(message)}</div>}
                                      {message.edited_at && <div className="mt-1 text-[10px] opacity-60">{copy('edited')} {formatWhen(message.edited_at)}</div>}
                                    </div>
                                  );
                                })}
                              </div>
                            </details>
                          ))}
                        </div>
                      </section>
                    )}
                    {selected.description && (!selected.messages || selected.messages.length === 0) && (
                      <div className="max-w-[82%] rounded-2xl border border-line-slate-800 bg-surf-slate-900 p-4 text-sm leading-6 text-fg-slate-strong">{selected.description}</div>
                    )}
                    {(selected.messages || []).map((message) => {
                      const fromAgent = Boolean(message.is_agent || message.is_from_agent);
                      const isNote = message.message_type === 'internal_note';
                      const channelDelivery = channelDeliveryByMessageId.get(message.id);
                      const isChannelReply = message.message_type === 'outbound_channel';
                      const channelDeliveryStatus = channelDelivery?.status || message.status;
                      const canEdit = fromAgent && !isNote && !isClosed
                        && (isPlatformAdmin || message.sender_id === user?.id)
                        && Date.now() - new Date(message.created_at).getTime() < 15 * 60 * 1000;
                      const canRedact = !isClosed && !message.redacted_at;
                      return (
                        <div key={message.id} className={`flex ${fromAgent ? 'justify-end' : 'justify-start'}`}>
                          <div className={`max-w-[84%] rounded-2xl border px-4 py-3 ${isNote ? 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber-strong' : fromAgent ? 'border-line-orange-500/55 bg-solid-orange text-on-solid' : 'border-line-slate-800 bg-surf-slate-900 text-fg-slate-strong'}`}>
                            <div className="mb-2 flex items-center gap-2 text-[11px] opacity-70">
                              <span>{message.sender_name || (fromAgent ? copy('supportTeam') : selected.customer_name || copy('customer'))}</span>
                              {isNote && <span className="rounded-full border border-line-amber-400/65 px-2 py-0.5">{copy('internalNote')}</span>}
                              {isChannelReply && channelDeliveryStatus === 'sending' && <span className="rounded-full border border-line-blue-400/65 px-2 py-0.5 text-fg-blue-strong">{copy('deliveringVia', { channel: message.channel || selected.channel })}</span>}
                              {isChannelReply && channelDeliveryStatus === 'failed' && <span className="rounded-full border border-line-red-400/65 px-2 py-0.5 text-fg-red-strong">{copy('deliveryFailed')}</span>}
                            </div>
                            {message.attachment_url && <a href={message.attachment_url} download={message.attachment_name || undefined} target="_blank" rel="noreferrer" className="group relative mb-2 block w-fit" aria-label={copy('downloadAttachment', { name: message.attachment_name || copy('supportAttachment') })}><img src={message.attachment_url} alt={message.attachment_name || copy('supportAttachment')} onLoad={() => { if (stickToBottomRef.current) messageListRef.current?.scrollTo({ top: messageListRef.current.scrollHeight, behavior: 'auto' }); }} className="max-h-64 max-w-full rounded-xl object-contain transition group-hover:opacity-90" /><span className="absolute bottom-2 end-2 inline-flex items-center gap-1 rounded-lg bg-surf-slate-950/85 px-2 py-1 text-[11px] font-semibold text-fg-white opacity-0 shadow transition group-hover:opacity-100 group-focus-visible:opacity-100"><Download size={12} /> {copy('download')}</span></a>}
                            {editingMessageId === message.id ? (
                              <div className="space-y-2">
                                <textarea value={editingContent} onChange={(event) => setEditingContent(event.target.value)} maxLength={5000} rows={3} className="w-full rounded-xl bg-surf-slate-900 px-3 py-2 text-fg-white" />
                                <div className="flex gap-2">
                                  <button type="button" onClick={() => editAgentMessage(message.id)} disabled={busy || !editingContent.trim()} className="rounded-lg bg-veil/20 px-3 py-1.5 text-xs font-semibold">{copy('save')}</button>
                                  <button type="button" onClick={() => setEditingMessageId(null)} className="rounded-lg px-3 py-1.5 text-xs text-fg-white/85">{copy('cancel')}</button>
                                </div>
                              </div>
                            ) : (
                              <>
                                {messageBody(message) && <div className="whitespace-pre-wrap text-sm leading-6">{messageBody(message)}</div>}
                                <div className="mt-2 flex flex-wrap gap-3">
                                  {canEdit && <button type="button" onClick={() => { setEditingMessageId(message.id); setEditingContent(messageBody(message)); }} className="inline-flex items-center gap-1 text-xs opacity-75 hover:opacity-100"><Pencil size={12} /> {copy('editReply')}</button>}
                                  {canRedact && <button type="button" onClick={() => redactMessage(message)} disabled={busy} className="inline-flex items-center gap-1 text-xs text-fg-red-strong/80 opacity-80 hover:opacity-100 disabled:opacity-85"><Trash2 size={12} /> {copy('redact')}</button>}
                                  {isChannelReply && channelDelivery && channelDeliveryStatus !== 'sent' && ['failed', 'not_configured'].includes(channelDeliveryStatus) && <button type="button" onClick={() => retryChannelDelivery(channelDelivery.id)} disabled={channelRetryBusy} className="inline-flex items-center gap-1 text-xs font-semibold text-fg-red-strong underline disabled:opacity-85"><RefreshCw size={12} /> {copy('retryDelivery')}</button>}
                                </div>
                              </>
                            )}
                            {fromAgent && message.read_by_recipient && <div className="mt-2 text-[11px] opacity-60">{copy('readByCustomer')}</div>}
                            {message.edited_at && <div className="mt-2 text-[11px] opacity-60">{copy('edited')} {formatWhen(message.edited_at)}</div>}
                            <div className="mt-2 flex items-center gap-1 text-[11px] opacity-60"><Clock3 size={11} /> {formatWhen(message.created_at)}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <form onSubmit={sendMessage} className="border-t border-line-slate-800 bg-surf-slate-950 p-5">
                {!canReply && !isClosed && (
                  <div className="mb-3 rounded-xl border border-line-amber-500/60 bg-amber-500/10 p-3 text-xs text-fg-amber-strong">
                    {copy('claimBeforeReply')}
                  </div>
                )}
                    <div className="ox-support-composer-tools mb-3 flex flex-wrap gap-2">
                  <button type="button" aria-pressed={!internalNote} onClick={() => setInternalNote(false)} className={`rounded-xl px-3 py-2 text-xs font-semibold ${!internalNote ? 'bg-solid-orange text-on-solid' : 'bg-surf-slate-900 text-fg-slate-muted'}`}><MessageSquare size={12} className="me-1 inline" /> {copy('customerReply')}</button>
                  <button type="button" aria-pressed={internalNote} onClick={() => setInternalNote(true)} className={`rounded-xl px-3 py-2 text-xs font-semibold ${internalNote ? 'bg-solid-amber text-on-solid' : 'bg-surf-slate-900 text-fg-slate-muted'}`}><Lock size={12} className="me-1 inline" /> {copy('internalNote')}</button>
                  <select
                    value={quickReply}
                    onChange={(event) => {
                      const next = responseTemplates.find((template) => String(template.id) === event.target.value);
                      setQuickReply('');
                      if (next) setReply((current) => current.trim() ? `${current.trim()}\n\n${next.content}` : next.content);
                    }}
                    disabled={!canReply || busy}
                    className="ms-auto max-w-[180px] rounded-xl bg-surf-slate-900 px-3 py-2 text-xs text-fg-slate disabled:opacity-85"
                    aria-label={copy('insertQuickReply')}
                  >
                    <option value="">{templatesLoading ? copy('loadingSavedReplies') : responseTemplates.length || sectionErrors.templates ? copy('insertSavedReply') : copy('noSavedReplies')}</option>
                    {responseTemplates.map((template) => <option key={template.id} value={template.id}>{template.title || template.name}</option>)}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const nextOpen = !knowledgeOpen;
                      setKnowledgeOpen(nextOpen);
                      if (nextOpen) loadKnowledgeArticles();
                    }}
                    disabled={!canReply || busy || knowledgeLoading}
                    className={`inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold ${knowledgeOpen ? 'bg-blue-500/15 text-fg-blue-strong' : 'bg-surf-slate-900 text-fg-slate-muted'} disabled:opacity-85`}
                    aria-expanded={knowledgeOpen}
                  >
                    <BookOpen size={13} /> {copy('helpCenter')}
                  </button>
                  <button
                    type="button"
                    onClick={generateAIDraft}
                    disabled={!canReply && !isPlatformAdmin || busy || aiDraftBusy || isClosed}
                    className="inline-flex items-center gap-1 rounded-xl bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-fg-emerald-strong hover:bg-emerald-500/20 disabled:opacity-85"
                  >
                    <Sparkles size={13} /> {aiDraftBusy ? copy('drafting') : copy('draftWithAi')}
                  </button>
                </div>
                {sectionErrors.templates && (
                  <div className="mb-3"><SectionLoadError compact onRetry={loadResponseTemplates} /></div>
                )}
                {aiDraft && (
                  <div className="mb-3 rounded-2xl border border-line-emerald-500/65 bg-emerald-500/5 p-3" role="status" aria-label={copy('aiDraftAwaitingApproval')}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold uppercase tracking-wider text-fg-emerald-strong">{copy('aiDraftReview')}</div>
                        <div className="mt-1 text-[11px] text-fg-slate-muted">{copy('aiDraftPrivate')}</div>
                      </div>
                      <span className="rounded-full border border-line-emerald-500/65 px-2 py-1 text-[11px] text-fg-emerald-strong">{copy('pendingApproval')}</span>
                    </div>
                    <p className="mt-3 whitespace-pre-wrap rounded-xl border border-line-slate-800 bg-surf-slate-950/70 p-3 text-sm leading-6 text-fg-slate-strong">{aiDraft.draft_content}</p>
                    <div className="mt-3 flex flex-wrap justify-end gap-2">
                      <button type="button" onClick={discardAIDraft} disabled={aiDraftBusy} className="rounded-xl border border-line-slate-700 px-3 py-2 text-xs font-semibold text-fg-slate hover:border-line-red-400/85 disabled:opacity-85">{copy('discard')}</button>
                      <button type="button" onClick={() => setReply(aiDraft.draft_content || '')} disabled={aiDraftBusy} className="rounded-xl border border-line-emerald-500/65 px-3 py-2 text-xs font-semibold text-fg-emerald-strong hover:bg-emerald-500/10 disabled:opacity-85">{copy('editInComposer')}</button>
                      <button type="button" onClick={applyAIDraft} disabled={aiDraftBusy || !canReply && !isPlatformAdmin} className="rounded-xl bg-solid-emerald px-3 py-2 text-xs font-semibold text-on-solid hover:bg-solid-emerald-hover disabled:opacity-85">{aiDraftBusy ? copy('applying') : copy('approveAndSend')}</button>
                    </div>
                  </div>
                )}
                {knowledgeOpen && (
                  <div className="mb-3 rounded-2xl border border-line-blue-500/60 bg-blue-500/5 p-3">
                    <form
                      className="flex flex-col gap-2 sm:flex-row"
                      onSubmit={(event) => { event.preventDefault(); loadKnowledgeArticles(); }}
                    >
                      <SuggestDropdown
                        id="support-kb-search"
                        className="sd-theme-dark min-w-0 flex-1"
                        items={knowledgeSuggestItems}
                        value={knowledgeSearch}
                        onQueryChange={setKnowledgeSearch}
                        onSelect={(item) => setKnowledgeSearch(item.title || '')}
                        recentsKey={`oxsteed_support_kb_search_recents:${user.id}:${businessId??"platform"}`}
                        placeholder={copy('searchHelpArticles')}
                        ariaLabel={copy('searchHelpArticles')}
                      />
                      <button type="submit" disabled={knowledgeLoading} className="rounded-xl border border-line-blue-500/65 px-3 py-2 text-xs font-semibold text-fg-blue-strong disabled:opacity-85">
                        {knowledgeLoading ? copy('searching') : copy('search')}
                      </button>
                    </form>
                    <div className="mt-2 max-h-48 space-y-2 overflow-y-auto">
                      {sectionErrors.knowledge && <SectionLoadError compact onRetry={loadKnowledgeArticles} />}
                      {!knowledgeLoading && knowledgeArticles.length === 0 && !sectionErrors.knowledge && <p className="px-1 py-2 text-xs text-fg-slate-muted">{copy('noHelpArticles')}</p>}
                      {knowledgeArticles.map((article) => (
                        <div key={article.id} className="rounded-xl border border-line-slate-800 bg-surf-slate-900/80 p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs font-semibold text-fg-slate-strong">{article.title}</div>
                            <button
                              type="button"
                              onClick={() => setReply((current) => {
                                const content = String(article.content || article.excerpt || '').slice(0, 10000);
                                return current.trim() ? `${current.trim()}\n\n${content}` : content;
                              })}
                              className="rounded-lg border border-line-blue-500/65 px-2 py-1 text-[11px] font-semibold text-fg-blue-strong hover:bg-blue-500/10"
                            >
                              {copy('insertIntoReply')}
                            </button>
                          </div>
                          {article.excerpt && <p className="mt-1 line-clamp-2 text-[11px] leading-5 text-fg-slate-muted">{article.excerpt}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {internalNote && (
                  <div className="mb-3 flex items-center gap-2 rounded-xl border border-line-amber-500/65 bg-amber-500/10 px-3 py-2 text-xs text-fg-amber-strong" role="status">
                    <Lock size={13} /> {copy('internalNoteMode')}
                  </div>
                )}
                {!internalNote && isExternalChannel && (
                  <div className="mb-3 rounded-xl border border-line-blue-500/60 bg-blue-500/10 px-3 py-2 text-xs text-fg-blue-strong" role="status">
                    {copy('externalReplyDelivery', { channel: selected.channel === 'sms' ? 'SMS' : selected.channel === 'email' ? 'email' : selected.channel })}
                  </div>
                )}
                {!internalNote && isExternalChannel && channelCapabilitiesLoading && (
                  <div className="mb-3 rounded-xl border border-line-slate-700 bg-surf-slate-900/70 px-3 py-2 text-xs text-fg-slate-muted" role="status">
                    {copy('checkingDelivery', { channel: selected.channel })}
                  </div>
                )}
                {!internalNote && isExternalChannel && sectionErrors.channelCapabilities && (
                  <div className="mb-3"><SectionLoadError compact onRetry={loadChannelCapabilities} /></div>
                )}
                {!internalNote && isExternalChannel && channelNotReady && (
                  <div className="mb-3 rounded-xl border border-line-amber-500/65 bg-amber-500/10 px-3 py-2 text-xs text-fg-amber-strong" role="alert">
                    {channelCapability.supported
                      ? copy('channelNotConfigured', { provider: channelCapability.provider || selected.channel })
                      : copy('channelUnavailable', { channel: selected.channel })}
                  </div>
                )}
                {sendError && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-red-500/65 bg-red-500/10 px-3 py-2 text-xs text-fg-red-strong" role="alert">
                    <span>{sendError} Your draft is still here.</span>
                    <button
                      type="button"
                      onClick={() => sendMessage({ preventDefault: () => {} })}
                      disabled={busy || !canReply || (!reply.trim() && !attachment)}
                      className="inline-flex items-center gap-1 rounded-lg border border-line-red-400/75 px-2.5 py-1.5 font-semibold text-fg-red-strong hover:bg-red-500/15 disabled:opacity-85"
                    >
                      <RefreshCw size={12} /> {copy('retry')}
                    </button>
                  </div>
                )}
                {attachment && <div className="mb-2 flex items-center gap-2 text-xs text-fg-orange-strong">{attachment.name}<button type="button" onClick={() => setAttachment(null)} className="text-fg-slate-muted hover:text-fg-white">{copy('remove')}</button></div>}
                <div data-mobile-composer="dock" className="ox-support-composer-entry flex gap-3">
                  <label className={`ox-support-attach rounded-2xl border border-line-slate-700 p-3 text-fg-slate ${isExternalChannel && !internalNote ? 'cursor-not-allowed opacity-40' : 'cursor-pointer hover:border-line-orange-500'}`} title={isExternalChannel && !internalNote ? copy('externalAttachmentsUnsupported') : copy('attachImage')}>
                    <Paperclip size={18} />
                    <input type="file" accept="image/jpeg,image/png,image/gif,image/webp" aria-label={copy('attachImage')} disabled={!canReply||busy||(isExternalChannel && !internalNote)} className="sr-only" onChange={(event) => setAttachment(event.target.files?.[0] || null)} />
                  </label>
                  <textarea
                    ref={replyInputRef}
                    aria-label={internalNote?copy('internalNote'):copy('customerReply')}
                    value={reply}
                    onChange={handleAgentReplyChange}
                    onBlur={() => {
                      window.clearTimeout(typingTimerRef.current);
                      if (selectedId) agentSocketRef.current?.emit('agent:typing', { ticketId: selectedId, isTyping: false });
                    }}
                    disabled={!canReply || busy}
                    rows={3}
                    placeholder={internalNote ? copy('privateContextPlaceholder') : copy('replyPlaceholder')}
                    className="min-w-0 flex-1 resize-none rounded-2xl border border-line-slate-700 bg-surf-slate-900 px-4 py-3 text-sm outline-none focus:border-line-orange-500 disabled:opacity-85"
                    onKeyDown={(event) => {
                      if (isImeComposing(event)) return;
                      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) sendMessage(event);
                    }}
                  />
                  <button type="submit" aria-label={t('common.send')} disabled={!canReply || busy || channelNotReady || (!internalNote && isExternalChannel && sectionErrors.channelCapabilities) || (!reply.trim() && !attachment)} className="self-end rounded-2xl bg-solid-orange p-4 text-on-solid hover:bg-solid-orange-hover disabled:opacity-85"><Send size={18} aria-hidden="true" /></button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
