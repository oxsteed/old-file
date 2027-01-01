import { useState, useEffect, useRef, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../hooks/useAuth';
import { useSocket } from '../../hooks/useSocket';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { useAbortableFetch } from '../lib/useAbortableFetch';
import AdminErrorState from '../lib/AdminErrorState';
import { useTranslation } from 'react-i18next';
import { SuggestDropdown } from '../../components/SuggestDropdown';
import { createMessageRequestId } from '../../lib/messageRequestId';
import '../lib/suggestDropdownAdmin.css';

const adminApi = (path, opts) => api(path.startsWith('/api') ? path : `/admin${path}`, opts);

function formatTime(ts, language, t) {
  if (!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const diffDays = Math.floor((now - d) / 86400000);
  const locale = language || undefined;
  if (diffDays === 0) return d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (diffDays === 1) return t('adminMessages.yesterday');
  if (diffDays < 7)  return d.toLocaleDateString(locale, { weekday: 'short' });
  return d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

export default function AdminMessages() {
  const { t, i18n } = useTranslation();
  const { user }       = useAuth();
  const { socket }     = useSocket();
  const [conversations, setConversations] = useState([]);
  const [selected,      setSelected]      = useState(null); // { userId, user, conversation_id }
  const [thread,        setThread]        = useState([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError,   setThreadError]   = useState(false);
  const [message,       setMessage]       = useState('');
  const [sending,       setSending]       = useState(false);
  const [searchInput,   setSearchInput]   = useState('');
  const [listQuery,     setListQuery]     = useState('');
  const [listOffset,    setListOffset]    = useState(0);
  const [listPageSize,  setListPageSize]  = useState(100);
  const [conversationTotal, setConversationTotal] = useState(0);

  // Deep link target captured once on mount: Customer 360 links land here
  // with ?conversation=<id> (the conversations.id from the shared
  // /admin/messages/conversations endpoint) and the row only exists after
  // the conversation list loads.
  const [searchParams] = useSearchParams();
  const deepLinkConversationId = useRef(searchParams.get('conversation')).current;
  const [deepLinkConsumed, setDeepLinkConsumed] = useState(false);

  // Typeahead suggestions from the latest loaded conversation rows.
  const conversationSuggestItems = useMemo(() => {
    const seen = new Set();
    const items = [];
    for (const conv of conversations) {
      const id = conv.id ?? conv.user_id;
      if (id == null || seen.has(id)) continue;
      seen.add(id);
      const title = `${conv.user_first_name || ''} ${conv.user_last_name || ''}`.trim() || String(id);
      items.push({ id, userId: conv.user_id, title, meta: conv.user_email || undefined });
    }
    return items;
  }, [conversations]);
  const [newUserSearch, setNewUserSearch] = useState('');
  const [recipientContactSearchMode, setRecipientContactSearchMode] = useState(null);
  const [newUserResults,setNewUserResults]= useState([]);
  const [newUserSearchError, setNewUserSearchError] = useState(false);
  const [showNewModal,  setShowNewModal]  = useState(false);
  const bottomRef = useRef(null);
  const inputRef  = useRef(null);
  const pendingSendRef = useRef(null);

  // Debounce the conversation search so keystrokes don't fan out requests.
  useEffect(() => {
    const timer = setTimeout(() => setListQuery(searchInput), 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  // A new search always starts at the first page and discards rows from the
  // previous query before the replacement response arrives.
  useEffect(() => {
    setListOffset(0);
    setConversations([]);
    setConversationTotal(0);
  }, [listQuery]);

  // Conversation list: abortable, sequence-guarded, with a real error state.
  const {
    data: conversationsData,
    error: listError,
    loading: listLoading,
    reload: reloadConversations,
  } = useAbortableFetch(async (signal) => {
    const { data } = await adminApi(
      `/messages/conversations?q=${encodeURIComponent(listQuery)}&limit=100&offset=${listOffset}`,
      { signal },
    );
    return {
      rows: data.conversations || [],
      total: Number(data.total || 0),
      offset: Number(data.offset || 0),
      limit: Number(data.limit || 100),
      contactSearch: data.contact_search,
    };
  }, [listQuery, listOffset]);
  const exactContactSearch = conversationsData?.contactSearch?.mode === 'exact_email';
  const conversationSearchLabel = t(exactContactSearch ? 'adminMessages.exactContactSearchPlaceholder' : 'adminMessages.searchPlaceholder');
  // The recipient endpoint may cut over independently of the conversation
  // inbox. Until a meaningful response describes its mode, give the safe
  // exact-email guidance (also accepted by legacy recipient search).
  const recipientSearchLabel = t(recipientContactSearchMode === 'legacy' ? 'adminMessages.newUserPlaceholder' : 'adminMessages.exactContactSearchPlaceholder');

  useEffect(() => {
    if (!conversationsData) return;
    const rows = conversationsData.rows || [];
    setConversationTotal(conversationsData.total);
    setListPageSize(conversationsData.limit || 100);
    setConversations((previous) => {
      if (conversationsData.offset === 0) return rows;
      const merged = new Map(previous.map((conversation) => [conversation.id ?? conversation.user_id, conversation]));
      rows.forEach((conversation) => merged.set(conversation.id ?? conversation.user_id, conversation));
      return Array.from(merged.values());
    });
  }, [conversationsData]);

  useEffect(() => {
    if (!socket) return;
    const handler = () => {
      // Realtime updates must refresh the first page so newly active threads
      // are visible and a later page is not appended a second time.
      if (listOffset === 0) reloadConversations();
      else setListOffset(0);
    };
    socket.on('admin:message', handler);
    socket.on('message:new',   handler);
    return () => {
      socket.off('admin:message', handler);
      socket.off('message:new',   handler);
    };
  }, [socket, reloadConversations, listOffset]);

  // Thread loading: abort in-flight fetches and ignore stale responses so a
  // slower earlier request can never clobber a newer thread.
  const threadRequestRef = useRef({ controller: null, seq: 0 });

  const loadThread = async (userId, conversationId = null) => {
    const prev = threadRequestRef.current;
    prev.controller?.abort();
    const controller = new AbortController();
    const seq = prev.seq + 1;
    threadRequestRef.current = { controller, seq };
    setThreadLoading(true);
    setThreadError(false);
    try {
      const query = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : '';
      const { data } = await adminApi(`/messages/conversations/${userId}${query}`, { signal: controller.signal });
      if (threadRequestRef.current.seq !== seq) return; // stale
      setThread(data.messages || []);
    } catch {
      if (controller.signal.aborted || threadRequestRef.current.seq !== seq) return;
      setThread([]);
      setThreadError(true);
    } finally {
      if (threadRequestRef.current.seq === seq) setThreadLoading(false);
      setTimeout(() => { bottomRef.current?.scrollIntoView({ behavior: 'instant' }); }, 50);
      inputRef.current?.focus();
    }
  };

  const openThread = (conv) => {
    setSelected({ userId: conv.user_id, user: conv, conversation_id: conv.id });
    loadThread(conv.user_id, conv.id);
    // Mark as read in the list
    setConversations(prev => prev.map(c =>
      c.id === conv.id ? { ...c, unread_count: 0 } : c
    ));
  };

  // Deep link (?conversation=<id>, e.g. from Customer 360): once the
  // conversation list has loaded, open the matching thread. If the id is
  // not in the loaded page the page simply stays on the list.
  useEffect(() => {
    if (deepLinkConsumed || !deepLinkConversationId || !conversationsData?.rows) return;
    const conv = conversationsData.rows.find((c) => String(c.id) === String(deepLinkConversationId));
    if (conv) openThread(conv);
    setDeepLinkConsumed(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkConsumed, deepLinkConversationId, conversationsData]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [thread]);

  const handleSend = async (e) => {
    e?.preventDefault();
    if (!selected || !message.trim() || sending) return;
    const content = message.trim();
    const conversationKey = selected.conversation_id || `user:${selected.userId}`;
    const pending = pendingSendRef.current;
    const clientMessageId = pending
      && pending.conversationKey === conversationKey
      && pending.content === content
      ? pending.clientMessageId
      : createMessageRequestId();
    pendingSendRef.current = { clientMessageId, conversationKey, content };
    const optimisticId = `opt-${clientMessageId}`;
    setMessage('');
    setSending(true);
    const optimistic = {
      id:              optimisticId,
      client_message_id: clientMessageId,
      sender_id:       user.id,
      content,
      message_type:    'system',
      created_at:      new Date().toISOString(),
      sender_first_name: user.first_name,
      sender_last_name:  user.last_name,
      sender_role:       user.role,
    };
    setThread(prev => prev.some(m => m.id === optimisticId)
      ? prev.map(m => m.id === optimisticId ? { ...m, send_error: false } : m)
      : [...prev, optimistic]);
    try {
      const { data } = await adminApi(`/messages/conversations/${selected.userId}/send`, {
        method: 'POST',
        headers: { 'Idempotency-Key': clientMessageId },
        data:   { content, clientMessageId },
      });
      pendingSendRef.current = null;
      setThread(prev => prev.map(m =>
        m.id === optimisticId ? { ...optimistic, id: data.message_id, created_at: data.created_at } : m
      ));
      if (listOffset === 0) reloadConversations();
      else setListOffset(0);
    } catch (err) {
      // Keep the failed bubble and editable draft. Retrying unchanged content
      // reuses the same client ID, so a response timeout cannot duplicate a
      // message that the server already committed.
      setMessage(current => current || content);
      setThread(prev => prev.map(m =>
        m.id === optimisticId ? { ...m, send_error: true } : m
      ));
      // ADMIN-B1 (D-2114): the recipient admin cannot open the inbox;
      // show the localized reason instead of the server's English text.
      toast.error(err?.response?.data?.code === 'admin_recipient_ineligible'
        ? t('adminMessages.recipientIneligible')
        : err?.response?.data?.error || t('adminMessages.sendFailed'));
    } finally {
      setSending(false);
    }
  };

  // New-conversation user search: debounced and abortable so keystrokes
  // don't race each other.
  const userSearchRequestRef = useRef({ controller: null, seq: 0 });

  useEffect(() => () => {
    threadRequestRef.current.controller?.abort();
    userSearchRequestRef.current.controller?.abort();
  }, []);

  const searchNewUser = (q) => {
    setNewUserSearch(q);
    setNewUserSearchError(false);
    if (q.length < 2) {
      userSearchRequestRef.current.controller?.abort();
      setNewUserResults([]);
      return;
    }
    const prev = userSearchRequestRef.current;
    prev.controller?.abort();
    const controller = new AbortController();
    const seq = prev.seq + 1;
    userSearchRequestRef.current = { controller, seq };
    const query = q;
    setTimeout(async () => {
      if (userSearchRequestRef.current.seq !== seq) return;
      try {
        // ADMIN-A2 (D-1972): dedicated recipient search under the
        // message_users grant; it honors q and includes admins.
        const { data } = await adminApi(`/messages/recipients?q=${encodeURIComponent(query)}&limit=10`, { signal: controller.signal });
        if (userSearchRequestRef.current.seq !== seq) return;
        if (query.trim().length >= 2) setRecipientContactSearchMode(data.contact_search?.mode === 'exact_email' ? 'exact_email' : 'legacy');
        setNewUserResults(data.users || []);
      } catch {
        // A failed search is not an empty result: say so instead of
        // showing "no users" for a permission or network failure.
        if (!controller.signal.aborted && userSearchRequestRef.current.seq === seq) {
          setNewUserResults([]);
          setNewUserSearchError(true);
        }
      }
    }, 300);
  };

  const startConversation = (targetUser) => {
    setShowNewModal(false);
    setNewUserSearch('');
    setNewUserResults([]);
    setNewUserSearchError(false);
    // Open thread for this user (may have no messages yet)
    const fakeConv = {
      id: null,
      user_id:        targetUser.id,
      user_first_name: targetUser.first_name,
      user_last_name:  targetUser.last_name,
      user_email:      targetUser.email,
      user_role:       targetUser.role,
      last_message:    null,
      last_message_at: null,
      unread_count: 0,
    };
    setSelected({ userId: targetUser.id, user: fakeConv, conversation_id: null });
    loadThread(targetUser.id);
    setTimeout(() => inputRef.current?.focus(), 100);
  };

  return (
    <div className="h-[calc(100vh-64px)] flex bg-white dark:bg-gray-900 text-gray-900 dark:text-white overflow-hidden" aria-label={t('adminMessages.title')}>
      {/* Left pane - conversation list */}
      <div className={`w-full sm:w-80 flex-shrink-0 border-r border-gray-200 dark:border-gray-800 flex flex-col ${selected ? 'hidden sm:flex' : 'flex'}`}>
        <div className="p-4 border-b border-gray-200 dark:border-gray-800 flex items-center gap-2">
          <h1 className="text-base font-semibold flex-1">{t('adminMessages.title')}</h1>
          <button
            onClick={() => setShowNewModal(true)}
            className="px-3 py-1.5 rounded-lg bg-solid-orange hover:bg-solid-orange-hover text-on-solid text-xs font-medium transition"
          >
            + {t('adminMessages.new')}
          </button>
        </div>
        <div className="px-3 py-2 border-b border-gray-200 dark:border-gray-800">
          <SuggestDropdown
            id="admin-messages-search"
            items={conversationSuggestItems}
            value={searchInput}
            onQueryChange={setSearchInput}
            onSelect={(item) => setSearchInput(exactContactSearch && item.userId ? String(item.userId) : item.title || '')}
            recentsKey="oxsteed_admin_messages_search_recents"
            placeholder={conversationSearchLabel}
            ariaLabel={conversationSearchLabel}
            className="sd-admin-dark"
          />
          {conversationTotal > 0 && (
            <p className="mt-1 px-1 text-[11px] text-fg-gray-muted" aria-live="polite">
              {t('adminMessages.showingCount', { count: conversations.length, total: conversationTotal })}
            </p>
          )}
        </div>
        <div className="flex-1 overflow-y-auto">
          {listLoading && (
            <p className="text-sm text-fg-gray-muted text-center py-6" role="status">{t('adminMessages.loading')}</p>
          )}
          {!listLoading && listError && (
            <div className="p-3">
              <AdminErrorState onRetry={reloadConversations} />
            </div>
          )}
          {!listLoading && !listError && conversations.length === 0 && (
            <p className="text-sm text-fg-gray-muted text-center py-6">{t('adminMessages.empty')}</p>
          )}
          {conversations.map(conv => (
            <button
              key={conv.id ?? conv.user_id}
              onClick={() => openThread(conv)}
              aria-label={t('adminMessages.openConversation', { name: `${conv.user_first_name || ''} ${conv.user_last_name || ''}`.trim() })}
              className={`w-full text-left px-4 py-3 border-b border-line-gray-800/72 hover:bg-gray-100 dark:hover:bg-gray-800 transition flex gap-3 items-start ${
                selected?.userId === conv.user_id ? 'bg-gray-100 dark:bg-gray-800' : ''
              }`}
            >
              <div className="w-9 h-9 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-sm font-bold text-gray-700 dark:text-gray-300 flex-shrink-0">
                {(conv.user_first_name || '?').charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-sm font-medium text-gray-900 dark:text-white truncate">
                    {conv.user_first_name} {conv.user_last_name}
                  </span>
                  {conv.last_message_at && (
                    <span className="text-[11px] text-fg-gray-muted flex-shrink-0">{formatTime(conv.last_message_at, i18n.resolvedLanguage || i18n.language, t)}</span>
                  )}
                </div>
                <p className="text-xs text-fg-gray-muted truncate">{conv.user_email}</p>
                {conv.last_message && (
                  <p className="text-xs text-fg-gray dark:text-gray-400 truncate mt-0.5">{conv.last_message}</p>
                )}
              </div>
              {conv.unread_count > 0 && (
                <span className="flex-shrink-0 w-4 h-4 rounded-full bg-solid-orange text-on-solid text-[10px] font-bold flex items-center justify-center">
                  {conv.unread_count}
                </span>
              )}
            </button>
          ))}
          {!listLoading && !listError && conversations.length < conversationTotal && (
            <button
              type="button"
              onClick={() => setListOffset((offset) => offset + listPageSize)}
              className="w-full px-4 py-3 text-sm text-orange-600 dark:text-orange-400 hover:bg-gray-100 dark:hover:bg-gray-800 transition"
            >
              {t('adminMessages.loadMore')}
            </button>
          )}
        </div>
      </div>

      {/* Right pane - thread */}
      <div className={`flex-1 flex flex-col ${selected ? 'flex' : 'hidden sm:flex'}`}>
        {!selected ? (
          <div className="flex-1 flex items-center justify-center text-fg-gray text-sm">
            {t('adminMessages.selectPrompt')}
          </div>
        ) : (
          <>
            {/* Thread header */}
            <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-800 flex items-center gap-3">
              <button
                onClick={() => setSelected(null)}
                className="sm:hidden p-1 rounded text-fg-gray dark:text-gray-400 hover:text-gray-900 dark:hover:text-white"
                aria-label={t('adminMessages.back')}
              >
                ←
              </button>
              <div className="w-8 h-8 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-xs font-bold text-gray-700 dark:text-gray-300">
                {(selected.user.user_first_name || '?').charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                  {selected.user.user_first_name} {selected.user.user_last_name}
                </p>
                <p className="text-xs text-fg-gray-muted truncate">{selected.user.user_email}</p>
              </div>
              <span className="text-[11px] text-fg-gray bg-gray-100 dark:bg-gray-800 px-2 py-0.5 rounded uppercase">
                {selected.user.user_role}
              </span>
            </div>

            {/* Notice */}
            <div className="px-4 py-2 bg-yellow-500/11 border-b border-yellow-800/30 text-xs text-fg-yellow/80">
              ⚠️ {t('adminMessages.auditNotice')}
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
              {threadLoading && <p className="text-center text-sm text-fg-gray-muted" role="status">{t('adminMessages.loading')}</p>}
              {!threadLoading && threadError && (
                <div className="max-w-md mx-auto">
                  <AdminErrorState onRetry={() => selected && loadThread(selected.userId, selected.conversation_id)} />
                </div>
              )}
              {!threadLoading && !threadError && thread.length === 0 && (
                <p className="text-center text-sm text-fg-gray">{t('adminMessages.noMessages')}</p>
              )}
              {thread.map(msg => {
                const isAdmin = ['admin', 'super_admin'].includes(msg.sender_role);
                // ADMIN-A1 (D-1971): align by who sent it, not by role;
                // in an admin-to-admin thread both sides are admins.
                const isMine = String(msg.sender_id) === String(user.id);
                return (
                  <div key={msg.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[75%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed ${
                      isMine
                        ? 'bg-solid-orange text-on-solid rounded-br-sm'
                        : 'bg-gray-200/80 dark:bg-gray-700/80 text-fg-gray-strong rounded-bl-sm'
                    }`}>
                      {!isMine && (
                        <p className="text-[10px] font-medium text-fg-gray dark:text-gray-400 mb-1">
                          {msg.sender_first_name} {msg.sender_last_name}
                        </p>
                      )}
                      <p className="whitespace-pre-wrap">{msg.content}</p>
                      {msg.send_error && (
                        <p className="mt-1 text-[10px] text-fg-red-strong" role="status">
                          {t('adminMessages.sendFailed')}
                        </p>
                      )}
                      <p className={`text-[10px] mt-1 ${isMine ? 'text-fg-orange-strong/70' : 'text-fg-gray-muted'}`}>
                        {formatTime(msg.created_at, i18n.resolvedLanguage || i18n.language, t)}
                        {isAdmin && (
                          <span className="ml-1.5">
                            - {msg.sender_first_name} ({msg.sender_role === 'super_admin' ? t('adminMessages.superAdmin') : t('adminMessages.admin')})
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>

            {/* Compose */}
            <form data-mobile-composer="dock" onSubmit={handleSend} className="flex gap-2 px-4 py-3 border-t border-gray-200 dark:border-gray-800">
              <textarea
                ref={inputRef}
                value={message}
                onChange={e => setMessage(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend(); } }}
                placeholder={t('adminMessages.messagePlaceholder')}
                aria-label={t('adminMessages.messagePlaceholder')}
                maxLength={4000}
                disabled={sending}
                rows={2}
                className="flex-1 rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white placeholder:text-fg-gray-muted text-sm px-3 py-2 resize-none focus:outline-none focus:ring-1 focus:ring-line-orange-500 disabled:opacity-85"
              />
              <button
                type="submit"
                disabled={!message.trim() || sending}
                className="flex-shrink-0 px-4 rounded-xl bg-solid-orange hover:bg-solid-orange-hover disabled:bg-gray-200 dark:disabled:bg-gray-700 disabled:text-fg-gray-muted text-on-solid text-sm font-semibold transition self-end pb-2 pt-2"
              >
                {t('adminMessages.send')}
              </button>
            </form>
          </>
        )}
      </div>

      {/* New conversation modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-2xl p-6 w-full max-w-md shadow-2xl" role="dialog" aria-modal="true" aria-labelledby="admin-new-conversation-title">
            <h2 id="admin-new-conversation-title" className="text-base font-semibold mb-4">{t('adminMessages.newConversation')}</h2>
            <input
              type="text"
              autoFocus
              value={newUserSearch}
              onChange={e => searchNewUser(e.target.value)}
              placeholder={recipientSearchLabel}
              aria-label={recipientSearchLabel}
              className="w-full rounded-xl bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 px-3 py-2 text-sm text-gray-900 dark:text-white placeholder:text-fg-gray-muted focus:outline-none focus:border-line-orange-500 mb-3"
            />
            <div className="space-y-1 max-h-48 overflow-y-auto">
              {newUserResults.map(u => (
                <button
                  key={u.id}
                  onClick={() => startConversation(u)}
                  aria-label={t('adminMessages.startConversation', { name: `${u.first_name || ''} ${u.last_name || ''}`.trim() })}
                  className="w-full text-left px-3 py-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 transition flex items-center gap-2.5"
                >
                  <div className="w-7 h-7 rounded-full bg-gray-200 dark:bg-gray-700 flex items-center justify-center text-xs font-bold text-gray-700 dark:text-gray-300 flex-shrink-0">
                    {(u.first_name || '?').charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <p className="text-sm text-gray-900 dark:text-white">{u.first_name} {u.last_name}</p>
                    <p className="text-xs text-fg-gray-muted">{u.email} · {u.role}</p>
                  </div>
                </button>
              ))}
              {newUserSearchError ? (
                <p className="text-xs text-fg-red-muted text-center py-2" role="alert">{t('adminMessages.searchFailed')}</p>
              ) : newUserSearch.length >= 2 && newUserResults.length === 0 && (
                <p className="text-xs text-fg-gray-muted text-center py-2">{t('adminMessages.noUsers')}</p>
              )}
            </div>
            <button
              onClick={() => { setShowNewModal(false); setNewUserSearch(''); setNewUserResults([]); setNewUserSearchError(false); }}
              className="mt-4 w-full py-2 rounded-xl bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-sm text-gray-700 dark:text-gray-300 transition"
            >
              {t('adminMessages.cancel')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
