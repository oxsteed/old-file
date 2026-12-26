// Shift swaps — Phase 3 Track C. Request a swap for one of my
// published shifts with a chosen staff member of the same restaurant,
// answer swaps that name me as target, and follow my outgoing
// requests. A request waits on the target first: only after the
// target accepts does it wait on a manager, and a target decline
// closes it. Manager approval stays in the existing manager surfaces;
// this panel never approves or rejects. Phase 4 Track A validates the
// reassignment at approval time (overlap, time-off, availability,
// minor checks); the request itself is not validated.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { apiErrorMessage } from './foodShared';
import { ArrowLeftRight, CalendarDays } from 'lucide-react';
import './RestaurantScheduleExperience.css';
import { formatPortalDay, todayInTimeZone } from './RestaurantEmployeePortalShared';

function memberName(member) {
  // Narrow swap-targets payload: { user_id, name } only.
  return member?.name
    || [member?.first_name, member?.last_name].filter(Boolean).join(' ').trim();
}

function formatWallTime(value, locale) {
  if (!value) return '';
  const text = String(value).slice(0, 5);
  const d = new Date(`2000-01-01T${text}:00`);
  if (Number.isNaN(d.getTime())) return text;
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(d);
}

export default function RestaurantSwapsPanel({ restaurant }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const businessId = restaurant?.business_id;
  const base = `/businesses/${businessId}/staff`;
  const [shifts, setShifts] = useState([]);
  const [members, setMembers] = useState([]);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState({ shiftId: '', targetUserId: '', note: '' });
  const [submitting, setSubmitting] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [showAllMine, setShowAllMine] = useState(false);
  const [legs, setLegs] = useState({ shifts: 'loading', requests: 'loading', members: 'loading' });

  const load = useCallback(async () => {
    if (!businessId) return;
    setLoading(true);
    setError('');
    try {
      // allSettled + mine=1: the portal shows only my swaps even for
      // a manager, and one failed leg does not blank the others.
      const [shiftResult, swapResult, memberResult] = await Promise.allSettled([
        api.get(`${base}/shifts`, { params: { user_id: user?.id, from: todayInTimeZone(restaurant?.timezone) } }),
        api.get(`${base}/shift-swaps`, { params: { mine: '1' } }),
        api.get(`${base}/swap-targets`).then((res) => res.data?.members || []),
      ]);
      if (shiftResult.status === 'fulfilled') {
        const shiftRows = Array.isArray(shiftResult.value.data)
          ? shiftResult.value.data : (shiftResult.value.data?.shifts || []);
        const today = todayInTimeZone(restaurant?.timezone);
        setShifts(shiftRows.filter((s) => (!s.status || s.status === 'published')
          && String(s.shift_date).slice(0, 10) >= today
          && (!user?.id || String(s.user_id) === String(user.id))));
      }
      setLegs((prev) => ({ ...prev, shifts: shiftResult.status === 'fulfilled' ? 'ready' : 'error' }));
      if (swapResult.status === 'fulfilled') {
        setRequests(Array.isArray(swapResult.value.data?.requests)
          ? swapResult.value.data.requests : []);
      }
      setLegs((prev) => ({ ...prev, requests: swapResult.status === 'fulfilled' ? 'ready' : 'error' }));
      if (memberResult.status === 'fulfilled') {
        setMembers((Array.isArray(memberResult.value) ? memberResult.value : []).filter((m) => (
          m.user_id && String(m.user_id) !== String(user?.id)
        )));
      }
      setLegs((prev) => ({ ...prev, members: memberResult.status === 'fulfilled' ? 'ready' : 'error' }));
      const failed = [shiftResult, swapResult, memberResult].find((r) => r.status === 'rejected');
      if (failed) setError(apiErrorMessage(failed.reason, t('food.employeePortal.shared.loadError')));
    } catch (err) {
      setError(apiErrorMessage(err, t('food.employeePortal.shared.loadError')));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [businessId, user?.id]);

  useEffect(() => { load(); }, [load]);

  const names = new Map(members.map((m) => [String(m.user_id), memberName(m)]));
  const nameOf = (userId) => names.get(String(userId)) || t('food.employeePortal.swaps.unknownMember');
  const shiftLabel = (request) => {
    const date = formatPortalDay(request.shift_date, i18n.language);
    const times = `${formatWallTime(request.start_time, i18n.language)} - ${formatWallTime(request.end_time, i18n.language)}`;
    return [`${date}, ${times}`,request.role_label,request.location_name,request.timezone].filter(Boolean).join(' · ');
  };

  const submitRequest = async (event) => {
    event.preventDefault();
    if (submitting || legs.shifts !== 'ready' || legs.members !== 'ready' || !form.shiftId || !form.targetUserId) return;
    setSubmitting(true);
    setNotice('');
    setError('');
    try {
      await api.post(`${base}/shifts/${form.shiftId}/swap-requests`, {
        target_user_id: form.targetUserId,
        note: form.note.trim() || undefined,
      });
      setNotice(t('food.employeePortal.swaps.requestSuccess', { name: nameOf(form.targetUserId) }));
      setForm({ shiftId: '', targetUserId: '', note: '' });
      await load();
    } catch (err) {
      setError(apiErrorMessage(err, t('food.employeePortal.swaps.requestError')));
    } finally {
      setSubmitting(false);
    }
  };

  const respond = async (requestId, action) => {
    if (busyId || legs.requests !== 'ready') return;
    setBusyId(requestId);
    setNotice('');
    setError('');
    try {
      await api.post(`${base}/shift-swaps/${requestId}/respond`, { action });
      await load();
    } catch (err) {
      setError(apiErrorMessage(err, t('food.employeePortal.swaps.respondError')));
    } finally {
      setBusyId(null);
    }
  };

  const inbox = requests.filter((r) => String(r.target_user_id) === String(user?.id) && r.status === 'requested');
  const mine = requests.filter((r) => String(r.requester_user_id) === String(user?.id));

  if (loading) {
    return (
      <div className="ep-panel ep-scheduling" role="status">
        <p className="sr-only">{t('food.common.loading')}</p><div className="ep-skeleton" aria-hidden="true"/><div className="ep-skeleton" aria-hidden="true"/>
      </div>
    );
  }

  return (
    <div className="ep-panel ep-scheduling ep-swaps">
      <h2 className="food-workforce-heading">{t('food.employeePortal.swaps.title')}</h2>
      {error && (
        <p className="ep-empty" role="alert">
          {error}{' '}
          <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={load}>
            {t('food.common.retry')}
          </button>
        </p>
      )}

      <section className="ep-section">
        <h3 className="ep-swap-title"><ArrowLeftRight size={19} aria-hidden="true"/>{t('food.employeePortal.swaps.requestTitle')}</h3>
        {legs.shifts !== 'ready' || legs.members !== 'ready' ? (
          <p className="ep-empty" role="alert">{t('food.employeePortal.shared.loadError')}</p>
        ) : shifts.length === 0 ? (
          <p className="ep-empty">{t('food.employeePortal.swaps.noShifts')}</p>
        ) : members.length === 0 ? (
          <p className="ep-empty">{t('food.employeePortal.scheduleRedesign.noSwapTargets')}</p>
        ) : (
          <form onSubmit={submitRequest} className="ep-form">
            <label className="ep-field">
              <span>{t('food.employeePortal.swaps.myShift')}</span>
              <select
                value={form.shiftId}
                onChange={(event) => setForm((prev) => ({ ...prev, shiftId: event.target.value }))}
                required
              >
                <option value="">{t('food.employeePortal.swaps.myShift')}</option>
                {shifts.map((shift) => (
                  <option key={shift.id} value={shift.id}>
                    {shiftLabel({ ...shift, shift_date: shift.shift_date, start_time: shift.start_time, end_time: shift.end_time })}
                  </option>
                ))}
              </select>
            </label>
            <label className="ep-field">
              <span>{t('food.employeePortal.swaps.target')}</span>
              <select
                value={form.targetUserId}
                onChange={(event) => setForm((prev) => ({ ...prev, targetUserId: event.target.value }))}
                required
              >
                <option value="">{t('food.employeePortal.swaps.target')}</option>
                {members.map((member) => (
                  <option key={member.user_id} value={member.user_id}>
                    {memberName(member)}
                  </option>
                ))}
              </select>
            </label>
            <label className="ep-field">
              <span>{t('food.employeePortal.swaps.note')}</span>
              <input
                type="text"
                value={form.note}
                maxLength={500}
                onChange={(event) => setForm((prev) => ({ ...prev, note: event.target.value }))}
              />
            </label>
            <div>
              <button type="submit" className="fd-btn" disabled={submitting || !form.shiftId || !form.targetUserId}>
                {t('food.employeePortal.swaps.submit')}
              </button>
            </div>
          </form>
        )}
        {notice && <p className="ep-notice" role="status">{notice}</p>}
      </section>

      <section className="ep-section">
        <h2>{t('food.employeePortal.swaps.inboxTitle')}{legs.requests === 'ready' ? ` (${inbox.length})` : ''}</h2>
        {legs.requests !== 'ready' ? (
          <p className="ep-empty" role="alert">{t('food.employeePortal.shared.loadError')}</p>
        ) : inbox.length === 0 ? (
          <p className="ep-empty">{t('food.employeePortal.swaps.noInbox')}</p>
        ) : (
          <ul className="ep-list">
            {inbox.map((request) => (
              <li key={request.id} className="ep-list-row">
                <div className="ep-swap-detail"><strong><CalendarDays size={16} aria-hidden="true"/>{shiftLabel(request)}</strong><span className="ep-note">{t('food.employeePortal.swaps.requestedBy', { name: nameOf(request.requester_user_id) })}</span></div>
                <button
                  type="button"
                  className="fd-btn"
                  disabled={busyId === request.id}
                  onClick={() => respond(request.id, 'accept')}
                >
                  {t('food.employeePortal.swaps.accept')}
                </button>
                <button
                  type="button"
                  className="fd-btn fd-btn-secondary"
                  disabled={busyId === request.id}
                  onClick={() => respond(request.id, 'decline')}
                >
                  {t('food.employeePortal.swaps.decline')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="ep-section">
        <h2>{t('food.employeePortal.swaps.myRequestsTitle')}{legs.requests === 'ready' ? ` (${mine.length})` : ''}</h2>
        {legs.requests !== 'ready' ? (
          <p className="ep-empty" role="alert">{t('food.employeePortal.shared.loadError')}</p>
        ) : mine.length === 0 ? (
          <p className="ep-empty">{t('food.employeePortal.swaps.noRequests')}</p>
        ) : (
          <ul className="ep-list">
            {(showAllMine ? mine : mine.slice(0, 10)).map((request) => (
              <li key={request.id} className="ep-list-row">
                <div className="ep-swap-detail"><strong><CalendarDays size={16} aria-hidden="true"/>{shiftLabel(request)}</strong><span className="ep-note">{t('food.employeePortal.swaps.offeredTo', { name: nameOf(request.target_user_id) })}</span></div>
                <span className={`ep-status ep-status-${request.status} food-workforce-status`} data-tone={request.status==='approved'?'ok':['declined','rejected','cancelled'].includes(request.status)?'error':'warn'}>
                  {t(`food.employeePortal.swaps.status.${request.status}`, { name: nameOf(request.target_user_id) })}
                </span>
              </li>
            ))}
          </ul>
        )}
        {mine.length > 10 && (
          <div>
            <button
              type="button"
              className="fd-btn fd-btn-sm fd-btn-secondary"
              onClick={() => setShowAllMine((value) => !value)}
            >
              {showAllMine
                ? t('food.employeePortal.shared.showFewer')
                : t('food.employeePortal.shared.showAll', { count: mine.length })}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
