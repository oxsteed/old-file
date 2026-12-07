import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Globe2, ShieldCheck } from 'lucide-react';
import {
  approveCountryException, createCountryException, fetchCountryExceptions, fetchCountryRules,
  rejectCountryException, revokeCountryException, saveCountryRule,
} from '../../../api/accessControl';
import { K, btnDanger, btnGhost, btnSolid, input, kicker, muted, panel } from './ui';

// Country access (D-1466..D-1469). Allowed countries per feature (empty =
// everywhere) and per-person exceptions. A person's country is the one on
// their verified ID, then their confirmed service area, never their IP.
// Exceptions on money features wait for a second admin.
const C = `${K}.countries`;
const STATUS_CHIP = {
  pending: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  active: 'bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300',
  expired: 'bg-slate-200 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300',
  rejected: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
  revoked: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300',
};
const FILTERS = ['open', 'pending', 'active', 'expired', 'rejected', 'revoked', 'all'];
const touch = 'min-h-[44px]';

export function parseCountryList(text) {
  const codes = String(text || '').toUpperCase().split(/[\s,;]+/).filter(Boolean);
  const bad = codes.filter((c) => !/^[A-Z]{2}$/.test(c));
  return { codes: [...new Set(codes.filter((c) => /^[A-Z]{2}$/.test(c)))].sort(), bad };
}

function errorText(t, err) {
  const code = err?.response?.data?.code;
  return code
    ? t(`${K}.errors.${code}`, { defaultValue: t(`${C}.errors.${code}`, { defaultValue: t(`${K}.errors.generic`) }) })
    : t(`${K}.errors.generic`);
}

function formatDay(value, language) {
  if (!value) return '';
  try { return new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(value)); } catch { return String(value).slice(0, 10); }
}

