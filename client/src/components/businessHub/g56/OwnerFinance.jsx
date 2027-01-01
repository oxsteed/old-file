// Groups 5-6 items 231-234: invoice aging, refund request tracker, payout
// reconciliation against recorded bank deposits, and business expense categories.
import { useState } from 'react';
import { G56ReadState } from './G56Workspace';
import { useBizG56, moneyFmt } from './useBizG56';
import './g56.css';

const BASE = ['materials', 'labor', 'vehicle', 'software', 'marketing', 'equipment', 'utilities', 'other'];
const BUCKETS = ['current_cents', 'd1_30_cents', 'd31_60_cents', 'd61_90_cents', 'd90_plus_cents'];

const useMoney = currency => c => moneyFmt(c, currency);

function InvoiceOverview({ businessId }) {
  const p = useBizG56(`/businesses/${businessId}/owner/invoice-overview`, 'finance');
  if (!p.data) return <G56ReadState resource={p} label={p.tr('invoices')} />;
  const tt = p.data.totals;
  // D-2172 (BO-B10): mixed-currency invoices render per currency, never summed.
  const groups = p.data.mixed_currency
    ? p.data.by_currency.map(c => ({ code: c.currency_code, totals: c.totals }))
    : [{ code: p.data.totals_currency_code, totals: tt }];
  return (
    <div>
      <h4>{p.tr('invoices')}</h4>
      {p.data.mixed_currency && <p>{p.tr('mixedCurrency')}</p>}
      {groups.map(g => {
        const gm = c => moneyFmt(c, g.code);
        return (
          <div key={g.code || 'unset'}>
            <div className="g56-row">
              {p.data.mixed_currency && <span className="g56-badge">{g.code || p.tr('currencyUnset')}</span>}
              <span className="g56-badge">{p.tr('outstanding')}: {gm(g.totals.outstanding_cents)}</span>
              <span className="g56-badge">{p.tr('invoicedMonth')}: {gm(g.totals.invoiced_this_month_cents)}</span>
              <span className="g56-badge">{p.tr('collectedMonth')}: {gm(g.totals.collected_this_month_cents)}</span>
              <span className="g56-badge">{p.tr('drafts', { count: g.totals.drafts })}</span>
            </div>
            <table className="g56-table">
              <thead><tr>{BUCKETS.map(b => <th key={b} scope="col">{p.tr(`bucket.${b}`)}</th>)}</tr></thead>
              <tbody><tr>{BUCKETS.map(b => <td key={b}>{gm(g.totals[b])}</td>)}</tr></tbody>
            </table>
          </div>
        );
      })}
      {p.data.overdue_total > p.data.overdue.length && <p>{p.tr('showingOf', { shown: p.data.overdue.length, total: p.data.overdue_total })}</p>}
      {p.data.overdue.length > 0 && (
        <ul className="g56-list">
          {p.data.overdue.map(o => <li key={o.id}>{o.invoice_number} · {o.client_name} · {moneyFmt(o.balance_cents, o.currency_code)} · {p.tr('daysOverdue', { count: o.days_overdue })}</li>)}
        </ul>
      )}
    </div>
  );
}

