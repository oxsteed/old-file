// Groups 7-8 items 402-450: staff shift console. Shift brief and start,
// station, readiness, batch print, ticket history and pack, late orders,
// stock notices, issues, breaks, incidents, end of shift, and access
// change recovery (450). Server enforces every permission; the panel only
// renders what the API returns.
import { useState } from 'react';
import { useBizG56 } from './useBizG56';
import './g56.css';
import '../../../styles/FoodExperience.css';
import '../../../styles/FoodWorkforceExperience.css';
import '../../../pages/food/RestaurantScheduleExperience.css';
import { CalendarDays, MapPin, ClipboardCheck } from 'lucide-react';

const READINESS = ['uniform_ready', 'hands_washed', 'station_stocked', 'handoff_read'];
const PACK = ['items_verified', 'sauces_utensils', 'drinks', 'sealed', 'label_applied'];
const NOTICE_KINDS = ['low_stock', 'substitution', 'menu_correction'];
const ISSUE_KINDS = ['missing_item', 'substitution', 'wrong_order', 'late'];
const INCIDENT_CATEGORIES = ['food_service', 'equipment', 'safety', 'guest', 'other'];
const HANDOFF_KINDS = ['owner', 'station', 'prep'];

const wallTime = value => String(value || '').slice(0,5);
const orderLabel = (o) => `#${o.queue_number || o.id} · ${o.status}${o.customer ? ` · ${o.customer}` : ''}`;

function Notice({ p }) {
  return (
    <>
      {p.notice && <p role="status" className="g56-ok">{p.common('saved')}</p>}
      {p.errorText && <p role="alert" className="g56-error">{p.errorText}</p>}
    </>
  );
}

export default function ShiftPanel({ restaurantId }) {
  const b = useBizG56(`/restaurants/${restaurantId}/shift`, 'shift');
  const [startForm, setStartForm] = useState({ location_id: '', shift_id: '' });
  // 450: the recovery section mounts above the brief and stays visible even
  // when the brief itself 403s after access loss, so the early return keeps
  // it instead of showing only the error.
  if (!b.data) {
    return (
      <section className="g56-panel restaurant-shift-console food-experience food-experience--workforce" aria-label={b.tr('title')}>
        <AccessRecoverySection />
        {b.errorText ? <div className="g56-error" role="alert">{b.errorText} <button type="button" className="fd-btn fd-btn-secondary" onClick={b.refresh} data-track="ui.33e821f241.35">{b.t('food.common.retry')}</button></div> : <p role="status" className="g56-muted">{b.t('food.common.loading')}</p>}
      </section>
    );
  }
  const start = async (e) => {
    e.preventDefault();
    if (!startForm.location_id) return;
    await b.send('post', `/restaurants/${restaurantId}/shift/start`, {
      location_id: Number(startForm.location_id),
      shift_id: startForm.shift_id ? Number(startForm.shift_id) : undefined,
    });
  };
  return (
    <section className="g56-panel restaurant-shift-console food-experience food-experience--workforce" aria-label={b.tr('title')}>
      <AccessRecoverySection />
      <h3>{b.tr('title')}</h3>
      <p className="g56-muted">{b.tr('subtitle')}</p>
      <Notice p={b} />
      {!b.data.started ? (
        <div className="restaurant-shift-start">
          <h4><CalendarDays size={19} aria-hidden="true"/>{b.tr('startShift')}</h4>
          {b.data.todays_shifts?.length > 0 && (
            <ul className="g56-list">{b.data.todays_shifts.map((s) => <li key={s.id}>{s.role_label || ''} · <bdi dir="ltr">{wallTime(s.start_time)} – {wallTime(s.end_time)}</bdi>{(b.data.locations || []).find(loc=>loc.id===s.location_id)?.name ? ` · ${(b.data.locations || []).find(loc=>loc.id===s.location_id).name}` : ''}</li>)}</ul>
          )}
          <form onSubmit={start} className="g56-row" data-track="ui.33e821f241.1">
            <label>{b.common('location')}
              <select value={startForm.location_id} onChange={(e) => setStartForm({ ...startForm, location_id: e.target.value, shift_id: '' })}>
                <option value="">—</option>
                {(b.data.locations || []).map((l) => <option key={l.id} value={String(l.id)}>{l.name}</option>)}
              </select>
            </label>
            <label>{b.tr('todaysShifts')}
              <select value={startForm.shift_id} onChange={(e) => setStartForm({ ...startForm, shift_id: e.target.value })}>
                <option value="">—</option>
                {(b.data.todays_shifts || []).filter(sh=>!startForm.location_id||String(sh.location_id)===startForm.location_id).map((sh) => <option key={sh.id} value={String(sh.id)}>{sh.role_label || ''} · {wallTime(sh.start_time)} – {wallTime(sh.end_time)}</option>)}
              </select>
            </label>
            <button type="submit" disabled={b.busy || !startForm.location_id} data-track="ui.33e821f241.2">{b.tr('startShift')}</button>
          </form>
        </div>
      ) : (
        <ShiftBrief b={b} restaurantId={restaurantId} />
      )}
      <LateOrdersSection restaurantId={restaurantId} />
      <StockNoticesSection restaurantId={restaurantId} locationId={b.data.started ? b.data.location?.id : null} />
      <IssuesSection restaurantId={restaurantId} />
      <BreakSection restaurantId={restaurantId} />
      <IncidentsSection restaurantId={restaurantId} locationId={b.data.started ? b.data.location?.id : null} />
      <TicketSection restaurantId={restaurantId} />
      {b.data.started && <EndShiftSection restaurantId={restaurantId} />}
      <ManagerRecoverySection restaurantId={restaurantId} />
    </section>
  );
}

