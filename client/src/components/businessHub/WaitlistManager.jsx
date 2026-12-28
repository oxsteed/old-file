import React, { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Users, Check, X } from 'lucide-react';
import { StatusPill } from '../ui/primitives';
import '../../styles/WaitlistManager.css';

const STATUSES = ['waiting', 'notified', 'booked', 'removed'];
const TONES = { waiting: 'warning', notified: 'info', booked: 'success', removed: 'neutral' };

export function WaitlistManager({ businessId }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState('waiting');
  const [reload, setReload] = useState(0);
  const scope = `${businessId}:${filter}`;
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const [result, setResult] = useState(null);
  const [busyScope, setBusyScope] = useState(null);
  const inFlight = useRef(new Set());
  const current = result?.scope === scope ? result : null;
  const entries = current?.entries || [];
  const loading = !current || current.state === 'loading';
  const failed = current?.state === 'error';
  const busy = busyScope === scope;

  useEffect(() => {
    const controller = new AbortController();
    setResult({ scope, state: 'loading' });
    api.get(`/businesses/${businessId}/waitlist`, { signal: controller.signal, params: { status: filter } })
      .then(({ data: raw }) => {
        if (controller.signal.aborted) return;
        const rows = Array.isArray(raw) ? raw : raw?.data;
        if (!Array.isArray(rows)) throw new Error('invalid waitlist response');
        setResult({ scope, state: 'ready', entries: rows });
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ scope, state: 'error' });
      });
    return () => controller.abort();
  }, [businessId, filter, scope, reload]);

  const mutate = async (id, status) => {
    // One in-flight mutation for this visible scope; stale responses cannot
    // refresh or present a success/failure toast in a different business.
    if (inFlight.current.has(scope)) return;
    if (status === 'removed' && !window.confirm(t('businessHub.waitlist.confirmRemove'))) return;
    inFlight.current.add(scope);
    setBusyScope(scope);
    try {
      if (status === 'removed') await api.delete(`/businesses/${businessId}/waitlist/${id}`);
      else await api.put(`/businesses/${businessId}/waitlist/${id}`, { status });
      if (latestScope.current === scope) {
        toast.success(status === 'removed' ? t('businessHub.waitlist.toastRemoved') : t('businessHub.waitlist.toastStatusUpdated'));
        setReload(value => value + 1);
      }
    } catch {
      if (latestScope.current === scope) toast.error(status === 'removed' ? t('common.failed') : t('businessHub.waitlist.toastUpdateFail'));
    } finally {
      inFlight.current.delete(scope);
      setBusyScope(value => value === scope ? null : value);
    }
  };

  const label = status => t(`businessHub.waitlist.status.${status}`, { defaultValue: String(status || '') });

  return (
    <section className="bh-waitlist" aria-label={t('businessHub.waitlist.title')} aria-busy={loading || busy}>
      <div className="bh-waitlist-header">
        <div>
          <h3>{t('businessHub.waitlist.title')}</h3>
          <p>{t('businessHub.waitlist.subtitle')}</p>
        </div>
        {!loading && !failed && filter === 'waiting' && <StatusPill tone="warning">{t('businessHub.waitlist.waitingCount', { count: entries.filter(e => e.status === 'waiting').length })}</StatusPill>}
      </div>

      <div className="bh-waitlist-filters" role="group" aria-label={t('businessHub.waitlist.title')}>
        {STATUSES.map(status => <button type="button" key={status} className={`bh-waitlist-filter ${filter === status ? 'active' : ''}`}
          aria-pressed={filter === status} disabled={busy} onClick={() => setFilter(status)} data-track="ui.22e8b9b070.1">{label(status)}</button>)}
      </div>

      {loading ? <div className="bh-calendar-state" role="status">{t('common.loading')}</div> : failed ? (
        <div className="bh-calendar-state" role="alert"><p>{t('businessHub.waitlist.toastLoadFail')}</p>
          <button type="button" className="bh-waitlist-btn" onClick={() => setReload(value => value + 1)} data-track="business.waitlist.retry">{t('common.retry')}</button>
        </div>
      ) : entries.length === 0 ? (
        <div className="bh-calendar-state"><Users size={32} aria-hidden="true" /><p>{t('businessHub.waitlist.empty', { status: label(filter).toLowerCase() })}</p></div>
      ) : (
        <ul className="bh-waitlist-list">
          {entries.map((entry, index) => (
            <li key={entry.id} className="bh-waitlist-card">
              <span className="bh-waitlist-position">#{index + 1}</span>
              <div className="bh-waitlist-person">
                <strong>{entry.customer_name || entry.customer_email || t('businessHub.waitlist.customerFallback')}</strong>
                <span>{entry.service_name && `${entry.service_name} · `}
                  {entry.preferred_date ? `${t('businessHub.waitlist.preferredPrefix')} ${new Date(entry.preferred_date).toLocaleDateString()}` : t('businessHub.waitlist.anyDate')}
                  {entry.preferred_time_range && ` · ${entry.preferred_time_range}`}</span>
              </div>
              <StatusPill tone={TONES[entry.status]}>{label(entry.status)}</StatusPill>
              <div className="bh-waitlist-actions">
                {entry.status === 'waiting' && <button type="button" className="bh-waitlist-btn" disabled={busy} onClick={() => mutate(entry.id, 'notified')} data-track="ui.22e8b9b070.2"><Check size={16} aria-hidden="true" />{t('businessHub.waitlist.markNotified')}</button>}
                {entry.status !== 'removed' && <button type="button" className="bh-waitlist-btn danger" disabled={busy} onClick={() => mutate(entry.id, 'removed')} data-track="ui.22e8b9b070.3"><X size={16} aria-hidden="true" />{t('businessHub.waitlist.remove')}</button>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
