import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Loader2, Search } from 'lucide-react';
import api from '../../api/axios';
import { isGuestConversation } from '../../utils/inboxRole';
import { conversationDisplayName } from './messengerShellState';

/**
 * The New message picker. Until this component existed, the button opened
 * a two-link menu (Find a helper / Post a job) that could not start a
 * message at all (live check 2026-12-24: "the button is useless"). The
 * picker starts real conversations through doors that already exist:
 * recent counterparts reopen their thread, and helper search goes
 * through the same get-or-create endpoint the deep-link start flow uses.
 * Find a helper / Post a job stay as footer doors, demoted.
 */
export default function NewMessagePicker({ conversations = [], basePath = '/messages', onClose, anchorRef = null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const rootRef = useRef(null);
  const inputRef = useRef(null);
  const [anchorPos, setAnchorPos] = useState(null);

  // The picker renders in a portal with fixed positioning anchored to
  // the New message button. As an in-flow absolute panel it sat inside
  // .msg-inbox-head, which is itself a scroll container (overflow-y:
  // auto), so the panel opened clipped behind the list (live check
  // 2026-12-25). A portal escapes every ancestor stacking and overflow
  // context; the position is measured from the button on open.
  useLayoutEffect(() => {
    const anchor = anchorRef?.current;
    if (!anchor) return undefined;
    const update = () => {
      const rect = anchor.getBoundingClientRect();
      setAnchorPos({ top: rect.bottom + 6, right: Math.max(8, window.innerWidth - rect.right) });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [anchorRef]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [startingId, setStartingId] = useState(null);
  const searchSeq = useRef(0);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) onClose?.();
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const recents = useMemo(() => {
    const seen = new Set();
    const people = [];
    for (const conv of conversations) {
      if (!conv || isGuestConversation(conv)) continue;
      const userId = conv.other_user_id;
      if (!userId || seen.has(String(userId))) continue;
      seen.add(String(userId));
      people.push({ conversationId: conv.id, userId, name: conversationDisplayName(conv, '') });
      if (people.length >= 6) break;
    }
    return people.filter((person) => person.name);
  }, [conversations]);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      setSearching(false);
      return undefined;
    }
    const seq = ++searchSeq.current;
    setSearching(true);
    const timer = setTimeout(() => {
      api.get('/helpers', { params: { query: term, limit: 8 } })
        .then(({ data }) => {
          if (searchSeq.current !== seq) return;
          const helpers = Array.isArray(data?.helpers) ? data.helpers : [];
          setResults(helpers.filter((helper) => helper && helper.type !== 'business'));
        })
        .catch(() => {
          if (searchSeq.current === seq) setResults([]);
        })
        .finally(() => {
          if (searchSeq.current === seq) setSearching(false);
        });
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const openConversation = (conversationId) => {
    onClose?.();
    navigate(`${basePath}/${conversationId}`);
  };

  const startWithHelper = async (helper) => {
    if (!helper?.id || startingId) return;
    setStartingId(String(helper.id));
    try {
      const { data } = await api.post('/messages/conversations', { helperId: helper.id });
      if (data?.id) {
        openConversation(data.id);
        return;
      }
      toast.error(t('messages.startFailed'));
    } catch {
      toast.error(t('messages.startFailed'));
    } finally {
      setStartingId(null);
    }
  };

  const helperName = (helper) => helper.ownerName || helper.businessName || '';
  const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const searchingTerm = query.trim().length >= 2;
  // Searching must also match people already in the inbox (live check
  // 2026-12-25: typing a recent counterpart's name returned "No
  // matches" because only the helper directory was searched).
  const matchingRecents = useMemo(() => {
    if (!searchingTerm) return [];
    const term = query.trim().toLowerCase();
    return recents.filter((person) => person.name.toLowerCase().includes(term));
  }, [recents, query, searchingTerm]);

  const renderRecentRow = (person) => (
    <button
      key={person.conversationId}
      type="button"
      className="msg-picker-row"
      onClick={() => openConversation(person.conversationId)}
      data-track-private
    >
      <span className="messages-avatar" aria-hidden>{initials(person.name)}</span>
      <span className="msg-picker-row-name">{person.name}</span>
    </button>
  );

  if (!anchorPos) return null;

  return createPortal(
    <div
      className="msg-new-message-picker"
      role="dialog"
      aria-label={t('messages.newMessage')}
      ref={rootRef}
      style={{ top: anchorPos.top, right: anchorPos.right }}
    >
      <label className="msg-picker-search">
        <Search size={16} aria-hidden />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('msgShell.pickerSearch')}
          aria-label={t('msgShell.pickerSearch')}
          data-track-private
        />
        {searching && <Loader2 size={15} className="animate-spin" aria-hidden />}
      </label>

      {!searchingTerm && recents.length > 0 && (
        <div className="msg-picker-section">
          <h3>{t('msgShell.pickerRecent')}</h3>
          {recents.map(renderRecentRow)}
        </div>
      )}

      {searchingTerm && matchingRecents.length > 0 && (
        <div className="msg-picker-section">
          <h3>{t('msgShell.pickerRecent')}</h3>
          {matchingRecents.map(renderRecentRow)}
        </div>
      )}

      {searchingTerm && (
        <div className="msg-picker-section">
          <h3>{t('msgShell.pickerHelpers')}</h3>
          {!searching && results.length === 0 && matchingRecents.length === 0 && (
            <p className="msg-picker-empty">{t('msgShell.pickerNoResults')}</p>
          )}
          {results.map((helper) => (
            <button
              key={helper.id}
              type="button"
              className="msg-picker-row"
              disabled={Boolean(startingId)}
              onClick={() => startWithHelper(helper)}
              data-track-private
            >
              {helper.avatar
                ? <img className="messages-avatar" src={helper.avatar} alt="" aria-hidden />
                : <span className="messages-avatar" aria-hidden>{initials(helperName(helper))}</span>}
              <span className="msg-picker-row-name">{helperName(helper)}</span>
              {startingId === String(helper.id) && <Loader2 size={15} className="animate-spin" aria-hidden />}
            </button>
          ))}
        </div>
      )}

      <div className="msg-picker-footer">
        <Link to="/helpers" onClick={() => onClose?.()} data-track-private>{t('messages.empty.findHelper')}</Link>
        <Link to="/post-job" onClick={() => onClose?.()} data-track-private>{t('messages.postJob')}</Link>
      </div>
    </div>,
    document.body,
  );
}
