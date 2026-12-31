import './MerchantToolPanels.css';
import './MerchantHubAcceptance.css';
import { currentAuthEpoch,isCurrentAuthEpoch } from '../../api/authSessionEpoch';
import i18nInstance from 'i18next';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Building2, Coins, FileText, Layers, Network, RefreshCw, Send, ShieldCheck, TrendingUp, Wallet } from 'lucide-react';
import {
  attachBrandRestaurant,
  getBrandCompliance,
  getBrandOverview,
  getBrandStoreComparison,
  listRestaurantBrands,
  publishBrandMenu,
  getBrandFxPolicy,
  updateBrandFxPolicy,
  listBrandFxRates,
  createBrandFxRate,
  listBrandPayRuns,
  listPayRunConsolidations,
  createPayRunConsolidation,
  getPayRunConsolidation,
  finalizePayRunConsolidation,
  approvePayRunConsolidation,
  voidPayRunConsolidation,
  approveVoidPayRunConsolidation,
  listMenuRollouts,
  createMenuRollout,
  advanceMenuRollout,
  cancelMenuRollout,
  getBrandFranchiseReport,
  listBrandFranchiseMappings,
  assignBrandFranchiseMapping,
  removeBrandFranchiseMapping,
} from '../../api/food';
import { apiErrorMessage } from './foodShared';
import { moneyMinor } from '../../lib/moneyExact';

function isoDate(daysFromToday = 0) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  return date.toISOString().slice(0, 10);
}

function formatPercentPoints(value, language) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  try {
    return new Intl.NumberFormat(language || undefined, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(value) / 100);
  } catch {
    return `${Number(value).toFixed(1)}%`;
  }
}

function percent(value) {
  return formatPercentPoints(value, i18nInstance.language);
}

export default function BrandHQPanel(props) {
  return <BrandChooser key={`${props.restaurant.id}:${currentAuthEpoch()}`} {...props}/>;
}
function BrandChooser({t,restaurant}) {
  const [brands,setBrands]=useState([]), [brandId,setBrandId]=useState(''), [loading,setLoading]=useState(true), [error,setError]=useState(false), [busy,setBusy]=useState(false);
  const active=useRef(true), seq=useRef(0), epoch=currentAuthEpoch();
  const load=useCallback(async()=>{
    const token=++seq.current;
    setLoading(true);setError(false);
    try {
      const rows=await listRestaurantBrands();
      if(!active.current || token!==seq.current || !isCurrentAuthEpoch(epoch))return;
      if(!Array.isArray(rows)) throw new Error('Invalid brand list');
      setBrands(rows);
      setBrandId(previous=>rows.some(row=>String(row.id)===previous)?previous:String(rows[0]?.id || ''));
    } catch {
      if(active.current && token===seq.current && isCurrentAuthEpoch(epoch)){setError(true);setBrands([]);setBrandId('');}
    } finally {
      if(active.current && token===seq.current && isCurrentAuthEpoch(epoch))setLoading(false);
    }
  },[epoch]);
  useEffect(()=>{active.current=true;load();return()=>{active.current=false;seq.current++;};},[load]);
  return <div className="merchant-tool merchant-tool--brand-hq merchant-hub-acceptance">
    <header className="fd-row merchant-tool__header">
      <div><h3 className="fd-ops-subhead">{t('restaurants.ops.brandHq.title')}</h3><p className="fd-card-meta">{t('restaurants.ops.brandHq.subtitle')}</p></div>
    </header>
    {loading ? <p role="status">{t('restaurants.ops.brandHq.loading')}</p> : error ? <div role="alert" className="merchant-hub-error">{t('restaurants.ops.brandHq.loadError')}<button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track="ui.eb078cc8b5.25">{t('common.retry')}</button></div> : !brands.length ? <p className="fd-empty">{t('restaurants.ops.brandHq.noBrands')}</p> :
      <>
        <div className="fd-field merchant-hub-scope"><label htmlFor="brand-hq-brand">{t('restaurants.ops.brandHq.selectBrand')}</label><select id="brand-hq-brand" value={brandId} disabled={busy} onChange={event=>setBrandId(event.target.value)}>{brands.map(brand=><option key={brand.id} value={brand.id}>{brand.name}</option>)}</select></div>
        {brandId && <BrandHQWorkspace key={brandId} brandId={brandId} t={t} restaurant={restaurant} onBusy={setBusy}/>}
      </>}
  </div>;
}

