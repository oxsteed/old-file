import './MerchantToolPanels.css';
import './MerchantHubAcceptance.css';
import {currentAuthEpoch,isCurrentAuthEpoch} from '../../api/authSessionEpoch';
import {AuthContext} from '../../context/AuthContext';
import i18nInstance from 'i18next';
import React, { useCallback, useContext,useEffect,useRef,useState } from "react";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import api from "../../api/axios";
import {
  createRestaurantHQRegion,
  updateRestaurantHQRegion,
  getRestaurantHQRollup,
  getRestaurantHQLaborRollup,
  listRestaurantHQRegions,
  publishRestaurantHQMenu,
  getRestaurantHQFxPolicy,
  updateRestaurantHQFxPolicy,
  listRestaurantHQFxRates,
  createRestaurantHQFxRate,
  approveRestaurantHQPayRun,
  listRestaurantHQLaborPolicies,
  updateRestaurantHQLaborPolicy,
  listLaborBorrows,
  requestLaborBorrow,
  approveLaborBorrow,
  declineLaborBorrow,
  getSharedRoster,
} from "../../api/food";
import { listPayRuns } from "../../api/restaurants";
import { apiErrorMessage } from "./foodShared";
import { localDate, permits } from "./restaurantOperationsContext";
import { moneyMinor } from "../../lib/moneyExact";
function formatPercentPoints(value, language) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  try {
    return new Intl.NumberFormat(language || undefined, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(value) / 100);
  } catch {
    return `${Number(value).toFixed(1)}%`;
  }
}
const pct = (value) => formatPercentPoints(value, i18nInstance.language);
export default function RestaurantHQPanel(props) {
  const r=props.restaurant;
  return <RestaurantHQWorkspace key={`${r.id}:${permits(r,'settings.manage')}:${permits(r,'payroll.view')}:${currentAuthEpoch()}`} {...props}/>;
}
function RestaurantHQWorkspace({ t, restaurant, bare = false }) {
  const epoch=currentAuthEpoch(), mounted=useRef(true), seq=useRef(0), lock=useRef(false);
  const current=()=>mounted.current && isCurrentAuthEpoch(epoch);
  useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;seq.current++;};},[]);
  const [sectionErrors,setSectionErrors]=useState({});
  const [loadedRange,setLoadedRange]=useState('');
  const begin=()=>{
    if(!current() || lock.current || loading || error || loadedRange!==`${from}:${to}`)return false;
    lock.current=true;setBusy(true);return true;
  };
  const finish=()=>{lock.current=false;if(current())setBusy(false);};
  const { i18n } = useTranslation(),
    shared = (key) => t(`restaurants.ops.shared.${key}`),
    canManage = permits(restaurant, "settings.manage"),
    canViewPayroll = permits(restaurant, "payroll.view"), canApprovePayRun=canManage && permits(restaurant,'payroll.manage');
  const actor=useContext(AuthContext)?.user;
  const today = localDate(restaurant.timezone || "UTC");
  const [from, setFrom] = useState(() =>
      new Date(Date.parse(`${today}T00:00Z`) - 30 * 86400000)
        .toISOString()
        .slice(0, 10),
    ),
    [to, setTo] = useState(today);
  const [labor, setLabor] = useState(null);
  const [stores, setStores] = useState([]),
    [regions, setRegions] = useState([]),
    [regionError, setRegionError] = useState(""),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  // Phase 8: converted rollup totals, FX policy/rates, HQ pay-run
  // approvals, per-store labor policies, labor borrowing.
  const [converted, setConverted] = useState(null);
  const [fxPolicy, setFxPolicy] = useState(null);
  const [fxRates, setFxRates] = useState([]);
  const [fxForm, setFxForm] = useState({ reportingCurrency: "", rateSource: "stored", rateDateMode: "period_end", rateDate: "" });
  const [rateForm, setRateForm] = useState({ baseCurrency: "", quoteCurrency: "", rate: "", rateDate: "" });
  const [payRuns, setPayRuns] = useState([]);
  const [laborPolicies, setLaborPolicies] = useState([]);
  const [policyEdits, setPolicyEdits] = useState({});
  const [borrows, setBorrows] = useState([]);
  const [roster, setRoster] = useState(null);
  const [borrowForm, setBorrowForm] = useState({ staffUserId: "", homeLocationId: "", borrowLocationId: "", shiftDate: "", startTime: "09:00", endTime: "13:00", roleLabel: "" });
  const [sourceId, setSourceId] = useState(""),
    [targetIds, setTargetIds] = useState([]),
    [preview, setPreview] = useState(null);
  const [region, setRegion] = useState({
      code: "",
      name: "",
      parentRegionId: "",
      status: "active",
    }),
    [regionId, setRegionId] = useState("");
  useEffect(() => {
    setSourceId("");
    setTargetIds([]);
    setPreview(null);
    setRegionId("");
  }, [restaurant.id]);
  const load = useCallback(async () => {
    if (!current()) return;
    const token=++seq.current;
    setLoading(true);setLoadedRange('');setError('');setRegionError('');setSectionErrors({});setPreview(null);
    if(!from || !to || from>to){setError(t('restaurants.ops.hq.loadError'));setLoading(false);return;}
    const range={from,to};
    const jobs=[['rollup',()=>getRestaurantHQRollup(restaurant.id,range)]];
    if(canViewPayroll)jobs.push(['labor',()=>getRestaurantHQLaborRollup(restaurant.id,range)],['payRuns',()=>listPayRuns(restaurant.id,{limit:50})],['borrows',()=>listLaborBorrows(restaurant.id,range)],['roster',()=>getSharedRoster(restaurant.id,range)]);
    if(canManage)jobs.push(['regions',()=>listRestaurantHQRegions(restaurant.id)],['fxPolicy',()=>getRestaurantHQFxPolicy(restaurant.id)],['fxRates',()=>listRestaurantHQFxRates(restaurant.id,{limit:20})],['laborPolicies',()=>listRestaurantHQLaborPolicies(restaurant.id)]);
    const results=await Promise.allSettled(jobs.map(([,run])=>run()));
    if(!current() || token!==seq.current)return;
    const lanes=Object.fromEntries(jobs.map(([key],index)=>[key,results[index]])), errors={};
    const value=(key,fallback,valid=v=>v!=null)=>{
      const result=lanes[key];if(!result)return fallback;
      if(result.status==='fulfilled'&&valid(result.value))return result.value;
      errors[key]=true;return fallback;
    };
    const report=value('rollup',null,v=>Array.isArray(v?.stores));
    const nextStores=report?.stores||[];
    setStores(nextStores);setConverted(report?.converted||null);
    const validIds=new Set(nextStores.map(s=>String(s.id)));
    setSourceId(previous=>validIds.has(previous)?previous:String(nextStores[0]?.id||''));
    setTargetIds(previous=>previous.filter(id=>validIds.has(id)));
    setLabor(value('labor',null,v=>Array.isArray(v?.stores)));
    setPayRuns(value('payRuns',{},v=>Array.isArray(v?.payRuns)).payRuns||[]);
    setBorrows(value('borrows',[],Array.isArray));
    setRoster(value('roster',null,v=>Array.isArray(v?.staff)));
    setRegions(value('regions',[],Array.isArray));
    if(errors.regions)setRegionError(t('restaurants.ops.hq.loadError'));
    const policy=value('fxPolicy',null);
    setFxPolicy(policy);
    if(policy)setFxForm({reportingCurrency:policy.reportingCurrency||'',rateSource:policy.rateSource||'stored',rateDateMode:policy.rateDateMode||'period_end',rateDate:policy.rateDate||''});
    setFxRates(value('fxRates',[],Array.isArray));setLaborPolicies(value('laborPolicies',[],Array.isArray));
    setSectionErrors(errors);
    if(!report)setError(t('restaurants.ops.hq.loadError'));else setLoadedRange(`${from}:${to}`);
    setLoading(false);
  },[restaurant.id,from,to,t,canManage,canViewPayroll,epoch]);
  useEffect(()=>{load();return()=>{seq.current++;};},[load]);
  useEffect(() => {
    setPreview(null);
  }, [sourceId, targetIds]);
  const publish = async () => {
    if(!canManage||!sourceId||!targetIds.length||!stores.some(s=>String(s.id)===sourceId)||targetIds.some(id=>id===sourceId||!stores.some(s=>String(s.id)===id))||!begin())return;
    try {
      const payload = {
        sourceLocationId: Number(sourceId),
        targetLocationIds: targetIds.map(Number),
      };
      if (!preview) {
        const { data } = await api.post(
          `/restaurants/${restaurant.id}/hq/menu/preview`,
          payload,
        );
        if(current())setPreview(data);
        return;
      }
      await publishRestaurantHQMenu(restaurant.id, {
        ...payload,
        expectedRevision: preview.revision,
      });
      if(!current())return;
      setPreview(null);
      toast.success(t("restaurants.ops.hq.publishSuccess"));
      if(current())await load();
    } catch (e) {
      setPreview(null);
      toast.error(apiErrorMessage(e, t("restaurants.ops.hq.publishError")));
    } finally {
      finish();
    }
  };
  const saveRegion = async (event) => {
    event.preventDefault();
    if(!canManage||sectionErrors.regions||!begin())return;
    try {
      const payload = {
        ...region,
        parentRegionId: region.parentRegionId || null,
      };
      if (regionId)
        await updateRestaurantHQRegion(restaurant.id, regionId, payload);
      else await createRestaurantHQRegion(restaurant.id, payload);
      setRegionId("");
      setRegion({ code: "", name: "", parentRegionId: "", status: "active" });
      if(current())await load();
    } catch (e) {
      toast.error(
        apiErrorMessage(e, t("restaurants.ops.hq.regionCreateError")),
      );
    } finally {
      finish();
    }
  };
  const policy = (value, currency) =>
    value
      ? `${value.priceCents == null ? shared("inherit") : moneyMinor(value.priceCents, currency, i18n.language)} · ${value.available == null ? shared("inherit") : value.available ? shared("available") : shared("unavailable")}${value.returnAt ? " · " + new Date(value.returnAt).toLocaleString(i18n.language) : ""}`
      : shared("inherit");

  // ── Phase 8 handlers ──────────────────────────────────────────
  const saveFxPolicy = async (event) => {
    event.preventDefault();
    if(!canManage||sectionErrors.fxPolicy||!begin())return;
    try {
      const saved = await updateRestaurantHQFxPolicy(restaurant.id, {
        reportingCurrency: fxForm.reportingCurrency.trim().toUpperCase() || undefined,
        rateSource: fxForm.rateSource,
        rateDateMode: fxForm.rateDateMode,
        rateDate: fxForm.rateDateMode === "rate_date" ? fxForm.rateDate || undefined : undefined,
      });
      setFxPolicy(saved);
      toast.success(t("restaurants.ops.hq.fx.policySaved"));
      if(current())await load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("restaurants.ops.hq.fx.policyError")));
    } finally {
      finish();
    }
  };

  const saveFxRate = async (event) => {
    event.preventDefault();
    if (!rateForm.baseCurrency.trim() || !rateForm.quoteCurrency.trim() || !rateForm.rate || !rateForm.rateDate) return;
    if(!canManage||sectionErrors.fxRates||!begin())return;
    try {
      await createRestaurantHQFxRate(restaurant.id, {
        baseCurrency: rateForm.baseCurrency.trim().toUpperCase(),
        quoteCurrency: rateForm.quoteCurrency.trim().toUpperCase(),
        rate: Number(rateForm.rate),
        rateDate: rateForm.rateDate,
      });
      setRateForm({ baseCurrency: "", quoteCurrency: "", rate: "", rateDate: "" });
      toast.success(t("restaurants.ops.hq.fx.rateSaved"));
      if(current())await load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("restaurants.ops.hq.fx.rateError")));
    } finally {
      finish();
    }
  };

  const approveRun = async (payRunId) => {
    const run=payRuns.find(r=>String(r.id)===String(payRunId));
    if(!canApprovePayRun||sectionErrors.payRuns||!run||run.status!=='finalized'||run.approved_by||!actor?.id||String(run.finalized_by)===String(actor.id)||!begin())return;
    try {
      await approveRestaurantHQPayRun(restaurant.id, payRunId);
      toast.success(t("restaurants.ops.hq.payRuns.approved"));
      if(current())await load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("restaurants.ops.hq.payRuns.approveError")));
    } finally {
      finish();
    }
  };

  const saveLaborPolicy = async (locationId) => {
    const draft = policyEdits[locationId] || {};
    if(!canManage||sectionErrors.laborPolicies||!laborPolicies.some(row=>String(row.locationId)===String(locationId))||!begin())return;
    try {
      await updateRestaurantHQLaborPolicy(restaurant.id, locationId, {
        overtimeThresholdHours: draft.overtimeThresholdHours === undefined || draft.overtimeThresholdHours === "" ? undefined : Number(draft.overtimeThresholdHours),
        overtimeMultiplierBps: draft.overtimeMultiplier === undefined || draft.overtimeMultiplier === "" ? undefined : Math.round(Number(draft.overtimeMultiplier) * 100),
        breakAfterMinutes: draft.breakAfterMinutes === undefined || draft.breakAfterMinutes === "" ? undefined : Number(draft.breakAfterMinutes),
      });
      toast.success(t("restaurants.ops.hq.laborPolicies.saved"));
      if(current())await load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("restaurants.ops.hq.laborPolicies.saveError")));
    } finally {
      finish();
    }
  };

  const submitBorrow = async (event) => {
    event.preventDefault();
    if (!borrowForm.staffUserId || !borrowForm.homeLocationId || !borrowForm.borrowLocationId || !borrowForm.shiftDate) return;
    if(sectionErrors.borrows||sectionErrors.roster||!roster?.staff?.some(m=>String(m.userId)===borrowForm.staffUserId)||!stores.some(s=>String(s.id)===borrowForm.homeLocationId)||!stores.some(s=>String(s.id)===borrowForm.borrowLocationId)||!begin())return;
    try {
      await requestLaborBorrow(restaurant.id, {
        staffUserId: Number(borrowForm.staffUserId),
        homeLocationId: Number(borrowForm.homeLocationId),
        borrowLocationId: Number(borrowForm.borrowLocationId),
        shiftDate: borrowForm.shiftDate,
        startTime: borrowForm.startTime,
        endTime: borrowForm.endTime,
        roleLabel: borrowForm.roleLabel.trim() || undefined,
      });
      toast.success(t("restaurants.ops.hq.borrows.requested"));
      setBorrowForm((f) => ({ ...f, shiftDate: "", roleLabel: "" }));
      if(current())await load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("restaurants.ops.hq.borrows.requestError")));
    } finally {
      finish();
    }
  };

  const reviewBorrow = async (borrowId, approve) => {
    if(sectionErrors.borrows||!borrows.some(b=>String(b.id)===String(borrowId)&&b.status==='requested')||!begin())return;
    try {
      if (approve) await approveLaborBorrow(restaurant.id, borrowId);
      else await declineLaborBorrow(restaurant.id, borrowId);
      toast.success(t(approve ? "restaurants.ops.hq.borrows.approved" : "restaurants.ops.hq.borrows.declined"));
      if(current())await load();
    } catch (err) {
      toast.error(apiErrorMessage(err, t("restaurants.ops.hq.borrows.reviewError")));
    } finally {
      finish();
    }
  };

  const pendingPayRuns = payRuns.filter((r) => r.status === "finalized" && !r.approved_by);
  const pendingBorrows = borrows.filter((b) => b.status === "requested");
  return (
    <div className={bare ? "merchant-tool merchant-tool--hq merchant-hub-acceptance" : "fd-section merchant-tool merchant-tool--hq merchant-hub-acceptance"}>
      <h3>{t("restaurants.ops.hq.title")}</h3>
      <div className="fd-row merchant-tool__datebar">
        <label>
          {shared("from")}
          <input
            type="date"
            value={from}
            max={to}
            disabled={busy}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          {shared("to")}
          <input
            type="date"
            value={to}
            min={from}
            disabled={busy}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="fd-btn"
          onClick={load}
          disabled={loading || busy} data-track="ui.ec032c849d.1"
        >
          {shared("retry")}
        </button>
      </div>
      {loading && <p role="status">{t("restaurants.ops.hq.loading")}</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && loadedRange===`${from}:${to}` && <>
      <div className="merchant-hub-lane-errors">{Object.keys(sectionErrors).filter(k=>k!=='rollup'&&k!=='regions').map(key=><div role="alert" className="merchant-hub-error" key={key}>{t(`restaurants.ops.hq.${({labor:'labor.title',payRuns:'payRuns.title',borrows:'borrows.title',roster:'borrows.rosterTitle',fxPolicy:'fx.title',fxRates:'fx.title',laborPolicies:'laborPolicies.title'})[key]}`)}: {t('common.sectionLoadFailed')}<button type="button" className="fd-btn fd-btn-secondary" disabled={busy} onClick={load} data-track="ui.ec032c849d.18">{t('common.retry')}</button></div>)}</div>
      {stores.length===0 && <p className="fd-empty">{shared('noStores')}</p>}
      <div className="fd-ops-checklists-grid">
        {stores.map((store) => (
          <section className="fd-ops-checklist-card" key={store.id}>
            <h4>{store.name}</h4>
            <p>
              {t("restaurants.ops.hq.auditScore")}:{" "}
              {pct(store.health?.latestAuditScorePercent)} ·{" "}
              {t("restaurants.ops.hq.openFindings")}:{" "}
              {store.health?.openFindings ?? "—"}
            </p>
            <p>
              {t("restaurants.ops.hq.checklists")}:{" "}
              {pct(store.compliance?.checklistCompletionPercent)} ·{" "}
              {t("restaurants.ops.hq.training")}:{" "}
              {pct(store.compliance?.trainingCompletionPercent)}
            </p>
            {(store.sales || []).map((sale) => (
              <p key={sale.currencyCode}>
                {shared("netSales")}:{" "}
                {moneyMinor(
                  sale.netCollectedCents,
                  sale.currencyCode,
                  i18n.language,
                )}{" "}
                · {shared("orders")}: {sale.orderCount}
              </p>
            ))}
          </section>
        ))}
      </div>
      {converted && (
        <section aria-labelledby="hq-converted-title" className="fd-settings-note fd-stack">
          <h4 id="hq-converted-title" className="fd-settings-subhead fd-settings-subhead--flush">{t("restaurants.ops.hq.fx.convertedTitle")}</h4>
          <p className="fd-card-meta">
            {t("restaurants.ops.hq.fx.reportingCurrency", { currency: converted.reportingCurrency })}
            {converted.rateDate ? ` · ${t("restaurants.ops.hq.fx.rateDate", { date: converted.rateDate })}` : ""}
            {converted.isDefaultPolicy ? ` · ${t("restaurants.ops.hq.fx.defaultPolicy")}` : ""}
          </p>
          {converted.convertedTotalCents == null ? (
            <p role="alert">{t("restaurants.ops.hq.fx.missingRate", { currencies: (converted.missingCurrencies || []).join(", ") })}</p>
          ) : (
            <p><strong>{moneyMinor(converted.convertedTotalCents, converted.reportingCurrency, i18n.language)}</strong> {t("restaurants.ops.hq.fx.convertedTotal")}</p>
          )}
          {converted.stale && converted.stalestRateDate && (
            <p role="alert">{t("restaurants.ops.hq.fx.staleRate", { date: converted.stalestRateDate, days: converted.maxRateAgeDays })}</p>
          )}
          <ul className="fd-card-meta fd-list-disc">
            {(converted.lines || []).map((line) => (
              <li key={line.currencyCode}>
                {moneyMinor(line.amountCents, line.currencyCode, i18n.language)}
                {line.convertedCents != null
                  ? ` → ${moneyMinor(line.convertedCents, converted.reportingCurrency, i18n.language)} (${t("restaurants.ops.hq.fx.rate", { rate: line.rate, date: line.rateDate })})`
                  : ` · ${t("restaurants.ops.hq.fx.noRate")}`}
              </li>
            ))}
          </ul>
        </section>
      )}
      {labor && labor.stores?.length > 0 && (
        <section aria-labelledby="hq-labor-title">
          <h4 id="hq-labor-title">{t("restaurants.ops.hq.labor.title")}</h4>
          <p className="fd-muted">{t("restaurants.ops.hq.labor.overtimeNote")}</p>
          <div className="merchant-tool__table" tabIndex={0} role="region" aria-label={t("restaurants.ops.hq.labor.title")}>
            <table className="fd-table">
              <caption className="sr-only">{t("restaurants.ops.hq.labor.title")}</caption>
              <thead>
                <tr>
                  <th scope="col">{t("restaurants.ops.hq.labor.store")}</th>
                  <th scope="col">{t("restaurants.ops.hq.labor.hours")}</th>
                  <th scope="col">{t("restaurants.ops.hq.labor.scheduled")}</th>
                  <th scope="col">{t("restaurants.ops.hq.labor.overtime")}</th>
                  <th scope="col">{t("restaurants.ops.hq.labor.cost")}</th>
                  <th scope="col">{t("restaurants.ops.hq.labor.percent")}</th>
                  <th scope="col">{t("restaurants.ops.hq.labor.staff")}</th>
                </tr>
              </thead>
              <tbody>
                {labor.stores.map((row) => (
                  <tr key={row.location_id}>
                    <th scope="row">{row.display_name}</th>
                    <td>{row.total_hours == null ? "—" : Number(row.total_hours).toFixed(1)}</td>
                    <td>{row.scheduled_hours == null ? "—" : Number(row.scheduled_hours).toFixed(1)}</td>
                    <td>{row.overtime_hours == null ? "—" : Number(row.overtime_hours).toFixed(1)}</td>
                    <td>
                      {row.labor_cost_cents == null || !row.currency ? "—" : moneyMinor(row.labor_cost_cents, row.currency, i18n.language)}
                      {row.labor_cost_converted_cents != null && labor.totals?.converted && (
                        <span className="fd-muted"> · {moneyMinor(row.labor_cost_converted_cents, labor.totals.converted.reportingCurrency, i18n.language)}</span>
                      )}
                      {row.missing_wage_count > 0 && (
                        <span className="fd-muted"> · {t("restaurants.ops.hq.labor.missingWages", { count: row.missing_wage_count })}</span>
                      )}
                    </td>
                    <td>{pct(row.labor_percent)}</td>
                    <td>{row.employee_count || 0}</td>
                  </tr>
                ))}
              </tbody>
              {labor.totals && (
                <tfoot>
                  <tr>
                    <th scope="row">{t("restaurants.ops.hq.labor.total")}</th>
                    <td>{labor.totals.total_hours == null ? "—" : Number(labor.totals.total_hours).toFixed(1)}</td>
                    <td>—</td>
                    <td>{labor.totals.overtime_hours == null ? "—" : Number(labor.totals.overtime_hours).toFixed(1)}</td>
                    <td>{labor.totals.labor_cost_cents == null ? t("restaurants.ops.hq.labor.mixedCurrency") : labor.totals.currency ? moneyMinor(labor.totals.labor_cost_cents, labor.totals.currency, i18n.language) : "—"}</td>
                    <td>{pct(labor.totals.labor_percent)}</td>
                    <td>—</td>
                  </tr>
                  {labor.totals.converted && (
                    <tr>
                      <th scope="row">{t("restaurants.ops.hq.labor.convertedTotal", { currency: labor.totals.converted.reportingCurrency })}</th>
                      <td colSpan="3">
                        {labor.totals.converted.missingCurrencies?.length > 0
                          ? t("restaurants.ops.hq.fx.missingRate", { currencies: labor.totals.converted.missingCurrencies.join(", ") })
                          : ""}
                      </td>
                      <td>{labor.totals.converted.laborCostCents == null ? "—" : moneyMinor(labor.totals.converted.laborCostCents, labor.totals.converted.reportingCurrency, i18n.language)}</td>
                      <td>{pct(labor.totals.converted.laborPercent)}</td>
                      <td>—</td>
                    </tr>
                  )}
                </tfoot>
              )}
            </table>
          </div>
          {labor.totals?.converted?.stale && labor.totals.converted.stalestRateDate && (
            <p role="alert">{t("restaurants.ops.hq.fx.staleRate", { date: labor.totals.converted.stalestRateDate, days: labor.totals.converted.maxRateAgeDays })}</p>
          )}
        </section>
      )}
      {canManage && (
        <>
          <h4>{t("restaurants.ops.hq.regionsTitle")}</h4>
          {regionError && <p role="alert">{regionError}</p>}
          <div className="fd-ops-checklists-grid">
            {regions.map((row) => (
              <div key={row.id} className="fd-ops-checklist-card">
                <strong>{row.name}</strong>
                <p>
                  {row.code} · {row.store_count || 0} ·{" "}
                  {shared(`status.${row.status}`)}
                </p>
                <button
                  type="button"
                  className="fd-btn"
                  onClick={() => {
                    setRegionId(String(row.id));
                    setRegion({
                      code: row.code,
                      name: row.name,
                      parentRegionId: row.parent_region_id
                        ? String(row.parent_region_id)
                        : "",
                      status: row.status,
                    });
                  }} data-track="ui.ec032c849d.2"
                >
                  {shared("edit")}
                </button>
              </div>
            ))}
          </div>
          <form onSubmit={saveRegion} className="fd-form-stack" data-track="ui.ec032c849d.3">
            <label>
              {t("restaurants.ops.hq.regionCode")}
              <input
                value={region.code}
                onChange={(e) =>
                  setRegion((r) => ({ ...r, code: e.target.value }))
                }
                minLength={2}
                maxLength={48}
                disabled={region.code === "all-stores" && !!regionId}
                required
              />
            </label>
            <label>
              {t("restaurants.ops.hq.regionName")}
              <input
                value={region.name}
                onChange={(e) =>
                  setRegion((r) => ({ ...r, name: e.target.value }))
                }
                minLength={2}
                maxLength={160}
                required
              />
            </label>
            <label>
              {t("restaurants.ops.hq.regionParent")}
              <select
                value={region.parentRegionId}
                disabled={region.code === "all-stores" && !!regionId}
                onChange={(e) =>
                  setRegion((r) => ({ ...r, parentRegionId: e.target.value }))
                }
              >
                <option value="">{t("restaurants.ops.hq.regionRoot")}</option>
                {regions
                  .filter(
                    (row) =>
                      row.status === "active" && String(row.id) !== regionId,
                  )
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
              </select>
            </label>
            {regionId && region.code !== "all-stores" && (
              <label>
                {shared("statusLabel")}
                <select
                  value={region.status}
                  onChange={(e) =>
                    setRegion((r) => ({ ...r, status: e.target.value }))
                  }
                >
                  <option value="active">{shared("status.active")}</option>
                  <option value="archived">{shared("status.archived")}</option>
                </select>
              </label>
            )}
            <button className="fd-btn" disabled={busy || sectionErrors.regions} data-track="ui.ec032c849d.4">
              {regionId ? shared("save") : t("restaurants.ops.hq.regionCreate")}
            </button>
            {regionId && (
              <button
                type="button"
                className="fd-btn"
                onClick={() => {
                  setRegionId("");
                  setRegion({
                    code: "",
                    name: "",
                    parentRegionId: "",
                    status: "active",
                  });
                }} data-track="ui.ec032c849d.5"
              >
                {shared("cancel")}
              </button>
            )}
          </form>
          <h4>{t("restaurants.ops.hq.publishTitle")}</h4>
          <p>{t("restaurants.ops.hq.publishHint")}</p>
          <label>
            {t("restaurants.ops.hq.sourceStore")}
            <select
              disabled={busy} value={sourceId}
              onChange={(e) => {
                setSourceId(e.target.value);
                setTargetIds([]);
              }}
            >
              {stores.map((store) => (
                <option key={store.id} value={store.id}>
                  {store.name}
                </option>
              ))}
            </select>
          </label>
          <fieldset>
            <legend>{t("restaurants.ops.hq.targetStores")}</legend>
            {stores
              .filter((s) => String(s.id) !== sourceId)
              .map((store) => (
                <label key={store.id} className="fd-checkbox-row">
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={targetIds.includes(String(store.id))}
                    onChange={() =>
                      setTargetIds((ids) =>
                        ids.includes(String(store.id))
                          ? ids.filter((id) => id !== String(store.id))
                          : [...ids, String(store.id)],
                      )
                    } data-track="ui.ec032c849d.6"
                  />
                  {store.name}
                </label>
              ))}
          </fieldset>
          {preview && (
            <section role="region" aria-label={shared("preview")}>
              <h5>{shared("preview")}</h5>
              <p>{shared("publishWarning")}</p>
              <ul>
                {preview.changes.map((change) => (
                  <li key={`${change.locationId}:${change.itemId}`}>
                    {stores.find((s) => s.id === change.locationId)?.name} ·{" "}
                    {change.itemName || change.itemId}:{" "}
                    {policy(change.before, restaurant.currency_code)} →{" "}
                    {policy(change.after, restaurant.currency_code)}
                  </li>
                ))}
              </ul>
              {!preview.changes.length && <p>{shared("noChanges")}</p>}
            </section>
          )}
          <button
            type="button"
            className="fd-btn fd-btn-primary"
            disabled={busy || !sourceId || !targetIds.length}
            onClick={publish} data-track="ui.ec032c849d.7"
          >
            {preview ? t("restaurants.ops.hq.publish") : shared("preview")}
          </button>
          <h4>{t("restaurants.ops.hq.fx.title")}</h4>
          <p className="fd-muted">{t("restaurants.ops.hq.fx.hint")}</p>
          <form onSubmit={saveFxPolicy} className="fd-row fd-form-row-end" data-track="ui.ec032c849d.8">
            <label>
              {t("restaurants.ops.hq.fx.reportingCurrencyLabel")}
              <input
                value={fxForm.reportingCurrency}
                placeholder={fxPolicy?.reportingCurrency || "USD"}
                onChange={(e) => setFxForm((f) => ({ ...f, reportingCurrency: e.target.value }))}
                className="fd-input-currency"
              />
            </label>
            <label>
              {t("restaurants.ops.hq.fx.rateSourceLabel")}
              <select value={fxForm.rateSource} onChange={(e) => setFxForm((f) => ({ ...f, rateSource: e.target.value }))}>
                <option value="stored">{t("restaurants.ops.hq.fx.sourceStored")}</option>
                <option value="admin_entered">{t("restaurants.ops.hq.fx.sourceAdmin")}</option>
                <option value="import">{t("restaurants.ops.hq.fx.sourceImport")}</option>
              </select>
            </label>
            <label>
              {t("restaurants.ops.hq.fx.rateDateModeLabel")}
              <select value={fxForm.rateDateMode} onChange={(e) => setFxForm((f) => ({ ...f, rateDateMode: e.target.value }))}>
                <option value="period_end">{t("restaurants.ops.hq.fx.modePeriodEnd")}</option>
                <option value="rate_date">{t("restaurants.ops.hq.fx.modeRateDate")}</option>
              </select>
            </label>
            {fxForm.rateDateMode === "rate_date" && (
              <label>
                {t("restaurants.ops.hq.fx.rateDateLabel")}
                <input type="date" value={fxForm.rateDate} onChange={(e) => setFxForm((f) => ({ ...f, rateDate: e.target.value }))} />
              </label>
            )}
            <button type="submit" className="fd-btn" disabled={busy || sectionErrors.fxPolicy} data-track="ui.ec032c849d.9">{shared("save")}</button>
          </form>
          <form onSubmit={saveFxRate} className="fd-row fd-form-row-end" data-track="ui.ec032c849d.10">
            <label>
              {t("restaurants.ops.hq.fx.baseLabel")}
              <input value={rateForm.baseCurrency} placeholder="HTG" onChange={(e) => setRateForm((f) => ({ ...f, baseCurrency: e.target.value }))} className="fd-input-currency" />
            </label>
            <label>
              {t("restaurants.ops.hq.fx.quoteLabel")}
              <input value={rateForm.quoteCurrency} placeholder="USD" onChange={(e) => setRateForm((f) => ({ ...f, quoteCurrency: e.target.value }))} className="fd-input-currency" />
            </label>
            <label>
              {t("restaurants.ops.hq.fx.rateLabel")}
              <input type="number" step="any" min="0" value={rateForm.rate} placeholder="0.0076" onChange={(e) => setRateForm((f) => ({ ...f, rate: e.target.value }))} className="fd-input-rate" />
            </label>
            <label>
              {t("restaurants.ops.hq.fx.rateDateLabel")}
              <input type="date" value={rateForm.rateDate} onChange={(e) => setRateForm((f) => ({ ...f, rateDate: e.target.value }))} />
            </label>
            <button type="submit" className="fd-btn" disabled={busy || sectionErrors.fxRates} data-track="ui.ec032c849d.11">{t("restaurants.ops.hq.fx.addRate")}</button>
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
          <h4>{t("restaurants.ops.hq.laborPolicies.title")}</h4>
          <p className="fd-muted">{t("restaurants.ops.hq.laborPolicies.hint")}</p>
          {sectionErrors.laborPolicies ? null : laborPolicies.length === 0 ? (
            <p className="fd-muted">{t("restaurants.ops.hq.laborPolicies.none")}</p>
          ) : (
            <div className="fd-scroll-x merchant-tool__table" tabIndex={0} role="region" aria-label={t("restaurants.ops.hq.laborPolicies.title")}>
              <table className="fd-table">
                <thead>
                  <tr>
                    <th scope="col">{t("restaurants.ops.hq.laborPolicies.store")}</th>
                    <th scope="col">{t("restaurants.ops.hq.laborPolicies.source")}</th>
                    <th scope="col">{t("restaurants.ops.hq.laborPolicies.weeklyThreshold")}</th>
                    <th scope="col">{t("restaurants.ops.hq.laborPolicies.multiplier")}</th>
                    <th scope="col">{t("restaurants.ops.hq.laborPolicies.breakAfter")}</th>
                    <th scope="col"><span className="sr-only">{shared("save")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {laborPolicies.map((row) => {
                    const draft = policyEdits[row.locationId] || {};
                    const policy = row.policy || {};
                    return (
                      <tr key={row.locationId}>
                        <th scope="row">{row.displayName || row.locationId}</th>
                        <td>{row.source}</td>
                        <td>
                          <input
                            type="number" step="any" min="0"
                            value={draft.overtimeThresholdHours ?? policy.overtime_threshold_hours ?? ""}
                            onChange={(e) => setPolicyEdits((d) => ({ ...d, [row.locationId]: { ...d[row.locationId], overtimeThresholdHours: e.target.value } }))}
                            className="fd-input-currency"
                            aria-label={t("restaurants.ops.hq.laborPolicies.weeklyThreshold")}
                          />
                        </td>
                        <td>
                          <input
                            type="number" step="any" min="0"
                            value={draft.overtimeMultiplier ?? (policy.overtime_multiplier_bps == null ? "" : (policy.overtime_multiplier_bps / 100))}
                            onChange={(e) => setPolicyEdits((d) => ({ ...d, [row.locationId]: { ...d[row.locationId], overtimeMultiplier: e.target.value } }))}
                            className="fd-input-currency"
                            aria-label={t("restaurants.ops.hq.laborPolicies.multiplier")}
                          />
                        </td>
                        <td>
                          <input
                            type="number" step="1" min="0"
                            value={draft.breakAfterMinutes ?? policy.break_after_minutes ?? ""}
                            onChange={(e) => setPolicyEdits((d) => ({ ...d, [row.locationId]: { ...d[row.locationId], breakAfterMinutes: e.target.value } }))}
                            className="fd-input-currency"
                            aria-label={t("restaurants.ops.hq.laborPolicies.breakAfter")}
                          />
                        </td>
                        <td>
                          <button type="button" className="fd-btn fd-btn-sm" disabled={busy} onClick={() => saveLaborPolicy(row.locationId)} data-track="ui.ec032c849d.12">{shared("save")}</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {canViewPayroll && (
        <>
          <h4>{t("restaurants.ops.hq.payRuns.title")}</h4>
          <p className="fd-muted">{t("restaurants.ops.hq.payRuns.hint")}</p>
          {sectionErrors.payRuns ? null : pendingPayRuns.length === 0 ? (
            <p className="fd-muted">{t("restaurants.ops.hq.payRuns.none")}</p>
          ) : (
            <ul className="fd-card-meta">
              {pendingPayRuns.map((run) => (
                <li key={run.id}>
                  {run.period_from} → {run.period_to} · {run.status}
                  {run.locationIds?.length > 0 ? ` · ${t("restaurants.ops.hq.payRuns.stores", { count: run.locationIds.length })}` : ""}
                  {" "}
                  {canApprovePayRun && actor?.id && String(run.finalized_by)!==String(actor.id) && <button type="button" className="fd-btn fd-btn-sm" disabled={busy} onClick={() => approveRun(run.id)} data-track="ui.ec032c849d.13">
                    {t("restaurants.ops.hq.payRuns.approve")}
                  </button>}
                </li>
              ))}
            </ul>
          )}
          <h4>{t("restaurants.ops.hq.borrows.title")}</h4>
          <p className="fd-muted">{t("restaurants.ops.hq.borrows.hint")}</p>
          <form onSubmit={submitBorrow} className="fd-row fd-form-row-end" data-track="ui.ec032c849d.14">
            <label>
              {t("restaurants.ops.hq.borrows.worker")}
              <select value={borrowForm.staffUserId} onChange={(e) => setBorrowForm((f) => ({ ...f, staffUserId: e.target.value }))}>
                <option value="">{t("restaurants.ops.hq.borrows.selectWorker")}</option>
                {(roster?.staff || []).map((member) => (
                  <option key={member.userId} value={member.userId}>{member.name || member.userId}</option>
                ))}
              </select>
            </label>
            <label>
              {t("restaurants.ops.hq.borrows.homeStore")}
              <select value={borrowForm.homeLocationId} onChange={(e) => setBorrowForm((f) => ({ ...f, homeLocationId: e.target.value }))}>
                <option value="">{t("restaurants.ops.hq.borrows.selectStore")}</option>
                {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
              </select>
            </label>
            <label>
              {t("restaurants.ops.hq.borrows.borrowStore")}
              <select value={borrowForm.borrowLocationId} onChange={(e) => setBorrowForm((f) => ({ ...f, borrowLocationId: e.target.value }))}>
                <option value="">{t("restaurants.ops.hq.borrows.selectStore")}</option>
                {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
              </select>
            </label>
            <label>
              {shared("from")}
              <input type="date" value={borrowForm.shiftDate} onChange={(e) => setBorrowForm((f) => ({ ...f, shiftDate: e.target.value }))} />
            </label>
            <label>
              {t("restaurants.ops.hq.borrows.start")}
              <input type="time" value={borrowForm.startTime} onChange={(e) => setBorrowForm((f) => ({ ...f, startTime: e.target.value }))} />
            </label>
            <label>
              {t("restaurants.ops.hq.borrows.end")}
              <input type="time" value={borrowForm.endTime} onChange={(e) => setBorrowForm((f) => ({ ...f, endTime: e.target.value }))} />
            </label>
            <button type="submit" className="fd-btn" disabled={busy || sectionErrors.borrows || sectionErrors.roster} data-track="ui.ec032c849d.15">{t("restaurants.ops.hq.borrows.request")}</button>
          </form>
          {pendingBorrows.length > 0 && (
            <ul className="fd-card-meta">
              {pendingBorrows.map((borrow) => (
                <li key={borrow.id}>
                  {borrow.shiftDate} {borrow.startTime}–{borrow.endTime}
                  {borrow.endTime <= borrow.startTime ? ` · ${t("restaurants.ops.hq.borrows.overnight")}` : ""}
                  {borrow.roleLabel ? ` · ${borrow.roleLabel}` : ""}
                  {" "}
                  <button type="button" className="fd-btn fd-btn-sm" disabled={busy} onClick={() => reviewBorrow(borrow.id, true)} data-track="ui.ec032c849d.16">
                    {t("restaurants.ops.hq.borrows.approve")}
                  </button>
                  {" "}
                  <button type="button" className="fd-btn fd-btn-sm" disabled={busy} onClick={() => reviewBorrow(borrow.id, false)} data-track="ui.ec032c849d.17">
                    {t("restaurants.ops.hq.borrows.decline")}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {roster && roster.staff?.length > 0 && (
            <section aria-labelledby="hq-roster-title">
              <h4 id="hq-roster-title">{t("restaurants.ops.hq.borrows.rosterTitle")}</h4>
              <ul className="fd-card-meta">
                {roster.staff.map((member) => (
                  <li key={member.userId}>
                    <strong>{member.name || member.userId}</strong>
                    {member.homeLocationName ? ` · ${member.homeLocationName}` : ""}
                    {(member.shifts || []).length > 0 && ` · ${t("restaurants.ops.hq.borrows.shifts", { count: member.shifts.length })}`}
                    {(member.approvedBorrows || []).length > 0 && ` · ${t("restaurants.ops.hq.borrows.borrowed", { count: member.approvedBorrows.length })}`}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
      </>}
    </div>
  );
}
