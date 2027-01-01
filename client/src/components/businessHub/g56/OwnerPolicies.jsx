// Groups 5-6 items 226-228: approval thresholds, work authorization policy,
// cancellation settings, and the pending-approval list.
import { useEffect, useState } from 'react';
import { G56ReadState } from './G56Workspace';
import { useAuth } from '../../../hooks/useAuth';
import { useBizG56 } from './useBizG56';
import './g56.css';

const dollars = c => (c == null ? '' : String(Number(c) / 100));
const cents = v => (v === '' || v == null ? null : Math.round(Number(v) * 100));

export default function OwnerPolicies({ businessId, role }) {
  const p = useBizG56(`/businesses/${businessId}/owner/policies`, 'policies');
  const {user}=useAuth();
  const [f, setF] = useState(null);
  const [reasons, setReasons] = useState({});
  useEffect(() => {
    if (!p.data) return;
    const { policy, cancellation } = p.data;
    setF({ quote: dollars(policy.quote_approval_cents), expense: dollars(policy.expense_approval_cents), refund: dollars(policy.refund_approval_cents),
      work_start_requires: policy.work_start_requires, work_start_min_role: policy.work_start_min_role,
      fee: policy.default_cancellation_fee_percent, noShow: policy.no_show_fee_percent, notice: cancellation.notice_hours,
      reschedule: cancellation.allow_customer_reschedule !== false, autoNoShow: cancellation.auto_cancel_no_show_hours ?? '' });
  }, [p.data]);
  if (!p.data || !f) return <G56ReadState resource={p} label={p.tr('title')} block />;
  const owner = role === 'owner';
  const set = k => e => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = () => p.send('put', `/businesses/${businessId}/owner/policies`, {
    quote_approval_cents: cents(f.quote), expense_approval_cents: cents(f.expense), refund_approval_cents: cents(f.refund),
    work_start_requires: f.work_start_requires, work_start_min_role: f.work_start_min_role,
    default_cancellation_fee_percent: Number(f.fee) || 0, no_show_fee_percent: Number(f.noShow) || 0,
    cancellation_notice_hours: Number(f.notice) || 0, allow_customer_reschedule: f.reschedule,
    auto_cancel_no_show_hours: f.autoNoShow === '' ? null : Number(f.autoNoShow), expectedVersion: p.data.policy.version });
  return (
    <section className="g56-panel">
      <h3>{p.tr('title')}</h3>
      {!owner && <p>{p.tr('ownerOnly')}</p>}
      <fieldset disabled={!owner || p.busy}>
        <h4>{p.tr('thresholds')}</h4>
        <p>{p.tr('thresholdsHelp')}</p>
        {p.data.policy.quote_approval_cents!=null && <p role="status">{p.tr('quoteCurrencyReviewRequired',{defaultValue:'Quote thresholds have no verified currency. Every non-owner quote requires independent approval while a threshold is enabled.'})}</p>}
        <div className="g56-row">
          <label>{p.tr('quote')}<input type="number" min="0" step="0.01" inputMode="decimal" value={f.quote} onChange={set('quote')} /></label>
          <label>{p.tr('expense')}<input type="number" min="0" step="0.01" inputMode="decimal" value={f.expense} onChange={set('expense')} /></label>
          <label>{p.tr('refund')}<input type="number" min="0" step="0.01" inputMode="decimal" value={f.refund} onChange={set('refund')} /></label>
        </div>
        <h4>{p.tr('workAuth')}</h4>
        <div className="g56-row">
          <label>{p.tr('startRequires')}<select value={f.work_start_requires} onChange={set('work_start_requires')}>{['none', 'confirmed_booking', 'accepted_quote'].map(v => <option key={v} value={v}>{p.tr(`requires.${v}`)}</option>)}</select></label>
          <label>{p.tr('startRole')}<select value={f.work_start_min_role} onChange={set('work_start_min_role')}>{['employee', 'representative', 'manager', 'owner'].map(v => <option key={v} value={v}>{p.tr(`role.${v}`)}</option>)}</select></label>
        </div>
        <h4>{p.tr('cancellation')}</h4>
        <div className="g56-row">
          <label>{p.tr('notice')}<input type="number" min="0" max="720" value={f.notice} onChange={set('notice')} /></label>
          <label>{p.tr('fee')}<input type="number" min="0" max="100" value={f.fee} onChange={set('fee')} /></label>
          <label>{p.tr('noShow')}<input type="number" min="0" max="100" value={f.noShow} onChange={set('noShow')} /></label>
          <label>{p.tr('autoNoShow')}<input type="number" min="1" max="72" value={f.autoNoShow} onChange={set('autoNoShow')} /></label>
          <label><span><input type="checkbox" checked={f.reschedule} onChange={set('reschedule')} data-track="ui.71b99d1d52.1" /> {p.tr('reschedule')}</span></label>
        </div>
        <button type="button" onClick={save} data-track="ui.71b99d1d52.2">{p.common('save')}</button>
      </fieldset>
      {p.errorText && <p className="g56-error" role="alert">{p.errorText} <button type="button" onClick={p.refresh} data-track-private>{p.common('retry')}</button></p>}
      {p.notice && <p role="status">{p.common('saved')}</p>}
      <h4>{p.tr('pending')}</h4>
      {p.data.pending_total > p.data.pending.length && <p>{p.tr('showingOf', { shown: p.data.pending.length, total: p.data.pending_total })}</p>}
      {!p.data.pending.length ? <p>{p.tr('pendingNone')}</p> : (
        <ul className="g56-list">{p.data.pending.map(item => {
          const key = `${item.kind}-${item.id}`;
          const reason = (reasons[key] || '').trim();
          const detail = item.detail || {};
          return (
          <li key={key}><span className="g56-badge">{p.tr(`kind.${item.kind}`)}</span> {item.label} · {detail.currency_code ? `${detail.currency_code} ${(Number(item.amount_cents)/100).toFixed(2)}` : '—'} · {item.requester}
            {item.kind === 'quote' && (
              <div>
                {detail.client_name && <p>{p.tr('client')}: {detail.client_name}</p>}
                {Array.isArray(detail.line_items) && detail.line_items.length > 0 && (
                  <ul className="g56-list">{detail.line_items.map((line, i) => (
                    <li key={i}>{line.description} × {line.quantity} · {detail.currency_code ? `${detail.currency_code} ${((Number(line.unit_price_cents ?? Math.round(Number(line.unit_price||0)*100))*Number(line.quantity||0))/100).toFixed(2)}` : '—'}</li>))}</ul>)}
                {detail.standard_terms&&<p style={{whiteSpace:'pre-wrap'}}>{detail.standard_terms}</p>}
                <p>{p.tr('subtotal')} {detail.currency_code ? `${detail.currency_code} ${(Number(detail.subtotal_cents||0)/100).toFixed(2)}` : '—'} · {p.tr('tax')} {Number(detail.tax_rate || 0)}% · {p.tr('total')} {detail.currency_code ? `${detail.currency_code} ${(Number(item.amount_cents)/100).toFixed(2)}` : '—'}</p>
              </div>)}
            {item.kind === 'expense' && detail.description && <p>{detail.description}{detail.expense_date ? ` · ${String(detail.expense_date).slice(0, 10)}` : ''}</p>}
            <div className="g56-row">
              <label>{p.tr('reason')}<input maxLength={500} value={reasons[key] || ''} onChange={e => setReasons({ ...reasons, [key]: e.target.value })} /></label>
              {item.kind === 'quote'
                ? <>
                  <button type="button" disabled={p.busy||!detail.currency_code||String(item.requester_id)===String(user?.id)} onClick={() => p.send('post', `/businesses/${businessId}/owner/quotes/${item.id}/approve`, { note: reason || null,reviewToken:item.reviewToken })} data-track="ui.71b99d1d52.3">{p.tr('approve')}</button>
                  <button type="button" disabled={p.busy || !reason} onClick={() => p.send('post', `/businesses/${businessId}/owner/quotes/${item.id}/decline`, { reason,reviewToken:item.reviewToken })} data-track="ui.71b99d1d52.6">{p.tr('decline')}</button></>
                : <>
                  <button type="button" disabled={p.busy||!detail.currency_code||String(item.requester_id)===String(user?.id)} onClick={() => p.send('post', `/businesses/${businessId}/owner/expenses/${item.id}/decision`, { decision: 'approved', note: reason || null,reviewToken:item.reviewToken })} data-track="ui.71b99d1d52.4">{p.tr('approve')}</button>
                  <button type="button" disabled={p.busy} onClick={() => p.send('post', `/businesses/${businessId}/owner/expenses/${item.id}/decision`, { decision: 'rejected', note: reason || null,reviewToken:item.reviewToken })} data-track="ui.71b99d1d52.5">{p.tr('reject')}</button></>}
            </div></li>); })}</ul>)}
      <h4>{p.tr('decisions')}</h4>
      {p.data.decisions_truncated && <p>{p.tr('showingOf', { shown: p.data.decisions.length, total: p.data.decisions_total })}</p>}
      {!p.data.decisions?.length ? <p>{p.tr('decisionsNone')}</p> : (
        <ul className="g56-list">{p.data.decisions.map(d => (
          <li key={d.id}><span className="g56-badge">{p.tr(`kind.${d.kind}`)}</span> {d.label} · {p.tr(`decision.${d.decision}`)} · {d.currency_code&&d.amount_cents!=null?`${d.currency_code} ${(Number(d.amount_cents)/100).toFixed(2)}`:'—'} · {d.actor_name} · {p.time(d.created_at)}{d.reason ? ` · ${d.reason}` : ''}</li>))}</ul>)}
      <h4>{p.tr('history')}</h4>
      <ul className="g56-list">{p.data.history.map(h => <li key={h.version}>v{h.version} · {p.time(h.created_at)} · {h.actor_name}</li>)}</ul>
    </section>
  );
}
