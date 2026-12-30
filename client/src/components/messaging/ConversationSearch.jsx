import { isImeComposing } from '../../utils/keyboardInput.js';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import api from '../../api/axios';
import { splitHighlight, stepMatchIndex } from './msgSearchUtils';
import { stripQuoteMarkers } from '../helperProfile/chat/messengerQuotes.js';
import './MsgSearch.css';
import SectionLoadError from '../SectionLoadError';

// In-thread search (item 61): find text across the whole conversation
// history via the server search endpoint, jump between matches, highlight
// the active bubble (the thread adds the msg-search-active class) and the
// matched text in the snippet list below.
//
// Props:
//   conversationId — thread being searched
//   inputRef — forwarded so Ctrl/Cmd+F (useMessageShortcuts) can focus it
//   activeMatchId — message id the thread currently highlights
//   onJump(messageId) — thread scrolls to the bubble (loading older pages
//     when the match is not loaded yet)
//   onClose — hide the panel
export default function ConversationSearch({
  conversationId,
  inputRef = null,
  activeMatchId = null,
  onJump,
  onClose,
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [total, setTotal] = useState(0);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [searchRetry, setSearchRetry] = useState(0);
  const requestIdRef = useRef(0);

  useEffect(() => {
    const needle = query.trim();
    if (!needle) {
      setResults([]);
      setTotal(0);
      setActiveIndex(-1);
      setFailed(false);
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    const timer = setTimeout(async () => {
      const requestId = ++requestIdRef.current;
      try {
        const { data } = await api.post(`/messages/conversations/${conversationId}/search`, {
          q: needle, limit: 100,
        });
        if (requestIdRef.current !== requestId) return;
        // Server returns newest-first; prev/next walks chronologically.
        const ordered = [...(data?.results || [])].reverse();
        setResults(ordered);
        setTotal(Number(data?.total) || ordered.length);
        setActiveIndex(ordered.length ? ordered.length - 1 : -1);
        setFailed(false);
      } catch {
        if (requestIdRef.current !== requestId) return;
        // D-3142: stale matches stay under the named warning.
        setFailed(true);
      } finally {
        if (requestIdRef.current === requestId) setLoading(false);
      }
    }, 250);
    return () => { clearTimeout(timer); requestIdRef.current += 1; };
  }, [query, conversationId, searchRetry]);

  const jumpToIndex = (index) => {
    if (!results.length || index < 0 || index >= results.length) return;
    setActiveIndex(index);
    onJump?.(results[index].id);
  };

  const step = (direction) => {
    jumpToIndex(stepMatchIndex(activeIndex, results.length, direction));
  };

  const snippet = (content) => {
    // D-1633: a search hit on a quote-status message shows its label, never
    // the raw [quote_status:...] marker or quote id.
    const text = stripQuoteMarkers(String(content || '')).replace(/\s+/g, ' ').trim();
    const at = text.toLowerCase().indexOf(query.trim().toLowerCase());
    if (at === -1) return text.slice(0, 140);
    const start = Math.max(0, at - 50);
    return (start > 0 ? '...' : '') + text.slice(start, start + 140);
  };

  return (
    <div className="msg-search msg-thread-search" role="search">
      <div className="msg-search-row">
        <label className="msg-search-input-wrap">
          <Search size={16} aria-hidden />
          <input
            ref={inputRef}
            type="search"
            className="msg-search-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (isImeComposing(event)) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                step(event.shiftKey ? -1 : 1);
              }
              if (event.key === 'Escape') { event.stopPropagation(); onClose?.(); }
            }}
            placeholder={t('msgSearch.inThreadPlaceholder')}
            aria-label={t('msgSearch.inThreadPlaceholder')}
          />
        </label>
        {query.trim() && (
          <span className="msg-search-count" aria-live="polite">
            {loading
              ? t('msgSearch.searching')
              : total > 0
                ? t('msgSearch.matchOf', { current: activeIndex + 1, total })
                : failed ? t('msgSearch.searchFailed') : t('msgSearch.noMatches')}
          </span>
        )}
        <div className="msg-search-nav">
          <button
            type="button"
            className="msg-search-btn msg-search-icon-btn"
            onClick={() => step(-1)}
            disabled={!results.length}
            aria-label={t('msgSearch.previousMatch')}
            title={t('msgSearch.previousMatch')} data-track="ui.c1b82b7df6.1"
          >
            <ChevronUp size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="msg-search-btn msg-search-icon-btn"
            onClick={() => step(1)}
            disabled={!results.length}
            aria-label={t('msgSearch.nextMatch')}
            title={t('msgSearch.nextMatch')} data-track="ui.c1b82b7df6.2"
          >
            <ChevronDown size={16} aria-hidden />
          </button>
          <button
            type="button"
            className="msg-search-btn msg-search-icon-btn"
            onClick={onClose}
            aria-label={t('msgSearch.closeSearch')}
            title={t('msgSearch.closeSearch')} data-track="ui.c1b82b7df6.3"
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      </div>
      {failed ? <SectionLoadError compact onRetry={() => setSearchRetry((n) => n + 1)} /> : null}
      {query.trim() && !loading && total === 0 && !failed && (
        <p className="msg-search-empty">
          {t('msgSearch.noMatchesHint')}
        </p>
      )}
      {results.length > 0 && (
        <div className="msg-thread-search-results">
          {results.map((result, index) => (
            <button
              key={result.id}
              type="button"
              className={`msg-thread-search-result${result.id === activeMatchId || index === activeIndex ? ' active' : ''}`}
              onClick={() => jumpToIndex(index)} data-track="ui.c1b82b7df6.4"
            >
              <span>
                {splitHighlight(snippet(result.content), query).map((part, partIndex) => (
                  part.match
                    ? <mark key={partIndex}>{part.text}</mark>
                    : <span key={partIndex}>{part.text}</span>
                ))}
              </span>
              <span className="msg-thread-search-meta">
                {result.sender_name || ''}
                {result.created_at ? ` · ${new Date(result.created_at).toLocaleString()}` : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
