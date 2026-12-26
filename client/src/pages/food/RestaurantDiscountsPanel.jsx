// F-15: the restaurant's own POS discounts. There are no platform-wide
// discount codes; staff without POS manage rights can apply only the active
// discounts listed here. Discounts marked "needs manager approval", or above
// the owner's approval threshold, ask for a manager PIN at the register.
import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import { formatFoodMoney } from '../../api/food';
import { apiErrorMessage, isValidCurrencyCode, minorUnitDecimals, parseMoneyInput } from './foodShared';
import SectionLoadError from '../../components/SectionLoadError';

const EMPTY = { code: '', name: '', kind: 'percent', value: '', maxDiscount: '', minSubtotal: '', requiresApproval: false };

// API property names are historical: all money values are integer minor
// units of the restaurant's own currency. Match the existing DB/owner cap.
const MAX_DEFINITION_MINOR = 2147483647;
const MAX_THRESHOLD_MINOR = 100000000;
function toMinor(value, currency, maximum = MAX_DEFINITION_MINOR) {
  if (String(value ?? '').trim() === '') return null;
  const parsed = parseMoneyInput(value, currency);
  return parsed !== null && parsed <= maximum ? parsed : NaN;
}
function minorInput(value, currency) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return null;
  const n = Number(value);
  if (!currency || !Number.isSafeInteger(n) || n < 0 || n > MAX_THRESHOLD_MINOR) return null;
  const decimals = minorUnitDecimals(currency);
  if (!decimals) return String(n);
  const digits = String(n).padStart(decimals + 1, '0');
  return `${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`;
}

