// Display-only helpers: preserve exact cents even when a loaded aggregate
// exceeds Number.MAX_SAFE_INTEGER. Never use these to calculate settlements.
export function parseMinorAmount(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : null;
  if (typeof value !== 'string' || !/^-?\d+$/.test(value.trim())) return null;
  try { return BigInt(value.trim()); } catch { return null; }
}
export function parseMajorUsd(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const match = String(value).trim().match(/^(-?)(\d+)(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return (BigInt(match[2]) * 100n + BigInt((match[3] || '').padEnd(2, '0'))) * (match[1] ? -1n : 1n);
}
export function formatUsdMinor(value, language = 'en') {
  const cents = parseMinorAmount(value);
  if (cents === null) return '—';
  const magnitude = cents < 0n ? -cents : cents;
  const whole = magnitude / 100n;
  const decimal = Number(magnitude % 100n);
  const formatter = new Intl.NumberFormat(language, { style: 'currency', currency: 'USD', currencyDisplay: 'symbol', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const digits = new Intl.NumberFormat(language, { useGrouping: false, minimumIntegerDigits: 2 }).format(decimal);
  const signedWhole = cents < 0n ? (whole === 0n ? -0 : -whole) : whole;
  return formatter.formatToParts(signedWhole).map(part => part.type === 'fraction' ? digits : part.value).join('');
}
export const formatMajorUsd = (value, language) => formatUsdMinor(parseMajorUsd(value), language);
export function sumKnownMajorUsd(rows, key) {
  let total = 0n;
  for (const row of rows) {
    const cents = parseMajorUsd(row[key]);
    if (cents === null) return null;
    total += cents;
  }
  return total;
}
export function knownCount(value) {
  if (value === null || value === undefined || (typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
export function positiveId(value) {
  return typeof value !== 'boolean' && /^[1-9]\d*$/.test(String(value ?? '')) && Number.isSafeInteger(Number(value));
}
