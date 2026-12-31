import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, ArrowLeft, ClipboardList, Search, UserPlus, Users } from 'lucide-react';
import PageShell from '../../components/PageShell';
import {withClinicPendingOperation,ClinicPendingOperationError,hasClinicPendingOperation,reconcileClinicPendingOperation} from '../../utils/clinicPendingOperation.mjs';
import {
  addInvoiceLine,
  addStaffMember,
  adjustStock,
  arriveAppointment,
  bookAppointment,
  cancelAppointment,
  cancelLabOrder,
  cancelPrescription,
  amendLabResult,
  cancelReminder,
  checkInVisit,
  collectSample,
  createInvoice,
  createLabTest,
  createMedication,
  createReminder,
  dispense,
  getPatientAccessLog,
  lookupMutationReceipt,
  lookupPaymentOperation,
  lookupDispenseOperation,
  listDueReminders,
  listLabTests,
  listLabWorklist,
  listPatientReminders,
  listVisitLabOrders,
  markReminderDone,
  markReminderSent,
  orderLab,
  resultLab,
  getBillingSettings,
  getInvoice,
  getReconciliation,
  issueInvoice,
  listExpiring,
  listInvoices,
  listLots,
  listMedications,
  listPendingPrescriptions,
  listVisitPrescriptions,
  prescribe,
  receiveStock,
  recordPayment,
  removeInvoiceLine,
  setInvoiceDiscount,
  setMedicationPrice,
  voidInvoice,
  voidPayment,
  deactivateStaffMember,
  findPatientByCode,
  findPatientByPhone,
  getPatient,
  listAppointments,
  listOverdueAppointments,
  listStaleVisits,
  listMyClinics,
  updateClinicSettings,
  deletePatient,
  mergePatients,
  transferClinicOwnership,
  listPatientVisits,
  listPatients,
  listQueue,
  listStaff,
  noShowAppointment,
  recordEncounter,
  registerPatient,
  transitionVisit,
  updatePatient,
} from '../../api/clinic';
import './ClinicWorkspace.css';
import { CLINICAL_ROLES, FRONT_DESK_ROLES, patientPayload, reminderMessageFor, reminderWhatsAppUrl,
  cashTenderFor, invoiceSettlementKnown, paymentRecordedUnverified, canVoidPaymentRecord,
  reconciliationSettlementKnown } from './clinicSafetyPresentation';

const PHARMACY_ROLES = ['owner', 'admin', 'pharmacist', 'nurse'];
const MONEY_ROLES = ['owner', 'admin', 'cashier'];
const LAB_ROLES = ['owner', 'admin', 'lab', 'nurse', 'clinician'];
const RESULT_FLAGS = ['normal', 'high', 'low', 'critical', 'positive', 'negative'];
const MEDICATION_FORMS = ['tablet', 'capsule', 'syrup', 'injection', 'cream', 'drops', 'inhaler', 'suppository', 'other'];
const VISIT_TYPES = ['walk_in', 'appointment', 'follow_up', 'emergency'];
const VITAL_KEYS = [
  'temperatureC', 'bpSystolic', 'bpDiastolic', 'pulseBpm', 'respRate',
  'spo2Pct', 'weightKg', 'heightCm', 'glucoseMgDl',
];

function timeLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function emptyPatientForm() {
  return {
    firstName: '', lastName: '', phone: '', secondaryPhone: '', address: '',
    sex: 'unknown', dateOfBirth: '', ageYears: '', bloodType: '',
    allergies: '', chronicConditions: '', notes: '',
    emergencyContactName: '', emergencyContactPhone: '',
  };
}

// Scope both the stored rows and async completion to the current patient/visit.
function useScopedPanel(scope, load) {
  const [state, setState] = useState(null);
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision(n => n + 1), []);
  const request = useMemo(() => ({ scope, revision }), [scope, revision]);
  useEffect(() => {
    if (!scope) return;
    let alive = true;
    Promise.resolve().then(load).then(rows => {
      if (alive) setState({ request, status: 'ready', rows: rows || [] });
    }).catch(() => {
      if (alive) setState({ request, status: 'error', rows: [] });
    });
    return () => { alive = false; };
  }, [request]);
  return { ...(state?.request === request ? state : { status: 'loading', rows: [] }), retry };
}

function panelStatus(panel, t) {
  return panel.status === 'error'
    ? <p role="alert" className="clinic-alert">{t('clinic.loadError')} <button type="button" className="clinic-btn" onClick={panel.retry}>{t('common.retry')}</button></p>
    : <p role="status">{t('clinic.loading')}</p>;
}

