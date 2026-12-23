import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import {
  filterSectors, groupSectors, levelCounts, selectableSectorKeys, selectionState, toggleAll, toggleKey,
} from '../../lib/sectorModel';
import BulkBar from './BulkBar';
import {
  Check, K, LevelMiniBar, LevelSegment, Note, Tag, input, muted, panel,
} from './ui';

/**
 * Sector overview: every sector with its access level, features by level,
 * invited people and starter status. Several sectors can be selected and set
 * together from the sticky bar.
 */
export default function SectorsTab({ t, data, sectorName, sectorSub, onOpen, onBulk, onInvite }) {
  const [query, setQuery] = useState('');
  const [level, setLevel] = useState('all');
  const [starter, setStarter] = useState('all');
  const [licensed, setLicensed] = useState('all');
  const [selected, setSelected] = useState(() => new Set());
  const sectors = data?.sectors || [];
  const starterKeys = data?.starter?.sectorKeys || [];
  const starterSet = useMemo(() => new Set(starterKeys), [starterKeys]);

  const filtered = useMemo(
    () => filterSectors(sectors, { query, level, starter, licensed, starterKeys, label: sectorName }),
    [sectors, query, level, starter, licensed, starterKeys, sectorName],
  );
  const groups = useMemo(() => groupSectors(filtered, starterKeys), [filtered, starterKeys]);
  const selectable = useMemo(() => selectableSectorKeys(filtered), [filtered]);
  const allState = selectionState(selected, selectable);
  const select = 'rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-[13px] font-semibold text-gray-900 dark:border-gray-700 dark:bg-gray-900 dark:text-white';

  function bulk(levelTo) {
    const keys = [...selected];
    const levels = new Set(sectors.filter((s) => selected.has(s.key)).map((s) => s.level));
    onBulk({ kind: 'sector', keys, level: levelTo, fromLevel: levels.size === 1 ? [...levels][0] : null, onApplied: () => setSelected(new Set()) });
  }

  return (
    <section className="space-y-3" data-testid="sectors-tab">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[16rem] flex-1">
          <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-fg-gray-muted" aria-hidden="true" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t(`${K}.sectors.search`)} aria-label={t(`${K}.sectors.search`)} className={`${input} ps-9`} />
        </div>
        <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label={t(`${K}.sectors.filterAccess`)} className={select}>
          <option value="all">{t(`${K}.sectors.accessAny`)}</option>
          {['public', 'pro', 'invite_only', 'off'].map((l) => <option key={l} value={l}>{t(`accessControl.level.${l}`)}</option>)}
          <option value="staff">{t(`${K}.sectors.staffOnly`)}</option>
        </select>
        <select value={starter} onChange={(e) => setStarter(e.target.value)} aria-label={t(`${K}.sectors.filterStarter`)} className={select}>
          <option value="all">{t(`${K}.sectors.starterAny`)}</option>
          <option value="yes">{t(`${K}.sectors.starterYes`)}</option>
          <option value="no">{t(`${K}.sectors.starterNo`)}</option>
        </select>
        <select value={licensed} onChange={(e) => setLicensed(e.target.value)} aria-label={t(`${K}.sectors.filterLicensed`)} className={select}>
          <option value="all">{t(`${K}.sectors.licensedAny`)}</option>
          <option value="yes">{t(`${K}.sectors.licensedYes`)}</option>
          <option value="no">{t(`${K}.sectors.licensedNo`)}</option>
        </select>
        <span className={`ms-auto text-xs ${muted}`}>{t(`${K}.sectors.count`, { count: filtered.length })}</span>
      </div>

      <Note tone="info">
        {t(`${K}.sectors.starterNote`, { count: starterKeys.length })} <Tag tone="solid">{t(`${K}.new`)}</Tag>
      </Note>

      {!data ? <p className={`text-sm ${muted}`}>{t(`${K}.loading`)}</p> : null}
      {data && !filtered.length ? <p className={`text-sm ${muted}`}>{t(`${K}.empty`)}</p> : null}

      {groups.length ? (
        <div className={`${panel} overflow-x-auto`}>
          <table className="w-full min-w-[920px] border-collapse text-[13px]">
            <thead>
              <tr className="border-b border-gray-200 text-start text-[11.5px] font-bold text-fg-gray dark:border-gray-800 dark:text-gray-400">
                <th className="w-10 px-3 py-2 text-start"><Check state={allState} onChange={() => setSelected(toggleAll(selected, selectable))} label={t(`${K}.sectors.selectAll`)} /></th>
                <th className="px-2 py-2 text-start">{t(`${K}.sectors.col.sector`)}</th>
                <th className="px-2 py-2 text-start">{t(`${K}.sectors.col.access`)}</th>
                <th className="px-2 py-2 text-start">{t(`${K}.sectors.col.features`)}</th>
                <th className="px-2 py-2 text-start">{t(`${K}.sectors.col.invited`)}</th>
                <th className="px-2 py-2 text-start">{t(`${K}.sectors.col.starter`)}</th>
              </tr>
            </thead>
            {groups.map((group) => {
              const groupKeys = selectableSectorKeys(group.items);
              return (
                <tbody key={group.key}>
                  <tr className="bg-gray-50 dark:bg-white/[0.03]">
                    <td className="px-3 py-2">
                      {groupKeys.length ? <Check state={selectionState(selected, groupKeys)} onChange={() => setSelected(toggleAll(selected, groupKeys))} label={t(`${K}.sectors.selectGroup`, { group: t(`${K}.sectors.groups.${group.key}`) })} /> : null}
                    </td>
                    <td colSpan={5} className="px-2 py-2 text-[11.5px] font-extrabold uppercase tracking-[0.06em] text-gray-700 dark:text-gray-300">
                      {t(`${K}.sectors.groups.${group.key}`)} · {group.items.length}
                    </td>
                  </tr>
                  {group.items.map((s) => {
                    const isSel = selected.has(s.key);
                    const pending = Boolean(s.pendingChange);
                    return (
                      <tr
                        key={s.key}
                        className={`border-t border-gray-200 dark:border-gray-800 ${isSel ? 'bg-orange-50 shadow-[inset_3px_0_0_#c2410c] dark:bg-orange-500/10 rtl:shadow-[inset_-3px_0_0_#c2410c]' : ''} ${pending ? 'bg-yellow-50 dark:bg-yellow-500/10' : ''}`}
                        data-testid={`sector-row-${s.key}`}
                      >
                        <td className="px-3 py-2.5 align-middle">
                          <Check state={isSel} disabled={s.staffOnly} onChange={() => setSelected(toggleKey(selected, s.key))} label={sectorName(s.key)} />
                        </td>
                        <td className="px-2 py-2.5">
                          <button type="button" onClick={() => onOpen(s.key)} className="text-start">
                            <span className="font-bold text-gray-900 hover:text-orange-700 dark:text-white dark:hover:text-orange-300">{sectorName(s.key)}</span>
                            {starterSet.has(s.key) && s.level === 'public' ? <Tag>{t(`${K}.sectors.starterTag`)}</Tag> : null}
                            {s.staffOnly ? <Tag tone="slate">{t(`${K}.sectors.staffTag`)}</Tag> : null}
                            <span className={`block text-xs ${muted}`}>{sectorSub(s.key)}</span>
                          </button>
                        </td>
                        <td className="px-2 py-2.5">
                          <LevelSegment
                            t={t}
                            value={s.level}
                            disabled={s.staffOnly || pending}
                            label={t(`${K}.sectors.accessFor`, { name: sectorName(s.key) })}
                            onChange={(l) => onBulk({ kind: 'sector', keys: [s.key], level: l, fromLevel: s.level })}
                            size="xs"
                          />
                          {pending ? <span className="mt-1 block text-[11px] font-semibold text-amber-800 dark:text-amber-300">{t(`${K}.sectors.pendingTo`, { level: t(`accessControl.level.${s.pendingChange.toLevel}`) })}</span> : null}
                        </td>
                        <td className="px-2 py-2.5">
                          {s.features.length ? <LevelMiniBar counts={levelCounts(s.features)} t={t} /> : <span className={`text-xs ${muted}`}>{t(`${K}.sectors.noFeatures`)}</span>}
                        </td>
                        <td className="px-2 py-2.5 font-bold text-gray-900 dark:text-white">{s.counts.grants || '—'}</td>
                        <td className="px-2 py-2.5 text-gray-700 dark:text-gray-300">{starterSet.has(s.key) ? t(`${K}.sectors.yes`) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        </div>
      ) : null}
      <p className={`text-xs ${muted}`}>{t(`${K}.sectors.footnote`)}</p>

      <BulkBar
        t={t}
        count={selected.size}
        hint={t(`${K}.bulk.sectorHint`)}
        onSet={bulk}
        onInvite={() => onInvite([...selected])}
        onClear={() => setSelected(new Set())}
      />
    </section>
  );
}