function RuleRow({ rule, t, name, onSaved, notify }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(rule.countries.join(', '));
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const parsed = parseCountryList(text);

  const save = async (event) => {
    event.preventDefault();
    if (parsed.bad.length || reason.trim().length < 3) return;
    setSaving(true);
    try {
      await saveCountryRule(rule.key, parsed.codes, reason.trim());
      notify({ tone: 'ok', text: t(`${C}.ruleSaved`) });
      setEditing(false);
      setReason('');
      onSaved();
    } catch (err) {
      notify({ tone: 'error', text: errorText(t, err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <li className="p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-[12rem] flex-1">
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {name(rule.key)}
            {rule.money ? <span className="ms-2 rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-bold text-orange-800 dark:bg-orange-500/15 dark:text-orange-300">{t(`${C}.money`)}</span> : null}
          </p>
          <p className={`mt-1 text-xs ${muted}`}>
            {rule.everywhere ? t(`${C}.everywhere`) : t(`${C}.onlyIn`, { countries: rule.countries.join(', ') })}
            {rule.activeExceptions ? ` · ${t(`${C}.activeExceptions`, { count: rule.activeExceptions })}` : ''}
          </p>
        </div>
        <button type="button" className={`${btnGhost} ${touch}`} onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
          {editing ? t(`${C}.cancel`) : t(`${C}.edit`)}
        </button>
      </div>
      {editing ? (
        <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={save}>
          <label className="grid gap-1 text-xs font-semibold text-gray-700 dark:text-gray-300">
            {t(`${C}.countriesLabel`)}
            <input className={`${input} ${touch}`} dir="ltr" value={text} onChange={(e) => setText(e.target.value)} placeholder="US, CA, FR" aria-describedby={`cc-hint-${rule.key}`} />
            <span id={`cc-hint-${rule.key}`} className={`font-normal ${parsed.bad.length ? 'text-red-700 dark:text-red-300' : muted}`}>
              {parsed.bad.length ? t(`${C}.badCodes`, { codes: parsed.bad.join(', ') }) : t(`${C}.countriesHint`)}
            </span>
          </label>
          <label className="grid gap-1 text-xs font-semibold text-gray-700 dark:text-gray-300">
            {t(`${C}.reason`)}
            <input className={`${input} ${touch}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required />
          </label>
          <div className="sm:col-span-2">
            <button type="submit" className={`${btnSolid} ${touch}`} disabled={saving || parsed.bad.length > 0 || reason.trim().length < 3}>
              {saving ? t(`${C}.saving`) : t(`${C}.saveRule`)}
            </button>
          </div>
        </form>
      ) : null}
    </li>
  );
}

function ExceptionForm({ t, name, rules, onCreated, notify }) {
  const [featureKey, setFeatureKey] = useState('');
  const [person, setPerson] = useState('');
  const [reason, setReason] = useState('');
  const [expires, setExpires] = useState('');
  const [saving, setSaving] = useState(false);
  const money = rules.find((r) => r.key === featureKey)?.money;

  const submit = async (event) => {
    event.preventDefault();
    if (!featureKey || !person.trim() || reason.trim().length < 3) return;
    setSaving(true);
    const value = person.trim();
    try {
      const result = await createCountryException({
        featureKey,
        ...(value.includes('@') ? { email: value } : { userId: value }),
        reason: reason.trim(),
        expiresAt: expires ? new Date(`${expires}T23:59:59`).toISOString() : null,
      });
      notify({ tone: 'ok', text: result?.exception?.status === 'pending' ? t(`${C}.createdPending`) : t(`${C}.created`) });
      setPerson(''); setReason(''); setExpires('');
      onCreated();
    } catch (err) {
      notify({ tone: 'error', text: errorText(t, err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className={`${panel} grid gap-3 p-4 sm:grid-cols-2`} onSubmit={submit} data-testid="country-exception-form">
      <p className="text-sm font-semibold text-gray-900 dark:text-white sm:col-span-2">{t(`${C}.newException`)}</p>
      <label className="grid gap-1 text-xs font-semibold text-gray-700 dark:text-gray-300">
        {t(`${C}.feature`)}
        <select className={`${input} ${touch}`} value={featureKey} onChange={(e) => setFeatureKey(e.target.value)} required>
          <option value="">{t(`${C}.chooseFeature`)}</option>
          {rules.map((r) => <option key={r.key} value={r.key}>{name(r.key)}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs font-semibold text-gray-700 dark:text-gray-300">
        {t(`${C}.person`)}
        <input className={`${input} ${touch}`} dir="ltr" value={person} onChange={(e) => setPerson(e.target.value)} placeholder={t(`${C}.personPlaceholder`)} required />
      </label>
      <label className="grid gap-1 text-xs font-semibold text-gray-700 dark:text-gray-300">
        {t(`${C}.reason`)}
        <input className={`${input} ${touch}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required />
      </label>
      <label className="grid gap-1 text-xs font-semibold text-gray-700 dark:text-gray-300">
        {t(`${C}.expires`)}
        <input type="date" className={`${input} ${touch}`} value={expires} onChange={(e) => setExpires(e.target.value)} />
        <span className={`font-normal ${muted}`}>{t(`${C}.expiresHint`)}</span>
      </label>
      {money ? <p className="flex items-center gap-2 text-xs text-amber-800 dark:text-amber-300 sm:col-span-2"><ShieldCheck className="h-4 w-4" aria-hidden="true" />{t(`${C}.secondAdmin`)}</p> : null}
      <div className="sm:col-span-2">
        <button type="submit" className={`${btnSolid} ${touch}`} disabled={saving || !featureKey || !person.trim() || reason.trim().length < 3}>
          {saving ? t(`${C}.saving`) : t(`${C}.createException`)}
        </button>
      </div>
    </form>
  );
}

function ExceptionRow({ row, t, name, language, currentAdminId, onChanged, notify }) {
  const [action, setAction] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const ownRequest = String(row.requestedBy || '') === String(currentAdminId || '');

  const run = async (event) => {
    event.preventDefault();
    if (action !== 'approve' && note.trim().length < 3) return;
    setBusy(true);
    try {
      if (action === 'approve') await approveCountryException(row.id, note.trim() || null);
      if (action === 'reject') await rejectCountryException(row.id, note.trim());
      if (action === 'revoke') await revokeCountryException(row.id, note.trim());
      notify({ tone: 'ok', text: t(`${C}.done.${action}`) });
      setAction(null); setNote('');
      onChanged();
    } catch (err) {
      notify({ tone: 'error', text: errorText(t, err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <li className="p-4" data-status={row.status}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[14rem] flex-1">
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {row.personName || row.email || row.userId}
            <span className={`ms-2 rounded-full px-2 py-0.5 text-[11px] font-bold ${STATUS_CHIP[row.status] || STATUS_CHIP.expired}`}>{t(`${C}.status.${row.status}`)}</span>
          </p>
          <p className={`mt-1 text-xs ${muted}`}>
            {name(row.featureKey)}
            {' · '}
            {row.verifiedCountry ? t(`${C}.verifiedCountry`, { country: row.verifiedCountry }) : t(`${C}.noVerifiedCountry`)}
            {' · '}
            {row.expiresAt ? t(`${C}.expiresOn`, { date: formatDay(row.expiresAt, language) }) : t(`${C}.noExpiry`)}
          </p>
          <p className="mt-1 text-xs text-gray-700 dark:text-gray-300">{t(`${C}.reasonLine`, { reason: row.reason })}</p>
          <p className={`mt-1 text-[11px] ${muted}`}>
            {t(`${C}.requestedBy`, { name: row.requestedByName || '—', date: formatDay(row.createdAt, language) })}
            {row.approvedByName ? ` · ${t(`${C}.approvedBy`, { name: row.approvedByName })}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {row.status === 'pending' ? (
            ownRequest
              ? <span className={`text-xs ${muted}`}>{t(`${C}.waitingSecondAdmin`)}</span>
              : (
                <>
                  <button type="button" className={`${btnSolid} ${touch}`} onClick={() => setAction('approve')}>{t(`${C}.approve`)}</button>
                  <button type="button" className={`${btnDanger} ${touch}`} onClick={() => setAction('reject')}>{t(`${C}.reject`)}</button>
                </>
              )
          ) : null}
          {row.status === 'active' ? <button type="button" className={`${btnDanger} ${touch}`} onClick={() => setAction('revoke')}>{t(`${C}.revoke`)}</button> : null}
        </div>
      </div>
      {action ? (
        <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={run}>
          <label className="grid min-w-[14rem] flex-1 gap-1 text-xs font-semibold text-gray-700 dark:text-gray-300">
            {action === 'approve' ? t(`${C}.noteOptional`) : t(`${C}.reason`)}
            <input className={`${input} ${touch}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} required={action !== 'approve'} />
          </label>
          <button type="submit" className={`${action === 'approve' ? btnSolid : btnDanger} ${touch}`} disabled={busy || (action !== 'approve' && note.trim().length < 3)}>{t(`${C}.confirm.${action}`)}</button>
          <button type="button" className={`${btnGhost} ${touch}`} onClick={() => { setAction(null); setNote(''); }}>{t(`${C}.cancel`)}</button>
        </form>
      ) : null}
    </li>
  );
}

export default function CountriesTab({ t, name, language, currentAdminId }) {
  const [view, setView] = useState('rules');
  const [rules, setRules] = useState(null);
  const [exceptions, setExceptions] = useState(null);
  const [filter, setFilter] = useState('open');
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState(null);

  const loadRules = useCallback(() => {
    fetchCountryRules().then((d) => setRules(d.features || [])).catch((err) => { setRules([]); setMessage({ tone: 'error', text: errorText(t, err) }); });
  }, [t]);
  const loadExceptions = useCallback(() => {
    setExceptions(null);
    fetchCountryExceptions(filter === 'all' ? {} : { status: filter })
      .then((d) => setExceptions(d.exceptions || []))
      .catch((err) => { setExceptions([]); setMessage({ tone: 'error', text: errorText(t, err) }); });
  }, [filter, t]);
  useEffect(() => { loadRules(); }, [loadRules]);
  useEffect(() => { if (view === 'exceptions') loadExceptions(); }, [view, loadExceptions]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rules || []).filter((r) => !q || r.key.toLowerCase().includes(q) || name(r.key).toLowerCase().includes(q));
  }, [rules, query, name]);
  const restricted = (rules || []).filter((r) => !r.everywhere).length;

  return (
    <section className="space-y-4" data-testid="country-access">
      <div className={`${panel} flex flex-wrap items-start gap-4 p-4`}>
        <Globe2 className="mt-0.5 h-5 w-5 shrink-0 text-orange-700 dark:text-orange-300" aria-hidden="true" />
        <div className="min-w-[14rem] flex-1">
          <p className={kicker}>{t(`${C}.kicker`)}</p>
          <p className="mt-1 text-sm text-gray-800 dark:text-gray-200">{t(`${C}.intro`)}</p>
          <p className={`mt-1 text-xs ${muted}`}>{t(`${C}.summary`, { restricted, total: (rules || []).length })}</p>
        </div>
        <div className="inline-flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-700" role="tablist" aria-label={t(`${C}.kicker`)}>
          {['rules', 'exceptions'].map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
              className={`${touch} px-4 text-sm font-semibold ${view === v ? 'bg-orange-700 text-[#fff]' : 'bg-white text-gray-800 dark:bg-transparent dark:text-gray-200'}`}>
              {t(`${C}.view.${v}`)}
            </button>
          ))}
        </div>
      </div>
      {message ? <p role={message.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${message.tone === 'error' ? 'text-red-700 dark:text-red-300' : 'text-green-800 dark:text-green-300'}`}>{message.text}</p> : null}

      {view === 'rules' ? (
        <>
          <input className={`${input} ${touch}`} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t(`${K}.search`)} aria-label={t(`${K}.search`)} />
          {!rules ? <p className={`text-sm ${muted}`}>{t(`${K}.loading`)}</p> : null}
          <ul className={`${panel} divide-y divide-gray-200 dark:divide-gray-800`}>
            {shown.map((rule) => <RuleRow key={rule.key} rule={rule} t={t} name={name} onSaved={loadRules} notify={setMessage} />)}
          </ul>
        </>
      ) : (
        <>
          <ExceptionForm t={t} name={name} rules={rules || []} onCreated={() => { loadExceptions(); loadRules(); }} notify={setMessage} />
          <label className="flex flex-wrap items-center gap-2 text-xs font-semibold text-gray-700 dark:text-gray-300">
            {t(`${C}.filter`)}
            <select className={`${input} ${touch} w-auto`} value={filter} onChange={(e) => setFilter(e.target.value)}>
              {FILTERS.map((f) => <option key={f} value={f}>{t(`${C}.filters.${f}`)}</option>)}
            </select>
          </label>
          {!exceptions ? <p className={`text-sm ${muted}`}>{t(`${K}.loading`)}</p> : null}
          {exceptions && !exceptions.length ? <p className={`text-sm ${muted}`}>{t(`${C}.noExceptions`)}</p> : null}
          {exceptions && exceptions.length ? (
            <ul className={`${panel} divide-y divide-gray-200 dark:divide-gray-800`}>
              {exceptions.map((row) => (
                <ExceptionRow key={row.id} row={row} t={t} name={name} language={language} currentAdminId={currentAdminId} onChanged={() => { loadExceptions(); loadRules(); }} notify={setMessage} />
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}