function BrandHQWorkspace({ t, restaurant, brandId, onBusy }) {
  const epoch=currentAuthEpoch();
  const mounted=useRef(true), seq=useRef(0), writeLock=useRef(false), detailSeq=useRef(0), replayKeys=useRef({});
  const replayKey=(kind,payload)=>{const key=JSON.stringify([kind,payload]);return replayKeys.current[key] ||= crypto.randomUUID();};
  const current=()=>mounted.current && isCurrentAuthEpoch(epoch);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;seq.current++;detailSeq.current++;};},[]);
  const [sectionErrors,setSectionErrors]=useState({});
  const [detailError,setDetailError]=useState(false);
  const begin=(attach=false)=>{
    if(!current() || writeLock.current || loading || error || !overview)return false;
    writeLock.current=true;onBusy(true);attach?setAttaching(true):setPublishing(true);return true;
  };
  const finish=()=>{writeLock.current=false;if(current()){setAttaching(false);setPublishing(false);onBusy(false);}};
  const { i18n } = useTranslation();
  // Finding 20: money renders in the currency's own precision via
  // the shared helper (JPY has no decimals, BHD has three), never
  // cents / 100. A missing currency renders as an em dash, never as
  // invented USD.
  const money = (cents, currency) => {
    if (cents == null || !currency) return '—';
    return moneyMinor(cents, currency, i18n.language);
  };
  const [overview, setOverview] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [compliance, setCompliance] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [sourceRestaurantId, setSourceRestaurantId] = useState('');
  const [targetRestaurantIds, setTargetRestaurantIds] = useState([]);
  const [priceOverride, setPriceOverride] = useState('');
  const [availabilityOverride, setAvailabilityOverride] = useState('');
  const [attachRestaurantId, setAttachRestaurantId] = useState('');
  // Phase 8: brand FX, staged rollouts, consolidated pay runs,
  // franchise reporting.
  const [fxPolicy, setFxPolicy] = useState(null);
  const [fxRates, setFxRates] = useState([]);
  const [fxForm, setFxForm] = useState({ reportingCurrency: '', rateSource: 'stored', rateDateMode: 'period_end', rateDate: '' });
  const [rateForm, setRateForm] = useState({ baseCurrency: '', quoteCurrency: '', rate: '', rateDate: '' });
  const [rollouts, setRollouts] = useState([]);
  const [pilotRestaurantIds, setPilotRestaurantIds] = useState([]);
  const [rolloutTargets, setRolloutTargets] = useState([]);
  const [brandPayRuns, setBrandPayRuns] = useState([]);
  const [consolidations, setConsolidations] = useState([]);
  const [selectedRunIds, setSelectedRunIds] = useState([]);
  // Domain 8 #32: consolidation detail opened from the list below.
  const [consolidationDetail, setConsolidationDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [franchiseReport, setFranchiseReport] = useState(null);
  const [franchiseError, setFranchiseError] = useState('');
  // Item 44: explicit store-to-agreement mappings + the operator's
  // per-store selection before assigning.
  const [franchiseMappings, setFranchiseMappings] = useState(null);
  const [mappingSelection, setMappingSelection] = useState({});

  const load = useCallback(async (id) => {
    if (!id || !current()) return;
    const token=++seq.current;
    detailSeq.current++;
    setLoading(true);setError('');setSectionErrors({});setConsolidationDetail(null);setDetailError(false);setDetailLoading(false);
    const params={from:isoDate(-30),to:isoDate(1)};
    const lanes=await Promise.allSettled([
      getBrandOverview(id), getBrandStoreComparison(id,params), getBrandCompliance(id,params),
      getBrandFxPolicy(id),listBrandFxRates(id,{limit:20}),listMenuRollouts(id),
      listBrandPayRuns(id,{from:params.from,to:params.to,limit:100}),listPayRunConsolidations(id),
      getBrandFranchiseReport(id,params),listBrandFranchiseMappings(id)
    ]);
    if(!current() || token!==seq.current)return;
    const errors={};
    const value=(index,key,fallback,valid=(v)=>v!=null)=>{
      const result=lanes[index];
      if(result.status==='fulfilled' && valid(result.value))return result.value;
      errors[key]=true;return fallback;
    };
    const ov=value(0,'overview',null,v=>String(v?.brand?.id)===String(id)&&Array.isArray(v.restaurants));
    setOverview(ov);setComparison(value(1,'comparison',null,v=>Array.isArray(v?.ranked)));
    setCompliance(value(2,'compliance',null));
    const stores=ov?.restaurants || [];
    setSourceRestaurantId(previous=>stores.some(r=>String(r.id)===previous)?previous:String(stores[0]?.id || ''));
    const available=new Set(stores.map(r=>String(r.id)));
    setTargetRestaurantIds(previous=>previous.filter(r=>available.has(r)));
    setPilotRestaurantIds(previous=>previous.filter(r=>available.has(r)));
    setRolloutTargets(previous=>previous.filter(r=>available.has(r)));
    const policy=value(3,'fxPolicy',null);
    setFxPolicy(policy);
    if(policy)setFxForm({reportingCurrency:policy.reportingCurrency || '',rateSource:policy.rateSource || 'stored',rateDateMode:policy.rateDateMode || 'period_end',rateDate:policy.rateDate || ''});
    setFxRates(value(4,'fxRates',[],Array.isArray));
    setRollouts(value(5,'rollouts',[],Array.isArray));
    const runs=value(6,'payRuns',[],Array.isArray);setBrandPayRuns(runs);
    setSelectedRunIds(previous=>previous.filter(run=>runs.some(r=>Number(r.payRunId)===run)));
    setConsolidations(value(7,'consolidations',[],Array.isArray));
    const franchise=value(8,'franchise',null);setFranchiseReport(franchise);
    setFranchiseError(errors.franchise?t('restaurants.ops.brandHq.franchise.loadError'):'');
    setFranchiseMappings(value(9,'mappings',null));
    setSectionErrors(errors);
    if(!ov)setError(t('restaurants.ops.brandHq.loadError'));
    setLoading(false);
  }, [t,brandId,epoch]);
  useEffect(()=>{load(brandId);return()=>{seq.current++;};},[load,brandId]);

  const restaurants = useMemo(() => overview?.restaurants || [], [overview]);
  const toggleTarget = (id) => {
    const value = String(id);
    setTargetRestaurantIds((current) => (current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value]));
  };

  const publish = async () => {
    if (!brandId || !sourceRestaurantId || targetRestaurantIds.length === 0 || !restaurants.some(r=>String(r.id)===sourceRestaurantId) || targetRestaurantIds.some(id=>id===sourceRestaurantId || !restaurants.some(r=>String(r.id)===id))) return;
    if (priceOverride.trim()!=='' && !/^\d+$/.test(priceOverride.trim()) || (priceOverride.trim()!=='' && (!Number.isSafeInteger(Number(priceOverride)) || Number(priceOverride)>2147483647))) {toast.error(t('restaurants.ops.brandHq.priceOverrideInvalid'));return;}
    if (!begin()) return;
    try {
      const payload = {
        sourceRestaurantId: Number(sourceRestaurantId),
        targetRestaurantIds: targetRestaurantIds.map(Number),

      };
      if (priceOverride.trim() !== '') payload.priceCents = Number(priceOverride.trim());
      if (availabilityOverride !== '') payload.isAvailable = availabilityOverride === 'true';
      const key=JSON.stringify(['publish',payload]);
      const result = await publishBrandMenu(brandId,{...payload,idempotencyKey:replayKey('publish',payload)});
      if(!current())return;
      delete replayKeys.current[key];
      if (result?.failed > 0) toast.error(t('restaurants.ops.brandHq.publishPartial', { count: result.failed }));
      else toast.success(t('restaurants.ops.brandHq.publishSuccess'));
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.publishError')));
    } finally {
      finish();
    }
  };

  const attach = async (event) => {
    event.preventDefault();
    if (!brandId || !/^\d+$/.test(attachRestaurantId.trim()) || !Number.isSafeInteger(Number(attachRestaurantId)) || Number(attachRestaurantId)<=0) return;
    if (!begin(true)) return;
    try {
      await attachBrandRestaurant(brandId, { restaurantId: Number(attachRestaurantId) });
      toast.success(t('restaurants.ops.brandHq.attachSuccess'));
      setAttachRestaurantId('');
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.attachError')));
    } finally {
      finish();
    }
  };

  // ── Phase 8 handlers ──────────────────────────────────────────
  const saveBrandFxPolicy = async (event) => {
    event.preventDefault();
    if (sectionErrors.fxPolicy || !begin()) return;
    try {
      const saved = await updateBrandFxPolicy(brandId, {
        reportingCurrency: fxForm.reportingCurrency.trim().toUpperCase() || undefined,
        rateSource: fxForm.rateSource,
        rateDateMode: fxForm.rateDateMode,
        rateDate: fxForm.rateDateMode === 'rate_date' ? fxForm.rateDate || undefined : undefined,
      });
      setFxPolicy(saved);
      toast.success(t('restaurants.ops.brandHq.fx.policySaved'));
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.fx.policyError')));
    } finally {
      finish();
    }
  };

  const saveBrandFxRate = async (event) => {
    event.preventDefault();
    if (!rateForm.baseCurrency.trim() || !rateForm.quoteCurrency.trim() || !rateForm.rate || !rateForm.rateDate) return;
    if (sectionErrors.fxRates || !begin()) return;
    try {
      await createBrandFxRate(brandId, {
        baseCurrency: rateForm.baseCurrency.trim().toUpperCase(),
        quoteCurrency: rateForm.quoteCurrency.trim().toUpperCase(),
        rate: Number(rateForm.rate),
        rateDate: rateForm.rateDate,
      });
      setRateForm({ baseCurrency: '', quoteCurrency: '', rate: '', rateDate: '' });
      toast.success(t('restaurants.ops.brandHq.fx.rateSaved'));
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.fx.rateError')));
    } finally {
      finish();
    }
  };

  const toggleRolloutPilot = (id) => {
    const value = String(id);
    setPilotRestaurantIds((current) => (current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value]));
    setRolloutTargets((current) => (current.includes(value) ? current : [...current, value]));
  };

  const toggleRolloutTarget = (id) => {
    const value = String(id);
    setRolloutTargets((current) => (current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value]));
    setPilotRestaurantIds((current) => current.filter((entry) => entry !== value));
  };

  const createRollout = async () => {
    if (!brandId || sectionErrors.rollouts || !sourceRestaurantId || pilotRestaurantIds.length === 0 || rolloutTargets.length === 0 || [...pilotRestaurantIds,...rolloutTargets].some(id=>id===sourceRestaurantId||!restaurants.some(r=>String(r.id)===id)) || pilotRestaurantIds.some(id=>!rolloutTargets.includes(id))) return;
    if (!begin()) return;
    try {
      const payload={
        sourceRestaurantId: Number(sourceRestaurantId),
        pilotRestaurantIds: pilotRestaurantIds.map(Number),
        targetRestaurantIds: rolloutTargets.map(Number),
      };
      await createMenuRollout(brandId,{...payload,idempotencyKey:replayKey('rollout',payload)});
      if(!current())return;delete replayKeys.current[JSON.stringify(['rollout',payload])];
      toast.success(t('restaurants.ops.brandHq.rollouts.created'));
      setPilotRestaurantIds([]);
      setRolloutTargets([]);
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.rollouts.createError')));
    } finally {
      finish();
    }
  };

  const advanceRollout = async (rolloutId,expectedStage) => {
    if (sectionErrors.rollouts || !rollouts.some(r=>String(r.id)===String(rolloutId)) || !begin()) return;
    try {
      const payload={rolloutId,expectedStage};
      const result=await advanceMenuRollout(brandId,rolloutId,{expectedStage,operationId:replayKey('advanceRollout',payload)});
      if(!current())return;
      delete replayKeys.current[JSON.stringify(['advanceRollout',payload])];
      if(result?.stageResults?.at(-1)?.failed>0)toast.error(t('restaurants.ops.brandHq.rollouts.advanceError'));
      else toast.success(t('restaurants.ops.brandHq.rollouts.advanced'));
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.rollouts.advanceError')));
    } finally {
      finish();
    }
  };

  const cancelRollout = async (rolloutId) => {
    if (sectionErrors.rollouts || !rollouts.some(r=>String(r.id)===String(rolloutId)) || !begin()) return;
    try {
      await cancelMenuRollout(brandId, rolloutId);
      toast.success(t('restaurants.ops.brandHq.rollouts.cancelled'));
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.rollouts.cancelError')));
    } finally {
      finish();
    }
  };

  const toggleRun = (id) => {
    const value = Number(id);
    setSelectedRunIds((current) => (current.includes(value) ? current.filter((entry) => entry !== value) : [...current, value]));
  };

  const createConsolidation = async () => {
    const members = brandPayRuns.filter((run) => run.status==='finalized' && selectedRunIds.includes(Number(run.payRunId)));
    if (members.length < 2 || sectionErrors.payRuns || sectionErrors.consolidations) return;
    if(members.some(r=>r.periodFrom!==members[0].periodFrom || r.periodTo!==members[0].periodTo)){toast.error(t('restaurants.ops.brandHq.consolidations.createError'));return;}
    if (!begin()) return;
    try {
      await createPayRunConsolidation(brandId, {
        anchorRestaurantId: Number(members[0].restaurantId),
        periodFrom: members[0].periodFrom,
        periodTo: members[0].periodTo,
        payRunIds: members.map((run) => Number(run.payRunId)),
      });
      toast.success(t('restaurants.ops.brandHq.consolidations.created'));
      setSelectedRunIds([]);
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.consolidations.createError')));
    } finally {
      finish();
    }
  };

  const consolidationAction = async (consolidationId, action) => {
    if (sectionErrors.consolidations || !consolidations.some(c=>String(c.id)===String(consolidationId)) || !begin()) return;
    try {
      // Money-flows R8: voiding a finalized/approved consolidation is
      // two-step. The maker step answers 202 with the group still
      // finalized/approved and voidPending true, so the toast must say
      // "requested", not "voided", until the checker step completes it.
      if (action === 'void') {
        const updated = await voidPayRunConsolidation(brandId, consolidationId);
        toast.success(t(updated?.voidPending
          ? 'restaurants.ops.brandHq.consolidations.voidRequested'
          : 'restaurants.ops.brandHq.consolidations.voided'));
      } else {
        if (action === 'finalize') await finalizePayRunConsolidation(brandId, consolidationId);
        if (action === 'approve') await approvePayRunConsolidation(brandId, consolidationId);
        if (action === 'voidApprove') await approveVoidPayRunConsolidation(brandId, consolidationId);
        toast.success(t(`restaurants.ops.brandHq.consolidations.${action}d`));
      }
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.consolidations.actionError')));
    } finally {
      finish();
    }
  };

  // Domain 8 #32: detail view for one consolidation, fetched from the
  // detail endpoint (member pay runs + per-currency and converted
  // totals). The list alone shows only the period, status and member
  // count; the detail is what a payroll manager files and reconciles.
  const viewConsolidation = async (consolidationId) => {
    if(!current()||loading||writeLock.current||sectionErrors.consolidations||!consolidations.some(c=>String(c.id)===String(consolidationId)))return;
    const token=++detailSeq.current;
    setDetailLoading(true);setDetailError(false);setConsolidationDetail(null);
    try {
      const next=await getPayRunConsolidation(brandId,consolidationId);
      if(!current()||token!==detailSeq.current)return;
      if(String(next?.id)!==String(consolidationId))throw new Error('Unexpected consolidation detail');
      setConsolidationDetail(next);
    }catch(err){if(current()&&token===detailSeq.current)setDetailError(true);}
    finally{if(current()&&token===detailSeq.current)setDetailLoading(false);}
  };

  const finalizedRuns = brandPayRuns.filter((run) => run.status === 'finalized');
  const openRollout = rollouts.find((rollout) => rollout.status !== 'cancelled' && rollout.stage !== 'rolled_out');

  // ── Item 44: assign / change / remove a store's agreement ──────
  const agreementLabel = (agreement) => {
    const territory = [agreement.territoryCity, agreement.territoryRegion].filter(Boolean).join(', ');
    const terms = t('restaurants.ops.brandHq.franchise.royaltyBps', { bps: agreement.royaltyBps });
    return territory ? `${territory} · ${terms}` : terms;
  };

  // Viewing scoped records does not confer mutation authority. The
  // backend supplies the exact settings.manage write scope separately.
  // An old/malformed response must never enable a write.
  const mappingScope = franchiseMappings?.scope;
  const mappingWriteScopeReady = mappingScope?.locationsScoped === true
    && Array.isArray(mappingScope.writableLocationIds)
    && Array.isArray(mappingScope.writableAgreementIds);
  const writableLocationIds = new Set(mappingWriteScopeReady
    ? mappingScope.writableLocationIds.filter(id => Number.isSafeInteger(id) && id > 0).map(String) : []);
  const writableAgreementIds = new Set(mappingWriteScopeReady
    ? mappingScope.writableAgreementIds.filter(id => typeof id === 'string' && id.length > 0) : []);
  const writableAgreements = (franchiseMappings?.agreements || []).filter(
    agreement => writableAgreementIds.has(String(agreement.agreementId))
  );
  const canWriteMappingLocation = (locationId) => mappingWriteScopeReady
    && !sectionErrors.mappings
    && writableLocationIds.has(String(locationId))
    && restaurants.some(restaurant => restaurant.stores?.some(store => String(store.id) === String(locationId)));
  const canWriteMappingAgreement = (agreementId) => writableAgreementIds.has(String(agreementId))
    && writableAgreements.some(agreement => String(agreement.agreementId) === String(agreementId));
  const selectMappingAgreement = (locationId, agreementId) => {
    if (!canWriteMappingLocation(locationId) || publishing || attaching || !canWriteMappingAgreement(agreementId)) {
      setMappingSelection(previous => ({...previous, [locationId]: ''}));
      return;
    }
    setMappingSelection(previous => ({...previous, [locationId]: agreementId}));
  };
  const selectedMappingAgreement = (locationId, currentAgreement = '') => {
    const agreementId = mappingSelection[locationId] ?? currentAgreement;
    return canWriteMappingLocation(locationId) && canWriteMappingAgreement(agreementId) ? agreementId : '';
  };

  const assignMapping = async (locationId) => {
    const agreementId = mappingSelection[locationId];
    if (!brandId || !agreementId || !canWriteMappingLocation(locationId) || !canWriteMappingAgreement(agreementId) || ![...(franchiseMappings?.unmappedStores || []), ...(franchiseMappings?.mappings || [])].some(store => String(store.locationId) === String(locationId))) return;
    if (!begin()) return;
    try {
      await assignBrandFranchiseMapping(brandId, { locationId: Number(locationId), agreementId });
      toast.success(t('restaurants.ops.brandHq.franchise.mappings.assigned'));
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.franchise.mappings.assignError')));
    } finally {
      finish();
    }
  };

  const removeMapping = async (locationId) => {
    if (!brandId || !canWriteMappingLocation(locationId) || !franchiseMappings?.mappings?.some(mapping => String(mapping.locationId) === String(locationId))) return;
    if (!begin()) return;
    try {
      await removeBrandFranchiseMapping(brandId, locationId);
      toast.success(t('restaurants.ops.brandHq.franchise.mappings.removed'));
      if (current()) await load(brandId);
    } catch (err) {
      toast.error(apiErrorMessage(err, t('restaurants.ops.brandHq.franchise.mappings.removeError')));
    } finally {
      finish();
    }
  };

  if (loading) return <div className="fd-empty" role="status">{t('restaurants.ops.brandHq.loading')}</div>;
  if (error) return <div className="merchant-hub-error" role="alert">{error}<button type="button" className="fd-btn fd-btn-secondary" onClick={()=>load(brandId)} data-track="ui.eb078cc8b5.26">{t('common.retry')}</button></div>;
  const allowedStores=new Set(restaurants.flatMap(r=>(r.stores || []).map(store=>`${r.id}:${store.id}`)));
  const ranked=(comparison?.ranked || []).filter(store=>allowedStores.has(`${store.restaurantId}:${store.id}`));
  const retry=()=>load(brandId);
  const unavailable=(label)=> <div className="merchant-hub-error" role="alert"><span>{label}: {t('common.sectionLoadFailed')}</span><button type="button" className="fd-btn fd-btn-secondary" onClick={retry} disabled={publishing || attaching} data-track="ui.eb078cc8b5.27">{t('common.retry')}</button></div>;
  return (
    <div className="merchant-hub-brand-body">
      {Object.entries(sectionErrors).filter(([key])=>!['overview','comparison','compliance','franchise'].includes(key)).map(([key])=><React.Fragment key={key}>{unavailable(t(`restaurants.ops.brandHq.${({fxPolicy:'fx.title',fxRates:'fx.title',rollouts:'rollouts.title',payRuns:'consolidations.title',consolidations:'consolidations.title',mappings:'franchise.mappings.title'})[key]}`))}</React.Fragment>)}
      <button type="button" className="fd-btn fd-btn-secondary" onClick={retry} disabled={publishing || attaching} data-track="ui.eb078cc8b5.1"><RefreshCw size={16}/>{t('restaurants.ops.brandHq.refresh')}</button>

      <div className="fd-settings-note" style={{ marginTop: '1rem' }}>
        <h4 className="fd-settings-subhead fd-settings-subhead--flush"><Network size={15} /> {t('restaurants.ops.brandHq.hierarchyTitle')}</h4>
        {(restaurants || []).map((entry) => (
          <div key={entry.id} style={{ marginTop: '0.75rem' }}>
            <strong>{entry.displayName}</strong>
            <p className="fd-card-meta">
              {t('restaurants.ops.brandHq.storesLabel', { count: entry.stores.length })}
              {entry.regions?.length > 0 && ` · ${t('restaurants.ops.brandHq.regionsLabel', { count: entry.regions.length })}`}
            </p>
            <ul className="fd-card-meta fd-list-disc-sm">
              {entry.stores.map((store) => (
                <li key={store.id}>
                  {store.name}
                  {store.regionName ? ` (${store.regionName})` : ''}
                  {store.isPrimary ? ` · ${t('restaurants.ops.brandHq.primaryStore')}` : ''}
                  {' · '}{store.status}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="fd-settings-note" style={{ marginTop: '1rem' }}>
        <h4 className="fd-settings-subhead fd-settings-subhead--flush"><TrendingUp size={15} /> {t('restaurants.ops.brandHq.comparisonTitle')}</h4>
        {sectionErrors.comparison ? unavailable(t('restaurants.ops.brandHq.comparisonTitle')) : ranked.length === 0 ? <p className="fd-empty">{t('restaurants.ops.shared.noStores')}</p> : <div className="merchant-tool__table" tabIndex={0} role="region" aria-label={t('restaurants.ops.brandHq.comparisonTitle')}>
          <table className="fd-table">
            <thead>
              <tr>
                <th scope="col">{t('restaurants.ops.brandHq.storeCol')}</th>
                <th scope="col">{t('restaurants.ops.brandHq.restaurantCol')}</th>
                <th scope="col">{t('restaurants.ops.brandHq.ordersCol')}</th>
                <th scope="col">{t('restaurants.ops.brandHq.salesCol')}</th>
                <th scope="col">{t('restaurants.ops.brandHq.auditCol')}</th>
                <th scope="col">{t('restaurants.ops.brandHq.trainingCol')}</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((store) => {
                const orders = Array.isArray(store.sales) && store.sales.length && store.sales.every(s=>Number.isSafeInteger(Number(s.orderCount))&&s.orderCount!=null) ? store.sales.reduce((sum,s)=>sum+Number(s.orderCount),0) : '—';
                const sales = store.sales || [];
                return (
                  <tr key={`${store.restaurantId}-${store.id}`}>
                    <td><strong>{store.name}</strong></td>
                    <td>{store.restaurantName}</td>
                    <td>{orders}</td>
                    <td>{sales.length ? sales.map((sale,index)=><div key={sale.currencyCode || index}>{money(sale.netCollectedCents,sale.currencyCode)}</div>) : '—'}</td>
                    <td>{percent(store.health?.latestAuditScorePercent)}</td>
                    <td>{percent(store.compliance?.trainingCompletionPercent)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>}
        {comparison && (!comparison.converted || comparison.scope?.totalsScoped !== true) && ranked.length>0 && unavailable(t('restaurants.ops.brandHq.fx.convertedTitle'))}
        {comparison?.converted && comparison?.scope?.totalsScoped === true && (
          <div className="fd-stack-sm">
            <p className="fd-card-meta">
              {t('restaurants.ops.brandHq.fx.reportingCurrency', { currency: comparison.converted.reportingCurrency })}
              {comparison.converted.rateDate ? ` · ${t('restaurants.ops.brandHq.fx.rateDate', { date: comparison.converted.rateDate })}` : ''}
              {comparison.converted.isDefaultPolicy ? ` · ${t('restaurants.ops.brandHq.fx.defaultPolicy')}` : ''}
            </p>
            {comparison.converted.convertedTotalCents == null ? (
              <p role="alert">{t('restaurants.ops.brandHq.fx.missingRate', { currencies: (comparison.converted.missingCurrencies || []).join(', ') })}</p>
            ) : (
              <p><strong>{money(comparison.converted.convertedTotalCents, comparison.converted.reportingCurrency)}</strong> {t('restaurants.ops.brandHq.fx.convertedTotal')}</p>
            )}
            {comparison.converted.stale && comparison.converted.stalestRateDate && (
              <p role="alert">{t('restaurants.ops.brandHq.fx.staleRate', { date: comparison.converted.stalestRateDate, days: comparison.converted.maxRateAgeDays })}</p>
            )}
            <ul className="fd-card-meta fd-list-disc-sm">
              {(comparison.converted.lines || []).map((line) => (
                <li key={line.currencyCode}>
                  {money(line.amountCents, line.currencyCode)}
                  {line.convertedCents != null
                    ? ` → ${money(line.convertedCents, comparison.converted.reportingCurrency)} (${t('restaurants.ops.brandHq.fx.rate', { rate: line.rate, date: line.rateDate })})`
                    : ` · ${t('restaurants.ops.brandHq.fx.noRate')}`}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="fd-settings-note" style={{ marginTop: '1rem' }}>
        <h4 className="fd-settings-subhead fd-settings-subhead--flush"><ShieldCheck size={15} /> {t('restaurants.ops.brandHq.complianceTitle')}</h4>
        {sectionErrors.compliance || compliance?.scope?.totalsScoped !== true ? unavailable(t('restaurants.ops.brandHq.complianceTitle')) : <>
        <p className="fd-card-meta">
          {t('restaurants.ops.brandHq.checklistRuns', { count: compliance?.checklistRuns ?? '—' })} ·{' '}
          {t('restaurants.ops.brandHq.trainingAssignments', { count: compliance?.trainingAssignments ?? '—' })} ·{' '}
          {t('restaurants.ops.brandHq.overdueTraining', { count: compliance?.overdueTraining ?? '—' })} ·{' '}
          {t('restaurants.ops.brandHq.openFindings', { count: compliance?.openFindings ?? '—' })}
        </p>
        <p className="fd-card-meta">
          {t('restaurants.ops.brandHq.checklistPct')}: {percent(compliance?.checklistCompletionPercent)} ·{' '}
          {t('restaurants.ops.brandHq.trainingPct')}: {percent(compliance?.trainingCompletionPercent)} ·{' '}
          {t('restaurants.ops.brandHq.auditAvg')}: {percent(compliance?.averageAuditScorePercent)}
        </p></>}
      </div>

      <div className="fd-settings-note" style={{ marginTop: '1rem' }}>
        <h4 className="fd-settings-subhead fd-settings-subhead--flush"><Send size={15} /> {t('restaurants.ops.brandHq.publishTitle')}</h4>
        <p className="fd-card-meta">{t('restaurants.ops.brandHq.publishHint')}</p>
        <div className="fd-field">
          <label htmlFor="brand-hq-source">{t('restaurants.ops.brandHq.sourceRestaurant')}</label>
          <select id="brand-hq-source" value={sourceRestaurantId} onChange={(event) => { setSourceRestaurantId(event.target.value); setTargetRestaurantIds([]); setPilotRestaurantIds([]); setRolloutTargets([]);setPriceOverride('');setAvailabilityOverride(''); }}>
            {restaurants.map((entry) => <option key={entry.id} value={entry.id}>{entry.displayName}</option>)}
          </select>
        </div>
        <fieldset className="fd-field">
          <legend>{t('restaurants.ops.brandHq.targetRestaurants')}</legend>
          {restaurants.filter((entry) => String(entry.id) !== String(sourceRestaurantId)).map((entry) => (
            <label key={entry.id} className="fd-checkbox-row">
              <input type="checkbox" checked={targetRestaurantIds.includes(String(entry.id))} onChange={() => toggleTarget(entry.id)} data-track="ui.eb078cc8b5.2" />
              <span>{entry.displayName} ({t('restaurants.ops.brandHq.storesLabel', { count: entry.stores.length })})</span>
            </label>
          ))}
        </fieldset>
        <div className="fd-row" style={{ gap: '0.75rem', flexWrap: 'wrap' }}>
          <div className="fd-field">
            <label htmlFor="brand-hq-price">{t('restaurants.ops.brandHq.priceOverrideMinorUnits')}</label>
            <input id="brand-hq-price" inputMode="numeric" placeholder="1999" aria-describedby="brand-hq-price-hint" value={priceOverride} onChange={(event) => setPriceOverride(event.target.value)} />
            <p className="fd-card-meta" id="brand-hq-price-hint">{t('restaurants.ops.brandHq.priceOverrideMinorHint')}</p>
          </div>
          <div className="fd-field">
            <label htmlFor="brand-hq-avail">{t('restaurants.ops.brandHq.availabilityOverride')}</label>
            <select id="brand-hq-avail" value={availabilityOverride} onChange={(event) => setAvailabilityOverride(event.target.value)}>
              <option value="">{t('restaurants.ops.brandHq.availDefault')}</option>
              <option value="true">{t('restaurants.ops.brandHq.availOn')}</option>
              <option value="false">{t('restaurants.ops.brandHq.availOff')}</option>
            </select>
          </div>
        </div>
        <button type="button" className="fd-btn fd-btn-primary" onClick={publish} disabled={publishing || !sourceRestaurantId || targetRestaurantIds.length === 0} data-track="ui.eb078cc8b5.3">
          {publishing ? <RefreshCw size={14} className="fd-spin" /> : <Send size={14} />} {publishing ? t('restaurants.ops.brandHq.publishing') : t('restaurants.ops.brandHq.publish')}
        </button>
        <p className="fd-card-meta">{t('restaurants.ops.brandHq.idempotencyNote')}</p>
      </div>

      <div className="fd-settings-note fd-stack">
        <h4 className="fd-settings-subhead fd-settings-subhead--flush"><Coins size={15} /> {t('restaurants.ops.brandHq.fx.title')}</h4>
        <p className="fd-card-meta">{t('restaurants.ops.brandHq.fx.hint')}</p>
        <form onSubmit={saveBrandFxPolicy} className="fd-row fd-form-row-end" data-track="ui.eb078cc8b5.6">
          <div className="fd-field">
            <label htmlFor="brand-hq-fx-currency">{t('restaurants.ops.brandHq.fx.reportingCurrencyLabel')}</label>
            <input id="brand-hq-fx-currency" value={fxForm.reportingCurrency} placeholder={fxPolicy?.reportingCurrency || ''} onChange={(event) => setFxForm((f) => ({ ...f, reportingCurrency: event.target.value }))} className="fd-input-currency" />
          </div>
          <div className="fd-field">
            <label htmlFor="brand-hq-fx-source">{t('restaurants.ops.brandHq.fx.rateSourceLabel')}</label>
            <select id="brand-hq-fx-source" value={fxForm.rateSource} onChange={(event) => setFxForm((f) => ({ ...f, rateSource: event.target.value }))}>
              <option value="stored">{t('restaurants.ops.brandHq.fx.sourceStored')}</option>
              <option value="admin_entered">{t('restaurants.ops.brandHq.fx.sourceAdmin')}</option>
              <option value="import">{t('restaurants.ops.brandHq.fx.sourceImport')}</option>
            </select>
          </div>
          <div className="fd-field">
            <label htmlFor="brand-hq-fx-mode">{t('restaurants.ops.brandHq.fx.rateDateModeLabel')}</label>
            <select id="brand-hq-fx-mode" value={fxForm.rateDateMode} onChange={(event) => setFxForm((f) => ({ ...f, rateDateMode: event.target.value }))}>
              <option value="period_end">{t('restaurants.ops.brandHq.fx.modePeriodEnd')}</option>
              <option value="rate_date">{t('restaurants.ops.brandHq.fx.modeRateDate')}</option>
            </select>
          </div>
          {fxForm.rateDateMode === 'rate_date' && (
            <div className="fd-field">
              <label htmlFor="brand-hq-fx-date">{t('restaurants.ops.brandHq.fx.rateDateLabel')}</label>
              <input id="brand-hq-fx-date" type="date" value={fxForm.rateDate} onChange={(event) => setFxForm((f) => ({ ...f, rateDate: event.target.value }))} />
            </div>
          )}
          <button type="submit" className="fd-btn fd-btn-sm" disabled={publishing || sectionErrors.fxPolicy} data-track="ui.eb078cc8b5.7">{t('restaurants.ops.brandHq.fx.savePolicy')}</button>
        </form>
        <form onSubmit={saveBrandFxRate} className="fd-row fd-form-row-end fd-stack-sm" data-track="ui.eb078cc8b5.8">
          <div className="fd-field">
            <label htmlFor="brand-hq-rate-base">{t('restaurants.ops.brandHq.fx.baseLabel')}</label>
            <input id="brand-hq-rate-base" value={rateForm.baseCurrency} placeholder="HTG" onChange={(event) => setRateForm((f) => ({ ...f, baseCurrency: event.target.value }))} className="fd-input-currency" />
          </div>
          <div className="fd-field">
            <label htmlFor="brand-hq-rate-quote">{t('restaurants.ops.brandHq.fx.quoteLabel')}</label>
            <input id="brand-hq-rate-quote" value={rateForm.quoteCurrency} placeholder="USD" onChange={(event) => setRateForm((f) => ({ ...f, quoteCurrency: event.target.value }))} className="fd-input-currency" />
          </div>
          <div className="fd-field">
            <label htmlFor="brand-hq-rate-value">{t('restaurants.ops.brandHq.fx.rateLabel')}</label>
            <input id="brand-hq-rate-value" type="number" step="any" min="0" value={rateForm.rate} placeholder="0.0076" onChange={(event) => setRateForm((f) => ({ ...f, rate: event.target.value }))} className="fd-input-rate" />
          </div>
          <div className="fd-field">
            <label htmlFor="brand-hq-rate-date">{t('restaurants.ops.brandHq.fx.rateDateLabel')}</label>
            <input id="brand-hq-rate-date" type="date" value={rateForm.rateDate} onChange={(event) => setRateForm((f) => ({ ...f, rateDate: event.target.value }))} />
          </div>
          <button type="submit" className="fd-btn fd-btn-sm" disabled={publishing || sectionErrors.fxRates} data-track="ui.eb078cc8b5.9">{t('restaurants.ops.brandHq.fx.addRate')}</button>
        </form>
        {fxRates.length > 0 && (
          <ul className="fd-card-meta">
            {fxRates.slice(0, 10).map((rate) => (
              <li key={`${rate.baseCurrency}-${rate.quoteCurrency}-${rate.rateDate}`}>
                1 {rate.baseCurrency} = {rate.rate} {rate.quoteCurrency} · {rate.rateDate} ({rate.source})
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="fd-settings-note fd-stack">
        <h4 className="fd-settings-subhead fd-settings-subhead--flush"><Layers size={15} /> {t('restaurants.ops.brandHq.rollouts.title')}</h4>
        <p className="fd-card-meta">{t('restaurants.ops.brandHq.rollouts.hint')}</p>
        <div className="fd-field">
          <label htmlFor="brand-hq-rollout-source">{t('restaurants.ops.brandHq.sourceRestaurant')}</label>
          <select id="brand-hq-rollout-source" value={sourceRestaurantId} onChange={(event) => { setSourceRestaurantId(event.target.value); setPilotRestaurantIds([]); setRolloutTargets([]); }}>
            {restaurants.map((entry) => <option key={entry.id} value={entry.id}>{entry.displayName}</option>)}
          </select>
        </div>
        <fieldset className="fd-field">
          <legend>{t('restaurants.ops.brandHq.rollouts.pilotRestaurants')}</legend>
          {restaurants.filter((entry) => String(entry.id) !== String(sourceRestaurantId)).map((entry) => (
            <label key={entry.id} className="fd-checkbox-row">
              <input type="checkbox" checked={pilotRestaurantIds.includes(String(entry.id))} onChange={() => toggleRolloutPilot(entry.id)} data-track="ui.eb078cc8b5.10" />
              <span>{entry.displayName}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="fd-field">
          <legend>{t('restaurants.ops.brandHq.rollouts.targetRestaurants')}</legend>
          {restaurants.filter((entry) => String(entry.id) !== String(sourceRestaurantId)).map((entry) => (
            <label key={entry.id} className="fd-checkbox-row">
              <input type="checkbox" checked={rolloutTargets.includes(String(entry.id))} onChange={() => toggleRolloutTarget(entry.id)} data-track="ui.eb078cc8b5.11" />
              <span>{entry.displayName}</span>
            </label>
          ))}
        </fieldset>
        <button type="button" className="fd-btn fd-btn-sm" onClick={createRollout} disabled={publishing || !sourceRestaurantId || pilotRestaurantIds.length === 0 || rolloutTargets.length === 0} data-track="ui.eb078cc8b5.12">
          {t('restaurants.ops.brandHq.rollouts.create')}
        </button>
        {rollouts.length > 0 && (
          <ul className="fd-card-meta fd-stack-sm">
            {rollouts.map((rollout) => (
              <li key={rollout.id}>
                {t('restaurants.ops.brandHq.rollouts.stage', { stage: rollout.stage })}{rollout.stageResults?.at(-1)?.failed>0&&<span role="alert"> · {t('restaurants.ops.brandHq.rollouts.advanceError')} ({rollout.stageResults.at(-1).failed})</span>} · {rollout.pilotRestaurantIds.length} {t('restaurants.ops.brandHq.rollouts.pilotCount')} · {rollout.targetRestaurantIds.length} {t('restaurants.ops.brandHq.rollouts.targetCount')}
                {['created','pilot_failed'].includes(rollout.stage) && (
                  <>
                    {' '}
                    <button type="button" className="fd-btn fd-btn-sm" disabled={publishing} onClick={() => advanceRollout(rollout.id,'pilot')} data-track="ui.eb078cc8b5.13">{t('restaurants.ops.brandHq.rollouts.advancePilot')}</button>
                  </>
                )}
                {['pilot_published','full_failed'].includes(rollout.stage) && (
                  <>
                    {' '}
                    <button type="button" className="fd-btn fd-btn-sm" disabled={publishing} onClick={() => advanceRollout(rollout.id,'full')} data-track="ui.eb078cc8b5.14">{t('restaurants.ops.brandHq.rollouts.advanceAll')}</button>
                  </>
                )}
                {rollout.status !== 'cancelled' && rollout.stage !== 'rolled_out' && (
                  <>
                    {' '}
                    <button type="button" className="fd-btn fd-btn-sm" disabled={publishing} onClick={() => cancelRollout(rollout.id)} data-track="ui.eb078cc8b5.15">{t('restaurants.ops.brandHq.rollouts.cancel')}</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="fd-settings-note fd-stack">
        <h4 className="fd-settings-subhead fd-settings-subhead--flush"><Wallet size={15} /> {t('restaurants.ops.brandHq.consolidations.title')}</h4>
        <p className="fd-card-meta">{t('restaurants.ops.brandHq.consolidations.hint')}</p>
        {sectionErrors.payRuns ? null : finalizedRuns.length === 0 ? (
          <p className="fd-card-meta">{t('restaurants.ops.brandHq.consolidations.noFinalized')}</p>
        ) : (
          <>
            <fieldset className="fd-field">
              <legend>{t('restaurants.ops.brandHq.consolidations.selectRuns')}</legend>
              {finalizedRuns.map((run) => (
                <label key={run.payRunId} className="fd-checkbox-row">
                  <input type="checkbox" checked={selectedRunIds.includes(Number(run.payRunId))} onChange={() => toggleRun(run.payRunId)} data-track="ui.eb078cc8b5.16" />
                  <span>{run.periodFrom} → {run.periodTo} · {run.currencyCode} · {run.attribution}</span>
                </label>
              ))}
            </fieldset>
            <button type="button" className="fd-btn fd-btn-sm" onClick={createConsolidation} disabled={publishing || sectionErrors.payRuns || sectionErrors.consolidations || selectedRunIds.length < 2} data-track="ui.eb078cc8b5.17">
              {t('restaurants.ops.brandHq.consolidations.create')}
            </button>
          </>
        )}
        {consolidations.length > 0 && (
          <ul className="fd-card-meta fd-stack-sm">
            {consolidations.map((consolidation) => (
              <li key={consolidation.id}>
                {consolidation.periodFrom} → {consolidation.periodTo} · {consolidation.status} · {consolidation.members?.length || 0} {t('restaurants.ops.brandHq.consolidations.members')}
                {consolidation.totals?.converted?.convertedTotalCents != null && (
                  <> · {money(consolidation.totals.converted.convertedTotalCents, consolidation.totals.converted.reportingCurrency)}</>
                )}
                {' '}
                <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" disabled={detailLoading} onClick={() => viewConsolidation(consolidation.id)} data-track="ui.eb078cc8b5.21">{t('restaurants.ops.brandHq.consolidations.viewDetails')}</button>
                {consolidation.status === 'draft' && (
                  <>
                    {' '}
                    <button type="button" className="fd-btn fd-btn-sm" disabled={publishing} onClick={() => consolidationAction(consolidation.id, 'finalize')} data-track="ui.eb078cc8b5.18">{t('restaurants.ops.brandHq.consolidations.finalize')}</button>
                  </>
                )}
                {consolidation.status === 'finalized' && (
                  <>
                    {' '}
                    <button type="button" className="fd-btn fd-btn-sm" disabled={publishing} onClick={() => consolidationAction(consolidation.id, 'approve')} data-track="ui.eb078cc8b5.19">{t('restaurants.ops.brandHq.consolidations.approve')}</button>
                  </>
                )}
                {(consolidation.status === 'draft' || consolidation.status === 'finalized' || consolidation.status === 'approved') && !consolidation.voidPending && (
                  <>
                    {' '}
                    <button type="button" className="fd-btn fd-btn-sm" disabled={publishing} onClick={() => consolidationAction(consolidation.id, 'void')} data-track="ui.eb078cc8b5.20">{t('restaurants.ops.brandHq.consolidations.void')}</button>
                  </>
                )}
                {consolidation.voidPending && (
                  <>
                    {' '}
                    <span className="fd-card-meta">{t('restaurants.ops.brandHq.consolidations.voidPending')}</span>
                    {' '}
                    <button type="button" className="fd-btn fd-btn-sm" disabled={publishing} onClick={() => consolidationAction(consolidation.id, 'voidApprove')} data-track="ui.eb078cc8b5.21">{t('restaurants.ops.brandHq.consolidations.voidApprove')}</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {detailLoading && <p role="status">{t('restaurants.ops.brandHq.loading')}</p>}
        {detailError && <p role="alert">{t('restaurants.ops.brandHq.consolidations.detailError')}</p>}
        {consolidationDetail && (
          <div className="fd-stack-sm">
            <h5 className="fd-settings-subhead fd-settings-subhead--flush">
              {t('restaurants.ops.brandHq.consolidations.detailTitle', { id: consolidationDetail.id })}
            </h5>
            <p className="fd-card-meta">
              {consolidationDetail.periodFrom} → {consolidationDetail.periodTo} · {consolidationDetail.status}
              {consolidationDetail.finalizedAt ? ` · ${t('restaurants.ops.brandHq.consolidations.finalizedAt', { date: String(consolidationDetail.finalizedAt).slice(0, 10) })}` : ''}
              {consolidationDetail.approvedAt ? ` · ${t('restaurants.ops.brandHq.consolidations.approvedAt', { date: String(consolidationDetail.approvedAt).slice(0, 10) })}` : ''}
            </p>
            {(consolidationDetail.totals?.perCurrency || []).length > 0 && (
              <p className="fd-card-meta">
                {(consolidationDetail.totals.perCurrency).map((entry) => `${money(entry.totalPayCents, entry.currencyCode)}`).join(' · ')}
                {consolidationDetail.totals?.converted?.convertedTotalCents != null && (
                  <> · {money(consolidationDetail.totals.converted.convertedTotalCents, consolidationDetail.totals.converted.reportingCurrency)}</>
                )}
              </p>
            )}
            <ul className="fd-card-meta fd-stack-sm">
              {(consolidationDetail.members || []).map((member) => (
                <li key={member.payRunId}>
                  {t('restaurants.ops.brandHq.consolidations.memberRun', { id: member.payRunId })} · {member.periodFrom} → {member.periodTo} · {member.status || '—'} · {money(member.totals?.total_pay_cents, member.currencyCode)}
                </li>
              ))}
            </ul>
            <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={() => setConsolidationDetail(null)} data-track="ui.eb078cc8b5.24">{t('restaurants.ops.brandHq.consolidations.closeDetails')}</button>
          </div>
        )}
      </div>

      <div className="fd-settings-note fd-stack">
        <h4 className="fd-settings-subhead fd-settings-subhead--flush"><FileText size={15} /> {t('restaurants.ops.brandHq.franchise.title')}</h4>
        {franchiseError && <p role="alert">{franchiseError}</p>}
        {franchiseReport && (
          <>
            <p className="fd-card-meta">
              {t('restaurants.ops.brandHq.franchise.reportingCurrency', { currency: franchiseReport.reportingCurrency })}
              {franchiseReport.rateDate ? ` · ${t('restaurants.ops.brandHq.franchise.rateDate', { date: franchiseReport.rateDate })}` : ''}
              {franchiseReport.isDefaultPolicy ? ` · ${t('restaurants.ops.brandHq.franchise.defaultPolicy')}` : ''}
              {franchiseReport.missingCurrencies?.length > 0 && ` · ${t('restaurants.ops.brandHq.franchise.missingRates', { currencies: franchiseReport.missingCurrencies.join(', ') })}`}
            </p>
            <div className="fd-scroll-x merchant-tool__table" tabIndex={0} role="region" aria-label={t('restaurants.ops.brandHq.franchise.title')}>
              <table className="fd-table">
                <thead>
                  <tr>
                    <th scope="col">{t('restaurants.ops.brandHq.franchise.storeCol')}</th>
                    <th scope="col">{t('restaurants.ops.brandHq.franchise.salesCol')}</th>
                    <th scope="col">{t('restaurants.ops.brandHq.franchise.royaltyCol')}</th>
                    <th scope="col">{t('restaurants.ops.brandHq.franchise.marketingCol')}</th>
                    <th scope="col">{t('restaurants.ops.brandHq.franchise.agreementCol')}</th>
                    <th scope="col">{t('restaurants.ops.brandHq.franchise.accrualCol')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(franchiseReport.stores || []).filter(store=>allowedStores.has(`${store.restaurantId}:${store.locationId}`) || (franchiseReport.scope?.totalsScoped===true && franchiseReport.view==='franchisee')).map((store) => {
                    const sales=store.sales || [];
                    const royalties=store.royalty || [];
                    return (
                      <tr key={`${store.restaurantId}-${store.locationId}`}>
                        <td><strong>{store.locationName}</strong> · {store.restaurantName}</td>
                        <td>{sales.length ? sales.map((line,index)=><div key={line.currencyCode || index}>{money(line.netCollectedCents,line.currencyCode)}</div>) : '—'}</td>
                        <td>{store.noAgreement || !royalties.length ? '—' : royalties.map((line,index)=><div key={line.currencyCode || index}>{money(line.royaltyCents,line.currencyCode)}</div>)}</td>
                        <td>{store.noAgreement || !royalties.length ? '—' : royalties.map((line,index)=><div key={line.currencyCode || index}>{money(line.marketingCents,line.currencyCode)}</div>)}</td>
                        <td>
                          {store.noAgreement || !store.agreement
                            ? t('restaurants.ops.brandHq.franchise.noAgreement')
                            : `${t('restaurants.ops.brandHq.franchise.royaltyBps', { bps: store.agreement.royaltyBps })} · ${t('restaurants.ops.brandHq.franchise.marketingBps', { bps: store.agreement.marketingFeeBps })}`}
                        </td>
                        <td>
                          {store.noAgreement || !store.agreement?.accrualStatus ? '—' : (
                            <>
                              {t(`restaurants.ops.brandHq.franchise.accrualStatus.${store.agreement.accrualStatus}`)}
                              {store.agreement.accrualStatus === 'failed' && store.agreement.failedAccrualCount > 0 && (
                                <> · {t('restaurants.ops.brandHq.franchise.accrualFailedCount', { count: store.agreement.failedAccrualCount })}</>
                              )}
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {franchiseReport.scope?.totalsScoped===true && franchiseReport.totals ? <p className="fd-card-meta">
              {t('restaurants.ops.brandHq.franchise.totalsSales')}: {franchiseReport.totals.salesConvertedCents == null ? '—' : money(franchiseReport.totals.salesConvertedCents, franchiseReport.reportingCurrency)}
              {' · '}{t('restaurants.ops.brandHq.franchise.totalsRoyalty')}: {franchiseReport.totals.royaltyConvertedCents == null ? '—' : money(franchiseReport.totals.royaltyConvertedCents, franchiseReport.reportingCurrency)}
              {' · '}{t('restaurants.ops.brandHq.franchise.totalsMarketing')}: {franchiseReport.totals.marketingFeeConvertedCents == null ? '—' : money(franchiseReport.totals.marketingFeeConvertedCents, franchiseReport.reportingCurrency)}
              {' · '}{t('restaurants.ops.brandHq.franchise.totalsInitial')}: {franchiseReport.totals.initialFeesConvertedCents == null ? '—' : money(franchiseReport.totals.initialFeesConvertedCents, franchiseReport.reportingCurrency)}
            </p> : unavailable(t('restaurants.ops.brandHq.franchise.title'))}
            {(franchiseReport.ambiguousStores || []).some(store=>allowedStores.has(`${store.restaurantId}:${store.locationId}`)) && (
              <div className="fd-stack-sm">
                <p role="alert"><strong>{t('restaurants.ops.brandHq.franchise.mappings.ambiguousTitle')}</strong></p>
                <p className="fd-card-meta">{t('restaurants.ops.brandHq.franchise.mappings.ambiguousHint')}</p>
                <ul className="fd-card-meta fd-list-disc-sm">
                  {(franchiseReport.ambiguousStores || []).filter(store=>allowedStores.has(`${store.restaurantId}:${store.locationId}`)).map((store) => (
                    <li key={store.locationId}>
                      {store.locationName} · {store.restaurantName} · {t('restaurants.ops.brandHq.franchise.mappings.ambiguousCount', { count: store.ambiguousCandidateCount })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
        {franchiseMappings && franchiseMappings.scope?.locationsScoped!==true && unavailable(t('restaurants.ops.brandHq.franchise.mappings.title'))}
        {franchiseMappings?.scope?.locationsScoped===true && (
          <div className="fd-stack-sm">
            <h5 className="fd-settings-subhead fd-settings-subhead--flush">{t('restaurants.ops.brandHq.franchise.mappings.title')}</h5>
            <p className="fd-card-meta">{t('restaurants.ops.brandHq.franchise.mappings.hint')}</p>
            {(franchiseMappings.unmappedStores || []).length > 0 && (
              <div className="fd-stack-sm">
                <p><strong>{t('restaurants.ops.brandHq.franchise.mappings.unmappedTitle')}</strong></p>
                <ul className="fd-card-meta fd-list-disc-sm">
                  {(franchiseMappings.unmappedStores || []).filter(store=>allowedStores.has(`${store.restaurantId}:${store.locationId}`)).map((store) => (
                    <li key={store.locationId}>
                      {store.locationName} · {store.restaurantName}
                      {canWriteMappingLocation(store.locationId) && writableAgreements.length > 0 && <span className="fd-row">
                        <select
                          aria-label={t('restaurants.ops.brandHq.franchise.mappings.selectAgreement')}
                          value={selectedMappingAgreement(store.locationId)}
                          disabled={publishing || attaching}
                          onChange={(event) => selectMappingAgreement(store.locationId, event.target.value)}
                        >
                          <option value="">{t('restaurants.ops.brandHq.franchise.mappings.selectAgreement')}</option>
                          {writableAgreements.map((agreement) => (
                            <option key={agreement.agreementId} value={agreement.agreementId}>{agreementLabel(agreement)}</option>
                          ))}
                        </select>
                        <button type="button" className="fd-btn fd-btn-sm" disabled={publishing || attaching || !selectedMappingAgreement(store.locationId)} onClick={() => assignMapping(store.locationId)} data-track="ui.eb078cc8b5.21">
                          {t('restaurants.ops.brandHq.franchise.mappings.assign')}
                        </button>
                      </span>}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {(franchiseMappings.mappings || []).length > 0 && (
              <ul className="fd-card-meta fd-list-disc-sm">
                {(franchiseMappings.mappings || []).filter(mapping=>allowedStores.has(`${mapping.restaurantId}:${mapping.locationId}`)).map((mapping) => (
                  <li key={mapping.locationId}>
                    {mapping.locationName} · {mapping.restaurantName} · {agreementLabel(mapping.agreement)}
                    {mapping.agreement.mappingAmbiguous && ` · ${t('restaurants.ops.brandHq.franchise.mappings.ambiguousTitle')}`}
                    {canWriteMappingLocation(mapping.locationId) && <span className="fd-row">
                      {writableAgreements.length > 0 && <><select
                        aria-label={t('restaurants.ops.brandHq.franchise.mappings.selectAgreement')}
                        value={selectedMappingAgreement(mapping.locationId, mapping.agreement.agreementId)}
                        disabled={publishing || attaching}
                        onChange={(event) => selectMappingAgreement(mapping.locationId, event.target.value)}
                      >
                        <option value="">{t('restaurants.ops.brandHq.franchise.mappings.selectAgreement')}</option>
                        {writableAgreements.map((agreement) => (
                          <option key={agreement.agreementId} value={agreement.agreementId}>{agreementLabel(agreement)}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="fd-btn fd-btn-sm"
                        disabled={publishing || attaching || !selectedMappingAgreement(mapping.locationId) || selectedMappingAgreement(mapping.locationId) === String(mapping.agreement.agreementId)}
                        onClick={() => assignMapping(mapping.locationId)}
                        data-track="ui.eb078cc8b5.22"
                      >
                        {t('restaurants.ops.brandHq.franchise.mappings.change')}
                      </button></>}
                      <button type="button" className="fd-btn fd-btn-sm" disabled={publishing || attaching} onClick={() => removeMapping(mapping.locationId)} data-track="ui.eb078cc8b5.23">
                        {t('restaurants.ops.brandHq.franchise.mappings.unassign')}
                      </button>
                    </span>}
                  </li>
                ))}
              </ul>
            )}
            {(franchiseMappings.unmappedStores || []).length === 0 && (franchiseMappings.mappings || []).length === 0 && (
              <p className="fd-card-meta">{t('restaurants.ops.brandHq.franchise.mappings.noStores')}</p>
            )}
          </div>
        )}
      </div>

      <div className="fd-settings-note" style={{ marginTop: '1rem' }}>
        <h4 className="fd-settings-subhead fd-settings-subhead--flush"><Building2 size={15} /> {t('restaurants.ops.brandHq.attachTitle')}</h4>
        <p className="fd-card-meta">{t('restaurants.ops.brandHq.attachHint')}</p>
        <form onSubmit={attach} className="fd-row" style={{ alignItems: 'end', gap: '0.75rem', flexWrap: 'wrap' }} data-track="ui.eb078cc8b5.4">
          <div className="fd-field">
            <label htmlFor="brand-hq-attach">{t('restaurants.ops.brandHq.restaurantIdLabel')}</label>
            <input id="brand-hq-attach" inputMode="numeric" value={attachRestaurantId} onChange={(event) => setAttachRestaurantId(event.target.value)} required />
          </div>
          <button type="submit" className="fd-btn fd-btn-sm" disabled={attaching} data-track="ui.eb078cc8b5.5">
            {attaching ? <RefreshCw size={14} className="fd-spin" /> : <Building2 size={14} />} {t('restaurants.ops.brandHq.attach')}
          </button>
        </form>
      </div>
    </div>
  );
}
