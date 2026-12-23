import React from 'react';

export const lenderInputClassName = 'w-full rounded-lg border border-line-gray-600 bg-surf-gray-800 px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none';
export const lenderButtonClassName = 'rounded-lg bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid hover:bg-solid-orange-hover disabled:opacity-85';

export function LenderNotice({ tone = 'info', children }) {
  const styles = {
    info: 'border-line-sky-500/75 bg-sky-500/10 text-fg-sky-strong',
    warn: 'border-line-amber-500/75 bg-amber-500/10 text-fg-amber-strong',
  };
  return (
    <div className={`rounded-2xl border p-4 text-sm leading-relaxed ${styles[tone] || styles.info}`} role="note">
      {children}
    </div>
  );
}

export function formatUsdCents(cents) {
  const n = Number(cents || 0);
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(n / 100);
}