function RefundTracker({ businessId }) {
  const p = useBizG56(`/businesses/${businessId}/owner/refund-tracker`, 'finance');
  if (!p.data) return <G56ReadState resource={p} label={p.tr('refunds')} />;
  return (
    <div>
      <h4>{p.tr('refunds')}</h4>
      {p.data.total > 0 && (
        <p className="g56-row">
          {Object.entries(p.data.counts || {}).map(([status, n]) => <span key={status} className="g56-badge">{p.tr(`refundStatus.${status}`)}: {n}</span>)}
          {p.data.total > p.data.requests.length && <span>{p.tr('showingOf', { shown: p.data.requests.length, total: p.data.total })}</span>}
        </p>
      )}
      {!p.data.requests.length ? <p>{p.tr('refundsNone')}</p> : (
        <ul className="g56-list">
          {p.data.requests.map(r => (
            <li key={r.id}>
              <span className="g56-badge">{p.tr(`refundStatus.${r.status}`)}</span> {moneyFmt(r.amount_cents, r.currency_code)} · {r.job_title || `#${r.job_id}`} · {r.reason} · {r.requested_by_name} · {p.time(r.created_at)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Reconciliation({ businessId,canWrite }) {
  const p = useBizG56(`/businesses/${businessId}/owner/payout-reconciliation`, 'finance');
  const money = useMoney(p.data?.currency_code);
  const [picked, setPicked] = useState({});
  const [f, setF] = useState({ amount: '', date: '', reference: '',currency:'' });
  if (!p.data) return <G56ReadState resource={p} label={p.tr('reconcile')} />;
  const key = u => `${u.source}:${u.source_id}`;
  const items = p.data.unmatched.filter(u => picked[key(u)]).map(u => ({ source: u.source, source_id: u.source_id }));
  // D-2172: selected total is per currency, matching the server deposit rule.
  const selectedByCurrency = {};
  for (const u of p.data.unmatched.filter(u => picked[key(u)])) {
    const code = u.currency_code || '';
    selectedByCurrency[code] = (selectedByCurrency[code] || 0) + Number(u.amount_cents);
  }
  const selectedCurrencies=Object.keys(selectedByCurrency);
  const depositCurrency=selectedCurrencies.length===1?selectedCurrencies[0]:f.currency;
  const canRecord=Boolean(depositCurrency&&selectedCurrencies.length<=1&&!selectedCurrencies.includes(''));
  const selectedLabel = Object.entries(selectedByCurrency)
    .map(([code, cents]) => moneyFmt(cents, code || null)).join(' · ') || money(0);
  const record = async () => {
    const ok = await p.send('post', `/businesses/${businessId}/owner/payout-deposits`, { amount_cents: Math.round(Number(f.amount) * 100), currency_code:depositCurrency,deposited_on: f.date, reference: f.reference || null, items });
    if (ok) { setPicked({}); setF({ amount: '', date: '', reference: '',currency:'' }); }
  };
  return (
    <div>
      <h4>{p.tr('reconcile')}</h4>
      <p>{p.tr('reconcileHelp')}</p>
      <p>{p.tr('unmatched')}: {p.data.mixed_currency
        ? p.data.unmatched_by_currency.map(c => `${c.currency_code || p.tr('currencyUnset')}: ${moneyFmt(c.cents, c.currency_code)}`).join(' · ')
        : moneyFmt(p.data.unmatched_cents,p.data.unmatched_currency_code)}{p.data.unmatched_total > p.data.unmatched.length ? ` · ${p.tr('showingOf', { shown: p.data.unmatched.length, total: p.data.unmatched_total })}` : ''}</p>
      {p.data.mixed_currency && <p>{p.tr('mixedCurrency')}</p>}
      <ul className="g56-list">
        {p.data.unmatched.map(u => (
          <li key={key(u)}>
            <label><input type="checkbox" disabled={!canWrite||!u.currency_code||p.busy} checked={!!picked[key(u)]} onChange={e => setPicked({ ...picked, [key(u)]: e.target.checked })} data-track="ui.a1f0c2d901.1" /> {p.tr(`source.${u.source}`)} {u.label} · {p.tr(`method.${u.payment_method || 'unknown'}`)} · {moneyFmt(u.amount_cents, u.currency_code)} · {u.paid_at ? p.time(u.paid_at) : p.tr('paidDateUnknown')}</label>
          </li>
        ))}
      </ul>
      {canWrite&&<fieldset disabled={p.busy} className="g56-row">
        <label>{p.tr('depositAmount')}<input type="number" min="0" step="0.01" inputMode="decimal" value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></label>
        <label>{p.tr('depositDate')}<input type="date" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></label>
        <label>{p.tr('reference')}<input maxLength={100} value={f.reference} onChange={e => setF({ ...f, reference: e.target.value })} /></label>
        <span>{p.tr('selected')}: {selectedLabel}</span><label>{p.tr('currency')}<input value={depositCurrency||''} maxLength={3} disabled={p.busy||selectedCurrencies.length>0} onChange={e=>setF({...f,currency:e.target.value.toUpperCase()})}/></label>
        <button type="button" disabled={!f.amount || !f.date || !canRecord} onClick={record} data-track="ui.a1f0c2d901.2">{p.tr('recordDeposit')}</button>
      </fieldset>}
      {p.errorText && <p className="g56-error" role="alert">{p.errorText}</p>}
      {p.data.deposits_total > p.data.deposits.length && <p>{p.tr('showingOf', { shown: p.data.deposits.length, total: p.data.deposits_total })}</p>}
      <ul className="g56-list">
        {p.data.deposits.map(d => (
          <li key={d.id}>
            {d.deposited_on?.slice(0, 10)} · {d.currency_code?moneyFmt(d.amount_cents,d.currency_code):'—'} · {p.tr('matched', { count: d.items })} {d.currency_code?moneyFmt(d.matched_cents,d.currency_code):'—'}
            {' '}<span className={d.variance_cents === 0 ? 'g56-ok' : 'g56-miss'}>{d.variance_cents === 0 ? p.tr('balanced') : `${p.tr('variance')}: ${d.currency_code?moneyFmt(d.variance_cents,d.currency_code):'—'}`}</span>
            {d.reference && ` · ${d.reference}`}
            {' '}{canWrite&&<button type="button" disabled={p.busy} onClick={() => p.send('delete', `/businesses/${businessId}/owner/payout-deposits/${d.id}`)} data-track="ui.a1f0c2d901.3">{p.tr('remove')}</button>}
          </li>
        ))}
      </ul>
      {p.data.creditInvoices?.length > 0 && (
        <>
          <h5>{p.tr('creditInvoices')}</h5>
          <p>{p.tr('creditInvoicesHelp')}</p>
          {p.data.credit_invoices_truncated && <p>{p.tr('showingOf', { shown: p.data.creditInvoices.length, total: p.data.credit_invoices_total })}</p>}
          <ul className="g56-list">
            {p.data.creditInvoices.map(ci => (
              <li key={ci.source_id}>{ci.invoice_number} · {ci.client_name} · {moneyFmt(ci.credit_paid_cents, ci.currency_code)} · {ci.paid_at ? p.time(ci.paid_at) : p.tr('paidDateUnknown')}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function ExpenseCategories({ businessId,canWrite }) {
  const p = useBizG56(`/businesses/${businessId}/owner/expense-categories`, 'finance');
  const money = useMoney(p.data?.currency_code);
  const [f, setF] = useState({ name: '', base: 'materials' });
  if (!p.data) return <G56ReadState resource={p} label={p.tr('categories')} />;
  const add = async () => { if (await p.send('post', `/businesses/${businessId}/owner/expense-categories`, { name: f.name, base_category: f.base })) setF({ name: '', base: 'materials' }); };
  return (
    <div>
      <h4>{p.tr('categories')}</h4>
      <p>{p.tr('categoriesHelp')}</p>
      <ul className="g56-list">
        {p.data.categories.map(c => (
          <li key={c.id}>
            {c.name} · {p.t(`businessHub.expenseTracker.categories.${c.base_category}`, { defaultValue: c.base_category })} · {moneyFmt(c.total_cents,c.currency_code)} ({c.expenses})
            {c.is_archived && <span className="g56-badge"> {p.tr('archived')}</span>}
            {' '}{canWrite&&<button type="button" disabled={p.busy} onClick={() => p.send('put', `/businesses/${businessId}/owner/expense-categories/${c.id}`, { name: c.name, base_category: c.base_category, is_archived: !c.is_archived })} data-track="ui.a1f0c2d901.4">{c.is_archived ? p.tr('restore') : p.tr('archive')}</button>}
          </li>
        ))}
      </ul>
      {canWrite&&<fieldset disabled={p.busy} className="g56-row">
        <label>{p.tr('categoryName')}<input maxLength={60} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} /></label>
        <label>{p.tr('baseCategory')}<select value={f.base} onChange={e => setF({ ...f, base: e.target.value })}>{BASE.map(b => <option key={b} value={b}>{p.t(`businessHub.expenseTracker.categories.${b}`, { defaultValue: b })}</option>)}</select></label>
        <button type="button" disabled={!f.name.trim()} onClick={add} data-track="ui.a1f0c2d901.5">{p.tr('addCategory')}</button>
      </fieldset>}
      {p.errorText && <p className="g56-error" role="alert">{p.errorText}</p>}
    </div>
  );
}

export default function OwnerFinance({ businessId,role,permissions=[] }) {
  const p = useBizG56(null, 'finance');
  return (
    <section className="g56-panel">
      <h3>{p.tr('title')}</h3>
      <InvoiceOverview businessId={businessId} />
      <RefundTracker businessId={businessId} />
      <Reconciliation businessId={businessId} canWrite={role==='owner'||permissions.includes('payouts.manage')}/>
      <ExpenseCategories businessId={businessId} canWrite={role==='owner'||permissions.includes('invoices.create')}/>
    </section>
  );
}
