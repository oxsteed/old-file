import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../context/AuthContext';
import { createSourcingRequest } from '../../api/logistics';
import { listLanes, checkLaneAccess } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import UnsavedChangesGuard from '../../components/logistics/UnsavedChangesGuard';
import SectionLoadError from '../../components/SectionLoadError';
import toast from 'react-hot-toast';
import QuickCompose, { QuickModeToggle } from '../../components/quick/QuickCompose';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/LogisticsBuyerExperience.css';

const countryCode = value => /^[a-z]{2}$/i.test(String(value || '').trim()) ? String(value).trim().toUpperCase() : '';

const CATEGORIES = [
  ['Electronics', 'electronics'],
  ['Apparel & Clothing', 'apparelClothing'],
  ['Food & Beverage', 'foodBeverage'],
  ['Building Materials', 'buildingMaterials'],
  ['Tools & Hardware', 'toolsHardware'],
  ['Health & Beauty', 'healthBeauty'],
  ['Home Goods', 'homeGoods'],
  ['Agricultural Products', 'agriculturalProducts'],
  ['Auto Parts', 'autoParts'],
  ['Packaging', 'packaging'],
  ['Machinery', 'machinery'],
  ['Medical Supplies', 'medicalSupplies'],
  ['Other', 'other'],
];

const UNIT_OPTIONS = [
  ['unit', 'unit'],
  ['pair', 'pair'],
  ['set', 'set'],
  ['box', 'box'],
  ['carton', 'carton'],
  ['pallet', 'pallet'],
  ['kg', 'kg'],
  ['liter', 'liter'],
  ['meter', 'meter'],
];

const QUICK_REQUEST_FIELDS = ['title', 'category', 'target_qty', 'target_unit', 'target_price_usd', 'deadline', 'destination_country', 'destination_city'];
function pickRequestFields(values) {
  return Object.fromEntries(QUICK_REQUEST_FIELDS.filter((key) => values[key] !== undefined && values[key] !== null).map((key) => [key, String(values[key])]));
}

const FREIGHT_OPTIONS = [
  ['air', 'air'],
  ['sea_fcl', 'seaFcl'],
  ['sea_lcl', 'seaLcl'],
  ['road', 'road'],
  ['rail', 'rail'],
  ['courier', 'courier'],
  ['express', 'express'],
];

/**
 * NewRequestPage - multi-step sourcing request form (Phase 2 refactor).
 *
 * Shared LogisticsLayout for navigation; the step indicator is now
 * keyboard-operable native buttons; leaving a dirty form asks for
 * confirmation (unsaved-change guard). Longer form stays on a full page.
 */
