import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { fetchAccessSector, fetchSectorInvites } from '../../../api/accessControl';
import { formatDate } from '../../lib/accessControlModel';
import { selectionState, toggleAll, toggleKey } from '../../lib/sectorModel';
import BulkBar from './BulkBar';
import SectionLoadError from '../../../components/SectionLoadError';
import {
  Check, K, LEVEL_CHIP, LevelSegment, Note, Tag, btnGhost, btnSolid, kicker, muted, panel,
} from './ui';

const licenseLocked = (f) => f.requiresLicense && f.license?.status !== 'valid' && f.license?.status !== 'expiring_soon';

/**
 * One sector end to end: its own level, every feature inside it (select
 * several and set them together), who was invited and the change history.
 */
export default function SectorDetail({
  t, sectorKey, refreshToken, starterKeys = [], language, sectorName, sectorSub, featureName, onBack, onBulk, onInvite,
}) {
  const [detail, setDetail] = useState(null);
  const [invites, setInvites] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  // D-3133: detail and invites settle on their own; failure is named
  // with exact retry, stale rows stay, level/invite actions block
  // while their state is unknown. A sector switch clears wrong-context
  // rows before refetching.
  const [sectionErrors, setSectionErrors] = useState({});
  const markSectionError = (name) => setSectionErrors((e) => ({ ...e, [name]: true }));
  const clearSectionError = (name) => setSectionErrors((e) => ({ ...e, [name]: false }));
  const loadDetail = useCallback(async () => {
    try {
      setDetail(await fetchAccessSector(sectorKey));
      clearSectionError('detail');
    } catch { markSectionError('detail'); }
  }, [sectorKey]);
  const loadInvites = useCallback(async () => {
    try {
      const inv = await fetchSectorInvites({ sector: sectorKey });
      setInvites(inv?.invites || []);
      clearSectionError('invites');
    } catch { markSectionError('invites'); }
  }, [sectorKey]);
  const loadedSectorRef = useRef(null);
  useEffect(() => {
    if (loadedSectorRef.current !== sectorKey) {
      loadedSectorRef.current = sectorKey;
      setDetail(null);
      setInvites([]);
      setSelected(new Set());
      setSectionErrors({});
    }
    loadDetail(); loadInvites();
  }, [loadDetail, loadInvites, refreshToken, sectorKey]);

  const s = detail?.sector;
  const features = s?.features || [];
  const keys = useMemo(() => features.map((f) => f.key), [features]);
  const openKeys = useMemo(() => features.filter((f) => f.featureLevel === 'public' || f.featureLevel === 'pro').map((f) => f.key), [features]);
  const licensed = features.filter((f) => f.requiresLicense);
  const pending = s?.pendingChange;
  const pendingFeatures = features.filter((f) => f.pendingChange);
  const firstPending = pending || pendingFeatures[0]?.pendingChange;

  if (!s) return sectionErrors.detail
    ? <SectionLoadError compact onRetry={loadDetail} />
    : <p className={`text-sm ${muted}`}>{t(`${K}.loading`)}</p>;

  const levelCount = (l) => features.filter((f) => f.effectiveLevel === l).length;
  const featureSummary = ['public', 'pro', 'invite_only', 'off']
    .filter((l) => levelCount(l))
    .map((l) => t(`${K}.sectors.featureCount.${l}`, { count: levelCount(l) }))
    .join(' · ');

  function bulk(levelTo) {
    if (sectionErrors.detail) return;
    const chosen = features.filter((f) => selected.has(f.key));
    const levels = new Set(chosen.map((f) => f.level));
    onBulk({ kind: 'feature', keys: [...selected], level: levelTo, fromLevel: levels.size === 1 ? [...levels][0] : null, onApplied: () => setSelected(new Set()) });
  }

  return (
    <section className="space-y-5" data-testid="sector-detail">
      {sectionErrors.detail && <SectionLoadError compact onRetry={loadDetail} />}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className={`text-xs ${muted}`}>
            {t(`${K}.detail.crumb`)} · <b className="text-orange-800 dark:text-orange-300">{t(`${K}.title`)}</b> · {sectorName(s.key)}
          </p>
          <p className={`${kicker} mt-2`}>{t(`${K}.detail.kicker`)}</p>
          <h2 className="mt-1 text-[28px] font-bold leading-tight tracking-tight text-gray-900 dark:text-white">{sectorName(s.key)}</h2>
          <p className={`mt-1 max-w-3xl text-sm ${muted}`}>
            {sectorSub(s.key)}. {t(`${K}.detail.lead`, { level: t(`accessControl.level.${s.level}`), count: licensed.length })}
          </p>
        </div>
        <button type="button" className={btnGhost} onClick={onBack}>{t(`${K}.detail.back`)}</button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className={`${panel} p-4`}>
          <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">{t(`${K}.detail.sectorAccess`)}</p>
          <div className="mt-2">
            <LevelSegment t={t} value={s.level} disabled={s.staffOnly || Boolean(pending) || sectionErrors.detail} onChange={(l) => onBulk({ kind: 'sector', keys: [s.key], level: l, fromLevel: s.level })} testId="sector-level" />
          </div>
          <p className={`mt-2 text-xs ${muted}`}>{starterKeys.includes(s.key) ? t(`${K}.detail.inStarter`) : t(`${K}.detail.notInStarter`)}</p>
        </div>
        <div className={`${panel} p-4`}>
          <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">{t(`${K}.detail.features`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{features.length}</p>
          <p className={`text-xs ${muted}`}>{featureSummary || '—'}</p>
        </div>
        <div className={`${panel} p-4`}>
          <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">{t(`${K}.detail.invited`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{s.counts.grants}</p>
          <p className={`text-xs ${muted}`}>{t(`${K}.detail.invitedHint`)}</p>
        </div>
        <div className={`${panel} p-4`}>
          <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">{t(`${K}.detail.pending`)}</p>
          <p className="mt-1 text-2xl font-extrabold text-gray-900 dark:text-white">{(pending ? 1 : 0) + pendingFeatures.length}</p>
          <p className={`text-xs ${muted}`}>
            {firstPending
              ? `${pending ? '' : `${featureName(pendingFeatures[0].key)}: `}${t(`${K}.detail.pendingHint`, { from: t(`accessControl.level.${firstPending.fromLevel}`), to: t(`accessControl.level.${firstPending.toLevel}`) })}`
              : t(`${K}.detail.nonePending`)}
          </p>
        </div>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[1fr_360px]">
        <div>
          <div className="mb-2 flex flex-wrap items-end justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-gray-900 dark:text-white">{t(`${K}.detail.featuresIn`)} <Tag tone="solid">{t(`${K}.new`)}</Tag></h3>
              <p className={`text-xs ${muted}`}>{t(`${K}.detail.featuresHint`)}</p>
            </div>
            <button type="button" className={btnGhost} disabled={!openKeys.length} onClick={() => setSelected(new Set(openKeys))}>{t(`${K}.detail.selectOpen`)}</button>
          </div>
          <div className={`${panel} overflow-x-auto`}>
            <table className="w-full min-w-[640px] text-[13px]">
              <thead>
                <tr className="border-b border-gray-200 text-[11.5px] font-bold text-fg-gray dark:border-gray-800 dark:text-gray-400">
                  <th className="w-10 px-3 py-2 text-start"><Check state={selectionState(selected, keys)} onChange={() => setSelected(toggleAll(selected, keys))} label={t(`${K}.sectors.selectAll`)} /></th>
                  <th className="px-2 py-2 text-start">{t(`${K}.detail.col.feature`)}</th>
                  <th className="px-2 py-2 text-start">{t(`${K}.sectors.col.access`)}</th>
                  <th className="px-2 py-2 text-start">{t(`${K}.detail.col.license`)}</th>
                  <th className="px-2 py-2 text-start">{t(`${K}.detail.col.lastChange`)}</th>
                </tr>
              </thead>
              <tbody>
                {!features.length ? <tr><td colSpan={5} className={`px-3 py-4 text-sm ${muted}`}>{t(`${K}.sectors.noFeatures`)}</td></tr> : null}
                {features.map((f) => {
                  const isSel = selected.has(f.key);
                  const locked = licenseLocked(f);
                  return (
                    <tr key={f.key} className={`border-t border-gray-200 dark:border-gray-800 ${isSel ? 'bg-orange-50 shadow-[inset_3px_0_0_#c2410c] dark:bg-orange-500/10 rtl:shadow-[inset_-3px_0_0_#c2410c]' : ''}`}>
                      <td className="px-3 py-2.5"><Check state={isSel} onChange={() => setSelected(toggleKey(selected, f.key))} label={featureName(f.key)} /></td>
                      <td className="px-2 py-2.5">
                        <span className="font-bold text-gray-900 dark:text-white">{featureName(f.key)}{locked ? <Lock className="ms-1 inline h-3 w-3" aria-hidden="true" /> : null}</span>
                        <code dir="ltr" className="mt-0.5 block w-fit rounded bg-slate-100 px-1.5 text-[11px] text-fg-slate dark:bg-white/5 dark:text-slate-300">{f.key}</code>
                        {locked ? <span className={`mt-1 block text-xs ${muted}`}>{t(`${K}.detail.lockedLine`)}</span> : null}
                        {f.effectiveLevel !== f.featureLevel ? <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${LEVEL_CHIP[f.effectiveLevel]}`}>{t(`${K}.effective`, { level: t(`accessControl.level.${f.effectiveLevel}`) })}</span> : null}
                      </td>
                      <td className="px-2 py-2.5">
                        <LevelSegment
                          t={t}
                          size="xs"
                          value={f.level}
                          lockedLevels={locked ? ['public', 'pro'] : []}
                          disabled={Boolean(f.pendingChange) || sectionErrors.detail}
                          label={t(`${K}.sectors.accessFor`, { name: featureName(f.key) })}
                          onChange={(l) => onBulk({ kind: 'feature', keys: [f.key], level: l, fromLevel: f.level })}
                        />
                      </td>
                      <td className="px-2 py-2.5"><LicenseState f={f} t={t} /></td>
                      <td className={`px-2 py-2.5 text-xs ${muted}`}>
                        {f.updatedAt ? formatDate(f.updatedAt, language) : t(`${K}.detail.systemDefault`)}
                        {f.pendingChange ? <span className="mt-0.5 block font-semibold text-yellow-800 dark:text-yellow-300">{t(`${K}.detail.pendingHint`, { from: t(`accessControl.level.${f.pendingChange.fromLevel}`), to: t(`accessControl.level.${f.pendingChange.toLevel}`) })}</span> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <aside className="space-y-4">
          <div className={`${panel} p-4`}>
            <p className={kicker}>{t(`${K}.detail.selectedSector`)}</p>
            <h3 className="mt-1 text-base font-bold text-gray-900 dark:text-white">{sectorName(s.key)}</h3>
            <div className="mt-2"><LevelSegment t={t} value={s.level} disabled={s.staffOnly || Boolean(pending) || sectionErrors.detail} onChange={(l) => onBulk({ kind: 'sector', keys: [s.key], level: l, fromLevel: s.level })} /></div>
            {licensed.length ? <Note tone="warn" className="mt-3">{t(`${K}.detail.licensedNote`, { count: licensed.length })}</Note> : null}
            <div className="mt-4 flex items-center justify-between">
              <h4 className="text-sm font-bold text-gray-900 dark:text-white">{t(`${K}.detail.invites`)}</h4>
              <button type="button" className={btnSolid} disabled={s.level === 'off' || s.staffOnly || sectionErrors.invites || sectionErrors.detail} onClick={() => onInvite([s.key])}>{t(`${K}.detail.inviteUsers`)}</button>
            </div>
            {sectionErrors.invites && <div className="mt-2"><SectionLoadError compact onRetry={loadInvites} /></div>}
            {invites.length ? (
              <table className="mt-2 w-full text-[12.5px]">
                <thead><tr className="text-[11px] text-fg-gray-muted"><th className="py-1 text-start">{t(`${K}.sectorInvite.colEmail`)}</th><th className="py-1 text-start">{t(`${K}.sectorInvite.colStatus`)}</th></tr></thead>
                <tbody>
                  {invites.slice(0, 6).map((i) => (
                    <tr key={i.id} className="border-t border-gray-200 dark:border-gray-800">
                      <td className="py-1.5 text-gray-800 dark:text-gray-200" dir="ltr">{i.email || '—'}</td>
                      <td className="py-1.5"><span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${i.status === 'redeemed' ? LEVEL_CHIP.public : i.status === 'sent' ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300' : LEVEL_CHIP.off}`}>{t(`${K}.invites.status.${i.status}`, { defaultValue: i.status })}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : !sectionErrors.invites ? <p className={`mt-2 text-xs ${muted}`}>{t(`${K}.detail.noInvites`)}</p> : null}
            <p className={`mt-3 text-xs ${muted}`}>{t(`${K}.detail.inviteNote`)}</p>
          </div>
          <div className={`${panel} p-4`}>
            <h4 className="text-sm font-bold text-gray-900 dark:text-white">{t(`${K}.detail.history`)}</h4>
            {(detail.history || []).length ? (
              <ol className="ms-1.5 mt-3 space-y-3 border-s-2 border-gray-200 ps-4 dark:border-gray-800">
                {detail.history.slice(0, 8).map((h) => (
                  <li key={h.id} className="relative text-xs">
                    <span className="absolute -start-[23px] top-1 h-2.5 w-2.5 rounded-full bg-orange-700" aria-hidden="true" />
                    <b className="text-gray-900 dark:text-white">{t(`${K}.detail.historyLine`, { from: t(`accessControl.level.${h.from_level}`), to: t(`accessControl.level.${h.to_level}`) })}</b>
                    <span className={`block ${muted}`}>{[h.requested_by_name, formatDate(h.created_at, language), t(`${K}.detail.status.${h.status}`, { defaultValue: h.status })].filter(Boolean).join(' · ')}</span>
                  </li>
                ))}
              </ol>
            ) : <p className={`mt-2 text-xs ${muted}`}>{t(`${K}.detail.noHistory`)}</p>}
          </div>
        </aside>
      </div>

      <BulkBar t={t} count={sectionErrors.detail ? 0 : selected.size} hint={t(`${K}.bulk.featureHint`)} onSet={bulk} onClear={() => setSelected(new Set())} testId="feature-bulk-bar" />
    </section>
  );
}

function LicenseState({ f, t }) {
  if (!f.requiresLicense) return <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${LEVEL_CHIP.off}`}>{t(`${K}.detail.notRequired`)}</span>;
  const status = f.license?.status || 'missing';
  const style = status === 'valid' ? LEVEL_CHIP.public
    : status === 'expiring_soon' ? 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
      : 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300';
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${style}`}>{t(`${K}.license.${status}`)}</span>;
}
