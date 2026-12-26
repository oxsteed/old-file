import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { WalletCards, CheckCircle2, Package, Truck } from 'lucide-react';
import { listOrders, previewLandedCost, listLanes, listRefundCases, createRefundCase } from '../../api/logistics';
import PageShell from '../../components/PageShell';
import LogisticsLayout from '../../components/logistics/LogisticsLayout';
import LogisticsStatusPill from '../../components/logistics/LogisticsStatusPill';
import { formatMajorUsd, formatUsdMinor, knownCount, parseMajorUsd, positiveId, sumKnownMajorUsd } from './logisticsFinanceDisplay';
import { displayDate } from './logisticsOrderDisplay';
import toast from 'react-hot-toast';
import '../../styles/logistics/LogisticsHomePage.css';
import '../../styles/logistics/LogisticsWorkspaces.css';
import '../../styles/logistics/LogisticsFinanceExperience.css';

const readOrders = async () => {
  const response = await listOrders({ limit: 100 });
  if (!Array.isArray(response?.orders)) throw new Error('Orders unavailable');
  const total = knownCount(response.total);
  return { orders: response.orders, total: total != null && total >= response.orders.length ? total : null };
};
const readLanes = async () => { const result = await listLanes(); if (!Array.isArray(result?.data)) throw new Error('Lanes unavailable'); return result.data; };
const readRefunds = async () => { const result = await listRefundCases(); if (!Array.isArray(result?.data)) throw new Error('Refunds unavailable'); return result.data; };
const emptyRefund = () => ({ purchase_order_id: '', refund_reason: '', requested_amount_usd: '', notes: '' });

// These independent read surfaces have different scopes and failure modes.
function useFinanceRead(reader) {
  const [state, setState] = useState({ phase: 'loading', data: null });
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const request = ++sequence.current;
    setState({ phase: 'loading', data: null });
    try { const result = await reader(); if (request === sequence.current) setState({ phase: 'ready', data: result }); }
    catch { if (request === sequence.current) setState({ phase: 'error', data: null }); }
  }, [reader]);
  useEffect(() => { load(); return () => { sequence.current += 1; }; }, [load]);
  return { ...state, load };
}
function ReadState({ state, t, track }) {
  if (state.phase === 'loading') return <div className="lx-loading" role="status"><span className="lx-spinner" aria-hidden="true"/>{t('common.loading')}</div>;
  if (state.phase === 'error') return <div className="lx-data-error-banner" role="alert"><p>{t('logistics.workspace.dataError.body')}</p><button type="button" className="lx-btn-secondary" onClick={state.load} data-track={track}>{t('logistics.workspace.dataError.retry')}</button></div>;
  return null;
}
function allowedRefundAmount(value) {
  const cents = parseMajorUsd(value);
  return cents !== null && cents > 0n && cents <= 999999999999n; // NUMERIC(12,2)
}
function validSimulator(data, lanes) {
  const cost = parseMajorUsd(data.unit_product_cost_usd), freight = parseMajorUsd(data.freight_est_usd);
  const qty = knownCount(data.qty);
  // Pricing service computes cents * quantity; keep its integer input within safe bounds.
  return cost !== null && cost > 0n && cost <= BigInt(Number.MAX_SAFE_INTEGER)
    && positiveId(data.qty) && qty !== null && cost * BigInt(qty) <= BigInt(Number.MAX_SAFE_INTEGER)
    && (data.freight_est_usd === '' || (freight !== null && freight >= 0n && freight * BigInt(qty) <= BigInt(Number.MAX_SAFE_INTEGER)))
    && positiveId(data.lane_id) && lanes.some(lane => String(lane.id) === String(data.lane_id));
}

