import UnsavedChangesGuard from './UnsavedChangesGuard';
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { listLanes } from '../../api/logistics';
import toast from 'react-hot-toast';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/LogisticsExperience.css';
import '../../styles/logistics/CampaignExperience.css';
import SectionLoadError from '../SectionLoadError';

const EMPTY_FORM = {
  title: '',
  description: '',
  lane_id: '',
  target_moq: '',
  close_date: '',
  lock_date: '',
  expected_ship_date: '',
  expected_arrival_date: '',
  unit_product_cost_usd: '',
  unit_freight_est_usd: '',
  deposit_pct: '0.30',
  cancellation_policy: '',
  max_participants: '',
};

// DB ISO timestamps (or date strings) -> yyyy-mm-dd for <input type="date">.
function toDateInput(value) {
  if (!value) return '';
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

const asString = (value) => (value === null || value === undefined || value === '' ? '' : String(value));

function buildInitialForm(campaign) {
  if (!campaign) return { ...EMPTY_FORM };
  return {
    title: campaign.title || '',
    description: campaign.description || '',
    lane_id: campaign.lane_id ? String(campaign.lane_id) : '',
    target_moq: asString(campaign.target_moq),
    close_date: toDateInput(campaign.close_date),
    lock_date: toDateInput(campaign.lock_date),
    expected_ship_date: toDateInput(campaign.expected_ship_date),
    expected_arrival_date: toDateInput(campaign.expected_arrival_date),
    unit_product_cost_usd: asString(campaign.unit_product_cost_usd),
    unit_freight_est_usd: asString(campaign.unit_freight_est_usd),
    deposit_pct: asString(campaign.deposit_pct),
    cancellation_policy: campaign.cancellation_policy || '',
    max_participants: asString(campaign.max_participants),
  };
}

/**
 * CampaignDraftForm - shared create/edit form for pooled campaign drafts
 * (per spec: longer forms use full pages, not modals).
 *
 * Props:
 *  - mode: 'create' | 'edit'
 *  - initialCampaign: raw campaign object used to pre-fill in edit mode
 *    (the form only mounts once it is loaded, so the initial state is final)
 *  - onSubmit: async (payload) => responseData
 *  - onSuccess: (responseData) => void — e.g. navigate to the detail page
 *  - submitLabel, heading, subheading, backTo, backLabel,
 *    successMessage, errorMessage: localized page/form copy
 */
export default function CampaignDraftForm({
  mode = 'create',
  initialCampaign = null,
  onSubmit,
  onSuccess,
  submitLabel,
  heading,
  subheading,
  backTo,
  backLabel,
  successMessage,
  errorMessage,
}) {
  const { t } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });

  const [lanes, setLanes] = useState([]);
  const [lanesError, setLanesError] = useState(false);
  const [lanesLoading,setLanesLoading]=useState(true);
  const laneSequence=useRef(0);
  const uid=useId();
  const [baseline] = useState(() => buildInitialForm(initialCampaign));
  const [form, setForm] = useState(() => buildInitialForm(initialCampaign));
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [submitError,setSubmitError]=useState('');

  const loadLanes=useCallback(async()=>{
    const sequence=++laneSequence.current;
    setLanesLoading(true);setLanesError(false);
    try{
      const r=await listLanes({limit:200});
      if(sequence!==laneSequence.current)return;
      const rows=r?.data||r?.lanes;
      if(!Array.isArray(rows))throw new Error('Invalid lane list');
      setLanes(rows);
    }catch{if(sequence===laneSequence.current)setLanesError(true);}
    finally{if(sequence===laneSequence.current)setLanesLoading(false);}
  },[]);
  useEffect(()=>{loadLanes();return()=>{laneSequence.current++;};},[loadLanes]);

  const set = (k, v) => {
    setForm((f) => ({ ...f, [k]: v }));
    setFieldErrors((e) => ({ ...e, [k]: undefined }));
  };

  // Create mode: dirty once anything is entered. Edit mode: dirty once any
  // field differs from the loaded draft.
  const dirty = Object.keys(form).some(k=>String(form[k]??'')!==String(baseline[k]??''));

  const selectedLane = lanes.find((l) => String(l.id) === String(form.lane_id));

  const validate = () => {
    const errors = {};
    if (!form.title.trim()) errors.title = tx('logistics.campaigns.new.titleRequired', 'A title is required.');
    if (!/^\d+$/.test(form.lane_id) || !Number.isSafeInteger(Number(form.lane_id)) || Number(form.lane_id)<1) errors.lane_id = tx('logistics.campaigns.new.laneRequired', 'Choose a trade lane.');
    if (!form.target_moq || !Number.isSafeInteger(Number(form.target_moq)) || Number(form.target_moq) < 1) {
      errors.target_moq = tx('logistics.campaigns.new.moqRequired', 'Enter a minimum quantity of at least 1.');
    }
    if(form.max_participants!==''&&(!Number.isSafeInteger(Number(form.max_participants))||Number(form.max_participants)<1)) errors.max_participants=tx('logistics.campaigns.new.moqRequired','Enter a minimum quantity of at least 1.');
    for(const field of ['unit_product_cost_usd','unit_freight_est_usd']){
      if((mode!=='edit'||form[field]!==baseline[field])&&form[field]!==''&&(!/^\d+(?:\.\d{1,2})?$/.test(form[field])||!Number.isSafeInteger(Math.round(Number(form[field])*100))))errors[field]=t('logisticsCampaignRedesign.amountInvalid');
    }
    if(form.deposit_pct!==''&&(!Number.isFinite(Number(form.deposit_pct))||Number(form.deposit_pct)<0||Number(form.deposit_pct)>1)) errors.deposit_pct=t('logisticsCampaignRedesign.depositInvalid');
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if(saving||lanesLoading||lanesError||!validate())return;
    if(mode==='edit'&&!dirty)return;
    setSaving(true);setSubmitError('');
    try {
      const payload = {
        title: form.title.trim(),
        description: form.description.trim() || null,
        lane_id: Number(form.lane_id),
        target_moq: Number(form.target_moq),
        close_date: form.close_date || null,
        lock_date: form.lock_date || null,
        expected_ship_date: form.expected_ship_date || null,
        expected_arrival_date: form.expected_arrival_date || null,
        unit_product_cost_usd: form.unit_product_cost_usd === '' ? null : Number(form.unit_product_cost_usd),
        unit_freight_est_usd: form.unit_freight_est_usd === '' ? null : Number(form.unit_freight_est_usd),
        deposit_pct: form.deposit_pct === '' ? 0.30 : Number(form.deposit_pct),
        cancellation_policy: form.cancellation_policy.trim() || null,
        max_participants: form.max_participants === '' ? null : Number(form.max_participants),
      };
      // PATCH only fields the organizer actually changed. A public-safe
      // detail omits private product/freight pricing even for some owners;
      // never replace those unknown values with null on an unrelated edit.
      const outgoing=mode==='edit'?Object.fromEntries(Object.entries(payload).filter(([key])=>String(form[key]??'')!==String(baseline[key]??''))):payload;
      const res = await onSubmit(outgoing);
      toast.success(successMessage);
      if (onSuccess) onSuccess(res);
    } catch (err) {
      const data = err.response?.data;
      const msg = data?.error || data?.message || err.message;
      const blockerCodes = data?.fields?.blockers || [];
      setSubmitError(errorMessage);
      toast.error(
        blockerCodes.length
          ? `${msg}: ${blockerCodes.map((b) => b.code?.replace(/_/g, ' ')).join('; ')}`
          : (msg || errorMessage)
      );
    } finally {
      setSaving(false);
    }
  };

  const err = (key) => fieldErrors[key] && (
    <div id={uid+'-'+key+'-error'} role="alert" style={{ color: 'var(--color-error)', fontSize: '.8rem', marginTop: '.25rem', fontWeight: 600 }}>
      {fieldErrors[key]}
    </div>
  );

  return (
    <div className="lx-page logistics-experience lx-campaign-draft">
      <UnsavedChangesGuard when={dirty && !saving} />
      <div style={{ marginBottom: '1rem' }}>
        <Link to={backTo} className="lx-link"
          >
          ← {backLabel}
        </Link>
      </div>

      <div className="lx-page-header">
        <h1 className="lx-page-title">{heading}</h1>
        <p className="lx-page-sub">{subheading}</p>
      </div>

      <form className="lx-card logistics-panel" onSubmit={handleSubmit} data-track="ui.49286a6942.1">
        <div className="lx-form-group">
          <label htmlFor={uid+'-title'} className="lx-label">{tx('logistics.campaigns.new.fieldTitle', 'Campaign title')} *</label>
          <input className="lx-input" id={uid+'-title'} aria-invalid={!!fieldErrors.title} aria-describedby={fieldErrors.title?uid+'-title-error':undefined} value={form.title} maxLength={300}
            placeholder={tx('logistics.campaigns.new.titlePlaceholder', 'e.g. 2,000 units of solar lanterns')}
            onChange={(e) => set('title', e.target.value)} />
          {err('title')}
        </div>

        <div className="lx-form-group">
          <label htmlFor={uid+'-description'} className="lx-label">{tx('logistics.campaigns.new.fieldDescription', 'Description')}</label>
          <textarea className="lx-textarea" id={uid+'-description'} aria-invalid={!!fieldErrors.description} aria-describedby={fieldErrors.description?uid+'-description-error':undefined} value={form.description} rows={4}
            placeholder={tx('logistics.campaigns.new.descriptionPlaceholder',
              'What are buyers getting? Key specs, quantities, and what makes this campaign worth joining.')}
            onChange={(e) => set('description', e.target.value)} />
        </div>

        <div className="lx-form-group">
          <label htmlFor={uid+'-lane_id'} className="lx-label">{tx('logistics.campaigns.new.fieldLane', 'Trade lane')} *</label>
          <select className="lx-select" disabled={lanesLoading||lanesError} id={uid+'-lane_id'} aria-invalid={!!fieldErrors.lane_id} aria-describedby={fieldErrors.lane_id?uid+'-lane_id-error':undefined} value={form.lane_id} onChange={(e) => set('lane_id', e.target.value)}>
            <option value="">{tx('logistics.campaigns.new.lanePlaceholder', 'Select a trade lane')}</option>
            {form.lane_id && !selectedLane && <option value={form.lane_id}>#{form.lane_id}</option>}
            {lanes.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name} ({l.origin_country} → {l.destination_country}){l.risk_tier ? ` · ${l.risk_tier}` : ''}
              </option>
            ))}
          </select>
          {lanesLoading && <p role="status">{t('logistics.modal.loading')}</p>}
          {lanesError && <SectionLoadError compact onRetry={loadLanes} />}
          {err('lane_id')}
        </div>

        {selectedLane && (
          <div className="lx-lane-notes" style={{ background: 'var(--color-surface-2)', border: '1px solid var(--color-border)', borderRadius: '.75rem', padding: '1rem', marginBottom: '1rem', fontSize: '.85rem', lineHeight: 1.7 }}>
            <strong>{tx('logistics.campaigns.new.laneChecks', 'Lane checks')}</strong>
            <div>{tx('logistics.campaigns.new.riskTier', 'Risk tier')}: <strong>{selectedLane.risk_tier || '—'}</strong></div>
            {selectedLane.requires_business_verification && (
              <div style={{ color: 'var(--color-primary)' }}>{tx('logistics.campaigns.new.laneNeedsBusiness',
                'Business verification is required to run a campaign on this lane.')}</div>
            )}
            {selectedLane.requires_manual_approval && (
              <div style={{ color: 'var(--color-error)' }}>{tx('logistics.campaigns.new.laneNeedsManual',
                'Manual compliance approval is required before this campaign can be published.')}</div>
            )}
          </div>
        )}

        <div className="lx-campaign-form-grid">
          <div className="lx-form-group">
            <label htmlFor={uid+'-target_moq'} className="lx-label">{tx('logistics.campaigns.new.fieldTargetMoq', 'Minimum quantity (MOQ)')} *</label>
            <input type="number" min="1" step="1" className="lx-input" id={uid+'-target_moq'} aria-invalid={!!fieldErrors.target_moq} aria-describedby={fieldErrors.target_moq?uid+'-target_moq-error':undefined} value={form.target_moq}
              onChange={(e) => set('target_moq', e.target.value)} />
            {err('target_moq')}
          </div>
          <div className="lx-form-group">
            <label htmlFor={uid+'-max_participants'} className="lx-label">{tx('logistics.campaigns.new.fieldMaxParticipants', 'Max participants (optional)')}</label>
            <input type="number" min="1" step="1" className="lx-input" id={uid+'-max_participants'} aria-invalid={!!fieldErrors.max_participants} aria-describedby={fieldErrors.max_participants?uid+'-max_participants-error':undefined} value={form.max_participants}
              onChange={(e) => set('max_participants', e.target.value)} />{err('max_participants')}
          </div>
        </div>

        <div className="lx-campaign-form-grid">
          <div className="lx-form-group">
            <label htmlFor={uid+'-close_date'} className="lx-label">{tx('logistics.campaigns.new.fieldCloseDate', 'Pledge close date')}</label>
            <input type="date" className="lx-input" id={uid+'-close_date'} aria-invalid={!!fieldErrors.close_date} aria-describedby={fieldErrors.close_date?uid+'-close_date-error':undefined} value={form.close_date}
              onChange={(e) => set('close_date', e.target.value)} />
          </div>
          <div className="lx-form-group">
            <label htmlFor={uid+'-lock_date'} className="lx-label">{tx('logistics.campaigns.new.fieldLockDate', 'Lock date')}</label>
            <input type="date" className="lx-input" id={uid+'-lock_date'} aria-invalid={!!fieldErrors.lock_date} aria-describedby={fieldErrors.lock_date?uid+'-lock_date-error':undefined} value={form.lock_date}
              onChange={(e) => set('lock_date', e.target.value)} />
          </div>
          <div className="lx-form-group">
            <label htmlFor={uid+'-expected_ship_date'} className="lx-label">{tx('logistics.campaigns.new.fieldShipDate', 'Expected ship date')}</label>
            <input type="date" className="lx-input" id={uid+'-expected_ship_date'} aria-invalid={!!fieldErrors.expected_ship_date} aria-describedby={fieldErrors.expected_ship_date?uid+'-expected_ship_date-error':undefined} value={form.expected_ship_date}
              onChange={(e) => set('expected_ship_date', e.target.value)} />
          </div>
          <div className="lx-form-group">
            <label htmlFor={uid+'-expected_arrival_date'} className="lx-label">{tx('logistics.campaigns.new.fieldArrivalDate', 'Expected arrival date')}</label>
            <input type="date" className="lx-input" id={uid+'-expected_arrival_date'} aria-invalid={!!fieldErrors.expected_arrival_date} aria-describedby={fieldErrors.expected_arrival_date?uid+'-expected_arrival_date-error':undefined} value={form.expected_arrival_date}
              onChange={(e) => set('expected_arrival_date', e.target.value)} />
          </div>
        </div>

        <h2 className="logistics-section">
          {tx('logistics.campaigns.new.pricingHeading', 'Pricing sketch')}
        </h2>
        <p style={{ color: 'var(--color-text-muted)', fontSize: '.85rem', marginBottom: '1rem' }}>
          {tx('logistics.campaigns.new.pricingHint',
            'A rough sketch is enough for the draft. OxSteed computes the landed cost; Operations confirms pricing at review.')}
        </p>
        {mode==='edit'&&['unit_product_cost_usd','unit_freight_est_usd'].some(k=>!Object.prototype.hasOwnProperty.call(initialCampaign||{},k))&&<p className="logistics-muted">{t('logisticsCampaignRedesign.pricingUnknown')}</p>}
        <div className="lx-campaign-form-grid">
          <div className="lx-form-group">
            <label htmlFor={uid+'-unit_product_cost_usd'} className="lx-label">{tx('logistics.campaigns.new.fieldUnitCost', 'Unit product cost (USD)')}</label>
            <input type="number" min="0" step={mode==='edit'&&form.unit_product_cost_usd===baseline.unit_product_cost_usd?'any':'0.01'} className="lx-input" id={uid+'-unit_product_cost_usd'} aria-invalid={!!fieldErrors.unit_product_cost_usd} aria-describedby={fieldErrors.unit_product_cost_usd?uid+'-unit_product_cost_usd-error':undefined} value={form.unit_product_cost_usd}
              onChange={(e) => set('unit_product_cost_usd', e.target.value)} />{err('unit_product_cost_usd')}
          </div>
          <div className="lx-form-group">
            <label htmlFor={uid+'-unit_freight_est_usd'} className="lx-label">{tx('logistics.campaigns.new.fieldFreight', 'Unit freight estimate (USD)')}</label>
            <input type="number" min="0" step={mode==='edit'&&form.unit_freight_est_usd===baseline.unit_freight_est_usd?'any':'0.01'} className="lx-input" id={uid+'-unit_freight_est_usd'} aria-invalid={!!fieldErrors.unit_freight_est_usd} aria-describedby={fieldErrors.unit_freight_est_usd?uid+'-unit_freight_est_usd-error':undefined} value={form.unit_freight_est_usd}
              onChange={(e) => set('unit_freight_est_usd', e.target.value)} />{err('unit_freight_est_usd')}
          </div>
          <div className="lx-form-group">
            <label htmlFor={uid+'-deposit_pct'} className="lx-label">{tx('logistics.campaigns.new.fieldDepositPct', 'Deposit percentage')}</label>
            <input type="number" min="0" max="1" step={mode==='edit'&&form.deposit_pct===baseline.deposit_pct?'any':'0.01'} className="lx-input" id={uid+'-deposit_pct'} aria-invalid={!!fieldErrors.deposit_pct} aria-describedby={fieldErrors.deposit_pct?uid+'-deposit_pct-error':undefined} value={form.deposit_pct}
              onChange={(e) => set('deposit_pct', e.target.value)} /><small className="logistics-muted">{t('logisticsCampaignRedesign.depositFraction')}</small>{err('deposit_pct')}
          </div>
        </div>

        <div className="lx-form-group">
          <label htmlFor={uid+'-cancellation_policy'} className="lx-label">{tx('logistics.campaigns.new.fieldCancellationPolicy', 'Cancellation policy')}</label>
          <textarea className="lx-textarea" id={uid+'-cancellation_policy'} aria-invalid={!!fieldErrors.cancellation_policy} aria-describedby={fieldErrors.cancellation_policy?uid+'-cancellation_policy-error':undefined} value={form.cancellation_policy} rows={3}
            onChange={(e) => set('cancellation_policy', e.target.value)} />
        </div>

        {submitError&&<p role="alert" className="lx-campaign-error">{submitError}</p>}
        <div className="logistics-toolbar lx-campaign-form-actions">
          <button type="submit" className="lx-btn-primary" disabled={saving||lanesLoading||lanesError||(mode==='edit'&&!dirty)} data-track="ui.49286a6942.2">
            {saving
              ? tx('logistics.campaigns.new.saving', 'Saving…')
              : submitLabel}
          </button>
          <Link to={backTo} className="lx-btn-secondary"
            >
            {tx('common.cancel', 'Cancel')}
          </Link>
        </div>
      </form>
    </div>
  );
}