export default function RestaurantDiscountsPanel({ t, restaurant }) {
  const restaurantId = restaurant?.id;
  const currency = isValidCurrencyCode(restaurant?.currency_code) ? restaurant.currency_code.trim().toUpperCase() : null;
  const isOwner = restaurant?.effective_role === 'owner';
  const [definitions, setDefinitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const policy = restaurant?.settings?.posApprovalPolicy;
  const initialThreshold = policy?.discountAboveCents ?? policy?.discount_above_cents;
  const initialThresholdText = minorInput(initialThreshold, currency);
  const [threshold, setThreshold] = useState(initialThresholdText ?? '');
  useEffect(() => { setThreshold(initialThresholdText ?? ''); }, [restaurantId, currency, initialThresholdText]);
  const [savingThreshold, setSavingThreshold] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    api.get(`/restaurants/${restaurantId}/pos/discount-definitions`)
      .then((r) => {
        if (!Array.isArray(r.data?.discountDefinitions)) throw new Error('invalid discount definitions');
        setDefinitions(r.data.discountDefinitions); setLoadError(false);
      })
      // D-3150: failed read warns with exact retry; stale definitions
      // stay and the empty note below suppresses while unknown.
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  const set = (key) => (e) => {
    const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [key]: value }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (saving || loading || loadError || !currency) return;
    const value = form.kind === 'percent' ? Math.round(Number(form.value)) : toMinor(form.value, currency);
    const maxDiscountCents = toMinor(form.maxDiscount, currency);
    const minSubtotalCents = toMinor(form.minSubtotal, currency);
    if (!form.code.trim() || !form.name.trim() || !Number.isSafeInteger(value) || value < 1 || (form.kind === 'percent' && value > 100)
      || Number.isNaN(maxDiscountCents) || Number.isNaN(minSubtotalCents)) {
      toast.error(t('restaurantDiscounts.invalid'));
      return;
    }
    setSaving(true);
    try {
      await api.post(`/restaurants/${restaurantId}/pos/discount-definitions`, {
        code: form.code.trim(),
        name: form.name.trim(),
        kind: form.kind,
        value,
        max_discount_cents: maxDiscountCents,
        min_subtotal_cents: minSubtotalCents ?? 0,
        requires_approval: form.requiresApproval,
      });
      setForm(EMPTY);
      toast.success(t('restaurantDiscounts.saved'));
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurantDiscounts.saveError')));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (definition) => {
    if (loading || loadError || !currency) return;
    try {
      await api.patch(`/restaurants/${restaurantId}/pos/discount-definitions/${definition.id}`, {
        is_active: !definition.is_active,
      });
      load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurantDiscounts.saveError')));
    }
  };

  const saveThreshold = async () => {
    if (!isOwner || !currency || loading || loadError || savingThreshold || initialThresholdText === null) return;
    const cents = toMinor(threshold, currency, MAX_THRESHOLD_MINOR);
    if (Number.isNaN(cents)) {
      toast.error(t('restaurantDiscounts.invalid'));
      return;
    }
    setSavingThreshold(true);
    try {
      await api.patch(`/restaurants/${restaurantId}/publishing`, {
        settings: { posApprovalPolicy: { discountAboveCents: cents } },
      });
      toast.success(t('restaurantDiscounts.saved'));
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurantDiscounts.saveError')));
    } finally {
      setSavingThreshold(false);
    }
  };

  const describe = (d) => (d.kind === 'percent'
    ? t('restaurantDiscounts.percentValue', { value: d.value })
    : currency ? formatFoodMoney(d.value, currency) : '—');

  return (
    <div className="fd-discounts-panel fd-catalog-surface">
      <p className="fd-card-meta">{t('restaurantDiscounts.intro')}</p>

      {!currency && <p role="alert">{t('restaurantDiscountCurrency.unavailable')}</p>}
      {loadError && <SectionLoadError compact onRetry={load} />}
      {loading && definitions.length === 0 ? (
        <p className="fd-card-meta" role="status">{t('food.common.loading')}</p>
      ) : definitions.length === 0 && !loadError ? (
        <p className="fd-card-meta">{t('restaurantDiscounts.empty')}</p>
      ) : (
        <ul className="fd-list" aria-label={t('restaurantDiscounts.listLabel')}>
          {definitions.map((d) => (
            <li key={d.id} className="fd-list-row" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <strong>{d.name}</strong> <bdi dir="ltr">({d.code})</bdi> · {describe(d)}
                {currency && d.max_discount_cents != null && <> · {t('restaurantDiscounts.maxShort', { amount: formatFoodMoney(d.max_discount_cents, currency) })}</>}
                {currency && d.min_subtotal_cents > 0 && <> · {t('restaurantDiscounts.minShort', { amount: formatFoodMoney(d.min_subtotal_cents, currency) })}</>}
                {d.requires_approval && <> · {t('restaurantDiscounts.needsApproval')}</>}
                {!d.is_active && <> · <em>{t('restaurantDiscounts.inactive')}</em></>}
              </span>
              <button
                type="button"
                className="fd-btn fd-btn-secondary fd-btn-sm"
                disabled={loading || loadError || !currency}
                onClick={() => toggleActive(d)}
                data-track="restaurant_discount_toggle_active"
              >
                {d.is_active ? t('restaurantDiscounts.deactivate') : t('restaurantDiscounts.activate')}
              </button>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={submit} className="fd-discount-form fd-catalog-form" aria-label={t('restaurantDiscounts.addTitle')} data-track="ui.abb202390b.1">
        <h4>{t('restaurantDiscounts.addTitle')}</h4>
        <div className="fd-row">
          <div className="fd-field" style={{ flex: 1 }}>
            <label htmlFor="fd-disc-code">{t('restaurantDiscounts.code')}</label>
            <input id="fd-disc-code" dir="ltr" value={form.code} onChange={set('code')} maxLength={80} required pattern="[A-Za-z0-9][A-Za-z0-9_\-]*" />
          </div>
          <div className="fd-field" style={{ flex: 2 }}>
            <label htmlFor="fd-disc-name">{t('restaurantDiscounts.name')}</label>
            <input id="fd-disc-name" value={form.name} onChange={set('name')} maxLength={160} required />
          </div>
        </div>
        <div className="fd-row">
          <div className="fd-field" style={{ flex: 1 }}>
            <label htmlFor="fd-disc-kind">{t('restaurantDiscounts.kind')}</label>
            <select id="fd-disc-kind" value={form.kind} onChange={set('kind')}>
              <option value="percent">{t('restaurantDiscounts.kindPercent')}</option>
              <option value="fixed">{t('restaurantDiscounts.kindFixed')}</option>
            </select>
          </div>
          <div className="fd-field" style={{ flex: 1 }}>
            <label htmlFor="fd-disc-value">{form.kind === 'percent' ? t('restaurantDiscounts.valuePercent') : t('restaurantDiscounts.valueAmount') + ` (${currency || '—'})`}</label>
            <input id="fd-disc-value" inputMode="decimal" value={form.value} onChange={set('value')} required />
          </div>
          <div className="fd-field" style={{ flex: 1 }}>
            <label htmlFor="fd-disc-max">{t('restaurantDiscounts.maxDiscount')} {currency && <bdi>({currency})</bdi>}</label>
            <input id="fd-disc-max" inputMode="decimal" value={form.maxDiscount} onChange={set('maxDiscount')} />
          </div>
          <div className="fd-field" style={{ flex: 1 }}>
            <label htmlFor="fd-disc-min">{t('restaurantDiscounts.minSubtotal')} {currency && <bdi>({currency})</bdi>}</label>
            <input id="fd-disc-min" inputMode="decimal" value={form.minSubtotal} onChange={set('minSubtotal')} />
          </div>
        </div>
        <label className="fd-check" htmlFor="fd-disc-approval">
          <input id="fd-disc-approval" type="checkbox" checked={form.requiresApproval} onChange={set('requiresApproval')} data-track="ui.abb202390b.2" />
          {' '}{t('restaurantDiscounts.requiresApproval')}
        </label>
        <button type="submit" className="fd-btn" disabled={saving || loading || loadError || !currency} data-track="restaurant_discount_create">
          {saving ? t('food.common.saving') : t('restaurantDiscounts.add')}
        </button>
      </form>

      <div className="fd-field" style={{ marginTop: 16 }}>
        <label htmlFor="fd-disc-threshold">{t('restaurantDiscounts.thresholdLabel')} {currency && <bdi>({currency})</bdi>}</label>
        {initialThresholdText === null && currency && <p role="alert">{t('restaurantDiscountCurrency.unavailable')}</p>}
        <p className="fd-card-meta">{isOwner ? t('restaurantDiscounts.thresholdHint') : t('restaurantDiscounts.thresholdOwnerOnly')}</p>
        <div className="fd-row" style={{ alignItems: 'flex-end' }}>
          <input
            id="fd-disc-threshold"
            inputMode="decimal"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            disabled={!isOwner || !currency || loading || loadError || initialThresholdText === null}
            placeholder={t('restaurantDiscounts.thresholdNone')}
          />
          {isOwner && (
            <button
              type="button"
              className="fd-btn fd-btn-secondary fd-btn-sm"
              onClick={saveThreshold}
              disabled={savingThreshold || loading || loadError || !currency || initialThresholdText === null}
              data-track="restaurant_discount_threshold_save"
            >
              {savingThreshold ? t('food.common.saving') : t('restaurantDiscounts.saveThreshold')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