function ShiftBrief({ b, restaurantId }) {
  const d = b.data;
  const [stationId, setStationId] = useState('');
  const [readiness, setReadiness] = useState({});
  const stations = useBizG56(`/restaurants/${restaurantId}/kitchen/stations`, 'shift');
  const acked = Boolean(d.ready);
  const allChecked = (d.readiness_items || READINESS).every((key) => readiness[key]);
  const assign = async (e) => {
    e.preventDefault();
    if (!stationId) return;
    await b.send('post', `/restaurants/${restaurantId}/shift/station`, { station_id: Number(stationId) });
  };
  const ack = async () => {
    if (!allChecked) return;
    const items = {};
    for (const key of (d.readiness_items || READINESS)) items[key] = Boolean(readiness[key]);
    const saved = await b.send('post', `/restaurants/${restaurantId}/shift/readiness`, { items });
    if (saved) setReadiness(items);
  };
  return (
    <div className="restaurant-shift-brief">
      <div className="restaurant-shift-current"><MapPin size={22} aria-hidden="true"/><div><strong>{b.tr('started')}</strong><p>{d.location?.name} {d.station ? `· ${d.station.name}` : ''}</p></div>{d.ready && <span className="food-workforce-status" data-tone="ok">{b.tr('ready')}</span>}</div>
      <h4>{b.tr('station')}</h4>
      <form onSubmit={assign} className="g56-row" data-track="ui.33e821f241.3">
        <label>{b.tr('stationName')}
          <select value={stationId} onChange={(e) => setStationId(e.target.value)}>
            <option value="">—</option>
            {(stations.data?.stations || []).map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
          </select>
        </label>
        <button type="submit" disabled={b.busy || !stationId} data-track="ui.33e821f241.4">{b.tr('assignStation')}</button>
      </form>
      <h4>{b.tr('tasks')}</h4>
      {d.tasks.length === 0 ? <p>{b.common('empty')}</p> : (
        <ul className="g56-list">{d.tasks.map((t) => <li key={t.id}>{t.title} · {t.priority} · {t.status}{t.due_at ? ` · ${b.time(t.due_at)}` : ''}</li>)}</ul>
      )}
      <h4>{b.tr('checklists')}</h4>
      {d.checklists.length === 0 ? <p>{b.common('empty')}</p> : (
        <ul className="g56-list">{d.checklists.map((c) => <li key={c.id}>{c.name} · {c.run_status || 'not_started'}{c.run_id ? ` · ${c.completed_tasks}/${c.total_tasks}` : ''}</li>)}</ul>
      )}
      <h4>{b.tr('handoff')}</h4>
      <p className="g56-muted">{b.tr('unread')}: {d.handoff.unread}</p>
      {d.handoff.logbook.length > 0 && <ul className="g56-list">{d.handoff.logbook.map((e) => <li key={e.id}>{e.body} · {e.author || ''} · {b.time(e.created_at)}</li>)}</ul>}
      {d.handoff.announcements.length > 0 && <ul className="g56-list">{d.handoff.announcements.map((a) => <li key={a.id}>{a.title}{a.body ? ` · ${a.body}` : ''}</li>)}</ul>}
      {d.handoff.stock_notices.length > 0 && <ul className="g56-list">{d.handoff.stock_notices.map((n) => <li key={n.id}>{n.kind} · {n.item_name || ''} · {n.note || ''}</li>)}</ul>}
      {d.handoff.equipment_down.length > 0 && <ul className="g56-list">{d.handoff.equipment_down.map((row) => <li key={row.id}>{row.equipment} · {b.time(row.started_at)}</li>)}</ul>}
      <h4><ClipboardCheck size={19} aria-hidden="true"/>{b.tr('readinessItems')}</h4>
      <ul className="g56-list">
        {(d.readiness_items || READINESS).map((key) => (
          <li key={key}>
            <label>
              <input type="checkbox" checked={Boolean(readiness[key]) || acked} disabled={acked || b.busy}
                onChange={(e) => setReadiness({ ...readiness, [key]: e.target.checked })} data-track="ui.33e821f241.31" />
              {' '}{b.tr(`readyItem.${key}`)} · {readiness[key] || acked ? b.tr('ready') : b.tr('notReady')}
            </label>
          </li>
        ))}
      </ul>
      {!acked && <button type="button" disabled={b.busy || !allChecked} onClick={ack} data-track="ui.33e821f241.5">{b.tr('acknowledgeReadiness')}</button>}
    </div>
  );
}

// 450 self view: check-ins where the caller lost store access, plus the
// releases already recovered (last 7 days). Renders nothing when there is
// nothing lost and nothing recovered. The recover call releases the open
// tickets and notifies managers; a second recover is a server no-op.
function AccessRecoverySection() {
  const p = useBizG56('/restaurants/me/shift-access', 'shift');
  const recover = async () => { await p.send('post', '/restaurants/me/shift-access/recover', {}); };
  if (!p.data) return p.errorText ? <p className="g56-error">{p.errorText}</p> : null;
  const lost = p.data.lost_access || [];
  const recovered = p.data.recovered || [];
  if (lost.length === 0 && recovered.length === 0) return null;
  return (
    <div>
      <h4>{p.tr('recoveryTitle')}</h4>
      <Notice p={p} />
      {lost.length > 0 && (
        <>
          <p className="g56-muted">{p.tr('recoveryLost')}</p>
          <ul className="g56-list">{lost.map((k) => (
            <li key={k.checkin_id}>
              {k.restaurant_name} · {k.location_name} · {p.tr('recoveryTickets', { count: k.owned_open_tickets })}
              {k.tickets?.length > 0 && (
                <ul className="g56-list">{k.tickets.map((t) => <li key={t.id}>#{t.queue_number} · {t.status}</li>)}</ul>
              )}
            </li>
          ))}</ul>
          <button type="button" disabled={p.busy} onClick={recover} data-track="ui.33e821f241.28">{p.tr('recoveryRecover')}</button>
        </>
      )}
      {recovered.length > 0 && (
        <>
          <h4>{p.tr('recoveryRecovered')}</h4>
          <ul className="g56-list">{recovered.map((r) => (
            <li key={r.checkin_id}>
              {r.restaurant_name} · {r.location_name} · {p.tr('recoveryReleasedAt', { time: p.time(r.released_at) })}
              {' · '}{p.tr('recoveryManagersNotified', { count: (r.managers_notified || []).length })}
              {r.notified_at ? ` · ${p.time(r.notified_at)}` : ''}
              {r.released_tickets?.length > 0 && (
                <ul className="g56-list">{r.released_tickets.map((t) => (
                  <li key={t.order_id}>#{t.queue_number} · {t.status} · {t.owner_name || '—'}</li>
                ))}</ul>
              )}
            </li>
          ))}</ul>
        </>
      )}
    </div>
  );
}

// 450 manager view: recent access-change releases at the caller's stores,
// with live ticket state and teammates on shift. Renders null on 403 (the
// hook reports it as noAccess) and when there are no releases. Reassign
// posts to the real handoff route; only unassigned tickets offer the form,
// and only when the server says the caller can reassign.
function ManagerRecoverySection({ restaurantId }) {
  const p = useBizG56(`/restaurants/${restaurantId}/shift/access-recovery`, 'shift');
  const [assignTo, setAssignTo] = useState({});
  const reassign = async (e, orderId) => {
    e.preventDefault();
    const toUserId = assignTo[orderId];
    if (!toUserId) return;
    await p.send('post', `/restaurants/${restaurantId}/shift/orders/${orderId}/handoff`, { kind: 'owner', to_user_id: toUserId });
  };
  if (!p.data) return p.error === 'noAccess' ? null : (p.errorText ? <p className="g56-error">{p.errorText}</p> : null);
  const releases = p.data.releases || [];
  if (releases.length === 0) return null;
  const needsReassign = releases.some((r) => (r.released_tickets || []).some((t) => !t.owner_user_id));
  return (
    <div>
      <h4>{p.tr('managerRecoveryTitle')}</h4>
      <p className="g56-muted">{p.tr('managerRecoveryIntro')}</p>
      <Notice p={p} />
      {!p.data.can_reassign && needsReassign && <p className="g56-muted">{p.tr('managerRecoveryNoPermission')}</p>}
      <ul className="g56-list">{releases.map((r) => (
        <li key={r.checkin_id}>
          {r.lost_name ? `${p.tr('managerRecoveryLostBy', { name: r.lost_name })} · ` : ''}{r.restaurant_name} · {r.location_name} · {p.tr('managerRecoveryReleased', { time: p.time(r.released_at) })}
          {(r.teammates_on_shift || []).length > 0 && (
            <span> · {p.tr('managerRecoveryTeammates')}: {(r.teammates_on_shift || []).map((m) => m.name || '').filter(Boolean).join(', ')}</span>
          )}
          {(r.released_tickets || []).length > 0 && (
            <ul className="g56-list">{r.released_tickets.map((t) => (
              <li key={t.order_id}>
                #{t.queue_number} · {t.status} · {t.owner_name || '—'}
                {!t.owner_user_id && p.data.can_reassign && (r.teammates_on_shift || []).length > 0 && (
                  <form onSubmit={(e) => reassign(e, t.order_id)} className="g56-row" data-track="ui.33e821f241.29">
                    <label>{p.tr('managerRecoveryAssignTo')}
                      <select value={assignTo[t.order_id] || ''} onChange={(e) => setAssignTo({ ...assignTo, [t.order_id]: e.target.value })}>
                        <option value="">—</option>
                        {(r.teammates_on_shift || []).map((m) => <option key={m.user_id} value={m.user_id}>{m.name || m.user_id}</option>)}
                      </select>
                    </label>
                    <button type="submit" disabled={p.busy || !assignTo[t.order_id]} data-track="ui.33e821f241.30">{p.tr('managerRecoveryReassign')}</button>
                  </form>
                )}
              </li>
            ))}</ul>
          )}
        </li>
      ))}</ul>
    </div>
  );
}

function LateOrdersSection({ restaurantId }) {
  const p = useBizG56(`/restaurants/${restaurantId}/shift/late-orders`, 'shift');
  if (!p.data) return p.errorText ? <p className="g56-error">{p.errorText}</p> : null;
  return (
    <div>
      <h4>{p.tr('lateOrders')}</h4>
      {p.data.orders.length === 0 ? <p>{p.common('empty')}</p> : (
        <ul className="g56-list">{p.data.orders.map((o) => (
          <li key={o.id}>
            #{o.queue_number || o.id} · {o.status} · {p.tr('promisedAt')}: {p.time(o.promised_at)}
            {' · '}{p.tr('lateMinutes', { count: o.late_minutes })}
            {o.flagged ? ` · ${p.tr('flagged')}` : ''}
          </li>
        ))}</ul>
      )}
    </div>
  );
}

function StockNoticesSection({ restaurantId, locationId }) {
  const p = useBizG56(`/restaurants/${restaurantId}/shift/stock-notices`, 'shift');
  const pick = useBizG56(locationId ? `/restaurants/${restaurantId}/shift/pickers?location_id=${locationId}` : `/restaurants/${restaurantId}/shift/pickers`, 'shift');
  const [form, setForm] = useState({ kind: 'low_stock', menu_item_id: '', note: '', substitutes: '' });
  const create = async (e) => {
    e.preventDefault();
    if (!locationId) return;
    const body = { kind: form.kind, location_id: Number(locationId), note: form.note.trim() || undefined };
    if (form.menu_item_id) body.menu_item_id = Number(form.menu_item_id);
    if (form.kind === 'substitution') {
      const subs = form.substitutes.split(',').map((s) => s.trim()).filter(Boolean);
      if (!subs.length) return;
      body.substitutes = subs;
    }
    const created = await p.send('post', `/restaurants/${restaurantId}/shift/stock-notices`, body);
    if (created) setForm({ kind: 'low_stock', menu_item_id: '', note: '', substitutes: '' });
  };
  if (!p.data) return p.errorText ? <p className="g56-error">{p.errorText}</p> : null;
  return (
    <div>
      <h4>{p.tr('stockNotices')}</h4>
      <Notice p={p} />
      {p.data.notices.length === 0 ? <p>{p.common('empty')}</p> : (
        <table className="g56-table">
          <thead><tr><th scope="col">{p.tr('itemName')}</th><th scope="col">{p.tr('note')}</th><th scope="col">{p.common('status')}</th><th scope="col"><span className="g56-sr">{p.tr('resolve')}</span></th></tr></thead>
          <tbody>{p.data.notices.map((n) => (
            <tr key={n.id}>
              <td>{n.item_name || ''} · {p.tr(`noticeKind.${n.kind}`)}</td><td>{n.note || '—'}</td><td>{n.status}</td>
              <td>
                {n.status !== 'resolved' && (
                  <>
                    <button type="button" disabled={p.busy} onClick={() => p.send('patch', `/restaurants/${restaurantId}/shift/stock-notices/${n.id}`, { status: 'acknowledged' })} data-track="ui.33e821f241.6">{p.tr('acknowledge')}</button>
                    {' '}
                    <button type="button" disabled={p.busy} onClick={() => p.send('patch', `/restaurants/${restaurantId}/shift/stock-notices/${n.id}`, { status: 'resolved' })} data-track="ui.33e821f241.7">{p.tr('resolve')}</button>
                  </>
                )}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <form onSubmit={create} className="g56-row" data-track="ui.33e821f241.8">
        <label>{p.tr('note')}<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{NOTICE_KINDS.map((k) => <option key={k} value={k}>{p.tr(`noticeKind.${k}`)}</option>)}</select></label>
        <label>{p.tr('itemName')}
          <select value={form.menu_item_id} onChange={(e) => setForm({ ...form, menu_item_id: e.target.value })}>
            <option value="">—</option>
            {(pick.data?.menu_items || []).map((i) => <option key={i.id} value={String(i.id)}>{i.name}</option>)}
          </select>
        </label>
        <label>{p.tr('note')}<input value={form.note} maxLength={1000} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
        {form.kind === 'substitution' && <label>{p.tr('substitutes')}<input value={form.substitutes} maxLength={1200} onChange={(e) => setForm({ ...form, substitutes: e.target.value })} /></label>}
        <button type="submit" disabled={p.busy || !locationId} data-track="ui.33e821f241.9">{p.tr('createNotice')}</button>
      </form>
    </div>
  );
}

function IssuesSection({ restaurantId }) {
  const p = useBizG56(`/restaurants/${restaurantId}/shift/issues`, 'shift');
  const pick = useBizG56(`/restaurants/${restaurantId}/shift/pickers`, 'shift');
  const [form, setForm] = useState({ order_id: '', order_item_id: '', kind: 'late', detail: '', proposed_substitute: '' });
  const [resolution, setResolution] = useState('');
  const report = async (e) => {
    e.preventDefault();
    const orderId = Number(form.order_id);
    if (!orderId) return;
    const body = { kind: form.kind, detail: form.detail.trim() || undefined };
    if (form.order_item_id) body.order_item_id = Number(form.order_item_id);
    if (form.proposed_substitute.trim()) body.proposed_substitute = form.proposed_substitute.trim();
    const created = await p.send('post', `/restaurants/${restaurantId}/shift/orders/${orderId}/issues`, body);
    if (created) setForm({ order_id: '', order_item_id: '', kind: 'late', detail: '', proposed_substitute: '' });
  };
  if (!p.data) return p.errorText ? <p className="g56-error">{p.errorText}</p> : null;
  return (
    <div>
      <h4>{p.tr('issues')}</h4>
      <Notice p={p} />
      {p.data.issues.length === 0 ? <p>{p.common('empty')}</p> : (
        <table className="g56-table">
          <thead><tr><th scope="col">{p.tr('orderId')}</th><th scope="col">{p.tr('issueKind')}</th><th scope="col">{p.common('status')}</th><th scope="col"><span className="g56-sr">{p.tr('resolve')}</span></th></tr></thead>
          <tbody>{p.data.issues.map((row) => (
            <tr key={row.id}>
              <td>#{row.queue_number || row.order_id}</td><td>{p.tr(`issKind.${row.kind}`)}{row.detail ? ` · ${row.detail}` : ''}</td><td>{row.status}{row.customer_response ? ` · ${row.customer_response}` : ''}{row.escalated_to_name ? ` · ${p.tr('escalatedTo')}: ${row.escalated_to_name}` : ''}</td>
              <td>
                {row.status !== 'resolved' && (
                  <>
                    <button type="button" disabled={p.busy} onClick={() => p.send('post', `/restaurants/${restaurantId}/shift/issues/${row.id}/escalate`, {})} data-track="ui.33e821f241.10">{p.tr('escalate')}</button>
                    {' '}
                    <input value={resolution} maxLength={1000} placeholder={p.tr('resolution')} onChange={(e) => setResolution(e.target.value)} />
                    {' '}
                    <button type="button" disabled={p.busy || !resolution.trim()} onClick={() => p.send('post', `/restaurants/${restaurantId}/shift/issues/${row.id}/resolve`, { resolution: resolution.trim() })} data-track="ui.33e821f241.11">{p.tr('resolve')}</button>
                  </>
                )}
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <form onSubmit={report} className="g56-row" data-track="ui.33e821f241.12">
        <label>{p.tr('orderId')}
          <select value={form.order_id} onChange={(e) => setForm({ ...form, order_id: e.target.value })}>
            <option value="">—</option>
            {(pick.data?.orders || []).map((o) => <option key={o.id} value={String(o.id)}>{orderLabel(o)}</option>)}
          </select>
        </label>
        <label>{p.tr('issueKind')}<select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>{ISSUE_KINDS.map((k) => <option key={k} value={k}>{p.tr(`issKind.${k}`)}</option>)}</select></label>
        {(form.kind === 'substitution' || form.kind === 'missing_item') && (
          <label>{p.tr('orderItem')}
            <select value={form.order_item_id} onChange={(e) => setForm({ ...form, order_item_id: e.target.value })}>
              <option value="">—</option>
              {(pick.data?.order_items || []).filter((i) => String(i.order_id) === String(form.order_id)).map((i) => (
                <option key={i.id} value={String(i.id)}>{i.quantity}× {i.item_name}</option>
              ))}
            </select>
          </label>
        )}
        <label>{p.tr('issueDetail')}<input value={form.detail} maxLength={2000} onChange={(e) => setForm({ ...form, detail: e.target.value })} /></label>
        <label>{p.tr('proposedSubstitute')}<input value={form.proposed_substitute} maxLength={160} onChange={(e) => setForm({ ...form, proposed_substitute: e.target.value })} /></label>
        <button type="submit" disabled={p.busy || !form.order_id || (form.kind === 'substitution' && (!form.order_item_id || !form.proposed_substitute.trim()))} data-track="ui.33e821f241.13">{p.tr('reportIssue')}</button>
      </form>
    </div>
  );
}

function BreakSection({ restaurantId }) {
  const p = useBizG56(null, 'shift');
  const [summary, setSummary] = useState(null);
  const start = async () => { const v = await p.send('post', `/restaurants/${restaurantId}/shift/break/start`, {}); if (v) setSummary(v); };
  const end = async () => { const v = await p.send('post', `/restaurants/${restaurantId}/shift/break/end`, {}); if (v) setSummary(v); };
  return (
    <div>
      <h4>{p.tr('break')}</h4>
      <Notice p={p} />
      <div className="g56-row">
        <button type="button" disabled={p.busy} onClick={start} data-track="ui.33e821f241.14">{p.tr('breakStart')}</button>
        <button type="button" disabled={p.busy} onClick={end} data-track="ui.33e821f241.15">{p.tr('breakEnd')}</button>
      </div>
      {summary?.on_break && (
        <div>
          <p className="g56-muted">{p.tr('onBreak')}: {p.tr('yes')}</p>
          {(summary.owned_open_tickets || []).length > 0 && (
            <>
              <p role="alert" className="g56-error">{p.tr('breakOwnedWarning', { count: summary.owned_open_tickets.length })}</p>
              <ul className="g56-list">{summary.owned_open_tickets.map((o) => <li key={o.id}>#{o.queue_number || o.id}</li>)}</ul>
            </>
          )}
        </div>
      )}
      {summary && !summary.on_break && summary.break_started_at && (
        <div>
          <p className="g56-muted">
            {p.tr('breakSummary')} · {p.tr('newOrders')}: {summary.new_orders ?? 0}
            {' · '}{p.tr('readyOrders')}: {summary.ready_orders ?? 0}
            {' · '}{p.tr('openOrders')}: {summary.open_orders ?? 0}
          </p>
          {(summary.handoffs || []).length > 0 && <ul className="g56-list">{summary.handoffs.map((h, i) => <li key={i}>{h.kind} · #{h.order_id}{h.note ? ` · ${h.note}` : ''}</li>)}</ul>}
          {(summary.logbook || []).length > 0 && <ul className="g56-list">{summary.logbook.map((e) => <li key={e.id}>{e.body}</li>)}</ul>}
          {(summary.stock_notices || []).length > 0 && <ul className="g56-list">{summary.stock_notices.map((n) => <li key={n.id}>{n.kind}{n.note ? ` · ${n.note}` : ''}</li>)}</ul>}
          {(summary.equipment || []).length > 0 && <ul className="g56-list">{summary.equipment.map((e) => <li key={e.id}>{e.equipment} · {e.status}</li>)}</ul>}
          {(summary.order_issues || []).length > 0 && <ul className="g56-list">{summary.order_issues.map((i) => <li key={i.id}>{i.kind} · #{i.order_id} · {i.status}</li>)}</ul>}
        </div>
      )}
    </div>
  );
}

function IncidentsSection({ restaurantId, locationId }) {
  const p = useBizG56(`/restaurants/${restaurantId}/shift/incidents`, 'shift');
  const [form, setForm] = useState({ title: '', detail: '', category: 'other', urgency: 'Medium' });
  const [followUp, setFollowUp] = useState({});
  const create = async (e) => {
    e.preventDefault();
    if (!locationId || !form.title.trim()) return;
    const created = await p.send('post', `/restaurants/${restaurantId}/shift/incidents`, {
      title: form.title.trim(), detail: form.detail.trim() || undefined,
      category: form.category, urgency: form.urgency, location_id: Number(locationId),
    });
    if (created) setForm({ title: '', detail: '', category: 'other', urgency: 'Medium' });
  };
  if (!p.data) return p.errorText ? <p className="g56-error">{p.errorText}</p> : null;
  return (
    <div>
      <h4>{p.tr('incidents')}</h4>
      <Notice p={p} />
      {p.data.incidents.length === 0 ? <p>{p.common('empty')}</p> : (
        <ul className="g56-list">{p.data.incidents.map((row) => (
          <li key={row.id}>
            {row.title} · {p.tr(`incCat.${row.category}`)} · {row.urgency} · {row.status}
            {row.owner_name ? ` · ${p.tr('incidentOwner')}: ${row.owner_name}` : ''}
            {row.follow_up_at ? ` · ${p.tr('followUpAt')}: ${p.time(row.follow_up_at)}` : ''}
            {row.follow_up_overdue ? ` · ${p.tr('followUpOverdue')}` : ''}
            {row.can_resolve && (
              <>
                {' '}<input type="date" aria-label={p.tr('followUpAt')} value={followUp[row.id] || ''} onChange={(e) => setFollowUp({ ...followUp, [row.id]: e.target.value })} />
                {' '}<button type="button" disabled={p.busy} onClick={() => p.send('patch', `/restaurants/${restaurantId}/shift/incidents/${row.id}`, { status: 'resolved', resolution_note: 'resolved from shift panel', follow_up_at: followUp[row.id] || undefined })} data-track="ui.33e821f241.16">{p.tr('resolve')}</button>
              </>
            )}
          </li>
        ))}</ul>
      )}
      <form onSubmit={create} className="g56-row" data-track="ui.33e821f241.17">
        <label>{p.common('title')}<input value={form.title} maxLength={160} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
        <label>{p.tr('incidentCategory')}<select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{INCIDENT_CATEGORIES.map((c) => <option key={c} value={c}>{p.tr(`incCat.${c}`)}</option>)}</select></label>
        <label>{p.tr('incidentUrgency')}<select value={form.urgency} onChange={(e) => setForm({ ...form, urgency: e.target.value })}>{['Low', 'Medium', 'High'].map((u) => <option key={u} value={u}>{u}</option>)}</select></label>
        <label>{p.tr('issueDetail')}<input value={form.detail} maxLength={2000} onChange={(e) => setForm({ ...form, detail: e.target.value })} /></label>
        <button type="submit" disabled={p.busy || !locationId} data-track="ui.33e821f241.18">{p.tr('createIncident')}</button>
      </form>
    </div>
  );
}

function TicketSection({ restaurantId }) {
  const [orderId, setOrderId] = useState('');
  const [code, setCode] = useState('');
  const [printIds, setPrintIds] = useState([]);
  const [resetReason, setResetReason] = useState('');
  const pick = useBizG56(`/restaurants/${restaurantId}/shift/pickers`, 'shift');
  const t = useBizG56(orderId ? `/restaurants/${restaurantId}/shift/orders/${orderId}/ticket` : null, 'shift');
  const [handoffForm, setHandoffForm] = useState({ kind: 'station', to_station: '', to_user_id: '', note: '' });
  const orders = pick.data?.orders || [];
  const verify = async (e) => {
    e.preventDefault();
    if (!orderId || !code.trim()) return;
    const out = await t.send('post', `/restaurants/${restaurantId}/shift/orders/${orderId}/pickup-code`, { code: code.trim() });
    if (out?.verified) setCode('');
  };
  const resetCode = async (e) => {
    e.preventDefault();
    if (!orderId) return;
    const out = await t.send('post', `/restaurants/${restaurantId}/shift/orders/${orderId}/pickup-code/reset`, { reason: resetReason.trim() || undefined });
    if (out) setResetReason('');
  };
  const [printResult, setPrintResult] = useState(null);
  const print = async (e) => {
    e.preventDefault();
    const ids = printIds.map(Number).filter((n) => Number.isFinite(n) && n > 0);
    if (!ids.length) return;
    const out = await t.send('post', `/restaurants/${restaurantId}/shift/print-batch`, { order_ids: ids });
    setPrintResult(out && typeof out === 'object' ? out : null);
  };
  const handoff = async (e) => {
    e.preventDefault();
    if (!orderId) return;
    const body = { kind: handoffForm.kind, note: handoffForm.note.trim() || undefined };
    if (handoffForm.kind === 'station') body.to_station = handoffForm.to_station;
    if (handoffForm.kind === 'owner') body.to_user_id = handoffForm.to_user_id;
    await t.send('post', `/restaurants/${restaurantId}/shift/orders/${orderId}/handoff`, body);
  };
  const togglePrint = (id) => setPrintIds(printIds.includes(id) ? printIds.filter((x) => x !== id) : [...printIds, id]);
  return (
    <div>
      <h4>{t.tr('ticket')}</h4>
      <Notice p={t} />
      <form onSubmit={verify} className="g56-row" data-track="ui.33e821f241.19">
        <label>{t.tr('orderId')}
          <select value={orderId} onChange={(e) => setOrderId(e.target.value)}>
            <option value="">—</option>
            {orders.map((o) => <option key={o.id} value={String(o.id)}>{orderLabel(o)}</option>)}
          </select>
        </label>
        <label>{t.tr('pickupCode')}<input value={code} maxLength={10} onChange={(e) => setCode(e.target.value)} dir="ltr" inputMode="numeric" autoComplete="off" /></label>
        <button type="submit" disabled={t.busy || !orderId || !code.trim()} data-track="ui.33e821f241.20">{t.tr('verify')}</button>
      </form>
      {t.data?.pickup && (
        <p className="g56-muted">
          {t.data.pickup.verified_at
            ? `${t.tr('pickupVerified')} · ${t.time(t.data.pickup.verified_at)}`
            : t.data.pickup.locked ? t.tr('pickupLocked') : t.tr('pickupNotVerified')}
        </p>
      )}
      {t.data?.pickup?.locked && t.data.pickup.can_reset && (
        <form onSubmit={resetCode} className="g56-row" data-track="ui.33e821f241.32">
          <label>{t.tr('pickupResetReason')}<input value={resetReason} maxLength={1000} onChange={(e) => setResetReason(e.target.value)} /></label>
          <button type="submit" disabled={t.busy} data-track="ui.33e821f241.33">{t.tr('pickupReset')}</button>
        </form>
      )}
      {t.data && (
        <div>
          <p className="g56-muted">{t.tr('ticketHistory')}: #{t.data.queue_number || t.data.order_id}</p>
          {Array.isArray(t.data.pack_checklist) && t.data.pack_checklist.length > 0 && (
            <ul className="g56-list">{t.data.pack_checklist.map((item) => (
              <li key={item.key}>
                {t.tr(`packItem.${item.key}`)} · {item.done ? t.tr('ready') : t.tr('notReady')}
                {' '}<button type="button" disabled={t.busy} onClick={() => t.send('post', `/restaurants/${restaurantId}/shift/orders/${orderId}/pack/${item.key}`, { done: !item.done })} data-track="ui.33e821f241.21">{t.tr('pack')}</button>
              </li>
            ))}</ul>
          )}
          {t.data.handoffs?.length > 0 && <ul className="g56-list">{t.data.handoffs.map((h) => <li key={h.id}>{h.kind} · {h.to_name || h.to_station || ''} · {h.note || ''} · {t.time(h.created_at)}</li>)}</ul>}
        </div>
      )}
      <form onSubmit={handoff} className="g56-row" data-track="ui.33e821f241.22">
        <label>{t.tr('handoff')}<select value={handoffForm.kind} onChange={(e) => setHandoffForm({ ...handoffForm, kind: e.target.value })}>{HANDOFF_KINDS.map((k) => <option key={k} value={k}>{t.tr(`handoffKind.${k}`)}</option>)}</select></label>
        {handoffForm.kind === 'station' && (
          <label>{t.tr('stationName')}
            <select value={handoffForm.to_station} onChange={(e) => setHandoffForm({ ...handoffForm, to_station: e.target.value })}>
              <option value="">—</option>
              {(pick.data?.stations || []).map((st) => <option key={st.id} value={st.name}>{st.name}</option>)}
            </select>
          </label>
        )}
        {handoffForm.kind === 'owner' && (
          <label>{t.tr('handoffToUser')}
            <select value={handoffForm.to_user_id} onChange={(e) => setHandoffForm({ ...handoffForm, to_user_id: e.target.value })}>
              <option value="">—</option>
              {(pick.data?.teammates || []).map((m) => <option key={m.user_id} value={m.user_id}>{m.name || '—'}</option>)}
            </select>
          </label>
        )}
        <label>{t.tr('note')}<input value={handoffForm.note} maxLength={1000} onChange={(e) => setHandoffForm({ ...handoffForm, note: e.target.value })} /></label>
        <button type="submit" disabled={t.busy || !orderId} data-track="ui.33e821f241.23">{t.tr('handoff')}</button>
      </form>
      <form onSubmit={print} className="g56-row" data-track="ui.33e821f241.24">
        <fieldset>
          <legend>{t.tr('orderIds')}</legend>
          {orders.length === 0 ? <p className="g56-muted">{t.common('empty')}</p> : orders.map((o) => (
            <label key={o.id}>
              <input type="checkbox" checked={printIds.includes(String(o.id))} onChange={() => togglePrint(String(o.id))} data-track="ui.33e821f241.34" />
              {' '}{orderLabel(o)}
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={t.busy || printIds.length === 0} data-track="ui.33e821f241.25">{t.tr('batchPrint')}</button>
        {printResult && <p role="status" className="g56-muted">{t.tr('printQueued', { count: printResult.jobs })}</p>}
      </form>
    </div>
  );
}

function EndShiftSection({ restaurantId }) {
  const p = useBizG56(`/restaurants/${restaurantId}/shift/end`, 'shift');
  const [note, setNote] = useState('');
  const [handoffTo, setHandoffTo] = useState('');
  const [ended, setEnded] = useState(false);
  const end = async (e) => {
    e.preventDefault();
    const v = await p.send('post', `/restaurants/${restaurantId}/shift/end`, { note: note.trim() || undefined, handoff_to_user_id: handoffTo.trim() || undefined });
    if (v) setEnded(true);
  };
  if (!p.data) return p.errorText ? <p className="g56-error">{p.errorText}</p> : null;
  if (ended) return <p role="status" className="g56-ok">{p.tr('ended')}</p>;
  return (
    <div>
      <h4>{p.tr('endPreview')}</h4>
      <Notice p={p} />
      <p className="g56-muted">
        {p.tr('ownedTickets')}: {p.data.owned_tickets.length} · {p.tr('needsHandoff')}: {p.data.needs_handoff ? p.tr('yes') : p.tr('no')}
        {' · '}{p.tr('pickupExceptions')}: {p.data.pickup_exceptions.length} · {p.tr('stockNotices')}: {p.data.stock_notices.length}
        {' · '}{p.tr('issues')}: {p.data.my_open_issues.length}
        {' · '}{p.tr('stationOpenTickets')}: {(p.data.station_open_tickets || []).length}
      </p>
      {p.data.owned_tickets.length > 0 && <ul className="g56-list">{p.data.owned_tickets.map((o) => <li key={o.id}>#{o.queue_number || o.id} · {o.status}</li>)}</ul>}
      {(p.data.station_open_tickets || []).length > 0 && <ul className="g56-list">{p.data.station_open_tickets.map((o) => <li key={o.id}>{p.tr('stationOpenTickets')} · #{o.queue_number || o.id} · {o.status}</li>)}</ul>}
      {p.data.pickup_exceptions.length > 0 && <ul className="g56-list">{p.data.pickup_exceptions.map((o) => <li key={o.id}>{p.tr('pickupExceptions')} · #{o.queue_number || o.id}{o.waiting_minutes != null ? ` · ${p.tr('lateMinutes', { count: o.waiting_minutes })}` : ''}</li>)}</ul>}
      {p.data.stock_notices.length > 0 && <ul className="g56-list">{p.data.stock_notices.map((n) => <li key={n.id}>{n.kind}{n.note ? ` · ${n.note}` : ''} · {n.status}</li>)}</ul>}
      {p.data.my_open_issues.length > 0 && <ul className="g56-list">{p.data.my_open_issues.map((i) => <li key={i.id}>{i.kind} · #{i.order_id} · {i.status}</li>)}</ul>}
      <form onSubmit={end} className="g56-row" data-track="ui.33e821f241.26">
        <label>{p.tr('endReason')}<input value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /></label>
        <label>{p.tr('handoffTo')}
          <select value={handoffTo} onChange={(e) => setHandoffTo(e.target.value)}>
            <option value="">—</option>
            {(p.data.teammates_on_shift || []).map((m) => <option key={m.user_id} value={m.user_id}>{m.name || '—'}</option>)}
          </select>
        </label>
        <button type="submit" disabled={p.busy || (p.data.needs_handoff && !handoffTo)} data-track="ui.33e821f241.27">{p.tr('endShift')}</button>
      </form>
    </div>
  );
}