// Operator workspace for one clinic. Job order: who is waiting now and
// what happens next (queue), then the roster (patients), then the chart
// where clinical decisions live. The queue never shows names; names open
// only on the chart of a patient a staff member selected.
function canMarkAppointmentNoShow(appointment,zone){
  const local=new Intl.DateTimeFormat('en-CA',{timeZone:zone||'America/Port-au-Prince',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date());
  const value=key=>local.find(p=>p.type===key)?.value;
  const today=`${value('year')}-${value('month')}-${value('day')}`;
  return appointment.appointmentDate<today || (appointment.appointmentDate===today && appointment.appointmentTime && appointment.appointmentTime<`${value('hour')}:${value('minute')}`);
}
export default function ClinicWorkspacePage() {
  const { clinicId } = useParams();
  return <ClinicWorkspace key={clinicId} clinicId={clinicId} />;
}

function ClinicWorkspace({ clinicId }) {
  const { t } = useTranslation();
  const [clinic, setClinic] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [tab, setTab] = useState('queue');
  const [pendingResolution,setPendingResolution]=useState(null);

  const [queue, setQueue] = useState(null);
  const [staleVisits, setStaleVisits] = useState([]);
  const [overdueAppts, setOverdueAppts] = useState([]);
  const [queueError, setQueueError] = useState(null);
  const [busyVisitId, setBusyVisitId] = useState(null);

  const [patients, setPatients] = useState(null);
  const [patientQuery, setPatientQuery] = useState('');
  const [patientError, setPatientError] = useState(null);
  const [showRegister, setShowRegister] = useState(false);
  const [patientForm, setPatientForm] = useState(emptyPatientForm());
  const [registering, setRegistering] = useState(false);

  const [checkinOpen, setCheckinOpen] = useState(false);
  const [checkinQuery, setCheckinQuery] = useState('');
  const [checkinResults, setCheckinResults] = useState(null);
  const [checkinPatient, setCheckinPatient] = useState(null);
  const [checkinForm, setCheckinForm] = useState({ visitType: 'walk_in', chiefComplaint: '' });
  const [checkinError, setCheckinError] = useState(null);
  const [dupCheckin, setDupCheckin] = useState(null);
  const [checkingIn, setCheckingIn] = useState(false);
  const [lastToken, setLastToken] = useState(null);

  const [chartPatient, setChartPatient] = useState(null);
  const [chartVisits, setChartVisits] = useState(null);
  const [activeVisit, setActiveVisit] = useState(null);
  const [encounter, setEncounter] = useState(null);
  const [chartError, setChartError] = useState(null);
  const [savingEncounter, setSavingEncounter] = useState(false);
  const [encounterSaved, setEncounterSaved] = useState(false);
  const [encounterDirty, setEncounterDirty] = useState(false);
  // Which chart print sheet the next window.print() should show: the
  // prescription ('rx') or the patient visit summary ('summary'). Only
  // the chosen sheet is rendered, so the two never stack on paper.
  const [chartPrint, setChartPrint] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [mergeCode, setMergeCode] = useState('');
  const [mergeTarget, setMergeTarget] = useState(null);
  const [deleteArmed, setDeleteArmed] = useState(false);
  const [chartToolBusy, setChartToolBusy] = useState(false);
  const [chartToolError, setChartToolError] = useState(null);
  const [chartToolNote, setChartToolNote] = useState(null);
  const [profileForm, setProfileForm] = useState(null);
  const [savingProfile, setSavingProfile] = useState(false);

  const [dupWarning, setDupWarning] = useState(null);
  const [registerCheckin, setRegisterCheckin] = useState(true);
  const [patientsHasMore, setPatientsHasMore] = useState(false);
  const [loadingMorePatients, setLoadingMorePatients] = useState(false);

  const [apptDate, setApptDate] = useState(() => new Date().toLocaleDateString('en-CA'));
  const [appointments, setAppointments] = useState(null);
  const [apptError, setApptError] = useState(null);
  const [apptBusy, setApptBusy] = useState(false);
  const [apptForm, setApptForm] = useState({ date: '', time: '', reason: '' });
  const [apptPatient, setApptPatient] = useState(null);
  const [apptQuery, setApptQuery] = useState('');
  const [apptResults, setApptResults] = useState(null);

  const [medications, setMedications] = useState(null);
  const [pharmacyError, setPharmacyError] = useState(null);

  const [pharmacyBusy, setPharmacyBusy] = useState(false);
  const [medForm, setMedForm] = useState({ name: '', genericName: '', strength: '', form: 'tablet', unitLabel: '', reorderThreshold: '' });
  const [receiveFor, setReceiveFor] = useState(null);
  const [receiveForm, setReceiveForm] = useState({ quantity: '', batchNumber: '', expiresOn: '', unitCost: '', costCurrency: 'HTG' });
  const [lotsFor, setLotsFor] = useState(null);
  const [lots, setLots] = useState([]);
  const [adjustForm, setAdjustForm] = useState({ lotId: '', quantityDelta: '', reason: '', waste: '' });
  const [dispenseQty, setDispenseQty] = useState({});

  const [rxForm, setRxForm] = useState({ medicationId: '', quantity: '', dosage: '', frequency: '', duration: '', notes: '' });

  const [invoices, setInvoices] = useState(null);
  const [invoiceDetail, setInvoiceDetail] = useState(null);
  const [billingError, setBillingError] = useState(null);
  const [billingBusy, setBillingBusy] = useState(false);
  const [recon, setRecon] = useState(null);
  const [invQuery, setInvQuery] = useState('');
  const [invResults, setInvResults] = useState(null);
  const [invPatient, setInvPatient] = useState(null);
  const [invVisits, setInvVisits] = useState([]);
  const [invForm, setInvForm] = useState({ visitId: '', currency: 'HTG' });
  const [lineForm, setLineForm] = useState({ lineType: 'consultation', description: '', quantity: '1', unitAmount: '' });
  const [discountForm, setDiscountForm] = useState({ percent: '', reason: '' });
  const [paymentForm, setPaymentForm] = useState({ tender: 'cash_htg', amount: '' });
  const [priceForm, setPriceForm] = useState({ medicationId: '', salePrice: '', saleCurrency: 'HTG' });

  const [labTests, setLabTests] = useState(null);
  const [worklist, setWorklist] = useState(null);
  const [labError, setLabError] = useState(null);
  const [labBusy, setLabBusy] = useState(false);
  const [testForm, setTestForm] = useState({ name: '', code: '', unitLabel: '', referenceRange: '', price: '', priceCurrency: 'HTG' });
  const [resultForm, setResultForm] = useState({ orderId: '', resultValue: '', resultFlag: 'normal', notes: '' });

  const [labOrderForm, setLabOrderForm] = useState({ labTestId: '' });



  const [dueReminders, setDueReminders] = useState(null);
  const [patientReminders, setPatientReminders] = useState([]);
  const [reminderError, setReminderError] = useState(null);
  const [followForm, setFollowForm] = useState({ dueDate: '', kind: 'follow_up', message: '' });

  const [staff, setStaff] = useState(null);
  const [staffError, setStaffError] = useState(null);
  const [staffForm, setStaffForm] = useState({ identifier: '', role: 'receptionist' });
  const [staffBusy, setStaffBusy] = useState(false);
  const [settingsForm, setSettingsForm] = useState(null);
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [transferTarget, setTransferTarget] = useState('');
  const [transferArmed, setTransferArmed] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferDone, setTransferDone] = useState(false);

  const role = clinic?.role || null;
  const canClinical = CLINICAL_ROLES.includes(role);
  const canFrontDesk = FRONT_DESK_ROLES.includes(role);
  const canPharmacy = PHARMACY_ROLES.includes(role);
  const canMoney = MONEY_ROLES.includes(role);
  const canLab = LAB_ROLES.includes(role);
  const canManageLabCatalog = ['owner', 'admin', 'lab'].includes(role);
  const canCancelRx = ['owner', 'admin', 'clinician', 'nurse', 'pharmacist'].includes(role);
  const canManageStaff = role === 'owner' || role === 'admin';

  const patientScope = chartPatient ? JSON.stringify([clinicId, chartPatient.id]) : null;
  const visitScope = chartPatient && activeVisit ? JSON.stringify([clinicId, chartPatient.id, activeVisit.id]) : null;
  const visitRxPanel = useScopedPanel(visitScope && (canClinical || canPharmacy) ? visitScope : null, () => listVisitPrescriptions(clinicId, activeVisit.id));
  const visitLabOrdersPanel = useScopedPanel(visitScope && canLab ? visitScope : null, () => listVisitLabOrders(clinicId, activeVisit.id));
  const accessLogPanel = useScopedPanel(patientScope && canManageStaff ? patientScope : null, () => getPatientAccessLog(clinicId, chartPatient.id));
  const expiryPanel = useScopedPanel(clinic && tab === 'pharmacy' ? clinicId : null, () => listExpiring(clinicId, 30));
  const pharmacyScope = clinic && tab === 'pharmacy' ? clinicId : null;
  const pendingRxPanel = useScopedPanel(pharmacyScope, () => listPendingPrescriptions(clinicId));
  const medicationPanel = useScopedPanel(pharmacyScope, () => listMedications(clinicId));
  const pendingRx = pendingRxPanel.rows;
  const expiring = expiryPanel.rows;
  const visitRx = visitRxPanel.rows;
  const visitLabOrders = visitLabOrdersPanel.rows;
  const accessLog = accessLogPanel.rows;
  const selection = useRef({ appointment: 0, invoice: 0, chart: 0 });
  const currentVisitScope = useRef(null);
  const printScope = useMemo(() => ({ visitScope, rx: visitRxPanel.rows, lab: visitLabOrdersPanel.rows }), [visitScope, visitRxPanel.rows, visitLabOrdersPanel.rows]);
  currentVisitScope.current = printScope;
  const visitRefresh = (panel) => panel.retry();

  useEffect(() => {
    let alive = true;
    listMyClinics()
      .then((rows) => {
        if (!alive) return;
        const mine = (rows || []).find((row) => row.id === clinicId);
        if (mine) setClinic(mine);
        else setLoadError(t('clinic.notMember'));
      })
      .catch(() => { if (alive) setLoadError(t('clinic.loadError')); });
    return () => { alive = false; };
  }, [clinicId, t]);

  const refreshQueue = useCallback(() => {
    listQueue(clinicId)
      .then((rows) => { setQueue(rows || []); setQueueError(null); })
      .catch(() => setQueueError(t('clinic.loadError')));
  }, [clinicId, t]);

  // Work left open on earlier days gets its own strip (second review
  // finding 8): the board itself stays today-only.
  const refreshStale = useCallback(() => {
    listStaleVisits(clinicId)
      .then((rows) => setStaleVisits(rows || []))
      .catch(() => {});
  }, [clinicId]);

  const refreshOverdue = useCallback(() => {
    listOverdueAppointments(clinicId)
      .then((rows) => setOverdueAppts(rows || []))
      .catch(() => {});
  }, [clinicId]);

  useEffect(() => { if (clinic) refreshQueue(); }, [clinic, refreshQueue]);
  useEffect(() => { if (clinic) refreshStale(); }, [clinic, refreshStale]);

  // A shared queue board cannot wait for a manual reload (review
  // finding 15): poll while the workspace is open.
  useEffect(() => {
    if (!clinic) return undefined;
    const timer = setInterval(refreshQueue, 30000);
    return () => clearInterval(timer);
  }, [clinic, refreshQueue]);

  const refreshPatients = useCallback(() => {
    listPatients(clinicId, { limit: 100 })
      .then((rows) => {
        setPatients(rows || []);
        setPatientsHasMore((rows || []).length === 100);
        setPatientError(null);
      })
      .catch(() => setPatientError(t('clinic.loadError')));
  }, [clinicId, t]);

  useEffect(() => { if (clinic && tab === 'patients') refreshPatients(); }, [clinic, tab, refreshPatients]);

  const loadMorePatients = async () => {
    if (!patients) return;
    setLoadingMorePatients(true);
    try {
      const rows = await listPatients(clinicId, { limit: 100, after: patients.at(-1)?.id });
      setPatients(old => [...old, ...(rows || []).filter(r=>!old.some(p=>p.id===r.id))]);
      setPatientsHasMore((rows || []).length === 100);
    } catch {
      setPatientError(t('clinic.loadError'));
    } finally {
      setLoadingMorePatients(false);
    }
  };

  const apptRequest = useRef(0);
  const appointmentDateRef = useRef(apptDate);
  appointmentDateRef.current = apptDate;
  const refreshAppointments = useCallback(() => {
    const request = ++apptRequest.current;
    setAppointments(null);
    listAppointments(clinicId, apptDate)
      .then((rows) => { if (request === apptRequest.current && appointmentDateRef.current === apptDate) { setAppointments(rows || []); setApptError(null); } })
      .catch(() => { if (request === apptRequest.current && appointmentDateRef.current === apptDate) setApptError(t('clinic.loadError')); });
  }, [clinicId, apptDate, t]);

  useEffect(() => { if (clinic && tab === 'appointments') refreshAppointments(); },
    [clinic, tab, refreshAppointments]);

  useEffect(() => { if (clinic && tab === 'appointments') refreshOverdue(); },
    [clinic, tab, refreshOverdue]);

  const searchApptPatient = async () => {
    const request = ++selection.current.appointment;
    setApptPatient(null);
    setApptResults(null);
    const q = apptQuery.trim();
    if (!q) return;
    setApptError(null);
    setApptResults(null);
    try {
      const rows = /^\+?[0-9][0-9\s-]*$/.test(q) && q.replace(/\D/g, '').length >= 8
        ? await findPatientByPhone(clinicId, q)
        : [await findPatientByCode(clinicId, q)];
      if (request !== selection.current.appointment) return;
      setApptResults((rows || []).filter(Boolean));
    } catch (err) {
      if (request !== selection.current.appointment) return;
      if (err?.response?.status === 404) setApptResults([]);
      else setApptError(err?.response?.data?.error || t('clinic.loadError'));
    }
  };

  const submitAppointment = async (event) => {
    event.preventDefault();
    if (!apptPatient) return;
    setApptBusy(true);
    setApptError(null);
    try {
      const payload = {
        patientId: apptPatient.id,
        date: apptForm.date || apptDate,
        time: apptForm.time || undefined,
        reason: apptForm.reason || undefined,
      };
      await withClinicPendingOperation({clinicId,kind:'appointment',intent:[apptPatient.id,payload],send:async operationId=>{const result=await bookAppointment(clinicId,{...payload,operationId});return {'appointment':result,replayed:result.replayed};},accept:()=>{}});
      setApptForm({ date: '', time: '', reason: '' });
      setApptPatient(null);
      setApptQuery('');
      setApptResults(null);
      refreshAppointments();
    } catch (err) {
      setApptError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setApptBusy(false);
    }
  };

  const doArrive = async (appointment) => {
    setApptBusy(true);
    setApptError(null);
    try {
      const { visit } = await arriveAppointment(clinicId, appointment.id);
      setLastToken(visit.queueToken);
      refreshAppointments();
      refreshOverdue();
      refreshQueue();
    } catch (err) {
      setApptError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setApptBusy(false);
    }
  };

  const doApptStatus = async (appointment, action) => {
    setApptBusy(true);
    setApptError(null);
    try {
      if (action === 'cancelled') await cancelAppointment(clinicId, appointment.id);
      else await noShowAppointment(clinicId, appointment.id);
      refreshAppointments();
      refreshOverdue();
    } catch (err) {
      setApptError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setApptBusy(false);
    }
  };

  const refreshPharmacy = useCallback(() => {
    expiryPanel.retry();
    pendingRxPanel.retry();
    medicationPanel.retry();
  }, [expiryPanel.retry, pendingRxPanel.retry, medicationPanel.retry]);

  useEffect(() => {
    if (pharmacyScope && medicationPanel.status === 'ready') setMedications(medicationPanel.rows);
  }, [pharmacyScope, medicationPanel.status, medicationPanel.rows]);

  useEffect(() => {
    if (clinic && tab === 'chart') {
      listMedications(clinicId).then((meds) => setMedications(meds || [])).catch(() => {});
    }
  }, [clinic, tab, clinicId]);


  const submitMedication = async (event) => {
    event.preventDefault();
    setPharmacyBusy(true);
    setPharmacyError(null);
    try {
      await createMedication(clinicId, {
        name: medForm.name,
        genericName: medForm.genericName || undefined,
        strength: medForm.strength || undefined,
        form: medForm.form,
        unitLabel: medForm.unitLabel || undefined,
        reorderThreshold: medForm.reorderThreshold === '' ? 0 : Number(medForm.reorderThreshold),
      });
      setMedForm({ name: '', genericName: '', strength: '', form: 'tablet', unitLabel: '', reorderThreshold: '' });
      refreshPharmacy();
    } catch (err) {
      setPharmacyError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setPharmacyBusy(false);
    }
  };

  const submitReceive = async (event) => {
    event.preventDefault();
    if (!receiveFor) return;
    setPharmacyBusy(true);
    setPharmacyError(null);
    try {
      const payload = {
        quantity: Number(receiveForm.quantity),
        batchNumber: receiveForm.batchNumber || undefined,
        expiresOn: receiveForm.expiresOn || undefined,
        unitCost: receiveForm.unitCost === '' ? undefined : Number(receiveForm.unitCost),
        costCurrency: receiveForm.costCurrency,
      };
      await withClinicPendingOperation({clinicId,kind:'receive',intent:[receiveFor,payload],send:async operationId=>{const result=await receiveStock(clinicId, receiveFor,{...payload,operationId});return {'receive':result,replayed:result.replayed};},accept:()=>{}});
      setReceiveFor(null);
      setReceiveForm({ quantity: '', batchNumber: '', expiresOn: '', unitCost: '', costCurrency: 'HTG' });
      refreshPharmacy();
    } catch (err) {
      setPharmacyError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setPharmacyBusy(false);
    }
  };

  const toggleLots = async (medicationId) => {
    if (lotsFor === medicationId) { setLotsFor(null); setLots([]); return; }
    setLotsFor(medicationId);
    try {
      const rows = await listLots(clinicId, medicationId);
      setLots(rows || []);
    } catch {
      setLots([]);
    }
  };

  const submitAdjust = async (event) => {
    event.preventDefault();
    setPharmacyBusy(true);
    setPharmacyError(null);
    try {
      await adjustStock(clinicId, adjustForm.lotId, {
        quantityDelta: Number(adjustForm.quantityDelta),
        reason: adjustForm.reason,
        waste: adjustForm.waste || undefined,
      });
      setAdjustForm({ lotId: '', quantityDelta: '', reason: '', waste: '' });
      if (lotsFor) {
        const rows = await listLots(clinicId, lotsFor);
        setLots(rows || []);
      }
      refreshPharmacy();
    } catch (err) {
      setPharmacyError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setPharmacyBusy(false);
    }
  };

  const doCancelRx = async (rx) => {
    setPharmacyBusy(true);
    setPharmacyError(null);
    try {
      await cancelPrescription(clinicId, rx.id);
      refreshPharmacy();
      if (activeVisit) {
        visitRefresh(visitRxPanel, visitScope);
      }
    } catch (err) {
      setPharmacyError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setPharmacyBusy(false);
    }
  };

  const doDispense = async (rx) => {
    const quantity = Number(dispenseQty[rx.id] ?? rx.quantityRemaining);
    if (!Number.isSafeInteger(quantity)||quantity<=0||quantity>rx.quantityRemaining) return;
    setPharmacyBusy(true);
    setPharmacyError(null);
    try {
      await withClinicPendingOperation({clinicId,kind:'dispense',intent:[rx.id,quantity],
        send:operationId=>dispense(clinicId,{prescriptionId:rx.id,quantity,operationId}),
        accept:({prescription})=>{
          if(!prescription || prescription.id!==rx.id)throw new ClinicPendingOperationError();
          visitRefresh(visitRxPanel, visitScope);
          setDispenseQty(old=>({...old,[rx.id]:''}));
        }});
      refreshPharmacy();
    } catch (err) {
      setPharmacyError(err instanceof ClinicPendingOperationError?t('clinic.safety.pendingOperation'):err?.response?.data?.error || t('clinic.safety.pendingOperation'));
    } finally {
      setPharmacyBusy(false);
    }
  };

  const submitPrescription = async (event) => {
    event.preventDefault();
    if (!activeVisit || !rxForm.medicationId || visitRxPanel.status !== 'ready') return;
    setSavingEncounter(true);
    setChartError(null);
    try {
      const payload = {
        medicationId: rxForm.medicationId,
        quantity: Number(rxForm.quantity),
        dosage: rxForm.dosage || undefined,
        frequency: rxForm.frequency || undefined,
        duration: rxForm.duration || undefined,
        notes: rxForm.notes || undefined,
      };
      await withClinicPendingOperation({clinicId,kind:'prescription',intent:[activeVisit.id,payload],send:async operationId=>{const result=await prescribe(clinicId, activeVisit.id,{...payload,operationId});return {'prescription':result,replayed:result.replayed};},accept:()=>{}});
      setRxForm({ medicationId: '', quantity: '', dosage: '', frequency: '', duration: '', notes: '' });
      visitRefresh(visitRxPanel, visitScope);
    } catch (err) {
      setChartError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setSavingEncounter(false);
    }
  };

  const [invoicesHasMore,setInvoicesHasMore] = useState(false);
  const [invoicesLoadingMore,setInvoicesLoadingMore] = useState(false);
  const loadMoreInvoices = async () => {
    if (invoicesLoadingMore || !invoices?.length) return;
    setInvoicesLoadingMore(true);
    try {
      const rows=await listInvoices(clinicId,{limit:50,after:invoices.at(-1).id});
      setInvoices(old=>[...old,...rows.filter(r=>!old.some(i=>i.id===r.id))]);
      setInvoicesHasMore(rows.length===50);
    } catch (_) { setBillingError(t('clinic.loadError')); } finally { setInvoicesLoadingMore(false); }
  };
  const refreshBilling = useCallback(() => {
    listInvoices(clinicId, { limit: 50 })
      .then((rows) => { setInvoices(rows || []); setInvoicesHasMore((rows || []).length===50); setBillingError(null); })
      .catch(() => setBillingError(t('clinic.loadError')));
    getBillingSettings(clinicId)
      .then((settings) => {
        setInvForm((form) => ({ ...form, currency: settings.defaultCurrency || 'HTG' }));
      })
      .catch(() => {});
    if (canMoney) {
      getReconciliation(clinicId).then(setRecon).catch(() => setRecon(null));
    }
  }, [clinicId, t, canMoney]);

  useEffect(() => { if (clinic && tab === 'billing') refreshBilling(); },
    [clinic, tab, refreshBilling]);

  const invoiceRequest = useRef(0);
  const openInvoice = async (invoiceId) => {
    const request = ++invoiceRequest.current;
    setInvoiceDetail(null);
    setBillingError(null);
    try {
      const detail = await getInvoice(clinicId, invoiceId);
      if (request !== invoiceRequest.current) return;
      setInvoiceDetail(detail);
      setDiscountForm({
        percent: detail.discountPercent || '',
        reason: detail.discountReason || '',
      });
      setPaymentForm({
        tender: cashTenderFor(detail.currency) || '',
        amount: invoiceSettlementKnown(detail) && detail.balance > 0 ? String(detail.balance) : '',
      });
    } catch (err) {
      setBillingError(err?.response?.data?.error || t('clinic.loadError'));
    }
  };

  const refreshDetail = async (invoiceId) => {
    await openInvoice(invoiceId);
    listInvoices(clinicId, { limit: 50 }).then((rows) => {setInvoices(rows || []); setInvoicesHasMore((rows||[]).length===50);}).catch(() => {});
    if (canMoney) getReconciliation(clinicId).then(setRecon).catch(() => {});
  };

  const searchInvPatient = async () => {
    const request = ++selection.current.invoice;
    setInvPatient(null);
    setInvResults(null);
    setInvVisits([]);
    setInvForm(form => ({ ...form, visitId: '' }));
    const q = invQuery.trim();
    if (!q) return;
    setBillingError(null);
    setInvResults(null);
    try {
      const rows = /^\+?[0-9][0-9\s-]*$/.test(q) && q.replace(/\D/g, '').length >= 8
        ? await findPatientByPhone(clinicId, q)
        : [await findPatientByCode(clinicId, q)];
      if (request !== selection.current.invoice) return;
      setInvResults((rows || []).filter(Boolean));
    } catch (err) {
      if (request !== selection.current.invoice) return;
      if (err?.response?.status === 404) setInvResults([]);
      else setBillingError(err?.response?.data?.error || t('clinic.loadError'));
    }
  };

  const chooseInvPatient = async (patient) => {
    const request = ++selection.current.invoice;
    setInvVisits([]);
    setInvPatient(patient);
    setInvForm((form) => ({ ...form, visitId: '' }));
    try {
      const visits = await listPatientVisits(clinicId, patient.id);
      if (request === selection.current.invoice) setInvVisits(visits || []);
    } catch {
      if (request === selection.current.invoice) setInvVisits([]);
    }
  };

  const submitInvoiceCreate = async (event) => {
    event.preventDefault();
    if (!invPatient) return;
    setBillingBusy(true);
    setBillingError(null);
    try {
      const invoice = await createInvoice(clinicId, {
        patientId: invPatient.id,
        visitId: invForm.visitId || undefined,
        currency: invForm.currency,
      });
      setInvPatient(null);
      setInvQuery('');
      setInvResults(null);
      setInvVisits([]);
      await refreshDetail(invoice.id);
    } catch (err) {
      setBillingError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setBillingBusy(false);
    }
  };

  const submitLine = async (event) => {
    event.preventDefault();
    if (!invoiceSettlementKnown(invoiceDetail)) return;
    setBillingBusy(true);
    setBillingError(null);
    try {
      await addInvoiceLine(clinicId, invoiceDetail.id, {
        lineType: lineForm.lineType,
        description: lineForm.description,
        quantity: Number(lineForm.quantity),
        unitAmount: Number(lineForm.unitAmount),
      });
      setLineForm({ lineType: 'consultation', description: '', quantity: '1', unitAmount: '' });
      await refreshDetail(invoiceDetail.id);
    } catch (err) {
      setBillingError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setBillingBusy(false);
    }
  };

  const doRemoveLine = async (line) => {
    if (!invoiceSettlementKnown(invoiceDetail)) return;
    setBillingBusy(true);
    setBillingError(null);
    try {
      await removeInvoiceLine(clinicId, invoiceDetail.id, line.id);
      await refreshDetail(invoiceDetail.id);
    } catch (err) {
      setBillingError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setBillingBusy(false);
    }
  };

  const submitDiscount = async (event) => {
    event.preventDefault();
    if (!invoiceSettlementKnown(invoiceDetail)) return;
    setBillingBusy(true);
    setBillingError(null);
    try {
      await setInvoiceDiscount(clinicId, invoiceDetail.id, {
        percent: Number(discountForm.percent || 0),
        reason: discountForm.reason || undefined,
      });
      await refreshDetail(invoiceDetail.id);
    } catch (err) {
      setBillingError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setBillingBusy(false);
    }
  };

  const doIssue = async () => {
    if (!invoiceSettlementKnown(invoiceDetail)) return;
    setBillingBusy(true);
    setBillingError(null);
    try {
      await issueInvoice(clinicId, invoiceDetail.id);
      await refreshDetail(invoiceDetail.id);
    } catch (err) {
      setBillingError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setBillingBusy(false);
    }
  };

  const submitPayment = async (event) => {
    event.preventDefault();
    if (!canMoney || !invoiceSettlementKnown(invoiceDetail)
      || paymentForm.tender!==cashTenderFor(invoiceDetail.currency)) return;
    setBillingBusy(true);
    setBillingError(null);
    try {
      const invoiceId=invoiceDetail.id,tender=paymentForm.tender,amount=Number(paymentForm.amount);
      if(!Number.isFinite(amount)||amount<=0||amount>Number(invoiceDetail.balance)||!/^(?:\d+)(?:\.\d{1,2})?$/.test(String(paymentForm.amount))) return;
      await withClinicPendingOperation({clinicId,kind:'payment',intent:[invoiceId,tender,amount],
        send:operationId=>recordPayment(clinicId,invoiceId,{tender,amount,operationId}),
        accept:({payment,invoice})=>{
          if(!invoice||invoice.id!==invoiceId||payment.invoiceId!==invoiceId)throw new ClinicPendingOperationError();
          setInvoiceDetail(old=>old?.id===invoiceId?{...old,...invoice,
            payments:[...(old.payments||[]).filter(p=>p.id!==payment.id),payment]}:old);
          setPaymentForm(old=>({...old,amount:''}));
        }});
      await refreshDetail(invoiceId);
    } catch (err) {
      setBillingError(err instanceof ClinicPendingOperationError?t('clinic.safety.pendingOperation'):err?.response?.data?.error || t('clinic.safety.pendingOperation'));
    } finally {
      setBillingBusy(false);
    }
  };

  const resolvePendingOperation=async(kind)=>{
    const payment=kind==='payment',setBusy=payment?setBillingBusy:kind==='appointment'?setApptBusy:kind==='prescription'?setSavingEncounter:setPharmacyBusy;
    const setError=payment?setBillingError:kind==='appointment'?setApptError:kind==='prescription'?setChartError:setPharmacyError;
    setBusy(true);setError(null);setPendingResolution(null);
    try{
      const found=await reconcileClinicPendingOperation({clinicId,kind,
        lookup:operationId=>payment?lookupPaymentOperation(clinicId,operationId):kind==='dispense'?lookupDispenseOperation(clinicId,operationId):lookupMutationReceipt(clinicId,kind,operationId)});
      if(!found){setError(t('clinic.safety.pendingOperation'));return;}
      setPendingResolution({kind,message:t('clinic.safety.pendingOperationResolved')});
      if(payment){await refreshBilling();if(invoiceDetail)await refreshDetail(invoiceDetail.id);}
      else if(kind==='appointment'){setApptForm({date:'',time:'',reason:''});setApptPatient(null);refreshAppointments();}
      else if(kind==='prescription'){setRxForm({medicationId:'',quantity:'',dosage:'',frequency:'',duration:'',notes:''});visitRefresh(visitRxPanel,visitScope);}
      else {if(kind==='receive'){setReceiveFor(null);setReceiveForm({quantity:'',batchNumber:'',expiresOn:'',unitCost:'',costCurrency:'HTG'});}refreshPharmacy();}
    }catch(_){setError(t('clinic.safety.pendingOperation'));}
    finally{setBusy(false);}
  };

  const doVoidPayment = async (payment) => {
    if(!canMoney || !canVoidPaymentRecord(invoiceDetail,payment))return;
    const reason = window.prompt(t(paymentRecordedUnverified(payment)
      ? 'clinic.safety.voidReferencePrompt' : 'clinic.billing.voidReasonPrompt'));
    if (!reason) return;
    setBillingBusy(true);
    setBillingError(null);
    try {
      await voidPayment(clinicId, payment.id, { reason });
      if (invoiceDetail) await refreshDetail(invoiceDetail.id);
    } catch (err) {
      setBillingError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setBillingBusy(false);
    }
  };

  const doVoidInvoice = async () => {
    if (!invoiceSettlementKnown(invoiceDetail)) return;
    const reason = window.prompt(t('clinic.billing.voidReasonPrompt'));
    if (!reason) return;
    setBillingBusy(true);
    setBillingError(null);
    try {
      await voidInvoice(clinicId, invoiceDetail.id, { reason });
      await refreshDetail(invoiceDetail.id);
    } catch (err) {
      setBillingError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setBillingBusy(false);
    }
  };

  const submitPrice = async (event) => {
    event.preventDefault();
    if (!priceForm.medicationId) return;
    setPharmacyBusy(true);
    setPharmacyError(null);
    try {
      await setMedicationPrice(clinicId, priceForm.medicationId, {
        salePrice: priceForm.salePrice === '' ? null : Number(priceForm.salePrice),
        saleCurrency: priceForm.saleCurrency,
      });
      setPriceForm({ medicationId: '', salePrice: '', saleCurrency: 'HTG' });
      refreshPharmacy();
    } catch (err) {
      setPharmacyError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setPharmacyBusy(false);
    }
  };

  const refreshLab = useCallback(() => {
    Promise.all([listLabTests(clinicId), listLabWorklist(clinicId)])
      .then(([tests, work]) => {
        setLabTests(tests || []);
        setWorklist(work || []);
        setLabError(null);
      })
      .catch(() => setLabError(t('clinic.loadError')));
  }, [clinicId, t]);

  useEffect(() => { if (clinic && tab === 'lab') refreshLab(); },
    [clinic, tab, refreshLab]);

  useEffect(() => {
    if (clinic && tab === 'chart') {
      listLabTests(clinicId).then((tests) => setLabTests(tests || [])).catch(() => {});
    }
  }, [clinic, tab, clinicId]);


  const submitLabTest = async (event) => {
    event.preventDefault();
    setLabBusy(true);
    setLabError(null);
    try {
      await createLabTest(clinicId, {
        name: testForm.name,
        code: testForm.code || undefined,
        unitLabel: testForm.unitLabel || undefined,
        referenceRange: testForm.referenceRange || undefined,
        price: testForm.price === '' ? undefined : Number(testForm.price),
        priceCurrency: testForm.priceCurrency,
      });
      setTestForm({ name: '', code: '', unitLabel: '', referenceRange: '', price: '', priceCurrency: 'HTG' });
      refreshLab();
    } catch (err) {
      setLabError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setLabBusy(false);
    }
  };

  const doCollect = async (order) => {
    setLabBusy(true);
    setLabError(null);
    try {
      await collectSample(clinicId, order.id);
      refreshLab();
    } catch (err) {
      setLabError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setLabBusy(false);
    }
  };

  const submitResult = async (event) => {
    event.preventDefault();
    setLabBusy(true);
    setLabError(null);
    try {
      await resultLab(clinicId, resultForm.orderId, {
        resultValue: resultForm.resultValue,
        resultFlag: resultForm.resultFlag,
        notes: resultForm.notes || undefined,
      });
      setResultForm({ orderId: '', resultValue: '', resultFlag: 'normal', notes: '' });
      refreshLab();
    } catch (err) {
      setLabError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setLabBusy(false);
    }
  };

  const [amendForm, setAmendForm] = useState({ orderId: null, resultValue: '', resultFlag: 'normal', notes: '', reason: '' });

  const submitAmend = async (event) => {
    event.preventDefault();
    if (!amendForm.orderId) return;
    setLabBusy(true);
    setLabError(null);
    try {
      await amendLabResult(clinicId, amendForm.orderId, {
        resultValue: amendForm.resultValue,
        resultFlag: amendForm.resultFlag,
        notes: amendForm.notes,
        reason: amendForm.reason,
      });
      setAmendForm({ orderId: null, resultValue: '', resultFlag: 'normal', notes: '', reason: '' });
      if (activeVisit) {
        visitRefresh(visitLabOrdersPanel, visitScope);
      }
    } catch (err) {
      setLabError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setLabBusy(false);
    }
  };

  const doCancelOrder = async (order) => {
    setLabBusy(true);
    setLabError(null);
    try {
      await cancelLabOrder(clinicId, order.id);
      refreshLab();
      if (activeVisit) {
        visitRefresh(visitLabOrdersPanel, visitScope);
      }
    } catch (err) {
      setLabError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setLabBusy(false);
    }
  };

  const submitLabOrder = async (event) => {
    event.preventDefault();
    if (!activeVisit || !labOrderForm.labTestId || visitLabOrdersPanel.status !== 'ready') return;
    setSavingEncounter(true);
    setChartError(null);
    try {
      await orderLab(clinicId, activeVisit.id, { labTestId: labOrderForm.labTestId });
      setLabOrderForm({ labTestId: '' });
      visitRefresh(visitLabOrdersPanel, visitScope);
    } catch (err) {
      setChartError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setSavingEncounter(false);
    }
  };

  const refreshDue = useCallback(() => {
    if(!canFrontDesk){setDueReminders(null);return;}
    listDueReminders(clinicId, 7)
      .then((rows) => { setDueReminders(rows || []); setReminderError(null); })
      .catch(() => setReminderError(t('clinic.loadError')));
  }, [clinicId, t, canFrontDesk]);

  useEffect(() => { if (clinic && tab === 'appointments') refreshDue(); },
    [clinic, tab, refreshDue]);

  useEffect(() => {
    if (!chartPatient || !canFrontDesk) { setPatientReminders([]); return; }
    let alive=true;
    listPatientReminders(clinicId, chartPatient.id)
      .then((rows) => {if(alive)setPatientReminders(rows || []);})
      .catch(() => {if(alive)setPatientReminders([]);});
    return ()=>{alive=false;};
  }, [clinicId, chartPatient, canFrontDesk, role]);



  const doReminderAction = async (reminder, action) => {
    if(!canFrontDesk)return;
    setReminderError(null);
    try {
      if (action === 'sent') await markReminderSent(clinicId, reminder.id, { channel: 'whatsapp' });
      if (action === 'done') await markReminderDone(clinicId, reminder.id);
      if (action === 'cancel') await cancelReminder(clinicId, reminder.id);
      refreshDue();
      if (chartPatient) {
        const rows = await listPatientReminders(clinicId, chartPatient.id);
        setPatientReminders(rows || []);
      }
    } catch (err) {
      setReminderError(err?.response?.data?.error || t('clinic.loadError'));
    }
  };

  const submitFollowUp = async (event) => {
    event.preventDefault();
    if (!canFrontDesk || !chartPatient || !followForm.dueDate) return;
    setSavingEncounter(true);
    setChartError(null);
    try {
      await createReminder(clinicId, {
        patientId: chartPatient.id,
        visitId: activeVisit?.id || undefined,
        dueDate: followForm.dueDate,
        kind: followForm.kind,
        ...(canClinical && followForm.message ? {message:followForm.message} : {}),
      });
      setFollowForm({ dueDate: '', kind: 'follow_up', message: '' });
      const rows = await listPatientReminders(clinicId, chartPatient.id);
      setPatientReminders(rows || []);
    } catch (err) {
      setChartError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setSavingEncounter(false);
    }
  };

  const refreshStaff = useCallback(() => {
    listStaff(clinicId)
      .then((rows) => { setStaff(rows || []); setStaffError(null); })
      .catch(() => setStaffError(t('clinic.loadError')));
  }, [clinicId, t]);

  useEffect(() => { if (clinic && tab === 'staff' && canManageStaff) refreshStaff(); },
    [clinic, tab, canManageStaff, refreshStaff]);

  useEffect(() => {
    if (clinic && settingsForm === null) {
      setSettingsForm({
        name: clinic.name || '',
        commune: clinic.commune || '',
        department: clinic.department || '',
        default_currency: clinic.default_currency || 'HTG',
        timezone: clinic.timezone || 'America/Port-au-Prince',
      });
    }
  }, [clinic, settingsForm]);

  const waitingCount = useMemo(
    () => (queue || []).filter((v) => v.status === 'waiting').length, [queue]);
  const inConsultCount = useMemo(
    () => (queue || []).filter((v) => v.status === 'in_consultation').length, [queue]);

  const doTransition = async (visit, status) => {
    setBusyVisitId(visit.id);
    try {
      const updated = await transitionVisit(clinicId, visit.id, status);
      refreshQueue();
      refreshStale();
      if (activeVisit?.id === visit.id) {
        setActiveVisit(updated);
        setChartVisits((rows) => (rows || []).map((v) => (v.id === updated.id ? updated : v)));
      }
    } catch (err) {
      setQueueError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setBusyVisitId(null);
    }
  };

  const openChart = async (patientId, visitId = null) => {
    if (encounterDirty && !window.confirm(t('clinic.chart.unsavedWarning'))) return;
    const request = ++selection.current.chart;
    setChartPatient(null);
    setChartVisits(null);
    selectVisit(null, true);
    setChartError(null);
    try {
      const [patient, visits] = await Promise.all([
        getPatient(clinicId, patientId),
        listPatientVisits(clinicId, patientId),
      ]);
      if (request !== selection.current.chart) return;
      setChartPatient(patient);
      setChartVisits(visits || []);
      const visit = visitId
        ? (visits || []).find((v) => v.id === visitId)
        : (visits || []).find((v) => v.status === 'waiting' || v.status === 'in_consultation');
      selectVisit(visit || null, true);
      setTab('chart');
    } catch (err) {
      if (request === selection.current.chart) setChartError(err?.response?.data?.error || t('clinic.loadError'));
    }
  };

  const selectVisit = (visit, force = false) => {
    // Unsaved encounter edits are never discarded silently (review
    // finding 16).
    if (!force && encounterDirty && visit?.id !== activeVisit?.id) {
      if (!window.confirm(t('clinic.chart.unsavedWarning'))) return;
    }
    setChartPrint(null);
    setActiveVisit(visit);
    setRxForm({ medicationId: '', quantity: '', dosage: '', frequency: '', duration: '', notes: '' });
    setLabOrderForm({ labTestId: '' });
    setEncounterSaved(false);
    setEncounterDirty(false);
    if (!visit) { setEncounter(null); return; }
    setEncounter({
      chiefComplaint: visit.chiefComplaint || '',
      diagnosis: visit.diagnosis || '',
      diagnosisNotes: visit.diagnosisNotes || '',
      treatmentNotes: visit.treatmentNotes || '',
      vitals: Object.fromEntries(VITAL_KEYS.map((k) => [k, visit.vitals?.[k] ?? ''])),
    });
  };

  const printChartSheet = (mode) => {
    if (!visitScope || visitRxPanel.status !== 'ready' || (mode === 'summary' && canLab && visitLabOrdersPanel.status !== 'ready')) return;
    setChartPrint(mode);
    window.setTimeout(() => { if (currentVisitScope.current === printScope) window.print(); }, 60);
  };

  const goTab = (next) => {
    if (next !== 'chart') ++selection.current.chart;
    if (next !== tab && tab === 'chart' && encounterDirty) {
      if (!window.confirm(t('clinic.chart.unsavedWarning'))) return;
      setEncounterDirty(false);
    }
    setTab(next);
  };

  const touchEncounter = (next) => {
    setEncounter(next);
    setEncounterDirty(true);
    setEncounterSaved(false);
  };

  const saveEncounter = async () => {
    if (!activeVisit || !encounter) return;
    setSavingEncounter(true);
    setChartError(null);
    try {
      const vitals = {};
      for (const key of VITAL_KEYS) {
        if (encounter.vitals[key] !== '') vitals[key] = Number(encounter.vitals[key]);
      }
      const updated = await recordEncounter(clinicId, activeVisit.id, {
        chiefComplaint: encounter.chiefComplaint || undefined,
        diagnosis: encounter.diagnosis || undefined,
        diagnosisNotes: encounter.diagnosisNotes || undefined,
        treatmentNotes: encounter.treatmentNotes || undefined,
        vitals,
      });
      setActiveVisit(updated);
      setChartVisits((rows) => (rows || []).map((v) => (v.id === updated.id ? updated : v)));
      setEncounterSaved(true);
      setEncounterDirty(false);
      refreshQueue();
    } catch (err) {
      setChartError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setSavingEncounter(false);
    }
  };

  const searchCheckin = async () => {
    const q = checkinQuery.trim();
    if (!q) return;
    setCheckinError(null);
    setCheckinResults(null);
    try {
      const rows = /^\+?[0-9][0-9\s-]*$/.test(q) && q.replace(/\D/g, '').length >= 8
        ? await findPatientByPhone(clinicId, q)
        : [await findPatientByCode(clinicId, q)];
      setCheckinResults(rows || []);
    } catch (err) {
      if (err?.response?.status === 404) setCheckinResults([]);
      else setCheckinError(err?.response?.data?.error || t('clinic.loadError'));
    }
  };

  const submitCheckin = async (allowDuplicate = false) => {
    if (!checkinPatient) return;
    setCheckingIn(true);
    setCheckinError(null);
    try {
      const visit = await checkInVisit(clinicId, {
        patientId: checkinPatient.id,
        visitType: checkinForm.visitType,
        chiefComplaint: checkinForm.chiefComplaint.trim() || undefined,
        allowDuplicate: allowDuplicate || undefined,
      });
      setLastToken(visit.queueToken);
      setDupCheckin(null);
      setCheckinPatient(null);
      setCheckinResults(null);
      setCheckinQuery('');
      setCheckinForm({ visitType: 'walk_in', chiefComplaint: '' });
      refreshQueue();
    } catch (err) {
      if (err?.response?.data?.code === 'DUPLICATE_CHECKIN') {
        setDupCheckin(err.response.data.details || {});
      } else {
        setCheckinError(err?.response?.data?.error || t('clinic.loadError'));
      }
    } finally {
      setCheckingIn(false);
    }
  };

  const submitRegister = async (event) => {
    event.preventDefault();
    setRegistering(true);
    setPatientError(null);
    try {
      const payload = patientPayload(patientForm,role);
      if (!payload) return;
      const patient = await registerPatient(clinicId, payload);
      setPatientForm(emptyPatientForm());
      setShowRegister(false);
      setDupWarning(null);
      refreshPatients();
      // One motion for a walk-in (review finding 17): register and
      // check in together, landing on the queue with the token issued.
      if (registerCheckin) {
        const visit = await checkInVisit(clinicId, {
          patientId: patient.id, visitType: 'walk_in',
        });
        setLastToken(visit.queueToken);
        refreshQueue();
        goTab('queue');
      } else {
        openChart(patient.id);
      }
    } catch (err) {
      setPatientError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setRegistering(false);
    }
  };

  // Warn before a duplicate chart is created (review finding 19): the
  // moment the phone is typed is the cheapest moment to catch it.
  const checkDuplicatePhone = async () => {
    const phone = patientForm.phone.trim();
    if (!phone) { setDupWarning(null); return; }
    try {
      const rows = await findPatientByPhone(clinicId, phone);
      setDupWarning(rows && rows.length ? rows : null);
    } catch {
      setDupWarning(null);
    }
  };

  const doDeletePatient = async () => {
    if (!chartPatient) return;
    if (!deleteArmed) { setDeleteArmed(true); return; }
    setChartToolBusy(true);
    setChartToolError(null);
    try {
      await deletePatient(clinicId, chartPatient.id);
      setChartPatient(null);
      setDeleteArmed(false);
      refreshPatients();
      goTab('patients');
    } catch (err) {
      setChartToolError(err?.response?.data?.error || t('clinic.loadError'));
      setDeleteArmed(false);
    } finally {
      setChartToolBusy(false);
    }
  };

  const doMergePatient = async () => {
    if (!chartPatient) return;
    setChartToolBusy(true);
    setChartToolError(null);
    setChartToolNote(null);
    try {
      if (!mergeTarget) {
        if (!mergeCode.trim()) return;
        const target = await findPatientByCode(clinicId, mergeCode.trim());
        if (target.id === chartPatient.id) {
          setChartToolError(t('clinic.chartTools.selfMerge'));
          return;
        }
        if (target.mergedIntoPatientId) {
          setChartToolError(t('clinic.chartTools.targetMerged'));
          return;
        }
        setMergeTarget(target);
        return;
      }
      await mergePatients(clinicId, chartPatient.id, mergeTarget.id);
      const targetId = mergeTarget.id;
      setMergeTarget(null);
      setMergeCode('');
      setChartToolNote(t('clinic.chartTools.mergedNote'));
      openChart(targetId);
      refreshPatients();
    } catch (err) {
      setChartToolError(err?.response?.data?.error || t('clinic.loadError'));
      setMergeTarget(null);
    } finally {
      setChartToolBusy(false);
    }
  };

  const openProfileEditor = () => {
    if (!chartPatient) return;
    setProfileForm({
      firstName: chartPatient.firstName || '',
      lastName: chartPatient.lastName || '',
      phone: chartPatient.phone || '',
      secondaryPhone: chartPatient.secondaryPhone || '',
      address: chartPatient.address || '',
      emergencyContactName: chartPatient.emergencyContactName || '',
      emergencyContactPhone: chartPatient.emergencyContactPhone || '',
      sex: chartPatient.sex || 'unknown',
      dateOfBirth: chartPatient.dateOfBirth || '',
      ageYears: chartPatient.ageYears ?? '',
      ...(canClinical ? {
        allergies: chartPatient.allergies || '',
        chronicConditions: chartPatient.chronicConditions || '',
        notes: chartPatient.notes || '',
        bloodType: chartPatient.bloodType || '',
      } : {}),
    });
    setProfileOpen(true);
  };

  const saveProfile = async (event) => {
    event.preventDefault();
    if (!chartPatient || !profileForm) return;
    setSavingProfile(true);
    setChartError(null);
    try {
      const payload = patientPayload(profileForm,role,true);
      if (!payload) return;
      const updated = await updatePatient(clinicId, chartPatient.id, payload);
      setChartPatient(updated);
      setProfileOpen(false);
      // Demographic-only responses deliberately omit clinical profile fields.
      // Do not reintroduce omitted fields from stale client state.
    } catch (err) {
      setChartError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setSavingProfile(false);
    }
  };

  const submitSettings = async (event) => {
    event.preventDefault();
    if (!settingsForm) return;
    setSettingsBusy(true);
    setSettingsSaved(false);
    setStaffError(null);
    try {
      const saved = await updateClinicSettings(clinicId, {
        name: settingsForm.name,
        commune: settingsForm.commune || null,
        department: settingsForm.department || null,
        defaultCurrency: settingsForm.default_currency,
        timezone: settingsForm.timezone,
      });
      setClinic((prev) => ({ ...prev, ...saved }));
      setSettingsSaved(true);
    } catch (err) {
      setStaffError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setSettingsBusy(false);
    }
  };

  const doTransferOwnership = async () => {
    if (!transferTarget) return;
    if (!transferArmed) { setTransferArmed(true); return; }
    setTransferBusy(true);
    setStaffError(null);
    try {
      await transferClinicOwnership(clinicId, transferTarget);
      setTransferDone(true);
      setTransferArmed(false);
      setClinic((prev) => (prev ? { ...prev, role: 'admin' } : prev));
      refreshStaff();
    } catch (err) {
      setStaffError(err?.response?.data?.error || t('clinic.loadError'));
      setTransferArmed(false);
    } finally {
      setTransferBusy(false);
    }
  };

  const submitStaffAdd = async (event) => {
    event.preventDefault();
    const identifier = staffForm.identifier.trim();
    if (!identifier) return;
    setStaffBusy(true);
    setStaffError(null);
    try {
      await addStaffMember(clinicId, {
        ...(identifier.includes('@') ? { email: identifier } : { userId: identifier }),
        role: staffForm.role,
      });
      setStaffForm({ identifier: '', role: 'receptionist' });
      refreshStaff();
    } catch (err) {
      setStaffError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setStaffBusy(false);
    }
  };

  const doDeactivateStaff = async (member) => {
    setStaffBusy(true);
    setStaffError(null);
    try {
      await deactivateStaffMember(clinicId, member.userId);
      refreshStaff();
    } catch (err) {
      setStaffError(err?.response?.data?.error || t('clinic.loadError'));
    } finally {
      setStaffBusy(false);
    }
  };

  const searchPatients = async () => {
    const q = patientQuery.trim();
    if (!q) { refreshPatients(); return; }
    setPatientError(null);
    try {
      const rows = /^\+?[0-9][0-9\s-]*$/.test(q) && q.replace(/\D/g, '').length >= 8
        ? await findPatientByPhone(clinicId, q)
        : [await findPatientByCode(clinicId, q)];
      setPatients(rows || []);
    } catch (err) {
      if (err?.response?.status === 404) setPatients([]);
      else setPatientError(err?.response?.data?.error || t('clinic.loadError'));
    }
  };

  if (loadError) {
    return (
      <PageShell>
        <div className="clinic-work ox-density-operator" data-track-private>
          <p className="clinic-alert" role="alert">{loadError}</p>
          <Link to="/clinic" className="clinic-btn clinic-btn--quiet">
            <ArrowLeft size={16} aria-hidden /> {t('clinic.backToClinics')}
          </Link>
        </div>
      </PageShell>
    );
  }

  if (!clinic) {
    return (
      <PageShell>
        <div className="clinic-work ox-density-operator" data-track-private>
          <p className="clinic-muted">{t('clinic.loading')}</p>
        </div>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="clinic-work ox-density-operator" data-track-private>
        <header className="clinic-work__head">
          <div className="clinic-work__identity">
            <h1>{clinic.name}</h1>
            <p className="clinic-muted">
              {[clinic.commune, clinic.department].filter(Boolean).join(', ')}
              {clinic.commune || clinic.department ? ' · ' : ''}
              {t(`clinic.roles.${clinic.role}`)} · {clinic.default_currency}
            </p>
          </div>
          <Link to="/clinic" className="clinic-btn clinic-btn--quiet">
            <ArrowLeft size={16} aria-hidden /> {t('clinic.backToClinics')}
          </Link>
        </header>

        <div className="clinic-pulse" role="status">
          <span><strong>{waitingCount}</strong> {t('clinic.queue.waitingCount')}</span>
          <span><strong>{inConsultCount}</strong> {t('clinic.queue.inConsultCount')}</span>
          {lastToken != null ? (
            <span className="clinic-pulse__token">{t('clinic.queue.lastToken', { token: lastToken })}</span>
          ) : null}
        </div>

        <nav className="clinic-tabs" aria-label={t('clinic.tabs.label')}>
          <button type="button" className={tab === 'queue' ? 'is-active' : ''} onClick={() => goTab('queue')}>
            <ClipboardList size={16} aria-hidden /> {t('clinic.tabs.queue')}
          </button>
          <button type="button" className={tab === 'patients' ? 'is-active' : ''} onClick={() => goTab('patients')}>
            <Users size={16} aria-hidden /> {t('clinic.tabs.patients')}
          </button>
          <button type="button" className={tab === 'appointments' ? 'is-active' : ''} onClick={() => goTab('appointments')}>
            {t('clinic.tabs.appointments')}
          </button>
          <button type="button" className={tab === 'pharmacy' ? 'is-active' : ''} onClick={() => goTab('pharmacy')}>
            {t('clinic.tabs.pharmacy')}
          </button>
          <button type="button" className={tab === 'billing' ? 'is-active' : ''} onClick={() => goTab('billing')}>
            {t('clinic.tabs.billing')}
          </button>
          <button type="button" className={tab === 'lab' ? 'is-active' : ''} onClick={() => goTab('lab')}>
            {t('clinic.tabs.lab')}
          </button>
          <button
            type="button"
            className={tab === 'chart' ? 'is-active' : ''}
            onClick={() => goTab('chart')}
            disabled={!chartPatient}
          >
            {t('clinic.tabs.chart')}
          </button>
          {canManageStaff ? (
            <button type="button" className={tab === 'staff' ? 'is-active' : ''} onClick={() => goTab('staff')}>
              {t('clinic.tabs.staff')}
            </button>
          ) : null}
        </nav>

        {tab === 'queue' && (
          <section aria-label={t('clinic.tabs.queue')}>
            {queueError ? <p className="clinic-alert" role="alert">{queueError}</p> : null}
            {staleVisits.length ? (
              <div className="clinic-panel clinic-panel--alert">
                <h3>{t('clinic.queue.staleTitle')}</h3>
                <ul className="clinic-rows">
                  {staleVisits.map((visit) => (
                    <li key={visit.id} className="clinic-row">
                      <span className="clinic-row__main">
                        <strong>#{visit.queueToken}</strong>
                        <span className="clinic-muted">
                          {visit.patientCode} · {visit.visitDate} · {t(`clinic.statuses.${visit.status}`)}
                        </span>
                      </span>
                      {canClinical && visit.status === 'waiting' ? (
                        <button type="button" className="clinic-btn clinic-btn--primary" disabled={busyVisitId === visit.id}
                          onClick={() => doTransition(visit, 'in_consultation')}>
                          {t('clinic.queue.start')}
                        </button>
                      ) : null}
                      <button type="button" className="clinic-btn" onClick={() => openChart(visit.patientId, visit.id)}>
                        {t('clinic.queue.openChart')}
                      </button>
                      {canFrontDesk ? (
                        <>
                          <button type="button" className="clinic-btn clinic-btn--quiet" disabled={busyVisitId === visit.id}
                            onClick={() => doTransition(visit, 'no_show')}>
                            {t('clinic.queue.noShow')}
                          </button>
                          <button type="button" className="clinic-btn clinic-btn--quiet" disabled={busyVisitId === visit.id}
                            onClick={() => doTransition(visit, 'cancelled')}>
                            {t('clinic.cancel')}
                          </button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {canFrontDesk ? (
              <div className="clinic-actions">
                <button
                  type="button"
                  className="clinic-btn clinic-btn--primary"
                  onClick={() => { setCheckinOpen(!checkinOpen); setLastToken(null); }}
                >
                  <UserPlus size={16} aria-hidden /> {t('clinic.queue.checkInButton')}
                </button>
              </div>
            ) : null}

            {checkinOpen && canFrontDesk ? (
              <div className="clinic-panel">
                <h2>{t('clinic.checkin.title')}</h2>
                {checkinError ? <p className="clinic-alert" role="alert">{checkinError}</p> : null}
                {!checkinPatient ? (
                  <>
                    <div className="clinic-search">
                      <label className="clinic-search__field">
                        <Search size={16} aria-hidden />
                        <input
                          value={checkinQuery}
                          onChange={(e) => setCheckinQuery(e.target.value)}
                          onKeyDown={(e) => { if (e.key === 'Enter') searchCheckin(); }}
                          placeholder={t('clinic.checkin.searchPlaceholder')}
                          inputMode="tel"
                        />
                      </label>
                      <button type="button" className="clinic-btn" onClick={searchCheckin}>
                        {t('clinic.search')}
                      </button>
                    </div>
                    {checkinResults !== null ? (
                      checkinResults.length === 0 ? (
                        <p className="clinic-muted">
                          {t('clinic.checkin.notFound')}{' '}
                          <button
                            type="button"
                            className="clinic-link"
                            onClick={() => { setCheckinOpen(false); goTab('patients'); setShowRegister(true); }}
                          >
                            {t('clinic.checkin.registerNew')}
                          </button>
                        </p>
                      ) : (
                        <ul className="clinic-rows">
                          {checkinResults.map((p) => (
                            <li key={p.id} className="clinic-row">
                              <span className="clinic-row__main">
                                <strong>{p.firstName} {p.lastName}</strong>
                                <span className="clinic-muted">{p.patientCode} · {p.phone || ''}</span>
                              </span>
                              <button type="button" className="clinic-btn" onClick={() => setCheckinPatient(p)}>
                                {t('clinic.checkin.select')}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )
                    ) : null}
                  </>
                ) : (
                  <div className="clinic-form">
                    <p>
                      <strong>{checkinPatient.firstName} {checkinPatient.lastName}</strong>{' '}
                      <span className="clinic-muted">{checkinPatient.patientCode}</span>
                    </p>
                    <div className="clinic-form__grid">
                      <label>
                        <span>{t('clinic.checkin.visitType')}</span>
                        <select
                          value={checkinForm.visitType}
                          onChange={(e) => setCheckinForm({ ...checkinForm, visitType: e.target.value })}
                        >
                          {VISIT_TYPES.map((type) => (
                            <option key={type} value={type}>{t(`clinic.visitTypes.${type}`)}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>{t('clinic.checkin.chiefComplaint')}</span>
                        <input
                          value={checkinForm.chiefComplaint}
                          onChange={(e) => setCheckinForm({ ...checkinForm, chiefComplaint: e.target.value })}
                        />
                      </label>
                    </div>
                    {dupCheckin ? (
                      <div className="clinic-panel clinic-panel--alert">
                        <p>{t('clinic.checkin.duplicateWarning', { token: dupCheckin.tokenNumber })}</p>
                        <div className="clinic-form__actions">
                          <button
                            type="button"
                            className="clinic-btn"
                            onClick={() => submitCheckin(true)}
                            disabled={checkingIn}
                          >
                            {t('clinic.checkin.anyway')}
                          </button>
                          <button
                            type="button"
                            className="clinic-btn clinic-btn--quiet"
                            onClick={() => { setDupCheckin(null); setCheckinPatient(null); }}
                          >
                            {t('clinic.cancel')}
                          </button>
                        </div>
                      </div>
                    ) : null}
                    <div className="clinic-form__actions">
                      <button
                        type="button"
                        className="clinic-btn clinic-btn--primary"
                        onClick={() => submitCheckin()}
                        disabled={checkingIn}
                      >
                        {t('clinic.checkin.submit')}
                      </button>
                      <button
                        type="button"
                        className="clinic-btn clinic-btn--quiet"
                        onClick={() => setCheckinPatient(null)}
                      >
                        {t('clinic.back')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            {queue === null ? (
              <p className="clinic-muted">{t('clinic.loading')}</p>
            ) : queue.length === 0 ? (
              <p className="clinic-empty">{t('clinic.queue.empty')}</p>
            ) : (
              <ul className="clinic-rows">
                {queue.map((visit) => (
                  <li key={visit.id} className="clinic-row">
                    <span className="clinic-token" aria-label={t('clinic.queue.token')}>
                      {visit.queueToken}
                    </span>
                    <span className="clinic-row__main">
                      <strong>{visit.patientCode}</strong>
                      <span className="clinic-muted">
                        {t(`clinic.visitTypes.${visit.visitType}`)} · {timeLabel(visit.checkedInAt)}
                      </span>
                    </span>
                    {visit.visitType === 'emergency' ? (
                      <span className="clinic-chip clinic-chip--alert">
                        {t('clinic.visitTypes.emergency')}
                      </span>
                    ) : null}
                    <span className={`clinic-chip clinic-chip--${visit.status}`}>
                      {t(`clinic.statuses.${visit.status}`)}
                    </span>
                    <span className="clinic-row__actions">
                      {visit.status === 'waiting' && canClinical ? (
                        <button
                          type="button"
                          className="clinic-btn clinic-btn--primary"
                          disabled={busyVisitId === visit.id}
                          onClick={() => doTransition(visit, 'in_consultation')}
                        >
                          {t('clinic.queue.start')}
                        </button>
                      ) : null}
                      {visit.status === 'in_consultation' ? (
                        <button
                          type="button"
                          className="clinic-btn clinic-btn--primary"
                          disabled={busyVisitId === visit.id}
                          onClick={() => doTransition(visit, 'completed')}
                        >
                          {t('clinic.queue.complete')}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="clinic-btn"
                        onClick={() => openChart(visit.patientId, visit.id)}
                      >
                        {t('clinic.queue.openChart')}
                      </button>
                      {visit.status === 'waiting' ? (
                        <>
                          <button
                            type="button"
                            className="clinic-btn clinic-btn--quiet"
                            disabled={busyVisitId === visit.id}
                            onClick={() => doTransition(visit, 'no_show')}
                          >
                            {t('clinic.queue.noShow')}
                          </button>
                          <button
                            type="button"
                            className="clinic-btn clinic-btn--quiet"
                            disabled={busyVisitId === visit.id}
                            onClick={() => doTransition(visit, 'cancelled')}
                          >
                            {t('clinic.cancel')}
                          </button>
                        </>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {tab === 'patients' && (
          <section aria-label={t('clinic.tabs.patients')}>
            {patientError ? <p className="clinic-alert" role="alert">{patientError}</p> : null}
            <div className="clinic-search">
              <label className="clinic-search__field">
                <Search size={16} aria-hidden />
                <input
                  value={patientQuery}
                  onChange={(e) => setPatientQuery(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') searchPatients(); }}
                  placeholder={t('clinic.patients.searchPlaceholder')}
                  inputMode="tel"
                />
              </label>
              <button type="button" className="clinic-btn" onClick={searchPatients}>
                {t('clinic.search')}
              </button>
              {canFrontDesk ? (
                <button
                  type="button"
                  className="clinic-btn clinic-btn--primary"
                  onClick={() => setShowRegister(!showRegister)}
                >
                  <UserPlus size={16} aria-hidden /> {t('clinic.patients.registerButton')}
                </button>
              ) : null}
            </div>

            {showRegister && canFrontDesk ? (
              <form className="clinic-form" onSubmit={submitRegister}>
                <h2>{t('clinic.patients.registerTitle')}</h2>
                <div className="clinic-form__grid">
                  <label>
                    <span>{t('clinic.patient.firstName')}</span>
                    <input required value={patientForm.firstName}
                      onChange={(e) => setPatientForm({ ...patientForm, firstName: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.patient.lastName')}</span>
                    <input required value={patientForm.lastName}
                      onChange={(e) => setPatientForm({ ...patientForm, lastName: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.patient.phone')}</span>
                    <input value={patientForm.phone} inputMode="tel" placeholder="+509"
                      onBlur={checkDuplicatePhone}
                      onChange={(e) => setPatientForm({ ...patientForm, phone: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.patient.secondaryPhone')}</span>
                    <input value={patientForm.secondaryPhone} inputMode="tel" placeholder="+509"
                      onChange={(e) => setPatientForm({ ...patientForm, secondaryPhone: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.patient.sex')}</span>
                    <select value={patientForm.sex}
                      onChange={(e) => setPatientForm({ ...patientForm, sex: e.target.value })}>
                      {['unknown', 'female', 'male', 'other'].map((s) => (
                        <option key={s} value={s}>{t(`clinic.sex.${s}`)}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>{t('clinic.patient.dateOfBirth')}</span>
                    <input type="date" value={patientForm.dateOfBirth}
                      onChange={(e) => setPatientForm({ ...patientForm, dateOfBirth: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.patient.ageYears')}</span>
                    <input type="number" min="0" max="130" value={patientForm.ageYears}
                      onChange={(e) => setPatientForm({ ...patientForm, ageYears: e.target.value })} />
                  </label>
                  {canClinical ? (
                  <label>
                    <span>{t('clinic.patient.bloodType')}</span>
                    <select value={patientForm.bloodType}
                      onChange={(e) => setPatientForm({ ...patientForm, bloodType: e.target.value })}>
                      <option value="">{t('clinic.patient.bloodTypeUnknown')}</option>
                      {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((b) => (
                        <option key={b} value={b}>{b}</option>
                      ))}
                    </select>
                  </label>
                  ) : null}
                  <label className="clinic-form__wide">
                    <span>{t('clinic.patient.address')}</span>
                    <input value={patientForm.address}
                      onChange={(e) => setPatientForm({ ...patientForm, address: e.target.value })} />
                  </label>
                  {canClinical ? (
                  <label className="clinic-form__wide">
                    <span>{t('clinic.patient.allergies')}</span>
                    <input value={patientForm.allergies}
                      onChange={(e) => setPatientForm({ ...patientForm, allergies: e.target.value })} />
                  </label>
                  ) : null}
                  {canClinical ? (
                  <label className="clinic-form__wide">
                    <span>{t('clinic.patient.chronicConditions')}</span>
                    <input value={patientForm.chronicConditions}
                      onChange={(e) => setPatientForm({ ...patientForm, chronicConditions: e.target.value })} />
                  </label>
                  ) : null}
                  <label>
                    <span>{t('clinic.patient.emergencyContactName')}</span>
                    <input value={patientForm.emergencyContactName}
                      onChange={(e) => setPatientForm({ ...patientForm, emergencyContactName: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.patient.emergencyContactPhone')}</span>
                    <input value={patientForm.emergencyContactPhone} inputMode="tel" placeholder="+509"
                      onChange={(e) => setPatientForm({ ...patientForm, emergencyContactPhone: e.target.value })} />
                  </label>
                  {canClinical ? (
                  <label className="clinic-form__wide">
                    <span>{t('clinic.patient.notes')}</span>
                    <input value={patientForm.notes}
                      onChange={(e) => setPatientForm({ ...patientForm, notes: e.target.value })} />
                  </label>
                  ) : null}
                </div>
                {dupWarning ? (
                  <p className="clinic-alert" role="alert">
                    {t('clinic.patients.duplicateWarning')}{' '}
                    {dupWarning.map((p) => `${p.firstName} ${p.lastName} (${p.patientCode})`).join(', ')}
                  </p>
                ) : null}
                <label className="clinic-check">
                  <input
                    type="checkbox"
                    checked={registerCheckin}
                    onChange={(e) => setRegisterCheckin(e.target.checked)}
                  />
                  <span>{t('clinic.patients.registerAndCheckin')}</span>
                </label>
                <div className="clinic-form__actions">
                  <button type="submit" className="clinic-btn clinic-btn--primary" disabled={registering}>
                    {t('clinic.patients.registerButton')}
                  </button>
                  <button type="button" className="clinic-btn clinic-btn--quiet" onClick={() => setShowRegister(false)}>
                    {t('clinic.cancel')}
                  </button>
                </div>
              </form>
            ) : null}

            {patients === null ? (
              <p className="clinic-muted">{t('clinic.loading')}</p>
            ) : patients.length === 0 ? (
              <p className="clinic-empty">{t('clinic.patients.empty')}</p>
            ) : (
              <ul className="clinic-rows">
                {patients.map((p) => (
                  <li key={p.id} className="clinic-row">
                    <span className="clinic-row__main">
                      <strong>{p.firstName} {p.lastName}</strong>
                      <span className="clinic-muted">
                        {p.patientCode}
                        {p.phone ? ` · ${p.phone}` : ''}
                        {p.ageYears != null ? ` · ${t('clinic.patient.ageShort', { age: p.ageYears })}` : ''}
                      </span>
                    </span>
                    <button type="button" className="clinic-btn" onClick={() => openChart(p.id)}>
                      {t('clinic.patients.openChart')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {patients && patientsHasMore ? (
              <div className="clinic-actions">
                <button
                  type="button"
                  className="clinic-btn"
                  onClick={loadMorePatients}
                  disabled={loadingMorePatients}
                >
                  {t('clinic.patients.loadMore')}
                </button>
              </div>
            ) : null}
          </section>
        )}

        {tab === 'chart' && (
          <section aria-label={t('clinic.tabs.chart')}>
            {chartError ? <p className="clinic-alert" role="alert">{chartError}</p> : null}
            {!chartPatient ? (
              <p className="clinic-empty">{t('clinic.chart.noPatient')}</p>
            ) : (
              <>
                <header className="clinic-chart__head">
                  <div>
                    <h2>{chartPatient.firstName} {chartPatient.lastName}</h2>
                    <p className="clinic-muted">
                      {chartPatient.patientCode}
                      {chartPatient.phone ? ` · ${chartPatient.phone}` : ''}
                      {' · '}{t(`clinic.sex.${chartPatient.sex}`)}
                      {chartPatient.dateOfBirth ? ` · ${chartPatient.dateOfBirth}` : ''}
                      {chartPatient.ageYears != null ? ` · ${t('clinic.patient.ageShort', { age: chartPatient.ageYears })}` : ''}
                      {canClinical && chartPatient.bloodType ? ` · ${chartPatient.bloodType}` : ''}
                    </p>
                  </div>
                  {canClinical && chartPatient.allergies ? (
                    <span className="clinic-chip clinic-chip--alert">
                      <AlertTriangle size={14} aria-hidden /> {t('clinic.chart.allergies')}: {chartPatient.allergies}
                    </span>
                  ) : null}
                  {canFrontDesk || canClinical ? (
                    <button type="button" className="clinic-btn" onClick={openProfileEditor}>
                      {t('clinic.chart.editProfile')}
                    </button>
                  ) : null}
                </header>
                {canManageStaff ? (
                  <div className="clinic-panel">
                    <h3>{t('clinic.chartTools.title')}</h3>
                    {chartToolError ? <p className="clinic-alert" role="alert">{chartToolError}</p> : null}
                    {chartToolNote ? <p className="clinic-muted">{chartToolNote}</p> : null}
                    <div className="clinic-form__grid">
                      <label>
                        <span>{t('clinic.chartTools.mergeLabel')}</span>
                        <input
                          value={mergeCode}
                          onChange={(e) => { setMergeCode(e.target.value); setMergeTarget(null); }}
                          placeholder={t('clinic.chartTools.mergePlaceholder')}
                        />
                      </label>
                    </div>
                    <div className="clinic-form__actions">
                      <button type="button" className="clinic-btn" onClick={doMergePatient} disabled={chartToolBusy}>
                        {mergeTarget
                          ? t('clinic.chartTools.mergeConfirm', {
                            name: `${mergeTarget.firstName} ${mergeTarget.lastName}`,
                            code: mergeTarget.patientCode,
                          })
                          : t('clinic.chartTools.mergeFind')}
                      </button>
                      {mergeTarget ? (
                        <button type="button" className="clinic-btn clinic-btn--quiet"
                          onClick={() => setMergeTarget(null)}>
                          {t('clinic.cancel')}
                        </button>
                      ) : null}
                      <button type="button" className="clinic-btn clinic-btn--quiet"
                        onClick={doDeletePatient} disabled={chartToolBusy}>
                        {deleteArmed ? t('clinic.chartTools.deleteConfirm') : t('clinic.chartTools.delete')}
                      </button>
                      {deleteArmed ? (
                        <button type="button" className="clinic-btn clinic-btn--quiet"
                          onClick={() => setDeleteArmed(false)}>
                          {t('clinic.cancel')}
                        </button>
                      ) : null}
                    </div>
                    <p className="clinic-muted">{t('clinic.chartTools.hint')}</p>
                  </div>
                ) : null}
                {profileOpen && profileForm ? (
                  <form className="clinic-form" onSubmit={saveProfile}>
                    <h3>{t('clinic.chart.profileTitle')}</h3>
                    <div className="clinic-form__grid">
                      <label>
                        <span>{t('clinic.patient.firstName')}</span>
                        <input required disabled={!canFrontDesk} value={profileForm.firstName}
                          onChange={(e) => setProfileForm({ ...profileForm, firstName: e.target.value })} />
                      </label>
                      <label>
                        <span>{t('clinic.patient.lastName')}</span>
                        <input required disabled={!canFrontDesk} value={profileForm.lastName}
                          onChange={(e) => setProfileForm({ ...profileForm, lastName: e.target.value })} />
                      </label>
                      <label>
                        <span>{t('clinic.patient.phone')}</span>
                        <input disabled={!canFrontDesk} value={profileForm.phone} inputMode="tel" placeholder="+509"
                          onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })} />
                      </label>
                      <label>
                        <span>{t('clinic.patient.secondaryPhone')}</span>
                        <input disabled={!canFrontDesk} value={profileForm.secondaryPhone} inputMode="tel" placeholder="+509"
                          onChange={(e) => setProfileForm({ ...profileForm, secondaryPhone: e.target.value })} />
                      </label>
                      <label>
                        <span>{t('clinic.patient.sex')}</span>
                        <select disabled={!canFrontDesk} value={profileForm.sex}
                          onChange={(e) => setProfileForm({ ...profileForm, sex: e.target.value })}>
                          {['unknown', 'female', 'male', 'other'].map((s) => (
                            <option key={s} value={s}>{t(`clinic.sex.${s}`)}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>{t('clinic.patient.dateOfBirth')}</span>
                        <input type="date" disabled={!canFrontDesk} value={profileForm.dateOfBirth}
                          onChange={(e) => setProfileForm({ ...profileForm, dateOfBirth: e.target.value })} />
                      </label>
                      <label>
                        <span>{t('clinic.patient.ageYears')}</span>
                        <input type="number" min="0" max="130" disabled={!canFrontDesk} value={profileForm.ageYears}
                          onChange={(e) => setProfileForm({ ...profileForm, ageYears: e.target.value })} />
                      </label>
                      {canClinical ? (
                      <label>
                        <span>{t('clinic.patient.bloodType')}</span>
                        <select value={profileForm.bloodType}
                          onChange={(e) => setProfileForm({ ...profileForm, bloodType: e.target.value })}>
                          <option value="">{t('clinic.patient.bloodTypeUnknown')}</option>
                          {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((b) => (
                            <option key={b} value={b}>{b}</option>
                          ))}
                        </select>
                      </label>
                      ) : null}
                      <label className="clinic-form__wide">
                        <span>{t('clinic.patient.address')}</span>
                        <input disabled={!canFrontDesk} value={profileForm.address}
                          onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })} />
                      </label>
                      {canClinical ? (
                      <label className="clinic-form__wide">
                        <span>{t('clinic.patient.allergies')}</span>
                        <input value={profileForm.allergies}
                          onChange={(e) => setProfileForm({ ...profileForm, allergies: e.target.value })} />
                      </label>
                      ) : null}
                      {canClinical ? (
                      <label className="clinic-form__wide">
                        <span>{t('clinic.patient.chronicConditions')}</span>
                        <input value={profileForm.chronicConditions}
                          onChange={(e) => setProfileForm({ ...profileForm, chronicConditions: e.target.value })} />
                      </label>
                      ) : null}
                      <label>
                        <span>{t('clinic.patient.emergencyContactName')}</span>
                        <input disabled={!canFrontDesk} value={profileForm.emergencyContactName}
                          onChange={(e) => setProfileForm({ ...profileForm, emergencyContactName: e.target.value })} />
                      </label>
                      <label>
                        <span>{t('clinic.patient.emergencyContactPhone')}</span>
                        <input disabled={!canFrontDesk} value={profileForm.emergencyContactPhone} inputMode="tel" placeholder="+509"
                          onChange={(e) => setProfileForm({ ...profileForm, emergencyContactPhone: e.target.value })} />
                      </label>
                      {canClinical ? (
                      <label className="clinic-form__wide">
                        <span>{t('clinic.patient.notes')}</span>
                        <input value={profileForm.notes}
                          onChange={(e) => setProfileForm({ ...profileForm, notes: e.target.value })} />
                      </label>
                      ) : null}
                    </div>
                    <div className="clinic-form__actions">
                      <button type="submit" className="clinic-btn clinic-btn--primary" disabled={savingProfile}>
                        {t('clinic.chart.saveProfile')}
                      </button>
                      <button type="button" className="clinic-btn clinic-btn--quiet" onClick={() => setProfileOpen(false)}>
                        {t('clinic.cancel')}
                      </button>
                    </div>
                  </form>
                ) : null}
                {canClinical && chartPatient.chronicConditions ? (
                  <p className="clinic-chart__fact">
                    <strong>{t('clinic.patient.chronicConditions')}:</strong> {chartPatient.chronicConditions}
                  </p>
                ) : null}
                {chartPatient.address ? (
                  <p className="clinic-chart__fact">
                    <strong>{t('clinic.patient.address')}:</strong> {chartPatient.address}
                  </p>
                ) : null}
                {chartPatient.emergencyContactName ? (
                  <p className="clinic-chart__fact">
                    <strong>{t('clinic.patient.emergencyContactName')}:</strong>{' '}
                    {chartPatient.emergencyContactName}
                    {chartPatient.emergencyContactPhone ? ` · ${chartPatient.emergencyContactPhone}` : ''}
                  </p>
                ) : null}

                <div className="clinic-chart__layout">
                  <div className="clinic-chart__visits">
                    <h3>{t('clinic.chart.visitHistory')}</h3>
                    {chartVisits === null ? (
                      <p className="clinic-muted">{t('clinic.loading')}</p>
                    ) : chartVisits.length === 0 ? (
                      <p className="clinic-empty">{t('clinic.chart.noVisits')}</p>
                    ) : (
                      <ul className="clinic-rows">
                        {chartVisits.map((v) => (
                          <li key={v.id}>
                            <button
                              type="button"
                              className={`clinic-row clinic-row--button ${activeVisit?.id === v.id ? 'is-active' : ''}`}
                              onClick={() => selectVisit(v)}
                            >
                              <span className="clinic-row__main">
                                <strong>{v.visitDate} · #{v.queueToken ?? ''}</strong>
                                <span className="clinic-muted">{t(`clinic.visitTypes.${v.visitType}`)}</span>
                              </span>
                              <span className={`clinic-chip clinic-chip--${v.status}`}>
                                {t(`clinic.statuses.${v.status}`)}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="clinic-chart__encounter">
                    {!activeVisit ? (
                      <p className="clinic-empty">{t('clinic.chart.selectVisit')}</p>
                    ) : (
                      <>
                        <h3>
                          {t('clinic.chart.encounterTitle')} · {activeVisit.visitDate} · #{activeVisit.queueToken ?? ''}
                        </h3>
                        <p>
                          <span className={`clinic-chip clinic-chip--${activeVisit.status}`}>
                            {t(`clinic.statuses.${activeVisit.status}`)}
                          </span>
                        </p>
                        {canClinical && encounter ? (
                          <div className="clinic-form__actions">
                            <button type="button" className="clinic-btn" disabled={visitRxPanel.status !== 'ready' || (canLab && visitLabOrdersPanel.status !== 'ready')} onClick={() => printChartSheet('summary')}>
                              {t('clinic.chart.printVisitSummary')}
                            </button>
                          </div>
                        ) : null}
                        {canClinical && encounter ? (
                          <div className="clinic-form">
                            <fieldset className="clinic-vitals">
                              <legend>{t('clinic.vitals.title')}</legend>
                              <div className="clinic-form__grid">
                                {VITAL_KEYS.map((key) => (
                                  <label key={key}>
                                    <span>{t(`clinic.vitals.${key}`)}</span>
                                    <input
                                      type="number"
                                      step="any"
                                      value={encounter.vitals[key]}
                                      disabled={!canClinical}
                                      onChange={(e) => touchEncounter({
                                        ...encounter,
                                        vitals: { ...encounter.vitals, [key]: e.target.value },
                                      })}
                                    />
                                  </label>
                                ))}
                              </div>
                            </fieldset>
                            <label>
                              <span>{t('clinic.checkin.chiefComplaint')}</span>
                              <input
                                value={encounter.chiefComplaint}
                                disabled={!canClinical}
                                onChange={(e) => touchEncounter({ ...encounter, chiefComplaint: e.target.value })}
                              />
                            </label>
                            <label>
                              <span>{t('clinic.chart.diagnosis')}</span>
                              <input
                                value={encounter.diagnosis}
                                disabled={!canClinical}
                                onChange={(e) => touchEncounter({ ...encounter, diagnosis: e.target.value })}
                              />
                            </label>
                            <label>
                              <span>{t('clinic.chart.diagnosisNotes')}</span>
                              <textarea
                                rows={3}
                                value={encounter.diagnosisNotes}
                                disabled={!canClinical}
                                onChange={(e) => touchEncounter({ ...encounter, diagnosisNotes: e.target.value })}
                              />
                            </label>
                            <label>
                              <span>{t('clinic.chart.treatmentNotes')}</span>
                              <textarea
                                rows={3}
                                value={encounter.treatmentNotes}
                                disabled={!canClinical}
                                onChange={(e) => touchEncounter({ ...encounter, treatmentNotes: e.target.value })}
                              />
                            </label>
                            {canClinical && activeVisit.status !== 'completed'
                              && activeVisit.status !== 'cancelled' ? (
                              <div className="clinic-form__actions">
                                <button
                                  type="button"
                                  className="clinic-btn clinic-btn--primary"
                                  onClick={saveEncounter}
                                  disabled={savingEncounter}
                                >
                                  {t('clinic.chart.save')}
                                </button>
                                {encounterSaved ? <span className="clinic-saved" role="status">{t('clinic.chart.saved')}</span> : null}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                        {(canClinical || canPharmacy) ? <div className="clinic-panel">
                          <h3>{t('clinic.chart.prescriptions')}</h3>
            {canClinical&&hasClinicPendingOperation(clinicId,'prescription')?<button type="button" className="clinic-btn" disabled={savingEncounter} onClick={()=>resolvePendingOperation('prescription')}>{t('clinic.safety.checkPendingOperation')}</button>:null}
            {pendingResolution?.kind==='prescription'?<p role="status">{pendingResolution.message}</p>:null}
                          {visitRxPanel.status !== "ready" ? panelStatus(visitRxPanel, t) : visitRx.length === 0 ? (
                            <p className="clinic-empty">{t('clinic.chart.prescriptionsEmpty')}</p>
                          ) : (
                            <ul className="clinic-rows">
                              {visitRx.map((rx) => (
                                <li key={rx.id} className="clinic-row">
                                  <span className="clinic-row__main">
                                    <strong>{rx.medicationName}{rx.strength ? ` ${rx.strength}` : ''}</strong>
                                    <span className="clinic-muted">
                                      {[rx.instructions.dosage, rx.instructions.frequency, rx.instructions.duration]
                                        .filter(Boolean).join(' · ')}
                                    </span>
                                  </span>
                                  <span className="clinic-chip">
                                    {rx.quantityDispensed} / {rx.quantityPrescribed} {rx.unitLabel}
                                  </span>
                                  <span className="clinic-chip">{t(`clinic.pharmacy.rxStatuses.${rx.status}`)}</span>
                                  {canCancelRx && ['pending', 'partially_dispensed'].includes(rx.status) ? (
                                    <button type="button" className="clinic-btn clinic-btn--quiet" disabled={pharmacyBusy} onClick={() => doCancelRx(rx)}>
                                      {t('clinic.pharmacy.cancelPrescription')}
                                    </button>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          )}
                          {canClinical && !['completed', 'cancelled', 'no_show'].includes(activeVisit.status) ? (
                            <form onSubmit={submitPrescription}>
                              <div className="clinic-form__grid">
                                <label>
                                  <span>{t('clinic.pharmacy.medName')}</span>
                                  <select
                                    required
                                    value={rxForm.medicationId}
                                    onChange={(e) => setRxForm({ ...rxForm, medicationId: e.target.value })}
                                  >
                                    <option value="">{t('clinic.chart.chooseMedication')}</option>
                                    {(medications || []).map((med) => (
                                      <option key={med.id} value={med.id}>
                                        {med.name}{med.strength ? ` ${med.strength}` : ''} ({med.usableStock} {med.unitLabel})
                                      </option>
                                    ))}
                                  </select>
                                </label>
                                <label>
                                  <span>{t('clinic.pharmacy.quantity')}</span>
                                  <input required type="number" min="1" value={rxForm.quantity} onChange={(e) => setRxForm({ ...rxForm, quantity: e.target.value })} />
                                </label>
                                <label>
                                  <span>{t('clinic.chart.dosage')}</span>
                                  <input value={rxForm.dosage} onChange={(e) => setRxForm({ ...rxForm, dosage: e.target.value })} />
                                </label>
                                <label>
                                  <span>{t('clinic.chart.frequency')}</span>
                                  <input value={rxForm.frequency} onChange={(e) => setRxForm({ ...rxForm, frequency: e.target.value })} />
                                </label>
                                <label>
                                  <span>{t('clinic.chart.duration')}</span>
                                  <input value={rxForm.duration} onChange={(e) => setRxForm({ ...rxForm, duration: e.target.value })} />
                                </label>
                                <label>
                                  <span>{t('clinic.chart.rxNotes')}</span>
                                  <input value={rxForm.notes} onChange={(e) => setRxForm({ ...rxForm, notes: e.target.value })} />
                                </label>
                              </div>
                              <div className="clinic-form__actions">
                                <button type="submit" className="clinic-btn clinic-btn--primary" disabled={savingEncounter || visitRxPanel.status !== 'ready'}>
                                  {t('clinic.chart.prescribe')}
                                </button>
                                {visitRx.length > 0 ? (
                                  <button type="button" className="clinic-btn" onClick={() => printChartSheet('rx')}>
                                    {t('clinic.chart.printPrescription')}
                                  </button>
                                ) : null}
                              </div>
                            </form>
                          ) : null}
                        </div> : null}
                      </>
                    )}
                  </div>
                </div>
                        {activeVisit && canLab ? (
                        <div className="clinic-panel">
                          <h3>{t('clinic.chart.labOrders')}</h3>
                          {visitLabOrdersPanel.status !== "ready" ? panelStatus(visitLabOrdersPanel, t) : visitLabOrders.length === 0 ? (
                            <p className="clinic-empty">{t('clinic.chart.labEmpty')}</p>
                          ) : (
                            <ul className="clinic-rows">
                              {visitLabOrders.map((order) => (
                                <li key={order.id} className="clinic-row clinic-row--wrap">
                                  <span className="clinic-row__main">
                                    <strong>{order.testName}</strong>
                                    <span className="clinic-muted">
                                      {order.sampleCode ? `${order.sampleCode} · ` : ''}
                                      {order.status === 'resulted'
                                        ? `${order.resultValue} ${order.unitLabel || ''} (${t(`clinic.lab.flags.${order.resultFlag}`)})`
                                        : ''}
                                    </span>
                                    {(order.amendments || []).map((amendment) => (
                                      <span key={amendment.id} className="clinic-muted">
                                        {t('clinic.lab.previousResult')}: {amendment.previousValue}
                                        {amendment.previousFlag ? ` (${t(`clinic.lab.flags.${amendment.previousFlag}`)})` : ''}
                                        {` · ${amendment.reason}`}
                                      </span>
                                    ))}
                                  </span>
                                  <span className="clinic-chip">{t(`clinic.lab.statuses.${order.status}`)}</span>
                                  {(order.amendments || []).length ? (
                                    <span className="clinic-chip clinic-chip--alert">
                                      {t('clinic.lab.corrected', { count: order.amendments.length })}
                                    </span>
                                  ) : null}
                                  {canLab && order.status === 'resulted' ? (
                                    <button
                                      type="button"
                                      className="clinic-btn clinic-btn--quiet"
                                      onClick={() => setAmendForm({
                                        orderId: order.id,
                                        resultValue: order.resultValue || '',
                                        resultFlag: order.resultFlag || 'normal',
                                        notes: order.resultNotes || '',
                                        reason: '',
                                      })}
                                    >
                                      {t('clinic.lab.correctResult')}
                                    </button>
                                  ) : null}
                                  {amendForm.orderId === order.id ? (
                                    <form className="clinic-form clinic-form--inline" onSubmit={submitAmend}>
                                      <div className="clinic-form__grid">
                                        <label>
                                          <span>{t('clinic.lab.resultValue')}</span>
                                          <input required value={amendForm.resultValue}
                                            onChange={(e) => setAmendForm({ ...amendForm, resultValue: e.target.value })} />
                                        </label>
                                        <label>
                                          <span>{t('clinic.lab.flag')}</span>
                                          <select value={amendForm.resultFlag}
                                            onChange={(e) => setAmendForm({ ...amendForm, resultFlag: e.target.value })}>
                                            {RESULT_FLAGS.map((flag) => (
                                              <option key={flag} value={flag}>{t(`clinic.lab.flags.${flag}`)}</option>
                                            ))}
                                          </select>
                                        </label>
                                        <label>
                                          <span>{t('clinic.lab.notes')}</span>
                                          <input value={amendForm.notes}
                                            onChange={(e) => setAmendForm({ ...amendForm, notes: e.target.value })} />
                                        </label>
                                        <label>
                                          <span>{t('clinic.lab.amendReason')}</span>
                                          <input required value={amendForm.reason}
                                            onChange={(e) => setAmendForm({ ...amendForm, reason: e.target.value })} />
                                        </label>
                                      </div>
                                      <div className="clinic-form__actions">
                                        <button type="submit" className="clinic-btn clinic-btn--primary" disabled={labBusy}>
                                          {t('clinic.lab.correctResult')}
                                        </button>
                                      </div>
                                    </form>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          )}
                          {canClinical && !['completed', 'cancelled', 'no_show'].includes(activeVisit.status) ? (
                            <form onSubmit={submitLabOrder}>
                              <div className="clinic-form__grid">
                                <label>
                                  <span>{t('clinic.lab.testName')}</span>
                                  <select
                                    required
                                    value={labOrderForm.labTestId}
                                    onChange={(e) => setLabOrderForm({ labTestId: e.target.value })}
                                  >
                                    <option value="">{t('clinic.chart.chooseTest')}</option>
                                    {(labTests || []).map((test) => (
                                      <option key={test.id} value={test.id}>{test.name}</option>
                                    ))}
                                  </select>
                                </label>
                              </div>
                              <div className="clinic-form__actions">
                                <button type="submit" className="clinic-btn" disabled={savingEncounter}>
                                  {t('clinic.chart.orderLab')}
                                </button>
                              </div>
                            </form>
                          ) : null}
                        </div>
                        ) : null}
                        {canFrontDesk ? <div className="clinic-panel">
                          <h3>{t('clinic.reminders.title')}</h3>
                          {patientReminders.filter((r) => r.status === 'scheduled').length === 0 ? (
                            <p className="clinic-empty">{t('clinic.reminders.noneScheduled')}</p>
                          ) : (
                            <ul className="clinic-rows">
                              {patientReminders.filter((r) => r.status === 'scheduled').map((reminder) => (
                                <li key={reminder.id} className="clinic-row">
                                  <span className="clinic-row__main">
                                    <strong>{reminder.dueDate}</strong>
                                    <span className="clinic-muted">{reminderMessageFor(role,reminder.message) || ''}</span>
                                  </span>
                                  <span className="clinic-chip">{t(`clinic.reminders.kinds.${reminder.kind}`)}</span>
                                  <button type="button" className="clinic-btn clinic-btn--quiet" onClick={() => doReminderAction(reminder, 'cancel')}>
                                    {t('clinic.reminders.cancel')}
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                          <form onSubmit={submitFollowUp}>
                            <div className="clinic-form__grid">
                              <label>
                                <span>{t('clinic.reminders.dueDate')}</span>
                                <input required type="date" value={followForm.dueDate}
                                  onChange={(e) => setFollowForm({ ...followForm, dueDate: e.target.value })} />
                              </label>
                              <label>
                                <span>{t('clinic.reminders.kind')}</span>
                                <select value={followForm.kind}
                                  onChange={(e) => setFollowForm({ ...followForm, kind: e.target.value })}>
                                  {['follow_up', 'medication', 'lab_result', 'appointment', 'custom'].map((kind) => (
                                    <option key={kind} value={kind}>{t(`clinic.reminders.kinds.${kind}`)}</option>
                                  ))}
                                </select>
                              </label>
                              {canClinical ? (
                                <label>
                                  <span>{t('clinic.reminders.message')}</span>
                                  <input value={followForm.message}
                                    onChange={(e) => setFollowForm({ ...followForm, message: e.target.value })} />
                                </label>
                              ) : null}
                            </div>
                            <div className="clinic-form__actions">
                              <button type="submit" className="clinic-btn" disabled={savingEncounter}>
                                {t('clinic.reminders.schedule')}
                              </button>
                            </div>
                          </form>
                        </div> : null}
                        {(role === 'owner' || role === 'admin') ? (
                          <div className="clinic-panel">
                            <h3>{t('clinic.chart.accessTitle')}</h3>
                            {accessLogPanel.status !== "ready" ? panelStatus(accessLogPanel, t) : accessLog.length === 0 ? (
                              <p className="clinic-empty">{t('clinic.chart.accessEmpty')}</p>
                            ) : (
                              <ul className="clinic-rows">
                                {accessLog.map((entry) => (
                                  <li key={entry.id} className="clinic-row">
                                    <span className="clinic-row__main">
                                      <strong>{entry.actorName || entry.actorUserId}</strong>
                                      <span className="clinic-muted">{entry.actorRole}</span>
                                    </span>
                                    <span className="clinic-muted">
                                      {new Date(entry.createdAt).toLocaleString()}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        ) : null}
                {chartPatient && visitRx.length > 0 && chartPrint === 'rx' ? (
                  <div className="clinic-print-sheet" data-track-private aria-hidden="true">
                    <h2>{clinic.name}</h2>
                    <p>{chartPatient.firstName} {chartPatient.lastName} · {chartPatient.patientCode}</p>
                    <p>{activeVisit?.visitDate || ''}</p>
                    <h3>{t('clinic.chart.prescriptions')}</h3>
                    <ul>
                      {visitRx.map((rx) => (
                        <li key={rx.id}>
                          <strong>{rx.medicationName}{rx.strength ? ` ${rx.strength}` : ''}</strong>
                          {' '}{rx.quantityPrescribed} {rx.unitLabel}
                          {[rx.instructions.dosage, rx.instructions.frequency, rx.instructions.duration, rx.instructions.notes]
                            .filter(Boolean).length ? (
                            <span>: {[rx.instructions.dosage, rx.instructions.frequency, rx.instructions.duration, rx.instructions.notes]
                              .filter(Boolean).join(', ')}</span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    <p className="clinic-print-sheet__footer">{t('clinic.poweredBy')}</p>
                  </div>
                ) : null}
                {chartPatient && activeVisit && encounter && chartPrint === 'summary' ? (
                  <div className="clinic-print-sheet" data-track-private aria-hidden="true">
                    <h2>{clinic.name}</h2>
                    <p>{chartPatient.firstName} {chartPatient.lastName} · {chartPatient.patientCode}</p>
                    <p>{activeVisit.visitDate || ''}</p>
                    <h3>{t('clinic.chart.summaryTitle')}</h3>
                    {encounter.chiefComplaint ? (
                      <p><strong>{t('clinic.checkin.chiefComplaint')}:</strong> {encounter.chiefComplaint}</p>
                    ) : null}
                    {VITAL_KEYS.some((key) => encounter.vitals[key] !== '' && encounter.vitals[key] !== null && encounter.vitals[key] !== undefined) ? (
                      <>
                        <h4>{t('clinic.vitals.title')}</h4>
                        <ul>
                          {VITAL_KEYS.filter((key) => encounter.vitals[key] !== '' && encounter.vitals[key] !== null && encounter.vitals[key] !== undefined).map((key) => (
                            <li key={key}>{t(`clinic.vitals.${key}`)}: {encounter.vitals[key]}</li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                    {encounter.diagnosis ? (
                      <p><strong>{t('clinic.chart.diagnosis')}:</strong> {encounter.diagnosis}</p>
                    ) : null}
                    {encounter.diagnosisNotes ? (
                      <p><strong>{t('clinic.chart.diagnosisNotes')}:</strong> {encounter.diagnosisNotes}</p>
                    ) : null}
                    {encounter.treatmentNotes ? (
                      <p><strong>{t('clinic.chart.treatmentNotes')}:</strong> {encounter.treatmentNotes}</p>
                    ) : null}
                    {visitRx.length > 0 ? (
                      <>
                        <h4>{t('clinic.chart.prescriptions')}</h4>
                        <ul>
                          {visitRx.map((rx) => (
                            <li key={rx.id}>
                              <strong>{rx.medicationName}{rx.strength ? ` ${rx.strength}` : ''}</strong>
                              {' '}{rx.quantityPrescribed} {rx.unitLabel}
                              {[rx.instructions.dosage, rx.instructions.frequency, rx.instructions.duration, rx.instructions.notes]
                                .filter(Boolean).length ? (
                                <span>: {[rx.instructions.dosage, rx.instructions.frequency, rx.instructions.duration, rx.instructions.notes]
                                  .filter(Boolean).join(', ')}</span>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                    <p className="clinic-print-sheet__footer">{t('clinic.poweredBy')}</p>
                  </div>
                ) : null}
              </>
            )}
          </section>
        )}

        {tab === 'appointments' && (
          <section aria-label={t('clinic.tabs.appointments')}>
            {overdueAppts.length ? (
              <div className="clinic-panel clinic-panel--alert">
                <h3>{t('clinic.appointments.overdueTitle')}</h3>
                <ul className="clinic-rows">
                  {overdueAppts.map((a) => (
                    <li key={a.id} className="clinic-row">
                      <span className="clinic-row__main">
                        <strong>{a.patientCode}</strong>
                        <span className="clinic-muted">
                          {a.appointmentDate}{a.appointmentTime ? ` · ${a.appointmentTime}` : ''}
                          {a.reason ? ` · ${a.reason}` : ''}
                        </span>
                      </span>
                      {canFrontDesk ? (
                        <>
                          <button type="button" className="clinic-btn clinic-btn--primary" disabled={apptBusy} onClick={() => doArrive(a)}>
                            {t('clinic.appointments.arrive')}
                          </button>
                          <button type="button" className="clinic-btn clinic-btn--quiet" disabled={apptBusy || !canMarkAppointmentNoShow(a,clinic.timezone)} onClick={() => doApptStatus(a, 'no_show')}>
                            {t('clinic.queue.noShow')}
                          </button>
                          <button type="button" className="clinic-btn clinic-btn--quiet" disabled={apptBusy} onClick={() => doApptStatus(a, 'cancelled')}>
                            {t('clinic.cancel')}
                          </button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {canFrontDesk ? <div className="clinic-panel">
              <h3>{t('clinic.reminders.dueTitle')}</h3>
              {reminderError ? <p className="clinic-alert" role="alert">{reminderError}</p> : null}
              {dueReminders === null ? (
                <p className="clinic-muted">{t('clinic.loading')}</p>
              ) : dueReminders.length === 0 ? (
                <p className="clinic-empty">{t('clinic.reminders.dueEmpty')}</p>
              ) : (
                <ul className="clinic-rows">
                  {dueReminders.map((reminder) => (
                    <li key={reminder.id} className="clinic-row">
                      <span className="clinic-row__main">
                        <strong>{reminder.patientName || reminder.patientCode}</strong>
                        <span className="clinic-muted">
                          {reminder.dueDate} · {reminder.phone || ''}
                          {reminderMessageFor(role,reminder.message) ? ` · ${reminderMessageFor(role,reminder.message)}` : ''}
                        </span>
                      </span>
                      <span className="clinic-chip">{t(`clinic.reminders.kinds.${reminder.kind}`)}</span>
                      {reminderWhatsAppUrl(reminder.phone) ? (
                        <a
                          className="clinic-btn clinic-btn--primary"
                          href={reminderWhatsAppUrl(reminder.phone)}
                          target="_blank"
                          rel="noopener noreferrer"
                          referrerPolicy="no-referrer"
                        >
                          {t('clinic.reminders.whatsapp')}
                        </a>
                      ) : null}
                      <button type="button" className="clinic-btn" onClick={() => doReminderAction(reminder, 'sent')}>
                        {t('clinic.reminders.markSent')}
                      </button>
                      <button type="button" className="clinic-btn clinic-btn--quiet" onClick={() => doReminderAction(reminder, 'done')}>
                        {t('clinic.reminders.markDone')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div> : null}
            {apptError ? <p className="clinic-alert" role="alert">{apptError}</p> : null}
            {canFrontDesk&&hasClinicPendingOperation(clinicId,'appointment')?<button type="button" className="clinic-btn" disabled={apptBusy} onClick={()=>resolvePendingOperation('appointment')}>{t('clinic.safety.checkPendingOperation')}</button>:null}
            {pendingResolution?.kind==='appointment'?<p role="status">{pendingResolution.message}</p>:null}
            <div className="clinic-actions">
              <label>
                <span>{t('clinic.appointments.date')}</span>
                <input
                  type="date"
                  value={apptDate}
                  onChange={(e) => { ++apptRequest.current; setAppointments(null); setApptDate(e.target.value); }}
                />
              </label>
            </div>
            {canFrontDesk ? (
              <form className="clinic-form" onSubmit={submitAppointment}>
                <h3>{t('clinic.appointments.bookTitle')}</h3>
                <div className="clinic-search">
                  <label className="clinic-search__field">
                    <Search size={16} aria-hidden />
                    <input
                      value={apptQuery}
                      onChange={(e) => { ++selection.current.appointment; setApptPatient(null); setApptResults(null); setApptQuery(e.target.value); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); searchApptPatient(); } }}
                      placeholder={t('clinic.checkin.searchPlaceholder')}
                      inputMode="tel"
                    />
                  </label>
                  <button type="button" className="clinic-btn" onClick={searchApptPatient}>
                    {t('clinic.search')}
                  </button>
                </div>
                {apptResults !== null && !apptPatient ? (
                  apptResults.length === 0 ? (
                    <p className="clinic-muted">{t('clinic.checkin.notFound')}</p>
                  ) : (
                    <ul className="clinic-rows">
                      {apptResults.map((p) => (
                        <li key={p.id} className="clinic-row">
                          <span className="clinic-row__main">
                            <strong>{p.firstName} {p.lastName}</strong>
                            <span className="clinic-muted">{p.patientCode} · {p.phone || ''}</span>
                          </span>
                          <button type="button" className="clinic-btn" onClick={() => setApptPatient(p)}>
                            {t('clinic.checkin.select')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}
                {apptPatient ? (
                  <p className="clinic-muted">
                    {t('clinic.appointments.forPatient')}: <strong>{apptPatient.firstName} {apptPatient.lastName}</strong> ({apptPatient.patientCode})
                  </p>
                ) : null}
                <div className="clinic-form__grid">
                  <label>
                    <span>{t('clinic.appointments.date')}</span>
                    <input
                      type="date"
                      value={apptForm.date || apptDate}
                      onChange={(e) => setApptForm({ ...apptForm, date: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{t('clinic.appointments.time')}</span>
                    <input
                      type="time"
                      value={apptForm.time}
                      onChange={(e) => setApptForm({ ...apptForm, time: e.target.value })}
                    />
                  </label>
                  <label className="clinic-form__wide">
                    <span>{t('clinic.appointments.reason')}</span>
                    <input
                      value={apptForm.reason}
                      onChange={(e) => setApptForm({ ...apptForm, reason: e.target.value })}
                    />
                  </label>
                </div>
                <div className="clinic-form__actions">
                  <button type="submit" className="clinic-btn clinic-btn--primary" disabled={apptBusy || !apptPatient}>
                    {t('clinic.appointments.bookButton')}
                  </button>
                </div>
              </form>
            ) : null}
            {appointments === null ? (
              <p className="clinic-muted">{t('clinic.loading')}</p>
            ) : appointments.length === 0 ? (
              <p className="clinic-empty">{t('clinic.appointments.empty')}</p>
            ) : (
              <ul className="clinic-rows">
                {appointments.map((a) => (
                  <li key={a.id} className="clinic-row">
                    <span className="clinic-row__token">{a.appointmentTime || '·'}</span>
                    <span className="clinic-row__main">
                      <strong>{a.patientCode}</strong>
                      {a.reason ? <span className="clinic-muted">{a.reason}</span> : null}
                    </span>
                    <span className={`clinic-chip clinic-chip--${a.status === 'scheduled' ? 'waiting' : a.status === 'arrived' ? 'in_consultation' : 'cancelled'}`}>
                      {t(`clinic.appointments.statuses.${a.status}`)}
                    </span>
                    {canFrontDesk && a.status === 'scheduled' ? (
                      <>
                        <button type="button" className="clinic-btn clinic-btn--primary" disabled={apptBusy} onClick={() => doArrive(a)}>
                          {t('clinic.appointments.arrive')}
                        </button>
                        <button type="button" className="clinic-btn" disabled={apptBusy || !canMarkAppointmentNoShow(a,clinic.timezone)} onClick={() => doApptStatus(a, 'no_show')}>
                          {t('clinic.queue.noShow')}
                        </button>
                        <button type="button" className="clinic-btn clinic-btn--quiet" disabled={apptBusy} onClick={() => doApptStatus(a, 'cancelled')}>
                          {t('clinic.cancel')}
                        </button>
                      </>
                    ) : null}
                    <button type="button" className="clinic-btn" onClick={() => openChart(a.patientId)}>
                      {t('clinic.patients.openChart')}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {tab === 'pharmacy' && (
          <section aria-label={t('clinic.tabs.pharmacy')}>
            {pharmacyError ? <p className="clinic-alert" role="alert">{pharmacyError}</p> : null}
            {canPharmacy&&hasClinicPendingOperation(clinicId,'receive')?<button type="button" className="clinic-btn" disabled={pharmacyBusy} onClick={()=>resolvePendingOperation('receive')}>{t('clinic.safety.checkPendingOperation')}</button>:null}
            {pendingResolution?.kind==='receive'?<p role="status">{pendingResolution.message}</p>:null}
            {medicationPanel.status !== 'ready' ? panelStatus(medicationPanel, t) : null}
            {canPharmacy&&hasClinicPendingOperation(clinicId,'dispense')?<button type="button" className="clinic-btn" disabled={pharmacyBusy} onClick={()=>resolvePendingOperation('dispense')}>{t('clinic.safety.checkPendingOperation')}</button>:null}
            {pendingResolution?.kind==='dispense'?<p role="status">{pendingResolution.message}</p>:null}
            {expiryPanel.status !== "ready" ? panelStatus(expiryPanel, t) : expiring.length > 0 ? (
              <div className="clinic-panel">
                <h3>{t('clinic.pharmacy.expiringTitle')}</h3>
                <ul className="clinic-rows">
                  {expiring.map((lot) => (
                    <li key={lot.id} className="clinic-row">
                      <span className="clinic-row__main">
                        <strong>{lot.medicationName}{lot.strength ? ` ${lot.strength}` : ''}</strong>
                        <span className="clinic-muted">
                          {lot.batchNumber ? `${t('clinic.pharmacy.batch')} ${lot.batchNumber} · ` : ''}
                          {lot.quantityOnHand} {lot.unitLabel}
                        </span>
                      </span>
                      <span className={`clinic-chip ${lot.expired ? 'clinic-chip--alert' : ''}`}>
                        {lot.expired ? t('clinic.pharmacy.expired') : t('clinic.pharmacy.expires')} {lot.expiresOn}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="clinic-panel">
              <h3>{t('clinic.pharmacy.pendingTitle')}</h3>
              {pendingRxPanel.status !== 'ready' ? panelStatus(pendingRxPanel, t) : pendingRx.length === 0 ? (
                <p className="clinic-empty">{t('clinic.pharmacy.pendingEmpty')}</p>
              ) : (
                <ul className="clinic-rows">
                  {pendingRx.map((rx) => (
                    <li key={rx.id} className="clinic-row">
                      <span className="clinic-row__main">
                        <strong>{rx.medicationName}{rx.strength ? ` ${rx.strength}` : ''}</strong>
                        <span className="clinic-muted">
                          {rx.patientCode} · {rx.instructions.dosage || ''} {rx.instructions.frequency || ''}
                        </span>
                      </span>
                      <span className="clinic-chip">
                        {rx.quantityRemaining} / {rx.quantityPrescribed} {rx.unitLabel}
                      </span>
                      {canPharmacy ? (
                        <>
                          <input
                            type="number"
                            min="1"
                            max={rx.quantityRemaining}
                            className="clinic-qty"
                            aria-label={t('clinic.pharmacy.quantity')}
                            value={dispenseQty[rx.id] ?? rx.quantityRemaining}
                            onChange={(e) => setDispenseQty({ ...dispenseQty, [rx.id]: e.target.value })}
                          />
                          <button type="button" className="clinic-btn clinic-btn--primary" disabled={pharmacyBusy} onClick={() => doDispense(rx)}>
                            {t('clinic.pharmacy.dispense')}
                          </button>
                        </>
                      ) : null}
                      {canCancelRx ? (
                        <button type="button" className="clinic-btn clinic-btn--quiet" disabled={pharmacyBusy} onClick={() => doCancelRx(rx)}>
                          {t('clinic.pharmacy.cancelPrescription')}
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {canPharmacy ? (
              <form className="clinic-form" onSubmit={submitMedication}>
                <h3>{t('clinic.pharmacy.addMedication')}</h3>
                <div className="clinic-form__grid">
                  <label>
                    <span>{t('clinic.pharmacy.medName')}</span>
                    <input required value={medForm.name} onChange={(e) => setMedForm({ ...medForm, name: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.pharmacy.genericName')}</span>
                    <input value={medForm.genericName} onChange={(e) => setMedForm({ ...medForm, genericName: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.pharmacy.strength')}</span>
                    <input value={medForm.strength} onChange={(e) => setMedForm({ ...medForm, strength: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.pharmacy.form')}</span>
                    <select value={medForm.form} onChange={(e) => setMedForm({ ...medForm, form: e.target.value })}>
                      {MEDICATION_FORMS.map((f) => (
                        <option key={f} value={f}>{t(`clinic.pharmacy.forms.${f}`)}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>{t('clinic.pharmacy.unitLabel')}</span>
                    <input value={medForm.unitLabel} onChange={(e) => setMedForm({ ...medForm, unitLabel: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.pharmacy.reorderThreshold')}</span>
                    <input type="number" min="0" value={medForm.reorderThreshold} onChange={(e) => setMedForm({ ...medForm, reorderThreshold: e.target.value })} />
                  </label>
                </div>
                <div className="clinic-form__actions">
                  <button type="submit" className="clinic-btn clinic-btn--primary" disabled={pharmacyBusy}>
                    {t('clinic.pharmacy.addButton')}
                  </button>
                </div>
              </form>
            ) : null}

            {canPharmacy ? (
              <form className="clinic-form" onSubmit={submitPrice}>
                <h3>{t('clinic.pharmacy.priceTitle')}</h3>
                <div className="clinic-form__grid">
                  <label>
                    <span>{t('clinic.pharmacy.medName')}</span>
                    <select
                      required
                      value={priceForm.medicationId}
                      onChange={(e) => {
                        const med = (medications || []).find((m) => m.id === e.target.value);
                        setPriceForm({
                          medicationId: e.target.value,
                          salePrice: med?.salePrice ?? '',
                          saleCurrency: med?.saleCurrency || 'HTG',
                        });
                      }}
                    >
                      <option value="">{t('clinic.chart.chooseMedication')}</option>
                      {(medications || []).map((med) => (
                        <option key={med.id} value={med.id}>
                          {med.name}{med.strength ? ` ${med.strength}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>{t('clinic.pharmacy.salePrice')}</span>
                    <input type="number" min="0" step="0.01" value={priceForm.salePrice}
                      onChange={(e) => setPriceForm({ ...priceForm, salePrice: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.pharmacy.costCurrency')}</span>
                    <select value={priceForm.saleCurrency}
                      onChange={(e) => setPriceForm({ ...priceForm, saleCurrency: e.target.value })}>
                      <option value="HTG">HTG</option>
                      <option value="USD">USD</option>
                    </select>
                  </label>
                </div>
                <div className="clinic-form__actions">
                  <button type="submit" className="clinic-btn" disabled={pharmacyBusy}>
                    {t('clinic.pharmacy.priceSave')}
                  </button>
                </div>
              </form>
            ) : null}

            <div className="clinic-panel">
              <h3>{t('clinic.pharmacy.catalogTitle')}</h3>
              {medications === null ? (
                <p className="clinic-muted">{t('clinic.loading')}</p>
              ) : medications.length === 0 ? (
                <p className="clinic-empty">{t('clinic.pharmacy.catalogEmpty')}</p>
              ) : (
                <ul className="clinic-rows">
                  {medications.map((med) => (
                    <li key={med.id} className="clinic-row clinic-row--wrap">
                      <span className="clinic-row__main">
                        <strong>{med.name}{med.strength ? ` ${med.strength}` : ''}</strong>
                        <span className="clinic-muted">{t(`clinic.pharmacy.forms.${med.form}`)} · {med.unitLabel}</span>
                      </span>
                      <span className="clinic-chip">{med.usableStock} {med.unitLabel}</span>
                      {med.salePrice !== null && med.salePrice !== undefined ? (
                        <span className="clinic-chip">{med.salePrice} {med.saleCurrency}</span>
                      ) : (
                        <span className="clinic-chip clinic-chip--alert">{t('clinic.pharmacy.noPrice')}</span>
                      )}
                      {med.expiredStock > 0 ? (
                        <span className="clinic-chip clinic-chip--alert">{med.expiredStock} {t('clinic.pharmacy.expired')}</span>
                      ) : null}
                      {med.lowStock ? (
                        <span className="clinic-chip clinic-chip--alert">{t('clinic.pharmacy.lowStock')}</span>
                      ) : null}
                      {canPharmacy ? (
                        <button type="button" className="clinic-btn" onClick={() => setReceiveFor(receiveFor === med.id ? null : med.id)}>
                          {t('clinic.pharmacy.receive')}
                        </button>
                      ) : null}
                      <button type="button" className="clinic-btn clinic-btn--quiet" onClick={() => toggleLots(med.id)}>
                        {t('clinic.pharmacy.lots')}
                      </button>
                      {receiveFor === med.id ? (
                        <form className="clinic-form clinic-form--inline" onSubmit={submitReceive}>
                          <div className="clinic-form__grid">
                            <label>
                              <span>{t('clinic.pharmacy.quantity')}</span>
                              <input required type="number" min="1" value={receiveForm.quantity} onChange={(e) => setReceiveForm({ ...receiveForm, quantity: e.target.value })} />
                            </label>
                            <label>
                              <span>{t('clinic.pharmacy.batch')}</span>
                              <input value={receiveForm.batchNumber} onChange={(e) => setReceiveForm({ ...receiveForm, batchNumber: e.target.value })} />
                            </label>
                            <label>
                              <span>{t('clinic.pharmacy.expiresOn')}</span>
                              <input type="date" value={receiveForm.expiresOn} onChange={(e) => setReceiveForm({ ...receiveForm, expiresOn: e.target.value })} />
                            </label>
                            <label>
                              <span>{t('clinic.pharmacy.unitCost')}</span>
                              <input type="number" min="0" step="0.01" value={receiveForm.unitCost} onChange={(e) => setReceiveForm({ ...receiveForm, unitCost: e.target.value })} />
                            </label>
                            <label>
                              <span>{t('clinic.pharmacy.costCurrency')}</span>
                              <select value={receiveForm.costCurrency} onChange={(e) => setReceiveForm({ ...receiveForm, costCurrency: e.target.value })}>
                                <option value="HTG">HTG</option>
                                <option value="USD">USD</option>
                              </select>
                            </label>
                          </div>
                          <div className="clinic-form__actions">
                            <button type="submit" className="clinic-btn clinic-btn--primary" disabled={pharmacyBusy}>
                              {t('clinic.pharmacy.receiveButton')}
                            </button>
                          </div>
                        </form>
                      ) : null}
                      {lotsFor === med.id ? (
                        <div className="clinic-form clinic-form--inline">
                          <ul className="clinic-rows">
                            {lots.map((lot) => (
                              <li key={lot.id} className="clinic-row">
                                <span className="clinic-row__main">
                                  <strong>{lot.batchNumber || '·'}</strong>
                                  <span className="clinic-muted">{lot.quantityOnHand} {med.unitLabel}</span>
                                </span>
                                {lot.expiresOn ? (
                                  <span className={`clinic-chip ${lot.expired ? 'clinic-chip--alert' : ''}`}>
                                    {lot.expired ? t('clinic.pharmacy.expired') : t('clinic.pharmacy.expires')} {lot.expiresOn}
                                  </span>
                                ) : null}
                                {canPharmacy ? (
                                  <button
                                    type="button"
                                    className="clinic-btn clinic-btn--quiet"
                                    onClick={() => setAdjustForm({ ...adjustForm, lotId: lot.id })}
                                  >
                                    {t('clinic.pharmacy.adjust')}
                                  </button>
                                ) : null}
                              </li>
                            ))}
                          </ul>
                          {canPharmacy && adjustForm.lotId ? (
                            <form onSubmit={submitAdjust}>
                              <div className="clinic-form__grid">
                                <label>
                                  <span>{t('clinic.pharmacy.adjustDelta')}</span>
                                  <input required type="number" value={adjustForm.quantityDelta} onChange={(e) => setAdjustForm({ ...adjustForm, quantityDelta: e.target.value })} />
                                </label>
                                <label>
                                  <span>{t('clinic.pharmacy.adjustReason')}</span>
                                  <input required value={adjustForm.reason} onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })} />
                                </label>
                                <label>
                                  <span>{t('clinic.pharmacy.waste')}</span>
                                  <select value={adjustForm.waste} onChange={(e) => setAdjustForm({ ...adjustForm, waste: e.target.value })}>
                                    <option value="">{t('clinic.pharmacy.wasteNone')}</option>
                                    <option value="expired">{t('clinic.pharmacy.wasteExpired')}</option>
                                    <option value="other">{t('clinic.pharmacy.wasteOther')}</option>
                                  </select>
                                </label>
                              </div>
                              <div className="clinic-form__actions">
                                <button type="submit" className="clinic-btn" disabled={pharmacyBusy}>
                                  {t('clinic.pharmacy.adjustButton')}
                                </button>
                              </div>
                            </form>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        {tab === 'billing' && (
          <section aria-label={t('clinic.tabs.billing')}>
            {billingError ? <p className="clinic-alert" role="alert">{billingError}</p> : null}
            {canMoney&&hasClinicPendingOperation(clinicId,'payment')?<button type="button" className="clinic-btn" disabled={billingBusy} onClick={()=>resolvePendingOperation('payment')}>{t('clinic.safety.checkPendingOperation')}</button>:null}
            {pendingResolution?.kind==='payment'?<p role="status">{pendingResolution.message}</p>:null}
            {canMoney && recon ? (
              <div className="clinic-panel">
                <h3>{t('clinic.billing.reconTitle')} · {recon.date}</h3>
                {recon.tenders.length === 0 ? (
                  <p className="clinic-empty">{t('clinic.billing.reconEmpty')}</p>
                ) : (
                  <ul className="clinic-rows">
                    {recon.tenders.map((row) => (
                      <li key={JSON.stringify([row.tender,row.tenderCurrency,row.invoiceCurrency])} className="clinic-row">
                        <span className="clinic-row__main">
                          <strong>{t(`clinic.billing.tenders.${row.tender}`)}</strong>
                          <span className="clinic-muted">{row.payments} {t('clinic.billing.payments')}</span>
                          {(row.tender==='oxsteed_credit'||row.settlementVerified!==true) ? (
                            <span className="clinic-chip clinic-chip--alert">{t('clinic.safety.recordedUnverified')}</span>
                          ) : null}
                        </span>
                        <span className="clinic-chip">{row.tenderTotal} {row.tenderCurrency}</span>
                      </li>
                    ))}
                  </ul>
                )}
                {reconciliationSettlementKnown(recon)?<>
                  {recon.invoices.filter(row=>row.settlementVerified===false).map(row=>(
                    <p key={JSON.stringify([row.currency,row.recordedStatus])} className="clinic-alert">
                      {t('clinic.safety.requiresReconciliation')} · {row.count} · {row.currency}
                      {typeof row.recordedPaid==='number' ? ` · ${t('clinic.safety.recordedUnverified')}: ${row.recordedPaid}` : ''}
                    </p>
                  ))}
                  {recon.unverifiedOutstanding.map(row=>(
                    <p key={'unverified-'+row.currency} className="clinic-alert">
                      {t('clinic.safety.requiresReconciliation')} · {row.count} · {row.currency}
                      {' · '}{t('clinic.safety.recordedUnverified')}: {row.recordedTotal}
                      {' · '}{t('clinic.safety.settlementUnknown')}
                    </p>
                  ))}
                  {recon.outstanding.map((row) => (
                    <p key={row.currency} className="clinic-muted">
                      {t('clinic.billing.outstanding')}: {row.balance} {row.currency} ({row.count})
                    </p>
                  ))}
                </>:<p className="clinic-alert">{t('clinic.safety.requiresReconciliation')}</p>}
              </div>
            ) : null}
            <p className="clinic-muted">{t('clinic.safety.creditUnavailable')}</p>

            {!invoiceDetail ? (
              <>
                <form className="clinic-form" onSubmit={submitInvoiceCreate}>
                  <h3>{t('clinic.billing.createTitle')}</h3>
                  <div className="clinic-search">
                    <label className="clinic-search__field">
                      <Search size={16} aria-hidden />
                      <input
                        value={invQuery}
                        onChange={(e) => { ++selection.current.invoice; setInvPatient(null); setInvResults(null); setInvVisits([]); setInvForm(form => ({ ...form, visitId: '' })); setInvQuery(e.target.value); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); searchInvPatient(); } }}
                        placeholder={t('clinic.checkin.searchPlaceholder')}
                        inputMode="tel"
                      />
                    </label>
                    <button type="button" className="clinic-btn" onClick={searchInvPatient}>
                      {t('clinic.search')}
                    </button>
                  </div>
                  {invResults !== null && !invPatient ? (
                    invResults.length === 0 ? (
                      <p className="clinic-muted">{t('clinic.checkin.notFound')}</p>
                    ) : (
                      <ul className="clinic-rows">
                        {invResults.map((p) => (
                          <li key={p.id} className="clinic-row">
                            <span className="clinic-row__main">
                              <strong>{p.firstName} {p.lastName}</strong>
                              <span className="clinic-muted">{p.patientCode} · {p.phone || ''}</span>
                            </span>
                            <button type="button" className="clinic-btn" onClick={() => chooseInvPatient(p)}>
                              {t('clinic.checkin.select')}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )
                  ) : null}
                  {invPatient ? (
                    <p className="clinic-muted">
                      {t('clinic.appointments.forPatient')}: <strong>{invPatient.firstName} {invPatient.lastName}</strong> ({invPatient.patientCode})
                    </p>
                  ) : null}
                  <div className="clinic-form__grid">
                    <label>
                      <span>{t('clinic.billing.visit')}</span>
                      <select value={invForm.visitId} onChange={(e) => setInvForm({ ...invForm, visitId: e.target.value })}>
                        <option value="">{t('clinic.billing.noVisit')}</option>
                        {invVisits.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.visitDate} · {t(`clinic.visitTypes.${v.visitType}`)} · {t(`clinic.statuses.${v.status}`)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>{t('clinic.billing.currency')}</span>
                      <select value={invForm.currency} onChange={(e) => setInvForm({ ...invForm, currency: e.target.value })}>
                        <option value="HTG">HTG</option>
                        <option value="USD">USD</option>
                      </select>
                    </label>
                  </div>
                  <div className="clinic-form__actions">
                    <button type="submit" className="clinic-btn clinic-btn--primary" disabled={billingBusy || !invPatient}>
                      {t('clinic.billing.createButton')}
                    </button>
                  </div>
                </form>

                <div className="clinic-panel">
                  <h3>{t('clinic.billing.listTitle')}</h3>
                  {invoices === null ? (
                    <p className="clinic-muted">{t('clinic.loading')}</p>
                  ) : invoices.length === 0 ? (
                    <p className="clinic-empty">{t('clinic.billing.listEmpty')}</p>
                  ) : (
                    <ul className="clinic-rows">
                      {invoices.map((inv) => (
                        <li key={inv.id} className="clinic-row">
                          <span className="clinic-row__main">
                            <strong>{inv.invoiceNumber}</strong>
                            <span className="clinic-muted">{inv.patientCode}</span>
                          </span>
                          <span className="clinic-chip">{inv.total} {inv.currency}</span>
                          {invoiceSettlementKnown(inv) && inv.balance > 0 ? (
                            <span className="clinic-chip clinic-chip--alert">
                              {t('clinic.billing.balance')}: {inv.balance}
                            </span>
                          ) : null}
                          <span className="clinic-chip">{invoiceSettlementKnown(inv) ? t(`clinic.billing.statuses.${inv.status}`) : t('clinic.safety.requiresReconciliation')}</span>
                          <button type="button" className="clinic-btn" onClick={() => openInvoice(inv.id)}>
                            {t('clinic.billing.open')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {invoicesHasMore && <button type="button" className="clinic-btn" disabled={invoicesLoadingMore} onClick={loadMoreInvoices}>{t('clinic.patients.loadMore')}</button>}
                </div>
              </>
            ) : (
              <div className="clinic-panel">
                <div className="clinic-actions">
                  <button type="button" className="clinic-btn clinic-btn--quiet" onClick={() => { ++invoiceRequest.current; setInvoiceDetail(null); }}>
                    {t('clinic.billing.back')}
                  </button>
                  <button type="button" className="clinic-btn" onClick={() => window.print()}>
                    {t('clinic.billing.print')}
                  </button>
                  {invoiceSettlementKnown(invoiceDetail) && invoiceDetail.status !== 'voided' && invoiceDetail.status !== 'paid' ? (
                    <button type="button" className="clinic-btn clinic-btn--quiet" disabled={billingBusy} onClick={doVoidInvoice}>
                      {t('clinic.billing.voidInvoice')}
                    </button>
                  ) : null}
                </div>
                <h3>{invoiceDetail.invoiceNumber} · {invoiceDetail.patientCode}</h3>
                <p>
                  <span className="clinic-chip">{invoiceSettlementKnown(invoiceDetail) ? t(`clinic.billing.statuses.${invoiceDetail.status}`) : t('clinic.safety.requiresReconciliation')}</span>{' '}
                  <span className="clinic-muted">
                    {t('clinic.billing.total')}: {invoiceDetail.total} {invoiceDetail.currency}
                    {invoiceSettlementKnown(invoiceDetail)?<>
                      {' · '}{t('clinic.billing.paid')}: {invoiceDetail.amountPaid}
                      {' · '}{t('clinic.billing.balance')}: {invoiceDetail.balance}
                    </>:<> {' · '}{t('clinic.safety.settlementUnknown')}</>}
                  </span>
                </p>
                <ul className="clinic-rows">
                  {invoiceDetail.lines.map((line) => (
                    <li key={line.id} className="clinic-row">
                      <span className="clinic-row__main">
                        <strong>{line.description}</strong>
                        <span className="clinic-muted">{line.quantity} × {line.unitAmount}</span>
                      </span>
                      <span className="clinic-chip">{line.lineTotal} {invoiceDetail.currency}</span>
                      {invoiceSettlementKnown(invoiceDetail) && invoiceDetail.status === 'draft' && !line.dispenseId ? (
                        <button type="button" className="clinic-btn clinic-btn--quiet" disabled={billingBusy} onClick={() => doRemoveLine(line)}>
                          {t('clinic.billing.removeLine')}
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {invoiceSettlementKnown(invoiceDetail) && invoiceDetail.status === 'draft' ? (
                  <>
                    <form onSubmit={submitLine}>
                      <div className="clinic-form__grid">
                        <label>
                          <span>{t('clinic.billing.lineType')}</span>
                          <select value={lineForm.lineType} onChange={(e) => setLineForm({ ...lineForm, lineType: e.target.value })}>
                            {['consultation', 'lab', 'other'].map((type) => (
                              <option key={type} value={type}>{t(`clinic.billing.lineTypes.${type}`)}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          <span>{t('clinic.billing.lineDescription')}</span>
                          <input required value={lineForm.description} onChange={(e) => setLineForm({ ...lineForm, description: e.target.value })} />
                        </label>
                        <label>
                          <span>{t('clinic.pharmacy.quantity')}</span>
                          <input type="number" min="0" step="0.01" value={lineForm.quantity} onChange={(e) => setLineForm({ ...lineForm, quantity: e.target.value })} />
                        </label>
                        <label>
                          <span>{t('clinic.billing.unitAmount')}</span>
                          <input required type="number" min="0" step="0.01" value={lineForm.unitAmount} onChange={(e) => setLineForm({ ...lineForm, unitAmount: e.target.value })} />
                        </label>
                      </div>
                      <div className="clinic-form__actions">
                        <button type="submit" className="clinic-btn" disabled={billingBusy}>
                          {t('clinic.billing.addLine')}
                        </button>
                        <button type="button" className="clinic-btn clinic-btn--primary" disabled={billingBusy} onClick={doIssue}>
                          {t('clinic.billing.issue')}
                        </button>
                      </div>
                    </form>
                  </>
                ) : null}
                {canMoney && invoiceSettlementKnown(invoiceDetail) && invoiceDetail.amountPaid === 0 && invoiceDetail.status !== 'voided' ? (
                  <form onSubmit={submitDiscount}>
                    <div className="clinic-form__grid">
                      <label>
                        <span>{t('clinic.billing.discountPercent')}</span>
                        <input type="number" min="0" max="100" step="0.01" value={discountForm.percent}
                          onChange={(e) => setDiscountForm({ ...discountForm, percent: e.target.value })} />
                      </label>
                      <label>
                        <span>{t('clinic.billing.discountReason')}</span>
                        <input value={discountForm.reason}
                          onChange={(e) => setDiscountForm({ ...discountForm, reason: e.target.value })} />
                      </label>
                    </div>
                    <div className="clinic-form__actions">
                      <button type="submit" className="clinic-btn" disabled={billingBusy}>
                        {t('clinic.billing.applyDiscount')}
                      </button>
                    </div>
                  </form>
                ) : null}
                {invoiceDetail.payments.length > 0 ? (
                  <ul className="clinic-rows">
                    {invoiceDetail.payments.map((payment) => (
                      <li key={payment.id} className="clinic-row">
                        <span className="clinic-row__main">
                          <strong>{t(`clinic.billing.tenders.${payment.tender}`)}</strong>
                          <span className="clinic-muted">
                            {payment.tenderAmount} {payment.tenderCurrency}
                            {payment.reference ? ` · ${payment.reference}` : ''}
                            {paymentRecordedUnverified(payment)?` · ${t('clinic.safety.recordedUnverified')}`:''}
                          </span>
                        </span>
                        <span className="clinic-chip">{paymentRecordedUnverified(payment) ? t('clinic.safety.recordedUnverified')+' · ':' '}
                          {payment.invoiceAmount} {invoiceDetail.currency}</span>
                        {payment.status === 'voided' ? (
                          <span className="clinic-chip clinic-chip--cancelled">{t('clinic.billing.voided')}</span>
                        ) : canMoney && canVoidPaymentRecord(invoiceDetail,payment) ? (
                          <button type="button" className="clinic-btn clinic-btn--quiet" disabled={billingBusy} onClick={() => doVoidPayment(payment)}>
                            {t(paymentRecordedUnverified(payment)?'clinic.safety.voidReference':'clinic.billing.voidPayment')}
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {canMoney && invoiceSettlementKnown(invoiceDetail) && cashTenderFor(invoiceDetail.currency) && (invoiceDetail.status === 'issued' || invoiceDetail.status === 'partially_paid') ? (
                  <form onSubmit={submitPayment}>
                    <div className="clinic-form__grid">
                      <label>
                        <span>{t('clinic.billing.tender')}</span>
                        <select value={paymentForm.tender} onChange={(e) => setPaymentForm({ ...paymentForm, tender: e.target.value })}>
                          {[cashTenderFor(invoiceDetail.currency)].map((tender) => (
                            <option key={tender} value={tender}>{t(`clinic.billing.tenders.${tender}`)}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span>{t('clinic.billing.amount')}</span>
                        <input required type="number" min="0" step="0.01" value={paymentForm.amount}
                          onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })} />
                      </label>
                    </div>
                    <div className="clinic-form__actions">
                      <button type="submit" className="clinic-btn clinic-btn--primary" disabled={billingBusy}>
                        {t('clinic.billing.recordPayment')}
                      </button>
                    </div>
                  </form>
                ) : null}
                <div className="clinic-print-sheet" data-track-private aria-hidden="true">
                  <h2>{clinic.name}</h2>
                  <p>{invoiceDetail.invoiceNumber} · {invoiceDetail.patientCode}</p>
                  <ul>
                    {invoiceDetail.lines.map((line) => (
                      <li key={line.id}>
                        {line.description}: {line.quantity} × {line.unitAmount} = {line.lineTotal} {invoiceDetail.currency}
                      </li>
                    ))}
                  </ul>
                  <p>{t('clinic.billing.total')}: {invoiceDetail.total} {invoiceDetail.currency}</p>
                  {invoiceSettlementKnown(invoiceDetail)?<>
                    <p>{t('clinic.billing.paid')}: {invoiceDetail.amountPaid} {invoiceDetail.currency}</p>
                    <p>{t('clinic.billing.balance')}: {invoiceDetail.balance} {invoiceDetail.currency}</p>
                  </>:<p>{t('clinic.safety.requiresReconciliation')} · {t('clinic.safety.settlementUnknown')}</p>}
                  <p className="clinic-print-sheet__footer">{t('clinic.poweredBy')}</p>
                </div>
              </div>
            )}
          </section>
        )}

        {tab === 'lab' && (
          <section aria-label={t('clinic.tabs.lab')}>
            {labError ? <p className="clinic-alert" role="alert">{labError}</p> : null}
            <div className="clinic-panel">
              <h3>{t('clinic.lab.worklistTitle')}</h3>
              {worklist === null ? (
                <p className="clinic-muted">{t('clinic.loading')}</p>
              ) : worklist.length === 0 ? (
                <p className="clinic-empty">{t('clinic.lab.worklistEmpty')}</p>
              ) : (
                <ul className="clinic-rows">
                  {worklist.map((order) => (
                    <li key={order.id} className="clinic-row clinic-row--wrap">
                      <span className="clinic-row__main">
                        <strong>{order.testName}</strong>
                        <span className="clinic-muted">
                          {order.patientCode}
                          {order.sampleCode ? ` · ${order.sampleCode}` : ''}
                          {order.referenceRange ? ` · ${t('clinic.lab.referenceRange')}: ${order.referenceRange}` : ''}
                        </span>
                      </span>
                      <span className="clinic-chip">{t(`clinic.lab.statuses.${order.status}`)}</span>
                      {canLab && order.status === 'ordered' ? (
                        <button type="button" className="clinic-btn clinic-btn--primary" disabled={labBusy} onClick={() => doCollect(order)}>
                          {t('clinic.lab.collect')}
                        </button>
                      ) : null}
                      {canLab && order.status === 'sample_collected' ? (
                        <button
                          type="button"
                          className="clinic-btn clinic-btn--primary"
                          onClick={() => setResultForm({ orderId: order.id, resultValue: '', resultFlag: 'normal', notes: '' })}
                        >
                          {t('clinic.lab.result')}
                        </button>
                      ) : null}
                      {canLab ? (
                        <button type="button" className="clinic-btn clinic-btn--quiet" disabled={labBusy} onClick={() => doCancelOrder(order)}>
                          {t('clinic.lab.cancel')}
                        </button>
                      ) : null}
                      {resultForm.orderId === order.id ? (
                        <form className="clinic-form clinic-form--inline" onSubmit={submitResult}>
                          <div className="clinic-form__grid">
                            <label>
                              <span>{t('clinic.lab.resultValue')}</span>
                              <input required value={resultForm.resultValue}
                                onChange={(e) => setResultForm({ ...resultForm, resultValue: e.target.value })} />
                            </label>
                            <label>
                              <span>{t('clinic.lab.flag')}</span>
                              <select value={resultForm.resultFlag}
                                onChange={(e) => setResultForm({ ...resultForm, resultFlag: e.target.value })}>
                                {RESULT_FLAGS.map((flag) => (
                                  <option key={flag} value={flag}>{t(`clinic.lab.flags.${flag}`)}</option>
                                ))}
                              </select>
                            </label>
                            <label>
                              <span>{t('clinic.lab.notes')}</span>
                              <input value={resultForm.notes}
                                onChange={(e) => setResultForm({ ...resultForm, notes: e.target.value })} />
                            </label>
                          </div>
                          <div className="clinic-form__actions">
                            <button type="submit" className="clinic-btn clinic-btn--primary" disabled={labBusy}>
                              {t('clinic.lab.saveResult')}
                            </button>
                          </div>
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {canManageLabCatalog ? (
              <form className="clinic-form" onSubmit={submitLabTest}>
                <h3>{t('clinic.lab.addTest')}</h3>
                <div className="clinic-form__grid">
                  <label>
                    <span>{t('clinic.lab.testName')}</span>
                    <input required value={testForm.name} onChange={(e) => setTestForm({ ...testForm, name: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.lab.code')}</span>
                    <input value={testForm.code} onChange={(e) => setTestForm({ ...testForm, code: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.lab.unit')}</span>
                    <input value={testForm.unitLabel} onChange={(e) => setTestForm({ ...testForm, unitLabel: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.lab.referenceRange')}</span>
                    <input value={testForm.referenceRange} onChange={(e) => setTestForm({ ...testForm, referenceRange: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.lab.price')}</span>
                    <input type="number" min="0" step="0.01" value={testForm.price} onChange={(e) => setTestForm({ ...testForm, price: e.target.value })} />
                  </label>
                  <label>
                    <span>{t('clinic.billing.currency')}</span>
                    <select value={testForm.priceCurrency} onChange={(e) => setTestForm({ ...testForm, priceCurrency: e.target.value })}>
                      <option value="HTG">HTG</option>
                      <option value="USD">USD</option>
                    </select>
                  </label>
                </div>
                <div className="clinic-form__actions">
                  <button type="submit" className="clinic-btn clinic-btn--primary" disabled={labBusy}>
                    {t('clinic.lab.addButton')}
                  </button>
                </div>
              </form>
            ) : null}
            <div className="clinic-panel">
              <h3>{t('clinic.lab.catalogTitle')}</h3>
              {labTests === null ? (
                <p className="clinic-muted">{t('clinic.loading')}</p>
              ) : labTests.length === 0 ? (
                <p className="clinic-empty">{t('clinic.lab.catalogEmpty')}</p>
              ) : (
                <ul className="clinic-rows">
                  {labTests.map((test) => (
                    <li key={test.id} className="clinic-row">
                      <span className="clinic-row__main">
                        <strong>{test.name}</strong>
                        <span className="clinic-muted">
                          {test.code || ''}{test.referenceRange ? ` · ${test.referenceRange}` : ''}
                        </span>
                      </span>
                      {test.price !== null ? (
                        <span className="clinic-chip">{test.price} {test.priceCurrency}</span>
                      ) : (
                        <span className="clinic-chip clinic-chip--alert">{t('clinic.pharmacy.noPrice')}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
        )}

        {tab === 'staff' && canManageStaff && (
          <section aria-label={t('clinic.tabs.staff')}>
            {staffError ? <p className="clinic-alert" role="alert">{staffError}</p> : null}
            {settingsForm ? (
              <form className="clinic-form" onSubmit={submitSettings}>
                <h3>{t('clinic.settings.title')}</h3>
                <div className="clinic-form__grid">
                  <label>
                    <span>{t('clinic.settings.name')}</span>
                    <input
                      value={settingsForm.name}
                      onChange={(e) => setSettingsForm({ ...settingsForm, name: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{t('clinic.settings.commune')}</span>
                    <input
                      value={settingsForm.commune}
                      onChange={(e) => setSettingsForm({ ...settingsForm, commune: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{t('clinic.settings.department')}</span>
                    <input
                      value={settingsForm.department}
                      onChange={(e) => setSettingsForm({ ...settingsForm, department: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{t('clinic.settings.currency')}</span>
                    <select
                      value={settingsForm.default_currency}
                      onChange={(e) => setSettingsForm({ ...settingsForm, default_currency: e.target.value })}
                    >
                      <option value="HTG">HTG</option>
                      <option value="USD">USD</option>
                    </select>
                  </label>
                  <label>
                    <span>{t('clinic.settings.timezone')}</span>
                    <input
                      value={settingsForm.timezone}
                      onChange={(e) => setSettingsForm({ ...settingsForm, timezone: e.target.value })}
                    />
                  </label>
                </div>
                <div className="clinic-form__actions">
                  <button type="submit" className="clinic-btn clinic-btn--primary" disabled={settingsBusy}>
                    {t('clinic.settings.save')}
                  </button>
                  {settingsSaved ? <span className="clinic-muted">{t('clinic.settings.saved')}</span> : null}
                </div>
              </form>
            ) : null}
            {role === 'owner' && !transferDone ? (
              <div className="clinic-form">
                <h3>{t('clinic.transfer.title')}</h3>
                <div className="clinic-form__grid">
                  <label>
                    <span>{t('clinic.transfer.newOwner')}</span>
                    <select
                      value={transferTarget}
                      onChange={(e) => { setTransferTarget(e.target.value); setTransferArmed(false); }}
                    >
                      <option value="">{t('clinic.transfer.choose')}</option>
                      {(staff || [])
                        .filter((m) => m.isActive && m.role !== 'owner')
                        .map((m) => (
                          <option key={m.userId} value={m.userId}>
                            {[m.firstName, m.lastName].filter(Boolean).join(' ') || m.userId}
                            {' · '}{t(`clinic.roles.${m.role}`)}
                          </option>
                        ))}
                    </select>
                  </label>
                </div>
                <div className="clinic-form__actions">
                  <button type="button" className="clinic-btn"
                    onClick={doTransferOwnership} disabled={transferBusy || !transferTarget}>
                    {transferArmed ? t('clinic.transfer.confirm') : t('clinic.transfer.button')}
                  </button>
                  {transferArmed ? (
                    <button type="button" className="clinic-btn clinic-btn--quiet"
                      onClick={() => setTransferArmed(false)}>
                      {t('clinic.cancel')}
                    </button>
                  ) : null}
                </div>
                <p className="clinic-muted">{t('clinic.transfer.hint')}</p>
              </div>
            ) : null}
            {transferDone ? (
              <p className="clinic-muted">{t('clinic.transfer.done')}</p>
            ) : null}
            <form className="clinic-form" onSubmit={submitStaffAdd}>
              <h3>{t('clinic.staff.addTitle')}</h3>
              <div className="clinic-form__grid">
                <label>
                  <span>{t('clinic.staff.identifier')}</span>
                  <input
                    value={staffForm.identifier}
                    onChange={(e) => setStaffForm({ ...staffForm, identifier: e.target.value })}
                    placeholder={t('clinic.staff.identifierPlaceholder')}
                    autoComplete="off"
                  />
                </label>
                <label>
                  <span>{t('clinic.staff.role')}</span>
                  <select
                    value={staffForm.role}
                    onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value })}
                  >
                    {['admin', 'clinician', 'nurse', 'receptionist', 'pharmacist', 'cashier', 'lab']
                      .filter((r) => r !== 'admin' || role === 'owner')
                      .map((r) => (
                        <option key={r} value={r}>{t(`clinic.roles.${r}`)}</option>
                      ))}
                  </select>
                </label>
              </div>
              <div className="clinic-form__actions">
                <button type="submit" className="clinic-btn clinic-btn--primary" disabled={staffBusy}>
                  {t('clinic.staff.addButton')}
                </button>
              </div>
            </form>
            {staff === null ? (
              <p className="clinic-muted">{t('clinic.loading')}</p>
            ) : staff.length === 0 ? (
              <p className="clinic-empty">{t('clinic.staff.empty')}</p>
            ) : (
              <ul className="clinic-rows">
                {staff.map((member) => (
                  <li key={member.userId} className="clinic-row">
                    <span className="clinic-row__main">
                      <strong>
                        {[member.firstName, member.lastName].filter(Boolean).join(' ') || member.userId}
                      </strong>
                      <span className="clinic-muted">{member.userId}</span>
                    </span>
                    <span className="clinic-chip">{t(`clinic.roles.${member.role}`)}</span>
                    {!member.isActive ? (
                      <span className="clinic-chip clinic-chip--cancelled">{t('clinic.staff.inactive')}</span>
                    ) : null}
                    {member.isActive && member.role !== 'owner' ? (
                      <button
                        type="button"
                        className="clinic-btn clinic-btn--quiet"
                        disabled={staffBusy}
                        onClick={() => doDeactivateStaff(member)}
                      >
                        {t('clinic.staff.deactivate')}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <footer className="clinic-powered">{t('clinic.poweredBy')}</footer>
      </div>
    </PageShell>
  );
}
