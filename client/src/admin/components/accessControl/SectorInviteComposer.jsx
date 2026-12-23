import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { createSectorInvites, fetchSectorInvites } from '../../../api/accessControl';
import { formatDate, parseEmails } from '../../lib/accessControlModel';
import { invitableSectors, inviteSummary } from '../../lib/sectorModel';
import {
  Check, K, Note, Tag, btnGhost, btnSolid, errorText, input, muted, panel,
} from './ui';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * New sector invite: people get every already-open feature in the sectors
 * picked (Off features are left out; licensed features keep their own lock).
 */
export default function SectorInviteComposer({ t, data, preselected = [], language, sectorName, featureName, onSent, onRevoke, refreshToken }) {
  const [emails, setEmails] = useState([]);
  const [draft, setDraft] = useState('');
  const [keys, setKeys] = useState(() => preselected);
  const [days, setDays] = useState(14);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [codes, setCodes] = useState(null);
  const [recent, setRecent] = useState([]);

  useEffect(() => { setKeys(preselected); }, [preselected]);
  const loadRecent = () => fetchSectorInvites({}).then((r) => setRecent(r?.invites || [])).catch(() => setRecent([]));
  useEffect(() => { loadRecent(); }, [refreshToken]);

  const sectors = useMemo(() => invitableSectors(data?.sectors || []).sort((a, b) => a.order - b.order), [data]);
  const summary = useMemo(() => inviteSummary(sectors, keys, emails.length), [sectors, keys, emails.length]);
  const openCount = (s) => (s.features || []).filter((f) => f.featureLevel !== 'off').length;
  const offCount = (s) => (s.features || []).filter((f) => f.featureLevel === 'off').length;

  function commitDraft(text = draft) {
    const found = parseEmails(text).filter((e) => EMAIL_RE.test(e));
    if (found.length) setEmails((prev) => [...new Set([...prev, ...found])]);
    setDraft('');
  }

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const all = [...new Set([...emails, ...parseEmails(draft).filter((e) => EMAIL_RE.test(e))])];
      const result = await createSectorInvites({ sectorKeys: keys, emails: all, expiresInDays: Number(days), note: note.trim() || undefined });
      setCodes(result.invites || []);
      setEmails([]);
      setDraft('');
      setNote('');
      loadRecent();
      onSent?.();
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  const total = emails.length + parseEmails(draft).filter((e) => EMAIL_RE.test(e)).length;

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[1fr_360px]" data-testid="sector-invite">
      <div className={`${panel} p-4`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.sectorInvite.title`)} <Tag tone="solid">{t(`${K}.new`)}</Tag></h3>
          <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[11px] font-bold text-slate-700 dark:bg-white/10 dark:text-slate-300">{t(`${K}.sectorInvite.multi`)}</span>
        </div>

        <label htmlFor="si-emails" className="mt-3 block text-[13px] font-semibold text-gray-900 dark:text-white">{t(`${K}.sectorInvite.sendTo`)}</label>
        <div className={`${input} mt-1 flex flex-wrap items-center gap-1.5`}>
          {emails.map((e) => (
            <span key={e} className="inline-flex items-center gap-1 rounded-full border border-line-orange-300 bg-orange-50 px-2 py-0.5 text-xs font-semibold text-orange-800 dark:border-orange-500/40 dark:bg-orange-500/10 dark:text-orange-300" dir="ltr">
              {e}
              <button type="button" aria-label={t(`${K}.sectorInvite.remove`, { email: e })} onClick={() => setEmails(emails.filter((x) => x !== e))}><X className="h-3 w-3" /></button>
            </span>
          ))}
          <input
            id="si-emails"
            value={draft}
            onChange={(ev) => { const v = ev.target.value; if (/[\s,;]$/.test(v)) commitDraft(v); else setDraft(v); }}
            onKeyDown={(ev) => { if (ev.key === 'Enter') { ev.preventDefault(); commitDraft(); } }}
            onBlur={() => commitDraft()}
            placeholder={t(`${K}.sectorInvite.emailPlaceholder`)}
            className="min-w-[12rem] flex-1 bg-transparent text-sm outline-none"
            dir="ltr"
          />
        </div>
        <p className={`mt-1 text-xs ${muted}`}>{t(`${K}.sectorInvite.people`, { count: total })}</p>

        <p className="mt-3 text-[13px] font-semibold text-gray-900 dark:text-white">{t(`${K}.sectorInvite.sectors`)}</p>
        <div className="mt-1 grid gap-x-6 rounded-xl border border-gray-200 p-3 sm:grid-cols-2 dark:border-gray-800">
          {sectors.map((s) => (
            <label key={s.key} className="flex items-start gap-2 border-b border-gray-100 py-2 dark:border-gray-800/60">
              <Check state={keys.includes(s.key)} onChange={() => setKeys(keys.includes(s.key) ? keys.filter((k) => k !== s.key) : [...keys, s.key])} label={sectorName(s.key)} />
              <span>
                <b className="block text-[13px] text-gray-900 dark:text-white">{sectorName(s.key)}</b>
                <span className={`text-xs ${muted}`}>
                  {offCount(s) ? t(`${K}.sectorInvite.openWithOff`, { count: openCount(s), off: offCount(s) }) : t(`${K}.sectorInvite.open`, { count: openCount(s) })}
                </span>
              </span>
            </label>
          ))}
        </div>
        <p className={`mt-1 text-xs ${muted}`}>{t(`${K}.sectorInvite.selected`, { count: keys.length })}</p>

        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="si-days" className="block text-[13px] font-semibold text-gray-900 dark:text-white">{t(`${K}.sectorInvite.expires`)}</label>
            <select id="si-days" value={days} onChange={(e) => setDays(e.target.value)} className={`mt-1 ${input}`}>
              {[7, 14, 30, 60, 90].map((d) => <option key={d} value={d}>{t(`${K}.sectorInvite.inDays`, { count: d })}</option>)}
            </select>
          </div>
          <div>
            <p className="block text-[13px] font-semibold text-gray-900 dark:text-white">{t(`${K}.sectorInvite.type`)}</p>
            <p className={`mt-1 ${input} text-gray-700 dark:text-gray-300`}>{t(`${K}.sectorInvite.typeValue`)}</p>
          </div>
        </div>
        <label htmlFor="si-note" className="mt-3 block text-[13px] font-semibold text-gray-900 dark:text-white">{t(`${K}.sectorInvite.note`)}</label>
        <textarea id="si-note" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={`mt-1 ${input}`} />
        {error ? <p role="alert" className="mt-2 rounded-lg bg-red-500/10 p-2 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
        <div className="mt-4 flex items-center justify-between">
          <button type="button" className={btnGhost} onClick={() => { setEmails([]); setDraft(''); setKeys([]); setNote(''); }}>{t(`${K}.confirm.cancel`)}</button>
          <button type="button" className={btnSolid} disabled={busy || !total || !keys.length} onClick={send} data-testid="sector-invite-send">{t(`${K}.sectorInvite.send`, { count: total })}</button>
        </div>
        {codes ? (
          <Note tone="ok" className="mt-4">
            <p className="font-semibold">{t(`${K}.invites.codesOnce`)}</p>
            <ul className="mt-1 space-y-0.5 font-mono text-xs" dir="ltr">
              {codes.map((c) => <li key={c.id}>{c.email || c.userId}: <b>{c.code}</b></li>)}
            </ul>
          </Note>
        ) : null}
      </div>

      <aside className="space-y-4">
        <div className={`${panel} p-4`}>
          <h3 className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.sectorInvite.getTitle`)}</h3>
          <p className={`mt-1 text-xs ${muted}`}>{t(`${K}.sectorInvite.getLead`)}</p>
          <Note tone="ok" className="mt-3 font-semibold">{t(`${K}.sectorInvite.getSummary`, { people: summary.recipients, sectors: summary.sectors, features: summary.features })}</Note>
          {summary.perSector.map((p) => (
            <div key={p.key} className="mt-3">
              <h4 className="text-sm font-bold text-gray-900 dark:text-white">{sectorName(p.key)}</h4>
              <p className={`text-xs ${muted}`}>
                {p.included.length ? p.included.map(featureName).join(', ') : t(`${K}.sectorInvite.noneOpen`)}
              </p>
              {p.leftOut.length ? (
                <Note tone="warn" className="mt-2 text-xs">
                  <b>{t(`${K}.sectorInvite.leftOut`, { count: p.leftOut.length })}</b> {p.leftOut.map(featureName).join(', ')}
                </Note>
              ) : null}
            </div>
          ))}
          <p className={`mt-3 text-xs ${muted}`}>{t(`${K}.sectorInvite.later`)}</p>
        </div>
        <div className={`${panel} p-4`}>
          <h3 className="text-sm font-bold text-gray-900 dark:text-white">{t(`${K}.sectorInvite.recent`)}</h3>
          {recent.length ? (
            <table className="mt-2 w-full text-[12.5px]">
              <thead><tr className="text-[11px] text-fg-gray-muted"><th className="py-1 text-start">{t(`${K}.sectorInvite.colWhen`)}</th><th className="py-1 text-start">{t(`${K}.sectorInvite.colEmail`)}</th><th className="py-1 text-start">{t(`${K}.sectorInvite.colSectors`)}</th><th className="py-1 text-start">{t(`${K}.sectorInvite.colStatus`)}</th></tr></thead>
              <tbody>
                {recent.slice(0, 6).map((i) => (
                  <tr key={i.id} className="border-t border-gray-200 align-top dark:border-gray-800">
                    <td className="whitespace-nowrap py-1.5 pe-2 text-gray-700 dark:text-gray-300">{formatDate(i.created_at, language)}</td>
                    <td className="py-1.5 pe-2 text-gray-800 dark:text-gray-200" dir="ltr">{i.email || '—'}</td>
                    <td className="py-1.5 pe-2 text-gray-700 dark:text-gray-300">{(i.sector_keys || []).map(sectorName).join(', ')}</td>
                    <td className="py-1.5">
                      <span className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300">{t(`${K}.invites.status.${i.status}`, { defaultValue: i.status })}</span>
                      {onRevoke && i.status !== 'revoked' ? (
                        <button type="button" className="text-[11px] font-semibold text-red-700 hover:underline dark:text-red-300" onClick={() => onRevoke(i)}>{t(`${K}.invites.revoke`)}</button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className={`mt-2 text-xs ${muted}`}>{t(`${K}.invites.none`)}</p>}
        </div>
      </aside>
    </div>
  );
}
