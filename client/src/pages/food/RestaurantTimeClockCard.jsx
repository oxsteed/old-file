// Restaurant staff time clock: clock in / out, breaks, my recent
// punches, my published shifts and time-off requests, on the business
// staff API (the same records payroll and the manager scheduler use).
//
// Portal Phase 0 honesty rules:
// - Clock state is proven, never guessed: loading skeleton first,
//   per-section error with retry, allSettled section loads, and
//   "clocked out" renders only after the punch endpoint succeeds.
// - The running timer ticks every second and is labeled worked so
//   far, not final pay hours. Times render in the restaurant timezone.
// - The store is explicit: the picked location is passed to clock-in,
//   shifts and punches are labeled with their store, and an open
//   punch at another store warns instead of silently mixing stores.
// - PIN and location are asked only when the selected store requires
//   them, above the clock button, with copy saying why. Busy state is
//   set synchronously before geolocation so a double-tap cannot race.
// - Clock-out on break warns with an optional reason and never
//   blocks; the manager is notified server-side and any missed-break
//   premium still prices from the punch record.
// - Forms clear only on success. Lists show counts with show-all.
// - PTO reads are mine-scoped and filtered to the signed-in user, so
//   a manager in the portal never sees another employee's balance.
// Portal Phase 2 offline rules (D-2345..D-2348):
// - A clock/break tap with no network queues a signed punch on this
//   device, labeled queued-not-confirmed; it syncs on reconnect and
//   the server re-checks store/PIN/geofence/minor/state before it
//   applies. Conflicts stay visible as needs-manager-review.
// - The staff PIN is never queued or stored on the device.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { Clock, CalendarDays } from 'lucide-react';
import api from '../../api/axios';
import { useAuth } from '../../context/AuthContext';
import { apiErrorMessage } from './foodShared';
import { isNetworkFailure } from '../../api/offlineOutbox';
import {
  loadPunchQueueState, savePunchQueueState, queuePunchEvent,
  ensureDevice, markDeviceRegistered, applySyncResults,
  pendingPunchProjection, oldestPendingAt,
} from '../../lib/portalOfflineQueue';
import {
  formatElapsed, formatInTimeZone, todayInTimeZone, workedSoFarMs,
} from './RestaurantEmployeePortalShared';

const TIME_OFF_TYPES = ['vacation', 'sick', 'personal', 'unpaid', 'other'];
const PAGE_SIZE = 10;

