import { isImeComposing } from '../../utils/keyboardInput.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bookmark, BookmarkPlus, Search, SlidersHorizontal, X } from 'lucide-react';
import api from '../../api/axios';
import {
  buildGlobalSearchParams,
  hasActiveSearch,
  savedSearchToState,
  splitHighlight,
} from './msgSearchUtils';
import { stripQuoteMarkers } from '../helperProfile/chat/messengerQuotes.js';
import './MsgSearch.css';
import SectionLoadError from '../SectionLoadError';

// Conversation list search (items 62, 63, 65, 66, 67, 68, 69). Lives at the
// top of the conversation list pane (D-1518): the toolbar quick search is
// left untouched.
//
//   62  list search matches message content, not only names/subjects/jobs
//   63  filters: date range, sender, has attachment
//   65  saved searches, server-side (D-1517)
//   66  global All-messages search across conversations
//   67  filter for conversations with unread quotes / unpaid payment requests
//   68  Has files filter for threads with attachments
//   69  result counts and an empty-state suggestion
//
// Props:
//   onSearchStateChange({ active, conversationIds, total }) — the list
//     narrows its rows to conversationIds while a search is active.
//   onJumpToMessage(conversationId, messageId) — item 64: open the thread
//     scrolled to the matched bubble via the #msg-<id> deep link.
export default function ConversationListSearch({ onSearchStateChange, onJumpToMessage, query = null, onQueryChange = null }) {
  const { t } = useTranslation();
  const [localQ, setLocalQ] = useState('');
  const q = query === null ? localQ : query;
  const setQ = onQueryChange || setLocalQ;
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sender, setSender] = useState('all');
  const [hasAttachment, setHasAttachment] = useState(false);
  const [hasFiles, setHasFiles] = useState(false);
  const [needsAttention, setNeedsAttention] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [messageResults, setMessageResults] = useState([]);
  const [messageTotal, setMessageTotal] = useState(0);
  const [conversationTotal, setConversationTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [savedSearches, setSavedSearches] = useState([]);
  const [savedSearchesError, setSavedSearchesError] = useState(false);
  const [savedRetry, setSavedRetry] = useState(0);
  const [searchRetry, setSearchRetry] = useState(0);
  const [showSaveForm, setShowSaveForm] = useState(false);
  const [saveName, setSaveName] = useState('');
  const [saveError, setSaveError] = useState('');
  const requestIdRef = useRef(0);
  const lastNotifiedRef = useRef('');

  const state = { q, dateFrom, dateTo, sender, hasAttachment, hasFiles, needsAttention };
  const active = hasActiveSearch(state);

  const notify = useCallback((next) => {
    const key = JSON.stringify(next);
    if (lastNotifiedRef.current === key) return;
    lastNotifiedRef.current = key;
    onSearchStateChange?.(next);
  }, [onSearchStateChange]);

  useEffect(() => {
    let cancelled = false;
    api.get('/messages/saved-searches')
      .then(({ data }) => { if (!cancelled) { setSavedSearches(data?.savedSearches || []); setSavedSearchesError(false); } })
      .catch(() => { if (!cancelled) setSavedSearchesError(true); });
    return () => { cancelled = true; };
  }, [savedRetry]);

  useEffect(() => {
    if (!active) {
      setMessageResults([]);
      setMessageTotal(0);
      setConversationTotal(0);
      setFailed(false);
      setLoading(false);
      notify({ active: false, conversationIds: [], total: 0 });
      return undefined;
    }
    setLoading(true);
    setFailed(false);
    const timer = setTimeout(async () => {
      const requestId = ++requestIdRef.current;
      const params = buildGlobalSearchParams({ ...state, limit: 25 });
      const messageParams = buildGlobalSearchParams({ ...state, limit: 10 });
      try {
        const [convRes, msgRes] = await Promise.all([
          api.post('/messages/search/conversations', params),
          api.post('/messages/search', messageParams),
        ]);
        if (requestIdRef.current !== requestId) return;
        const conversations = convRes.data?.conversations || [];
        const messages = msgRes.data?.results || [];
        setMessageResults(messages);
        setMessageTotal(Number(msgRes.data?.total) || 0);
        setConversationTotal(Number(convRes.data?.total) || 0);
        setFailed(false);
        notify({
          active: true,
          conversationIds: conversations.map((conv) => String(conv.id)),
          total: Number(convRes.data?.total) || 0,
        });
      } catch {
        if (requestIdRef.current !== requestId) return;
        // D-3142: stale results and the last notified filter stay;
        // a failed search never filters the inbox to false-empty.
        setFailed(true);
      } finally {
        if (requestIdRef.current === requestId) setLoading(false);
      }
    }, 300);
    return () => { clearTimeout(timer); requestIdRef.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, dateFrom, dateTo, sender, hasAttachment, hasFiles, needsAttention, searchRetry]);

  const applyState = (next) => {
    setQ(next.q || '');
    setDateFrom(next.dateFrom || '');
    setDateTo(next.dateTo || '');
    setSender(next.sender || 'all');
    setHasAttachment(Boolean(next.hasAttachment));
    setHasFiles(Boolean(next.hasFiles));
    setNeedsAttention(Boolean(next.needsAttention));
  };

  const clearSearch = () => {
    applyState({});
    setShowSaveForm(false);
    setSaveName('');
  };

  const saveSearch = async () => {
    const name = saveName.trim();
    if (!name) {
      setSaveError(t('msgSearch.saveNameRequired'));
      return;
    }
    try {
      const { data } = await api.post('/messages/saved-searches', {
        name,
        query: q.trim(),
        filters: { dateFrom, dateTo, sender, hasAttachment, hasFiles, needsAttention },
      });
      if (data?.savedSearch) {
        setSavedSearches((previous) => {
          const rest = previous.filter((item) => item.id !== data.savedSearch.id && item.name !== name);
          return [data.savedSearch, ...rest];
        });
      }
      setShowSaveForm(false);
      setSaveName('');
      setSaveError('');
    } catch (err) {
      setSaveError(t('msgSearch.saveFailed'));
    }
  };

  const deleteSavedSearch = async (saved) => {
    try {
      await api.delete(`/messages/saved-searches/${saved.id}`);
      setSavedSearches((previous) => previous.filter((item) => item.id !== saved.id));
    } catch {
      setSaveError(t('msgSearch.saveFailed'));
    }
  };

  const snippet = (content) => {
    // D-1633: a search hit on a quote-status message shows its label, never
    // the raw [quote_status:...] marker or quote id.
    const text = stripQuoteMarkers(String(content || '')).replace(/\s+/g, ' ').trim();
    const needle = q.trim().toLowerCase();
    if (!needle) return text.slice(0, 160);
    const at = text.toLowerCase().indexOf(needle);
    if (at === -1) return text.slice(0, 160);
    const start = Math.max(0, at - 60);
    return (start > 0 ? '...' : '') + text.slice(start, start + 160);
  };

  return (
    // v2 slice 3 (D-1657): the workspace shell toggles this panel from the
    // left-pane filter icon, so it carries a stable id for aria-controls.
    <div className="msg-search msg-list-search" role="search" id="msg-advanced-filters">
      <div className="msg-search-row">
        <label className="msg-search-input-wrap">
          <Search size={16} aria-hidden />
          <input
            id="msg-list-search-input"
            type="search"
            className="msg-search-input"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder={t('msgSearch.listPlaceholder')}
            aria-label={t('msgSearch.listPlaceholder')}
          />
          {q && (
            <button
              type="button"
              className="msg-search-btn msg-search-icon-btn"
              onClick={() => setQ('')}
              aria-label={t('msgSearch.clearSearch')}
              title={t('msgSearch.clearSearch')} data-track="ui.7e3a661502.1"
            >
              <X size={14} aria-hidden />
            </button>
          )}
        </label>
        <button
          type="button"
          className={`msg-search-btn${showFilters ? ' active' : ''}`}
          onClick={() => setShowFilters((value) => !value)}
          aria-expanded={showFilters}
          aria-label={t('msgSearch.filters')}
          title={t('msgSearch.filters')} data-track="ui.7e3a661502.2"
        >
          <SlidersHorizontal size={15} aria-hidden />
          {t('msgSearch.filters')}
        </button>
      </div>

      {showFilters && (
        <div className="msg-search-filters">
          <label className="msg-search-date-label">
            {t('msgSearch.dateFrom')}
            <input
              type="date"
              className="msg-search-date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={(event) => setDateFrom(event.target.value)}
              aria-label={t('msgSearch.dateFrom')}
            />
          </label>
          <label className="msg-search-date-label">
            {t('msgSearch.dateTo')}
            <input
              type="date"
              className="msg-search-date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={(event) => setDateTo(event.target.value)}
              aria-label={t('msgSearch.dateTo')}
            />
          </label>
          <select
            className="msg-search-select"
            value={sender}
            onChange={(event) => setSender(event.target.value)}
            aria-label={t('msgSearch.sender')}
          >
            <option value="all">{t('msgSearch.senderAll')}</option>
            <option value="me">{t('msgSearch.senderMe')}</option>
            <option value="other">{t('msgSearch.senderOther')}</option>
          </select>
          <label className="msg-search-filter">
            <input
              type="checkbox"
              checked={hasAttachment}
              onChange={(event) => setHasAttachment(event.target.checked)} data-track="ui.7e3a661502.3"
            />
            {t('msgSearch.hasAttachment')}
          </label>
          <label className="msg-search-filter">
            <input
              type="checkbox"
              checked={hasFiles}
              onChange={(event) => setHasFiles(event.target.checked)} data-track="ui.7e3a661502.4"
            />
            {t('msgSearch.hasFiles')}
          </label>
          <label className="msg-search-filter">
            <input
              type="checkbox"
              checked={needsAttention}
              onChange={(event) => setNeedsAttention(event.target.checked)} data-track="ui.7e3a661502.5"
            />
            {t('msgSearch.needsAttention')}
          </label>
          {active && (
            <button type="button" className="msg-search-btn" onClick={clearSearch} data-track="ui.7e3a661502.6">
              {t('msgSearch.clearFilters')}
            </button>
          )}
        </div>
      )}

      <div className="msg-saved-searches">
        <span className="msg-saved-searches-label">
          <Bookmark size={13} aria-hidden /> {t('msgSearch.savedSearches')}
        </span>
        {savedSearches.map((saved) => (
          <span key={saved.id} className="msg-saved-search-chip">
            <button
              type="button"
              className="msg-search-btn"
              onClick={() => applyState(savedSearchToState(saved))}
              title={saved.query || saved.name} data-track="ui.7e3a661502.7"
            >
              {saved.name}
            </button>
            <button
              type="button"
              className="msg-saved-search-delete"
              onClick={() => deleteSavedSearch(saved)}
              aria-label={`${t('msgSearch.deleteSaved')} ${saved.name}`}
              title={`${t('msgSearch.deleteSaved')} ${saved.name}`} data-track="ui.7e3a661502.8"
            >
              <X size={13} aria-hidden />
            </button>
          </span>
        ))}
        {active && !showSaveForm && (
          <button type="button" className="msg-search-btn" onClick={() => setShowSaveForm(true)} data-track="ui.7e3a661502.9">
            <BookmarkPlus size={14} aria-hidden />
            {t('msgSearch.saveSearch')}
          </button>
        )}
        {showSaveForm && (
          <span className="msg-save-search-form">
            <input
              type="text"
              value={saveName}
              maxLength={120}
              onChange={(event) => setSaveName(event.target.value)}
              onKeyDown={(event) => { if (!isImeComposing(event) && event.key === 'Enter') { event.preventDefault(); saveSearch(); } }}
              placeholder={t('msgSearch.saveNamePlaceholder')}
              aria-label={t('msgSearch.saveNamePlaceholder')}
            />
            <button type="button" className="msg-search-btn" onClick={saveSearch} data-track="ui.7e3a661502.10">
              {t('msgSearch.save')}
            </button>
          </span>
        )}
      </div>
      {savedSearchesError ? <SectionLoadError compact onRetry={() => setSavedRetry((n) => n + 1)} /> : null}
      {saveError && <p className="msg-search-empty" role="alert">{saveError}</p>}

      {active && (
        <p className="msg-search-count" aria-live="polite">
          {loading
            ? t('msgSearch.searching')
            : failed
              ? t('msgSearch.searchFailed')
              : t('msgSearch.resultsCount', { messages: messageTotal, conversations: conversationTotal })}
          <span className="msg-search-kbd">Ctrl K</span>
        </p>
      )}

      {active && failed ? <SectionLoadError compact onRetry={() => setSearchRetry((n) => n + 1)} /> : null}
      {active && !loading && !failed && messageTotal === 0 && conversationTotal === 0 && (
        <div className="msg-search-empty" role="status">
          <p>{t('msgSearch.noResults')}</p>
          <p className="msg-search-empty-suggestion">{t('msgSearch.noResultsHint')}</p>
        </div>
      )}

      {messageResults.length > 0 && (
        <div className="msg-list-search-results">
          {messageResults.map((result) => (
            <button
              key={result.id}
              type="button"
              className="msg-list-search-result"
              onClick={() => onJumpToMessage?.(result.conversation_id, result.id)} data-track="ui.7e3a661502.11"
            >
              <span className="msg-list-search-result-top">
                <span className="msg-list-search-result-name">
                  {result.other_user_name || t('msgSearch.conversation')}
                  {result.job_title ? ` · ${result.job_title}` : ''}
                </span>
                <span className="msg-list-search-result-time">
                  {result.created_at ? new Date(result.created_at).toLocaleString() : ''}
                </span>
              </span>
              <span className="msg-list-search-result-snippet">
                {splitHighlight(snippet(result.content), q).map((part, partIndex) => (
                  part.match
                    ? <mark key={partIndex}>{part.text}</mark>
                    : <span key={partIndex}>{part.text}</span>
                ))}
              </span>
              <span className="msg-list-search-result-flags">
                <span>{result.sender_name || ''}</span>
                {result.has_attachment && <span className="msg-list-search-result-flag">{t('msgSearch.hasAttachment')}</span>}
                <span className="msg-list-search-result-flag">{t('msgSearch.jumpToMessage')}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
