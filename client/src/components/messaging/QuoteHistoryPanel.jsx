import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, FileText, Loader2, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import QuoteCard from '../helperProfile/chat/QuoteCard';
import { formatCents } from '../helperProfile/chat/messengerQuotes.js';
import SectionLoadError from '../SectionLoadError';

export default function QuoteHistoryPanel({
  mode = 'provider',
  open = true,
  kind = 'all',
  businessId = null,
  guestSessionId = null,
  guestAuthHeaders = null,
  helperId = null,
  payeeBusinessId = null,
  conversationId = null,
  onClose,
  onOpenQuote = null,
  onAccepted,
}) {
  const { t, i18n } = useTranslation();
  const [quotes, setQuotes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  // Slice E (item 48): per-quote price-change history, loaded on demand.
  const [priceHistory, setPriceHistory] = useState({});

  const togglePriceHistory = async (quote) => {
    const key = `${quote.kind}:${quote.id}`;
    const open = priceHistory[key]?.open;
    if (open) {
      setPriceHistory((prev) => ({ ...prev, [key]: { ...prev[key], open: false } }));
      return;
    }
    if (priceHistory[key]?.history) {
      setPriceHistory((prev) => ({ ...prev, [key]: { ...prev[key], open: true } }));
      return;
    }
    await loadPriceHistory(quote);
  };

  const loadPriceHistory = async (quote) => {
    const key = `${quote.kind}:${quote.id}`;
    setPriceHistory((prev) => ({ ...prev, [key]: { open: true, loading: true, history: null, error: null } }));
    try {
      const { data } = await api.get(`/chat/quotes/${quote.kind}/${quote.id}/price-history`);
      setPriceHistory((prev) => ({
        ...prev,
        [key]: { open: true, loading: false, history: Array.isArray(data?.history) ? data.history : [], error: null },
      }));
    } catch {
      setPriceHistory((prev) => ({
        ...prev,
        [key]: { open: true, loading: false, history: null, error: t('msgMoney.priceHistory.failed') },
      }));
    }
  };
  const guestToken = guestAuthHeaders?.['X-Guest-Profile-Token'];
  const guestSessionHeader = guestAuthHeaders?.['X-Guest-Session-Id'];
  const stableGuestAuthHeaders = useMemo(
    () => guestToken && guestSessionHeader
      ? {
          'X-Guest-Profile-Token': guestToken,
          'X-Guest-Session-Id': guestSessionHeader,
        }
      : null,
    [guestToken, guestSessionHeader],
  );

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setLoading(true);
    setError('');
    const request = mode === 'guest'
      ? api.get('/chat/quotes/guest-history', {
          params: guestSessionId ? { guestSessionId } : undefined,
          headers: stableGuestAuthHeaders || undefined,
        })
      : api.get('/chat/quotes/history', {
          params: { kind, ...(businessId ? { businessId } : {}) },
        });
    request.then(({ data }) => {
      if (!cancelled) setQuotes(Array.isArray(data?.quotes) ? data.quotes : []);
    }).catch((err) => {
      if (!cancelled) setError(t('messages.quoteHistory.failed'));
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [open, mode, kind, businessId, guestSessionId, stableGuestAuthHeaders, t, retry]);

  if (!open) return null;

  const guestMode = mode === 'guest';
  return (
    <section
      className={guestMode ? 'quote-history-overlay' : 'messages-quote-history'}
      role={guestMode ? 'dialog' : 'region'}
      aria-modal={guestMode ? 'true' : undefined}
      aria-label={t(guestMode ? 'messages.quoteHistory.guestTitle' : 'messages.quoteHistory.title')}
    >
      <header className="quote-history-head">
        <div>
          <p className="quote-history-kicker"><FileText size={15} aria-hidden /> {t('messages.quoteHistory.eyebrow')}</p>
          <h2>{t(guestMode ? 'messages.quoteHistory.guestTitle' : 'messages.quoteHistory.title')}</h2>
        </div>
        {guestMode && (
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="quote-history-close" data-track="ui.3e466b1651.1">
            <X size={18} aria-hidden />
          </button>
        )}
      </header>

      <div className="quote-history-body">
        {error ? <SectionLoadError compact onRetry={() => setRetry((n) => n + 1)} /> : null}
        {loading && !quotes.length ? (
          <p className="quote-history-state" role="status"><Loader2 size={16} className="animate-spin" aria-hidden /> {t('messages.quoteHistory.loading')}</p>
        ) : quotes.length === 0 && !error ? (
          <p className="quote-history-state">{t('messages.quoteHistory.empty')}</p>
        ) : quotes.map((quote) => (
          <article className="quote-history-item" key={`${quote.kind}:${quote.id}`}>
            {(quote.recipient_name || quote.provider_name || quote.job_title || quote.business_name) && (
              <p className="quote-history-context">
                {guestMode
                  ? quote.provider_name
                  : quote.recipient_name || t('messages.quoteHistory.customer')}
                {quote.job_title ? ` · ${quote.job_title}` : ''}
                {quote.business_name ? ` · ${quote.business_name}` : ''}
              </p>
            )}
            <QuoteCard
              initialQuote={quote}
              isProvider={!guestMode}
              isAuthenticated={false}
              guestVerified={guestMode}
              guestAuthHeaders={stableGuestAuthHeaders}
              readOnly={!guestMode}
              compact
              conversationId={quote.conversation_id || conversationId}
              payeeBusinessId={quote.kind === 'business' ? (quote.business_id || payeeBusinessId) : payeeBusinessId}
              payeeHelperId={helperId}
              onAccepted={onAccepted}
            />
            {!guestMode && (
              <div className="msg-money-price-history">
                <button
                  type="button"
                  className="msg-money-link"
                  onClick={() => togglePriceHistory(quote)}
                  aria-expanded={Boolean(priceHistory[`${quote.kind}:${quote.id}`]?.open)} data-track="ui.3e466b1651.3"
                >
                  {t('msgMoney.priceHistory.show')}
                </button>
                {priceHistory[`${quote.kind}:${quote.id}`]?.open ? (
                  priceHistory[`${quote.kind}:${quote.id}`]?.loading ? (
                    <p className="msg-money-note">{t('common.loading')}</p>
                  ) : priceHistory[`${quote.kind}:${quote.id}`]?.error ? (
                    <SectionLoadError compact onRetry={() => loadPriceHistory(quote)} />
                  ) : (
                    <ul className="msg-money-price-history-list">
                      {priceHistory[`${quote.kind}:${quote.id}`].history.map((entry) => (
                        <li key={entry.version}>
                          <span>
                            {t('msgMoney.priceHistory.version', { version: entry.version })}
                            {entry.isOriginal ? ` (${t('msgMoney.priceHistory.original')})` : ''}
                          </span>
                          <span>
                            {formatCents(entry.totalCents, i18n.language || 'en')}
                            {entry.changeCents != null && entry.changeCents !== 0 ? (
                              <span>
                                {' '}
                                ({entry.changeCents > 0 ? '+' : ''}
                                {formatCents(entry.changeCents, i18n.language || 'en')})
                              </span>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}
              </div>
            )}
            {!guestMode && (quote.conversation_id || quote.guest_session_id || quote.job_id) && (
              <button type="button" className="quote-history-open" onClick={() => onOpenQuote?.(quote)} data-track="ui.3e466b1651.2">
                <ArrowUpRight size={15} aria-hidden />
                {quote.conversation_id || quote.guest_session_id
                  ? t('messages.quoteHistory.openConversation')
                  : t('messages.quoteHistory.openJob')}
              </button>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
