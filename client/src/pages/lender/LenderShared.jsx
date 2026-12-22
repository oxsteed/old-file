import React from 'react';

export const lenderInputClassName = 'w-full rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 text-sm text-white placeholder:text-gray-500 focus:border-orange-500 focus:outline-none';
export const lenderButtonClassName = 'rounded-lg bg-orange-500 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-600 disabled:opacity-50';

export function LenderNotice({ tone = 'info', children }) {
  const styles = {
    info: 'border-sky-500/40 bg-sky-500/10 text-fg-sky-strong',
    warn: 'border-amber-500/40 bg-amber-500/10 text-fg-amber-strong',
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