export default function NewRequestPage() {
  const { t }    = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const { user } = useAuth();
  const navigate = useNavigate();
  const [lanes, setLanes]     = useState([]);
  const [laneAccess, setLaneAccess] = useState(null);
  const [checkedLaneKey, setCheckedLaneKey] = useState(null);
  const submitLock = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [step, setStep]       = useState(1);
  const [form, setForm]       = useState({
    title: '', category: '', description: '', specs: '',
    target_qty: '', target_unit: 'unit', target_price_usd: '',
    budget_max_usd: '', destination_country: '', destination_city: '',
    lane_id: '', preferred_freight: '', private_label: false,
    custom_mfg: false, deadline: '', notes: '',
  });

  // D-3082: lanes and lane access settle independently. Failure is
  // named with retry and keeps stale rows; unknown lane access
  // blocks advancing instead of reading as allowed.
  const [lanesError, setLanesError] = useState(false);
  const [laneAccessError, setLaneAccessError] = useState(false);
  const [laneAccessRetry, setLaneAccessRetry] = useState(0);
  const loadLanes = useCallback(async () => {
    try { const r = await listLanes(); setLanes(r.data || []); setLanesError(false); }
    catch { setLanesError(true); }
  }, []);
  useEffect(() => { loadLanes(); }, [loadLanes]);

  const accessKey = (values) => JSON.stringify([String(values.lane_id || ''), countryCode(values.destination_country) || user?.country_code || '', user?.id ?? '', user?.role || '', Boolean(user?.business_verified || user?.is_business_verified), laneAccessRetry]);
  const currentLaneKey = accessKey(form);
  const laneVerified = !form.lane_id || ((!form.destination_country || countryCode(form.destination_country)) && !laneAccessError && checkedLaneKey === currentLaneKey && laneAccess?.allowed === true);
  const currentLaneAccess = checkedLaneKey === currentLaneKey ? laneAccess : null;
  useEffect(() => {
    setLaneAccess(null); setCheckedLaneKey(null); setLaneAccessError(false);
    if (!form.lane_id || !user) {
      setLaneAccess(null);
      setLaneAccessError(false);
      return;
    }
    let cancelled = false;
    checkLaneAccess(form.lane_id, {
      role: user.role,
      country: countryCode(form.destination_country) || user.country_code || '',
      business_verified: String(Boolean(user.business_verified || user.is_business_verified)),
    }).then((res) => { if (!cancelled) { setLaneAccess(res.data || null); setCheckedLaneKey(currentLaneKey); setLaneAccessError(false); } })
      .catch(() => { if (!cancelled) setLaneAccessError(true); });
    return () => { cancelled = true; };
  }, [currentLaneKey, user]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const formDirty = !submitting && (
    form.title !== '' || form.category !== '' || form.description !== '' || form.specs !== '' ||
    form.target_qty !== '' || form.target_price_usd !== '' || form.budget_max_usd !== '' ||
    form.destination_country !== '' || form.destination_city !== '' || form.lane_id !== '' ||
    form.preferred_freight !== '' || form.private_label || form.custom_mfg || form.deadline !== '' ||
    form.notes !== ''
  );

  const handleSubmit = async (override) => {
    const source = override && typeof override === 'object' && !override.nativeEvent ? override : form;
    if (submitLock.current) return;
    if (!source.title?.trim() || !source.category) {
      toast.error(tx('logistics.requests.requiredFields', 'Title and category are required'));
      return;
    }
    if (source.destination_country && !countryCode(source.destination_country)) {
      toast.error(`${tx('logistics.requests.destCountry', 'Destination country')}: ${tx('logistics.requests.destCountryPlaceholder', 'e.g. US, HT, CA')}`);
      return;
    }
    // A quick draft can change destination after detailed lane selection;
    // never borrow the previously visible lane-access result for that source.
    if (source.lane_id && (checkedLaneKey !== accessKey(source) || laneAccessError || laneAccess?.allowed !== true)) {
      toast.error(tx('logistics.requests.laneChecks', 'Lane access and approval checks'));
      return;
    }
    submitLock.current = true;
    setSubmitting(true);
    try {
      const data = { ...source, destination_country: countryCode(source.destination_country) || null };
      // Nullable SQL types cannot receive empty input strings. Keep every
      // supplied value, including numeric zero, and omit only blank fields.
      for (const field of ['lane_id', 'target_qty', 'target_price_usd', 'budget_max_usd', 'preferred_freight', 'deadline']) {
        if (data[field] === '') data[field] = null;
      }
      if (data.specs) { try { data.specs = JSON.parse(data.specs); } catch { data.specs = { notes: data.specs }; } }
      const r = await createSourcingRequest(data);
      toast.success(tx('logistics.requests.created', 'Sourcing request submitted!'));
      navigate(`/logistics/requests/${r.data.id}`);
    } catch {
      toast.error(t('logistics.marketplace.error'));
    } finally {
      submitLock.current = false; setSubmitting(false);
    }
  };

  const lane = lanes.find((row) => String(row.id) === String(form.lane_id)) || null;

  // Quick create Q10: "What do you want to source?" drafts title, category,
  // quantity/unit, target price and deadline from one box. Lane access and
  // compliance checks are unchanged (they run when a lane is picked in
  // Detailed); the server's required fields (title, category) are derived.
  const [quickMode, setQuickMode] = useState('quick');
  const categoryOptions = CATEGORIES.map(([value, key]) => ({ value, label: tx(`logistics.requests.category.${key}`, value) }));
  const unitOptions = UNIT_OPTIONS.map(([value, key]) => ({ value, label: tx(`logistics.requests.unitLabel.${key}`, value) }));
  const quickConfig = {
    domain: 'logistics',
    label: t('quickLogistics.label'),
    placeholder: t('quickLogistics.placeholder'),
    minLength: 10,
    composeFields: [
      { name: 'destination_country', label: tx('logistics.requests.destCountry', 'Destination country'), maxLength: 2, autoComplete: 'country' },
      { name: 'destination_city', label: tx('logistics.requests.destCity', 'Destination city'), maxLength: 100, autoComplete: 'address-level2' },
    ],
    suggestOptions: { allowed: CATEGORIES.map(([value]) => value) },
    derive: (fields) => ({
      title: fields.title,
      category: CATEGORIES.some(([value]) => value === fields.category) ? fields.category : 'Other',
      target_qty: fields.target_qty,
      target_unit: UNIT_OPTIONS.some(([value]) => value === fields.target_unit) ? fields.target_unit : 'unit',
      target_price_usd: fields.target_price_usd === '' || fields.target_price_usd == null ? '' : String(fields.target_price_usd),
      deadline: fields.deadline,
    }),
    review: {
      title: { name: 'title', label: tx('logistics.requests.titleLabel', 'Request Title'), minLength: 3, maxLength: 200, minMessage: tx('logistics.requests.requiredFields', 'Title and category are required') },
      chips: [
        { name: 'category', label: tx('logistics.requests.categoryLabel', 'Category'), type: 'select', options: categoryOptions, required: true },
        { name: 'target_qty', label: t('quickLogistics.quantity'), type: 'number', min: 0, inputMode: 'numeric' },
        { name: 'target_unit', label: t('quickLogistics.unit'), type: 'select', options: unitOptions },
        { name: 'target_price_usd', label: t('quickLogistics.targetPrice'), type: 'number', min: 0, step: '0.01', inputMode: 'decimal' },
        { name: 'deadline', label: t('quickLogistics.deadline'), type: 'date' },
      ],
      note: t('quickLogistics.note'),
      submitLabel: tx('logistics.requests.submit', 'Submit Request'),
    },
  };

  return (
    <PageShell>
      <LogisticsLayout
        className="logistics-experience logistics-buyer-experience logistics-request-experience"
        title={tx('logistics.requests.newTitle', 'New Sourcing Request')}
        subtitle={tx('logistics.requests.newSub', 'Tell us what you need. OxSteed will find suppliers and return quotes.')}
        showNav={false}
      >
        <UnsavedChangesGuard when={formDirty} />
        <div className="lx-workspaces" style={{ maxWidth: '45rem' }}>
          <div className="lx-back-row">
            <Link to="/logistics/sourcing" className="lx-link">← {tx('logistics.requests.back', 'Back to Sourcing')}</Link>
          </div>

          {/* Step indicator: completed steps are buttons (keyboard-operable). */}
          {quickMode === 'detailed' && <div className="lx-stepper" role="group" aria-label={tx('logistics.requests.stepsLabel', 'Request progress')}>
            {[1, 2, 3].map((s) => {
              const done = s < step;
              const current = s === step;
              const label = tx(`logistics.requests.step${s}Short`, `Step ${s}`);
              return done ? (
                <button
                  key={s}
                  type="button"
                  className="lx-step lx-step--done"
                  onClick={() => setStep(s)}
                  aria-label={tx('logistics.requests.goToStep', 'Go to {{label}}', { label })} data-track="ui.7c5201362b.1"
                >
                  <span>{label}</span>
                </button>
              ) : (
                <div
                  key={s}
                  className={`lx-step${current ? ' lx-step--current' : ''}`}
                  aria-current={current ? 'step' : undefined}
                  aria-label={label}
                >{label}</div>
              );
            })}
          </div>}

          <QuickModeToggle mode={quickMode} onChange={setQuickMode} className="qc-page-toggle" />
          {quickMode === 'quick' ? (
            <QuickCompose
              config={quickConfig}
              initialValues={{ ...form, destination_country: form.destination_country || countryCode(user?.country_code) || countryCode(user?.country), destination_city: form.destination_city || user?.city || '' }}
              onSwitchDetailed={(values) => { setForm((f) => ({ ...f, ...pickRequestFields(values), description: values.text || f.description })); setQuickMode('detailed'); }}
              onSubmit={async (values) => {
                const next = { ...form, ...pickRequestFields(values), description: values.text };
                setForm(next);
                await handleSubmit(next);
              }}
            />
          ) : (
          <div className="lx-card">
            {step === 1 && (
              <>
                <h2 className="lx-section-title lx-mb-4">
                  {tx('logistics.requests.step1', 'Step 1: What do you need?')}
                </h2>
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="lx-req-title">{tx('logistics.requests.titleLabel', 'Request Title')} *</label>
                  <input id="lx-req-title" className="lx-input" value={form.title} placeholder={tx('logistics.requests.titlePlaceholder', 'e.g. 500 Units of Industrial Safety Boots')}
                    onChange={(e) => set('title', e.target.value)} />
                </div>
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="lx-req-category">{tx('logistics.requests.categoryLabel', 'Category')} *</label>
                  <select id="lx-req-category" className="lx-select" value={form.category} onChange={(e) => set('category', e.target.value)}>
                    <option value="">{tx('logistics.requests.selectOption', '— Select —')}</option>
                    {CATEGORIES.map(([value, key]) => <option key={value} value={value}>{tx(`logistics.requests.category.${key}`, value)}</option>)}
                  </select>
                </div>
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="lx-req-description">{tx('logistics.requests.description', 'Description')}</label>
                  <textarea id="lx-req-description" className="lx-textarea" value={form.description}
                    placeholder={tx('logistics.requests.descriptionPlaceholder', 'Describe the product in detail: materials, dimensions, certifications needed…')}
                    onChange={(e) => set('description', e.target.value)} />
                </div>
                <div className="lx-form-grid-2">
                  <div className="lx-form-group">
                    <label className="lx-label" htmlFor="lx-req-qty">{tx('logistics.requests.targetQty', 'Target Quantity')}</label>
                    <input id="lx-req-qty" type="number" className="lx-input" value={form.target_qty} min="1"
                      onChange={(e) => set('target_qty', e.target.value)} />
                  </div>
                  <div className="lx-form-group">
                    <label className="lx-label" htmlFor="lx-req-unit">{tx('logistics.requests.unit', 'Unit')}</label>
                    <select id="lx-req-unit" className="lx-select" value={form.target_unit} onChange={(e) => set('target_unit', e.target.value)}>
                      {UNIT_OPTIONS.map(([value, key]) => <option key={value} value={value}>{tx(`logistics.requests.unitLabel.${key}`, value)}</option>)}
                    </select>
                  </div>
                </div>
                <div className="lx-form-grid-2">
                  <div className="lx-form-group">
                    <label className="lx-label" htmlFor="lx-req-price">{tx('logistics.requests.targetPrice', 'Target Price / Unit (USD)')}</label>
                    <input id="lx-req-price" type="number" className="lx-input" value={form.target_price_usd}
                      placeholder="0.00" onChange={(e) => set('target_price_usd', e.target.value)} />
                  </div>
                  <div className="lx-form-group">
                    <label className="lx-label" htmlFor="lx-req-budget">{tx('logistics.requests.budgetMax', 'Max Budget (USD)')}</label>
                    <input id="lx-req-budget" type="number" className="lx-input" value={form.budget_max_usd}
                      placeholder="0.00" onChange={(e) => set('budget_max_usd', e.target.value)} />
                  </div>
                </div>
                <div className="lx-btn-row lx-mt-6">
                  <button type="button" className="lx-btn-primary" disabled={!form.title.trim() || !form.category} onClick={() => setStep(2)} data-track="ui.7c5201362b.2">
                    {tx('common.next', 'Next')} →
                  </button>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <h2 className="lx-section-title lx-mb-4">
                  {tx('logistics.requests.step2', 'Step 2: Destination & Lane')}
                </h2>
                <div className="lx-form-grid-2">
                  <div className="lx-form-group">
                    <label className="lx-label" htmlFor="lx-req-dest-country">{tx('logistics.requests.destCountry', 'Destination Country')}</label>
                    <input id="lx-req-dest-country" className="lx-input" value={form.destination_country} maxLength={2}
                      placeholder={tx('logistics.requests.destCountryPlaceholder', 'e.g. US, HT, CA')} onChange={(e) => set('destination_country', e.target.value.toUpperCase())} />
                  </div>
                  <div className="lx-form-group">
                    <label className="lx-label" htmlFor="lx-req-dest-city">{tx('logistics.requests.destCity', 'Destination City')}</label>
                    <input id="lx-req-dest-city" className="lx-input" value={form.destination_city}
                      onChange={(e) => set('destination_city', e.target.value)} />
                  </div>
                </div>
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="lx-req-lane">{tx('logistics.requests.lane', 'Logistics Lane')}</label>
                  <select id="lx-req-lane" className="lx-select" value={form.lane_id} onChange={(e) => set('lane_id', e.target.value)}>
                    <option value="">{tx('logistics.requests.letOxsteedChoose', '— Let OxSteed choose —')}</option>
                    {lanes.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({l.origin_country} → {l.destination_country}) · {l.risk_tier}
                      </option>
                    ))}
                  </select>
                  {lanesError && <SectionLoadError compact onRetry={loadLanes} />}
                </div>
                {form.lane_id && !laneAccessError && !currentLaneAccess && <p role="status">{tx('common.loading', 'Loading…')}</p>}
                {laneAccessError && <SectionLoadError compact onRetry={() => setLaneAccessRetry((n) => n + 1)} />}
                {lane && (
                  <div className="lx-callout lx-mb-4">
                    <strong>{tx('logistics.requests.laneChecks', 'Lane access and approval checks')}</strong>
                    <div className="lx-callout-row">
                      <div>{tx('logistics.requests.riskTier', 'Risk tier')}: <strong>{lane.risk_tier}</strong> · {tx('logistics.requests.customsComplexity', 'Customs complexity')}: <strong>{lane.customs_complexity}/5</strong></div>
                      {currentLaneAccess?.allowed === false && (
                        <div style={{ color: 'var(--color-error)', fontWeight: 700 }}>{tx('logistics.requests.laneBlocked', 'This lane is currently blocked for your role or destination context: {{reason}}', { reason: currentLaneAccess.reason })}</div>
                      )}
                      {lane.requires_business_verification && (
                        <div style={{ color: 'var(--color-warning)' }}>{tx('logistics.requests.laneBusinessVerification', 'Business verification is required to run this lane as a verified buyer.')}</div>
                      )}
                      {lane.requires_reseller_approval && (
                        <div style={{ color: 'var(--color-info)' }}>{tx('logistics.requests.laneResellerApproval', 'Reseller/distributor approval is required before this lane can be used for resale flows.')}</div>
                      )}
                      {(lane.requires_manual_approval || currentLaneAccess?.requiresManualApproval) && (
                        <div style={{ color: 'var(--color-error)' }}>{tx('logistics.requests.laneManualApproval', 'Manual compliance approval is required before this request can move into quoting or procurement.')}</div>
                      )}
                    </div>
                  </div>
                )}
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="lx-req-freight">{tx('logistics.requests.freightPreference', 'Preferred Freight')}</label>
                  <select id="lx-req-freight" className="lx-select" value={form.preferred_freight} onChange={(e) => set('preferred_freight', e.target.value)}>
                    <option value="">{tx('logistics.requests.anyOption', '— Any —')}</option>
                    {FREIGHT_OPTIONS.map(([value, key]) => <option key={value} value={value}>{tx(`logistics.requests.freight.${key}`, value.replace(/_/g, ' '))}</option>)}
                  </select>
                </div>
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="lx-req-deadline">{tx('logistics.requests.deadline', 'Deadline')}</label>
                  <input id="lx-req-deadline" type="date" className="lx-input" value={form.deadline} onChange={(e) => set('deadline', e.target.value)} />
                </div>
                <div className="lx-btn-row">
                  <label className="lx-t-small lx-t-semibold" style={{ display: 'flex', gap: '.4rem', alignItems: 'center', minBlockSize: '2.75rem' }}>
                    <input type="checkbox" checked={form.private_label} onChange={(e) => set('private_label', e.target.checked)} data-track="ui.7c5201362b.3" />
                    {tx('logistics.requests.privateLabel', 'Private Label')}
                  </label>
                  <label className="lx-t-small lx-t-semibold" style={{ display: 'flex', gap: '.4rem', alignItems: 'center', minBlockSize: '2.75rem' }}>
                    <input type="checkbox" checked={form.custom_mfg} onChange={(e) => set('custom_mfg', e.target.checked)} data-track="ui.7c5201362b.4" />
                    {tx('logistics.requests.customMfg', 'Custom Manufacturing')}
                  </label>
                </div>
                <div className="lx-btn-row lx-mt-6">
                  <button type="button" className="lx-btn-secondary" onClick={() => setStep(1)} data-track="ui.7c5201362b.5">← {tx('common.back', 'Back')}</button>
                  <button type="button" className="lx-btn-primary" disabled={!laneVerified} onClick={() => setStep(3)} data-track="ui.7c5201362b.6">{tx('common.next', 'Next')} →</button>
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <h2 className="lx-section-title lx-mb-4">
                  {tx('logistics.requests.step3', 'Step 3: Review & Submit')}
                </h2>
                <div className="lx-review-box">
                  {[
                    [tx('logistics.requests.review.title', 'Title'), form.title],
                    [tx('logistics.requests.review.category', 'Category'), form.category],
                    [tx('logistics.requests.review.quantity', 'Quantity'), form.target_qty ? `${form.target_qty} ${form.target_unit}` : '—'],
                    [tx('logistics.requests.review.targetPrice', 'Target Price'), form.target_price_usd ? `$${form.target_price_usd}/unit` : '—'],
                    [tx('logistics.requests.review.destination', 'Destination'), [form.destination_city, form.destination_country].filter(Boolean).join(', ') || '—'],
                    [tx('logistics.requests.review.deadline', 'Deadline'), form.deadline || '—'],
                    [tx('logistics.requests.review.privateLabel', 'Private Label'), form.private_label ? tx('logistics.requests.review.yes', 'Yes') : tx('logistics.requests.review.no', 'No')],
                  ].map(([k, v]) => (
                    <div key={k} className="lx-review-row">
                      <span className="lx-kv-label">{k}</span>
                      <span className="lx-kv-value">{v}</span>
                    </div>
                  ))}
                </div>
                <div className="lx-form-group">
                  <label className="lx-label" htmlFor="lx-req-notes">{tx('logistics.requests.additionalNotes', 'Additional Notes')}</label>
                  <textarea id="lx-req-notes" className="lx-textarea" value={form.notes}
                    placeholder={tx('logistics.requests.notesPlaceholder', 'Any other context for the sourcing team…')}
                    onChange={(e) => set('notes', e.target.value)} />
                </div>
                <div className="lx-btn-row lx-mt-6">
                  {!laneVerified && <p role="status">{tx('logistics.requests.laneChecks', 'Lane access and approval checks')}</p>}
                  <button type="button" className="lx-btn-secondary" onClick={() => setStep(2)} data-track="ui.7c5201362b.7">← {tx('common.back', 'Back')}</button>
                  <button type="button" className="lx-btn-primary" onClick={handleSubmit} disabled={submitting || !laneVerified} data-track="ui.7c5201362b.8">
                    {submitting ? tx('common.loading', 'Submitting…') : tx('logistics.requests.submit', 'Submit Request')}
                  </button>
                </div>
              </>
            )}
          </div>
          )}
        </div>
      </LogisticsLayout>
    </PageShell>
  );
}
