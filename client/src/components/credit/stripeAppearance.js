// Shared Stripe Elements look for Credit payments (D-1475): follows the
// OxSteed colour tokens and the light/dark theme, and maps the app
// language to a Stripe locale (Haitian Creole falls back to French, the
// closest language Stripe ships).
const STRIPE_LOCALES = { en: 'en', fr: 'fr', es: 'es', ar: 'ar', ht: 'fr' };

export function stripeLocale(language) {
  const base = String(language || 'en').toLowerCase().split('-')[0];
  return STRIPE_LOCALES[base] || 'auto';
}

export function isDarkTheme(doc = globalThis.document) {
  const root = doc?.documentElement;
  if (!root) return false;
  return root.classList.contains('dark') || root.dataset?.theme === 'dark';
}

function token(name, fallback, doc = globalThis.document) {
  try {
    const value = globalThis.getComputedStyle?.(doc.documentElement).getPropertyValue(name).trim();
    return value || fallback;
  } catch {
    return fallback;
  }
}

export function stripeAppearance(doc = globalThis.document) {
  const dark = isDarkTheme(doc);
  return {
    theme: dark ? 'night' : 'stripe',
    variables: {
      colorPrimary: token('--color-primary', '#f97316', doc),
      colorBackground: token('--color-surface', dark ? '#111318' : '#ffffff', doc),
      colorText: token('--color-text', dark ? '#f8fafc' : '#0f172a', doc),
      colorDanger: dark ? '#fca5a5' : '#b42318',
      borderRadius: '12px',
      spacingUnit: '4px',
      fontSizeBase: '16px',
    },
    rules: {
      '.Input': { padding: '12px' },
      '.Tab': { padding: '12px' },
    },
  };
}
