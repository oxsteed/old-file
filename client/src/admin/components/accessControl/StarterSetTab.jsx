import React, { useEffect, useMemo, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { saveStarterSet } from '../../../api/accessControl';
import { sameKeys, starterBuckets } from '../../lib/sectorModel';
import { validReason } from '../../lib/accessControlModel';
import SectorIcon from '../../../components/featureAccess/SectorIcon';
import { OxSteedIcon } from '../../../components/OxSteedIcon';
import {
  K, Note, Switch, Tag, btnGhost, btnSolid, errorText, input, muted, panel,
} from './ui';

/**
 * Starter set: which Public sectors a brand-new account sees first. Only
 * Public sectors can be in the set. Shows a live preview of the new-user nav
 * and home.
 */
const NOT_ELIGIBLE_PREVIEW = 4;

export default function StarterSetTab({ t, data, sectorName, sectorSub, onSaved }) {
  const starter = data?.starter;
  const [keys, setKeys] = useState(() => starter?.sectorKeys || []);
  const [days, setDays] = useState(() => starter?.newUserDays || 30);
  const [enabled, setEnabled] = useState(() => starter?.enabled !== false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [showAllIneligible, setShowAllIneligible] = useState(false);

  useEffect(() => {
    if (!starter) return;
    setKeys(starter.sectorKeys || []);
    setDays(starter.newUserDays || 30);
    setEnabled(starter.enabled !== false);
  }, [starter]);

  const sectors = data?.sectors || [];
  const buckets = useMemo(() => starterBuckets(sectors, keys), [sectors, keys]);
  const dirty = starter && (!sameKeys(keys, starter.sectorKeys || []) || Number(days) !== starter.newUserDays || enabled !== (starter.enabled !== false));
  const recommended = starter?.recommended || [];
  const toggle = (key, on) => setKeys((prev) => (on ? [...new Set([...prev, key])] : prev.filter((k) => k !== key)));
  const navSectors = buckets.inSet.filter((s) => (s.clientRoutes || []).length).slice(0, 4);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await saveStarterSet({ enabled, sectorKeys: keys, newUserDays: Number(days), reason: reason.trim() });
      setAsking(false);
      setReason('');
      onSaved?.();
    } catch (err) {
      setError(errorText(t, err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4" data-testid="starter-tab">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className={`max-w-3xl text-sm ${muted}`}>{t(`${K}.starter.lead`)}</p>
        <div className="flex gap-2">
          <button type="button" className={btnGhost} onClick={() => setKeys(recommended.filter((k) => sectors.find((s) => s.key === k)?.level === 'public'))}>{t(`${K}.starter.reset`)}</button>
          <button type="button" className={btnSolid} disabled={!dirty} onClick={() => setAsking(true)} data-testid="starter-save">{t(`${K}.starter.save`)}</button>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[1fr_380px]">
        <div className="space-y-4">
          <Note tone="info">{t(`${K}.starter.onlyPublic`)} <Tag tone="solid">{t(`${K}.new`)}</Tag></Note>

          <div className={`${panel} p-4`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.starter.inSet`, { count: buckets.inSet.length })}</h3>
                <p className={`text-xs ${muted}`}>{t(`${K}.starter.inSetHint`)}</p>
              </div>
              <label className="flex items-center gap-2 text-xs font-semibold text-gray-800 dark:text-gray-200">
                <Switch on={enabled} onChange={setEnabled} label={t(`${K}.starter.enabled`)} />
                {t(`${K}.starter.enabled`)}
              </label>
            </div>
            <ul className="mt-3 divide-y divide-gray-200 dark:divide-gray-800">
              {buckets.inSet.map((s) => (
                <li key={s.key} className="flex items-center gap-3 py-2">
                  <Switch on onChange={(on) => toggle(s.key, on)} label={sectorName(s.key)} />
                  <span className="flex-1">
                    <b className="block text-[13px] text-gray-900 dark:text-white">{sectorName(s.key)}</b>
                    <span className={`text-xs ${muted}`}>{sectorSub(s.key)}</span>
                  </span>
                  <Tag>{t(`${K}.sectors.starterTag`)}</Tag>
                </li>
              ))}
              {!buckets.inSet.length ? <li className={`py-2 text-xs ${muted}`}>{t(`${K}.starter.emptySet`)}</li> : null}
            </ul>
          </div>

          <div className={`${panel} p-4`}>
            <h3 className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.starter.publicOther`)}</h3>
            <p className={`text-xs ${muted}`}>{t(`${K}.starter.publicOtherHint`)}</p>
            <ul className="mt-3 divide-y divide-gray-200 dark:divide-gray-800">
              {buckets.publicOther.map((s) => (
                <li key={s.key} className="flex items-center gap-3 py-2">
                  <Switch on={false} onChange={(on) => toggle(s.key, on)} label={sectorName(s.key)} />
                  <span className="flex-1">
                    <b className="block text-[13px] text-gray-900 dark:text-white">{sectorName(s.key)}</b>
                    <span className={`text-xs ${muted}`}>{sectorSub(s.key)}</span>
                  </span>
                  <span className={`text-xs ${muted}`}>{t(`${K}.starter.hidden`)}</span>
                </li>
              ))}
              {!buckets.publicOther.length ? <li className={`py-2 text-xs ${muted}`}>—</li> : null}
            </ul>
          </div>

          <div className={`${panel} p-4`}>
            <h3 className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.starter.notEligible`)}</h3>
            <p className={`text-xs ${muted}`}>{t(`${K}.starter.notEligibleHint`)}</p>
            <ul className="mt-3 divide-y divide-gray-200 dark:divide-gray-800">
              {(showAllIneligible ? buckets.notEligible : buckets.notEligible.slice(0, NOT_ELIGIBLE_PREVIEW)).map((s) => (
                <li key={s.key} className="flex items-center gap-3 py-2 opacity-70">
                  <Switch on={false} disabled label={sectorName(s.key)} />
                  <span className="flex-1">
                    <b className="block text-[13px] text-gray-900 dark:text-white">{sectorName(s.key)}</b>
                    <span className={`text-xs ${muted}`}>{t(`${K}.starter.why.${s.level}`)}</span>
                  </span>
                </li>
              ))}
              {!buckets.notEligible.length ? <li className={`py-2 text-xs ${muted}`}>—</li> : null}
            </ul>
            {buckets.notEligible.length > NOT_ELIGIBLE_PREVIEW ? (
              <button type="button" className="mt-2 text-xs font-semibold text-orange-800 underline-offset-2 hover:underline dark:text-orange-300" aria-expanded={showAllIneligible} onClick={() => setShowAllIneligible((v) => !v)}>
                {showAllIneligible ? t(`${K}.starter.showFewer`) : t(`${K}.starter.showMore`, { count: buckets.notEligible.length - NOT_ELIGIBLE_PREVIEW })}
              </button>
            ) : null}
            <p className={`mt-2 text-xs ${muted}`}>{t(`${K}.starter.staffNever`)}</p>
          </div>
        </div>

        <aside className="space-y-4">
          <div className={`${panel} p-4`}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.starter.previewTitle`)}</h3>
              <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-bold text-green-800 dark:bg-green-500/15 dark:text-green-300">{t(`${K}.starter.previewBadge`)}</span>
            </div>
            <p className={`mt-1 text-xs ${muted}`}>{t(`${K}.starter.previewLead`)}</p>
            <div className="mt-3 overflow-hidden rounded-2xl border border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-white/[0.03]" data-testid="starter-preview">
              <div className="flex items-center gap-3 overflow-hidden border-b border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-gray-700 dark:border-gray-800 dark:bg-[#111318] dark:text-gray-300">
                <OxSteedIcon size={18} />
                <span className="text-orange-800 dark:text-orange-300">{t('accessControl.home.navHome')}</span>
                {navSectors.map((s) => <span key={s.key} className="whitespace-nowrap">{t(`accessControl.sectorNav.${s.key}`)}</span>)}
              </div>
              <div className="p-3">
                <p className="text-[11px] font-extrabold uppercase tracking-wide text-fg-gray dark:text-gray-400">{t('accessControl.home.navHome')}</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  {navSectors.map((s) => (
                    <div key={s.key} className="flex items-start gap-2 rounded-xl border border-gray-200 bg-white p-2.5 dark:border-gray-800 dark:bg-[#111318]">
                      <SectorIcon sectorKey={s.key} size="sm" />
                      <span>
                        <b className="block text-xs text-gray-900 dark:text-white">{t(`accessControl.sectorNav.${s.key}`)}</b>
                        <span className={`line-clamp-2 text-[11px] ${muted}`}>{t(`accessControl.sectorCard.${s.key}`)}</span>
                      </span>
                    </div>
                  ))}
                  <div className="col-span-2 flex items-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white/60 p-2.5 dark:border-gray-700 dark:bg-transparent">
                    <span className="grid h-7 w-7 place-items-center rounded-lg bg-slate-100 text-fg-slate dark:bg-white/5 dark:text-slate-300"><Sparkles className="h-3.5 w-3.5" aria-hidden="true" /></span>
                    <span>
                      <b className="block text-xs text-gray-900 dark:text-white">{t('accessControl.home.moreTitle')}</b>
                      <span className={`text-[11px] ${muted}`}>{t('accessControl.home.moreBody')}</span>
                    </span>
                  </div>
                </div>
              </div>
            </div>
            <label htmlFor="starter-days" className="mt-4 block text-[13px] font-semibold text-gray-900 dark:text-white">{t(`${K}.starter.days`)}</label>
            <input id="starter-days" type="number" min={1} max={365} value={days} onChange={(e) => setDays(e.target.value)} className={`mt-1 ${input} w-28`} />
            <p className={`mt-1 text-xs ${muted}`}>{t(`${K}.starter.daysHint`)}</p>
          </div>
        </aside>
      </div>

      {asking ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-surf-slate-900/45 p-4" role="dialog" aria-modal="true" aria-labelledby="starter-save-title">
          <div className={`${panel} w-full max-w-md p-5 shadow-xl`}>
            <h2 id="starter-save-title" className="text-lg font-bold text-gray-900 dark:text-white">{t(`${K}.starter.saveTitle`)}</h2>
            <p className={`mt-1 text-sm ${muted}`}>{t(`${K}.starter.saveBody`, { count: keys.length, days })}</p>
            <label htmlFor="starter-reason" className="mt-4 block text-xs font-semibold text-gray-800 dark:text-gray-200">{t(`${K}.confirm.reason`)}</label>
            <textarea id="starter-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} className={`mt-1 ${input}`} placeholder={t(`${K}.confirm.reasonPlaceholder`)} />
            {error ? <p role="alert" className="mt-2 rounded-lg bg-red-500/10 p-2 text-sm text-red-700 dark:text-red-300">{error}</p> : null}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className={btnGhost} onClick={() => setAsking(false)}>{t(`${K}.confirm.cancel`)}</button>
              <button type="button" className={btnSolid} disabled={busy || !validReason(reason)} onClick={save}>{t(`${K}.starter.save`)}</button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
