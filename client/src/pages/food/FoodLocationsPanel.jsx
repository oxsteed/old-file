// Multi-location management panel for merchant settings (D1, F-29).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { createFoodLocation, listFoodLocations, listRestaurantHQRegions, updateFoodLocation } from '../../api/food';
import { suggestLocation } from '../../api/geo';
import { apiErrorMessage } from './foodShared';
import AddressAutocomplete from '../../components/AddressAutocomplete';
import TimezoneSelect, { DETECTED_TIMEZONE } from './TimezoneSelect.jsx';
import StoreMenuPanel from './StoreMenuPanel.jsx';
import TaxRulesPanel from './TaxRulesPanel.jsx';
import RestaurantLocationAccessPanel from './RestaurantLocationAccessPanel.jsx';
import SectionLoadError from '../../components/SectionLoadError';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';
import './MerchantHubAcceptance.css';

const WEEKDAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DEFAULT_OPEN_TIME = '11:00';
const DEFAULT_CLOSE_TIME = '22:00';
const LOCATION_STATUSES = ['active', 'paused', 'closed'];

const blankRange = (open = DEFAULT_OPEN_TIME, close = DEFAULT_CLOSE_TIME) => ({ open, close });
const blankDayHours = (open = DEFAULT_OPEN_TIME, close = DEFAULT_CLOSE_TIME, closed = false) => ({
  ranges: [blankRange(open, close)],
  closed,
});

function rangesFromEntry(entry) {
  if (Array.isArray(entry)) {
    const ranges = entry
      .filter((range) => range && typeof range === 'object')
      .map((range) => blankRange(range.open || DEFAULT_OPEN_TIME, range.close || DEFAULT_CLOSE_TIME));
    return ranges.length ? ranges : [blankRange()];
  }
  if (entry && typeof entry === 'object' && (entry.open || entry.close)) {
    return [blankRange(entry.open || DEFAULT_OPEN_TIME, entry.close || DEFAULT_CLOSE_TIME)];
  }
  return [blankRange()];
}

// Parse both legacy single ranges and F-10 split-shift arrays without
// collapsing ranges when an owner edits an unrelated location field.
function dayHoursFromLocation(location) {
  const hours = location && location.operating_hours && typeof location.operating_hours === 'object'
    ? location.operating_hours
    : null;
  const weekly = hours && hours.weekly && typeof hours.weekly === 'object' ? hours.weekly : hours;
  return WEEKDAY_KEYS.map((key) => {
    let entry = weekly && typeof weekly === 'object' ? weekly[key] : null;
    if (entry === 'closed') return blankDayHours(DEFAULT_OPEN_TIME, DEFAULT_CLOSE_TIME, true);
    if (entry && entry.closed) return { ranges: rangesFromEntry(entry.ranges || entry), closed: true };
    if (entry && (entry.open || entry.close) || Array.isArray(entry)) return { ranges: rangesFromEntry(entry), closed: false };
    return blankDayHours();
  });
}

function specialDatesFromLocation(location) {
  const hours = location && location.operating_hours && typeof location.operating_hours === 'object'
    ? location.operating_hours
    : {};
  const weekly = hours.weekly && typeof hours.weekly === 'object' ? hours.weekly : {};
  const map = hours.special_dates || hours.specialDates || weekly.special_dates || weekly.specialDates || {};
  if (!map || typeof map !== 'object') return [];
  return Object.entries(map).sort(([a], [b]) => a.localeCompare(b)).map(([date, entry]) => {
    const closed = entry === 'closed' || Boolean(entry && entry.closed);
    const source = entry && typeof entry === 'object' && entry.ranges ? entry.ranges : entry;
    return { date, closed, ranges: rangesFromEntry(source) };
  });
}

function weekDayLabel(index) {
  // 2026-06-01 is a Monday; weekday names come from the browser locale data.
  const date = new Date(Date.UTC(2026, 5, 1 + index));
  try {
    return new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(date);
  } catch {
    return WEEKDAY_KEYS[index];
  }
}

function statusLabelKey(status) {
  if (status === 'paused') return 'food.merchant.locationPaused';
  if (status === 'closed') return 'food.merchant.locationClosed';
  return 'food.merchant.locationActive';
}

