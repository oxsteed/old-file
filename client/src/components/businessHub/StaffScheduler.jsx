import React, { useState, useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import { useAuth } from '../../hooks/useAuth';
import toast from 'react-hot-toast';
import { Plus, Trash2, Clock, Users, LogIn, LogOut, Send, CalendarOff, Scale } from 'lucide-react';
import SectionLoadError from '../SectionLoadError';
import ConfirmDialog from '../../admin/lib/ConfirmDialog';
import StaffLaborRulesPanel from './StaffLaborRulesPanel';
import './StaffScheduler.css';
import '../../styles/FoodExperience.css';
import '../../styles/FoodWorkforceExperience.css';

const TABS = ['shifts', 'time', 'timeOff'];

export function StaffScheduler({ businessId, isManager = false, restaurantExperience = false, canViewAll = isManager, canManageSelf = true, canViewPayroll = isManager }) {
  const { t, i18n } = useTranslation();
  const [locations,setLocations]=useState(null);
  const [store,setStore]=useState('');
  const [locationError,setLocationError]=useState(false);
  const [readErrors,setReadErrors]=useState({});
  const markRead=(key,failed)=>setReadErrors(old=>({...old,[key]:failed}));
  const [tab, setTab] = useState('shifts');
  const [shifts, setShifts] = useState([]);
  const [timeEntries, setTimeEntries] = useState([]);
  const [timeOff, setTimeOff] = useState([]);
  // Phase 2: pending punch corrections awaiting a manager decision.
  const [corrections, setCorrections] = useState([]);
  // Portal Phase 2: offline punches that need manager review.
  const [offlineConflicts, setOfflineConflicts] = useState([]);
  // Portal Phase 1: open shift-ledger disputes awaiting a manager.
  const [ledgerDisputes, setLedgerDisputes] = useState([]);
  const [loading, setLoading] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ user_id: '', shift_start: '', shift_end: '', role: '', notes: '' });
  const [editingId, setEditingId] = useState(null);
  // Phase 4 Track A: structured violations block the save and are shown
  // inline on the form; availability warnings ride along with a
  // successful save instead of blocking it.
  const [formViolations, setFormViolations] = useState([]);
  const [saveWarnings, setSaveWarnings] = useState([]);
  // Phase 4 Track A: manager swap-approval queue (target-accepted only).
  const [swapRequests, setSwapRequests] = useState([]);
  const [swapViolations, setSwapViolations] = useState({});
  // Review P1-5-F02: shifts only feed availability when they carry the staff
  // member's user id, so the form requires picking a team member.
  const [staffMembers, setStaffMembers] = useState([]);
  // S-24: the delete confirmation uses the app's ConfirmDialog instead of
  // window.confirm.
  const [deleteTarget, setDeleteTarget] = useState(null);
  // S-04: time-off request form state.
  const [timeOffForm, setTimeOffForm] = useState({ request_type: 'vacation', start_date: '', end_date: '', reason: '' });
  // 293 (G5-9): the delegate the manager names when approving time off,
  // keyed by request id.
  const [delegateByRequest, setDelegateByRequest] = useState({});
  // Phase 4 Track B: PTO balances, copy-week, templates, forecast.
  const [balances, setBalances] = useState([]);
  const [copyForm, setCopyForm] = useState({ source_week_start: '', target_week_start: '' });
  const [copyResult, setCopyResult] = useState(null);
  const [forecast, setForecast] = useState(null);
  const [forecastRange, setForecastRange] = useState({ from: '', to: '' });
  const [templates, setTemplates] = useState([]);
  const [templateForm, setTemplateForm] = useState({ name: '', week_start: '' });
  const [templateTargetWeek, setTemplateTargetWeek] = useState('');
  const [policyForm, setPolicyForm] = useState({ user_id: '', request_type: 'vacation', accrual_amount: '', accrual_unit: 'days', accrual_period: 'monthly', carryover_cap: '', initial_balance: '' });
  const { user } = useAuth();
  // G5-26 (278): per-row swap request form state.
  const [swapForm, setSwapForm] = useState({ shiftId: null, target_user_id: '', note: '' });
  // G5-46 (276): the week grid shows the week containing weekStart
  // (Monday); it renders over the same loaded shift list.
  const [weekStart, setWeekStart] = useState(() => {
    const d = new Date();
    const day = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - day);
    d.setHours(0, 0, 0, 0);
    return d;
  });

  // S-24: stable ids so <label htmlFor> actually associates with its input.
  const staffFieldId = useId();
  const startFieldId = useId();
  const endFieldId = useId();
  const roleFieldId = useId();
  const toTypeFieldId = useId();
  const toStartFieldId = useId();
  const toEndFieldId = useId();
  const toReasonFieldId = useId();

  const loadLocations = async () => {
    setLocationError(false);
    try { const res=await api.get(`/businesses/${businessId}/staff/locations`); if(!Array.isArray(res.data?.locations))throw new Error('invalid locations');setLocations(res.data.locations); } catch {setLocations(null);setLocationError(true);}
  };
  useEffect(()=>{if(restaurantExperience)loadLocations();},[businessId,restaurantExperience]);
  useEffect(() => {
    if (tab === 'shifts') loadShifts();
    else if (tab === 'time') loadTime();
    else if(tab==='timeOff') loadTimeOff();
  }, [businessId, tab, weekStart]);

  useEffect(() => {
    let cancelled = false;
    if (!isManager && !canManageSelf) return undefined;
    api.get(`/businesses/${businessId}/${isManager?'members':'staff/swap-targets'}`)
      .then((res) => {
        if (cancelled) return;
        const members = (res.data?.members || []).filter((m) => m.user_id && (!isManager||m.status === 'active'));
        setStaffMembers(members);
      })
      .catch(() => { if (!cancelled) setStaffMembers([]); });
    return () => { cancelled = true; };
  }, [businessId,isManager,canManageSelf]);

  const staffName = (m) => m.name || [m.first_name, m.last_name].filter(Boolean).join(' ') || m.member_email || m.user_id;

  const shiftRequest=useRef(0);
  const loadShifts = async () => {
    const request=++shiftRequest.current;
    setLoading(true);
    try { const res = await api.get(`/businesses/${businessId}/staff/shifts`,{params:{from:dayKey(weekDays[0]),to:dayKey(weekDays[6])}}); if(request===shiftRequest.current){setShifts(res.data || []); markRead('shifts',false);} }
    catch { if(request===shiftRequest.current){setShifts([]);markRead('shifts',true);toast.error(t('businessHub.staffScheduler.toastLoadShiftsFail'));} }
    finally { if(request===shiftRequest.current)setLoading(false); }
    if(request!==shiftRequest.current)return;
    loadSwaps();
    loadForecast();
    loadTemplates();
  };

  // Phase 4 Track A: the manager approves swaps from this surface. Only
  // target-accepted requests wait on a manager; the rest are not theirs
  // to decide yet.
  const loadSwaps = async () => {
    if (!isManager) { setSwapRequests([]); return; }
    markRead('swaps',false);
    try {
      const res = await api.get(`/businesses/${businessId}/staff/shift-swaps`);
      setSwapRequests((res.data?.requests || []).filter((r) => r.status === 'target_accepted'));
    } catch { markRead('swaps',true); setSwapRequests([]); }
  };

  const decideSwap = async (id, decision) => {
    setSwapViolations((prev) => ({ ...prev, [id]: [] }));
    try {
      await api.post(`/businesses/${businessId}/staff/shift-swaps/${id}/${decision}`, {});
      toast.success(t(decision === 'approve' ? 'businessHub.staffScheduler.swaps.approved' : 'businessHub.staffScheduler.swaps.rejected'));
      loadSwaps();
      loadShifts();
    } catch (err) {
      const data = err?.response?.data || {};
      const violations = data.violations;
      if (err?.response?.status === 409 && Array.isArray(violations) && violations.length) {
        setSwapViolations((prev) => ({ ...prev, [id]: violations }));
        return;
      }
      // G5-R10 (D-1835): approval blocked because the target already holds
      // work overlapping the shift — the conflicting appointments ride the
      // 409, so the manager sees exactly what blocks the swap.
      if (err?.response?.status === 409 && data.code === 'appointment_conflicts' && Array.isArray(data.appointments)) {
        setSwapViolations((prev) => ({ ...prev, [id]: data.appointments.map((a) => ({ code: 'appointment_conflict', params: { service: a.service_name || a.id, start: a.start_time } })) }));
        return;
      }
      if (err?.response?.status === 409 && data.code === 'booking_transfer_required') {
        toast.error(t('bizG56.errors.booking_transfer_required'));
        return;
      }
      if (err?.response?.status === 409 && data.code === 'shift_passed') {
        toast.error(t('businessHub.staffScheduler.swaps.shiftPassed'));
        loadSwaps();
        return;
      }
      toast.error(t(decision === 'approve' ? 'businessHub.staffScheduler.swaps.approveFail' : 'businessHub.staffScheduler.swaps.rejectFail'));
    }
  };

  // Phase 4 Track A: each violation code maps to one static locale key
  // so the message is localized from the code + params, never from
  // English sent by the server. Unknown codes fall back to the key the
  // server sent, then to the code itself.
  const violationText = (v) => {
    const p = v.params || {};
    switch (v.code) {
      case 'shift_overlap': return t('businessHub.staffScheduler.validation.shiftOverlap', p);
      case 'borrow_overlap': return t('businessHub.staffScheduler.validation.borrowOverlap', p);
      case 'time_off_overlap': return t('businessHub.staffScheduler.validation.timeOffOverlap', p);
      case 'availability_outside_window': return t('businessHub.staffScheduler.validation.availabilityOutsideWindow', p);
      case 'appointment_conflict': return t('businessHub.staffScheduler.validation.appointmentConflict', p);
      case 'availability_no_window': return t('businessHub.staffScheduler.validation.availabilityNoWindow', p);
      case 'minor_daily_hours': return t('businessHub.staffScheduler.validation.minorDailyHours', p);
      case 'minor_weekly_hours': return t('businessHub.staffScheduler.validation.minorWeeklyHours', p);
      case 'minor_latest_end': return t('businessHub.staffScheduler.validation.minorLatestEnd', p);
      case 'minor_under16_daily_hours': return p.schoolDay === 'school'
        ? t('businessHub.staffScheduler.validation.minorUnder16DailyHoursSchool', p)
        : t('businessHub.staffScheduler.validation.minorUnder16DailyHoursNonSchool', p);
      case 'minor_under16_weekly_hours': return p.schoolDay === 'school'
        ? t('businessHub.staffScheduler.validation.minorUnder16WeeklyHoursSchool', p)
        : t('businessHub.staffScheduler.validation.minorUnder16WeeklyHoursNonSchool', p);
      case 'minor_under16_window': return t('businessHub.staffScheduler.validation.minorUnder16Window', p);
      default: return v.message_key ? t(v.message_key, p) : v.code;
    }
  };

  const loadTime = async () => {
    setLoading(true);
    try {
      const res = await api.get(`/businesses/${businessId}/staff/time-entries${canViewAll ? '' : '/mine'}`); setTimeEntries(canViewAll ? (res.data || []) : (res.data?.entries || []));markRead('time',false);
      // Phase 2: managers review pending punch corrections on the time tab.
      if (isManager) {
        markRead('corrections',false);markRead('conflicts',false);markRead('disputes',false);
        try {
          const corr = await api.get(`/businesses/${businessId}/staff/time-entry-corrections`, { params: { status: 'pending' } });
          setCorrections(Array.isArray(corr.data) ? corr.data : []);
        } catch { setCorrections([]);markRead('corrections',true); }
        try {
          const conf = await api.get(`/businesses/${businessId}/staff/offline-punch/conflicts`);
          setOfflineConflicts((conf.data?.conflicts || []).filter((c) => !c.resolved));
        } catch { setOfflineConflicts([]);markRead('conflicts',true); }
        try {
          const disp = await api.get(`/businesses/${businessId}/staff/shift-ledger-disputes`, { params: { status: 'open' } });
          setLedgerDisputes(Array.isArray(disp.data?.disputes) ? disp.data.disputes : []);
        } catch { setLedgerDisputes([]);markRead('disputes',true); }
      }
    }
    catch { setTimeEntries([]);markRead('time',true);toast.error(t('businessHub.staffScheduler.toastLoadTimeFail')); }
    finally { setLoading(false); }
  };

  // Phase 2: run the close-of-day check for forgotten punches (same
  // sweep the nightly job runs) and decide a correction request.
  const runCloseStale = async () => {
    try {
      const res = await api.post(`/businesses/${businessId}/staff/time-entries/close-stale`, {});
      toast.success(t('businessHub.staffScheduler.closeStale.done', { count: res.data?.closed?.length ?? 0 }));
      loadTime();
    } catch { toast.error(t('businessHub.staffScheduler.closeStale.fail')); }
  };

  const decideCorrection = async (id, decision) => {
    try {
      await api.post(`/businesses/${businessId}/staff/time-entry-corrections/${id}/decide`, { decision });
      toast.success(t('businessHub.staffScheduler.corrections.decided'));
      loadTime();
    } catch { toast.error(t('businessHub.staffScheduler.corrections.decideFail')); }
  };

  const acknowledgeOfflineConflict = async (eventId) => {
    try {
      await api.post(`/businesses/${businessId}/staff/offline-punch/conflicts/${eventId}/acknowledge`, {});
      toast.success(t('businessHub.staffScheduler.offlineConflicts.acknowledged'));
      loadTime();
    } catch { toast.error(t('businessHub.staffScheduler.offlineConflicts.acknowledgeFail')); }
  };

  const resolveLedgerDispute = async (id, status) => {
    try {
      await api.post(`/businesses/${businessId}/staff/shift-ledger-disputes/${id}/resolve`, { status });
      toast.success(t('businessHub.staffScheduler.shiftLedger.decided'));
      loadTime();
    } catch { toast.error(t('businessHub.staffScheduler.shiftLedger.decideFail')); }
  };

  const exportLedger = async (userId) => {
    try {
      const res = await api.get(`/businesses/${businessId}/staff/shift-ledger/export`, { params: { user_id: userId } });
      const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'shift-ledger-export.json';
      link.click();
      URL.revokeObjectURL(url);
      toast.success(t(res.data?.chain_verification?.valid
        ? 'businessHub.staffScheduler.shiftLedger.exportVerified'
        : 'businessHub.staffScheduler.shiftLedger.exportUnverified'));
    } catch { toast.error(t('businessHub.staffScheduler.shiftLedger.exportFail')); }
  };

  const loadTimeOff = async () => {
    setLoading(true);
    try { const res = await api.get(`/businesses/${businessId}/staff/time-off`); setTimeOff(res.data?.requests || []);markRead('timeOff',false); }
    catch { setTimeOff([]);markRead('timeOff',true);toast.error(t('businessHub.staffScheduler.timeOff.toastLoadFail')); }
    finally { setLoading(false); }
    loadBalances();
  };

  // Phase 4 Track B: PTO balances (own for staff, everyone for a
  // manager), copy-week, templates, and the scheduled-cost forecast.
  const loadBalances = async () => {
    markRead('balances',false);
    try {
      const res = await api.get(`/businesses/${businessId}/staff/time-off/balances`);
      setBalances(res.data?.balances || []);
    } catch { markRead('balances',true); setBalances([]); }
  };

  const balanceFor = (userId, type) => balances.find((b) => String(b.user_id) === String(userId) && b.request_type === type);

  const mondayOf = (iso) => {
    const d = new Date(`${iso}T12:00:00`);
    const offset = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - offset);
    return d.toISOString().slice(0, 10);
  };

  const addDaysIso = (iso, days) => {
    const d = new Date(`${iso}T12:00:00`);
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  };

  const loadForecast = async (from, to) => {
    if (!isManager) return;
    const rangeFrom = from || mondayOf(new Date().toISOString().slice(0, 10));
    const rangeTo = to || addDaysIso(rangeFrom, 6);
    setForecastRange({ from: rangeFrom, to: rangeTo });
    markRead('forecast',false);
    try {
      const res = await api.get(`/businesses/${businessId}/staff/shifts/forecast`, { params: { from: rangeFrom, to: rangeTo } });
      // The forecast must be an object with a per_person array; anything
      // else (e.g. a bare array from a mis-shaped response) would crash
      // the render at forecast.per_person.map, so treat it as no forecast.
      const data = res.data;
      setForecast(data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.per_person) ? data : null);
    } catch { markRead('forecast',true); setForecast(null); }
  };

  const loadTemplates = async () => {
    if (!isManager) return;
    markRead('templates',false);
    try {
      const res = await api.get(`/businesses/${businessId}/staff/shift-templates`);
      setTemplates(res.data?.templates || []);
    } catch { markRead('templates',true); setTemplates([]); }
  };

  const runCopyWeek = async () => {
    if (!copyForm.source_week_start || !copyForm.target_week_start) {
      return toast.error(t('businessHub.staffScheduler.copyWeek.toastWeeksRequired'));
    }
    try {
      const res = await api.post(`/businesses/${businessId}/staff/shifts/copy-week`, { ...copyForm });
      setCopyResult(res.data || null);
      toast.success(t('businessHub.staffScheduler.copyWeek.toastCopied', { count: res.data?.created?.length ?? 0, skipped: res.data?.skipped?.length ?? 0 }));
      loadShifts();
    } catch (err) { toast.error(err?.response?.data?.error || t('businessHub.staffScheduler.copyWeek.toastFail')); }
  };

  const saveTemplate = async () => {
    if (!templateForm.name.trim() || !templateForm.week_start) {
      return toast.error(t('businessHub.staffScheduler.templates.toastNameWeekRequired'));
    }
    try {
      await api.post(`/businesses/${businessId}/staff/shift-templates`, { ...templateForm });
      toast.success(t('businessHub.staffScheduler.templates.toastSaved'));
      setTemplateForm({ name: '', week_start: '' });
      loadTemplates();
    } catch (err) { toast.error(err?.response?.data?.error || t('businessHub.staffScheduler.templates.toastSaveFail')); }
  };

  const applyTemplate = async (id) => {
    if (!templateTargetWeek) return toast.error(t('businessHub.staffScheduler.templates.toastTargetWeekRequired'));
    try {
      const res = await api.post(`/businesses/${businessId}/staff/shift-templates/${id}/apply`, { target_week_start: templateTargetWeek });
      setCopyResult(res.data || null);
      toast.success(t('businessHub.staffScheduler.templates.toastApplied', { count: res.data?.created?.length ?? 0, skipped: res.data?.skipped?.length ?? 0 }));
      loadShifts();
    } catch (err) { toast.error(err?.response?.data?.error || t('businessHub.staffScheduler.templates.toastApplyFail')); }
  };

  const deleteTemplate = async (id) => {
    try {
      await api.delete(`/businesses/${businessId}/staff/shift-templates/${id}`);
      toast.success(t('businessHub.staffScheduler.templates.toastDeleted'));
      loadTemplates();
    } catch { toast.error(t('businessHub.staffScheduler.templates.toastDeleteFail')); }
  };

  const savePolicy = async () => {
    if (!policyForm.user_id || policyForm.accrual_amount === '') {
      return toast.error(t('businessHub.staffScheduler.pto.toastPolicyRequired'));
    }
    try {
      await api.put(`/businesses/${businessId}/staff/members/${policyForm.user_id}/time-off-policy`, {
        request_type: policyForm.request_type,
        accrual_amount: Number(policyForm.accrual_amount),
        accrual_unit: policyForm.accrual_unit,
        accrual_period: policyForm.accrual_period,
        carryover_cap: policyForm.carryover_cap === '' ? null : Number(policyForm.carryover_cap),
        initial_balance: policyForm.initial_balance === '' ? null : Number(policyForm.initial_balance),
      });
      toast.success(t('businessHub.staffScheduler.pto.toastPolicySaved'));
      setPolicyForm({ user_id: '', request_type: 'vacation', accrual_amount: '', accrual_unit: 'days', accrual_period: 'monthly', carryover_cap: '', initial_balance: '' });
      loadBalances();
    } catch (err) { toast.error(err?.response?.data?.error || t('businessHub.staffScheduler.pto.toastPolicyFail')); }
  };

  const grantAccrual = async () => {
    try {
      const res = await api.post(`/businesses/${businessId}/staff/time-off/accrue`, {});
      toast.success(t('businessHub.staffScheduler.pto.toastAccrualGranted', { count: res.data?.grants?.length ?? 0 }));
      loadBalances();
    } catch { toast.error(t('businessHub.staffScheduler.pto.toastAccrualFail')); }
  };

  const formatMoney = (cents, currency) => {
    if (cents == null) return '-';
    try {
      return new Intl.NumberFormat(i18n.language, { style: 'currency', currency: currency || 'USD' }).format(cents / 100);
    } catch { return `${(cents / 100).toFixed(2)}`; }
  };

  const formatBalance = (balance) => {
    if (!balance) return null;
    const amount = Number(balance.balance);
    const unitKey = balance.unit === 'hours' ? 'businessHub.staffScheduler.pto.unitHours' : 'businessHub.staffScheduler.pto.unitDays';
    return t('businessHub.staffScheduler.pto.remaining', { balance: amount, unit: t(unitKey) });
  };

  const saveShift = async () => {
    if (!isManager || (restaurantExperience&&(!locations || (!editingId&&!store)))) return;
    if (!form.user_id) return toast.error(t('businessHub.staffScheduler.toastStaffRequired'));
    if (!form.shift_start || !form.shift_end) return toast.error(t('businessHub.staffScheduler.toastShiftTimesRequired'));
    setFormViolations([]);
    try {
      const res = editingId
        ? await api.put(`/businesses/${businessId}/staff/shifts/${editingId}`, {shift_start:form.shift_start,shift_end:form.shift_end,role:form.role,notes:form.notes})
        : await api.post(`/businesses/${businessId}/staff/shifts`, { ...form, ...(restaurantExperience?{location_id:store}:{}) });
      toast.success(t(editingId ? 'businessHub.staffScheduler.toastShiftUpdated' : 'businessHub.staffScheduler.toastShiftAdded'));
      // Phase 4 Track A: availability warnings do not block the save;
      // they are shown above the shift list until dismissed.
      if (res.data?.warnings?.length) setSaveWarnings(res.data.warnings);
      setShowForm(false); setEditingId(null); setForm({ user_id: '', shift_start: '', shift_end: '', role: '', notes: '' }); loadShifts();
    } catch (err) {
      const violations = err?.response?.data?.violations;
      if (err?.response?.status === 409 && Array.isArray(violations) && violations.length) {
        setFormViolations(violations);
        return;
      }
      toast.error(t('businessHub.staffScheduler.toastShiftSaveFail'));
    }
  };

  // Phase 4 Track A: the same form edits a shift, so update-time
  // conflicts surface inline exactly like create-time ones.
  const startEdit = (s) => {
    setForm({
      user_id: s.user_id || '',
      shift_start: String(s.shift_start || '').slice(0, 16),
      shift_end: String(s.shift_end || '').slice(0, 16),
      role: s.role || '',
      notes: s.notes || '',
    });
    setEditingId(s.id);
    setFormViolations([]);
    setShowForm(true);
  };

  const closeForm = () => {
    setShowForm(false);
    setEditingId(null);
    setFormViolations([]);
  };

  // S-24: deletion goes through ConfirmDialog; the actual delete runs here.
  const confirmDeleteShift = async () => {
    if (!deleteTarget) return;
    try {
      const res = await api.delete(`/businesses/${businessId}/staff/shifts/${deleteTarget}`);
      toast.success(t('businessHub.staffScheduler.toastDeleted'));
      // S-20: cancelling a published shift inside the notice window owes predictability pay.
      if (res.data?.schedule_change?.premium_due) toast(t('businessHub.staffScheduler.labor.premiumToast', { code: res.data.schedule_change.jurisdiction_code }), { icon: '⚠️' });
      loadShifts();
    }
    catch { toast.error(t('common.failed')); }
  };

  // S-04: publish every draft shift so assigned staff are notified.
  // S-20: the response carries native jurisdiction warnings; they are
  // shown below the publish button until dismissed.
  const [ruleWarnings, setRuleWarnings] = useState([]);
  // Finding 51: a publish blocked by a conflict names the blocking
  // violation(s) inline, so the manager can fix the shift and retry.
  const [publishViolations, setPublishViolations] = useState([]);
  const publishDrafts = async () => {
    if (!isManager || !draftCount || (restaurantExperience && !store))return;
    try {
      const res = await api.post(`/businesses/${businessId}/staff/shifts/publish`, {shift_ids:weekShifts.filter(s=>!s.published).map(s=>s.id)});
      toast.success(t('businessHub.staffScheduler.toastPublished', { count: res.data?.published ?? 0 }));
      setRuleWarnings(res.data?.rule_warnings || []);
      setPublishViolations([]);
      loadShifts();
    } catch (err) {
      if (err?.response?.status === 409 && Array.isArray(err.response.data?.violations)) {
        setPublishViolations(err.response.data.violations);
        return;
      }
      toast.error(t('businessHub.staffScheduler.toastPublishFail'));
    }
  };

  const clockIn = async () => {
    try { await api.post(`/businesses/${businessId}/staff/clock-in`); toast.success(t('businessHub.staffScheduler.toastClockedIn')); loadTime(); }
    catch (err) { toast.error(err?.response?.data?.error || t('businessHub.staffScheduler.toastClockInFail')); }
  };

  const clockOut = async (id) => {
    try { await api.post(`/businesses/${businessId}/staff/clock-out/${id}`); toast.success(t('businessHub.staffScheduler.toastClockedOut')); loadTime(); }
    catch (err) {
      // Item 63: a manager closing their own qualifying punch without
      // an attestation gets a 409; they cannot attest for someone else,
      // so the scheduler only surfaces it and the worker attests from
      // the time clock.
      if (err?.response?.status === 409
        && (err?.response?.data?.code === 'break_attestation_required'
          || err?.response?.data?.error === 'break_attestation_required')) {
        toast.error(t('businessHub.staffScheduler.toastAttestationRequired'));
        return;
      }
      toast.error(t('businessHub.staffScheduler.toastClockOutFail'));
    }
  };

  // S-04: time-off request lifecycle.
  const requestTimeOff = async () => {
    if (!timeOffForm.start_date || !timeOffForm.end_date) return toast.error(t('businessHub.staffScheduler.timeOff.toastDatesRequired'));
    try {
      const res = await api.post(`/businesses/${businessId}/staff/time-off`, { ...timeOffForm });
      const conflicts = res.data?.conflicts?.length || 0;
      toast.success(
        conflicts > 0
          ? t('businessHub.staffScheduler.timeOff.toastRequestedWithConflicts', { count: conflicts })
          : t('businessHub.staffScheduler.timeOff.toastRequested')
      );
      setTimeOffForm({ request_type: 'vacation', start_date: '', end_date: '', reason: '' });
      loadTimeOff();
    } catch (err) {
      if (err?.response?.status === 409 && err?.response?.data?.code === 'insufficient_pto_balance') {
        toast.error(t('businessHub.staffScheduler.pto.toastInsufficient', { balance: err.response.data.balance, required: err.response.data.required }));
        return;
      }
      toast.error(err?.response?.data?.error || t('businessHub.staffScheduler.timeOff.toastRequestFail'));
    }
  };

  const decideTimeOff = async (id, decision) => {
    try {
      // 293 (G5-9): approving with open work needs a delegate; the
      // manager picks one per request, and the server records the cover.
      const body = { decision };
      if (decision === 'approved' && delegateByRequest[id]) body.delegate_id = delegateByRequest[id];
      await api.post(`/businesses/${businessId}/staff/time-off/${id}/decide`, body);
      toast.success(t('businessHub.staffScheduler.timeOff.toastDecided')); loadTimeOff();
    }
    catch (err) {
      if (err?.response?.status === 409 && err?.response?.data?.code === 'insufficient_pto_balance') {
        toast.error(t('businessHub.staffScheduler.pto.toastInsufficient', { balance: err.response.data.balance, required: err.response.data.required }));
        return;
      }
      if (err?.response?.status === 409 && err?.response?.data?.code === 'delegate_required') {
        toast.error(t('businessHub.staffScheduler.timeOff.toastDelegateRequired', { tasks: err.response.data.open_tasks ?? 0, visits: err.response.data.visits ?? 0 }));
        return;
      }
      toast.error(t('businessHub.staffScheduler.timeOff.toastDecideFail'));
    }
  };

  const cancelTimeOff = async (id) => {
    try { await api.post(`/businesses/${businessId}/staff/time-off/${id}/cancel`, {}); toast.success(t('businessHub.staffScheduler.timeOff.toastCancelled')); loadTimeOff(); }
    catch { toast.error(t('businessHub.staffScheduler.timeOff.toastCancelFail')); }
  };

  const formatDuration = (hours) => {
    if (!hours) return '-';
    const h = Math.floor(hours);
    const m = Math.round((hours - h) * 60);
    return `${h}h ${m}m`;
  };

  // G5-46 (276): the seven days of the grid week, and the loaded shifts
  // grouped by their shift date (shift_start carries the date as text).
  const weekDays = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart);
    d.setDate(d.getDate() + i);
    return d;
  });
  const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const weekShifts=shifts.filter(s=>String(s.shift_date||s.shift_start||'').slice(0,10)>=dayKey(weekDays[0])&&String(s.shift_date||s.shift_start||'').slice(0,10)<=dayKey(weekDays[6])&&(!store||String(s.location_id)===String(store)));
  const shiftsByDay = weekShifts.reduce((acc, s) => {
    const key = String(s.shift_start || '').slice(0, 10);
    if (!key) return acc;
    (acc[key] = acc[key] || []).push(s);
    return acc;
  }, {});
  const shiftWeekDay = (d) => d.toLocaleDateString(i18n.language, { weekday: 'short' });
  const resetWeek = () => {
    const d = new Date();
    const day = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - day);
    d.setHours(0, 0, 0, 0);
    return d;
  };

  // G5-26 (278): post a swap request for one shift to the existing
  // endpoint; the target accepts, then a manager approves.
  const requestSwap = async (shift) => {
    if (!swapForm.target_user_id) {
      toast.error(t('businessHub.staffScheduler.swaps.targetRequired'));
      return;
    }
    try {
      await api.post(`/businesses/${businessId}/staff/shifts/${shift.id}/swap-requests`, {
        target_user_id: swapForm.target_user_id,
        note: swapForm.note || undefined,
      });
      toast.success(t('businessHub.staffScheduler.swaps.requested'));
      setSwapForm({ shiftId: null, target_user_id: '', note: '' });
    } catch {
      toast.error(t('businessHub.staffScheduler.swaps.requestFail'));
    }
  };

  const draftCount = weekShifts.filter((s) => !s.published).length;
  const tabDefs = [
    ['shifts', t('businessHub.staffScheduler.tabs.shifts'), <Users size={14} />],
    ['time', t('businessHub.staffScheduler.tabs.timeEntries'), <Clock size={14} />],
    ['timeOff', t('businessHub.staffScheduler.tabs.timeOff'), <CalendarOff size={14} />],
    ...(canViewPayroll && isManager ? [['labor', t('businessHub.staffScheduler.tabs.labor'), <Scale size={14} />]] : []),
  ];
  const activeTabIndex = Math.max(0, tabDefs.findIndex(([id]) => id === tab));

  // S-24: arrow-key navigation across tabs per the WAI-ARIA tab pattern.
  const onTabKeyDown = (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const dir = (e.key === 'ArrowRight' ? 1 : -1) * (getComputedStyle(e.currentTarget).direction==='rtl'?-1:1);
    const next = tabDefs[(activeTabIndex + dir + tabDefs.length) % tabDefs.length][0];
    setTab(next);
    document.getElementById(`staff-sched-tab-${next}`)?.focus();
  };

  const fmtDate = (v) => { try { return new Date(v).toLocaleDateString(i18n.language); } catch { return String(v).slice(0, 10); } };

  return (
    <div className={restaurantExperience ? 'food-experience food-experience--workforce food-restaurant-scheduler' : undefined} style={{ padding: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 600 }}>{t('businessHub.staffScheduler.title')}</h3>
          <p style={{ margin: '0.25rem 0 0', color: 'var(--muted-text)', fontSize: '0.875rem' }}>{t('businessHub.staffScheduler.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem' }}>
          {canManageSelf && (restaurantExperience ?
            <a className="food-button food-button--secondary staff-sched-restaurant-secondary" href={locations?.find(l=>String(l.id)===String(store)) ? `/restaurants/${locations.find(l=>String(l.id)===String(store)).restaurant_id}/portal?store=${encodeURIComponent(store)}` : undefined} aria-disabled={!store||!locations?.some(l=>String(l.id)===String(store))} data-track="ui.34ed3b0a4c.1">{t('businessHub.people.employeePortal')}</a> : <button className={restaurantExperience ? 'food-button food-button--secondary staff-sched-restaurant-secondary' : undefined} onClick={clockIn} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#10b981', color: '#fff', border: 'none', borderRadius: '0.5rem', padding: '0.6rem 1rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.875rem' }} data-track="ui.34ed3b0a4c.1">
            <LogIn size={14} /> {t('businessHub.staffScheduler.clockIn')}
          </button>)}

          {tab === 'shifts' && isManager && <button disabled={loading || (restaurantExperience&&(!locations||!store))} className={restaurantExperience ? (draftCount > 0 ? 'food-button food-button--secondary staff-sched-restaurant-secondary' : 'food-button food-button--primary staff-sched-restaurant-primary') : undefined} onClick={() => setShowForm(true)} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#f97316', color: '#fff', border: 'none', borderRadius: '0.5rem', padding: '0.6rem 1rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.875rem' }} data-track="ui.34ed3b0a4c.2">
            <Plus size={14} /> {t('businessHub.staffScheduler.addShift')}
          </button>}
          {tab === 'shifts' && isManager && draftCount > 0 && (!restaurantExperience||Boolean(store)) && (
            <button className={restaurantExperience ? 'food-button food-button--primary staff-sched-restaurant-primary' : undefined} disabled={loading || readErrors.shifts} onClick={publishDrafts} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: '#0ea5e9', color: '#fff', border: 'none', borderRadius: '0.5rem', padding: '0.6rem 1rem', cursor: 'pointer', fontWeight: 600, fontSize: '0.875rem' }} data-track="ui.34ed3b0a4c.8">
              <Send size={14} /> {t('businessHub.staffScheduler.publishDrafts', { count: draftCount })}
            </button>
          )}
        </div>
      </div>

      {restaurantExperience && <div className="staff-sched-form-row">
        <label>{t('businessHub.people.store')} <select className="staff-sched-field-input" value={store} onChange={e=>{setStore(e.target.value);closeForm();}} disabled={!locations}>
          <option value="">{t('businessHub.people.allStores')}</option>
          {(locations||[]).map(l=><option key={l.id} value={l.id}>{l.name}</option>)}
        </select></label>
        {locationError&&<SectionLoadError compact onRetry={loadLocations}/>}
        {!store&&<p role="status">{t('businessHub.people.selectStore')}</p>}
      </div>}
      {Object.values(readErrors).some(Boolean)&&<SectionLoadError compact onRetry={()=>{if(tab==='shifts')loadShifts();else if(tab==='time')loadTime();else if(tab==='timeOff')loadTimeOff();}}/>}
      {/* S-20: jurisdiction warnings from the last publish. */}
      {ruleWarnings.length > 0 && (
        <div role="alert" style={{ marginBottom: '1rem', padding: '0.75rem 1rem', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '0.5rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
            <strong style={{ fontSize: '0.875rem' }}>{t('businessHub.staffScheduler.ruleWarningsTitle', { count: ruleWarnings.length })}</strong>
            <button type="button" onClick={() => setRuleWarnings([])} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '0.875rem' }} aria-label={t('common.dismiss')} data-track="ui.34ed3b0a4c.13">
              ✕
            </button>
          </div>
          <ul style={{ margin: 0, paddingInlineStart: '1.25rem', fontSize: '0.8125rem' }}>
            {ruleWarnings.map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Finding 51: the publish was blocked by a conflict. The
          blocking violation(s) stay on screen until fixed; nothing
          was published. */}
      {publishViolations.length > 0 && (
        <div role="alert" className="staff-sched-error-banner">
          <div className="staff-sched-banner-head">
            <strong className="staff-sched-text-sm">{t('businessHub.staffScheduler.validation.title')}</strong>
            <button type="button" onClick={() => setPublishViolations([])} className="staff-sched-dismiss-btn" aria-label={t('common.dismiss')} data-track="ui.34ed3b0a4c.28">
              ✕
            </button>
          </div>
          <ul className="staff-sched-error-list">
            {publishViolations.map((v, i) => (
              <li key={i}>{violationText(v)}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Phase 4 Track A: availability warnings from a saved shift. The
          save went through; these are notes for the manager, not errors. */}
      {saveWarnings.length > 0 && (
        <div role="status" className="staff-sched-warnings-banner">
          <div className="staff-sched-banner-head">
            <strong className="staff-sched-text-sm">{t('businessHub.staffScheduler.validation.warningsTitle')}</strong>
            <button type="button" onClick={() => setSaveWarnings([])} className="staff-sched-dismiss-btn" aria-label={t('common.dismiss')} data-track="ui.34ed3b0a4c.20">
              ✕
            </button>
          </div>
          <ul className="staff-sched-list">
            {saveWarnings.map((w, i) => (
              <li key={i}>{violationText(w)}</li>
            ))}
          </ul>
        </div>
      )}

      {/* S-24: real tab semantics — tablist/tab/tabpanel with aria-selected. */}
      <div role="tablist" aria-label={t('businessHub.staffScheduler.title')} onKeyDown={onTabKeyDown} style={{ display: 'flex', borderBottom: '1px solid var(--border-color)', marginBottom: '1.5rem' }}>
        {tabDefs.map(([id, label, icon]) => (
          <button
            key={id}
            id={`staff-sched-tab-${id}`}
            role="tab"
            aria-selected={tab === id}
            aria-controls={`staff-sched-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.75rem 1.25rem', border: 'none', background: 'transparent', cursor: 'pointer', color: tab === id ? '#f97316' : 'var(--muted-text)', borderBottom: tab === id ? '2px solid #f97316' : '2px solid transparent', fontWeight: tab === id ? 600 : 400, fontSize: '0.875rem' }}
            data-track="ui.34ed3b0a4c.3"
          >
            {icon} {label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`staff-sched-panel-${tab}`} aria-labelledby={`staff-sched-tab-${tab}`}>
      {showForm && tab === 'shifts' && (
        <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '0.75rem', padding: '1.25rem', marginBottom: '1.5rem' }}>
          <h4 className="staff-sched-section-title">{t(editingId ? 'businessHub.staffScheduler.editShift' : 'businessHub.staffScheduler.newShift')}</h4>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
            <div style={{ gridColumn: '1 / -1' }}>
              <label htmlFor={staffFieldId} style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.fields.staff')}</label>
              <select id={staffFieldId} disabled={Boolean(editingId)} value={form.user_id} onChange={e => setForm(f => ({ ...f, user_id: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }}>
                <option value="">{t('businessHub.staffScheduler.fields.staffPlaceholder')}</option>
                {staffMembers.map(m => (
                  <option key={m.user_id} value={m.user_id}>{staffName(m)}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor={startFieldId} style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.fields.start')}</label>
              <input id={startFieldId} type="datetime-local" value={form.shift_start} onChange={e => setForm(f => ({ ...f, shift_start: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }} />
            </div>
            <div>
              <label htmlFor={endFieldId} style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.fields.end')}</label>
              <input id={endFieldId} type="datetime-local" value={form.shift_end} onChange={e => setForm(f => ({ ...f, shift_end: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }} />
            </div>
            <div>
              <label htmlFor={roleFieldId} style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.fields.role')}</label>
              <input id={roleFieldId} type="text" value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }} />
            </div>
          </div>
          {/* Phase 4 Track A: blocking conflicts stay on the form until fixed. */}
          {formViolations.length > 0 && (
            <div role="alert" className="staff-sched-error-banner">
              <strong className="staff-sched-text-sm">{t('businessHub.staffScheduler.validation.title')}</strong>
              <ul className="staff-sched-error-list">
                {formViolations.map((v, i) => (
                  <li key={i}>{violationText(v)}</li>
                ))}
              </ul>
            </div>
          )}
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: '1rem' }}>
            <button onClick={closeForm} className="staff-sched-btn-cancel" data-track="ui.34ed3b0a4c.4">{t('common.cancel')}</button>
            <button onClick={saveShift} style={{ padding: '0.5rem 1rem', background: '#f97316', color: '#fff', border: 'none', borderRadius: '0.5rem', cursor: 'pointer', fontWeight: 600 }} data-track="ui.34ed3b0a4c.5">{t('common.save')}</button>
          </div>
        </div>
      )}

      {loading ? <p style={{ color: 'var(--muted-text)' }}>{t('common.loading')}</p> : tab === 'shifts' ? (
        <>
          {/* G5-46 (276): week grid over the same loaded shift list. */}
          <div className="staff-sched-card">
            <div className="staff-sched-week-head">
              <h4 className="staff-sched-section-title">{t('businessHub.staffScheduler.weekGrid.title')}</h4>
              <span className="staff-sched-text-muted">{t('businessHub.staffScheduler.weekGrid.weekOf', { date: fmtDate(weekStart) })}</span>
              <div className="staff-sched-actions-row">
                <button type="button" onClick={() => setWeekStart((w) => { const d = new Date(w); d.setDate(d.getDate() - 7); return d; })} className="staff-sched-btn-cancel" data-track="ui.34ed3b0a4c.29">{t('businessHub.staffScheduler.weekGrid.prevWeek')}</button>
                <button type="button" onClick={() => setWeekStart(resetWeek)} className="staff-sched-btn-cancel" data-track="ui.34ed3b0a4c.30">{t('businessHub.staffScheduler.weekGrid.thisWeek')}</button>
                <button type="button" onClick={() => setWeekStart((w) => { const d = new Date(w); d.setDate(d.getDate() + 7); return d; })} className="staff-sched-btn-cancel" data-track="ui.34ed3b0a4c.31">{t('businessHub.staffScheduler.weekGrid.nextWeek')}</button>
              </div>
            </div>
            <div className="staff-sched-week-scroll">
              <div className="staff-sched-week-grid">
                {weekDays.map((d) => {
                  const dayShifts = shiftsByDay[dayKey(d)] || [];
                  return (
                    <div key={dayKey(d)} className="staff-sched-week-day">
                      <div className="staff-sched-week-day-head">{shiftWeekDay(d)} · {fmtDate(d)}</div>
                      {dayShifts.length === 0 ? <p className="staff-sched-empty-note">{t('businessHub.staffScheduler.weekGrid.noShifts')}</p> : dayShifts.map((s) => (
                        <div key={s.id} className="staff-sched-week-shift">
                          <span className="staff-sched-bold">{s.user_name || t('businessHub.staffScheduler.unassigned')}</span>
                          <span className="staff-sched-text-muted">{String(s.shift_start || '').slice(11, 16)} – {String(s.shift_end || '').slice(11, 16)}{s.role ? ` · ${s.role}` : ''}</span>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
          {/* Phase 4 Track A: swaps the target already accepted, waiting on
              a manager. A validation failure stays on the request inline;
              the swap stays pending so it can be approved once fixed. */}
          {isManager && swapRequests.length > 0 && (
            <div className="staff-sched-card">
              <h4 className="staff-sched-section-title">{t('businessHub.staffScheduler.swaps.title')}</h4>
              {swapRequests.map((r) => {
                const requester = staffMembers.find((m) => String(m.user_id) === String(r.requester_user_id));
                const target = staffMembers.find((m) => String(m.user_id) === String(r.target_user_id));
                const violations = swapViolations[r.id] || [];
                return (
                  <div key={r.id} className="staff-sched-swap-row">
                    <div className="staff-sched-flex-1">
                      <div className="staff-sched-bold">
                        {fmtDate(r.shift_date)} · {String(r.start_time || '').slice(0, 5)} – {String(r.end_time || '').slice(0, 5)}{r.role_label ? ` · ${r.role_label}` : ''}
                      </div>
                      <div className="staff-sched-text-muted">
                        {t('businessHub.staffScheduler.swaps.requestedBy', { name: requester ? staffName(requester) : '' })} · {t('businessHub.staffScheduler.swaps.offeredTo', { name: target ? staffName(target) : '' })}
                      </div>
                      {violations.length > 0 && (
                        <div role="alert" className="staff-sched-inline-alert">
                          <strong>{t('businessHub.staffScheduler.validation.title')}</strong>
                          <ul className="staff-sched-inline-alert-list">
                            {violations.map((v, i) => (
                              <li key={i}>{violationText(v)}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                    {/* G6 finding 9: no self-review. The server 403s a
                        decider who requested the swap or is its target,
                        so do not offer the decision on your own swap. */}
                    {String(r.requester_user_id) !== String(user?.id) && String(r.target_user_id) !== String(user?.id) && (
                      <div className="staff-sched-actions-row">
                        <button onClick={() => decideSwap(r.id, 'approve')} className="staff-sched-btn-approve" data-track="ui.34ed3b0a4c.18">{t('businessHub.staffScheduler.swaps.approve')}</button>
                        <button onClick={() => decideSwap(r.id, 'reject')} className="staff-sched-btn-reject" data-track="ui.34ed3b0a4c.19">{t('businessHub.staffScheduler.swaps.reject')}</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          {isManager&&<details className="staff-sched-card"><summary>{t('businessHub.people.planningTools')}</summary>          {/* Phase 4 Track B: scheduled-cost forecast over draft shifts,
              copy-week, and shift templates (manager only). The forecast
              is a projection, not pay. */}
          {isManager && (
            <div className="staff-sched-card">
              <h4 className="staff-sched-section-title">{t('businessHub.staffScheduler.forecast.title')}</h4>
              <div className="staff-sched-form-row">
                <div>
                  <label htmlFor="forecast-from" className="staff-sched-field-label">{t('businessHub.staffScheduler.forecast.from')}</label>
                  <input id="forecast-from" type="date" value={forecastRange.from} onChange={(e) => setForecastRange((f) => ({ ...f, from: e.target.value }))} className="staff-sched-field-input" />
                </div>
                <div>
                  <label htmlFor="forecast-to" className="staff-sched-field-label">{t('businessHub.staffScheduler.forecast.to')}</label>
                  <input id="forecast-to" type="date" value={forecastRange.to} onChange={(e) => setForecastRange((f) => ({ ...f, to: e.target.value }))} className="staff-sched-field-input" />
                </div>
                <button onClick={() => loadForecast(forecastRange.from, forecastRange.to)} className="staff-sched-btn-blue" data-track="ui.34ed3b0a4c.21">{t('businessHub.staffScheduler.forecast.refresh')}</button>
              </div>
              {!forecast && readErrors.forecast ? null : !forecast ? <p className="staff-sched-empty-note">{t('businessHub.staffScheduler.forecast.empty')}</p> : (
                <div>
                  <p className="staff-sched-para">
                    {t('businessHub.staffScheduler.forecast.totals', { hours: forecast.total_hours, overtime: forecast.total_overtime_hours, cost: formatMoney(forecast.total_cost_cents, forecast.currency_code) })}
                  </p>
                  {forecast.missing_wage_user_ids?.length > 0 && (
                    <p className="staff-sched-para-warn">{t('businessHub.staffScheduler.forecast.missingWage', { count: forecast.missing_wage_user_ids.length })}</p>
                  )}
                  {forecast.per_person.map((p) => (
                    <div key={p.user_id} className="staff-sched-forecast-row">
                      <span className="staff-sched-row-title">{p.user_name || p.user_id}</span>
                      <span>{t('businessHub.staffScheduler.forecast.hours', { hours: p.hours })}</span>
                      {/* BT-2: the server nulls per-person cost without payroll.view;
                          hide the column instead of rendering $0. */}
                      {!forecast.pay_restricted && <span>{formatMoney(p.cost_cents, forecast.currency_code)}</span>}
                      {p.projected_overtime && <span className="staff-sched-overtime-flag">{t('businessHub.staffScheduler.forecast.overtimeFlag', { hours: p.overtime_hours })}</span>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {isManager && (
            <div className="staff-sched-card">
              <h4 className="staff-sched-section-title">{t('businessHub.staffScheduler.copyWeek.title')}</h4>
              <div className="staff-sched-form-row-flush">
                <div>
                  <label htmlFor="copy-source" className="staff-sched-field-label">{t('businessHub.staffScheduler.copyWeek.sourceWeek')}</label>
                  <input id="copy-source" type="date" value={copyForm.source_week_start} onChange={(e) => setCopyForm((f) => ({ ...f, source_week_start: e.target.value }))} className="staff-sched-field-input" />
                </div>
                <div>
                  <label htmlFor="copy-target" className="staff-sched-field-label">{t('businessHub.staffScheduler.copyWeek.targetWeek')}</label>
                  <input id="copy-target" type="date" value={copyForm.target_week_start} onChange={(e) => setCopyForm((f) => ({ ...f, target_week_start: e.target.value }))} className="staff-sched-field-input" />
                </div>
                <button onClick={runCopyWeek} className="staff-sched-btn-orange" data-track="ui.34ed3b0a4c.22">{t('businessHub.staffScheduler.copyWeek.copy')}</button>
              </div>
              <p className="staff-sched-hint">{t('businessHub.staffScheduler.copyWeek.hint')}</p>
              {copyResult && (
                <div className="staff-sched-margin-top">
                  <p className="staff-sched-subhead">
                    {t('businessHub.staffScheduler.copyWeek.result', { created: copyResult.created?.length ?? 0, skipped: copyResult.skipped?.length ?? 0 })}
                  </p>
                  {(copyResult.skipped || []).length > 0 && (
                    <ul className="staff-sched-list">
                      {copyResult.skipped.map((s, i) => {
                        const member = staffMembers.find((m) => String(m.user_id) === String(s.user_id));
                        return (
                          <li key={i}>
                            {member ? staffName(member) : s.user_id} · {s.shift_date} {s.start_time}–{s.end_time}
                            {(s.violations || []).map((v, j) => <span key={j}> · {violationText(v)}</span>)}
                            {s.reason === 'out_of_scope' && <span> · {t('businessHub.staffScheduler.copyWeek.outOfScope')}</span>}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
          {isManager && (
            <div className="staff-sched-card">
              <h4 className="staff-sched-section-title">{t('businessHub.staffScheduler.templates.title')}</h4>
              <div className="staff-sched-form-row">
                <div>
                  <label htmlFor="template-name" className="staff-sched-field-label">{t('businessHub.staffScheduler.templates.name')}</label>
                  <input id="template-name" type="text" value={templateForm.name} onChange={(e) => setTemplateForm((f) => ({ ...f, name: e.target.value }))} className="staff-sched-field-input" />
                </div>
                <div>
                  <label htmlFor="template-week" className="staff-sched-field-label">{t('businessHub.staffScheduler.templates.week')}</label>
                  <input id="template-week" type="date" value={templateForm.week_start} onChange={(e) => setTemplateForm((f) => ({ ...f, week_start: e.target.value }))} className="staff-sched-field-input" />
                </div>
                <button onClick={saveTemplate} className="staff-sched-btn-orange" data-track="ui.34ed3b0a4c.23">{t('businessHub.staffScheduler.templates.save')}</button>
                <div>
                  <label htmlFor="template-target" className="staff-sched-field-label">{t('businessHub.staffScheduler.templates.applyWeek')}</label>
                  <input id="template-target" type="date" value={templateTargetWeek} onChange={(e) => setTemplateTargetWeek(e.target.value)} className="staff-sched-field-input" />
                </div>
              </div>
              {templates.length === 0 && !readErrors.templates ? <p className="staff-sched-empty-note">{t('businessHub.staffScheduler.templates.empty')}</p> : templates.map((tpl) => (
                <div key={tpl.id} className="staff-sched-template-row">
                  <span className="staff-sched-row-title">{tpl.name} · {t('businessHub.staffScheduler.templates.shiftCount', { count: tpl.shift_count })}</span>
                  <button onClick={() => applyTemplate(tpl.id)} className="staff-sched-btn-approve" data-track="ui.34ed3b0a4c.24">{t('businessHub.staffScheduler.templates.apply')}</button>
                  <button onClick={() => deleteTemplate(tpl.id)} className="staff-sched-btn-delete-sm" data-track="ui.34ed3b0a4c.25">{t('common.delete')}</button>
                </div>
              ))}
            </div>
          )}
</details>}
          {weekShifts.length === 0 && !readErrors.shifts ? <div className="staff-sched-empty-state"><Users size={48} className="staff-sched-empty-icon" /><p>{t('businessHub.staffScheduler.emptyShifts')}</p></div>
        : weekShifts.map(s => {
          // G5-26 (278): a manager may request a swap for any shift; a
          // member only for their own. The server enforces the same rule.
          const canSwap = canManageSelf && (isManager || String(s.user_id) === String(user?.id));
          const swapOpen = swapForm.shiftId === s.id;
          return (
          <div key={s.id} className="staff-sched-shift-row">
            <div className="staff-sched-shift-row-main">
              <div className="staff-sched-flex-1">
                <div className="staff-sched-shift-row-title">
                  {s.user_name || t('businessHub.staffScheduler.unassigned')}{s.role && ` · ${s.role}`}
                  {!s.published && <span className="staff-sched-draft-badge">{t('businessHub.staffScheduler.draftBadge')}</span>}
                </div>
                <div className="staff-sched-shift-row-sub">{new Date(s.shift_start).toLocaleString(i18n.language)} – {new Date(s.shift_end).toLocaleString(i18n.language)}</div>
              </div>
              {isManager && <button onClick={() => startEdit(s)} aria-label={t('businessHub.staffScheduler.editShiftLabel', { name: s.user_name || '' })} className="staff-sched-btn-edit-sm" data-track="ui.34ed3b0a4c.17">{t('common.edit')}</button>}
              {isManager && <button onClick={() => setDeleteTarget(s.id)} aria-label={t('businessHub.staffScheduler.deleteShiftLabel')} className="staff-sched-delete-btn" data-track="ui.34ed3b0a4c.6"><Trash2 size={14} /></button>}
            </div>
            {canSwap && (
              <div className="staff-sched-swap-form">
                {swapOpen ? (
                  <>
                    <label className="staff-sched-field-label" htmlFor={`swap-target-${s.id}`}>{t('businessHub.staffScheduler.swaps.target')}</label>
                    <select id={`swap-target-${s.id}`} value={swapForm.target_user_id} onChange={(e) => setSwapForm((f) => ({ ...f, target_user_id: e.target.value }))} className="staff-sched-field-input">
                      <option value="">{t('businessHub.staffScheduler.swaps.targetPlaceholder')}</option>
                      {staffMembers.filter((m) => String(m.user_id) !== String(s.user_id)).map((m) => (
                        <option key={m.user_id} value={m.user_id}>{staffName(m)}</option>
                      ))}
                    </select>
                    <label className="staff-sched-field-label" htmlFor={`swap-note-${s.id}`}>{t('businessHub.staffScheduler.swaps.note')}</label>
                    <input id={`swap-note-${s.id}`} type="text" value={swapForm.note} onChange={(e) => setSwapForm((f) => ({ ...f, note: e.target.value }))} maxLength={1000} className="staff-sched-field-input" />
                    <div className="staff-sched-actions-row">
                      <button type="button" onClick={() => requestSwap(s)} className="staff-sched-btn-approve" data-track="ui.34ed3b0a4c.33">{t('businessHub.staffScheduler.swaps.requestSwap')}</button>
                      <button type="button" onClick={() => setSwapForm({ shiftId: null, target_user_id: '', note: '' })} className="staff-sched-btn-cancel" data-track="ui.34ed3b0a4c.34">{t('common.cancel')}</button>
                    </div>
                  </>
                ) : (
                  <button type="button" onClick={() => setSwapForm({ shiftId: s.id, target_user_id: '', note: '' })} className="staff-sched-btn-cancel" data-track="ui.34ed3b0a4c.32">{t('businessHub.staffScheduler.swaps.requestSwap')}</button>
                )}
              </div>
            )}
          </div>
          );
        })}
        </>
      ) : tab === 'time' ? (
        <div>
          {isManager && (
            <div className="staff-sched-corrections">
              <div className="staff-sched-corrections-head">
                <h4>{t('businessHub.staffScheduler.corrections.title')}</h4>
                <button onClick={runCloseStale} className="staff-sched-close-stale-btn" data-track="ui.34ed3b0a4c.14">
                  {t('businessHub.staffScheduler.closeStale.button')}
                </button>
              </div>
              {corrections.length === 0 ? (
                <p className="staff-sched-corrections-empty">{t('businessHub.staffScheduler.corrections.empty')}</p>
              ) : corrections.map((c) => (
                <div key={c.id} className="staff-sched-correction-row">
                  <div className="staff-sched-correction-text">
                    <div className="staff-sched-correction-title">{c.requester_name || c.user_name} · {fmtDate(c.entry_date)}</div>
                    <div className="staff-sched-correction-detail">
                      {c.requested_clock_in_at ? `${t('businessHub.staffScheduler.time.in')} ${new Date(c.requested_clock_in_at).toLocaleString(i18n.language)} ` : ''}
                      {c.requested_clock_out_at ? `· ${t('businessHub.staffScheduler.time.out')} ${new Date(c.requested_clock_out_at).toLocaleString(i18n.language)} ` : ''}
                      {c.reason ? `· ${c.reason}` : ''}
                    </div>
                  </div>
                  <div className="staff-sched-correction-actions">
                    <button onClick={() => decideCorrection(c.id, 'approved')} className="staff-sched-correction-approve" data-track="ui.34ed3b0a4c.15">{t('businessHub.staffScheduler.corrections.approve')}</button>
                    <button onClick={() => decideCorrection(c.id, 'rejected')} className="staff-sched-correction-reject" data-track="ui.34ed3b0a4c.16">{t('businessHub.staffScheduler.corrections.reject')}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {isManager && offlineConflicts.length > 0 && (
            <div className="staff-sched-corrections">
              <div className="staff-sched-corrections-head">
                <h4>{t('businessHub.staffScheduler.offlineConflicts.title')}</h4>
              </div>
              <p className="staff-sched-corrections-empty">
                {t('businessHub.staffScheduler.offlineConflicts.body')}
              </p>
              {offlineConflicts.map((c) => (
                <div key={c.event_id} className="staff-sched-correction-row">
                  <div className="staff-sched-correction-text">
                    <div className="staff-sched-correction-title">
                      {c.user_name || ''} · {t(`businessHub.staffScheduler.offlineConflicts.actions.${['clock_in', 'clock_out', 'break_start', 'break_end'].includes(c.action) ? c.action : 'generic'}`)}
                    </div>
                    <div className="staff-sched-correction-detail">
                      {new Date(c.client_ts).toLocaleString(i18n.language)}
                      {' · '}{t(`businessHub.staffScheduler.offlineConflicts.reasons.${[
                        'pin_required_offline', 'geofence_unverified', 'outside_geofence',
                        'minor_review_required', 'already_clocked_in', 'no_open_punch',
                        'break_already_started', 'no_open_break', 'punch_out_of_order',
                        'punch_too_long', 'break_attestation_required', 'location_required',
                        'location_not_found', 'invalid_location_id', 'invalid_entry',
                        'device_revoked', 'sequence_replay', 'sequence_gap',
                        'chain_mismatch', 'payload_tampered', 'clock_skew', 'late_sync',
                      ].includes(c.reason) ? c.reason : 'generic'}`)}
                    </div>
                  </div>
                  <div className="staff-sched-correction-actions">
                    <button onClick={() => acknowledgeOfflineConflict(c.event_id)} className="staff-sched-correction-approve" data-track="staff_offline_conflict_acknowledge">
                      {t('businessHub.staffScheduler.offlineConflicts.acknowledge')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {isManager && ledgerDisputes.length > 0 && (
            <div className="staff-sched-corrections">
              <div className="staff-sched-corrections-head">
                <h4>{t('businessHub.staffScheduler.shiftLedger.title')}</h4>
              </div>
              <p className="staff-sched-corrections-empty">
                {t('businessHub.staffScheduler.shiftLedger.body')}
              </p>
              {ledgerDisputes.map((d) => (
                <div key={d.id} className="staff-sched-correction-row">
                  <div className="staff-sched-correction-text">
                    <div className="staff-sched-correction-title">
                      {d.employee_name || ''} · {t(`businessHub.staffScheduler.shiftLedger.categories.${['wrong_time', 'missing_punch', 'break', 'schedule', 'other'].includes(d.category) ? d.category : 'other'}`)}
                    </div>
                    <div className="staff-sched-correction-detail">
                      {d.event_occurred_at ? `${new Date(d.event_occurred_at).toLocaleString(i18n.language)} · ` : ''}
                      {d.reason}
                    </div>
                  </div>
                  <div className="staff-sched-correction-actions">
                    <button onClick={() => resolveLedgerDispute(d.id, 'resolved')} className="staff-sched-correction-approve" data-track="staff_shift_ledger_dispute_resolve">{t('businessHub.staffScheduler.shiftLedger.resolve')}</button>
                    <button onClick={() => resolveLedgerDispute(d.id, 'rejected')} className="staff-sched-correction-reject" data-track="staff_shift_ledger_dispute_reject">{t('businessHub.staffScheduler.shiftLedger.reject')}</button>
                    <button onClick={() => exportLedger(d.employee_user_id)} className="staff-sched-correction-approve" data-track="staff_shift_ledger_export">{t('businessHub.staffScheduler.shiftLedger.export')}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {timeEntries.length === 0 && !readErrors.time ? <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--muted-text)' }}><Clock size={48} style={{ opacity: 0.3, marginBottom: '1rem' }} /><p>{t('businessHub.staffScheduler.emptyTime')}</p></div>
        : timeEntries.map(e => (
          <div key={e.id} style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.75rem 1rem', marginBottom: '0.5rem' }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontWeight: 600 }}>{e.user_name}
                {e.system_closed && <span className="staff-sched-system-closed-badge">{t('businessHub.staffScheduler.time.systemClosed')}</span>}
              </div>
              <div style={{ fontSize: '0.875rem', color: 'var(--muted-text)' }}>
                {t('businessHub.staffScheduler.time.in')} {new Date(e.clock_in).toLocaleString(i18n.language)}{' '}
                {e.clock_out ? `· ${t('businessHub.staffScheduler.time.out')} ${new Date(e.clock_out).toLocaleString(i18n.language)}` : `· ${t('businessHub.staffScheduler.time.stillWorking')}`}
              </div>
            </div>
            <div style={{ fontWeight: 600, color: e.clock_out ? '#10b981' : '#f59e0b' }}>{formatDuration(parseFloat(e.hours))}</div>
            {canManageSelf && !restaurantExperience && String(e.user_id)===String(user?.id) && !e.clock_out && <button onClick={() => clockOut(e.id)} style={{ display: 'flex', alignItems: 'center', gap: '0.25rem', padding: '0.4rem 0.75rem', background: '#ef4444', color: '#fff', border: 'none', borderRadius: '0.5rem', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600 }} data-track="ui.34ed3b0a4c.7"><LogOut size={12} /> {t('businessHub.staffScheduler.time.clockOut')}</button>}
          </div>
        ))}
        </div>
       ) : tab === 'timeOff' ? (
        <div>
          {/* Phase 4 Track B: manager sets accrual policies and grants
              accrual; balances are listed here so approvals are not blind. */}
          {isManager && (
            <div className="staff-sched-card">
              <h4 className="staff-sched-section-title">{t('businessHub.staffScheduler.pto.policyTitle')}</h4>
              <div className="staff-sched-grid-2col">
                <div>
                  <label htmlFor="pto-member" className="staff-sched-field-label">{t('businessHub.staffScheduler.fields.staff')}</label>
                  <select id="pto-member" value={policyForm.user_id} onChange={(e) => setPolicyForm((f) => ({ ...f, user_id: e.target.value }))} className="staff-sched-field-input-full">
                    <option value="">{t('businessHub.staffScheduler.fields.staffPlaceholder')}</option>
                    {staffMembers.map((m) => (
                      <option key={m.user_id} value={m.user_id}>{staffName(m)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pto-type" className="staff-sched-field-label">{t('businessHub.staffScheduler.timeOff.type')}</label>
                  <select id="pto-type" value={policyForm.request_type} onChange={(e) => setPolicyForm((f) => ({ ...f, request_type: e.target.value }))} className="staff-sched-field-input-full">
                    {['vacation', 'sick', 'personal', 'unpaid', 'other'].map((k) => (
                      <option key={k} value={k}>{t(`businessHub.staffScheduler.timeOff.types.${k}`)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pto-amount" className="staff-sched-field-label">{t('businessHub.staffScheduler.pto.accrualAmount')}</label>
                  <input id="pto-amount" type="number" min="0" step="0.5" value={policyForm.accrual_amount} onChange={(e) => setPolicyForm((f) => ({ ...f, accrual_amount: e.target.value }))} className="staff-sched-field-input-full" />
                </div>
                <div>
                  <label htmlFor="pto-unit" className="staff-sched-field-label">{t('businessHub.staffScheduler.pto.accrualUnit')}</label>
                  <select id="pto-unit" value={policyForm.accrual_unit} onChange={(e) => setPolicyForm((f) => ({ ...f, accrual_unit: e.target.value }))} className="staff-sched-field-input-full">
                    <option value="days">{t('businessHub.staffScheduler.pto.unitDays')}</option>
                    <option value="hours">{t('businessHub.staffScheduler.pto.unitHours')}</option>
                  </select>
                </div>
                <div>
                  <label htmlFor="pto-period" className="staff-sched-field-label">{t('businessHub.staffScheduler.pto.accrualPeriod')}</label>
                  <select id="pto-period" value={policyForm.accrual_period} onChange={(e) => setPolicyForm((f) => ({ ...f, accrual_period: e.target.value }))} className="staff-sched-field-input-full">
                    {['weekly', 'monthly', 'yearly', 'once'].map((k) => (
                      <option key={k} value={k}>{t(`businessHub.staffScheduler.pto.periods.${k}`)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="pto-cap" className="staff-sched-field-label">{t('businessHub.staffScheduler.pto.carryoverCap')}</label>
                  <input id="pto-cap" type="number" min="0" step="0.5" value={policyForm.carryover_cap} onChange={(e) => setPolicyForm((f) => ({ ...f, carryover_cap: e.target.value }))} placeholder={t('businessHub.staffScheduler.pto.noCap')} className="staff-sched-field-input-full" />
                </div>
                <div>
                  <label htmlFor="pto-initial" className="staff-sched-field-label">{t('businessHub.staffScheduler.pto.initialBalance')}</label>
                  <input id="pto-initial" type="number" min="0" step="0.5" value={policyForm.initial_balance} onChange={(e) => setPolicyForm((f) => ({ ...f, initial_balance: e.target.value }))} className="staff-sched-field-input-full" />
                </div>
              </div>
              <div className="staff-sched-actions-end">
                <button onClick={grantAccrual} className="staff-sched-btn-blue" data-track="ui.34ed3b0a4c.26">{t('businessHub.staffScheduler.pto.grantAccrual')}</button>
                <button onClick={savePolicy} className="staff-sched-btn-orange" data-track="ui.34ed3b0a4c.27">{t('businessHub.staffScheduler.pto.savePolicy')}</button>
              </div>
              {balances.length > 0 && (
                <div className="staff-sched-divider-block">
                  {balances.map((b) => (
                    <div key={`${b.user_id}-${b.request_type}`} className="staff-sched-balance-row">
                      {b.user_name || b.user_id} · {t(`businessHub.staffScheduler.timeOff.types.${b.request_type}`)} · {formatBalance(b)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <div style={{ background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '0.75rem', padding: '1.25rem', marginBottom: '1.5rem' }}>
            <h4 style={{ margin: '0 0 1rem' }}>{t('businessHub.staffScheduler.timeOff.requestTitle')}</h4>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <div>
                <label htmlFor={toTypeFieldId} style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.timeOff.type')}</label>
                <select id={toTypeFieldId} value={timeOffForm.request_type} onChange={e => setTimeOffForm(f => ({ ...f, request_type: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }}>
                  {['vacation', 'sick', 'personal', 'unpaid', 'other'].map(k => (
                    <option key={k} value={k}>{t(`businessHub.staffScheduler.timeOff.types.${k}`)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor={toReasonFieldId} style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.timeOff.reason')}</label>
                <input id={toReasonFieldId} type="text" value={timeOffForm.reason} onChange={e => setTimeOffForm(f => ({ ...f, reason: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }} />
              </div>
              <div>
                <label htmlFor={toStartFieldId} style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.timeOff.start')}</label>
                <input id={toStartFieldId} type="date" value={timeOffForm.start_date} onChange={e => setTimeOffForm(f => ({ ...f, start_date: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }} />
              </div>
              <div>
                <label htmlFor={toEndFieldId} style={{ display: 'block', fontSize: '0.875rem', marginBottom: '0.25rem', color: 'var(--muted-text)' }}>{t('businessHub.staffScheduler.timeOff.end')}</label>
                <input id={toEndFieldId} type="date" value={timeOffForm.end_date} onChange={e => setTimeOffForm(f => ({ ...f, end_date: e.target.value }))} style={{ width: '100%', padding: '0.6rem', border: '1px solid var(--border-color)', borderRadius: '0.5rem', background: 'var(--card-bg)', color: 'var(--app-text)', boxSizing: 'border-box' }} />
              </div>
            </div>
            {/* Phase 4 Track B: the requester's remaining balance for
                the selected type (staff see only their own). */}
            {!isManager && balances.find((b) => b.request_type === timeOffForm.request_type) && (
              <p className="staff-sched-note">
                {formatBalance(balances.find((b) => b.request_type === timeOffForm.request_type))}
              </p>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '1rem' }}>
              <button disabled={!canManageSelf} onClick={requestTimeOff} style={{ padding: '0.5rem 1rem', background: '#f97316', color: '#fff', border: 'none', borderRadius: '0.5rem', cursor: 'pointer', fontWeight: 600 }} data-track="ui.34ed3b0a4c.9">{t('businessHub.staffScheduler.timeOff.request')}</button>
            </div>
          </div>
          {timeOff.length === 0 && !readErrors.timeOff ? (
            <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--muted-text)' }}><CalendarOff size={48} style={{ opacity: 0.3, marginBottom: '1rem' }} /><p>{t('businessHub.staffScheduler.timeOff.empty')}</p></div>
          ) : timeOff.map(r => (
            <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: '1rem', background: 'var(--card-bg)', border: '1px solid var(--border-color)', borderRadius: '0.5rem', padding: '0.75rem 1rem', marginBottom: '0.5rem' }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600 }}>{t(`businessHub.staffScheduler.timeOff.types.${r.request_type}`)}{isManager && r.user_name ? ` · ${r.user_name}` : ''}</div>
                <div style={{ fontSize: '0.875rem', color: 'var(--muted-text)' }}>
                  {fmtDate(r.start_date)} – {fmtDate(r.end_date)} · {t(`businessHub.staffScheduler.timeOff.status.${r.status}`)}
                  {r.reason ? ` · ${r.reason}` : ''}
                </div>
                {balanceFor(r.user_id, r.request_type) && (
                  <div className="staff-sched-text-muted">{formatBalance(balanceFor(r.user_id, r.request_type))}</div>
                )}
              </div>
              {r.status === 'pending' && isManager && (
                <div className="flex items-center gap-2">
                  <label className="sr-only" htmlFor={`delegate-${r.id}`}>{t('businessHub.staffScheduler.timeOff.delegateLabel')}</label>
                  <select id={`delegate-${r.id}`} value={delegateByRequest[r.id] || ''} onChange={e => setDelegateByRequest(d => ({ ...d, [r.id]: e.target.value }))} className="rounded-md border border-[color:var(--border-color)] bg-[color:var(--card-bg)] px-2 py-1 text-xs text-[color:var(--app-text)]" aria-label={t('businessHub.staffScheduler.timeOff.delegateLabel')}>
                    <option value="">{t('businessHub.staffScheduler.timeOff.delegateNone')}</option>
                    {staffMembers.filter(m => String(m.user_id) !== String(r.user_id)).map(m => (
                      <option key={m.user_id} value={m.user_id}>{staffName(m)}</option>
                    ))}
                  </select>
                  <button onClick={() => decideTimeOff(r.id, 'approved')} style={{ padding: '0.4rem 0.75rem', background: '#10b981', color: '#fff', border: 'none', borderRadius: '0.5rem', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600 }} data-track="ui.34ed3b0a4c.10">{t('businessHub.staffScheduler.timeOff.approve')}</button>
                  <button onClick={() => decideTimeOff(r.id, 'denied')} style={{ padding: '0.4rem 0.75rem', background: '#ef4444', color: '#fff', border: 'none', borderRadius: '0.5rem', cursor: 'pointer', fontSize: '0.75rem', fontWeight: 600 }} data-track="ui.34ed3b0a4c.11">{t('businessHub.staffScheduler.timeOff.deny')}</button>
                </div>
              )}
              {r.status === 'pending' && canManageSelf && !isManager && (
                <button onClick={() => cancelTimeOff(r.id)} style={{ padding: '0.4rem 0.75rem', background: 'transparent', border: '1px solid var(--border-color)', borderRadius: '0.5rem', cursor: 'pointer', fontSize: '0.75rem', color: 'var(--app-text)' }} data-track="ui.34ed3b0a4c.12">{t('businessHub.staffScheduler.timeOff.cancel')}</button>
              )}
            </div>
          ))}
        </div>
      ) : null}
      {tab === 'labor' && isManager && canViewPayroll && (
        <StaffLaborRulesPanel businessId={businessId} staffMembers={staffMembers} staffName={staffName} />
      )}
      </div>

      <ConfirmDialog
        open={deleteTarget != null}
        title={t('businessHub.staffScheduler.confirmDeleteTitle')}
        message={t('businessHub.staffScheduler.confirmDeleteShift')}
        danger
        onConfirm={confirmDeleteShift}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
