import ChatActionDialog from '../../messaging/ChatActionDialog';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, Loader2, Plus, Send, X } from 'lucide-react';
import api from '../../../api/axios';
import { createMessageRequestId } from '../../../lib/messageRequestId';
import { formatCents } from './messengerQuotes.js';
import './MessengerDock.css';

const EMPTY_LINE = { description: '', quantity: 1, unit_price: '' };

/**
 * Provider UI: pick an existing quote or quick-build, then share into the thread.
 */
export default function QuoteSharePanel({
  open = false,
  onClose,
  kind = 'helper', // 'helper' | 'business'
  businessId = null,
  conversationId = null,
  guestSessionId = null,
  clientName = '',
  clientEmail = '',
  onShared,
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'en';
  const [tab, setTab] = useState('pick'); // pick | build
  const [quotes, setQuotes] = useState([]);
  const [loadingList, setLoadingList] = useState(false);
  const [newQuoteCurrency,setNewQuoteCurrency] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [title, setTitle] = useState('');
  const [lines, setLines] = useState([{ ...EMPTY_LINE }]);
  const [taxRate, setTaxRate] = useState('0');
  const [validUntil, setValidUntil] = useState('');
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState(null);
  const pendingRequestIdRef = useRef(null);
  const submitting = useRef(false);
  const fields = useRef(null);
  const [listFailed, setListFailed] = useState(false);

  const loadList = useCallback(async () => {
    setLoadingList(true);setNewQuoteCurrency(null);
    setListFailed(false);
    setError(null);
    try {
      const params = { kind };
      if (kind === 'business' && businessId) params.businessId = businessId;
      const { data } = await api.get('/chat/quotes/list', { params });
      if (!Array.isArray(data?.quotes)) throw new Error();
      setNewQuoteCurrency(data.newQuoteCurrency || null);
      setQuotes(data.quotes.filter(q => (!q.conversation_id || String(q.conversation_id) === String(conversationId))
        && (!q.guest_session_id || String(q.guest_session_id) === String(guestSessionId))));
    } catch {
      setListFailed(true);
      setQuotes([]);
    } finally {
      setLoadingList(false);
    }
  }, [kind, businessId, conversationId, guestSessionId]);

  useEffect(() => {
    if (!open) pendingRequestIdRef.current = null;
    if (open) {
      loadList();
      setTab('pick');
      setSelectedId(null);
      setError(null);
    }
  }, [open, loadList]);

  const subtotalCents = Math.round(lines.reduce((sum, li) => {
    const q = parseFloat(li.quantity) || 0;
    const p = Math.round((parseFloat(li.unit_price) || 0) * 100);
    return sum + q * p;
  }, 0));
  const tax = Math.round((subtotalCents * (parseFloat(taxRate) || 0)) / 100);
  const totalCents = subtotalCents + tax;

  const share = async () => {
    if (submitting.current) return;
    const invalid = fields.current.querySelector('input:invalid');
    if (invalid) {
      setError(t('messages.quoteShare.invalidLine'));
      invalid.focus();
      invalid.scrollIntoView({ block: 'nearest' });
      return;
    }
    submitting.current = true;
    setSharing(true);
    setError(null);
    try {
      const payload = {
        kind,
        conversationId: conversationId || undefined,
        guestSessionId: guestSessionId || undefined,
        businessId: kind === 'business' ? businessId : undefined,
        client_name: clientName || undefined,
        client_email: clientEmail || undefined,
      };
      if (tab === 'pick') {
        if (!selectedId) {
          setError(t('messages.quoteShare.pickRequired'));
          (fields.current.querySelector('input') || fields.current.querySelector('button'))?.focus();
          return;
        }
        const selected=quotes.find(q=>String(q.id)===String(selectedId));
        if (!selected?.currency_code) { setError(t('businessHub.financialAmountUnavailable')); return; }
        payload.quoteId = selectedId;
        payload.expected_currency_code=selected.currency_code;
      } else {
        if (!newQuoteCurrency) { setError(t('businessHub.financialAmountUnavailable')); return; }
        payload.expected_currency_code=newQuoteCurrency;
        const clean = lines
          .map((li) => ({
            description: String(li.description || '').trim(),
            quantity: Number(li.quantity),
            unit_price: Number(li.unit_price),
          }))
          .filter((li) => li.description);
        if (!clean.length) {
          setError(t('messages.quoteShare.linesRequired'));
          (fields.current.querySelector('input') || fields.current.querySelector('button'))?.focus();
          return;
        }
        payload.title = title.trim() || t('messages.quoteShare.defaultTitle');
        payload.line_items = clean;
        payload.tax_rate = parseFloat(taxRate) || 0;
        payload.valid_until = validUntil || undefined;
      }

      const signature = JSON.stringify(payload);
      if (pendingRequestIdRef.current?.signature !== signature) {
        pendingRequestIdRef.current = { signature, id: createMessageRequestId() };
      }
      payload.clientRequestId = pendingRequestIdRef.current.id;
      const { data } = await api.post('/chat/quotes/share', payload);
      if (!data?.quote?.id || !data?.message?.id || data.quote.kind !== kind
          || (payload.quoteId && String(payload.quoteId) !== String(data.quote.id))
          || (data.quote.conversation_id && String(data.quote.conversation_id) !== String(conversationId))
          || (data.quote.guest_session_id && String(data.quote.guest_session_id) !== String(guestSessionId))) throw new Error();
      pendingRequestIdRef.current = null;
      onShared?.(data);
      onClose?.();
    } catch {
      setError(t('messages.quoteShare.failed'));
    } finally {
      submitting.current = false;
      setSharing(false);
    }
  };

  if (!open) return null;

  return (
    <ChatActionDialog onClose={onClose} busy={sharing} className="quote-share-panel" aria-label={t('messages.quoteShare.title')}>
      <header className="quote-share-panel__head">
        <h3>
          <FileText className="w-4 h-4" aria-hidden />
          {t('messages.quoteShare.title')}
        </h3>
        <button type="button" className="quote-share-panel__close" disabled={sharing} onClick={onClose} aria-label={t('common.close')} data-track-private>
          <X className="w-4 h-4" />
        </button>
      </header>

      <div className="quote-share-panel__body">
        <fieldset disabled={sharing} ref={fields}>
          <div className="quote-share-panel__tabs" role="group" aria-label={t('messages.quoteShare.title')}>
            <button
              type="button"
              aria-pressed={tab === 'pick'}
              className={tab === 'pick' ? 'is-active' : ''}
              onClick={() => { setTab('pick'); setError(null); }} data-track-private
            >
              {t('messages.quoteShare.pickTab')}
            </button>
            <button
              type="button"
              aria-pressed={tab === 'build'}
              className={tab === 'build' ? 'is-active' : ''}
              onClick={() => { setTab('build'); setError(null); }} data-track-private
            >
              {t('messages.quoteShare.buildTab')}
            </button>
          </div>

            {tab === 'pick' ? (
              loadingList ? (
                <p className="quote-share-panel__muted">
                  <Loader2 className="w-4 h-4 animate-spin" /> {t('messages.quoteShare.loading')}
                </p>
              ) : listFailed ? (
                <p role="alert">{t('messages.quoteShare.loadFailed')}
                  <button type="button" onClick={loadList} data-track-private>{t('common.retry')}</button>
                </p>
              ) : quotes.length === 0 ? (
                <p className="quote-share-panel__muted">
                  {t('messages.quoteShare.empty')}
                  <button type="button" className="quote-share-panel__link" onClick={() => { setTab('build'); setError(null); }} data-track-private>
                    {t('messages.quoteShare.buildInstead')}
                  </button>
                </p>
              ) : (
                <ul className="quote-share-panel__list">
                  {quotes.map((q) => (
                    <li key={q.id}>
                      <label className={selectedId === q.id ? 'is-selected' : ''}>
                        <input
                          type="radio"
                          name="quote-pick"
                          checked={selectedId === q.id}
                          onChange={() => setSelectedId(q.id)} data-track-private
                        />
                        <span className="quote-share-panel__pick-main">
                          <strong>{q.title || t('messages.quoteShare.defaultTitle')}</strong>
                          <small>
                            {t(`helperProfile.messenger.quoteStatus.${q.status}`, { defaultValue: q.status })}
                            {' · '}
                            {q.currency_code?formatCents(q.total_cents, locale,q.currency_code):t('businessHub.financialAmountUnavailable')}
                          </small>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <div className="quote-share-panel__form">
                <label>
                  <span>{t('messages.quoteShare.titleLabel')}</span>
                  <input
                    maxLength={300} value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t('messages.quoteShare.titlePlaceholder')}
                  />
                </label>
                {lines.map((li, idx) => (
                  <div key={idx} className="quote-share-panel__line">
                    <input
                      aria-label={t('messages.quoteShare.lineDesc')} required pattern=".*\S.*" maxLength={500}
                      value={li.description}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...next[idx], description: e.target.value };
                        setLines(next);
                      }}
                      placeholder={t('messages.quoteShare.lineDesc')}
                    />
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      required max="1000000" value={li.quantity}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...next[idx], quantity: e.target.value };
                        setLines(next);
                      }}
                      aria-label={t('messages.quoteShare.qty')}
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      aria-label={t('messages.quoteShare.price')} required max="1000000"
                      value={li.unit_price}
                      onChange={(e) => {
                        const next = [...lines];
                        next[idx] = { ...next[idx], unit_price: e.target.value };
                        setLines(next);
                      }}
                      placeholder={t('messages.quoteShare.price')}
                    />
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setLines(lines.filter((_, i) => i !== idx))}
                        aria-label={t('common.remove')} data-track-private
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  disabled={lines.length >= 100} className="quote-share-panel__add-line"
                  onClick={() => setLines([...lines, { ...EMPTY_LINE }])} data-track-private
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t('messages.quoteShare.addLine')}
                </button>
                <div className="quote-share-panel__meta">
                  <label>
                    <span>{t('messages.quoteShare.tax')}</span>
                    <input type="number" min="0" max="100" step="0.01" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} />
                  </label>
                  <label>
                    <span>{t('messages.quoteShare.validUntil')}</span>
                    <input type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} />
                  </label>
                </div>
                <p className="quote-share-panel__total">
                  {t('helperProfile.messenger.quoteTotal')}: <strong>{newQuoteCurrency?formatCents(totalCents, locale,newQuoteCurrency):t('businessHub.financialAmountUnavailable')}</strong>
                </p>
              </div>
            )}
        </fieldset>
      </div>

      {error && (
        <p className="quote-share-panel__error" role="alert">
          {error}
        </p>
      )}

      <footer className="quote-share-panel__foot">
        <button type="button" className="quote-share-panel__cancel" onClick={onClose} disabled={sharing} data-track-private>
          {t('common.cancel')}
        </button>
        <button type="button" className="quote-share-panel__send" onClick={share} disabled={sharing || (tab!=='pick' && !newQuoteCurrency)} data-track-private>
          {sharing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          {t('messages.quoteShare.send')}
        </button>
      </footer>
    </ChatActionDialog>
  );
}
