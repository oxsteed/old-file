import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Mail, MessageSquare } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';

export default function PracticeInboxPage() {
  const { t } = useTranslation(['common', 'translation']);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const [failedCursor, setFailedCursor] = useState(null);
  const loadingRef = useRef(false);

  const load = useCallback(async (before = null) => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setLoading(true);
    setError('');
    try {
      const response = await api.get('/practice/inbox', { params: before ? { before } : {} });
      const page = response.data?.messages || [];
      setMessages(items => {
        if (!before) return page;
        const seen = new Set(items.map(item => item.id));
        return [...items, ...page.filter(item => !seen.has(item.id))];
      });
      setNextCursor(response.data?.nextCursor || null);
      setLoaded(true);
    } catch {
      setError(t('practiceAccount.actionFailed'));
      setFailedCursor(before);
    } finally {
      setLoading(false);
      loadingRef.current = false;
    }
  }, [t]);

  useEffect(() => { void load(); }, [load]);

  const markRead = async (id) => {
    try {
      await api.post(`/practice/inbox/${encodeURIComponent(id)}/read`);
      setMessages((items) => items.map((item) => item.id === id ? { ...item, read_at: new Date().toISOString() } : item));
    } catch {
      setError(t('practiceAccount.actionFailed'));
    }
  };

  return (
    <main className="max-w-4xl mx-auto px-4 py-8 sm:py-12">
      <Link to="/practice/home" className="inline-flex items-center gap-2 text-sm font-semibold text-indigo-700 dark:text-indigo-300"><ArrowLeft size={16} aria-hidden="true" />{t('practiceAccount.choosePersona')}</Link>
      <h1 className="mt-5 text-3xl font-bold text-slate-900 dark:text-white">{t('practiceAccount.inbox')}</h1>
      {loading && <p className="mt-5 text-fg-slate">{t('practiceAccount.working')}</p>}
      {!loading && loaded && !error && messages.length === 0 && <p className="mt-5 rounded-xl border border-slate-200 dark:border-slate-700 p-5 text-fg-slate">{t('practiceAccount.inboxEmpty')}</p>}
      <div className="mt-5 space-y-3">
        {messages.map((message) => (
          <article key={message.id} className={`rounded-xl border p-5 ${message.read_at ? 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900' : 'border-indigo-300 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40'}`}>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-fg-slate-muted">
              {message.channel === 'sms' ? <MessageSquare size={15} aria-hidden="true" /> : <Mail size={15} aria-hidden="true" />}
              {t(`practiceAccount.channels.${message.channel}`, { defaultValue: message.channel })} · {new Date(message.created_at).toLocaleString()}
            </div>
            {message.subject && <h2 className="mt-2 font-semibold text-slate-900 dark:text-white">{message.subject}</h2>}
            <p className="mt-3 whitespace-pre-wrap break-words text-sm text-slate-700 dark:text-slate-200">{message.body}</p>
            <p className="mt-3 text-xs text-fg-slate-muted">{message.to_address}</p>
            {!message.read_at && <button type="button" onClick={() => markRead(message.id)} className="mt-3 text-sm font-semibold text-indigo-700 underline dark:text-indigo-300">{t('practiceAccount.markRead')}</button>}
          </article>
        ))}
      </div>
      {nextCursor && !error && <button disabled={loading} type="button" onClick={() => load(nextCursor)} className="mt-4 text-sm font-semibold underline">{t('translation:common.loadMore')}</button>}
      {error && <p className="mt-4 text-sm text-red-700 dark:text-red-300" role="alert">{error} <button disabled={loading} type="button" className="underline" onClick={() => load(failedCursor)}>{t('translation:common.retry')}</button></p>}
    </main>
  );
}