export default function LogisticsFinancePage() {
  const { t, i18n } = useTranslation();
  const tx = (key, fallback, opts = {}) => t(key, { defaultValue: fallback, ...opts });
  const refundMoney = (usd) => formatMajorUsd(usd, i18n.language);
  const money = (usd) => formatMajorUsd(usd, i18n.language);
  const minorMoney = (minor) => formatUsdMinor(minor, i18n.language);
  const orderState = useFinanceRead(readOrders);
  const laneState = useFinanceRead(readLanes);
  const refundState = useFinanceRead(readRefunds);
  const orders = orderState.data?.orders ?? [];
  const lanes = laneState.data ?? [];
  const refunds = refundState.data ?? [];
  const orderReady = orderState.phase === 'ready';
  const laneReady = laneState.phase === 'ready';
  const [refundForm, setRefundForm] = useState(emptyRefund);
  const [refundSubmitting, setRefundSubmitting] = useState(false);
  const [refundError, setRefundError] = useState(false);
  const refundLock = useRef(false);
  const [simData, setSimData] = useState({ unit_product_cost_usd: '', qty: '', lane_id: '', freight_est_usd: '' });
  const [simResult, setSimResult] = useState(null);
  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState(false);
  const simSequence = useRef(0);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; simSequence.current += 1; }; }, []);

  const landedValue = orderReady ? sumKnownMajorUsd(orders, 'total_landed_usd') : null;
  const depositPaid = orderReady ? sumKnownMajorUsd(orders, 'deposit_paid_usd') : null;
  const groups = Object.entries(orders.reduce((acc, order) => {
    const status = order.status || 'unknown';
    if (!Object.hasOwn(acc, status)) acc[status] = [];
    acc[status].push(order);
    return acc;
  }, Object.create(null)));
  const inTransit = orderReady && orders.every(order => order.status) ? orders.filter(order => order.status === 'in_transit').length : null;
  const orderAvailable = orderReady && positiveId(refundForm.purchase_order_id) && orders.some(order => String(order.id) === String(refundForm.purchase_order_id));
  const refundValid = orderAvailable && Boolean(refundForm.refund_reason.trim()) && allowedRefundAmount(refundForm.requested_amount_usd);
  const simulatorValid = laneReady && validSimulator(simData, lanes);

  const changeSimulator = (key, value) => {
    simSequence.current += 1; setSimData(data => ({ ...data, [key]: value }));
    setSimResult(null); setSimError(false); setSimLoading(false);
  };
  const runSimulator = async () => {
    if (!simulatorValid || simLoading) return;
    const request = ++simSequence.current;
    const input = { ...simData };
    setSimResult(null); setSimError(false); setSimLoading(true);
    try {
      const response = await previewLandedCost(input);
      if (request !== simSequence.current) return;
      const result = response?.data;
      // The service explicitly returns a product-only fallback on rules failure.
      if (result?.fallback || !result || parseMajorUsd(result.unitCost?.landed) === null || parseMajorUsd(result.totals?.landed) === null || knownCount(result.qty) !== knownCount(input.qty)) {
        setSimError(true);
      } else setSimResult(result);
    } catch { if (request === simSequence.current) setSimError(true); }
    finally { if (request === simSequence.current) setSimLoading(false); }
  };
  const chooseRefundOrder = (id) => {
    setRefundError(false);
    setRefundForm(form => form.purchase_order_id && form.purchase_order_id !== id ? { ...emptyRefund(), purchase_order_id: id } : { ...form, purchase_order_id: id });
  };
  const submitRefund = async (event) => {
    event.preventDefault();
    if (refundLock.current) return;
    if (!refundValid) { setRefundError(true); return; }
    refundLock.current = true;
    setRefundSubmitting(true); setRefundError(false);
    try {
      await createRefundCase({ ...refundForm });
      if (!mounted.current) return;
      setRefundForm(emptyRefund());
      // Creation of a review case is not approval or execution. A later
      // read failure must not tell the buyer to submit another case.
      toast.success(tx('logistics.finance.refund.submitted', 'Refund case submitted for review.'));
      await refundState.load();
    } catch { if (mounted.current) { setRefundError(true); toast.error(t('logistics.workspace.dataError.body')); } }
    finally { refundLock.current = false; if (mounted.current) setRefundSubmitting(false); }
  };
  const refundField = (key, value) => { setRefundError(false); setRefundForm(form => ({ ...form, [key]: value })); };

  return <PageShell><LogisticsLayout className="logistics-experience logistics-finance-experience"
    title={tx('logistics.finance.title', 'Logistics Finance')}
    subtitle={tx('logistics.finance.subtitle', 'Landed cost breakdown, deposit tracking, and profitability overview.')}
  ><div className="lx-workspaces logistics-finance-stack">
    <section aria-label={t('logistics.finance.recentOrders')}>
      {!orderReady ? <div className="lx-card"><h2 className="lx-card-title">{t('logistics.finance.recentOrders')}</h2><ReadState state={orderState} t={t} track="ui.9356869936.1"/></div> : <>
        <p className="logistics-finance-scope" role="status">{orderState.data.total === null
          ? t('logistics.finance.loadedScopeUnknown', { loaded: orders.length })
          : t('logistics.finance.loadedScope', { loaded: orders.length, total: orderState.data.total })}</p>
        <div className="lx-kpi-grid">
          {[
            [t('logistics.finance.kpis.landedValue'), minorMoney(landedValue), WalletCards],
            [t('logistics.finance.kpis.depositsPaid'), minorMoney(depositPaid), CheckCircle2],
            [t('logistics.finance.kpis.orders'), orders.length, Package],
            [t('logistics.finance.kpis.inTransit'), inTransit ?? '—', Truck],
          ].map(([label, value, Icon]) => <div key={label} className="lx-kpi-card"><div className="lx-kpi-icon" aria-hidden="true"><Icon size={20}/></div><div className="lx-kpi-value">{value}</div><div className="lx-kpi-label">{label}</div></div>)}
        </div>
      </>}
    </section>
    <div className="lx-two-col">
      <section className="lx-card"><h2 className="lx-card-title">{t('logistics.finance.byStatus')}</h2>
        {!orderReady ? <ReadState state={orderState} t={t}/> : groups.length ? <div className="lx-kv-list">{groups.map(([status, group]) => <div key={status} className="lx-kv-row"><LogisticsStatusPill status={status}/><span className="lx-kv-value">{minorMoney(sumKnownMajorUsd(group, 'total_landed_usd'))}</span></div>)}</div> : <p className="lx-overview-empty">{t('logistics.finance.noOrders')}</p>}
      </section>
      <section className="lx-card"><h2 className="lx-card-title">{t('logistics.finance.simulator.title')}</h2>
        <p className="logistics-muted">{t('logistics.finance.simulator.estimateNote')}</p>
        <ReadState state={laneState} t={t}/>
        <form className="logistics-finance-form" onSubmit={event => { event.preventDefault(); runSimulator(); }} data-track="ui.9356869936.4">
          <label className="lx-label" htmlFor="lx-sim-cost">{t('logistics.finance.simulator.productCost')}</label>
          <input id="lx-sim-cost" type="number" inputMode="decimal" min="0.01" step="0.01" required className="lx-input" value={simData.unit_product_cost_usd} onChange={e => changeSimulator('unit_product_cost_usd', e.target.value)}/>
          <div className="lx-form-grid-2"><div className="lx-form-group"><label className="lx-label" htmlFor="lx-sim-qty">{t('logistics.finance.simulator.quantity')}</label><input id="lx-sim-qty" type="number" min="1" step="1" required className="lx-input" value={simData.qty} onChange={e => changeSimulator('qty', e.target.value)}/></div>
          <div className="lx-form-group"><label className="lx-label" htmlFor="lx-sim-freight">{t('logistics.finance.simulator.freight')}</label><input id="lx-sim-freight" type="number" inputMode="decimal" min="0" step="0.01" className="lx-input" value={simData.freight_est_usd} onChange={e => changeSimulator('freight_est_usd', e.target.value)}/></div></div>
          <label className="lx-label" htmlFor="lx-sim-lane">{t('logistics.finance.simulator.lane')}</label>
          <select id="lx-sim-lane" className="lx-select" required disabled={!laneReady} value={lanes.some(lane => String(lane.id) === simData.lane_id) ? simData.lane_id : ''} onChange={e => changeSimulator('lane_id', e.target.value)}><option value="">{t('logistics.finance.simulator.selectLane')}</option>{lanes.map(lane => <option key={lane.id} value={lane.id}>{lane.name}</option>)}</select>
          <button className="lx-btn-primary lx-btn-block" type="submit" disabled={!simulatorValid || simLoading} data-track="ui.9356869936.2">{simLoading ? t('logistics.finance.simulator.calculating') : t('logistics.finance.simulator.calculate')}</button>
        </form>
        {simError && <p className="lx-callout lx-callout--danger" role="alert">{t('logistics.finance.simulator.unavailable')}</p>}
        {simResult && simulatorValid && <div className="lx-review-box" role="status"><div className="logistics-finance-total">{money(simResult.unitCost.landed)} <small>{t('logistics.finance.simulator.perUnit')}</small></div>
          {Object.entries(simResult.unitCost || {}).filter(([key]) => key !== 'landed').map(([key, value]) => <div className="lx-review-row" key={key}><span className="lx-kv-label">{key === 'splitFulfillment' ? t('logistics.finance.simulator.splitFulfillment') : t(`logistics.orderDetail.finance.${({ product: 'productTotal', originHandling: 'originHandling', sourcingFee: 'sourcingFee', markup: 'oxsteedMarkup', freight: 'freightEstimate', customsAdmin: 'customsAdmin', warehouse: 'warehouseFee', lastMile: 'lastMile', riskSurcharge: 'riskSurcharge' })[key] || key}`, { defaultValue: key.replace(/([A-Z])/g, ' $1').trim() })}</span><strong>{money(value)}</strong></div>)}
          <div className="lx-kv-divider lx-kv-row"><span>{t('logistics.finance.simulator.totalFor', { qty: simResult.qty })}</span><strong className="lx-kv-total">{money(simResult.totals.landed)}</strong></div>
          <p className="logistics-muted">{t('logistics.finance.simulator.markupApplied')}: {simResult.markupPct == null || !Number.isFinite(Number(simResult.markupPct)) ? '—' : new Intl.NumberFormat(i18n.language,{ style:'percent', maximumFractionDigits:2 }).format(Number(simResult.markupPct))}</p>
        </div>}
      </section>
    </div>
    <section className="lx-card"><h2 className="lx-card-title">{t('logistics.finance.recentOrders')}</h2>
      {!orderReady ? <ReadState state={orderState} t={t}/> : orders.length ? <div className="lx-table-wrap logistics-table-wrap" tabIndex={0} role="region" aria-label={t('logistics.finance.recentOrders')}><table className="lx-table"><thead><tr>{['reference','product','qty','totalLanded','depositPaid','status'].map(key => <th key={key} scope="col">{t(`logistics.finance.headers.${key}`)}</th>)}</tr></thead><tbody>{orders.map(order => <tr key={order.id}><td>{positiveId(order.id) ? <Link className="lx-link" to={`/logistics/orders/${order.id}`}>{order.reference || `#${order.id}`}</Link> : <span>{order.reference || '—'}</span>}</td><td>{order.product_title || '—'}</td><td>{order.qty_ordered ?? '—'}</td><td className="lx-t-bold">{money(order.total_landed_usd)}</td><td>{money(order.deposit_paid_usd)}</td><td><LogisticsStatusPill status={order.status}/></td></tr>)}</tbody></table></div> : <p className="lx-empty">{t('logistics.finance.noOrders')}</p>}
      {orders.length > 0 && <Link className="lx-action-secondary" to="/logistics/orders">{t('logistics.orders.title')}</Link>}
    </section>
    <div className="lx-two-col">
      <section className="lx-card"><h2 className="lx-card-title">{t('logistics.finance.refund.title')}</h2>
        {refundState.phase !== 'ready' ? <ReadState state={refundState} t={t}/> : refunds.length ? <div className="lx-compact-stack">{refunds.map(refund => <article key={refund.id} className="lx-item-card"><div className="lx-item-card-head"><div><strong>{refund.reference || `#${refund.id}`}</strong><p className="logistics-muted">{refund.refund_reason}</p></div><LogisticsStatusPill status={refund.status}/></div><p>{t('logistics.finance.refund.requested')}: <strong>{refundMoney(refund.requested_amount_usd)}</strong></p>{refund.created_at && <small>{displayDate(refund.created_at, i18n.language)}</small>}</article>)}</div> : <p className="lx-empty">{t('logistics.finance.refund.empty')}</p>}
      </section>
      <section className="lx-card"><h2 className="lx-card-title">{t('logistics.finance.refundForm.title')}</h2>
        {!orderReady && <ReadState state={orderState} t={t}/>}
        <form onSubmit={submitRefund} className="logistics-finance-form" data-track="ui.9356869936.5">
          <fieldset disabled={refundSubmitting || !orderReady} className="logistics-finance-fieldset">
            <label className="lx-label" htmlFor="lx-refund-order">{t('logistics.finance.refundForm.purchaseOrder')}</label><select id="lx-refund-order" className="lx-select" required value={orderAvailable ? refundForm.purchase_order_id : ''} onChange={e => chooseRefundOrder(e.target.value)}><option value="">{t('logistics.finance.refundForm.selectOrder')}</option>{orders.filter(order => positiveId(order.id)).map(order => <option key={order.id} value={order.id}>{order.reference} · {order.product_title || t('logistics.finance.refundForm.poFallback')}</option>)}</select>
            <label className="lx-label" htmlFor="lx-refund-reason">{t('logistics.finance.refundForm.reason')}</label><input id="lx-refund-reason" className="lx-input" required value={refundForm.refund_reason} onChange={e => refundField('refund_reason', e.target.value)}/>
            <label className="lx-label" htmlFor="lx-refund-amount">{t('logistics.finance.refundForm.amount')}</label><input id="lx-refund-amount" type="number" inputMode="decimal" min="0.01" max="9999999999.99" step="0.01" required className="lx-input" value={refundForm.requested_amount_usd} onChange={e => refundField('requested_amount_usd', e.target.value)}/>
            <label className="lx-label" htmlFor="lx-refund-notes">{t('logistics.finance.refundForm.notes')}</label><textarea id="lx-refund-notes" className="lx-textarea" value={refundForm.notes} onChange={e => refundField('notes', e.target.value)}/>
            {!refundError && refundForm.requested_amount_usd !== '' && !allowedRefundAmount(refundForm.requested_amount_usd) && <p role="status" className="logistics-muted">{t('logistics.finance.refundForm.invalid')}</p>}
            {refundError && <p role="alert" className="lx-callout lx-callout--danger">{refundValid ? t('logistics.workspace.dataError.body') : t('logistics.finance.refundForm.invalid')}</p>}
            <button type="submit" className="lx-btn-primary" disabled={!refundValid || refundSubmitting} data-track="ui.9356869936.3">{refundSubmitting ? t('logistics.finance.refundForm.submitting') : t('logistics.finance.refundForm.submit')}</button>
          </fieldset>
        </form>
      </section>
    </div>
  </div></LogisticsLayout></PageShell>;
}
