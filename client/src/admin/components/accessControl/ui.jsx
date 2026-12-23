import React from 'react';
import { Lock } from 'lucide-react';

// Shared look for the Access control center sector screens (matches the
// approved mockups: green Public, violet Pro, orange Invite only, slate Off).

export const K = 'accessControl.admin';
export const panel = 'rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-[#111318]';
export const input = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none focus:ring-2 focus:ring-line-orange-500/65 dark:border-gray-700 dark:bg-gray-900 dark:text-white';
export const btnSolid = 'rounded-lg bg-solid-orange px-3.5 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85';
export const btnGhost = 'rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm font-semibold text-gray-900 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-85 dark:border-gray-700 dark:bg-transparent dark:text-white dark:hover:bg-white/5';
export const btnDanger = 'rounded-lg border border-line-red-300 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-85 dark:border-red-500/50 dark:bg-transparent dark:text-red-300';
export const muted = 'text-fg-gray dark:text-gray-400';
export const kicker = 'text-[11px] font-extrabold uppercase tracking-[0.12em] text-orange-800 dark:text-orange-300';

export const LEVEL_ON = {
  public: 'bg-solid-green text-on-solid',
  pro: 'bg-solid-violet text-on-solid',
  invite_only: 'bg-solid-orange text-on-solid',
  off: 'bg-solid-slate text-on-solid',
};
export const LEVEL_CHIP = {
  public: 'bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300',
  pro: 'bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
  invite_only: 'bg-orange-100 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300',
  off: 'bg-slate-200 text-slate-700 dark:bg-slate-500/20 dark:text-slate-300',
  locked: 'bg-slate-100 text-fg-slate dark:bg-slate-500/15 dark:text-slate-300',
};
const BAR = { public: 'bg-green-700', pro: 'bg-violet-600', invite_only: 'bg-orange-700', off: 'bg-slate-400' };
export const LEVELS = ['public', 'pro', 'invite_only', 'off'];

/** Segmented Public | Pro | Invite only | Off control. */
export function LevelSegment({ value, onChange, t, lockedLevels = [], disabled = false, label, size = 'sm', testId }) {
  return (
    <div
      className="inline-flex shrink-0 overflow-hidden whitespace-nowrap rounded-lg border border-gray-300 bg-white dark:border-gray-700 dark:bg-transparent"
      role="radiogroup"
      aria-label={label || t(`${K}.levelLabel`)}
      data-testid={testId}
    >
      {LEVELS.map((level) => {
        const locked = lockedLevels.includes(level);
        const active = value === level;
        return (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled || locked}
            title={locked ? t(`${K}.lockedTooltip`) : undefined}
            onClick={() => !active && onChange?.(level)}
            className={`flex items-center gap-1 border-s border-gray-300 font-bold first:border-s-0 dark:border-gray-700 ${size === 'xs' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-xs'} ${active ? LEVEL_ON[level] : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-white/5'} ${locked ? 'cursor-not-allowed bg-slate-100 text-fg-slate-muted hover:bg-slate-100 dark:bg-white/5 dark:text-slate-400' : ''} ${disabled && !locked ? 'cursor-not-allowed opacity-60' : ''}`}
          >
            {locked ? <Lock className="h-3 w-3" aria-hidden="true" /> : null}
            {t(`accessControl.level.${level}`)}
          </button>
        );
      })}
    </div>
  );
}

/** Checkbox with a mixed state for select-all. */
export function Check({ state = 'none', onChange, label, disabled = false }) {
  const ref = React.useRef(null);
  React.useEffect(() => { if (ref.current) ref.current.indeterminate = state === 'some'; }, [state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={state === 'all' || state === true}
      onChange={onChange}
      disabled={disabled}
      aria-label={label}
      className="h-[18px] w-[18px] shrink-0 cursor-pointer rounded border-2 border-slate-400 accent-orange-700 disabled:cursor-not-allowed disabled:opacity-85"
    />
  );
}

/** Mini bar + chips for features by level. */
export function LevelMiniBar({ counts, t }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="flex h-1.5 w-[88px] overflow-hidden rounded-full bg-gray-200 dark:bg-gray-800" aria-hidden="true">
        {/* One equal-width segment per feature keeps the bar proportional without inline styles. */}
        {LEVELS.flatMap((l) => Array.from({ length: counts[l] || 0 }, (_, i) => <i key={`${l}-${i}`} className={`block h-full flex-1 ${BAR[l]}`} />))}
      </span>
      {LEVELS.map((l) => (counts[l] ? (
        <b key={l} className={`rounded-full px-1.5 py-px text-[11px] font-bold ${LEVEL_CHIP[l]}`}>{t(`${K}.sectors.featureCount.${l}`, { count: counts[l] })}</b>
      ) : null))}
      {counts.locked ? (
        <b className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-px text-[11px] font-bold ${LEVEL_CHIP.locked}`} title={t(`${K}.sectors.lockedHint`)}>
          <Lock className="h-2.5 w-2.5" aria-hidden="true" />{counts.locked}
        </b>
      ) : null}
    </div>
  );
}

export function Tag({ children, tone = 'orange' }) {
  const tones = {
    orange: 'border-line-orange-300 bg-orange-50 text-orange-800 dark:border-orange-500/40 dark:bg-orange-500/10 dark:text-orange-300',
    slate: 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-600 dark:bg-slate-500/15 dark:text-slate-300',
    solid: 'border-orange-700 bg-solid-orange text-on-solid',
  };
  return <span className={`ms-1.5 inline-block rounded-full border px-1.5 py-px align-middle text-[10px] font-extrabold uppercase tracking-wide ${tones[tone]}`}>{children}</span>;
}

export function Note({ tone = 'info', children, className = '' }) {
  const tones = {
    info: 'border-line-sky-300 bg-sky-50 text-sky-900 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-200',
    warn: 'border-line-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200',
    ok: 'border-line-green-300 bg-green-50 text-green-900 dark:border-green-500/40 dark:bg-green-500/10 dark:text-green-200',
  };
  return <div className={`rounded-xl border px-3.5 py-2.5 text-[13px] ${tones[tone]} ${className}`}>{children}</div>;
}

export function errorText(t, err) {
  const code = err?.response?.data?.code;
  return code ? t(`${K}.errors.${code}`, { defaultValue: err?.response?.data?.error || t(`${K}.errors.generic`) }) : t(`${K}.errors.generic`);
}

export function Switch({ on, onChange, disabled = false, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(on)}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange?.(!on)}
      className={`relative inline-block h-[22px] w-9 shrink-0 rounded-full transition ${on ? 'bg-green-700' : 'bg-slate-300 dark:bg-slate-600'} disabled:cursor-not-allowed disabled:opacity-85`}
    >
      <span className={`absolute top-[3px] h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'start-[17px]' : 'start-[3px]'}`} />
    </button>
  );
}
