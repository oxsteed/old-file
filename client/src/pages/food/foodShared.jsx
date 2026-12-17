// Shared OxSteed Food UI bits. The logo is the same OxSteed mark used in the
// main navbar - the Food experience reuses the brand identity by design.
import i18next from 'i18next';
import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import OxSteedIcon from '../../components/OxSteedIcon';

// R-15 / N-13: one source for the mark; the Food surface reuses the shared icon.
export function FoodLogo({ size = 32 }) {
  return <OxSteedIcon size={size} />;
}

// P-7 / LB-7: a restaurant's own screens (kiosk, queue board) name the
// restaurant, not the generic directory. `showLabel={false}` is for headers
// that already print the restaurant name right beside the mark.
export function FoodBrand({ size = 32, label, showLabel = true }) {
  const { t } = useTranslation();
  const resolvedLabel = label || t('nav.localFoodDirectory');
  return (
    <span className="fd-brand-badge">
      <FoodLogo size={size} />
      {showLabel && <span className="fd-brand-food">{resolvedLabel}</span>}
    </span>
  );
}

// Real confirmation dialog for destructive food-surface actions (S-24:
// no window.confirm). Rendered conditionally by the caller; Escape and
// overlay clicks cancel. Labels are passed already translated.
export function ConfirmDialog({ title, message, confirmLabel, cancelLabel, onConfirm, onCancel }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="fd-ops-modal-overlay"
      onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}
    >
      <div className="fd-ops-modal fd-ops-modal--narrow" role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="fd-ops-modal-head">
          <h3>{title}</h3>
        </div>
        {message && <p className="fd-card-meta">{message}</p>}
        <div className="fd-ops-modal-actions">
          <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={onCancel} data-track="ui.a409dd4218.1">
            {cancelLabel}
          </button>
          <button type="button" className="fd-btn fd-btn-sm" onClick={onConfirm} autoFocus data-track="ui.a409dd4218.2">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// food_orders.status -> i18n suffix (avoids raw DB strings in the UI).
export const FOOD_STATUS_KEYS = {
  received: 'food.status.received',
  accepted: 'food.status.accepted',
  preparing: 'food.status.preparing',
  ready: 'food.status.ready',
  completed: 'food.status.completed',
  cancelled: 'food.status.cancelled',
  refunded: 'food.status.refunded',
};

// Per-currency minor-unit precision (Phase 3 Track B; mirrors
// server/utils/currencyPrecision.js). Money travels in integer minor
// units; how many minor units make one major unit depends on the
// currency, never on the country the code runs in: JPY has 0 decimals,
// BHD has 3, most have 2. Unknown codes fall back to 2 decimals.
const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW',
  'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF',
]);
const THREE_DECIMAL_CURRENCIES = new Set([
  'BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND',
]);

export function minorUnitDecimals(currencyCode) {
  const code = typeof currencyCode === 'string' ? currencyCode.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(code)) return 2;
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0;
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 3;
  return 2;
}

export function minorUnitsPerMajor(currencyCode) {
  return 10 ** minorUnitDecimals(currencyCode);
}

export function minorUnitStep(currencyCode) {
  const decimals = minorUnitDecimals(currencyCode);
  return decimals === 0 ? '1' : `0.${'0'.repeat(decimals - 1)}1`;
}

// Format an integer-minor-unit amount in its own currency, using the
// currency's own precision and the viewer's locale.
export function formatMinorUnits(amountMinor, currencyCode, locale) {
  const code = typeof currencyCode === 'string' ? currencyCode.trim().toUpperCase() : '';
  const decimals = minorUnitDecimals(code);
  const major = (Number(amountMinor) || 0) / 10 ** decimals;
  if (!/^[A-Z]{3}$/.test(code)) {
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: decimals, maximumFractionDigits: decimals,
    }).format(major);
  }
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency', currency: code,
      minimumFractionDigits: decimals, maximumFractionDigits: decimals,
    }).format(major);
  } catch {
    return new Intl.NumberFormat(locale, {
      minimumFractionDigits: decimals, maximumFractionDigits: decimals,
    }).format(major);
  }
}