export default function LocationsPanel(props) {
  return <LocationsWorkspace key={`${props.restaurant.id}:${currentAuthEpoch()}`} {...props} />;
}
function LocationsWorkspace({ t, restaurant, onChanged, bare }) {
  const epoch = currentAuthEpoch();
  const mounted = useRef(true), sequence = useRef(0), lock = useRef(false), geocodeLock = useRef(false);
  const current = () => mounted.current && isCurrentAuthEpoch(epoch);
  const [loading,setLoading] = useState(true);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;sequence.current++;};},[]);
  const [locations, setLocations] = useState([]);
  const [regions, setRegions] = useState([]);
  const blankForm = useCallback(() => ({
    name: '', addressCity: '', addressState: '', addressCountry: 'US', latitude: '', longitude: '',
    phone: '', timezone: restaurant.timezone || DETECTED_TIMEZONE, status: 'active', isPrimary: false,
    taxRatePercent: '', serviceFeePercent: '', taxInclusive: false, taxJurisdiction: '', regionId: '',
    onlinePacingMax: '', inStorePacingMax: '', prepTimeExtensionMin: '0', kitchenFireMode: '',
    dayStartHour: '0', serviceFeeTaxable: false, deliveryFeeTaxable: false,
    prepTimeAutoExtendMaxMin: '0', prepTimeAutoExtendThresholdOrders: '0', prepTimeAutoExtendPerOrderMin: '0',
  }), [restaurant.timezone]);
  const [form, setForm] = useState(blankForm);
  const [editingId, setEditingId] = useState(null);
  const [dayHours, setDayHours] = useState(() => WEEKDAY_KEYS.map(() => blankDayHours()));
  const [specialDates, setSpecialDates] = useState([]);
  const [hoursDirty, setHoursDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [sectionErrors, setSectionErrors] = useState({});

  const load = useCallback(() => {
    if (!current()) return;
    const token = ++sequence.current;
    setLoading(true);setSectionErrors({});
    Promise.allSettled([
      listFoodLocations(restaurant.id),
      listRestaurantHQRegions(restaurant.id),
    ]).then(([storeResult, regionResult]) => {
      if (!current() || token!==sequence.current) return;
      const nextErrors = {};
      if (storeResult.status === 'fulfilled' && Array.isArray(storeResult.value)) {
        setLocations(storeResult.value);
      } else { nextErrors.locations=true;setLocations([]); }
      if (regionResult.status === 'fulfilled' && Array.isArray(regionResult.value)) setRegions(regionResult.value);
      else { nextErrors.regions=true;setRegions([]); }
      setSectionErrors(nextErrors);setLoading(false);
    });
  }, [restaurant.id]);
  useEffect(() => { load(); return ()=>{sequence.current++;}; }, [load]);

  const resetForm = useCallback(() => {
    setForm(blankForm());
    setEditingId(null);
    setDayHours(WEEKDAY_KEYS.map(() => blankDayHours()));
    setSpecialDates([]);
    setHoursDirty(false);
  }, [blankForm]);

  const startEdit = (loc) => {
    if (loading || saving || geocoding || sectionErrors.locations || !current()) return;
    setEditingId(loc.id);
    setForm({
      name: loc.name || '',
      addressCity: loc.address_city || '',
      addressState: loc.address_state || '',
      addressCountry: loc.address_country || 'US',
      latitude: loc.latitude === null || loc.latitude === undefined ? '' : String(loc.latitude),
      longitude: loc.longitude === null || loc.longitude === undefined ? '' : String(loc.longitude),
      phone: loc.phone || '',
      timezone: loc.timezone || restaurant.timezone || DETECTED_TIMEZONE,
      status: LOCATION_STATUSES.includes(loc.status) ? loc.status : 'active',
      isPrimary: !!loc.is_primary,
      taxRatePercent: loc.tax_rate_bps == null ? '' : String(Number(loc.tax_rate_bps) / 100),
      serviceFeePercent: loc.service_fee_bps == null ? '' : String(Number(loc.service_fee_bps) / 100),
      taxInclusive: !!loc.tax_inclusive,
      taxJurisdiction: loc.tax_jurisdiction || '',
      regionId: loc.region_id == null ? '' : String(loc.region_id),
      onlinePacingMax: loc.online_order_pacing_max_per_15_min == null ? '' : String(loc.online_order_pacing_max_per_15_min),
      inStorePacingMax: loc.in_store_order_pacing_max_per_15_min == null ? '' : String(loc.in_store_order_pacing_max_per_15_min),
      prepTimeExtensionMin: loc.prep_time_extension_min == null ? '0' : String(loc.prep_time_extension_min),
      prepTimeAutoExtendMaxMin: loc.prep_time_auto_extend_max_min == null ? '0' : String(loc.prep_time_auto_extend_max_min),
      prepTimeAutoExtendThresholdOrders: loc.prep_time_auto_extend_threshold_orders == null ? '0' : String(loc.prep_time_auto_extend_threshold_orders),
      prepTimeAutoExtendPerOrderMin: loc.prep_time_auto_extend_per_order_min == null ? '0' : String(loc.prep_time_auto_extend_per_order_min),
      kitchenFireMode: loc.kitchen_fire_mode || '',
      dayStartHour: loc.day_start_hour == null ? '0' : String(loc.day_start_hour),
      serviceFeeTaxable: !!loc.service_fee_taxable,
      deliveryFeeTaxable: !!loc.delivery_fee_taxable,
    });
    setDayHours(dayHoursFromLocation(loc));
    setSpecialDates(specialDatesFromLocation(loc));
    setHoursDirty(false);
  };

  const updateDay = (index, patch) => {
    setDayHours((current) => current.map((day, i) => (i === index ? { ...day, ...patch } : day)));
    setHoursDirty(true);
  };

  const updateRange = (dayIndex, rangeIndex, patch) => {
    setDayHours((current) => current.map((day, i) => {
      if (i !== dayIndex) return day;
      return { ...day, ranges: day.ranges.map((range, j) => (j === rangeIndex ? { ...range, ...patch } : range)) };
    }));
    setHoursDirty(true);
  };

  const addRange = (dayIndex) => {
    setDayHours((current) => current.map((day, i) => (
      i === dayIndex ? { ...day, ranges: [...day.ranges, blankRange()] } : day
    )));
    setHoursDirty(true);
  };

  const removeRange = (dayIndex, rangeIndex) => {
    setDayHours((current) => current.map((day, i) => {
      if (i !== dayIndex || day.ranges.length <= 1) return day;
      return { ...day, ranges: day.ranges.filter((_, j) => j !== rangeIndex) };
    }));
    setHoursDirty(true);
  };

  const addSpecialDate = () => {
    setSpecialDates((current) => [...current, { date: '', closed: false, ranges: [blankRange()] }]);
    setHoursDirty(true);
  };

  const updateSpecialDate = (index, patch) => {
    setSpecialDates((current) => current.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));
    setHoursDirty(true);
  };

  const updateSpecialDateRange = (dateIndex, rangeIndex, patch) => {
    setSpecialDates((current) => current.map((entry, i) => i === dateIndex
      ? { ...entry, ranges: entry.ranges.map((range, j) => (j === rangeIndex ? { ...range, ...patch } : range)) }
      : entry));
    setHoursDirty(true);
  };

  const removeSpecialDate = (index) => {
    setSpecialDates((current) => current.filter((_, i) => i !== index));
    setHoursDirty(true);
  };

  const resolveCoordinates = async () => {
    const query = [form.addressCity, form.addressState, form.addressCountry].filter(Boolean).join(', ');
    if (query.length < 2 || geocodeLock.current || saving || !current()) return;
    geocodeLock.current=true; setGeocoding(true);
    try {
      const [match] = await suggestLocation(query);
      if (!current()) return;
      if (!match) {
        toast.error(t('food.merchant.locationGeocodeEmpty'));
        return;
      }
      setForm((current) => [current.addressCity,current.addressState,current.addressCountry].filter(Boolean).join(', ')!==query ? current : ({
        ...current,
        addressCity: match.city || current.addressCity,
        addressState: match.state || current.addressState,
        addressCountry: match.country || current.addressCountry,
        latitude: match.lat ?? current.latitude,
        longitude: match.lng ?? current.longitude,
      }));
      toast.success(t('food.merchant.locationGeocoded'));
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.locationGeocodeError')));
    } finally {
      geocodeLock.current=false; if (current()) setGeocoding(false);
    }
  };

  const buildOperatingHours = () => ({
    weekly: Object.fromEntries(WEEKDAY_KEYS.map((key, index) => {
      const day = dayHours[index];
      const ranges = day.ranges.map((range) => ({ open: range.open, close: range.close }));
      return day.closed ? [key, { closed: true, ranges }] : [key, ranges.length === 1 ? ranges[0] : ranges];
    })),
    special_dates: Object.fromEntries(specialDates.filter((entry) => entry.date).map((entry) => {
      const ranges = entry.ranges.map((range) => ({ open: range.open, close: range.close }));
      return [entry.date, entry.closed ? { closed: true, ranges } : ranges.length === 1 ? ranges[0] : ranges];
    })),
  });

  const submit = async (e) => {
    e.preventDefault();
    if (!current() || lock.current || loading || geocoding || sectionErrors.locations || sectionErrors.regions || !form.name.trim() || (editingId && !locations.some(loc=>String(loc.id)===String(editingId)))) return;
    const specialDateKeys = specialDates.map((entry) => entry.date).filter(Boolean);
    if (new Set(specialDateKeys).size !== specialDateKeys.length) {
      toast.error(t('food.merchant.specialDateDuplicate'));
      return;
    }
    lock.current=true; setSaving(true);
    try {
      const payload = {
        name: form.name.trim(),
        addressCity: form.addressCity.trim() || undefined,
        addressState: form.addressState.trim() || undefined,
        addressCountry: form.addressCountry.trim() || 'US',
        latitude: form.latitude !== '' ? Number(form.latitude) : undefined,
        longitude: form.longitude !== '' ? Number(form.longitude) : undefined,
        phone: form.phone.trim() || undefined,
        timezone: form.timezone || undefined,
        status: form.status,
        isPrimary: editingId ? form.isPrimary : (locations.length === 0 || form.isPrimary),
        taxRateBps: form.taxRatePercent === '' ? null : Math.round(Number(form.taxRatePercent) * 100),
        serviceFeeBps: form.serviceFeePercent === '' ? null : Math.round(Number(form.serviceFeePercent) * 100),
        taxInclusive: form.taxInclusive,
        taxJurisdiction: form.taxJurisdiction.trim() || null,
        regionId: form.regionId || null,
        onlineOrderPacingMaxPer15Min: form.onlinePacingMax === '' ? null : Number(form.onlinePacingMax),
        inStoreOrderPacingMaxPer15Min: form.inStorePacingMax === '' ? null : Number(form.inStorePacingMax),
        prepTimeExtensionMin: form.prepTimeExtensionMin === '' ? 0 : Number(form.prepTimeExtensionMin),
        prepTimeAutoExtendMaxMin: form.prepTimeAutoExtendMaxMin === '' ? 0 : Number(form.prepTimeAutoExtendMaxMin),
        prepTimeAutoExtendThresholdOrders: form.prepTimeAutoExtendThresholdOrders === '' ? 0 : Number(form.prepTimeAutoExtendThresholdOrders),
        prepTimeAutoExtendPerOrderMin: form.prepTimeAutoExtendPerOrderMin === '' ? 0 : Number(form.prepTimeAutoExtendPerOrderMin),
        kitchenFireMode: form.kitchenFireMode || null,
        dayStartHour: form.dayStartHour === '' ? 0 : Number(form.dayStartHour),
        serviceFeeTaxable: form.serviceFeeTaxable,
        deliveryFeeTaxable: form.deliveryFeeTaxable,
        ...(hoursDirty ? { operatingHours: buildOperatingHours() } : {}),
      };
      if (editingId) {
        await updateFoodLocation(restaurant.id, editingId, payload);
        if (!current()) return;
        toast.success(t('food.merchant.locationUpdated'));
      } else {
        await createFoodLocation(restaurant.id, payload);
        if (!current()) return;
        toast.success(t('food.merchant.locationCreated'));
      }
      resetForm();
      load();
      onChanged?.();
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.merchant.locationError')));
    } finally {
      lock.current=false; if (current()) setSaving(false);
    }
  };

  return (
    <div className="fd-location-workspace" style={bare ? undefined : { marginTop: '1.5rem' }}>
      {!bare && (
        <>
          <h3>{t('food.merchant.locationsTitle')}</h3>
          <p className="fd-card-meta">{t('food.merchant.locationsHint')}</p>
        </>
      )}
      {(sectionErrors.locations || sectionErrors.regions) && <SectionLoadError compact onRetry={load} />}
      {loading && <p role="status" className="fd-card-meta">{t('food.common.loading')}</p>}
      {!loading && !sectionErrors.locations && locations.length === 0 && <p className="fd-empty">{t('food.merchant.locationWorkspaceEmpty')}</p>}
      {!loading && !sectionErrors.locations && locations.length > 0 && (
        <ul className="fd-setup-steps fd-location-list">
          {locations.map((loc) => (
            <li key={loc.id} className="fd-setup-step fd-location-card">
              <div className="fd-location-identity">
                <strong>{loc.is_primary ? '★ ' : ''}{loc.name}</strong>
                <span className="fd-card-meta">
                  {[loc.address_city, loc.address_state].filter(Boolean).join(', ')}
                  {loc.timezone ? ` · ${loc.timezone}` : ''}
                  {loc.region_name ? ` · ${loc.region_name}` : ''}
                </span>
                <span className={`fd-location-status fd-location-status--${loc.status}`}>{t(statusLabelKey(loc.status))}</span>
              </div>
              <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => startEdit(loc)} disabled={saving || geocoding} data-track="ui.dbbd615872.4">
                {t('food.merchant.locationEdit')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {!loading && !sectionErrors.locations && <form className="fd-location-form" onSubmit={submit} style={{ marginTop: '0.75rem' }} data-track="ui.dbbd615872.1">
        <div className="fd-row" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          <div className="fd-field" style={{ flex: '1 1 160px' }}>
            <label htmlFor="fd-loc-name">{t('food.merchant.locationName')} *</label>
            <input id="fd-loc-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} required />
          </div>
          <div className="fd-field" style={{ flex: '1 1 120px' }}>
            <label htmlFor="fd-loc-city">{t('food.merchant.city')}</label>
            <AddressAutocomplete
              id="fd-loc-city"
              value={form.addressCity}
              onChange={(value) => setForm((current) => ({ ...current, addressCity: value, latitude: '', longitude: '' }))}
              onSelect={(place) => setForm((current) => ({
                ...current,
                addressCity: place.city || place.display,
                addressState: place.state || current.addressState,
                addressCountry: place.country || current.addressCountry,
                latitude: place.lat ?? current.latitude,
                longitude: place.lng ?? current.longitude,
              }))}
              autoComplete="address-level2"
              ariaLabel={t('food.merchant.city')}
            />
          </div>
          <div className="fd-field" style={{ flex: '1 1 100px' }}>
            <label htmlFor="fd-loc-state">{t('food.merchant.state')}</label>
            <input id="fd-loc-state" value={form.addressState} onChange={(e) => setForm((f) => ({ ...f, addressState: e.target.value }))} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 110px' }}>
            <label htmlFor="fd-loc-phone">{t('food.merchant.phone')}</label>
            <input id="fd-loc-phone" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} maxLength={40} />
          </div>
        </div>
        <div className="fd-row" style={{ flexWrap: 'wrap', gap: '0.75rem', marginTop: '0.75rem' }}>
          <div className="fd-field" style={{ flex: '1 1 200px' }}>
            <label htmlFor="fd-loc-tz">{t('food.merchant.timezone')}</label>
            <TimezoneSelect id="fd-loc-tz" value={form.timezone} onChange={(value) => setForm((f) => ({ ...f, timezone: value }))} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 140px' }}>
            <label htmlFor="fd-loc-status">{t('food.merchant.locationStatus')}</label>
            <select id="fd-loc-status" value={form.status} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
              {LOCATION_STATUSES.map((status) => (
                <option key={status} value={status}>{t(statusLabelKey(status))}</option>
              ))}
            </select>
          </div>
          <div className="fd-field" style={{ flex: '1 1 180px' }}>
            <label htmlFor="fd-loc-region">{t('restaurants.ops.hq.regionParent')}</label>
            <select id="fd-loc-region" disabled={Boolean(sectionErrors.regions)} value={form.regionId} onChange={(e) => setForm((f) => ({ ...f, regionId: e.target.value }))}>
              <option value="">{t('restaurants.ops.hq.regionRoot')}</option>
              {regions.filter((region) => region.status === 'active').map((region) => (
                <option key={region.id} value={region.id}>{region.name}</option>
              ))}
            </select>
          </div>
          <div className="fd-field" style={{ flex: '0 1 130px' }}>
            <label htmlFor="fd-loc-tax">{t('food.merchant.taxRate')}</label>
            <input id="fd-loc-tax" type="number" min="0" max="100" step="0.001" value={form.taxRatePercent} onChange={(e) => setForm((f) => ({ ...f, taxRatePercent: e.target.value }))} placeholder={t('food.merchant.taxRateHint')} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 130px' }}>
            <label htmlFor="fd-loc-service-fee">{t('food.orders.serviceFee', 'Service fee')} (%)</label>
            <input id="fd-loc-service-fee" type="number" min="0" max="100" step="0.001" value={form.serviceFeePercent} onChange={(e) => setForm((f) => ({ ...f, serviceFeePercent: e.target.value }))} />
          </div>
          <div className="fd-field" style={{ flex: '1 1 160px' }}>
            <label htmlFor="fd-loc-tax-jurisdiction">{t('food.merchant.taxJurisdiction', 'Tax jurisdiction')}</label>
            <input id="fd-loc-tax-jurisdiction" value={form.taxJurisdiction} onChange={(e) => setForm((f) => ({ ...f, taxJurisdiction: e.target.value }))} maxLength={160} />
          </div>
          <label className="fd-field" style={{ flex: '0 1 180px', justifyContent: 'flex-end' }}>
            <span><input type="checkbox" checked={form.taxInclusive} onChange={(e) => setForm((f) => ({ ...f, taxInclusive: e.target.checked }))} data-track="ui.dbbd615872.10" />{' '}{t('food.merchant.taxInclusive', 'Tax inclusive')}</span>
          </label>
          <label className="fd-field" style={{ flex: '0 1 200px', justifyContent: 'flex-end' }}>
            <span><input type="checkbox" checked={form.serviceFeeTaxable} onChange={(e) => setForm((f) => ({ ...f, serviceFeeTaxable: e.target.checked }))} data-track="ui.dbbd615872.14" />{' '}{t('food.merchant.serviceFeeTaxable')}</span>
          </label>
          <label className="fd-field" style={{ flex: '0 1 200px', justifyContent: 'flex-end' }}>
            <span><input type="checkbox" checked={form.deliveryFeeTaxable} onChange={(e) => setForm((f) => ({ ...f, deliveryFeeTaxable: e.target.checked }))} data-track="ui.dbbd615872.15" />{' '}{t('food.merchant.deliveryFeeTaxable')}</span>
          </label>
          <div className="fd-field" style={{ flex: '0 1 150px' }}>
            <label htmlFor="fd-loc-online-pacing">{t('food.merchant.onlinePacingMax')}</label>
            <input id="fd-loc-online-pacing" type="number" min="0" max="1000" step="1" value={form.onlinePacingMax} onChange={(e) => setForm((f) => ({ ...f, onlinePacingMax: e.target.value }))} placeholder={t('food.merchant.pacingInherit')} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 150px' }}>
            <label htmlFor="fd-loc-store-pacing">{t('food.merchant.inStorePacingMax')}</label>
            <input id="fd-loc-store-pacing" type="number" min="0" max="1000" step="1" value={form.inStorePacingMax} onChange={(e) => setForm((f) => ({ ...f, inStorePacingMax: e.target.value }))} placeholder={t('food.merchant.pacingInherit')} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 150px' }}>
            <label htmlFor="fd-loc-prep-extension">{t('food.merchant.prepExtension')}</label>
            <input id="fd-loc-prep-extension" type="number" min="0" max="240" step="1" value={form.prepTimeExtensionMin} onChange={(e) => setForm((f) => ({ ...f, prepTimeExtensionMin: e.target.value }))} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 150px' }}>
            <label htmlFor="fd-loc-auto-extend-max" title={t('food.merchant.prepAutoExtendHint')}>{t('food.merchant.prepAutoExtendMax')}</label>
            <input id="fd-loc-auto-extend-max" type="number" min="0" max="240" step="1" value={form.prepTimeAutoExtendMaxMin} onChange={(e) => setForm((f) => ({ ...f, prepTimeAutoExtendMaxMin: e.target.value }))} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 150px' }}>
            <label htmlFor="fd-loc-auto-extend-threshold" title={t('food.merchant.prepAutoExtendHint')}>{t('food.merchant.prepAutoExtendThreshold')}</label>
            <input id="fd-loc-auto-extend-threshold" type="number" min="0" max="1000" step="1" value={form.prepTimeAutoExtendThresholdOrders} onChange={(e) => setForm((f) => ({ ...f, prepTimeAutoExtendThresholdOrders: e.target.value }))} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 150px' }}>
            <label htmlFor="fd-loc-auto-extend-per-order" title={t('food.merchant.prepAutoExtendHint')}>{t('food.merchant.prepAutoExtendPerOrder')}</label>
            <input id="fd-loc-auto-extend-per-order" type="number" min="0" max="60" step="1" value={form.prepTimeAutoExtendPerOrderMin} onChange={(e) => setForm((f) => ({ ...f, prepTimeAutoExtendPerOrderMin: e.target.value }))} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 170px' }}>
            <label htmlFor="fd-loc-kitchen-fire">{t('food.merchant.kitchenFireMode')}</label>
            <select id="fd-loc-kitchen-fire" value={form.kitchenFireMode} onChange={(e) => setForm((f) => ({ ...f, kitchenFireMode: e.target.value }))}>
              <option value="">{t('food.merchant.kitchenFireInherit')}</option>
              <option value="on_send">{t('food.merchant.kitchenFireOnSend')}</option>
              <option value="on_pay">{t('food.merchant.kitchenFireOnPay')}</option>
            </select>
          </div>
          <div className="fd-field" style={{ flex: '0 1 130px' }}>
            <label htmlFor="fd-loc-day-start">{t('food.merchant.dayStartHour')}</label>
            <input id="fd-loc-day-start" type="number" min="0" max="23" step="1" value={form.dayStartHour} onChange={(e) => setForm((f) => ({ ...f, dayStartHour: e.target.value }))} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 100px' }}>
            <label htmlFor="fd-loc-lat">{t('food.merchant.latitude')}</label>
            <input id="fd-loc-lat" value={form.latitude} onChange={(e) => setForm((f) => ({ ...f, latitude: e.target.value }))} />
          </div>
          <div className="fd-field" style={{ flex: '0 1 100px' }}>
            <label htmlFor="fd-loc-lng">{t('food.merchant.longitude')}</label>
            <input id="fd-loc-lng" value={form.longitude} onChange={(e) => setForm((f) => ({ ...f, longitude: e.target.value }))} />
          </div>
          <label className="fd-field" style={{ flex: '1 1 180px', justifyContent: 'flex-end' }}>
            <span>
              <input
                type="checkbox"
                checked={form.isPrimary}
                onChange={(e) => setForm((f) => ({ ...f, isPrimary: e.target.checked }))} data-track="ui.dbbd615872.5"
              />{' '}
              {t('food.merchant.locationMakePrimary')}
            </span>
          </label>
        </div>
        <fieldset style={{ border: 'none', padding: 0, margin: '0.75rem 0 0' }}>
          <legend className="fd-card-meta" style={{ marginBottom: '0.5rem' }}>{t('food.merchant.hoursTitle')}</legend>
          {dayHours.map((day, index) => (
            <div key={WEEKDAY_KEYS[index]} style={{ marginBottom: '0.65rem' }}>
              <div className="fd-row" style={{ gap: '0.5rem', alignItems: 'center', marginBottom: '0.25rem' }}>
                <span style={{ flex: '0 0 44px' }}>{weekDayLabel(index)}</span>
                <label>
                  <input
                    type="checkbox"
                    checked={day.closed}
                    onChange={(e) => updateDay(index, { closed: e.target.checked })} data-track="ui.dbbd615872.6"
                  />{' '}
                  {t('food.merchant.hoursClosed')}
                </label>
                {!day.closed && (
                  <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => addRange(index)} data-track="ui.dbbd615872.8">
                    {t('food.merchant.addHoursRange')}
                  </button>
                )}
              </div>
              {day.ranges.map((range, rangeIndex) => (
                <div key={`${WEEKDAY_KEYS[index]}-${rangeIndex}`} className="fd-row" style={{ gap: '0.5rem', alignItems: 'center', margin: '0.25rem 0 0 3rem', flexWrap: 'wrap' }}>
                  <span className="fd-card-meta" style={{ flex: '0 0 44px' }}>{t('food.merchant.hoursRangeLabel', { number: rangeIndex + 1 })}</span>
                  <label>
                    {t('food.merchant.openTime')}{' '}
                    <input type="time" aria-label={`${weekDayLabel(index)} ${t('food.merchant.openTime')} ${rangeIndex + 1}`} value={range.open} disabled={day.closed} onChange={(e) => updateRange(index, rangeIndex, { open: e.target.value })} />
                  </label>
                  <label>
                    {t('food.merchant.closeTime')}{' '}
                    <input type="time" aria-label={`${weekDayLabel(index)} ${t('food.merchant.closeTime')} ${rangeIndex + 1}`} value={range.close} disabled={day.closed} onChange={(e) => updateRange(index, rangeIndex, { close: e.target.value })} />
                  </label>
                  {day.ranges.length > 1 && (
                    <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => removeRange(index, rangeIndex)} disabled={day.closed} data-track="ui.dbbd615872.9">
                      {t('food.merchant.removeHoursRange')}
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))}
        </fieldset>
        <fieldset style={{ border: 'none', padding: 0, margin: '0.75rem 0 0' }}>
          <legend className="fd-card-meta" style={{ marginBottom: '0.25rem' }}>{t('food.merchant.specialDatesTitle')}</legend>
          <p className="fd-card-meta" style={{ margin: '0 0 0.5rem' }}>{t('food.merchant.specialDatesHint')}</p>
          {specialDates.map((entry, index) => (
            <div key={`${entry.date || 'new'}-${index}`} className="fd-row" style={{ gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
              <label>
                {t('food.merchant.specialDate')}{' '}
                <input type="date" aria-label={`${t('food.merchant.specialDate')} ${index + 1}`} value={entry.date} onChange={(e) => updateSpecialDate(index, { date: e.target.value })} />
              </label>
              <label>
                <input type="checkbox" checked={entry.closed} onChange={(e) => updateSpecialDate(index, { closed: e.target.checked })} data-track="ui.dbbd615872.11" />{' '}
                {t('food.merchant.specialDateClosed')}
              </label>
              {!entry.closed && entry.ranges.map((range, rangeIndex) => (
                <span key={`${index}-${rangeIndex}`}>
                  <label>{t('food.merchant.openTime')}{' '}<input type="time" aria-label={`${t('food.merchant.specialDate')} ${index + 1} ${t('food.merchant.openTime')}`} value={range.open} onChange={(e) => updateSpecialDateRange(index, rangeIndex, { open: e.target.value })} /></label>{' '}
                  <label>{t('food.merchant.closeTime')}{' '}<input type="time" aria-label={`${t('food.merchant.specialDate')} ${index + 1} ${t('food.merchant.closeTime')}`} value={range.close} onChange={(e) => updateSpecialDateRange(index, rangeIndex, { close: e.target.value })} /></label>
                </span>
              ))}
              <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={() => removeSpecialDate(index)} data-track="ui.dbbd615872.12">{t('food.merchant.specialDateRemove')}</button>
            </div>
          ))}
          <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={addSpecialDate} data-track="ui.dbbd615872.13">{t('food.merchant.specialDateAdd')}</button>
        </fieldset>
        <div className="fd-row" style={{ gap: '0.75rem', marginTop: '0.75rem' }}>
          <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={resolveCoordinates} disabled={geocoding} data-track="ui.dbbd615872.2">
            {geocoding ? t('food.common.loading') : t('food.merchant.findCoordinates')}
          </button>
          <button type="submit" className="fd-btn fd-btn-sm" disabled={saving || geocoding || loading || sectionErrors.locations || sectionErrors.regions} data-track="ui.dbbd615872.3">
            {saving
              ? t('food.common.saving')
              : editingId ? t('food.merchant.locationSaveChanges') : t('food.merchant.addLocation')}
          </button>
          {editingId && (
            <button type="button" className="fd-btn fd-btn-secondary fd-btn-sm" onClick={resetForm} disabled={saving} data-track="ui.dbbd615872.7">
              {t('food.common.cancel')}
            </button>
          )}
        </div>
      </form>}
      {!loading && !sectionErrors.locations && editingId && locations.some(loc=>String(loc.id)===String(editingId)) && <StoreMenuPanel restaurant={restaurant} locationId={editingId} t={t} />}
      {!loading && !sectionErrors.locations && editingId && locations.some(loc=>String(loc.id)===String(editingId)) && <TaxRulesPanel restaurant={restaurant} locationId={editingId} t={t} />}
      <RestaurantLocationAccessPanel restaurant={restaurant} t={t} />
    </div>
  );
}
