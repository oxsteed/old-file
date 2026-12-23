import React from 'react';
import { K } from './ui';

const SET = {
  public: 'bg-green-700 hover:bg-surf-green-800',
  pro: 'bg-violet-600 hover:bg-surf-violet-700',
  invite_only: 'bg-orange-700 hover:bg-surf-orange-800',
  off: 'bg-solid-slate hover:bg-solid-slate-hover',
};

/** Sticky bar shown while items are selected: set a level for all at once. */
export default function BulkBar({ t, count, hint, onSet, onInvite, onClear, testId = 'bulk-bar' }) {
  if (!count) return null;
  return (
    <div
      data-surface="inverse" className="sticky bottom-4 z-30 mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-surf-hex-16213e px-4 py-3 text-on-solid shadow-[0_12px_32px_rgba(15,23,42,0.28)] ring-1 ring-veil/10"
      role="region"
      aria-label={t(`${K}.bulk.label`)}
      data-testid={testId}
    >
      <span className="grid h-[18px] w-[18px] place-items-center rounded bg-orange-700 text-[11px] font-extrabold" aria-hidden="true">✓</span>
      <span className="whitespace-nowrap text-sm font-extrabold">{t(`${K}.bulk.selected`, { count })}</span>
      {hint ? <span className="hidden text-xs text-[rgba(255,255,255,0.75)] md:inline">{hint}</span> : null}
      <div className="ms-auto flex flex-wrap items-center gap-2">
        {['public', 'pro', 'invite_only', 'off'].map((level) => (
          <button key={level} type="button" onClick={() => onSet(level)} className={`rounded-lg px-3 py-1.5 text-xs font-bold text-on-solid ${SET[level]}`}>
            {t(`${K}.bulk.set.${level}`)}
          </button>
        ))}
        {onInvite ? (
          <button type="button" onClick={onInvite} className="rounded-lg border border-veil/30 px-3 py-1.5 text-xs font-bold text-on-solid hover:bg-veil/10">
            {t(`${K}.bulk.invite`)}
          </button>
        ) : null}
        <button type="button" onClick={onClear} className="rounded-lg border border-veil/30 bg-transparent px-3 py-1.5 text-xs font-bold text-on-solid hover:bg-veil/10">
          {t(`${K}.bulk.clear`)}
        </button>
      </div>
    </div>
  );
}