// A real ISO 4217 code, not just three letters.
export function isValidCurrencyCode(value) {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    return Intl.supportedValuesOf('currency').includes(code);
  } catch {
    return true;
  }
}

// Strict money input: exact decimal string, no sign, no exponent, and
// no more fractional digits than the currency carries. Returns integer
// minor units (zero allowed) or null when invalid, so 10.005 USD and
// 100.5 JPY disable save instead of silently rounding, and a negative
// total can never become 0.
export function parseMoneyInput(value, currencyCode) {
  if (!isValidCurrencyCode(currencyCode)) return null;
  const raw = String(value ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) return null;
  const decimals = minorUnitDecimals(currencyCode);
  const [whole, fraction = ''] = raw.split('.');
  if (fraction.length > decimals) return null;
  const minor = Number(whole) * 10 ** decimals
    + (fraction ? Number(fraction.padEnd(decimals, '0')) : 0);
  return Number.isSafeInteger(minor) ? minor : null;
}

export function isValidMoneyInput(value, currencyCode) {
  return parseMoneyInput(value, currencyCode) != null;
}

// A major-unit amount typed by the user (e.g. 12.50) as integer minor
// units, or null when the input is not a positive amount.
export function majorToMinorUnits(value, currencyCode) {
  const parsed = Number.parseFloat(String(value).replace(',', '.'));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed * 10 ** minorUnitDecimals(currencyCode));
}

// Shared API error extractor (was copy-pasted across the food pages).
// N-07: restaurant permission denials carry fields.permission_area; show the
// localized "you can't use the register / kitchen / ..." copy instead of the
// server's English sentence.
export const RESTAURANT_PERMISSION_AREAS = ['pos', 'kitchen', 'runner', 'menu', 'settings', 'refunds', 'display', 'orders'];
export function apiErrorMessage(err, fallback) {
  const area = err?.response?.data?.fields?.permission_area;
  if (err?.response?.status === 403 && RESTAURANT_PERMISSION_AREAS.includes(area) && i18next.isInitialized) {
    const key = `restaurantPermissionDenied.${area}`;
    if (i18next.exists(key)) return i18next.t(key);
  }
  const message = err?.response?.data?.error?.message
    || err?.response?.data?.message
    || err?.response?.data?.error;
  // Portal Phase 0 blank-state errors: an empty server string is not
  // an error message; fall back so the section never renders blank.
  return typeof message === 'string' && message.trim() ? message : fallback;
}

// Connection-state pill for operational screens (KDS, queue board, merchant
// live orders). Staff should never stare at a silently-stale board.
export function FoodConnBadge({ ok, okLabel = 'LIVE', badLabel = 'RECONNECTING…' }) {
  return (
    <span
      role="status"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        padding: '3px 10px',
        borderRadius: 9999,
        fontSize: 11,
        fontWeight: 700,
        letterSpacing: '0.06em',
        background: ok ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)',
        color: ok ? '#4ade80' : '#f87171',
        border: `1px solid ${ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)'}`,
      }}
    >
      <span
        aria-hidden="true"
        style={{ width: 7, height: 7, borderRadius: '50%', background: ok ? '#22c55e' : '#ef4444' }}
      />
      {ok ? okLabel : badLabel}
    </span>
  );
}

// Elapsed-minute urgency tier for kitchen tickets (mirrors the iOS KDS
// FoodUrgency helper): on-time -> watch (amber) -> late (red).
export function foodTicketUrgency(createdAt, { warnAfterMin = 10, lateAfterMin = 20 } = {}) {
  const elapsedMin = Math.max(0, Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000));
  if (elapsedMin >= lateAfterMin) return { tier: 'late', elapsedMin, color: '#ef4444' };
  if (elapsedMin >= warnAfterMin) return { tier: 'watch', elapsedMin, color: '#f59e0b' };
  return { tier: 'ontime', elapsedMin, color: null };
}