function todayIso() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// datetime-local value (local wall clock) from an ISO instant.
function toLocalInput(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function RestaurantTimeClockCard(props) {
  const { user } = useAuth();
  const scopeKey = `${props.restaurant?.business_id || ''}:${user?.id || ''}`;
  return <ScopedTimeClockCard key={scopeKey} {...props} />;
}
function ScopedTimeClockCard({ restaurant, afterSummary = null }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const businessId = restaurant?.business_id;
  const base = `/businesses/${businessId}/staff`;
  const locations = useMemo(
    () => (Array.isArray(restaurant?.locations) ? restaurant.locations : []),
    [restaurant]
  );
  const selectedLocation = restaurant?.selected_location
    || locations.find((loc) => String(loc.id) === String(restaurant?.selected_location_id))
    || locations.find((loc) => loc.is_primary)
    || locations[0]
    || null;
  const timeZone = selectedLocation?.timezone || restaurant?.timezone || null;
  // Portal bootstrap carries boolean flags; the merchant surface has
  // no flags, where the PIN field stays available as before.
  const pinRequired = selectedLocation?.pin_required;
  const locationRequired = selectedLocation?.location_required === true;
  // Merchant surface has no flags: keep the old best-effort location
  // so its geofence check does not silently stop running. The portal
  // (boolean flags) asks only when the store requires it.
  const requestLocation = selectedLocation?.location_required !== false;
  const showPin = pinRequired !== false;

  const [clockState, setClockState] = useState('loading'); // loading | ready | error
  const [entries, setEntries] = useState([]);
  const [open, setOpen] = useState(null);
  const [shifts, setShifts] = useState([]);
  const [shiftsState, setShiftsState] = useState('loading');
  const [requests, setRequests] = useState([]);
  const [requestsState, setRequestsState] = useState('loading');
  const [balances, setBalances] = useState([]);
  const [balancesState, setBalancesState] = useState('loading');
  const [myCorrections, setMyCorrections] = useState([]);
  const [correctionsState, setCorrectionsState] = useState('loading');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [showAllShifts, setShowAllShifts] = useState(false);
  const [showAllEntries, setShowAllEntries] = useState(false);
  const [showAllRequests, setShowAllRequests] = useState(false);
  const [timeOff, setTimeOff] = useState({
    request_type: 'vacation', start_date: todayIso(), end_date: todayIso(), reason: '',
  });
  const [staffPin, setStaffPin] = useState('');
  const [correctionFor, setCorrectionFor] = useState(null);
  const [correctionForm, setCorrectionForm] = useState({ clock_in_at: '', clock_out_at: '', reason: '' });
  const [offlineState, setOfflineState] = useState(null);
  const offlineRef = useRef(null);
  const [unsavedPunch, setUnsavedPunch] = useState(false);
  const activeScope = useRef(true);
  const syncingRef = useRef(false);
  const queueingRef = useRef(false);
  useEffect(() => { activeScope.current = true; return () => { activeScope.current = false; }; }, []);
  const [serverConflicts, setServerConflicts] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [breakWarn, setBreakWarn] = useState(false);
  const [breakReason, setBreakReason] = useState('');

  const fmtTime = useCallback(
    (value) => formatInTimeZone(value, i18n.language, timeZone, { hour: 'numeric', minute: '2-digit' }),
    [i18n.language, timeZone]
  );
  const fmtDay = useCallback((value) => {
    if (!value) return '';
    const text = String(value).slice(0, 10);
    return formatInTimeZone(`${text}T12:00:00Z`, i18n.language, 'UTC', {
      weekday: 'short', month: 'short', day: 'numeric',
    });
  }, [i18n.language]);

  const load = useCallback(async () => {
    if (!businessId) return;
    const [mine, shiftRes, offRes, corrRes, balRes, confRes] = await Promise.allSettled([
      api.get(`${base}/time-entries/mine`),
      api.get(`${base}/shifts`, {
        params: { user_id: user?.id, from: todayInTimeZone(timeZone) },
      }),
      api.get(`${base}/time-off`, { params: { mine: '1' } }),
      api.get(`${base}/time-entry-corrections/mine`),
      api.get(`${base}/time-off/balances`, { params: { mine: '1' } }),
      api.get(`${base}/offline-punch/conflicts`),
    ]);
    if (!activeScope.current) return;
    if (mine.status === 'fulfilled') {
      setEntries(Array.isArray(mine.value.data?.entries) ? mine.value.data.entries : []);
      setOpen(mine.value.data?.open_entry || null);
      setClockState('ready');
    } else {
      // Never fall through to a guessed clocked-out state.
      setClockState('error');
    }
    if (shiftRes.status === 'fulfilled') {
      const rows = Array.isArray(shiftRes.value.data)
        ? shiftRes.value.data : (shiftRes.value.data?.shifts || []);
      setShifts(rows
        .filter((s) => !s.status || s.status === 'published')
        .filter((s) => !user?.id || String(s.user_id) === String(user.id))
        .sort((a, b) => String(a.shift_date).localeCompare(String(b.shift_date))
          || String(a.start_time).localeCompare(String(b.start_time))));
      setShiftsState('ready');
    } else {
      setShiftsState('error');
    }
    if (offRes.status === 'fulfilled') {
      const rows = Array.isArray(offRes.value.data)
        ? offRes.value.data : (offRes.value.data?.requests || []);
      setRequests(rows.filter((r) => !user?.id || String(r.user_id) === String(user.id)));
      setRequestsState('ready');
    } else {
      setRequestsState('error');
    }
    if (corrRes.status === 'fulfilled') {
      setMyCorrections(Array.isArray(corrRes.value.data) ? corrRes.value.data : []);
      setCorrectionsState('ready');
    } else {
      setCorrectionsState('error');
    }
    if (balRes.status === 'fulfilled') {
      const rows = Array.isArray(balRes.value.data?.balances) ? balRes.value.data.balances : [];
      // Fail closed: only the signed-in user's own balance rows.
      setBalances(rows.filter((b) => !user?.id || String(b.user_id) === String(user.id)));
      setBalancesState('ready');
    } else {
      setBalances([]);
      setBalancesState('error');
    }
    if (confRes.status === 'fulfilled') {
      const rows = Array.isArray(confRes.value.data?.conflicts)
        ? confRes.value.data.conflicts : [];
      const unresolved = rows.filter((c) => !c.resolved);
      setServerConflicts(unresolved);
      // Prune local conflict copies the manager has acknowledged
      // server-side; rejected (never recorded) stay visible locally.
      const current = offlineRef.current;
      if (current?.conflicts?.length) {
        const openIds = new Set(unresolved.map((c) => c.event_id));
        const kept = current.conflicts.filter(
          (c) => c.sync_result !== 'conflict' || openIds.has(c.event_id)
        );
        if (kept.length !== current.conflicts.length) {
          const next = { ...current, conflicts: kept };
          offlineRef.current = next;
          setOfflineState(next);
          if (businessId && user?.id) {
            savePunchQueueState({ businessId, userId: user.id }, next);
          }
        }
      }
    }
  }, [base, businessId, user?.id, timeZone]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => { setStaffPin(''); setBreakWarn(false); setAttestPrompt(false); }, [selectedLocation?.id]);

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') load(); };
    window.addEventListener('online', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load]);

  // Ticking worked-so-far timer while clocked in.
  useEffect(() => {
    if (!open) return undefined;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [open]);

  const beginBusy = () => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(true);
    return true;
  };
  const endBusy = () => {
    busyRef.current = false;
    setBusy(false);
  };

  // Returns true only on success so forms clear only then.
  const act = async (fn, okKey) => {
    if (!beginBusy()) return false;
    try {
      await fn();
      toast.success(t(okKey));
      await load();
      return true;
    } catch (err) {
      toast.error(apiErrorMessage(err, t('food.timeClock.actionError')));
      return false;
    } finally {
      endBusy();
    }
  };

  const persistOffline = useCallback((next) => {
    offlineRef.current = next;
    setOfflineState(next);
    const saved = Boolean(businessId && user?.id && savePunchQueueState({ businessId, userId: user.id }, next));
    setUnsavedPunch(!saved && Boolean(next.pending?.length));
    return saved;
  }, [businessId, user?.id]);

  useEffect(() => {
    if (!businessId || !user?.id) return;
    if (!offlineRef.current) {
      persistOffline(loadPunchQueueState({ businessId, userId: user.id }));
    }
  }, [businessId, user?.id, persistOffline]);

  const queueOffline = useCallback(async (action, payload) => {
    if (queueingRef.current || !activeScope.current || !businessId || !user?.id) return false;
    queueingRef.current = true;
    try {
    const current = offlineRef.current
      || loadPunchQueueState({ businessId, userId: user?.id });
    const projected = pendingPunchProjection(current, open);
    if ((action === 'clock_in' && projected.clockedIn)
      || (action === 'clock_out' && !projected.clockedIn)
      || (action === 'break_start' && (!projected.clockedIn || projected.onBreak))
      || (action === 'break_end' && (!projected.clockedIn || !projected.onBreak))) return false;
    const { state, event } = await queuePunchEvent(current, {
      businessId, action, payload,
    });
    if (!activeScope.current) {
      // Preserve the signed event only in its originating business/account.
      return savePunchQueueState({businessId,userId:user.id},state);
    }
    const latest = offlineRef.current || current;
    const next = latest === current ? state : {
      ...state,device:latest.device?.device_id===state.device.device_id?latest.device:state.device,
      conflicts:latest.conflicts,pending:[...latest.pending,event],
    };
    const saved = persistOffline(next);
    if (saved) toast.success(t('food.timeClock.offlineQueuedToast'));
    else toast.error(t('food.timeClock.offlineUnsaved'));
    return true; // the in-memory action still changes the local projection
    } finally { queueingRef.current = false; }
  }, [businessId, user?.id, persistOffline, t, open]);

  useEffect(()=>{
    if(!unsavedPunch)return undefined;
    const warn=event=>{event.preventDefault();event.returnValue='';};
    window.addEventListener('beforeunload',warn);
    return ()=>window.removeEventListener('beforeunload',warn);
  },[unsavedPunch]);

  const syncOffline = useCallback(async () => {
    const current = offlineRef.current;
    if (!current?.pending?.length || syncingRef.current || !activeScope.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    syncingRef.current = true;
    setSyncing(true);
    try {
      let state = await ensureDevice(current);
      const reg = await api.post(`${base}/offline-punch/devices`, {
        deviceId: state.device.device_id,
        publicKeyJwk: state.device.public_jwk,
      });
      if (!activeScope.current) return;
      state = markDeviceRegistered(offlineRef.current || state, reg.data?.device);
      persistOffline(state);
      const { data } = await api.post(`${base}/offline-punch/sync`, {
        deviceId: state.device.device_id, events: state.pending,
      });
      if (!activeScope.current) return;
      // Fold only acknowledged event IDs into the latest chain; events added
      // while the registration/sync requests were pending must survive.
      const submitted = new Set(state.pending.map(event => event.event_id));
      const results = (data?.results || []).filter(result => submitted.has(result.event_id));
      persistOffline(applySyncResults(offlineRef.current || state, results, data?.device));
      if ((data?.results || []).some((r) => r.result === 'applied')) {
        toast.success(t('food.timeClock.offlineAppliedToast'));
      }
      if ((data?.results || []).some((r) => r.result === 'conflict')) {
        toast.error(t('food.timeClock.offlineConflictToast'));
      }
      await load();
    } catch (err) {
      // Network failure keeps the queue intact for the next reconnect.
      if (!isNetworkFailure(err)) {
        toast.error(apiErrorMessage(err, t('food.timeClock.actionError')));
      }
    } finally {
      syncingRef.current = false;
      if (activeScope.current) setSyncing(false);
    }
  }, [base, persistOffline, load, t]);

  useEffect(() => {
    const onOnline = () => { syncOffline(); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [syncOffline]);

  useEffect(() => {
    if (offlineState?.pending?.length) syncOffline();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offlineState?.pending?.length]);

  const projection = pendingPunchProjection(offlineState, open);
  const pendingCount = offlineState?.pending?.length || 0;
  const localConflictCount = offlineState?.conflicts?.length || 0;

  const onBreak = Boolean(open && Array.isArray(open.breaks)
    && open.breaks.some((b) => b && !b.ended_at));
  const openBreak = onBreak ? open.breaks.find((b) => b && !b.ended_at) : null;
  const wrongStore = Boolean(open?.location_id != null && selectedLocation?.id != null
    && String(open.location_id) !== String(selectedLocation.id));
  const openStoreName = open?.location_id != null
    ? locations.find((loc) => String(loc.id) === String(open.location_id))?.name
    : null;
  const storeNameOf = (locationId) => (locationId == null
    ? null
    : locations.find((loc) => String(loc.id) === String(locationId))?.name || null);

  // Meal-break attestation at clock-out (unchanged rule): on a
  // qualifying shift the server blocks clock-out (409
  // break_attestation_required) until the worker attests or waives
  // with a reason; Skip hides once the server has required it.
  const [attestPrompt, setAttestPrompt] = useState(false);
  const [attestRequired, setAttestRequired] = useState(false);
  const [attestWaiver, setAttestWaiver] = useState(false);
  const [attestWaiverReason, setAttestWaiverReason] = useState('');
  const effectiveOnBreak = projection.onBreak;
  const openHours = open?.clock_in_at
    ? (Date.now() - new Date(open.clock_in_at).getTime()) / 3600000
    : (projection.since
      ? (Date.now() - new Date(projection.since).getTime()) / 3600000 : 0);

  const punchBreak = async (action) => {
    const payload = open?.id != null ? { entry_id: open.id } : {};
    if (!open || pendingCount > 0 || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      // No server punch yet (queued clock-in): queue behind it so
      // chain order stays the apply order.
      await queueOffline(action === 'start' ? 'break_start' : 'break_end', payload);
      return;
    }
    if (!beginBusy()) return;
    try {
      await api.post(`${base}/time-entries/${open.id}/break`, { action });
      toast.success(t(action === 'start'
        ? 'food.timeClock.breakStarted' : 'food.timeClock.breakEnded'));
      await load();
    } catch (err) {
      if (isNetworkFailure(err)) {
        await queueOffline(action === 'start' ? 'break_start' : 'break_end', payload);
      } else {
        toast.error(apiErrorMessage(err, t('food.timeClock.actionError')));
      }
    } finally {
      endBusy();
    }
  };

  const clockOut = async (breakAttestation) => {
    const offlinePayload = {
      ...(open?.id != null ? { entry_id: open.id } : {}),
      ...(breakAttestation ? { break_attestation: breakAttestation } : {}),
      ...(effectiveOnBreak && breakReason.trim()
        ? { break_clock_out_reason: breakReason.trim() } : {}),
    };
    if (pendingCount > 0 || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      await queueOffline('clock_out', offlinePayload);
      setAttestPrompt(false);
      setBreakWarn(false);
      setBreakReason('');
      return;
    }
    if (!open) {
      await queueOffline('clock_out', offlinePayload);
      setAttestPrompt(false);
      setBreakWarn(false);
      setBreakReason('');
      return;
    }
    if (!beginBusy()) return;
    try {
      const body = {};
      if (breakAttestation) body.breakAttestation = breakAttestation;
      if (onBreak && breakReason.trim()) body.break_clock_out_reason = breakReason.trim();
      const res = await api.post(`${base}/clock-out/${open.id}`, body);
      toast.success(t('food.timeClock.clockedOutOk'));
      const data = res.data || {};
      if (Number(data.meal_break_premium_hours) > 0) {
        toast(t('food.timeClock.attestationPremium'), { icon: 'ℹ️' });
      }
      if (data.break_attestation_disputed) {
        toast(t('food.timeClock.attestationDisputed'), { icon: '⚠️' });
      }
      setAttestPrompt(false);
      setAttestRequired(false);
      setAttestWaiver(false);
      setAttestWaiverReason('');
      setBreakWarn(false);
      setBreakReason('');
      await load();
    } catch (err) {
      if (err?.response?.status === 409
        && (err?.response?.data?.code === 'break_attestation_required'
          || err?.response?.data?.error === 'break_attestation_required')) {
        setAttestPrompt(true);
        setAttestRequired(true);
        toast.error(t('food.timeClock.attestationRequired'));
      } else if (isNetworkFailure(err)) {
        await queueOffline('clock_out', offlinePayload);
        setAttestPrompt(false);
        setBreakWarn(false);
        setBreakReason('');
      } else {
        toast.error(apiErrorMessage(err, t('food.timeClock.actionError')));
      }
    } finally {
      endBusy();
    }
  };

  const onClockOutClick = () => {
    // Break warn first, never a block: confirming continues to the
    // attestation prompt when the shift is long enough to need one.
    if (effectiveOnBreak && !breakWarn) {
      setBreakWarn(true);
      return;
    }
    if (openHours >= 4 && !attestPrompt) {
      setAttestPrompt(true);
      return;
    }
    clockOut(null);
  };

  const confirmBreakClockOut = () => {
    if (openHours >= 4 && !attestPrompt) {
      setBreakWarn(false);
      setAttestPrompt(true);
      return;
    }
    clockOut(null);
  };

  const confirmWaiver = () => {
    if (!attestWaiverReason.trim()) {
      toast.error(t('food.timeClock.attestationWaiverReasonRequired'));
      return;
    }
    clockOut({ mealBreakTaken: false, waived: true, waiverReason: attestWaiverReason.trim() });
  };

  // Punch proof: location is requested only when the selected store
  // requires it, and busy is set before geolocation so a double-tap
  // cannot start a second punch while the prompt is open.
  const clockIn = async () => {
    const offline = pendingCount > 0 || (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (!offline && pinRequired === true && !staffPin.trim()) {
      toast.error(t('food.timeClock.pinRequiredError'));
      return;
    }
    if (!beginBusy()) return;
    let pos = null;
    try {
      if (requestLocation) {
        pos = await new Promise((resolve) => {
          if (!navigator.geolocation) return resolve(null);
          navigator.geolocation.getCurrentPosition(
            (p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
            () => resolve(null),
            { timeout: 5000, maximumAge: 60000 }
          );
        });
      }
      if (!offline && locationRequired && !pos) {
        toast.error(t('food.timeClock.locationRequiredError'));
        return;
      }
      if (offline) {
        // Queued evidence, never a stored PIN: a PIN/geofence store
        // routes this to manager review on sync (D-2345).
        await queueOffline('clock_in', {
          ...(selectedLocation?.id != null ? { location_id: selectedLocation.id } : {}),
          ...(pos || {}),
        });
        setStaffPin('');
        return;
      }
      await api.post(`${base}/clock-in`, {
        source: 'web',
        ...(selectedLocation?.id != null ? { location_id: selectedLocation.id } : {}),
        ...(restaurant?.id != null ? { restaurant_id: restaurant.id } : {}),
        ...(pos || {}),
        ...(showPin && staffPin ? { staff_pin: staffPin } : {}),
      });
      toast.success(t('food.timeClock.clockedInOk'));
      setStaffPin('');
      await load();
    } catch (err) {
      if (isNetworkFailure(err)) {
        await queueOffline('clock_in', {
          ...(selectedLocation?.id != null ? { location_id: selectedLocation.id } : {}),
          ...(pos || {}),
        });
        setStaffPin('');
      } else {
        toast.error(apiErrorMessage(err, t('food.timeClock.actionError')));
      }
    } finally {
      endBusy();
    }
  };

  const pendingCorrectionFor = (entryId) => myCorrections.find(
    (c) => c.entry_id === entryId && c.status === 'pending'
  );

  const openCorrection = (entry) => {
    setCorrectionFor(entry.id);
    setCorrectionForm({
      clock_in_at: toLocalInput(entry.clock_in_at),
      clock_out_at: toLocalInput(entry.clock_out_at),
      reason: '',
    });
  };

  const submitCorrection = async (e) => {
    e.preventDefault();
    if (!correctionForm.reason.trim()) {
      toast.error(t('food.timeClock.correctionInvalid'));
      return;
    }
    const body = { reason: correctionForm.reason.trim() };
    if (correctionForm.clock_in_at) body.clock_in_at = new Date(correctionForm.clock_in_at).toISOString();
    if (correctionForm.clock_out_at) body.clock_out_at = new Date(correctionForm.clock_out_at).toISOString();
    const ok = await act(
      () => api.post(`${base}/time-entries/${correctionFor}/corrections`, body),
      'food.timeClock.correctionSent'
    );
    if (ok) {
      setCorrectionFor(null);
      setCorrectionForm({ clock_in_at: '', clock_out_at: '', reason: '' });
    }
  };

  const submitTimeOff = async (e) => {
    e.preventDefault();
    if (!timeOff.start_date || !timeOff.end_date || timeOff.end_date < timeOff.start_date) {
      toast.error(t('food.timeClock.timeOffInvalid'));
      return;
    }
    const ok = await act(
      () => api.post(`${base}/time-off`, { ...timeOff, restaurant_id: restaurant.id }),
      'food.timeClock.timeOffSent'
    );
    if (ok) setTimeOff((f) => ({ ...f, reason: '' }));
  };

  if (!businessId) return afterSummary;

  const storeToday = todayInTimeZone(timeZone);
  const storeNowTime = (() => {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: timeZone || undefined, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).format(new Date());
    } catch { return '00:00'; }
  })();
  const nextShift = shifts.find((s) => String(s.shift_date).slice(0, 10) > storeToday
    || (String(s.shift_date).slice(0, 10) === storeToday
      && String(s.end_time || '23:59').slice(0, 5) > storeNowTime)) || null;
  const visibleShifts = showAllShifts ? shifts : shifts.slice(0, PAGE_SIZE);
  const visibleEntries = showAllEntries ? entries : entries.slice(0, PAGE_SIZE);
  const visibleRequests = showAllRequests ? requests : requests.slice(0, PAGE_SIZE);
  const balance = balances.find((b) => b.request_type === timeOff.request_type);

  const sectionError = (onRetry) => (
    <p className="fd-card-meta" role="alert">
      {t('food.timeClock.sectionLoadError')}{' '}
      <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={onRetry} data-track="ui.e15af3906a.1">
        {t('food.common.retry')}
      </button>
    </p>
  );
  const showAllButton = (total, shown, toggle) => (total > PAGE_SIZE ? (
    <button type="button" className="fd-btn fd-btn-sm fd-btn-secondary" onClick={toggle} data-track="ui.e15af3906a.2">
      {shown
        ? t('food.employeePortal.shared.showFewer')
        : t('food.employeePortal.shared.showAll', { count: total })}
    </button>
  ) : null);

  return (
    <div className="tc-workspace">
    <section className="fd-card fd-myshift-section tc-clock-card" aria-label={t('food.timeClock.title')}>
      <h3 className="tc-card-heading"><Clock size={22} aria-hidden="true" />{t('food.timeClock.title')}</h3>
      {selectedLocation && (
        <p className="fd-card-meta">
          {t('food.timeClock.storeLabel', { store: selectedLocation.name })}
          {timeZone ? <> · <bdi>{timeZone}</bdi></> : null}
        </p>
      )}

      {clockState === 'loading' && (
        <div aria-busy="true">
          <div className="ep-skeleton" aria-hidden="true" />
          <p className="fd-card-meta" role="status">{t('food.timeClock.checkingStatus')}</p>
        </div>
      )}
      {clockState === 'error' && (
        <div>
          <p className="fd-card-meta" role="alert">{t('food.timeClock.statusLoadError')}</p>
          <button
            type="button"
            className="fd-btn fd-btn-secondary"
            onClick={() => { setClockState('loading'); load(); }} data-track="ui.e15af3906a.3"
          >
            {t('food.common.retry')}
          </button>
        </div>
      )}
      {clockState === 'ready' && (
        <>
          <p className={`tc-clock-status${open ? ' tc-status-active' : projection.clockedIn ? ' tc-status-pending' : ' tc-status-out'}`} role="status" aria-live="polite">
            <span className="tc-status-dot" aria-hidden="true" />
            {open
              ? (onBreak
                ? t('food.timeClock.onBreakSince', { time: fmtTime(openBreak.started_at) })
                : t('food.timeClock.clockedInSince', { time: fmtTime(open.clock_in_at) }))
              : (projection.clockedIn
                ? t('food.timeClock.offlineQueuedClockIn', { time: fmtTime(projection.since) })
                : t('food.timeClock.clockedOut'))}
          </p>
          {unsavedPunch && <p role="alert">{t('food.timeClock.offlineUnsaved')}{' '}
            <button type="button" data-track-private onClick={() => { if (persistOffline(offlineRef.current)) toast.success(t('food.timeClock.offlineQueuedToast')); }}
              className="fd-btn fd-btn-sm fd-btn-secondary">{t('common.retry')}</button>
          </p>}
          {pendingCount > 0 && (
            <p className="fd-card-meta" role="status">
              {t(unsavedPunch ? 'food.timeClock.offlineUnsaved' : 'food.timeClock.offlineQueued', {
                count: pendingCount,
                time: fmtTime(oldestPendingAt(offlineState)),
              })}{' '}
              <button
                type="button"
                className="fd-btn fd-btn-sm fd-btn-secondary"
                disabled={syncing}
                onClick={syncOffline}
                data-track="restaurant_time_offline_sync"
              >
                {syncing ? t('food.timeClock.offlineSyncing') : t('food.timeClock.offlineSyncNow')}
              </button>
            </p>
          )}
          {(serverConflicts.length > 0 || localConflictCount > 0) && (
            <p className="fd-card-meta" role="alert">
              {t('food.timeClock.offlineNeedsReview', {
                count: Math.max(serverConflicts.length, localConflictCount),
              })}
            </p>
          )}
          {open && (
            <p className="fd-card-meta">
              {t('food.timeClock.workedSoFar')}{' '}
              <bdi dir="ltr"><strong>{formatElapsed(workedSoFarMs(open, nowMs))}</strong></bdi>
              {' · '}{t('food.timeClock.workedSoFarNote')}
            </p>
          )}
          {wrongStore && (
            <p className="fd-card-meta" role="alert">
              {t('food.timeClock.wrongStoreWarning', {
                openStore: openStoreName || '',
                selectedStore: selectedLocation?.name || '',
              })}
            </p>
          )}
          {!projection.clockedIn && pinRequired === true && (
            <div className="fd-field tc-pin-field">
              <label htmlFor="tc-staff-pin">{t('food.timeClock.staffPinRequired')}</label>
              <input
                id="tc-staff-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={staffPin}
                maxLength={32}
                onChange={(e) => setStaffPin(e.target.value)}
                placeholder={t('food.timeClock.staffPinPlaceholder')}
              />
              <p className="fd-card-meta">{t('food.timeClock.staffPinWhy')}</p>
            </div>
          )}
          {!projection.clockedIn && pinRequired === undefined && showPin && (
            <div className="fd-field tc-pin-field">
              <label htmlFor="tc-staff-pin">{t('food.timeClock.staffPin')}</label>
              <input
                id="tc-staff-pin"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                value={staffPin}
                maxLength={32}
                onChange={(e) => setStaffPin(e.target.value)}
                placeholder={t('food.timeClock.staffPinPlaceholder')}
              />
            </div>
          )}
          {!projection.clockedIn && locationRequired && (
            <p className="fd-card-meta">{t('food.timeClock.locationWhy')}</p>
          )}
          <div className="fd-row tc-clock-actions">
            {!projection.clockedIn && (
              <button
                type="button"
                className="fd-btn"
                disabled={busy || (pinRequired === true && !staffPin.trim()
                  && typeof navigator !== 'undefined' && navigator.onLine !== false)}
                onClick={clockIn}
                data-track="restaurant_time_clock_in"
              >
                <Clock size={20} aria-hidden="true" />{busy ? t('food.timeClock.working') : t('food.timeClock.clockIn')}
              </button>
            )}
            {projection.clockedIn && !projection.onBreak && (
              <button
                type="button"
                className="fd-btn fd-btn-secondary"
                disabled={busy}
                onClick={() => punchBreak('start')}
                data-track="restaurant_time_break_start"
              >
                {t('food.timeClock.startBreak')}
              </button>
            )}
            {projection.clockedIn && projection.onBreak && (
              <button
                type="button"
                className="fd-btn fd-btn-secondary"
                disabled={busy || breakWarn || attestPrompt}
                onClick={() => punchBreak('end')}
                data-track="restaurant_time_break_end"
              >
                {t('food.timeClock.endBreak')}
              </button>
            )}
            {projection.clockedIn && (
              <button
                type="button"
                className="fd-btn"
                disabled={busy || breakWarn || attestPrompt}
                onClick={onClockOutClick}
                data-track="restaurant_time_clock_out"
              >
                {busy ? t('food.timeClock.working') : t('food.timeClock.clockOut')}
              </button>
            )}
          </div>
          {projection.clockedIn && effectiveOnBreak && breakWarn && (
            <div className="fd-card" role="group" aria-label={t('food.timeClock.breakClockOutTitle')}>
              <p><strong>{t('food.timeClock.breakClockOutTitle')}</strong></p>
              <p className="fd-card-meta">{t('food.timeClock.breakClockOutBody')}</p>
              <div className="fd-field">
                <label htmlFor="tc-break-reason">{t('food.timeClock.breakClockOutReason')}</label>
                <input
                  id="tc-break-reason"
                  type="text"
                  value={breakReason}
                  maxLength={500}
                  onChange={(e) => setBreakReason(e.target.value)}
                  placeholder={t('food.timeClock.breakClockOutReasonPlaceholder')}
                />
              </div>
              <div className="fd-row">
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  disabled={busy}
                  onClick={confirmBreakClockOut}
                  data-track="restaurant_time_break_clock_out_confirm"
                >
                  {t('food.timeClock.breakClockOutConfirm')}
                </button>
                <button
                  type="button"
                  className="fd-btn fd-btn-sm fd-btn-secondary"
                  disabled={busy}
                  onClick={() => setBreakWarn(false)} data-track="ui.e15af3906a.4"
                >
                  {t('food.common.cancel')}
                </button>
              </div>
            </div>
          )}
          {projection.clockedIn && attestPrompt && (
            <div className="fd-card" role="group" aria-label={t('food.timeClock.attestationQuestion')}>
              <p><strong>{t('food.timeClock.attestationQuestion')}</strong></p>
              <div className="fd-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="fd-btn fd-btn-sm"
                  disabled={busy}
                  onClick={() => clockOut({ mealBreakTaken: true })}
                  data-track="restaurant_time_break_attest_taken"
                >
                  {t('food.timeClock.attestationTaken')}
                </button>
                <button
                  type="button"
                  className="fd-btn fd-btn-sm fd-btn-secondary"
                  disabled={busy}
                  onClick={() => setAttestWaiver(true)}
                  data-track="restaurant_time_break_attest_waive"
                >
                  {t('food.timeClock.attestationWaived')}
                </button>
                <button
                  type="button"
                  className="fd-btn fd-btn-sm fd-btn-secondary"
                  disabled={busy}
                  onClick={() => clockOut({ mealBreakTaken: false })}
                  data-track="restaurant_time_break_attest_missed"
                >
                  {t('food.timeClock.attestationMissed')}
                </button>
                <button
                  type="button"
                  className="fd-btn fd-btn-sm fd-btn-secondary"
                  disabled={busy}
                  onClick={() => { setAttestPrompt(false); setAttestWaiver(false); setBreakWarn(false); }}
                  data-track="restaurant_time_break_attest_cancel"
                >
                  {t('food.common.cancel')}
                </button>
                {!attestRequired && (
                  <button
                    type="button"
                    className="fd-btn fd-btn-sm fd-btn-secondary"
                    disabled={busy}
                    onClick={() => clockOut(null)}
                    data-track="restaurant_time_break_attest_skip"
                  >
                    {t('food.timeClock.attestationSkip')}
                  </button>
                )}
              </div>
              {attestWaiver && (
                <div className="fd-field" style={{ marginTop: 8 }}>
                  <label htmlFor="tc-waiver-reason">{t('food.timeClock.attestationWaiverReason')}</label>
                  <input
                    id="tc-waiver-reason"
                    type="text"
                    value={attestWaiverReason}
                    onChange={(e) => setAttestWaiverReason(e.target.value)}
                    placeholder={t('food.timeClock.attestationWaiverReasonPlaceholder')}
                  />
                  <button
                    type="button"
                    className="fd-btn fd-btn-sm"
                    disabled={busy}
                    onClick={confirmWaiver}
                    data-track="restaurant_time_break_attest_waive_confirm"
                  >
                    {t('food.timeClock.attestationConfirmWaiver')}
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

    </section>

    <section className="fd-card fd-myshift-section tc-next-card" aria-label={t('food.timeClock.nextShift')}>
      <h3 className="tc-card-heading"><CalendarDays size={22} aria-hidden="true" />{t('food.timeClock.nextShift')}</h3>
      {shiftsState === 'loading' && <p className="fd-card-meta" role="status">{t('food.common.loading')}</p>}
      {shiftsState === 'error' && sectionError(load)}
      {shiftsState === 'ready' && (nextShift ? (
        <div className="tc-next-shift">
          <strong>{fmtDay(nextShift.shift_date)} · <bdi dir="ltr">{String(nextShift.start_time || '').slice(0, 5)}–{String(nextShift.end_time || '').slice(0, 5)}</bdi></strong>
          <p className="fd-card-meta">
            {[nextShift.role_label || nextShift.role, storeNameOf(nextShift.location_id)].filter(Boolean).join(' · ')}
            {timeZone ? <> · <bdi>{timeZone}</bdi></> : null}
          </p>
        </div>
      ) : <p className="fd-card-meta">{t('food.timeClock.noShifts')}</p>)}

    </section>

    {afterSummary}

    <section className="fd-card fd-myshift-section tc-records-card" aria-label={t('food.timeClock.myShifts')}>
      <h4>{t('food.timeClock.myShifts')}{shiftsState === 'ready' ? ` (${shifts.length})` : ''}</h4>
      {shiftsState === 'ready' && shifts.length > 0 && (
        <>
          <ul className="fd-list">
            {visibleShifts.map((s) => (
              <li key={s.id}>
                {fmtDay(s.shift_date)} ·{' '}
                <bdi dir="ltr">
                  {String(s.start_time || '').slice(0, 5)}–{String(s.end_time || '').slice(0, 5)}
                </bdi>
                {s.role_label || s.role ? ` · ${s.role_label || s.role}` : ''}
                {storeNameOf(s.location_id) ? ` · ${storeNameOf(s.location_id)}` : ''}
              </li>
            ))}
          </ul>
          {showAllButton(shifts.length, showAllShifts, () => setShowAllShifts((v) => !v))}
        </>
      )}

      <h4>{t('food.timeClock.recentPunches')}{clockState === 'ready' ? ` (${entries.length})` : ''}</h4>
      {clockState === 'loading' && <p className="fd-card-meta" role="status">{t('food.common.loading')}</p>}
      {clockState === 'error' && sectionError(load)}
      {clockState === 'ready' && (entries.length === 0
        ? <p className="fd-card-meta">{t('food.timeClock.noPunches')}</p>
        : (
          <>
            <ul className="fd-list">
              {visibleEntries.map((e) => (
                <li key={e.id}>
                  {fmtDay(e.entry_date)} ·{' '}
                  <bdi dir="ltr">
                    {fmtTime(e.clock_in_at)}–{e.clock_out_at ? fmtTime(e.clock_out_at) : '…'}
                  </bdi>
                  {e.hours != null && ` · ${t('food.timeClock.hours', { hours: Number(e.hours).toFixed(2) })}`}
                  {storeNameOf(e.location_id) ? ` · ${storeNameOf(e.location_id)}` : ''}
                  {e.system_closed && (
                    <span className="fd-badge-system-closed">{t('food.timeClock.systemClosed')}</span>
                  )}
                  {correctionsState === 'error' && (
                    <span className="fd-card-meta" role="alert">{t('food.timeClock.sectionLoadError')}</span>
                  )}
                  {e.clock_out_at && correctionsState === 'ready' && !pendingCorrectionFor(e.id) && correctionFor !== e.id && (
                    <button
                      type="button"
                      className="fd-btn fd-btn-secondary tc-inline-btn"
                      disabled={busy}
                      onClick={() => openCorrection(e)}
                      data-track="restaurant_time_correction_request"
                    >
                      {t('food.timeClock.requestCorrection')}
                    </button>
                  )}
                  {pendingCorrectionFor(e.id) && (
                    <span className="fd-card-meta tc-correction-pending">
                      {t('food.timeClock.correctionPending')}
                    </span>
                  )}
                  {correctionFor === e.id && (
                    <form onSubmit={submitCorrection} className="fd-ops-form tc-correction-form" data-track="ui.e15af3906a.5">
                      <div className="fd-row">
                        <div className="fd-field">
                          <label htmlFor={`tc-corr-in-${e.id}`}>{t('food.timeClock.correctionClockIn')}</label>
                          <input
                            id={`tc-corr-in-${e.id}`}
                            type="datetime-local"
                            value={correctionForm.clock_in_at}
                            onChange={(ev) => setCorrectionForm((f) => ({ ...f, clock_in_at: ev.target.value }))}
                          />
                        </div>
                        <div className="fd-field">
                          <label htmlFor={`tc-corr-out-${e.id}`}>{t('food.timeClock.correctionClockOut')}</label>
                          <input
                            id={`tc-corr-out-${e.id}`}
                            type="datetime-local"
                            value={correctionForm.clock_out_at}
                            onChange={(ev) => setCorrectionForm((f) => ({ ...f, clock_out_at: ev.target.value }))}
                          />
                        </div>
                      </div>
                      {timeZone && <p className="fd-card-meta"><bdi>{timeZone}</bdi></p>}
                      <div className="fd-field">
                        <label htmlFor={`tc-corr-reason-${e.id}`}>{t('food.timeClock.correctionReason')}</label>
                        <input
                          id={`tc-corr-reason-${e.id}`}
                          value={correctionForm.reason}
                          maxLength={1000}
                          onChange={(ev) => setCorrectionForm((f) => ({ ...f, reason: ev.target.value }))}
                          required
                        />
                      </div>
                      <div className="fd-row">
                        <button
                          type="submit"
                          className="fd-btn fd-btn-secondary"
                          disabled={busy}
                          data-track="restaurant_time_correction_send"
                        >
                          {t('food.timeClock.sendCorrection')}
                        </button>
                        <button
                          type="button"
                          className="fd-btn fd-btn-secondary"
                          disabled={busy}
                          onClick={() => setCorrectionFor(null)} data-track="ui.e15af3906a.6"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </form>
                  )}
                </li>
              ))}
            </ul>
            {showAllButton(entries.length, showAllEntries, () => setShowAllEntries((v) => !v))}
          </>
        ))}

    </section>

    <section className="fd-card fd-myshift-section tc-timeoff-card" aria-label={t('food.timeClock.timeOff')}>
      <h4>{t('food.timeClock.timeOff')}</h4>
      <form onSubmit={submitTimeOff} className="fd-ops-form" data-track="ui.e15af3906a.7">
        <div className="fd-row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <div className="fd-field">
            <label htmlFor="tc-off-type">{t('food.timeClock.timeOffType')}</label>
            <select
              id="tc-off-type"
              value={timeOff.request_type}
              onChange={(e) => setTimeOff((f) => ({ ...f, request_type: e.target.value }))}
            >
              {TIME_OFF_TYPES.map((type) => (
                <option key={type} value={type}>{t(`food.timeClock.timeOffTypes.${type}`)}</option>
              ))}
            </select>
          </div>
          <div className="fd-field">
            <label htmlFor="tc-off-start">{t('food.timeClock.from')}</label>
            <input
              id="tc-off-start"
              type="date"
              value={timeOff.start_date}
              onChange={(e) => setTimeOff((f) => ({ ...f, start_date: e.target.value }))}
              required
            />
          </div>
          <div className="fd-field">
            <label htmlFor="tc-off-end">{t('food.timeClock.to')}</label>
            <input
              id="tc-off-end"
              type="date"
              value={timeOff.end_date}
              onChange={(e) => setTimeOff((f) => ({ ...f, end_date: e.target.value }))}
              required
            />
          </div>
        </div>
        <div className="fd-field">
          <label htmlFor="tc-off-reason">{t('food.timeClock.reason')}</label>
          <input
            id="tc-off-reason"
            value={timeOff.reason}
            maxLength={2000}
            onChange={(e) => setTimeOff((f) => ({ ...f, reason: e.target.value }))}
          />
        </div>
        {balancesState === 'error' && sectionError(load)}
        {balancesState === 'ready' && balance && (
          <p className="fd-card-meta">
            {t('food.timeClock.balanceRemaining', {
              balance: Number(balance.balance),
              unit: balance.unit === 'hours'
                ? t('food.timeClock.balanceUnitHours') : t('food.timeClock.balanceUnitDays'),
            })}
          </p>
        )}
        <button
          type="submit"
          className="fd-btn fd-btn-secondary"
          disabled={busy}
          data-track="restaurant_time_off_request"
        >
          {t('food.timeClock.requestTimeOff')}
        </button>
      </form>
      <h4>{t('food.timeClock.myRequests')} ({requests.length})</h4>
      {requestsState === 'loading' && <p className="fd-card-meta" role="status">{t('food.common.loading')}</p>}
      {requestsState === 'error' && sectionError(load)}
      {requestsState === 'ready' && (requests.length === 0
        ? <p className="fd-card-meta">{t('food.timeClock.noRequests')}</p>
        : (
          <>
            <ul className="fd-list" aria-label={t('food.timeClock.myRequests')}>
              {visibleRequests.map((r) => (
                <li key={r.id}>
                  {t(`food.timeClock.timeOffTypes.${r.request_type}`)} · {fmtDay(r.start_date)}–{fmtDay(r.end_date)} · {t(`food.timeClock.status.${r.status}`)}
                </li>
              ))}
            </ul>
            {showAllButton(requests.length, showAllRequests, () => setShowAllRequests((v) => !v))}
          </>
        ))}
    </section>
    </div>
  );
}
