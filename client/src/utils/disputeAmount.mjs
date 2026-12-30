import { normalizeCurrency, toMinor, currencyExponent } from '../shared/money.js';

// Never remove grouping, signs or unknown punctuation from a monetary input.
export function parseDisputeAmount(input, currency, locale) {
  const code = normalizeCurrency(currency);
  if (!code || typeof input !== 'string') return null;
  // ICU installations may resolve bare 'ar' to Latin digits, while an
  // Arabic keyboard supplies Arabic-Indic digits and decimal separator.
  // Explicitly choose that numbering system when the input uses it.
  const usesArabicDigits = /^ar(?:[-_]|$)/i.test(locale || '') && /[٠-٩٫]/.test(input);
  const formatter = new Intl.NumberFormat(locale || 'en', { useGrouping: false, ...(usesArabicDigits ? { numberingSystem: 'arab' } : {}) });
  const decimal = formatter.formatToParts(1.1).find(part => part.type === 'decimal')?.value || '.';
  let text = input.trim();
  for (let digit = 0; digit <= 9; digit++) {
    const local = formatter.format(digit);
    if (local !== String(digit)) text = text.split(local).join(String(digit));
  }
  if (decimal !== '.') {
    if (text.includes('.')) return null;
    text = text.split(decimal).join('.');
  }
  if (!/^\d+(?:\.\d+)?$/.test(text) || (text.split('.')[1]?.length || 0) > currencyExponent(code)) return null;
  const amount = toMinor(text, code);
  return amount > 0 ? amount : null;
}
