// Building blocks for the Credit licence-readiness admin page
// (/api/admin/super/credit-licence). Every state change that matters is a
// two-administrator oversight action: one admin requests it here, a
// different admin approves it with a fresh step-up code.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import adminApi from '../../../../../lib/adminApi';
import { safeCreditErrorMessage } from '../../../../../lib/creditErrors';
import { formatAdminMinor } from '../../../../lib/creditAdminAmounts';
import { useHasGrant } from '../../../../lib/GrantGuard';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../../../../api/authSessionEpoch';
import { useAuth } from '../../../../../hooks/useAuth';
import { createStableIdempotencyKeyStore } from '../../creditIdempotency';
import '../../../../../styles/CreditAdminExperience.css';
import './CreditLicenceExperience.css';
import { dateTime } from '../shared';

export const LICENCE_API = '/admin/super/credit-licence';

export function newKey() {
  try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(16).slice(2)}`; }
}

/**
 * Read the exact current authenticated request scope. Old rows must never
 * become eligible for updates when the filter, selected record or user changes.
 */
export function useLicenceGet(path, params, validate) {
  const { t } = useTranslation('credit');
  const { user } = useAuth();
  const [state, setState] = useState({ scope: '', generation: 0, data: null, error: '', loading: true });
  const seq = useRef(0);
  const mounted = useRef(false);
  const paramsKey = JSON.stringify(params || {});
  const epoch = currentAuthEpoch();
  const scopeKey = JSON.stringify([user?.id ?? null, user?.role ?? null, epoch, path, paramsKey]);
  const current = useRef({ scopeKey, generation: 0, ready: false });
  if (current.current.scopeKey !== scopeKey) current.current = { scopeKey, generation: ++seq.current, ready: false };
  const validator = useRef(validate); validator.current = validate;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; seq.current++; current.current.ready = false; }; }, []);
  const reload = useCallback(async () => {
    if (!mounted.current || !isCurrentAuthEpoch(epoch) || current.current.scopeKey !== scopeKey || !user?.id) return;
    const mine = ++seq.current;
    current.current = { scopeKey, generation: mine, ready: false };
    setState({ scope: scopeKey, generation: mine, data: null, error: '', loading: true });
    const active = () => mounted.current && isCurrentAuthEpoch(epoch) && current.current.scopeKey === scopeKey && seq.current === mine;
    try {
      const { data: body } = await adminApi.get(`${LICENCE_API}${path}`, { params: JSON.parse(paramsKey) });
      if (!active()) return;
      if (!body || typeof body !== 'object' || Array.isArray(body) || (validator.current && !validator.current(body))) throw new Error('Invalid licence response');
      current.current.ready = true;
      setState({ scope: scopeKey, generation: mine, data: body, error: '', loading: false });
    } catch (err) {
      if (active()) setState({ scope: scopeKey, generation: mine, data: null, error: safeCreditErrorMessage(err, t('adminLicence.loadFailed')), loading: false });
    }
  }, [path, paramsKey, scopeKey, t, user?.id, epoch]);
  useEffect(() => { reload(); return () => { seq.current++; current.current.ready = false; }; }, [reload]);
  const scoped = state.scope === scopeKey && state.generation === current.current.generation;
  const ready = scoped && !state.loading && !state.error && current.current.ready;
  const generation = state.generation;
  return {
    scopeKey, ready, reload,
    data: ready ? state.data : null,
    error: scoped ? state.error : '',
    loading: !scoped || state.loading,
    isCurrent: () => mounted.current && isCurrentAuthEpoch(epoch) && current.current.scopeKey === scopeKey && current.current.generation === generation && current.current.ready,
  };
}

/** Shared current-session notice/error state and synchronous action lock.
 * GET-only audited reads/downloads use runRead; state-changing calls use run.
 */
export function useLicenceAction() {
  const { t } = useTranslation('credit');
  const { user } = useAuth();
  const manage = useHasGrant('manage_financials');
  const read = useHasGrant('view_financials');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const lock = useRef(false);
  const epoch = currentAuthEpoch();
  const identity = JSON.stringify([user?.id ?? null, user?.role ?? null, epoch]);
  const canWrite = !!user?.id && manage.allowed === true && !manage.loading;
  const canRead = !!user?.id && read.allowed === true && !read.loading;
  const latest = useRef({ identity, canWrite, canRead });
  latest.current = { identity, canWrite, canRead };
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const guard = () => mounted.current && isCurrentAuthEpoch(epoch) && latest.current.identity === identity && latest.current.canWrite;
  const execute = async (fn, successKey, write) => {
    const eligible = () => mounted.current && isCurrentAuthEpoch(epoch) && latest.current.identity === identity && (write ? latest.current.canWrite : latest.current.canRead);
    if (lock.current || !eligible()) return null;
    lock.current = true;
    setBusy(true); setNotice(''); setError('');
    try {
      const result = await fn();
      if (!eligible()) return null;
      if (successKey && result !== null) setNotice(t(successKey));
      return result;
    } catch (err) {
      if (eligible()) setError(safeCreditErrorMessage(err, t('adminLicence.actionFailed')));
      return null;
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  return { busy, notice, error, setNotice, setError, canWrite, canRead, actorId: user?.id ?? null, guard, readGuard: () => mounted.current && isCurrentAuthEpoch(epoch) && latest.current.identity === identity && latest.current.canRead,
    run: (fn, successKey) => execute(fn, successKey, true),
    runRead: (fn, successKey) => execute(fn, successKey, false),
  };
}

/** Request a two-admin oversight action. A different admin approves it. */
export async function requestOversight(actionType, payload, key = newKey()) {
  const { data } = await adminApi.post(`${LICENCE_API}/oversight-actions`, { actionType, payload }, { headers: { 'Idempotency-Key': key } });
  if (!data?.pendingAction?.id) throw new Error('Invalid oversight response');
  return data;
}

/** Same exact intent keeps its key if the request outcome is unknown. */
export function useOversightRequest() {
  const store = useRef(createStableIdempotencyKeyStore());
  return async (type, payload) => {
    const data = await requestOversight(type, payload, store.current.get(type, payload));
    store.current.clear(type, payload);
    return data;
  };
}

export async function downloadLicenceFile(path, filename, params, guard = () => true) {
  const epoch = currentAuthEpoch();
  if (!guard()) return null;
  const response = await adminApi.get(`${LICENCE_API}${path}`, { params, responseType: 'blob' });
  if (!isCurrentAuthEpoch(epoch) || !guard()) return null;
  const url = URL.createObjectURL(response.data);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Notices({ notice, error }) {
  return (
    <>
      {notice && <p role="status" className="rounded-xl border border-line-emerald-500/65 bg-emerald-500/10 px-3 py-2 text-sm text-fg-emerald">{notice}</p>}
      {error && <p role="alert" className="rounded-xl border border-line-red-500/65 bg-red-500/10 px-3 py-2 text-sm text-fg-red">{error}</p>}
    </>
  );
}

export function Panel({ title, detail, actions, children }) {
  return (
    <section className="credit-admin-experience licence-experience ca-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <h2 className="ca-section-heading">{title}</h2>
          {detail && <p className="mt-1 ca-muted">{detail}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
      <div className="mt-4 space-y-3">{children}</div>
    </section>
  );
}

export function ActionButton({ onClick, disabled, children, tone = 'default', type = 'button', readOnly = false, ...props }) {
  const tones = { default: 'ca-secondary', primary: 'ca-primary', danger: 'ca-danger' };
  return <button type={type} onClick={onClick} disabled={disabled} className={`licence-action ${tones[tone] || tones.default}`} {...props}>{children}</button>;
}

export function Field({ label, children }) {
  return <label className="block text-xs font-semibold text-fg-gray-muted"><span className="mb-1 block">{label}</span>{children}</label>;
}

export const inputClass = 'ca-input licence-input';

/** Render one cell value safely: dates, money, booleans, arrays, objects. */
export function cellValue(value, column, row, locale) {
  if (column.render) return column.render(value, row);
  if (value === null || value === undefined || value === '') return '—';
  if (column.kind === 'calendar' || (column.kind === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(String(value)))) {
    const raw = String(value).slice(0, 10);
    const date = new Date(raw + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== raw) return '—';
    return new Intl.DateTimeFormat(locale || 'en', { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
  }
  if (column.kind === 'date') return dateTime(value);
  if (column.kind === 'money') return formatAdminMinor(value, column.currencyKey ? row[column.currencyKey] : row.currency ?? row.currency_code, locale);
  if (typeof value === 'boolean') return value ? '✓' : '✗';
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/**
 * A table with translated column headings (adminLicence.col.*). Cells are
 * text only: identifiers and codes render LTR inside RTL layouts.
 *
 * Loading and error are distinct from empty (Nov 10 #1): while the first
 * fetch is in flight, or when it failed, the table must not claim "Nothing
 * to show". Rows from a read that is reloading or failed cannot authorize actions;
 * hide them until a successful current read. The caller may offer retry.
 *
 * Domain 7 #13: never show the empty text while a load is in flight or after
 * a failed load. While loading, show a loading state; on error, show the
 * error; the empty text renders only once loading is done with no error.
 */
export function LicenceTable({ rows, columns, actions, empty, loading, error, onRetry }) {
  const { t, i18n } = useTranslation('credit');
  if (loading) return <p role="status" className="text-sm text-fg-gray-muted">{t('adminLicence.loading')}</p>;
  if (error) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-red-600 dark:text-red-300">{error}</p>
        {onRetry && <ActionButton onClick={onRetry}>{t('adminLicence.retry')}</ActionButton>}
      </div>
    );
  }
  if (rows != null && !Array.isArray(rows)) return <p role="alert" className="ca-error">{t('adminLicence.loadFailed')}</p>;
  if (!rows || rows.length === 0) return <p className="text-sm text-fg-gray-muted">{empty || t('adminLicence.empty')}</p>;
  return (
    <div className="ca-table-wrap ca-table-mobile licence-table-wrap">
      <table className="ca-table licence-table text-sm">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-800 text-fg-gray-muted">
            {columns.map((c) => <th key={c.key} scope="col" className="px-2 py-2 text-start font-semibold">{t(`adminLicence.col.${c.label || c.key}`)}</th>)}
            {actions && <th scope="col" className="px-2 py-2 text-start font-semibold">{t('adminLicence.col.actions')}</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={row.id || `${index}`} className="border-b border-gray-100 dark:border-gray-900 align-top text-gray-800 dark:text-gray-200">
              {columns.map((c) => <td key={c.key} data-label={t(`adminLicence.col.${c.label || c.key}`)}><bdi>{cellValue(row[c.key], c, row, i18n.language)}</bdi></td>)}
              {actions && <td className="ca-row-actions" data-label={t('adminLicence.col.actions')}><div className="ca-actions">{actions(row)}</div></td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
